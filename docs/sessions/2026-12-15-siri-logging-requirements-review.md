# Siri logging: the team's requirements review, the rulings and spec v1.2

**Date:** 2026-12-15 to 2026-12-16
**One thing:** T5 L1 — Edge Functions: the server keeps a numbered copy of each function, and "the number did not go up" is a reading, not a verdict · check: pending

Shipped via #1775. Mode DISCOVERY on [CUL-3214](https://linear.app/projectnyx/issue/CUL-3214). The PM asked for the product team to review the Siri logging requirements before the build starts.

## What shipped

- `docs/siri-logging-requirements-critique-2026-12.md` 🧊: eight isolated lenses (Jordan, Sam, Dr. Chen, Data, Engineering, Privacy, QA, Designer) read spec v1.1 cold; two verifiers tried to refute every finding. 84 rows: 68 confirmed, 13 narrowed, 3 need a phone, none refuted. Every lens returned build with conditions. Seven briefs (S-1 to S-7), 22 team fixes, the full record, and a §R with the rulings.
- `docs/nyx-siri-logging-requirements.md` v1.2: the rulings and the team fixes applied.
- Linear: project P-CUL-47's decisions and run order rewritten (9 rows); [CUL-3129](https://linear.app/projectnyx/issue/CUL-3129) now carries the build switch and gates G1 to G14; [CUL-3136](https://linear.app/projectnyx/issue/CUL-3136) cancelled and folded in; [CUL-3139](https://linear.app/projectnyx/issue/CUL-3139) narrowed to food; [CUL-3217](https://linear.app/projectnyx/issue/CUL-3217) (dose and symptoms) and [CUL-3218](https://linear.app/projectnyx/issue/CUL-3218) (undo) filed; [CUL-3219](https://linear.app/projectnyx/issue/CUL-3219) parks the next-open catch up; [CUL-3137](https://linear.app/projectnyx/issue/CUL-3137), [CUL-3138](https://linear.app/projectnyx/issue/CUL-3138), [CUL-3133](https://linear.app/projectnyx/issue/CUL-3133) and [CUL-3132](https://linear.app/projectnyx/issue/CUL-3132) each gained a dated "Changed" section that wins over the text above it.

- The deploy fix ([CUL-3209](https://linear.app/projectnyx/issue/CUL-3209)), asked for by the PM when the merge check held on it. Main's Edge Function deploy had failed six runs in a row on "the version did not move". Cause, proven from the deploy records: both functions' fingerprints moved on changes esbuild tree-shakes out, so the bundle was byte for byte the one live, and from 2026-12-15 the platform keeps the version on an identical upload (it bumped before: one bundle hash carried `reap-report-drafts` from v49 to v54). `scripts/edge-deploy/` now accepts an unmoved version only when the fresh bundle hashes to the last successful record's and the live version is still that record's. Production was current throughout.

## What was decided

PM inputs (2026-12-15): Siri logs food; voice logs "now" only; the vet report does not show how an event was logged; hardware on hand is an iPhone, an iPad and AirPods; one TestFlight build.

PM rulings (2026-12-16): S-1 one TestFlight build (the switch sits on the `testflight` profile, `production` carries no phrases until the PM flips it; this unseats D6's two-build mechanism, whose premise the runbook contradicted). S-2 Siri asks as many questions as it needs (unseats "asks once" in D2 and D7). S-3 (c) no spoken warnings. S-4 (b) a voice dose is recorded whatever the med strip withholds; Dr. Chen dissents on record. S-5 (a) no follow ups on next open. S-7 the team's order, 9 rows. S-6 (a), ruled last after a plain words restatement: keep going if, in weeks three and four on the PM's phone, voice was used on at least 7 of the 14 days and made at least one in five of the logs it could have made; otherwise stop and spend on a Watch app.

The review's core finding: v1.1 assumed a voice log gets what an in-app log gets (the intake question, the repeat dose note, the vomit floor announcement). Those live on the completion card, which an inbox record never has. The rulings accept that gap for the beta. The second finding: v1.1 routed voice doses and symptoms through the app's own writers, which mint their own ids, so a repeated inbox pass would write twice; v1.2 follows the meal apply instead.

## What broke

Two worker restarts mid-run dropped four Linear writes; all four were re-sent and confirmed. The verifier's own tally said 26 confirmed where a recount gave 27; the doc carries the recount. Spec v1.2 was first written with guessed issue numbers and corrected once the issues existed.

## Residuals

- The "0 of 2,795 events" figure is quoted from the frozen brief and was not re-derived.
- HomePod and NFC are untested by design (no hardware).
- PM feedback taken as the bar for this track: caution about edge cases on a beta reads as over-optimization, and briefs must read in plain words.

## Next

PR-01, the spike ([CUL-3129](https://linear.app/projectnyx/issue/CUL-3129)), once this merges. [CUL-3134](https://linear.app/projectnyx/issue/CUL-3134) and [CUL-3137](https://linear.app/projectnyx/issue/CUL-3137) can run beside it.
