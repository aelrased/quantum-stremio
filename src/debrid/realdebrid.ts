import { createCache, cacheKey } from "../core/cache.js";
import { HttpError, formBody } from "../core/http.js";
import { pace } from "../core/pacer.js";
import { sleep, extractHashFromMagnet, pickVideoFile } from "../core/util.js";
import type { CachedFile, CachedResult, Candidate, ResolvedLink, SearchQuery } from "../core/types.js";
import type { DebridContext, DebridProvider, DebridResolveOptions } from "./types.js";

const BASE = "https://api.real-debrid.com/rest/1.0";
const USER_AGENT = "QuantumStremio/1.0";

const linkCache = createCache<ResolvedLink>({ max: 1500, ttlMs: 4 * 60 * 60_000 });
const materialCache = createCache<{ id: string }>({ max: 800, ttlMs: 24 * 60 * 60_000 });
const listCache = createCache<RdTorrent[]>({ max: 20, ttlMs: 45_000 });
let availabilityDisabledUntil = 0;

interface RdFile {
  id: number;
  path: string;
  bytes: number;
  selected: number;
}

interface RdTorrent {
  id: string;
  hash?: string;
  status?: string;
  filename?: string;
  bytes?: number;
  progress?: number;
  files?: RdFile[];
  links?: string[];
}

interface RdInfo extends RdTorrent {
  files?: RdFile[];
  links?: string[];
}

interface RdUnrestricted {
  download?: string;
  filename?: string;
  filesize?: number;
}

interface RdAvailabilityFile {
  filename?: string;
  filesize?: number;
}

function headers(key: string): Record<string, string> {
  return {
    authorization: `Bearer ${key}`,
    "user-agent": USER_AGENT,
    accept: "application/json",
  };
}

function describeError(error: unknown): unknown {
  if (!(error instanceof HttpError)) return error;
  let parsed: { error?: unknown; message?: unknown; detail?: unknown };
  try {
    parsed = JSON.parse(error.body) as { error?: unknown; message?: unknown; detail?: unknown };
  } catch {
    // Non-JSON error bodies keep the HTTP status message.
    return error;
  }
  const value = parsed.error ?? parsed.detail ?? parsed.message;
  const apiError = typeof value === "string" && value.trim() ? value.trim().slice(0, 120) : undefined;
  if (!apiError) return error;
  const hint = error.status === 401 ? "key rejected or expired — check or renew your Real-Debrid key" : apiError;
  return new HttpError(
    `Real-Debrid: ${hint} (HTTP ${error.status})`,
    error.status,
    error.body,
    error.url,
    error.headers,
  );
}

async function request<T>(
  ctx: DebridContext,
  path: string,
  init: { method?: string; body?: BodyInit; timeoutMs?: number } = {},
): Promise<T> {
  const url = `${BASE}${path}`;
  const send = () => {
    const options = {
      method: init.method ?? "GET",
      headers: headers(ctx.key),
      ...(init.body ? { body: init.body } : {}),
      timeoutMs: init.timeoutMs ?? 20_000,
      signal: ctx.signal,
    };
    return ctx.http.json<T>(url, options);
  };
  await pace(`rd:${ctx.key}`, 120);
  let failure: unknown;
  try {
    return await send();
  } catch (error) {
    failure = error;
  }
  if (failure instanceof HttpError && (failure.status === 429 || failure.status === 503) && !ctx.signal?.aborted) {
    const retry = failure.retryAfterMs();
    await sleep(Math.min(2_000, retry ?? 400), ctx.signal);
    await pace(`rd:${ctx.key}`, 120);
    try {
      return await send();
    } catch (error) {
      failure = error;
    }
  }
  throw describeError(failure);
}

async function formRequest<T>(
  ctx: DebridContext,
  path: string,
  fields: Record<string, string | number | boolean | string[] | undefined>,
  timeoutMs = 20_000,
): Promise<T> {
  return request<T>(ctx, path, {
    method: "POST",
    body: formBody(fields),
    timeoutMs,
  });
}

async function getTorrentInfo(ctx: DebridContext, id: string): Promise<RdInfo> {
  return request<RdInfo>(ctx, `/torrents/info/${encodeURIComponent(id)}`, { timeoutMs: 15_000 });
}

