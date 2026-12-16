import type { Candidate, SearchQuery } from "../../core/types.js";
import { createCache, cacheKey } from "../../core/cache.js";
import { parseReleaseName, queryMatches } from "../../core/title.js";
import { decodeHtmlEntities } from "../../core/util.js";
import { fetchHtml, imageFromHtml, metaContent, pageTitle } from "../hosters/scrape.js";
import { firstNumber } from "../torrent/common.js";
import type { Source, SourceContext } from "../types.js";

const CACHE_TTL = 10 * 60_000;
const searchCache = createCache<Candidate[]>({ max: 200, ttlMs: CACHE_TTL });

const BASE = "https://porndd.com";

export interface PornddItem {
  title: string;
  url: string;
  poster?: string;
  durationMinutes?: number;
}

function cleanTitle(value: string): string {
  return decodeHtmlEntities(value)
    .replace(/\s+/g, " ")
    .replace(/^["'\s]+|["'\s]+$/g, "")
    .trim();
}

/** Parse the `list-videos` markup used by the KVS-powered porndd.com. */
export function parseSearchPage(html: string): PornddItem[] {
  const items: PornddItem[] = [];
  const seen = new Set<string>();
  const anchorRe = /<a\s+href="(https?:\/\/porndd\.com\/video\/\d+\/[^"?#]+)"([^>]*)>/gi;
  for (const match of html.matchAll(anchorRe)) {
    const url = match[1];
    if (!url || seen.has(url)) continue;
    const titleAttr = (match[2] ?? "").match(/title="([^"]*)"/i)?.[1];
    let title = titleAttr ? cleanTitle(titleAttr) : "";
    if (!title) {
      const slug = url.split("/").filter(Boolean).pop() ?? "";
      title = cleanTitle(slug.replace(/-/g, " "));
    }
    seen.add(url);
    // Find the thumbnail/duration in the next chunk of markup.
    const start = (match.index ?? 0) + match[0].length;
    const chunk = html.slice(start, start + 1600);
    const imageMatch = chunk.match(
      /data-original="([^"]+)"|data-webp="([^"]+)"|src="(https?:[^"]+\.(?:jpe?g|webp|png))"/i,
    );
    const poster = imageMatch?.[1] ?? imageMatch?.[2] ?? imageMatch?.[3];
    const duration = chunk.match(/class="duration"[^>]*>([^<]+)</i)?.[1]?.trim();
    const seconds = duration
      ? duration
          .split(":")
          .map(Number)
          .reduce((total, part) => total * 60 + part, 0)
      : undefined;
    const minutes = seconds !== undefined && Number.isFinite(seconds) ? seconds / 60 : undefined;
    items.push({
      title,
      url,
      ...(poster ? { poster } : {}),
      ...(minutes && Number.isFinite(minutes) ? { durationMinutes: Math.round(minutes) } : {}),
    });
  }
  return items;
}

function toCandidate(item: PornddItem, query: SearchQuery): Candidate {
  const parsed = parseReleaseName(item.title);
  return {
    key: `web:${item.url}`,
    title: item.title,
    parsed: { ...parsed, adult: true },
    protocol: "web",
    sourceId: "porndd",
    sourceLabel: "PornDD",
    site: "PornDD",
    webUrl: item.url,
    webExtractor: "porndd",
    hoster: "porndd",
    adult: true,
    ...(item.poster ? { poster: item.poster } : {}),
    ...(item.durationMinutes ? { durationMinutes: item.durationMinutes } : {}),
    ...(query.year ? { year: query.year } : {}),
  };
}

/**
 * PornDD is a keyless video aggregator with a stable search page and an
 * RSS feed. Pages embed a direct MP4 with an account token, so links resolve
 * without yt-dlp.
 */
export const pornddSource: Source = {
  id: "porndd",
  label: "PornDD",
  protocol: "web",
  adultOnly: true,
  supports(query) {
    return query.adult === true && Boolean(query.title);
  },
  async search(query: SearchQuery, ctx: SourceContext, limit: number): Promise<Candidate[]> {
    if (ctx.config.files?.porndd === false || ctx.config.files?.enabled === false) return [];
    const key = cacheKey(["porndd", query.title.toLowerCase(), limit]);
    return searchCache.getOrSet(key, CACHE_TTL, async () => {
      const url = `${BASE}/search/?q=${encodeURIComponent(query.title)}&sort_by=most_relevant`;
      let html: string;
      try {
        html = await fetchHtml(url, ctx);
      } catch (error) {
        ctx.logger.debug({ err: String(error) }, "porndd search failed");
        return [];
      }
      // PornDD's own search is loose (an actress query can return unrelated compilations);
      // keep only titles that actually name the query's words.
      const items = parseSearchPage(html)
        .filter((item) => queryMatches(query.title, [item.title]))
        .slice(0, Math.min(30, Math.max(6, limit)));
      return items.map((item) => toCandidate(item, query));
    });
  },
};

const recentCache = createCache<Candidate[]>({ max: 20, ttlMs: 10 * 60_000 });

/** Latest PornDD uploads, parsed from the RSS feed. */
export async function pornddRecent(ctx: SourceContext, limit = 24): Promise<Candidate[]> {
  if (ctx.config.files?.porndd === false || ctx.config.files?.enabled === false) return [];
  return recentCache.getOrSet(cacheKey(["porndd-recent", limit]), CACHE_TTL, async () => {
    let xml: string;
    try {
      const response = await ctx.http.text(`${BASE}/rss/`, {
        timeoutMs: 12_000,
        signal: ctx.signal,
        headers: { accept: "application/rss+xml, application/xml" },
      });
      xml = response.body;
    } catch (error) {
      ctx.logger.debug({ err: String(error) }, "porndd rss failed");
      return [];
    }
    const out: Candidate[] = [];
    const itemRe = /<item>([\s\S]*?)<\/item>/gi;
    for (const match of xml.matchAll(itemRe)) {
      const block = match[1] ?? "";
      const title = cleanTitle(
        decodeHtmlEntities(
          (block.match(/<title>\s*(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?\s*<\/title>/i)?.[1] ?? "").replace(
            /<[^>]+>/g,
            " ",
          ),
        ),
      );
      const link = block.match(/<link>([^<]+)<\/link>/i)?.[1]?.trim();
      if (!title || !link) continue;
      const image = block.match(/<img[^>]+src="([^"]+)"/i)?.[1];
      out.push(
        toCandidate(
          {
            title,
            url: link,
            ...(image ? { poster: decodeHtmlEntities(image) } : {}),
          },
          { type: "movie", title, adult: true },
        ),
      );
      if (out.length >= limit) break;
    }
    return out;
  });
}

/** Metadata for a specific PornDD page (used by the leak search tool). */
export async function pornddMeta(url: string, ctx: SourceContext): Promise<Candidate | undefined> {
  const html = await fetchHtml(url, ctx).catch(() => undefined);
  if (!html) return undefined;
  const title =
    metaContent(html, "og:title") ?? pageTitle(html) ?? (url.split("/").filter(Boolean).pop() ?? "").replace(/-/g, " ");
  const poster = imageFromHtml(html);
  const duration = firstNumber(metaContent(html, "og:video:duration"));
  return toCandidate(
    {
      title: cleanTitle(title),
      url,
      ...(poster ? { poster } : {}),
      ...(duration ? { durationMinutes: Math.round(duration / 60) } : {}),
    },
    { type: "movie", title, adult: true },
  );
}
