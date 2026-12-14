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
