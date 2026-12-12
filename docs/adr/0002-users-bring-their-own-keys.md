# ADR-0002: Users bring their own keys; operator credentials are not shared by default

Status / date / owner: Accepted · 2026-12-12 · owner TBD (see AGENTS.md)

Context and constraints:

- ADR 0001 merged the operator's environment configuration into every user's config unless the
  user set `useServerKeys: false`. On a public instance that lent the operator's debrid account,
  Usenet/Torznab/Prowlarr API keys, hoster logins, forum cookies and adult-metadata keys to anyone
  who could reach it — including anonymous visitors of `/files`, whose "Open" links were unlocked
  through the operator's debrid account.
- A server-side `TPDB_KEY`/`STASHDB_KEY` also switched adult catalogs on for every user, because a
  key counts as adult opt-in.
- The instance owner wants each user to enter their own credentials, kept in their own link and,
  optionally, their own browser.

Decision:

- Operator credentials are **not shared** unless the operator sets `SHARE_SERVER_KEYS=true`.
- User-facing routes (manifest, catalog, meta, stream, subtitles, `/files`, `/api/files`, `/l`,
  `/health`, the configurator) resolve against `withoutCredentials(envConfig)`: debrid keys,
  `debridOrder`, Newznab/Torznab/Prowlarr, ThePornDB/StashDB keys, `files.hosters` and
  `files.smgCookie` are removed. Public, credential-free settings (public URL, public feeds, index
  settings) still apply.
- Play tokens minted while keys were shared are cleaned on use with `removeServerCredentials`, so
  old stream links stop drawing on the operator's accounts.
- Server credentials remain available to the server's own background jobs (the file indexer and
  its dork backends).
- `/files` unlocks hoster links with the visitor's own saved settings (`/<cfg>/l/<token>`), and
  the hoster-resolution cache is keyed per account so unlocked links are never shared.
- Proxy access logs are disabled for Quantum routers, since request paths carry users' settings.
- The configurator offers an opt-in "Remember my settings on this device" that stores the encoded
  config in the visitor's `localStorage` only. The server still stores nothing per user.
- `useServerKeys` keeps its meaning but only has an effect when sharing is on; the toggle is only
  shown then.

Alternatives and tradeoffs:

- Server-side accounts with encrypted per-user storage: contradicts the stateless design of
  ADR 0001 and adds a database, auth and breach surface. Rejected.
- Keeping sharing on but requiring an access code: still lends one account to many people and
  invites rate-limit/ban problems with debrid providers. Rejected as the default; operators who
  run a private instance can opt in with `SHARE_SERVER_KEYS=true`.
- Storing keys only in the browser and not in the link: impossible for Stremio, which only knows
  the addon URL. The link remains the source of truth; browser storage is a convenience.

Consequences and risks:

- Anyone (including the operator) who relied on the bare `/manifest.json` or on server keys must
  reinstall with a personal link that contains their own keys; until then streams fall back to P2P.
- `/files` "Open" links no longer unlock FileJoker/K2S/TezFiles through the operator's debrid
  account; they unlock keyless hosts or open the hoster page.
- `/health` reports `serverKeysShared` and only what users actually get.
- `localStorage` is readable by anyone with access to that browser profile; the option is opt-in
  and labelled accordingly. The CSP (`script-src 'self'`) limits script injection risk.

Verification / rollback:

- Tests in `tests/server.test.ts` ("operator credentials are never lent…") pin the stripping, the
  default, the opt-in, `/health`, the adult-catalog default and token cleaning.
- Rollback: set `SHARE_SERVER_KEYS=true` to restore the previous behaviour without a deploy.

References and supersedes: amends [ADR 0001](0001-config-in-addon-url.md) (server-key merge).
