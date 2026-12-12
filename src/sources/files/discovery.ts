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
  '"filejoker" JAV',
  '"filejoker" S01',
  '"filejoker.net" 1080p',
];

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

async function searchGoogle(query: string, ctx: DorkContext, limit: number): Promise<DorkHit[]> {
  const key = process.env.GOOGLE_CSE_KEY;
  const cx = process.env.GOOGLE_CSE_CX;
  if (!key || !cx) throw new Error("GOOGLE_CSE_KEY and GOOGLE_CSE_CX are required for the google backend");
  const hits: DorkHit[] = [];
  const pages = Math.min(3, Math.ceil(limit / 10));
  for (let page = 0; page < pages; page++) {
    const params = new URLSearchParams({
      key,
      cx,
      q: query,
      num: "10",
      start: String(page * 10 + 1),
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

async function searchSearx(query: string, ctx: DorkContext, limit: number): Promise<DorkHit[]> {
  const base = process.env.SEARX_URL?.replace(/\/+$/, "");
  if (!base) throw new Error("SEARX_URL is required for the searx backend");
  const params = new URLSearchParams({ q: query, format: "json", safesearch: "0" });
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

async function searchBraveApi(query: string, ctx: DorkContext, limit: number): Promise<DorkHit[]> {
  const key = process.env.BRAVE_SEARCH_KEY;
  if (!key) throw new Error("BRAVE_SEARCH_KEY is required for the brave_api backend");
  const params = new URLSearchParams({ q: query, count: String(Math.min(20, Math.max(1, limit))) });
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

export async function runDork(query: string, provider: DorkProvider, ctx: DorkContext, limit = 10): Promise<DorkHit[]> {
  const max = Math.max(1, Math.min(50, limit));
  if (provider === "google") return searchGoogle(query, ctx, max);
  if (provider === "searx") return searchSearx(query, ctx, max);
  if (provider === "brave_api") return searchBraveApi(query, ctx, max);
  return searchBrave(query, ctx, max);
}