async function listTorrents(ctx: DebridContext): Promise<RdTorrent[]> {
  return listCache.getOrSet(cacheKey(["rd-list", ctx.key]), 45_000, async () => {
    const data = await request<RdTorrent[]>(ctx, "/torrents?limit=100", { timeoutMs: 15_000 });
    return Array.isArray(data) ? data : [];
  });
}

async function selectAllFiles(ctx: DebridContext, id: string): Promise<void> {
  await formRequest<unknown>(ctx, `/torrents/selectFiles/${encodeURIComponent(id)}`, { files: "all" }, 15_000);
}

async function waitUntilReady(ctx: DebridContext, id: string, deadline: number): Promise<RdInfo> {
  let selected = false;
  let lastStatus = "";
  while (Date.now() < deadline) {
    if (ctx.signal?.aborted) throw new Error("Real-Debrid resolve aborted");
    const info = await getTorrentInfo(ctx, id);
    const status = info.status ?? "unknown";
    lastStatus = status;
    if (status === "downloaded") return info;
    if (status === "waiting_files_selection") {
      if (!selected) {
        await selectAllFiles(ctx, id);
        selected = true;
      }
    } else if (["magnet_error", "error", "virus", "dead"].includes(status)) {
      throw new Error(`Real-Debrid torrent ${id} failed: ${status}`);
    }
    await sleep(850, ctx.signal);
  }
  throw new Error(`Real-Debrid timed out (last status: ${lastStatus || "unknown"})`);
}

