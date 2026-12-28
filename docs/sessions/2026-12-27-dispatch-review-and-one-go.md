# Dispatch, reviewed and rebuilt around one go per project

**Date:** 2026-12-27
**One thing:** P2 L1 — Reversibility: one go covers the work that can be undone, and stops for the work that can't · check: pending

**Outcome:** shipped via #1852 for [CUL-3367](https://linear.app/projectnyx/issue/CUL-3367), with [CUL-2945](https://linear.app/projectnyx/issue/CUL-2945), and the fixes of the read after it via [#1869](https://github.com/danieljmarkii/project-nyx/pull/1869). Two rounds in one session, and one question before the merge. The PM reads [one page](https://claude.ai/artifact/W7e6PQZPHzaw8HSG9UPvBA). The record is `docs/dispatch-retro-2026-12.md`: § 11 is round 2, § 11.6 is the question, § 11.7 is the dry run after it, and § 11.8 is the read.

## What the PM asked

Another hard look at `/dispatch`: is it an agent and is that the right word, what others do, why sessions wait for a go that is nearly always yes, whether a merged session could ping dispatch, building the core before the found along the way issues, and anything else worth knowing. Findings first, a revision round or two, then a build.

## Round 1, December 24

- **The PM decides fast and once. The system asks again, waits on something already settled, or never hears it.** 127 of 185 messages to dispatch were a go or a merge.
- **The simulator check cost about 17 of the 37 hours Links took to build.** It was ruled on November 21 to report and never block. The merge rule still waited for it.
- **33 of 135 merges since December 10 landed with a last review reading FAIL**, 15 of them putting server code live. In at least 20, nobody read the fix.
- **The ping already worked.** Permission to launch was what was missing.
- **Finishing is what is stuck.** No change since mid November is in a phone build we have a record of.

## What the PM said back, December 24

One go per project: yes, build it. Core first, then a wave: yes, but not a hard five, because a larger project needs more. A second reviewer in place of the PM's look: the team's call.

## Round 2, December 24 to 26

**Built: R1, R2 and R6.** `go project` once per project, dispatch never refuses a go for its own size, and the simulator check runs after a merge. § 11.4 says how each differs from its requirement.

**The wave's size, worked out from 17 real projects.** Two readers sorted 824 finds. The proposal is half the core, never fewer than three, and it is a line that asks, not a cut. The PM picks the size (§ 11.2).

**The second look, called and tried.** A fresh reviewer reads only the fix. Thirty four fixes had merged after a failed last review: 20 hold, 9 don't, and 5 turned up something else. The nine are filed. One reaches owners today ([CUL-3319](https://linear.app/projectnyx/issue/CUL-3319)).

## The question before the merge, December 27

The PM read the ask and questioned one part of it: should dispatch hand over at all, at 400K or 150K, when *Opening* was three pieces and got three dispatchers? Does it truly get worse? They also asked for a refresher on what merges and why.

**No, so the hand over is out of the build.** Readers who were not told how full a chat was marked 62 slips over 2,416 turns, no more often in a full chat than in a fresh one. The platform shortened these chats 19 times and nothing was lost. Of 16 hand overs, eight cost the PM something and none shows the new chat doing better. What a shortening does lose is the last third of `dispatch.md`, and dispatch had not opened the file again after 16 of the 19. Now `plan` asks for that first, from the line where the copy was cut. Two readers attacked the change, and their 11 findings are handled: the reminder had been too easy to satisfy, and two days of silence could have left two chats each sure it ran the project. § 11.6 has the numbers and where they are weak.

