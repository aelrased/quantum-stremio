import type { HttpClient } from "../../core/http.js";
import type { Config, Logger } from "../../core/types.js";
import { decodeHtmlEntities } from "../../core/util.js";
import { hosterIdForUrl } from "../hosters/index.js";
import { fetchHtml } from "../hosters/scrape.js";
import { indexerMayFetch } from "./robots.js";

/**
 * Dork-based discovery for file-hoster links.
 *
 * FileJoker robots.txt disallows crawling, so the only legitimate way to find
 * its file pages is a search engine's existing index. Three backends are
 * supported:
 *   - google: Custom Search JSON API (GOOGLE_CSE_KEY + GOOGLE_CSE_CX)
 *   - searx: any SearxNG instance with JSON output (SEARX_URL)
 *   - brave: Brave Search HTML, as a keyless best-effort
 */

export type DorkProvider = "google" | "brave" | "brave_api" | "searx";

export interface DorkHit {
  url: string;
  title?: string;
}

export interface DorkContext {
  http: HttpClient;
  logger: Logger;
  signal?: AbortSignal;
}

export const DEFAULT_DORKS = [
  "site:filejoker.net 1080p",
  '"filejoker" 1080p',
  '"filejoker" 2160p',
  '"filejoker" 720p',
  '"filejoker" mkv',
  '"filejoker" mp4',
  '"filejoker" x265',
  '"filejoker" HEVC',
  '"filejoker exclusive"',
  '"filejoker" S01',
  '"filejoker.net" 1080p',
];

/** Deeper adult discovery: FileJoker, K2S and TezFiles posts by studio, format and niche. */
export const ADULT_DORKS = [
  ...[
    "Brazzers",
    "RealityKings",
    "NaughtyAmerica",
    "BangBros",
    "Blacked",
    "Tushy",
    "Vixen",
    "EvilAngel",
    "TeamSkeet",
    "Mofos",
    "Nubiles",
    "DigitalPlayground",
    "MetArt",
    "Hegre",
    "SexArt",
    "WowGirls",
    "PureTaboo",
    "AdultTime",
    "LetsDoeIt",
    "Private",
  ].map((studio) => `"filejoker" ${studio}`),
  '"filejoker" SiteRip',
  '"filejoker" VR 8K',
  '"filejoker" 4K',
  '"filejoker" uncensored',
  '"k2s.cc" 1080p',
  '"k2s.cc" 2160p',
  '"k2s.cc" SiteRip',
  '"keep2share" 2160p',
  '"tezfiles" 1080p',
  '"tezfiles" 2160p',
  // FileJoker dominates forum posts but most debrid accounts cannot open it, so the rotating pool
  // also looks directly for the hosts Real-Debrid/TorBox/AllDebrid do unlock.
  '"k2s.cc" 1080p SiteRip',
  '"k2s.cc" Brazzers',
  '"k2s.cc" 4K',
  '"k2s.cc/file/" 1080p',
  '"k2s.cc/file/" 2160p',
  '"k2s.cc/file/" 4K',
  '"k2s.cc/file/" 720p',
  '"keep2share" 1080p',
  '"keep2share" Brazzers',
  '"keep2share" 4K',
  '"keep2share" OnlyFans',
  '"keep2share.cc/file/" 1080p',
  '"k2s.cc" cosplay',
  '"k2s.cc" VR 8K',
  '"tezfiles" 4K',
  '"tezfiles" xxx',
  '"tezfiles.com/file/" 1080p',
  '"rapidgator" 1080p',
  '"rapidgator" 2160p',
  '"rapidgator.net/file/" 1080p',
  '"nitroflare" 1080p',
  '"nitroflare" 2160p',
  '"nitroflare.com/view/" 1080p',
  '"ddownload" 1080p',
  '"ddownload" 2160p',
  '"ddownload.com/" 1080p',
  '"bunkr.cr/a/"',
  '"bunkr" album 1080p',
  // The wider host set Real-Debrid/TorBox/Offcloud unlock.
  '"mega.nz/file/" 1080p',
  '"mega.nz/file/" 2160p',
  '"clicknupload" 1080p',
  '"filer.net" 1080p',
  // Creator platforms (Fansly, FanCentro, OnlyFans, ...): posts and megapacks on the hosts the
  // indexer already follows.
  '"fansly" 1080p',
  '"fansly" 4K',
  '"fansly" megapack',
  '"fancentro" 1080p',
  '"fancentro" 4K',
  '"loyalfans" 1080p',
  '"onlyfans" 1080p',
  '"onlyfans" 4K',
  '"onlyfans" megapack',
  '"manyvids" 1080p',
  '"clips4sale" 1080p',
  '"chaturbate" 1080p',
  '"filejoker" Fansly',
  '"filejoker" OnlyFans',
  '"k2s.cc" OnlyFans',
  '"filejoker" VR',
  '"k2s.cc" VR',
  // Forums that publish FileJoker links but have no crawlable listing of their own (Cloudflare,
  // guest-hidden links): ask the search engine, then follow the thread page it indexed.
  '"filejoker" site:planetsuzy.org',
  '"filejoker" site:vipergirls.to',
  '"filejoker" site:forumophilia.com',
  '"filejoker" site:intporn.com',
  '"filejoker" site:porn-w.org',
  '"filejoker" site:xxx-sharing.net',
  '"filejoker" site:xfobo.com',
  '"filejoker" site:jdforum.net',
  '"filejoker" site:famousboard.com',
  '"filejoker" site:vintage-erotica-forum.com',
];

