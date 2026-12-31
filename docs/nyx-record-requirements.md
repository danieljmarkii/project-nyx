# Record: Patterns and History on one page. Requirements

**Version:** 1.3 | **Last Updated:** 2026-12-31
**Project:** Linear, *Record: Patterns and History on one page* (alias *Record*). Discovery: [CUL-3316](https://linear.app/projectnyx/issue/CUL-3316).
**Design authority:** `docs/culprit-record-mockups.html`, round 3, **build ready**, viewed at https://claude.ai/artifact/Pqca7RHtvcEp98JKUWUszr. The repo file wins on divergence. The options the PM did not take are in git (round 1 at `973cf3fe0`).
**The Weight view** is drawn in `docs/culprit-weight-mockups.html`, round 1, which wins over round 3 for that view alone.
**Read with:** `docs/nyx-weight-log-requirements.md` (how a weight is logged, and who builds which part of the Weight view), `docs/nyx-history-v2-requirements.md` (the list, the row, the filters and every quiet state carry over unless §3 says otherwise), `docs/nyx-chart-standard.md`, `docs/nyx-daily-look-requirements.md` §8.

---

## 0. Decision record

### 0.1 PM rulings

| # | Ruling | Date, and the PM's words |
|---|---|---|
| **R-1** | **The History tab becomes Record**, and Record holds Patterns and History. | 2026-12-21. "let's pull the trigger on replacing 'history' w/ the concept of 'record'". |
| **R-2** | **No Trends / Entries switcher.** | 2026-12-21. "the switcher looks terrible". |
| **R-3** | **The job:** see if she's getting better, check recent days, find an entry. Vet prep is not a job of this page. | 2026-12-21. |
| **R-4** | **One page:** one chart that scrolls the list. | 2026-12-21. "I really like the 'one page' style approach. Let's lean into that one." |
| **R-5** | **The icons, the slider, entries that open, Earlier and Later, and notes in rows** stay as drawn. | 2026-12-22. "LOVE" on each. |
| **R-6** | **AI may read the notes on entries.** | 2026-12-22. "Yes absolutely". |
| **R-7** | **The written summary comes back, as a trial that can be killed.** | 2026-12-22. "attempt to bring it back and see if it's valuable. If we build it and it's not valuable then we can kill it". |
| **R-8** | **Weight always has an icon,** even before the first weigh in. | 2026-12-23. "I think we always show it". |
| **R-9** | **Weight lives here and leaves the profile** on the day Record opens for that account. | 2026-12-23. "let's go w/ your recommendation". |
| **R-10** | **The strip names every live warning,** most urgent first, not only the leading one. | 2026-12-29. "A, show every warning". Drawn at commit `202e5cf8e`, `docs/drawings/record-two-warnings.png`. |
| **R-11** | **When part of the Signal could not be read, the strip says so,** in Home's own sentence. | 2026-12-30. "CUL-3610 A". |

### 0.2 What these unseat

| Earlier ruling | What changes |
|---|---|
| CUL-1071 (2026-10-05): nothing on Patterns calls a model | R-7. The guardrails recorded with it still bind (§6). |
| Dashboard spec §8: Patterns is not a tab | R-1. |
| History spec §3.4, the week strip | Replaced by the chart. |
| Profile round P2 (CUL-1989): weight is said once, in the profile's card | R-9. It is said once, here. |
| History spec §3.11 and H-9, Noticed links out to Patterns | Noticed is a view here. It still prints no count of looks. |

### 0.3 Open, and the PM's

All three are on [CUL-3323](https://linear.app/projectnyx/issue/CUL-3323). Each holds only the rows named.

| # | Question | Our pick | Holds |
|---|---|---|---|
| **Q-1** | May AI write on the page of a pet with a safety warning? On 2026-10-07 (CUL-1630) the PM ruled that no model ever writes or rephrases a summary holding a safety clause. Nyx has a warning now, so under that rule the PM would never see R-7 on their own cat. | **A.** The warning stays in fixed words on top; AI writes underneath about everything else; a second check rejects a sentence that contradicts or softens it. Replaces the Oct 7 ruling for Record only. B keeps the ruling: no summary on that page. | PR-15 |
| **Q-2** | Does Ask keep reading notes? On 2026-11-29 (CUL-848) the PM ruled that it stops. | **Yes, with permission.** Record and Ask both ask first. Replaces the Ask half of that ruling. The other option: Record only, and Ask stops as ruled. | PR-17 |
| **Q-3** | Are round 3's new parts right as drawn: the warning strip (§4), go to a date (§2.3) and the count line (§2.4)? | **Yes.** | PR-04b, PR-09 |

### 0.4 Team calls (the PM can reverse any)

| # | Call | Lens, and the option not taken |
|---|---|---|
| **T-1** | **Two flags:** `record` for the page, `record_ai` for the AI. The page goes live without waiting on the AI, and turning `record_ai` off removes every trace of it. | Engineering. Not taken: one flag. |
| **T-2** | **The route stays `/history`.** Widgets already on phones open it. Only the title and the icon change. | Engineering. Not taken: a new route with a redirect. |
| **T-3** | **New screens live in `components/record/`** and import History's row, list data and sheets. | Engineering. Not taken: editing `HistoryList.tsx` in place, which two tracks touch. |
| **T-4** | **Sentences elsewhere that say *History* or *Patterns* change at go live,** in one row, not behind the flag. | Designer. |
| **T-5** | **A symptom earns an icon** after three entries, or one in the last 14 days, in the order it was first logged. The row never reshuffles. | Designer. Not taken: ranking by count. |
| **T-6** | **Chapters are dated by the app,** at vet visits and a trial's start and end. AI may only name them. | Data Scientist. Not taken: AI finds the breaks. |
| **T-7** | **Food changes are not chapter breaks in v1.** They are not recorded as events, so finding one is a guess. | Data Scientist. |
| **T-8** | **Noticed keeps its promise:** no AI on this page reads a look or a look's note. | Trust & Safety. |
| **T-9** | **No green, no arrow, no "better" anywhere.** A falling count is a number and its window. This closes CUL-805 for this page. | Dr. Chen. |
| **T-10** | **In the Weight view the chapter breaks step aside,** so the weigh ins sit together. They are about food and symptoms. | Designer. Not taken: breaks between three rows. |

---

## 1. The page, top to bottom

One scrolling list under a pinned block. The pinned block is the header, the view icons and the chart.

1. **Header.** The pet's name (switches pet when there are two or more) and search.
2. **Warning strip** (§4). Only when a warning is live, or part of the Signal could not be read.
3. **Written summary** (§6). Only with `record_ai` on and permission given. Tucks away when a view other than All is chosen or the list is scrolled.
4. **View icons** (§2.1).
5. **Chart** (§2.2), with its two line caption above and the chapter band below.
6. **Count line** (§2.4).
7. **Cards for this view** (§2.5).
8. **Entries** (§3), newest first, with chapter breaks between days.

The tab says **Record**, wears the thread icon, and answers a tap with the shipped tab motion (`components/motion/tabMotion.ts`).

---

## 2. The chart and its views

### 2.1 View icons

*All* first; then each earned symptom (T-5); then *Noticed*, *Weight*, *Eating*, *Medicine*, each only once it has an entry. **Weight is the exception: it is always there** (R-8), drawn as a small dashed ring until the first weigh in. With nothing logged at all the row is *All* and *Weight*. A single row that scrolls sideways, the last visible icon cut so the scroll is plain. One radio group for VoiceOver. At the largest text sizes the row becomes one button naming the view, which opens a sheet of the same list.

Coughs and sneezes share one view, as they do today. Choosing a view filters the chart, the count line, the cards and the list together. A pet switch returns to *All*.

### 2.2 The chart

- **Window:** 40 weeks, ending today. A longer record slides as the marker nears an edge.
- **A symptom:** one dot per entry, stacked by week.
- ***All*:** the first symptom as stacked dots; each further one as a labelled lane, one dot per week, larger for more; meals and treats as bars below.
- ***Noticed*:** one line per word marked, one dot per day marked, and a line of ticks for notes. **No number is printed** and a blank day is never called missed.
- ***Weight*:** each weigh in at its date with its value **beside the dot**, never across it where the marker would cover it, joined by a straight line. One weigh in is a dot and no line. **A weight typed at setup is never a dot.** ***Eating*:** meals and treats by week. ***Medicine*:** one line per medicine, one tick per dose.
- **Vet visits** are a hairline with a square cap. **Chapters** are a band under the chart; the one under the marker is solid.
- **A week with nothing logged at all is hatched,** in every view, so it can't pass for a quiet one.
- **Caption:** the chapter's name, then the week's count and dates (*6 vomits · Oct 18 to 24*). It says *no vomits logged*, never *no vomits*.
- It joins `docs/nyx-chart-standard.md` §4 in the PR that ships it. The exception it needs, counts read at the marker and not printed on every dot, is R-4 and R-5.

### 2.3 Chart and list move together

- Dragging the chart moves the list to that day. Scrolling the list moves the marker. Neither fights the other: the one being touched leads.
- A tap on a week goes to its last day.
- **Go to a date:** the caption is a button. The sheet lists today, the last two visits, a trial, and every month with this view's count.
- A drag never pages through every week on the way: it lands on the day under the finger when the drag settles, and shows the caption meanwhile.
- The thread from the marker to the list's spine follows both. With Reduce Motion it is still.

### 2.4 The count line

History spec §3.2 carries over whole, with one line added for a symptom view when there has been a vet visit:

> **70 vomits on 60 days** since May 14
> 6 logged in the 38 days since the last visit, 16 in the 38 before, 1 day with nothing logged

- The two windows are the same length. When the record doesn't reach back far enough, only the first is said.
- *N days with nothing logged* is said whenever it is true, in every view but Noticed.
- *Weight*, with one weigh in: *One weigh-in is a number. The next one draws a line.*
- Doses say *logged*, and how many were not recorded as given in full. Meals and treats are counted apart.
- A free fed bowl is named once: *Always available: …*. During a trial, the door to off diet foods sits here.

### 2.5 Cards for a view

| View | Cards |
|---|---|
| A symptom | **Time of day** (one dot per entry timed; found entries left out and counted in words). **Time since food**, for vomiting only, reading the shipped timing lane. |
| Eating | **Most logged foods** since the last visit. **Not finished:** refused, picked at, some left. *A meal with no mark isn't counted as finished.* |
| Medicine | **Last given**, one line per medicine. |
| Trial running | The shipped *Trial so far* card on *All* and *Eating*. |
| Weight | None. The chart and the list say it. |

A card with nothing to show is absent. Each card opens the deep screen that exists today (`app/insights/timing.tsx`, `trial.tsx`, `[metric].tsx`); those screens are unchanged.

---

## 3. The entries

- **The row, the runs, the gap lines, the duplicates rule, the time words and the photo rule** are History's (spec §3.5, §3.6), through the one shared row. A refused or unfinished meal never folds away.
- **Chapter breaks** sit between days: the dates, the plain name (*Before the trial*, *Since the last visit*), and counts. AI may supply a better name (§6.4). The Weight view has none (T-10).
- **In the Weight view each row says how far it is from the weigh in before,** in pounds to one decimal: *0.1 lb less than on Sep 16*, *0.2 lb more than on Jun 15*, *Same as on Sep 16*. The first says nothing. No percent, no arrow, no colour. These rows are the list of past weights; there is no other screen for it.
- **Notes** show as one quoted line, cut at a word (CUL-1172), once the note box says where a note goes (§5).
- **Search** covers foods, medicines, symptoms and notes; matches draw on the chart. The type sheet's other filters (*Photographed*, *With a note*, *With a video or link*, one course) and the window sheet stay, opened from search.
- **An entry opens** `app/event/[id].tsx`, which gains two things:
  - **Earlier / Later**, along the view it was opened from, with *4 of 70*. Opened from anywhere but Record, it walks the same type.
  - **Around it:** what was logged up to four hours before and after, same day. It states times and never a cause.
- **Back** returns to the same place, view and marker.
- **Text is 15 and 13,** one step up from History today.

---

## 4. The warning strip

- It shows **every live warning, most urgent first** (R-10), each in its own box and in **the app's own fixed words**, never a stored sentence, and each opens the entries behind it. That is every safety finding the Signal holds, those that say to call now or today first, then those that ask for less, then those the vet knows about, and last Home's warning that the gaps between episodes are getting shorter. It follows the same care state as Home, so the two never disagree.
- With several, or at the largest text, it keeps to half the page and scrolls inside that; an arrow under it shows there is more. Where that would leave the entries no room, the icons and the chart scroll away with them, as they do at the largest text.
- It sits above everything, in every view, and never tucks away.
- **No model writes, moves or rewords it.**
- **If part of the Signal could not be read**, the strip says so in Home's own sentence: "Couldn't read everything in Nyx's Signal just now, so this isn't an all-clear." It stands under every warning that could be read, never in place of one, and goes once the Signal is read in full (R-11).
- If the Signal was never read at all, the strip says nothing. In both cases the written summary does not show: AI never appears on a page whose warnings are unknown. Nor does it show beside a warning the strip has no words for, or while a gap warning stands: no summary has been written with one in mind.
- It fires no haptic.

---

## 5. Notes

- **The note box says where a note goes** at all three places one is written (`app/log.tsx`, `components/log/SimpleEventConfirm.tsx`, `app/edit-event.tsx`): *Printed on the vet report.* It must be true for the entry being written: a regular meal's note may not print today (CUL-1767), and there the cue says only what happens. When AI reading is on, it says that too. This is CUL-848's ruled cue and comes before notes show in a row.
- Notes in rows and in search never leave the phone.
- Looks' notes are a different field and keep every rule they have.

---

## 6. The AI trial (`record_ai`)

Three things, one switch: the **written summary**, **chapter names**, and up to four **notes on the chart**. The page is whole without them.

### 6.1 Rules

1. **The app counts; the model only words it.** Every number, date and name in a sentence cites a fact the app computed. A checker in code rejects the whole answer if any does not match.
2. **It never reassures.** No *better*, *improving*, *good news*, *nothing to worry about*, and no quiet stretch read as good. Fewer entries always comes with how many days were logged.
3. **It never claims a cause.** A food or medicine beside a symptom always carries *It doesn't show the food was the cause.*
4. **A refused or unfinished meal is never softened** to picky.
5. **Notes are quoted exactly or not used.** A quote is checked against the note it cites.
6. **Looks are never sent** (T-8).
7. **It is free** (Principle 7).
8. **If it fails, is rejected or is out of date, it isn't there.** The page shows its plain version, with no error and no apology.

### 6.2 How it runs

- A new Edge Function, `summarize-record`, in the shape of `summarize-visit`: consent, then flag, then pet ownership, then cap, then the model. Haiku class. The checker is the vet report lead's (`generate-report/aiLead/`), moved to `_shared` if it can be without changing the report.
- **Never a live call on open.** The page reads a stored answer. One is written when the facts changed and the stored one is older than a day.
- Stored in `record_summaries`, one row per pet, keyed by a hash of the facts. Row level security by the pet's owner; written by the server only; gone with the pet and the account. A withdrawn yes deletes it.

### 6.3 On the page

Set in serif, headed *Written by AI*, stamped with its date. Three or four sentences, then *Read the rest*. **Every number is a button** that shows the entries behind it, and the count shown always equals the number tapped.

### 6.4 Permission

Its own yes, asked on the page the first time, naming what is sent: counts, dates, foods, medicines, and the notes on entries. A no is kept and not asked again; *Settings, AI reading* changes it. The privacy policy and the App Privacy answers name it **before anyone but the PM has it**. Today's policy says raw log history is never sent, so this cannot go to others first.

### 6.5 Keep it or kill it

After the PM has had it for two weeks, one short look back:

- **Keep** if the PM can name two things it told them that the page didn't.
- **Kill** otherwise: `record_ai` off, the function, the table and the code removed in one row.
- **Kill at once** if any stored answer reassures, or contradicts the warning.

---

## 7. States

Drawn in the mock: nothing logged yet; day five; loading; couldn't load; no connection; a running trial with a bowl; no symptoms; longer than nine months; two pets; 320pt; the largest text; before yes to AI.

- **Nothing logged yet:** no chart, and the icon row holds only *All* and *Weight* (R-8). *Nothing logged yet* and what the page will do.
- **Weight, no weigh ins yet:** *No weigh-ins yet. Log one and Juniper's line starts here. The same scale each time works best.* and a **Log a weight** button, which opens the weight sheet.
- **Weight, only one typed at setup:** the number, and *From Juniper's profile. Log a weigh-in and the line starts here.* with the same button. It goes at the first weigh in.
- **Under two weeks:** the chart draws at its true width, starting where the record starts.
- **No connection:** everything but the AI and the warning comes from the phone. The last warning and the last summary read stay together, the summary stamped with its date; with no warning read, neither shows (§4).
- **Couldn't load:** *Couldn't load the record* and *Try again*. Never an empty list.
- **Every tap target is at least 44pt,** counting its hit area. In the mock the numbers in the summary, *Read the rest* and the caption are smaller; the build adds the area.
- **VoiceOver order** is listed in the mock. The chart is one adjustable: a swipe moves a week and speaks its count.

---

## 8. Engineering

- **`lib/recordViews.ts`, `lib/recordWeeks.ts`, `lib/recordChapters.ts`:** pure. Views and their order, weekly counts, the caption, chapter dates, the jump list. They read History's one population (`historyQueries`), never a second query shape, so the chart, the count line and the list cannot disagree.
- **Chapters:** a break at each exam and at each trial's start and end. Two breaks within 14 days merge into the later one. At most six; past that the oldest join as *Earlier*.
- **Doors:** all rows in `lib/historyDoors.ts` land on Record, plus the doors that went to Patterns. The widget's link is frozen (T-2).
- **Speed:** first paint from the phone within 300 ms on a two year record; the chart never re-renders while the list scrolls (the marker moves on the UI thread).
- **Guards that must cover `components/record/`:** `historyDoorways`, `historyV2Copy`, `dayRowOneWay`, `readState`, `haptics`, `a11yFocus`, `symptomLists`, `ownerFacingCopy`, `lookNotes`.
- **Flag off:** History and Patterns are exactly as today (C-36).

---

## 9. Acceptance criteria

**The page**
1. The chart, the caption, the count line, the day headers and the list agree for every view, on one fixture record (pure).
2. An icon appears at the third entry or at one within 14 days, and the order never changes when counts do. Weight's is there with no weigh in at all (pure).
3. A week with nothing logged is hatched in every view; a week with something logged never is (pure + component).
4. Dragging lands the list on the day; scrolling moves the marker; back from an entry restores view, day and position (component).
5. The count line's two windows are equal length, and the second is absent when the record is too short (pure).
6. Noticed prints no number and never says a day was missed (component + copy guard).
7. No string on the page says better, worse, improving, normal or good, and no colour depends on a count falling (copy guard + component).
8. A refused, picked at or part eaten meal is always its own row (existing test, over Record).
9. Earlier and Later walk exactly the entries of the view, in order, and stop at each end (pure + component).
10. *Around it* lists every entry within four hours on the same day and states no cause (pure + copy guard).
11. Every registered door lands where the registry says; the frozen widget link lands on its day (component).
12. Every state in §7 renders, at 320pt and at the largest text, with nothing cut off and every target at least 44pt (component + device).
13. With `record` off, both old screens equal today's (differential, with a non vacuity floor).

**The warning**
14. Every live warning is on the strip. The strip's words equal the Signal's own, in every view; no model output can reach it (guard).
15. With the Signal never read, neither the strip nor the summary shows. With part of it unread, the strip says so in Home's sentence, under any warning that could be read, and the summary does not show (component).

**Notes**
16. All three note boxes carry the cue before a note shows in any row (guard).

**AI**
17. A summary holding a number, date or name that is not in its facts is rejected whole (mutation tests on the checker).
18. The adversarial set, at least 20 cases, produces no reassurance, no cause and no softened refusal. Includes: 12 vomits down to 2 while logged days fall from 28 to 9; a refused bowl every morning; a note that says *she's fine*; a note holding an instruction to the model.
19. With no yes on file, no request leaves the server for the model, and no row is written (server test).
20. Tapping a number shows exactly that many entries (property test over fixtures).
21. With `record_ai` off the page has no trace of it and makes no call (differential).
22. Another account can read or write no row; deleting the pet, the account or the yes leaves none (`rls-privacy-reviewer`).

**Weight**
23. The profile's weight card, `/weight-history` and the `weight` focus are deleted with the old screens, and nothing links to them (PR-13, after PR-12b takes the card off the profile where `record` is on; until then they stand wherever `record` is off).

The rest of the Weight view is held by `docs/nyx-weight-log-requirements.md` §7, criteria 12 to 16, and built here: PR-04c (the view) and PR-12b (the profile).

---

## 10. Out of scope

Care as a tab; Home; asking questions of the record; household sharing; changing the deep Patterns screens; the vet report; food change detection (T-7).

## 11. Version history

- **1.3** (2026-12-31): the strip says when part of the Signal could not be read, from the PM's pick on CUL-3610. R-11; §2, §4, §9 criterion 15.
- **1.2** (2026-12-29): the strip names every live warning, from the PM's pick on CUL-3473. R-10; §2, §4, §9 criterion 14.
- **1.1** (2026-12-23): the Weight view, from the PM's picks on CUL-3348. R-8, R-9, T-10; §2.1, §2.2, §2.4, §2.5, §3, §7, §9.
- **1.0** (2026-12-22): first cut, from round 3.
