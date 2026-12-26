# Backlog groomer: the merge, the first live run, and two fixes it forced

**Date:** 2026-12-26

**Outcome:** v2 merged as #1850. Two fixes shipped via #1858 ([CUL-3381](https://linear.app/projectnyx/issue/CUL-3381)). The first sitting read 240 issues, and on the PM's `go` 86 of them moved.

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

The PM typed `Go on the list and merge` the same day.

- **86 issues moved**, each read back from Linear: 14 closed, 46 to *Not now*, 23 to the fix pack, 3 to *Before we ship*. Open issues went from 1,430 to 1,369. The undo files are on the grooming log.
- The list said 89. Three had been archived in September, and the pull still counted them as open. That is filed as a small fix.
- The Sunday run is scheduled (18:41 Chicago). It stops itself, changing nothing, if the repository is missing from the task.

The recommendation changed: skip the other four sittings, let the weekly run work through the rest, and put the effort into App Store 1.2.0. Fourteen finished or dead projects still wait for their leftovers to be sorted.
