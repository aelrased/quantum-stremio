# ADR-0001: Carry user configuration in the addon URL

Status / date / owner: Accepted (records the design shipped since 1.0.0) / 2026-12-12 / maintainers
(owner TBD).

Context and constraints:

- Stremio installs an addon by URL and then calls `<base>/manifest.json`, `<base>/catalog/…`,
  `<base>/meta/…` and `<base>/stream/…` on it. The client offers no login flow, cookie or header
  that an addon could use to identify a user.
- Users bring their own debrid accounts, indexers and preferences. Each install needs its own keys.
- Quantum is meant to be self-hosted cheaply and to run as a public instance (`https://qntm.sh`)
  without user accounts, a database, or server-side watch history (product non-goals).
- Stream playback must survive server restarts and work behind load balancers.

Decision:

- The user's configuration is a JSON document with `v: 1` (see
  [docs/configuration.md](../configuration.md)), encoded as base64url and placed in the first path
  segment: `/<encoded-config>/manifest.json`. Every request carries it; the server decodes and
  normalises it (`decodeConfig`, `normalizeConfig` in `src/core/config.ts`) and keeps **no per-user
  state**.
- Operator-wide defaults come from environment variables (`configFromEnv`) and fill gaps through
  `effectiveConfig` unless the user sets `useServerKeys: false`. **Amended by
  [ADR 0002](0002-users-bring-their-own-keys.md):** credentials are no longer part of that merge
  unless the operator sets `SHARE_SERVER_KEYS=true`.
- Anything handed to the client that would expose keys — play, download, proxy, hoster-link and
  image URLs — is sealed with AES-256-GCM (`src/core/tokens.ts`) and contains everything needed to
  resolve it, so playback is stateless too.

Alternatives and tradeoffs:

- **Server-side accounts / stored configs keyed by an id:** short URLs and keys at rest under the
  operator's control, but it needs a database, backups, account recovery and makes the operator a
  custodian of every user's debrid keys. Rejected for scope and liability.
- **Encrypting the config segment with the server secret:** hides keys from casual viewing of the
  URL, but ties every installed URL to one server's secret (rotation or a new host breaks all
  installs) and blocks users from inspecting or hand-editing their config. Not adopted; may be
  revisited as an optional mode.
- **Short opaque id plus server lookup:** same storage costs as accounts.

Consequences and risks:

- The addon URL is a bearer credential: base64 is not encryption, and anyone holding the link can
  use the embedded keys. The README, Configure page and these docs warn users to keep it private.
  Reverse proxies and logs may record it; operators should avoid logging full paths.
- URLs are long. The decoder caps the segment at 16,384 characters and Fastify's `maxParamLength`
  is raised to 20,000.
- Installed URLs cannot be updated by the server, so the `v: 1` schema is a public contract:
  changes must be additive and backward compatible; a breaking change needs `v: 2`, a migration
  path and a new ADR.
- ~~Server env keys are shared with every user by default~~ — superseded by ADR 0002: they are not
  shared unless `SHARE_SERVER_KEYS=true`.
- Horizontal scaling is trivial as long as replicas share `SECRET` (for play tokens) and the file
  index file.

Verification / rollback:

- `tests/core.test.ts` covers config normalisation, encoding round-trips and token sealing;
  `tests/server.test.ts` covers manifest and route behaviour with encoded configs.
- Nothing to roll back: this ADR documents existing behaviour.

References and supersedes:

- [docs/configuration.md](../configuration.md), [docs/architecture.md](../architecture.md),
  `AGENTS.md` (architectural invariants). Supersedes nothing.
