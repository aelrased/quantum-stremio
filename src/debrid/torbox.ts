import { createCache, cacheKey } from "../core/cache.js";
import { HttpError } from "../core/http.js";
import { pace } from "../core/pacer.js";
import { extractHashFromMagnet, isVideoFile, pickVideoFile, sleep } from "../core/util.js";
import type { CachedFile, CachedResult, Candidate, ResolvedLink, SearchQuery } from "../core/types.js";
import type { DebridContext, DebridProvider, DebridResolveOptions } from "./types.js";

const BASE = "https://api.torbox.app/v1/api";

const linkCache = createCache<ResolvedLink>({ max: 1200, ttlMs: 2.5 * 60 * 60_000 });
const materialCache = createCache<{ id: string }>({ max: 1000, ttlMs: 24 * 60 * 60_000 });
const listCache = createCache<TorboxItem[]>({ max: 20, ttlMs: 30_000 });
/** Files reported by `checkcached`, so a cached torrent's video can be picked without a wait. */
const cachedFiles = createCache<TorboxFile[]>({ max: 2000, ttlMs: 30 * 60_000 });

interface TorboxEnvelope<T> {
  success?: boolean;
  error?: string | null;
  detail?: string;
  data?: T;
}

interface TorboxFile {
  id?: number;
  name?: string;
  short_name?: string;
  size?: number;
}

interface TorboxItem {
  id?: number;
  hash?: string;
  name?: string;
  size?: number;
  download_state?: string;
  download_finished?: boolean;
  download_present?: boolean;
  progress?: number;
  files?: TorboxFile[];
  usenet_id?: number;
  usenetdownload_id?: number;
}

function headers(key: string): Record<string, string> {
  return { authorization: `Bearer ${key}`, accept: "application/json" };
}

async function request<T>(
  ctx: DebridContext,
  path: string,
  init: { method?: string; body?: BodyInit; timeoutMs?: number } = {},
): Promise<T> {
  await pace(`tb:${ctx.key}`, 140);
  let envelope: TorboxEnvelope<T>;
  try {
    envelope = await ctx.http.json<TorboxEnvelope<T>>(`${BASE}${path}`, {
      method: init.method ?? "GET",
      headers: headers(ctx.key),
      ...(init.body ? { body: init.body } : {}),
      timeoutMs: init.timeoutMs ?? 22_000,
      signal: ctx.signal,
    });
  } catch (error) {
    // TorBox answers 429/503 with `Retry-After`; one short retry keeps a search from failing.
    const retry = error instanceof HttpError ? error.retryAfterMs() : undefined;
    const retriable = error instanceof HttpError && (error.status === 429 || error.status === 503);
    if (!retriable || ctx.signal?.aborted) throw error;
    await sleep(Math.min(2_000, retry ?? 400), ctx.signal);
    await pace(`tb:${ctx.key}`, 140);
    envelope = await ctx.http.json<TorboxEnvelope<T>>(`${BASE}${path}`, {
      method: init.method ?? "GET",
      headers: headers(ctx.key),
      ...(init.body ? { body: init.body } : {}),
      timeoutMs: init.timeoutMs ?? 22_000,
      signal: ctx.signal,
    });
  }
  if (envelope.success === false) {
    throw new Error(`TorBox: ${envelope.detail ?? envelope.error ?? "request failed"}`);
  }
  return (envelope.data ?? envelope) as T;
}

async function myList(ctx: DebridContext, id?: string): Promise<TorboxItem[]> {
  const cacheId = cacheKey(["tb-list", ctx.key, id]);
  return listCache.getOrSet(cacheId, id ? 2_000 : 30_000, async () => {
    const url = `/torrents/mylist?bypass_cache=true${id ? `&id=${encodeURIComponent(id)}` : ""}`;
    const data = await request<TorboxItem | TorboxItem[]>(ctx, url, { timeoutMs: 16_000 });
    return Array.isArray(data) ? data : data ? [data] : [];
  });
}

function isReady(item: TorboxItem): boolean {
  const state = (item.download_state ?? "").toLowerCase();
  return (
    item.download_finished === true ||
    item.download_present === true ||
    state === "completed" ||
    state === "cached" ||
    state === "finished"
  );
}

