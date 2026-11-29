# 2026-11-29 · Correct the visit: round 2, the spec amendment and the 13-row run order

**Date:** 2026-11-29
**One thing:** none — dispatched session, not this round's teach row

**Issues:** [CUL-2820](https://linear.app/projectnyx/issue/CUL-2820) (PR-01, DISCOVERY) · **Branch:** `claude/kind-noether-ftagh0` · **PR:** shipped via #1568 · **Mock:** https://claude.ai/artifact/ESc1eGWnPDFBd3EdESjTkz (round 2, build ready)

## What happened

**The go.** The PM had ruled D1 to D6 as recommended earlier the same day (in the PR-33 pilot session). Here the PM typed "Go 13": thirteen rows, with a schema row so a visit logged without a booking can hold questions.

**Round 2.** The round 1 page was replaced by one build ready proposal: the three faces of the one page, every correction sheet, bookings, the delete, the full state set, a clickable 390pt prototype and the 13-row cut. Round 1 stays in git (`0dc77e05`).

**The spec.** `docs/nyx-vet-visits-requirements.md` v1.7: §0.4 records the rulings, §4.5 the one page with numbered ACs CV-02 to CV-13, §8.1 the run order. §4.4 R3 and R4, §5.1 and AC 15 carry ⚠ markers. Tier 2: the PM approves before merge.

**The run order.** The Linear project page was rewritten to the 13 rows, each with Done when and Verify with. Four rows were filed (CUL-2931 schema, CUL-2928 vet area, CUL-2929 Today face, CUL-2930 Booked face); the eight existing issues were renumbered and their blocking relations reset.

**The critique.** A light `/design-critique` (4 lenses, verifier, synthesis) returned ready with conditions from every lens. Its weight fell on the spec, not the drawing: a delete that a second phone could undo, a care answer that would keep Home quiet after its visit was deleted, a confirm line false on the PM's own record, an answer key the shipped parser strips, a flag that no longer exists. The lead spot-checked each in code; none is live today. The corrections went into §4.5 and the round as team calls. Three questions went to the PM as O1 to O3, ruled in session as recommended. Record: `docs/correct-the-visit-critique-2026-11.md`.

## Open

- **The PM ratifies round 2 and approves spec v1.7**, then the PR merges by the PM's hand.
- **O1 to O3, ruled in session** (PM: "Go with your recommendations on O1 to O3"): D3 widens to a running window bounded at the next visit, and *Take off* always offers *Undo*; in-room photos go with a deleted visit, named in the confirm; a deleted booked visit's notes go back to its booking. Spec §0.4 and §4.5 and the round carry them.

## Not verified

The prototype is a stand-in: the clock buttons replace the date, and nothing is saved. Whether the Sep 16 visit holds in-room photos (O2) was not read from the record.
