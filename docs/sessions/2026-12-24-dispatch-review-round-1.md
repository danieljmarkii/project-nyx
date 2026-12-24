# Dispatch review, round 1: findings and a proposal

**Date:** 2026-12-24
**One thing:** none — round 1 of a review, and the findings page is the read this time

**Outcome:** shipped via #PRNUM for [CUL-3367](https://linear.app/projectnyx/issue/CUL-3367). Findings, requirements and three decisions. Nothing is built and nothing is ruled. The page the PM reads is [Dispatch review, round 1](https://claude.ai/artifact/W7e6PQZPHzaw8HSG9UPvBA); the record is `docs/dispatch-retro-2026-12.md`.

## What the PM asked

Another hard look at `/dispatch`: is it an agent and is that the right word, what others do, why sessions wait for a go that is nearly always yes, whether a merged session could ping dispatch, building the core before the found along the way issues, and anything else worth knowing. A research and requirements round, with a revision round or two before anything is built.

## What came back

- **The PM decides fast and once. The system asks again, waits on something already settled, or never hears it.** 127 of 185 messages to dispatch were a go or a merge.
- **The simulator check cost about 17 of the 37 hours Links took to build.** It was ruled on November 21 to report and never block. The merge rule still waits for it.
- **33 of 135 merges since December 10 landed with a last review reading FAIL**, 15 of them putting server code live. In at least 20, nobody read the fix.
- **The ping already works.** Permission to launch is what is missing.
- **A go was refused while this was being written.** On December 24 the PM typed the go dispatch had asked for. The 150K handover limit refused it, and a new session holds 279K before its first brief, so the replacement was refused too.
- **Fixes go ahead of the core because "live" counts the PM's own account**, and nothing says when to stop.
- **Finishing is what is stuck.** No change since mid November is in a phone build we have a record of. 133 of the changes since then touch the app.

## The proposal

One `go project` per project, the core first, one try at breaking it, one wave of fixes, ship. A second look at a fix replaces the PM's word on a failed review. Eleven requirements, three decisions, forecast 8 rows. `docs/dispatch-retro-2026-12.md` § 5 to § 7.

## How it was checked

Transcripts, pull requests, check runs and Linear, read directly. Eight reviewers attacked the first draft and four finished. Five more read the finished text, and the last three changed it most:

- The go in R6 was to be proven the way `auto` rows are. That check accepts only the word `auto`, only from a computer, so it would have refused the go.
- The harm list had lost wrong or corrupted data, and the December 6 rule that a rare problem waits.
- A safety fix in unreleased code could have waited with nothing holding the release.
- The first "try it today" line would have been refused on its second piece.

The write up's § 10 lists what else changed and what is still unproven.

## Worth knowing next time

- **A session's own size meter cannot be trusted.** It reads zero through the first turn and is out of date after the platform shortens a session. Count from the session's record.
- **A ruling is not in force until something checks it.** The simulator check, one go per project and the launcher were all decided, built or half built, and never took hold. Nothing said so.
- **Replay before promising hours.** Three savings figures were wrong until the same chain was replayed under each change.

## Left alone on purpose

No rule file, script, scheduled task, session or other pull request was touched. Five scheduled tasks that deliver nothing are still on, waiting for the PM's word. Grooming v2 (#1850) belongs to another session, and this plan comes after it.

## For whoever picks this up

1. The PM's rulings go in a dated "Rulings" section at the foot of the write up, never edited in place, and the page is republished at the same address as one proposal.
2. Issues already exist for four of the requirements: [CUL-3227](https://linear.app/projectnyx/issue/CUL-3227) (R6), [CUL-3228](https://linear.app/projectnyx/issue/CUL-3228) (R7), [CUL-3229](https://linear.app/projectnyx/issue/CUL-3229) (R3) and [CUL-3230](https://linear.app/projectnyx/issue/CUL-3230) (part of R4). Reshape those before filing new ones.
3. R6's plan starts with a second read of the standing go's code path. The reviewer assigned to it froze.
4. The merges whose last review read FAIL and were not read again are listed on [CUL-3367](https://linear.app/projectnyx/issue/CUL-3367), not here, because this repo is public. Reading them comes before any row. It needs no ruling, only the PM's word to start.
