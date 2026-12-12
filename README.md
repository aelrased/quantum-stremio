# Quantum

**The everything Stremio addon.** Quantum searches torrents, Usenet, anime, public-domain film and your own file feeds in parallel, checks which results are already cached on your debrid accounts, and plays them through a stable, encrypted link.

- **Torrents:** The Pirate Bay (apibay), Knaben, YTS, EZTV, Torrents-CSV, Nyaa
- **Anime:** AniList metadata, episode lists, seasonal and trending catalogs
- **Public domain:** Internet Archive feature films, streamed directly
- **Usenet:** any Newznab indexer (nzb.life, NZBgeek, …), generic Torznab and Prowlarr
- **Debrid:** Real-Debrid, TorBox, AllDebrid, Debrid-Link, Offcloud
- **File hosts:** FileJoker, K2S/Keep2Share, TezFiles, GoFile, Bunkr, Turbo.cr — searchable through a local index of the feeds and pages you add
- **Adult sources (opt-in):** ThePornDB, StashDB and direct site search; catalogues are only advertised when enabled
- **Playback:** cached results first, on-demand resolution for the rest, encrypted play tokens that survive restarts, and a built-in proxy for HLS/web sources
- **Subtitles:** OpenSubtitles v3 proxied as a native Stremio subtitles resource (can be disabled)
- **Install:** one-tap `stremio://` install plus a downloadable manifest, with the same link working on iPhone, iPad, Android, TV and desktop

## Quick start

```bash
npm install
npm run dev          # http://localhost:7010
```

Open <http://localhost:7010/configure>, fill in your keys, generate the install link, and add it to Stremio. The landing page has **Install in Stremio**, **Download manifest** and **Copy link**; the plain <http://localhost:7010/manifest.json> works with no configuration and falls back to P2P torrents.

There is also a browser file search at <http://localhost:7010/files> (JSON: `/api/files?q=…&h=filejoker`). It merges the local FileJoker index with live sources, shows quality tags and supports `sort=newest`. FileJoker has no public search, so Quantum keeps a local index built from your feeds and listing pages — see [File hosts & file search](#file-hosts--file-search).

Requires **Node.js 20.6+**. `yt-dlp` is optional; install it (`pipx install yt-dlp`) to enable direct adult-site search.

## Configuration

Everything is stored in the addon URL, so the server keeps no per-user state. The manifest path is a base64url-encoded JSON config:

```
http://localhost:7010/<encoded-config>/manifest.json
```

Server-side defaults can be set with environment variables. A user config fills in anything it leaves blank unless `useServerKeys` is `false`.

> **Keep the manifest URL private.** It embeds your debrid and indexer keys (base64, not encrypted), so anyone holding the link can use them.

### Environment variables

| Variable | Purpose |
| --- | --- |
| `PORT` / `HOST` | Listen address (default `0.0.0.0:7010`) |
| `PUBLIC_URL` | Public URL used in generated links (behind a proxy) |
| `RD_KEY` | Real-Debrid API token |
| `TB_KEY` | TorBox API key |
| `AD_KEY` | AllDebrid API key |
| `DL_KEY` | Debrid-Link API key |
| `OC_KEY` | Offcloud API key |
| `NZB_INDEXERS` | JSON array of `{ "name", "url", "key", "categories"? }` |
| `TORZNAB_INDEXERS` | JSON array for Jackett/Torznab endpoints (same shape) |
| `PROWLARR_URL` / `PROWLARR_KEY` | Prowlarr server |
| `RSS_FEEDS` | JSON array of `{ "name", "url", "adult"? }` file feeds |
| `FILE_INDEX_FILE` | Path to the persistent hoster index (default `.quantum-file-index.json`) |
| `FILE_INDEX_ENABLED` | `false` disables the local index and its refresh timer |
| `FILE_INDEX_REFRESH_HOURS` | Background refresh interval (default `6`, `0` disables the timer) |
| `FILE_INDEX_PAGES` | JSON array of `{ "name", "url", "pages"? }` listing pages to crawl (`{page}` placeholder supported) |
| `FILE_INDEX_DORKS` | JSON array or newline list of search queries used to discover hoster links |
| `FILE_INDEX_SEARCH` | Dork backend: `google`, `searx` or `brave` (auto-detected when unset) |
| `FILE_INDEX_DORK_RESULTS` | Results read per dork (default `10`) |
| `FILE_INDEX_THREAD_BUDGET` | Forum threads followed per refresh (default `180`, max `2000`) |
| `FILE_INDEX_PRESETS` | Built-in sources: `scnlog`, `rlsbb`, `akiba`, or `all` |
| `GOOGLE_CSE_KEY` / `GOOGLE_CSE_CX` | Google Custom Search credentials for the google backend |
| `SEARX_URL` | SearxNG base URL for the searx backend |
| `BRAVE_SEARCH_KEY` | Brave Search API key for the `brave_api` backend |
| `FILE_INDEX_TOKEN` | Enables `POST /api/files/refresh` when the `x-index-token` header matches |
| `SMG_COOKIE` | `forums.socialmediagirls.com` session cookie (hidden file links) |
| `FILEJOKER_API_KEY` | FileJoker API key (`api.filejoker.net`) |
| `K2S_USER` / `K2S_PASS` | Keep2Share premium login |
| `TEZFILES_USER` / `TEZFILES_PASS` | TezFiles premium login |
| `GOFILE_TOKEN` | Optional GoFile account token |
| `TPDB_KEY` | ThePornDB API key |
| `STASHDB_KEY` / `STASHDB_URL` | StashDB API key and GraphQL endpoint |
| `SECRET` | Token encryption secret (optional; otherwise `.quantum-secret` is generated) |
| `SECRET_FILE` | Path to the generated secret file (default `.quantum-secret`) |
| `YTDLP_PATH` / `YTDLP_COOKIES` / `YTDLP_ARGS` | Optional `yt-dlp` binary, cookie file and extra arguments |
| `LOG_LEVEL` | `debug`, `info`, `warn`, `error` (default `info`) |

