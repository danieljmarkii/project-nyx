Alias: Correct the visit

## TL;DR — plain English

Culprit takes vet visit data in well and is weak at letting an owner fix it afterwards. This project fixes it. (Reconstructed for CUL-2997's rerun of the 11-29 preflight. The run order is the 13-row cut as PR-01 (#1568) merged it on 2026-11-29 into spec §8.1, which "the Linear project carries the same table"; Lane and the page's wording of each cell are the page's. The build notes are the page's for rows 01 to 13; rows 08a, 08b and 10a, added after 11-29, are left out, and so are the rulings, the definition of done and the Board.)

## Run order

| PR | Issue(s) | What it is | After | Lane | Done when | Verify with |
| -- | -- | -- | -- | -- | -- | -- |
| 01 | [CUL-2820](<https://linear.app/projectnyx/issue/CUL-2820>) | The rounds, the spec amendment, this run order | — | docs | Round 2 ratified, spec §4.5 approved, this run order rewritten | `/design-critique` light; the PM's review |
| 02 | [CUL-2817](<https://linear.app/projectnyx/issue/CUL-2817>) | The one page: the Visited face | PR-01 | visit page | CV-02.1 to CV-02.8 pass; the Sep 16 visit's plan is in the first screen | Component tests on the 1,817-character fixture; `pm-feature-review` as Jordan |
| 03 | [CUL-2931](<https://linear.app/projectnyx/issue/CUL-2931>) | Schema: `vet_visits.questions` | PR-01 | schema | The migration is applied on the PM's typed number and the column syncs both ways (CV-03) | Migration Safety Pre-flight; `rls-privacy-reviewer`; sync round trip |
| 04 | [CUL-2818](<https://linear.app/projectnyx/issue/CUL-2818>) | Questions at every stage | PR-02, PR-03 | visit page | A question can be corrected on all three faces and on a visit with no booking (CV-04) | Tests per face; `code-reviewer` |
| 05 | [CUL-2821](<https://linear.app/projectnyx/issue/CUL-2821>) | Attach, take off and move a med, trial or document | PR-02 | plan sheets | D3 holds and the vet report attributes each item to its current visit (CV-05) | `adversarial-reviewer`; report attribution tests |
| 06 | [CUL-2822](<https://linear.app/projectnyx/issue/CUL-2822>) | The recheck can be changed or cleared | PR-05 | plan sheets | A cleared recheck leaves no Home ask, card line, plan tag or reminder (CV-06) | `adversarial-reviewer`; each recheck reader on a cleared date |
| 07 | [CUL-2823](<https://linear.app/projectnyx/issue/CUL-2823>) | A cancelled booking comes back | PR-01 | bookings | Undo, Didn't happen and Put it back work; Home unchanged (CV-07) | `guards/homeWrites.test.ts` green; restore tests |
| 08 | [CUL-2824](<https://linear.app/projectnyx/issue/CUL-2824>) | A booking moves to another pet | PR-07 | bookings | A booking moves between the account's pets with only owner-typed content (CV-08) | `rls-privacy-reviewer`; same-pet trigger test |
| 09 | [CUL-2928](<https://linear.app/projectnyx/issue/CUL-2928>) | The vet area: one Vet card, one vet page, one add | PR-02, PR-07 | bookings | The Pet tab carries one Vet card that opens one vet page (CV-09) | `pm-feature-review` as Sam; component tests |
| 10 | [CUL-2826](<https://linear.app/projectnyx/issue/CUL-2826>) | A visit can be deleted | PR-04 | visit page | Soft delete behind one confirm; the booking returns with its questions; a talked about answer stops quieting Home (CV-10) | `rls-privacy-reviewer` and `adversarial-reviewer`; `guards/visitReaders.test.ts` |
| 11 | [CUL-2929](<https://linear.app/projectnyx/issue/CUL-2929>) | The one page: the Today face | PR-04 | visit page | Notes, ticks, answers, paperwork, the plan and Save on the day (CV-11) | Kill and relaunch autosave test; `pm-feature-review` as Jordan |
| 12 | [CUL-2930](<https://linear.app/projectnyx/issue/CUL-2930>) | The one page: the Booked face | PR-11 | visit page | To raise, notes, the reminder state and the report before the day (CV-12) | Spec AC 4 and AC 5 carried; component tests |
| 13 | [CUL-2825](<https://linear.app/projectnyx/issue/CUL-2825>) | Every door lands on the one page; the old screens retire | PR-09, PR-12 | doors | Every door opens the one page and the old routes are gone (CV-13) | A route guard listing every door; `pm-feature-review` |

**Critical path to a visit the PM can read and correct:** PR-01 → PR-02 → PR-03 → PR-04 → PR-05

Done means (rows): 01, 02, 03, 04, 05, 06, 07, 08, 09, 10, 11, 12, 13

**Never at the same time:**

* PR-02, PR-04, PR-10, PR-11, PR-12: all edit the one page (`app/vet-visits/[id].tsx` and its body).
* PR-05 → PR-06: both edit the plan sheets and `lib/vetVisits.ts`'s link writers.
* PR-07 → PR-08 → PR-09: all edit `lib/vetVisits.ts`'s appointment writers and `app/vet-visits/index.tsx`.
* PR-13 runs last and alone.

**Allowed, and named:** once PR-01 merges, PR-02, PR-03 and PR-07 may run together: each owns a different lane. Every row edits `lib/vetVisits.ts`; the lanes keep to separate functions, and a conflict there merges by the steward's rules.

## Build notes

**PR-01:** a Tier-2 doc and a design round, so the PM approves before merge. Done when: Round 2 ratified, spec §4.5 approved, this run order rewritten. Verify with: `/design-critique` light; the PM's review.

**PR-02:** builds the one page (new page component; `app/vet-visits/[id].tsx` hosts it) with the Visited face as round 2 §A and §F draw it. Fact rows open one-field sheets; the five-field Edit screen is unreachable from the page. *Talked about* reads `care_acknowledgements` by visit. Copy-bearing: `nyx-voice`. Done when: CV-02.1 to CV-02.8 pass; the Sep 16 visit's plan is in the first screen. Verify with: Component tests on the 1,817-character fixture; `pm-feature-review` as Jordan.

**PR-03:** schema only, its own PR. Plan-gated: migration, applied after the PM types `apply <NNN>`. `rls-privacy-reviewer`. Done when: The migration is applied on the PM's typed number and the column syncs both ways (CV-03). Verify with: Migration Safety Pre-flight; `rls-privacy-reviewer`; sync round trip.

**PR-04:** questions live on the booking for a visit with one, on `vet_visits.questions` for a visit without; no path writes both. `saveNotesDraft` refuses a logged or cancelled row. Done when: A question can be corrected on all three faces and on a visit with no booking (CV-04). Verify with: Tests per face; `code-reviewer`.

**PR-05:** plan-gated: `adversarial-reviewer` (an old visit claiming a newer prescription; a course linked to two visits). D3 as widened by O1. Answers [CUL-2774](<https://linear.app/projectnyx/issue/CUL-2774>). Done when: D3 holds and the vet report attributes each item to its current visit (CV-05). Verify with: `adversarial-reviewer`; report attribution tests.

**PR-06:** plan-gated: `adversarial-reviewer` (a cleared recheck must not leave Home asking about it). Done when: A cleared recheck leaves no Home ask, card line, plan tag or reminder (CV-06). Verify with: `adversarial-reviewer`; each recheck reader on a cleared date.

**PR-07:** the way back lives on the vet page, never Home (`guards/homeWrites.test.ts`). Done when: Undo, Didn't happen and Put it back work; Home unchanged (CV-07). Verify with: `guards/homeWrites.test.ts` green; restore tests.

**PR-08:** plan-gated: `rls-privacy-reviewer`. Only owner-typed questions and notes travel. Done when: A booking moves between the account's pets with only owner-typed content (CV-08). Verify with: `rls-privacy-reviewer`; same-pet trigger test.

**PR-09:** round 6 §B plus the Didn't happen section; the card's empty test counts a passed booking. Done when: The Pet tab carries one Vet card that opens one vet page (CV-09). Verify with: `pm-feature-review` as Sam; component tests.

**PR-10:** plan-gated: `rls-privacy-reviewer` and `adversarial-reviewer`. Soft delete only through one writer, one safety net. Confirm every reader of `vet_visits`, the report generator included, filters `deleted_at`. Also blocked by [CUL-2842](<https://linear.app/projectnyx/issue/CUL-2842>) and [CUL-2843](<https://linear.app/projectnyx/issue/CUL-2843>) (Home's warnings after a visit is corrected). Done when: Soft delete behind one confirm; the booking returns with its questions; a talked about answer stops quieting Home (CV-10). Verify with: `rls-privacy-reviewer` and `adversarial-reviewer`; `guards/visitReaders.test.ts`.

**PR-11:** round 6 A1 on the kit, as round 2 §C draws it; the question rows open the same sheet as PR-04. Done when: Notes, ticks, answers, paperwork, the plan and Save on the day (CV-11). Verify with: Kill and relaunch autosave test; `pm-feature-review` as Jordan.

**PR-12:** round 6 A2 on the kit, as round 2 §C draws it; the question rows open the same sheet as PR-04. Done when: To raise, notes, the reminder state and the report before the day (CV-12). Verify with: AC 4 and AC 5 of the requirements carried; component tests.

**PR-13:** every door, then the old routes go. Done when: Every door opens the one page and the old routes are gone (CV-13). Verify with: A route guard listing every door; `pm-feature-review`.
