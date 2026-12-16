import { VERSION } from "../../version.js";
import { assetUrl } from "../assets.js";
import { icon } from "./icons.js";

export const REPO_URL = "https://github.com/amiriteorg/quantum-stremio";

export function esc(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** JSON that is safe to embed inside a `<script type="application/json">` element. */
export function jsonForScript(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

/** `stremio://host/path/manifest.json` deep link for a manifest URL. */
export function stremioLink(manifestUrl: string): string {
  return `stremio://${manifestUrl.replace(/^https?:\/\//, "")}`;
}

export function relativeTime(timestamp: number, now = Date.now()): string {
  const seconds = Math.max(0, Math.round((now - timestamp) / 1000));
  if (seconds < 90) return "just now";
  const minutes = Math.round(seconds / 60);
  if (minutes < 90) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}

export type NavKey = "home" | "configure" | "files" | "app" | "none";

export const PAGE_CSP = [
  "default-src 'self'",
  "img-src 'self' data:",
  "style-src 'self'",
  "script-src 'self'",
  "connect-src 'self'",
  "font-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

function header(baseUrl: string, active: NavKey): string {
  const link = (href: string, label: string, key: NavKey) =>
    `<a href="${esc(href)}"${active === key ? ' aria-current="page"' : ""}>${esc(label)}</a>`;
  return `<header class="site-header">
  <div class="container">
    <a class="brand" href="${esc(baseUrl)}/" aria-label="Quantum home"><img src="${esc(assetUrl(baseUrl, "icon-64.webp"))}" alt="" width="30" height="30"/><span>Quantum</span></a>
    <nav class="nav" aria-label="Main">
      ${link(`${baseUrl}/`, "Overview", "home")}
      ${link(`${baseUrl}/app`, "Companion", "app")}
      ${link(`${baseUrl}/configure`, "Configure", "configure")}
      ${link(`${baseUrl}/files`, "File search", "files")}
      <a class="nav-ext" href="${REPO_URL}" rel="noreferrer">GitHub</a>
    </nav>
    <a class="btn small header-cta" href="${esc(stremioLink(`${baseUrl}/manifest.json`))}">${icon("download")}Install</a>
  </div>
</header>`;
}

function footer(baseUrl: string): string {
  return `<footer class="site-footer">
  <div class="container">
    <span>Quantum v${esc(VERSION)} · open source under the MIT license</span>
    <nav class="footnav" aria-label="Footer">
      <a href="${esc(baseUrl)}/app">Companion app</a>
      <a href="${esc(baseUrl)}/configure">Configure</a>
      <a href="${esc(baseUrl)}/files">File search</a>
      <a href="${esc(baseUrl)}/manifest.json">Manifest</a>
      <a href="${esc(baseUrl)}/status">Status</a>
      <a href="${REPO_URL}" rel="noreferrer">Source</a>
      <a href="${esc(baseUrl)}/privacy">Privacy</a>
      <a href="${REPO_URL}/issues" rel="noreferrer">Report an issue</a>
    </nav>
  </div>
</footer>`;
}

export interface ShellOptions {
  title: string;
  baseUrl: string;
  body: string;
  active?: NavKey;
  description?: string;
  /** Extra page scripts (asset names) loaded after site.js. */
  scripts?: string[];
  bodyClass?: string;
  /** Keep the page out of search engines. */
  noindex?: boolean;
}

const DEFAULT_DESCRIPTION =
  "Quantum — every source you already use, in one Stremio addon: torrents, Usenet, anime, public-domain film and file hosts, played through your own debrid accounts.";

export function shell(opts: ShellOptions): string {
  const { baseUrl } = opts;
  const description = opts.description ?? DEFAULT_DESCRIPTION;
  const png = `${baseUrl}/assets/icon-256.png`;
  const scripts = ["site.js", ...(opts.scripts ?? [])]
    .map((name) => `<script src="${esc(assetUrl(baseUrl, name))}" defer></script>`)
    .join("");
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"/>
<title>${esc(opts.title)}</title>
<meta name="description" content="${esc(description)}"/>
<meta name="theme-color" content="#0a0c10"/>
<meta name="color-scheme" content="dark"/>
${opts.noindex ? '<meta name="robots" content="noindex,nofollow"/>' : ""}
<link rel="icon" type="image/png" sizes="64x64" href="${esc(assetUrl(baseUrl, "icon-64.png"))}"/>
<link rel="apple-touch-icon" href="${esc(assetUrl(baseUrl, "icon-180.png"))}"/>
<link rel="stylesheet" href="${esc(assetUrl(baseUrl, "site.css"))}"/>
<link rel="search" type="application/opensearchdescription+xml" title="Quantum files" href="${esc(baseUrl)}/opensearch.xml"/>
<meta property="og:type" content="website"/>
<meta property="og:title" content="${esc(opts.title)}"/>
<meta property="og:description" content="${esc(description)}"/>
<meta property="og:image" content="${esc(png)}"/>
<meta name="twitter:card" content="summary"/>
${scripts}
</head>
<body${opts.bodyClass ? ` class="${esc(opts.bodyClass)}"` : ""}>
<a class="skip" href="#main">Skip to content</a>
${header(baseUrl, opts.active ?? "none")}
<main id="main"><div class="container">${opts.body}</div></main>
${footer(baseUrl)}
</body></html>`;
}
