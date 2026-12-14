import { shortHash } from "../../core/tokens.js";
import type { HttpClient } from "../../core/http.js";
import type { Config, DebridId, Logger } from "../../core/types.js";
import { createCache, cacheKey } from "../../core/cache.js";
import { configuredDebrids } from "../../core/config.js";
import { createLogger } from "../../core/logger.js";
import { unrestrictWithDebrid } from "../../debrid/index.js";
import { basename as basenameOf } from "../../core/util.js";
import { bindHosterLookup, debridSupportsHost } from "./debrid-hosts.js";
import { bestMediaUrl, fetchHtml, pageTitle, type ScrapeContext } from "./scrape.js";

bindHosterLookup(hosterIdForUrl);

export type HosterId =
  | "filejoker"
  | "keep2share"
  | "tezfiles"
  | "gofile"
  | "bunkr"
  | "pixeldrain"
  | "turbo"
  | "porndd"
  | "streamtape"
  | "doodstream"
  | "mixdrop"
  | "voe"
  | "rapidgator"
  | "nitroflare"
  | "ddownload"
  | "1fichier"
  | "katfile"
  | "turbobit"
  | "mediafire"
  | "generic";

/** Premium hosts that only resolve through a debrid account (no scraping, no free downloads). */
export const DEBRID_ONLY_HOSTERS: ReadonlySet<HosterId> = new Set([
  "rapidgator",
  "nitroflare",
  "ddownload",
  "1fichier",
  "katfile",
  "turbobit",
  "mediafire",
]);

/**
 * The user's own debrid services that can unlock this host, in their configured order. Backed by
 * the live host lists (see debrid-hosts.ts), so a link is only labelled with a debrid that
 * actually lists the host.
 */
export function hosterUnlockers(hoster: string | undefined, configured: readonly DebridId[]): DebridId[] {
  if (!hoster) return [];
  return configured.filter((id) => debridSupportsHost(id, hoster));
}

const LOGIN_HOSTERS: ReadonlySet<HosterId> = new Set(["filejoker", "keep2share", "tezfiles"]);

/** Premium hosts that only open with a debrid account or the host's own login. */
export function hosterNeedsDebrid(hoster: string | undefined): boolean {
  if (!hoster) return false;
  return DEBRID_ONLY_HOSTERS.has(hoster as HosterId) || LOGIN_HOSTERS.has(hoster as HosterId);
}

/** A host login the visitor configured for this host (FileJoker, K2S, TezFiles). */
export function hosterHasLogin(hoster: string | undefined, config: Config): boolean {
  if (!hoster) return false;
  const hosters = config.files?.hosters;
  if (hoster === "filejoker") {
    return Boolean(hosters?.filejoker?.apiKey || (hosters?.filejoker?.user && hosters?.filejoker?.password));
  }
  if (hoster === "keep2share") return Boolean(hosters?.keep2share?.user && hosters?.keep2share?.password);
  if (hoster === "tezfiles") return Boolean(hosters?.tezfiles?.user && hosters?.tezfiles?.password);
  return false;
}

/** True when this visitor can open the link: a debrid account unlocks it, or they have its login. */
export function hosterPlayable(hoster: string | undefined, config: Config): boolean {
  if (!hosterNeedsDebrid(hoster)) return true;
  return hosterUnlockers(hoster, configuredDebrids(config)).length > 0 || hosterHasLogin(hoster, config);
}

export interface HosterResolveContext {
  http: HttpClient;
  config: Config;
  logger?: Logger;
  signal?: AbortSignal;
  baseUrl?: string;
}

export interface HosterResolved {
  url: string;
  hls?: boolean;
  filename?: string;
  headers?: Record<string, string>;
}

export const HOSTER_LABELS: Record<HosterId, string> = {
  filejoker: "FileJoker",
  keep2share: "K2S",
  tezfiles: "TezFiles",
  gofile: "GoFile",
  bunkr: "Bunkr",
  pixeldrain: "Pixeldrain",
  turbo: "Turbo.cr",
  porndd: "PornDD",
  streamtape: "StreamTape",
  doodstream: "DoodStream",
  mixdrop: "MixDrop",
  voe: "VOE",
  rapidgator: "Rapidgator",
  nitroflare: "Nitroflare",
  ddownload: "DDownload",
  "1fichier": "1fichier",
  katfile: "Katfile",
  turbobit: "Turbobit",
  mediafire: "MediaFire",
  generic: "Hoster",
};

