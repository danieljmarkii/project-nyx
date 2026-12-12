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


## 4. Panel 3: medication and the daily routine (2026-12-12, the shipped app, 15 runs)

Round doc: [`docs/medication-panel-3-2026-12.md`](./medication-panel-3-2026-12.md). The first round on real captures and on the protocol's segments: O1 long illness, O2 shared care, O6 three or more pets, O7 switcher, and the stress seat S1. Every run read ahead before it answered (the round doc's §2.0), so a row here is a way the screen can be read, never how often.

**Misreads**

| ID | Class · level · segment | Prediction | Status |
|---|---|---|---|
| P3-F2 | Misread · L1 · all five seats | An owner will not know which of two tiles for the same medicine to tap in the dose picker, or will record a dose of a medicine that has ended | open |
| P3-F5 | Misread · L1 · all five seats | An owner will read a day headed "22 logged · 5 other entries" as 27 entries, or as 5 entries hidden | open |
| P3-F9 | Misread · L2 (*Cannot fix a wrong entry*) · all five seats | An owner who wants to delete one wrong dose will not tap "Remove this medication", for fear it removes the medicine | open |
| P3-F10 | Misread · L1 · all five seats | An owner will read "witnessed" on a dose as a statement about who saw it given | open |
| P3-F11 | Misread · L1 · all five seats | An owner will not know what "Adherence" means on a dose | open |
| P3-F12 | Misread · L1 · O1, O6, O7, S1 | An owner changing one dose will think "Edit medication" edits the medicine | open |
| P3-F14 | Misread · L1 · all five seats | An owner asked which dose was missed will not be able to answer from the pet tab, and will not know whether "1 missed" counts days with no entry | open |
| P3-F15 | Misread · L1 · all five seats | An owner will read "50% given" on a course of a set number of doses as half the due doses missed | open. Clinical, the PM's |
| P3-F18 | Misread · L1 · all five seats | An owner will look for the day a dose course started and not find it on its card | open |
| P3-F22 | Misread · L1 · all five seats | An owner adding a medicine will not know where the tablet's strength goes | open |
| P3-F23 | Misread · L1 · O1, O2, O7, S1 | An owner will save a twice a day medicine as once a day because once a day was already chosen | open |
| P3-F24 | Misread · L1 · all five seats | An owner starting a course in the afternoon will not know whether to enter days or doses, and will not see the end date the app worked out | open |
| P3-F25 | Misread · L1 · all five seats | An owner will look for "with food" on a running medicine's card and not find it | open |
| P3-F28 | Misread · L1 · all five seats | An owner will expect "Snap the label" behind the pet tab's "Add a medication" and not find it. Traced, not run: a medicine added there by typing its name will be missing from the dose picker | open |
| P3-F29 | Misread · L1 · O6, S1 | An owner with several pets will not be sure which pet a new medicine is being added to | open |
| P3-F30 | Misread · L1 · all five seats | An owner will read "1 not given in full" as a part dose when the dose was marked missed | open |
| P3-F33 | Misread · L1 · all five seats | An owner filtering History will not see Medication in the type list without scrolling | open |
| P3-F36 | Misread · L1 · O6 only | An owner with four pets will record a dose and not see it on Home's first screen | open. One seat: a lead |
| P3-F37 | Misread · L1 · O6 only | An owner with four pets will see the pet's name and "Medication" cut short in History | open. One seat: a lead |

**Gaps**

| ID | Class · level · segment | Prediction | Status |
|---|---|---|---|
| P3-F1 | Gap, hidden · L2 (*Effort to use*, *Fewer taps*) · all five seats | An owner giving a daily medicine will say recording a dose takes too many taps, or that they could not find Medication from Home | open |
| P3-F6 | Gap, absent · L2 (*Stands in for memory*) · all five seats | An owner who cannot remember whether a dose was given will open the record, find nothing that marks the empty slot, and say the app could not tell them | open. Clinical, the PM's; by spec |
| P3-G1 | Gap, absent · L2 (*Reminders*, *Better reminders*) · all five seats | An owner giving a daily medicine will ask for a reminder when a dose is due | open. Absent by a standing safety gate |
| P3-G2 | Gap, absent · L2 (*More than one carer*, *Medication*) · O2, card-led | An owner who shares the dosing will ask to see who gave each dose | open |
| P3-G3 | Gap, absent · L2 (*Lost data*, *Getting the record out*, *Export*) · O1, O2, O6, O7, S1 | An owner will ask for a copy or backup of every entry, beyond the vet report | open |
| P3-G4 | Gap, absent · L2 (*One login per household*, *A second carer*) · O2, card-led | An owner will ask how a second person in the home can enter doses | open |
| P3-G5 | Gap, hidden · L2 (*More than one pet*, want) · O6, card-led | An owner with several pets will ask for all the pets' medicines in one view | open |

Not entered: F19 (the red "End" is placed as described, and the harm is plausible only), the eight plausible findings, the two refuted and the stimulus artifacts. A course's last day was looked for and is absent on a dose course; one review stands behind it, which is a "heard once" and not a row, so it stays in the round doc.
