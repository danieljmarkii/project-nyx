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
