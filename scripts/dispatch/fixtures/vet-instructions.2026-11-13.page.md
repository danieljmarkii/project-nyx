Alias: Vet instructions

## TL;DR — plain English

After a vet visit, the owner taps **Anything to watch for?** and notes what the vet said: a sign (a chip, or a few lines in their own words), what to do (call, or book a visit) and when. Culprit stays quiet until that date. Then it brings the instruction back once, with an optional **Vet visit follow up** notification and one line on Home. **It does this whatever the logs say**, because owners log only part of what happens, and a quiet log is not a healthy pet. The feature ships behind a per-account **beta** toggle.

Forecast: 8 rows (01 to 08). At 9 the fork returns to the PM.

## Run order

| PR | Issue(s) | What it is | After | Lane |
| -- | -- | -- | -- | -- |
| 01 | <issue id="60999ed8-c65e-41b1-be15-3d19cb79d3b7" label="CUL-2740" href="https://linear.app/projectnyx/issue/CUL-2740/pr-01-vet-instructions-the-requirements-spec-and-a-build-ready-mock" /> | Requirements spec and a build ready mock round | — | docs |
| 02 | <issue id="7ff476c5-1596-40a8-8bcf-58a79b837f4a" label="CUL-2741" href="https://linear.app/projectnyx/issue/CUL-2741/pr-02-vet-instructions-migration-for-the-vet-instructions-table-its" /> | Migration: `vet_instructions`, the beta flag seed, the `vet_follow_up` notification category | PR-01 | schema |
| 03 | <issue id="813a58b6-d800-418c-b001-4a9441bd4afd" label="CUL-2742" href="https://linear.app/projectnyx/issue/CUL-2742/pr-03-vet-instructions-local-mirror-sync-the-beta-registry-row-and-the" /> | Local mirror, sync, beta registry row, the pure rules module (no UI) | PR-02 | lib |
| 04 | <issue id="a4a3985f-9f68-42ef-8f5d-6cc6ced8e7e1" label="CUL-2743" href="https://linear.app/projectnyx/issue/CUL-2743/pr-04-vet-instructions-anything-to-watch-for-capture-on-how-did-it-go" /> | Capture: "Anything to watch for?" on How did it go? | PR-03 | vet visits |
| 05 | <issue id="0fc202da-a1cc-4b47-b3c0-4ae5b1a77307" label="CUL-2744" href="https://linear.app/projectnyx/issue/CUL-2744/pr-05-vet-instructions-where-it-lives-the-watching-section-the-visit" /> | Where it lives: Watching, Waiting on you, the visit page, the Pet tab line | PR-03 | vet visits |
| 06 | <issue id="b85e57dd-6e5f-414e-b5f1-1cc6ecac1394" label="CUL-2745" href="https://linear.app/projectnyx/issue/CUL-2745/pr-06-vet-instructions-the-day-itself-the-home-line-and-the" /> | The day: the Home line, the instruction screen, the answers | PR-04, PR-05 | home |
| 07 | <issue id="9c14019d-cec2-4e04-b320-d5b229126334" label="CUL-2746" href="https://linear.app/projectnyx/issue/CUL-2746/pr-07-vet-instructions-the-vet-visit-follow-up-notification-on-the-day" /> | The Vet visit follow up notification | PR-06 | notifications |
| 08 | <issue id="b9fa06f8-114d-443c-80c9-a03d61344c13" label="CUL-2747" href="https://linear.app/projectnyx/issue/CUL-2747/pr-08-the-shipped-what-did-the-vet-say-follow-up-matches-the-vet" /> | The shipped call follow up matches: one re-ask, the title | PR-06 | home |

**Critical path to the beta on a phone:** PR-01 → PR-02 → PR-03 → PR-04 → PR-06 → PR-07

Done means (rows): 01, 02, 03, 04, 05, 06, 07, 08

**Never at the same time:**

