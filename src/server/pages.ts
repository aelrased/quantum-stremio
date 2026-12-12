import { keyHint } from "../core/logger.js";
import { adultEnabled, fileCatalogsEnabled } from "../core/config.js";
import type { Config } from "../core/types.js";

function esc(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const STYLE = `
:root{color-scheme:dark;--bg:#0a0d16;--panel:#121726;--line:#232a3d;--text:#e8ecf6;--muted:#8b95ad;--accent:#7c5cff;--accent2:#22d3ee;}
*{box-sizing:border-box}
body{margin:0;background:radial-gradient(1200px 600px at 15% -10%,#1d1a3a 0%,transparent 60%),radial-gradient(900px 500px at 90% 0%,#0e2e3a 0%,transparent 55%),var(--bg);color:var(--text);font:15px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI",Inter,Roboto,sans-serif}
a{color:var(--accent2);text-decoration:none}
a:hover{text-decoration:underline}
.wrap{max-width:980px;margin:0 auto;padding:48px 22px 90px}
header{display:flex;align-items:center;gap:16px;margin-bottom:26px}
.logo{width:64px;height:64px;border-radius:18px;box-shadow:0 10px 40px rgba(124,92,255,.35)}
h1{margin:0;font-size:34px;letter-spacing:-.02em}
h2{font-size:19px;margin:34px 0 12px}
p{color:var(--muted);margin:8px 0}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(250px,1fr));gap:14px}
.card{background:linear-gradient(180deg,rgba(255,255,255,.035),rgba(255,255,255,.012));border:1px solid var(--line);border-radius:16px;padding:18px}
.card h3{margin:0 0 6px;font-size:15px}
.card p{margin:0;font-size:13.5px}
.pill{display:inline-block;padding:2px 9px;border-radius:999px;background:rgba(124,92,255,.16);border:1px solid rgba(124,92,255,.35);color:#c9bdff;font-size:12px;margin-right:6px;margin-top:6px}
.btn{display:inline-flex;align-items:center;gap:8px;background:linear-gradient(135deg,var(--accent),#5b8cff);color:#fff;border:0;border-radius:12px;padding:12px 18px;font-weight:650;font-size:14.5px;cursor:pointer;text-decoration:none}
.btn.secondary{background:transparent;border:1px solid var(--line);color:var(--text)}
.btn:hover{text-decoration:none;filter:brightness(1.08)}
.row{display:flex;gap:10px;flex-wrap:wrap;align-items:center}
form{margin-top:8px}
fieldset{border:1px solid var(--line);border-radius:16px;padding:16px 18px 20px;margin:0 0 16px;background:rgba(255,255,255,.02)}
legend{padding:0 8px;color:#cfd6e6;font-weight:650;font-size:14px}
label{display:block;font-size:13px;color:var(--muted);margin:10px 0 4px}
input,select,textarea{width:100%;background:#0b101c;border:1px solid var(--line);border-radius:10px;color:var(--text);padding:10px 12px;font:inherit;font-size:14px}
input[type=checkbox]{width:auto;margin-right:8px;vertical-align:middle}
textarea{min-height:78px;resize:vertical;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12.5px}
.two{display:grid;grid-template-columns:1fr 1fr;gap:14px}
.hint{font-size:12px;color:var(--muted);margin-top:4px}
.check{display:flex;align-items:center;gap:8px;margin:10px 0;color:var(--text);font-size:14px}
#out{display:none;margin-top:14px}
#manifest-url{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12.5px}
code{background:#0b101c;border:1px solid var(--line);border-radius:8px;padding:2px 6px;font-size:12.5px}
nav{display:flex;gap:4px;flex-wrap:wrap;margin:0 0 28px}
details.adv{margin:0 0 16px;border:1px solid var(--line);border-radius:16px;background:rgba(255,255,255,.02);padding:10px 16px}
details.adv>summary{cursor:pointer;color:#cfd6e6;font-weight:650;font-size:14px;padding:6px 0}
details.adv fieldset{border:0;padding:6px 0 10px;background:none}
.navlink{padding:7px 12px;border-radius:999px;color:var(--muted);font-size:13.5px;font-weight:550}
.navlink:hover{background:rgba(255,255,255,.04);color:var(--text);text-decoration:none}
.navlink.on{background:rgba(124,92,255,.14);color:#d5ccff;border:1px solid rgba(124,92,255,.3)}
.hero{padding:8px 0 4px}
.hero h1{font-size:clamp(30px,5vw,46px);line-height:1.05}
.hero .tagline{font-size:16.5px;max-width:640px}
.searchbar{display:flex;gap:10px;margin:22px 0 8px}
.searchbar input{flex:1;font-size:15px;padding:13px 15px;border-radius:13px;background:rgba(255,255,255,.035)}
.searchbar .btn{white-space:nowrap}
.results{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:14px;margin-top:20px}
.result{display:flex;flex-direction:column;overflow:hidden;padding:0;border-radius:16px;background:rgba(255,255,255,.03);border:1px solid var(--line);transition:transform .15s ease,border-color .15s ease}
.result:hover{transform:translateY(-2px);border-color:rgba(124,92,255,.45)}
.result .thumb{aspect-ratio:16/10;background:#0b101c center/cover no-repeat;display:flex;align-items:flex-end;justify-content:space-between;padding:8px}
.result .body{padding:12px 13px 14px;display:flex;flex-direction:column;gap:8px;flex:1}
.result .title{font-size:13.5px;font-weight:620;line-height:1.35;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
.result .meta{display:flex;gap:6px;flex-wrap:wrap;margin-top:auto}
.tag{font-size:11px;padding:2px 8px;border-radius:999px;background:rgba(255,255,255,.06);color:var(--muted);border:1px solid var(--line)}
.tag.hoster{background:rgba(34,211,238,.1);color:#a5f3fc;border-color:rgba(34,211,238,.3)}
.result .actions{display:flex;gap:8px}
.result .actions a{font-size:12px;padding:7px 10px;border-radius:9px;flex:1;text-align:center;background:rgba(124,92,255,.16);border:1px solid rgba(124,92,255,.3);color:#d5ccff;font-weight:600}
.result .actions a.alt{background:transparent;border-color:var(--line);color:var(--muted)}
.empty{margin:30px 0;color:var(--muted)}
.sectionhead{display:flex;align-items:baseline;justify-content:space-between;gap:12px;margin:30px 0 4px}
.sectionhead h2{margin:0}
@media(max-width:640px){.two{grid-template-columns:1fr}h1{font-size:27px}.searchbar{flex-direction:column}}
`;

function shell(title: string, body: string): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>${esc(title)}</title>
<meta name="theme-color" content="#0a0d16"/>
<style>${STYLE}</style></head>
<body><div class="wrap">${body}</div></body></html>`;
}

function nav(baseUrl: string, active: "home" | "configure" | "files"): string {
  const item = (href: string, label: string, key: string) =>
    `<a class="navlink${active === key ? " on" : ""}" href="${esc(href)}">${esc(label)}</a>`;
  return `<nav>${item(baseUrl, "Overview", "home")}${item(`${baseUrl}/configure`, "Configure", "configure")}${item(
    `${baseUrl}/files`,
    "File search",
    "files",
  )}<a class="navlink" href="${esc(baseUrl)}/manifest.json" target="_blank" rel="noreferrer">Manifest</a></nav>`;
}

export function landingPage(config: Config, baseUrl: string): string {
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
      <img class="logo" src="${baseUrl}/assets/icon.png" alt="Quantum"/>
      <div><h1>Quantum</h1><p class="tagline">One addon for every source you already use — torrents, Usenet, anime, public-domain film and your own feeds — streamed through the debrid accounts you already pay for.</p></div>
    </header>
    <div class="row">
      <a class="btn" href="stremio://${esc(baseUrl.replace(/^https?:\/\//, ""))}/manifest.json">Install in Stremio</a>
      <a class="btn secondary" href="${esc(configure)}">Configure</a>
      <a class="btn secondary" href="${esc(filesUrl)}">File search</a>
    </div>
    <div>${badges || '<span class="pill">No debrid account configured yet — add one in Configure</span>'}</div>
    <h2>One search, every service</h2>
    <div class="grid">
      <div class="card"><h3>All the indexers at once</h3><p>The Pirate Bay, Knaben, YTS, EZTV, Torrents-CSV, Nyaa, Internet Archive, plus any Newznab or Torznab indexer and Prowlarr — queried in parallel and ranked by relevance.</p></div>
      <div class="card"><h3>Torrents and Usenet</h3><p>NZBs are resolved through TorBox or Offcloud, so Usenet sits next to torrents in the same stream list.</p></div>
      <div class="card"><h3>Anime, properly</h3><p>AniList metadata, episode lists and seasonal catalogs, paired with Nyaa releases so new episodes show up as they air.</p></div>
      <div class="card"><h3>Your debrid accounts do the work</h3><p>Cache checks are batched across every provider you own. Cached releases are listed first; uncached ones are only materialised when you press play.</p></div>
      <div class="card"><h3>File hosts, when you set them up</h3><p>FileJoker, K2S, TezFiles, GoFile, Bunkr and Turbo.cr links from the feeds and sources you add. The catalogs stay out of your Stremio board unless you enable them.</p></div>
      <div class="card"><h3>Private by design</h3><p>No accounts. Configuration travels in the addon URL, play tokens are AES-256-GCM sealed, and the server stores nothing about what you watch.</p></div>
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
    <p class="hint">Tip: set <code>PUBLIC_URL</code> behind a reverse proxy so generated links point at the right host.</p>`,
  );
}

