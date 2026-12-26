# The competitive run, December 24: our own app leaves too much unsaid

**Date:** 2026-12-24
**One thing:** P4 L1 — Leading vs lagging indicators: a count of what the machine did is not a count of what reached the owner · check: pending
**One thing (re-ask):** P6 L1 — Deciding to decide (from 2026-12-23, asked again on today's calls: medicine reminders have waited for a ruling since October 13; what has that wait cost that a "no" would not have?) · check: pending

**Outcome:** shipped via #1851 for [CUL-3363](https://linear.app/projectnyx/issue/CUL-3363). The second `/landscape` run, and the first one the workflow made end to end. Five cards, three calls, and an audit that found four new faults in our own app and more cases of two we knew. None of the nine faults December 23 found has been fixed yet. No app code changed, and nothing is ruled: the PM chose to merge first and pick what to build after.

## What the PM asked

`/landscape`, with nothing typed after it. So the run picked its own aim: the twenty closest rivals, and three owner problems from `docs/owner-voice.md`.

On December 25, after the message with the calls: two shells of projects in Linear to come back to later, for medication reminders and for sharing with family or a sitter, with the competitive research on each and a link both ways to [CUL-3363](https://linear.app/projectnyx/issue/CUL-3363). The three calls were not ruled in that message.

On December 26 (UTC), in reply to the same list: wrap and merge, then pick what to build in a follow up. So nothing is ruled. Still open are the three calls, thirteen ideas (twelve cards and vaccine dates; CR-8 is part of the first call) and four small rulings (the age check, two lines of wording, and a way to undo "My vet knows"). All thirteen cards read `open` in `scripts/competitive/ledger.json`, and the whole list, with a pick on each line, is on [CUL-3356](https://linear.app/projectnyx/issue/CUL-3356).

## What we found

- **Rivals barely moved.** Of 172 listings, four had a new version and one rewrote its text since December 23. A run the day after a run learns little about rivals, so this one's weight fell on our own app.
- **Our app stays quiet in places nobody had written down.** Each was run on the real code, and a second reader then tried to break it.
  - When a warning fails to load, Home says "No pattern right now" over the warning it already had: [CUL-3364](https://linear.app/projectnyx/issue/CUL-3364).
  - Signing out on one phone signs out the other, and what the other phone had not sent yet is erased: [CUL-3365](https://linear.app/projectnyx/issue/CUL-3365).
  - The vet report prints one protein for an approved treat whose ingredient list nobody read: [CUL-3366](https://linear.app/projectnyx/issue/CUL-3366).
  - The switch for the stronger vomit check also turns on a quieter rule for stool photos, before the check the October 2 ruling asks for is built: [CUL-3369](https://linear.app/projectnyx/issue/CUL-3369). The researchers missed this one. The fact check of the final message found it.
  - Two more ways a warning goes quiet, added to [CUL-3349](https://linear.app/projectnyx/issue/CUL-3349), and one more way the line about a second pet says less than that pet's own Home, added to [CUL-1792](https://linear.app/projectnyx/issue/CUL-1792).
- **Eating has almost stopped being recorded.** 1 of the last 99 meals says how much was eaten. In June it was 76%.
- **Table stakes:** we have 10 of the 14 most common tracker features. The gaps are medicine reminders, sharing, vaccine dates, and medicines that are not daily.

## Two ideas that failed their own test

The run proposed these, tested them on our own log, and dropped them.

- **A weekly eating question.** Replayed on our own record, it missed a bad day that a question at the moment of "Didn't eat" catches. The second call carries that one instead.
- **A second photo of an unclear vomit.** Of 23 reads that came back unsure, only 7 had a photo at all, so a better photo would rarely help.

## Eight things December 23 had wrong

Corrected in that brief as a dated §V with a pointer at each line.

1. "Wording on Signal cards, 1,138" counted rebuilds of Home. No AI sentence reaches Home today.
2. "Vomit photo read, 138" counted entries. 122 had a photo.
3. "Medicine log: have it" is true for daily medicines only.
4. "Works offline" is true only while the app is still open.
5. The stronger vomit check is 3 PRs, not 1. Its switch also carries the stool rule above, and a count of how often it says call comes first ([CUL-1439](https://linear.app/projectnyx/issue/CUL-1439)).
6. "On 8 of the last 7 days" was called louder, never quieter. In one narrow case it softens the ask by a step, for about a day, and the clock is only part of the cause. An older comment on [CUL-336](https://linear.app/projectnyx/issue/CUL-336) prompted the rerun: its own example was fixed on November 2, and the rerun found the case that is left.
7. "Ten rulings waiting" on sharing is nine. The price was ruled on November 29: all sharing is free, for good.
8. "The scheduler already exists" for medicine reminders. It exists for vet visits only, so medicine reminders are a build of about 3 PRs that copies its pattern.

## Two placeholder projects, December 25

Neither existed. Every project in Linear was checked, archived and deleted ones included.

- [Medication reminders](https://linear.app/projectnyx/project/medication-reminders-e316725a33a3). It starts with the third call on this run's page.
- [Shared with family or a sitter](https://linear.app/projectnyx/project/shared-with-family-or-a-sitter-69f524b4a48b). It starts with a fresh check of October's draft, then nine open briefs on [CUL-1935](https://linear.app/projectnyx/issue/CUL-1935).

Each has the research, what already exists, what to settle first, and the milestones Decide, Build and Found along the way. Status Backlog, no priority. No issue was moved into them, because a round waiting on the PM inside an unstarted project drops off the PM's queue count.

Two fact checkers read both drafts against the sources, and 24 of the 91 lines they checked needed a change. The work also showed five lines on this run's own page that were wrong or missed a limit. All five are fixed there and in the brief:

- Nine sharing briefs wait, not ten.
- Reminders are not our widest gap. Of the 107 trackers we compared, 61 remind owners about some kind of care, and at least 40 of those name medicine. 49 let a second person in, and we have none of that.
- 29 reviews complain of reminders that misfire, but only 7 are about trackers owners keep themselves.
- None of the 78 sharing reviews we could read asks for roles. The page said one mentions them.
- Medicine reminders would copy the pattern of vet visit reminders. They would not run on the same scheduler.

## What was built

- **The run:** `scripts/competitive/runs/2026-12-24.json`, its snapshot and its feature codes, the page [Competitive landscape, December 24, 2026](https://claude.ai/artifact/GFb3kfUv2xs261JQ4BPRR7), and the brief `docs/culprit-competitive-landscape-2026-12-24.md`.
- **The workflow, three gaps closed** (`.claude/workflows/landscape.js`): the audit of our own app now asks the run's owner problems of our app too, and runs the last run's faults again to see which still fail. Every researcher reads the last run's brief before starting. All three have tests, each proven by breaking the code.
- **The page:** issue numbers no longer break across two lines, and each one is now a link on the page, in the brief and in the kickoff prompts. With tests.
- **The watchlist:** six rivals this run met for the first time: PetPill, LuckyPaws, PetDiary, MeowMemo, Uchinoko Kiroku, WellWhisker.

## How it was checked

Seven agents: five researchers, one coder for the listings, one skeptic. The skeptic attacked 25 claims from the claim and the link alone: 8 held, 16 were narrowed, 1 broke and was dropped. The brief's table shows 26 and 2 broken, because the fact check on December 25 found and dropped one more. The cards carry the narrowed words.

The lead then rechecked by hand every number about our own app, and reread each issue a call rules on. That changed all three calls: the first rules on four things, not three; the second is one question on "Didn't eat" and reaches owners only after the stronger vomit check and the weight warning; the third changes four August rules and a line in Settings, and it names where Dr. Chen disagrees.

Three fresh readers then read the pull request, the message to the PM, and its facts. All three failed the first draft. The fact check alone listed 26 corrections, and the lead opened the source of each one before changing a word. The largest is the stool rule above. Some of what the two December runs had written in Linear was wrong as well, and each is corrected on its own issue: [CUL-1902](https://linear.app/projectnyx/issue/CUL-1902), [CUL-1414](https://linear.app/projectnyx/issue/CUL-1414), [CUL-1541](https://linear.app/projectnyx/issue/CUL-1541), [CUL-1753](https://linear.app/projectnyx/issue/CUL-1753), [CUL-3350](https://linear.app/projectnyx/issue/CUL-3350) and [CUL-336](https://linear.app/projectnyx/issue/CUL-336).

On December 26 two fresh readers read the finished pull request and passed it. They also found small slips, and all of them are fixed: two counts that disagreed between files, one December 23 line with no mark on it (item 8 above), a few sentences here that a later reader would misread, and two behaviours no test held.

The page was read at desktop and phone width with every fold open and closed. No rival app was used. Nothing was tried on a phone.

## Limits

- The usage counts come from one active household. Zero means untested, not unwanted.
- The table stakes count what a listing says. A listing that says nothing counts as no.
- Do not print `docs/culprit-competitive-landscape-2026-12-23.md` from its data again. That would drop its corrections.
- The run's one stop asked for about twenty rulings at once, and none came back in it. The next run should ask for fewer.
