import { VERSION } from "../version.js";
import { assetUrl } from "./assets.js";
import { icon } from "./ui/icons.js";
import { esc, jsonForScript } from "./ui/layout.js";

/**
 * Strict CSP for the companion PWA: no inline scripts or styles. Media may come from debrid CDNs
 * after a `/p/<token>` redirect; everything else stays same-origin. The service worker is scoped
 * to /app (see `Service-Worker-Allowed` on /app/sw.js).
 */
export const APP_CSP = [
  "default-src 'self'",
  "img-src 'self' data: blob:",
  "media-src 'self' https: blob:",
  "style-src 'self'",
  "script-src 'self'",
  "worker-src 'self'",
  "connect-src 'self'",
  "font-src 'self'",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

export function companionPage(opts: { baseUrl: string; version?: string } = { baseUrl: "" }): string {
  const version = opts.version ?? VERSION;
  const asset = (name: string) => assetUrl("", name);
  const data = {
    baseUrl: opts.baseUrl || "",
    version,
    hlsUrl: asset("hls.min.js"),
  };
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"/>
<title>Quantum · Companion</title>
<meta name="description" content="Search torrents, Usenet, tube sites and the file index, play through your own debrid accounts, and keep your watchlist on this device."/>
<meta name="theme-color" content="#0a0c10"/>
<meta name="color-scheme" content="dark"/>
<meta name="referrer" content="no-referrer"/>
<meta name="robots" content="noindex,nofollow"/>
<meta name="mobile-web-app-capable" content="yes"/>
<meta name="apple-mobile-web-app-capable" content="yes"/>
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent"/>
<meta name="apple-mobile-web-app-title" content="Quantum"/>
<link rel="manifest" href="/app/manifest.webmanifest"/>
<link rel="icon" type="image/png" sizes="64x64" href="${esc(asset("icon-64.png"))}"/>
<link rel="icon" type="image/webp" sizes="64x64" href="${esc(asset("icon-64.webp"))}"/>
<link rel="apple-touch-icon" href="${esc(asset("icon-180.png"))}"/>
<link rel="stylesheet" href="${esc(asset("app.css"))}"/>
<script src="${esc(asset("app.js"))}" defer></script>
</head>
<body class="app-body">
<a class="skip" href="#view">Skip to content</a>
<div class="app" id="app">
  <header class="app-header">
    <button class="app-brand" type="button" data-nav="home" aria-label="Quantum home">
      <img src="${esc(asset("icon-64.webp"))}" alt="" width="30" height="30"/>
      <span>Quantum<em>Companion</em></span>
    </button>
    <div class="app-header-actions">
      <button class="connection-pill" type="button" data-nav="settings" id="connectionChip" title="Connection and addon profile">
        <span class="dot" id="connectionDot" aria-hidden="true"></span><span id="connectionText">Connecting…</span>
      </button>
      <button class="icon-btn" type="button" id="installBtn" data-install hidden title="Install app" aria-label="Install app">${icon("download")}</button>
    </div>
  </header>
  <main id="view" class="app-view" tabindex="-1">
    <section class="app-loading" aria-label="Loading Quantum">
      <div class="skeleton skeleton-hero"></div>
      <div class="skeleton-row"><div class="skeleton skeleton-card"></div><div class="skeleton skeleton-card"></div><div class="skeleton skeleton-card"></div><div class="skeleton skeleton-card"></div></div>
      <div class="skeleton skeleton-line"></div>
      <div class="skeleton skeleton-line short"></div>
    </section>
  </main>
  <nav class="app-tabs" aria-label="Main sections">
    <button type="button" class="app-tab" data-nav="home" aria-current="page">${icon("sparkles")}<span>Home</span></button>
    <button type="button" class="app-tab" data-nav="search">${icon("search")}<span>Search</span></button>
    <button type="button" class="app-tab" data-nav="files">${icon("folder")}<span>Files</span></button>
    <button type="button" class="app-tab" data-nav="library">${icon("film")}<span>Library</span></button>
    <button type="button" class="app-tab" data-nav="settings">${icon("settings")}<span>Settings</span></button>
  </nav>
  <div id="modalRoot"></div>
  <div id="playerRoot"></div>
  <div id="toast" class="toast" role="status" aria-live="polite"></div>
  <div id="offlineBar" class="offline-bar" role="status" hidden>You are offline — live search needs a connection.</div>
</div>
<noscript><div class="noscript"><strong>Quantum Companion needs JavaScript.</strong><p>You can still use the classic <a href="/files">file search</a> or <a href="/configure">configure your addon</a>.</p></div></noscript>
<script type="application/json" id="appdata">${jsonForScript(data)}</script>
</body></html>`;
}

export function companionManifest(): string {
  const asset = (name: string) => assetUrl("", name);
  const icons = [
    { src: asset("icon-192.png"), sizes: "192x192", type: "image/png", purpose: "any" },
    { src: asset("icon-512.png"), sizes: "512x512", type: "image/png", purpose: "any" },
    { src: asset("icon-512.png"), sizes: "512x512", type: "image/png", purpose: "maskable" },
  ];
  return JSON.stringify({
    id: "/app",
    name: "Quantum",
    short_name: "Quantum",
    description: "Search torrents, Usenet, tube sites and the file index, and play through your own debrid accounts.",
    start_url: "/app",
    scope: "/app",
    display: "standalone",
    display_override: ["standalone", "minimal-ui"],
    orientation: "any",
    background_color: "#07080b",
    theme_color: "#0a0c10",
    categories: ["entertainment", "video"],
    icons,
    shortcuts: [
      {
        name: "Search",
        short_name: "Search",
        url: "/app?tab=search",
        icons: [{ src: asset("icon-192.png"), sizes: "192x192" }],
      },
      {
        name: "File index",
        short_name: "Files",
        url: "/app?tab=files",
        icons: [{ src: asset("icon-192.png"), sizes: "192x192" }],
      },
      {
        name: "Library",
        short_name: "Library",
        url: "/app?tab=library",
        icons: [{ src: asset("icon-192.png"), sizes: "192x192" }],
      },
    ],
  });
}

export function companionServiceWorker(assetHashes: string): string {
  return `/* Quantum Companion service worker — generated by the server. */
const VERSION = ${JSON.stringify(`${VERSION}-${assetHashes}`)};
const CACHE = "quantum-app-" + VERSION;
const SHELL = [
  "/app",
  "/assets/app.css",
  "/assets/app.js",
  "/assets/icon-64.png",
  "/assets/icon-64.webp",
  "/assets/icon-192.png",
  "/assets/icon-512.png",
  "/assets/adult-cover.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await Promise.allSettled(SHELL.map((url) => cache.add(new Request(url, { cache: "reload" }))));
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter((name) => name.startsWith("quantum-app-") && name !== CACHE).map((name) => caches.delete(name)));
    await self.clients.claim();
  })());
});

