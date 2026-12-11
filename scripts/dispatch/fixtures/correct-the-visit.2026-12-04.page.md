Alias: Correct the visit

## TL;DR — plain English

Culprit takes vet visit data in well and is weak at letting an owner fix it afterwards. This project fixes it. (Trimmed for the fixture: the run order and the build notes are verbatim from the page as of 2026-12-04; the rulings, definition of done and Board are cut. Used by CUL-2995's dry run of the plan gate.)

## Run order

| PR | Issue(s) | What it is | After | Lane | Done when | Verify with |
| -- | -- | -- | -- | -- | -- | -- |
| 01 | [CUL-2820](<https://linear.app/projectnyx/issue/CUL-2820>) | The rounds, the spec amendment, this run order | — | docs | Round 2 ratified, spec §4.5 approved, this run order rewritten | `/design-critique` light; the PM's review |
| 02 | [CUL-2817](<https://linear.app/projectnyx/issue/CUL-2817>) | The one page: the Visited face | PR-01 | visit page | CV-02.1 to CV-02.8 pass; the Sep 16 visit's plan is in the first screen | Component tests on the 1,817-character fixture; `pm-feature-review` as Jordan |
| 03 | [CUL-2931](<https://linear.app/projectnyx/issue/CUL-2931>) | Schema: `vet_visits.questions` | PR-01 | schema | The migration is applied on the PM's typed number and the column syncs both ways (CV-03) | Migration Safety Pre-flight; `rls-privacy-reviewer`; sync round trip |
| 07 | [CUL-2823](<https://linear.app/projectnyx/issue/CUL-2823>) | A cancelled booking comes back | PR-01 | bookings | Undo, Didn't happen and Put it back work; Home unchanged (CV-07) | `guards/homeWrites.test.ts` green; restore tests |
| 08 | [CUL-2824](<https://linear.app/projectnyx/issue/CUL-2824>) | A booking moves to another pet | PR-07 | bookings | A booking moves between the account's pets with only owner-typed content (CV-08) | `rls-privacy-reviewer`; same-pet trigger test |
| 09 | [CUL-2928](<https://linear.app/projectnyx/issue/CUL-2928>) | The vet area: one Vet card, one vet page, one add | PR-02, PR-07 | bookings | The Pet tab carries one Vet card that opens one vet page (CV-09) | `pm-feature-review` as Sam; component tests |

Done means (rows): 01, 02, 03, 07, 08, 09

## Build notes

**PR-01:** a Tier-2 doc and a design round, so the PM approves before merge. Done when: Round 2 ratified, spec §4.5 approved, this run order rewritten. Verify with: `/design-critique` light; the PM's review.

**PR-02:** builds the one page (new page component; `app/vet-visits/[id].tsx` hosts it) with the Visited face as round 2 §A and §F draw it. Fact rows open one-field sheets; the five-field Edit screen is unreachable from the page. *Talked about* reads `care_acknowledgements` by visit. Copy-bearing: `nyx-voice`. Done when: CV-02.1 to CV-02.8 pass; the Sep 16 visit's plan is in the first screen. Verify with: Component tests on the 1,817-character fixture; `pm-feature-review` as Jordan.

**PR-03:** schema only, its own PR. Plan-gated: migration, applied after the PM types `apply <NNN>`. `rls-privacy-reviewer`. Done when: The migration is applied on the PM's typed number and the column syncs both ways (CV-03). Verify with: Migration Safety Pre-flight; `rls-privacy-reviewer`; sync round trip.

**PR-07:** the way back lives on the vet page, never Home (`guards/homeWrites.test.ts`). Done when: Undo, Didn't happen and Put it back work; Home unchanged (CV-07). Verify with: `guards/homeWrites.test.ts` green; restore tests.

**PR-08:** plan-gated: `rls-privacy-reviewer`. Only owner-typed questions and notes travel. Done when: A booking moves between the account's pets with only owner-typed content (CV-08). Verify with: `rls-privacy-reviewer`; same-pet trigger test.

**PR-09:** round 6 §B plus the Didn't happen section; the card's empty test counts a passed booking. Done when: The Pet tab carries one Vet card that opens one vet page (CV-09). Verify with: `pm-feature-review` as Sam; component tests.