/** Mainstream film and TV posts on debrid-supported premium hosts. */
export const MAINSTREAM_DORKS = [
  '"rapidgator" 2160p WEB-DL',
  '"rapidgator" 1080p BluRay',
  '"rapidgator" S01E01 1080p',
  '"rapidgator" S02 1080p',
  '"rapidgator" complete season 1080p',
  '"rapidgator" complete series 1080p',
  '"nitroflare" 2160p',
  '"nitroflare" 1080p WEB-DL',
  '"nitroflare" complete series',
  '"ddownload" 1080p',
  '"ddownload" 2160p',
  '"1fichier" 2160p remux',
  '"1fichier" 1080p',
  '"k2s.cc/file/" 1080p WEB-DL',
  '"k2s.cc/file/" 2160p WEB-DL',
  '"k2s.cc/file/" complete season',
  '"keep2share" 1080p WEB-DL',
  '"keep2share" 2160p',
  '"keep2share" complete series',
  '"rapidgator" anime 1080p',
  '"rapidgator" documentary 1080p',
  '"pixeldrain.com/u/" 1080p',
  '"pixeldrain.com/u/" mkv',
  '"pixeldrain.com/l/"',
  '"gofile.io/d/" 1080p',
  '"gofile.io/d/" 2160p',
  '"mega.nz/file/" 2160p',
  '"mega.nz/file/" 1080p',
  '"clicknupload" 1080p',
  '"filer.net" 1080p',
  '"dropbox.com/s/" 1080p',
];

/** Everything "auto" rotates through. */
export const DORK_POOL = [...DEFAULT_DORKS, ...ADULT_DORKS, ...MAINSTREAM_DORKS];

export interface ScheduledDork {
  query: string;
  /** Result page (0-based) to read, so repeated runs reach past the first results. */
  page: number;
}

/**
 * Pick this run's dorks. Stateless rotation: `slot` (e.g. hours since epoch / refresh hours)
 * walks through every (dork, result page) pair in turn, `perRun` at a time, so a small API quota
 * covers the whole pool and its deeper result pages instead of repeating the same queries.
 */
export function scheduleDorks(pool: string[], perRun: number, slot: number, pages = 3): ScheduledDork[] {
  const queries = [...new Set(pool.map((q) => q.trim()).filter(Boolean))];
  if (!queries.length) return [];
  const combos = queries.length * Math.max(1, pages);
  const count = Math.min(Math.max(1, perRun), combos);
  const start = (((slot * count) % combos) + combos) % combos;
  return Array.from({ length: count }, (_, k) => {
    const i = (start + k) % combos;
    return { query: queries[i % queries.length] as string, page: Math.floor(i / queries.length) };
  });
}

export function resolveDorkProvider(config: Config): DorkProvider {
  const configured = config.files?.index?.search;
  if (configured) return configured;
  if (process.env.GOOGLE_CSE_KEY && process.env.GOOGLE_CSE_CX) return "google";
  if (process.env.BRAVE_SEARCH_KEY) return "brave_api";
  if (process.env.SEARX_URL) return "searx";
  return "brave";
}