function offlinePage() {
  return new Response(
    '<!doctype html><html lang="en"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/><title>Quantum · Offline</title><link rel="stylesheet" href="/assets/app.css"/></head><body class="app-body"><div class="app"><main class="app-view"><section class="empty-state"><h1>Quantum is offline</h1><p>Live search needs a connection. Reopen the app when you are online.</p><p><a class="btn secondary" href="/app">Open Quantum</a></p></section></main></div></body></html>',
    { status: 503, headers: { "content-type": "text/html; charset=utf-8" } },
  );
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  const path = url.pathname;
  if (
    path.startsWith("/api/") ||
    path.startsWith("/p/") ||
    path.startsWith("/d/") ||
    path.startsWith("/c/") ||
    path.startsWith("/x/") ||
    path.startsWith("/l/") ||
    path.startsWith("/img/") ||
    path.startsWith("/files/") ||
    path === "/health" ||
    path === "/app/sw.js"
  ) {
    return;
  }
  if (request.mode === "navigate" && (path === "/app" || path.startsWith("/app/"))) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE);
      try {
        const response = await fetch(request);
        if (response && response.ok) await cache.put(new Request("/app"), response.clone());
        return response;
      } catch {
        const cached = await cache.match(new Request("/app"));
        return cached || offlinePage();
      }
    })());
    return;
  }
  if (path.startsWith("/assets/") || path === "/app/manifest.webmanifest") {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE);
      const cached = await cache.match(path);
      if (cached) return cached;
      try {
        const response = await fetch(request);
        if (response && response.ok) await cache.put(path, response.clone());
        return response;
      } catch {
        const fallback = await cache.match(path);
        return fallback || Response.error();
      }
    })());
  }
});
`;
}
