# Loose ends PR-63: shaping the repeat-dose check for typed-in medicines

**Date:** 2026-12-15
**Mode:** DISCOVERY, dispatched by /sweep. [CUL-572](https://linear.app/projectnyx/issue/CUL-572), project *Loose ends*. Shipped via the session's PR.

## What was asked

Shape [CUL-572](https://linear.app/projectnyx/issue/CUL-572): the repeat-dose note can't fire for a course whose name was typed, because the check groups doses only by library medicine. The row was held on Gate 8 of [CUL-1902](https://linear.app/projectnyx/issue/CUL-1902) (may a repeat card show before a dose is written), still unruled.

## What the code says

- `getDoubleDoseFlag` (`lib/db.ts`) returns no conflict when `medication_item_id` is null: every dose of a typed-in course.
- Every dose row stores its course (`medication_id`, B-154), and the local `medications` row holds the typed `drug_name` and `doses_per_day`. The grouping key and a better window already sit on the device.
- The check can read the focal dose's own row by `eventId`, which fixes every door at once and touches no screen file.
- Seven doors write or re-rate a dose. The picker card, the Pet tab card, the card's chips and the dose detail screen can show the note; medication-capture's first dose, the retroactive combo confirm and edit-event cannot, and surface only on the detail screen. A note at those three would be a new surface, Gate 8's territory.
- The detector counts only Given on both sides, so an unanswered (NULL) or Some of it dose never pairs.

## The finding that reshapes the row

Gate 8 governs a new before-write card. The shipped after-write note and the detail screen's recheck do not depend on it. So the coverage fix (group by course, match typed names by case and spacing only, count NULL and Some of it) can ship now without pre-empting the ruling.

## Posted

The decision brief on [CUL-572](https://linear.app/projectnyx/issue/CUL-572): brief 1 (build the after-write fix ahead of Gate 8, recommended), brief 2 (whether a refused dose counts; recommended no). Forecast one row, size S to M. No mock: no visual change.

## Open for the PM

`go A` (with brief 2's answer) to build in this session, or B to wait for Gate 8.
