# Competitive research, rebuilt: four passes graded, a new run proposed, a working sample

**Date:** 2026-12-23

**Outcome:** discovery for [CUL-3346](https://linear.app/projectnyx/issue/CUL-3346). Three rulings wait on the PM (W-1 to W-3 in `docs/culprit-competitive-pilot-2026-12.md`). No app code changed and the command is not built.

## What the PM asked

Review the competitive landscape workflow and its last three or four outputs, then find ways to markedly improve it: how others run research agents, better designed pages and files, and an emphasis on quick wins, table stakes, adjacent products and AI, in a shape that turns into a kickoff.

## What we found

- **The passes find bugs, not features.** Of 88 core recommendations since June, 23 shipped for any reason, 5 because a pass said so, all bug fixes. Medicine reminders, household sharing and data export were each named three times.
- **There was no written workflow.** Each pass was typed from scratch. The only reusable parts are the scripts in `scripts/competitive/`.
- **More agents was the wrong direction.** Measured studies this year show fact support falling as searching rises, and agents citing pages they never opened.
- **The AI gap is use, not building.** Eight AI features written, two ran in the last 30 days.
- **Three things no pass had caught:** vaccine dates (50 of 106 trackers keep them, we do not), the visit summary calling its model in a way that model rejects, and PawBeat.

## What was made

- The page: [Competitive research, rebuilt](https://claude.ai/artifact/V6TT47kE6jrV717HRVg71r), source `docs/culprit-competitive-pilot-2026-12.html`.
- The brief with seven cards, each ending in a kickoff prompt: `docs/culprit-competitive-pilot-2026-12.md`.
- Three evidence files in `docs/research/`: practice, adjacent products, AI features.

## How it was checked

Five research lanes, then the main claims were re-opened at the source: the accuracy papers, the visit study, the app feature studies, the flare-time paper, the asthma guidance, and each listing a card leans on. That changed four things: Ask has 50 messages, not nine; the guidance covers seven products, not eight; vet visit reminders already ship, so the gap is medicine only; and four apps recorded on December 12 as having no reviews do have them, because Apple's feed returns empty pages while reporting success.

Not done: no skeptic pass on the sample, no rival app was used, no live call to the visit summary.

## Faults found in our own scripts, not fixed here

`scripts/competitive/` keys apps by name, so two apps called PetLog collide; it looks apps up one at a time; and the review reader stops at the first empty page. All three belong to the first build row if W-1 is yes.

## Correction along the way

- The May feeding brief said dogs flare at a "median 12 hours; 98% within 7 days". The paper says half by day 5 and 90% by day 14. Corrected in the frozen-brief way. The app and the report never used the wrong figure.

## Found, not fixed

`CLAUDE.md` still sends sessions to the June landscape for feature positioning. Pointing it at December's needs that file added to the merge gate's protected list (`scripts/steward/selfMerge.ts`) in the same change, so it is logged on [CUL-3113](https://linear.app/projectnyx/issue/CUL-3113) and left out of this docs PR.

## Left for the PM

W-1 build the command, W-2 which card first, W-3 vaccine dates in or out. This PR waits for a typed `merge`, because it adds and corrects research briefs.
