# Contributing to Quantum

Thanks for helping. Bug reports, fixes, new sources and documentation are all welcome. By
participating you agree to the [Code of Conduct](CODE_OF_CONDUCT.md). Security issues go through
[private reporting](SECURITY.md), never public issues.

## Setup

Requirements: **Node.js 20.6+** (`.nvmrc` pins 22, the version in the Docker image) and npm.
`yt-dlp` is optional (adult site search). Docker is optional.

```bash
git clone https://github.com/amiriteorg/quantum-stremio.git
cd quantum-stremio
npm ci                 # lockfile is committed; use ci, not install
npm run dev            # tsx watch → http://localhost:7010
```

Open <http://localhost:7010/configure> to build a config, or use <http://localhost:7010/manifest.json>
directly (no debrid → P2P torrents). Copy `.env.example` to `.env` and export the variables you need
for server-side defaults; see [docs/self-hosting.md](docs/self-hosting.md#environment-variables).
Never commit `.env`, `.quantum-secret` or `.quantum-file-index.json`.

## Commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Run from source with reload (`tsx watch src/index.ts`). |
| `npm run typecheck` | `tsc --noEmit` (strict, `noUncheckedIndexedAccess`). |
| `npm run lint` | Biome lint. |
| `npm run format` / `npm run format:check` | Biome format (write / check only). |
| `npm test` | Full test suite (Node test runner via `tsx`). |
| `npx tsx --test tests/files.test.ts` | One test file. |
| `npm run check` | typecheck + lint + test. Run this before pushing. |
| `npm run build` / `npm start` | Compile to `dist/` and run it. |
| `npm run index:files` | Build/refresh the local file index from the env config. |
| `docker build .` | Build the production image. |

CI ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)) runs `npm ci`, typecheck, lint, test and
build on Node 20, 22 and 24, plus a `docker build`. Pull requests must be green.

## Project layout

| Path | Contents |
| --- | --- |
| `src/index.ts` | Entry point: reads env, starts the server. |
| `src/server/` | Fastify app and routes (`app.ts`), HTML pages (`pages.ts`), stream proxy (`proxy.ts`). |
| `src/addon/` | Stremio resources: manifest, catalogs, meta, streams, subtitles, id packing. |
| `src/core/` | Config schema and normalisation, play tokens, HTTP client, scoring, title parsing, images, cache, logger. |
| `src/pipeline/` | `search.ts` (collect → cache-check → rank) and `resolve.ts` (candidate → playable link). |
| `src/sources/` | Torrent, NZB, adult, file-feed and hoster-resolver sources; `files/` holds the local file index. |
| `src/debrid/` | Real-Debrid, TorBox, AllDebrid, Debrid-Link and Offcloud adapters. |
| `src/meta/` | Cinemeta and AniList metadata. |
| `src/scripts/` | Operational CLIs (`index-files.ts`). |
| `tests/` | Test suite. |
| `deploy/` | Reference Coolify/Traefik compose and SearxNG config. |
| `docs/` | Configuration, self-hosting, architecture, file index, ADRs. |
| `dist/` | Build output. Generated; never edit or commit. |

[docs/architecture.md](docs/architecture.md) walks through the request flow.

## Tests

- Tests use Node's built-in runner (`node:test`) and `node:assert/strict`, executed through `tsx`,
  in `tests/*.test.ts`.
- The suite is **offline**. Never hit a real upstream: inject a fake `HttpClient` (see `fakeHttp` in
  `tests/sources.test.ts`) or use Fastify's `app.inject()` for routes (`tests/server.test.ts`).
- Use fixtures that look like real responses, but invent the data: no real keys, cookies, personal
  URLs or copyrighted content.
- A bug fix comes with a test that fails without the fix. A behaviour change updates the test that
  describes it.
- Keep tests deterministic: no timers you do not control, no dependence on wall-clock dates.

## Style

- TypeScript ESM (`"type": "module"`), imports with `.js` suffixes, strict types. Avoid `any`.
- 2-space indent, double quotes, semicolons, trailing commas, ~120-column lines. Biome enforces
  this (`biome.json`); `.editorconfig` covers other editors.
- Validate untrusted input at the boundary (configs, fetched pages, feeds, search results) and keep
  failures local: a source that fails returns `[]`, it never throws through the pipeline.
- Never log or return secrets. Anything that carries keys to the client must go through
  `seal()` in `src/core/tokens.ts`.

## Commits and pull requests

- One logical change per PR. Separate refactors from behaviour changes.
- Commit subjects in the imperative mood, ≤ 72 characters ("Add Torznab category filter"), with a
  body explaining why when it is not obvious.
- Fill in the PR template: link the issue (`Closes #123`), say how you tested, and tick the
  checklist (tests, typecheck, lint, docs, no secrets, CHANGELOG).
