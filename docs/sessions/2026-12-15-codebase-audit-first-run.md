# Codebase audit: the first full run, and the retro on how it went

**Date:** 2026-12-15
**One thing:** D3 L1 — A test with a stand-in proves the code handles the stand-in's answers, not the real thing's · check: pending
**One thing (re-ask):** P3 L1 — Debt costs interest only where the work keeps going, so the audit ranks by change, not by mess (from 2026-12-14) · check: pending

Interactive session for [CUL-3193](https://linear.app/projectnyx/issue/CUL-3193), DISCOVERY: the first full baseline run of `/audit`, then the five question retro. Shipped via #1766.

## What shipped

- **The page**, `docs/audits/2026-12-checkup.md` 🧊: the one thing, the lead's notes, six lens conflicts in the Conflict Protocol shape, 28 findings that need a ruling, 28 to fix now, 53 this quarter, the raw numbers and 25 suggested issues. Published as an Artifact; its lead is on the issue.
- **The full record**, `docs/audits/2026-12-checkup-detail.md`: every finding with its evidence, the refuter's proof and the refuter's own words, then all 249 attempts that held. The run's scratch folder dies with the session, so this is what a fixing session reads.
- **The baseline numbers**, `scripts/audit/vitals.json`, and **the ledger**, `scripts/audit/ledger.json`, with five findings that matched issues already filed.
- **Repairs to the routine**, each with a test (37 tests became 46), and `.claude/commands/audit.md` v1.1.
- **The retro**, posted on the issue with two decision briefs.

## The run

39 agents across eight lenses, about 12.7 hours and 9.1 million tokens: 23 readers, a refuter per lens, a synthesis, a critic that named four gaps, four follow up readers and their refuter, a final synthesis. 192 raw findings merged to 177 in 25 classes. The refuters reproduced 191 and refuted none.

Production was read by the lead alone, read only: the advisors, the committed query statistics file and function timings. No table row was read.

**The lead's pass.** A refuter that refutes nothing deserves doubt, so I opened the code behind every finding in the top two bands, plus three that turned out to be filed already: 59 findings, all 59 match the code as claimed. Five findings matched open Linear issues and went into the ledger as `filed`.

## What the run broke in the routine, and the repair

1. **Slices by file count.** One reader was handed 36,480 lines. A slice now also closes at 8,000 lines.
2. **Suite timings.** The script read a field Jest does not write, so every suite printed 0 seconds.
3. **Absolute paths.** The ranking rejected 27 sound findings because readers wrote the full path, ten of them findings that could lose data, quiet a warning or leak. A path is now rooted at the tree.
4. **The word "rewrite".** Four findings were thrown out for it in a harmless fix. The rule now matches a rewrite of code.
5. **An abridged synthesis.** To fit its output the final synthesis cut the evidence on all 177 findings and dropped every symbol. It now returns only its own words, and the facts are taken from the source findings. This one is proven by tests only; it has not run end to end.
6. **"Nobody is changing this file."** The rule read absence from the top 25 hotspots, so a file with 20 commits in 90 days was called quiet and the whole cost to change lens went to "do not worry". It now reads the file's commits, and never applies to a process file.
7. **A page that was not a page.** The first render ran to 853 lines. Every band but the one that needs a ruling is now capped, held attempts show two per lens, and the suggested issues get one table.

## Decisions

- **Team calls** (Dir. of Engineering lens, logged on the issue): the seven repairs above, the detail file, and seating the cost to change lens from the pack with no file list.
- **PM, 2026-12-15: merge now, create the tasks later.** The 25 suggested issues are not filed and not ruled. They stay on the page; a later `file` lands its ledger entries in its own small PR.
- **Open, on the issue as decision briefs:** whether audit agents may make read only lookups in Linear and GitHub (six of 39 did, against the routine's rule; nothing was written and none touched Supabase), and whether run two plants a known false claim per refuter so a zero means something.
- **Open, on the page:** six lens conflicts, each the PM's to rule.

## The grade the PM asked for

Asked to grade the app's engineering health, I gave a B as a judgment, with the note that the audit prints no score by design. Strong foundations, privacy and core sync. The weak spot is that the phone, the Signal engine, Ask and the vet report each keep their own copy of the same rules, and the copies have drifted. Release safety and cost to change trail the rest.

## Definition of Done

- Acceptance criteria: one page in the repo, pass. Suggested issues listed and none filed without the PM's word, pass. Five question retro on the issue, pass. Changes to the routine in this PR, pass.
- Types: `npx tsc --noEmit` clean. Tests: `scripts/audit` 46 passed; all 102 guard suites passed, the instruction budget among them. CI green on `163945e3f`.
- Adversarial review: N/A. No clinical or statistical logic changed.
- Secrets: none added; both audit files scanned for keys, tokens, emails and project ids.
- Personas: Dir. of Engineering ✓ (the routine, the gate) · QA ✓ (the four criteria) · Data Scientist ✓ (the ranking rules and their counterexamples in tests) · Trust & Safety ✓ (production read only, no table row; the agents' Linear and GitHub reads surfaced) · Designer N/A · Dr. Chen N/A.
- Future self: the detail file is 610 KB of frozen text. In 12 months I would still want it, because a finding without its evidence cannot be fixed or disputed; if runs become monthly it should move to one file per class.

## Residuals

- The merge gate printed `self-merge: held` (a gate file changed, `main`'s last deploy run had failed on another PR, and a discovery session passes no plan), so the merge waited for the PM's typed word.
- `main`'s deploy of `generate-report` failed its verify step on #1767 and `reap-report-drafts` was not attempted. Not this PR's code; the next merge retries both.
- The top two bands were checked against Linear finding by finding. The lower 113 were checked by class only.
- Every phone performance finding is read from code, none measured on a device.

## One thing — a test with a stand-in proves less than it looks (D3, L1)

Yesterday's audit code shipped with 37 passing tests. Today the real run broke it in seven ways. Both are true because the tests never ran real agents. They ran a stand-in: a few lines of code that answer the way we imagined an agent would. A test like that proves the code handles the answers we imagined. It says nothing about the answers we did not imagine.

**Like:** rehearsing a wedding speech in front of a mirror. The mirror never heckles, so the rehearsal proves you know the words and nothing about the room.

**In today's work:** `scripts/audit/audit.test.ts:418`
```ts
where: ['lib/sync.ts:10'],   // the stand-in always gives a short, tidy path
```
Real agents wrote the full path from the top of the machine, and the ranking threw out 27 sound findings for it. The new test at line 133 feeds in exactly that shape.

**Why it matters to you as PM:** "all tests pass" on a new routine means it handles what its author pictured, so the first real run is part of the testing and deserves a session of its own, which is what you ruled on 2026-12-14.

**Check:** the slimmer synthesis fix passes its tests but has never met a real agent. What is the cheapest way to find out whether it really works, and what would you watch for?
