import { keyHint } from "../core/logger.js";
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
@media(max-width:640px){.two{grid-template-columns:1fr}h1{font-size:27px}}
`;

function shell(title: string, body: string): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>${esc(title)}</title>
<style>${STYLE}</style></head>
<body><div class="wrap">${body}</div></body></html>`;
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
  return shell(
    "Quantum · Stremio addon",
    `<header>
      <img class="logo" src="${baseUrl}/assets/icon.svg" alt="Quantum"/>
      <div><h1>Quantum</h1><p>Fast, smart search across torrents, Usenet and adult sites — with multi-debrid playback.</p></div>
    </header>
    <div class="row">
      <a class="btn" href="stremio://${esc(baseUrl.replace(/^https?:\/\//, ""))}/manifest.json">Install in Stremio</a>
      <a class="btn secondary" href="${esc(configure)}">Configure</a>
      <a class="btn secondary" href="${esc(manifest)}" target="_blank" rel="noreferrer">manifest.json</a>
    </div>
    <div>${badges || '<span class="pill">No server keys configured — use Configure</span>'}</div>
    <h2>What it does</h2>
    <div class="grid">
      <div class="card"><h3>Search everything</h3><p>TPB, Knaben, YTS, EZTV, Torrents-CSV, any Newznab indexer (nzb.life, NZBgeek…) and Prowlarr — fanned out in parallel and ranked by relevance.</p></div>
      <div class="card"><h3>Play instantly</h3><p>Cache checks first (TorBox, AllDebrid, Debrid-Link, Offcloud, Real-Debrid) so cached results rise to the top. Uncached torrents are added on demand.</p></div>
      <div class="card"><h3>Usenet</h3><p>NZB results resolve through TorBox or Offcloud, including direct download links.</p></div>
      <div class="card"><h3>Adult + fetish</h3><p>ThePornDB and StashDB metadata, plus direct site search (PornHub, XVideos, xHamster, Eporner, SpankBang) via yt-dlp when installed.</p></div>
      <div class="card"><h3>Fast by design</h3><p>Stream lists only do batched cache checks. Heavy debrid materialisation happens on the play URL, and bans/errors fall through to the next provider.</p></div>
      <div class="card"><h3>Private</h3><p>Your configuration is encoded into the addon URL; play tokens are encrypted (AES-256-GCM) and survive restarts.</p></div>
    </div>
    <h2>Use it</h2>
    <p>Install the default manifest: <a href="${esc(manifest)}">${esc(manifest)}</a></p>
    <p>Or open <a href="${esc(configure)}">Configure</a> to add your own debrid keys, indexers and filters, then install the generated link.</p>
    <p class="hint">Tip: set <code>PUBLIC_URL</code> when running behind a reverse proxy so generated links point at the right host.</p>`,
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

  return shell(
    "Configure Quantum",
    `<header>
      <img class="logo" src="${baseUrl}/assets/icon.svg" alt="Quantum"/>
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

      <fieldset><legend>Usenet (Newznab) &amp; Prowlarr</legend>
        <label for="newznab">Newznab indexers — one per line: <code>Name | URL | API key | categories</code></label>
        <textarea id="newznab" placeholder="nzb.life | https://nzb.life/api | YOUR_KEY | 2000,5000">${esc(nzbValue)}</textarea>
        <div class="two">
          <div><label for="prowlarrUrl">Prowlarr URL</label><input id="prowlarrUrl" placeholder="http://localhost:9696" value="${esc(config.prowlarr?.url ?? "")}"/></div>
          <div><label for="prowlarrKey">Prowlarr API key</label><input id="prowlarrKey" type="password" autocomplete="off" value=""/></div>
        </div>
      </fieldset>

      <fieldset><legend>Adult metadata &amp; sites</legend>
        <div class="two">
          <div><label for="tpdb">ThePornDB API key</label><input id="tpdb" type="password" autocomplete="off" value=""/></div>
          <div><label for="stashKey">StashDB API key</label><input id="stashKey" type="password" autocomplete="off" value=""/></div>
          <div><label for="stashUrl">StashDB GraphQL URL</label><input id="stashUrl" placeholder="https://stashdb.org/graphql" value="${esc(config.adult?.stashdb?.url ?? "")}"/></div>
        </div>
        <label class="check"><input type="checkbox" id="webAdult" ${config.adult?.web?.enabled === false ? "" : "checked"}/>
          Direct site search via yt-dlp (PornHub, XVideos, xHamster, Eporner, SpankBang)</label>
        <label class="check"><input type="checkbox" id="showInMain" ${config.adult?.showInMain ? "checked" : ""}/>
          Also include adult sources in ordinary movie searches</label>
      </fieldset>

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
  const tpdb=$("tpdb").value.trim(); if(tpdb)adult.tpdb=tpdb;
  const sk=$("stashKey").value.trim(); if(sk)adult.stashdb={...( $("stashUrl").value.trim()?{url:$("stashUrl").value.trim()}:{}),key:sk};
  if(!$("webAdult").checked)adult.web={enabled:false};
  if($("showInMain").checked)adult.showInMain=true;
  if(Object.keys(adult).length)cfg.adult=adult;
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
