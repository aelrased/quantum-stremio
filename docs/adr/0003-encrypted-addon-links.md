# ADR-0003: Encrypted addon links

Status / date / owner: Accepted · 2026-12-12 · owner TBD (see AGENTS.md)

Context and constraints:

- ADR 0001 puts the whole user configuration in the addon URL as base64url JSON. Base64 is an
  encoding, not encryption: anyone who sees the link (a screenshot, a shared screen, a pasted
  support request, a proxy log) can read the debrid keys, indexer keys and passwords in it.
- ADR 0002 made every user bring their own keys, which raised the cost of a leaked link.
- The server must stay stateless: no accounts and no per-user storage.
- Existing plain links are installed in many Stremio clients and must keep working.

Decision:

- A config segment may be **sealed**: the normalised config wrapped as `{ k: "cfg", c: config }`
  and encrypted with the server's AES-256-GCM secret, the same `q1.` token format as play tokens
  (`src/core/sealed-config.ts`, `src/core/tokens.ts`). Sealed segments contain a `.`, which
  base64url never does, so `decodeConfig` tells the two kinds apart without a flag. Plain links
  are still accepted everywhere.
- The configurator builds sealed links by default ("Hide my keys in the link"). The browser sends
  the config to `POST /api/config/seal`, which normalises it, seals it and returns the segment.
  Nothing is stored or logged; the response is `no-store`. Users can untick the option to get a
  plain link.
- Opening `/<sealed>/configure` shows the settings with every credential replaced by a mask. When
  the form is saved, the browser sends the masked config plus the original sealed segment; the
  server restores each masked secret from the original only into the same place, and only when
  the object's identity fields (`url`, `username`, `user`) are unchanged. A masked secret cannot
  be redirected to another server, and holding a link does not reveal its keys.
- Remembered settings in `localStorage` hold whatever the install link uses (sealed or plain).

Alternatives and tradeoffs:

- Short links backed by server storage: keeps URLs short, but contradicts the stateless design and
  creates a credential database. Rejected.
- Client-side encryption with a user passphrase: Stremio cannot prompt for a passphrase, so the
  server would still need it. Rejected.
- Encrypting with a key derived per link and embedded in the link: no protection at all. Rejected.

Consequences and risks:

- A sealed link only works on the server that sealed it. If the operator loses or rotates the
  secret (`SECRET` / `QUANTUM_SECRET` or the `quantum-secret` file in the data directory), every
  sealed link and play token stops working and users must build a new link. Back up the data
  directory (already required for play tokens).
- Anyone holding a link can still *use* it (stream through the keys inside it); encryption only
  stops them from *reading* the keys. The link must still be treated as private.
- Self-hosted instances and `qntm.sh` cannot open each other's sealed links. Plain links remain
  portable.
- Sealed segments are about as long as plain ones (AES-GCM adds 28 bytes plus `q1.`).

Verification / rollback:

- Tests in `tests/core.test.ts` ("sealed config links…", "masked secrets are only restored…") and
  `tests/server.test.ts` ("encrypted links…") pin decoding, foreign-secret rejection, masking,
  restoration rules and the endpoint.
- Rollback: untick the option per user, or revert the configurator default. Decoding sealed links
  must stay in place as long as any are installed.

References and supersedes: amends [ADR 0001](0001-config-in-addon-url.md) (the config encoding).