function toCachedFile(file: TorboxFile): CachedFile {
  return {
    ...(file.id !== undefined ? { id: file.id } : {}),
    name: file.name ?? file.short_name ?? "",
    ...(file.size ? { size: file.size } : {}),
  };
}

function filesFrom(item: TorboxItem): CachedFile[] {
  return (item.files ?? []).map(toCachedFile);
}

async function createTorrent(ctx: DebridContext, magnet: string, cachedOnly: boolean): Promise<string | undefined> {
  const form = new FormData();
  form.append("magnet", magnet);
  form.append("seed", "3");
  form.append("allow_zip", "false");
  if (cachedOnly) form.append("add_only_if_cached", "true");
  await pace(`tb:${ctx.key}`, 160);
  const envelope = await ctx.http.json<TorboxEnvelope<{ torrent_id?: number; id?: number }>>(
    `${BASE}/torrents/createtorrent`,
    {
      method: "POST",
      headers: headers(ctx.key),
      body: form,
      timeoutMs: 30_000,
      signal: ctx.signal,
    },
  );
  if (envelope.success === false) {
    throw new Error(`TorBox: ${envelope.detail ?? envelope.error ?? "create failed"}`);
  }
  const id = envelope.data?.torrent_id ?? envelope.data?.id;
  return id !== undefined ? String(id) : undefined;
}

/**
 * Queue an uncached torrent without waiting. `asynccreatetorrent` returns as soon as TorBox has the
 * metadata, which is what auto-caching needs.
 */
async function createTorrentAsync(ctx: DebridContext, magnet: string): Promise<string | undefined> {
  const form = new FormData();
  form.append("magnet", magnet);
  form.append("seed", "3");
  form.append("allow_zip", "false");
  const data = await request<{ torrent_id?: number; id?: number }>(ctx, "/torrents/asynccreatetorrent", {
    method: "POST",
    body: form,
    timeoutMs: 30_000,
  });
  const id = data?.torrent_id ?? data?.id;
  return id !== undefined ? String(id) : undefined;
}

async function waitTorrent(ctx: DebridContext, id: string, deadline: number): Promise<TorboxItem> {
  let last = "";
  let missing = 0;
  while (Date.now() < deadline) {
    if (ctx.signal?.aborted) throw new Error("TorBox resolve aborted");
    const item = (await myList(ctx, id))[0];
    if (!item) {
      // A cached id that is no longer in the account (deleted, or a different token) should fail
      // fast instead of burning the whole resolve budget.
      if (++missing >= 4) throw new Error("TorBox torrent is not in this account");
      await sleep(800, ctx.signal);
      continue;
    }
    missing = 0;
    last = item.download_state ?? "";
    if (isReady(item)) return item;
    if (/error|failed|missing/i.test(last)) throw new Error(`TorBox torrent failed: ${last}`);
    await sleep(900, ctx.signal);
  }
  throw new Error(`TorBox timed out (last state: ${last || "unknown"})`);
}

/** Add a torrent: ask for cached-only first so an uncached release is not queued by accident. */
async function addTorrent(ctx: DebridContext, magnet: string): Promise<string> {
  try {
    const cached = await createTorrent(ctx, magnet, true);
    if (cached) return cached;
  } catch {
    // DOWNLOAD_NOT_CACHED (404): fall through and add it normally.
  }
  const id = await createTorrent(ctx, magnet, false);
  if (!id) throw new Error("TorBox did not return a torrent id");
  return id;
}

async function requestDownload(
  ctx: DebridContext,
  basePath: "torrents" | "usenet",
  id: string,
  fileId: string,
  appendName: boolean,
): Promise<string> {
  const url = new URL(`${BASE}/${basePath}/requestdl`);
  url.searchParams.set("token", ctx.key);
  url.searchParams.set(basePath === "torrents" ? "torrent_id" : "usenet_id", id);
  url.searchParams.set("file_id", fileId);
  url.searchParams.set("redirect", "false");
  if (appendName) url.searchParams.set("append_name", "true");
  if (ctx.clientIp) url.searchParams.set("user_ip", ctx.clientIp);
  await pace(`tb:${ctx.key}`, 140);
  const envelope = await ctx.http.json<TorboxEnvelope<string | { url?: string }>>(url.toString(), {
    headers: headers(ctx.key),
    timeoutMs: 25_000,
    signal: ctx.signal,
  });
  if (envelope.success === false) {
    throw new Error(`TorBox: ${envelope.detail ?? envelope.error ?? "download link failed"}`);
  }
  const data = envelope.data;
  if (typeof data === "string") return data;
  if (data?.url) return data.url;
  throw new Error("TorBox returned no download URL");
}

