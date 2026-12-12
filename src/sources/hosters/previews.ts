import { createCache } from "../../core/cache.js";
import type { HttpClient } from "../../core/http.js";
import { isValidImageUrl } from "../../core/images.js";
import type { Logger } from "../../core/types.js";
import { decodeHtmlEntities } from "../../core/util.js";
import { type HosterId, hosterIdForUrl, pixeldrainIds } from "./index.js";
import { fetchHtml, metaContent } from "./scrape.js";

/**
 * Previews straight from the file host, for hosts that offer them openly:
 *
 * - Pixeldrain: its public API serves a thumbnail for every file (`/api/file/{id}/thumbnail`).
 * - Bunkr: album and file pages carry thumbnails / an `og:image`.
 *
 * Looked up when a result is shown, never stored: only the picture's address is remembered in
 * memory for a few hours, and the picture itself passes through the preview route untouched.
 * FileJoker, Keep2Share and TezFiles are deliberately absent: their robots.txt forbids crawling and
 * their APIs have no previews. GoFile is absent too: its API serves premium accounts only.
 */

export const PREVIEW_HOSTS: ReadonlySet<HosterId> = new Set(["pixeldrain", "bunkr"]);

export interface PreviewContext {
  http: HttpClient;
  logger: Logger;
  signal?: AbortSignal;
}

const found = createCache<string | null>({ max: 5_000, ttlMs: 6 * 60 * 60_000 });

export function hasHostPreview(url: string): boolean {
  const hoster = hosterIdForUrl(url);
  return hoster !== undefined && PREVIEW_HOSTS.has(hoster);
}

function absolute(raw: string | undefined, base: string): string | undefined {
  if (!raw) return undefined;
  try {
    const url = new URL(decodeHtmlEntities(raw), base).toString();
    return isValidImageUrl(url) ? url : undefined;
  } catch {
    return undefined;
  }
}

async function pixeldrainPreview(url: URL, ctx: PreviewContext): Promise<string | undefined> {
  const { file, list } = pixeldrainIds(url);
  if (file) return `https://pixeldrain.com/api/file/${file}/thumbnail`;
  if (!list) return undefined;
  const info = await ctx.http.json<{ files?: Array<{ id?: string }> }>(`https://pixeldrain.com/api/list/${list}`, {
    timeoutMs: 8_000,
    signal: ctx.signal,
  });
  const first = info.files?.find((f) => f.id && /^[A-Za-z0-9]{4,20}$/.test(f.id));
  return first?.id ? `https://pixeldrain.com/api/file/${first.id}/thumbnail` : undefined;
}

async function bunkrPreview(url: URL, ctx: PreviewContext): Promise<string | undefined> {
  const html = await fetchHtml(url.toString(), ctx);
  // Albums: the first file's thumbnail. Files: the page's preview picture.
  const thumb = html.match(/<img\b[^>]*\bsrc=["']([^"']*\/thumbs?\/[^"']+)["']/i)?.[1];
  const og = metaContent(html, "og:image") ?? metaContent(html, "twitter:image");
  for (const candidate of url.pathname.startsWith("/a/") ? [thumb, og] : [og, thumb]) {
    const clean = absolute(candidate, url.toString());
    if (clean && !/logo|banner|\/favicon/i.test(clean)) return clean;
  }
  return undefined;
}

/** The host's own preview picture for a file link, or undefined when it has none. */
export async function hostPreview(link: string, ctx: PreviewContext): Promise<string | undefined> {
  const hoster = hosterIdForUrl(link);
  if (!hoster || !PREVIEW_HOSTS.has(hoster)) return undefined;
  const cached = found.get(link);
  if (cached !== undefined) return cached ?? undefined;
  let result: string | undefined;
  let failed = false;
  try {
    const url = new URL(link);
    if (hoster === "pixeldrain") result = await pixeldrainPreview(url, ctx);
    else if (hoster === "bunkr") result = await bunkrPreview(url, ctx);
  } catch (error) {
    failed = true;
    ctx.logger.debug({ err: String(error), hoster }, "host preview failed");
  }
  // A missing preview is remembered for hours; a lookup that failed is retried after a few minutes.
  found.set(link, result ?? null, result || !failed ? undefined : 10 * 60_000);
  return result;
}

/** Test hook. */
export function resetHostPreviewsForTests(): void {
  found.clear();
}
