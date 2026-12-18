# Incident / regression log

Append entries at the top. Every entry records the observable symptom, measurement, cause, fix
and current status.

## 2026-12-18 — apibay year-token queries stalled cold stream searches (fixed v1.13.10, issue #25)

- **Observed:** first deep smoke after the v1.13.9 deploy failed 2/12: `no public source fails
  every request: failing: apibay` and warm stream budget failure at 18,219 ms. `/health` showed
  apibay 6 requests, 100% errors, avg 18,181 ms.
- **Cause:** apibay.org hangs when the query contains a common year token (`The Matrix 1999`,
  `1999`), while `The Matrix` answers in <0.25 s; the default GET retry doubled the 9 s source
  timeout to 18 s inside stream searches.
- **Fix:** PR #26 / v1.13.10 — search apibay movies by title only (series keep `SxxExx`) and use
  one 6 s attempt with `retries: 0`; regression test covers query and timeout settings.
- **Verification:** live deep smoke 12/12 before and after manual index refresh; apibay 0%
  errors avg 136 ms p95 643 ms; streams check 428–1,475 ms. Status: resolved.

## 2026-12-17 — File search cold-request p95 above 2 s budget (resolved v1.13.5, issue #10)

- **Observed:** live `/status` showed File search median 20 ms, **p95 11.8 s** (61 requests);
  one direct cold `GET /files?q=matrix` took 8.58 s while subsequent requests took 0.17–0.23 s;
  the deep-smoke page-render check took 11.86 s on one run. Budget: file search ≤ 2 s.
- **Likely cause:** cold live-source fan-out / request during the 100k-entry file-index refresh
  competing for CPU; warm index searches are far below budget. Not a confirmed root cause yet.
- **Update (v1.13.2/v1.13.3):** two code fixes landed: (1) mtime-aware file-index state so 100k
  entry objects/doc caches are reused until the index file changes; (2) allocation-free
  within-one-edit typo fallback. Post-deploy smoke page-render check dropped from ~11.9 s to
  530 ms; local live-index cold no-match search 388 ms. One unexplained 11.15 s `/files` request
  still appeared in the first seconds after container start (median 30 ms, 8 requests), so issue
  #10 remains open for a clean deployed observation window.
- **Status:** open regression candidate (issue #10); profile any remaining slow `/files` query.

**Resolution (v1.13.5):** root cause was catastrophic backtracking in the safe-mode
`MAINSTREAM` classifier regex (ambiguous nested quantifiers on long titles), costing 27 s to
classify a local live-index copy and ~11 s per cold `/files` page. Rewrote with disjoint
token/separator classes and bounded repeats (safety classification ~0.12 s), released v1.13.5
(`3dd27f3`) and verified live: deep smoke 12/12, `/health` files p95 522 ms, page render 932 ms.
Issue #10 closed.

## 2026-12-17 — TorBox integration contract gaps (fixed v1.13.1, PR #7)

- **Symptom:** cached TorBox releases could be missed on 429/503; cached-only add retried as a
  duplicate normal add on auth errors; web-download create sent multipart instead of documented
  form-urlencoded; readiness relied on the unreliable `completed` state.
- **Fix:** shared request retry path for cache checks, only fall back on 404/`DOWNLOAD_NOT_CACHED`,
  urlencoded webdl form, lower-case hash keys, presence/finished readiness flags + tests.
- **Evidence:** PR #7 merged `efd7588`; local full verify + CI/agent-verify/Alchemi green.

## 2026-12-17 — FileJoker login / API-key confusion (fixed v1.13.1, PR #8)

- **Symptom:** FileJoker website accounts have no API key; "Check my keys" silently skipped a
  reseller-key-only config; AJAX login did not send `X-Requested-With` and did not recognise
  `data-status="ok"`/captcha responses.
- **Fix:** shared `filejokerLogin` helper with AJAX form/header/cookie/captcha handling; check
  keys explains missing API key and uses the helper; tests added.
- **Evidence:** PR #8 merged `df18b38`; local full verify + CI/agent-verify/Alchemi green.

## 2026-12-17 — GHCR package visibility locked by org policy (fixed)

- **Symptom:** release workflow could not push to the legacy personal namespace; copied org
  package stayed private and GitHub UI showed "Setting is disabled by organization
  administrators".
- **Fix:** published image to `ghcr.io/amiriteorg/quantum-stremio`; enabled org Packages → Package
  creation → Public and set package visibility public; anonymous pull verified. Workflow cleanup
  in `b754899`; release v1.13.1 published publicly.
