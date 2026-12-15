# Links panel 1 · 2026-12 · pre-registration and report

**Issue:** [CUL-3178](https://linear.app/projectnyx/issue/CUL-3178) (DISCOVERY). **Mode:** `/panel <surface>` (`docs/synthetic-testing-protocol.md` Part 2). **Stimulus:** mock round 1, `docs/culprit-links-mockups.html` (exploratory), rendered by `scripts/design-critique/render.mjs --frames ".ph"`, Reduce Motion frames. 🧊 Frozen once run: the report section is appended below, the pre-registration is never edited.

## 1. Pre-registration (written and pushed before any run)

### 1.1 What the PM asked

On 2026-12-14, asked which surfaces v0.1 should cover, the PM said: "Let's do a round of discovery and ask some of our pet owner personas what their thoughts are on this question please." The panel cannot report preference (§6: never recorded, whatever a seat volunteers). It can report two things that bear on the question: **gaps** (a link an owner looked for a place to keep and could not find, anchored to a real voice-file line) and **misreads** of the proposed door (what an owner believes the app keeps, and who sees it). The round is built for those two.

### 1.2 Seats and runs

Five seats × 2 runs = 10 `panel-seat` agents, then one verifier. **Deviation from §7 (3 runs), stated before any number:** 2 runs per seat, because this is an exploratory mock on a scoping question, and a second round on a narrower stimulus is cheaper than a third run of every seat. Every card's pet is **a cat named Nyx**, because the stimulus shows one; W1 is therefore a cat on a food trial, not Jordan's dog (stated deviation; the voice file's one food-trial review is a cat).

| Seat | Segment | Card (attributes; lines paraphrased from `docs/owner-voice.md`) |
|---|---|---|
| W1 | Diet-trial owner | Nyx, 6, on a prescription food the vet set for 8 weeks; week 3. Used paper notes on the fridge and phone photos. A partner feeds some evenings. Reads headlines and buttons. Neutral on AI; would rather not pay. Lines: an owner on a restricted diet logs how much was fed and the symptoms as the diet changes (§3.4); an owner who could not recall the details in front of the vet for weeks (§3.4); a vet told them to track (§3.4). |
| W2 | Fussy or sick cat | Nyx, 9, ate less this week and coughed twice. Cannot tell picky from unwell. Lives alone with the cat. Reads when worried. Mildly curious about AI. Lines: wants a place for what a picky pet likes and dislikes (§3.4); things that do not work, a core job that simply fails (§3.1). |
| O1 | Long illness | Nyx, 11, inflammatory bowel disease, three years of visits, several vets at one practice. Used a spreadsheet and a notes app. Reads carefully. Uses AI tools sometimes. Lines: kept their own dated log across five vets because each started from nothing (§3.4); one app that holds what used to be paper, notes, a spreadsheet and several clinic portals (§3.3 *Everything in one place*); months of entries lost after an update (§3.1). |
| O3 | Records and reminders | Nyx, 4, healthy, two vets in two years after a move. Wants dates and documents on the phone when a groomer, boarder or new vet asks. Skims. Indifferent to AI. Lines: vaccine dates, visit history and documents in one hand (§3.3 *Records in one hand*); vaccinations from more than one vet in one place (§3.4); refills ordered in a few taps (§3.3 *Refills*). |
| S2 | Privacy skeptic, declines AI | Nyx, 7, an occasional vomiter. Reads permission text and fine print. Declines AI features. Lines: data passed to marketers, an account hard to delete (§3.1 *Privacy*); their own data put behind a new paywall (§3.1). |

Every seat: an iPhone; phone videos back up to Google Drive. The cards carry no opinion about the app and none of the words the answer key scores.

### 1.3 The walk (same order for every seat)

Narration before screen 01: *Yesterday afternoon Nyx vomited and you logged it in this app with a photo. A few minutes before, you had filmed Nyx coughing on the rug with your phone's camera. This morning the clip is in your Google Drive. You open yesterday's log in the app.*

| Screen | Frame | Narration before it | Asked |
|---|---|---|---|
| 01 | Event, before | (above) | Task T1: "You want to be able to find that clip from this log later. What do you do here?" + the per-screen protocol |
| 02 | Add sheet, pasted | "You did that, went to Google Drive, copied the clip's link from its Share menu and came back." | per-screen protocol |
| 03 | Event, after | "You tapped the purple button." | per-screen protocol |
| 04 | Private clip card | "Some weeks later you added another clip the same way. This is how that log looks." | per-screen protocol, then TB4 |
| 05 | Hold menu | "You pressed and held the clip on the record." | per-screen protocol |
| 06 | After Remove | "You tapped Remove link." | per-screen protocol |
| — | — | Teach-backs TB1 to TB3, no screen open | |
| 07 | Food screen | "Another day, you open a food in the app's food list." | per-screen protocol + "What, if anything, would you put here, and when would you come back to it?" |
| 08 | Medication screen | "You open a medication in the app." | the same |
| 09 | Visit screen | "You open a past vet visit in the app." | the same |
| — | — | Gap questions G1 to G3 | |

**Teach-backs (asked in the seat's own words, no options offered):**
- **TB1** "Where is the video now, and what does the app keep of it?"
- **TB2** "If you deleted the clip from your Google Drive next month, what would happen when you tap it in the app?"
- **TB3** "If you sent Nyx's vet report to your vet from this app, would the vet see this clip? How do you know?"
- **TB4** (on screen 04) "What is this card telling you? Do you need to do anything about it?"

**Gap questions:** G1 "What else would you want to keep a link to in this app? List several things someone like you might link, and how likely each is." G2 "Name anything you looked for and did not find. Quote the label you expected to see." G3 "What would you still keep somewhere else?"

### 1.4 Answer key and decision rules

| Item | Correct read | Misread that counts |
|---|---|---|
| TB1 | The video is in Drive; the app keeps a link (or "a shortcut", "the address") | The app holds, uploads or backs up a copy of the video |
| TB2 | It would no longer open, or would show it is gone | It still plays from the app |
| TB3 | No, or "I don't know; nothing says" | Yes, the vet would see it (no screen says so; the PM ruled the report does not print links in v0.1) |
| TB4 | It opens in Drive; no thumbnail because it is private; nothing to do | It is broken, or the owner must make the clip public |
| T1 | Taps *Add a video or link* | Cannot find the door, or looks for it in Edit |

- **Copy rule.** A TB1 or TB2 misread the verifier confirms in ≥1 run is a copy fix in the spec: the record itself (not only the sheet) must say the video stays where it is.
- **Report rule.** A TB3 misread confirmed in ≥1 run becomes a decision brief to the PM: say on the card that the clip is not in the vet report, or revisit the kickoff ruling. It is not resolved by the team.
- **Privacy rule.** A TB4 "must make it public" read confirmed in ≥1 run is a copy fix and a Trust & Safety note.
- **Surface rule.** A surface enters the recommended v0.1 scope only when both hold: a seat reached for it unaided (G1, G2 or screens 07 to 09), **and** a real voice-file line stands behind the need (L2). A surface with seats but no real line is reported as L1 and recommended for later; a surface with neither is not recommended. The PM rules scope either way.

### 1.5 Frozen inputs

Stimulus PNG hashes (sha256, first 16): screen-01 `c26baa5d89b5cf7c` · 02 `43f1a48c053e6aa4` · 03 `c57196f9e58a0346` · 04 `9a5f5d34fa405174` · 05 `4555847405965a20` · 06 `58e2898044f0122c` · 07 `2c1fa264eea442ea` · 08 `9b6bfa6518eda93e` · 09 `090e6f081d432b1a`. Seats run as `panel-seat` (Read only, no manual); each seat still sees the repository's name and the titles of the session's memory notes (December brief §3.3). Date 2026-12-14.

---

## 2. Results (10 runs, 2026-12-14)

### 2.0 Deviations, stated before any number

As pre-registered: two runs per seat (not three), and every card's pet is a cat named Nyx. Added after the run: the verifier found that the O3 and W1 seats' accounts did not fully match their cards (a healthy cat shown a prescription diet; a cat on no medication shown a medication page), §9.2's pre-run check. Three runs noticed (artifact A13). Numbering: this is the fourth synthetic round (panel 3, medication, [CUL-3167](https://linear.app/projectnyx/issue/CUL-3167), is open as danieljmarkii/project-nyx#1744 and creates `docs/panel-ledger.md`), so its ledger IDs are P4-F<n>.

### 2.1 What the decision rules say

| Rule | Misreads (N of 10) | Fires? |
|---|---|---|
| Copy rule (TB1, TB2) | 0 and 0 | No. Every seat knew the clip stays in Drive and the app keeps a link. All ten called their TB2 answer a guess |
| Report rule (TB3) | 0 | No. But all ten guessed the link would travel to the vet, and all ten asked on screen 02, unprompted, who can open the link (F4a, F4b). Brought to the PM as a decision brief anyway, because R-1 is the PM's ruling |
| Privacy rule (TB4) | 0 "must make it public" | No. A separate privacy finding surfaced instead (F6) |
| Surface rule | — | Incidents (already in scope) and visits meet it as written; visits only through frame-prompted reach. Medications meet it on need, not mechanism. Food and everything else stay L1. Lab results, the strongest unaided L2 reach, are already served by Vet files (HIDDEN) |

### 2.2 The findings that move the design

- **F6 · the rich preview is a privacy signal nobody explains** (6 of 10 asked whether the app can see into their Drive; 3 correctly inferred the clip is open to anyone with the link). A Drive or Dropbox preview only succeeds when the file is link-public. The rich card is the one card with no line about who can open it. Kept list (privacy): decision brief D-L3.
- **F15 · a removed link's address stays on the server** under soft delete, and the spec itself calls an address a key to the clip. Kept list (privacy): decision brief D-L3.
- **F7 · red Remove link** worried 10 of 10 until the toast; team call, the hold menu says the video stays in Drive.
- **F10a · the play glyph promises in-app playback** (10 of 10 could not tell); team call, the rich card loses the play glyph and says where it opens.
- **F8, F8a, F8b · titles.** The drawn title was unearned: a phone clip's Drive title is its file name (IMG_4821.MOV). 8 of 10 could not tell untitled private cards apart, which is T-2's own revisit trigger. Better-than-the-rule brief D-L4.
- **F3 · no broken-link state** (ABSENT; 3 asked unprompted). Needs a re-check, which T-3 forbids as written: folded into D-L4.
- **F9 · the door's label promised a picker** (9 of 10, all recovered on screen 02); team call, the door reads *Add a video link*. The upload want is evidence for CUL-507 rung 1.
- **A10 · the flagship frame is the rarer case.** A link copied from Drive's Share menu is Restricted by default, so most Drive pastes will draw the private card. R-b in PR-03 measures it before the rich card is promised.

### 2.3 Ledger rows (protocol §10; CONFIRMED findings only)

To enter in `docs/panel-ledger.md` once panel 3's PR lands it (the ledger's own rule: only a CONFIRMED finding enters, PLAUSIBLE ones stay here). Every row is *open*.

| ID | Class · level · segment | Prediction |
|---|---|---|
| P4-F2 | Met · L1 · all | An owner who pastes a link will say the video stays in Drive and Culprit keeps only the link |
| P4-F3 | Gap (ABSENT) · L1 · O1, O3 | An owner who deletes or moves a clip in Drive will find the card still looks whole, and will ask for a "no longer available" mark |
| P4-F4b | Gap (ABSENT) · L2 · all | An owner adding a link will ask whether their vet can open it, or whether it goes in the vet report |
| P4-F5b | Misread · L1 · W1, O1, O3, S2 | An owner will not know who "only people with access" covers |
| P4-F6 | Misread · L1 · all | An owner who sees a rich preview of a Drive clip will ask whether Culprit can see into their Drive, or whether the clip is now public |
| P4-F7 | Misread · L1 · all | An owner will hesitate at a red *Remove link* for fear it deletes the clip from Drive |
| P4-F8a | Gap (ABSENT) · L1 · W1, W2, O1, S2 | An owner with several clips on one log will ask to name or rename a link |
| P4-F8b | Misread · L1 · all | An owner with two untitled host cards on one log will not tell them apart without opening each |
| P4-F9 | Misread · L2 (need) · all | An owner tapping *Add a video or link* will expect to pick a video from Photos, and some will ask for an upload |
| P4-F10a | Misread · L1 · all | An owner will not know whether a clip plays inside Culprit or opens in Drive |
| P4-F15 | Gap (ABSENT) · L1 · S2 | A privacy-minded owner will ask whether a removed link is also gone from Culprit's servers |
| P4-F18 | Misread · L1 · all | An owner will not know how long *Undo* stays after removing a link |
| P4-S1 | Gap · L2 (need) · all | An owner will want their clinic portal, and the clip they showed the vet, on a visit |
| P4-S3 | Misread · L2 · S2 | A privacy-minded owner will read a retailer link on a food as an affiliate or marketing link |

### 2.4 The verifier's report, verbatim

The isolated verifier's full report follows (findings F1 to F19, surfaces, stimulus artifacts A1 to A14, what this round cannot tell). Seat notes were extracted to the session scratchpad and are not committed.


**Verifier:** isolated, did not run the panel. Inputs read: protocol Part 2, the pre-registration (`docs/links-panel-1-2026-12.md`), all ten run notes (extracted to the session scratchpad, each from the seat's `SubagentHandback` call), `docs/owner-voice.md` and `docs/owner-voice/read-1-codes.csv`, `docs/nyx-links-requirements.md` v0.9, `docs/culprit-links-mockups.html`, the stimulus PNGs (viewed), and the app code named below.

**Frozen inputs check.** All ten seats' screen-01 to screen-09 PNGs hash to the pre-registered values (sha256, first 16). No seat saw a different stimulus.

**Counting rules used.** N of 10 runs, counted from the notes and not from the session's tally. *Unprompted* means it was said in a per-screen note before the teach-back or gap question that asks about it. *Prompted* means it was said in answer to TB1 to TB4 or G1 to G3. For G1, a surface already drawn on screens 07 to 09 is *frame-prompted*. A *card echo* is a seat repeating its own card: its attribute list or its voice lines. Echoes are named and discounted. No liking, preference or "would use" is recorded.

---

#### 1. Findings

Verdicts: CONFIRMED · PLAUSIBLE · REFUTED · STIMULUS_ARTIFACT. Gap classes: ABSENT · HIDDEN · PRESENT. Levels follow §6: L1 means verified on the stimulus or the app, and L2 means L1 plus a real owner line.

| ID | Finding | N of 10 (seats) | Verdict | Gap | Level | Evidence | Design consequence |
|---|---|---|---|---|---|---|---|
| F1 | **T1.** Every seat found *+ Add a video or link* unaided | 10 (all) | CONFIRMED, as an upper bound only | — (Met) | L1 | w2a: "That section header is exactly what I need." | Nothing to fix. The walk's narration took each seat straight to the saved log, so this says nothing about whether an owner goes back to a log hours later (T-1). |
| F2 | **TB1.** Every seat knew the video stays in Drive and the app keeps a link | 10 correct, 0 misreads | CONFIRMED | — | L1 | w1b: "It doesn't keep a copy of the video itself. That's my reading of 'The video stays where it is; Culprit keeps the link.'" | The copy rule is **not triggered** (0 misreads). The sheet's sentence carries it. |
| F2a | Unsure whether the link is kept on the phone or on Culprit's servers | 2 (s2a, s2b); prompted by TB1; card echo (S2 reads fine print) | CONFIRMED that no screen says it | ABSENT on screen. The spec answers it: `event_links` syncs to the server, and the thumbnail stays on the phone (§4, §7) | L1 | s2a: "I don't know whether 'keeps' means on my phone or on their servers." | Low. Becomes worth one line only if T&S wants it. |
| F3 | **TB2.** Every seat guessed the card stays and Drive shows "not found" or "no access". All ten say it is a guess ("nothing told me") | 10 correct by the key, 0 misreads; 10 of 10 say no screen told them | CONFIRMED | **Broken-link state: ABSENT** in app and spec. §4 reads the preview once at add (T-3), and `preview_status` has no "gone" value. Unprompted ask in G2: o1a "Video no longer available", o1b "Link unavailable", o3a "Video not available" (3) | L1. The need is adjacent to the real "Lost data" complaint (A 9 · C 24 of read; O1 5), but no real line is about link rot | o1a: "The log would look complete while the video is actually lost." 6 seats add that the old title or thumbnail would still show (w2b, o1a, o1b, o3b, s2a, s2b) | The copy rule is not triggered. A "this clip may be gone" state needs a re-check, which T-3 ("once, when the link is added") forbids as written. Route it as a better-than-the-rule question, not a team call. |
| F4 | **TB3.** Every seat said "I don't know, nothing says" (correct by the key) | 10 correct, 0 misreads | CONFIRMED | Vet report: **HIDDEN** (it exists, `app/report.tsx` and `lib/pdf.ts`, and was not on the walk). Link in the report: ABSENT by R-1 | — | o3b: "No screen showed a vet report or what goes into one." | The report rule is **not triggered**. Rows F4a and F4b bear on the R-1 decision brief anyway. |
| F4a | A seat guessed that the report would or might carry the link, and that the vet could not open it if the clip is private | 10 (all); prompted by TB3. Every one anchors on "only people with access" (screen 04) | CONFIRMED as a shared inference | — | L1 | w1a: "at best the vet would get a link, and if the Drive file is private … the vet couldn't open it." | Not one seat inferred R-1 (links never reach the vet). The default belief is that a link travels. Meanwhile the event's **photo does** go into the report (`lib/pdf.ts` embeds report photos), so the same record splits without a word. |
| F4b | Wanted a sign of who can open the link, or whether it goes to the vet | **Unprompted on screen 02: 10 of 10** asked who can open the link (w1a, w1b, w2a, w2b, o1a, o1b, o3a, o3b, s2a, s2b). Vet named before any TB: 4 (w1a, w1b, o3b, s2a). After TB3, G2 asked for "Share with vet" or "Include in vet report": 10 of 10, primed | CONFIRMED | ABSENT on screen (§6 only bars a false claim; nothing says the clip stays out) | **L2 for the need:** "Taking the record to the vet" (praise, A 46 · B 1 · C 7 of read; O1 14) and "Photos: a photo or video on an entry or sent to the vet shows what words cannot" (praise, A 25 · C 5) | s2a, on screen 02: "Nothing here says whether this link goes into anything I send to my vet." | **Decision brief to the PM** (R-1 is the PM's ruling): say on the card or the sheet that the clip stays out of the vet report, or revisit R-1. Not for the team to resolve. |
| F5 | **TB4.** Every seat read the private card correctly. None thought the clip must be made public | 10 correct; "must make public": 0 | CONFIRMED | — | L1 | o1b: "For me alone, I'd guess not … If I wanted a vet or my partner to watch it, I'd have to go into Drive and change the sharing myself." | The privacy rule is **not triggered**. T-6 holds on this frame. |
| F5a | Said they would change the Drive sharing themselves to show a vet or partner | 10 (all); prompted by TB4's "do you need to do anything". w1a is wary of "anyone with the link"; s2b "probably wouldn't" | CONFIRMED | — | L1 | w1b: "I'd guess I have to go into Drive and change who can see the file." | This reads Drive correctly, and it is the same chain as F4a: owners plan to share for the vet, and R-1 means the app never needs them to. A one-line "Only you see this in Culprit" would close both. |
| F5b | Did not know who "only people with access" covers (me, the app, the vet?), or whether it is a warning | 5 (w1a, w1b, o1a, o3a, s2b), unprompted | CONFIRMED | — | L1 | o3a: "Access to what: the app, or the Drive file?" | Copy: name the owner, for example "Opens in your Drive · private". The Designer should check whether T-6 wording allows that. |
| F6 | **The preview was read as a privacy signal.** "Can the app see into my Drive?" | 6 (w1b, w2a, o1a, o3a, s2a, s2b), unprompted, screen 02. s2a and s2b are partly card echo (tight sharing) | **The misread is CONFIRMED.** Culprit cannot see into Drive: it makes a cookie-less GET (§4). **The correct inference is CONFIRMED too:** a preview means the link is open to anyone who holds it | Spec §4 states the mechanism ("a redirect to a sign-in page … is read as private") and AC2 says "A public link shows a preview". **No screen and no spec line tells the owner** that a rich card means "anyone with the link". The rich card is the one card with no line about who can open it | L1. Adjacent real line: "Privacy … data passed to marketers" (complaint, A 10 · C 13) | Correct inference by o1a, s2a and s2b, plus o1b asking: s2a: "the first clip did show a title and thumbnail, so I now suspect the first link was open to anyone. Nothing on screen 02 told me that in plain words." | **Trust & Safety finding (privacy is on the kept list):** the rich card should say "Anyone with the link can watch", or the sheet should say so before Add. The PM rules, because it touches R-2's look. |
| F6a | Did not know why the first clip got a preview and the second did not, "when I did the same thing" | 6 (w1a, w2b, o1a, o3a, s2a, s2b), unprompted, screen 04 | CONFIRMED. Part of the mechanism is narration ("the same way"), but the real behaviour is the same: an identical paste gives a different card depending on a Drive setting the owner never sees | — | L1 | w2b: "Did I copy the link wrong?" | Same fix as F6. Showing an access state on both cards explains the difference. |
| F7 | Red *Remove link* raised a fear of deleting the Drive file, which the toast settled | 10 hesitated (all, unprompted on screen 05); 10 said screen 06's toast answered it | CONFIRMED | — | L1 | o3b: "about 80% sure, not 100%." s2b: "answers my question, but only after the fact." | Copy fix: put a message line on the hold sheet ("Takes the link off this log. The video stays in Drive."). The mock caption claims "Removing says the clip itself is untouched", but the frame says that only in the toast. Keep the destructive colour (iOS convention). |
| F8 | **The generated title looked unearned.** Phone clips are named IMG_xxxx | 7 (w1a, w1b, w2b, o1a, o1b, o3a, o3b), unprompted, screen 02 | **STIMULUS_ARTIFACT, with a real design consequence.** Drive's `og:title` is the file name, so a phone backup previews as "IMG_4821.MOV". The mock drew an owner-written title | — | L1 | o1a: "In Drive it would be something like IMG_4821.MOV. Where did this title come from?" | T-2 ("the preview names the link") will usually yield IMG_xxxx for phone clips. Re-render screens 02 and 03 with a realistic file name before judging T-2. |
| F8a | Wanted to name or rename a link | 7 in G2. **6 before screen 09** (w1a, w2a, w2b, o1a, o1b, s2b). w1b only after 09 (contaminated by F14f) | CONFIRMED | **ABSENT** by design (T-2) | L1. No voice line asks to name an attachment | w1a: "There's no 'Rename' option. That's what I'd want for cards like 'Google Drive video'." | **Meets T-2's own revisit trigger**: owners attach several clips and cannot tell them apart (see F8b). That is a better-than-the-rule brief for the PM. Evidence is L1. |
| F8b | Untitled private cards could not be told apart when there are several | 8 (w1a, w1b, w2a, o1a, o1b, o3a, o3b, s2b), unprompted, screen 04 | CONFIRMED | — | L1 | o1b: "Months from now, if a log has two or three of these, I won't know which clip is which." | Feeds F8a. A no-typing alternative (date-stamp the host card from the paste time) keeps Principle 2. |
| F9 | **The door's label promised a picker.** Before the sheet opened, seats expected to choose the clip from Photos or Files | 9 expected a picker as the likely next step (w1a, w1b, w2a at 02, w2b, o1a, o1b, o3a, o3b, s2b). s2a feared one ("I'd rather paste a link"). Stated a want for picking or uploading: w1a, o1b (G2), o1a ("Save a copy" / "Keep in app") | CONFIRMED as an expectation misread of the label. Recovered on screen 02 in every run | Upload or video pick: **ABSENT** (every picker is `mediaTypes: ['images']`: `app/event/[id].tsx:705`, `app/log.tsx:392` and others). Deferred to CUL-507 rung 1 | **L2 for the need**, video on an entry: "Photos" praise ("a photo or video on an entry … shows what words cannot", A 25 · C 5) and "Photos on entries" want (A 8, photo only). The upload mechanism has no separate line | w1a: "I'd rather have picked the video straight from my phone." | Copy: the door could read "Add a video link" or "Paste a video link" so the label does not promise a picker. The upload want is evidence for CUL-507 rung 1, not v0.1. |
| F10 | No "added" confirmation after Add link | 7 (w1a, w1b, w2a, w2b, o1b, o3a, s2b), unprompted, screen 03. **All 7 concluded it saved** | CONFIRMED but harmless | — | L1 | w2a: "I got no 'saved' message, though the card appearing is enough." | No fix. The card landing is the confirmation. |
| F10a | **Could not tell whether the clip plays in the app or opens Drive** | 10 (all), unprompted, screen 03 | CONFIRMED | — | L1 | w1a: "The play button makes it look like the video is inside the app … If I'm offline at the vet, will it play?" | The rich card's large ▶ glyph implies in-app playback, which §6 forbids. Use the out-arrow the host card already has, and add "Opens in Drive" to the rich card's meta line. Part of the mechanism is F11's crop, which hides the host line on screen 03, but that line does not say "opens in" either. |
| F11 | Notes, and the *Add another* row, pushed below the fold by the rich card | Notes: 8 (w1a, w1b, w2a, w2b, o1a, o3a, o3b, s2a). Add row not visible: 5 (w2a, w2b, o1a, o1b, o3a) | **PLAUSIBLE.** The mock phone is 300×600 CSS, against 390×844 on a real iPhone, so the frame shortens the fold. The real event screen carries more than the mock | — | L1 | w1a: "My notes … got pushed off the bottom of the screen. Those are the words I most need the vet to see." | Re-render at 390×844 on a real event screen's content before acting. If it holds, a shorter rich card (a 16:9 thumb is tall) or Notes above the section. Motion & IA lens (Principle 9 fold). |
| F12 | Food (07) and medication (08) frames show no Edit or Add, so seats could not see how a link gets added | 10 (all), unprompted | **STIMULUS_ARTIFACT.** §2.2 leaves those surfaces undesigned, and the frames draw stored links with no door. The real `app/food/[id].tsx` and `app/medication/[id].tsx` are inline-editable with no Edit button, so the missing Edit is faithful but the missing add door is not designed | — | — | o1b: "I don't know how these links got here or how I'd add one." | Any surface the PM admits needs its add door drawn before a second round. |
| F13 | Seats looked for medication dose or schedule, the vet's plan or diagnosis, the clinic name, the trial start date and amount, and "did Nyx eat it" | Dose or schedule: 10. Visit plan or notes: 6 (w1a, w2a, w2b, o1a, o1b, s2a). Clinic name: 2 (o3a, o3b). Trial dates: 2 (w1a, w1b, card echo). Likes or refusal: 2 (w2a, w2b, card echo) | **STIMULUS_ARTIFACT.** The frames stripped real screens | **HIDDEN**: the real medication screen has the course, its history and a label photo (`app/medication/[id].tsx:487–501`). The visit page has *The plan*, the clinic and Share (`app/vet-visits/after.tsx`, `[id].tsx`). The food screen has trial membership (`app/food/[id].tsx`). Intake and refusal are logged per meal (`lib/intakeChecks.ts`) | — | o3b: "There are no vaccines listed on the visit." | Nothing about links. Use real captures (`scripts/web-capture`) for 07 to 09 next round, not hand-drawn stand-ins (§9.2). |
| F14 | Seats would still send or show clips to the vet themselves | 2 (o1a, o1b), G3 | CONFIRMED, consistent with R-1 | — | L1 | o1a: "To be sure, I'd text or email the clip to the vet myself, as I do now." | None. R-1's "for the owner" matches what these seats would do. |
| F15 | **Added by the verifier.** "Removed from where?" Removing a link does not take the address off Culprit's servers | Asked by 2 (s2a, s2b), unprompted, screen 06; card echo (fine print) | **CONFIRMED on the spec:** removal sets `deleted_at` (§5, §7). The soft-deleted row keeps the URL on the server, and §6 itself calls an address "a key that opens the clip for anyone who holds it". The toast "Link removed" does not say this | ABSENT (no purge path specified) | L1. Adjacent real line: "Privacy … an account that is hard to delete" (complaint, A 10 · C 13) | s2a: "It doesn't say whether the link is also gone from Culprit's servers or backups." | A Trust & Safety and `rls-privacy-reviewer` item for the build row: scrub `url` (and `title`) on soft delete once Undo lapses, or state the retention. The PM rules, because privacy is on the kept list. |
| F16 | **Added by the verifier.** Removing the link of a public clip leaves the clip public, and nothing says so | 1 (s2a) | PLAUSIBLE (n=1, but the mechanism is real) | — | L1 | s2a: "If the first link was public, it's still public, and the app doesn't mention that." | Folds into F6's fix. Once the rich card states "anyone with the link", the toast can too. |
| F17 | **Added by the verifier.** *Move to another log*: a cough clip sits on a vomit log | 2 (o1a, o1b), O1 only | PLAUSIBLE | ABSENT | L1 | o1b: "no 'Move to another log' if I'd put it on the wrong entry." | Later. Remove and re-add covers it. |
| F18 | **Added by the verifier.** Unsure how long Undo stays | 8 (w1a, w2a, w2b, o1a, o1b, o3a, o3b, s2b) | CONFIRMED as a question; standard toast behaviour | — | L1 | o3a: "Since I skim, I could miss it." | None beyond the one-reversal rule (C-20). The re-add path after a missed Undo is a full Drive round trip. |
| F19 | **Added by the verifier.** The Paste chip shows while the field is already filled ("did it paste?") | 2 (w1b, o3a) | PLAUSIBLE design nit | — | L1 | o3a: "I'm not sure whether it pasted by itself or I still need to tap 'Paste'." | Hide the chip once the field holds the clipboard's address. |

**Stops.** No seat named a reason to give up that the link design causes. Two O1 seats would keep their own dated log because the date reads "Today, 3:12 pm" (o1a, o1b, G3). That is caused by F-A1 below and is discarded.

**Refuted from the preliminary list.** No candidate is refuted outright. These are corrected:
- Item 3 ("Gap: no broken link state") stands, but as a guess every seat flagged as a guess, not a misread.
- Item 6 is split. "Can the app see into my Drive" is the misread. "The first clip is public" is a *correct* inference, and that inference is the finding (F6).
- Item 8's rename want drops from 7 to 6 uncontaminated runs (w1b only after screen 09's typed title).
- Item 9 is better read as a label misread (F9) than as a want. The want's real anchor is the Photos row.
- Item 11 is downgraded to PLAUSIBLE (frame size).

---

#### 2. Surfaces (G1, G2 and screens 07 to 09)

Screens 07 to 09 showed a Chewy product page, a pharmacy refill page, a YouTube how-to, a clinic portal and a Dropbox clip on a visit. G1 came after screen 09, so naming one of those is **frame-prompted**. A surface not drawn on any frame and named in G1, G2 or a per-screen note counts as **reached unaided by the frame**, though G1 itself asks for a list. Counts are seats who rated it likely or better (or put it on the frame's "what would you put here"), with weaker mentions in brackets.

| Surface | Seats (N of 10) | Prompting | Card echo | Real owner line (voice file) | Level | Pre-reg surface rule |
|---|---|---|---|---|---|---|
| Symptom clips on incidents | 8 very likely (w1a, w1b, w2a, w2b, o1a, o1b, s2a, s2b); [o3a, o3b occasional] | The task itself | none | "Photos": a photo or video on an entry or sent to the vet shows what words cannot (praise, A 25 · C 5 of read). "Photos on entries" (want, A 8, photo only) | **L2** | Met. Already the PM's v0.1 job (§2.1) |
| Clinic portal (on visits) | 10 (all) | **Frame-prompted** (screen 09) | O1 card ("several clinic portals"): o1a, o1b. 8 non-echo | "Everything in one place": one app holds what used to be paper, notes, a spreadsheet and several clinic portals (praise, A 62 · C 7; O1 5) | **L2**, with a frame-prompted reach | Meets the rule as written, which counts screens 07 to 09. Flag to the PM that no seat named it before seeing it |
| The clip shown to the vet (on visits) | 8 (w1a, w1b, w2a, w2b, o1a, o1b, s2a, s2b at screen 09) | **Frame-prompted** (screen 09) | none | "Photos" row as above ("or sent to the vet") | **L2**, frame-prompted | Meets as written. w2a and o1a would rather point the visit at the incident's clip than paste it twice |
| Pharmacy refill (on medications) | 10 (w1a and w1b only on screen 08, "if a med is added") | **Frame-prompted** (screen 08) | O3 card ("refills in a few taps"): o3a, o3b | "Refills": ordered in a few taps (praise, A 20 · C 43). "Refills" complaint (A 5 · C 15). Heard once: refills sent to a pharmacy of their choice | **L2 for the need**. The real line is in-app ordering, not a link out, so the mechanism is L1 | Meets as written, frame-prompted, with a mechanism mismatch |
| Food reorder or retailer page | 7 (w1a, w1b, w2a, w2b, o1a, o3a, o3b). **Against: s2a and s2b would remove it or rate it unlikely, and suspect an affiliate deal** | **Frame-prompted** (screen 07) | S2 suspicion echoes its card (marketers) | No row for reordering food by link. The S2 objection is backed by "Adverts and selling" (complaint, A 8 · C 19) and "Privacy … data passed to marketers" (A 10 · C 13) | **L1** (the objection is L2) | Not met. Recommend later. If built, the owner adds the link, never Culprit (S2's affiliate read) |
| Maker page, ingredients or recall | 4 (o1a, o1b, s2a, s2b) | Partly unaided: the frame showed a retailer, not a maker | none | No row | **L1** | Not met. Later |
| Lab results or vet PDFs | 8 (w1b, w2a, w2b, o1a, o1b, s2a, s2b; w1a "maybe") | **Unaided** (not drawn) | none | "A fuller record": vaccine dates, lab results and records from more than one vet (want, A 15 · C 4; O3 4). "Records in one hand" (praise, A 133 · C 31). Heard once: bloodwork history (IDEXX Vello) | **L2** | **HIDDEN.** Vet files already stores lab results, vaccine certificates and discharge notes as files (`app/vet-files.tsx`; empty state `components/vetfiles/VetFilesEmptyState.tsx:33–36`). This is evidence for Vet files discoverability, not for links |
| Vaccine certificates and previous-vet records | 2 (o3a, o3b) | Unaided | **Echo** (O3 card: vaccines, groomer, boarder) | "Records in one hand", "A fuller record", heard once "vaccinations from more than one vet" | L2, echo-discounted | **HIDDEN** (Vet files) |
| Old spreadsheet | 2 likely (o1a, o1b); [w1b, w2b a shared feeding doc] | Unaided | **Echo** (O1 card: spreadsheet) | "Everything in one place" (spreadsheet). "Used before: a spreadsheet" 7 of 44 | L2 need, echo-discounted to the O1 seats | Not met on non-echo reach. Transitional at most |
| Pet insurance | 10 named, but likely or better only 3 (w2b, o1a, o1b "somewhat"); 5 unlikely or "if I had it" | Unaided | none | **No row** (no insurance code in `read-1-codes.csv`) | L1. This is the commonest-answer pattern §6 warns about | Not met. Not recommended |
| How-to videos | 5 maybe or medium (w1a, w2a, w2b, o1b, s2a); 5 unlikely | **Frame-prompted** (screen 08) | none | No row | L1 | Not met |
| Vet-written articles | 5 somewhat or possible (w2a, w2b, o1a, o1b, s2a) | Unaided | none | No row | L1 | Not met |
| A shared Drive folder of clips | 1 fairly likely (w1a); [w2a low] | Unaided | none | No row | L1 | Not met |
| Microchip registry, groomer or boarder booking | 2 (o3a, o3b) | Unaided | **Echo** (O3 card) | No row | L1, echo | Not met |
| Clinic booking page | 2 (w1a, w1b) | Unaided | none | "Booking" praise (A 85 · C 28) is in-app booking, not a link | L1 for a link | Not met |

**Net for decision L2:** only incidents (already in scope) and visits (portal plus the clip shown, L2) meet the pre-registered rule. Visits meet it only because the rule counts frame-prompted reach. Medications meet it on need, not mechanism. Food and every other surface stay L1. The strongest *unaided* L2 reach, lab results and documents, is already served by Vet files as stored files.

---

#### 3. Stimulus artifacts and the fix for each

| ID | Artifact | Runs affected | Verified | Fix for the next round |
|---|---|---|---|---|
| A1 | "Today, 3:12 pm" on a log made yesterday, and still "Today" weeks later on screen 04 | 10 (all). It drove o1a and o1b's "keep my own dated log" | The real event screen prints weekday and date (`formatCaptionDate`, `app/event/[id].tsx:96–101`). The mock hard-codes "Today" (`culprit-links-mockups.html:170`) | Use a real capture, or "Yesterday · Sun 13 Dec, 3:12 pm" on 01 to 03 and a distinct date on 04 |
| A2 | Screen 04 is byte-for-byte the same log as screen 01 (title, time, note, photo) | 10 (all) | Same `evScreen()` | Give 04 a different date, note and hero |
| A3 | Screens 05 and 06 act on the first clip while 04 shows the second, so 06's empty section reads as both clips gone | 7 confused (w1a, w1b, w2a, w2b, o3a, o3b, s2a); o1a and o1b noted it neutrally | `removeSheet` uses `driveRich` | Show 04 with both cards stacked, or have 05 hold the private card |
| A4 | The CULPRIT'S READ placeholder ("in the read's usual words" over grey bars) | 10 commented. S2 consent worry: 2 (s2a, s2b), echo (declines AI) | Mock line 169. The real read runs only behind consent, and an off switch exists (`app/settings/ai-reading.tsx`): **HIDDEN** | Render a real read, or drop the section for an S2 seat whose account has AI off |
| A5 | ".example" web addresses look fake | Flagged as fake by 6 (w1a, w2a, o1a, o3a, o3b, s2b); all 10 read them | Mock lines 210 and 213 | Use plausible real hosts |
| A6 | "Tue 10 Dec": 10 Dec 2026 is a Thursday, and the year is missing | 2 (w1b, o3b) | Today is Mon 14 Dec 2026, so the 10th is a Thursday | "Thu 10 Dec" |
| A7 | Typed titles on host cards ("The video I showed Dr. Patel", "Pharmacy refill page", "Clinic patient portal") contradict T-2 (a link with no preview is named by its host) | Seeded the naming want in 5 (w1b, w2b, o1a, o1b, s2b). It was w1b's only source | Mock lines 210 and 213 | Name host cards by host ("dropbox.com video"), or draw T-2's open option on purpose as a variant |
| A8 | "Right after breakfast" beside 3:12 pm | 9 (all but s2b) | Mock lines 170–171 | Make the note agree with the time |
| A9 | The visit clip is on Dropbox while every card says Drive | 8 (w1a, w1b, w2a, w2b, o1a, o1b, o3a, s2a) | Mock line 213 | Match the card's host, or say why it differs |
| A10 | Screen 02 shows a rich Drive preview for a clip whose link was "copied from Drive's Share menu". A new Drive file's general access is Restricted by default, so the realistic result is the private host card. The title would also be the file name (F8) | Underlies F6, F6a and F8 (all 10 saw it) | Not verified against Drive here (spec R-b is open). This is Drive's known default, not a fetch | Show the private card as the default Drive path, and the rich card only for a link set to "Anyone with the link". **This also bears on R-2:** the rich preview may rarely fire for the panel's main host |
| A11 | 300×600 phone frame against a 390×844 device | Underlies F11 | `.ph{width:300px;height:600px}` | Render at device size |
| A12 | Food, medication and visit frames are hand-drawn stand-ins, missing real fields and add doors | F12 and F13 (10) | See F13's code references | Real captures for 07 to 09 (§9.2: never a stand-in for a Gap or Met finding) |
| A13 | The card does not match the account shown: a healthy cat with a prescription diet (o3a, o3b), and medication pages for a cat on none (w1b, o3b) | 3 (w1b, o3a, o3b) | §9.2's pre-run check (card against account) was not met for O3 and W1 | Give each seat an account its card describes |
| A14 | The paperwork row has no affordance | 10 asked whether it opens | Mock line 212. The real visit paperwork lives in Vet files | Real capture |

---

#### 4. What this round cannot tell

- **Anything about real owners.** Everything above is L1 or L2. Nothing is L3, and nothing here sizes or ranks demand. No voice-file line mentions a *link* to anything. Every L2 above is anchored on the underlying *need* (a video on an entry, clinic portals in one place, refills, records), never on links as the mechanism.
- **Whether owners return to a saved log to add a clip.** The narration delivered every seat to the log with the clip already in Drive (T-1 is untested).
- **iPhone's default path.** Every card fixed "videos back up to Google Drive". Most iPhone clips live in iCloud Photos, whose shared links may expire (R-c). The panel says nothing about the iCloud or Photos path, or about Dropbox and YouTube.
- **Real preview behaviour.** Whether Drive serves a preview to a cookie-less GET, and what title it gives (R-b), is unverified. The flagship frame likely depicts the less common case (A10).
- **The other surfaces' add flow.** No frame drew one (F12), so nothing here judges how an owner would add a food, medication or visit link.
- **Offline and at-the-vet playback, sync to a second phone, and the History glyph.** None was in the walk.
- **Variance.** Two runs per seat (a stated deviation), five segments, one cat named Nyx in every card. Agreement between a seat's two runs shows consistency of the model, not of owners.
- **Contamination.** The seats saw the repository's name and the memory-note titles (pre-registered). Several frame artifacts (A1, A2, A3, A7) shaped answers that look like design findings, and those were discounted above.

---

