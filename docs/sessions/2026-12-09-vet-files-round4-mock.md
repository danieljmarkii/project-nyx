# Vet Files mock round 4: reaching every PDF in an entry

**Date:** 2026-12-09
**One thing:** none — dispatched session, not this round's teach row

Shipped via #1705. A DISCOVERY row: an ad hoc mock round for CUL-3075, which a /dispatch of the Visit summary project launched. No app code.

## What it answered

When one Vet Files entry holds two PDFs, the document screen shows only the first. The hero's page dots don't respond to touch, and a PDF never reaches the photo viewer that moves them. A summary line from PDF 2 opens it (CUL-3072). An owner coming in from Vet Files, or from the "Check … for when to call" line, has no way to reach PDF 2.

Round 4 of `docs/culprit-vet-files-mockups.html`, republished to the same artifact URL (https://claude.ai/artifact/2ekMFKViPPeJGqbxLL6ucQ), draws on a 390pt phone:

- **R4a:** the entry as shipped, then the ways in, side by side.
  - **A:** the hero pages between files.
  - **B:** a "Files in this entry" list. The team recommendation.
  - **C1:** a check line per PDF in the summary.
  - **C2:** the one check line counts the PDFs. The team recommendation for the clinical half.
- **R4b:** B in the states it must survive.
  - A one-PDF entry, unchanged.
  - A photo then a PDF, both as it opens and with the PDF on screen.
  - A photo then two PDFs.
  - A summary line from PDF 2 landing on PDF 2.
- **R4c:** the Send label, drawn three ways for a live persona conflict.

Round 3 moved under the "shipped · reference" divider.

## The critique (stands in for a separate critique doc)

`/design-critique light` ran four isolated lenses (Designer, Mobile IA, Jordan, Engineering with QA), one verifier and a synthesis: 6 agents, about 11 minutes. The renders came from `scripts/design-critique/render.mjs` (0 page errors, no sideways scroll at 390px), plus three bespoke shots of the wide rows.

The verdict was READY_WITH_CONDITIONS: 34 findings, 30 confirmed, 4 plausible, 0 refuted. All four lenses held B.

The first draw got shipped behaviour wrong in three places, and the second draw fixes each:

- **Summary copy.** The frames claimed the owner sees "PDF 2" on both screens. A paged PDF line actually reads "From page 2. Read from a picture of the page, …" (`draw.ts`, `drawn()`), so only the muted page notes carry the label. Frame 8 and C now show shipped copy, and the ledger states the limit.
- **Page counts.** The rows showed per-PDF page counts the app cannot know. The rows now show the filename only, middle-truncated.
- **Counting.** The frames counted three ways. The rule now: numbers count PDFs only, matching `pdfLabels`; photos are one row per run of photo pages; the file on screen is marked once, by the row's bar.
- **Missing states.** The second draw adds the photo-on-screen mixed state and a photo plus two PDFs.
- **C recast.** The loud check line opens PDF 1 only. That is a clinical routing gap in its own right, filed as CUL-3081 (`Live harm`, `Gate: clinical`, `Waiting on PM`). C1 (a line per PDF) is its louder stopgap.

**The persona conflict, left to the PM.** Should Send keep a count ("Send PDF 2 of 2", Jordan) or name the row ("Send PDF 2", Designer and Engineering)? It is drawn in R4c and posted on CUL-3075 in the Conflict Protocol shape.

**A shipped defect, found along the way.** In a photo-first entry, a PDF goes through the JPEG compression on Send, and the photo viewer is handed PDF pages. Both are posted as instances on CUL-3076 (running in parallel), with the sequencing: the screen row waits for CUL-3076's per-file filename and mime.

**Parked**, in a comment on CUL-3075:

- the library row's "2 pages" for two PDFs;
- "PDF n" drift after a regroup;
- a slimmer hero when the list renders;
- page counts as a future schema row.

## Residual

The build is a later row and waits on the PM's three rulings: the way in, C1 or C2, and the Send label. The screen row's requirements (the critique's team rules) are written on CUL-3075.