See [`.env.example`](.env.example).

### Configurator

The Configure page handles: addon name, server-key fallback, debrid tokens and priority order, Newznab/Torznab/Prowlarr, torrent sources, anime, subtitles, catalog opt-ins, result filters (stream count, per-source cap, seeders, sizes, qualities, cache budget), playback (proxy mode and download streams), and the file index (pages, dorks, backend, refresh interval). It generates one link with **Install in Stremio**, **Download manifest** and **Copy** actions.

### Subtitles

When enabled (the default), the addon exposes a native Stremio subtitles resource proxied from OpenSubtitles v3. Disable it with `subtitles: false` in the config or the Configure checkbox if you use your own subtitle addon.

### Debrid notes

- Cache checks are batched at stream-listing time, then the play endpoint materialises an uncached torrent.
- Provider order is cached-first, then `realdebrid → torbox → alldebrid → debridlink → offcloud` by default. The first provider that succeeds wins; failures fall through.
- Real-Debrid's instant-availability endpoint was retired in late 2024, so RD links are resolved on demand.
- Usenet (NZB) results require **TorBox** or **Offcloud**.
- Debrid links redirect straight to the CDN by default. Web/HLS links are proxied automatically.

### Adult

Adult catalogues are opt-in: they are only advertised in the manifest when `adult.enabled` is true, a ThePornDB/StashDB key is present, or you enable them in Configure. `Quantum · Adult` searches ThePornDB/StashDB when keys are present, and falls back to adult torrents plus direct site search. `Quantum · Adult new` lists recent scenes. Web scenes are resolved with `yt-dlp` on playback and proxied with the right `Referer`.

### File hosts & file search

FileJoker's `robots.txt` is `Disallow: /`, so Quantum never crawls FileJoker itself. The index is built from third-party forums/feeds and search indexes (dorks); only add sources whose terms allow crawling.

`Quantum · File search` and `Quantum · New files` surface file-hoster links instead of torrents. They are opt-in catalogs (enable them in Configure or set `files.catalogs: true`). Sources:

- **Local index** — the main path. FileJoker has no public search API, so Quantum crawls the RSS feeds and listing pages you configure, extracts FileJoker/K2S/TezFiles/GoFile/Bunkr/Turbo.cr links, and stores them in `.quantum-file-index.json` (or `FILE_INDEX_FILE`). Feed items that only link to an article are followed once (bounded), listing pages follow `rel=next`, and `{page}` templates crawl numbered pages. Searches match indexed titles and filenames instantly, with no network round-trip.
- **PornDD** — keyless search and RSS, resolved straight to MP4.
- **Social Media Girls** — RSS/forum search; add `SMG_COOKIE` to reveal hidden links.
- **RSS feeds** — any feed you add in Configure or `RSS_FEEDS`.

Build the index once:

```bash
npm run index:files
npm run index:files -- --dorks --presets   # starter dorks + built-in feeds
```