async function resolveTorrent(
  candidate: Candidate,
  query: SearchQuery,
  ctx: DebridContext,
  opts: DebridResolveOptions,
): Promise<ResolvedLink> {
  const hash = candidate.infoHash ?? extractHashFromMagnet(candidate.magnet ?? "");
  const magnet =
    candidate.magnet ?? (hash ? `magnet:?xt=urn:btih:${hash}&dn=${encodeURIComponent(candidate.title)}` : undefined);
  if (!hash || !magnet) throw new Error("TorBox needs an info hash or magnet");
  const cacheId = cacheKey(["tb-link", ctx.key, ctx.clientIp, hash, query.season, query.episode, opts.fileHint]);
  const cached = linkCache.get(cacheId);
  if (cached) return cached;

  const deadline = Date.now() + Math.max(12_000, opts.timeoutMs);
  const known = (await myList(ctx).catch(() => [])).find((entry) => entry.hash?.toLowerCase() === hash);
  let id = known?.id !== undefined ? String(known.id) : materialCache.get(cacheKey(["tb-mat", ctx.key, hash]))?.id;
  if (!id) {
    id = await addTorrent(ctx, magnet);
    listCache.clear();
    materialCache.set(cacheKey(["tb-mat", ctx.key, hash]), { id });
  }
  if (!id) throw new Error("TorBox could not resolve the torrent id");
  const ready = known && isReady(known) && known.files?.length ? known : await waitTorrent(ctx, id, deadline);
  const files = filesFrom(ready).length ? filesFrom(ready) : (cachedFiles.get(hash) ?? []).map(toCachedFile);
  const picked = pickVideoFile(files, query);
  if (!picked?.file.id) throw new Error("TorBox torrent contains no video files");
  const url = await requestDownload(ctx, "torrents", id, String(picked.file.id), true);
  const resolved: ResolvedLink = {
    url,
    ...(picked.file.name ? { filename: picked.file.name } : {}),
    ...(picked.file.size ? { size: picked.file.size } : {}),
    provider: "torbox",
  };
  linkCache.set(cacheId, resolved);
  return resolved;
}

async function createUsenet(ctx: DebridContext, candidate: Candidate): Promise<string | undefined> {
  if (!candidate.nzbUrl) throw new Error("TorBox usenet candidate has no NZB URL");
  const form = new FormData();
  try {
    const nzb = await ctx.http.buffer(candidate.nzbUrl, {
      headers: { ...(candidate.nzbHeaders ?? {}), accept: "application/x-nzb, application/xml, */*" },
      timeoutMs: 25_000,
      signal: ctx.signal,
      publicOnly: true,
    });
    const bytes = new Uint8Array(nzb.data.byteLength);
    bytes.set(nzb.data);
    form.append("file", new Blob([bytes], { type: "application/x-nzb" }), `${candidate.title.slice(0, 60)}.nzb`);
  } catch {
    form.append("link", candidate.nzbUrl);
  }
  form.append("post_processing", "-1");
  await pace(`tb:${ctx.key}`, 160);
  const envelope = await ctx.http.json<TorboxEnvelope<{ usenetdownload_id?: number; usenet_id?: number; id?: number }>>(
    `${BASE}/usenet/createusenetdownload`,
    {
      method: "POST",
      headers: headers(ctx.key),
      body: form,
      timeoutMs: 40_000,
      signal: ctx.signal,
    },
  );
  if (envelope.success === false) {
    throw new Error(`TorBox usenet: ${envelope.detail ?? envelope.error ?? "create failed"}`);
  }
  const id = envelope.data?.usenetdownload_id ?? envelope.data?.usenet_id ?? envelope.data?.id;
  return id !== undefined ? String(id) : undefined;
}

