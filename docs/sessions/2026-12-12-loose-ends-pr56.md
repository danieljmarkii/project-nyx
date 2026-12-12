# Loose ends PR-56: a bowl missing a food is an unknown exposure

**Date:** 2026-12-12
**One thing:** T6 L1 — The report: "unknown" is its own answer, listed where the vet looks and counted in neither total · check: pending

Shipped via #1745. A dispatched shaping row on [CUL-3119](https://linear.app/projectnyx/issue/CUL-3119): a DISCOVERY brief, then a BUILD on the PM's go.

## What the brief found

A mixed bowl logged with one of its foods missing reached the vet report's off-diet surfaces only when a food we could see in it was off the list. A bowl showing only the trial diet was set aside as "unclassifiable", and the only two sentences that mentioned it said it "named no food", which was false: it named the trial diet. Off a trial, an incomplete meal bowl never reached appendix C at all, and the PR-50 headline clause fired only beside a named protein.

## The ruling

Three options went to the PM:
- **A:** count the bowl off-diet by presence.
- **B:** list it as an unknown exposure and leave every count unchanged.
- **C:** fix the wording only.

The PM typed "Go" on a brief recommending B (Dr. Chen's call). B is loud on every exposure surface without asserting a break the record does not show.

## What shipped

- The report adapter lists the bowls the one predicate left unclassifiable for being incomplete. No second test.
- Appendix C has an "Unknown exposure" line, and its caption no longer says "No exposure is listed here" beside it.
- Page 1 names the bowl in four places:
  - the headline (trial and no trial)
  - the scan tile
  - the in-span floor sentence
  - the bottom line
- The trial's unclassifiable count is split so a bowl is never "no food".
- The missing-food clause no longer waits on a named protein.

## Falsification

- **Mutation:** eight mutants, all killed. The eighth survived until a no‑trial fixture (an incomplete bowl the heuristic already lists through a visible treat) proved it is never listed twice.
- **Cold read:** NOT READY on the first render, for three reasons:
  - the appendix C caption contradicted the new line
  - the tile said "Not established"
  - the bottom line's date read as the date the record went missing

  All three were fixed in this PR. Its other blocker, appendix B and E printing the bowl as "~100%" trial diet with a soy‑only protein cell, is older than this diff and was filed as a finding.

## Teach

### One thing — An unknown is its own answer (T6, L1)
A report that only knows "off the diet" and "on the diet" has to squeeze a bowl it cannot read into one of them. Calling it off‑diet accuses the owner of a break nobody saw. Calling it clean reassures the vet about food nobody recorded. Today's fix gives the report a third answer, "unknown". It is printed wherever the vet reads exposures and added to neither count.

**Like:** a customs form with "nothing to declare", "declared" and a third box, "bag not opened". The officer needs to see that box ticked. They do not want it filed as contraband, or as cleared.

**In today's work:** `supabase/functions/generate-report/render.ts:3727`
`return { nameless: Math.max(0, t.exposures.unclassifiable - bowls.length), bowls }`
The report already kept one pile of feedings it could not check. This line splits that pile into "named no food at all" and "a bowl missing a food", so each gets its own true sentence and the two always add back up to the pile.

**Why it matters to you as PM:** when a brief offers "count it" against "list it", the real question is whether the record shows the thing or only fails to rule it out, and the answer decides which totals move.

**Check:** Say a later change counted these bowls as off‑diet after all (option A). What would the trial's bottom line start printing that the record cannot back up?