Dorks find FileJoker pages through a search engine instead of crawling the host (its `robots.txt` disallows crawling). Backends, in auto order:

- **google** — official Custom Search JSON API (`GOOGLE_CSE_KEY`, `GOOGLE_CSE_CX`).
- **searx** — any SearxNG instance with JSON output (`SEARX_URL`); `SEARX_ENGINES` restricts it to reliable engines such as `searchrockit,luxxle`.
- **brave_api** — Brave's official Search API (`BRAVE_SEARCH_KEY`), if you want a keyed backend instead of HTML search.
- **brave** — keyless Brave Search HTML, best-effort and rate-limited.

Set `FILE_INDEX_DORKS` (JSON array, one per line, or `auto` for the starter list) and `FILE_INDEX_SEARCH` to automate it, or paste dorks in Configure. `FILE_INDEX_PRESETS` accepts `scnlog`, `rlsbb`, `akiba`, `akiba-posts`, `akiba-jav`, `akiba-jav-pages`, `akiba-idol`, `akiba-idol-dvd`, `akiba-idol-clips`, or `all`. Nothing is enabled by default.

Keyless Brave requests are frequently rate-limited (HTTP 429) when sent from a server; the Google CSE backend is the reliable path, and the free tier is 100 queries/day.

You can also add sources in <http://localhost:7010/configure> under **File search, RSS feeds & file hosts**: one `Name | URL | pages` line per listing page, plus dorks, backend and refresh interval. The server refreshes it in the background (`FILE_INDEX_REFRESH_HOURS`, default 6 hours) and exposes:

- `GET /api/files/status` — entry count, last update and configured sources.
- `POST /api/files/refresh` — with `x-index-token: $FILE_INDEX_TOKEN`, crawl now.

Links are recognised for **FileJoker, K2S, TezFiles, GoFile, Bunkr, Turbo.cr**, streamable hosts (StreamTape, DoodStream, MixDrop, VOE) and direct MP4/M3U8. FileJoker results are ranked first. Keyless hosts resolve automatically. FileJoker, Keep2Share and TezFiles are unlocked by any configured debrid service (Real-Debrid, TorBox, AllDebrid, Debrid-Link, Offcloud); a premium hoster API key/login also works.

The browser tool is at `/files`, with a host filter and a JSON API at `/api/files`.

### Anime & public domain

AniList supplies metadata, episode lists and the trending/season/film catalogs; Nyaa supplies torrents. The `Quantum · Public domain` catalog uses Internet Archive's feature-film collection and streams the best MP4/MKV directly.

## Endpoints

| Path | Description |
| --- | --- |
| `/manifest.json` | Default manifest (server env config) |
| `/:config/manifest.json` | Manifest for an encoded config |
| `/:config/catalog/:type/:id.json` | Search catalog |
| `/:config/meta/:type/:id.json` | Metadata |
| `/:config/stream/:type/:id.json` | Streams |
| `/p/:token` | Play (resolve + redirect/proxy) |
| `/d/:token` | Download |
| `/x/:token` | Proxy (HLS-aware) |
| `/img/:token` | Poster/image proxy (sealed source URL) |
| `/l/:token` | Resolve a file-hoster link and redirect |
| `/files?q=…&h=filejoker` | Browser file search |
| `/api/files?q=…` | JSON file search |
| `/api/files/status` | Local index status |
| `/api/files/refresh` | Refresh the local index (`x-index-token`) |
| `/configure` | Web configuration |
| `/health` | Readiness/config summary |

## Access it from any device

The addon is a live Node server, so GitHub Pages alone cannot host it (Pages only serves static files). The easiest way to get a public HTTPS URL for both the configurator and Stremio is **Tailscale Funnel**:

```bash
# with the server running on port 7010
tailscale funnel --bg --https=10000 http://127.0.0.1:7010
```

Then open `https://<machine>.<tailnet>.ts.net:10000/configure` on your phone, tablet or TV. Funnel stays configured across restarts; keep the Tailscale client and the addon running.

On macOS, port `7000` is taken by AirPlay, which is why Quantum defaults to `7010`.

To keep the server alive at login, copy the LaunchAgent example and load it:

```bash
cp deploy/com.quantum.stremio.plist ~/Library/LaunchAgents/
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.quantum.stremio.plist
```

Edit the paths, port and `PUBLIC_URL` in the plist first.

## Docker

```bash
docker build -t quantum .
docker run --rm -p 7010:7010 --env-file .env quantum
```

