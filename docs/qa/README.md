# QA evidence

Continuous verification log for the Quantum QA Spec (rev 2026-12-17). Everything here is
versioned with the repository so the next agent or owner can audit measured numbers and gates.

- [`speed-log.md`](speed-log.md) — dated smoke results, `/status` medians/p95s, benchmark output.
- [`releases/`](releases/) — one QA note per release tag (checks, posture/18+ audit, deploy).
- [`incident-log.md`](incident-log.md) — regressions, provider-contract drift and fixes.

Rules: append, never rewrite history; a number always sits next to its budget; unrun or unverified
checks are stated as such, not presented as passing.
