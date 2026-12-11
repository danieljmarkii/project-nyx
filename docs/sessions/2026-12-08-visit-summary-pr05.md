# Visit summary PR-05 — the build ready mock round

**Date:** 2026-12-08
**Issue:** [CUL-3025](https://linear.app/projectnyx/issue/CUL-3025) · dispatched, DISCOVERY · shipped via #1678

## What shipped

Round 6 of `docs/culprit-visit-summary-mockups.html`, republished over round 5 at https://claude.ai/artifact/BNFhhLWe6jdWgXXsnTUEPs. It is the build ready round PR-06 is cut from: the `build-ready` meta, `data-kit` on every phone element, only theme tokens inside a phone, and the full state set (empty twice, loading twice, failed, offline, AI off, the cap, not entitled, notes left out, 320pt, largest text, two pets, VoiceOver order, the PM's Sep 16 and Nov 14 payload). It adds the two things the issue named: the not entitled state and every PDF limit line.

## What was decided

- **Lines are verbatim.** Spec I1 allows no model prose, so round 5's paraphrased lines became a verbatim label plus the owner's words in quotes, and the headline became the fixed "Your notes say when to call." The ledger says so.
- **Team call:** round 5's click-through does not carry into a build ready round; it stays in git at `45f140328`.
- **Not entitled draws no upgrade line.** What it offers is a pricing ruling; the frame names it as one.
- O1 (the PDF route) stays open, drawn as a labelled box beside the sheet.

## Verification

`/design-critique` light, the contract lens, two passes (the cap). Pass 1 at `66154a4`: READY_WITH_CONDITIONS. Its five redraws were folded in at `394439c`: one card shape, a tick always means sent, shipped button and label tokens, four kit extensions listed, AX5 on the card. Pass 2 at `394439c`: READY_WITH_CONDITIONS with no redraw. Tags, tokens, the theme and the state set all hold. Eleven build rules for PR-06 are on CUL-3025. Three choices are left for the PM's reaction: the over-limit tick, the AI footer on the visit page, and the card's night ground.

## Along the way

- The live artifact was refused on first publish because this session had not read it; the live version was round 5 verbatim, so nothing was merged in.
- `docs/nyx-visit-summary-requirements.md`'s header still names round 5 as the mock. A spec edit, so it is a parked finding on the issue, not fixed here.

**One thing:** none — dispatched session, not this round's teach row
