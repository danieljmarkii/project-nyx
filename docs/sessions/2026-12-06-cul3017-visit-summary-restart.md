# Visit summary restart: the discovery lands, and the mock becomes a phone you can use

**Date:** 2026-12-06
**One thing:** none yet — the session is open for the PM's reactions; its closing wrap teaches one

Shipped via the PR this record rides in. The issue is [CUL-3017](https://linear.app/projectnyx/issue/CUL-3017); the open rulings stay on [CUL-2782](https://linear.app/projectnyx/issue/CUL-2782). The page: https://claude.ai/artifact/BNFhhLWe6jdWgXXsnTUEPs

## The ask

The PM remembered an idea to summarize attachments and asked whether it had been real. It had: the visit summary discovery of 2026-11-14 ([CUL-2753](https://linear.app/projectnyx/issue/CUL-2753)), which reads one visit's notes, questions and filed documents on a tap. The PM then asked to restart it with a summary, a clickable mock and the open questions with recommendations.

## Why it had stopped

No ruling stopped it. The spec session waited on five PM calls, one of them a persona conflict with no recommendation. The team's own recommendation was to build after the 1.2.0 cut. And PR #1537 conflicted with main in the research index a day after it opened, after its session had ended, so no session could merge it. From Nov 18 to Dec 6 no session touched it.

## What shipped

- **The discovery, on main at last.** `claude/gifted-curie-2k7r5a` merged into this branch: the synthesis, six briefs, the mock source and the Nov 14 session record. The one conflict, `docs/research/README.md`, kept both sides' rows.
- **Mock round 3**, `docs/culprit-visit-summary-mockups.html` (exploratory), republished to the same artifact. One working phone on Nyx's two real visits: the visit page, the tick sheet, the reading screen, the summary, and the owner's note with the source sentence lit. Unticking a thing changes the summary. D6 and D8 are switches beside the phone. Seven conditions are reachable: works, first time ever, fails, offline, AI reads off, the daily limit, notes edited since.
- **The synthesis gained §12**: the round 3 ledger and four questions the click-through raised.

## Round 4, the same day

The PM reacted to round 3: lean into the tap that opens the source sentence; keep *Not written down*; show the summary on the visit page; and make visit data available across the app, in the Signal and in Ask. Round 4 draws all four. The last one reopens the 2026-11-29 ruling that the first build is the summary alone, so the page puts three routes side by side (Ask recalls a visit, the Signal quotes it, the Signal counts what the owner saves) and asks nine numbered questions.

## How it was checked

Every path was driven in a headless browser at 1200 px and 390 px: both visits, both switches, all seven conditions, and a run with the file unticked. No console errors and no sideways scroll on the phone width. Two faults were caught and fixed from the screenshots: button labels painted in the button's own colour, and the summary's night header squashed by the scroll container.

## Found along the way

- **The repo is public and the incoming files named Nyx's two vets and the clinic.** They now show initials and "the clinic". The same names are already on main in other files; that is [CUL-2309](https://linear.app/projectnyx/issue/CUL-2309), which waits on the PM, and this session added the file list to it without touching those files.

## Open

- The five calls on [CUL-2782](https://linear.app/projectnyx/issue/CUL-2782): D1, D4, D5, D6, D8.
- Four new questions in synthesis §12: Share, files under no visit, PDFs, the document test.
- The document test still needs the Sep 16 invoice photo and the Jul 30 prescription PDF dropped into a session.
- PR #1537 is superseded by this PR and can be closed by the PM.
