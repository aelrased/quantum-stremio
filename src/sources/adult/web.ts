import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createCache, cacheKey } from "../../core/cache.js";
import { parseReleaseName } from "../../core/title.js";
import { packId, unpackId } from "../../core/tokens.js";
import { decodeHtmlEntities } from "../../core/util.js";
import type { AdultProvider, AdultScene } from "../types.js";
import { adultSites } from "../../core/config.js";

const execFileAsync = promisify(execFile);

const availableCache = createCache<boolean>({ max: 4, ttlMs: 5 * 60_000 });
const searchCache = createCache<AdultScene[]>({ max: 300, ttlMs: 8 * 60_000 });
const resolveCache = createCache<{ url: string; hls: boolean }>({ max: 1000, ttlMs: 20 * 60_000 });

const SITES: Record<string, { label: string; search: (q: string) => string; key: string }> = {
  pornhub: {
    label: "PornHub",
    key: "pornhub",
    search: (q) => `https://www.pornhub.com/video/search?search=${encodeURIComponent(q)}`,
  },
  xvideos: {
    label: "XVideos",
    key: "xvideos",
    search: (q) => `https://www.xvideos.com/?k=${encodeURIComponent(q)}`,
  },
  xhamster: {
    label: "xHamster",
    key: "xhamster",
    search: (q) => `https://xhamster.com/search/${encodeURIComponent(q)}`,
  },
  eporner: {
    label: "Eporner",
    key: "eporner",
    search: (q) => `https://www.eporner.com/search/${encodeURIComponent(q)}/`,
  },
  spankbang: {
    label: "SpankBang",
    key: "spankbang",
    search: (q) => `https://spankbang.com/s/${encodeURIComponent(q)}/`,
  },
  xnxx: {
    label: "XNXX",
    key: "xnxx",
    search: (q) => `https://www.xnxx.com/search/${encodeURIComponent(q)}`,
  },
  hqporner: {
    label: "HQPorner",
    key: "hqporner",
    search: (q) => `https://hqporner.com/?q=${encodeURIComponent(q)}`,
  },
  motherless: {
    label: "Motherless",
    key: "motherless",
    search: (q) => `https://motherless.com/search?q=${encodeURIComponent(q)}`,
  },
  redtube: {
    label: "RedTube",
    key: "redtube",
    search: (q) => `https://www.redtube.com/?search=${encodeURIComponent(q)}`,
  },
  youporn: {
    label: "YouPorn",
    key: "youporn",
    search: (q) => `https://www.youporn.com/search/?query=${encodeURIComponent(q)}`,
  },
  txxx: {
    label: "TXXX",
    key: "txxx",
    search: (q) => `https://txxx.com/search/?q=${encodeURIComponent(q)}`,
  },
};

const USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

function binary(): string {
  return process.env.YTDLP_PATH?.trim() || "yt-dlp";
}

function commonArgs(): string[] {
  const args = ["--no-warnings", "--ignore-config", "--socket-timeout", "12"];
  const cookies = process.env.YTDLP_COOKIES?.trim();
  if (cookies) args.push("--cookies", cookies);
  const extra = process.env.YTDLP_ARGS?.trim();
  if (extra) args.push(...extra.split(/\s+/).filter(Boolean));
  return args;
}

export async function ytdlpAvailable(): Promise<boolean> {
  // Keyed by the binary path so tests (and YTDLP_PATH overrides) re-probe instead of inheriting
  // an answer for a different binary.
  return availableCache.getOrSet(`available:${binary()}`, 5 * 60_000, async () => {
    try {
      const { stdout } = await execFileAsync(binary(), ["--version"], { timeout: 4_000 });
      return /\d+\.\d+/.test(stdout);
    } catch {
      return false;
    }
  });
}

async function run(args: string[], timeoutMs: number): Promise<string> {
  const { stdout } = await execFileAsync(binary(), [...commonArgs(), ...args], {
    timeout: timeoutMs,
    maxBuffer: 24 * 1024 * 1024,
  });
  return stdout;
}

interface FlatEntry {
  id?: string;
  title?: string;
  url?: string;
  webpage_url?: string;
  thumbnail?: string;
  duration?: number;
  extractor?: string;
  extractor_key?: string;
  _type?: string;
}

interface FlatPlaylist {
  entries?: FlatEntry[];
  _type?: string;
}

function sceneFromEntry(entry: FlatEntry, siteKey: string): AdultScene | undefined {
  const pageUrl = entry.webpage_url ?? entry.url;
  const title = entry.title ? decodeHtmlEntities(entry.title).trim() : undefined;
  if (!pageUrl || !/^https?:/i.test(pageUrl) || !title) return undefined;
  const extractor = entry.extractor_key ?? entry.extractor ?? SITES[siteKey]?.label ?? siteKey;
  const sceneId = `quantum:w:${packId({
    u: pageUrl,
    t: title,
    ...(entry.thumbnail ? { p: entry.thumbnail } : {}),
    ...(entry.duration ? { d: Math.round(entry.duration / 60) } : {}),
    x: extractor,
  })}`;
  const parsed = parseReleaseName(title);
  return {
    provider: "web",
    id: sceneId,
    title,
    ...(entry.thumbnail ? { poster: entry.thumbnail } : {}),
    ...(entry.duration ? { durationMinutes: Math.round(entry.duration / 60) } : {}),
    ...(parsed.year ? { year: parsed.year } : {}),
    performers: [],
    tags: [],
    webUrl: pageUrl,
    extractor,
    url: pageUrl,
    protocol: "web",
  };
}

