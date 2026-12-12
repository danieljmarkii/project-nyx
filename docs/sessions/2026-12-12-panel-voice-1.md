# `/panel voice`, read 1: the voice file, from 2,034 real owner reviews

**Date:** 2026-12-12

A DISCOVERY session on [CUL-3166](https://linear.app/projectnyx/issue/CUL-3166), filed and claimed this session. Outcome: shipped via #1743. No app code, no schema, no deploy, no database write.

## What the PM asked for

`/panel`, with no mode. The protocol lets only one mode go first: `voice`, because a simulated owner's want counts only when a real owner's words stand behind it, and the file that holds those words did not exist. So this session ran `/panel voice`. That reads the PM's bare `/panel` as ruling D2 (a) on [CUL-3164](https://linear.app/projectnyx/issue/CUL-3164) by action; a comment there says so and a PM reply reverses it. D3 and D4 on that issue are untouched.

## What ran

- **Pre-registration first.** `docs/owner-voice.md` §1 (corpus, groups, codes, row rule, counting rules, the segment decision rule, the coding check) was committed and pushed as `bfdaeafd` before any review text was opened.
- **The fetch.** The public US App Store review feed for all 175 watchlist listings, up to 500 reviews each. 8,547 reviews came back. The request carried the app's id and nothing else.
- **The read.** 2,034 reviews read in full by one coder: every review of the 39 owner trackers that have any (1,305), the 2 pet reviews among 655 on human diaries, and the 727 of 6,443 clinic, shop, device and brand reviews that matched a record word.
- **The coding check.** One isolated agent coded a seeded 10% sample of group A (131 reviews) from a folder holding only the theme list and the sample. This is the round's one agent; the claim on the issue said zero.
- Raw reviews and the scripts stayed in the session scratchpad. The repository holds paraphrases, counts, apps and years, plus one line of codes per review in `docs/owner-voice/read-1-codes.csv` (no text, no names), so a later round can recount with one app held out.

## What it found

The file is `docs/owner-voice.md` v1.0: 111 rows (38 complaints, 46 praise, 27 wants), a heard once list, the segment check and the coding check.

- **The owner Culprit is built for first has almost no voice here.** 2 of 2,034 reviews state a diet trial or a restricted diet. 69 of the 108 owner trackers have no written US review, and they include most of the small apps nearest Culprit.
- **The loudest complaints are about reaching the record at all:** login (201), things that do not work (205), broken by an update (39), lost data (33). Data put behind a new paywall is 19 reviews from two events, small and uniformly angry.
- **Trackers are praised for shared care, not insight.** In group A: reminders 116, who fed or dosed the pet 87, food 75, medication 74, weight 64. Taking the record to the vet 46. Seeing a change over time 24. Finding what sets a problem off 4.
- **All four guessed segments are shown** by the pre-registered rule (3 reviews on 2 apps): records and reminders 21 on 8, puppy or healthy journal 81 on 15, senior pet 43 on 21, three or more pets 48 on 18. Six situations the protocol does not list were stated; the largest are mid-incident with the vet shut (22) and acute illness or surgery recovery (17).
- **The coding check says every count is a floor.** The two coders agreed on what a review was about in 82 of 84 and on the exact set of needs in 46 of 84, and the difference ran one way: the second coder credited more needs per review (67 assignments to 12). Sixteen themes are marked *loosely coded*, among them symptoms, seeing change over time and finding what sets it off.

## What broke, and what was fixed

- The first draft of §2 and §4 carried five wrong figures and three wrong paraphrases written from memory of the read (the count of unread apps with reviews, the one-sided disagreement counts, group totals quoted as tracker totals, the count of coded reviews, and three heard once lines). Each was checked against the data and corrected before the commit.
- Two short phrases lifted from reviews had slipped into rows as quotes. They were reworded: the repository is public and holds no raw review text.
- PetDesk, a clinic's booking app, landed in group A by the pre-registered listing rule and is 500 of its 1,305 reviews. The rule was not changed after the fact; §2.0 states it, every row names its apps, and §4 gives the tracker figures.

## Decisions

No kept decision was taken. Two team calls, both logged on the issue: situations beyond the protocol's ten were recorded when a review stated them; and the second coder was given the theme list in a bare folder, not the voice file itself.

## For the PM

- The file is ready for a simulated round to draw on. `docs/panel-ledger.md` is created by the first simulated round, not by this one.
- Proposed edits to `docs/synthetic-testing-protocol.md` §8, **awaiting PM approval to write**: mark O3, O4, O5 and O6 as shown by voice read 1 in place of "a guess"; and decide whether any of the six stated situations becomes a seat.
- D3 and D4 on [CUL-3164](https://linear.app/projectnyx/issue/CUL-3164) are still open.

## Not done

- No simulated owner ran. No Gap list exists yet: a Gap needs a simulated want, a voice row behind it and a verifier's check of the product.
- Google Play, Reddit and Facebook groups are still out of reach from here, so there is still no thread-level voice from an owner in the middle of a trial.
