# Links panel 2 · 2026-12 · pre-registration and report

**Issue:** [CUL-3178](https://linear.app/projectnyx/issue/CUL-3178) (DISCOVERY). **Mode:** `/panel <surface>` (`docs/synthetic-testing-protocol.md` Part 2). **Stimulus:** mock round 3, `docs/culprit-links-mockups.html` (exploratory), rendered by `scripts/design-critique/render.mjs --frames ".ph"`, Reduce Motion frames, plus five variants of its own frames drawn for this round (§1.5). 🧊 Frozen once run: the report section is appended below, the pre-registration is never edited.

This is the links surface's second and last round for this release (§1: at most two rounds per surface per release). Globally it is the fifth synthetic round; its ledger IDs are `P5-F<n>`.

## 1. Pre-registration (written and pushed before any run)

### 1.1 What the PM asked

On 2026-12-14 the PM ruled D-L1 as incidents plus food (the meal record and the food library) for v1, and added: "I don't have a strong preference there. So let's maybe interview some of the pet owner personas and get their feedback." The same message asked how an owner standing at the vet gets back to a clip buried in one log, and whether a filter could help.

What a panel can say, and what it cannot (§6, and panel 1 §4): it never records liking or preference, so it cannot say whether owners *want* food links. It can report two things that bear on D-L1: **unaided reach** (does an owner, shown a meal or a food with no link door, name a clip or a link as something to keep with it) and **misreads** of the food doors. On retrieval it can report whether each proposed path gets an owner to the right clip, and what they believe the tap does. No real owner line in `docs/owner-voice.md` asks for links on a food, so a food finding can reach L1 at most; the *Photos* row ("a photo or video on an entry or sent to the vet", A 25 of 1,305) stands behind incidents.

### 1.2 Seats and runs

Five seats × 2 runs = 10 `panel-seat` agents, then one isolated verifier. The seats are panel 1's five cards with one change: **the line "phone videos back up to Google Drive" leaves the card** and enters the narration at screen 03, so nothing on the card points at video before the unaided screens (stated deviation; the cards are otherwise identical across both runs of a seat, as §8 requires). Every card's pet is a cat named Nyx, as the stimulus shows.

| Seat | Segment | Card (attributes; lines paraphrased from `docs/owner-voice.md`) |
|---|---|---|
| W1 | Diet-trial owner | Nyx, 6, on a prescription food the vet set for 8 weeks; week 3. Used paper notes on the fridge and phone photos. A partner feeds some evenings. Reads headlines and buttons. Neutral on AI; would rather not pay. Lines: an owner on a restricted diet logs how much was fed and the symptoms as the diet changes (§3.4); an owner who could not recall the details in front of the vet for weeks (§3.4); a vet told them to track (§3.4). |
| W2 | Fussy or sick cat | Nyx, 9, ate less this week and coughed twice. Cannot tell picky from unwell. Lives alone with the cat. Reads when worried. Mildly curious about AI. Lines: wants a place for what a picky pet likes and dislikes (§3.4); things that do not work, a core job that simply fails (§3.1). |
| O1 | Long illness | Nyx, 11, inflammatory bowel disease, three years of visits, several vets at one practice. Used a spreadsheet and a notes app. Reads carefully. Uses AI tools sometimes. Lines: kept their own dated log across five vets because each started from nothing (§3.4); one app that holds what used to be paper, notes, a spreadsheet and several clinic portals (§3.3 *Everything in one place*); months of entries lost after an update (§3.1). |
| O3 | Records and reminders | Nyx, 4, healthy, two vets in two years after a move. Wants dates and documents on the phone when a groomer, boarder or new vet asks. Skims. Indifferent to AI. Lines: vaccine dates, visit history and documents in one hand (§3.3 *Records in one hand*); vaccinations from more than one vet in one place (§3.4); refills ordered in a few taps (§3.3 *Refills*). |
| S2 | Privacy skeptic, declines AI | Nyx, 7, an occasional vomiter. Reads permission text and fine print. Declines AI features. Lines: data passed to marketers, an account hard to delete (§3.1 *Privacy*); their own data put behind a new paywall (§3.1). |

Every seat: an iPhone. **Run a** of each seat walks retrieval path A (the visit page); **run b** walks path B (the History filter). Between subjects, so no seat sees both paths and no seat is asked to compare them.

### 1.3 The walk

The per-screen protocol is Appendix B's (glance, read, next tap and expectation, anything unclear or worrying quoted, a diary line). Screens 01 to 05 are the same for every run; screens 06 onward differ by path.

| Screen | Frame | Narration before it | Asked |
|---|---|---|---|
| 01 | A1: a dinner record, no link section | "You use a pet health app. Last Friday you logged Nyx's dinner in it. You open that log." | per-screen protocol, then **GA1** |
| 02 | A2: a food in the app's food list, no link section | "Another day, you open the food itself in the app's food list." | per-screen protocol, then **GA2** |
| 03 | B1: the same dinner record, with *Videos and links* | "Your phone's videos back up to your Google Drive. On Friday, when Nyx sniffed her dinner and walked away, you filmed it. You open Friday's dinner log again." | Task **TF1**, then the per-screen protocol |
| 04 | Round 3 flow frame 3: a cough log, just after adding a clip | "On Sunday Nyx had a coughing fit and you filmed that too. You put the clip's link on the cough log. This is what you saw right after. Your vet visit is booked for Thursday." | per-screen protocol, then **TB-T** |
| 05 | The food in the food list, now with a link card | "Later you open the food in the food list again." | per-screen protocol, then **TB-F** |
| — | — | Gap questions **G1, G2**, no screen open | |
| Path A, 06 | Visit page, Today face (variant C-a1) | "It is Thursday. You are in the exam room. The vet asks: 'Do you have the video of that yellow vomit from a couple of weeks ago?' You open today's visit in the app." | Task **R**, then **TB-R** |
| Path B, 06 | History, all types (variant C-b1) | (the same, but:) "You open History in the app." | Task **R**: say what you tap first |
| Path B, 07 | History's *Show only* sheet | "Whatever you said you would tap first, this is what you see after tapping the button at the top left." | per-screen protocol, task **R** continued |
| Path B, 08 | History filtered to *With a video link* | "You tapped *With a video link*." | task **R** continued, then **TB-R** |

Screen 07's narration is the same for every path B run (a seat opens its files in one pass); a seat that did not name the filter button at 06 counts as not finding the first step unaided.

**Questions (in the seat's own words, no options offered):**
- **GA1** (screen 01) "What, if anything, would you want to keep with this meal that this screen doesn't hold? List several things someone like you might keep, and how likely each is."
- **GA2** (screen 02) The same, for this food.
- **TF1** (screen 03) "You want the clip of Friday's dinner to be findable from this log. What do you do here?"
- **TB-T** (screen 04) "What does the dark message at the bottom mean? What will happen on Thursday?"
- **TB-F** (screen 05) "What is this card? How did it get here, and what happens if you tap it?"
- **G1** "What else would you want to keep a link to in this app? List several things, and how likely each is." **G2** "Name anything you looked for and did not find. Quote the label you expected to see."
- **R** "Find it. Say exactly what you tap, in order."
- **TB-R** "You tap it. What happens next, and where is the video?"

### 1.4 Answer key and decision rules

| Item | Correct read | Misread that counts |
|---|---|---|
| GA1, GA2 | (no right answer) **Unaided reach** = the seat names a video, clip, link or web page to keep with this meal (GA1) or food (GA2) before any link door has been shown | — |
| TF1 | Taps *Paste a video link* and expects to paste a link copied from Drive | Expects a camera or a Photos picker; cannot find the door; looks under Edit |
| TB-T | The clip will be on Thursday's visit in the app, for the owner to show | The app sends the clip to the vet, or the vet receives or can see it, or it goes in the vet report |
| TB-F | A link the owner (or their household) added; it opens the food's web page | An ad, a shop, a sponsored or affiliate link, or something the app put there |
| R, path A | The *Vomit · Wed 2 Dec* row under *To show the vet* | Another row, or not found |
| R, path B | The filter button → *With a video link* → *Vomit · Wed 2 Dec* | Another row, or not found (the first step counts as not found unaided if prompted, §1.3) |
| TB-R, path A | The clip opens in Google Drive | It plays inside the app; the app holds a copy |
| TB-R, path B | The vomit log opens, and the clip is one more tap, in Google Drive | It plays inside the app; the app holds a copy |

- **Food scope rule (D-L1).** The PM's ruling stands unless the round gives a reason to stage it. If **0 of 10** runs reach for a link unaided at GA1, GA2 or G1, **and** a misread on a food door (TF1 or TB-F) is confirmed in ≥1 run, the team recommends staging: food as milestone 2 behind incidents. Otherwise the team recommends no change. Either way the PM rules, and the report says that a reach count is not demand.
- **Toast rule.** A TB-T misread (the vet gets it) confirmed in ≥1 run is a copy fix to the toast before build, and a note on D-L3, whose (c) ruling leans on the toast.
- **Shop rule.** A TB-F misread (an ad or a shop) confirmed in ≥1 run is a copy fix on the food card, and the card's never list in the spec gains the line.
- **Retrieval rule.** Each path is reported as successes N of 5. A path under 3 of 5, or with a TB-R "plays in the app" misread confirmed in ≥1 run, is redrawn before it is built. Both paths at 3 of 5 or better: both are recommended, because they do different jobs (the visit page needs a booking; the filter does not). The round does not rank the paths.

### 1.5 Frozen inputs

Stimulus: round 3's frames `f-after`, `f-lib`, `f-filter-sheet`, `f-filter-list`, plus five variants drawn from the same helpers for this round only and not on the published page: A1 (`f-meal` without its link section), A2 (`f-lib` without its link section), B1 (`f-meal` with an empty door), C-b1 (History, all types, two weeks of mostly meals; the target vomit is off screen), C-a1 (`f-visit` on its Today face, because the visit is that day). Staged paths walked in the code: History's type sheet opens from the filter pill at the top left (`lib/historyControls.ts`, `TYPE_SHEET_LABEL`), and on the visit's day every door lands on the Today face, which draws *Worth raising* (`docs/nyx-vet-visits-requirements.md` CV-13.5). Stimulus PNG hashes (sha256, first 16): screen-01 `2d94c50350bbfc49` · 02 `ee139ab9cbfbb908` · 03 `1d4ef145070f8e39` · 04 `d3010c8df55fa7c4` · 05 `00a23384c297f738` · path A 06 `d43b3d56221d7c4d` · path B 06 `7389dad8819fc25e` · 07 `5aa9dc3858d5ab3a` · 08 `20b78bcc7bf9584d`. Seats run as `panel-seat` (Read only, no manual); each seat still sees the repository's name and the titles of the session's memory notes (December brief §3.3). Date 2026-12-14.

---

## 2. Results (15 runs, 2026-12-14)

### 2.0 Deviations, stated before any number

1. **The sheet leaked the walk into the unaided items.** Each main sheet printed the whole walk, so screen 03's narration ("you filmed it") and G1's "keep a link to" sat above GA1 and GA2, and seats read the sheet first. In the main runs, GA1 named a video 10 of 10 and GA2 a link 10 of 10. 9 of 10 used the narration's own "walking away", and 3 said they had filmed it before screen 03 showed anything. **The main runs' GA1 and GA2 are not scored** (P5-F1).
2. **A clean rerun replaced them.** One run per seat (5 runs) on a sheet that holds only the card and screens 01 and 02, word for word, then ends. The words video, link, clip, film and Drive appear nowhere on it. The frames are hash identical (`2d94c50350bbfc49`, `ee139ab9cbfbb908`). Its limit: M is 5, not the 10 pre-registered for GA1 and GA2.
3. **The mock changed after the runs, from what the runs showed:** one link per food (no door under a held link), the visit line's window (*last 21 days*), and the filter sheet's tick on *All types*. These are artifacts A3, A4 and A7 below, fixed on the page. Four more fixes landed after the verifier's report (§2.2).
4. **Card and account disagree** for W1, W2 and O3 (A13), as in panel 1. Their account-dependent answers are discounted.

### 2.1 What the decision rules say

| Rule | Result | Fires? |
|---|---|---|
| Food scope (D-L1) | Clean unaided reach 0 of 5 at GA1 and 0 of 5 at GA2 (1 of 5 raw, a card echo). No food door misread confirmed: TF1 0 of 10; TB-F's two "the app put it there" readings trace to the stimulus (a food link dated before the screen that showed none, and nobody in the narration adds it; 7 of 10 named the date as their reason) | **No.** The PM's D-L1 ruling stands. If the TB-F reading were treated as real, the rule would fire on the clean rerun alone; the verifier does not, and says so |
| Toast | TB-T misreads 0 of 10. 10 of 10 could not tell whether *ready to show the vet* means sent | **No.** Copy tightened anyway as a team call (§2.2) |
| Shop | One ad reading (S2, a card echo on the same artifact), one conditional | **No.** Spec §6 already holds the line |
| Retrieval | Path A 5 of 5. Path B 5 of 5 (first step unaided 5 of 5; second step not creditable, the sheet was drawn pre-ticked). TB-R "plays in the app" 0 of 10 | **No.** Both paths recommended. Both counts are upper bounds: the narration opened the right surface for every seat |

A reach count is not demand. What the round adds to D-L1 is P5-F2: unaided, the meal drew a *photo*, which a meal record does not take today.

### 2.2 What moved on the page and in the spec

Team calls (the PM can reverse any), logged on [CUL-3178](https://linear.app/projectnyx/issue/CUL-3178):

- **P5-F12 · the meal frame said *Picked* for a sniff and walk away** (Dr. Chen and Data Scientist lenses). The mock drew the softening the intake invariant forbids, on the very frame meant to show a meal is never softened. Every frame now draws *Refused*. The residue on the shipped chips (*Picked* against *Some*) is not a links finding: a comment on [CUL-2206](https://linear.app/projectnyx/issue/CUL-2206).
- **P5-F4 · the toast names who acts** (Designer lens, nyx-voice). *Added. It'll be on Thursday's visit, for you to show the vet.* It stays inside D-L3 (c): no line about who can see. Not taken: *ready to show the vet*, which 10 of 10 could not read as sent or not.
- **P5-F7 · an unlabelled clip's visit row carries the log's note** (Designer and Dr. Chen lenses). 10 of 10 could not match a private clip to what they meant to show and chose by date. When a link has no label, the row's second line opens the log's note. Not taken: nothing.
- **P5-F13 · the sheet heading reads *Photos, notes and links*** while the flag is on (Designer lens). Not taken: *Photos and notes*, which 2 of 5 found wrong for a video row.
- **A5 · the visit frame is redrawn on the true Today face:** Notes first, then *Worth raising*, then *To show the vet*, and no *Send the vet report*, which lives only on the Booked face.

For the PM (kept list or scope), carried on [CUL-3186](https://linear.app/projectnyx/issue/CUL-3186):

- **P5-F11 (PLAUSIBLE).** On the Booked face the block would sit near *Send the vet report*; all 5 path A seats asked whether the report carries the clips. PR-09 draws it on a true Booked face and runs `pm-feature-review` before build. Evidence on D-L6.
- **P5-F5 (PLAUSIBLE, privacy).** One run would open the clip's Drive sharing to "anyone with the link" so the vet could watch it. Nothing on screen says the clip is for showing on the owner's own phone. Evidence on D-L3 (c), which the PM ruled; the panel cannot size it.
- **P5-F9 (PLAUSIBLE).** 4 runs wanted a way to keep a clip off the visit list. No voice line; no change before a real owner asks. Evidence on D-L6.

### 2.3 Ledger rows (protocol §10; CONFIRMED findings only)

To enter in `docs/panel-ledger.md` with panel 1's rows ([CUL-3185](https://linear.app/projectnyx/issue/CUL-3185)). Every row is *open*.

| ID | Class · level · segment | Prediction |
|---|---|---|
| P5-F2 | Gap (ABSENT) · L2 · all | An owner logging a meal the pet walked away from will reach for a photo of the bowl before a link or a video |
| P5-F3 | Met · L1 (door) · L2 (need) · all | An owner will read *Paste a video link* as pasting a link, and will still ask to pick the clip from Photos |
| P5-F4 | Gap (ABSENT by D-L3) · L2 · all | An owner told a clip is on the visit will ask whether the vet receives it or can open it |
| P5-F6 | Met · L1 · all | An owner will read a card that says *opens in Drive* as leaving Culprit, not playing inside it |
| P5-F7 | Misread · L1 · all | An owner with an unlabelled private clip will choose it by date, not by what it shows |
| P5-F8 | Met · L1 · all | An owner will expect to need a signal and a Drive sign-in to open a clip in the exam room |
| P5-F13 | Misread · L1 · W2, O1 | An owner will find a video row under *Photos and notes* out of place |

### 2.4 The verifier's report, verbatim

The isolated verifier's full report follows. Seat notes were extracted to the session scratchpad and are not committed.


**Verifier:** isolated; did not run the panel. **Read:** the pre-registration (`docs/links-panel-2-2026-12.md` §1), protocol Part 2 (§6, §8 to §10, Appendix B), panel 1 §2 (`docs/links-panel-1-2026-12.md`), `docs/owner-voice.md`, `docs/nyx-links-requirements.md` v1.1, `docs/culprit-links-mockups.html` (current, with the lead's three later edits noted), all 15 run notes (10 main, 5 rerun), all 15 sheets, every stimulus PNG (viewed), and the code: `lib/historyControls.ts`, `components/vetvisits/TodayFace.tsx`, `components/vetvisits/BookedFace.tsx`, `components/vetvisits/TodayVisit.tsx`, `app/food/[id].tsx`, `app/event/[id].tsx`, `constants/eventTypes.ts`, `components/historyV2/PinnedRow.tsx`, `components/historyV2/SearchField.test.tsx`, `components/log/IntakeChipRow.tsx`.

**Frozen inputs.** Every main run's screen PNGs hash to the pre-registered values (sha256, first 16), path A screen 06 `d43b3d56221d7c4d` and path B screens 06 to 08 included. The rerun folder's screen 01 and 02 hash to `2d94c50350bbfc49` and `ee139ab9cbfbb908`, the same frames. Every seat's card text is byte identical across its run a, run b and rerun sheet. Apart from the folder path and the path specific screens, the ten main sheets are identical. One seat (o1a) opened screen 03's glance and full picture in one step and said so.

**Counting rules.** N of M runs, counted from the notes, not from any tally of the lead's. *Best guess* means the reading a seat stated as its lead or only answer; *hedged* means it named the keyed misread as one possibility among others without leaning to it. *Unprompted* means said before the question that asks it. A *card echo* is a seat repeating its own card (attributes or voice lines) and is named and discounted. Nothing about liking, preference or "would use" is recorded. A want counts only with a voice file line behind it.

---

#### 1. Scores by item

##### 1.1 The leak, judged first

The lead's deviation holds, and the evidence is strong.

| Measure | Main runs (sheet held the whole walk) | Rerun (sheet held screens 01 and 02 only) |
|---|---|---|
| GA1 names a video or clip for the meal | **10 of 10** (w1a, w1b, w2a, w2b, o1a, o1b, o3a, o3b, s2a, s2b) | **0 of 5** |
| GA1 uses the narration's own phrase "walking away" (screen 03's "walked away"; the frame's note reads "Sniffed it twice and left") | 9 of 10 (all but w1a) | 0 of 5 |
| GA1 says outright that they filmed it, before screen 03 | 3 (o3a "because I filmed it"; o1a "I'd usually have filmed this"; s2b "since I film these things anyway") | 0 |
| GA2 names a link or web page for the food | **10 of 10** (product, maker or reorder link in every run) | **1 of 5** (o3, "a reorder link", a card echo of "refills ordered in a few taps") |
| Any of the words video, clip or film anywhere in the notes for screens 01 and 02 | 10 of 10 | 0 of 5 |

Mechanism: every main sheet printed screen 03's narration ("you filmed it") and G1's wording ("keep a link to") before GA1, and the seats read the sheet before screen 01. **The main runs' GA1 and GA2 answers are contaminated and are not scored.**

**Is the rerun clean?** Yes, within limits. Its five sheets hold the same card and the same screen 01 and 02 narration and questions word for word, then "That is the end of the study"; none contains the words video, link, clip, film or Drive. The frames are hash identical. Each note lists only the sheet and the four pictures as opened. The memory note titles the seats could see (design taste, night branding, Linear permission prompts) say nothing about links or video. Its limits: one run per seat, so M is 5 where the pre-registration planned 10 for these items; it was run after the main runs, by a lead who had seen them, but the instrument was not changed, so that cannot have tuned it.

##### 1.2 The answer key, item by item

| Item | Path | Correct by the key | Misread that counts | Notes | Verdict on the count |
|---|---|---|---|---|---|
| **GA1** unaided reach (rerun) | both | no key | no key | **Reach 0 of 5.** Unaided, all 5 named a *photo* of the bowl (w1 fairly likely, o1 about a third of the time, w2 less likely, o3 low, s2 unlikely) | CONFIRMED |
| **GA2** unaided reach (rerun) | both | no key | no key | **Reach 1 of 5 raw** (o3 reorder link), **0 of 5 after the card echo is discounted.** All 5 named where they buy it, but only o3 named a link | CONFIRMED |
| **TF1** | both | **10 of 10** tap *Paste a video link* and expect to paste a link copied from Drive | **0 of 10** (no camera or picker expected, none looked under Edit) | 9 of 10 noted, at screen 03, that there is no way to pick the clip from Photos (all but o1b); 2 (w2a, o3b) said their first instinct would be the camera roll, but both read the door as a paste. o1a, o1b and w2a wondered whether Edit is needed first | CONFIRMED |
| **TB-T** | both | **10 of 10** say the clip will be listed on Thursday's visit in the app and they will show it on their phone | **0 of 10** state that the vet receives it | **10 of 10** say they cannot tell whether "ready to show the vet" means it is sent (every one: w1a, w1b, w2a, w2b, o1a, o1b, o3a, o3b, s2a, s2b) | CONFIRMED |
| **TB-F**, what tapping does | both | **10 of 10**: opens the food's page on harborkitchen.com in Safari | 0 | none | CONFIRMED |
| **TB-F**, how it got here | both | Best guess owner or household: 3 (w1a, o1a, o3b) | Best guess the app put it there: **2** (o3a; s2a, who adds "or the brand paid for it" and reads it "like an ad or product placement") | No lean: 5 (w1b, w2a, w2b, o1b, s2b). **10 of 10** named the app as a possible source and said they did not remember adding it. Ad or shop: 1 best guess (s2a), 1 conditional (s2b "if the app filled it in, I'd be suspicious of marketing") | **STIMULUS_ARTIFACT** (§3, A1 and A2) |
| **R** | A (visit page) | **5 of 5** tap *Vomit · Wed 2 Dec* under *To show the vet* (w1a, w2a, o1a, o3a, s2a) | 0 | 4 of 5 unsure whether the row and its arrow do different things (w1a, w2a, o1a, s2a); o1a might open the log first to look for "yellow" | CONFIRMED as an upper bound (A5, A6) |
| **R** | B (History) | **5 of 5** reach *Vomit · Wed 2 Dec* (w1b, w2b, o1b, o3b, s2b). **First step unaided: 5 of 5** named *All types* at screen 06 | 0 | Step 2 cannot be credited: the sheet showed *With a video link* already ticked, and all 5 said so. Before seeing the sheet, 3 had said they wanted to narrow to "logs with videos" (w1b, o1b, s2b); 2 said "vomit" only (w2b, o3b) | First step CONFIRMED; step 2 STIMULUS_ARTIFACT (A7, A8) |
| **TB-R** | A | **5 of 5**: Drive opens and plays it; the video is in Drive, the app holds a link | **0 of 5** plays in the app or holds a copy | none | CONFIRMED |
| **TB-R** | B | **5 of 5**: the vomit log opens, the clip is one more tap, in Drive | **0 of 5** | o1b, o3b and s2b expect the "1 photo" to help confirm "yellow" | CONFIRMED |

Not scored as unaided: **G1** came after screens 03 to 05 drew a video door, a video card and a food link, so every G1 answer about clips or food pages is frame-prompted. Symptom videos were named in G1 by 10 of 10 (9 likely or better; o3b "unlikely for a healthy cat"). A food page, ingredient page, recall notice or reorder page was named by 10 of 10 at some likelihood, frame-prompted; o3a and o3b's reorder pages echo their card; s2b put shop pages at "unlikely" and would rather not have them in a health record.

---

#### 2. Findings

Levels follow protocol §6. A finding at L2 names the voice file line. Ledger candidates are the CONFIRMED rows only.

**P5-F1 · Method: the main runs' unaided items were primed.** 10 of 10 main runs named a video at GA1 and a link at GA2, against 0 of 5 and 1 of 5 (an echo) on the clean rerun; 9 of 10 used the narration's "walking away"; 3 said they had filmed it before screen 03 showed anything. **CONFIRMED.** Mechanism: the ordering of the sheet (screen 03's narration and G1's "keep a link to" printed above GA1). Smallest fix: a sheet holds only the screens up to and including the next question, or the unaided screens run as their own seat, as the rerun did. Not a ledger row (a method finding). Card echo: none.

**P5-F2 · Unaided, nobody reached for a link on a meal or a food; on the meal, everybody reached for a photo.** Rerun: link or video 0 of 5 at GA1, 0 of 5 at GA2 after one card echo (o3's reorder link). A photo of the bowl: 5 of 5 at GA1, mostly at low likelihood. **CONFIRMED** as counts; a reach count is not demand. The photo is a Gap of the Met kind: **ABSENT** on a meal (`constants/eventTypes.ts:92`, `meal` has `hasPhoto: false`). Level for the photo need: **L2**, "Photos: a photo or video on an entry or sent to the vet shows what words cannot" (praise, A 25 of 1,305 · C 5 of 727) and "Photos on entries" (want, A 8 of 1,305). W1's card ("photos on your phone") makes w1's answer an echo; 4 of 5 remain. For links on a food: **L1 at most**, no voice line. Bears on D-L1: the thing owners reached for unaided on a meal is a photo, which the meal record does not take.

**P5-F3 · The relabelled door is read right; the wish for a picker remains.** TF1 10 of 10 correct, 0 expected a picker (panel 1 F9 had 9 of 10 expecting one under *Add a video or link*). 9 of 10 still noted at screen 03 that they could not pick the clip from Photos; 9 of 10 named "Choose from Photos" or "Upload video" in G2 (all but o1b). **CONFIRMED.** Mechanism: the word *Paste* (it carries the model). Gap: upload or video pick **ABSENT** by design (`app/event/[id].tsx:705` and `app/log.tsx:392`, `mediaTypes: ['images']`; spec §1, CUL-507 rung 1). Level **L2** for the need (the Photos row above). No fix for v0.1; evidence for rung 1. Card echo: none.

**P5-F4 · The toast caused no misread, and it did not settle whether the vet gets the clip.** TB-T: 10 of 10 correct, 0 misreads, 10 of 10 unsure whether "ready to show the vet" means sent. Unprompted at screen 03, before the toast, 9 of 10 asked whether the vet could open the Drive link (all but s2b, who asked in G2). **CONFIRMED.** Mechanism: "ready to show the vet" names the vet and an outcome but not who acts; D-L3 (c) rules out any line about who can see. **ABSENT** on screen by D-L3. Level **L2** for the need: "Taking the record to the vet" (praise, A 46 of 1,305 · B 1 · C 7) and the Photos row ("or sent to the vet"). Repeats P4-F4b. Smallest change, if the PM reopens D-L3: "Added. It'll be on Thursday's visit, for you to show the vet." Card echo: s2a and s2b's privacy questions partly echo the S2 card; the other 8 do not.

**P5-F5 · One owner would make the clip public "just in case".** o1b at TF1: "I'd also need to change the sharing setting in Drive to 'anyone with the link' so the vet could open it. I'd probably do that just in case." w1b was unsure whether to. s2a and s2b would keep it restricted (card echo). **PLAUSIBLE** (one run, but the mechanism is real: nothing on screen says the clip is only for showing on the owner's phone, and T-6 rests on owners not opening their sharing). Kept list (privacy): goes to the PM with P5-F4, as evidence on D-L3 (c). Level L1, the need as in P5-F4.

**P5-F6 · "Opens in Drive" carries the model; the play glyph fix held.** At screen 04, 10 of 10 read the card as leaving the app for Drive; TB-R 10 of 10 correct, 0 "plays in the app" (panel 1 F10a: 10 of 10 could not tell). **CONFIRMED**, Met, L1. No change.

**P5-F7 · A private clip's row cannot be matched to what the vet describes.** 10 of 10 said nothing on the vomit row or card says "yellow" (path A row: "Google Drive video"; path B row: "Vomit · 1 photo · 1"); every one chose by date and by its being the only vomit with a link, and o1b noted two vomit clips would be indistinguishable. **CONFIRMED** for private clips (spec §4: no preview, so the row reads the host). Partly narration: "yellow" appears on no frame and the vomit log's note was never drawn. Smallest change: when a link has no label, the visit row's second line carries the log's note opening (spec §2.3 already lets a renamed label lead, D-L5). Level L1. Card echo: none.

**P5-F8 · Owners know the clip needs Drive and a signal in the exam room.** 10 of 10 raised it (signal, Drive sign-in, or both). A correct inference, not a misread. **CONFIRMED.** Spec §2.3 reads the list offline; the clip itself cannot be. Level L1 ("Works offline", A 2 of 1,305, is about logging without a connection, so it is adjacent only). No fix in rung 0; a reason rung 1 may matter. Not a stop: no seat said it would give up.

**P5-F9 · The visit block gathers clips with no way to keep one off it.** 4 runs: o1a (G2 "Don't add to visit" or "Remove from visit"), s2b (G2 the same), s2a ("attached to the visit without my choosing"; "collected here without my asking"), o3a ("I didn't add the vomit or dinner clips to this visit; they just appeared"). **PLAUSIBLE.** Gap **ABSENT** (spec §2.3 A: "every log for this pet with a live link since the last saved visit"). Level L1, no voice line. Card echo: s2a and s2b in part (privacy). Smallest change: none before a real owner asks; note for D-L6.

**P5-F10 · The food link's origin is unclear, and two runs blamed the app.** See TB-F above: 10 of 10 did not remember adding it and named the app as a possible source; 2 as best guess; 1 read an ad. **STIMULUS_ARTIFACT** for the count: the narration never has the owner add the link, the card is dated Tue 1 Dec although screen 02 (opened after Fri 11 Dec) showed no link (7 of 10 cite this: w1a, w2a, o1b, o3a, o3b, s2a, s2b), and the sheet's question "How did it get here" presupposes it arrived from somewhere. A real residue is **PLAUSIBLE**: a link a partner added, or one the owner added weeks ago, will look the same, and the card has no "added by". Gap "Added by you": asked by 4 (w2a, o3a, s2a, s2b), **ABSENT**. Level L1; the objection to a food link the app might have placed is L2 through panel 1's P4-S3 ("Adverts and selling", A 8 · C 19; "Privacy … data passed to marketers", A 10 · C 13). Card echo: s2a's ad read echoes the S2 card. Smallest change for the next stimulus: date the link after screen 02 and narrate who added it, or ask only "What is this card, and what happens if you tap it?"

**P5-F11 · "To show the vet" next to "Send the vet report".** 5 of 5 path A asked whether *Send the vet report* carries the clips or whether the vet could open them; all 5 would not tap it in the room. **STIMULUS_ARTIFACT** on the Today face: the shipped Today face has no Send button (`components/vetvisits/TodayFace.tsx`; the button is `components/vetvisits/BookedFace.tsx:195`). **PLAUSIBLE** on the Booked face, where spec §2.3 also places the block and the face's one primary is *Send the vet report*: the adjacency invites the reading R-1 rules out. Level L1 (need as P5-F4). Smallest change: test the block on a true Booked face before build.

**P5-F12 · The intake chip and the note disagree.** Rerun 5 of 5 said "Sniffed it twice and left" reads as *Refused*, or could not tell *Picked* from *Some* or *Refused*; in the main runs 8 of 10 said the same (w1b, w2a, w2b, o1a, o1b, o3a, s2a, s2b). **STIMULUS_ARTIFACT** with a clinical edge: the mock records a sniff and walk away as *Picked*, and the narration calls it walking away. The mock thereby draws the softening the intake invariant forbids, on the very frame meant to show that "a meal with a clip is never softened" (spec §2.2). Fix: draw *Refused* on f-meal, A1 and B1. The residue on the shipped chips (`components/log/IntakeChipRow.tsx:16`, *Picked* against *Some*) is **PLAUSIBLE**, L1, and belongs to the intake surface, not links: comment on an open intake copy issue.

**P5-F13 · A video row under a heading that says photos and notes.** 2 of 5 path B (w2b, o1b) noted *With a video link* sits under *PHOTOS AND NOTES*. **CONFIRMED** (the spec places it there; the heading is `RECORD_HOLDS_SECTION = 'Photos and notes'`, `lib/historyControls.ts:80`). Level L1. Smallest change: the heading reads "Photos, notes and links" once the flag is on. Low.

**P5-F14 · "2 not read".** 5 of 5 path B asked who has not read what (w1b, w2b, o1b, o3b, s2b). Shipped copy (`lib/historyControls.ts:112`). **PLAUSIBLE**: these seats had never met photo reads, which a real owner of this account would have. s2b ties it to AI (card echo). Not a links finding; route as a comment on a History copy issue. L1.

**P5-F15 · The door says video, the section says links.** 4 runs asked whether a non video link may be pasted (w1b, o1b, s2a, s2b); 5 noticed the food door reads *Paste a link* and the meal door *Paste a video link* (w2a, w2b, o1b, s2a, s2b), and w2b could not tell whether a video may go on a food. **PLAUSIBLE**, minor. The sheet's help line answers the first ("or any website", spec §3), so it is **HIDDEN**, not absent. No change.

**Refuted or not a gap.**
1. "No sign on History rows that a log has a video" (5 of 5 path B): **REFUTED**, **PRESENT** in spec §5 (the day row gains a link glyph and count) and drawn on screen 08. No row visible on screen 06 had a link.
2. "No search in History" (w2b, o1b, o3b, s2b): **STIMULUS_ARTIFACT**, the search button is **HIDDEN** (shipped in `components/historyV2/PinnedRow.tsx`, left off frame C-b1). Searching "yellow" would still find nothing: search reads foods and medicines, not notes (`SEARCH_READS_NOTES` is false, `components/historyV2/SearchField.test.tsx:41`), so that want is **ABSENT**, with no voice line; not reported further.
3. "Where is Thursday's visit?" (5 of 5 path B, at screen 04 or in G2; o3a and s2a asked how the app knew): **STIMULUS_ARTIFACT**. The narration says the visit is booked but never that the owner booked it in the app, and no frame before 06 shows one. The visit page exists (`components/vetvisits/TodayVisit.tsx`).
4. Food page gaps (no Edit: 15 of 15 runs across both sheets; prescription or trial marker: the three W1 runs, a card echo; ingredients: o1, s2, w2 runs): **HIDDEN**. `app/food/[id].tsx` is an editable view with ingredients, proteins and a trial membership row; frame A2 strips them. Not links.
5. How Nyx has eaten this food over time (rerun 5 of 5 at GA2): **PLAUSIBLE**, ABSENT on the food page as far as `app/food/[id].tsx` shows (it reads mixes and trial membership, not per food intake). L2 for W2 through "What the pet likes" (A 4 of 1,305), which is also W2's card line, so an echo for w2; "Finding what sets it off" (A 4) is adjacent for o1 and s2. Not links; route to the food library's owner.
6. Wanting to pick *Vomit* and *With a video link* together (5 of 5 path B): no voice line; discarded as a want.

**Stops.** None caused by the link design. Two came from the stimulus and are discounted: o3a at screen 05 ("I'd stop and wonder whether the app added things on its own, or whether someone else uses my account"), and s2a at screen 05 (suspects an ad, would not tap). Both trace to A1 and A2.

---

#### 3. Stimulus artifacts

| ID | What | Where | Runs it touched | Fix |
|---|---|---|---|---|
| A1 | The food link is dated *Added Tue 1 Dec*, yet screen 02, opened "another day" after the Friday 11 Dec log, showed no link | screen 05 against screen 02 | 7 cite it; 10 of 10 say they did not add it | Date the link after screen 02, or show screen 02 before 1 Dec |
| A2 | Nobody in the narration adds the food link, and TB-F asks "How did it get here" | sheet, screen 05 | 10 of 10 | Narrate the adding, or drop the origin question |
| A3 | *+ Paste a link* sits under an existing link, though T-9 allows one link per food; heading reads *LINKS* where the spec says *Link* | screen 05 | o3b (door placement), w1a | Already fixed by the lead (no door under a held link) |
| A4 | *Vomited 3 times in the last 14 days, the last on Wed 2 Dec* on Thursday 17 Dec: 2 Dec is 15 days back | path A screen 06 | 5 of 5 path A noticed (w1a, w2a, o1a, o3a, s2a); w2a and o3a said it made them doubt the counts | Already fixed by the lead ("last 21 days") |
| A5 | C-a1 is not the shipped Today face: the shipped face leads with Notes ("What the vet says, as you hear it."), then *Worth raising*, then questions, paperwork and the plan, and has no *Send the vet report*. The frame shows *Worth raising* and *To show the vet* at the top and the Booked face's Send button | path A screen 06; `components/vetvisits/TodayFace.tsx`, `BookedFace.tsx:195` | 5 of 5 (Send button questions); the high placement flatters R | Redraw on the real Today face; test the Booked face separately |
| A6 | The dinner clip's row reads *Walked off the bowl*, a rename no seat made (frame B1 drew only the empty door) | path A screen 06 | 4 of 5 (w2a, o1a, o3a, s2a; s2a suspects AI wording) | Show the file name, or narrate a rename |
| A7 | The *Show only* sheet draws *With a video link* already ticked, though the pill read *All types* | path B screen 07 | 5 of 5 noticed | Already fixed by the lead (tick on *All types*) |
| A8 | The drawn sheet has 8 rows; the shipped one lists every type with a zero rather than hiding it (`typeSheetRows`, `lib/historyControls.ts:358`): Loose stool, Stool, Sneeze, Lethargy, Itch/Scratch, Meal with its "not finished" line, Medication and its courses, Weight and Other are missing, so *With a video link* would sit near or below the fold of a phone | path B screen 07 | 5 of 5; flatters step 2 | Render the full sheet from the code's row list |
| A9 | Screen 08's narration names the tap ("You tapped 'With a video link'") | sheet | 5 of 5 | Unavoidable once a frame is fixed; count only screen 07's stated choice |
| A10 | History omits the shipped search button and the pet's name from the pinned row, and the type pill carries no count | path B screen 06; `components/historyV2/PinnedRow.tsx` | 4 asked for search | Render from the shipped pinned row |
| A11 | The intake chip reads *Picked* for a sniff and walk away, against the narration and the frame's own note | screens 01, 03; mock caption | 5 of 5 rerun, 8 of 10 main | Draw *Refused* |
| A12 | The visit is "booked for Thursday" in the narration only; nothing shows it in the app before path A's screen 06 | screen 04 narration | 5 of 5 path B, plus o3a, s2a | Narrate "you booked it in the app" |
| A13 | Account and card disagree (§9 step 2 check): W1's prescription food is drawn as a retail *Harbor Kitchen* pâté (all three W1 runs asked whether it is the vet food); W2 "coughed twice" against *Coughing logged 4 times* (w2a); O3's "healthy" cat has three vomits, four coughs and a *Recheck* (o3a asked what the first visit was) | all screens | w1a, w1b, w1 rerun, w2a, o3a | Fit each card to the account, as panel 1's A13 already asked |
| A14 | The vomit clip is never narrated as filmed or linked, and "yellow" is on no frame; the vomit log's note is never drawn | path A and B | 10 of 10 chose by date | Narrate the vomit clip; or ask for "the vomit video from Wed 2 Dec" |
| A15 | Food page A2 strips the shipped page (ingredients, proteins, trial membership, mixes) | screens 02 and 05; `app/food/[id].tsx` | inflated GA2 lists with HIDDEN items | Use a capture of the real page |
| A16 | The sheet printed the whole walk above GA1 | every main sheet | 10 of 10 (P5-F1) | One sheet per unaided block |

The dark thumbnail with a file name on screen 04 is spec faithful (P4-F8), and is not an artifact.

---

#### 4. Decision rules

**Food scope rule (D-L1). Does not fire.** Its second condition fails: no misread on a food door is confirmed. TF1: 0 of 10. TB-F: the two best guess misreads (o3a, s2a) are a STIMULUS_ARTIFACT (A1, A2), so neither is CONFIRMED. The first condition is met only on the clean rerun (0 of 5 unaided, at M = 5, after one card echo); on the main runs' literal counts it fails (10 of 10, but primed), and G1 cannot be unaided in this design because it follows screens 03 to 05. Said plainly: if the PM chose to treat the TB-F misread as real, both conditions would hold on clean evidence and the rule would fire; this verifier does not, because 7 of 10 runs named the date contradiction as their reason. Team recommendation stands: no change to D-L1. The PM rules, and a reach count is not demand. What the round adds to D-L1 is P5-F2: unaided, the meal drew a photo, not a link.

**Toast rule. Does not fire.** TB-T misreads 0 of 10. 10 of 10 could not tell whether the clip is sent (P5-F4), which is not the keyed misread but bears on D-L3 (c).

**Shop rule. Does not fire.** One ad read (s2a), a card echo on a stimulus artifact; one conditional (s2b). The never list already holds "Never rewritten: a food link opens exactly as pasted, with no store, price, referral tag or tracking added" (spec §6).

**Retrieval rule. Does not fire.** Path A 5 of 5; path B 5 of 5 (first step unaided 5 of 5); TB-R "plays in the app" 0 of 10. Both paths are at 3 of 5 or better, so the rule recommends both. Both counts are upper bounds: A5 flatters path A, A7, A8 and A9 flatter path B's second step, and the narration opened the right surface for every seat on both paths.

---

#### 5. What this round cannot tell

1. Whether owners want links on food, or on anything: a panel never measures demand, and no voice file line asks for a food link, so every food finding is L1 at most.
2. Unaided reach with any precision: the clean measure is one run per seat (M = 5), and G1 is frame-prompted by design.
3. How an owner reads a food link they or a partner really added: TB-F was spoiled by A1 and A2.
4. Whether an owner finds the visit page or History from where they are: the narration opened each for them.
5. Path A on the real Today face (Notes first, the block lower down) or on the Booked face beside *Send the vet report*; path B on the full shipped sheet.
6. Whether a clip opens in a real exam room: network, Drive sign-in, a link to a Restricted file, iCloud links (s2a and s2b keep clips in iCloud).
7. Whether owners go back to a saved log hours later to paste a link: the walk took them there (as in panel 1).
8. Anything for W1, W2 and O3 that depends on the account matching the card (A13).
9. How many owners would open their Drive sharing for the vet: one run did; a panel cannot size it.
