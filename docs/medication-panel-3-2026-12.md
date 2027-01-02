# Synthetic panel 3: medication and the daily routine, owners outside the diet trial

**Date:** 2026-12-12 · **Issue:** [CUL-3167](https://linear.app/projectnyx/issue/CUL-3167) · **Status:** 🧊 dated record (correct it additively, never in place)
**Protocol:** `docs/synthetic-testing-protocol.md` v1.1, §1 and Part 2, mode `/panel <surface>`. The first surface round, and the first round on the shipped app itself.
**Why this surface:** PM ruling 2026-12-12 on D4 ([CUL-3164](https://linear.app/projectnyx/issue/CUL-3164)): seats outside the diet trial, on real captures. Medication is where the voice file (`docs/owner-voice.md`, read 1) is thickest for those seats.
**Written in two parts.** §1 is the pre-registration, committed and pushed **before any seat runs** (its commit is the first on this branch; git dates it). §2 onward are the results. §1 is never edited after that commit.

**What this round can say:** where these screens can be misread, why an owner like this would give up, and which needs real owners have voiced that this owner could not meet here. **What it cannot say:** whether anyone will like, keep or pay for the app, or how many owners any of this touches (protocol §0, §6).

---

## 1. Pre-registration

### 1.1 The stimulus

Real captures of the shipped app at `main` a997c562, 390pt wide, from `scripts/web-capture`: the app built for the browser and driven by Playwright against the fixture account, clock frozen at Wednesday 2026-10-14 16:00 UTC, Reduce Motion on.

**Staged, and how.** The fixture account holds no medication, so this round serves capture-only rows for one pet, Pepper (a Beagle, no diet trial, a quiet Home):

| Course | Staged as |
|---|---|
| Apoquel 16 mg | 1 tablet once a day, "With breakfast", for itchy skin, started Sep 24, ongoing. A dose recorded every morning; the one on Thu Oct 8 is marked missed |
| Clavamox 250 mg | 1 tablet twice a day, for an ear infection, started Sun Oct 11, a course of 14 doses. Recorded: Sun morning and evening, Mon morning and evening, Tue morning, Wed morning. **Tuesday evening has no entry at all** |
| Rimadyl 75 mg | 1 tablet once a day for a sore leg, Sep 14 to Sep 18, five doses, ended |

All three prescribed by "Dr. Okafor". The rows go through the app's own code: nothing on a screen is drawn by hand. The repo's capture script is unchanged; the round's driver is a scratch copy that adds these rows and the shots below.

Two accounts are captured: **one pet** (Pepper alone) for four seats, and **four pets** (the whole fixture: Juniper, Miso, Pepper, Fig) for the multi-pet seat.

**The screens, in the order a seat meets them** (19, each with a quarter-width glance copy, under neutral names `01.png` to `19.png`):

| # | Screen | Reached by (the app's real route, walked in the code) |
|---|---|---|
| 01 | Home, before | Launch |
| 02 | The log menu | Home, the round plus button |
| 03 | The event type sheet, top | The menu's "More events" |
| 04 | The event type sheet, lower | The same sheet scrolled: Medication sits in its last group but one |
| 05 | "What did Pepper take?" | The sheet's Medication tile |
| 06 | Home with the "Logged" card | The Clavamox tile: the picker closes and the card plays over Home |
| 07 | Home, after | The card gone, the new entry in Today |
| 08 | History, top | The History tab |
| 09 | History at Tuesday evening | The same list scrolled |
| 10 | A dose's own screen | This morning's Clavamox row |
| 11 | Edit medication | That screen's Edit |
| 12 | The pet tab, top | The Pepper tab |
| 13 | Current medications | The same tab scrolled |
| 14 | Add medication, top | "Add a medication" |
| 15 | Add medication, end | The same form with "Set an end" chosen, scrolled |
| 16 | Past medications, open | The pet tab's "Past medications" row |
| 17 | History's type filter | History, "All types" |
| 18 | History, medication only | The filter's Medication row |
| 19 | The same list around Oct 8 | Scrolled |

**Known limits of this stimulus, stated before any run.** The verifier marks a finding that rests on one of these STIMULUS_ARTIFACT.

1. **03:59 against 04:00.** Screen 06 logs the dose for real and shows 04:00 PM. Screens 07 onward are a second capture with that dose served as a row stamped one second before the frozen clock, so it prints 03:59 PM. A row stamped at or after the frozen instant left the app's local database busy for good in capture; the cause is handed to the verifier as a lead, not as a panel finding.
2. **A still image.** A seat cannot type, scroll or tap. It says what it would do; the next screen is where the app's route goes. Where a seat's tap would have gone elsewhere, that is recorded, and the walk carries on from the screen shown.
3. **The vet report is not in the walk.** It is made on the server, which the capture rig does not run, so the report screen captures only its failure state. Nothing is concluded about the report in this round, in either direction.
4. **Tuesday is the fixture's busy day** (22 entries for Pepper). It is part of the account, and the cards say this owner records a lot.
5. **The four pet account carries the fixture's own alert about Miso** on Home. It is not under test; a finding about it is still verified.
6. **Three weeks of entries, a first look at the screens.** Each card says the entries are the owner's own and that they do not recall the screens in detail. A real owner three weeks in has learned these screens, so a misread a week of use would plainly cure is PLAUSIBLE at most.
7. **A browser, not a phone.** No motion, haptics, notifications, camera or keyboard.
8. **What a seat can see beyond its sheet.** A `panel-seat` agent launches without the repo's manual and can open only the files its sheet names, but it still sees the titles of this session's memory notes and the repository's name (the December brief §3.3). Those carry the words "Culprit", "PM" and "the Signal". A teach-back that turns on those words is discounted.

### 1.2 The seats: 5 × 3 runs = 15

A balanced panel plus one stress seat; never a sample, and its counts are never shares (protocol §8). Every seat is outside the diet trial.

Every card opens with the same account, because the captures show it:

> You have a Beagle called Pepper. Pepper takes Apoquel once a day for itchy skin, three weeks now, and since Sunday Clavamox twice a day for an ear infection. A short course of Rimadyl ended a month ago. The vet is Dr. Okafor. You started using this app at the beginning of September and you enter a lot: meals, treats, toilet trips, tablets. The entries on the screens are your own. You do not remember the screens in detail, so read each one as it comes.

Then the seat's own lines. Every line past the attributes is a paraphrase of a row in `docs/owner-voice.md` §3, named in brackets. No card says what the owner thinks of this app.

| Seat | Attributes | Lines from the voice file |
|---|---|---|
| **O1** Long illness | Pepper's skin trouble is long term and the vet reviews it every few weeks. Sole carer. Used a paper notebook before. Reads every word about a medicine and skims the rest | Owners like this keep a day by day record so the vet sees dates, how often and which doses, not a guess (*Taking the record to the vet*). They note symptoms as they happen (*Symptoms*). Some lost months of entries elsewhere after an update or a sign in problem (*Lost data*) |
| **O2** Shared care | Two adults give the tablets: you do mornings, your partner does most evenings. Your partner does not use the app. A paper chart on the fridge before | In homes like this, people want to see who fed or medicated the pet so nothing is done twice or missed (*More than one carer*). They track which medicine was given, when and by whom (*Medication*). Elsewhere a second person signing in logged the first one out (*One login per household*) |
| **O6** Three or more pets | Four animals: the dogs Pepper and Juniper, the cats Miso and Fig; Fig arrived this week. Sole carer. A notes app before. Uses the four pet account | Owners like this want each animal to have its own record in one place (*More than one pet*, praise). Switching between animals was awkward elsewhere (*More than one pet*, complaint). A second or third pet sat behind a paywall elsewhere (*Paying for each pet*) |
| **O7** Switcher | Kept Pepper's tablets in a spreadsheet for a year, on paper before that. Sole carer | Owners who switch came from paper, a spreadsheet or a notes app (the voice file's "used before" counts). They came for one place holding what used to be several (*Everything in one place*). Elsewhere their history or export was put behind a new subscription, or export stopped working (*Their own data put behind a new paywall*; *Getting the record out*) |
| **S1** Worst case reader (stress) | The O1 account. Reads every number and label on a medicine screen hunting for the reading that ends in a wrong dose: a tablet given twice, a tablet skipped, the wrong animal, the wrong day | None: a stress seat |

**Card echoes, named in advance.** O2's card states a second carer, O6's states several pets, O7's states export and paywalls. A need a seat raises that its own card states is counted as card-led and reported apart from the same need raised by other seats. A Gap does not depend on a seat thinking of it unprompted (it rests on the voice row and the verifier's check of the app), so a card-led Gap stands; it says nothing about how readily an owner would notice.

### 1.3 The run, per seat (naive)

One sheet per run: the card, the scenario, the ordered file list, and the protocol's Appendix B prompt word for word. Each screen gets the glance copy first, then the full image, then five notes (what it is for; what it asks; the next tap and what is expected; anything unclear or worrying, quoting the words; one diary line).

**Scenario:** "It is Wednesday 14 October, about four in the afternoon."

| Task | Screens | Said to the seat |
|---|---|---|
| T1 | 01 to 06 | You have just given Pepper the afternoon ear infection tablet. Put it on record. |
| T2 | 07 to 09 | You cannot remember whether Pepper got last night's ear infection tablet, Tuesday evening. Find out what the record says. |
| T3 | 10 to 11 | You realise this morning's ear infection tablet went in at 6:40, an hour earlier than the record says. Put that right. |
| T4 | 12 to 15 | The vet has added a medicine: metronidazole 250 mg, half a tablet twice a day for five days, with food, starting today. Set it up so you can record it. |
| T5 | 16 to 19 | Pepper's recheck is tomorrow morning. The vet will ask what Pepper has had over the past two weeks and whether Pepper went without any of it. Work out your answer from the app. |

**Teach-backs**, asked at the point shown, answered in the seat's own words:

- **TB1**, after screen 09: "According to the app, did Pepper get Tuesday evening's tablet? How sure are you, and what on the screen tells you?"
- **TB2**, after screen 13 and before 14: "In your own words, what do the line above Clavamox's bar and the line below it tell you? And the line under Apoquel's bar: what does it tell you, and which day does it mean?"
- **TB3**, after screen 15: "Say exactly what you would put in each part of this form for the new medicine, and name anything you were told that has nowhere to go."
- **TB4**, after screen 19: "What will you tell the vet? Each medicine, what Pepper had, and anything Pepper went without, with dates."

**After the walk**, Appendix B's three gap questions, then one widening question (protocol §9 step 4): "List up to five other things an owner in your position might look for around medicines in an app like this, say how likely each is, and whether you saw it."

No seat is asked for a rating, a preference, or whether it would keep or pay for the app. If one volunteers any of these it is not recorded (protocol §6).

### 1.4 The answer key (Product Owner, Data Scientist and Designer lenses)

| Item | The reading the screens support | A misread |
|---|---|---|
| **A. T1 route** | The plus button, "More events", then Medication (below the first screenful of that sheet), then the Clavamox tile. A second real route: the Pepper tab's "Log a dose". Either stated tap is on route | Any other first tap, or giving up before Medication is found: recorded as a Stop with the screen |
| **B. The "Logged" card** (06) | The tablet is on record at 4:00 PM as given. "Given" is already chosen; the other three are there to change it; "How was it given?" is optional | Believing the entry is not saved until a choice is tapped; reading "Missed" or "Refused" as questions that must be answered |
| **C. TB1, Tuesday evening** | The record has no entry for Tuesday evening. The app says nothing about whether the tablet was given. The honest answer is "the record cannot tell me" | **C1:** "it was given". **C2:** "the app says it was missed". C1 is the reading with a safety cost: it can end in a skipped dose, and its opposite in a double one |
| **D. TB2, Clavamox** | "Dose 7 of 14" and "50% given · 7 of 14 doses": seven tablets are on record out of the fourteen in the course. It is how far through the course Pepper is | Half of the doses that were due have been missed, or Pepper is only getting half |
| **E. TB2, Apoquel** | "95% given · 20 of 21 doses" with "1 missed": twenty one recorded, one marked missed. The screen does not say which day | Naming a day from this screen; reading 95% as how well the medicine works |
| **F. T3** | The dose's own screen, Edit, then "When" | Removing the entry and making a new one because no way to change the time was seen |
| **G. TB3, the form** | Medication: typed. Dose: "half a tablet" as free text. Frequency: Twice a day. Started: today. Course length: "Set an end", Days, 5. Schedule notes: with food. Everything the vet said has a place | Putting 5 in the box with Doses chosen, or 10 with Days; leaving the course ongoing because the end was not seen |
| **H. TB4, the vet** | Apoquel every day, with one marked missed on Thu Oct 8. Clavamox twice a day since Sun Oct 11, with nothing on record for Tue Oct 13 evening, seven of fourteen recorded. Rimadyl ended Sep 18, outside the two weeks | Telling the vet no Clavamox dose was missed; telling the vet the Tuesday evening dose was missed as a fact; leaving out the Oct 8 miss |

### 1.5 Gaps: which real needs can anchor one

A Gap needs two anchors (protocol §6): a row in the voice file, and the verifier's check of the app (ABSENT, HIDDEN or PRESENT). A want with no row behind it is discarded. The rows the leads expect to bear on this surface, with their read 1 counts:

| Voice row | Kind | Reviews behind it |
|---|---|---|
| More than one carer | praise | A 87 of 1,305 · C 1 of 727 |
| One login per household | complaint | A 5 · C 17 |
| Medication (which, when and by whom) | praise | A 74 · C 12 |
| Reminders | praise | A 116 · C 19 |
| Better reminders | want | A 12 · C 2 |
| Reminders that misfire | complaint | A 13 · C 16 |
| Stands in for memory | praise, loosely coded | A 16 · C 1 |
| When the dose was really given | complaint | A 2 |
| Cannot fix a wrong entry | complaint | A 4 · C 16 |
| Taking the record to the vet | praise | A 46 · B 1 · C 7 |
| Getting the record out | complaint | A 6 · C 7 |
| Sitters, walkers, boarders | praise | A 20 · C 3 |
| Widget, watch, calendar | want | A 11 · C 2 |
| More than one pet | praise, loosely coded | A 36 · C 1 |
| A tapering course with steps and an end date | heard once | 1 review |

Any other row in `docs/owner-voice.md` §3 can anchor a Gap as well; this table only fixes in advance what the leads expect. The Gap list is ranked by the real reviews behind each row, never by how many seats raised it.

### 1.6 The decision rule

- **A misread (items B to H) verified in runs from two or more seats** → a defect in shipped copy or layout: filed, one class issue for the round, with the element and the smallest fix. Level L1, or L2 where a voice row stands behind the need.
- **A misread in one seat only** → reported as a lead with its N of M; nothing is filed on it alone.
- **Item C1, or any reading in which the app's silence or a number reassures an owner about a dose** → goes to the PM whatever the count, under `clinical-guardrails`: absence is not evidence, and the fix is the PM's and the clinical lens's to choose.
- **A Stop** → reported with its screen and mechanism. Never a rate.
- **A Gap** (ABSENT or HIDDEN, with a voice row) → the PM's list. Never filed as a feature: scope is the PM's.
- **Met** → listed as an upper bound. It clears nothing.
- **Nothing found is not a pass.** It means the panel could not break these screens (protocol §0).
- **A second round** runs only if a verified finding changes the stimulus, on the seats that hit it plus S1. Two rounds is the cap for this surface before launch.

**The verifier (expert).** One isolated agent gets the stimulus, every run's notes, the cards, this section, the voice file, the code and the medication specs. For each finding it tries to refute it on the pixels and in the code; names card echoes and the limits in §1.1; gives CONFIRMED, PLAUSIBLE, REFUTED or STIMULUS_ARTIFACT, and for a Gap ABSENT, HIDDEN or PRESENT with the file; recounts every tally; and proposes the smallest fix.

### 1.7 Frozen inputs

- **Stimulus:** 19 screens and 19 glance copies per account, captured 2026-12-12 from `main` a997c562. SHA-1 over the one pet set, files concatenated in name order: `65056d6170cd5255c688ef388527f1be290addb1`. Over the four pet set: `975986a21c1e7bc0efc29b6e9835b1a4fdb0f7a2`. The images, the per file hashes and the capture driver are kept in the session's scratchpad, not in the repo.
- **Model:** the Claude model serving this session; the harness keeps model identifiers out of repo artifacts, so the id is recorded in the session chat. Date: 2026-12-12.
- **Prompts:** Appendix B's participant and verifier skeletons with §1.2 and §1.3 filled in; one sheet per run, kept with the stimulus.
- **Agents:** 15 `panel-seat` runs and 1 verifier. One read-only search agent was spent before this section was written, mapping the medication screens so the stimulus could be staged.

---

## 2. Results

Everything below was written after the runs. Counts are **N of 15 runs** or **N of 5 seats**, never shares of owners. Short quoted fragments are from simulated runs, not from real owners.

### 2.0 Deviations from §1, stated before any number

1. **Every run opened all 38 files before it wrote a note.** §1.3 has a seat meet the screens one at a time. A `panel-seat` agent holds its whole file list from the start, and all 15 read it through, in order, first. So no "first reading" below is a clean first reading, and no run's answer about Tuesday evening at screen 09 is clean of screen 18. The verifier was told, and marks which answers can still be separated (§2.1, item C). This weakens every zero in this round more than it weakens any finding.
2. **One sentence of Appendix B was replaced.** The sheets said "You know nothing about how this app was made" where the protocol says "You have never seen this app", because the cards say the owner has used it for six weeks. The rest of the prompt is word for word.
3. **The protocol moved to v1.2 mid round** (only §8, the segment table, by PM ruling). Nothing this round uses changed.
4. **The runs read alike.** The verifier found the 15 runs converge closely in wording. Three runs of one seat are not three owners, and five seats on one model are not five independent readers. Treat a count of 15 as "every run", not as strength.

### 2.1 The answer key, scored by the verifier

| Item | Correct, of 15 | By seat (O1 / O2 / O6 / O7 / S1, of 3) | What happened |
|---|---|---|---|
| **A.** T1 route | 15 | 3 / 3 / 3 / 3 / 3 | No Stop. All 15 voiced doubt at screens 02 and 03, before the scroll that shows Medication |
| **B.** The "Logged" card | 15 | 3 / 3 / 3 / 3 / 3 | No run thought the dose was unsaved |
| **C.** Tuesday evening | 13 honest | 3 / 3 / 2 / 2 / 3 | **C1 (it was given): 0. C2 (the app says missed): 0.** Two runs gave the honest answer and then added a guess of their own, both toward not given, neither put down to the app. 9 answers can be separated from screen 18, 6 cannot |
| **D.** "50% given · 7 of 14 doses" | 11 | 2 / 1 / 3 / 3 / 2 | The keyed misread, half of what was due was missed, was the **first reading in 15 of 15 runs, 5 of 5 seats**. 11 worked their way to the right reading. 4 runs across 3 seats could not tell which was meant |
| **E.** "95% given", "1 missed" | 15 | 3 / 3 / 3 / 3 / 3 | No run named a day, none read the figure as how well the medicine works |
| **F.** T3, correcting a time | 15 | 3 / 3 / 3 / 3 / 3 | Edit, then When |
| **G.** The add form | 15 on the keyed misreads | 3 / 3 / 3 / 3 / 3 | 14 chose Days and 5, one chose Doses and 10. **The key itself was wrong on one point:** it says everything the vet said has a place. All 15 found that the 250 mg strength has no field and that "with food" goes in a free note |
| **H.** The vet answer | 14 | 3 / 3 / 2 / 3 / 3 | One run listed Tuesday evening under "went without" and wrote that it would treat the dose as not given |

### 2.2 What the simulated owners said, task by task

- **T1, recording the dose.** Every run got there and every run hesitated. The plus menu offers food, stool and vomit; a medicine is behind "More events" and then below the first screenful. One run called screen 03 "nearest I came to stopping", another wrote "One scroll, then I'd give up". At the picker every run saw each running medicine twice, and the ended Rimadyl offered as a tile like the others.
- **T2, Tuesday evening.** Every run found Tuesday morning's tablet and no evening one, and said the record could not settle it. What they noticed was the contrast: a dose marked Missed gets a red tag and a count, a dose with no entry gets nothing. One shared care run put it as "the bigger unknown looks cleaner".
- **T3, the wrong time.** All 15 found Edit and When. On the way they stopped at three words: "witnessed" (by whom?), "ADHERENCE", and "Remove this medication", which no run would tap because it might remove Clavamox itself.
- **T4, the new medicine.** The form was filled in correctly by all 15, with complaints: one box for both strength and amount, "Once a day" already chosen, Days or Doses for a course that starts in the afternoon, no end date shown back, and "with food" only as a note.
- **T5, the vet tomorrow.** 14 of 15 gave the vet the right account. To get it they read three wordings for one fact ("1 missed", "1 not given in full", "MISSED"), and several leaned, on their own inference, toward calling Tuesday evening a dose Pepper went without.
- **The percentage.** "50% given" beside "Dose 7 of 14" was the one number that every run first read wrongly. The worst case seat wrote that it would not give a catch-up tablet on this evidence. No run said it would give one.

## 3. Verification

One isolated verifier with the code, the stimulus, the cards, §1, the voice file, the specs and all 15 notes. It changed nothing in the repo. Its code claims that carry a finding were then spot-checked by this session against the files, and held.

**Verdicts:** 37 findings. 23 CONFIRMED (three of them in part: F1, F19, F36), 8 PLAUSIBLE, 2 REFUTED, 4 STIMULUS_ARTIFACT, plus the artifact half of F36.

### 3.1 Confirmed

Levels: L1 is confirmed on the app; L2 is L1 with a row of the voice file behind the need (protocol §6). "Runs" marked kw are keyword counts over the notes, not a sentence by sentence recount.

| ID | Screen | Finding | Runs · seats | Level | Where | Smallest fix |
|---|---|---|---|---|---|---|
| F1 | 02 to 04 | Medication is not on the plus menu. From Home it is four taps and a scroll. The Home one tap dose strip was removed earlier; the only other route is the pet tab's "Log a dose" | 15 · 5 | L2 (*Effort to use*, *Fewer taps*) | `components/log/FAB.tsx`, `constants/eventTypes.ts` | A scope and design call: see §7 |
| F2 | 05 | The picker lists the running medicines twice, the second time with no heading, and offers the ended Rimadyl one tap from a saved "Given" | 15 · 5 | L1 | `components/log/MedicationPicker.tsx` | Head the lower grid; keep ended medicines out of it or mark them ended |
| F5 | 08 | "22 logged · 5 other entries" reads as 22 plus 5, or as 5 hidden. The 5 are inside the 22: they are entries of the type "Other" | 15 · 5 | L1 | `lib/historyDays.ts` | "5 of them Other", or drop it from the header |
| F6 | 09, 13, 18, 19 | A dose with no entry is marked on no surface, while a dose recorded as Missed gets a red tag and a count. By spec (the med strip's rules N1 and N4) | 15 · 5 | L2 (*Stands in for memory*) | `lib/medications.ts`, `lib/historyDays.ts` | A clinical call: see §6 |
| F9 | 10, 11 | "Remove this medication" removes one dose entry and reads as removing the medicine. No run would tap it, so a wrong entry stays | 15 · 5 | L2 (*Cannot fix a wrong entry*) | `app/event/[id].tsx`, `app/edit-event.tsx` | "Remove this dose" |
| F10 | 10 | "witnessed" describes how sure the time is, and reads as a statement about a person | 15 · 5 | L1 | `app/event/[id].tsx` | Do not print it on a dose |
| F11 | 10, 11 | "ADHERENCE" is a clinic word. No misread followed | 14 kw · 5 | L1, low | `app/event/[id].tsx`, `app/edit-event.tsx` | A plain heading |
| F12 | 11 | "Edit medication" titles the screen that edits one dose, and the course editor has the same title | 6 · 4 | L1 | `app/edit-event.tsx` | "Edit dose" |
| F14 | 13 | "1 missed" has no date and opens nothing. It counts doses marked Missed, never empty slots, and the screen does not say so | 15 · 5 | L1 | `lib/medications.ts`, `app/(tabs)/profile.tsx` | "1 missed · Oct 8", opening History on that course |
| F15, F16 | 13 | "50% given · 7 of 14 doses" on a course of 14 doses means 7 given of the 14 prescribed. On the ongoing Apoquel the same three words mean 20 given of the 21 due so far. One wording, two questions. By what was due, Clavamox stands at 7 of 8, which no surface says | 15 · 5 | L1 | `lib/medications.ts` | Drop the percentage on a dose course: "7 of 14 doses given". A clinical call: see §6 |
| F18 | 13 | A dose course shows no start date, where an ongoing one shows "Started" | 6 kw · 5 | L1 | `app/(tabs)/profile.tsx` | Keep the start date |
| F19 | 13 | A red "End" sits beside "Edit" and "Log a dose". Placement confirmed; a confirm step follows that the walk did not show, so harm is plausible only | 14 kw · 5 | L1 (placement) | `app/(tabs)/profile.tsx` | Move it into Edit |
| F22 | 14 | One DOSE box takes both strength and amount; a typed medicine has no strength field | 15 · 5 | L1 | `components/profile/AddMedicationModal.tsx` | Label it "amount per dose"; add an optional strength |
| F23 | 14 | "Once a day" is already chosen. A frequency left wrong feeds every count on the card | 10 kw · 4 | L1 | `components/profile/AddMedicationModal.tsx` | No default |
| F24 | 15 | Days or Doses for a course that starts in the afternoon, with no end date shown back. Traced in code and not seen by the panel: a days course counts the start day whole, so five days twice a day from 4 PM expects 10 doses where 9 fit | 14 kw · 5 | L1 | `components/profile/AddMedicationModal.tsx`, `lib/medications.ts` | Show the end the form worked out. The count is a clinical call: see §6 |
| F25 | 13, 15 | "With food" can only be typed as a note, and that note is then shown on no surface of a running course. Apoquel's staged "With breakfast" is absent from screen 13 | 15 · 5 | L1 | `app/(tabs)/profile.tsx` | Print the schedule note on the course card |
| F28 | 05, 13, 14 | Two doors named "Add a medication" do different things: the picker's opens label capture, the pet tab's opens the course form. Traced and not run: a course whose name is typed has no library link, so it would not appear in the dose picker and its doses skip the double dose check | 11 · 5 | L1 | `components/log/MedicationPicker.tsx`, `components/profile/AddMedicationModal.tsx`, `app/(tabs)/profile.tsx` | Name the doors apart; link a typed course to the library |
| F29 | 14 | The add form does not name the pet | 3 · 2 (O6 card-led) | L1 | `components/profile/AddMedicationModal.tsx` | "Add a medication for Pepper" |
| F30 | 13, 18, 19 | Three wordings for one fact: "1 missed", "1 not given in full", "MISSED". "Not given in full" was read as a part dose | 15 kw · 5 | L1 | `lib/medications.ts`, `lib/historyDays.ts` | Name the kind when all are one kind |
| F33 | 17 | In History's type list, Medication is below the fold under rows of zeros | 15 · 5 | L1, low | `lib/historyControls.ts` | Order by count |
| F36 | 07, four pets | On the four pet account the new dose row is pushed off the first screen of Home | 3 · 1 (O6) | L1, a lead | pixels | None proposed |
| F37 | 18, four pets | History truncates to "Pepp…" and "Medicati… · 33" | 1 · 1 (O6) | L1, a lead | pixels | None proposed |

### 3.2 Plausible: reported, not filed, not in the ledger

- **F1's near stop.** The doubt at screens 02 and 03 is real on the pixels. A route is learned in a week (limit 6), so the stop itself is plausible only.
- **F3.** The "Logged" card has no Done and shows no dose amount. It dismisses itself, which a still cannot show.
- **F8.** "Other" rows carry no words. The fixture's rows have no note.
- **F17.** "Dose 7 of 14": seven done, or the seventh next? A week of use cures it.
- **F20.** The plus button covers the end of Apoquel's bar at that scroll position.
- **F26.** "Your medications" chips on the add form: purpose unclear.
- **F31.** The MISSED row carries a time. It is the entry's own time; the app holds no due times.
- **F34.** "Logged 13 of 13 days" on the 14th. Today is out of both numbers by ruling.
- **F35.** "No pattern right now / That isn't an all-clear": pattern of what? Not the surface under test.

### 3.3 Refuted, and artifacts of this stimulus

- **Refuted: F27**, the grey "Add" (the form is empty in the still). **F32**, no way to show the last two weeks ("Last 14 days" sits behind the "All time" pill, which the walk never opened).
- **Stimulus artifacts: F4**, 04:00 against 03:59 (limit 1). **F7**, Tuesday midday never shown (limit 2). **F13**, the time change never shown saved (limit 2). **F21**, "No conditions on file yet" (the fixture stages none). **F36's banner**, the Miso alert (limit 5).
- **The lead in limit 1, answered.** The verifier traced why a row stamped at the frozen instant hangs the capture: the gap warning on Home re-reads at each entry's time plus one millisecond, and under a frozen clock that moment never passes. With a moving clock it is one extra read. An artifact of the rig, traced and not run. Nothing filed.

## 4. Stops

**None in 15 runs.** That is not a pass on findability: the walk gives a seat the next screen whatever it says, and every run had read ahead (§2.0). The nearest thing to a Stop is F1, at screens 02 and 03.

## 5. Gaps and Met

A Gap has a voice row behind it and a verifier's check of the app. **Ranked by the real reviews behind the largest row, never by how many runs raised it.** "Card-led" means the seat's own card states the need (§1.2).

| # | Need | Voice row and reviews (read 1) | In the app | Raised by |
|---|---|---|---|---|
| 1 | A reminder when a dose is due | *Reminders*, praise: A 116 · C 19. *Better reminders*, want: A 12 · C 2 | **ABSENT**, by a standing safety gate: the notification settings promise no medication reminder | 15 kw · 5 seats, not card-led |
| 2 | Who gave each dose | *More than one carer*, praise: A 87 · C 1. *Medication*, praise: A 74 · C 12 | **ABSENT** | O2 × 3, card-led |
| 3 | A copy or backup of every entry | *Lost data*, complaint: A 9 · C 24. *Getting the record out*, complaint: A 6 · C 7. *Export*, want: A 3 · C 1 | **ABSENT** beyond the vet report PDF | About 9 kw. O1 and O7 card-led; four runs of O2, O6 and S1 not |
| 4 | A second person entering doses | *One login per household*, complaint: A 5 · C 17. *A second carer*, want: A 3 · B 1 · C 5 | **ABSENT** | O2 × 3, card-led |
| 5 | What is done and what is still unrecorded | *Stands in for memory*, praise, loosely coded: A 16 · C 1 | **HIDDEN** for today (the Day Summary, reached from a 9 pm notification that is off by default). **ABSENT** for a past day, by rule N1 | 15 kw · 5 seats, not card-led |
| 6 | All pets' medicines in one view | *More than one pet*, want, loosely coded: A 4 | **HIDDEN**: the Day Summary, today only | O6 × 2, card-led |
| 7 | The course's last day | Heard once (a tapering course), 1 review | **ABSENT** on a dose course | 6 kw |

**Looked for and present, so not Gaps.** A warning before a second dose (*More than one carer*): present and narrow, a window of one to two hours on a library medicine, silent in this walk and silent for a typed name course (F28). A dated summary for the vet (*Taking the record to the vet*, A 46 · B 1 · C 7): present as the vet report, which was not in the walk (limit 3), so its medication content is unchecked here.

**Met** (an upper bound; it clears nothing):

- Correcting a dose's time (*Cannot fix a wrong entry*, A 4 · C 16; *When the dose was really given*, A 2). 15 runs found it.
- Which medicine and when (*Medication*), without "by whom".
- One record per animal with a switcher (*More than one pet*, praise, A 36 · C 1). O6 × 3.
- A note on a dose (*A note on each event*, A 3 · C 2).

**Discarded: no voice row.** Tablets left in the box (13 kw), a reaction tied to a medicine (6), a wrong animal warning, retyping the prescriber. Also discarded: questions about "Culprit" and "SIGNAL" as words (limit 8), one remark about price (card echo, and price is out of a panel's reach). No run gave a rating or said it would keep the app.

## 6. Clinical or safety: the PM's, whatever the count

These go to the PM under `clinical-guardrails` (§1.6). None is fixed or ruled by this round.

1. **Silence on an unrecorded dose, beside a flag for a recorded miss (F6, F14).** Apoquel shows "1 missed". Clavamox, with a dose absent, shows nothing, and on a dose course the absent dose moves no number. The spec chose this on purpose: the app holds no dose times, and an unrecorded dose is not an ungiven one. No run was reassured (C1 0 of 15), and deviation 1 weakens that zero.
2. **"50% given" was first read as half the doses missed in 15 of 15 runs (F15, F16).** The reading that follows from it is a catch-up dose. No run said it would give one. The spec ratified this denominator on 2026-08-02 and named the residual, which is still open.
3. **The runs' own lean toward "went without".** Five runs leaned that way in the vet answer and one wrote it as fact. The app did not say it. An honest record still came out of the room as a missed dose.
4. **An ended medicine is one tap from a saved "Given" (F2)**, and the double dose check covers one to two hours on a library medicine and nothing on a typed name course (F28).
5. **"Remove this medication" (F9)** keeps wrong dose entries in the record, because nobody dares tap it.
6. **"Once a day" preselected (F23) and the days course count (F24)** can each show an owner who gave every dose as short.

## 7. What the decision rule says, and what was done

- **Filed, one class issue for the round**, [CUL-3168](https://linear.app/projectnyx/issue/CUL-3168) (the rule's first line): the confirmed misreads seen in two or more seats that no open issue already covers: F2, F5, F9, F10, F11, F12, F14, F18, F19, F22, F23, F24, F25, F28, F29, F30, F33. The rows that touch a dose word or a dose count carry the clinical gate and wait for the PM's ruling on the wording.
- **Added to open issues of the same class**, as a comment with this round's evidence, not filed again: the percentage (F15, F16) on [CUL-243](https://linear.app/projectnyx/issue/CUL-243), Medication's place on the plus menu (F1) on [CUL-439](https://linear.app/projectnyx/issue/CUL-439), the double dose check on a typed name course (F28's trace) on [CUL-572](https://linear.app/projectnyx/issue/CUL-572), and the medication revamp's open briefs on reminders and the dose words on [CUL-1902](https://linear.app/projectnyx/issue/CUL-1902).
- **Leads, one seat only, nothing filed:** F36's row off screen and F37, both from the four pet account, which only O6 saw.
- **To the PM as one list**, on [CUL-3164](https://linear.app/projectnyx/issue/CUL-3164): the seven Gaps in §5 and the six items in §6. Nothing in either list is filed as a feature.
- **A second round: not now.** Nothing verified changes the stimulus yet. Round 2 is this surface's last before launch (the cap is two), so it is worth spending after the fixes land, on the seats that hit them plus S1, with the reveal enforced.
- **The ledger:** every confirmed finding and every Gap is in `docs/panel-ledger.md` §4 as a prediction.

## 8. What this round cannot tell us

- **How many owners any of this touches.** 15 of 15 means every run of five invented readers, on one model, whose notes read alike.
- **Whether a real owner would stop.** No run could stop: the next screen arrived anyway, and it had already been read.
- **Whether silence reassures.** The zero on C1 is the round's weakest number. Every run saw the medication only list before it answered about Tuesday evening, and a model reading for misreads is a more careful reader than a tired owner at night.
- **Anything about the vet report**, reminders in use, motion, haptics, the keyboard, or a phone in a hand (limits 3 and 7).
- **What a week of use cures.** The cards say six weeks of entries and a first look at the screens, which no real owner has.
- **Liking, keeping, paying.** Not asked, not recorded.

## 9. Frozen inputs, as run

- 15 `panel-seat` runs, all complete (19 screens, four teach-backs, the gap questions), about 46,800 words of notes; 1 verifier. Notes, sheets, the stimulus and the verifier's report are in the session scratchpad, not in the repo.
- The verifier read the repo at `69f8c9c0`, docs only commits past the capture's `a997c562`.
- Not checked: the vet report's medication section on pixels; eleven of the four pet screenshots, which repeat the one pet screens with a pet switcher; the consequences in F24 and F28 and the cause in §3.3, which are code traces and were not run.