export function configurePage(config: Config, baseUrl: string): string {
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

  return shell(
    "Configure Quantum",
    `${nav(baseUrl, "configure")}
    <header>
      <img class="logo" src="${baseUrl}/assets/icon.png" alt="Quantum"/>
      <div><h1>Configure Quantum</h1><p>Everything is stored in the addon URL. Nothing is saved on the server.</p></div>
    </header>
    <p class="hint">${esc(hintText)}</p>
    <form id="form">
      <fieldset><legend>General</legend>
        <label for="name">Addon name</label>
        <input id="name" placeholder="Quantum" value="${esc(config.name ?? "")}"/>
        <label class="check"><input type="checkbox" id="useServerKeys" ${config.useServerKeys === false ? "" : "checked"}/>
          Use server-configured keys and indexers for anything left blank</label>
      </fieldset>

      <fieldset><legend>Debrid accounts</legend>
        <p class="hint">Leave blank to use the server key (if any) or skip that provider. Order matters: cached providers are tried first, then this order.</p>
        <div class="two">
          <div><label for="rd">Real-Debrid API token</label><input id="rd" type="password" autocomplete="off" placeholder="Real-Debrid"/></div>
          <div><label for="tb">TorBox API key</label><input id="tb" type="password" autocomplete="off" placeholder="TorBox"/></div>
          <div><label for="ad">AllDebrid API key</label><input id="ad" type="password" autocomplete="off" placeholder="AllDebrid"/></div>
          <div><label for="dl">Debrid-Link API key</label><input id="dl" type="password" autocomplete="off" placeholder="Debrid-Link"/></div>
          <div><label for="oc">Offcloud API key</label><input id="oc" type="password" autocomplete="off" placeholder="Offcloud"/></div>
        </div>
      </fieldset>

      <fieldset><legend>Catalogs</legend>
        <p class="hint">Quantum only advertises these in Stremio when you enable them. Ordinary movie, series, anime and public-domain catalogs are always included.</p>
        <label class="check"><input type="checkbox" id="adultCatalogs" ${adultEnabled(config) ? "checked" : ""}/>
          Show adult catalogs (opt-in)</label>
        <label class="check"><input type="checkbox" id="fileCatalogs" ${fileCatalogsEnabled(config) ? "checked" : ""}/>
          Show file-host catalogs (opt-in)</label>
      </fieldset>

      <fieldset><legend>Usenet (Newznab) &amp; Prowlarr</legend>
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

      <fieldset><legend>File search, RSS feeds &amp; file hosts</legend>
        <p class="hint">Search every file hosted on your linked forums and feeds, with FileJoker first. FileJoker/K2S/TezFiles unlock through Real-Debrid, TorBox, AllDebrid, Debrid-Link or Offcloud — premium hoster logins are optional.</p>
        <label for="smgCookie">Social Media Girls session cookie (needed for hidden links)</label>
        <input id="smgCookie" type="password" autocomplete="off" placeholder="xf_session=…" value="${esc(config.files?.smgCookie ?? "")}"/>
        <label for="rss">RSS feeds — one per line: <code>Name | URL | adult</code></label>
        <textarea id="rss" placeholder="My feed | https://example.com/rss | adult">${esc(feedValue)}</textarea>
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

      <fieldset><legend>Results &amp; playback</legend>
        <div class="two">
          <div><label for="maxResults">Max streams</label><input id="maxResults" type="number" min="1" max="200" value="${config.filters?.maxResults ?? 50}"/></div>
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

      <div class="row">
        <button class="btn" type="submit">Generate install link</button>
        <a class="btn secondary" href="${esc(baseUrl)}/configure">Reset</a>
      </div>
      <div id="out">
        <h2>Your addon</h2>
        <p id="manifest-url"></p>
        <div class="row">
          <a class="btn" id="install" href="#">Install in Stremio</a>
          <button class="btn secondary" type="button" id="copy">Copy manifest URL</button>
        </div>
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
  const keys={rd:"realdebrid",tb:"torbox",ad:"alldebrid",dl:"debridlink",oc:"offcloud"};
  for(const [id,provider] of Object.entries(keys)){const v=$(id).value.trim(); if(v)cfg.debrid[provider]=v;}
  const nzb=parseIndexers($("newznab").value); if(nzb.length)cfg.newznab=nzb;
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
  const hosters={};
  const fj=$("filejokerKey").value.trim(); if(fj)hosters.filejoker={apiKey:fj};
  const gf=$("gofileToken").value.trim(); if(gf)hosters.gofile={token:gf};
  const ku=$("k2sUser").value.trim(), kp=$("k2sPass").value.trim(); if(ku&&kp)hosters.keep2share={user:ku,password:kp};
  const tu=$("tezUser").value.trim(), tp=$("tezPass").value.trim(); if(tu&&tp)hosters.tezfiles={user:tu,password:tp};
  if(Object.keys(hosters).length)files.hosters=hosters;
  if(Object.keys(files).length)cfg.files=files;
  const f={maxResults:+$("maxResults").value,minSeeders:+$("minSeeders").value,minSizeMB:+$("minSizeMB").value,maxSizeGB:+$("maxSizeGB").value,excludeCam:$("excludeCam").checked,requireCached:$("requireCached").checked};
  const q=$("qualities").value.split(",").map(s=>s.trim()).filter(Boolean); if(q.length)f.qualities=q;
  Object.keys(f).forEach(k=>{if(f[k]===undefined||Number.isNaN(f[k]))delete f[k];});
  cfg.filters=f;
  const p={proxy:$("proxy").value,downloads:$("downloads").checked}; cfg.playback=p;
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
});
$("copy").addEventListener("click",async()=>{
  const url=$("install").dataset.url; if(!url)return;
  try{await navigator.clipboard.writeText(url);$("copy").textContent="Copied!";setTimeout(()=>$("copy").textContent="Copy manifest URL",1600);}catch{}
});
</script>`,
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
}

/** Minimal file-host search: the web counterpart of the quantum-files catalog. */
export function filesPage(
  baseUrl: string,
  query: string,
  results: FileResultView[],
  opts: { note?: string; hoster?: string; index?: { total: number; updatedAt: number } } = {},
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
  const chipHref = (id: string) =>
    `${baseUrl}/files?${new URLSearchParams({ ...(query ? { q: query } : {}), ...(id ? { h: id } : {}) }).toString()}`;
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
      <img class="logo" src="${baseUrl}/assets/icon.png" alt="Quantum"/>
      <div><h1>File search</h1><p class="tagline">Search FileJoker, K2S, TezFiles, GoFile, Bunkr and Turbo.cr links from your own feeds and indexed pages — resolved through the debrid account you already have.</p></div>
    </header>
    <form class="searchbar" method="get" action="${esc(baseUrl)}/files">
      <input name="q" value="${esc(query)}" placeholder="Title, release name or filename" autofocus/>
      <button class="btn" type="submit">Search</button>
    </form>
    <nav>${chips}</nav>
    <p class="hint">${esc(opts.note ?? indexed)}</p>
    ${results.length ? `<div class="results">${cards}</div>` : query ? `<p class="empty">No file links found for “${esc(query)}”. Try fewer words, or add feeds in Configure.</p>` : `<p class="empty">Search for a title to find file-host links.</p>`}
    <div class="sectionhead"><h2>Use it in Stremio</h2><a href="${esc(baseUrl)}/configure">Add keys</a></div>
    <p class="hint">The same search is available as the <code>Quantum · File search</code> catalog. Install: <a href="stremio://${esc(baseUrl.replace(/^https?:\/\//, ""))}/manifest.json">stremio://manifest</a></p>`,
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