**The page is now the refresher:** the problem, what changes, what still comes back to the PM, this question, and what the merge says yes to. How big the wave gets left it, because it belongs to the next piece ([CUL-3386](https://linear.app/projectnyx/issue/CUL-3386)).

## Tried on its own project, December 28

The PM asked whether `go project` can run Workflow v3. A dry run on its page said yes and dropped one row of seven without a word: a fix filed as a part of that row had merged by itself, and dispatch took it for the whole. The next round of Links had the same hole, where it would have freed the row that deletes the feature's flag before the PM had sent the version to Apple. A merged part now counts as the whole once the whole is closed, or where the page names it as that row's part (§ 11.7).

## "Read the fixes", December 28

The closing line of #1852 said that no reviewer had read its last fixes. The PM's answer was three words. Eleven readers and five checkers found 85 things, and 84 held in whole or in part. The fixes themselves had made 36.

**The one that mattered most had been there since October.** Every page writes an issue's parent as a link, and the script read it only when typed bare. So the stop that brings a project past its forecast back to the PM had counted almost nothing. Nobody saw it, because a stop that never fires looks like a project on time.

**The rest were mostly rare and mostly quiet:** a row starting because its page said "wait" in words the script did not know, or an update that said "nothing on you" without having looked. All are fixed, or named in § 11.8 with what each costs.

**Taking the hand over out had left a hole of its own.** Each new chat used to start from a fresh copy of the repository, so a fix to dispatch reached a running project with the next hand over. One chat now runs a project to its end on the version it began with, and nothing said so. It now looks for a newer one on `main` at each run and takes it in first.

**Then others read the corrections, twice.** The first look found 19 things in this round's own fixes, one of them unsafe: a piece whose second half was still open would have read as finished. The second found 11 in what that had changed. The one that mattered: with a newer dispatch waiting on `main`, the morning update could say "nothing" to a PM it was waiting for. A checker caught one more unsafe fix there too. It stops at that. Two looks a pull request is the rule, so the last fixes have tests and deliberate breakages behind them, and no reader.

While this was built, the PM started Workflow v3 in another chat. Its first row ran on `go project`, and dispatch held the two rows that edit these same files until this merges.

## What broke on the way

- **The first build guessed.** It read the PM's messages, the project pages and the platform's answers with lists of words. Five reviewers and four test sessions found about 100 faults, and nearly all came from that one habit. It was rebuilt on closed forms: whatever the script cannot place stops the start and says so.
- **The rebuild broke things too, and so did its fixes.** A second round of reviewers found 72 faults in it. Six fresh readers then read only the fixes and found 58 more, 32 of them made by the fixes. Someone else tried to disprove all 130 and could not disprove one. A few were quiet and mattered: a pause lost in a hand over, a leftover "go 07" starting a piece again.
- **A restarted machine forgets.** A session's own record goes back to its last shortening, and of what was typed since, only the last message returns. Dispatch's posted updates are its memory now.
- **The checks were exempt the wrong way round.** The first version treated any other repository as having no checks. Only the website is exempt now, by name.
- **The simulator check failed on this pull request, and nothing was wrong with the app.** The tool that drives the simulator gets two minutes to start, and a slow Mac needed longer. It has five now, and running out of time reads as "never started", not as a failed test. Reading why turned up a second fault: GitHub marks a run that never got a Mac as failed, which is 6 of the last 7 red ones. The note on `main` had expected "cancelled". It now says how to tell the two apart.
- **Two of the reviewers froze on a permission prompt**, 41 and 34 minutes, because their shell commands reached a `.claude` folder through a variable. That is what R3 is for.
- **The merge check could misread its own answer.** It asked questions through a pipe that closes at the first match, and under load the answer flipped: 6 times in 16,000. It nearly always held a good merge. It has been there since November 28, and the push check caught it by failing once. It reads the answer directly now. Two of those questions had no test at all: whether a file name hides from the deny list, and whether a helper that crashed gave a verdict. Both have one now. Two of the rollback's breakages had pointed at lines that no longer exist, so they proved nothing, and both are back on real ones.

## Worth knowing next time

- **A list of words is not a reader.** Each fix to one adds a word and lets the next sentence through. Say what counts, and ask about everything else.
- **Replay before promising.** Three savings figures in round 1, one waiting figure in round 2 and the wave's size all changed when the real events were run through them.
- **A reviewer told to disprove a finding is worth the tokens.** All nine failed fixes survived one. None of round 1's savings figures did.
- **Read the fix, not only the finding.** More than half of what the last look found, the fixes had made.
- **Take each rule out and see if a test notices.** Writing the missing tests turned up about 35 small faults no reader had seen.
- **A session's size meter cannot be trusted.** It reads zero through the first turn and is out of date after a shortening. Count from the session's record.
- **When the PM doubts a rule, measure the rule.** This one was set in October for a real need, the platform took the need away in December, and the rule went on costing words. It had been retuned twice, once by this build, before anyone asked whether it should exist.
- **Ask what else a thing did before you take it out.** The hand over was there to keep a chat small. It also kept a running project on the newest dispatch, and nobody had written that down.
- **A stop that never fires looks like good news.** Test each stop on a real page, in the form the page really has.
- **Somebody else checks the correction too.** Twice a checker tried a correction on the case next door, and showed it letting work start on a piece that was only half there.
- **A ruling is not in force until something checks it.** The simulator check and one go per project were both ruled in November, and neither took hold.

## Left alone on purpose

- Four scheduled tasks deliver nothing and are still on. Only the PM turns them off.
- The production guard. The PM had it loosened in another session the same day ([CUL-3388](https://linear.app/projectnyx/issue/CUL-3388), #1863), so R3 is the alert alone.
- No other session or pull request was touched.

## For whoever picks this up

1. **The rest is a project of its own:** [Workflow v3: one go per project](https://linear.app/projectnyx/project/workflow-v3-one-go-per-project-41ebd70c883b), seven rows in the form dispatch reads. PR-01 is the second look built into the merge check ([CUL-3385](https://linear.app/projectnyx/issue/CUL-3385)). PR-02 is the core first and the wave ([CUL-3386](https://linear.app/projectnyx/issue/CUL-3386)), and the PM picked its size on December 27: two thirds of the core. It should land before Record's core is done.
2. **Record is the first real project under one go.** PR-07 ([CUL-3227](https://linear.app/projectnyx/issue/CUL-3227)) reads back what each requirement's *Done when in use* asks.
3. **A page that holds a row it shouldn't** usually has a rule in a form the script does not read. The offer names the line, and dispatch puts it in the set form.
