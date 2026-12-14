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
