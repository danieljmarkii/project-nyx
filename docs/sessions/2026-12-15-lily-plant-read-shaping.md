# Loose ends PR-62: shaping the lily question on a cat's plant read

**Date:** 2026-12-15

Shaping brief (DISCOVERY) for [CUL-1782](https://linear.app/projectnyx/issue/CUL-1782). Nothing built yet: this session posted a decision brief and waits on the PM's go.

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

## Outcome

Decision brief posted on CUL-1782. Awaiting the PM's go.
