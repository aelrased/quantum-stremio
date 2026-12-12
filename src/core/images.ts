import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import type { HttpClient } from "./http.js";
import type { Logger } from "./types.js";
import { createCache } from "./cache.js";
import { seal, open } from "./tokens.js";

/**
 * Posters from adult sites, file hosts and RSS feeds are inconsistent about
 * hotlink protection, referer checks and CORS. Serving them through our own
 * endpoint gives Stremio and the browser one stable, cacheable image URL and
 * lets us supply the referer the origin expects.
 */

const imageCache = createCache<{ data: Buffer; type: string }>({ max: 400, ttlMs: 24 * 60 * 60_000 });
const MAX_BYTES = 8 * 1024 * 1024;

const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/avif", "image/gif"]);

function isPublicHost(host: string): boolean {
  if (!host || host === "localhost" || host.endsWith(".localhost")) return false;
  if (host.endsWith(".local") || host.endsWith(".internal")) return false;
  if (!host.includes(".")) return false; // single-label names can resolve internally
  if (host.includes(":")) return false; // IPv6 literal; not needed for posters
  if (/^0x/i.test(host)) return false; // integer/hex IP notations
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) {
    if (/^(?:0|10|127)\./.test(host)) return false;
    if (/^169\.254\./.test(host)) return false;
    if (/^192\.168\./.test(host)) return false;
    if (/^172\.(?:1[6-9]|2\d|3[01])\./.test(host)) return false;
    if (/^100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(host)) return false;
    return true;
  }
  return true;
}

/** Loopback, private, link-local, carrier-grade NAT, benchmark, multicast and reserved addresses. */
export function isPrivateAddress(ip: string): boolean {
  const mapped = ip.toLowerCase().match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  const v4 = mapped?.[1] ?? (isIP(ip) === 4 ? ip : undefined);
  if (v4) {
    const [a = 0, b = 0] = v4.split(".").map(Number);
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 198 && (b === 18 || b === 19)) ||
      a >= 224
    );
  }
  if (isIP(ip) !== 6) return true;
  const v6 = ip.toLowerCase();
  return v6 === "::" || v6 === "::1" || /^f[cd]/.test(v6) || /^fe[89ab]/.test(v6) || /^ff/.test(v6);
}

type HostResolver = (host: string) => Promise<string[]>;
const systemResolver: HostResolver = async (host) =>
  (await lookup(host, { all: true, verbatim: true })).map((entry) => entry.address);
let resolveHost: HostResolver = systemResolver;

/** Test hook: replace DNS resolution for the image proxy (omit to restore the system resolver). */
export function setImageHostResolverForTests(resolver?: HostResolver): void {
  resolveHost = resolver ?? systemResolver;
}

/**
 * The host name resolves only to public addresses. Checked before every request and redirect, so a
 * public-looking name that points into the private network (DNS rebinding) is refused.
 */
async function resolvesPublic(host: string): Promise<boolean> {
  if (isIP(host)) return !isPrivateAddress(host);
  try {
    const addresses = await resolveHost(host);
    return addresses.length > 0 && addresses.every((address) => !isPrivateAddress(address));
  } catch {
    return false;
  }
}

/** Placeholder pictures image hosts redirect to once a file is gone ("…/removed.png"). */
const GONE_PICTURE = /\/(?:removed|deleted|not[-_]?found|no[-_]?image|unavailable|404)[^/]*\.(?:png|jpe?g|gif|webp)$/i;

/**
 * A smaller version of a picture on hosts with predictable thumbnail addresses (freeimage.host's
 * medium size), so previews don't pull multi-megabyte screenshots.
 */
export function thumbnailVariant(raw: string): string | undefined {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return undefined;
  }
  const iili = url.pathname.match(/^\/([A-Za-z0-9]+)\.(jpe?g|png|webp)$/i);
  if (/^(?:www\.)?iili\.io$/i.test(url.hostname) && iili) return `https://iili.io/${iili[1]}.md.${iili[2]}`;
  return undefined;
}

export function isValidImageUrl(raw: string | undefined): raw is string {
  if (!raw) return false;
  try {
    const url = new URL(raw);
    if (url.protocol !== "http:" && url.protocol !== "https:") return false;
    if (url.username || url.password) return false;
    if (url.port && url.port !== "80" && url.port !== "443") return false;
    return isPublicHost(url.hostname);
  } catch {
    return false;
  }
}

