---
description: Run the codebase audit: a measured evidence pack, isolated engineering lenses, a refuter per finding, then one page and suggested issues. Full, `light`, or lenses by name.
---

# /audit: the codebase checkup

**Version:** 1.1 (2026-12-15, CUL-3193). It ends in one page and suggested issues; it files nothing and starts no project without the PM's word (PM, 2026-12-14). The reading order, what a finding must hold, the page's order and the ledger are `scripts/audit/` (tested): never by hand. The lenses and their prompts are `.claude/workflows/codebase-audit.js`. Why each rule exists: `docs/research/2026-12-codebase-audit-methods.md`.

`/audit` is full (eight lenses, a refuter each, about 40 agents, hours). `/audit light` seats three lenses and one refuter. `/audit rel data` seats the lenses named: `hot` structure, `rel` reliability and sync, `perf` the phone, `data` Postgres and Edge Functions, `dead` dead weight, `test` tests and CI, `ax` cost to change, `sec` privacy.

0. **Claim** a DISCOVERY issue (file "Codebase checkup, <month>" if none) and name the depth. `bash scripts/groom/preflight.sh` must pass.
1. **Measure.** `bash scripts/audit/collect.sh <scratch>/pack --tests`. Then production, read only, by the lead alone (PM, 2026-12-14: never a table row): `get_advisors` for security and performance, `execute_sql` with `scripts/audit/query-stats.sql` exactly as committed, `query_logs` for Edge Function durations (function, status, milliseconds only). Write them to `<scratch>/prod/*.md` and the advisor count to `<scratch>/pack/advisors.json` as `{"findings": N}`. Then `node --experimental-strip-types scripts/audit/cli.ts pack <scratch>/pack`. Each "not measured" line is repaired or carried to the page.
2. **Seat the lenses,** each with its `slices` from `pack.json`. Light: the three the pack says most about. `sec` takes `agentType: 'rls-privacy-reviewer'`. A `focus` names only what this run must try to break.
3. **Run** `Workflow({ scriptPath: '.claude/workflows/codebase-audit.js', args: { issue, date, depth, scratch, pack, production, lenses } })`. Agents read; they write only under scratch and never call Supabase, Linear or GitHub.
4. **The lead's pass.** Save the result as `<scratch>/result.json` and run `cli.ts rank <scratch>/result.json <scratch>/pack`. Open every `stakes` and `fixNow` place yourself. Search Linear for each class: one already filed becomes a `filed` ledger entry, then rank again. `git status` shows no change you did not make.
5. **The page.** `cli.ts page <ranked.json> <facts.json> <scratch>/pack` (`RunFacts`: the workflow's `agents`, `held` and `dropped_lenses`, the pack's `notMeasured`) becomes `docs/audits/<yyyy-mm>-checkup.md` 🧊, under the synthesis's `one_thing` and any lens conflict in the Conflict Protocol shape. `cli.ts detail` (same two files) becomes `…-checkup-detail.md`. Append the pack's `vitals` to `scripts/audit/vitals.json`. Publish the page as an Artifact and post its lead on the issue.
6. **Stop.** Show the suggested issues and wait for `file`, `file except N …` or `no`. On `file`: one issue per class in the issue shape, standalone, never a project; a suggestion marked kept is the PM's to rule before work starts. Every ruling goes in `scripts/audit/ledger.json` by fingerprint: `filed` with its issue, `wontfix`, `fine`, and `fixed` once a fix merges, so the next run carries it and flags a return. Where a count can hold a fixed class, the fix adds the guard.
7. **PR** the page, the numbers and the ledger, then `/wrap`.

**Rules.** A number comes from the pack or a quoted command. The hard constraints are settled; code that breaks one is a finding. Performance read from code is a cause, and the page names the device check that would confirm it. A fix is never a rewrite.

$ARGUMENTS
