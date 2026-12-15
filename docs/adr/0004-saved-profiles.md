# ADR-0004: Optional saved profiles (update in place)

Status / date / owner: Accepted · 2026-12-15 · owner TBD (see AGENTS.md)

Context and constraints:

- ADR 0001 and ADR 0003 keep the whole configuration in the addon URL. Changing any setting
  therefore produces a new link; Stremio keeps the old one until the visitor reinstalls it. Edits
  made in Configure silently do not apply — a recurring source of "I changed my keys/filters and
  Stremio still does the old thing".
- Operators asked for a way to change settings without reinstalling the addon in Stremio.
- The server must still keep no accounts and no watch history; keys must never be stored in
  plaintext.

Decision:

- A configuration may optionally live in a **saved profile**: the addon URL carries only a random
  segment `p_<16 base64url chars>` and the server stores the configuration sealed with the same
  AES-256-GCM secret as encrypted links (`sealConfig`), in `quantum-profiles.json` next to the
  file index (`PROFILE_FILE` overrides). Values are the sealed string and a timestamp; no keys are
  ever written in plaintext.
- `decodeConfig` resolves `p_` segments from the store, so every addon route (manifest, catalog,
  meta, stream, subtitles), the Configure page and sealed play tokens work unchanged.
- Routes: `POST /api/profile` creates a profile, `POST /api/profile/:segment` replaces its config,
  `DELETE /api/profile/:segment` removes it. They apply the same normalization and restore-secrets
  rules as `/api/config/seal`, are rate-limited with the other `/api/` routes and answer `no-store`.
- The configurator opened from `/p_<id>/configure` keeps the profile link stable, saves edits
  automatically (debounced, plus a `pagehide` beacon) and shows the short link. Any Configure page
  can create a profile with "Keep this link updated automatically".
- Default behaviour is unchanged: plain and sealed URL-carried configs stay the default and keep
  working. No accounts are introduced; a profile id is a bearer credential like a link.

Consequences:

- Users who opt in never reinstall after changing settings; Stremio picks the change up on its
  next request.
- The server now stores opt-in per-profile documents (a deliberate, narrow exception to "the
  server keeps no per-user state" in ADR 0001). It is mitigated by opt-in, encryption at rest, no
  accounts, no history and a delete endpoint; the privacy page documents it.
- `/data/quantum-profiles.json` belongs in the `/data` backup alongside the secret and index.
