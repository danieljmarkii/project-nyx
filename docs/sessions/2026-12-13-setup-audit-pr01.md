# Setup audit PR-01: CLAUDE.md truth pass

**Date:** 2026-12-13
**One thing:** D3 L1 — Reading a test: a check with no tool behind it can only pass, so "lint is clean" was a promise nothing could break · check: pending

A dispatched BUILD row on [CUL-3009](https://linear.app/projectnyx/issue/CUL-3009), shipped via #1748. The PR body is the record of the change; this file exists because the row carries `Teach: yes`.

## Teach

### One thing — A check with no tool behind it can only pass (D3, L1)
A check is worth something only if it could have come back red. The Definition of Done told every session to confirm "lint is clean", but the repo has no linter, so there was nothing that could ever say "not clean". Sessions ticked the box anyway, which is how a checklist slowly fills with things nobody verified.

**Like:** a smoke alarm with no battery. It never goes off, so it looks the same as a quiet, safe house.

**In today's work:** `CLAUDE.md:281`
`- [ ] Types pass (\`npx tsc --noEmit\`)` — the line used to end "and lint is clean". The type check stays because it is a real program that fails on real mistakes; the lint half went because no program stood behind it. When [CUL-1492](https://linear.app/projectnyx/issue/CUL-1492) adds a linter, the words come back with a command attached.

**Why it matters to you as PM:** every "done" you read is only as strong as the weakest line on that checklist that nothing could fail.

**Check:** If a session's PR body says "Types pass" and another says "lint is clean", and both are green, which claim tells you more about the code, and why?