* PR-04 and [CUL-1390](<https://linear.app/projectnyx/issue/CUL-1390>)'s row, one at a time: both edit `app/vet-visits/after.tsx`.

**Allowed, and named:** PR-04 and PR-05 may run together. They share the vet visits lane but not a file: PR-04 owns `after.tsx` and the new capture screen; PR-05 owns `index.tsx`, `[id].tsx` and the Pet tab card.

## Build notes

**PR-01:** a Tier-2 doc, so plan-gated: the PM approves the spec before merge.

* Write `docs/nyx-vet-instructions-requirements.md` v1.0 from R1 to R8, mock round 3 and `docs/vet-instructions-critique-2026-11.md`.
* Include:
  * a state table for the instruction;
  * numbered, testable ACs.
* Add the spec's row to CLAUDE.md's Read-These table, paid for under the CLAUDE.md budget guard.
* Done when merged. Verify with: `/design-critique` `contract` lens, light.
* Hotspot: `CLAUDE.md`.

**PR-02:** a migration, so plan-gated. Post the plan, wait for the PM's go, and apply only on the PM's typed `apply <NNN>` (121 is next on `main` today).

* One additive migration with three parts.
* **(1)** `public.vet_instructions`**:**
  * `id`, `pet_id NOT NULL → pets ON DELETE CASCADE`;
  * `deleted_at`, `created_at`, `updated_at` (with the trigger).
* **RLS:** default deny; owner SELECT, INSERT and UPDATE per pet; no DELETE verb (soft delete).
* Done when applied, `list_migrations` shows it and `get_advisors` is clean. Verify with: `rls-privacy-reviewer`, probing a cross tenant INSERT.

**PR-03:** no UI; the flag off app is byte identical (a flag off differential, C-36).

* **Local storage and sync:**
  * add the table to `BASE_SCHEMA_SQL`, to `LOCAL_WIPE_TABLES` ahead of `vet_visits`;
  * push last-write-wins via `serializeQueuePush`.
* **The rules module,** `lib/vetInstructions.ts`**, a pure module.**
* Done when the spec's data ACs hold and `npm test` and `tsc` pass. Verify with: `adversarial-reviewer` (the count and date rules), `code-reviewer`.
* Hotspot: `lib/session.ts` (wipe), `guards/visitReaders.test.ts`.

**PR-04:** a clinical surface, so plan-gated. Behind `vet_instructions_enabled` and the opt-in.

* The row on `app/vet-visits/after.tsx`, resting at Later.
* Every string goes through `nyx-voice` and `clinical-guardrails`.
* Done when the spec's capture ACs hold. Verify with: component tests, `nyx-voice`.

**PR-05:** behind the flag.

* `app/vet-visits/index.tsx`: a Watching section above Next.
* Every surface names the record's pet (C-9).
* Done when the spec's wayfinding ACs hold. Verify with: component tests, and `pm-feature-review` on the wayfinding.

**PR-06:** a clinical surface, so plan-gated. Behind the flag.

* **Home:** one 44pt navigation line under the Signal. It writes nothing, so `guards/homeWrites.test.ts` stays green.
* Done when the spec's day ACs hold. Verify with: `adversarial-reviewer`, `pm-feature-review` as Jordan and Sam. Device check: a 390pt heavy day.
* Hotspot: `app/(tabs)/index.tsx`.

**PR-07:**

* The `vet_follow_up` category in `lib/notifications.ts`'s registry.
* A reconcile on foreground and on every write.
* Done when the spec's notification ACs hold. Verify with: timezone honest scheduling tests, `code-reviewer`.
* Hotspot: `lib/session.ts`, `lib/notificationRouting.ts`.

**PR-08:** a shipped surface behind `engines_v3_en14`, so plan-gated.

* `FollowUpLine` and its read: "Not yet" brings the line back once, the next morning, on Home only.
* Done when both Home lines behave the same way. Verify with: tests on `readDueFollowUp` (the re-ask is once, then never); `nyx-voice`.

## Board