const HOSTER_DOMAINS: Array<{ id: HosterId; match: RegExp }> = [
  { id: "filejoker", match: /(^|\.)filejoker\.(?:net|com)$/i },
  { id: "keep2share", match: /(^|\.)(?:k2s\.cc|keep2share\.cc|k2share\.cc)$/i },
  { id: "tezfiles", match: /(^|\.)tezfiles\.com$/i },
  { id: "gofile", match: /(^|\.)gofile\.io$/i },
  { id: "bunkr", match: /(^|\.)bunkr\.(?:si|cr|sk|fi|ws|ru|media|site|red|black|ac|is|to|ph)$/i },
  { id: "pixeldrain", match: /(^|\.)(?:pixeldrain\.(?:com|net)|pixeldra\.in)$/i },
  { id: "turbo", match: /(^|\.)turbo\.(?:cr|sh)$/i },
  { id: "porndd", match: /(^|\.)porndd\.com$/i },
  { id: "streamtape", match: /(^|\.)(?:streamtape|strtape)\.(?:com|net|to|xyz|cloud)$/i },
  { id: "doodstream", match: /(^|\.)(?:dood|doodstream|ds2play|dood\.)\.?[a-z]+$/i },
  { id: "mixdrop", match: /(^|\.)(?:mixdrop|mdb)\.(?:co|to|ch|sx|bz|ce)$/i },
  { id: "voe", match: /(^|\.)voe\.(?:sx|re|bz|st)$/i },
  { id: "rapidgator", match: /(^|\.)(?:rapidgator\.net|rg\.to)$/i },
  { id: "nitroflare", match: /(^|\.)(?:nitroflare\.com|nitro\.download)$/i },
  { id: "ddownload", match: /(^|\.)(?:ddownload\.com|ddl\.to)$/i },
  {
    id: "1fichier",
    match:
      /(^|\.)(?:1fichier\.com|alterupload\.com|cjoint\.net|desfichiers\.com|dl4free\.com|megadl\.fr|mesfichiers\.org|piecejointe\.net|pjointe\.com|tenvoi\.com)$/i,
  },
  { id: "katfile", match: /(^|\.)katfile\.(?:com|cloud)$/i },
  { id: "turbobit", match: /(^|\.)turbobit\.(?:net|cc)$/i },
  { id: "mediafire", match: /(^|\.)mediafire\.com$/i },
];

export function hosterIdForUrl(url: string): HosterId | undefined {
  try {
    const host = new URL(url).hostname;
    return HOSTER_DOMAINS.find((entry) => entry.match.test(host))?.id;
  } catch {
    return undefined;
  }
}

export function isHosterUrl(url: string): boolean {
  return hosterIdForUrl(url) !== undefined;
}

export function hosterLabel(id: string | undefined): string {
  return HOSTER_LABELS[(id ?? "generic") as HosterId] ?? "Hoster";
}

const resolveCache = createCache<HosterResolved | undefined>({ max: 800, ttlMs: 20 * 60_000 });

function fileIdFrom(url: URL, pattern: RegExp): string | undefined {
  const match = url.pathname.match(pattern);
  return match?.[1];
}

/**
 * GoFile's API only serves premium accounts (guests get `error-notPremium`), so links resolve with
 * the user's own account token, sent as a bearer token and as the `accountToken` cookie downloads
 * need. Without a token there is nothing to try.
 */
