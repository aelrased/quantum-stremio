import { keyHint } from "../core/logger.js";
import { adultEnabled, fileCatalogsEnabled, resolveTorrentSources } from "../core/config.js";
import type { Config } from "../core/types.js";
import { VERSION } from "../version.js";

function esc(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const STYLE = `
:root{
  color-scheme:dark;
  --bg:#08090c;
  --panel:rgba(255,255,255,.045);
  --line:rgba(255,255,255,.09);
  --line-strong:rgba(255,255,255,.17);
  --text:#eef1f5;
  --muted:#98a1ad;
  --chrome:#d8e0ea;
  --accent:#d3dfed;
  --ink:#0a0c10;
  --glow:rgba(170,198,225,.18);
}
*{box-sizing:border-box}
html{background:#05060a}
body{
  margin:0;min-height:100vh;color:var(--text);
  background:
    radial-gradient(900px 540px at 80% -10%,rgba(158,184,210,.17),transparent 62%),
    radial-gradient(720px 440px at 4% 4%,rgba(96,112,130,.13),transparent 60%),
    linear-gradient(180deg,#0b0d11 0%,#07080b 46%,#05060a 100%);
  background-attachment:fixed;
  font:15px/1.58 -apple-system,BlinkMacSystemFont,"Segoe UI",Inter,Roboto,sans-serif;
  -webkit-font-smoothing:antialiased;
}
body::before{
  content:"";position:fixed;inset:0;pointer-events:none;z-index:0;opacity:.028;
  background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='160' height='160'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.9' numOctaves='2'/%3E%3C/filter%3E%3Crect width='160' height='160' filter='url(%23n)' opacity='.5'/%3E%3C/svg%3E");
}
a{color:var(--accent);text-decoration:none}
a:hover{text-decoration:underline;text-decoration-color:rgba(255,255,255,.35)}
.wrap{max-width:1020px;margin:0 auto;padding:40px 24px 100px;position:relative;z-index:1}
header{display:flex;align-items:center;gap:20px;margin-bottom:26px}
.hero{padding:6px 0 2px;position:relative}
.hero::before{
  content:"";position:absolute;left:-60px;top:-70px;width:380px;height:260px;pointer-events:none;z-index:-1;
  background:radial-gradient(closest-side,rgba(176,204,232,.16),transparent 72%);filter:blur(6px);
}
.hero h1{font-size:clamp(34px,5vw,52px);line-height:1.02}
.hero .tagline{font-size:17px;max-width:660px}
.logo{
  width:88px;height:88px;flex:none;padding:8px;object-fit:contain;border-radius:26px;
  background:linear-gradient(160deg,rgba(255,255,255,.11),rgba(255,255,255,.02) 60%);
  border:1px solid var(--line-strong);
  box-shadow:0 26px 60px rgba(0,0,0,.52),inset 0 1px 0 rgba(255,255,255,.18);
  filter:drop-shadow(0 10px 26px rgba(0,0,0,.4));
}
h1{
  margin:0;font-size:34px;letter-spacing:-.028em;font-weight:700;color:#eef1f5;
}
@supports ((-webkit-background-clip:text) or (background-clip:text)){
  h1{
    background:linear-gradient(180deg,#ffffff 0%,#c9d3df 58%,#93a0af 100%);
    -webkit-background-clip:text;background-clip:text;color:transparent;
  }
}
h2{font-size:19px;margin:38px 0 12px;letter-spacing:-.01em;color:#e7ecf3}
p{color:var(--muted);margin:8px 0}
.glass,.card,fieldset,details.adv,.result,.panel{
  background:linear-gradient(165deg,rgba(255,255,255,.07) 0%,rgba(255,255,255,.022) 46%,rgba(255,255,255,.008) 100%);
  border:1px solid var(--line);
  border-radius:18px;
  box-shadow:0 26px 60px rgba(0,0,0,.38),inset 0 1px 0 rgba(255,255,255,.085);
  backdrop-filter:blur(16px) saturate(125%);
  -webkit-backdrop-filter:blur(16px) saturate(125%);
}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(250px,1fr));gap:14px}
.card{padding:18px 18px 19px;transition:transform .18s ease,border-color .18s ease,box-shadow .18s ease}
.card:hover{transform:translateY(-2px);border-color:var(--line-strong);box-shadow:0 34px 74px rgba(0,0,0,.46),inset 0 1px 0 rgba(255,255,255,.12)}
.card h3{margin:0 0 6px;font-size:15px;letter-spacing:-.01em}
.card p{margin:0;font-size:13.5px}
.pill{
  display:inline-block;padding:3px 10px;border-radius:999px;font-size:12px;margin-right:6px;margin-top:6px;
  color:#dfe7f1;background:linear-gradient(180deg,rgba(255,255,255,.09),rgba(255,255,255,.025));
  border:1px solid var(--line-strong);box-shadow:inset 0 1px 0 rgba(255,255,255,.14);
}
.btn{
  display:inline-flex;align-items:center;gap:8px;cursor:pointer;text-decoration:none;
  padding:12px 19px;border-radius:14px;font-weight:700;font-size:14.5px;
  color:var(--ink);border:1px solid rgba(255,255,255,.6);
  background:linear-gradient(180deg,#f3f6fa 0%,#c6d0dc 52%,#a2aebb 100%);
  box-shadow:0 14px 34px rgba(0,0,0,.45),inset 0 1px 0 #fff,inset 0 -2px 6px rgba(0,0,0,.16);
  text-shadow:0 1px 0 rgba(255,255,255,.55);
  transition:transform .15s ease,filter .15s ease;
}
.btn:hover{text-decoration:none;filter:brightness(1.05);transform:translateY(-1px)}
.btn.secondary{
  color:var(--text);text-shadow:none;border:1px solid var(--line-strong);
  background:linear-gradient(180deg,rgba(255,255,255,.075),rgba(255,255,255,.02));
  box-shadow:inset 0 1px 0 rgba(255,255,255,.11),0 10px 26px rgba(0,0,0,.32);
  backdrop-filter:blur(12px);
}
.row{display:flex;gap:10px;flex-wrap:wrap;align-items:center}
form{margin-top:8px}
fieldset{padding:16px 18px 20px;margin:0 0 16px}
legend{padding:0 8px;color:#dbe3ee;font-weight:650;font-size:14px}
label{display:block;font-size:13px;color:var(--muted);margin:10px 0 4px}
input,select,textarea{
  width:100%;background:rgba(6,8,11,.55);border:1px solid var(--line);border-radius:11px;
  color:var(--text);padding:10px 12px;font:inherit;font-size:14px;
  box-shadow:inset 0 1px 3px rgba(0,0,0,.45);transition:border-color .15s ease,box-shadow .15s ease;
}
input:focus,select:focus,textarea:focus{outline:none;border-color:rgba(198,216,236,.45);box-shadow:inset 0 1px 3px rgba(0,0,0,.45),0 0 0 3px rgba(170,198,225,.12)}
input[type=checkbox]{width:auto;margin-right:8px;vertical-align:middle;accent-color:#c6d2e0}
textarea{min-height:78px;resize:vertical;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12.5px}
.two{display:grid;grid-template-columns:1fr 1fr;gap:14px}
.hint{font-size:12px;color:var(--muted);margin-top:4px}
.check{display:flex;align-items:center;gap:8px;margin:10px 0;color:var(--text);font-size:14px}
#out{display:none;margin-top:14px}
#manifest-url{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12.5px}
code{background:rgba(255,255,255,.055);border:1px solid var(--line);border-radius:8px;padding:2px 6px;font-size:12.5px}
nav{
  display:flex;gap:5px;flex-wrap:wrap;margin:0 0 34px;padding:7px;border-radius:16px;
  border:1px solid var(--line);position:sticky;top:12px;z-index:30;
  background:linear-gradient(180deg,rgba(20,23,28,.72),rgba(10,12,16,.62));
  box-shadow:0 22px 54px rgba(0,0,0,.42),inset 0 1px 0 rgba(255,255,255,.1);
  backdrop-filter:blur(22px) saturate(140%);-webkit-backdrop-filter:blur(22px) saturate(140%);
}
details.adv{padding:10px 16px;margin:0 0 16px}
details.adv>summary{cursor:pointer;color:#dbe3ee;font-weight:650;font-size:14px;padding:6px 0}
details.adv fieldset{border:0;padding:6px 0 10px;background:none;box-shadow:none;backdrop-filter:none}
.navlink{padding:8px 13px;border-radius:12px;color:var(--muted);font-size:13.5px;font-weight:550;transition:background .15s ease,color .15s ease}
.navlink:hover{background:rgba(255,255,255,.05);color:var(--text);text-decoration:none}
.navlink.on{
  color:#f2f6fb;border:1px solid var(--line-strong);
  background:linear-gradient(180deg,rgba(255,255,255,.12),rgba(255,255,255,.035));
  box-shadow:inset 0 1px 0 rgba(255,255,255,.16),0 6px 18px rgba(0,0,0,.35);
}
.searchbar{display:flex;gap:10px;margin:22px 0 8px}
.searchbar input{flex:1;font-size:15px;padding:14px 16px;border-radius:14px;background:rgba(8,10,14,.5)}
.searchbar .btn{white-space:nowrap}
.results{display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:14px;margin-top:20px}
.result{display:flex;flex-direction:column;overflow:hidden;padding:0;transition:transform .15s ease,border-color .15s ease}
.result:hover{transform:translateY(-2px);border-color:var(--line-strong)}
.result .body{padding:14px 14px 15px;display:flex;flex-direction:column;gap:9px;flex:1}
.result .title{font-size:13.5px;font-weight:620;line-height:1.38;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
.result .meta{display:flex;gap:6px;flex-wrap:wrap;margin-top:auto}
.tag{
  font-size:11px;padding:3px 9px;border-radius:999px;color:#c3cbd6;
  background:rgba(255,255,255,.055);border:1px solid var(--line);box-shadow:inset 0 1px 0 rgba(255,255,255,.07);
}
.tag.hoster{color:#e4edf7;background:linear-gradient(180deg,rgba(190,212,236,.16),rgba(150,175,205,.07));border-color:rgba(198,218,240,.28)}
.result .actions{display:flex;gap:8px}
.result .actions a{
  font-size:12px;padding:8px 10px;border-radius:10px;flex:1;text-align:center;font-weight:650;color:#eef3f9;
  background:linear-gradient(180deg,rgba(255,255,255,.11),rgba(255,255,255,.03));
  border:1px solid var(--line-strong);box-shadow:inset 0 1px 0 rgba(255,255,255,.12);
}
.result .actions a.alt{background:transparent;border-color:var(--line);color:var(--muted);box-shadow:none}
.empty{margin:30px 0;color:var(--muted)}
.sectionhead{display:flex;align-items:baseline;justify-content:space-between;gap:12px;margin:32px 0 4px}
.sectionhead h2{margin:0}
.install{display:grid;grid-template-columns:minmax(0,1.15fr) minmax(0,.85fr);gap:20px;padding:22px;margin:20px 0 6px}
.install h2{margin:0 0 4px}
.install .actions{display:flex;gap:10px;flex-wrap:wrap;margin-top:14px}
.platforms{display:grid;gap:9px;align-content:start}
.platforms>div{display:flex;flex-direction:column;gap:1px;padding:10px 12px;border-radius:12px;background:rgba(255,255,255,.035);border:1px solid var(--line)}
.platforms strong{font-size:13px;color:#e8eef6}
.platforms span{font-size:12px;color:var(--muted)}
.toolbar{display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin-top:14px}
.toolbar .grow{flex:1;min-width:180px}
.toolbar select{width:auto;min-width:150px}
.form-actions{
  position:sticky;bottom:14px;z-index:15;display:flex;gap:10px;flex-wrap:wrap;align-items:center;
  padding:12px;margin:10px 0 0;border-radius:16px;border:1px solid var(--line);
  background:rgba(10,12,16,.74);backdrop-filter:blur(20px);box-shadow:0 20px 50px rgba(0,0,0,.45);
}
.form-actions .btn{flex:0 0 auto}
.skip{position:absolute;left:-999px;top:0;z-index:100;padding:10px 14px;border-radius:0 0 12px 0;background:#c6d2e0;color:#0a0c10;font-weight:700;text-decoration:none}
.skip:focus{left:0;top:0}
:focus-visible{outline:2px solid #cfe0f4;outline-offset:2px;border-radius:10px}
img{max-width:100%}
.card,.result{content-visibility:auto;contain-intrinsic-size:320px}
.jump{display:flex;gap:6px;flex-wrap:wrap;margin:-10px 0 18px}
.jump a{font-size:12.5px;padding:6px 10px;border-radius:999px;border:1px solid var(--line);color:var(--muted);background:rgba(255,255,255,.03)}
.jump a:hover{color:var(--text);border-color:var(--line-strong);text-decoration:none}
.site-footer{display:flex;gap:14px;justify-content:space-between;align-items:center;flex-wrap:wrap;margin-top:64px;padding-top:18px;border-top:1px solid var(--line);color:var(--muted);font-size:12.5px}
.footnav{display:flex;gap:14px;flex-wrap:wrap}
.footnav a{color:var(--muted)}
.footnav a:hover{color:var(--text)}
#out.glass{padding:16px;margin-top:14px}
@media(prefers-reduced-motion:reduce){*,*::before,*::after{animation:none!important;transition:none!important}}
@media(max-width:900px){.install{grid-template-columns:1fr}.two{grid-template-columns:1fr}header{flex-wrap:wrap}}
@media(max-width:640px){
  .wrap{padding:24px 16px calc(72px + env(safe-area-inset-bottom))}
  h1{font-size:32px}.hero h1{font-size:34px}
  .logo{width:68px;height:68px;border-radius:22px;padding:6px}
  nav{flex-wrap:nowrap;overflow-x:auto;scrollbar-width:none;top:8px;margin-bottom:24px}
  nav::-webkit-scrollbar{display:none}
  .navlink{white-space:nowrap}
  .row>.btn{flex:1 1 100%;justify-content:center}
  .searchbar{flex-direction:column}
  .searchbar .btn{width:100%}
  .results{grid-template-columns:1fr}
  .sectionhead{flex-direction:column;align-items:flex-start;gap:4px}
  .install{padding:18px}
  .form-actions{bottom:8px;padding:10px}
  .form-actions .btn{flex:1 1 100%;justify-content:center}
  input,select,textarea{font-size:16px}
}
@media(hover:none){.card:hover,.result:hover,.btn:hover{transform:none}}
@media(min-width:1200px){.wrap{max-width:1080px}}
`;

function footer(baseUrl: string): string {
  return `<footer class="site-footer">
    <span>Quantum ${VERSION}</span>
    <div class="footnav">
      <a href="${esc(baseUrl)}/">Overview</a>
      <a href="${esc(baseUrl)}/configure">Configure</a>
      <a href="${esc(baseUrl)}/files">File search</a>
      <a href="${esc(baseUrl)}/manifest.json">Manifest</a>
      <a href="https://github.com/wckdboy/quantum-stremio" rel="noreferrer">Source</a>
    </div>
  </footer>`;
}

function shell(title: string, body: string, baseUrl = ""): string {
  const icon = `${baseUrl}/assets/icon.png`;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"/>
<title>${esc(title)}</title>
<meta name="theme-color" content="#07080b"/>
<meta name="description" content="Quantum — every source you already use, in one Stremio addon: torrents, Usenet, anime, public-domain film and file-host search."/>
<link rel="icon" type="image/png" href="${icon}"/>
<link rel="apple-touch-icon" href="${icon}"/>
<link rel="preload" as="image" href="${baseUrl}/assets/icon.webp" type="image/webp"/>
<meta property="og:title" content="${esc(title)}"/>
<meta property="og:description" content="Quantum — every source you already use, in one Stremio addon."/>
<meta property="og:image" content="${icon}"/>
<meta name="twitter:card" content="summary"/>
<style>${STYLE}</style></head>
<body><a class="skip" href="#main">Skip to content</a><div class="wrap"><main id="main">${body}</main>${footer(baseUrl)}</div></body></html>`;
}

function nav(baseUrl: string, active: "home" | "configure" | "files"): string {
  const item = (href: string, label: string, key: string) =>
    `<a class="navlink${active === key ? " on" : ""}"${active === key ? ' aria-current="page"' : ""} href="${esc(href)}">${esc(label)}</a>`;
  return `<nav aria-label="Main">${item(baseUrl, "Overview", "home")}${item(`${baseUrl}/configure`, "Configure", "configure")}${item(
    `${baseUrl}/files`,
    "File search",
    "files",
  )}<a class="navlink" href="${esc(baseUrl)}/manifest.json" target="_blank" rel="noreferrer">Manifest</a></nav>`;
}

export function landingPage(config: Config, baseUrl: string, opts: { indexed?: number } = {}): string {
  const providers = Object.keys(config.debrid);
  const providerNames: Record<string, string> = {
    realdebrid: "Real-Debrid",
    torbox: "TorBox",
    alldebrid: "AllDebrid",
    debridlink: "Debrid-Link",
    offcloud: "Offcloud",
  };
  const badges = providers.map((p) => `<span class="pill">${esc(providerNames[p] ?? p)}</span>`).join("");
  const manifest = `${baseUrl}/manifest.json`;
  const configure = `${baseUrl}/configure`;
  const filesUrl = `${baseUrl}/files`;
  return shell(
    "Quantum · Stremio addon",
    `${nav(baseUrl, "home")}
    <header class="hero">
      <img class="logo" src="${baseUrl}/assets/icon.webp" alt="Quantum"/>
      <div><h1>Quantum</h1><p class="tagline">One addon for every source you already use — torrents, Usenet, anime, public-domain film and your own feeds — streamed through the debrid accounts you already pay for.</p></div>
    </header>
    <div class="row">
      <a class="btn" href="stremio://${esc(baseUrl.replace(/^https?:\/\//, ""))}/manifest.json">Install in Stremio</a>
      <a class="btn secondary" href="${esc(configure)}">Configure</a>
      <a class="btn secondary" href="${esc(filesUrl)}">File search</a>
    </div>
    <div>${badges || '<span class="pill">No debrid account configured yet — add one in Configure</span>'}<span class="pill">v${VERSION}</span><span class="pill">${opts.indexed ? `${opts.indexed.toLocaleString("en")} files indexed` : "Index warming up"}</span></div>
    <section class="glass install">
      <div>
        <h2 style="margin-top:0">Install in Stremio</h2>
        <p>One click opens Stremio and offers to install Quantum. The plain manifest works without keys; Configure bakes in your debrid accounts, indexers and filters.</p>
        <div class="actions">
          <a class="btn" href="stremio://${esc(baseUrl.replace(/^https?:\/\//, ""))}/manifest.json">Install in Stremio</a>
          <a class="btn secondary" href="${esc(manifest)}" download="quantum-manifest.json">Download manifest</a>
          <button class="btn secondary" type="button" id="copyManifest" data-url="${esc(manifest)}">Copy link</button>
        </div>
        <p class="hint">Install from URL: <code>${esc(manifest)}</code></p>
      </div>
      <div class="platforms">
        <div><strong>iPhone / iPad</strong><span>Tap Install, or Stremio → Addons → Install from URL.</span></div>
        <div><strong>Android / Android TV</strong><span>Tap Install, or paste the manifest URL under Addons.</span></div>
        <div><strong>Desktop</strong><span>Stremio → Addons → Community → paste the URL.</span></div>
        <div><strong>Configured addon</strong><span>Use Configure, then install the generated link.</span></div>
      </div>
    </section>
    <h2>One search, every service</h2>
    <div class="grid">
      <div class="card"><h3>All the indexers at once</h3><p>The Pirate Bay, Knaben, YTS, EZTV, Torrents-CSV, Nyaa, Internet Archive, plus any Newznab or Torznab indexer and Prowlarr — queried in parallel and ranked by relevance.</p></div>
      <div class="card"><h3>Torrents and Usenet</h3><p>NZBs are resolved through TorBox or Offcloud, so Usenet sits next to torrents in the same stream list.</p></div>
      <div class="card"><h3>Anime, properly</h3><p>AniList metadata, episode lists and seasonal catalogs, paired with Nyaa releases so new episodes show up as they air.</p></div>
      <div class="card"><h3>Your debrid accounts do the work</h3><p>Cache checks are batched across every provider you own. Cached releases are listed first; uncached ones are only materialised when you press play.</p></div>
      <div class="card"><h3>File hosts, when you set them up</h3><p>FileJoker, K2S, TezFiles, GoFile, Bunkr and Turbo.cr links from the feeds and sources you add. The catalogs stay out of your Stremio board unless you enable them.</p></div>
      <div class="card"><h3>Private by design</h3><p>No accounts. Configuration travels in the addon URL, play tokens are AES-256-GCM sealed, and the server stores nothing about what you watch.</p></div>
    </div>
    <h2>How it works</h2>
    <div class="grid">
      <div class="card"><h3>1 · Configure</h3><p>Add your debrid accounts, indexers and filters. Everything is encoded into one addon URL; nothing is stored per user.</p></div>
      <div class="card"><h3>2 · Install</h3><p>Tap Install in Stremio, or paste the manifest URL into the addon dialog on mobile, TV or desktop.</p></div>
      <div class="card"><h3>3 · Play</h3><p>Open any movie or episode. Cached releases appear first, with quality, size, seeders and provider badges.</p></div>
    </div>
    <h2>Safe by default</h2>
    <p>Quantum is built to give you fewer, better results rather than a wall of noise:</p>
    <div class="grid">
      <div class="card"><h3>Only playable results</h3><p>Anything without a usable info hash, NZB or HTTP link is dropped before ranking. Dead entries never make it to Stremio.</p></div>
      <div class="card"><h3>Duplicates merged</h3><p>The same release from five trackers becomes one stream with the best seeders and cache status, labelled with every source that had it.</p></div>
      <div class="card"><h3>Junk filtered out</h3><p>CAM/TS rips are excluded, samples and absurd sizes are dropped, and a minimum seeder count is enforced by default.</p></div>
      <div class="card"><h3>Adult is opt-in</h3><p>Adult and file-host catalogs are not advertised unless you enable them, and adult sources never run for ordinary movie or series searches unless you ask.</p></div>
    </div>
    <h2>Use it</h2>
    <p>Install the default manifest: <a href="${esc(manifest)}">${esc(manifest)}</a></p>
    <p>Open <a href="${esc(configure)}">Configure</a> for your own debrid keys, indexers and filters, or try the <a href="${esc(filesUrl)}">file-host search</a>.</p>
    <p class="hint">Tip: set <code>PUBLIC_URL</code> behind a reverse proxy so generated links point at the right host.</p>
    <script>
      const copyManifest = document.getElementById("copyManifest");
      copyManifest?.addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(copyManifest.dataset.url);
          const label = copyManifest.textContent;
          copyManifest.textContent = "Copied!";
          setTimeout(() => { copyManifest.textContent = label; }, 1600);
        } catch {}
      });
    </script>`,
    baseUrl,
  );
}

export function configurePage(
  config: Config,
  baseUrl: string,
  opts: { indexed?: number; updatedAt?: number } = {},
): string {
  const hints: string[] = [];
  if (config.debrid.realdebrid) hints.push("Real-Debrid key is configured on the server");
  if (config.debrid.torbox) hints.push("TorBox key is configured on the server");
  if (config.debrid.alldebrid) hints.push("AllDebrid key is configured on the server");
  if (config.debrid.debridlink) hints.push("Debrid-Link key is configured on the server");
  if (config.debrid.offcloud) hints.push("Offcloud key is configured on the server");
  if (config.adult?.tpdb) hints.push("ThePornDB key is configured on the server");
  const hintText = hints.length ? hints.join(" · ") : "No server-side keys detected.";
  const nzbValue = (config.newznab ?? [])
    .map((i) => `${i.name} | ${i.url} | ${keyHint(i.key) ?? ""} | ${(i.categories ?? []).join(",")}`)
    .join("\n");
  const feedValue = (config.files?.feeds ?? [])
    .map((feed) => `${feed.name} | ${feed.url} | ${feed.adult ? "adult" : "general"}`)
    .join("\n");
  const indexValue = (config.files?.index?.pages ?? [])
    .map((page) => `${page.name} | ${page.url}${page.pages && page.pages > 1 ? ` | ${page.pages}` : ""}`)
    .join("\n");
  const indexStatus = opts.indexed
    ? `${opts.indexed.toLocaleString("en")} file links indexed${opts.updatedAt ? ` · updated ${relativeTime(opts.updatedAt)}` : ""}`
    : "No file links indexed yet — add index sources below, then refresh or wait for the background crawler.";
  const dorkValue = (config.files?.index?.dorks ?? []).join("\n");
  const searchValue = config.files?.index?.search ?? "";
  const torznabValue = (config.torznab ?? [])
    .map((i) => `${i.name} | ${i.url} | ${keyHint(i.key) ?? ""} | ${(i.categories ?? []).join(",")}`)
    .join("\n");
  const orderValue = (config.debridOrder ?? []).join(",");
  const torrent = resolveTorrentSources(config);

  return shell(
    "Configure Quantum",
    `${nav(baseUrl, "configure")}
    <header>
      <img class="logo" src="${baseUrl}/assets/icon.webp" alt="Quantum"/>
      <div><h1>Configure Quantum</h1><p>Everything is stored in the addon URL. Nothing is saved on the server.</p></div>
    </header>
    <p class="hint">${esc(hintText)}</p>
    <div class="row"><span class="pill">${esc(indexStatus)}</span></div>
    <div class="jump">
      <a href="#general">General</a><a href="#debrid">Debrid</a><a href="#sources">Sources</a>
      <a href="#catalogs">Catalogs</a><a href="#usenet">Usenet</a><a href="#index">File index</a><a href="#results">Results</a>
    </div>
    <form id="form">
      <fieldset id="general"><legend>General</legend>
        <label for="name">Addon name</label>
        <input id="name" placeholder="Quantum" value="${esc(config.name ?? "")}"/>
        <label class="check"><input type="checkbox" id="useServerKeys" ${config.useServerKeys === false ? "" : "checked"}/>
          Use server-configured keys and indexers for anything left blank</label>
      </fieldset>

      <fieldset id="debrid"><legend>Debrid accounts</legend>
        <p class="hint">Leave blank to use the server key (if any) or skip that provider. Order matters: cached providers are tried first, then this order.</p>
        <div class="two">
          <div><label for="rd">Real-Debrid API token</label><input id="rd" type="password" autocomplete="off" placeholder="Real-Debrid"/></div>
          <div><label for="tb">TorBox API key</label><input id="tb" type="password" autocomplete="off" placeholder="TorBox"/></div>
          <div><label for="ad">AllDebrid API key</label><input id="ad" type="password" autocomplete="off" placeholder="AllDebrid"/></div>
          <div><label for="dl">Debrid-Link API key</label><input id="dl" type="password" autocomplete="off" placeholder="Debrid-Link"/></div>
          <div><label for="oc">Offcloud API key</label><input id="oc" type="password" autocomplete="off" placeholder="Offcloud"/></div>
        </div>
      </fieldset>

      <fieldset id="sources"><legend>Sources &amp; metadata</legend>
        <div class="two">
          <div><label for="debridOrder">Debrid priority (cached first)</label>
            <input id="debridOrder" placeholder="realdebrid,torbox,alldebrid,debridlink,offcloud" value="${esc(orderValue)}"/></div>
          <div><label for="torznab">Torznab indexers — one per line: <code>Name | URL | key | categories</code></label>
            <textarea id="torznab" placeholder="jackett | https://host/api/v2.0/indexers/all/results/torznab | KEY | 2000,5000">${esc(torznabValue)}</textarea></div>
        </div>
        <label>Torrent sources</label>
        <div class="two">
          <label class="check"><input type="checkbox" id="srcApibay" ${torrent.apibay ? "checked" : ""}/> The Pirate Bay</label>
          <label class="check"><input type="checkbox" id="srcKnaben" ${torrent.knaben ? "checked" : ""}/> Knaben</label>
          <label class="check"><input type="checkbox" id="srcYts" ${torrent.yts ? "checked" : ""}/> YTS</label>
          <label class="check"><input type="checkbox" id="srcEztv" ${torrent.eztv ? "checked" : ""}/> EZTV</label>
          <label class="check"><input type="checkbox" id="srcCsv" ${torrent.torrentscsv ? "checked" : ""}/> Torrents-CSV</label>
          <label class="check"><input type="checkbox" id="srcNyaa" ${torrent.nyaa ? "checked" : ""}/> Nyaa</label>
          <label class="check"><input type="checkbox" id="srcArchive" ${torrent.archive ? "checked" : ""}/> Internet Archive</label>
        </div>
        <label class="check"><input type="checkbox" id="animeEnabled" ${config.anime?.enabled === false ? "" : "checked"}/> Anime catalogs and AniList metadata</label>
        <label class="check"><input type="checkbox" id="subtitlesEnabled" ${config.subtitles === false ? "" : "checked"}/> OpenSubtitles v3 subtitles</label>
      </fieldset>

      <fieldset id="catalogs"><legend>Catalogs</legend>
        <p class="hint">Quantum only advertises these in Stremio when you enable them. Ordinary movie, series, anime and public-domain catalogs are always included.</p>
        <label class="check"><input type="checkbox" id="adultCatalogs" ${adultEnabled(config) ? "checked" : ""}/>
          Show adult catalogs (opt-in)</label>
        <label class="check"><input type="checkbox" id="fileCatalogs" ${fileCatalogsEnabled(config) ? "checked" : ""}/>
          Show file-host catalogs (opt-in)</label>
      </fieldset>

      <fieldset id="usenet"><legend>Usenet (Newznab) &amp; Prowlarr</legend>
        <label for="newznab">Newznab indexers — one per line: <code>Name | URL | API key | categories</code></label>
        <textarea id="newznab" placeholder="nzb.life | https://nzb.life/api | YOUR_KEY | 2000,5000">${esc(nzbValue)}</textarea>
        <div class="two">
          <div><label for="prowlarrUrl">Prowlarr URL</label><input id="prowlarrUrl" placeholder="http://localhost:9696" value="${esc(config.prowlarr?.url ?? "")}"/></div>
          <div><label for="prowlarrKey">Prowlarr API key</label><input id="prowlarrKey" type="password" autocomplete="off" value=""/></div>
        </div>
      </fieldset>

      <details class="adv">
        <summary>Optional sources — adult metadata and file hosts</summary>
        <p class="hint">These are off by default. Configure them only if you want those catalogs and searches.</p>
        <fieldset><legend>Adult metadata &amp; sites</legend>
        <div class="two">
          <div><label for="tpdb">ThePornDB API key</label><input id="tpdb" type="password" autocomplete="off" value=""/></div>
          <div><label for="stashKey">StashDB API key</label><input id="stashKey" type="password" autocomplete="off" value=""/></div>
          <div><label for="stashUrl">StashDB GraphQL URL</label><input id="stashUrl" placeholder="https://stashdb.org/graphql" value="${esc(config.adult?.stashdb?.url ?? "")}"/></div>
        </div>
        <label class="check"><input type="checkbox" id="webAdult" ${config.adult?.web?.enabled === true ? "checked" : ""}/>
          Direct site search via yt-dlp (opt-in)</label>
        <label class="check"><input type="checkbox" id="showInMain" ${config.adult?.showInMain ? "checked" : ""}/>
          Also include adult sources in ordinary movie searches</label>
      </fieldset>

      <fieldset id="index"><legend>File search, RSS feeds &amp; file hosts</legend>
        <p class="hint">Search every file hosted on your linked forums and feeds, with FileJoker first. FileJoker/K2S/TezFiles unlock through Real-Debrid, TorBox, AllDebrid, Debrid-Link or Offcloud — premium hoster logins are optional.</p>
        <label for="smgCookie">Social Media Girls session cookie (needed for hidden links)</label>
        <input id="smgCookie" type="password" autocomplete="off" placeholder="xf_session=…" value="${esc(config.files?.smgCookie ?? "")}"/>
        <label for="rss">RSS feeds — one per line: <code>Name | URL | adult</code></label>
        <textarea id="rss" placeholder="My feed | https://example.com/rss | adult">${esc(feedValue)}</textarea>
        <label for="indexPages">FileJoker index sources — one per line: <code>Name | URL | pages</code></label>
        <textarea id="indexPages" placeholder="DDL board | https://example.com/latest?page={page} | 5">${esc(indexValue)}</textarea>
        <div class="two">
          <div><label for="indexRefresh">Refresh the index every (hours, 0 = manual)</label>
            <input id="indexRefresh" type="number" min="0" max="168" value="${config.files?.index?.refreshHours ?? 6}"/></div>
        </div>
        <label for="dorks">Dork queries — one per line (search engines, not pages)</label>
        <textarea id="dorks" placeholder="site:filejoker.net 1080p">${esc(dorkValue)}</textarea>
        <div class="two">
          <div><label for="indexSearch">Dork backend</label>
            <select id="indexSearch">
              <option value="" ${searchValue ? "" : "selected"}>auto (Google CSE → Searx → Brave)</option>
              <option value="google" ${searchValue === "google" ? "selected" : ""}>Google Custom Search (API key)</option>
              <option value="searx" ${searchValue === "searx" ? "selected" : ""}>SearxNG (SEARX_URL)</option>
              <option value="brave" ${searchValue === "brave" ? "selected" : ""}>Brave Search (keyless, best-effort)</option>
              <option value="brave_api" ${searchValue === "brave_api" ? "selected" : ""}>Brave Search API (key)</option>
            </select></div>
          <div><label for="indexDorkResults">Results per dork</label>
            <input id="indexDorkResults" type="number" min="1" max="50" value="${config.files?.index?.maxResultsPerDork ?? 10}"/></div>
        </div>
        <div class="row"><button class="btn secondary" type="button" id="fillDorks">Insert starter dorks</button></div>
        <p class="hint">Dorks ask a search engine for pages it already indexed; FileJoker itself is never crawled. Use <code>{page}</code> in a URL to crawl numbered pages, and pages with a <code>rel=next</code> link are followed automatically. Immediate refresh needs the server's <code>FILE_INDEX_TOKEN</code>.</p>
        <div class="two">
          <div><label for="filejokerKey">FileJoker API key</label><input id="filejokerKey" type="password" autocomplete="off" value=""/></div>
          <div><label for="gofileToken">GoFile token (optional)</label><input id="gofileToken" type="password" autocomplete="off" value=""/></div>
          <div><label for="k2sUser">K2S / Keep2Share user</label><input id="k2sUser" autocomplete="off" value="${esc(config.files?.hosters?.keep2share?.user ?? "")}"/></div>
          <div><label for="k2sPass">K2S password</label><input id="k2sPass" type="password" autocomplete="off" value=""/></div>
          <div><label for="tezUser">TezFiles user</label><input id="tezUser" autocomplete="off" value="${esc(config.files?.hosters?.tezfiles?.user ?? "")}"/></div>
          <div><label for="tezPass">TezFiles password</label><input id="tezPass" type="password" autocomplete="off" value=""/></div>
        </div>
        <label class="check"><input type="checkbox" id="pornddEnabled" ${config.files?.porndd === false ? "" : "checked"}/> PornDD search and newest files</label>
        <label class="check"><input type="checkbox" id="smgEnabled" ${config.files?.smg === false ? "" : "checked"}/> Social Media Girls forum search (FileJoker, K2S, TezFiles)</label>
      </fieldset>
      </details>

      <fieldset id="results"><legend>Results &amp; playback</legend>
        <div class="two">
          <div><label for="maxResults">Max streams</label><input id="maxResults" type="number" min="1" max="200" value="${config.filters?.maxResults ?? 50}"/></div>
          <div><label for="maxPerSource">Max candidates per source</label><input id="maxPerSource" type="number" min="1" max="200" value="${config.filters?.maxPerSource ?? 40}"/></div>
          <div><label for="cacheTimeout">Cache-check budget (ms)</label><input id="cacheTimeout" type="number" min="500" max="30000" step="250" value="${config.filters?.cacheCheckTimeoutMs ?? 3000}"/></div>
          <div><label for="minSeeders">Minimum seeders</label><input id="minSeeders" type="number" min="0" value="${config.filters?.minSeeders ?? 1}"/></div>
          <div><label for="minSizeMB">Minimum size (MB)</label><input id="minSizeMB" type="number" min="0" value="${config.filters?.minSizeMB ?? 40}"/></div>
          <div><label for="maxSizeGB">Maximum size (GB)</label><input id="maxSizeGB" type="number" min="1" value="${config.filters?.maxSizeGB ?? 200}"/></div>
          <div><label for="qualities">Preferred qualities (best first)</label>
            <input id="qualities" placeholder="2160p,1080p,720p,480p" value="${esc((config.filters?.qualities ?? ["2160p", "1080p", "720p", "480p"]).join(","))}"/></div>
          <div><label for="proxy">Proxying</label>
            <select id="proxy">
              <option value="auto" ${config.playback?.proxy === "always" || config.playback?.proxy === "never" ? "" : "selected"}>auto — proxy web, redirect debrid</option>
              <option value="always" ${config.playback?.proxy === "always" ? "selected" : ""}>always — proxy everything</option>
              <option value="never" ${config.playback?.proxy === "never" ? "selected" : ""}>never — redirect everything</option>
            </select></div>
        </div>
        <label class="check"><input type="checkbox" id="excludeCam" ${config.filters?.excludeCam === false ? "" : "checked"}/> Exclude CAM / TS rips</label>
        <label class="check"><input type="checkbox" id="requireCached" ${config.filters?.requireCached ? "checked" : ""}/> Only show results cached by a debrid service</label>
        <label class="check"><input type="checkbox" id="downloads" ${config.playback?.downloads === false ? "" : "checked"}/> Add a download stream for each result</label>
      </fieldset>

      <div class="form-actions">
        <button class="btn" type="submit">Generate install link</button>
        <a class="btn secondary" href="${esc(baseUrl)}/configure">Reset</a>
      </div>
      <div id="out" class="glass">
        <h2>Your addon is ready</h2>
        <p id="manifest-url"></p>
        <div class="row">
          <a class="btn" id="install" href="#">Install in Stremio</a>
          <a class="btn secondary" id="download" href="#" download="quantum-manifest.json">Download manifest</a>
          <button class="btn secondary" type="button" id="copy">Copy manifest URL</button>
        </div>
        <p class="hint">On iPhone/iPad use Install, or open Stremio → Addons → Install from URL. The same link works on desktop and Android.</p>
      </div>
    </form>