async function searchSite(siteKey: string, query: string, limit: number, signal?: AbortSignal): Promise<AdultScene[]> {
  const site = SITES[siteKey];
  if (!site) return [];
  if (signal?.aborted) return [];
  const stdout = await run(
    [
      "--flat-playlist",
      "--dump-single-json",
      "--playlist-end",
      String(limit),
      "--no-progress",
      site.search(query || "trending"),
    ],
    15_000,
  );
  let parsed: FlatPlaylist;
  try {
    parsed = JSON.parse(stdout) as FlatPlaylist;
  } catch {
    return [];
  }
  const entries = Array.isArray(parsed.entries) ? parsed.entries : [];
  return entries.map((entry) => sceneFromEntry(entry, siteKey)).filter((s): s is AdultScene => Boolean(s));
}

export function createWebAdultProvider(): AdultProvider {
  return {
    id: "web",
    label: "Porn sites",
    enabled(config) {
      return config.adult?.web?.enabled !== false;
    },
    async search(query, ctx, limit): Promise<AdultScene[]> {
      if (ctx.config.adult?.web?.enabled === false) return [];
      if (!(await ytdlpAvailable())) return [];
      const sites = adultSites(ctx.config);
      const maxPerSite = Math.min(20, Math.max(2, ctx.config.adult?.web?.maxPerSite ?? 8));
      const key = cacheKey(["web", sites.join(","), query.toLowerCase(), maxPerSite]);
      return searchCache.getOrSet(key, 8 * 60_000, async () => {
        const results: AdultScene[] = [];
        // Sites answer in ~1s each, but only some yield entries for a phrase; the rest fail fast
        // (unsupported search URL, Cloudflare). Four at a time with a wall-clock budget keeps the
        // whole fan-out inside the caller's search deadline instead of grinding through every site.
        const deadline = Date.now() + 8_000;
        for (let i = 0; i < sites.length; i += 4) {
          if (Date.now() > deadline) break;
          const batch = sites.slice(i, i + 4);
          const settled = await Promise.allSettled(
            batch.map((site) => searchSite(site, query, maxPerSite, ctx.signal)),
          );
          for (const result of settled) {
            if (result.status === "fulfilled") results.push(...result.value);
            else ctx.logger.debug({ err: String(result.reason) }, "adult site search failed");
          }
          if (results.length >= limit) break;
        }
        const seen = new Set<string>();
        return results
          .filter((scene) => {
            if (!scene.webUrl || seen.has(scene.webUrl)) return false;
            seen.add(scene.webUrl);
            return true;
          })
          .slice(0, limit);
      });
    },
    async find(metaId, _ctx): Promise<AdultScene | undefined> {
      const decoded = unpackId<{ u?: string; t?: string; p?: string; d?: number; x?: string }>(
        metaId.replace(/^quantum:w:/, ""),
      );
      if (!decoded?.u || !decoded.t) return undefined;
      return {
        provider: "web",
        id: metaId,
        title: decodeHtmlEntities(decoded.t),
        ...(decoded.p ? { poster: decoded.p } : {}),
        ...(decoded.d ? { durationMinutes: decoded.d } : {}),
        performers: [],
        tags: [],
        webUrl: decoded.u,
        ...(decoded.x ? { extractor: decoded.x } : {}),
        url: decoded.u,
        protocol: "web",
      };
    },
  };
}

/** Ask yt-dlp for the best single progressive URL for a page. */
export async function resolveWebUrl(pageUrl: string): Promise<{ url: string; hls: boolean }> {
  return resolveCache.getOrSet(cacheKey(["resolve-web", pageUrl]), 20 * 60_000, async () => {
    const stdout = await run(
      ["--no-playlist", "-g", "-f", "best[protocol^=http][ext=mp4]/best[protocol^=http]/best", pageUrl],
      35_000,
    );
    const lines = stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => /^https?:\/\//i.test(line));
    if (!lines.length) throw new Error("yt-dlp returned no playable URL");
    const url = lines.find((line) => !/\.m3u8(?:\?|$)/i.test(line)) ?? lines[0]!;
    return { url, hls: /\.m3u8(?:\?|$)/i.test(url) };
  });
}

export function webHeaders(pageUrl: string): Record<string, string> {
  try {
    const url = new URL(pageUrl);
    return {
      referer: `${url.protocol}//${url.host}/`,
      "user-agent": USER_AGENT,
      origin: `${url.protocol}//${url.host}`,
    };
  } catch {
    return { "user-agent": USER_AGENT };
  }
}

export { USER_AGENT as WEB_USER_AGENT };