async function gofileResolve(url: URL, ctx: HosterResolveContext): Promise<HosterResolved | undefined> {
  const code = fileIdFrom(url, /\/(?:d|f)\/([A-Za-z0-9_-]{4,})/);
  const token = ctx.config.files?.hosters?.gofile?.token;
  if (!code || !token) return undefined;
  const contents = await ctx.http.json<{
    status?: string;
    data?: {
      children?: Record<string, { link?: string; name?: string; type?: string; size?: number }>;
    };
  }>(`https://api.gofile.io/contents/${encodeURIComponent(code)}`, {
    headers: { authorization: `Bearer ${token}` },
    timeoutMs: 15_000,
    signal: ctx.signal,
  });
  if (contents.status !== "ok") return undefined;
  const files = Object.values(contents.data?.children ?? {})
    .filter((child) => child.type !== "folder" && child.link && /^https:\/\//.test(child.link))
    .sort((a, b) => (b.size ?? 0) - (a.size ?? 0));
  const best = files[0];
  if (!best?.link) return undefined;
  return {
    url: best.link,
    headers: { cookie: `accountToken=${token}` },
    ...(best.name ? { filename: best.name } : {}),
  };
}

/** Pixeldrain's public API: a file streams from /api/file/{id}; a list plays its largest video. */
export function pixeldrainIds(url: URL): { file?: string; list?: string } {
  const match = url.pathname.match(/^\/(u|l|api\/file|api\/list)\/([A-Za-z0-9]{4,20})/);
  if (!match) return {};
  return match[1] === "l" || match[1] === "api/list" ? { list: match[2] } : { file: match[2] };
}

async function pixeldrainResolve(url: URL, ctx: HosterResolveContext): Promise<HosterResolved | undefined> {
  const { file, list } = pixeldrainIds(url);
  if (file) return { url: `https://pixeldrain.com/api/file/${file}` };
  if (!list) return undefined;
  const info = await ctx.http.json<{
    files?: Array<{ id?: string; name?: string; size?: number; mime_type?: string }>;
  }>(`https://pixeldrain.com/api/list/${list}`, { timeoutMs: 12_000, signal: ctx.signal });
  const best = (info.files ?? [])
    .filter((f) => f.id && (!f.mime_type || f.mime_type.startsWith("video/")))
    .sort((a, b) => (b.size ?? 0) - (a.size ?? 0))[0];
  if (!best?.id) return undefined;
  return { url: `https://pixeldrain.com/api/file/${best.id}`, ...(best.name ? { filename: best.name } : {}) };
}

async function keep2shareResolve(
  url: URL,
  ctx: HosterResolveContext,
  apiBase: string,
  credentials: { user?: string; password?: string } | undefined,
  label: string,
): Promise<HosterResolved | undefined> {
  if (!credentials?.user || !credentials.password) return undefined;
  const fileId = fileIdFrom(url, /\/file\/([A-Za-z0-9]+)/) ?? fileIdFrom(url, /\/([A-Za-z0-9]{8,})(?:\/|$)/);
  if (!fileId) return undefined;
  const login = await ctx.http.json<{ status?: string; auth_token?: string }>(apiBase, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({ method: "login", params: { username: credentials.user, password: credentials.password } }),
    timeoutMs: 15_000,
    signal: ctx.signal,
  });
  if (!login.auth_token) return undefined;
  const link = await ctx.http.json<{ status?: string; link?: string }>(apiBase, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({ method: "getLink", params: { file_id: fileId }, auth_token: login.auth_token }),
    timeoutMs: 15_000,
    signal: ctx.signal,
  });
  if (!link.link) return undefined;
  ctx.logger?.debug({ hoster: label }, "resolved premium link");
  return { url: link.link };
}

async function filejokerResolve(url: URL, ctx: HosterResolveContext): Promise<HosterResolved | undefined> {
  const credentials = ctx.config.files?.hosters?.filejoker;
  const fileId = fileIdFrom(url, /\/([A-Za-z0-9]{10,})(?:\/|$)/) ?? url.pathname.split("/").filter(Boolean)[0];
  if (!fileId) return undefined;
  if (credentials?.apiKey) {
    try {
      const response = await ctx.http.json<Record<string, unknown>>(
        `https://api.filejoker.net/getFileDownloadLink?file_id=${encodeURIComponent(fileId)}&api_key=${encodeURIComponent(credentials.apiKey)}`,
        { timeoutMs: 15_000, signal: ctx.signal, throwOnError: false },
      );
      const link = [response.link, response.download_link, response.download_url, response.url].find(
        (value): value is string => typeof value === "string" && /^https?:\/\//.test(value),
      );
      if (link) return { url: link };
    } catch {
      // Fall through to the account login: most FileJoker accounts have no API key.
    }
  }
  if (credentials?.user && credentials.password) {
    return await filejokerAccountResolve(url, ctx, credentials.user, credentials.password).catch(() => undefined);
  }
  return undefined;
}

/** Cookie jar for the XFileSharing login flow; fetch does not keep cookies between requests. */
function cookieJar(): { absorb(headers: Headers): void; header(): string | undefined } {
  const cookies = new Map<string, string>();
  return {
    absorb(headers) {
      for (const raw of headers.getSetCookie?.() ?? [headers.get("set-cookie") ?? ""]) {
        const pair = raw.split(";")[0] ?? "";
        const eq = pair.indexOf("=");
        if (eq <= 0) continue;
        cookies.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
      }
    },
    header() {
      return cookies.size ? [...cookies].map(([name, value]) => `${name}=${value}`).join("; ") : undefined;
    },
  };
}

