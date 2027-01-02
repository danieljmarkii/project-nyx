# 2027-01-02 · A safety step taken out again is found when the line beside it grew (Workflow v3, CUL-3722)

**Date:** 2027-01-02
**One thing:** D4 L1 — Guards: a test is trusted once it has gone red on the fault it is there for · check: pending

**Outcome:** shipped via #2006 ([CUL-3722](https://linear.app/projectnyx/issue/CUL-3722)). When a failed fix is read again, the merge check looks for a safety step that was quietly taken out. It missed one when the line beside it gained a word in the same change. It now finds it.

## What was wrong

The check counts words. If the lines beside a missing step held more words than before, it took the new words to be the step said another way. One new word was enough, whatever the size of the step. So a six word check could go, `give(dose)` could become `await give(dose)`, and nothing was reported.

## What it does now

The new words have to come to something next to the step's own size. Under half of it, the step is gone. At exactly half, it is gone if all of it went.

The issue asked for "under half". That alone still missed a step of two words, such as `guard(a)`, beside one new word. Hence the second part.

## What it costs

Measured on 229 real runs of four versions of one file (245 were picked; the other 16 did not finish in the time given):

| Rule | Held |
|---|---|
| `main` | 18 |
| Under half | 18 |
| Half or under, whatever went | 21 |
| As shipped | 18 |

The 3 in the third row were lines changed by half, with nothing gone, which is why exactly half counts only when the whole step went. The issue's own figure, 27 of 245, came from another sample, so the two do not compare.

That sample was too small to see the cost. The reviewer took 747 runs and found 9 held that `main` lets by, about 1 in 80. Of the seven it read, five were a check moved into a helper, which a count of words cannot tell from a check taken out. Each costs the PM one typed word, and only on a second or third round.

## What review changed

The reader ran `main` and the new check side by side on 5,686 made up cases. Nothing `main` holds got past the new one, and 1,616 more were held. It found that the test pinned "one word more" and not "half", so a case of two words was added. It also named two misses the header did not list, both on `main` as well: under half of one check dropped, and one of two like checks dropped as the other's own word changed.

## Teach

### One thing: a test is trusted once it has gone red (D4, L1)

A test that passes tells you little by itself. It may pass because the code is right, or because the test never looks at the thing it is named for. So after writing one, we break the code on purpose and check that the test fails. Then we put the code back.

**Like:** pressing the button on a smoke alarm. Silence in a house with no fire proves nothing. The button shows that it can make a noise.

**In today's work:** `scripts/steward/selfMerge-mutants.ts`, one line of the list of deliberate breaks
`from: 'gain * 2 < all ||', to: 'gain <= 0 ||'`
This swaps today's rule for the old one. The new test has to fail when it runs, and it does.

**Why it matters to you as PM:** "all tests pass" is worth as much as the faults those tests have been seen to catch.

**Check:** a session fixes a bug, adds a test for it and says everything is green. What one thing would you ask it to show you before you trust that test?
