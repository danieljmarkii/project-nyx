# Nyx History v2 — The Record You Can Read — Requirements (CUL-1108)

**Version:** 1.18 — **GA** | **Date:** 2026-12-16 (v1.18: a meal or run never folds over a live video or link, ruled at the Links build-ready round, CUL-3220) | **Status:** shipped to every account; the flag and v1's screen are deleted; Design v2 followed 2026-10-05 (CUL-1071), so every `design_v2` condition below is history and Home's spine draws for every account (v1.17 adds CUL-1735's reveal row, §4; v1.16 adds CUL-1737's before-vomit break to rule B, §3.6; v1.15 records the GA, §5.1, and adds PR-39b's sheet row, §3.12; v1.14 adds CUL-1242's, §3.12; v1.13 adds CUL-1200's, §5.4 and AC 22; v1.12 adds CUL-1233's and CUL-1234's, §3.6 and §5.4; v1.11 adds CUL-1209's, §3.2, §3.4, §3.5 and §3.8; v1.10 adds CUL-1243's and CUL-1244's, §3.2 and §3.5; v1.9 adds the read copy's three stamps, §5.3, §5.4 and §6, Engines v3 PR-12; v1.3 adds CUL-1189's two, §0.5; v1.4 adds CUL-1193's, §3.2 and §3.8; v1.5 adds HV-6's two, §3.6 and §5.4 under ⚠ RULED; v1.6 adds HV-11's three link rows, §5.8; v1.7 corrects §3.9's since-visit note, CUL-1257; v1.8 writes HV-12's final words over the placeholders and records its four rulings, §0.6). The PM ruled on round 4 of the mock (2026-09-24) and handed five calls to the team (H-3, H-4b, H-7, H-10, H-11), which are made in §0.2 with their dissents recorded. Nothing is open that blocks a build session; four pieces wait on issues outside this project (§10).

**Design authority:** round 5 of *The Record You Can Read* (https://claude.ai/artifact/RNvdtUG6FX5utWmzGqBNa6), committed as `docs/culprit-history-v2-mockups.html`. The repo file wins on divergence. Round 4 (the options side by side) is in git at `b0479342`; round 3 at `ab20698c`.

**Read with:** `docs/history-v2-round3-critique-2026-09.md` (the critique this spec answers: every BRK / GAP / PMD id cited below is defined there, and its §V corrects the dose evidence); `docs/nyx-signal-fold-requirements.md` and `docs/nyx-incident-screen-requirements.md` (the motion vocabulary and the per-incident read this reuses); `docs/nyx-daily-look-requirements.md` (the Noticed rules H-9 defers to); `docs/nyx-diet-trial-requirements.md` §5 (the trial predicates the windows import); `docs/nyx-med-history-requirements.md` (the course grain the drug filter keys on); `docs/nyx-vet-visits-requirements.md` (the visit bound H-11 shares); `docs/nyx-filter-ux-requirements.md` (the ScopeMenu pattern the sheets keep).

**Linear:** project **History v2 · the record you can read** (team Culprit). Its description carries the run order in §8, with a paste-ready kickoff prompt per session.

---

## 0. Decision record

### 0.1 The rulings (2026-09-24, the PM's reactions to round 4)

| # | Decision | Ruling | By |
|---|---|---|---|
| **H-1** | One row for History and Home | **(a) Shipped Home's frame:** the time in a fixed left column that wraps instead of cutting off; round 3's rules for runs, chevrons and naming (B, D, K) move into Home in the same bundle. *"Time on the right doesn't feel as intuitive as time on the left. The time is an integral part of a timeline."* | PM |
| **H-2** | The strip and the header at a glance | **(a) The month's day mark without counts,** a broken line for a day with a meal left unfinished, and the header naming unfinished meals **in neutral grey**. *"I don't really love adding the count to the day square."* | PM |
| **H-3** | What stays on screen while scrolling | **(b) The pills row pinned, each day's header sticky beneath it, a landed day's outline;** the strip scrolls away. *"I LOVE this. I'll defer to the team which variant."* | Team (§0.2) |
| **H-4a** | What Hide hides | **The words only,** on every surface. The owner's "No, it's something else" (CUL-1107) is the one act that stands the rose down, everywhere at once. No reaction; the recommendation stands. | Team rec., unobjected |
| **H-4b** | A photographed row whose photo was never read | **A grey "Photo not read" on the row when a read was expected and never landed; said once when the owner turned photo reading off.** *"I'll defer to the product team."* ⚠ Words since CUL-1234 (2026-10-03): *No read yet* / *Not enough to say yet*, §3.6. | Team (§0.2) |
| **H-5** | The third pill, and a medication's doses | **(a) The ⋯ pill goes;** Photographed, With a note and one sub-row per medication course move onto the type sheet; "With a read" retires. No reaction; the recommendation stands. | Team rec., unobjected |
| **H-6** | Where a free-fed bowl lives | **(a) One quiet line under the count line** while a bowl is down. *"I like it pinned up top."* | PM |
| **H-7** | Which links into History are frozen | **(a) Only the widget's link** (the one sender outside the app); in-app links may add parameters under the flag; a registry of every sender fails the build on an unregistered one. *"A bit technical. I'll defer to the Dir. of Eng and the team."* | Team (§0.2) |
| **H-8** | The flag | **(a) Its own `history_v2`,** which also carries Home's first paint and the one shared open-in-place motion. *"I'm fine shipping it behind its own flag."* | PM |
| **H-9** | What the Noticed filter counts | **Nothing.** The count line becomes one link, *What you noticed is on Patterns ›*; the strip shows dates only; nothing ever says a day had no look. *"I don't think answered days is that useful. Maybe this just disappears."* Then, asked: *"Keep a small link to Patterns."* | PM |
| **H-10** | Where the year goes | **(a) Bare in the current year, stamped outside it, once per range;** months grouped under their year. *"I'll defer to the product designer."* | Designer (§0.2) |
| **H-11** | Which day starts "since the last vet visit" | **The latest visit before today, including its day,** through the vet report's own bound. *"I'll defer to the team."* | Team (§0.2) |
| — | The quiet states | **As drawn** (§3.12). *"LOVE that we added an empty state."* | PM |
| — | The build | *"Finalize these requirements; a Linear project; a session-by-session plan with what runs together and what runs in parallel."* §8 and the Linear project. | PM |

### 0.2 The calls the team made at the PM's deferral (2026-09-24)

- **H-3 → (b).** The pinned pills row and the sticky day header cost about 44pt and answer the two questions a scroll loses (which day, which filter). Pinning the strip too, (c), costs about 150pt on every screen and leaves the day under half the phone; the strip is one flick up. Nothing pinned, (a), is round 3's step back. **Unanimous.**
- **H-4b → the row says it, unless the owner chose it.** A quiet grey *Photo not read* marks a row whose read was expected and never landed: it failed, it was never sent, it hit the day's cap, or the phone holds no copy. When the owner has turned photo reading off (CUL-552's consent), rows stay unmarked and the state is said once, on the type sheet (*Photographed · photo reading is off*) and on the record. This takes each side's load-bearing concern and drops what did not survive: **Jordan and Engineering** — an unread photo must never look like a calm one, offline or not, and CUL-552's own acceptance rule forbids an absence a worried owner could read as "no flags found"; **Trust and Safety** — the list must not carry a mark on every photographed row that works as pressure toward a consent the owner declined. **Recorded dissent:** Trust and Safety would still rather the list add nothing; accepted cost, because the mark is grey, never rose, and sits only on rows whose check did not happen.
- **H-7 → (a).** Freezing in-app senders byte for byte would block the only client-side fix for Ask's "Last 7 days" disagreeing with History's (BRK-5). The widget is the one sender that cannot ship with the app, so it alone is frozen; everything else registers. **Dir. of Engineering, with QA.**
- **H-10 → (a),** the Designer's own recommendation: every bare date is then in the current year, and the week you live in stays quiet. (b) would stamp the default screen for almost every account from Jan 1, 2027; (c) leaves a lone date (a gap line, the strip's label) without its year.
- **H-11 → Dr. Chen and Jordan's position.** The window starts on the day of the latest visit strictly before today and includes that day: the bound the vet report and the rundown already use (*starts from this visit*), through one shared function. Consistency across History, the rundown and the report outweighs matching Home's *since last visit*, which restarts the day a visit is saved; that difference is written down (§3.9). **Recorded dissents:** the Data Scientist (start at the midnight after, since a same-day event cannot be placed before or after a visit that has no time) — answered by including the day: a vet reading "since your visit" sees more, never less; the Designer (anchor on a visit saved today, as Home does) — answered by the one-function rule.

### 0.3 Carried from rounds 1 to 3 (settled; not re-argued)