Or with Compose:

```bash
docker compose up -d
```

Mount a volume at `/data` and set `SECRET_FILE=/data/quantum-secret` if you want play tokens to survive container restarts without a fixed `SECRET`. Without a fixed secret, tokens are valid for the lifetime of the process.

## Behind Coolify/Traefik (ultra)

Production runs on `ultra` inside the existing Coolify `coolify` Docker network. `coolify-proxy` (Traefik v3.7) terminates TLS with its `letsencrypt` HTTP-01 resolver; the app publishes **no host port**, so only Traefik can reach it.

- URL: `https://qntm.sh` (primary); `https://qntm.okaycha.mp` stays as an alias. Both hit the same container.
- Search: `https://search.qntm.sh` runs the SearxNG instance used by the file indexer; `https://search.qntm.okaycha.mp` is the alias while the `qntm.sh` DNS record is being added. The addon talks to it over the internal `coolify` network (`http://qntm-searxng:8080`), so indexing does not depend on public DNS or TLS.
- DNS: `qntm.sh` is a Cloudflare zone with `A @ → 45.136.213.58`, DNS-only, so Traefik issues a real Let's Encrypt certificate. The `*.okaycha.mp` wildcard already points at the host. `search.qntm.sh` needs `A search → 45.136.213.58` (DNS-only, not proxied).
- Source: `/opt/quantum`, data: `/opt/quantum/data` (`quantum-secret`, mode `0600`).
- Container: `quantum`, non-root `node` user, healthcheck, `restart: unless-stopped`.

```bash
ssh root@ultra
cd /opt/quantum
openssl rand -hex 32 > data/quantum-secret && chmod 600 data/quantum-secret
docker compose -f deploy/coolify-quantum.yml up -d --build
```

SearxNG (`search.qntm.sh`) is the second service in that compose file. One-time setup on the host:

```bash
install -d -m 755 /opt/quantum/searxng
install -m 644 deploy/searxng/settings.yml /opt/quantum/searxng/settings.yml
umask 077
printf 'SEARXNG_SECRET=%s\n' "$(openssl rand -hex 32)" > /opt/quantum/searxng/env
```

`/opt/quantum/.env` feeds the addon:

```dotenv
SEARX_URL=http://qntm-searxng:8080      # internal network, no TLS/DNS dependency
SEARX_ENGINES=searchrockit,luxxle       # engines that actually return dork results
FILE_INDEX_SEARCH=searx
FILE_INDEX_DORKS=auto
FILE_INDEX_PRESETS=all
FILE_INDEX_TOKEN=...                    # enables POST /api/files/refresh
```

Add `A search → 45.136.213.58` (DNS-only, not proxied) in Cloudflare so Traefik can issue the certificate. Until then the same instance answers on `https://search.qntm.okaycha.mp`.

Traefik labels in [`deploy/coolify-quantum.yml`](deploy/coolify-quantum.yml) add HTTP→HTTPS redirect, HSTS (one year, subdomains), `nosniff`, `frameDeny`, referrer policy and compression. To move the addon to another subdomain, change the `Host(...)` rules and `PUBLIC_URL`, then `docker compose up -d`.

Verify from outside the host:

```bash
curl -sS https://qntm.sh/health
curl -sS https://qntm.sh/manifest.json | head -c 200
```

## How it works

```
catalog / search ──► sources (parallel) ──► cache-check (parallel) ──► rank
                                                                          │
stream list ◄─────────────────────────────────────────────────────────────┘
   │
   └─ /p/<sealed token> ─► resolve cached provider ─► redirect (debrid)
                          └─ uncached ─► add + poll ─► redirect
                          └─ web ─► yt-dlp ─► HLS proxy
```

The stream list stays fast: it only does batched cache checks. The play token carries the config, candidate and query, encrypted with AES-256-GCM, so playback can be resolved after a restart and debrid keys are never exposed to the client.

## Development

```bash
npm run typecheck
npm test
npm run build
npm start
```

Tests run with the built-in Node test runner through `tsx`; upstream HTTP is mocked, so the suite is offline.

## Limitations

- Public indexers are best-effort; a dead tracker means fewer results, not an error.
- Adult-site search depends on `yt-dlp` and the sites' HTML; selectors change.
- Stremio's built-in player must support the returned container/codec (most 1080p H.264 MP4/MKV files do).
- The P2P fallback (no debrid configured) needs Stremio's torrent engine; downloads via `/d` then require a debrid account.

## License

MIT
