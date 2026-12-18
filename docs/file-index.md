# The file index

FileJoker and similar file hosts have no public search API. Quantum makes them searchable with a
local, server-wide index of file-hoster links that third parties already publish: it reads feeds,
forum listings and search-engine results, stores the links it finds, and answers searches from disk
with no network round-trip.

Code: [`src/sources/files/indexer.ts`](../src/sources/files/indexer.ts) (crawl),
[`index-store.ts`](../src/sources/files/index-store.ts) (storage and search),
[`discovery.ts`](../src/sources/files/discovery.ts) (dorks),
[`presets.ts`](../src/sources/files/presets.ts) (built-in sources),
[`src/scripts/index-files.ts`](../src/scripts/index-files.ts) (CLI).

## What is never crawled

FileJoker's `robots.txt` is `Disallow: /`, so **Quantum never crawls FileJoker**. The index is
built only from third-party pages, feeds and search indexes:

- A link that points at a file host (from a feed, page or dork result) is **recorded, not fetched**.
- Dorks ask a search engine for pages it has already indexed instead of visiting the host.
- Only operator-configured third-party URLs are fetched. Do not add a file-host URL as a listing
  page; the indexer does not block it for you.

The only time a FileJoker page can be requested is at **playback**: when a user plays one specific
link, the resolver first asks a debrid provider to unlock it, then tries an API key if one was
configured (`FILEJOKER_API_KEY`), and only then logs in to the user's own FileJoker account to ask
for that one file's premium download link. That is a user-initiated request for one file, not
indexing.

Only add sources whose terms and `robots.txt` allow automated access. Quantum does not check
`robots.txt` for third-party sources; that is the operator's responsibility.

## Sources

