# Setup audit PR-03: where each Read These row should live

**Date:** 2026-12-13
**One thing:** none — dispatched session, not this round's teach row

DISCOVERY row for [CUL-3011](https://linear.app/projectnyx/issue/CUL-3011), dispatched by `/dispatch`. Shipped via #PR_NUMBER (this record only). The brief itself is a comment on the issue; nothing in CLAUDE.md, `.claude/` or the guards was edited.

## What was found

Measured at `origin/main` 6eecabb4e, before PR-01 (#1748) lands.

- **The table has 37 rows, not 35** as the issue said. Six are planning docs a no file session needs (the spec, personas, principles, research, the landscape, the lessons pointer). The other 31 rows weigh 4,391 B.
- **No existing rule file fits the cross cutting rows.** The nine files' `paths:` each miss part of a row's surface (store, hooks, widgets or migrations), so a row put in one existing file goes silent on the rest, and putting it in several duplicates bytes. The total ratchet has 52 B of headroom, so duplication is not free.
- **Recommendation A:** one new `.claude/rules/specs.md`, scoped to every product path plus `docs/*-requirements.md`, carries the 31 rows. CLAUDE.md drops about 4.2 KB; sessions that read no product path (tooling, planning, `/dispatch`, `/wrap`) carry about 1,100 fewer tokens a turn; build sessions carry the same table. The move is zero sum on rows but its scaffolding costs about 0.6 KB on the total, which PR-04 must pay by deleting.
- **[CUL-1966](https://linear.app/projectnyx/issue/CUL-1966) is not a blocker.** It over matches, which loads a rule too often, never too rarely.
- **One guard reads the table by heading:** `scripts/steward/selfMerge.test.ts` (A22) counts 42 docs and asserts more than 30. Option A turns it red (7 left); option B leaves it green at 31, silently dropping 11 docs from the check. PR-04 must repoint it, and since that file is a gate file and CLAUDE.md is held by rule 5, PR-04 is a PM merge.
- **`/kickoff` is the real gap** for no file sessions: `kickoff.md:36` points planning sessions at the table, so PR-04 repoints it with four other prose pointers.

## Outcome

The seven part brief is posted on CUL-3011, which carries `Waiting on PM`. PR-04 ([CUL-3014](https://linear.app/projectnyx/issue/CUL-3014)) waits on the ruling. Forecast: 1 row.

Residual: the byte numbers for option A's scaffolding are estimates (about 450 B header, about 150 B pointers); PR-04 measures them exactly on its own base.