async function waitUsenet(ctx: DebridContext, id: string, deadline: number): Promise<TorboxItem> {
  let last = "";
  while (Date.now() < deadline) {
    if (ctx.signal?.aborted) throw new Error("TorBox usenet resolve aborted");
    const data = await request<TorboxItem | TorboxItem[]>(
      ctx,
      `/usenet/mylist?id=${encodeURIComponent(id)}&bypass_cache=true`,
      { timeoutMs: 16_000 },
    );
    const item = Array.isArray(data) ? data[0] : data;
    if (item) {
      last = item.download_state ?? "";
      if (isReady(item)) return item;
      if (/error|failed|missing/i.test(last)) throw new Error(`TorBox usenet failed: ${last}`);
    }
    await sleep(1_000, ctx.signal);
  }
  throw new Error(`TorBox usenet timed out (last state: ${last || "unknown"})`);
}

async function resolveUsenet(
  candidate: Candidate,
  query: SearchQuery,
  ctx: DebridContext,
  opts: DebridResolveOptions,
): Promise<ResolvedLink> {
  const cacheId = cacheKey(["tb-usenet", ctx.key, candidate.nzbUrl, query.season, query.episode, opts.fileHint]);
  const cached = linkCache.get(cacheId);
  if (cached) return cached;
  const deadline = Date.now() + Math.max(20_000, opts.timeoutMs);
  const id = await createUsenet(ctx, candidate);
  if (!id) throw new Error("TorBox did not return a usenet id");
  const ready = await waitUsenet(ctx, id, deadline);
  const picked = pickVideoFile(filesFrom(ready), query);
  if (!picked?.file.id) throw new Error("TorBox usenet download contains no video files");
  const url = await requestDownload(ctx, "usenet", id, String(picked.file.id), true);
  const resolved: ResolvedLink = {
    url,
    ...(picked.file.name ? { filename: picked.file.name } : {}),
    ...(picked.file.size ? { size: picked.file.size } : {}),
    provider: "torbox",
  };
  linkCache.set(cacheId, resolved);
  return resolved;
}

async function requestWebDownload(ctx: DebridContext, id: string, fileId: string): Promise<string> {
  const url = new URL(`${BASE}/webdl/requestdl`);
  url.searchParams.set("token", ctx.key);
  url.searchParams.set("web_id", id);
  url.searchParams.set("file_id", fileId);
  url.searchParams.set("redirect", "false");
  url.searchParams.set("append_name", "true");
  if (ctx.clientIp) url.searchParams.set("user_ip", ctx.clientIp);
  await pace(`tb:${ctx.key}`, 140);
  const envelope = await ctx.http.json<TorboxEnvelope<string | { url?: string }>>(url.toString(), {
    headers: headers(ctx.key),
    timeoutMs: 25_000,
    signal: ctx.signal,
  });
  if (envelope.success === false) {
    throw new Error(`TorBox: ${envelope.detail ?? envelope.error ?? "web download link failed"}`);
  }
  const data = envelope.data;
  if (typeof data === "string") return data;
  if (data?.url) return data.url;
  throw new Error("TorBox returned no web download URL");
}

/** Unrestrict a hoster link (FileJoker, K2S, TezFiles…) through TorBox web downloads. */
export async function webDownloadLink(
  ctx: DebridContext,
  link: string,
  timeoutMs = 75_000,
): Promise<ResolvedLink | undefined> {
  const form = new FormData();
  form.append("link", link);
  await pace(`tb:${ctx.key}`, 160);
  const created = await ctx.http.json<TorboxEnvelope<{ webdownload_id?: number; web_id?: number; id?: number }>>(
    `${BASE}/webdl/createwebdownload`,
    {
      method: "POST",
      headers: headers(ctx.key),
      body: form,
      timeoutMs: 40_000,
      signal: ctx.signal,
    },
  );
  if (created.success === false) {
    throw new Error(`TorBox web download: ${created.detail ?? created.error ?? "create failed"}`);
  }
  const rawId = created.data?.webdownload_id ?? created.data?.web_id ?? created.data?.id;
  if (rawId === undefined) throw new Error("TorBox did not return a web download id");
  const id = String(rawId);
  const deadline = Date.now() + Math.max(20_000, timeoutMs);
  let last = "";
  while (Date.now() < deadline) {
    if (ctx.signal?.aborted) throw new Error("TorBox web resolve aborted");
    const data = await request<TorboxItem | TorboxItem[]>(
      ctx,
      `/webdl/mylist?id=${encodeURIComponent(id)}&bypass_cache=true`,
      { timeoutMs: 16_000 },
    );
    const item = Array.isArray(data) ? data[0] : data;
    if (item) {
      last = item.download_state ?? "";
      if (isReady(item)) {
        const picked = pickVideoFile(filesFrom(item), { title: "" });
        const file = picked?.file ?? filesFrom(item)[0];
        if (!file?.id) throw new Error("TorBox web download contains no files");
        const url = await requestWebDownload(ctx, id, String(file.id));
        return {
          url,
          ...(file.name ? { filename: file.name } : {}),
          ...(file.size ? { size: file.size } : {}),
          provider: "torbox",
        };
      }
      if (/error|failed|missing/i.test(last)) throw new Error(`TorBox web download failed: ${last}`);
    }
    await sleep(900, ctx.signal);
  }
  throw new Error(`TorBox web download timed out (last state: ${last || "unknown"})`);
}

