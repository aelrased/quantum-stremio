import { createCache, cacheKey } from "../core/cache.js";
import { formBody } from "../core/http.js";
import { pace } from "../core/pacer.js";
import { extractHashFromMagnet, pickVideoFile, sleep } from "../core/util.js";
import type { CachedResult, Candidate, ResolvedLink, SearchQuery } from "../core/types.js";
import type { DebridContext, DebridProvider, DebridResolveOptions } from "./types.js";

/**
 * Premiumize.me (API v1). Torrents resolve through `transfer/directdl`, which answers at once for
 * cached content; uncached magnets are added as a transfer and polled until finished, after which
 * `directdl` works too. File-host links (Rapidgator, 1fichier…) unlock through the same call.
 * The key goes in the POST body or the query string (Premiumize does not take it as a header);
 * HTTP errors only ever name the host and path.
 */

const BASE = "https://www.premiumize.me/api";

const linkCache = createCache<ResolvedLink>({ max: 1000, ttlMs: 4 * 60 * 60_000 });

interface PmEnvelope {
  status?: "success" | "error";
  message?: string;
}

interface PmContent {
  path?: string;
  size?: number | string;
  link?: string;
  stream_link?: string | null;
}

interface PmTransfer {
  id?: string;
  status?: string;
  message?: string;
  src?: string;
  progress?: number;
}

function check<T extends PmEnvelope>(data: T): T {
  if (data?.status === "error") throw new Error(`Premiumize: ${data.message ?? "error"}`);
  return data;
}

async function get<T extends PmEnvelope>(
  ctx: DebridContext,
  path: string,
  params: Record<string, string | string[]> = {},
  timeoutMs = 15_000,
): Promise<T> {
  await pace(`pm:${ctx.key}`, 120);
  const url = new URL(`${BASE}${path}`);
  url.searchParams.set("apikey", ctx.key);
  for (const [key, value] of Object.entries(params)) {
    for (const item of Array.isArray(value) ? value : [value]) url.searchParams.append(key, item);
  }
  return check(await ctx.http.json<T>(url.toString(), { timeoutMs, signal: ctx.signal }));
}

async function post<T extends PmEnvelope>(
  ctx: DebridContext,
  path: string,
  fields: Record<string, string>,
  timeoutMs = 30_000,
): Promise<T> {
  await pace(`pm:${ctx.key}`, 120);
  return check(
    await ctx.http.json<T>(`${BASE}${path}`, {
      method: "POST",
      body: formBody({ apikey: ctx.key, ...fields }),
      timeoutMs,
      signal: ctx.signal,
    }),
  );
}

async function directDownload(ctx: DebridContext, src: string): Promise<PmContent[]> {
  const data = await post<PmEnvelope & { content?: PmContent[] }>(ctx, "/transfer/directdl", { src });
  return Array.isArray(data.content) ? data.content : [];
}

function fileName(path: string | undefined): string {
  return (path ?? "").split("/").pop() ?? "";
}

function toResolved(item: PmContent): ResolvedLink | undefined {
  const url = item.link || item.stream_link;
  if (!url) return undefined;
  const size = Number(item.size);
  const name = fileName(item.path);
  return {
    url,
    ...(name ? { filename: name } : {}),
    ...(Number.isFinite(size) && size > 0 ? { size } : {}),
    provider: "premiumize",
  };
}

function pick(content: PmContent[], query: SearchQuery, hint?: string): PmContent | undefined {
  if (!content.length) return undefined;
  if (hint) {
    const exact = content.find((item) => fileName(item.path) === hint);
    if (exact) return exact;
  }
  const picked = pickVideoFile(
    content.map((item) => {
      const size = Number(item.size);
      return { name: fileName(item.path), ...(Number.isFinite(size) ? { size } : {}) };
    }),
    query,
  );
  return content[picked?.index ?? 0];
}

