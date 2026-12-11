# Loose ends PR-49: Home's trial card reads how a dose was given

**Date:** 2026-12-11
**One thing:** D3 L1 — Reading a test: an assertion that cannot fail proves nothing · check: pending

Shipped via #1733 ([CUL-2921](https://linear.app/projectnyx/issue/CUL-2921)). Dispatched BUILD row, plan-gated; the PM typed the go in session.

## What shipped

The Home trial card's loader (`lib/dietTrialFacts.ts`) never selected `medication_administrations.how_given`, so the one off-diet predicate, `doseRouteOf`, saw no vehicle on an unpaired dose. The vet report passes the field, so a pill logged "in a pill pocket", "in a treat" or "in food" with no meal linked counted on the report and read clean on Home. The fix selects and maps the column; no rule changed. Spec §5.3 rung 4 now names the unpaired vehicle dose.

## The falsification pass

An isolated adversarial pass tried every `how_given` value paired and unpaired, a pairing to a removed meal, and every adherence value: Home matches the report row for row. It also found that the shared predicate itself stays quiet in three places that predate this row: an unlinked "Other" or blank dose ([CUL-2899](https://linear.app/projectnyx/issue/CUL-2899)), a pill pocket or treat linked to a trial-diet meal ([CUL-3117](https://linear.app/projectnyx/issue/CUL-3117)), and phones that synced doses before the column existed ([CUL-3118](https://linear.app/projectnyx/issue/CUL-3118)). Card and report now agree on all three, and agree quietly; the fixes are clinical rulings on the predicate, outside this row.

It caught two weaknesses in this row's own tests, both fixed before merge: the all-clear assertion could not fail, and the first test pinned a linked pill pocket as correctly clean. The parity test still hand-copies the report's dose mapping (parked on CUL-2921).

## Teach

### One thing — Reading a test: what it proves and what it cannot (D3, L1)
A test sets up a situation, runs the code, and checks one answer. It proves something only if the answer could have come out differently. This session's first draft checked that the trial card withholds its "all matched" sentence when a pill-pocket dose is on record. But the fake trial food had no protein recorded, and an unknown protein already withholds that sentence on its own. So the check passed whether the dose counted or not: green over nothing.

**Like:** testing a smoke alarm in a room that is already full of steam. It beeps, but you learned nothing about whether it notices smoke.

**In today's work:** `lib/dietTrialFacts.test.ts`, the CUL-2921 block
```
db.prepare('UPDATE food_items_cache SET primary_protein = ? WHERE id = ?').run('duck', 'f-kib');
```
Gives the trial food a known protein, clearing the steam. Then the test runs twice: with a pill-pocket dose the sentence is withheld, and with only a pill given directly it is allowed. The second run is the control. It is what shows the first run's answer came from the dose.

**Why it matters to you as PM:** a green test suite is a claim about the product only as far as each test could have gone red; "tests pass" on a clinical surface is worth asking "would they have failed if the bug were back?"

**Check:** if someone later breaks the code so a pill-pocket dose stops counting, which of the two runs goes red, and why does the other stay green?
