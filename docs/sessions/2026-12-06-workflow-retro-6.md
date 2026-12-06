# Workflow retro 6: Workflow v2 read after the Correct the visit pilot, and milestone 6

**Date:** 2026-12-06
**One thing:** P2 L1 — A merge you can undo in one step is a two way door; spend your word on the one way doors · check: pending

Shipped via #1658. Closes CUL-2932 (retro 6) and CUL-2889 (PR-33, the pilot's readout). DISCOVERY: the deliverables are in Linear; this record is the only file.

## What the PM asked

A retrospective on Correct the visit, read through Workflow v2: the project that let a vet visit be corrected was also the first real run of the new workflow. The PM framed the product miss in one line: "There should never be fields in the app that can only be seen for a limited time AND aren't editable." Then, on learning that the workflow had held every row: "I want workflow v2 to handle a lot of what I already rubber stamp manually. That means.. any path containing a clinical or privacy surface should work w/ v2 as well!"

## What the numbers showed

Measured from the pilot's sessions, PRs and Linear trail (2026-11-29 to 12-03; read 12-03 to 12-06):

- **4.6 typed PM inputs per merged row** (125 over 27), plus 51 permission clicks. Plan gos 28, merges 27, status or nudge 17, picks 13, rulings 8, retypes 7, scope 6, applies 4. Only 18 of 125 were the decisions the kept list exists to protect.
- **0 of 28 PRs merged themselves.** One row (its PR-09) ran with no PM word in its session.
- **Median 2.2 hours from green to merge**, 19 of 27 over an hour, against about 6 minutes in retro 5.
- **1.8 findings per merged PR** against 1.4, and the chains did not converge: sign out, the stale second phone, the eating row.
- **Forecast 13 rows; actual 15 rows plus 13 fix PRs**, with its PR-08 cut by the circuit breaker. No rollbacks.

The cause is one design choice. `scripts/kept/kept.ts` reads clinical and privacy by file name, and `scripts/steward/selfMerge.ts` reused that list to decide merges. Every Correct the visit file matched a stem (vet, care, read, look, med, pet, sync, record), so every row was kept, every plan waited, and the gate held every merge. The machinery worked as built. One list was answering two questions: which decisions are the PM's, and which merges are.

## What was ruled

The PM typed "go a, in place":

- **A12 · decisions and merges split.** The kept list still rules decisions. A plan stops only on a real fork (clinical, privacy, taste, scope). A merge holds on a failed, broken or missing review, a file outside the plan, the gate's own files, a migration or the 1.2.0 checkpoint, not on a file name. The PM keeps rulings, scope, `apply`, the device pass and the 1.2.0 pause.
- **A13 · the ship bar reads AND.** A finding is fixed now only when it is a regression or hits one owner on one phone in a normal week, and it loses data, leaks data or drops a warning. The 2026-10-22 OR let every two phone race through, because any race can lose data.
- **A14 · in place.** The fixes land as milestone 6 on Workflow v2, not a new project.

## What was filed

Milestone 6, *Product rows run themselves*, on Workflow v2:

| PR | Issue | Row |
| -- | -- | -- |
| 36 | CUL-2993 | The replay: the pilot's 28 PRs through the candidate rule, before it is built |
| 37 | CUL-2994 | Self merge opens product paths, with holds on a failed review and a file outside the plan |
| 38 | CUL-2995 | A plan stops only on a real fork |
| 39 | CUL-2997 | Project go launches kept rows |
| 40 | CUL-2996 | The ship bar reads AND |
| 41 | CUL-2998 | Pilot 2, read against pilot 1's numbers |
| 42 | CUL-2992 | Cap findings per row (moved in; ruled 12-04) |
| 43 | CUL-2926 | The preflight reads the house's page style (moved in) |
| 44 | CUL-2903 | A child stuck on a permission prompt tells the dispatcher (moved in) |
| 45 | CUL-2927 | Auto proof bound to the dispatcher (moved in) |

The page gained the rows, rulings A12 to A15, two critical paths (the `dispatch.md` lane PR-40 → PR-38 → PR-45 → PR-39 → PR-41, and PR-36 → PR-37 beside it), never at the same time lines, pilot 1's numbers beside the baselines, and a shorter *What the PM does*. The first wave is PR-36, PR-40 and PR-43. The Board is left for `/dispatch Workflow v2` to regenerate.

Outside the milestone: the way back rule (CUL-2999, on `Waiting on PM` for whether it becomes a design principle) and a quieter run (CUL-3000, parked: per run status updates, teach checks during a run, Linear write prompts, a scheduled check sent to a retired dispatcher).

The retro and the readout are one comment on CUL-2854, where both issues asked for them.

## The run plan, as the page now reads

Wave 1 is PR-36, PR-40 and PR-43, which share no file. Then two lanes, one row at a time: the gate lane (PR-36 → PR-37) and the `dispatch.md` lane (PR-40 → PR-38 → PR-45 → PR-39 → PR-44 → PR-42). PR-39 also waits on PR-37 and PR-43; pilot 2 waits on PR-39, PR-40 and PR-44. The page first named PR-36 → PR-37 → PR-39 → PR-41 as the critical path; the `dispatch.md` lane is longer, so the line was corrected before the wrap.

One team call, logged on CUL-2904: PR-30b drops its `merge-check.sh` part, which PR-37 now owns, keeps `/kickoff` and `/wrap`, and runs after PR-40.

## A correction made in session

Early on I said only three milestone 6 rows edit the gate. That was wrong: almost every row edits `.claude/commands/dispatch.md`, `scripts/dispatch/` or `scripts/steward/`, which are the gate's own files, so each needs the PM's plan go and merge under the hold A12 keeps. That is about 18 touches for milestone 6, which is the cost of changing the rules that guard the rules.

## Still the PM's

- `Done means (rows):` and the forecast on the Workflow v2 page, drafted on CUL-2932: add 36 to 41 and 43 to 45, forecast 10 rows.
- CUL-2999's brief: the way back rule as a design principle, recommended (a).
- Pilot 2's project, before PR-41.
- The PM's own thoughts on Correct the visit, offered at the start and not yet given.
