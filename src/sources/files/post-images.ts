import { isValidImageUrl } from "../../core/images.js";
import { decodeHtmlEntities } from "../../core/util.js";
import { hosterIdForUrl } from "../hosters/index.js";

/**
 * Preview images for indexed links.
 *
 * File hosts don't offer thumbnails we may use (their pages are off-limits to crawlers and their
 * public APIs return no images), but the blog posts and forum threads that publish the links
 * almost always carry a cover or a screenshot sheet. When the indexer reads a post it keeps the
 * post's first content image next to each link. Only the image's URL is stored; pictures are
 * fetched on demand through the image proxy, like posters.
 */

/** Longest image URL kept in the index. */
const MAX_URL_LENGTH = 500;

/** Smilies, avatars, logos, buttons, trackers and other page chrome. */
const CHROME =
  /avatar|smil(?:ie|ey)|emoji|emoticon|\bicons?\b|\/icon|logo|banner|button|sprite|spacer|pixel|blank\.|placeholder|loading|lazy\.|gravatar|s\.w\.org|wp-includes|\/styles?\/|\/themes?\/|\/assets\/|badge|rating|flag|\bads?\b|advert|promo|counter|stat(?:s|counter)|captcha|qr-?code/i;

const IMAGE_EXTENSION = /\.(?:jpe?g|png|webp)(?:$|[?#&])/i;

/** Normalise an image reference from a page: absolute, public, http(s), a raster file, short. */
export function cleanImageUrl(raw: string | undefined, base: string): string | undefined {
  if (!raw) return undefined;
  const value = decodeHtmlEntities(raw.trim());
  if (!value || value.startsWith("data:")) return undefined;
  let url: URL;
  try {
    url = new URL(value, base);
  } catch {
    return undefined;
  }
  url.hash = "";
  const href = url.toString();
  if (href.length > MAX_URL_LENGTH || !isValidImageUrl(href)) return undefined;
  if (!IMAGE_EXTENSION.test(url.pathname) && !IMAGE_EXTENSION.test(decodeURIComponentSafe(url.search)))
    return undefined;
  if (CHROME.test(`${url.hostname}${url.pathname}${url.search}`)) return undefined;
  // A picture hosted on a file host is its branding, never the release.
  if (hosterIdForUrl(href) || isSkippedImageHost(url.hostname)) return undefined;
  return href;
}

/** An image URL read back from the index file: only well-formed public raster URLs survive. */
/** Image hosts never used for previews (operator choice): pixhost. Matched on the host name. */
const SKIPPED_IMAGE_HOSTS = /(?:^|\.)pixhost\.(?:to|cc)$/i;

function isSkippedImageHost(host: string): boolean {
  return SKIPPED_IMAGE_HOSTS.test(host);
}

export function storedImageUrl(raw: unknown): string | undefined {
  if (typeof raw !== "string" || raw.length > MAX_URL_LENGTH || !isValidImageUrl(raw)) return undefined;
  try {
    if (isSkippedImageHost(new URL(raw).hostname)) return undefined;
  } catch {
    return undefined;
  }
  return raw;
}

function decodeURIComponentSafe(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function attr(tag: string, name: string): string | undefined {
  const match = tag.match(new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i"));
  return match ? (match[1] ?? match[2] ?? match[3]) : undefined;
}

/**
 * The widest candidate in a `srcset`. Forums and blogs often put a small thumbnail in `src`
 * (or a transparent placeholder) and the full picture in `srcset`/`data-srcset`.
 */
export function srcsetUrl(value: string | undefined): string | undefined {
  if (!value) return undefined;
  let best: { url: string; size: number } | undefined;
  for (const candidate of value.split(",")) {
    const [rawUrl, descriptor] = candidate.trim().split(/\s+/, 2);
    if (!rawUrl) continue;
    const size = Number((descriptor ?? "").replace(/[^\d.]/g, "")) || 1;
    if (!best || size > best.size) best = { url: rawUrl, size };
  }
  return best?.url;
}

/** The page's social-card picture (`og:image` / `twitter:image`), when it is a usable raster. */
export function socialImage(html: string, base: string): string | undefined {
  const patterns = [
    /<meta[^>]+(?:property|name)=["']og:image(?::secure_url)?["'][^>]*content=["']([^"']+)["']/i,
    /<meta[^>]+content=["']([^"']+)["'][^>]*(?:property|name)=["']og:image(?::secure_url)?["']/i,
    /<meta[^>]+(?:property|name)=["']twitter:image(?::src)?["'][^>]*content=["']([^"']+)["']/i,
  ];
  for (const pattern of patterns) {
    const url = cleanImageUrl(html.match(pattern)?.[1], base);
    if (url) return url;
  }
  return undefined;
}

export interface PageImage {
  /** Offset of the <img> tag in the page. */
  at: number;
  url: string;
}

/**
 * Content images in a page, in document order. Lazy-loading attributes win over `src` (which is
 * often a placeholder), tiny images are skipped, and an image repeated three or more times is
 * treated as page chrome.
 */
export function pageImages(html: string, base: string): PageImage[] {
  const found: PageImage[] = [];
  for (const match of html.matchAll(/<img\b[^>]*>/gi)) {
    const tag = match[0];
    const width = Number(attr(tag, "width"));
    const height = Number(attr(tag, "height"));
    if ((width > 0 && width < 100) || (height > 0 && height < 80)) continue;
    const raw =
      attr(tag, "data-src") ??
      attr(tag, "data-lazy-src") ??
      attr(tag, "data-original") ??
      srcsetUrl(attr(tag, "data-srcset")) ??
      srcsetUrl(attr(tag, "srcset")) ??
      attr(tag, "data-url") ??
      attr(tag, "src");
    const url = cleanImageUrl(raw, base);
    if (url) found.push({ at: match.index ?? 0, url });
  }
  const counts = new Map<string, number>();
  for (const image of found) counts.set(image.url, (counts.get(image.url) ?? 0) + 1);
  return found.filter((image) => (counts.get(image.url) ?? 0) < 3);
}

/** The first content image in a fragment (a feed item's HTML, say). */
export function firstImage(html: string | undefined, base: string): string | undefined {
  return html ? pageImages(html, base)[0]?.url : undefined;
}

/**
 * Where posts start: blog articles and forum post containers (phpBB `class="post"`, XenForo
 * `<article class="message">`, vBulletin `postbit`/`postcontainer`). Inner bodies are not
 * boundaries, so a cover placed between a post's heading and its body still belongs to it.
 */
export function postStarts(html: string): number[] {
  const starts: number[] = [];
  for (const match of html.matchAll(
    /<article\b|<(?:div|li|section|table)\b[^>]*\bclass=["'](?:[^"']*\s)?(?:post[\w-]*|message[\w-]*)(?:\s[^"']*)?["']/gi,
  )) {
    starts.push(match.index ?? 0);
  }
  return starts;
}

/**
 * The preview for a link at `linkAt`: the first image of the post it sits in. The post starts at
 * the last heading or post container before the link (whichever is later), at most 40 kB back.
 */
export function imageForLink(images: PageImage[], linkAt: number, boundaries: number[]): string | undefined {
  let start = -1;
  for (const at of boundaries) {
    if (at >= linkAt) break;
    start = at;
  }
  const from = Math.max(start, linkAt - 40_000);
  return images.find((image) => image.at > from && image.at < linkAt)?.url;
}