<script>
const $=(id)=>document.getElementById(id);
const b64url=(str)=>btoa(unescape(encodeURIComponent(str))).replace(/\\+/g,"-").replace(/\\//g,"_").replace(/=+$/,"");
function lines(v){return v.split(/\\r?\\n/).map(s=>s.trim()).filter(Boolean);}
function parseIndexers(v){
  return lines(v).map(line=>{
    const [name,url,key,cats]=line.split("|").map(s=>(s||"").trim());
    if(!url||!key)return null;
    const categories=(cats||"").split(/[,\\s]+/).map(Number).filter(Boolean);
    return {name:name||new URL(url).hostname,url,key,...(categories.length?{categories}:{})};
  }).filter(Boolean);
}
function build(){
  const cfg={v:1,debrid:{},torrent:{},filters:{},playback:{}};
  const name=$("name").value.trim(); if(name)cfg.name=name;
  cfg.useServerKeys=$("useServerKeys").checked;
  const order=$("debridOrder").value.split(",").map(s=>s.trim().toLowerCase()).filter(Boolean);
  if(order.length)cfg.debridOrder=order;
  const keys={rd:"realdebrid",tb:"torbox",ad:"alldebrid",dl:"debridlink",oc:"offcloud"};
  for(const [id,provider] of Object.entries(keys)){const v=$(id).value.trim(); if(v)cfg.debrid[provider]=v;}
  const nzb=parseIndexers($("newznab").value); if(nzb.length)cfg.newznab=nzb;
  const tz=parseIndexers($("torznab").value); if(tz.length)cfg.torznab=tz;
  const pu=$("prowlarrUrl").value.trim(), pk=$("prowlarrKey").value.trim();
  if(pu&&pk)cfg.prowlarr={url:pu,key:pk};
  const adult={};
  adult.enabled=$("adultCatalogs").checked;
  const tpdb=$("tpdb").value.trim(); if(tpdb)adult.tpdb=tpdb;
  const sk=$("stashKey").value.trim(); if(sk)adult.stashdb={...( $("stashUrl").value.trim()?{url:$("stashUrl").value.trim()}:{}),key:sk};
  adult.web={enabled:$("webAdult").checked};
  if($("showInMain").checked)adult.showInMain=true;
  if(Object.keys(adult).length)cfg.adult=adult;
  const files={};
  files.catalogs=$("fileCatalogs").checked;
  const smg=$("smgCookie").value.trim(); if(smg)files.smgCookie=smg;
  if(!$("pornddEnabled").checked)files.porndd=false;
  if(!$("smgEnabled").checked)files.smg=false;
  const feeds=lines($("rss").value).map(line=>{
    const [name,url,kind]=line.split("|").map(s=>(s||"").trim());
    if(!url)return null;
    return {name:name||new URL(url).hostname,url,...(/adult|nsfw|18/i.test(kind||"")?{adult:true}:{})};
  }).filter(Boolean);
  if(feeds.length)files.feeds=feeds;
  const idxPages=lines($("indexPages").value).map(line=>{
    const [name,url,pages]=line.split("|").map(s=>(s||"").trim());
    if(!url)return null;
    const n=Math.round(+pages);
    return {name:name||"Source",url,...(Number.isFinite(n)&&n>1?{pages:Math.min(50,n)}:{})};
  }).filter(Boolean);
  const hrs=Math.round(+$("indexRefresh").value);
  const idxCfg={...(idxPages.length?{pages:idxPages}:{}),...((Number.isFinite(hrs)&&hrs>=0)?{refreshHours:hrs}:{})};
  const dorks=lines($("dorks").value).slice(0,40); if(dorks.length)idxCfg.dorks=dorks;
  const searchSel=$("indexSearch").value; if(searchSel)idxCfg.search=searchSel;
  const perDork=Math.round(+$("indexDorkResults").value);
  if(Number.isFinite(perDork)&&perDork>0)idxCfg.maxResultsPerDork=Math.min(50,perDork);
  if(Object.keys(idxCfg).length)files.index=idxCfg;
  const hosters={};
  const fj=$("filejokerKey").value.trim(); if(fj)hosters.filejoker={apiKey:fj};
  const gf=$("gofileToken").value.trim(); if(gf)hosters.gofile={token:gf};
  const ku=$("k2sUser").value.trim(), kp=$("k2sPass").value.trim(); if(ku&&kp)hosters.keep2share={user:ku,password:kp};
  const tu=$("tezUser").value.trim(), tp=$("tezPass").value.trim(); if(tu&&tp)hosters.tezfiles={user:tu,password:tp};
  if(Object.keys(hosters).length)files.hosters=hosters;
  if(Object.keys(files).length)cfg.files=files;
  const f={maxResults:+$("maxResults").value,maxPerSource:+$("maxPerSource").value,cacheCheckTimeoutMs:+$("cacheTimeout").value,minSeeders:+$("minSeeders").value,minSizeMB:+$("minSizeMB").value,maxSizeGB:+$("maxSizeGB").value,excludeCam:$("excludeCam").checked,requireCached:$("requireCached").checked};
  const q=$("qualities").value.split(",").map(s=>s.trim()).filter(Boolean); if(q.length)f.qualities=q;
  Object.keys(f).forEach(k=>{if(f[k]===undefined||Number.isNaN(f[k]))delete f[k];});
  cfg.filters=f;
  const p={proxy:$("proxy").value,downloads:$("downloads").checked}; cfg.playback=p;
  cfg.torrent={apibay:$("srcApibay").checked,knaben:$("srcKnaben").checked,yts:$("srcYts").checked,eztv:$("srcEztv").checked,torrentscsv:$("srcCsv").checked,nyaa:$("srcNyaa").checked,archive:$("srcArchive").checked};
  cfg.anime={enabled:$("animeEnabled").checked};
  cfg.subtitles=$("subtitlesEnabled").checked;
  return cfg;
}
$("form").addEventListener("submit",(e)=>{
  e.preventDefault();
  const encoded=b64url(JSON.stringify(build()));
  const base=window.location.origin;
  const url=base+"/"+encoded+"/manifest.json";
  $("out").style.display="block";
  const link=$("manifest-url");
  link.innerHTML="";
  const a=document.createElement("a"); a.href=url; a.textContent=url; a.target="_blank"; link.appendChild(a);
  $("install").href="stremio://"+url.replace(/^https?:\\/\\//,"");
  $("install").dataset.url=url;
  $("download").href=url;
  $("download").download="quantum-manifest.json";
});
$("copy").addEventListener("click",async()=>{
  const url=$("install").dataset.url; if(!url)return;
  try{await navigator.clipboard.writeText(url);$("copy").textContent="Copied!";setTimeout(()=>$("copy").textContent="Copy manifest URL",1600);}catch{}
});
$("fillDorks").addEventListener("click",()=>{
  $("dorks").value=[
    "site:filejoker.net 1080p",
    "\\"filejoker\\" 1080p",
    "\\"filejoker\\" 2160p",
    "\\"filejoker\\" 720p",
    "\\"filejoker\\" mkv",
    "\\"filejoker\\" mp4",
    "\\"filejoker\\" x265",
    "\\"filejoker\\" HEVC",
    "\\"filejoker exclusive\\"",
    "\\"filejoker\\" JAV",
    "\\"filejoker\\" S01",
    "\\"filejoker.net\\" 1080p"
  ].join("\\n");
});
</script>`,
    baseUrl,
  );
}

export interface FileResultView {
  title: string;
  hoster: string;
  hosterLabel: string;
  source: string;
  pageUrl?: string;
  playUrl?: string;
  poster?: string;
  description?: string;
  size?: string;
  quality?: string;
}

/** Minimal file-host search: the web counterpart of the quantum-files catalog. */
export function filesPage(
  baseUrl: string,
  query: string,
  results: FileResultView[],
  opts: {
    note?: string;
    hoster?: string;
    sort?: "relevance" | "newest";
    index?: { total: number; updatedAt: number };
  } = {},
): string {
  const hosts: Array<{ id: string; label: string }> = [
    { id: "", label: "All hosts" },
    { id: "filejoker", label: "FileJoker" },
    { id: "keep2share", label: "K2S" },
    { id: "tezfiles", label: "TezFiles" },
    { id: "gofile", label: "GoFile" },
    { id: "bunkr", label: "Bunkr" },
    { id: "turbo", label: "Turbo.cr" },
    { id: "porndd", label: "PornDD" },
  ];
  const sort = opts.sort === "newest" ? "newest" : "relevance";
  const chipHref = (id: string) =>
    `${baseUrl}/files?${new URLSearchParams({
      ...(query ? { q: query } : {}),
      ...(id ? { h: id } : {}),
      ...(sort === "newest" ? { sort } : {}),
    }).toString()}`;
  const chips = hosts
    .map(
      (host) =>
        `<a class="navlink${(opts.hoster ?? "") === host.id ? " on" : ""}" href="${esc(chipHref(host.id))}">${esc(host.label)}</a>`,
    )
    .join("");
  const cards = results
    .map(
      (result) => `
        <div class="body">
          <div class="title">${esc(result.title)}</div>
          <div class="meta">
            <span class="tag hoster">${esc(result.hosterLabel)}</span>
            ${result.quality ? `<span class="tag">${esc(result.quality)}</span>` : ""}
            ${result.source ? `<span class="tag">${esc(result.source)}</span>` : ""}
            ${result.size ? `<span class="tag">${esc(result.size)}</span>` : ""}
          </div>
          <div class="actions">
            ${result.playUrl ? `<a href="${esc(result.playUrl)}">Open file</a>` : ""}
            ${result.pageUrl ? `<a class="alt" href="${esc(result.pageUrl)}" target="_blank" rel="noreferrer">Page</a>` : ""}
          </div>
        </div>`,
    )
    .join("");

  const indexed = opts.index && opts.index.total > 0
    ? `${opts.index.total.toLocaleString("en")} links indexed${opts.index.updatedAt ? ` · updated ${relativeTime(opts.index.updatedAt)}` : ""}`
    : "No links indexed yet — add RSS feeds or index pages in Configure, then refresh the index.";

  return shell(
    query ? `${query} · Quantum files` : "Quantum · File search",
    `${nav(baseUrl, "files")}
    <header class="hero">
      <img class="logo" src="${baseUrl}/assets/icon.webp" alt="Quantum"/>
      <div><h1>File search</h1><p class="tagline">Search FileJoker, K2S, TezFiles, GoFile, Bunkr and Turbo.cr links from your own feeds and indexed pages — resolved through the debrid account you already have.</p></div>
    </header>
    <div class="row" style="margin:16px 0 2px">
      <a class="btn" href="stremio://${esc(baseUrl.replace(/^https?:\/\//, ""))}/manifest.json">Install in Stremio</a>
      <a class="btn secondary" href="${esc(baseUrl)}/manifest.json" download="quantum-manifest.json">Download manifest</a>
      <a class="btn secondary" href="${esc(baseUrl)}/configure">Configure</a>
    </div>
    <form class="searchbar" method="get" action="${esc(baseUrl)}/files">
      <input name="q" value="${esc(query)}" placeholder="Title, release name or filename" aria-label="Search file links" autofocus/>
      ${opts.hoster ? `<input type="hidden" name="h" value="${esc(opts.hoster)}"/>` : ""}
      ${sort === "newest" ? `<input type="hidden" name="sort" value="newest"/>` : ""}
      <button class="btn" type="submit">Search</button>
    </form>
    <nav>${chips}</nav>
    <div class="toolbar">
      <span class="hint grow">${esc(opts.note ?? indexed)}</span>
      <form method="get" action="${esc(baseUrl)}/files">
        ${query ? `<input type="hidden" name="q" value="${esc(query)}"/>` : ""}
        ${opts.hoster ? `<input type="hidden" name="h" value="${esc(opts.hoster)}"/>` : ""}
        <label class="hint" for="sort">Sort</label>
        <select id="sort" name="sort" onchange="this.form.submit()">
          <option value="relevance" ${sort === "relevance" ? "selected" : ""}>Relevance</option>
          <option value="newest" ${sort === "newest" ? "selected" : ""}>Newest</option>
        </select>
        <noscript><button class="btn secondary" type="submit">Apply</button></noscript>
      </form>
    </div>
    ${results.length ? `<div class="results">${cards}</div>` : query ? `<p class="empty">No file links found for “${esc(query)}”. Try fewer words, or add feeds in Configure.</p>` : `<p class="empty">Search for a title to find file-host links.</p>`}
    <div class="sectionhead"><h2>Use it in Stremio</h2><a href="${esc(baseUrl)}/configure">Add keys</a></div>
    <p class="hint">The same search is available as the <code>Quantum · File search</code> catalog. Install: <a href="stremio://${esc(baseUrl.replace(/^https?:\/\//, ""))}/manifest.json">stremio://manifest</a></p>`,
    baseUrl,
  );
}

function relativeTime(timestamp: number): string {
  const seconds = Math.max(0, Math.round((Date.now() - timestamp) / 1000));
  if (seconds < 90) return "just now";
  const minutes = Math.round(seconds / 60);
  if (minutes < 90) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  return `${days}d ago`;
}