| Input | Configured with | How it is read |
| --- | --- | --- |
| RSS/Atom feeds | `RSS_FEEDS`, Configure page | Up to 500 items per feed. Hoster links are taken from each item's description, link and enclosure. An item with no links has its article fetched once, at most 25 articles per feed. |
| Listing pages | `FILE_INDEX_PAGES` | Every hoster link on the page, plus same-site forum threads (see below). |
| Presets | `FILE_INDEX_PRESETS` | Built-in feeds and listing pages, all opt-in. |
| Social Media Girls | `SMG_COOKIE` | Forum feeds 33, 155, 138 plus any `files.smgForums`; only active with a session cookie. |
| Dorks | `FILE_INDEX_DORKS` + a backend | Search-engine queries; see [Dorks](#dorks). |

### Listing pages

- **Templated URLs** containing `{page}` are fetched for pages `1..pages` (`pages` 1–50, default 1).
- **Plain URLs** follow `rel="next"` links for up to `pages` pages (default 5, max 20). If `pages`
  is set and a page has no `rel="next"`, `?page=N` is used.
- **Thread following** (`follow`, default `true`): same-origin links whose path looks like a forum
  thread (`/threads/`, `/topic/`, `/viewtopic/`, `showthread.php`) are fetched once, up to 20 per
  listing page and `FILE_INDEX_THREAD_BUDGET` per refresh (default 180, max 2000), deduplicated
  across the whole run.

A failed page stops that listing's pagination; the rest of the refresh continues.

### Presets

Nothing is enabled by default. `FILE_INDEX_PRESETS=all` or a comma list of ids:

| Id | Kind | Source |
| --- | --- | --- |
| `scnlog` | RSS | `https://scnlog.me/feed/` |
| `rlsbb` | RSS | `https://rlsbb.in/feed/` |
| `rlsbb-movies` / `rlsbb-tv` | RSS | RlsBB movie / TV category feeds (Rapidgator, Nitroflare) |
| `rlsbb-movies-archive` / `rlsbb-tv-archive` | page, 10 pages, no follow | RlsBB category listing pages (`/page/{page}/`) |
| `scnlog-movies` / `scnlog-tv` | RSS, 5 feed pages, articles followed | SCNLOG movie / TV feeds (Nitroflare, DDownload) |
| `scnlog-foreign` | RSS, 3 feed pages, articles followed | SCNLOG foreign-language film and TV |
| `scnlog-xxx` | RSS, 5 feed pages | SCNLOG XXX studio releases (adult) |
| `pornbb-videos`, `pornbb-hd`, `pornbb-movies`, `pornbb-models`, `pornbb-vr` | page (`{offset}`, step 50), follow | PornBB studio, HD, movie, model and VR sections (adult; FileJoker, K2S, Rapidgator). Archive depth 16/16/12/8/6 pages so K2S mirrors are backfilled beyond the first listing pages. |
| `pornbb-amateur`, `pornbb-movie-mega`, `pornbb-video-mega`, `pornbb-webcam`, `pornbb-vintage` | page (`{offset}`, step 50), follow | PornBB amateur, mega-thread, webcam and vintage sections (adult; 8–12 page archives). The JAV and idol sections are left out because their product codes are blocked as minor-coded material. |

Paged RSS presets read WordPress feed pages (`?paged=2…`); listing presets use `{page}` (1, 2, 3…)
or `{offset}` (0, `step`, 2·`step`…, for phpBB-style `f3-50.html` listings) — operators can use
both templates in `FILE_INDEX_PAGES` too. These sites change addresses often; check them before
relying on a preset. For a one-off deep
backfill of the paged presets, raise their depth: `FILE_INDEX_PAGE_DEPTH=40 npm run index:files --
--presets` (max 50).

### Browsing

Search ranking weights title words over technical tokens (`1080p`, `2024`, `x264`) so generic spam
titles cannot match a title query on one word plus a quality tag; generic clickbait titles are
demoted, and duplicate same-host titles (including listing `- Page N` variants) collapse in the
API/PWA (`dedupe`), while the `/files` page keeps extra mirrors behind a "more links" disclosure. `?h=keep2share` narrows search to K2S.

`/files` pages the newest index entries 60 at a time (`?p=2…`), and a search is paged the same way
instead of stopping at the first screen. The search box offers typeahead suggestions from the local
index and remembers recent searches in the browser only. In Stremio, "New files" and "Adult new"
page the whole index with `skip`, one row per release, and their genre pills filter by hoster or
word and by resolution (`4K`, `1080p`, `720p`) or type (`TV`, `Films`).

The JSON API mirrors this: `/api/files/suggest?q=…` returns up to 20 deduplicated titles for
typeahead, and `/api/files` accepts `q`, `page`, `limit`, `h`, `quality`, `type`, `lang`, `sort` and
`nsfw`. Results include `poster`, `adult`, `indexed`, `hasMore`, `hosterLabel`, `unlockers`
(debrid badges), `login`, `playable` and `locked`; pass `cfg=<config segment>` to make the returned
`play` links unlock through the accounts in that addon link. This is what the Android companion
uses to pair a result with the provider that can stream it.

Hosts recognised in pages and feeds: FileJoker, K2S, TezFiles, GoFile, Pixeldrain, Bunkr, Turbo.cr, VOE,
StreamTape, DoodStream, MixDrop, and 150+ debrid-only premium hosts — Rapidgator, Nitroflare,
DDownload, 1fichier, Katfile, Turbobit, MediaFire, Mega, Dropbox, Google Drive, ClicknUpload,
Filer.net, 4shared, UploadGig, FileFactory, Uploady, UsersDrive, Fshare, Uloz.to, pCloud,
WorkUpload and more, including the common mirror domains of Turbobit, HitFile, StreamTape,
MixDrop, Bunkr and Rapidgator. Debrid-only hosts are never scraped; they open through a debrid
account that currently lists the host (the server refreshes Real-Debrid, TorBox, AllDebrid,
Debrid-Link and Premiumize's public lists, and Offcloud uses its documented list), or on the
host's page without one. Links whose only
title would be an opaque file id are skipped. Titles prefer the release filename in the URL; when a
listing labels a link with just the host name ("RAPiDGATOR"), the nearest post heading supplies
context, and filenames a blog abbreviated to initials ("T.E.S.T.2026.720p…") are expanded from that
heading or feed-item title ("The.Eternal.Sunshine.Tour.2026.720p…") so every version stays distinct
and searchable.

## Dorks

A dork is a search query, such as `"filejoker" 1080p`, sent to a search backend. Hits that are
file-host URLs are recorded directly. Hits on other (third-party) pages are fetched and scanned for
hoster links, at most 40 page fetches per refresh (`FILE_INDEX_DORK_PAGE_FETCHES`, 1–200).

| Backend | Configure | Notes |
| --- | --- | --- |
| `google` | `GOOGLE_CSE_KEY`, `GOOGLE_CSE_CX` | Official Custom Search JSON API, up to 3 result pages per dork. Reliable; free tier 100 queries/day. |
| `searx` | `SEARX_URL`, optional `SEARX_ENGINES` | Any SearxNG instance with JSON output. `SEARX_ENGINES=searchrockit,luxxle` restricts it to engines that return dork results. See [self-hosting.md](self-hosting.md#searxng-backend). |
| `brave_api` | `BRAVE_SEARCH_KEY` | Brave's official Search API. |
| `brave` | nothing | **Disabled:** search.brave.com disallows `/search` in `robots.txt`, so this backend refuses to run and reports why. Use `brave_api`. |

`FILE_INDEX_SEARCH` picks a backend. When unset, the order is `google` → `brave_api` → `searx` →
`brave`, depending on which credentials exist.

`FILE_INDEX_EXTRA_SEARCH` asks a **second** backend the same dorks in the same refresh, labelled
`Extra (<backend>): <dork>` in the source report. Pair a metered backend (`brave_api`) with a free
local one (`searx`) to reach two indexes without spending more quota; the result pages share the
same fetch budget, and each URL is only fetched once. A 429 from the extra backend skips it for the
rest of the run.

`FILE_INDEX_DORKS` accepts a JSON array, one query per line, or `auto` for the built-in starter list
(12 queries such as `site:filejoker.net 1080p` and `"filejoker" 2160p`). Up to 40 dorks of at most
200 characters each. `FILE_INDEX_DORK_RESULTS` (1–50, default 10) caps results per dork.


### Rotation

`FILE_INDEX_DORKS=auto` rotates through a built-in pool of about 70 dorks — FileJoker by format,
FileJoker/K2S/TezFiles by studio, niche and forum (`site:planetsuzy.org`, `site:vipergirls.to`,
…), and mainstream Rapidgator/Nitroflare/DDownload/1fichier/GoFile/Pixeldrain film and TV queries —
together with their first three result pages. Each refresh runs
`FILE_INDEX_DORKS_PER_RUN` of those (query, page) pairs (4 for `auto`), chosen from the clock, so the
whole pool is covered every few days without any stored state and within a small API quota
(4 per 2-hour refresh ≈ 1,450 Brave API queries a month). An explicit list without
`FILE_INDEX_DORKS_PER_RUN` runs every dork on every refresh, as before.

## Politeness limits

| Limit | Value |
| --- | --- |
| Crawl order | Sequential: one feed, page, thread or dork at a time. |
| Feed request | 15 s timeout, 1 retry. |
| Feed items read | 500 per feed. |
| Articles followed from a feed | 25 per feed per refresh. |
| Listing pages | 1–50 (templated) or up to 20 (`rel=next`). |
| Threads followed | 20 per listing page, `FILE_INDEX_THREAD_BUDGET` per refresh (180 default, 2000 max), split evenly between the sources that follow threads (unused shares roll over). Thread links: XenForo `/threads/`, phpBB `viewtopic` and `-t123.html`, vBulletin `showthread.php`. |
| Repeat fetches | Articles and threads already harvested are remembered (up to 50,000 per process) and skipped on later refreshes, so each run spends its budget on new posts. |
| Dork result pages fetched | `FILE_INDEX_DORK_PAGE_FETCHES` per refresh (40 default, 200 max), shared by the primary and extra backend. |
| robots.txt | Checked before every feed, listing, thread and result-page fetch (RFC 9309: our `quantumstremio` group, else `*`; longest rule wins; `*`/`$` wildcards). Missing robots.txt allows; an unreachable one (network error, 5xx) skips that fetch. Cached 6 h per origin. |
| File hosts | Never fetched by the indexer, whatever robots.txt says. |
| Pause between dorks | 1.2 s. |
| Rate limiting | An HTTP 429 from the dork backend stops the remaining dorks for that run. |
| Refresh interval | `FILE_INDEX_REFRESH_HOURS`, default 6 h (0–168, `0` disables the timer). |

Fetched HTML pages are requested with a browser-like `User-Agent`. Session cookies (`SMG_COOKIE`)
are only sent to `socialmediagirls.com` hosts.

## What gets stored

Each link goes through these checks before it is stored:

1. **Normalised URL:** `http(s)` only, a dotted host name, no fragment (except Mega's `#key`, which
   is needed to decrypt), tracking parameters removed (`utm_*`, `ref`, `aff*`, `affiliate`, `source`,
   `src`), no trailing slash.
2. **Known host:** FileJoker, K2S/Keep2Share, TezFiles, GoFile, Pixeldrain, Bunkr, Turbo.cr, PornDD,
   StreamTape, DoodStream, MixDrop, VOE, or any of the debrid-unlockable premium hosts (Mega,
   Dropbox, Google Drive, ClicknUpload, Filer.net, …).
3. **A file page, not a site page:** hoster pages such as `/pages`, `/login`, `/premium`, `/faq`,
   `/terms`, `/api` and the home page are dropped. FileJoker needs a 6–24 character file id, K2S and
   TezFiles need `/file/<id>`, GoFile needs `/d/<id>`, Pixeldrain `/u/<id>` or `/l/<id>`, Bunkr
   `/a/`, `/f/`, `/v/`, `/d/` or `/i/<id>`.
4. **Title:** the link's anchor text, or the page's `og:title`/`<title>` when the anchor is generic
   ("download", "here", "link", …), or the filename from the URL when the title is itself a URL.
   Titles are capped at 300 characters, source labels at 120.

5. **Never indexed** ([`blocklist.ts`](../src/sources/files/blocklist.ts)): material that
   sexualises minors or is coded that way (explicit minor-coded terms in any title, school-age
   wording in anything that is not a scene-style film/TV release), and JAV/idol material (JAV,
   Akiba and idol sources; JAV product codes, FC2, gravure and Japanese-script titles among adult
   results). The same rule drops such entries when the index is read and from live results.
6. **Preview (optional):** the first content image of the post the link sits in (the post starts at
   its heading or forum post container), or the first image of a feed item. On a single-post
   article, the cover in `og:image`/`twitter:image` stands in when the body has no picture. The
   widest `srcset`/`data-srcset` candidate wins over a thumbnail placeholder. Logos, avatars,
   smilies, images under 100 px, file-host branding, private hosts and images repeated three or
   more times on the page are skipped. Only the image's address is stored, never the picture.

On merge, entries are deduplicated by normalised URL: the longer title wins, the earliest
`addedAt` is kept, source labels are combined and the first preview found is kept. The index keeps the newest 1,000,000 entries (with 30% of the cap reserved for safe/mainstream releases).

## File format (`v: 1`)

Location: `FILE_INDEX_FILE` (default `.quantum-file-index.json` in the working directory;
`/data/file-index.json` in the Docker Compose setups).

```json
{
  "v": 1,
  "updatedAt": 1765500000000,
  "entries": [
    {
      "url": "https://filejoker.net/abc123def456",
      "title": "Some.Release.2024.1080p.WEB-DL.x264",
      "hoster": "filejoker",
      "source": "SCNLOG",
      "addedAt": 1765490000000,
      "image": "https://picimg.net/5441d72d7898b776cf7ae1f7c6605e40.png"
    }
  ]
}
```

| Field | Type | Notes |
| --- | --- | --- |
| `v` | number | Schema version, `1`. |
| `updatedAt` | number | Epoch milliseconds of the last refresh. |
| `entries[].url` | string | Normalised `http(s)` file-page URL. |
| `entries[].title` | string | Release or scene title. |
| `entries[].hoster` | string | Hoster id (`filejoker`, `keep2share`, `tezfiles`, `gofile`, `pixeldrain`, `bunkr`, `turbo`, `porndd`, `streamtape`, `doodstream`, `mixdrop`, `voe`, …). |
| `entries[].source` | string | Feed/page/dork label(s) the link came from. |
| `entries[].addedAt` | number | Epoch milliseconds when first seen (feed items use their `pubDate`). |
| `entries[].image` | string, optional | Address of a preview picture from the post that shared the link (public `http(s)` raster URL, ≤ 500 characters). Added in v1.5.0; older readers ignore it. |

The file is written atomically (`<path>.<pid>.tmp`, then `rename`), so a crash cannot truncate it.
The reader is tolerant: a bare array of entries (older format), unknown fields or invalid entries
are accepted or skipped, and an unreadable file counts as empty. The schema is a public contract;
changes must stay readable by this parser or bump `v`.

## Search

`searchFileIndex` matches the query's significant tokens against each entry's title and filename.
An entry needs at least 60% token coverage (tokens of 4+ characters also match as substrings).
Results are ordered by coverage, then newest first; default 30, max 200, optional hoster filter.
FileJoker results are ranked first in the merged file search.

Where it is used:

- The `Quantum · File search` and `Quantum · New files` catalogs (opt-in, see
  [configuration.md](configuration.md#file-hosts-and-file-search)). The "new" rows browse the
  index newest-first in pages of 60 (`skip`), one row per release; their genre pills filter by
  hoster or title word.
- `/files?q=…&h=filejoker` (browser) and `/api/files?q=…` (JSON), which merge the index with live
  file sources and support `sort=newest`.

### Browsing and unlocking

- `/files` without a query lists the newest visible links (48 per page, `?p=2…`) with per-host
  counts and an overview (totals, contributing sources, last refresh). `/api/files` without `q`
  pages the same way (`page`, `limit`), and `/api/files/suggest` answers typeahead queries from
  the index alone.
- "Open" links are `/l/<token>` (no credentials: keyless hosts resolve, others open the hoster
  page). If the visitor saved their settings on the device, `assets/files.js` rewrites them to
  `/<cfg>/l/<token>` so FileJoker, K2S and TezFiles unlock through the visitor's own accounts. The
  hoster cache is keyed per account, so unlocked links are never served to someone else. The
  Android app and other API clients can pass `cfg=<config segment>` to `/api/files` and get the same
  unlocked links directly.
- `/files?cfg=<segment>` makes the cards say what opens each link for *that* config: the debrid
  badge that unlocks the host, the host login that was saved, or "Needs debrid". The link from the
  Configure page carries the config automatically; filters and pagination keep it.

### Search

`searchFileIndex` scores each entry by token coverage — exact tokens, prefixes (`S02` → `S02E07`,
`2160` → `2160p`) and substrings — adds a bonus for the exact phrase and for 2160p/1080p/720p, and
breaks ties by recency. When nothing matches, a second pass tolerates one or two typos per word
(`interstelar`). `quality` (`2160p`, `1080p`, `720p`, `sd`), `type` (`movie`, `series`) and `lang`
(an ISO 639-1 code such as `fr`, or `multi`; untagged releases count as English) filter both search
and browsing on `/files`, `/api/files` and `/files/feed.xml`. Result cards show the languages
tagged in the release name as flags, and the page offers chips for the languages in the results.

### In Stremio

`files.streams` (default on) adds the index as a stream source for films and episodes when the user
has a debrid key. It searches only safe-classified entries on playable hosts, skips archives
(`.rar`, `.partN`), and leaves title/year/episode matching to the normal ranking, so a release
appears under the same rules as a torrent.

### Posters and source health

Mainstream results on `/files` show a Cinemeta poster, looked up from the release name with a strict
title (and film year) match and cached for 24 h; adult results never get artwork. "About this index"
lists each source's links and status from the last refresh (`/api/files/status` → `lastRefresh`);
in safe mode adult sources are summarised as a count.

### Safe search and 18+ mode

Most hoster links are unlabelled, so content safety is decided at query time by
[`src/sources/files/safety.ts`](../src/sources/files/safety.ts):

| Mode | Live sources | Index entries shown | Limit |
| --- | --- | --- | --- |
| **safe** (default) | Non-adult only (`supports(query)` with `adult: false`); titles with adult markers dropped | Not from an adult source label (Akiba, SMG, …), no adult title markers, **and** a structured mainstream release name (scene `Title.2019.…`, `S01E02`, season pack, `[Group] Title - 01`, `Title (2019) [1080p]`) | 60 |
| **adult** | All, including PornDD, SMG and adult feeds | All | 120 |

Safe mode errs towards hiding: an unlabelled "Name - Clip (1080p)" title is withheld even if it
might be harmless. The page reports how many index matches were withheld, without showing them.

- Web: the visitor opts in on `/files/adult`; `POST /files/mode` sets an `HttpOnly`,
  `SameSite=Lax` cookie (`qntm_mode=adult`, one year) and refuses cross-site posts and off-site
  redirects. "Back to safe search" clears it.
- API: `/api/files?nsfw=1` (or the cookie); responses include `mode`.
- Stremio catalogs: adult results only when the config enables adult catalogs (`adultEnabled`).

## Running a refresh

- **Background:** with any source configured, the server refreshes 5 seconds after start and then
  every `FILE_INDEX_REFRESH_HOURS`. `FILE_INDEX_ENABLED=false` turns this off.
- **CLI:** `npm run index:files` uses the server env. `--dorks` uses the starter dorks, `--presets`
  enables all presets when `FILE_INDEX_PRESETS` is unset. A running server re-reads the file within
  30 seconds.
- **HTTP:** `POST /api/files/refresh` with `x-index-token: $FILE_INDEX_TOKEN` (compared in constant
  time). `GET /api/files/status` shows entry count, last update and configured sources.

Each refresh returns a per-source report (`found`, `error`); one failing source never discards the
others.
