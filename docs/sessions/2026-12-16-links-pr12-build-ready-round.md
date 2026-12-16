# Links PR-12: the build-ready round, and the first read of the phone clip

**Date:** 2026-12-16
**One thing:** none — dispatched session, not this round's teach row
**Mode:** DISCOVERY, dispatched. [CUL-3220](https://linear.app/projectnyx/issue/CUL-3220), project *Links: attach what Culprit can't hold*. Outcome: shipped via #1780.

## What was asked

Redraw the Links mock as one build-ready proposal: every state of both doors (choose a video, or paste a link), the PM's real private Drive case first, the five visual choices the team review left open (G8) side by side, the one edit to the History spec's row table for the PM to confirm, then a light design critique on the phone clip frames, which no panel or lens had read.

## What happened

1. **Round 5 drawn** in `docs/culprit-links-mockups.html`, replacing every round 3 and round 4 frame (git keeps them at `f4beefd8c`). `mock-round: build-ready`, every element tagged with its kit part and token (a *Show parts* toggle outlines them), every colour and size a token from `docs/mockups/theme.css` (regenerated; no drift). The named exceptions are the device frames, the system keyboard and the 1px hairline. Twelve sections: the private link end to end, the phone clip, a long record and a meal, the card in every status, the one *Add to which log?* sheet, the visit page and History, food, sign out, 320pt, AX5 and two pets, VoiceOver order, and the state set.
2. **`/design-critique light`** on §02 and §08: five isolated lenses (Designer, Jordan, Dr. Chen, Trust and Safety, the build-ready contract), one verifier, one synthesis, 7 agents. Verdict: ready with conditions. 24 findings survived, none refuted whole. No safety invariant broke: nothing reads a clip, nothing says the vet has it, and the G9 toast holds on a worth-a-call record.
3. **Folded in:** eleven page changes (the honest marker until C1, the two-stage sign-out alert, the failure, missing-file and low-space states, the player caption naming the pet, the shipped Tick, the clip state set at 320pt, AX5 and on a second pet's refused meal, the clip VoiceOver list). Republished to https://claude.ai/artifact/5cd9yVNsy5u4E9JYuX5Dgw (version 7).
4. **Filed:** [CUL-3231](https://linear.app/projectnyx/issue/CUL-3231), a class where a phone clip's only copy can be lost without a word or left behind after removal (`Live harm`, `Gate: privacy`, `Waiting on PM`, blocks PR-13 and the go-live). [CUL-3232](https://linear.app/projectnyx/issue/CUL-3232), *On your other iPhone* cannot be proven without a per-install holder id (blocks PR-14; a heads-up on PR-01 before `apply 132`). Three in *Found along the way*: share a clip from its card (CUL-3233), a Settings list of clips on the phone (CUL-3234), mock theme tokens for icon sizes and the AX5 multiplier (CUL-3235). The build-note rules went as comments on PR-13 and PR-14.

## The PM's picks

Twelve picks, each drawn side by side, briefed on CUL-3220: P1 to P5 and H from the team review, C1 to C6 from this critique. The PM, in session: "Let's go w/ all of your recommendations", and A on C6, the one persona conflict, asked separately. Folded in the same PR: the options not taken left the page (git `d3f28d40f`), the History spec's row table gained the linked-meal rule (v1.18), and the Links spec went to v1.4 (§0.2 rulings, §5 card and player, §5.4 sign-out, §7.1 `holder_id`, §7.2 backup and the held clips, criterion 17). C1 adds a column to PR-01's migration before `apply 132`.

## What it cannot tell

The critique read renders and code, never a phone. The clip door has no real payload yet: PR-13's R-f records a real 60 second 4K clip. The picker's exact look with trimming on is recorded at R-f too.
