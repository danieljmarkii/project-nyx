# Loose ends PR-52: a bowl food "also off the list" counts toward its row's completeness

**Date:** 2026-12-11
**One thing:** T6 L1 — The report: a "complete" mark has to be judged over everything it speaks for · check: pending

Shipped via #PRNUM ([CUL-3120](https://linear.app/projectnyx/issue/CUL-3120)). Dispatched BUILD row, plan-gated; the PM typed the go in session.

## What shipped

A mixed bowl in a diet trial can hold two off-diet foods that fail for different reasons: read chicken (a protein the trial diet lacks) and a food with no protein on file (not on the allowed list). Appendix C names the second one in its label as "also off the list", but `bowlConfounder` built the row's `proteinSet.complete` and `proteinGaps` from the first food alone. The row read complete, its Protein cell printed a bare "Chicken*", and neither appendix C's floor sentence nor page 1's floor clause fired.

The fix judges completeness and gaps over every off-diet food in the bowl, the same set `labelComplete` already used. The floor counts and the Protein cell already read the gaps, so they follow with no render change. The row's protein list and the antigen tally stay on the named food: whether an also-off-list food's proteins belong in an off-diet tally is a separate question, and those proteins are within the trial diet by construction.

## Teach

### One thing — The report: a "complete" mark has to be judged over everything it speaks for (T6, L1)
The vet report reads many rows and boils each one down to a few marks a vet can trust at a glance. One of those marks is "this row's protein list is complete." It was being worked out from only the food the row leads with, while the row itself named a second food. So the mark was true of half the bowl and read as true of all of it, and every sentence downstream that asks "is anything unknown here?" got the wrong answer.

**Like:** a pre-flight checklist signed off after checking only the left engine. Every step was done properly; the signature still claims more than was checked.

**In today's work:** `supabase/functions/generate-report/report.ts`, in `bowlConfounder`
```
complete: !incomplete && gapViews.every((v) => v.complete),
```
`gapViews` holds one entry per off-diet food in the bowl, the named one and the "also off the list" one. Before, this line read `views`, which held only the named food.

**Why it matters to you as PM:** when a summary mark like "complete" or "all clear" is wrong, the sentences that read it go quiet without anyone touching them; the question worth asking of any such mark is "complete over which items?"

**Check:** if a bowl held read chicken and a soy food whose label was never photographed, would appendix C now print its "a floor, not a total" sentence, and why?