- Add a line under `[Unreleased]` in [CHANGELOG.md](CHANGELOG.md) for user-visible changes.
- Update `README.md`, `docs/` and `.env.example` in the same PR as the behaviour they describe.

### Compatibility

These are public contracts; do not break them without discussion in an issue first:

- The Stremio routes and response fields (`/manifest.json`, `/:cfg/manifest.json`,
  `/:cfg/catalog|meta|stream|subtitles/...`).
- The config document schema `v: 1` ([docs/configuration.md](docs/configuration.md)). Installed
  addon URLs cannot be updated, so changes must be additive.
- The file index schema `v: 1` ([docs/file-index.md](docs/file-index.md)).
- Documented environment variables.

## Dependencies

- Do not add a runtime dependency for something the Node standard library already covers.
- Every new dependency needs a written reason in the PR and a license check (MIT-compatible
  licenses only: MIT, ISC, BSD, Apache-2.0).
- Pin dev tools that affect output to exact versions.
- Current tooling: **Biome** (`@biomejs/biome`, pinned exact, dev-only) was added for lint and
  format because it is a single tool with no runtime dependencies (only per-platform binaries) and
  is licensed MIT OR Apache-2.0.

## Adding a source

A source finds candidates for a query. The interface is `Source` in
[`src/sources/types.ts`](src/sources/types.ts):

```ts
export interface Source {
  id: string;
  label: string;
  protocol: "torrent" | "nzb" | "web";
  adultOnly?: boolean;
  supports(query: SearchQuery): boolean;
  search(query: SearchQuery, ctx: SourceContext, limit: number): Promise<Candidate[]>;
}
```

1. Create `src/sources/<kind>/<name>.ts` exporting a `Source` (see `torrent/yts.ts` or
   `torrent/apibay.ts` for small examples, `nzb/newznab.ts` for a configurable factory).
2. Use `ctx.http` (never global `fetch`), pass `ctx.signal`, and set a timeout.
3. Map results to `Candidate` (`src/core/types.ts`): a stable `key`, `parsed` from
   `parseReleaseName`, `infoHash`/`magnet`, `nzbUrl` or `webUrl`, plus `size`/`seeders` when known.
   Respect `limit`.
4. Return `[]` when disabled or on upstream failure; let `supports()` reject queries you cannot
   answer (e.g. series on a movies-only site).
5. Register it in `buildSources` in [`src/sources/index.ts`](src/sources/index.ts). If it should be
   switchable, add a field to the config type and its `normalize*` function, the Configure page and
   [docs/configuration.md](docs/configuration.md).
6. Add an offline test with a fake `HttpClient`.

Only add sources whose terms allow automated access. Respect `robots.txt`; FileJoker, for example,
is never crawled.

## Adding a debrid provider

The interface is `DebridProvider` in [`src/debrid/types.ts`](src/debrid/types.ts):

```ts
export interface DebridProvider {
  id: DebridId;
  label: string;
  supportsTorrent: boolean;
  supportsUsenet: boolean;
  supportsCacheCheck: boolean; // can checkCached answer without mutating the account?
  checkCached(hashes: string[], ctx: DebridContext): Promise<Map<string, CachedResult>>;
  resolve(candidate: Candidate, query: SearchQuery, ctx: DebridContext, opts: DebridResolveOptions): Promise<ResolvedLink>;
}
```

1. Add the id to `DEBRID_IDS` and `DebridKeys` in `src/core/types.ts`, and to
   `DEFAULT_DEBRID_ORDER` plus an env variable in `configFromEnv` in `src/core/config.ts`.
2. Implement the adapter in `src/debrid/<name>.ts` (see `torbox.ts` for torrents + Usenet,
   `realdebrid.ts` for on-demand resolution). `checkCached` must not add anything to the user's
   account; `resolve` must respect `opts.timeoutMs` and `ctx.signal`, and pick the right file with
   `pickVideoFile` for packs.
3. Register it in `PROVIDERS` in [`src/debrid/index.ts`](src/debrid/index.ts), add its badge and
   label in `src/debrid/types.ts`, and, if it can unlock file-hoster links, wire it into
   `unrestrictWithDebrid`.
4. Add it to the Configure page, `.env.example`, [docs/configuration.md](docs/configuration.md) and
   [docs/self-hosting.md](docs/self-hosting.md).
5. Test cache checks and resolution with a fake `HttpClient`.

## Releases

Maintainers bump the version in `package.json` and `src/version.ts`, move `[Unreleased]` entries
under a new version heading in `CHANGELOG.md`, and push a `vX.Y.Z` tag. The
[release workflow](.github/workflows/release.yml) checks that the tag matches `package.json`,
publishes `ghcr.io/amiriteorg/quantum-stremio:X.Y.Z` / `X.Y` / `latest` (package must be public in org settings), and creates a GitHub release
from the changelog section.
