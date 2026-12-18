import { createCache, cacheKey } from "../core/cache.js";
import { HttpError, formBody } from "../core/http.js";
import { pace } from "../core/pacer.js";
import { extractHashFromMagnet, pickVideoFile, sleep } from "../core/util.js";
import type { CachedFile, CachedResult, Candidate, ResolvedLink, SearchQuery } from "../core/types.js";
import type { DebridContext, DebridProvider, DebridResolveOptions } from "./types.js";

const BASE = "https://api.alldebrid.com/v4";
const AGENT = "quantum-stremio";

const linkCache = createCache<ResolvedLink>({ max: 1000, ttlMs: 4 * 60 * 60_000 });
const materialCache = createCache<{ id: string }>({ max: 800, ttlMs: 24 * 60 * 60_000 });
const listCache = createCache<AdMagnet[]>({ max: 20, ttlMs: 45_000 });

interface AdEnvelope<T> {
  status?: "success" | "error";
  data?: T;
  error?: { code?: string; message?: string };
}

interface AdLink {
  link?: string;
  filename?: string;
  size?: number;
}

interface AdFile {
  n?: string;
  s?: number;
}

interface AdMagnet {
  id?: string | number;
  hash?: string;
  name?: string;
  status?: string;
  statusCode?: number;
  size?: number;
  downloaded?: number;
  seeders?: number;
  links?: AdLink[];
  files?: AdFile[];
}

function headers(key: string): Record<string, string> {
  return { authorization: `Bearer ${key}`, accept: "application/json" };
}