/** Pull hoster URLs out of search HTML, including escaped JSON payloads. */
export function extractHosterUrls(text: string): string[] {
  const decoded = text
    .replace(/\\u003C/gi, "<")
    .replace(/\\u003E/gi, ">")
    .replace(/\\\//g, "/")
    .replace(/&amp;/g, "&");
  const seen = new Set<string>();
  for (const match of decoded.matchAll(/https?:\/\/[^\s"'<>\\]+/gi)) {
    const url = match[0].replace(/[),.;]+$/, "");
    if (!hosterIdForUrl(url)) continue;
    seen.add(url);
  }
  return [...seen];
}

async function searchGoogle(query: string, ctx: DorkContext, limit: number, page = 0): Promise<DorkHit[]> {
  const key = process.env.GOOGLE_CSE_KEY;
  const cx = process.env.GOOGLE_CSE_CX;
  if (!key || !cx) throw new Error("GOOGLE_CSE_KEY and GOOGLE_CSE_CX are required for the google backend");
  const hits: DorkHit[] = [];
  const pages = Math.min(3, Math.ceil(limit / 10));
  const startPage = Math.max(0, Math.min(9, Math.trunc(page)));
  for (let offsetPage = 0; offsetPage < pages && startPage + offsetPage < 10; offsetPage++) {
    const params = new URLSearchParams({
      key,
      cx,
      q: query,
      num: "10",
      start: String((startPage + offsetPage) * 10 + 1),
    });
    const data = await ctx.http.json<{ items?: Array<{ link?: string; title?: string }> }>(
      `https://www.googleapis.com/customsearch/v1?${params.toString()}`,
      { timeoutMs: 15_000, signal: ctx.signal },
    );
    const items = data.items ?? [];
    for (const item of items) {
      if (!item.link || !/^https?:\/\//i.test(item.link)) continue;
      hits.push({ url: item.link, ...(item.title ? { title: item.title } : {}) });
      if (hits.length >= limit) return hits;
    }
    if (items.length < 10) break;
  }
  return hits;
}

function searxHit(result: { url?: string; title?: string; content?: string }): DorkHit | undefined {
  const title = result.title ? decodeHtmlEntities(result.title) : "";
  const text = `${title} ${result.content ?? ""}`;
  // Some engines return click-tracking redirects in `url` while the real link
  // sits in the title (Brave's /go/ links). Prefer a hoster URL from the text.
  const [hoster] = extractHosterUrls(text);
  if (hoster) return { url: hoster, ...(title ? { title } : {}) };
  if (result.url && /^https?:\/\/[^/]+\/.+/i.test(result.url)) {
    return { url: result.url, ...(title ? { title } : {}) };
  }
  return undefined;
}

async function searchSearx(query: string, ctx: DorkContext, limit: number, page = 0): Promise<DorkHit[]> {
  const base = process.env.SEARX_URL?.replace(/\/+$/, "");
  if (!base) throw new Error("SEARX_URL is required for the searx backend");
  const params = new URLSearchParams({ q: query, format: "json", safesearch: "0", pageno: String(page + 1) });
  const engines = process.env.SEARX_ENGINES?.trim();
  if (engines) params.set("engines", engines);
  const data = await ctx.http.json<{
    results?: Array<{ url?: string; title?: string; content?: string }>;
  }>(`${base}/search?${params.toString()}`, { timeoutMs: 25_000, signal: ctx.signal });
  const hits: DorkHit[] = [];
  for (const result of data.results ?? []) {
    const hit = searxHit(result);
    if (!hit) continue;
    if (hits.some((existing) => existing.url === hit.url)) continue;
    hits.push(hit);
    if (hits.length >= limit) break;
  }
  return hits;
}

async function searchBraveApi(query: string, ctx: DorkContext, limit: number, page = 0): Promise<DorkHit[]> {
  const key = process.env.BRAVE_SEARCH_KEY;
  if (!key) throw new Error("BRAVE_SEARCH_KEY is required for the brave_api backend");
  const params = new URLSearchParams({ q: query, count: String(Math.min(20, Math.max(1, limit))) });
  // Brave pages by result page (0–9) of `count` results.
  if (page > 0) params.set("offset", String(Math.min(9, page)));
  const data = await ctx.http.json<{
    web?: { results?: Array<{ url?: string; title?: string }> };
  }>(`https://api.search.brave.com/res/v1/web/search?${params.toString()}`, {
    timeoutMs: 20_000,
    signal: ctx.signal,
    headers: { "x-subscription-token": key, accept: "application/json" },
  });
  const hits: DorkHit[] = [];
  for (const result of data.web?.results ?? []) {
    if (!result.url || !/^https?:\/\//i.test(result.url)) continue;
    hits.push({ url: result.url, ...(result.title ? { title: result.title } : {}) });
    if (hits.length >= limit) break;
  }
  return hits;
}

async function searchBrave(query: string, ctx: DorkContext, limit: number): Promise<DorkHit[]> {
  const params = new URLSearchParams({ q: query, source: "web" });
  const url = `https://search.brave.com/search?${params.toString()}`;
  // search.brave.com disallows /search for crawlers; only the official API may be used.
  if (!(await indexerMayFetch(url, ctx.http, ctx.signal))) {
    throw new Error(
      "search.brave.com disallows /search in robots.txt; set BRAVE_SEARCH_KEY to use the Brave Search API",
    );
  }
  const html = await fetchHtml(url, ctx, {
    headers: { "accept-language": "en-US,en;q=0.9" },
  });
  return extractHosterUrls(html)
    .slice(0, limit)
    .map((url) => ({ url }));
}

export async function runDork(
  query: string,
  provider: DorkProvider,
  ctx: DorkContext,
  limit = 10,
  page = 0,
): Promise<DorkHit[]> {
  const max = Math.max(1, Math.min(50, limit));
  if (provider === "google") return searchGoogle(query, ctx, max, page);
  if (provider === "searx") return searchSearx(query, ctx, max, page);
  if (provider === "brave_api") return searchBraveApi(query, ctx, max, page);
  return searchBrave(query, ctx, max);
}
