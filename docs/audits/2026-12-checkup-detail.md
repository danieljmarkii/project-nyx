# Codebase checkup, 2026-12-15: every finding in full

_The record behind `docs/audits/2026-12-checkup.md`, on `1d0eea704`: 177 findings in 29 classes, then 249 attempts that held. Read the page first; open this for the one finding you are about to fix._

## The vet report and the engine see different facts (5)

Class `report-engine-mismatch`

### HOT2-2 · A pill treat logged twice counts as ordinary food in the report's analysis

needs a ruling · reproduced · harm quiet-warning · felt by a vet · medium payoff · small effort · measured · lens hot · `buildDetectionInput`

**Where:** `supabase/functions/generate-report/report.ts:4351-4360`, `supabase/functions/generate-report/report.ts:4396`, `supabase/functions/generate-report/report.ts:4469`, `supabase/functions/generate-report/report.ts:6729-6742`

**Claim:** `buildDetectionInput` matches a dose's `pairedEventId` only against surviving meal ids (4353, 4360, 4469), whereas `medicationVehicles` at 6729-6742 first resolves the same id through `survivorOfMember`, so a dose paired to a dropped twin reaches the engine with `isMedicationVehicle: false` and a null vehicle intake.

**Who meets it:** The report names a treat as food used to give medication, while its own correlation counts that treat as a normal food exposure.

**Evidence:** Scratch test /tmp/claude-0/s/045139126834/scratchpad/audit/hot/hot2_repro.test.ts: two same-food meal rows 20 s apart, both rated refused, a dose with adherence null paired to the later one. Output: `survivors [ "meal-a" ] dropped [ "meal-b" ]`; `engine mealEvents [ { id: "meal-a", isMedicationVehicle: false, intakeRating: "refused" } ]`; `engine medicationWindows [{"medicationItemId":"mi-pred","activeFrom":"2026-06-20T14:00:20Z",...}]`; `report diet.medicationVehicles {"labels":["Pill treat (Treat)"],"feedings":1,...}`. Control, same dose paired to the survivor: `isMedicationVehicle: true` and `medicationWindows []`. What the engine does with each: detection.ts:3695 `if (m.isMedicationVehicle) continue` keeps a vehicle out of food exposure, and `doseToMedicationWindow` (detection.ts:724-731) drops an unconfirmed dose whose vehicle was refused or picked; a medication window that confounds withdraws that symptom's food correlations (detection.ts:4036-4047). The comment at 6721-6728 records that the diet row was fixed for exactly this twin case ('guarding on it, as `buildDetectionInput` does, guards nothing here'), and the mapper was left as it was. One wrongly kept window does not by itself confound (the branch needs `cfg.earlyMinDiscordantCaseOnly` discordant pairs), so the quieter warning needs the pattern to repeat.

**The refuter's proof:** scratch hot2.test.ts: two same-minute duplicate meals, dose paired to the dropped twin -> survivors [["meal-a",["meal-a","meal-b"]]], engine meals [["meal-a","isMedicationVehicle=false"]] while the report diet row shows medicationVehicles {labels:["B fi-1 (Dry)"],feedings:1}. `grep -n survivorOfMember report.ts` -> only 6729-6744. Engine skip of vehicle meals at detection.ts:3695.

**The refuter said:** The dedupe remap is applied to the diet table only, so the engine counts a medication-vehicle meal as an ordinary exposure in this narrow case.

**Fix:** Resolve the paired meal through the duplicate map once, for both the analysis and the diet table; about 15 lines plus a test. Risk: low.

### HOT2-1 · The vet report looks for food links on a narrower diet than Home does

needs a ruling · reproduced · harm quiet-warning · felt by a vet · medium payoff · medium effort · measured · lens hot · `buildDetectionInput / toMealEvent`

**Where:** `supabase/functions/generate-report/report.ts:4363-4371`, `supabase/functions/generate-report/report.ts:4377-4381`, `supabase/functions/generate-signal/pipeline.ts:403`, `supabase/functions/generate-signal/pipeline.ts:434-438`, `guards/reportCareState.test.ts:41`

**Claim:** `buildDetectionInput`'s `toMealEvent` hands the engine a plain meal's `primaryProtein` and no `proteins` set, while `mapMealRows` in generate-signal/pipeline.ts hands the same engine `proteins: fi?.proteins ?? null` for the same row.

**Who meets it:** A vet reads a report for a dog on duck food that also lists chicken: Home counted the chicken, the report's own association run did not.

**Evidence:** Scratch test /tmp/claude-0/s/045139126834/scratchpad/audit/hot/hot2_repro.test.ts (imports the repo, changes nothing), run with `deno test --lock=deno.lock --cached-only --no-check --allow-read <file>`: a meal with `proteins: ['duck','chicken']` through `buildDetectionInput` printed `engine meal [{"primaryProtein":"duck"}]`. detection.ts:3396 is `proteins: readProteinSet(m.proteins, m.primaryProtein)`, so an absent set degrades to the primary. The comment at 4363-4370 says 'STILL THE PRIMARY ONLY, deliberately ... keying the CORRELATION on set membership is slice 6'; `git log --first-parent -S'STILL THE PRIMARY ONLY' -- report.ts` -> `cf584571b 2026-07-25 ... (B-351 Phase A, slice 5) (#448)`, and `git log --first-parent -S"proteins: fi?.proteins ?? null"` -> `17e252e6d 2026-07-26 Set-membership correlation ... (B-351 slice 6, Phase B) (#458)`: slice 6 shipped the day after, on the Signal side only. `grep -n "PRIMARY ONLY\|primary-only\|primary only"` over generate-report/*.test.ts printed nothing, so no test pins primary-only as a decision; the slice-6 record (docs/backlog.md:458) lists `ask/tools.ts` as the remaining primary-only reader (B-467) and does not list the report. The file header (report.ts:43) says 'meal exposures are protein-keyed sets'. The two mappers cannot share code by import: guards/reportCareState.test.ts:41 forbids any non-test report source importing generate-signal/pipeline.ts. Co-change with no import: of 86 first-parent commits touching report.ts, 11 also touch generate-signal/index.ts and 7 touch pipeline.ts (git show --name-only per commit, sort | uniq -c).

**The refuter's proof:** scratch hot2b.test.ts (deno test --cached-only): a meal with proteins ['duck','chicken'] through report buildDetectionInput -> `{"primaryProtein":"duck"}` with no proteins field; pipeline.ts:403 sets `proteins: fi?.proteins ?? null`; engine reads `readProteinSet(m.proteins, m.primaryProtein)` (detection.ts:3396). No test imports both mapMealRows and buildDetectionInput; guards/reportCareState.test.ts forbids report importing pipeline.

**The refuter said:** The report feeds the shared detection engine a narrower meal shape than the Signal does, so the report's correlation sees only the primary protein.

**Fix:** Add a test comparing the two mappers, then the PM rules: pass the full set to the report or record primary-only as a decision. Risk: medium.

### HOT2-3 · The report can miss a free-fed bowl its own analysis counted

needs a ruling · reproduced · harm quiet-warning · felt by a vet · small payoff · small effort · measured · lens hot · `freeFed`

**Where:** `supabase/functions/generate-report/report.ts:4421-4427`, `supabase/functions/generate-report/report.ts:5517-5523`, `supabase/functions/generate-report/report.ts:6848-6856`, `supabase/functions/generate-report/report.ts:6894`

**Claim:** The filter that builds `diet.freeFed` (5517-5523) keeps a free-choice arrangement on date overlap alone, while the filter that builds the engine's `feedingArrangements` (4421-4427) also keeps one whose instants cover a window meal (`|| coversAWindowMeal(a)`).

**Who meets it:** A vet reads a report whose analysis set a meal aside as free-fed while the diet section lists no free-fed food.

**Evidence:** Scratch test /tmp/claude-0/s/045139126834/scratchpad/audit/hot/hot2_freefed.test.ts: window 2026-06-01 to 2026-07-01 (New York); a free-choice bowl with `createdAt 2026-07-02T01:00:00Z` and `activeFrom '2026-07-02'`; one meal of that food at 2026-07-02T02:00:00Z (1 Jul, 22:00 New York). Output: `scope 2026-06-01 2026-07-01`, `engine feedingArrangements (count) 1`, `report diet.freeFed (count) 0 intakeNotDirectlyObserved false`. The comment at 4406-4412 (CUL-1086 round 4, E3) explains why the engine copy was widened: the stored dates are the toggling device's days and the window is the requesting device's. The second copy drives `intakeNotDirectlyObserved: freeFed.length > 0` at 6894; a third copy of the same date test sits at 6848-6856 inside `hydrolysedTrial`. The case needs a bowl dated across a zone boundary from the window, so it is rare.

**The refuter's proof:** scratch hot2.test.ts: bowl with activeUntil on the eve of the window, endedAt in the window's first hours, a meal of that food in window -> `engine feedingArrangements ["fa-kibble"]`, `report diet.freeFed [] intakeNotDirectlyObserved false`. `grep -n coversAWindowMeal report.ts` -> used only at 4427; filters at 5517-5523 and 6848-6856 are date-only.

**The refuter said:** Engine input and the report's own diet section disagree on whether a free-fed bowl was down in a cross-zone edge case.

**Fix:** One shared function for free-fed bowls in scope, used in all three places. Risk: low.

### RELF2-3 · The vet report flags 'nothing unusual' against refused meals only on the same day

needs a ruling · reproduced · harm quiet-warning · felt by a vet · medium payoff · medium effort · measured · lens rel · `buildNoticed`

**Where:** `supabase/functions/generate-report/noticed.ts:767`, `supabase/functions/generate-report/report.ts:7610`

**Claim:** buildNoticed sets intake to 'disagreement' only when an absence day itself carries a rated meal recorded refused or picked, so 'nothing unusual' marked on the days straight after refused meals, with no meal rated since, yields intake.kind 'none' and no conflict clause.

**Who meets it:** A vet reads 'marked nothing unusual on 2 of the 2' with no conflict line for a cat whose last four rated meals, on the two days before, were all refused.

**Evidence:** Scratch Deno script (/tmp/claude-0/s/045139126834/scratchpad/audit/rel-followup-2/noticed.scratch.ts) calling the real buildNoticed: four refused meals on Dec 7-8, 'nothing unusual' looks on Dec 9-10, hasRatedMeals true. Output: `answeredDays 2 absenceDays 2 intake {"kind":"none"}`; control with the looks on Dec 7-8: `same-day control intake {"kind":"disagreement","days":["2026-12-07","2026-12-08"],"left":4,"rated":4}`. render.ts:7175 prints the conflict clause only for 'disagreement' and :7207 the blind-record sentence only for 'no_record', so this record prints neither. This is the case lib/lookWithheld.ts:81-88 names as the reason Home's suppression lasts three days ('her owner, reasonably, stops putting food down'). The spec's rule 12 is written over the window, not the day (docs/nyx-daily-look-requirements.md:565: 'where the record carries a not-eating concern in the window, the look line says so'). The report does not import the shared predicate: `grep -rn lookWithheld supabase/functions --include=*.ts | grep -v test` returns nothing, although lib/lookWithheld.ts:1 and :43 and the spec's line 502 name the report's line as a consumer. The report's own Intake section still shows the refusals; what is missing is the clause beside the owner's claim.

**The refuter's proof:** Scratch probe appended to a copy of generate-report/noticed.test.ts, `deno test ... --filter ZZR23`:
ZZR23 adjacent-days intake = {"kind":"none"}   (4 of 4 meals refused Sep 11-12, nothing unusual marked Sep 13-15, no meal rated since)
ZZR23 same-day intake = {"kind":"disagreement","days":["2026-09-13"],"left":2,"rated":2}
noticed.ts:767: overlap = [...absenceSet].filter((d) => (mealLeftByDay.get(d)?.left ?? 0) > 0)

**The refuter said:** The clause fires only when the absence day itself holds a refused or picked meal. That is the scope the type documents (noticed.ts:290-293, 'no absence day coincides with a meal left'), so it is a design limit, not a slip. I rate harm none, as a judgement call: no number is wrong and no existing warning is removed; the owner's 'nothing unusual' stands uncaveated beside refusals that the report's intake section still carries (that last part I inferred from report.ts:7595-7628, not run). A reviewer who counts the missing conflict clause as a softened warning to the vet would rate it quiet-warning.

**Fix:** Also count a 'nothing unusual' day that follows recent refusals, with wording for the two cases; it needs new fixtures and the vet cold read. Risk: medium.

### HOT3-1 · The report can call the prescribed diet an off-list food

fix now · reproduced · harm none · felt by a vet · medium payoff · small effort · measured · lens hot · `buildTrialBlock (arrangements mapping)`

**Where:** `supabase/functions/generate-report/trial.ts:1222`, `lib/dietTrialFacts.ts:1064`, `supabase/functions/generate-report/index.ts:1000`, `lib/dietTrial.ts:1624`

**Claim:** buildTrialBlock passes every free-choice arrangement to the shared predicate with `foodKey: null` (trial.ts:1222) while the phone's readArrangements passes the brand+product key (lib/dietTrialFacts.ts:1062-1065), so a bowl whose food row is a same-brand, same-product duplicate of an allowed food is an off-list exposure on the vet report and on the list on the owner's card.

**Who meets it:** A vet reads that a free-fed bowl of the prescribed diet was not on the allowed list, because the owner photographed the bag twice.

**Evidence:** Scratch probe /tmp/claude-0/s/045139126834/scratchpad/audit/hot/arrangement_probe.ts (allowed row f-a 'Hills z/d'; free_choice arrangement on f-a-dup, same brand+product). `deno run --cached-only --no-lock --allow-read arrangement_probe.ts` printed: `REPORT adapter  arrangementExposures = [{"label":"Hills z/d","startRecorded":false}]` / `PHONE adapter   arrangementExposures = []`; with the arrangement on the same row (f-a) the report also printed `[]`. The predicate is `matchAllowed(allowedFoodsOn(ctx, on), a.foodItemId, a.foodKey)` (lib/dietTrial.ts:1624), whose key arm is skipped on a null key (lib/dietTrial.ts:916). The sentences come from render.ts:4563 and render.ts:4879. trial.ts:1219-1221 justifies the null with "Arrangements carry no brand/product on this input", but the pull already selects them: index.ts:1702 `food_items(${FOOD_PROTEIN_COLS}, brand, product_name, format)`; mapFeedingArrangementRows (index.ts:1000-1017) keeps only the joined label. The one cross-runtime parity test, lib/mealBowls.test.ts:219-220, covers the mixed-bowl feeding arm only. The report errs loud (a false caveat, never a softened one), hence harm none.

**The refuter's proof:** scratch hot31.test.ts: `report shape (foodKey null) exposures: 1` vs `phone shape (brand+product key) exposures: 0`; trial.ts:1222 `foodKey: null`; lib/dietTrialFacts.ts:1062-1065 builds the key; trial.ts:1916 allowed foods carry keys.

**The refuter said:** Same function gives a different answer for the two callers' shapes; the report side errs toward counting an exposure (louder).

**Fix:** Carry brand and product through the report's bowl rows and build the key as the phone does. Risk: low.

## A recovery path that no longer runs (1)

Class `stranded-recovery`

### HOT7-1 · The fix for a refused course or trial has not run since 2 December

needs a ruling · reproduced · harm data-loss · felt by an owner · medium payoff · small effort · measured · lens hot · `repairRefusedVisitLinks`

**Where:** `lib/vetVisits.ts:2445`, `app/vet-visits/after.tsx:216`, `app/vet-visits/after.tsx:535`, `app/vet-visits/after.tsx:567`, `lib/syncQueue.ts:429`, `app/vet-visits/after.tsx:217`, `lib/syncQueue.ts:443`

**Claim:** The only non-test call to repairRefusedVisitLinks (app/vet-visits/after.tsx:567) sits after `if (reopenId) { await loadReopen(reopenId); return; }` (lines 535-538) inside ContactAfterScreen, which is mounted only by AfterVisitRoute after line 216 has redirected every navigation that lacks the `visit` param, so the call cannot execute.

**Who meets it:** An owner whose medication course was refused over a bad visit link sees 'couldn't be saved' with no way to fix it, and the course never reaches the server or the vet report.

**Evidence:** `grep -rn "repairRefusedVisitLinks" app components lib hooks store --include=*.ts --include=*.tsx | grep -v "\.test\."` -> after.tsx:105 (import), after.tsx:567 (the call), lib/syncQueue.ts:443 (a comment), lib/vetVisits.ts:2445 (the definition). `grep -rn "ContactAfterScreen" app components --include=*.tsx | grep -v "\.test\."` -> after.tsx:228 `return <ContactAfterScreen />;` and :231 (definition) only. after.tsx:216: `if (!visitId) return <Redirect href={appointmentId ? (visitPageHref(appointmentId) as never) : '/vet-visits'} />;`; ContactAfterScreen reads the same `visit` param as `reopenId` (231-233), so `reopenId` is always set when it mounts and load() returns at 535-538. `git log -S'if (!visitId) return <Redirect' -- app/vet-visits/after.tsx` -> 0007afe9c 2026-12-02 'Correct the visit PR-13: every door opens the one page, and the old screens retire (CUL-2825) (#1639)'. What it strands: lib/syncQueue.ts:429-431 says the 23514 refusal 'is TERMINAL here: the row is quarantined on its first try, the banner says it "couldn't be saved" with no door to fix it'; after.tsx:564-566 says the call exists so such a row is 'un-parked here rather than staying quarantined forever'. The function's own tests still pass (lib/vetVisitWrites.test.ts 604-681 call it directly) and app/vet-visits/after.reopen.test.tsx:165 mocks it, so nothing reds. Not measured: how many phones hold such a row (the state is on-device only; after.tsx calls it 'a no-op in every ordinary session').

**The refuter's proof:** `grep -rn repairRefusedVisitLinks --include=*.ts --include=*.tsx app lib components | grep -v test` -> definition plus one call, app/vet-visits/after.tsx:567. after.tsx:217 redirects when `!visitId`; 228 renders `<ContactAfterScreen />`; it reads the same `visit` param as reopenId (233) and `load()` returns at 535-538 when reopenId is set; no setParams in the file.

**The refuter said:** The only caller sits past an early return that is always taken. A course or trial link the server refused stays parked on the phone and never reaches the server.

**Fix:** Call the repair from a screen load that still runs, with a test, and add it to the keep list of the filed dead-code cut. Risk: low.

## Warning words that disagree between surfaces (4)

Class `safety-copy-drift`

### HOT8-1 · A red-flag card can say 'one photo' when the count is only a minimum

needs a ruling · reproduced · harm quiet-warning · felt by an owner · medium payoff · small effort · measured · lens hot · `sampleLine / evidenceText / phoneScriptFacts / stripCount (incident_red_flag arms)`

**Where:** `lib/signalCopy.ts:628`, `lib/signalCopy.ts:894`, `lib/signalCopy.ts:2624`, `lib/signalCopy.ts:3314`, `lib/signalCopy.ts:287`, `lib/signal.ts:238`, `supabase/functions/generate-signal/pipeline.ts:909`, `supabase/functions/generate-signal/phrasing.ts:460`

**Claim:** For an incident_red_flag finding with flaggedIncidentCount 1 and countIsFloor true, sampleLine, evidenceText, phoneScript and stripCountLine in lib/signalCopy.ts print the exact singular form ('1 logged photo', 'a single photo'), while the server template for the same finding (phrasing.ts:460) prints the plural floor form.

**Who meets it:** Part of a cat's record did not load; the card says photos showed possible blood but the script to read to the vet says 'From: 1 logged photo'.

**Evidence:** The server stamps the mark on every finding when a read is incomplete: pipeline.ts:909 `holdPriorTier({ ...strippedFindings[i], countIsFloor: true } as Finding, priorSafety)`. The client type lacks the field on this card: `grep -n countIsFloor lib/signal.ts` -> lines 330, 360, 397 only (worsening, burden, chronicity); `grep -n countIsFloor lib/signalCopy.ts` shows one red-flag reader, line 287, through a cast `(finding as { countIsFloor?: unknown })`. Probe (deno run /tmp/claude-0/s/045139126834/scratchpad/audit/hot/probe2.ts, one flagged photo, countIsFloor true): server sentence 'Photos you logged of Miso's vomiting have shown possible blood, most recently on December 10 — call your vet today.'; client sample 'From an AI read of 1 logged photo'; client evidence 'A photo you logged of Miso's vomiting showed possible blood — an automated read of a single photo, ...'; client script 'From: 1 logged photo'; client strip 'AI read of 1 logged photo · last Dec 10'. Same class on the other three safety cards' face lines (probe3.ts): worsening sample '5 episodes this week, 2 last week' under a server sentence that says 'at least 5' and drops the week before. Overlap: the cross-pet banner and Home's row count over a floor are already filed as [CUL-1584](https://linear.app/projectnyx/issue/CUL-1584) (Todo, read 2026-12-15); that issue names lib/signalHomeLine.ts and the banner, not the red-flag card and not sampleLine or the strip count.

**The refuter's proof:** scratch hot8.test.ts with `{flaggedIncidentCount:1, countIsFloor:true}`: server sentence 'Photos you logged of Mochi's vomiting have shown possible blood, most recently on December 10 - call your vet today...'; client sample 'From an AI read of 1 logged photo'; evidence 'A photo you logged ... an automated read of a single photo'; strip 'AI read of 1 logged photo'. lib/signalCopy.ts:287 incidentRedFlagSentenceAt does honour countIsFloor.

**The refuter said:** Several client lines state exactly one photo when the engine marked the count as a floor, understating what a vet is told on the phone script.

**Fix:** Carry the minimum mark to the phone and have the six lines say 'at least'; the PM signs the words. Risk: low.

### HOT8-2 · An unfamiliar eating warning ranks softest in the two-pet banner

needs a ruling · reproduced · harm quiet-warning · felt by an owner · small payoff · small effort · measured · lens hot · `safetyAskLevel`

**Where:** `lib/signalCopy.ts:2076`, `lib/signalCopy.ts:2762`, `lib/signalCopy.ts:3250`, `lib/signalCopy.ts:2952`

**Claim:** safetyAskLevel (lib/signalCopy.ts:2076) returns 0 for an intake_decline finding whose trigger is not one of the four known triggers and whose cat floor is not met, although stripAskLine and bannerCopy give that same finding the floor ask, so selectCrossPetSafetyFinding lets an earlier pet's softer intake card keep the banner.

**Who meets it:** On an older app build, one cat's page says 'call your vet today' while Home's banner shows the other cat's milder card.

**Evidence:** deno run /tmp/claude-0/s/045139126834/scratchpad/audit/hot/probe.ts (two cats, each ate well two hours ago; one card trigger 'consecutive_low', one 'some_future_trigger'): 'A unknown trigger: stripAsk= Call your vet | banner= Miso: something in recent meals stood out — call your vet today. | level= 0'; 'A consecutive_low (soft): stripAsk= Worth asking a vet | level= 0'; 'A banner picks: Soft'. The rule the level misses is written at signalCopy.ts:1904-1912 (an unknown trigger reads at its most cautious). Its test covers words only: `grep -rn safetyAskLevel --include=*.test.ts lib` -> lib/intakeCatFloor.test.ts only; lib/signalCopy.unknownIntakeTrigger.test.ts lines 45-62 list eleven string surfaces and no level. Narrow by construction: it needs a server trigger newer than the installed build (this happened twice: PR #1143 on 2026-10-09 and PR #1400 on 2026-11-02) and two non-active pets with intake cards.

**The refuter's proof:** scratch hot82.test.ts: known trigger -> `level 0 strip ask: Worth asking a vet`; unknown trigger -> `level 0 strip ask: Call your vet`; banner pick {pet:'A', trigger:'consecutive_low'}. Server emits only the four known triggers (detection.ts 4511, 4735, 4892, 5030) and the union is identical on both sides.

**The refuter said:** Unknown triggers fall through inconsistently, but no unknown trigger can be emitted today.

**Fix:** Derive the rank from the same ask the card already shows. Risk: low.

### RELF2-2 · Patterns can say a healthy pet's eating needs attention

fix now · reproduced · harm none · felt by an owner · medium payoff · small effort · measured · lens rel · `loadNoticed / lookWithheld`

**Where:** `app/insights/index.tsx:375`, `lib/lookPatterns.ts:348`, `lib/lookWithheld.ts:268`

**Claim:** loadNoticed passes lookWithheld(), which is true for the 'unknown' state, into buildNoticedCard, whose withheld branch prints 'While {pet}’s eating needs attention…', so a read that failed or a trial register that has not answered renders a positive not-eating sentence about a pet with no not-eating fact.

**Who meets it:** An owner of a healthy cat opens Patterns while the trial facts are unread or a read has failed, and the card says her cat's eating needs attention.

**Evidence:** Same scratch run as RELF2-1, facts with null arms: `PATTERNS lookWithheld = true` / `PATTERNS withheldLine = While Pixel’s eating needs attention, her quiet-day counts aren’t shown — a run of ordinary days isn’t a sign she is well. Her looks are on the report, beside her meals.` Pinned as intended at app/insights/noticed.test.tsx:251-255 ('UNLOADED facts withhold too', asserts testID noticed-withheld, which renders model.withheldLine at components/dashboard/WhatYouNoticedCard.tsx:125-127). Home was given the three-state split for exactly this reason: lib/lookWithheld.ts:161-163 'so the card never asserts *While Pixel's eating needs attention* for a frame on every cold open'. Patterns kept the boolean. The first load on every open runs with trialNotEating null: app/insights/index.tsx:114 (null until useDietTrial answers), :164 (passed to loadNoticed), :184 (load re-keyed when it flips), and app/insights/index.loads.test.tsx:3-10 describes the second load that follows. A failed trial read leaves it null until the next tick (hooks/useDietTrial.ts:108-117). The error direction is loud, so no warning is dropped; the cost is a false statement about the animal.

**The refuter's proof:** `npx jest lib/zzR2_2.test.ts` in the scratch copy (real lookWithheld + buildNoticedCard):
ZZR22 all three arms answered, nothing refused | state: open | lookWithheld: false | withheldLine: null
ZZR22 trial register has not answered | state: unknown | lookWithheld: true | withheldLine: "While Pixel’s eating needs attention, her quiet-day counts aren’t shown — a run of ordinary days isn’t a sign she is well. ..."
ZZR22 meal read failed | state: unknown | lookWithheld: true | withheldLine: (same sentence)
app/insights/index.tsx:114: trialNotEating is null until the trial read is fresh for this pet, and :375 passes lookWithheld(...).

**The refuter said:** Patterns collapses 'unknown' into 'withheld' and the withheld branch states a positive not-eating sentence. The module's own header (lib/lookWithheld.ts:161-163) says the three-state split exists so Home never asserts that sentence on ignorance, and that Patterns fails closed on purpose; the counts being withheld is intended, the sentence's wording over an unknown is the gap. It over-warns, so nothing is dropped or softened.

**Fix:** Show no card while the eating facts are unknown, and the withheld sentence only when a refusal is on record. Risk: low.

### HOT8-7 · The strip's spoken label ignores a live check nothing supplies

tidiness · reproduced · harm none · felt by nobody · small payoff · small effort · measured · lens hot · `stripA11yLabel, StripContext`

**Where:** `lib/signalCopy.ts:3361`, `lib/signalCopy.ts:3248`, `lib/signalCopy.ts:3087`, `components/home/InsightCard.tsx:958`, `lib/signalCopy.ts:2076`

**Claim:** stripA11yLabel (lib/signalCopy.ts:3361) calls stripAskLine(finding) without its ctx argument, so the spoken label's ask ignores StripContext.catNoGoodMeal24h and StripContext.nowMs, which stripAskLine itself reads at line 3248.

**Who meets it:** Nobody could say.

**Evidence:** probe.ts: 'B visible ask with ctx = Call your vet | a11y with same ctx = Eating less than usual. Worth asking a vet. 2 days below the usual, 6 recent meals.' No owner meets it today because nothing fills the two fields: the only strip caller builds `const ctx: StripContext = { lastEpisodeIso }` (components/home/InsightCard.tsx:958) and calls `stripAskLine(cached.finding)` bare (963); `grep -rlE catNoGoodMeal24h --include=*.test.ts .` -> lib/tierChip.test.ts, lib/readCopy.test.ts, lib/incidentAskWords.test.ts, none of them a strip test. So the comment at 3240-3242 ('a cat meeting the live check wins over its card type') describes a wiring that does not exist on the strip (C-34: a header that claims a wiring is asserted or deleted). The same kind of gap one function over: bannerRankOf has nowMs in hand (2741) but safetyAskLevel takes no clock and reads Date.now() through intakeMeetsCatFloor's default (2056, 2076); lib/intakeCatFloor.test.ts:20-22 records the cost: 'Unpinned, this date-pinned fixture aged past 24 h on 2026-11-09 and the cat who ate well "two hours ago" read as floored'.

**The refuter's proof:** signalCopy.ts:3361 `const ask = stripAskLine(finding);` (no ctx); stripAskLine reads ctx.nowMs / ctx.catNoGoodMeal24h at 3248. components/home/InsightCard.tsx:963 also omits ctx.

**The refuter said:** The accessibility label calls without the context; the visible ask omits it too, so spoken and shown agree today.

**Fix:** Pass the context and test it, or delete the two unused fields and the comment. Risk: low.

## The 'visit booked' quiet line going wrong (3)

Class `care-quiet-error`

### HOTF1-1 · A months-long problem can be quieted again by each new booking

needs a ruling · reproduced · harm quiet-warning · felt by an owner · medium payoff · small effort · measured · lens hot · `quietWindowSpent`

**Where:** `supabase/functions/generate-signal/careState.ts:1417`, `supabase/functions/generate-signal/careState.ts:1452`, `supabase/functions/generate-signal/careState.ts:1695`, `supabase/functions/generate-signal/detection.ts:6099`, `supabase/functions/generate-signal/careState.test.ts:40`

**Claim:** The `fromDay` that EN9_CARE_STATE_STEP passes to quietWindowSpent at careState.ts:1452 is the day of the chronicity finding's firstOnsetIso (careState.ts:1417-1419), which detection.ts:6095-6099 computes as the first onset inside the last 56 days, not the first day of the course.

**Who meets it:** A cat has vomited weekly for four months; the owner never answered 'How did it go?' after a visit ten weeks ago, books another, and the card stops saying a visit is worth booking.

**Evidence:** Command: cd /home/user/project-nyx && TZ=UTC timeout 100 deno run --no-check --no-lock --cached-only --allow-read /tmp/claude-0/s/045139126834/scratchpad/audit/hot-followup-1/probe.ts (real runSignalPipeline, engines_v3_en9 on, one continuous 17-week weekly vomiting course, complete read, appointments unlinked and not cancelled). Output: `A. unanswered visit 40 days ago + booking in 5 days  -> {"firstOnsetIso":"2026-07-20T14:00:00.000Z","state":"raised","text":null}` and `B. unanswered visit 70 days ago + booking in 5 days  -> {"firstOnsetIso":"2026-07-20T14:00:00.000Z","state":"visit_booked","text":"A vet visit is booked for Sep 15. Worth mentioning Miso's vomiting."}` then `(same 17-week course in both; first episode on record: 2026-05-18T14:00:00.000Z )`. The only difference between A and B is the age of the spent visit; the reported first onset (Jul 20) is 52 days before the run, not the course's first day (May 18). The function's own docstring (careState.ts:1687-1688) says the window is spent by a visit "on or after the course's first day", and the file already warns against this exact substitution for the pair arm at careState.ts:780-781 ("never ⑦'s sliding first onset, which moves forward with its window"). The tests cannot see it: the default fixture at careState.test.ts:40 sets `firstOnsetIso: at(160)` beside `windowDays: 56`, a finding production cannot emit, and the ruling-A test (careState.test.ts:1242-1259) uses a visit 20 days ago.

**The refuter's proof:** Scratch probes appended to copies of detection.test.ts and careState.test.ts under /tmp/claude-0/s/045139126834/scratchpad/audit/refute/r2/repo, run with `deno test --lock=deno.lock --cached-only --allow-read=supabase/functions --filter ZZH1 ...`:
ZZH1 firstOnsetIso 2026-04-06T11:00:00.000Z daysAgo 54 windowDays 56 course really began daysAgo 120
ZZH1 past visit 20d ago unanswered + next booking, onset 55d -> raised
ZZH1 past visit 60d ago unanswered + next booking, onset 55d -> visit_booked
ZZH1 past visit 60d ago unanswered + next booking, onset 160d (true course start) -> raised
`grep -rn firstOnsetIso supabase/functions/generate-signal/*.ts` (non-test): only detection.ts:6300 writes it and careState.ts:1361 reads it; nothing rewrites it in between.

**The refuter said:** The real detectChronicity reports a 120-day course's first onset as 54 days ago (the filter at detection.ts:6094-6096 keeps onsets inside the 56-day window). With that onset the care step treats an unanswered visit 60 days back as before the course, so quietWindowSpent is false and the next booking quiets the concern again. The existing test fixture (careState.test.ts:40) uses firstOnsetIso at(160) beside windowDays 56, a value the engine cannot emit, which is why the suite does not see it.

**Fix:** Count the one quiet window from the course's real first day, and add a test built the way the engine really reports a long course; clinical logic, so it takes the adversarial pass. Risk: low.

### HOTF1-2 · A booking with no time can be read as the day before

needs a ruling · reproduced · harm quiet-warning · felt by an owner · small payoff · small effort · measured · lens hot · `datedAppointments`

**Where:** `supabase/functions/generate-signal/careState.ts:1641`, `supabase/functions/generate-signal/careState.ts:1651`, `supabase/functions/generate-signal/pipeline.ts:937`, `supabase/functions/generate-signal/index.ts:835`, `lib/vetVisits.ts:90`

**Claim:** datedAppointments (careState.ts:1635-1642) derives every booking's day with `localDayIndex(x.ms, tz)` where tz is `args.timezone`, and the care step runs when that zone is undefined because `careStepRuns` at pipeline.ts:937 does not test for one.

**Who meets it:** An owner books Friday's appointment without a time, and on Friday morning the card already says 'Thursday's visit. How did it go?'

**Evidence:** Same probe command as HOTF1-1 (calls the exported bookedVisitFor directly, runtime TZ=UTC as on Deno). Output: `C. Berlin no-time booking for Dec 20, run at 2026-12-20T09:00Z, timezone=Europe/Berlin -> {"on":"2026-12-20","appointmentId":"b","passed":false}`; `C. ... timezone=undefined (profile read failed) -> {"on":"2026-12-19","appointmentId":"b","passed":true}`; `C. ... timezone=America/New_York -> {"on":"2026-12-19","appointmentId":"b","passed":true}`; `D. Los Angeles 5pm Dec 20 booking, timezone=America/Los_Angeles -> {"on":"2026-12-20","appointmentId":"l","passed":false}`; `D. Los Angeles 5pm Dec 20 booking, timezone=undefined -> {"on":"2026-12-21","appointmentId":"l","passed":false}`. The no-time value is the phone's local midnight (lib/vetVisits.ts:58-108), so any reader in a zone west of the phone reads the previous day. A failed profile read only warns and continues with no zone (index.ts:835), and pipeline.ts:758 turns an empty zone into undefined. Read, not measured: because the 30-day horizon and the 7-day after-window (careState.ts:1653-1655) are day arithmetic on this value, each edge moves by the same one day, so in case D the ask returns a day late. The header at lib/vetVisits.ts:90-93 still says the blast radius is "a misprinted time on a booking rather than anything the record computes from", which stopped being true when the booked-visit quiet began reading the day.

**The refuter's proof:** Scratch probe appended to a copy of careState.test.ts, run with `TZ=UTC deno test ... --filter ZZH2` (owner in Sydney books Fri 9 Oct with no time; the phone stores local midnight = 2026-10-08T13:00Z):
ZZH2 tz= Australia/Sydney state= visit_booked bookedVisit.on= 2026-10-09 text= A vet visit is booked for Oct 9. Worth mentioning Nyx's vomiting.
ZZH2 tz= undefined state= visit_booked bookedVisit.on= 2026-10-08 text= A vet visit is booked for Oct 8. Worth mentioning Nyx's vomiting.
`grep -n careStepRuns supabase/functions/generate-signal/pipeline.ts` -> 937: const careStepRuns = !readIncomplete && careFacts !== null && en9On (no zone test). pipeline.ts:758: const timezone = rows.timezone || undefined. index.ts:835 only warns when the profile read fails.

**The refuter said:** With no zone, lib/utils.ts localDayIndex falls back to the process zone (UTC on the server), and the step still runs. A no-time booking from an owner east of UTC lands on the previous day, and the cached sentence names the wrong date. I rate the harm quiet-warning only by the letter: the quiet window's edges move by at most one day (it can start a day early, or for an evening booking west of UTC last a day longer); the main visible effect is a wrong date in an owner-facing line. It only applies while engines_v3_en9 is on, which I could not read from here.

**Fix:** When the server has no time zone for the owner, take no booking into account so the ask stays, and correct the phone-side comment. A date column that closes the rest is a migration of its own. Risk: low.

### HOTF1-3 · A cancelled visit keeps quieting the card until the phone reconnects

needs a ruling · reproduced · harm quiet-warning · felt by an owner · small payoff · medium effort · read from code · lens hot · `careStateQuietsAsk`

**Where:** `lib/careState.ts:35`, `lib/careState.ts:193`, `components/surfaces/signal/SignalRow.tsx:183`, `lib/vetVisits.ts:1805`, `lib/careAnswers.ts:115`, `lib/sync.ts:2823`

**Claim:** careStateQuietsAsk (lib/careState.ts:35-42) and bookedVisitRowLine (lib/careState.ts:193-212) decide the quiet row from the cached finding alone, and neither cancelVetAppointment (lib/vetVisits.ts:1805-1823) nor retractCareAnswer (lib/careAnswers.ts:115-134) starts a Signal rebuild or marks that cached row stale.

**Who meets it:** An owner cancels the vet visit with no signal, and Home still says 'Visit booked. Worth mentioning the vomiting' with no nudge to book one.

**Evidence:** `grep -n "cancelled_at\|retracts\|vet_appointments\|care_acknowledgements" lib/careState.ts lib/signalHomeLine.ts components/surfaces/signal/SignalRow.tsx components/surfaces/signal/BookedVisitLine.tsx hooks/useSignal.ts` returns one line, a comment (`lib/careState.ts:105:/** The signs a care answer may name: 082's CHECK on care_acknowledgements.symptom_type`): the draw path never looks at the local booking or answer. `grep -n "triggerSignalRegen" lib/vetVisits.ts lib/careAnswers.ts` returns nothing. `grep -rn "onAppointmentsChanged(" ... | grep -v test` shows the only listeners are app/vet-visits/index.tsx:356 and hooks/useVetReminders.ts:45. The rebuild is armed only once rows have landed (lib/sync.ts:2823 calls rebuildSignalsForBookings for `landed` ids; definition 2973-2981), and hooks/useSignal.ts (read 150-300) serves the cached row unchanged and keeps the last state when a rebuild fails. The server side of this case holds (see held): an unsent row makes the read incomplete and the step is skipped. So the gap is the cached row on the phone, for as long as the phone is offline or the push is refused. Not run on a device.

**The refuter's proof:** `awk 'NR>=1805&&NR<=1823' lib/vetVisits.ts | grep -i 'signal|regen|stale|bump'` -> no match; same over lib/careAnswers.ts:115-134 -> no match; `grep -n 'triggerSignalRegen|bumpSignalTick|markSignalStale|invalidateSignal' lib/vetVisits.ts lib/careAnswers.ts lib/careState.ts` -> no match.
`grep -rn onAppointmentsChanged app components lib hooks store` (non-test) -> only app/vet-visits/index.tsx:356 and hooks/useVetReminders.ts:45 listen; no Home or Signal listener.
`grep -rn 'bookedVisitRowLine|careStateQuietsAsk'` -> callers SignalRow.tsx:190, signalSafetySpeech.ts:35, signalHomeLine.ts:260, each passing only the cached finding.
The rebuild is armed only after the push lands: lib/sync.ts:2823 rebuildSignalsForBookings([...unsynced.filter((a) => landed.has(a.id))...]).

**The refuter said:** The static claim holds: both phone functions take only the cached finding, and neither the cancel nor the retraction touches the Signal cache or asks for a rebuild; the only thing cancelVetAppointment notifies is the visits list and the reminder planner. I found no local overlay that would hide a stale quiet row. How long the stale row actually stays on screen needs a device (offline, it is until the push lands and a rebuild succeeds). The ask stays hidden behind 'Visit booked' or 'your vet knows' after the owner has said otherwise, so quiet-warning.

**Fix:** When drawing the quiet line, check the phone's own copy for a cancelled booking or a taken-back answer and show the ask instead. This bends the written rule that the phone never works out a care state, so the PM rules first. Risk: medium.

## Sync that stalls, parks or overwrites entries (8)

Class `sync-stall`

### REL1-2 · A server outage can use up every queued entry's retries

needs a ruling · reproduced · harm quiet-warning · felt by an owner · medium payoff · small effort · measured · lens rel · `classifySyncFailure`

**Where:** `lib/syncQueue.ts:136`, `lib/syncQueue.ts:138`, `lib/sync.ts:902`, `lib/sync.ts:913`, `lib/sync.ts:449`

**Claim:** classifySyncFailure (lib/syncQueue.ts:138-146) returns 'rejected' for SQLSTATE 25006, 40P01, 40001 and 55P03, so pushRows (lib/sync.ts:902-917) re-sends each row of the batch singly and charges each one an attempt toward the 25 that park it.

**Who meets it:** The server was read-only for an afternoon; now the app says a pile of entries could not be saved and each must be reopened and saved by hand.

**Evidence:** Measured: `node --experimental-strip-types /tmp/claude-0/s/045139126834/scratchpad/audit/rel/upload_classify.mjs /home/user/project-nyx` imports lib/syncQueue.ts as shipped and prints `pg 25006 rejected`, `pg 40P01 rejected`, `pg 40001 rejected`, `pg 55P03 rejected`, `pg 57014 transient`, `MAX_SYNC_ATTEMPTS 25`.
Read: TRANSIENT_SQLSTATE_CLASSES is `['08', '53', '57']` (lib/syncQueue.ts:136); its comment says infrastructure "telling us to come back later ... must not spend its budget", which is what these four codes are (read-only transaction during a failover or a disk-full hold, deadlock, serialization failure, lock not available). None is about the row. On a non-transient batch error pushRows isolates (lib/sync.ts:908-917) and calls recordChildPushFailure per row; applyFailurePolicy adds one attempt and writes sync_error at 25 (lib/sync.ts:449-455). A parked row leaves the queue (`NOT_QUARANTINED_SQL`) and the only re-arms in the code are an owner edit of that row or a parent landing (`grep -n "sync_error = NULL" lib/sync.ts` shows markSynced 328/364, the three parent re-arms 735/792/847, and visit/booking tombstone adoption; nothing re-arms on a later healthy cycle). components/ui/SyncBanner.tsx tells the owner to "open one from History and save it again to retry".
Harm: a parked symptom entry is not on the server, and detection is server-side, so a finding built on it waits until the owner re-saves by hand. This needs about 25 push cycles inside one such incident; a single deadlock costs one attempt and is cleared by the next clean push.

**The refuter's proof:** node --experimental-strip-types /tmp/claude-0/s/045139126834/scratchpad/audit/refute/rel1_2.mjs (imports the real lib/syncQueue.ts):
  25006 => rejected
  40P01 => rejected
  40001 => rejected
  55P03 => rejected
  57014 => transient / 08006 => transient / 53300 => transient
  MAX_SYNC_ATTEMPTS 25
grep -n '25006|40P01|40001|55P03|read-only|deadlock' lib/syncQueue.ts lib/sync.ts lib/syncQueue.test.ts -> no hits. lib/sync.ts:902-917: a non-transient batch error re-sends each row singly and calls recordChildPushFailure; applyFailurePolicy (lib/sync.ts:449-455) does sync_attempts + 1 and sets sync_error at 25.

**The refuter said:** Could not refute: only classes 08/53/57 are exempt, so a read-only database, deadlock, serialization failure or lock timeout is charged per row. A row is charged only if its single re-send also fails, which a read-only database guarantees. A parked row leaves every queue (sync_error IS NULL filter) until the owner edits it, so it never reaches the server-built report or Signal.

**Fix:** Treat those four exact error codes as 'come back later', with tests. Risk: low.

### HOT6-1 · Photo uploads go ahead of doses and safety re-checks when reconnecting

needs a ruling · reproduced · harm quiet-warning · felt by an owner · medium payoff · small effort · read from code · lens hot · `pushAllQueues / drainVetVisitsQueue`

**Where:** `lib/sync.ts:6314`, `lib/sync.ts:6315`, `lib/sync.ts:2430-2485`, `lib/sync.ts:3118`, `lib/sync.ts:6354`, `lib/sync.ts:6359-6361`

**Claim:** pushAllQueues awaits syncPendingAttachments (up to 20 event-photo uploads) at line 6314 and drainVetVisitsQueue's inline vet-photo upload loop (up to 20 more, lines 2430-2485) before the vet documents, bookings, feeding, medication, dose, diet-trial, care-acknowledgement, vet-call and incident-floor queues, although the comment at 6359-6361 says serial uploads must never hold up the queues above, EN-4's re-checks among them.

**Who meets it:** An owner who logged a vomit with photos and a dose offline reconnects on a weak signal, and the dose and the re-check wait behind the photos.

**Evidence:** Read pushAllQueues 6294-6365. `sed -n '6294,6365p' lib/sync.ts | grep -nE 'await '` gives the order: ...syncPendingIntakeChecks, syncPendingAttachments (6314), syncPendingVetVisits (6315), syncPendingVetDocuments, syncPendingVetAppointments, syncPendingFeedingArrangements, syncPendingMedications, syncPendingMedicationAdministrations, syncPendingMedicationLabels, syncPendingDietTrials, syncPendingDietTrialFoods, syncPendingCareAcknowledgements, syncPendingVetCalls, serializeQueuePush('incident_floor_queue', ...) (6354), syncPendingNotificationPreferences, syncPendingFoodPhotos. Lines 6359-6361: "LAST on purpose: up to twenty serial uploads on a weak link must never hold up the queues above (EN-4's re-checks among them)". `sed -n '3118p'` -> `LIMIT 20` (event attachments); `sed -n '2435p'` -> `SELECT * FROM vet_visit_attachments WHERE synced = 0 AND ${NOT_QUARANTINED_SQL} LIMIT 20`, inside drainVetVisitsQueue, so the upload loop also holds the vet_visits serialize slot. The re-check itself needs no photo: supabase/functions/_shared/incident-analysis.ts:1384-1385 says floor-only mode reads no photo. Line 1120: "supabase-js sets no request timeout" (the unbounded-hang half is already CUL-743; the ordering is not). The harm is a delay of the re-check, not a dropped one; not timed on a device.

**The refuter's proof:** lib/sync.ts pushAllQueues: syncPendingAttachments@6314 and syncPendingVetVisits@6315 precede 11 other queues ending with incident_floor_queue@6354; comment at 6359-6361; both upload loops `LIMIT 20`, serial. lib/incidentFloorQueue.ts:133 also pushes directly at enqueue.

**The refuter said:** On the full-cycle/reconnect path the safety-floor queue waits behind serial photo uploads; the direct push at enqueue limits this to a delay on that path.

**Fix:** Move both photo upload loops to the end of the push cycle. Risk: medium.

### HOT6-5 · A background pull can briefly undo a just-saved edit

needs a ruling · plausible, not reproduced · harm data-loss · felt by an owner · small payoff · medium effort · read from code · lens hot · `judgedVersion / hydrate* upserts`

**Where:** `lib/sync.ts:4959-4976`, `lib/sync.ts:4202`, `lib/sync.ts:4563`, `lib/sync.ts:4739`, `lib/sync.ts:5115`, `lib/sync.ts:5316`, `lib/sync.ts:4385`, `lib/sync.ts:4620`, `lib/sync.ts:4633`

**Claim:** Of the fifteen hydrate upserts guarded by `WHERE <table>.synced = 1`, only vet_documents (4739), medications (5115) and diet_trials (5316) also require the local version the last-write-wins decision was made about, so the other twelve can write a fetched older row over a local edit that was pushed and marked synced between the decision read and the write.

**Who meets it:** An owner undoes an event while a pull is mid-flight and the event reappears until the next pull.

**Evidence:** `grep -nE '^\s+WHERE [a-z_]+\.synced = 1' lib/sync.ts` -> 15 lines: 4202, 4267, 4312, 4365, 4438, 4478, 4563, 4739, 4804, 4933, 5115, 5202, 5316, 5437, 5494. `grep -n 'judgedVersion(' lib/sync.ts` -> definition 4974, call sites 4751, 5125, 5335 only. The file states the hazard itself at 4963-4968: "A local write that lands in that gap, is pushed and is marked synced passes the `synced = 1` backstop, and the upsert then puts the fetched, OLDER row over it ... the course's next edit pushes it over the server's NULL." Fill statements likewise: `grep -n 'visitLinkFillGate(' lib/sync.ts` -> 5143, 5229, 5356 are version-gated; the fills at 4385 (weight_checks source), 4620 (vet_visits channel) and 4633 (vet_visits questions) check only `synced = 1`. Honest size: the window is the awaits inside one hydrator pass, and the next pull heals it unless the owner edits the row again first, in which case the whole-row push sends the stale columns up. I did not reproduce it; it is read from the code and the file's own CUL-2821 comment. For vet_visits the per-column push narrows what a later edit can send.

**The refuter's proof:** `grep -n "\.synced = 1" lib/sync.ts` -> 15 hydrate upserts (4202, 4267, 4312, 4365, 4438, 4478, 4563, 4739, 4804, 4933, 5115, 5202, 5316, 5437, 5494); only 4739, 5115, 5316 add `AND <t>.updated_at IS ?`; the code's own comment at 4959-4976 describes the race. Would settle it: a node:sqlite interleaving test where a local edit is pushed and marked synced between loadLocalRowMeta and the upsert.

**The refuter said:** Counts reproduce and the code is consistent with an older server snapshot overwriting a just-synced local edit on 12 tables, but the race was not reproduced.

**Fix:** Add the version check to the other twelve tables, events and vet visits first. Risk: medium.

### REL1-1 · One bad row can stop a whole table from syncing down to a phone

fix now · reproduced · harm none · felt by an owner · medium payoff · small effort · measured · lens rel · `hydrateMeals`

**Where:** `lib/sync.ts:4248`, `lib/sync.ts:4276`, `lib/sync.ts:5609`, `lib/localSchema.ts:48`, `lib/db.ts:680`

**Claim:** hydrateMeals writes its pulled rows in a loop with no per-row error handling (lib/sync.ts:4248-4275) and moves the watermark only after that loop (4276-4278), so one row whose local INSERT throws leaves every later row of that pull unwritten and the same pull repeats next cycle.

**Who meets it:** After one odd row, a good share of the meals and doses logged on one phone never show up on the partner's phone.

**Evidence:** Measured: `node /tmp/claude-0/s/045139126834/scratchpad/audit/rel/orphan_repro.mjs /home/user/project-nyx` builds events + meals from lib/localSchema.ts DDL with `PRAGMA foreign_keys = ON` (as lib/db.ts:680 sets), then runs the INSERT statement extracted verbatim from hydrateMeals over three rows in id order: m-a (parent event present), m-b (parent absent), m-c (parent present). Output: `threw: FOREIGN KEY constraint failed` / `meals written: [ 'm-a' ]`. m-c is never written.
Read: the only handler is runHydrationStep's per-TABLE try/catch (lib/sync.ts:5609-5615), whose own comment names the case ("a SQLite FK error on an orphan child") and says "the next trigger retries"; the retry re-pulls from the unmoved watermark, meets the same row in the same `order('id')` position (fetchAllRows, lib/sync.ts:972) and stops there again. `grep -n "try {\|} catch" lib/sync.ts | awk -F: '$1>=4161 && $1<=5520'` returns only 4575, 4579, 4583, 4585 (hydrateVetVisits), so none of the write loops catches per row. The same shape with a local FK to a parent: weight_checks (loop 4348, FK lib/localSchema.ts:63), looks (4422, :87), event_attachments (4505, :221), vet_visit_attachments (4664, :368), medication_administrations (5184, FK lib/medications.ts:116). Only meals was run; the others are read.
How a parentless child reaches a phone: migration 107's header says a row logged offline before it was applied kept the phone's stamp, "landed stamped T, below every other phone's watermark, and those phones never pulled it", and 107 has no backfill. A later rating on such a meal moves only meals.updated_at (lib/db.ts:1505 updates `meals` alone), so the other phone pulls the meal without ever having pulled its event. A photo added later to such an event does the same for event_attachments.
Harm is 'none' because the server still holds every row; what is lost is that phone's view. For medication_administrations that view includes doses the other person gave.

**The refuter's proof:** node /tmp/claude-0/s/045139126834/scratchpad/audit/refute/rel1_1.mjs (real BASE_SCHEMA_SQL from lib/localSchema.ts, PRAGMA foreign_keys=ON as lib/db.ts:680, the exact INSERT text lifted from hydrateMeals, three rows with the middle one's event absent, same no-try loop):
  try/catch inside hydrateMeals: false
  loop threw (caught only by runHydrationStep): FOREIGN KEY constraint failed
  meals written: [ 'm1' ] watermarkSet: false
awk on lib/sync.ts: 4248 `for (const m of toWrite) {` ... 4276-4278 advanceWatermark/setWatermark after the loop; 5609-5615 runHydrationStep is the only catch.

**The refuter said:** Could not refute: the loop has no per-row handling, a throwing INSERT leaves later rows unwritten and the watermark unmoved, so the same pull repeats. Caveat on the title only: I could not produce a meal that stays parentless (server FK guarantees the event exists and events hydrate first), so 'on every sync' needs a lasting local/server divergence. Harm none: nothing logged is lost and the server record, report and Signal are unaffected.

**Fix:** Catch per row in the six loops, skip and log the bad one, let the rest land. Risk: low.

### REL1-4 · Signing out during a background sync can warn of an unsaved entry

fix this quarter · reproduced · harm none · felt by an owner · small payoff · small effort · read from code · lens rel · `flushPendingForSignOut`

**Where:** `lib/sync.ts:6426`, `lib/sync.ts:6368`, `lib/sync.ts:6419`, `lib/session.ts:127`

**Claim:** flushPendingForSignOut returns without calling pushAllQueues whenever syncCycleInFlight is true (lib/sync.ts:6426), which includes the whole pull phase of syncNow after its one push pass has already finished (6371-6379).

**Who meets it:** An owner logs a meal, taps Sign out with full signal, and is warned an entry had not been saved.

**Evidence:** Read: syncNow sets the flag, runs pushAllQueues once, then hydrateFromCloud, reapStalePendingFoods, refreshFoodCache and refreshMedicationCache before clearing it (lib/sync.ts:6367-6383). A row written during those later steps is in no push pass. flushPendingForSignOut's first line is `if (syncCycleInFlight) return;` (6426), and flushForSignOut then counts what is still unsent and hands it to the UI (lib/session.ts:127-143). The comment above the function calls the result "a false warning" about rows the in-flight cycle "is about to drain" (6414-6417); for a row written after the push pass that is not so, the warning is true and avoidable. The same comment (6419-6424) says that since CUL-622 dropping the guard would only queue behind the running cycle, and gives as the remaining reason that "two cycles would each pull and reconcile"; the flush calls pushAllQueues only and never pulls. lib/pdf.ts's flushAndCount has the same shape through syncNow (count, syncNow, re-count), so a report built during a cycle's pull phase can warn of unsent entries the same way.
Harm is 'none' because the owner is asked before the wipe; the row is destroyed only if they confirm. Not run.

**The refuter's proof:** grep -n syncCycleInFlight lib/sync.ts:
  5807: let syncCycleInFlight = false;
  6368: if (syncCycleInFlight) return;   (syncNow)
  6369: syncCycleInFlight = true;
  6381: syncCycleInFlight = false;       (finally, after pushAllQueues, hydrateFromCloud, reapStalePendingFoods, refreshFoodCache, refreshMedicationCache)
  6426: if (syncCycleInFlight) return;   (flushPendingForSignOut)
grep flushPendingForSignOut: sole production caller lib/session.ts:127, result ignored.

**The refuter said:** Could not refute: the flag is held through the whole pull, so the flush is a no-op then. The comment above it (6413-6416) documents this as intended. Harm none in practice: flushForSignOut still counts pending rows afterwards and the Settings path warns; rows are only still pending mid-pull when their own immediate push failed, which the flush would not have fixed.

**Fix:** Have the flush wait for the running cycle, then push once. Risk: low.

### HOT6-8 · Four upload routines skip the signed-in check the others make

tidiness · reproduced · harm none · felt by nobody · small payoff · small effort · measured · lens hot · `drainVetVisitsQueue / drainVetDocumentsQueue / drainVetAppointmentsQueue / drainEventAttachmentsQueue`

**Where:** `lib/sync.ts:2220`, `lib/sync.ts:2516`, `lib/sync.ts:2650`, `lib/sync.ts:3086`, `lib/sync.ts:5038-5046`, `lib/syncQueue.ts:138-146`, `lib/sync.ts:2764`, `lib/sync.ts:6410`, `lib/sync.ts:1945`

**Claim:** drainVetVisitsQueue, drainVetDocumentsQueue, drainVetAppointmentsQueue (with drainVetAppointmentsOnce) and drainEventAttachmentsQueue never call supabase.auth.getSession() before sending, while the other top-level drains return early when there is no session.

**Who meets it:** Nobody could say.

**Evidence:** `for r in 2220,2486 2516,2622 2650,2981 3086,3153; do sed -n "${r}p" lib/sync.ts | grep -c getSession; done` -> 0, 0, 0, 0; controls: events drain 1619-1755 -> 3, medications 3533-3574 -> 1; `grep -c 'auth.getSession()' lib/sync.ts` -> 24. The file's own comment at 5039-5042: "supabase-js sends the anon key whenever its per-request `getSession()` comes back null: an involuntary sign-out ... or a refresh that fails retryably". Under the anon key a row upsert is refused by RLS; lib/syncQueue.ts classifies 42501 as 'rejected' (lines 138-146, 213-224), which spends one of MAX_SYNC_ATTEMPTS = 25 (syncQueue.ts:275). So a visit or booking queued during a dropped session burns attempts toward quarantine where an event waits untouched. Twenty-five cycles with a null session is unlikely, hence payoff 1; the point is that the check is copied per drain and four copies are missing.

**The refuter's proof:** script over lib/sync.ts function bodies: drainVetVisitsQueue (2220), drainVetDocumentsQueue (2516), drainVetAppointmentsQueue (2650, and Once 2764), drainEventAttachmentsQueue (3086) contain no `getSession`; I count 17 other drains that do (claim says fifteen).

**The refuter said:** The four drains named lack the session check; the count of the others differs slightly from the claim.

**Fix:** Add the same two-line check to the four routines, with a no-session test. Risk: low.

### REL1-5 · A photo storage keeps refusing is retried forever

tidiness · reproduced · harm none · felt by nobody · small payoff · medium effort · measured · lens rel · `classifyUploadFailure`

**Where:** `lib/syncQueue.ts:207`, `lib/sync.ts:3144`, `lib/sync.ts:2476`, `lib/sync.ts:2611`, `lib/sync.ts:3613`

**Claim:** classifyUploadFailure returns 'transient' for a Storage 401 or 403 (lib/syncQueue.ts:207), so the catch in drainEventAttachmentsQueue (lib/sync.ts:3144-3150) charges such a photo nothing and it holds one of that queue's 20 slots on every cycle for as long as Storage keeps refusing it.

**Who meets it:** Nobody could say.

**Evidence:** Measured: the same script as REL1-2 prints `storage 401 transient`, `storage 403 transient`, `storage 400 rejected`, `storage 413 terminal`. applyFailurePolicy returns at once on 'transient' (lib/sync.ts:431). The pending read is `... LIMIT 20` with no ORDER BY (3111-3120), and the vet attachment loop (catch at 2476-2483) and drainVetDocumentsQueue (catch at 2611-2619) use the same classifier.
Read: the capture-photo queue's own header names this exact case, "Storage would refuse it with a 403, which reads as transient and would retry for ever, so it is parked here as terminal" (lib/sync.ts:3613-3616), and parks rows that are not this account's before uploading (3739-3743). The three older object queues have no such step. The bucket's owner policies key on the `{pet_id}/` path prefix being one of the caller's pets (supabase/migrations/025_event_attachments_access_hardening.sql:96-150), so a permanent refusal needs a row whose pet is not this account's: a sign-out wipe that failed, or a pet removed elsewhere with photos still queued here. It takes 20 such rows to stop the queue outright; each one alone only wastes an upload per cycle. Whether Storage answers a policy refusal with HTTP 403 or 400 was not checked against the live service; at 400 the row is 'rejected' and parks after 25.

**The refuter's proof:** node --experimental-strip-types /tmp/claude-0/s/045139126834/scratchpad/audit/refute/rel1_2.mjs (real classifyUploadFailure):
  storage 401 => transient
  storage 403 => transient
  storage 404 => rejected
  storage 413 => terminal
lib/sync.ts:493 recordUploadFailure -> applyFailurePolicy, whose first line is `if (failure === 'transient') return;`. Queue read at 3113-3117 is `... LIMIT 20` with no ORDER BY. The repo says the same at lib/sync.ts:3614-3616: `Storage would refuse it with a 403, which reads as transient and would retry for ever`.

**The refuter said:** Could not refute the code path. Not settled from here: whether production Storage answers a policy refusal with HTTP 403 or the older HTTP 400 (which would be 'rejected' and charged); storage-js 2.105.4 sets status from the HTTP response. Harm none: one refused photo wastes a slot; nothing logged is lost and no warning is affected unless 20 such rows fill the window.

**Fix:** Park photos whose pet is not this account's before uploading, as a newer queue does. Risk: low.

### REL2-4 · Two saves at the same instant can undo one of them

raised before · reproduced · harm data-loss · felt by an owner · medium payoff · medium effort · measured · lens rel · `sealTransactionsAgainstWipe`

**Where:** `lib/db.ts:85-96`, `lib/db.ts:100-114`, `lib/incidentFloorQueue.ts:106-125`, `lib/meals.ts:100`, `lib/sync.ts:5409`, `lib/weight.ts:130`, `lib/medicationDose.ts:164`, `lib/incidentFloorQueue.ts:114`, `lib/simpleEvent.ts:137`, `lib/db.ts:1253`

**Claim:** The withTransactionAsync wrapper installed at lib/db.ts:85 waits only for a sign-out wipe and not for other open transactions, and runOwingCheck begins a transaction and falls back on a refused BEGIN, after expo-sqlite has already issued a ROLLBACK on the shared connection.

**Who meets it:** An owner changes how much of a meal was eaten, logs a vomit or taps Undo just as a background pull runs; the change the app called saved is gone, or she is told 'Couldn't save that' over a meal that half saved and logs it twice.

**Evidence:** The code says it itself: `sed -n 100,114p lib/db.ts` -> 'a writer that tries and falls back to riding the open transaction (the shape `runOwingCheck` takes) has already rolled back whatever it collided with' and 'a writer that does not wait can still BEGIN into it and roll it back (the class this row did not fix)'. expo-sqlite: node_modules/expo-sqlite/src/SQLiteDatabase.ts:140-154 (BEGIN, task, COMMIT; any throw -> ROLLBACK). Reproduced by hand on one node:sqlite connection with those semantics, `node /tmp/claude-0/s/045139126834/scratchpad/audit/rel/tx-demo.mjs`: 'A: second BEGIN: cannot start a transaction within a transaction / events after the refused BEGIN was "rolled back": 1 (the new event is gone) / insertMeal child INSERT: FOREIGN KEY constraint failed / insertMeal COMMIT: cannot commit - no transaction is active / orphan floor markers left behind: 1' and 'B: owner rating write resolved with changes = 1 / pull statement threw: NOT NULL constraint failed: diet_trial_foods.role / rating after the pull rolled back: null'. Case A fails loudly for the victim; case B is the silent one. Spread: `grep -rn '\.withTransactionAsync(' --include=*.ts --include=*.tsx app lib components hooks store | grep -v '\.test\.' | grep -v 'database.withTransactionAsync = \|runTransaction' | wc -l` -> 23 (one of them is the call inside withOwnTransactionAsync itself), against `grep -rn 'withOwnTransactionAsync(' ... | grep -v '\.test\.' | wc -l` -> 3 (the definition plus two callers). Not measured: how often two writers overlap on a device; the windows are milliseconds wide.

**The refuter's proof:** /tmp/claude-0/s/045139126834/scratchpad/audit/refute/run.sh rel2_4.rtest.ts (real runOwingCheck from lib/incidentFloorQueue.ts over node:sqlite, through expo-sqlite's withTransactionAsync body copied from node_modules/expo-sqlite/src/SQLiteDatabase.ts:140-154):
  RESULT B=ok; A rejected: cannot commit - no transaction is active; rows=["A-row-2","B-marker","B-write"]
A's first row was rolled back by B's refused BEGIN, A's second row autocommitted.
grep: 21 raw `.withTransactionAsync(` openers in lib (meals.ts, sync.ts:5409, vetVisits.ts x6, ...) against 3 withOwnTransactionAsync callers. lib/db.ts:98-110 states the same class and calls it `the class this row did not fix`.

**The refuter said:** Could not refute: the seal at db.ts:85 only waits on wipeInProgress, and the repo's own comment describes this rollback. An 'atomic' pair can be left half-written, or fully written while its caller is told it failed (a retry then duplicates). runOwingCheck itself is reached only when engines_v3_en4 and en3 are allowlisted, but two raw openers colliding do the same without the flag.

**Fix:** Make every transaction wait its turn in the one shared wrapper, starting with the writer built to collide; then run plain logs and Undo through the same queue so a single write cannot ride inside another's transaction. Risk: medium.

## Failures that tell nobody (16)

Class `swallowed-error`

### REL2-3 · A second watcher on one photo read crashes and leaves no fallback

needs a ruling · reproduced · harm quiet-warning · felt by an owner · medium payoff · small effort · measured · lens rel · `watchAnalysisRow`

**Where:** `lib/analysis.ts:344-361`, `lib/analysis.ts:363-366`, `lib/analysis.ts:115-130`, `lib/analysis.ts:103`, `components/event/VomitAnalysisSection.tsx:435-440`, `components/surfaces/home/TodayCard.tsx:316-317`, `components/historyV2/HistoryList.tsx:534-535`

**Claim:** watchAnalysisRow opens its realtime channel under the fixed name `event_ai_analysis:${eventId}` outside any try, so a second call for the same event while the first channel is joining or joined throws before the fallback timers at lines 363-366 are set.

**Who meets it:** An owner opens a vomit record on a weak connection and the screen keeps saying it is working with nothing set to stop it.

**Evidence:** `node /tmp/claude-0/s/045139126834/scratchpad/audit/rel/realtime-demo.cjs` (the repo's own @supabase/supabase-js, two calls shaped like lines 344-361 on one topic) printed: `first watch opened; channels held by the client: 1` then ``second watch threw: cannot add `postgres_changes` callbacks for realtime:event_ai_analysis:11111111-1111-1111-1111-111111111111 after `subscribe()`.`` Source of the behaviour: node_modules/@supabase/realtime-js/src/RealtimeClient.ts:469-482 (channel(topic) returns the existing channel) and RealtimeChannel.ts:715-732 (on() throws when joined or joining). One concrete path, read not run: components/event/VomitAnalysisSection.tsx start() awaits triggerVomitAnalysis, whose `finally` awaits landChain (lib/analysis.ts:188-192); landChain line 103 `if ((invoked || threw) && outcome === 'failed') watchUntilCopied(eventId);` opens the channel; start() then calls beginWatch() (line 437), the second open. start() is unawaited at line 483, so the throw is an unhandled rejection after `setWorking(true)`. `liveWatches.add(finish)` at lib/analysis.ts:312 has already run, so a dead entry is left behind. Other independent openers: `grep -rn 'watchAnalysisRow('` (non-test) -> lib/analysis.ts:119, components/event/StoolAnalysisSection.tsx:391, components/event/VomitAnalysisSection.tsx:437, components/surfaces/home/TodayCard.tsx:317, components/historyV2/HistoryList.tsx:535; Home and History each watch every `pending` row in the phone's copy from a useEffect, and `grep -rn ErrorBoundary app components | grep -v .test. | wc -l` -> 0. Not measured: how often two openers are live for one event; I did not find what writes a `pending` row in the current server pipeline, so the Home plus History case is unproven. No test in lib/analysis.test.ts opens two watches on one event.

**The refuter's proof:** node /tmp/claude-0/s/045139126834/scratchpad/audit/refute/rel2_3.cjs (installed @supabase/supabase-js / realtime-js 2.105.4, same channel().on('postgres_changes').subscribe() chain as lib/analysis.ts:344-361):
  first watch opened; channel state: joining
  second watch THREW: cannot add `postgres_changes` callbacks for realtime:event_ai_analysis:ev1 after `subscribe()`.
  a different event opens fine
node_modules/@supabase/realtime-js/dist/main/RealtimeClient.js:343-354 returns the existing channel for a topic; RealtimeChannel.js:389-395 throws in on() while joined or joining.
grep 'watchAnalysisRow(' -> five callers (Vomit/StoolAnalysisSection, TodayCard:317, HistoryList:535, analysis.ts:119), none in a try and none deduped across each other.

**The refuter said:** Could not refute: the topic name is fixed per event, the client hands back the same channel, and the second .on() throws before the fallback timers at 363-366 are pushed. Home's Today card and the History list each watch every pending row and both tabs stay mounted. Not shown from here: how often the server leaves a row pending on a real device. The second opener gets no realtime and no timers, so a landed read is not drawn there.

**Fix:** Give each watch its own channel name and set the timers before opening it. Risk: low.

### HOT5-3 · A failed cleanup can leave Home showing the older, calmer Signal

needs a ruling · reproduced · harm quiet-warning · felt by an owner · medium payoff · small effort · read from code · lens hot · `handler`

**Where:** `supabase/functions/generate-signal/index.ts:1004`, `supabase/functions/generate-signal/index.ts:934`, `lib/signal.ts:798`, `supabase/migrations/005_ai_signals.sql:8`

**Claim:** supabase/functions/generate-signal/index.ts:1004 awaits the ai_signals delete without reading its error, the table has no unique constraint on pet_id, and both readers (index.ts:934 and lib/signal.ts:798) take the row with the latest expires_at, so a failed delete followed by a successful insert of a one-hour incomplete-read row leaves the older 24-hour row as the one served.

**Who meets it:** An owner logs a vomit on a patchy connection and Home keeps the earlier calm Signal until the next rebuild.

**Evidence:** index.ts:1004 is `await supabase.from('ai_signals').delete().eq('pet_id', petId)` (no destructured error; supabase-js returns errors, it does not throw them), followed at 1005 by the insert whose error IS read (1024). `grep -n "order('expires_at'" lib/signal.ts supabase/functions/generate-signal/index.ts` -> lib/signal.ts:798 and index.ts:934, both descending, limit 1. 005_ai_signals.sql: `expires_at ... DEFAULT (NOW() + INTERVAL '24 hours')`, index on (pet_id, expires_at DESC), no UNIQUE (grep for unique over the ai_signals migrations: none). incompleteReadExpiry (index.ts:181-186) sets now + 1 hour for an incomplete read, which sorts before any 24-hour row less than 23 hours old. lib/signal.ts:788 comments 'at most one row', which holds only while the delete succeeds. Not reproduced against a database; no test covers the delete (the handler is not test-driven, HOT5-2).

**The refuter's proof:** index.ts:1004 `await supabase.from('ai_signals').delete().eq('pet_id', petId)` with the result unread; grep of migrations 005/015/017/018/075/080/098/127 -> no UNIQUE on pet_id; readers order by expires_at desc limit 1 (index.ts:934, lib/signal.ts:798); incompleteReadExpiry gives 1 h vs 24 h default. Fault not injected.

**The refuter said:** Code facts reproduce: a failed delete is silent and a surviving older row with a later expiry would be the one read. The failure itself was not forced.

**Fix:** Read the delete's error and stop before the insert, as the insert already does. Risk: low.

### DAT1-1-1 · A failed lookup is read as 'no earlier vomits', so no escalation

needs a ruling · reproduced · harm quiet-warning · felt by an owner · medium payoff · small effort · read from code · lens data · `assembleContext / assembleEn7Context`

**Where:** `supabase/functions/analyze-vomit/index.ts:889`, `supabase/functions/analyze-vomit/index.ts:890`, `supabase/functions/analyze-stool/index.ts:839`, `supabase/functions/analyze-stool/index.ts:851`, `supabase/functions/analyze-stool/index.ts:913`

**Claim:** In analyze-vomit assembleContext the results vomitsRes, anchoredVomitsRes and lethargyRes are read as `(res.data ?? [])` with their `.error` never inspected, and analyze-stool's two context builders do the same for the loose-stool, vomit and lethargy reads.

**Who meets it:** An owner logs a third vomit of the day while one database read hiccups, and the read comes back as an ordinary 'monitor'.

**Evidence:** Command: awk 'NR>=802 && NR<=931 && /\.error|failed\(|throw/' supabase/functions/analyze-vomit/index.ts -> only lines 902, 907, 912: `const failed = ...`, `const mealsFailed = failed(mealEventsRes) || failed(anchoredMealsRes) || failed(arrangementsRes)`, and the answers read. vomitsRes / lethargyRes never appear in a failure check (grep -n 'vomitsRes\|lethargyRes' shows only 833, 889, 890 in assembleContext). Same awk over analyze-stool/index.ts lines 792-920 prints nothing at all: no error check in either stool context builder (lines 839, 851-852, 912-915 all `(x.data ?? [])`). The file's own comment at 893-901 says the fallback 'reads the same failed read the way it always has', and the sibling readFloorRows (938-965) throws on the same reads because 'a floor over rows it could not see would read absence as calm'. _shared/incident-analysis.ts:2419-2424 names these flags as what 'guarantees a capped / flagged-off incident still escalates'. supabase-js returns {data:null,error} on a failed request rather than throwing. Not measured in production: no 5xx in the week, so no known occurrence.

**The refuter's proof:** deno run --lock=<scratch copy> --cached-only --allow-read --allow-env /tmp/claude-0/s/045139126834/scratchpad/audit/refute/dat1/ctx_fail_test.ts  (drives the real STOOL_DESCRIPTOR / VOMIT_DESCRIPTOR computeContextualFlags over a fake client; same record, once answering, once every read returning {data:null,error:{code:'57014'}})
  analyze-stool | reads answer | ["repeated_loose_stool","concurrent_vomiting","concurrent_lethargy"]
  analyze-stool | reads FAIL  | []
  analyze-vomit | reads answer | ["repeated_vomiting","concurrent_lethargy"]
  analyze-vomit | reads FAIL  | []
Same result with engines_v3_en3 on (the EN-7 builder, line 913).
grep -n -E 'vomitsRes|anchoredVomitsRes|lethargyRes|failed\(|\.error' on both files: analyze-vomit 889-890 read `.data ?? []`; `failed()` (907, 912) covers only the meal, arrangement and answer reads; analyze-stool has no `.error` read at all (839, 851, 852, 913-915).

**The refuter said:** Could not refute. No throw, no wrapper, no guard: a context read that errors yields zero contextual flags and no exception, in both functions and both stool builders. The vomit file's own comment calls it a stated blind spot. Only the EN-4 floor reads (line 963) throw on error. Line numbers match.

**Fix:** Stop with an error when any of those reads fails, so the incident is retried instead of completed blind. Risk: medium.

### RELF2-1 · The 'when to call the vet' sheet can list not eating as unmet after a failed read

needs a ruling · reproduced · harm quiet-warning · felt by an owner · small payoff · small effort · measured · lens rel · `composeEmergencyRead / doorRecordRefusal`

**Where:** `lib/emergencyDoorRead.ts:26`, `lib/lookWithheld.ts:202`, `components/surfaces/home/LookHeader.tsx:415`, `components/home/SignalZone.tsx:803`

**Claim:** composeEmergencyRead returns status 'ready' with refusedRecently false whenever the withheld facts are null or carry null arms, so a failed or not-yet-landed record-local intake read prints 'Not eating for a day' as an unmet conditional instead of failing closed.

**Who meets it:** A cat has refused two bowls, the phone's meal read errors, and the 'When to call the vet' sheet lists 'Not eating for a day' as not yet met where it would otherwise say to call today.

**Evidence:** Scratch test outside the repo (/tmp/claude-0/s/045139126834/scratchpad/audit/rel-followup-2/door.scratch.test.ts), real functions, lib/db stubbed so the door's events query answers and every meal/arrangement query throws. Command: `npx jest --roots /home/user/project-nyx/lib --roots <scratch> --testMatch '**/door.scratch.test.ts' --rootDir /home/user/project-nyx --modulePaths /home/user/project-nyx/node_modules`. Output: `FACTS {"petId":"pet-1","serverIntakeDecline":null,"trialNotEating":false,"recentQualifyingMeals":null}` / `CARD lookWithheldState = unknown` / `DOOR doorRecordRefusal = false` / `SIGNAL-FOOT read = {"status":"ready","facts":{"refusedRecently":false,...}}` / `SIGNAL-FOOT label = When to call the vet ›` / `SHEET imperative = null | thresholds = ["Subdued and not eating a full meal in 24 hours","Subdued and vomiting","Subdued and hiding","Not eating for a day"]` / `LOOKHEADER pending resting read = {"status":"ready",...refusedRecently:false}`. The behaviour is deliberate and pinned (lib/emergencyDoorRead.test.ts:32 and :55-57, lib/lookWithheld.test.ts:199-201; reasoning at lib/lookEmergencyFacts.ts:123-127, T-20). It contradicts two statements in the same code: lib/lookEmergency.ts:18-26 (an unanswered read shows the imperative and no thresholds 'because we cannot say which of them are unmet either') and lib/lookWithheld.ts:187-188 (CUL-1372: 'the door must not read calmer than the card that sent the owner there'). The sibling read already fails closed: loadEmergencyFacts returns null on error (lib/lookEmergencyFacts.ts:81-86) and the sheet prints the imperative alone. Reach: persistent only when a local meals / meal-components / feeding_arrangements read throws while the events read works (rare, not measurable here); the pending case exists only on LookHeader's door between a pet switch and the read landing (resting is null, LookHeader.tsx:247 and :422) and corrects itself when the read lands. loadLookWithheldFacts never rejects (both arms are caught at lib/lookWithheld.ts:339-342 and :376-379), so the catches at emergencyDoorRead.ts:37 and LookHeader.tsx:256 cannot fire. `grep -c -i 'sentry|bugsnag|crashlytics' package.json` prints 0, so the console.warn is the only record of a failed read.

**The refuter's proof:** `npx jest lib/zzR2_1.test.ts` in the scratch copy (real composeEmergencyRead + resolveEmergencyDoor):
ZZR21 withheld facts null (read failed / not landed) -> {"status":"ready","facts":{"refusedRecently":false,...}} | imperative: null | thresholds: ["Subdued and not eating a full meal in 24 hours","Subdued and vomiting","Subdued and hiding","Not eating for a day"]
ZZR21 both arms null -> same output
ZZR21 for contrast, the fail-closed page (facts null) -> imperative: Call your vet today. | thresholds: []

**The refuter said:** The behaviour is as claimed, but it is a documented ruling rather than an oversight: lib/lookEmergencyFacts.ts:123-127 and lib/lookWithheld.ts:193-197 say every arm on the door is 'a positive fact or nothing' (T-20), and lib/lookWithheld.test.ts:177 pins it. It does sit against the same file's rule that 'a database error must never quietly become a reassuring conditional' (lookEmergencyFacts.ts:57-59). When the intake read fails for an animal that is refusing, the sheet prints the conditional instead of 'Call your vet today', which is softer than the record warrants. Changing it is a clinical call for the PM.

**Fix:** A clinical brief for the PM first: when the eating read did not answer, have the sheet fail closed as it already does for a failed events read. About ten lines and two tests. Risk: medium.

### REL2-1 · A photo removed offline can stay on the server and in the vet report

needs a ruling · reproduced · harm leak · felt by an owner · medium payoff · medium effort · read from code · lens rel · `detachEventAttachment`

**Where:** `lib/attachments.ts:56-74`, `lib/db.ts:1546`, `app/event/[id].tsx:683-695`, `supabase/functions/generate-report/index.ts:1721`

**Claim:** detachEventAttachment hard-deletes the local event_attachments row and then calls Storage remove and the remote row delete without reading either call's returned `error`, and nothing local records that the server half is still owed.

**Who meets it:** An owner with no signal removes a photo and sees it go, but the next vet report for that pet can still include it.

**Evidence:** `sed -n 56,74p lib/attachments.ts` shows `await deleteEventAttachmentLocal(att.id);` then `try { await supabase.storage.from(EVENT_ATTACHMENT_BUCKET).remove([att.storage_path]); } catch { ... }` and `try { await supabase.from('event_attachments').delete().eq('id', att.id); } catch { // Same. }` with neither result assigned. The two clients resolve errors instead of throwing, so the catches see nothing on an offline or refused call: node_modules/@supabase/storage-js/src/lib/common/BaseApiClient.ts:88-103 (`handleOperation` returns `{ data: null, error }`) and node_modules/@supabase/postgrest-js/src/PostgrestBuilder.ts:372 (fetch errors folded into the result). `sed -n 1546p lib/db.ts` -> `await db.runAsync('DELETE FROM event_attachments WHERE id = ?', [attachmentId]);` so the local row is gone and no queue row holds the intent. app/event/[id].tsx:686-695 says 'Could not remove' only when the call throws, which only the local half can do. `grep -n "from('event_attachments')" supabase/functions/generate-report/index.ts` -> `1721: supabase.from('event_attachments').select('id, event_id, storage_path, mime_type, sort_order', { count: 'exact' })` (the report lists whatever server rows remain). The same file already has the other order: `grep -n purgeRemovedAttachment lib/attachments.ts` -> line 209, which does the server first and keeps the local row as the retry. Not measured: how often a remove happens offline.

**The refuter's proof:** /tmp/claude-0/s/045139126834/scratchpad/audit/refute/run.sh rel2_1.rtest.ts (real lib/attachments.ts; Storage remove and row delete both RESOLVE {error} as supabase-js does; getDb mocked to throw if any local write is attempted):
  Tests: 1 passed -- detachEventAttachment resolves undefined, local delete called once, no console.warn/error, no local write.
lib/attachments.ts:64-73: both awaits discard the returned value; only a thrown error is caught. lib/db.ts:1546 is a hard DELETE of the local row.

**The refuter said:** Could not refute: supabase-js returns errors rather than throwing, neither is read, and the local row is already hard-deleted so nothing owes the server half. The file's own comment says the surviving remote row is re-inserted on the next pull. generate-report/index.ts:1721 lists event_attachments by pet, so a photo the owner removed offline can still be embedded in the report they share. I rate that a leak, with the nuance that it is the owner's own report.

**Fix:** Read both results and keep a local 'removal owed' marker the next sync retries. Risk: medium.

### REL2-7 · A corrected photo read can leave old chips on Home and History

needs a ruling · reproduced · harm quiet-warning · felt by an owner · small payoff · small effort · read from code · lens rel · `writeFieldEdit`

**Where:** `lib/analysis.ts:566`, `lib/analysis.ts:103`

**Claim:** writeFieldEdit calls `void refreshReadCopyOutcome(eventId)` and discards the outcome, so a 'failed' refresh after a successful server write starts no watch and no retry.

**Who meets it:** An owner corrects a read to say there was blood, and Home and History keep the old read until the next sync.

**Evidence:** `sed -n 560,572p lib/analysis.ts` -> after the update returns rows: `void refreshReadCopyOutcome(eventId);` then `void rebuildSignalForRead(eventId);` then `return { outcome: 'written', error: null };`. The landing path in the same file treats the same outcome as worth chasing: line 103 `if ((invoked || threw) && outcome === 'failed') watchUntilCopied(eventId);`, and its comment says the next sync cycle 'can be hours with the app open'. The Signal rebuild on the next line is separate and still runs, so the Signal card is not affected; the stale surface is the per-incident chip drawn from the copy. Not measured: how often the refresh fails right after a successful write.

**The refuter's proof:** grep -rn refreshReadCopyOutcome lib components app hooks (non-test):
  lib/analysis.ts:33   return await refreshReadCopyOutcome(eventId);
  lib/analysis.ts:566  void refreshReadCopyOutcome(eventId);
  lib/sync.ts:5762     return (await refreshReadCopyOutcome(eventId)) === 'changed';
  lib/incidentFloorArrival.ts:49  if ((await refreshReadCopyOutcome(id)) === 'changed') moved = true;
Line 566 is the only caller that discards the outcome; the watch that retries a failed copy is at analysis.ts:103 (`if ((invoked || threw) && outcome === 'failed') watchUntilCopied(eventId)`), reached only from landChain.

**The refuter said:** Could not refute: after a saved edit a 'failed' copy refresh starts no watch, and a 'changed' one does not tell Home either. The comment at 536-539 says an edit can raise every list chip to the floor (blood corrected to fresh red), so the phone's chips stay on the old value until the next sync pull. The server row and the Signal rebuild are unaffected.

**Fix:** Start the existing retry watch when the refresh fails. Risk: low.

### REL3-4 · One failed storage read can erase the trial warning ledger

needs a ruling · reproduced · harm quiet-warning · felt by an owner · small payoff · small effort · read from code · lens rel · `readHeadsUpLedger / readSpentBy`

**Where:** `lib/trialContaminant.ts:1243`, `lib/trialContaminant.ts:1279`, `lib/trialContaminant.ts:1361`, `lib/trialContaminant.ts:1386`

**Claim:** When `AsyncStorage.getItem` throws, `readHeadsUpLedger` (1243-1245) and `readSpentBy` (1279-1281) cache `{}` as the loaded store, and the next `recordLedgerEntry` (1376-1386) or `writeSpentBy` (1361, 1285-1288) persists that mirror plus one entry over the stored key, erasing every other entry.

**Who meets it:** An owner on a diet trial is re-warned about foods already flagged, and a food later taken out of a bowl does not get its warning back.

**Evidence:** lib/trialContaminant.ts:1232 `if (headsUpLedger) return headsUpLedger;` and 1243-1245 `catch { headsUpLedger = {}; }`: `{}` is truthy, so the failed read is the session's ledger. 1376 `const merged = { ...headsUpLedger, [trialId]: [...existing, foodId] }` then 1386 `setItem(HEADS_UP_KEY, JSON.stringify(headsUpLedger))`. Same shape for `spentBy` at 1272, 1279-1281, 1358-1361. The ledger half errs loud (repeat heads-ups); the `spentBy` half errs quiet: `forgetFlagsSpentByEvent` (1470-1479) finds no owner for the food, so it stays spent. The three sibling stores were fixed for exactly this under CUL-2975: `grep -c "answered" lib/trialContaminant.ts lib/visitPaperwork.ts lib/visitDayPlan.ts lib/visitHeldSwitch.ts` -> 2, 8, 9, 8, and the two in trialContaminant.ts (lines 222, 1111) are prose, not the store shape. Line 1435 names CUL-2099 for a mirror ahead of a failed WRITE; a failed READ is not that case. The chain needs a storage read to throw, which was not measured.

**The refuter's proof:** jest /tmp/claude-0/s/045139126834/scratchpad/audit/refute/jest/rel3_4.rtest.ts (real lib/trialContaminant.ts, a controllable AsyncStorage):
  REL3-4a ledger on disk after: {"t3":["fX"]}   (was {t1:[f1,f2], t2:[f9]}; one getItem throw, then one record)
  REL3-4b attribution on disk after: {"t1\u001ff2":"ev2"}   (was {t1␟f1: ev1})
  REL3-4b f1 still counted as already warned: true   (after forgetFlagsSpentByEvent('ev1', []))
  Tests: 2 passed.

**The refuter said:** Could not refute: both readers cache {} on a throw and the next write persists it. Erasing the ledger only causes extra heads-ups (the loud direction). Erasing the attribution map is the quiet one: a food later taken out of its bowl is not given back, so its real off-trial feeding gets no heads-up. It needs AsyncStorage.getItem to throw once, which I could only inject, not observe.

**Fix:** Use the 'did the read answer' pattern its three sibling stores already have. Risk: low.

### TSTF4-7 · When Ask breaks, its 'can't answer' reply drops the live safety warning

needs a ruling · reproduced · harm quiet-warning · felt by an owner · small payoff · small effort · read from code · lens test · `handler`

**Where:** `supabase/functions/ask/index.ts:1203`, `supabase/functions/ask/index.ts:335`, `supabase/functions/ask/index.ts:1148`, `supabase/functions/ask/index.ts:163`, `supabase/functions/ask/index.ts:1171`

**Claim:** The catch-all at supabase/functions/ask/index.ts:1203 returns `buildDeflection('llm_unavailable', 'your pet')` with no safetyLead, while the consent-off deflection (line 163) and the incomplete-pull deflection (line 1171) attach the engine's live safety finding.

**Who meets it:** An owner whose cat has a live 'call your vet today' finding asks a question while the model service returns a broken reply, and sees 'can't answer right now' with no safety card above it.

**Evidence:** Read: buildDeflection sets `safetyLead: null` (answer.ts:1491); the handler adds the lead only at index.ts:1184 (`withSafetyLead(loopBody, ctx)`), which a throw skips. Three ways to reach the catch after the pet is known: `await res.json()` at index.ts:335 sits outside the try that ends at line 330; fetchContext throws on a diet_trials read error (index.ts:855); any tool executor that throws. The missing-API-key branch at 1148 likewise returns a bare deflection. Measured for the first route: a scratch test stubbing fetch with a 200 whose body is '<html>upstream error</html>' printed `PROBE3 threw: SyntaxError` from runAskLoop. The comment at index.ts:503-505 states the intent: the safety finding is attached 'on EVERY model-path response, deflections included'. No model text is returned on any of these paths; the loss is the lead. A helper for exactly this already exists and never throws (cachedSafetyLead, index.ts:168, used by the consent paths). `grep -n safetyLead ask/index.test.ts` shows tests for the consent and incomplete-pull leads only (lines 42, 135, 200). The same finding still shows on Home's Signal; this is about the Ask surface alone.

**The refuter's proof:** `deno run --cached-only --allow-read --allow-env --allow-net tst7.ts` (scratch; real runAskLoop with fetch stubbed to a 200 whose body is not JSON):
runAskLoop THREW -> SyntaxError Unexpected token '<', "<html>bad "... is not valid JSON => handler catch-all (index.ts:1199-1204)
catch-all body safetyLead = null | headline = "I couldn't answer that just now."
fetch-reject path outcome = llm_unavailable (returns; 6b withSafetyLead runs)
`grep -n safetyLead supabase/functions/ask/index.ts` -> attached at 163, 199, 560, 1171; none at 1203.

**The refuter said:** The catch-all is reachable (the `await res.json()` at index.ts:336 sits outside the fetch's try) and returns the deflection with no safety lead, while the consent-off, refused-rows and incomplete-pull paths all attach it, and index.ts:504 says it is attached on every model-path response. The no-API-key path at 1148 omits it too. The finding still shows on Home; what is dropped is the lead on this one Ask answer.

**Fix:** Treat a broken reply as an ordinary failed call so the safety warning is attached, and attach it in the last-resort handler too; one test. Risk: low.

### REL2-6 · A forced sign-out wipes unsent entries without saying so

needs a ruling · reproduced · harm data-loss · felt by an owner · small payoff · medium effort · read from code · lens rel · `flushThenNoteLoss`

**Where:** `lib/recoveryDeepLink.ts:456-464`, `lib/recoveryDeepLink.ts:290-291`, `lib/recoveryDeepLink.ts:443-444`, `lib/session.ts:118-154`

**Claim:** flushThenNoteLoss receives pendingCount, quarantinedCount and keepCount from flushForSignOut and passes only keepCount to the loss note before the caller wipes the local database.

**Who meets it:** An owner opens a password-reset link with entries stuck unsent, is signed out and wiped, and is never told those entries are gone.

**Evidence:** `sed -n 454,465p lib/recoveryDeepLink.ts` -> `const counts = await flushForSignOut().catch(...); const lost = counts ? counts.keepCount : await pendingKeepCount(lostUser); useKeepLossStore.getState().note(lostUser, lost);` and both callers follow it with `await wipeLocalSession()` (lines 291 and 444). lib/session.ts:118-154 returns `{ pendingCount, quarantinedCount, keepCount }`. The chosen sign-out does use all three: `grep -rn 'flushForSignOut()'` -> app/settings.tsx:185 (warns before signing out), app/_layout.tsx:297, lib/recoveryDeepLink.ts:458. The remote sign-out path has the same gap: app/_layout.tsx:366 calls noteSignedOutKeepLoss, which notes report copies only (lib/reportKeep.ts:379-386). The wipe itself is a ruling and is not challenged here; the finding is that the loss is counted and not said. Not measured: how often a forced sign-out meets unsent or refused rows.

**The refuter's proof:** grep -n 'pendingCount|quarantinedCount|keepCount' lib/recoveryDeepLink.ts -> one hit: 462 `const lost = counts ? counts.keepCount : await pendingKeepCount(lostUser);`
npx jest lib/recoveryDeepLink.test.ts -t notes -> 4 passed, including the repo's own case at :762-768 `nothing lost notes nothing`: flush returns { pendingCount: 4, quarantinedCount: 0, keepCount: 0 } and useKeepLossStore.lost is null.
Both callers (290-291, 443-444) run wipeLocalSession() on the next line.

**The refuter said:** Could not refute, and an existing test pins it: four unsent entries produce no note before the wipe. The wipe itself is required by FR-9, but on this forced path nobody is asked and the owner is told only about report copies, so unsent logs are destroyed silently.

**Fix:** Carry the unsent count into the note already shown on the sign-in screen. Risk: low.

### HOTF1-5 · A failed read of care answers makes every answered concern ask again all day

fix this quarter · reproduced · harm none · felt by an owner · small payoff · small effort · read from code · lens hot · `readCareRecord`

**Where:** `supabase/functions/generate-signal/index.ts:1335`, `supabase/functions/generate-signal/index.ts:896`, `supabase/functions/generate-signal/index.ts:1022`, `supabase/functions/generate-signal/index.ts:185`

**Claim:** readCareRecord returns EMPTY_CARE_RECORD on a short or failed pull (index.ts:1335-1339 and 1388-1391) without reporting it, and the `incompletePulls` list built at index.ts:896-900 that decides the one-hour expiry (index.ts:185, applied at 1022) does not include that read.

**Who meets it:** An owner told the app yesterday that the vet knows about the vomiting; this morning the card says to book a visit again and stays that way all day.

**Evidence:** `grep -n "incompletePulls\|expires_at\|INCOMPLETE_" supabase/functions/generate-signal/index.ts` shows `151:const INCOMPLETE_READ_TTL_MS = 60 * 60 * 1000`, `185:  return incompletePulls.length > 0 ? { expires_at: new Date(nowMs + INCOMPLETE_READ_TTL_MS).toISOString() } : {}`, `896:    const incompletePulls = withUnsentRows(` and `1022:      ...incompleteReadExpiry(incompletePulls, nowMs),`; lines 896-900 pass only `readPulls`, the weights read and the device's unsent and refused rows. The care read's failure is a console.warn only (1337, 1389). The direction is the safe one (every concern keeps its ask, and the re-raise marker survives because `keep` is spread onto the raised state at careState.ts:1462), so nothing is dropped; the cost is an owner whose answer looks forgotten until the 24-hour row expires or something else triggers a rebuild.

**The refuter's proof:** `deno run --cached-only --allow-read --allow-env --allow-net tst_h5.ts` (scratch; calls the real readCareRecord with a client that throws):
generate-signal: care-record reads failed, every concern stays raised: connection reset
H5 failed read returns EMPTY_CARE_RECORD (same object): true | keys: acknowledgements,appointments,lethargyAt,history
H5 expiry override with the pulls list a failed care read leaves ([]): {} => column default (24h)
H5 expiry override had it been named: {"expires_at":"2026-12-15T01:00:00.000Z"}
`grep -rn EMPTY_CARE_RECORD supabase/functions` (non-test): no identity check anywhere in pipeline.ts; incompletePulls (index.ts:896-900) is readPulls + 'weights' + the device's unsent/refused rows.

**The refuter said:** A failed or short care-record read comes back as a plain empty record with no marker, so the run is not counted incomplete and the row takes the 24-hour default lifetime. One nuance: it is not wholly unreported, it writes a console.warn; what it does not do is join the list that shortens the cache. The effect is louder (answered concerns ask again), so no warning is dropped.

**Fix:** Have the read say when it fell back, and give that row the one hour lifetime so it retries soon. Risk: low.

### PRF2-2-03 · A failed lookup makes the app re-analyse a photo already read

fix this quarter · reproduced · harm none · felt by an owner · small payoff · small effort · read from code · lens perf · `fetchRow / start`

**Where:** `components/event/VomitAnalysisSection.tsx:375`, `components/event/VomitAnalysisSection.tsx:461`, `components/event/StoolAnalysisSection.tsx:329`, `components/event/StoolAnalysisSection.tsx:415`

**Claim:** fetchRow in both analysis sections destructures only `data` from the PostgREST result and returns null on an error, so start() cannot tell a failed read from a missing row and goes on to setWorking(true) and trigger the analysis.

**Who meets it:** An owner reopens a vomit record that has its read; one request fails and a second analysis is asked for.

**Evidence:** Read, Vomit 374-381 and Stool 328-335 (identical): `const { data } = await supabase.from('event_ai_analysis').select(SELECT_COLS).eq('event_id', eventId).maybeSingle(); return (data as AnalysisRow | null) ?? null;`. start() (Vomit 442-480, Stool 396-434): `if (first && first.status !== 'pending') { setRow(first); return; }` otherwise `setRow(first ?? null); setWorking(true); const readAlreadyRunning = await awaitAnalysisChain(eventId); if (!readAlreadyRunning) { ... await triggerVomitAnalysis(eventId) }`. The code's own comments price the second call: Vomit 449-453 'two invocations burn two units of the daily cap and race each other's write-back, and a second call that crosses the cap can write 'capped' over the first call's real read'; lib/analysis.ts:160-162 'a second call burns a second cap unit and races the first one's write-back'. I did not verify the server side of that; harm is left at none for that reason. A fully offline phone mostly fails the invoke too, so the exposed case is one failed request followed by a working one (a 5xx, a dropped connection, a token refresh).

**The refuter's proof:** Same scratch file: `first read answered {data:null, error}: triggerVomitAnalysis calls= 1 args= ["f1"]` and the control `control, read answered the stored row: triggerVomitAnalysis calls= 0` (Tests: 3 passed). `grep -n 'const { data } = await supabase' -A5` -> identical fetchRow in VomitAnalysisSection.tsx:375-380 and StoolAnalysisSection.tsx:329-334.

**The refuter said:** Could not disprove it for vomit by test, and stool has the same code. A read that fails while the invoke succeeds starts another analysis of an incident that may already hold a read; lib/analysis.ts:159-162 says a second call burns a second daily-cap unit and races the first write-back. I judge no direct harm: the server refuses to write 'capped' over a real read (isRealAnalysis, incident-analysis.ts:1519) and keeps an earned escalation, so the cost is a wasted read and cap unit.

**Fix:** Tell a failed read from a missing row and only watch, not re-run, on failure. Risk: low.

### REL3-2 · A saved trial choice can later be announced as not saved

fix this quarter · reproduced · harm none · felt by an owner · small payoff · small effort · read from code · lens rel · `saveVisitOnTheDay / forgetDayPlan`

**Where:** `lib/visitDaySave.ts:158`, `app/vet-visits/[id].tsx:359`, `lib/visitDayPlan.ts:158`

**Claim:** `saveVisitOnTheDay` drops the booking's held plan with an unawaited `forgetDayPlan(appointment.id).catch(console.error)` whose boolean result is discarded (forgetDayPlan resolves false, never rejects, when the store read or write fails), and app/vet-visits/[id].tsx:359-366 treats any plan still held for the visit's booking as never applied and alerts 'The trial didn't change'.

**Who meets it:** An owner ends the diet trial at the visit; later she is told the trial didn't change when it did.

**Evidence:** lib/visitDaySave.ts:148 awaits applyPlan (which commits the link, the extension or the ending) before line 158 queues the forget. lib/visitDayPlan.ts:158-166: `if (!answered) return false; ... return writeStore(store);` and writeStore (110-119) catches and returns false, so `.catch(console.error)` at visitDaySave.ts:158 can never fire. app/vet-visits/[id].tsx:355-357 comment: "one found here means the app died between the visit and the trial"; the alert body at 364 says the choice "was not written". The page does not compare the plan with `read.trials`, which it already holds (line 342).

**The refuter's proof:** jest /tmp/claude-0/s/045139126834/scratchpad/audit/refute/jest/rel3_2.rtest.ts (real lib/visitDayPlan.ts over the repo's AsyncStorage mock): with setItem rejecting once, forgetDayPlan('booking-1') resolves false (does not reject) and readDayPlan('booking-1') still returns { verdict: 'keep', trialId: 'trial-1' }; with getItem rejecting it also resolves false. Test passed.
lib/visitDaySave.ts:158 `if (switchHeld) forgetDayPlan(appointment.id).catch(console.error);` — unawaited, boolean dropped.
app/vet-visits/[id].tsx:359-366: any plan read back for the booking raises 'The trial didn't change'.

**The refuter said:** Could not refute: a failed store read or write (or a kill before the queued forget lands) leaves an applied plan held, and the visit page then says it was not written. It is a false alarm about a choice that did land; the trial record itself is correct. The stray alert also needs the later readDayPlan to succeed.

**Fix:** Check whether the trial is already linked before showing the alert, and soften the wording if so. Risk: low.

### REL3-3 · A failed permission check cancels reminders the owner turned on

fix this quarter · reproduced · harm none · felt by an owner · small payoff · small effort · read from code · lens rel · `ensurePermission`

**Where:** `lib/notifications.ts:363`, `lib/notifications.ts:520`, `lib/vetReminderNotifications.ts:268`, `lib/followUpNotifications.ts:138`

**Claim:** `ensurePermission` returns 'undetermined' when `Notifications.getPermissionsAsync` throws, and `reconcileSchedules`, `runVetReminderSync` and `reconcileFollowUpNotifications` each treat any value other than 'granted' as not allowed and cancel every live schedule they own.

**Who meets it:** An owner with a vet reminder opens the app once while the permission read fails, and the reminder never arrives.

**Evidence:** lib/notifications.ts:363-366: `catch (e) { console.warn(...); return 'undetermined'; }` (pinned by lib/notifications.test.ts:275, `getPermissionsAsync.mockRejectedValue`). notifications.ts:525 `permissionGranted: permission === 'granted'` -> 312-314 `return { toSchedule: [], toCancel: [...scheduled] }` -> 528 cancels. lib/vetReminderNotifications.ts:273 `const allowed = on && permission === 'granted'` -> line 111 `if (!input.allowed) return { schedule: [], cancel: input.live.map(...) }`. lib/followUpNotifications.ts:144 `allowed: input.flagOn && on && permission === 'granted'` -> line 101 cancels all scheduled, although its own doc at 127-129 says "a failure leaves the schedule as it was". The next successful reconcile (app foreground) puts the schedules back, so the loss is the reminders due before the app is next opened. How often the native read throws was not measured.

**The refuter's proof:** jest /tmp/claude-0/s/045139126834/scratchpad/audit/refute/jest/rel3_3.rtest.ts (real lib/notifications.ts, expo-notifications mocked as the repo's test does): getPermissionsAsync rejects, daily_summary is live and still desired.
  REL3-3 actions: {"toSchedule":[],"toCancel":["daily_summary"]}
  cancelScheduledNotificationAsync called with the daily_summary identifier. Test passed.
Read, not run: lib/vetReminderNotifications.ts:268 `allowed = on && permission === 'granted'` with planned=[] feeding computeVetReminderActions; lib/followUpNotifications.ts:101 `if (!input.allowed) return { schedule: [], cancel: [...input.scheduledCallIds] }`.

**The refuter said:** Could not refute: a thrown read becomes 'undetermined' (pinned by lib/notifications.test.ts:273) and all three reconcilers cancel on anything but 'granted'. Only reconcileSchedules was executed; the other two are from reading. The next reconcile with a working read re-schedules, so the cost is a reminder missed in between. These are nudges and visit reminders, not health warnings.

**Fix:** Treat a failed read as 'unknown' and leave schedules untouched. Risk: low.

### RELF2-4 · A failed read leaves today's look as a grey bar with no Undo

fix this quarter · reproduced · harm none · felt by an owner · small payoff · small effort · read from code · lens rel · `LookHeader`

**Where:** `components/surfaces/home/LookHeader.tsx:478`, `components/surfaces/home/LookHeader.tsx:251`, `lib/lookWithheld.ts:339`

**Claim:** When loadLookWithheldFacts answers with a null arm, LookHeader draws every non-concern look of the day as a skeleton with no words, no time, no Undo and no retry, the state lasts until the next hydration tick or event-count change, and the failure is written only to console.warn.

**Who meets it:** An owner taps 'Nothing unusual', a local read has failed, and she sees a grey bar where her entry should be, with no Undo and no way to tell whether it saved.

**Evidence:** LookHeader.tsx:478-483 renders the skeleton branch for `withheldState === 'unknown' && !carriesConcern(row)`; the Undo control exists only on the other two branches (undoLive at :490 and :515; `grep -n undoLive components/surfaces/home/LookHeader.tsx` shows no use inside the skeleton branch). The effect at :242-260 re-reads only on its dependencies (:260: live, petId, petSpecies, todayEvents.length, hydrationTick, trialNotEating); there is no timer and no retry control. In flight and failed are indistinguishable here: both produce 'unknown' (lib/lookWithheld.ts:229-235), and a failed read is null arms plus console.warn (lib/lookWithheld.ts:339-342, :376-379). The scratch run in RELF2-1 measured `CARD lookWithheldState = unknown` for a failed meal read. .claude/rules/ui.md C-12 asks for three states: skeleton in flight, error and retry on failure. The tests cover only the in-flight case (LookHeader.test.tsx:324, :471). The same persistent 'unknown' follows a failed trial read, which leaves trialNotEating null (app/(tabs)/index.tsx:226-227, hooks/useDietTrial.ts:108-117). The look itself is saved; nothing is lost.

**The refuter's proof:** Probe inserted into a scratch copy of components/surfaces/home/LookHeader.test.tsx (loadLookWithheldFacts resolves with recentQualifyingMeals: null), `npx jest ... -t ZZR24`:
ZZR24 skeleton present; Text nodes inside it: 0 | Played: false | undo: false | answered row: false | any retry/try-again text: false
ZZR24 after 1.5s idle: loads called 0 more times; skeleton still: true
(The probe's last step, a hydration tick, errored on a missing import in my scratch code; the repo's own test at LookHeader.test.tsx:640-646 shows a tick re-reads.)
LookHeader.tsx:260: effect deps [live, petId, petSpecies, todayEvents.length, hydrationTick, trialNotEating]; lookWithheld.ts:339 console.warn only.

**The refuter said:** A null arm leaves the day's positive look as a bare line with no words, time, Undo or retry, and nothing re-reads until one of the effect's deps changes. The repo's own test (LookHeader.test.tsx:648) pins that a concern word still renders, so no warning is hidden, and the look itself is saved. This is a stuck-UI defect, not a loss.

**Fix:** Tell a failed read from one still loading, and on failure show the entry's time, its Undo and a 'Try again' line. Risk: low.

### REL2-8 · Two event saves report success when the row is missing

tidiness · reproduced · harm none · felt by nobody · small payoff · small effort · read from code · lens rel · `softDeleteEvent`

**Where:** `lib/db.ts:1250-1257`, `lib/db.ts:1373-1376`, `lib/undoLog.ts:138`

**Claim:** softDeleteEvent and the unguarded branch of updateEvent run `UPDATE events ... WHERE id = ?` and return without reading `changes`, so an update that matches zero rows resolves as a success.

**Who meets it:** Nobody could say.

**Evidence:** `grep -n 'changes === 0' lib/db.ts` -> 1393 (updateEvent's guarded branch), 1484, 1508, 1989, 2009; none in softDeleteEvent (`sed -n 1250,1257p lib/db.ts`) or in the branch at 1373-1376 (`if (!guard) { await database.runAsync(`UPDATE events SET ... WHERE id = ?`, params); return; }`). .claude/rules/data-and-sync.md (C-39) states the house discipline: 'a local UPDATE ... WHERE id = ? that matches nothing resolves { changes: 0 } silently' and 'lib/db.ts's four by-id updates all throw on changes === 0'. The shared reversal passes the result straight through: lib/undoLog.ts:138 `await writeOwingFloorCheck(eventId, () => softDeleteEvent(eventId));`. I found no ordinary path that reaches these with a missing row; the routes I can name are a row undone by the rollback in REL2-4 or removed by a wipe while a screen is still open, so this is a missing check, not a known loss.

**The refuter's proof:** awk 'NR>=1250 && NR<=1257' lib/db.ts | grep -c changes -> 0
lib/db.ts:1373-1376: `if (!guard) { await database.runAsync(`UPDATE events SET ... WHERE id = ?`, params); return; }` (the guarded branch below does read res).
node:sqlite, softDeleteEvent's SQL on a missing id -> {"lastInsertRowid":0,"changes":0} (no throw).
lib/undoLog.ts:138 awaits softDeleteEvent via writeOwingFloorCheck and treats a resolve as success.

**The refuter said:** Could not refute: neither writer reads the change count, so a zero-row update resolves as success. The row is only absent after a hard delete (wipe or server-side removal), so the edit that vanishes is on a record that is already gone.

**Fix:** Read the count and raise a named error on zero, checking Undo's needs first. Risk: medium.

### RELF3-5 · Two photo upload paths skip the 'was this log removed' check

tidiness · reproduced · harm none · felt by nobody · small payoff · small effort · read from code · lens rel · `handleSave`

**Where:** `app/edit-event.tsx:994`, `app/event/[id].tsx:762`, `lib/simpleEvent.ts:257`, `lib/undoLog.ts:127`

**Claim:** The upload chain in app/edit-event.tsx marks its attachment with an unconditional `UPDATE event_attachments SET synced = 1 WHERE id = ?` at line 994 and never calls attachmentStillWanted, markAttachmentSyncedIfLive or withUploadInFlight, unlike the capture uploader at lib/simpleEvent.ts:223-257.

**Who meets it:** Nobody could say.

**Evidence:** `grep -n "attachmentStillWanted\|markAttachmentSyncedIfLive" app/edit-event.tsx lib/simpleEvent.ts app/log.tsx` -> matches only in lib/simpleEvent.ts (lines 34, 35, 232, 234, 248, 257, 266). `grep -n "SET synced = 1" app/edit-event.tsx 'app/event/[id].tsx'` -> `app/event/[id].tsx:762` and `app/edit-event.tsx:994`. `grep -rn "withUploadInFlight(" lib app components` (non-test) -> only `lib/simpleEvent.ts:223`. lib/undoLog.ts:127-128 states the contract these two uploaders do not keep: 'a photo still uploading is deleted on every path, by the upload itself and the queue'. Consequence if a log is removed while one of these uploads is in flight: the object and remote row land after the removal and the local row leaves the purge queue (the queue selects `a.synced = 0 AND e.deleted_at IS NOT NULL`, lib/sync.ts:3098); if the queue's purge already deleted the local row, the late upload re-creates the server copy with no local row left to retry its deletion. I could not construct a realistic owner path that removes a log inside that upload window, so feltBy is nobody. app/event/[id].tsx was checked by search only, not read in full.

**The refuter's proof:** `grep -n 'attachmentStillWanted|markAttachmentSyncedIfLive|withUploadInFlight' app/edit-event.tsx 'app/event/[id].tsx' lib/*.ts` (non-test) -> hits only in lib/simpleEvent.ts (223, 232, 234, 248, 257, 266), lib/attachments.ts (definitions) and lib/sync.ts (3143, 3213); none in either screen.
app/edit-event.tsx:994: await db.runAsync('UPDATE event_attachments SET synced = 1 WHERE id = ?', [attId]);
app/event/[id].tsx:762: the same statement.

**The refuter said:** Both screens' upload chains mark the row synced unconditionally and skip the removed-log check the capture path and the sync retry both use. If the log is removed while the upload is in flight, the photo row and object can land on the server for a removed record. That stays inside the owner's own account, so it is neither a leak nor a loss under the definition; it is a deletion-hygiene gap. I did not run the race itself.

**Fix:** Use the same check-then-purge steps the capture uploader has in both screens. Risk: low.

## Screens that wait on the network needlessly (10)

Class `network-gated-screen`

### PRF2-2-02 · The phone's own 'call your vet' line waits on a hung request

needs a ruling · reproduced · harm quiet-warning · felt by an owner · medium payoff · small effort · read from code · lens perf · `preview / start / fetchRow`

**Where:** `components/event/VomitAnalysisSection.tsx:309`, `components/event/VomitAnalysisSection.tsx:444`, `components/event/VomitAnalysisSection.tsx:374`

**Claim:** In VomitAnalysisSection the phone-computed floor preview is null while `row === undefined` (line 309), and `row` leaves undefined only after the PostgREST read in start() resolves (lines 444-461), a read with no time box.

**Who meets it:** On a weak connection an owner logs a third vomit and the phone's own 'call your vet' line does not appear until the request gives up.

**Evidence:** Read, line 309: `const preview = row !== undefined && previewTier && floorTierRank(previewTier) > storedRank ? previewTier : null;` with the comment at 306-308 'Not before the first fetch has answered (`row` undefined)... Offline, the fetch answers with no row, and the preview stands.' start() (442-480): `const first = await fetchRow();` then setRow. fetchRow (374-381) is a bare `supabase.from('event_ai_analysis')...maybeSingle()`. Command: `grep -n "AbortController\|timeout\|fetch:" lib/supabase.ts` -> no output, exit 1. So the comment's 'offline answers with no row' holds when the OS fails the request at once, and does not hold when the request hangs. Elsewhere the same codebase time-boxes this kind of wait at 1500 ms (components/home/SignalZone.tsx:82 SIGNAL_LOAD_SKELETON_MS; hooks/useGapWarning.ts GAP_READ_TIMEOUT_MS). Limits of this read: previewTier is non-null only with useFloorOn() true (hooks/useFloorOn.ts: allowlist keys engines_v3_en4 and engines_v3_en3, fail closed); I could not read their production values, so with the keys off this delays nothing. It is a delay, never a permanent loss: the preview shows once the request settles either way.

**The refuter's proof:** Scratch test on the repo's VomitAnalysisSection harness (floor flag on, floor facts in hand, row read held): `.../refute/t/prf2_0203.test.tsx` -> `read held 400ms (floor facts in hand, flag on): reads out= 1 | "Call your vet now" drawn= false | tree null= true` then `read answered no row: "Call your vet now" drawn= true | phone line= true`. `grep -n 'setRow(' components/event/VomitAnalysisSection.tsx` -> the only writers reachable before the first answer are in start() (448, 460).

**The refuter said:** Could not disprove it. With the phone's own floor already computed as 'Call your vet now', the section draws nothing for a photoless vomit until the PostgREST read answers; an offline read fails at once and the call shows, but a hung connection holds it for as long as the request hangs. That is a delayed health warning. It is gated on the engines_v3_en4 and engines_v3_en3 allowlist flags, which docs/sessions/2026-10-11-engines-v3-pm-seed.md says are seeded for at least the PM's account; I could not read the live allowlist from here.

**Fix:** Show the preview after the first answer or 1.5 seconds, whichever comes first. Risk: medium.

### PRF2-2-04 · Switching pets blanks the Signal until the network answers

needs a ruling · reproduced · harm quiet-warning · felt by an owner · medium payoff · small effort · read from code · lens perf · `useSignal / SignalZone`

**Where:** `hooks/useSignal.ts:210`, `hooks/useSignal.ts:186`, `components/home/SignalZone.tsx:697`

**Claim:** useSignal clears its findings on every pet change (line 186) and refills them only from the awaited network read readSignalCache (line 210), never from the in-memory last-answered row, so SignalZone renders the skeleton and then the 'building' state until that request returns.

**Who meets it:** An owner with two pets flips to the second and back and waits for the same findings, seeing 'building' where the answer just was.

**Evidence:** Read, hooks/useSignal.ts 183-199: on `petId !== resetPetRef.current` it runs `setFindings([]) ... if (petId) setIsLoading(true)`; 201-252: the focus effect sets the local context synchronously, then `const row = await readSignalCache(petId)` and only then setFindings; `setIsLoading(false)` in finally. components/home/SignalZone.tsx 686-697: `const loading = isLoading && findings.length === 0; ... const showSkeleton = loading && !loadTimedOut; const state = loading ? 'building' : displayState;` with SIGNAL_LOAD_SKELETON_MS = 1500 (82), so past 1.5 s the card stays 'building' until the request settles. lib/signal.ts keeps the last answered row per pet in memory (`lastAnsweredRows.set(petId, row)` at 804/817) and exposes it through readSignalCacheOrLast (841). Command: `grep -n "lastAnswered\|readSignalCacheOrLast" hooks/useSignal.ts` -> no match (the hook's only reads are readSignalCache at 210 and 228). The map is memory-only by an earlier Trust and Safety call, so a cold start has nothing to seed from; that part is not proposed here.

**The refuter's proof:** Scratch test on the repo's useSignal harness: `.../refute/t/prf2_04.test.ts` -> `back on pet A, network read pending: findings= 0 isLoading= true answered= false` then `after the network read answers: findings= 1 isLoading= false`; and with the read failing: `offline, back on pet A (safety finding priorityClass= safety ): findings= 0 isLoading= false answered= false`. `grep -rn lastAnsweredRows . | grep -v test` -> lib/signal.ts only (module-private); useSignal imports readSignalCache, not readSignalCacheOrLast.

**The refuter said:** Could not disprove it. A pet whose Signal this process already read comes back empty on a switch and stays empty until the network answers; SignalZone then shows the skeleton for 1.5s and falls to a quiet line (SignalZone.tsx:690-697). My harm call differs from the lens: the test shows a safety finding already held in memory is not drawn while the read is pending, and not at all if it fails, with a calm line in its place. On a true cold start the map is empty, so this only bites on a pet switch; the per-pet reset itself is deliberate (useSignal.ts:169-182).

**Fix:** Seed from the last answered Signal held in memory, marked not current; clinical review first. Risk: medium.

### REL2-2 · The other pet's safety banner vanishes when a read fails

needs a ruling · reproduced · harm quiet-warning · felt by an owner · medium payoff · small effort · read from code · lens rel · `readSignalsAndRefresh`

**Where:** `lib/signal.ts:1141-1157`, `lib/signal.ts:841-848`, `hooks/useSignal.ts:327-336`, `lib/signal.test.ts:235`

**Claim:** readSignalsAndRefresh maps a thrown readSignalCache to an empty findings list for that pet without consulting the last answered row, and useCrossPetSafetyBanner then calls setBanner(null).

**Who meets it:** An owner with two pets returns to Home in a dead spot and the banner about the other pet's red flag disappears.

**Evidence:** `sed -n 1140,1158p lib/signal.ts` shows `} catch { // Unreadable cache (offline / never generated) -> no findings -> no banner for this pet. Silence, never an all-clear. byPet.set(petId, []); }`. `sed -n 326,336p hooks/useSignal.ts` shows `const selected = selectCrossPetSafetyFinding(candidates, nowMs); if (!selected) { setBanner(null); return; }`, so a banner already on screen is removed. The keep-the-last-answer reader exists in the same file (`sed -n 841,848p lib/signal.ts`: readSignalCacheOrLast returns `{ row: lastAnsweredRows.get(petId) ?? null, fromLast: true }` on a failed read) and three other surfaces use it: `grep -n readSignalCacheOrLast lib/*.ts | grep -v test` -> lib/incidentPattern.ts:116, lib/signalScreen.ts:1508, lib/vetContactMoment.ts:80. The current behaviour is pinned by a test: `grep -n 'failed read' lib/signal.test.ts` -> `235: expect(byPet.get('A')).toEqual([]); // failed read -> empty, not a throw`.

**The refuter's proof:** /tmp/claude-0/s/045139126834/scratchpad/audit/refute/run.sh rel2_2.rtest.ts -t REFUTER (lib/signal.test.ts harness copied, one case added): pet A answers a safety finding, then its read errors.
  readSignalsAndRefresh(['A']) second call -> [] (assert passed)
  readSignalCacheOrLast('A') -> fromLast true, 1 finding (assert passed)
  Tests: 1 passed, 52 skipped.
lib/signal.ts:1141 calls readSignalCache, not readSignalCacheOrLast; catch at 1151-1155 sets []. hooks/useSignal.ts:333-336: no selected finding -> setBanner(null).

**The refuter said:** Could not refute: the cross-pet path ignores the last answered row that the same file keeps for the active pet's read, so a failed read (offline) yields no findings. The setBanner(null) half is from reading the hook, not run. The existing test at lib/signal.test.ts:235 pins the [] behaviour as intended isolation. A banner already showing for another pet is cleared on the next focus or signal tick while offline.

**Fix:** Use the reader that falls back to the last answered Signal. Risk: low.

### PRF2-2-01 · A saved visit's page spins while it waits on the network

fix now · reproduced · harm none · felt by an owner · medium payoff · small effort · read from code · lens perf · `load / readConcernsToOffer`

**Where:** `app/vet-visits/[id].tsx:346`, `app/vet-visits/[id].tsx:393`, `app/vet-visits/[id].tsx:1072`, `lib/careVisitConcerns.ts:48`, `lib/signal.ts:796`

**Claim:** In app/vet-visits/[id].tsx the visit page stays on its loading spinner until readConcernsToOffer (line 346) settles, and for an in-clinic visit dated today or earlier that call awaits the un-timed network read readSignalCache (lib/careVisitConcerns.ts:48).

**Who meets it:** An owner in the clinic car park opens the visit just saved and watches a spinner though every fact is on the phone.

**Evidence:** Read: load() awaits Promise.all of five reads at [id].tsx:336-348, the fifth being `readConcernsToOffer(read.visit.id).catch(quiet('concerns to offer', null))` (346); setDetail follows at 349, then readDayPlan (359) and nameHeldSwitch (370), and `setLoading(false)` runs only in `finally` (393). The render is `loading ? <WhorlSpinner/> : detail ? ...` (1072-1076). lib/visitConcernAnswer.ts offerFor: `const exam = await readExamForAnswer(vetVisitId); if (!exam || exam.visitedOn > today) return {rows: []...}` then `Promise.all([readHomeConcerns(exam.petId), ...])`; readExamForAnswer (lib/careAnswers.ts:284-292) returns a row only `WHERE ... channel = 'in_clinic'`. readHomeConcerns (lib/careVisitConcerns.ts:45-52) does `cache = await readSignalCache(petId)`; readSignalCache (lib/signal.ts:790-803) is `await supabase.from('ai_signals').select(...).maybeSingle()`. Command: `grep -n "AbortController\|timeout\|fetch:" lib/supabase.ts` -> no output, exit 1 (the client sets no request timeout). The same load() is awaited again after a results save (465), a date write (640), an edit (494) and each sheet's onChanged, so each of those also waits on it. Not affected: a booking id (readVetVisitDetail returns null), a call/text/email visit, and a visit dated ahead of today. The page already handles a late or missing answer: `concerns` starts as [] (214) and a null offer is 'says nothing either way'.

**The refuter's proof:** Scratch test on the repo's [id].test.tsx harness with readConcernsToOffer held: `.../refute/t/prf2_01.test.tsx` -> `300ms in: visit reads settled= 1 | visit-page drawn= false` then `after readConcernsToOffer answers: visit-page drawn= true`. The real readConcernsToOffer over a held signal read, `.../refute/t/prf2_01b.test.ts` -> `in-clinic, 2026-12-10, signal read held -> PENDING | readSignalCache calls: 1` / `in-clinic, 2026-12-20 (future) -> settled | readSignalCache calls: 0` / `not a live exam (call/text/email) -> settled | readSignalCache calls: 0`. `grep -n 'AbortSignal\|fetch:' lib/supabase.ts` -> none (no client time box).

**The refuter said:** Could not disprove it. `loading` starts true and is cleared only in load()'s finally, after the Promise.all that includes readConcernsToOffer; for an in-clinic visit dated today or earlier that call awaits the ai_signals network read. A failed read returns fast (it is caught and read as null), so the hold is for a slow or hung connection.

**Fix:** Draw the page from the four local reads and add concerns when they arrive. Risk: low.

### RELF3-1 · Saving a weigh-in waits on the network before the form closes

fix now · reproduced · harm none · felt by an owner · medium payoff · small effort · read from code · lens rel · `handleConfirmWeight`

**Where:** `app/log.tsx:863`, `app/log.tsx:886`, `lib/weight.ts:253`, `app/log.tsx:1449`

**Claim:** handleConfirmWeight awaits a Supabase pets.weight_kg update (app/log.tsx:863) after the local weigh-in has committed and before router.back() (886) and the completion card, with the submit guard latched and no loading state on the button.

**Who meets it:** An owner at the vet with one bar of signal taps to log a weight; it is already saved on the phone but the form sits unresponsive, and if she reopens it she may log it a second time.

**Evidence:** `sed -n '861,863p;886p' app/log.tsx` -> `const latestKg = await getLatestWeightKg(pet.id);` / `if (latestKg != null && latestKg !== pet.weight_kg) {` / `const { error } = await supabase.from('pets').update({ weight_kg: latestKg }).eq('id', pet.id);` / `router.back();`. `grep -c "AbortController\|AbortSignal\|timeout" lib/supabase.ts` -> `0` (the client has no request timeout). The weigh-in button at app/log.tsx:1445-1451 is `onPress={() => { void guardSubmit(handleConfirmWeight); }}` with no loading prop, so the latched guard drops further taps silently. The codebase already states the cost for the reverse path: lib/weight.ts:366-370 'the SERVER write is fired without awaiting so an Undo tap never waits on a network round trip ... a flaky connection would otherwise leave the card frozen'. The same awaited call sits in updateWeightCheck (lib/weight.ts:253), which edit-event's Save awaits at app/edit-event.tsx:926. Stall length on a real poor connection was not measured.

**The refuter's proof:** Scratch copy of app/log.test.tsx with the supabase mock's update().eq() returning a promise that never resolves and getLatestWeightKg returning 5.62, `npx jest ... -t ZZR31`:
ZZR31 2s after tap, local insert done: 1 | network write pending | router.back calls: 0 | button still on screen: true | any progressbar/busy: 0 {"busy":false,"disabled":false}
ZZR31 after the network write answers, router.back calls: 1

**The refuter said:** The local weigh-in commits, then the form sits on the awaited pets.weight_kg network write with the button unchanged and no busy state until the request answers. The comment above it calls the snapshot 'best-effort: never blocks the log', but it is awaited. The reading is already saved, so nothing is lost; it is a hang on slow or absent network.

**Fix:** Close the form and show the card straight after the local save, and send the server update in the background as the Undo path already does. Risk: low.

### PRF2-2-05 · Done on the call screen waits on a network read

fix this quarter · reproduced · harm none · felt by an owner · small payoff · small effort · read from code · lens perf · `handleSave / contactHasOpenWarning`

**Where:** `app/vet-visits/after.tsx:1318`, `lib/vetContactMoment.ts:80`

**Claim:** handleSave in app/vet-visits/after.tsx awaits contactHasOpenWarning (line 1318) while its saving state is set, and that function awaits readSignalCacheOrLast, a network read with no time box, once per pet the contact was about.

**Who meets it:** An owner who logged a call taps Done on a weak connection and the button sits busy.

**Evidence:** Read, after.tsx 1314-1319: `if (reopenId && justSaved && isContact && isRemoteChannel(recordChannel)) { ... const liveWarning = await contactHasOpenWarning([petId, ...alsoIds]);` inside handleSave (1282-1374). lib/vetContactMoment.ts 76-84: `({ row, fromLast } = await readSignalCacheOrLast(petId)); } catch (e) { ... return true; }`, and 105-109 runs one per pet in Promise.all. lib/signal.ts:841-843: readSignalCacheOrLast awaits readSignalCache and falls back to the kept row only when the read throws, so a hung request is neither. Command: `grep -n "AbortController\|timeout\|fetch:" lib/supabase.ts` -> no output, exit 1. The record is already written before this await (syncPendingVetVisits is fired at 1310), so nothing is lost; only the screen's finish is held.

**The refuter's proof:** Scratch test on the repo's after.reopen harness with the warning read held: `.../refute/t/prf2_0506.test.tsx` -> `400ms after Done, warning read held: asked= 1 | saved moment drawn= false` then `after the read answers: saved moment drawn= true`. The real contactHasOpenWarning over unanswered ai_signals reads, `.../refute/t/prf2_05b.test.ts` -> `ai_signals reads issued for pets: ["pet-a","pet-b"] | settled after 10 minutes of timers with the reads unanswered: false`.

**The refuter said:** Could not disprove it. On a just-saved contact, Done sets saving and awaits one un-timed signal read per pet before the saved moment draws. The record write (flushFields) and the sync kick both happen before that await (after.tsx:1300-1309), so nothing the owner entered is at risk; only the finish waits.

**Fix:** Give the check 1.5 seconds, then assume a warning is open. Risk: low.

### PRF1-02 · Home has no pet name until the network answers on every cold start

fix this quarter · reproduced · harm none · felt by an owner · medium payoff · medium effort · read from code · lens perf · `usePet / setPets`

**Where:** `hooks/usePet.ts:71`, `hooks/usePet.ts:112`, `components/home/HomeHeader.tsx:119`, `components/home/SignalZone.tsx:1068`, `store/petStore.ts:27`

**Claim:** On a cold start the pet store is filled only by hooks/usePet.ts:112, after the two Supabase reads at hooks/usePet.ts:71-83 answer, and until then HomeHeader (components/home/HomeHeader.tsx:119) and SignalZone (components/home/SignalZone.tsx:1068) return null, so Home cannot draw its header or Signal from the record already on the phone.

**Who meets it:** Jordan opens the app on a weak connection while the dog is being sick, and Home has no name and a plus button that says there is no pet.

**Evidence:** `grep -rn "setPets(\|\.setPets\b" --include=*.ts --include=*.tsx app components hooks lib store | grep -v "\.test\."` -> `app/archived-pets.tsx:85` and `hooks/usePet.ts:112` only. `grep -n "persist\|AsyncStorage" store/petStore.ts` shows the device keeps only the active pet's id (`ACTIVE_PET_KEY = 'nyx.activePetId'`, :27), never the rows; lib/localSchema.ts has no pets table (its comment at :634: "pets are written remote-first"). HomeHeader.tsx:119 `if (!activePet) return null;`; SignalZone.tsx:1068 `if (!petId) return null;`. The FAB's own comment states the window: components/log/FAB.tsx:1348-1351 "this FAB mounts unconditionally in the tabs layout while pets hydrate from a NETWORK read (hooks/usePet.ts) ... so every cold start has a window". usePet runs only once the tabs mount (app/(tabs)/_layout.tsx:21), after the Landing's replace, so the round trips start late.

**The refuter's proof:** (1) `grep -rn 'setPets(\|addPet(' --include=*.ts --include=*.tsx . | grep -v test` -> writers are hooks/usePet.ts:112, app/archived-pets.tsx:85, app/add-pet.tsx:37, app/onboarding/pet-name.tsx:77; no `persist` in store/petStore.ts and no `pets` table among the 25 `CREATE TABLE IF NOT EXISTS` in lib/localSchema.ts. (2) `npx jest components/home/HomeHeader.test.tsx -t 'renders nothing at all before a pet is loaded'` -> 1 passed. (3) Scratch test on the SignalZone harness, `.../refute/t/prf1_02.test.tsx` -> `SignalZone with no pet renders null? false | text drawn: ["Signal","Too early to tell","Every log goes into your pet's vet report. Patterns, if any, take weeks."]`.

**The refuter said:** The headline holds with one cited detail wrong. On a cold start the pet store is filled only by usePet after its two network reads, and HomeHeader returns null until then. But SignalZone.tsx:1068 is LiveStack's guard, not SignalZone's: SignalZone does not return null without a pet, it draws its card with the 'Too early to tell' line for 'your pet' (no findings, since useSignal skips its read with no pet). Also note there is no pet record on the phone to draw from today: only the active pet's id is kept (AsyncStorage), so the fix is a new local store, not a missed read.

**Fix:** Keep a copy of the pet rows on the phone and show it first; clear it at sign-out. Risk: medium.

### HOT10-10-5 · Vet prep re-reads the Signal over the network for every finding

do not worry · reproduced · harm none · felt by an owner · small payoff · medium effort · read from code · lens hot · `loadSignalScreen`

**Where:** `lib/signalScreen.ts:1508`, `lib/getReadySignal.ts:28`, `lib/getReadyBuild.ts:218`, `lib/incidentPattern.ts:133`, `lib/signalLead.ts:126`

**Claim:** loadSignalScreen (lib/signalScreen.ts:1503-1668) takes no already-read cache row, so every call performs its own readSignalCacheOrLast network read at line 1508 and its own pet-wide SQLite reads, and lib/getReadySignal.ts:23-28 calls it once per counted finding inside a Promise.all.

**Who meets it:** On a weak signal the vet-prep page words a finding differently from the Signal screen the owner just read.

**Evidence:** `sed -n 1506,1512p lib/signalScreen.ts` shows `const read = await readSignalCacheOrLast(petId);` as the loader's first step; lib/signal.ts:790-815 shows that read is `supabase.from('ai_signals').select(...)`. After it, 1525-1552 run readSignalEpisodes, readLoggedDays (an unbounded `SELECT occurred_at FROM events WHERE pet_id = ? AND deleted_at IS NULL AND event_type != ?`), readGateLoggedDays, loadDietTrialFacts and readIntakeDecline, then loadMaskingRecord (1600), readDoseDays (1625) and readTileReads (1631): all pet-level, none finding-specific. Callers found by grep: lib/getReadySignal.ts:28 (per counted finding, after getReadyBuild has already read the same row and trial facts), lib/incidentPattern.ts:133 (per candidate finding, after its own cache read at 116), lib/signalLead.ts:126 (per Home row; the same file runs its own episodes/logged-days reads at 60-70) and the Signal screen. `sed -n 213,220p lib/getReadyBuild.ts` shows the cost is known and bounded rather than removed: 'the screen's loader reads the network again, and a stall there costs the rows their composed sentence (each quotes its cached one), never the page', with SIGNAL_CACHE_WAIT_MS = 4_000 at line 44. Not measured as slow: prod notes show tiny traffic and no ai_signals select in the top 40 statements. The structural cost is that any read added to the loader is multiplied by findings times callers, and Get Ready's wording depends on a race.

**The refuter's proof:** lib/signalScreen.ts:1503 `loadSignalScreen(petId, identity, nowMs)` (no row parameter); 1508 `await readSignalCacheOrLast(petId)` -> lib/signal.ts:841 -> readSignalCache, a supabase ai_signals select (798); further awaits at 1525, 1600, 1625, 1631. lib/getReadySignal.ts:23-28 calls it per counted finding inside Promise.all. Other callers: signalLead.ts:126, SignalScreen.tsx:162.

**The refuter said:** Each call re-reads the cache row over the network and the pet-wide local facts; the Get Ready path does this once per finding.

**Fix:** Let callers pass the row they already read. Risk: medium.

### HOT11-3 · Past medications needs signal though the list is on the phone

raised before · reproduced · harm none · felt by an owner · medium payoff · small effort · read from code · lens hot · `loadPastMedications`

**Where:** `app/(tabs)/profile.tsx:762`, `lib/medicationHistoryFacts.ts:75`, `app/medication/[id].tsx:69`, `app/(tabs)/profile.tsx:769`, `app/(tabs)/profile.tsx:797`, `app/(tabs)/profile.tsx:864`

**Claim:** `loadPastMedications` (profile.tsx:762-844) derives the pet's courses from two PostgREST selects fed to `deriveMedicationCourses`, instead of calling `lib/medicationHistoryFacts.loadMedicationCourses`, which derives the same courses from local SQLite and is what the medication page its rows open (app/medication/[id].tsx:69) uses.

**Who meets it:** In a clinic with no signal, an owner asked what the pet has been on gets a could-not-load card, though the medicine's own page shows it.

**Evidence:** profile.tsx:769-775 selects `id, medication_item_id, drug_name, dose_amount, route, doses_per_day, schedule_notes, started_at, target_duration_days, target_duration_doses, status, ended_at` from `medications` by pet; lib/medicationHistoryFacts.ts `ALL_REGIMENS_FOR_HISTORY_SQL` selects the same twelve columns from the local mirror. profile.tsx:797-800 pulls every dose for the pet with no order, range or limit (its own comment at 792-796 names the unbounded read, B-696); `ALL_DOSES_FOR_HISTORY_SQL` is the local equivalent. Both end in `deriveMedicationCourses`. `grep -rn "medicationHistoryFacts'" app components hooks lib | grep -v test` -> app/medication/[id].tsx:69 and lib/historyQueries.ts:70; profile.tsx is not among them. The focus effect at 858-876 runs this loader on every focus. docs/engineering-lessons.md §C-42 (line 299, 334) records that a bare PostgREST select is capped at the project's max-rows (raised from 1,000 to 5,000) and keeps the oldest rows; that guard covers generate-report only. The comment at 808-810 calls `medication_items` 'globally readable', which CLAUDE.md's per-account rule (B-354) has made false; the query itself is safe under RLS.

**The refuter's proof:** app/(tabs)/profile.tsx:762-844: supabase selects on medications (769-775) and medication_administrations (797-800) feed `deriveMedicationCourses({ regimens, doses })` at 806; `grep -n loadMedicationCourses profile.tsx` -> none. lib/medicationHistoryFacts.ts:75-93 loadMedicationCourses reads SQLite and calls the same deriver; app/medication/[id].tsx:69 imports it and calls it at 196.

**The refuter said:** Two loaders for the same courses, the tab's from the server and the detail page's from local SQLite.

**Fix:** Call the existing on-phone loader instead of the two server reads. Risk: low.

### HOT11-4 · Current medications reads the server but saves to the phone

raised before · reproduced · harm none · felt by an owner · medium payoff · medium effort · read from code · lens hot · `loadMedications`

**Where:** `app/(tabs)/profile.tsx:670`, `app/(tabs)/profile.tsx:718`, `app/(tabs)/profile.tsx:1060`, `app/(tabs)/profile.tsx:1064`, `app/(tabs)/profile.tsx:1083`, `lib/medicationSetup.ts:86`, `lib/vetVisits.ts:2248`

**Claim:** The Current medications card reads its regimens and dose tallies from PostgREST (profile.tsx:670-679 and 718-728) while every action it offers writes local SQLite first (`endRegimen` at 1060, `insertMedicationDose` at 1083, AddMedicationModal through lib/medicationSetup `startRegimen`/`updateRegimen`).

**Who meets it:** With no signal the Pet tab says medications could not be read, so Log a dose is missing, while Home shows the same course.

**Evidence:** Writes: components/profile/AddMedicationModal.tsx:375, 392-393 call `updateRegimen` / `startRegimen`; lib/medicationSetup.ts:276-291 `endRegimen` is a local UPDATE followed by a fire-and-forget push; lib/medicationDose.ts uses `getDb`. Reads: `grep -n "supabase" "app/(tabs)/profile.tsx"` shows the regimen select at 670-671 and the dose select at 718-719. On a failed first read the card draws `ListReadFailed` (1397-1402; copy in components/profile/ListReadFailed.tsx:19); app/(tabs)/profile.petSwitch.test.tsx:282 pins that state. lib/medStripFacts.ts header: 'profile.tsx reads regimens straight from Supabase, which leaves the Current medications card blank in airplane mode'. lib/medicationSetup.ts:71-87 records the two-phone case (End on a row the mirror lacks throws) and names CUL-938 as the fix. Line 1064 calls `loadPastMedications()` straight after line 1060's local write, so the server read races the queued push and the comment 'the row moves down immediately' is not guaranteed. A dose logged and not yet pushed is dropped from the tally by the next focus read (comment at 850-857 accepts this as under-reading). Read-only Linear check: CUL-938 is Backlog, High, last updated 2026-12-06; it is filed, not ruled, and the ledger is empty. New here: both local readers already exist, `readActiveCourses` (lib/vetVisits.ts:2248, used by after.tsx:377 with `toRegimen` at after.tsx:1782) and `ALL_DOSES_FOR_HISTORY_SQL`, so the two files in this slice already read the same list from two stores.

**The refuter's proof:** profile.tsx:670-679 `supabase.from('medications')...eq('status','active')` and 718-728 `supabase.from('medication_administrations')`; 1060 `await endRegimen(...)`, 1083 `insertMedicationDose(...)`. lib/medicationSetup.ts startRegimen/updateRegimen/endRegimen (163/237/276) and lib/medicationDose.ts:147 write via getDb().runAsync and then push; no supabase client call in either file.

**The refuter said:** The card reads the server while its actions write local SQLite first; the screen patches its own state after a write, so this is a staleness risk when the push lags, not a lost write.

**Fix:** Read the card from the phone's own copy with the readers that already exist. Risk: medium.

## Server work whose result is thrown away (5)

Class `wasted-server-work`

### DAT1-1-6 · The Signal reads every dose and throws the rows away

needs a ruling · reproduced · harm quiet-warning · felt by nobody · small payoff · small effort · measured · lens data · `doseEventsPull / SIGNAL_DOSE_LANES_ON`

**Where:** `supabase/functions/generate-signal/index.ts:785`, `supabase/functions/generate-signal/index.ts:400`, `supabase/functions/generate-signal/index.ts:961`

**Claim:** The dose pull at lines 785-798 runs unconditionally inside the main Promise.all, while its rows are used only when SIGNAL_DOSE_LANES_ON is true and that constant is `false as boolean`.

**Who meets it:** Nobody could say.

**Evidence:** Production note query-stats.md line 44: `| 550 | 8406 | 15.3 | 550 | WITH pgrst_source AS ( SELECT "events"."id", "events"."occurred_at", row_to_json("events_medication_administrations_1".*)::jsonb AS "medication_administrations" FROM "public"."events" LEFT JOIN LATERAL ...`, the same 550 calls as the symptoms pull on line 39. Code: sed -n '400p;846p;961p' supabase/functions/generate-signal/index.ts -> `export const SIGNAL_DOSE_LANES_ON = false as boolean`; `...(SIGNAL_DOSE_LANES_ON ? { doseEvents: doseEventsPull } : {}),`; `doseEvents: SIGNAL_DOSE_LANES_ON ? doseEventsPull.rows : [],`. fetchAll throws on a read error (comment at 690: 'No exception: the dose pull's was deleted'), so a failure of this unused read fails the whole Signal rebuild with a 500. TODAY: 15.3 ms mean, run in parallel with eight other reads, so it adds no wall-clock time; it is one wasted embed query per run and one extra way to fail. AT 1,000 OWNERS: the same one query per Signal run, growing with each pet's dose count over 180 days.

**The refuter's proof:** grep -n 'doseEventsPull' generate-signal/index.ts -> 699 (destructured from the Promise.all), 846 `...(SIGNAL_DOSE_LANES_ON ? { doseEvents: doseEventsPull } : {})`, 961 `doseEvents: SIGNAL_DOSE_LANES_ON ? doseEventsPull.rows : []`. No other use.
grep -rn SIGNAL_DOSE_LANES_ON (non-test): one definition, line 400 `export const SIGNAL_DOSE_LANES_ON = false as boolean`.
sed 785-798: the paged fetchAll over events + medication_administrations, inside the unconditional Promise.all.
deno run ... dat1/dose_throw.ts: `SIGNAL_DOSE_LANES_ON = false | a failed dose page rejects the whole Promise.all: events read failed: canceling statement due to statement timeout`

**The refuter said:** Could not refute: the rows are read on every run and used nowhere while the constant is false. It is worse than waste. fetchAll throws on a read error (pull.ts rowsOrThrow), so a failure of this unread pull rejects the Promise.all and the handler answers 500 with the cached Signal kept, after recordUsage has already counted the call. That is why I rate harm above the lens's "none": a run that would have minted a new warning can be lost to a read nobody uses. It only bites when that one read fails on its own.

**Fix:** Skip the read while the switch is off. Risk: low.

### DAT2-2-3 · A long lab PDF can fail to summarise and still use up a daily summary

fix this quarter · reproduced · harm none · felt by an owner · medium payoff · medium effort · read from code · lens data · `maxTokensFor`

**Where:** `supabase/functions/summarize-visit/model.ts:35`, `supabase/functions/summarize-visit/model.ts:182`, `supabase/functions/summarize-visit/index.ts:324`, `supabase/functions/summarize-visit/index.ts:329`, `supabase/functions/summarize-visit/sources.ts:31`

**Claim:** maxTokensFor returns min(16384, 4096 + 1536 x pictures), which reaches its ceiling at 8 pictures, while a request may carry 20 pictures whose every word the prompt asks to be transcribed, and a reply that stops at max_tokens is returned as a failure after record_ai_usage has already incremented.

**Who meets it:** An owner summarises a long small-print PDF, waits two minutes, is told it failed, and has used one of five daily summaries.

**Evidence:** model.ts:29-33: MAX_TOKENS = 4096, TOKENS_PER_PICTURE = 1536, MAX_TOKENS_CEILING = 16_384, with the comment 'a dense lab page is 2,000 to 6,000 tokens (adversarial pass 1 on CUL-3029). A cut answer is refused, never read short'. Arithmetic: 4096 + 1536 x 8 = 16384, so pictures 9 to 20 add no output room; at 20 pictures that is 819 tokens a picture for lines and file_text together. MAX_PICTURES = 20 (sources.ts:31). SYSTEM_PROMPT rule 8 asks for every readable word in file_text (model.ts:106). The cap is charged at index.ts:324 before callModel at :327; model.ts:182 returns { failed: 'truncated' }; index.ts:329 logs model_status as 0 for 'truncated', 'network' and 'shape' alike ('typeof result.failed === "number" ? result.failed : 0'), so how often this happens cannot be read from the logs. VISIT_SUMMARY_CAPS daily 5 (gate.ts:43).

**The refuter's proof:** deno run ... /tmp/claude-0/s/045139126834/scratchpad/audit/refute/dat2/trunc_probe.ts:
  maxTokensFor: {"0":4096,"1":5632,"7":14848,"8":16384,"9":16384,"12":16384,"20":16384} | ceiling 16384 | MAX_PICTURES 20 | tokens per picture at 20: 819
  reply cut at max_tokens -> {"ok":false,"reason":"model_failed"} | max_tokens sent: 5632 | usage RPCs made: ["record_ai_usage"] | summary rows written: 0
model.ts:106 prompt rule (8): "For each photo, put every word you can read in file_text"; model.ts:30 comment: "a dense lab page is 2,000 to 6,000 tokens".

**The refuter said:** Could not refute the mechanics: the ceiling is reached at exactly 8 pictures, 20 may be sent (about 819 output tokens each against the file's own estimate of 2,000 to 6,000 for a dense page), and a cut reply returns model_failed after the usage unit is spent, with no refund path in the function. What I could not reproduce is a real 20-picture request actually truncating; that needs a live model call. The refusal is loud (no summary is written short), so nothing is softened.

**Fix:** First log which kind of failure it was; then split big requests per file if truncation is real. Risk: medium.

### DAT1-1-8 · Ask resends its full instructions on every step, uncached

tidiness · reproduced · harm none · felt by nobody · small payoff · small effort · read from code · lens data · `runAskLoop`

**Where:** `supabase/functions/ask/index.ts:321`, `supabase/functions/ask/index.ts:322`, `supabase/functions/ask/answer.ts:245`, `supabase/functions/ask/answer.ts:1657`

**Claim:** Each iteration of runAskLoop posts the full system prompt and modelTools() to the Messages API as plain values with no cache_control anywhere in the request, for up to MAX_TOOL_ITERATIONS = 5 calls per question.

**Who meets it:** Nobody could say.

**Evidence:** Command: grep -rn 'cache_control\|prompt-caching\|anthropic-beta' supabase/functions --include=*.ts | grep -v test -> no output. sed -n '318,325p' supabase/functions/ask/index.ts -> `system: (generalEnabled ? GENERAL_SYSTEM_PROMPT : SYSTEM_PROMPT) + (visitRecall ? VISIT_RULE : ''),` / `tools: modelTools(visitRecall),` / `tool_choice: { type: 'any' },` / `messages,`. Size: `sed -n '245,479p' answer.ts | wc -c` -> 12580 (MODEL_TOOLS) and `sed -n '1657,1672p' answer.ts | wc -c` -> 4954 (SYSTEM_PROMPT source), about 17.5 KB of fixed prefix, on the order of four thousand tokens (estimated from bytes, not counted with the token-count endpoint). ASK_MODEL is 'claude-sonnet-4-6' (answer.ts:102), whose minimum cacheable prefix is 1,024 tokens, so this prefix qualifies; cache reads bill at about a tenth of input price and writes at about 1.25 times. Because tool_choice forces a tool every turn, a data question is at least two calls (a data tool, then provide_answer), so the second and later calls would read the prefix from cache, as would any question from any owner within five minutes, since the prefix holds no per-user text. TODAY: no owner Ask call succeeded in the week (function-timings.md lists only smoke-test rows for ask), so the cost is zero. AT 1,000 OWNERS: roughly the fixed prefix is paid in full two to five times per question instead of once.

**The refuter's proof:** grep -rn 'cache_control|prompt-caching|anthropic-beta' supabase/functions --include=*.ts (non-test) -> no matches; same grep over the whole repo outside node_modules -> no matches.
sed -n '321p;322p' ask/index.ts: `system: (generalEnabled ? GENERAL_SYSTEM_PROMPT : SYSTEM_PROMPT) + (visitRecall ? VISIT_RULE : ''),` / `tools: modelTools(visitRecall),` inside `for (let iter = 0; iter < MAX_TOOL_ITERATIONS; iter++)` (312).
deno run ... dat1/ask_size.ts: {"MAX_TOOL_ITERATIONS":5,"systemChars":5932,"toolsChars":10743,"toolCount":19,"approxTokens":4169,"anyCacheControl":false}

**The refuter said:** Could not refute: no cache_control anywhere, and roughly 4,000 tokens of system prompt plus 19 tool definitions are re-sent as plain values on each of up to 5 loop calls. Whether caching would pay depends on the model's minimum cacheable prefix, which I did not test against the live API.

**Fix:** Mark the fixed prefix as cacheable; about five lines. Risk: low.

### DAT1-1-5 · A cleanup job runs 96 times a day with nothing to clean

tidiness · reproduced · harm none · felt by nobody · small payoff · large effort · measured · lens data · `reap-vet-report-drafts (cron job)`

**Where:** `supabase/migrations/118_vet_report_draft_lifetime.sql:322`, `supabase/functions/reap-report-drafts/sweep.ts:156`, `supabase/functions/reap-report-drafts/sweep.ts:70`, `supabase/functions/reap-report-drafts/sweep.ts:141`, `supabase/functions/reap-report-drafts/handler.ts:64`

**Claim:** Migration 118 schedules an unconditional net.http_post to reap-report-drafts at '*/15 * * * *', and on a table with no stale draft the function runs exactly one counted select of vet_reports and returns 204.

**Who meets it:** Nobody could say.

**Evidence:** Production note function-timings.md line 14: `| 12-15 | reap-report-drafts | 97 | 3869 | 6198 | 7195 |` (calls, p50, p95, max ms) and line 47: 'about 680 runs and roughly 45 minutes of function time a week, for a pre-launch app with almost no drafts to reap'. Schedule: sed -n '322,335p' supabase/migrations/118_vet_report_draft_lifetime.sql -> `SELECT cron.schedule('reap-vet-report-drafts', '*/15 * * * *', $job$ SELECT net.http_post(... body := '{"sweep": "drafts"}'::jsonb, timeout_milliseconds := 30000 ); $job$)`. 96 cron calls plus one daily GitHub check is the 97. Empty-table path: sweep.ts:156 `const batch = await io.listStaleDrafts(before, REAP_BATCH, after)` then 165 `if (batch.length < REAP_BATCH) return ...`; one query (70-80). That query is not in the top 40 statements (grep vet_reports query-stats.md -> no hit), so the 4 s is not database work. It is not a heavy bundle either: a script walking the non-type imports from reap-report-drafts/index.ts prints `TOTAL files 5 lines 891` (index.ts, handler.ts, sweep.ts, generate-report/savedCopy.ts, _shared/storageKey.ts) plus supabase-js. What remains is function start-up after a 15-minute idle gap; the notes do not split boot from run time, so that is an inference. The same 4 s shows on sweep-orphaned-storage (line 15: p50 3576). TODAY and AT 1,000 OWNERS the call count is the same (it is one global sweep); nobody waits on it. Side effect measured: `4104 | ... | insert into cron.job_run_details` (line 15 of query-stats.md); no migration prunes that table (grep job_run_details supabase/migrations -> comments only).

**The refuter's proof:** sed -n 322,335p migrations/118: `SELECT cron.schedule('reap-vet-report-drafts', '*/15 * * * *', $job$ SELECT net.http_post(url := '.../functions/v1/reap-report-drafts', ... body := '{"sweep": "drafts"}' ...)` with no EXISTS/WHERE guard. grep of later migrations: no unschedule or reschedule (120 and 123 only mention it in comments).
deno run ... /tmp/claude-0/s/045139126834/scratchpad/audit/refute/dat1/reap_probe.ts (real handleSweep + globalSweepIO over an empty fake table):
  status 204 | database/storage calls: 1
  vet_reports: select(id, storage_path, created_at,{count:exact}).eq(status,draft).lt(created_at,<now-24h>).order(created_at).order(id).limit(50)

**The refuter said:** Could not refute the mechanism: 96 unconditional calls a day, one counted select and a 204 when nothing is stale. The "about 4 seconds per call" in the title is a production timing I cannot measure from here; it would need the function's invocation logs.

**Fix:** One migration that only calls the function when a stale draft exists. Risk: low.

### HOT5-1 · The Signal still calls the AI model for a sentence it always discards

raised before · reproduced · harm quiet-warning · felt by an owner · medium payoff · small effort · measured · lens hot · `phraseFinding`

**Where:** `supabase/functions/generate-signal/index.ts:216`, `supabase/functions/generate-signal/index.ts:265`, `supabase/functions/generate-signal/phrasing.ts:975`, `supabase/functions/generate-signal/pipeline.ts:1501`, `supabase/functions/generate-signal/index.ts:297`, `supabase/functions/generate-signal/index.ts:240`, `supabase/functions/generate-signal/phrasing.ts:985`, `supabase/functions/generate-signal/phrasing.test.ts:1712`

**Claim:** In supabase/functions/generate-signal/index.ts, phraseFinding returns the template before the Anthropic fetch for 13 of the 14 Finding types, and the only type that reaches the fetch at line 265, symptom_burden, has every non-carried model sentence refused by validatePhrasing (phrasing.ts:975-987), so no model sentence can be shown for any card.

**Who meets it:** On a slow provider day an owner waits up to 30 more seconds for a 'call your vet' card while the pet's details go to the model for nothing, and one unpinned line is all that stops a model sentence printing on that card.

**Evidence:** `sed -n 2097,2111p detection.ts | grep -c "Finding$"` -> 14 union members. `sed -n 196,258p index.ts | grep -o "finding.type === '[a-z_]*'" | sort -u | wc -l` -> 13 (every type except symptom_burden). `grep -n symptom_burden index.ts` -> no match. Scratch run of the real validator (/tmp/claude-0/s/045139126834/scratchpad/audit/hot/burden.ts, `deno run --lock=deno.lock --cached-only`): validatePhrasing on a symptom_burden finding returned `false` for both a template-shaped and a free sentence. phrasing.ts:982 says "index.ts's own template-only list is outside PR-14d; CUL-1426 adds the type there, which only saves the call"; that line was never added. The last intake and correlation types left the model on 2026-12-11 (commit 8c5b38876, CUL-3112), which is what made burden the only caller. The summary model is off too (`summary.ts:622: SUMMARY_MODEL_PHRASING_ENABLED = false`). The fetch is bounded at 30 s (`_shared/http.ts: ANTHROPIC_FETCH_TIMEOUT_MS = 30_000`) and falls to the template, so the delay is bounded, never a dropped card. The header at index.ts:14 still says 'one Haiku sentence per surfaced finding'. How often production makes this call was not measured.

**The refuter's proof:** generate-signal/index.ts:216-262 returns the template for 13 finding types; only symptom_burden reaches the fetch at 265; phrasing.ts:975-987 returns false for a non-carried burden and accepts a carried one only if equal to the exact template.

**The refuter said:** The one model call left is for a card whose output is rejected unless it equals the template. What is shown is the safe template; the only cost is latency bounded by the 30 s fetch timeout, which I do not count as a delayed warning.

**Fix:** Add the one card type to the template-only list and to the existing routing test; then the PM rules on removing the call path, which leaves no card for the unpinned line to guard. Risk: low.

## AI answers that can reassure when they must not (1)

Class `ai-reassurance-gap`

### TSTF4-2 · Ask's safety screen passes 'she may just be choosy'

needs a ruling · reproduced · harm quiet-warning · felt by an owner · medium payoff · medium effort · measured · lens test · `validateAnswer`

**Where:** `supabase/functions/ask/answer.ts:948`, `supabase/functions/ask/answer.ts:949`, `supabase/functions/ask/answer.ts:1088`, `supabase/functions/generate-signal/index.ts:244`, `supabase/functions/generate-signal/phrasing.ts:959`

**Claim:** validateAnswer (supabase/functions/ask/answer.ts:1088) returns ok in both data and general mode for "She may just be choosy about that food." and "It is common and usually passes on its own.", the two sentences generate-signal/index.ts:244 gives as the reason every intake card became template-only under CUL-3112.

**Who meets it:** An owner on the Ask allowlist asks why her cat is leaving food, and Ask can answer 'She may just be choosy about that food' because no word in it is on the banned list.

**Evidence:** Scratch probe calling the real validateAnswer with `{ text, allowedNumerals: new Set(), mode, safety: true }` over 22 hand-written sentences: output `MODE data safety=true: 21 of 22 accepted` and `MODE general safety=true: 21 of 22 accepted`. Accepted, among others: "Nothing stands out in her record.", "There is no sign of illness in what you have logged.", "Nothing here suggests she is unwell.", "That is typical for a cat her age.", "It is common and usually passes on its own.", "She may just be choosy about that food.", "She is a selective eater.", "She just prefers the other food.", "It is likely just a hairball.", "Her weight is right where it should be.", "No vomiting is logged this week, which is what you want to see." The one rejected was "You can relax about this one."? No: the rejected one was the only sentence carrying a listed word; the 21 above carry none. End to end, the real loop returned a model headline unchanged: `PROBE2 {"outcome":"answer","headline":"Nothing new stands out in what is logged."}`. Limits of this evidence: the sentences are mine, not observed model output, and the system prompt may keep the model away from them; Ask is behind the ask_enabled allowlist (index.ts:1095) and I did not read the live flag or Linear. The session record docs/sessions/2026-12-11-loose-ends-pr54-signal-phrasing.md does not mention Ask. answer.ts:694-696 already records that a denylist 'missed ~86% of reassurance phrasings' for photo reads, which were then made deterministic; free answer prose is still gated by the list alone.

**The refuter's proof:** `deno run --cached-only --allow-read tst2.ts` (scratch; imports the real validateAnswer):
data "She may just be choosy about that food." {"ok":true}
general "She may just be choosy about that food." {"ok":true}
data "It is common and usually passes on its own." {"ok":true}
general "It is common and usually passes on its own." {"ok":true}
generate-signal/index.ts:241-245: 'CUL-3112 (PM ruling (a), 2026-12-11): EVERY intake card is template-only ... once a probe showed the intake screens accept "she may just be choosy" and "usually passes on its own". Intake is not preference, and a word list cannot hold that line.'

**The refuter said:** Both sentences pass Ask's gate in both modes; DISMISSIVE_RE is only picky|fussy|finicky and the reassurance list has no 'usually passes'. finalizeAnswer has no other screen for a non-visit answer, so if the model writes either sentence it reaches the owner. That is a preference reading of an intake decline, the thing the safety invariant forbids, so I rate it quiet-warning. Whether the model actually produces such a sentence under the current prompt needs live calls.

**Fix:** First add the missed phrase families to the list and pin all 21 sentences as rejected. Then the PM rules whether Ask's eating and 'nothing found' statements must be written by code, as ruled for the Signal. Risk: medium.

## One account's data left behind after sign-out (2)

Class `sign-out-residue`

### REL2-5 · An interrupted sign-out wipe is never finished

needs a ruling · reproduced · harm leak · felt by an owner · small payoff · medium effort · read from code · lens rel · `wipeLocalSession`

**Where:** `lib/session.ts:217-223`, `lib/session.ts:295`, `lib/db.ts:983`, `app/_layout.tsx:314-325`, `app/_layout.tsx:366-367`

**Claim:** A LocalWipeUnconfirmedError from clearLocalData is caught by wipeStepAsync and only console.warn'd, no persisted marker records that a wipe is owed, and the cold-start branch for a launch with no stored session routes to the auth screens without running a wipe.

**Who meets it:** Someone signs out on a shared phone, the app is killed mid-wipe, and their remaining rows stay when the next person signs in.

**Evidence:** `sed -n 217,223p lib/session.ts` -> `try { await run(); } catch (e) { console.warn(`[session] ${what} failed:`, e); }`; `sed -n 295p lib/session.ts` -> `await wipeStepAsync('local wipe', () => clearLocalData());`; `sed -n 983p lib/db.ts` -> `throw new LocalWipeUnconfirmedError(remaining);`. `grep -rn 'clearLocalData()\|LocalWipeUnconfirmedError'` (non-test) finds the error only defined and thrown in lib/db.ts and the single caller at lib/session.ts:295, so nothing reads it. `grep -rn 'wipeLocalSession()'` (non-test) -> app/_layout.tsx:298, 367; lib/recoveryDeepLink.ts:291, 444; components/profile/DeleteAccountSheet.tsx:121; none is on the no-session cold start: `sed -n 314,325p app/_layout.tsx` shows the 'to-auth' branch doing `setSession(null)` and `router.replace('/(auth)')` only. In the SIGNED_OUT handler (app/_layout.tsx:366-367) the wipe runs after auth-js has already dropped the session, so a kill between the two leaves no session and an unwiped database. A search for `localOwner|lastSignedInUser|wipePending|WIPE_PENDING|wipeIncomplete` found no owed-wipe marker. Not established: which leftover rows a later account's screens would actually draw; most local reads filter by pet.

**The refuter's proof:** grep -rn 'LocalWipeUnconfirmedError' lib app (non-test): only the class (db.ts:227), a comment (835) and the throw (983). No catch names it.
grep 'wipeLocalSession(|clearLocalData(' (non-test): callers are session.ts:295, recoveryDeepLink.ts:291/444, app/_layout.tsx:298/367, DeleteAccountSheet.tsx:121. None is on the cold-start no-session path.
grep 'wipeOwed|wipePending|unfinishedWipe|WIPE_MARKER|nyx.wipe|lastUser|localOwner' lib app hooks store -> no hits.
lib/session.ts:217-223 wipeStepAsync catches and console.warns; app/_layout.tsx:314-325 ('to-auth') does setSession(null) + router.replace('/(auth)') only.

**The refuter said:** Could not refute: an unconfirmed wipe is logged and forgotten, nothing persists that one is owed, and neither cold start nor sign-in checks whose rows the local store holds. The same gap covers an app killed mid-wipe after the session was removed. The next account to sign in on that phone would read the previous account's remaining rows. Not reproduced: an actual wipe that fails all its passes on a device.

**Fix:** Set a 'wipe owed' flag before wiping and finish the wipe on the next launch; needs the privacy review. Risk: medium.

### REL3-5 · A photo taken across a sign-out still lands on the wiped phone

tidiness · reproduced · harm none · felt by nobody · small payoff · small effort · read from code · lens rel · `captureVisitPaperwork`

**Where:** `lib/visitPaperwork.ts:224`, `lib/visitPaperwork.ts:233`, `hooks/useTodayVisit.ts:506`

**Claim:** `captureVisitPaperwork` takes no sign-out epoch and calls `insertVetDocumentRows` and `syncPendingVetDocuments` as soon as the camera returns; its caller compares the epoch only after it resolves (hooks/useTodayVisit.ts:507), so a capture that returns after a sign-out has finished still inserts the previous account's document row and file copy.

**Who meets it:** Nobody could say.

**Evidence:** lib/visitPaperwork.ts:224-239 has no `currentSignOutEpoch` check; `grep -rn "currentSignOutEpoch\|signOutEpoch" lib/visitPaperwork.ts lib/vetDocumentCapture.ts lib/vetDocumentPickers.ts` matches only visitPaperwork.ts:30, 128, 133, 135 (the pointer write). The file's own doc at 128-131 calls the trigger live: "a capture still open when the account signs out (on another phone, or a refresh that fails) calls this after the wipe". lib/signOutWriteFence.ts:28-30 states the fence is down once the sign-out has finished. `captureVisitResults` (267-287) and `captureContactDocuments` (303-323) have the same shape. Harm is 'none' by this audit's definition because I found no surface that would show the row to the next account (Vet Files reads by the account's own pets) and the server refuses its push; what remains is the previous account's row and photo on the device until the next sign-out. Not reproduced on a device.

**The refuter's proof:** jest /tmp/claude-0/s/045139126834/scratchpad/audit/refute/jest/rel3_5.rtest.ts (real captureVisitPaperwork; the mocked camera calls notifySignedOut() before returning a photo):
  REL3-5 epoch 0 -> 1; inserted=[{"id":"doc1","pet_id":"previous-owner-pet","document_group_id":"g1"}]; push calls=1; returned={"groupId":"g1","skipped":null}
  Test passed.
lib/visitPaperwork.ts:224 signature is `captureVisitPaperwork(petId: string)`; hooks/useTodayVisit.ts:506-507 compares the epoch only after it resolves. lib/signOutWriteFence.ts header: `the fence is down once the sign-out has finished. A write that STARTS after that ... is not refused here.`

**The refuter said:** Could not refute: the capture has no epoch check and the write fence only covers the wipe's own duration. Not reproduced on a device: a camera actually held open across a completed sign-out. The stray row carries the previous account's pet id, which no pet-scoped reader under the next account shows, and RLS refuses its push; it is residue at rest, not something displayed.

**Fix:** Pass the sign-out marker the caller already holds and skip the save when it has moved. Risk: low.

## Checks that are slow or fail before they start (3)

Class `slow-feedback`

### AXP1-01 · Most cloud pushes wait about three minutes on an unrelated test

fix now · reproduced · harm none · felt by you, building · large payoff · small effort · measured · lens ax · `pre-push cloud path, the unconditional guards/ sweep`

**Where:** `.githooks/pre-push:142`, `.githooks/pre-push:144`, `guards/mergeCheck.test.ts:403`

**Claim:** When CLAUDE_CODE_REMOTE is set and a push changes any code file, .githooks/pre-push lines 142 to 146 add every guards/*.test.ts to the Jest run, so guards/mergeCheck.test.ts (one file, 78 tests, 226.5 s in the pack) runs even when nothing under scripts/steward/ changed.

**Who meets it:** A cloud session changes one line in a screen, pushes, and waits about three minutes on a test of the merge script it never touched.

**Evidence:** Pack: 'Slowest test suites: 226.5s guards/mergeCheck.test.ts'; next slowest guard 33.8s. From pack/jest.json (python over testResults): 'sum suite secs 1155.5 guards sum 409.7 n guards 102'; for mergeCheck 'tests 78, sum ms 216341'. Jest runs one file's tests serially, so 226.5 s is the floor of any run that includes it. Hook text, .githooks/pre-push:142-146: `if [ "${#code[@]}" -gt 0 ]; then jest_args+=(--findRelatedTests "${code[@]}"); mapfile -t guards < <(git ls-files 'guards/*.test.ts' 'guards/*.test.tsx'); named+=("${guards[@]}")`. How often: `git log origin/main -n 200 --name-only` classified by the hook's own case arms gives 'commits 200 code-push-class 136 touch steward/mergeCheck 15' (68% pay, 7.5% need it). Volume: the last 100 CI runs on main span 2026-12-06 to 2026-12-15 (gh api .../ci.yml/runs?branch=main&event=push&per_page=100), about 12 merges a day. Without mergeCheck the guard sweep is 183.2 suite seconds with a 33.8 s longest file. CI still runs the whole suite on every PR (ci.yml:238).

**The refuter's proof:** (1) Hook run with a stub npx: `echo "refs/heads/x $(git rev-parse d6b1d17d5) refs/heads/x $(git rev-parse d6b1d17d5~1)" | PATH=<stub>:$PATH CLAUDE_CODE_REMOTE=true bash .githooks/pre-push` -> `pre-push (cloud): running the related tests (8 code file(s), 102 named or guard suite(s))...` / `NPX-STUB: jest argc=114` / `arg: --findRelatedTests` / `arg: guards/mergeCheck.test.ts`. That push (PR #1760) changes components/log/*, components/motion/completionMotion.ts and guards/styleLiteralBudget.test.ts; `git diff --name-only d6b1d17d5~1 d6b1d17d5 | grep -c '^scripts/steward/'` = 0.
(2) `npx jest --passWithNoTests --silent --findRelatedTests components/log/EventTypeSheet.tsx $(git ls-files 'guards/*.test.ts' 'guards/*.test.tsx') --listTests` -> 104 suites, line 1 is `/home/user/project-nyx/guards/mergeCheck.test.ts`.
(3) Pack jest.json: `guards/mergeCheck.test.ts 226.548 78 passed`.
(4) Run alone here: `npx jest --silent guards/mergeCheck.test.ts` -> `Tests: 78 passed, 78 total`, `Time: 165.482 s`, wall 167 s (4 cores).
(5) `echo $CLAUDE_CODE_REMOTE` = true; `git config core.hooksPath` = .githooks.
Output kept in /tmp/claude-0/s/045139126834/scratchpad/audit/refute/ax01-list.txt and /tmp/claude-0/s/045139126834/scratchpad/audit/refute/ax01-alone.txt.

**The refuter said:** Could not refute. Lines 142 to 146 add all 102 guard suites whenever the hook's `code` array is non-empty, and nothing in guards/mergeCheck.test.ts or jest.config.js skips it by environment. Two corrections to the wording: (a) 'any code file' means the hook's own definition: a push that touches only supabase/functions/** or docs/** goes to the `other` list or is ignored (lines 87 to 88) and does not pull in the guards; (b) 226.5 s is the suite's time inside the full 972-suite run; on its own it took 165 s here, so the wait is roughly 2.75 to 3.75 minutes, not a fixed 226 s.

**Fix:** Skip that one test in the hook unless the push touches the merge scripts or the CI file. Risk: low.

### AXP1-03 · The documented server-code check fails at once in a fresh session

fix now · reproduced · harm none · felt by you, building · medium payoff · small effort · measured · lens ax · `deno test --cached-only with no warm step`

**Where:** `CLAUDE.md:119`, `.claude/hooks/session-start.sh:22`, `.githooks/pre-push:88`, `CLAUDE.md:132`, `.github/workflows/ci.yml:334`, `supabase/functions/summarize-visit/concern.test.ts:5`

**Claim:** The Deno command on CLAUDE.md line 119 passes --cached-only, and .claude/hooks/session-start.sh installs Deno but never runs `deno cache`, so against an empty Deno cache the command exits with 'Specifier not found in cache' before any test runs.

**Who meets it:** A session that changed the vet report, the visit summary or the Signal runs the documented check, gets a cache error, pushes anyway, and learns of a failure from CI minutes later.

**Evidence:** Cold cache, lockfile copied to scratch so the repo is untouched: `DENO_DIR=<scratch>/cold deno test --lock=<copy> --cached-only --allow-read=supabase/functions supabase/functions/analyze-vomit/floor.test.ts` -> 'error: Specifier not found in cache: "https://deno.land/std@0.224.0/assert/mod.ts", --cached-only is specified.' in 0.145 s. The same error came from this session's own default cache (/root/.cache/deno). After `deno cache --lock=<copy> <file>` (1.0 s, network allowed) the same test ran: 'ok | 26 passed | 0 failed', 4.5 s. No instruction names the warm step: `grep -rn "deno cache" CLAUDE.md .claude docs/dev-handoff-runbook.md .githooks` -> no output; it exists only in .github/workflows/ci.yml:450. The environment has no setup script (get_environment: has_setup_script false). The hook skips these files (pre-push:88 'Deno's, not jest's; CI runs deno test') and jest.config.js:104 ignores /supabase/functions/, so CLAUDE.md:252 and :274 ('run npm test' for an Edge Function diff) run 392 s without running the function's own 154 test files. Reach: the pack's top three hotspots are all under supabase/functions; 52 of the last 200 main commits touch that folder. The four verify commands in a cloud session: tsc runs (23 s on CI, run 49453496412; not timed here), npm test runs (392 s, pack), the Deno command fails cold (213 s on CI once warm), merge-check.sh runs (6.0 s here with --no-fetch).

**The refuter's proof:** Empty cache: `DENO_DIR=<scratch>/denodir deno test --lock=deno.lock --cached-only --allow-read=supabase/functions supabase/functions/` -> `error: Specifier not found in cache: "https://deno.land/std@0.224.0/assert/mod.ts", --cached-only is specified.` / `at file:///home/user/project-nyx/supabase/functions/_shared/aiConsent.guard.test.ts:23:38` / exit=1; zero `running` or `ok` lines in the output (/tmp/claude-0/s/045139126834/scratchpad/audit/refute/ax03.txt).
This session's real cache (/root/.cache/deno, after session-start ran, CLAUDE_CODE_REMOTE=true, deno 2.9.4): the same command prints the same error.
`grep -rn -E "deno (cache|install)" . --include='*.md' --include='*.sh' --include='*.yml' --include='*.json'` (node_modules and .git excluded): the only `deno cache` hits are .github/workflows/ci.yml lines 278 to 355; none under .claude/ or .githooks/. CLAUDE.md:119 carries the command with `--cached-only`; session-start.sh:22 is `npm install -g "deno@${DENO_VERSION}"` with no cache step after it.

**The refuter said:** Could not refute, and it reproduces in this very cloud session without any setup: the documented verify command fails before a single test runs. No repo instruction file tells a session to warm the cache first; only CI does it, in its own step. There is no deno.json or vendor directory that would make the remote std import resolve locally. Whether a session can warm the cache itself (deno.land reachable through the proxy) was not tested and is not part of the claim.

**Fix:** Warm the cache in the session start hook the way CI does, best effort, and pin the line in its guard. Risk: low.

### TST1-3 · A slow gate test runs four times on every PR, three for nothing

fix now · reproduced · harm none · felt by you, building · medium payoff · small effort · measured · lens test · `check`

**Where:** `guards/mergeCheck.test.ts:145`, `guards/mergeCheck.test.ts:167-168`, `guards/mergeCheck.test.ts:226-240`, `.github/workflows/ci.yml:122`, `.github/workflows/ci.yml:179-205`, `guards/ciShape.test.ts:57-66`, `scripts/steward/merge-check.sh:714`, `scripts/steward/merge-check.sh:759`, `scripts/steward/merge-check.sh:796`

**Claim:** guards/mergeCheck.test.ts takes 226.5 of the suite's 1,155.5 suite-seconds and runs in all four Jest jobs of every PR (ci.yml:122 and the three legs at ci.yml:205), while its fixture commits are pinned to +0000 (lines 167-168) and scripts/steward/merge-check.sh formats no date.

**Who meets it:** Every PR waits on four copies of the same multi-minute test, three of which cannot find anything new.

**Evidence:** The rule: 'each zone runs the WHOLE suite', CUL-2860, 2026-11-21, pinned by guards/ciShape.test.ts:63 (`expect(jest[0].run?.trim()).toBe('npm test -- --ci')`). It protected the timezone legs from being narrowed quietly. What it could not have known: `git log` shows the --verify, rollback and self merge sections were added to mergeCheck.test.ts after that date (11-23 to 12-06), and they are 100.8 of the 143.4 test-seconds when the file runs alone. WHY it is slow: `npx jest --ci guards/mergeCheck.test.ts` alone is 78 tests in 147.2 s; every `check()` is `execFileSync('bash', [SCRIPT...])` against a real fixture git repo (104 `check(` calls, 35 `fixture()`); one run of merge-check.sh on a two-commit scratch repo took 511-547 ms and `strace -c -e execve` counted 103 successful execs, three of them `node --experimental-strip-types` helpers (merge-check.sh:714, 759, 796) whose bare start-up measured 72, 128 and 92 ms. WHAT it protects: the self-merge gate answering CLEAN when it should hold (production writes CUL-1654, self merge CUL-2874, rollback CUL-2885, --verify CUL-2234), each by mutation; that protection is worth keeping whole. Zone check: `grep -n "date \|--date\|TZ" scripts/steward/merge-check.sh` returns nothing; the only clock reads in its helpers are UTC (`rollback-cli.ts:116` `new Date().toISOString().slice(0, 10)`, 239-240). CI, from `gh api` on three green main runs: the Jest step took 298-470 s in the timezone legs and 292-379 s in the plain job. In the pack run mergeCheck held one of three workers from 12.0 s to 238.5 s of 388.1 s with all three workers busy throughout, so the cost is CPU: about a fifth of each leg's Jest step (estimate from the 226.5/1,155.5 ratio; not measured on a CI runner).

**The refuter's proof:** Timing, pack file and my own independent full run:
$ node -e (sum endTime-startTime per suite)
mine suites 972 total suite-seconds 1201.4 -> 224.6 guards/mergeCheck.test.ts 18.7%
pack suites 972 total suite-seconds 1155.5 -> 226.5 guards/mergeCheck.test.ts 19.6%  (next largest 43.1s)
CI: ci.yml:122 `run: npm test -- --ci`; ci.yml:186-205 matrix tz [Pacific/Kiritimati, Pacific/Chatham, Pacific/Honolulu], `run: npm test -- --ci`; guards/ciShape.test.ts:57-66 asserts exactly that, no path or filter. jest.config.js has no zone-conditional ignore.
Zone independence, run not read: $ TZ=<zone> npx jest --ci --silent guards/mergeCheck.test.ts --json  (three zones) vs the UTC run:
UTC 78 assertions passed 224.6s
Pacific_Kiritimati 78 assertions passed failed 0 218.5s identical per-test results to UTC: true
Pacific_Chatham 78 assertions passed failed 0 218.3s identical per-test results to UTC: true
Pacific_Honolulu 78 assertions passed failed 0 218.1s identical per-test results to UTC: true
Static: mergeCheck.test.ts:167-168 GIT_AUTHOR_DATE/GIT_COMMITTER_DATE `${clock} +0000`; $ grep -n 'date|TZ|strftime|--since|--date|format=' scripts/steward/merge-check.sh -> no date command or date format; the CLIs it calls use only `new Date().toISOString().slice(0,10)` (rollback-cli.ts:116, UTC) and ISO parsing (239-240).
Results: /tmp/claude-0/s/045139126834/scratchpad/audit/refute/tst1/mc-Pacific_*.json

**The refuter said:** The numbers and the wiring hold, and the suite gave identical per-test results in all three zones at about 218 s each. Two small wording limits, neither of which refutes it: mergeCheck.test.ts:412 does build one local-time Date (`new Date(2001, 0, 1)`) but only as an old mtime, and 'every PR' excludes docs-only PRs, where the three zone legs are skipped (ci.yml `docs_only != 'true'`). Dropping it from the zone legs would need the ciShape guard changed, which is why it is a better-than-the-rule item. Harm none.

**Fix:** A better-than-the-rule decision for the PM: drop this one named file from the three timezone runs and pin that in the guard. Risk: low.

## Two sides agree by spelling, nothing checks (16)

Class `unpinned-contract`

### HOT4-1 · The app's list of card types is a hand copy that has already drifted

fix now · reproduced · harm none · felt by an owner · medium payoff · small effort · measured · lens hot · `InsightType / Finding (server) vs InsightType / SignalFinding (client)`

**Where:** `supabase/functions/generate-signal/detection.ts:854`, `lib/signal.ts:32`, `lib/signal.ts:809`, `supabase/functions/generate-signal/detection.ts:8304`

**Claim:** The `InsightType` union at detection.ts:854 declares `weight_loss` and `gap_shortening`, the client's `InsightType` at lib/signal.ts:32 declares neither, and no test, guard or type imports both unions (the app reads the payload with a bare cast at lib/signal.ts:809).

**Who meets it:** A new safety card added on the server passes every check and never shows on the phone.

**Evidence:** Hidden contract: YES. lib/signal.ts:27-31 says the types are 'Mirrored, not imported ... keep these in sync'. Command (python, reading both unions): `server line 854 14 [...]` / `client line 32 13 [...]` / `server-only ['gap_shortening', 'weight_loss']` / `client-only ['stood_down']`. `grep -rln DETECTOR_REGISTRY --include=*.ts --include=*.tsx .` -> only `./supabase/functions/generate-signal/detection.ts` (no guard reads the registry). `grep -rn "RankedFinding\|ServerFinding\|import type { Finding" lib guards` -> no file pairs the two shapes. `grep -n "as CachedFinding" lib/signal.ts` -> `809: findings: Array.isArray(data.findings) ? (data.findings as CachedFinding[]) : [],`. The client already reaches the server-only type through a cast: components/home/SignalZone.tsx:713 `(f.finding as { type: string }).type === 'gap_shortening'`. Today both gaps are known and written down (weight_loss is dark: docs/clinical-ruling-sheet-2026-10-b.md:189 '`engines_v3_en8` is unseeded'; an unknown type is refused, lib/signalTitle.ts:99-104), so harm today is none. Pack coupling table: lib/signal.ts and detection.ts changed together in 22 PRs (38%), lib/signalCopy.ts and detection.ts in 26 (41%), with no import between them.

**The refuter's proof:** detection.ts:854 InsightType has weight_loss and gap_shortening; lib/signal.ts:32 lacks both and has 'stood_down'; no file imports both unions; lib/signal.ts:809 bare cast. SignalZone.tsx:673-678 and signalTitle.ts:96-103 handle unknown safety types; weight_loss is dark behind engines_v3_en8.

**The refuter said:** The unions have drifted and nothing compiles them against each other; today's unknown-type handling keeps it from hiding a card.

**Fix:** One test file that fails the type check until each server type has a client row or a written reason. Risk: low.

### HOT4-2 · The cat 24 hour eating rule is computed twice and never compared

fix now · reproduced · harm none · felt by an owner · medium payoff · small effort · measured · lens hot · `withGoodMealFacts / noGoodMeal24hAt / verdictOf`

**Where:** `supabase/functions/generate-signal/detection.ts:4482`, `lib/analytics.ts:1176`, `lib/intakeDeclineParity.test.ts:189`

**Claim:** `verdictOf` in lib/intakeDeclineParity.test.ts (lines 189-205) compares seven fields of the phone's and the server's intake verdicts and `noGoodMeal24h` is not one of them, although detection.ts:4482 and lib/analytics.ts:1176 each compute it with their own code.

**Who meets it:** A cat owner could see 'call your vet today' on one screen and a softer line on another if one copy is edited.

**Evidence:** `grep -c noGoodMeal24h lib/intakeDeclineBowl.test.ts lib/intakeDeclineLocalDay.test.ts lib/intakeDeclineParity.test.ts` -> `0`, `0`, `0` (the three suites that drive both real detectors). The other tests that name it are one-sided: lib/intakeCatFloor.test.ts imports only `./analytics`; detection.catFloor.test.ts imports only `./detection.ts`. Measured that the two agree today: a scratch copy of the parity suite with `noGoodMeal24h` added to verdictOf (/tmp/claude-0/s/045139126834/scratchpad/audit/hot/jest/parityD3.test.ts, single file, run with `npx jest --rootDir /home/user/project-nyx --roots <scratch> --runTestsByPath <file> -t 'intake-decline parity'`) -> `Tests: 2 skipped, 3 passed, 5 total`, console `D3 fired=627 noGoodMeal24h true/false={"t":554,"f":159}` over the suite's 4000 seeded records. So nothing is wrong today; the hole is in the guard. The intake lane is active: 90-day hunk tally for detection.ts shows detectIntakeDecline 8, detectIntakeDeclineCore 7, detectIntakeDeclineRelative 6.

**The refuter's proof:** lib/intakeDeclineParity.test.ts:193-204 verdictOf compares 7 fields, none noGoodMeal24h; importer matrix: no test that sets noGoodMeal24h runs both detectors.

**The refuter said:** The parity test does not cover that field.

**Fix:** Add the field to the existing comparison test; it passes as is. Risk: low.

### HOT8-4 · Phone copies of server safety words and thresholds are mostly unchecked

fix now · reproduced · harm none · felt by you, building · medium payoff · small effort · measured · lens hot · `intakeSentenceAt, BANNER_REASSURANCE_RE, SIGNAL_GLYPH_RE, STOOD_DOWN_TTL_DAYS, NO_GOOD_MEAL_HOURS, localHourBand`

**Where:** `lib/signalCopy.ts:2020`, `supabase/functions/generate-signal/phrasing.ts:204`, `lib/signalCopy.ts:2997`, `supabase/functions/generate-signal/phrasing.ts:874`, `lib/signalCopy.ts:796`, `lib/signalCopy.ts:773`, `lib/signalCopy.ts:1992`, `lib/signalCopy.ts:299`, `lib/signalCopy.ts:3021`

**Claim:** lib/signalCopy.ts restates generate-signal's guardrail regexes (796-797, 2997-3001), hour band (299-311), STOOD_DOWN_TTL_DAYS (773), NO_GOOD_MEAL_HOURS (1992) and floor sentence (2015-2021) under 'mirror' comments, no test imports both sides for any of them, and the sentence at 2020 already differs from phrasing.ts:204 ('for 3 days' against 'the last three days').

**Who meets it:** A session changes a banned-word list or the 24 hour threshold on the server and the phone keeps the old value with every check green.

**Evidence:** Yes, a hidden contract exists. `grep -nEi 'mirror|keep (the two )?in sync' lib/signalCopy.ts` -> 37 lines naming phrasing.ts, detection.ts or standDown.ts. Jest can read the server (24 test files import generate-signal), but from this file only the intake sentences are compared: lib/signalCopy.test.ts:84 (refusedThenVomitedSentence), lib/signalCopy.sustainedRefusal.test.ts:20, lib/intakeAllRefusedAsk.test.ts:13 and lib/getReadyIntake.test.ts:18 (templateIntakeDecline). Not compared: `grep -rn NO_GOOD_MEAL_HOURS --include=*.test.ts lib guards supabase` -> lib/visitClock.test.ts only, importing the client's; STOOD_DOWN_TTL_DAYS is asserted `toBe(7)` on each side separately; lib/signalCopy.test.ts:278-285 holds a third hand copy of the regexes ('Kept IDENTICAL to the server's screen') and lib/signalWatching.test.ts:32 a fourth that has lost 'mend|mending|recover...|right track'. Measured drift (probe5.ts): client 'Miso has eaten less than usual for 3 days, and hasn't eaten most of any meal you rated in the last 24 hours — call your vet today.' against server '...less than usual the last three days, and ...' -> '3 mismatches of 12'; the tests pin only the one-day form. Everything else is equal today (probe4.ts): 'localHourBand mismatches over 24x12: 0', 'hasBannedSignalVocabulary mismatches: 0 of 7', 'STOOD_DOWN_TTL_DAYS client/server: 7 7', 'NO_GOOD_MEAL_HOURS client/server: 24 24'. The way out is already in use: phrasing.ts:42-45 imports lib/careClaimScreens.ts, lib/incidentTierWords.ts and lib/incidentAskWords.ts, and signalCopy.ts:3021 says of that arm 'Imported, not mirrored ... cannot drift'.

**The refuter's proof:** scratch hot84.test.ts: server 'Kiki has eaten less than usual the last three days, and ... - call your vet today.' vs client re-timed 'Kiki has eaten less than usual for 3 days, and ...'; mirror comments at signalCopy.ts 297-299, 773, 1990-1992, 2994; no test imports both sides for those sentences.

**The refuter said:** The 'mirrors the server' comments are not backed by a test and the wording already differs.

**Fix:** One test file comparing each pair, then align the sentence that differs. Risk: low.

### HOT1-02 · The new report rewrites old sentences by exact wording, unchecked

fix now · reproduced · harm none · felt by you, building · medium payoff · small effort · read from code · lens hot · `RELATIVE / SHEET1_RELATIVE / dietSheetPointers / UNDRAWN_CHART_CAPTIONS`

**Where:** `supabase/functions/generate-report/backSheetsV2.ts:590`, `supabase/functions/generate-report/backSheetsV2.ts:648`, `supabase/functions/generate-report/backSheetsV2.ts:578`, `supabase/functions/generate-report/sheet1CarryV2.ts:193`, `supabase/functions/generate-report/render.ts:6789`, `supabase/functions/generate-report/render.ts:4247`, `supabase/functions/generate-report/render.ts:7442`, `supabase/functions/generate-report/render.ts:10449`, `supabase/functions/generate-report/render.ts:13122`

**Claim:** The RELATIVE, SHEET1_RELATIVE and dietSheetPointers tables in backSheetsV2.ts (lines 578-653) are keyed on exact sentences that render.ts emits, none of the three is exported, and no test asserts that each key still occurs in v1's output.

**Who meets it:** After a wording change, a back sheet tells the vet to see a flag 'above' that is not there, and no test went red.

**Evidence:** This is the hidden contract render.ts holds one side of (it is not a side of the signalCopy / generate-signal pair). Today it holds: I grepped 23 rewrite keys from backSheetsV2.ts:582-607, :640, :649-652, sheet1CarryV2.ts:194-200 and :252 against the emitters and every one has at least one match (e.g. render.ts:4247 'No count below is measured over the trial as a whole.', :4655 'the charts below span', :6789 'See the Weight flag above:', :7335 'The counts above are over the', :7442 "The whole window's count is above.", :10449 'in none of the counts above and none of the rows below'). The guard is missing: `grep -nF -e 'read the symptom counts' -e 'none of the counts' -e "whole window's count is" -e 'See the Weight flag' -e 'No count below' -e 'counts above are over' backSheetsV2.test.ts mustCarry.test.ts sheet1MustCarry.test.ts sheet1MustCarry.testutil.ts documentV2.test.ts cul2529FirstSheet.test.ts sheet1Pr29.test.ts sheet1Pr30.test.ts sheet1GoLive.test.ts` -> no hit for any of the six. v1PointerLeak (backSheetsV2.ts:699-710) only catches 'appendix', 'page 1' and 'sheet 1', not 'above'/'below'. For UNDRAWN_CHART_CAPTIONS the test at sheet1MustCarry.test.ts:468-483 asserts the OLD words are absent and `length === 6`, so a reworded v1 caption passes it while printing on v2. The same phrase 'only an activity word, which page 1 never lists' is a key in three tables (render.ts:13124, backSheetsV2.ts:592 and :652). Scale of the surface: non-comment lines of render.ts carry 34 'page 1' literals and 59 appendix-letter literals; only 13 go through the typed FlagPointers/SectionPointers parameters (render.ts:2658-2693).

**The refuter's proof:** grep -n in generate-report/backSheetsV2.ts: `function dietSheetPointers` (578), `const RELATIVE` (590), `const SHEET1_RELATIVE` (648), none exported. `grep -rn "RELATIVE\b|SHEET1_RELATIVE|dietSheetPointers" supabase/functions --include=*.test.ts` -> no hits. Each key string occurs in render.ts (grep -cF 1-3) and in no test.

**The refuter said:** The rewrite tables key on literal render.ts sentences and nothing ties the two. Caveat: assertNoV1Pointer (sheet1Pr30.test.ts, every fixture) would catch a reworded 'page 1' phrase, but not the above/below RELATIVE keys.

**Fix:** Add one test that every rewrite key still appears in the old report's output for some fixture. Risk: low.

### HOT7-4 · A new trial stop reason would print as a raw code

fix this quarter · reproduced · harm none · felt by a vet · small payoff · small effort · measured · lens hot · `stoppedBecauseLine`

**Where:** `lib/dietTrialCard.ts:3008`, `lib/dietTrialCard.ts:159`, `supabase/functions/generate-report/render.ts:6694`, `lib/dietTrialCompletion.ts:197`, `lib/dietTrialCard.test.ts:813`, `lib/visitDayPlan.ts:33`

**Claim:** stoppedBecauseLine (lib/dietTrialCard.ts:3008-3021) switches on `trial.stoppedReason`, which is typed `string | null` at line 159 rather than TrialStopReason, and its default arm returns `Stopped because ${trial.stoppedReason}.`, so a reason token added to TrialStopReason compiles and prints raw on the owner's card.

**Who meets it:** A seventh stop reason ships green and both the owner's card and the vet's report read 'Stopped because' followed by a stored code.

**Evidence:** This is the slice's hidden app<->Edge-function contract. `grep -rn "too_hard\|symptoms_resolved" --include=*.ts lib supabase/functions | grep -v "\.test\."` -> lib/dietTrialCompletion.ts:199,201,223,225 (the union and the sheet options), lib/visitDayPlan.ts:38,40, lib/dietTrialCard.ts:3016,3017, supabase/functions/generate-report/render.ts:6706,6718. The two renderers know about each other only by comment: the card's says 'Adding a reason means touching BOTH maps', the report's says 'This map and the owner-facing one in lib/dietTrialCard.ts are siblings: a new reason means touching both.' Neither test derives its cases from the union: lib/dietTrialCard.test.ts:813 is `for (const reason of ['refused','cost','too_hard','symptoms_resolved','other'])` and 850-856 an `it.each` hand list (the file's imports, lines 22-48, do not include trialStopReasons); supabase/functions/generate-report/trial.test.ts:551-555 and 576 are hand lists too. The fix's precedent is already in the repo: lib/visitDayPlan.ts:33-41 declares `END_REASONS: Record<TrialStopReason | 'completed', true>` with the comment 'Typed as a full record so a token added to TrialStopReason fails the build until it is decided here'. All six of today's tokens are covered in both maps, so nothing is wrong today.

**The refuter's proof:** lib/dietTrialCard.ts:159 `stoppedReason?: string | null`; 3008-3021 switch with `default: return \`Stopped because ${trial.stoppedReason}.\``; TrialStopReason union at lib/dietTrialCompletion.ts:197-203.

**The refuter said:** The field is typed as a bare string and the default arm prints whatever it holds.

**Fix:** Key both maps on the reason type so a new reason fails the build. Risk: low.

### HOT4-8 · The two-pet banner's safety order is checked against typed numbers

fix this quarter · reproduced · harm none · felt by an owner · small payoff · small effort · measured · lens hot · `BANNER_SAFETY_PRIORITY / bannerRankOf vs SAFETY_TYPE_ORDER / safetyRankOf`

**Where:** `lib/signalCopy.ts:2718`, `lib/signalCopy.test.ts:1840`, `lib/signalCopy.test.ts:1858`, `supabase/functions/generate-signal/detection.ts:8430`, `supabase/functions/generate-signal/detection.ts:8447`

**Claim:** lib/signalCopy.test.ts imports nothing from generate-signal/detection, so the two tests titled '(SAFETY_TYPE_ORDER)' at lines 1840 and 1858 check `BANNER_SAFETY_PRIORITY` against an order written in the test, not against the table exported at detection.ts:8430.

**Who meets it:** With two pets the banner could lead with the milder card if the engine's order moves.

**Evidence:** `grep -n "supabase/functions" lib/signalCopy.test.ts` -> one line: `84: import { refusedThenVomitedSentence as serverRefusedThenVomitedSentence } from '../supabase/functions/generate-signal/phrasing'`. The test's own comments show the hand copy ageing: line 1841 'incident_red_flag (0) > intake_decline (1) > chronicity (2) > worsening (3)' and 1860 'intake_decline (0) > symptom_chronicity (1) > symptom_worsening (2)', while the client table today (lib/signalCopy.ts:2718-2727) has burden at 2, chronicity 3, worsening 4 and the server table (detection.ts:8430-8437) has six entries with weight_loss at 3. The I5 exception is mirrored by hand too: 2.5 in `bannerRankOf` (lib/signalCopy.ts, below 2741) against 3.5 in `safetyRankOf` (detection.ts:8448); detection.ts:8445 says 'Mirrored in the client banner (lib/signalCopy.ts)'. The relative order agrees today by reading both tables.

**The refuter's proof:** lib/signalCopy.test.ts imports from generate-signal only refusedThenVomitedSentence (line 84); tests at 1840/1858 hard-code the order in comments; BANNER_SAFETY_PRIORITY not exported or referenced elsewhere; SAFETY_TYPE_ORDER at detection.ts:8430.

**The refuter said:** Client banner priority and server safety order are not compared by any test.

**Fix:** One test that imports the engine's order and checks the banner against it. Risk: low.

### HOT5-5 · The engine version is one 1,574 character line nobody enforces

fix this quarter · reproduced · harm none · felt by you, building · small payoff · small effort · measured · lens hot · `SIGNAL_ENGINE_VERSION`

**Where:** `supabase/functions/generate-signal/index.ts:143`, `supabase/functions/generate-signal/index.ts:913`, `supabase/functions/_shared/engineStamps.ts:169`

**Claim:** SIGNAL_ENGINE_VERSION at supabase/functions/generate-signal/index.ts:143 carries its whole change history as a trailing comment on the same single line, and no test or guard references the constant, so the rule in the comment above it (bump with any change that can change what a Signal says) is unenforced.

**Who meets it:** Two engine sessions conflict on one very long line; a session that forgets to bump sees nothing.

**Evidence:** `awk 'NR==143{print length($0)}' index.ts` -> 1574. `grep -rn SIGNAL_ENGINE_VERSION` over .ts/.tsx/.md/.sh/.json -> index.ts:143 and 913 plus four docs/sessions records; no test, no guard. Since the constant arrived (ac381bb5d, 2026-09-28), a loop over `git log ac381bb5d..HEAD` for the ten non-test engine files (detection, pipeline, phrasing, careState, careContext, standDown, summary, medContext, photoComposition, askSince) counted 60 commits: 11 changed the version line, 49 did not. Some of the 49 are comment or dark-flag changes; three unflagged output changes that did not bump are 907a08a6f (CUL-2022), 957d25ff3 (CUL-2605) and 8c5b38876 (CUL-3112). The fingerprint is written to ai_signals and signal_shown_log and read by no app code (`grep -rln engine_fingerprint` -> two migrations, engineStamps.ts and its tests, index.ts). engineStamps.ts:172-173 already names the root fix: 'Deriving it from the deployed bundle's closure fingerprint is CUL-1385'.

**The refuter's proof:** `awk 'NR==143{print length}' generate-signal/index.ts` = 1,574; `grep -rn SIGNAL_ENGINE_VERSION supabase lib` -> index.ts:143 and 913 only.

**The refuter said:** Line length and reference count reproduce.

**Fix:** Keep the history as a list with one entry per line and derive the number from its length. Risk: low.

### HOT11-5 · The link from the add sheet to the call screen is untested

fix this quarter · reproduced · harm none · felt by you, building · small payoff · small effort · measured · lens hot · `/vet-visits/after route params`

**Where:** `app/vet-visits/index.tsx:340`, `app/vet-visits/after.tsx:232`, `app/vet-visits/after.tsx:1317`, `lib/visitPageDoors.ts:1`

**Claim:** The add sheet's push to `/vet-visits/after?visit=…&fresh=1&also=…` (app/vet-visits/index.tsx:340-341) is assembled as a string, read back by hand in after.tsx (lines 232, 252 and 1317), and no test asserts the string index.tsx pushes.

**Who meets it:** If the link lost a flag, an owner who just saved a call would get a plan with none of her pet's courses, with tests green.

**Evidence:** `grep -rn "fresh=1\|fresh: '1'\|&also=\|'/vet-visits/after'" --include=*.test.ts --include=*.test.tsx app components lib guards | grep -v after.reopen.test` -> one hit, guards/visitDoors.test.ts:233, a regex self-check. `grep -n "after" app/vet-visits/index.test.tsx` shows no assertion on the push (index.test.tsx:935 asserts the save's arguments only). The reader's suite types its own params (after.reopen.test.tsx:482, 743). after.tsx:252-257 makes `fresh` decide `scopedReopen`, which decides whether the plan offers every running course or only this record's (369-373); line 1317 splits `also` on commas. The other two senders ([id].tsx:309, 872) send `&at=plan`, and [id].links.test.tsx:253 does pin that one. guards/visitDoors.test.ts pins who may send to the route, not what they send. The slice's other cross-folder contract, the widget's `nyx:///profile?pet=…&src=widget`, is pinned on both sides (see held).

**The refuter's proof:** app/vet-visits/index.tsx:340-341 builds `/vet-visits/after?visit=${...}&fresh=1${also}` as a template string; after.tsx reads the params at 232, 252 (`fresh === '1'`), 1317 (`also.split(',')`). `grep -rn "fresh=1\|&also="` across app/lib/components/guards -> only index.tsx and an after.tsx comment. index.test.tsx asserts router.push only for edit-appointment (384). guards/visitDoors.test.ts checks only that index.tsx targets /vet-visits/after.

**The refuter said:** The sender's param string is asserted by no test; the reader is tested with hand-set params.

**Fix:** One helper to build and read the link, plus one test. Risk: low.

### HOT5-7 · Phone and server each spell the Signal request's fields

fix this quarter · reproduced · harm none · felt by you, building · small payoff · small effort · read from code · lens hot · `regenerateSignal`

**Where:** `supabase/functions/generate-signal/index.ts:616`, `lib/signal.ts:1093`, `lib/signalUnsent.test.ts:41`, `supabase/functions/generate-signal/capRoute.test.ts:79`, `supabase/functions/generate-signal/unsentRows.test.ts:107`

**Claim:** The generate-signal request body's keys (petId, unsentRows, refusedRows, reason) are written independently at lib/signal.ts:1093 and supabase/functions/generate-signal/index.ts:616-620 with no shared type or constant and no test that reads both sides, and the server reads a missing key as the older-build default (not incomplete, and 'refresh').

**Who meets it:** A renamed field on the phone passes both test suites and new warnings stop being built over the daily cap.

**Evidence:** This is the hidden contract behind the pack's `lib/signal.ts` and `generate-signal/index.ts` pair (18 PRs together, no import either way: `grep -n "lib/signal" index.ts` -> one comment at line 492). Phone: lib/signal.ts:1093 `body: { petId, unsentRows, refusedRows, reason }`, pinned by a literal at lib/signalUnsent.test.ts:41. Server: index.ts:616 casts `req.json()` to an inline type and reads `body.unsentRows`, `body.refusedRows`, `parseRegenReason(body.reason)`, pinned by source regex at capRoute.test.ts:79 and unsentRows.test.ts:107. Each side's pin holds its own spelling; neither imports the other. Defaults on a missing key: withUnsentRows adds nothing unless the value is exactly `true` (index.ts:171-177); parseRegenReason returns 'refresh' for anything but 'log' (495-497), and a refresh over the cap is turned away (565). The same holds for the reply (`cap_reached`, read at lib/signal.ts:1100) and for the two reason unions (`RegenReason` index.ts:494, `SignalRegenReason` lib/signal.ts:961). The two sides agree today. The function already imports 16 lib/ modules, so a shared module is an established route.

**The refuter's proof:** lib/signal.ts:1093 `body: { petId, unsentRows, refusedRows, reason }`; index.ts:616-620 reads them; client pinned by lib/signalUnsent.test.ts:41, server by capRoute.test.ts:79 and unsentRows.test.ts:107 (source scans); no test reads both sides.

**The refuter said:** Request body contract is pinned separately on each side.

**Fix:** One small shared module for the request shape, used by both sides. Risk: low.

### HOT1-05 · Table names in the report are matched by spelling

tidiness · reproduced · harm none · felt by nobody · small payoff · small effort · measured · lens hot · `incompletePulls`

**Where:** `supabase/functions/generate-report/report.ts:3694`, `supabase/functions/generate-report/index.ts:1856`, `supabase/functions/generate-report/render.ts:2048`, `supabase/functions/generate-report/render.ts:3741`, `supabase/functions/generate-report/render.ts:5355`

**Claim:** ReportSnapshot.incompletePulls is typed string[] (report.ts:3694), and render.ts decides its 'at least' and short-record wording through 15 string-literal .includes('<table name>') checks, so the names index.ts writes at lines 1857-1868 are tied to them by spelling alone.

**Who meets it:** Nobody could say.

**Evidence:** `grep -o "includes('<name>')" render.ts report.ts ... | sort | uniq -c` -> render.ts: events 8, weight_checks 2, medications 2, medication_administrations 1, vet_contacts 1, vet_documents 1 (15); report.ts: medication_administrations 2, weight_checks 1. report.ts:872 `incompletePulls?: string[]`, :3694 `incompletePulls: string[]`; index.ts:1856-1870 builds the list `as [string, boolean][]`. The named predicate shortEventsPull exists at render.ts:3741 with 9 callers, and the same expression is also written inline seven times (3146, 4161, 5315, 5355, 5419, 5446, 5524). Today the two sides agree: the 14 names index.ts can emit (1857-1868, 995-996) are exactly the 14 keys of TRUNCATION_NOUNS (render.ts:2048-2068).

**The refuter's proof:** report.ts:3694 `incompletePulls: string[]`; index.ts:1857-1868 twelve names as `[string, boolean][]` plus 'vet_contacts','vet_documents' pushed at 995-996; `grep -n "incompletePulls.includes('" render.ts` -> 15 calls on 14 lines (3146, 3742, 4161, 5315, 5355, 5419, 5446, 5524, 5656, 6503x2, 6822, 9344-9346); grep for a shared PullName type/const -> empty.

**The refuter said:** Pull names are bare strings on both sides with no shared type.

**Fix:** Declare the 14 names as one type so a rename fails the type check. Risk: low.

### HOT6-7 · The phone matches two database error sentences by wording

tidiness · reproduced · harm none · felt by nobody · small payoff · small effort · measured · lens hot · `BOOKING_REFUSED_DELETED / BOOKING_REFUSED_LOGGED`

**Where:** `lib/sync.ts:2854-2855`, `lib/sync.ts:2888-2891`, `supabase/migrations/125_vet_appointments_stale_write_guards.sql:151`, `supabase/migrations/125_vet_appointments_stale_write_guards.sql:188`, `lib/vetAppointmentRestore.test.ts:61`, `lib/syncVisitDelete.test.ts:62`

**Claim:** settleRefusedBookings finds refused bookings by `sync_error LIKE` on two sentences that are a hand copy of the RAISE EXCEPTION text in migration 125, the tests type a third copy, and no test reads the migration file.

**Who meets it:** Nobody could say.

**Evidence:** lib/sync.ts:2854-2855: 'vet_appointments: a deleted booking is not restored' and 'vet_appointments: a logged booking keeps its visit'. Migration 125 lines 151 and 188 raise the same two sentences; they are equal today. `grep -rln '125_vet_appointments' --include=*.test.ts .` -> no file. The tests hand-type the sentences (lib/vetAppointmentRestore.test.ts:61, 68; lib/syncVisitDelete.test.ts:62, 69), so a later migration that rewords either message leaves every test green and the phone's settle step matching nothing: the refused booking then spends its attempts instead of adopting the server's row. This is the same shape as the pack's app-to-function pairs, across app and database. A second unpinned pair in this file: the refloor call sends `{event_id, mode:'refloor', device_claim}` (6169-6173) and reads `results[].event_id` (6199-6202) against supabase/functions/_shared/incident-analysis.ts:2222 `{ success: true, refloored: results.length, results }`, with no shared type. On the question asked for this run: lib/sync.ts is not one side of the signalCopy / signal / generate-signal pair; its only link is the lazy require of ./signal at 2979 and 5911.

**The refuter's proof:** sync.ts:2854-2855 constants, LIKE at 2888-2891; migration 125 lines 151 and 188 RAISE EXCEPTION text; tests re-type the sentence (vetAppointmentRestore.test.ts:68, syncVisitDelete.test.ts:69, 338); `grep -rn "BOOKING_REFUSED_\|125_" --include=*.test.ts` -> none read the migration.

**The refuter said:** Client matches on trigger message text with no test reading the migration.

**Fix:** One test that reads the newest migration and checks both sentences are still raised. Risk: low.

### HOT7-7 · The visit-link repair matches a database sentence by wording

tidiness · reproduced · harm none · felt by nobody · small payoff · small effort · measured · lens hot · `repairRefusedVisitLinks`

**Where:** `lib/vetVisits.ts:2457`, `lib/vetVisitWrites.test.ts:621`, `supabase/migrations/109_vet_visit_guards_caller_arm.sql:151`, `supabase/migrations/067_vet_visit_link_parent_guard.sql:234`

**Claim:** The predicate `sync_error LIKE '%vet_visit_id%must reference a vet visit for the same pet%'` at lib/vetVisits.ts:2457 depends on the text of RAISE EXCEPTION messages in supabase/migrations, and no file under guards/ contains that sentence.

**Who meets it:** Nobody could say.

**Evidence:** `grep -rn "must reference a vet visit for the same pet" supabase/migrations lib guards scripts` -> raised at 044_vet_documents.sql:371, 045_vet_documents_write_guards.sql:183, 066_vet_appointments.sql:342, 067_vet_visit_link_parent_guard.sql:234, 109_vet_visit_guards_caller_arm.sql:151 and :218; matched at lib/vetVisits.ts:2457; typed by hand in lib/vetVisitWrites.test.ts:621 (`'23514: vet_visit_id 4f3a… must reference a vet visit for the same pet (9b21…)'`) and built by hand in lib/syncVisitHold.test.ts:71. `grep -rln "must reference a vet visit for the same pet" guards | wc -l` -> 0. The function's docstring (2427-2441) explains why it must match the sentence and not the bare SQLSTATE (matching 23514 alone would clear a valid link), so the wording is load-bearing in both directions: a later migration that rewords the trigger makes the repair a silent no-op, and the test still passes because it feeds its own copy of the old sentence. This is a second hidden contract in the slice, lib <-> migration rather than app <-> function.

**The refuter's proof:** lib/vetVisits.ts:2457 LIKE predicate; sentence raised at 044:371, 045:183, 066:342, 067:234, 109:151, 109:218; `grep -rn` of the sentence under guards/ -> none (tests re-type it at lib/vetVisitWrites.test.ts:621, lib/syncVisitHold.test.ts:71).

**The refuter said:** Client matches a trigger message that six migration sites must keep word for word, with no guard.

**Fix:** One test reading the newest migration against the phone's sentence. Risk: low.

### HOT3-8 · The report's reply to the phone is untyped on both sides

tidiness · reproduced · harm none · felt by nobody · small payoff · small effort · measured · lens hot · `generateReportForPet / generateVetReport`

**Where:** `supabase/functions/generate-report/index.ts:1331`, `supabase/functions/generate-report/index.ts:1268`, `lib/pdf.ts:345`

**Claim:** generateReportForPet returns its body as `Record<string, unknown>` (index.ts:1268) with fifteen snake_case keys written inline (1334-1364), and lib/pdf.ts:340-363 reads twelve of them through `typeof` checks that fall back to a default when a key is missing, with no shared type or test naming the keys for both sides.

**Who meets it:** Nobody could say.

**Evidence:** `grep -rln "trial_allowed_list_missing\|photo_embedded\|report_v1_fallback\|phone_html"` over the repo lists only index.ts, index.test.ts, lib/pdf.ts, lib/pdf.test.ts, lib/reportPreviewV2.ts and app/report.preview.test.tsx: each side tests its own spelling. No drift today: `grep -o 'data\.[a-z_]*' lib/pdf.ts` gives html, report_version, phone_html, pet_name, start_date, end_date, scope_basis, photo_count, photo_embedded, photos, report_id, trial_allowed_list_missing, all present at index.ts:1334-1364. A renamed key would be silent by design: lib/pdf.ts:361 `trialAllowedListMissing: data.trial_allowed_list_missing === true`, 358 `photoCount: ... : 0`. `report_flags_read`, `report_v1_fallback` and `photo_omitted` have no reader under lib, app, components or hooks. Co-change count (comm over git log): index.ts and lib/pdf.ts, 9 commits.

**The refuter's proof:** index.ts:1268 returns `Record<string, unknown>` with 15 keys; lib/pdf.ts 340-363 reads 12 via typeof with defaults; grep for a shared response type -> none.

**The refuter said:** The response contract between the function and the client is untyped on both sides.

**Fix:** Declare the reply shape once and use it on both sides. Risk: low.

### HOT10-10-6 · The phone rebuilds the engine's time windows from a comment

tidiness · reproduced · harm none · felt by nobody · small payoff · small effort · measured · lens hot · `scriptMaskingOf`

**Where:** `lib/signalScreen.ts:1062`, `lib/signalScreen.ts:1079`, `supabase/functions/generate-signal/detection.ts:5589`, `lib/signalScreen.masking.test.ts:183`

**Claim:** scriptMaskingOf (lib/signalScreen.ts:1062-1090) derives where the engine's chronicity and worsening windows sit from payload fields halfDays and windowDays, and neither lib/signalScreen.masking.test.ts nor lib/signalScreen.test.ts reads any file under supabase/functions/generate-signal.

**Who meets it:** Nobody could say.

**Evidence:** Yes, this slice holds one side of the pair and a hidden contract exists. `grep -n "detection\|generate-signal\|readFileSync" lib/signalScreen.masking.test.ts lib/signalScreen.test.ts` returns nothing; the masking tests at 183-229 use hand fixtures (halfDays 28, windowDays 7). The only link is the comment at 1079-1080: '`windowDays` is EACH window's length (detection.ts: current [now - 7d, now), prior [now - 14d, now - 7d)), not the pair's: the adversarial pass caught half-width windows', so it has drifted once already. It is correct today: detection.ts:5589-5594 sets halfDays = floor(windowDays/2) with the prior half anchored on the whole lookback, the worsening trigger is at 5660-5662, and the phone's placement is one day wider on each side, which errs toward masking. By contrast the neighbouring mirror IS pinned: `sed -n 478,484p lib/signalWindows.test.ts` shows a regex over generate-signal/index.ts holding CORRELATION_LOOKBACK_DAYS to `const LOOKBACK_DAYS`, and guards/loggedDayParity.test.ts pins the symptom types. Context from outside the slice: the engine's Finding union (detection.ts:2097-2111) and the app's SignalFinding (lib/signal.ts:685-698, 'Mirrored, not imported' at 25-30) are declared twice with no whole-union assignability test; only per-type ones exist (lib/getReadyIntake.test.ts:19). Pack: lib/signal.ts and detection.ts change together in 22 PRs, lib/signalCopy.ts and detection.ts in 26.

**The refuter's proof:** lib/signalScreen.ts:1062-1090 scriptMaskingOf builds windows from f.compare.halfDays and f.windowDays, with a comment citing detection.ts; `grep -n "generate-signal\|readFileSync\|detection" lib/signalScreen.masking.test.ts lib/signalScreen.test.ts` -> no hits.

**The refuter said:** The client rebuilds the engine's window geometry and neither test reads the engine.

**Fix:** Two small tests that build fixtures from the engine itself. Risk: low.

### HOT2-6 · The report reads the saved Signal by field names nothing checks

tidiness · reproduced · harm none · felt by nobody · small payoff · small effort · read from code · lens hot · `burdenTierFromCard`

**Where:** `supabase/functions/generate-report/report.ts:941-965`, `supabase/functions/generate-report/report.ts:954`, `supabase/functions/generate-report/report.test.ts:6077-6079`, `supabase/functions/generate-signal/detection.ts:2114-2117`

**Claim:** `burdenTierFromCard` reads `type`, `symptomType`, `tier` and `carriedFrom` from `ai_signals.findings` through a locally written cast at line 954, and its test fixture `burdenCard` (report.test.ts:6077) is a hand-built object returned as `unknown`, so renaming any of those fields in generate-signal fails neither the type check nor a test.

**Who meets it:** Nobody could say.

**Evidence:** report.ts:954 `const c = card as { type?: unknown; symptomType?: unknown; tier?: unknown; carriedFrom?: unknown }`; report.test.ts:6077-6078 `function burdenCard(tier: string, extra: Record<string, unknown> = {}): unknown { return { rank: 0, finding: { type: 'symptom_burden', ... tier, ...extra } } }`. The writer is generate-signal/index.ts:1015 and 1053 (`findings: cachedEntries`); the engine's own shape is `RankedFinding { finding: Finding; rank: number }` at detection.ts:2114, which report.ts never names (`grep -n "RankedFinding" report.ts` printed nothing). `grep -n "runSignalPipeline\|generate-signal/pipeline\|generate-signal/index" generate-report/*.test.ts` printed nothing: no report test feeds a row the Signal actually produced. On a mismatch the function's own comment (938-939) says the card is ignored and the computed tier stands, so the failure would be silent and in the softer direction: the report could state 'soon' while the owner's card said 'today'. It works today; this is the hidden contract on the report's side of the generate-signal pair.

**The refuter's proof:** report.ts:954 local cast `{ type?, symptomType?, tier?, carriedFrom? }`; report.test.ts:6077 `burdenCard(...): unknown` hand-built; `grep -rln ownerSignal --include=*.test.ts supabase lib` -> report.test.ts only.

**The refuter said:** The owner-Signal card shape is re-declared locally and tested only against a hand-built fixture.

**Fix:** Type the cast and the test fixture with the engine's own type. Risk: low.

### HOT5-6 · A new safety card could vanish on a partial read with no warning

tidiness · reproduced · harm none · felt by nobody · small payoff · small effort · read from code · lens hot · `CARRYABLE`

**Where:** `supabase/functions/generate-signal/pipeline.ts:1302`, `supabase/functions/generate-signal/pipeline.ts:1297`, `supabase/functions/generate-signal/detection.ts:8429`

**Claim:** CARRYABLE at supabase/functions/generate-signal/pipeline.ts:1302 is a Set of six string literals with no type tying it to detection.ts's SafetyFindingType (which SAFETY_TYPE_ORDER at detection.ts:8430 is typed over), so a seventh safety finding type would compile and be left out of the incomplete-read carry.

**Who meets it:** Nobody could say.

**Evidence:** pipeline.ts:1302: `const CARRYABLE = new Set(['symptom_chronicity', 'symptom_worsening', 'symptom_burden', 'intake_decline', 'incident_red_flag', 'weight_loss'])`; its doc comment at 1297 still says 'the five safety lanes'. detection.ts:8427-8430: 'Typed over every safety-class finding (MFU-8, PR-19): a new safety finding type that is not placed here fails the type check' over `Record<SafetyFindingType, number>`. `grep -rn SafetyFindingType` -> detection.ts and summary.test.ts only; pipeline.ts does not import it. Today the two agree: the six interfaces with `priorityClass: 'safety'` in detection.ts (lines 1221, 1352, 1396, 1429, 1500, 2029) are the six names in the Set, so nothing is dropped now.

**The refuter's proof:** pipeline.ts:1302 `const CARRYABLE = new Set([...six literals])` untyped; used only at 1327; no test references it.

**The refuter said:** As stated.

**Fix:** Type the list on the safety card type so a new one must be placed. Risk: low.

## Tests that would not catch a break (10)

Class `test-gap`

### TST1-1 · No test covers pulling more than 1,000 rows to a new phone

fix now · reproduced · harm none · felt by an owner · medium payoff · small effort · measured · lens test · `fetchAllRows`

**Where:** `lib/sync.ts:960-987`, `lib/sync.ts:4164-4221`, `lib/mealComponents.test.ts:61`, `lib/hydrateColdStartMarker.test.ts:20`, `lib/syncSignOutFence.test.ts:71`

**Claim:** Replacing `if (page.length < HYDRATE_PAGE) break;` at lib/sync.ts:984 with a bare `break;` (so fetchAllRows returns only the first 1,000 rows of any table) leaves all 251 test files that Jest relates to lib/sync.ts passing.

**Who meets it:** If this ever broke, a new phone would be missing months of meals and nothing would say so; today's code is correct.

**Evidence:** Mutation run in a scratch copy of HEAD (git archive to /tmp/claude-0/s/045139126834/scratchpad/audit/test/mut2, repo untouched): `npx jest --ci --maxWorkers=3 --runTestsByPath $(jest --listTests --findRelatedTests lib/sync.ts)` under the mutant gave `Test Suites: 251 passed, 251 total / Tests: 5997 passed` (result file /tmp/claude-0/s/045139126834/scratchpad/audit/test/mut-sync.json). Why it survives, by grep: `grep -n "'range'" lib/*.test.ts` shows 21 hydration mocks of the shape `for (const m of ['select','order','range',...]) q[m] = () => q`, so `.range()` ignores its arguments, and `grep -rnE "length: ?1_?00[01]|HYDRATE_PAGE" --include=*.test.ts lib store hooks guards` finds no test that feeds a full page. The test named 'never deletes a live row the paged id pull skipped' (lib/mealComponents.test.ts:362) swaps the server view; it does not page. Consequence read from the code: the pull is ordered by id while the watermark advances to the max updated_at seen (lib/sync.ts:4219-4221), so rows cut by a truncated first pull are not asked for again. Today's code is correct; nothing would tell us if it stopped being so.

**The refuter's proof:** Scratch clone at /tmp/claude-0/s/045139126834/scratchpad/audit/refute/tst1/repo (git clone of 1d0eea704, node_modules symlinked; real repo untouched, `git status --short | wc -l` = 0).
$ sed -i '984s/if (page.length < HYDRATE_PAGE) break;/break;/' lib/sync.ts ; git diff
-    if (page.length < HYDRATE_PAGE) break;
+    break;
$ npx jest --listTests --findRelatedTests lib/sync.ts | wc -l  -> 251
$ npx jest --ci --silent --json --outputFile=../mut1-full.json   (the WHOLE suite, not only the related files) -> exit=0
{ suites: 972, failedSuites: 0, passedSuites: 972, tests: 24330, failed: 0, passed: 24324, pending: 6, success: true }
related 251 passed 251 missing 0
$ npx tsc --noEmit (mutated clone) -> no output, exit 0
$ grep -rn 'HYDRATE_PAGE|fetchAllRows' outside lib/sync.ts -> only comments and fixture strings in lib/hydrateDietTrialFoods.test.ts, guards/readState.test.ts, guards/visitReaders.test.ts; none drives a second page.
Result file: /tmp/claude-0/s/045139126834/scratchpad/audit/refute/tst1/mut1-full.json

**The refuter said:** I could not break it. With the pager cut to one page, all 251 related suites pass, and so does the entire Jest suite (972 suites, 0 failed) and the type check. No test or guard anywhere feeds the pager a full 1,000-row page. Harm is none because the shipped line is correct today; the gap is only that nothing would catch its removal.

**Fix:** One test that feeds 1,001 rows and expects 1,001. Risk: low.

### TSTF4-1 · No test would notice Ask showing an answer its safety gate rejected

fix now · reproduced · harm none · felt by you, building · medium payoff · small effort · measured · lens test · `finalizeAnswer`

**Where:** `supabase/functions/ask/index.ts:498`, `supabase/functions/ask/index.ts:450`, `supabase/functions/ask/index.ts:459`, `supabase/functions/ask/index.ts:486`, `supabase/functions/ask/index.ts:1184`, `supabase/functions/ask/visits.test.ts:141`

**Claim:** Replacing `if (!verdict.ok && visitResults.length === 0) {` at supabase/functions/ask/index.ts:498 with `if (false) {`, so a model answer that failed validateAnswer is returned to the owner, leaves all 249 tests under supabase/functions/ask/ passing.

**Who meets it:** A refactor of Ask's answer step merges on a green run, and nothing says the never-reassure gate is no longer applied to what the model wrote.

**Evidence:** Scratch copy of the repo, one mutant at a time, command per mutant: `deno test --no-check --lock=deno.lock --cached-only --allow-read=supabase/functions supabase/functions/ask/` (baseline `ok | 249 passed | 0 failed`). 34 Ask mutants run: 21 killed, 13 survived. Every rule inside validateAnswer (answer.ts) was killed. The 13 survivors, 12 of them in index.ts wiring: I01 failed verdict returns model text (index.ts:498); I02 photo scrub off (481); I03 ungrounded answer allowed with general mode off (459); I04 follow-up chips not passed through sanitizeFollowups (450); I05 only the headline validated; I06 mode always 'general', so numeral and causal checks skipped (463); I07 provenance zero unscreened (513); I09 model handed the unredacted read_photo result (414); I10 decline clarifier bypassing buildDeflection; I11 withSafetyLead removed in the handler (1184); I12 iteration-exhaustion fallback returning model content (427); I13 fetch throw not turned into llm_unavailable; plus A16, the 600-character cap (answer.ts:1091). Why: finalizeAnswer is not exported, and the only tests that drive runAskLoop (visits.test.ts) script a visit read or a decline, where line 498's branch is off by design. Search `grep -rnE "verdict\.ok|finalizeAnswer|sanitizeFollowups|withSafetyLead" guards lib scripts` found only a comment in lib/careClaimScreens.ts:3. Feasibility: a 35-line scratch test using the same fetch stub (engine_findings then provide_answer "She's fine, nothing to worry about.") passes on today's code (`ok | 4 passed | 0 failed`) and kills I01, I03, I04 and I05 (`I01 killed 2 2`, `I03 killed 3 1`, `I04 killed 3 1`, `I05 killed 3 1`). Today's code is correct; the gap is that nothing would notice it stop being so.

**The refuter's proof:** Scratch copy, `deno test --lock=deno.lock --cached-only --allow-read=supabase/functions supabase/functions/ask/`:
baseline: ok | 249 passed | 0 failed
with index.ts:498 -> `if (false) {`: error: Type checking failed. TS2339 Property 'reason' does not exist on type 'ValidateResult' at index.ts:501 (the console.warn inside the dead branch); with --no-check: ok | 249 passed | 0 failed
with index.ts:498 -> `if (!verdict.ok && visitResults.length < 0) {` (same behaviour, type-checks): ok | 249 passed | 0 failed

**The refuter said:** The finding holds: no test fails when a rejected model answer is passed through. One correction to the claim as worded: the literal `if (false) {` does not leave the documented command green, it stops at type-checking for an incidental reason, so CI would go red on that exact edit. A behaviour-identical edit that type-checks passes all 249. The gate is applied in today's code, so no harm now.

**Fix:** One test file that drives the answer step with a reassuring answer, a stray number and a failed call, and expects the fixed fallback each time. No production change. Risk: low.

### TSTF4-3 · No test covers the vet report's AI lead when its checker call fails

fix now · reproduced · harm none · felt by you, building · medium payoff · small effort · measured · lens test · `runAiLead`

**Where:** `supabase/functions/generate-report/aiLead/leadPipeline.ts:356`, `supabase/functions/generate-report/aiLead/leadPipeline.test.ts:322`

**Claim:** Replacing ``if (!r.ok) return fail(`checker_${r.reason}`)`` at supabase/functions/generate-report/aiLead/leadPipeline.ts:356 with `if (!r.ok) break`, so a lead prints when the checker call times out or errors, leaves all 251 tests in generate-report/aiLead/ and generate-report/savedCopy.test.ts passing.

**Who meets it:** A change to the lead's checking loop merges on a green run, and a vet report could then carry an AI sentence the second model never checked.

**Evidence:** `python3 mut.py lead1.json` in the scratch copy; per mutant `deno test --no-check --import-map=_shim/map.json --lock=deno.lock --cached-only --allow-read=supabase/functions,docs,scripts supabase/functions/generate-report/aiLead/ supabase/functions/generate-report/savedCopy.test.ts` (baseline 251 passed). 48 mutants: 44 killed, 4 survived. Output line: `L06-checker-fail-prints SURVIVED 251 0`. The test named 'a model failure, or a checker answer that does not parse, fails closed' (leadPipeline.test.ts:322-327) scripts a failed WRITER call and an unparseable checker reply; `grep -n "checker_" leadPipeline.test.ts` finds only `checker_unparseable` (line 326), so no fixture makes the checker call itself return `{ ok: false }`. The other three survivors are covered by a sibling rule and change no outcome: V15 (verify.ts:507 quotes, also raised by verifyCore.ts:669-677), V25 (a negating word counted as known, still refused by the negation rule), L14 (leadPipeline.ts:372, the next checkerDecision re-runs verifyLead through checkerCodeIssues). The four rules the question names were all killed: live-flag (V01 9 failed, V02 12 failed), absence (V03 9), vocabulary (V04 6), negation (V05 3).

**The refuter's proof:** Scratch copy, `deno test --lock=deno.lock --cached-only --allow-read=supabase/functions supabase/functions/generate-report/aiLead/ supabase/functions/generate-report/savedCopy.test.ts`:
baseline: ok | 251 passed | 0 failed (22s)
with leadPipeline.ts:356 -> `if (!r.ok) break`: ok | 251 passed | 0 failed (21s)
`grep -rn "checker_" --include=*.ts .` -> the only test assertion is leadPipeline.test.ts:326, for 'checker_unparseable'; nothing asserts a failed checker call.

**The refuter said:** With the mutation a lead prints when the checker call fails, and every test stays green. The 'fails closed' test at leadPipeline.test.ts:322 covers a writer failure and an unparseable checker answer, not a checker call that returns ok: false. Today's code does fail closed, so no harm now.

**Fix:** Add two cases to the existing test: a checker call that times out and one that refuses, each expecting no lead. Risk: low.

### TSTF4-5 · Three visit summary safety checks are tested only alongside a neighbour

fix now · reproduced · harm none · felt by you, building · medium payoff · small effort · measured · lens test · `concernScreened`

**Where:** `supabase/functions/summarize-visit/validate.ts:1161`, `supabase/functions/summarize-visit/concern.test.ts:194`, `supabase/functions/summarize-visit/validate.ts:1015`, `supabase/functions/summarize-visit/validate.ts:1058`

**Claim:** The only fixture for the line-break arm of concernScreened (supabase/functions/summarize-visit/concern.test.ts:194-198) also contains 'labs', 'normal' and 'nothing to worry about', so removing `widenedAcrossLine` from the return at validate.ts:1161-1163 leaves all 316 tests in summarize-visit/ and ask/visits.test.ts passing.

**Who meets it:** An edit to the visit validator merges on a green run, and a list of the vet's results could then be shown back as the owner's own worry.

**Evidence:** `python3 mut.py visit1.json`, per mutant `deno test --no-check --import-map=_shim/map.json --lock=deno.lock --cached-only --allow-read=supabase/functions,docs,scripts supabase/functions/summarize-visit/ supabase/functions/ask/visits.test.ts` (baseline 316 passed; the import map points deno.land/std assert at a scratch shim because that module is not in this machine's Deno cache, see TSTF4-8). 26 mutants: 21 killed, 5 survived. `S01-concern-widenedAcrossLine-off SURVIVED 316 0`, `S12-hearsay-question-off SURVIVED 316 0`, `S20-file-call-needs-no-shape SURVIVED 316 0` (also S08 quote trimmed and S24 2000-character cap, both benign). A scratch probe shows what each would let through. S01, notes 'Reasons for going:\n- creatinine 3.1 on the bloods\n- start renal diet today': real `{"lines":[],"dropped":{"concern_attributed":1}}`, mutant keeps the whole list as a concern. S12, an owner question labelled found ('Could it be her kidneys again?'): real `{"dropped":{"hearsay":1}}`, mutant stores it as a finding (validate.ts:1015; the heading half of that rule is killed, S13). S20, a paperwork line labelled call with no call shape ('Thank you for choosing our hospital today.'): real stores kind 'file', mutant stores kind 'call' (validate.ts:1058), which is the line that closes the 'When to call' gap. The other four concernScreened arms and the exact-substring check are pinned: S02, S03, S04, S05, S06 killed; S07 case-insensitive match killed; S09 unfound quote kept killed; S10 killed.

**The refuter's proof:** Scratch copy, `deno test --lock=deno.lock --cached-only --allow-read=supabase/functions supabase/functions/summarize-visit/ supabase/functions/ask/visits.test.ts`:
baseline: ok | 316 passed | 0 failed (27s)
with validate.ts:1162 -> `return CONCERN_ATTRIBUTED.test(span) || FILE_REASSURANCE.test(span) ||` (widenedAcrossLine dropped): ok | 316 passed | 0 failed (27s)
concern.test.ts:195: notes = 'Reasons for going:\n- not eating since Sunday\n- labs came back normal, nothing to worry about'; `grep -rn widenedAcrossLine supabase/functions` -> only validate.ts:1161-1162.

**The refuter said:** The only fixture for the line-break arm also contains 'labs' and 'nothing', which CONCERN_SETTLED catches, so the arm can be deleted with all 316 tests green. I ran only this arm; the title's other two arms I did not mutate.

**Fix:** Three small fixtures, each tripping only the rule it is meant to prove. No production change. Risk: low.

### HOT5-4 · Dropping a column from a Signal read would fail no test

fix now · reproduced · harm none · felt by you, building · medium payoff · small effort · read from code · lens hot · `IncidentAnalysisRow`

**Where:** `supabase/functions/generate-signal/index.ts:817`, `supabase/functions/generate-signal/index.ts:771`, `supabase/functions/generate-signal/index.ts:735`, `supabase/functions/generate-signal/pipeline.ts:476`, `supabase/functions/generate-signal/pipeline.ts:185`, `supabase/functions/generate-signal/mixedBowl.test.ts:162`

**Claim:** Eight of the nine reads in the handler's Promise.all (index.ts:703-826) write their column list as an inline string while the row type each result is cast to lives in pipeline.ts, where the columns added since September (recommendation, tier, engine_flags, updated_at, call_said_at, status, visit_origin, indication, target_protein) are declared optional, and no test asserts those names are in the select strings.

**Who meets it:** A session trims a query string and a 'call your vet' photo read stops reaching Home with nothing red.

**Evidence:** index.ts:817 select string ends '... recommendation, tier, engine_flags, updated_at, call_said_at, events!inner(occurred_at)' and is typed by `fetchAll<IncidentAnalysisRow>` (a cast). pipeline.ts:488-495 declares `recommendation?`, `tier?`, `engine_flags?`, `updated_at?`, `call_said_at?` with the note 'Optional: a row read without them resolves to no call, which is today's lane exactly'; pipeline.ts:264-269 `status?`, `medication_items?`, `visit_origin?`; 606-607 `indication?`, `target_protein?`. The one read done the other way is meals: `MEAL_EVENTS_SELECT` is defined beside its row type at pipeline.ts:185 and asserted at mixedBowl.test.ts:162-163. `grep -rn "recommendation, tier|tier, engine_flags|visit_origin|indication, target_protein|bile_present, recommendation" --include=*.test.ts` over generate-signal, _shared and guards -> only fixture rows and flag-key tests, no assertion on an index.ts select string. Today every optional column is present in its select (checked by reading 735, 771, 817). The no-test claim rests on searches, not a mutation run.

**The refuter's proof:** Eight inline select strings in generate-signal/index.ts (meals uses MEAL_EVENTS_SELECT, pinned by mixedBowl.test.ts:162); optional columns read in pipeline.ts (recommendation, tier, engine_flags, updated_at, call_said_at @476+; status, visit_origin @252+; indication, target_protein @606-607); grep of tests for those names in selects -> only index.test.ts:220 (prior ai_signals read).

**The refuter said:** A column dropped from a select would read as undefined with no test failing.

**Fix:** Move each column list beside its row type and test that every needed column is in it. Risk: low.

### HOT6-2 · Only one of nineteen pull routines is checked for missing columns

fix this quarter · reproduced · harm none · felt by an owner · medium payoff · medium effort · measured · lens hot · `hydrate* column lists`

**Where:** `lib/dietTrialMirror.test.ts:735-738`, `lib/sync.ts:5253`, `lib/sync.ts:4161`, `lib/sync.ts:4521`, `lib/sqlShape.test.ts:1-75`

**Claim:** The only test that derives a hydrator's select, insert and on-conflict column lists from the local table definition is scoped to hydrateDietTrials, so a column added to any other synced table can be left out of its hydrator's pull or its conflict update with every test still green.

**Who meets it:** A new column is pushed but left out of the pull, and the owner's second phone never shows it while the build stays green.

**Evidence:** `grep -rnE 'column lists cover|pulls every server column|writes every server column' lib guards` -> only lib/dietTrialMirror.test.ts:738, 772, 786. Its header (735-737): "It is scoped to `diet_trials` deliberately — the other hydrators have the same hole and closing them is not this PR's". lib/sqlShape.test.ts header: it counts columns against placeholders and "does NOT check that a column exists in the schema". No drift exists today: my scratch scripts /tmp/claude-0/s/045139126834/scratchpad/audit/hot/cols.py (select vs insert vs conflict lists across 19 hydrators) and ddl.py (in-memory SQLite built from BASE_SCHEMA_SQL, MEDICATION_SCHEMA_SQL, DIET_TRIAL_SCHEMA_SQL, NOTIFICATION_SCHEMA_SQL plus COLUMN_UPGRADES) found the only un-pulled local columns are local-only ones (synced, sync_attempts, sync_error, local_uri, channel_dirty, deleted_dirty, fields_dirty, recheck_dirty, moved_from_id, released_from_visit_id, how_given_refill, paired_event_refill, made_here). Harm is 'none' because nothing is wrong today; this is the guard that keeps it so. `git log --since='90 days ago' --format='COMMIT %h' -L3994,5737:lib/sync.ts | grep -c '^COMMIT'` -> 29 commits touched the hydration region in 90 days.

**The refuter's proof:** grep of lib/sync.ts: 19 hydrators plus hydrateFromCloud; lib/dietTrialMirror.test.ts:719-737 says it covers diet_trials only and 'the other hydrators have the same hole'; no other test pairs table_info with a hydrator column list.

**The refuter said:** The column-parity test covers one of nineteen hydrators, by its own account.

**Fix:** Make the existing test table-driven over every pull routine. Risk: low.

### TST1-4 · No check controls the time of day tests run at

fix this quarter · reproduced · harm none · felt by you, building · small payoff · small effort · measured · lens test

**Where:** `jest.clockSkew.js:21-26`, `.github/workflows/clock-skew.yml:29`, `.github/workflows/clock-skew.yml:58-62`, `.github/workflows/ci.yml:188`, `components/log/SimpleEventConfirm.test.tsx:1071-1101`

**Claim:** jest.clockSkew.js:23 rejects any skew that is not a whole number of days and clock-skew.yml:29 runs it at one fixed minute (09:17 UTC on Mondays), so no scheduled or PR job ever changes the local time of day a test sees.

**Who meets it:** A PR goes red on an untouched test and passes an hour later.

**Evidence:** `sed -n 21,26p jest.clockSkew.js`: `if (raw === undefined || raw.trim() === '' || !Number.isInteger(days)) throw ...; const SKEW_MS = days * 86_400_000`; the weekly loop uses `skews=(30 180 400)`. The PR matrix (ci.yml:188) is UTC+14, UTC+12:45 and UTC-10: the first and last are 24 h apart, so the four Jest jobs see only three local times of day, all fixed by when the PR runs. That is how #1760 surfaced (docs/sessions/2026-12-14-codebase-audit-build.md:57: two tests in SimpleEventConfirm.test.tsx failed only within three hours of local midnight). I LOOKED FOR MORE AND FOUND NONE: a scratch shim (/tmp/claude-0/s/045139126834/scratchpad/audit/test/tod.js, proven to move the clock by a probe test) ran the 112 Jest test files that call `Date.now()` or `new Date()` at local 21:20, 23:40, 00:20 and 02:40; each run was 113 suites passed, 4,502 tests passed, 3 skipped. Limit of that sample: a test whose production code reads the clock while the test file never names it was not in the 112.

**The refuter's proof:** Premises:
$ CLOCK_SKEW_DAYS=0.5 node -e "require('./jest.clockSkew.js')" -> rejected: jest.clockSkew.js needs CLOCK_SKEW_DAYS set to a whole number of days, got "0.5" (0.25 likewise; 1 and 30 accepted)
$ grep -rn 'schedule|cron' .github/workflows -> clock-skew.yml:29 '17 9 * * 1' is the only scheduled Jest run (the other two crons are data checks); grep for faketime/TZ/CLOCK_SKEW finds only ci.yml:204 `TZ: ${{ matrix.tz }}` and clock-skew.yml:61-62.
Consequence, reproduced in scratch clone repo2 by undoing the cited test's fix (SimpleEventConfirm.test.tsx: `clockOf = (line) => line`), then running that file under every clock CI has:
UTC now (app job) | 04:34Z | Tests: 75 passed, 75 total
TZ=Pacific/Kiritimati now (local 18:34) | 75 passed
TZ=Pacific/Chatham now (local 18:19) | 75 passed
TZ=Pacific/Honolulu now (local 18:34) | 75 passed
clock-skew +30 / +180 / +400 days | 75 passed each
local time of day 12:00 (scratch shim) | 75 passed
local time of day 22:30 (scratch shim) | Tests: 2 failed, 73 passed, 75 total
local time of day 23:50 (scratch shim) | Tests: 2 failed, 73 passed, 75 total
Correction to the wording: at 09:17Z the four PR clocks read UTC 09:17, Kiritimati 23:17, Chatham 23:02, Honolulu 23:17 (previous day).
Shim: /tmp/claude-0/s/045139126834/scratchpad/audit/refute/tst1/tod.js

**The refuter said:** The finding stands but one clause is wrong as written. The zone legs do change the local time of day a test sees, by fixed offsets (+14h, +13:45 or +12:45, -10h; Kiritimati and Honolulu show the same clock reading), so a PR samples three clock times, not one. What holds is that nothing sets or sweeps the time of day: every job is the wall clock plus a constant and the skew job moves whole days only. A real, since-fixed midnight-sensitive test passed under all seven CI clocks at this hour and failed only when local time was moved near midnight; for that 3-hour bug only PR runs starting roughly 07:00-10:15 or 21:00-24:00 UTC would have caught it. The lens should restate it as 'no job controls the time of day'. Harm none.

**Fix:** Let the weekly job also run at 23:40 and 00:20. Risk: low.

### TSTF4-6 · Thirty banned reassurance words in Ask can be deleted with tests green

fix this quarter · reproduced · harm none · felt by you, building · small payoff · small effort · measured · lens test · `REASSURANCE_RE`

**Where:** `supabase/functions/ask/answer.ts:948`, `supabase/functions/ask/answer.test.ts:117`

**Claim:** Deleting the single alternative `steady` from REASSURANCE_RE at supabase/functions/ask/answer.ts:948 leaves all 249 tests under supabase/functions/ask/ passing.

**Who meets it:** A session tidying the 67 term list drops 'steady' or 'no cause for concern', and nothing goes red.

**Evidence:** `python3 re_sweep.py && python3 mut.py re_sweep.json`: the script splits the regex body at top-level `|` (67 alternatives) and deletes one per run against `supabase/functions/ask/`. Result: `67 alternatives run; survivors: 34 errors: 0`. Four survivors are still matched by a sibling and change nothing (probably fine, on the mend, back to normal, holding steady); checked by matching an example of each against the regex without it. The other 30 are real: ok, no need to worry, nothing serious, no issues?, no problems?, no concern, no cause for concern, not a concern, reads? clear, in the clear, clean bill, benign, don'?t worry, doing great, all good, mend, mending, thriving, recover(?:s|ed|ing)?, much better, gotten better, right track, she'?s well, he'?s well, they'?re well, steady, no change, no missed doses?, nothing to change, no need to (?:change|do anything). The 'steady' case shows the mechanism: the test at answer.test.ts:117 names stable/steady/normal/unchanged but its fixture is 'Weight is holding steady.', which the sibling 'holding steady' still catches. Killed examples for contrast: `RE00:fine` 6 failed, `RE03:healthy` 3 failed.

**The refuter's proof:** Scratch copy, answer.ts:948 with `|stable|steady|holding steady|` -> `|stable|holding steady|` (diff of the alternation shows the single removed term `steady`), `deno test --lock=deno.lock --cached-only --allow-read=supabase/functions supabase/functions/ask/`: ok | 249 passed | 0 failed

**The refuter said:** Removing the bare 'steady' term leaves every Ask test green, so 'her weight is steady' would pass the gate unnoticed after such an edit. I ran this one term only; the count of 30 of 67 in the title is not something I re-measured.

**Fix:** One table test with an example sentence per term. Risk: low.

### RELF2-6 · Two Patterns test suites replace the eating rule with 'always true'

fix this quarter · reproduced · harm none · felt by you, building · small payoff · small effort · read from code · lens rel · `lookWithheld (mock)`

**Where:** `app/insights/index.test.tsx:44`, `app/insights/designV2.test.tsx:36`

**Claim:** Both suites replace the pure function lookWithheld with `() => true` and loadLookWithheldFacts with a stub returning null, rather than keeping the rule through jest.requireActual as rule C-34 in .claude/rules/counts-and-claims.md requires.

**Who meets it:** A change to the eating rule on Patterns cannot turn these two suites red.

**Evidence:** app/insights/index.test.tsx:44-47: `jest.mock('../../lib/lookWithheld', () => ({ loadLookWithheldFacts: jest.fn(async () => null), lookWithheld: () => true }))`; app/insights/designV2.test.tsx:36 is the same on one line. C-34: 'a mock standing in for a pure function uses jest.requireActual; the read is what needs stubbing, never the rule', written about this module. The sibling suites do it correctly (app/insights/noticed.test.tsx:61-62, app/insights/index.loads.test.tsx:52-54). With the rule pinned to true these two suites can only ever render the withheld card, so a change to the predicate or to the fix in RELF2-2 cannot turn them red.

**The refuter's proof:** `sed -n 44,47p app/insights/index.test.tsx`:
jest.mock('../../lib/lookWithheld', () => ({
  loadLookWithheldFacts: jest.fn(async () => null),
  lookWithheld: () => true,
}));
`sed -n 36p app/insights/designV2.test.tsx`:
jest.mock('../../lib/lookWithheld', () => ({ loadLookWithheldFacts: jest.fn(async () => null), lookWithheld: () => true }));
.claude/rules/counts-and-claims.md:16 (C-34): 'a mock standing in for a pure function uses `jest.requireActual`; the read is what needs stubbing, never the rule.'
`grep -rln lookWithheld guards/` -> only guards/haptics.test.ts; no guard enforces the rule.

**The refuter said:** Both suites stub the pure predicate itself, which is what C-34 forbids, and no guard catches it. The same grep shows app/insights/index.loads.test.tsx:52 and signalsV2Panels.test.tsx:36 also mock the module with a factory object; I did not open those two to see whether they stub the predicate.

**Fix:** Keep the real rule in both mocks and stub only the read. Risk: low.

### TST1-5 · Six saved-report database statements have untested owner checks

tidiness · reproduced · harm none · felt by nobody · small payoff · small effort · measured · lens test · `savedCopyIO`

**Where:** `supabase/functions/generate-report/savedCopy.ts:194-198`, `supabase/functions/generate-report/savedCopy.ts:200-204`, `supabase/functions/generate-report/savedCopy.ts:212-224`, `supabase/functions/generate-report/savedCopy.ts:226-231`, `supabase/functions/generate-report/savedCopy.ts:251-265`, `supabase/functions/generate-report/savedCopy.ts:267-273`, `supabase/functions/generate-report/savedCopy.test.ts:809-824`

**Claim:** Removing `.eq('pet_id', key.petId).eq('generated_by', key.uid)` from stampHash (savedCopy.ts:196), deleteDraft (202), listStaleDrafts (216), deleteDrafts (229), markKept (258) and restamp (269) leaves every test under supabase/functions/generate-report/ passing.

**Who meets it:** Nobody could say.

**Evidence:** Same scratch-copy run as TST1-2 (the six filter removals were applied together with the handler mutants; in stampHash, deleteDraft, deleteDrafts and restamp the `.eq('status', ...)` filter was removed too): `ok | 1814 passed | 0 failed`. Deno coverage on the unmutated tree: savedCopy.ts 68.8% of lines, with insertDraft, upload, stampHash, deleteDraft, removeObjects, listStaleDrafts, deleteDrafts, markKept and restamp never called; every flow test uses a fake IO. The one real pin is savedCopy.test.ts:824 (`assert.deepEqual(eqs, [['id', ID], ['pet_id', PET], ['generated_by', 'verified-uid']])`) for readRow. aiLead/storage.guard.test.ts:44-49 scans markKept's update payload and lead pins, not its id, pet and maker filters. `grep -rn generated_by --include=*.test.ts supabase/functions/generate-report guards` shows no other assertion on these statements. This is the rule C-27 (CUL-696: a service-role query names its row by id paired with its owner) with its guard on one statement of seven. Honest second line: today five of the six run behind the tested readRow or on an id the function itself minted, so one lost filter alone opens nothing; listStaleDrafts (216) is the exception, the only thing scoping one owner's Preview reap to that owner's drafts.

**The refuter's proof:** Scratch clone repo2, savedCopy.ts lines 196, 202, 216, 229, 258, 269:
$ for n in 196 202 216 229 258 269; do sed -i "${n}s/\.eq('pet_id', key\.petId)\.eq('generated_by', key\.uid)//" savedCopy.ts; done ; git diff -U0
-        .eq('id', id).eq('pet_id', key.petId).eq('generated_by', key.uid).eq('status', 'draft').select('id')
+        .eq('id', id).eq('status', 'draft').select('id')            (stampHash; same removal in deleteDraft, listStaleDrafts, deleteDrafts, markKept, restamp)
$ deno test --lock=deno.lock --cached-only --allow-read=supabase/functions supabase/functions/generate-report/ -> exit=0, ok | 1814 passed | 0 failed (1m24s)
Jest guards on the same mutated tree: $ npx jest --ci --silent guards/aiLeadStorage.test.ts guards/reportPullPagination.test.ts guards/vetReportPathShape.test.ts guards/vetReportsPolicy.test.ts guards/visitReaders.test.ts -> Test Suites: 5 passed, 5 total; Tests: 271 passed
Every caller of the real IO: $ grep -rn 'savedCopyIO' supabase/functions -> index.ts:2300, 2329, 2354 (production) and savedCopy.test.ts:822, 871, 879 only; those three tests drive readRow (the C-27 recording test at 809-824) and readCopy, nothing else. Other importers (reap-report-drafts, delete-account, _shared/storageKey) import savedCopyPath and helpers, not the IO.

**The refuter said:** Removing the pet and maker filters from all six statements leaves 1,814 of 1,814 generate-report tests and the five Jest guards that mention the saved copy green. Only readRow's filters are asserted, through the one recording-client test; the other six statements are reached by tests only through fake IO objects. Harm is none today: the shipped statements all carry both filters, and the comment at index.ts:2178 says migration 113's trigger also refuses a maker who does not own the pet (not checked here, no database call made).

**Fix:** Extend the one existing recording test to all six; about 40 lines. Risk: low.

## Huge files every session must wade through (14)

Class `giant-hot-file`

### HOT9-1 · Trial copy edits redeploy the detection engine for nothing

fix now · reproduced · harm none · felt by you, building · medium payoff · small effort · measured · lens hot · `isTrialRunning`

**Where:** `lib/dietTrial.ts:275-532`, `lib/dietTrial.ts:504`, `lib/dietTrial.ts:4102-4631`, `supabase/functions/generate-signal/detection.ts:87`, `supabase/functions/generate-signal/pipeline.ts:95`, `scripts/edge-deploy/fingerprint.ts:169-173`

**Claim:** generate-signal imports only isTrialRunning from lib/dietTrial.ts, and of the 15 PRs that changed that file in the last 90 days exactly 1 touched the block (lines 275-532) that isTrialRunning lives in.

**Who meets it:** The PM changes one sentence of trial copy and the merge redeploys the detection engine.

**Evidence:** `grep -rl "lib/dietTrial.ts'" supabase/functions --include=*.ts | grep -v "\.test\." | cut -d/ -f3 | sort | uniq -c` -> `5 generate-report`, `2 generate-signal`. `grep -n dietTrial supabase/functions/generate-signal/detection.ts supabase/functions/generate-signal/pipeline.ts | grep import` -> detection.ts:87 and pipeline.ts:95, both `import { isTrialRunning } from '../../../lib/dietTrial.ts'`. `git log --since="90 days ago" -- lib/dietTrial.ts` -> 15 PRs; `git log --since="90 days ago" -L275,532:lib/dietTrial.ts -s` -> 1 PR (b419a1fcd, #870); `-L2797,3723` (computeTrialFacts) -> 12; `-L4102,4631` (copy section) -> 3; `-L958,1342` (classifier) -> 1. The deploy fingerprint is path plus content over the import closure (fingerprint.ts 169-173: a rename or a content edit anywhere in the closure moves it), so each of the other 14 PRs redeployed generate-signal with no change to what it runs. The file is four jobs with different consumers, counted over non-test files (client = app/components/hooks/lib/store/widgets, edge = supabase/functions): isTrialRunning client 17 / edge 4; computeTrialFacts 9/3; classifyFeeding 5/3; explainVerdict 3/0; oralRouteCopy 3/0; contaminationNote 1/0; trialViabilityHeadline 1/0; proteinPhrase 2/0; interpretabilityStatement 0/2; offDietBreakOnRecord 0/2; refusalDocumentedOn 0/2; deriveTrialTransition 0/1; newFoodsIntroduced 0/1. The belief block 275-532 is pure and depends only on localDayIndexOf. The client-only copy functions sit inside two Edge closures, which .claude/rules/edge-functions.md C-26 says to move out ("client-only code moves out of it").

**The refuter's proof:** generate-signal imports only isTrialRunning from lib/dietTrial.ts (pipeline.ts:95, detection.ts:87; function at 504); 15 commits to the file in 90 days; `git log --since='90 days ago' -L275,532:lib/dietTrial.ts` -> 1 (b419a1fcd).

**The refuter said:** As stated.

**Fix:** Move that one block into a small file and point the engine at it. Risk: low.

### HOT1-01 · The report's trial block is two jobs in one 1,100 line function

fix this quarter · reproduced · harm none · felt by you, building · medium payoff · medium effort · measured · lens hot · `dietTrialSection`

**Where:** `supabase/functions/generate-report/render.ts:4003`, `supabase/functions/generate-report/render.ts:4707`, `supabase/functions/generate-report/render.ts:5113`, `supabase/functions/generate-report/backSheetsV2.ts:741`, `supabase/functions/generate-report/backSheetsV2.ts:768`

**Claim:** dietTrialSection (render.ts:4003-5121) pushes the trial's key-value rows up to line 4705 and then, from the 'Element 2' comment at line 4707, builds a separate 'Interpreting this record' callout that pushes no row and shares only t, snap, protein, primaryFoods and unreadPrimary with the first half.

**Who meets it:** A session fixing one sentence of the vet report's trial block must hold 1,100 lines to know which half it is editing.

**Evidence:** Per-function change count over 90 days: `for c in $(git log --since='90 days ago' --format=%H -- render.ts); do git diff -U0 $c^ $c -- render.ts | grep '^@@' | <funcname>; done | sort | uniq -c` -> 61 commits; dietTrialSection 22, safetyFlagRow 18, headline 12, dietHistoryAppendix 10. Seam check: locals declared at the function's top level in 4004-4722 that are referenced in 4723-5115 -> `t 35, unreadPrimary 6, protein 3, primaryFoods 2` (plus two incidental word matches); `rows.push` in the second half: 0; `caveats.push|refusalCaveat =` in the first half: 0. The two halves are joined only at 5113-5119. v2 then separates them from the HTML: backSheetsV2.ts:741 `/<div class="callout"><span class="k">Interpreting this record<\/span>([\s\S]*?)<\/div>/` and :768 `/<div class="kv"><span class="k">([\s\S]*?)<\/span><span>([\s\S]*?)<\/span><\/div>/g`; documentV2.ts:1686-1689 calls trialReadingOf, trialRowsOf and trialHeadingOf, each of which re-runs dietTrialSection(snap).

**The refuter's proof:** awk over supabase/functions/generate-report/render.ts 4003-5121: `export function dietTrialSection` opens 4003, closes 5121 (1,119 lines); last `rows.push` at 4705; 'Element 2' comment at 4707. Script listing function-scope consts declared before 4707 and used after: t(35 uses), protein(3), primaryFoods(2), unreadPrimary(6), snap, and `rows` once (the return near 5119).

**The refuter said:** The function is one 1,119-line body whose second half reads only a handful of names from the first half; the split point and line numbers are as stated.

**Fix:** Cut the function in two at its natural seam with identical output, then let v2 call the halves and delete the two regexes. Risk: low.

### HOT1-03 · The nine biggest files are the nine most changed

fix this quarter · reproduced · harm none · felt by you, building · large payoff · large effort · measured · lens hot · `renderReport`

**Where:** `supabase/functions/generate-report/render.ts:117`, `supabase/functions/generate-report/render.ts:701`, `supabase/functions/generate-report/render.ts:2695`, `supabase/functions/generate-report/render.ts:4003`, `supabase/functions/generate-report/render.ts:13147`, `supabase/functions/generate-report/render.ts:13208`, `supabase/functions/generate-report/sheet1CarryV2.ts:23`, `supabase/functions/generate-report/backSheetsV2.ts:45`, `.claude/skills/steward/SKILL.md:107`, `.claude/commands/dispatch.md:145`

**Claim:** render.ts exports 90 names from one 13,671-line module, and eight non-test modules import from it, so format primitives such as h (line 117), fmtDay (line 160) and symptomLabel (line 446) can only be had from the module that also holds the v1 page assembler (line 13147) and a 445-line stylesheet (lines 13208-13652).

**Who meets it:** A session changing one line of the vet report pages through an 846 KB file it cannot hold at once, and waits because only one open PR may touch it.

**Evidence:** `wc -c render.ts` -> 845883; `wc -l` -> 13671; pack: hotspot #1, 61 changes in 90 days, 97 all time. `grep -c '^export ' render.ts` -> 90. Non-test importers (`grep -rn "render\.ts'" supabase/functions --include=*.ts | grep -v test`): renderPhoneV2.ts:33, index.ts:78, backSheetsV2.ts:88, renderPrintV2.ts:35, documentV2.ts:55, v2Predicates.ts:17, sheet1CarryV2.ts:23, photoLeaveOut.ts:17; together they import 56 distinct names (script over their import blocks). The jobs change at different rates (same 61 commits, by enclosing declaration): import block 25, dietTrialSection 22, safetyFlagRow 18, headline 12, STYLE 7, symptomChart 4, renderReport 4. Longest declarations (gap between top-level declarations): dietTrialSection 1148, safetyFlagRow 691, STYLE 463, offDietAppendix 393, dietMeds 393, symptomChart 355. The doc comment at render.ts:13143-13145 still calls renderReport 'the ONLY entry point'. Files co-changing with render.ts in those 61 PRs: report.ts 38, render.test.ts 34, trial.ts 17, documentV2.ts 10, lib/dietTrial.ts 7 (all by explicit import).

**The refuter's proof:** `wc -l render.ts` = 13,671; `grep -cE "^export (async )?(function|const|interface|type)"` = 90 (77 function, 8 const, 4 interface, 1 type); h@117, fmtDay@160, symptomLabel@446, renderReport@13147, `const STYLE = \`` 13208-13652. Non-test importers inside generate-report: backSheetsV2, documentV2, index, photoLeaveOut, renderPhoneV2, renderPrintV2, sheet1CarryV2, v2Predicates = 8.

**The refuter said:** Counts and line positions reproduce exactly.

**Fix:** Move the stylesheet and the small formatting helpers into their own files first, then one section per PR, each a pure move. Risk: low.

### HOT2-4 · The report assembler is one 2,913 line function

fix this quarter · reproduced · harm none · felt by you, building · medium payoff · medium effort · measured · lens hot · `assembleReport`

**Where:** `supabase/functions/generate-report/report.ts:4843-7755`, `supabase/functions/generate-report/report.ts:5536-5537`, `supabase/functions/generate-report/report.ts:7067-7068`, `supabase/functions/generate-report/report.ts:7606`, `supabase/functions/generate-report/report.ts:7735-7748`

**Claim:** `assembleReport` runs from line 4843 to its closing brace at 7755 as a single function, and inside it the rated in-window meals are computed three times under three names (`ratedMeals` 5537, `ratedMealsInWindow` 7067, `ratedWindowMeals` 7606) with the same filter.

**Who meets it:** A session adding one report field must learn which of three identical meal lists to read, and a fix to one copy misses the others.

**Evidence:** `grep -n "^export function assembleReport" report.ts` -> `4843:`; `awk 'NR>4843 && /^}/ {print NR; exit}' report.ts` -> `7755`. `awk 'NR>=4843&&NR<=7755' report.ts | grep -c '^  const '` -> `157` function-level constants sharing one scope. The three bindings, quoted: 5537 `const ratedMeals = loggedMeals.filter((e) => e.meal!.intakeRating != null)` (loggedMeals = foodType 'meal'), 7067-7068 `const ratedMealsInWindow = windowMeals.filter((e) => e.meal!.foodType === 'meal' && e.meal!.intakeRating != null)`, 7606 `const ratedWindowMeals = windowMeals.filter(...)` with the same predicate. `grep -n "ratedMealsInWindow.filter" report.ts` -> 7082, 7735, 7740, 7744, 7748: the free-fed exclusion is re-typed three times in the return literal (7735, 7744, 7748). Pack: report.ts is hotspot rank 2, 51 changes in 90 days, 86 all-time. The file already shows the way out: `buildMedicationPass` (7996), `buildWeightSection`, `buildConcurrentChanges` (8657) are sections lifted out as pure functions with their own tests.

**The refuter's proof:** awk on report.ts: assembleReport opens 4843, closing brace 7755 (2,913 lines); ratedMeals@5537, ratedMealsInWindow@7067, ratedWindowMeals@7606, each the same foodType==='meal' && intakeRating!=null filter over the single `const windowMeals` (5533).

**The refuter said:** One function, three re-derivations of the same list.

**Fix:** Compute the meal list once, then lift sections out one PR at a time. Risk: low.

### HOT4-6 · The detection engine is one 535 KB file every lane must edit

fix this quarter · reproduced · harm none · felt by you, building · medium payoff · medium effort · measured · lens hot

**Where:** `supabase/functions/generate-signal/detection.ts:115`, `supabase/functions/generate-signal/detection.ts:912`, `supabase/functions/generate-signal/detection.ts:2256`, `supabase/functions/generate-signal/detection.ts:3601`, `supabase/functions/generate-signal/detection.ts:8076`

**Claim:** detection.ts holds 4,966 comment lines against 3,898 code lines, and its type block (lines 115-2253) declares finding fields, `careContext` (912), `medContext` (1163) and `photoComposition` (1599) among them, that no line of detection.ts assigns.

**Who meets it:** Two sessions on different engine lanes both edit this file, so one waits or resolves a conflict.

**Evidence:** `awk` line classes over the file -> `blank=409 comment=4966 code=3898 total=9273`; `wc -c` -> `535118`. Section code lines: `types 115-2253 code lines=573`, `config 2256-3234 code lines=269` (3,120 lines of the file carry 842 lines of code). `grep -n "medContext:\|photoComposition:\|careContext:\|carriedFrom:\|countIsFloor:" detection.ts` -> no output, while the fields are declared at 900, 905, 912, 1163, 1599 and ten more places: the type block is the contract for pipeline.ts, medContext.ts, photoComposition.ts and careContext.ts, not the detectors' own types. The Read tool refused lines 2256-3325 in one call: 'File content (26913 tokens) exceeds maximum allowed tokens (25000)'. Importers: the grep for `generate-signal/detection` / `./detection.ts` lists 82 files. Churn is three unrelated lanes: `git log --since="90 days ago" -p -- detection.ts | grep '^@@'` tallied by enclosing declaration -> detectCorrelations 23, detectIncidentRedFlags 19, the intake functions 8+7+6, rankFindings 6, DetectionConfig 5. Pack: 32 changes in 90 days, 67 all time, hotspot 3.

**The refuter's proof:** python: detection.ts 9,273 lines = 4,966 comment + 409 blank + 3,898 code; 535,118 bytes. careContext/medContext/photoComposition appear in detection.ts only as type declarations (912, 1163, 1593, 1599, 1670, 1677, ...); assigned in careContext.ts:369, medContext.ts, pipeline.ts:861-882.

**The refuter said:** Counts reproduce; the three fields are declared here and filled elsewhere.

**Fix:** One mechanical PR moving the types and config into sibling files, re-exported so the 82 importers do not change. Risk: medium.

### HOT7-2 · The vet visits file is four jobs in 3,497 lines

fix this quarter · reproduced · harm none · felt by you, building · medium payoff · medium effort · measured · lens hot · `formatVisitDate`

**Where:** `lib/vetVisits.ts:94`, `lib/vetVisits.ts:331`, `lib/vetVisits.ts:713`, `lib/vetVisits.ts:1297`, `lib/vetVisits.ts:2715`, `lib/vetVisits.ts:546`, `lib/vetVisitLink.ts:1`

**Claim:** lib/vetVisits.ts holds DB-free date formatters and view-model builders in lines 94-710 (no getDb/runAsync/getAllAsync call above line 713) and SQL reads and writes from 713 to 3497, and 30 of the 65 non-test files importing it import only types and those DB-free exports.

**Who meets it:** Every vet-visit session edits the same file and must hold its reads, writes and formatters in mind to change one.

**Evidence:** `python3 /tmp/claude-0/s/045139126834/scratchpad/audit/hot/pureset.py` -> 'types 44 value exports before line 713: 18 [appointmentTimeKnown, composeScheduledAt, decomposeScheduledAt, dayStampFromDate, dayStampFromInstant, formatVisitDate, formatVisitWeekday, formatClockTime, formatAppointmentWhen, formatAppointmentDay, formatWhereLine, derivePlanTags, EMPTY_VET_VISITS_HOME, buildVisitListRow, NOT_BOOKED_YET, buildAppointmentView, hasNotesDraft, buildVetVisitsCardModel]'; feeding that set plus localDateKey to `imports.py vetVisits` (walks app, components, lib, hooks, store, widgets; skips *.test.*) -> 'importers 65' / 'importers using ONLY the pure set: 30'. `awk 'NR<713 && /getDb\(|runAsync|getAllAsync/' lib/vetVisits.ts` -> no output. `git log --since="90 days ago" --format=%h -- lib/vetVisits.ts | wc -l` -> 30 (pack: hotspot #5, 36 all-time), with subjects from Vet visits GA, History v2, Vet visit reminders, After the visit, Vet contacts, Correct the visit and Visit summary. Seams by line: 94-329 dates and the no-time sentinel; 331-710 view models; 713-1295 reads; 1297-2097 booking/visit writes, the Home strip and the questions JSON; 2099-2713 the after-visit model; 2715-3366 the provenance-link writers; 3420-3497 backstop reads. The cost has already been paid twice in workarounds: lib/vetVisitLink.ts's header says the same-pet check was moved out because importing this module 'pulled ~1,400 lines of visit reads and writes into that closure, and guards/homeWrites.test.ts said so on the first run', and lib/vetVisits.ts:546 keeps an inline copy of the contact nouns ('Inline rather than imported from lib/vetContacts.ts, which imports this module's formatters').

**The refuter's proof:** `awk 'NR<713 && /getDb|runAsync|getAllAsync/' lib/vetVisits.ts` -> empty; 65 non-test importers; by the claim's line rule (non-type imports all from 94-710) I count 24 files, not 30 (about 37 if DB-free helpers below 713 such as localDateKey@1461 are included).

**The refuter said:** Structure reproduces; the importer count for the pure top section differs from the claim.

**Fix:** Move the date helpers into their own file first, re-exported so no importer changes. Risk: low.

### HOT8-3 · One new eating warning means edits in thirteen functions

fix this quarter · reproduced · harm none · felt by you, building · medium payoff · medium effort · measured · lens hot · `sampleLine, evidenceText, phoneScriptFacts, bannerRest, stripNameLine, stripAskLine, stripCount`

**Where:** `lib/signalCopy.ts:681`, `lib/signalCopy.ts:1196`, `lib/signalCopy.ts:2639`, `lib/signalCopy.ts:2927`, `lib/signalCopy.ts:3174`, `lib/signalCopy.ts:3243`, `lib/signalCopy.ts:3289`, `lib/signalCopy.ts:1913`

**Claim:** In lib/signalCopy.ts an intake trigger literal is compared on 35 lines spread over 13 functions, and no table keyed by IntakeDeclineTrigger exists that would make a new trigger a compile error in one place.

**Who meets it:** The PM asks for one new eating trigger and the session changes eighteen places in one file, each checked by eye.

**Evidence:** `grep -nE "trigger (===|!==) '(consecutive_low|refused_normal_food|sustained_refusal|refused_then_vomited)'" lib/signalCopy.ts` -> 35 lines: 681 686 693 699 (sampleLine) 1196 1204 1212 1224 (evidenceText) 1957 1964 1978 2013 2015 2019 2076 2639 2642 2655 2670 (phoneScriptFacts) 2757 2927 2937 2941 2950 (bannerRest) 3174 3176 3178 3180 (stripNameLine) 3243 3249 3250 (stripAskLine) 3289 3294 3298 3308 (stripCount). Cost of the last two additions: `git show b5cd6e7f9 -U0 --format= -- lib/signalCopy.ts | grep -c '^@@'` -> 18 (PR #1143, refused_then_vomited, 105 insertions); `git show aa8eb9737 ...` -> 9 (PR #1400, sustained_refusal). The file records the failure this shape produced, at 1904-1907: 'every switch below once fell through to the consecutive-low copy'. Two rules that reached only some of the surfaces are measured in HOT8-1 (the floor mark) and HOT8-2 (the unknown trigger). A fourth copy of the ask rule sits outside the file at lib/signalHomeLine.ts:77-107. The file already uses the fix's idiom once: 591 `Record<StapleSource, string>`, commented 'a future StapleSource member won't compile until its copy is written'.

**The refuter's proof:** python over lib/signalCopy.ts: 35 lines branching on the intake trigger across 13 functions (sampleLine 4, evidenceText 4, intakeSentenceAt 3, phoneScriptFacts 4, bannerRest 4, stripNameLine 4, stripAskLine 3, stripCount 4, five more at 1 each); `grep "Record<IntakeDeclineTrigger" lib/signalCopy.ts` -> none.

**The refuter said:** Trigger handling is spread over 13 functions with no exhaustive table.

**Fix:** Start one table keyed by trigger for the strip name and concern rows, then fold more lines in later. Risk: medium.

### HOT8-6 · The copy file also holds chart geometry and safety ranking

fix this quarter · reproduced · harm none · felt by you, building · small payoff · small effort · measured · lens hot · `dotLaneModel, timingStoryMealLaneModel, selectCrossPetSafetyFinding, intakeMeetsCatFloor`

**Where:** `lib/signalCopy.ts:1437`, `lib/signalCopy.ts:1833`, `lib/signalCopy.ts:2692`, `lib/signalCopy.ts:1961`, `lib/signalCopy.ts:2056`, `lib/signalCopy.ts:1`

**Claim:** lib/signalCopy.ts, whose header (line 1) calls it 'pure owner-facing copy + display-state logic', also holds dot-lane geometry with no strings (1452-1575, 1833-1888), the cross-pet banner's selection and ranking (2692-2839) and the cat-floor predicate with its clock (2043-2093), and the geometry ranges were touched by none of the file's 25 commits in the last 90 days.

**Who meets it:** A session sent to change one sentence loads 3,400 lines, a quarter of them geometry it must not touch.

**Evidence:** Commits per range, `git log --since='90 days ago' --format=%h -L<range>:lib/signalCopy.ts | grep -cE '^[0-9a-f]{9}$'` (line-range history, so approximate): file 25; 1452-1705 geometry 0 (3 ever); 1833-1888 lane models 0 (1 ever); 2692-2839 banner select and rank 6; 1902-2134 intake predicates 9; 862-1250 evidenceText 13; 2393-2690 phone script 10; 3027-3364 strip 9. Importers: 24 non-test modules import the file; nine take a predicate or a word only (lib/getReady.ts `isStoodDown`; lib/reportComposer.ts, lib/careState.ts, lib/signalLead.ts, lib/signalCounts.ts `symptomWord`; lib/vetContactLine.ts `NO_GOOD_MEAL_HOURS`; lib/signalVisible.ts, lib/signalWithhold.ts, lib/patternsTrial.ts one or three names each). The geometry block calls nothing from the copy side except clockHourLabel twice (`sed -n 1452,1705p | grep -o` -> 2 hits). `grep -cE '^export ' lib/signalCopy.ts` -> 148.

**The refuter's proof:** signalCopy.ts header line 1 as quoted; `git log --since='90 days ago' --oneline -- lib/signalCopy.ts | wc -l` = 25; `git log --since='90 days ago' -L1452,1575` and `-L1833,1888` -> no commits; newest blame date in both ranges 2026-08-15.

**The refuter said:** Two long ranges untouched while the rest of the file churned.

**Fix:** One pure move of the geometry into its own file, after the dead chart model is deleted. Risk: low.

### HOT6-4 · The sync file is seven jobs in 6,433 lines

do not worry · reproduced · harm none · felt by you, building · medium payoff · large effort · measured · lens hot · `lib/sync.ts module`

**Where:** `lib/sync.ts:83-1236`, `lib/sync.ts:1776-2486`, `lib/sync.ts:3219-3451`, `lib/sync.ts:3994-5737`, `lib/sync.ts:5739-5798`, `lib/sync.ts:5800-5816`, `lib/sync.ts:6294-6433`, `lib/sync.ts:2979`, `lib/signal.ts:18`

**Claim:** lib/sync.ts holds queue primitives (83-1236), per-table push drains (1238-3992 and 5817-6214), the vet-visit per-column merge (1776-2486), the food and medication catalog cache refresh (3219-3451), cloud hydration (3994-5737 and 6228-6292), the read-copy refresh (5739-5798) and cycle orchestration (5800-5816 and 6294-6433) in one module, and reaches lib/signal and lib/incidentFloorArrival through lazy require calls that hide an import cycle from the linter.

**Who meets it:** Any session on vet visits, a new synced table or push order opens the same file as every other session and collides at merge.

**Evidence:** `wc -l lib/sync.ts` -> 6433. Pack: hotspot #4, 43 changes in 90 days, 95 all time. Per-region churn, `git log --since='90 days ago' --format='COMMIT %h' -L<a>,<b>:lib/sync.ts | grep -c '^COMMIT'`: hydration 3994-5737 -> 29; vet visits and bookings 1776-2981 -> 14; primitives 83-1236 -> 12; pushAllQueues 6294-6365 -> 11. So the regions do change on different commits. Fan-in: 43 non-test files import lib/sync and 135 test files import or mock it; `grep -cE '^export ' lib/sync.ts` -> 47. Stranded header: the comment 'One full sync cycle: push local writes UP, then pull remote rows DOWN' and `let syncCycleInFlight = false` sit at 5800-5807, pushAllQueues is at 6294 and syncNow at 6367, with five late-added drains (care acks, vet calls, follow-ups, capture changes, incident floors) in between. Hidden cycle: `grep -n "require('" lib/sync.ts` -> 2979 and 5911 (./signal), 6208 (./incidentFloorArrival); lib/signal.ts:18 statically imports syncPendingEvents and syncPendingMeals from './sync'; reverse lazy requires of './sync' at lib/incidentFloorArrival.ts:45, lib/incidentFloorQueue.ts:132, lib/intakeChecks.ts:142, lib/mealComponents.ts:51. The pack's 'import cycles: 0' is true only of static imports.

**The refuter's proof:** `grep -n "require('./" lib/sync.ts` -> './signal' at 2979 and 5911, './incidentFloorArrival' at 6208; lib/signal.ts:18 imports from './sync'; incidentFloorArrival.ts:45 requires './sync'; pack reports 0 import cycles.

**The refuter said:** Runtime requires hide real two-way dependencies from the static check.

**Fix:** A track: move the catalog cache job out first, then the pull side, one seam per PR. Risk: medium.

### HOT3-3 · The report's entry file mixes record reading and request routing

do not worry · reproduced · harm none · felt by you, building · small payoff · medium effort · measured · lens hot · `buildReportSnapshotForPet / handler`

**Where:** `supabase/functions/generate-report/index.ts:176`, `supabase/functions/generate-report/index.ts:1391`, `supabase/functions/generate-report/index.ts:2087`

**Claim:** Of the commits in the last 90 days whose lines survive in index.ts, 16 touched the record-reading half (row types and mappers 176-1043, buildReportSnapshotForPet 1368-1996) and 13 touched the routing half (generateReportForPet 1219-1367, composer, handler and the mode functions 1997-2380), and only 3 touched both.

**Who meets it:** A session adding a request mode loads 1,500 lines of column mappers it will not change.

**Evidence:** `python3 blame_overlap.py index.ts 176-1043,1368-1996 1219-1367,1997-2380` (git blame --line-porcelain, committer-time within 90 days; script in /tmp/claude-0/s/045139126834/scratchpad/audit/hot/) printed `A commits 16, B commits 13, both 3, union 26`. Per region (blame_regions.py): mappers 444-1043, 181 of 600 lines changed by 11 commits; buildReportSnapshotForPet, 144 of 629 by 14; handler+modes 2084-2380, 206 of 297 by 10. Pack: 2,381 lines, 27 changes in 90 days, 46 all time. The file's own header (index.ts:4) still calls it "a thin I/O shell". `grep -rln 'generate-report/index.ts' guards/` lists six guards that read its text (visitReaders, dietTrialProvenance, reportPullPagination, reportNoEntitlement, medAdminEmbedHint, intakeChecks); index.ts:1432-1440 records one going red because a comment moved text past its 2,000-character window (CUL-1038).

**The refuter's proof:** git blame script over generate-report/index.ts (90 days): 27 commits surviving; record-reading half 16, routing half 13, both 3.

**The refuter said:** The two halves of the file change in mostly separate commits.

**Fix:** Move the row types and mappers to a sibling file, re-exported so nothing else changes. Risk: medium.

### HOT9-9 · The database file does three unrelated jobs and hides a loop

do not worry · reproduced · harm none · felt by you, building · small payoff · medium effort · measured · lens hot · `getMixedBowls`

**Where:** `lib/db.ts:259-560`, `lib/db.ts:1685-1795`, `lib/db.ts:1780`, `lib/visitFieldFlags.ts:1-26`, `lib/foodMixedBowls.ts:13`

**Claim:** lib/db.ts line 1780 loads ./mealBowls with a runtime require because lib/mealBowls.ts imports getDb from ./db, so the two modules depend on each other in a way a static import-cycle check reports as zero.

**Who meets it:** A small helper added beside the food stats makes forty test suites return nothing for it.

**Evidence:** `sed -n 1780p lib/db.ts` -> `const { loadMealBowls } = require('./mealBowls') as typeof import('./mealBowls');`; lib/mealBowls.ts:16 imports getDb from ./db; the pack reports 0 import cycles. Grep counts: 107 non-test files import lib/db, 81 files call getDb, 210 test files jest.mock it. lib/visitFieldFlags.ts states it exists only because "many suites mock `./db` with a partial object, and a constant read from there at load time is undefined under every such mock", so the module's size has already forced one constant out. Jobs that change for unrelated reasons, by line range: 46-232 connection, wipe seal and transaction helpers; 259-560 the three vet_visits push-flag trigger installers (installVisitDirtyFlags 346, installVisitRecheckFlag 442, installVisitFieldsFlag 533), read only by lib/sync.ts; 1136-1394 timeline reads and event updates; 1685-1795 pure mixed-bowl stat helpers (mixedBowlFoodKeys 1725, componentLibraryKey 1735, mergeMixedBowlStats 1742) that touch no database and are imported by lib/foodMixedBowls.ts:13. Of the last five PRs on the file, three (#1579, #1648, #1656) were the visit-flag block. The pack's 25 changes in 90 days split across visit flags, the wipe seal, the event-time guard, the widget-inbox cache flush (3) and mixed meals (4): five unrelated tracks editing one file that 210 suites mock.

**The refuter's proof:** lib/db.ts:1778-1780: '// Lazy: lib/mealBowls.ts imports this module at runtime' then `const { loadMealBowls } = require('./mealBowls') as typeof import('./mealBowls');`; lib/mealBowls.ts:16 `import { getDb } from './db';`; the pack's oxlint cycle count is 0.

**The refuter said:** A real two-way dependency hidden behind a runtime require.

**Fix:** Move the three pure helpers out first, then the two reads that need the lazy load. Risk: medium.

### HOT10-10-4 · The photo-read failure path depends on 13 loose variables

tidiness · reproduced · harm none · felt by nobody · small payoff · medium effort · measured · lens hot · `runIncidentAnalysis`

**Where:** `supabase/functions/_shared/incident-analysis.ts:2230`, `supabase/functions/_shared/incident-analysis.ts:2275`, `supabase/functions/_shared/incident-analysis.ts:3017`

**Claim:** runIncidentAnalysis (incident-analysis.ts:2230-3176) declares 13 function-scoped `let` variables between lines 2275 and 2301 that the try body assigns at several points and the catch block reads to build the failure write.

**Who meets it:** Nobody could say.

**Evidence:** `awk 'NR>=2230 && NR<=3176' supabase/functions/_shared/incident-analysis.ts | wc -l` gives 947. The lets sit at 2275, 2276, 2280, 2281, 2282, 2283, 2284 (computedRead), 2288 (computedReadIsHeld), 2292, 2295, 2297, 2299, 2301; `grep -c "ForFailure"` gives 54. Assignment sites by grep: contextualFlagsForFailure at 2438, 2770, 2819, 3006; copyForFailure at 2439, 2771, 2820, 3007; computedRead at 2734, 2892, 3008; computedReadIsHeld at 2735, 2897; presentColumnsForFailure at 2733, 2926; minTierForFailure at 2441, 2772. So what the catch knows depends on how far the try got, and each new early exit or new step must remember to refresh up to six shadows. `git log --oneline --since="90 days ago" -- supabase/functions/_shared/incident-analysis.ts | wc -l` gives 22, and eight of the most recent subjects are failure-path patches to this hand-off (#1554, #1557, #1560, #1563, #1564, #1730, #1736, #1746). Pack: 36 catch blocks in the file. No defect found today: I tried the unguarded `await revalidateForFailure()` at 3037 and the partial-read collapse at 2844-2849 and both hold (see held).

**The refuter's proof:** `awk 'NR>=2275&&NR<=2301&&/^  let /' incident-analysis.ts | wc -l` = 13; runIncidentAnalysis 2230-3176, try at 2327, catch at 3017. Per-variable script: each of the 13 is assigned 1-4 times inside the try and read on 1-11 lines of the catch. `git log --since='90 days ago' -L2275,2301` -> 8 commits.

**The refuter said:** Thirteen mutable lets carry state from try to catch, each confirmed assigned in one and read in the other.

**Fix:** Fold them into one typed object and move the failure write into its own function. Risk: medium.

### HOT10-10-2 · The plus button's meal save lives inside its animation code

tidiness · reproduced · harm none · felt by nobody · small payoff · medium effort · measured · lens hot · `handleQuickMeal`

**Where:** `components/log/FAB.tsx:381`, `components/log/FAB.tsx:1102`, `components/log/FAB.tsx:1254`

**Claim:** handleQuickMeal (FAB.tsx:1102-1252) and landThenFlag (1254-1269), which insert a meal, build its store row, show its card and apply the diet-trial flag, are closures inside the same FAB() function (381-1773) that owns the fan open/close animation, the hold-and-slide gesture and accessibility focus.

**Who meets it:** Nobody could say.

**Evidence:** `grep -n "^export function FAB\|^const styles" components/log/FAB.tsx` gives 381 and 1775; line 1773 is the closing brace, so the function is 1,393 lines. Pack: FAB.tsx has 32 changes in 90 days (72 all time), 14 effects (the most in the repo), and its test file is the slowest listed suite (components/log/FAB.test.tsx, 16.2 s, 2,319 lines). `comm -12` of the commit lists for app/log.tsx and components/log/FAB.tsx gives 29 shared commits, and their subjects are meal-door changes (B-568 wet/dry form, B-059 insertMeal consolidation, CUL-354 one trial-flag orchestration, B-710, B-693), not motion changes. The comment at 1212-1215 ('Every meal-entry path must route through showMeal; if a non-picker meal flow is added later, mirror this call') is the function admitting the write path is a shared contract held by copy. Two reasons to change (what a one-tap meal writes; how the fan moves) meet in one closure scope with many refs written during render, so a data change re-runs the choreography tests and a motion change risks the write.

**The refuter's proof:** components/log/FAB.tsx: `export function FAB() {` at 381, the only column-0 `}` in range at 1773 (1,393 lines); `async function handleQuickMeal` 1102-1252 and `async function landThenFlag` 1254-1269 at two-space indent inside it; same body holds Animated.spring/timing/parallel at 691-782, 837-841, 1075-1078, the hold-and-slide state at 456-474 and AccessibilityInfo at 501-638.

**The refuter said:** The meal write path is a closure inside the animation and gesture component.

**Fix:** Move the write half into a plain function the button calls. Risk: medium.

### HOT11-9 · Two fifths of the Pet tab file is the medication cards

tidiness · reproduced · harm none · felt by nobody · small payoff · medium effort · measured · lens hot · `ProfileScreen (Current medications, Past medications)`

**Where:** `app/(tabs)/profile.tsx:93`, `app/(tabs)/profile.tsx:661`, `app/(tabs)/profile.tsx:1025`, `app/(tabs)/profile.tsx:1388`, `app/(tabs)/profile.tsx:1843`

**Claim:** About 830 of profile.tsx's 1,997 lines (93-208, 264-286, 661-844, 885-901, 1025-1172, 1388-1587 and 1843-1982) implement the two medication cards inline, and 11 of the file's 21 PRs in the last 90 days changed no medication line.

**Who meets it:** Nobody could say.

**Evidence:** Range sum 116+23+184+17+148+200+140 = 828. Per PR: `for c in $(git log --since='90 days ago' --format=%h -- 'app/(tabs)/profile.tsx'); do git show $c --format= --unified=0 -- 'app/(tabs)/profile.tsx' | grep '^[+-][^+-]' | grep -ci 'regimen\|medication\|dose\|med[A-Z]'; done` -> 21 PRs; 0 matching lines in 11 (3cea0e703, 60ecbbce2, 65e65cf1c, be44b635e, 47f4308c8, 3024d2844, 5270e95b9, c55d749a4, ec1203d61, c1dd42718, 9f3b52eaa), 5 or fewer in 7 more, more than 5 in three (3a152a120 8, 4c62bf22b 39, da467b4a9 65). The churn is the tab's doors and slots (trial screen, widget link, Vet card, design rounds). The file's other cards are already modules: `VetVisitsCard` (the comment at 1616-1619 says so), `DietTrialCard` with `useDietTrial`, `WeightTrendCard`, `PastMedicationsSection`. The 150-line row at 1417-1564 is the last card body written in the screen.

**The refuter's proof:** `wc -l` = 1,997; the seven ranges total 828 lines and start/end on medication code (93 `interface RegimenDisplay`, 661 loadMedications, 1025 openAddMedication, 1388 'Current medications', 1843 card-action styles). `git log --since='90 days ago' --format=%h -- profile.tsx | wc -l` = 21. Commits with no changed line matching medic|regimen|dose: 12 of 21; by `git log -L` over the seven ranges only 4 of 21 touched them (17 did not).

**The refuter said:** Line share reproduces. The PR count is not exactly 11: I measure 12 or 17 untouched depending on method, so the claim's point holds with a conservative number.

**Fix:** After the reads move to the phone, lift the card into its own component. Risk: low.

## Comments that no longer match the code (7)

Class `stale-comment`

### HOT9-8 · The trial file is 60% comment and four comments are wrong

fix now · reproduced · harm none · felt by you, building · medium payoff · small effort · measured · lens hot · `doseRouteOf`

**Where:** `lib/dietTrial.ts:9`, `lib/dietTrial.ts:1415-1433`, `lib/dietTrial.ts:2406-2418`, `lib/dietTrial.ts:2701-2705`, `lib/dietTrial.ts:737-761`, `lib/dietTrial.ts:2797-3723`, `supabase/functions/generate-signal/detection.ts:721`

**Claim:** The comment above doseRouteOf says the dose-not-given rule is defined once at generate-signal/detection.ts:458 and is imported rather than re-decided, but line 458 of that file is a doc comment about a different function, lib/dietTrial.ts imports nothing from generate-signal, and line 1433 restates the rule inline.

**Who meets it:** A session reads a history of review rounds before finding its forty lines, and one comment sends it to the wrong place.

**Evidence:** `grep -cE '^\s*(//|\*|/\*)' lib/dietTrial.ts` -> 2801 of 4631 lines are comment-only (173 blank). Inside computeTrialFacts (2797-3723, 927 lines) 585 are comment-only and 26 blank, so the function a session must edit most (12 of the 15 PRs in 90 days by `git log -L2797,3723`) is 316 lines of code spread across 927. Verified-false comments at HEAD: (1) 1415-1431 vs `sed -n 1433p lib/dietTrial.ts` -> `if (adherence === 'missed' || adherence === 'refused') return null;` and `sed -n 721p supabase/functions/generate-signal/detection.ts` -> `if (dose.adherence === 'missed' || dose.adherence === 'refused') return null`; detection.ts:458 is inside the isMedicationVehicle docstring; the same rule is typed again at ask/tools.ts:1681 and _shared/visitOriginCourses.ts:89, and report.ts:4803 uses a different set that includes partial. (2) 2406-2418, the expo-sqlite reason for the private intake ordinals (see HOT9-5). (3) 2701-2705, "the two cannot share one function" (see HOT9-6). (4) line 9, the header says the file is imported by `ask`; `grep -rl "lib/dietTrial.ts'" supabase/functions` lists no file under ask. Also a 25-line docstring at 737-761 sits above dedupeAllowedFoods but describes uncharacterizedTrialDietFoods (line 795). .claude/rules/counts-and-claims.md C-34 says a header that claims a wiring is asserted or deleted; CLAUDE.md's Tier 1 rule sends the story behind a rule to docs/engineering-lessons.md.

**The refuter's proof:** lib/dietTrial.ts:1415-1433: comment says the rule is 'defined ONCE, in generate-signal/detection.ts:458' and 'imported'; line 1433 is `if (adherence === 'missed' || adherence === 'refused') return null;`. detection.ts:455-460 is a doc comment about the medication-vehicle drop; the rule is doseToMedicationWindow at 721. `grep -n "generate-signal" lib/dietTrial.ts | grep "import\|from"` -> empty.

**The refuter said:** The comment points at the wrong line, nothing is imported and the rule is restated inline.

**Fix:** Correct or delete the four false comments first, then trim the narratives as files are touched. Risk: low.

### HOT4-7 · Engine comments still call live features switched off

fix this quarter · reproduced · harm none · felt by you, building · small payoff · small effort · measured · lens hot

**Where:** `supabase/functions/generate-signal/detection.ts:868`, `supabase/functions/generate-signal/detection.ts:8326`, `supabase/functions/generate-signal/detection.ts:8346`, `supabase/functions/generate-signal/detection.ts:8296`, `supabase/functions/generate-signal/detection.ts:9225`

**Claim:** Lines 868-869, 875, 879, 8326, 8332 and 8337 of detection.ts say Signals v2 output is dark or inert until 'PR 10's gated redeploy', while the header of `detectSignals` in the same file (lines 9225-9226) says the Signal surface is 'GA since CUL-546, its former per-account `signals_v2` gate removed'.

**Who meets it:** A session copies a registry entry marked 'dark' and merges believing its output cannot reach owners.

**Evidence:** `grep -n "inert until\|are dark\|DARK:\|Dark: inert\|deploy gate\|may be redeployed\|signals_v2" detection.ts` -> 868, 869, 875, 879, 8326, 8332, 8337, 8346, 9226. Line 8346-8347 also says 'the B-182 deploy gate LIFTS: generate-signal may be redeployed once the PR-2 client is on devices and the PM has smoke-tested', against the standing rule that functions deploy on merge (.claude/rules/edge-functions.md, CUL-1147). The client agrees the lanes are live: lib/signal.ts:44-46 'GA'd (CUL-548): the client renders these whenever the payload carries them'. A second false sentence in the same block: 8296-8298 'New insight types ... register here; the engine and ranking need no change', while `grep -n "'weight_loss'" detection.ts` shows the last type added needed 862 (union), 1428 (interface), 5931 (detector) and 8314 (registry), plus SAFETY_TYPE_ORDER at 8433, and `grep -rl "'weight_loss'"` over non-test source lists 10 files. The file already deleted one such note as stale (8318-8320, 'deleted as stale, 2026-08-28').

**The refuter's proof:** detection.ts 868-869, 875, 879-880, 8326-8327, 8332-8333, 8337-8338 say 'Dark/inert until PR 10's gated redeploy'; 9225-9226 says 'GA since CUL-546, its former per-account signals_v2 gate removed'.

**The refuter said:** The file contradicts itself about whether the gate still exists.

**Fix:** Delete the stale sentences and list what a new card type really touches. Risk: low.

### HOT3-5 · The report's security note says it never writes storage; it does

fix this quarter · reproduced · harm none · felt by you, building · small payoff · small effort · read from code · lens hot · `file header`

**Where:** `supabase/functions/generate-report/index.ts:11`, `supabase/functions/generate-report/index.ts:24`, `supabase/functions/generate-report/index.ts:36`, `supabase/functions/generate-report/index.ts:2173`

**Claim:** The header of index.ts states there is "NO Storage WRITE here" (11-12), that the service-role client is "used SOLELY to download incident-photo BYTES" (24) and that "there is still NO Storage write" (36-37), while the handler in the same file builds a service-role client (2181) that savedCopy.ts uses to insert and update vet_reports rows and upload to the vet-reports bucket.

**Who meets it:** A privacy review reads the header to learn what the powerful server key may touch and is told photos only.

**Evidence:** `grep -n "\.upload(\|\.insert(\|\.update(" savedCopy.ts` returns 182 (`admin.from('vet_reports').insert`), 190 (`bucket().upload(path, bytes, ...)`), 195, 257, 268 (`.update`). index.ts:2300 and 2329 pass `adminClient` into `savedCopyIO`; 2269 into `draftLeadIO`. The comment at index.ts:2173 reads "for three things only" and lists four bullets (2174-2178). `.claude/rules/counts-and-claims.md` C-34 (CUL-873): "a header that claims a wiring is asserted or deleted". Same class nearby: a stray `export` at index.ts:731 leaves mapLookRows' docblock (717-730) attached to `LOOK_NOTE_PULL_BOUND` and exports that constant by accident.

**The refuter's proof:** generate-report/index.ts header lines 11-12, 24, 36-37 as quoted; adminClient built at 2181 with a comment listing photo bytes, AI lead, savedCopy; savedCopy.ts:182/190/195/257/268 insert/upload/update.

**The refuter said:** The header's read-only description no longer matches a function that writes with the service role.

**Fix:** Rewrite the header to list the four real uses. Risk: low.

### TSTF4-9 · Ask never retries a rejected answer, though the spec says it does once

fix this quarter · reproduced · harm none · felt by you, building · small payoff · small effort · read from code · lens test · `finalizeAnswer`

**Where:** `supabase/functions/ask/index.ts:431`, `supabase/functions/ask/answer.ts:1087`, `supabase/functions/ask/answer.ts:27`, `supabase/functions/ask/index.ts:25`, `supabase/functions/ask/index.ts:350`, `docs/nyx-ask-requirements.md:180`

**Claim:** finalizeAnswer (supabase/functions/ask/index.ts:435-556) goes straight to buildDeflection on the first failed validateAnswer verdict and uses the verdict's reason only in a console.warn, while answer.ts:1087 says the reason is returned 'so the loop can feed a targeted re-phrase instruction before falling back'.

**Who meets it:** The PM reads the spec and expects a rejected answer to get one retry; it gets none, so an owner sees the can't-answer card after one tripped word.

**Evidence:** `grep -n "re-phrase" ask/answer.ts ask/index.ts` returns answer.ts:28 ('One re-phrase, then a deterministic template fallback'), answer.ts:1087, index.ts:25 ('validateAnswer (one re-phrase → template fallback)'), index.ts:350 ('validate → maybe re-phrase → maybe template fallback') and index.ts:432, the one comment that says otherwise ('One-shot here ... the §7.3 "one re-phrase" is folded into the same guarantee'). docs/nyx-ask-requirements.md:180: 'Rejects → one re-phrase → deterministic template fallback'. The code path is index.ts:498-506. This is the safe direction (a rejection always becomes the fixed deflection, never model text), so it answers the 'rejects twice' question for Ask: there is no second attempt. It is the header-claims-a-wiring class of C-34 (.claude/rules/counts-and-claims.md).

**The refuter's proof:** `grep -rn 'validateAnswer\b' supabase/functions` (non-test): the only call on a model answer is ask/index.ts:486 (answer.ts:1479 screens a chip).
`grep -n 'verdict\.' supabase/functions/ask/index.ts` -> 498 (the if) and 501 (console.warn of the reason code); nothing else reads the reason.
index.ts:351: return done(finalizeAnswer(...)) ends the loop. Comments promising a re-phrase: index.ts:25, index.ts:350, answer.ts:27-28, answer.ts:1087; docs/nyx-ask-requirements.md:180 'Rejects → one re-phrase → deterministic template fallback'.

**The refuter said:** A rejected answer goes straight to the deflection; there is no second model call and the reason is only logged. The comment directly above finalizeAnswer (index.ts:431-433) already admits it is one-shot and says the re-phrase is 'folded into the same guarantee', so the code knows; the spec and the other four comments still say otherwise. Falling back sooner is the safer direction.

**Fix:** Correct the four comments, and the PM rules whether the spec drops the retry or a follow-up builds it. Risk: low.

### HOT3-6 · The trial file is half comment and three comments are false

tidiness · reproduced · harm none · felt by nobody · small payoff · small effort · measured · lens hot · `TrialExposure / TrialBlock / toTrialFeeding`

**Where:** `supabase/functions/generate-report/trial.ts:459`, `supabase/functions/generate-report/trial.ts:737`, `supabase/functions/generate-report/trial.ts:1926`

**Claim:** trial.ts carries three comments that are false of the code today: 459-465 documents a TrialExposure field for the later permission's role that the interface does not have, 737-738 says nothing writes `target_duration_set_at` yet, and 1926 names a parity suite `lib/dietTrialFactsBowl.test.ts` that does not exist.

**Who meets it:** Nobody could say.

**Evidence:** An awk count of comment-only lines gives `trial.ts: 2307 lines = 1166 comment-only, 1066 code, 75 blank (comment share of non-blank 52%)`, `TrialBlock interface 661-1015: 277 comment-only, 71 code`, and index.ts 35%. (1) `grep -n permittedLaterRole generate-report/*.ts` returns nothing, and trial.ts:1516-1517 says the role was "tried and withdrawn". (2) lib/dietTrialSetup.ts:1192 writes `target_duration_set_at = ?`, and trial.ts:576-578 itself says extendTrial stamps it. (3) `ls lib/dietTrialFactsBowl.test.ts` gives "No such file or directory"; the suite is lib/mealBowls.test.ts (imports toTrialFeeding at line 45). Docblocks also sit above the wrong declaration at 218-224, 406, 1019-1032 (selectReportTrial's doc is above trialLastDayNum's; selectReportTrial at 1061 has none) and 2202-2203.

**The refuter's proof:** trial.ts 459-465 docstring followed directly by `}` (no field); 737-738 'which nothing writes yet (PR 2)' but lib/dietTrialSetup.ts:1192 writes `target_duration_set_at = ?`; trial.ts:1926 names lib/dietTrialFactsBowl.test.ts -> `ls` no such file (lib/mealBowls.test.ts is the real one).

**The refuter said:** Three stale comments, each checked against the tree.

**Fix:** Delete or correct the three comments and re-home four stray ones. Risk: low.

### RELF2-7 · A comment says the newest meal must be a refusal; the code does not ask that

tidiness · reproduced · harm none · felt by nobody · small payoff · small effort · measured · lens rel · `intakeArm / noticedRefusalPattern`

**Where:** `lib/lookWithheld.ts:104`, `lib/intakeEvidence.ts:89`

**Claim:** The comment at lib/lookWithheld.ts:104-106 states the record-local arm 'requires the newest qualifying meal on the record to BE a refusal', but intakeArm returns true when the newest of the last three qualifying meals is rated 'all' and the two before it are refused.

**Who meets it:** Nobody could say.

**Evidence:** Scratch test /tmp/claude-0/s/045139126834/scratchpad/audit/rel-followup-2/arm.scratch.test.ts, real intakeArm, meals [all 1h ago, refused 12h ago, refused 24h ago]. Output: `intakeArm (newest = all) = true` / `card state = withheld | door refusal = true` / `sheet imperative = Call your vet today.` The behaviour is the ruled two-of-three threshold (lib/lookWithheld.ts:110-119) and errs loud, so it is not raised as a defect. The sentence is the defect: it is the comment's stated difference from the struck second arm, and a reader who trusts it will expect one full dinner to stand the card and the door down. C-34: a comment that claims a behaviour is asserted or deleted.

**The refuter's proof:** `npx jest lib/zzR2_7.test.ts` in the scratch copy (real intakeArm, lookWithheldState, doorRecordRefusal):
ZZR27 newest=all, two before refused -> intakeArm: true | state: withheld | door: true
ZZR27 newest=refused only (1 of 3) -> intakeArm: false
lib/lookWithheld.ts:104-106: 'This one requires the newest qualifying meal on the record to BE a refusal.' lib/intakeEvidence.ts:89-92: two of the newest three refused or picked, no test on the newest.

**The refuter said:** The comment states a condition the code does not check. A cat that ate its newest bowl in full after two refusals still withholds and still escalates the door, which is the louder direction; a single newest refusal does not fire. Comment and rule disagree, no warning is lost.

**Fix:** Reword the comment to the real rule and add that case as a test. Risk: low.

### SEC1-1 · Account deletion notes say medication rows survive; they are deleted

tidiness · reproduced · harm none · felt by nobody · small payoff · small effort · read from code · lens sec · `delete-account header`

**Where:** `supabase/functions/delete-account/index.ts:8`, `supabase/functions/delete-account/index.ts:17`, `supabase/migrations/033_per_account_food_med_library.sql:136`

**Claim:** The header comment at delete-account/index.ts:8-11 and :17-19 says medication_items rows survive account deletion with created_by_user_id set to NULL, but migration 033 line 136-137 re-adds medication_items_created_by_user_id_fkey as ON DELETE CASCADE.

**Who meets it:** Nobody could say.

**Evidence:** index.ts:8-9: "`medication_items` ROWS survive with attribution nulled (`created_by_user_id → SET NULL`)"; index.ts:17-18: "the only remaining asymmetry is that a medication catalog ROW survives (SET NULL)". 033:136-137: "ALTER TABLE medication_items ADD CONSTRAINT medication_items_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES auth.users(id) ON DELETE CASCADE;". `grep -n -i -E "REFERENCES\s+(public\.)?(pets|auth\.users|user_profiles)\b" *.sql | grep -v -i "on delete cascade"` returned only 001:71 and 020:132, both of which 033 replaces. The same stale claim recurs in plan.ts:159 ("`medication_items` is a GLOBAL, any-user-writable catalog") and plan.ts:126.

**The refuter's proof:** cd /home/user/project-nyx && grep -n "SET NULL\|survive" supabase/functions/delete-account/index.ts
  8: // delete loop and NO new schema. `medication_items` ROWS survive with attribution
  9: // nulled (`created_by_user_id → SET NULL`), but their drug-LABEL photos do NOT
  18: // remaining asymmetry is that a medication catalog ROW survives (SET NULL) while a food
  19: // ROW is deleted (CASCADE)
  236-237: // ...medication rows survive via SET NULL...

grep -rn "created_by_user_id" supabase/migrations/*.sql | grep -i "set null\|cascade\|fkey"
  020_medication_logging.sql:132: created_by_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  033_per_account_food_med_library.sql:134: ALTER TABLE medication_items ALTER COLUMN created_by_user_id SET NOT NULL;
  033_per_account_food_med_library.sql:135: ALTER TABLE medication_items DROP CONSTRAINT medication_items_created_by_user_id_fkey;
  033_per_account_food_med_library.sql:136-137: ADD CONSTRAINT medication_items_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

grep -rn "ALTER TABLE medication_items\|ALTER TABLE public.medication_items" supabase/migrations
  only 020:251 (ENABLE RLS) and 033:133-136. No migration from 034 to 131 touches the constraint again.

**The refuter said:** Tried to refute by finding a later migration that put the FK back to SET NULL, or a guard pinning the header: neither exists. Migration 033 is the last word on the constraint and makes it CASCADE; it also makes the column NOT NULL, so SET NULL is not even possible. The header at lines 8-9 and 18-19 is stale, and the same stale statement repeats at index.ts:236-237 and plan.ts:29. It is comment text only: the code purges the medication label bucket either way, and the real behaviour deletes more than the comment says, not less.

**Fix:** Rewrite the stale comment paragraphs. Risk: low.

## Instructions and reports that no longer match reality (7)

Class `stale-instructions`

### AXP1-05 · The status card has tripled in size and lists the wrong live tracks

fix now · reproduced · harm none · felt by you, building · medium payoff · small effort · measured · lens ax · `STATUS.md § Current phase, Live tracks table`

**Where:** `STATUS.md:56`, `STATUS.md:47`, `guards/claudeMdBudget.test.ts:76`, `CLAUDE.md:8`

**Claim:** STATUS.md's Live tracks table still lists 'The FAB, round 2' (line 56), a project Linear marks Completed on 2026-10-09, and names none of four projects Linear shows In Progress, while the file has grown from 7,081 bytes on 2026-09-03 to 20,070 bytes outside both byte ratchets.

**Who meets it:** A session skims the card and is told a finished project is running while four running ones are missing.

**Evidence:** `wc -l -c STATUS.md` -> '80 20070'. Size by commit (`git show <c>:STATUS.md | wc -c`): 2026-09-03 7081, 2026-09-11 9667, 2026-09-22 13292, 2026-09-27 15779, 2026-11-21 20070; lines 65 to 80. Longest rows: line 47 is 1,703 characters, line 48 is 1,575. The table's own heading says 'read each project's own summary in Linear, not a copy here'. Linear list_projects (team Culprit, read 2026-12-15): 'The FAB, round 2' status Completed, completedAt 2026-10-09; In Progress and absent from the file (`grep -c` = 0 each): 'Delight: the log, felt', 'Completion card: daylight and motion', 'Mixed meals: one bowl, two foods', 'Design system · colour fills and links'. The size rule is prose only: guards/claudeMdBudget.test.ts:76 excludes it ('nor STATUS.md (a pointer card with its own rule)'), and line 24 of that guard states the failure this repeats: 'A cap on COUNT with no cap on SIZE is not a budget.' Readers: CLAUDE.md:222 ('skim STATUS.md for the routing') and kickoff.md step 1. 29 commits touched it in 90 days; last change 2026-11-21.

**The refuter's proof:** `wc -c STATUS.md` -> 20070 (80 lines). `git cat-file -s 27a7baf15:STATUS.md` (last commit to touch it on 2026-09-03) -> 7081.
`sed -n 56p STATUS.md` -> `| **The FAB, round 2** | New (2026-10-07). The plus button's second round ...`.
Linear list_projects (team Culprit, query FAB): `"name":"The FAB, round 2","status":{"name":"Completed"},"completedAt":"2026-10-09T20:16:33.304Z"`.
Linear list_projects (state started): 19 projects In Progress. `grep -c -F` of each name in STATUS.md gives 0 for exactly four: `Delight: the log, felt`, `Completion card: daylight and motion`, `Mixed meals: one bowl, two foods`, `Design system · colour fills and links`.
Ratchets: guards/claudeMdBudget.test.ts line 76 `nor \`STATUS.md\` (a pointer card with its own rule)`; the two ceilings cover CLAUDE.md (line 104) and CLAUDE.md + .claude/**/*.md + MOVED_DOCS (line 223). `grep -rn STATUS.md guards/*.ts` finds no size check on it (kickoffRanking reads track names, releaseChannel lists it as a root file).

**The refuter said:** Could not refute. Every number matches: 7,081 to 20,070 bytes is 2.83 times, line 56 is the FAB row, Linear shows that project Completed on 2026-10-09 and four In Progress projects the file never names, and no guard caps the file's size. Read-only Linear queries were used; nothing was posted. No effect on app data or on anything an owner or vet reads.

**Fix:** Cut each row to a name and one clause, correct it against Linear, add a size limit. Risk: low.

### AXP1-06 · The rulebook is at its size limit while repeating rules

fix now · reproduced · harm none · felt by you, building · medium payoff · small effort · measured · lens ax · `duplicate rule statements under the byte ratchets`

**Where:** `CLAUDE.md:157`, `CLAUDE.md:183`, `CLAUDE.md:186`, `CLAUDE.md:226`, `guards/claudeMdBudget.test.ts:104`, `.claude/commands/wrap.md:116`, `docs/dev-handoff-runbook.md:87`

**Claim:** CLAUDE.md states the rule that a PR names only the issues it finishes at lines 157, 183, 186 and 226, while guards/claudeMdBudget.test.ts line 104 sets CEILING_BYTES to 44,113, which is the file's exact size.

**Who meets it:** A session that must record a new ruling finds the build red by the size of its sentence and has to hunt for something safe to delete.

**Evidence:** `wc -c CLAUDE.md` -> 44113; ceiling 44_113 (headroom 0). Total set by the guard's own walk (Python): 'total 464089 ceiling 464103 headroom 14 files 37'. 59 commits touched CLAUDE.md and 121 touched the instruction set in 90 days. Duplicates, quoted: (a) CLAUDE.md:157 'The `CUL-NNN` of each issue this PR **finishes**, and only those' / :183 'Put the identifier (`CUL-NNN`) of each issue the PR **finishes** in its title or description' / :186 'every issue named in a PR's title or body goes `Done` when it merges' / :226 'the PR **must reference `CUL-NNN`**' (186+138+575+379 bytes). (b) docs/backlog.md frozen: CLAUDE.md:291 'Only `docs/backlog.md` is deprecated ... (frozen, migrated to Linear 2026-08-15)', :312 '`docs/backlog.md` is a frozen historical record, never added to', :329 'do not also read `docs/backlog.md` (frozen', wrap.md:47 '`docs/backlog.md` is frozen'. (c) the claim procedure: kickoff.md:11-22 (1,333 bytes) repeats CLAUDE.md:213-220 (1,337 bytes), marker lines identical. (d) One PR per session: CLAUDE.md:171, wrap.md:41 (675 bytes) and wrap.md:116 (537 bytes). (e) wrap.md:72, :142 and :182 each say independent tracks 'can run concurrently'; :72 and :182 both end 'Don't present a linear plan when the work can fan out'. (f) wrap.md:57 and :179 both give a PM action's Linear home ('team Culprit, `Todo`, the **`Waiting on PM`** label'). (g) dev-handoff-runbook.md:32-33 and :87-88 give the same two rules ('eas submit --latest', 'build number N already used'), and :14 and :30 both state the SDK 58 OTA fence.

**The refuter's proof:** `wc -c CLAUDE.md` -> 44113. `sed -n 104p guards/claudeMdBudget.test.ts` -> `const CEILING_BYTES = 44_113;` (assertion at line 171: `expect(sizeBytes).toBeLessThanOrEqual(CEILING_BYTES)`), so headroom is 0 bytes.
`grep -n -E "finishes|must reference" CLAUDE.md`:
157: `The CUL-NNN of each issue this PR **finishes**, and only those, in the PR **title or description** — the merge closes every one it names.`
183: `Put the identifier (CUL-NNN) of each issue the PR **finishes** in its title or description`
184: `Name an issue in a branch only when that one PR finishes it`
186: `every issue named in a PR's title or body goes Done when it merges ... each PR names only its own sub-issue`
226: `Either way the PR **must reference CUL-NNN**`.

**The refuter said:** Could not refute the substance: the ceiling equals the file's exact size, and the finishes-only rule is stated at 157, 183 and 186 (and again for branch names at 184). One correction: line 226 does not say 'only the issues it finishes'. It says the PR must reference CUL-NNN and points back to the Merge to Linear status section, so it is the weaker neighbouring rule. The honest count is three full statements plus one pointer, which is what the title's 'three and four times' already allows. The wrap.md:116 and dev-handoff-runbook.md:87 pointers in the where-list are about other rules (one PR per session; `--auto-submit`) and were not part of the stated claim.

**Fix:** One PR that keeps one statement of each repeated rule and lowers both limits. Risk: low.

### AXP1-09 · Files say CI must pass to merge; GitHub enforces nothing

fix this quarter · reproduced · harm none · felt by you, building · small payoff · small effort · measured · lens ax · `the merge gate's server side half (CUL-1491)`

**Where:** `.githooks/pre-push:11`, `.github/workflows/ci.yml:124`, `.github/workflows/ci.yml:292`, `CLAUDE.md:166`

**Claim:** .githooks/pre-push line 11 says 'CI runs the full suite on every PR as a required check' and .github/workflows/ci.yml line 292 says the main ruleset lists required checks by name, but the repository has no ruleset and main is not a protected branch.

**Who meets it:** A session merges with a check still red, GitHub lets it through, and every other session holds on a red main.

**Evidence:** `gh api repos/danieljmarkii/project-nyx/rulesets` -> `[]`. `gh api repos/danieljmarkii/project-nyx/branches/main --jq '{protected, protection}'` -> `{"protected":false,"protection":{"enabled":false,"required_status_checks":{"checks":[],"contexts":[],"enforcement_level":"off"}}}`. CLAUDE.md:166 has it right: 'are to be required by a `main` ruleset with no bypass (CUL-1491 ...). Until it exists GitHub blocks nothing, and steward §7's gate is the only block.' The contrary lines: pre-push:11; ci.yml:124 'This, not the hook, is the required check'; ci.yml:292 'The `main` ruleset lists required checks by name'; ci.yml:653 'those are named in the `main` ruleset'; steward SKILL.md:49 'the required `migration-numbers` CI job'. The cloud hook's reduced scope (CUL-1613) is argued from that line. Does it show as regressions? Barely: main's last 100 push runs of ci.yml (2026-12-06 to 2026-12-15) are `{"failure":1,"null":1,"success":98}`, so the prose gate is holding.

**The refuter's proof:** `gh api repos/danieljmarkii/project-nyx/rulesets` -> `[]`. `gh api repos/danieljmarkii/project-nyx/rules/branches/main` -> `[]`. `gh api .../branches/main --jq '{protected,protection}'` -> `{"protected":false,"protection":{"enabled":false,"required_status_checks":{"checks":[],"contexts":[],"enforcement_level":"off"}}}`. `gh api .../branches/main/protection` -> `Branch not protected (HTTP 404)`.
.githooks/pre-push lines 11 to 12: `CI runs the full suite on every PR as a required check`.
`grep -n -i -E "ruleset|required" .github/workflows/ci.yml` -> 8: `This, not the hook, is the required check.`; 176: `The \`main\` ruleset lists required checks by name, and a matrix reports one name per zone.`; 469: `for the \`main\` ruleset`; 537: `(those are named in the \`main\` ruleset)`.
`sed -n 292p .github/workflows/ci.yml` -> `# outage is an infra failure rather than a code failure — the assertion`.

**The refuter said:** Could not refute the substance: GitHub reports no ruleset, no rule on main and no branch protection (read-only API calls), while the hook and the workflow both speak of a required check and a main ruleset as if they exist. The citation is wrong, though: the quoted sentence is on ci.yml line 176, not 292 (292 is a comment about the Deno cache), and line 124 is a docs-only comment that says nothing about required checks. Lines 8, 469 and 537 say the same thing. Also, CLAUDE.md:166 is not a third offender: it says the checks 'are to be required' and 'Until it exists GitHub blocks nothing', which is accurate. So two files overstate it, not three. Nothing here touches owner data or a warning; the merge gate that actually blocks is the steward script.

**Fix:** The PM creates the planned GitHub rule; until then the lines say checks are not yet required. Risk: low.

### DED1-10 · The audit's '1,529 unused exports' figure is mostly noise

fix this quarter · reproduced · harm none · felt by you, building · small payoff · small effort · measured · lens dead · `knip`

**Where:** `scripts/audit/collect.sh:32`

**Claim:** scripts/audit/collect.sh runs knip with no configuration file, and no knip.json or knip key exists in the repository.

**Who meets it:** The PM reads 1,529 on the audit page as a debt number when about 25 are dead code.

**Evidence:** collect.sh:32 is `npx --yes -p typescript@5 -p @types/node -p knip@5 knip --no-progress --no-exit-code --reporter json`; `ls -a | grep -i knip` -> nothing. Scratch script triage.py indexed every identifier in every .ts/.tsx/.js/.mjs file outside node_modules and classified knip's 1,529 rows (723 exports, 806 types): 1,155 (76%) are names no other file mentions at all but their own file uses (an `export` on a file-private symbol; 761 in app code, 297 in Edge Functions, 94 in scripts); 25 are defined once and used nowhere (each confirmed by whole-word grep returning 1 hit, e.g. lib/analytics.ts:1688, lib/lookCard.ts:25, lib/signalFold.ts:687, lib/dashboardCards.ts:262); 40 are named only by tests; 309 share a name with something in another file (barrel re-exports such as components/ui/index.ts, same-named types, and the real cross-runtime cases). The missing Deno plugin explains only four whole modules, the lib/ files reached solely from Edge Functions (lib/rateContrast.ts, lib/symptomEpisodes.ts, lib/vomitContents.ts, lib/weightStory.ts). knip's raw `files` list has 89 entries; 85 are script entry points, config plugins, hooks and Deno scripts. Meanwhile the dead weight that matters is invisible to knip, because tests count as users (DED1-01, DED1-04).

**The refuter's proof:** $ grep -naE "knip" scripts/audit/collect.sh
31:# Unused files, exports and dependencies. knip needs a TypeScript beside it under npx.
32:run knip bash -c "npx --yes -p typescript@5 -p @types/node -p knip@5 knip --no-progress --no-exit-code --reporter json > '$DIR/knip.json'"
53:for f in knip.json oxlint.json ... (reads the output file)

$ git ls-files | grep -iE 'knip'
(no output)
$ find . -path ./node_modules -prune -o \( -iname 'knip*' -o -iname '.knip*' \) -print
(no output)
$ node -e "p=require('./package.json'); console.log('knip' in p, p.devDependencies.knip, p.dependencies.knip)"
false undefined undefined
$ grep -rlaE "\bknip\b" . (no node_modules, .git, docs)
./scripts/audit/cli.ts
./scripts/audit/collect.sh

**The refuter said:** Tried to find a config the run would pick up: a --config flag on the command, a knip.json, knip.jsonc, .knip.* or knip.config.* file anywhere outside node_modules, or a knip key in package.json. None exists, and line 32 invokes knip with reporter flags only, so the pack's 1,529 figure comes from knip's defaults with no entry points or project globs declared for this stack. This confirms only the no-configuration statement; the title's breakdown of what the 1,529 are made of was not part of the claim and was not checked. Audit tooling only.

**Fix:** Give the tool a config and report a second count of 'used only by tests'. Risk: low.

### AXP1-07 · Session instructions describe arrangements that were retired

fix this quarter · reproduced · harm none · felt by you, building · small payoff · small effort · read from code · lens ax · `stale lines in steward, wrap and kickoff`

**Where:** `.claude/skills/steward/SKILL.md:70`, `.claude/commands/wrap.md:11`, `.claude/commands/wrap.md:177`, `.claude/commands/kickoff.md:29`, `.claude/skills/steward/SKILL.md:106`

**Claim:** .claude/skills/steward/SKILL.md line 70 says 'the pre-push hook runs the type check and the whole jest suite anyway', but .githooks/pre-push runs only the related tests and the guards when CLAUDE_CODE_REMOTE is set.

**Who meets it:** A cloud session trusts the hook to run everything, pushes, and meets the failure in CI.

**Evidence:** (1) steward SKILL.md:70 as quoted; .githooks/pre-push:10-12 'In a Claude Code cloud session (CLAUDE_CODE_REMOTE is set): only what the pushed files can affect', and the full run is reached only at lines 50-52 when the variable is empty. The skill's own description says 'Cloud sessions that own a PR read this file'. (2) wrap.md:11 'CLAUDE.md (the stable operating manual) is the source of truth for the formats referenced below'; wrap.md:124 '## Formats (moved from `CLAUDE.md` § Session Protocol, 2026-10-12, CUL-1874)'; CLAUDE.md:280 'both formats live in `.claude/commands/wrap.md` § Formats'. Each points at the other. (3) wrap.md:177 'Examples: apply migration X; deploy Edge Function Y; provision secret Z' and :149 '(e.g. "deploy function X first")'; CLAUDE.md:276 'A session never deploys and never hands the PM a deploy command'. (4) kickoff.md:29 'over the cap, name it in the brief, because this session then applies its default on low-risk calls instead of filing (CLAUDE.md § Backlog Protocol)'; that section now says (CLAUDE.md:337) 'Over it, `/dispatch` proposes only rows that bring no new decision ... A kept call files whatever the count (A7)'; `grep -rn 'low-risk\|applies its default' CLAUDE.md .claude` finds only kickoff.md:29. (5) steward SKILL.md:104 and :106 name `components/designV2/index.ts` and `guards/designV2FlagOff.test.tsx`; `ls` reports both missing. Not checked: whether any Linear page is still on the 'v1.1 layout' that dispatch.md:346, :428 and :434-440 (1,553 bytes) still convert; that needs a read of every project page.

**The refuter's proof:** `sed -n 70p .claude/skills/steward/SKILL.md` -> `npx tsc --noEmit and the tests for every file in the conflict set plus your own changes; the pre-push hook runs the type check and the whole jest suite anyway.`
Hook simulated with CLAUDE_CODE_REMOTE=true and a stub npx on a real 8-file push (d6b1d17d5~1..d6b1d17d5): `pre-push (cloud): running the related tests (8 code file(s), 102 named or guard suite(s))...`, `NPX-STUB: jest argc=114`, with `--findRelatedTests` in the args. Jest's selection for that arg shape: 104 suites (`--listTests`), against `npx jest --listTests | wc -l` = 972 for the whole suite.
.githooks/pre-push lines 50 to 52: `run_full` only `if [ -z "$CLAUDE_CODE_REMOTE" ]`; line 121: a docs-only cloud push exits 0 having run nothing.

**The refuter said:** Could not refute. The sentence is on line 70 word for word, and in a cloud session (where CLAUDE_CODE_REMOTE=true, as it is here) the hook runs about a ninth of the suites for a code push and none for a docs push. The sentence is still true off the cloud (a local checkout gets the full run), but the skill's own header says cloud sessions that own a PR read it, so its main readers get the stale half. Only the SKILL.md:70 statement was tested; the other four lines in the where-list (wrap.md 11 and 177, kickoff.md 29, SKILL.md 106) were read but are not part of the stated claim. Note wrap.md:177 still lists 'deploy Edge Function Y' as a PM action example while CLAUDE.md says a session never hands the PM a deploy command.

**Fix:** Edit the five lines to match today. Risk: low.

### AXP1-10 · The size limit's error suggests fixes that no longer exist

fix this quarter · reproduced · harm none · felt by you, building · small payoff · small effort · read from code · lens ax · `the REGROWTH error text`

**Where:** `guards/claudeMdBudget.test.ts:158`, `guards/claudeMdBudget.test.ts:159`, `guards/claudeMdBudget.test.ts:6`, `CLAUDE.md:353`

**Claim:** The over ceiling error in guards/claudeMdBudget.test.ts tells the session at lines 158 and 159 to move a resolved Open Questions row and to delete a Read-These row for a dead surface, but CLAUDE.md's Open Questions section is a pointer to docs/open-questions.md and its Read These table holds six planning doc rows with no surface rows.

**Who meets it:** A session gets a red build for one added sentence and follows repair advice that points at tables moved out weeks ago.

**Evidence:** guards/claudeMdBudget.test.ts:158 `'  • A resolved Open Questions row moves to docs/decisions-archive.md, verbatim.',` and :159 `'  • A Read-These row that no longer describes a live surface goes.',`. CLAUDE.md:351-353: '## Open Questions' then '**The table lives in [`docs/open-questions.md`]'; the same guard's own comment at lines 99-102 records both moves (CUL-1874, and CUL-3014 'the 31 surface rows of Read These moved to `.claude/rules/specs.md`'). CLAUDE.md:22-33 Read These: six rows, all planning docs. Line 6 of the guard still says '~34,000 tokens on every turn' for a file that is now 44,113 bytes. This is the error every addition meets, since headroom is 0 bytes on the core and 14 on the total (see AXP1-06). The total ratchet's error (lines 251-257) names no file to look in. The rest of the message is good: it states the overage in bytes and forbids raising the ceiling.

**The refuter's proof:** `sed -n 158,159p guards/claudeMdBudget.test.ts` -> `'  • A resolved Open Questions row moves to docs/decisions-archive.md, verbatim.',` / `'  • A Read-These row that no longer describes a live surface goes.',`.
`sed -n 351,353p CLAUDE.md` -> `## Open Questions` / blank / `**The table lives in [docs/open-questions.md](docs/open-questions.md)** (resolved rows: docs/decisions-archive.md). ...`; `sed -n 351,354p CLAUDE.md | grep -c '^|'` -> 0 table rows.
Read-These table (CLAUDE.md lines 26 to 33): `awk 'NR>=26 && NR<=33 && /^\| \`/' CLAUDE.md | wc -l` -> 6, namely the technical spec, design principles, personas, research README, competitive landscape and engineering-lessons. Line 24: `Each surface's spec is in .claude/rules/specs.md`.
The guard's own comment at lines 100 to 101 records the move: `lowered 2026-12-13 (CUL-3014) when the 31 surface rows of Read These moved to .claude/rules/specs.md`.

**The refuter said:** Could not refute. Both repair bullets point at content that left CLAUDE.md: the Open Questions table moved out under CUL-1874 and the surface rows of Read These under CUL-3014, and the same file's header comment says so. A session that trips the ceiling (which sits at zero headroom, see AXP1-06) is told to delete two things that are not there. The other two bullets (move a convention's account to engineering-lessons; delete duplicates of git, Linear or session records) still apply. The message text is not asserted by any test, so nothing fails when it goes stale.

**Fix:** Replace the two lines with repairs that exist today. Risk: low.

### AXP1-08 · The rulebook orders an import style the code has never used

tidiness · reproduced · harm none · felt by nobody · small payoff · small effort · measured · lens ax · `Code Conventions, the Imports line`

**Where:** `CLAUDE.md:114`, `.claude/agents/code-reviewer.md:32`, `tsconfig.json:3`

**Claim:** CLAUDE.md line 114 says 'Absolute imports from project root. No relative `../../` chains longer than one level', yet tsconfig.json sets no baseUrl or paths and no file under app/, components/, hooks/, lib/, store/, constants/ or widgets/ uses a root absolute import.

**Who meets it:** Nobody could say.

**Evidence:** `grep -rE "from ['\"](@/|~/|lib/|components/|store/|hooks/|constants/|app/)" app components hooks lib store constants widgets --include=*.ts --include=*.tsx | wc -l` -> 0. `grep -c 'baseUrl\|"paths"' tsconfig.json` -> 0, and node_modules/expo/tsconfig.base.json sets neither, so an absolute import would not resolve. Relative imports two or more levels up, non test files: 1,909 statements in 368 files (same grep with `(\.\./){2,}`, tests filtered out). The line is copied into the diff reviewer: .claude/agents/code-reviewer.md:32 'Conventions — TS strict, no `any`, absolute imports, naming'. Same line family, not counted: CLAUDE.md:112 'No implicit returns' has no compiler flag behind it (neither tsconfig sets noImplicitReturns); the number of violations was not measured because a type check was out of bounds for this run. No lint config exists (`ls .eslintrc* eslint.config.* .oxlintrc* biome.json` -> none) and package.json has no lint script.

**The refuter's proof:** `npx tsc --showConfig | grep -n -E '"baseUrl"|"paths"|"rootDirs"'` -> no output (exit 1); node_modules/expo/tsconfig.base.json sets none either. babel.config.js is `presets: ['babel-preset-expo']` only; `grep -n -i -E "alias|extraNodeModules|resolveRequest" metro.config.js` -> nothing; `grep -n -E "moduleNameMapper|modulePaths|moduleDirectories" jest.config.js package.json` -> nothing.
Every import, require, dynamic import and jest.mock specifier in the 1,673 tracked .ts/.tsx/.js/.jsx files under app, components, hooks, lib, store, constants, widgets, classified by script: `{'package': 3202, 'relative': 10053}`, root-absolute (`@/`, `~/`, `/`, or a top-level folder name) = 0. Relative by number of `../` segments: `{0: 3874, 1: 2174, 2: 3664, 3: 341}`.
`sed -n 114p CLAUDE.md` -> `- **Imports:** Absolute imports from project root. No relative ../../ chains longer than one level.`; .claude/agents/code-reviewer.md:32 lists `absolute imports` among the conventions it checks.

**The refuter said:** Could not refute. There is no alias in tsconfig, Babel, Metro or Jest, so a root-absolute import could not resolve, and none exists in 13,255 specifiers. The second half of the rule is broken at scale too: 4,005 imports climb two or three levels. The code is consistent with itself; it is the written rule and the reviewer's checklist that describe a codebase that does not exist.

**Fix:** Reword the rule to what the code does and drop it from the reviewer's checklist. Risk: low.

## A file code search cannot see (1)

Class `search-blind-file`

### DED1-05 · Two stray bytes hide the food detail screen from every code search

fix now · reproduced · harm none · felt by you, building · medium payoff · small effort · measured · lens dead · `proteinChanged`

**Where:** `app/food/[id].tsx:338`

**Claim:** Line 338 of app/food/[id].tsx contains two literal NUL (0x00) bytes, written as the separator inside two join('...') calls.

**Who meets it:** A session searches for every use of a name, gets a clean list that silently leaves out the food detail screen, and ships the change with that screen untouched.

**Evidence:** `file "app/food/[id].tsx"` -> `data`. `LC_ALL=C grep -boaP "\x00" "app/food/[id].tsx"` -> offsets 17406 and 17441; `sed -n 338p ... | cat -v` -> `(proteinSet.join('^@') !== (row.proteins ?? []).join('^@') ||`. Effect measured three ways: `rg -n "console\.warn" app/food/ | grep -v test` -> no output, while `rg -c "console\.warn" "app/food/[id].tsx"` (file named explicitly) -> 9; the session Grep tool searching /home/user/project-nyx/app for `food-detail\] load failed` (present at line 193) -> 'No matches found'; plain `grep -rn` over app/ prints `grep: app/food/[id].tsx: binary file matches` instead of lines. git still treats it as text (the NUL sits past git's first 8,000 bytes), so diffs and review look normal. `git ls-files '*.ts' '*.tsx' '*.js' '*.mjs'` scanned for 0x00: this is the only tracked source file with one (lib/dietTrial.test.ts and lib/trialFoodsScreen.test.ts carry literal 0x1F, which does not trip the tools).

**The refuter's proof:** $ tr -cd '\000' < 'app/food/[id].tsx' | wc -c
2
$ python3: for each line containing b'\x00' print (line number, count, repr)
338 2 b"      (proteinSet.join('\x00') !== (row.proteins ?? []).join('\x00') ||"
$ file 'app/food/[id].tsx'
app/food/[id].tsx: data
$ grep -rn "ownsBrand\|join(" app/food/
grep: app/food/[id].tsx: binary file matches
$ rg -n "join\(" app/food/
(no output: ripgrep skips the file)

**The refuter said:** Tried to show the bytes are an escape sequence in the source instead of raw bytes; they are two literal 0x00 bytes, both on line 338, one inside each join('...') call, and no other NUL exists in the file. The side effect is real: file(1) calls it data, recursive grep prints only "binary file matches", and ripgrep returns nothing for it, so searches silently miss this screen unless -a is passed. The code itself is valid: the production iOS bundle built cleanly with this file in it, and a NUL separator inside a string compares correctly. Search blindness only; no runtime effect.

**Fix:** Write the separator as an escape code and add a guard against such bytes in any source file. Risk: low.

## Server work repeated or done one step at a time (6)

Class `serial-server-work`

### DAT1-1-2 · The vet report fetches up to 40 photos one at a time

fix now · reproduced · harm none · felt by an owner · medium payoff · small effort · read from code · lens data · `embedIncidentPhotos`

**Where:** `supabase/functions/generate-report/index.ts:1136`, `supabase/functions/generate-report/index.ts:1139`, `supabase/functions/generate-report/index.ts:151`

**Claim:** embedIncidentPhotos awaits one Storage image-transform download per photo inside a for loop, with no concurrency, for up to MAX_EMBEDDED_PHOTOS = 40 photos per report.

**Who meets it:** An owner in the waiting room makes a report for a pet with dozens of photos and watches a spinner.

**Evidence:** Command: sed -n '1136,1139p' supabase/functions/generate-report/index.ts -> `for (const p of order) {` / `if (attempts >= MAX_EMBEDDED_PHOTOS) break` / `attempts++` / `const uri = await fetchStrippedPhotoDataUri(adminClient, p.storagePath, eventPhotoShape(petId))`. grep -n MAX_EMBEDDED_PHOTOS -> `151:const MAX_EMBEDDED_PHOTOS = 40`. Each fetch is a checkedDownload with a resize transform (1093-1100). The doc comment at 1123 states the reason: 'Sequential - one transient blob at a time; the accumulated base64 is bounded by the cap.' Production speed is unmeasured: function-timings.md line 49, 'generate-report succeeded once in seven days (4.1 seconds). The report path's production speed is effectively unmeasured.' Today, with few photos per pet, the cost is small; it grows with each pet's photo count, not with the number of owners.

**The refuter's proof:** deno run ... /tmp/claude-0/s/045139126834/scratchpad/audit/refute/dat1/embed_probe.ts  (real embedIncidentPhotos, 55 photos, fake Storage holding each download 20 ms)
  {"stats":{"total":55,"embedded":40,"omitted":15},"downloadCalls":40,"maxInFlight":1,"elapsedMs":877,"perCallDelayMs":20}
sed -n '1136p;1139p' generate-report/index.ts: `for (const p of order) {` / `const uri = await fetchStrippedPhotoDataUri(...)`; line 151 `const MAX_EMBEDDED_PHOTOS = 40`. Only caller: index.ts:1295.

**The refuter said:** Could not refute: one transform download in flight at a time, 40 at most. The doc comment says it is deliberate ("Sequential, one transient blob at a time", to bound isolate memory), so it is a cost by design, not an oversight. Photos past the cap or a failed transform get a disclosed placeholder, so nothing is dropped silently.

**Fix:** Fetch four at a time, keeping the order, the cap and the placeholder. Risk: low.

### HOT3-2 · Opening the report composer reads the whole record two or three times

fix now · reproduced · harm none · felt by an owner · medium payoff · small effort · read from code · lens hot · `composeForPet`

**Where:** `supabase/functions/generate-report/index.ts:2049`, `supabase/functions/generate-report/index.ts:2068`, `supabase/functions/generate-report/index.ts:2031`, `app/report.tsx:467`, `supabase/functions/generate-report/index.ts:2026`

**Claim:** A `mode: 'composer', part: 'open'` request awaits buildReportSnapshotForPet two or three times in series (index.ts:2049, then 2026 through the call at 2068, then 2031 when the first window ends before today), and the Send tap at app/report.tsx:467 reads only `o.live`, which is built from the first of those alone (index.ts:2076).

**Who meets it:** An owner taps Send in the clinic car park and waits while the server re-reads her pet's whole record, when the answer was ready after the first read.

**Evidence:** `sed -n 1391,1996p index.ts | grep -c "\.from('"` = 17 queries per build, plus readEngineFlags (index.ts:1510) and pullVetContacts (1512; one flag read, two pulls when on). `sed -n 2007,2083p index.ts | grep -n "build(\|countsFor("` shows build at relative lines 20, 25, 43 and countsFor at 34, 62. Only the events pull's floor varies with the window (index.ts:1581, 1623); the other pulls are identical re-reads. app/report.tsx:467: `boundedRead(fetchComposerOpen(petId).then((o): ComposerLive | null => o.live), SEND_READ_TIMEOUT_MS, ...)`, bound 12,000 ms (lib/reportComposer.ts:409), and the comment above it says the sheet never presents before this answers or times out. A timeout fails loud (the "couldn't check" card), so nothing is dropped. Not timed: the prod notes hold one successful generate-report call in seven days (4,086 ms, mode unknown). `grep -rn composeForPet supabase/functions | grep -v 'index.ts:'` returns nothing: the function has no direct test.

**The refuter's proof:** `grep -n "await build(|await countsFor(|live: liveOf" generate-report/index.ts` -> 2026, 2031, 2040, 2049, 2068, 2076; lib/reportComposerApi.ts:17 sends mode:'composer', part:'open'; app/report.tsx:467 reads `o.live` only; no memo/cache in the handler path.

**The refuter said:** The composer-open path runs several full builds per request and the screen uses one field.

**Fix:** Add a small request that returns straight after the first read and use it for Send; later share the pulled rows between builds. Risk: low.

### DAT2-2-1 · Opening a visit re-downloads every file its summary read

fix now · reproduced · harm none · felt by an owner · medium payoff · small effort · read from code · lens data · `readAction`

**Where:** `supabase/functions/summarize-visit/index.ts:516`, `supabase/functions/summarize-visit/sources.ts:309`, `hooks/useVisitSummary.ts:45`, `components/visitSummary/VisitSummarySlot.tsx:185`

**Claim:** The summarize-visit read action awaits currentHash (a full Storage download plus SHA-256) for each id in read_document_ids inside a for loop, so the downloads run strictly one at a time before the stored summary is returned.

**Who meets it:** An owner opens a visit whose summary read seven files and the card sits on its skeleton while each is fetched to confirm nothing changed.

**Evidence:** Command: awk 'NR>=466 && NR<=525 && /await (readPdfHead|currentHash)/ {print NR": "$0}' supabase/functions/summarize-visit/index.ts -> '519:     const now = d && expected ? await currentHash(admin, petId, d) : 'gone''. currentHash (sources.ts:309-314) calls rawBytes, which downloads the whole object (sources.ts:209-212); files may be up to MAX_FILE_BYTES = 15 MiB and MAX_PICTURES = 20 (sources.ts:31-32). The client calls the read on mount (hooks/useVisitSummary.ts:45) and again on every return to the page (VisitSummarySlot.tsx:185-196 calls reload()). Command: grep -l 'Promise.all' supabase/functions/summarize-visit/*.ts | grep -vc test -> 0. Not measured in production: the week's function timings hold no successful summarize-visit call (only the deploy's 20 x 400 and 20 x 401), and the function never writes the 'ms' field its own logger allows (grep -n '\bms:' summarize-visit/*.ts -> no hit; log.ts:14 lists 'ms').

**The refuter's proof:** deno run ... /tmp/claude-0/s/045139126834/scratchpad/audit/refute/dat2/sv_probe.ts (real makeHandler over the repo's own fake client, three photos, each download held 15 ms):
  READ ok= true summary? true | downloads: 3 | max in flight: 1
    order: photo1:raw photo2:raw photo3:raw
sed 513-522 index.ts: `for (const id of readIds) { ... const now = d && expected ? await currentHash(admin, petId, d) : 'gone'`; sources.ts 207-216 rawBytes is a full checkedDownload + arrayBuffer, then sha256Hex (309-314). hooks/useVisitSummary.ts:45 calls 'read' on load; VisitSummarySlot.tsx:185-190 reloads on every refocus.

**The refuter said:** Could not refute: one full download and hash per file read, strictly in series, before the stored summary is returned, on every open and refocus. Bounded by MAX_FILES = 6 groups / 20 pictures of up to 15 MB each. The check is deliberate (CUL-3043, bytes replaced under a stored summary); only the serial order is avoidable.

**Fix:** Run the checks four at a time and log how long the step takes. Risk: low.

### DAT2-2-2 · Summarising a visit does all its file work in single file

fix now · reproduced · harm none · felt by an owner · medium payoff · small effort · read from code · lens data · `handle / drawPdf / readPicture`

**Where:** `supabase/functions/summarize-visit/index.ts:260`, `supabase/functions/summarize-visit/index.ts:271`, `supabase/functions/summarize-visit/index.ts:311`, `supabase/functions/summarize-visit/index.ts:370`, `supabase/functions/summarize-visit/index.ts:384`, `supabase/functions/summarize-visit/pdf.ts:226`, `supabase/functions/summarize-visit/sources.ts:283`

**Claim:** On the summarize action every Storage download and every render-pdf-page call is awaited inside a for loop with no concurrency, each photo is downloaded four times (raw, transform, and two re-hashes) and each PDF piece is a separate POST carrying the whole PDF.

**Who meets it:** An owner ticks a ten page lab PDF and taps Summarize; ten to twenty calls run in a row before the model is even asked.

**Evidence:** Command: awk 'NR>=258 && NR<=392 && /await (readPdfHead|drawPdf|readPicture|currentHash)/ {print NR": "$0}' supabase/functions/summarize-visit/index.ts -> lines 262 (readPdfHead), 274 (drawPdf), 278 (readPicture), 314 (readPdfHead for each linked PDF not ticked, up to MAX_PLAN_PDFS = 12), 372 and 386 (currentHash before and after the write). readPicture downloads twice (sources.ts:283 raw, :291 transform); currentHash downloads again (sources.ts:310). drawPdf awaits renderer.piece(head.bytes, page, k) per piece (pdf.ts:222-236) and each call POSTs the full bytes with a 30 s timeout (pdf.ts:121-127, RENDER_TIMEOUT_MS pdf.ts:42). The plan action has the same serial loop (index.ts:473-482). There is no overall deadline: grep -n 'Date.now\|deadline' summarize-visit/index.ts -> no hit, while MODEL_TIMEOUT_MS alone is 120 s (model.ts:28) of the 150 s request limit the repo records (delete-account/plan.ts:829, comment :853-857). Not measured: no successful production call in the week read.

**The refuter's proof:** deno run ... dat2/sv_probe.ts (summarize, three photos):
  SUMMARIZE ok= true | downloads: 12 | max in flight: 1
    order: photo1:raw photo1:transform photo2:raw photo2:transform photo3:raw photo3:transform photo1:raw photo2:raw photo3:raw photo1:raw photo2:raw photo3:raw
    per photo: {"photo1":4,"photo2":4,"photo3":4}
deno run ... dat2/pdf_probe.ts (real drawPdf + makeRenderer, 3 MB PDF, 3 pages x 2 pieces):
  drawPdf -> 6 pieces | POSTs: 6 | max in flight: 1
  ?page=1&piece=1 body=3000000B ... ?page=3&piece=2 body=3000000B
Cited loops verified by sed: index.ts 260, 271, 311, 370, 384; pdf.ts 226 `await renderer.piece(head.bytes, p.page, k)`.

**The refuter said:** Could not refute: four downloads per photo (raw, transform, re-hash before the write, re-hash after), all serial, and every PDF piece re-posts the whole PDF. The two re-hashes are a deliberate privacy check (bytes swapped during the model call); the cost is real but the checks are not redundant, so a fix should parallelise or reuse bytes, not drop them.

**Fix:** A small run-a-few-at-once helper for the per-file loops, keeping the two privacy re-checks. Risk: medium.

### DAT1-1-7 · The Signal makes its setup reads one after another

fix this quarter · reproduced · harm none · felt by an owner · small payoff · small effort · measured · lens data · `generate-signal handler`

**Where:** `supabase/functions/generate-signal/index.ts:652`, `supabase/functions/generate-signal/index.ts:657`, `supabase/functions/generate-signal/index.ts:664`, `supabase/functions/generate-signal/index.ts:930`

**Claim:** The handler awaits readGateConfig (652), readAiBoundaryConsent (657) and readUsage (664) in sequence although none takes another's result, and reads the prior ai_signals row (930) after the nine-way pull and the engine-flag read instead of alongside them.

**Who meets it:** An owner opens Home and the Signal card refreshes later than it needs to.

**Evidence:** Production note function-timings.md line 13: `| 12-15 | generate-signal | 7 | 2092 | 2409 | 2450 |` (p50 across the week 1843-2936 ms), while its two largest statements average 17.7 ms and 15.3 ms (query-stats.md lines 39 and 44), so the time is round trips and start-up, not query work. Command: grep -n 'await ' supabase/functions/generate-signal/index.ts, lines 641-1042 -> `641 getUser`, `652 readGateConfig`, `657 readAiBoundaryConsent`, `664 readUsage`, `676 recordUsage`, `702 Promise.all([`, `863 readEngineFlags`, `872/884/889/906` flagged reads, `930 prior ai_signals`, `983 consentNow`, `1004 delete`, `1005 insert`, `1042 shown log`: at least ten serial waits around the one parallel pull. The notes do not split boot time from run time, and with 4-7 calls a day most runs start cold, so how much of the 2 s these waits are is not measured. AT 1,000 OWNERS the per-run cost is the same; warm workers would make the serial waits the larger share.

**The refuter's proof:** sed -n '652p;657p;664p;930p' generate-signal/index.ts:
  652: const { flagEnabled: phrasingFlag, caps } = await readGateConfig(supabase)
  657: const consented = await readAiBoundaryConsent(serviceClient(), user.id)
  664: const capRoute = resolveCapRoute(await readUsage(supabase, petId, nowMs), caps, regenReason)
  930: const { data: priorRow, error: priorError } = await supabase.from('ai_signals')... (after the Promise.all at 702-831 and readEngineFlags)
Arguments checked: readGateConfig(client) reads app_config; readAiBoundaryConsent(admin, uid) reads ai_consent; readUsage(client, petId, nowMs) reads ai_usage. None takes another's result; only resolveCapRoute combines them afterwards. The prior read is keyed on petId alone.

**The refuter said:** Could not refute: three serial round trips that could run together, and a fourth independent read placed after the main pull. One real ordering constraint remains and the claim does not dispute it: the cap decision must precede the main pull so a turned-away call skips it.

**Fix:** Run the three reads together and move the fourth alongside the main pull. Risk: low.

### DAT2-2-4 · The daily storage sweep checks accounts one at a time

fix this quarter · reproduced · harm none · felt by you, building · small payoff · small effort · read from code · lens data · `goneRoots`

**Where:** `supabase/functions/sweep-orphaned-storage/plan.ts:324`, `supabase/functions/sweep-orphaned-storage/plan.ts:302`, `supabase/functions/sweep-orphaned-storage/index.ts:104`, `supabase/functions/sweep-orphaned-storage/index.ts:177`, `supabase/functions/delete-account/plan.ts:511`, `supabase/functions/delete-account/plan.ts:817`

**Claim:** For the medication-photos bucket goneRoots awaits one auth.admin.getUserById call per top-level folder in a plain for loop, and the same full pass is repeated by the daily check.

**Who meets it:** With a thousand owners the sweep overruns and a Linear issue opens for the PM every day.

**Evidence:** plan.ts:323-332: 'for (const root of roots) { const p = await probe(io, root, opts) ...'; index.ts:103-106 probeUser = admin.auth.admin.getUserById(id); a second serial probe per food owner at plan.ts:402. Top-level folders are listed STORAGE_LIST_PAGE = 100 at a time (delete-account/plan.ts:511, used at sweep plan.ts:302), so 20,000 food folders is 200 list calls. Budget: SWEEP_BUDGET_MS = 90_000, SWEEP_CUTOFF_MS = 130_000 (delete-account/plan.ts:817, :826). The check runs the whole pass again (index.ts:175-177). Overrun becomes bucket_not_reached / folder_not_reached, both in CHECK_BLIND_REASONS (plan.ts:630-636), which 'reaches a person'. Production today, from function-timings.md: '| 12-15 | sweep-orphaned-storage | 3 | 3576 | 4653 | 4773 |'. The thousand-owner figure is arithmetic on the code, not a measurement.

**The refuter's proof:** deno run ... /tmp/claude-0/s/045139126834/scratchpad/audit/refute/dat2/sweep_probe.ts (real runSweep, 250 account folders per bucket, fake IO):
  {"accountFolders":250,"userScopedBuckets":["nyx-medication-photos"],"getUserByIdProbes":250,"maxProbesInFlight":1,"batchedLiveIdReads":{"food_items":3,"pets":15},"OWNER_READ_CHUNK":100,"medFolders":{"live":250,"gone":0}}
sed: plan.ts 324-325 `for (const root of roots) { const p = await probe(io, root, opts)`; index.ts:104 `admin.auth.admin.getUserById(id)`; index.ts:69-71 checkIO = `{ ...sweepIO(admin), remove: no-op }`, run at 177; schedules '23 9 * * *' (120) and '7 12 * * *' (123); SWEEP_BUDGET_MS = 90_000; delete-account/plan.ts:747 `medicationPhotos: 'user'`.

**The refuter said:** Could not refute: one auth lookup per account folder, in series, while the pet and food buckets batch 100 ids per read, and the daily check repeats the same pass read-only. The user loop also has no deadline check of its own between probes. Two cited lines are loose (plan.ts:302 is the listing page, delete-account/plan.ts:511 and 817 are neighbouring comments/types), but none contradicts the claim. A sweep that runs out of time leaves orphaned files for the next day and reports them; it exposes nothing.

**Fix:** Run the lookups five to eight at a time. Risk: low.

## Screens that flash or re-read for no reason (9)

Class `screen-flicker`

### PRF1-01 · The medication card blinks to grey bars on every return to the Pet tab

fix now · reproduced · harm none · felt by an owner · medium payoff · small effort · read from code · lens perf · `loadMedications / viewForPet`

**Where:** `app/(tabs)/profile.tsx:664`, `app/(tabs)/profile.tsx:858`, `app/(tabs)/profile.tsx:283`, `lib/petScopedRead.ts:31`

**Claim:** Every focus of the Pet tab calls loadMedications (profile.tsx:858-860), which sets medicationsLoading true unconditionally (profile.tsx:664), and viewForPet returns 'loading' whenever that flag is true (lib/petScopedRead.ts:31), so medication rows already on screen are replaced by the skeleton until two Supabase reads answer.

**Who meets it:** Jordan opens a medication and comes back: the card blinks to grey bars, cards below jump, and on a stalled connection Log a dose stays hidden.

**Evidence:** profile.tsx:664 `setMedicationsLoading(true);` is the first statement after the pet check; profile.tsx:283 `viewForPet(medicationsRead, screenPetId, medicationsLoading)`; lib/petScopedRead.ts:31 `if (loading || read === null || petId === null || read.petId !== petId) return { kind: 'loading' };`; profile.tsx:1395-1396 draws `<SectionSkeleton lines={3} testID="medications-loading" />` for that kind. The reads behind it are two sequential PostgREST calls (profile.tsx:670-679 and 718-728). No request timeout exists: `grep -n "fetch\|timeout\|AbortController\|global:" lib/supabase.ts` prints nothing. No test pins the refocus skeleton: `grep -rn "medications-loading" --include=*.test.tsx app components` prints nothing. The repo already ruled the opposite elsewhere: hooks/useEvents.ts:25-27 ("a skeleton over them on every sync tick would flash") and profile.tsx:1321-1324 ("a door at the top that blinked out on each re-read would shove the whole page").

**The refuter's proof:** Scratch test built on the repo's own profile.petSwitch harness (focus callback captured so it can be re-fired): `npx jest -c /tmp/claude-0/s/045139126834/scratchpad/audit/refute/jest.refute.config.js /tmp/claude-0/s/045139126834/scratchpad/audit/refute/t/prf1_profile.test.tsx` -> `PRF1-01 after refocus: skeleton= true  row still on screen= false` (Tests: 2 passed). Rows were on screen before the refocus and came back once the held `medications` read answered. Also `node /tmp/claude-0/s/045139126834/scratchpad/audit/refute/prf1_01.js` -> `loaded rows held, loading=true -> {"kind":"loading"}`. `grep -n setMedicationsLoading 'app/(tabs)/profile.tsx'` -> 664 (true, unconditional) and 747 (false) only.

**The refuter said:** Could not disprove it. Re-firing the focus effect on a loaded Pet tab swaps the Current medications rows (and their Log a dose buttons) for the skeleton until the regimen read and the dose read answer. The focus reload itself is deliberate (the comment at profile.tsx:850-857 calls it the clinical backstop for the optimistic dose count); only the unconditional loading flag causes the blank.

**Fix:** Keep showing the held rows while the same pet's list refreshes. Risk: low.

### PRF3-3-02 · Returning to a record blanks its food and medication sections

fix now · reproduced · harm none · felt by an owner · medium payoff · small effort · read from code · lens perf · `EventDetailScreen.loadAll`

**Where:** `app/event/[id].tsx:300`, `app/event/[id].tsx:332`, `app/event/[id].tsx:456`, `app/event/[id].tsx:1209`

**Claim:** On a refocus with an unchanged id, loadAll sets foodLabel, foodType, bowl, mealFoodIds, intakeRating, dose, adherence, howGiven and doubleDose to null at lines 300-308 before any read is awaited, and the isSameEvent test at lines 332-338 exempts only the two signed URLs.

**Who meets it:** An owner taps the drug name on a dose, comes back, and watches three sections vanish and return with the Remove row jumping.

**Evidence:** app/event/[id].tsx:456 `useFocusEffect(useCallback(() => { loadAll(); }, [loadAll]));` runs loadAll on every focus. Lines 300-308 are nine unconditional `set…(null)` calls. Lines 332-338: `const isSameEvent = loadedEventIdRef.current === id; … if (!isSameEvent) { setRemoteUrl(null); setRemoteUrlFull(null); signedForPathRef.current = null; }`. The values return only after sequential awaits: getEventById (341), getEventAttachment (345), then getMealForEvent (380) or getDoseForEvent (414) and getDoubleDoseFlag (435). The render at 1209 is `{isMedication && dose ? (` so three sections unmount while dose is null; 1109 gates FOOD on foodLabel; 859 and 862 gate the two add rows on foodType. The comment at 309-316 justifies the reset for A to B navigation ("flashing them over B is the defect they prevent") and CUL-302 already made the same-event exception for the hero for this exact reason ("left a remote-only photo … as a blank hero"). Doors that return here without changing the id: Edit (553), add a med (528), mix (548), the drug link (1221), a combo link's back. Whether the scroll offset is also lost when the content shortens was not checked.

**The refuter's proof:** Scratch test on the repo's comboInDoubt harness (same id, focus re-fired, reads held): `.../refute/t/prf3_02.test.tsx` -> `loaded: {"product":true,"brandLine":true,...}` / `refocus, event read out: {"product":false,"brandLine":false,...}` / `event read answered, meal read out: {"product":false,"brandLine":false,...}` / `meal read answered: {"product":true,"brandLine":true,...}`.

**The refuter said:** Could not disprove it. On a same-record refocus the FOOD section disappears until getEventById and then getMealForEvent answer, because the nine setters at lines 300-308 run before any await and only the signed URLs are exempted by isSameEvent. The reads are local, so the gap is short.

**Fix:** Reset only when the record actually changes. Risk: low.

### PRF3-3-01 · A photographed incident first flashes 'Add photo'

fix this quarter · reproduced · harm none · felt by an owner · small payoff · small effort · read from code · lens perf · `EventDetailScreen.loadAll`

**Where:** `app/event/[id].tsx:341`, `app/event/[id].tsx:345`, `app/event/[id].tsx:816`, `app/event/[id].tsx:868`, `lib/eventPhoto.ts:105`

**Claim:** loadAll calls setEvent(row) at line 342 before it awaits getEventAttachment at line 345, and the only wait gate is `loading && !event` at line 816, so a vomit or stool record that has a photo commits a render with attachment === null in which resolveEventPhotoDisplay returns showEmptyHero true.

**Who meets it:** An owner opens a vomit she photographed and briefly sees an 'Add photo' tile before her photo drops in and pushes the page down.

**Evidence:** app/event/[id].tsx:341-345: `const row = await getEventById(id); setEvent(row); if (!row) return; const att = await getEventAttachment(id);`. Line 816: `if (loading && !event) {` is the only silhouette gate. Lines 868-875 pass `hasAttachment: !!attachment`; lib/eventPhoto.ts:105: `const showEmptyHero = !photoUri && offersPhoto && !hasAttachment;`. constants/eventTypes.ts:93-95 give vomit, diarrhea and stool_normal `hasPhoto: true`. The screen's own comment at 579-584 states the gap: "`attachment === null` means both 'no photo' and 'the read has not answered yet'. `loadAll` sets `event` and only THEN awaits `getEventAttachment`, while the screen's gate is `loading && !event`". The silhouette before it draws the hero at full height (components/surfaces/waits/EventSilhouette.tsx:33), so the order is hero shape, short tile, hero. This is the three-state rule in .claude/rules/ui.md (C-12, "A read that hasn't answered is never an empty record") broken for the attachment read. How many frames the tile stays up depends on one local SQLite round trip and was not measured.

**The refuter's proof:** Scratch test on the repo's heroRefocus harness with the attachment read held: `.../refute/t/prf3_event.test.tsx` -> `attachment read out: Add photo tile drawn= true | hint drawn= true | hero uri= null` then `attachment read answered: Add photo tile drawn= false | hero uri= file:///docs/incident.jpg`. The repo already documents the window: app/event/deleteConfirm.test.tsx:149 ('loadAll sets event and only THEN awaits getEventAttachment').

**The refuter said:** Could not disprove it. A photographed vomit commits a frame with the Add photo tile and its 'With a photo, I can read...' hint before the hero appears. The window is one local SQLite read, so it is a flash, not a state an owner can act on.

**Fix:** Read the record and its photo together and show both at once. Risk: low.

### PRF3-3-03 · The record screen asks the database again for what it already has

fix this quarter · reproduced · harm none · felt by an owner · small payoff · small effort · read from code · lens perf · `getMealForEvent / getDoseForEvent / getEventSource`

**Where:** `app/event/[id].tsx:380`, `app/event/[id].tsx:414`, `app/event/[id].tsx:448`, `lib/db.ts:1210`, `lib/db.ts:1852`, `lib/db.ts:2019`, `lib/db.ts:1424`

**Claim:** All six columns getMealForEvent returns (food_item_id, intake_rating, food_brand, food_product_name, food_type, food_format) are already selected by getEventById through the same two joins, yet loadAll awaits getMealForEvent at line 380 after it holds that row; getDoseForEvent at line 414 adds only drug_strength to what the row carries for this screen, and getEventSource at line 448 reads one more column of the same events row.

**Who meets it:** An owner opens a meal and the date draws first, then the food name a few frames later.

**Evidence:** Command: `grep -n "getMealForEvent\|getEventSource\|getDoseForEvent" app/event/[id].tsx` gives lines 20-22 (imports), `380: const meal = await getMealForEvent(id);`, `414: const d = await getDoseForEvent(id);`, `448: getEventSource(id).then(setOccurredAtSource).catch(() => {});`. lib/db.ts:1217-1218 (getEventById SELECT): `m.food_item_id, m.quantity, m.intake_rating, f.brand AS food_brand, f.product_name AS food_product_name, f.food_type, f.format AS food_format` with `LEFT JOIN meals m ON m.event_id = e.id LEFT JOIN food_items_cache f ON f.id = m.food_item_id`. lib/db.ts:1868-1873 (getMealForEvent): `SELECT m.food_item_id, m.intake_rating, f.brand AS food_brand, f.product_name AS food_product_name, f.food_type, f.format AS food_format FROM meals m LEFT JOIN food_items_cache f ON f.id = m.food_item_id WHERE m.event_id = ?`. getEventById also selects `ma.medication_item_id, ma.adherence, ma.how_given` and `mi.generic_name AS drug_generic_name, mi.brand_name AS drug_brand_name` (1221, 1225); the screen uses those plus `drug_strength` from getDoseForEvent (416-429). getEventSource (1424-1432) is `SELECT occurred_at_source FROM events WHERE id = ?`. The reads are awaited one after another, so a meal open is four sequential reads where two would do, a dose open six where four would do, on every focus. The sibling screen reads in parallel instead: app/edit-event.tsx:350, 386 and 451 push the same three reads into one `core` array. Round trip times were not measured.

**The refuter's proof:** `node /tmp/claude-0/s/045139126834/scratchpad/audit/refute/prf3_03.js` (parses the SQL in lib/db.ts) -> all six getMealForEvent columns `[in getEventById]`; `getEventById has the same two joins: true`; getDoseForEvent: medication_id, dose_amount and drug_strength `[NOT in getEventById]`; `fields of the dose row the screen reads: d.drug_generic_name, d.drug_brand_name, d.drug_strength, d.medication_item_id, d.adherence, d.how_given`; `getEventById selects occurred_at_source: false`. `grep -n` -> the three follow-up reads are awaited at [id].tsx:380, :414, :448 after :341.

**The refuter said:** Could not disprove it. Of the fields the screen uses, only drug_strength and occurred_at_source are not already on the row getEventById returned. One nuance for a fix: the screen uses `if (meal)` / `if (d)` to tell 'no child row' from 'child row with nulls', which the joined row cannot say without one more selected column.

**Fix:** Fill the fields from the first read and add two columns to it. Risk: low.

### PRF2-2-06 · The call screen reads the whole visit twice before drawing

tidiness · reproduced · harm none · felt by nobody · small payoff · small effort · read from code · lens perf · `AfterVisitRoute / loadReopen`

**Where:** `app/vet-visits/after.tsx:204`, `app/vet-visits/after.tsx:451`, `lib/vetVisits.ts:1128`

**Claim:** AfterVisitRoute calls readVetVisitDetail(visitId) only to learn the visit's channel (after.tsx:204), and the ContactAfterScreen it then mounts calls readVetVisitDetail for the same id again in loadReopen (after.tsx:451) before clearing its spinner.

**Who meets it:** Nobody could say.

**Evidence:** Read, after.tsx 201-215: `readVetVisitDetail(visitId).then((detail) => { if (live) setVerdict(detail && isRemoteChannel(channelOf(detail.visit.channel)) ? 'contact' : 'page'); })`; the route draws an empty frame while 'reading' (220-226, comment 'One local read, over in a frame'). 449-451: `const [detail, booking] = await Promise.all([readVetVisitDetail(id), readAppointmentForVisit(id)...` and the screen shows WhorlSpinner while loading (1559-1562). Command: `awk 'NR>=1128 && NR<=1211 && /await /' lib/vetVisits.ts` -> awaits at lines 1131, 1138, 1146, 1159, 1175, 1184, 1196: readVetVisitDetail is five serial SQLite queries plus up to two conditional ones, so the screen runs ten to fourteen local queries where the first pass needs one column of one row. All local, so the cost is small; this is tidy-up, not a wait a person will name.

**The refuter's proof:** Same scratch file: `readVetVisitDetail calls by the time Done is on screen: 2 [["v-sep"],["v-sep"]]` (Tests: 2 passed). `grep -n readVetVisitDetail app/vet-visits/after.tsx` -> :204 (route, channel only) and :451 (loadReopen), plus two later write-path reads.

**The refuter said:** Could not disprove it. The route reads the full visit detail to learn its channel and the screen it mounts reads the same id again. Both are local SQLite reads (lib/vetVisits.ts:1128), so the cost is small; the route's own comment calls the first 'one local read, over in a frame'.

**Fix:** Read one column for the route check, or hand the result on. Risk: low.

### PRF3-3-04 · The record screen requests two photo links it will not use

tidiness · reproduced · harm none · felt by nobody · small payoff · small effort · read from code · lens perf · `EventDetailScreen.loadAll`

**Where:** `app/event/[id].tsx:349`, `app/event/[id].tsx:370`, `app/event/[id].tsx:371`, `lib/eventPhoto.ts:96`

**Claim:** loadAll fires both getSignedUrl calls at lines 370-371 whenever an attachment row exists, including when usableLocalUri (lines 349-350) names a file that exists and resolveEventPhotoDisplay therefore returns the local file whatever the two URLs are.

**Who meets it:** Nobody could say.

**Evidence:** app/event/[id].tsx:349-351 computes `usableLocalUri` and stores it; lines 370-371 then run unconditionally inside `if (att) {`: `getSignedUrl('nyx-event-attachments', att.storage_path, SIGNED_URL_TTL_SEC, EVENT_PHOTO_TRANSFORM).then(setRemoteUrl)…` and the same without the transform `.then(setRemoteUrlFull)`. The comment directly above (365) says "Fall back to a signed URL when the local file isn't on this device", which the code does not test. lib/eventPhoto.ts:96: `const photoUri = localUri ?? remoteBest;` so a local file always wins, and the hero's onError (975-981) only acts when `photoUri === remoteUrl`, so the URLs are not a fallback for a local file either. lib/storage.ts:292-305 shows getSignedUrl is a fresh `createSignedUrl` request each call with no cache. Each answer is a new string, so each sets state and re-renders the whole screen and its children (VomitAnalysisSection, IntakeQuestion and CallAnswers are plain functions, not memoised: `grep -n "React.memo\|memo("` over those files returns nothing). Two more writes after first paint also change nothing visible in the usual case: occurredAtSource starts at 'manual' (225) and moves to 'now' for a tap-logged event (448), and savedCopiesWithPhoto moves from null to a number (204-206). loadAll runs on every focus (456), so the two requests repeat on each return to the record. No request or render was timed.

**The refuter's proof:** Same scratch file as PRF3-3-01, local file present: `open: getSignedUrl calls= 2 | hero uri= file:///docs/incident.jpg` then `one refocus later: getSignedUrl calls= 4 | hero uri= file:///docs/incident.jpg` (Tests: 2 passed of the photo tests).

**The refuter said:** Could not disprove it. Two signed-URL requests go out on every load and every refocus while the hero keeps drawing the local file; resolveEventPhotoDisplay prefers localUri whatever the URLs are (lib/eventPhoto.ts:97).

**Fix:** Request links only when the photo is not on the phone. Risk: low.

### PRF3-3-05 · A hidden meal card keeps redrawing behind every screen

tidiness · reproduced · harm none · felt by nobody · small payoff · small effort · read from code · lens perf · `MealCompletionCard`

**Where:** `components/ui/MealCompletionCard.tsx:228`, `components/ui/MealCompletionCard.tsx:232`, `components/ui/MealCompletionCard.tsx:233`, `components/ui/MealCompletionCard.tsx:235`, `components/ui/MealCompletionCard.tsx:762`, `store/momentStore.ts:888`, `app/_layout.tsx:539`

**Claim:** MealCompletionCard calls useMomentStore(), useEventStore() and usePetStore() with no selector and usePathname(), so it re-renders on any write to those three stores and on every route change, and because hide() only sets visible false and leaves payload in place, the early return at line 762 stops firing after the first meal logged in a session and the whole hidden card tree is reconciled each time.

**Who meets it:** Nobody could say.

**Evidence:** components/ui/MealCompletionCard.tsx:228-235: `} = useMomentStore(); const { patchInToday } = useEventStore(); const { pets } = usePetStore(); … const pathname = usePathname();`. Line 762: `if (!payload || payload.kind !== 'meal') return null;`. store/momentStore.ts:888-892: `hide: () => { clearTimers(); … set({ visible: false, incoming: null }); }`, and the timed hide at 700 is `set({ visible: false });`; no path sets payload back to null (`grep -n "payload: null" store/momentStore.ts` returns only the initial state at 870). app/_layout.tsx:539 mounts `<MealCompletionCard />` at the root, beside the two sibling cards that carry the same three lines (MedicationCompletionCard.tsx:79-81, NamedCompletionCard.tsx:111-113). hooks/useEvents.ts:42-44 writes the event store twice per Today read (`setTodayEvents(events); setTodayRead(…)`), each a new object. patchInToday is a stable action and needs no subscription at all. Class size, by command: `grep -rnaE "use(Moment|Event|Pet)Store\(\)" --include=*.tsx --include=*.ts app components hooks | grep -v "\.test\." | wc -l` gives 47, two of them at app/event/[id].tsx:185-186. package.json pins zustand ^5.0.13, where a hook call with no selector returns the whole state. The cost of one such re-render was not measured, and I cannot name a moment an owner would notice it.

**The refuter's proof:** Scratch test on the repo's MealCompletionCard harness with a React Profiler around the card: `.../refute/t/prf3_05.test.tsx` -> `no meal logged yet: tree= null | renders from 1 Today reload + 1 pet-store write= 2` / `after a meal and hide(): visible= false | payload kept= true meal | hidden tree length (chars of JSON)= 9925` / `hidden card: renders from 1 Today reload= 1 | from 1 pet-store write that changes no pet= 1`. `grep -n` -> MealCompletionCard.tsx:231-235 `useMomentStore()`, `useEventStore()`, `usePetStore()`, `usePathname()`; store/momentStore.ts:888-891 hide() sets only visible and incoming.

**The refuter said:** Could not disprove it. After one meal the hidden card keeps a full tree mounted and re-renders it on a Today reload and on a pet-store write that changes no pet. Two limits: the route-change half was not reproduced (the harness pins usePathname), and the early return at :762 comes back whenever a different kind of moment (named, medication) replaces the meal payload, so 'after the first meal in a session' holds only until then.

**Fix:** Select only the values each card needs. Risk: low.

### PRF1-05 · A skipped sync still triggers an app-wide re-read

tidiness · reproduced · harm none · felt by nobody · small payoff · small effort · read from code · lens perf · `useSync / runSync`

**Where:** `hooks/useSync.ts:106`, `hooks/useSync.ts:167`, `lib/sync.ts:6368`, `app/_layout.tsx:313`, `app/_layout.tsx:424`

**Claim:** runSync bumps hydrationTick in its `finally` (hooks/useSync.ts:106-112) even when syncNow returned at once because another cycle was in flight (lib/sync.ts:6368), and the effect that starts it is keyed on the session object (hooks/useSync.ts:167), which a cold start writes twice with two different objects (app/_layout.tsx:313 and :424) and every token refresh writes again.

**Who meets it:** Nobody could say.

**Evidence:** lib/sync.ts:6367-6368 `export async function syncNow(): Promise<void> { if (syncCycleInFlight) return;`. hooks/useSync.ts:104-112: `await cycle()` then `finally { bumpHydrationTick(); }` with no check that a cycle ran. Two distinct session objects per cold start: auth-js 2.105.4 `__loadSession` (node_modules/@supabase/auth-js/dist/main/GoTrueClient.js:2334) re-reads storage on each call, once for getSession (app/_layout.tsx:217 -> setSession at :313) and once for `_emitInitialSession` (GoTrueClient.js:3416-3423 -> setSession at :424); store/authStore.ts `setSession: (session) => set({ session, user: session?.user ?? null })` stores whichever it is handed. Returning to the foreground after the token expired fires both the listener at hooks/useSync.ts:142-147 and a re-run of the effect. What a tick costs: `grep -rn "useSyncStore((s[t]*) => s[t]*\.hydrationTick)" --include=*.ts --include=*.tsx app components hooks lib | grep -v "\.test\." | wc -l` -> 26 subscribers, each a local re-read (Home's Today read at app/(tabs)/index.tsx:253-255, the FAB's recent foods at components/log/FAB.tsx:1030, useDietTrial, three notification reconciles). hooks/usePet.ts:190 is keyed on the `user` object the same way and refetches the pet list (3 requests) per new session. The sibling hook already made the other choice and says why: hooks/useSyncTimezone.ts:17-20 "keys the effect on the user id, NOT the session object ... re-running on every refresh would be pure churn".

**The refuter's proof:** Scratch test on the repo's useSync harness with syncNow mocked to behave like lib/sync.ts:6368 (a call during a running cycle returns at once): `.../refute/t/prf1_usesync.test.ts` -> `after cold-start run #1 (cycle still in flight): cycles= 1 hydrationTick= 0` / `after a 2nd session object (cycle #1 STILL in flight): cycles= 1 syncNow calls= 2 hydrationTick= 1` / `after cycle #1 settles: hydrationTick= 2`. Session identity: `node /tmp/claude-0/s/045139126834/scratchpad/audit/refute/authident.js` (auth-js GoTrueClient over a stored session) -> `same object identity (getSession result === INITIAL_SESSION payload): false`.

**The refuter said:** Could not disprove it. syncNow returns Promise<void>, so runSync cannot tell a skipped cycle from a finished one and bumps the tick either way; a second session object for the same user re-runs the effect and fires a second trigger. app/_layout.tsx's listener has no event filter before setSession at :424, so INITIAL_SESSION and TOKEN_REFRESHED both write a new object. The cost is an extra app-wide re-read, not a wrong one.

**Fix:** Bump the tick only when a cycle ran; key the effect on the user id. Risk: medium.

### PRF1-07 · Always-on parts of the app redraw on every unrelated change

tidiness · reproduced · harm none · felt by nobody · small payoff · small effort · read from code · lens perf · `RootLayoutTree / FAB / useEvents`

**Where:** `app/_layout.tsx:102`, `app/_layout.tsx:101`, `hooks/useSync.ts:22`, `components/log/FAB.tsx:382`, `hooks/useEvents.ts:17`

**Claim:** RootLayoutTree calls `usePetStore()` with no selector to read `isOnboarded`, which nothing in app/_layout.tsx uses (line 102), and useSync calls `useSyncStore()` with no selector (hooks/useSync.ts:22), so every pet-store or sync-store write re-renders the root Stack and the nine un-memoized overlay hosts rendered beside it.

**Who meets it:** Nobody could say.

**Evidence:** `grep -n "isOnboarded" app/_layout.tsx` -> line 102 only. `grep -arnE "= use[A-Za-z]+Store\(\);" --include=*.ts --include=*.tsx app components hooks lib | grep -v "\.test\." | wc -l` -> 65 selector-less subscriptions (33 usePetStore, 13 useAuthStore, 11 useEventStore, 3 useMomentStore, 2 useSyncStore, 2 useOnboardingDraftStore, 1 useSnackbarStore). On the always-mounted path: app/_layout.tsx:101-102, hooks/useSync.ts:21-22, hooks/useWidgetSnapshots.ts:90, hooks/usePet.ts:10-11 (tabs layout), components/log/FAB.tsx:382 (`const { prependEvent } = useEventStore();`, an action that never changes) and :383, hooks/useEvents.ts:16-17 (Home and TodayCard). The hosts are plain functions, none wrapped in memo: the grep for `memo(` over MealCompletionCard, MedicationCompletionCard, NamedCompletionCard, Snackbar, FlightHost, IntakeDoorHost, LogSheetHost, PendingReportKeepsHost, ColdStartOverlay and LayoutColumn returns only their `export function` lines; app.json has no React Compiler entry (`grep -n "experiments\|reactCompiler" app.json` prints nothing). One meal log writes the sync store at least four times (lib/signal.ts:1235 setSignalAcknowledging, :1245 bumpRecordTick, :1115 bumpSignalTick, :1251 or :1272 clearing the flag), each a root re-render; on each the FAB also rebuilds its whole fan (planFan and every pill's element, components/log/FAB.tsx:1286-1607) though the fan is closed.

**The refuter's proof:** `grep -n isOnboarded app/_layout.tsx` -> only line 102 (`const { isOnboarded } = usePetStore();`); `npx tsc --noEmit` is clean (no unused-locals rule). Scratch test `.../refute/t/prf1_07.test.ts` -> `useSync host renders caused by 2 unrelated sync-store writes: 2` and `` `usePetStore()` host renders caused by 2 writes that never touch isOnboarded: 2 ``. `grep -n 'memo(' ` over the nine hosts' files -> no matches; no `reactCompiler`/`experiments` key in app.json and no react-compiler in package.json or babel.config.js.

**The refuter said:** Could not disprove it. The root layout subscribes to the whole pet store for a value it never uses, and useSync (called at _layout.tsx:109) subscribes to the whole sync store, so each write re-renders RootLayoutTree; with no memo and no React Compiler the Stack and the nine hosts beside it re-render with it.

**Fix:** Delete the unused subscription and select only what each needs. Risk: low.

## Review history stored in code comments (1)

Class `history-in-comments`

### HOT1-04 · Over half the report renderer is review history in comments

fix this quarter · reproduced · harm none · felt by you, building · medium payoff · medium effort · measured · lens hot

**Where:** `supabase/functions/generate-report/render.ts:588`, `supabase/functions/generate-report/render.ts:1331`, `supabase/functions/generate-report/render.ts:4707`, `supabase/functions/generate-report/render.ts:13209`

**Claim:** Comment-only lines account for 448,428 of the 832,212 non-newline bytes of render.ts (5,831 of its 13,671 lines).

**Who meets it:** Every session opening the report renderer pays for half a megabyte of review narrative before reaching the code.

**Evidence:** `awk '/^[ \t]*(\/\/|\*|\/\*)/{c+=length($0);cn++;next}{k+=length($0);kn++}END{print c,cn,k,kn}' render.ts` -> `448428 5831 383784 7840` (trailing comments on code lines are not counted, so this is a floor). `grep -ci 'cold read' render.ts` -> 168; `grep -ci adversarial render.ts` -> 115; `grep -c 'disagree\|contradict' render.ts` -> 81; distinct ticket ids (`grep -o 'CUL-[0-9]\+\|B-[0-9]\+' | sort -u | wc -l`) -> 164. Examples read in full: 588-619 (three stacked doc blocks before MARK_KEY_START), 730-749, 1331-1352, 1442-1470, 4707-4738. CLAUDE.md's Tier 1 rule already says the story behind a rule (the incident, the falsification rounds, the measurements) goes in docs/engineering-lessons.md under the convention's pointer; it is written for rule files and has not been applied to this file.

**The refuter's proof:** python count over render.ts: lines starting `//`, `*` or `/*` = 5,831 lines / 448,428 bytes of 832,212 non-newline bytes in 13,671 lines. Block-aware count is 5,967 / 459,727 (adds CSS comments inside STYLE).

**The refuter said:** The comment share reproduces to the byte with the claim's line rule.

**Fix:** Comment-only PRs, one hot function at a time: keep the rule sentence and ticket, move the story to the lessons doc. Risk: medium.

## The same logic hand-copied in several places (19)

Class `duplicate-code`

### HOT4-4 · The one minute duplicate window has an unlinked private copy

fix this quarter · reproduced · harm none · felt by a vet · small payoff · small effort · measured · lens hot · `INCIDENT_RELOG_DEDUP_MS / DEDUP_WINDOW_MS / SAME_MINUTE_WINDOW_MS`

**Where:** `supabase/functions/generate-signal/detection.ts:8024`, `supabase/functions/generate-report/report.ts:273`, `supabase/functions/generate-report/report.ts:100`, `lib/sameMinuteDuplicates.ts:41`

**Claim:** The comment at detection.ts:8020-8023 says the two edge functions 'can't share a module' so `INCIDENT_RELOG_DEDUP_MS = 60_000` is a kept-in-sync mirror of report.ts's `DEDUP_WINDOW_MS`, while report.ts imports from `../generate-signal/detection.ts` (import ending at line 100) and no file outside detection.ts names `INCIDENT_RELOG_DEDUP_MS`.

**Who meets it:** The vet report could count two bloody vomits and Home three if one window is retuned.

**Evidence:** `grep -rn "DEDUP_WINDOW_MS\|INCIDENT_RELOG_DEDUP_MS" --include=*.ts .` -> INCIDENT_RELOG_DEDUP_MS appears only in detection.ts (5094, 8021, 8024, 8029, 8044); report.ts:273 `export const DEDUP_WINDOW_MS = 60_000`; the only equality pin is `lib/sameMinuteDuplicates.test.ts:342: expect(report.DEDUP_WINDOW_MS).toBe(SAME_MINUTE_WINDOW_MS)`, which covers the report and the lib copy, not detection.ts. `grep -n "generate-signal/detection" supabase/functions/generate-report/report.ts` -> `100:} from '../generate-signal/detection.ts'` (an import of about 40 names, lines 57-100). lib/sameMinuteDuplicates.ts:36-37 says it is 'DENO-COMPATIBLE BY CONSTRUCTION: no imports at all'. Three spellings of 60_000 for one question; all equal today.

**The refuter's proof:** detection.ts:8020-8024 `const INCIDENT_RELOG_DEDUP_MS = 60_000` (not exported; uses at 5094, 8029, 8044); report.ts:273 `DEDUP_WINDOW_MS = 60_000`; report.ts:100 already imports from '../generate-signal/detection.ts'.

**The refuter said:** Same 60 s window declared twice with no link.

**Fix:** Import the shared constant in the engine. Risk: low.

### HOT6-6 · The booking column list is typed in nine places

fix this quarter · reproduced · harm none · felt by you, building · small payoff · small effort · measured · lens hot · `VET_APPOINTMENT_PULL_COLUMNS / hydrateVetAppointments`

**Where:** `lib/sync.ts:2857-2859`, `lib/sync.ts:4773-4774`, `lib/sync.ts:2743`, `lib/sync.ts:2914`, `lib/sync.ts:4794-4801`, `lib/sync.ts:4864-4872`, `lib/sync.ts:2769`, `lib/sync.ts:2803`, `lib/sync.ts:4085`

**Claim:** hydrateVetAppointments passes a hand-typed select string at 4773-4774 that is character-for-character the VET_APPOINTMENT_PULL_COLUMNS constant defined at 2857-2859, and the 'server row over local booking' write is spelled out in four separate statements (2743, 2914, 4794, 4864).

**Who meets it:** A session adding one booking field has nine places to edit in one file.

**Evidence:** `grep -n 'notes_draft' lib/sync.ts` -> 2743, 2769, 2803, 2858, 2914, 4085, 4773, 4794/4801, 4864/4872. `sed -n '2857,2859p;4771,4775p' lib/sync.ts` shows the constant ('id, pet_id, scheduled_at, clinic_name, vet_name, reason, questions, notes_draft, ' + 'vet_visit_id, cancelled_at, deleted_at, created_at, updated_at') and the identical literal inside the fetchAllRows call. `grep -n 'VET_APPOINTMENT_PULL_COLUMNS' lib/sync.ts` -> used only at 2708 and 2897, never by hydrateVetAppointments. The lists agree today (cols.py found no drift). Bookings and visits region: 14 commits in 90 days (git log -L1776,2981).

**The refuter's proof:** python string compare of sync.ts 2857-2859 vs 4773-4774 -> identical; the constant is used only at 2708 and 2897; four server-over-local statements (UPDATE 2741, UPDATE 2912, INSERT ON CONFLICT 4793, 4863).

**The refuter said:** The same SQL fragment is written out twice beside a constant meant to hold it.

**Fix:** Use the constant and fold the four writes into one helper. Risk: low.

### HOT9-2 · The timeline query is typed three times

fix this quarter · reproduced · harm none · felt by you, building · small payoff · small effort · measured · lens hot · `getTimeline`

**Where:** `lib/db.ts:1168-1198`, `lib/db.ts:1213-1243`, `lib/historyQueries.ts:478-516`

**Claim:** lib/db.ts lines 1168-1198 (getTimeline) and 1213-1243 (getEventById) are byte-identical 31-line SQL blocks, and lib/historyQueries.ts HISTORY_ROW_SELECT is a third hand-kept copy of the same column list.

**Who meets it:** A session adds a column to the timeline row and the event screen shows nothing for it because only one query changed.

**Evidence:** `diff <(sed -n 1168,1198p lib/db.ts) <(sed -n 1213,1243p lib/db.ts)` -> no output (identical). `git log -L1168,1198:lib/db.ts -s` and `git log -L1213,1243:lib/db.ts -s` each list 12 commits, 11 of them the same commits (4b6bbe083, 3047806c9, 072ff59e5, 6b32afd6e, 4b5711dac, bb7965ed4, aefb96266, ef26a8b19, 157dbc076, 9d4b5b754, 3721eb390), so every change to the row has been made twice by hand. The third copy's own docstring (lib/historyQueries.ts, above line 478) says it is "The `getTimeline` SELECT, column for column, plus the dose's link"; it adds lk.local_day, dose_id, medication_id and has_photo and uses alias rg where db.ts uses rx. `git log -L479,516:lib/historyQueries.ts -s` -> 2 commits (4b6bbe083, a56f059e1), only one of which is in the db.ts list, so the History copy has already missed changes the other two received or received none of them deliberately; nothing says which. `grep -rln "HISTORY_ROW_SELECT\|getEventById" --include=*.test.ts --include=*.test.tsx lib guards app components hooks` returns suites that mock or call the readers; none compares the column lists.

**The refuter's proof:** `diff <(sed -n 1168,1198p lib/db.ts) <(sed -n 1213,1243p lib/db.ts)` -> identical; HISTORY_ROW_SELECT (lib/historyQueries.ts:478-516) is the same list plus three columns. But lib/historyQueries.test.ts:402 'a row says what getTimeline says, column for column' runs both real queries.

**The refuter said:** The copies exist as claimed; the title's 'no test holding the copies together' is contradicted for the History copy.

**Fix:** One shared column list used by all three. Risk: low.

### HOT2-5 · The report keeps a private, different copy of a medication end-date rule

tidiness · reproduced · harm none · felt by nobody · small payoff · small effort · measured · lens hot · `regimenEndIso`

**Where:** `supabase/functions/generate-report/report.ts:4547-4553`, `supabase/functions/generate-signal/pipeline.ts:296-301`, `supabase/functions/generate-report/report.ts:4350`, `supabase/functions/generate-report/report.ts:4478`

**Claim:** report.ts declares a private `regimenEndIso` (4548) that parses `${endedAt}T00:00:00Z`, the exported `regimenEndIso` at generate-signal/pipeline.ts:296 parses `endedAt` bare, and the comment on the private copy says it mirrors generate-signal/index.ts, a file in which that name does not occur.

**Who meets it:** Nobody could say.

**Evidence:** `grep -c "regimenEndIso\|pairedEventIds\|isMedicationVehicle" supabase/functions/generate-signal/index.ts` -> `0`; `grep -n "generate-signal/index.ts" report.ts` -> 4350 ('mirrors generate-signal/index.ts exactly'), 4478 ('the same gate `generate-signal/index.ts` applies'), 4518, 4547. The mapper moved to pipeline.ts in `4aa432e72 2026-09-28 Engines v3 PR-11b: the pure Signal pipeline, extracted from generate-signal (CUL-1267) (#971)`. By reading: on a date-only string the two parses agree; on a timestamp the report's concatenation is unparseable and returns the raw instant, where the pipeline's adds a day. Whether a timestamp can reach it depends on the column type, which I did not check. The `dietTrialActive` gate is the same kind of hand mirror: report.ts:4482-4485 asks `some` active trial whose last day reaches the window end, pipeline.ts:776-783 asks `isTrialRunning` of `rows.activeTrials[0]` only.

**The refuter's proof:** report.ts:4548 private regimenEndIso parses `${endedAt}T00:00:00Z`, comment says '(mirrors generate-signal/index.ts)'; pipeline.ts:296 exported regimenEndIso parses endedAt bare; `grep -c regimenEndIso generate-signal/index.ts` = 0.

**The refuter said:** The mirror comment points at a file that no longer holds the function, and the two bodies differ.

**Fix:** Share one copy from a file both sides already import and fix the comments. Risk: low.

### HOT4-3 · Two eating baseline helpers exist as identical phone and server copies

tidiness · reproduced · harm none · felt by nobody · small payoff · small effort · measured · lens hot · `intakeBaselineReadings, normallyEatenDayMean, NO_GOOD_MEAL_HOURS`

**Where:** `supabase/functions/generate-signal/detection.ts:4294`, `supabase/functions/generate-signal/detection.ts:4352`, `lib/analytics.ts:1274`, `lib/analytics.ts:1327`, `supabase/functions/generate-signal/detection.ts:4471`, `lib/signalCopy.ts:1992`

**Claim:** `intakeBaselineReadings` and `normallyEatenDayMean` in detection.ts (lines 4294-4379) and in lib/analytics.ts (lines 1274-1355) are the same code line for line once comments and semicolons are removed.

**Who meets it:** Nobody could say.

**Evidence:** Command: `sed -n 4294,4379p detection.ts | strip > d_b.code; sed -n 1274,1355p lib/analytics.ts | strip > a_b.code; wc -l; diff` (strip = drop comments, trailing semicolons, blank lines) -> `68 d_b.code`, `68 a_b.code`, `IDENTICAL`. Both copies carry 'Mirrored byte for byte in lib/analytics.ts; the parity suite drives both' (detection.ts:4292, 4350). The same pattern for a constant: `NO_GOOD_MEAL_HOURS = 24` is declared three times (detection.ts:4471, lib/analytics.ts:1171, lib/signalCopy.ts:1992) and `RATES_MEALS_HOURS = 7 * 24` twice (detection.ts:4474, lib/analytics.ts:1172). The reason given for mirroring does not apply to pure code: detection.ts already imports seven pure `lib/` modules (lines 1-113, e.g. `../../../lib/freeFedIntake.ts`), and lib/analytics.ts imports the same lib/freeFedIntake.ts (line 47).

**The refuter's proof:** python normalise (strip comments, semicolons, `export`) of detection.ts 4294-4379 vs lib/analytics.ts 1274-1355 -> 68 lines each, equal = True.

**The refuter said:** The two blocks are the same code.

**Fix:** Move them into one small shared file both import. Risk: low.

### HOT4-5 · The trial card re-types a feeding list a helper already provides

tidiness · reproduced · harm none · felt by nobody · small payoff · small effort · measured · lens hot · `detectTrialResponse vs timingFeedingsOf / timingFreeFedSpansOf`

**Where:** `supabase/functions/generate-signal/detection.ts:7246`, `supabase/functions/generate-signal/detection.ts:6421`, `supabase/functions/generate-signal/detection.ts:6434`

**Claim:** Lines 7246-7255 of detection.ts build `feedings` and `freeFedSpans` inline with the same five-field mapping and the same `classifyArrangements` mapping as `timingFeedingsOf` (6421-6429) and `timingFreeFedSpansOf` (6434-6436), and `detectTrialResponse` calls neither helper.

**Who meets it:** Nobody could say.

**Evidence:** `grep -n "timingFeedingsOf\|timingFreeFedSpansOf" detection.ts` -> `4597`, `4598` (I5), `6421`, `6434` (definitions), `6471`, `6472` (the timing scan). No call inside 7089-7337. The helper's own comment (6417-6420) gives the purpose: 'Shared by ⑤/L1's scan and I5, so the two read one feeding list'. `sed -n 7246,7255p` shows `id: m.id, ms: Date.parse(m.occurredAt), confidence: m.occurredAtConfidence ?? null, intakeRating: m.intakeRating, form: m.foodLabel ?? m.foodType ?? null` and `classifyArrangements(input.feedingArrangements ?? []).map((s) => ({ fromMs: s.fromMs, untilMs: s.untilMs }))`, the same as the helpers. A change to which meal fields the timing lane reads would reach ⑤, L1 and I5 and miss the trial card's timing rows.

**The refuter's proof:** detection.ts 7246-7255 inline mapping inside detectTrialResponse (7089-7337) is identical to timingFeedingsOf (6421) / timingFreeFedSpansOf (6434), which are called only at 4597-4598 and 6471-6472.

**The refuter said:** The helper exists and this site re-writes it inline.

**Fix:** Replace ten lines with two helper calls. Risk: low.

### HOT7-6 · One of two ways to move a visit's date skips a care-answer cleanup

tidiness · reproduced · harm none · felt by nobody · small payoff · small effort · measured · lens hot · `updateVisitDetails`

**Where:** `lib/vetVisits.ts:2627`, `lib/vetVisits.ts:3349`, `lib/vetVisits.ts:3357`, `lib/careAnswers.ts:381`, `app/vet-visits/[id].tsx:484`

**Claim:** updateVisitDetails writes `visited_at` when `patch.visitedAt` is set (lib/vetVisits.ts:2627) and contains no care_acknowledgements statement, while moveVisitDateTakingOff carries its own standing-answer SELECT (3349-3353) and retraction INSERT (3357-3360), the only INSERT into care_acknowledgements outside lib/careAnswers.ts.

**Who meets it:** Nobody could say.

**Evidence:** `grep -rn "INTO care_acknowledgements" --include=*.ts lib app components hooks store | grep -v "\.test\."` -> lib/careAnswers.ts:102, 124, 346 and lib/vetVisits.ts:3357. lib/careAnswers.ts:381-390 (`retractVisitCareAnswers`) already holds the shared 'standing answers on a visit' retraction; the copy at 3349-3361 differs only by `AND a.anchor_on <> ?`. moveVisitDateTakingOff's own docstring calls it 'A stopgap for this one writer. The class (an answer this phone does not hold, and any other writer of a visit's date) is the server's to close; filed from CUL-2817'. Why it is harmless today: `grep -rn "updateVisitDetails("` (non-test) -> app/vet-visits/[id].tsx:484 and :605, app/vet-visits/after.tsx:429 and :1444, lib/visitRecheckActions.ts:24, lib/visitChannel.ts:28; the callers that send `visitedAt` are the contact edit sheet ([id].tsx:480-491, rendered only when `editsAsContact`, line 1338) and the contact after-screen, and a call/text/email holds no care answer (after.tsx ~1306: 'NO CARE ANSWER IS WRITTEN HERE'); the exam page's date edit goes through moveVisitDateTakingOff ([id].tsx:620-627). So the protection is a property of which screens call which function, not of the writer, and the next caller that passes `visitedAt` for an in-clinic visit leaves 'I've seen the vet about this' standing on a day the visit no longer holds, which is the quiet-warning class.

**The refuter's proof:** lib/vetVisits.ts updateVisitDetails 2624-2664 has no care_acknowledgements statement; moveVisitDateTakingOff 3311-3366 has SELECT 3350-3352 and INSERT 3357; other INSERTs only at lib/careAnswers.ts:102/124/346. The date-writing caller app/vet-visits/[id].tsx:484 is a contact's Edit sheet, and contacts hold no care answers.

**The refuter said:** Two date-move paths, one of which skips the answer take-off; the skipping caller only serves records that have no answers.

**Fix:** Have both writers call the one shared retraction. Risk: medium.

### HOT7-5 · The 'longer stretch' rule is typed three times

tidiness · reproduced · harm none · felt by nobody · small payoff · small effort · measured · lens hot · `trialResponseStandingLine`

**Where:** `lib/dietTrialCard.ts:3278`, `lib/signalHomeLine.ts:176`, `supabase/functions/generate-signal/phrasing.ts:681`

**Claim:** The comparison `>= <trial days> * 1.5` that appends ', a longer stretch' to a trial-versus-baseline sentence appears as three independent literals at lib/dietTrialCard.ts:3278, lib/signalHomeLine.ts:176 and supabase/functions/generate-signal/phrasing.ts:681, and no production module exports the threshold or the phrase.

**Who meets it:** Nobody could say.

**Evidence:** `grep -rn "\* 1\.5" --include=*.ts lib supabase/functions | grep -v "\.test\."` -> exactly three lines: lib/dietTrialCard.ts:3278 `const lengthCue = baselineDays >= counts.trialDayNumber * 1.5 ? ', a longer stretch' : '';`, lib/signalHomeLine.ts:176 `const longer = finding.baselineWindowDays >= finding.trialDayNumber * 1.5 ? ', a longer stretch' : '';`, supabase/functions/generate-signal/phrasing.ts:681 `const lengthCue = baselineDays >= trialDays * 1.5 ? ', a longer stretch' : ''`. The three agree today. The pack already shows this boundary is the expensive one (lib/signalCopy.ts and generate-signal change together in 17-26 PRs), and this is the same shape in the trial card: Home's trial strip, Home's Signal line and the server's Signal sentence each decide independently when a longer baseline must be disclosed (rule C-34: a mirrored constant names its source). A change to the factor in one place leaves the Home strip and the Signal card disagreeing about the same finding on one screen, and each file's own tests stay green.

**The refuter's proof:** literals at dietTrialCard.ts:3278, signalHomeLine.ts:176, phrasing.ts:681; no export of the threshold or phrase. But lib/signalHomeLine.test.ts:469-473 compares the cue to the server's templateForFinding for trial days 1-60.

**The refuter said:** The claim text (three hand-typed literals) holds; the title's 'no parity check' is wrong for two of the three.

**Fix:** One shared function called at all three sites. Risk: low.

### HOT9-4 · The trial maths decides 'is this a treat' two ways

tidiness · reproduced · harm none · felt by nobody · small payoff · small effort · measured · lens hot · `computeTrialFacts`

**Where:** `lib/dietTrial.ts:2926-2929`, `lib/dietTrial.ts:3218`, `lib/dietTrial.ts:3354-3358`, `lib/dietTrialFacts.ts:883`, `supabase/functions/generate-report/trial.ts:1928-1969`

**Claim:** Inside computeTrialFacts, loggedDays at line 2927 excludes a feeding by the raw test foodType !== 'treat' while the feeding walk at line 3218 uses isTreatFeeding (component-aware for bowls), so for a bowl whose parent foodType is not the fold of its components the returned coverage and gateCoverage count different days.

**Who meets it:** Nobody could say.

**Evidence:** `deno run --allow-read --no-lock --no-config /tmp/claude-0/s/045139126834/scratchpad/audit/hot/treat_probe.ts` (10 daily bowls, 56-day trial, UTC) printed: `A all-treat bowl, parent type null | isTreatFeeding: true | coverage: {"daysLogged":0,"daysElapsed":10,"fraction":0} | gateCoverage: {"daysLogged":10,"daysElapsed":10,"fraction":1} | interpretability: does_not_support`; `B meal+treat bowl, parent type treat | isTreatFeeding: false | coverage: {"daysLogged":10,...,"fraction":1} | gateCoverage: {"daysLogged":0,...,"fraction":0} | interpretability: does_not_support`; `C all-treat bowl, parent type treat | isTreatFeeding: true | coverage 0 of 10 | gateCoverage 0 of 10`. The comment at 3354-3358 says the two readings "cannot disagree about what a logged day IS"; cases A and B show they can. It is latent today: both shipped adapters pre-fold the parent type through bowlFoodType (lib/dietTrialFacts.ts:883 feedingOfBowl; generate-report's toTrialFeeding, trial.ts:1928-1969; bowlFoodType is identical in lib/mealBowls.ts:129-133 and supabase/functions/_shared/mealBowl.ts:130-134 and parity-pinned in lib/mealBowls.test.ts), so production hands over shape C, where the two agree. The predicate's correctness therefore rests on every future caller remembering to pre-fold, which nothing in the predicate's input type says. In the probe the verdict stayed does_not_support in all three cases, so no reassuring sentence was produced.

**The refuter's proof:** scratch hot94.test.ts: parent 'treat' with components [meal, treat] -> daysLogged 1 vs gateCoverage 0; parent 'meal' with [treat, treat] -> 0 vs 1. Both production builders set the parent to bowlFoodType(components) (lib/dietTrialFacts.ts:883; generate-report/index.ts:602), which is 'treat' only when every component is.

**The refuter said:** The two treat tests disagree on a synthetic bowl, but no current caller can build that bowl.

**Fix:** Use the one treat test in both places and add two test cases. Risk: low.

### HOT9-5 · The eating scale has a private copy that outlived its reason

tidiness · reproduced · harm none · felt by nobody · small payoff · small effort · measured · lens hot · `INTAKE_SCORE`

**Where:** `lib/dietTrial.ts:2406-2427`, `lib/intakeEvidence.ts:27-35`, `lib/analytics.ts:48-50`, `supabase/functions/generate-signal/detection.ts:334`, `supabase/functions/ask/tools.ts:110-118`

**Claim:** lib/dietTrial.ts declares module-private INTAKE_SCORE and FINISHED_SCORE at lines 2419-2427 although lib/intakeEvidence.ts exports the same two constants from a file with no expo-sqlite dependency that an Edge Function already imports.

**Who meets it:** Nobody could say.

**Evidence:** The docstring at 2406-2418 gives the reason for the copy as lib/analytics.ts pulling expo-sqlite and says the two are "module-private in `analytics.ts`, so no test can compare them". `sed -n 27,35p lib/intakeEvidence.ts` -> `export const INTAKE_SCORE ... refused: 0, picked: 1, some: 2, most: 3, all: 4` and `export const FINISHED_SCORE = 3;`. lib/intakeEvidence.ts imports only ./freeFedIntake.ts; supabase/functions/generate-report/report.ts:128 already imports it; it was created by commit 358367a9d, 2026-10-10 (#1140); lib/analytics.ts:48-50 now imports the constants from it. `grep -n intakeEvidence lib/dietTrial.ts lib/dietTrial.test.ts` -> no match, so the copy is not pinned to the source. The values are equal today. Further private copies of the same table outside my slice: generate-signal/detection.ts:334, ask/tools.ts:110 and :118, generate-signal/summary.ts:75. These ordinals decide "finished" for the refusal lane, which is a safety read (intake is not preference), so a future change to the scale in one place would move the trial's refusal counts apart from the Signal's without a red test.

**The refuter's proof:** lib/dietTrial.ts:2419-2427 private INTAKE_SCORE / FINISHED_SCORE; lib/intakeEvidence.ts:27-35 exports the same values and imports only './freeFedIntake.ts'; imported by analyze-vomit/context.ts:42 and generate-report/report.ts:128.

**The refuter said:** A private duplicate of an exported table.

**Fix:** Import the shared table; the other copies follow one PR each. Risk: low.

### HOT9-6 · The 'eating again' rule exists twice and is tested nowhere

tidiness · reproduced · harm none · felt by nobody · small payoff · small effort · measured · lens hot · `eatingNowOf`

**Where:** `lib/dietTrial.ts:2701-2709`, `lib/dietTrialCard.ts:1184-1189`

**Claim:** eatingNowOf in lib/dietTrial.ts and isEatingNow in lib/dietTrialCard.ts are two private functions with the same body, and no test file references either name.

**Who meets it:** Nobody could say.

**Evidence:** `sed -n 2706,2709p lib/dietTrial.ts` -> `if (c.recentRated < REFUSAL_MIN_RATED) return false; return c.recentFinished / c.recentRated >= 1 - REFUSAL_SHARE;`. `sed -n 1184,1189p lib/dietTrialCard.ts` -> `if (rated < REFUSAL_MIN_RATED) return false; return finished / rated >= 1 - REFUSAL_SHARE;`. `grep -n "isEatingNow\|eatingNowOf" lib/*.test.ts` -> no match. The comment at 2701-2705 says the rule is "MIRRORED from `isEatingNow`" because "the card imports this file, so the two cannot share one function"; the import direction it cites is exactly the one that permits sharing (the card can call a function exported from dietTrial.ts). Under C-34 a mirrored rule either shares the source or is asserted equal; this one does neither, and it is the rule that decides when a refusal stops being treated as current, so drift would make the card and the report disagree about whether a pet is eating again.

**The refuter's proof:** lib/dietTrial.ts:2706-2709 eatingNowOf and lib/dietTrialCard.ts:1184-1189 isEatingNow hold the same rule; `grep -rnw "eatingNowOf\|isEatingNow" --include=*.test.ts*` -> none.

**The refuter said:** Two copies, neither tested.

**Fix:** Export one function, call it from both, test its boundaries. Risk: low.

### HOT5-8 · The AI usage limit check is copied into four functions

tidiness · reproduced · harm none · felt by nobody · small payoff · small effort · measured · lens hot · `resolveGateState`

**Where:** `supabase/functions/generate-signal/index.ts:434`, `supabase/functions/extract-food-from-photo/index.ts:404`, `supabase/functions/extract-medication-from-photo/index.ts:359`, `supabase/functions/_shared/incident-analysis.ts:1571`, `docs/monetization-and-throttling-requirements.md:527`

**Claim:** resolveGateState, resolveFlagValue and resolveCaps exist as four byte-identical copies (generate-signal/index.ts:434-459, extract-food-from-photo/index.ts:404, extract-medication-from-photo/index.ts:359, _shared/incident-analysis.ts:1571), kept apart by ruling S6 at docs/monetization-and-throttling-requirements.md:527, whose stated reason is that functions have no _shared/ module.

**Who meets it:** Nobody could say.

**Evidence:** The rule: S6, doc dated 2026-07-12: 'Functions have no `_shared/` module today (copy-paste convention ...); keep the shape identical per-function and note consolidation as future refactor rather than inventing `_shared/` mid-track'. It protected the monetization track from inventing shared infrastructure mid-build. What it could not have known: `_shared/` was created five days later (`git log --diff-filter=A -- supabase/functions/_shared/ | tail -1` -> 2026-07-17, B-247 PR 2) and now holds 16 non-test modules, one of which carries a copy itself. Comment-stripped diffs of the function bodies (scratch files gs.txt, ef.txt, em.txt, ia.txt in /tmp/claude-0/s/045139126834/scratchpad/audit/hot/): generate-signal vs extract-food and vs extract-medication differ by one trailing blank line; vs _shared/incident-analysis.ts the three functions are identical and only computeResetsAt is absent from that range. So no drift yet. index.ts:403-405 still cites S6 as the reason. generate-signal's own cap route (resolveCapRoute, 556) has since diverged on purpose and would stay local.

**The refuter's proof:** md5 of function bodies: resolveGateState 5a45c5ac38, resolveFlagValue 11e479a278, resolveCaps 07c2c9d150, identical across generate-signal/index.ts (434/446/450), extract-food-from-photo/index.ts (404/419/427), extract-medication-from-photo/index.ts (359/371/375), _shared/incident-analysis.ts (1571/1583/1587); docs/monetization-and-throttling-requirements.md:527 says there is no _shared module, which now exists.

**The refuter said:** Four byte-identical copies.

**Fix:** Move the three pure helpers into one shared file; a better-than-the-rule brief for the 2026-07-12 copy rule. Risk: low.

### HOT11-7 · The Pet tab has three hand copies of its deep-link handling

tidiness · reproduced · harm none · felt by nobody · small payoff · small effort · measured · lens hot · `pendingFocusRef / pendingStartTrialRef / pendingWidgetTrialRef`

**Where:** `app/(tabs)/profile.tsx:370`, `app/(tabs)/profile.tsx:505`, `app/(tabs)/profile.tsx:538`

**Claim:** profile.tsx holds three copies of the one-shot route-param protocol (a pending ref, an applied-`ts` ref, a tick state, a parse effect and a consume effect) at lines 370-389, 505-530 and 538-564, each with its own copy of the live-pet check (lines 435, 523 and 558).

**Who meets it:** Nobody could say.

**Evidence:** `grep -rn "applied[A-Za-z]*TsRef = useRef" app components hooks | grep -v test` -> profile.tsx:375, 506, 539 and nowhere else. `grep -n "live.pets.some" "app/(tabs)/profile.tsx"` -> 435, 523, 558, the same expression three times. Each copy re-states the two subtle parts .claude/rules/ui.md C-22 exists for: the `undefined` versus `null` seed (375, 506, 539) and consume-before-side-effect (467, 528, 562). The three doors arrived in three PRs (CUL-170, CUL-1300, CUL-1302), and a fourth link into this tab would copy about thirty lines again. All three behave correctly today (see held).

**The refuter's proof:** profile.tsx 370-389 (pendingFocusRef, appliedFocusTsRef, focusRequestTick, parse effect), 505-530 (pendingStartTrialRef, appliedStartTrialTsRef, startTrialRequestTick, parse and consume effects), 538-564 (pendingWidgetTrialRef, appliedWidgetTrialTsRef, widgetTrialRequestTick, parse and consume effects); the live-pet test `!live.pets.some(...) || live.activePet?.id !== ...petId` at 435, 523, 558.

**The refuter said:** Three copies of the same five-part protocol with the same check, read at the named lines.

**Fix:** One small shared hook; each door keeps its own action. Risk: medium.

### HOT1-06 · Day arithmetic is written four times with four failure answers

tidiness · reproduced · harm none · felt by nobody · small payoff · small effort · read from code · lens hot · `daysBetweenDayKeys / daysBetweenKeys / daysBetween / addDays`

**Where:** `supabase/functions/generate-report/render.ts:1817`, `supabase/functions/generate-report/render.ts:3876`, `supabase/functions/generate-report/render.ts:2812`, `supabase/functions/generate-report/render.ts:11186`, `supabase/functions/generate-report/v2Predicates.ts:62`, `supabase/functions/generate-report/documentV2.ts:355`, `supabase/functions/generate-report/documentV2.ts:351`, `supabase/functions/generate-report/backSheetsV2.ts:254`

**Claim:** The whole-day difference between two YYYY-MM-DD keys is implemented at render.ts:1817, render.ts:3876, v2Predicates.ts:62 and documentV2.ts:355, and for an unparseable key the four return +Infinity, null, NaN and NaN respectively.

**Who meets it:** Nobody could say.

**Evidence:** render.ts:1817-1822 `if (Number.isNaN(a) || Number.isNaN(b)) return Number.POSITIVE_INFINITY`; render.ts:3876-3880 `return Number.isFinite(a) && Number.isFinite(b) ? Math.round(...) : null`; v2Predicates.ts:62-64 and documentV2.ts:355-357 `return Math.round((Date.parse(...) - Date.parse(...)) / MS_PER_DAY)` with no check. Shifting a key by days: render.ts:1825-1829 returns null on a bad key, while documentV2.ts:351-353 and backSheetsV2.ts:254-257 call toISOString() on an invalid Date, which throws. dayKeyOfIndex is declared at render.ts:11186, again as a local at :2812, and written inline at :2825. `grep -n '86_400_000' render.ts` -> 6 lines (1821, 1828, 2812, 2825, 3879, 11187). The keys come from the snapshot builder, so no bad key is expected today; the cost is that the next caller picks a copy by proximity and inherits its failure value.

**The refuter's proof:** render.ts:1817 daysBetweenDayKeys, render.ts:3876 daysBetweenKeys, v2Predicates.ts:62 and documentV2.ts:355 daysBetween. Bodies copied to scratch dk.mjs and run with node: bad input -> `Infinity null NaN NaN`; good input -> `2 2 2 2`.

**The refuter said:** Four copies of the same day-difference helper with three different bad-input results.

**Fix:** Keep one helper and import it in the other three files. Risk: low.

### HOT6-9 · An insert loop and a trigger check each exist twice in sync

tidiness · reproduced · harm none · felt by nobody · small payoff · small effort · read from code · lens hot · `drainCareAcknowledgementsQueue / insertQueuedRows / visitRecheckFlagLive`

**Where:** `lib/sync.ts:5875-5903`, `lib/sync.ts:5957-5987`, `lib/sync.ts:2005-2017`, `lib/sync.ts:2028-2040`

**Claim:** The care-acknowledgement drain's per-row insert loop (5875-5903) handles the same five outcomes (landed, duplicate treated as landed, refused parent, failure policy, stale epoch) as insertQueuedRows (5957-5987), which the vet-call and follow-up drains share, and visitRecheckFlagLive (2028-2040) repeats the sqlite_master probe that visitTriggersAllPresent (2005-2017) already wraps.

**Who meets it:** Nobody could say.

**Evidence:** Read both ranges. insertQueuedRows is typed `table: CallQueueTable` (5958), which is why the care-acknowledgement drain, written first, could not call it. The two loops agree today; a change to how a duplicate insert is treated (23505 as landed) now has two places. `sed -n '5871,5878p;5957,5962p' lib/sync.ts` shows the care loop opening `for (const r of rows) { const { data, error } = await supabase.from('care_acknowledgements').insert({` and the shared helper's signature `(table, rows, payload, epoch, mark)`.

**The refuter's proof:** sync.ts care-ack loop 5875-5903 vs insertQueuedRows 5957-5987: same five branches; visitRecheckFlagLive 2028-2040 repeats visitTriggersAllPresent 2005-2017.

**The refuter said:** Two pairs of near-duplicate blocks, read side by side.

**Fix:** Widen the shared helper and call it from both. Risk: low.

### HOT3-4 · Which trial a report is about is ranked by two separate loops

tidiness · reproduced · harm none · felt by nobody · small payoff · small effort · read from code · lens hot · `selectReportTrial / resolveScope rung 2`

**Where:** `supabase/functions/generate-report/trial.ts:1061`, `supabase/functions/generate-report/report.ts:1278`, `supabase/functions/generate-report/trial.ts:1068`

**Claim:** selectReportTrial (trial.ts:1070-1133) and resolveScope's rung 2 (report.ts:1278-1316) each implement the active-first, latest-start, id-tie-break ranking in their own loop with their own day-number helper and their own copy of the ended-trial grace test, and selectReportTrial's `endedGraceDays = 90` default (trial.ts:1068) is a hand-kept mirror of report.ts's TRIAL_ANCHOR_GRACE_DAYS.

**Who meets it:** Nobody could say.

**Evidence:** Both loops carry the instruction in prose: trial.ts:1104-1107 ("The two must rank IDENTICALLY ... gating only one of them is how the pair silently splits again") and report.ts:1270 and 1284 ("RANK EXACTLY AS `selectReportTrial` DOES", "THE TWO MUST RANK IDENTICALLY"); report.ts:1272-1276 records that they diverged once and scored an abandoned trial's feedings against the active trial's list. report.ts:1304 re-types `t.endedAt ?? t.completedAt` although trialEndValue is imported at report.ts:164. `grep -n 'selectReportTrial' trial.test.ts` shows two tests that run both on one input (lines 965, 978) and one example for the active-versus-abandoned case (1802-1814); none walks a set of inputs through both. The helpers differ: `dayNumber` (report.ts:1137) parses only YYYY-MM-DD, trial.ts uses localDayIndexOf. They agree today because both columns are DATE (001_schema.sql:151, 040_diet_trial_lifecycle.sql:114). Both production callers pass the grace explicitly (index.ts:1580, report.ts:5325), so the default is unused.

**The refuter's proof:** trial.ts:1061-1134 selectReportTrial (default `endedGraceDays = 90` at 1068; dayIndexOfValue); report.ts ~1299-1316 resolveScope rung 2 uses dayNumber and `todayNum - endNum > TRIAL_ANCHOR_GRACE_DAYS`; both production callers pass TRIAL_ANCHOR_GRACE_DAYS (index.ts:1580, report.ts:5325); trial.test.ts:985 asserts 90.

**The refuter said:** Two separate implementations of the ended-trial grace rule, held equal only by a shared constant (claim's 1070-1133 is off by a few lines).

**Fix:** One shared ranking function called by both. Risk: low.

### HOT10-10-3 · The photo-read retry routine is written out five times

tidiness · reproduced · harm none · felt by nobody · small payoff · medium effort · measured · lens hot · `WRITE_ATTEMPTS`

**Where:** `supabase/functions/_shared/incident-analysis.ts:2043`, `supabase/functions/_shared/incident-analysis.ts:2547`, `supabase/functions/_shared/incident-analysis.ts:2609`, `supabase/functions/_shared/incident-analysis.ts:2796`, `supabase/functions/_shared/incident-analysis.ts:3056`

**Claim:** incident-analysis.ts contains five separate `for (let attempt = 1; ; attempt++)` loops, each re-implementing the same re-read, ownership re-check, WRITE_ATTEMPTS exhaustion and 'deciding again' steps around a version-held write.

**Who meets it:** Nobody could say.

**Evidence:** `grep -n "for (let attempt = 1; ; attempt++)" supabase/functions/_shared/incident-analysis.ts` gives 2043, 2547, 2609, 2796, 3056. `grep -n "the stored row changed before the write; deciding again"` gives 2120, 2589, 2635, 3011 (four copies of one log line). `grep -n "kept changing"` gives 2119, 2588, 2632, 3010, 3139. `grep -n "Analysis row does not belong to this event"` gives 2123, 2457, 2592, 2638, 2750, 3014. The copies already differ in small, deliberate ways that a reader must re-derive each time: 2123 throws when the re-read is null, 2590-2593 allows null (an insert), 2631-2634 warns instead of throwing on exhaustion, and the catch loop at 3062-3066 re-issues readStoredRow's select inline. The insert-only upsert block (`onConflict: 'event_id', ignoreDuplicates: true`) appears three times (877-882, 981-986, 2613-2619) and `.update({ may_wait: null })` twice (2648, 3160). This is the never-clobber path for a clinical read, and the pack shows the file at 22 changes in 90 days; a change to the protocol (say, a fourth attempt or a new ownership rule) has to be made five times and a miss is silent.

**The refuter's proof:** `grep -n "for (let attempt = 1; ; attempt++)" supabase/functions/_shared/incident-analysis.ts` -> 2043, 2547, 2609, 2796, 3056. Re-read plus analysisRowMatchesEvent at 2121-2123, 2590-2591, 2636-2637, 3012-3013, 3062-3073; `attempt >= WRITE_ATTEMPTS` at 2119, 2588, 2631, 3010; 'deciding again' log at 2120, 2589, 2635, 3011.

**The refuter said:** Five loops exist. Four repeat the protocol step for step; the fifth (3056, the failure write) is a variant with its own exhaustion rule (WRITE_ATTEMPTS * 2, content-held) and no 'deciding again' log.

**Fix:** One helper, with the three simple loops moved first; needs the adversarial pass. Risk: medium.

### DED1-06 · The bottom sheet is hand-built in 23 files with three handle widths

tidiness · reproduced · harm none · felt by nobody · small payoff · medium effort · measured · lens dead · `SheetShell / styles.grabber`

**Where:** `components/vetfiles/SheetShell.tsx:62`, `components/vetvisits/VisitSheet.tsx:426`, `components/ui/ScopeMenu.tsx:352`, `components/profile/TrialManageSheet.tsx:244`, `components/log/IntakeFirstMealSheet.tsx:487`, `app/mix.tsx:312`

**Claim:** Twenty-three non-test .tsx files under components/ and app/ each define their own `grabber: {` style together with a scrim or backdrop style.

**Who meets it:** Nobody could say.

**Evidence:** `grep -rl 'grabber: {' components app --include=*.tsx | grep -v '\.test\.' | wc -l` -> 23; piping that list to `xargs grep -lE 'scrim: |backdrop: ' | wc -l` -> 23; `xargs grep -l '<Modal' | wc -l` -> 21. Drift: `grep -rh -A2 "grabber: {" components app --include=*.tsx | grep -E "width" | sort | uniq -c` -> 5 x `width: 34`, 12 x `width: 36`, 6 x `width: theme.space4` (32, constants/theme.ts:369). A shared shell exists, components/vetfiles/SheetShell.tsx, whose own comment (lines 20-22) says it was extracted because 'a third hand-rolled copy is where the scrim opacity and the grabber width start drifting apart'; `grep -rln "SheetShell" components app | grep -v test` -> 5 users (three vetfiles sheets, reportV2/SendSheet, log/EventTypeSheet), and two of those still define their own grabber. jscpd's sheet clones are this: VisitSheet.tsx 410-449 repeats in QuestionSheet, BookingMenuSheet, LinkSheetFrame and VetAddSheet (40, 39, 26, 25 lines). .claude/rules/ui.md says a pattern moves to components/ui/ on its second use. Whole-repo copy rate is low: jscpd 0.4%, 927 lines, longest clone 57.

**The refuter's proof:** $ grep -rlaE "^\s*grabber: \{" components app --include='*.tsx' | grep -vE '\.test\.tsx$' | wc -l
23
$ for each of those: grep -qaE "^\s*(scrim|backdrop)[A-Za-z]*: \{"  -> 23 of 23 have one
Grabber width per file:
34: app/mix.tsx, food/TrialContaminantSheet, home/LookEmergencySheet, log/ComboDoseConfirmSheet, log/IntakeFirstMealSheet
36: log/EventTypeSheet, pet/PetSwitcherSheet, profile/AddTrialFoodSheet, profile/ExposureReasonSheet, profile/TrialManageSheet, profile/TrialProteinCorrectionSheet, report/RangeCalendarSheet, reportV2/SendSheet, ui/ScopeMenu, vetfiles/SheetShell, vetvisits/AddQuestionSheet, vetvisits/BookVisitSheet
theme.space4: report/PhotoLeaveOutSheet, vetvisits/BookingMenuSheet, LinkSheetFrame, QuestionSheet, VetAddSheet, VisitSheet
$ grep space4 constants/theme.ts
constants/theme.ts:369:  space4: 32,

**The refuter said:** Tried to find a shared sheet component the 23 delegate to, or a lower real count; exactly 23 non-test .tsx files under components/ and app/ declare their own grabber style, and every one also declares its own scrim or backdrop style. The title's three widths also hold: 34 in 5 files, 36 in 12, and theme.space4 (32) in 6. A looser search for differently named grabbers (grabberX, handle, dragHandle) found the same 23 files, so none is hidden under another name. Duplication and a 2 to 4 point visual drift; no data or warning effect.

**Fix:** Promote the existing shared sheet and convert sheets as they are next touched. Risk: low.

### HOT11-6 · Applying a trial verdict is written twice; one copy skips a check

tidiness · reproduced · harm none · felt by nobody · small payoff · medium effort · read from code · lens hot · `applyTrialVerdict / handleExtendTrial / applyPlan`

**Where:** `app/vet-visits/after.tsx:946`, `app/vet-visits/after.tsx:1068`, `lib/visitDaySave.ts:187`

**Claim:** `applyTrialVerdict` and `handleExtendTrial` in after.tsx (946-1118) repeat the link-then-end-or-extend sequence that `applyPlan` in lib/visitDaySave.ts (187-240) holds, and only `applyPlan` checks that the chosen trial is still the pet's running trial before linking it (lines 195-197).

**Who meets it:** Nobody could say.

**Evidence:** lib/visitDaySave.ts:34-36 says its order 'IS THE SHIPPED ONE (app/vet-visits/after.tsx)', and 42-47 records the adversarial pass that added `if (running?.id !== plan.trialId)` because 'an ended trial this visit never discussed must not gain' the link. after.tsx:980 and :1073 call `linkTrialToVisit(trial.id, id)` on the trial held in component state; `linkFirstIfClaimed` (lib/vetVisits.ts:2785-2800) checks only that the item is untied and the claim rule allows it, not that the trial is running. `grep -rn "linkTrialToVisit\|extendTrial(\|endActiveTrial(" app components lib hooks | grep -v test` shows the two hosts: after.tsx (980, 985, 1073, 1076) and lib/visitDaySave.ts (201, 213, 221, 229). The window is small (the screen re-reads its plan on every focus), which is why nobody is named.

**The refuter's proof:** after.tsx applyTrialVerdict (946) calls linkTrialToVisit at 980 then endActiveTrial at 985; handleExtendTrial (1068) calls linkTrialToVisit at 1073 then extendTrial at 1076; no getActiveTrialForPet call between 946 and 1118 (only at 378 and 1509). lib/visitDaySave.ts:187-240 applyPlan: `const running = await getActiveTrialForPet(petId); if (running?.id !== plan.trialId)` at 195-196 before linkTrialToVisit.

**The refuter said:** The same link-then-end-or-extend sequence is written twice and only the lib copy re-checks the running trial first; the screen copy relies on the writers' own refusals.

**Fix:** Have the screen call the shared function. Risk: medium.

## Code no screen or caller reaches (9)

Class `dead-code`

### HOT8-5 · A 124 line chart model has had no screen since August

fix this quarter · reproduced · harm none · felt by you, building · small payoff · small effort · measured · lens hot · `postprandialDistributionModel, hasRealTimings, timingUnreliable, postprandialPos, assignJitterRows`

**Where:** `lib/signalCopy.ts:1576`, `lib/signalCopy.ts:1632`, `lib/signalCopy.ts:1673`, `lib/patternsTiming.ts:207`, `lib/signalCopy.ts:3144`

**Claim:** postprandialDistributionModel, hasRealTimings, timingUnreliable and postprandialPos (lib/signalCopy.ts:1576-1699) are referenced by no file other than lib/signalCopy.test.ts, and no non-test file under supabase/functions writes the eligibleMinutes field they read.

**Who meets it:** Every session in this file reads and keeps green a chart no screen draws.

**Evidence:** `git grep -n -w postprandialDistributionModel -- '*.ts' '*.tsx' | grep -v '^lib/signalCopy.ts'` -> 12 lines, all lib/signalCopy.test.ts; the same search for hasRealTimings (5), timingUnreliable (7) and postprandialPos (13) returns only that test file. `git grep -n -w eligibleMinutes` -> lib/signal.ts, lib/signalCopy.ts and three test files; no producer. The block landed as 'PR 1' of two: `git log -S'export function postprandialDistributionModel' -- lib/signalCopy.ts` -> d6621bcbb 2026-08-13 'Post-prandial timing receipt (Option A): decision, requirements + geometry core (PR 1)'; docs/nyx-postprandial-receipt-requirements.md:129 still lists 'PR 2 — renderer'. Its private assignJitterRows (1632, gap 0.03) is the body of the exported one at lib/patternsTiming.ts:207 (gap 0.028): `diff` of the two bodies with the constant name normalised -> identical. patternsTiming.ts says of exactly this, above line 207: 'A second copy would be a second collision gap to keep in step.' Also dead: chronicityLastEpisodeFallbackIso (3144) -> `git grep -n -w` finds only its definition and one session record.

**The refuter's proof:** grep: the four names appear only in lib/signalCopy.ts and lib/signalCopy.test.ts; `eligibleMinutes` is written by no non-test file under supabase/functions (typed at lib/signal.ts:457, read in signalCopy.ts).

**The refuter said:** Dead exports and a payload field nothing writes.

**Fix:** Delete it with its tests; the PM rules on whether the planned second half is still wanted. Risk: low.

### DED1-01 · The old Home insight card is still in the code ten weeks after retirement

fix this quarter · reproduced · harm none · felt by you, building · medium payoff · medium effort · measured · lens dead · `InsightCard / FoldedStrip / useFoldMotion / reconcileFolds`

**Where:** `components/home/InsightCard.tsx:618`, `components/home/InsightCard.tsx:947`, `components/home/InsightCard.tsx:524`, `components/motion/foldMotion.ts:136`, `lib/signalFold.ts:209`, `lib/signalFold.ts:510`, `lib/signalFold.ts:657`

**Claim:** No non-test file renders or imports InsightCard, FoldedStrip or stripRenderable from components/home/InsightCard.tsx; the only export of that file a production file imports is ExpandedReceipts.

**Who meets it:** A session changes how a finding reads, edits the old card and its 111 tests, and the PM never sees it on a phone.

**Evidence:** `grep -rn "<InsightCard\b" app components --include=*.tsx | grep -v "\.test\."` -> no output. `grep -rn "home/InsightCard'\|'./InsightCard'" app components lib hooks | grep -v "\.test\."` -> one line: components/surfaces/signal/SignalScreen.tsx:21 `import { ExpandedReceipts } from '../../home/InsightCard'`. Whole-word grep for FoldedStrip, stripRenderable, useFoldMotion, canFold, foldFingerprint, materialChange, MATERIAL_FIELDS, reconcileFolds, writeFoldEntries, readFoldEntries, pruneFoldStore outside their defining files and tests -> only comments (lib/signalCopy.ts:3045, components/motion/arrivalMotion.ts:12, lib/observationFold.ts:26, lib/lookWithheld.ts:449). The last render went in c63fa2ddf (#1070, 2026-10-05, 'the old Home and Patterns deleted'): `git log --oneline -S"<InsightCard" -- components/home/SignalZone.tsx "app/(tabs)/index.tsx" components/surfaces` lists it newest. Still paid for: `git log --oneline c63fa2ddf..HEAD -- components/home/InsightCard.tsx | wc -l` -> 6. Tests over the unrendered code, from the pack's jest.json: InsightCard.test.tsx 58, InsightCard.motion.test.tsx 21, InsightCard.fold.test.tsx 32, lib/signalFold.test.ts 68 (179 tests; `wc -l components/home/InsightCard*.test.tsx` -> 1892). INSIGHT_RENDERERS (InsightCard.tsx:524) and MATERIAL_FIELDS (signalFold.ts:209) are both `Record<InsightType, ...>` read only by the dead code (InsightCard.tsx:652), so a new finding type must add a row to each to type-check. Still live in the same files: ExpandedReceipts (InsightCard.tsx:340), FOLD_MOTION/FOLD_LAYOUT/UNFOLD_LAYOUT (foldMotion.ts:42-75, 20+ importers), foldIdentity, sharedFoldIdentities, clearSignalFold (signalFold.ts:99,112,724). The pack's coupling table has InsightCard.tsx changing with lib/signalCopy.ts in 29 PRs (57%), all-time.

**The refuter's proof:** $ grep -rnaE "home/InsightCard|\./InsightCard|from '.*InsightCard'|require\(.*InsightCard" . --exclude-dir=node_modules --exclude-dir=.git --exclude-dir=docs | grep -vE '\.test\.(ts|tsx):'
./components/surfaces/signal/SignalScreen.tsx:21:import { ExpandedReceipts } from '../../home/InsightCard';
./lib/dashboardCards.ts:13:// same lib/ ... components/home/InsightCard.tsx.   (comment)

$ grep -rnaE "<(InsightCard|FoldedStrip)\b|stripRenderable\(" . --include='*.ts' --include='*.tsx' (non-test, no node_modules)
./components/home/InsightCard.tsx:820: wrapStrip(<FoldedStrip ... />)
./components/home/InsightCard.tsx:937: export function stripRenderable(
./components/home/InsightCard.tsx:961: if (!stripRenderable(cached.finding, ctx)) return null;
(all three hits are inside InsightCard.tsx itself)

$ grep -naE '^export ' components/home/InsightCard.tsx
340 ExpandedReceipts / 569 RAIL_WIDTH / 618 InsightCard / 937 stripRenderable / 947 FoldedStrip

A wider name search (InsightCard|FoldedStrip|stripRenderable, all non-test .ts/.tsx/.js/.mjs, grep -a so the NUL-byte file is not skipped) returned only comments in 12 other files. Test importers: InsightCard.test/.fold.test/.motion.test, guards/haptics, railWidthToken, colourRoles, scripts/audit/audit.test.

**The refuter said:** Tried to find a production renderer or importer of InsightCard, FoldedStrip or stripRenderable through a relative path, a require, or a JSX use; there is none. The single production import of the module is SignalScreen.tsx:21, and it takes only ExpandedReceipts. The cited lines 618 and 947 are the two exports as claimed. A production iOS bundle I built in a scratch copy still contains InsightCard.tsx (pulled in by that one import), so the unused card and strip code ships but is never rendered. Nothing an owner logs or a vet reads depends on it.

**Fix:** Move the one live piece beside its caller, then delete the card, the fold and their tests. Risk: medium.

### DED1-03 · A check against printing a false zero is attached to nothing

fix this quarter · reproduced · harm none · felt by an owner · small payoff · small effort · measured · lens dead · `leafZeroContradictsLooks`

**Where:** `lib/lookTwins.ts:87`, `lib/lookTwins.ts:71`, `lib/metricDetail.ts:134`, `constants/eventTypes.membership.test.ts:552`

**Claim:** leafZeroContradictsLooks in lib/lookTwins.ts is called by no file except lib/lookTwins.test.ts.

**Who meets it:** An owner who taps 'Scratching more' most days can read 'No itch logged this month' on the itch detail screen.

**Evidence:** `grep -rn "leafZeroContradictsLooks\|LOOK_LEAF_TWINS\|lookTwins" --include=*.ts --include=*.tsx .` outside lib/lookTwins.* -> only constants/eventTypes.membership.test.ts:552-576 and :684 (the membership walk row). `git log --oneline -S"leafZeroContradictsLooks"` -> 20dba3bad (#828, added) and c63fa2ddf (#1070); `git show c63fa2ddf -- lib/dashboardScreen.ts` removes `import { leafZeroContradictsLooks } from './lookTwins'` and its one call, with the symptom count cards it suppressed. The module header (lines 4-6) quotes CUL-845 gate 2: 'no owner-facing surface may print a ZERO for a leaf whose look-word twin is non-zero in the same window'. One surface still prints a per-leaf zero: lib/metricDetail.ts:134-141 returns `No ${symptomLabel} logged ${currentPhrase}.` when current and prior are 0, and that screen is reached from lib/historyScreen.ts:124, lib/ask.ts:481 and app/rundown.tsx:56. It never called the gate, before or after #1070, so this is not a regression; whether gate 2 covers it is a clinical ruling, which is why harm is 'none' and the scenario is stated as what the code prints, not as a proven rule break. lib/lookTwins.test.ts runs 11 tests (pack jest.json).

**The refuter's proof:** $ grep -rnaE "leafZeroContradictsLooks" . --exclude-dir=node_modules --exclude-dir=.git
./lib/lookTwins.ts:87:export function leafZeroContradictsLooks(
./lib/lookTwins.test.ts:5,50,54,55,59,60,64,65,66,70,71,85  (test only)

$ grep -rnaE "lookTwins'" . --include='*.ts' --include='*.tsx'   (importers of the module)
./lib/lookTwins.test.ts:3: import * as lookTwins from './lookTwins';
./lib/lookTwins.test.ts:10: } from './lookTwins';

$ git log --oneline -S'leafZeroContradictsLooks' -- . ':!docs'
c63fa2ddf ... PR-53: Design v2 for every account, the flag and the old Home and Patterns deleted (#1070)
20dba3bad Noticed N-5 - Patterns ... the zero-count audit (CUL-874) (#828)

Release bundle: 'lib/lookTwins.ts' not in the module list; the string leafZeroContradictsLooks occurs 0 times in the bundle. Its input builder lookWordDaysOver (lib/lookPatterns.ts:264) is likewise referenced only by lib/lookPatterns.test.ts.

**The refuter said:** Tried to find a caller in app, components, lib, store, hooks, widgets, scripts or an Edge Function, including a namespace import; the only importer of lib/lookTwins.ts is its own test, and git shows the last caller was removed by #1070 when the old Patterns was deleted. Harm judged none under the definition: the gate only ever hid an owner-facing zero count card, it produced no warning and no number a vet reads, and the card it guarded no longer exists. One thing worth knowing: the metric detail screen (lib/metricDetail.ts:134-142, reached from app/rundown.tsx:56) still prints a 0 with "No ... logged" for itch or lethargy, and nothing checks the look words there; that screen was never behind this gate, so the dead function did not change it.

**Fix:** A clinical ruling for the PM: wire the check into that screen, or delete it. Risk: medium.

### HOT7-3 · An old question-tick writer is still on offer beside its replacement

tidiness · reproduced · harm none · felt by nobody · small payoff · small effort · measured · lens hot · `setQuestionAsked`

**Where:** `lib/vetVisits.ts:1771`, `lib/vetVisits.ts:2190`, `lib/visitQuestionWrites.ts:171`, `guards/homeWrites.test.ts:123`, `guards/homeWrites.test.ts:325`

**Claim:** setQuestionAsked (lib/vetVisits.ts:2190) has no caller outside its own file and tests, and saveAppointmentQuestions (lib/vetVisits.ts:1771) is called in production only by setQuestionAsked.

**Who meets it:** Nobody could say.

**Evidence:** `grep -rnw "setQuestionAsked\|saveAppointmentQuestions" app components lib hooks store guards --include=*.ts --include=*.tsx | grep -v "\.test\.ts"` -> only lib/vetVisits.ts:1771, 2182 (comment), 2190, 2198, 2203; the guard hits are guards/homeWrites.test.ts:123 and :325 (the helper list for the lib/vetVisits.ts write path). The live path is lib/visitQuestionWrites.ts (`setQuestionAskedAt`, line 171), called from hooks/useVisitQuestionEdits.ts:97 and :137; its header describes itself as the one door for question writes, adding a per-visit serialize, the single-home lookup (`questionsHomeFor`) and the push-bound refusal, none of which the old pair has. A session that autocompletes the shorter name from lib/vetVisits.ts gets a read-modify-write of the questions JSON with none of those three.

**The refuter's proof:** `grep -rn setQuestionAsked` (non-test) -> lib/vetVisits.ts:2190, 2198 only; `saveAppointmentQuestions` -> 1771, 2182 (comment), 2203 only.

**The refuter said:** Both exports have no production caller.

**Fix:** Delete both and their tests. Risk: low.

### DED1-02 · An old Vet Files card survives only through test stubs

tidiness · reproduced · harm none · felt by nobody · small payoff · small effort · measured · lens dead · `VetFilesCard / buildVetFilesCardModel / aiLeadPreviewLine`

**Where:** `components/vetfiles/VetFilesCard.tsx:36`, `lib/vetDocumentLibrary.ts:373`, `app/(tabs)/profile.test.tsx:62`, `lib/reportAiLead.ts:21`

**Claim:** components/vetfiles/VetFilesCard.tsx is imported by no non-test file, and its only references are jest.mock lines in seven profile test files.

**Who meets it:** Nobody could say.

**Evidence:** `grep -rn "VetFilesCard" --include=*.ts --include=*.tsx .` (excluding node_modules) -> the file itself, lib/vetDocumentLibrary.ts (types and buildVetFilesCardModel at :373), lib/vetDocumentLibrary.test.ts, and `jest.mock('../../components/vetfiles/VetFilesCard', ...)` in 7 files (profile.test, .focus, .petPhoto, .petSwitch, .trialSlot, .vetVisits, .widgetLink). `git log --oneline -S"VetFilesCard" -- "app/(tabs)/profile.tsx"` -> 89058d24e (#1637, CUL-2928 'one Vet card') removed the import. buildVetFilesCardModel has no caller but VetFilesCard and tests. The other three files knip names are live Edge Function entry points: reap-report-drafts is called by pg_cron (supabase/migrations/118_vet_report_draft_lifetime.sql:327) and .github/workflows/report-drafts-check.yml; render-pdf-page by supabase/functions/summarize-visit/pdf.ts:120; report-visit-link by lib/reportVisitLink.ts:41. A scratch import-graph walk from app/, widgets/, Edge entry points and scripts (reach.py in the lens scratch dir) found 838 of 847 source files reachable from app and only two more test-only modules: lib/reportAiLead.ts (35 lines; its header says 'nothing renders it yet'; `grep -rn "aiLeadPreviewLine\|AI_LEAD_NOT_THIS_TIME" . | grep -v "^./lib/reportAiLead"` -> none) and lib/lookTwins.ts (DED1-03).

**The refuter's proof:** $ grep -rnaE "VetFilesCard" . --exclude-dir=node_modules --exclude-dir=.git | grep -v '^./docs/'
References to the component or its module path:
./components/vetfiles/VetFilesCard.tsx:36: export function VetFilesCard(...)
./app/(tabs)/profile.vetVisits.test.tsx:59: jest.mock('../../components/vetfiles/VetFilesCard', ...)
./app/(tabs)/profile.focus.test.tsx:73: jest.mock(...)
./app/(tabs)/profile.test.tsx:62: jest.mock(...)
./app/(tabs)/profile.trialSlot.test.tsx:56: jest.mock(...)
./app/(tabs)/profile.petSwitch.test.tsx:81: jest.mock(...)
./app/(tabs)/profile.petPhoto.test.tsx:71: jest.mock(...)
./app/(tabs)/profile.widgetLink.test.tsx:74: jest.mock(...)
(every other hit is the type VetFilesCardModel / buildVetFilesCardModel in lib/vetDocumentLibrary.ts and its test)

Release bundle check (expo export --platform ios --dump-sourcemap on a scratch copy, 4,241 modules): 'components/vetfiles/VetFilesCard.tsx' -> not in the module list.

**The refuter said:** Tried to find an import, require or JSX use outside tests; the only references to the module path are seven jest.mock lines, one in each of seven profile test files, exactly as claimed. No test even imports the component to render it. A production bundle built from the same tree does not contain the file, which a live import would force. Five docs files mention the name in prose only. Dead file; no data or warning path touches it.

**Fix:** Delete the card, its model builder and the seven test stubs. Risk: low.

### RELF2-5 · Home saves a 'withheld today' mark that nothing reads

tidiness · reproduced · harm none · felt by nobody · small payoff · small effort · measured · lens rel · `markWithheldToday / readLastWithheldDay / lookCoverage`

**Where:** `components/surfaces/home/LookHeader.tsx:264`, `lib/lookWithheld.ts:451`, `lib/lookWithheld.ts:313`, `lib/lookCoverage.ts:105`

**Claim:** markWithheldToday is called from LookHeader.tsx:264, but readLastWithheldDay, safetyHoldsLookFooter and lookCoverage have no caller outside their own definitions and tests, so the mark is stored and never read.

**Who meets it:** Nobody could say.

**Evidence:** `grep -rn -E '\b(lookCoverage|readLastWithheldDay|safetyHoldsLookFooter)\(' --include=*.ts --include=*.tsx app components hooks lib store widgets | grep -v '\.test\.' | grep -v 'export \(async \)\?function'` prints nothing. `grep -rn "lookCoverage'" ... | grep -v test` shows only two constant imports (lib/lookPatterns.ts:62, lib/lookReceipts.ts:55). The spec's GA note explains why: docs/nyx-daily-look-requirements.md:141-146, 'No receipt and no coverage footer' on the header that replaced the card. What remains live is the AsyncStorage read-modify-write at lib/lookWithheld.ts:462-481 on every Home read under withholding, and the wipe at lib/session.ts:497. The header at lib/lookWithheld.ts:390-406 still describes the mark as 'the footer's memory'. Consequence if the footer returns: the mark will hold only days Home was opened under withholding since GA, the hole the header already names.

**The refuter's proof:** `grep -rnE '<name>' app components lib hooks store widgets guards scripts supabase` excluding tests and comment lines:
markWithheldToday -> LookHeader.tsx:72 (import), :264 (call), lib/lookWithheld.ts:462 (definition)
readLastWithheldDay -> lib/lookWithheld.ts:451 (definition only)
safetyHoldsLookFooter -> lib/lookWithheld.ts:313 (definition only)
lookCoverage( -> lib/lookCoverage.ts:105 (definition only); lookPatterns.ts:62 and lookReceipts.ts:55 import only the two constants.
Namespace or require imports of either module: none. The 22 other mentions are all in *.test.* files.

**The refuter said:** The mark is written on every withheld Home read and nothing in shipped code reads it back; the footer logic that would consume it has no caller. Dead write, no effect on anything shown.

**Fix:** Delete the write and the unused readers with their tests, unless the footer is planned to return; keep the sign-out wipe of old marks. Risk: low.

### HOTF1-4 · A 'recheck day' field holds a timestamp and nothing reads it

tidiness · reproduced · harm none · felt by nobody · small payoff · small effort · read from code · lens hot · `recheckFor`

**Where:** `supabase/functions/generate-signal/careState.ts:1521`, `supabase/functions/generate-signal/careState.ts:1641`, `supabase/functions/generate-signal/careState.ts:363`

**Claim:** The `recheckOn` written at careState.ts:1521 is `recheck.on`, which recheckFor (1751-1760) takes from datedAppointments' `on: x.a.scheduledAt` (1641), the stored scheduled_at string, while the field's doc at 363 says "the appointment's day" and its sibling `bookedVisit.on` is a YYYY-MM-DD key (1653).

**Who meets it:** Nobody could say.

**Evidence:** `grep -rn "recheckOn" --include=*.ts --include=*.tsx app hooks components lib supabase/functions | grep -v "\.test\."` returns seven lines, all in careState.ts (364, 1437, 1454, 1462, 1494, 1521, 1740): the type, five `recheckOn: null` literals and the one write. No client file and no other function reads it. A future reader that prints it would print a UTC instant, which for a no-time booking is the day before in zones east of UTC (see HOTF1-2).

**The refuter's proof:** Scratch probe appended to a copy of careState.test.ts, `deno test ... --filter ZZH4`:
ZZH4 state= recheck_booked recheckOn= 2026-10-09T15:00:00.000Z
ZZH4 state= visit_booked bookedVisit.on= 2026-10-09
`grep -rn 'recheckOn|recheck_on' app components lib hooks store supabase widgets guards scripts | grep -v generate-signal/careState.ts` -> one hit, a fixture literal in generate-signal/summary.test.ts:744 (recheckOn: null). Inside careState.ts every mention is the type (364) or a write (1437, 1454, 1462, 1494, 1521, 1740).

**The refuter said:** The field's doc says 'the appointment's day', the value written is the stored scheduled_at timestamp, and no code on the server or the phone reads it. The owner-facing 'Recheck booked for ...' line is built from recheck.day, not this field, so nothing shown is wrong.

**Fix:** Write the day as the sibling field does, or delete the field and its five empty writes. Risk: low.

### DED1-04 · 119 functions are used only by their own tests

tidiness · reproduced · harm none · felt by nobody · small payoff · medium effort · measured · lens dead · `getSymptomFrequencyByMonth, getIntakeRateWithPrior, lookQuestion, engineCompareWithheld and 115 others`

**Where:** `lib/analytics.ts:1688`, `lib/analytics.ts:1702`, `lib/analytics.ts:1792`, `lib/dashboardCards.ts:262`, `lib/dashboardCards.ts:304`, `lib/lookCard.ts:84`, `lib/lookCard.ts:122`, `lib/lookSelection.ts:111`, `lib/screenMasking.ts:366`

**Claim:** getSymptomFrequencyByMonth, getIntakeDeclineByMonth, getEarliestEventMonth and getIntakeRateWithPrior in lib/analytics.ts are each referenced by no non-test file other than their own definition line.

**Who meets it:** Nobody could say.

**Evidence:** Scratch script testonly.py (lens scratch dir) lists every `export function|const|class` in app, components, lib, store, hooks, constants, widgets and supabase/functions whose name appears once in its own file and in no other non-test file: 119 (lib 86, components 15, supabase 14, store 2, hooks 1, constants 1); 18 of them are named by no test either; 11 are deliberate test hooks or fixtures (`__reset...ForTest` and the like). Spot-checked 26 by whole-word grep over app components lib store hooks constants widgets supabase/functions scripts excluding tests: each returned 1 hit, its definition. By file: lib/lookCard.ts 15 of its 29 value exports (lookQuestion:84, lookFoldedAsk:99, lookDoneSummary:122, LOOK_HINT:65 ... the pre-Design-v2 look card's copy, still asserted by lib/lookCard.test.ts, 26 tests); lib/analytics.ts 6 (the Calendar v3 month pager and the intake card's prior-window rate, lines 444, 449, 1688, 1702, 1721, 1792; computeIntakeDeclineFrequencyForMonth at :525 is also reached only by tests, including lib/qualifyingIntakeMeals.parity.test.ts); lib/dashboardCards.ts 6 (describeRateDelta:262 and five '...Definition' strings for cards #1070 deleted); lib/lookSelection.ts 5; lib/screenMasking.ts 3. One is a hand copy: engineCompareWithheld (screenMasking.ts:366-376) repeats engineCompareMode's four lines (:353-364) as a boolean; production calls only engineCompareMode (lib/signalScreen.ts:1073,1083) while lib/screenMasking.test.ts:171-174 unit-tests only the copy. The live rule is still covered through lib/signalScreen.masking.test.ts:180-213, so this is drift risk, not a gap.

**The refuter's proof:** $ for n in getSymptomFrequencyByMonth getIntakeDeclineByMonth getEarliestEventMonth getIntakeRateWithPrior; do grep -rnaE "\b$n\b" . --exclude-dir=node_modules --exclude-dir=.git --exclude-dir=docs | grep -vE '\.test\.(ts|tsx):'; done
./lib/analytics.ts:1688:export async function getSymptomFrequencyByMonth(
./lib/analytics.ts:1702:export async function getIntakeDeclineByMonth(
./lib/analytics.ts:1721:export async function getEarliestEventMonth(petId: string): ...
./lib/analytics.ts:1792:export async function getIntakeRateWithPrior(
(one line each: the definition; no other non-test hit)

Test files naming them: getSymptomFrequencyByMonth -> none; the other three -> lib/analytics.test.ts only.
Namespace imports of lib/analytics ('import * as analytics'): six files, all *.test.tsx under app/insights/.

**The refuter said:** Tried to find a production caller, a call from inside analytics.ts itself, or a namespace import that could reach them by property access; each name appears in non-test code only on its own definition line, and every namespace import of the module is in a test file. getSymptomFrequencyByMonth is not named by any test either. This checks only the four functions in the claim, not the 119 in the title. They are read-only query helpers nobody calls, so nothing is lost or softened.

**Fix:** Delete in two small PRs with their tests; leave the rest for whoever next touches each file. Risk: low.

### HOT11-2 · About 215 unreachable lines remain in the call screen

raised before · reproduced · harm none · felt by you, building · small payoff · small effort · read from code · lens hot · `ContactAfterScreen`

**Where:** `app/vet-visits/after.tsx:539`, `app/vet-visits/after.tsx:686`, `app/vet-visits/after.tsx:1263`, `app/vet-visits/after.tsx:1342`, `app/vet-visits/after.tsx:1418`, `components/vetvisits/AfterVisitBody.tsx:624`

**Claim:** Since the route gate at after.tsx:217-228, lines 539-593, 686-762, 1263-1280, 1342-1368 and 1418-1453 of `ContactAfterScreen` cannot run for a call, text or email, while the notes box and its debounced autosave (`changeField` 640-655, `flushFields` 417-446) still do, because AfterVisitBody.tsx:624 draws `notesBlock` for a contact.

**Who meets it:** The next session on the call screen reads 1,852 lines, a ninth of them for a screen that no longer opens, and the filed cleanup wrongly lists the notes autosave as dead.

**Evidence:** Ranges read in full. 539-593: `load()` past the `if (reopenId) return` at 535-538. 686-762: `ensureVisit`'s create path; `visitIdRef` is set at line 463 before the body can render, so line 685 always returns. 1263-1280: `handleAddPaperwork`, wired only to `paperworkRow`, which AfterVisitBody.tsx draws only in its non-contact branch (line 529, used at 619). 1342-1368: `handleSave` past the `if (reopenId) return` at 1336-1340. 1418-1453: `handleChannelChange`, behind `recordChannel === 'in_clinic'` (1650), a state the effect at 247-249 leaves by `router.replace`. Sum of the ranges 55+77+18+27+36 = 213, plus 271-272. `git show 0007afe9c --stat` shows the same PR deleted app/vet-visits/after.test.tsx (1,639 lines), so these branches have no suite. `git log --since='90 days ago' -- app/vet-visits/after.tsx` lists four PRs after the gate (6ee152093, 66e826069, ecfd6d592, d40d02d2d). Read-only Linear check: CUL-2959 (Backlog, Low) files the cut but lists 'the identity fields and notes box' and 'the typed-field debounce and its flushes' as dead; AfterVisitBody.tsx:308-324 and :624 show the notes box drawn for a contact ('Your notes'), and after.reopen.test.tsx:506 asserts it.

**The refuter's proof:** after.tsx: 535-538 returns before 539-593; ensureVisit returns at 685 once visitIdRef is seeded by loadReopen (463), so 686-762 is skipped; handleSave returns by 1339 when reopenId is set, so 1342-1368 is skipped; handleAddPaperwork (1263-1280) is wired only to paperworkRow, which AfterVisitBody.tsx:612-620 draws only when not a contact; handleChannelChange (1428-1453) is offered only when recordChannel === 'in_clinic' (1650), and 248 redirects a non-remote record away. AfterVisitBody.tsx:624 `{contact ? notesBlock : null}`; changeField 640-655 and flushFields 417 are live.

**The refuter said:** For a contact each named range sits behind a return or an undrawn control, about 213 lines, while the notes box and its autosave still run.

**Fix:** Correct the filed list, re-home the repair call first, then delete the five ranges. Risk: low.

## Small things missing from a screen (6)

Class `display-miss`

### HOT9-3 · A food with an accented capital shows no eating note

fix this quarter · reproduced · harm none · felt by an owner · small payoff · small effort · measured · lens hot · `indexIntakeStats`

**Where:** `lib/db.ts:1690-1691`, `lib/db.ts:1717-1719`, `lib/food.ts:287-299`, `app/(tabs)/foods.tsx:226`, `app/food/[id].tsx:241`

**Claim:** indexIntakeStats keys the map with SQLite LOWER() output (ASCII-only fold) while foods.tsx line 226 looks it up with foodIntakeKey, which uses JavaScript toLowerCase, so the two keys differ for any brand or product name containing a non-ASCII uppercase letter.

**Who meets it:** A cat's food is called Élevage and the Foods tab never shows how well she eats it.

**Evidence:** Node with node:sqlite: `SELECT LOWER('Élevage')` -> `Élevage` (unchanged); stat key built as indexIntakeStats does = `"Élevage\u001fpâté Ñandú"`; lookup key from foodIntakeKey('Élevage','Pâté Ñandú') = `"élevage\u001fpâté ñandú"`; `equal: false`. lib/db.ts:1717-1719 `sqliteLower` deliberately copies the ASCII-only fold for the mixed-bowl merge (`s.replace(/[A-Z]/g, ...)`), so SQL and bowl-merge agree with each other; the comment at lib/food.ts:291-293 claims the stat keys "form the identical key foodIntakeKey(brand, product) produces from a library row", which is false for these names. The existing pin, lib/foodIntakeStatsMix.test.ts:90-98, asserts only that the SQL rows and the bowl merge meet on one key; it never goes through the foodIntakeKey lookup. The same split reaches the food detail screen: app/food/[id].tsx:241 `foodMixLines(mixFoodKey, bowls)` compares a JS-folded key against mixedBowlFoodKeys' sqliteLower keys, so "In mixed bowls" is empty for the same foods. The effect is a missing line, not a wrong number.

**The refuter's proof:** node --experimental-sqlite: `SELECT LOWER('Éclair')` -> 'Éclair'; JS `'Éclair'.toLowerCase()` -> 'éclair'; equal: false. db.ts:1690-1691 uses LOWER(); lib/food.ts:287-299 uses toLowerCase; app foods.tsx:226 looks up by the JS key.

**The refuter said:** The two key builders disagree on non-ASCII capitals, so such a food's stats miss the lookup (display only).

**Fix:** Build both keys with the same function and add a test. Risk: low.

### HOT9-7 · A meal logged at exactly midnight can drop from the day summary

fix this quarter · reproduced · harm none · felt by an owner · small payoff · small effort · measured · lens hot · `getTimeline`

**Where:** `lib/db.ts:1159-1163`, `lib/db.ts:1142-1147`, `hooks/useDaySummary.ts:89`, `lib/monthReads.ts:445`, `lib/db.ts:2085-2089`

**Claim:** getTimeline bounds its read with `e.occurred_at >= ?` and `e.occurred_at < ?` as TEXT, and hooks/useDaySummary.ts passes toISOString day bounds with no slack, so a hydrated row stored as `…T05:00:00+00:00` fails `>=` against the bound `…T05:00:00.000Z` for the same instant.

**Who meets it:** An owner logs a meal at exactly midnight, reinstalls, and it is gone from that day's summary.

**Evidence:** `sed -n 1159,1163p lib/db.ts` -> `dateClause = 'AND e.occurred_at >= ?'` and `beforeClause = 'AND e.occurred_at < ?'`. Node: `'2026-12-14T05:00:00+00:00' >= '2026-12-14T05:00:00.000Z'` -> `false`, while `new Date(a).getTime() === new Date(b).getTime()` -> `true`. `grep -rn "getTimeline("` over non-test code -> two callers: lib/monthReads.ts:445, which widens the bounds and re-filters on parsed instants (safe), and hooks/useDaySummary.ts:89, which passes localDayBoundsIso (lib/daySummary.ts:703-709, plain toISOString) straight through. Hydration writes the server's spelling verbatim (lib/sync.ts:4204), and the same file already says so at db.ts:2085-2089 ("hydrated rows store occurred_at in offset form (`+00:00`)"), where getDoubleDoseFlag buffers its bounds by 60 seconds for this exact reason. So the mitigation exists 900 lines below in the same module and getTimeline does not use it. The row that can be lost is one pulled from the server whose instant is exactly the local day-start second with zero milliseconds; the same row passes the previous day's `<` bound, where the builder's own clip then drops it. I measured the comparison, not the screen. The docstring at 1142-1147 still describes History and calendar callers that no longer exist.

**The refuter's proof:** lib/db.ts:1159-1163 compares occurred_at as TEXT; lib/daySummary.ts:703-709 localDayBoundsIso has no slack; node:sqlite `'2026-12-10T05:00:00+00:00' >= '2026-12-10T05:00:00.000Z'` -> 0 and `<` -> 1 while Date.parse says equal.

**The refuter said:** A hydrated row at exactly local midnight falls on the wrong side of a text compare and drops from the Day Summary (display only).

**Fix:** Widen the bounds by a minute and filter on real instants, as a neighbour function already does. Risk: low.

### HOT11-8 · Switching pets can leave the Vet card blank

fix this quarter · reproduced · harm none · felt by an owner · small payoff · small effort · read from code · lens hot · `loadVetVisits`

**Where:** `app/(tabs)/profile.tsx:619`, `app/(tabs)/profile.tsx:582`, `app/(tabs)/profile.tsx:1630`

**Claim:** `loadVetVisits` (profile.tsx:619-633) applies its result, or its failure, with no check that the pet it read for is still the active pet, unlike `loadVetFiles` (588, 592), `loadConditions` (656), `loadMedications` (745) and `loadPastMedications` (842).

**Who meets it:** An owner who switches pets mid-read can see a Vet card with no visits until she leaves the tab and returns.

**Evidence:** Lines 622-624: `setVetVisits(await readVetVisitsHome(petId)); setVetVisitsLoadedFor(petId);` and 630-631 on failure set the empty model and `null`, both unguarded. The sibling 40 lines above keeps `vetFilesReadFor` and says why at 578-579: 'A read for the previous pet that lands after a switch is dropped, so it can never leave the card unread for the new one.' The card's model is built only when `vetVisitsLoadedFor === activePet.id` (1630), so a late result for the old pet never shows the wrong pet's visits; it un-reads the new pet's card. It needs the old pet's read to land after the new pet's, which two local reads rarely do. The file now holds four shapes of the same pet-scoping: `PetScopedRead` (conditions, both medication lists), loaded-for plus a ref (files), loaded-for alone (visits), and the trial hook's `inputIsForPet`.

**The refuter's proof:** profile.tsx:619-633 loadVetVisits: `setVetVisits(await readVetVisitsHome(petId)); setVetVisitsLoadedFor(petId);` and the catch sets empty/null, with no pet check. Compare 588 and 592 (`vetFilesReadFor.current !== petId`), 656, 745, 842 (`usePetStore.getState().activePet?.id !== petId`). The card at 1630 draws its model only when `vetVisitsLoadedFor === activePet.id`.

**The refuter said:** This is the one loader that applies a late result for a pet the owner has left. The render gate then withholds the model, so the visible effect is an unread card until the next focus, not another pet's data.

**Fix:** Add the same drop-late-result check its sibling loaders have. Risk: low.

### HOT10-10-1 · A meal logged from a food photo lacks its wet or dry tag at first

fix this quarter · reproduced · harm none · felt by an owner · small payoff · small effort · read from code · lens hot · `prependEvent`

**Where:** `app/food-capture.tsx:786`, `components/log/FAB.tsx:1168`, `app/log.tsx:988`, `components/log/IntakeFirstMealSheet.tsx:256`, `lib/dayEvents.ts:187`

**Claim:** The prependEvent meal row built at app/food-capture.tsx:786-803 has no food_format key, while the three other insertMeal callers (FAB.tsx:1183, app/log.tsx:1006, IntakeFirstMealSheet.tsx:271) each set one.

**Who meets it:** An owner photographs a new can, logs it, and Home's row does not say wet until the app is reopened.

**Evidence:** `grep -rn "insertMeal(" --include=*.ts --include=*.tsx . | grep -v test` gives four callers (IntakeFirstMealSheet.tsx:241, FAB.tsx:1142, app/log.tsx:948, app/food-capture.tsx:779) and each follows it with its own object literal for prependEvent. `sed -n 784,804p app/food-capture.tsx` prints the keys id, pet_id, event_type, occurred_at, occurred_at_confidence, severity, notes, source, deleted_at, created_at, updated_at, food_item_id, food_brand, food_product_name, food_type, quantity: no food_format, although the same function passes foodFormat: format to the meal card a few lines later. The four literals also disagree on quantity (log.tsx 'unknown'-or-null, food-capture 'unknown', FAB and IntakeFirstMealSheet omit it) while lib/meals.ts:119-121 writes 'unknown' to disk for every meal. The reader is lib/dayEvents.ts:187 (`formatTag: row.meal_bowl ? null : foodFormatTag(row.food_format, mealLabel)`), and store/eventStore.ts:103-107 says Home reloads on mount and tick, not focus. `git show --stat` of the B-568 PR (#500, 'Name a food's wet/dry form on every event surface') lists app/log.tsx and components/log/FAB.tsx and not app/food-capture.tsx, which is how the fourth copy fell behind. app/food-capture.tsx:833-836 records an earlier drift of the same door (the showMeal call) that needed guards/completionCard.test.ts; `grep -n "food_format\|prependEvent" guards/completionCard.test.ts` returns nothing, so no guard covers the row. Pack: app/log.tsx and components/log/FAB.tsx change together in 28 PRs (35%).

**The refuter's proof:** `grep -n food_format app/food-capture.tsx components/log/FAB.tsx app/log.tsx components/log/IntakeFirstMealSheet.tsx` -> food-capture.tsx:104 (a comment) only; FAB.tsx:1183, log.tsx:1006, IntakeFirstMealSheet.tsx:271 set it. food-capture.tsx 786-803 prependEvent row has 16 keys, no food_format. `grep -rn "insertMeal("` -> exactly those four callers. lib/dayEvents.ts:187 reads row.food_format for the format tag.

**The refuter said:** The fourth hand-built row lacks the key, so its optimistic Home row has no format tag until the next read.

**Fix:** One shared row builder used by all four meal doors. Risk: low.

### REL3-1 · Paperwork photographed at a visit can end up unfiled

fix this quarter · reproduced · harm none · felt by an owner · small payoff · small effort · read from code · lens rel · `saveVisitOnTheDay / readPaperworkFor`

**Where:** `lib/visitDaySave.ts:163`, `app/vet-visits/[id].tsx:358`, `lib/visitPaperwork.ts:116`

**Claim:** Once a booking has a visit, no code reads that booking's entry in the `nyx.visitPaperwork` store: `readPaperworkFor` has two non-test callers (hooks/useTodayVisit.ts:377 and app/vet-visits/after.tsx:572), both reached only for a booking with no visit yet, and app/vet-visits/[id].tsx:358-367 recovers a leftover day plan but no leftover paperwork pointer.

**Who meets it:** An owner photographs the discharge sheet and taps Save; if the app dies, the photo is not filed under the visit and nothing says so.

**Evidence:** `grep -rn "readPaperworkFor(" --include=*.ts --include=*.tsx . | grep -v node_modules | grep -v "\.test\."` -> hooks/useTodayVisit.ts:377, app/vet-visits/after.tsx:572, lib/visitPaperwork.ts:116 (the definition). useTodayVisit.ts:311-326 returns for a logged booking before line 377; after.tsx:553-557 redirects a logged booking before line 572. In lib/visitDaySave.ts the visit commits at 131, then applyPlan (148) and holdSwitch (156) are awaited before the link loop at 163-170, so a kill in that span leaves the pointers in AsyncStorage with a visit already saved. The same window for the trial choice is handled and said at app/vet-visits/[id].tsx:355-366 (CUL-2942). The document itself is still in Vet Files under the pet, so nothing is lost, only the link.

**The refuter's proof:** grep -rn 'readPaperworkFor|forgetPaperwork|nyx.visitPaperwork' lib app components hooks store (non-test):
  readers: hooks/useTodayVisit.ts:377, app/vet-visits/after.tsx:572 (plus the definition at visitPaperwork.ts:116)
  forgetPaperwork: lib/visitDaySave.ts:171, app/vet-visits/after.tsx:752
grep -n -i paperwork 'app/vet-visits/[id].tsx' -> PaperworkSheet, captureVisitResults and comments only; no readPaperworkFor. Lines 358-367 recover readDayPlan only.
useTodayVisit.ts:~318-326 returns via onTurned when the booking is logged; after.tsx:~546-550 redirects a logged booking to its visit on first load.

**The refuter said:** Could not refute: a kill after logVisitFromAppointment and before the link loop at visitDaySave.ts:163 leaves pointers nobody reads. One nuance: after.tsx:572 does re-read for a booking that same open screen has just logged, which is not a recovery path. The documents stay filed under the pet in Vet Files, only the visit link is missing.

**Fix:** On opening the visit, file any leftover paperwork under it; about ten lines. Risk: low.

### REL3-6 · On Android a photo can be lost if the system restarts the app

tidiness · reproduced · harm none · felt by nobody · small payoff · small effort · read from code · lens rel · `pickVetImages`

**Where:** `lib/vetDocumentPickers.ts:55`, `lib/visitPaperwork.ts:225`

**Claim:** No file outside node_modules calls `ImagePicker.getPendingResultAsync`, so a camera result that Android delivers after it has destroyed and recreated the activity is never read by `pickVetImages` or any other `launchCameraAsync` caller.

**Who meets it:** Nobody could say.

**Evidence:** `grep -rn "getPendingResultAsync" --include=*.ts --include=*.tsx --include=*.js . | grep -v node_modules | wc -l` -> 0. `grep -rn "launchCameraAsync" ... | grep -v "\.test\."` -> one line in each of nine files (lib/vetDocumentPickers.ts, app/log.tsx, app/food-capture.tsx, app/edit-event.tsx, app/event/[id].tsx, app/medication-capture.tsx, app/medication/[id].tsx, app/(tabs)/profile.tsx, components/log/SimpleEventConfirm.tsx). app.json:36 and eas.json:26 configure an Android build. Whether Android is shipped to anyone, and whether the activity is in fact recreated on the test devices, was not measured, so nobody is named.

**The refuter's proof:** git grep -n -a getPendingResultAsync -- . ':!node_modules' -> no output.
node_modules/expo-image-picker/src/ImagePicker.ts:132-146 exports getPendingResultAsync and documents that Android can kill MainActivity after the picker finishes, losing the result unless it is called.
git grep -c launchCameraAsync -> 10 production call sites (lib/vetDocumentPickers.ts:55 and nine screens). app.json:36 declares an android package.

**The refuter said:** Could not refute: the reader is never called, so a result delivered after an activity restart is dropped on every camera path. Needs an Android device with 'Don't keep activities' to watch it happen. The owner sees the app come back without the photo and retakes it; nothing already logged is lost.

**Fix:** Log once on start whether a pending result ever appears on Android; act only if it does. Risk: low.

## Request handlers no test can run (3)

Class `untestable-handler`

### HOT5-2 · No test can run the Signal's request handler

fix this quarter · reproduced · harm none · felt by you, building · medium payoff · medium effort · measured · lens hot · `handler`

**Where:** `supabase/functions/generate-signal/index.ts:601`, `supabase/functions/generate-signal/index.ts:691`, `supabase/functions/generate-signal/index.test.ts:209`, `supabase/functions/generate-signal/index.test.ts:319`, `supabase/functions/generate-signal/capRoute.test.ts:76`, `supabase/functions/generate-signal/unsentRows.test.ts:101`

**Claim:** The request handler at supabase/functions/generate-signal/index.ts:601 is not exported and no test invokes it, so its wiring (the cap route, the nine inline pulls at lines 691-827, the flag-gated reads, the incomplete-pull list and the cache write) is asserted only by regular expressions and indexOf over the file's source text.

**Who meets it:** Renaming a local turns tests red on spelling alone, while a change that breaks behaviour but keeps the spelling stays green.

**Evidence:** `grep -rlE "readTextFile\(new URL\('\./index\.ts'|generate-signal/index\.ts" --include=*.test.ts ...` -> 14 test files read this file as text (6 under guards/ and constants/, 8 Deno). `grep -c "readTextFile(new URL('./index.ts'" index.test.ts` -> 10. `grep -rn "handler(" supabase/functions/generate-signal/*.test.ts` -> no match; `grep -n "export.*handler|const handler" index.ts` -> only `601:const handler = async (req: Request)`. The tests say so themselves: index.test.ts:209 'The handler has no fake-client harness, so its three Engines v3 wirings are pinned on the source' (repeated at 271 and 719; capRoute.test.ts and unsentRows.test.ts headers: 'the handler itself is not unit-driven'). Example pin (index.test.ts:229): the call is sliced from 'runSignalPipeline({' to the first 'careRecord:', so field order is load-bearing. A harness already exists for the exported readers: `fakeClient` at index.test.ts:319 drives readCareContextFacts, readWeightFacts and readCareRecord. The pack lists index.ts at 32 changes in 90 days.

**The refuter's proof:** generate-signal/index.ts:601 `const handler` not exported, served only under import.meta.main (1445-1446); nine reads in Promise.all (691-827); grep of tests reading index.ts as text -> about 17 files.

**The refuter said:** Same untestable-handler shape as the report function.

**Fix:** Lift the reads, then the handler body, into exported functions and test them with the fake client that already exists. Risk: medium.

### HOT6-3 · Tests find sync code by searching its text

fix this quarter · reproduced · harm none · felt by you, building · medium payoff · medium effort · measured · lens hot · `readFileSync('lib/sync.ts') slices`

**Where:** `lib/hydrateConfidenceBackfill.test.ts:154-155`, `lib/looks.test.ts:274-332`, `lib/dietTrialMirror.test.ts:738`, `lib/vetCalls.test.ts:763-781`, `lib/sync.ts:4161`, `lib/sync.ts:4225`

**Claim:** Seventeen test files read lib/sync.ts as text, and eight lib tests cut SQL or a function body out of it with indexOf or a regex, including one that needs hydrateMeals to be the function immediately after hydrateEvents.

**Who meets it:** A session that moves a sync routine spends its time repairing unrelated tests that say 'did it move?'.

**Evidence:** `grep -rlE "sync\.ts" --include=*.test.ts . | xargs grep -l readFileSync` (saved to /tmp/claude-0/s/045139126834/scratchpad/audit/hot/srcscan.txt) -> 17 files: guards/dietTrialProvenance, homeWrites, readState, visitOriginWriters, visitReaders; lib/dietTrialMirror, feedingArrangementsEndedAt, hydrateConfidenceBackfill, looks, sqlShape, syncQueue.visitLink, syncSignOutFence, trialProvenanceUpgrade, vetCalls, widgetCapture; scripts/audit/audit.test.ts, scripts/steward/candidateMerge.test.ts. `grep -lE "readFileSync\([^)]*'sync\.ts'" lib/*.test.ts | wc -l` -> 8. lib/hydrateConfidenceBackfill.test.ts:154-155 slices `src.indexOf('async function hydrateEvents')` to `src.indexOf('async function hydrateMeals')`. lib/looks.test.ts:274-332 finds SQL by `src.indexOf('`SELECT * FROM looks WHERE synced = 0')` and `'WHERE looks.synced = 1`'` and throws 'did it move?'. lib/sqlShape.test.ts hard-lists 'lib/sync.ts' in SQL_SOURCE_FILES, so SQL moved to a new file drops out of that guard unless the list is edited. The file already has the better pattern once (an exported push-queue SQL constant for diet trials that its test imports).

**The refuter's proof:** lib/hydrateConfidenceBackfill.test.ts:154-155 slices source between `async function hydrateEvents` and `async function hydrateMeals`; loose grep for tests slicing sync.ts by function-name markers gives 16-18 files (claim says seventeen).

**The refuter said:** Tests depend on function order in the source; my count is within one of the claim's.

**Fix:** Export the statements as named constants and have the tests import them, before any split of the file. Risk: low.

### HOT3-7 · No test can run the report's request handler

fix this quarter · reproduced · harm none · felt by you, building · medium payoff · medium effort · read from code · lens hot · `handler`

**Where:** `supabase/functions/generate-report/index.ts:2087`, `supabase/functions/generate-report/index.ts:2168`, `supabase/functions/generate-report/index.test.ts:1598`, `supabase/functions/generate-report/aiLead/storedCopy.test.ts:113`, `supabase/functions/generate-report/index.ts:2087-2244`, `supabase/functions/generate-report/index.ts:2158`, `supabase/functions/generate-report/index.ts:2226`, `supabase/functions/generate-report/index.ts:2240`, `supabase/functions/generate-report/index.test.ts:1598-1610`, `supabase/functions/summarize-visit/index.ts:169`

**Claim:** The handler at index.ts:2087 is not exported and constructs both Supabase clients from Deno.env inside itself (2168-2184), so no test calls it; the order in which it tries open, keep, ai_lead, composer and report (2192-2227) and its argument wiring are checked only by tests that read index.ts as text.

**Who meets it:** A change could send a photo the owner left out, or cacheable private responses, and every test would still pass; today's code is correct.

**Evidence:** index.test.ts:1599-1601: "The HTTP handler is not exported (it binds Deno.serve), so its wiring is the one part a test cannot drive: pinned by a source scan". The bind is already guarded by `import.meta.main` (index.ts:2378). Text pins: index.test.ts:1606-1609; aiLead/storedCopy.test.ts:113 (`assert.match(src, /await aiLeadForPet\(supabase, adminClient, petId, aiLead, ownerArm, callerJwt, requestTimezone\)/)`); aiLead/storage.guard.test.ts:90-92; _shared/aiConsent.guard.test.ts:126-135. `grep -rn "keepForPet\|aiLeadForPet\|draftSaver" supabase/functions guards | grep -v 'generate-report/index.ts:'` shows those functions referenced only inside such scans. The five branches repeat one response line (index.ts:2195, 2200, 2205, 2210, 2228).

**The refuter's proof:** index.ts:2087 `const handler = async` not exported (`grep "export.*\bhandler\b"` empty); `Deno.serve(handler)` only under import.meta.main (2378-2379); clients from Deno.env 2168-2184; index.test.ts:1598-1608 and aiLead/storedCopy.test.ts:113 scan source text; mode order at 2192-2227.

**The refuter said:** The handler cannot be called from a test, so routing is pinned by source-text scans.

**Fix:** Hand the handler its clients as arguments so tests can call it, add about six tests, retire the source-text checks. Risk: medium.

## Work done at launch that could wait (3)

Class `launch-path-work`

### PRF1-04 · The app loads all its code before showing the first screen

fix this quarter · reproduced · harm none · felt by an owner · small payoff · small effort · read from code · lens perf · `getDefaultConfig / RootLayout imports`

**Where:** `metro.config.js:16`, `app/_layout.tsx:39`, `app/_layout.tsx:51`

**Claim:** metro.config.js never sets transformer.getTransformOptions, so Expo's default `inlineRequires: false` applies and every module app/_layout.tsx imports statically, directly or transitively (lib/sync.ts and the three completion cards included), is evaluated before the root layout first renders.

**Who meets it:** On every cold start the splash waits while sync and log-sheet code the first screen does not draw is set up.

**Evidence:** `cat metro.config.js` -> only `getDefaultConfig(__dirname)` plus a blockList and an env-gated web stub; `grep -rn "inlineRequires" node_modules/@expo/metro-config/build/ExpoMetroConfig.js` -> `462: inlineRequires: false`. Static closure, counted by a script that follows relative non-type imports (/tmp/claude-0/s/045139126834/scratchpad/audit/perf/closure.js): `node closure.js . app/_layout.tsx` -> `app/_layout.tsx: 313 project files, 113682 lines` (largest: lib/sync.ts 6434, lib/dietTrial.ts 4632, lib/vetVisits.ts 3498, lib/dietTrialCard.ts 3443, lib/signalCopy.ts 3401). The first screen needs far less: `app/(auth)/index.tsx: 14 project files, 2457 lines`. Lazy-loading the six overlay hosts alone would not do it: with them excluded the closure is still `246 project files, 96301 lines`, because useSync (app/_layout.tsx:39) reaches most of it. Sibling routes are not the problem: node_modules/expo-router/build/useScreens.js:537 `getComponent: ()=>getQualifiedRouteComponent(route)` loads a route's module only when its screen renders. Lines are source lines with comments, not bytecode size, so the saving is unknown until measured.

**The refuter's proof:** `node -e "const c=require('./metro.config.js'); Promise.resolve(c.transformer.getTransformOptions([], {dev:false,platform:'ios'}, async()=>[])).then(o=>console.log(JSON.stringify(o)))"` -> `{"transform":{"experimentalImportSupport":true,"inlineRequires":false}}`. Babel transform of app/_layout.tsx with the project's babel.config.js (metro caller): `../hooks/useSync top-level require at char 1191 < first component fn at 3080 true`, same for MealCompletionCard (1918), MedicationCompletionCard (2128), NamedCompletionCard (2209). `grep -n lazy node_modules/babel-preset-expo/build/index.js` -> lazyImports only when a platform option sets it; none is set. hooks/useSync.ts:4 imports lib/sync statically.

**The refuter said:** Could not disprove it. The resolved Metro config has inline requires off and nothing in babel or app config turns on lazy imports, so the root layout's static imports compile to top-level requires that run before its first render.

**Fix:** Turn on the bundler's lazy loading option and time ten cold starts before and after. Risk: medium.

### PRF2-2-08 · The first screen does not wait for the local database to be ready

fix this quarter · reproduced · harm none · felt by an owner · small payoff · small effort · read from code · lens perf · `RootLayoutTree / initDb`

**Where:** `app/_layout.tsx:159`, `app/_layout.tsx:459`, `lib/db.ts:675`

**Claim:** app/_layout.tsx starts initDb() without awaiting it (line 159) and its render gate at line 459 is `fontGateReleased && motionGateOpen` only, so no reader of the local database is made to wait for the schema and column upgrades to finish.

**Who meets it:** After an update that adds a local column, Home's first read could fail because the column is not there yet.

**Evidence:** Read: app/_layout.tsx:159 `initDb().catch(console.error);` inside a mount effect; 459 `const gateReleased = fontGateReleased && motionGateOpen;`; 472 `if (!gateReleased) return null`. Command: `grep -rn "dbReady\|dbInitialised\|dbInitialized\|whenDbReady\|initDbPromise\|schemaReady" app lib hooks store components` -> no output, exit 1 (no readiness signal exists anywhere). initDb (lib/db.ts:675-815) is a chain of awaited execAsync calls including the 106 column statements in PRF2-2-07, while readers such as hooks/useSignal.ts:115 use the synchronous `getDb().getAllSync`, which does not queue behind them. The root hooks useSync, useNotificationScheduling, useFollowUpNotificationSync and useVetReminderSync (109-127) also mount in the same render that starts initDb. Whether fonts in practice always lose the race to initDb is exactly what I could not tell from reading; on a returning phone with no new columns the tables already exist and the race is harmless.

**The refuter's proof:** `grep -rn 'initDb\b\|dbReady\|whenDbReady\|awaitDb' --include=*.ts --include=*.tsx . | grep -v test` -> the only call is app/_layout.tsx:159 `initDb().catch(console.error);` (not awaited, no promise kept); no ready signal exists anywhere. app/_layout.tsx:459 `const gateReleased = fontGateReleased && motionGateOpen;`. lib/db.ts:46-52 getDb() opens the database synchronously with no wait.

**The refuter said:** Could not disprove it: every caller is shown and none waits. In practice a returning install already has its tables, so an early reader only misses a column or table added by this launch's build, and the readers I checked catch and log. I found no write that would be lost in that window, so no harm today; settling whether a reader ever does run first needs a device trace.

**Fix:** Add database readiness to the existing start gate, with a time limit. Risk: medium.

### PRF1-06 · Every launch runs 106 database upgrades that all fail on purpose

tidiness · reproduced · harm none · felt by nobody · small payoff · small effort · read from code · lens perf · `applyColumnUpgrades`

**Where:** `lib/localSchema.ts:1047`, `lib/db.ts:746`, `app/_layout.tsx:159`

**Claim:** applyColumnUpgrades awaits one `ALTER TABLE ... ADD COLUMN` per COLUMN_UPGRADES entry with no check of whether the column already exists (lib/localSchema.ts:1047-1054), and initDb calls it unconditionally (lib/db.ts:746) on every launch from the root layout's mount effect (app/_layout.tsx:159).

**Who meets it:** Nobody could say.

**Evidence:** lib/localSchema.ts:1047-1054: `for (const u of upgrades) { try { await exec(`ALTER TABLE ${u.table} ADD COLUMN ...`); added.push(u); } catch { /* duplicate column name */ } }`. The list's runtime length, by transpiling lib/localSchema.ts and lib/syncQueue.ts and evaluating them (/tmp/claude-0/s/045139126834/scratchpad/audit/perf/count-upgrades.js): `COLUMN_UPGRADES.length = 106`, `distinct tables = 27`. So an install that already has every column makes 106 serial native calls that each reject, on the same connection Home's first reads use. The guarded shape is already in the same file's neighbours: lib/db.ts:356-361 checks `sqlite_master` before installing triggers and returns early when they are present. Cost per call is not known from here; this is a lead on launch-path work, not a measured delay.

**The refuter's proof:** Scratch test running the real schema constants and the real applyColumnUpgrades against node:sqlite: `.../refute/t/prf_columns.test.ts` -> `launch 1 (fresh install, after the CREATE blocks): COLUMN_UPGRADES=106 statements issued=106 (non-ALTER=0) threw=93 added=13` / `launch 2 (up-to-date install): ... issued=106 ... threw=106 added=0 errors=duplicate column name` / launch 3 the same. `grep -rn 'initDb\b' . | grep -v test` -> one call, app/_layout.tsx:159; lib/db.ts:746 calls applyColumnUpgrades with no condition.

**The refuter said:** Could not disprove it. The count is exactly 106, each is awaited in turn, and on an up-to-date install every one throws 'duplicate column name' and is swallowed, on every launch.

**Fix:** Read the existing columns once and run only the missing ones. Risk: low.

## Saves reported as failed that did save (2)

Class `false-save-failure`

### RELF3-3 · An edit can say 'Couldn't save' over a time and note that did save

do not worry · reproduced · harm none · felt by an owner · small payoff · medium effort · read from code · lens rel · `handleSave`

**Where:** `app/edit-event.tsx:778`, `app/edit-event.tsx:931`, `app/edit-event.tsx:1100`, `app/edit-event.tsx:1496`

**Claim:** handleSave commits the parent event's time and notes at app/edit-event.tsx:778 before the child writes, and a throw from any later write (for example line 931) reaches the catch at 1100-1102, which shows 'Couldn’t save. Your changes are still here.' and skips patchInToday (1029) and the ordered push (1088).

**Who meets it:** An owner corrects a weigh-in's time and number; the screen says it could not save, but the time did change while Home still shows the old time.

**Evidence:** `sed -n '778,786p' app/edit-event.tsx` -> `await writeOwingFloorCheck(id, () => updateEvent(id, { occurred_at: w.occurredAt, ... }))` (its own committed write). `sed -n '926,931p' app/edit-event.tsx` -> `const res = await updateWeightCheck(id, weightKg);` ... `if (!res) throw new Error(`updateWeightCheck: no weight_checks row for event ${id}`);`. `sed -n '1100,1102p' app/edit-event.tsx` -> `} catch (e) {` / `console.error('[edit-event] save failed:', e);` / `setSaveFailed(true);`. Line 1496 renders `Couldn’t save. Your changes are still here.`. The other mid-sequence throwers are the zero-row throws in updateMealFood (lib/db.ts:1472-1487) and rateMealIntake (lib/meals.ts:199-213). A retry is safe (the time write re-reads the row at 754 before judging), so nothing is lost; the harm is the wrong sentence and a stale Today row. Not reproduced by a test run.

**The refuter's proof:** Probe appended to a scratch copy of app/editEvent.intake.test.tsx (updateEvent resolves, the later rateMealIntake rejects), `npx jest ... -t ZZR33`:
ZZR33 updateEvent (parent time + notes) resolved calls: 1 "left half" | band shown: true | patchInToday calls: 0 | syncPendingEvents calls: 0 | router.back calls: 0
`awk` over app/edit-event.tsx 700-1110 for try/catch: one outer try at 716, its catch at 1100; the only inner catches are 788 (time-moved race) and 1078.

**The refuter said:** The parent write lands, a later child write throws, and the screen says 'Couldn’t save. Your changes are still here.' over a note and time that did save, with the Today store unpatched and no push started. The saved row is still queued (synced = 0) for the next sync cycle, so nothing is lost; the message is wrong and Home is stale until a re-read.

**Fix:** When the first write already landed, update Home and start the sync even if a later write fails. One transaction for the whole save comes after the queueing fix in REL2-4. Risk: low.

### RELF3-4 · A 'Couldn't save that' alert also covers steps after the save

tidiness · reproduced · harm none · felt by nobody · small payoff · small effort · read from code · lens rel · `handleLogIt`

**Where:** `components/log/SimpleEventConfirm.tsx:426`, `components/log/SimpleEventConfirm.tsx:497`, `app/log.tsx:988`, `app/log.tsx:838`

**Claim:** In handleLogIt the single try that opens at SimpleEventConfirm.tsx:426 encloses insertSimpleEvent (427) and also prependEvent (443), onLogged (466) and setCommittedText(summarizeLoggedRecord(...)) (491), so a throw from any of those post-commit steps reaches the catch at 497-502 that alerts "Couldn't save that" and re-arms the pill.

**Who meets it:** Nobody could say.

**Evidence:** `sed -n '424,430p;441,445p;464,468p;489,503p' components/log/SimpleEventConfirm.tsx` shows `try {` / `const res = await insertSimpleEvent({` ... `prependEvent({` ... `onLogged({` ... `setCommittedText(summarizeLoggedRecord(record, res.occurredAtIso));` ... `} catch (e) { console.error('[SimpleEventConfirm] log failed:', e); Alert.alert("Couldn't save that", 'Something went wrong. Please try again.'); setSubmitting(false); return false; }`. The sibling shape in app/log.tsx: handleConfirm's post-write prependEvent (988), navigation (1048/1050) and showNamedMoment (1067) and handleConfirmWeight's prependEvent (838) sit outside any try, and hooks/useSubmitGuard.ts releases the latch on a throw, so a post-commit throw there re-arms Save over a saved row. handlePickFood and handlePickMedication already isolate presentation in its own try (the B-336 comments at app/log.tsx:517-560 and 653-758). I read every statement in these post-commit blocks (EventTypeSheet.handleLogged 328-379, summarizeLoggedRecord's callers, the store setters in store/eventStore.ts:122-125) and found none that throws today, so this is a latent duplicate-log path, not a live one.

**The refuter's proof:** Probe appended to a scratch copy of components/log/SimpleEventConfirm.test.tsx (insertSimpleEvent resolves, onLogged throws once), `npx jest ... -t ZZR34`:
ZZR34 insertSimpleEvent resolved calls: 1 | alert: ["Couldn't save that","Something went wrong. Please try again."] | pill back to Log it: true
ZZR34 after the retry the alert invites, insertSimpleEvent calls: 2

**The refuter said:** One try covers the write and every post-commit step, so a throw after the row committed tells the owner it did not save and re-arms the pill; the retry writes a second row for one event. I rate harm none today because I found no post-commit step that is known to throw (prependEvent, the host's onLogged, a state setter); if one ever does, the result is a duplicate symptom row, which is corruption of the record.

**Fix:** Narrow the failure alert to the save itself and give the steps after it their own quiet handler. Risk: low.

## Package housekeeping (3)

Class `dependency-hygiene`

### DED1-07 · None of the nine serious package advisories reaches a phone

tidiness · reproduced · harm none · felt by nobody · small payoff · small effort · measured · lens dead · `cross-spawn, shell-quote, @expo/cli, zod, @xmldom/xmldom, brace-expansion, browserslist, node-forge, ws`

**Where:** `package.json:23`, `package.json:52`, `package.json:61`, `package-lock.json:1`

**Claim:** Each of the nine packages npm audit rates critical or high is installed only as build, CLI, dev-server or test tooling: none is imported by app code, by React Native's release runtime path, or by any Edge Function.

**Who meets it:** Nobody could say.

**Evidence:** `npm ls <pkg>` for each. CRITICAL cross-spawn@7.0.6: under expo-updates>@expo/spawn-async, expo>@expo/cli>@react-native/dev-middleware>debugger-shell, jest>execa, jest-expo>...>foreground-child, patch-package, react-native>community-cli-plugin (process spawning in CLIs; all three advisories are Windows-only). CRITICAL shell-quote@1.8.3: only react-native>react-devtools-core, which React Native requires inside `if (__DEV__)` (node_modules/react-native/Libraries/Core/setUpReactDevTools.js:32-38); `grep -c shell-quote node_modules/react-devtools-core/dist/backend.js` -> 0. HIGH @expo/cli@58.1.17 and zod@3.25.76: `expo>@expo/cli>zod`, the CLI. HIGH @xmldom/xmldom 0.8.13 and 0.9.12: `@expo/config-plugins>@expo/plist` and `>xcode>simple-plist>plist` (prebuild). HIGH brace-expansion: config-plugins>glob, jest's test-exclude, patch-package>rimraf. HIGH browserslist@4.28.2: babel-preset-expo and @expo/metro-config (bundling). HIGH node-forge@1.4.0: expo-updates>@expo/code-signing-certificates and @expo/cli; inside expo-updates only cli/* files reference it. HIGH ws 7.5.10/7.5.13/8.22.0: metro, dev-middleware, react-devtools-core, @expo/cli, jsdom; `grep -rln "require('ws')\|from 'ws'" node_modules/react-native/Libraries node_modules/react-native/src` -> none. App side: grep for zod, xmldom, cross-spawn, browserslist, brace-expansion imports in app lib components store hooks constants widgets -> none. Edge side: non-test files under supabase/functions import only `https://esm.sh/@supabase/supabase-js@2` (28) and deno std base64 (1); HEAD's deno.lock has no npm entries. All nine have `fixAvailable: true` with no major bump in npm-audit.json; the five 'fixes' that are major (expo -> 52.0.49, react-native-svg -> 10.0.0) are downgrades for moderates and should be ignored. Related lockfile defect: `npm ls ws` exits 1 with `invalid: ws@7.5.10 ... "^8.0.0" from node_modules/@expo/ws-tunnel` (an unmet peer of the CLI's tunnel package). The pack labels the 19 'in shipped dependencies'; for the top nine, zero ship.

**The refuter's proof:** The nine (pack npm-audit.json, 2 critical + 7 high): @expo/cli (via zod), @xmldom/xmldom, brace-expansion, browserslist, cross-spawn, node-forge, shell-quote, ws, zod.

1) Release bundle, built in a scratch copy:
$ CI=1 npx expo export --platform ios --dump-sourcemap --no-bytecode --output-dir out   (exit 0, 48s, 7.4MB bundle)
Source map: 4,241 modules, 91 npm packages. Modules per flagged package:
@xmldom/xmldom 0, brace-expansion 0, browserslist 0, cross-spawn 0, node-forge 0, shell-quote 0, ws 0, zod 0, @expo/cli 1
The one @expo/cli module: /node_modules/@expo/cli/build/metro-require/require.js (Metro's module loader; 760 lines, no require/import, 'zod' occurs 0 times).
Also 0: react-devtools-core, @expo/code-signing-certificates, @expo/spawn-async, plist, @expo/plist, minimatch.

2) App and Edge source:
$ grep -rnaE "from ['\"](npm:)?(zod|ws|node-forge|shell-quote|cross-spawn|browserslist|brace-expansion|@xmldom/xmldom|@expo/cli)...|require\(...\)|esm\.sh/..." . (no node_modules, .git, docs)
(no hits)
Edge Function remote imports: deno.land/std@0.224.0 (72) and esm.sh/@supabase/supabase-js@2 (35) only. deno.lock 'remote' has 47 entries (std, supabase-js and its five sub-packages, phoenix, iceberg-js, tslib): none of the nine.

3) Who requires each inside node_modules: zod <- @expo/cli; ws <- @expo/cli, dev-middleware, metro, jsdom, @expo/ws-tunnel, @expo/metro; node-forge <- @expo/code-signing-certificates, @expo/cli; cross-spawn <- foreground-child, debugger-shell, @expo/cli, patch-package, execa, @expo/spawn-async; browserslist <- babel helpers, core-js-compat; brace-expansion <- minimatch, jest; xmldom <- plist, @expo/plist; shell-quote <- nothing.

**The refuter said:** Tried three ways to put a flagged package on a phone or in an Edge Function. First, react-native declares ws and react-devtools-core (which declares shell-quote), but its only require of devtools sits behind __DEV__ (setUpDefaultReactNativeEnvironment.js:27) and the release bundle has neither. Second, expo-updates is a runtime dependency that declares node-forge and cross-spawn through two helper packages, but only its cli/ and utils/ folders use them, and the bundle has neither. Third, @supabase/realtime-js mentions ws, but only inside an error-message string. The eight packages that carry their own advisory contribute zero modules to the production bundle, and no Edge Function resolves any of them. One correction to the wording: @expo/cli is not purely tooling, because its module-loader file ships in every bundle; that file has no imports and no zod, and @expo/cli is flagged only through zod, so the advisory still does not reach the phone. Android was not bundled (the app is iPhone only).

**Fix:** One lockfile-only update, and relabel the audit's figure as 'installed', not 'shipped'. Risk: low.

### DED1-08 · The project health check fails on one unused package and 27 behind

tidiness · reproduced · harm none · felt by nobody · small payoff · medium effort · measured · lens dead · `@expo/config-plugins, expo, expo-router, react-native`

**Where:** `package.json:61`, `package.json:23`, `package.json:41`, `package.json:52`, `widgets/CulpritWidget.tsx:48`, `guards/ciShape.test.ts:20`

**Claim:** No file in the repository other than package.json and package-lock.json references the string '@expo/config-plugins'; the four config plugins require 'expo/config-plugins' instead.

**Who meets it:** Nobody could say.

**Evidence:** expo-doctor.log: '18/20 checks passed'. Check 1: 'The package "@expo/config-plugins" should not be installed directly'. `grep -rn "@expo/config-plugins" --include=*.js --include=*.ts --include=*.mjs --include=*.json . -l` (excluding node_modules, lockfile) -> ./package.json only; `grep -rn "config-plugins" plugins` -> four `require('expo/config-plugins')` lines (withoutLiveActivities.js:20, withoutPushEntitlement.js:37, withWidgetIphoneOnly.js:38, withWidgetPrivacyManifest.js:47). It arrived in 6b2c7f8e5 (#423, the SDK 54->57 upgrade). Check 2: '27 packages out of date': 4 minor (expo 58.0.21 vs ~58.1.3, expo-router 58.0.28 vs ~58.1.0, react-native-safe-area-context 5.10.1 vs ~5.11.1, react-native-screens 4.30.1 vs ~4.31.0) and 23 patch, including react-native 0.88.0 vs 0.88.2, expo-updates 58.0.19 vs ~58.0.23, expo-sqlite 58.0.14 vs ~58.0.19, expo-notifications 58.1.7 vs ~58.1.11. package.json has no `expo.install.exclude`, so nothing says the lag is deliberate. Same family, from knip: three imports of packages package.json does not declare, each resolved through someone else's dependency: `@expo/ui/swift-ui` in shipped widget code (widgets/CulpritWidget.tsx:48; via expo-widgets and expo-router), `yaml` in guards/ciShape.test.ts:20 (node_modules/yaml is 2.9.1, hoisted from patch-package; @expo/ngrok nests 1.10.3) and `jsdom` in lib/examRoom.test.ts:3 (via jest-expo). knip's other two 'unused devDependencies' are false: babel-preset-expo is babel.config.js's preset, @expo/ngrok is what `npx expo start --tunnel` loads (docs/dev-handoff-runbook.md:157). All 41 runtime dependencies have an import or are native/peer packages (expo-dev-client, react-native-screens).

**The refuter's proof:** $ grep -rnaF "@expo/config-plugins" . --exclude-dir=node_modules --exclude-dir=.git
./package.json:61:    "@expo/config-plugins": "~58.0.0",   (devDependencies)
./package-lock.json: 10 lines
./deno.lock:70:        "npm:@expo/config-plugins@58.0",   (inside workspace.packageJson.dependencies, a mirror of package.json)
./docs/sessions/2026-07-24-ios-iphone-only.md:5: ... `@expo/config-plugins`' `withDeviceFamily` writes the Xcode ... (prose)

$ grep -rnaE "expo/config-plugins" . | (plugins only)
./plugins/withoutLiveActivities.js:20: require('expo/config-plugins')
./plugins/withoutPushEntitlement.js:37: require('expo/config-plugins')
./plugins/withWidgetIphoneOnly.js:38: require('expo/config-plugins')
./plugins/withWidgetPrivacyManifest.js:47: require('expo/config-plugins')

$ package-lock.json: who depends on it -> root (devDependencies ~58.0.0); expo, @expo/cli, @expo/config, @expo/prebuild-config, @expo/inline-modules, expo-sharing, expo-splash-screen (all 'dependencies'); no peerDependencies entry.
$ head node_modules/expo/config-plugins.js -> module.exports = require('@expo/config-plugins');
$ pack expo-doctor.log: "18/20 checks passed. 2 checks failed" / 'The package "@expo/config-plugins" should not be installed directly' / "27 packages out of date."

**The refuter said:** The finding holds, but the claim's first sentence overstates it and should be reworded before it is printed. Two more tracked files contain the string: deno.lock line 70 and one session record. Neither is a use: the deno.lock entry is the block that mirrors package.json's own dependency list, and the doc mentions the package in prose. No source, config, plugin, test, script or workflow file names it, all four config plugins require 'expo/config-plugins', and no installed package asks for it as a peer, so the direct dev dependency is unused; expo already brings in the same version (58.0.11). expo-doctor's log reports exactly this check failing, and the 27-packages check. Removing the line would leave deno.lock's mirror stale, which CI tolerates today because it runs without --frozen (ci.yml:297). Build-time package only.

**Fix:** Delete the one line now; update the 27 in their own PR with a new build and a phone pass. Risk: medium.

### DED1-09 · A whole charting library ships to draw one small line

tidiness · reproduced · harm none · felt by nobody · small payoff · medium effort · measured · lens dead · `Sparkline`

**Where:** `components/dashboard/Sparkline.tsx:2`, `package.json:53`

**Claim:** components/dashboard/Sparkline.tsx is the only non-test file that imports from 'react-native-gifted-charts'.

**Who meets it:** Nobody could say.

**Evidence:** `grep -rn "react-native-gifted-charts" app components lib --include=*.ts --include=*.tsx` -> one import (Sparkline.tsx:2) and 12 `jest.mock('react-native-gifted-charts', () => ({ LineChart: () => null }))` lines, so no test renders the real chart. Sparkline (73 lines) strips every axis, rule, label and dot (lines 55-66) and has three callers: components/profile/WeightTrendCard.tsx:9, components/ask/AskAnswerComponent.tsx:3, components/dashboard/MetricDetailScreen.tsx:5. The package's dist/index.js re-exports BarChart, PieChart, PieChartPro, LineChart, LineChartBicolor, PopulationPyramid, RadarChart and BubbleChart, neither package.json declares `sideEffects`, and metro.config.js, eas.json and app.json set no tree-shaking option. Size of what is pulled in, as source before minification: `find node_modules/react-native-gifted-charts/dist -name "*.js" | xargs cat | wc -c` -> 379330; same for gifted-charts-core/dist -> 479242 (858,572 bytes). The share that lands in the release bundle was not measured (no bundle was built). Sparkline.tsx:13-19 also records that the library throws at import unless a gradient package is installed. The app already draws its own charts with react-native-svg in components/charts/ (WeeklyBars, CompareBars, WeightDots, TimingLanes).

**The refuter's proof:** $ grep -rnaE "gifted-charts" . --exclude-dir=node_modules --exclude-dir=.git --exclude-dir=docs | grep -v package-lock.json
Only non-test import:
./components/dashboard/Sparkline.tsx:2:import { LineChart } from 'react-native-gifted-charts';
Every other hit is a jest.mock('react-native-gifted-charts', ...) line in 12 test files, comments in Sparkline.tsx and scripts/web-capture/capture.mjs, package.json:53, deno.lock:112, and a source assertion in components/charts/WeightDots.test.tsx:134.

$ grep hideAxes... components/dashboard/Sparkline.tsx
52 hideAxesAndRules / 53 hideYAxisText / 55 hideRules / 56 xAxisThickness={0} / 57 yAxisThickness={0}

Release bundle module list: react-native-gifted-charts -> 32 modules, gifted-charts-core -> 20 modules.
Sparkline's own production importers: components/profile/WeightTrendCard.tsx:9, components/ask/AskAnswerComponent.tsx:3, components/dashboard/MetricDetailScreen.tsx:5.

**The refuter said:** Tried to find a second production importer of the charting library, including a require or a re-export; Sparkline.tsx line 2 is the only one, and it imports a single component drawn with axes, rules and labels all switched off. The library is live, not dead: three production screens render Sparkline, and the production bundle carries 52 modules from the library and its core package to serve that one use. Bundle weight only.

**Fix:** Draw the line with the drawing library already in use, check on a phone, drop the package. Risk: medium.

## Internal error text sent to the caller (1)

Class `error-text-leak`

### SEC1-2 · A failed account deletion sends raw internal error text back

tidiness · reproduced · harm none · felt by nobody · small payoff · small effort · read from code · lens sec · `Deno.serve handler catch`

**Where:** `supabase/functions/delete-account/index.ts:583`

**Claim:** On any non-retiring failure, delete-account returns `{ error: 'Account deletion failed', detail: message }`, where message is the raw thrown text: PostgREST, Storage or GoTrue error strings interpolated by collectOwnedPaths, readAllOwnedPaths and the deleteUser branch.

**Who meets it:** Nobody could say.

**Evidence:** index.ts:579-583: `const message = err instanceof Error ? err.message : String(err)` ... `Response.json({ error: 'Account deletion failed', detail: message }, { status: 500 ...})`. Sources include index.ts:255 `Failed to read pets: ${petsRes.error.message}`, :192 `Failed to list ${bucket}: ${error.message}` and :494 `auth.admin.deleteUser failed: ${error.message}`. Every message is about the caller's own account, so nothing crosses tenants. generate-report/index.ts:2210-2214 follows the opposite rule: "never echo raw internal error text to the caller". lib/account.ts does not read `detail` (grep -n "detail" lib/account.ts printed nothing).

**The refuter's proof:** Scratch script /tmp/claude-0/s/045139126834/scratchpad/audit/refute/sec1/repro.ts imports the repo's handler unmodified, captures it from Deno.serve, and mocks fetch so GET /rest/v1/pets returns a 400 with a marker message.

cd /home/user/project-nyx && deno run --no-lock --cached-only --allow-read --allow-env --allow-net=mock.invalid /tmp/claude-0/s/045139126834/scratchpad/audit/refute/sec1/repro.ts file:///home/user/project-nyx/supabase/functions/delete-account/index.ts
  delete-account error: Failed to read pets: INTERNAL_MARKER relation "public.pets" column secret_col does not exist
  STATUS 500
  BODY {"error":"Account deletion failed","detail":"Failed to read pets: INTERNAL_MARKER relation \"public.pets\" column secret_col does not exist"}
  DETAIL_CARRIES_RAW_ERROR true
  FETCHES GET /auth/v1/user | POST /auth/v1/token | POST /storage/v1/object/list/nyx-medication-photos | GET /rest/v1/pets | GET /rest/v1/medication_items | GET /rest/v1/food_items
  AUTH_DELETE_ATTEMPTED false

grep -rn "detail" lib/account.ts -> no hits; requestAccountDeletion (lib/account.ts:117-133) returns error.message from supabase-js and never reads the body's detail.

Note: my first run used --lock=deno.lock and deno rewrote the repo's deno.lock (dropped its workspace block). I restored it with git checkout -- deno.lock and re-ran with --no-lock; git status is clean.

**The refuter said:** Tried to refute by looking for a mapper between the catch and the response, or a pre-auth path into it: there is none. Line 579 takes err.message and line 583 returns it verbatim as detail; the run above shows a PostgREST error string arriving in the 500 body. Limits on the exposure, which is why harm stays none: the catch sits after getUser and after the password re-verify, so only the signed-in, re-authenticated account owner can reach it; the strings are about that caller's own reads; and the app never reads or shows detail, so it is visible only to someone inspecting the raw HTTP response. It is schema and provider text disclosure, not another account's data.

**Fix:** Drop the detail field; it is already logged. Risk: low.

## Database reads that will slow as owners grow (2)

Class `unscoped-query`

### DAT1-1-4 · Every sync downloads every meal id with no filter of its own

tidiness · reproduced · harm none · felt by nobody · small payoff · medium effort · measured · lens data · `reconcileByAbsence`

**Where:** `lib/sync.ts:5548`, `lib/sync.ts:5541`, `lib/sync.ts:961`, `supabase/migrations/001_schema.sql:216`, `lib/sync.ts:5543`, `lib/sync.ts:968`

**Claim:** reconcileByAbsence issues an exact head count and then fetchAllRows(table, 'id') with no predicate for `meals` and for `meal_components` on every hydration cycle, so the only scoping of those four statements is the RLS policy.

**Who meets it:** Nobody could say.

**Evidence:** Production note query-stats.md line 26: `| 4372 | 17409 | 4.0 | 4372 | WITH pgrst_source AS ( SELECT "public"."meals"."id" FROM "public"."meals" ORDER BY "public"."meals"."id" ASC LIMIT $1 OFFSET $2 ) SELECT ... | PostgREST: every meals id, no WHERE clause, paged by offset, 4,372 calls`. Caller confirmed: sed -n '5541,5548p' lib/sync.ts -> `.from(table).select('id', { count: 'exact', head: true })` then `const remote = await fetchAllRows<{ id: string }>(table, 'id');`; fetchAllRows (961-987) does `.select(columns).order('id',{ascending:true}).range(...)`; called from 5653 and 5659 each cycle. The comment at 5508-5511 says the full pull is deliberate. grep -rnE "from\(['\"]meals['\"]\)" over non-test code finds no other caller (the table name is a variable). TODAY: 4.0 ms mean on a near-empty table, 17 s total since reset; not slow. AT 1,000 OWNERS (reasoned, not measured): each device re-downloads its whole meal-id set every cycle, forever growing; and the statement gives the planner nothing but `pet_id IN (SELECT id FROM pets WHERE user_id = auth.uid())` (001_schema.sql:216-219) with ORDER BY id, so it may walk the meals primary key across every account to find one owner's rows. The plan under RLS has not been run.

**The refuter's proof:** grep -n 'reconcileDeletedMeals|reconcileDeletedMealComponents|reconcileByAbsence' lib/sync.ts: only callers are 5653 and 5659 in hydrateFromCloud, unconditional (only `stale()` between); hydrateFromCloud's only caller is syncNow (6373).
sed: 5541-5543 `supabase.from(table).select('id', { count: 'exact', head: true })`; 5548 `fetchAllRows<{ id: string }>(table, 'id')` (no `since`); 961-968 fetchAllRows adds only order/range.
Local Postgres 16 with the 001 meals policy, as role authenticated: `SELECT id FROM meals ORDER BY id LIMIT 1000` -> `Index Scan using meals_pkey ... Filter: (hashed SubPlan 2) Rows Removed by Filter: 199960`; `SELECT count(*) FROM meals` -> `Seq Scan on meals ... Rows Removed by Filter: 199960`.

**The refuter said:** Could not refute: both statements carry no predicate, run on every sync cycle for meals and meal_components, and RLS is the only scope. The full pull is deliberate (absence needs the whole set) and guarded against deleting on a short read. The "4,372 calls" figure in the title is production data that is not in the pack; I could not check it.

**Fix:** Filter both reads by the account's pets, or skip the pull when the counts already match. Risk: medium.

### DAT1-1-9 · 24 older access rules use a slower form, and pets lack a plain index

tidiness · reproduced · harm none · felt by nobody · small payoff · large effort · measured · lens data · `events_owner, meals_owner, food_items_read and 21 others`

**Where:** `supabase/migrations/001_schema.sql:211`, `supabase/migrations/001_schema.sql:216`, `supabase/migrations/033_per_account_food_med_library.sql:162`, `supabase/migrations/001_schema.sql:33`, `supabase/migrations/001_schema.sql:205`, `supabase/migrations/105_meal_components.sql:305`

**Claim:** The policies the advisor names, including events_owner and meals_owner in 001_schema.sql and the eight food_items / medication_items policies in migration 033, are written with a bare `auth.uid()` and no later migration alters or recreates them with `(select auth.uid())`.

**Who meets it:** Nobody could say.

**Evidence:** Production note advisors.md line 14: 'auth_rls_initplan (WARN, 24): the policy calls auth.<function>() per row instead of (select auth.<function>()). Policies: user_profiles_owner, events_owner, meals_owner, ... medication_items_delete.' Code: sed -n '216,219p' supabase/migrations/001_schema.sql -> meals_owner `FOR ALL USING (pet_id IN (SELECT id FROM pets WHERE user_id = auth.uid()))`; grep -n 'CREATE POLICY' -A3 supabase/migrations/033_per_account_food_med_library.sql -> `FOR SELECT USING (created_by_user_id = auth.uid());` (162, 186). grep -rnic 'alter policy' supabase/migrations -> no file with a hit. The wrapped form is house style from migration 040 on (grep count: 19 later files use `(select auth.uid())`, e.g. 105_meal_components.sql:305). TODAY: no cost anyone can see; query-stats.md lead note 5: 'Nothing an owner waits on has a mean over 41 ms.' AT 1,000 OWNERS (reasoned, not measured): for the pet-scoped policies the call sits inside the sub-select over `pets`, so it is paid per pets row, about one to two thousand cheap calls per statement, on the order of a millisecond; for food_items / medication_items the owner column is indexed (033:213-214 and 227-228), so the call is an index condition. One related detail: the only index on pets(user_id) is partial, `WHERE is_active = TRUE` (001_schema.sql:33), and the policy sub-select has no is_active predicate, so it cannot use that index and scans pets; harmless at a few thousand rows.

**The refuter's proof:** python3 /tmp/claude-0/s/045139126834/scratchpad/audit/refute/dat1/policies.py (replays every CREATE/DROP/ALTER POLICY across all 131 migrations in order, comments stripped):
  live policies: 67  with a bare auth.uid(): 24
  BARE events.events_owner (001_schema.sql:211) / BARE meals.meals_owner (001_schema.sql:216) / BARE food_items.food_items_{read,insert,update,delete} (033:161-173) / BARE medication_items.medication_items_{read,insert,update,delete} (033:185-195) / plus user_profiles, conditions, diet_trials, event_attachments, vet_visit_attachments, ai_signals, event_ai_analysis, feeding_arrangements, medications, medication_administrations, weight_checks, ai_usage, legal_acceptances x2
  DROP pets.pets_owner at 116:182 (recreated wrapped)
grep for EXECUTE/format() policy creation: none. Wrapped `(select auth.uid())` appears in 19 later migrations (040 through 129).

**The refuter said:** Could not refute: exactly 24 live policies still use the bare form, including every one the claim names, and no later migration touches them. The replay also shows the later migrations do use the wrapped form, and that 116 rewrote pets_owner, so the fix has been applied table by table but never swept back. The advisor's own list is not in the pack (it holds only the count, 64), so the match to "the advisor names" rests on the count of 24 agreeing.

**Fix:** One migration rewriting the 24 rules in the newer form and adding the index, with the privacy review. Risk: medium.

## Tried to break, and it held

- Staff engineer, structure: symptomChart and proteinTimelineChart (render.ts:583-1288, read in full): tried to find the bars, the alt text and the notes disagreeing about a measured zero versus an unread week. Each chart reads one predicate for all three (weekRead at render.ts:719; offDietWeek at render.ts:1156), the two charts share weekAxisLabels/weekAxisStride/evenAxisMax, and v2's notes import the same classifier (sheet1CarryV2.ts:23). One job done once.
- Staff engineer, structure: The label maps at render.ts:518-564 against the app's enum lists: tried to find a stored value the report cannot name. All 7 Bristol types and 7 stool colours in components/event/stoolFields.ts:23-40 and all 10 vomit colours in components/event/vomitFields.ts:11-20 (everything but 'unsure') have a key, and a missing key falls back to the humanised key at render.ts:8545, 8837-8838, 10501-10502, never to a blank. The wording differs from the app's on purpose (clinical register).
- Staff engineer, structure: TRUNCATION_NOUNS (render.ts:2048-2068) against the pull names index.ts can report (index.ts:1857-1868 and 995-996): 14 names, 14 keys, none missing; an unknown name would print raw rather than vanish (render.ts:2040).
- Staff engineer, structure: v2's exact-phrase rewrite keys against today's v1 wording: 23 keys from backSheetsV2.ts:582-607, 640, 649-652 and sheet1CarryV2.ts:194-200, 252 were grepped against the emitters and every one still matches a line of render.ts. The contract has not drifted; HOT1-02 is only that nothing would say so if it did.
- Staff engineer, structure: The regex lifts of the trial section (backSheetsV2.ts:741, 768) against today's markup: tried to find a nested div that would make trialReadingOf throw or a row be cut short. Non-comment lines of render.ts:4003-5150 contain three '<div', all wrapper lines (5113, 5117, 5119), and kv() at render.ts:9356 emits one div per row.
- Staff engineer, structure: The app and other Edge Functions against the report's HTML: tried to find anything outside generate-report that parses it by class or phrase. `grep -rn 'safetyband|class="page"|appx-title|Interpreting this record|<section' app lib components hooks store` returns only a comment (lib/dietTrial.ts:4256), and no other function or script matches. The HTML is opaque outside its own folder.
- Staff engineer, structure: render.ts against the signalCopy / generate-signal pair the brief names: it holds neither side. `grep -n 'generate-signal|signalCopy|lib/signal' render.ts` returns only the header comment at line 3. Its cross-folder coupling is by explicit import (render.ts:85-109: lib/weightUnits, weightStory, trialProtein, dietTrial, utils, maskingSpans), and its heaviest co-change, report.ts in 38 of 61 PRs, is a typed import (render.ts:50-96).
- Staff engineer, structure: The stylesheet (render.ts:13208-13652) is a flat table with one consumer (SHIPPED_STYLE at 13671, interpolated at 13190) and its own guard (style.test.ts): long, one job, not a finding in itself. I read only its first 16 and last 3 lines.
- Staff engineer, structure: /home/user/project-nyx/supabase/functions/generate-report/report.ts:1278-1318 (`resolveScope` trial ranking) against trial.ts:1061-1118 (`selectReportTrial`): the ranking is written twice and its only stated parity test (report.test.ts:929-947) uses a single trial, so I tried to split them with eight two-trial fixtures (abandoned plus back-dated active, equal starts with different ids, reversed array order, timestamp ends, one past grace, a non-active trial with no end, a timestamp start near UTC midnight) in /tmp/claude-0/s/045139126834/scratchpad/audit/hot/hot2_trialrank.test.ts. The window anchor and the block named the same trial in all eight (where the scope start differs from the trial start it is the 28-day minimum window, not a different trial). Not a finding; a multi-trial parity test would still be cheap to add.
- Staff engineer, structure: /home/user/project-nyx/supabase/functions/generate-report/report.ts:1435-1558 (`dedupeEvents`, 'kept in lockstep with the client's same-minute collapse' at 1452): I expected a comment-only contract with lib/sameMinuteDuplicates.ts. It is held by a real test: lib/sameMinuteDuplicates.test.ts:227-249 loads report.ts and runs the real `dedupeEvents`, and 342-346 assert `DEDUP_WINDOW_MS` and `DEDUP_OBSERVATION_TYPES` equal the client's constants. This is the pattern HOT2-1's parity test should copy.
- Staff engineer, structure: /home/user/project-nyx/supabase/functions/generate-report/report.ts:1562-3846 (output snapshot types, about 2,280 lines): long, but it is one job done once, the typed schema of `ReportSnapshot` that render.ts consumes by an explicit type import. Its co-change with render.ts (68 of 86 first-parent commits) is the expected producer and consumer pair, not a hidden one. Not a finding.
- Staff engineer, structure: /home/user/project-nyx/supabase/functions/generate-report/report.ts:52-100 and 4555-4720 (`runDetection`): the coupling to generate-signal/detection.ts (15 co-changes of 86) is a direct typed import, so a changed finding type fails the build. I looked for a new engine safety finding vanishing from the report: the `default:` branch at 4699-4701 names any unknown `priorityClass === 'safety'` type in the band rather than dropping it. Held.
- Staff engineer, structure: /home/user/project-nyx/supabase/functions/generate-report/report.ts:3850-3854 (`LBS_PER_KG` and a private `kgToLbsNum`, a second copy of lib/weightUnits.ts:22): the duplicate is pinned, report.test.ts:6492 compares the report's printed pounds to the library's `kgToLbsNum`. Only the pointer is stale (the comment says lib/weight.ts; the function lives in lib/weightUnits.ts).
- Staff engineer, structure: /home/user/project-nyx/supabase/functions/generate-report/report.ts against lib/signalCopy.ts (7 co-changes of 86 in my own count; the pack's top-20 coupling table lists no report.ts pair): `grep -n "signalCopy\|lib/signal" report.ts` printed nothing, and I found no symbol or constant the two share. On this side the generate-signal pair's hidden contracts are the hand-mirrored mapper (HOT2-1, HOT2-2, HOT2-5) and the saved-row shape (HOT2-6); I found none with lib/signalCopy.ts or lib/signal.ts.
- Staff engineer, structure: /home/user/project-nyx/supabase/functions/generate-report/report.ts:7996-8086 (`buildMedicationPass`) and 4925 (`halfPartition` imported from trial.ts): I looked for the dose attribution or the half-window split being re-derived per surface inside `assembleReport`. Each is computed once and passed to every reader. Held.
- Staff engineer, structure: Not checked, so not claimed: whether `medications.ended_at` can hold a timestamp (HOT2-5's divergence needs one), how often the cases in HOT2-2 and HOT2-3 occur in production (no table rows were read), and the stored-copy versioning of `ReportSnapshot` in savedCopy.ts. The ledger at /home/user/project-nyx/scripts/audit/ledger.json is `[]`, so nothing here repeats a prior ruling. No memory note was used.
- Staff engineer, structure: index.ts row types against their select strings (interfaces 178-442; selects at 1415, 1428, 1445-1462, 1615-1618, 1639-1642, 1653, 1668-1669, 1683-1685, 1702, 1711, 1721, 1745, 1766, 1806): I checked every field of all thirteen interfaces against its select by reading each pair and found no column read by a mapper that the query does not ask for.
- Staff engineer, structure: The pull and the block choosing different trials (index.ts:1580 against report.ts:5325): both call selectReportTrial with the same four arguments (dietTrials, the resolveScope result, the zone, TRIAL_ANCHOR_GRACE_DAYS), so the B-613 lookback cannot be stretched for a trial the block does not describe.
- Staff engineer, structure: The lib/dietTrial.ts and trial.ts pair from the pack (15 PRs; I counted 15 with comm over git log): not a hidden contract. trial.ts:42-80 imports about 38 names, and the per-feeding loop re-calls classifyFeeding (1325, 1431, 1439, 1457) and never re-implements the membership rules. A signature change fails the type check.
- Staff engineer, structure: The other three adapters into the trial predicate agree with the phone's by reading: allowed rows (trial.ts:1911-1924 against lib/dietTrialFacts.ts:743-757), single-food feedings (1961-1970 against 842-852) and doses with their vehicle (1996-2012 against 960-978); the mixed-bowl arm is compared by lib/mealBowls.test.ts:219-220. Only the arrangement adapter has drifted (HOT3-1).
- Staff engineer, structure: Day arithmetic in the two trial rankings: report.ts's dayNumber (1137) parses only YYYY-MM-DD while trial.ts uses localDayIndexOf, so I tried to split them with an instant-valued start or end. diet_trials.started_at and ended_at are both DATE (001_schema.sql:151, 040_diet_trial_lifecycle.sql:114), so they agree on every stored value.
- Staff engineer, structure: trialDietFeedingEventIds can receive one event id twice (trial.ts:1333 and 1446 are not mutually exclusive): both readers wrap it in a Set (report.ts:7155, 7186), so a repeat changes nothing.
- Staff engineer, structure: mapWeightRows (index.ts:694-715) against generate-signal's mapWeightCheckRows (pipeline.ts:580-598): they differ on a non-positive weight and an unknown source. The column has CHECK (weight_kg > 0) (024 migration, line 73), and the report keeps an unknown-source reading for its weight block while leaving it out of the lane, as its comment at 706-707 says.
- Staff engineer, structure: The ai_signals read (index.ts:1527-1533) against generate-signal's prior-row read (generate-signal/index.ts:931-936): the same filter, order and limit, with fewer columns selected.
- Staff engineer, structure: composer.ts:182-193 breaks a same-day trial tie by array order where selectReportTrial uses id: the diet_trials pull is ordered started_at desc, id desc (index.ts:1469-1470), so the first row kept is the highest id and the two agree.
- Staff engineer, structure: trial.ts's length as structure: the TrialBlock interface (661-1015) is a flat type and buildTrialBlock (1175-1884) is one job done once, assembling one block from one computeTrialFacts call. Long, and not a seam; what is wrong with it is comment rot (HOT3-6).
- Staff engineer, structure: Symptom episode collapse is one implementation: detection.ts:3330-3338 (`toEpisodeOnsets`) only forwards to lib/symptomEpisodes.ts, and lib/symptomEpisodes.guard.test.ts scans for a second copy. I looked for another collapse loop in the file and found none.
- Staff engineer, structure: The intake detector pair (detection.ts:4463-5053 and lib/analytics.ts:1162 onward) is a real mirror but a pinned one: lib/intakeDeclineParity.test.ts drives both real detectors over 4000 seeded records in 7 time zones. I tried to break it by adding the one field it does not compare (`noGoodMeal24h`) in a scratch copy; the two sides still agreed on all 4000 (627 fired). Only the missing pin is a finding (HOT4-2).
- Staff engineer, structure: The four 'logged days' counters (detection.ts:5117 `loggingDaysInWindow`, 5278 `loggedDays`, 6080 `loggingDaysIn`, 7148 `loggedDaysIn`) look like one job done four times. They answer different questions on purpose (the R3 ruling written at 219-267: fetch union vs comparison gate, UTC vs local day), and guards/loggedDayParity.test.ts pins the client mirrors to `LANE_SYMPTOM_TYPES.symptomDelta`. Not a finding.
- Staff engineer, structure: `SAFETY_TYPE_ORDER` (detection.ts:8429-8437) is typed over `SafetyFindingType = Extract<Finding, { priorityClass: 'safety' }>['type']`, so a new safety finding type that is not ranked fails the type check instead of falling to the `?? 9` default. I looked for a way to add a safety type without placing it and found none on the server side.
- Staff engineer, structure: `DEFAULT_CONFIG` (detection.ts:2813-3208) and the `DetectionConfig` interface (2256-2810) are long, but they are one flat table declared once with its reasons beside each value. Long is not the finding; the only finding that touches them is where they live (HOT4-6).
- Staff engineer, structure: The one-minute re-log collapse inside the file is one function: `countFlaggedClusters` (detection.ts:8037) is called from the week stats (5189, 5311) and the red-flag detector, and `grep -n INCIDENT_RELOG_DEDUP_MS` shows a single use at 8044. No second copy inside the file.
- Staff engineer, structure: The chronicity hold (detection.ts:8823-9142) replays the shipped `detectChronicity` and `detectWorsening` over a cut record (`replayInputAsOf`, 8982) instead of restating their floors, so it cannot drift from them; the header at 8973-8974 names the equivalence property in detection.chronicityHold.test.ts. I looked for a restated floor in the walk and found none.
- Staff engineer, structure: `detectCorrelations` (detection.ts:3601-4262) is the most-changed function (23 hunks in 90 days) and 326 code lines, but it is one algorithm run once (case-crossover per sign and protein, then one multiple-comparison pass at 4161-4261). I did not find a seam inside it that changes for a different reason, so I am not proposing a split.
- Staff engineer, structure: The timing lanes share their scan: ⑤ and L1 both go through `scanVomitTiming` (detection.ts:6460) and I5 reads the same `timingFeedingsOf` list (4597). The one reader that does not is L2 (HOT4-5).
- Staff engineer, structure: pipeline.ts is one job done once, despite 1,525 lines: I looked for a second definition of the detection config, the summary template or the pipeline itself in index.ts and found none. signalDetectionConfig (pipeline.ts:707) feeds both the fingerprint (index.ts:915) and the run (pipeline.ts:835); templateSummary (pipeline.ts:1508) is what phraseSummaryText returns (index.ts:319); runSignalPipeline is the single path for the handler, the harness and the corpus, and pipeline.test.ts scans it for clock, network and database reads.
- Staff engineer, structure: Flag-off reads in the handler (index.ts:863-910): I tried to find a read made, or an input changed, with every Engines key off beyond the base nine pulls. Each extra read (care context 871, care record 883, weights 889, course dose credit 905) sits behind its own key, and the pipeline re-checks the key before using what it is handed (pipeline.ts:831, 918, 937).
- Staff engineer, structure: The dose pull that is read and then discarded (index.ts:785-798, handed on as `[]` at 961 while SIGNAL_DOSE_LANES_ON is false) looked like waste and a needless way to fail. It is deliberate and pinned (index.test.ts:296-311: read so a failure throws, engine dark until CUL-1425), and the production notes put the matching statement at 550 calls, 15.3 ms mean.
- Staff engineer, structure: A carried safety card bringing back a stale 'your vet knows' or booked-visit line over a partial read (pipeline.ts:1353-1371): carryPriorSafety strips careState, careCarry and bookedVisit at line 1367 before re-emitting, readPriorSafetyEntries (1318) drops anything not a known safety lane or older than 14 days, and holdPriorTier (1342) only ever raises a tier.
- Staff engineer, structure: Row order leaking from the read into detection (pipeline.ts:1264-1275): canonicalRows sorts every one of the seven arrays in SignalRows (615-623) before anything reads them, with the worse intake last on a same-minute tie, so the newest-first paging in index.ts cannot change a finding.
- Staff engineer, structure: Phrased sentences landing on the wrong card: assembleSignal (pipeline.ts:1434) throws when the texts and findings differ in length, and the shell builds texts by mapping result.findings in order (index.ts:984-986).
- Staff engineer, structure: index.ts lines 1072-1440 (the EN-8, EN-9 and EN-10 readers) looked like a second job in the handler file. Each is an exported function with its own fake-client tests (index.test.ts:342-627) and three guards register them by this path, so moving them buys line count only; not raised on its own (HOT5-2's first step puts the main pulls beside them).
- Staff engineer, structure: The four cap-gate copies were checked for drift before being raised as HOT5-8: they are byte-identical today, so no owner sees a different cap rule from one function to the next.
- Staff engineer, structure: lib/sync.ts:175-192 and 308-371 (markSynced / markSyncedInsertOnly / INSERT_ONLY_QUEUE_TABLES): tried to find a push that marks a row rather than the version it sent, or a markSyncedInsertOnly call on a table that can be edited. Every call I read targets a member of the runtime array the type derives from; the version guard is one function done once.
- Staff engineer, structure: lib/sync.ts:4615-4636 with lib/db.ts:277, 283, 292, 396, 402, 488, 494: tried to show that the hydrate fills on vet_visits (channel, questions) set a dirty flag through the triggers and later push a stale column. Every flag trigger carries `WHEN NEW.synced = 0`, so a write to a synced row cannot mark a flag. Held.
- Staff engineer, structure: lib/sync.ts:3636-3837 (CapturePhotoQueue): looked for two near-copies of a photo drain for food photos and medication labels. It is one drain driven by two config objects: one job done once.
- Staff engineer, structure: lib/sync.ts:5530 (reconcileByAbsence): the meals and meal_components ghost sweeps are one function taking the table name; the drift its comment at 5527 records (CUL-2076) is already folded. The full id pull it makes is the prod note's `SELECT meals.id ... ORDER BY id LIMIT OFFSET` at 4,372 calls; at pre-launch volume that is not a finding.
- Staff engineer, structure: lib/sync.ts:1186 and 1227 (serializeQueuePush / startDrain): checked every exported syncPending* entry for a path that calls a drain bare. All go through serializeQueuePush; the one internal call at 6354 uses it directly on purpose and says why.
- Staff engineer, structure: lib/sync.ts:1005 (presyncFoodItems) and 3504 (presyncMedicationItems): looked for per-drain copies of the food pre-sync. One definition each, called by every food-referencing drain.
- Staff engineer, structure: lib/sync.ts 4161-5527, all nineteen hydrators: tried to find a column selected but not written, written but not selected, or missing from a conflict update, using two scratch scripts against the real local schema constants. No drift today; the columns not refreshed on conflict are identity and created_at only, and the created_at inconsistency is already tracked in the file as CUL-936 (comment 4808-4816), so not raised.
- Staff engineer, structure: lib/sync.ts:6169-6173 device_claim: it is sent to analyze-vomit and no server code reads it (`grep -rniE 'device_?claim' supabase/` -> nothing). lib/localSchema.ts:664-666 documents that the server ignores it until CUL-1437, so this is a stated deferral, not dead code.
- Staff engineer, structure: The 17 Remote* interfaces (lib/sync.ts:4029-4159) and the QueueTable union (133-157): long flat tables, one entry per synced table, each read by one hydrator or drain. Not a finding.
- Staff engineer, structure: scripts/audit/ledger.json is an empty list, so nothing here repeats a ruled or declined item.
- Staff engineer, structure: lib/dietTrialCard.ts is one job done once: I tried to split it and could not find a seam that changes for a different reason. It is a pure resolver with no database or React import; TRIAL_CARD_DISCLOSURES (1436-1528) is a flat table read by planTrialCard (1540); stateFor (1585), registerFor (1231) and trialManageVerb (1644-1697) are exhaustive switches; withholdingReasons (877) is the single list both the card (resolveTrialCard 1712) and the Home strip (resolveTrialStrip 3295) read. Its 26 changes in 90 days are new clinical rulings landing in the one place they belong. The two exceptions are small and raised as HOT7-4 and HOT7-5.
- Staff engineer, structure: guards/homeWrites.test.ts does see the newer writers in lib/vetVisits.ts: I expected its hand list at line 325 (four helpers) to have missed attachToVisit, takeOffVisit, moveToVisit and the rest, but writers are derived by liveWriters() (line 702) and line 1099 tests the link writers by name, so a new writer in this file is not invisible to Home's write classes.
- Staff engineer, structure: lib/vetVisits.ts reads of medications and diet_trials with no `deleted_at IS NULL` (readActiveCourses 2248, readAttachCandidates 3145, readVisitLinks 963) are correct: neither local table has a deleted_at column (checked with `grep -n "CREATE TABLE IF NOT EXISTS medications" -A40 lib/*.ts` and the same for diet_trials).
- Staff engineer, structure: The live and cancelled appointment predicates in lib/vetVisits.ts are each written once: LIVE_APPOINTMENT_SQL (728) and CANCELLED_APPOINTMENT_SQL (1832) are reused by every read and write that needs them; I looked for a hand-spelled copy that had drifted and found none in the file.
- Staff engineer, structure: The five raw UPDATEs that set vet_visit_id and visit_origin together (lib/vetVisits.ts:2452, 2931, 3062, 3096, 3339) look like copy-paste but are a registered set: the comment at 2915-2919 names guards/visitOriginWriters.test.ts as the pin, and that guard file exists. I did not open the guard to confirm each line is registered, so this is held on the comment plus the file's existence, not on a run.
- Staff engineer, structure: Date edits on the exam page cannot bypass the care-answer retraction today: app/vet-visits/[id].tsx:620-627 routes the date through moveVisitDateTakingOff only, and the VisitSheet save at 600-605 sends no visitedAt. That is why HOT7-6 is rated harm none.
- Staff engineer, structure: The no-time booking sentinel (local midnight means 'no time given', lib/vetVisits.ts:77-93, appointmentTimeKnown 94) is a documented and accepted limit in the code, with its one reader and one writer (composeScheduledAt 119, decomposeScheduledAt 158) side by side; not re-raised.
- Staff engineer, structure: Not verified and so not raised: the pack lists one `as any` in lib/vetVisits.ts and I did not locate it while reading; and readAppointmentForVisit (2111-2117) uses LIMIT 1 with no ORDER BY where the two sibling spellings of 'the booking that names this visit' (lib/vetVisits.ts:1175-1180, lib/visitQuestions.ts:46-55) order by created_at, but I could not establish that two live bookings can name one visit, so it stays a note.
- Staff engineer, structure: Edge Function redeploys: I tried to show that a copy edit in lib/signalCopy.ts redeploys a function (C-26). It does not. Walking the lib modules the functions import (`grep -rhoE '(\.\./)+lib/[a-zA-Z0-9_]+\.ts' supabase/functions`) and their own `./` imports gives a closure of 45 modules and signalCopy.ts is not in it.
- Staff engineer, structure: A server finding type the client union lacks (weight_loss, gap_shortening) reaching evidenceText or sampleLine (lib/signalCopy.ts:681, 1194-1224): the functions do print the eating sentence for it (probe.ts: 'C weight_loss evidence = Something in Miso's recent meals stood out in what you logged. Call your vet today.'), but every render path refuses an untitled type first (components/home/SignalZone.tsx:1046, lib/signalScreen.ts:1519, components/surfaces/signal/SignalLeadCard.tsx:103), and adding the type to the union would fail the type check at line 681. Fine as built.
- Staff engineer, structure: The mirrored values are equal today, apart from the one sentence in HOT8-4. probe4.ts: localHourBand 0 mismatches over 24 starts by 12 widths; hasBannedSignalVocabulary 0 of 7; STOOD_DOWN_TTL_DAYS 7 and 7; NO_GOOD_MEAL_HOURS 24 and 24; NO_GOOD_MEAL_CLAUSE equal; all seven symptom labels equal. The reassurance and causal regexes (lib/signalCopy.ts:2998, 3001; phrasing.ts:875, 878) are the same text.
- Staff engineer, structure: The cross-pet banner's order against the engine's (lib/signalCopy.ts:2718-2763; detection.ts:8430-8450): the numbers differ (client 0 to 4 with 2.5 for refused-then-vomited; server 0 to 5 with 3.5) but the order over the five types the client carries is the same. weight_loss is absent from the client's allow-list by its stated design (2708-2710) and is dark behind a flag (components/home/SignalZone.tsx:675).
- Staff engineer, structure: The two ask pickers, stripAskLine (lib/signalCopy.ts:3223) and signalHomeAsk (lib/signalHomeLine.ts:77): they test the cat floor, sustained refusal and refused-then-vomited in a different order. Read arm by arm, they give the same class of ask for every known trigger and species, and guards/incidentAskWords.test.ts check 2 drives both for unknowns. I could not run the cross product (signalHomeLine imports lib/db.ts, which needs Expo), so this one is read, not measured.
- Staff engineer, structure: Flat tables and one job done once, not findings: coverageCopy (548-600), the quiet-line strings (379-397), STRIP_ASKS (3065-3077), backBecauseCopy (3381-3400), the fold strings (3367-3372), TRIAL_RTM_CONFOUND and the density lines (1269-1297, 2226).
- Staff engineer, structure: The floor re-phrase for a refused usual food, and for a one-day dip, matches the server byte for byte (probe5.ts: 9 of 12 cases equal; the three that differ are the multi-day form in HOT8-4).
- Staff engineer, structure: bannerCopy screens a stand-in for the pet's name and the food label instead of the owner's words (2857-2881). It looks like a hole in the guardrail; it is the fix for one (a food called 'Healthy Weight' silenced a real safety banner), and the template words are still screened.
- Staff engineer, structure: /home/user/project-nyx/lib/dietTrial.ts and /home/user/project-nyx/supabase/functions/generate-report/trial.ts (pack: changed together in 15 PRs, 49%): not a hidden contract. trial.ts imports the predicate directly at lines 60-81, so the pair co-changes because one calls the other, and the compiler catches signature drift. The one hand-mirrored piece, the bowl adapter (feedingOfBowl in /home/user/project-nyx/lib/dietTrialFacts.ts:871-905 against toTrialFeeding in trial.ts:1928-1969), is parity-pinned in /home/user/project-nyx/lib/mealBowls.test.ts, and bowlFoodType is identical in lib/mealBowls.ts:129-133 and supabase/functions/_shared/mealBowl.ts:130-134. The only defect found is a comment at trial.ts:1926 that names a test file, lib/dietTrialFactsBowl.test.ts, which does not exist.
- Staff engineer, structure: /home/user/project-nyx/lib/db.ts:490 writes the literal 63 and lines 497-504 write the bit literals 1, 2, 4, 8, 16, 32 inside trigger SQL, apart from /home/user/project-nyx/lib/visitFieldFlags.ts:11-26. I expected drift; it is pinned by /home/user/project-nyx/lib/syncVisitFields.test.ts:238 (the bits reduce to VISIT_FIELDS_ALL) and :252 / :446 (the flag a real engine's trigger writes equals VISIT_FIELDS_ALL).
- Staff engineer, structure: The three trigger installers in /home/user/project-nyx/lib/db.ts (346, 442, 533) look like one function copied three times. The differences are deliberate and documented: the dirty flag marks only rows never covered, the recheck and fields flags mark on every install. One job done three times on purpose, not drift.
- Staff engineer, structure: /home/user/project-nyx/lib/dietTrial.ts:868 trialFoodKey restates lib/food.ts foodIntakeKey rather than importing it (to keep lib/food.ts out of the Edge closure). The docstring at 863-866 says a cross-product test holds them equal and /home/user/project-nyx/lib/dietTrialFoodKey.test.ts exists; I confirmed the file is present but did not open it.
- Staff engineer, structure: /home/user/project-nyx/lib/db.ts:1377-1392, updateEvent's ifTimeStill guard, compares occurred_at as a string. C-40 does not apply: it compares the row's stored value with the same value as the caller read it, so both sides carry one spelling. The comment there says so and it is sound.
- Staff engineer, structure: The four by-id updates in /home/user/project-nyx/lib/db.ts (updateMealFood, updateMealIntake, updateDoseAdherence at 1980, updateDoseHowGiven at 2000) all throw when changes is 0; I looked for a silent zero-row write (C-39) and found none.
- Staff engineer, structure: /home/user/project-nyx/supabase/functions/ask/tools.ts:1470-1489 gates its trial status on the stored status field rather than isTrialRunning. I checked whether that is a second off-diet predicate (spec rule R-5 allows one); it is not, it reports whether a trial exists, consistent with lib/dietTrial.ts:324-332, and ask computes no off-diet verdict of its own.
- Staff engineer, structure: /home/user/project-nyx/lib/dietTrial.ts:1632-2361, about 730 lines of types including TrialFacts (1982-2361), is a long flat declaration table with one reason to change. Not a finding. Likewise the narrow-population tally repeated at 3253-3261 and 3303-3312 is nine lines inside one function and too small to cut.
- Staff engineer, structure: supabase/functions/_shared/incident-analysis.ts:3037: the catch awaits revalidateForFailure() outside any try, just before the rescue write, which looked like a way to lose the rescue. It cannot: revalidateMayWait (supabase/functions/_shared/incidentMayWaitEvidence.ts:197-257) wraps its whole body in try/catch and never throws.
- Staff engineer, structure: supabase/functions/_shared/incident-analysis.ts:2844-2849: the partial-read collapse looked like it could drop a present red flag. It cannot: both descriptors derive visual flags from the structured columns at parse (analyze-vomit/index.ts:259-265, analyze-stool/index.ts:327-331) and applyEscalationFloor runs before the collapse.
- Staff engineer, structure: supabase/functions/_shared/incident-analysis.ts:67-83: the verdict, tier and floor vocabularies shared with the phone are a real import of lib/incidentVerdict.ts, lib/incidentTier.ts and lib/incidentFloor.ts, not a mirrored copy, so there is no hidden contract on this side of the file.
- Staff engineer, structure: supabase/functions/_shared/incident-analysis.ts:1998: the foreign_material to suspected_foreign_material translation is the only crossing between the two flag vocabularies in the file; the places that mix them (1276, 1282) are consistent.
- Staff engineer, structure: supabase/functions/_shared/incident-analysis.ts as a whole: 3,177 lines but 1,314 are comment lines (`grep -c "^\s*//"`), and sections 104-1508 (floor, write-back, never-clobber, failure write) are pure functions each doing one job once. Only the orchestrator (2230-3176) and the gate/image passengers are raised.
- Staff engineer, structure: lib/signalScreen.ts:1069-1088: the phone's placement of the engine's windows matches detection.ts:5589-5594 and 5660-5662 and is one day wider each side, so today's drift risk errs toward masking, not toward a false clear.
- Staff engineer, structure: lib/signalWindows.ts:73 (used by signalScreen's loader): the 180-day mirror of the engine's lookback is pinned by lib/signalWindows.test.ts:480-484 and the symptom-type list by guards/loggedDayParity.test.ts, so those two halves of the app/engine contract cannot drift silently.
- Staff engineer, structure: lib/signalScreen.ts:474 versus 1689: two spellings of the bout key looked like drift, but the two maps (tiles and photoless) are never compared with each other, so no mismatch can surface.
- Staff engineer, structure: lib/signalScreen.ts:791-961 buildSignalScreenModel: pure, one job, and findingTracksPattern (397-422) is an exhaustive switch with a never default, so a new finding type fails the type check rather than falling through. The file's 1,749 lines are types, composers, one builder and one loader in that order; I do not raise its length.
- Staff engineer, structure: lib/signalScreen.ts:665/728 and 1130/1732: two owner-facing sentences are templated twice each. Same file, same wording today, too small to raise.
- Staff engineer, structure: components/log/FAB.tsx:1775-2009 (styles) and 69-144 (choreography constants) are flat tables. FAB.tsx:829-832 whileOpen guards every pill action against a close or redeal double-fire, and the recent-foods read at 996 and 1012-1014 is keyed by sequence and pet, so a stale read cannot land on another pet's fan.
- Staff engineer, structure: The widget's link into the Pet tab (`nyx:///profile?pet=…&src=widget`, built at widgets/CulpritWidget.tsx:130-134, read by `widgetTrialFromParams` at lib/profileFocus.ts:75-83) is a contract across folders with no import, and it is pinned on both sides: widgets/CulpritWidget.test.ts:214 asserts the literal link, lib/profileFocus.test.ts drives the parser, and app/(tabs)/profile.widgetLink.test.tsx drives the screen. Tried to find a param one side sends that the other ignores; found none.
- Staff engineer, structure: Neither file in this slice appears in the pack's coupling table (searched pack.json for both paths: only their hotspot rows and one slow-test row). The hidden contracts were looked for by reading instead: the widget link (pinned, above) and the call screen's `fresh`/`also` params (unpinned, HOT11-5).
- Staff engineer, structure: Another pet's rows on the Pet tab after a failed read or a switch (app/(tabs)/profile.tsx:261-286, 991-995; lib/petScopedRead.ts): tried a failed read for pet B after pet A loaded, and a late result for A after switching to B. `viewForPet` returns loading for any read whose `petId` is not the pet on screen, `settlePetRead` keeps old rows only for the same pet, each loader drops a late result (656, 745, 842), and `rowIsOnScreenPet` backs every row action. It holds, except the Vet card's un-read in HOT11-8, which never shows the wrong pet.
- Staff engineer, structure: The three one-shot doors in profile.tsx fire once each: the pending ref is cleared before the side effect at 467-468, 528-529 and 562-563, the blur cleanup at 391-397 drops all three, and a named pet that is gone or no longer active is dropped, never landed late (435-438, 523-526, 558-561). Tried a re-entrant effect and a stale closure; neither double-fires. The duplication is HOT11-7; the behaviour is right.
- Staff engineer, structure: Day math and adherence copy are not re-derived in the Pet tab: `buildRegimenDisplay` (profile.tsx:117-163) only composes `regimenDaysElapsed`, `computeRegimenCompliance`, `regimenComplianceLine`, `regimenFlagLine`, `doseCourseProgress` and `courseReachedPlannedEnd` from lib/medications, and the null day count is guarded at 124-125 and 1467-1468. Tried to find a second day counter or a percent computed in the screen; none.
- Staff engineer, structure: The optimistic dose tally and its Undo (profile.tsx:885-901, 1112-1121): tried a double decrement and a negative count. `countedDose` is cleared before the state update, the match is on the event id, and the decrement clamps at zero. A focus read landing between the log and the Undo can under-read by one until the next focus, which is the safe direction the comment at 850-857 states.
- Staff engineer, structure: At most one Modal on the call screen (app/vet-visits/after.tsx:138-147, 1674-1773): `Sheet` is a discriminated union and each of the four sheets mounts only on its own `kind`; the confirms are `Alert.alert`, not RN Modals. Tried to reach two mounted at once; the type does not allow it.
- Staff engineer, structure: The call screen's typed-field autosave (after.tsx:417-446, 640-655): tried two triggers (debounce and blur) writing the same change twice, and a write that began before a later edit. Flushes are chained on one promise, each diffs the form against `recordRef`, and the record is merged onto its current value at 432-440, so the second flush writes nothing and a *Set* landing mid-write keeps its date.
- Staff engineer, structure: The style blocks (profile.tsx:1765-1997, after.tsx:1802-1837) are flat tables of theme tokens, one entry per use, and the long comments beside them record rulings. Long, not a finding.
- Staff engineer, structure: `toRegimen` (after.tsx:1782-1800) and `openEditRegimen` (profile.tsx:1030-1043) both build a `Regimen` field by field; both are checked against the interface at components/profile/AddMedicationModal.tsx:61-77 (15 fields, all present in both and in the select at profile.tsx:673-675). No drift.
- Reliability engineer, offline and sync: A row marked synced before the server acknowledged it: could not build one. pushRows marks only the ids the upsert's `.select('id')` returned and records the rest as RLS-filtered (lib/sync.ts:932-944); the isolation path marks per row after the same check (918-927); markSynced matches `id = ? AND updated_at IS ?` so an edit made during the request stays queued (308-337); the three object queues mark only after the row upsert's error is checked (2470-2475, 3136-3143, 2610).
- Reliability engineer, offline and sync: A row queue wedged by one bad row: could not. Any non-transient batch error makes pushRows re-send each row alone (lib/sync.ts:908-929), the four terminal codes park at once and anything else parks at 25 (applyFailurePolicy 422-455), and every drain's SELECT excludes parked rows. The only partial wedge found is one slot per refused photo (REL1-5).
- Reliability engineer, offline and sync: Insert-only retry after a lost response: care_acknowledgements (lib/sync.ts:5887) and the vet_calls / follow-up insert loop (5970) treat 23505 on the row's own id as landed, so a resend of a row that did land is not parked as a duplicate.
- Reliability engineer, offline and sync: reconcileByAbsence deleting a live meal: could not. It refuses an empty server answer beside synced local rows (lib/sync.ts:5562), re-asks the server about each candidate by id, and drops the whole pass if the canary id is missing from that answer (5574-5589).
- Reliability engineer, offline and sync: Single-pass LIMIT drains leaving a backlog that sign-out or a report then ignores: flushForSignOut re-counts after the flush and returns the count for the UI to ask (lib/session.ts:127-143), and lib/pdf.ts flushAndCount counts, syncs and re-counts, so an over-limit backlog is warned about, not silently wiped or omitted.
- Reliability engineer, offline and sync: The pack's discarded promises and empty catches, for this slice: PACK.md line 143 lists the 63 discarded promises by file and lib/sync.ts is not among them; line 141 puts all 3 empty catches in lib/examRoom.ts. So none of either is in lib/sync.ts. The nearest things here are fire-and-forget pushes that do sit on owner-write paths (sendWhatWaitedOnVisits, lib/sync.ts:1802-1819) and each carries a `.catch` that logs and leaves the row at synced = 0; the one swallowed rejection, `active.catch(() => {})` at 1179, is the trailing-run wait, and the active run's error still reaches its own caller. The bare `catch {` at 3030, 3227 and 6163 each return null for unparseable input and write nothing.
- Reliability engineer, offline and sync: Hydration overwriting an unsent local edit: every hydrate upsert read carries `WHERE <table>.synced = 1` on its conflict arm (for example lib/sync.ts:4267) on top of the last-write-wins filter, so a pending local edit survives a pull.
- Reliability engineer, offline and sync: Row marked synced before the server answered: nothing in this slice sets synced = 1. Every owner write in /home/user/project-nyx/lib/db.ts (softDeleteEvent 1254, updateEvent 1370, updateMealFood near 1481, updateMealIntake near 1505, updateDoseAdherence near 1986, updateDoseHowGiven near 2006) sets synced = 0, sync_attempts = 0, sync_error = NULL and moves updated_at, so each re-queues the row.
- Reliability engineer, offline and sync: The pack's discarded promises in /home/user/project-nyx/lib/signal.ts (lines 1011, 1087, 1088, 1147, 1149, 1262 by `grep -nE '\.catch\(\s*\([^)]*\)\s*=>\s*(\{\s*\}|undefined|null)\s*\)'`): only 1087 and 1088 touch what an owner logged (the push of events and meals before a Signal rebuild). I could not make them hide a loss: the drain records its own failures on the row, readSignalRecordGaps (1066-1074) re-reads every queue afterwards and a failed read answers unsent, and the owed-rebuild token is cleared only on `!error && !capped` (1100-1110). The other four are Signal rebuild kicks, not owner writes.
- Reliability engineer, offline and sync: The four discarded promises in /home/user/project-nyx/lib/analysis.ts (176, 177, 220, 221) are the push of the event and its photo rows before an analysis call. They sit on an owner-write path, but a failed push makes the invoke answer with an error, `invoked` stays false (line 183) and a waiter retries; the rows stay queued. The one in /home/user/project-nyx/lib/recoveryDeepLink.ts:424 waits on an auth reconcile, not an owner write.
- Reliability engineer, offline and sync: The three empty catches in /home/user/project-nyx/lib/examRoom.ts (85, 210, 235) are inside JavaScript strings injected into the report WebView (the post() bridge and the frame lock); none is on a path that writes owner data.
- Reliability engineer, offline and sync: A calm Signal from a server call that wrote nothing: in /home/user/project-nyx/supabase/functions/generate-signal/index.ts the only 200 that writes nothing is `cap_reached` (around 655-680), and runRegen handles it at /home/user/project-nyx/lib/signal.ts:1100.
- Reliability engineer, offline and sync: An offline correction to a read claimed as saved: /home/user/project-nyx/lib/analysis.ts:554-573 returns 'failed' on an error and 'read_changed' on zero rows, and /home/user/project-nyx/components/event/VomitAnalysisSection.tsx:622-654 says 'Could not save'.
- Reliability engineer, offline and sync: A photo lost silently after capture: /home/user/project-nyx/lib/storage.ts:128-155 persistCapture falls back to the cache path on a failed copy, and if that file later vanishes the drain's failure record (/home/user/project-nyx/lib/sync.ts:3147-3154) parks the row where getSyncStatus counts it. Images cannot upload empty because prepareAttachmentUpload re-encodes and throws on failure. uploadPhoto (/home/user/project-nyx/lib/storage.ts:254-276) has no empty-bytes check for a pass-through file such as a PDF, but I found no path that produces a zero-length one, so it is not raised.
- Reliability engineer, offline and sync: The unawaited initDb at /home/user/project-nyx/app/_layout.tsx:159 against the watermark reset at /home/user/project-nyx/lib/db.ts:752-758: each rehydrated table reads its watermark just before its own fetch late in the pull cycle, so the reset would have to lose a race with several network round trips, and a failed step leaves the watermark in place and re-pulls.
- Reliability engineer, offline and sync: The recovery link fired twice or two reconciles at once: /home/user/project-nyx/lib/recoveryDeepLink.ts:375-376 (lastHandledUrl) and 199-206 (reconcileInFlight) both held.
- Reliability engineer, offline and sync: A queue one bad row can wedge: the queues themselves are in /home/user/project-nyx/lib/sync.ts, outside this slice; from this slice the quarantine fields are reset on every owner edit (/home/user/project-nyx/lib/db.ts:1366-1370) and the gap counts in /home/user/project-nyx/lib/syncQueue.ts:780-836 read all queues device-wide, so a parked row is counted, not hidden.
- Reliability engineer, offline and sync: lib/vetVisits.ts:2518-2558 (logVisitFromAppointment, called at lib/visitDaySave.ts:131): tried to leave a visit with no booking behind it, or mint a second visit for one booking. The INSERT and the booking UPDATE share one transaction and a zero-row UPDATE throws inside it, so both roll back; visitDaySave.ts:138-146 then re-reads the booking to tell 'already saved' from a failed write and rethrows the original error otherwise.
- Reliability engineer, offline and sync: Row marked synced before the server acknowledged it: none of the five slice files writes the flag. `grep -n "synced = 1\|synced=1\|markSynced" lib/trialContaminant.ts lib/visitDaySave.ts lib/getReadyBuild.ts lib/visitPaperwork.ts lib/notifications.ts` returns nothing (exit 1). Every capture lands at synced = 0 inside a transaction (lib/vetDocumentCapture.ts:657-688) and the push is kicked only after the local commit (lib/visitPaperwork.ts:233-236, 283-284, 319-320).
- Reliability engineer, offline and sync: The pack's discarded promises in this slice (its pattern matches five lines; the pack table lists lib/getReadyBuild.ts 2): lib/getReadyBuild.ts:111 and :121 are reads, and their failure becomes `signalUnavailable` or the fail-closed trial state, not silence. lib/visitDaySave.ts:142 is a re-read in the error branch of the visit write and the original error is rethrown at 145. lib/trialContaminant.ts:1258 and lib/visitPaperwork.ts:111 only keep the serialising chain alive; the promise handed to the caller keeps its rejection. None sits where an owner's write could fail unseen. The pack's empty-catch pattern matches nothing in the slice.
- Reliability engineer, offline and sync: A queue one bad row can wedge: the three AsyncStorage stores drop a malformed entry on its own (lib/visitPaperwork.ts:73-89, lib/visitDayPlan.ts:92-107, lib/visitHeldSwitch.ts:54-69), refuse to write over a read that threw (`answered: false`), and are pruned to 20 entries. A paperwork document linked to a visit that has not reached the server is held, not refused: lib/sync.ts:2522 gates the vet_documents drain on `visitLandedSql`, and lib/sync.ts:1808 re-sends documents the moment a visit lands.
- Reliability engineer, offline and sync: The visit page reading a trial choice that Save has just dropped: `readDayPlan` awaits the store's chain first (lib/visitDayPlan.ts:130-133) and the forget is queued at lib/visitDaySave.ts:158 before Save resolves, so the page Save opens (app/vet-visits/[id].tsx:359) cannot see it in the ordinary path. REL3-2 is only the kill and failed-write cases.
- Reliability engineer, offline and sync: applyPlan discarding `linkTrialToVisit`'s refusal (lib/visitDaySave.ts:213): on the Today face the trial offered began on or before the visit's day and is running (hooks/useTodayVisit.ts:403-405), and lib/visitClaim.ts:127-139 allows exactly that case, so a refusal that owes the owner a reason is not reachable there short of an unreadable start date. The header at visitDaySave.ts:52-54 ('no claim window is consulted') is out of date with line 211-212, which is a comment fix only.
- Reliability engineer, offline and sync: A stale five-minute trial context after a trial is started, ended or its list changed (lib/trialContaminant.ts:1074-1075; `clearTrialContextCache` is called only at sign-out, lib/session.ts:422): every trial writer ends in `notifyTrialChanged` (lib/dietTrialSetup.ts:50-52), which reloads `useDietTrial`, whose standing-note read forces a fresh context (lib/dietTrialFacts.ts:1175). Holds while a `useDietTrial` for that pet is mounted, which Home's is (app/(tabs)/index.tsx:137). Read, not run on a device.
- Reliability engineer, offline and sync: lib/getReadyBuild.ts:79-262: tried to make a failed read look like a quiet record on the page an owner reads before the exam room. Each read keeps failure apart from empty (`findings` null vs [], 'unreadable', `petDeclines` null), the two network reads are bounded at 4 s by `answeredWithin` (55-69), which only ever races a SELECT, and hooks/useBookedVisit.ts:139-146 keeps the earlier rows and says the read failed.
- Reliability engineer, offline and sync: lib/notifications.ts:468-469 (cancel, then schedule, not atomic) and the ignored `scheduleCategory` result at 529 and 542: a throw between the two leaves no schedule, but the next reconcile sees desired-and-not-scheduled (324-332) and schedules again; it runs on every app foreground (hooks/useNotificationScheduling.ts:50).
- Reliability engineer, offline and sync: lib/trialContaminant.ts:1514-1549 and 1614-1655: every failure in the log-time heads-up is caught and returns silence without spending the ledger (the spend is `noteTrialFlagShown`, called only once the heads-up is on screen), so a failed read costs one heads-up that the next feeding of that food raises again; the meal is already saved before any of it runs.
- React Native performance engineer: app/_layout.tsx: what it starts before first paint. At module load: SplashScreen.preventAutoHideAsync (72), startReducedMotionRead (77), installCrashHandlers (82), clearExamCopy (88). In render, above the gate: useFonts (107), useSync (109), useWidgetSnapshots (112), useSyncTimezone (115), useNotificationScheduling (120), useFollowUpNotificationSync (123), useVetReminderSync (127). In mount effects: initAppConfig and hydrateBetaOptIns (136-141), lockPortrait (151), purgeRetiredStorage (157), initDb (159), the cold-start auth read of three values in parallel (201-218), the deep-link and auth listeners (343-347). None of it is awaited by the render: the only gates are the four fonts and the Reduce Motion read, which is bounded at 1000 ms (store/reducedMotionStore.ts:39). The session-keyed hooks do nothing until a session exists.
- React Native performance engineer: app/_layout.tsx: the 8 discarded promises the pack counts are lines 72, 136, 141, 144, 276, 332, 440 and 468. Each is a best-effort call (splash control, cached config, beta opt-ins, config refresh, auto-refresh restart) that no render or route waits on; I could not make any of them hold the splash or the first screen.
- React Native performance engineer: app/_layout.tsx:489-521: the 26 Stack.Screen lines do not load their route modules at launch. node_modules/expo-router/build/useScreens.js:537 hands react-navigation `getComponent: ()=>getQualifiedRouteComponent(route)`, which requires a route's file only when its screen renders.
- React Native performance engineer: app/(auth)/index.tsx:35-56 with app/_layout.tsx:310-313: a signed-in owner's first screen after the splash is the Landing, then a replace to the tabs. It looks like a wrong-screen flash but is a written decision (the night ground and moon as a brand beat, the login buttons held while isLoading), so I left it.
- React Native performance engineer: app/(tabs)/index.tsx:389-396: Home's scroll handler keeps the offset in a ref and only sets state while the Noticed grid is open, at a 100 ms throttle. Scrolling Home does not re-render the feed.
- React Native performance engineer: app/(tabs)/index.tsx:145-161: the intake-decline read lists both hydrationTick and todayEvents, so one sync runs it twice. It is two bounded local queries behind a cancel flag, over-triggered on purpose for the withhold of a reassuring line; the cost does not justify touching a safety read.
- React Native performance engineer: app/(tabs)/index.tsx and app/(tabs)/profile.tsx: the lists drawn with map inside a ScrollView are today's rows only (hooks/useEvents.ts:22-23 reads from local midnight) and a pet's active conditions and regimens. No unbounded list is drawn this way in the slice.
- React Native performance engineer: components/log/FAB.tsx: every one of the 19 Animated calls passes useNativeDriver: true and none passes false (grep -c), so the fan, the veil and the disc do not animate on the JS thread.
- React Native performance engineer: components/log/FAB.tsx:994-1030: the recent-foods read re-runs on every sync tick and on each new row of today although its answer cannot change within a day. That re-read is a PM ruling (comment at 964-972, 2026-10-08) to pick up archived foods and removals; it never lands under an open menu and only the newest read's answer is kept.
- React Native performance engineer: hooks/useSync.ts:72-77 with lib/coldStart.ts:41-45 and components/ColdStartOverlay.tsx: the blocking cold-start cover shows only when the device is online, has never read this account and holds no local rows. A returning device is never blocked by sync.
- React Native performance engineer: Lint leads in the slice: app/(tabs)/profile.tsx:285 makes a new empty array each render while the list is loading, so the effect at :473 re-runs per render, but it calls a ref-guarded no-op and sets no state; the `activePet` warnings at :599, :633, :659, :748 and :844 are callbacks keyed on activePet?.id on purpose; app/_layout.tsx:448 omits two stable zustand actions. None is a state loop.
- React Native performance engineer: scripts/audit/ledger.json is an empty list, so nothing here repeats an earlier ruling.
- React Native performance engineer: app/vet-visits/[id].tsx:399-415 (lint lead: focus callback missing dependency `id`): the callback depends on `load`, and `load` is rebuilt whenever `id` changes ([id].tsx:395 deps `[id, nameHeldSwitch]`), so a route change cannot run a stale read. Not a bug.
- React Native performance engineer: components/home/SignalZone.tsx:799-815 (lint lead: 'unnecessary' deps signalTick and hydrationTick): they are deliberate re-read triggers for the vet-door read, which is local SQLite only (lib/emergencyDoorRead.ts: Promise.all of loadEmergencyFacts and loadLookWithheldFacts, a few queries) and is skipped unless the zone is quiet. I could not make this cost anything a person would see.
- React Native performance engineer: components/home/SignalZone.tsx:1071-1117 (LiveStack): a .map over the server-ranked findings keyed by foldIdentity. It is a handful of cards, not a long list in a ScrollView, so a FlatList would gain nothing.
- React Native performance engineer: components/home/SignalZone.tsx:82 and 686-696, hooks/useGapWarning.ts: Home's skeleton is boxed at 1500 ms and the gap read at 1500 ms, so Home itself never hangs on a read; the residual is only the 'building' wording in PRF2-2-04.
- React Native performance engineer: app/vet-visits/after.tsx:417-446 and 640-655 (typing): each keystroke re-renders ContactAfterScreen, but the write is debounced 600 ms, serialised through one flushing chain, and sends only the changed fields, so typing a sentence is one local write, not one per key.
- React Native performance engineer: components/event/VomitAnalysisSection.tsx:402-413 and the StoolAnalysisSection twin: the minute tick and the re-fetch run only for a 'call today' read that may wait; the three-second poll is gone in favour of a realtime watch with fallbacks at 8, 20 and 40 s; neither file decodes an image.
- React Native performance engineer: components/event/VomitAnalysisSection.tsx:768-770 and StoolAnalysisSection.tsx:704-706 (read words painted only after a network read): this is a deliberate privacy choice, lib/readCopy.ts never stores read_text on the phone, so I did not raise it as a slow first paint.
- React Native performance engineer: app/_layout.tsx:72,136,141,144,276,332,440,468 (the eight discarded promises): each is a fire-and-forget splash, config or token-refresh call whose failure has a designed fallback (fail-closed config, system font, next foreground); none can hold the splash or the first paint.
- React Native performance engineer: components/event/VomitAnalysisSection.tsx:441-489: the record screen hands the read section hasPhoto false and then true on open (see PRF3-3-01), which looked like it could invoke the vomit read twice. It cannot: the mount trigger `start` depends on [eventId, fetchRow, beginWatch] only, and it awaits awaitAnalysisChain before any invoke, so the flip re-renders the section and asks the server nothing.
- React Native performance engineer: app/event/[id].tsx:243-245 and :956: a JS onScroll handler at scrollEventThrottle 16 on every record looked like per-frame work. It writes one number to a ref and sets no state, so no render follows a scroll event; the offset is used only by revealInScroll (258) for the trial heads-up line.
- React Native performance engineer: components/ui/MealCompletionCard.tsx:254-258 and components/motion/completionMotion.ts: the card's rise, fades and halo looked like candidates for JS-driven frames. Command `grep -c "useNativeDriver: true" components/motion/completionMotion.ts` gives 11 and `grep -c "useNativeDriver: false"` gives 0; the stepper's crossfade in the card is native driven too. The card stays opaque under its shadow (1207-1213, reasoned at 106-109).
- React Native performance engineer: app/event/[id].tsx:197-210: the saved-reports count is a network read (up to two PostgREST counts, lib/savedReportsWithPhoto.ts:32-45) and loadAll builds a new attachment object on every focus (351), which looked like a re-query per focus. The effect is keyed on the three primitives attachmentId, attachmentPath and eventPetId, so it runs once per photo, not per focus.
- React Native performance engineer: app/event/[id].tsx:74 and :971-974: the hero looked like a full-size decode. The remote path is a signed transform capped at MAX_EDGE_PX (1600) with the raw URL only as a fallback, and the same URI feeds the full-screen viewer so nothing is fetched twice. The local path draws the persisted capture through React Native's Image into a fixed-height hero; I could not show from code that it decodes at capture size, so it is not raised (an Instruments allocation trace on a 12 MP capture would settle it).
- React Native performance engineer: app/_layout.tsx, read 1-555 because the task asks what it starts before first paint (slice 1 owns the file; I did not open the six hooks). At module load: SplashScreen.preventAutoHideAsync (72), startReducedMotionRead (77), installCrashHandlers (82), clearExamCopy, a synchronous directory check and delete (88). On the first render, before the gate: useFonts with four faces (107), useSync (109), useWidgetSnapshots (112), useSyncTimezone (115), useNotificationScheduling (120), useFollowUpNotificationSync (123), useVetReminderSync (127). In first effects: initAppConfig and hydrateBetaOptIns (136, 141), lockPortrait (151), purgeRetiredStorage (157), initDb not awaited (159), then either the recovery link handler (195-198) or initColdStart, whose three reads run in parallel (214-218: loadPersistedRecoveryGate, loadRecoveryPhase, supabase.auth.getSession), the Linking listener (343) and onAuthStateChange (347), which calls refreshAppConfig once a session exists (440). The eight discarded promises are lines 72, 136, 141, 144, 276, 332, 440 and 468 (`grep -n "catch(() => {})" app/_layout.tsx`). None of them holds the first frame: the render gate at 453-474 waits only on fonts and the Reduce Motion answer, and the three completion cards mount after it and return null with no payload (MealCompletionCard.tsx:762).
- React Native performance engineer: Both slice files, for a long list drawn with map inside a ScrollView or SQLite reads per row: neither has one. The record screen draws one record; its only arrays are fixed joins of a few strings (1023-1030, 917-923) and the card's are the same (697-703). pack/oxlint.json holds no hook dependency warning for either file (its one hit near this slice is app/_layout.tsx:448).
- React Native performance engineer: scripts/audit/ledger.json is an empty list at 1d0eea704, so nothing here repeats an earlier ruling.
- Postgres and Edge Function engineer: Lead 1, Realtime WAL polling (89,736 calls): killed as a defect. `grep -rnE "\.channel\("` over non-test code returns one hit, lib/analysis.ts:345; the subscription is filtered to one event id, and tears itself down on resolve or after the 8 s / 20 s / 40 s fallbacks (lib/analysis.ts:270, 310). The publication holds one table (supabase/migrations/059_event_ai_analysis_realtime.sql:36). The polling is the Realtime service's own loop, about 4.4-4.8 ms a poll (query-stats.md line 10), per project rather than per owner; nothing in the repo leaves a listener open.
- Postgres and Edge Function engineer: Lead 4, PostgREST schema cache reloading 559 times: could not tie it to anything in the repo. `grep -rnil "notify pgrst\|reload schema"` over supabase/migrations, scripts and .github finds nothing; no function issues DDL at run time (the two 'CREATE TEMP' hits in 047_pre_release_config_hardening.sql:305,318 are comments); only 12 migration files were added since 2026-11-03 (git log). 4,104 cron runs at about 98 a day puts the statistics window near 42 days, so roughly 13 reloads a day and about 8 seconds of database time a day (326 s total, query-stats.md line 9). Nobody waits on it and it does not grow with owners. The cause is platform side (service restarts or reconnects); the PostgREST log would name it, which a lens cannot read.
- Postgres and Edge Function engineer: supabase/functions/_shared/pull.ts:162-165, `count: 'exact'` on every page of every paged pull: looked like a doubled query per page, but the cost is written down as a deliberate trade for knowing a pull is complete (C-42), pages are 500 rows, and no statement an owner waits on averages over 41 ms (query-stats.md lead note 5).
- Postgres and Edge Function engineer: food_items has no index named for created_by_user_id although its four RLS policies filter on it (supabase/migrations/033_per_account_food_med_library.sql:161-174): covered. The composite UNIQUE (created_by_user_id, upc_barcode) at 033:213-214 leads with the column, and the comment at 218-226 says so; medication_items gets idx_medication_items_created_by at 227-228.
- Postgres and Edge Function engineer: reap-report-drafts cold start blamed on its import of generate-report/savedCopy.ts (sweep.ts:19): not the cause. savedCopy.ts imports only _shared/storageKey.ts at run time (its other two imports are `import type`), and the whole non-type closure is 5 files and 891 lines. The sweep on an empty table is one query (sweep.ts:156-165).
- Postgres and Edge Function engineer: supabase/functions/delete-account/index.ts:244-252, unpaginated uncounted reads of pets, medication_items and food_items by owner: tried to make a short read leave another account's or an orphaned folder behind. delete-account/sweepIds.ts:42-44 and 59 throw on a read error or when rows read fall short of the exact count, and that runs before the auth delete, so the account survives and the deletion is retried.
- Postgres and Edge Function engineer: supabase/functions/generate-report/index.ts:1743-1758, the looks pull capped at LOOK_PULL_CAP = 900 (line 169): a registered cap with an exact count below PostgREST max-rows, so truncation is reported, not silent.
- Postgres and Edge Function engineer: generate-signal phrasing calls (supabase/functions/generate-signal/index.ts:196-304) as a repeated-prefix cost: nearly every finding type returns a template before the model is reached (216-258), the summary never calls the model, and the model is Haiku 4.5, whose 4,096-token cache minimum the prefix would not reach. Nothing to cache.
- Postgres and Edge Function engineer: Lead 1, Realtime WAL polling (89,736 calls): killed as a problem. A client does subscribe, lib/analysis.ts:344-358, one postgres_changes channel filtered to a single event_id, and the publication is on for exactly one table (supabase/migrations/059_event_ai_analysis_realtime.sql:36). Each watch removes its channel when the read lands or at the last fallback tick, 40 s (lib/analysis.ts:270, 305-311, 331-335), and sign-out cancels all of them (:289-294). About 419 s of database time over the life of the counters; the same table shows 213 backup starts, so that window is probably months (an inference, the reset date is unknown). Polling does not multiply per subscriber, so a thousand owners does not make it a thousand times dearer.
- Postgres and Edge Function engineer: Lead 4, PostgREST schema cache reloaded 559 times: killed. Nothing in the repo asks for a reload (grep -rln 'NOTIFY pgrst' over sql, ts, sh and md -> no hit) and no slice function runs DDL. 131 migrations of several DDL statements each, plus dashboard and tooling sessions (316 and 36 calls in the same table), account for a count of that size over the window. No owner request waits on it.
- Postgres and Edge Function engineer: The meals lead's sibling, the deploy noise in the timings: confirmed that the matched 400 and 401 rows are the deploy's boot check, not owners (scripts/edge-deploy/verify.ts:70-96 judgeNoAuth expects the gateway's 401, judgeAnon a 4xx from the function; reap-report-drafts/handler.ts:12-14 and sweep-orphaned-storage/index.ts:15-16 refuse '{}' on purpose).
- Postgres and Edge Function engineer: extract-food-from-photo downloads and encodes: tried to find a serial or oversized read and could not. The three photos are fetched and encoded with Promise.all (index.ts:659-671), the raw size is checked before any base64 (index.ts:291), oversized photos are resized by Storage not in the worker (index.ts:294-296), and the model call is bounded at 30 s (_shared/http.ts:18).
- Postgres and Edge Function engineer: Prompt caching on the three model calls in this slice: looked for a large unchanged prefix sent uncached and found small ones. Tool plus system prompt source is 4,598 characters in summarize-visit/model.ts:39-109, 6,716 in extract-food-from-photo/index.ts:113-221 and 4,103 in extract-medication-from-photo/index.ts:127-196 (sed -n | wc -c), against one to twenty images per call that differ every time and per-day caps of 5, 15 and 10. No cache_control is set and none is worth adding.
- Postgres and Edge Function engineer: The gate reads in extract-food (index.ts:597-650), extract-medication (index.ts:481-500) and summarize-visit (index.ts:206-227) run in series, four or five small point reads before the model call. Left alone: they are reads by primary key or by (user_id, scope), their order is a pinned contract (summarize-visit/gate.ts:3-24, the cap last because it increments), and they cost tens of milliseconds against a call that takes seconds.
- Postgres and Edge Function engineer: report-visit-link: four reads and one write, each by primary key and each paired with the pet and the verified uid (io.ts:15-66), with a row count on the write (io.ts:55-65). Nothing to batch and nothing unbounded. vet_reports.generated_by has no index (advisor unindexed_foreign_keys) but the read names the row by id first, so it does not matter here.
- Postgres and Edge Function engineer: reap-report-drafts paging: tried to make the sweep unbounded or stuck and could not. It reads oldest-first on (created_at, id) past a cursor (sweep.ts:141-151), is capped at 20 passes of 50 (sweep.ts:94, generate-report/savedCopy.ts:44), retries a failed batch row by row within a budget (sweep.ts:99, 198-215), and the delete repeats both the draft and the age filter (sweep.ts:166-167).
- Postgres and Edge Function engineer: sweep-orphaned-storage owner reads for pets and foods: already batched, 100 ids per read with an exact count checked against the rows (index.ts:81-90, plan.ts:98, 335-346, goneFromRead 270-283). Only the per-account auth probe is one at a time (finding DAT2-2-4).
- Postgres and Edge Function engineer: summarize-visit database reads: every one names its row by primary key or an indexed visit column and keeps pet_id and deleted_at IS NULL (sources.ts:57-62, 109-116, 135-136; gate.ts:120-123; idx_vet_documents_visit 044:240, idx_vet_appointments_visit 066:204-205, vet_visit_summaries keyed on the visit). No whole-table pull, no per-item query; the cost in this function is Storage and the renderer, not Postgres.
- Postgres and Edge Function engineer: extract-medication-from-photo: one download, one encode with the std encoder, one model call at 30 s, no database write (index.ts:511-528). It checks the 5 MB limit after encoding rather than before (index.ts:516-519), unlike extract-food, but uploads are client-compressed and the std encoder does not build the per-byte string that caused B-204, so nothing to raise on speed.
- Engineer, dead weight: Three of knip's four 'unimported files' are live Edge Function entry points: supabase/functions/reap-report-drafts/index.ts (pg_cron, supabase/migrations/118_vet_report_draft_lifetime.sql:327, plus .github/workflows/report-drafts-check.yml), render-pdf-page/index.ts (called from supabase/functions/summarize-visit/pdf.ts:120), report-visit-link/index.ts (invoked at lib/reportVisitLink.ts:41).
- Engineer, dead weight: A debug path in the shipped app: none found. app/_layout.tsx:168-175 loads lib/lookDevSeed.ts and lib/devColdStart.ts with require() inside `if (__DEV__)`; app/ has no diagnostics route (lib/retiredStorage.ts:18-25 purges the deleted probe's leftover key at launch); of the app-side console calls only 2 are console.log (lib/devColdStart.ts:29, lib/lookDevSeed.ts:220), both in dev-only modules; the other 796 are console.warn/error failure breadcrumbs.
- Engineer, dead weight: Retired feature flags still gating code: none. The ten graduated keys (signal_design_v2, signals_v2, daily_look, trial_screen, history_v2, design_v2, widget_enabled and three with no hits) appear only in comments under app, components, lib, hooks and supabase/functions; lib/appConfig.ts:111-129 lists only live keys and lib/betaFeatures.ts:69-136 only three live betas.
- Engineer, dead weight: An unapplied content security policy: withExamCsp (lib/examRoom.ts) has no production caller, but app/report.tsx:147 builds the v1 frame head from EXAM_CSP_META and PREFETCH_OFF_META itself and the WebView at app/report.tsx:810-821 sets javaScriptEnabled={false}. The helper is just an unused wrapper with a stale comment.
- Engineer, dead weight: The medication-masking compare rule tested only through a dead copy: the unit test names the unused engineCompareWithheld, but the live engineCompareMode is driven through the real model in lib/signalScreen.masking.test.ts:180-213, which asserts withholdCompare and recentOnly for the rise, the fall and the no-zero cases.
- Engineer, dead weight: knip's three 'duplicate exports' are deliberate, documented aliases, each stating it answers the same question as its source: lib/sync.ts:1998 (bookingQuestionsForPush), supabase/functions/generate-report/v2Predicates.ts:448 (RECORD_BEGINS_MAX_DAYS), lib/medications.ts:1787 (DEFAULT_DOUBLE_DOSE_WINDOW_HOURS).
- Engineer, dead weight: The widget's v1 capture path (lib/widgetCapture.ts, lib/widgetSession.ts, the outbox drain in lib/widgetBridge.ts) looked retired, since the v2 widget never writes; lib/widgetBridge.ts:1-18 keeps it on purpose for a build-35 upgrade and a planned Siri rail, and learnMealSlots/buildSlotRows still feed the v2 Up-next tile (lib/widgetSnapshot.ts:298-299).
- Engineer, dead weight: A vulnerable package inside an Edge Function: none. Non-test files under supabase/functions import only esm.sh @supabase/supabase-js@2 and deno std base64, and HEAD's deno.lock carries no npm packages.
- Engineer, dead weight: An unused runtime dependency: none. Each of the 41 entries in package.json dependencies has at least one non-test import under app, components, lib, store, hooks, constants or widgets, or is a native/peer package with no JS import by design (expo-dev-client, react-native-screens).
- Engineer, dead weight: Two unused exports that looked like missing safety wiring are thin wrappers over live paths: clearAiConsent (store/aiConsentStore.ts:95; the sign-out wipe resets the store directly at lib/session.ts:384) and getGapWarning (lib/signalWatching.ts:257; SignalZone uses getGapWarningRead).
- Engineer, dead weight: The operating-kit/ copies of the design-critique workflow and renderer, and the four harness.ts copies under docs/vet-report-v3-discovery/bakeoff/, are a deliberate template kit and a frozen discovery archive (operating-kit/README.md says the directory is inert here).
- Engineer, dead weight: Note, not a finding: the working tree shows `M deno.lock` (61 lines removed, the workspace.packageJson block), last modified 2026-12-15 01:40, after the pack was built. This lens did not run deno and did not touch the file; some other reader on this machine did. It should be restored before anything is committed.
- Engineer, dead weight: Ledger: scripts/audit/ledger.json is an empty array, so nothing here repeats an earlier ruling. Nothing in this report came from memory notes.
- Test and CI engineer: lib/sync.ts:5530-5600 (reconcileByAbsence, the delete-by-absence pass) looked like the riskiest untested branch in sync and is covered: lib/mealComponents.test.ts:348-507 drives the ghost, the unsynced row, the shifted page view, the anonymous empty answer, the canary re-check and the re-queued edit against a real node:sqlite database.
- Test and CI engineer: guards/visitReaders.test.ts:92 (the 36-entry ALLOWED registry) looked like a registry grown into exemptions and is not: it carries a stale-entry check, per-entry kinds, and a by-name MUST_STAY_CLEAN list at line 469. Exemption markers across source are also few (the largest, geist-ok, has 15 uses).
- Test and CI engineer: Wall-clock class (the #1760 kind): 112 clock-reading Jest test files were run at local 21:20, 23:40, 00:20 and 02:40 with a scratch shim and all four runs were fully green (113 suites, 4,502 passed each). components/log/SimpleEventConfirm.test.tsx:1071-1101 is fixed (clockOf). No live instance found; only the structural gap in TST1-4 remains.
- Test and CI engineer: lib/mealTrialFlag.mealScreen.test.ts:60-95 asserts real elapsed time (`expect(Date.now() - t0).toBeLessThan(1000)`), which looked like a flake under load; the margin is a full second over an in-memory call, so I left it.
- Test and CI engineer: Splitting guards/mergeCheck.test.ts into several files would not shorten the run: in the pack's run all three workers were busy for the whole 388 s and the file occupied one of them from 12.0 s to 238.5 s, so its cost is CPU, not a tail. The saving is in running it once per PR (TST1-3), not in reshaping it.
- Test and CI engineer: supabase/functions/generate-report/render.ts and report.ts, the code that decides what the vet reads, measured 98.7% and 98.1% line coverage (trial.ts 98.2%, documentV2.ts 96.3%) under the directory's own Deno tests. The gap in that directory is the I/O edge (index.ts handler, savedCopy.ts), not the clinical logic.
- Test and CI engineer: supabase/functions/generate-report/index.ts:2156 (notes forced off for the composer and the AI lead) is unpinned, but losing it does not leak: aiLead/facts.ts:132-133 throws when notes are on, so the lead is refused instead.
- Test and CI engineer: lib/sync.ts:3979-3992 (the notification-preferences drain) has no test of its own, but it only hands rows to pushRows, which lib/sync.test.ts covers.
- Test and CI engineer: Observation for the lead, not a finding and not my doing: /home/user/project-nyx/deno.lock shows as modified in the working tree (61 lines removed, the workspace.packageJson.dependencies block), with mtime 2026-12-15 01:40:57 UTC, before my first command, and unchanged after each of my Deno runs (all of which used --no-lock). Some earlier Deno run without a frozen lockfile rewrote it. Also: `deno test --lock=deno.lock --cached-only` from CLAUDE.md's verify line failed here with 'Specifier not found in cache: https://esm.sh/@supabase/supabase-js@2.107.0' until the cache was warmed.
- Test and CI engineer: Housekeeping for the lead: I edited nothing in the repo, posted nothing, and called no Supabase tool. Scratch copies and logs are under /tmp/claude-0/s/045139126834/scratchpad/audit/test/ (mut/ and mut2/ hold the mutated copies). No fact in this report came from memory; the memory notes were not opened. scripts/audit/ledger.json is an empty list, so nothing here repeats a past finding.
- Engineer, cost to change: The merge gate is written three times (.claude/skills/steward/SKILL.md:76-83, .claude/commands/dispatch.md:284-298, scripts/sweep/prompt.ts) and I looked for drift between the copies: guards/mergeGateParity.test.ts:42-57 asserts all eight bullets identical item for item, so this duplicate is pinned and is not raised.
- Engineer, cost to change: scripts/steward/merge-check.sh (read 1-973): I looked for an exit that does not say how to repair it and found none. Line 358 names `git fetch --unshallow origin`, line 859 names `npm ci`, line 214 names the flag that replaced --body, line 870 names the Deno version CI pins. Run here with --no-fetch it took 6.0 s, wrote nothing to the tree, and printed its two held reasons with the flags that clear them (--plan, --pr).
- Engineer, cost to change: The unprotected main branch (see AXP1-09): I tried to show it lets red merges through. The record says otherwise: 98 of the last 99 completed CI runs on main were green between 2026-12-06 and 2026-12-15, with 2 reruns. The prose gate in steward §7 is holding today.
- Engineer, cost to change: guards/claudeMdBudget.test.ts:104, :223 and :276-303: both ratchets and the rule index hold. CLAUDE.md is exactly 44,113 bytes, the 37 file set is 464,089 of 464,103, all ten .claude/rules files carry a `paths:` block, and the index in CLAUDE.md § Code Conventions matches the directory in both directions. No rule file loads on every session.
- Engineer, cost to change: .claude/hooks/session-start.sh:24-27 and .githooks/pre-push:64-72: I looked for a cloud session left with a shallow clone or no hook. The start script unshallows, `git config core.hooksPath` returns .githooks (set by package.json's prepare), and the hook falls back to the full run when it cannot find a base commit.
- Engineer, cost to change: The Deno verify command and deno.lock: I checked whether running the CLAUDE.md:119 command rewrites the lockfile (the working tree briefly showed deno.lock modified by another reader at 04:39 UTC). In an isolated copy with package.json and node_modules, the same command left the lockfile's sha1 unchanged, and the tree is clean now. Not raised.
- Engineer, cost to change: Skill, command and agent descriptions, which load into every session's listing: 12,385 bytes in all, the largest 1,790 (.claude/skills/backlog-groomer/SKILL.md). Too small to raise.
- Engineer, cost to change: Guard failure text, sampled in guards/datePickerTheme.test.ts:101-105, guards/sheetCap.test.ts:140-146, guards/sharedHeader.test.ts:40-48 and guards/styleLiteralBudget.test.ts:236-264: each prints the offending file with what it lacks or a 'THE REPAIR' line. Two print a bare file list (guards/windowWidth.test.ts:193, guards/railWidthToken.test.ts:53), but the repair for both is in .claude/rules/ui.md, which loads with any UI file, so I left it out.
- Trust and Safety / Privacy: record_ai_usage over /rest/v1/rpc as user B, passing user A's pet id as p_scope_id. HELD: the body takes the uid only from auth.uid() and writes or reads ai_usage rows keyed on user_id = v_uid (047_pre_release_config_hardening.sql:351-373), so B can only raise B's own counters. The pg_temp shadow-table variant is closed because both table references are schema-qualified under search_path '' (047:348, 361, 369). anon and PUBLIC have no EXECUTE (047:382-384). The authenticated grant is load-bearing (callers fail open), as 047:273-296 records.
- Trust and Safety / Privacy: record_capture_change over RPC as user B with pet A's id, and with a pet id that does not exist. HELD: the caller check runs first, `pets.id = p_pet_id AND user_id = (SELECT auth.uid())`, and raises one constant 42501 that names no value (093_capture_changes_keep_earliest.sql:110-116), so there is no membership oracle. The conflict arm can only lower first_seen_at (093:123-125). EXECUTE is revoked from service_role and anon and granted to authenticated only (093:142-145).
- Trust and Safety / Privacy: The four tables the advisor flags as RLS-on with no policy (food_item_retired_ids, pet_ids_retired, sweep_check_results, vet_report_kept_ids), read through PostgREST as authenticated. HELD: each file revokes every client grant on top of RLS default-deny (106:150-153, 116:215-218, 123:94-97, 114 REVOKE block). They hold ids, a short label or two booleans, never content. A script over every migration (/tmp/claude-0/s/045139126834/scratchpad/audit/sec/pol2.py) found the same 4 no-policy tables as the advisor out of 42 RLS tables, and no table without RLS (comm of CREATE TABLE against ENABLE ROW LEVEL SECURITY was empty).
- Trust and Safety / Privacy: Every public-table policy, checked for a predicate that does not go through pet ownership or auth.uid(). HELD: the only exception in the computed final set is app_config_read_authenticated USING (true), which is the sanctioned global table (030_app_config.sql). Output is in /tmp/claude-0/s/045139126834/scratchpad/audit/sec/policies.txt.
- Trust and Safety / Privacy: POST /functions/v1/report-visit-link with user B's JWT and pet A's id, report id and visit id. HELD: the uid comes only from auth.getUser(jwt) (report-visit-link/index.ts:43-44). Every service-role query pairs the id with pet_id and with user_id or generated_by = uid (io.ts:15, 21-23, 59-63). A miss returns one 404 (handler.ts:81-110). The write also requires status = 'kept' and must touch exactly 1 row.
- Trust and Safety / Privacy: POST /functions/v1/render-pdf-page with the anon key, and with a forged JWT. HELD: makeVerifyUser asks /auth/v1/user and needs a user id back (handler.ts:121-139); there is no JWT → 401 (handler.ts:146-155). The function reads no table, bucket or secret: the caller supplies the bytes.
- Trust and Safety / Privacy: generate-report share tokens: looked for a live public or minted token into the pet record. HELD: no unauthenticated route exists (the view-report function is not in supabase/functions/). 113 forces share_token and token_expires_at to NULL with a CHECK (113_vet_report_saved_copies.sql:196-204). 110 lets a client move token_expires_at only earlier (110:133, 187-202).
- Trust and Safety / Privacy: generate-report mode 'open' or 'keep' with user B's JWT and user A's reportId and petId. HELD: openForPet re-reads the pet through the RLS client, so a pet B does not own returns 404 (generate-report/index.ts:2340-2342). savedCopyIO pairs every vet_reports query with pet_id and generated_by = verified uid (savedCopy.ts:195-269). 113's BEFORE trigger refuses any generated_by that does not own pet_id, and its RAISE names NEW values only (113:310-344).
- Trust and Safety / Privacy: Service-role Storage download with a traversal key (`{ownPet}/../{victimPet}/x.jpg`) stored in an owned event_attachments row. HELD: every .download under supabase/functions goes through checkedDownload (grep listed 9 call sites, all checkedDownload). It requires every segment to match [A-Za-z0-9_-], an exact segment count, and segment 0 equal to the verified pet (_shared/storageKey.ts:40-58, 76-78).
- Trust and Safety / Privacy: delete-account with user B's JWT trying to delete A, and with a crafted owned row whose path names A's object. HELD: the uid comes only from getUser(jwt), and the body is read only for the password, which is re-verified against the token's own email (delete-account/index.ts:376-422). Pet-photo, food, medication, vet-document and vet-report paths are re-scoped to the owned-id two-segment shape (plan.ts:248-266, 411-433). Event and vet-attachment paths are not scoped (B-660), but remove() sends keys in a JSON body and matches literally (storageKey.ts:7-8), so a traversal key removes nothing.
- Trust and Safety / Privacy: Does delete-account reach every bucket and every table? HELD: STORAGE_BUCKETS lists all 7 nyx-* buckets the tree writes (plan.ts:49-57; `grep -rhoE "'nyx-[a-z-]+'"` found no other storage bucket). Soft-deleted attachment rows are read too, because ownedPathPage has no deleted_at filter (index.ts:172-180). Every FK to pets, auth.users or user_profiles is ON DELETE CASCADE apart from the two 033 replaced. A post-delete sweep of owned prefixes catches files written after the rows were read (index.ts:514-553).
- Trust and Safety / Privacy: sweep-orphaned-storage and reap-report-drafts called by anyone holding the public anon key. HELD: neither reads an id, path or filter from the request (sweep-orphaned-storage/index.ts:8-16, 145-147; reap-report-drafts/handler.ts:28-38). The sweep removes only folders proved orphaned (pet gone and id retired; food gone and retired) and past a 24 h grace period (sweep-orphaned-storage/plan.ts:12-25, 94). The reaper reaches only drafts older than 24 h, filtering on both the read and the delete (reap-report-drafts/sweep.ts:58-80). Both answer with no count or id.
- Trust and Safety / Privacy: ask's service-role use. HELD: serviceClient() appears only in readAiBoundaryConsent and readVisitSummaryConsent, keyed on the uid verified by getUser (ask/index.ts:1108, 1120; _shared/aiConsent.ts:43-60). Every record read uses the caller-JWT client after an RLS pet check that returns 404 (ask/index.ts:1071-1087).
- Trust and Safety / Privacy: Storage bucket policies and signed URLs. HELD: the computed final storage.objects policy set ties every bucket to an owned pet id, food id or auth.uid() first folder (/tmp/claude-0/s/045139126834/scratchpad/audit/sec/pol.py output). nyx-vet-reports has no client policy at all. No migration INSERTs into storage.buckets (no owner=null landmine). 103 flips nyx-pet-photos to private. Client signed-URL TTLs are at most 1 h (lib/storage.ts:295, 321, 356; vetDocumentLibrary.ts:342 is 15 min; reportPhotoThumbs.ts:9 is 5 min). UNVERIFIABLE from the repo: the live public flag on all 7 buckets. PM check: `select id, public from storage.buckets` should return public = false for every row.
- Staff engineer, structure: Failed or short care pulls (index.ts:1235-1392): every care_acknowledgements / vet_appointments / visits / trials / medications / doses pull is paged newest-first with an exact count, and any short one returns EMPTY_CARE_RECORD (1335-1339), as does a throw (1388-1391). I looked for a way a dropped retraction row could leave its answer live, or a dropped cancel could leave a booking standing; a partial list is never used, so with_vet, recheck_booked and visit_booked all fall to `raised`.
- Staff engineer, structure: Row not yet pushed, at the server (lib/syncQueue.ts:810-821, pipeline.ts:937): an offline cancel or a taken-back answer is an unsent row in a queue that recordGapsForAskSql counts, the count arrives as unsentRows, the read is incomplete, and `careStepRuns` is false, so no careState is written and the lane's ask stands. I could not find a queue the count leaves out for these two tables (vet_appointments at syncQueue.ts:343, care_acknowledgements at 359).
- Staff engineer, structure: Owner-edited prior ai_signals row (careState.ts:920-992, 1090-1230; pipeline.ts:1367): readPriorCare only pools lapse lists, readPriorMarkers with laterMarker only move a re-raise later, the marker is also rebuilt from the record, and a carried card has careState, careCarry and bookedVisit stripped. I tried forging a prior with_vet, a prior visit_booked and an emptied lapse list; none yields a quiet state the record does not itself support.
- Staff engineer, structure: Re-raise latch across an empty-record run (careState.ts:1409-1410, 1461-1467): I expected a failed care pull to write a bare `raised` and lose `raisedAgainAt`, letting the next good run return to with_vet; the carried marker is spread onto the raised state too, so it survives.
- Staff engineer, structure: Unparseable input (careState.ts:546-613, 1635-1642): a scheduled_at that does not parse is filtered out (no booking), and a malformed, future-dated, wrongly anchored or scope-less answer gets a lapse reason; each ends at `raised`.
- Staff engineer, structure: recheck_booked (careState.ts:1473-1529): the re-raise test and the latch are evaluated before the recheck label, so a booked recheck only renames an already quiet with_vet and cannot hide a concern that came back.
- Staff engineer, structure: Stand-down marker (standDown.ts:262-283, 297-377, 390-402; pipeline.ts:1053): minted only on a complete read, only when the counterfactual detection fires and logging held, a prior marker is rebuilt field by field, and it is an insight-class row ranked below safety. I found no path where it removes the ask from a card that is still live.
- Staff engineer, structure: Phone reading a tampered or malformed cache (lib/careState.ts:35-42, 193-212): a care state on a non-concern card is ignored and visit_booked without a well-formed booking keeps the ask.
- Reliability engineer, offline and sync: Home's look card cannot draw or count 'Nothing unusual' when the withheld read failed, is pending, or belongs to another pet: components/surfaces/home/LookHeader.tsx:220-222 hands the predicate null unless resting.petId matches, lib/lookWithheld.ts:218 and :229-235 return 'unknown', and :478 draws a skeleton. Measured on a failed meal read: `CARD lookWithheldState = unknown`. Home has no coverage count left to leak (no caller of lookCoverage, see RELF2-5).
- Reliability engineer, offline and sync: A concern look is never hidden by an unanswered read: LookHeader.tsx:478 exempts rows where carriesConcern is true, and carriesConcern (:678-684) fails closed on an unknown word key or an unsynced outcome. Tried a newer client's word and a row with no outcome: both stay drawn.
- Reliability engineer, offline and sync: A positive intake arm survives a failing sibling on both the card and the door: lib/lookWithheld.ts:223-227 checks the positive facts before any null, and :203 ORs the arms (pinned at lib/lookWithheld.test.ts:204-205). Tried decline true with the meal read null: withheld, and the door escalates.
- Reliability engineer, offline and sync: Patterns cannot draw a quiet-day count on unanswered facts or commit one pet's card over another's: app/insights/index.tsx:375 uses the fail-closed boolean and :138, :161, :165 drop a superseded load. Measured `PATTERNS lookWithheld = true` on null arms. The cost of that direction is RELF2-2, not a leaked count.
- Reliability engineer, offline and sync: The Signal foot's door does not show another pet's read or a stale failure as calm: components/home/SignalZone.tsx:805 drops a late answer for a switched pet, :816 reads 'loading' for a mismatched pet, and a failed events read becomes status 'failed' and the imperative alone (lib/lookEmergencyFacts.ts:81-86, lib/lookEmergency.ts:275-284). The door's label stays at rest on loading and failed (lib/lookEmergency.ts:308), so it never shouts on unknown facts.
- Reliability engineer, offline and sync: The sheet does not flash 'Call your vet today.' while its own read is in flight: LookHeader.tsx:397 sets 'loading' before opening and lib/lookEmergency.ts:222-225 keeps loading apart from failed.
- Reliability engineer, offline and sync: Staleness of the card's facts errs toward withholding: a meal rated Refused bumps hydrationTick, which is a dependency of the re-read (LookHeader.tsx:175, :260), and facts that were 'withheld' stay so until a re-read. I could not find a path where a new refusal reaches local SQLite without a tick or an event-count change.
- Reliability engineer, offline and sync: The withheld-mark write cannot resurrect a previous account's marks after sign-out: lib/lookWithheld.ts:468-471 re-checks the clear epoch between its read and its write, and lib/session.ts:497 wipes the key by name.
- Reliability engineer, offline and sync: The report's looks line never takes a device-side predicate and says what it cannot see: no rated meal in the window prints the blind-record sentence (noticed.ts:763-764, render.ts:7206-7210), a truncated pull is disclosed (noticed.ts:616-617), and the same-day disagreement control measured correctly (4 of 4 across two days). The cross-day gap is RELF2-3.
- Reliability engineer, offline and sync: The critic's question, answered per consumer for a failed record-local read: Home card shows a skeleton for quiet looks (no claim, no count); Patterns shows the withheld sentence and no count; both emergency doors show status 'ready' with the not-eating rows unmet (RELF2-1); the report is unaffected because it is assembled server-side from its own pull. For a read that has not landed: only LookHeader's door can read calm, for the short window before resting is set; SignalZone awaits both reads before answering. For another pet's facts: card 'unknown', door 'no evidence'.
- Reliability engineer, offline and sync: Disclosure: one of my scratch runs (`deno run --lock=deno.lock --cached-only` on a script outside the repo) rewrote /home/user/project-nyx/deno.lock, dropping its workspace section. I restored it at once with `git checkout -- deno.lock` and `git status --short` is empty. Nothing else in the repo was touched; scratch files are under /tmp/claude-0/s/045139126834/scratchpad/audit/rel-followup-2/. The ledger at scripts/audit/ledger.json is empty, so nothing was excluded on its account. No fact in this report came from memory.
- Reliability engineer, offline and sync: The question's first half is covered: no capture path presents a card or navigates before the local write resolved or after it threw. app/log.tsx:942-985 (handleConfirm alerts and returns null from the write's catch, and handlePickMix/handlePickFood stop at `if (!result) return false` at 456/515), 629-645 (dose), 820-833 (weight), and components/log/SimpleEventConfirm.tsx:427 then 492 (committedId, which gates the receipt and Undo, is set only after insertSimpleEvent resolves). Every write is awaited; I found no missing await on a capture write.
- Reliability engineer, offline and sync: Undo answering 'removed' over a zero-row soft delete (REL2-8 one layer up): store/momentStore.ts:945-988 never checks rows changed and lib/db.ts:1253 has no changes check, but no local path removes an events row between a log and its Undo. `grep -rn "DELETE FROM events\b" lib app components store hooks` (non-test) returns only a comment at lib/db.ts:920; only the sign-out wipe drops events. Not re-raised; the one live route to it is the rollback in RELF3-2.
- Reliability engineer, offline and sync: A pull landing between the Undo tap and the soft delete cannot revive the row or strand it live on the server: hydrateEvents' upsert is guarded `WHERE events.synced = 1` (lib/sync.ts:4202), so the unpushed tombstone (synced = 0) is never overwritten; a tombstone written during an in-flight insert push stays queued because the push marks the version it sent (`updated_at IS ?`, C-23); and a stale fetch that lands just before the tombstone is re-pulled inside the 2-minute watermark overlap (lib/hydration.ts:159) and loses last-write-wins.
- Reliability engineer, offline and sync: Double Undo and stale-card Undo at store/momentStore.ts:909-921: the undoInFlight latch and the eventId match return 'ignored'; a thrown reversal returns 'failed' and components/ui/NamedCompletionCard.tsx:292-324 alerts on it and says 'That log is still saved' on an 'ignored' after a confirm. I could not get 'removed' out of a reversal that threw.
- Reliability engineer, offline and sync: Post-commit steps inside the writers do not throw into the caller and so cannot turn a saved row into 'Couldn't save': previewFloorAfterWrite is wrapped (lib/incidentFloorPreview.ts:175-226), insertMeal's last_used_at touch is in its own try (lib/meals.ts:144-153), the pushes are fire-and-forget with .catch (lib/meals.ts:158, lib/undoLog.ts:207), and persistCapture never throws (lib/storage.ts:128-153), so lib/simpleEvent.ts:283-287's silent photo drop needs a SQLite insert failure.
- Reliability engineer, offline and sync: An offline weigh-in leaving pets.weight_kg stale is reconciled: lib/sync.ts:1458 calls reconcilePetWeightSnapshot (1601) after the weight-check push, so the snapshot write at app/log.tsx:863 failing is not a lasting divergence.
- Reliability engineer, offline and sync: The undone log that is still live in the Signal or vet report because its tombstone is quarantined is already documented and tracked in lib/undoLog.ts:74-87 (CUL-772); not re-raised. The audit ledger at /home/user/project-nyx/scripts/audit/ledger.json is an empty list, so nothing here repeats a ruled item.
- Test and CI engineer: supabase/functions/generate-report/aiLead/verify.ts: the four rules the question names are each pinned on their own. Removing live-flag from verifyLead (line 482) fails 9 tests and moving LIVE_FLAG_MIN_BAND to 2 (line 449) fails 12; absence (line 531) fails 9; vocabulary (line 648) fails 6; negation (line 680) fails 3. Of 25 verify.ts mutants 23 were killed, and the two survivors (quotes at 507, a negating word counted as known) are still refused by a sibling rule.
- Test and CI engineer: supabase/functions/generate-report/aiLead/leadPipeline.ts and run.ts: I could not make a lead print past a gate except through the checker-call failure in TSTF4-3. Killed: live-flag pre-check before any model call (256), checkerDecision's record rule (205) and code half (206), first verifier pass skipped (331), repair not re-verified (338, 'two verifier failures: rejected'), unparseable checker (359), checker reject (362), second repair ask (364), final consent re-read (388), cache ignoring the fact hash, and all five run.ts stored-lead checks (live flag at 170, hash, text match, copy refusal, keep). A throw inside runAiLead stores nothing: the only write of lead text is the last line (leadPipeline.ts:392).
- Test and CI engineer: supabase/functions/summarize-visit/validate.ts and index.ts: no model prose can be stored. The stored quote is always `notes.slice(start, end)` (validate.ts:1009); making the substring match case-insensitive, keeping an unfound quote, lowering MIN_QUOTE, storing the model's lines unvalidated (index.ts:332-333, 26 tests fail) and ignoring a failed model call (index.ts:328, 'a failed model call leaves the earlier summary in place') were all killed. Four of concernScreened's five arms are pinned alone.
- Test and CI engineer: supabase/functions/ask/answer.ts:1088-1122: every rule inside validateAnswer except the 600-character cap is pinned by ask/answer.test.ts. Killed: reassurance (13 tests fail), picky (2), diagnosis, delegation/careClaim (3), zero beside care (3), causal, vague quantity, stray numeral, exclamation, the follow-up chip screens, the photo-appearance scrub helpers and the read redaction.
- Test and CI engineer: Ask fallbacks, supabase/functions/ask/index.ts:314-340 and 427: on a fetch throw, a non-200, a reply with no tool call and an exhausted loop the function returns a fixed buildDeflection and never model text. I found no path that returns unvalidated model words; a visit-read turn drops the model's words whole (523-541, pinned: 3 tests fail when they are kept).
- Test and CI engineer: supabase/functions/generate-signal/phrasing.ts:936-985: the 'no model sentence is ever accepted' backstops hold. Removing the CUL-3112 intake and correlation refusal (965) fails 6 tests; the burden and weight refusals fail 1 each; routing intake or correlation back to the model in index.ts is caught by the by-source test. With 13 of 14 types returned as templates before the model call and the 14th always refused, no model-phrased Signal sentence reaches an owner today.