interface PageForm {
  action: string;
  fields: Record<string, string>;
}

/** A form whose `op` input means login or download; payment forms use `op=payments`. */
function parseDownloadForm(html: string, base: string): PageForm | undefined {
  const forms = [...html.matchAll(/<form\b[^>]*>([\s\S]*?)<\/form>/gi)];
  let fallback: PageForm | undefined;
  for (const form of forms) {
    const tag = form[0].slice(0, form[0].indexOf(">") + 1);
    const action = tag.match(/\baction\s*=\s*["']([^"']*)["']/i)?.[1];
    const fields: Record<string, string> = {};
    for (const input of form[1]?.matchAll(/<input\b[^>]*>/gi) ?? []) {
      const name = input[0].match(/\bname\s*=\s*["']([^"']*)["']/i)?.[1];
      if (!name) continue;
      const value = input[0].match(/\bvalue\s*=\s*["']([^"']*)["']/i)?.[1] ?? "";
      fields[name] = value;
    }
    if (!fields.op) continue;
    let parsed: PageForm;
    try {
      parsed = { action: new URL(action || base, base).toString(), fields };
    } catch {
      parsed = { action: base, fields };
    }
    if (["login", "download1", "download2"].includes(fields.op)) return parsed;
    fallback ??= parsed;
  }
  return fallback;
}

