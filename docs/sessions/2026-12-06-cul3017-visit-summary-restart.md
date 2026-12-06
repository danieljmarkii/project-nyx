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

## Round 5, the rulings, and the project

The PM ruled on the nine questions and asked for one new thing: a way to take in new information when a file is added later, the visit is edited, or the owner asks.

- **Ruled:** kept on the visit; available to Ask (recall) and to the Signal (only through facts the owner confirms); the vet's recorded opinion appears on the summary; free now and built so it can be gated; PDFs are in scope; share and papers filed with no visit are P2 tasks ([CUL-3020](https://linear.app/projectnyx/issue/CUL-3020), [CUL-3021](https://linear.app/projectnyx/issue/CUL-3021)).
- **Mock round 5** draws updating: the visit says what changed, keeps the earlier summary readable, and offers "Update the summary". A PDF is drawn as a source.
- **PDF research** landed as `docs/research/2026-12-visit-summary-pdf-support.md` ([CUL-3022](https://linear.app/projectnyx/issue/CUL-3022)). It recommends sending pictures of the pages, because the API's own source quotes come from a PDF's hidden text layer. That call is still the PM's.
- **The spec**, `docs/nyx-visit-summary-requirements.md` v1.0, in three phases. Two isolated reviews failed its first draft (privacy on four points, clinical on fourteen, all erring quiet); every finding is folded in and §15 records it. Two of them narrow a ruling and are flagged to the PM: the opinion sits in the full summary and never on the visit card, and Ask never receives opinion lines.
- **The Linear project**, *Visit summary: what the vet said*: four milestones, 17 rows, a run order page in the format `/dispatch` reads, build notes per row.

## How it was checked

Every path was driven in a headless browser at 1200 px and 390 px: both visits, both switches, all seven conditions, and a run with the file unticked. No console errors and no sideways scroll on the phone width. Two faults were caught and fixed from the screenshots: button labels painted in the button's own colour, and the summary's night header squashed by the scroll container.

## Found along the way

- **The repo is public and the incoming files named Nyx's two vets and the clinic.** They now show initials and "the clinic". The same names are already on main in other files; that is [CUL-2309](https://linear.app/projectnyx/issue/CUL-2309), which waits on the PM, and this session added the file list to it without touching those files.

## Open

- One PM call before PR-08a: how a PDF reaches the AI (spec §12).
- The proposed edits to the vet visits, Vet Files and Ask specs (spec §13) wait for the PM.
- The document test needs the PM's documents (PR-09).
- A `CLAUDE.md` Read These row for the new spec, paid for by a deletion.
- PR #1537 is superseded by this PR and can be closed by the PM.
