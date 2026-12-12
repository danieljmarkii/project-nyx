# `/panel` round 3: simulated owners on medication and the daily routine

**Date:** 2026-12-12

A DISCOVERY session on [CUL-3167](https://linear.app/projectnyx/issue/CUL-3167), filed and claimed this session. Outcome: shipped via #1744. No app code, no schema, no deploy, no database write.

## What the PM asked for

After `/panel voice` (shipped via #1743) the PM said they had expected simulated feedback, and then ruled "go with your recommendations" on a three part brief: merge the voice read, mark segments O3 to O6 as shown, and run the first simulated round as D4 option (a) on [CUL-3164](https://linear.app/projectnyx/issue/CUL-3164): a surface round on medication and the daily routine, seats outside the diet trial, on real captures.

## What ran

- **Pre-registration first.** `docs/medication-panel-3-2026-12.md` §1 (stimulus, seats, tasks, teach-backs, the answer key, the gap anchors, the decision rule) was committed and pushed as `11d5a629` before any run.
- **The stimulus.** 19 real screens of the shipped app at `main` a997c562, built for the browser at 390pt, with three medication courses staged through the app's own code for one pet. Two accounts: one pet, and four pets for the multi-pet seat.
- **The seats.** O1 long illness, O2 shared care, O6 three or more pets, O7 switcher, and the stress seat S1, three runs each: 15 `panel-seat` runs. Five tasks: record a dose, check last night's dose, correct a time, add a new medicine, answer the vet.
- **The verifier.** One isolated agent with the code, the specs, the voice file and all 15 notes. Its code claims that carry a finding were spot-checked by this session and held.
- **Protocol §8** went to v1.2: O3 to O6 are "shown by voice read 1", by the PM's ruling.
- **`docs/panel-ledger.md` created**, with panels 1 and 2 entered from their round docs and their fix status read from the shipped copy, then panel 3.

## What it found

37 findings: 23 confirmed (three in part), 8 plausible, 2 refuted, 4 artifacts of the stimulus.

- **No run stopped and no run was reassured by a missing dose.** Both zeros are weak: every run read all the screens before answering.
- **"50% given · 7 of 14 doses" was first read as half the doses missed by all 15 runs.** It means 7 given of the 14 prescribed. Four runs could not settle it. The same words on the ongoing course beside it mean something else.
- **Recording a dose from Home is four taps and a scroll**, and every run hesitated on the way.
- **A dose with no entry is marked nowhere, while a dose marked Missed gets a red tag.** By spec. Several runs then leaned, on their own inference, toward telling the vet the dose was missed.
- **Words that were read wrongly by every seat:** "Remove this medication" (one dose, or the medicine?), "witnessed", "1 not given in full", "22 logged · 5 other entries", and two doors both named "Add a medication".
- **The add form:** one box for strength and amount, "Once a day" already chosen, "with food" only as a note that then shows nowhere on a running course.
- **Seven Gaps with real reviews behind them**, led by dose reminders (absent by a standing safety gate), who gave each dose, and a copy of the record beyond the vet report.
- **Met:** correcting a dose's time, which medicine and when, one record per animal, a note on a dose.

## What broke, and what was said about it

- **Every run opened all 38 files before writing a note**, so the staged reveal the pre-registration describes did not happen. Stated in §2.0 before any number, given to the verifier, and it weakens the zeros more than the findings.
- The sheets replaced one sentence of the protocol's Appendix B, because the cards say the owner has used the app for six weeks. Stated in §2.0.
- The answer key was wrong on one point: it said everything the vet said has a place in the add form. It does not (strength, "with food").
- The first note extraction script reported every run as still running; the notes were in the hand-back message, not a text block. Fixed, all 15 saved.
- The capture rig hung on a dose stamped at the frozen instant. The verifier traced it to the gap warning's re-read under a frozen clock; with a moving clock it is one extra read. An artifact, nothing filed.
- The branch carries a merge of its own earlier history (the voice read merged by squash while this branch continued). Two alternative pushes were refused by the harness and not retried.

## Decisions

No kept decision was taken. Team calls, logged on the issue: three medication courses were staged for one fixture pet; a finding from the four pet account alone is a lead (one seat saw it); F19 stays out of the ledger because only its placement was confirmed.

## Filed and routed

- One class issue for the round: [CUL-3168](https://linear.app/projectnyx/issue/CUL-3168), 17 confirmed misreads in two groups (twelve buildable, five behind the clinical gate).
- Evidence added to open issues of the same class: [CUL-243](https://linear.app/projectnyx/issue/CUL-243), [CUL-439](https://linear.app/projectnyx/issue/CUL-439), [CUL-572](https://linear.app/projectnyx/issue/CUL-572), [CUL-1902](https://linear.app/projectnyx/issue/CUL-1902).
- The Gap list and the six clinical items: one comment on [CUL-3164](https://linear.app/projectnyx/issue/CUL-3164).

## For the PM

- The decisions are on [CUL-3164](https://linear.app/projectnyx/issue/CUL-3164) as briefs: the percentage on a dose course, what the card says about a dose marked Missed against one with no entry, where Medication sits on the plus menu, and when to spend this surface's second and last round.
- Proposed edits to `docs/synthetic-testing-protocol.md`, **awaiting PM approval to write**: a seat receives one task's screens at a time, so a run cannot read ahead; and Appendix B gains a variant sentence for a seat whose card says it already uses the app.

## Not done

- No fix was built. No second round ran.
- The vet report, reminders in use, and anything that needs a phone in a hand were outside the walk.
