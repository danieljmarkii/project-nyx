# Weight from the plus button, round 1

**Date:** 2026-12-23

**Outcome:** round 1 of the mock is committed (`docs/culprit-weight-mockups.html`) and in a private artifact: https://claude.ai/artifact/KHz6t2yMLo5DtwF2mcRm8s. Four picks wait on the PM, on [CUL-3348](https://linear.app/projectnyx/issue/CUL-3348). No app code. The requirements, the change to Record's spec and the build issues follow the picks.

## What the round asks

| Decision | Our pick |
|---|---|
| Where Weight sits in the menu | Its own row under More events |
| What opens | A short sheet, empty field, last weight as the hint |
| Weight in Record's icon row | Always there, even before the first weigh in |
| The profile without the card | Nothing in its place, on the day Record opens for the account |

The page's phone works from the plus to the new dot on Record, with Undo, the date wheel, a second pet and the full screen version.

## Worth knowing next time

- **The menu's cap is code, not space.** `planFan` with a fifth door keeps three foods on a 393 by 852 phone for one pet and for two. `MAX_SLOTS = 8` in `components/log/FAB.tsx` counts animation values and must rise to 9. An iPhone SE with two pets drops from three foods to two. At the largest text the menu already scrolls and opens at the bottom, so Weight starts one short scroll up.
- **A visit has no clock time unless it was booked.** `vet_visits.visited_at` is a date and `vet_appointments.scheduled_at` is a timestamp, so the one tap "At the vet" time needs a booking.
- **The Record artifact's weigh in times are stand ins.** Its other times match the live record. The weight artifact carries the real ones; the committed copy has placeholders, like Record's. Never publish the committed copy over the artifact.
- **The page is Record's mock with a new last block of styles and script.** A frame's save must never write to the working phone's record: it did once, and the flow test caught it as a fourth weigh in on open.

## DoD

- Driven in Chromium: Home to menu to sheet to Record, Undo, the vet evening, a weight dated back to August, pet switch, full screen, one pet, from the profile card, from More events. No page errors. No sideways overflow at 400 and 700. Not checked on a phone or in Safari.
- tests: N/A, a mock page and a session record. `guards/mockupThemeCss.test.ts` and `guards/ownerFacingCopy.test.ts` pass.
- Designer ✓ (principles 1, 2, 5, 8, 9) · Data Scientist ✓ (weights and times read from the live record) · Dr. Chen lens ✓ (no weight is called stable or good, a setup weight never joins the line, the warning is untouched) · Trust & Safety ✓ (clock times and note text withheld from the public copy).