export const torboxProvider: DebridProvider = {
  id: "torbox",
  label: "TorBox",
  supportsTorrent: true,
  supportsUsenet: true,
  supportsCacheCheck: true,
  async warm(candidate, ctx) {
    if (candidate.protocol === "nzb") {
      if (!candidate.nzbUrl) return;
      await createUsenet(ctx, candidate);
      listCache.clear();
      return;
    }
    if (candidate.protocol !== "torrent") return;
    const hash = candidate.infoHash ?? extractHashFromMagnet(candidate.magnet ?? "");
    const magnet =
      candidate.magnet ?? (hash ? `magnet:?xt=urn:btih:${hash}&dn=${encodeURIComponent(candidate.title)}` : undefined);
    if (!hash || !magnet) return;
    const id = await createTorrentAsync(ctx, magnet);
    if (id) materialCache.set(cacheKey(["tb-mat", ctx.key, hash]), { id });
    listCache.clear();
  },
  async library(ctx) {
    return (await myList(ctx))
      .filter((item) => isReady(item) && item.name)
      .map((item) => ({ name: item.name as string, ...(item.hash ? { hash: item.hash.toLowerCase() } : {}) }));
  },
  async checkCached(hashes, ctx): Promise<Map<string, CachedResult>> {
    const out = new Map<string, CachedResult>();
    if (!hashes.length) return out;
    for (let i = 0; i < hashes.length; i += 50) {
      const batch = hashes.slice(i, i + 50);
      try {
        await pace(`tb:${ctx.key}`, 140);
        const envelope = await ctx.http.json<
          TorboxEnvelope<Array<{ hash?: string; files?: TorboxFile[] }> | Record<string, { files?: TorboxFile[] }>>
        >(`${BASE}/torrents/checkcached?hash=${encodeURIComponent(batch.join(","))}&format=list&list_files=true`, {
          headers: headers(ctx.key),
          timeoutMs: 9_000,
          signal: ctx.signal,
        });
        if (envelope.success === false) continue;
        const data = envelope.data;
        if (Array.isArray(data)) {
          for (const item of data) {
            if (!item.hash) continue;
            const hash = item.hash.toLowerCase();
            if (item.files?.length) cachedFiles.set(hash, item.files);
            out.set(hash, {
              cached: true,
              ...(item.files?.length ? { files: item.files.map(toCachedFile) } : {}),
            });
          }
        } else if (data && typeof data === "object") {
          for (const [rawHash, value] of Object.entries(data)) {
            const hash = rawHash.toLowerCase();
            if (value?.files?.length) cachedFiles.set(hash, value.files);
            out.set(hash, {
              cached: true,
              ...(value?.files?.length ? { files: value.files.map(toCachedFile) } : {}),
            });
          }
        }
      } catch (error) {
        ctx.logger.debug({ err: String(error) }, "TorBox cache check failed");
      }
    }
    for (const hash of hashes) if (!out.has(hash)) out.set(hash, { cached: false });
    return out;
  },
  async resolve(candidate, query, ctx, opts): Promise<ResolvedLink> {
    return candidate.protocol === "nzb"
      ? resolveUsenet(candidate, query, ctx, opts)
      : resolveTorrent(candidate, query, ctx, opts);
  },
};

export function resetTorboxCachesForTests(): void {
  linkCache.clear();
  materialCache.clear();
  listCache.clear();
  cachedFiles.clear();
}

export { isVideoFile };
