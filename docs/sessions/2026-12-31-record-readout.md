# 2026-12-31 · Record, the first whole project on one go: the readout

**Date:** 2026-12-31

**Outcome:** shipped via #1996. The readout is § 11.10 of `docs/dispatch-retro-2026-12.md`. [CUL-3227](https://linear.app/projectnyx/issue/CUL-3227) stays open: four of its lines cannot be answered yet.

The PM asked for the full readout before Record's phone check and launch, so the launch result is written as pending.

## What it says

Building works and stopping does not. 20 core pieces took 21 and a half hours, then 98 fixes followed. Two thirds of those fixes touched no Record file, and 118 of the 149 finds came after the core was built. The PM's word was needed on 95 of 118 merges and was never a no. The PM ruled on all three the same day: finds are fine while they move fast, merges that leave nothing quieter should not need the PM, and Record goes to the phone build. Finds on Record were fixed in a median of 4.9 hours, against 12.8 on Links. The merge rule would save at most 12 to 29 of the 95 asks. The PM then asked for half of all merges and said yes to four changes, filed as CUL-3706 to CUL-3709 under CUL-3705. The slow finds build is CUL-3704. With CUL-3703, all six are rows 08 to 13 on the Workflow v3 page, in the milestone "6 · Merging without the PM".

## How it was read

- All 12,436 messages of the Record dispatcher, back to its first.
- The checks and the description of all 121 changes merged in the window. `scripts/dispatch/numbersCli.ts` gave the same green to merged times and the same count of who said merge.
- 15 of the sessions it started, whole: four where the merge was typed, eight at random, three that had asked something.

## Corrected on the way

- The first count said dispatch read its rules first after 39 of 77 shortenings. It had missed the reload that hands them over whole. The answer is 64.
- "The second look rarely passes" was half the story. Of 15 that passed, one merged itself, because the gate stops on any harm left over, whoever caused it.

## Left

- The native change that waits, the five mornings (January 4), what is unused (January 11), and the launch.
- The small faults are one issue, [CUL-3703](https://linear.app/projectnyx/issue/CUL-3703).
