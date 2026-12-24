# Weight from the plus button, round 1

**Date:** 2026-12-23

**Outcome:** the PM ruled all four picks A, and the work is a Linear project ready to dispatch: [Weight: log it from the plus, see it on Record](https://linear.app/projectnyx/project/weight-log-it-from-the-plus-see-it-on-record-c6a52f682c04). Mock, requirements and Record's spec change shipped via #1849. No app code. Finishes [CUL-3348](https://linear.app/projectnyx/issue/CUL-3348).

## What the PM ruled (2026-12-23)

| Decision | Ruling | The PM's words |
|---|---|---|
| Where Weight sits in the menu | Its own row under More events | "Love it. Let's leave it where you initially put it" |
| What opens | A short sheet, empty field, last weight as the hint | "Love the short sheet approach" |
| Weight in Record's icon row | Always there | "I think we always show it" |
| The profile without the card | Nothing in its place, on the day Record opens for the account | "let's go w/ your recommendation" |

## What exists now

- `docs/culprit-weight-mockups.html`, round 1. The artifact: https://claude.ai/artifact/KHz6t2yMLo5DtwF2mcRm8s.
- `docs/nyx-weight-log-requirements.md` v1.0: the rulings, eleven team calls, the menu, the sheet, the profile, sixteen criteria.
- `docs/nyx-record-requirements.md` v1.1: Weight always has an icon, values beside their dots, the three quiet states, the difference on each row, and the profile card going with the old screens.
- Four build issues across two projects. **Weight** is two rows that wait on nothing outside it: PR-01 [CUL-3351](https://linear.app/projectnyx/issue/CUL-3351) (the menu row, the empty field), then PR-02 [CUL-3352](https://linear.app/projectnyx/issue/CUL-3352) (the sheet). **Record** gained two, 20 rows to 22: PR-04c [CUL-3353](https://linear.app/projectnyx/issue/CUL-3353) (the Weight view) and PR-12b [CUL-3354](https://linear.app/projectnyx/issue/CUL-3354) (the card goes), and it can't open for everyone until PR-12b lands.
- All four sat in Weight at first, so each project waited on the other. The PM asked whether that was so, and deferred to moving the two that change Record's own page.
- The dispatcher's planner reads both pages: Weight's PR-01 is offered first with nothing open, and the two new Record rows hold for the right ones.

## Worth knowing next time

- **A row belongs to the project whose screen it changes.** Filing it with the idea that prompted it made two projects wait on each other.
- **The menu's cap is code, not space.** `planFan` with a fifth door keeps three foods on a 393 by 852 phone for one pet and for two. `MAX_SLOTS = 8` in `components/log/FAB.tsx` counts animation values and must rise to 9. An iPhone SE with two pets drops from three foods to two. At the largest text the menu already scrolls and opens at the bottom, so Weight starts one short scroll up.
- **A visit has no clock time unless it was booked.** `vet_visits.visited_at` is a date and `vet_appointments.scheduled_at` is a timestamp, so the one tap "At the vet" time needs a booking.
- **The Record artifact's weigh in times are stand ins.** Its other times match the live record. The weight artifact carries the real ones; the committed copy has placeholders, like Record's. Never publish the committed copy over the artifact.
- **The page is Record's mock with a new last block of styles and script.** A frame's save must never write to the working phone's record: it did once, and the flow test caught it as a fourth weigh in on open.
- **"Always" includes an empty record.** Record's mock drew no icons before the first log. Under the ruling that row is All and Weight. Logged as a team call on the issue.
- **A row can wait on another project's row.** `CUL-NNN merged` in the After cell plus the `blocks` relation. A possessive in the brackets (*Record's page*) can be read as a partial hold, so write it plainly.
- **The rules ratchet had 2 bytes left.** The new row in `.claude/rules/specs.md` is paid for by a pointer sentence that repeated CLAUDE.md.

## DoD

- Driven in Chromium: Home to menu to sheet to Record, Undo, the vet evening, a weight dated back to August, pet switch, full screen, one pet, from the profile card, from More events. No page errors. No sideways overflow at 400 and 700. Not checked on a phone or in Safari.
- tests: N/A, docs and a mock page. `guards/mockupThemeCss.test.ts`, `guards/ownerFacingCopy.test.ts` and `guards/claudeMdBudget.test.ts` pass.
- The menu table in the requirements is `planFan`'s own output with a fifth door, re-run on the day.
- Designer ✓ (principles 1, 2, 5, 8, 9) · Data Scientist ✓ (weights and times read from the live record) · Dr. Chen lens ✓ (no weight is called stable or good, a setup weight never joins the line, the warning is untouched) · Trust & Safety ✓ (clock times and note text withheld from the public copy).