function agentUrl(path: string): string {
  const url = new URL(`${BASE}${path}`);
  url.searchParams.set("agent", AGENT);
  return url.toString();
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function describeError(error: unknown): unknown {
  if (!(error instanceof HttpError)) return error;
  if (error.status === 401 || error.status === 403) {
    return new HttpError(
      `AllDebrid: key rejected or expired — check or renew your AllDebrid key (HTTP ${error.status})`,
      error.status,
      error.body,
      error.url,
      error.headers,
    );
  }
  return error;
}

async function request<T>(
  ctx: DebridContext,
  path: string,
  init: { method?: string; body?: BodyInit; timeoutMs?: number } = {},
): Promise<T> {
  const send = () =>
    ctx.http.json<AdEnvelope<T>>(agentUrl(path), {
      method: init.method ?? "GET",
      headers: headers(ctx.key),
      ...(init.body ? { body: init.body } : {}),
      timeoutMs: init.timeoutMs ?? 20_000,
      signal: ctx.signal,
    });
  await pace(`ad:${ctx.key}`, 150);
  let envelope: AdEnvelope<T>;
  try {
    envelope = await send();
  } catch (error) {
    const retriable =
      error instanceof HttpError && (error.status === 429 || error.status === 503) && !ctx.signal?.aborted;
    if (!retriable) throw describeError(error);
    await sleep(Math.min(2_000, error.retryAfterMs() ?? 400), ctx.signal);
    await pace(`ad:${ctx.key}`, 150);
    try {
      envelope = await send();
    } catch (retryError) {
      throw describeError(retryError);
    }
  }
  if (envelope.status === "error" || envelope.error) {
    const code = envelope.error?.code ?? "error";
    const message = envelope.error?.message ?? "";
    if (/auth|apikey|bad.*key|expired/i.test(code) || /invalid.*key|expired|key rejected/i.test(message)) {
      throw new Error(
        `AllDebrid: key rejected or expired — check or renew your AllDebrid key${message ? ` (${message})` : ""}`,
      );
    }
    throw new Error(`AllDebrid: ${code} ${message}`.trim());
  }
  return envelope.data as T;
}

async function poster<T>(
  ctx: DebridContext,
  path: string,
  fields: Record<string, string | number | boolean | string[] | undefined>,
  timeoutMs = 20_000,
): Promise<T> {
  return request<T>(ctx, path, { method: "POST", body: formBody(fields), timeoutMs });
}

async function listMagnets(ctx: DebridContext): Promise<AdMagnet[]> {
  return listCache.getOrSet(cacheKey(["ad-list", ctx.key]), 45_000, async () => {
    const data = await request<{ magnets?: AdMagnet[] }>(ctx, "/magnet/status", { timeoutMs: 15_000 });
    return Array.isArray(data?.magnets) ? data.magnets : [];
  });
}

async function upload(ctx: DebridContext, magnet: string): Promise<AdMagnet> {
  const data = await poster<{ magnets?: AdMagnet[] }>(ctx, "/magnet/upload", { "magnets[]": magnet }, 30_000);
  const item = data?.magnets?.[0];
  if (item?.id !== undefined) {
    materialCache.set(cacheKey(["ad-mat", ctx.key, item.hash ?? magnet]), { id: String(item.id) });
    return item;
  }
  throw new Error("AllDebrid did not return a magnet id");
}

type MagnetStatus = AdMagnet | { magnets?: AdMagnet | AdMagnet[] } | { magnets?: AdMagnet[] };

async function getStatus(ctx: DebridContext, id: string): Promise<AdMagnet> {
  const data = await request<MagnetStatus>(ctx, `/magnet/status?id=${encodeURIComponent(id)}`, { timeoutMs: 15_000 });
  if (!data) return {};
  const magnets = (data as { magnets?: AdMagnet | AdMagnet[] }).magnets;
  if (Array.isArray(magnets)) return magnets[0] ?? {};
  if (magnets && typeof magnets === "object") return magnets;
  return data as AdMagnet;
}

async function waitReady(ctx: DebridContext, id: string, deadline: number): Promise<AdMagnet> {
  let last = "";
  while (Date.now() < deadline) {
    if (ctx.signal?.aborted) throw new Error("AllDebrid resolve aborted");
    const magnet = await getStatus(ctx, id);
    last = magnet.status ?? String(magnet.statusCode ?? "");
    if (magnet.statusCode === 4 || /ready/i.test(last)) return magnet;
    if (/error|expired|removed/i.test(last)) throw new Error(`AllDebrid magnet failed: ${last}`);
    await sleep(900, ctx.signal);
  }
  throw new Error(`AllDebrid timed out (last status: ${last || "unknown"})`);
}

async function unlock(
  ctx: DebridContext,
  link: string,
): Promise<{ link?: string; filename?: string; filesize?: number }> {
  return poster<{ link?: string; filename?: string; filesize?: number }>(ctx, "/link/unlock", { link }, 30_000);
}

/** Unrestrict any hoster link (FileJoker, K2S, TezFiles…) with AllDebrid. */
export async function unlockWebLink(ctx: DebridContext, link: string): Promise<ResolvedLink | undefined> {
  const data = await unlock(ctx, link);
  if (!data.link) return undefined;
  return {
    url: data.link,
    ...(data.filename ? { filename: data.filename } : {}),
    ...(data.filesize ? { size: data.filesize } : {}),
    provider: "alldebrid",
  };
}

export const allDebridProvider: DebridProvider = {
  id: "alldebrid",
  label: "AllDebrid",
  supportsTorrent: true,
  supportsUsenet: false,
  supportsCacheCheck: true,
  /** Auto-cache: add the magnet so AllDebrid starts caching it for this account. */
  async warm(candidate, ctx) {
    if (candidate.protocol !== "torrent") return;
    const hash = candidate.infoHash ?? extractHashFromMagnet(candidate.magnet ?? "");
    const magnet =
      candidate.magnet ?? (hash ? `magnet:?xt=urn:btih:${hash}&dn=${encodeURIComponent(candidate.title)}` : undefined);
    if (!hash || !magnet) return;
    await upload(ctx, magnet);
  },
  async library(ctx) {
    return (await listMagnets(ctx))
      .filter((m) => m.statusCode === 4 && m.name)
      .map((m) => ({ name: m.name as string, ...(m.hash ? { hash: m.hash.toLowerCase() } : {}) }));
  },
  async checkCached(hashes, ctx): Promise<Map<string, CachedResult>> {
    const out = new Map<string, CachedResult>();
    if (!hashes.length) return out;
    for (let i = 0; i < hashes.length; i += 20) {
      if (ctx.signal?.aborted) break;
      const batch = hashes.slice(i, i + 20);
      try {
        const data = await poster<{ magnets?: Array<{ hash?: string; instant?: boolean; files?: AdFile[] }> }>(
          ctx,
          "/magnet/instant",
          { "magnets[]": batch },
          8_000,
        );
        for (const magnet of data?.magnets ?? []) {
          if (!magnet.hash) continue;
          const files: CachedFile[] = (magnet.files ?? []).map((file) => ({
            ...(file.n ? { name: file.n } : { name: "" }),
            ...(file.s ? { size: file.s } : {}),
          }));
          out.set(magnet.hash.toLowerCase(), {
            cached: Boolean(magnet.instant),
            ...(magnet.instant && files.length ? { files } : {}),
          });
        }
      } catch (error) {
        ctx.logger.debug({ err: String(error) }, "AllDebrid cache check failed");
        break;
      }
    }
    return out;
  },
  async resolve(
    candidate: Candidate,
    query: SearchQuery,
    ctx: DebridContext,
    opts: DebridResolveOptions,
  ): Promise<ResolvedLink> {
    const hash = candidate.infoHash ?? extractHashFromMagnet(candidate.magnet ?? "");
    const magnet =
      candidate.magnet ?? (hash ? `magnet:?xt=urn:btih:${hash}&dn=${encodeURIComponent(candidate.title)}` : undefined);
    if (!hash || !magnet) throw new Error("AllDebrid needs an info hash or magnet");
    const cacheId = cacheKey(["ad-link", ctx.key, hash, query.season, query.episode, opts.fileHint]);
    const cached = linkCache.get(cacheId);
    if (cached) return cached;

    const deadline = Date.now() + Math.max(10_000, opts.timeoutMs);
    let magnetEntry: AdMagnet | undefined;
    try {
      magnetEntry = (await listMagnets(ctx)).find((m) => m.hash?.toLowerCase() === hash);
    } catch (error) {
      // A failed list read must not fall through to an upload that can duplicate the magnet.
      throw new Error(`AllDebrid could not read your magnet list (nothing was added): ${errorMessage(error)}`);
    }
    if (!magnetEntry?.id) {
      try {
        magnetEntry = await upload(ctx, magnet);
        listCache.delete(cacheKey(["ad-list", ctx.key]));
      } catch (error) {
        ctx.logger.debug({ err: String(error) }, "AllDebrid upload failed; retrying status list");
        magnetEntry = (await listMagnets(ctx).catch(() => [])).find((m) => m.hash?.toLowerCase() === hash);
        if (!magnetEntry?.id) throw error;
      }
    }
    const ready = await waitReady(ctx, String(magnetEntry.id), deadline);
    const links = ready.links ?? [];
    if (!links.length) throw new Error("AllDebrid returned no links");
    const picked = pickVideoFile(
      links.map((link) => ({
        ...(link.link ? { id: link.link } : {}),
        name: link.filename ?? "",
        ...(link.size ? { size: link.size } : {}),
      })),
      query,
    );
    const link = links[picked?.index ?? 0]?.link;
    if (!link) throw new Error("AllDebrid returned no usable link");
    const unlocked = await unlock(ctx, link);
    if (!unlocked.link) throw new Error("AllDebrid did not unlock a link");
    const resolved: ResolvedLink = {
      url: unlocked.link,
      ...(unlocked.filename ? { filename: unlocked.filename } : {}),
      ...(unlocked.filesize ? { size: unlocked.filesize } : {}),
      provider: "alldebrid",
    };
    linkCache.set(cacheId, resolved);
    return resolved;
  },
};

export function resetAllDebridCachesForTests(): void {
  linkCache.clear();
  materialCache.clear();
  listCache.clear();
}

export { HttpError };