/** A direct download link in a FileJoker page, once the account is allowed to take it. */
function directDownloadLink(html: string): string | undefined {
  const patterns = [
    /<a[^>]+href=["']([^"']+)["'][^>]*(?:id=["']downloadbtn["']|class=["'][^"']*\bdownload\b)/i,
    /<a[^>]+href=["']([^"']+)["'][^>]*>\s*Download(?:\s+File)?\s*</i,
    /https?:\/\/[^"'\\\s]*filejoker\.(?:net|com)\/(?:download|get)\/[^"'\\\s]+/i,
    /https?:\/\/s\d+\.filejoker\.(?:net|com)\/[^"'\\\s]+/i,
  ];
  for (const pattern of patterns) {
    const match = html.match(pattern);
    const value = match?.[1] ?? match?.[0];
    if (value && /^https?:\/\//i.test(value)) return value.replace(/&amp;/g, "&");
  }
  return undefined;
}

async function filejokerForm(
  pageUrl: string,
  action: string,
  fields: Record<string, string>,
  cookie: string | undefined,
  ctx: HosterResolveContext,
): Promise<string> {
  const response = await ctx.http.text(action, {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      accept: "text/html,application/xhtml+xml",
      referer: pageUrl,
      ...(cookie ? { cookie } : {}),
    },
    body: new URLSearchParams(fields).toString(),
    timeoutMs: 20_000,
    signal: ctx.signal,
    throwOnError: false,
    redirect: "manual",
  });
  // A premium account usually gets a 302 straight to the file host.
  const location = response.headers.get("location")?.replace(/&amp;/g, "&");
  if (location && /^https?:\/\/s\d+\.filejoker\./i.test(location)) return location;
  return response.body;
}

/**
 * FileJoker is an XFileSharing host: a normal account login is enough. There is no API key to copy
 * from the account page, which is why most users have only an email and a password.
 */
async function filejokerAccountResolve(
  url: URL,
  ctx: HosterResolveContext,
  user: string,
  password: string,
): Promise<HosterResolved | undefined> {
  const pageUrl = url.toString();
  const jar = cookieJar();
  const loginPage = await ctx.http.text("https://filejoker.net/login", {
    headers: { accept: "text/html,application/xhtml+xml" },
    timeoutMs: 20_000,
    signal: ctx.signal,
    throwOnError: false,
  });
  jar.absorb(loginPage.headers);
  // Use the login form's own fields (it posts `email`, not `login`), and point it back at the page.
  const form = parseDownloadForm(loginPage.body, "https://filejoker.net/login");
  const fields: Record<string, string> = {
    ...(form?.fields ?? { op: "login" }),
    op: "login",
    redirect: pageUrl,
    email: user,
    login: user,
    password,
  };
  const login = await ctx.http.text(form?.action ?? "https://filejoker.net/login", {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      accept: "text/html,application/xhtml+xml",
      referer: "https://filejoker.net/login",
      ...(jar.header() ? { cookie: jar.header() as string } : {}),
    },
    body: new URLSearchParams(fields).toString(),
    timeoutMs: 20_000,
    signal: ctx.signal,
    throwOnError: false,
    redirect: "manual",
  });
  jar.absorb(login.headers);

  const filePage = await ctx.http.text(pageUrl, {
    headers: {
      accept: "text/html,application/xhtml+xml",
      ...(jar.header() ? { cookie: jar.header() as string } : {}),
    },
    timeoutMs: 20_000,
    signal: ctx.signal,
    throwOnError: false,
  });
  jar.absorb(filePage.headers);
  const direct = directDownloadLink(filePage.body);
  if (direct) return { url: direct };

  // Premium accounts skip the countdown, but some still want `download1` first and then
  // `download2`. Follow up to three of the page's own forms, each time asking for premium.
  let html = filePage.body;
  for (let step = 0; step < 3; step++) {
    const form = parseDownloadForm(html, pageUrl);
    if (!form) break;
    const op = step === 0 && form.fields.op === "download1" ? "download1" : "download2";
    html = await filejokerForm(pageUrl, form.action, { ...form.fields, op, method_premium: "1" }, jar.header(), ctx);
    const link = directDownloadLink(html);
    if (link) return { url: link };
  }
  return undefined;
}

async function scrapeResolve(
  url: string,
  ctx: HosterResolveContext,
  scraper?: (html: string) => { url: string; hls: boolean } | undefined,
): Promise<HosterResolved | undefined> {
  const html = await fetchHtml(url, ctx as ScrapeContext);
  const media = scraper?.(html) ?? bestMediaUrl(html);
  if (!media) return undefined;
  const title = pageTitle(html);
  return {
    url: media.url,
    ...(media.hls ? { hls: true } : {}),
    ...(title ? { filename: title } : {}),
  };
}

const hosterLogger = createLogger({ module: "hosters" });

async function viaDebrid(pageUrl: string, ctx: HosterResolveContext): Promise<HosterResolved | undefined> {
  const configured = configuredDebrids(ctx.config);
  if (!configured.length) return undefined;
  // Ask only about this host: a debrid that lists the host goes first, and when none of the
  // visitor's debrids lists it at all (FileJoker today) the attempt is skipped entirely —
  // TorBox/Offcloud web downloads can otherwise poll for a minute on a host they cannot open.
  const hoster = hosterIdForUrl(pageUrl);
  const preferred = hoster && hoster !== "generic" ? hosterUnlockers(hoster, configured) : [];
  if (hoster && hoster !== "generic" && hosterNeedsDebrid(hoster) && preferred.length === 0) return undefined;
  const resolved = await unrestrictWithDebrid(
    pageUrl,
    ctx.config,
    {
      http: ctx.http,
      logger: ctx.logger ?? hosterLogger,
      baseUrl: ctx.baseUrl ?? "https://qntm.sh",
      ...(ctx.signal ? { signal: ctx.signal } : {}),
    },
    preferred,
  );
  if (!resolved?.url) return undefined;
  return {
    url: resolved.url,
    ...(resolved.filename ? { filename: resolved.filename } : {}),
  };
}

/** Resolve a file-hoster page into a directly playable URL. */
export async function resolveHoster(pageUrl: string, ctx: HosterResolveContext): Promise<HosterResolved | undefined> {
  const hoster = hosterIdForUrl(pageUrl);
  if (!hoster) return undefined;
  // Unlocked links are bound to the account that unlocked them, so the cache is per account:
  // keyed by a hash of every credential that can take part, never shared between users.
  const account = shortHash(
    JSON.stringify([
      configuredDebrids(ctx.config).map((id) => [id, ctx.config.debrid[id]]),
      ctx.config.files?.hosters ?? {},
    ]),
    16,
  );
  const cacheId = cacheKey(["hoster", hoster, pageUrl, account]);
  const result = await resolveCache.getOrSet(cacheId, 20 * 60_000, async () => {
    let url: URL;
    try {
      url = new URL(pageUrl);
    } catch {
      return undefined;
    }
    try {
      switch (hoster) {
        case "gofile":
          return await gofileResolve(url, ctx);
        case "pixeldrain":
          return await pixeldrainResolve(url, ctx);
        case "bunkr":
          return await scrapeResolve(pageUrl, ctx, (html) => {
            const match = html.match(/https?:\/\/[^"'\\\s]+\/v\/[^"'\\\s]+\.mp4[^"'\\\s]*/i);
            if (match?.[0]) return { url: match[0], hls: false };
            return bestMediaUrl(html);
          });
        case "turbo":
        case "porndd":
        case "streamtape":
        case "doodstream":
        case "mixdrop":
        case "voe":
        case "generic":
          return await scrapeResolve(pageUrl, ctx);
        case "filejoker":
          // The account login (or reseller API key) is the only way FileJoker opens for most
          // visitors — no major debrid lists the host. Try it before any debrid so slow
          // web-download pollers cannot stall a working login.
          return (
            (await filejokerResolve(url, ctx).catch(() => undefined)) ??
            (await viaDebrid(pageUrl, ctx)) ??
            (await scrapeResolve(pageUrl, ctx).catch(() => undefined))
          );
        case "keep2share":
          return (
            (await keep2shareResolve(
              url,
              ctx,
              "https://keep2share.cc/api/v2",
              ctx.config.files?.hosters?.keep2share,
              "k2s",
            ).catch(() => undefined)) ??
            (await viaDebrid(pageUrl, ctx)) ??
            (await scrapeResolve(pageUrl, ctx).catch(() => undefined))
          );
        case "tezfiles":
          return (
            (await keep2shareResolve(
              url,
              ctx,
              "https://tezfiles.com/api/v2",
              ctx.config.files?.hosters?.tezfiles,
              "tezfiles",
            ).catch(() => undefined)) ??
            (await viaDebrid(pageUrl, ctx)) ??
            (await scrapeResolve(pageUrl, ctx).catch(() => undefined))
          );
        case "rapidgator":
        case "nitroflare":
        case "ddownload":
        case "1fichier":
        case "katfile":
        case "turbobit":
        case "mediafire":
          return await viaDebrid(pageUrl, ctx);
        default:
          return undefined;
      }
    } catch (error) {
      ctx.logger?.debug({ err: String(error), hoster }, "hoster resolve failed");
      return undefined;
    }
  });
  // Never cache a failure: a transient login timeout or debrid hiccup would otherwise poison
  // this link for the whole 20-minute cache window.
  if (!result) resolveCache.delete(cacheId);
  return result;
}

const LINK_RE =
  /(?:https?:)?\/\/(?:[a-z0-9-]+\.)*(?:filejoker\.(?:net|com)|k2s\.cc|keep2share\.cc|tezfiles\.com|gofile\.io|pixeldrain\.(?:com|net)|pixeldra\.in|bunkr\.(?:si|cr|sk|fi|ws|ru|media|site|red|black|ac|is|to|ph)|turbo\.(?:cr|sh)|porndd\.com|streamtape\.(?:com|net|to|xyz|cloud)|(?:dood|doodstream|ds2play)\.[a-z]+|(?:mixdrop|mdb)\.(?:co|to|ch|sx|bz|ce)|voe\.(?:sx|re|bz|st)|rapidgator\.net|rg\.to|nitroflare\.com|nitro\.download|ddownload\.com|ddl\.to|1fichier\.com|katfile\.(?:com|cloud)|turbobit\.(?:net|cc)|mediafire\.com)(?:\/[^"'\s<>\\]*)?/gi;

export interface HosterLink {
  url: string;
  hoster: HosterId;
}

/** Extract every file-hoster link from text/HTML, de-duplicated and clean. */
export function extractHosterLinks(text: string): HosterLink[] {
  const out: HosterLink[] = [];
  const seen = new Set<string>();
  for (const match of text.matchAll(LINK_RE)) {
    let value = match[0]
      .replace(/&amp;/g, "&")
      .replace(/\\\//g, "/")
      .replace(/[),.;]+$/, "");
    if (value.startsWith("//")) value = `https:${value}`;
    if (!/^https?:\/\//i.test(value)) continue;
    const clean = value.split(/["'<>\s]/)[0];
    if (!clean || seen.has(clean)) continue;
    const hoster = hosterIdForUrl(clean);
    if (!hoster) continue;
    seen.add(clean);
    out.push({ url: clean, hoster });
  }
  return out;
}

export function hosterFilename(url: string, fallback: string): string {
  try {
    const name = basenameOf(new URL(url).pathname);
    return name || fallback;
  } catch {
    return fallback;
  }
}