async function ensureTorrent(ctx: DebridContext, hash: string, magnet: string, _deadline: number): Promise<string> {
  const cached = materialCache.get(cacheKey(["rd-mat", ctx.key, hash]));
  if (cached) return cached.id;

  let listed: RdTorrent[];
  try {
    listed = await listTorrents(ctx);
  } catch (error) {
    // A timeout/429 while reading the account must not turn into a blind add that can create a
    // duplicate torrent; surface the failure and let the caller retry later.
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Real-Debrid could not read your torrent list (nothing was added): ${message}`);
  }
  const existing = listed.find((torrent) => torrent.hash?.toLowerCase() === hash);
  if (existing?.id) {
    materialCache.set(cacheKey(["rd-mat", ctx.key, hash]), { id: existing.id });
    return existing.id;
  }

  const added = await formRequest<{ id?: string; uri?: string }>(
    ctx,
    "/torrents/addMagnet",
    {
      magnet,
      ...(ctx.clientIp ? { ip: ctx.clientIp } : {}),
    },
    30_000,
  );
  if (!added.id) throw new Error("Real-Debrid did not return a torrent id");
  materialCache.set(cacheKey(["rd-mat", ctx.key, hash]), { id: added.id });
  listCache.delete(cacheKey(["rd-list", ctx.key]));
  return added.id;
}

function filesFromInfo(info: RdInfo): CachedFile[] {
  return (info.files ?? []).map((file) => ({
    id: file.id,
    name: file.path,
    size: file.bytes,
  }));
}

async function unrestrict(ctx: DebridContext, link: string): Promise<RdUnrestricted> {
  return formRequest<RdUnrestricted>(
    ctx,
    "/unrestrict/link",
    {
      link,
      ...(ctx.clientIp ? { ip: ctx.clientIp } : {}),
    },
    30_000,
  );
}

/** Unrestrict any hoster link (FileJoker, K2S, TezFiles…) with Real-Debrid. */
export async function unrestrictWebLink(ctx: DebridContext, link: string): Promise<ResolvedLink | undefined> {
  const data = await unrestrict(ctx, link);
  if (!data.download) return undefined;
  return {
    url: data.download,
    ...(data.filename ? { filename: data.filename } : {}),
    ...(data.filesize ? { size: data.filesize } : {}),
    provider: "realdebrid",
  };
}

export const realDebridProvider: DebridProvider = {
  id: "realdebrid",
  label: "Real-Debrid",
  supportsTorrent: true,
  supportsUsenet: false,
  supportsCacheCheck: true,
  async library(ctx) {
    return (await listTorrents(ctx))
      .filter((t) => t.status === "downloaded" && t.filename)
      .map((t) => ({ name: t.filename as string, ...(t.hash ? { hash: t.hash.toLowerCase() } : {}) }));
  },
  async warm(candidate, ctx) {
    if (candidate.protocol !== "torrent") return;
    const hash = candidate.infoHash ?? extractHashFromMagnet(candidate.magnet ?? "");
    const magnet =
      candidate.magnet ?? (hash ? `magnet:?xt=urn:btih:${hash}&dn=${encodeURIComponent(candidate.title)}` : undefined);
    if (!hash || !magnet) return;
    const id = await ensureTorrent(ctx, hash, magnet, Date.now() + 15_000);
    // A magnet added without file selection sits in "waiting_files_selection" and never downloads.
    await formRequest(ctx, `/torrents/selectFiles/${encodeURIComponent(id)}`, { files: "all" }).catch(() => undefined);
  },
  async checkCached(hashes, ctx): Promise<Map<string, CachedResult>> {
    const out = new Map<string, CachedResult>();
    if (!hashes.length) return out;
    if (Date.now() < availabilityDisabledUntil) return out;
    // Check every hash in batches: the first 40 are not the only releases a search can offer.
    for (let i = 0; i < hashes.length; i += 40) {
      if (ctx.signal?.aborted) break;
      const batch = hashes.slice(i, i + 40);
      try {
        const data = await request<Record<string, { rd?: Array<Record<string, RdAvailabilityFile>> }>>(
          ctx,
          `/torrents/instantAvailability/${batch.join("/")}`,
          { timeoutMs: 7_000 },
        );
        const entries = new Map(
          Object.entries(data && typeof data === "object" ? data : {}).map(([key, value]) => [
            key.toLowerCase(),
            value,
          ]),
        );
        for (const hash of batch) {
          const entry = entries.get(hash.toLowerCase());
          const rd = entry?.rd;
          if (!Array.isArray(rd) || !rd.length) {
            out.set(hash, { cached: false });
            continue;
          }
          const files: CachedFile[] = [];
          for (const [fileId, file] of Object.entries(rd[0] ?? {})) {
            const id = Number(fileId);
            files.push({
              ...(Number.isFinite(id) ? { id } : {}),
              name: file.filename ?? "",
              ...(file.filesize ? { size: file.filesize } : {}),
            });
          }
          out.set(hash, { cached: true, ...(files.length ? { files } : {}) });
        }
      } catch (error) {
        if (error instanceof HttpError && (error.status === 403 || error.status === 501 || error.status === 404)) {
          availabilityDisabledUntil = Date.now() + 60 * 60_000;
          ctx.logger.debug({ source: "realdebrid" }, "instant availability unavailable; using on-demand resolution");
          break;
        }
        ctx.logger.debug({ err: String(error) }, "Real-Debrid cache check failed");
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
    if (!hash || !magnet) throw new Error("Real-Debrid needs an info hash or magnet");
    const cacheId = cacheKey(["rd-link", ctx.key, ctx.clientIp, hash, query.season, query.episode, opts.fileHint]);
    const cached = linkCache.get(cacheId);
    if (cached) return cached;

    const deadline = Date.now() + Math.max(10_000, opts.timeoutMs);
    const id = await ensureTorrent(ctx, hash, magnet, deadline);
    let info = await waitUntilReady(ctx, id, deadline);
    if (!info.files?.length) info = await getTorrentInfo(ctx, id);
    const picked = pickVideoFile(filesFromInfo(info), query);
    if (!picked) throw new Error("Real-Debrid torrent contains no video files");

    let links = info.links ?? [];
    if (!links.length) {
      // Links can appear a moment after the status flips to downloaded.
      await sleep(700, ctx.signal);
      info = await getTorrentInfo(ctx, id);
      links = info.links ?? [];
    }
    if (!links.length) throw new Error("Real-Debrid returned no download links");

    const fileIndex = (info.files ?? []).findIndex((file) => file.id === picked.file.id);
    const link = links[fileIndex >= 0 ? fileIndex : 0] ?? links[0];
    if (!link) throw new Error("Real-Debrid returned no usable download link");
    const unrestricted = await unrestrict(ctx, link);
    if (!unrestricted.download) throw new Error("Real-Debrid did not return a download URL");
    const resolved: ResolvedLink = {
      url: unrestricted.download,
      ...((unrestricted.filename ?? picked.file.name) ? { filename: unrestricted.filename ?? picked.file.name } : {}),
      ...((unrestricted.filesize ?? picked.file.size) ? { size: unrestricted.filesize ?? picked.file.size } : {}),
      provider: "realdebrid",
    };
    linkCache.set(cacheId, resolved);
    return resolved;
  },
};

export function resetRealDebridCachesForTests(): void {
  linkCache.clear();
  materialCache.clear();
  listCache.clear();
  availabilityDisabledUntil = 0;
}
