# Visit summary round 7 (Save from this visit): the light critique 🧊

**Date:** 2026-12-08 · **Issue:** [CUL-3034](https://linear.app/projectnyx/issue/CUL-3034) · **Target:** `docs/culprit-visit-summary-mockups.html` §G and its round 7 ledger, as first drawn at `ed9dee408` · **Feeds:** PR-14 to PR-16 after the PM reacts

Frozen. The redraw that answers it is the same page's §G at the merge of this PR.

## Verdict

READY WITH CONDITIONS from all four lenses. §G reads as an offer, not a nudge. Nothing is filled from the vet's words, absences and the weight are never proposed, a link never moves a date, and the empty, 320pt and two pet states hold. What it did not yet do was pin the writes underneath.

| Lens | Verdict | Why |
|---|---|---|
| Sr. Product Designer | Ready with conditions | Row states not distinct; a count with nothing left; G4 (then G2) not the shipped form |
| Pet Owner, Jordan | Ready with conditions | The foot line said nothing saves, but the link saves on the tap; loose Motozol doses left out |
| Sr. Data Scientist | Ready with conditions | Four record shapes still turn a misread into a record (below) |
| Mock round contract | Ready with conditions | Tokens and tags hold; three parts claimed as shipped do not exist as drawn |

## What needs the PM (round 7 ledger)

- **S1 · placement.** A section after *What was decided* (team recommendation) or an action under each line. The option box now names both sides' costs.
- **S2 · what adding a course to a visit claims.** The vet report already prints "Started: <drug>" under a linked visit, so spec §6's "never implies the vet started it" cannot hold as worded. Recommended: it means "came from this visit", in the shipped verb and claim line, after a `vet-report-cold-read`.
- **S3 · doses already logged with no course.** Recommended: bind the name to the medicine list, never move doses by itself, disclose the count and first date, let the owner move them inside the course's dates. Conflict noted: the contract lens wanted binding for deduplication, the Data lens warned binding alone pulls November doses into a September course; the recommendation takes both.
- **S4 · the no-dose gate.** Filed as [CUL-3054](https://linear.app/projectnyx/issue/CUL-3054) (QUIET, clinical). Recommended: such a course never quiets a finding but still withholds zero counts and masks.

## Rules the build carries without a ruling

Posted on [CUL-3035](https://linear.app/projectnyx/issue/CUL-3035), [CUL-3036](https://linear.app/projectnyx/issue/CUL-3036) and [CUL-3037](https://linear.app/projectnyx/issue/CUL-3037), and at the foot of §G: every visit link through `visitClaim`; the origin marker's values, CHECK and clearing; one matcher drawing only from vet-decided lines that name the drug; nothing filled but the name, and no unanswered length saved as ongoing; one state table for ProposalRow.

## Filed

- [CUL-3053](https://linear.app/projectnyx/issue/CUL-3053): live. A new course or trial started from an old visit is linked without the claim check, and the report prints it under that visit.
- [CUL-3054](https://linear.app/projectnyx/issue/CUL-3054): S4 above.

## Redrawn in §G

The foot line; one badge value per state; no heading count, "From this visit" when done; G2 split (prednisolone is not proposed on Sep 16 because "steroid" names no drug, and a course on record is drawn on an example); the form as a diff on the shipped one; the plan frame marked illustrative; out of date dims only actions; reading, adding and refused states; the Motozol line in the shipped `claimLine` words and neutral ink; the call row's verb left to [CUL-2731](https://linear.app/projectnyx/issue/CUL-2731).

## What held

No nudge (no tally chip, no card mention, no add all). The section never outranks *When to call*. Frequency stays empty despite "Once a day" (correct: Nov 10 doses were twice a day). "Lungs sound good", the weight and the opinion only open the notes. "Don't need to come back in" proposes no recheck. A link reads "as before". A course on another visit is refused and named. Show only controls open unseeded. Juno active, the form stays Nyx's. Nothing truncates at 320pt. Every `var()` and `data-kit` token resolves.

## Refuted or artifact

The display face falling back to Georgia (the page loads no font); ℞ escaping its tile at AX5 (the inherited line height; the rule is kept); show only rows in save ink (the shipped controls write only on commit); "G4 is false on the real record" (its values are marked Example); one wrong frame citation.

## Method

Light depth: four lenses (Designer, Jordan, Data, contract), one verifier, one synthesis; six agents, about 13 minutes. Renders by `scripts/design-critique/render.mjs` (165 entries, 0 page errors, no sideways scroll at 390) plus bespoke §G shots, because the generic run stops at 80 frames. One pass; the redraw was not re-critiqued.
