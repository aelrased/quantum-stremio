# Architecture

Quantum is one Fastify server ([`src/server/app.ts`](../src/server/app.ts)) that implements the
[Stremio addon protocol](https://github.com/Stremio/stremio-addon-sdk/blob/master/docs/protocol.md)
plus a few helper endpoints. It has no database: user configuration arrives in the URL, the only
server-side state is a token secret and a server-wide file index on disk, and caches are in memory.

```text
                         ┌──────────────────────────── Stremio client ────────────────────────────┐
                         │ manifest → catalog → meta → stream list → play (/p) or download (/d)   │
                         └──────┬──────────────┬───────────┬──────────────┬───────────────────────┘
                                │              │           │              │
                 /<cfg>/manifest.json   /<cfg>/catalog  /<cfg>/meta  /<cfg>/stream     /p/<token>  /d/<token>
                                │              │           │              │                 │
                    decodeConfig + effectiveConfig (src/core/config.ts) ──┤                 │
                                               │           │              ▼                 ▼
                              Cinemeta / AniList / adult metadata    pipeline/search   pipeline/resolve
                                                                         │                 │
                                     sources (parallel) ─► cache check (parallel) ─► rank  │
                                                                                           ▼
                                                            debrid provider chain / hoster resolver / yt-dlp
                                                                                           │
                                                                     302 redirect to CDN, or /x/<token> proxy
```

## Request flow

### 1. Configuration

Every addon route has a `:cfg` path segment. `resolveConfig` decodes it (`decodeConfig`: base64url →
JSON → `normalizeConfig`) and merges the operator's environment config with `effectiveConfig`.
That environment config is first passed through `withoutCredentials` unless `SHARE_SERVER_KEYS=true`
([ADR 0002](adr/0002-users-bring-their-own-keys.md)), so users only ever play through their own
keys. Routes without the segment (or with `default`) use that same credential-free config. Play
tokens are cleaned with `removeServerCredentials` before use. The schema is documented in [configuration.md](configuration.md) and
the decision in [ADR 0001](adr/0001-config-in-addon-url.md).

`requestBaseUrl` picks the public base for generated links: `config.publicUrl`, then
`X-Forwarded-Proto`/`X-Forwarded-Host`, then the `Host` header.

### 2. Manifest — [`src/addon/manifest.ts`](../src/addon/manifest.ts)

`buildManifest` advertises `catalog`, `meta` and `stream` for `movie`/`series` with id prefixes
`tt`, `anilist:` and `quantum:`, plus `subtitles` (IMDb ids) unless `subtitles: false`. Search,
discover and top-rated catalogs, anime (AniList) catalogs and the public-domain catalog are always
listed. Adult catalogs (and `behaviorHints.adult`) are added only when `adultEnabled(config)`; file
catalogs only when `fileCatalogsEnabled(config)`. `behaviorHints.configurable` is `true`, so Stremio's
Configure button opens `<addon base>/configure` — for a personal link that is `/<cfg>/configure`,
which reloads the user's own settings into the form.

### 3. Catalog and meta — [`src/addon/catalog.ts`](../src/addon/catalog.ts), [`src/addon/meta.ts`](../src/addon/meta.ts)

- Movies/series: Cinemeta ([`src/meta/cinemeta.ts`](../src/meta/cinemeta.ts)).
- Anime: AniList GraphQL ([`src/meta/anilist.ts`](../src/meta/anilist.ts)) — search, trending,
  season, films and episode lists.
- Adult: ThePornDB / StashDB metadata providers and direct site search
  ([`src/sources/adult/`](../src/sources/adult/)).
- File catalogs: the local file index plus live file sources
  ([`src/sources/files/index.ts`](../src/sources/files/index.ts)).

Items that do not come from Cinemeta/AniList get `quantum:` ids. Release/scene ids pack their data
with `packId` (base64url JSON, unsigned and readable — never secrets). Poster, background and logo
URLs from third parties are rewritten through the [image proxy](#image-proxy).

A failing catalog or meta lookup returns an empty result (`{ metas: [] }` / `{}`), never an error.

### 4. Stream — [`src/addon/stream.ts`](../src/addon/stream.ts) → [`src/pipeline/search.ts`](../src/pipeline/search.ts)

1. The Stremio id is turned into a `SearchQuery` (title, year, season/episode, IMDb id, anime or
   adult flags) via Cinemeta, AniList or the packed `quantum:` id.
2. A packed file-hoster or direct link skips the search and becomes a stream immediately.
3. `collectCandidates` builds the enabled sources (`buildSources` in
   [`src/sources/index.ts`](../src/sources/index.ts)) and runs every source that `supports()` the
   query in parallel with `Promise.allSettled`. A failing source is logged at debug level and
   contributes nothing. Results are deduplicated by `Candidate.key`.
4. `checkCachedForCandidates` asks every configured debrid provider with a non-mutating cache check
   about all torrent info-hashes at once, bounded by `filters.cacheCheckTimeoutMs`. Hits are recorded
   in `candidate.cachedBy`.
5. `rankCandidates` ([`src/core/scoring.ts`](../src/core/scoring.ts)) first drops anything that
   cannot become a playable link, then candidates that fail the filters (size, seeders, CAM,
   `requireCached`) or the title/episode match. It deduplicates by info-hash (and by title + size
   for NZB/web), merging `cachedBy` and source labels, and orders the rest by match score, cache
   status, quality preference and seeders, capped at `filters.maxResults`.
6. Each candidate becomes a Stremio stream. NZB results are dropped unless a Usenet-capable provider
   (TorBox, Offcloud) is configured. Without any debrid key, torrents become P2P streams
   (`infoHash` + `fileIdx`) for Stremio's own engine. Otherwise the stream URL is
   `/p/<token>` (and `/d/<token>` when `playback.downloads` is on).

The stream list only performs searches and batched cache checks; it never adds torrents to a
debrid account.

### 5. Play tokens — [`src/core/tokens.ts`](../src/core/tokens.ts)

A play token is `q1.<base64url(iv ‖ tag ‖ ciphertext)>`, sealed with **AES-256-GCM**. The payload
(`PlayToken`) carries the effective config, the candidate, the query and the mode (`s` stream /
`d` download). Because it is self-contained, playback works after a restart and on any replica that
shares the secret, and debrid keys never reach the client in plaintext.

The key is `sha256(SECRET)` when `SECRET` (≥ 16 chars) is set, otherwise `sha256` of a random value
stored in `SECRET_FILE` (generated on first start), otherwise a per-process random key on a
read-only filesystem.

| Route | Payload | Behaviour |
| --- | --- | --- |
| `/p/<token>` | `PlayToken` (`m: "s"`) | Resolve, then 302 to the CDN link — or to `/x/…` for web sources or `playback.proxy: "always"`. |
| `/d/<token>` | `PlayToken` (`m: "d"`) | Resolve, then always go through `/x/…` with a `Content-Disposition` filename. |
| `/x/<token>` | `{ u, h?, a? }` | Streaming proxy ([`src/server/proxy.ts`](../src/server/proxy.ts)): forwards `Range`, adds required upstream headers, and rewrites HLS playlists so segment URLs also go through `/x/`. |
| `/l/<token>` | `{ u, h? }` | Resolve a file-hoster link (used by the `/files` page) and redirect; falls back to the original URL. |
| `/img/<token>` | `{ u }` | Image proxy, see below. |

An invalid or tampered token returns `400`. A resolve failure returns `502` with a short plain-text
reason.

### 6. Resolve — [`src/pipeline/resolve.ts`](../src/pipeline/resolve.ts)

- **Torrent / NZB:** `providerChain` orders eligible providers cached-first, then by
  `debridOrder`. `resolveWithFallback` tries each in turn within `playback.resolveTimeoutMs`
  (each attempt capped at 65 s); the first success wins and failures fall through. Uncached torrents
  are added and polled until a link is ready.
- **File hosters** ([`src/sources/hosters/index.ts`](../src/sources/hosters/index.ts)): GoFile and
  Pixeldrain via their APIs; premium hosts through the debrid providers that still list them
  ([debrid-hosts](../src/sources/hosters/debrid-hosts.ts) refreshes Real-Debrid, TorBox, AllDebrid,
  Debrid-Link and Premiumize's public host lists every six hours and keeps Offcloud on its
  documented list), then the hoster API or account login (if one is configured), then the file
  page; Bunkr, Turbo.cr, StreamTape, DoodStream, MixDrop, VOE and generic pages by extracting the
  media URL, falling back to a debrid web download when the scrape fails and a configured provider
  lists the free host. Results are cached for 20 minutes.
- **Direct web media** (Internet Archive, direct MP4/M3U8): returned as-is with suitable headers.
- **Adult web scenes:** resolved with `yt-dlp` on demand and proxied with the right `Referer`.

### Debrid adapters — [`src/debrid/`](../src/debrid/)

Each provider implements `DebridProvider` ([`src/debrid/types.ts`](../src/debrid/types.ts)):
`supportsTorrent`, `supportsUsenet`, `supportsCacheCheck`, `checkCached(hashes)` and
`resolve(candidate, query, ctx, opts)`. Real-Debrid retired its instant-availability endpoint in late
2024, so RD links are resolved on demand rather than cache-checked.

### Sources — [`src/sources/`](../src/sources/)

Each source implements `Source` ([`src/sources/types.ts`](../src/sources/types.ts)): `id`, `label`,
`protocol` (`torrent` | `nzb` | `web`), optional `adultOnly`, `supports(query)` and
`search(query, ctx, limit)`. Torrent sources live in `torrent/`, Newznab/Prowlarr in `nzb/`, adult
metadata and site search in `adult/`, file feeds and the file index in `files/`.

## Image proxy

[`src/core/images.ts`](../src/core/images.ts) gives Stremio and the browser one stable, cacheable URL
for third-party posters and sends the `Referer` the origin expects. Defences against SSRF and abuse:

- The source URL is sealed into the token, so clients cannot choose arbitrary targets.
- Only `http(s)` on ports 80/443, no credentials in the URL.
- Hosts must be public: no `localhost`, `.local`, `.internal`, single-label names, IPv6 literals,
  hex/integer IP notations, or private, loopback, link-local and CGNAT IPv4 ranges.
- After redirects the final URL is validated again.
- Only raster types (`jpeg`, `png`, `webp`, `avif`, `gif`; no SVG) up to 8 MiB.
- Results are cached in memory (400 images, 24 h).

## File index

A server-wide JSON index of file-hoster links (FileJoker, K2S, TezFiles, GoFile, Pixeldrain, Bunkr, Turbo.cr
and streamable hosts) built from third-party feeds, listing pages and search-engine dorks. It powers
the file catalogs, `/files` and `/api/files`, and is refreshed in the background. See
[file-index.md](file-index.md).

## Companion PWA

`/app` (and `/app/<cfg>` for a sealed link or saved profile) serves a single-page, strict-CSP web
app from [`src/server/companion-page.ts`](../src/server/companion-page.ts) with bundled
`assets/app.js` + `assets/app.css`. It registers `/app/sw.js` with scope `/app` (allowed by
`Service-Worker-Allowed: /app`), caches the shell/assets for offline opening, and never caches
`/api/` responses. `/app/manifest.webmanifest` makes it installable with 192/512 icons and
search/files/library shortcuts.

The API lives in [`src/server/companion.ts`](../src/server/companion.ts):

- `GET /api/app/bootstrap?cfg=…` resolves the config like any addon route, returns only capability
  summaries (provider ids/badges/ownership, indexer counts, hoster logins, index counts/hosts, links,
  languages) and never returns keys. It is `no-store` and same-origin.
- `GET /api/app/home?cfg=&nsfw=1` builds cached rows (Cinemeta discover/series, AniList when
  enabled, the user's debrid library when enabled, safe recent index files, and adult index files in
  18+ mode) with posts proxied through `/img`. Catalogs that could contain adult content are filtered
  in safe mode.
- `GET /api/app/search` runs one combined fan-out (`collectCandidates` with `allTypes` so a universal
  source is called once for films/series, or once for each mode in 18+ mixed search), triggers one
  debrid cache check, ranks with `rankCandidates`, then merges safe/adult-gated local index matches
  (with preview images and locked-hoster `retryQuery`). Results are filtered, sorted, faceted and
  paginated; sealed `/p`, `/d` and `/c` tokens are minted only for the returned page. `indexOnly=1`
  skips live sources for instant file-index results; responses are cached briefly in memory keyed by
  config fingerprint + normalised query.

The browser renders cards from escaped fields only; play urls are same-origin `/p/<token>` which
redirects to debrid CDNs (allowed by `media-src 'self' https: blob:`) or the `/x` proxy. HLS streams
play natively where supported and otherwise lazy-load `hls.js` (Apache-2.0, served as
`/assets/hls.min.js` from the runtime's dependency). Watchlist, continue-watching and recent searches
live in browser `localStorage`; adult mode requires a browser confirmation and passes `nsfw=1`.
Playback resolution and the index remain server-side, so the PWA adds no per-user server state.

## Other endpoints

| Path | Purpose |
| --- | --- |
| `/` | Landing page with install actions. |
| `/app`, `/app/<cfg>`, `/<cfg>/app` | Companion PWA shell (the `/<cfg>/app` form redirects to `/app/<cfg>`). |
| `/app/manifest.webmanifest`, `/app/sw.js` | PWA manifest and service worker (scope `/app`). |
| `/api/app/bootstrap`, `/api/app/home`, `/api/app/search` | Companion capabilities, cached home rows and unified search (sealed play tokens; no-store). |
| `/configure`, `/<cfg>/configure` | Configurator; builds the encoded config in the browser. The `<cfg>` form prefills the visitor's own settings (`Cache-Control: no-store`); server keys are never rendered, only provider names and counts. |
| `/privacy` | What is stored and the 18+ policy. |
| `/l/<token>`, `/<cfg>/l/<token>` | Hoster link redirect; the `<cfg>` form unlocks through the visitor's own accounts (cache keyed per account). |
| `/files/adult`, `POST /files/mode` | 18+ confirmation and the file-search mode cookie (safe by default). |
| `/files/feed.xml`, `/opensearch.xml` | Safe-mode RSS per search/filter; browser search-engine description. |
| `/files/poster` | Poster for a mainstream release name via Cinemeta (cached 24 h, strict title/year match), redirected through `/img`. |
| `/files/preview/:token` | Preview for a file result (sealed token): the picture from the post that shared the link, or the host's own thumbnail for Pixeldrain and Bunkr ([`previews.ts`](../src/sources/hosters/previews.ts)). Fetched per request and passed through; pictures are never cached or stored. Adult previews render blurred until tapped. |
| `/assets/:name` | Bundled icon, stylesheet and scripts; `?v=<hash>` URLs are cached as immutable. |
| `/files`, `/api/files` | Browser and JSON file search (local index + live file sources). |
| `/api/files/status`, `/api/files/refresh` | Index status; token-protected refresh. |
| `/:cfg/subtitles/:type/:id.json` | OpenSubtitles v3 proxy (`opensubtitles-v3.strem.io`). |
| `POST /api/config/seal` | Encrypts a configuration into an addon-link segment (ADR 0003). Stores nothing. |
| `POST /api/keys/check` | "Check my keys" in Configure. Takes the form as `{ config, base? }` (or the older `{ debrid }`), restores masked values from the encrypted link `base` with the same rules as saving, then tries each debrid key, K2S/TezFiles/GoFile login, Easynews login, Newznab/Torznab/Prowlarr indexer and Trakt/MDBList key with one read-only request ([`account.ts`](../src/debrid/account.ts)). Returns only valid/premium/expiry per account. Indexer addresses honour `PRIVATE_URLS`. Nothing is logged or stored. |
| `/files/stremio` | "Open in Stremio": redirects a release title to its Stremio title page, or to a Stremio Web search. |
| `/health` | Readiness, `version`, `uptimeSeconds`, a summary of the server's configured providers (no keys), `sources` (response time and error rate of each public search source) and `routes` (requests, server errors, median and p95 latency per route kind: streams, catalogs, play links, file search, previews…), all since the last restart. Only route kinds and timings are kept, never paths or configs ([`route-stats.ts`](../src/server/route-stats.ts)). |
| `/status` | The same numbers as a page, linked from the footer. |
| `/robots.txt`, `/sitemap.xml` | Crawler hints; API, token and file routes are disallowed. |

## Failure model

- Every external call has a timeout; per-source failures degrade to empty results.
- A single dead feed, page or dork never fails an index refresh; errors are reported per source.
- Catalog/meta handlers return empty bodies on error so Stremio keeps working.
- Malformed optional env JSON is ignored rather than crashing the server.
