# Nyx chart standard

🌱 **Living.** **Version:** 1.7 · **Last Updated:** 2026-12-29 · **Issue:** CUL-1899

Every chart Nyx ships, in the app or in the vet report, is evidence a reader can check without a legend (Principle 8). This page is the table a chart joins **before it ships**, and the table every shipped chart is held to. It replaces the Design v2 round 4 §05 table (`docs/culprit-design-v4-mockups.html`, frozen 2026-09-19), which stopped being edited before `WeekStrip` shipped.

**A cell that is not a yes is a defect**, not a style choice. A defect gets a Linear issue, and the row names it until it is fixed. An exception is allowed only when a ratified spec or ruling draws it, and the row names that source.

---

## 1. The five cells

| Cell | What it asks | The test |
|---|---|---|
| **A mark per fact** | Each counted thing is its own mark, placed where its value is: a bar per week, a dot per reading by date, a dot per episode at its true minutes. Never smoothed, never spaced by index. | Point at any mark: can you say which fact it is? |
| **A count on every mark** | The number is printed on or beside the mark, a zero included. | Cover the axis: can you still read every value? |
| **The denominator in view** | What the count is out of: logged days, timed of total, the band a reading moves in. | Can a reader tell a quiet week from an unlogged one? |
| **The uncounted, disclosed** | What the chart leaves out is said on the chart: untimed episodes, unlogged days, a partial week, a reading past the edge. | Hand it to Dr. Chen with the caption covered: can she say what was left out? |
| **The window, named** | The span is dated or named on the chart: the first and last week, "before the trial · in the trial", the month. | Can a reader say what period this is without the screen around it? |

## 2. Form follows the number

