import { createCache, cacheKey } from "../core/cache.js";
import { HttpError } from "../core/http.js";
import { pace } from "../core/pacer.js";
import { basename, extractHashFromMagnet, isVideoFile, pickVideoFile, sleep } from "../core/util.js";
import type { CachedResult, ResolvedLink, SearchQuery } from "../core/types.js";
import type { DebridContext, DebridProvider } from "./types.js";

const BASE = "https://offcloud.com/api";

const linkCache = createCache<ResolvedLink>({ max: 1000, ttlMs: 3.5 * 60 * 60_000 });
const historyCache = createCache<OcHistoryItem[]>({ max: 10, ttlMs: 45_000 });

interface OcHistoryItem {
  requestId?: string;
  status?: string;
  fileName?: string;
  originalLink?: string;
}

interface OcFile {
  id?: string;
  name?: string;
  size?: number;
  path?: string;
  url?: string;
}

interface OcStatus {
  status?: string | { status?: string };
  requestId?: string;
  fileName?: string;
  url?: string;
  links?: string[];
  files?: OcFile[];
}

function headers(key: string): Record<string, string> {
  return {
    authorization: `Bearer ${key}`,
    accept: "application/json",
  };
}

function withKey(key: string, path: string): string {
  const url = new URL(`${BASE}${path}`);
  url.searchParams.set("key", key);
  return url.toString();
}

function formBody(values: Record<string, string | string[]>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) {
    if (Array.isArray(value)) for (const item of value) params.append(`${key}[]`, item);
    else params.append(key, value);
  }
  return params.toString();
}

/**
 * Offcloud's API takes POST variables (form-encoded), not a JSON body. `json` remains only for
 * the undocumented `/cache/info` fallback; every documented call uses `form`.
 */
