# Links: the product team reviews the requirements before the build

**Date:** 2026-12-15
**One thing:** S1 L1 — Code, build, over the air: the link door is JavaScript and can ship dark now; the phone clip adds native code, so it waits for a store build · check: pending
**Mode:** DISCOVERY, interactive with the PM. [CUL-3213](https://linear.app/projectnyx/issue/CUL-3213), project *Links: attach what Culprit can't hold*.

## What the PM asked

Before kicking the project off, gather the product team and review the requirements. Answers given at the start: run the design critique with the recommended settings (the rulings stand; full depth); the build likely starts ahead of the store cut; native video is not of interest now (storage cost). The PM also pasted a real Drive link as an example.

## What happened

1. **A first read** of spec v1.2 found a criterion that cannot be built (the return chip), a conflict between the spec and the run order on the export, and no state for a dead link.
2. **The PM's link, read once** the way the phone's preview reader would: Google's sign-in wall, no title; a 401 with no redirect on an iPhone user agent, a 302 on another. The address was not recorded (spec §6). The first real datum on research debt R-e: the plain private card is probably the common Drive case.
3. **`/design-critique`, full, kind `spec`:** nine isolated lenses (an App Store lens added for the timing), a verifier each, a synthesis, a completeness critic, six follow-ups: 27 agents. 137 findings, 118 confirmed, none refuted whole. Verdict from every lens: ready with conditions.
4. **The lead's pass:** the load-bearing claims checked in the code (listed in the review's §1); Linear searched for duplicates, none found.
5. **Written down:** `docs/links-critique-2026-12.md` (🧊), and eight decision briefs on the issue (G1, G4, G5, G8, G9, G10, G11, G12), which now carries `Waiting on PM`.

## What the review says, in short

The model of a link holds, and both safety invariants hold for Culprit's own words. Spec v1.2 is not dispatchable: the return chip cannot be built; the add toast can name a visit the clip will not be on; the removal scrub has no mechanism against shipped sync; the only Undo is a 5 second toast; a stranger's page title can stand as a record's name under a read; the export row edits a function that does not exist. The re-cut run order is 14 rows against a forecast of 11, so the fork returns to the PM (G5). The binary being cut is 1.3.0.

## Along the way

- Filed in *Found along the way*: the shared Undo toast under VoiceOver and Switch Control, and the sync guard that skips `event_id` (with the unfrozen `events.pet_id` blind spot).
- True today whatever happens to Links, and inside brief G11: the App Review notes say "off for every account" while allowlisted accounts exist for five features.

## Design first, and the rulings (2026-12-16)

The PM asked for the design to lead. The recommendations were redrawn on the mock as a round 4 direction band (same artifact URL) and came back as three calls. All three are ruled:

- **D-V1, "yes on both doors":** *Choose a video* (the clip is copied into Culprit on that phone, never uploaded, plays in place) and *or paste a link*, both in v1. Culprit still hosts no video.
- **D-V2:** Share to Culprit moves up, and Home offers a copied link through Apple's paste button. One *Add to which log?* sheet serves both. The return chip is gone.
- **D-V3:** the private link card is redrawn: the owner's note leads, a visible menu, an Undo that stays in place.

The other briefs' defaults stand (G4, G5, G8 to G12); a reply on the issue reverses any.

## What was updated

- **Spec:** `docs/nyx-links-requirements.md` is v1.3. It carries the three rulings and the review's fourteen gating changes; each acceptance criterion names its owning row; §10 sets the timing against the 1.3.0 store cut.
- **Mock:** `docs/culprit-links-mockups.html` gained the round 4 direction band. Still exploratory; PR-12 cuts the build-ready round.
- **Linear:** the project page is rewritten in the dispatch layout at 18 rows (11 before the review). Seven new row issues ([CUL-3220](https://linear.app/projectnyx/issue/CUL-3220) to [CUL-3226](https://linear.app/projectnyx/issue/CUL-3226)); the eleven existing rows each open with what v1.3 changes; relations match the After column; milestone 2 is the store build.

## Stated plainly

The phone clip was proposed after both panels and the review. No owner seat and no lens has read it. PR-12 draws its state set and puts it in front of a light critique or a panel before PR-14 builds.

## Open for the PM

Nothing blocks dispatch. PR-12, PR-01, PR-07 and PR-03a can start. Ahead: the reaction to PR-12's round (five visual picks), and `apply <NNN>` for each migration.

Outcome: shipped via #1776.
