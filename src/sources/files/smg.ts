import type { Candidate, SearchQuery } from "../../core/types.js";
import { createCache, cacheKey } from "../../core/cache.js";
import { parseReleaseName, queryMatches } from "../../core/title.js";
import { decodeHtmlEntities, truncate } from "../../core/util.js";
import { extractHosterLinks, hosterLabel } from "../hosters/index.js";
import { htmlToText } from "../hosters/scrape.js";
import type { Source, SourceContext } from "../types.js";
import { parseFeed, titleMatches } from "./rss.js";

const BASE = "https://forums.socialmediagirls.com";
const CACHE_TTL = 10 * 60_000;
const rssCache = createCache<string>({ max: 40, ttlMs: CACHE_TTL });
const threadCache = createCache<Candidate[]>({ max: 200, ttlMs: CACHE_TTL });

const DEFAULT_FORUMS = [33, 155, 138];

interface ThreadHit {
  title: string;
  url: string;
}

function cookieHeaders(ctx: SourceContext): Record<string, string> {
  const cookie = ctx.config.files?.smgCookie;
  return cookie ? { cookie } : {};
}

function absolute(href: string): string {
  if (href.startsWith("//")) return `https:${href}`;
  if (href.startsWith("/")) return `${BASE}${href}`;
  return href;
}

/** Parse XenForo search results (requires a session cookie). */
export function parseSearchResults(html: string): ThreadHit[] {
  const hits: ThreadHit[] = [];
  const seen = new Set<string>();
  for (const match of html.matchAll(
    /<a[^>]+href="((?:https?:\/\/forums\.socialmediagirls\.com)?\/threads\/[^"?#]+)"[^>]*>([\s\S]{1,200}?)<\/a>/gi,
  )) {
    const url = absolute(match[1] ?? "");
    const title = decodeHtmlEntities(
      (match[2] ?? "")
        .replace(/<[^>]+>/g, " ")
        .replace(/\s+/g, " ")
        .trim(),
    );
    if (!url || !title || title.length < 3 || seen.has(url)) continue;
    seen.add(url);
    hits.push({ title, url });
  }
  return hits;
}

/** Extract every hoster link on a thread page and turn it into a candidate. */
export function threadCandidates(html: string, hit: ThreadHit, _query: SearchQuery): Candidate[] {
  const parsed = parseReleaseName(hit.title);
  const links = extractHosterLinks(html);
  if (!links.length) return [];
  const image = html.match(/<img[^>]+src="(https?:[^"]+\.(?:jpe?g|webp|png))"/i)?.[1];
  const postText = htmlToText(html);
  const out: Candidate[] = [];
  for (const link of links.slice(0, 8)) {
    out.push({
      key: `web:${link.url}`,
      title: hit.title,
      parsed: { ...parsed, adult: true },
      protocol: "web",
      sourceId: "smg",
      sourceLabel: `${hosterLabel(link.hoster)} · SMG`,
      webUrl: link.url,
      webExtractor: link.hoster,
      hoster: link.hoster,
      adult: true,
      ...(parsed.year ? { year: parsed.year } : {}),
      ...(image ? { poster: image } : {}),
      description: truncate(postText, 500),
    });
  }
  return out;
}

async function fetchWithCookie(url: string, ctx: SourceContext): Promise<string | undefined> {
  const cached = rssCache.get(url);
  if (cached) return cached;
  try {
    const response = await ctx.http.text(url, {
      timeoutMs: 14_000,
      signal: ctx.signal,
      headers: { ...cookieHeaders(ctx), accept: "text/html,application/xhtml+xml,application/rss+xml" },
    });
    rssCache.set(url, response.body);
    return response.body;
  } catch (error) {
    ctx.logger.debug({ err: String(error), url }, "smg fetch failed");
    return undefined;
  }
}

/**
 * Social Media Girls is the biggest OnlyFans file-sharing forum. Guests can read the
 * RSS feeds but hidden download links need a session cookie (`smgCookie`).
 */
export const smgSource: Source = {
  id: "smg",
  label: "Social Media Girls",
  protocol: "web",
  adultOnly: true,
  supports(query) {
    return query.adult === true && Boolean(query.title);
  },
  async search(query: SearchQuery, ctx: SourceContext, limit: number): Promise<Candidate[]> {
    if (ctx.config.files?.smg === false || ctx.config.files?.enabled === false) return [];
    const cacheId = cacheKey(["smg", query.title.toLowerCase(), limit, ctx.config.files?.smgCookie ? 1 : 0]);
    return threadCache.getOrSet(cacheId, CACHE_TTL, async () => {
      const hits: ThreadHit[] = [];
      const seen = new Set<string>();
      const push = (hit: ThreadHit) => {
        if (seen.has(hit.url)) return;
        seen.add(hit.url);
        hits.push(hit);
      };

      if (ctx.config.files?.smgCookie) {
        const searchUrl = `${BASE}/search/?q=${encodeURIComponent(query.title)}&o=relevance`;
        const html = await fetchWithCookie(searchUrl, ctx);
        for (const hit of html ? parseSearchResults(html) : []) push(hit);
      }

      if (hits.length < 4) {
        const forums = ctx.config.files?.smgForums?.length ? ctx.config.files.smgForums : DEFAULT_FORUMS;
        const feeds = [`${BASE}/forums/-/index.rss`, ...forums.map((id) => `${BASE}/forums/${id}/index.rss`)];
        const settled = await Promise.allSettled(feeds.map((url) => fetchWithCookie(url, ctx)));
        for (const result of settled) {
          if (result.status !== "fulfilled" || !result.value) continue;
          for (const item of parseFeed(result.value)) {
            if (!titleMatches(item, query)) continue;
            if (!item.link) continue;
            push({ title: item.title, url: absolute(item.link) });
          }
        }
      }

      const out: Candidate[] = [];
      const relevant = hits.filter((hit) => queryMatches(query.title, [hit.title]));
      for (const hit of relevant.slice(0, 5)) {
        const html = await fetchWithCookie(hit.url, ctx);
        if (html) {
          for (const candidate of threadCandidates(html, hit, query)) {
            out.push(candidate);
            if (out.length >= limit) return out;
          }
        }
      }
      return out;
    });
  },
};