function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function describeError(error: unknown): unknown {
  if (!(error instanceof HttpError)) return error;
  if (error.status === 401 || error.status === 403) {
    return new HttpError(
      `Offcloud: key rejected or expired — check or renew your Offcloud key (HTTP ${error.status})`,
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
  init: { method?: string; form?: Record<string, string | string[]>; json?: unknown; timeoutMs?: number } = {},
): Promise<T> {
  const contentType =
    init.form !== undefined
      ? "application/x-www-form-urlencoded"
      : init.json !== undefined
        ? "application/json"
        : undefined;
  const body =
    init.form !== undefined ? formBody(init.form) : init.json !== undefined ? JSON.stringify(init.json) : undefined;
  const send = () =>
    ctx.http.json<T>(withKey(ctx.key, path), {
      method: init.method ?? (body !== undefined ? "POST" : "GET"),
      headers: {
        ...headers(ctx.key),
        ...(contentType ? { "content-type": contentType } : {}),
      },
      ...(body !== undefined ? { body } : {}),
      timeoutMs: init.timeoutMs ?? 20_000,
      signal: ctx.signal,
    });
  await pace(`oc:${ctx.key}`, 150);
  let data: T;
  try {
    data = await send();
  } catch (error) {
    const retriable =
      error instanceof HttpError && (error.status === 429 || error.status === 503) && !ctx.signal?.aborted;
    if (!retriable) throw describeError(error);
    await sleep(Math.min(2_000, error.retryAfterMs() ?? 400), ctx.signal);
    await pace(`oc:${ctx.key}`, 150);
    try {
      data = await send();
    } catch (retryError) {
      throw describeError(retryError);
    }
  }
  const apiError =
    data && typeof data === "object" && "error" in data ? (data as { error?: unknown }).error : undefined;
  if (typeof apiError === "string" && apiError.trim()) {
    const message = apiError.trim();
    if (/auth|key|token|expired|invalid|unauthor/i.test(message)) {
      throw new Error(`Offcloud: key rejected or expired — check or renew your Offcloud key (${message})`);
    }
    throw new Error(`Offcloud: ${message}`);
  }
  return data;
}

function hashFromUrl(url: string | undefined): string | undefined {
  return url ? extractHashFromMagnet(url) : undefined;
}

async function history(ctx: DebridContext): Promise<OcHistoryItem[]> {
  return historyCache.getOrSet(cacheKey(["oc-history", ctx.key]), 45_000, async () => {
    const data = await request<OcHistoryItem[] | { history?: OcHistoryItem[] }>(ctx, "/cloud/history", {
      timeoutMs: 15_000,
    });
    if (Array.isArray(data)) return data;
    return Array.isArray(data?.history) ? data.history : [];
  });
}

async function addCloud(ctx: DebridContext, url: string): Promise<{ requestId?: string; status?: string }> {
  const data = await request<OcStatus & { not_available?: string; error?: string }>(ctx, "/cloud", {
    method: "POST",
    form: { url },
    timeoutMs: 25_000,
  });
  if (data?.error) throw new Error(`Offcloud: ${data.error}`);
  if (data?.not_available) throw new Error(`Offcloud: plan does not cover ${data.not_available}`);
  const requestId = data?.requestId;
  if (!requestId) throw new Error("Offcloud did not return a request id");
  historyCache.delete(cacheKey(["oc-history", ctx.key]));
  return { requestId, status: typeof data.status === "string" ? data.status : undefined };
}

function statusOf(data: OcStatus | undefined): string {
  if (!data) return "";
  if (typeof data.status === "string") return data.status;
  if (data.status && typeof data.status === "object" && typeof data.status.status === "string") {
    return data.status.status;
  }
  return "";
}

async function pollStatus(ctx: DebridContext, requestId: string, deadline: number): Promise<OcStatus> {
  let last = "";
  while (Date.now() < deadline) {
    if (ctx.signal?.aborted) throw new Error("Offcloud resolve aborted");
    const data = await request<OcStatus>(ctx, "/cloud/status", {
      method: "POST",
      form: { requestId },
      timeoutMs: 15_000,
    });
    last = statusOf(data);
    if (/^downloaded$/i.test(last)) return data;
    if (/error|canceled|cancelled|failed/i.test(last)) throw new Error(`Offcloud failed: ${last}`);
    await sleep(1_000, ctx.signal);
  }
  throw new Error(`Offcloud timed out (last status: ${last || "unknown"})`);
}

function filesFromExplore(data: unknown): OcFile[] {
  if (!data) return [];
  if (Array.isArray(data)) {
    return data
      .map((entry): OcFile | undefined => {
        if (typeof entry === "string") {
          return { name: basename(entry.split("?")[0] ?? entry), url: entry };
        }
        if (entry && typeof entry === "object") {
          const rec = entry as Record<string, unknown>;
          const url = typeof rec.url === "string" ? rec.url : undefined;
          const name = typeof rec.name === "string" ? rec.name : url ? basename(url.split("?")[0] ?? url) : undefined;
          if (url)
            return { url, ...(name ? { name } : {}), ...(typeof rec.size === "number" ? { size: rec.size } : {}) };
        }
        return undefined;
      })
      .filter((file): file is OcFile => Boolean(file));
  }
  if (typeof data === "object") {
    const files = (data as { files?: unknown }).files;
    if (Array.isArray(files)) return filesFromExplore(files);
  }
  return [];
}

async function explore(ctx: DebridContext, requestId: string): Promise<OcFile[]> {
  try {
    const data = await request<unknown>(ctx, `/cloud/explore/${encodeURIComponent(requestId)}?format=detailed`, {
      timeoutMs: 20_000,
    });
    const files = filesFromExplore(data);
    if (files.length) return files;
  } catch {
    // Some accounts only expose the plain list.
  }
  try {
    const data = await request<string>(ctx, `/cloud/list/${encodeURIComponent(requestId)}`, { timeoutMs: 15_000 });
    return filesFromExplore(
      String(data)
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean),
    );
  } catch {
    return [];
  }
}

function pickFile(files: OcFile[], query: SearchQuery): { file: OcFile; index: number } | undefined {
  const mapped = files.map((file, index) => ({ file, index }));
  const videos = mapped.filter(({ file }) => (file.name ? isVideoFile(file.name) : true));
  const pool = videos.length ? videos : mapped;
  if (!query.season && !query.episode) {
    return [...pool].sort((a, b) => (b.file.size ?? 0) - (a.file.size ?? 0))[0];
  }
  const picked = pickVideoFile(
    pool.map(({ file }) => ({ name: file.name ?? "", size: file.size, id: file.id })),
    query,
  );
  if (!picked) return undefined;
  return pool[picked.index];
}

/** Unrestrict a hoster link by adding it to Offcloud and polling for the file. */
export async function extractWebLink(
  ctx: DebridContext,
  link: string,
  timeoutMs = 75_000,
): Promise<ResolvedLink | undefined> {
  const added = await addCloud(ctx, link);
  if (!added.requestId) return undefined;
  const status = await pollStatus(ctx, added.requestId, Date.now() + Math.max(15_000, timeoutMs));
  let files: OcFile[] = filesFromExplore(status.files ?? []);
  if (!files.length && status.url) {
    files = [{ name: status.fileName ?? basename(link.split("?")[0] ?? link), url: status.url }];
  }
  if (!files.length && status.links?.length) {
    files = status.links.map((url) => ({ name: basename(url.split("?")[0] ?? url), url }));
  }
  if (!files.length) files = await explore(ctx, added.requestId);
  const chosen =
    files.find((file) => file.name && isVideoFile(file.name)) ??
    files.find((file) => (file.url ? isVideoFile(file.url.split("?")[0] ?? file.url) : false)) ??
    files[0];
  if (!chosen?.url) return undefined;
  return {
    url: chosen.url,
    ...(chosen.name ? { filename: chosen.name } : {}),
    ...(chosen.size ? { size: chosen.size } : {}),
    provider: "offcloud",
  };
}

export const offcloudProvider: DebridProvider = {
  id: "offcloud",
  label: "Offcloud",
  supportsTorrent: true,
  supportsUsenet: true,
  supportsCacheCheck: true,
  /** Auto-cache: hand the magnet to Offcloud's cloud so it starts downloading it. */
  async warm(candidate, ctx) {
    if (candidate.protocol === "nzb") {
      if (!candidate.nzbUrl) return;
      await addCloud(ctx, candidate.nzbUrl);
      return;
    }
    if (candidate.protocol !== "torrent") return;
    const hash = candidate.infoHash ?? hashFromUrl(candidate.magnet);
    const magnet =
      candidate.magnet ?? (hash ? `magnet:?xt=urn:btih:${hash}&dn=${encodeURIComponent(candidate.title)}` : undefined);
    if (!hash || !magnet) return;
    await addCloud(ctx, magnet);
  },
  async library(ctx) {
    return (await history(ctx))
      .filter((item) => /downloaded|completed/i.test(item.status ?? "") && item.fileName)
      .map((item) => {
        const hash = hashFromUrl(item.originalLink);
        return { name: item.fileName as string, ...(hash ? { hash: hash.toLowerCase() } : {}) };
      });
  },
  async checkCached(hashes, ctx): Promise<Map<string, CachedResult>> {
    const out = new Map<string, CachedResult>();
    if (!hashes.length) return out;
    const cachedValue = (entry: unknown): boolean => {
      if (typeof entry === "boolean") return entry;
      if (typeof entry === "number") return entry !== 0;
      if (entry && typeof entry === "object") {
        const rec = entry as { cached?: unknown; available?: unknown; exists?: unknown };
        if (rec.cached !== undefined) return Boolean(rec.cached);
        if (rec.available !== undefined) return Boolean(rec.available);
        if (rec.exists !== undefined) return Boolean(rec.exists);
      }
      return Boolean(entry);
    };
    const record = (hash: string, entry: unknown) => {
      const cached = cachedValue(entry);
      const files = entry && typeof entry === "object" ? filesFromExplore(entry) : [];
      out.set(hash, {
        cached,
        ...(cached && files.length
          ? {
              files: files.map((file) => ({
                ...(file.name ? { name: file.name } : { name: "" }),
                ...(file.size ? { size: file.size } : {}),
              })),
            }
          : {}),
      });
    };
    const parseAnswer = (data: unknown, batch: string[]): boolean => {
      let found = false;
      if (Array.isArray(data)) {
        batch.forEach((hash, index) => {
          if (index < data.length) {
            record(hash, data[index]);
            found = true;
          }
        });
      } else if (data && typeof data === "object") {
        const entries = new Map(
          Object.entries(data as Record<string, unknown>).map(([key, value]) => [key.toLowerCase(), value]),
        );
        for (const hash of batch) {
          const entry = entries.get(hash.toLowerCase());
          if (entry === undefined) continue;
          record(hash, entry);
          found = true;
        }
      }
      return found;
    };
    for (let i = 0; i < hashes.length; i += 40) {
      if (ctx.signal?.aborted) break;
      const batch = hashes.slice(i, i + 40);
      // Documented endpoint: POST variables with an array tagged "hashes" (`hashes[]=…`).
      try {
        const data = await request<unknown>(ctx, "/cache", {
          method: "POST",
          form: { hashes: batch },
          timeoutMs: 9_000,
        });
        if (parseAnswer(data, batch)) continue;
        throw new Error("empty cache answer");
      } catch (error) {
        ctx.logger.debug({ err: String(error) }, "Offcloud cache check failed");
      }
      // Older accounts/web app shape, kept as a fallback.
      try {
        const data = await request<unknown>(ctx, "/cache/info", {
          method: "POST",
          json: { urls: batch.map((hash) => `magnet:?xt=urn:btih:${hash}`) },
          timeoutMs: 9_000,
        });
        parseAnswer(data, batch);
      } catch {
        // leave unresolved
      }
    }
    return out;
  },
  async resolve(candidate, query, ctx, opts): Promise<ResolvedLink> {
    const hash = candidate.infoHash ?? hashFromUrl(candidate.magnet);
    const cacheId = cacheKey([
      "oc-link",
      ctx.key,
      hash ?? candidate.nzbUrl,
      query.season,
      query.episode,
      opts.fileHint,
    ]);
    const cached = linkCache.get(cacheId);
    if (cached) return cached;

    const deadline = Date.now() + Math.max(15_000, opts.timeoutMs);
    let requestId: string | undefined;
    if (hash) {
      let items: OcHistoryItem[];
      try {
        items = await history(ctx);
      } catch (error) {
        // A failed history read must not fall through to a second cloud request for the same hash.
        throw new Error(`Offcloud could not read your cloud history (nothing was added): ${errorMessage(error)}`);
      }
      const existing = items.find(
        (item) => hashFromUrl(item.originalLink) === hash && /downloaded/i.test(item.status ?? ""),
      );
      requestId = existing?.requestId;
    }
    if (!requestId) {
      const added = await addCloud(ctx, candidate.magnet ?? candidate.nzbUrl ?? "");
      requestId = added.requestId;
    }
    if (!requestId) throw new Error("Offcloud could not create a cloud request");
    const status = await pollStatus(ctx, requestId, deadline);
    let files: OcFile[] = filesFromExplore(status.files ?? []);
    if (!files.length && status.url) files = [{ name: status.fileName ?? candidate.title, url: status.url }];
    if (!files.length && status.links?.length) {
      files = status.links.map((url) => ({ name: basename(url.split("?")[0] ?? url), url }));
    }
    if (!files.length) files = await explore(ctx, requestId);
    if (!files.length) throw new Error("Offcloud returned no downloadable files");
    const picked = pickFile(files, query);
    const url = picked?.file.url ?? files[0]?.url;
    if (!url) throw new Error("Offcloud returned no usable file URL");
    const resolved: ResolvedLink = {
      url,
      ...((picked?.file.name ?? files[0]?.name) ? { filename: picked?.file.name ?? files[0]?.name } : {}),
      ...((picked?.file.size ?? files[0]?.size) ? { size: picked?.file.size ?? files[0]?.size } : {}),
      provider: "offcloud",
    };
    linkCache.set(cacheId, resolved);
    return resolved;
  },
};

export function resetOffcloudCachesForTests(): void {
  linkCache.clear();
  historyCache.clear();
}

export { OcStatus };
