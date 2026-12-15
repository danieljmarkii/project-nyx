# Loose ends PR-62: shaping the lily question on a cat's plant read

**Date:** 2026-12-15

Shaping (DISCOVERY), then the build, for [CUL-1782](https://linear.app/projectnyx/issue/CUL-1782). Shipped via #1767.

## What the code says

- `grass_or_plant` is a contents token in `supabase/functions/analyze-vomit/index.ts:95` and nothing reads it for a verdict. A cat read whose model calls the plant dietary (foreign material `no`) and self-selects `monitor` gets the calm template (`buildMonitorReadText`). A plant the model calls "non-dietary" already escalates through `suspected_foreign_material`, with no lily words.
- The descriptor can add a flag and swap the copy after the photo is read, with no shared-module change: `ContextualRun.afterRead` (`_shared/incident-analysis.ts:261`, built for EN-7). A contextual flag forces `worth_a_call`, which the tier map writes as `call_today`.
- **Call now from a photo is not reachable from the descriptor.** `afterRead` returns no `minTier`, and `raisedTier` lives in `_shared/incident-analysis.ts`, which CUL-3109 holds this batch. A call-now stopgap waits for that file.
- Installed builds read an unknown contextual flag as a floor sign (`lib/incidentAskWords.ts` `floorReasonOf` → `unknown`), so a new flag value reaches 1.2.0 phones as "call today" with the server's words. No app build needed for the stopgap.
- The report (`generate-report/report.ts:4122`) already classifies plant as its own contents category; no report change.
- Residual: the held rescue read (`holdPhotoFinding`, step 5) is computed before `afterRead`, so a run whose write fails after the read would rescue without the plant flag. Storage failure only.

## Team

- **Dr. Chen:** a lily exposure is call now; owners cannot identify the plants in their own homes (Fitzgerald 2010), so "not sure" is call now in the words. The stopgap's tier is call today (T18's "else" row) with the call-now condition named in the read.
- **Data Scientist:** deterministic template only (Pattern 10); present-only on the parse, never a word about plant when none is seen.
- **Sam (cat owner):** a cat that eats grass weekly gets "call today" weekly. Dissent noted; T18 already sets call today as the floor for any cat plant read, and the question row is where a clear "No" earns its own wording.
- **Engineer:** one row in `analyze-vomit/index.ts` plus its tests; `ruleVersion` goes to `vomit6`.
- **QA:** cat plant read renders the ruled line at call today; dog plant read keeps `monitor` with its plant line; a no-plant read never mentions plants.

## Rulings

- `go R1a R2a R3B R4`: the stopgap ships server-only, live on merge. Every cat plant read is call today, with call now named in the words for any chance of a lily. The signed wording; species "other" takes the cat line.
- After adversarial pass 1 (B5, B1 and B3 all live in `_shared/incident-analysis.ts`, then held by #1770), ruled A: wait for #1770, then fix the shared file here.
- After pass 2, ruled A: ship, with two main-origin breaks filed as Live harm ([CUL-3210](https://linear.app/projectnyx/issue/CUL-3210), [CUL-3211](https://linear.app/projectnyx/issue/CUL-3211)).

## What was built

- `analyze-vomit`: the `plant_material` flag on a cat or "other" read whose contents (the model's or the owner's) show plant. It forces a call and leads with the lily line. A dog keeps Keep an eye out, with its own plant line. `ruleVersion` `vomit6`.
- `_shared/incident-analysis.ts`: the second look takes the copy the pipeline holds (a late raise keeps its words). A new opt-in, `addsOnIncompleteRead`, lets a hook's additions (never withdrawals) stand on a partial or unreadable read and in the held read. Stool does not opt in.
- `_shared/incidentMayWait*`: a plant neighbour refuses may-wait, by flag or by contents.

## What the reviews taught

- A post-read hook that returns its own closure copy silently undoes any louder words the pipeline gained after the hook's run was built. Hand hooks the current copy.
- Every "only on a complete read" gate is right for withdrawals and wrong for additions: an addition is presence, so it belongs on every read that saw something, including the held read a throw falls back on.

## Outcome

Shipped via #1767. Residual: [CUL-3210](https://linear.app/projectnyx/issue/CUL-3210) and [CUL-3211](https://linear.app/projectnyx/issue/CUL-3211), both main-origin and Live harm. The lily question itself (Yes · No · Not sure, call now from the photo) is row 2.

**One thing:** none — dispatched session, not this round's teach row