Days at local midnight, newest first, morning to night inside a day; one door per row (every row opens its record); the filters kept and extended (ScopeMenu, full-width sheets, a count on every sheet row); the rose only, nothing standing at the top but the count line (and, per H-6, the bowl's line); the note on the row (gated on CUL-848); the strip on top, paged by the week, bounded by the window, marks not numbers; the noise cut (rules B to G); every meal named (rule K); the month grid retired. Overruled dissents stay recorded: the Data Scientist and Dr. Chen's standing sentence about reads; the Motion Designer's refusal of swipe paging (kept paged and snapping).

### 0.4 The critique's four rules, adopted without a ruling

R-1 (one population and one query behind every number; absence only over watched days), R-2 (a row says the same thing under every filter and every search), R-3 (import what the app already computes), R-4 (a list that survives paging, a pet switch and Reduce Motion). Each is specified where it lands (§3, §5) and carried as acceptance criteria (§7).

### 0.5 CUL-1189's rulings (PM, 2026-09-25; v1.3)

Two count-line calls the HV-3 adversarial pass surfaced, each briefed on CUL-1189 and ruled (a).

| # | Decision | Ruling |
|---|---|---|
| **CUL-1189 · 1** | A *Since the last vet visit* or *Since the trial started* window whose anchor is before the pet's first record | **(a) The window keeps starting at the record (GAP-24) and the count line names where it starts:** *Since the last vet visit, Jul 26 · record from Aug 3*. The days between the anchor and the first log are named, never counted as unlogged, so a new owner's line stays free of the noise GAP-24 removed. Only the two anchored windows say it: a rolling window or a month on a young record stays quiet (a month already says *from May 14* on the sheet). The vet report still starts on the visit day and counts those days (*62 days · 54 days with a log*); History names them instead. |
| **CUL-1189 · 2** | The trial window during B-422's 56-day grace after an un-ended trial's planned end | **(a) Say it:** *Since the trial started, Jul 26 · past its planned end*, so relapse vomits after the owner went back to the old food never read as the trial failing. |

With it, §3.9's trial row says what was built in #909 and stood unobjected on CUL-1189: the trial window is offered only while `isTrialRunning` says the trial runs (§11), dated by `exposureRange`. v1.1's row read "offered only while that range reaches today", which on its own kept offering a trial nobody closed for as long as the record ran.

### 0.6 HV-12's rulings (PM, 2026-09-25; v1.8)

The finish pass (CUL-1169) replaced every placeholder with its final wording and filed four calls. The PM ruled all four in the session.

| # | Decision | Ruling |
|---|---|---|
| **CUL-1263** | Home's Today line and History's day header summarise one day differently (Home names meals and doses; History names the meals not finished) | **(a) Home uses History's day header,** so a refusal never reads as routine on Home the day History names it. Built in its own issue after a Home mock frame; the Daily Recap, which shares Home's chips today, is not changed by the ruling (§5.6). |
| **CUL-1264** | *Outside the trial diet ›* under a symptom filter | **(a) Show it** while a running trial overlaps the window, after the symptom's own door (§3.2). Built in #921. |
| **CUL-1265** | History's default window while a trial runs | **(b) All time stays the default** for v1. A trial default needs its own brief and a frame. |
| **CUL-1266** | The spec edit for HV-12's words | **Approved:** this version (§3.2, §3.4, §3.5, §3.7, §3.8, §3.12). |

---

## 1. The job

History is **the record you can read**: what happened, when, and how often, for a window you choose, at home or in the exam room. It answers the owner's questions without interpreting them, and it hands every number to the surface that owns it.

- **Jordan** (a diet-trial dog): "How many vomits since the trial started, and on which days?" "Anything besides the trial food?" "What did he eat before the 4:40 PM vomit, and how long before?"
- **Sam** (a grazing, picky cat): "Which days did she leave food?" "When did she last finish a meal?" A refusing cat must never read as routine one level above the rows.
- **Dr. Chen** (in the exam room, reading the owner's phone): "Since the last visit, how often?" "Which doses were missed or partial?" "Show me the photo." The count, its window and its coverage in one line; the photo one tap away, never in the list.

**Non-goals.** History never interprets beyond the read's one rose word; never counts looks (H-9); never shows a photo in the list (rule 1); never saves a search; never becomes a second vet report. It is the record, drawn well.

---

## 2. What exists today (verified 2026-09-24 against `main` at #902)

Every build session re-verifies its own rows at file:line before building on them (the taxonomy spec's lesson: a premised surface is checked, not remembered).

| Area | Today | What History v2 does with it |
|---|---|---|
| **The History tab** | `app/(tabs)/history.tsx` (~800 lines): a `FlatList` over `mergeTimelineItems` (`lib/historyTimeline.ts:64`), three row kinds (`EventRow` — tap expands, long-press opens, View / Edit / Remove inline — `BoundaryMarkerRow`, `VisitTimelineRow`); `TypeScopeControl` and `DateScopeControl` on `ScopeMenu`; `effectiveRange` (`lib/historyDateFilter.ts:45`): *today* is local midnight, 7 and 30 days are N × 24 hours, `?date=` is a UTC day; params `date`, `ts`, `pet`, `type`, `window`; 50 rows a page from `getTimeline` (`lib/db.ts:442`), ordered `occurred_at DESC, id DESC` with the offset stepped back after a Remove since #902 (CUL-1078); `FreeFeedingStrip` under All and Meal; skeleton, error and empty states. | Flag off: unchanged. Flag on: the v2 screen in `components/historyV2/`. v1 is deleted at GA (HV-14). |
| **Home's row** | `SpineRowFrame` (`components/recap/DaySpine.tsx:135`; `TIME_W` 56 and `RAIL_W` 18 unexported and re-typed as `56 + 18` in `SpineNodeRow.tsx:440`; the time is `numberOfLines={1}`, so it truncates; `minHeight` 44). `SpineEventRow` (a chevron on every row), `SpineCompactRow` (raw `LayoutAnimation`), `MemberRow` in `components/dayRow/SpineNodeRow.tsx`. Text from `describeDayEvent` / `foodLabelOf` (`lib/dayEvents.ts`), and a second `foodLabelOf` with a different separator in `lib/patternsTiming.ts:422`. | Lifted out of the design_v2 namespace so both surfaces import it (HV-1); the time wraps; one food label; rules B, D, K (HV-6). **Done in HV-1 (#907):** the row lives in `components/dayRow/` (`SpineNodeRow.tsx`, picked by `DayNodeRow.tsx`); `TIME_W` (now 60, ⚠ RULED 2026-09-25, CUL-1183) and `RAIL_W` are exported; the time wraps; `lib/dayNodes.ts` is the pipeline both surfaces call. |
| **Runs** | `compactSpine` / `isCompactable` (`lib/spineCompaction.ts:54`): consecutive meal rows with no photo and the same kind fold; no intake, food, format or timing check (CUL-1121). `compactNode` (`lib/spineNode.ts:353`) names the food only when every member shares one label. | Rule B, one predicate for both surfaces (HV-6). |
| **The timing lane** | `timingsByRow` (`lib/spineNode.ts:256`) runs `collapseEpisodes` / `classifyEpisodeSet` (`lib/mealTiming.ts`) over `readFeedingsSince` (`lib/spineReads.ts:49`), which reads no intake; the lane returns the meal's form label only, no id; a refused bowl and a treat both count as eating (CUL-1122). `generate-signal` imports `lib/mealTiming.ts`, so any change to it redeploys that function. | Intake-aware, and it names the meal it measured from (HV-2). |
| **The read** | Home: `TodayCard` → `readAnalysisRows` (`lib/spineReads.ts:102`, a Supabase select of `event_id, status, recommendation, read_text, dismissed_at`) → `nodeReadOf` (`lib/spineNode.ts:209`) with `escalationSurvivesFailure` and `INCIDENT_REC_LABEL` (`lib/incidentReadState.ts`); in-flight reads via `analysisChainOutstanding` / `awaitAnalysisChain` / `watchAnalysisRow` (`lib/analysis.ts`). The month: `readWorthACall` (`lib/monthReads.ts:214`). The Signal screen reads verdicts too (`lib/signalScreen.ts:617`). **No local copy:** offline the spine shows no verdict and the month draws every photographed day as seen. Hide writes `dismissed_at` straight to Supabase and hides the whole card (`VomitAnalysisSection.tsx:243`, `:392`); the spine drops the verdict on Hide (`spineNode.ts:214`), the month and the Signal screen ignore it. Which types expect a read: `hasPerIncidentRead` (`constants/eventTypes.ts`). | A local copy of the verdict and one `readStateOf` for every surface (HV-5). |
| **The month's marks** | `DayMark` (`components/charts/DayMark.tsx:92`, `:205`): logged is `colorAccentSoft` #86D9CC (1.64:1 on white), left some is `colorAccentWashDeep` #CDF5EC (1.18:1); both are overridden on a vomit day, so an unfinished meal cannot be seen there; neither is pinned in `theme.contrast.test.ts`; the legend swatch is in `MonthInstrument.tsx:568`, `:796`. `left_some` comes from `monthReads.ts:159` over `qualifyingIntakeMeals` / `isFinishedMeal` (`lib/analytics.ts:768`, `:787`). The month's population is every event except a look (`LOOK_EVENT_TYPE`, `monthReads.ts:67`). | The line at 3:1 or better, broken by shape, still visible on a rose day; a count-less variant for the strip (HV-8). |
| **Motion** | `components/motion/`: `arrivalMotion` (`useIncidentArrival`, `TICK_BREATH`, `useNodeArrival`), `foldMotion`, `openInPlaceMotion` (`useOpenInPlace`, used by the month only), `drawInMotion` (`useDrawIn`), `flightMotion` + `FlightHost`, `lookMotion`, `signalOpenMotion`. Nothing draws a thread. `hooks/useReducedMotion.ts` starts `false` and asks the OS after mount (CUL-1123). | HV-10 |
| **Bounds** | Trial: `lib/dietTrial.ts` (`buildTrialContext`, `isTrialRunning`, `TrialFacts.exposureRange`). Courses: `deriveMedicationCourses` (`lib/medicationHistory.ts:221`; keyed by regimen id, else `item:<id>`, else `item:unspecified`; the report imports it). The report's visit bound: `resolveScope` skips any visit on or after today (`supabase/functions/generate-report/report.ts:873`). The client's `readLastVisitDate` (`lib/rundown.ts:676`) is a bare `MAX` (CUL-1127); the today rule exists client-side only in `readVisitConsequence` (`lib/vetVisits.ts:2002`) and `visitAnchorsAnything` (`lib/vetVisitPlan.ts:270`); any new visit read registers in `guards/visitReaders.test.ts`. Duplicates: `dedupeEvents` (`report.ts:1048`; 60 seconds; symptoms and stool collapse by type, meals only on a matching food, nothing else ever), typed on the report's own event shape and not importable by the client. | HV-3, HV-4 |
| **Flags** | Eligibility × opt-in (`lib/appConfig.ts:97`, `lib/betaFeatures.ts`, `hooks/useAppConfig.ts`). `design_v2` is the template: migration 070, `hooks/useDesignV2.ts`, `components/surfaces/`, `guards/designV2FlagOff.test.tsx` (first frame only). `vet_visits` went to every account in #893 and its guard was deleted. | HV-1 |
| **Search** | None; no `LIKE` helper anywhere; the pickers filter in memory. | HV-4, HV-9 |
| **Links into History** | The eight senders in §5.8. `PatternCalendar` renders flag-off only (the new month opens a day in place); the widget sends a local day that History reads as UTC. No registry exists. | HV-11 |
| **Local schema** | `BASE_SCHEMA_SQL` (`lib/localSchema.ts:25`), `COLUMN_UPGRADES` (`:415`), `LOCAL_WIPE_TABLES` (`lib/hydration.ts:261`; `hydration.test.ts` builds the real schema and fails on an unwiped table); `hydrateFromCloud` runs one watermark step per table (`lib/sync.ts:3156`). `event_attachments` is mirrored; `event_ai_analysis` is not. | HV-5 |

---

## 3. The screen (the design authority is round 5)

### 3.1 The pinned row and the sticky day header (H-3)

- **The pinned row:** the pet's name (the active pet; a record-scoped screen below names its record's pet, C-9), the **type pill**, the **window pill**, and the **search** button. Pinned at the top of the scroller; about 44pt.
- **The sticky day header:** each day card's header (§3.5) sticks directly under the pinned row while any of its day is on screen, and is pushed off by the next day's header. It carries the date and its counts, so mid-scroll the screen always says which day and which filter.
- **The landed day:** a strip tap (§3.4) or a doorway (§5.8) lands on a day; the day card keeps a 2pt teal-ink outline (`colorAccentInk`) and the strip cell its 2pt ring until the owner's own scroll clears both. A programmatic scroll never clears it. VoiceOver focus goes to the day's header.
- **Tapping the History tab again** returns to today: scroll to top, the strip back to this week, the landed state cleared, focus on today's header. The viewport move honours Reduce Motion (§4).
- The count line, the bowl's line (§3.3) and the strip scroll away with the list.

### 3.2 The count line (R-1)

One line under the pinned row, over **one population and one query**: every logged event except a look, the population the Patterns month counts (BRK-3). Its forms:

| State | Line 1 | Line 2 (coverage, only when true) | Doors |
|---|---|---|---|
| All types, All time | *All time · **1,094 logged** since May 14* (the pet's first record) | *1 day with nothing logged · 3 possible repeats within a minute* | *Outside the trial diet ›* while a trial overlaps the window (PMD-9) |
| All types, any other window | *Last 30 days · **195 logged*** | the same coverage clauses, over the window | the same |
| One type (or All symptoms) | *Since the trial started, Jul 26 · **13 vomits on 11 days***; under Meal, meals and treats named apart: ***30 meals and 12 treats on 20 days*** (⚠ RULED 2026-10-03, CUL-1243 (a): a treat is a meal event, and one noun over both read as *she finished most*) | coverage over the window | a symptom filter: the screen that owns the number (*The trial so far ›* under the trial window; *Vomiting over time ›* otherwise, *Symptoms on Patterns ›* under All symptoms), then *Outside the trial diet ›* while a trial overlaps the window (⚠ RULED 2026-09-25, CUL-1264) |
| A medication course | *All time · **16 logged on 16 days*** (⚠ RULED 2026-09-25, CUL-1193: was *16 doses*) | *Cetirizine HCl · Jul 1 – Sep 5 · 4 not given in full · 2 unconfirmed* (⚠ RULED 2026-10-03, CUL-1209 1(a)), then coverage over the course's days | — |
| Photographed / With a note | *June · **12 with a photo on 9 days*** | coverage | — |
| Noticed (H-9) | *(no count)* one link: ***What you noticed is on Patterns ›*** | — | — |
| Search | *Searching for **"rabbit"** · All time* | *No count here, because search reads names, not ingredients.* | — |

Rules:
- **Coverage** (*N days with nothing logged*, the gap lines' own words) appears on every window and under every filter, All time included, and says nothing when the window is fully covered (C-3). A window starts no earlier than the pet's first record (GAP-24); a course filter's coverage is over the course's own days.
- **Same-minute duplicates** are disclosed (*N possible repeats within a minute*, true of a pair and of a triple alike) using the vet report's duplicate rule, lifted into one shared module (PMD-10, §5.2).
- **A filtered count names its days** (*13 vomits on 11 days*) and the window's start date (*Since the trial started, Jul 26*).
- **An anchored window before the record names where the record starts** (⚠ v1.3, CUL-1189 · 1): when the trial or visit window's anchor is before the pet's first record, line 1 reads *Since the last vet visit, Jul 26 · record from Aug 3 · **33 logged***. The window starts at the record and coverage counts from it (GAP-24); the days before it are named, never counted as unlogged. Rolling windows and months never say it (HV-3's `recordStartsLater` is null for them).
- **A trial past its planned end says so** (⚠ v1.3, CUL-1189 · 2): inside B-422's grace, line 1 reads *Since the trial started, Jul 26 · past its planned end · **9 vomits on 7 days*** (HV-3's `trialPastTarget`).
- **A dose count reads *logged*** (⚠ RULED 2026-09-25, CUL-1193, GAP-26's wording): under a course and under Medication, line 1 counts every dose row whatever its chip (*16 logged on 16 days*, never *16 doses*, which a vet reads as 16 given), and line 2 names the ones recorded Partial, Missed or Refused (*4 not given in full*), after the course's name and span and before coverage. Nothing when none were. Then (⚠ RULED 2026-10-03, CUL-1209 1(a)) the doses recorded with no chip, in the word the vet report and the med strip use: *2 unconfirmed* (a pill hidden in a meal the pet refused), nothing when none were. So *logged* minus the named subsets is exactly the doses given, and no subtraction reads wrong. Never a delivered count. The day header follows (HV-12, CUL-1169): under a dose filter it reads *2 logged · 8 in all · 1 dose not given in full · 1 dose unconfirmed* (the last part CUL-1209), because *1 dose* beside a day naming one not given in full made a dose left unconfirmed in a refused meal read as given.
- **Every count re-derives together** after a write, a removal, a sync or a refresh (GAP-18): the line, the pill's count, the day headers, the strip.
- A month with nothing logged reads *nothing logged*, never 0. A window that is today alone says *nothing logged yet* (or *no vomit logged yet*), as today's card does.
- **A door names what it opens** (HV-12): the trial door carries its screen's own title (*The trial so far*, which draws no "before"; a before-and-since view is CUL-1258), a symptom's door names its Patterns metric in the occurrence form (*Vomiting over time ›*), and *Outside the trial diet ›* is that screen's title. The destinations are fixed (`countLineDoorHref`).

### 3.3 The free-fed bowl (H-6)

While a bowl is down, one quiet line sits under the count line, under All types and Meal only: *Always available · Royal Canin · Selected Protein PR, Dry · since Sep 10* (the shipped `FreeFeedingStrip`'s facts, restyled). Started, Stopped and Switched markers return as date-only items at the top of their days (§3.5). A vomit while a bowl is down gets **no** "after eating" line (the lane has no feeding time to measure from).

### 3.4 The strip (H-2, rule I)

One week of the Patterns month's day marks (`components/charts/DayMark.tsx`), Sunday first, **without counts**, in a scroller that snaps to the week; the arrows do the same and are the accessible path. The label is the week's range only (*Sep 13 – 19*; WBC-3).

**One pure `stripMarkOf(dayFacts, filter, window, today)`** enumerates every state (WBC-1), table-tested with its spoken label:

| State | Mark | Spoken label (PMD-13) |
|---|---|---|
| Before the pet's record | no box, date faint | "{day}, before {pet}'s record" |
| Outside the window, or a course's bounds | absent | — (not focusable) |
| Ahead of today | outlined box, date faint | "{day}, ahead" (a plain view, never a disabled button, C-7) |
| Nothing logged | grey square | "{day}, nothing logged" |
| Today, nothing logged yet | white box, today's border | "{day}, today, nothing logged yet" |
| Logged (All types) | white box, a line | "{day}, no vomiting logged, {n} logged in all" |
| A vomit day (All types) | rose fill, white date | "{day}, vomiting logged {k} times, {n} logged in all" |
| A meal left unfinished (All types, Meal) | the line **broken** | "…, a meal not finished" (the header's words) |
| The filtered kind (a symptom filter) | rose fill | "{day}, {symptom} logged {k} times, {n} logged in all" |
| The filtered kind (any other filter) | a line | "{day}, {type} logged {k} times, {n} logged in all" |
| A dose not given in full (Medication, a course) | the line **broken** | "…, a dose not given in full" |
| A dose unconfirmed (Medication, a course; ⚠ RULED 2026-10-03, CUL-1209) | the line **broken** | "…, a dose unconfirmed" |
| Logged, but not the filtered kind | white box, no line | "{day}, no {type} logged, {n} logged in all" |
| Under Noticed (H-9) | the date only, no mark | "{day}" |

- **The rose predicate per filter:** All types marks **vomit days**, as the month does (so the two surfaces never disagree about one day); a symptom filter marks its own kind; All symptoms marks any symptom. The strip's rose and the header's symptom words are registered as `SYMPTOM_TYPES` consumers in the §13a membership walk, with `stool_normal`'s decision stated (C-11).
- **The broken line** keys on a recorded rating below Most on a qualifying meal (`qualifyingIntakeMeals`: rated, never a treat, never free-fed), never on a missing rating, so CUL-1118's outcome cannot change its meaning. Under a medication filter it keys on a dose recorded Partial, Missed or Refused.
- **Marks are told apart by shape at 3:1 or better** (WBC-1): the logged line darkens from `colorAccentSoft` (1.64:1) to a token at ≥ 3:1 on white, the broken line is the same colour in dashes, and the month changes with it (one `DayMark`). `constants/theme.contrast.test.ts` pins both.
- **Bounded:** the window, the pet's first record, and a course's bounds. The back arrow disables at the edge and says why (*Earlier week · {pet}'s record starts May 14*; *… Last 30 days starts Aug 23*); the arrows' labels say they move the strip, and that a day is reached by tapping it.
- **A tap lands** on that day's card, or on the gap line that holds it (§3.1's landed state). The pager settles on the scroll's end event, never a timer (GAP-10).

### 3.5 The day card

- **The header (rule C):** the date (*Mon, Sep 21*, with *Today* on today), the total (*8 logged*), every symptom kind in rose (*1 vomit · 1 cough*), *other* entries neutral, and ***N meals not finished* in neutral grey** (H-2; qualifying meals only, never a treat). Under a filter: the filtered count first, then the day's total in the quietest ink (*2 vomits · 10 in all*; *10 logged* beside two rows read as ten more somewhere); All symptoms names each kind (*2 vomits · 1 cough · 8 in all*); a dose filter reads *2 logged · 8 in all · 1 dose not given in full · 1 dose unconfirmed* (§3.2); Meal names meals and treats apart, as the rows are titled: *2 meals · 8 treats · 10 in all · 2 meals not finished* (⚠ RULED 2026-10-03, CUL-1243 (a); *not finished* still counts meals alone, H-2). Nouns follow the record (*12 with a photo*; *formed stool*, so a day of loose stools never reads *no stool logged*; *weigh-in*). A day whose only content is a date-only item shows the date alone: it neither says *nothing logged* over the visit nor calls the visit a log, which the strip and coverage do not. Under search: the date only (R-2). The date never wraps.
- **Looks under All types (⚠ RULED 2026-10-03, CUL-1244 (b)):** an answered look is drawn as a row under All types, on the hollow bead the Noticed filter draws, placed among the day's rows by its time; it is read apart from the page, so it never enters a count, a coverage line, a run or a timing line (R-1). A look-only day is a card, and a card whose population is empty shows the date alone, never *nothing logged* over the look. Coverage still counts that day unlogged. Under any other filter and under search, looks stay out, as before.
- **Date-only items (rule L)** sit at the top of their day, above the first row, and stay visible under every filter: a vet visit (a small square mark, *Vet visit · Recheck · Riverside Clinic*, opens the visit), a course start (a short bar, *Prednisone started*), a bowl's Started / Stopped / Switched. Never counted; never the hollow bead Home uses for a look (BRK-11).
- **Rows** morning to night; the sort key is (occurred_at, id), so a same-minute pair never swaps between renders (rule H).
- **Gap lines (R-1):** the date always leads, as on the cards between them. Under All types, a run of days with nothing logged is one line (*Sun, Sep 20 · nothing logged*; *Sep 13 – 16 · nothing logged*). Under a filter, *Sep 18 – 19 · no vomit logged* spans **only closed, logged days**: it splits at an unlogged day (which gets its own line), never includes today, never starts before the type's first row or a course's start, and carries dates only. A day whose only content is a date-only item renders its card (a visit-only day is a day). Under Noticed, no gap line ever states a miss (H-9).

### 3.6 The row (H-1)

**Geometry (shipped Home's `SpineRowFrame`):** the time in a fixed left column (`TIME_W`, **60pt**; ⚠ RULED 2026-09-25, CUL-1183: round 5 drew 56, but a run across noon's first line, *11:30 AM –*, is 58.7pt of Geist at the app's 11pt and fell to three lines) that **wraps instead of cutting off** (*12:41 PM –* / *3:02 PM*; a range breaks after its dash, each time unbreakable), the category's dot on the spine (`RAIL_W`), then the content. Minimum height 44pt (GAP-9). A found time reads *by 7:02 AM* with FOUND under it; an estimated time carries ESTIMATED.

**Content by kind** (the round-5 table, restated as the contract):

| Kind | Line 1 | Line 2 and below | Never |
|---|---|---|---|
| Meal | *Meal · Royal Canin · Selected Protein PR* + WET/DRY tag | the intake chip when rated (All, Most teal; Some grey; Picked at, Refused rose); *with Prednisone* when it carried a dose | folded into a run when rated below Most, photographed, noted, carrying a live video or link (⚠ RULED 2026-12-16, CUL-3220: the link's mark has no row inside a run; Home's row shares the rule), the meal a timing line measures from, eaten within 30 minutes before any vomit (⚠ RULED 2026-10-10, CUL-1737), or a dose's vehicle |
| Treat | *Treat · …* | as a meal | counted in *meals not finished* |
| A run (rule B) | *4 meals · Royal Canin · Selected Protein PR* + chevron | *1 wet · 3 dry*; the time span in the time column | a second product, a symptom, a dose, a photo, a note, a video or link (⚠ RULED 2026-12-16, CUL-3220), a meal eaten within 30 minutes before any vomit, or midnight inside it |
| Dose | *Prednisone · in the 1:00 PM meal · picked at* | Given / Partial / Missed / Refused, the shipped chips (GAP-2) | a guessed name: the drug comes from the dose's item, else its course (GAP-25), else only *Medication* (⚠ RULED 2026-09-25, HV-6: never *no medicine named*, because an item or course that has not synced reads exactly like none; the v1 ruling on CUL-1124, carried to v2) |
| Vomit (and stool) | *Vomit · 5 min after eating* (witnessed only) + camera glyph | *Worth a call* in rose (rule 7); grey *No read yet* or *Not enough to say yet* (H-4b; ⚠ CUL-1234) | minutes on a found vomit; a calm word; the photo |
| Weight | *Weight · 8.2 lbs* (the owner's unit) | — | a trend |
| Other kinds | the type's label | — | — |
| Note (rule G) | — | one line, quoted, cut at a word, the ellipsis inside the quotes | shown before CUL-848's cue is live (§10) |
| Not saved (rule 6) | — | neutral, never rose (waits for CUL-944) | — |

- **Wrapping (BRK-12):** the name wraps to two lines, then cuts at a word; the tags and chips never cut; they follow the name or take the next line. The row's accessible label is the whole row in reading order (C-8: a truncated text still announces its full string).
- **Runs (rule B)** cross wet and dry of one product and speak their counts; any other fact breaks a run. ⚠ RULED 2026-10-10 (CUL-1715 D5, CUL-1737): a meal eaten within 30 minutes before **any** vomit (seen or found, timed or not, the first of a bout or a later one; inclusive at 30; a found vomit counts from 30 minutes before its earliest bound to its latest; across midnight on History) keeps its own row, because the timing anchor covers only a witnessed opener and runs should break more on the days a vet reads. Vomit only; another type is a new clinical call. A run's chevron says it opens here (rule D); a single row carries no chevron because every row is a door. **Open in place shows every member**, each a full 44pt row with every fact (GAP-8), on the shared open-in-place module (§4).
- **An opened run's member (CUL-1733; CUL-1715 D2, PM-ruled 2026-10-10):** the run above it already names the product, so a member leads with what tells it from its neighbours. Line 1: *Meal* (or *Treat*), the WET/DRY tag, then the intake chip when rated. Line 2: the brand and product, in the run's own second-line type (the register of *1 wet · 3 dry*). A 9pt bead (the same 2pt ground ring round a 5pt fill) centred where the 11pt bead centres, so it sits on the run's line; the time in the secondary ink, a step darker than a single row's. Every fact stays and the 44pt floor holds; the spoken label is the row's, unchanged, so VoiceOver still names the product. A row outside a run keeps the table above.
- **Both halves inline (rule E):** the dose names its vehicle (*in the 1:00 PM meal*, with the meal's intake when not finished); the meal says *with Prednisone*. The pair is the **stored link** (`paired_event_id`), never a minute match (GAP-3).
- **The timing line** is Home's shared lane, imported (GAP-1, R-3): it returns the meal it measured from, and that meal stays its own row. A refused bowl is never a meal eaten once CUL-1122 lands.
- **The read (rule 7, H-4):** one word, *Worth a call*, in rose (`colorEventSymptomInk`), only when the read's verdict is worth a call. It comes from the **one read predicate** shared with Home, the month and the Signal screen (§5.4), reads the phone's copy (§5.3) so it never waits on the network, and an unknown verdict fails toward rose. A read's status never silences it (CUL-812). Hide hides words, never the rose; only the owner's "No" (CUL-1107, when it ships) stands it down, on every surface at once. A calm read shows nothing on the row. *No read yet* (grey; ⚠ worded per CUL-1234 below) marks a row whose read was expected and never landed; with photo reading off (CUL-552), rows stay unmarked. ⚠ RULED 2026-09-25 (HV-6, the PM on the HV-5 adversarial pass's recommendation): a read that finished saying `not_enough_to_say` (status `uncertain`: the photo was unclear or did not show the subject) is not calm either; on a row whose photo this phone holds it draws the grey *Photo not read*, because nothing was really checked and an unread photo must never look like a read one. ⚠ RULED 2026-10-03 (PM, CUL-1520 docket items 11 and 12): **CUL-1233 (a)**, a calm read draws no word on any design_v2 surface, the Signal gallery included (its tile drops *Keep an eye out* and shows the photo and its date alone; the record keeps its words); **CUL-1234 (a)**, the grey mark's words are the record's *Not enough to say yet* for a read that finished unable to say, so the row agrees with the record it opens, and *No read yet* for every other case, the one phrase Home, History and the gallery share. *No read yet* replaces *Photo not read* in this spec's current rules (the H-4b ruling rows in §0 keep their words as ruled): the gallery draws a read in flight with the same words, and "not read" of a photo being read is false. The mark stays grey, never rose, never calm.
- **A removed row** leaves through the one shared reversal (`reverseLoggedEvent`, C-20) and the record screen's confirm, which names an event's note (CUL-1125).

### 3.7 Search (R-2, GAP-15)

The search button opens a field under the pinned row: *Foods, medicines, your notes*. Search is **one extra condition on the list's own pet-scoped query** over named fields: the food's brand and product, the medicine's name, the type's label, and the note (the note only once CUL-848's cue is live; until then, names and labels only). It counts nothing (day headers show the date only; the count line says *No count here, because search reads names, not ingredients.*), builds no index, and saves no history. The field's button is *Cancel*: it ends the search and clears it; the keyboard's own search key keeps it, and a drag through the list puts the keyboard away. Rows keep every fact (R-2). A search with no match names the word searched (§3.12).

### 3.8 The type sheet (H-5, H-9)

A full-width ScopeMenu sheet, every option visible, a count on every row from the query for the current window:

- *All types*, *All symptoms*, each type (Loose stool and Stool show 0 rather than hiding), *Meal*;
- *Medication*, then **one sub-row per course with a dose in the window**, keyed and bounded by the vet report's course grain (`lib/medicationHistory.ts`): *Motozol · since Jul 16 · 29*; *Cetirizine HCl · Jul 1 – Sep 5 · 16 · 4 not given in full · 2 unconfirmed*, the doses recorded Partial, Missed or Refused named after the span as Photographed names *N not read*, then those recorded with no chip, and nothing when none were (⚠ RULED 2026-09-25, CUL-1193; *unconfirmed* ⚠ RULED 2026-10-03, CUL-1209). A course's count is **every dose row logged in the window, whatever its chip**; the medication card's *Dose X of Y* counts what was given (`dosesTowardTarget`), and the two are never shown side by side (GAP-26). Absent for a pet with no course (PMD-17). Closes CUL-488 (B-688).
- *Weight*, *Other*;
- **Photos and notes** (the section's label): *Photographed* with its sub-line *N not read* (or *photo reading is off*, H-4b), *With a note*;
- **The daily look:** *Noticed*, with no count (H-9), only where the look is live for the account (`daily_look`; every account after CUL-876).

One pill always names what is filtering (the type pill shows *Vomit · 13*, tinted). "With a read" is retired; no filter exists over a read's verdict (rule 3).

### 3.9 The window sheet and the windows table (BRK-5, BRK-17, H-10, H-11)

**One window table**, local days throughout, each window with exactly one long name (the sheet and the count line) and one short name (the pill); anchored windows keep their date everywhere:

| Window | Bounds (local days, inclusive) | Sheet / count line | Pill |
|---|---|---|---|
| All time | the pet's first record → today | *All time* (sheet sub-line *since May 14*) | *All time* |
| Today | today | *Today* | *Today* |
| Last 7 / 14 / 30 days | today − 6 / 13 / 29 → today | *Last 7 days* … | *Last 7 days* … |
| Since the trial started | the trial's `TrialFacts.exposureRange` start → today, offered only while the trial runs (`isTrialRunning`, §11) and that range reaches today (never `range`; diet-trial spec §5) (⚠ v1.3) | *Since the trial started · Jul 26* | *Since Jul 26* |
| Since the last vet visit | **the latest visit strictly before today, including its day** (H-11; the report's bound) → today | *Since the last vet visit · Sep 16* | *Since Sep 16* |
| A month | the month's first → last day (clipped at the record's start and today) | *September* under a *2026* subhead | *September* |

- The default window is *All time*, a trial or not (⚠ RULED 2026-09-25, CUL-1265 (b): a trial default needs its own brief and a frame).
- The trial and visit rows are absent for a pet with none (PMD-17). History's "Last 7 days" is seven local days, and Ask's in-app link adopts the same (BRK-5, §5.8).
- **The trial window follows belief** (⚠ v1.3, §0.5): offered while `isTrialRunning` says the trial runs, dated by `exposureRange`. A trial completed or abandoned today stops being offered the same day; a trial nobody closed stops when B-422's grace ends, and inside the grace the count line says *past its planned end* (§3.2).
- **No surface restarts the day a visit is saved (CUL-1127).** The *since last visit* that did was the rundown's own unbounded `MAX(visited_at)`, reached from Home through Get ready; it takes this bound now, so History, the rundown, the report and the saved-visit moment all start the window the day after a visit dated today is saved. (§0.2's H-11 line records the ruling as it was made.)
- **Dates (H-10):** one formatter for every date and range on the screen. A date in the current year is bare (*Sep 16*); any other carries its year (*Dec 31, 2026*); a range states the year once (*Dec 27, 2026 – Jan 2*); months group under year subheads. CUL-1126 adopts the same formatter on the rundown, the report's scope line and the trial card.
- **A pet switch resets every scope** (All types, All time, search closed, the strip on this week, runs closed, sheets dismissed), and nothing carries a trial or visit date to another pet (GAP-27).

### 3.10 The record route

Every row opens the shipped record screen (`app/event/[id].tsx`) with the platform's standard push (PMD-14; no animation under Reduce Motion). It is unchanged apart from two things other issues own: CUL-848's cue at the note, and CUL-1125's Remove confirm naming the note. A vet visit opens its visit. The photo is the record's hero (rule 1: never on a list).

### 3.11 Under Noticed (H-9)

The list shows the days with a look, each look a row (the shipped look row). The count line is the one link *What you noticed is on Patterns ›*; the strip shows dates only, no marks; no gap line and no coverage clause ever state a miss; the type pill shows *Noticed* with no count. Every count elsewhere keeps excluding looks (R-1).

### 3.12 The quiet states (GAP-5)

| State | What shows |
|---|---|
| A new account, unless the record holds a date-only item | the pinned row; the strip on this week, today outlined, earlier days as before-record; the shipped empty state: ***Nothing logged yet*** / *Tap + anywhere to log {pet}'s first food or symptom. Everything you log builds up here.* No count line. |
| Today, nothing logged yet | today's card keeps its header and *Today* tag and reads *Nothing logged yet today.*; it never merges into yesterday's gap line; the count line counts only what exists. |
| Loading | the list's silhouette (skeleton), hidden from VoiceOver, until the first read answers; never *Nothing logged yet* over a read that has not answered (C-12). |
| A failed read | the shipped copy: ***Couldn't load history*** / *Something went wrong loading {pet}'s history.* / **Try again** (`EmptyState`'s text link). No strip, no count line. |
| A failed read, on the sheets | the window and type sheets say the record couldn't be loaded under their label, with **Try again** on the shared read (mock §15). (PM-approved 2026-10-04, PR-39b.) |
| A filter with no match | the record's fact, never the filter as the owner's mistake (HV-12): the kind never logged, ***No vomit logged yet*** / *When you log one, it shows up here.*; logged outside the window, ***No vomit logged in this date range*** (today: ***…yet today***) / *Change the date range to All time to see every one logged.*; an ended course with no dose, ***No Apoquel dose logged*** / *This course ended with no dose logged against it.* |
| Noticed with nothing to show | ***What you noticed shows up here*** / *Answer the daily look on Home, and the days you answer show up here.* (no look ever), else ***Nothing to show in this date range*** / *Change the date range to see the days you answered.* Never a sentence saying a day had no look (H-9). |
| A search with no match | ***Nothing matches "{word}"*** / *Search looks in food and medicine names.* (and *in your notes* only once notes are searched) |
| The record's first day | the list ends with *{pet}'s record starts here · Thu, May 14*; the strip's back arrow disables and says why |
| The next page loading | one skeleton row at the foot, then a whole day at a time |

---

## 4. Motion, Reduce Motion and focus (rule 8; WBC-2, GAP-7, GAP-28)

Each gesture maps to one of Design v2's six. Nothing else moves.

| Gesture | Design v2 | Fires when | Reduce Motion | VoiceOver focus |
|---|---|---|---|---|
| First paint | draw in (the thread draws down, rows land as it passes, words in one beat) | the list's first read answers; each visible day once, per mount identity (pet · filter · window · first day) | the still frame | unchanged |
| Open a run | open in place (the shared module) | the owner taps the run; every member opens, uncapped | geometry at once, rows fade over 150ms | stays on the run, whose label now says it hides |
| Reveal an opened run | a viewport move | an open whose first meal would rest under the plus or below the list, never a close; by the smaller of what shows the first meal and what keeps the run's line a margin below the list's top (⚠ RULED 2026-10-10, CUL-1715 D3, built CUL-1735; GAP-8's *opening never scrolls* is kept by that bound) | a jump | stays on the run |
| A read arrives | arrive (the tick is the rail) | the server answers a read the owner is watching; **ends as the resting row**, the rose word or nothing (BRK-9) | the resting row at once | the rose word announced once; a calm read says nothing |
| The wait | wait as shape | the first read is in flight | a still silhouette | hidden |
| Land on a day | a state; draw in when motion is on | a strip tap or a doorway | a jump; the outline still shows | the day's header |
| Page the strip | direct manipulation | a swipe or an arrow; snaps to the week; settles on scroll end | the arrows jump | stays on the arrow |
| Remove a row | fold, for a removal (180 out, the box closes over 300) | after the confirm, through `reverseLoggedEvent` | gone at once | the day's header |
| Open a record | the platform's own push | a row is tapped | no animation | the record's back button |
| Tap History again | a viewport move | the tab is pressed while History shows | a jump beyond one screen | today's header |

**Never:** motion on scroll; a cascade across days (the strip's week fades as one); a pulse, apart from the breathing tick while a read is pending (the named carve-out); a haptic on anything safety-bearing (the haptics guard's scan includes History v2's read). A filter or window change resets the list without animating the viewport. **Reduce Motion is known before the first frame** (CUL-1123): every programmatic scroll passes `animated: !reducedMotion`, and `false` beyond one viewport.

---

## 5. The engineering contract

### 5.1 The flag (H-8)

> **⚠ GA (2026-10-05, HV-14 / CUL-1175).** History v2 is the History tab for every account. The client no longer reads `history_v2`: the key left `ALLOWLIST_FLAG_KEYS`, the `BETA_REGISTRY` row and its shelf case went, and `hooks/useHistoryV2.ts`, `guards/historyV2FlagOff.test.tsx` and v1's screen (`components/history/`, `lib/historyTimeline.ts`, `lib/historyPage.ts`, `VisitTimelineRow`, `IntakeBadge`) are deleted. Home's first paint and open-in-place (`HomeSpine`) draw wherever `design_v2` draws Today's card, and Design v2's first spine went with the flag. No config flip was made: 1.2.0 ships with every beta on (D1 re-ruled (b), 2026-10-04). The `app_config` row stays until a data-only migration deletes it once no installed build reads it. The text below is the record of how the flag was built.

`history_v2`, a copy of `design_v2`: a migration seeding `{"enabled": false, "allowlist": []}` (the next free number; `ON CONFLICT DO NOTHING`; the Migration Safety Pre-flight in its header); the key in `ALLOWLIST_FLAG_KEYS` and `ALLOWLIST_FLAGS_UNSET`; a `BETA_REGISTRY` row (`serverCost: false`, since no Edge Function reads it); a `presentationFor` case; `hooks/useHistoryV2.ts` (eligible AND opted in, the only reader of the key); the namespace `components/historyV2/`; `guards/historyV2FlagOff.test.tsx`.

- **What rides it:** the History tab's v2 screen; and on Home, only where `design_v2` already draws the spine, the first paint and open-in-place (HV-10).
- **What does not:** the shared row's rules (HV-6), which fix design_v2's own spine (CUL-1121) and land under `design_v2` alone; the read's local copy and predicate (HV-5) and the timing lane (HV-2), which are correctness fixes on every surface that uses them; the month's marks (HV-8), a contrast fix on design_v2's month.
- **The guard:** the History tab and Home each equal their trees with `components/historyV2/` stubbed, after the non-vacuity floor (C-36). History's rows arrive async, so History's own suite also proves that flag-off issues no v2 read over a fixture that would answer (C-41).

### 5.2 The data layer (R-1, R-4)

New modules; `getTimeline` stays v1's until GA.

- **Day pages:** `readDayPage(petId, scope, cursor)` returns **whole local days**, newest first, until a page holds at least 50 rows; the keyset is `(occurred_at, id)` descending, a total order (C-42), and every bound is parsed, never compared as text (C-40). A page never splits a day, and removing a row never shifts a later page.
- **The population:** every event with `deleted_at IS NULL` except a look (the month's `LOOK_EVENT_TYPE`, exported and shared). One query shape feeds the count line, the type sheet's counts, the day headers and the strip's `DayFacts`.
- **Coverage:** unlogged days are the local days from the later of the window's start and the pet's first record, through yesterday, with no event in the population. Today is never unlogged.
- **Duplicates:** `lib/sameMinuteDuplicates.ts`, the report's `dedupeEvents` rule moved verbatim into a Deno-compatible `lib/` module over a minimal event shape. History imports it; the report adopts it in HV-15. Until then a text pin asserts `report.ts` still carries the same window and keys (the `lib/dietTrialDayMath.guard.test.ts` precedent).
- **Gap lines, date-only items and search** as §3.5 and §3.7. Search is one extra condition on the page query: `LIKE` with `%`, `_` and the escape character escaped, over the food's brand and product, the medicine's name and the type's label. `SEARCH_READS_NOTES` is a guarded `false` until CUL-848 (AC 39).
- **`DayFacts`**, one per local day, the strip's only input:

```ts
type DayFacts = {
  day: string;                       // local day key, YYYY-MM-DD
  total: number;                     // the population
  byType: Partial<Record<EventTypeKey, number>>;
  mealsNotFinished: number;          // qualifyingIntakeMeals rated below Most (never a treat, never free-fed)
  doses: Record<string, { logged: number; notInFull: number }>; // by deriveMedicationCourses key
  photographed: number;
  noted: number;
  looked: boolean;                   // Noticed shows the date; never counted
};
```

- **Windows and dates** (HV-3): `lib/historyWindows.ts` holds §3.9's table and returns `WindowBounds = { fromDay: string; toDay: string }` (local day keys, inclusive), which is all the data layer takes. The trial window reads `TrialFacts.exposureRange` (never `range`; diet-trial spec §5) and is offered only while the trial runs (`isTrialRunning`, §11) and that range reaches today; `windowTrialOf` is the one way to build it (⚠ v1.3). `lib/recordDates.ts` is the one formatter (H-10). `lib/visitWindow.ts` is the visit bound: the latest visit strictly before today, including its day, compared as parsed local days; registered in `guards/visitReaders.test.ts`; a text pin on `report.ts:873` until HV-15.
- **Scope state** (HV-3): `store/historyScopeStore.ts` holds the type filter (a type, All symptoms, a course, Photographed, With a note, Noticed), the window, the search text, the landed day and the strip's week. A pet switch resets all of it. `landOn(day)` is a one-shot request the list consumes in a ref (C-22). A read that answers for a scope or pet other than the current one is dropped.

### 5.3 The read's local copy (H-4)

A local table mirroring **only** `event_ai_analysis`'s `event_id`, `status`, `recommendation`, `updated_at` and, ⚠ AMENDED 2026-09-28 (Engines v3 PR-12, CUL-1267), its three read stamps: `photo_set_key`, `rule_version` and `engine_flags` (migration 075). Never `read_text` (the list shows no words), never `dismissed_at` (Hide never touches the rose), and never the payload stamps (`model_id`, `prompt_hash`), which describe words the phone does not hold. The DDL goes in `BASE_SCHEMA_SQL` and `COLUMN_UPGRADES`, the table in `LOCAL_WIPE_TABLES`, and a `hydrateFromCloud` step pulls it (a watermark on `updated_at`, last write wins; on an equal millisecond the seconds field decides, compared as a number, never as text). `watchAnalysisRow` writes a landed read through to it. Nothing else writes it. The stamps are the server's (075 §2b) and the copy only mirrors them. RLS is unchanged: the copy holds only what the owner already reads. The `rls-privacy-reviewer` runs on this PR.

### 5.4 One read predicate

`lib/readState.ts`: `readStateOf({ eventType, hasPhoto, copy, inFlight, readingOff })` returns

| State | Row shows | When |
|---|---|---|
| `worth_a_call` | *Worth a call* in rose | the copy says worth a call; or the recommendation is one the app does not recognise (fails toward rose); a failed re-read never takes a live one away (`escalationSurvivesFailure`, CUL-812) |
| `calm` | nothing | a finished read that said `monitor` (⚠ RULED 2026-09-25: `not_enough_to_say` is never calm) |
| `pending` | the breathing tick | a read in flight |
| `unread` | grey *No read yet*, or *Not enough to say yet* for a finished unclear read (⚠ CUL-1234) | a read was expected (`hasPerIncidentRead`, a photo, reading on) and none completed a check: it failed, was never sent, hit the cap, the phone holds no copy, or (⚠ RULED 2026-09-25) it finished saying `not_enough_to_say`. The finished verdict still rides on `readVerdictOf`'s `verdict` for a surface that speaks words (the Signal gallery keeps *Not enough to say yet*). ⚠ RULED 2026-10-03 (CUL-1234 (a)): the row speaks it too, as the mark's words; every other `unread` row says *No read yet*. ⚠ AMENDED 2026-09-28 (PR-12): also a finished calm read whose stamped `photo_set_key` does not include the photo this phone shows, because the words describe a photo that is gone; no verdict rides on it. The test is the shown photo's membership, never equality of the two sets, which need not converge (an offline replace leaves the old row on the server; a replace on another phone leaves it on this one). The stale check only ever demotes calm. It never touches `worth_a_call` or `pending`, and a read with no stamps is not checked |
| `off` | nothing (said once on the type sheet) | photo reading is off (CUL-552) |
| `none` | nothing | no read is expected |

Dismissal is not an input. Consumers: Home's spine (`nodeReadOf` delegates to it), the month (`readWorthACall` reads the copy), the Signal screen (`signalScreen.ts:617`) and History. ⚠ RULED 2026-10-03 (CUL-1200 (b), CUL-1520 item 8): the month asks the predicate about every event in its range, photo or not, and draws a call on its default layers; no layer hides it. The Signal gallery stays photos, and its count line names the episodes with no photo read as a call, each rule apart. A missing call is never drawn or spoken as an all-clear. **`guards/readState.test.ts`** reds on any other file reading `recommendation` off the table or the copy; the allow-set is the predicate, the pull, and the record screen's analysis sections, which render the words. Every new file that paints a `worth_a_call` joins the haptics guard's `ALWAYS_SCANNED` (C-16). The `adversarial-reviewer` tries to make the rose go silent.

### 5.5 What History imports rather than recomputes (R-3)

The row (lifted by HV-1); the pipeline `lib/dayNodes.ts` (a day's events in, nodes out: reads, timing lines, runs, names), which Home's `TodayCard` also calls; the timing lane (HV-2); `qualifyingIntakeMeals` / `isFinishedMeal`; `deriveMedicationCourses`; the trial predicates; `hasPerIncidentRead`; the bowl's facts (`lib/feedingArrangements.ts`); the look constant; `reverseLoggedEvent`, on the record screen, unchanged. **The row imports no write helper:** `guards/homeWrites.test.ts` walks Home's import closure, which will include it.

**The row's contract is "node in, row out."** HV-1 fixes the shape: `buildDayNodes(events, { reads, timings }) → DayNode[]`, rendered by `<DayNodeRow node>`. HV-6 changes what the pipeline returns, never its signature; HV-7 renders whatever it returns. That is what lets the three run in parallel.

### 5.6 Home's changes

- **Under `design_v2` (HV-6, HV-5):** the time column wraps; single rows lose their chevron (rule D); runs follow rule B and name the product (rule K), so a refused bowl is its own row (CUL-1121); the dose row carries its four chips and its named drug; the timed meal stays its own row; the read follows `readStateOf`, so the rose stays after Hide and the grey *No read yet* appears.
- **Under `design_v2` and `history_v2` (HV-10):** the first paint and open-in-place.
- **Home's Today line (⚠ RULED 2026-09-25, CUL-1263 (a)):** Home uses History's day header (`dayHeaderOf`), so the day's meals not finished are named on Home as on History and the two surfaces never summarise one day two ways. Built in its own issue after a Home mock frame; the Daily Recap keeps its own line unless ruled otherwise.

### 5.7 The month's marks (HV-8)

`DayMark`'s logged line meets 3:1 on white. The mock draws #0FA08B at 3.27:1; the session adds that as a glyph token or uses `colorAccentInk`, and pins both halves in `theme.contrast.test.ts` (C-1). The broken line is the same colour, dashed. On a rose day the line draws white and still breaks, so an unfinished meal on a vomit day is visible. The strip uses a count-less variant, and the month's legend swatch changes with it. A new test pins the dash, because today's tests check only test IDs.

### 5.8 Links into History (H-7)

`lib/historyDoors.ts` is the registry: one row per sender (file, the params it sends, the flag states it lands in, frozen or not). **`guards/historyDoorways.test.ts`** scans `app/`, `components/`, `lib/` and `widgets/` for a route to History, in string or object form, and reds on one the registry lacks. The expected set is derived from the repository, and the scan's blind spots are stated in the file (C-38).

| Sender | Sends | Under the flag |
|---|---|---|
| The widget (`widgets/CulpritWidget.tsx:143`) | a local day, the pet, `src=widget` | **frozen**; v2 reads `date` as a local day and `pet` once per tap (CUL-1119) |
| The month's day detail (`MonthInstrument.tsx`, `historyDayHref`) | `?day=` (a local day), `ts` | lands on the day (CUL-1073) |
| `PatternCalendar.tsx:256` | a day (flag-off calendar only) | lands on the day, read by sender |
| `lib/lookPatterns.ts:88`, `lib/lookCard.ts:164` | Noticed (and today) | the Noticed filter |
| `lib/ask.ts:308`, `app/ask.tsx:394` | a type and Ask's window; today | the window moves to local days; the trial window (CUL-498), only while History offers it for this pet today (`isWindowOffered`), else Patterns (B-378); Ask's server still counts 7 / 14 / 30 as UTC days (CUL-1251) (⚠ RULED 2026-09-25, CUL-1253) |
| `app/medication/[id].tsx:194` | Medication and the past course's key (`course`, sent in both flag states; v1 does not read it) | that course, All time (CUL-488) (⚠ RULED 2026-09-25, CUL-1253) |
| `app/rundown.tsx:99` | nothing flag off; under the flag, per tile, `window=visit` · `type=symptoms&window=30d` · `course`, with `ts` | since the last visit → *Since the last vet visit*; *None logged in 30 days* → All symptoms, Last 30 days; a past course with no regimen → that course, All time; only when the rundown is about the pet on screen, else the bare route (CUL-1252) (⚠ RULED 2026-09-25, CUL-1253) |

A landing lands on the day or the gap line that holds it, with the pill, the strip's week and the count line all agreeing (AC 37).

**⚠ GA (HV-14):** with v1 gone, the third column is simply where each link lands. A sender no longer reads a gate: Ask's reach is the trial-window fact alone, the rundown scopes by pet alone, and `lib/historyDoors.ts` keeps one landing per row.

### 5.9 Guards, added or extended

New: `historyV2FlagOff`, `readState`, `historyDoorways`. Extended: the `symptomLists` membership walk (the strip's rose per filter and the header's symptom words, C-11); the haptics guard's `ALWAYS_SCANNED`; `visitReaders`; the text pins on `report.ts` (retired by HV-15). Unchanged and in force: `homeWrites`, `geistRollout` (the search field names its `fontFamily`), `accentOnLight`, `recordPetName`, `ownerFacingCopy`, `reversePath`, `completionCard`.

---

## 6. Privacy and safety

- **Nothing new crosses a boundary.** History v2 reads the local record the app already holds. The read's local copy (§5.3) holds the verdict and three provenance stamps of a row the owner already reads under RLS (never the read's words, never the dismissal), and is wiped at sign-out. No Edge Function changes for the screen itself; HV-2 changes the timing lane on both sides, and HV-15 moves the report onto the two shared rules.
- **Notes (GAP-16, GAP-21):** the note line and searching notes wait for CUL-848's ruling and its cue at every place a note is written. Until then, the row shows no note text and search reads names and labels only. The note is never counted, summarised or sent anywhere by History.
- **Search** is local, over named fields, pet-scoped, never persisted, never logged to analytics.
- **Photos** never render on a list (rule 1); the record screen owns the photo and its signed URL (unchanged).
- **The unread mark never pressures consent** (H-4b): with photo reading off, rows stay unmarked.
- **The wipe:** any new local table (the verdict copy) joins `LOCAL_WIPE_TABLES` and the schema constants (the B-424 rule); a pet switch drops every scope (§3.9); the widget's pet applies once per tap (CUL-1119).
- **Safety invariants:** n=1 never reassures (a calm read shows nothing, never a green word); intake is not preference (a refused or picked-at meal is never folded away, the header names unfinished meals, the strip breaks the line); silence on safety (no haptic on a read).

---

## 7. Acceptance criteria (v1, flag on)

Every criterion names its test shape. "Pure" means a table test over a pure module (C-41: a rule whose effect lands below the fold is asserted over data, never through a screen). Fixtures are built the way production hands them over (C-35), time-zone honest (C-29), anchored to `Date.now()` where a window is rolling.

**The count line and coverage (R-1)**
1. The count line, the type pill's count, every day header and the strip derive from one population (every logged event except a look) and agree for every window × filter pair in a table test over a fixture record (pure).
2. *N days with nothing logged* appears on every window and filter, All time included, counts only days on or after the pet's first record and before today, and is absent when the window is fully covered (pure).
3. A filtered count names its days and the window's start date (pure; copy snapshot per form).
4. Same-minute duplicates are disclosed with the report's rule, imported from the shared module; a guard fails if History re-derives it (pure + guard).
5. After a removal, a write, a sync tick and a pull-to-refresh, every count on screen re-derives (component test over the store).
6. Under Noticed, no count, no coverage clause and no gap line render; the count line is exactly the link to Patterns (component test).
7. Under search, day headers show the date only and the count line is the search form (component test).

**The list (R-2, R-4)**
8. Pages are whole local days on a keyset over (occurred_at, id); a same-minute pair across a page seam is neither lost nor repeated; removing a row never shifts a later page (pure + query test on `node:sqlite`).
9. A filter or a search only hides rows: every row's facts (vehicle, timing line and its meal, run membership, chips, intake of the vehicle) are identical with and without any filter (pure, property-style over the fixture).
10. Gap lines span only closed, logged days, split at an unlogged day, never include today, never start before the type's first row or a course's start (pure).
11. Date-only items render at the top of their day under every filter; a visit-only day renders its card (pure + component).
12. A read that answers for a pet other than the one on screen is dropped (CUL-1120's shape; component test with a pet switch mid-read).
13. A pet switch resets every scope and the strip page; nothing carries a trial or visit anchor to the new pet (component test under every non-default scope).
14. The last row clears the + button (the shipped inset constant; layout assertion).

**The row (H-1)**
15. History and Home render a row through the same content and run modules; a guard fails if either surface builds a row another way (guard).
16. A run never absorbs a meal rated below Most, a photographed or noted meal, a dose's vehicle, or the meal a timing line measures from; a refused bowl is its own row on History **and on Home** (pure; closes CUL-1121).
17. Opening a run shows every member at full height; no member is clipped (component test measuring the open box).
18. The dose row renders all four adherence chips and names its drug from the item, else the course, else only *Medication* (⚠ RULED 2026-09-25); the vehicle pairing comes from the stored link (pure).
19. The time column never truncates at the default and the largest supported text size; a range breaks after its dash (render test at both sizes).

**The read (H-4)**
20. One `readStateOf` feeds History, Home's spine and the month; a guard fails on any other reader of the verdict fields (guard).
21. With the network off, a worth-a-call row still shows its rose word (the phone's copy); a missing verdict for a photographed row renders *No read yet* (⚠ CUL-1234; was *Photo not read*), never nothing (component test with the remote client stubbed to fail).
22. Hide leaves the rose on all three surfaces, photographed or not (the month on its default layers; the gallery's count line for an episode with no photo); an unknown or failed verdict never renders calm (pure). ⚠ CUL-1200 (b), 2026-10-03.
23. With photo reading off (once CUL-552 ships), photographed rows carry no mark and the type sheet says *photo reading is off* (component test, gated).
24. A watched arrival ends in exactly the resting row (render the arrival's end state and the resting row; compare trees).

**The strip (H-2)**
25. `stripMarkOf` returns the right state and spoken label for every row of the §3.4 table, per filter (pure, table test).
26. The strip's logged and broken lines meet 3:1 against the box, by shape as well as colour, pinned in `theme.contrast.test.ts`; the month's `DayMark` shows the same marks.
27. The pager's page, the label and the visible week always agree after a swipe, an arrow, a resize and a window change (component test; the harness measure the mock used).

**Filters, windows and dates (H-5, H-9, H-10, H-11)**
28. Every window's bounds come from the one window table, in local days; *Last 7 days* is identical on History and in Ask's in-app link (pure + the Ask sender test).
29. *Since the last vet visit* uses the report's bound function, the latest visit strictly before today, including its day (pure; shared with the rundown, CUL-1127).
30. The course sub-rows key on the vet report's course grain and count every dose row in the window, naming the ones recorded Partial, Missed or Refused (CUL-1193) and those recorded with no chip (CUL-1209); the medication card's count is untouched (pure).
31. Every date and range on the screen goes through the one formatter; a date outside the current year carries its year (pure, with a fixture crossing Jan 1).

**Motion and accessibility (§4)**
32. Every row of the §4 table has a test asserting its trigger and, with Reduce Motion resolved true before the first render, its reduced form (component tests; CUL-1123 merged).
33. VoiceOver focus lands where §4 says for the landed day, the record's back, a removal and the tab re-press (component tests on `accessibilityFocus` calls).
34. No haptic fires from History v2 on a read (the haptics guard's scan covers the new files).

**Flag and doorways (H-7, H-8)**
35. Flag off, the History tab and Home are byte-identical to today, asserted against the feature's absence (the `vetVisitsFlagOff` shape, with a non-vacuity floor; C-36, C-41).
36. The doorway registry lists every sender found in `app/`, `components/`, `lib/` and `widgets/`; an unregistered sender fails the build (guard, C-38).
37. Each registered door lands as the registry says (filter or anchor; the pill, the strip page, the count line) in both flag states and when the flag flips after mount; the widget's pet and day apply once per tap (component tests; CUL-1119).

**Copy and safety**
38. Every owner-facing string passes the `ownerFacingCopy` guard, `guards/historyV2Copy.test.ts` (which reads the strings the pure modules return, where the sink-keyed guard cannot see), and a `nyx-voice` read; no string asserts a record fact the query did not return.
39. The note never renders on a row, and search never reads a note, until the CUL-848 gate flips (a guarded constant, asserted).

**CUL-1189's rulings (⚠ v1.3)**
40. A trial or visit window whose anchor is before the pet's first record starts at the record, keeps its anchor, and its count line names where the record starts (*record from Aug 3*); a rolling window or a month on a young record says nothing (pure: `recordStartsLater`; the count line's copy is HV-7's).
41. The trial window is offered only while `isTrialRunning`, dated by `exposureRange`; inside B-422's grace its count line says *past its planned end*, and once the grace ends it is not offered (pure: `windowTrialOf` and `trialPastTarget`; the copy is HV-7's).

---

## 8. The build plan (one issue, one session)

The Linear project **History v2 · the record you can read** carries every session as an issue with its own kickoff prompt; this table is the run order. **A lane owns its files.** Two sessions in one step never edit the same file, except where a row below names a shared file; there the two edit different functions, and whichever merges second rebases.

| Step | Session | What it builds | Owns | Gate |
|---|---|---|---|---|
| **0** | **CUL-1073 + CUL-1119** (one session) | History's day link reads a local day; the widget's pet applies once per tap | `history.tsx`'s params, `useWidgetPetLink`, the month's day detail door | none; gates HV-11 |
| 0 | **CUL-1123 + CUL-1125** (one session) | Reduce Motion known on the first frame; Remove's confirm names the note | `hooks/useReducedMotion.ts` and its scroll call sites; `app/event/[id].tsx` | none; gates HV-10 |
| 0 | CUL-1120 + CUL-1124 (optional, one session) | v1's pet-switch race and dose row, live for every account until GA | `history.tsx`'s reads, `components/history/EventRow.tsx` | none |
| **1** | **HV-1** (CUL-1158) | The `history_v2` toggle, guard and namespace (the History tab gated, an empty v2 screen); the row lifted out of `components/surfaces/` into a neutral module, `TIME_W` / `RAIL_W` exported, the time wrapping; `lib/dayNodes.ts`, the one pipeline `TodayCard` now calls (behaviour-preserving) | config files, `hooks/useHistoryV2.ts`, `components/historyV2/`, the row module, `lib/dayNodes.ts`, `TodayCard.tsx` | none |
| 1 | **HV-2** (CUL-1159) + CUL-1122 | The timing lane: a refused bowl is not eating (Picked at: the Dr. Chen lens rules and records it); the lane names the meal it measured from; `generate-signal` redeploys | `lib/mealTiming.ts`, `readFeedingsSince`, the `patternsTiming` feeding query, `timingsByRow` | none |
| 1 | **HV-3** (CUL-1160) | Windows, dates, the visit bound, the scope store | `lib/historyWindows.ts`, `lib/recordDates.ts`, `lib/visitWindow.ts`, `store/historyScopeStore.ts` | none |
| 1 | **HV-4** (CUL-1161) | The record's numbers: day pages, the population, counts, coverage, duplicates, gap lines, date-only items, search, `DayFacts` | `lib/historyQueries.ts`, `lib/historyDays.ts`, `lib/sameMinuteDuplicates.ts` | none |
| 1 | **HV-5** (CUL-1162) | The read on the phone: the local copy and `readStateOf`; the spine, the month and the Signal screen read through it | `lib/readState.ts`, the copy's schema / wipe / pull, `readAnalysisRows`, `nodeReadOf`, `readWorthACall`, `signalScreen.ts`'s reader | none |
| **2** | **HV-6** (CUL-1163) | The row's rules on Home and History: runs B / D / K, the dose row, both halves, the timed meal, the read slot; closes CUL-1121 | the row module, `lib/dayEvents.ts`, `lib/spineCompaction.ts`, `compactNode` | HV-1, HV-2, HV-5 |
| 2 | **HV-7** (CUL-1164) | The screen: the list (sticky day headers, the count line, the bowl's line, day cards, gap lines, date-only items, whole-day pages, the quiet states, the pet switch, the landed day, the tab re-press, the record route) | `components/historyV2/HistoryScreen.tsx`, `HistoryList.tsx`, the count line, the day card | HV-1, HV-3, HV-4 |
| 2 | **HV-8** (CUL-1165) | The strip: `stripMarkOf`, the week pager, `DayMark`'s line (the month too) | `lib/stripMarks.ts`, `components/historyV2/WeekStrip.tsx`, `DayMark.tsx`, the month's legend, `theme.ts`, the contrast test | HV-1, HV-4 |
| 2 | **HV-9** (CUL-1166) | The controls: the pinned row, the type sheet (course sub-rows, *N not read*), the window sheet, search; closes CUL-488 | `components/historyV2/PinnedRow.tsx`, the sheets, the search field | HV-1, HV-3, HV-4, HV-5 |
| **3** | **HV-10** (CUL-1167) | Motion and focus: the first paint (History and Home), open in place, the arrival's end state, the removal, the landing, the tab re-press, Reduce Motion, VoiceOver focus | `components/motion/`, the screen's motion hooks, `TodayCard.tsx`'s motion | HV-6, HV-7, HV-8, CUL-1123 |
| 3 | **HV-11** (CUL-1168) | Links into History: the registry and its guard, every sender under the flag; closes CUL-498 | `lib/historyDoors.ts`, the guard, the senders, the screen's door hook | HV-7, HV-9, CUL-1073, CUL-1119 |
| **4** | **HV-12** (CUL-1169) | The finish pass: `pm-feature-review`, the copy pass (the door labels are placeholders), the §7 walk, the accessibility sweep, the fixes | anything the findings touch | HV-10, HV-11 |
| 4 | **HV-15** (CUL-1170) | The vet report adopts the shared duplicate rule and visit bound; the text pins retire | `generate-report` | HV-3, HV-4, CUL-1002 (the report's own deploy in flight) |
| 4 | CUL-1126 + CUL-1127 (one session) | The rundown, the app's report screen, the trial card and the v1 rows adopt the formatter and the visit bound; CUL-1127's three siblings | `app/rundown.tsx`, `lib/rundown.ts`, `app/report.tsx`, the trial card | HV-3 (any time after it) |
| **5** | **HV-13** (CUL-1171) (PM) | The device pass, the PM allowlisted: one scripted sitting | — | HV-12 |
| **6** | **HV-14** (CUL-1175) | GA: the flip, then the removal PR (the key, the shelf row, the hook, the guard, v1's screen and rows); the Tier-2 spec edits; the config row's deletion later, with the next flag closeout | the flag's files, v1's History files | HV-13's notes closed; the PM's go |
| later | HV-16 · HV-17 · HV-18 (CUL-1172 · 1173 · 1174) | The note on the row and searching notes; the *not saved* row; *photo reading is off* (folds into HV-5 if CUL-552 has shipped by then) | — | CUL-848; CUL-944; CUL-552 |

**Shared files, named:**
- Step 1: HV-2 and HV-5 both edit `lib/spineReads.ts` and `lib/spineNode.ts`, in different functions (`readFeedingsSince` and `timingsByRow`; `readAnalysisRows` and `nodeReadOf`). HV-1's `lib/dayNodes.ts` calls those four functions without editing them, and HV-2 and HV-5 keep their call signatures.
- Step 2: HV-7, HV-8 and HV-9 write into `components/historyV2/`. HV-1 creates the composition root with a placeholder for each slot (`HistoryList`, `WeekStrip`, `PinnedRow`), and each session replaces only its own.
- Step 3: HV-10 and HV-11 both touch the screen. HV-10 takes the motion hooks and HV-11 the door hook (`useHistoryDoor`, created by HV-7).

**Critical path:** HV-2 or HV-5 → HV-6 → HV-10 → HV-12 → HV-13 → HV-14: six steps. **Sessions:** 15 in the project (14 builds and the PM's pass), two bundles outside it (a third optional), and 3 gated follow-ups.

---

## 9. Persona positions and recorded conflicts

- **Designer:** the row, the strip and the sticky header as ruled; dissented on the header word's ink (rose; the PM ruled neutral) and on H-11 (anchor on today's visit; the team ruled the report's bound).
- **Data Scientist:** carried the one-population rule, the coverage clauses and the Noticed floor; dissented on H-11 (the midnight after).
- **Dr. Chen:** the exam-room questions each answered on one screen; H-11 as ruled; the dose chips all four states.
- **Jordan:** *Outside the trial diet ›* and the trial door are the two doors a diet-trial owner needed; the trial door reads *The trial so far ›*, its screen's title, since that screen draws no "before" (HV-12; the before-and-since view itself is CUL-1258); the unread mark (H-4b).
- **Sam:** a refusing cat is visible one level above the rows (the broken line, the header's words).
- **Trust and Safety:** the note gate (CUL-848), local search, no consent pressure (H-4b); residual dissent on the unread mark recorded in §0.2.
- **Mobile IA / Motion / Engineering:** the pinned row and sticky header, uncapped open-in-place, scroll-event pager, the motion table, whole-day pages, the doorway registry.

---

## 10. Dependencies and sequencing (issues outside this project)

| Issue | What it gates | Where |
|---|---|---|
| **CUL-1073** — History's day link reads a local day, `?date=` read by sender | the doorway session only (HV-11); the month's "Open in History" door | Design v2 project; step 0, any time now |
| **CUL-1119** — the widget's pet applies once per tap | the widget door's test (HV-11) | Legacy Backlog; bundles with CUL-1073 |
| **CUL-1123** — Reduce Motion known on the first render; unconditional animated scrolls | the motion session (HV-10) | Design v2 project; step 0, bundles with CUL-1125 |
| **CUL-1122** — the timing lane counts a refused bowl as eating | built inside HV-2 (one session, one PR, one redeploy of `generate-signal`) | step 1 |
| **CUL-848** — the note cue (a PM ruling) | the note line and searching notes (HV-16) | Legacy Backlog, *Waiting on PM* |
| **CUL-944** — quarantined rows | the *not saved* row (HV-17) | Backlog |
| **CUL-552** — photo-analysis consent | the *photo reading is off* state (HV-18; folds into HV-5 if it has shipped) | App Store Launch |
| **CUL-1107** — the flag review's "No" | the one act that stands the rose down; when it ships, its field joins the local copy (§5.3) and `readStateOf`, and every surface follows at once | — |
| **CUL-1133** — EN-3, four dispositions for the read | replaces the single *Worth a call*; `readStateOf` maps the new values, History's row follows, and an unrecognised value already fails toward rose | Engines v3 (awaiting greenlight) |
| **CUL-1111** — hide hides words only | the same rule, on the record and Home; History v2's predicate already assumes it | — |
| **CUL-1118** — meal ratings, exception-only | nothing (the broken line keys on a recorded rating) | — |
| **CUL-1126 / CUL-1127** — years on other surfaces (the rundown, the app's report screen, the trial card); the rundown's visit bound | one session after HV-3 merges | History v2, step 4 |
| **CUL-1002** — the vet report's second-wave deploy and cold read | HV-15 only (the report is not edited while its own deploy is in flight) | Vet report remediation |
| **CUL-1078** — v1 pagination | merged in #902; v2's whole-day pages supersede it at GA | done |
| **CUL-1120 / CUL-1124** — v1's pet-switch race and dose row | v2 builds both right (AC 12, 18); the v1 fixes are an optional step-0 session, since v1 is what every account sees until GA | Legacy Backlog |

---

## 11. Parked (not dropped)

- The **public share link** of any History view (B-253's rule 4 applies: notes excluded by construction).
- A **per-row "worth a call" filter** (rule 3 forbids a filter over a read's verdict).
- **Noticed counts on History** (H-9: Patterns owns them).
- A **month grid** on History (retired in round 3; the month lives on Patterns, one door away via CUL-1073).
- **Robust time zones** (CUL-1061) — History follows the device's zone like every surface.
- A **window over an ended trial** (*During the trial · Jul 26 – Sep 10*): v1 offers the trial window only while the trial runs.

---

## 12. Version history

| Version | Date | Change |
|---|---|---|
| 1.0 | 2026-09-24 | First build-ready spec: the PM's rulings on round 4 and the team's calls at the PM's deferral (§0); design authority round 5; the run order (§8) mirrored in the Linear project. |
| 1.1 | 2026-09-24 | §5.8: the month's row names what its door sends (`?day=`, a local day, and `ts`), as built in #904 (CUL-1073). PM-approved on CUL-1168. |
| 1.2 | 2026-09-25 | §3.6: the time column is 60pt, not 56 (CUL-1183, PM-ruled; round 5 of the mock amended to match, same URL). §2: where the row lives after HV-1 (#907). PM-approved in the HV-1 session. |
| 1.3 | 2026-09-25 | §0.5, §3.2, §3.9, §5.2, §7 AC 40–41: CUL-1189's two rulings (an anchored window before the record names where the record starts; the trial window says *past its planned end* inside B-422's grace), and §3.9's trial row made to say what #909 built (offered only while `isTrialRunning`, per §11). PM-ruled on CUL-1189. |
| 1.4 | 2026-09-25 | §3.2, §3.8, AC 30: a dose count (a course, Medication) reads *logged*, and the doses recorded Partial, Missed or Refused are named beside it, on the count line and on a course's sheet sub-row (CUL-1193, PM-ruled option (b), GAP-26's wording; round 5 of the mock amended to match, same URL). Built in #911 (HV-4). |
| 1.5 | 2026-09-25 | §3.6, §5.4, §7 AC 18: HV-6's two rulings (PM, in the HV-6 session, CUL-1163). A dose with no name on this phone says only *Medication*, never *no medicine named*; a finished `not_enough_to_say` read is `unread` (the grey *Photo not read*), never `calm`. |
| 1.6 | 2026-09-25 | §5.8: three rows of the links table say what HV-11 built (#918), under ⚠ RULED (PM approved CUL-1253, after the D1–D3 rulings on CUL-1168). The rundown's three tiles land on their own scope under the flag, and only for the pet on screen; Ask's trial link opens History only while History offers the window, and Ask's server still counts 7 / 14 / 30 as UTC days (CUL-1251); a medication's past course sends its key in both flag states. `lib/historyDoors.ts` carries the same rows. |
| 1.7 | 2026-09-25 | §3.9: the note on H-11's difference from Home corrected. The "Home" *since last visit* that restarted the day a visit was saved was the rundown's unbounded `MAX(visited_at)`, which Bundle D moved onto this bound (#920, CUL-1127); no surface restarts that day now. §0.2's H-11 line is the dated record and stays. PM-approved on CUL-1257. |
| 1.8 | 2026-09-25 | §0.6, §3.2, §3.4, §3.5, §3.7, §3.8, §3.9, §3.12, §5.6, AC 38: HV-12's final words over the placeholders (the doors name what they open, coverage *days with nothing logged*, duplicates *possible repeats*, search's no-count line and *Cancel*, headers *in all*, a dose filter *logged*, date-first gap lines, the filter's quiet states), and HV-12's four rulings: CUL-1263 (a), CUL-1264 (a), CUL-1265 (b), CUL-1266 approved. Built in #921; round 5 of the mock carries the same words (version 10, republished with this PR). |
| 1.9 | 2026-09-28 | §5.3, §5.4, §6: the read copy mirrors migration 075's three read stamps (never the payload stamps); a calm read whose stamped photo set does not include the photo the phone shows is `unread`, the rose untouched; the sub-millisecond tie in the copy's last write wins. PM-approved on CUL-1267 (Engines v3 PR-12; D-1, D-2, D-3 as recommended). |
| 1.10 | 2026-10-03 | §3.2, §3.5: CUL-1243 (a), Meal's header and count line name meals and treats apart; CUL-1244 (b), answered looks drawn as rows under All types and never counted, a look-only day a card with the date alone. PM-ruled on CUL-1520's docket (items 14 and 10), the §3.5 line approved with it. |
| 1.11 | 2026-10-03 | §3.2, §3.4, §3.5, §3.8, AC 30: CUL-1209 1(a), PM-ruled. A dose count names the doses recorded with no chip as *N unconfirmed*, after *N not given in full*, on the count line, the day header, a course's sheet sub-row and the week strip (which breaks its line on them). 2(a)'s report half (*Doses given (incl. partial)*, *Given on N of M days*) is the vet report spec's, not this one's. |
| 1.12 | 2026-10-04 | §3.6, §5.4: CUL-1233 (a) and CUL-1234 (a), PM-ruled 2026-10-03 (CUL-1520 items 11, 12), recorded under ⚠ RULED. A calm read draws no word on the Signal gallery either; the grey mark says *Not enough to say yet* for a finished unclear read and *No read yet* otherwise, on Home, History and the gallery. |
| 1.13 | 2026-10-04 | §5.4, §7 AC 22: CUL-1200 (b), PM-ruled 2026-10-03 (CUL-1520 item 8), edit PM-approved 2026-10-04 ("approve 35"). A call with no photo reaches the month on its default layers, photo or not; the Signal gallery stays photos and its count line names the photoless calls, each rule apart. Built in #1059. |
| 1.14 | 2026-10-04 | §3.12: CUL-1242 (b), PM-ruled 2026-10-03 (CUL-1520 item 9), the one-line edit approved with it. The new-account row holds *unless the record holds a date-only item*: a visit, a course start or a bowl change dated before the first log draws after the list's end (below *{pet}'s record starts here* under All types), never counted and never moving coverage, and a record holding only such items shows them under the first-log line. |
| 1.15 | 2026-10-05 | GA (HV-14, CUL-1175): §5.1 and §5.8 record the flag's retirement and v1's deletion under ⚠ GA; the header says GA. §3.12 gains the sheets' failed-read row PR-39b built, PM-approved 2026-10-04. |
| 1.16 | 2026-10-10 | §3.6 rule B: CUL-1737, PM-ruled 2026-10-10 on CUL-1715 D5 ("D5 yes, go with (a)"), the spec edit approved with the ruling; window signed off by Dr. Chen and the Data Scientist on CUL-1737. A meal eaten within 30 minutes before any vomit keeps its own row (Meal and run rows of the content table, the runs line). |
| 1.17 | 2026-10-10 | §4: the *Reveal an opened run* row, PM-ruled 2026-10-10 on CUL-1715 D3 ("I like everything you have", read as (a)), the row approved with the ruling; built in CUL-1735. A run opened out of sight moves the list just far enough to show its first meal, bounded so the run's own line stays on screen; never on a close. |