/** A stable image URL on this addon, or the original if it is already ours. */
export function imageProxyUrl(baseUrl: string, raw: string | undefined): string | undefined {
  if (!isValidImageUrl(raw)) return undefined;
  if (raw.startsWith(`${baseUrl}/`)) return raw;
  return `${baseUrl}/img/${seal({ u: raw })}`;
}

/**
 * A file result's preview through `/files/preview/:token`: either the picture from the post that
 * published the link (`image`), or the file host's own preview, looked up on demand. Preview
 * pictures pass straight through and are never cached or stored on the server.
 */
export function previewProxyUrl(baseUrl: string, link: string, image?: string): string {
  return `${baseUrl}/files/preview/${seal({ k: "pv", u: link, ...(image && isValidImageUrl(image) ? { i: image } : {}) })}`;
}

/** Decode a `/files/preview/:token` path. */
export function previewFromToken(token: string): { link: string; image?: string } | undefined {
  try {
    const payload = open<{ k?: string; u?: string; i?: string }>(token);
    if (payload.k !== "pv" || typeof payload.u !== "string" || !/^https?:\/\//i.test(payload.u)) return undefined;
    return { link: payload.u, ...(isValidImageUrl(payload.i) ? { image: payload.i } : {}) };
  } catch {
    return undefined;
  }
}

/** Decode an `/img/:token` path into its source URL. */
export function imageSourceFromToken(token: string): string | undefined {
  try {
    const payload = open<{ u?: string }>(token);
    return isValidImageUrl(payload.u) ? payload.u : undefined;
  } catch {
    return undefined;
  }
}

interface ImageFields {
  poster?: string;
  background?: string;
  logo?: string;
}

/**
 * Rewrite the image fields of a Stremio meta object through `/img/:token`.
 * Invalid or already-local URLs are left as they are so a bad poster can never
 * make a result disappear.
 */
export function proxyAddonImage<T extends ImageFields>(baseUrl: string, item: T): T {
  return {
    ...item,
    ...(item.poster ? { poster: imageProxyUrl(baseUrl, item.poster) ?? item.poster } : {}),
    ...(item.background ? { background: imageProxyUrl(baseUrl, item.background) ?? item.background } : {}),
    ...(item.logo ? { logo: imageProxyUrl(baseUrl, item.logo) ?? item.logo } : {}),
  };
}

export interface ImageFetchContext {
  http: HttpClient;
  logger: Logger;
  signal?: AbortSignal;
  /** Keep the picture in the in-memory cache (default). File previews pass `false`. */
  store?: boolean;
}

export async function fetchProxiedImage(
  source: string,
  ctx: ImageFetchContext,
): Promise<{ data: Buffer; type: string } | undefined> {
  const store = ctx.store !== false;
  const cached = store ? imageCache.get(source) : undefined;
  if (cached) return cached;
  try {
    const origin = new URL(source).origin;
    // Redirects are followed by hand so every hop is checked: a public host must not be able to
    // bounce us into the private network.
    let target = source;
    let response: Response | undefined;
    for (let hop = 0; hop < 5; hop++) {
      const url = new URL(target);
      if (!isValidImageUrl(target) || GONE_PICTURE.test(url.pathname)) return undefined;
      if (!(await resolvesPublic(url.hostname))) return undefined;
      const current = await ctx.http.raw(target, {
        timeoutMs: 12_000,
        signal: ctx.signal,
        redirect: "manual",
        throwOnError: false,
        headers: {
          accept: "image/avif,image/webp,image/png,image/jpeg,image/*,*/*;q=0.8",
          referer: `${origin}/`,
        },
      });
      const location = current.headers.get("location");
      if (current.status >= 300 && current.status < 400 && location) {
        await current.body?.cancel().catch(() => undefined);
        target = new URL(location, target).toString();
        continue;
      }
      response = current;
      break;
    }
    if (!response?.ok) {
      await response?.body?.cancel().catch(() => undefined);
      return undefined;
    }
    const declared = Number(response.headers.get("content-length") ?? 0);
    if (declared > MAX_BYTES) return undefined;
    const type = (response.headers.get("content-type") ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
    if (!IMAGE_TYPES.has(type)) return undefined;
    const data = Buffer.from(await response.arrayBuffer());
    if (!data.length || data.length > MAX_BYTES) return undefined;
    const result = { data, type };
    if (store) imageCache.set(source, result);
    return result;
  } catch (error) {
    ctx.logger.debug(
      { err: error instanceof Error ? error.message : String(error), source: source.slice(0, 160) },
      "image proxy failed",
    );
    return undefined;
  }
}