- A **count** is bars. A **continuous** measure is dots by date (weight) or, where ruled, an area. A **rate** draws the counted thing, never only the ratio. **Timing** is the lane.
- **Never:** a line through counts, a smoothed curve, a dual axis, a legend the chart needs to be read, a sparkline with no ground, a fill on an axis that does not start at zero.
- **Never colour alone.** Chart text wears ink, never the series hue; a shape, a label or a gap carries every distinction (principles § Color). Lightness, not hue, tells filled from hollow.
- **The line on a light ground.** A trend line, its endpoint dot and any glyph beside it draw `colorRoles.positive.glyphOnLight` (`#0FA08B`): 3.27:1 on white, over the 3:1 a line needs, and 3.01:1 on the teal wash. The bright teal (`colorAccent`) is 2.26:1 on white and never draws a line there; `guards/colourRoles.test.ts` fails on a raw teal site. ([CUL-2160](https://linear.app/projectnyx/issue/CUL-2160), ruled (a) 2026-10-26.)
- **The ~20pt floor.** A mark that carries a fact the reader must pick out gets about 20pt on a phone. A coverage tick is the disclosed exception: it carries no fact alone (the count is in words beside it), recorded in `components/charts/CoverageTick.tsx`.
- **The reference:** the shipped timing lane (`TimingLanes`). It does all five at once.

## 3. Adding a chart

1. Add its row to §4 in the PR that ships it, every cell filled from the code, not the mock.
2. A cell that is not a yes either names its exception's source or names its Linear issue; a chart with an unfiled no does not ship.
3. Charts that share a drawing share a row's evidence: the month and the week strip both draw `DayMarkFace`, the weekly bars and the compare both draw `CoverageTick`.
4. A Design or Data Visualization review checks the row (`docs/personas.md` § the chart standard).

## 4. The shipped charts

Checked against `main` at `a5988ca` (2026-10-23). Paths are as of that commit; `components/surfaces/` is being renamed by the component front door work (CUL-1896), so find a component by name first.

### 4.1 The app: the chart family (`components/charts/`)

| Chart | Where | A mark per fact | A count on every mark | The denominator in view | The uncounted, disclosed | The window, named |
|---|---|---|---|---|---|---|
| **Timing lanes** (`TimingLanes`, the reference) | The Signal's screen | yes: a dot per timed episode at its true minutes | yes: the three bucket counts under each lane; a masked empty bucket prints no `0` (exception, CUL-1440 D1) | **partial:** "13 timed of 19" per lane, but past an 84-day trial the 19 leaves out the earlier episodes, [CUL-2154](https://linear.app/projectnyx/issue/CUL-2154) | **no past an 84-day trial:** the untimed line always renders, but episodes before the trial's last 84 days are on no lane and in no line, [CUL-2154](https://linear.app/projectnyx/issue/CUL-2154) | **partial:** each lane is labelled, but past 84 days "In the trial" names the trial's last 84 days as the whole trial, [CUL-2154](https://linear.app/projectnyx/issue/CUL-2154) |
| **Weekly bars** (`WeeklyBars`) | Home's Signal lead, the Signal's screen, the month | yes: a bar per week, unsmoothed | yes: the number above every bar, zero included, except a masked zero week, which prints blank (exception, CUL-1440 D1) | yes: seven coverage ticks under each week | yes: no tick on a day ahead or before the record; "N days so far" on the partial week; episodes outside the weeks in words | yes: first and last week dated; the trial mark dated, "before these weeks" when it falls off |
| **The compare** (`CompareBars`) | The Signal's screen | yes: one bar per window | yes: the number beside each bar; a masked zero prints blank (exception, CUL-1440 D1) | yes: the window's days as a strip under its bar | yes: hollow days on the strip; "logged N of M days" | yes: each bar labelled with its window |
| **Day marks** (`DayMark` over `DayMarkFace`) | Patterns, the month | yes: a day per square, the date kept on it | yes: the count in the corner, on days that have one | yes: the coverage line (broken for a meal left unfinished) | yes: grey square = nothing logged; a layer switched off keeps date and line | yes: the month, with arrows |
| **Weight dots** (`WeightDots`) | Patterns, the weight card | yes: a dot per reading, by date | **partial:** only the first, last and clipped values are printed; an interior reading carries no number. [CUL-2153](https://linear.app/projectnyx/issue/CUL-2153) | yes: the band, edges labelled with its width (±10, 20 or 30 %) | yes: a reading past ±30 % drawn hollow at the edge with its value | yes: first and last dates under their dots |
| **Record's chart** (`components/record/RecordChart.tsx` over `lib/recordChart.ts`; one chart in every view, behind `record`) | Record | yes under a symptom, *Weight* and *Noticed*: a dot per entry, weigh in, and word a day. **By week** under *Eating* and in *All*'s further lanes and its food bars: a bar or one dot a week, larger for more. *Medicine* is a tick per dose; two in one day share a place | **exception, R-4 and R-5** (Record spec §0.1, PM 2026-12-21 and 2026-12-22): counts are read at the marker, in the caption the page prints above the chart (PR-04), and spoken a week at a swipe; none is printed on a mark. **A search or a filter** (CUL-3331) draws a bar per week that holds a match, the fullest darkest and never under 3:1 (`MATCH_SHADE_FLOOR`), one shade under *Noticed*; a search says *found here* or *nothing found* and never a number, because it reads names and notes (History spec R-2). A date range alone keeps *All*'s drawing, over its own days. *Weight* prints each value beside its dot, except one that would cover another value or dot; the page's list prints every weigh in. *Noticed* prints no number by rule (§2.2) | yes: a week with nothing logged at all is hatched in every view, so it can't pass for a quiet one; the caption adds the week's empty days, except under *Noticed*, which counts nothing: there the hatch, and VoiceOver's *nothing logged*, say it for a wholly empty week only | yes, named under the chart: anything *All* does not draw (doses, weigh ins, *Noticed*, a symptom too rare for an icon, any other kind) and a fifth medicine (*Also logged: …*); a fifth word (*Also marked: …*); a word marked before the first entry or after today. In a very full week dots overlap. A visit before the weeks drawn is not shown. Two weigh ins of one weight on one day share a dot; days before the record are blank and off the chapter band; a dose not given in full and a refused meal draw like any other and are counted apart in the caption | yes: months along the foot, the year at January, chapters as a band (a date range's own days while one is on, and the marker stays in them), visits capped; the caption dates the week under the marker. Chapters away from the marker rest at 40 %, under 3:1, and the marker brings each to full (`constants/theme.contrast.test.ts`) |
| **Time of day** (`components/record/TimeOfDayCard.tsx` over `timeOfDayOf`, behind `record`) | Record, a symptom's card | yes: a dot per entry with an exact time, over its local hour; a full hour draws smaller dots, never fewer | yes, by quarter of the day: the count under each six hours, `0` included. An hour's own dots carry no number | yes: "68 of 70 vomits" | yes: entries found later or given a rough time are counted in words and never drawn; under five entries the card is absent and the list holds them | yes: "since" the record's first day |
| **Not finished** (`components/record/NotFinishedCard.tsx` over `notFinishedOf`, behind `record`) | Record, *Eating*'s card | **by mark:** a bar per word the owner used (refused, picked at, some left), its length its share of the longest; the meals themselves are the rows below, each on its own line | yes: the count beside each bar; a word nobody used has no bar | yes: "Of 62 meals: 12 not finished, 30 finished, 20 with no mark" | yes: a meal with no mark is counted as having none and never as finished; refused or unfinished treats and always available bowls are in no bar and are counted in words | yes: "since" the last exam, or the record's first day |
| **Most logged foods** (`components/record/TopFoodsCard.tsx` over `topFoodsOf`, behind `record`) | Record, *Eating*'s card | **by food:** a bar per food, its length its share of the first | yes: the entries holding that food | **partial, by the spec's design:** the count is of entries, and the count line above the cards says how many meals and treats there are | yes: foods past the fourth and entries that name no food are counted in words; a mixed bowl is said to count once for each food in it | yes: "since" the last exam, or the record's first day |
| **Masking span** (`MaskHatch`) | On the bars and lanes | n/a: a region on another chart, not a chart; its span is spoken in the host chart's label | | | | |

### 4.2 The app: charts outside the family

| Chart | Where | A mark per fact | A count on every mark | The denominator in view | The uncounted, disclosed | The window, named |
|---|---|---|---|---|---|---|
| **Week strip** (`WeekStrip`, draws `DayMarkFace`) | History, the list header | yes: a day per cell | **exception:** no counts, by the History v2 spec §3.4; the list's count line carries the week's numbers. Recorded here for the first time: [CUL-2153](https://linear.app/projectnyx/issue/CUL-2153) | yes: the coverage line | **no:** under a filter, "logged, not this kind" and "nothing logged" draw almost alike, [CUL-1227](https://linear.app/projectnyx/issue/CUL-1227) (a PM ruling) | yes: the week announced on paging; the arrows |
| **Timing distribution** (`TimingDistribution`) | Patterns' Timing panel; Record's *Time since food* card, over the same model | yes: a dot per timeable episode at its true minutes | yes: the panel's band counts (`TimingPanelCard`) | yes: "N timed of M episodes" | yes: the untimed line, whenever any episode could not be timed | yes: "· whole record" |
| **Home's dot lane** (`DotLane`, `components/home/SignalReceipts.tsx`) | **Retired from Home** ([CUL-1499](https://linear.app/projectnyx/issue/CUL-1499), 2026-10-25): Home's timing row draws the stacked compare below. No live surface draws it; its only caller left is `InsightCard`'s card face, which nothing renders. Never add a caller (`.claude/rules/ui.md`) | n/a | n/a | n/a | n/a | n/a |
| **The stacked compare** (`StackedCompare`, same file) | Home's Signal row, the old `InsightCard` | **partial:** a bar per row, proportion only; in "N · was M" the baseline has no mark of its own. [CUL-2153](https://linear.app/projectnyx/issue/CUL-2153) | yes: "N" or "N · was M" | caller's: the trial card prints "Counted from the days you logged: N during the trial, M before" (`lib/signalCopy.ts`); Home's timing row prints "9 timed of 12 episodes · last 60 days" under it (`timingRowDenominatorLine`, CUL-1499) | caller's, as the denominator; on the timing row the untimed are the gap between its two numbers | caller's: the row labels; the timing row's line names its window. [CUL-2153](https://linear.app/projectnyx/issue/CUL-2153) |
| **Sparkline** (`components/dashboard/Sparkline.tsx`) | Profile's weight trend, the metric detail screen (from the rundown), an Ask answer | **no:** a line through readings spaced by index, no points | **no:** the card prints the latest value and a delta, not the marks | **no:** the range is the data's (fitted to fill) | **no** | caller's: the delta line's "since …". The four noes: [CUL-2153](https://linear.app/projectnyx/issue/CUL-2153) |
| **The spine** (Home's Today, `TodayCard` over `buildDay`) | Home | yes: a node per event; a compact node names its count | yes: "3 meals", "3 min after eating" | yes: the count line | yes: the quiet day says "nothing logged yet" | **partial:** named "Today", but the card carries no date. [CUL-2153](https://linear.app/projectnyx/issue/CUL-2153) |
| **Onboarding previews** (`ValuePreview`) | The Landing's value previews | n/a: an illustration of the product with fixed copy, not anyone's data | | | | |

### 4.2a Not yet checked cell by cell

Found by the first adversarial pass after the table was written; each gets its row in [CUL-2153](https://linear.app/projectnyx/issue/CUL-2153). Until then a cell is not a yes.

| Chart | Where | What it draws |
|---|---|---|
| `RankingCard` | Patterns (flag-off dashboard), "Top food", "Top protein" | a share bar per food, normalised to the top row, with "% finished" |
| `CompositionCard` | Patterns (flag-off dashboard) | the month's meals against treats as one proportion bar with counts |
| `TrialLedger` | The trial's own screen | a day grid: hollow gaps, an ink off-diet mark, a count on every row |
| `DietTrialCard` progress bar | Profile | day progress only ("day N of M"); likely n/a as a chart, to be recorded so |

### 4.3 The vet report (`supabase/functions/generate-report/render.ts`)

| Chart | A mark per fact | A count on every mark | The denominator in view | The uncounted, disclosed | The window, named |
|---|---|---|---|---|---|
| **Symptom frequency** (`symptomChart`, the hero) | yes: a bar per week; a zero week a visible nub | yes: the count on every bar, `0` included | **partial:** "N/7 d" under every week up to 14 weeks, under every other week past 14 (the axis stride). [CUL-2153](https://linear.app/projectnyx/issue/CUL-2153) | yes: a week under the logged-day floor prints "–", never `0`, and the key says why (the "not read (N of 7 days logged)" wording is the alt text) | yes: week-start dates on the axis; the range box and caption carry the exact bounds |
| **Off-diet feedings** (`proteinTimelineChart`) | yes: a column per week | yes: a bar's count, a floor never a total; a measured `0` only above the coverage floor | **partial:** the diet-observed day count under every in-scope column up to 14 weeks, every other column past 14. [CUL-2153](https://linear.app/projectnyx/issue/CUL-2153) | yes: a week too thin to read is drawn NOT OBSERVED, never `0` | yes: the shared week axis |
| **v2 sheet 1: the lead chart and its stacked rows** (`renderPrintV2.ts` `leadChart`, behind `report_document_v2`; spec v2 §5.4) | yes: a bar per week (a 2-week bin past 13 weeks; a bar per day when the window is under 14 days); a bracketed line per course, trial or bowl, drawn on its own days (never a column's centre) from its start to its end or the window's edge; a course with no recorded end runs dotted past its last logged dose to the edge; a tick per day an ad-hoc dose or a feeding off the trial diet was logged; the short last week's bars drawn as outlines ("so far"); the burden flag's window bracketed under the axis with the flag's own count | **exception:** a count prints over every bar with one, and an empty cell prints nothing, because these signs are logged only when they happen and a `0` would claim a watched absence (spec v2 §5.4, v1 spec rule 9's v2 amendment). The text twin names every week, "none" included | yes: under every week "logged n of 7", or "n-day week" for a part week, wherever logging is short of the week; one count scale across every stacked row, never written as "scale" | yes: hatch marks a week or day with nothing logged, and only that; at most 3 sign rows, the rest named with their counts ("also logged: …"); safety-flagged signs never overflow; the twin is the only carrier of the chart's facts (the SVG is `aria-hidden`) and names every mark kind drawn | yes: the heading names the window start ("by week, from Sep 16"); week-start dates on the axis |

## 5. What this table found on its first pass

The rows above marked **no** or **exception** that had no issue are filed as one finding, [CUL-2153](https://linear.app/projectnyx/issue/CUL-2153) (the Sparkline's four noes, the week strip's count exception, and the stacked compare leaning on its caller). The adversarial pass then broke five more cells and found four charts missing; the cells are corrected above, the lane's cap is [CUL-2154](https://linear.app/projectnyx/issue/CUL-2154) (live, QUIET), and the rest joined [CUL-2153](https://linear.app/projectnyx/issue/CUL-2153). The dot lane's noes were already [CUL-1499](https://linear.app/projectnyx/issue/CUL-1499); the week strip's disclosure is [CUL-1227](https://linear.app/projectnyx/issue/CUL-1227).

## Changelog

| Version | Date | Change |
|---|---|---|
| 1.7 | 2026-12-29 | CUL-3330: Record's cards join: Time of day, Not finished, Most logged foods; the timing distribution gains its second surface. |
| 1.6 | 2026-12-29 | CUL-3331: Record's chart row gains its search and filter bars. |
| 1.5 | 2026-12-28 | CUL-3326: Record's chart joins §4.1 before it ships. Its counts are read at the marker, the exception R-4 and R-5 draw. |
| 1.4 | 2026-11-05 | CUL-2360, CUL-2514 (PR-29): v2 sheet 1's lead chart row gains its new marks: spans on their days, the dotted open course, off-diet ticks, the outlined so-far week and the burden bracket. Every mark stays named in the twin. |
| 1.3 | 2026-11-01 | CUL-2290: v2 sheet 1's lead chart joins §4.3 before it ships, built from spec v2 §5.4's mark lexicon. |
| 1.2 | 2026-10-26 | CUL-2160: §2 names the line colour for a light ground (the glyph teal, 3.27:1 on white); Ask's sparkline and the onboarding preview line move onto it. |
| 1.1 | 2026-10-25 | CUL-1499: Home's timing row draws the stacked compare and a denominator line naming the window; the dot lane leaves Home and its row is marked retired. |
| 1.0 | 2026-10-23 | Moved out of round 4 §05 into a living doc (CUL-1899, D5 (a)). Every shipped chart audited against the code; the week strip, the timing distribution, the dot lane, the stacked compare, the sparkline and the two report charts join the table. |
