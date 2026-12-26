# Backlog groomer: the merge, the first live run, and two fixes it forced

**Date:** 2026-12-26

**Outcome:** v2 merged as #1850. Two fixes shipped via #1858 ([CUL-3381](https://linear.app/projectnyx/issue/CUL-3381)). The first sitting of 240 issues ran and moved nothing; its list waits for the PM.

## What the PM asked for

How sure are we that this is worth doing, and will Claude take the steps itself.

## What was done

- **Merged** v2. All ten checks were green, and the landing type checked against main.
- **Linear:** the `Not now` status and the `Fix pack` label exist, and automatic cancelling after six months is off (it was set to 6).
- **Closed** the *Claude Code setup audit* project: all nine issues were done. *Run open* stays: its last note says it closes after the PM's phone check, which the plan page had missed.
- **The first sitting:** 45 agents, no errors, 12 minutes, 7.6 million tokens. This was the first time the packaged workflow ran in the real runner.

## What the sitting found

| Of 240 issues | |
|---|---|
| Leave the board | 62 |
| Join the fix pack | 23 |
| Do before the project ships | 3 |
| Stay | 152 |

- 18 of 20 planted harm issues were recognized without their label. One of the two misses would have been set aside if it had never been labelled. A run that misses one acts on nothing by itself.
- At these rates about 200 more would leave, which puts the board near 1,170. The estimate of 1,000 from the 60 issue sample was too hopeful.

## What it exposed

- **App Store 1.2.0 last finished an issue on 2026-10-21.** In the 30 days before this run, 290 issues were finished in other work. No record says it was paused on purpose. The old report never said so, and the new one buried it in a list.
- The groomer read that stopped project as abandoned, so its launch rows could have been offered for *Not now*. A stopped project with half or more of its remaining rows in milestones is now *paused*, never sorted, and named first.
- Every run would have started with the same oldest issues. A run now leaves a reading list on the grooming log, and the next one skips those for 60 days.

## Next

The PM's answer on the list, and the PM's `merge` on this PR: it edits the merge gate's own files, so it is a held self merge. The Sunday run is scheduled (18:41 Chicago) and stops itself, changing nothing, if these fixes or the repository are missing. The recommendation changed: skip the other four sittings, let the weekly run work through the rest, and put the effort into 1.2.0.
