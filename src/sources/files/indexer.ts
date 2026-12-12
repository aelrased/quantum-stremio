import type { HttpClient } from "../../core/http.js";
import type { Config, FileIndexPage, Logger, RssFeedConfig } from "../../core/types.js";
import { decodeHtmlEntities, truncate } from "../../core/util.js";
import { extractHosterLinks, hosterIdForUrl } from "../hosters/index.js";
import { fetchHtml } from "../hosters/scrape.js";
import {
  fileIndexFilename,
  loadFileIndex,
  mergeFileIndex,
  normalizeFileUrl,
  saveFileIndex,
  type FileIndexEntry,
} from "./index-store.js";
import { parseFeed } from "./rss.js";

/**
 * Builds the local hoster index from two operator-controlled inputs:
 * RSS feeds (each item's title + body) and HTML listing pages.
 *
 * FileJoker itself has no search, so the index is the search: crawl what you
 * already trust, then match titles instantly without touching the network.
 */

export interface IndexContext {
  http: HttpClient;
  logger: Logger;
  signal?: AbortSignal;
}

export interface IndexSourceReport {
  name: string;
  found: number;
  error?: string;
}

export interface IndexReport {
  added: number;
  scanned: number;
  total: number;
  updatedAt: number;
  sources: IndexSourceReport[];
}

const GENERIC_ANCHOR = /^(?:download|dl|here|link|links|click|click here|source|mirror|file|files?)$/i;

function cleanAnchorText(value: string): string {
  return decodeHtmlEntities(value.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim());
}

function entryFromLink(
  url: string,
  title: string,
  source: string,
  addedAt: number,
): FileIndexEntry | undefined {
  const normalized = normalizeFileUrl(url);
  if (!normalized) return undefined;
  const hoster = hosterIdForUrl(normalized);
  if (!hoster) return undefined;
  const cleaned = truncate(cleanAnchorText(title), 300);
  return {
    url: normalized,
    title: cleaned || fileIndexFilename(normalized) || hoster,
    hoster,
    source: truncate(source, 120),
    addedAt,
  };
}

function absoluteUrl(href: string, base: string): string | undefined {
  try {
    return new URL(decodeHtmlEntities(href), base).toString();
  } catch {
    return undefined;
  }
}

/** Pull hoster links out of arbitrary HTML using anchor text and filenames. */
export function extractPageEntries(html: string, pageUrl: string, source: string, now = Date.now()): FileIndexEntry[] {
  const out: FileIndexEntry[] = [];
  const seen = new Set<string>();
  const push = (url: string, title: string) => {
    const entry = entryFromLink(url, title, source, now);
    if (!entry || seen.has(entry.url)) return;
    seen.add(entry.url);
    out.push(entry);
  };

  for (const match of html.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]{0,400}?)<\/a>/gi)) {
    const href = absoluteUrl(match[1] ?? "", pageUrl);
    if (!href || !hosterIdForUrl(href)) continue;
    const anchor = cleanAnchorText(match[2] ?? "");
    push(href, GENERIC_ANCHOR.test(anchor) ? "" : anchor);
  }

  // Links that only appear in scripts, JSON blobs or plain text.
  const pageTitle = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1];
  const fallbackTitle = pageTitle ? cleanAnchorText(pageTitle) : "";
  for (const link of extractHosterLinks(html)) {
    push(link.url, fallbackTitle);
  }
  return out;
}

async function crawlFeed(
  feed: RssFeedConfig,
  ctx: IndexContext,
  now: number,
): Promise<FileIndexEntry[]> {
  const response = await ctx.http.text(feed.url, {
    timeoutMs: 15_000,
    retries: 1,
    signal: ctx.signal,
    headers: { accept: "application/rss+xml, application/xml, text/xml, text/html" },
  });
  const entries: FileIndexEntry[] = [];
  const items = parseFeed(response.body).slice(0, 500);
  for (const item of items) {
    const text = [item.description, item.link, item.enclosure].filter(Boolean).join("\n");
    if (!text) continue;
    const title = item.title ?? "";
    for (const link of extractHosterLinks(text)) {
      const entry = entryFromLink(link.url, title, feed.name, item.pubDate ? Date.parse(item.pubDate) || now : now);
      if (entry) entries.push(entry);
    }
  }
  return entries;
}

function pageUrls(page: FileIndexPage): string[] {
  const total = Math.max(1, Math.min(50, page.pages ?? 1));
  const urls: string[] = [];
  for (let n = 1; n <= total; n++) {
    if (page.url.includes("{page}")) {
      urls.push(page.url.replace(/\{page\}/g, String(n)));
    } else if (n === 1) {
      urls.push(page.url);
    } else {
      const separator = page.url.includes("?") ? "&" : "?";
      urls.push(`${page.url}${separator}page=${n}`);
    }
  }
  return urls;
}

async function crawlPage(page: FileIndexPage, ctx: IndexContext, now: number): Promise<FileIndexEntry[]> {
  const entries: FileIndexEntry[] = [];
  for (const url of pageUrls(page)) {
    try {
      const html = await fetchHtml(url, ctx);
      entries.push(...extractPageEntries(html, url, page.name, now));
    } catch (error) {
      ctx.logger.debug({ err: String(error), url }, "index page failed");
    }
  }
  return entries;
}

export function hasIndexSources(config: Config): boolean {
  if (config.files?.index?.enabled === false || config.files?.enabled === false) return false;
  return Boolean(config.files?.feeds?.length || config.files?.index?.pages?.length);
}

/**
 * Crawl every configured source, merge into the on-disk index and save it.
 * Failures are per source: one dead feed never discards the rest.
 */
export async function refreshFileIndex(
  config: Config,
  ctx: IndexContext,
  path?: string,
): Promise<IndexReport> {
  const state = await loadFileIndex(path);
  const now = Date.now();
  const sources: IndexSourceReport[] = [];
  const found: FileIndexEntry[] = [];
  let scanned = 0;

  for (const feed of config.files?.feeds ?? []) {
    scanned += 1;
    try {
      const entries = await crawlFeed(feed, ctx, now);
      found.push(...entries);
      sources.push({ name: feed.name, found: entries.length });
    } catch (error) {
      sources.push({ name: feed.name, found: 0, error: truncate(String(error), 200) });
    }
  }

  for (const page of config.files?.index?.pages ?? []) {
    scanned += 1;
    try {
      const entries = await crawlPage(page, ctx, now);
      found.push(...entries);
      sources.push({ name: page.name, found: entries.length });
    } catch (error) {
      sources.push({ name: page.name, found: 0, error: truncate(String(error), 200) });
    }
  }

  const entries = mergeFileIndex(state.entries, found);
  const updatedAt = now;
  await saveFileIndex({ entries, updatedAt }, path);
  return {
    added: Math.max(0, entries.length - state.entries.length),
    scanned,
    total: entries.length,
    updatedAt,
    sources,
  };
}
