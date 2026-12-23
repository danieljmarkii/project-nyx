---
description: Run the competitive landscape: a script measures the store, five researchers gather (one audits our own app), a skeptic attacks, and it ends in cards the PM can start. `check` is the short monthly pass.
---

# /landscape: the competitive run

**Version:** 1.0 (2026-12-23, CUL-3346). It answers what to start. Counts, a card's contents, the page and the grading are `scripts/competitive/`: never by hand. The lanes are `.claude/workflows/landscape.js`. Why: `docs/research/2026-12-competitive-practice.md`.

Full each quarter; `/landscape check` monthly (step 1, then step 8). `CLI` is `NODE_USE_ENV_PROXY=1 node --experimental-strip-types scripts/competitive/landscape-cli.ts`.

0. **Claim** a DISCOVERY issue (file "Competitive run, <month>" if none).
1. **Measure.** First bring `scripts/competitive/ledger.json` up to date from Linear: each card's ruling, and whether its issue started or shipped. Then `CLI measure <scratch>` (a full run adds `--since <last run>`, its own `since`) and read `MEASURED.md`.
2. **The PM points it,** in one message: the last cards graded, the about 20 core rivals (`core: true` in `watchlist.json`) to confirm once and then only when they change, and up to three owner problems to chase. Unattended, use the last run's and say so.
3. **Usage.** Read only and counts only, the lead alone: how often each AI feature ran, ever and in 30 days, to `<scratch>/usage.md`.
4. **Run** `Workflow({ scriptPath: '.claude/workflows/landscape.js', args: { issue, date, scratch, repo, questions, core, lastRun, listings } })`, `listings` being the `read/listings-*` files. A lane that failed runs again with `only`. Save the codes and run `CLI codes <scratch> <codes.json>`; read again any feature where the text search disagrees.
5. **Judge, alone.** Every BROKEN claim goes; every NARROWED one is rewritten as the skeptic put it. Search Linear before any card: work already filed is a gap's `next`, never a new card. An own app finding that delays or softens a warning is filed as `Live harm` today. At most ten cards, two decisions a card and three calls in all.
6. **Write** `scripts/competitive/runs/<date>.json` (`Run` in `run.ts`), commit `snapshot.json` and `coding.json` as `snapshots/<date>.json` and `features/<date>.json`, and add each card to the ledger. `CLI check <run>` until it is clean, then `CLI print <run> <scratch>/page`: the page and the brief. Look at it at phone and desktop width, make it an Artifact, put its link in the run and print again.
7. **Stop** for rulings: each card yes, no, or parked with a date, into the ledger. A yes becomes an issue holding the card's kickoff prompt. PR the run, then `/wrap`.
8. **`check`.** Open each line under "What moved". Report in ten lines or fewer: what matters and why, any card it changes, and every card the grade lists as due. Commit the snapshot. If nothing moved, say only that.

**Rules.** No page opened, no claim. "Not stated" is not "absent". Common is not wanted: a count sits beside what owners say. AI starts from what ours was used for. Everything in `clinical-guardrails` binds a card. Keep the newest snapshot and any a run names.

$ARGUMENTS
