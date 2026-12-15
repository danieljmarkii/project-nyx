# Loose ends PR-63: the repeat-dose check covers a typed-in course

**Date:** 2026-12-15
**Mode:** DISCOVERY, then BUILD on the PM's go, dispatched by /sweep. [CUL-572](https://linear.app/projectnyx/issue/CUL-572), project *Loose ends*. Shipped via #1768.

## What was asked

Shape [CUL-572](https://linear.app/projectnyx/issue/CUL-572): the repeat-dose note can't fire for a course whose name was typed, because the check groups doses only by library medicine. The row was held on Gate 8 of [CUL-1902](https://linear.app/projectnyx/issue/CUL-1902) (may a repeat card show before a dose is written), still unruled.

## The finding that reshaped the row

Gate 8 governs a new before-write card. The shipped after-write note and the detail screen's recheck do not depend on it, so the coverage fix could ship without pre-empting the ruling. Posted as two decision briefs on the issue.

## Rulings (PM, typed in session)

- Brief 1 **A**: build the after-write fix now, ahead of Gate 8.
- Brief 2 **A**: a refused (None of it) dose does not count as one that may have gone in.

## What was built

- `getDoubleDoseFlag` reads the focal dose's own item and course off its row, so every door groups alike.
- `doseGroup`: the focal item and course, plus every course and library entry whose drug name matches by case and spacing only (`drugNameKey`, Class A, with a convergence property test).
- `doseMayHaveGoneIn`: Given, Some of it and unanswered count on both sides; Not given and None of it never do. A guard test fails if it narrows back to Given.
- The window is the widest that any candidate gives, and always includes B-135's own value, so it is never narrower than before.
- The completion card shows the note beside its in-doubt question.

## Adversarial passes (two, the cap)

- Pass 1 broke the window: taking it from the focal course alone let a dense course shrink it below the old check's (QUIET). Fixed; the card's hiding of a computed conflict was also turned off.
- Pass 2 broke it again: a dense course reached only by name kept the default out. Fixed by always including the old check's own window, which makes "never quieter than main" hold by construction. Every counterexample from both passes is a test.
- Residuals, all LOUD: two separate products typed with one name pair as a repeat; an in-doubt card now carries two lines. Filed as [CUL-3204](https://linear.app/projectnyx/issue/CUL-3204), backlog.

## Open for the PM

Gate 8 stays open. Nothing else from this row.