async function waitFinished(ctx: DebridContext, id: string, deadline: number): Promise<void> {
  let last = "";
  while (Date.now() < deadline) {
    if (ctx.signal?.aborted) throw new Error("Premiumize resolve aborted");
    const data = await get<PmEnvelope & { transfers?: PmTransfer[] }>(ctx, "/transfer/list");
    const transfer = (data.transfers ?? []).find((item) => item.id === id);
    last = transfer?.status ?? "missing";
    if (/finished|seeding/i.test(last)) return;
    if (/error|deleted|banned|timeout/i.test(last))
      throw new Error(`Premiumize transfer failed: ${transfer?.message ?? last}`);
    await sleep(1_500, ctx.signal);
  }
  throw new Error(`Premiumize timed out (last status: ${last || "unknown"})`);
}

/** Unlock a file-host link (Rapidgator, 1fichier, Nitroflare…) through Premiumize. */
export async function premiumizeWebLink(ctx: DebridContext, link: string): Promise<ResolvedLink | undefined> {
  const content = await directDownload(ctx, link);
  const first = content.find((item) => item.link || item.stream_link);
  return first ? toResolved(first) : undefined;
}

export const premiumizeProvider: DebridProvider = {
  id: "premiumize",
  label: "Premiumize",
  supportsTorrent: true,
  supportsUsenet: false,
  supportsCacheCheck: true,
  /** Auto-cache: start a transfer so Premiumize caches the release for this account. */
  async warm(candidate, ctx) {
    if (candidate.protocol !== "torrent") return;
    const hash = candidate.infoHash ?? extractHashFromMagnet(candidate.magnet ?? "");
    const magnet =
      candidate.magnet ?? (hash ? `magnet:?xt=urn:btih:${hash}&dn=${encodeURIComponent(candidate.title)}` : undefined);
    if (!hash || !magnet) return;
    await post<PmEnvelope & { id?: string }>(ctx, "/transfer/create", { src: magnet });
  },
  async checkCached(hashes, ctx): Promise<Map<string, CachedResult>> {
    const out = new Map<string, CachedResult>();
    if (!hashes.length) return out;
    for (let i = 0; i < hashes.length; i += 100) {
      if (ctx.signal?.aborted) break;
      const batch = hashes.slice(i, i + 100);
      try {
        const data = await get<PmEnvelope & { response?: boolean[]; filename?: Array<string | null> }>(
          ctx,
          "/cache/check",
          { "items[]": batch },
          8_000,
        );
        batch.forEach((hash, index) => {
          const cached = data.response?.[index] === true;
          const name = data.filename?.[index];
          out.set(hash.toLowerCase(), { cached, ...(cached && name ? { files: [{ name }] } : {}) });
        });
      } catch (error) {
        ctx.logger.debug({ err: String(error) }, "Premiumize cache check failed");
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
    if (!hash || !magnet) throw new Error("Premiumize needs an info hash or magnet");
    const cacheId = cacheKey(["pm-link", ctx.key, hash, query.season, query.episode, opts.fileHint]);
    const known = linkCache.get(cacheId);
    if (known) return known;

    let content = await directDownload(ctx, magnet).catch(() => [] as PmContent[]);
    if (!content.length) {
      // Not cached: start a transfer and wait for it, then ask again.
      const deadline = Date.now() + Math.max(10_000, opts.timeoutMs);
      const created = await post<PmEnvelope & { id?: string }>(ctx, "/transfer/create", { src: magnet });
      if (!created.id) throw new Error("Premiumize did not return a transfer id");
      await waitFinished(ctx, created.id, deadline);
      content = await directDownload(ctx, magnet);
    }
    const item = pick(content, query, opts.fileHint);
    const resolved = item ? toResolved(item) : undefined;
    if (!resolved) throw new Error("Premiumize returned no playable file");
    linkCache.set(cacheId, resolved);
    return resolved;
  },
};

export function resetPremiumizeCachesForTests(): void {
  linkCache.clear();
}
