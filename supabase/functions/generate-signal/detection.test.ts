// Unit tests for the AI Signal deterministic detection engine (B-045, Step 1).
//
// Run with:  deno test supabase/functions/generate-signal/detection.test.ts
//
// Uses Deno's built-in test runner + node:assert (bundled — no remote imports),
// so the suite runs in a network-restricted CI/dev container. Covers the
// clinically and statistically load-bearing logic: the correlation Early/
// Established tiering with the §7 sample floors + multiple-comparison correction,
// Fisher's exact test, the intake-decline safety triggers, the never-reassure /
// silent-on-thin-coverage invariants (§9), and §5 ranking (safety always leads).

import { strict as assert } from 'node:assert'
import {
  detectCorrelations,
  detectIntakeDecline,
  detectReflections,
  computeReflectionDensity,
  computeChronicityCompare,
  DENSITY_COMPARABLE_MIN_RATIO,
  detectWorsening,
  detectChronicity,
  detectPostprandialTiming,
  detectEmptyStomachTiming,
  poissonBinomialUpperTailProbability,
  detectTimeOfDayClustering,
  detectIncidentRedFlags,
  deriveIncidentFlags,
  detectSignals,
  detectCoverage,
  stripInternalOnsets,
  doseToMedicationWindow,
  rankCoverageDiagnostics,
  rankFindings,
  fisherExactRightTail,
  mcNemarExactRightTail,
  intakeScore,
  computeHumanFoodProvenance,
  jointProteinLabel,
  HUMAN_FOOD_FORMAT,
  DEFAULT_CONFIG,
  type CorrelationFinding,
  type IntakeDeclineFinding,
  type ReflectionFinding,
  type SymptomWorseningFinding,
  type SymptomChronicityFinding,
  type PostprandialTimingFinding,
  type EmptyStomachTimingFinding,
  type TimingStoryFinding,
  type TimeOfDayClusteringFinding,
  type IncidentRedFlagFinding,
  type IncidentAnalysisInput,
  type OccurredAtConfidence,
  type DetectionInput,
  type MealEvent,
  type FeedingArrangement,
  type MedicationWindow,
  type SymptomEvent,
  type SymptomType,
  type IntakeRating,
  type PetContext,
  type Finding,
  type CoverageDiagnostic,
  type RateMealsDiagnostic,
  type StapleWashoutDiagnostic,
  type MealTypeCollapseDiagnostic,
  type HumanFoodProvenance,
} from './detection.ts'
import { computePhotoComposition, type PhotoAnalysisInput } from './photoComposition.ts'
import { templateChronicity } from './phrasing.ts'

// ── Fixture helpers ───────────────────────────────────────────────────────────

let idSeq = 0
const nextId = () => `id-${++idSeq}`

/** ISO-8601 UTC for a day/hour in May 2026. */
const at = (day: number, hour = 8, min = 0): string =>
  `2026-05-${String(day).padStart(2, '0')}T${String(hour).padStart(2, '0')}:${String(min).padStart(2, '0')}:00.000Z`

const NOW = at(30, 12)

const meal = (over: Partial<MealEvent>): MealEvent => ({
  id: nextId(),
  occurredAt: at(20, 8),
  foodItemId: null,
  primaryProtein: null,
  intakeRating: null,
  foodType: 'meal',
  foodLabel: null,
  ...over,
})

const symptom = (type: SymptomType, occurredAt: string): SymptomEvent => ({
  id: nextId(),
  type,
  occurredAt,
})

const proteinMeal = (day: number, protein: string): MealEvent =>
  meal({ occurredAt: at(day, 8), primaryProtein: protein })

/** A treat (food_type='treat') carrying a protein — a real exposure for ① and the staple denominator (B-070). */
const proteinTreat = (day: number, protein: string, hour = 8): MealEvent =>
  meal({ occurredAt: at(day, hour), primaryProtein: protein, foodType: 'treat' })

/** Protein meal at a specific hour, with optional attribution confidence (B-050). */
const pMeal = (
  day: number,
  protein: string,
  hour: number,
  attribution?: 'high' | 'low',
): MealEvent =>
  meal({
    occurredAt: at(day, hour),
    primaryProtein: protein,
    ...(attribution ? { attributionConfidence: attribution } : {}),
  })

const ratedMeal = (
  day: number,
  rating: IntakeRating,
  over: Partial<MealEvent> = {},
): MealEvent => meal({ occurredAt: at(day, 8), intakeRating: rating, foodType: 'meal', ...over })

/** A free-fed standing fact (B-040). Dates are ISO; null activeUntil = still active. */
const arrangement = (
  protein: string | null,
  activeFrom: string | null,
  activeUntil: string | null,
  attribution?: 'high' | 'low',
): FeedingArrangement => ({
  id: nextId(),
  primaryProtein: protein,
  activeFrom,
  activeUntil,
  ...(attribution ? { attributionConfidence: attribution } : {}),
})

/** A medication regimen exposure span (B-117 PR 9). ISO; null activeUntil = still on board. */
const medRegimen = (
  activeFrom: string | null,
  activeUntil: string | null,
  medicationItemId: string | null = 'drug-1',
): MedicationWindow => ({ medicationItemId, activeFrom, activeUntil })

/** An administered dose as a POINT exposure window (B-117 PR 9). */
const medDose = (occurredAt: string, medicationItemId: string | null = 'drug-1'): MedicationWindow => ({
  medicationItemId,
  activeFrom: occurredAt,
  activeUntil: occurredAt,
})

/** A per-incident AI-analysis projection (B-340/B-364). Defaults: a vomit incident with NO present flag. */
const incidentAnalysis = (over: Partial<IncidentAnalysisInput> = {}): IncidentAnalysisInput => ({
  eventId: nextId(),
  incidentType: 'vomit',
  occurredAt: at(28, 9), // 2 days before NOW (at(30,12)) — inside the 14-day window
  bloodPresent: null,
  stoolBloodPresent: null, // B-364: stool blood column; null on a default vomit incident
  foreignMaterialPresent: null,
  ...over,
})

const dog: PetContext = { name: 'Mochi', species: 'dog', dietTrialActive: false }
const cat: PetContext = { name: 'Pixel', species: 'cat', dietTrialActive: false }

const input = (over: Partial<DetectionInput>): DetectionInput => ({
  pet: dog,
  symptomEvents: [],
  mealEvents: [],
  now: NOW,
  ...over,
})

// ── fisherExactRightTail ────────────────────────────────────────────────────

Deno.test('fisherExactRightTail — strong enrichment yields a small p', () => {
  // [[5,1],[0,6]] — symptom follows the exposed protein 5/6 times, never otherwise.
  const p = fisherExactRightTail(5, 1, 0, 6)
  assert.ok(p > 0, 'p must be positive')
  assert.ok(p < 0.01, `expected p < 0.01, got ${p}`)
  assert.ok(Math.abs(p - 6 / 792) < 1e-9, `expected ~0.00758, got ${p}`)
})

Deno.test('fisherExactRightTail — no association yields a large p', () => {
  const p = fisherExactRightTail(2, 2, 2, 2)
  assert.ok(p > 0.5, `expected p > 0.5, got ${p}`)
  assert.ok(Math.abs(p - 53 / 70) < 1e-9, `expected ~0.757, got ${p}`)
})

Deno.test('fisherExactRightTail — degenerate table carries no evidence (p=1)', () => {
  assert.equal(fisherExactRightTail(3, 0, 0, 0), 1)
  assert.equal(fisherExactRightTail(0, 0, 3, 3), 1)
})

// ── mcNemarExactRightTail (matched test for the case-crossover) ───────────────

Deno.test('mcNemarExactRightTail — all discordant pairs favour the case → 0.5^n', () => {
  assert.ok(Math.abs(mcNemarExactRightTail(3, 0) - 0.125) < 1e-9, 'b=3,c=0 → 0.5^3')
  assert.ok(Math.abs(mcNemarExactRightTail(6, 0) - 1 / 64) < 1e-9, 'b=6,c=0 → 0.5^6 = 0.015625')
})

Deno.test('mcNemarExactRightTail — no discordant pairs carries no evidence (p=1)', () => {
  assert.equal(mcNemarExactRightTail(0, 0), 1)
})

Deno.test('mcNemarExactRightTail — balanced discordants are not significant', () => {
  // b=c → exactly at the null; one-sided p should be well above any alpha.
  assert.ok(mcNemarExactRightTail(2, 2) > 0.5, `expected > 0.5, got ${mcNemarExactRightTail(2, 2)}`)
})

// ── intakeScore ──────────────────────────────────────────────────────────────

Deno.test('intakeScore — maps the WSAVA ordinal scale 0..4', () => {
  assert.equal(intakeScore('refused'), 0)
  assert.equal(intakeScore('picked'), 1)
  assert.equal(intakeScore('some'), 2)
  assert.equal(intakeScore('most'), 3)
  assert.equal(intakeScore('all'), 4)
})

// ── Detector ①: correlation — case-crossover (B-050) ─────────────────────────

// Helper: a daily staple meal of `protein` at `hour` across an inclusive day range.
const staple = (from: number, to: number, protein: string, hour: number): MealEvent[] => {
  const out: MealEvent[] = []
  for (let d = from; d <= to; d++) out.push(pMeal(d, protein, hour))
  return out
}

Deno.test('detectCorrelations — Early tier fires; a daily staple correctly washes out', () => {
  const mealEvents = [
    ...staple(1, 10, 'chicken', 9), // staple — present before sick AND well days
    pMeal(2, 'beef', 10), // sporadic treat, only on symptom days
    pMeal(4, 'beef', 10),
    pMeal(6, 'beef', 10),
  ]
  const symptomEvents = [symptom('vomit', at(2, 11)), symptom('vomit', at(4, 11)), symptom('vomit', at(6, 11))]
  const findings = detectCorrelations(input({ mealEvents, symptomEvents }))
  assert.equal(findings.length, 1, 'chicken must wash out (in case AND control windows); only beef surfaces')
  const f = findings[0]
  assert.equal(f.protein, 'beef')
  assert.equal(f.symptomType, 'vomit')
  assert.equal(f.tier, 'early')
  assert.equal(f.matchedPairs, 3)
  assert.equal(f.caseExposed, 3)
  assert.equal(f.controlExposed, 0)
  assert.equal(f.discordantCaseOnly, 3)
  assert.equal(f.attributionFloor, 'high')
  assert.ok(f.riskDifference > 0.9)
  assert.equal(f.associationalOnly, true)
})

Deno.test('detectCorrelations — Established tier clears ≥5 pairs + corrected McNemar significance', () => {
  const mealEvents = [
    ...staple(1, 12, 'chicken', 9),
    ...[1, 2, 3, 4, 5, 6].map((d) => pMeal(d, 'beef', 10)),
  ]
  const symptomEvents = [1, 2, 3, 4, 5, 6].map((d) => symptom('vomit', at(d, 11)))
  const findings = detectCorrelations(input({ mealEvents, symptomEvents }))
  assert.equal(findings.length, 1)
  const f = findings[0]
  assert.equal(f.protein, 'beef')
  assert.equal(f.tier, 'established')
  assert.equal(f.matchedPairs, 6)
  assert.equal(f.discordantCaseOnly, 6)
  // Family = {chicken×vomit, beef×vomit} → Bonferroni alpha 0.025; McNemar p = 0.5^6 ≈ 0.0156.
  assert.ok(Math.abs(f.correctedAlpha - 0.025) < 1e-9, `got ${f.correctedAlpha}`)
  assert.ok(f.pValue <= f.correctedAlpha, `p ${f.pValue} must clear corrected alpha`)
})

Deno.test('detectCorrelations — a low-attribution (shared-bowl) exposure CAPS the finding at Early', () => {
  // Identical to the Established case, but beef comes from a shared free-fed bowl.
  const mealEvents = [
    ...staple(1, 12, 'chicken', 9),
    ...[1, 2, 3, 4, 5, 6].map((d) => pMeal(d, 'beef', 10, 'low')),
  ]
  const symptomEvents = [1, 2, 3, 4, 5, 6].map((d) => symptom('vomit', at(d, 11)))
  const findings = detectCorrelations(input({ mealEvents, symptomEvents }))
  assert.equal(findings.length, 1)
  const f = findings[0]
  assert.equal(f.protein, 'beef')
  assert.equal(f.matchedPairs, 6, 'same sample size that reached Established with clean attribution')
  assert.equal(f.attributionFloor, 'low')
  assert.equal(f.tier, 'early', 'a shared bowl can never reach Established — we are not sure this pet ate it')
})

Deno.test('detectCorrelations — multi-implication: a symptom implicates EVERY in-window protein', () => {
  // The 9am-wet + 10am-treat + 11am-symptom case the PM raised: both must be implicated,
  // not just the nearest meal (the rejected winner-take-all). Controls eat only salmon.
  //
  // B-351 slice 6 CHANGED THE SHAPE OF THIS ANSWER, and it is worth being precise about
  // what changed and what did not. Chicken and beef here are fed on exactly the same days
  // — their exposure vectors over the matched set are IDENTICAL, so every statistic the
  // engine computes for them is identical too. Before slice 6 that surfaced as TWO cards;
  // it now surfaces as ONE joint candidate naming both. Multi-implication is intact (both
  // proteins are still named, the nearest-preceding winner-take-all is still dead) — what
  // changed is that the engine no longer presents one indistinguishable piece of evidence
  // as two independent findings, no longer spends two Bonferroni comparisons on one
  // comparison, and now tells the owner the one thing that would actually resolve it.
  const mealEvents = [
    pMeal(2, 'chicken', 9), pMeal(2, 'beef', 10),
    pMeal(4, 'chicken', 9), pMeal(4, 'beef', 10),
    pMeal(6, 'chicken', 9), pMeal(6, 'beef', 10),
    pMeal(1, 'salmon', 9), pMeal(3, 'salmon', 9), pMeal(5, 'salmon', 9), pMeal(7, 'salmon', 9),
  ]
  const symptomEvents = [symptom('vomit', at(2, 11)), symptom('vomit', at(4, 11)), symptom('vomit', at(6, 11))]
  const findings = detectCorrelations(input({ mealEvents, symptomEvents }))
  assert.equal(findings.length, 1, 'one joint candidate, not two cards for one piece of evidence')
  assert.deepEqual(findings[0].proteins, ['beef', 'chicken'], 'both are still implicated — neither is dropped')
  assert.equal(findings[0].jointCandidate, true)
  assert.equal(findings[0].protein, 'beef and chicken', 'the label names the whole cluster')
  assert.ok(findings.every((f) => f.tier === 'early'))
})

Deno.test('detectCorrelations — the cluster SPLITS the moment the diet varies (attribution sharpens on its own)', () => {
  // The resolving action the joint card asks for, proven: same fixture as above, except
  // beef is ALSO fed on two symptom-free control days. That single divergence makes the
  // two exposure vectors different, so the engine can separate them again and emits them
  // as independent candidates. No threshold was crossed and nothing was re-tuned — this
  // is the whole reason clustering is defined as exact vector identity rather than a
  // tunable "how collinear is collinear enough" fraction.
  const mealEvents = [
    pMeal(2, 'chicken', 9), pMeal(2, 'beef', 10),
    pMeal(4, 'chicken', 9), pMeal(4, 'beef', 10),
    pMeal(6, 'chicken', 9), pMeal(6, 'beef', 10),
    pMeal(1, 'salmon', 9), pMeal(3, 'salmon', 9), pMeal(5, 'salmon', 9), pMeal(7, 'salmon', 9),
    // beef without chicken, on symptom-free days — the "feed one without the other" move.
    pMeal(3, 'beef', 10), pMeal(5, 'beef', 10),
  ]
  const symptomEvents = [symptom('vomit', at(2, 11)), symptom('vomit', at(4, 11)), symptom('vomit', at(6, 11))]
  const findings = detectCorrelations(input({ mealEvents, symptomEvents }))
  assert.ok(findings.every((f) => f.jointCandidate === false), 'no joint candidate once they differ')
  assert.ok(
    findings.some((f) => f.protein === 'chicken'),
    'chicken, which stayed case-only, is now separately attributable',
  )
})

// ── Detector ①: B-351 slice 6 — set-membership + collinearity clustering ─────
//
// The two halves of §2, tested as two halves. EXPOSURE (Job 1) is the pure widening: a
// protein hidden as a secondary on an ingredient panel now enters the case-crossover.
// ATTRIBUTION (Job 2) is the guardrail: proteins the matched set cannot tell apart are
// reported jointly and never credited individually.

/** A feeding whose food declares a whole protein SET (food_items.proteins). */
const setMeal = (day: number, proteins: string[], hour: number, attribution?: 'high' | 'low'): MealEvent =>
  meal({
    occurredAt: at(day, hour),
    primaryProtein: proteins[0] ?? null,
    proteins,
    ...(attribution ? { attributionConfidence: attribution } : {}),
  })

Deno.test('B-351 — a hidden SECONDARY protein enters the exposure set (the contaminant this feature exists for)', () => {
  // The textbook elimination-trial failure: a "duck" novel-protein food whose panel also
  // lists chicken by-product meal. Duck is fed EVERY day (staple → concordant → washes
  // out); the contaminated duck-and-chicken bag is fed only on symptom days. Primary-only
  // capture sees pure duck on both and finds nothing at all; the set sees the chicken.
  const mealEvents = [
    ...[1, 3, 5, 7, 9, 11].map((d) => setMeal(d, ['duck'], 9)), // clean duck, symptom-free days
    ...[2, 4, 6, 8].map((d) => setMeal(d, ['duck', 'chicken'], 9)), // the contaminated bag
  ]
  const symptomEvents = [2, 4, 6, 8].map((d) => symptom('vomit', at(d, 15)))

  const blind = detectCorrelations(
    input({ mealEvents: mealEvents.map((m) => ({ ...m, proteins: null })), symptomEvents }),
  )
  assert.equal(blind.length, 0, 'primary-only capture is structurally blind to the contaminant')

  const findings = detectCorrelations(input({ mealEvents, symptomEvents }))
  assert.equal(findings.length, 1)
  assert.deepEqual(findings[0].proteins, ['chicken'], 'the hidden secondary is the correlate')
  assert.equal(findings[0].jointCandidate, false, 'duck is fed without chicken, so they separate cleanly')
})

Deno.test('B-351 — a daily staple + a sporadic co-occurring secondary: the staple washes out, no false signal', () => {
  // §7 adversarial case 1. Chicken is in EVERY feeding (as the primary of the staple AND
  // as a secondary of the sporadic bag), so it is concordant across every matched pair and
  // must never surface. Only the discriminating secondary does.
  const mealEvents = [
    ...[1, 3, 5, 7, 9, 11].map((d) => setMeal(d, ['chicken'], 9)),
    ...[2, 4, 6, 8].map((d) => setMeal(d, ['chicken', 'lamb'], 9)),
  ]
  const symptomEvents = [2, 4, 6, 8].map((d) => symptom('vomit', at(d, 15)))
  const findings = detectCorrelations(input({ mealEvents, symptomEvents }))
  assert.ok(
    findings.every((f) => !f.proteins.includes('chicken')),
    'an omnipresent staple is concordant and washes out — capturing it as a secondary changes nothing',
  )
  assert.deepEqual(findings.map((f) => f.protein), ['lamb'])
})

Deno.test('B-351 — two ALWAYS-together proteins are reported jointly, never one credited over the other', () => {
  // §7 adversarial case 3, and the D5 card. A single bag declaring both proteins is fed on
  // symptom days only; nothing in the record ever separates them. The engine must name
  // both, credit neither, and cap the family at one comparison.
  const mealEvents = [
    ...[1, 3, 5, 7, 9, 11].map((d) => setMeal(d, ['salmon'], 9)),
    ...[2, 4, 6, 8].map((d) => setMeal(d, ['duck', 'chicken'], 9)),
  ]
  const symptomEvents = [2, 4, 6, 8].map((d) => symptom('vomit', at(d, 15)))
  const findings = detectCorrelations(input({ mealEvents, symptomEvents }))
  assert.equal(findings.length, 1, 'ONE candidate, not two — the evidence is one comparison')
  const f = findings[0]
  assert.equal(f.jointCandidate, true)
  assert.deepEqual(f.proteins, ['chicken', 'duck'], 'both named, ascending')
  assert.equal(f.protein, 'chicken and duck')
  // The failure this guards: a surface that only knows `protein` must still see BOTH
  // names, so it can never credit one and exonerate the other by omission.
  assert.ok(f.protein.includes('chicken') && f.protein.includes('duck'))
})

Deno.test('B-351 — a 4-protein food does NOT bloat the Bonferroni family (clusters, not raw proteins)', () => {
  // §7 adversarial case 2 / the Data Scientist's core objection. A 4-protein bag fed
  // alongside a 1-protein staple contributes ONE cluster (its four proteins are mutually
  // inseparable), so the correction a genuine single-protein correlate faces must not
  // silently tighten just because the owner switched to a multi-protein food.
  const symptomEvents = [2, 4, 6, 8].map((d) => symptom('vomit', at(d, 15)))
  const withMulti = detectCorrelations(
    input({
      mealEvents: [
        ...[1, 3, 5, 7, 9, 11].map((d) => setMeal(d, ['salmon'], 9)),
        ...[2, 4, 6, 8].map((d) => setMeal(d, ['beef', 'lamb', 'turkey', 'venison'], 9)),
      ],
      symptomEvents,
    }),
  )
  const withSingle = detectCorrelations(
    input({
      mealEvents: [
        ...[1, 3, 5, 7, 9, 11].map((d) => setMeal(d, ['salmon'], 9)),
        ...[2, 4, 6, 8].map((d) => setMeal(d, ['beef'], 9)),
      ],
      symptomEvents,
    }),
  )
  assert.equal(withMulti.length, 1)
  assert.deepEqual(withMulti[0].proteins, ['beef', 'lamb', 'turkey', 'venison'])
  assert.equal(
    withMulti[0].correctedAlpha,
    withSingle[0].correctedAlpha,
    'four collinear proteins cost exactly one comparison, same as one protein',
  )
})

Deno.test('B-351 — never-exposed proteins stay SINGLETON candidates (a merged zero-vector would loosen the correction)', () => {
  // Proteins with an all-zero exposure vector across the matched set are trivially
  // "identical" to each other. Merging them would shrink the Bonferroni family and make
  // an UNRELATED real finding easier to certify — an anti-conservative direction. They
  // must stay one candidate each, exactly as they were before clustering existed.
  //
  // Fixture: a clean beef→vomit correlation, plus lamb and turkey fed only far outside
  // every analysed window. Their presence must cost comparisons, not save them.
  const symptomEvents = [12, 14, 16, 18].map((d) => symptom('vomit', at(d, 15)))
  const base = [
    ...[11, 13, 15, 17, 19, 21].map((d) => setMeal(d, ['salmon'], 9)),
    ...[12, 14, 16, 18].map((d) => setMeal(d, ['beef'], 9)),
  ]
  const withoutGhosts = detectCorrelations(input({ mealEvents: base, symptomEvents }))
  const withGhosts = detectCorrelations(
    input({ mealEvents: [...base, setMeal(1, ['lamb'], 9), setMeal(2, ['turkey'], 9)], symptomEvents }),
  )
  assert.ok(withoutGhosts.length === 1 && withGhosts.length === 1)
  assert.ok(
    withGhosts[0].correctedAlpha < withoutGhosts[0].correctedAlpha,
    'two never-exposed proteins add two comparisons, not one merged ghost cluster',
  )
})

Deno.test('B-351 — a joint cluster inherits the WEAKEST attribution among its members', () => {
  // Two proteins can share an exposure vector while only one of them ever rode a
  // low-confidence shared bowl. Since the members cannot be separated, claiming the clean
  // one drove it is the same false credit the cluster exists to prevent — so the cluster
  // is only as attributable as its weakest member, and can never reach Established.
  const mealEvents = [
    ...[1, 3, 5, 7, 9, 11, 13].map((d) => setMeal(d, ['salmon'], 9)),
    // Same window, same days: 'duck' alone at high confidence, 'chicken' via a shared bowl.
    ...[2, 4, 6, 8, 10, 12].flatMap((d) => [
      setMeal(d, ['duck'], 9, 'high'),
      setMeal(d, ['chicken'], 10, 'low'),
    ]),
  ]
  const symptomEvents = [2, 4, 6, 8, 10, 12].map((d) => symptom('vomit', at(d, 15)))
  const findings = detectCorrelations(input({ mealEvents, symptomEvents }))
  assert.equal(findings.length, 1)
  assert.equal(findings[0].jointCandidate, true)
  assert.deepEqual(findings[0].proteins, ['chicken', 'duck'])
  assert.equal(findings[0].attributionFloor, 'low', 'the weakest member sets the floor')
  assert.equal(findings[0].tier, 'early', 'and therefore the cluster can never be certified Established')
})

Deno.test('B-351 — a free-fed bowl excludes EVERY protein it carries, not just the front of the pack', () => {
  // B-040 composed with set membership. A standing "duck" bowl that also declares chicken
  // makes BOTH uncontrolled background: if only duck were excluded, the engine would
  // happily build a chicken→symptom case out of an exposure that was standing all along.
  const mealEvents = [
    ...[1, 3, 5, 7, 9, 11].map((d) => setMeal(d, ['salmon'], 9)),
    // Discrete logs of the free-fed food, on symptom days only — the B-040 false correlate.
    ...[2, 4, 6, 8].map((d) => setMeal(d, ['duck', 'chicken'], 9)),
  ]
  const symptomEvents = [2, 4, 6, 8].map((d) => symptom('vomit', at(d, 15)))
  const freeFed: FeedingArrangement = {
    id: nextId(),
    primaryProtein: 'duck',
    proteins: ['duck', 'chicken'],
    activeFrom: at(1, 0),
    activeUntil: null,
  }
  const findings = detectCorrelations(
    input({ mealEvents, symptomEvents, feedingArrangements: [freeFed] }),
  )
  assert.ok(
    findings.every((f) => !f.proteins.includes('chicken') && !f.proteins.includes('duck')),
    'neither the primary nor the secondary of a standing bowl may surface as a correlate',
  )
})

Deno.test('B-351 — a medication VEHICLE drops its WHOLE protein set, not just the primary (B-156 PR C1)', () => {
  // The drug and every protein in its carrier are collinear by construction for that
  // exposure. Crediting the carrier's secondary protein would reintroduce the exact
  // "the chicken did it, not the Zyrtec in the chicken" attribution B-156 PR C1 closed.
  const mealEvents = [
    ...[1, 3, 5, 7, 9, 11].map((d) => setMeal(d, ['salmon'], 9)),
    ...[2, 4, 6, 8].map((d) => ({ ...setMeal(d, ['duck', 'chicken'], 9), isMedicationVehicle: true })),
  ]
  const symptomEvents = [2, 4, 6, 8].map((d) => symptom('vomit', at(d, 15)))
  const findings = detectCorrelations(input({ mealEvents, symptomEvents }))
  assert.equal(findings.length, 0, 'no protein of the vehicle food builds its own food→symptom case')
})

Deno.test('B-351 — a treat carries its full set exactly like a meal (exposure is exposure)', () => {
  // §13's third open question, answered in a test: detector ① ignores food_type, so a
  // chicken-containing TREAT is a chicken exposure. Set membership must not quietly
  // reintroduce a meal/treat asymmetry.
  const mealEvents = [
    ...[1, 3, 5, 7, 9, 11].map((d) => setMeal(d, ['salmon'], 9)),
    ...[2, 4, 6, 8].map((d) => meal({
      occurredAt: at(d, 9),
      primaryProtein: 'duck',
      proteins: ['duck', 'chicken'],
      foodType: 'treat',
    })),
    // Duck also arrives as a clean meal on control days, so the pair separates.
    ...[3, 5].map((d) => setMeal(d, ['duck'], 10)),
  ]
  const symptomEvents = [2, 4, 6, 8].map((d) => symptom('vomit', at(d, 15)))
  const findings = detectCorrelations(input({ mealEvents, symptomEvents }))
  assert.ok(
    findings.some((f) => f.proteins.includes('chicken')),
    'a protein reaching the pet only through treats is still a real exposure',
  )
})

Deno.test('B-351 — a row with no captured set behaves EXACTLY as it did before (pure widening)', () => {
  // The back-compat property that lets slice 6 deploy over a library that is still
  // largely single-protein: proteins=null degrades to [primary_protein].
  const symptomEvents = [2, 4, 6, 8].map((d) => symptom('vomit', at(d, 15)))
  const legacy = [
    ...[1, 3, 5, 7, 9, 11].map((d) => pMeal(d, 'salmon', 9)),
    ...[2, 4, 6, 8].map((d) => pMeal(d, 'beef', 9)),
  ]
  const explicit = legacy.map((m) => ({ ...m, proteins: [m.primaryProtein as string] }))
  assert.deepEqual(
    detectCorrelations(input({ mealEvents: legacy, symptomEvents })),
    detectCorrelations(input({ mealEvents: explicit, symptomEvents })),
  )
})

// ── Slice 6 adversarial-review regressions ───────────────────────────────────
// Every test below reproduces a defect the adversarial pass found by running the real
// module against new fixtures. They are the record of what was broken, so a future
// simplification has to break them out loud.

Deno.test('B-351 — declaring secondaries on UNRELATED foods must not promote a finding Early→Established', () => {
  // Reproduced defect ①(a), the MERGE path — and this fixture is load-bearing in a way an
  // earlier draft of it was not: chicken is fed DAILY while salmon is fed on a subset, so
  // primary-only their exposure vectors DIFFER and they are two candidates. The moment each
  // food declares the other as a secondary, salmon saturates to all-ones like chicken, the
  // two merge, and the Bonferroni family drops 4 → 3 under a completely unrelated finding.
  //
  // Verified by mutation: with the family floor removed, `turkey` — every statistic
  // byte-identical, p = 0.01563 — goes early (alpha 0.0125) → ESTABLISHED (alpha 0.01667).
  // Established is the tier §8.5 uses to decide what a vet sees, so an owner photographing
  // two unrelated bags would have strengthened a claim about a third protein.
  const days = Array.from({ length: 14 }, (_, i) => i + 1)
  const symptomEvents = [2, 4, 6, 8, 10, 12].map((d) => symptom('vomit', at(d, 15)))
  const build = (sets: boolean) =>
    input({
      mealEvents: [
        ...[2, 4, 6, 8, 10, 12].map((d) => setMeal(d, ['turkey'], 9)),
        ...days.map((d) => setMeal(d, sets ? ['chicken', 'salmon'] : ['chicken'], 7)),
        ...[2, 4, 6].map((d) => setMeal(d, sets ? ['salmon', 'chicken'] : ['salmon'], 10)),
        ...[1, 5, 9].map((d) => setMeal(d, ['beef'], 11)),
      ],
      symptomEvents,
    })
  const primaryOnly = detectCorrelations(build(false))
  const withSets = detectCorrelations(build(true))
  const t1 = primaryOnly.find((f) => f.protein === 'turkey')
  const t2 = withSets.find((f) => f.protein === 'turkey')
  assert.ok(t1 && t2, 'turkey fires in both runs')
  assert.equal(t1!.pValue, t2!.pValue, 'the statistics really are identical — only the family moved')
  assert.equal(
    t2!.correctedAlpha,
    t1!.correctedAlpha,
    'the family floor holds: capture about other foods can never loosen the bar',
  )
  assert.equal(t2!.tier, 'early', 'and so the tier that gates the vet report does not flip')
})

Deno.test('B-351 — a free-fed bowl declaring a SECOND protein must not promote a finding in ANOTHER symptom lane', () => {
  // Reproduced defect ①(b) — the sharper of the two, because the mitigation that would
  // otherwise cover it does not travel. A standing bowl used to remove ONE protein from
  // candidacy and now removes every protein it declares. The Bonferroni family is shared
  // across symptom lanes, but the `standingConfounder` tier cap is scoped to the lane the
  // bowl actually overlaps — so a bowl that is down only during the VOMIT window can loosen
  // the bar under a DIARRHEA finding it never touched.
  //
  // Verified by mutation: with the family floor removed, adding `salmon` to the bowl moves
  // the diarrhea/turkey finding's alpha 0.00714 → 0.00833 against a fixed p = 0.00781, i.e.
  // early → ESTABLISHED, which is the tier §8.5 uses to decide what reaches a vet.
  const symptomEvents = [
    ...[2, 4, 6, 8, 10, 12, 14].map((d) => symptom('diarrhea', at(d, 15))),
    ...[22, 24, 26].map((d) => symptom('vomit', at(d, 15))),
  ]
  const build = (bowl: string[]) =>
    input({
      mealEvents: [
        ...[2, 4, 6, 8, 10, 12, 14].map((d) => setMeal(d, ['turkey'], 9)),
        ...Array.from({ length: 28 }, (_, i) => setMeal(i + 1, ['chicken'], 7)),
        ...[2, 4, 6, 22, 24].map((d) => setMeal(d, ['salmon'], 10)),
        ...[1, 5, 9, 21, 25].map((d) => setMeal(d, ['beef'], 11)),
      ],
      symptomEvents,
      // Down only over the VOMIT window — so it confounds that lane and not the other.
      feedingArrangements: [
        { id: nextId(), primaryProtein: 'chicken', proteins: bowl, activeFrom: at(20, 0), activeUntil: null },
      ],
    })
  const narrow = detectCorrelations(build(['chicken']))
  const wide = detectCorrelations(build(['chicken', 'salmon']))
  const pick = (fs: CorrelationFinding[]) =>
    fs.find((f) => f.symptomType === 'diarrhea' && f.protein === 'turkey')
  const d1 = pick(narrow)
  const d2 = pick(wide)
  assert.ok(d1 && d2, 'the diarrhea finding fires in both runs')
  assert.equal(d1!.pValue, d2!.pValue, 'untouched by the bowl — only the family moved')
  assert.equal(
    d2!.correctedAlpha,
    d1!.correctedAlpha,
    "a bowl's extra declared protein must not loosen an unrelated lane's bar",
  )
  assert.equal(d2!.tier, 'early')
})

Deno.test('B-351 — the family floor does NOT re-introduce the bloat §7 #2 rules out', () => {
  // The floor is a FLOOR: a 4-protein bag must still cost one comparison, and the bar
  // against a real single-protein correlate must not tighten just because the owner
  // photographed a multi-protein panel. (This is the AC the adversarial pass verified
  // passing before the floor existed; it must still pass with it.)
  const symptomEvents = [2, 4, 6, 8, 10, 12].map((d) => symptom('vomit', at(d, 15)))
  const build = (bagSet: string[]) =>
    input({
      mealEvents: [
        ...[2, 4, 6, 8, 10, 12].map((d) => setMeal(d, ['turkey'], 9)),
        ...Array.from({ length: 14 }, (_, i) => setMeal(i + 1, bagSet, 7)),
      ],
      symptomEvents,
    })
  const single = detectCorrelations(build(['beef']))
  const multi = detectCorrelations(build(['beef', 'pork', 'lamb', 'salmon']))
  const a = single.find((f) => f.protein === 'turkey')
  const b = multi.find((f) => f.protein === 'turkey')
  assert.ok(a && b)
  assert.equal(b!.correctedAlpha, a!.correctedAlpha, 'a 4-protein bag costs exactly one comparison')
  assert.equal(b!.tier, a!.tier)
})

Deno.test('B-351 — a joint candidate is CAPPED AT EARLY, so it never reaches the vet report (§7 #4)', () => {
  // Reproduced defect ④: a perfectly collinear cluster with clean attribution and enough
  // matched pairs reached `established` and printed "chicken and duck reached the established
  // association threshold" on the report. Established is the tier §8.5 uses to decide what a
  // vet sees at all; certifying an association we cannot attribute to a specific antigen is
  // exactly the claim that tier withholds.
  const mealEvents = [
    ...[1, 3, 5, 7, 9, 11, 13, 15].map((d) => setMeal(d, ['salmon'], 9)),
    ...[2, 4, 6, 8, 10, 12, 14].map((d) => setMeal(d, ['duck', 'chicken'], 9)),
  ]
  const symptomEvents = [2, 4, 6, 8, 10, 12, 14].map((d) => symptom('vomit', at(d, 15)))
  const findings = detectCorrelations(input({ mealEvents, symptomEvents }))
  const joint = findings.find((f) => f.jointCandidate)
  assert.ok(joint, 'the joint candidate still fires — it is capped, not suppressed')
  assert.equal(joint!.tier, 'early', 'collinearity is itself an uncontrolled variable')
})

Deno.test('B-351 — an ACTIVE DIET TRIAL switches the joint action to the vet, and never suppresses the finding', () => {
  // Reproduced defect ②, the highest-severity one. `priorityBand` promotes a correlation to
  // the LEAD slot for trial pets, so "feed one without the other" would lead Home for the
  // owner running a vet-directed elimination diet — the population §7 #6 says joint
  // candidates are MOST likely for.
  const mealEvents = [
    ...[1, 3, 5, 7, 9, 11].map((d) => setMeal(d, ['salmon'], 9)),
    ...[2, 4, 6, 8].map((d) => setMeal(d, ['duck', 'chicken'], 9)),
  ]
  const symptomEvents = [2, 4, 6, 8].map((d) => symptom('vomit', at(d, 15)))
  const onTrial = detectCorrelations(
    input({ pet: { ...dog, dietTrialActive: true }, mealEvents, symptomEvents }),
  )
  const offTrial = detectCorrelations(input({ mealEvents, symptomEvents }))
  assert.equal(onTrial.length, offTrial.length, 'the finding is NOT suppressed on a trial pet')
  assert.equal(onTrial.find((f) => f.jointCandidate)!.jointGuidance, 'ask_vet')
  assert.equal(offTrial.find((f) => f.jointCandidate)!.jointGuidance, 'feed_apart')
})

Deno.test('B-351 — a cluster member that is only "low" in a CONTROL window still lowers the floor', () => {
  // The narrow gap the adversarial pass found in the floor loop: it ran inside `if (inCase)`,
  // so an exposure attributable only through a shared bowl on control days left the floor at
  // 'high'. A discordant pair is built from BOTH windows, so an unattributable control
  // exposure undermines the comparison just as much as a case one.
  const clean = [
    ...[1, 3, 5, 7, 9, 11, 13].map((d) => setMeal(d, ['salmon'], 9, 'high')),
    ...[2, 4, 6, 8, 10, 12].map((d) => setMeal(d, ['beef'], 9, 'high')),
  ]
  // Add a low-confidence beef exposure on a CONTROL day only.
  const withLowControl = [...clean, setMeal(3, ['beef'], 10, 'low')]
  const a = detectCorrelations(input({ mealEvents: clean, symptomEvents: [2, 4, 6, 8, 10, 12].map((d) => symptom('vomit', at(d, 15))) }))
  const b = detectCorrelations(input({ mealEvents: withLowControl, symptomEvents: [2, 4, 6, 8, 10, 12].map((d) => symptom('vomit', at(d, 15))) }))
  const beefA = a.find((f) => f.proteins.includes('beef'))
  const beefB = b.find((f) => f.proteins.includes('beef'))
  assert.ok(beefA && beefB)
  assert.equal(beefA!.attributionFloor, 'high')
  assert.equal(beefB!.attributionFloor, 'low', 'the control arm counts toward the floor too')
})

Deno.test('jointProteinLabel — names every member, and reads as English at 1, 2 and 3+', () => {
  assert.equal(jointProteinLabel(['chicken']), 'chicken')
  assert.equal(jointProteinLabel(['chicken', 'duck']), 'chicken and duck')
  assert.equal(jointProteinLabel(['beef', 'chicken', 'duck']), 'beef, chicken and duck')
  // The invariant that matters more than the grammar: nobody is left out.
  const members = ['beef', 'chicken', 'duck', 'lamb']
  const label = jointProteinLabel(members)
  assert.ok(members.every((m) => label.includes(m)))
})

// ── Detector ①: B-040 free-feeding ingestion (standing exposures, PR 4) ──────

Deno.test('detectCorrelations — B-040: a free-fed food does not surface from its OWN sporadic discrete logs (no false correlate)', () => {
  // A pet free-fed chicken 24/7, plus a daily beef staple. Chicken ALSO gets logged
  // as a discrete meal on symptom days only (the owner happens to log it then).
  // WITHOUT the arrangement, that sporadic discrete chicken false-fires (present in
  // case windows, absent from controls). WITH the free-fed fact, chicken is excluded
  // from candidacy (background context, §3) → it cannot surface. Beef is a daily
  // staple → concordant → washes out. Net: no finding (the honest answer).
  const mealEvents = [
    ...staple(1, 7, 'beef', 9), // daily staple → washes out, but gives contrast + eligibility
    pMeal(2, 'chicken', 10), // discrete chicken logged only on symptom days
    pMeal(4, 'chicken', 10),
    pMeal(6, 'chicken', 10),
  ]
  const symptomEvents = [symptom('vomit', at(2, 11)), symptom('vomit', at(4, 11)), symptom('vomit', at(6, 11))]

  // Sanity: without the free-fed fact, the sporadic discrete chicken DOES false-fire.
  const withoutArr = detectCorrelations(input({ mealEvents, symptomEvents }))
  assert.equal(withoutArr.length, 1, 'baseline: sporadic discrete chicken surfaces as an Early correlate')
  assert.equal(withoutArr[0].protein, 'chicken')

  // With the free-fed fact, chicken is always-present → concordant → washes out.
  const withArr = detectCorrelations(
    input({ mealEvents, symptomEvents, feedingArrangements: [arrangement('chicken', at(1, 0), null)] }),
  )
  assert.equal(withArr.length, 0, 'a free-fed food is excluded — never a clean correlate on its own')
})

Deno.test('detectCorrelations — B-040: a free-fed food cannot MANUFACTURE a correlate at its active-window boundary (adversarial review)', () => {
  // The adversarial-review counterexample (PR 4): a new free-fed chicken introduced at
  // a CONTIGUOUS symptom flare. The discrete data alone is ONE chicken log (b=1, below
  // the discordant floor → no finding). With the arrangement, chicken is present on
  // every symptom day inside its span, but the time-of-day-matched controls are forced
  // onto days BEFORE activeFrom (contiguous symptom days leave no in-span control day),
  // where chicken is genuinely absent — which (pre-fix) fabricated case-discordant
  // pairs and surfaced an Early chicken correlate the discrete data cannot support.
  // A free-fed protein is background context, never a clean correlate on its own (§3),
  // so it is excluded entirely; its active-window boundary can no longer manufacture one.
  const mealEvents = [
    ...staple(1, 25, 'beef', 8), // eligibility + contrast; concordant → washes out
    pMeal(12, 'chicken', 9), // the single discrete chicken log, at introduction
  ]
  const symptomEvents = [12, 13, 14, 15].map((d) => symptom('vomit', at(d, 11)))

  // Baseline: without the arrangement, a single discrete chicken log is below the Early
  // discordant floor (b=1 < 2) → no chicken finding.
  const withoutArr = detectCorrelations(input({ mealEvents, symptomEvents }))
  assert.equal(
    withoutArr.some((f) => f.protein === 'chicken'),
    false,
    'one discrete chicken log alone is below the discordant floor',
  )

  // With the free-fed arrangement, the active-window boundary must NOT fabricate one.
  const withArr = detectCorrelations(
    input({ mealEvents, symptomEvents, feedingArrangements: [arrangement('chicken', at(12, 0), null)] }),
  )
  assert.equal(
    withArr.some((f) => f.protein === 'chicken'),
    false,
    'a free-fed protein is excluded — its active-window boundary cannot manufacture a correlate',
  )
})

Deno.test('detectCorrelations — B-040: an in-window free-fed bowl CAPS an otherwise-Established finding at Early (confounder)', () => {
  // The Established fixture (beef → vomit, 6 clean pairs), but the pet ALSO free-feeds
  // a SEPARATE food (salmon) the whole time. Salmon is never the subject of a finding
  // (not a discrete-meal protein), but as an uncontrolled standing exposure it confounds
  // the matched set → beef can no longer reach Established (§3 engine rule). The sample
  // size and beef's own attribution are unchanged — only the tier is capped.
  const mealEvents = [
    ...staple(1, 12, 'chicken', 9),
    ...[1, 2, 3, 4, 5, 6].map((d) => pMeal(d, 'beef', 10)),
  ]
  const symptomEvents = [1, 2, 3, 4, 5, 6].map((d) => symptom('vomit', at(d, 11)))
  const findings = detectCorrelations(
    input({ mealEvents, symptomEvents, feedingArrangements: [arrangement('salmon', at(1, 0), null)] }),
  )
  assert.equal(findings.length, 1)
  const f = findings[0]
  assert.equal(f.protein, 'beef')
  assert.equal(f.matchedPairs, 6, 'same sample size that reached Established with no free-feeding')
  assert.equal(f.attributionFloor, 'high', "beef's own attribution is untouched — salmon is the confounder")
  assert.equal(f.tier, 'early', 'an uncontrolled standing exposure in-window blocks Established')
})

Deno.test('detectCorrelations — B-040: a null-protein free-fed bowl still caps the tier (generic standing confounder)', () => {
  // Even when the free-fed food has no identified protein, it is an uncontrolled
  // standing exposure and must cap the tier. It injects no named protein (so it never
  // becomes a finding) but still sets standingInWindow.
  const mealEvents = [
    ...staple(1, 12, 'chicken', 9),
    ...[1, 2, 3, 4, 5, 6].map((d) => pMeal(d, 'beef', 10)),
  ]
  const symptomEvents = [1, 2, 3, 4, 5, 6].map((d) => symptom('vomit', at(d, 11)))
  const findings = detectCorrelations(
    input({ mealEvents, symptomEvents, feedingArrangements: [arrangement(null, at(1, 0), null)] }),
  )
  assert.equal(findings.length, 1)
  assert.equal(findings[0].protein, 'beef')
  assert.equal(findings[0].tier, 'early', 'an unidentified standing exposure is still a confounder')
})

Deno.test('detectCorrelations — B-040: an ENDED arrangement (active span before the episodes) does NOT cap (boundary respect)', () => {
  // The same Established fixture shifted to days 5–16, with a free-fed bowl that was
  // active ONLY on days 1–2 and has since ended. No analysis window overlaps that span,
  // so it is correctly absent — no blanket "always present forever" — and Established
  // is reached. This is the active-window boundary being honoured.
  const mealEvents = [
    ...staple(5, 16, 'chicken', 9),
    ...[5, 6, 7, 8, 9, 10].map((d) => pMeal(d, 'beef', 10)),
  ]
  const symptomEvents = [5, 6, 7, 8, 9, 10].map((d) => symptom('vomit', at(d, 11)))
  const findings = detectCorrelations(
    input({ mealEvents, symptomEvents, feedingArrangements: [arrangement('salmon', at(1, 0), at(2, 0))] }),
  )
  assert.equal(findings.length, 1)
  const f = findings[0]
  assert.equal(f.protein, 'beef')
  assert.equal(f.matchedPairs, 6)
  assert.equal(f.tier, 'established', 'an arrangement that ended before the episodes does not confound them')
})

// ── Detector ①: B-117 PR 9 — medication as confounder (§8) ───────────────────

Deno.test('doseToMedicationWindow — administered doses become a point window; not-given doses are dropped', () => {
  // given / partial / null(→given default) = drug ON BOARD → a point window at the dose time.
  for (const adherence of ['given', 'partial', null]) {
    const w = doseToMedicationWindow({ medicationItemId: 'drug-1', occurredAt: at(5, 9), adherence })
    assert.ok(w, `adherence=${adherence} must yield a window`)
    assert.equal(w!.activeFrom, at(5, 9))
    assert.equal(w!.activeUntil, at(5, 9), 'a dose is a POINT — from === until')
  }
  // missed / refused = drug NOT given → NEVER an exposure (a forgotten antibiotic must not
  // suppress a real food finding; absence of a given dose is not drug-presence).
  assert.equal(doseToMedicationWindow({ medicationItemId: 'd', occurredAt: at(5, 9), adherence: 'missed' }), null)
  assert.equal(doseToMedicationWindow({ medicationItemId: 'd', occurredAt: at(5, 9), adherence: 'refused' }), null)
})

Deno.test('detectCorrelations — B-117: an acute drug case-enriched across a symptom cluster SUPPRESSES the food correlation', () => {
  // THE §1 / §13-PR9 counterexample: a "chicken → vomit" that is really "antibiotic → nausea".
  // A contiguous vomit flare (days 11–14) on which chicken is the food in-window; the
  // time-matched controls are forced onto symptom-free days 10/15, where chicken is absent
  // → WITHOUT med context chicken false-fires as an Early correlate. An antibiotic regimen
  // is active EXACTLY over the flare (days 11–14) and absent from the off-flare controls →
  // the drug is case-enriched (clears the same case-crossover bar a protein would), so we
  // cannot separate drug from food → the engine declines to surface "chicken → vomit".
  const mealEvents = [
    ...staple(1, 20, 'beef', 9), // daily staple: eligibility + contrast; concordant → washes out
    pMeal(11, 'chicken', 10),
    pMeal(12, 'chicken', 10),
    pMeal(13, 'chicken', 10),
    pMeal(14, 'chicken', 10),
  ]
  const symptomEvents = [11, 12, 13, 14].map((d) => symptom('vomit', at(d, 11)))

  // Baseline: without med context, chicken surfaces (the false attribution we must prevent).
  const baseline = detectCorrelations(input({ mealEvents, symptomEvents }))
  assert.equal(baseline.some((f) => f.protein === 'chicken'), true, 'baseline: chicken false-fires')

  // With an antibiotic active over the flare, chicken is suppressed entirely.
  const withMed = detectCorrelations(
    input({ mealEvents, symptomEvents, medicationWindows: [medRegimen(at(11, 0), at(14, 12))] }),
  )
  assert.equal(
    withMed.some((f) => f.protein === 'chicken'),
    false,
    'a case-enriched drug suppresses the symptom\'s food correlations (declines the false attribution)',
  )
  assert.equal(withMed.length, 0, 'nothing else surfaces — the honest answer while a drug confounds the window')
})

Deno.test('detectCorrelations — B-117: suppression works off regimen-UNLINKED dose points (the dominant signal today, B-135)', () => {
  // Same flare, but the drug presence comes from administered DOSE EVENTS (not a regimen) —
  // the current reality, since logged doses are regimen-unlinked. Each dose is a point in its
  // own case window (given ~2h before onset), absent from the off-flare controls → case-enriched
  // → suppressed. Proves the confounder pass does not depend on a regimen having been set up.
  const mealEvents = [
    ...staple(1, 20, 'beef', 9),
    ...[11, 12, 13, 14].map((d) => pMeal(d, 'chicken', 10)),
  ]
  const symptomEvents = [11, 12, 13, 14].map((d) => symptom('vomit', at(d, 11)))
  const withDoses = detectCorrelations(
    input({
      mealEvents,
      symptomEvents,
      medicationWindows: [11, 12, 13, 14].map((d) => medDose(at(d, 9))),
    }),
  )
  assert.equal(
    withDoses.some((f) => f.protein === 'chicken'),
    false,
    'administered dose points alone suppress a case-enriched confounded correlation',
  )
})

Deno.test('detectCorrelations — B-117: missed/refused doses are NOT on board — a forgotten drug does not suppress a real finding', () => {
  // The SAME flare + dose times as the dose-point suppression test, but every dose was MISSED
  // (owner forgot) → the drug was never administered → it is NOT on board → it must not
  // suppress. doseToMedicationWindow drops missed/refused upstream, so the engine sees no med
  // windows and chicken surfaces exactly as the baseline. Modelling a non-administration as
  // drug-presence would be a false negative we would never catch.
  const mealEvents = [
    ...staple(1, 20, 'beef', 9),
    ...[11, 12, 13, 14].map((d) => pMeal(d, 'chicken', 10)),
  ]
  const symptomEvents = [11, 12, 13, 14].map((d) => symptom('vomit', at(d, 11)))
  const missedWindows = [11, 12, 13, 14]
    .map((d) => doseToMedicationWindow({ medicationItemId: 'drug-1', occurredAt: at(d, 9), adherence: 'missed' }))
    .filter((w): w is MedicationWindow => w !== null)
  assert.equal(missedWindows.length, 0, 'missed doses produce no exposure windows')
  const withMissed = detectCorrelations(input({ mealEvents, symptomEvents, medicationWindows: missedWindows }))
  assert.equal(withMissed.some((f) => f.protein === 'chicken'), true, 'a forgotten drug does not suppress chicken')
})

Deno.test('detectCorrelations — B-117: a CHRONIC concordant drug does NOT suppress, but caps the tier at Early (§8 caveat)', () => {
  // The Established beef fixture (6 clean pairs), plus a chronic drug on board the WHOLE time
  // (active since before the episodes, still active). It sits in BOTH the case and control
  // windows of every pair → concordant → the self-matching controls for it → it does NOT
  // suppress (we must not gut the wedge for chronically-medicated pets). But an uncontrolled
  // drug on board means we cannot certify Established, so — like a free-fed standing exposure —
  // it caps the finding at Early. The insight still surfaces; only the tier is caveated.
  const mealEvents = [
    ...staple(1, 12, 'chicken', 9),
    ...[1, 2, 3, 4, 5, 6].map((d) => pMeal(d, 'beef', 10)),
  ]
  const symptomEvents = [1, 2, 3, 4, 5, 6].map((d) => symptom('vomit', at(d, 11)))
  const findings = detectCorrelations(
    input({ mealEvents, symptomEvents, medicationWindows: [medRegimen(at(1, 0), null)] }),
  )
  assert.equal(findings.length, 1, 'the real beef correlation still surfaces — not suppressed')
  const f = findings[0]
  assert.equal(f.protein, 'beef')
  assert.equal(f.matchedPairs, 6, 'same sample size that reached Established with no medication')
  assert.equal(f.attributionFloor, 'high', "beef's own attribution is untouched — the drug is the confounder")
  assert.equal(f.tier, 'early', 'a present-but-concordant drug caps Established at Early (caveated)')
})

Deno.test('detectCorrelations — B-117: medicationWindows:[] is byte-identical to no medication context (inert)', () => {
  // The empty-input no-op contract. An explicit empty array must reach Established exactly as
  // the no-medicationWindows Established fixture does — the confounder pass adds nothing when
  // there are no meds.
  const mealEvents = [
    ...staple(1, 12, 'chicken', 9),
    ...[1, 2, 3, 4, 5, 6].map((d) => pMeal(d, 'beef', 10)),
  ]
  const symptomEvents = [1, 2, 3, 4, 5, 6].map((d) => symptom('vomit', at(d, 11)))
  const findings = detectCorrelations(input({ mealEvents, symptomEvents, medicationWindows: [] }))
  assert.equal(findings.length, 1)
  assert.equal(findings[0].protein, 'beef')
  assert.equal(findings[0].tier, 'established', 'an empty medicationWindows must not change anything')
})

Deno.test('detectCorrelations — B-117: a drug started MID-window (control-enriched, not case-enriched) does NOT over-suppress', () => {
  // Adversarial: a chronic drug introduced PART-WAY through the analysis (day 4) on the
  // Established beef fixture (symptom days 1–6). The early cases (1–3) predate the drug; their
  // controls (days 7–12) are after it → the drug is CONTROL-enriched (medC), the OPPOSITE of the
  // dangerous case-enriched direction. Suppression fires ONLY on case-enrichment (b>c, positive
  // riskDifference), so a control-enriched drug must NOT suppress — it only caps at Early.
  const mealEvents = [
    ...staple(1, 12, 'chicken', 9),
    ...[1, 2, 3, 4, 5, 6].map((d) => pMeal(d, 'beef', 10)),
  ]
  const symptomEvents = [1, 2, 3, 4, 5, 6].map((d) => symptom('vomit', at(d, 11)))
  const findings = detectCorrelations(
    input({ mealEvents, symptomEvents, medicationWindows: [medRegimen(at(4, 0), null)] }),
  )
  assert.equal(findings.length, 1, 'a control-enriched drug must not suppress a real finding')
  assert.equal(findings[0].protein, 'beef')
  assert.equal(findings[0].tier, 'early', 'present-in-window → capped at Early, but never suppressed')
})

Deno.test('detectCorrelations — B-117: a brief drug touching few of MANY symptom episodes does not suppress (riskDifference floor)', () => {
  // Adversarial: the riskDifference floor is what stops a brief/incidental drug from suppressing
  // a long symptom history. 11 vomit episodes (even days 2–22) with beef case-enriched on each,
  // chicken a daily staple. A drug touches only 2 of the 11 case windows (days 2, 4) → medB=2
  // (meets the discordant-case floor) BUT riskDifference = 2/11 ≈ 0.18 < 0.20 → NOT a confounder.
  // The beef correlation is preserved (capped at Early, since a drug is present in-window).
  const evenDays = [2, 4, 6, 8, 10, 12, 14, 16, 18, 22]
  const mealEvents = [
    ...staple(1, 23, 'chicken', 9),
    ...evenDays.map((d) => pMeal(d, 'beef', 10)),
    pMeal(20, 'beef', 10),
  ]
  const symptomEvents = [...evenDays, 20].sort((a, b) => a - b).map((d) => symptom('vomit', at(d, 11)))
  const findings = detectCorrelations(
    input({
      mealEvents,
      symptomEvents,
      medicationWindows: [medDose(at(2, 9)), medDose(at(4, 9))],
    }),
  )
  const beef = findings.find((f) => f.protein === 'beef')
  assert.ok(beef, 'a drug touching only 2 of 11 episodes must not suppress the beef correlation')
  assert.equal(beef!.tier, 'early', 'a drug present in-window caps at Early, but the riskDifference floor blocks suppression')
})

Deno.test('detectCorrelations — B-117: suppression is symptom-type-wide — two co-enriched proteins are both suppressed (documented trade-off)', () => {
  // When a drug confounds a symptom window, the engine cannot disentangle WHICH food is
  // implicated (drug + every co-enriched food are collinear in the matched set, and a systemic
  // drug plausibly shifts the response to all foods). The honest, conservative output is to
  // suppress ALL of that symptom's food correlations — accepting a temporary false negative on a
  // genuinely-independent food over a false attribution (§1). Both chicken AND beef are
  // case-enriched over the flare; the antibiotic suppresses both.
  const mealEvents = [
    ...staple(1, 20, 'salmon', 8), // staple: contrast + eligibility; concordant → washes out
    ...[11, 12, 13, 14].flatMap((d) => [pMeal(d, 'chicken', 9), pMeal(d, 'beef', 10)]),
  ]
  const symptomEvents = [11, 12, 13, 14].map((d) => symptom('vomit', at(d, 11)))

  const baseline = detectCorrelations(input({ mealEvents, symptomEvents }))
  // Chicken and beef are fed on identical days here, so post-B-351 they false-fire as ONE
  // joint candidate rather than two — the trade-off this test documents is unchanged
  // (both proteins are implicated, the drug suppresses both), only its shape is.
  assert.deepEqual(
    baseline.flatMap((f) => f.proteins).sort(),
    ['beef', 'chicken'],
    'baseline: both proteins false-fire over the flare',
  )
  const withMed = detectCorrelations(
    input({ mealEvents, symptomEvents, medicationWindows: [medRegimen(at(11, 0), at(14, 12))] }),
  )
  assert.equal(withMed.length, 0, 'a confounding drug suppresses every food correlation for that symptom type')
})

Deno.test('detectCorrelations — B-117: suppressing one symptom type must NOT inflate an UNRELATED finding\'s tier (Bonferroni family stays stable)', () => {
  // Adversarial-review defect (B-117 PR 9): when a drug suppresses a whole symptom type, those
  // withdrawn candidates must STILL count toward the multiple-comparison family — else
  // correctedAlpha grows and an UNRELATED finding flips Early→Established purely because we
  // suppressed elsewhere (a tier-inflation wart, never a false reassurance). Fixture: a clean
  // beef→DIARRHEA correlation (6 pairs) + a separate, far-away vomit flare an antibiotic
  // suppresses. The diarrhea finding's correctedAlpha and tier must be IDENTICAL whether or not
  // the unrelated antibiotic suppresses the vomit type.
  const mealEvents = [
    ...staple(1, 30, 'chicken', 8), // washes out both types; eligibility + contrast everywhere
    ...[2, 5, 8, 11, 14, 17].map((d) => pMeal(d, 'beef', 10)), // beef enriched on diarrhea days only
  ]
  const symptomEvents = [
    ...[2, 5, 8, 11, 14, 17].map((d) => symptom('diarrhea', at(d, 11))),
    ...[22, 23, 24].map((d) => symptom('vomit', at(d, 11))), // a separate, unrelated vomit flare
  ]
  const beefDiarrhea = (fs: CorrelationFinding[]) =>
    fs.find((f) => f.protein === 'beef' && f.symptomType === 'diarrhea')

  const noMed = detectCorrelations(input({ mealEvents, symptomEvents }))
  const withMed = detectCorrelations(
    input({ mealEvents, symptomEvents, medicationWindows: [medRegimen(at(22, 0), at(24, 12))] }),
  )
  const bdNo = beefDiarrhea(noMed)
  const bdMed = beefDiarrhea(withMed)
  assert.ok(bdNo && bdMed, 'the beef→diarrhea finding exists in both runs (diarrhea is never suppressed)')
  assert.equal(withMed.some((f) => f.symptomType === 'vomit'), false, 'the vomit type IS suppressed by the antibiotic')
  assert.equal(
    bdMed!.correctedAlpha,
    bdNo!.correctedAlpha,
    'suppressing the vomit type must not shrink the Bonferroni family for the unrelated diarrhea finding',
  )
  assert.equal(bdMed!.tier, bdNo!.tier, "the unrelated finding's tier must not inflate Early→Established")
})

// ── Detector ①: B-156 PR C1 — the dose↔vehicle pairing (combo confounder) ────
//
// A medication given INSIDE a food (a pill in a Delectable) is ONE act stored as TWO events —
// a meal/treat AND a dose, linked by paired_event_id. For that exposure the food and the drug
// are collinear by construction, so the engine attributes it to the DRUG, never the food:
//   • the vehicle meal's protein is dropped from the case/control exposure set (PR C1 core);
//   • an in-doubt combo dose (vehicle refused/picked, adherence still null) is NOT on board
//     (B-174 — the carrier wasn't eaten → the drug most likely wasn't delivered).
// Both reconcile with the B-117 PR 9 confounder pass; absent (no combos) ⇒ byte-identical.

const vehicleMeal = (day: number, protein: string, hour = 10): MealEvent =>
  meal({ occurredAt: at(day, hour), primaryProtein: protein, isMedicationVehicle: true })

Deno.test('doseToMedicationWindow — B-174: an unconfirmed combo dose with a refused/picked vehicle is NOT on board', () => {
  const base = { medicationItemId: 'drug-1', occurredAt: at(5, 9) }
  // The exact collision B-174 resolves: B3 lands a combo dose at adherence `null` ("unconfirmed")
  // when the owner marked the carrier food refused/picked. The carrier wasn't eaten → the pill in
  // it most likely wasn't delivered → not on board → no window (just like a refused dose).
  assert.equal(doseToMedicationWindow({ ...base, adherence: null, pairedVehicleIntake: 'refused' }), null)
  assert.equal(doseToMedicationWindow({ ...base, adherence: null, pairedVehicleIntake: 'picked' }), null)
  // The carrier WAS eaten (some/most/all) → §5.1 default holds → on board (a point window). This
  // also keeps B3's documented `some`-edge known-limit (B-173): `some` reads as given/on-board.
  for (const intake of ['some', 'most', 'all'] as const) {
    const w = doseToMedicationWindow({ ...base, adherence: null, pairedVehicleIntake: intake })
    assert.ok(w, `vehicle=${intake} → the dose is on board`)
    assert.equal(w!.activeFrom, at(5, 9), 'a dose is still a POINT at its time')
  }
  // An EXPLICIT owner answer overrides the in-doubt drop: "I pilled her directly after she spat
  // the treat" → given/partial → on board even on a refused vehicle.
  assert.ok(doseToMedicationWindow({ ...base, adherence: 'given', pairedVehicleIntake: 'refused' }))
  assert.ok(doseToMedicationWindow({ ...base, adherence: 'partial', pairedVehicleIntake: 'picked' }))
  // missed/refused adherence is dropped regardless of the vehicle (unchanged from PR 9).
  assert.equal(doseToMedicationWindow({ ...base, adherence: 'missed', pairedVehicleIntake: 'all' }), null)
  assert.equal(doseToMedicationWindow({ ...base, adherence: 'refused', pairedVehicleIntake: 'all' }), null)
  // A STANDALONE null dose (no vehicle) is UNTOUCHED — still administered (§5.1). The new branch
  // requires a refused/picked vehicle, which only a combo has, so standalone semantics can't drift.
  assert.ok(doseToMedicationWindow({ ...base, adherence: null }), 'standalone null = administered')
  assert.ok(
    doseToMedicationWindow({ ...base, adherence: null, pairedVehicleIntake: null }),
    'a combo whose vehicle intake we cannot see (deleted / out-of-lookback) keeps the §5.1 default',
  )
})

Deno.test('detectCorrelations — B-156 PR C1: a protein logged ONLY as a medication vehicle never builds a food correlation', () => {
  // THE combo false-attribution: every chicken exposure over the flare is a pill-in-a-treat. The
  // same fixture WITHOUT the pairing false-fires "chicken → vomit" (the B-117 baseline). With the
  // vehicle flag set, the chicken is attributed to the drug and never surfaces as a food card —
  // even with NO medication window present, the per-exposure drop alone is decisive.
  const baseMeals = staple(1, 20, 'beef', 9)
  const symptomEvents = [11, 12, 13, 14].map((d) => symptom('vomit', at(d, 11)))

  const baseline = detectCorrelations(
    input({ mealEvents: [...baseMeals, ...[11, 12, 13, 14].map((d) => pMeal(d, 'chicken', 10))], symptomEvents }),
  )
  assert.equal(baseline.some((f) => f.protein === 'chicken'), true, 'baseline (clean chicken) false-fires')

  const asVehicle = detectCorrelations(
    input({ mealEvents: [...baseMeals, ...[11, 12, 13, 14].map((d) => vehicleMeal(d, 'chicken'))], symptomEvents }),
  )
  assert.equal(
    asVehicle.some((f) => f.protein === 'chicken'),
    false,
    'a vehicle-only protein is attributed to the drug, never surfaced as a food correlation',
  )
})

Deno.test('detectCorrelations — B-156 PR C1: a vehicle is a PER-EXPOSURE drop, not a candidacy exclusion (unlike free-fed)', () => {
  // The load-bearing distinction from free-feeding: a free-fed protein is excluded from candidacy
  // WHOLESALE (always present); a vehicle drops only ITS OWN exposure. Here chicken is case-
  // enriched via CLEAN meals over the flare AND also appears as a medication vehicle on two
  // symptom-free days. The clean flare signal must still fire — the off-flare vehicle exposures
  // must NOT blind the engine to the protein the way a free-fed exclusion would.
  const mealEvents = [
    ...staple(1, 20, 'beef', 9),
    ...[11, 12, 13, 14].map((d) => pMeal(d, 'chicken', 10)), // clean, case-enriched over the flare
    vehicleMeal(3, 'chicken', 15), // off-flare vehicle exposures — dropped, but the protein stays a candidate
    vehicleMeal(6, 'chicken', 15),
  ]
  const symptomEvents = [11, 12, 13, 14].map((d) => symptom('vomit', at(d, 11)))
  const findings = detectCorrelations(input({ mealEvents, symptomEvents }))
  assert.equal(
    findings.some((f) => f.protein === 'chicken'),
    true,
    'clean chicken still fires — a vehicle exposure elsewhere does not exclude the protein from candidacy',
  )
})

Deno.test('detectCorrelations — B-156 PR C1: a FINISHED combo drops the vehicle food AND keeps the drug on board for the §8 pass', () => {
  // The realistic eaten combo: the cat ATE the chicken treat carrying the pill on every flare day.
  // Two things hold together — (1) the chicken vehicle never builds its own card (PR C1 core), and
  // (2) the dose IS on board (vehicle eaten → §5.1 default), so the drug is present for the B-117
  // confounder analysis. The honest combo outcome: no "chicken → vomit".
  const baseMeals = staple(1, 20, 'beef', 9)
  const vehicleChicken = [11, 12, 13, 14].map((d) => vehicleMeal(d, 'chicken'))
  const symptomEvents = [11, 12, 13, 14].map((d) => symptom('vomit', at(d, 11)))
  const doseWindows = [11, 12, 13, 14]
    .map((d) =>
      doseToMedicationWindow({ medicationItemId: 'drug-1', occurredAt: at(d, 10), adherence: null, pairedVehicleIntake: 'all' }),
    )
    .filter((w): w is MedicationWindow => w !== null)
  assert.equal(doseWindows.length, 4, 'an eaten-vehicle combo dose IS on board (a point window each)')
  const findings = detectCorrelations(
    input({ mealEvents: [...baseMeals, ...vehicleChicken], symptomEvents, medicationWindows: doseWindows }),
  )
  assert.equal(findings.some((f) => f.protein === 'chicken'), false, 'the vehicle chicken never surfaces as a food card')
})

Deno.test('detectCorrelations — B-174: a refused-vehicle in-doubt combo dose cannot suppress a real finding', () => {
  // The combo safety case meets the confounder pass. The owner tried to pill the cat in a chicken
  // treat on the beef-flare days but the cat REFUSED it → in-doubt doses (adherence null, vehicle
  // refused). doseToMedicationWindow drops every one (drug not delivered), so the engine sees NO
  // med window and the genuine beef→vomit Established finding survives — a phantom "drug on board"
  // must never suppress (or even cap) a real food correlation.
  const mealEvents = [
    ...staple(1, 12, 'chicken', 9),
    ...[1, 2, 3, 4, 5, 6].map((d) => pMeal(d, 'beef', 10)),
  ]
  const symptomEvents = [1, 2, 3, 4, 5, 6].map((d) => symptom('vomit', at(d, 11)))
  const inDoubtWindows = [1, 2, 3, 4, 5, 6]
    .map((d) =>
      doseToMedicationWindow({ medicationItemId: 'drug-1', occurredAt: at(d, 9), adherence: null, pairedVehicleIntake: 'refused' }),
    )
    .filter((w): w is MedicationWindow => w !== null)
  assert.equal(inDoubtWindows.length, 0, 'every in-doubt refused-vehicle dose is dropped (not on board)')
  const findings = detectCorrelations(input({ mealEvents, symptomEvents, medicationWindows: inDoubtWindows }))
  assert.equal(findings.length, 1, 'the real beef finding survives')
  assert.equal(findings[0].protein, 'beef')
  assert.equal(findings[0].tier, 'established', 'with no real drug on board it is not even capped at Early')
})

Deno.test('detectCorrelations — B-156 PR C1: no vehicle flag is byte-identical (the Established fixture still reaches Established)', () => {
  // Inertness lock: isMedicationVehicle absent/false must perturb nothing. The canonical
  // Established beef fixture must reach Established exactly as it does without the field.
  const mealEvents = [
    ...staple(1, 12, 'chicken', 9),
    ...[1, 2, 3, 4, 5, 6].map((d) => pMeal(d, 'beef', 10)),
  ]
  const symptomEvents = [1, 2, 3, 4, 5, 6].map((d) => symptom('vomit', at(d, 11)))
  const findings = detectCorrelations(input({ mealEvents, symptomEvents }))
  assert.equal(findings.length, 1)
  assert.equal(findings[0].protein, 'beef')
  assert.equal(findings[0].tier, 'established', 'no vehicle flag ⇒ unchanged behavior')
})

// ── Detector ①: CUL-1190 — a refusal can only withdraw evidence for the refused food ──
//
// ① used to read no intake rating, so a bowl the owner rated Refused counted FOR its food
// like one she finished: tuna offered only on bad days and refused every time came out
// "established", identical to the same record rated All. "Did food go in" is the timing
// lane's rule (CUL-1122, `feedingIsEatingAnchor`): Refused is not eating; Picked at, Some,
// Most, All and unrated are.
//
// Two adversarial passes then broke every reading that let a refusal count AGAINST a food
// or move a pair (refused = absent; refused = skip the pair). Their fixtures are below as
// regressions, and the property test at the end pins the invariant that survived: with the
// ratings removed, the engine makes every finding it makes with them, at the same tier or
// higher, over the same family.

/** A tuna feeding on each of `days` at 10:00, rated `rating` (null = unrated). */
const tunaOn = (days: number[], rating: IntakeRating | null, foodType: MealEvent['foodType'] = 'meal'): MealEvent[] =>
  days.map((d) => meal({ occurredAt: at(d, 10), primaryProtein: 'tuna', intakeRating: rating, foodType }))

/** A feeding of `protein` on `day` at `hour`, rated `r` (null = unrated). */
const fed = (day: number, protein: string, hour: number, r: IntakeRating | null, over: Partial<MealEvent> = {}) =>
  meal({ occurredAt: at(day, hour), primaryProtein: protein, intakeRating: r, ...over })

const BAD_DAYS = [1, 2, 3, 4, 5, 6, 7, 8]
const badDayVomits = () => BAD_DAYS.map((d) => symptom('vomit', at(d, 11)))

Deno.test('detectCorrelations — CUL-1190: tuna offered only on bad days and REFUSED every time is never the culprit', () => {
  const run = (rating: IntakeRating | null) =>
    detectCorrelations(
      input({ mealEvents: [...staple(1, 16, 'chicken', 9), ...tunaOn(BAD_DAYS, rating)], symptomEvents: badDayVomits() }),
    )
  // The fixture is live: eaten, this tuna is the textbook established correlate (8 of 8
  // case windows, no control), so the refused run below is silent for the RATING alone.
  const eaten = run('all').find((f) => f.protein === 'tuna')
  assert.ok(eaten, 'eaten tuna on every bad day fires')
  assert.equal(eaten!.tier, 'established')
  assert.equal(eaten!.caseExposed, 8)
  assert.equal(eaten!.controlExposed, 0)

  const refused = run('refused')
  assert.equal(refused.some((f) => f.protein === 'tuna'), false, 'a food she never ate is never blamed for her bad days')
  assert.equal(refused.length, 0, 'and nothing else is manufactured in its place (the staple still washes out)')
})

Deno.test('detectCorrelations — CUL-1190: Picked at and unrated ARE exposures (only Refused is withdrawn)', () => {
  // Picked at: a few bites is enough for a food reaction, and it is the ruled answer for
  // timing too (CUL-1122, Dr. Chen lens). Unrated: ratings are exception-only (CUL-1118),
  // so an unrated bowl is presumed eaten; reading it as refused would invent a refusal and
  // silence every unrated record's correlations.
  const tierFor = (rating: IntakeRating | null) =>
    detectCorrelations(
      input({ mealEvents: [...staple(1, 16, 'chicken', 9), ...tunaOn(BAD_DAYS, rating)], symptomEvents: badDayVomits() }),
    ).find((f) => f.protein === 'tuna')?.tier
  for (const rating of ['picked', 'some', 'most', 'all', null] as const) {
    assert.equal(tierFor(rating), 'established', `tuna rated ${rating ?? 'unrated'} is an exposure`)
  }
})

Deno.test('detectCorrelations — CUL-1190: a refused TREAT is withdrawn too (the rule reads the rating, never the food type)', () => {
  const run = (rating: IntakeRating | null) =>
    detectCorrelations(
      input({
        mealEvents: [...staple(1, 16, 'chicken', 9), ...tunaOn(BAD_DAYS, rating, 'treat')],
        symptomEvents: badDayVomits(),
      }),
    )
  assert.equal(run('all').some((f) => f.protein === 'tuna'), true, 'an eaten tuna treat is an exposure')
  assert.equal(run('refused').some((f) => f.protein === 'tuna'), false, 'a refused tuna treat is not')
})

Deno.test('detectCorrelations — CUL-1190: a refused case is withdrawn, never removed — the matched set keeps it', () => {
  // Tuna eaten before 2 of 8 vomits and refused before the other 6. The 6 refusals stop
  // counting FOR tuna, but their pairs stay in the matched set: the card reads 2 of 8, not
  // 2 of 2. (Removing them was the second cut, and it both inflated the risk difference
  // and printed "2/2 exposed cases" beside an 8-episode record.)
  const mealEvents = [...staple(1, 16, 'chicken', 9), ...BAD_DAYS.map((d) => fed(d, 'tuna', 10, d <= 2 ? null : 'refused'))]
  const tuna = detectCorrelations(input({ mealEvents, symptomEvents: badDayVomits() })).find((f) => f.protein === 'tuna')
  assert.ok(tuna)
  assert.equal(tuna!.matchedPairs, 8)
  assert.equal(tuna!.caseExposed, 2)
  assert.equal(tuna!.discordantCaseOnly, 2)
  assert.equal(tuna!.tier, 'early', 'two of eight is a pattern to watch, not an established one')
})

Deno.test('detectCorrelations — CUL-1190: a refused bowl keeps its window eligible and moves no OTHER finding', () => {
  // beef is the real correlate (the canonical Established fixture, days 1–6). Days 20 and 22
  // each carry a vomit whose 12h window holds nothing but a tuna bowl: the chicken staple
  // stops at day 12, so tuna is the only thing that makes those two case windows eligible.
  const mealEvents = (rating: IntakeRating) => [
    ...staple(1, 12, 'chicken', 9),
    ...[1, 2, 3, 4, 5, 6].map((d) => pMeal(d, 'beef', 10)),
    ...tunaOn([20, 22], rating),
    ...staple(24, 30, 'chicken', 9), // symptom-free control days for the two late cases
  ]
  const symptomEvents = [...[1, 2, 3, 4, 5, 6, 20, 22].map((d) => symptom('vomit', at(d, 11)))]
  const beefFor = (rating: IntakeRating) =>
    detectCorrelations(input({ mealEvents: mealEvents(rating), symptomEvents })).find((f) => f.protein === 'beef')

  const refused = beefFor('refused')
  const eaten = beefFor('all')
  assert.ok(refused && eaten, 'beef fires either way')
  assert.equal(eaten!.matchedPairs, 8, 'fixture: both late cases pair when the tuna is eaten')
  assert.equal(refused!.matchedPairs, 8, 'a refused bowl still makes its window logging-eligible')
  assert.equal(refused!.discordantCaseOnly, eaten!.discordantCaseOnly)
  assert.equal(refused!.discordantControlOnly, eaten!.discordantControlOnly)
  assert.equal(refused!.correctedAlpha, eaten!.correctedAlpha, 'the Bonferroni family did not move')
  assert.equal(refused!.tier, eaten!.tier)
})

Deno.test('detectCorrelations — CUL-1190: one refused staple bowl the day after a vomiting cluster manufactures no finding', () => {
  // ADV-1 (first pass): chicken daily; vomits on days 1–8; on day 9 she will not eat. Day 9 is
  // every case's nearest symptom-free day, so the matcher picks it as the control 8 times.
  // Read as ABSENT, that one refusal made "chicken, established, 8/0". ADV-1f: the same with
  // a salmon treat eaten on day 9, which keeps the window eligible whatever a refused bowl
  // counts for. A control-side refusal reads as offered, exactly as before CUL-1190.
  const vomits = [1, 2, 3, 4, 5, 6, 7, 8].map((d) => symptom('vomit', at(d, 11)))
  const days = (r: IntakeRating | null) => [
    ...[1, 2, 3, 4, 5, 6, 7, 8].map((d) => fed(d, 'chicken', 9, null)),
    fed(9, 'chicken', 9, r),
    ...[10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20].map((d) => fed(d, 'chicken', 9, null)),
  ]
  for (const extra of [fed(15, 'beef', 14, null), fed(9, 'salmon', 8, null, { foodType: 'treat' })]) {
    for (const r of ['all', 'refused'] as const) {
      const findings = detectCorrelations(input({ mealEvents: [...days(r), extra], symptomEvents: vomits }))
      assert.equal(
        findings.some((f) => f.proteins.includes('chicken')),
        false,
        `day 9 ${r}, with ${extra.primaryProtein}: a refusal is not evidence chicken was absent`,
      )
    }
  }
})

Deno.test('detectCorrelations — CUL-1190: a pet refusing everything on sick days does not exonerate the real culprit', () => {
  // ADV-5 (first pass, Dr. Chen): beef precedes every vomit on days 1–6; on days 10, 12 and 14
  // she vomits and refuses both bowls; beef is eaten without a vomit on 9, 11 and 13. Read as
  // ABSENT, the sick days became "vomited with no beef" (three c pairs) and beef fell to
  // Early, which the vet report drops. A refusal never counts against a food.
  const mealEvents: MealEvent[] = []
  for (let d = 1; d <= 30; d++) mealEvents.push(fed(d, 'chicken', 9, [10, 12, 14].includes(d) ? 'refused' : null))
  for (const d of [1, 2, 3, 4, 5, 6, 9, 11, 13]) mealEvents.push(fed(d, 'beef', 10, null))
  for (const d of [10, 12, 14]) mealEvents.push(fed(d, 'beef', 10, 'refused'))
  const symptomEvents = [1, 2, 3, 4, 5, 6, 10, 12, 14].map((d) => symptom('vomit', at(d, 11)))
  const beef = detectCorrelations(input({ mealEvents, symptomEvents })).find((f) => f.protein === 'beef')
  assert.ok(beef, 'beef still fires')
  assert.equal(beef!.tier, 'established')
  assert.equal(beef!.discordantCaseOnly, 6)
  assert.equal(beef!.discordantControlOnly, 0, 'the refusal days are not counted against beef')
})

Deno.test('detectCorrelations — CUL-1190: a withdrawn case counts against nothing, the risk-difference gate included (F1)', () => {
  // Third pass: tuna eaten before 6 vomits with none on the control day (b = 6); on 5 more sick
  // days she refused tuna that she had eaten on the control day. The withdrawn cases are in
  // neither b nor c, but the old `caseExposed/n − controlExposed/n` gate still counted their
  // controls, read each as a control-only pair, and dropped tuna: the cut-1 exoneration by
  // another route. The gate is (b − c)/n.
  const mealEvents: MealEvent[] = []
  for (let d = 1; d <= 23; d++) mealEvents.push(fed(d, 'chicken', 7, null))
  const caseDays = [2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22]
  caseDays.forEach((d, i) => {
    if (i < 6) mealEvents.push(fed(d, 'tuna', 8, null))
    else {
      mealEvents.push(fed(d, 'tuna', 8, 'refused'))
      mealEvents.push(fed(d - 1, 'tuna', 8, null))
    }
  })
  const symptomEvents = caseDays.map((d) => symptom('vomit', at(d, 14)))
  const tuna = detectCorrelations(input({ mealEvents, symptomEvents })).find((f) => f.protein === 'tuna')
  assert.ok(tuna, 'the culprit is not dropped')
  assert.equal(tuna!.discordantCaseOnly, 6)
  assert.equal(tuna!.discordantControlOnly, 0)
  assert.equal(tuna!.matchedPairs, 11)
  assert.equal(tuna!.tier, 'established', 'as the ratings-blind engine has it')
})

Deno.test('detectCorrelations — CUL-1190: a bowl eaten in the same window wins over one refused (ADV-3b)', () => {
  // The nausea prodrome: beef eaten at 10:00, beef refused at 17:00, vomit at 20:00. Beef went
  // in, so the case counts for it; the later refusal withdraws nothing.
  const mealEvents = [
    ...staple(1, 16, 'chicken', 9),
    ...[1, 2, 3, 4, 5, 6].flatMap((d) => [fed(d, 'beef', 10, null), fed(d, 'beef', 17, 'refused')]),
  ]
  const symptomEvents = [1, 2, 3, 4, 5, 6].map((d) => symptom('vomit', at(d, 20)))
  const beef = detectCorrelations(input({ mealEvents, symptomEvents })).find((f) => f.protein === 'beef')
  assert.equal(beef?.tier, 'established')
  assert.equal(beef?.caseExposed, 6)
})

Deno.test('detectCorrelations — CUL-1190: control-side refusals cannot cull the pairs that argue against a food (ATK-1)', () => {
  // Second pass: skipping a pair when the food was refused in the CONTROL window removes only
  // pairs that argue against it (a b pair has no food on the control side to refuse), so it
  // biased the test toward positives. Deterministic shape: 6 cases with beef eaten and none
  // on the control; 5 with beef refused and eaten on the control; 4 with no beef and beef
  // refused on the control. The ratings-blind engine is silent; the skip made "beef,
  // established, 6/0".
  // Cases on even days 2..30, each matched to the odd day before it (the nearest, earliest).
  // (`at` builds May dates, so the record stops at day 31.)
  const mealEvents: MealEvent[] = []
  const symptomEvents: SymptomEvent[] = []
  for (let d = 1; d <= 31; d++) mealEvents.push(fed(d, 'chicken', 9, null))
  for (let k = 1; k <= 15; k++) {
    const caseDay = 2 * k
    symptomEvents.push(symptom('vomit', at(caseDay, 11)))
    if (k <= 6) mealEvents.push(fed(caseDay, 'beef', 10, null))
    else if (k <= 11) {
      mealEvents.push(fed(caseDay, 'beef', 10, 'refused'))
      mealEvents.push(fed(caseDay - 1, 'beef', 10, null))
    } else mealEvents.push(fed(caseDay - 1, 'beef', 10, 'refused'))
  }
  const findings = detectCorrelations(input({ mealEvents, symptomEvents }))
  const blind = detectCorrelations(input({ mealEvents: mealEvents.map((m) => ({ ...m, intakeRating: null })), symptomEvents }))
  assert.equal(blind.some((f) => f.protein === 'beef'), false, 'fixture: the ratings-blind engine is silent')
  assert.equal(findings.some((f) => f.protein === 'beef'), false, 'and refusals cannot make it speak')
})

Deno.test('detectCorrelations — CUL-1190: one refused topper cannot split a joint candidate into two certified antigens (ATK-3f)', () => {
  // Second pass: chicken kibble and a duck topper at 10:00 before all 8 vomits, a beef staple,
  // the topper refused on one case day. Nothing separates the two proteins, so they stay one
  // joint candidate ("chicken and duck"), capped at Early. The skip design gave chicken AND
  // duck their own Established cards.
  const mealEvents = [
    ...staple(1, 16, 'beef', 9),
    ...BAD_DAYS.map((d) => fed(d, 'chicken', 10, null)),
    ...BAD_DAYS.map((d) => fed(d, 'duck', 10, d === 3 ? 'refused' : null)),
  ]
  const findings = detectCorrelations(input({ mealEvents, symptomEvents: badDayVomits() }))
  assert.equal(findings.some((f) => f.tier === 'established'), false, 'no single antigen is certified')
  const joint = findings.find((f) => f.jointCandidate)
  assert.deepEqual(joint?.proteins, ['chicken', 'duck'])
  assert.equal(joint?.tier, 'early')
  assert.equal(joint?.caseExposed, 8, 'the chicken went in on day 3, so the joint case still counts')
})

Deno.test('detectCorrelations — CUL-1190: a refused shared bowl still caps attribution (a refusal never lifts the floor)', () => {
  // The Established beef fixture plus a seventh vomit whose window holds only a refused,
  // low-attribution (shared-bowl) beef feeding. That case is withdrawn, but the shared bowl
  // was still offered, so beef stays capped at Early, as it is with the ratings removed.
  const mealEvents = [
    ...staple(1, 12, 'chicken', 9),
    ...[1, 2, 3, 4, 5, 6].map((d) => pMeal(d, 'beef', 10)),
    fed(20, 'beef', 10, 'refused', { attributionConfidence: 'low' }),
    ...staple(21, 30, 'chicken', 9),
  ]
  const symptomEvents = [1, 2, 3, 4, 5, 6, 20].map((d) => symptom('vomit', at(d, 11)))
  const beef = detectCorrelations(input({ mealEvents, symptomEvents })).find((f) => f.protein === 'beef')
  assert.equal(beef?.attributionFloor, 'low')
  assert.equal(beef?.tier, 'early')
})

Deno.test('detectCorrelations — CUL-1190: a rating on one food cannot move the family (ADV-4b)', () => {
  // First pass: [duck, rabbit] on case days 2 and 4, [venison, rabbit] on 6 and 8. Reading the
  // refused venison bowls as ABSENT merged rabbit into duck and promoted an unrelated beef
  // finding. Clusters are built on what was offered, so the family cannot move.
  const beefFor = (v: IntakeRating | null) => {
    const mealEvents = [
      ...staple(1, 22, 'chicken', 9),
      ...[2, 4, 6, 8, 10, 12, 14, 16, 18, 19].map((d) => fed(d, 'beef', 10, null)),
      ...[2, 4].map((d) => fed(d, 'duck', 8, null, { proteins: ['duck', 'rabbit'] })),
      ...[6, 8].map((d) => fed(d, 'venison', 8, v, { proteins: ['venison', 'rabbit'] })),
    ]
    const symptomEvents = [2, 4, 6, 8, 10, 12, 14, 16, 18, 20].map((d) => symptom('vomit', at(d, 11)))
    return detectCorrelations(input({ mealEvents, symptomEvents })).find((f) => f.protein === 'beef')
  }
  const eaten = beefFor(null)
  const refused = beefFor('refused')
  assert.ok(eaten && refused)
  assert.equal(refused!.correctedAlpha, eaten!.correctedAlpha, 'the family holds')
  assert.equal(refused!.tier, eaten!.tier, "a rating about venison never moves beef's tier")
  assert.equal(eaten!.tier, 'early', 'fixture: beef sits just outside Established (p ≈ 0.0107 vs 0.01)')
})

Deno.test('detectCorrelations — CUL-1190 property: a refusal only ever withdraws (every finding is one the ratings-blind engine makes, no weaker there)', () => {
  // The invariant, over generated records rather than chosen ones: strip every rating and
  // the engine must make every finding it made with them, over the same family, at the same
  // tier or higher, with at least as many case-only pairs and no more control-only ones.
  // The generator is the second pass's null model with refusals made deliberately adversarial:
  // a staple, one or two intermittent foods (some multi-protein), runs of vomit days, and
  // refusals concentrated on the day before and after each run.
  let seed = 1190
  const rand = () => {
    seed = (seed * 1103515245 + 12345) % 2147483648
    return seed / 2147483648
  }
  const RATINGS: (IntakeRating | null)[] = ['refused', 'refused', 'refused', 'picked', 'all', null]
  const rank = (t: string) => (t === 'established' ? 2 : 1)
  let compared = 0
  for (let rec = 0; rec < 250; rec++) {
    const days = 28
    const vomitDays = new Set<number>()
    for (let d = 1; d <= days; d++) if (rand() < 0.12) for (let k = 0; k < 1 + Math.floor(rand() * 3); k++) vomitDays.add(d + k)
    const near = (d: number) => vomitDays.has(d) || vomitDays.has(d - 1) || vomitDays.has(d + 1)
    const rate = (d: number) => (near(d) && rand() < 0.7 ? RATINGS[Math.floor(rand() * RATINGS.length)] : null)
    const mealEvents: MealEvent[] = []
    for (let d = 1; d <= days; d++) {
      mealEvents.push(fed(d, 'chicken', 9, rand() < 0.3 ? rate(d) : null))
      if (rand() < 0.5) mealEvents.push(fed(d, 'tuna', 10, rate(d)))
      if (rand() < 0.35) mealEvents.push(fed(d, 'duck', 8, rate(d), { proteins: ['duck', 'rabbit'] }))
      if (rand() < 0.2) mealEvents.push(fed(d, 'venison', 8, rate(d), { proteins: ['venison', 'rabbit'], foodType: 'treat' }))
    }
    const symptomEvents = [...vomitDays].filter((d) => d <= days).map((d) => symptom('vomit', at(d, 11)))
    const rated = detectCorrelations(input({ mealEvents, symptomEvents }))
    const blind = detectCorrelations(input({ mealEvents: mealEvents.map((m) => ({ ...m, intakeRating: null })), symptomEvents }))
    for (const f of rated) {
      compared++
      const g = blind.find((x) => x.protein === f.protein && x.symptomType === f.symptomType)
      assert.ok(g, `record ${rec}: ${f.protein} fires with ratings but not without`)
      assert.ok(rank(f.tier) <= rank(g!.tier), `record ${rec}: ${f.protein} is ${f.tier} with ratings, ${g!.tier} without`)
      assert.equal(f.correctedAlpha, g!.correctedAlpha, `record ${rec}: the family moved`)
      assert.equal(f.matchedPairs, g!.matchedPairs, `record ${rec}: the matched set moved`)
      assert.ok(f.discordantCaseOnly <= g!.discordantCaseOnly, `record ${rec}: b rose`)
      assert.equal(f.discordantControlOnly, g!.discordantControlOnly, `record ${rec}: c moved`)
    }
  }
  assert.ok(compared > 30, `non-vacuity: the generator must produce findings to compare (got ${compared})`)
})

// ── Detector ①: B-052 protein-key canonicalization (read-time) ───────────────

Deno.test('detectCorrelations — B-052: by-product/casing variants pool into one protein', () => {
  // The same sporadic protein logged under three fragmented labels across the
  // symptom days. Pre-B-052 each keyed as a DISTINCT protein (appearing once →
  // below the ≥2 discordant-case floor → NO finding). Canonicalized, they pool
  // into one 'beef' key that clears the Early floor — the exact fracture B-052
  // exists to fix (chicken staple still washes out as before).
  const mealEvents = [
    ...staple(1, 10, 'chicken', 9),
    pMeal(2, 'Beef', 10),
    pMeal(4, 'Beef By-Product Meal', 10),
    pMeal(6, 'beef by-product', 10),
  ]
  const symptomEvents = [symptom('vomit', at(2, 11)), symptom('vomit', at(4, 11)), symptom('vomit', at(6, 11))]
  const findings = detectCorrelations(input({ mealEvents, symptomEvents }))
  assert.equal(findings.length, 1, 'the fragmented beef labels must pool into one finding')
  const f = findings[0]
  assert.equal(f.protein, 'beef')
  assert.equal(f.matchedPairs, 3)
  assert.equal(f.caseExposed, 3, 'all three case windows count toward one canonical key')
  assert.equal(f.discordantCaseOnly, 3)
})

Deno.test('detectCorrelations — B-052: the "null" string is not a protein (no false contrast)', () => {
  // A pet fed only chicken, but some rows carry the literal "null" string. Pre-B-052
  // that string counted as a second protein — manufacturing the contrast the
  // proteins.length >= 2 guard needs AND surfacing a junk "meals containing null"
  // finding. Canonicalized to null it is excluded, so the genuinely single-protein
  // diet correctly yields nothing.
  const mealEvents = [
    ...staple(1, 10, 'chicken', 9),
    pMeal(2, 'null', 10),
    pMeal(4, 'null', 10),
    pMeal(6, 'null', 10),
  ]
  const symptomEvents = [symptom('vomit', at(2, 11)), symptom('vomit', at(4, 11)), symptom('vomit', at(6, 11))]
  assert.deepEqual(detectCorrelations(input({ mealEvents, symptomEvents })), [])
})

// ── Detector ①: below-floor and negative cases → empty (building) ────────────

Deno.test('detectCorrelations — below the episode floor → empty', () => {
  const mealEvents = [
    ...staple(1, 6, 'chicken', 9),
    pMeal(2, 'beef', 10),
    pMeal(4, 'beef', 10),
  ]
  // Only 2 vomit episodes — under the ≥3 floor.
  const symptomEvents = [symptom('vomit', at(2, 11)), symptom('vomit', at(4, 11))]
  assert.deepEqual(detectCorrelations(input({ mealEvents, symptomEvents })), [])
})

Deno.test('detectCorrelations — single protein (no contrast) → empty', () => {
  const mealEvents = staple(1, 6, 'chicken', 9)
  const symptomEvents = [symptom('vomit', at(2, 11)), symptom('vomit', at(4, 11)), symptom('vomit', at(6, 11))]
  assert.deepEqual(detectCorrelations(input({ mealEvents, symptomEvents })), [])
})

Deno.test('detectCorrelations — two constant staples (no variable) → empty', () => {
  // Both proteins are present before sick AND well days → both concordant → no signal.
  const mealEvents = [...staple(1, 8, 'chicken', 9), ...staple(1, 8, 'beef', 10)]
  const symptomEvents = [symptom('vomit', at(2, 11)), symptom('vomit', at(4, 11)), symptom('vomit', at(6, 11))]
  assert.deepEqual(detectCorrelations(input({ mealEvents, symptomEvents })), [])
})

Deno.test('detectCorrelations — no logged control days → empty (never fabricate "absent")', () => {
  // Beef + chicken only ever logged on the symptom days; nothing logged on any other day.
  // The logging-eligibility guard means there is no valid control window, so we refuse to
  // score the un-logged days as "beef absent" and invent an association (Biostatistician).
  const mealEvents = [
    pMeal(2, 'chicken', 9), pMeal(2, 'beef', 10),
    pMeal(4, 'chicken', 9), pMeal(4, 'beef', 10),
    pMeal(6, 'chicken', 9), pMeal(6, 'beef', 10),
  ]
  const symptomEvents = [symptom('vomit', at(2, 11)), symptom('vomit', at(4, 11)), symptom('vomit', at(6, 11))]
  assert.deepEqual(detectCorrelations(input({ mealEvents, symptomEvents })), [])
})

// ── Detector ①: symptom-class-specific window (Dr. Chen) ─────────────────────

Deno.test('detectCorrelations — dermatological symptoms use the longer (72h) window', () => {
  // Chicken ~52h before each itch — far outside a 12h GI window, inside the 72h derm one.
  // Controls sit ≥4 days away (non-overlapping window) and eat only the daily salmon.
  const mealEvents = [
    ...staple(1, 18, 'salmon', 20), // daily staple → washes; keeps control days logging-eligible
    pMeal(1, 'chicken', 8),
    pMeal(8, 'chicken', 8),
    pMeal(15, 'chicken', 8),
  ]
  const symptomEvents = [
    symptom('itch', at(3, 12)), // ~52h after chicken day 1
    symptom('itch', at(10, 12)), // ~52h after chicken day 8
    symptom('itch', at(17, 12)), // ~52h after chicken day 15
  ]
  const findings = detectCorrelations(input({ mealEvents, symptomEvents }))
  const chicken = findings.find((f) => f.protein === 'chicken')
  assert.ok(chicken, 'chicken→itch should surface on the 72h window')
  assert.equal(chicken!.correlationWindowHours, 72)
  assert.equal(chicken!.symptomType, 'itch')
})

// ── Detector ②: intake-decline triggers ─────────────────────────────────────

Deno.test('detectIntakeDecline — consecutive low days below baseline fire the flag (dog, 2-day path)', () => {
  const mealEvents = [
    ratedMeal(18, 'all'),
    ratedMeal(20, 'all'),
    ratedMeal(22, 'most'),
    ratedMeal(24, 'all'),
    ratedMeal(26, 'all'),
    ratedMeal(29, 'picked'), // recent day 1
    ratedMeal(30, 'refused'), // recent day 0
  ]
  // Dog: the 2-consecutive-day path. (Cats fire on a single day — see the feline test below.)
  const findings = detectIntakeDecline(input({ pet: dog, mealEvents }))
  assert.equal(findings.length, 1)
  const f = findings[0]
  assert.equal(f.trigger, 'consecutive_low')
  assert.equal(f.priorityClass, 'safety')
  assert.equal(f.species, 'dog')
  assert.equal(f.daysBelowBaseline, 2)
  assert.ok(f.baselineScore > f.recentScore)
  assert.equal(f.refusedFoodLabel, null)
  // B-213 — the finding carries the most-recent FULLY-eaten meal (day 26 `all`, not the
  // day-24 `all` nor the day-22 `most`), the anchor the report turns into "how long off food".
  assert.equal(f.lastFullMealIso, at(26, 8))
})

Deno.test('detectIntakeDecline — B-213: lastFullMealIso is null when no meal was fully eaten (never under-states the gap)', () => {
  // A cat that only ever eats `most` (score 3), then refuses. The flag fires (a real decline
  // vs its own baseline), and because NO meal in the window was fully eaten, the "last full
  // meal" anchor is null — an escalating fact, never softened into a recent false anchor.
  const mealEvents = [
    ratedMeal(18, 'most'),
    ratedMeal(20, 'most'),
    ratedMeal(22, 'most'),
    ratedMeal(24, 'most'),
    ratedMeal(26, 'most'),
    ratedMeal(30, 'refused'),
  ]
  const findings = detectIntakeDecline(input({ pet: cat, mealEvents }))
  assert.equal(findings.length, 1)
  // CUL-2394: days past her last "most", the not-eating floor is the card.
  assert.equal(findings[0].trigger, 'sustained_refusal')
  assert.equal(findings[0].lastFullMealIso, null)
})

Deno.test('detectIntakeDecline — B-213: a refusal finding also carries the last full meal (any food)', () => {
  const mealEvents = [
    ratedMeal(18, 'all', { foodItemId: 'F1', foodLabel: 'the turkey pâté' }),
    ratedMeal(20, 'all', { foodItemId: 'F1', foodLabel: 'the turkey pâté' }),
    ratedMeal(22, 'most', { foodItemId: 'F1', foodLabel: 'the turkey pâté' }),
    ratedMeal(30, 'refused', { foodItemId: 'F1', foodLabel: 'the turkey pâté' }),
    ratedMeal(29, 'all', { foodItemId: 'F2', foodLabel: 'the chicken can' }),
    ratedMeal(30, 'all', { foodItemId: 'F2', foodLabel: 'the chicken can' }),
  ]
  const findings = detectIntakeDecline(input({ pet: dog, mealEvents }))
  const refusal = findings.find((f) => f.trigger === 'refused_normal_food')
  assert.ok(refusal, 'the refusal fires')
  // The last full meal is the day-30 F2 `all` (a different food eaten fully today) — the
  // anchor is food-agnostic and honest: the pet DID eat a full meal today even though it
  // refused F1. The flag still leads; the anchor is context a vet weighs, not reassurance.
  assert.equal(refusal!.lastFullMealIso, at(30, 8))
})

// ── Detector ②: feline sensitivity (P0 — Dr. Chen) ───────────────────────────

Deno.test('detectIntakeDecline — a CAT fires on a SINGLE below-baseline day (48hr window)', () => {
  const mealEvents = [
    ratedMeal(18, 'all'),
    ratedMeal(20, 'all'),
    ratedMeal(22, 'all'),
    ratedMeal(24, 'all'),
    ratedMeal(26, 'all'),
    // Eaten well 22 hours ago: at 24 the not-eating floor (CUL-2394) replaces this card.
    ratedMeal(29, 'all', { occurredAt: at(29, 14) }),
    ratedMeal(30, 'refused'), // ONE recent low day
  ]
  const findings = detectIntakeDecline(input({ pet: cat, mealEvents }))
  assert.equal(findings.length, 1, 'a cat should not have to wait for a second low day')
  assert.equal(findings[0].trigger, 'consecutive_low')
  assert.equal(findings[0].daysBelowBaseline, 1)
})

Deno.test('detectIntakeDecline — a DOG does NOT fire on a single low day (needs two)', () => {
  const mealEvents = [
    ratedMeal(18, 'all'),
    ratedMeal(20, 'all'),
    ratedMeal(22, 'all'),
    ratedMeal(24, 'all'),
    ratedMeal(26, 'all'),
    ratedMeal(30, 'refused'), // only one recent low day
  ]
  assert.deepEqual(detectIntakeDecline(input({ pet: dog, mealEvents })), [])
})

Deno.test('detectIntakeDecline — cat single-day path ignores a mild one-notch dip (all→most)', () => {
  const mealEvents = [
    ratedMeal(18, 'all'),
    ratedMeal(20, 'all'),
    ratedMeal(22, 'all'),
    ratedMeal(24, 'all'),
    ratedMeal(26, 'all'),
    ratedMeal(30, 'most'), // below baseline but not genuinely low — must not cry wolf
  ]
  assert.deepEqual(detectIntakeDecline(input({ pet: cat, mealEvents })), [])
})

Deno.test('detectIntakeDecline — refusal of a normally-eaten food fires even when daily means look ok', () => {
  const mealEvents = [
    // F1: eaten well historically, then refused on the most recent day.
    ratedMeal(18, 'all', { foodItemId: 'F1', foodLabel: 'the turkey pâté' }),
    ratedMeal(20, 'all', { foodItemId: 'F1', foodLabel: 'the turkey pâté' }),
    ratedMeal(22, 'most', { foodItemId: 'F1', foodLabel: 'the turkey pâté' }),
    ratedMeal(30, 'refused', { foodItemId: 'F1', foodLabel: 'the turkey pâté' }),
    // F2: keeps recent daily means up so the consecutive-low trigger stays quiet.
    ratedMeal(29, 'all', { foodItemId: 'F2', foodLabel: 'the chicken can' }),
    ratedMeal(30, 'all', { foodItemId: 'F2', foodLabel: 'the chicken can' }),
  ]
  // Dog isolates the refusal trigger: the 2-day baseline window has too few prior
  // meals to evaluate the consecutive-low path, so only refused_normal_food can fire.
  const findings = detectIntakeDecline(input({ pet: dog, mealEvents }))
  assert.equal(findings.length, 1)
  const f = findings[0]
  assert.equal(f.trigger, 'refused_normal_food')
  assert.equal(f.priorityClass, 'safety')
  assert.equal(f.refusedFoodLabel, 'the turkey pâté')
  assert.equal(f.recentScore, 0)
  assert.ok(f.baselineScore >= 3)
})

Deno.test('detectIntakeDecline — same-day re-logged refusals still fire (B-090: no inverse-pseudoreplication suppression)', () => {
  // A dog refuses its normally-eaten food THREE times in one calendar day (breakfast,
  // midday, late morning — all before NOW). Under the old `prior = sorted.slice(0,-1)`,
  // two of those same-day refusals leaked into `prior`, dragged priorMean below
  // normallyEatenScoreFloor (3), and SILENCED the watch — refusing harder yielded LESS
  // concern (the inverse-pseudoreplication false-negative the adversarial review caught
  // client-side, B-090). Excluding the whole latest calendar day from `prior` fixes it.
  const mealEvents = [
    // F1 eaten well across three distinct prior days (the established baseline)…
    ratedMeal(26, 'all', { foodItemId: 'F1', foodLabel: 'the turkey pâté' }),
    ratedMeal(27, 'all', { foodItemId: 'F1', foodLabel: 'the turkey pâté' }),
    ratedMeal(28, 'all', { foodItemId: 'F1', foodLabel: 'the turkey pâté' }),
    // …then refused three times on the latest day.
    meal({ occurredAt: at(30, 6), intakeRating: 'refused', foodType: 'meal', foodItemId: 'F1', foodLabel: 'the turkey pâté' }),
    meal({ occurredAt: at(30, 9), intakeRating: 'refused', foodType: 'meal', foodItemId: 'F1', foodLabel: 'the turkey pâté' }),
    meal({ occurredAt: at(30, 11), intakeRating: 'refused', foodType: 'meal', foodItemId: 'F1', foodLabel: 'the turkey pâté' }),
  ]
  // Dog isolates the refusal trigger: only 3 prior-day meals (< baseline floor of 4),
  // so the consecutive-low path can't fire and confound the assertion.
  const findings = detectIntakeDecline(input({ pet: dog, mealEvents }))
  const refusal = findings.find((f) => f.trigger === 'refused_normal_food')
  assert.ok(refusal, 'a dog refusing its normally-eaten food 3× in one day must still fire')
  assert.equal(refusal.priorityClass, 'safety')
  assert.equal(refusal.refusedFoodLabel, 'the turkey pâté')
  assert.equal(refusal.recentScore, 0)
  // Baseline must be the three prior 'all' days (score 4), NOT polluted by the same-day
  // refusals (which would pull it to 2.4 and suppress the flag).
  assert.ok(refusal.baselineScore >= 3, `baseline must exclude same-day refusals, got ${refusal.baselineScore}`)
})

// ── Detector ②: the never-reassure / silent invariants (§9) ──────────────────

Deno.test('detectIntakeDecline — healthy intake produces NO finding (never reassures)', () => {
  const mealEvents = [
    ratedMeal(20, 'all'),
    ratedMeal(22, 'all'),
    ratedMeal(24, 'most'),
    ratedMeal(26, 'all'),
    ratedMeal(29, 'all'),
    ratedMeal(30, 'most'),
  ]
  // No finding at all — the engine has no "intake is fine" output by design.
  assert.deepEqual(detectIntakeDecline(input({ pet: cat, mealEvents })), [])
})

Deno.test('detectIntakeDecline — thin coverage stays SILENT, not a false flag', () => {
  // A steep drop, but only 3 rated meals — below the coverage floor. Silence is
  // not an all-clear; the composition layer renders the building state.
  const mealEvents = [ratedMeal(28, 'all'), ratedMeal(29, 'all'), ratedMeal(30, 'refused')]
  assert.deepEqual(detectIntakeDecline(input({ pet: dog, mealEvents })), [])
  // A cat too, while her last good meal is inside 24 hours (day 29 at 14:00, now day 30 at noon).
  const recent = [ratedMeal(28, 'all'), ratedMeal(29, 'all', { occurredAt: at(29, 14) }), ratedMeal(30, 'refused')]
  assert.deepEqual(detectIntakeDecline(input({ pet: cat, mealEvents: recent })), [])
  // Past it, one refusal is a call today whatever the coverage (CUL-2394, the once-a-day cat).
  assert.deepEqual(detectIntakeDecline(input({ pet: cat, mealEvents })).map((f) => f.trigger), ['sustained_refusal'])
})

Deno.test('detectIntakeDecline — a logging gap is not read as a decline', () => {
  // Pet ate well historically, then nothing logged in the recent window. Absence
  // of data must never be treated as anorexia.
  const mealEvents = [
    ratedMeal(18, 'all'),
    ratedMeal(20, 'all'),
    ratedMeal(22, 'most'),
    ratedMeal(24, 'all'),
  ]
  assert.deepEqual(detectIntakeDecline(input({ pet: cat, mealEvents })), [])
})

Deno.test('detectIntakeDecline — treats are excluded from the intake baseline', () => {
  const mealEvents = [
    ratedMeal(18, 'all'),
    ratedMeal(20, 'all'),
    ratedMeal(22, 'most'),
    ratedMeal(24, 'all'),
    // A refused TREAT on the recent day must not trip the flag — treats don't count.
    ratedMeal(30, 'refused', { foodType: 'treat', foodItemId: 'T1', foodLabel: 'a dental chew' }),
  ]
  assert.deepEqual(detectIntakeDecline(input({ pet: cat, mealEvents })), [])
})

// ── Detector ③: symptom-count reflection (B-051) ─────────────────────────────
// Windows are week-over-week relative to NOW = 2026-05-30T12:00 →
//   current = [May 23 12:00, May 30 12:00)   prior = [May 16 12:00, May 23 12:00)

Deno.test('detectReflections — flat trend surfaces one reflection ("same as last week")', () => {
  const symptomEvents = [
    symptom('vomit', at(24, 8)), symptom('vomit', at(26, 8)), symptom('vomit', at(28, 8)), // current: 3
    symptom('vomit', at(17, 8)), symptom('vomit', at(19, 8)), symptom('vomit', at(21, 8)), // prior: 3
  ]
  const findings = detectReflections(input({ symptomEvents }))
  assert.equal(findings.length, 1)
  const f = findings[0]
  assert.equal(f.type, 'reflection')
  assert.equal(f.priorityClass, 'insight')
  assert.equal(f.symptomType, 'vomit')
  assert.equal(f.currentCount, 3)
  assert.equal(f.priorCount, 3)
  assert.equal(f.direction, 'flat')
  assert.equal(f.windowDays, 7)
})

Deno.test('detectReflections — a falling count reads as improving (Dr. Chen §7.1: counts falling may reflect)', () => {
  const symptomEvents = [
    symptom('vomit', at(24, 8)), symptom('vomit', at(26, 8)), symptom('vomit', at(28, 8)), // current: 3
    symptom('vomit', at(17, 8)), symptom('vomit', at(18, 8)), symptom('vomit', at(19, 8)),
    symptom('vomit', at(20, 8)), symptom('vomit', at(21, 8)), // prior: 5
  ]
  const findings = detectReflections(input({ symptomEvents }))
  assert.equal(findings.length, 1)
  assert.equal(findings[0].direction, 'improving')
  assert.equal(findings[0].currentCount, 3)
  assert.equal(findings[0].priorCount, 5)
})

Deno.test('detectReflections — a RISING trend is suppressed (never normalized; yields to safety lane)', () => {
  // current 4 > prior 2. Coverage is satisfied in BOTH windows (meals pad prior),
  // so the ONLY reason for silence is the direction guard — a worsening trend must
  // never be framed as a neutral reflection (Dr. Chen §7.1 amendment #5).
  const symptomEvents = [
    symptom('vomit', at(24, 8)), symptom('vomit', at(25, 8)), symptom('vomit', at(26, 8)), symptom('vomit', at(28, 8)),
    symptom('vomit', at(17, 8)), symptom('vomit', at(19, 8)),
  ]
  const mealEvents = [meal({ occurredAt: at(18, 8) }), meal({ occurredAt: at(20, 8) }), meal({ occurredAt: at(21, 8) })]
  assert.deepEqual(detectReflections(input({ symptomEvents, mealEvents })), [])
})

Deno.test('detectReflections — a zero-symptom week is NEVER a reflection (absence ≠ wellness, §9)', () => {
  // Current week well-logged (meals) but no vomiting; prior week had 5. This is the
  // exact reassurance-by-absence the layer must not produce ("no vomiting this week").
  const symptomEvents = [
    symptom('vomit', at(17, 8)), symptom('vomit', at(18, 8)), symptom('vomit', at(19, 8)),
    symptom('vomit', at(20, 8)), symptom('vomit', at(21, 8)),
  ]
  const mealEvents = [meal({ occurredAt: at(24, 8) }), meal({ occurredAt: at(26, 8) }), meal({ occurredAt: at(28, 8) })]
  assert.deepEqual(detectReflections(input({ symptomEvents, mealEvents })), [])
})

Deno.test('detectReflections — below the episode floor (max < 3) stays silent (noise, not a trend)', () => {
  const symptomEvents = [
    symptom('vomit', at(24, 8)), symptom('vomit', at(26, 8)), // current: 2
    symptom('vomit', at(17, 8)), symptom('vomit', at(19, 8)), // prior: 2
  ]
  // Pad coverage so the suppression is attributable to the episode floor, not coverage.
  const mealEvents = [meal({ occurredAt: at(28, 8) }), meal({ occurredAt: at(21, 8) })]
  assert.deepEqual(detectReflections(input({ symptomEvents, mealEvents })), [])
})

Deno.test('detectReflections — a prior-window acute single day is not read as "same as last week" (meal-padding closed)', () => {
  // The load-bearing adversarial case (B-051 review): current 4 vomits across 4 days;
  // prior 4 vomits ALL on a single acute day (4 bouts >3h apart → 4 episodes, 1
  // calendar day). Episode counts are flat (4 vs 4), but last week was only a single
  // acute day — clinically NOT "the same". The fix tracks symptom-DAYS: current spread
  // across 4 days vs prior 1 day is an INCREASE in symptom-days → worsening → silent.
  // Crucially this holds even when the prior window is meal-PADDED to clear the coarse
  // logging-eligibility floor — the original meal-omitting test passed only by accident.
  const symptomEvents = [
    symptom('vomit', at(24, 8)), symptom('vomit', at(25, 8)), symptom('vomit', at(26, 8)), symptom('vomit', at(28, 8)),
    symptom('vomit', at(17, 8)), symptom('vomit', at(17, 12)), symptom('vomit', at(17, 16)), symptom('vomit', at(17, 20)),
  ]
  // 2 meal-only prior days → prior logging-days = 3, clears minLoggingDaysPerWindow.
  const mealEvents = [meal({ occurredAt: at(18, 8) }), meal({ occurredAt: at(19, 8) })]
  assert.deepEqual(detectReflections(input({ symptomEvents, mealEvents })), [])
})

Deno.test('detectReflections — a falling symptom-DAY spread alone is enough; rising spread suppresses', () => {
  // Same episode count both weeks (3 vs 3) but this week is spread over MORE days than
  // last (3 days vs 1) → an increase in symptom-days → worsening → silent. A reflection
  // only renders when BOTH episodes and spread are flat-or-falling.
  const symptomEvents = [
    symptom('vomit', at(24, 8)), symptom('vomit', at(26, 8)), symptom('vomit', at(28, 8)), // current: 3 episodes / 3 days
    symptom('vomit', at(17, 8)), symptom('vomit', at(17, 12)), symptom('vomit', at(17, 16)), // prior: 3 episodes / 1 day
  ]
  const mealEvents = [meal({ occurredAt: at(18, 8) }), meal({ occurredAt: at(19, 8) })]
  assert.deepEqual(detectReflections(input({ symptomEvents, mealEvents })), [])
})

Deno.test('detectReflections — CROSS-SYMPTOM: a reflection is silent while ANY symptom is worsening', () => {
  // The highest-severity adversarial break (B-051 review): per-symptom the itch is
  // improving (3 vs 5) and would render a calm "itch is down" card — but the vomit is
  // RISING (4 vs 1). A soothing reflection must never surface while the pet is worsening
  // on another axis (Dr. Chen §7.1 amendment #5). The global worsening gate stays silent.
  const symptomEvents = [
    // vomit rising 1 → 4
    symptom('vomit', at(24, 8)), symptom('vomit', at(25, 8)), symptom('vomit', at(26, 8)), symptom('vomit', at(28, 8)),
    symptom('vomit', at(17, 8)),
    // itch improving 5 → 3
    symptom('itch', at(24, 9)), symptom('itch', at(26, 9)), symptom('itch', at(28, 9)),
    symptom('itch', at(16, 13)), symptom('itch', at(17, 9)), symptom('itch', at(18, 9)),
    symptom('itch', at(19, 9)), symptom('itch', at(20, 9)),
  ]
  assert.deepEqual(detectReflections(input({ symptomEvents })), [])
})

Deno.test('detectReflections — a lone single worsening log does NOT blank a strong improvement', () => {
  // The worsening gate is sensitive but not hair-trigger: one stray new symptom (count 1,
  // below worseningMinEpisodes) must not suppress a genuine, material improvement on
  // another symptom — otherwise noise re-introduces the silence B-051 exists to fix.
  const symptomEvents = [
    // itch improving 6 → 3 (material)
    symptom('itch', at(24, 9)), symptom('itch', at(26, 9)), symptom('itch', at(28, 9)),
    symptom('itch', at(16, 13)), symptom('itch', at(17, 9)), symptom('itch', at(18, 9)),
    symptom('itch', at(19, 9)), symptom('itch', at(20, 9)), symptom('itch', at(21, 9)),
    // a single new vomit this week (count 1 — below the worsening floor of 2)
    symptom('vomit', at(25, 8)),
  ]
  const findings = detectReflections(input({ symptomEvents }))
  assert.equal(findings.length, 1, 'the strong itch improvement still surfaces')
  assert.equal(findings[0].symptomType, 'itch')
  assert.equal(findings[0].direction, 'improving')
})

Deno.test('detectReflections — surfaces ONE reflection (the symptom most present right now)', () => {
  // Both current counts sit BELOW burdenMuteMinEpisodes (4), so the only thing under test is
  // the one-card selection. (Was vomit 4/5 before PR-14c; a week of 4 is now a muted week.)
  const symptomEvents = [
    // vomit current 3 / prior 5 (improving) — the more present symptom
    symptom('vomit', at(24, 8)), symptom('vomit', at(26, 8)), symptom('vomit', at(28, 8)),
    symptom('vomit', at(17, 8)), symptom('vomit', at(18, 8)), symptom('vomit', at(19, 8)),
    symptom('vomit', at(20, 8)), symptom('vomit', at(21, 8)),
    // diarrhea current 2 / prior 3 (improving) — also qualifies but is less present
    symptom('diarrhea', at(24, 9)), symptom('diarrhea', at(26, 9)),
    symptom('diarrhea', at(17, 9)), symptom('diarrhea', at(19, 9)), symptom('diarrhea', at(21, 9)),
  ]
  const findings = detectReflections(input({ symptomEvents }))
  assert.equal(findings.length, 1, 'one reflection only — never a wall of count cards')
  assert.equal(findings[0].symptomType, 'vomit', 'the symptom with the highest current count wins')
  assert.equal(findings[0].currentCount, 3)
})

// ── PR-14c (CUL-1311 GAP-5): the absolute-burden gate ────────────────────────
// The worsening and chronicity gates are both RELATIVE. A not-yet-chronic pet at 6 then 5
// cleared both and got a calm "down from 6". These pin the third gate at its boundary, off
// the shipped constant (C-34: never a restated literal).

/**
 * `n` vomits on distinct days from `firstDay`, 08:00 each (one episode a day). The current window
 * opens at May 23 12:00, so a current week starts on the 24th and a prior week on the 17th.
 */
const vomitDays = (firstDay: number, n: number) =>
  Array.from({ length: n }, (_, i) => symptom('vomit', at(firstDay + i, 8)))

Deno.test('detectReflections — PR-14c: 6 then 5 a week, not chronic, gets NO "down" card (the GAP-5 defect)', () => {
  const symptomEvents = [...vomitDays(17, 6), ...vomitDays(24, 5)] // prior 6 (17–22) · current 5 (24–28)
  const inp = input({ symptomEvents })
  // Non-vacuity: the two relative gates really are open on this record, so the silence is ours.
  // Not worsening (5 < 6 episodes, 5 < 6 days) and not chronic (a 12-day span, under ⑦'s floor).
  assert.deepEqual(detectWorsening(inp), [], 'worsening does not fire — the relative gate is open')
  assert.deepEqual(detectChronicity(inp), [], 'chronicity does not fire — the course is too short')
  assert.deepEqual(detectReflections(inp), [])
  // And the mute is the burden gate: raise the floor past 5 and the calm card comes back.
  const lifted = detectReflections(inp, {
    ...DEFAULT_CONFIG,
    reflection: { ...DEFAULT_CONFIG.reflection, burdenMuteMinEpisodes: 6 },
  })
  assert.equal(lifted.length, 1)
  assert.equal(lifted[0].direction, 'improving')
})

Deno.test('detectReflections — PR-14c: the boundary is exact (floor − 1 renders, floor mutes)', () => {
  const floor = DEFAULT_CONFIG.reflection.burdenMuteMinEpisodes
  const below = detectReflections(input({ symptomEvents: [...vomitDays(17, floor + 1), ...vomitDays(24, floor - 1)] }))
  assert.equal(below.length, 1, `a week of ${floor - 1} still reflects`)
  assert.equal(below[0].currentCount, floor - 1)
  const at_ = detectReflections(input({ symptomEvents: [...vomitDays(17, floor + 1), ...vomitDays(24, floor)] }))
  assert.deepEqual(at_, [], `a week of ${floor} is muted`)
  // Flat at the floor is muted too: "about the same" over a severe week is the same reassurance.
  const flat = detectReflections(input({ symptomEvents: [...vomitDays(17, floor), ...vomitDays(24, floor)] }))
  assert.deepEqual(flat, [])
})

Deno.test('detectReflections — PR-14c: the gate is pet-wide (a heavy vomit week mutes a calm itch card)', () => {
  // vomit flat at 4 a week (neither rising nor chronic); itch 5 → 3, which would render.
  const floor = DEFAULT_CONFIG.reflection.burdenMuteMinEpisodes
  const itch = [
    symptom('itch', at(24, 9)), symptom('itch', at(26, 9)), symptom('itch', at(28, 9)),
    symptom('itch', at(17, 9)), symptom('itch', at(18, 9)), symptom('itch', at(19, 9)),
    symptom('itch', at(20, 9)), symptom('itch', at(21, 9)),
  ]
  assert.equal(detectReflections(input({ symptomEvents: itch })).length, 1, 'itch alone renders')
  const symptomEvents = [...itch, ...vomitDays(17, floor), ...vomitDays(24, floor)]
  assert.deepEqual(detectReflections(input({ symptomEvents })), [])
})

Deno.test('detectReflections — PR-14c: a re-log of one vomit inside a minute counts once', () => {
  // Four taps on one vomit (20s apart) are one vomit under the report's §5.11 rule, so a
  // re-logging owner does not mute a genuinely calm week. Current = 3 vomits, prior = 5.
  const relog = (sec: number) => symptom('vomit', `2026-05-24T08:00:${String(sec).padStart(2, '0')}.000Z`)
  const symptomEvents = [
    relog(0), relog(20), relog(40), relog(59),
    symptom('vomit', at(26, 8)), symptom('vomit', at(28, 8)),
    ...vomitDays(17, 5),
  ]
  const findings = detectReflections(input({ symptomEvents }))
  assert.equal(findings.length, 1)
  assert.equal(findings[0].currentCount, 3)
})

Deno.test('detectReflections — PR-14c: separate same-day episodes count (4 episodes on 2 days mutes)', () => {
  // Kills the `currentDays` mutant: episodes ≠ days here, and 4 episodes is the floor.
  const symptomEvents = [
    symptom('vomit', at(24, 8)), symptom('vomit', at(24, 14)), symptom('vomit', at(26, 8)), symptom('vomit', at(26, 14)),
    ...vomitDays(17, 6),
  ]
  assert.deepEqual(detectReflections(input({ symptomEvents })), [])
})

Deno.test('detectReflections — PR-14c: a CHAINED heavy week mutes (30 vomits that collapse to 3 episodes)', () => {
  // Adversarial record A: ten vomits 2.5h apart on the 24th, 26th and 28th. The 3h chain makes each
  // day ONE episode (3 vs 5 → "down from 5"), but a vet counts thirty vomits.
  const day = (d: number) =>
    Array.from({ length: 10 }, (_, i) => symptom('vomit', new Date(Date.parse(at(d, 0)) + i * 150 * 60_000).toISOString()))
  const symptomEvents = [...day(24), ...day(26), ...day(28), ...vomitDays(17, 5)]
  const inp = input({ symptomEvents })
  assert.equal(
    detectReflections(inp, { ...DEFAULT_CONFIG, reflection: { ...DEFAULT_CONFIG.reflection, burdenMuteMinEpisodes: 1e9 } })[0]
      ?.currentCount,
    3,
    'non-vacuity: without the gate this record renders a 3-episode "down from 5"',
  )
  assert.deepEqual(detectReflections(inp), [])
})

Deno.test('detectReflections — PR-14c: a chain straddling the window start still counts its in-window vomits', () => {
  // Adversarial record D: a chain opens 1h before the current window (May 23 11:00) and drips every
  // 2.5h well into it. The episode lands in the PRIOR week; its in-window vomits are this week's.
  const chain = Array.from({ length: 12 }, (_, i) => symptom('vomit', new Date(Date.parse(at(23, 11)) + i * 150 * 60_000).toISOString()))
  const symptomEvents = [...chain, symptom('vomit', at(27, 8)), symptom('vomit', at(28, 8)), ...vomitDays(17, 3)]
  assert.deepEqual(detectReflections(input({ symptomEvents })), [])
})

Deno.test('DEFAULT_CONFIG — PR-14c burden floor is pinned at FCEAI severe (a change is a CUL-583 ruling)', () => {
  assert.equal(DEFAULT_CONFIG.reflection.burdenMuteMinEpisodes, 4)
})

// ── Detector ④: symptom-frequency worsening (the deterministic worsening lane) ──
// Same week-over-week windows as ③ relative to NOW = 2026-05-30T12:00.

Deno.test('detectWorsening — an episode-count rise fires the STANDARD tier (not dense)', () => {
  // current 4 episodes across only 2 days (24, 26 — two bouts each, >3h apart) → not
  // dense; prior 2 episodes. A clear rise, calm "word with your vet" register.
  const symptomEvents = [
    symptom('vomit', at(24, 8)), symptom('vomit', at(24, 12)),
    symptom('vomit', at(26, 8)), symptom('vomit', at(26, 12)),
    symptom('vomit', at(17, 8)), symptom('vomit', at(19, 8)),
  ]
  // Pad logging-eligibility to 3 distinct days in BOTH windows (meals, not symptoms).
  const mealEvents = [meal({ occurredAt: at(28, 8) }), meal({ occurredAt: at(21, 8) })]
  const findings = detectWorsening(input({ symptomEvents, mealEvents }))
  assert.equal(findings.length, 1)
  const f = findings[0]
  assert.equal(f.type, 'symptom_worsening')
  assert.equal(f.priorityClass, 'safety')
  assert.equal(f.symptomType, 'vomit')
  assert.equal(f.currentCount, 4)
  assert.equal(f.priorCount, 2)
  assert.equal(f.currentDays, 2)
  assert.equal(f.priorDays, 2)
  assert.equal(f.trigger, 'more_episodes')
  assert.equal(f.tier, 'standard')
  assert.equal(f.windowDays, 7)
})

Deno.test('detectWorsening — symptoms on most days fires the FIRM tier (density-anchored)', () => {
  // current 4 episodes on 4 DISTINCT days (≥ worseningDenseDayFloor) → "book a vet
  // visit soon"; prior 2 episodes. Density, not raw count, lifts it to firm.
  const symptomEvents = [
    symptom('vomit', at(24, 8)), symptom('vomit', at(25, 8)),
    symptom('vomit', at(26, 8)), symptom('vomit', at(28, 8)),
    symptom('vomit', at(17, 8)), symptom('vomit', at(19, 8)),
  ]
  const mealEvents = [meal({ occurredAt: at(21, 8) })] // prior 3rd logging day
  const findings = detectWorsening(input({ symptomEvents, mealEvents }))
  assert.equal(findings.length, 1)
  assert.equal(findings[0].tier, 'firm')
  assert.equal(findings[0].currentDays, 4)
  assert.equal(findings[0].currentCount, 4)
  assert.equal(findings[0].trigger, 'more_episodes')
})

Deno.test('detectWorsening — FIRM via the more_days arm on a FALLING count (adversarial repro)', () => {
  // prior 6 episodes on 2 acute days; current 4 episodes spread over 4 days. The episode
  // count FELL (6→4) but the symptom-day spread ROSE (2→4) and the current week is dense
  // (≥4 days) → firm tier via the more_days arm. The finding is real; the phrasing layer
  // must compare on the DAYS axis here, never render "(4 episodes) up from 6" (the wart
  // the adversarial review caught) — asserted in phrasing.test.ts / signalCopy.test.ts.
  const symptomEvents = [
    symptom('vomit', at(24, 8)), symptom('vomit', at(25, 8)), symptom('vomit', at(26, 8)), symptom('vomit', at(28, 8)),
    symptom('vomit', at(17, 8)), symptom('vomit', at(17, 12)), symptom('vomit', at(17, 16)),
    symptom('vomit', at(19, 8)), symptom('vomit', at(19, 12)), symptom('vomit', at(19, 16)),
  ]
  const mealEvents = [meal({ occurredAt: at(21, 8) })] // prior 3rd logging day
  const findings = detectWorsening(input({ symptomEvents, mealEvents }))
  assert.equal(findings.length, 1)
  assert.equal(findings[0].tier, 'firm')
  assert.equal(findings[0].trigger, 'more_days')
  assert.equal(findings[0].currentCount, 4)
  assert.equal(findings[0].priorCount, 6) // count fell — the days axis is what rose
  assert.equal(findings[0].currentDays, 4)
  assert.equal(findings[0].priorDays, 2)
})

Deno.test('detectWorsening — same count but more SPREAD fires the SOFT (more_days) tier', () => {
  // current 3 episodes over 3 days; prior 3 episodes ALL on one acute day. Episode
  // counts are flat (3 vs 3) but the symptom-day spread rose (3 vs 1) → worsening via
  // the more_days arm, the gentlest "keeping an eye on" register. This is the EXACT
  // input ③'s gate suppresses on — the valve: ③ silent ⟺ ④ speaks.
  const symptomEvents = [
    symptom('vomit', at(24, 8)), symptom('vomit', at(26, 8)), symptom('vomit', at(28, 8)),
    symptom('vomit', at(17, 8)), symptom('vomit', at(17, 12)), symptom('vomit', at(17, 16)),
  ]
  const mealEvents = [meal({ occurredAt: at(18, 8) }), meal({ occurredAt: at(19, 8) })]
  const findings = detectWorsening(input({ symptomEvents, mealEvents }))
  assert.equal(findings.length, 1)
  assert.equal(findings[0].trigger, 'more_days')
  assert.equal(findings[0].tier, 'soft')
  assert.equal(findings[0].currentCount, 3)
  assert.equal(findings[0].priorCount, 3)
  assert.equal(findings[0].currentDays, 3)
  assert.equal(findings[0].priorDays, 1)
  // The valve: reflections are silent on exactly this input.
  assert.deepEqual(detectReflections(input({ symptomEvents, mealEvents })), [])
})

Deno.test('detectWorsening — a rise from a LOGGED zero fires (prior count 0 is allowed)', () => {
  // current 3 episodes; prior week had NO vomiting but WAS logged (meals on 3 days),
  // so the zero is real, not a logging gap. A symptom appearing is at least as real as
  // 2→4 — it must fire, with the "after none last week" framing.
  const symptomEvents = [
    symptom('vomit', at(24, 8)), symptom('vomit', at(25, 8)), symptom('vomit', at(26, 8)),
  ]
  const mealEvents = [
    meal({ occurredAt: at(17, 8) }), meal({ occurredAt: at(18, 8) }), meal({ occurredAt: at(19, 8) }),
  ]
  const findings = detectWorsening(input({ symptomEvents, mealEvents }))
  assert.equal(findings.length, 1)
  assert.equal(findings[0].priorCount, 0)
  assert.equal(findings[0].currentCount, 3)
  assert.equal(findings[0].trigger, 'more_episodes')
  assert.equal(findings[0].tier, 'standard')
})

Deno.test('detectWorsening — a DARK prior week cannot manufacture a rise (fake-rise guard)', () => {
  // current 4 episodes; prior window has only ONE logged day → not logging-eligible.
  // current 4 > prior 0 looks like a rise, but we cannot trust a rise measured against
  // an unlogged week (the symptoms may simply not have been recorded). Stay SILENT —
  // and note the residual that DOES get through (a logged-but-under-logged prior) errs
  // toward escalation, never toward a false all-clear (§9).
  const symptomEvents = [
    symptom('vomit', at(24, 8)), symptom('vomit', at(25, 8)),
    symptom('vomit', at(26, 8)), symptom('vomit', at(27, 8)),
  ]
  const mealEvents = [meal({ occurredAt: at(17, 8) })] // prior logging days = 1 (< floor)
  assert.deepEqual(detectWorsening(input({ symptomEvents, mealEvents })), [])
})

Deno.test('detectWorsening — re-logs of ONE bout collapse to one episode (no manufactured rise)', () => {
  // Five rapid logs of a single bout (all within 3h) collapse to ONE episode, so the
  // current count is 1 — below the worsening floor — and nothing fires. A single bout
  // logged five times must never read as a five-episode surge.
  const symptomEvents = [
    symptom('vomit', at(24, 8, 0)), symptom('vomit', at(24, 8, 30)), symptom('vomit', at(24, 9, 0)),
    symptom('vomit', at(24, 9, 30)), symptom('vomit', at(24, 10, 0)),
  ]
  const mealEvents = [
    meal({ occurredAt: at(25, 8) }), meal({ occurredAt: at(26, 8) }), // current logging days
    meal({ occurredAt: at(17, 8) }), meal({ occurredAt: at(18, 8) }), meal({ occurredAt: at(19, 8) }),
  ]
  assert.deepEqual(detectWorsening(input({ symptomEvents, mealEvents })), [])
})

Deno.test('detectWorsening — an IMPROVING trend never fires (worsening lane only)', () => {
  // current 3 vs prior 5 (falling) → ③ reflects "improving"; ④ stays silent.
  const symptomEvents = [
    symptom('vomit', at(24, 8)), symptom('vomit', at(26, 8)), symptom('vomit', at(28, 8)),
    symptom('vomit', at(17, 8)), symptom('vomit', at(18, 8)), symptom('vomit', at(19, 8)),
    symptom('vomit', at(20, 8)), symptom('vomit', at(21, 8)),
  ]
  assert.deepEqual(detectWorsening(input({ symptomEvents })), [])
})

Deno.test('detectWorsening — a lone single new episode does NOT fire (count 1 < floor)', () => {
  // One new vomit this week, none last week. A single isolated episode is not a
  // worsening trend (mirrors ③'s lone-log guard) — per-incident analysis owns the
  // acute single event, not this trend lane.
  const symptomEvents = [symptom('vomit', at(25, 8))]
  const mealEvents = [
    meal({ occurredAt: at(24, 8) }), meal({ occurredAt: at(26, 8) }),
    meal({ occurredAt: at(17, 8) }), meal({ occurredAt: at(18, 8) }), meal({ occurredAt: at(19, 8) }),
  ]
  assert.deepEqual(detectWorsening(input({ symptomEvents, mealEvents })), [])
})

Deno.test('detectWorsening — CROSS-SYMPTOM: fires for the worsening symptom while ③ is silent (valve closed)', () => {
  // The mirror of the reflection cross-symptom test: vomit rising 1→4 (worsening),
  // itch improving 5→3. ③ stays globally silent (a soothing "itch is down" card must
  // not surface while vomit rises); ④ now OWNS the suppressed case and emits ONE card
  // for the rising vomit. ③ silent ⟺ ④ speaks — the one-way valve is closed.
  const symptomEvents = [
    symptom('vomit', at(24, 8)), symptom('vomit', at(25, 8)), symptom('vomit', at(26, 8)), symptom('vomit', at(28, 8)),
    symptom('vomit', at(17, 8)),
    symptom('itch', at(24, 9)), symptom('itch', at(26, 9)), symptom('itch', at(28, 9)),
    symptom('itch', at(16, 13)), symptom('itch', at(17, 9)), symptom('itch', at(18, 9)),
    symptom('itch', at(19, 9)), symptom('itch', at(20, 9)),
  ]
  assert.deepEqual(detectReflections(input({ symptomEvents })), [])
  const worsening = detectWorsening(input({ symptomEvents }))
  assert.equal(worsening.length, 1)
  assert.equal(worsening[0].symptomType, 'vomit')
  assert.equal(worsening[0].tier, 'firm') // vomit on 4 days → dense
})

Deno.test('detectWorsening — surfaces ONE card: the symptom with the largest rise', () => {
  // vomit rises 1→4 (rise 3); diarrhea rises 2→3 (rise 1). Both worsen, but the calm
  // safety surface shows only the most-worsening symptom.
  const symptomEvents = [
    symptom('vomit', at(24, 8)), symptom('vomit', at(25, 8)), symptom('vomit', at(26, 8)), symptom('vomit', at(28, 8)),
    symptom('vomit', at(17, 8)),
    symptom('diarrhea', at(24, 9)), symptom('diarrhea', at(26, 9)), symptom('diarrhea', at(28, 9)),
    symptom('diarrhea', at(17, 9)), symptom('diarrhea', at(19, 9)),
  ]
  const mealEvents = [meal({ occurredAt: at(21, 8) })]
  const findings = detectWorsening(input({ symptomEvents, mealEvents }))
  assert.equal(findings.length, 1)
  assert.equal(findings[0].symptomType, 'vomit')
})

Deno.test('detectWorsening — within the safety band, intake-decline outranks worsening (both kept)', () => {
  // A pet eating less AND vomiting more shows BOTH safety cards (curation never drops
  // safety) — the two-signal gestalt the re-run brief found missing. Intake-decline
  // (faster-killing anorexia) leads.
  const worsening: SymptomWorseningFinding = {
    type: 'symptom_worsening',
    priorityClass: 'safety',
    symptomType: 'vomit',
    currentCount: 4,
    priorCount: 2,
    currentDays: 4,
    priorDays: 2,
    trigger: 'more_episodes',
    tier: 'firm',
    windowDays: 7,
  }
  const decline: IntakeDeclineFinding = {
    type: 'intake_decline',
    priorityClass: 'safety',
    trigger: 'consecutive_low',
    species: 'cat',
    baselineScore: 3.6,
    recentScore: 1,
    daysBelowBaseline: 1,
    refusedFoodLabel: null,
    ratedMealsConsidered: 6,
    lastFullMealIso: null,
  }
  const ranked = rankFindings([worsening, decline], cat)
  assert.equal(ranked.length, 2, 'both safety cards are kept')
  assert.equal(ranked[0].finding.type, 'intake_decline', 'intake-decline leads worsening')
  assert.equal(ranked[1].finding.type, 'symptom_worsening')
})

Deno.test('detectSignals — end to end: a worsening pet leads with the safety worsening card', () => {
  const symptomEvents = [
    symptom('vomit', at(24, 8)), symptom('vomit', at(25, 8)), symptom('vomit', at(26, 8)), symptom('vomit', at(28, 8)),
    symptom('vomit', at(17, 8)),
  ]
  // Prior window needs ≥3 logged days for the rise to be trustworthy (fake-rise guard).
  const mealEvents = [meal({ occurredAt: at(18, 8) }), meal({ occurredAt: at(19, 8) })]
  const ranked = detectSignals(input({ pet: cat, symptomEvents, mealEvents }))
  // Four vomits this week, three of them on consecutive days: the burden card (PR-14d, CUL-1410)
  // fires beside ④ and leads it. detectSignals keeps both (the vet report reads ④); only the
  // Home pipeline drops the same-sign ④ under it (pipeline.ts suppressWorseningUnderBurden).
  assert.equal(ranked.length, 2)
  assert.equal(ranked[0].finding.type, 'symptom_burden')
  assert.equal(ranked[1].finding.type, 'symptom_worsening')
  assert.ok(ranked.every((r) => r.finding.priorityClass === 'safety'))
})

// ── Detector ⑦: symptom chronicity / persistence (B-182) ─────────────────────
//
// The §7 fixtures, pasted as the visible AC for this build step. The fires-correctly
// cases (1–5) prove the lane states the chronicity sentence the engine never said; the
// silence cases (6–10) are the never-reassure / honesty gates (a settled, short, sparse,
// acute, or manufactured course must stay SILENT — never a resolution or all-clear); the
// property test (14) is the §6 calibration gate (sparse noise must not trip the conjunction).
// Composition/ranking fixtures (11–13) + the validatePhrasing fixture (15) land with PR 2/3.

const DAY_MS = 86_400_000
const HOUR_MS = 3_600_000
const NOW_MS = Date.parse(NOW) // 2026-05-30T12:00:00Z

/** ISO-8601 UTC for an onset `days` before NOW, at `atHour:atMin` UTC that day. */
const ago = (days: number, atHour = 11, atMin = 0): string => {
  const d = new Date(NOW_MS - days * DAY_MS)
  d.setUTCHours(atHour, atMin, 0, 0)
  return d.toISOString()
}
const vomitAgo = (days: number, atHour = 11, atMin = 0): SymptomEvent =>
  symptom('vomit', ago(days, atHour, atMin))
const diarrheaAgo = (days: number, atHour = 11): SymptomEvent => symptom('diarrhea', ago(days, atHour))
const mealAgo = (days: number): MealEvent => meal({ occurredAt: ago(days) })

// Fixture 1 — the council case (golden). ~q2-day vomiting over 6 weeks, most recent today.
Deno.test('detectChronicity — the council case: ~6 weeks of q2-day vomiting fires FIRM', () => {
  const symptomEvents: SymptomEvent[] = []
  for (let d = 0; d <= 42; d += 2) symptomEvents.push(vomitAgo(d)) // 22 episodes, span 42d
  const findings = detectChronicity(input({ symptomEvents }))
  assert.equal(findings.length, 1)
  const f = findings[0]
  assert.equal(f.type, 'symptom_chronicity')
  assert.equal(f.priorityClass, 'safety')
  assert.equal(f.symptomType, 'vomit')
  assert.equal(f.tier, 'firm') // span 42 ≥ firmSpanDays
  assert.equal(f.spanDays, 42)
  assert.equal(f.episodeCount, 22)
  // B-188 phase-stable measure: a q2-day cadence packs the 42-day span into 6 disjoint 7-day
  // reaches (each greedy anchor jumps to the next onset ≥7 days out = +8d at q2-day), not the
  // 7 fixed-grid buckets the old now-anchored measure produced. Both clear minActiveWeeks 3.
  assert.equal(f.activeWeeks, 6)
  assert.equal(f.daysSinceLastEpisode, 0)
  assert.equal(f.windowDays, 56)
  assert.equal(f.associationalOnly, true)
})

// Fixture 2 — the flat-relentless case (the whole point). Steady 3/wk for 6 weeks, ongoing.
Deno.test('detectChronicity — flat-relentless: steady 3/wk for 6 weeks fires while ④ is SILENT', () => {
  const symptomEvents: SymptomEvent[] = []
  for (let w = 0; w <= 5; w++) {
    symptomEvents.push(vomitAgo(7 * w + 0), vomitAgo(7 * w + 2), vomitAgo(7 * w + 4))
  }
  const inp = input({ symptomEvents })
  const findings = detectChronicity(inp)
  assert.equal(findings.length, 1, 'chronicity fires on the relentless-but-flat course')
  assert.equal(findings[0].episodeCount, 18)
  assert.equal(findings[0].spanDays, 39)
  assert.equal(findings[0].activeWeeks, 6)
  assert.equal(findings[0].tier, 'standard') // 39 < firmSpanDays; firm-inheritance is PR 2
  assert.equal(findings[0].daysSinceLastEpisode, 0)
  // ④ is SILENT — the count is flat week-over-week (no rise), the exact gap ⑦ exists to fill.
  assert.deepEqual(detectWorsening(inp), [])
  // (③ still renders its calm "same as last week" here — the ⑦→③ suppression VALVE that
  // blanks it is the PR-2 composition change; this fixture proves ⑦ FIRES, which is its
  // prerequisite.)
})

// Fixture 3 — standard tier: distributed vomiting over ~3.5 weeks, recent.
Deno.test('detectChronicity — a distributed ~3-week course fires the STANDARD tier', () => {
  const symptomEvents = [0, 4, 8, 12, 16, 20, 24].map((d) => vomitAgo(d)) // span 24d, 4 active weeks
  const findings = detectChronicity(input({ symptomEvents }))
  assert.equal(findings.length, 1)
  assert.equal(findings[0].tier, 'standard')
  assert.equal(findings[0].spanDays, 24)
  assert.equal(findings[0].activeWeeks, 4)
  assert.equal(findings[0].episodeCount, 7)
})

// Fixture 4 — intermittent-but-chronic: episodes in alternating weeks (gap weeks quiet).
Deno.test('detectChronicity — recurrent-across-weeks fires even with quiet weeks between', () => {
  // Onsets distributed across week-buckets 0, 2, 4 (recent, span 30 days). The current week
  // carries only one episode (so this is chronicity, not a week-over-week ④ rise). 6 episodes
  // across 3 distinct weeks — recurrent chronic is real (§7 #4), even with quiet weeks between.
  const symptomEvents = [
    vomitAgo(3), // bucket 0 (current week — single episode, no ④ rise)
    vomitAgo(15), vomitAgo(17), // bucket 2
    vomitAgo(29), vomitAgo(31), vomitAgo(33), // bucket 4
  ]
  const findings = detectChronicity(input({ symptomEvents }))
  assert.equal(findings.length, 1)
  assert.equal(findings[0].activeWeeks, 3)
  assert.equal(findings[0].episodeCount, 6)
  assert.equal(findings[0].spanDays, 30)
  assert.equal(findings[0].tier, 'standard')
})

// Fixture 5 — non-vomit symptom: ⑦ is symptom-agnostic (chronic diarrhea is real).
Deno.test('detectChronicity — fires for chronic DIARRHEA (symptom-agnostic, unlike ⑤)', () => {
  const symptomEvents = [1, 8, 15, 22, 29, 36].map((d) => diarrheaAgo(d)) // 6 wks, q1wk
  const findings = detectChronicity(input({ symptomEvents }))
  assert.equal(findings.length, 1)
  assert.equal(findings[0].symptomType, 'diarrhea')
  assert.equal(findings[0].tier, 'standard')
  assert.equal(findings[0].spanDays, 35)
})

// Fixture 6 — recently resolved: last episode older than the recency floor → SILENT.
Deno.test('detectChronicity — a SETTLED course is SILENT (recency floor; never "resolved")', () => {
  // A genuine 6-week course, but the last episode was 20 days ago (> ongoingRecencyDays 14).
  // ⑦ must stay silent AND emit no resolution copy — silence ≠ wellness (§4.7 #1).
  const symptomEvents = [20, 25, 30, 35, 40, 45, 50].map((d) => vomitAgo(d))
  assert.deepEqual(detectChronicity(input({ symptomEvents })), [])
})

// Fixture 7 — one bad week: a single acute week, then nothing → span floor → SILENT.
Deno.test('detectChronicity — one bad week (span < minSpanDays) stays SILENT', () => {
  const symptomEvents = [0, 1, 2, 3, 4].map((d) => vomitAgo(d)) // span 4d < 21
  assert.deepEqual(detectChronicity(input({ symptomEvents })), [])
})

// Fixture 8 — two distant bouts: long span but only 2 episodes / 2 active weeks → SILENT.
Deno.test('detectChronicity — two distant bouts (episodes/active-weeks floors) stay SILENT', () => {
  // Vomit 40 days ago and 2 days ago, nothing between. "Twice in 6 weeks" is not ongoing.
  const symptomEvents = [vomitAgo(40), vomitAgo(2)]
  const mealEvents = [mealAgo(35), mealAgo(20), mealAgo(8)] // logging-eligible; the floors that block are episodes/active-weeks
  assert.deepEqual(detectChronicity(input({ symptomEvents, mealEvents })), [])
})

// Fixture 9 — acute multi-bout single day: collapses to ~2 episodes, span ≈ 0 → SILENT.
Deno.test('detectChronicity — an acute multi-bout single day collapses and stays SILENT', () => {
  // Six vomits in one afternoon. The 3h re-log collapse → 2 episodes (an 11:00 cluster and
  // an 18:00 cluster), span ≈ 0 → silent. A single bad day is per-incident territory, not ⑦.
  const symptomEvents = [
    vomitAgo(5, 11, 0), vomitAgo(5, 11, 30), vomitAgo(5, 12, 0), vomitAgo(5, 12, 30),
    vomitAgo(5, 18, 0), vomitAgo(5, 18, 30),
  ]
  assert.deepEqual(detectChronicity(input({ symptomEvents })), [])
})

// Fixture 10 — manufactured span: a recent cluster + two stale singles across a DARK first
// half of the span → the logging-eligibility floor is the unique blocker → SILENT.
Deno.test('detectChronicity — a manufactured span (dark first half) stays SILENT (logging floor)', () => {
  // Episodes pass span (49), episodes (5), active-weeks (3) AND recency (0) — but the first
  // half of the onset span [49d..24.5d] holds only the two stale singles (49, 35), < the
  // logging-days floor. The span is two endpoints + a recent cluster, not a sustained course.
  const symptomEvents = [vomitAgo(0), vomitAgo(2), vomitAgo(4), vomitAgo(35), vomitAgo(49)]
  const stats = detectChronicity(input({ symptomEvents }))
  assert.deepEqual(stats, [], 'the dark first half of the span fails logging-eligibility')
})

// Fixture 14 — property test (REQUIRED §6 calibration gate): an OCCASIONAL vomiter, on the
// REALISTIC engaged-owner regime (meals logged daily → the span-halves logging floor is
// trivially met, so minEpisodes is the binding floor — the regime where false positives
// actually live), must NOT trip the §4.3 conjunction at a meaningful rate. This is the gate
// that drove minEpisodes 4→6 (see DEFAULT_CONFIG.chronicity calibration note): at 4 this
// fired ~9.9%, at 6 it fires ~1.3%.
Deno.test('detectChronicity — property: an occasional vomiter (meals logged) fires ⑦ at ≪ a small rate', () => {
  // Seeded LCG so the sweep is deterministic (no Math.random). Each trial = a pet whose
  // owner logs a meal every day and whose pet has occasional, UNRELATED single vomits
  // (~2 expected over the 56-day window — roughly one every few weeks).
  let seed = 0xc0ffee >>> 0
  const rng = (): number => {
    seed = (seed * 1664525 + 1013904223) >>> 0
    return seed / 0x100000000
  }
  const TRIALS = 20000
  const P_VOMIT_PER_DAY = 2 / 56 // an occasional, unrelated single vomit
  let fires = 0
  for (let t = 0; t < TRIALS; t++) {
    const symptomEvents: SymptomEvent[] = []
    const mealEvents: MealEvent[] = []
    for (let d = 0; d < 56; d++) {
      mealEvents.push(mealAgo(d)) // engaged owner — logging-eligibility always met
      if (rng() < P_VOMIT_PER_DAY) symptomEvents.push(vomitAgo(d, Math.floor(rng() * 24)))
    }
    if (detectChronicity(input({ symptomEvents, mealEvents })).length > 0) fires++
  }
  const rate = fires / TRIALS
  console.log(`detectChronicity occasional-vomiter fire rate: ${(rate * 100).toFixed(3)}% (${fires}/${TRIALS})`)
  assert.ok(rate < 0.02, `occasional-vomiter fire rate ${(rate * 100).toFixed(3)}% must be ≪ small (< 2%)`)
})

// Fixture 14b — THE SAME GATE, SWEPT FOR COUGH (W1-PR-3b session 2, CUL-676).
//
// Why this exists: fixture 14 is the calibration gate that drove vomit's floor 4→6, and it
// only ever sweeps `vomit`. So the per-type cough floor (minEpisodes 4) shipped with NO
// property gate at all — the adversarial pass found the hole, not a test. A per-type floor
// must be swept by the same instrument that set the global one, or "we calibrated it" is a
// claim about a different symptom.
//
// THE TRADE, MEASURED (20,000 trials each, same null as fixture 14):
//   minEpisodes 4 → 9.44% · 5 → 4.13% · 6 → 1.38%
//   weekly×4/21d and q2wk×4/42d courses:  FIRE at 4 · SILENT at 5 AND 6.
// The cliff is sharp and it cuts both ways: 4 is the ONLY setting that catches the
// intermittent courses chronic bronchitis and feline asthma actually present as, and it is
// the only one whose noise rate is near the ~9.9% the D2 ruling REJECTED for vomit.
//
// THE NUMBER IS ONLY AS GOOD AS THE NULL, AND THE NULL IS THE OPEN QUESTION. This model
// assumes ~2 sporadic, meaningless cough logs per 56 days — which is precisely the premise
// the floor's own rationale disputes ("a recurring cough has no benign base rate"). If that
// rationale holds, most of the 9.44% are real findings and this is not a false-positive rate;
// if the cough key instead collects reverse sneezing, one-off gags and misclassified
// retching, the null holds and 4 is under-floored. That is a Dr. Chen question about owner
// logging behaviour, not an arithmetic one — it is on CUL-676 as the live calibration gate.
//
// So this test pins BOTH SIDES at the shipped floor rather than asserting a bound nobody has
// earned: the noise rate must not drift upward unnoticed, AND the sensitivity the lower floor
// was chosen for must actually be there. Raising the floor fails the sensitivity half, which
// is the point — the cost becomes visible in the same run as the benefit.
Deno.test('detectChronicity — property: the COUGH floors, per species, both sides pinned', () => {
  // RE-AIMED BY THE Dr. CHEN RULING (2026-08-28, CUL-687). The floor is no longer one
  // number: dogs sit at 5 and cats at 4, because the cough BUTTON also collects reverse
  // sneezing in dogs — paroxysmal, recurrent, owner-named "coughing", clinically nothing —
  // and cats have no equivalent benign phenotype at this cadence. So the trade is measured
  // PER SPECIES, and the accepted cost of the dog floor is visible in the same run as its
  // benefit rather than argued for in a comment.
  const noiseRate = (pet: PetContext): number => {
    let seed = 0xc0ffee >>> 0
    const rng = (): number => {
      seed = (seed * 1664525 + 1013904223) >>> 0
      return seed / 0x100000000
    }
    const TRIALS = 20000
    let fires = 0
    for (let t = 0; t < TRIALS; t++) {
      const symptomEvents: SymptomEvent[] = []
      const mealEvents: MealEvent[] = []
      for (let d = 0; d < 56; d++) {
        mealEvents.push(mealAgo(d))
        if (rng() < 2 / 56) {
          symptomEvents.push({
            id: `c-${t}-${d}`,
            type: 'cough',
            occurredAt: new Date(Date.parse(NOW) - d * DAY_MS + Math.floor(rng() * 24) * 3_600_000).toISOString(),
          })
        }
      }
      if (detectChronicity(input({ pet, symptomEvents, mealEvents })).length > 0) fires++
    }
    return fires / TRIALS
  }

  const dogRate = noiseRate(dog)
  const catRate = noiseRate(cat)
  console.log(
    `detectChronicity occasional-COUGH fire rate — dog: ${(dogRate * 100).toFixed(3)}% · cat: ${(catRate * 100).toFixed(3)}%`,
  )

  // PROVISIONAL bounds — drift alarms, not ratified targets. Each sits above its measured
  // value with headroom, and the dog bound is TIGHTER on purpose: that gap IS the ruling, so
  // an edit that quietly equalises the two species fails here rather than passing silently.
  //
  // MEASURED AT THE RULED FLOORS: dog ~4.7%, cat ~11.1%. The cat figure ROSE from ~9.4% and
  // the reason is not drift — it is Q4's `ongoingRecencyDays` 14 → 28, which widens the
  // window in which a course still counts as ongoing, so more of the null qualifies. That is
  // the priced cost of refusing to read a fortnight's silence as resolution on a
  // relapsing-remitting disease, and it was accepted with the ruling. Recorded here because
  // the next reader will otherwise see a number climb and assume something slipped.
  assert.ok(dogRate < 0.07, `dog cough fire rate ${(dogRate * 100).toFixed(3)}% drifted above its bound`)
  assert.ok(catRate < 0.12, `cat cough fire rate ${(catRate * 100).toFixed(3)}% drifted above its bound`)
  assert.ok(dogRate < catRate, 'the dog floor must remain the stricter of the two')

  // The sensitivity half — the intermittent courses chronic bronchitis and feline asthma
  // actually present as. They fire for a CAT and are SILENT for a DOG, and that asymmetry is
  // the ruled, ACCEPTED cost of the reverse-sneezing confounder, not a defect.
  const meals: MealEvent[] = []
  for (let d = 0; d <= 56; d++) meals.push(mealAgo(d))
  // The extra hour is load-bearing: the lookback is half-open [start, now), so a d=0 event
  // lands exactly ON `now` and falls out of the window — the trap that ate two drafts.
  const course = (days: readonly number[]): SymptomEvent[] =>
    days.map((d, i) => ({
      id: `k${i}`,
      type: 'cough' as const,
      occurredAt: new Date(Date.parse(NOW) - d * DAY_MS - 3_600_000).toISOString(),
    }))
  for (const [label, days] of [
    ['once-weekly ×4 over 3 weeks', [0, 7, 14, 21]],
    ['fortnightly ×4 over 6 weeks', [0, 14, 28, 42]],
  ] as const) {
    assert.equal(
      detectChronicity(input({ pet: cat, symptomEvents: course(days), mealEvents: meals })).length,
      1,
      `cat: a ${label} cough course must fire`,
    )
    assert.equal(
      detectChronicity(input({ pet: dog, symptomEvents: course(days), mealEvents: meals })).length,
      0,
      `dog: a ${label} cough course is the ACCEPTED cost of the reverse-sneezing floor`,
    )
  }
})

// ── Detector ⑦: composition & ranking (B-182 PR 2) ───────────────────────────
//
// The §7 composition/ranking fixtures (11–13) + the B-188 phase-stability regression. These
// prove the load-bearing PR-2 couplings: the same-symptom ④-suppression with firm-tier
// INHERITANCE (§4.5), the GLOBAL ③-suppression valve (§4.4 — a chronic course must blank the
// whole soothing reflection layer), the within-safety-band ranking (intake-decline → chronicity
// → worsening, §5), and the B-188 fix (a two-cluster "barbell" can no longer straddle a bucket
// edge into a false activeWeeks 3, and the measure is identical across every calendar phase).

// Fixture 11 — chronic AND worsening, SAME symptom → one ⑦ card (firm-INHERITED), ④ dropped.
Deno.test('detectChronicity/④ — same-symptom chronic+worsening shows ONE firm ⑦ card, ④ suppressed', () => {
  // A 5-week vomiting course (chronic) whose CURRENT week is also up on the prior week
  // (worsening). On its own ⑦ is 'standard' (span 34 < firmSpanDays 42) and ④ fires — the
  // two inputs the composition layer reconciles into one firm card.
  const symptomEvents = [1, 3, 5, 8, 10, 21, 28, 35].map((d) => vomitAgo(d))
  const mealEvents: MealEvent[] = []
  for (let d = 0; d <= 40; d++) mealEvents.push(mealAgo(d)) // logging-eligible both lanes
  const inp = input({ symptomEvents, mealEvents })

  // The raw detector outputs the composition layer starts from:
  assert.equal(detectChronicity(inp)[0].tier, 'standard', '⑦ alone is span-only standard')
  const worsening = detectWorsening(inp)
  assert.equal(worsening.length, 1, '④ alone fires on the week-over-week rise')
  assert.equal(worsening[0].symptomType, 'vomit')

  // Composed: ④ is dropped (same symptom as ⑦), and ⑦ INHERITS firm from the suppressed rise.
  const ranked = detectSignals(inp)
  const safety = ranked.filter((r) => r.finding.priorityClass === 'safety')
  assert.equal(safety.length, 1, 'one safety card — same-symptom ④ is de-duplicated by ⑦')
  assert.equal(safety[0].finding.type, 'symptom_chronicity')
  assert.equal((safety[0].finding as SymptomChronicityFinding).tier, 'firm', 'firm inherited from the suppressed ④')
  assert.ok(!ranked.some((r) => r.finding.type === 'symptom_worsening'), 'no redundant ④ card')
})

// Fixture 12 — chronic vomiting + improving itch → the GLOBAL ③ valve blanks the itch reflection.
Deno.test('detectReflections — a chronic symptom suppresses an otherwise-rendering itch reflection (§4.4)', () => {
  const itchEvents = [
    ...[1, 3].map((d) => symptom('itch', ago(d))), // current week: 2 episodes
    ...[8, 10, 12, 13].map((d) => symptom('itch', ago(d))), // prior week: 4 episodes
  ]
  // Chronic vomiting that is NOT worsening (current week carries one episode) — so this case
  // isolates the ③ chronicity valve, not the ④ path.
  const vomitEvents = [2, 9, 16, 23, 30, 37].map((d) => vomitAgo(d))
  const mealEvents: MealEvent[] = []
  for (let d = 0; d <= 40; d++) mealEvents.push(mealAgo(d))

  // Control: the itch trend alone DOES render a soothing "improving" reflection.
  const itchOnly = input({ symptomEvents: itchEvents, mealEvents })
  const refl = detectReflections(itchOnly)
  assert.equal(refl.length, 1, 'itch improving reflection renders when nothing is chronic')
  assert.equal(refl[0].symptomType, 'itch')
  assert.equal(refl[0].direction, 'improving')

  // With the chronic vomiting course present, the WHOLE reflection layer is blanked (§4.7 #4) —
  // no calm "itch is improving" alongside a pet that has been vomiting for weeks.
  const full = input({ symptomEvents: [...vomitEvents, ...itchEvents], mealEvents })
  assert.deepEqual(detectReflections(full), [], 'a chronic symptom blanks the reflection layer')
  const ranked = detectSignals(full)
  assert.ok(
    ranked.some((r) => r.finding.type === 'symptom_chronicity' && r.finding.symptomType === 'vomit'),
    'the chronic vomiting card leads',
  )
  assert.ok(!ranked.some((r) => r.finding.type === 'reflection'), 'no soothing reflection survives')
})

// Fixture 13 — rank order: intake_decline leads chronicity leads worsening (SAFETY_TYPE_ORDER).
Deno.test('rankFindings — co-firing safety: intake_decline → chronicity → worsening', () => {
  // Three DIFFERENT-axis safety signals co-fire: declining intake (②), a chronic vomiting
  // course (⑦), and a worsening — but NOT chronic — diarrhea (④). Different symptoms, so ⑦
  // does not suppress the diarrhea ④; all three are kept and ranked by SAFETY_TYPE_ORDER.
  const symptomEvents = [
    ...[2, 9, 16, 23, 30, 37].map((d) => vomitAgo(d)), // chronic vomit, not worsening
    ...[1, 3, 5].map((d) => diarrheaAgo(d)), // worsening diarrhea (current week)
    diarrheaAgo(8), // prior-week diarrhea (the lower baseline the rise is measured against)
  ]
  const mealEvents = [
    // a proven dog intake-decline pattern: an 'all' baseline collapsing to picked→refused.
    ratedMeal(18, 'all'), ratedMeal(20, 'all'), ratedMeal(22, 'all'), ratedMeal(24, 'all'),
    ratedMeal(26, 'all'), ratedMeal(29, 'picked'), ratedMeal(30, 'refused'),
  ]
  const ranked = detectSignals(input({ pet: dog, symptomEvents, mealEvents }))
  const safetyTypes = ranked
    .filter((r) => r.finding.priorityClass === 'safety')
    .map((r) => r.finding.type)
  assert.deepEqual(
    safetyTypes,
    ['intake_decline', 'symptom_chronicity', 'symptom_worsening'],
    'intake-decline (fastest-killing) leads, then chronicity (council #3), then the weekly bump',
  )
  // All three lead every other insight (band 0).
  assert.equal(ranked[0].finding.type, 'intake_decline')
  assert.equal(ranked[1].finding.type, 'symptom_chronicity')
  assert.equal(ranked[2].finding.type, 'symptom_worsening')
})

// Fixture — B-188 regression: a two-cluster "barbell" stays SILENT and is calendar-phase-stable.
Deno.test('detectChronicity — B-188: a two-cluster barbell stays SILENT across every calendar phase', () => {
  // Two tight 3-consecutive-day clusters ~6 quiet weeks apart. episodeCount (6), spanDays (43)
  // and recency (0) all clear their floors — activeWeeks is the UNIQUE blocker. The OLD
  // now-anchored bucket measure (floor((now−onset)/7d)) let the stale cluster STRADDLE a bucket
  // edge and reach activeWeeks 3 on SOME calendar phases (fire) but not others (silent) — the
  // B-188 non-determinism. The phase-stable greedy measure (countDistributionWeeks) counts each
  // tight cluster as ONE distribution-week (→ 2 < minActiveWeeks 3), IDENTICALLY for every `now`.
  // Sweep 7 consecutive daily phases; all must stay silent (the old measure would fire on ≥1).
  for (let phase = 0; phase < 7; phase++) {
    const nowMs = NOW_MS + phase * DAY_MS
    const isoAgo = (daysAgo: number, h = 11): string => {
      const d = new Date(nowMs - daysAgo * DAY_MS)
      d.setUTCHours(h, 0, 0, 0)
      return d.toISOString()
    }
    const symptomEvents = [41, 42, 43, 0, 1, 2].map((d) => symptom('vomit', isoAgo(d)))
    const mealEvents: MealEvent[] = []
    for (let d = 0; d <= 43; d++) mealEvents.push(meal({ occurredAt: isoAgo(d) }))
    const now = new Date(nowMs).toISOString()
    assert.deepEqual(
      detectChronicity(input({ symptomEvents, mealEvents, now })),
      [],
      `barbell must stay silent at calendar phase +${phase}d (activeWeeks 2 < 3)`,
    )
  }
})

// ── CUL-1799: the sentence's week count is the reader's, never the floor's packing ─────────
//
// `activeWeeks` (greedy ≥7-day packing, B-188) gates the floor; `episodeWeeks` (distinct 7-day
// blocks back from the newest onset) is what "N of the last 8 weeks" prints. A steady every-5-
// or-6-day course is the shape the greedy count understates: each onset under 7 days after the
// last counted one is folded in, so the card read softer than the weeks a reader counts.

/** A course with an onset every `step` days from today back through the 56-day lookback. */
const everyNDays = (step: number): SymptomEvent[] => {
  const out: SymptomEvent[] = []
  for (let d = 0; d < 56; d += step) out.push(vomitAgo(d))
  return out
}

Deno.test('CUL-1799 — every 6 days: the sentence counts 8 of 8 weeks where the floor packs 5', () => {
  // Onsets 0,6,…,54 days ago. Blocks back from the newest: 0,0,1,2,3,4,5,6,6,7 → all 8.
  // Greedy anchors: 54,42,30,18,6 → 5 (each skips the onset 6 days later).
  const [f] = detectChronicity(input({ symptomEvents: everyNDays(6) }))
  assert.ok(f, 'the course is chronic')
  assert.equal(f.activeWeeks, 5, 'the floor keeps its own measure, unchanged')
  assert.equal(f.episodeWeeks, 8, 'the reader counts an episode in every one of the 8 weeks')
  const t = templateChronicity(f, 'Nyx')
  assert.match(t, /across 8 of the last 8 weeks/, t)
  assert.doesNotMatch(t, /across 5 of the last/, 'never the greedy packing on the card')
})

Deno.test('CUL-1799 — every 5 days: the sentence counts 8 of 8 weeks where the floor packs 6', () => {
  const [f] = detectChronicity(input({ symptomEvents: everyNDays(5) }))
  assert.ok(f)
  assert.equal(f.activeWeeks, 6)
  assert.equal(f.episodeWeeks, 8)
  assert.match(templateChronicity(f, 'Nyx'), /across 8 of the last 8 weeks/)
})

Deno.test('CUL-1799 — a quiet week stays quiet: the block count never invents a week', () => {
  // Nyx's measured shape (blocks back: 0:1, 1:none, 2:4, 3:2, 4:3, 5:1, 6:1, 7:1) → 7 of 8.
  const days = [0, 14, 16, 18, 20, 22, 25, 28, 30, 33, 37, 44, 51]
  const [f] = detectChronicity(input({ symptomEvents: days.map((d) => vomitAgo(d)) }))
  assert.ok(f)
  assert.equal(f.episodeWeeks, 7, 'the empty block 1 is not counted')
  assert.match(templateChronicity(f, 'Nyx'), /across 7 of the last 8 weeks/)
})

Deno.test('CUL-1799 — every 6 days, newest a few days old: never below the 8 bars that end today', () => {
  // The adversarial pass's counterexample: onsets 3, 9, …, 51 days ago. Blocks back from the
  // newest onset split the bars' weeks and read 7; the bars (blocks back from today) hold 8.
  const symptomEvents: SymptomEvent[] = []
  for (let d = 3; d < 56; d += 6) symptomEvents.push(vomitAgo(d))
  const [f] = detectChronicity(input({ symptomEvents }))
  assert.ok(f)
  assert.equal(f.episodeWeeks, 8)
  assert.match(templateChronicity(f, 'Nyx'), /across 8 of the last 8 weeks/)
})

Deno.test('CUL-1799 — across calendar phases the count never falls below the phase-stable grid, and the floor never moves', () => {
  // Fixed absolute onsets (every 6 days, 1–49 days before the base), `now` slid across 7 days.
  const onsets = [1, 7, 13, 19, 25, 31, 37, 43, 49].map((d) => {
    const x = new Date(NOW_MS - d * DAY_MS)
    x.setUTCHours(11, 0, 0, 0)
    return symptom('vomit', x.toISOString())
  })
  const floors = new Set<number>()
  for (let phase = 0; phase < 7; phase++) {
    const now = new Date(NOW_MS + phase * DAY_MS).toISOString()
    const [f] = detectChronicity(input({ symptomEvents: onsets, now }))
    assert.ok(f, `fires at phase +${phase}d`)
    floors.add(f.activeWeeks)
    // The newest-onset grid holds these onsets in 7 blocks on every phase; the today grid may add one.
    assert.ok((f.episodeWeeks as number) >= 7, `phase +${phase}d printed ${f.episodeWeeks}`)
  }
  assert.equal(floors.size, 1, 'the floor\'s measure is phase-stable')
})

Deno.test('CUL-1799 — an onset exactly a lookback old lands in the eighth week, never a ninth', () => {
  // Onsets 1 day ago and exactly 7, 14, …, 56 days ago (the window's inclusive edge). The today
  // grid must read 8 blocks, not 9: "9 of the last 8 weeks" is a sentence that cannot be true.
  const symptomEvents = [1, 7, 14, 21, 28, 35, 42, 49, 56].map((d) =>
    symptom('vomit', new Date(NOW_MS - d * DAY_MS).toISOString()),
  )
  const [f] = detectChronicity(input({ symptomEvents }))
  assert.ok(f)
  assert.equal(f.episodeWeeks, 8)
  assert.match(templateChronicity(f, 'Nyx'), /across 8 of the last 8 weeks/)
})

Deno.test('CUL-1799 — weekly at 6pm with the newest this morning: 8 calendar bars print 8, not 7', () => {
  // Adversarial pass 2's counterexample (now 05-30 12:00Z): onsets 05-30 08:00, then every 7
  // days back at 18:00. 05-23 18:00 is 6.75 days back, so both instant grids fold it in with this
  // morning's onset, but the bars are whole days (May 24–30, May 17–23, …): one onset per bar.
  const at = (iso: string): SymptomEvent => symptom('vomit', iso)
  const symptomEvents = [
    at('2026-05-30T08:00:00.000Z'),
    ...['05-23', '05-16', '05-09', '05-02', '04-25', '04-18', '04-11'].map((d) => at(`2026-${d}T18:00:00.000Z`)),
  ]
  const [utc] = detectChronicity(input({ symptomEvents }))
  assert.ok(utc)
  assert.equal(utc.episodeWeeks, 8, 'no valid zone: UTC calendar days')
  assert.match(templateChronicity(utc, 'Nyx'), /across 8 of the last 8 weeks/)
})

Deno.test('CUL-1799 — the calendar bars are the owner\'s days: weekly at 10pm New York reads 8, where UTC days read 7', () => {
  // New York (UTC−4 in May), now 05-30 08:00 local. Onsets this morning (06:00 local) and every
  // 7 days back at 22:00 local, which is 02:00Z the NEXT UTC day. On the owner's days that is one
  // onset per bar (8); on UTC days 05-24 02:00Z shares a bar with this morning (7). Every other grid
  // merges it too (6.3 days from the newest, 6.4 from now), so only the owner's calendar says 8.
  const at = (iso: string): SymptomEvent => symptom('vomit', iso)
  const symptomEvents = [
    at('2026-05-30T10:00:00.000Z'),
    ...['05-24', '05-17', '05-10', '05-03', '04-26', '04-19', '04-12'].map((d) => at(`2026-${d}T02:00:00.000Z`)),
  ]
  const [ny] = detectChronicity(input({ symptomEvents, timezone: 'America/New_York' }))
  assert.ok(ny)
  assert.equal(ny.episodeWeeks, 8)
  assert.match(templateChronicity(ny, 'Nyx'), /across 8 of the last 8 weeks/)
  const [utc] = detectChronicity(input({ symptomEvents }))
  assert.equal(utc.episodeWeeks, 7, 'without the zone the same rows read on UTC days')
})

Deno.test('CUL-1799 — property: the sentence never prints fewer weeks than the floor counts, nor more than the lookback', () => {
  // Seeded random courses; every one that fires must satisfy activeWeeks ≤ episodeWeeks ≤ 8.
  // mulberry32: 32-bit integer math throughout, so the sequence is exact on every engine.
  let seed = 1799
  const rand = (): number => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  const mealEvents: MealEvent[] = []
  for (let d = 0; d < 56; d++) mealEvents.push(mealAgo(d))
  let fired = 0
  let higher = 0
  let dataGridWins = 0
  for (let trial = 0; trial < 3000; trial++) {
    const n = 4 + Math.floor(rand() * 20)
    // Distinct days (one onset each, ≥ the 3h re-log collapse apart at any hour), so every raw
    // event is an episode and the reference grids below can read the events directly.
    const days = new Set<number>()
    for (let i = 0; i < n; i++) days.add(Math.floor(rand() * 56))
    const hour = Math.floor(rand() * 24)
    const symptomEvents = [...days].map((d) => vomitAgo(d, hour, Math.floor(rand() * 60)))
    for (const f of detectChronicity(input({ symptomEvents, mealEvents }))) {
      fired++
      const w = f.episodeWeeks as number
      assert.ok(Number.isInteger(w), 'always set by the detector')
      assert.ok(w >= f.activeWeeks, `episodeWeeks ${w} < activeWeeks ${f.activeWeeks}`)
      assert.ok(w <= Math.ceil(f.windowDays / 7), `episodeWeeks ${w} past the lookback`)
      // Never below the reader's grid either: distinct 7-day blocks back from now holding an episode.
      const onsetDays = symptomEvents.map((e) => (NOW_MS - Date.parse(e.occurredAt)) / DAY_MS)
      const bars = new Set(onsetDays.filter((d) => d > 0 && d <= 56).map((d) => Math.ceil(d / 7) - 1)).size // today grid
      assert.ok(w >= bars, `episodeWeeks ${w} < ${bars} bars holding an episode`)
      // …nor below the phase-stable grid (blocks back from the newest onset).
      const inWindow = onsetDays.filter((d) => d > 0 && d <= 56)
      const newest = Math.min(...inWindow)
      const stable = new Set(inWindow.map((d) => Math.floor((d - newest) / 7))).size
      assert.ok(w >= stable, `episodeWeeks ${w} < ${stable} phase-stable blocks`)
      if (stable > bars) dataGridWins++
      // …nor below the calendar bars (no zone given: UTC days ending on today's UTC day).
      const today = Math.floor(NOW_MS / DAY_MS)
      const cal = new Set(
        symptomEvents
          .map((e) => Date.parse(e.occurredAt))
          .filter((ms) => ms < NOW_MS && ms >= NOW_MS - 56 * DAY_MS)
          .map((ms) => today - Math.floor(ms / DAY_MS))
          .filter((d) => d >= 0 && d < 56)
          .map((d) => Math.floor(d / 7)),
      ).size
      assert.ok(w >= cal, `episodeWeeks ${w} < ${cal} calendar bars`)
      if (w > f.activeWeeks) higher++
    }
  }
  assert.ok(fired > 500, `enough courses fire to mean something (${fired})`)
  assert.ok(higher > 0, 'the fixture space reaches the case the fix is for')
  assert.ok(dataGridWins > 0, 'and the case where the newest-onset grid holds more than the bars')
})

// ── Detector ⑤: postprandial timing (B-078 — descriptive lane Phase 1) ───────
//
// The §7 falsification fixtures, pasted as the visible AC for this build step. Each
// load-bearing gate — the grazing guard, the witnessed-confidence gate, the
// free-feeding exclusion — has a fixture that tries to break it.

/** A WITNESSED-onset vomit episode at day/hour/min (the only timed-eligible onset). */
const wVomit = (day: number, hour = 12, min = 0): SymptomEvent => ({
  ...symptom('vomit', at(day, hour, min)),
  occurredAtConfidence: 'witnessed',
})

/** A vomit episode with explicit (or NULL) timestamp confidence. */
const cVomit = (
  day: number,
  hour: number,
  confidence: OccurredAtConfidence | null,
): SymptomEvent => ({
  ...symptom('vomit', at(day, hour, 0)),
  occurredAtConfidence: confidence,
})

/** A timed feeding (treat) at day/hour/min; confidence absent ⇒ witnessed semantics. */
const feeding = (day: number, hour: number, min = 0, over: Partial<MealEvent> = {}): MealEvent =>
  meal({ occurredAt: at(day, hour, min), foodType: 'treat', primaryProtein: 'x', ...over })

/**
 * The golden fixture (§7 #1): 12 witnessed vomit episodes (May 16..27), the last 4 rapid
 * (a feeding 20 min before onset) and the first 8 slow (a feeding 5h before), with ~8
 * feedings/day so the grazing guard is genuinely exercised at the bar.
 *   eligible = 12, rapid = 4, fraction 0.33, expectedRapid ≈ 2.0 → threshold = 4 → FIRES.
 */
function ppGolden(): { symptomEvents: SymptomEvent[]; mealEvents: MealEvent[] } {
  const symptomEvents: SymptomEvent[] = []
  const mealEvents: MealEvent[] = []
  for (let i = 0; i < 12; i++) {
    const day = 16 + i
    symptomEvents.push(wVomit(day, 12, 0))
    if (i >= 8) mealEvents.push(feeding(day, 11, 40)) // 20 min before onset → rapid
    else mealEvents.push(feeding(day, 7, 0)) // 5h before onset → eligible, not rapid
    for (let h = 0; h < 7; h++) mealEvents.push(feeding(day, h, 0)) // 7 earlier fillers → 8/day
  }
  return { symptomEvents, mealEvents }
}

const ppFinding = (over: Partial<PostprandialTimingFinding> = {}): PostprandialTimingFinding => ({
  type: 'postprandial_timing',
  priorityClass: 'insight',
  symptomType: 'vomit',
  rapidCount: 4,
  eligibleCount: 12,
  totalEpisodes: 14,
  rapidWindowMinutes: 30,
  lastTwoEligibleRapid: true,
  medianMinutesSinceFeeding: 18,
  feedingFormsInEvidence: ['dry treat'],
  associationalOnly: true,
  windowDays: 60,
  ...over,
})

Deno.test('detectPostprandialTiming — golden: 4 rapid of 12 timed, ~8 feedings/day → fires with exact counts', () => {
  const { symptomEvents, mealEvents } = ppGolden()
  const findings = detectPostprandialTiming(input({ symptomEvents, mealEvents }))
  assert.equal(findings.length, 1)
  const f = findings[0]
  assert.equal(f.rapidCount, 4)
  assert.equal(f.eligibleCount, 12)
  assert.equal(f.totalEpisodes, 12)
  assert.equal(f.rapidWindowMinutes, 30)
  assert.equal(f.lastTwoEligibleRapid, true)
  assert.equal(f.medianMinutesSinceFeeding, 20)
  assert.equal(f.symptomType, 'vomit')
  assert.equal(f.priorityClass, 'insight')
  assert.equal(f.associationalOnly, true)
})

Deno.test('detectPostprandialTiming — §7#2: discovered onsets are excluded from numerator AND denominator (still counted in totalEpisodes)', () => {
  const { symptomEvents, mealEvents } = ppGolden()
  // 3 EXTRA rapid-looking episodes (a feeding 20 min before each) but DISCOVERED — a
  // discovered vomit can never be "20 min after eating". If confidence were ignored
  // they'd inflate eligible 12→15 and rapid 4→7. They must not — but they DO count toward
  // the "of N total" honesty context.
  const extraSymptoms = [cVomit(13, 12, 'estimated'), cVomit(14, 12, 'window'), cVomit(15, 12, null)]
  const extraFeedings = [feeding(13, 11, 40), feeding(14, 11, 40), feeding(15, 11, 40)]
  const findings = detectPostprandialTiming(
    input({
      symptomEvents: [...symptomEvents, ...extraSymptoms],
      mealEvents: [...mealEvents, ...extraFeedings],
    }),
  )
  assert.equal(findings.length, 1)
  assert.equal(findings[0].eligibleCount, 12, 'estimated/window/NULL onsets excluded from the denominator')
  assert.equal(findings[0].rapidCount, 4, 'estimated/window/NULL onsets excluded from the numerator')
  assert.equal(findings[0].totalEpisodes, 15, 'but they DO count toward "of N total" honesty context')
})

Deno.test('detectPostprandialTiming — §7#3: an episode under an active free_choice bowl is ineligible (free-feeding exclusion)', () => {
  const { symptomEvents, mealEvents } = ppGolden()
  // A free-fed bowl down across the whole span: "minutes since last LOGGED feeding" is
  // fiction (the pet may have grazed at any moment) → every episode ineligible → silent.
  const findings = detectPostprandialTiming(
    input({ symptomEvents, mealEvents, feedingArrangements: [arrangement('x', '2026-05-01', null, 'high')] }),
  )
  assert.equal(findings.length, 0)
})

Deno.test('detectPostprandialTiming — §7#4: a 20-treat/day grazer (4 rapid of 14) stays silent (grazing guard)', () => {
  const symptomEvents: SymptomEvent[] = []
  const mealEvents: MealEvent[] = []
  // 14 witnessed episodes (May 14..27); 4 rapid, 10 slow; 20 feedings/day. The chance base
  // rate is high (expected ≈ 5.8, threshold ≈ 11.7) so 4 observed rapid cannot clear it —
  // Sam's all-day nibbler can't trip a scary card. Recency + fraction + minRapid all pass,
  // so ONLY the grazing guard is doing the suppression.
  for (let i = 0; i < 14; i++) {
    const day = 14 + i
    symptomEvents.push(wVomit(day, 12, 0))
    if (i >= 10) mealEvents.push(feeding(day, 11, 40))
    else mealEvents.push(feeding(day, 6, 0))
    for (let h = 0; h < 19; h++) mealEvents.push(feeding(day, 0, h * 2)) // 19 earlier fillers → 20/day
  }
  const findings = detectPostprandialTiming(input({ symptomEvents, mealEvents }))
  assert.equal(findings.length, 0)
})

Deno.test('detectPostprandialTiming — §7#5: rapid episodes all >14 days old stay silent (recency floor)', () => {
  const symptomEvents: SymptomEvent[] = []
  const mealEvents: MealEvent[] = []
  // 6 witnessed rapid episodes on May 1..6 — in-window (60d) and above the eligible-
  // denominator floor, but all >14 days before NOW (May 30), so none is recent enough to
  // lead. Only recency suppresses (denominator + grazing both pass).
  for (let i = 0; i < 6; i++) {
    const day = 1 + i
    symptomEvents.push(wVomit(day, 12, 0))
    mealEvents.push(feeding(day, 11, 40))
    mealEvents.push(feeding(day, 7, 0))
  }
  const findings = detectPostprandialTiming(input({ symptomEvents, mealEvents }))
  assert.equal(findings.length, 0)
})

Deno.test('detectPostprandialTiming — §7#6: a legacy NULL-confidence meal is still a valid feeding; an ESTIMATED feeding is not', () => {
  const symptomEvents: SymptomEvent[] = []
  const mealEvents: MealEvent[] = []
  // The rapid feedings carry NO occurredAtConfidence (legacy NULL) — they must still
  // anchor the "20 min after eating" timing (meals are inherently witnessed). Per loop the
  // 11:40 feeding is at an EVEN index, the 7:00 feeding at an odd index. 6 episodes (May
  // 22..27) to clear the eligible-denominator floor.
  for (let i = 0; i < 6; i++) {
    const day = 22 + i
    symptomEvents.push(wVomit(day, 12, 0))
    mealEvents.push(meal({ occurredAt: at(day, 11, 40), foodType: 'treat', primaryProtein: 'x' })) // NULL conf
    mealEvents.push(feeding(day, 7, 0))
  }
  const findings = detectPostprandialTiming(input({ symptomEvents, mealEvents }))
  assert.equal(findings.length, 1)
  assert.equal(findings[0].rapidCount, 6, 'NULL-confidence meals anchor the rapid claim')

  // Contrast: if those rapid feedings were ESTIMATED (a guessed time), they cannot anchor
  // the claim — the nearest TIMED-eligible feeding becomes the 5h-earlier one → no rapid.
  const estimated = mealEvents.map((m, idx) =>
    idx % 2 === 0 ? { ...m, occurredAtConfidence: 'estimated' as OccurredAtConfidence } : m,
  )
  assert.equal(
    detectPostprandialTiming(input({ symptomEvents, mealEvents: estimated })).length,
    0,
    'an estimated feeding time cannot anchor the rapid claim',
  )
})

Deno.test('detectPostprandialTiming — §7#7: a re-logged bout (3 rows in 2h) collapses to ONE episode (no inflated count)', () => {
  const symptomEvents: SymptomEvent[] = []
  const mealEvents: MealEvent[] = []
  // 6 rapid bouts (May 22..27); the day-27 bout is logged 3 times within 2h (< the 3h
  // episode gap). If re-logs inflated the count, rapid/total would read 8 — they must read 6.
  for (let i = 0; i < 6; i++) {
    const day = 22 + i
    symptomEvents.push(wVomit(day, 12, 0))
    mealEvents.push(feeding(day, 11, 40))
    mealEvents.push(feeding(day, 7, 0))
  }
  symptomEvents.push(wVomit(27, 12, 50), wVomit(27, 13, 30)) // re-logs of the day-27 bout
  const findings = detectPostprandialTiming(input({ symptomEvents, mealEvents }))
  assert.equal(findings.length, 1)
  assert.equal(findings[0].rapidCount, 6, 're-logs collapse: 6 bouts, not 8')
  assert.equal(findings[0].totalEpisodes, 6)
  assert.equal(findings[0].eligibleCount, 6)
})

Deno.test('detectPostprandialTiming — below the rapid FRACTION floor stays silent (3 rapid of 20 timed is noise)', () => {
  const symptomEvents: SymptomEvent[] = []
  const mealEvents: MealEvent[] = []
  // 20 witnessed eligible episodes, only 3 rapid → fraction 0.15 < 0.25. Feeding rate is
  // low (2/day) so the grazing guard passes; the FRACTION floor is the sole suppressor.
  for (let i = 0; i < 17; i++) {
    const day = 1 + i // May 1..17, slow
    symptomEvents.push(wVomit(day, 12, 0))
    mealEvents.push(feeding(day, 6, 0))
    mealEvents.push(feeding(day, 5, 0))
  }
  for (const day of [25, 26, 27]) {
    symptomEvents.push(wVomit(day, 12, 0))
    mealEvents.push(feeding(day, 11, 40)) // rapid, recent
    mealEvents.push(feeding(day, 5, 0))
  }
  const findings = detectPostprandialTiming(input({ symptomEvents, mealEvents }))
  assert.equal(findings.length, 0)
})

Deno.test('detectPostprandialTiming — no timed feeding in the preceding 24h → episode leaves the denominator', () => {
  // Witnessed rapid-looking episodes but the only feeding is 30h before onset → no feeding
  // in the preceding window → "time since feeding" is undefined → eligible 0 → silent.
  const symptomEvents = [wVomit(24, 12), wVomit(25, 12), wVomit(26, 12)]
  const mealEvents = [feeding(23, 6, 0), feeding(24, 6, 0), feeding(25, 6, 0)] // each 30h before next onset
  // (onset day d at 12:00; nearest feeding day d-1 at 06:00 = 30h earlier → outside 24h)
  const findings = detectPostprandialTiming(input({ symptomEvents, mealEvents }))
  assert.equal(findings.length, 0)
})

Deno.test('detectPostprandialTiming — ADVERSARIAL REGRESSION: a grazer with 3 witnessed vomits near feedings is suppressed (denominator floor, B-078/B-081)', () => {
  // The adversarial-review break: a 20-feeds/day grazer with only 3 witnessed vomits, each
  // ~10 min after a graze. The 2× grazing guard scales with eligibleCount, so at
  // eligibleCount=3 it collapses to the minRapidEpisodes floor and FIRES on a ~7% base-rate
  // coincidence. The minimum-eligible DENOMINATOR floor (6) suppresses it — "3 of 3" is too
  // small a sample to call a pattern.
  const symptomEvents: SymptomEvent[] = []
  const mealEvents: MealEvent[] = []
  for (const day of [25, 26, 27]) {
    symptomEvents.push(wVomit(day, 12, 0))
    mealEvents.push(feeding(day, 11, 50)) // 10 min before onset → rapid
    for (let h = 0; h < 19; h++) mealEvents.push(feeding(day, Math.floor(h / 2), (h % 2) * 30)) // 20 grazes/day
  }
  const findings = detectPostprandialTiming(input({ pet: cat, symptomEvents, mealEvents }))
  assert.equal(findings.length, 0, 'eligibleCount 3 < minEligibleEpisodes 6 → silent')
})

Deno.test('detectPostprandialTiming — the eligible-denominator floor: 5 timeable episodes is too few, 6 fires', () => {
  const build = (n: number) => {
    const symptomEvents: SymptomEvent[] = []
    const mealEvents: MealEvent[] = []
    for (let i = 0; i < n; i++) {
      const day = 22 + i // recent, distinct days
      symptomEvents.push(wVomit(day, 12, 0))
      mealEvents.push(feeding(day, 11, 40)) // 20 min before → rapid
      mealEvents.push(feeding(day, 7, 0)) // a second feeding so the rate isn't degenerate
    }
    return { symptomEvents, mealEvents }
  }
  assert.equal(detectPostprandialTiming(input(build(5))).length, 0, '5 eligible < floor → silent')
  assert.equal(detectPostprandialTiming(input(build(6))).length, 1, '6 eligible == floor → fires')
})

Deno.test('detectPostprandialTiming — within band 2, a correlation leads ⑤ (descriptive lane order, §6)', () => {
  const corr: CorrelationFinding = {
    type: 'food_symptom_correlation',
    priorityClass: 'insight',
    tier: 'early',
    symptomType: 'vomit',
    protein: 'beef',
    proteins: ['beef'],
    jointCandidate: false,
    jointGuidance: null,
    matchedPairs: 4,
    caseExposed: 4,
    controlExposed: 1,
    discordantCaseOnly: 3,
    discordantControlOnly: 0,
    riskDifference: 0.75,
    pValue: 0.06,
    correctedAlpha: 0.01,
    symptomEventCount: 4,
    correlationWindowHours: 12,
    attributionFloor: 'high',
    associationalOnly: true,
  }
  const ranked = rankFindings([ppFinding(), corr], dog)
  assert.equal(ranked[0].finding.type, 'food_symptom_correlation', 'correlation leads the descriptive lane')
  assert.equal(ranked[1].finding.type, 'postprandial_timing')
})

Deno.test('detectPostprandialTiming — ⑤ is an INSIGHT (cap-subject), never above a co-firing safety flag', () => {
  const worsening: SymptomWorseningFinding = {
    type: 'symptom_worsening',
    priorityClass: 'safety',
    symptomType: 'vomit',
    currentCount: 4,
    priorCount: 2,
    currentDays: 4,
    priorDays: 2,
    trigger: 'more_episodes',
    tier: 'firm',
    windowDays: 7,
  }
  const ranked = rankFindings([ppFinding(), worsening], dog)
  assert.equal(ranked[0].finding.priorityClass, 'safety', 'safety always leads')
  assert.equal(ranked[1].finding.type, 'postprandial_timing')
})

Deno.test('detectSignals — end to end: a clean post-prandial pattern surfaces ⑤ as an insight card', () => {
  const { symptomEvents, mealEvents } = ppGolden()
  const ranked = detectSignals(input({ symptomEvents, mealEvents }))
  const pp = ranked.find((r) => r.finding.type === 'postprandial_timing')
  assert.ok(pp, 'the post-prandial card surfaces end to end')
  assert.equal(pp!.finding.priorityClass, 'insight')
})

// ── Detector ⑥: time-of-day clustering (B-079 — descriptive lane Phase 2) ─────
//
// The §7 ⑥ falsification fixtures, pasted as the visible AC for this build step:
//   #1 golden (non-UTC tz, exact local hours) + a DST-crossing variant
//   #2 the REQUIRED uniform-random property test (≥1,000 fixtures fire ≪5%)
//   #3 missing/invalid timezone → silent
//   #4 ⑤ fires for the symptom type → ⑥ suppressed (via detectSignals composition)
//   #5 wrap-around cluster (23:00–03:00) detected correctly
// plus the shared gates: witnessed-confidence eligibility, the minEligibleEpisodes
// denominator floor, episode-collapse, and the cluster-mass / cluster-fraction floors.

const NY = 'America/New_York' // EDT (UTC-4) in May 2026; EST (UTC-5) after Nov 1.

/** A witnessed vomit at an explicit ISO instant (for the DST + property fixtures). */
const wVomitIso = (iso: string): SymptomEvent => ({
  ...symptom('vomit', iso),
  occurredAtConfidence: 'witnessed',
})

/**
 * The ⑥ golden (§7 #1): 8 witnessed vomit episodes in May (NY = EDT, UTC-4), 5 of them in
 * the local 4–8am band (local hours 4,5,6,7,5 → UTC 8,9,10,11,9) and 3 elsewhere (local
 * 13,14,16). eligible 8, cluster 5 in [4,8) → fires; start local hour 4.
 */
function todGolden(): SymptomEvent[] {
  return [
    wVomit(20, 8), // local 4
    wVomit(21, 9), // local 5
    wVomit(22, 10), // local 6
    wVomit(23, 11), // local 7
    wVomit(24, 9), // local 5
    wVomit(25, 17), // local 13
    wVomit(26, 18), // local 14
    wVomit(27, 20), // local 16
  ]
}

const todFinding = (over: Partial<TimeOfDayClusteringFinding> = {}): TimeOfDayClusteringFinding => ({
  type: 'timeofday_clustering',
  priorityClass: 'insight',
  symptomType: 'vomit',
  clusterStartLocalHour: 4,
  clusterWindowHours: 4,
  clusterCount: 5,
  eligibleCount: 8,
  totalEpisodes: 8,
  timezone: NY,
  associationalOnly: true,
  windowDays: 60,
  ...over,
})

Deno.test('detectTimeOfDayClustering — §7#1 golden: 5 of 8 in a local 4–8am band fires with exact local hours (non-UTC tz)', () => {
  const findings = detectTimeOfDayClustering(input({ symptomEvents: todGolden(), timezone: NY }))
  assert.equal(findings.length, 1)
  const f = findings[0]
  assert.equal(f.clusterStartLocalHour, 4, 'cluster window starts at local 4am')
  assert.equal(f.clusterWindowHours, 4)
  assert.equal(f.clusterCount, 5)
  assert.equal(f.eligibleCount, 8)
  assert.equal(f.totalEpisodes, 8)
  assert.equal(f.timezone, NY)
  assert.equal(f.symptomType, 'vomit')
  assert.equal(f.priorityClass, 'insight')
  assert.equal(f.associationalOnly, true)
})

Deno.test('detectTimeOfDayClustering — §7#1 golden: DST-crossing set converts per-instant (a fixed offset would miscount)', () => {
  // 8 witnessed episodes straddling the Nov 1 2026 fall-back. The Oct-31 onset (UTC 08:00,
  // still EDT/-4 → local 4) and the Nov-5 onset (UTC 10:00, now EST/-5 → local 5) only BOTH
  // land in the 4–8am band under per-instant conversion. A naive fixed -4 would push the
  // Nov-10 onset (UTC 12:00) to local 8 (outside the band) → cluster 4, not 5. So a
  // clusterCount of 5 at start 4 is the DST-correctness assertion.
  const symptomEvents = [
    wVomitIso('2026-10-20T09:00:00.000Z'), // EDT → local 5
    wVomitIso('2026-10-28T10:00:00.000Z'), // EDT → local 6
    wVomitIso('2026-10-31T08:00:00.000Z'), // EDT → local 4
    wVomitIso('2026-11-05T10:00:00.000Z'), // EST → local 5  (post-fallback, -5)
    wVomitIso('2026-11-10T12:00:00.000Z'), // EST → local 7
    wVomitIso('2026-10-22T17:00:00.000Z'), // EDT → local 13
    wVomitIso('2026-11-07T20:00:00.000Z'), // EST → local 15
    wVomitIso('2026-11-12T23:00:00.000Z'), // EST → local 18
  ]
  const findings = detectTimeOfDayClustering(
    input({ symptomEvents, timezone: NY, now: '2026-11-15T12:00:00.000Z' }),
  )
  assert.equal(findings.length, 1)
  assert.equal(findings[0].clusterStartLocalHour, 4)
  assert.equal(findings[0].clusterCount, 5)
  assert.equal(findings[0].eligibleCount, 8)
})

Deno.test('detectTimeOfDayClustering — CUL-1230: a seen vomit tied with a found one at the same instant is untimed, in either input order', () => {
  // The golden's first clustered onset (May 20, local 4am) gains a "found it" row at the SAME
  // instant. A window's instant is its latest edge, so the found vomit happened at or before the
  // seen one: the episode opens on it and is untimed. Before the shared order the tie went to
  // input order, so ⑥ timed this episode only when the seen row came first.
  // A sixth clustered onset (May 28, local 6am) keeps the finding firing once the tie is untimed,
  // so the counts are read off a finding rather than off silence.
  const golden = [...todGolden(), wVomit(28, 10)]
  const found: SymptomEvent = { ...symptom('vomit', golden[0].occurredAt), occurredAtConfidence: 'window' }
  const foundFirst = detectTimeOfDayClustering(input({ symptomEvents: [found, ...golden], timezone: NY }))
  const seenFirst = detectTimeOfDayClustering(input({ symptomEvents: [...golden, found], timezone: NY }))
  assert.deepEqual(seenFirst, foundFirst, 'the answer does not depend on which row arrived first')
  assert.equal(foundFirst.length, 1)
  assert.equal(foundFirst[0].totalEpisodes, 9, 'the tie moves no episode count')
  assert.equal(foundFirst[0].eligibleCount, 8, 'the tied episode is not timed')
  assert.equal(foundFirst[0].clusterCount, 5)
})

Deno.test('detectTimeOfDayClustering — §7#3: a MISSING timezone is silent (never guess UTC)', () => {
  assert.equal(detectTimeOfDayClustering(input({ symptomEvents: todGolden() })).length, 0)
})

Deno.test('detectTimeOfDayClustering — §7#3: an INVALID timezone is silent (Intl throws → no false cluster)', () => {
  assert.equal(
    detectTimeOfDayClustering(input({ symptomEvents: todGolden(), timezone: 'Not/AZone' })).length,
    0,
  )
})

Deno.test('detectTimeOfDayClustering — §7#5: a wrap-around cluster (11pm–3am) is detected correctly', () => {
  // 5 episodes in the local 23–03 band (local hours 23,0,1,2,23) + 3 elsewhere. The episodes
  // are placed on non-adjacent UTC days so the 23:00/00:00 pair never collapses (>3h apart).
  // EDT: local h → UTC h+4. local 23 → UTC 03 (next UTC day), local 0 → UTC 04, etc.
  const symptomEvents = [
    wVomitIso('2026-05-21T03:00:00.000Z'), // May20 local 23
    wVomitIso('2026-05-22T04:00:00.000Z'), // May22 local 0
    wVomitIso('2026-05-24T05:00:00.000Z'), // May24 local 1
    wVomitIso('2026-05-26T06:00:00.000Z'), // May26 local 2
    wVomitIso('2026-05-29T03:00:00.000Z'), // May28 local 23
    wVomitIso('2026-05-15T14:00:00.000Z'), // local 10
    wVomitIso('2026-05-17T15:00:00.000Z'), // local 11
    wVomitIso('2026-05-19T16:00:00.000Z'), // local 12
  ]
  const findings = detectTimeOfDayClustering(input({ symptomEvents, timezone: NY }))
  assert.equal(findings.length, 1)
  assert.equal(findings[0].clusterStartLocalHour, 23, 'the winning window wraps from 11pm')
  assert.equal(findings[0].clusterCount, 5)
  assert.equal(findings[0].eligibleCount, 8)
})

Deno.test('detectTimeOfDayClustering — §2 witnessed gate: discovered onsets are excluded from numerator AND denominator (but counted in totalEpisodes)', () => {
  // The golden's 5 cluster episodes are downgraded to discovered (estimated/window/NULL): a
  // discovered onset's time is a guess and can't be placed on the clock → eligible drops to
  // 3 (< floor) → silent, yet totalEpisodes still sees all 8.
  const symptomEvents = [
    cVomit(20, 8, 'estimated'),
    cVomit(21, 9, 'window'),
    cVomit(22, 10, null),
    cVomit(23, 11, 'estimated'),
    cVomit(24, 9, 'window'),
    wVomit(25, 17),
    wVomit(26, 18),
    wVomit(27, 20),
  ]
  assert.equal(detectTimeOfDayClustering(input({ symptomEvents, timezone: NY })).length, 0)
})

Deno.test('detectTimeOfDayClustering — the eligible-denominator floor: 5 timeable episodes is too few, 6 fires', () => {
  // n episodes all at local 5am (UTC 9). The whole set IS the cluster (fraction 1.0), so only
  // the minEligibleEpisodes floor decides: 5 → silent, 6 → fires.
  const build = (n: number) => {
    const out: SymptomEvent[] = []
    for (let i = 0; i < n; i++) out.push(wVomit(20 + i, 9)) // distinct days, local 5
    return out
  }
  assert.equal(detectTimeOfDayClustering(input({ symptomEvents: build(5), timezone: NY })).length, 0)
  assert.equal(detectTimeOfDayClustering(input({ symptomEvents: build(6), timezone: NY })).length, 1)
})

Deno.test('detectTimeOfDayClustering — below the cluster-FRACTION floor stays silent (mass passes, fraction fails)', () => {
  // 9 eligible, 5 in the local 4–8am band (mass 5 ≥ minClusterEpisodes passes) but the other
  // 4 are scattered, so the band holds only 5/9 = 0.556 < minClusterFraction (0.6) → silent.
  // ISOLATES the fraction floor (the mass floor is satisfied).
  const symptomEvents = [
    wVomit(20, 8), // local 4
    wVomit(21, 9), // local 5
    wVomit(22, 10), // local 6
    wVomit(23, 11), // local 7
    wVomit(24, 9), // local 5
    wVomit(25, 16), // local 12  (spread, all midday UTC so consecutive days never collapse)
    wVomit(26, 17), // local 13
    wVomit(27, 20), // local 16
    wVomit(28, 23), // local 19
  ]
  assert.equal(detectTimeOfDayClustering(input({ symptomEvents, timezone: NY })).length, 0)
})

Deno.test('detectTimeOfDayClustering — below the cluster-MASS floor stays silent (fraction passes, mass fails)', () => {
  // 6 eligible, the densest 4h band holds 4 (fraction 4/6 = 0.667 ≥ minClusterFraction passes)
  // but 4 < minClusterEpisodes (5) → silent. ISOLATES the mass floor (the fraction is fine).
  // local hours {4,5,6,7, 15,16}: [4,8)=4, [13,17)=2.
  const symptomEvents = [
    wVomit(20, 8), // local 4
    wVomit(21, 9), // local 5
    wVomit(22, 10), // local 6
    wVomit(23, 11), // local 7
    wVomit(24, 19), // local 15
    wVomit(25, 20), // local 16
  ]
  assert.equal(detectTimeOfDayClustering(input({ symptomEvents, timezone: NY })).length, 0)
})

Deno.test('detectTimeOfDayClustering — tie-break: an all-same-hour cluster reports a band that STARTS on the occupied hour', () => {
  // 6 episodes all at local 7am (UTC 11). Windows [4,8),[5,9),[6,10),[7,11) all catch 6; the
  // occupied-start tie-break picks [7,11) ("between 7am and 11am") over the looser [4,8),
  // tightening the band's leading edge onto where the episodes actually are (adversarial review).
  const symptomEvents = [20, 21, 22, 23, 24, 25].map((d) => wVomit(d, 11)) // local 7
  const findings = detectTimeOfDayClustering(input({ symptomEvents, timezone: NY }))
  assert.equal(findings.length, 1)
  assert.equal(findings[0].clusterStartLocalHour, 7, 'band starts on the occupied hour, not an empty leading hour')
  assert.equal(findings[0].clusterCount, 6)
})

Deno.test('detectTimeOfDayClustering — a re-logged bout (3 rows in 2h) collapses to ONE episode (no inflated cluster)', () => {
  // 6 distinct cluster bouts at local 5am; the day-25 bout is logged 3 times within 2h (< the
  // 3h gap). If re-logs inflated the count, cluster/eligible would read 8 — they must read 6.
  const symptomEvents = [
    wVomit(20, 9),
    wVomit(21, 9),
    wVomit(22, 9),
    wVomit(23, 9),
    wVomit(24, 9),
    wVomit(25, 9, 0),
    wVomit(25, 9, 50), // re-log
    wVomit(25, 10, 30), // re-log
  ]
  const findings = detectTimeOfDayClustering(input({ symptomEvents, timezone: NY }))
  assert.equal(findings.length, 1)
  assert.equal(findings[0].clusterCount, 6, 're-logs collapse: 6 bouts, not 8')
  assert.equal(findings[0].eligibleCount, 6)
  assert.equal(findings[0].totalEpisodes, 6)
})

Deno.test('detectTimeOfDayClustering — §7#4 (Signals v2 / CUL-7): ⑥ SURVIVES when its cluster is mostly DIFFERENT episodes than ⑤ (partial overlap below the threshold)', () => {
  // The ⑤ golden: 12 vomits all at UTC 12:00 → NY 8am, but only the LAST 4 are rapid (a feeding 20
  // min before); the other 8 are 5h post-meal (mid). So ⑥ clusters ALL 12 at 8am, while ⑤ fires on
  // only 4 of them → overlap 4/12 = 0.33, BELOW suppressionOverlapFraction (0.5). Under the shipped
  // blanket rule this dropped ⑥ entirely; the episode-set-aware rule (deep-dive F1) keeps it, because
  // the 8am clock pattern is broader than the 4 meal-adjacent episodes — the exact over-suppression
  // the fix exists to stop. BOTH cards surface.
  const { symptomEvents, mealEvents } = ppGolden()
  assert.equal(
    detectTimeOfDayClustering(input({ symptomEvents, mealEvents, timezone: NY })).length,
    1,
    '⑥ fires standalone on the clustered pattern',
  )
  const ranked = detectSignals(input({ symptomEvents, mealEvents, timezone: NY }))
  assert.ok(ranked.some((r) => r.finding.type === 'postprandial_timing'), '⑤ fires')
  assert.ok(
    ranked.some((r) => r.finding.type === 'timeofday_clustering'),
    '⑥ SURVIVES — its cluster is only 33% ⑤-rapid, below the 0.5 overlap threshold',
  )
})

Deno.test('detectTimeOfDayClustering — §7#4b (Signals v2 / CUL-7): ⑥ IS suppressed when its cluster IS ⑤ (full overlap ≥ threshold)', () => {
  // A TRUE schedule-fed post-prandial vomiter: 8 vomits, each 20 min after the ONLY feeding of the
  // day, ALL at UTC 12:00 → NY 8am. So ⑤'s rapid set == ⑥'s 8am cluster (overlap 8/8 = 1.0). ⑥ is
  // genuinely restating ⑤'s meal-adjacency, so the episode-set-aware rule still drops it — the
  // suppression the fix PRESERVES for the case it was always meant for.
  const symptomEvents: SymptomEvent[] = []
  const mealEvents: MealEvent[] = []
  for (let i = 0; i < 8; i++) {
    const day = 18 + i
    symptomEvents.push(wVomit(day, 12, 0)) // UTC 12:00 → NY 8am
    mealEvents.push(feeding(day, 11, 40)) // 20 min before → rapid; the only feeding that day
  }
  assert.equal(
    detectTimeOfDayClustering(input({ symptomEvents, mealEvents, timezone: NY })).length,
    1,
    '⑥ fires standalone',
  )
  const ranked = detectSignals(input({ symptomEvents, mealEvents, timezone: NY }))
  assert.ok(ranked.some((r) => r.finding.type === 'postprandial_timing'), '⑤ fires')
  assert.ok(
    !ranked.some((r) => r.finding.type === 'timeofday_clustering'),
    '⑥ suppressed — its cluster is 100% ⑤-rapid (it restates ⑤)',
  )
})

Deno.test('detectTimeOfDayClustering — §7#4c (Signals v2 / CUL-7): the RESCUE — a disjoint clock cluster survives a co-firing ⑤ on other episodes', () => {
  // The case the shipped rule broke: ⑤ fires on rapid-after-dinner episodes (NY 6pm), while a
  // SEPARATE clock cluster of non-meal-adjacent episodes sits at NY 6am. The two episode sets are
  // disjoint (overlap 0), so ⑥'s 6am finding is NOT restating ⑤ and must survive — the empty-stomach
  // clock pattern the blanket rule used to hide whenever any ⑤ fired.
  const symptomEvents: SymptomEvent[] = []
  const mealEvents: MealEvent[] = []
  // 8 mid vomits at NY 6am (UTC 10:00), each 3h after a UTC 07:00 feeding → mid (not rapid, not long).
  for (let i = 0; i < 8; i++) {
    const day = 15 + i
    symptomEvents.push(wVomit(day, 10, 0))
    mealEvents.push(feeding(day, 7, 0))
  }
  // 3 rapid vomits at NY 6pm (UTC 22:00), each 20 min after a UTC 21:40 feeding → ⑤'s rapid set.
  for (let i = 0; i < 3; i++) {
    const day = 24 + i
    symptomEvents.push(wVomit(day, 22, 0))
    mealEvents.push(feeding(day, 21, 40))
  }
  const ranked = detectSignals(input({ symptomEvents, mealEvents, timezone: NY }))
  assert.ok(ranked.some((r) => r.finding.type === 'postprandial_timing'), '⑤ fires on the 6pm rapid episodes')
  const tod = ranked.find((r) => r.finding.type === 'timeofday_clustering')
  assert.ok(tod, '⑥ SURVIVES — its 6am cluster is disjoint from ⑤ (0% overlap)')
  assert.equal((tod!.finding as TimeOfDayClusteringFinding).clusterStartLocalHour, 6, 'the surviving cluster is the 6am one')
})

Deno.test('detectTimeOfDayClustering — ⑥ surfaces via detectSignals when ⑤ does NOT fire (no meals → no post-prandial)', () => {
  // A NOT-meal-adjacent early-morning cluster (no feedings at all → ⑤ silent) is exactly ⑥'s
  // clinical value. It surfaces as a band-2 insight.
  const ranked = detectSignals(input({ symptomEvents: todGolden(), timezone: NY }))
  const tod = ranked.find((r) => r.finding.type === 'timeofday_clustering')
  assert.ok(tod, '⑥ surfaces end to end when ⑤ is silent')
  assert.equal(tod!.finding.priorityClass, 'insight')
})

Deno.test('detectTimeOfDayClustering — §7#2 PROPERTY TEST: ≥1,000 uniform-random onset fixtures fire ≪5%', () => {
  // The 24 sliding window positions are an implicit multiple-comparison; this is the required
  // falsification that the conservative floors keep the CHANCE fire rate well under 5%. Seeded
  // RNG so the result is deterministic. Each fixture: n∈[6,10] witnessed episodes on distinct
  // recent days (so no episode-collapse confounds), each at a uniform-random local time.
  const rng = mulberry32(0x9e3779b9)
  const nowMs = Date.parse(NOW)
  const DAY_MS = 86_400_000
  // 4000 trials per n so the per-n slice (below) is a stable estimate, not noise.
  const PER_N = 4000
  let fires = 0
  let total = 0
  const perN: Record<number, { fires: number; total: number }> = {}
  for (let n = 6; n <= 10; n++) {
    perN[n] = { fires: 0, total: 0 }
    for (let t = 0; t < PER_N; t++) {
      const days = new Set<number>()
      while (days.size < n) days.add(1 + Math.floor(rng() * 50)) // n distinct day offsets in 1..50
      const symptomEvents: SymptomEvent[] = []
      for (const d of days) {
        const ms = nowMs - d * DAY_MS + Math.floor(rng() * DAY_MS) // uniform within the day
        symptomEvents.push(wVomitIso(new Date(ms).toISOString()))
      }
      const fired = detectTimeOfDayClustering(input({ symptomEvents, timezone: NY })).length > 0
      perN[n].total++
      total++
      if (fired) {
        perN[n].fires++
        fires++
      }
    }
  }
  const pooledRate = fires / total
  // (1) The spec's §7 AC: the POOLED n=6..10 rate is ≪5%. Measured ~3.6% with the calibrated
  // floors (minClusterEpisodes 5 + minClusterFraction 0.6); the spec's listed 4/0.5 defaults
  // fire at ~21.6% here (see the DEFAULT_CONFIG.timeofday calibration note). Seed is fixed →
  // deterministic; the 4.5% bar is a guard with margin.
  assert.ok(pooledRate < 0.045, `pooled uniform-random fire rate ${(pooledRate * 100).toFixed(2)}% must be ≪5%`)
  // (2) Make the per-n residual VISIBLE, not hidden by pooling (adversarial review, B-083):
  // n=8 is the worst slice (~7.4%) because "5 of 8" (0.625) is exactly the golden — an
  // INTRINSIC residual the floors cannot remove without killing the golden. Assert each slice
  // stays under a tracked ceiling so a regression that worsens it is caught; the n=8 bound is
  // deliberately above 7.4%. (Accepted for v1: descriptive, never-reassure card — see config.)
  for (let n = 6; n <= 10; n++) {
    const r = perN[n].fires / perN[n].total
    const ceiling = n === 8 ? 0.1 : 0.05
    assert.ok(
      r < ceiling,
      `n=${n} uniform-random fire rate ${(r * 100).toFixed(2)}% exceeded its tracked ceiling ${ceiling}`,
    )
  }
})

// Deterministic mulberry32 PRNG — keeps the property test reproducible across runs.
function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let x = Math.imul(a ^ (a >>> 15), 1 | a)
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296
  }
}

// ── Detector L1: empty-stomach timing (Signals v2 / B-755 / CUL-7 — the ⑤ mirror) ─────
//
// Fixtures build a TWICE-DAILY-fed cat (the adversarial schedule): feedings at 02:00 and 14:00 UTC
// each day → 12h inter-meal gaps, so the schedule's ≥6h "empty stomach" base rate is exactly 0.5.
// A vomit at 13:00 is 11h after the 02:00 feeding (the 14:00 one is later) → LONG; a vomit at 05:00
// is 3h after the 02:00 feeding → MID. The guard requires the long count to clear 1.7× the
// schedule's expected long count, so a twice-daily cat must be DISPROPORTIONATELY empty-stomach.

function twiceDailyMeals(fromDay: number, toDay: number): MealEvent[] {
  const meals: MealEvent[] = []
  for (let d = fromDay; d <= toDay; d++) {
    meals.push(feeding(d, 2, 0))
    meals.push(feeding(d, 14, 0))
  }
  return meals
}
const longVomit = (day: number): SymptomEvent => wVomit(day, 13, 0) // 11h after 02:00 → LONG
const midVomit = (day: number): SymptomEvent => wVomit(day, 5, 0) // 3h after 02:00 → MID

Deno.test('detectEmptyStomachTiming — golden: 7 long of 8 timed on a twice-daily cat → fires with exact counts + clock evidence', () => {
  const symptomEvents = [
    midVomit(17), // earliest eligible episode is MID, so the last two eligible are both LONG
    longVomit(18), longVomit(19), longVomit(20), longVomit(21), longVomit(22), longVomit(23), longVomit(24),
  ]
  const mealEvents = twiceDailyMeals(10, 27)
  const findings = detectEmptyStomachTiming(input({ symptomEvents, mealEvents, timezone: NY }))
  assert.equal(findings.length, 1)
  const f = findings[0]
  assert.equal(f.longCount, 7)
  assert.equal(f.eligibleCount, 8)
  assert.deepEqual(f.bandCounts, { rapid: 0, mid: 1, long: 7 })
  assert.equal(f.totalEpisodes, 8)
  assert.equal(f.longGapHours, 6)
  assert.equal(f.medianHoursSinceFeeding, 11, 'the observed median gap — 13:00 minus 02:00')
  assert.equal(f.lastTwoEligibleLong, true, 'the two most-recent eligible episodes are both long')
  assert.equal(f.symptomType, 'vomit')
  assert.equal(f.priorityClass, 'insight')
  assert.equal(f.associationalOnly, true)
  // Clock composition (§2 L1 — EVIDENCE, not a fire gate): the 7 long episodes at 13:00 UTC → 9am NY.
  assert.equal(f.clockCount, 7)
  assert.equal(f.clockBand?.startLocalHour, 9)
  assert.equal(f.clockBand?.windowHours, 4)
})

Deno.test('detectEmptyStomachTiming — the eligible-denominator floor: 5 long episodes is too few, 6 fires', () => {
  const meals = twiceDailyMeals(10, 27)
  const five = [longVomit(19), longVomit(20), longVomit(21), longVomit(22), longVomit(23)]
  assert.equal(detectEmptyStomachTiming(input({ symptomEvents: five, mealEvents: meals })).length, 0)
  const six = [...five, longVomit(18)]
  assert.equal(detectEmptyStomachTiming(input({ symptomEvents: six, mealEvents: meals })).length, 1)
})

Deno.test('detectEmptyStomachTiming — the EMPTY-STOMACH GUARD: a twice-daily cat whose long fraction only matches its schedule stays silent (8 long of 12 clears the fraction floor, not the guard)', () => {
  // eligible 12, long 8 → fraction 0.67 ≥ 0.6 (clears the fraction floor), BUT expectedLong =
  // 12 × 0.5 = 6 and the guard threshold is 1.7 × 6 = 10.2, so 8 < 10.2 → SILENT. A twice-daily
  // feeder is ≥6h post-meal ~half the day, so 8 of 12 is barely above chance — not a real pattern.
  const meals = twiceDailyMeals(5, 27)
  const symptomEvents = [
    longVomit(8), longVomit(10), longVomit(12), longVomit(14), longVomit(16), longVomit(18), longVomit(20), longVomit(22),
    midVomit(9), midVomit(11), midVomit(13), midVomit(15),
  ]
  assert.equal(detectEmptyStomachTiming(input({ symptomEvents, mealEvents: meals })).length, 0)
})

Deno.test('detectEmptyStomachTiming — a DISCOVERED long-looking onset is excluded from numerator AND denominator (counted in totalEpisodes)', () => {
  const meals = twiceDailyMeals(10, 27)
  const witnessed = [longVomit(18), longVomit(19), longVomit(20), longVomit(21), longVomit(22), longVomit(23)]
  // 3 extra long-LOOKING episodes, but DISCOVERED — a found vomit can never be "11h after eating".
  const discovered = [cVomit(15, 13, 'estimated'), cVomit(16, 13, 'window'), cVomit(17, 13, null)]
  const f = detectEmptyStomachTiming(input({ symptomEvents: [...witnessed, ...discovered], mealEvents: meals }))
  assert.equal(f.length, 1)
  assert.equal(f[0].longCount, 6, 'discovered onsets excluded from the numerator')
  assert.equal(f[0].eligibleCount, 6, 'and from the denominator')
  assert.equal(f[0].totalEpisodes, 9, 'but counted in the of-N-total honesty context')
})

Deno.test('detectEmptyStomachTiming — episodes under an active free_choice bowl are ineligible (free-feeding exclusion)', () => {
  const meals = twiceDailyMeals(10, 27)
  const symptomEvents = [longVomit(18), longVomit(19), longVomit(20), longVomit(21), longVomit(22), longVomit(23)]
  const f = detectEmptyStomachTiming(
    input({ symptomEvents, mealEvents: meals, feedingArrangements: [arrangement('x', '2026-05-01', null, 'high')] }),
  )
  assert.equal(f.length, 0)
})

Deno.test('detectEmptyStomachTiming — the recency floor: long episodes all >14 days old stay silent', () => {
  // 6 long episodes on May 1..6 — above the eligible floor and disproportionate, but all >14 days
  // before NOW (May 30). Recency suppresses.
  const meals = twiceDailyMeals(1, 27)
  const symptomEvents = [longVomit(1), longVomit(2), longVomit(3), longVomit(4), longVomit(5), longVomit(6)]
  assert.equal(detectEmptyStomachTiming(input({ symptomEvents, mealEvents: meals })).length, 0)
})

Deno.test('detectEmptyStomachTiming — no timezone → L1 still fires (clock evidence absent, never a fire gate)', () => {
  const symptomEvents = [midVomit(17), longVomit(18), longVomit(19), longVomit(20), longVomit(21), longVomit(22), longVomit(23), longVomit(24)]
  const meals = twiceDailyMeals(10, 27)
  const f = detectEmptyStomachTiming(input({ symptomEvents, mealEvents: meals })) // NO timezone
  assert.equal(f.length, 1, 'fires on the fraction regardless of the clock')
  assert.equal(f[0].clockBand, undefined)
  assert.equal(f[0].clockCount, undefined)
})

Deno.test('poissonBinomialUpperTailProbability — reduces to the binomial for equal p, matches textbook values, endpoints, monotonicity, and the heterogeneous break (L1 base-rate gate)', () => {
  const approx = (a: number, b: number, msg: string) => assert.ok(Math.abs(a - b) < 1e-9, `${msg}: ${a} vs ${b}`)
  // A reference one-sample binomial upper tail, computed independently of the DP under test.
  const binomUpper = (k: number, n: number, p: number): number => {
    if (k <= 0) return 1
    if (k > n) return 0
    let choose = 1
    let tail = 0
    for (let i = 0; i < k; i++) choose = (choose * (n - i)) / (i + 1) // C(n, k)
    for (let i = k; i <= n; i++) {
      tail += choose * Math.pow(p, i) * Math.pow(1 - p, n - i)
      choose = (choose * (n - i)) / (i + 1) // C(n, i) → C(n, i+1)
    }
    return tail
  }
  const rep = (p: number, n: number) => Array(n).fill(p)
  // Endpoints.
  assert.equal(poissonBinomialUpperTailProbability(rep(0.3, 10), 0), 1, 'P(X≥0) = 1')
  assert.equal(poissonBinomialUpperTailProbability(rep(0.3, 10), 11), 0, 'P(X>n) = 0')
  assert.equal(poissonBinomialUpperTailProbability(rep(0, 10), 1), 0, 'all p=0 → all mass at 0, P(X≥1)=0')
  assert.equal(poissonBinomialUpperTailProbability(rep(1, 10), 10), 1, 'all p=1 → all mass at n')
  assert.equal(poissonBinomialUpperTailProbability([], 0), 1, 'empty set: P(X≥0)=1')
  // A non-finite pᵢ maps to 1 (fail-safe / conservative), NEVER 0 — a garbage rate must not deflate the
  // expected count and manufacture a fire (adversarial review round 3, finding #4).
  assert.equal(
    poissonBinomialUpperTailProbability([NaN, Infinity, 0.5], 2),
    poissonBinomialUpperTailProbability([1, 1, 0.5], 2),
    'non-finite p → 1 (fail-safe), not 0',
  )
  // REDUCES TO THE BINOMIAL when every pᵢ is equal (the property the round-3 rework must preserve).
  for (const [p, n] of [[0.25, 8], [0.5, 8], [0.6, 10], [0.75, 12]] as const) {
    for (let k = 0; k <= n; k++) {
      approx(poissonBinomialUpperTailProbability(rep(p, n), k), binomUpper(k, n, p), `PB==binom p=${p} n=${n} k=${k}`)
    }
  }
  // Exact textbook values (equal-p specializations kept as named goldens).
  approx(poissonBinomialUpperTailProbability(rep(0.5, 6), 6), 1 / 64, 'P(X≥6 | 6×0.5)') // 0.015625
  approx(poissonBinomialUpperTailProbability(rep(0.75, 12), 12), Math.pow(0.75, 12), 'P(X≥12 | 12×0.75)') // ~0.0317
  approx(poissonBinomialUpperTailProbability(rep(0.5, 8), 7), 9 / 256, 'P(X≥7 | 8×0.5)') // 0.035 — twice-daily 7/8 golden
  // HETEROGENEOUS: a hand-computable two-value case. Six p=0.5 + one p=1 ⇒ X = 1 + Binom(6,0.5),
  // so P(X≥7) = P(Binom(6,0.5)≥6) = 1/64, and P(X≥4) = P(Binom(6,0.5)≥3) = 42/64.
  approx(poissonBinomialUpperTailProbability([...rep(0.5, 6), 1], 7), 1 / 64, 'mixed 6×0.5+1: P(X≥7)')
  approx(poissonBinomialUpperTailProbability([...rep(0.5, 6), 1], 4), 42 / 64, 'mixed 6×0.5+1: P(X≥4)')
  // THE ROUND-2 REVIEW BREAK, pinned: six once-daily episodes (p=0.75) + one old thrice-daily one
  // (p=0.25), SIX of the seven long. A single windowed base rate, dragged toward the sparse regime by
  // the outlier, would treat these as one low rate and fire; the per-episode PB keeps each episode's own
  // schedule — P(X≥6) ≈ 0.267, well above alpha, so the guard does NOT fire. (At the extreme all-seven-
  // long it is 0.75⁶·0.25 ≈ 0.0445, right at the boundary — the fraction floor + minLongGapEpisodes
  // still leave that to the seeded sweep, which is why the mixed-history sweep below is the real lock.)
  approx(poissonBinomialUpperTailProbability([...rep(0.75, 6), 0.25], 6), 0.266967773437500, 'mixed 6×0.75+0.25: P(X≥6)')
  assert.ok(
    poissonBinomialUpperTailProbability([...rep(0.75, 6), 0.25], 6) > 0.05,
    '6-of-7 long under 6×0.75 + 0.25 is NOT distinctive under the per-episode PB (the old windowed guard fired here)',
  )
  // A whole-tail sum equals 1 (X≥0), and P(X≥k) is non-increasing in k under heterogeneous p.
  const mixed = [0.2, 0.4, 0.5, 0.6, 0.75, 0.8, 0.9, 0.3]
  approx(poissonBinomialUpperTailProbability(mixed, 0), 1, 'full lower endpoint is 1')
  let prev = 1
  for (let k = 0; k <= mixed.length; k++) {
    const p = poissonBinomialUpperTailProbability(mixed, k)
    assert.ok(p <= prev + 1e-12, `monotone non-increasing at k=${k}`)
    prev = p
  }
  // The once-daily reality the gate encodes: at base 0.75, an 8/8 long run is NOT significant (~0.10),
  // a 12/12 run IS (~0.032) — which is why once-daily needs more evidence than thrice-daily.
  assert.ok(poissonBinomialUpperTailProbability(rep(0.75, 8), 8) > 0.05, 'once-daily 8/8 is not distinctive')
  assert.ok(poissonBinomialUpperTailProbability(rep(0.75, 12), 12) < 0.05, 'once-daily 12/12 is')
})

// ── L1 §PROPERTY SWEEP + §RECALL (Signals v2 / CUL-7 — the REQUIRED CI calibration gate) ────────
//
// The seeded falsification that the guard (a PER-EPISODE local long base rate + a POISSON-BINOMIAL
// upper-tail test at baseRateAlpha) keeps the CHANCE fire rate ≪5% on NULL models AND still fires on
// true positives. The ≥6h bucket has a large schedule-dependent base rate (~0.5 twice-daily, ~0.75
// once-daily), so a fraction floor alone cannot separate signal from schedule — the base-rate test is
// what does it. THREE CUL-7 reviews broke earlier guards, and all three breaks are regression-locked
// here:
//   • NON-STATIONARY schedules (a real feeding change, or logging fatigue where only the AM feed is
//     logged recently) fired the FIRST (multiplicative) guard at ~81% on pure noise — because it read
//     one base rate off the dense historical regime. The regime-change + logging-fatigue nulls assert it.
//   • The first ratio guard was UNSATISFIABLE above base ~0.588, so a once-daily-fed cat (the classic
//     empty-stomach case) could not fire even at 100% long. The §RECALL test asserts it now fires.
//   • A single windowed base rate + a one-sample binomial (the SECOND guard) fired 24–40% once ONE OLD
//     OUTLIER episode dragged the window's base rate off the recent regime — a chronic vomiter always
//     has such an outlier. The MIXED-HISTORY null below (recent noise cluster + an old outlier episode,
//     swept across outlier positions) is that regression lock; per-episode rates fix it by construction.
// Deterministic (seeded). The Poisson-binomial self-calibrates the null to ≤ baseRateAlpha at any MIX of
// schedules, so the per-n ceilings are uniform (no intrinsic-residual carve-out is needed).

const L1_HOUR = 3_600_000
const L1_DAY = 86_400_000
const L1_NOW_MS = Date.parse(NOW)

/** Feed on `scheduleHours` (UTC hours-of-day) every day across the 60-day window (stationary). Base
 *  rate is timezone-independent (L1 does not use tz to fire), so UTC feeding hours are the honest
 *  schedule. `recentHours` (optional) replaces the schedule for the recent `recentDays` days — a
 *  NON-STATIONARY regime change. */
function scheduleMeals(scheduleHours: number[], recentHours?: number[], recentDays = 14): MealEvent[] {
  const meals: MealEvent[] = []
  for (let d = 1; d <= 60; d++) {
    const hrs = recentHours && d < recentDays ? recentHours : scheduleHours
    for (const h of hrs) {
      // NOW is at 12:00, so anchor `h` to that day's MIDNIGHT (−(12−h)h) — a clock hour, matching
      // longAtHour below. (The nulls only depend on inter-meal GAPS, so the phase never mattered
      // there; the recall fixtures place vomits at specific clock hours and do depend on it.)
      meals.push(
        meal({
          occurredAt: new Date(L1_NOW_MS - d * L1_DAY - (12 - h) * L1_HOUR).toISOString(),
          foodType: 'meal',
          primaryProtein: 'x',
        }),
      )
    }
  }
  return meals
}
/** n witnessed vomits on distinct days at uniform-random times (or Poisson inter-arrival). `recentOnly`
 *  confines them to the last 14 days — the regime the non-stationary nulls' recent schedule governs.
 *  `outlierDay` (optional) appends ONE extra old vomit at that day-offset — the round-2 break's shape:
 *  a recent noise cluster plus a single old eligible episode sitting in a DIFFERENT feeding regime. */
function randomNullVomits(
  rng: () => number,
  n: number,
  poisson: boolean,
  recentOnly = false,
  outlierDay?: number,
): SymptomEvent[] {
  const out: SymptomEvent[] = []
  const span = recentOnly ? 14 : 50
  if (poisson) {
    let t = L1_NOW_MS - 55 * L1_DAY
    const meanGap = (50 * L1_DAY) / (n + 2)
    while (out.length < n && t < L1_NOW_MS) {
      t += -Math.log(1 - rng()) * meanGap
      if (t < L1_NOW_MS) out.push(wVomitIso(new Date(t).toISOString()))
    }
    while (out.length < n) {
      out.push(wVomitIso(new Date(L1_NOW_MS - (1 + Math.floor(rng() * span)) * L1_DAY - Math.floor(rng() * L1_DAY)).toISOString()))
    }
  } else {
    const days = new Set<number>()
    while (days.size < n) days.add(1 + Math.floor(rng() * span))
    for (const d of days) {
      out.push(wVomitIso(new Date(L1_NOW_MS - d * L1_DAY - Math.floor(rng() * L1_DAY)).toISOString()))
    }
  }
  if (outlierDay != null) {
    out.push(wVomitIso(new Date(L1_NOW_MS - outlierDay * L1_DAY - Math.floor(rng() * L1_DAY)).toISOString()))
  }
  return out
}

Deno.test('detectEmptyStomachTiming — §PROPERTY SWEEP: random onsets fire ≤ α on stationary, non-stationary AND mixed-history null schedules (exact-test calibration to n=14)', () => {
  // `maxN` — stationary schedules sweep to n=14 (the high-n CALIBRATION concern: an EXACT test's null
  // fire rate legitimately RISES toward α as n grows — adversarial review round 3, finding #3, measured
  // a ~4.67% peak at twice-daily n=13, never past α through n=20 — so asserting past n=10 keeps a
  // future high-n regression from landing silently above the tested band). The `recentOnly`/mixed
  // models stay at n≤10: their `span=14` distinct-day draw degenerates as n→14, and their remit is
  // FP-ROBUSTNESS (the outlier/regime break), fully exercised at n=6..10.
  const NULLS: { name: string; meals: MealEvent[]; poisson: boolean; recentOnly: boolean; outlierDay?: number; maxN?: number }[] = [
    { name: 'once-daily(base~0.75)', meals: scheduleMeals([8]), poisson: false, recentOnly: false, maxN: 14 },
    { name: 'twice-daily(base~0.5)', meals: scheduleMeals([8, 20]), poisson: false, recentOnly: false, maxN: 14 },
    { name: 'thrice-daily(base~0.25)', meals: scheduleMeals([7, 15, 23]), poisson: false, recentOnly: false, maxN: 14 },
    { name: 'grazing(8/day)', meals: scheduleMeals([0, 3, 6, 9, 12, 15, 18, 21]), poisson: false, recentOnly: false, maxN: 14 },
    { name: 'twice-daily-poisson', meals: scheduleMeals([8, 20]), poisson: true, recentOnly: false, maxN: 14 },
    // NON-STATIONARY (the FIRST guard fired ~81% here) — recent vomits against a recently-changed schedule.
    { name: 'regime 3x->1x recent', meals: scheduleMeals([7, 15, 23], [8]), poisson: false, recentOnly: true },
    { name: 'regime 2x->1x recent', meals: scheduleMeals([8, 20], [8]), poisson: false, recentOnly: true },
    // Logging fatigue: fed 2x/day but only the 08:00 feed is logged in the recent regime.
    { name: 'logging-fatigue', meals: scheduleMeals([8, 20], [8]), poisson: false, recentOnly: true },
    // MIXED-HISTORY (the round-2 break: the SECOND guard fired 24–40% here) — a recent once-daily noise
    // cluster PLUS a single old episode sitting in the thrice-daily regime. A single windowed base rate
    // is dragged off the recent regime by the outlier; the per-episode PB keeps each episode's own rate.
    // Swept across outlier positions because the break's severity was position-dependent for the old guard.
    { name: 'mixed-history outlier@30', meals: scheduleMeals([7, 15, 23], [8]), poisson: false, recentOnly: true, outlierDay: 30 },
    { name: 'mixed-history outlier@45', meals: scheduleMeals([7, 15, 23], [8]), poisson: false, recentOnly: true, outlierDay: 45 },
    { name: 'mixed-history outlier@58', meals: scheduleMeals([7, 15, 23], [8]), poisson: false, recentOnly: true, outlierDay: 58 },
    // Regime 2x->1x with an old outlier — the same break at a smaller regime jump.
    { name: 'mixed-history 2x->1x outlier@45', meals: scheduleMeals([8, 20], [8]), poisson: false, recentOnly: true, outlierDay: 45 },
  ]
  // The Poisson-binomial is EXACT, so the null fire rate is calibrated to ≈ α (0.05), NOT ≪ α — being
  // well under α at small n is discreteness, not extra conservatism (finding #3). PER_N_CEIL is α plus
  // headroom for the seeded estimate (the peak true rate is ~4.67% at n=13); POOLED stays low because
  // the low-n cells dominate. Deterministic (seeded), so a passing run stays passing.
  const POOLED_CEIL = 0.035
  const PER_N_CEIL = 0.065
  const TRIALS = 2000
  for (const nm of NULLS) {
    const rng = mulberry32(
      0x5eed ^ (nm.poisson ? 0x111 : 0) ^ (nm.recentOnly ? 0x222 : 0) ^ ((nm.outlierDay ?? 0) * 0x333) ^ (nm.name.length * 71),
    )
    let fires = 0
    let total = 0
    let worstN = 0
    for (let n = 6; n <= (nm.maxN ?? 10); n++) {
      let perFires = 0
      for (let t = 0; t < TRIALS; t++) {
        if (detectEmptyStomachTiming(input({ symptomEvents: randomNullVomits(rng, n, nm.poisson, nm.recentOnly, nm.outlierDay), mealEvents: nm.meals })).length > 0) {
          perFires++
        }
      }
      const r = perFires / TRIALS
      fires += perFires
      total += TRIALS
      worstN = Math.max(worstN, r)
      assert.ok(r < PER_N_CEIL, `${nm.name} n=${n} fire rate ${(r * 100).toFixed(2)}% exceeded the ${PER_N_CEIL * 100}% per-n ceiling`)
    }
    const pooled = fires / total
    console.log(`L1 null-model ${nm.name}: pooled ${(pooled * 100).toFixed(2)}% (worst-n ${(worstN * 100).toFixed(2)}%, ${fires}/${total})`)
    assert.ok(pooled < POOLED_CEIL, `${nm.name} pooled fire rate ${(pooled * 100).toFixed(2)}% must be < ${POOLED_CEIL * 100}%`)
  }
})

// A witnessed vomit at UTC `hour` on the (2+i)-th most recent day — distinct days, so nothing collapses.
function longAtHour(hour: number, i: number): SymptomEvent {
  return wVomitIso(new Date(L1_NOW_MS - (2 + i) * L1_DAY - (12 - hour) * L1_HOUR).toISOString())
}

Deno.test('detectEmptyStomachTiming — §RECALL: true-positive empty-stomach cats FIRE, including the once-daily case the old guard could never fire', () => {
  // ONCE-DAILY (base ~0.75): fed only at 08:00; 12 vomits at 05:00 (21h after the previous feed → long).
  // The earlier multiplicative guard's threshold exceeded the episode count for any base ≥ ~0.588, so
  // this could not fire at ANY long fraction; the exact binomial fires it (P(X≥12|12,0.75) ≈ 0.032).
  const onceMeals = scheduleMeals([8])
  const onceVomits = Array.from({ length: 12 }, (_v, i) => longAtHour(5, i))
  const onceFires = detectEmptyStomachTiming(input({ symptomEvents: onceVomits, mealEvents: onceMeals }))
  assert.equal(onceFires.length, 1, 'a once-daily cat with 12 empty-stomach vomits fires')
  assert.equal(onceFires[0].longCount, 12)

  // THRICE-DAILY (base ~0.25): fed 07:00/15:00/23:00; 7 long at 06:00 (7h after 23:00 → long) + 3 mid.
  const thriceMeals = scheduleMeals([7, 15, 23])
  const thriceVomits = [
    ...Array.from({ length: 7 }, (_v, i) => longAtHour(6, i)),
    ...Array.from({ length: 3 }, (_v, i) => longAtHour(9, 7 + i)), // 09:00 → 2h after 07:00 → mid
  ]
  const thriceFires = detectEmptyStomachTiming(input({ symptomEvents: thriceVomits, mealEvents: thriceMeals }))
  assert.equal(thriceFires.length, 1, 'a thrice-daily cat with 7 of 10 empty-stomach fires')
  assert.equal(thriceFires[0].longCount, 7)
})

Deno.test('detectTimeOfDayClustering — §7#4d (Signals v2 / CUL-7, review finding ③): ⑥ is suppressed when its cluster IS L1\'s long episodes', () => {
  // A once-daily-fed cat whose 12 empty-stomach vomits all land at the SAME clock (05:00 UTC → NY
  // 01:00): L1 fires (12/12 long) AND ⑥ clusters at 01:00 on the SAME episodes. L1 already carries that
  // clock band as evidence (clockBand), so a standalone ⑥ duplicates it — the D1 "duplicate cards" gap.
  // The suppression now measures overlap against the WHOLE timing lane (⑤-rapid ∪ L1-long), so ⑥ drops.
  const meals = scheduleMeals([8])
  const symptomEvents = Array.from({ length: 12 }, (_v, i) => longAtHour(5, i))
  assert.equal(detectEmptyStomachTiming(input({ symptomEvents, mealEvents: meals })).length, 1, 'L1 fires standalone')
  assert.equal(
    detectTimeOfDayClustering(input({ symptomEvents, mealEvents: meals, timezone: NY })).length,
    1,
    '⑥ fires standalone (before composition)',
  )
  const ranked = detectSignals(input({ symptomEvents, mealEvents: meals, timezone: NY }))
  assert.ok(ranked.some((r) => r.finding.type === 'empty_stomach_timing'), 'L1 survives')
  assert.ok(
    !ranked.some((r) => r.finding.type === 'timeofday_clustering'),
    '⑥ suppressed — it duplicates L1\'s clock band (overlap with the long episodes = 1.0)',
  )
})

// ── timing_story composition (Signals v2 / CUL-7 — the ⑤ + L1 merge) ─────────────────

Deno.test('detectSignals — timing_story: same-symptom ⑤ AND L1 both fire → ONE merged card carrying both phenotypes', () => {
  // A cat fed thrice daily (01:00 / 09:00 / 17:00 → 8h gaps, long base rate ~0.25) with BOTH
  // phenotypes: rapid-after-eating episodes AND empty-stomach episodes, on distinct days. The lower
  // base rate leaves room for ⑤ (needs ≥25% rapid) and L1 (needs ≥60% long + the guard) to co-fire.
  const meals: MealEvent[] = []
  for (let d = 5; d <= 27; d++) {
    meals.push(feeding(d, 1, 0))
    meals.push(feeding(d, 9, 0))
    meals.push(feeding(d, 17, 0))
  }
  // On this schedule (feedings 01:00 / 09:00 / 17:00): 09:20 is 20 min after 09:00 → RAPID; 08:00 is
  // 7h after 01:00 (the 09:00 feeding is later) → LONG; 04:00 is 3h after 01:00 → MID. Distinct days,
  // so nothing collapses.
  const symptomEvents = [
    wVomit(15, 9, 20), wVomit(16, 9, 20), wVomit(17, 9, 20), // RAPID
    wVomit(18, 8, 0), wVomit(19, 8, 0), wVomit(20, 8, 0), wVomit(21, 8, 0), wVomit(22, 8, 0), wVomit(23, 8, 0), // LONG
    wVomit(24, 4, 0), // MID
  ]
  const ranked = detectSignals(input({ symptomEvents, mealEvents: meals, timezone: NY }))
  const story = ranked.find((r) => r.finding.type === 'timing_story')
  assert.ok(story, 'a merged timing_story surfaces')
  const f = story!.finding as TimingStoryFinding
  assert.equal(f.rapid.count, 3, 'the rapid phenotype')
  assert.equal(f.long.count, 6, 'the empty-stomach phenotype')
  assert.equal(f.eligibleCount, 10, 'ONE shared eligible denominator')
  assert.deepEqual(f.bandCounts, { rapid: 3, mid: 1, long: 6 })
  assert.equal(f.rapidWindowMinutes, 30)
  assert.equal(f.longGapHours, 6)
  // The lone parts are GONE — only the merged card remains for the symptom.
  assert.ok(!ranked.some((r) => r.finding.type === 'postprandial_timing'), '⑤ was merged, not duplicated')
  assert.ok(!ranked.some((r) => r.finding.type === 'empty_stomach_timing'), 'L1 was merged, not duplicated')
})

Deno.test('detectSignals — a lone ⑤ (no empty-stomach episodes) stays postprandial_timing, never a timing_story', () => {
  const { symptomEvents, mealEvents } = ppGolden() // 4 rapid + 8 mid, 0 long → only ⑤ fires
  const ranked = detectSignals(input({ symptomEvents, mealEvents }))
  assert.ok(ranked.some((r) => r.finding.type === 'postprandial_timing'), '⑤ stays itself')
  assert.ok(!ranked.some((r) => r.finding.type === 'timing_story'), 'no merge without L1')
})

Deno.test('detectSignals — a lone L1 (no rapid episodes) stays empty_stomach_timing, never a timing_story', () => {
  const symptomEvents = [midVomit(17), longVomit(18), longVomit(19), longVomit(20), longVomit(21), longVomit(22), longVomit(23), longVomit(24)]
  const ranked = detectSignals(input({ symptomEvents, mealEvents: twiceDailyMeals(10, 27) }))
  assert.ok(ranked.some((r) => r.finding.type === 'empty_stomach_timing'), 'L1 stays itself')
  assert.ok(!ranked.some((r) => r.finding.type === 'timing_story'), 'no merge without ⑤')
})

// The pre-v2 composition path (detectSignals' old `composeV2:false` arg, the generate-report fork)
// was removed in CUL-564: the vet report adopted the v2 finding types (renders timing_story +
// empty_stomach_timing, drops L2/L4), so every caller now takes the one v2 composition. The report's
// adoption + drop is covered in generate-report/report.test.ts + render.test.ts; the v2 composition
// behaviour these tests used to compare against is covered by the timing_story / L1 tests above.

// ── Composition & ranking (§5) ───────────────────────────────────────────────

const reflectionFinding = (over: Partial<ReflectionFinding> = {}): ReflectionFinding => ({
  type: 'reflection',
  priorityClass: 'insight',
  symptomType: 'vomit',
  currentCount: 4,
  priorCount: 4,
  direction: 'flat',
  windowDays: 7,
  ...over,
})

// ── Detector: per-incident visual red flag (B-340) ──────────────────────────

Deno.test('deriveIncidentFlags — present-only: only fresh_red/coffee_ground → blood, only yes → foreign', () => {
  // blood: PRESENT values escalate.
  assert.deepEqual(deriveIncidentFlags(incidentAnalysis({ bloodPresent: 'fresh_red' })), ['blood'])
  assert.deepEqual(deriveIncidentFlags(incidentAnalysis({ bloodPresent: 'coffee_ground' })), ['blood'])
  // foreign: only 'yes' escalates.
  assert.deepEqual(
    deriveIncidentFlags(incidentAnalysis({ foreignMaterialPresent: 'yes' })),
    ['foreign_material'],
  )
  // both present → both, stable order (blood before foreign).
  assert.deepEqual(
    deriveIncidentFlags(incidentAnalysis({ bloodPresent: 'fresh_red', foreignMaterialPresent: 'yes' })),
    ['blood', 'foreign_material'],
  )
})

Deno.test('deriveIncidentFlags — absence is NEVER a flag: unsure / none_visible / no / null all yield []', () => {
  // The inverse of never-reassure-on-absence: an unclear or negative read never manufactures a flag.
  for (const bloodPresent of ['none_visible', 'unsure', null]) {
    assert.deepEqual(deriveIncidentFlags(incidentAnalysis({ bloodPresent })), [])
  }
  for (const foreignMaterialPresent of ['no', 'unsure', null]) {
    assert.deepEqual(deriveIncidentFlags(incidentAnalysis({ foreignMaterialPresent })), [])
  }
})

Deno.test('detectIncidentRedFlags — a SINGLE foreign-material incident fires (no corroboration gate)', () => {
  const findings = detectIncidentRedFlags(
    input({ incidentAnalyses: [incidentAnalysis({ foreignMaterialPresent: 'yes' })] }),
  )
  assert.equal(findings.length, 1)
  const f = findings[0]
  assert.equal(f.type, 'incident_red_flag')
  assert.equal(f.priorityClass, 'safety')
  assert.equal(f.incidentType, 'vomit')
  assert.deepEqual(f.flags, ['foreign_material'])
  assert.equal(f.flaggedIncidentCount, 1)
})

Deno.test('detectIncidentRedFlags — fires on blood (both fresh_red and coffee_ground)', () => {
  for (const bloodPresent of ['fresh_red', 'coffee_ground']) {
    const findings = detectIncidentRedFlags(input({ incidentAnalyses: [incidentAnalysis({ bloodPresent })] }))
    assert.equal(findings.length, 1, `${bloodPresent} fires`)
    assert.deepEqual(findings[0].flags, ['blood'])
  }
})

Deno.test('detectIncidentRedFlags — UNIONS flags across incidents into ONE calm card, most-recent anchored', () => {
  const findings = detectIncidentRedFlags(
    input({
      incidentAnalyses: [
        incidentAnalysis({ occurredAt: at(22, 9), bloodPresent: 'fresh_red' }),
        incidentAnalysis({ occurredAt: at(27, 14), foreignMaterialPresent: 'yes' }),
      ],
    }),
  )
  assert.equal(findings.length, 1, 'one card, not two (calm surface)')
  const f = findings[0]
  assert.deepEqual(f.flags, ['blood', 'foreign_material'], 'unioned, stable order')
  assert.equal(f.flaggedIncidentCount, 2)
  assert.equal(f.mostRecentFlaggedIso, at(27, 14), 'anchored to the most-recent flagged incident')
})

Deno.test('detectIncidentRedFlags — B-368: a seconds-apart re-log of ONE incident collapses to a single count', () => {
  // The same vomit double-tapped / sync-replayed into two events (two analyses) ~30s apart is ONE
  // flagged incident — collapsed by the 60s near-duplicate window (matching generate-report §5.11),
  // so the copy never reads "Photos… " (plural) / miscounts one re-logged photo. It still FIRES.
  const findings = detectIncidentRedFlags(
    input({
      incidentAnalyses: [
        incidentAnalysis({ occurredAt: '2026-05-29T09:00:00.000Z', foreignMaterialPresent: 'yes' }),
        incidentAnalysis({ occurredAt: '2026-05-29T09:00:30.000Z', foreignMaterialPresent: 'yes' }),
      ],
    }),
  )
  assert.equal(findings.length, 1)
  assert.equal(findings[0].flaggedIncidentCount, 1, 'the two same-instant re-logs collapse to one')
})

Deno.test('detectIncidentRedFlags — B-368: two GENUINELY distinct bouts 30 min apart count as 2 (parity with generate-report, never understated)', () => {
  // The adversarial counterexample (B-340 PR 2 review): two separate bloody-vomit bouts 30 min
  // apart, each photographed. generate-report's 60s dedup counts these as TWO incidents; this lane
  // must agree — a safety card must never understate distinct photographed red-flag bouts to "a
  // single photo". (The 3h symptomEpisodeGapHours collapse it briefly used would wrongly fold these.)
  const findings = detectIncidentRedFlags(
    input({
      incidentAnalyses: [
        incidentAnalysis({ occurredAt: at(29, 9, 0), bloodPresent: 'fresh_red' }),
        incidentAnalysis({ occurredAt: at(29, 9, 30), bloodPresent: 'fresh_red' }),
      ],
    }),
  )
  assert.equal(findings.length, 1)
  assert.equal(findings[0].flaggedIncidentCount, 2, '30 min apart is two distinct bouts, not one')
})

Deno.test('detectIncidentRedFlags — B-368: the 60s window is anchor-fixed, so a sub-window chain cannot collapse a long run', () => {
  // 09:00:00 / 09:00:40 / 09:01:20 — each 40s from the previous (single-linkage would fold all three
  // into one), but anchored to the cluster's FIRST member the third is 80s out → a distinct incident.
  // Mirrors generate-report's anchor-fixed guard (report.ts §5.11) so a slow drip never understates.
  const findings = detectIncidentRedFlags(
    input({
      incidentAnalyses: [
        incidentAnalysis({ occurredAt: '2026-05-29T09:00:00.000Z', foreignMaterialPresent: 'yes' }),
        incidentAnalysis({ occurredAt: '2026-05-29T09:00:40.000Z', foreignMaterialPresent: 'yes' }),
        incidentAnalysis({ occurredAt: '2026-05-29T09:01:20.000Z', foreignMaterialPresent: 'yes' }),
      ],
    }),
  )
  assert.equal(findings[0].flaggedIncidentCount, 2, 'anchor-fixed 60s window: first two collapse, third is distinct')
})

Deno.test('detectIncidentRedFlags — B-368: an UNFLAGGED vomit anchoring a cluster does not shift the count off generate-report (dedup over ALL incidents)', () => {
  // The adversarial residual: three vomits in ~90s where the FIRST reads clean. generate-report
  // dedups over all vomit events (clean anchor A + B → one cluster; C → a second), unions flags per
  // cluster → 2 flagged incidents. This lane must agree — deduping only the flagged subset would
  // wrongly count 1. A clean read is NOT a flag (never manufactures presence), but it still
  // participates in clustering as the report's anchor would.
  const findings = detectIncidentRedFlags(
    input({
      incidentAnalyses: [
        incidentAnalysis({ occurredAt: '2026-05-29T09:00:00.000Z' }), // clean read (default nulls)
        incidentAnalysis({ occurredAt: '2026-05-29T09:00:50.000Z', bloodPresent: 'fresh_red' }),
        incidentAnalysis({ occurredAt: '2026-05-29T09:01:30.000Z', bloodPresent: 'fresh_red' }),
      ],
    }),
  )
  assert.equal(findings.length, 1)
  assert.equal(findings[0].flaggedIncidentCount, 2, 'clean anchor A+B = one flagged cluster, C = a second')
})

Deno.test('detectIncidentRedFlags — B-368: a clean vomit within 60s of the ONLY flagged one folds into its cluster (count 1, not a second bout)', () => {
  // A clean read seconds before the flagged one is the same re-log cluster — it must not add a count,
  // and (being unflagged) it must not create a separate incident either. One flagged bout → 1.
  const findings = detectIncidentRedFlags(
    input({
      incidentAnalyses: [
        incidentAnalysis({ occurredAt: '2026-05-29T09:00:00.000Z' }), // clean read
        incidentAnalysis({ occurredAt: '2026-05-29T09:00:30.000Z', bloodPresent: 'fresh_red' }),
      ],
    }),
  )
  assert.equal(findings.length, 1)
  assert.equal(findings[0].flaggedIncidentCount, 1)
  assert.deepEqual(findings[0].flags, ['blood'])
})

Deno.test('detectIncidentRedFlags — B-368: distinct bouts across days stay counted separately, flags still union', () => {
  // A day-28 bout re-logged twice within 60s (collapses to 1) PLUS a day-25 bout → two distinct.
  const findings = detectIncidentRedFlags(
    input({
      incidentAnalyses: [
        incidentAnalysis({ occurredAt: '2026-05-28T09:00:00.000Z', bloodPresent: 'fresh_red' }),
        incidentAnalysis({ occurredAt: '2026-05-28T09:00:20.000Z', bloodPresent: 'fresh_red' }),
        incidentAnalysis({ occurredAt: at(25, 14, 0), foreignMaterialPresent: 'yes' }),
      ],
    }),
  )
  assert.equal(findings.length, 1)
  assert.equal(findings[0].flaggedIncidentCount, 2, 'the day-28 bout (re-logged within 60s) + the day-25 bout = 2')
  assert.deepEqual(findings[0].flags, ['blood', 'foreign_material'], 'flags still union across bouts')
})

Deno.test('detectIncidentRedFlags — an owner override that clears the field clears the card by construction', () => {
  // The whole point (B-339): derive from the owner-editable structured fields, so a cleared
  // foreign_material_present='no' (or blood='none_visible') emits nothing — no stale visual_flags.
  const findings = detectIncidentRedFlags(
    input({
      incidentAnalyses: [incidentAnalysis({ foreignMaterialPresent: 'no', bloodPresent: 'none_visible' })],
    }),
  )
  assert.deepEqual(findings, [])
})

Deno.test('detectIncidentRedFlags — an "unsure" read is SILENT (never manufactures a flag)', () => {
  assert.deepEqual(
    detectIncidentRedFlags(
      input({ incidentAnalyses: [incidentAnalysis({ bloodPresent: 'unsure', foreignMaterialPresent: 'unsure' })] }),
    ),
    [],
  )
})

Deno.test('detectIncidentRedFlags — recency window: a flag older than windowDays no longer leads Home', () => {
  // NOW = at(30, 12); windowDays = 14. at(16,12) is exactly 14 days back (inclusive → fires);
  // at(15,12) is 15 days back (→ silent). A stale flag stops alarming; the vet report still carries it.
  assert.equal(
    detectIncidentRedFlags(
      input({ incidentAnalyses: [incidentAnalysis({ occurredAt: at(16, 12), foreignMaterialPresent: 'yes' })] }),
    ).length,
    1,
    'exactly at the 14-day edge still fires',
  )
  assert.deepEqual(
    detectIncidentRedFlags(
      input({ incidentAnalyses: [incidentAnalysis({ occurredAt: at(15, 12), foreignMaterialPresent: 'yes' })] }),
    ),
    [],
    '15 days back is stale → silent',
  )
})

Deno.test('detectIncidentRedFlags — B-364: a stool (diarrhea) foreign-material flag now fires as a STOOL card', () => {
  const out = detectIncidentRedFlags(
    input({
      incidentAnalyses: [incidentAnalysis({ incidentType: 'diarrhea', foreignMaterialPresent: 'yes' })],
    }),
  )
  assert.equal(out.length, 1)
  assert.equal(out[0].incidentType, 'stool', 'the stool family carries the flag')
  assert.deepEqual(out[0].flags, ['foreign_material'])
})

Deno.test('detectIncidentRedFlags — B-364: stool BLOOD fires off stool_blood_present, NOT the vomit blood_present column (the seam)', () => {
  // The load-bearing seam: stool blood lives in stool_blood_present, a DIFFERENT column from the
  // vomit blood_present. A stool row carrying blood has blood_present=null; reading the vomit column
  // would silently drop the bleed. Derivation must read the stool column for the stool family.
  const out = detectIncidentRedFlags(
    input({
      incidentAnalyses: [
        incidentAnalysis({ incidentType: 'diarrhea', bloodPresent: null, stoolBloodPresent: 'yes' }),
      ],
    }),
  )
  assert.equal(out.length, 1)
  assert.equal(out[0].incidentType, 'stool')
  assert.deepEqual(out[0].flags, ['blood'], 'stool blood fired from stool_blood_present')
})

Deno.test('detectIncidentRedFlags — B-364: blood in a FORMED stool (stool_normal) also fires (not just diarrhea)', () => {
  // Haematochezia in a formed stool is as real a red flag as in diarrhoea; both stool event types
  // map to the stool family. The noun stays neutral ("stool"), never "loose stool" (a stool_normal
  // is not loose) — verified in the phrasing suite.
  const out = detectIncidentRedFlags(
    input({ incidentAnalyses: [incidentAnalysis({ incidentType: 'stool_normal', stoolBloodPresent: 'yes' })] }),
  )
  assert.equal(out.length, 1)
  assert.equal(out[0].incidentType, 'stool')
  assert.deepEqual(out[0].flags, ['blood'])
})

Deno.test('detectIncidentRedFlags — B-364: a stool row does NOT read the vomit blood column (no cross-column false fire)', () => {
  // The mirror of the seam: a stool row with the vomit column set (defensive — should never happen)
  // but stool_blood_present='no' must be SILENT. The stool family reads only stool_blood_present.
  assert.deepEqual(
    detectIncidentRedFlags(
      input({
        incidentAnalyses: [
          incidentAnalysis({ incidentType: 'diarrhea', bloodPresent: 'fresh_red', stoolBloodPresent: 'no' }),
        ],
      }),
    ),
    [],
    'a stool row ignores the vomit blood_present column',
  )
})

Deno.test('detectIncidentRedFlags — B-364: MUCUS is monitor-tier and never elevates (B-247 ruling)', () => {
  // stool_mucus_present is deliberately NOT carried into the red-flag input at all — mucus is a
  // structured monitor-tier finding, never a Home safety card. A stool row whose only notable field
  // is mucus (blood='no', foreign='no') is SILENT here.
  assert.deepEqual(
    detectIncidentRedFlags(
      input({
        incidentAnalyses: [
          incidentAnalysis({ incidentType: 'diarrhea', stoolBloodPresent: 'no', foreignMaterialPresent: 'no' }),
        ],
      }),
    ),
    [],
    'mucus-only stool never leads Home',
  )
})

Deno.test('detectIncidentRedFlags — B-364: stool blood "unsure"/null is SILENT (present-only, never manufactured)', () => {
  for (const stoolBloodPresent of ['unsure', 'no', null]) {
    assert.deepEqual(
      detectIncidentRedFlags(
        input({ incidentAnalyses: [incidentAnalysis({ incidentType: 'diarrhea', stoolBloodPresent })] }),
      ),
      [],
      `stool_blood_present=${stoolBloodPresent} is not a flag`,
    )
  }
})

Deno.test('detectIncidentRedFlags — B-364: an owner clearing stool_blood_present clears the stool card by construction', () => {
  // The override-aware rule (B-339/B-340) extends to stool: the flag is DERIVED from the editable
  // structured field, so an edit to 'no' removes the card on the next regeneration.
  assert.equal(
    detectIncidentRedFlags(
      input({ incidentAnalyses: [incidentAnalysis({ incidentType: 'diarrhea', stoolBloodPresent: 'yes' })] }),
    ).length,
    1,
    'present → fires',
  )
  assert.deepEqual(
    detectIncidentRedFlags(
      input({ incidentAnalyses: [incidentAnalysis({ incidentType: 'diarrhea', stoolBloodPresent: 'no' })] }),
    ),
    [],
    'cleared → silent',
  )
})

Deno.test('detectIncidentRedFlags — B-364: a bloody VOMIT and a bloody STOOL emit TWO cards, vomit ranked first, neither dropped', () => {
  const out = detectIncidentRedFlags(
    input({
      incidentAnalyses: [
        incidentAnalysis({ incidentType: 'diarrhea', occurredAt: at(29, 9), stoolBloodPresent: 'yes' }),
        incidentAnalysis({ incidentType: 'vomit', occurredAt: at(27, 9), bloodPresent: 'fresh_red' }),
      ],
    }),
  )
  assert.equal(out.length, 2, 'two distinct family cards')
  // Emission order is deterministic: vomit before stool (matches the ranker tie-break).
  assert.equal(out[0].incidentType, 'vomit')
  assert.equal(out[1].incidentType, 'stool')
  assert.deepEqual(out[0].flags, ['blood'])
  assert.deepEqual(out[1].flags, ['blood'])
})

Deno.test('detectIncidentRedFlags — B-364: the count clusters PER FAMILY (a vomit re-log never collapses a distinct stool)', () => {
  const out = detectIncidentRedFlags(
    input({
      incidentAnalyses: [
        // two vomit re-logs seconds apart → one vomit bout
        incidentAnalysis({ incidentType: 'vomit', occurredAt: '2026-05-29T09:00:00.000Z', bloodPresent: 'fresh_red' }),
        incidentAnalysis({ incidentType: 'vomit', occurredAt: '2026-05-29T09:00:20.000Z', bloodPresent: 'fresh_red' }),
        // one stool within the SAME 60s — a different family, must not fold into the vomit cluster
        incidentAnalysis({ incidentType: 'diarrhea', occurredAt: '2026-05-29T09:00:30.000Z', stoolBloodPresent: 'yes' }),
      ],
    }),
  )
  assert.equal(out.length, 2)
  const vomit = out.find((f) => f.incidentType === 'vomit')!
  const stool = out.find((f) => f.incidentType === 'stool')!
  assert.equal(vomit.flaggedIncidentCount, 1, 'the two vomit re-logs collapse to one')
  assert.equal(stool.flaggedIncidentCount, 1, 'the stool is counted on its own, not folded into vomit')
})

Deno.test('detectIncidentRedFlags — B-364: a stale stool flag (older than windowDays) no longer leads Home', () => {
  assert.deepEqual(
    detectIncidentRedFlags(
      input({
        // NOW is at(30,12); 15 days back is outside the 14-day window
        incidentAnalyses: [incidentAnalysis({ incidentType: 'diarrhea', occurredAt: at(15, 12), stoolBloodPresent: 'yes' })],
      }),
    ),
    [],
    'stale stool blood is silent',
  )
})

Deno.test('detectIncidentRedFlags — absent/empty incidentAnalyses is inert (byte-identical to pre-B-340)', () => {
  assert.deepEqual(detectIncidentRedFlags(input({})), [])
  assert.deepEqual(detectIncidentRedFlags(input({ incidentAnalyses: [] })), [])
})

Deno.test('rankFindings — a per-incident red flag LEADS the safety band (above intake-decline, chronicity, worsening)', () => {
  const redFlag: IncidentRedFlagFinding = {
    type: 'incident_red_flag',
    priorityClass: 'safety',
    incidentType: 'vomit',
    flags: ['blood'],
    mostRecentFlaggedIso: at(28, 9),
    flaggedIncidentCount: 1,
    windowDays: 14,
  }
  const intake: IntakeDeclineFinding = {
    type: 'intake_decline',
    priorityClass: 'safety',
    trigger: 'consecutive_low',
    species: 'cat',
    baselineScore: 3.8,
    recentScore: 0.5,
    daysBelowBaseline: 2,
    refusedFoodLabel: null,
    ratedMealsConsidered: 5,
    lastFullMealIso: null,
  }
  const chronicity: SymptomChronicityFinding = {
    type: 'symptom_chronicity',
    priorityClass: 'safety',
    symptomType: 'vomit',
    episodeCount: 6,
    spanDays: 40,
    activeWeeks: 5,
    symptomDays: 6,
    daysSinceLastEpisode: 2,
    firstOnsetIso: at(1, 8),
    tier: 'standard',
    windowDays: 56,
    associationalOnly: true,
  }
  const worsening: SymptomWorseningFinding = {
    type: 'symptom_worsening',
    priorityClass: 'safety',
    symptomType: 'itch',
    currentCount: 3,
    priorCount: 1,
    currentDays: 3,
    priorDays: 1,
    trigger: 'more_episodes',
    tier: 'standard',
    windowDays: 7,
  }
  // Shuffle the input order to prove ordering is by SAFETY_TYPE_ORDER, not input order.
  const ranked = rankFindings([worsening, chronicity, intake, redFlag], cat)
  assert.deepEqual(
    ranked.map((r) => r.finding.type),
    ['incident_red_flag', 'intake_decline', 'symptom_chronicity', 'symptom_worsening'],
  )
})

Deno.test('rankFindings — B-364: two red-flag cards (vomit + stool) both lead, vomit ranked before stool, regardless of input order', () => {
  const cat: PetContext = { name: 'Mochi', species: 'cat', dietTrialActive: false }
  const stoolFlag: IncidentRedFlagFinding = {
    type: 'incident_red_flag',
    priorityClass: 'safety',
    incidentType: 'stool',
    flags: ['blood'],
    mostRecentFlaggedIso: at(28, 9),
    flaggedIncidentCount: 1,
    windowDays: 14,
  }
  const vomitFlag: IncidentRedFlagFinding = {
    type: 'incident_red_flag',
    priorityClass: 'safety',
    incidentType: 'vomit',
    flags: ['foreign_material'],
    mostRecentFlaggedIso: at(27, 9),
    flaggedIncidentCount: 1,
    windowDays: 14,
  }
  // stool first in the input; the tie-break must still put vomit ahead.
  const ranked = rankFindings([stoolFlag, vomitFlag], cat)
  assert.deepEqual(
    ranked.map((r) => (r.finding as IncidentRedFlagFinding).incidentType),
    ['vomit', 'stool'],
    'deterministic vomit-before-stool tie-break, neither dropped',
  )
})

Deno.test('detectSignals — end to end: a per-incident red flag fires and LEADS, co-firing safety is never dropped', () => {
  // A pet with a foreign-material vomit photo AND a chronic vomiting course: both are safety, both
  // must show, and the concrete photographed red flag leads (Principle 3 "safety insights lead").
  // Chronic course = the council fixture (~q2-day vomiting over 6 weeks → chronicity fires).
  const chronicVomits: SymptomEvent[] = []
  for (let d = 0; d <= 42; d += 2) chronicVomits.push(vomitAgo(d))
  const ranked = detectSignals(
    input({
      symptomEvents: chronicVomits,
      incidentAnalyses: [incidentAnalysis({ foreignMaterialPresent: 'yes' })],
    }),
  )
  assert.equal(ranked[0].finding.type, 'incident_red_flag', 'the red flag leads the surface')
  assert.ok(
    ranked.some((r) => r.finding.type === 'symptom_chronicity'),
    'the co-firing chronicity safety card is never dropped',
  )
})

Deno.test('rankFindings — a reflection ranks below safety AND below a correlation', () => {
  const early: CorrelationFinding = {
    type: 'food_symptom_correlation',
    priorityClass: 'insight',
    tier: 'early',
    symptomType: 'vomit',
    protein: 'beef',
    proteins: ['beef'],
    jointCandidate: false,
    jointGuidance: null,
    matchedPairs: 4,
    caseExposed: 3,
    controlExposed: 0,
    discordantCaseOnly: 3,
    discordantControlOnly: 0,
    riskDifference: 0.75,
    pValue: 0.07,
    correctedAlpha: 0.025,
    symptomEventCount: 3,
    correlationWindowHours: 12,
    attributionFloor: 'high',
    associationalOnly: true,
  }
  const safety: IntakeDeclineFinding = {
    type: 'intake_decline',
    priorityClass: 'safety',
    trigger: 'consecutive_low',
    species: 'cat',
    baselineScore: 3.8,
    recentScore: 0.5,
    daysBelowBaseline: 2,
    refusedFoodLabel: null,
    ratedMealsConsidered: 5,
    lastFullMealIso: null,
  }
  const reflection = reflectionFinding()
  // Deliberately pass the reflection FIRST to prove ordering is by band, not input order.
  const ranked = rankFindings([reflection, early, safety], cat)
  assert.equal(ranked[0].finding.type, 'intake_decline', 'safety leads')
  assert.equal(ranked[1].finding.type, 'food_symptom_correlation', 'correlation before reflection')
  assert.equal(ranked[2].finding.type, 'reflection', 'reflection is the gentlest, lowest layer')
})

Deno.test('rankFindings — safety always leads, then Established before Early', () => {
  const early: CorrelationFinding = {
    type: 'food_symptom_correlation',
    priorityClass: 'insight',
    tier: 'early',
    symptomType: 'itch',
    protein: 'chicken',
    proteins: ['chicken'],
    jointCandidate: false,
    jointGuidance: null,
    matchedPairs: 4,
    caseExposed: 3,
    controlExposed: 0,
    discordantCaseOnly: 3,
    discordantControlOnly: 0,
    riskDifference: 0.75,
    pValue: 0.07,
    correctedAlpha: 0.025,
    symptomEventCount: 3,
    correlationWindowHours: 72,
    attributionFloor: 'high',
    associationalOnly: true,
  }
  const established: CorrelationFinding = { ...early, tier: 'established', protein: 'beef', pValue: 0.007 }
  const safety: IntakeDeclineFinding = {
    type: 'intake_decline',
    priorityClass: 'safety',
    trigger: 'consecutive_low',
    species: 'cat',
    baselineScore: 3.8,
    recentScore: 0.5,
    daysBelowBaseline: 2,
    refusedFoodLabel: null,
    ratedMealsConsidered: 5,
    lastFullMealIso: null,
  }
  const findings: Finding[] = [early, established, safety]
  const ranked = rankFindings(findings, cat)
  assert.equal(ranked[0].finding.type, 'intake_decline')
  assert.equal((ranked[1].finding as CorrelationFinding).tier, 'established')
  assert.equal((ranked[2].finding as CorrelationFinding).tier, 'early')
  assert.deepEqual(ranked.map((r) => r.rank), [0, 1, 2])
})

Deno.test('detectSignals — end to end: empty input → empty (building)', () => {
  assert.deepEqual(detectSignals(input({})), [])
})

Deno.test('detectSignals — end to end: safety flag outranks a correlation finding', () => {
  const correlationMeals = [
    ...staple(1, 10, 'chicken', 9),
    pMeal(2, 'beef', 10),
    pMeal(4, 'beef', 10),
    pMeal(6, 'beef', 10),
  ]
  const intakeMeals = [
    ratedMeal(18, 'all'),
    ratedMeal(20, 'all'),
    ratedMeal(22, 'most'),
    ratedMeal(24, 'all'),
    ratedMeal(26, 'all'),
    ratedMeal(29, 'picked'),
    ratedMeal(30, 'refused'),
  ]
  const symptomEvents = [symptom('vomit', at(2, 11)), symptom('vomit', at(4, 11)), symptom('vomit', at(6, 11))]
  const ranked = detectSignals(
    input({ pet: { name: 'Pixel', species: 'cat', dietTrialActive: true }, mealEvents: [...correlationMeals, ...intakeMeals], symptomEvents }),
  )
  assert.ok(ranked.length >= 2, 'expected both a safety and a correlation finding')
  assert.equal(ranked[0].finding.type, 'intake_decline', 'safety must lead (§5)')
  assert.ok(
    ranked.some((r) => r.finding.type === 'food_symptom_correlation'),
    'the beef→vomit correlation should also be present',
  )
})

Deno.test('detectSignals — B-051: a data-rich pet with no ①/② finding still gets a reflection', () => {
  // The dogfooding case that opened B-051: a single constant staple (chicken every
  // day → ① washes out / no protein contrast) and no rated meals (② silent), yet the
  // owner has logged heavily and the pet vomits. Previously → empty (the misleading
  // "keep logging" building state). Now → one honest reflection, NOT a safety flag.
  const mealEvents = staple(16, 30, 'chicken', 9) // unrated meals → no correlation, no intake baseline
  const symptomEvents = [
    symptom('vomit', at(24, 8)), symptom('vomit', at(26, 8)), symptom('vomit', at(28, 8)),
    symptom('vomit', at(17, 8)), symptom('vomit', at(19, 8)), symptom('vomit', at(21, 8)),
  ]
  const ranked = detectSignals(input({ pet: cat, mealEvents, symptomEvents }))
  assert.equal(ranked.length, 1, 'exactly the reflection — ① and ② produced nothing')
  assert.equal(ranked[0].finding.type, 'reflection')
  assert.equal(ranked[0].rank, 0)
})

Deno.test('detectSignals — a reflection never outranks a co-occurring safety flag', () => {
  const mealEvents = [
    // unrated staple keeps ① quiet; the rated decline drives ②
    ...staple(16, 30, 'chicken', 9),
    ratedMeal(18, 'all'), ratedMeal(20, 'all'), ratedMeal(22, 'all'), ratedMeal(24, 'all'),
    ratedMeal(26, 'all'), ratedMeal(29, 'picked'), ratedMeal(30, 'refused'),
  ]
  const symptomEvents = [
    symptom('vomit', at(24, 8)), symptom('vomit', at(26, 8)), symptom('vomit', at(28, 8)),
    symptom('vomit', at(17, 8)), symptom('vomit', at(19, 8)), symptom('vomit', at(21, 8)),
  ]
  const ranked = detectSignals(input({ pet: dog, mealEvents, symptomEvents }))
  assert.equal(ranked[0].finding.priorityClass, 'safety', 'safety leads')
  const reflectionRank = ranked.findIndex((r) => r.finding.type === 'reflection')
  assert.ok(reflectionRank > 0, 'a reflection is present but never the lead while a safety finding exists')
})

Deno.test('DEFAULT_CONFIG — encodes the §7 v1 thresholds', () => {
  assert.equal(DEFAULT_CONFIG.correlationWindowHours, 12)
  assert.equal(DEFAULT_CONFIG.correlation.earlyMinMatchedPairs, 3)
  assert.equal(DEFAULT_CONFIG.correlation.earlyMinDiscordantCaseOnly, 2)
  assert.equal(DEFAULT_CONFIG.correlation.establishedMinMatchedPairs, 5)
  assert.equal(DEFAULT_CONFIG.intakeDecline.consecutiveDaysBelowBaseline, 2)
  // Split GI windows (vomit vs diarrhea) + dermatological window + re-log episode gap.
  assert.equal(DEFAULT_CONFIG.correlationWindowHoursByType.vomit, 12)
  assert.equal(DEFAULT_CONFIG.correlationWindowHoursByType.diarrhea, 24)
  assert.equal(DEFAULT_CONFIG.correlationWindowHoursByType.itch, 72)
  assert.equal(DEFAULT_CONFIG.symptomEpisodeGapHours, 3)
  // Feline sensitivity override (P0).
  assert.equal(DEFAULT_CONFIG.intakeDecline.cat.consecutiveDaysBelowBaseline, 1)
  assert.equal(DEFAULT_CONFIG.intakeDecline.cat.singleDayConcernCeiling, 2)
  // B-051 reflection floor (Conservative-but-useful) + worsening gate.
  assert.equal(DEFAULT_CONFIG.reflection.windowDays, 7)
  assert.equal(DEFAULT_CONFIG.reflection.minEpisodesEitherWindow, 3)
  assert.equal(DEFAULT_CONFIG.reflection.minLoggingDaysPerWindow, 3)
  assert.equal(DEFAULT_CONFIG.reflection.worseningMinEpisodes, 2)
  // Detector ④ firm-tier density floor (B-reshaped): symptoms on ≥4 of 7 days.
  assert.equal(DEFAULT_CONFIG.reflection.worseningDenseDayFloor, 4)
  // B-078 detector ⑤ floors (window science-anchored; denominator floor = adversarial fix).
  assert.equal(DEFAULT_CONFIG.postprandial.rapidWindowMinutes, 30)
  assert.equal(DEFAULT_CONFIG.postprandial.minRapidEpisodes, 3)
  assert.equal(DEFAULT_CONFIG.postprandial.minEligibleEpisodes, 6)
  assert.equal(DEFAULT_CONFIG.postprandial.minObservedToExpectedRatio, 2)
  assert.equal(DEFAULT_CONFIG.postprandial.windowDays, 60)
  // B-053 coverage-diagnostic floors.
  assert.equal(DEFAULT_CONFIG.coverage.stapleMinMeals, 4)
  // staple_washout's symptom floor MUST track ①'s Early episode floor so it only fires
  // when the staple is the sole blocker (closes the below-floor masquerade — B-053).
  assert.equal(DEFAULT_CONFIG.coverage.stapleMinSymptomEpisodes, 3)
  assert.equal(
    DEFAULT_CONFIG.coverage.stapleMinSymptomEpisodes,
    DEFAULT_CONFIG.correlation.earlyMinMatchedPairs,
    'staple-washout symptom floor must stay aligned with the correlation Early episode floor',
  )
  // B-070 dominance + copy-register floors.
  assert.equal(DEFAULT_CONFIG.coverage.stapleDominanceFraction, 0.8)
  assert.equal(DEFAULT_CONFIG.coverage.stapleSourceMajorityFraction, 0.8)
})

// ── Coverage diagnostics (B-053) ────────────────────────────────────────────
// The "why is there still no signal?" companion. v1 surfaces exactly two reasons:
// rate_meals (ACTION) and staple_washout (EXPLANATION). The clinical guardrails
// under test: staple_washout is FULLY suppressed on a diet-trial pet, never fires
// without symptoms to explain, and the action diagnostic always outranks the
// explanation.

const dietTrialDog: PetContext = { name: 'Mochi', species: 'dog', dietTrialActive: true }

/** A meal carrying BOTH a protein and an intake rating (the "rated staple" shape). */
const ratedProteinMeal = (day: number, protein: string, rating: IntakeRating): MealEvent =>
  meal({ occurredAt: at(day, 8), primaryProtein: protein, intakeRating: rating, foodType: 'meal' })

const findDiag = <T extends CoverageDiagnostic['type']>(
  diags: CoverageDiagnostic[],
  type: T,
): Extract<CoverageDiagnostic, { type: T }> | undefined =>
  diags.find((d) => d.type === type) as Extract<CoverageDiagnostic, { type: T }> | undefined

Deno.test('detectCoverage — rate_meals fires when meals are logged but too few are rated', () => {
  const mealEvents = [
    proteinMeal(20, 'chicken'),
    proteinMeal(21, 'beef'),
    proteinMeal(22, 'chicken'),
    ratedProteinMeal(23, 'chicken', 'all'), // only 1 rated; floor is 4
  ]
  const rm = findDiag(detectCoverage(input({ mealEvents })), 'rate_meals')
  assert.ok(rm, 'rate_meals present')
  assert.equal(rm!.actionability, 'action')
  assert.equal(rm!.ratedMeals, 1)
  assert.equal(rm!.ratedMealsNeeded, DEFAULT_CONFIG.intakeDecline.minRatedMealsForBaseline)
})

Deno.test('detectCoverage — rate_meals is silent once enough meals are rated (② steady, not a gap)', () => {
  const mealEvents = [
    ratedProteinMeal(20, 'chicken', 'all'),
    ratedProteinMeal(21, 'beef', 'all'),
    ratedProteinMeal(22, 'chicken', 'all'),
    ratedProteinMeal(23, 'beef', 'all'),
  ]
  assert.equal(findDiag(detectCoverage(input({ mealEvents })), 'rate_meals'), undefined)
})

Deno.test('detectCoverage — rate_meals does not fire when no meals are logged (not a coverage gap)', () => {
  const symptomEvents = [symptom('vomit', at(20, 8)), symptom('vomit', at(24, 8))]
  assert.equal(findDiag(detectCoverage(input({ symptomEvents })), 'rate_meals'), undefined)
})

Deno.test('detectCoverage — staple_washout explains a single-protein diet with symptoms (Nyx)', () => {
  // chicken in every (well-rated) meal → ② is fed enough (no rate_meals); ① has no contrast.
  const mealEvents = [
    ratedProteinMeal(18, 'chicken', 'all'),
    ratedProteinMeal(20, 'chicken', 'all'),
    ratedProteinMeal(22, 'chicken', 'all'),
    ratedProteinMeal(24, 'chicken', 'all'),
    ratedProteinMeal(26, 'chicken', 'all'),
  ]
  const symptomEvents = [
    symptom('vomit', at(19, 8)),
    symptom('vomit', at(21, 8)),
    symptom('vomit', at(25, 8)),
  ]
  const diags = detectCoverage(input({ pet: dog, mealEvents, symptomEvents }))
  const sw = findDiag(diags, 'staple_washout')
  assert.ok(sw, 'staple_washout present')
  assert.equal(sw!.actionability, 'explanation')
  assert.equal(sw!.protein, 'chicken')
  assert.equal(sw!.symptomEpisodes, 3)
  // All exposures are chicken MEALS → the copy may honestly say "in most meals".
  assert.equal(sw!.stapleSource, 'meals')
  // Nyx's meals are well-rated → no rate-meals nudge, only the explanation.
  assert.equal(findDiag(diags, 'rate_meals'), undefined)
})

Deno.test('detectCoverage — B-070: dominant TREAT-borne staple fires (the real Nyx: chicken treats, tuna meals)', () => {
  // The named motivating case. Chicken arrives via many treats; her actual MEALS are
  // tuna-led. v1 (exactly-one-protein) stayed silent here; B-070 fires on ≥80% dominance
  // over ALL exposures (meals + treats) — exactly the set the case-crossover washes out.
  const mealEvents = [
    // 12 chicken treats + 2 tuna meals = chicken is 12/14 ≈ 86% of exposures → dominant.
    ...Array.from({ length: 12 }, (_, i) => proteinTreat(10 + i, 'chicken', 9)),
    ratedProteinMeal(12, 'tuna', 'all'),
    ratedProteinMeal(20, 'tuna', 'all'),
  ]
  const symptomEvents = [
    symptom('vomit', at(13, 8)),
    symptom('vomit', at(17, 8)),
    symptom('vomit', at(24, 8)),
  ]
  const sw = findDiag(detectCoverage(input({ pet: dog, mealEvents, symptomEvents })), 'staple_washout')
  assert.ok(sw, 'staple_washout fires on a dominant treat-borne staple')
  assert.equal(sw!.protein, 'chicken')
  // The copy must NOT say "every meal" — the chicken is treats, the meals are tuna. A false
  // "every meal" premise could misdirect an elimination-diet talk (the whole point of B-070).
  assert.equal(sw!.stapleSource, 'treats')
})

Deno.test('detectCoverage — B-351: a staple hiding as a SECONDARY protein is found (and the tie is deterministic)', () => {
  // The staple-washout diagnostic explains WHY ① can't assess a protein, so it has to see
  // the same exposure set ① does. Every food here declares chicken as a secondary, so
  // chicken is in 100% of feedings even though it is never the primary — before slice 6
  // the diagnostic saw only duck/lamb/salmon and stayed silent about the real blocker.
  //
  // This fixture is ALSO the case that retires B-070's old "a tie for the top is
  // impossible at ≥80%" reasoning: duck and chicken are BOTH in 100% of feedings, so the
  // top is a genuine tie and only the explicit tiebreak (count desc, then key ascending)
  // makes the answer deterministic instead of Map-order-dependent.
  const mealEvents = Array.from({ length: 12 }, (_, i) =>
    meal({ occurredAt: at(10 + i, 9), primaryProtein: 'duck', proteins: ['duck', 'chicken'] }),
  )
  const symptomEvents = [
    symptom('vomit', at(13, 8)),
    symptom('vomit', at(17, 8)),
    symptom('vomit', at(21, 8)),
  ]
  const sw = findDiag(detectCoverage(input({ pet: dog, mealEvents, symptomEvents })), 'staple_washout')
  assert.ok(sw, 'a secondary-borne staple is still a staple')
  // BOTH are named. Naming only the alphabetical winner would make the copy ("chicken is in
  // most of what Nyx eats, so it can't be isolated") true of chicken while implying duck
  // WAS assessed and cleared — reassurance-by-omission on the surface built to say the
  // opposite. (Adversarial review, slice 6; on a beef/chicken tie the alphabet would have
  // picked the clinically uninteresting one.)
  assert.equal(sw!.protein, 'chicken and duck')
  assert.equal(sw!.stapleSource, 'meals')
})

Deno.test('detectCoverage — B-351: a NON-tied dominant protein is still named alone', () => {
  // Regression fence for the change above: the joint label is for proteins that BOTH clear
  // the dominance floor, not for every secondary a staple happens to travel with.
  const mealEvents = [
    ...Array.from({ length: 10 }, (_, i) =>
      meal({ occurredAt: at(10 + i, 9), primaryProtein: 'chicken', proteins: ['chicken'] }),
    ),
    // duck rides along in only 2 of 12 feedings — nowhere near the 0.8 floor.
    ...Array.from({ length: 2 }, (_, i) =>
      meal({ occurredAt: at(20 + i, 9), primaryProtein: 'chicken', proteins: ['chicken', 'duck'] }),
    ),
  ]
  const symptomEvents = [
    symptom('vomit', at(13, 8)),
    symptom('vomit', at(17, 8)),
    symptom('vomit', at(21, 8)),
  ]
  const sw = findDiag(detectCoverage(input({ pet: dog, mealEvents, symptomEvents })), 'staple_washout')
  assert.equal(sw!.protein, 'chicken')
})

Deno.test('detectCoverage — B-070: a dominant staple WITH protein contrast still washes out and is explained', () => {
  // 9 chicken meals + 1 beef meal = chicken 90% → dominant. There IS contrast (① runs),
  // but chicken is concordant (in nearly every window) → washes out, beef is a single
  // exposure below the Early floor → no finding. staple_washout explains the chicken.
  const mealEvents = [
    ...Array.from({ length: 9 }, (_, i) => proteinMeal(10 + i, 'chicken')),
    proteinMeal(15, 'beef'),
  ]
  const symptomEvents = [
    symptom('vomit', at(12, 8)),
    symptom('vomit', at(16, 8)),
    symptom('vomit', at(22, 8)),
  ]
  const sw = findDiag(detectCoverage(input({ pet: dog, mealEvents, symptomEvents })), 'staple_washout')
  assert.ok(sw, 'a ≥80%-dominant staple fires even with minority contrast')
  assert.equal(sw!.protein, 'chicken')
  assert.equal(sw!.stapleSource, 'meals')
})

Deno.test('detectCoverage — B-070: NOT dominant (60/40) → silent, no false staple claim', () => {
  // 6 chicken + 4 beef = top share 60% < the 0.8 dominance floor. Neither is "most of what
  // the pet eats", so claiming a staple washout would be false. Stay silent.
  const mealEvents = [
    ...Array.from({ length: 6 }, (_, i) => proteinMeal(10 + i, 'chicken')),
    ...Array.from({ length: 4 }, (_, i) => proteinMeal(16 + i, 'beef')),
  ]
  const symptomEvents = [
    symptom('vomit', at(12, 8)),
    symptom('vomit', at(18, 8)),
    symptom('vomit', at(24, 8)),
  ]
  assert.equal(
    findDiag(detectCoverage(input({ mealEvents, symptomEvents })), 'staple_washout'),
    undefined,
    'a 60/40 split is not a dominant staple — never claim one',
  )
})

Deno.test('detectCoverage — CUL-1190: the staple is still measured over what was OFFERED (the copy says so)', () => {
  // ① reads a refused bowl as no exposure, but this diagnostic deliberately does not:
  // the vet report's sentence is "X is in most of what {pet} is offered" (cold read round
  // 10), and a measure over eaten feedings printed it here about chicken at 6 of 16
  // feedings offered (the adversarial pass's ADV-6). The copy's word decides the measure.
  const mealEvents = [
    ...Array.from({ length: 6 }, (_, i) => ratedProteinMeal(10 + i, 'chicken', 'all')),
    ...Array.from({ length: 10 }, (_, i) =>
      meal({ occurredAt: at(10 + i, 18), primaryProtein: 'beef', intakeRating: 'refused', foodType: 'meal' }),
    ),
  ]
  const symptomEvents = [symptom('vomit', at(12, 7)), symptom('vomit', at(18, 7)), symptom('vomit', at(24, 7))]
  assert.equal(
    findDiag(detectCoverage(input({ pet: cat, mealEvents, symptomEvents })), 'staple_washout'),
    undefined,
    'chicken is 6 of 16 feedings offered: never "most of what she is offered"',
  )
})

Deno.test('detectCoverage — B-070: a genuinely mixed-source staple reports stapleSource=mixed', () => {
  // Chicken dominates exposures (12 of 14 ≈ 86%) but is split evenly across meals and
  // treats (6/6) — neither kind is the ≥80% majority → the day-based "most days" register,
  // never the meal-specific claim. (beef minority keeps total exposures honest.)
  const mealEvents = [
    ...Array.from({ length: 6 }, (_, i) => proteinMeal(10 + i, 'chicken')),
    ...Array.from({ length: 6 }, (_, i) => proteinTreat(10 + i, 'chicken', 14)),
    proteinMeal(17, 'beef'),
    proteinMeal(19, 'beef'),
  ]
  const symptomEvents = [
    symptom('vomit', at(12, 8)),
    symptom('vomit', at(16, 8)),
    symptom('vomit', at(22, 8)),
  ]
  const sw = findDiag(detectCoverage(input({ pet: dog, mealEvents, symptomEvents })), 'staple_washout')
  assert.ok(sw, 'a dominant but meal/treat-split staple still fires')
  assert.equal(sw!.protein, 'chicken')
  assert.equal(sw!.stapleSource, 'mixed')
})

Deno.test('detectCoverage — staple_washout is FULLY suppressed on a diet-trial pet', () => {
  const mealEvents = [
    ratedProteinMeal(18, 'chicken', 'all'),
    ratedProteinMeal(20, 'chicken', 'all'),
    ratedProteinMeal(22, 'chicken', 'all'),
    ratedProteinMeal(24, 'chicken', 'all'),
  ]
  const symptomEvents = [
    symptom('vomit', at(19, 8)),
    symptom('vomit', at(21, 8)),
    symptom('vomit', at(25, 8)),
  ]
  assert.equal(
    findDiag(detectCoverage(input({ pet: dietTrialDog, mealEvents, symptomEvents })), 'staple_washout'),
    undefined,
    'a constant staple on a diet-trial pet must never be flagged — that IS the elimination diet',
  )
})

Deno.test('detectCoverage — staple_washout stays silent on a balanced 50/50 diet (no protein dominates)', () => {
  // B-070: it is non-DOMINANCE that suppresses, not the mere presence of contrast. A 2-and-2
  // split tops out at 50% < the 0.8 floor — neither protein is "most of what the pet eats" —
  // so there is no staple to explain. (A ≥80%-dominant staple WITH minority contrast still
  // fires; see the B-070 dominance test above.)
  const mealEvents = [
    ratedProteinMeal(18, 'chicken', 'all'),
    ratedProteinMeal(20, 'beef', 'all'),
    ratedProteinMeal(22, 'chicken', 'all'),
    ratedProteinMeal(24, 'beef', 'all'),
  ]
  const symptomEvents = [
    symptom('vomit', at(19, 8)),
    symptom('vomit', at(21, 8)),
    symptom('vomit', at(25, 8)),
  ]
  assert.equal(
    findDiag(detectCoverage(input({ mealEvents, symptomEvents })), 'staple_washout'),
    undefined,
  )
})

Deno.test('detectCoverage — staple_washout stays silent with no symptoms (never imply symptoms exist)', () => {
  const mealEvents = [
    ratedProteinMeal(18, 'chicken', 'all'),
    ratedProteinMeal(20, 'chicken', 'all'),
    ratedProteinMeal(22, 'chicken', 'all'),
    ratedProteinMeal(24, 'chicken', 'all'),
  ]
  assert.equal(findDiag(detectCoverage(input({ mealEvents })), 'staple_washout'), undefined)
})

Deno.test('detectCoverage — staple_washout needs real exposure volume before claiming a staple', () => {
  const mealEvents = [proteinMeal(22, 'chicken'), proteinMeal(24, 'chicken')] // 2 < stapleMinMeals(4)
  // Enough symptoms (≥3) that meal VOLUME is the only thing keeping staple_washout silent.
  const symptomEvents = [
    symptom('vomit', at(19, 8)),
    symptom('vomit', at(21, 8)),
    symptom('vomit', at(23, 8)),
  ]
  assert.equal(
    findDiag(detectCoverage(input({ mealEvents, symptomEvents })), 'staple_washout'),
    undefined,
  )
})

Deno.test('detectCoverage — staple_washout stays silent below the symptom-episode floor (no below-floor masquerade)', () => {
  // A constant staple + real meal volume, but only 2 symptom episodes — below the
  // correlation Early floor (3). The staple is NOT the sole blocker (too-few-symptoms
  // is co-present, an out-of-v1 reason), so we must NOT explain it as a staple problem.
  const mealEvents = [
    ratedProteinMeal(18, 'chicken', 'all'),
    ratedProteinMeal(20, 'chicken', 'all'),
    ratedProteinMeal(22, 'chicken', 'all'),
    ratedProteinMeal(24, 'chicken', 'all'),
  ]
  const symptomEvents = [symptom('vomit', at(21, 8)), symptom('vomit', at(25, 8))] // 2 < floor 3
  assert.equal(
    findDiag(detectCoverage(input({ mealEvents, symptomEvents })), 'staple_washout'),
    undefined,
  )
})

Deno.test('detectCoverage — B-052: by-product/qualifier variants pool into one staple', () => {
  const mealEvents = [
    meal({ occurredAt: at(18, 8), primaryProtein: 'Chicken', intakeRating: 'all' }),
    meal({ occurredAt: at(20, 8), primaryProtein: 'chicken by-product meal', intakeRating: 'all' }),
    meal({ occurredAt: at(22, 8), primaryProtein: 'CHICKEN', intakeRating: 'all' }),
    meal({ occurredAt: at(24, 8), primaryProtein: 'chicken', intakeRating: 'all' }),
  ]
  const symptomEvents = [
    symptom('vomit', at(19, 8)),
    symptom('vomit', at(21, 8)),
    symptom('vomit', at(23, 8)),
  ]
  const sw = findDiag(detectCoverage(input({ mealEvents, symptomEvents })), 'staple_washout')
  assert.ok(sw, 'variants pool to a single staple → washout is explained, not fractured')
  assert.equal(sw!.protein, 'chicken')
})

Deno.test('detectCoverage — ranks the ACTION (rate_meals) above the EXPLANATION (staple_washout)', () => {
  // A single staple (chicken), most meals unrated → BOTH diagnostics apply.
  const mealEvents = [
    proteinMeal(18, 'chicken'),
    proteinMeal(20, 'chicken'),
    proteinMeal(22, 'chicken'),
    ratedProteinMeal(24, 'chicken', 'all'), // 1 rated < floor
  ]
  const symptomEvents = [
    symptom('vomit', at(17, 8)),
    symptom('vomit', at(19, 8)),
    symptom('vomit', at(23, 8)),
  ]
  const diags = detectCoverage(input({ mealEvents, symptomEvents }))
  assert.equal(diags.length, 2)
  assert.equal(diags[0].type, 'rate_meals', 'action leads (it also activates detector ②)')
  assert.equal(diags[1].type, 'staple_washout', 'explanation follows')
})

Deno.test('rankCoverageDiagnostics — action before explanation regardless of input order', () => {
  const sw: StapleWashoutDiagnostic = {
    type: 'staple_washout',
    actionability: 'explanation',
    protein: 'chicken',
    symptomEpisodes: 2,
    stapleSource: 'meals',
  }
  const rm: RateMealsDiagnostic = {
    type: 'rate_meals',
    actionability: 'action',
    ratedMeals: 1,
    ratedMealsNeeded: 4,
  }
  const ranked = rankCoverageDiagnostics([sw, rm])
  assert.equal(ranked[0].type, 'rate_meals')
  assert.equal(ranked[1].type, 'staple_washout')
})

Deno.test('detectCoverage — empty input yields no diagnostics', () => {
  assert.deepEqual(detectCoverage(input({})), [])
})

// ── Diet-structure observations (B-080, descriptive lane Phase 3) ────────────
// Placed in the coverage lane per the §9.3 PM decision. Fixtures = spec §7
// "Diet-structure must pass". The guardrails under test: dark days never count as
// gap days (the ④ fake-rise sibling), the classification floor, FULL suppression on
// diet-trial pets, churn needs active symptoms, and the §5.2 collapse-suppresses-
// {churn, staple} curation. The copy-honesty fixture lives in lib/signalCopy.test.ts.

/** A treat-type feeding on a given day (protein null → never seen by classifyMeals). */
const treatOn = (day: number, hour = 9): MealEvent =>
  meal({ occurredAt: at(day, hour), foodType: 'treat', primaryProtein: null })

/** A meal-type feeding on a given day (varied protein so it never trips staple_washout). */
const mealOn = (day: number, protein = 'chicken', hour = 8): MealEvent =>
  meal({ occurredAt: at(day, hour), foodType: 'meal', primaryProtein: protein })

/** A first-ever-appearance food log (distinct foodItemId) for the churn fixtures. */
const novelFood = (day: number, foodItemId: string): MealEvent =>
  meal({ occurredAt: at(day, 8), foodType: 'meal', foodItemId, primaryProtein: 'chicken' })

// Six treats-only gap days (21–26) + two meal days (28–29), all inside the last-10-day
// window [May 20 12:00, May 30 12:00]. ≥80% classified (all carry a foodType).
const collapseGoldenMeals = (): MealEvent[] => [
  treatOn(21), treatOn(21, 15),
  treatOn(22), treatOn(22, 15),
  treatOn(23), treatOn(23, 15),
  treatOn(24), treatOn(24, 15),
  treatOn(25), treatOn(25, 15),
  treatOn(26), treatOn(26, 15),
  mealOn(28, 'chicken'),
  mealOn(29, 'beef'),
]

Deno.test('detectCoverage — meal_type_collapse golden: 6 treats-only days of the last 10 → fires', () => {
  const diags = detectCoverage(input({ mealEvents: collapseGoldenMeals() }))
  const c = findDiag(diags, 'meal_type_collapse')
  assert.ok(c, 'collapse present')
  assert.equal(c.gapDays, 6)
  assert.equal(c.loggedDays, 8)
  assert.equal(c.treatsPerDayMedian, 2)
  assert.equal(c.windowDays, 10)
})

Deno.test('detectCoverage — meal_type_collapse boundary: 4 gap days silent, 5 gap days fires', () => {
  const fourGap = [
    treatOn(22), treatOn(22, 15),
    treatOn(23), treatOn(23, 15),
    treatOn(24), treatOn(24, 15),
    treatOn(25), treatOn(25, 15),
    mealOn(29),
  ]
  assert.equal(findDiag(detectCoverage(input({ mealEvents: fourGap })), 'meal_type_collapse'), undefined)

  const fiveGap = [...fourGap, treatOn(26), treatOn(26, 15)]
  assert.ok(findDiag(detectCoverage(input({ mealEvents: fiveGap })), 'meal_type_collapse'))
})

Deno.test('detectCoverage — meal_type_collapse: a single stray treat is not a gap day (needs ≥2)', () => {
  // Five days with exactly ONE treat each — below minTreatsPerGapDay, so zero gap days.
  const mealEvents = [treatOn(21), treatOn(22), treatOn(23), treatOn(24), treatOn(25)]
  assert.equal(findDiag(detectCoverage(input({ mealEvents })), 'meal_type_collapse'), undefined)
})

Deno.test('detectCoverage — meal_type_collapse: dark days (no logging) never count as gap days', () => {
  // 4 MIXED days (a meal + treats each → not gap); the other 6 in-window days are DARK
  // (no events at all). "6 of 10 days had no meal" is vacuously true, but the engine must
  // NOT read silence as "treats-only" → silent. (The ④ fake-rise guard's sibling.)
  const mealEvents = [
    mealOn(26), treatOn(26, 15), treatOn(26, 16),
    mealOn(27), treatOn(27, 15), treatOn(27, 16),
    mealOn(28), treatOn(28, 15), treatOn(28, 16),
    mealOn(29), treatOn(29, 15), treatOn(29, 16),
  ]
  assert.equal(findDiag(detectCoverage(input({ mealEvents })), 'meal_type_collapse'), undefined)
})

Deno.test('detectCoverage — meal_type_collapse: below the classification floor (>20% unclassified) → silent', () => {
  // 6 genuine gap days (12 classified treats) but 4 null-foodType feedings drag the
  // classified fraction to 12/16 = 0.75 < 0.8 → the meal/treat split is unreliable, silent.
  const mealEvents = [
    ...collapseGoldenMeals().filter((m) => m.foodType === 'treat'), // the 12 treats only
    meal({ occurredAt: at(27, 10), foodType: null }),
    meal({ occurredAt: at(27, 11), foodType: null }),
    meal({ occurredAt: at(28, 10), foodType: null }),
    meal({ occurredAt: at(28, 11), foodType: null }),
  ]
  assert.equal(findDiag(detectCoverage(input({ mealEvents })), 'meal_type_collapse'), undefined)
})

Deno.test('detectCoverage — diet_structure is FULLY suppressed on a diet-trial pet (both observations)', () => {
  // A fixture that would fire BOTH collapse and churn on a normal pet.
  const mealEvents = [
    ...collapseGoldenMeals(),
    novelFood(18, 'NF1'), novelFood(19, 'NF2'), novelFood(20, 'NF3'),
  ]
  const symptomEvents = [symptom('vomit', at(18, 9)), symptom('vomit', at(20, 9))]
  const diags = detectCoverage(input({ pet: dietTrialDog, mealEvents, symptomEvents }))
  assert.equal(findDiag(diags, 'meal_type_collapse'), undefined)
  assert.equal(findDiag(diags, 'diet_churn'), undefined)
})

Deno.test('detectCoverage — diet_churn golden: 3 new foods with active symptoms → fires', () => {
  const mealEvents = [novelFood(18, 'NF1'), novelFood(19, 'NF2'), novelFood(20, 'NF3')]
  const symptomEvents = [symptom('vomit', at(18, 9)), symptom('vomit', at(20, 9))]
  const c = findDiag(detectCoverage(input({ mealEvents, symptomEvents })), 'diet_churn')
  assert.ok(c, 'churn present')
  assert.equal(c.novelFoodCount, 3)
  assert.equal(c.symptomEpisodesInWindow, 2)
  assert.equal(c.windowDays, 14)
})

Deno.test('detectCoverage — diet_churn is silent without symptoms in-window (never unsolicited diet advice)', () => {
  const mealEvents = [novelFood(18, 'NF1'), novelFood(19, 'NF2'), novelFood(20, 'NF3')]
  assert.equal(findDiag(detectCoverage(input({ mealEvents })), 'diet_churn'), undefined)
})

Deno.test('detectCoverage — diet_churn boundary: 2 new foods silent, 3 fires', () => {
  const symptomEvents = [symptom('vomit', at(18, 9)), symptom('vomit', at(20, 9))]
  const two = [novelFood(18, 'NF1'), novelFood(19, 'NF2')]
  assert.equal(findDiag(detectCoverage(input({ mealEvents: two, symptomEvents })), 'diet_churn'), undefined)
  const three = [...two, novelFood(20, 'NF3')]
  assert.ok(findDiag(detectCoverage(input({ mealEvents: three, symptomEvents })), 'diet_churn'))
})

Deno.test('detectCoverage — diet_churn: a food first seen BEFORE the window is not novel even if it reappears', () => {
  // F0 first appeared on day 9 (well before the 14-day window) and is logged again
  // in-window — it must NOT count toward novelty. Only NF1/NF2 are genuinely new → 2 < 3.
  const mealEvents = [
    novelFood(9, 'F0'),
    novelFood(20, 'F0'), // reappearance, not a first-ever
    novelFood(18, 'NF1'),
    novelFood(19, 'NF2'),
  ]
  const symptomEvents = [symptom('vomit', at(18, 9)), symptom('vomit', at(20, 9))]
  assert.equal(findDiag(detectCoverage(input({ mealEvents, symptomEvents })), 'diet_churn'), undefined)
})

Deno.test('detectCoverage — §5.2 curation: collapse + churn both true → ONE card (collapse), churn suppressed', () => {
  const mealEvents = [
    ...collapseGoldenMeals(),
    novelFood(18, 'NF1'), novelFood(19, 'NF2'), novelFood(20, 'NF3'),
  ]
  const symptomEvents = [symptom('vomit', at(18, 9)), symptom('vomit', at(20, 9))]
  const diags = detectCoverage(input({ mealEvents, symptomEvents }))
  assert.ok(findDiag(diags, 'meal_type_collapse'), 'collapse present')
  assert.equal(findDiag(diags, 'diet_churn'), undefined, 'churn suppressed by collapse (§5.2)')
})

Deno.test('detectCoverage — §5.2 curation: collapse is never co-rendered with staple_washout (collapse wins)', () => {
  // A single-protein meal stream (would fire staple_washout) PLUS treats-only days that
  // fire collapse, with enough symptoms for staple's floor. Collapse must suppress staple.
  const mealEvents = [
    // staple_washout shape: 4 chicken meals (well outside the collapse window so those
    // days aren't treats-only) — established staple, single protein.
    ratedProteinMeal(21, 'chicken', 'all'),
    ratedProteinMeal(22, 'chicken', 'all'),
    ratedProteinMeal(23, 'chicken', 'all'),
    ratedProteinMeal(24, 'chicken', 'all'),
    // collapse shape: 5 later treats-only days (25–29).
    treatOn(25), treatOn(25, 15),
    treatOn(26), treatOn(26, 15),
    treatOn(27), treatOn(27, 15),
    treatOn(28), treatOn(28, 15),
    treatOn(29), treatOn(29, 15),
  ]
  const symptomEvents = [symptom('vomit', at(20, 8)), symptom('vomit', at(21, 8)), symptom('vomit', at(23, 8))]
  const diags = detectCoverage(input({ mealEvents, symptomEvents }))
  assert.ok(findDiag(diags, 'meal_type_collapse'), 'collapse present')
  assert.equal(findDiag(diags, 'staple_washout'), undefined, 'staple suppressed by collapse (§5.2)')
})

Deno.test('rankCoverageDiagnostics — rate_meals (ACTION) still leads diet-structure observations', () => {
  const collapse: MealTypeCollapseDiagnostic = {
    type: 'meal_type_collapse', actionability: 'explanation',
    gapDays: 6, loggedDays: 8, treatsPerDayMedian: 2, windowDays: 10,
  }
  const rm: RateMealsDiagnostic = {
    type: 'rate_meals', actionability: 'action', ratedMeals: 1, ratedMealsNeeded: 4,
  }
  const ranked = rankCoverageDiagnostics([collapse, rm])
  assert.equal(ranked[0].type, 'rate_meals')
  assert.equal(ranked[1].type, 'meal_type_collapse')
})

Deno.test('detectCoverage — meal_type_collapse: window is the trailing W CALENDAR days, gapDays never exceeds windowDays', () => {
  // Adversarial-review regression: with a non-midnight `now`, a raw ms-span window
  // [now − 10d, now] straddles 11 distinct UTC calendar days, which (pre-fix) let
  // gapDays reach 11 against the literal windowDays of 10 → the impossible copy
  // "11 of the last 10 days". 11 consecutive treats-only calendar days (20–30), with
  // day-20 treats placed LATE (after the old ms-window start) so the old code would
  // have counted day 20 as an 11th gap day. The calendar-day window must exclude day 20.
  const now = at(30, 17, 30) // deliberately not midnight
  const mealEvents: MealEvent[] = [treatOn(20, 18), treatOn(20, 20)]
  for (let d = 21; d <= 30; d++) mealEvents.push(treatOn(d, 9), treatOn(d, 14))
  const c = findDiag(detectCoverage(input({ mealEvents, now })), 'meal_type_collapse')
  assert.ok(c, 'collapse present')
  assert.equal(c.windowDays, 10)
  assert.ok(c.gapDays <= c.windowDays, `gapDays ${c.gapDays} must not exceed windowDays ${c.windowDays}`)
  assert.equal(c.gapDays, 10, 'exactly the trailing 10 calendar days [21..30] count; day 20 is excluded')
  assert.equal(c.loggedDays, 10)
})

Deno.test('detectCoverage — diet_churn: a food with an unparseable timestamp row is NOT counted as novel', () => {
  // Adversarial-review regression: F0 was genuinely eaten earlier, but that earlier row
  // has a corrupt timestamp (dropped by the finite-ms filter), leaving only an in-window
  // row — which must NOT make F0 read as novel. Churn errs toward silence. With F0
  // excluded only NF1/NF2 remain (2 < 3 floor) → silent.
  const mealEvents = [
    meal({ occurredAt: 'not-a-date', foodType: 'meal', foodItemId: 'F0', primaryProtein: 'chicken' }),
    novelFood(20, 'F0'),
    novelFood(18, 'NF1'),
    novelFood(19, 'NF2'),
  ]
  const symptomEvents = [symptom('vomit', at(18, 9)), symptom('vomit', at(20, 9))]
  assert.equal(findDiag(detectCoverage(input({ mealEvents, symptomEvents })), 'diet_churn'), undefined)
})

// ── computeHumanFoodProvenance (B-102 PR 5 — off-commercial-diet covariate) ───
//
// NET-NEW clinical work (requirements §7): the engine reads `format` for the first time.
// These tests pin the covariate's HONESTY (denominator attached, numerator ≤ denominator,
// no re-log inflation), its INERTNESS to the live Signal surface (format changes nothing in
// detectSignals — no card), and the never-reassure-on-absence posture (zero is a fact over
// real coverage, returned as data, never as an all-clear).

/** A human_food-format feeding (B-102 PR 5). foodType defaults to 'treat' (people food is usually a treat). */
const humanFoodMeal = (day: number, hour = 13, over: Partial<MealEvent> = {}): MealEvent =>
  meal({ occurredAt: at(day, hour), format: HUMAN_FOOD_FORMAT, foodType: 'treat', ...over })

Deno.test('HUMAN_FOOD_FORMAT — the literal matches the migration-019 enum value', () => {
  assert.equal(HUMAN_FOOD_FORMAT, 'human_food')
})

Deno.test('computeHumanFoodProvenance — counts human-food DAYS over the logged-day denominator', () => {
  const mealEvents = [
    // human food on three distinct days, added OUT of order to prove ascending sort…
    humanFoodMeal(24),
    humanFoodMeal(20),
    humanFoodMeal(22),
    // …plus commercial meals on other days (the denominator, not the numerator).
    proteinMeal(21, 'chicken'),
    proteinMeal(23, 'chicken'),
    proteinMeal(25, 'chicken'),
  ]
  const prov = computeHumanFoodProvenance(input({ mealEvents })) as HumanFoodProvenance
  assert.notEqual(prov, null)
  assert.deepEqual(prov.humanFoodDayKeys, ['2026-05-20', '2026-05-22', '2026-05-24'])
  assert.equal(prov.humanFoodFeedings, 3)
  assert.equal(prov.loggedFeedingDays, 6, 'six distinct logged days (3 human-food + 3 commercial)')
  assert.equal(prov.windowDays, DEFAULT_CONFIG.humanFood.windowDays)
  // The honesty invariant: the numerator can never exceed the denominator.
  assert.ok(prov.humanFoodDayKeys.length <= prov.loggedFeedingDays)
})

Deno.test('computeHumanFoodProvenance — re-logs collapse to ONE day; feedings counted raw (no inflation)', () => {
  // Three deli-meat treats on a single day must read as ONE human-food day, not three —
  // the same re-log-inflation guard the symptom episode collapsing applies.
  const mealEvents = [humanFoodMeal(20, 8), humanFoodMeal(20, 13), humanFoodMeal(20, 18)]
  const prov = computeHumanFoodProvenance(input({ mealEvents })) as HumanFoodProvenance
  assert.deepEqual(prov.humanFoodDayKeys, ['2026-05-20'])
  assert.equal(prov.humanFoodFeedings, 3, 'raw feeding count is preserved as evidence')
  assert.equal(prov.loggedFeedingDays, 1)
})

Deno.test('computeHumanFoodProvenance — provenance is diet-wide (meal / treat / other all count)', () => {
  // Human food given as a meal, a treat, or other ALL count — provenance, not intake (D8).
  const mealEvents = [
    humanFoodMeal(20, 13, { foodType: 'meal' }),
    humanFoodMeal(21, 13, { foodType: 'treat' }),
    humanFoodMeal(22, 13, { foodType: 'other' }),
  ]
  const prov = computeHumanFoodProvenance(input({ mealEvents })) as HumanFoodProvenance
  assert.equal(prov.humanFoodDayKeys.length, 3)
  assert.equal(prov.humanFoodFeedings, 3)
})

Deno.test('computeHumanFoodProvenance — ABSENCE returns a covariate (NOT null), zero numerator over real coverage', () => {
  // No human food, but the pet is eating commercial meals. The covariate must be returned
  // (not null, not suppressed) with an EMPTY numerator and a real denominator — a logged
  // fact, never an all-clear. Reassurance-on-absence is structurally impossible (no copy).
  const mealEvents = [proteinMeal(20, 'chicken'), proteinMeal(21, 'chicken'), proteinMeal(22, 'beef')]
  const prov = computeHumanFoodProvenance(input({ mealEvents })) as HumanFoodProvenance
  assert.notEqual(prov, null)
  assert.deepEqual(prov.humanFoodDayKeys, [])
  assert.equal(prov.humanFoodFeedings, 0)
  assert.equal(prov.loggedFeedingDays, 3, 'denominator reflects real logging coverage, not 0')
})

Deno.test('computeHumanFoodProvenance — a feeding OUTSIDE the window is excluded', () => {
  // windowDays 5, now = May 30 12:00 → window floor = May 26. A human-food day on May 28 is
  // in; one on May 20 is out (and must not appear in the numerator OR the denominator).
  const cfg = { ...DEFAULT_CONFIG, humanFood: { windowDays: 5 } }
  const mealEvents = [humanFoodMeal(28), humanFoodMeal(20), proteinMeal(27, 'chicken')]
  const prov = computeHumanFoodProvenance(input({ mealEvents }), cfg) as HumanFoodProvenance
  assert.deepEqual(prov.humanFoodDayKeys, ['2026-05-28'])
  assert.equal(prov.humanFoodFeedings, 1)
  assert.equal(prov.loggedFeedingDays, 2, 'only May 27 + May 28 are in-window; May 20 is excluded')
  assert.equal(prov.windowDays, 5)
})

Deno.test('computeHumanFoodProvenance — future-dated (clock-skew) and undateable rows are dropped', () => {
  const mealEvents = [
    humanFoodMeal(20), // in-window, past → counted
    humanFoodMeal(31), // May 31 > now (May 30) → future, dropped
    meal({ occurredAt: 'not-a-date', format: HUMAN_FOOD_FORMAT, foodType: 'treat' }), // undateable → dropped
  ]
  const prov = computeHumanFoodProvenance(input({ mealEvents })) as HumanFoodProvenance
  assert.deepEqual(prov.humanFoodDayKeys, ['2026-05-20'])
  assert.equal(prov.humanFoodFeedings, 1)
  assert.equal(prov.loggedFeedingDays, 1, 'neither the future nor the undateable row joins the denominator')
})

Deno.test('computeHumanFoodProvenance — unparseable `now` returns null (cannot window)', () => {
  const prov = computeHumanFoodProvenance(input({ now: 'not-a-date', mealEvents: [humanFoodMeal(20)] }))
  assert.equal(prov, null)
})

Deno.test('computeHumanFoodProvenance — INERT to detectSignals: tagging meals human_food changes no finding', () => {
  // The composition-safety regression (requirements §7: "no insight card"). Hold foodType,
  // protein, timing, attribution constant and flip ONLY `format`. detectSignals must be
  // byte-identical — the covariate is read by computeHumanFoodProvenance and NOWHERE else.
  const stapleChicken = staple(1, 10, 'chicken', 9)
  const beefDays = [2, 4, 6]
  const beefNoFmt = beefDays.map((d) => pMeal(d, 'beef', 10))
  // Same meals, foodType still defaults to 'meal' — ONLY `format` differs.
  const beefHumanFmt = beefDays.map((d) => meal({ occurredAt: at(d, 10), primaryProtein: 'beef', format: HUMAN_FOOD_FORMAT }))
  const symptomEvents = [symptom('vomit', at(2, 11)), symptom('vomit', at(4, 11)), symptom('vomit', at(6, 11))]

  const withoutFmt = input({ mealEvents: [...stapleChicken, ...beefNoFmt], symptomEvents })
  const withFmt = input({ mealEvents: [...stapleChicken, ...beefHumanFmt], symptomEvents })

  const rankedWithout = detectSignals(withoutFmt)
  const rankedWith = detectSignals(withFmt)
  assert.ok(rankedWithout.length >= 1, 'fixture must produce at least one finding to make the test meaningful')
  assert.deepEqual(rankedWith, rankedWithout, 'format must be inert to every detector')

  // No finding type may ever be a human-food card (there is no such type — belt + braces).
  for (const r of rankedWith) {
    assert.ok(!String(r.finding.type).includes('human_food'), 'no human-food finding may reach the card surface')
  }

  // …yet the covariate DID read `format` on the very same input — available, just not a card.
  const prov = computeHumanFoodProvenance(withFmt) as HumanFoodProvenance
  assert.deepEqual(prov.humanFoodDayKeys, ['2026-05-02', '2026-05-04', '2026-05-06'])
})

Deno.test('computeHumanFoodProvenance — non-midnight `now` + boundary feedings: numerator never exceeds denominator (the "11 of 10" guard, regression-locked)', () => {
  // Adversarial-review gap 2: the shipped suite asserted numerator ≤ denominator only on a
  // midnight-ish fixture. This pins the invariant on a NON-midnight `now` with feedings on the
  // window-boundary day and a sub-day future row — the exact shape the sibling
  // detectMealTypeCollapse "11 of the last 10 days" bug lived in.
  const cfg = { ...DEFAULT_CONFIG, humanFood: { windowDays: 5 } }
  // now = May 30 17:30 → window floor = May 26 (todayBucket - 4).
  const customNow = at(30, 17, 30)
  const mealEvents = [
    humanFoodMeal(26, 9), // boundary day, in-window → counted
    humanFoodMeal(25, 23), // May 25 23:00 — one bucket before the window → excluded
    humanFoodMeal(30, 9), // today, before `now` → counted
    humanFoodMeal(30, 20), // today but 20:00 > now 17:30 → sub-day future → excluded
    proteinMeal(27, 'chicken'),
    proteinMeal(29, 'chicken'),
  ]
  const prov = computeHumanFoodProvenance(input({ now: customNow, mealEvents }), cfg) as HumanFoodProvenance
  assert.deepEqual(prov.humanFoodDayKeys, ['2026-05-26', '2026-05-30'])
  assert.equal(prov.humanFoodFeedings, 2)
  assert.equal(prov.loggedFeedingDays, 4, 'May 26, 27, 29, 30 in-window (May 25 excluded)')
  assert.equal(prov.windowDays, 5)
  // The "11 of 10"-class invariants, on a non-midnight now:
  assert.ok(prov.humanFoodDayKeys.length <= prov.loggedFeedingDays, 'numerator ≤ denominator')
  assert.ok(prov.humanFoodDayKeys.length <= prov.windowDays, 'numerator ≤ windowDays')
})

Deno.test('computeHumanFoodProvenance — degenerate windowDays (≤0, fractional) is clamped to a real window, never a silent empty', () => {
  // Adversarial-review gap 1: a window < 1 day is a misconfiguration. It must clamp to a 1-day
  // ("today") window — NOT silently report "no human food ever" over a 0-day span — and the
  // payload must echo the EFFECTIVE window, never the bad input. Unreachable today (config is the
  // hardcoded 60); this guards a FUTURE consumer that wires windowDays from data/UI.
  const mealEvents = [humanFoodMeal(30, 9), humanFoodMeal(20), proteinMeal(30, 'chicken')]
  for (const bad of [0, -5]) {
    const cfg = { ...DEFAULT_CONFIG, humanFood: { windowDays: bad } }
    const prov = computeHumanFoodProvenance(input({ mealEvents }), cfg) as HumanFoodProvenance
    assert.equal(prov.windowDays, 1, `windowDays ${bad} → clamped to 1 (honest, not echoed back)`)
    assert.deepEqual(prov.humanFoodDayKeys, ['2026-05-30'], 'today\'s human food still surfaces — not a silent empty')
    assert.equal(prov.humanFoodFeedings, 1)
    assert.equal(prov.loggedFeedingDays, 1)
  }
  // Fractional windows floor to whole days (5.9 → 5).
  const fracCfg = { ...DEFAULT_CONFIG, humanFood: { windowDays: 5.9 } }
  const frac = computeHumanFoodProvenance(input({ mealEvents: [humanFoodMeal(28), humanFoodMeal(20)] }), fracCfg) as HumanFoodProvenance
  assert.equal(frac.windowDays, 5)
  assert.deepEqual(frac.humanFoodDayKeys, ['2026-05-28'], 'May 28 in a floored-5-day window; May 20 out')
})

// ── SR-4 (B-721 §3.3): computeReflectionDensity — the falling-comparison density gate ──
// The engine-side half of the gate: "days-with-any-log" per week + the comparability
// verdict. Adversarial focus — the verdict may NEVER be false-when-density-rose (that
// would withhold a comparison the data supports), and must be false when this week was
// materially less-logged (fail-toward-escalation: withhold the reassuring fall). Windows
// (windowDays 7): current = [NOW−7d, NOW) = [May23 12:00, May30 12:00); prior = [NOW−14d,
// NOW−7d). Meals at hour 8 on days 24–29 sit cleanly in current; days 17–22 in prior.
// `count` consecutive day numbers from `start` (e.g. daysN(24, 3) → [24, 25, 26]).
const daysN = (start: number, count: number): number[] =>
  Array.from({ length: count }, (_, i) => start + i)
const densityInput = (currentDays: number[], priorDays: number[]): DetectionInput =>
  input({
    mealEvents: [...currentDays, ...priorDays].map((d) => meal({ occurredAt: at(d, 8) })),
  })

Deno.test('computeReflectionDensity — the threshold constant is pinned (a change must be deliberate)', () => {
  assert.equal(DENSITY_COMPARABLE_MIN_RATIO, 0.7)
})

Deno.test('computeReflectionDensity — counts distinct logged days per week, unparseable now → null', () => {
  const d = computeReflectionDensity(densityInput([24, 25, 26], [17, 18, 19, 20]))
  assert.ok(d)
  assert.equal(d!.currentLoggingDays, 3)
  assert.equal(d!.priorLoggingDays, 4)
  assert.equal(computeReflectionDensity(input({ now: 'not-a-date' })), null)
})

Deno.test('computeReflectionDensity — density ROSE or held is ALWAYS comparable (never withholds a supported fall)', () => {
  // current ≥ prior across the whole [3,7] range — comparable must be true every time.
  for (const [cur, pri] of [[3, 3], [4, 3], [5, 3], [7, 3], [4, 4], [6, 5], [7, 6], [7, 7]] as const) {
    const d = computeReflectionDensity(densityInput(daysN(24, cur), daysN(17, pri)))!
    assert.equal(d.comparable, true, `current ${cur} ≥ prior ${pri} must be comparable`)
  }
})

Deno.test('computeReflectionDensity — a mild fall (single day, ≥70%) stays comparable', () => {
  for (const [cur, pri] of [[6, 7], [5, 7], [5, 6], [3, 4], [4, 5]] as const) {
    const d = computeReflectionDensity(densityInput(daysN(24, cur), daysN(17, pri)))!
    assert.equal(d.comparable, true, `${cur}/${pri} = ${(cur / pri).toFixed(2)} ≥ 0.7 → comparable`)
  }
})

Deno.test('computeReflectionDensity — a material fall (<70% of last week) WITHHOLDS the comparison', () => {
  for (const [cur, pri] of [[4, 6], [3, 6], [4, 7], [3, 7], [3, 5]] as const) {
    const d = computeReflectionDensity(densityInput(daysN(24, cur), daysN(17, pri)))!
    assert.equal(d.comparable, false, `${cur}/${pri} = ${(cur / pri).toFixed(2)} < 0.7 → withhold`)
  }
})

Deno.test('computeReflectionDensity — the 0.7 boundary is exact (7→5 comparable, 7→4 withheld)', () => {
  assert.equal(computeReflectionDensity(densityInput(daysN(24, 5), daysN(17, 7)))!.comparable, true) // 5 ≥ 4.9
  assert.equal(computeReflectionDensity(densityInput(daysN(24, 4), daysN(17, 7)))!.comparable, false) // 4 < 4.9
})

Deno.test('computeReflectionDensity — zero prior logging days can only have risen → comparable (no divide-by-zero)', () => {
  const d = computeReflectionDensity(densityInput([24, 25, 26], []))!
  assert.equal(d.priorLoggingDays, 0)
  assert.equal(d.comparable, true)
})

Deno.test('computeReflectionDensity — window boundary matches the reflection detector (NOW−7d), not the calendar', () => {
  // A meal at May23 08:00 is BEFORE currentStart (May23 12:00) → it lands in the PRIOR week,
  // not the current one — proving the window is now-anchored, the same boundary ③/④ use.
  const early = computeReflectionDensity(input({ mealEvents: [meal({ occurredAt: at(23, 8) })] }))!
  assert.equal(early.currentLoggingDays, 0, 'May23 08:00 is before the current window start')
  assert.equal(early.priorLoggingDays, 1, 'it falls in the prior window instead')
  const late = computeReflectionDensity(input({ mealEvents: [meal({ occurredAt: at(23, 13) })] }))!
  assert.equal(late.currentLoggingDays, 1, 'May23 13:00 is after the current window start')
})

Deno.test('computeReflectionDensity — symptom events count toward density too (any-log, not meal-only)', () => {
  const d = computeReflectionDensity(
    input({ symptomEvents: [24, 25].map((day) => symptom('vomit', at(day, 8))), mealEvents: [meal({ occurredAt: at(26, 8) })] }),
  )!
  assert.equal(d.currentLoggingDays, 3, 'two symptom-days + one meal-day = three logged days')
})

// SR-4 (§11) + L3 (CUL-9 §7) — the "no detection/ranking/threshold delta" guarantee, asserted on the
// diff: the DETECTORS return pure findings; the additive `density` / `medContext` / `photoComposition`
// fields are attached ONLY by decorateFinding (post-detection), never by the engine. If a detector
// ever started emitting them, this fails — the exact regression the AC guards against.
Deno.test('SR-4 + L3 — detectors never emit the additive payload fields (decoration is strictly post-hoc)', () => {
  const reflFindings = detectReflections(
    input({
      symptomEvents: [
        symptom('vomit', at(24, 8)), symptom('vomit', at(26, 8)), symptom('vomit', at(28, 8)),
        symptom('vomit', at(17, 8)), symptom('vomit', at(19, 8)), symptom('vomit', at(21, 8)),
      ],
    }),
  )
  assert.equal(reflFindings.length, 1)
  assert.equal('density' in reflFindings[0], false, 'the reflection detector adds no density')

  const corrFindings = detectCorrelations(
    input({
      mealEvents: [
        ...[1, 3, 5, 7, 9, 11, 13].map((d) => setMeal(d, ['salmon'], 9, 'high')),
        ...[2, 4, 6, 8, 10, 12].map((d) => setMeal(d, ['beef'], 9, 'high')),
      ],
      symptomEvents: [2, 4, 6, 8, 10, 12].map((d) => symptom('vomit', at(d, 15))),
    }),
  )
  assert.ok(corrFindings.length >= 1, 'the correlation setup yields a finding')
  for (const f of corrFindings) assert.equal('medContext' in f, false, 'the correlation detector adds no medContext')

  // L3 (CUL-9): the vomit timing detectors emit NO photoComposition — it is decorateFinding's alone.
  const ppFindings = detectPostprandialTiming(input(ppGolden()))
  assert.equal(ppFindings.length, 1)
  assert.equal('photoComposition' in ppFindings[0], false, 'the postprandial detector adds no photoComposition')
  const esFindings = detectEmptyStomachTiming(
    input({
      symptomEvents: [
        midVomit(17),
        longVomit(18), longVomit(19), longVomit(20), longVomit(21), longVomit(22), longVomit(23), longVomit(24),
      ],
      mealEvents: twiceDailyMeals(10, 27),
      timezone: NY,
    }),
  )
  assert.equal(esFindings.length, 1)
  assert.equal('photoComposition' in esFindings[0], false, 'the empty-stomach detector adds no photoComposition')
})

// L3 (CUL-9) — the PIPELINE SEAM the adversarial review found dead. On the LONE empty-stomach card
// (L1 fires, no ⑤, so no timing_story merge), retained food must still render — it is the phenotype
// L3 exists for. It broke because stripInternalOnsets used to delete `longEpisodeOnsets` INSIDE
// detectSignals, before the shell's L3 join could read them; the fix moves the strip to index.ts
// after decoration, so the onsets survive detectSignals's return. This test crosses the exact seam
// (detectSignals → computePhotoComposition → stripInternalOnsets) that index.ts runs — the unit tests
// hand-build findings with onsets and so bypassed it.
Deno.test('L3 seam — retained food renders on the LONE empty_stomach card (onsets survive detectSignals for the join, then strip)', () => {
  const ranked = detectSignals(
    input({
      symptomEvents: [
        midVomit(17),
        longVomit(18), longVomit(19), longVomit(20), longVomit(21), longVomit(22), longVomit(23), longVomit(24),
      ],
      mealEvents: twiceDailyMeals(10, 27),
      timezone: NY,
    }),
  )
  const es = ranked.map((r) => r.finding).find((f) => f.type === 'empty_stomach_timing')
  assert.ok(es && es.type === 'empty_stomach_timing', 'a lone empty_stomach_timing card fires (no ⑤ merge)')
  // The fix: the onsets SURVIVE detectSignals so the shell's L3 join can read them.
  assert.ok(
    es.longEpisodeOnsets && es.longEpisodeOnsets.length >= 2,
    'longEpisodeOnsets survive detectSignals for L3 (they used to be stripped here)',
  )

  // Photograph two of the long episodes with recognizable food, at their exact onsets.
  const [o1, o2] = es.longEpisodeOnsets!
  const analyses: PhotoAnalysisInput[] = [
    { occurredMs: o1, status: 'completed', incidentType: 'vomit', contents: ['partially_digested_food'], bilePresent: 'no' },
    { occurredMs: o2, status: 'completed', incidentType: 'vomit', contents: ['undigested_food'], bilePresent: 'no' },
  ]
  const pc = computePhotoComposition(es, analyses, NOW_MS)
  assert.ok(pc?.retainedFood, 'retained food renders on the lone empty_stomach card (the bug: it was dead in prod)')
  assert.equal(pc!.retainedFood!.count, 2, 'both photographed long episodes show food')
  assert.equal(pc!.retainedFood!.denominator, 2)

  // …and the strip (index.ts's final decoration step) still removes the onsets so they never cache.
  const stripped = stripInternalOnsets([es])[0]
  assert.equal('longEpisodeOnsets' in stripped, false, 'the onsets are stripped before the phrasing/cache/HTTP layer')
})

// L3 (CUL-9) — the pair-hazard: composeTimingStory copies L1's onsets onto a merged card's `long`
// block for the join, and the base-type strip branches never see a timing_story, so those onsets
// would ride to the cache uncaught. stripInternalOnsets must reach into `long` and remove them —
// without mutating the input.
Deno.test('stripInternalOnsets (CUL-9) — strips a merged timing_story\'s long.longEpisodeOnsets, immutably', () => {
  const story: TimingStoryFinding = {
    type: 'timing_story',
    priorityClass: 'insight',
    symptomType: 'vomit',
    bandCounts: { rapid: 2, mid: 2, long: 4 },
    eligibleCount: 8,
    totalEpisodes: 10,
    rapidWindowMinutes: 30,
    longGapHours: 6,
    windowDays: 60,
    rapid: { count: 2, medianMinutesSinceFeeding: 15, lastTwoEligible: false, feedingFormsInEvidence: [] },
    long: { count: 4, medianHoursSinceFeeding: 9, lastTwoEligible: true, afterRefusalCount: 0, feedingFormsInEvidence: [], longEpisodeOnsets: [111, 222] },
    associationalOnly: true,
  }
  const stripped = stripInternalOnsets([story])[0] as TimingStoryFinding
  assert.equal('longEpisodeOnsets' in stripped.long, false, 'the merged story\'s long onsets are stripped')
  assert.deepEqual(story.long.longEpisodeOnsets, [111, 222], 'the input is not mutated (the strip clones `long`)')
})

// ── v1.1-b (CUL-787): computeChronicityCompare — the counted halves INSIDE the safety card ──
//
// The change an easing chronic course shows must be sayable inside ⑦'s own card, because the
// reflection layer is (correctly) muted while any symptom is chronic (§4.4). Adversarial focus:
// (1) the two halves must PARTITION the exact episode set ⑦ counted — no third count of one
// population (C-4); (2) a FALLING pair over a thinner-logged recent half must read
// `comparable: false` (fail toward escalation), while a RISING pair is never gated; (3) the
// collapse-then-window order is what ⑦ uses, so a bout straddling the half boundary lands
// once, in the half its onset is in. Windows (windowDays 56): recent = [NOW−28d, NOW), prior =
// [NOW−56d, NOW−28d). `ago(d)` sits at 11:00 UTC, NOW at 12:00 — so ago(28) is INSIDE recent
// by one hour and ago(56) inside prior by one hour; the exact-boundary cases use ago(d, 12).

/** The Nyx-shaped record (CUL-695 / CUL-787): 12 episodes in the prior 4 weeks, 2 in the recent
 *  4, logged every day — the case the fold discovery found Home structurally unable to say. */
const nyxEasing = (): DetectionInput => {
  const prior = [29, 31, 33, 35, 37, 39, 41, 43, 45, 47, 49, 51].map((d) => vomitAgo(d)) // 12
  const recent = [3, 10].map((d) => vomitAgo(d)) // 2
  const mealEvents: MealEvent[] = []
  for (let d = 0; d <= 55; d++) mealEvents.push(mealAgo(d)) // 28 + 28 logged days
  return input({ symptomEvents: [...prior, ...recent], mealEvents })
}

Deno.test('computeChronicityCompare — the Nyx-shaped easing course: 2 recent, 12 before, density held, comparable', () => {
  const c = computeChronicityCompare(nyxEasing(), 'vomit')!
  assert.deepEqual(c, {
    halfDays: 28,
    recentCount: 2,
    priorCount: 12,
    recentLoggingDays: 28,
    priorLoggingDays: 28,
    comparable: true,
  })
})

Deno.test('computeChronicityCompare — the two halves PARTITION the episode set ⑦ counted (C-4)', () => {
  const inp = nyxEasing()
  const [f] = detectChronicity(inp)
  assert.equal(f.symptomType, 'vomit', 'the course is chronic: span 48 / 14 episodes / recent')
  const c = computeChronicityCompare(inp, 'vomit')!
  assert.equal(c.recentCount + c.priorCount, f.episodeCount, 'no third count of one population')
})

Deno.test('computeChronicityCompare — never a reflection card while chronicity fires, even on an easing course', () => {
  // The whole point of DF-9(b): F2's "second calm card" would reopen the §4.4 valve. With the
  // compare present the valve is untouched — the reflection layer stays blank and ⑦ leads.
  const inp = nyxEasing()
  assert.deepEqual(detectReflections(inp), [], 'the ③ valve holds on an easing chronic course')
  const ranked = detectSignals(inp)
  assert.ok(!ranked.some((r) => r.finding.type === 'reflection'), 'no calm card')
  assert.equal(ranked[0].finding.type, 'symptom_chronicity', 'the safety card leads')
})

Deno.test('computeChronicityCompare — a RISING pair over a dark prior half is comparable (never gated) and prints 0 before', () => {
  // A course that began three weeks ago on an account that logged nothing before it: the prior
  // half is dark (0 logged days), so the pair could only have RISEN — comparable, no divide by 0.
  const symptomEvents = [0, 3, 6, 9, 12, 15, 18, 21, 24].map((d) => vomitAgo(d)) // 9, span 24
  const mealEvents: MealEvent[] = []
  for (let d = 0; d <= 26; d++) mealEvents.push(mealAgo(d))
  const inp = input({ symptomEvents, mealEvents })
  assert.equal(detectChronicity(inp).length, 1, 'the young course is chronic (span 24 ≥ 21)')
  const c = computeChronicityCompare(inp, 'vomit')!
  assert.equal(c.recentCount, 9)
  assert.equal(c.priorCount, 0, 'a half that predates the course prints 0 — a true count, never hidden')
  assert.equal(c.priorLoggingDays, 0)
  assert.equal(c.comparable, true, 'prior half dark ⇒ density cannot have fallen ⇒ comparable')
})

Deno.test('computeChronicityCompare — a FALLING pair over a thinner-logged recent half is NOT comparable, counts still carried', () => {
  // Same 12→2 shape as Nyx, but the recent half was logged on 10 of 28 days (10 < 28 × 0.7):
  // a quieter-looking half may just be a less-logged one, so the pair may not be read at face
  // value — and BOTH counts still travel (S2), the client only swaps the disclosure line.
  const prior = [29, 31, 33, 35, 37, 39, 41, 43, 45, 47, 49, 51].map((d) => vomitAgo(d))
  const recent = [3, 10].map((d) => vomitAgo(d))
  const mealEvents: MealEvent[] = []
  for (let d = 28; d <= 55; d++) mealEvents.push(mealAgo(d)) // prior: 28 logged days
  for (const d of [1, 2, 3, 5, 8, 10, 13, 17, 21, 25]) mealEvents.push(mealAgo(d)) // recent: 10
  const c = computeChronicityCompare(input({ symptomEvents: [...prior, ...recent], mealEvents }), 'vomit')!
  assert.equal(c.recentCount, 2)
  assert.equal(c.priorCount, 12)
  assert.equal(c.recentLoggingDays, 10)
  assert.equal(c.priorLoggingDays, 28)
  assert.equal(c.comparable, false, 'fail toward escalation: the fall is not read at face value')
})

Deno.test('computeChronicityCompare — a mild logging dip (≥ 70%) stays comparable; the gate is the shared SR-4 constant', () => {
  const prior = [29, 33, 37, 41, 45, 49].map((d) => vomitAgo(d))
  const recent = [3, 10].map((d) => vomitAgo(d))
  const mealEvents: MealEvent[] = []
  for (let d = 28; d <= 55; d++) mealEvents.push(mealAgo(d)) // 28
  for (let d = 0; d <= 19; d++) mealEvents.push(mealAgo(d)) // 20 ≥ 28 × 0.7 = 19.6
  const c = computeChronicityCompare(input({ symptomEvents: [...prior, ...recent], mealEvents }), 'vomit')!
  assert.equal(c.recentLoggingDays, 20)
  assert.equal(c.comparable, true)
  assert.equal(20 >= 28 * DENSITY_COMPARABLE_MIN_RATIO, true, 'the same named constant ③ uses')
})

Deno.test('computeChronicityCompare — the half boundary is [now−56d, now−28d) / [now−28d, now): exact-boundary onsets land once', () => {
  // An onset exactly at NOW−28d is the recent half's first instant; exactly NOW−56d is the prior
  // half's first instant; one hour before THAT is outside the lookback entirely (⑦ would not
  // count it either). Built from explicit instants, never a day-number approximation.
  const atOffset = (ms: number): SymptomEvent => symptom('vomit', new Date(NOW_MS - ms).toISOString())
  const symptomEvents = [
    atOffset(28 * DAY_MS), // recentStart exactly → recent
    atOffset(56 * DAY_MS), // priorStart exactly → prior
    // priorStart − 4h → outside. FOUR hours, not one: an outside log within the 3h collapse gap
    // of the exact-boundary onset would MERGE with it into one episode whose onset is outside —
    // which is what ⑦ does too (collapse first, window second), and the straddle test below pins.
    atOffset(56 * DAY_MS + 4 * HOUR_MS),
    ...[3, 10, 17].map((d) => vomitAgo(d)),
    ...[35, 42, 49].map((d) => vomitAgo(d)),
  ]
  const c = computeChronicityCompare(input({ symptomEvents }), 'vomit')!
  assert.equal(c.recentCount, 4, 'three interior + the exact recentStart onset')
  assert.equal(c.priorCount, 4, 'three interior + the exact priorStart onset; the outside one is not counted')
})

Deno.test('computeChronicityCompare — collapse FIRST, window SECOND: a bout straddling the half boundary counts once, in its onset half', () => {
  // Two logs 40 minutes apart across NOW−28d: one at 11:40 (prior half), one at 12:20 (recent).
  // ⑦ collapses them into ONE episode whose onset is the earlier log — so the compare must put
  // exactly one episode in the PRIOR half and none in the recent, never one in each.
  const straddle = [
    symptom('vomit', new Date(NOW_MS - 28 * DAY_MS - 20 * 60_000).toISOString()),
    symptom('vomit', new Date(NOW_MS - 28 * DAY_MS + 20 * 60_000).toISOString()),
  ]
  const base = computeChronicityCompare(input({ symptomEvents: [] }), 'vomit')!
  assert.deepEqual([base.recentCount, base.priorCount], [0, 0])
  const c = computeChronicityCompare(input({ symptomEvents: straddle }), 'vomit')!
  assert.deepEqual([c.recentCount, c.priorCount], [0, 1], 'one episode, in the half its onset is in')
})

Deno.test('computeChronicityCompare — counts ONE symptom type; other signs count as logged days only', () => {
  const symptomEvents = [...[3, 10].map((d) => vomitAgo(d)), ...[5, 12, 33].map((d) => diarrheaAgo(d))]
  const c = computeChronicityCompare(input({ symptomEvents }), 'vomit')!
  assert.deepEqual([c.recentCount, c.priorCount], [2, 0], 'diarrhea never inflates the vomit halves')
  assert.equal(c.recentLoggingDays, 4, 'but a diarrhea log is a logged day (the comparison-gate cell)')
  assert.equal(c.priorLoggingDays, 1)
})

Deno.test('computeChronicityCompare — halfDays is windowDays / 2 and an unparseable now → null', () => {
  assert.equal(computeChronicityCompare(input({}), 'vomit')!.halfDays, DEFAULT_CONFIG.chronicity.windowDays / 2)
  assert.equal(computeChronicityCompare(input({ now: 'not-a-date' }), 'vomit'), null)
})

Deno.test('computeChronicityCompare — the compare is ADDITIVE: ⑦ fires identically with or without it (no detection delta)', () => {
  // Pure function of the input; detectChronicity never reads it. The detector's output on the
  // Nyx fixture is byte-identical to the pre-v1.1-b shape (no `compare` key — the decorate map
  // attaches it in index.ts, after detection).
  const [f] = detectChronicity(nyxEasing())
  assert.equal('compare' in f, false, 'the detector does not attach it — decoration does')
})

// ── CUL-787 adversarial pass (2026-09-03): the three engine breaks it found, pinned ──

Deno.test('computeChronicityCompare — a COUGH card counts cough logs in its own denominator (the receipt names the days that could have shown the sign)', () => {
  // Cat, cough-only logging (cough is in the ⑦ lane but NOT in the ③/④ comparison-gate cell).
  // Before the fix the receipt read "the 4 before: 8 · logged on 0 and 0 of those days" — a
  // receipt denying the logs its own numerator came from.
  const coughAgo = (d: number): SymptomEvent => symptom('cough', ago(d))
  const symptomEvents = [29, 32, 35, 38, 41, 44, 47, 50, 2, 9, 16].map(coughAgo)
  const inp = input({ pet: cat, symptomEvents })
  assert.ok(detectChronicity(inp).some((f) => f.symptomType === 'cough'), 'the cough course fires')
  const c = computeChronicityCompare(inp, 'cough')!
  assert.deepEqual([c.recentCount, c.priorCount], [3, 8])
  assert.deepEqual([c.recentLoggingDays, c.priorLoggingDays], [3, 8], 'every cough day is a logged day for THIS receipt')
})

Deno.test('computeChronicityCompare — a cough card whose prior-half attention was all cough is NOT minted comparable on a 5× fall', () => {
  // Prior half: 10 cough days, no meals. Recent half: 2 coughs + 3 meal days. With cough excluded
  // from the denominator the prior half read as dark (0) and the escape hatch returned
  // comparable: true on a 10 → 2 fall — the reassurance direction on a firm safety card.
  const coughAgo = (d: number): SymptomEvent => symptom('cough', ago(d))
  const symptomEvents = [...[29, 31, 33, 35, 37, 39, 41, 43, 45, 47].map(coughAgo), coughAgo(3), coughAgo(20)]
  const mealEvents = [1, 10, 15].map((d) => mealAgo(d))
  const inp = input({ pet: cat, symptomEvents, mealEvents })
  assert.ok(detectChronicity(inp).some((f) => f.symptomType === 'cough'), 'the cough course fires')
  const c = computeChronicityCompare(inp, 'cough')!
  assert.deepEqual([c.recentCount, c.priorCount], [2, 10])
  assert.deepEqual([c.recentLoggingDays, c.priorLoggingDays], [5, 10])
  assert.equal(c.comparable, false, 'attention collapsed with the fall — the withheld line, never the plain disclosure')
})

Deno.test('computeChronicityCompare — the vomit denominator is byte-identical to the bare comparison-gate cell (no change for pre-taxonomy types)', () => {
  const inp = nyxEasing()
  const c = computeChronicityCompare(inp, 'vomit')!
  const d = computeReflectionDensity(inp)! // reads the bare cell over 7-day windows — same definition of a logged day
  assert.ok(d.currentLoggingDays <= c.recentLoggingDays, 'sanity: a 7-day window never out-counts its 28-day half')
  assert.deepEqual([c.recentLoggingDays, c.priorLoggingDays], [28, 28])
})

Deno.test('computeChronicityCompare — the halves partition episodeCount for EVERY windowDays, odd ones included (property)', () => {
  // Deterministic LCG so the fixture is reproducible; 60 random courses × 5 window widths.
  let seed = 787
  const rnd = (): number => {
    seed = (seed * 1103515245 + 12345) % 2147483648
    return seed / 2147483648
  }
  for (let trial = 0; trial < 60; trial++) {
    const n = 6 + Math.floor(rnd() * 20)
    const symptomEvents: SymptomEvent[] = []
    for (let i = 0; i < n; i++) {
      // Onsets anywhere in the last 60 days at a random hour — some straddle bouts, some outside.
      const ms = NOW_MS - Math.floor(rnd() * 60 * DAY_MS)
      symptomEvents.push(symptom('vomit', new Date(ms).toISOString()))
    }
    const mealEvents: MealEvent[] = []
    for (let d = 0; d <= 60; d++) mealEvents.push(mealAgo(d))
    const inp = input({ symptomEvents, mealEvents })
    for (const windowDays of [55, 56, 57, 49, 63]) {
      const cfg = { ...DEFAULT_CONFIG, chronicity: { ...DEFAULT_CONFIG.chronicity, windowDays } }
      const chron = detectChronicity(inp, cfg).find((f) => f.symptomType === 'vomit')
      if (!chron) continue // below floor — nothing to partition
      const c = computeChronicityCompare(inp, 'vomit', cfg)!
      assert.equal(
        c.recentCount + c.priorCount,
        chron.episodeCount,
        `windowDays ${windowDays}, trial ${trial}: ${c.recentCount} + ${c.priorCount} ≠ ${chron.episodeCount}`,
      )
    }
  }
})
