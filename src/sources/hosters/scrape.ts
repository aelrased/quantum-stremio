import type { HttpClient, HttpOptions } from "../../core/http.js";
import type { Logger } from "../../core/types.js";
import { decodeHtmlEntities } from "../../core/util.js";

export interface ScrapeContext {
  http: HttpClient;
  signal?: AbortSignal;
  logger?: Logger;
}

const USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

// The extension must end a word (".mp4.jpg" thumbnails are not videos), and a path segment or
// query after it belongs to the URL too ("...mp4/?v-acctoken=..." on KVS sites such as PornDD).
const MEDIA_RE = /(?:https?:)?\/\/[^"'\\\s<>]+?\.(?:mp4|m3u8|webm|mkv|mov)(?![a-z0-9.])(?:[/?#][^"'\\\s<>]*)?/gi;

const JSON_MEDIA_KEYS = [
  "video_url",
  "videoUrl",
  "download_url",
  "downloadUrl",
  "contentUrl",
  "content_url",
  "source",
  "file",
  "url",
  "hls",
  "mp4",
];

/** Keys in unquoted JS objects (KVS flashvars and similar players). */
const JS_MEDIA_KEYS = [
  "video_url",
  "video_alt_url\\d*",
  "videoUrl",
  "download_url",
  "downloadUrl",
  "contentUrl",
  "content_url",
  "hls",
  "mp4",
];

export function cleanUrlCandidate(value: string): string | undefined {
  let out = decodeHtmlEntities(
    value
      .trim()
      .replace(/\\\//g, "/")
      .replace(/[),;]+$/, ""),
  );
  if (out.startsWith("//")) out = `https:${out}`;
  if (!/^https?:\/\//i.test(out)) return undefined;
  return out;
}

/** List every plausible media file in a page, best last. */
export function mediaUrlsFromHtml(html: string): string[] {
  const out: string[] = [];
  const push = (value: string | undefined) => {
    const clean = value ? cleanUrlCandidate(value) : undefined;
    if (!clean) return;
    try {
      // Reject pictures, subtitles and page assets — including thumbnails named "...mp4.jpg".
      if (/\.(?:jpe?g|png|webp|gif|vtt|srt|css|js|html?)$/i.test(new URL(clean).pathname)) return;
    } catch {
      return;
    }
    out.push(clean);
  };

  for (const match of html.matchAll(MEDIA_RE)) push(match[0]);

  // <video src>, <source src>, data-src, data-video
  for (const match of html.matchAll(/<(?:video|source)[^>]+(?:src|data-src)=["']([^"']+)["']/gi)) {
    push(match[1]);
  }
  for (const match of html.matchAll(/data-(?:src|video|file|url)=["']([^"']+)["']/gi)) {
    push(match[1]);
  }
  // Inline JSON: "video_url": "https://...mp4"
  const keyRe = new RegExp(`["'](?:${JSON_MEDIA_KEYS.join("|")})["']\\s*:\\s*["']([^"']{8,600})["']`, "gi");
  for (const match of html.matchAll(keyRe)) push(match[1]);
  // Unquoted JS player config: video_url: 'https://...mp4'
  const jsKeyRe = new RegExp(
    `(?:^|[\\s,{;])["']?(?:${JS_MEDIA_KEYS.join("|")})["']?\\s*[:=]\\s*(?:"([^"]{8,1200})"|'([^']{8,1200})')`,
    "gi",
  );
  for (const match of html.matchAll(jsKeyRe)) push(match[1] ?? match[2]);
  // og:video / twitter:player:stream
  for (const match of html.matchAll(
    /<meta[^>]+(?:og:video|og:video:secure_url|twitter:player:stream)[^>]+content=["']([^"']+)["']/gi,
  )) {
    push(match[1]);
  }
  for (const match of html.matchAll(/(?:https?:)?\/\/[^"'\\\s<>]+\.m3u8[^"'\\\s<>]*/gi)) push(match[0]);

  return [...new Set(out)];
}

interface KvsMediaEntry {
  url: string;
  quality: number;
  order: number;
}

/**
 * KVS-powered pages (PornDD and many tube/file hosts) put every quality in JS flashvars:
 * `video_url: '…480p…'`, `video_url_text: '480p'`, `video_alt_url: '…720p…'`, `video_alt_url2: '…1080p…'`.
 * These are the page's own video files; parsing them avoids picking a stats/ad URL in the markup.
 */
export function kvsMediaEntries(html: string): KvsMediaEntry[] {
  const entries: KvsMediaEntry[] = [];
  const fieldRe =
    /(?:^|[\s,{;])["']?(video_url\d?|video_alt_url\d*)["']?\s*[:=]\s*(?:"([^"]{8,1200})"|'([^']{8,1200})')/gi;
  let order = 0;
  for (const match of html.matchAll(fieldRe)) {
    const field = match[1] ?? "";
    const url = cleanUrlCandidate(match[2] ?? match[3] ?? "");
    if (!url) continue;
    const labelMatch = html.match(new RegExp(`["']?${field}_text["']?\\s*[:=]\\s*(?:"([^"]*)"|'([^']*)')`, "i"));
    const label = labelMatch?.[1] ?? labelMatch?.[2] ?? "";
    const resolution = Number(label.match(/(\d{3,4})p/i)?.[1] ?? 0);
    const index = Number(field.match(/(\d+)$/)?.[1] ?? 0);
    entries.push({
      url,
      quality: resolution || (field.startsWith("video_alt_url") ? 480 + index * 240 : 480),
      order: order++,
    });
  }
  return entries;
}

function scoreMedia(url: string): number {
  const lower = url.toLowerCase();
  let score = 0;
  if (/\.m3u8(\?|$)/.test(lower)) score += 40;
  if (/\.mp4(\?|$)/.test(lower)) score += 30;
  if (/\.webm(\?|$)/.test(lower)) score += 10;
  if (/\b(1080|2160|4k|720)p?\b/.test(lower)) score += 8;
  if (/preview|trailer|sample|thumb|poster|sprite|event_reporting|stats\.php|advert|banner|promo|popunder/.test(lower))
    score -= 30;
  if (/get_file|\/media\/|cdn|stream|video/.test(lower)) score += 6;
  if (lower.startsWith("https:")) score += 1;
  return score;
}

export function bestMediaUrl(html: string): { url: string; hls: boolean } | undefined {
  // The player's own flashvars win over anything else in the page.
  const kvs = kvsMediaEntries(html).sort((a, b) => b.quality - a.quality || b.order - a.order)[0];
  if (kvs) return { url: kvs.url, hls: /\.m3u8(\?|$)/i.test(kvs.url) };
  const files = mediaUrlsFromHtml(html);
  if (!files.length) return undefined;
  const sorted = [...files].sort((a, b) => scoreMedia(b) - scoreMedia(a));
  const url = sorted[0];
  if (!url) return undefined;
  return { url, hls: /\.m3u8(\?|$)/i.test(url) };
}

export function pageTitle(html: string): string | undefined {
  const match = html.match(/<title[^>]*>([^<]+)<\/title>/i);
  if (!match?.[1]) return undefined;
  return decodeHtmlEntities(match[1].replace(/\s+/g, " ").trim());
}

export function metaContent(html: string, property: string): string | undefined {
  const escaped = property.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = html.match(
    new RegExp(`<meta[^>]+(?:property|name)=["']${escaped}["'][^>]+content=["']([^"']+)["']`, "i"),
  );
  return match?.[1] ? decodeHtmlEntities(match[1]) : undefined;
}

export function imageFromHtml(html: string): string | undefined {
  return (
    metaContent(html, "og:image") ??
    metaContent(html, "twitter:image") ??
    (() => {
      const match = html.match(/data-original=["']([^"']+)["']/i) ?? html.match(/<img[^>]+src=["']([^"']+)["']/i);
      const value = match?.[1];
      if (!value) return undefined;
      if (value.startsWith("//")) return `https:${value}`;
      return /^https?:\/\//.test(value) ? value : undefined;
    })()
  );
}

export async function fetchHtml(url: string, ctx: ScrapeContext, opts: Partial<HttpOptions> = {}): Promise<string> {
  const response = await ctx.http.text(url, {
    timeoutMs: 15_000,
    retries: 1,
    signal: ctx.signal,
    ...opts,
    headers: { "user-agent": USER_AGENT, accept: "text/html,application/xhtml+xml", ...(opts.headers ?? {}) },
  });
  return response.body;
}

export function htmlToText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(?:p|div|li|tr|h\d)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
