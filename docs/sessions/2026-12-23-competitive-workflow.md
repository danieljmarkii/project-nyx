# Competitive research, rebuilt: four passes graded, the new run built, and its first results

**Date:** 2026-12-23
**One thing:** P6 L1 — Deciding to decide: a question left open costs something every week, and a no or a date is cheaper than silence · check: pending
**One thing (re-ask):** T5 L1 — A stored answer carries a use by time (from 2026-12-22: a cat is checked at hour 20 and the answer is stored as good for a full day; her owner logs nothing and opens the app at hour 30; what does Home show?) · check: pending

**Outcome:** shipped via #1848 for [CUL-3346](https://linear.app/projectnyx/issue/CUL-3346). The competitive run is now a command, `/landscape`, with the audit of our own app as a fifth researcher (W-1, ruled "Build with the audit"). Its first run is in, and its headline is ours: Home stops warning while a pet is still unwell. No app code changed.

## What the PM asked

Review the competitive landscape workflow and its last three or four outputs, then find ways to markedly improve it: how others run research agents, better designed pages and files, and an emphasis on quick wins, table stakes, adjacent products and AI, in a shape that turns into a kickoff.

## What we found

- **The passes find bugs, not features.** Of 88 core recommendations since June, 23 shipped for any reason, 5 because a pass said so, all bug fixes. Medicine reminders, household sharing and data export were each named three times.
- **There was no written workflow.** Each pass was typed from scratch. The only reusable parts are the scripts in `scripts/competitive/`.
- **More agents was the wrong direction.** Measured studies this year show fact support falling as searching rises, and agents citing pages they never opened.
- **The AI gap is use, not building.** Eight AI features written, two ran in the last 30 days.
- **Three things no pass had caught:** vaccine dates (50 of 106 trackers keep them, we do not), the visit summary calling its model in a way that model rejects, and PawBeat.

## What was built

- **`/landscape`** (`.claude/commands/landscape.md`): one command that runs every step and stops once, for the PM's yes or no on the cards. A separate monthly mode and a stop partway through were built first and cut on December 24, when the PM asked for one command. The lanes and the skeptic are `.claude/workflows/landscape.js`.
- **The measuring** (`scripts/competitive/`): reads every listing by its store id, compares with the last snapshot, counts who states which feature, checks a run file before it can print, and prints the page and the brief from that one file. The ledger keeps every card's ruling, so the next run opens by grading this one.
- **The first run:** [Competitive landscape, December 2026](https://claude.ai/artifact/MGXMYanHnJtZTB6GiR9wt2), brief `docs/culprit-competitive-landscape-2026-12-23.md`. Eight cards, 13 findings about our own app, three calls.
- **Why it works this way:** [Competitive research, rebuilt](https://claude.ai/artifact/V6TT47kE6jrV717HRVg71r) and `docs/culprit-competitive-pilot-2026-12.md`, with three evidence files in `docs/research/`.

## What the first run found in our own app

Each was run on the real code, twice, with the unreleased switches off and again with all of them on.

- **A steady problem goes quiet.** Loose stool, itch or skin trouble logged every day gets a warning, then "No pattern right now" on days 14 to 21. Half eaten meals are flagged for about two weeks, then nothing. Low energy is never mentioned. Filed as [CUL-3349](https://linear.app/projectnyx/issue/CUL-3349).
- **Ten vomits in a day gets "worth booking a vet visit soon".** Our stronger check says call now. It is built and off for everyone but one account. Filed as [CUL-3350](https://linear.app/projectnyx/issue/CUL-3350).
- Days are counted in UTC on Home too, so an owner in the Americas can read "8 of the last 7 days" (comment on [CUL-336](https://linear.app/projectnyx/issue/CUL-336)). The onboarding sample says a line the app refuses to write ([CUL-1686](https://linear.app/projectnyx/issue/CUL-1686)). The store text says each pet keeps its own foods; the Foods tab is one list ([CUL-560](https://linear.app/projectnyx/issue/CUL-560)).

## How it was checked

Five research lanes, then the main claims were re-opened at the source: the accuracy papers, the visit study, the app feature studies, the flare-time paper, the asthma guidance, and each listing a card leans on. That changed four things: Ask has 50 messages, not nine; the guidance covers seven products, not eight; vet visit reminders already ship, so the gap is medicine only; and four apps recorded on December 12 as having no reviews do have them, because Apple's feed returns empty pages while reporting success.

For the first run, a skeptic attacked 18 claims about rivals from the claim and the link alone: 9 held, 9 were narrowed, none broke. The cards carry the corrected words, and the two scan files carry them in a dated §V.

The first run was made by hand in this session, one agent per lane, with the same prompts. The five lane workflow file has tests on a fake runner and has not yet been run end to end. No rival app was used, nothing was tried on a phone, and no live call was made to the visit summary.

## Faults fixed in our own scripts

Apps were keyed by name, so two called PetLog collided; they are keyed by store id now. Apps were looked up one at a time; now in one batch. The review reader stopped at the first empty page and called it none; it now reads on and prints a warning when a sample is not whole.

A code review of the build then found ten more faults, all fixed with tests. The one that mattered: an empty reply from the store printed every rival as gone and dropped it from every count. The script now asks again past its cache, and stops if a long list stays short. Replayed with a planted empty reply, it recovered the true count.

## Correction along the way

- The May feeding brief said dogs flare at a "median 12 hours; 98% within 7 days". The paper says half by day 5 and 90% by day 14. Corrected in the frozen-brief way. The app and the report never used the wrong figure.

## Found, not fixed

`CLAUDE.md` still sends sessions to the June landscape for feature positioning. Pointing it at December's needs that file added to the merge gate's protected list (`scripts/steward/selfMerge.ts`) in the same change, so it is logged on [CUL-3113](https://linear.app/projectnyx/issue/CUL-3113) and left out of this docs PR.

## Left for the PM

1. How Home holds a warning while the pet is still unwell: [CUL-3349](https://linear.app/projectnyx/issue/CUL-3349). Recommended next build.
2. Switching on the stronger vomit check: [CUL-3350](https://linear.app/projectnyx/issue/CUL-3350).
3. Yes, no or later on the other seven cards: [CUL-3356](https://linear.app/projectnyx/issue/CUL-3356). CR-1 is recommended first.
4. Vaccine dates in or out: on [CUL-1902](https://linear.app/projectnyx/issue/CUL-1902).

The merge gate holds this PR, because it adds a command and corrects research briefs. The PM was shown the held files and then typed the merge on December 24.
