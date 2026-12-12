# Security policy

## Supported versions

Quantum is a small project; fixes land on `main` and in the next release only.

| Version | Supported |
| --- | --- |
| `main` and the latest release (currently 1.2.x) | Yes |
| Older releases | No — upgrade first |

The hosted instance at <https://qntm.sh> is updated by the maintainers after fixes land.

## Reporting a vulnerability

**Do not open a public issue.** Use GitHub private vulnerability reporting:

1. Go to <https://github.com/wckdboy/quantum-stremio/security/advisories/new>
   (repository **Security** tab → **Report a vulnerability**).
2. Describe the issue, affected version/commit, a proof of concept, and the impact you see.
3. Do not include real debrid keys, cookies or other people's addon URLs; use placeholders.

Maintainers handle reports on a best-effort basis and will agree on a fix and disclosure timeline
with you.
Please give us a reasonable window before public disclosure. Credit is given in the advisory unless
you prefer otherwise.

## Scope

In scope — code in this repository and the official container image, in particular:

- **Play-token sealing** (`src/core/tokens.ts`): AES-256-GCM tokens for `/p`, `/d`, `/x`, `/l` and
  `/img`. Forgery, tampering, decryption without the secret, or tokens that leak keys are in scope.
- **Image proxy SSRF guards** (`src/core/images.ts`): any way to make `/img/<token>` (or another
  proxy route) fetch private, loopback, link-local or internal addresses, bypass the redirect
  re-validation, or serve non-raster/oversized content.
- **Stream proxy** (`src/server/proxy.ts`): open-proxy behaviour or header injection via `/x`.
- **Config-in-URL handling** (`src/core/config.ts`): parsing, normalisation and merging of the
  base64url config document; crashes or resource exhaustion from crafted configs; server keys
  (`useServerKeys`) leaking to clients in plaintext.
- **File index** (`src/sources/files/`): stored or reflected injection through indexed titles/URLs,
  writing outside `FILE_INDEX_FILE`, or abuse of `POST /api/files/refresh` without the token.
- HTML pages (`/`, `/configure`, `/files`): XSS and similar injection.
- Secrets in the repository, image or logs.

Out of scope:

- The fact that the addon URL contains the user's configuration in base64. This is a documented
  design decision ([ADR 0001](docs/adr/0001-config-in-addon-url.md)); keep the URL private.
- Operators sharing their own server keys with users of their instance (`useServerKeys`) — this is
  documented behaviour.
- Vulnerabilities in third-party services (debrid providers, indexers, file hosts, Stremio) or in
  content they serve.
- Content availability, copyright or legality of third-party links.
- Denial of service that requires unrealistic traffic volumes, and findings from automated scanners
  without a demonstrated impact.

## For operators

- Set a long random `SECRET` or keep `SECRET_FILE` on a persistent, private volume (mode `0600`).
- Run behind HTTPS, do not log full request paths, and do not set personal debrid keys on a public
  instance.
- Set `FILE_INDEX_TOKEN` to a long random value if you enable the refresh endpoint.

See [docs/self-hosting.md](docs/self-hosting.md) for details.
