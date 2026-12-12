# Panel ledger: what the synthetic panels predicted

**Version:** 1.0 · **Last Updated:** 2026-12-12 · 🌱 Living
**What this is:** the ledger of [`docs/synthetic-testing-protocol.md`](./synthetic-testing-protocol.md) §10. One row per finding a verifier confirmed, written as a prediction a real owner could prove right. `/panel score` reads the real signal against it once real owners exist.
**What this is not:** a list of defects, a backlog or a measure of anything. A row says a panel found a way a screen can be misread or a need can go unmet. It never says how many owners will hit it.
**Created by:** panel 3, 2026-12-12, [CUL-3167](https://linear.app/projectnyx/issue/CUL-3167), the first round run under protocol v1.1, which also enters panels 1 and 2 here.

---

## 1. How a row gets here

- **Only a CONFIRMED finding enters.** A PLAUSIBLE one stays in its round's doc: the verifier could not confirm it on the app, so it is below L1 (protocol §6). A REFUTED finding or a stimulus artifact never enters.
- **Level.** L1: the verifier confirmed it on the app. L2: L1, and a row of [`docs/owner-voice.md`](./owner-voice.md) stands behind the need. L3 is earned only by a hit.
- **Status.** *open* · ***hit*** (a real owner's words, with source and date) · *fixed before release* · *expired* (two releases with no hit).
- **A fix does not delete a row.** The status changes and the row stays, so the count of what the panels flagged stays honest.
- **Segments** are the protocol's (§8). Panels 1 and 2 ran before those existed, so their rows name the persona the round used.
- **Scoring so far:** none. No real Culprit owner exists yet (§10), so every row below is *open* or *fixed before release*. Statuses of panels 1 and 2 were read from the shipped copy on 2026-12-12 and each names the file that shows it.

## 2. Panel 1: the AI consent ask (2026-10-12, a mock, 24 + 12 runs)

Round doc: [`docs/consent-panel-1-2026-10.md`](./consent-panel-1-2026-10.md). The round ran on a design mock before the build, so "confirmed" there meant confirmed on the mock's frames against the code and the policy.

| ID | Class · level · segment | Prediction | Status |
|---|---|---|---|
| P1-F1 | Misread · L1 · all personas | An owner will take an AI read that flags nothing as a sign the pet is fine | **open.** The consent copy now says the read cannot tell an owner the pet is fine (`constants/aiConsentCopy.ts`), and round 2's verifier found no copy that promises an all-clear. It also accepted a residual: a quiet read still drew relief in round 2. A real owner can still hit this |
| P1-F2 | Misread · L1 · five personas, 14 of 24 runs (the 2 a.m. owner, the plain language reader, the 65+ reader, Sam, Jordan) | An owner will think a vet or a person reads the photo | fixed before release: every ask names the reader as an AI and says it is not a vet (`constants/aiConsentCopy.ts`) |
| P1-F4 | Misread · L1 · all personas | An owner will read the vet line as applying only until they allow the AI | fixed before release: the line opens "Whatever you choose" (`constants/aiConsentCopy.ts`) |
| P1-F7 | Misread · L1 · all personas | An owner will believe a photo was read when it was not | fixed before release: the unread state says "Not read yet" (`constants/aiConsentCopy.ts`, `lib/recordConsent.ts`) |
| P1-F10 | Misread · L1 · owner who never said yes | An owner who never allowed anything will read the Off state as proof something was being sent before | fixed before release: Off says nothing is sent, and the line about earlier reads shows only to owners who have reads (`constants/aiConsentCopy.ts`) |
| P1-F12 | Misread · L1 · all personas | An owner will say yes to photo reads without knowing the same yes covers label photos and the pet's name with patterns | fixed before release: the ask's disclosure names all three (`constants/aiConsentCopy.ts`) |
| P1-F14 | Misread · L1 · all personas | An owner will not know whether "Turn on AI reading" and "Read this photo" are the same act | **open.** Both labels are still in the shipped copy (`constants/aiConsentCopy.ts`). The mock's round 4 moved them to different states, and that was not re-checked on the shipped screen |

## 3. Panel 2: the store page (2026-10-13, 24 runs)

Round doc: [`docs/store-page-panel-2-2026-10.md`](./store-page-panel-2-2026-10.md).

| ID | Class · level · segment | Prediction | Status |
|---|---|---|---|
| P2-F2 | Misread · L1 · worried cat owner, AI health sceptic | A shopper will read the name and subtitle as a promise that the app finds what causes the symptom | **open.** The subtitle was kept by PM ruling; the page corrected every run that opened it |
| P2-F7 | Misread · L1 · all personas | A shopper will not know what "The Signal" is | **open.** The caption is still in the screenshot template (`scripts/store-screenshots/template.html`) |
| P2-F9 | Gap · L1 · worried cat owner | A cat owner will ask whether the app works for cats and find no answer on the page | fixed before release: the listing says "dog or cat" twice (`docs/store-listing-copy.md`) |
| P2-F10 | Stop · L1 · worried cat owner with no vet visit yet (W3 today), four other personas | An owner who has not seen a vet will read the page as not for them | **open, partly fixed.** The promotional text now opens with a new symptom; the description's first line still assumes a vet visit (`docs/store-listing-copy.md`) |
| P2-F11 | Gap · L1 · Jordan (an itchy dog on a trial) | An owner of an itchy dog will find no word about skin or itching | fixed before release: the description keeps an itch word (`docs/store-listing-copy.md`) |

