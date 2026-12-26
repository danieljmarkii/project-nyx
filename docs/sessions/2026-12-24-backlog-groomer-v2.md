# Backlog groomer v2: three homes for a find, scored agents, earned autonomy

**Date:** 2026-12-24

**Outcome:** shipped via #1850 ([CUL-3355](https://linear.app/projectnyx/issue/CUL-3355)). Board tooling only, no app code. Nothing on the board has been moved.

## What the PM asked for

Rework grooming from scratch: health and its trend first, close what is no longer relevant, make every issue startable, right labels, unblock the PM's queue, and fix projects that stall at 70 to 80 percent. On 2026-12-23, after a first plan: keep finds but split them in two (real work before a project ships, medium work later), show what team autonomy looks like, make the agents state of the art, consider a weekly schedule, and ship this ahead of App Store 1.2.0.

## What was found

- **Health:** 1,417 open against 530 seventeen weeks ago. 1.21 opened for each one closed. 85% older than 30 days. 71 Live harm issues open over 30 days.
- **Finds:** about 21% of *Found along the way* issues were ever done, against about 59% of planned ones. That is the 70 to 80 percent stall.
- **The old groomer** was 18 steps and 56 KB, and mostly checked statuses that were never wrong (`docs/engineering-lessons.md` §P-23).
- **The PM's queue,** read against the code: of 54 questions, 4 need nobody, 29 have a clear team pick, 21 are truly the PM's. The first reader would have cleared 6; the challenger found two of those still open.

## What was built

- **Three doors** for a find: *Before we ship* (a milestone `/dispatch` offers as rows), `Fix pack` (a label `/sweep` builds first) and `Not now` (a closed status). An edge of an edge gets one line in the PR and no issue.
- **The run:** `scripts/groom/` pulls the board, prints the health card, chooses reads, decides and writes one batch. Agents live in `.claude/workflows/backlog-groom.js` as read-only `groom-seat`s: a reader, then a challenger who sees only the claim.
- **`linear.sh issue batch`:** every name resolves before the first write, the undo file is written first, and a broken run resumes.
- **Trust per kind of move**, granted in `autonomy.json` (all four ungranted) and judged by the board's own record.
- **A scored set:** 60 issues with checked answers. CI replays the last scored run through the rules and fails if the workflow file changed without a new one.

## How it scored

60 of 60 read. 0 of 9 harm issues moved, 8 of 9 seen by the agents alone. 0 of 15 removals wrong. 20 of 35 removable issues kept out of caution. The set was used once for development before this scored round, and the harm column's definition was corrected between the two.

## What testing on the real board changed

- 160 issues in Legacy Backlog read as planned work and would never have been looked at.
- The bar for *Before we ship* let nothing through. It is now "an owner meets it now and then or more, on the main thing the project ships".
- A safety label on harmless work kept it forever, silently. It is now offered to the PM by title.
- A code review found 12 defects, all fixed: the undo could drop an older link between two issues, a lost comment left a move with no record, a bad month aged out of the trust record, and questions could be closed by one reader's word.

## Known limits

- 15 removals is a small test: the true error rate could be near one in five.
- The answer key was checked by agents against the code, not by the PM.
- The workflow file was run seat by seat with the Agent tool. It has not run in the Workflow runner, and that is the first live run.
- After scoring, only the queue half of the workflow changed. The scored prompts were compared byte for byte before the hash was recorded again.

## Next

The PM's go: merge, create the status and the label, turn off Linear's six month auto close, a first sitting of 240 issues that asks before every move, close the 15 finished projects, and a weekly run.
