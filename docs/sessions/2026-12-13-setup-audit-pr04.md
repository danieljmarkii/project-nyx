# Setup audit PR-04: the Read These surface rows move to specs.md

**Date:** 2026-12-13
**One thing:** none — follow-on build in the PR-03 session, no new concept taught

Built in the same session as PR-03 (#1749), on the PM's typed ruling "Move all surface rows into one new specs.md rule file" and go "build PR-04 here". Shipped via #PR_NUMBER.

## What changed

- `.claude/rules/specs.md` (new) holds the 31 surface rows of CLAUDE.md § Read These, word for word, with `paths:` covering every product folder and `docs/*-requirements.md`.
- CLAUDE.md keeps the six planning rows and a pointer line; § Code Conventions lists `specs.md`. CLAUDE.md went 48,655 → 44,113 B (−4,542).
- `scripts/steward/selfMerge.test.ts` A22 now reads both tables; its doc regex skips names that start with a dot, so the pointer to `.claude/rules/specs.md` is not mistaken for a doc.
- Pointers repointed in `kickoff.md`, `wrap.md`, the groomer skill and CLAUDE.md § Starting from a Linear issue.
- The total ratchet needed 327 B. Paid by trimming duplicated intro text and the dated history in CLAUDE.md's state-file hygiene paragraph (the guard's header already records it). Both ceilings lowered to the new sizes: 44,113 and 464,103.

## Verification

- 37 rows before; 6 in CLAUDE.md plus 31 in `specs.md` after, each once (script in the PR body).
- `npx jest guards/ scripts/steward/selfMerge.test.ts`: 102 suites, 2,495 tests pass. `npx tsc --noEmit` clean.
- Reading `constants/lookWords.ts` loaded `specs.md` in this session. A rule file prints once per session, so the other globs were not re-proven here; the PR's QA script asks for one read per folder in a fresh session.
