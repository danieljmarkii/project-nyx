// Unit tests for the Vet Report pure assembly layer (Build Step 9, PR 1).
//
// Run with:  deno test supabase/functions/generate-report/report.test.ts
//
// Uses Deno's built-in test runner + node:assert (bundled — no remote imports),
// so the suite runs in a network-restricted CI/dev container, exactly like
// generate-signal/detection.test.ts. The load-bearing target is the honesty
// invariants (spec §5), the scope cascade (§6), and the §7.1 real-data
// requirements — VALIDATED against a synthetic reconstruction of the live Nyx
// dry-run (the reference for "correct"): 23 vomits → food 12 / bile 5 / hairball 1;
// chronicity fires; no trial → 90-day fallback; empty weight; assessed denominators
// 18 completed / 2 uncertain / 2 failed / 1 pending; same-minute de-dup; free-fed
// B-040; present-only blood/foreign; severity blank.

import { strict as assert } from 'node:assert'
import { kgToLbsNum, lbsToKg } from '../../../lib/weightUnits.ts'
import { weightStory } from '../../../lib/weightStory.ts'
import type { EngineFlags } from '../_shared/engineFlags.ts'
import {
  assembleReport,
  burdenTierFromCard,
  partialDoseVehiclesOf,
  weightChangeOf,
  weightLaneFor,
  partitionCourseDays,
  type PartitionRow,
  buildDetectionInput,
  dedupeEvents,
  drawsStopMark,
  resolveScope,
  type ReportWeightCheckInput,
  FALLBACK_DAYS,
  INTAKE_LOG_CAP,
  summariseIntake,
  normalShortcutDisclosure,
  FAB_STOOL_SPLIT_KEY,
  NORMAL_SHORTCUT_SINCE_DAYS,
  type ReportInput,
  type ReportEventInput,
  type ReportAiAnalysisInput,
  type ReportMedicationInput,
  type ReportMedicationItemInput,
  type ReportDoseInput,
  type TimingFinding,
  recentNotFullyEatenRun,
  proteinSourceOf,
  SYMPTOM_WEEK_MIN_LOGGED_DAYS,
  LATE_LOG_MIN_HOURS,
} from './report.ts'
import { cooperInput, COOPER_NOW } from './cooperDemo.testutil.ts'
import { chronicityFloorsFor, DEFAULT_CONFIG, detectWeightLoss } from '../generate-signal/detection.ts'
import { templateBurden, templateWeightLoss } from '../generate-signal/phrasing.ts'
// The CUL-976 cross-surface guards drive the REAL renderer and assert over its output, not over
// the intermediate snapshot: "one adherence claim per drug per document" is a property of the
// document, and a snapshot-level assertion cannot see a second claim a renderer prints.
import { HOME_DRAWS_WEIGHT_ROW, renderReport } from './render.ts'
import type { FoodFormat } from '../generate-signal/detection.ts'
// The Class-A key, imported so the parity assertion below compares against the REAL
// read-path keying rather than a string literal that could drift from it.
import { canonicalizeProtein as canonicalizeProteinForTest } from '../generate-signal/protein.ts'

// ── Fixture helpers ────────────────────────────────────────────────────────────

const NOW = '2026-07-02T12:00:00Z'
const TZ = 'America/New_York'

/** ISO instant at 14:00Z on a date (10am EDT — same local calendar day as UTC in July). */
function at(date: string, time = '14:00:00'): string {
  return `${date}T${time}Z`
}

let idSeq = 0
function nextId(prefix: string): string {
  idSeq++
  return `${prefix}-${String(idSeq).padStart(4, '0')}`
}

function makeEvent(partial: Partial<ReportEventInput> & { type: string; occurredAt: string }): ReportEventInput {
  return {
    id: partial.id ?? nextId(partial.type),
    type: partial.type,
    occurredAt: partial.occurredAt,
    occurredAtConfidence: partial.occurredAtConfidence ?? 'witnessed',
    occurredAtEarliest: partial.occurredAtEarliest ?? null,
    occurredAtLatest: partial.occurredAtLatest ?? null,
    severity: partial.severity ?? null,
    notes: partial.notes ?? null,
    loggedAt: partial.loggedAt ?? partial.occurredAt,
    meal: partial.meal ?? null,
  }
}

function mkAnalysis(eventId: string, o: Partial<ReportAiAnalysisInput> = {}): ReportAiAnalysisInput {
  return {
    eventId,
    status: o.status ?? 'completed',
    colour: o.colour ?? null,
    contents: o.contents ?? null,
    consistency: o.consistency ?? null,
    bloodPresent: o.bloodPresent ?? null,
    bilePresent: o.bilePresent ?? null,
    foreignMaterialPresent: o.foreignMaterialPresent ?? null,
    foreignMaterialNote: o.foreignMaterialNote ?? null,
    stoolConsistency: o.stoolConsistency ?? null,
    stoolColour: o.stoolColour ?? null,
    stoolBloodPresent: o.stoolBloodPresent ?? null,
    stoolBloodType: o.stoolBloodType ?? null,
    stoolMucusPresent: o.stoolMucusPresent ?? null,
    editedAt: o.editedAt ?? null,
  }
}

/** An empty-but-valid input skeleton; individual tests fill the arrays they need. */
/** Rendered prose with tags stripped and the entities the report writes resolved. */
function plainText(html: string): string {
  return html.replace(/<[^>]*>/g, ' ')
    .replace(/&times;/g, '\u00d7').replace(/&ndash;/g, '\u2013').replace(/&mdash;/g, '\u2014')
    .replace(/&middot;/g, '\u00b7').replace(/&ldquo;|&rdquo;/g, '"').replace(/&rsquo;/g, "'")
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim()
}

function baseInput(overrides: Partial<ReportInput> = {}): ReportInput {
  return {
    now: NOW,
    engineFlags: { on: [], readOk: true },
    timezone: TZ,
    pet: {
      id: 'pet-nyx',
      name: 'Nyx',
      species: 'cat',
      breed: 'Domestic Shorthair',
      sex: 'female',
      dateOfBirth: '2019-04-01',
      weightKg: 4.6, // onboarding snapshot — must NOT surface as a weigh-in
    },
    ownerName: 'Daniel Mark',
    events: [],
    aiAnalyses: [],
    weightChecks: [],
    doses: [],
    medications: [],
    dietTrials: [],
    vetVisits: [],
    feedingArrangements: [],
    conditions: [],
    // CUL-875 — REQUIRED on ReportInput with no default (D3/C-10). The fixture default
    // is the owner's own render with her notes on, which is the shipped app's only
    // caller today; the share-link arm is exercised explicitly where it is tested.
    audience: { kind: 'owner', includeLookNotes: true },
    ...overrides,
  }
}

// ── The Nyx dry-run reconstruction ─────────────────────────────────────────────
// 23 distinct vomit incidents over ~7 recent weeks + 3 same-minute duplicate logs
// (26 raw rows → 23 deduped). Phenotype: 12 food / 5 bile / 1 hairball (= 18
// completed) + 2 uncertain + 2 failed + 1 pending. Free-fed duck + RC Weight
// (chicken). Chicken-dominant discrete treats + a few tuna meals (staple washout).

const VOMIT_DAYS = [
  '2026-05-14', '2026-05-15', '2026-05-16', '2026-05-19', '2026-05-21',
  '2026-05-23', '2026-05-26', '2026-05-28', '2026-05-30', '2026-06-02',
  '2026-06-04', '2026-06-06', '2026-06-09', '2026-06-11', '2026-06-13',
  '2026-06-16', '2026-06-18', '2026-06-21', '2026-06-23', '2026-06-25',
  '2026-06-27', '2026-06-29', '2026-06-30',
] // 23 distinct days

interface VomitSpec {
  status: 'completed' | 'uncertain' | 'failed' | 'pending'
  category?: 'food' | 'bile' | 'hairball'
  blood?: string // vomit_blood
  foreign?: string // vomit_tristate
  foreignNote?: string | null
  consistency?: string
  edited?: boolean
}

// Index → phenotype spec. 0–11 food, 12–16 bile, 17 hairball, 18–19 uncertain, 20–21 failed, 22 pending.
function vomitSpecFor(i: number): VomitSpec {
  if (i <= 11) {
    return {
      status: 'completed',
      category: 'food',
      blood: 'none_visible',
      // index 5 carries a possible-foreign flag (the real Nyx "possible-foreign photo");
      // index 4 carries an `unsure` foreign that must NEVER be folded into a present count.
      foreign: i === 5 ? 'yes' : i === 4 ? 'unsure' : 'no',
      foreignNote: i === 5 ? 'possible plastic fragment' : null,
      consistency: 'chunky',
      edited: i === 0, // one owner-reviewed field
    }
  }
  if (i <= 16) {
    // bile: `unsure` blood on two of them — the exact values §5.9 forbids folding into "0 of N".
    return { status: 'completed', category: 'bile', blood: i <= 14 ? 'unsure' : 'none_visible', foreign: 'no', consistency: 'foamy' }
  }
  if (i === 17) return { status: 'completed', category: 'hairball', blood: 'none_visible', foreign: 'no', consistency: 'soft_formed' }
  if (i <= 19) return { status: 'uncertain' }
  if (i <= 21) return { status: 'failed' }
  return { status: 'pending' }
}

function contentsForCategory(cat: 'food' | 'bile' | 'hairball'): string[] {
  if (cat === 'food') return ['partially_digested_food']
  if (cat === 'bile') return ['bile']
  return ['hair']
}

function buildNyxInput(): ReportInput {
  idSeq = 0
  const events: ReportEventInput[] = []
  const aiAnalyses: ReportAiAnalysisInput[] = []

  VOMIT_DAYS.forEach((day, i) => {
    const spec = vomitSpecFor(i)
    const id = `vomit-${String(i).padStart(2, '0')}`
    events.push(makeEvent({ id, type: 'vomit', occurredAt: at(day), severity: null }))
    aiAnalyses.push({
      eventId: id,
      status: spec.status,
      colour: spec.status === 'completed' ? 'yellow' : null,
      contents: spec.category ? contentsForCategory(spec.category) : null,
      consistency: spec.consistency ?? null,
      bloodPresent: spec.blood ?? null,
      bilePresent: spec.category === 'bile' ? 'yes' : spec.category === 'food' ? 'no' : null,
      foreignMaterialPresent: spec.foreign ?? null,
      foreignMaterialNote: spec.foreignNote ?? null,
      stoolConsistency: null, stoolColour: null, stoolBloodPresent: null, stoolBloodType: null, stoolMucusPresent: null,
      editedAt: spec.edited ? at(day, '15:00:00') : null,
    })
  })

  // 3 same-minute duplicate logs (May 15, May 30, Jun 21) — +30s, no analysis.
  for (const day of ['2026-05-15', '2026-05-30', '2026-06-21']) {
    events.push(makeEvent({ id: nextId('vomit-dup'), type: 'vomit', occurredAt: at(day, '14:00:30'), severity: null }))
  }

  // Chicken-dominant discrete treats (Temptations chicken) across the window.
  const treatDays = [
    '2026-05-15', '2026-05-18', '2026-05-20', '2026-05-22', '2026-05-25',
    '2026-05-27', '2026-05-29', '2026-06-01', '2026-06-03', '2026-06-05',
    '2026-06-08', '2026-06-10', '2026-06-12', '2026-06-15', '2026-06-17',
    '2026-06-19', '2026-06-22', '2026-06-24', '2026-06-26', '2026-06-28',
  ]
  for (const day of treatDays) {
    events.push(
      makeEvent({
        type: 'meal',
        occurredAt: at(day, '09:00:00'),
        meal: {
          foodItemId: 'food-chicken-treat',
          intakeRating: null,
          quantity: null,
          foodType: 'treat',
          format: 'treat',
          primaryProtein: 'chicken',
          brand: 'Temptations',
          productName: 'Chicken',
        },
      }),
    )
  }
  // A few tuna meals (rated) — provides correlation contrast; chicken still ≥80% of discrete feedings.
  ;[
    ['2026-05-18', 'all'],
    ['2026-06-05', 'most'],
    ['2026-06-20', 'all'],
  ].forEach(([day, rating]) => {
    events.push(
      makeEvent({
        type: 'meal',
        occurredAt: at(day, '18:00:00'),
        meal: {
          foodItemId: 'food-tuna',
          intakeRating: rating as 'all' | 'most',
          quantity: 'normal',
          foodType: 'meal',
          format: 'wet_canned',
          primaryProtein: 'tuna',
          brand: 'Fancy Feast',
          productName: 'Tuna',
        },
      }),
    )
  })

  return baseInput({
    events,
    aiAnalyses,
    feedingArrangements: [
      {
        id: 'arr-duck',
        foodItemId: 'food-duck',
        method: 'free_choice',
        activeFrom: '2026-03-01',
        activeUntil: null,
        isShared: false,
        primaryProtein: 'duck',
        foodLabel: "Nature's Variety Duck",
      },
      {
        id: 'arr-rc',
        foodItemId: 'food-rc-weight',
        method: 'free_choice',
        activeFrom: '2026-03-01',
        activeUntil: null,
        isShared: false,
        primaryProtein: 'chicken',
        foodLabel: 'Royal Canin Weight Care',
      },
    ],
  })
}

// ── Tests ───────────────────────────────────────────────────────────────────────

Deno.test('Nyx dry-run — scope falls to the 90-day fallback (no trial, no visit)', () => {
  const snap = assembleReport(buildNyxInput())
  assert.equal(snap.scope.basis, 'fallback_90d')
  assert.equal(snap.scope.windowDays, FALLBACK_DAYS)
  assert.equal(snap.scope.endDate, '2026-07-02')
  assert.equal(snap.clinicalQuestion.question, 'symptom_monitoring')
  assert.equal(snap.scope.isCustomOverride, false)
  assert.equal(snap.scope.outOfWindowSymptomCount, 0) // guard silent on the principled default
})

Deno.test('Nyx dry-run — signalment: owner name present, neuter NOT recorded, no onboarding weight', () => {
  const snap = assembleReport(buildNyxInput())
  assert.equal(snap.signalment.ownerName, 'Daniel Mark')
  assert.equal(snap.signalment.neuterStatus, 'not_recorded') // §7.1: not stored → never guessed
  // §7.1: pets.weight_kg (4.6) must NOT surface as a weigh-in — no weight_checks exist.
  assert.equal(snap.signalment.latestWeight, null)
  assert.equal(snap.weight.isEmpty, true)
  assert.equal(snap.weight.trend, null)
  assert.equal(snap.atAGlance.weightState, 'empty')
})

Deno.test('CUL-979 — the household passes through assembly as counts by species; absent ⇒ null, never "one pet"', () => {
  const two = assembleReport(
    baseInput({ household: { others: [{ species: 'dog', count: 1 }, { species: 'cat', count: 1 }, { species: 'other', count: 0 }], complete: true } }),
  )
  // The subject's own species leads (it is the "other cat" a vet asks about first), a zero
  // count is dropped (a species with nobody in it is not a fact about the household), and
  // the shape carries nothing a name or an id could hide in.
  assert.deepEqual(two.signalment.household, {
    others: [{ species: 'cat', count: 1 }, { species: 'dog', count: 1 }],
    complete: true,
  })
  assert.equal(assembleReport(baseInput()).signalment.household, null)
  assert.deepEqual(
    assembleReport(baseInput({ household: { others: [], complete: true } })).signalment.household,
    { others: [], complete: true },
  )
})

Deno.test('Nyx dry-run — de-dup collapses the 3 same-minute duplicate vomit logs (26 raw → 23)', () => {
  const snap = assembleReport(buildNyxInput())
  const vomit = snap.symptoms.find((s) => s.type === 'vomit')
  assert.ok(vomit)
  assert.equal(vomit!.count, 23) // 26 raw rows, 3 collapsed
  // The three collapsed incidents carry dupCount 2; every other vomit carries 1.
  const dupEntries = snap.provenance.symptomLog.filter((e) => e.type === 'vomit' && e.dupCount === 2)
  assert.equal(dupEntries.length, 3)
  assert.equal(snap.provenance.symptomLog.filter((e) => e.type === 'vomit').length, 23)
})

Deno.test('Nyx dry-run — vomit phenotype: 12 food / 5 bile / 1 hairball over the ASSESSED (completed) set', () => {
  const snap = assembleReport(buildNyxInput())
  const p = snap.vomitPhenotype
  assert.ok(p)
  assert.equal(p!.totalIncidents, 23)
  assert.equal(p!.withAnalysis, 23)
  assert.deepEqual(p!.states, { completed: 18, uncertain: 2, failed: 2, pending: 1 }) // §5.10 four distinct states
  assert.equal(p!.assessedCount, 18) // the assessed denominator
  assert.equal(p!.contentsMix.food, 12)
  assert.equal(p!.contentsMix.bile, 5)
  assert.equal(p!.contentsMix.hairball, 1)
  // Contents mix sums to the ASSESSED count, never the raw 23 (§5.10).
  const mixSum = Object.values(p!.contentsMix).reduce((a, b) => a + b, 0)
  assert.equal(mixSum, 18)
  assert.equal(p!.reviewedCount, 1) // one edited/owner-reviewed field
})

Deno.test('§5.9 present-only — a possible-foreign flag is present; `unsure` blood/foreign are NEVER folded into a count', () => {
  const snap = assembleReport(buildNyxInput())
  const p = snap.vomitPhenotype!
  // One real foreign-present incident; the `unsure` foreign (index 4) is excluded.
  assert.equal(p.foreignPresent.length, 1)
  assert.equal(p.foreignPresent[0].note, 'possible plastic fragment')
  // NO blood present: every value is none_visible or unsure — never fresh_red/coffee_ground.
  assert.equal(p.bloodPresent.length, 0)
  // The present-only structure exposes ONLY present incidents — a "0 of N" is unrepresentable.
  assert.ok(Array.isArray(p.bloodPresent))
})

Deno.test('Nyx dry-run — chronicity fires (safety-leads slot), foreign leads it, no false all-clear', () => {
  const snap = assembleReport(buildNyxInput())
  const kinds = snap.safetyFlags.map((f) => f.kind)
  assert.ok(kinds.includes('chronicity'), `expected chronicity, got ${kinds.join(',')}`)
  assert.ok(kinds.includes('present_foreign'))
  // Present-foreign LEADS the safety band (§2 present-only decision).
  assert.equal(snap.safetyFlags[0].kind, 'present_foreign')
  const chron = snap.safetyFlags.find((f) => f.kind === 'chronicity')
  assert.equal(chron?.kind === 'chronicity' && chron.symptomType, 'vomit')
  // Same-symptom worsening is suppressed by chronicity (never two redundant vomit safety cards).
  assert.equal(kinds.filter((k) => k === 'symptom_worsening').length, 0)
})

Deno.test('Nyx dry-run — correlation reuse: chicken staple washes out → no established threshold', () => {
  const snap = assembleReport(buildNyxInput())
  assert.equal(snap.correlation.hasEstablished, false)
  assert.equal(snap.correlation.noThreshold, true)
  assert.equal(snap.correlation.established.length, 0)
  // The reused staple-washout diagnostic names the staple for the honest render.
  assert.equal(snap.correlation.stapleProtein, 'chicken')
})

Deno.test('Nyx dry-run — free-fed B-040: intake not directly observed; severity always blank', () => {
  const snap = assembleReport(buildNyxInput())
  assert.equal(snap.diet.freeFed.length, 2)
  assert.equal(snap.diet.intakeNotDirectlyObserved, true)
  // Every vomit severity is unrated → blank in the log, and NO average field exists anywhere.
  const vomitLog = snap.provenance.symptomLog.filter((e) => e.type === 'vomit')
  assert.ok(vomitLog.every((e) => e.severity === null))
  // Confounders (appendix B) surface the treats + human food; here 20 chicken treats.
  assert.ok(snap.provenance.proteinExposureTally['chicken'] >= 20)
})

Deno.test('§5.1 denominators — every symptom aggregate carries windowDays + loggedDays', () => {
  const snap = assembleReport(buildNyxInput())
  assert.ok(snap.symptoms.length > 0)
  for (const s of snap.symptoms) {
    assert.equal(s.windowDays, snap.scope.windowDays)
    assert.ok(s.loggedDays > 0)
    assert.ok(s.loggedDays <= s.windowDays)
    // Weekly buckets sum to the incident count (bar heights partition the window).
    assert.equal(s.weeklyBuckets.reduce((a, b) => a + b, 0), s.count)
    assert.equal(s.weeklyBuckets.length, s.bucketStartDates.length)
  }
})

Deno.test('de-dup — a bout logged twice keeps the COMPLETED analysis, not the empty duplicate', () => {
  idSeq = 0
  const completedId = 'v-completed'
  const dupId = 'v-dup'
  const events: ReportEventInput[] = [
    makeEvent({ id: completedId, type: 'vomit', occurredAt: at('2026-06-01', '08:00:00') }),
    makeEvent({ id: dupId, type: 'vomit', occurredAt: at('2026-06-01', '08:00:20') }),
  ]
  const completed = new Set([completedId])
  const { events: survivors, droppedEventIds } = dedupeEvents(events, completed)
  assert.equal(survivors.length, 1)
  assert.equal(survivors[0].id, completedId) // representative = the completed-AI event
  assert.equal(survivors[0].dupCount, 2)
  assert.ok(droppedEventIds.has(dupId))
})

// ── B-213: intake-decline duration + recent-meals intake appendix ──────────────

/** A rated 'meal'-type meal event (B-213 intake fixtures). */
function ratedMealEvent(date: string, time: string, rating: 'all' | 'most' | 'some' | 'picked' | 'refused'): ReportEventInput {
  return makeEvent({
    type: 'meal',
    occurredAt: at(date, time),
    meal: {
      foodItemId: 'rc-chicken',
      intakeRating: rating,
      quantity: null,
      foodType: 'meal',
      format: null,
      primaryProtein: 'chicken',
      brand: 'Royal Canin',
      productName: 'Chicken',
    },
  })
}

Deno.test('B-213 — assembleReport threads lastFullMealIso + hoursSinceLastFullMeal + intakeLog on a decline', () => {
  idSeq = 0
  // A cat that ate fully through late June, then refused on Jul 2 (recent low day) → the
  // consecutive-low intake flag fires. Last full meal = Jun 30 08:00Z; now = Jul 2 12:00Z ⇒ 52 h.
  const events: ReportEventInput[] = [
    ratedMealEvent('2026-06-22', '08:00:00', 'all'),
    ratedMealEvent('2026-06-24', '08:00:00', 'all'),
    ratedMealEvent('2026-06-26', '08:00:00', 'all'),
    ratedMealEvent('2026-06-28', '08:00:00', 'all'),
    ratedMealEvent('2026-06-30', '08:00:00', 'all'), // the last FULL meal
    ratedMealEvent('2026-07-02', '08:00:00', 'refused'), // recent low day
  ]
  const snap = assembleReport(baseInput({ events }))

  const flag = snap.safetyFlags.find((f) => f.kind === 'intake_decline')
  assert.ok(flag && flag.kind === 'intake_decline', 'the intake-decline flag fires')
  assert.equal(flag.lastFullMealIso, '2026-06-30T08:00:00Z', 'the most recent fully-eaten meal')
  assert.equal(flag.hoursSinceLastFullMeal, 52, 'gap from the window end to the last full meal, whole hours')

  // The intake appendix log is populated (most-recent-first), so the page-1 figures trace.
  assert.equal(snap.provenance.intakeLog.length, 6, 'all six rated meals line-item')
  assert.equal(snap.provenance.intakeLog[0].intakeRating, 'refused', 'most recent first')
  assert.equal(snap.provenance.intakeLogHiddenOlder, 0)
  // The Jun 30 `all` meal is the tagged anchor and matches the page-1 lastFullMealIso (traceable).
  const anchor = snap.provenance.intakeLog.find((e) => e.isLastFullMeal)
  assert.ok(anchor && anchor.occurredAt === flag.lastFullMealIso, 'the tagged anchor IS the page-1 last full meal')
  assert.equal(anchor.pinned, false, 'in-cap anchor is not pinned')
  assert.equal(snap.provenance.intakeLog.filter((e) => e.isLastFullMeal).length, 1)
  // Every intake-log entry carries a real rating (no fabricated rows).
  for (const e of snap.provenance.intakeLog) assert.ok(e.occurredAt && e.intakeRating)
})

// ── CUL-1086: the report's intake flag reads Home's meals ──────────────────────

/** A rated meal of a named food (the B-213 helper is pinned to one food). */
function ratedMealOf(
  foodItemId: string,
  date: string,
  time: string,
  rating: 'all' | 'most' | 'some' | 'picked' | 'refused',
): ReportEventInput {
  return makeEvent({
    type: 'meal',
    occurredAt: at(date, time),
    meal: {
      foodItemId,
      intakeRating: rating,
      quantity: null,
      foodType: 'meal',
      format: null,
      primaryProtein: foodItemId === 'fi-kibble' ? 'chicken' : 'duck',
      brand: foodItemId === 'fi-kibble' ? 'Bowl' : 'Trial',
      productName: foodItemId === 'fi-kibble' ? 'Kibble' : 'Wet',
    },
  })
}

const KIBBLE_BOWL_DOWN: ReportInput['feedingArrangements'][number] = {
  id: 'fa-kibble', foodItemId: 'fi-kibble', method: 'free_choice', foodLabel: 'Bowl Kibble',
  createdAt: '2026-01-01T09:00:00Z', activeFrom: '2026-01-01', activeUntil: null, isShared: false, primaryProtein: 'chicken',
}

Deno.test('CUL-1086 — the report hands detection each free-choice bowl\'s food and creation instant', () => {
  const arrangements: ReportInput['feedingArrangements'] = [
    KIBBLE_BOWL_DOWN,
    // meal_fed is vet-report metadata; its intake IS the discrete meal stream, so never a span.
    { ...KIBBLE_BOWL_DOWN, id: 'fa-mealfed', foodItemId: 'fi-wet', method: 'meal_fed' },
  ]
  const det = buildDetectionInput(
    baseInput({ feedingArrangements: arrangements }),
    resolveScope(baseInput()),
    [],
    new Set(),
  )
  assert.deepEqual(
    (det.feedingArrangements ?? []).map((a) => [a.foodItemId, a.createdAt, a.endedAt]),
    [['fi-kibble', '2026-01-01T09:00:00Z', null]],
  )
  // The pull must select the instant, or every span opens at midnight: the query is the one
  // part a test cannot drive, so its column list is pinned (a source scan, stated as one).
  const src = Deno.readTextFileSync(new URL('./index.ts', import.meta.url))
  assert.match(src, /'feeding_arrangements'[\s\S]{0,200}?`id, food_item_id, method, created_at, ended_at,/)
})

Deno.test('CUL-1086 by date — a bowl put down AFTER a past window never erases that window\'s flag', () => {
  idSeq = 0
  // The adversarial pass's report case: June's kibble was meal-fed, eaten fully, then refused on
  // Jun 14. The owner put a bowl of it down on Jun 25. A report over Jun 5 – Jun 14 read June's
  // meals against the September bowl, lost the flag and said nothing about why.
  const events: ReportEventInput[] = []
  for (const d of ['2026-06-05', '2026-06-06', '2026-06-07', '2026-06-08', '2026-06-09', '2026-06-10', '2026-06-11', '2026-06-12', '2026-06-13']) {
    events.push(ratedMealOf('fi-kibble', d, '12:00:00', 'all'))
  }
  events.push(ratedMealOf('fi-kibble', '2026-06-14', '08:00:00', 'refused'), ratedMealOf('fi-kibble', '2026-06-14', '12:00:00', 'refused'))
  const window = { startDate: '2026-06-05', endDate: '2026-06-14' }
  const laterBowl = { ...KIBBLE_BOWL_DOWN, createdAt: '2026-06-25T09:00:00Z', activeFrom: '2026-06-25' }

  const without = assembleReport(baseInput({ events, requestedWindow: window }))
  assert.ok(without.safetyFlags.some((f) => f.kind === 'intake_decline'), 'the fixture flags June')

  const snap = assembleReport(baseInput({ events, requestedWindow: window, feedingArrangements: [laterBowl] }))
  assert.ok(snap.safetyFlags.some((f) => f.kind === 'intake_decline'), 'a later bowl cannot reach back into June')
  assert.equal(snap.provenance.intakeLogFreeFedExcluded, 0)
  assert.ok(!plainText(renderReport(snap)).includes('free-fed bowl'), 'and no bowl sentence about a bowl that was not down')
})

Deno.test('CUL-1086 — a free-fed "ate it all" no longer hides the drop on the report; the bowl rows are listed, marked, never the anchor', () => {
  idSeq = 0
  // The watched wet food: "all" through Jul 1, "picked" today. The kibble bowl is down and
  // rated "all" every day, today included — the bowl that held the flag off before.
  const events: ReportEventInput[] = []
  for (const d of ['2026-06-24', '2026-06-25', '2026-06-26', '2026-06-27', '2026-06-28', '2026-06-29', '2026-06-30', '2026-07-01']) {
    events.push(ratedMealOf('fi-wet', d, '08:00:00', 'all'), ratedMealOf('fi-kibble', d, '10:00:00', 'all'))
  }
  events.push(ratedMealOf('fi-wet', '2026-07-02', '08:00:00', 'picked'), ratedMealOf('fi-kibble', '2026-07-02', '10:00:00', 'all'))

  // The defect, proven on the same record: without the arrangement nothing is excluded.
  const before = assembleReport(baseInput({ events }))
  assert.ok(!before.safetyFlags.some((f) => f.kind === 'intake_decline'), 'the bowl held the flag off')

  const snap = assembleReport(baseInput({ events, feedingArrangements: [KIBBLE_BOWL_DOWN] }))
  const flag = snap.safetyFlags.find((f) => f.kind === 'intake_decline')
  assert.ok(flag && flag.kind === 'intake_decline', 'the drop reaches the report')
  // The anchor is the last WET "all" (Jul 1 08:00Z), never the kibble two hours later.
  assert.equal(flag.lastFullMealIso, '2026-07-01T08:00:00Z')

  // The bowl rows stay in the list, marked and dated, so a vet can weigh a bowl "ate it all"
  // later than the anchor (cold read); they are never the anchor and never in the trajectory.
  assert.equal(snap.provenance.intakeLogScope, 'intake_flag')
  assert.equal(snap.provenance.intakeLog.length, 18)
  const bowlRows = snap.provenance.intakeLog.filter((e) => e.notCountedFreeFed)
  assert.equal(bowlRows.length, 9)
  assert.ok(bowlRows.every((e) => e.foodLabel === 'Bowl Kibble' && !e.isLastFullMeal))
  assert.equal(snap.provenance.intakeLogFreeFedExcluded, 9)
  const anchor = snap.provenance.intakeLog.find((e) => e.isLastFullMeal)
  assert.equal(anchor?.occurredAt, flag.lastFullMealIso, 'the tagged row IS page 1\'s last full meal')
  // A bowl "all" (Jul 2 10:00Z) is dated AFTER the anchor and is on the page to be weighed.
  assert.ok(bowlRows.some((e) => e.occurredAt === '2026-07-02T10:00:00Z'))

  const text = plainText(renderReport(snap))
  // Page 1: the flag says what it did not count, beside the claim it scopes.
  assert.ok(
    // Two of them (Jul 1 10:00Z, Jul 2 10:00Z) fall after the Jul 1 08:00Z anchor, inside the stated gap.
    text.includes('9 ratings of a free-fed bowl are not counted here: intake from a bowl left down is not directly observed; 2 of them fall after the last full meal (dated in appendix E).'),
  )
  // The trajectory is the counted wet meals only: "ate it all" on Jun 30 and Jul 1, then "picked at it".
  assert.ok(text.includes('Recent rated meals declined: ate it all → ate it all → ate it all → picked at it.'))
  // The list says what its marked rows are.
  assert.ok(
    /Rows marked "free-fed bowl" are ratings of a bowl left down \( ?9 ?in this window\): intake from it is not directly observed, so the flag does not count them and none is the last full meal\./.test(text),
  )
  // Mutation twin: without the arrangement nothing is marked and neither sentence renders.
  const plain = assembleReport(baseInput({ events: events.filter((e) => e.meal?.foodItemId !== 'fi-kibble') }))
  assert.equal(plain.provenance.intakeLogFreeFedExcluded, 0)
  assert.ok(!plainText(renderReport(plain)).includes('free-fed bowl'))
})

Deno.test('CUL-1086 — a bowl rated four times a day never pushes the counted meals off the list', () => {
  idSeq = 0
  // The adversarial pass's count case: 32 bowl rows shown, 8 counted, 19 hidden. The cap now
  // runs over the counted rows; the bowl's rows sit beside them and are counted apart.
  const events: ReportEventInput[] = []
  const days: string[] = []
  for (let d = 20; d <= 30; d++) days.push(`2026-06-${d}`)
  days.push('2026-07-01')
  for (const d of days) {
    events.push(ratedMealOf('fi-wet', d, '08:00:00', 'all'), ratedMealOf('fi-wet', d, '20:00:00', 'all'))
    for (const h of ['06', '11', '16', '21']) events.push(ratedMealOf('fi-kibble', d, `${h}:00:00`, 'all'))
  }
  events.push(ratedMealOf('fi-wet', '2026-07-02', '08:00:00', 'picked'))
  for (const h of ['06', '11']) events.push(ratedMealOf('fi-kibble', '2026-07-02', `${h}:00:00`, 'all'))

  const snap = assembleReport(baseInput({ events, feedingArrangements: [KIBBLE_BOWL_DOWN] }))
  const flag = snap.safetyFlags.find((f) => f.kind === 'intake_decline')
  assert.ok(flag && flag.kind === 'intake_decline')
  const log = snap.provenance.intakeLog
  const counted = log.filter((e) => !e.notCountedFreeFed)
  // Every one of the 25 counted meals is on the page; none hidden.
  assert.equal(counted.length, 25)
  assert.equal(snap.provenance.intakeLogHiddenOlder, 0)
  // 50 bowl ratings in the window, at most the cap shown, and the page says both numbers.
  assert.equal(snap.provenance.intakeLogFreeFedExcluded, 50)
  assert.equal(log.filter((e) => e.notCountedFreeFed).length, 40)
  // After the Jul 1 20:00 anchor: Jul 1 21:00, Jul 2 06:00 and 11:00.
  assert.equal(flag.lastFullMealIso, '2026-07-01T20:00:00Z')
  assert.equal(snap.provenance.intakeLogFreeFedAfterAnchor, 3)
  // Most recent first, the anchor tagged, never a bowl row.
  const times = log.map((e) => Date.parse(e.occurredAt))
  assert.deepEqual(times, [...times].sort((a, b) => b - a))
  assert.ok(log.find((e) => e.isLastFullMeal && !e.notCountedFreeFed))
  const text = plainText(renderReport(snap))
  assert.ok(text.includes('3 of them fall after the last full meal'))
  // Cold read r3: the sentence follows the one that names the last full meal, never before it,
  // and the caption's split says "watched", not "counted by the flag" (page 1's baseline count
  // is a subset of these rows and would read as a second, contradicting flag count).
  assert.ok(text.indexOf('The most recent fully-eaten meal was') < text.indexOf('ratings of a free-fed bowl are not counted here'))
  assert.ok(/\( ?25 ?watched, ?40 ?free-fed bowl\)/.test(text))
  assert.ok(!text.includes('counted by the flag'))
  assert.ok(/Rows marked "free-fed bowl" are ratings of a bowl left down \( ?50 ?in this window, ?40 ?shown\)/.test(text))
})

Deno.test('CUL-1086 by instant — ahead of UTC, a watched meal the day after take-up is the anchor on both sides', () => {
  idSeq = 0
  // Round 2 probe 3 and round 3 finding D (Australia/Sydney): the bowl came up Sun Jun 21 at
  // 07:00 local (Jun 20 21:00Z); the only "ate it all" in the Jun 22 – Jul 2 window is the kibble
  // at Mon Jun 22 08:00 local (Jun 21 22:00Z), a meal the owner watched a day after take-up.
  // Round 2's detector counted it while the appendix hid it; round 3's called it a bowl rating.
  // With the toggle-off instant recorded it is what it is: a watched full meal, on both sides.
  const events: ReportEventInput[] = [ratedMealOf('fi-kibble', '2026-06-21', '22:00:00', 'all')]
  for (const d of ['2026-06-22', '2026-06-23', '2026-06-24', '2026-06-25', '2026-06-26', '2026-06-27', '2026-06-28', '2026-06-29', '2026-06-30', '2026-07-01']) {
    events.push(ratedMealOf('fi-wet', d, '00:00:00', 'most'))
  }
  events.push(ratedMealOf('fi-wet', '2026-07-02', '00:00:00', 'picked'))
  for (const endedAt of ['2026-06-20T21:00:00Z', null]) {
    // The instant (076), and a pre-076 end with none (the fallback counts from the date on).
    const takenUp = { ...KIBBLE_BOWL_DOWN, createdAt: '2026-06-01T00:00:00Z', activeFrom: '2026-06-01', activeUntil: '2026-06-21', endedAt }
    const snap = assembleReport(baseInput({
      events,
      timezone: 'Australia/Sydney',
      requestedWindow: { startDate: '2026-06-22', endDate: '2026-07-02' },
      feedingArrangements: [takenUp],
    }))
    const flag = snap.safetyFlags.find((f) => f.kind === 'intake_decline')
    assert.ok(flag && flag.kind === 'intake_decline', 'the flag fires on the watched wet food')
    assert.equal(flag.lastFullMealIso, '2026-06-21T22:00:00Z')
    const anchor = snap.provenance.intakeLog.find((e) => e.isLastFullMeal)
    assert.equal(anchor?.occurredAt, flag.lastFullMealIso, 'the tagged row IS page 1\'s last full meal')
    assert.equal(snap.provenance.intakeLogFreeFedExcluded, 0)
    const text = plainText(renderReport(snap))
    assert.ok(text.includes('The most recent fully-eaten meal was'))
    assert.ok(!text.includes('free-fed bowl are not counted'))
  }
})

Deno.test('CUL-1086 by instant — a bowl taken up across a zone boundary still covers the window\'s first hours', () => {
  idSeq = 0
  // Round 4 probe E3: the bowl comes up in Los Angeles at 22:00 local on Jun 21 (Jun 22 05:00Z,
  // active_until = Jun 21); the report is requested from New York for Jun 22 – Jul 2. Its bowl
  // "ate it all" at Jun 22 04:30Z (00:30 in New York, inside the window) was dropped with the
  // arrangement by the local-date filter and became page 1's last full meal.
  const events: ReportEventInput[] = [ratedMealOf('fi-kibble', '2026-06-22', '04:30:00', 'all')]
  for (const d of ['2026-06-22', '2026-06-23', '2026-06-24', '2026-06-25', '2026-06-26', '2026-06-27', '2026-06-28', '2026-06-29', '2026-06-30', '2026-07-01']) {
    events.push(ratedMealOf('fi-wet', d, '12:00:00', 'most'))
  }
  events.push(ratedMealOf('fi-wet', '2026-07-02', '12:00:00', 'picked'))
  const takenUpInLA = {
    ...KIBBLE_BOWL_DOWN,
    createdAt: '2026-06-01T00:00:00Z', activeFrom: '2026-06-01', activeUntil: '2026-06-21', endedAt: '2026-06-22T05:00:00Z',
  }
  const snap = assembleReport(baseInput({
    events,
    timezone: 'America/New_York',
    requestedWindow: { startDate: '2026-06-22', endDate: '2026-07-02' },
    feedingArrangements: [takenUpInLA],
  }))
  const flag = snap.safetyFlags.find((f) => f.kind === 'intake_decline')
  assert.ok(flag && flag.kind === 'intake_decline')
  assert.equal(flag.lastFullMealIso, null, 'the bowl\'s "ate it all" is never the last full meal')
  assert.equal(snap.provenance.intakeLogFreeFedExcluded, 1)
  // The Signal reads every arrangement unfiltered, so the report now agrees with it.
})

Deno.test('CUL-1086 — the unfinished list is the ratings themselves, so it keeps the bowl and says nothing', () => {
  idSeq = 0
  const events: ReportEventInput[] = [
    ratedMealOf('fi-wet', '2026-06-28', '08:00:00', 'all'),
    ratedMealOf('fi-kibble', '2026-06-29', '10:00:00', 'some'),
  ]
  const snap = assembleReport(baseInput({ events, feedingArrangements: [KIBBLE_BOWL_DOWN] }))
  assert.equal(snap.provenance.intakeLogScope, 'unfinished')
  assert.equal(snap.provenance.intakeLog.length, 1)
  assert.equal(snap.provenance.intakeLogFreeFedExcluded, 0)
  assert.ok(!snap.provenance.intakeLog.some((e) => e.notCountedFreeFed))
  assert.ok(!plainText(renderReport(snap)).includes('free-fed bowl'))
})

Deno.test('B-213/B-500 — no intake flag ⇒ the log itemises the not-fully-eaten meals only, never a full dump', () => {
  // Nyx's real dry-run: free-fed + three rated tuna meals, one rated "most". No RELATIVE
  // decline fires, so this is the non-flag population — but the one "most" meal is the "1"
  // page 1 would count as not fully eaten, so it is dated here (B-500). The point B-213 pins
  // survives: the two "all" tuna meals and every treat are NOT dumped in — the log holds that
  // single not-fully-eaten meal and only it.
  const snap = assembleReport(buildNyxInput())
  assert.ok(!snap.safetyFlags.some((f) => f.kind === 'intake_decline'), 'no intake flag on the free-fed pet')
  assert.equal(snap.provenance.intakeLogScope, 'unfinished')
  assert.equal(snap.provenance.intakeLog.length, 1, 'only the one not-fully-eaten meal, never a dump of every rated meal')
  assert.equal(snap.provenance.intakeLog[0].intakeRating, 'most')
  assert.equal(snap.provenance.intakeLogHiddenOlder, 0)
})

Deno.test('B-213 — intake log is capped and discloses the hidden older count (no silent truncation)', () => {
  idSeq = 0
  // 43 rated meals, one per day back from now: the most recent is a refusal (cat single-day
  // flag fires), the rest are `all`. All fall in the 90-day report window, so the intake log
  // sees 43 but caps at INTAKE_LOG_CAP and DISCLOSES the remainder — never a silent drop.
  const TOTAL = 43
  const baseMs = Date.parse('2026-07-02T08:00:00Z')
  const events: ReportEventInput[] = []
  for (let i = 0; i < TOTAL; i++) {
    events.push(
      makeEvent({
        type: 'meal',
        occurredAt: new Date(baseMs - i * 86_400_000).toISOString(),
        meal: {
          foodItemId: 'rc-chicken',
          intakeRating: i === 0 ? 'refused' : 'all',
          quantity: null,
          foodType: 'meal',
          format: null,
          primaryProtein: 'chicken',
          brand: 'Royal Canin',
          productName: 'Chicken',
        },
      }),
    )
  }
  const snap = assembleReport(baseInput({ events }))
  assert.ok(snap.safetyFlags.some((f) => f.kind === 'intake_decline'), 'the decline fires')
  assert.equal(snap.provenance.intakeLog.length, INTAKE_LOG_CAP, 'log capped at INTAKE_LOG_CAP')
  assert.equal(snap.provenance.intakeLogHiddenOlder, TOTAL - INTAKE_LOG_CAP, 'the remainder is disclosed, not dropped')
  // The most-recent row (the refusal) is always shown — the flag's evidence is never cropped.
  assert.equal(snap.provenance.intakeLog[0].intakeRating, 'refused')
})

Deno.test('B-213 — the last full meal is PINNED into the appendix when it predates the cap (adversarial traceability finding)', () => {
  idSeq = 0
  // The chronic-inappetence case: the last fully-eaten meal is 44 days ago, then 44 non-full
  // rated meals since. The page-1 anchor must still point at a VISIBLE, tagged appendix row —
  // never cited-but-invisible past the most-recent cap.
  const TOTAL = 45
  const baseMs = Date.parse('2026-07-02T08:00:00Z')
  const events: ReportEventInput[] = []
  for (let i = 0; i < TOTAL; i++) {
    events.push(
      makeEvent({
        type: 'meal',
        occurredAt: new Date(baseMs - i * 86_400_000).toISOString(),
        meal: {
          foodItemId: 'rc-chicken',
          intakeRating: i === 0 ? 'refused' : i === TOTAL - 1 ? 'all' : 'some',
          quantity: null,
          foodType: 'meal',
          format: null,
          primaryProtein: 'chicken',
          brand: 'Royal Canin',
          productName: 'Chicken',
        },
      }),
    )
  }
  const snap = assembleReport(baseInput({ events }))
  const flag = snap.safetyFlags.find((f) => f.kind === 'intake_decline')
  assert.ok(flag && flag.kind === 'intake_decline', 'the decline fires')
  const log = snap.provenance.intakeLog
  // The anchor is pinned back in as a trailing row, so the shown set is cap + 1.
  assert.equal(log.length, INTAKE_LOG_CAP + 1, 'the anchor is pinned past the cap')
  const anchor = log[log.length - 1]
  assert.equal(anchor.pinned, true, 'the trailing row is the pinned anchor')
  assert.equal(anchor.isLastFullMeal, true, 'the pinned row is tagged the last full meal')
  assert.equal(anchor.intakeRating, 'all')
  assert.equal(anchor.occurredAt, flag.lastFullMealIso, 'the pinned row IS the page-1 anchor — traceable')
  assert.equal(log.filter((e) => e.isLastFullMeal).length, 1, 'exactly one anchor row')
  // The omitted meals between the recent run and the pinned anchor are disclosed, not dropped.
  assert.equal(snap.provenance.intakeLogHiddenOlder, TOTAL - (INTAKE_LOG_CAP + 1))
  // No recent row is mis-tagged (only the pinned anchor is the full meal).
  assert.equal(log[0].isLastFullMeal, false)
})

Deno.test('de-dup — two DIFFERENT medication events at the same minute are NOT collapsed (B-156 combo data-loss guard)', () => {
  // A pill and a probiotic given together are two real doses; the event row alone can't
  // tell them apart (drug identity is on the joined child), so a type-and-minute collapse
  // would silently drop a real administered dose. Only observation events (vomit/stool/…)
  // and meals (by food id) cluster — medication/weight/other pass through untouched.
  const events: ReportEventInput[] = [
    makeEvent({ id: 'dose-a', type: 'medication', occurredAt: at('2026-06-01', '08:00:00') }),
    makeEvent({ id: 'dose-b', type: 'medication', occurredAt: at('2026-06-01', '08:00:10') }),
    makeEvent({ id: 'weigh-a', type: 'weight_check', occurredAt: at('2026-06-01', '09:00:00') }),
    makeEvent({ id: 'weigh-b', type: 'weight_check', occurredAt: at('2026-06-01', '09:00:15') }),
  ]
  const { events: survivors, droppedEventIds } = dedupeEvents(events, new Set())
  assert.equal(survivors.length, 4) // nothing collapsed
  assert.equal(droppedEventIds.size, 0)
})

Deno.test('de-dup — a duplicate keeps the losing member’s owner severity/note (loses no information)', () => {
  // The representative is chosen for its completed AI analysis, but must not drop an
  // owner-entered severity or note that only the dropped duplicate carried.
  const events: ReportEventInput[] = [
    makeEvent({ id: 'v-rep', type: 'vomit', occurredAt: at('2026-06-01', '08:00:00'), severity: null, notes: null }),
    makeEvent({ id: 'v-dup', type: 'vomit', occurredAt: at('2026-06-01', '08:00:20'), severity: 4, notes: 'lots of foam' }),
  ]
  const { events: survivors } = dedupeEvents(events, new Set(['v-rep'])) // rep = the completed one
  assert.equal(survivors.length, 1)
  assert.equal(survivors[0].id, 'v-rep')
  assert.equal(survivors[0].severity, 4) // max severity across the cluster, never understated
  assert.equal(survivors[0].notes, 'lots of foam') // the surviving note, not lost
})

Deno.test('de-dup — two DIFFERENT foods seconds apart are two real feedings, not a duplicate', () => {
  const events: ReportEventInput[] = [
    makeEvent({
      id: 'm1',
      type: 'meal',
      occurredAt: at('2026-06-01', '08:00:00'),
      meal: { foodItemId: 'chicken', intakeRating: null, quantity: null, foodType: 'treat', format: 'treat', primaryProtein: 'chicken', brand: 'A', productName: 'x' },
    }),
    makeEvent({
      id: 'm2',
      type: 'meal',
      occurredAt: at('2026-06-01', '08:00:10'),
      meal: { foodItemId: 'salmon', intakeRating: null, quantity: null, foodType: 'treat', format: 'treat', primaryProtein: 'salmon', brand: 'B', productName: 'y' },
    }),
  ]
  const { events: survivors } = dedupeEvents(events, new Set())
  assert.equal(survivors.length, 2) // different food_item_id ⇒ not collapsed
})

Deno.test('scope cascade — since-visit beats trial beats fallback', () => {
  // Rung 1: a vet visit takes precedence even with an active trial present.
  const withVisit = assembleReport(
    baseInput({
      vetVisits: [{ visitedAt: '2026-06-20', clinicName: 'X', vetName: 'Dr Y', reason: 'GI' }],
      dietTrials: [{ id: 't1', foodItemId: 'f', startedAt: '2026-05-01', targetDurationDays: 42, status: 'active', completedAt: null, vetName: null }],
    }),
  )
  assert.equal(withVisit.scope.basis, 'since_visit')
  assert.equal(withVisit.scope.startDate, '2026-06-20')
  assert.equal(withVisit.scope.lastVisitDate, '2026-06-20')

  // Rung 2: no visit → the active trial window.
  const withTrial = assembleReport(
    baseInput({
      dietTrials: [{ id: 't1', foodItemId: 'f', startedAt: '2026-05-01', targetDurationDays: 42, status: 'active', completedAt: null, vetName: 'Dr Z' }],
    }),
  )
  assert.equal(withTrial.scope.basis, 'diet_trial')
  assert.equal(withTrial.scope.startDate, '2026-05-01')
  assert.equal(withTrial.clinicalQuestion.question, 'diet_trial_working')

  // Rung 3: neither → 90-day fallback.
  const bare = assembleReport(baseInput())
  assert.equal(bare.scope.basis, 'fallback_90d')

  // A future-dated visit is ignored (must be strictly before today).
  const futureVisit = assembleReport(
    baseInput({ vetVisits: [{ visitedAt: '2026-08-01', clinicName: null, vetName: null, reason: null }] }),
  )
  assert.equal(futureVisit.scope.basis, 'fallback_90d')
})

// ── B-422 — what the report does and does not gate ──────────────────────────

Deno.test('scope cascade — a stale-active trial still anchors the window (B-594)', () => {
  // DELIBERATELY UNCHANGED by B-422, and the test exists to say so. Gating rung 2
  // alone would make it rank differently from `selectReportTrial` — which had to
  // stay on `status`, because dropping an un-ended trial's block drops the
  // `trial_diet_refusal` safety flag with it — and a window anchored on one trial
  // while the block describes another is the round-1 divergence bug.
  //
  // The residual is real: a trial nobody ended anchors every future report on its
  // own start. Fixing it means moving BOTH functions together, with a cold read on
  // the re-rendered artifact → B-594, alongside B-538's grace windows.
  const stale = assembleReport(
    baseInput({
      dietTrials: [{ id: 't1', foodItemId: 'f', startedAt: '2024-05-01', targetDurationDays: 42, status: 'active', completedAt: null, vetName: null }],
    }),
  )
  assert.equal(stale.scope.basis, 'diet_trial')
  // And the pair agrees about WHICH trial, which is the property that must hold.
  assert.equal(stale.trial?.id, 't1')
})

Deno.test('B-422 — a stale-active trial no longer suppresses the diet-structure detectors', () => {
  // `dietTrialActive` fully mutes detectors ⑧ staple-washout, ⑨ meal-type-collapse
  // and ⑩ diet-churn, and promotes correlation to band 1. Off a trial that ended
  // in 2024 those are wrong in the same direction — a permanently MISSING
  // sentence rather than a wrong one, which is why it went unnoticed.
  const detInput = (startedAt: string, target: number) =>
    buildDetectionInput(
      baseInput({
        dietTrials: [{ id: 't1', foodItemId: 'f', startedAt, targetDurationDays: target, status: 'active', completedAt: null, vetName: null }],
      }),
      resolveScope(baseInput()),
      [],
      new Set(),
    )
  assert.equal(detInput('2024-05-01', 42).pet.dietTrialActive, false)
  assert.equal(detInput('2026-05-01', 42).pet.dietTrialActive, true) // inside the grace
  assert.equal(detInput('2024-05-01', 0).pet.dietTrialActive, true) // no target, no overrun
})

Deno.test('§6 cherry-pick guard — a custom window discloses out-of-window symptom incidents', () => {
  const events: ReportEventInput[] = [
    makeEvent({ type: 'vomit', occurredAt: at('2026-06-10') }), // inside
    makeEvent({ type: 'vomit', occurredAt: at('2026-06-12') }), // inside
    makeEvent({ type: 'vomit', occurredAt: at('2026-05-01') }), // BEFORE the custom window
    makeEvent({ type: 'vomit', occurredAt: at('2026-06-28') }), // AFTER the custom window
  ]
  const snap = assembleReport(
    baseInput({ events, requestedWindow: { startDate: '2026-06-05', endDate: '2026-06-20' } }),
  )
  assert.equal(snap.scope.basis, 'custom')
  assert.equal(snap.scope.isCustomOverride, true)
  assert.equal(snap.scope.outOfWindowSymptomCount, 2) // the May 1 + Jun 28 events
  assert.equal(snap.scope.outOfWindowMostRecent, at('2026-06-28'))
  const vomit = snap.symptoms.find((s) => s.type === 'vomit')
  assert.equal(vomit!.count, 2) // only the in-window incidents counted
})

Deno.test('B-613 — assembly carries the TYPE of the most recent out-of-window event', () => {
  // ⚠️ THIS TEST EXISTS BECAUSE ITS RENDER-SIDE SIBLING DID NOT DISCRIMINATE. That one
  // sets `outOfWindowMostRecentType` on a snapshot fixture, so it proves the renderer
  // spends the field and is BLIND to the assembly dropping it — which is precisely the
  // defect B-613 was filed for (the type was read one line above the counter and thrown
  // away). Deleting the capture in `assembleReport` left the whole B-613 suite green
  // until this was added. The guard has to start where the fact does.
  const events = [
    makeEvent({ type: 'vomit', occurredAt: at('2026-05-01') }), // before the window
    makeEvent({ type: 'itch', occurredAt: at('2026-06-10') }), // inside
    makeEvent({ type: 'diarrhea', occurredAt: at('2026-06-28') }), // AFTER — the most recent
  ]
  const snap = assembleReport(
    baseInput({ events, requestedWindow: { startDate: '2026-06-05', endDate: '2026-06-20' } }),
  )
  assert.equal(snap.scope.outOfWindowSymptomCount, 2)
  assert.equal(snap.scope.outOfWindowMostRecent, at('2026-06-28'))
  // Not the May 1 vomit, and not the in-window itch: the type belongs to the instant
  // beside it, and a report that named the wrong sign here would be worse than silent.
  assert.equal(snap.scope.outOfWindowMostRecentType, 'diarrhea')
})

Deno.test('B-613 — no out-of-window events ⇒ no type (never a stale or invented one)', () => {
  const snap = assembleReport(
    baseInput({
      events: [makeEvent({ type: 'vomit', occurredAt: at('2026-06-10') })],
      requestedWindow: { startDate: '2026-06-05', endDate: '2026-06-20' },
    }),
  )
  assert.equal(snap.scope.outOfWindowSymptomCount, 0)
  assert.equal(snap.scope.outOfWindowMostRecent, null)
  assert.equal(snap.scope.outOfWindowMostRecentType, null)
})

Deno.test('medication adherence — a co-started drug is a concurrent change; a zero-dose regimen is NOT "compliant"', () => {
  // The Data Scientist's named counterexample (spec §15): a metronidazole regimen
  // co-started inside the symptom window must surface as a concurrent change so the
  // diet can never silently take credit — AND a regimen with no logged doses reads
  // "not tracked", never compliant.
  const meds: ReportMedicationInput[] = [
    {
      id: 'reg-metro',
      medicationItemId: 'mi-metro',
      drugName: 'Metronidazole',
      doseAmount: '50 mg',
      route: 'oral',
      dosesPerDay: 2,
      scheduleNotes: '8am & 8pm',
      indication: 'diarrhea',
      prescribedBy: 'Dr Y',
      startedAt: '2026-06-10',
      targetDurationDays: 7,
      status: 'completed',
      endedAt: '2026-06-17',
      isPrescription: true,
      strength: '250 mg',
    },
    {
      id: 'reg-probiotic',
      medicationItemId: 'mi-pro',
      drugName: 'Proviable',
      doseAmount: '1 capsule',
      route: 'oral',
      dosesPerDay: 1,
      scheduleNotes: null,
      indication: null,
      prescribedBy: null,
      startedAt: '2026-06-10',
      targetDurationDays: null,
      status: 'active',
      endedAt: null,
      isPrescription: false, // ⇒ supplement / concurrent intervention
      strength: null,
    },
  ]
  // Metronidazole: 5 given doses + 1 missed + 1 unconfirmed over the course.
  const doses: ReportDoseInput[] = [
    ...['2026-06-10', '2026-06-11', '2026-06-12', '2026-06-13', '2026-06-14'].map(
      (d): ReportDoseInput => ({ eventId: nextId('dose'), occurredAt: at(d, '08:00:00'), medicationId: 'reg-metro', medicationItemId: 'mi-metro', adherence: 'given', doseAmount: '50 mg', pairedEventId: null }),
    ),
    { eventId: nextId('dose'), occurredAt: at('2026-06-15', '08:00:00'), medicationId: 'reg-metro', medicationItemId: 'mi-metro', adherence: 'missed', doseAmount: null, pairedEventId: null },
    { eventId: nextId('dose'), occurredAt: at('2026-06-16', '08:00:00'), medicationId: 'reg-metro', medicationItemId: 'mi-metro', adherence: null, doseAmount: null, pairedEventId: null },
  ]
  const snap = assembleReport(
    baseInput({
      events: [
        makeEvent({ type: 'diarrhea', occurredAt: at('2026-06-11') }),
        makeEvent({ type: 'diarrhea', occurredAt: at('2026-06-13') }),
        // the dose events also exist as `events` rows in reality, but detection reads the doses[] projection
      ],
      medications: meds,
      doses,
    }),
  )

  // Concurrent-change note (GP-0): both the drug and the supplement start in-window.
  const changeLabels = snap.concurrentChanges.map((c) => c.label)
  assert.ok(changeLabels.includes('Metronidazole'))
  assert.ok(changeLabels.includes('Proviable'))
  assert.ok(snap.concurrentChanges.some((c) => c.kind === 'medication'))
  assert.ok(snap.concurrentChanges.some((c) => c.kind === 'supplement'))

  const metro = snap.medications.find((m) => m.regimenId === 'reg-metro')!
  assert.equal(metro.adherenceState, 'tracked')
  assert.equal(metro.givenDoses, 5)
  assert.equal(metro.missedDoses, 1)
  assert.equal(metro.unconfirmedDoses, 1) // unconfirmed ≠ missed ≠ refused, kept distinct
  assert.equal(metro.refusedDoses, 0)
  assert.equal(metro.daysWithDose, 5) // given (5) ONLY — unconfirmed/missed are NOT administered days (never overstate compliance)

  // The supplement regimen has ZERO logged doses → "not tracked", NEVER compliant.
  const pro = snap.medications.find((m) => m.regimenId === 'reg-probiotic')!
  assert.equal(pro.adherenceState, 'not_tracked')
  assert.equal(pro.isSupplement, true)
  assert.equal(pro.givenDoses, 0)
})

// ── CUL-1550 (PM ruling (a′)) — the course days split one way, for page 1 and Appendix D ──
//
// Every course day in the window lands in one bucket by precedence: given > logged but not as
// given > no dose logged against this course. These fixtures sit on the seams the adversarial
// passes broke earlier drafts on: two rows on one day, a row of every not-given kind, linked rows
// before the course (given AND refused), a dose filed under a sibling course, a local-day seam,
// and a dose outside the window.
const apoCourse = (over: Partial<ReportMedicationInput> = {}): ReportMedicationInput => ({
  id: 'reg-apo', medicationItemId: 'mi-apo', drugName: 'Apoquel', doseAmount: '16 mg', route: 'oral',
  dosesPerDay: 1, scheduleNotes: null, indication: 'pruritus', prescribedBy: null,
  startedAt: '2026-06-10', targetDurationDays: 10, status: 'completed', endedAt: '2026-06-19',
  isPrescription: true, strength: '16 mg', ...over,
})
const apoDose = (d: string, adherence: string | null, opts: { time?: string; regimen?: string | null } = {}): ReportDoseInput => ({
  eventId: nextId('dose'), occurredAt: at(d, opts.time ?? '14:00:00'),
  medicationId: opts.regimen === undefined ? 'reg-apo' : opts.regimen, medicationItemId: 'mi-apo',
  adherence, doseAmount: '16 mg', pairedEventId: null,
})

Deno.test('CUL-1550 — courseDays partitions the course days in the window, by precedence', () => {
  const doses: ReportDoseInput[] = [
    apoDose('2026-06-05', 'given'), // linked, in the window, before the course: disclosed
    apoDose('2026-06-06', 'refused'), // the accusing half of the same seam: disclosed too
    apoDose('2026-06-10', 'given'),
    apoDose('2026-06-11', 'given'),
    apoDose('2026-06-12', 'given'),
    apoDose('2026-06-13', 'given'),
    apoDose('2026-06-13', 'refused', { time: '20:00:00' }), // loses to the given dose that day
    apoDose('2026-06-14', 'partial'),
    apoDose('2026-06-15', 'refused'),
    apoDose('2026-06-16', null), // unconfirmed
    apoDose('2026-06-17', 'missed'),
    // Jun 18 and 19: nothing at all.
  ]
  // Reversed: production pulls rows newest-first (CUL-975), so nothing may lean on arrival order.
  const snap = assembleReport(baseInput({ medications: [apoCourse()], doses: [...doses].reverse() }))
  const apo = snap.medications.find((m) => m.regimenId === 'reg-apo')!
  assert.equal(apo.elapsedDaysInWindow, 10)
  assert.deepEqual(apo.courseDays, {
    given: 5, // Jun 10–14; Jun 13's refusal loses to its given dose, Jun 14 is partial
    loggedNotGiven: 3, // Jun 15 refused, 16 unconfirmed, 17 missed
    nothingLogged: 2, // Jun 18, 19 — 5 + 3 + 2 = the 10 course days
    outsideCourseGiven: 1, // Jun 5
    outsideCourseNotGiven: 1, // Jun 6
    outsideCourseGivenDays: ['2026-06-05'],
    outsideCourseNotGivenDays: ['2026-06-06'],
  })
  const twoOutside = assembleReport(
    baseInput({ medications: [apoCourse()], doses: [apoDose('2026-06-07', 'given'), apoDose('2026-06-05', 'given'), apoDose('2026-06-10', 'given')] }),
  ).medications.find((m) => m.regimenId === 'reg-apo')!
  assert.deepEqual(twoOutside.courseDays.outsideCourseGivenDays, ['2026-06-05', '2026-06-07'], 'dates ascend whatever order rows arrive in')
})

Deno.test('CUL-1550 — the split counts THIS course\'s rows; a sibling course\'s dose stays on its own line', () => {
  // A taper: the first course ends Jun 19 and the second starts Jun 19, and the Jun 19 dose is
  // attributed to the second. The first course's split is about its own rows, and the render says
  // "against this course", so Jun 19 is not claimed as a silent day for the drug.
  const doses: ReportDoseInput[] = [
    ...['2026-06-10', '2026-06-11', '2026-06-12', '2026-06-13', '2026-06-14', '2026-06-15', '2026-06-16', '2026-06-17', '2026-06-18'].map((d) =>
      apoDose(d, 'given'),
    ),
    apoDose('2026-06-19', 'given', { regimen: 'reg-apo-2' }),
  ]
  const snap = assembleReport(
    baseInput({
      medications: [apoCourse(), apoCourse({ id: 'reg-apo-2', startedAt: '2026-06-19', endedAt: '2026-06-28', dosesPerDay: 0.5 })],
      doses,
    }),
  )
  const first = snap.medications.find((m) => m.regimenId === 'reg-apo')!
  const second = snap.medications.find((m) => m.regimenId === 'reg-apo-2')!
  assert.equal(first.courseDays.given, 9)
  assert.equal(first.courseDays.nothingLogged, 1)
  assert.equal(second.courseDays.given, 1, 'the Jun 19 dose is counted once, on its own course')
  const text = plainText(renderReport(snap))
  assert.ok(/no dose logged against this course on 1 ?\./.test(text), 'the empty part is scoped to the course')
  assert.ok(!/no dose logged on \d/.test(text), 'never a bare claim about the drug')
})

Deno.test('CUL-1550 — the split reads LOCAL days (America/New_York)', () => {
  // A dose at 21:30 local on Jun 19, the course's last day, is Jun 20 in UTC. It is a Jun 19
  // course day, never "dated outside the course".
  const doses = [
    ...['2026-06-10', '2026-06-11', '2026-06-12'].map((d) => apoDose(d, 'given')),
    apoDose('2026-06-20', 'given', { time: '01:30:00' }),
  ]
  const apo = assembleReport(baseInput({ medications: [apoCourse()], doses })).medications.find((m) => m.regimenId === 'reg-apo')!
  assert.equal(apo.courseDays.given, 4, 'Jun 19 local is a given course day')
  assert.equal(apo.courseDays.outsideCourseGiven, 0, 'and not "dated outside the course"')
  // And an out-of-course row is DATED by its local day: 23:00 Jun 9 New York is Jun 10 in UTC,
  // the course's first day, so a UTC key would print a false "outside" date.
  const seam = assembleReport(baseInput({ medications: [apoCourse()], doses: [...doses, apoDose('2026-06-10', 'given', { time: '03:00:00' })] }))
  const s2 = seam.medications.find((m) => m.regimenId === 'reg-apo')!
  assert.deepEqual(s2.courseDays.outsideCourseGivenDays, ['2026-06-09'])
})

Deno.test('CUL-1550 — a linked dose outside the report window is neither a course day nor disclosed', () => {
  // The course runs into the window; a dose dated before the window opened is out of scope for
  // every window clause, so it must not surface as "dated outside the course's dates".
  const snap = assembleReport(
    baseInput({ medications: [apoCourse({ startedAt: '2026-01-01', endedAt: null, status: 'active' })], doses: [apoDose('2026-01-02', 'given'), apoDose('2026-06-15', 'given')] }),
  )
  const apo = snap.medications.find((m) => m.regimenId === 'reg-apo')!
  assert.equal(apo.courseDays.outsideCourseGiven + apo.courseDays.outsideCourseNotGiven, 0)
  assert.equal(apo.courseDays.given, 1)
})

// PROPERTY, not re-derivation (C-34): the rule is checked by what must hold for EVERY record —
// the parts are non-negative and sum to the course days, adding a not-given row to a given day
// changes nothing, adding a given row to a not-given day moves exactly one day, adding any row to
// a silent day moves exactly one day out of silence, and every out-of-span row is disclosed.
// Integer-safe generator (an earlier draft's float LCG lost its low bits and produced almost no
// not-given rows), and a coverage floor proves the seams were actually generated.
Deno.test('CUL-1550 — partitionCourseDays: properties over random records', () => {
  let seed = 1550
  const rand = (n: number): number => {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0
    return (seed >>> 8) % n
  }
  const key = (d: number) => `k${d}`
  let mixedDays = 0
  let notGivenInSpan = 0
  let silentMoves = 0
  for (let trial = 0; trial < 3000; trial++) {
    const spanStart = 100 + rand(20)
    const spanEnd = spanStart + rand(25) - 2 // includes empty and one-day spans
    const courseDays = Math.max(0, spanEnd - spanStart + 1)
    const row = (): PartitionRow => {
      const day = rand(15) === 0 ? null : spanStart - 4 + rand(courseDays + 8)
      return { day, dayKey: day === null ? null : key(day), administered: rand(2) === 0 }
    }
    const rows = Array.from({ length: rand(20) }, row)
    const p = partitionCourseDays(rows, spanStart, spanEnd)
    const ctx = JSON.stringify({ spanStart, spanEnd, rows, p })
    for (const v of [p.given, p.loggedNotGiven, p.nothingLogged, p.outsideCourseGiven, p.outsideCourseNotGiven]) {
      assert.ok(Number.isInteger(v) && v >= 0, ctx)
    }
    assert.equal(p.given + p.loggedNotGiven + p.nothingLogged, courseDays, ctx)
    assert.equal(partitionCourseDays([], spanStart, spanEnd).nothingLogged, courseDays)
    const outside = rows.filter((r) => r.day !== null && (r.day < spanStart || r.day > spanEnd))
    assert.equal(p.outsideCourseGiven + p.outsideCourseNotGiven, outside.length, ctx)
    const keysOf = (administered: boolean) => [...new Set(outside.filter((r) => r.administered === administered).map((r) => r.dayKey!))].sort()
    assert.deepEqual(p.outsideCourseGivenDays, keysOf(true), `each kind dated, ascending ${ctx}`)
    assert.deepEqual(p.outsideCourseNotGivenDays, keysOf(false), ctx)
    const inSpan = rows.filter((r) => r.day !== null && r.day >= spanStart && r.day <= spanEnd)
    notGivenInSpan += inSpan.filter((r) => !r.administered).length
    const givenDay = inSpan.find((r) => r.administered)?.day
    if (givenDay != null) {
      if (inSpan.some((r) => r.day === givenDay && !r.administered)) mixedDays++
      const q = partitionCourseDays([...rows, { day: givenDay, dayKey: key(givenDay), administered: false }], spanStart, spanEnd)
      assert.deepEqual(q, p, `precedence: a not-given row never demotes a given day ${ctx}`)
    }
    const notGivenOnlyDay = inSpan.find((r) => !r.administered && !inSpan.some((x) => x.day === r.day && x.administered))?.day
    if (notGivenOnlyDay != null) {
      const q = partitionCourseDays([...rows, { day: notGivenOnlyDay, dayKey: key(notGivenOnlyDay), administered: true }], spanStart, spanEnd)
      assert.equal(q.given, p.given + 1, ctx)
      assert.equal(q.loggedNotGiven, p.loggedNotGiven - 1, ctx)
    }
    const covered = new Set(rows.map((r) => r.day))
    let silent: number | null = null
    for (let d = spanStart; d <= spanEnd; d++) if (!covered.has(d)) { silent = d; break }
    if (silent !== null) {
      const administered = rand(2) === 0
      const q = partitionCourseDays([...rows, { day: silent, dayKey: key(silent), administered }], spanStart, spanEnd)
      assert.equal(q.nothingLogged, p.nothingLogged - 1, ctx)
      assert.equal(administered ? q.given - p.given : q.loggedNotGiven - p.loggedNotGiven, 1, ctx)
      silentMoves++
    }
  }
  // Non-vacuity floor: the seams the properties are about were actually generated.
  assert.ok(mixedDays > 200 && notGivenInSpan > 2000 && silentMoves > 500, JSON.stringify({ mixedDays, notGivenInSpan, silentMoves }))
})

Deno.test('§3.8 orphan-dose — ad-hoc/OTC doses with no regimen surface as an unlinkedMedications group', () => {
  // A real owner dosed an OTC antihistamine 3× via the one-tap path but never configured a regimen,
  // so `medicationId` is null on every dose and the regimen table is empty — the doses vanished from
  // the report. They must now surface, named, grouped, with counts.
  const doses: ReportDoseInput[] = [
    { eventId: nextId('dose'), occurredAt: at('2026-06-28', '13:00:00'), medicationId: null, medicationItemId: 'mi-zyrtec', adherence: 'given', doseAmount: null, pairedEventId: null },
    { eventId: nextId('dose'), occurredAt: at('2026-06-30', '13:00:00'), medicationId: null, medicationItemId: 'mi-zyrtec', adherence: 'given', doseAmount: null, pairedEventId: null },
    { eventId: nextId('dose'), occurredAt: at('2026-07-01', '13:00:00'), medicationId: null, medicationItemId: 'mi-zyrtec', adherence: 'given', doseAmount: null, pairedEventId: null },
  ]
  const snap = assembleReport(
    baseInput({
      events: [makeEvent({ type: 'vomit', occurredAt: at('2026-06-29') })],
      doses,
      medicationItems: [
        { id: 'mi-zyrtec', genericName: 'Cetirizine HCl', brandName: 'Zyrtec', strength: '5 mg', route: 'oral', isPrescription: false },
      ],
    }),
  )
  assert.equal(snap.unlinkedMedications.length, 1)
  const u = snap.unlinkedMedications[0]
  assert.equal(u.drugName, 'Cetirizine HCl (Zyrtec)') // generic leads, brand in parens
  assert.equal(u.isSupplement, true) // is_prescription false ⇒ OTC
  assert.equal(u.administeredDoses, 3)
  assert.equal(u.totalDoses, 3)
  assert.equal(u.firstDate, '2026-06-28')
  assert.equal(u.lastDate, '2026-07-01')
  assert.equal(snap.medications.length, 0) // never double-surfaced as a regimen
})

Deno.test('§3.8 orphan-dose — linked doses stay under their regimen; an unconfirmed orphan is never counted as given', () => {
  const meds: ReportMedicationInput[] = [
    {
      id: 'reg-pred', medicationItemId: 'mi-pred', drugName: 'Prednisolone', doseAmount: '5 mg', route: 'oral',
      dosesPerDay: 1, scheduleNotes: null, indication: 'allergy', prescribedBy: null,
      startedAt: '2026-06-20', targetDurationDays: null, status: 'active', endedAt: null,
      isPrescription: true, strength: '5 mg',
    },
  ]
  const doses: ReportDoseInput[] = [
    { eventId: nextId('dose'), occurredAt: at('2026-06-28', '13:00:00'), medicationId: 'reg-pred', medicationItemId: 'mi-pred', adherence: 'given', doseAmount: null, pairedEventId: null }, // linked → excluded from unlinked
    { eventId: nextId('dose'), occurredAt: at('2026-06-29', '13:00:00'), medicationId: null, medicationItemId: 'mi-zyrtec', adherence: null, doseAmount: null, pairedEventId: null }, // orphan, unconfirmed
    { eventId: nextId('dose'), occurredAt: at('2026-06-30', '13:00:00'), medicationId: null, medicationItemId: 'mi-zyrtec', adherence: 'given', doseAmount: null, pairedEventId: null }, // orphan, given
  ]
  const snap = assembleReport(
    baseInput({
      events: [makeEvent({ type: 'vomit', occurredAt: at('2026-06-29') })],
      medications: meds,
      doses,
      medicationItems: [
        { id: 'mi-zyrtec', genericName: 'Cetirizine HCl', brandName: 'Zyrtec', strength: '5 mg', route: 'oral', isPrescription: false },
      ],
    }),
  )
  assert.equal(snap.unlinkedMedications.length, 1)
  const u = snap.unlinkedMedications[0]
  assert.equal(u.totalDoses, 2)
  assert.equal(u.administeredDoses, 1) // the unconfirmed dose is NOT bundled as given (compliance-over-read trap)
  assert.equal(u.unconfirmedDoses, 1)
  const reg = snap.medications.find((m) => m.regimenId === 'reg-pred')!
  assert.equal(reg.givenDoses, 1) // the linked dose stays here, not double-counted
})

Deno.test('§3.8 orphan-dose — an unresolved item name reads "Unspecified medication", never dropped', () => {
  const snap = assembleReport(
    baseInput({
      events: [makeEvent({ type: 'vomit', occurredAt: at('2026-06-29') })],
      doses: [
        { eventId: nextId('dose'), occurredAt: at('2026-06-30', '13:00:00'), medicationId: null, medicationItemId: 'mi-unknown', adherence: 'given', doseAmount: null, pairedEventId: null },
      ],
      // medicationItems intentionally omitted — the name can't be resolved.
    }),
  )
  assert.equal(snap.unlinkedMedications.length, 1)
  assert.equal(snap.unlinkedMedications[0].drugName, 'Unspecified medication')
  assert.equal(snap.unlinkedMedications[0].isSupplement, false) // unknown ⇒ never asserted OTC
})

// ── §4.4 (D2) — the lifetime medication-history table ──────────────────────────
// The window-ignoring "what has she been on, ever?" table (mock §05), derived over the
// pet's WHOLE record through `lib/medicationHistory.ts`. These tests pin the FACTS
// (buildMedicationHistory); render.test.ts pins the clinical copy. now = 2026-08-04.

const MED_NOW = '2026-08-04T12:00:00Z'

// A UTC date-key walker for GENERATING sequential dose dates (not a local-day question —
// the derivation buckets each instant by tz; the fixtures keep doses at 08:00Z/20:00Z, so
// under both EST and EDT they fall on the UTC date, no local-midnight straddle — B-514).
function addDayKey(dayKey: string, n: number): string {
  return new Date(Date.parse(`${dayKey}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)
}
function courseDoses(
  regimenId: string | null,
  itemId: string | null,
  startDate: string,
  days: number,
  perDay: number,
  adherence: string | null = 'given',
): ReportDoseInput[] {
  const out: ReportDoseInput[] = []
  for (let d = 0; d < days; d++) {
    const date = addDayKey(startDate, d)
    for (let k = 0; k < perDay; k++) {
      out.push({
        eventId: nextId('dose'),
        occurredAt: at(date, k === 0 ? '08:00:00' : '20:00:00'),
        medicationId: regimenId,
        medicationItemId: itemId,
        adherence,
        doseAmount: null,
        pairedEventId: null,
      })
    }
  }
  return out
}
function orphanDose(itemId: string, date: string, adherence: string | null = 'given'): ReportDoseInput {
  return { eventId: nextId('dose'), occurredAt: at(date, '13:00:00'), medicationId: null, medicationItemId: itemId, adherence, doseAmount: null, pairedEventId: null }
}
// A dose explicitly LINKED to a regimen (medication_id set — the B-153 authoritative path).
function orphanDoseLinked(regimenId: string, itemId: string | null, date: string, adherence: string | null = 'given'): ReportDoseInput {
  return { eventId: nextId('dose'), occurredAt: at(date, '10:00:00'), medicationId: regimenId, medicationItemId: itemId, adherence, doseAmount: null, pairedEventId: null }
}

// The mock §05 canonical record: an active dose-course, an ad-hoc antihistamine, an
// owner-ended antibiotic, and a single anti-emetic — spanning Feb→Aug, most of it OUTSIDE
// the 90-day report window (so it exercises "window-ignoring").
function mockMedRecord(): {
  medications: ReportMedicationInput[]
  lifetimeDoses: ReportDoseInput[]
  medicationItems: ReportMedicationItemInput[]
} {
  const medications: ReportMedicationInput[] = [
    {
      id: 'reg-motozol', medicationItemId: 'mi-motozol', drugName: 'Motozol', doseAmount: '50 mg', route: 'oral',
      dosesPerDay: 2, scheduleNotes: null, indication: null, prescribedBy: null,
      startedAt: '2026-07-22', targetDurationDays: null, targetDurationDoses: 28,
      status: 'active', endedAt: null, isPrescription: true, strength: '50 mg',
    },
    {
      id: 'reg-metro', medicationItemId: 'mi-metro', drugName: 'Metronidazole', doseAmount: '250 mg', route: 'oral',
      dosesPerDay: 2, scheduleNotes: null, indication: 'GI', prescribedBy: null,
      startedAt: '2026-03-03', targetDurationDays: 14, targetDurationDoses: null,
      status: 'completed', endedAt: '2026-03-16', isPrescription: true, strength: '250 mg',
    },
  ]
  const lifetimeDoses: ReportDoseInput[] = [
    ...courseDoses('reg-motozol', 'mi-motozol', '2026-07-22', 13, 2), // 26 given, active
    orphanDose('mi-zyrtec', '2026-06-02'),
    orphanDose('mi-zyrtec', '2026-06-05'),
    orphanDose('mi-zyrtec', '2026-06-09'),
    ...courseDoses('reg-metro', 'mi-metro', '2026-03-03', 13, 2), // 26 given (Mar 3–15)
    ...courseDoses('reg-metro', 'mi-metro', '2026-03-16', 1, 2, 'missed'), // 2 missed on the last day
    orphanDose('mi-cerenia', '2026-02-11'),
  ]
  const medicationItems: ReportMedicationItemInput[] = [
    { id: 'mi-zyrtec', genericName: 'Cetirizine HCl', brandName: 'Zyrtec', strength: '5 mg', route: 'oral', isPrescription: false },
    { id: 'mi-cerenia', genericName: 'Maropitant', brandName: 'Cerenia', strength: '16 mg', route: 'oral', isPrescription: true },
    { id: 'mi-motozol', genericName: 'Metronidazole', brandName: 'Motozol', strength: '50 mg', route: 'oral', isPrescription: true },
    { id: 'mi-metro', genericName: 'Metronidazole', brandName: null, strength: '250 mg', route: 'oral', isPrescription: true },
  ]
  return { medications, lifetimeDoses, medicationItems }
}

Deno.test('§4.4 lifetime table — the mock §05 record derives all four courses, active-first', () => {
  const rec = mockMedRecord()
  const snap = assembleReport(baseInput({ now: MED_NOW, ...rec, doses: rec.lifetimeDoses }))
  const mh = snap.medicationHistory
  assert.ok(mh, 'medicationHistory present')
  // Active first, then most-recent last dose first.
  assert.deepEqual(mh!.entries.map((e) => e.drugName), [
    'Motozol', 'Cetirizine HCl (Zyrtec)', 'Metronidazole', 'Maropitant (Cerenia)',
  ])

  const motozol = mh!.entries[0]
  assert.equal(motozol.isActive, true)
  assert.equal(motozol.ended, false)
  assert.equal(motozol.dosesLogged, 26)
  assert.equal(motozol.targetDurationDoses, 28)
  assert.equal(motozol.targetDurationDays, null)
  assert.equal(motozol.plannedDoses, 28)
  assert.equal(motozol.startedDay, '2026-07-22')

  const zyrtec = mh!.entries[1]
  assert.equal(zyrtec.source, 'doses')
  assert.equal(zyrtec.ended, false) // H1 — an ad-hoc course never ends
  assert.equal(zyrtec.dosesLogged, 3)
  assert.equal(zyrtec.firstDoseDay, '2026-06-02')
  assert.equal(zyrtec.lastDoseDay, '2026-06-09')
  assert.equal(zyrtec.singleDay, false)

  const metro = mh!.entries[2]
  assert.equal(metro.ended, true)
  assert.equal(metro.endStatus, 'completed')
  assert.equal(metro.endedDay, '2026-03-16')
  assert.equal(metro.dosesLogged, 26) // H4 — given only; the 2 missed are not delivered
  assert.equal(metro.plannedDoses, 28) // 14 days × 2/day
  assert.equal(metro.targetDurationDays, 14)
  assert.equal(metro.runDays, 14) // Mar 3 → Mar 16 inclusive

  const cerenia = mh!.entries[3]
  assert.equal(cerenia.source, 'doses')
  assert.equal(cerenia.singleDay, true)
  assert.equal(cerenia.dosesLogged, 1)
  assert.equal(cerenia.ended, false)

  assert.equal(mh!.sinceDay, '2026-02-11') // earliest dated point
})

Deno.test('§4.4 lifetime table — window-ignoring beside a windowed orphan section (same dose set)', () => {
  const rec = mockMedRecord()
  // PRODUCTION SHAPE (CUL-976): `doses` is the lookback-trimmed slice of the SAME pull
  // `lifetimeDoses` carries whole — index.ts maps one query into both. The previous version of
  // this test passed `doses: []` beside a populated `lifetimeDoses` to "prove independence",
  // which is a shape the function can never be handed, and it was asserting over it: the
  // windowed orphan section came back empty because its input was empty, not because anything
  // scoped it. A fixture production cannot create is green over nothing (C-35).
  //
  // Independence is now shown the way it actually matters — one dose set in, two different
  // scopings out.
  const snap = assembleReport(baseInput({
    now: MED_NOW,
    medications: rec.medications,
    medicationItems: rec.medicationItems,
    doses: rec.lifetimeDoses,
    lifetimeDoses: rec.lifetimeDoses,
  }))
  const mh = snap.medicationHistory!
  assert.equal(mh.entries.length, 4)
  // The Feb/Mar courses — entirely outside the 90-day window — still appear with their counts.
  assert.ok(mh.entries.some((e) => e.drugName === 'Metronidazole' && e.dosesLogged === 26 && e.ended))
  assert.ok(mh.entries.some((e) => e.drugName === 'Maropitant (Cerenia)' && e.dosesLogged === 1))

  // …while the WINDOWED orphan section carries only the in-window ad-hoc drug. Cerenia's single
  // Feb 11 dose is 175 days before MED_NOW and outside the 90-day window; Cetirizine's Jun 2–9
  // doses are inside it. Both are ad-hoc, so only the window separates them — which is the
  // scoping this test exists to pin.
  assert.deepEqual(snap.unlinkedMedications.map((u) => u.drugName), ['Cetirizine HCl (Zyrtec)'])
  assert.equal(snap.unlinkedMedications[0].administeredDoses, 3)
  assert.ok(
    mh.entries.some((e) => e.drugName === 'Maropitant (Cerenia)'),
    'the out-of-window ad-hoc drug is absent from the windowed section but present lifetime',
  )
})

Deno.test('§4.4 lifetime table — falls back to `doses` when `lifetimeDoses` is absent (older callers)', () => {
  const snap = assembleReport(baseInput({
    now: MED_NOW,
    doses: [orphanDose('mi-z', '2026-07-20')],
    medicationItems: [{ id: 'mi-z', genericName: 'Cetirizine', brandName: null, strength: null, route: null, isPrescription: false }],
    // lifetimeDoses intentionally omitted
  }))
  assert.equal(snap.medicationHistory!.entries.length, 1)
  assert.equal(snap.medicationHistory!.entries[0].dosesLogged, 1)
})

Deno.test('§4.4/H1 — a stale-active regimen (long quiet) is never rendered as ended', () => {
  // B-422: nothing auto-completes a course, so stale-active is the steady state. A regimen last
  // dosed 200+ days ago but still `active` must stay ended:false — silence is not an ending.
  const snap = assembleReport(baseInput({
    now: MED_NOW,
    medications: [{
      id: 'reg-old', medicationItemId: 'mi-old', drugName: 'Gabapentin', doseAmount: null, route: 'oral',
      dosesPerDay: 1, scheduleNotes: null, indication: null, prescribedBy: null,
      startedAt: '2026-01-01', targetDurationDays: null, targetDurationDoses: null,
      status: 'active', endedAt: null, isPrescription: true, strength: null,
    }],
    doses: [],
    lifetimeDoses: [orphanDoseLinked('reg-old', 'mi-old', '2026-01-15')],
  }))
  const e = snap.medicationHistory!.entries[0]
  assert.equal(e.isActive, true)
  assert.equal(e.ended, false)
  assert.equal(e.endStatus, null)
  assert.equal(e.endedDay, null)
  assert.equal(e.lastDoseDay, '2026-01-15') // the honest "last dose", never an ending
  assert.equal(e.runDays, null) // no length until the owner ends it
})

Deno.test('§4.4/H1 — an owner-stopped regimen renders the stopped register, endedDay from the DATE column', () => {
  const snap = assembleReport(baseInput({
    now: MED_NOW,
    medications: [{
      id: 'reg-stop', medicationItemId: null, drugName: 'Apoquel', doseAmount: null, route: 'oral',
      dosesPerDay: 2, scheduleNotes: null, indication: 'allergy', prescribedBy: null,
      startedAt: '2026-06-01', targetDurationDays: 30, targetDurationDoses: null,
      status: 'stopped', endedAt: '2026-06-10', isPrescription: true, strength: null,
    }],
    doses: [],
    lifetimeDoses: [orphanDoseLinked('reg-stop', null, '2026-06-02')],
  }))
  const e = snap.medicationHistory!.entries[0]
  assert.equal(e.ended, true)
  assert.equal(e.endStatus, 'stopped')
  assert.equal(e.endedDay, '2026-06-10')
})

Deno.test('§4.4/H4 — dosesLogged is dosesTowardTarget (given + partial), never the raw event count', () => {
  const snap = assembleReport(baseInput({
    now: MED_NOW,
    medications: [{
      id: 'reg-mix', medicationItemId: 'mi-mix', drugName: 'Amoxicillin', doseAmount: null, route: 'oral',
      dosesPerDay: 2, scheduleNotes: null, indication: null, prescribedBy: null,
      startedAt: '2026-07-01', targetDurationDays: null, targetDurationDoses: 10,
      status: 'completed', endedAt: '2026-07-05', isPrescription: true, strength: null,
    }],
    doses: [],
    lifetimeDoses: [
      orphanDoseLinked('reg-mix', 'mi-mix', '2026-07-01', 'given'),
      orphanDoseLinked('reg-mix', 'mi-mix', '2026-07-01', 'partial'),
      orphanDoseLinked('reg-mix', 'mi-mix', '2026-07-02', 'missed'),
      orphanDoseLinked('reg-mix', 'mi-mix', '2026-07-02', 'refused'),
      orphanDoseLinked('reg-mix', 'mi-mix', '2026-07-03', null), // unconfirmed
    ],
  }))
  const e = snap.medicationHistory!.entries[0]
  assert.equal(e.dosesLogged, 2) // 1 given + 1 partial; missed/refused/unconfirmed excluded
  assert.equal(e.plannedDoses, 10) // target_duration_doses
})

Deno.test('§4.4 — a dose logged AFTER the recorded end still counts; endedDay/runDays stay the regimen dates', () => {
  // A dose carrying an explicit regimen link is attributed regardless of the regimen window
  // (B-153), so an owner who logged one more after marking a course complete adds a real dose past
  // ended_at. dosesLogged/lastDoseDay stay honest to it; endedDay/runDays are the DATE columns.
  const snap = assembleReport(baseInput({
    now: MED_NOW,
    medications: [{
      id: 'reg-post', medicationItemId: 'mi-post', drugName: 'Clavamox', doseAmount: null, route: 'oral',
      dosesPerDay: 1, scheduleNotes: null, indication: null, prescribedBy: null,
      startedAt: '2026-07-01', targetDurationDays: 5, targetDurationDoses: null,
      status: 'completed', endedAt: '2026-07-05', isPrescription: true, strength: null,
    }],
    doses: [],
    lifetimeDoses: [
      ...['2026-07-01', '2026-07-02', '2026-07-03', '2026-07-04', '2026-07-05'].map((d) =>
        orphanDoseLinked('reg-post', 'mi-post', d)),
      orphanDoseLinked('reg-post', 'mi-post', '2026-07-08'), // logged after the recorded end
    ],
  }))
  const e = snap.medicationHistory!.entries[0]
  assert.equal(e.ended, true)
  assert.equal(e.endedDay, '2026-07-05') // the DATE column — unmoved by the late dose
  assert.equal(e.lastDoseDay, '2026-07-08') // the dose evidence is honest to the late dose
  assert.equal(e.dosesLogged, 6) // all six delivered doses counted
  assert.equal(e.runDays, 5) // start → ended_at, NOT to the late dose
})

Deno.test('§4.4 — an unresolved orphan drug reads "Unspecified medication" and never ends (H1)', () => {
  const snap = assembleReport(baseInput({
    now: MED_NOW,
    doses: [],
    lifetimeDoses: [orphanDose('mi-nameless', '2026-07-10')],
    // medicationItems omitted → the name cannot be resolved
  }))
  const e = snap.medicationHistory!.entries[0]
  assert.equal(e.drugName, 'Unspecified medication')
  assert.equal(e.ended, false)
})

Deno.test('§4.4 — a pet with no regimen and no dose has a null medicationHistory (no empty table)', () => {
  const snap = assembleReport(baseInput({ now: MED_NOW }))
  assert.equal(snap.medicationHistory, null)
})

Deno.test('§4.4/H1 — a completed regimen with a NULL ended_at is ended-WITHOUT-a-date (adversarial: never a fabricated end)', () => {
  // `medications.ended_at` is nullable (migration 020) and the derivation models
  // `{ kind:'ended', endedAt:null }` — an owner marked the course complete but recorded no date. The
  // entry must carry endedDay=null so the renderer cannot synthesize an end from the last-dose day.
  const snap = assembleReport(baseInput({
    now: MED_NOW,
    medications: [{
      id: 'reg-nulldate', medicationItemId: 'mi-x', drugName: 'Metronidazole', doseAmount: null, route: 'oral',
      dosesPerDay: 2, scheduleNotes: null, indication: null, prescribedBy: null,
      startedAt: '2026-03-03', targetDurationDays: 14, targetDurationDoses: null,
      status: 'completed', endedAt: null, isPrescription: true, strength: null,
    }],
    doses: [],
    lifetimeDoses: [
      orphanDoseLinked('reg-nulldate', 'mi-x', '2026-03-03'),
      orphanDoseLinked('reg-nulldate', 'mi-x', '2026-06-09'), // a later dose the renderer must NOT read as the end
    ],
  }))
  const e = snap.medicationHistory!.entries[0]
  assert.equal(e.ended, true) // an owner action (completed)
  assert.equal(e.endStatus, 'completed')
  assert.equal(e.endedDay, null) // no end DATE — the renderer must not invent one from the last dose
  assert.equal(e.lastDoseDay, '2026-06-09') // the dose evidence stays honest
})

Deno.test('§5.11/§7 boundary-straddle — a duplicate across local midnight keeps the in-window bout + its phenotype', () => {
  // Adversarial finding 1: a near-simultaneous duplicate straddling the window boundary
  // at local midnight must NOT drop the genuine in-window bout (nor its completed phenotype),
  // and must NOT be mislabeled out-of-window. tz = America/New_York (EDT, UTC-4).
  const events: ReportEventInput[] = [
    makeEvent({ id: 'v-out', type: 'vomit', occurredAt: at('2026-06-21', '03:59:45') }), // local 06-20 → OUT
    makeEvent({ id: 'v-in', type: 'vomit', occurredAt: at('2026-06-21', '04:00:15') }), // local 06-21 → IN
  ]
  const aiAnalyses: ReportAiAnalysisInput[] = [
    {
      eventId: 'v-out', // the completed read rides the OUT-of-window duplicate
      status: 'completed',
      colour: 'yellow',
      contents: ['partially_digested_food'],
      consistency: 'chunky',
      bloodPresent: 'none_visible',
      bilePresent: 'no',
      foreignMaterialPresent: 'no',
      foreignMaterialNote: null,
      stoolConsistency: null, stoolColour: null, stoolBloodPresent: null, stoolBloodType: null, stoolMucusPresent: null,
      editedAt: null,
    },
  ]
  const snap = assembleReport(
    baseInput({ events, aiAnalyses, requestedWindow: { startDate: '2026-06-21', endDate: '2026-07-02' } }),
  )
  const vomit = snap.symptoms.find((s) => s.type === 'vomit')
  assert.equal(vomit!.count, 1) // the in-window bout is kept, not dropped
  assert.ok(snap.vomitPhenotype)
  assert.equal(snap.vomitPhenotype!.assessedCount, 1) // phenotype preserved despite the OUT-of-window analysis carrier
  assert.equal(snap.scope.outOfWindowSymptomCount, 0) // one incident, in-window — never mislabeled
})

Deno.test('§5.9 escalate-on-presence — a blood/foreign flag on a DROPPED duplicate still fires the safety flag', () => {
  // F1-b: two completed twins 30s apart; the later carries fresh_red, the earlier none_visible.
  // Present-only must union across the collapsed bout — the fresh_red must not vanish with the
  // dropped duplicate just because it wasn't the representative.
  const b = assembleReport(
    baseInput({
      events: [
        makeEvent({ id: 'b0', type: 'vomit', occurredAt: at('2026-06-20', '10:00:00') }),
        makeEvent({ id: 'b1', type: 'vomit', occurredAt: at('2026-06-20', '10:00:30') }),
      ],
      aiAnalyses: [
        mkAnalysis('b0', { status: 'completed', bloodPresent: 'none_visible' }),
        mkAnalysis('b1', { status: 'completed', bloodPresent: 'fresh_red' }),
      ],
    }),
  )
  assert.equal(b.symptoms.find((s) => s.type === 'vomit')!.count, 1) // one incident
  assert.equal(b.vomitPhenotype!.bloodPresent.length, 1) // fresh_red on the dropped twin not lost
  assert.ok(b.safetyFlags.some((f) => f.kind === 'present_blood'))

  // F1-c: the representative has NO analysis; the dropped twin has a FAILED read with fresh_red.
  // A photographed possible-blood bout must still escalate even with no completed read.
  const c = assembleReport(
    baseInput({
      events: [
        makeEvent({ id: 'c0', type: 'vomit', occurredAt: at('2026-06-20', '10:00:00') }),
        makeEvent({ id: 'c1', type: 'vomit', occurredAt: at('2026-06-20', '10:00:30') }),
      ],
      aiAnalyses: [mkAnalysis('c1', { status: 'failed', bloodPresent: 'fresh_red' })],
    }),
  )
  assert.equal(c.vomitPhenotype!.bloodPresent.length, 1)
  assert.ok(c.safetyFlags.some((f) => f.kind === 'present_blood'))
  assert.equal(c.vomitPhenotype!.states.failed, 1) // the incident's best (only) read is the failed one

  // F1-c2: representative completed with foreign 'no'; dropped twin uncertain with foreign 'yes'.
  const c2 = assembleReport(
    baseInput({
      events: [
        makeEvent({ id: 'd0', type: 'vomit', occurredAt: at('2026-06-20', '10:00:00') }),
        makeEvent({ id: 'd1', type: 'vomit', occurredAt: at('2026-06-20', '10:00:30') }),
      ],
      aiAnalyses: [
        mkAnalysis('d0', { status: 'completed', foreignMaterialPresent: 'no', contents: ['partially_digested_food'] }),
        mkAnalysis('d1', { status: 'uncertain', foreignMaterialPresent: 'yes', foreignMaterialNote: 'plastic' }),
      ],
    }),
  )
  assert.equal(c2.vomitPhenotype!.foreignPresent.length, 1)
  assert.ok(c2.safetyFlags.some((f) => f.kind === 'present_foreign'))
  assert.equal(c2.vomitPhenotype!.states.completed, 1) // best-status member drives the four-state count
})

Deno.test('§5.9 per-event — an `unsure` foreign read renders as null, never a positive "no foreign material"', () => {
  // Adversarial finding 2: the appendix per-event foreign flag must be null on absence /
  // uncertainty (mirroring blood), never a boolean false that reads as a cleared "no".
  const events: ReportEventInput[] = [makeEvent({ id: 'v1', type: 'vomit', occurredAt: at('2026-06-15') })]
  const aiAnalyses: ReportAiAnalysisInput[] = [
    {
      eventId: 'v1',
      status: 'completed',
      colour: 'yellow',
      contents: ['partially_digested_food'],
      consistency: 'chunky',
      bloodPresent: 'unsure',
      bilePresent: 'no',
      foreignMaterialPresent: 'unsure',
      foreignMaterialNote: null,
      stoolConsistency: null, stoolColour: null, stoolBloodPresent: null, stoolBloodType: null, stoolMucusPresent: null,
      editedAt: null,
    },
  ]
  const snap = assembleReport(baseInput({ events, aiAnalyses }))
  const entry = snap.provenance.symptomLog.find((e) => e.eventId === 'v1')!
  assert.equal(entry.phenotype!.foreignPresent, null) // NOT false
  assert.equal(entry.phenotype!.bloodPresent, null) // unsure blood also null
})

Deno.test('§5.11 de-dup is span-bounded — a chained >60s run does NOT collapse to one incident', () => {
  // Adversarial finding 3: anchoring each cluster to its FIRST member caps a cluster's
  // span at one window, so four vomits ~59s apart (span ~3min) form 2 incidents, not 1.
  const events: ReportEventInput[] = [
    makeEvent({ id: 'c0', type: 'vomit', occurredAt: at('2026-06-15', '10:00:00') }),
    makeEvent({ id: 'c1', type: 'vomit', occurredAt: at('2026-06-15', '10:00:59') }),
    makeEvent({ id: 'c2', type: 'vomit', occurredAt: at('2026-06-15', '10:01:58') }),
    makeEvent({ id: 'c3', type: 'vomit', occurredAt: at('2026-06-15', '10:02:57') }),
  ]
  const { events: survivors } = dedupeEvents(events, new Set())
  assert.equal(survivors.length, 2)
  assert.ok(survivors.every((s) => s.dupCount === 2))
})

Deno.test('§5.3 absence ≠ wellness — a quiet pet renders an EMPTY safety slot, never a false all-clear', () => {
  // A pet with a couple of old, isolated symptoms and no safety pattern.
  const snap = assembleReport(
    baseInput({
      events: [
        makeEvent({ type: 'vomit', occurredAt: at('2026-06-15') }),
        makeEvent({ type: 'meal', occurredAt: at('2026-06-15', '09:00:00'), meal: { foodItemId: 'f', intakeRating: 'all', quantity: 'normal', foodType: 'meal', format: 'dry_kibble', primaryProtein: 'chicken', brand: 'A', productName: 'x' } }),
      ],
    }),
  )
  assert.equal(snap.safetyFlags.length, 0) // empty — no fabricated "all clear"
  assert.equal(snap.correlation.noThreshold, true)
})

Deno.test('weight — an in-window series yields a descriptive delta + direction, no verdict', () => {
  const snap = assembleReport(
    baseInput({
      weightChecks: [
        { eventId: 'w1', weightKg: 4.8, occurredAt: at('2026-06-01') },
        { eventId: 'w2', weightKg: 4.6, occurredAt: at('2026-06-15') },
        { eventId: 'w3', weightKg: 4.4, occurredAt: at('2026-06-29') },
      ],
    }),
  )
  assert.equal(snap.weight.isEmpty, false)
  assert.ok(snap.weight.trend)
  assert.equal(snap.weight.trend!.readingCount, 3)
  // CUL-2286 — the change is weightStory's: the latest against the HIGHEST before it.
  assert.equal(snap.weight.change!.latest.kg, 4.4)
  assert.equal(snap.weight.change!.highBefore!.kg, 4.8)
  assert.equal(snap.weight.change!.deltaKg, -0.4)
  assert.equal(snap.weight.change!.pct, 8)
  // Signalment shows the latest weigh-in with its date (not the onboarding snapshot).
  assert.ok(snap.signalment.latestWeight)
  assert.equal(snap.signalment.latestWeight!.date, '2026-06-29')
  assert.equal(snap.atAGlance.weightState, 'trend')
})

Deno.test('empty pet — designed empty states throughout, never a crash or a fabricated value', () => {
  const snap = assembleReport(baseInput())
  assert.equal(snap.symptoms.length, 0)
  assert.equal(snap.vomitPhenotype, null)
  assert.equal(snap.stool, null)
  assert.equal(snap.safetyFlags.length, 0)
  assert.equal(snap.weight.isEmpty, true)
  assert.equal(snap.correlation.noThreshold, true)
  assert.equal(snap.provenance.totalSymptomIncidents, 0)
  assert.equal(snap.atAGlance.primarySymptom, null)
})

Deno.test('resolveScope is a pure re-derivable function (no hidden Date.now / determinism)', () => {
  const input = buildNyxInput()
  const a = resolveScope(input)
  const b = resolveScope(input)
  assert.deepEqual(a, b)
})

// ── B-568: the meal appendix names a food's FORM ─────────────────────────────
// Brand + product do not identify a food. A prescription line stocked in both wet and
// dry shares both fields, so before this the appendix rendered two genuinely different
// foods as one indistinguishable row — and under a diet trial the two forms are
// separately adherent, which is exactly what §7 exists to answer.

Deno.test('B-568 — wet and dry of ONE product are two named rows, not one collapsed row', () => {
  idSeq = 0
  const snap = assembleReport(
    baseInput({
      events: [
        // Same brand AND same product name; only the form differs. Distinct foodItemIds,
        // because these are two real library rows (the live case: Royal Canin Selected
        // Protein PR, stocked wet and dry, both fed across the same days).
        mealEvent('2026-06-01', { label: 'dry-id', format: 'dry_kibble', rating: 'all' }),
        mealEvent('2026-06-02', { label: 'wet-id', format: 'wet_canned', rating: 'all' }),
      ],
    }),
  )
  const labels: (string | null)[] = snap.diet.mealItems.map((m) => m.foodLabel)
  assert.equal(snap.diet.mealItems.length, 2, 'two forms stay two rows')
  // Each row names its form, so a vet scanning the appendix can tell them apart.
  assert.ok(labels.some((l) => l?.includes('(Dry)')), `expected a (Dry) row, got ${JSON.stringify(labels)}`)
  assert.ok(labels.some((l) => l?.includes('(Wet)')), `expected a (Wet) row, got ${JSON.stringify(labels)}`)
  assert.equal(new Set(labels).size, 2, 'the two labels are distinguishable')
})

Deno.test('B-568 — an unspecified form adds nothing rather than an empty parenthetical', () => {
  idSeq = 0
  const snap = assembleReport(
    // 'other' is the unspecified form: deliberately absent from FORMAT_LABEL, so it
    // must add nothing at all rather than an empty "()" — the same degradation a
    // future unmapped enum value gets.
    baseInput({ events: [mealEvent('2026-06-01', { label: 'Plain Food', format: 'other', rating: 'all' })] }),
  )
  const label = snap.diet.mealItems[0].foodLabel
  assert.equal(label, 'Plain Food')
  assert.ok(!label?.includes('('), 'no empty parenthetical on an unspecified form')
})

// ── A1: a pre-window medication overlapping the window enters the concurrent-change note ──
// The highest-consequence misread (spec §4/B-117): a standing steroid begun before the report
// range but active throughout must be a confounder, or the diet silently takes its credit.

function mealEvent(
  date: string,
  o: { foodType?: 'meal' | 'treat' | 'other'; format?: FoodFormat | null; protein?: string | null; label?: string; rating?: 'refused' | 'picked' | 'some' | 'most' | 'all' | null } = {},
): ReportEventInput {
  return makeEvent({
    type: 'meal',
    occurredAt: at(date, '12:00:00'),
    meal: {
      foodItemId: o.label ?? 'fi',
      intakeRating: o.rating ?? null,
      quantity: null,
      foodType: o.foodType ?? 'meal',
      format: o.format ?? 'dry_kibble',
      primaryProtein: o.protein ?? null,
      brand: null,
      productName: o.label ?? null,
    },
  })
}

Deno.test('A1 — a pre-window drug active through the window is a "ongoing" concurrent change, not dropped', () => {
  idSeq = 0
  const input = baseInput({
    now: '2026-07-02T12:00:00Z',
    dietTrials: [
      { id: 'dt', foodItemId: 'fi-t', startedAt: '2026-05-12', targetDurationDays: 56, status: 'active', completedAt: null, vetName: null, foodLabel: 'Hydro HP', primaryProtein: 'hydrolyzed' },
    ],
    medications: [
      {
        id: 'm-pred', medicationItemId: null, drugName: 'Prednisolone', doseAmount: '5 mg', route: 'mouth',
        dosesPerDay: 1, scheduleNotes: null, indication: 'derm', prescribedBy: null,
        startedAt: '2026-04-01', targetDurationDays: null, status: 'active', endedAt: null, isPrescription: true, strength: '5 mg',
      },
      {
        id: 'm-old', medicationItemId: null, drugName: 'OldAntibiotic', doseAmount: null, route: 'mouth',
        dosesPerDay: 2, scheduleNotes: null, indication: null, prescribedBy: null,
        // Ended BEFORE the diet-trial window (May 12) → NOT a concurrent confounder → dropped.
        startedAt: '2026-04-01', targetDurationDays: 7, status: 'completed', endedAt: '2026-04-10', isPrescription: true, strength: null,
      },
    ],
  })
  const snap = assembleReport(input)
  const pred = snap.concurrentChanges.find((c) => c.label === 'Prednisolone')
  assert.ok(pred, 'the standing pre-window steroid is a concurrent change')
  assert.equal(pred.ongoing, true, 'flagged ongoing (started before the window)')
  assert.equal(pred.bucketIndex, null, 'no chart marker — there is no in-window start point')
  const trial = snap.concurrentChanges.find((c) => c.kind === 'diet_trial')
  assert.equal(trial?.ongoing, false, 'the in-window trial start is NOT ongoing')
  assert.ok(!snap.concurrentChanges.some((c) => c.label === 'OldAntibiotic'), 'a drug that ended before the window is not a confounder')
})

// ── A3: a treat that is ALSO human food counts ONCE (human_food wins), never on both lines ──

Deno.test('A3 — a treat×human_food feeding is counted once as human food, never double-counted', () => {
  idSeq = 0
  const input = baseInput({
    events: [
      mealEvent('2026-06-01', { foodType: 'treat', format: 'human_food', protein: 'dairy', label: 'Cheddar cube' }),
      mealEvent('2026-06-02', { foodType: 'treat', format: 'treat', protein: 'chicken', label: 'Biscuit' }),
    ],
  })
  const snap = assembleReport(input)
  assert.equal(snap.diet.humanFood.count, 1, 'the cheese cube is human food')
  assert.equal(snap.diet.treats.count, 1, 'ONLY the real treat is a treat (cheese excluded)')
  // Appendix B (confounders) still lists BOTH exposures, once each.
  assert.equal(snap.provenance.confounders.length, 2, 'two distinct off-diet exposures, no duplication')
})

// ── A5: a double-logged (near-simultaneous) weigh-in is collapsed, keeping the later ──────

Deno.test('A5 — near-simultaneous duplicate weigh-ins collapse (readingCount not inflated)', () => {
  const input = baseInput({
    weightChecks: [
      { eventId: 'w1', weightKg: 4.60, occurredAt: '2026-06-01T09:00:00Z' },
      { eventId: 'w2', weightKg: 4.55, occurredAt: '2026-06-01T09:00:04Z' }, // a 4-second retry/correction
      { eventId: 'w3', weightKg: 4.40, occurredAt: '2026-06-20T09:00:00Z' },
    ],
  })
  const snap = assembleReport(input)
  assert.ok(snap.weight.trend, 'a trend renders')
  assert.equal(snap.weight.trend.readingCount, 2, 'the 4-second retry collapsed — 2 readings, not 3')
  // Last-write-wins on the collapsed pair → the later 4.55 value is kept for that instant.
  assert.equal(snap.weight.trend.seriesKg[0], 4.55, 'the later reading of the collapsed pair wins (LWW)')
  assert.equal(snap.weight.latest?.kg, 4.40, 'the genuine later weigh-in is untouched')
})

// CUL-3378: 9.7 lb and its correction, 8.2 lb, at one instant. The pull is newest entry first,
// so a stable sort put the older entry last and the collapse kept it: 16% read as 1%.
Deno.test('CUL-3378 — at one instant the entry made last survives the collapse, on the block and in the lane', () => {
  const src = { source: 'home_scale' as const }
  const before: ReportWeightCheckInput[] = [
    { eventId: 'b1', weightKg: 4.42, occurredAt: '2026-05-20T10:30:00+00:00', createdAt: '2026-05-20T10:31:00+00:00', ...src },
    { eventId: 'b0', weightKg: 4.45, occurredAt: '2026-05-01T10:30:00+00:00', createdAt: '2026-05-01T10:31:00+00:00', ...src },
  ]
  const wrong: ReportWeightCheckInput = { eventId: 'w', weightKg: 4.4, occurredAt: '2026-06-20T10:30:00+00:00', createdAt: '2026-06-20T10:31:00+00:00', ...src }
  // The second spelling is a millisecond later, which text sorts first.
  for (const at of ['2026-06-20T10:30:00+00:00', '2026-06-20T10:30:00.001+00:00']) {
    const right: ReportWeightCheckInput = { eventId: 'r', weightKg: 3.72, occurredAt: at, createdAt: '2026-06-20T10:32:00+00:00', ...src }
    for (const rows of [[right, wrong, ...before], [wrong, right, ...before]]) {
      const snap = assembleReport(baseInput({ weightChecks: rows, weightHistory: rows, engineFlags: EN8 }))
      assert.equal(snap.weight.latest?.kg, 3.72)
      assert.equal(snap.weight.trend!.readingCount, 3)
      assert.equal(snap.weight.change!.latest.kg, 3.72)
      assert.equal(snap.weight.change!.pct, 16)
      assert.ok(snap.safetyFlags.some((f) => f.kind === 'weight_loss'), 'the loss is flagged')
    }
  }
})

// CUL-3380: 4.40 kg logged "now" at 10:30:42, then its correction dated 10:30 by the picker. The
// later clock time won: 1% and no flag, where the correction reads 16%.
Deno.test('CUL-3380 — under a minute apart the entry made last survives the collapse, whichever clock time it carries', () => {
  const src = { source: 'home_scale' as const }
  const row = (eventId: string, weightKg: number, occurredAt: string, createdAt: string): ReportWeightCheckInput => ({ eventId, weightKg, occurredAt, createdAt, ...src })
  const before = [
    row('b1', 4.42, '2026-05-20T10:30:00+00:00', '2026-05-20T10:31:00+00:00'),
    row('b0', 4.45, '2026-05-01T10:30:00+00:00', '2026-05-01T10:31:00+00:00'),
  ]
  const wrong = row('w', 4.4, '2026-06-20T10:30:42+00:00', '2026-06-20T10:31:00+00:00')
  const right = row('r', 3.72, '2026-06-20T10:30:00+00:00', '2026-06-20T10:32:00+00:00')
  for (const rows of [[right, wrong, ...before], [wrong, right, ...before]]) {
    // The history is what the lane reads; without it the change reads the collapsed list.
    for (const over of [{ weightChecks: rows, weightHistory: rows, engineFlags: EN8 }, { weightChecks: rows }]) {
      const snap = assembleReport(baseInput(over))
      assert.equal(snap.weight.latest?.kg, 3.72)
      assert.equal(snap.weight.trend!.readingCount, 3)
      assert.equal(snap.weight.change!.latest.kg, 3.72)
      assert.equal(snap.weight.change!.pct, 16)
      if ('engineFlags' in over) assert.ok(snap.safetyFlags.some((f) => f.kind === 'weight_loss'), 'the loss is flagged')
    }
  }
  // The mistake can be the heavier one: a corrected typo is never a loss on the page.
  const typo = [row('r', 3.72, right.occurredAt, right.createdAt!), row('w', 4.5, wrong.occurredAt, wrong.createdAt!), row('b1', 3.73, before[0].occurredAt, before[0].createdAt!), row('b0', 3.72, before[1].occurredAt, before[1].createdAt!)]
  const calm = assembleReport(baseInput({ weightChecks: typo, weightHistory: typo, engineFlags: EN8 }))
  assert.equal(calm.weight.change!.pct, 0)
  assert.ok(!calm.safetyFlags.some((f) => f.kind === 'weight_loss'), 'no loss from a corrected typo')
  // A real weigh-in 70 seconds on is its own reading, though the replaced one sat between them.
  const next = row('n', 3.7, '2026-06-20T10:31:10+00:00', '2026-06-20T10:33:00+00:00')
  assert.equal(assembleReport(baseInput({ weightChecks: [next, wrong, right, ...before] })).weight.trend!.readingCount, 4)
})

// ── Adversarial re-verify follow-ups (PR 4 round 2) ──────────────────────────────────

Deno.test('A3b — a format=treat item (non-treat foodType) is counted in Appendix B + the antigen tally', () => {
  idSeq = 0
  const snap = assembleReport(
    baseInput({
      // A chicken jerky logged with format='treat' but foodType='other' — the classic poultry
      // trial-breaker. It must NOT be counted on page 1 (treats) yet vanish from the antigen
      // reconciliation (adversarial finding: confounder predicate omitted format==='treat').
      events: [mealEvent('2026-06-01', { foodType: 'other', format: 'treat', protein: 'chicken', label: 'Jerky' })],
    }),
  )
  assert.equal(snap.diet.treats.count, 1, 'counted as a treat on page 1')
  assert.equal(snap.provenance.confounders.length, 1, 'ALSO in Appendix B — not dropped')
  assert.equal(snap.provenance.proteinExposureTally.chicken, 1, 'chicken is in the antigen tally, not invisible')
})

Deno.test('#9 protein timeline — off-diet bins reconcile to the protein tally; unknowns disclosed, never dropped', () => {
  idSeq = 0
  const snap = assembleReport(
    baseInput({
      // Distinct items/days so no same-timestamp treat-relog collapse muddies the absolute counts.
      events: [
        mealEvent('2026-05-12', { foodType: 'treat', format: 'treat', protein: 'chicken', label: 'Temptations' }),
        mealEvent('2026-05-13', { foodType: 'treat', format: 'treat', protein: 'chicken', label: 'Delectables' }),
        mealEvent('2026-05-14', { foodType: 'treat', format: 'treat', protein: 'turkey', label: 'Fussie' }),
        mealEvent('2026-06-02', { foodType: 'treat', format: 'treat', protein: 'chicken', label: 'Greenies' }),
        mealEvent('2026-06-02', { foodType: 'treat', format: 'treat', protein: null, label: 'Catnip' }),
      ],
    }),
  )
  const t = snap.proteinTimeline
  assert.equal(t.bins.length, t.weekStartDates.length, 'one bin row per week')
  assert.ok(t.weekStartDates.length >= 12, 'weekly buckets span the ~90-day window')
  // §5.6: sum over bins for each protein === its tally === the provenance tally (Appendix C).
  t.proteins.forEach((p, j) => {
    const summed = t.bins.reduce((s, wk) => s + wk[j], 0)
    assert.equal(summed, t.totalByProtein[p], `bins for ${p} reconcile to its tally`)
    assert.equal(t.totalByProtein[p], snap.provenance.proteinExposureTally[p], `${p} matches the provenance tally`)
  })
  assert.equal(t.totalByProtein.chicken, 3, 'chicken exposures counted')
  assert.equal(t.totalByProtein.turkey, 1, 'turkey counted')
  // The null-protein treat is disclosed per-week, never tallied as a protein nor dropped (§5.1).
  assert.equal(t.unknownByWeek.reduce((a, b) => a + b, 0), 1, 'the no-protein treat is in unknownByWeek')
  assert.equal(t.hasUnknown, true)
  assert.equal(t.totalFeedings, snap.provenance.confounders.length, 'total === off-diet confounder count')
  assert.equal(t.totalFeedings, 5)
})

Deno.test('#7/#8 mealItems — rated meals grouped by food (label · protein · count · span · typical intake)', () => {
  idSeq = 0
  const snap = assembleReport(
    baseInput({
      events: [
        mealEvent('2026-05-14', { foodType: 'meal', format: 'wet_canned', protein: 'chicken', label: 'Instinct Chicken', rating: 'some' }),
        mealEvent('2026-05-20', { foodType: 'meal', format: 'wet_canned', protein: 'chicken', label: 'Instinct Chicken', rating: 'some' }),
        mealEvent('2026-06-10', { foodType: 'meal', format: 'wet_canned', protein: 'chicken', label: 'Instinct Chicken', rating: 'all' }),
        mealEvent('2026-05-22', { foodType: 'meal', format: 'wet_canned', protein: 'turkey', label: 'Instinct Turkey', rating: 'some' }),
      ],
    }),
  )
  const items = snap.diet.mealItems
  assert.equal(items.length, 2, 'two distinct meal foods, grouped (not one row per feeding)')
  // Largest first (chicken ×3 on the stack baseline, then turkey ×1).
  // B-568 — the appendix names the FORM alongside brand + product. The fixture food is
  // wet_canned, so the row reads "(Wet)": brand + product alone do not identify a food,
  // and a vet reading the appendix must be able to tell the wet from the dry of one line.
  assert.equal(items[0].foodLabel, 'Instinct Chicken (Wet)')
  assert.equal(items[0].count, 3)
  assert.equal(items[0].primaryProtein, 'chicken')
  assert.equal(items[0].firstDate, '2026-05-14', 'date span start')
  assert.equal(items[0].lastDate, '2026-06-10', 'date span end')
  assert.deepEqual(summariseIntake(items[0].intakeBreakdown), { kind: 'typical', rating: 'some', count: 2 }, 'strict-plurality intake (2 some vs 1 all)')
  assert.equal(items[1].foodLabel, 'Instinct Turkey (Wet)') // B-568 — same rule on every appendix row
  assert.equal(items[1].count, 1)
  // Every meal in this fixture is rated, so the meals logged and the meals rated are one
  // number here; CUL-1274's test below is the record where they are not.
  const grouped = items.reduce((s, i) => s + i.count, 0)
  assert.equal(grouped, snap.diet.mealCompletion?.ratedMeals, 'fully rated: logged === rated')
  assert.equal(grouped, 4)
})

Deno.test('A1b — a free-fed bowl with a NULL start date still reaches the concurrent-change note', () => {
  const snap = assembleReport(
    baseInput({
      feedingArrangements: [
        // "Bowl always down" — start never recorded. Was dropped by the old `&& a.activeFrom` guard.
        { id: 'fa', foodItemId: 'fi-duck', method: 'free_choice', activeFrom: null, activeUntil: null, isShared: false, primaryProtein: 'duck', foodLabel: 'Duck bowl' },
      ],
    }),
  )
  const ff = snap.concurrentChanges.find((c) => c.kind === 'free_fed')
  assert.ok(ff, 'the null-start free-fed bowl is a concurrent confounder')
  assert.equal(ff.ongoing, true, 'treated as standing/ongoing')
  assert.equal(ff.startDate, null, 'start date preserved as null (unrecorded)')
  assert.equal(ff.bucketIndex, null, 'no chart marker without a start point')
})

Deno.test('B-233 — a free-fed arrangement with an in-window activeFrom is STANDING, not a dated diet change', () => {
  // activeFrom is the first-food-LOG date, not when the diet started (PM-confirmed); it must never
  // render as a mid-window diet-change marker / "started <date>". Treated as standing context.
  const snap = assembleReport(
    baseInput({
      feedingArrangements: [
        { id: 'fa', foodItemId: 'fi-rc', method: 'free_choice', activeFrom: '2026-05-16', activeUntil: null, isShared: false, primaryProtein: 'chicken', foodLabel: 'Royal Canin Weight' },
      ],
    }),
  )
  const ff = snap.concurrentChanges.find((c) => c.kind === 'free_fed')
  assert.ok(ff, 'the free-fed diet is a concurrent confounder')
  assert.equal(ff.startDate, null, 'the log-date activeFrom is NOT used as a diet start (B-233)')
  assert.equal(ff.bucketIndex, null, 'no dashed chart marker for a standing maintenance diet')
  assert.equal(ff.ongoing, true, 'standing context, present across the window')
})

Deno.test('A1c — a pre-window intervention that ENDED mid-window carries endInWindow (not false "ongoing")', () => {
  const snap = assembleReport(
    baseInput({
      // A vet visit anchors a since-visit window starting 04-20; a trial ran 04-01 → 05-15,
      // i.e. it started BEFORE the window and stopped mid-window.
      vetVisits: [{ visitedAt: '2026-04-20', clinicName: null, vetName: null, reason: null }],
      dietTrials: [
        { id: 'dt', foodItemId: 'fi', startedAt: '2026-04-01', targetDurationDays: 44, status: 'completed', completedAt: '2026-05-15', vetName: null, foodLabel: 'OldTrial', primaryProtein: 'venison' },
      ],
    }),
  )
  const t = snap.concurrentChanges.find((c) => c.kind === 'diet_trial')
  assert.ok(t, 'the completed trial overlaps the window and is a concurrent change')
  assert.equal(t.ongoing, true, 'started before the window')
  assert.equal(t.endInWindow, '2026-05-15', 'its mid-window end is carried, so the note says "until" not "ongoing"')
})

// ── R-14 (CUL-291): the stop marker's bucket, and the mid-trial allowed-list change ──────

/** A regimen row, minimal but real — only the span matters to a concurrent change. */
function med(drugName: string, startedAt: string, endedAt: string | null): ReportMedicationInput {
  return {
    id: `reg-${drugName.toLowerCase()}`, medicationItemId: `mi-${drugName.toLowerCase()}`, drugName,
    doseAmount: '5 mg', route: 'oral', dosesPerDay: 1, scheduleNotes: null, indication: null,
    prescribedBy: null, startedAt, targetDurationDays: null, status: endedAt ? 'completed' : 'active',
    endedAt, isPrescription: true, strength: '5 mg',
  }
}

/** A `diet_trial_foods` row for the allowed set, minimal but real. */
function allowed(label: string, from: string, until: string | null = null, role = 'permitted_treat') {
  return {
    foodItemId: `fi-${label.toLowerCase()}`,
    foodLabel: label,
    role,
    allowedFrom: from,
    allowedUntil: until,
    primaryProtein: null,
    brand: null,
    productName: null,
  }
}

Deno.test('R-14 — a stop carries endBucketIndex, from the SAME bucket grid the start marker uses', () => {
  const snap = assembleReport(
    baseInput({
      vetVisits: [{ visitedAt: '2026-04-20', clinicName: null, vetName: null, reason: null }],
      medications: [
        // Started inside the window and stopped inside it: both ends are marked, so the two
        // indices are directly comparable against one grid.
        med('Prednisolone', '2026-04-22', '2026-05-06'),
      ],
    }),
  )
  const m = snap.concurrentChanges.find((c) => c.label === 'Prednisolone')
  assert.ok(m, 'the course overlaps the window')
  assert.equal(m.endInWindow, '2026-05-06', 'it stopped strictly before the window end')
  assert.ok(m.endBucketIndex !== null, 'and the stop carries a bucket, or the chart cannot draw it')
  // Two weeks apart (Apr 22 → May 6), and the buckets are 7 days: the stop is two buckets on
  // from the start. Derived, not restated — a hand-written index would pass over a wrong grid.
  assert.equal(m.endBucketIndex, (m.bucketIndex as number) + 2, 'the two indices share one 7-day grid')
})

Deno.test('R-14 — a course still running at the window end carries NO stop bucket', () => {
  const snap = assembleReport(
    baseInput({
      vetVisits: [{ visitedAt: '2026-04-20', clinicName: null, vetName: null, reason: null }],
      medications: [med('Apoquel', '2026-04-22', null)],
    }),
  )
  const m = snap.concurrentChanges.find((c) => c.label === 'Apoquel')
  assert.ok(m, 'the course overlaps the window')
  assert.equal(m.endInWindow, null, 'still on board at the window end')
  assert.equal(m.endBucketIndex, null, 'so nothing to draw — a stop glyph here would say a drug was withdrawn')
})

Deno.test('R-14 — a food added to the allowed list MID-TRIAL is its own change (the CUL-291 case)', () => {
  const snap = assembleReport(
    baseInput({
      vetVisits: [{ visitedAt: '2026-04-20', clinicName: null, vetName: null, reason: null }],
      dietTrials: [
        {
          id: 'dt', foodItemId: 'fi', startedAt: '2026-04-25', targetDurationDays: 56, status: 'active',
          completedAt: null, vetName: null, foodLabel: 'RC HP', primaryProtein: 'hydrolyzed',
          allowedFoods: [
            // The primary diet, permitted from the trial's own start — NOT a second change.
            allowed('RC HP', '2026-04-25', null, 'primary_diet'),
            // The treat the vet permitted a fortnight in. A diet change by the legend's own
            // definition, and the one the chart drew nothing for.
            allowed('Dentastix', '2026-05-09'),
          ],
        },
      ],
    }),
  )
  const added = snap.concurrentChanges.filter((c) => c.kind === 'diet_allowed')
  assert.equal(added.length, 1, 'exactly one allowed-list change — the mid-trial addition')
  assert.equal(added[0].label, 'Dentastix')
  assert.equal(added[0].startDate, '2026-05-09')
  assert.ok(added[0].bucketIndex !== null, 'it marks the chart')
  assert.equal(added[0].ongoing, false, 'it is a dated in-window transition, not standing context')
  // The primary diet permitted on the trial's start day must NOT double the trial's own marker.
  assert.equal(
    snap.concurrentChanges.filter((c) => c.label === 'RC HP').length,
    1,
    'the trial is one change, not two — `allowed_from = started_at` is the trial starting',
  )
})

Deno.test('R-14 — a permit granted before the window, with no in-window transition, is not a confounder', () => {
  const snap = assembleReport(
    baseInput({
      vetVisits: [{ visitedAt: '2026-04-20', clinicName: null, vetName: null, reason: null }],
      dietTrials: [
        {
          id: 'dt', foodItemId: 'fi', startedAt: '2026-04-01', targetDurationDays: 90, status: 'active',
          completedAt: null, vetName: null, foodLabel: 'RC HP', primaryProtein: 'hydrolyzed',
          // Added mid-trial but BEFORE this report's window opened, and never withdrawn. It is
          // part of the standing protocol by the time the window starts; listing it under
          // "Present during this window" would frame a snack as a confounder the trend cannot
          // be attributed against, and the §7 allowed list already names it.
          allowedFoods: [allowed('RC HP', '2026-04-01', null, 'primary_diet'), allowed('Dentastix', '2026-04-10')],
        },
      ],
    }),
  )
  assert.equal(snap.concurrentChanges.filter((c) => c.kind === 'diet_allowed').length, 0, 'no change, no marker, no mention')
})

Deno.test('R-14 — a permit WITHDRAWN inside the window is a stop on the diet lane', () => {
  const snap = assembleReport(
    baseInput({
      vetVisits: [{ visitedAt: '2026-04-20', clinicName: null, vetName: null, reason: null }],
      dietTrials: [
        {
          id: 'dt', foodItemId: 'fi', startedAt: '2026-04-01', targetDurationDays: 90, status: 'active',
          completedAt: null, vetName: null, foodLabel: 'RC HP', primaryProtein: 'hydrolyzed',
          allowedFoods: [allowed('RC HP', '2026-04-01', null, 'primary_diet'), allowed('Dentastix', '2026-04-10', '2026-05-02')],
        },
      ],
    }),
  )
  const d = snap.concurrentChanges.find((c) => c.kind === 'diet_allowed')
  assert.ok(d, 'the withdrawal is an in-window transition, so the row is kept')
  assert.equal(d.endInWindow, '2026-05-02')
  assert.ok(d.endBucketIndex !== null, 'and it draws a stop')
  assert.equal(d.bucketIndex, null, 'its permit began before the window, so there is no start to draw')
})

Deno.test('R-14 — an AD-HOC course\'s end is not declared; a regimen\'s is (the source decides, not the value)', () => {
  // The adversarial pass\'s highest-severity finding, guarded at the source rather than only at
  // the renderer: an ad-hoc course has no regimen row, so its span ends at the LAST DOSE THE
  // RECORD CARRIES. An owner still giving the drug who stops logging it produces exactly the
  // value an owner who stopped it produces. §4.4\'s lifetime table, over these same dose rows,
  // prints that distinction verbatim; drawing a stop glyph here would contradict it on one page.
  //
  // Both lanes are asserted together, because "endIsDeclared is false" is only meaningful beside
  // a case where it is true — a flag hardwired either way passes half of this.
  const snap = assembleReport(
    baseInput({
      vetVisits: [{ visitedAt: '2026-06-20', clinicName: null, vetName: null, reason: null }],
      events: [makeEvent({ type: 'vomit', occurredAt: at('2026-06-29') })],
      // A regimen the owner ENDED: an End tap wrote `ended_at`.
      medications: [med('Prednisolone', '2026-06-22', '2026-06-26')],
      // …and an ad-hoc course with no regimen at all, whose last logged dose is Jun 27.
      doses: [
        { eventId: nextId('dose'), occurredAt: at('2026-06-24', '13:00:00'), medicationId: null, medicationItemId: 'mi-zyrtec', adherence: 'given', doseAmount: null, pairedEventId: null },
        { eventId: nextId('dose'), occurredAt: at('2026-06-27', '13:00:00'), medicationId: null, medicationItemId: 'mi-zyrtec', adherence: 'given', doseAmount: null, pairedEventId: null },
      ],
      medicationItems: [
        { id: 'mi-zyrtec', genericName: 'Cetirizine HCl', brandName: 'Zyrtec', strength: '5 mg', route: 'oral', isPrescription: false },
      ],
    }),
  )
  const adhoc = snap.concurrentChanges.find((c) => c.label.startsWith('Cetirizine'))
  assert.ok(adhoc, 'the ad-hoc course reaches the confounder set (B-417 PR 7 round 3)')
  assert.equal(adhoc.endInWindow, '2026-06-27', 'its span still ends at the last dose the record holds')
  assert.equal(adhoc.endIsDeclared, false, 'but that is the logging stopping, not the owner declaring an end')
  assert.equal(drawsStopMark(adhoc), false, 'so it draws no stop glyph')

  const regimen = snap.concurrentChanges.find((c) => c.label === 'Prednisolone')
  assert.ok(regimen, 'the regimen overlaps the window')
  assert.equal(regimen.endInWindow, '2026-06-26')
  assert.equal(regimen.endIsDeclared, true, 'an End tap IS an owner declaration')
  assert.equal(drawsStopMark(regimen), true, 'so it draws')
})

Deno.test('R-14 — a trial end, a withdrawn bowl and a closed permit are all owner-declared', () => {
  const snap = assembleReport(
    baseInput({
      vetVisits: [{ visitedAt: '2026-04-20', clinicName: null, vetName: null, reason: null }],
      dietTrials: [
        {
          id: 'dt', foodItemId: 'fi', startedAt: '2026-04-22', targetDurationDays: 56, status: 'completed',
          completedAt: '2026-05-10', vetName: null, foodLabel: 'RC HP', primaryProtein: 'hydrolyzed',
          allowedFoods: [allowed('RC HP', '2026-04-22', null, 'primary_diet'), allowed('Dentastix', '2026-04-28', '2026-05-04')],
        },
      ],
      // `lib/feedingArrangements.ts`'s toggle-off stamps `active_until` on an owner tap.
      feedingArrangements: [{ id: 'fa1', foodItemId: 'fi-kibble', method: 'free_choice', foodLabel: 'Kibble', activeFrom: null, activeUntil: '2026-05-02', isShared: false, primaryProtein: null }],
    }),
  )
  for (const label of ['RC HP', 'Dentastix', 'Kibble']) {
    const c = snap.concurrentChanges.find((x) => x.label === label)
    assert.ok(c, `${label} is a concurrent change`)
    assert.equal(c.endIsDeclared, true, `${label}'s end comes from an owner action`)
    assert.equal(drawsStopMark(c), true, `${label} draws its stop`)
  }
})

// ── PM feedback round 1 (2026-07-03) — fixes from the first real on-device artifact ──

Deno.test('appendix B tally — canonical protein keys (B-052); junk sentinel counted as unknown, never a "null" protein', () => {
  const mkTreat = (day: string, protein: string | null, time: string) =>
    makeEvent({
      type: 'meal',
      occurredAt: at(day, time),
      meal: {
        foodItemId: nextId('f'),
        intakeRating: null,
        quantity: null,
        foodType: 'treat',
        format: 'treat',
        primaryProtein: protein,
        brand: 'B',
        productName: 'p',
      },
    })
  const snap = assembleReport(
    baseInput({
      events: [
        mkTreat('2026-06-01', 'chicken', '09:00:00'),
        mkTreat('2026-06-02', 'Chicken', '09:10:00'),
        mkTreat('2026-06-03', 'Chicken By-Product Meal', '09:20:00'),
        mkTreat('2026-06-04', 'null', '09:30:00'), // the literal junk sentinel from the live DB
        mkTreat('2026-06-05', null, '09:40:00'),
      ],
    }),
  )
  // One real antigen, three variants → ONE tally key ("chicken ×238 / Chicken ×11 /
  // Chicken By-Product Meal ×15" fragmented the first real artifact's tally).
  assert.deepEqual(snap.provenance.proteinExposureTally, { chicken: 3 })
  // The sentinel + the genuinely-absent protein are disclosed, never a "null ×N" line.
  assert.equal(snap.provenance.proteinUnknownCount, 2)
  // The row-level protein is nulled for junk too, so NO consumer can print "null".
  const rowProteins = snap.provenance.confounders.map((c) => c.primaryProtein)
  assert.ok(!rowProteins.includes('null'), 'junk sentinel never survives onto a row')
  assert.ok(rowProteins.includes('Chicken By-Product Meal'), 'real proteins keep their stored casing on rows')
})

Deno.test('chronicity flag — symptomDays recounted in LOCAL days (the 18-vs-19 artifact bug)', () => {
  // The engine buckets symptomDays by UTC day (deliberate — detection.ts §2). A
  // late-evening EDT episode lands on the NEXT UTC day: 2026-07-01T01:00Z is Jun 30
  // 21:00 local. Added to the dry-run's 23 local days (all at 14:00Z = same local/UTC
  // day), the engine counts 24 UTC days but a vet tallying appendix A sees 23 local
  // days — the report must carry the local count.
  const input = buildNyxInput()
  input.events.push(
    makeEvent({ type: 'vomit', occurredAt: '2026-07-01T01:00:00Z' }),
  )
  const snap = assembleReport(input)
  const chron = snap.safetyFlags.find((f) => f.kind === 'chronicity')
  assert.ok(chron && chron.kind === 'chronicity', 'chronicity still fires')
  assert.equal(chron.episodeCount, 24, 'episode count includes the added late-evening episode')
  assert.equal(chron.symptomDays, 23, 'days are LOCAL days (24 UTC days would over-count vs appendix A)')
})

Deno.test('CUL-69 — firstLoggedIso reaches BEFORE the detector lookback; firstOnsetIso does not', () => {
  // The real geometry, end to end: the 90-day fallback window opens Apr 3, the chronicity
  // lookback opens ~May 7 (56d back from the Jul 2 window end). An entry between those two
  // dates is IN the report — appendix A prints it — and OUT of the detector's reach, so the
  // two anchors must disagree. Before CUL-69 the flag rendered the detector's anchor as the
  // record's, dating the course a month late on the report's lead safety line.
  const input = buildNyxInput()
  input.events.push(makeEvent({ type: 'vomit', occurredAt: '2026-04-15T14:00:00Z' }))
  const snap = assembleReport(input)
  const chron = snap.safetyFlags.find((f) => f.kind === 'chronicity')
  assert.ok(chron && chron.kind === 'chronicity', 'chronicity fires')
  assert.equal(chron.firstLoggedIso.slice(0, 10), '2026-04-15', 'the record anchor is the earliest in-window entry')
  assert.ok(
    Date.parse(chron.firstOnsetIso) > Date.parse(chron.firstLoggedIso),
    `the detector anchor stays at its lookback edge (got ${chron.firstOnsetIso})`,
  )
  // The evidence anchor must agree with the log the report prints one page later — the
  // contradiction CUL-69 was filed on. Read off appendix A, not off the flag. Compared as
  // INSTANTS: the flag's anchor is re-serialized (…T14:00:00.000Z) while appendix A carries
  // the row's own string, so a string compare would fail on formatting and say nothing.
  const firstInAppendixA = snap.provenance.symptomLog
    .filter((e) => e.type === 'vomit')
    .map((e) => Date.parse(e.occurredAt))
    .sort((a, b) => a - b)[0]
  assert.equal(
    Date.parse(chron.firstLoggedIso),
    firstInAppendixA,
    'flag and appendix A cannot disagree about the record\'s start',
  )
  // And the counts are untouched: an entry outside the lookback is evidence of EXTENT, never
  // a number the engine counted (the exposureRange-vs-range split, kept honest).
  assert.equal(chron.episodeCount, 23, 'the pre-lookback entry does not enter the engine\'s counts')
})

Deno.test('CUL-69 — with nothing before the lookback the two anchors coincide', () => {
  // Refactor-safety direction: passes before and after. The dry-run's own course starts
  // inside the lookback, so the fix must be inert on it.
  const snap = assembleReport(buildNyxInput())
  const chron = snap.safetyFlags.find((f) => f.kind === 'chronicity')
  assert.ok(chron && chron.kind === 'chronicity', 'chronicity fires')
  assert.equal(chron.firstLoggedIso, chron.firstOnsetIso, 'no divergence where the record has nothing earlier')
})

Deno.test('chronicity under a narrow custom window — no partial-set fabrication; cropped episodes disclosed', () => {
  // Detection runs over the report window (its sub-windows nest inside it), so a
  // custom 10-day window means chronicity evaluates only the in-window slice — it
  // goes silent rather than firing off a partial set (the recount's episode-count
  // fallback guard is defense-in-depth for a mismatch this architecture does not
  // produce; the match path is regression-locked by the local-day test above). The
  // §6 cherry-pick guard must still disclose the cropped-out episodes.
  const input = buildNyxInput()
  input.requestedWindow = { startDate: '2026-06-22', endDate: '2026-07-02' }
  const snap = assembleReport(input)
  const chron = snap.safetyFlags.find((f) => f.kind === 'chronicity')
  if (chron && chron.kind === 'chronicity') {
    // If a future architecture change makes it fire here, the flag must never carry
    // a day count smaller than the window slice it is derived from.
    const windowVomitDays = new Set(snap.provenance.symptomLog.map((e) => e.occurredAt.slice(0, 10))).size
    assert.ok(chron.symptomDays >= windowVomitDays, 'never shrunk below the window slice')
  }
  assert.ok(snap.scope.isCustomOverride)
  assert.ok(snap.scope.outOfWindowSymptomCount > 0, 'cropped episodes are disclosed (§6 cherry-pick guard)')
})

// ── Round-2 (B-221) — At-a-glance no-trial tile inputs + intake mode ─────────────

Deno.test('R2-2 — AtAGlance derives since-onset, days-since-last-episode, and its logged-day coverage', () => {
  // Primary symptom onset Jun 1, last episode Jun 25 (window ends Jul 2 local). A treat on Jun 30
  // is a LOGGED day after the last episode but NOT an episode — the guard must count it as coverage,
  // never shorten the days-since gap.
  const input = baseInput({
    events: [
      makeEvent({ type: 'vomit', occurredAt: at('2026-06-01') }),
      makeEvent({ type: 'vomit', occurredAt: at('2026-06-10') }),
      makeEvent({ type: 'vomit', occurredAt: at('2026-06-20') }),
      makeEvent({ type: 'vomit', occurredAt: at('2026-06-25') }),
      makeEvent({
        type: 'meal',
        occurredAt: at('2026-06-30', '09:00:00'),
        meal: { foodItemId: 'ft', intakeRating: null, quantity: null, foodType: 'treat', format: 'treat', primaryProtein: 'chicken', brand: 'T', productName: 'C' },
      }),
    ],
  })
  const ag = assembleReport(input).atAGlance
  assert.equal(ag.primarySymptom?.type, 'vomit')
  assert.equal(ag.sinceOnsetDays, 32, 'Jun 1 → Jul 2 inclusive = 32 days')
  assert.equal(ag.daysSinceLastEpisode, 7, 'Jun 25 → Jul 2 = 7 days (the treat does not shorten it)')
  assert.equal(ag.loggedDaysSinceLastEpisode, 1, 'the Jun 30 treat is the one logged day since the last episode')
})

Deno.test('R2-2 — daysSinceLastEpisode is 0 when the most recent episode is the window-end day', () => {
  const input = baseInput({
    events: [
      makeEvent({ type: 'vomit', occurredAt: at('2026-06-01') }),
      makeEvent({ type: 'vomit', occurredAt: at('2026-07-02') }), // window end (local)
    ],
  })
  const ag = assembleReport(input).atAGlance
  assert.equal(ag.daysSinceLastEpisode, 0, 'an episode today reads 0 days since — never negative')
})

Deno.test('R2-3 / CUL-497 — the intake summary is a plurality, a split, or nothing, and never a picked side', () => {
  const mealAt = (date: string, rating: 'all' | 'most' | 'some' | 'picked' | 'refused') =>
    makeEvent({
      type: 'meal',
      occurredAt: at(date, '18:00:00'),
      meal: { foodItemId: 'fm', intakeRating: rating, quantity: 'n', foodType: 'meal', format: 'wet_canned', primaryProtein: 'tuna', brand: 'F', productName: 'T' },
    })
  const plurality = assembleReport(
    baseInput({ events: [mealAt('2026-06-10', 'some'), mealAt('2026-06-11', 'some'), mealAt('2026-06-12', 'some'), mealAt('2026-06-13', 'all')] }),
  )
  assert.deepEqual(
    summariseIntake(plurality.diet.mealCompletion!.intakeBreakdown),
    { kind: 'typical', rating: 'some', count: 3 },
    'the most common repeated rating wins',
  )
  const tied = assembleReport(
    baseInput({ events: [mealAt('2026-06-10', 'all'), mealAt('2026-06-11', 'all'), mealAt('2026-06-12', 'some'), mealAt('2026-06-13', 'some')] }),
  )
  // CUL-497 — the pre-existing contract, unchanged: a tie never picks a side. What changed
  // is that it is now DISTINGUISHABLE from an empty set, which is what let one em-dash
  // stand for ninety rated meals and a silence stand for an evenly split record.
  assert.deepEqual(
    summariseIntake(tied.diet.mealCompletion!.intakeBreakdown),
    { kind: 'itemised', ratings: [{ rating: 'all', count: 2 }, { rating: 'some', count: 2 }] },
    'a tie itemises, along the intake scale',
  )
  const none = assembleReport(baseInput({ events: [] }))
  assert.equal(none.diet.mealCompletion, null, 'no rated meal at all')
  assert.deepEqual(summariseIntake([]), { kind: 'none' }, 'and an empty set is its own state, not the tie')
})

Deno.test('#7/#8 — mealItems groups rated meals by food (label · protein · count · span · typical intake)', () => {
  const meal = (date: string, food: string, protein: string, rating: 'all' | 'most' | 'some' | 'picked' | 'refused') =>
    makeEvent({
      type: 'meal',
      occurredAt: at(date, '18:00:00'),
      meal: { foodItemId: food, intakeRating: rating, quantity: 'n', foodType: 'meal', format: 'wet_canned', primaryProtein: protein, brand: food, productName: 'x' },
    })
  const snap = assembleReport(
    baseInput({
      events: [
        meal('2026-06-10', 'instinct-chicken', 'chicken', 'some'),
        meal('2026-06-12', 'instinct-chicken', 'chicken', 'some'),
        meal('2026-06-14', 'instinct-chicken', 'chicken', 'all'),
        meal('2026-06-11', 'instinct-turkey', 'turkey', 'picked'),
      ],
    }),
  )
  const items = snap.diet.mealItems
  assert.equal(items.length, 2, 'one row per food item')
  // Sorted by count desc → chicken (3) then turkey (1).
  assert.equal(items[0].count, 3)
  assert.equal(items[0].primaryProtein, 'chicken')
  assert.deepEqual(summariseIntake(items[0].intakeBreakdown), { kind: 'typical', rating: 'some', count: 2 }, 'strict-plurality typical intake across the grouped food (some 2 vs all 1)')
  assert.equal(items[0].firstDate, '2026-06-10')
  assert.equal(items[0].lastDate, '2026-06-14')
  assert.equal(items[1].count, 1)
  assert.equal(items[1].primaryProtein, 'turkey')
  // One meal of this food: a fact, never a habit (the n floor).
  assert.deepEqual(summariseIntake(items[1].intakeBreakdown), { kind: 'itemised', ratings: [{ rating: 'picked', count: 1 }] })
  // Fully rated, so the meals logged reconcile with mealCompletion.ratedMeals — never a double
  // count. A partly rated record is CUL-1274's test below.
  assert.equal(items.reduce((a, i) => a + i.count, 0), snap.diet.mealCompletion?.ratedMeals)
})

Deno.test('R2-2 ADVERSARIAL — days-since is the most recent episode of ANY symptom, never just the primary', () => {
  // Primary symptom = vomiting (8, last on Jun 2 = 30 d before the Jul 2 window end); a lower-count
  // SECONDARY symptom (diarrhea, 2) has an episode on the window-end day. The generic "most recent
  // episode" tile must read 0 days — NOT 30 — or it advertises a false symptom-free streak and hides
  // a same-day sign (the blocking adversarial counterexample this fix closes).
  const vomits = ['2026-04-10', '2026-04-20', '2026-05-01', '2026-05-10', '2026-05-20', '2026-05-28', '2026-06-01', '2026-06-02'].map((d) =>
    makeEvent({ type: 'vomit', occurredAt: at(d) }),
  )
  const diarrhea = ['2026-06-15', '2026-07-02'].map((d) => makeEvent({ type: 'diarrhea', occurredAt: at(d) }))
  const ag = assembleReport(baseInput({ events: [...vomits, ...diarrhea] })).atAGlance
  assert.equal(ag.primarySymptom?.type, 'vomit', 'vomiting is the higher-count primary symptom')
  assert.equal(ag.daysSinceLastEpisode, 0, 'diarrhea today is the most recent episode of ANY symptom — the gap is 0, not 30')
})

// ── Incident photos — Appendix E manifest (PR 7) ────────────────────────────────

function mkAttachment(
  eventId: string,
  storagePath: string,
  o: { sortOrder?: number; mimeType?: string | null } = {},
): import('./report.ts').ReportAttachmentInput {
  return { id: `att:${storagePath}`, eventId, storagePath, mimeType: o.mimeType ?? 'image/jpeg', sortOrder: o.sortOrder ?? 0 }
}

Deno.test('PR7 photos — one entry per attachment, most-recent-first, dataUri null in pure assembly', () => {
  const v1 = makeEvent({ id: 'v1', type: 'vomit', occurredAt: at('2026-06-10') })
  const v2 = makeEvent({ id: 'v2', type: 'vomit', occurredAt: at('2026-06-20') })
  const snap = assembleReport(
    baseInput({
      events: [v1, v2],
      attachments: [
        mkAttachment('v1', 'pet/v1-a.jpg', { sortOrder: 0 }),
        mkAttachment('v2', 'pet/v2-a.jpg', { sortOrder: 0 }),
        mkAttachment('v2', 'pet/v2-b.jpg', { sortOrder: 1 }),
      ],
    }),
  )
  assert.equal(snap.incidentPhotos.length, 3, 'one entry per attachment')
  // Most-recent-first: both v2 photos (Jun 20) precede the v1 photo (Jun 10).
  assert.deepEqual(
    snap.incidentPhotos.map((p) => p.storagePath),
    ['pet/v2-a.jpg', 'pet/v2-b.jpg', 'pet/v1-a.jpg'],
  )
  assert.ok(snap.incidentPhotos.every((p) => p.dataUri === null), 'no image bytes in the pure layer')
})

Deno.test('PR7 photos — ONLY observation incidents; meal/med/weight photos are never incident photos', () => {
  const vomit = makeEvent({ id: 'v', type: 'vomit', occurredAt: at('2026-06-10') })
  const stool = makeEvent({ id: 's', type: 'stool_normal', occurredAt: at('2026-06-11') })
  const meal = makeEvent({
    id: 'm',
    type: 'meal',
    occurredAt: at('2026-06-12'),
    meal: { foodItemId: 'f1', intakeRating: 'all', quantity: null, foodType: 'meal', format: 'wet_canned', primaryProtein: 'duck', brand: 'B', productName: 'P' },
  })
  const weight = makeEvent({ id: 'w', type: 'weight_check', occurredAt: at('2026-06-13') })
  const snap = assembleReport(
    baseInput({
      events: [vomit, stool, meal, weight],
      attachments: [
        mkAttachment('v', 'p/v.jpg'),
        mkAttachment('s', 'p/s.jpg'),
        mkAttachment('m', 'p/m.jpg'), // a food photo — must NOT be an incident photo
        mkAttachment('w', 'p/w.jpg'),
      ],
    }),
  )
  assert.deepEqual(
    snap.incidentPhotos.map((p) => p.type).sort(),
    ['stool_normal', 'vomit'],
    'only the vomit + normal-stool photos are incidents; the meal + weight photos are excluded',
  )
})

// ── B-247 PR 7 — stool AI-read aggregate on StoolCharacteristics.ai ───────────────

Deno.test('stool ai: null when stool events exist but none has an analysis', () => {
  const snap = assembleReport(
    baseInput({
      events: [makeEvent({ id: 's1', type: 'stool_normal', occurredAt: at('2026-06-11') })],
    }),
  )
  assert.ok(snap.stool)
  assert.equal(snap.stool!.total, 1)
  assert.equal(snap.stool!.ai, null, 'no analysis ⇒ ai layer is null, counts still render')
})

Deno.test('stool ai: Bristol/colour distributed over ASSESSED only; unsure + non-completed excluded', () => {
  const snap = assembleReport(
    baseInput({
      events: [
        makeEvent({ id: 's1', type: 'stool_normal', occurredAt: at('2026-06-11') }),
        makeEvent({ id: 's2', type: 'diarrhea', occurredAt: at('2026-06-12') }),
        makeEvent({ id: 's3', type: 'stool_normal', occurredAt: at('2026-06-13') }),
        makeEvent({ id: 's4', type: 'stool_normal', occurredAt: at('2026-06-14') }),
      ],
      aiAnalyses: [
        mkAnalysis('s1', { status: 'completed', stoolConsistency: 'type_4_smooth_soft', stoolColour: 'brown' }),
        mkAnalysis('s2', { status: 'completed', stoolConsistency: 'type_6_mushy', stoolColour: 'brown' }),
        // 'unsure' consistency must NOT enter the distribution (not a legible read).
        mkAnalysis('s3', { status: 'completed', stoolConsistency: 'unsure', stoolColour: 'unsure' }),
        // a non-completed read contributes to the four-state count but NOT the descriptive aggregate.
        mkAnalysis('s4', { status: 'uncertain', stoolConsistency: 'type_7_watery', stoolColour: 'green' }),
      ],
    }),
  )
  const ai = snap.stool!.ai!
  assert.equal(ai.totalIncidents, 4)
  assert.equal(ai.withAnalysis, 4)
  assert.deepEqual(ai.states, { completed: 3, uncertain: 1, failed: 0, pending: 0 })
  assert.equal(ai.assessedCount, 3)
  assert.deepEqual(ai.consistencyDistribution, { type_4_smooth_soft: 1, type_6_mushy: 1 })
  assert.deepEqual(ai.colourDistribution, { brown: 2 })
})

Deno.test('stool ai: present-only blood/mucus — never folds no/unsure into presence', () => {
  const snap = assembleReport(
    baseInput({
      events: [
        makeEvent({ id: 's1', type: 'diarrhea', occurredAt: at('2026-06-11') }),
        makeEvent({ id: 's2', type: 'diarrhea', occurredAt: at('2026-06-12') }),
      ],
      aiAnalyses: [
        mkAnalysis('s1', { status: 'completed', stoolBloodPresent: 'yes', stoolBloodType: 'dark_tarry', stoolMucusPresent: 'yes' }),
        mkAnalysis('s2', { status: 'completed', stoolBloodPresent: 'no', stoolMucusPresent: 'unsure' }),
      ],
    }),
  )
  const ai = snap.stool!.ai!
  assert.equal(ai.bloodPresent.length, 1, 'only the yes-blood incident')
  assert.equal(ai.bloodPresent[0].kind, 'dark_tarry', 'melena subtype carried')
  assert.equal(ai.mucusPresent.length, 1, 'no/unsure mucus never manufactured into presence')
  assert.equal(ai.mucusPresent[0].eventId, 's1')
})

Deno.test('stool blood ELEVATES to the page-1 safety band (source=stool), like vomit blood', () => {
  const snap = assembleReport(
    baseInput({
      events: [makeEvent({ id: 's1', type: 'diarrhea', occurredAt: at('2026-06-26') })],
      aiAnalyses: [mkAnalysis('s1', { status: 'completed', stoolBloodPresent: 'yes', stoolBloodType: 'dark_tarry' })],
    }),
  )
  const blood = snap.safetyFlags.filter((f) => f.kind === 'present_blood')
  assert.equal(blood.length, 1)
  assert.equal((blood[0] as { source: string }).source, 'stool')
  assert.equal((blood[0] as { incidents: unknown[] }).incidents.length, 1)
})

Deno.test('stool mucus does NOT elevate to the safety band (monitor-tier, D5)', () => {
  const snap = assembleReport(
    baseInput({
      events: [makeEvent({ id: 's1', type: 'diarrhea', occurredAt: at('2026-06-26') })],
      aiAnalyses: [mkAnalysis('s1', { status: 'completed', stoolBloodPresent: 'no', stoolMucusPresent: 'yes' })],
    }),
  )
  assert.equal(snap.safetyFlags.filter((f) => f.kind === 'present_blood').length, 0)
})

Deno.test('stool incident phenotype (Appendix A/E) carries Bristol + present blood; photo safety class = blood', () => {
  const snap = assembleReport(
    baseInput({
      events: [makeEvent({ id: 's1', type: 'diarrhea', occurredAt: at('2026-06-26') })],
      aiAnalyses: [mkAnalysis('s1', { status: 'completed', stoolConsistency: 'type_6_mushy', stoolColour: 'black_tarry', stoolBloodPresent: 'yes', stoolBloodType: 'dark_tarry', stoolMucusPresent: 'no' })],
      attachments: [mkAttachment('s1', 'p/s1.jpg')],
    }),
  )
  const ph = snap.provenance.symptomLog.find((e) => e.eventId === 's1')!.phenotype!
  assert.equal(ph.kind, 'stool')
  assert.equal(ph.bristol, 'type_6_mushy')
  assert.equal(ph.stoolBlood, 'dark_tarry')
  assert.equal(ph.bloodPresent, null) // vomit field stays null on a stool phenotype
  const photo = snap.incidentPhotos.find((p) => p.eventId === 's1')!
  assert.equal(photo.safety, 'blood') // a stool blood photo leads Appendix E + the band thumbnail
})

Deno.test('stool ai: §5.9 — a blood flag on a DROPPED same-minute duplicate still surfaces', () => {
  // Two stool logs 30s apart collapse to one incident; the fresh_red rides the dropped member.
  const snap = assembleReport(
    baseInput({
      events: [
        makeEvent({ id: 'a', type: 'diarrhea', occurredAt: at('2026-06-15', '10:00:00') }),
        makeEvent({ id: 'b', type: 'diarrhea', occurredAt: at('2026-06-15', '10:00:30') }),
      ],
      aiAnalyses: [
        mkAnalysis('a', { status: 'completed', stoolBloodPresent: 'no' }),
        mkAnalysis('b', { status: 'completed', stoolBloodPresent: 'yes', stoolBloodType: 'fresh_red' }),
      ],
    }),
  )
  const ai = snap.stool!.ai!
  assert.equal(ai.totalIncidents, 1, 'the two logs collapsed to one incident')
  assert.equal(ai.bloodPresent.length, 1, 'the flag on the dropped duplicate is unioned in')
  assert.equal(ai.bloodPresent[0].kind, 'fresh_red')
})

Deno.test('PR7 photos — present blood/foreign sets the safety class; matches the safety band exactly', () => {
  const bloody = makeEvent({ id: 'vb', type: 'vomit', occurredAt: at('2026-06-20') })
  const foreign = makeEvent({ id: 'vf', type: 'vomit', occurredAt: at('2026-06-18') })
  const plain = makeEvent({ id: 'vp', type: 'vomit', occurredAt: at('2026-06-16') })
  const snap = assembleReport(
    baseInput({
      events: [bloody, foreign, plain],
      aiAnalyses: [
        mkAnalysis('vb', { status: 'completed', bloodPresent: 'fresh_red', contents: ['bile'], consistency: 'foamy' }),
        mkAnalysis('vf', { status: 'completed', foreignMaterialPresent: 'yes', foreignMaterialNote: 'string', contents: ['partially_digested_food'], consistency: 'chunky' }),
        mkAnalysis('vp', { status: 'completed', bloodPresent: 'none_visible', foreignMaterialPresent: 'no', contents: ['partially_digested_food'], consistency: 'chunky' }),
      ],
      attachments: [mkAttachment('vb', 'p/vb.jpg'), mkAttachment('vf', 'p/vf.jpg'), mkAttachment('vp', 'p/vp.jpg')],
    }),
  )
  const byEvent = new Map(snap.incidentPhotos.map((p) => [p.eventId, p]))
  assert.equal(byEvent.get('vb')!.safety, 'blood')
  assert.equal(byEvent.get('vf')!.safety, 'foreign')
  assert.equal(byEvent.get('vp')!.safety, null, 'none_visible/no NEVER sets a safety class')
  // The flagged photos are exactly the incidents that lead the safety band.
  const bandBloodIds = snap.safetyFlags.filter((f) => f.kind === 'present_blood').flatMap((f: any) => f.incidents.map((i: any) => i.eventId))
  const bandForeignIds = snap.safetyFlags.filter((f) => f.kind === 'present_foreign').flatMap((f: any) => f.incidents.map((i: any) => i.eventId))
  assert.deepEqual(bandBloodIds, ['vb'])
  assert.deepEqual(bandForeignIds, ['vf'])
})

Deno.test('PR7 photos — an `unsure` foreign read NEVER sets a safety class (present-only, §5.9)', () => {
  const v = makeEvent({ id: 'vu', type: 'vomit', occurredAt: at('2026-06-20') })
  const snap = assembleReport(
    baseInput({
      events: [v],
      aiAnalyses: [mkAnalysis('vu', { status: 'completed', bloodPresent: 'unsure', foreignMaterialPresent: 'unsure', contents: ['bile'], consistency: 'foamy' })],
      attachments: [mkAttachment('vu', 'p/vu.jpg')],
    }),
  )
  assert.equal(snap.incidentPhotos[0].safety, null, 'unsure is not presence — never leads the band')
  assert.equal(snap.incidentPhotos[0].phenotype?.foreignPresent, null, 'unsure renders as null, never a positive "no"')
})

Deno.test('PR7 photos — a photo on a DROPPED same-minute duplicate still belongs to the surviving incident (§5.11)', () => {
  // Two same-minute vomit logs collapse to one incident; the photo + completed read live on the
  // log that loses the representative race. The manifest must still carry that photo + its flag.
  const rep = makeEvent({ id: 'dup-rep', type: 'vomit', occurredAt: at('2026-06-20', '10:00:00') })
  const twin = makeEvent({ id: 'dup-twin', type: 'vomit', occurredAt: at('2026-06-20', '10:00:20') })
  const snap = assembleReport(
    baseInput({
      events: [rep, twin],
      aiAnalyses: [mkAnalysis('dup-twin', { status: 'completed', bloodPresent: 'coffee_ground', contents: ['bile'], consistency: 'foamy' })],
      attachments: [mkAttachment('dup-twin', 'p/twin.jpg')],
    }),
  )
  assert.equal(snap.incidentPhotos.length, 1, 'the collapsed bout carries its one photo')
  assert.equal(snap.incidentPhotos[0].safety, 'blood', 'the flag on the dropped twin still fires')
})

Deno.test('PR7 photos — out-of-window incident photos are excluded (window-scoped like Appendix A)', () => {
  const inWin = makeEvent({ id: 'in', type: 'vomit', occurredAt: at('2026-06-20') })
  const outWin = makeEvent({ id: 'out', type: 'vomit', occurredAt: at('2026-01-05') }) // before the 90d fallback
  const snap = assembleReport(
    baseInput({ events: [inWin, outWin], attachments: [mkAttachment('in', 'p/in.jpg'), mkAttachment('out', 'p/out.jpg')] }),
  )
  assert.deepEqual(snap.incidentPhotos.map((p) => p.eventId), ['in'], 'only the in-window incident photo is carried')
})

Deno.test('PR7 photos — no attachments ⇒ an EMPTY manifest (Appendix E simply will not render)', () => {
  const snap = assembleReport(baseInput({ events: [makeEvent({ type: 'vomit', occurredAt: at('2026-06-20') })] }))
  assert.deepEqual(snap.incidentPhotos, [])
})

Deno.test('PR7 photos — an analyzed vomit whose photo was REMOVED is disclosed, not silently dropped', () => {
  // Owner removed the photo after it was analysed (attachment gone, event_ai_analysis persists).
  const kept = makeEvent({ id: 'kept', type: 'vomit', occurredAt: at('2026-06-20') })
  const removed = makeEvent({ id: 'removed', type: 'vomit', occurredAt: at('2026-06-18') })
  const snap = assembleReport(
    baseInput({
      events: [kept, removed],
      aiAnalyses: [
        mkAnalysis('kept', { status: 'completed', contents: ['bile'], consistency: 'foamy' }),
        mkAnalysis('removed', { status: 'completed', contents: ['partially_digested_food'], consistency: 'chunky' }),
      ],
      attachments: [mkAttachment('kept', 'p/kept.jpg')], // only the kept one has a retained photo
    }),
  )
  assert.equal(snap.incidentPhotos.length, 1, 'only the retained photo is a card')
  assert.equal(snap.incidentPhotos[0].eventId, 'kept')
  assert.equal(snap.incidentPhotosRemoved.length, 1, 'the removed-photo incident is counted for disclosure')
})

Deno.test('PR7 photos — a vomit with NO analysis and no photo is NOT counted as removed (never photographed)', () => {
  const noPhoto = makeEvent({ id: 'np', type: 'vomit', occurredAt: at('2026-06-20') })
  const snap = assembleReport(baseInput({ events: [noPhoto] })) // no analysis, no attachment
  assert.equal(snap.incidentPhotos.length, 0)
  assert.equal(snap.incidentPhotosRemoved.length, 0, 'an unphotographed incident is not a removed photo')
})

Deno.test('PR7/B-246 slice — chronicity flag daysSinceLastEpisode agrees with the At-a-glance tile (local-day, no UTC drift)', () => {
  // The flag's "days since the most recent episode" and the tile's are the SAME quantity for a
  // single-symptom chronic course; a UTC-vs-local off-by-one on the LEAD safety line was the
  // cold-read blocker (flag "4" vs tile "5"). Both must now read the report's local-day value.
  const days = ['2026-05-15', '2026-05-19', '2026-05-23', '2026-05-27', '2026-05-31', '2026-06-04', '2026-06-09', '2026-06-14', '2026-06-19', '2026-06-23', '2026-06-27']
  const events = days.map((d) => makeEvent({ type: 'vomit', occurredAt: at(d) }))
  const snap = assembleReport(baseInput({ events }))
  const chron = snap.safetyFlags.find((f) => f.kind === 'chronicity')
  assert.ok(chron && chron.kind === 'chronicity', 'chronicity fires on this course')
  assert.equal(
    (chron as { daysSinceLastEpisode: number }).daysSinceLastEpisode,
    snap.atAGlance.daysSinceLastEpisode,
    'the lead safety flag and the At-a-glance tile show the same local-day gap',
  )
})

// ── B-351 slice 5 — the captured protein set on the vet report (§9, D10) ───────
//
// Two questions run through every test below, and they are NOT the same question:
//   (1) WHAT IS IN THIS FOOD?   — present-only, always safe to state, and the whole
//       sensitivity win: a hidden secondary protein is the textbook reason an
//       elimination trial silently fails, and until slice 1 we never stored it.
//   (2) IS THAT EVERYTHING?     — a claim about ABSENCE, licensed ONLY by D10's
//       completeness gate. `proteins: ['duck']` off a marketing-name-only read is
//       byte-identical to a duck food whose panel was genuinely read, and the report
//       is served under a provenance line saying the labels were read — so getting
//       this wrong tells a vet a contaminated elimination food is clean.

const PANEL_DUCK_CHICKEN = 'Duck, duck meal, chicken by-product meal, brewers rice, chicken fat.'

/** A meal-ish event carrying a food with an explicit protein set. */
function proteinMeal(opts: {
  occurredAt: string
  foodItemId?: string
  foodType?: 'meal' | 'treat' | 'other'
  format?: FoodFormat
  primaryProtein?: string | null
  proteins?: string[] | null
  ingredientsNotes?: string | null
  extractionConfidence?: unknown
  brand?: string
  productName?: string
  intakeRating?: 'all' | 'most' | 'some' | null
}): ReportEventInput {
  return makeEvent({
    type: 'meal',
    occurredAt: opts.occurredAt,
    meal: {
      foodItemId: opts.foodItemId ?? 'food-x',
      intakeRating: opts.intakeRating ?? null,
      quantity: null,
      foodType: opts.foodType ?? 'treat',
      format: opts.format ?? 'treat',
      primaryProtein: opts.primaryProtein ?? null,
      proteins: opts.proteins ?? null,
      ingredientsNotes: opts.ingredientsNotes ?? null,
      extractionConfidence: opts.extractionConfidence ?? null,
      brand: opts.brand ?? 'Brand',
      productName: opts.productName ?? 'Product',
    },
  })
}

Deno.test('B-351 §9 — an off-diet feeding counts for EVERY protein in its food, not just the primary', () => {
  // The sensitivity win, stated as a count: one duck-and-chicken treat is one duck
  // exposure AND one chicken exposure. Tallying only `primary_protein` is exactly what
  // made the contaminant invisible to every clinical surface.
  const snap = assembleReport(
    baseInput({
      events: [
        proteinMeal({
          occurredAt: at('2026-06-10'),
          primaryProtein: 'duck',
          proteins: ['duck', 'chicken'],
          ingredientsNotes: PANEL_DUCK_CHICKEN,
          extractionConfidence: { proteins: 0.92 },
        }),
      ],
    }),
  )
  assert.equal(snap.provenance.proteinExposureTally.duck, 1)
  assert.equal(snap.provenance.proteinExposureTally.chicken, 1, 'the hidden secondary is a real exposure')
  assert.equal(snap.proteinTimeline.totalFeedings, 1, 'still ONE feeding — exposures and feedings are different units')
  assert.equal(
    snap.proteinTimeline.feedingsByWeek.reduce((a, b) => a + b, 0),
    1,
    'the weekly feeding denominator counts the feeding once',
  )
  assert.equal(
    snap.proteinTimeline.bins.flat().reduce((a, b) => a + b, 0),
    2,
    'but the stack carries both bands — sum-over-bins is an exposure count',
  )
})

Deno.test('B-351 D10 — a set is COMPLETE only when the panel was captured AND legibly read', () => {
  const mk = (notes: string | null, conf: unknown) =>
    assembleReport(
      baseInput({
        events: [
          proteinMeal({
            occurredAt: at('2026-06-10'),
            primaryProtein: 'duck',
            proteins: ['duck'],
            ingredientsNotes: notes,
            extractionConfidence: conf,
          }),
        ],
      }),
    ).provenance.confounders[0].proteinSet

  assert.equal(mk(PANEL_DUCK_CHICKEN, { proteins: 0.92 }).complete, true, 'panel captured + read')
  assert.equal(mk(null, { proteins: 0.92 }).complete, false, 'no panel text — a marketing-name-only read')
  assert.equal(mk(PANEL_DUCK_CHICKEN, { proteins: 0.2 }).complete, false, 'panel present but not legibly read')
  assert.equal(mk(PANEL_DUCK_CHICKEN, null).complete, false, 'legacy row with no confidence is never assumed fine')
  // The routine partial tool call: a legible panel read at high confidence with the
  // `proteins` array simply omitted. An absent field is not an attested absence.
  const empty = assembleReport(
    baseInput({
      events: [
        proteinMeal({
          occurredAt: at('2026-06-10'),
          primaryProtein: null,
          proteins: [],
          ingredientsNotes: PANEL_DUCK_CHICKEN,
          extractionConfidence: { proteins: 0.95 },
        }),
      ],
    }),
  ).provenance.confounders[0].proteinSet
  assert.deepEqual(empty.proteins, [])
  assert.equal(empty.complete, false, 'an EMPTY set can never carry a completeness claim')
})

Deno.test('B-351 D10 — incompleteFeedings makes the tally a disclosed FLOOR, never a silent under-count', () => {
  const snap = assembleReport(
    baseInput({
      events: [
        // Read off a real panel.
        proteinMeal({
          occurredAt: at('2026-06-10'),
          foodItemId: 'f-read',
          primaryProtein: 'duck',
          proteins: ['duck', 'chicken'],
          ingredientsNotes: PANEL_DUCK_CHICKEN,
          extractionConfidence: { proteins: 0.92 },
        }),
        // Never read — its secondaries, whatever they are, are missing from the tally.
        proteinMeal({ occurredAt: at('2026-06-11'), foodItemId: 'f-unread', primaryProtein: 'beef', proteins: ['beef'] }),
        proteinMeal({ occurredAt: at('2026-06-12'), foodItemId: 'f-unread', primaryProtein: 'beef', proteins: ['beef'] }),
      ],
    }),
  )
  assert.equal(snap.proteinTimeline.totalFeedings, 3)
  assert.equal(snap.proteinTimeline.incompleteFeedings, 2, 'both unread feedings are disclosed')
})

Deno.test('B-351 §8 shape ① — the trial food carrying an off-trial protein is surfaced on the trial itself', () => {
  const snap = assembleReport(
    baseInput({
      dietTrials: [
        {
          id: 'dt1',
          foodItemId: 'f-trial',
          startedAt: '2026-05-08',
          targetDurationDays: 56,
          status: 'active',
          completedAt: null,
          vetName: 'Dr. Chen',
          foodLabel: 'Novel Duck',
          primaryProtein: 'duck',
          proteins: ['duck', 'chicken'],
          ingredientsNotes: PANEL_DUCK_CHICKEN,
          extractionConfidence: { proteins: 0.9 },
        },
      ],
    }),
  )
  assert.equal(snap.diet.trialTargetProtein, 'duck')
  assert.deepEqual(snap.diet.trial!.proteinSet.proteins, ['duck', 'chicken'])
  assert.deepEqual(
    snap.diet.trial!.proteinSet.offTrial,
    ['chicken'],
    'the duck trial diet lists chicken — the finding this whole spec exists for',
  )
})

Deno.test('B-351 §8 shape ② — an off-diet food fed during the trial carries its off-trial proteins', () => {
  const snap = assembleReport(
    baseInput({
      dietTrials: [
        {
          id: 'dt1',
          foodItemId: 'f-trial',
          startedAt: '2026-05-08',
          targetDurationDays: 56,
          status: 'active',
          completedAt: null,
          vetName: null,
          foodLabel: 'Novel Duck',
          primaryProtein: 'duck',
          proteins: ['duck'],
          ingredientsNotes: 'Duck, duck meal, brewers rice, sunflower oil.',
          extractionConfidence: { proteins: 0.9 },
        },
      ],
      events: [
        proteinMeal({
          occurredAt: at('2026-06-10'),
          primaryProtein: 'chicken',
          proteins: ['chicken', 'salmon'],
          ingredientsNotes: 'Chicken, chicken meal, salmon meal, rice.',
          extractionConfidence: { proteins: 0.88 },
        }),
      ],
    }),
  )
  assert.deepEqual(snap.provenance.confounders[0].proteinSet.offTrial, ['chicken', 'salmon'])
  assert.deepEqual(snap.diet.trial!.proteinSet.offTrial, [], 'the trial diet itself is clean here')
})

Deno.test('B-351 — no active trial means NO off-trial marking anywhere (silence, never an all-clear)', () => {
  const snap = assembleReport(
    baseInput({
      events: [proteinMeal({ occurredAt: at('2026-06-10'), primaryProtein: 'chicken', proteins: ['chicken', 'salmon'] })],
    }),
  )
  assert.equal(snap.diet.trialTargetProtein, null)
  assert.deepEqual(snap.provenance.confounders[0].proteinSet.offTrial, [])
  assert.deepEqual(snap.provenance.confounders[0].proteinSet.proteins, ['chicken', 'salmon'], 'the set is still captured')
})

Deno.test('B-351 — a trial food whose main protein was CLEARED disables the check rather than inverting it', () => {
  // Slice 3 demotes a cleared main into the tail and writes a NULL primary, so
  // `proteins[0]` is then a protein the owner explicitly un-designated. Keying the
  // target off proteins[0] would resurrect it AND invert the check — every OTHER
  // protein, including the real trial protein, would be reported as the contaminant.
  const snap = assembleReport(
    baseInput({
      dietTrials: [
        {
          id: 'dt1',
          foodItemId: 'f-trial',
          startedAt: '2026-05-08',
          targetDurationDays: 56,
          status: 'active',
          completedAt: null,
          vetName: null,
          foodLabel: 'Novel Duck',
          primaryProtein: null,
          proteins: ['duck', 'chicken'],
          ingredientsNotes: PANEL_DUCK_CHICKEN,
          extractionConfidence: { proteins: 0.9 },
        },
      ],
      events: [proteinMeal({ occurredAt: at('2026-06-10'), primaryProtein: 'duck', proteins: ['duck'] })],
    }),
  )
  assert.equal(snap.diet.trialTargetProtein, null, 'no designated target — the check is disabled')
  assert.deepEqual(snap.diet.trial!.proteinSet.offTrial, [])
  assert.deepEqual(snap.provenance.confounders[0].proteinSet.offTrial, [], 'the real trial protein is NOT blamed')
})

Deno.test('B-351 — a legacy row with only primary_protein still yields a one-element (incomplete) set', () => {
  // Migration 039 backfilled `proteins` from `primary_protein`, but a row written
  // through the pre-slice-3 window can still arrive with the array absent. It must
  // degrade to the primary, not drop out of the report's protein picture entirely.
  const snap = assembleReport(
    baseInput({ events: [proteinMeal({ occurredAt: at('2026-06-10'), primaryProtein: 'Chicken By-Product Meal', proteins: null })] }),
  )
  const set = snap.provenance.confounders[0].proteinSet
  assert.deepEqual(set.proteins, ['chicken'], 'canonicalized, so it pools with every other chicken exposure')
  assert.equal(set.complete, false)
  assert.equal(snap.provenance.proteinExposureTally.chicken, 1)
})

Deno.test('B-351 — a feeding with no usable protein is counted as unknown, never tallied as a protein', () => {
  // The §5.1 guarantee, re-checked under set-membership: the junk sentinel path must
  // still route to proteinUnknownCount rather than producing a "null ×N" tally line.
  const snap = assembleReport(
    baseInput({
      events: [
        proteinMeal({ occurredAt: at('2026-06-10'), primaryProtein: 'null', proteins: null }),
        proteinMeal({ occurredAt: at('2026-06-11'), primaryProtein: null, proteins: [] }),
      ],
    }),
  )
  assert.equal(snap.provenance.proteinUnknownCount, 2)
  assert.deepEqual(Object.keys(snap.provenance.proteinExposureTally), [])
  assert.equal(snap.proteinTimeline.unknownByWeek.reduce((a, b) => a + b, 0), 2)
})

Deno.test('B-351 — §5.6 reconciles in FEEDINGS: appendix rows, totalFeedings and feedingsByWeek agree', () => {
  // Set-membership broke the old "sum-over-bins === feeding count" identity on purpose
  // (a feeding can now contribute several bands). The reconciliation that must survive
  // is the one the render actually cites: feedings.
  const snap = assembleReport(
    baseInput({
      events: [
        proteinMeal({ occurredAt: at('2026-06-10'), primaryProtein: 'duck', proteins: ['duck', 'chicken'] }),
        proteinMeal({ occurredAt: at('2026-06-17'), primaryProtein: 'beef', proteins: ['beef'] }),
        proteinMeal({ occurredAt: at('2026-06-24'), primaryProtein: null, proteins: [] }),
      ],
    }),
  )
  assert.equal(snap.provenance.confounders.length, snap.proteinTimeline.totalFeedings)
  assert.equal(
    snap.proteinTimeline.feedingsByWeek.reduce((a, b) => a + b, 0),
    snap.proteinTimeline.totalFeedings,
  )
})

Deno.test('B-497 — mealDaysByBucket counts MEALS, not any log: a logged symptom is not diet observation', () => {
  // The adversarial-reviewer's counterexample. Week 0: an off-diet treat (so the timeline renders)
  // — a meal-type log, so the diet was observed. Week 1: a logged VOMIT and NO meal — the canonical
  // diet-trial owner who records symptoms but not meals. The off-diet chart's "was the diet
  // observed?" signal (`mealDaysByBucket`) must NOT fire on the vomit, or week 1 renders a clean
  // "0" over a diet nobody watched — reassurance-on-absence. This is why it counts meals, not
  // `loggedDayNums` (the symptom chart's any-log signal, which DOES fire on the vomit).
  const snap = assembleReport(
    baseInput({
      requestedWindow: { startDate: '2026-06-01', endDate: '2026-06-14' }, // 14 d → 2 weekly buckets
      events: [
        proteinMeal({ occurredAt: at('2026-06-02'), foodType: 'treat', primaryProtein: 'chicken', proteins: ['chicken'] }),
        // A real meal in week 0 — since CUL-1779 a treat alone is not diet observation.
        proteinMeal({ occurredAt: at('2026-06-03'), foodType: 'meal', format: 'dry_kibble', primaryProtein: 'salmon', proteins: ['salmon'] }),
        makeEvent({ type: 'vomit', occurredAt: at('2026-06-10') }),
      ],
    }),
  )
  const pt = snap.proteinTimeline
  assert.equal(pt.mealDaysByBucket.length, 2, 'two weekly buckets')
  assert.ok(pt.mealDaysByBucket[0] > 0, 'week 0 had a meal-type log — the diet was observed')
  assert.equal(pt.mealDaysByBucket[1], 0, 'week 1 had only a vomit — a symptom is NOT diet observation')
  assert.equal(pt.feedingsByWeek[1], 0, 'and no off-diet feeding fell in week 1')
  // The contrast that proves the fix: the any-log signal (what the chart used to gate on) DOES fire
  // on the vomit week, so gating the clean "0" on it would have asserted a clean diet nobody watched.
  const vomit = snap.symptoms.find((s) => s.type === 'vomit')
  assert.ok(vomit, 'the vomit aggregate exists')
  assert.ok(vomit!.loggedDaysByBucket[1] > 0, 'any-log fires on the vomit week — the OLD, wrong signal')
})

Deno.test('CUL-1779 — a treat is not diet observation: a treat-only day never counts toward mealDaysByBucket', () => {
  // The chart's per-week floor mirrors the trial coverage tile, which counts `foodType !== 'treat'`.
  // A permitted chew on an otherwise unlogged day must not count as a day the diet was watched.
  const snap = assembleReport(
    baseInput({
      requestedWindow: { startDate: '2026-06-01', endDate: '2026-06-14' },
      events: [
        proteinMeal({ occurredAt: at('2026-06-02'), foodType: 'treat', primaryProtein: 'chicken', proteins: ['chicken'] }),
        proteinMeal({ occurredAt: at('2026-06-09'), foodType: 'treat', primaryProtein: 'chicken', proteins: ['chicken'] }),
        proteinMeal({ occurredAt: at('2026-06-10'), foodType: 'meal', format: 'dry_kibble', primaryProtein: 'salmon', proteins: ['salmon'] }),
      ],
    }),
  )
  assert.deepEqual(snap.proteinTimeline.mealDaysByBucket, [0, 1], 'only the non-treat meal-day counts')
})

Deno.test('CUL-1779 — the counterexample, end to end: one logged day a week never prints a measured off-diet 0', () => {
  // The adversarial-reviewer's record: 56 days, a meal logged on ONE day each week, one treat in
  // week 3. Before the fix the chart printed `0` over the seven other weeks — six unlogged days a
  // week drawn as clean — while page one's coverage tile (8 of 56 days, under the 50% floor) said
  // "Not established". The chart must agree with the tile: no measured zero anywhere.
  const mealDays = ['2026-05-01', '2026-05-08', '2026-05-15', '2026-05-22', '2026-05-29', '2026-06-05', '2026-06-12', '2026-06-19']
  const events: ReportEventInput[] = mealDays.map((d) =>
    proteinMeal({ occurredAt: at(d), foodType: 'meal', format: 'dry_kibble', primaryProtein: 'salmon', proteins: ['salmon'] }),
  )
  events.push(proteinMeal({ occurredAt: at('2026-05-16'), foodType: 'treat', primaryProtein: 'chicken', proteins: ['chicken'] }))
  const snap = assembleReport(baseInput({ requestedWindow: { startDate: '2026-05-01', endDate: '2026-06-25' }, events }))
  const pt = snap.proteinTimeline
  assert.equal(pt.weekStartDates.length, 8, 'eight weekly buckets over 56 days')
  assert.deepEqual(pt.mealDaysByBucket, [1, 1, 1, 1, 1, 1, 1, 1], 'one meal-day a week (the treat day adds none)')
  const html = renderReport(snap)
  const svg = html.match(/<svg[^>]*aria-label="Off-diet protein exposure per week:[^"]*"[\s\S]*?<\/svg>/)
  assert.ok(svg, 'the off-diet chart rendered')
  assert.ok(!/class="nub"/.test(svg![0]), 'no week of this record draws the measured-zero nub')
  assert.equal((svg![0].match(/class="nolog"/g) ?? []).length, 7, 'the seven treat-free weeks draw the not-observed marker')
  assert.ok(
    svg![0].includes('per week: not read as clean (meals logged on 1 of 7 days), not read as clean (meals logged on 1 of 7 days), 1 (meals logged on 1 of 7 days),'),
    'the alt text never voices a thin week as 0',
  )
  assert.ok(/too few to read as a week without off-diet food/.test(html), 'the marker is named where it is drawn')
})

function cul1779Trial(over: Record<string, unknown> = {}): ReportInput['dietTrials'][number] {
  return {
    id: 'dt-1779', foodItemId: 'f-trial', startedAt: '2026-05-08', targetDurationDays: 56,
    status: 'active', completedAt: null, vetName: 'Dr. Chen', foodLabel: 'Novel Duck',
    primaryProtein: 'duck', proteins: ['duck'], ingredientsNotes: 'Duck, duck meal, brewers rice.',
    extractionConfidence: { proteins: 0.9 }, targetProtein: null, targetProteinSetAt: null,
    allowedFoods: [
      {
        foodItemId: 'f-trial', foodLabel: 'Novel Duck', role: 'primary_diet',
        allowedFrom: '2026-05-08', allowedUntil: null, primaryProtein: 'duck',
        brand: 'Brand', productName: 'Novel Duck', proteins: ['duck'],
        ingredientsNotes: 'Duck, duck meal, brewers rice.', extractionConfidence: { proteins: 0.9 },
      },
    ],
    ...over,
  } as unknown as ReportInput['dietTrials'][number]
}

function dailyMeals(from: string, to: string, intakeRating: 'all' | 'some' | null = 'all'): ReportEventInput[] {
  const out: ReportEventInput[] = []
  for (let ms = Date.parse(`${from}T00:00:00Z`); ms <= Date.parse(`${to}T00:00:00Z`); ms += 86_400_000) {
    out.push(proteinMeal({
      occurredAt: at(new Date(ms).toISOString().slice(0, 10)), foodItemId: 'f-trial', foodType: 'meal',
      format: 'dry_kibble', primaryProtein: 'duck', proteins: ['duck'], intakeRating,
      ingredientsNotes: 'Duck, duck meal, brewers rice.', extractionConfidence: { proteins: 0.9 },
    }))
  }
  return out
}

Deno.test('CUL-1779 — a window wider than the trial: pre-trial weeks of logged jerky are OUTSIDE the chart, never a measured 0', () => {
  // The adversarial-reviewer's since-visit counterexample. The window opens two weeks before the
  // trial; the owner logged a meal AND a chicken jerky every one of those days. The trial's off-diet
  // set only exists over its evidence range, so those weeks used to print "0 off-diet" nubs.
  const jerky: ReportEventInput[] = []
  for (let d = 24; d <= 37; d++) {
    const day = d <= 30 ? `2026-04-${d}` : `2026-05-0${d - 30}`
    jerky.push(proteinMeal({ occurredAt: at(day, '18:00:00'), foodItemId: 'jerky', foodType: 'treat', format: 'treat', primaryProtein: 'chicken', proteins: ['chicken'], ingredientsNotes: 'Chicken.', extractionConfidence: { proteins: 0.9 } }))
  }
  const trialTreat = proteinMeal({ occurredAt: at('2026-05-20', '18:00:00'), foodItemId: 'jerky', foodType: 'treat', format: 'treat', primaryProtein: 'chicken', proteins: ['chicken'], ingredientsNotes: 'Chicken.', extractionConfidence: { proteins: 0.9 } })
  const snap = assembleReport(baseInput({
    requestedWindow: { startDate: '2026-04-24', endDate: '2026-06-04' }, // six weeks; the trial starts week 3
    dietTrials: [cul1779Trial()],
    events: [...dailyMeals('2026-04-24', '2026-06-04'), ...jerky, trialTreat],
  }))
  const pt = snap.proteinTimeline
  assert.equal(pt.trialScoped, true, 'a trial-classified report scopes the chart to the trial')
  assert.deepEqual(pt.scopeDaysByBucket.slice(0, 3), [0, 0, 7], 'the two pre-trial weeks hold no in-scope day')
  assert.deepEqual(pt.mealDaysByBucket.slice(0, 2), [0, 0], 'their meals are not counted as observing the trial diet')
  const html = renderReport(snap)
  const svg = html.match(/aria-label="Off-diet protein exposure per week: ([^"]*)"/)
  assert.ok(svg, 'the off-diet chart rendered')
  assert.ok(svg![1].startsWith('outside the trial, outside the trial, '), `pre-trial weeks are outside, never 0: ${svg![1]}`)
  assert.ok(html.includes('fall outside the trial'), 'the scope is stated beside the chart')
})

Deno.test('CUL-1779 — a refusal-stopped trial withholds every measured off-diet 0', () => {
  // The cat would not eat the trial diet: every day is logged, nothing off-diet but one treat. Page 1
  // withholds the clean-record statement for a refused diet; the chart may not make it week by week.
  const snap = assembleReport(baseInput({
    requestedWindow: { startDate: '2026-05-08', endDate: '2026-05-28' },
    dietTrials: [cul1779Trial({ status: 'abandoned', stoppedReason: 'refused', endedAt: '2026-05-28' })],
    events: [
      ...dailyMeals('2026-05-08', '2026-05-28', 'some'),
      proteinMeal({ occurredAt: at('2026-05-10', '18:00:00'), foodItemId: 'jerky', foodType: 'treat', format: 'treat', primaryProtein: 'chicken', proteins: ['chicken'], ingredientsNotes: 'Chicken.', extractionConfidence: { proteins: 0.9 } }),
    ],
  }))
  assert.equal(snap.trial?.mayStateRecordClean, false, 'non-vacuity: the trial module withholds the clean read')
  assert.equal(snap.proteinTimeline.zeroWithheld, true)
  const html = renderReport(snap)
  const svg = html.match(/<svg[^>]*aria-label="Off-diet protein exposure per week:[^"]*"[\s\S]*?<\/svg>/)
  assert.ok(svg, 'the off-diet chart rendered')
  assert.ok(!/class="nub"/.test(svg![0]), 'no week prints a measured zero')
  assert.ok(html.includes('withholds this trial&rsquo;s clean-record statement'))
})

// ── CUL-1823 — the trial's three numbers on the vet report, as a vet reads them cold ──────────
// The vet-report cold read on CUL-1779's fixtures found three sentences whose numbers misread: a
// refusal bracket that read as delivery, a coverage denominator named as the window when it counted
// trial days, and Symptoms vs logging halves that did not visibly add up to the coverage line.

function cul1823RefusalSnap() {
  return assembleReport(baseInput({
    requestedWindow: { startDate: '2026-05-08', endDate: '2026-05-28' },
    dietTrials: [cul1779Trial({ status: 'abandoned', stoppedReason: 'refused', endedAt: '2026-05-28' })],
    events: [
      ...dailyMeals('2026-05-08', '2026-05-28', 'some'),
      proteinMeal({ occurredAt: at('2026-05-10', '18:00:00'), foodItemId: 'jerky', foodType: 'treat', format: 'treat', primaryProtein: 'chicken', proteins: ['chicken'], ingredientsNotes: 'Chicken.', extractionConfidence: { proteins: 0.9 }, brand: 'Hearth', productName: 'Chicken Jerky' }),
    ],
  }))
}

function cul1823PreTrialWindowSnap() {
  // A 52-day window opening two weeks before the trial: 38 trial days inside it, 27 of them
  // logged, and the trial still running past the window's end.
  return assembleReport(baseInput({
    requestedWindow: { startDate: '2026-04-24', endDate: '2026-06-14' },
    dietTrials: [cul1779Trial()],
    events: [...dailyMeals('2026-04-24', '2026-05-07'), ...dailyMeals('2026-05-08', '2026-06-03')],
  }))
}

/** The "Symptoms vs logging" row's halves and its stated total, from the rendered text. */
function logHalves(text: string): { first: number; second: number; middle: boolean; total: number | null } {
  const m = text.match(/Days a meal was logged: (\d+) of \d+ in the first half of [^,]+, \d{4}, (\d+) of \d+ in the second(; the middle day, [A-Z][a-z]{2} \d+, is in neither half and had a meal logged \( (\d+) of \d+ in all\))?/)
  assert.ok(m, 'the Symptoms vs logging row rendered its halves')
  return { first: Number(m![1]), second: Number(m![2]), middle: !!m![3], total: m![4] ? Number(m![4]) : null }
}

Deno.test('CUL-1823 — a refused trial\'s bracket counts what was finished, never reads as delivery', () => {
  const snap = cul1823RefusalSnap()
  const text = plainText(renderReport(snap))
  const callout = text.match(/Interpreting this record ([^.]*)\./)
  assert.ok(callout, 'the callout rendered')
  assert.ok(
    callout![1].startsWith('Not one rated feeding of the trial diet was finished (0 of 21 finished)'),
    `the bracket names its noun and counts the finished: ${callout![1]}`,
  )
  assert.ok(!/was finished \(\s*21 of 21\s*\)/.test(text), 'the bare "(21 of 21)" bracket is gone')
  // The register stays: the refusal still leads and still documents a refusal.
  assert.ok(/so this record documents a refusal rather than an elimination/.test(callout![1]))
})

Deno.test('CUL-1823 — a window wider than the trial names its coverage denominator as trial days', () => {
  const snap = cul1823PreTrialWindowSnap()
  assert.equal(snap.scope.windowDays, 52, 'non-vacuity: the window is longer than the trial span inside it')
  assert.deepEqual(snap.trial?.coverage, { daysLogged: 27, daysElapsed: 38 })
  assert.ok((snap.trial?.trialDaysOutsideRange.after ?? 0) > 0, 'the trial runs past the window')
  const text = plainText(renderReport(snap))
  assert.ok(/This record covers 27 of the 38 trial days in this window/.test(text), 'the 38 are named as trial days')
  assert.ok(!/days of this report's window/.test(text), 'never "of this report\'s window" over a trial-day count')
})

Deno.test('CUL-1823 — the Symptoms vs logging halves sum to the coverage line, or say why not', () => {
  // Even span: the halves cover every trial day in the window, so they sum to the coverage line.
  const wide = cul1823PreTrialWindowSnap()
  const w = logHalves(plainText(renderReport(wide)))
  assert.equal(w.middle, false, 'an even span has no middle day')
  assert.equal(w.first + w.second, wide.trial!.coverage!.daysLogged, 'the halves sum to the coverage line\'s 27')

  // Odd span: 10 + 10 is 20 against 21; the middle day is the stated difference and the row prints the total.
  const refused = cul1823RefusalSnap()
  const r = logHalves(plainText(renderReport(refused)))
  assert.equal(r.first + r.second, 20)
  assert.equal(r.middle, true, 'the odd middle day is named, not silently dropped')
  assert.equal(r.total, refused.trial!.coverage!.daysLogged, 'the stated total matches the coverage line\'s 21')
})

// ── B-351 slice 5 — END-TO-END, from STORED COLUMN SHAPES to rendered HTML ─────
//
// The adversarial pass named a structural blind spot in the tests above: report.test
// exercises derivation with no HTML, and render.test hand-builds `ProteinSetView`s and
// never runs `proteinView`. So the seam BETWEEN them — how a stored row becomes a set,
// and whether that set is keyed the same way as the trial target — was covered by
// nothing, which is exactly where the worst bug lived. These run the whole pipe.

Deno.test('B-351 — a Class-B-mappable protein does NOT report itself as its own contaminant', () => {
  // THE REGRESSION. `deriveProteinSet` (write path) applies D3a's Class-B rules —
  // aliases, tissue and descriptor strips — while the trial target resolves through
  // `canonicalizeProtein` (Class A). Keying the two sides differently made an
  // `ocean whitefish` trial food announce, in bold on page 1, that its own label also
  // listed whitefish. Spec §11 records three such rows live; `Buffalo`, `Deer`,
  // `Deboned Chicken` and `Chicken Liver` all reproduce it.
  for (const stored of ['ocean whitefish', 'Buffalo', 'Deer', 'Deboned Chicken', 'Chicken Liver', 'Egg Whites']) {
    const snap = assembleReport(
      baseInput({
        dietTrials: [
          {
            id: 'dt1',
            foodItemId: 'f-trial',
            startedAt: '2026-05-08',
            targetDurationDays: 56,
            status: 'active',
            completedAt: null,
            vetName: null,
            foodLabel: 'Novel Diet',
            primaryProtein: stored,
            proteins: [stored],
            ingredientsNotes: `${stored}, brewers rice, sunflower oil, dried beet pulp.`,
            extractionConfidence: { proteins: 0.93 },
          },
        ],
      }),
    )
    assert.deepEqual(
      snap.diet.trial!.proteinSet.offTrial,
      [],
      `"${stored}" must not be off-trial against itself`,
    )
    // And the set must key IDENTICALLY to the target, so the two can be compared at all.
    assert.deepEqual(
      snap.diet.trial!.proteinSet.proteins,
      [snap.diet.trialTargetProtein],
      `"${stored}" keys the same on both sides of the off-trial comparison`,
    )
  }
})

Deno.test('B-351 — a stored row keys the same on the read path as the client does', () => {
  // The client (lib/trialContaminant + ProteinDisclosure) reads stored values through
  // canonicalizeProtein. If the report normalized further, the app would tell the owner
  // a trial is clean while the report told the vet it was contaminated — the split
  // lib/trialProtein.ts exists to prevent, one layer down.
  const snap = assembleReport(
    baseInput({
      events: [proteinMeal({ occurredAt: at('2026-06-10'), primaryProtein: 'Ocean Whitefish', proteins: ['Ocean Whitefish', 'Chicken Meal'] })],
    }),
  )
  assert.deepEqual(
    snap.provenance.confounders[0].proteinSet.proteins,
    [canonicalizeProteinForTest('Ocean Whitefish'), canonicalizeProteinForTest('Chicken Meal')],
  )
})

Deno.test('B-351 — a feeding with no food at all is "no protein recorded", not "panel not captured"', () => {
  // The floor line counts foods whose ingredient panel was never READ. A bare
  // human-food log has no food row to have a panel, and is already disclosed as
  // unknown — counting it twice made the sentence say something untrue.
  const snap = assembleReport(
    baseInput({
      events: [
        proteinMeal({ occurredAt: at('2026-06-10'), primaryProtein: null, proteins: [] }),
        proteinMeal({ occurredAt: at('2026-06-11'), primaryProtein: null, proteins: [] }),
        proteinMeal({ occurredAt: at('2026-06-12'), primaryProtein: 'beef', proteins: ['beef'] }),
      ],
    }),
  )
  assert.equal(snap.proteinTimeline.totalFeedings, 3)
  assert.equal(snap.provenance.proteinUnknownCount, 2)
  assert.equal(snap.proteinTimeline.incompleteFeedings, 1, 'only the food that HAS a protein but no read panel')
})

Deno.test('B-351 — PROPERTY: a trial food is never off-trial against itself, over a dirty cross-product', () => {
  // The example-list version of this test above pins six known-bad values. The adversarial
  // re-check pointed out that this is the exact coverage shape `lib/protein.ts`'s own header
  // says is NOT sufficient — an example list is what let B-414 ship a `chicken -` key under a
  // docstring claiming idempotence. So the durable form is the PROPERTY: for any stored
  // primary P, `canonicalizeProtein(P)` is in the derived set and is never reported as
  // off-trial against a target resolved from the same P. That is the invariant whose failure
  // put "The trial food's own label also lists Whitefish" on page 1 of a whitefish trial.
  const PRIMARIES = [
    'Ocean Whitefish', 'ocean whitefish', 'Buffalo', 'Deer', 'Chicken Liver', 'Deboned Chicken',
    'Egg Whites', 'chicken - meal', 'Chicken By-Product Meal', 'CHICKEN', '  salmon  ', 'green tripe',
    'hydrolyzed soy protein', 'lamb meal', 'Turkey Giblets', 'whitefish', 'bison', 'venison',
  ]
  const WRAPPERS = [(x: string) => x, (x: string) => x.toUpperCase(), (x: string) => `  ${x}  `, (x: string) => `${x} meal`]
  const ARRAY_SHAPES: unknown[] = [null, [], ['chicken'], ['duck', 'salmon'], 'not-an-array', [null, 5, {}], undefined]

  let checked = 0
  for (const base of PRIMARIES) {
    for (const wrap of WRAPPERS) {
      const primary = wrap(base)
      const target = canonicalizeProteinForTest(primary)
      if (target == null) continue // protein-unknown disables the check entirely — nothing to assert
      for (const arr of ARRAY_SHAPES) {
        const snap = assembleReport(
          baseInput({
            dietTrials: [
              {
                id: 'dt1', foodItemId: 'f-trial', startedAt: '2026-05-08', targetDurationDays: 56,
                status: 'active', completedAt: null, vetName: null, foodLabel: 'Trial',
                primaryProtein: primary,
                proteins: arr as string[] | null,
                ingredientsNotes: 'A captured panel, long enough to clear the floor.',
                extractionConfidence: { proteins: 0.9 },
              },
            ],
          }),
        )
        const view = snap.diet.trial!.proteinSet
        assert.equal(snap.diet.trialTargetProtein, target, `target keys from the stored primary (${primary})`)
        assert.ok(view.proteins.includes(target), `the target is IN its own set (${primary} / ${JSON.stringify(arr)})`)
        assert.ok(
          !view.offTrial.includes(target),
          `the trial protein is never its own contaminant (${primary} / ${JSON.stringify(arr)})`,
        )
        checked++
      }
    }
  }
  assert.ok(checked > 300, `the cross-product actually ran (${checked} cases)`)
})

// ── B-704 — the owner's stored trial protein: naming + provenance + mismatch ──────
//
// PR 5 threads `diet_trials.target_protein` into the report's stored-first naming.
// These tests pin the DATA the render reads (identity provenance, the mismatch fact,
// attribution surviving thin food data) and re-assert TG-5 against the report builder:
// a protein edit moves the NAMING and never a number.

/** A duck elimination trial, with the owner's stored protein a free parameter. One
 *  primary-diet allowed food so coverage/exposure numbers are non-trivial. */
function proteinTrialInput(over: { targetProtein?: string | null; targetProteinSetAt?: string | null; primaryProtein?: string | null } = {}): Partial<ReportInput> {
  return {
    dietTrials: [
      {
        id: 'dt-p', foodItemId: 'f-trial', startedAt: '2026-05-08', targetDurationDays: 56,
        status: 'active', completedAt: null, vetName: 'Dr. Chen', foodLabel: 'Novel Duck',
        primaryProtein: over.primaryProtein === undefined ? 'duck' : over.primaryProtein,
        proteins: over.primaryProtein === undefined ? ['duck', 'chicken'] : (over.primaryProtein ? [over.primaryProtein] : ['duck', 'chicken']),
        ingredientsNotes: PANEL_DUCK_CHICKEN,
        extractionConfidence: { proteins: 0.9 },
        targetProtein: over.targetProtein ?? null,
        targetProteinSetAt: over.targetProteinSetAt ?? null,
        allowedFoods: [
          {
            foodItemId: 'f-trial', foodLabel: 'Novel Duck', role: 'primary_diet',
            allowedFrom: '2026-05-08', allowedUntil: null, primaryProtein: 'duck',
            brand: 'Brand', productName: 'Novel Duck', proteins: ['duck'],
            ingredientsNotes: 'Duck, duck meal, brewers rice.', extractionConfidence: { proteins: 0.9 },
          },
        ],
      },
    ],
    events: [
      // The prescribed diet, fed and finished (on-diet).
      proteinMeal({ occurredAt: at('2026-06-01'), foodItemId: 'f-trial', foodType: 'meal', format: 'dry_kibble', primaryProtein: 'duck', proteins: ['duck'], intakeRating: 'all', ingredientsNotes: 'Duck, duck meal, brewers rice.', extractionConfidence: { proteins: 0.9 } }),
      // Off-diet chicken treat — a poultry exposure regardless of the target.
      proteinMeal({ occurredAt: at('2026-06-05'), foodItemId: 'chick-treat', foodType: 'treat', format: 'treat', primaryProtein: 'chicken', proteins: ['chicken'], ingredientsNotes: 'Chicken, chicken meal.', extractionConfidence: { proteins: 0.9 } }),
      // Off-diet DUCK treat — its off-target naming is EXACTLY what a target edit moves
      // (duck is on-target for a duck trial, off-target for a rabbit one).
      proteinMeal({ occurredAt: at('2026-06-07'), foodItemId: 'duck-treat', foodType: 'treat', format: 'treat', primaryProtein: 'duck', proteins: ['duck'], ingredientsNotes: 'Duck, duck meal.', extractionConfidence: { proteins: 0.9 } }),
      // A human-food scrap — the #1 confounder line.
      proteinMeal({ occurredAt: at('2026-06-09'), foodItemId: 'scrap', foodType: 'treat', format: 'human_food', primaryProtein: 'beef', proteins: ['beef'] }),
    ],
  }
}

Deno.test('B-704 — a DERIVED target carries source "derived", no confirmed-day', () => {
  const snap = assembleReport(baseInput(proteinTrialInput({ targetProtein: null })))
  assert.equal(snap.diet.trialTargetProtein, 'duck', 'derives the trial food primary, exactly as before PR 5')
  assert.deepEqual(snap.diet.trialProteinProvenance, { source: 'derived', confirmedDay: null })
  assert.equal(snap.diet.trialProteinMismatch, null, 'a derived target came FROM the label — it cannot disagree with it')
})

Deno.test('B-704 — an OWNER target that AGREES with the label carries source "owner", no mismatch', () => {
  const snap = assembleReport(baseInput(proteinTrialInput({ targetProtein: 'duck' })))
  assert.equal(snap.diet.trialTargetProtein, 'duck')
  assert.deepEqual(snap.diet.trialProteinProvenance, { source: 'owner', confirmedDay: null })
  assert.equal(snap.diet.trialProteinMismatch, null, 'owner and label agree — no tension')
})

Deno.test('B-704 — an OWNER target set AFTER day 1 discloses the confirmed day', () => {
  // Trial started 2026-05-08; the owner named the protein on 2026-05-15 → day 8.
  const snap = assembleReport(baseInput(proteinTrialInput({ targetProtein: 'duck', targetProteinSetAt: '2026-05-15T14:00:00Z' })))
  assert.deepEqual(snap.diet.trialProteinProvenance, { source: 'owner', confirmedDay: 8 })
})

Deno.test('B-704 — an OWNER target set on day 1 discloses NO day (setup, not a mid-trial change)', () => {
  const snap = assembleReport(baseInput(proteinTrialInput({ targetProtein: 'duck', targetProteinSetAt: '2026-05-08T09:00:00Z' })))
  assert.deepEqual(snap.diet.trialProteinProvenance, { source: 'owner', confirmedDay: null }, 'day 1 is setup — no "confirmed day" disclosure')
})

Deno.test('B-704 §6/TG-3 — an owner target that DISAGREES with the label: baseline stays the food, the owner word is a safety flag', () => {
  // The wrong-primary trial food, structurally undetectable before this: the owner
  // recorded RABBIT, the trial diet's label says DUCK.
  const snap = assembleReport(baseInput(proteinTrialInput({ targetProtein: 'rabbit' })))
  // The EXPOSURE BASELINE stays the food's own primary (duck) — coherent with the
  // TG-1-locked counts. Marking against the owner's rabbit here is what made the report
  // self-contradict (antigen tally against duck, `*` markings against rabbit). The owner's
  // word does not re-base the exposure section; it becomes a safety flag instead.
  assert.equal(snap.diet.trialTargetProtein, 'duck', 'the baseline is the food, not the owner word')
  assert.deepEqual(snap.diet.trialProteinProvenance, { source: 'derived', confirmedDay: null }, 'baseline is label-read, never a false owner-confirmed over the food protein')
  assert.deepEqual(snap.diet.trialProteinMismatch, { target: 'rabbit', foodProtein: 'duck', foodLabel: 'Novel Duck' })
  // The mismatch leads the SAFETY BAND (B-494 rule; the cold-read gate).
  const flag = snap.safetyFlags.find((f) => f.kind === 'protein_mismatch')
  assert.ok(flag, 'a protein_mismatch safety flag fires')
  assert.equal(flag!.kind === 'protein_mismatch' && flag.recordedProtein, 'rabbit')
  assert.equal(flag!.kind === 'protein_mismatch' && flag.foodProtein, 'duck')
  // The trial food's OWN duck primary is NOT a contaminant against the duck baseline; its
  // genuine self-listing (chicken) still surfaces.
  assert.deepEqual(snap.diet.trial!.proteinSet.offTrial, ['chicken'], 'chicken is a real self-contaminant; the duck primary is the diet')
})

Deno.test('B-704 — a stored target keeps attribution alive when the trial food primary is THIN (derivation goes dark)', () => {
  // The trial food carries no designated primary (thin data), so derivation returns
  // null and every off-target naming would go dark. The owner's stored "rabbit" keeps
  // it alive: a chicken confounder is still named as an off-target exposure.
  const snap = assembleReport(baseInput(proteinTrialInput({ targetProtein: 'rabbit', primaryProtein: null })))
  assert.equal(snap.diet.trialTargetProtein, 'rabbit', 'the stored target survives the thin food record')
  assert.deepEqual(snap.diet.trialProteinProvenance, { source: 'owner', confirmedDay: null })
  // The chicken treat is named as off-target — "poultry exposure", not a bare "off-diet feeding".
  const chick = snap.provenance.confounders.find((c) => c.proteinSet.proteins.includes('chicken'))
  assert.ok(chick, 'the chicken confounder is present')
  assert.deepEqual(chick!.proteinSet.offTrial, ['chicken'], 'named off-target against the stored rabbit, not dark')
  // No mismatch — the thin food has no designated primary to disagree with (silence, not a manufactured tension).
  assert.equal(snap.diet.trialProteinMismatch, null)
})

Deno.test('B-704 — with NO stored target and a thin food, attribution IS dark — silence, never an all-clear (TG-2)', () => {
  const snap = assembleReport(baseInput(proteinTrialInput({ targetProtein: null, primaryProtein: null })))
  assert.equal(snap.diet.trialTargetProtein, null, 'nothing stored, nothing derivable — no target')
  assert.equal(snap.diet.trialProteinProvenance, null, 'provenance travels with the protein — both null')
  const chick = snap.provenance.confounders.find((c) => c.proteinSet.proteins.includes('chicken'))
  assert.deepEqual(chick!.proteinSet.offTrial, [], 'nothing compared — [] is silence, not "clean"')
})

Deno.test('B-704 TG-5 — editing the stored target never moves a report NUMBER (naming only)', () => {
  // The tally every trial surface is built on. Snapshot it, edit the target from derived
  // 'duck' to owner 'rabbit' (the largest possible naming change — a full mismatch), and
  // re-snapshot: byte-identical. The antigen tally / coverage / exposures come from
  // computeTrialFacts, which never sees the target; the confounder counts and protein
  // tallies are target-independent by construction. This re-asserts PR 2's TG-5 one layer
  // out, against the whole report builder.
  const numbers = (targetProtein: string | null) => {
    idSeq = 0 // deterministic event ids, so the two builds' exposure items compare cleanly
    const s = assembleReport(baseInput(proteinTrialInput({ targetProtein })))
    return {
      coverage: s.trial!.coverage,
      exposures: s.trial!.exposures,
      antigenTally: s.trial!.antigenTally,
      mealCompletion: s.diet.mealCompletion,
      treats: s.diet.treats,
      humanFood: { count: s.diet.humanFood.count, days: s.diet.humanFood.days },
      previousDiet: null,
      medicationVehicles: null,
      proteinExposureTally: s.provenance.proteinExposureTally,
      proteinTimelineTotal: s.proteinTimeline.totalFeedings,
      totalByProtein: s.proteinTimeline.totalByProtein,
    }
  }
  const before = numbers(null) // derived 'duck'
  const after = numbers('rabbit') // owner overrides to a DIFFERENT protein
  assert.deepEqual(after, before, 'every count / denominator / coverage figure is byte-identical across the edit')

  // NOT a vacuous test: the same edit genuinely MOVES a rendered fact — but it is the
  // MISMATCH FLAG, not the exposure markings. The markings stay on the derived baseline
  // (duck) in BOTH snapshots — that stability IS the coherence fix (the stored value never
  // re-bases the exposure section on a non-thin food; it only names a discrepancy).
  idSeq = 0
  const dSnap = assembleReport(baseInput(proteinTrialInput({ targetProtein: null })))
  idSeq = 0
  const rSnap = assembleReport(baseInput(proteinTrialInput({ targetProtein: 'rabbit' })))
  assert.equal(dSnap.diet.trialTargetProtein, 'duck', 'baseline is the food primary')
  assert.equal(rSnap.diet.trialTargetProtein, 'duck', 'and the stored rabbit does NOT re-base it (coherence with the counts)')
  const duckConfd = (s: typeof dSnap) => s.provenance.confounders.find((c) => c.proteinSet.proteins.length === 1 && c.proteinSet.proteins[0] === 'duck')!.proteinSet.offTrial
  assert.deepEqual(duckConfd(dSnap), [], 'duck is on-target (the diet) in both')
  assert.deepEqual(duckConfd(rSnap), [], 'still on-target under the stored rabbit — the markings did not move')
  // What DID move: the mismatch surfaced (null → the discrepancy), as a safety flag.
  assert.equal(dSnap.diet.trialProteinMismatch, null)
  assert.deepEqual(rSnap.diet.trialProteinMismatch, { target: 'rabbit', foodProtein: 'duck', foodLabel: 'Novel Duck' })
  assert.ok(!dSnap.safetyFlags.some((f) => f.kind === 'protein_mismatch'), 'no flag without a mismatch')
  assert.ok(rSnap.safetyFlags.some((f) => f.kind === 'protein_mismatch'), 'the mismatch flag is the visible effect of the edit')
})

// ── B-532 — the data layer behind the render-honesty pass ────────────────────────

Deno.test('B-532 — trendHalves are EQUAL over an even window', () => {
  idSeq = 0
  const events = [
    makeEvent({ type: 'vomit', occurredAt: at('2026-04-10') }), // first half
    makeEvent({ type: 'vomit', occurredAt: at('2026-05-18') }), // first half (its last day)
    makeEvent({ type: 'vomit', occurredAt: at('2026-05-19') }), // last half (its first day)
    makeEvent({ type: 'vomit', occurredAt: at('2026-06-30') }), // last half
  ]
  const snap = assembleReport(baseInput({ events }))
  const v = snap.symptoms.find((s) => s.type === 'vomit')!
  assert.equal(v.windowDays, 90)
  // The thin weeks have their own CUL-1995 tests; this one pins the partition.
  const { thinWeeks: _thin, ...partition } = v.trendHalves!
  assert.deepEqual(partition, {
    days: 45,
    firstCount: 2,
    lastCount: 2,
    firstStartDate: '2026-04-04',
    firstEndDate: '2026-05-18',
    lastStartDate: '2026-05-19',
    lastEndDate: '2026-07-02',
    // An even window has no middle day to exclude, so nothing to disclose (B-600).
    middleCount: 0,
    middleDate: null,
  })
})

Deno.test('B-532 — an ODD window puts the middle day in neither half, and loses it from nothing else', () => {
  idSeq = 0
  // 13 days (Jun 20 – Jul 2): six each side, with Jun 26 — the exact middle — in neither.
  // Handing the spare day to one side is how the unequal-window bias got in, in miniature.
  const events = [
    makeEvent({ type: 'vomit', occurredAt: at('2026-06-21') }),
    makeEvent({ type: 'vomit', occurredAt: at('2026-06-26') }), // THE MIDDLE DAY
    makeEvent({ type: 'vomit', occurredAt: at('2026-07-01') }),
  ]
  const snap = assembleReport(
    baseInput({ events, vetVisits: [{ visitedAt: '2026-06-20', clinicName: null, vetName: null, reason: null }] }),
  )
  const v = snap.symptoms.find((s) => s.type === 'vomit')!
  assert.equal(v.windowDays, 13)
  assert.equal(v.trendHalves!.days, 6)
  assert.equal(v.trendHalves!.firstEndDate, '2026-06-25')
  assert.equal(v.trendHalves!.lastStartDate, '2026-06-27')
  assert.equal(v.trendHalves!.firstCount, 1)
  assert.equal(v.trendHalves!.lastCount, 1)
  assert.equal(v.count, 3, 'the middle day is not deleted from the record — only from the comparison')
  assert.equal(v.weeklyBuckets.reduce((a, b) => a + b, 0), 3, 'and it is still on the chart')
  // …AND IT IS DISCLOSED BESIDE THE COMPARISON (B-600, cold read round 13). "Not
  // deleted from the record" was true and not sufficient: the render printed only the
  // two halves, so on a 31-day window whose ONE event fell on the median day the page
  // read "first 15 d 0 → last 15 d 0" three centimetres under "1 / 31 d". Two zeroes
  // scan as no episodes, and that one day was 100% of the evidence.
  assert.equal(v.trendHalves!.middleCount, 1)
  assert.equal(v.trendHalves!.middleDate, '2026-06-26')
})

Deno.test('B-532 — the 9-day window no longer compares 7 days against 2', () => {
  idSeq = 0
  // The worst case of the old bucket split, and it rendered: `mid = floor(2/2) = 1`, so the
  // first half was a full week and the last half was whatever remained.
  const snap = assembleReport(
    baseInput({
      events: [makeEvent({ type: 'vomit', occurredAt: at('2026-06-25') })],
      vetVisits: [{ visitedAt: '2026-06-24', clinicName: null, vetName: null, reason: null }],
    }),
  )
  const v = snap.symptoms.find((s) => s.type === 'vomit')!
  assert.equal(v.windowDays, 9)
  assert.equal(v.trendHalves!.days, 4, 'four against four, not seven against two')
})

Deno.test('B-532 — a window too short to halve gets NO delta rather than a lopsided one', () => {
  idSeq = 0
  const snap = assembleReport(
    baseInput({
      events: [makeEvent({ type: 'vomit', occurredAt: at('2026-06-30') })],
      vetVisits: [{ visitedAt: '2026-06-28', clinicName: null, vetName: null, reason: null }],
    }),
  )
  assert.equal(snap.atAGlance.windowDays, 5)
  assert.equal(snap.symptoms.find((s) => s.type === 'vomit')!.trendHalves, null)
})

Deno.test('B-532 — the half logged-day counts use the SAME partition as the delta', () => {
  idSeq = 0
  const events = [
    makeEvent({ type: 'vomit', occurredAt: at('2026-06-21') }),
    makeEvent({ type: 'vomit', occurredAt: at('2026-06-26') }), // middle day of a 13-day window
    makeEvent({ type: 'vomit', occurredAt: at('2026-07-01') }),
  ]
  const snap = assembleReport(
    baseInput({ events, vetVisits: [{ visitedAt: '2026-06-20', clinicName: null, vetName: null, reason: null }] }),
  )
  assert.equal(snap.atAGlance.firstHalfLoggedDays, 1)
  assert.equal(snap.atAGlance.secondHalfLoggedDays, 1)
  assert.equal(snap.atAGlance.loggedDays, 3, 'the middle logged day still counts in the window total')
})

Deno.test('B-532 — the intake log itemises unfinished meals with no intake flag at all', () => {
  idSeq = 0
  // The canonical B-494 shape reduced to its essentials: a diet unfinished from day one,
  // so `detectIntakeDecline` (a RELATIVE detector) never fires and the old gate left the
  // appendix empty while page 1 pointed at it.
  const events = [
    ratedMealEvent('2026-06-10', '08:00:00', 'refused'),
    ratedMealEvent('2026-06-11', '08:00:00', 'some'),
    ratedMealEvent('2026-06-12', '08:00:00', 'refused'),
    ratedMealEvent('2026-06-13', '08:00:00', 'all'),
  ]
  const snap = assembleReport(baseInput({ events }))
  assert.ok(!snap.safetyFlags.some((f) => f.kind === 'intake_decline'), 'no relative decline fires')
  assert.equal(snap.provenance.intakeLogScope, 'unfinished')
  assert.equal(snap.provenance.intakeLog.length, 3, 'the three unfinished meals, and only those')
  assert.ok(
    snap.provenance.intakeLog.every((e) => e.intakeRating !== 'all'),
    'a fully-eaten meal never enters a list captioned as the meals that were not finished',
  )
  assert.ok(!snap.provenance.intakeLog.some((e) => e.isLastFullMeal), 'and no anchor is tagged in this population')
})

Deno.test('B-500 — an "ate most" meal is NOT fully eaten, so it is itemised with its date (never only grouped)', () => {
  idSeq = 0
  // Page 1 counts "fully eaten" as `=== 'all'`, so an "ate most" meal is the "1" in "N of M
  // fully eaten", and this list's own copy says "meals … the owner did not record as fully
  // eaten". B-532 filtered the list on `feedingWasFinished` (`most`/`all`) instead, so that one
  // meal had no dated row anywhere while page 1 singled it out and the caption promised it
  // (`vet-report-cold-read`, B-500). It is now itemised with its date — plain, not bolded, since
  // `most` is a possible signal but not an alarm — AND still counted in the grouped breakdown.
  const snap = assembleReport(
    baseInput({
      events: [ratedMealEvent('2026-06-10', '08:00:00', 'all'), ratedMealEvent('2026-06-11', '08:00:00', 'most')],
    }),
  )
  assert.ok(!snap.safetyFlags.some((f) => f.kind === 'intake_decline'), 'no relative decline fires on a calm record')
  assert.equal(snap.provenance.intakeLogScope, 'unfinished')
  assert.equal(snap.provenance.intakeLog.length, 1, 'the one not-fully-eaten meal is itemised, and only it')
  assert.equal(snap.provenance.intakeLog[0].intakeRating, 'most')
  assert.ok(snap.provenance.intakeLog[0].occurredAt.includes('2026-06-11'), 'and carries its own date, not a food-wide span')
  assert.ok(!snap.provenance.intakeLog.some((e) => e.isLastFullMeal), 'no anchor is tagged in this population')
  // …and it is NOT moved out of the grouped breakdown: it appears in both places.
  const item = snap.diet.mealItems.find((i) => i.count === 2)!
  assert.deepEqual(item.intakeBreakdown, [
    { rating: 'all', count: 1 },
    { rating: 'most', count: 1 },
  ])
})

Deno.test('B-532 — the intake breakdown counts every rating, along the intake scale', () => {
  idSeq = 0
  const events = [
    ratedMealEvent('2026-06-10', '08:00:00', 'refused'),
    ratedMealEvent('2026-06-10', '18:00:00', 'refused'),
    ratedMealEvent('2026-06-11', '08:00:00', 'some'),
    ratedMealEvent('2026-06-12', '08:00:00', 'all'),
  ]
  const snap = assembleReport(baseInput({ events }))
  const item = snap.diet.mealItems[0]
  assert.deepEqual(
    item.intakeBreakdown,
    [
      { rating: 'all', count: 1 },
      { rating: 'some', count: 1 },
      { rating: 'refused', count: 2 },
    ],
    'scale order (most eaten first), never count order — a count sort re-creates the mode impression',
  )
  assert.equal(item.count, 4, 'and the counts still sum to the group')
})

Deno.test('B-532 — Appendix D carries the days an administered dose was logged', () => {
  idSeq = 0
  const snap = assembleReport(
    baseInput({
      medications: [
        {
          id: 'reg-apo',
          medicationItemId: 'mi-apo',
          drugName: 'Apoquel',
          doseAmount: '16 mg',
          route: 'oral',
          dosesPerDay: 1,
          scheduleNotes: null,
          indication: 'pruritus',
          prescribedBy: null,
          startedAt: '2026-06-01',
          targetDurationDays: null,
          status: 'active',
          endedAt: null,
          isPrescription: true,
          strength: '16 mg',
        },
      ],
      medicationItems: [
        { id: 'mi-apo', genericName: 'oclacitinib', brandName: 'Apoquel', strength: '16 mg', route: 'oral', isPrescription: true, form: 'tablet' },
      ],
      doses: [
        { eventId: 'd1', occurredAt: at('2026-06-05', '09:00:00'), medicationId: 'reg-apo', medicationItemId: 'mi-apo', adherence: 'given', doseAmount: '16 mg', pairedEventId: null },
        { eventId: 'd2', occurredAt: at('2026-06-05', '21:00:00'), medicationId: 'reg-apo', medicationItemId: 'mi-apo', adherence: 'given', doseAmount: '16 mg', pairedEventId: null },
        { eventId: 'd3', occurredAt: at('2026-06-20', '09:00:00'), medicationId: 'reg-apo', medicationItemId: 'mi-apo', adherence: 'partial', doseAmount: '8 mg', pairedEventId: null },
        // Unconfirmed is not administered — it must not put a date on the page (adversarial finding 4).
        { eventId: 'd4', occurredAt: at('2026-06-25', '09:00:00'), medicationId: 'reg-apo', medicationItemId: 'mi-apo', adherence: null, doseAmount: null, pairedEventId: null },
      ],
    }),
  )
  const m = snap.medications.find((x) => x.drugName === 'Apoquel')!
  assert.deepEqual(m.doseDays, ['2026-06-05', '2026-06-20'], 'distinct days, ascending, administered only')
  assert.equal(m.daysWithDose, m.doseDays.length, 'the date list and the day count are the same population')
})

Deno.test('B-532 — two library rows under one label with DIFFERENT sets do not fold', () => {
  idSeq = 0
  // B-009/B-018 duplicates, or a re-photographed bag: a label-only group key made the FIRST
  // member's set stand for both, so an implied-complete set could be printed over feedings
  // that came from a row nobody read. Appendix B's `pushFood` already keyed on the set.
  const mk = (date: string, proteins: string[], notes: string | null): ReportEventInput =>
    makeEvent({
      type: 'meal',
      occurredAt: at(date, '08:00:00'),
      meal: {
        foodItemId: null,
        intakeRating: 'all',
        quantity: null,
        foodType: 'meal',
        format: null,
        primaryProtein: proteins[0] ?? null,
        proteins,
        ingredientsNotes: notes,
        brand: 'Acme',
        productName: 'Duck Formula',
      },
    })
  const snap = assembleReport(
    baseInput({
      events: [mk('2026-06-10', ['duck', 'chicken'], 'Duck, rice, chicken fat'), mk('2026-06-11', ['duck'], null)],
    }),
  )
  const rows = snap.diet.mealItems.filter((i) => i.foodLabel === 'Acme Duck Formula')
  assert.equal(rows.length, 2, 'one row per captured set — never the first member speaking for both')
  assert.ok(rows.some((r) => r.proteinSet.proteins.includes('chicken')))
  assert.ok(rows.some((r) => !r.proteinSet.proteins.includes('chicken')))
})

// ── CUL-564: Signals v2 timing types reach the report ──────────────────────────
// The report path runs the full v2 composition now (detectSignals' composeV2 arg was removed).
// runDetection must EXTRACT the v2 timing types it renders — empty_stomach_timing (L1) and the
// merged timing_story — instead of dropping them on the switch's `default`, the pre-v2 behaviour.
// The end-to-end render of those lines is pinned in render.test.ts; this proves the extraction
// (that flipping the composition actually surfaces the new type through assembleReport).

Deno.test('CUL-564 — assembleReport extracts the empty-stomach timing lane (L1) into correlation.timing', () => {
  // A run of empty-stomach vomits: a single 8am-ET meal each day, with the vomit at 5am ET (~21h
  // after the prior day's meal → timed-eligible + long band). 8am ET = 12:00Z, 5am ET = 09:00Z in
  // June (EDT). L1 fires and suppresses the co-clustered ⑥; pre-v2 the report dropped it entirely.
  const events: ReportEventInput[] = []
  for (let d = 12; d <= 27; d++) {
    const date = `2026-06-${String(d).padStart(2, '0')}`
    events.push(ratedMealEvent(date, '12:00:00', 'all'))
    if (d >= 16) events.push(makeEvent({ type: 'vomit', occurredAt: at(date, '09:00:00') }))
  }
  const snap = assembleReport(baseInput({ events }))

  const l1 = snap.correlation.timing.find((t) => t.kind === 'empty_stomach_timing')
  assert.ok(l1, 'L1 (empty_stomach_timing) is extracted into the report timing set, not dropped')
  assert.equal(l1!.symptomType, 'vomit')

  // The report timing set only ever carries the four kinds it renders/handles. L2 trial_response and
  // L4 gap_shortening are not `TimingFinding` kinds and are dropped by runDetection's explicit cases,
  // so the TYPE makes it impossible for them to appear here (the CUL-564 exclusion). This asserts the
  // invariant, not the drop path itself — the drop is a `break` the type already guarantees.
  const REPORT_TIMING_KINDS = ['postprandial_timing', 'timeofday_clustering', 'empty_stomach_timing', 'timing_story']
  assert.ok(
    snap.correlation.timing.every((t) => REPORT_TIMING_KINDS.includes(t.kind)),
    'only the four report timing kinds appear — no trial_response / gap_shortening leak',
  )
})

Deno.test('CUL-564 — assembleReport extracts a merged ⑤+L1 timing_story (both bands, one denominator)', () => {
  // A same-symptom co-fire: rapid vomits (⑤, ≤30 min after a feeding) AND long vomits (L1, ≥6h after)
  // for vomiting, which compose into ONE timing_story. This exercises runDetection's timing_story
  // EXTRACTION end-to-end — the `f.rapid.count` / `f.long.count` field mapping the render then reads
  // (a field-swap there would silently mis-report the merged card, the class of bug CUL-564 fixes).
  // Feedings at 01/09/17 UTC daily; rapid vomits at 09:20Z (20 min after the 09:00 feeding), long at
  // 08:00Z (7h after the 01:00 feeding), one mid at 04:00Z. UTC instants — ⑤/L1 read raw gaps.
  const events: ReportEventInput[] = []
  for (let d = 5; d <= 27; d++) {
    const date = `2026-05-${String(d).padStart(2, '0')}`
    events.push(ratedMealEvent(date, '01:00:00', 'all'))
    events.push(ratedMealEvent(date, '09:00:00', 'all'))
    events.push(ratedMealEvent(date, '17:00:00', 'all'))
  }
  for (const d of [15, 16, 17]) events.push(makeEvent({ type: 'vomit', occurredAt: at(`2026-05-${d}`, '09:20:00') }))
  for (const d of [18, 19, 20, 21, 22, 23]) events.push(makeEvent({ type: 'vomit', occurredAt: at(`2026-05-${d}`, '08:00:00') }))
  events.push(makeEvent({ type: 'vomit', occurredAt: at('2026-05-24', '04:00:00') }))

  const snap = assembleReport(baseInput({ now: '2026-05-30T12:00:00Z', events }))

  const story = snap.correlation.timing.find(
    (t): t is Extract<TimingFinding, { kind: 'timing_story' }> => t.kind === 'timing_story',
  )
  assert.ok(story, 'a merged ⑤+L1 timing_story is extracted (not dropped, not left as two separate cards)')
  assert.ok(story!.detail.rapidCount >= 1, 'the post-prandial band is populated')
  assert.ok(story!.detail.longCount >= 1, 'the empty-stomach band is populated')
  // The cold-read invariant (CUL-564): the two bands are subsets of ONE shared eligible denominator,
  // which never exceeds the logged episode count — a rendered "N of M" can never claim M > the events.
  assert.ok(
    story!.detail.rapidCount + story!.detail.longCount <= story!.detail.eligibleCount,
    'rapid + long are subsets of the shared eligible denominator',
  )
  assert.ok(story!.detail.eligibleCount <= story!.detail.totalEpisodes, 'eligible never exceeds total episodes')
  const loggedVomits = events.filter((e) => e.type === 'vomit').length
  assert.ok(story!.detail.totalEpisodes <= loggedVomits, 'total episodes never exceeds the logged vomit count')

  // composeTimingStory consumed both originals — the lone ⑤/L1 cards must NOT also appear for the same
  // symptom, or timingLine would double-render it.
  assert.ok(
    !snap.correlation.timing.some((t) => t.kind === 'postprandial_timing' || t.kind === 'empty_stomach_timing'),
    'the lone ⑤/L1 cards are consumed by the merge — no double-render',
  )
})

// ── CUL-976 — one drug, one adherence claim, on the prescription ─────────────────────
//
// The v15 artifact told a vet two different things about whether one ear infection was
// treated: "Adherence: 9 of 30 doses" in the page-5 clinical summary, and "28 of 28" in the
// page-10 lifetime table, for the same drug on the same document. The tell that this was a
// defect rather than two framings is that the in-window denominator (30) EXCEEDED the whole
// prescription (28) — a subset cannot have a bigger denominator than its set.
//
// Two independent causes, and each of these tests fails on its own cause:
//   • the NUMERATOR ran a private `medicationId === regimen.id` filter, so every dose logged
//     before the owner created the regimen row (medication_id NULL forever) was invisible to
//     page 1 while the shared attribution pass claimed it for the course; and
//   • the DENOMINATOR was `dosesPerDay × elapsedDaysInWindow`, a proration of the report's own
//     window printed bare, with no referent in the record at all.

const ADHERENCE_CLAIM = /Adherence: <span class="num">(\d+)<\/span> of <span class="num">(\d+)<\/span> prescribed/g

/** Every "N of M prescribed" claim in a rendered document, as [numerator, denominator] pairs. */
function adherenceClaims(html: string): Array<[number, number]> {
  return [...html.matchAll(ADHERENCE_CLAIM)].map((m) => [Number(m[1]), Number(m[2])])
}

/**
 * The CUL-976 record, reproduced: a 28-dose otic course the owner began dosing on Jul 17 and
 * only configured in the app on Jul 25. The 16 doses before that carry `medication_id = NULL`
 * forever; the 12 after it are regimen-linked. 12 + 16 = 28 = the prescription.
 */
function lateConfiguredCourse(): {
  medications: ReportMedicationInput[]
  lifetimeDoses: ReportDoseInput[]
  medicationItems: ReportMedicationItemInput[]
} {
  return {
    medications: [{
      id: 'reg-otic', medicationItemId: 'mi-otic', drugName: 'Motozol', doseAmount: '1 drop', route: 'otic',
      dosesPerDay: 2, scheduleNotes: null, indication: 'Ear infection', prescribedBy: null,
      startedAt: '2026-07-16', targetDurationDays: null, targetDurationDoses: 28,
      status: 'completed', endedAt: '2026-08-09', isPrescription: true, strength: null,
    }],
    lifetimeDoses: [
      // Jul 17–24, 2×/day, logged BEFORE the regimen row existed → medication_id NULL.
      ...courseDoses(null, 'mi-otic', '2026-07-17', 8, 2),
      // Jul 25–30, 2×/day, logged after the owner configured the regimen → linked.
      ...courseDoses('reg-otic', 'mi-otic', '2026-07-25', 6, 2),
      // …and then nothing, for the final ten days of a course recorded to Aug 9.
    ],
    medicationItems: [
      { id: 'mi-otic', genericName: 'Metronidazole', brandName: 'Motozol', strength: null, route: 'otic', isPrescription: true },
    ],
  }
}

Deno.test('CUL-976 — pre-configuration doses count toward the course (numerator by DRUG, not by regimen link)', () => {
  const rec = lateConfiguredCourse()
  const snap = assembleReport(baseInput({ now: MED_NOW, ...rec, doses: rec.lifetimeDoses }))
  const otic = snap.medications.find((m) => m.drugName === 'Motozol')!

  // RED PRE-FIX: the old numerator saw only the 12 regimen-linked doses.
  assert.equal(otic.lifetimeDosesLogged, 28, 'all 28 doses of the drug count, linked or not')
  assert.equal(otic.prescribedDoses, 28)

  // And they moved rather than being duplicated — the 16 pre-configuration doses are no longer
  // reported to the vet as a separate "no regimen configured" drug while the lifetime table
  // counts the same doses toward the prescription. One population, one home.
  assert.equal(snap.unlinkedMedications.length, 0, 'no orphan group for a drug that has a regimen')

  // The §4.4 lifetime table agrees, because it is the same derivation.
  const entry = snap.medicationHistory!.entries.find((e) => e.drugName === 'Motozol')!
  assert.equal(entry.dosesLogged, 28)
  assert.equal(entry.plannedDoses, 28)
})

Deno.test('CUL-976 — the same dose is never counted twice across the partition', () => {
  const rec = lateConfiguredCourse()
  const snap = assembleReport(baseInput({ now: MED_NOW, ...rec, doses: rec.lifetimeDoses }))
  // Every live dose lands in exactly one section. Summing the windowed sections cannot exceed
  // the record, and the orphan bucket is empty here, so the regimen owns all 28.
  const orphanTotal = snap.unlinkedMedications.reduce((n, u) => n + u.totalDoses, 0)
  const regimenLifetime = snap.medications.reduce((n, m) => n + m.lifetimeDosesLogged, 0)
  assert.equal(regimenLifetime + orphanTotal, 28)
})

/**
 * CUL-991 — the issue's own record: a once-nightly course, given perfectly at 21:00 New York time,
 * every dose one-tap logged (`medication_id = NULL`, so attribution is by drug and window). 21:00
 * EDT is 01:00 UTC the NEXT day, so a UTC-day frame moved the last night past `ended_at` and the
 * report printed a 13-of-14 course plus a phantom "no regimen configured" line for the same drug.
 */
function bedtimeCourse(): { medications: ReportMedicationInput[]; doses: ReportDoseInput[]; medicationItems: ReportMedicationItemInput[] } {
  const doses: ReportDoseInput[] = []
  for (let d = 0; d < 14; d++) {
    // The night of (Jul 20 + d) in New York, stored as 01:00Z on the following UTC day.
    doses.push({
      eventId: nextId('dose'), occurredAt: at(addDayKey('2026-07-21', d), '01:00:00'),
      medicationId: null, medicationItemId: 'mi-amox', adherence: 'given', doseAmount: null, pairedEventId: null,
    })
  }
  return {
    medications: [{
      id: 'reg-amox', medicationItemId: 'mi-amox', drugName: 'Amoxicillin', doseAmount: '250 mg', route: 'oral',
      dosesPerDay: 1, scheduleNotes: null, indication: null, prescribedBy: null,
      startedAt: '2026-07-20', targetDurationDays: null, targetDurationDoses: 14,
      status: 'completed', endedAt: '2026-08-02', isPrescription: true, strength: null,
    }],
    doses,
    medicationItems: [
      { id: 'mi-amox', genericName: 'Amoxicillin', brandName: null, strength: null, route: 'oral', isPrescription: true },
    ],
  }
}

Deno.test('CUL-991 — a perfect bedtime course in New York reads 14 of 14 with no orphan line', () => {
  const rec = bedtimeCourse()
  const snap = assembleReport(baseInput({ now: MED_NOW, timezone: 'America/New_York', ...rec }))
  const amox = snap.medications.find((m) => m.drugName === 'Amoxicillin')!
  assert.equal(amox.lifetimeDosesLogged, 14, 'every night counts toward its own course')
  assert.equal(snap.unlinkedMedications.length, 0, 'no regimen-less line for a drug whose doses all sit in its course')
  assert.equal(snap.medicationHistory!.entries.filter((e) => e.drugName === 'Amoxicillin').length, 1, 'one lifetime row, not two')
  const html = renderReport(snap)
  assert.ok(!plainText(html).includes('no regimen configured'), 'the phantom line is gone from the rendered report')
})

Deno.test('CUL-991 — the same record in UTC is still read in UTC (the fallback frame is the print frame)', () => {
  // With no profile zone the report prints days in UTC, so attribution reads UTC too: the last
  // night (01:00Z Aug 3) falls after the Aug 2 end in that frame, and the report says so on the
  // orphan line rather than silently moving it. Pins that the fallback is UTC on both halves.
  const rec = bedtimeCourse()
  const snap = assembleReport(baseInput({ now: MED_NOW, timezone: null, ...rec }))
  const amox = snap.medications.find((m) => m.drugName === 'Amoxicillin')!
  assert.equal(amox.lifetimeDosesLogged, 13)
  assert.equal(snap.unlinkedMedications.reduce((n, u) => n + u.totalDoses, 0), 1)
})

/**
 * The page-1 medication line for one drug, SLICED OUT of the document before matching.
 *
 * C-4's testing rule: never match across the document. A guard containing `.*` is not a guard —
 * on this report it would happily bridge hundreds of characters from page 1 into Appendix D or
 * the lifetime table and pass on a string the drug's own line never contained.
 */
function medLineFor(html: string, drugName: string): string {
  // The page-1 line is a kv row: `<div class="kv"><span class="k">DRUG</span><span>…</span></div>`.
  // Anchoring on the KEY span is what makes this page 1's line and not the drug's first mention
  // anywhere in the document — the same name also appears in Appendix D and the lifetime table.
  const anchor = `<span class="k">${drugName}</span>`
  const start = html.indexOf(anchor)
  assert.notEqual(start, -1, `page-1 medication line for ${drugName} not found`)
  const end = html.indexOf('</div>', start)
  assert.notEqual(end, -1, `page-1 medication line for ${drugName} is unterminated`)
  return html.slice(start, end)
}

Deno.test('CUL-976 — PROPERTY: no adherence denominator ever exceeds the prescription', () => {
  // The old denominator was `Math.round(dosesPerDay × elapsedDaysInWindow)`, so it grew with the
  // REPORT's window and had no upper bound related to the drug at all. Generated across dose
  // rates and window overlaps, that shape produces a denominator larger than the prescription in
  // most of this space — which is exactly the "30 of a 28-dose course" the artifact printed.
  //
  // The assertion is over the RENDERED document, so it holds against any future renderer that
  // reintroduces a second ratio, not merely against today's snapshot fields.
  let claimsSeen = 0
  let overDeliveredSeen = 0
  for (const dosesPerDay of [1, 2, 3, 4]) {
    for (const courseDays of [3, 7, 14, 30]) {
      for (const startOffsetDays of [0, 20, 60]) {
        for (const extraDoseDays of [0, 2]) {
        // `extraDoseDays > 0` doses the course PAST its plan — the over-delivery shape, where a
        // ratio would read "36 of 28". The prescription stays the plan; only the logging exceeds it.
        const targetDoses = dosesPerDay * courseDays
        const dosedDays = courseDays + extraDoseDays
        const startedAt = addDayKey('2026-05-10', startOffsetDays)
        const rec = {
          medications: [{
            id: 'reg-p', medicationItemId: 'mi-p', drugName: 'Probe', doseAmount: '1', route: 'oral',
            dosesPerDay, scheduleNotes: null, indication: null, prescribedBy: null,
            startedAt, targetDurationDays: null, targetDurationDoses: targetDoses,
            status: 'completed', endedAt: addDayKey(startedAt, courseDays - 1),
            isPrescription: true, strength: null,
          } as ReportMedicationInput],
          // Dosed to plan, every day of the course.
          lifetimeDoses: courseDoses('reg-p', 'mi-p', startedAt, dosedDays, dosesPerDay),
          medicationItems: [
            { id: 'mi-p', genericName: 'Probe', brandName: null, strength: null, route: 'oral', isPrescription: true },
          ],
        }
        const snap = assembleReport(baseInput({ now: MED_NOW, ...rec, doses: rec.lifetimeDoses }))
        const html = renderReport(snap)
        for (const [numerator, denominator] of adherenceClaims(html)) {
          claimsSeen++
          assert.ok(
            denominator <= targetDoses,
            `denominator ${denominator} exceeds the ${targetDoses}-dose prescription ` +
              `(dosesPerDay=${dosesPerDay}, courseDays=${courseDays}, startOffset=${startOffsetDays})`,
          )
          assert.ok(numerator <= denominator, `numerator ${numerator} exceeds its own denominator ${denominator}`)
        }
        if (extraDoseDays > 0) {
          overDeliveredSeen++
          assert.equal(
            adherenceClaims(html).length,
            0,
            'an over-delivered course renders NO ratio — never "36 of 28"',
          )
        }
        }
      }
    }
  }
  // NON-VACUITY FLOOR (C-36/C-38): a property test that matched nothing would pass over every
  // shape above, including the defect. 4 × 4 × 3 combinations each render one claim.
  assert.equal(claimsSeen, 48, 'every dosed-to-plan combination rendered exactly one adherence claim')
  assert.equal(overDeliveredSeen, 48, 'and every over-delivered combination was exercised')
})

Deno.test('CUL-976 — CROSS-SURFACE: one drug yields exactly ONE adherence claim per document', () => {
  const rec = lateConfiguredCourse()
  const snap = assembleReport(baseInput({ now: MED_NOW, ...rec, doses: rec.lifetimeDoses }))
  const html = renderReport(snap)

  // The whole defect in one assertion: page 5 said "9 of 30" and page 10 said "28 of 28" about
  // this drug. Both surfaces now render the same claim from the same derivation, so the document
  // carries one ratio for it — and, being identical, one CLAIM however many times it is printed.
  const claims = adherenceClaims(html)
  assert.equal(claims.length, 1, 'exactly one prescription-denominated claim on the document')
  assert.deepEqual(claims[0], [28, 28])

  // And the lifetime table's own cell agrees with it, digit for digit. Sliced to the table's
  // row before matching — never across the document (C-4).
  const tableStart = html.indexOf('Medication history')
  assert.notEqual(tableStart, -1)
  const lifetimeTable = html.slice(tableStart)
  assert.ok(/28<\/span> of <span class="num">28/.test(lifetimeTable), 'the lifetime cell states the same 28 of 28')

  // The page-1 line carries no SECOND ratio of its own. The window clause is counts only.
  const line = medLineFor(html, 'Motozol')
  assert.equal(
    (line.match(/ of <span class="num">/g) ?? []).length,
    2,
    'page 1 carries the prescription ratio and the day ratio, and no third "N of M" dose ratio',
  )
  assert.ok(!/of <span class="num">\d+<\/span> doses on/.test(line), 'the prorated dose ratio is gone')
})

Deno.test('CUL-976 — a course with no planned total states a COUNT, never an invented denominator', () => {
  const rec = lateConfiguredCourse()
  // An ongoing course with neither a dose target nor a day target — the PRN / open-ended shape.
  rec.medications[0].targetDurationDoses = null
  rec.medications[0].targetDurationDays = null
  rec.medications[0].status = 'active'
  rec.medications[0].endedAt = null
  const snap = assembleReport(baseInput({ now: MED_NOW, ...rec, doses: rec.lifetimeDoses }))
  const otic = snap.medications.find((m) => m.drugName === 'Motozol')!
  assert.equal(otic.prescribedDoses, null, 'no prescription ⇒ no denominator')

  const html = renderReport(snap)
  assert.equal(adherenceClaims(html).length, 0, 'no ratio is invented for a course that has no plan')
  const line = medLineFor(html, 'Motozol')
  assert.ok(
    /28<\/span> doses administered across the whole course; no planned total recorded/.test(line),
    'the count is stated, with its scope and its limit named',
  )
})

Deno.test('CUL-976 — a drug dosed only OUTSIDE the window states its course, not "not tracked"', () => {
  const rec = lateConfiguredCourse()
  // MED_NOW is 2026-08-04 and the window is 90 days, so push the whole course back beyond it.
  rec.medications[0].startedAt = '2026-01-10'
  rec.medications[0].endedAt = '2026-02-06'
  rec.lifetimeDoses = [
    ...courseDoses(null, 'mi-otic', '2026-01-11', 8, 2),
    ...courseDoses('reg-otic', 'mi-otic', '2026-01-19', 6, 2),
  ]
  const snap = assembleReport(baseInput({ now: MED_NOW, ...rec, doses: rec.lifetimeDoses }))
  const otic = snap.medications.find((m) => m.drugName === 'Motozol')!
  // The old basis was "zero doses IN THE WINDOW ⇒ not tracked", which reported a fully-dosed
  // course as untracked purely because of where the report's window happened to fall.
  assert.equal(otic.adherenceState, 'tracked')
  assert.equal(otic.lifetimeDosesLogged, 28)
  assert.equal(otic.windowDosesLogged, 0)
})

Deno.test('CUL-976 — a course with NO dose ever still reads "adherence not tracked" (§4 trap holds)', () => {
  const rec = lateConfiguredCourse()
  rec.lifetimeDoses = []
  const snap = assembleReport(baseInput({ now: MED_NOW, ...rec, doses: [] }))
  const otic = snap.medications.find((m) => m.drugName === 'Motozol')!
  assert.equal(otic.adherenceState, 'not_tracked')
  assert.equal(otic.lifetimeDosesLogged, 0)
  const html = renderReport(snap)
  assert.equal(adherenceClaims(html).length, 0, 'silence never becomes a ratio')
  assert.ok(/Adherence not tracked/.test(medLineFor(html, 'Motozol')), 'and never reads as compliant')
})

Deno.test('CUL-976 — a window holding ONLY missed/refused doses never reads "no doses logged"', () => {
  const rec = lateConfiguredCourse()
  // The course ran to plan before the window, and the two doses that fall INSIDE the window were
  // both refused. `windowDosesLogged` counts administered (given + partial) only, so it is 0 —
  // but dose events were logged, and they are the most clinically loaded rows on the page.
  // The window is the 90 days ending MED_NOW (2026-08-04), so it opens ~May 7. The regimen spans
  // it, the administered doses all fall BEFORE it, and only the two refusals land inside.
  rec.medications[0].startedAt = '2026-01-10'
  rec.medications[0].endedAt = '2026-07-30'
  rec.lifetimeDoses = [
    ...courseDoses('reg-otic', 'mi-otic', '2026-01-11', 13, 2),
    ...courseDoses('reg-otic', 'mi-otic', '2026-07-29', 1, 2, 'refused'),
  ]
  const snap = assembleReport(baseInput({ now: MED_NOW, ...rec, doses: rec.lifetimeDoses }))
  const otic = snap.medications.find((m) => m.drugName === 'Motozol')!
  assert.equal(otic.windowDosesLogged, 0, 'nothing administered in the window')
  assert.equal(otic.refusedDoses, 2, '…but two refusals were logged in it')

  const line = medLineFor(renderReport(snap), 'Motozol')
  // "No doses logged … ; 2 refused" is self-contradicting, and it buries a refusal — the exact
  // absence-as-fact this file's own "none recorded as refused" comment forbids, eleven lines up.
  assert.ok(!/No doses logged in this report's window/.test(line), 'refusals are dose events; the window is not empty')
  // CUL-1550: the honest form names the course days too, through the shared split.
  assert.ok(/no dose given against this course on any of its \d+ days; a dose logged but not as given on 1/.test(plainText(line)), line)
  assert.ok(/2 refused/.test(line), 'and the refusals stay visible')
})

Deno.test('CUL-976 — a window with NO dose event at all claims nothing about refusals', () => {
  const rec = lateConfiguredCourse()
  rec.medications[0].startedAt = '2026-01-10'
  rec.medications[0].endedAt = '2026-07-30'
  rec.lifetimeDoses = courseDoses('reg-otic', 'mi-otic', '2026-01-11', 13, 2) // all before the window
  const snap = assembleReport(baseInput({ now: MED_NOW, ...rec, doses: rec.lifetimeDoses }))
  const line = medLineFor(renderReport(snap), 'Motozol')
  assert.ok(/No doses logged in this report's window/.test(line), 'an empty window says so')
  // "none recorded as refused" over ZERO doses is a claim about nothing, read as a claim about
  // the course. Absence of evidence is not evidence here either.
  assert.ok(!/none recorded as refused/.test(line), 'no refusal claim over an empty window')
})

// ── CUL-976 follow-up: the adversarial pass ──────────────────────────────────────────
//
// The `adversarial-reviewer` broke the first version of this fix in five shapes, and they share
// ONE root cause: the adherence claim became RECORD-scoped while every qualifier beside it stayed
// WINDOW-scoped, in the same paragraph, with nothing saying which was which. C-37 names exactly
// that — a sentence holding both must say which is which — and the failures below are what it
// costs when it does not. The second cluster is the dosing-gap clause, whose predicate said
// "administered" while its copy said "logged".

Deno.test('CUL-976 adv — refusals OUTSIDE the window are never reported as "none refused"', () => {
  const rec = lateConfiguredCourse()
  // The whole course was refused, before the window opened. The numerator is the record (0 of 28);
  // "none recorded as refused" was the WINDOW's. Two populations, one sentence, and the document
  // said no refusals over a record of 28 — reframing a disease signal as owner non-adherence.
  rec.medications[0].startedAt = '2026-01-10'
  rec.medications[0].endedAt = '2026-07-30'
  rec.lifetimeDoses = courseDoses('reg-otic', 'mi-otic', '2026-01-11', 14, 2, 'refused')
  const snap = assembleReport(baseInput({ now: MED_NOW, ...rec, doses: rec.lifetimeDoses }))
  const line = medLineFor(renderReport(snap), 'Motozol')
  // The numerator is record-scoped and SAYS so, and 0 of 28 is itself the accusing statement.
  assert.ok(
    />0<\/span> of <span class="num">28<\/span> prescribed doses administered across the whole course/.test(line),
    'the numerator is record-scoped and names its scope',
  )
  // The refusal COUNT is not on this line (CUL-994 owns naming it beside a record-scoped
  // numerator without re-creating the subset/disjoint ambiguity). What must never happen is the
  // document claiming an absence it cannot support: "none recorded as refused" over a record of
  // 28 refusals. The empty-window register carries no extras at all, so it cannot.
  assert.ok(!/none recorded as refused/.test(line), 'never an unscoped refusal absence over a record of 28 refusals')
})

// ── CUL-976 pass 3 — the sibling branch, and three strings the reduction left stale ──
//
// The third falsification pass found that fixing page 1's empty-window register and NOT
// Appendix D's left the document asserting an absence it cannot support. That is C-4 rule 1
// verbatim — "when you close a defect on one branch of a two-branch surface, check the sibling
// before closing the issue, and fix the accusing side first" — and this session had just
// finished writing that rule into `docs/engineering-lessons.md` before doing it.

Deno.test('CUL-976 p3 — Appendix D never claims "none refused" over a record of refusals', () => {
  const rec = lateConfiguredCourse()
  // Every dose refused, all of them before the window opened. `adherenceState` is record-based
  // (so page 1 states "0 of 28"), which means Appendix D's row no longer takes the not_tracked
  // branch — and its else branch printed the window's zero refusals as an unscoped absence.
  rec.medications[0].startedAt = '2026-01-10'
  rec.medications[0].endedAt = '2026-07-30'
  rec.lifetimeDoses = courseDoses('reg-otic', 'mi-otic', '2026-01-11', 14, 2, 'refused')
  const snap = assembleReport(baseInput({ now: MED_NOW, ...rec, doses: rec.lifetimeDoses }))
  const html = renderReport(snap)

  // The whole-document form of the assertion, because the defect was that ONE sentence about
  // refusal existed anywhere on the page and it was the false one.
  assert.ok(
    !/None recorded as refused/.test(html),
    'no unscoped refusal absence anywhere on a document whose record is 28 refusals',
  )

  const appx = html.slice(html.indexOf('Appendix D'))
  const row = appx.slice(appx.indexOf('Motozol'), appx.indexOf('Motozol') + 700)
  assert.ok(/No doses logged in this window/.test(row), 'the empty-window row says only that')
})

Deno.test('CUL-976 p3 — Appendix D still names its refusals when the window HAS doses', () => {
  const rec = lateConfiguredCourse()
  rec.lifetimeDoses = [
    ...courseDoses('reg-otic', 'mi-otic', '2026-07-17', 9, 2),
    ...courseDoses('reg-otic', 'mi-otic', '2026-07-26', 5, 2, 'refused'),
  ]
  const snap = assembleReport(baseInput({ now: MED_NOW, ...rec, doses: rec.lifetimeDoses }))
  const html = renderReport(snap)
  const appx = html.slice(html.indexOf('Appendix D'))
  const row = appx.slice(appx.indexOf('Motozol'), appx.indexOf('Motozol') + 700)
  // The register that CAN support the claim keeps it — this is a narrowing, not a deletion.
  assert.ok(/>10<\/span> refused/.test(row), 'a window holding refusals still states them')
})

Deno.test('CUL-976 p3 — Appendix D does not tell the reader page 1 is computed from its rows', () => {
  const rec = lateConfiguredCourse()
  const snap = assembleReport(baseInput({ now: MED_NOW, ...rec, doses: rec.lifetimeDoses }))
  const html = renderReport(snap)
  // Page 1's numerator is record-scoped; this table is window-scoped. The sub-head said they
  // were the same population, which is the one sentence on the document that instructs a reader
  // to make exactly the conflation "across the whole course" exists to prevent.
  assert.ok(
    !/page-1 adherence line is computed from these entries/.test(html),
    'the stale cross-reference is gone',
  )
})

Deno.test('CUL-976 p3 — the record claim says ADMINISTERED, and means it consistently', () => {
  const rec = lateConfiguredCourse()
  rec.medications[0].targetDurationDoses = null
  rec.medications[0].targetDurationDays = null
  rec.medications[0].status = 'active'
  rec.medications[0].endedAt = null
  rec.lifetimeDoses = courseDoses('reg-otic', 'mi-otic', '2026-07-17', 14, 2, 'refused')
  const snap = assembleReport(baseInput({ now: MED_NOW, ...rec, doses: rec.lifetimeDoses }))
  const line = medLineFor(renderReport(snap), 'Motozol')
  // `lifetimeDosesLogged` is given+partial — therapy DELIVERED (B-618 D1). Calling it "logged"
  // put two senses of the word in one paragraph: the window clause's "no doses logged" means no
  // dose EVENT, and 28 refusals are 28 events. "administered" is the word that is true of both
  // the number and the reader's reading of it.
  assert.ok(/0<\/span> doses administered across the whole course/.test(line), 'the record claim says administered')
  assert.ok(/28 refused/.test(line), 'and the refusals are visible in the window clause')
})

Deno.test('CUL-976 p3 — "adherence not tracked" is scoped to the regimen, not to the record', () => {
  const rec = lateConfiguredCourse()
  // A FREE-TEXT regimen (no medication_item_id) cannot be reached by the item+window fallback —
  // `lib/medications.ts` names this as the residual gap B-153 could not close. The doses land in
  // the orphan bucket, so page 1 carries both lines, and an absolute "no doses logged" beside an
  // orphan line reading "28 doses given in this window" is a flat contradiction about one drug.
  rec.medications[0].medicationItemId = null
  // Every dose unlinked: pass 1 attributes an explicitly-linked dose by `medication_id` whatever
  // the regimen's item, so a linked dose would reach even this regimen and mask the gap.
  rec.lifetimeDoses = courseDoses(null, 'mi-otic', '2026-07-17', 14, 2)
  const snap = assembleReport(baseInput({ now: MED_NOW, ...rec, doses: rec.lifetimeDoses }))
  const html = renderReport(snap)
  const line = medLineFor(html, 'Motozol')
  assert.ok(/no doses logged against this regimen/.test(line), 'the claim is scoped to what it can see')
  assert.ok(!/<b>Adherence not tracked<\/b> &mdash; no doses logged\./.test(line), 'never an absolute absence')
})

// ── CUL-994 Part 2 — the record-scoped administered-dose span ─────────────────────────

Deno.test('CUL-994 Part 2 — lifetimeFirst/LastDoseDay are drawn from ADMINISTERED rows only, over the whole record', () => {
  const rec = lateConfiguredCourse()
  // A refusal AFTER the last administered dose and an unconfirmed row BEFORE the first: neither
  // is administered, so neither moves an endpoint — both ends come from one population (C-37).
  const doses: ReportDoseInput[] = [
    ...rec.lifetimeDoses,
    { eventId: 'dose-refused-late', occurredAt: at('2026-08-08', '08:00:00'), medicationId: 'reg-otic', medicationItemId: 'mi-otic', adherence: 'refused', doseAmount: null, pairedEventId: null },
    { eventId: 'dose-unconfirmed-early', occurredAt: at('2026-07-16', '20:00:00'), medicationId: 'reg-otic', medicationItemId: 'mi-otic', adherence: null, doseAmount: null, pairedEventId: null },
  ]
  // Both the window pull and the untrimmed lifetime set carry the rows: the span reads the latter.
  const snap = assembleReport(baseInput({ now: MED_NOW, ...rec, doses, lifetimeDoses: doses }))
  const otic = snap.medications.find((m) => m.drugName === 'Motozol')!
  assert.equal(otic.lifetimeFirstDoseDay, '2026-07-17', 'first ADMINISTERED day — the unconfirmed Jul 16 row does not count')
  assert.equal(otic.lifetimeLastDoseDay, '2026-07-30', 'last ADMINISTERED day — the refused Aug 8 row does not count')
  assert.equal(otic.lifetimeDosesLogged, 28, 'the same population as the numerator beside it')
  assert.equal(otic.lifetimeDoseDayCount, 14, '28 doses at 2×/day on 14 DISTINCT days — the density, not the count')
  // Nothing administered → null, never a fabricated day.
  const refused = rec.lifetimeDoses.map((d) => ({ ...d, adherence: 'refused' }))
  const refusedAll = assembleReport(baseInput({ now: MED_NOW, ...rec, doses: refused, lifetimeDoses: refused }))
  const none = refusedAll.medications.find((m) => m.drugName === 'Motozol')!
  assert.equal(none.lifetimeFirstDoseDay, null)
  assert.equal(none.lifetimeLastDoseDay, null)
  assert.equal(none.lifetimeDosesLogged, 0)
  assert.equal(none.lifetimeDoseDayCount, 0)
})

// ── R-13 item 2 (CUL-851) — the WSAVA "Previous diet" row, derived from the meal log ──
//
// Appendix B printed a hardcoded "Not recorded." for previous diet while appendix E of the
// same document listed the food the pet ate every day up to the trial. The field genuinely
// is not captured (CUL-330 is that work, and stays separate), but the record answers the
// question anyway, and saying "not recorded" over an answer the report itself prints is the
// same self-contradiction R-4 fixes two rows down.

Deno.test('R-13 item 2 — the previous diet is derived from meals logged BEFORE the trial started', () => {
  idSeq = 0
  const snap = assembleReport(
    baseInput({
      now: '2026-07-02T12:00:00Z',
      dietTrials: [
        { id: 'dt', foodItemId: 'fi-t', startedAt: '2026-05-12', targetDurationDays: 56, status: 'active', completedAt: null, vetName: null, foodLabel: 'Hydro HP', primaryProtein: 'hydrolyzed' },
      ],
      events: [
        // Before the trial — the previous diet.
        mealEvent('2026-05-08', { label: 'Tiki Cat Tuna' }),
        mealEvent('2026-05-09', { label: 'Tiki Cat Tuna' }),
        mealEvent('2026-05-10', { label: 'Tiki Cat Tuna' }),
        mealEvent('2026-05-11', { label: 'Fancy Feast Salmon' }),
        // A TREAT before the trial is not the diet.
        mealEvent('2026-05-10', { label: 'Temptations', foodType: 'treat' }),
        // On and after the start day — the trial diet, never the previous one.
        mealEvent('2026-05-12', { label: 'Hydro HP' }),
        mealEvent('2026-05-20', { label: 'Hydro HP' }),
      ],
    }),
  )
  const prev = snap.diet.previousDiet
  assert.ok(prev, 'a trial with pre-trial meals derives a previous diet')
  // `mealFoodLabel` carries the format, exactly as it does for `mealItems` — one labelling
  // convention across the appendix, so a food reads the same in both rows.
  assert.deepEqual(prev.labels, ['Tiki Cat Tuna (Dry)', 'Fancy Feast Salmon (Dry)'], 'most-fed first, treats excluded')
  assert.equal(prev.feedings, 4, 'four pre-trial meals, and neither trial meal nor the treat')
  assert.equal(prev.firstDay, '2026-05-08')
  assert.equal(prev.lastDay, '2026-05-11', 'through the day before the trial began')
})

Deno.test('R-13 item 2 — no trial, or no pre-trial meal, derives nothing rather than guessing', () => {
  idSeq = 0
  const noTrial = assembleReport(baseInput({ events: [mealEvent('2026-05-08', { label: 'Tiki Cat Tuna' })] }))
  assert.equal(noTrial.diet.previousDiet, null, 'without a trial there is no "previous" to speak of')

  idSeq = 0
  const noPrior = assembleReport(
    baseInput({
      now: '2026-07-02T12:00:00Z',
      dietTrials: [
        { id: 'dt', foodItemId: 'fi-t', startedAt: '2026-05-12', targetDurationDays: 56, status: 'active', completedAt: null, vetName: null, foodLabel: 'Hydro HP', primaryProtein: 'hydrolyzed' },
      ],
      events: [mealEvent('2026-05-20', { label: 'Hydro HP' })],
    }),
  )
  assert.equal(noPrior.diet.previousDiet, null, 'a pull that saw no pre-trial meal claims nothing')
})

// ── R-13 item 3 (CUL-852) — the vehicle reaches the snapshot, and the tally is not widened ──

Deno.test('R-13 item 3 — a dose paired to a feeding names that feeding as the vehicle', () => {
  idSeq = 0
  const pocket = mealEvent('2026-06-10', { label: 'Greenies Pill Pocket', foodType: 'treat', format: 'treat' })
  const plain = mealEvent('2026-06-11', { label: 'Tiki Cat Tuna' })
  const snap = assembleReport(
    baseInput({
      now: '2026-07-02T12:00:00Z',
      events: [pocket, plain],
      doses: [
        { eventId: 'd1', occurredAt: at('2026-06-10', '13:00:00'), medicationId: null, medicationItemId: 'mi-1', adherence: 'given', doseAmount: null, pairedEventId: pocket.id },
      ],
    }),
  )
  const veh = snap.diet.medicationVehicles
  assert.ok(veh, 'the paired feeding surfaces as a vehicle')
  assert.deepEqual(veh.labels, ['Greenies Pill Pocket (Treat)'])
  assert.equal(veh.feedings, 1, 'only the paired feeding, not every meal that day')
  // A treat IS an off-diet exposure on a no-trial report, so this one is already in the set
  // the tally counts — reported, not added.
  assert.equal(veh.countedInTally, 1)
})

Deno.test('R-13 item 3 — reporting the tally membership does not change it', () => {
  idSeq = 0
  const build = (pair: boolean) => {
    idSeq = 0
    const m = mealEvent('2026-06-11', { label: 'Tiki Cat Tuna' })
    return assembleReport(
      baseInput({
        now: '2026-07-02T12:00:00Z',
        events: [m],
        doses: pair
          ? [{ eventId: 'd1', occurredAt: at('2026-06-11', '13:00:00'), medicationId: null, medicationItemId: 'mi-1', adherence: 'given', doseAmount: null, pairedEventId: m.id }]
          : [],
      }),
    )
  }
  const withVehicle = build(true)
  const without = build(false)
  // A plain MEAL is not an off-diet exposure, so pairing a dose to it must not make one.
  assert.equal(withVehicle.diet.medicationVehicles?.countedInTally, 0, 'a meal vehicle is not in the tally')
  assert.deepEqual(
    withVehicle.provenance.proteinExposureTally,
    without.provenance.proteinExposureTally,
    'the antigen tally is byte-identical with and without the pairing',
  )
  assert.equal(
    withVehicle.provenance.confounders.length,
    without.provenance.confounders.length,
    'and the off-diet member set is unchanged',
  )
})

// ── R-13 item 5 (CUL-497), Data Scientist lens — the two surfaces PARTITION one population ──
//
// The render-level test drives one food, which is the case a partition bug cannot show. The
// hazard is that page 1 summarises the WHOLE window (`mealCompletion.intakeBreakdown`) while
// appendix E summarises PER FOOD (`mealItems[].intakeBreakdown`), so "one predicate, both
// surfaces" is only honest if the per-food multisets sum to the window's. Driven through the
// real assembly rather than a hand-built snapshot: a fixture could satisfy the arithmetic
// while production never produces it (C-35).

Deno.test('R-13 item 5 — per-food breakdowns sum to the window breakdown, and each reads its own verdict', () => {
  idSeq = 0
  const mealOf = (date: string, label: string, rating: 'all' | 'refused') =>
    makeEvent({
      type: 'meal',
      occurredAt: at(date, '08:00:00'),
      meal: { foodItemId: label, intakeRating: rating, quantity: null, foodType: 'meal', format: 'wet_canned', primaryProtein: 'tuna', brand: null, productName: label },
    })
  const events = [
    ...['2026-06-01', '2026-06-02', '2026-06-03'].map((d) => mealOf(d, 'Refused Food', 'refused')),
    ...['2026-06-04', '2026-06-05', '2026-06-06'].map((d) => mealOf(d, 'Eaten Food', 'all')),
  ]
  const snap = assembleReport(baseInput({ now: '2026-07-02T12:00:00Z', events }))

  // Page 1 sees the window: an even split, and it picks no side.
  const windowSummary = summariseIntake(snap.diet.mealCompletion!.intakeBreakdown)
  assert.equal(windowSummary.kind, 'itemised', 'three refused against three finished is a tie')

  // Appendix E sees each food: two unanimous verdicts, neither of them a split.
  const perFood = snap.diet.mealItems.map((i) => summariseIntake(i.intakeBreakdown))
  assert.deepEqual(
    perFood.map((s) => s.kind).sort(),
    ['typical', 'typical'],
    'a food eaten every time is not a tie, whatever the window says',
  )

  // THE PARTITION. Per-food counts sum to the window's, rating by rating — which is what
  // makes the two densities reconcilable rather than merely different (C-4).
  const sumPerFood = new Map<string, number>()
  for (const i of snap.diet.mealItems) {
    for (const b of i.intakeBreakdown) sumPerFood.set(b.rating, (sumPerFood.get(b.rating) ?? 0) + b.count)
  }
  for (const b of snap.diet.mealCompletion!.intakeBreakdown) {
    assert.equal(sumPerFood.get(b.rating), b.count, `${b.rating} reconciles across the two surfaces`)
  }
  assert.equal(sumPerFood.size, snap.diet.mealCompletion!.intakeBreakdown.length, 'and no food carries a rating the window does not')

  // And the figure printed BESIDE the split agrees with it: "N of M fully eaten" counts the
  // same `all` rows the breakdown does.
  const allInBreakdown = snap.diet.mealCompletion!.intakeBreakdown.find((b) => b.rating === 'all')?.count ?? 0
  assert.equal(snap.diet.mealCompletion!.finishedMeals, allInBreakdown, 'the count beside the split is the split')
})

// ── R-13 item 4 (CUL-292) — the partition, driven through the REAL assembly ────────────
//
// The render-level tests hand `renderReport` an already-computed `proteinTimeline`, so the
// production accumulators that decide which confounders ARE home food were covered by
// nothing: a swapped `FoodFormat` literal on either line survives the whole suite, and the
// report quietly reverts to the "3 of 4 feedings unverified" miscount this item removes.
// Found by mutation in review, and this is the test that reds on it (C-18).

Deno.test('R-13 item 4 — proteinTimeline partitions home-prepared from packaged, over real events', () => {
  idSeq = 0
  const feeding = (
    date: string,
    o: { label: string; format: FoodFormat; foodType: 'meal' | 'treat' | 'other'; proteins: string[] | null; panel?: string },
  ): ReportEventInput =>
    makeEvent({
      type: 'meal',
      occurredAt: at(date, '12:00:00'),
      meal: {
        foodItemId: o.label,
        intakeRating: null,
        quantity: null,
        foodType: o.foodType,
        format: o.format,
        primaryProtein: o.proteins?.[0] ?? null,
        proteins: o.proteins,
        brand: null,
        productName: o.label,
        // `complete` needs BOTH captured panel text and a confident read — the same gate the
        // client's Tier-1 disclosure runs.
        ingredientsNotes: o.panel ?? null,
        extractionConfidence: o.panel ? { proteins: 0.9 } : null,
      },
    })

  const snap = assembleReport(
    baseInput({
      now: '2026-07-02T12:00:00Z',
      events: [
        // Packaged, panel never read → the numerator this disclosure is actually about.
        feeding('2026-06-01', { label: 'Jerky', format: 'treat', foodType: 'treat', proteins: ['chicken'] }),
        // Packaged, panel read → in the denominator, out of the numerator.
        feeding('2026-06-02', { label: 'Biscuit', format: 'treat', foodType: 'treat', proteins: ['beef'], panel: 'Beef, wheat, rice' }),
        // Home food: no panel exists to read, which is the whole point.
        feeding('2026-06-03', { label: 'Roast pork', format: 'human_food', foodType: 'other', proteins: ['pork'] }),
        feeding('2026-06-04', { label: 'Lamb scraps', format: 'human_food', foodType: 'other', proteins: ['lamb'] }),
        // Home food with NO protein captured at all: counted as unknown and skipped before
        // the incompleteness check — so it is home food WITHOUT being an incomplete read,
        // which is exactly where the two accumulators must not be written as one.
        feeding('2026-06-05', { label: 'Table scraps', format: 'human_food', foodType: 'other', proteins: null }),
      ],
    }),
  )

  const pt = snap.proteinTimeline
  assert.equal(pt.totalFeedings, 5, 'every off-diet feeding is in the population')
  assert.equal(pt.incompleteFeedings, 3, 'three reads are incomplete (the no-protein row is unknown, not incomplete)')
  assert.equal(pt.humanFoodFeedings, 3, 'three of the five are home-prepared')
  assert.equal(pt.incompleteHumanFoodFeedings, 2, 'two of THOSE are incomplete reads')
  assert.equal(snap.provenance.proteinUnknownCount, 1, 'and the protein-less one is disclosed as unknown')

  // THE PARTITION the render divides by: packaged = total − home, and the packaged numerator
  // is never larger than its own denominator.
  const packagedTotal = pt.totalFeedings - pt.humanFoodFeedings
  const packagedIncomplete = pt.incompleteFeedings - pt.incompleteHumanFoodFeedings
  assert.equal(packagedTotal, 2)
  assert.equal(packagedIncomplete, 1)
  assert.ok(packagedIncomplete <= packagedTotal, 'the ratio can never exceed 1')
  assert.ok(pt.incompleteHumanFoodFeedings <= pt.humanFoodFeedings, 'nor can the home-food one')
})

// ── Adversarial review, finding 1 — a tie that does not exhaust the population ─────────
//
// `split between "ate it all" ×3 and "ate most" ×3` over twelve meals reads as an exhaustive
// two-way partition, and dropped six meals INCLUDING TWO REFUSALS. That is the B-532 defect
// the predicate's own docstring says it exists to kill — a summary that silently deletes the
// rest — re-entered with two survivors instead of one, and biased toward the calm half,
// because `intakeBreakdownOf` orders best-to-worst and the tie is resolved by count.

Deno.test('CUL-497 — a non-exhaustive tie names EVERY rating, never just the tied ones', () => {
  idSeq = 0
  const r = (date: string, rating: 'all' | 'most' | 'some' | 'picked' | 'refused') =>
    makeEvent({
      type: 'meal',
      occurredAt: at(date, '08:00:00'),
      meal: { foodItemId: 'f1', intakeRating: rating, quantity: null, foodType: 'meal', format: 'wet_canned', primaryProtein: 'tuna', brand: null, productName: 'One Food' },
    })
  const snap = assembleReport(
    baseInput({
      now: '2026-07-02T12:00:00Z',
      events: [
        r('2026-06-01', 'all'), r('2026-06-02', 'all'), r('2026-06-03', 'all'),
        r('2026-06-04', 'most'), r('2026-06-05', 'most'), r('2026-06-06', 'most'),
        r('2026-06-07', 'some'), r('2026-06-08', 'some'),
        r('2026-06-09', 'picked'), r('2026-06-10', 'picked'),
        r('2026-06-11', 'refused'), r('2026-06-12', 'refused'),
      ],
    }),
  )
  const s = summariseIntake(snap.diet.mealCompletion!.intakeBreakdown)
  assert.equal(s.kind, 'itemised', 'no rating is habitual enough to stand for the rest')
  if (s.kind !== 'itemised') throw new Error('unreachable')
  assert.equal(
    s.ratings.reduce((a, x) => a + x.count, 0),
    12,
    'the summary accounts for every rated meal — the refusals are not dropped',
  )
  assert.deepEqual(s.ratings.map((x) => x.rating), ['all', 'most', 'some', 'picked', 'refused'])
})

Deno.test('CUL-497 — "typically" needs a repeated rating, so n=1 never claims a habit', () => {
  idSeq = 0
  const one = assembleReport(
    baseInput({
      now: '2026-07-02T12:00:00Z',
      events: [
        makeEvent({ type: 'meal', occurredAt: at('2026-06-01', '08:00:00'), meal: { foodItemId: 'f1', intakeRating: 'all', quantity: null, foodType: 'meal', format: 'wet_canned', primaryProtein: 'tuna', brand: null, productName: 'One Food' } }),
      ],
    }),
  )
  // A single rated meal is a fact, not a habit — and "typically ate it all" over one meal is
  // an n=1 reassurance on the intake axis, which the clinical floor forbids by construction.
  assert.equal(summariseIntake(one.diet.mealCompletion!.intakeBreakdown).kind, 'itemised')
  assert.deepEqual(summariseIntake([{ rating: 'all', count: 2 }]), { kind: 'typical', rating: 'all', count: 2 })
})

// ── Adversarial review, finding 3 — the packaged ratio's two halves must be ONE population ──

Deno.test('CUL-292 — the ratio counts only feedings that HAD a panel to read, on both sides', () => {
  idSeq = 0
  const feeding = (date: string, o: { label: string; proteins: string[] | null; panel?: string }) =>
    makeEvent({
      type: 'meal',
      occurredAt: at(date, '12:00:00'),
      meal: {
        foodItemId: o.label, intakeRating: null, quantity: null, foodType: 'treat', format: 'treat',
        primaryProtein: o.proteins?.[0] ?? null, proteins: o.proteins, brand: null, productName: o.label,
        ingredientsNotes: o.panel ?? null, extractionConfidence: o.panel ? { proteins: 0.9 } : null,
      },
    })
  // Ten packaged off-diet feedings: 2 read complete, 3 read-but-incomplete, 5 with NO protein
  // captured at all. `incompleteFeedings` skips the five (they are "unknown", not "unread"),
  // so a denominator that still counts them understates the blind spot: eight of ten have no
  // complete panel, and the sentence said three of ten.
  const snap = assembleReport(
    baseInput({
      now: '2026-07-02T12:00:00Z',
      events: [
        feeding('2026-06-01', { label: 'A', proteins: ['beef'], panel: 'Beef, rice, barley' }),
        feeding('2026-06-02', { label: 'B', proteins: ['lamb'], panel: 'Lamb, oats, peas' }),
        feeding('2026-06-03', { label: 'C', proteins: ['chicken'] }),
        feeding('2026-06-04', { label: 'D', proteins: ['duck'] }),
        feeding('2026-06-05', { label: 'E', proteins: ['pork'] }),
        feeding('2026-06-06', { label: 'F', proteins: null }),
        feeding('2026-06-07', { label: 'G', proteins: null }),
        feeding('2026-06-08', { label: 'H', proteins: null }),
        feeding('2026-06-09', { label: 'I', proteins: null }),
        feeding('2026-06-10', { label: 'J', proteins: null }),
      ],
    }),
  )
  const pt = snap.proteinTimeline
  assert.equal(pt.totalFeedings, 10)
  assert.equal(snap.provenance.proteinUnknownCount, 5, 'five had no protein at all')
  // The ratio's own denominator: packaged feedings whose food HAD a protein set to judge.
  assert.equal(pt.packagedReadable, 5, 'the five with a protein set are the population judged')
  assert.equal(pt.packagedUnread, 3, 'three of those five were never read')
  const html = renderReport(snap)
  const t = plainText(html)
  assert.ok(/3 of 5 off-diet feedings involved a food whose ingredient panel was never captured/.test(t), t.slice(t.indexOf('A floor'), t.indexOf('A floor') + 300))
  assert.ok(!/3 of 10/.test(t), 'never a numerator drawn from one population over another\'s denominator')
})

Deno.test('CUL-292 — an all-home-food record still discloses its blind spot', () => {
  idSeq = 0
  const scrap = (date: string) =>
    makeEvent({
      type: 'meal',
      occurredAt: at(date, '19:00:00'),
      meal: {
        foodItemId: null, intakeRating: null, quantity: null, foodType: 'other', format: 'human_food',
        primaryProtein: null, proteins: null, brand: null, productName: null,
        ingredientsNotes: null, extractionConfidence: null,
      },
    })
  const snap = assembleReport(
    baseInput({ now: '2026-07-02T12:00:00Z', events: ['2026-06-01', '2026-06-02', '2026-06-03'].map(scrap) }),
  )
  assert.equal(snap.proteinTimeline.humanFoodFeedings, 3)
  assert.equal(Object.keys(snap.provenance.proteinExposureTally).length, 0, 'the tally is empty')
  const t = plainText(renderReport(snap))
  // The floor block used to hang off a non-empty tally, so on the record where the blind spot
  // is TOTAL the report disclosed it nowhere.
  assert.ok(/3 home-prepared feedings/.test(t), 'the home-food limitation is stated')
  assert.ok(/no ingredient panel at all/.test(t))
})

// ── Adversarial review, findings 4 + 5 ─────────────────────────────────────────────────

Deno.test('CUL-851 — the trial food is never named as the PREVIOUS diet', () => {
  // A 5-to-7 day transition onto the new food is the standard veterinary instruction, so an
  // owner who logs the changeover has trial-food meals before the start date. Printing
  // "Previous diet: Hydrolyzed HP" tells a vet the animal was NOT naive to the hydrolysate
  // before the trial, which invalidates the elimination's premise — a clinical misread the
  // row's completeness caveat does not touch, because the caveat is about how far back the
  // log reaches, not about which food is which.
  idSeq = 0
  const snap = assembleReport(
    baseInput({
      now: '2026-07-02T12:00:00Z',
      dietTrials: [
        { id: 'dt', foodItemId: 'f-hp', startedAt: '2026-05-12', targetDurationDays: 56, status: 'active', completedAt: null, vetName: null, foodLabel: 'Hydrolyzed HP', primaryProtein: 'hydrolyzed' },
      ],
      events: [
        ...['2026-05-01', '2026-05-02', '2026-05-03'].map((d) => mealEvent(d, { label: 'Purina ONE Chicken' })),
        // the transition days, logged
        ...['2026-05-09', '2026-05-10', '2026-05-11'].map((d) => mealEvent(d, { label: 'f-hp' })),
        mealEvent('2026-05-20', { label: 'f-hp' }),
      ],
    }),
  )
  const prev = snap.diet.previousDiet
  assert.ok(prev, 'the pre-trial diet is still derived')
  assert.ok(!prev.labels.some((l) => /f-hp/i.test(l)), 'the trial food is not one of them')
  assert.deepEqual(prev.labels, ['Purina ONE Chicken (Dry)'])
  assert.equal(prev.feedings, 3, 'and the transition meals are out of the count')
  assert.equal(prev.lastDay, '2026-05-03', 'so the span ends at the last genuinely-previous meal')
})

Deno.test('CUL-851 — a record of nothing but the transition derives no previous diet', () => {
  idSeq = 0
  const snap = assembleReport(
    baseInput({
      now: '2026-07-02T12:00:00Z',
      dietTrials: [
        { id: 'dt', foodItemId: 'f-hp', startedAt: '2026-05-12', targetDurationDays: 56, status: 'active', completedAt: null, vetName: null, foodLabel: 'Hydrolyzed HP', primaryProtein: 'hydrolyzed' },
      ],
      events: ['2026-05-09', '2026-05-10'].map((d) => mealEvent(d, { label: 'f-hp' })),
    }),
  )
  assert.equal(snap.diet.previousDiet, null, 'silence beats naming the trial food')
})

Deno.test('CUL-852 — a dose paired to a de-duplicated meal twin still names its vehicle', () => {
  // The guard was on the DOSE, which is the side that can never move: `dedupeEvents` gives
  // medication events a `keep|<id>` group key. The side that does move is the paired MEAL id,
  // and an owner who one-taps a treat and then records the pill through the combo sheet can
  // pair the dose to the twin that dedup drops. The row then printed a negative — "no dose in
  // this window was logged as given in food" — over a record that holds one, which is the
  // CUL-978 class two rows up the same table.
  idSeq = 0
  const at1 = at('2026-06-10', '13:00:00')
  const at2 = at('2026-06-10', '13:00:20')
  const first = makeEvent({ type: 'meal', occurredAt: at1, meal: { foodItemId: 'f-pocket', intakeRating: null, quantity: null, foodType: 'treat', format: 'treat', primaryProtein: null, brand: null, productName: 'Greenies Pill Pocket' } })
  const twin = makeEvent({ type: 'meal', occurredAt: at2, meal: { foodItemId: 'f-pocket', intakeRating: null, quantity: null, foodType: 'treat', format: 'treat', primaryProtein: null, brand: null, productName: 'Greenies Pill Pocket' } })
  const build = (paired: string) =>
    assembleReport(
      baseInput({
        now: '2026-07-02T12:00:00Z',
        events: [first, twin],
        doses: [{ eventId: 'd1', occurredAt: at2, medicationId: null, medicationItemId: 'mi-1', adherence: 'given', doseAmount: null, pairedEventId: paired }],
      }),
    )
  const survivor = build(first.id).diet.medicationVehicles
  const dropped = build(twin.id).diet.medicationVehicles
  assert.ok(survivor, 'control: pairing to the surviving twin names the vehicle')
  assert.ok(dropped, 'pairing to the DROPPED twin must name it too — it is the same feeding')
  assert.deepEqual(dropped.labels, survivor.labels)
  assert.equal(dropped.feedings, survivor.feedings)
})

// ── R-15 brief 7(b), PM-ruled 2026-09-16 — the uncategorised observations are COUNTED ──
//
// `REPORT_SYMPTOM_TYPES` is an allow-list of eight leaves and `other` is not among it, so an
// `other` row reaches no count, no chart and no appendix — while Appendix A's own preamble
// claims "every symptom event in the window". On the PM's record the day before a real
// appointment that silently dropped two dated rows naming the ear ("Tipping ear down",
// "Shaking her head"), which is the sign that separates otitis from general pruritus.
//
// The ruling is (c) WITH (b): the owner is told at Send (client, separate) and the vet is
// given a COUNT with no content. This is the (b) half — a number, never the notes.

Deno.test('R-15 brief 7(b) — an `other` observation is counted, and only counted', () => {
  idSeq = 0
  const other = (date: string, note: string) =>
    makeEvent({ type: 'other', occurredAt: at(date, '16:41:00'), notes: note })
  const snap = assembleReport(
    baseInput({
      now: '2026-07-02T12:00:00Z',
      events: [
        other('2026-06-20', 'Tipping ear down'),
        other('2026-06-21', 'Shaking her head- ear is bothering her'),
        makeEvent({ type: 'vomit', occurredAt: at('2026-06-22', '09:00:00') }),
      ],
    }),
  )
  assert.equal(snap.provenance.uncategorisedObservations, 2, 'both `other` rows are counted')
  assert.equal(snap.provenance.symptomLog.length, 1, 'and neither reaches the symptom log')
  assert.equal(snap.provenance.totalSymptomIncidents, 1, 'nor any symptom count')

  const t = plainText(renderReport(snap))
  assert.ok(/2 further observations/.test(t), 'the count is disclosed')
  assert.ok(/does not categorise/.test(t), 'and what it means')
  // (b) IS A COUNT AND NO CONTENT. The notes are un-normalised owner text of unknown
  // clinical quality; promoting them into the clinical artifact is the CUL-848 question and
  // was NOT what was ruled.
  assert.ok(!/Tipping ear down/.test(t), 'the note never reaches the report')
  assert.ok(!/Shaking her head/.test(t), 'nor the second one')
})

Deno.test('R-15 brief 7(b) — a record with no `other` row gains no line', () => {
  idSeq = 0
  const snap = assembleReport(
    baseInput({ now: '2026-07-02T12:00:00Z', events: [makeEvent({ type: 'vomit', occurredAt: at('2026-06-22', '09:00:00') })] }),
  )
  assert.equal(snap.provenance.uncategorisedObservations, 0)
  assert.ok(!/further observation/.test(plainText(renderReport(snap))), 'present-only, like every other disclosure on this page')
})

Deno.test('R-15 brief 7(b) — the daily look is not an uncategorised observation', () => {
  // `check_in` is the look, already excluded from every type-agnostic count as the third
  // exclusion at report.ts's `LOCAL_LOOK` note. Counting it here would tell a vet the record
  // holds observations the report dropped, when what it holds is the owner answering Noticed.
  idSeq = 0
  const snap = assembleReport(
    baseInput({
      now: '2026-07-02T12:00:00Z',
      events: [
        makeEvent({ type: 'check_in', occurredAt: at('2026-06-20', '20:00:00') }),
        makeEvent({ type: 'vomit', occurredAt: at('2026-06-22', '09:00:00') }),
      ],
    }),
  )
  assert.equal(snap.provenance.uncategorisedObservations, 0, 'a look is not an uncategorised observation')
})

// ── CUL-981 — the vomit colour aggregate ──────────────────────────────────────
//
// Both were RED against the assembly that shipped the v15 report: `VomitPhenotype` aggregated
// everything but colour.

Deno.test('CUL-981 — vomit colour is aggregated over the ASSESSED reads, unsure excluded', () => {
  idSeq = 0
  const days = ['2026-06-20', '2026-06-21', '2026-06-22', '2026-06-23', '2026-06-24', '2026-06-25']
  const events = days.map((d) => makeEvent({ type: 'vomit', occurredAt: at(d, '20:00:00') }))
  const snap = assembleReport(
    baseInput({
      now: '2026-06-27T12:00:00Z',
      events,
      aiAnalyses: [
        mkAnalysis(events[0].id, { colour: 'tan' }),
        mkAnalysis(events[1].id, { colour: 'tan' }),
        mkAnalysis(events[2].id, { colour: 'green' }),
        // An owner-CORRECTED read counts the same as a raw one — the rule contents and
        // consistency already follow, not a second rule invented for colour.
        mkAnalysis(events[3].id, { colour: 'tan', editedAt: '2026-06-23T21:00:00Z' }),
        // 'unsure' is not a legible colour and never becomes a category.
        mkAnalysis(events[4].id, { colour: 'unsure' }),
        // An UNASSESSED read contributes no colour at all, whatever the column holds.
        mkAnalysis(events[5].id, { colour: 'yellow', status: 'uncertain' }),
      ],
    }),
  )
  const p = snap.vomitPhenotype!
  assert.deepEqual(p.colourDistribution, { tan: 3, green: 1 })
  assert.equal(p.assessedCount, 5, 'five completed reads')
  assert.equal(p.reviewedCount, 1, 'one of them owner-corrected — still counted above')
  // THE DENOMINATOR IS READS, NEVER INCIDENTS. Six incidents, five assessed, four with a
  // legible colour: the tally must never be spoken over the six.
  assert.equal(p.totalIncidents, 6)
  assert.equal(Object.values(p.colourDistribution).reduce((a, b) => a + b, 0), 4)
})

Deno.test('CUL-981 — no photographed incident means no colour distribution, not an empty one spoken', () => {
  idSeq = 0
  const events = [makeEvent({ type: 'vomit', occurredAt: at('2026-06-20', '20:00:00') })]
  const snap = assembleReport(baseInput({ now: '2026-06-27T12:00:00Z', events, aiAnalyses: [] }))
  assert.deepEqual(snap.vomitPhenotype!.colourDistribution, {})
  assert.equal(snap.vomitPhenotype!.assessedCount, 0)
})

// ── CUL-1274 — mealItems counts every LOGGED meal; the ratings are the subset that exists ──
// The list was built from the rated meals alone, so a selectively rated record printed its
// rated subset as the meals fed on page 1, in appendix B's "Meals logged" row and in appendix
// E, and a food fed only in unrated meals was missing from the protein panel.

Deno.test('CUL-1274 — mealItems groups every logged meal, rated or not; mealCompletion stays the rated subset', () => {
  idSeq = 0
  const snap = assembleReport(
    baseInput({
      events: [
        // Six meals of the wet food, one of them rated (the one that went wrong).
        mealEvent('2026-06-10', { format: 'wet_canned', protein: 'chicken', label: 'Wet Chicken' }),
        mealEvent('2026-06-11', { format: 'wet_canned', protein: 'chicken', label: 'Wet Chicken' }),
        mealEvent('2026-06-12', { format: 'wet_canned', protein: 'chicken', label: 'Wet Chicken', rating: 'refused' }),
        mealEvent('2026-06-13', { format: 'wet_canned', protein: 'chicken', label: 'Wet Chicken' }),
        mealEvent('2026-06-14', { format: 'wet_canned', protein: 'chicken', label: 'Wet Chicken' }),
        mealEvent('2026-06-15', { format: 'wet_canned', protein: 'chicken', label: 'Wet Chicken' }),
        // A second food, fed as meals and never rated.
        mealEvent('2026-06-16', { format: 'wet_canned', protein: 'duck', label: 'Wet Duck' }),
        mealEvent('2026-06-17', { format: 'wet_canned', protein: 'duck', label: 'Wet Duck' }),
        // A treat is not a meal, rated or not: it joins neither the meals logged nor the rated.
        mealEvent('2026-06-18', { foodType: 'treat', format: 'treat', protein: 'salmon', label: 'Salmon Treat', rating: 'all' }),
      ],
    }),
  )
  const items = snap.diet.mealItems
  assert.deepEqual(
    items.map((i) => [i.foodLabel, i.count]),
    [['Wet Chicken (Wet)', 6], ['Wet Duck (Wet)', 2]],
    'every logged meal is counted, and the never-rated food has a row',
  )
  assert.deepEqual(items[0].intakeBreakdown, [{ rating: 'refused', count: 1 }], 'the ratings that exist, and only those')
  // The date span is the food's meals, rated or not; the one rating was on Jun 12.
  assert.deepEqual([items[0].firstDate, items[0].lastDate], ['2026-06-10', '2026-06-15'])
  assert.deepEqual([items[1].firstDate, items[1].lastDate], ['2026-06-16', '2026-06-17'], 'a never-rated food keeps its dates')
  assert.equal(items[0].lastRatedDate, '2026-06-12', 'the last day intake was recorded, not the last day fed')
  assert.equal(items[1].lastRatedDate, null, 'never rated')
  assert.deepEqual(items[1].intakeBreakdown, [], 'an unrated meal adds nothing to the breakdown')
  assert.equal(items.reduce((a, i) => a + i.count, 0), 8, 'meals logged; the treat is not one')
  const ratedInItems = items.reduce((a, i) => a + i.intakeBreakdown.reduce((b, x) => b + x.count, 0), 0)
  assert.equal(ratedInItems, snap.diet.mealCompletion?.ratedMeals, 'the per-food ratings ARE the rated subset')
  assert.equal(snap.diet.mealCompletion?.ratedMeals, 1, 'the rated treat is not a rated meal')
  assert.equal(snap.diet.mealCompletion?.finishedMeals, 0)

  // Through the render: page 1 and both appendices count the 8, and the duck reaches the
  // protein panel a vet scans for overlap.
  const html = renderReport(snap)
  const t = html.replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ')
  assert.ok(/8 meals logged, intake not recorded for 7; recorded for 1 of the 6 meals of Wet Chicken \(Wet\), intake last recorded Jun 12: "refused" ×1, 0 of 1 fully eaten \(owner-observed\)/.test(t.replace(/&ldquo;|&rdquo;/g, '"').replace(/&times;/g, '×')), 'page 1 states both numbers, and whose rating it is')
  assert.ok(/8 logged meals across 2 foods/.test(t), 'appendix B and E count the same 8')
  assert.ok(/Wet Duck \(Wet\) \(fed as meals\)/.test(t), 'the never-rated food is in the protein panel')
})

Deno.test('CUL-1274 — a record with meals and NO rating keeps its meals; the completion figure stays null', () => {
  idSeq = 0
  const snap = assembleReport(
    baseInput({
      events: [
        mealEvent('2026-06-10', { format: 'wet_canned', protein: 'chicken', label: 'Wet Chicken' }),
        mealEvent('2026-06-11', { format: 'wet_canned', protein: 'chicken', label: 'Wet Chicken' }),
        mealEvent('2026-06-12', { format: 'wet_canned', protein: 'chicken', label: 'Wet Chicken' }),
      ],
    }),
  )
  assert.equal(snap.diet.mealCompletion, null, 'no rated meal, no completion figure')
  assert.equal(snap.diet.mealItems.length, 1)
  assert.equal(snap.diet.mealItems[0].count, 3)
  assert.deepEqual(snap.diet.mealItems[0].intakeBreakdown, [])
  const t = renderReport(snap).replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ')
  assert.ok(/3 meals logged, intake not recorded for any/.test(t), 'page 1 says the meals were fed')
  assert.ok(!/No rated meals logged in this window/.test(t))
})

Deno.test('CUL-1274 — the trial diet\'s own meal row reads its proteins by the trial rule, rated or not', () => {
  // A hydrolysed-chicken diet whose label also names chicken: the trial row, the diet-trial
  // block and appendix B read that as the diet itself (B-529's kin-absorbing comparison).
  // The meal row did not, so appendix E starred the diet's own chicken as off-trial. It took
  // a RATED trial meal to reach before CUL-1274; every logged meal reaches it now.
  idSeq = 0
  const PANEL = 'Hydrolyzed chicken liver, rice starch, chicken fat.'
  const trialMeal = (day: string, intakeRating: 'all' | null) =>
    proteinMeal({
      occurredAt: at(day), foodItemId: 'f-hydro', foodType: 'meal', format: 'dry_kibble',
      primaryProtein: 'hydrolyzed chicken', proteins: ['hydrolyzed chicken', 'chicken'],
      ingredientsNotes: PANEL, extractionConfidence: { proteins: 0.9 }, productName: 'HydroChick', intakeRating,
    })
  const snap = assembleReport(
    baseInput({
      dietTrials: [
        {
          id: 'dt-h', foodItemId: 'f-hydro', startedAt: '2026-05-08', targetDurationDays: 56,
          status: 'active', completedAt: null, vetName: null, foodLabel: 'Brand HydroChick (Dry)',
          primaryProtein: 'hydrolyzed chicken', proteins: ['hydrolyzed chicken', 'chicken'],
          ingredientsNotes: PANEL, extractionConfidence: { proteins: 0.9 },
          allowedFoods: [
            {
              foodItemId: 'f-hydro', foodLabel: 'HydroChick', role: 'primary_diet',
              allowedFrom: '2026-05-08', allowedUntil: null, primaryProtein: 'hydrolyzed chicken',
              brand: 'Brand', productName: 'HydroChick', proteins: ['hydrolyzed chicken', 'chicken'],
              ingredientsNotes: PANEL, extractionConfidence: { proteins: 0.9 },
            },
          ],
        },
      ],
      events: [
        trialMeal('2026-06-10', null),
        trialMeal('2026-06-11', null),
        trialMeal('2026-06-12', 'all'),
        // The same product under a duplicate library row, matched by its label (B-009/B-018).
        { ...trialMeal('2026-06-13', null), meal: { ...trialMeal('2026-06-13', null).meal!, foodItemId: 'f-hydro-dup' } },
        { ...trialMeal('2026-06-14', null), meal: { ...trialMeal('2026-06-14', null).meal!, foodItemId: 'f-hydro-dup' } },
        // An intact-chicken food fed under the hydrolysed trial: a real contaminant, which the
        // trial rule must never absorb (lib/proteinRelation.ts: a broken trial read as clean).
        proteinMeal({ occurredAt: at('2026-06-15'), foodItemId: 'f-stew', foodType: 'meal', format: 'wet_canned', primaryProtein: 'chicken', proteins: ['chicken'], ingredientsNotes: 'Chicken, broth.', extractionConfidence: { proteins: 0.9 }, productName: 'Chicken Stew' }),
      ],
    }),
  )
  const row = snap.diet.mealItems.find((i) => i.count === 3)
  assert.ok(row, 'the trial diet has its meal row')
  const dup = snap.diet.mealItems.find((i) => i.count === 2)
  assert.ok(dup, 'the duplicate library row groups on its own')
  assert.deepEqual(dup!.proteinSet.offTrial, [], 'matched by label, it is the trial diet too')
  const stew = snap.diet.mealItems.find((i) => i.foodLabel?.includes('Chicken Stew'))
  assert.deepEqual(stew!.proteinSet.offTrial, ['chicken'], 'a different food keeps its off-trial mark')
  assert.deepEqual(snap.diet.trial!.proteinSet.offTrial, [], 'the trial row reads no contamination')
  assert.deepEqual(row!.proteinSet.offTrial, snap.diet.trial!.proteinSet.offTrial, 'and the meal row reads the diet the same way')
  const html = renderReport(snap)
  const e = html.slice(html.indexOf('Appendix E — Meals &amp; intake'))
  const rowsHtml = e.slice(e.indexOf('<tbody>'), e.indexOf('</tbody>'))
  const trialRows = [...rowsHtml.matchAll(/<tr>([^]*?)<\/tr>/g)].map((m) => m[1]).filter((r) => r.includes('HydroChick'))
  assert.equal(trialRows.length, 2)
  for (const r of trialRows) assert.ok(!/\*/.test(r), 'no off-trial star on the trial diet\'s own rows')
  assert.ok(/\*/.test([...rowsHtml.matchAll(/<tr>([^]*?)<\/tr>/g)].map((m) => m[1]).find((r) => r.includes('Chicken Stew'))!), 'the stew keeps its star')
})

Deno.test('CUL-1274 — a twin logged unrated and re-logged with a rating keeps the rating; conflicting twins keep the first one', () => {
  // The collapse keeps the earliest twin, and merged severity and notes but not the intake
  // rating, so a one-tap followed thirty seconds later by a "refused" re-log lost the refusal
  // from every intake surface, and page 1's recency date then named an earlier day.
  idSeq = 0
  const twin = (time: string, rating: 'all' | 'refused' | null) =>
    makeEvent({
      type: 'meal',
      occurredAt: `2026-06-20T${time}Z`,
      meal: { foodItemId: 'tiki', intakeRating: rating, quantity: null, foodType: 'meal', format: 'wet_canned', primaryProtein: 'chicken', brand: 'Tiki', productName: 'Cat' },
    })
  const earlier = ['02', '03', '04', '05', '06'].map((d) =>
    makeEvent({
      type: 'meal',
      occurredAt: `2026-06-${d}T12:00:00Z`,
      meal: { foodItemId: 'tiki', intakeRating: 'all', quantity: null, foodType: 'meal', format: 'wet_canned', primaryProtein: 'chicken', brand: 'Tiki', productName: 'Cat' },
    }),
  )
  const later = ['22', '24', '26'].map((d) =>
    makeEvent({
      type: 'meal',
      occurredAt: `2026-06-${d}T12:00:00Z`,
      meal: { foodItemId: 'tiki', intakeRating: null, quantity: null, foodType: 'meal', format: 'wet_canned', primaryProtein: 'chicken', brand: 'Tiki', productName: 'Cat' },
    }),
  )
  const snap = assembleReport(baseInput({ events: [...earlier, twin('12:00:00', null), twin('12:00:30', 'refused'), ...later] }))
  const item = snap.diet.mealItems[0]
  assert.equal(item.count, 9, 'the twins are one meal')
  assert.deepEqual(item.intakeBreakdown, [{ rating: 'all', count: 5 }, { rating: 'refused', count: 1 }], 'the refusal survives the collapse')
  assert.equal(item.lastRatedDate, '2026-06-20')
  assert.equal(snap.diet.mealCompletion?.ratedMeals, 6)
  // Two CONFLICTING ratings keep the representative's, as before this fix: the merge fills a
  // gap and never re-ranks (the conflict question is CUL-1328).
  idSeq = 0
  const both = assembleReport(baseInput({ events: [twin('12:00:00', 'all'), twin('12:00:20', 'refused')] }))
  assert.deepEqual(both.diet.mealItems[0].intakeBreakdown, [{ rating: 'all', count: 1 }])
  // A food whose only rating is on its first meal carries that day.
  idSeq = 0
  const firstOnly = assembleReport(baseInput({ events: [earlier[0], ...later] }))
  assert.equal(firstOnly.diet.mealItems[0].lastRatedDate, '2026-06-02')
})

Deno.test('CUL-1274 — a conflicting twin in a food\'s history never lowers the baseline a refusal is read against', () => {
  // The round-5 counterexample: keeping the LOWER of two conflicting ratings looked like
  // escalate-on-presence, and for the relative detector it was the opposite. Kibble X was
  // eaten on the 27th, 28th and 29th (the 29th logged twice, the re-log "refused"); refused
  // on Jul 2. Lower-wins dropped the food's baseline to 2.67, under the normally-eaten floor,
  // and the report stopped flagging the refusal of a food this dog normally eats.
  idSeq = 0
  const x = (date: string, time: string, rating: 'all' | 'refused') =>
    makeEvent({
      type: 'meal',
      occurredAt: `${date}T${time}Z`,
      meal: { foodItemId: 'fx', intakeRating: rating, quantity: null, foodType: 'meal', format: 'dry_kibble', primaryProtein: 'chicken', brand: 'Kibble', productName: 'X' },
    })
  const snap = assembleReport(
    baseInput({
      pet: { id: 'pet-bo', name: 'Bo', species: 'dog', breed: 'Lab', sex: 'male', dateOfBirth: '2020-01-01', weightKg: 30 },
      events: [
        x('2026-06-27', '12:00:00', 'all'),
        x('2026-06-28', '12:00:00', 'all'),
        x('2026-06-29', '12:00:00', 'all'),
        x('2026-06-29', '12:00:30', 'refused'),
        x('2026-07-02', '10:00:00', 'refused'),
      ],
    }),
  )
  const flag = snap.safetyFlags.find((f) => f.kind === 'intake_decline')
  assert.ok(flag, 'the refusal of a normally-eaten food still flags')
  assert.equal(flag!.kind === 'intake_decline' && flag.trigger, 'refused_normal_food')
})

Deno.test('CUL-1274 — an unrated log followed by two CONFLICTING re-logs stays unrated, in either order', () => {
  // The round-6 counterexample: a cat eating her usual food daily, then "ate some", "picked
  // at it", "refused", and today one meal logged three times within a minute: unrated, "ate
  // it all", "refused". Filling from the first rating made the meal "ate it all" and the
  // report went quiet about a cat three days off full meals; filling from the last would do
  // the mirror in the other order. The twins disagree, so the meal stays as it was logged
  // first, exactly as before the fill existed, and the flag fires in both orders.
  const t = (date: string, time: string, rating: 'all' | 'some' | 'picked' | 'refused' | null) =>
    makeEvent({
      type: 'meal',
      occurredAt: `${date}T${time}Z`,
      meal: { foodItemId: 'ft', intakeRating: rating, quantity: null, foodType: 'meal', format: 'wet_canned', primaryProtein: 'chicken', brand: 'Tiki', productName: 'Cat' },
    })
  const history = () => [
    ...['20', '21', '22', '23', '24', '25', '26', '27', '28'].map((d) => t(`2026-06-${d}`, '16:00:00', 'all')),
    t('2026-06-29', '16:00:00', 'some'),
    t('2026-06-30', '16:00:00', 'picked'),
    t('2026-07-01', '16:00:00', 'refused'),
  ]
  for (const [label, second, third] of [
    ['"ate it all" first', 'all', 'refused'],
    ['"refused" first', 'refused', 'all'],
  ] as const) {
    idSeq = 0
    const snap = assembleReport(
      baseInput({ events: [...history(), t('2026-07-02', '08:00:00', null), t('2026-07-02', '08:00:20', second), t('2026-07-02', '08:00:40', third)] }),
    )
    const today = snap.diet.mealItems[0]
    assert.equal(today.count, 13, `${label}: the three logs are one meal`)
    assert.equal(snap.diet.mealCompletion?.ratedMeals, 12, `${label}: the conflicting meal stays unrated`)
    const flag = snap.safetyFlags.find((f) => f.kind === 'intake_decline')
    assert.ok(flag, `${label}: the decline still flags`)
  }
})

// ── The report's CPU budget: formatters per zone, never per event (release QA, 2026-10-02) ──
// Building an Intl.DateTimeFormat costs ~75 µs, and the report built one per formatted date,
// about nine per event. Once every pull paged (CUL-975) the whole lookback reached the
// assembly, and a 3,000-event record measured 1.6–2.5 s of CPU against Supabase's 2 s cap,
// past which the request dies with a 546 and the owner sees "Something went wrong". Counted
// rather than timed, so the bound holds on any machine.
Deno.test('a 1,000-event report builds formatters per zone, not per event', () => {
  const base = buildNyxInput()
  const events: ReportEventInput[] = []
  for (let k = 0; events.length < 1_000; k++) {
    for (const e of base.events) {
      // An hour apart per copy, so no copy collapses into the same-minute de-dup.
      events.push({ ...e, id: `${e.id}-copy${k}`, occurredAt: new Date(Date.parse(e.occurredAt) - k * 3_600_000).toISOString() })
    }
  }
  const Real = Intl.DateTimeFormat
  let built = 0
  function Counting(...args: ConstructorParameters<typeof Intl.DateTimeFormat>): Intl.DateTimeFormat {
    built++
    return new Real(...args)
  }
  Object.defineProperty(Intl, 'DateTimeFormat', { value: Counting, configurable: true, writable: true })
  try {
    renderReport(assembleReport({ ...base, events }))
  } finally {
    Object.defineProperty(Intl, 'DateTimeFormat', { value: Real, configurable: true, writable: true })
  }
  assert.ok(built < 100, `built ${built} formatters for ${events.length} events`)
})

// A trial stopped because the pet refused the food pointed the vet at appendix E for the
// intake ratings even with no meals logged, when no appendix E is printed (release QA,
// 2026-10-02: 64 of 2,000 fuzzed reports, every one this path). Every appendix a sentence
// names must be one the document prints.
Deno.test('a refusal-stopped trial with no meals logged names no appendix that is not printed', () => {
  const trial = {
    id: 't1', foodItemId: null, startedAt: '2026-06-10', targetDurationDays: 56, status: 'abandoned',
    completedAt: null, endedAt: '2026-06-18', indication: 'gi', outcome: null, outcomeNotes: null,
    stoppedReason: 'refused', vetName: null, foodLabel: 'RC Hydrolyzed', primaryProtein: null, allowedFoods: [],
  } as unknown as ReportInput['dietTrials'][number]
  const snap = assembleReport(baseInput({
    events: [makeEvent({ type: 'vomit', occurredAt: '2026-06-20T14:00:00Z' })],
    dietTrials: [trial],
  }))
  const html = renderReport(snap)
  const text = plainText(html)
  const printed = new Set([...html.matchAll(/Appendix ([A-Z]) (?:&mdash;|—)/g)].map((m) => m[1]))
  // Non-vacuity: the refusal is on the page, and the fixture has no appendix E to point at.
  assert.ok(text.includes('clinical finding in its own right'), 'the refusal reads')
  assert.ok(!printed.has('E'), 'no meals logged, so no appendix E')
  for (const m of text.matchAll(/appendi(?:x|ces) ([A-Z])\b/gi)) {
    assert.ok(printed.has(m[1]), `a sentence names appendix ${m[1]}, which is not printed`)
  }
})

// ── EN-11 (Engines v3 PR-32, CUL-1141): the report's detection under engines_v3_en11 ──
// The first phase that reads ReportInput.engineFlags. A record with two vomits this week and
// none the week before: today the report prints a worsening flag (2 vs 0); under EN-11 ④'s
// card floor withholds it. Every other key, and a failed read, leaves the report as today.
function en11Input(on: string[], readOk = true): ReportInput {
  const events: ReportEventInput[] = []
  for (let d = 10; d <= 30; d++) {
    const date = `2026-06-${String(d).padStart(2, '0')}`
    for (const time of ['11:30:00', '22:15:00']) {
      events.push(makeEvent({
        // Fixed ids: makeEvent's counter would make two calls differ by id alone.
        id: `en11-meal-${date}-${time}`,
        type: 'meal',
        occurredAt: at(date, time),
        meal: {
          foodItemId: 'f-kibble', intakeRating: 'all' as never, quantity: null, foodType: 'meal', format: 'kibble' as never,
          primaryProtein: 'chicken', proteins: ['chicken'], ingredientsNotes: null, extractionConfidence: null,
          brand: 'Acme', productName: 'Chicken Kibble',
        },
      }))
    }
  }
  events.push(makeEvent({ id: 'en11-vomit-1', type: 'vomit', occurredAt: at('2026-06-28', '11:10:00') }))
  events.push(makeEvent({ id: 'en11-vomit-2', type: 'vomit', occurredAt: at('2026-06-30', '22:40:00') }))
  return baseInput({ events, engineFlags: { on: on as never, readOk } })
}
const worseningKinds = (input: ReportInput) =>
  assembleReport(input).safetyFlags.filter((f) => f.kind === 'symptom_worsening')

Deno.test('EN-11 — the report drops the 2-vs-0 worsening flag only under engines_v3_en11', () => {
  const off = assembleReport(en11Input([]))
  assert.equal(worseningKinds(en11Input([])).length, 1, 'premise: today the report flags 2 vs 0')
  assert.equal(worseningKinds(en11Input(['engines_v3_en11'])).length, 0)
  // Every other key, and a read that did not answer, is today's report exactly.
  for (const k of ['engines_v3_en0', 'engines_v3_en3', 'engines_v3_en4', 'engines_v3_en10']) {
    assert.deepEqual(assembleReport(en11Input([k])), off, k)
  }
  assert.deepEqual(assembleReport(en11Input([], false)), off, 'a failed read')
})

// ── CUL-1658 (FAB PR-29c) — the day a normal stool got its own shortcut, beside the stool counts ──
//
// The report reads PR-29's `capture_changes` row and, when the span between its two clocks reaches
// into the window, carries a disclosure on `stool.normalShortcut` for the strip's line. Fixtures
// are local-day honest (B-514): TZ is America/New_York, and the instants that matter are chosen so
// their UTC day and their local day differ.

const STOOL_FIXTURE = [
  makeEvent({ id: 'sn1', type: 'stool_normal', occurredAt: at('2026-05-02') }),
  makeEvent({ id: 'sn2', type: 'stool_normal', occurredAt: at('2026-06-20') }),
  makeEvent({ id: 'sn3', type: 'stool_normal', occurredAt: at('2026-06-21') }),
  makeEvent({ id: 'sl1', type: 'diarrhea', occurredAt: at('2026-05-03') }),
]

function splitRow(firstSeenAt: string, createdAt = firstSeenAt, changeKey = FAB_STOOL_SPLIT_KEY) {
  return { changeKey, firstSeenAt, createdAt }
}

function stoolWith(captureChanges?: ReturnType<typeof splitRow>[] | 'unreadable') {
  return assembleReport(baseInput({ events: STOOL_FIXTURE, ...(captureChanges ? { captureChanges } : {}) }))
}

Deno.test('normal shortcut: a change inside the window is carried, and NOTHING else in the snapshot moves', () => {
  const without = stoolWith()
  // 03:30Z on Jun 11 is Jun 10 in New York: the UTC and local days differ on purpose.
  const withRow = stoolWith([splitRow('2026-06-11T03:30:00.000Z')])
  assert.equal(without.stool!.normalShortcut, null)
  const ns = withRow.stool!.normalShortcut
  assert.ok(ns && ns.kind === 'on' && ns.split)
  assert.equal(ns.at, '2026-06-11T03:30:00.000Z')
  // Ruling 1a — the split is the strip's own population on each side of the LOCAL day (Jun 10):
  // May 2 normal + May 3 loose before; Jun 20 + Jun 21 normal from. Before + from = the totals,
  // and the two periods' days tile the window exactly.
  assert.deepEqual(ns.split.before, { ...ns.split.before, normal: 1, loose: 1, loggedDays: 2 })
  assert.deepEqual(ns.split.from, { ...ns.split.from, normal: 2, loose: 0, loggedDays: 2 })
  assert.equal(ns.split.before.days + ns.split.from.days, withRow.scope.windowDays)
  assert.equal(ns.split.before.normal + ns.split.from.normal, withRow.stool!.normalCount)
  assert.equal(ns.split.before.loose + ns.split.from.loose, withRow.stool!.looseCount)
  // The line discloses, it never adjusts: the whole snapshot is identical bar the one field.
  assert.deepEqual({ ...withRow, stool: { ...withRow.stool!, normalShortcut: null } }, without)
  assert.equal(withRow.stool!.normalCount, 3)
  assert.equal(withRow.stool!.looseCount, 1)
})

Deno.test('normal shortcut: before the window, after it, no row, another key ⇒ no disclosure', () => {
  const scope = stoolWith().scope
  assert.ok(scope.startDate < '2026-06-11' && scope.endDate > '2026-06-11', 'fixture sanity: Jun 11 is inside the window')
  assert.equal(stoolWith([splitRow('2025-12-01T15:00:00.000Z')]).stool!.normalShortcut, null, 'before (both clocks), over 180 days before the window end: nothing')
  assert.equal(stoolWith([splitRow('2026-07-05T15:00:00.000Z')]).stool!.normalShortcut, null, 'after (both clocks): no window day had it')
  assert.equal(stoolWith([]).stool!.normalShortcut, null, 'no row')
  assert.equal(stoolWith([splitRow('2026-06-11T15:00:00.000Z', '2026-06-11T15:00:00.000Z', 'some_other_change')]).stool!.normalShortcut, null, 'only the stool split speaks to the stool strip')
})

Deno.test('normal shortcut: the window bounds are LOCAL days, both inclusive', () => {
  const { startDate, endDate } = stoolWith().scope
  const scope = { startDate, endDate }
  // Local 00:30 on the first day (04:30Z in EDT) is in; local 23:30 the day before (03:30Z on the
  // first day, which a UTC-day reader would wrongly let in) is out.
  assert.equal(normalShortcutDisclosure([splitRow(`${startDate}T04:30:00.000Z`)], scope, TZ)?.kind, 'on', 'first local day ⇒ disclosed')
  assert.equal(normalShortcutDisclosure([splitRow(`${startDate}T03:30:00.000Z`)], scope, TZ)?.kind, 'since', 'the local day before ⇒ the before-the-window arm (ruling 2a), never the in-window one')
  // Local 23:30 on the last day is 03:30Z the next UTC day: still in. Local 00:30 the day after is out.
  const nextUtc = new Date(Date.parse(`${endDate}T00:00:00.000Z`) + 86_400_000).toISOString().slice(0, 10)
  assert.equal(normalShortcutDisclosure([splitRow(`${nextUtc}T03:30:00.000Z`)], scope, TZ)?.kind, 'on', 'last local day ⇒ disclosed')
  assert.equal(normalShortcutDisclosure([splitRow(`${nextUtc}T04:30:00.000Z`)], scope, TZ), null, 'the local day after ⇒ not disclosed')
})

Deno.test('normal shortcut: the two clocks bound a SPAN, and any reach into the window discloses', () => {
  const scope = { startDate: '2026-09-10', endDate: '2026-10-09' }
  // Both clocks on one day ⇒ the day is known: `on`, and assembly may split there.
  assert.deepEqual(
    normalShortcutDisclosure([splitRow('2026-09-15T13:00:00.000Z', '2026-09-15T13:00:04+00:00')], scope, TZ),
    { kind: 'on', at: '2026-09-15T13:00:00.000Z', split: null },
  )
  // ROUND 2, M1 — the clocks disagree on the day (a phone 5 days slow, or an honest phone and a
  // late push: indistinguishable). Neither day is the day, so the span is named and NOT split.
  assert.deepEqual(
    normalShortcutDisclosure([splitRow('2026-09-15T15:00:00.000Z', '2026-09-20T15:00:00+00:00')], scope, TZ),
    { kind: 'between', from: '2026-09-15T15:00:00.000Z', to: '2026-09-20T15:00:00+00:00' },
  )
  // A late push past the window's end: still disclosed, as the span.
  assert.equal(
    normalShortcutDisclosure([splitRow('2026-09-15T15:00:00.000Z', '2026-10-20T15:00:00+00:00')], scope, TZ)?.kind,
    'between',
  )
  // A fast phone clock claims a day after the window; the server received it inside.
  assert.deepEqual(
    normalShortcutDisclosure([splitRow('2026-10-20T15:00:00.000Z', '2026-09-15T15:00:00+00:00')], scope, TZ),
    { kind: 'between', from: '2026-09-15T15:00:00+00:00', to: '2026-10-20T15:00:00.000Z' },
  )
  // ADVERSARIAL F2 — a phone a week SLOW dates a Sep 15 change Sep 8, before the window. The
  // earlier-clock rule alone hid the line here; the server's day keeps it, as "on or before".
  assert.deepEqual(
    normalShortcutDisclosure([splitRow('2026-09-08T15:00:00.000Z', '2026-09-15T15:00:00+00:00')], scope, TZ),
    { kind: 'by', at: '2026-09-15T15:00:00+00:00' },
  )
  // A slow clock AND a late push straddle the whole window: disclosed, with no date.
  assert.deepEqual(
    normalShortcutDisclosure([splitRow('2026-08-01T15:00:00.000Z', '2026-10-20T15:00:00+00:00')], scope, TZ),
    { kind: 'spans' },
  )
  // C-40: two spellings of one instant, which order the wrong way as text, are one instant.
  assert.ok('2026-09-15T04:00:00+00:00' < '2026-09-15T04:00:00.000Z', 'fixture sanity: the spellings differ as text')
  assert.equal(
    normalShortcutDisclosure([splitRow('2026-09-15T04:00:00.000Z', '2026-09-15T04:00:00+00:00')], scope, TZ)?.kind,
    'on',
  )
  // One unreadable clock falls back to the other; both unreadable ⇒ the change exists, its date does not.
  assert.deepEqual(
    normalShortcutDisclosure([splitRow('not a date', '2026-09-15T15:00:00Z')], scope, TZ),
    { kind: 'on', at: '2026-09-15T15:00:00Z', split: null },
  )
  assert.deepEqual(normalShortcutDisclosure([splitRow('not a date', 'nor this')], scope, TZ), { kind: 'unknown' })
})

Deno.test('normal shortcut: a FAILED read is unknown, never silence, and never the page-wide banner', () => {
  const snap = stoolWith('unreadable')
  assert.deepEqual(snap.stool!.normalShortcut, { kind: 'unknown' })
  assert.deepEqual(snap.incompletePulls, [], 'counts are complete; the banner would call them minimums')
})

Deno.test('normal shortcut: rendered beside the stool counts, dated in the owner\'s zone, only when it reaches the window', () => {
  const html = renderReport(stoolWith([splitRow('2026-06-11T03:30:00.000Z')]))
  const sec = plainText(html.slice(html.indexOf('<h2>Stool characteristics'), html.indexOf('<h2>Diet, feeding')))
  assert.match(sec, /Logging changed on Jun 10: the owner's app added a dedicated normal-stool entry/)
  // F1 + cold read round 2: both directions, and never the absolute claim that reassured.
  assert.match(sec, /a rise in loose stools is not explained by this change, but a fall may partly reflect borderline stools now logged as normal\./)
  assert.ok(!/does not affect|unaffected|one tap/.test(sec))
  // The line sits after the counts and before the owner-described clause.
  assert.ok(sec.indexOf('Loose / watery') < sec.indexOf('Logging changed') && sec.indexOf('Logging changed') < sec.indexOf('Owner-described'))
  const none = plainText(renderReport(stoolWith([splitRow('2025-12-01T15:00:00.000Z')])))
  assert.ok(!/Logging change|normal-stool entry/.test(none), 'a change over 180 days before the window end prints nothing')
  const unknown = plainText(renderReport(stoolWith('unreadable')))
  assert.match(unknown, /Logging change not checked:/)
  assert.ok(!/Partial record/.test(unknown))
})

Deno.test('normal shortcut: ruling 2a — wholly before the window ⇒ `since` for 180 days, then nothing', () => {
  const scope = { startDate: '2026-09-10', endDate: '2026-10-09' }
  // Server day Aug 1: the window ends 69 days later.
  assert.deepEqual(
    normalShortcutDisclosure([splitRow('2026-08-01T15:00:00.000Z', '2026-08-01T15:00:05+00:00')], scope, TZ),
    { kind: 'since', at: '2026-08-01T15:00:05+00:00', exact: true },
  )
  // The phone a week slow: the server's day is still named, as "by".
  assert.deepEqual(
    normalShortcutDisclosure([splitRow('2026-07-25T15:00:00.000Z', '2026-08-01T15:00:05+00:00')], scope, TZ),
    { kind: 'since', at: '2026-08-01T15:00:05+00:00', exact: false },
  )
  // The bound, derived from the shipped constant (C-34): end − server day = 180 ⇒ in; 181 ⇒ out.
  const dayBefore = (n: number) => new Date(Date.parse(`${scope.endDate}T15:00:00Z`) - n * 86_400_000).toISOString()
  assert.equal(normalShortcutDisclosure([splitRow(dayBefore(NORMAL_SHORTCUT_SINCE_DAYS))], scope, TZ)?.kind, 'since')
  assert.equal(normalShortcutDisclosure([splitRow(dayBefore(NORMAL_SHORTCUT_SINCE_DAYS + 1))], scope, TZ), null)
})

Deno.test('normal shortcut: ruling 1a — no split when the change is on the window\'s first day (no "before")', () => {
  const start = stoolWith().scope.startDate
  const snap = stoolWith([splitRow(`${start}T16:00:00.000Z`)])
  assert.deepEqual(snap.stool!.normalShortcut, { kind: 'on', at: `${start}T16:00:00.000Z`, split: null })
})

Deno.test('normal shortcut: round 2 M1 — clocks a few days apart inside the window ⇒ named span, never a split', () => {
  const snap = stoolWith([splitRow('2026-06-05T15:00:00.000Z', '2026-06-11T15:00:00+00:00')])
  assert.deepEqual(snap.stool!.normalShortcut, { kind: 'between', from: '2026-06-05T15:00:00.000Z', to: '2026-06-11T15:00:00+00:00' })
  const sec = plainText(renderReport(snap))
  assert.match(sec, /Logging changed between Jun 5 and Jun 11:/)
  assert.ok(!/Before Jun|From Jun/.test(sec), 'no split at an unconfirmed day')
})

// ── CUL-1978 / CUL-1979 — the facts the report needs to say what the record cannot show ─────

const OWNER: ReportInput['audience'] = { kind: 'owner', includeLookNotes: true }

Deno.test('CUL-1978 — the recent run counts back from the NEWEST rated meal, whatever order the rows arrive in', () => {
  const m = (iso: string, r: 'all' | 'some' | 'picked') => ({ occurredAt: iso, meal: { intakeRating: r } })
  // Shuffled on purpose: a run read off an unsorted list is a run of nothing.
  const rows = [m('2026-10-15T08:00:00Z', 'some'), m('2026-10-10T08:00:00Z', 'all'), m('2026-10-16T08:00:00Z', 'picked'), m('2026-10-14T08:00:00Z', 'all')]
  assert.equal(recentNotFullyEatenRun(rows), 2)
  assert.equal(recentNotFullyEatenRun([m('2026-10-16T08:00:00Z', 'all'), m('2026-10-15T08:00:00Z', 'some')]), 0, 'a finished newest meal ends the run at zero')
  assert.equal(recentNotFullyEatenRun([]), 0)
})

Deno.test('CUL-1979 — a food\'s protein source is the photo extractor\'s mark, nothing else', () => {
  assert.equal(proteinSourceOf({ proteins: 0.9 }), 'photo')
  assert.equal(proteinSourceOf({}), 'photo', 'an extraction that ran is a photo read, legible or not')
  assert.equal(proteinSourceOf(null), 'owner')
  assert.equal(proteinSourceOf(undefined), 'owner')
})

Deno.test('CUL-1979 — the window counts its foods by source, and each meal view and allowed food carries its own', () => {
  const photoMeal = proteinMeal({ occurredAt: at('2026-06-20'), foodItemId: 'fi-photo', foodType: 'meal', format: 'dry_kibble', primaryProtein: 'duck', proteins: ['duck'], extractionConfidence: { proteins: 0.9 }, intakeRating: 'all' })
  const typedMeal = proteinMeal({ occurredAt: at('2026-06-21'), foodItemId: 'fi-typed', foodType: 'meal', format: 'dry_kibble', primaryProtein: 'duck', proteins: ['duck'], intakeRating: 'all' })
  const snap = assembleReport(baseInput({ events: [photoMeal, typedMeal, { ...typedMeal, id: 'typed-again', occurredAt: at('2026-06-22') }] }))
  assert.deepEqual(snap.diet.proteinSources, { photo: 1, owner: 1 }, 'distinct foods, not feedings')
  // The demo record: two owner-entered foods, and the trial's allowed food says so too.
  const cooper = assembleReport({ ...cooperInput(), audience: OWNER })
  assert.deepEqual(cooper.diet.proteinSources, { photo: 0, owner: 2 })
  assert.ok(cooper.trial && cooper.trial.permittedFoods.length > 0)
  for (const f of cooper.trial!.permittedFoods) assert.equal(f.source, 'owner', f.label)
  assert.equal(cooper.diet.trial?.proteinSet.source, 'owner')
})

Deno.test('CUL-1978 — the demo record carries its Early beef association and its run of unfinished meals', () => {
  const snap = assembleReport({ ...cooperInput(), audience: OWNER })
  assert.equal(snap.correlation.established.length, 0, 'beef is not established on this record')
  const early = snap.correlation.early ?? []
  assert.equal(early.length, 1, 'and the Early finding is carried, not dropped')
  assert.equal(early[0].protein, 'beef')
  assert.equal(early[0].symptomType, 'vomit')
  assert.equal(early[0].caseExposed, 4)
  assert.equal(early[0].matchedPairs, 4)
  assert.equal(snap.diet.mealCompletion?.recentNotFullyEatenRun, 4, 'the last four rated meals were the dip')
  assert.equal(snap.diet.mealCompletion?.ratedMeals, 44)
})

Deno.test('CUL-1978 — the demo report, cold: every line the cold read flagged now says what the record cannot show', () => {
  // Tags become spaces in `plainText`; fold them so a sentence reads as the vet reads it.
  const p = plainText(renderReport(assembleReport({ ...cooperInput(), audience: OWNER }))).replace(/\s+/g, ' ').replace(/ ([;.,)\/])/g, '$1').replace(/([(\/]) /g, '$1')
  assert.ok(!/supports interpreting it/.test(p), 'coverage is not printed as validity over four beef feedings')
  assert.ok(/4 of 42 logged feedings did not match the trial diet/.test(p), 'the headline carries the breach')
  assert.ok(/The last 4 rated meals in a row were not fully eaten; 40 of 44 rated meals fully eaten over the window/.test(p))
  assert.ok(/Stool logged 2 times in 27 days — not enough to assess diarrhea\./.test(p) && !/Loose \/ watery ×0/.test(p))
  assert.ok(/None logged in this window — not checked with the owner\./.test(p))
  assert.ok(/No photo of any incident was read, so the automated blood and foreign-material check had nothing to look at/.test(p))
  assert.ok(/Not confirmed, an early signal short of the established threshold: Beef was in the 12 h before 4 of 4 vomiting episodes, vs 0 of 4 matched control windows; no food or protein reached that threshold over this window\. Not a negative result/.test(p))
  assert.ok(!/No single food\/protein reached/.test(p))
  assert.ok(/Entered by the owner, not read from a label photo/.test(p) && !/photo of the label/.test(p), 'two typed-in foods are never said to be photo-read')
})

// ── CUL-1995 / CUL-2001 / CUL-2003 — how thin and how late the symptom record is ─────────────
//
// Each instance is pinned twice: on the demo record (Cooper), whose cold read found all three,
// and on a synthetic record built to sit exactly on the rule's boundary, derived from the shipped
// constant (C-34). The default window here is the 90-day fallback, Apr 4 – Jul 2, 2026: weekly
// buckets from Apr 4, halves Apr 4 – May 18 and May 19 – Jul 2.

/** Text the way a vet reads it: tags as spaces, then the spaces before punctuation folded. */
function readAs(html: string): string {
  return plainText(html.replace(/&rarr;/g, '\u2192'))
    .replace(/ ([;.,)\/])/g, '$1')
    .replace(/([(\/]) /g, '$1')
    .replace(/(\d) \u2013 (\d)/g, '$1\u2013$2')
    .replace(/ -day/g, '-day')
}

/** 'YYYY-MM-DD' keys from `from` to `to`, inclusive. */
function dayKeys(from: string, to: string): string[] {
  const out: string[] = []
  for (let ms = Date.parse(`${from}T12:00:00Z`); ms <= Date.parse(`${to}T12:00:00Z`); ms += 86_400_000) {
    out.push(new Date(ms).toISOString().slice(0, 10))
  }
  return out
}

/** One unrated meal on each day — a logged day that holds no symptom. */
function mealsOn(keys: string[]): ReportEventInput[] {
  return keys.map((d) => mealEvent(d))
}

function cooperReport(seededLate = false): string {
  const inp = cooperInput()
  // Production's demo account: the seed stamps every row's created_at at seed time (CUL-2002),
  // which is exactly the back-filled record CUL-2001 is about.
  const events = seededLate ? inp.events.map((e) => ({ ...e, loggedAt: COOPER_NOW })) : inp.events
  return renderReport(assembleReport({ ...inp, events, audience: OWNER }))
}

/** The vomiting chart's alt text. */
function symptomAria(html: string): string {
  const m = /aria-label="Vomiting entries per week: ([^"]*)"/.exec(html)
  assert.ok(m, 'the report draws a vomiting chart')
  return m[1]
}

Deno.test('CUL-1995 — Cooper: the barely-logged pre-trial week is not read, and says how barely', () => {
  const html = cooperReport()
  assert.ok(symptomAria(html).startsWith(`not read (2 of 7 days logged), 1, 2, 1`), symptomAria(html))
  assert.ok(/>2\/7 d<\/text>/.test(html), 'the column carries its logged days')
  assert.ok(/under 4 days logged that week: not read as a week without entries/.test(readAs(html)))
})

Deno.test('CUL-1995 — a week prints 0 only from the floor up', () => {
  const run = (thinDays: number): string => {
    idSeq = 0
    const events = [
      ...mealsOn(dayKeys('2026-04-04', '2026-04-04').concat(dayKeys('2026-04-05', '2026-04-10').slice(0, thinDays - 1))),
      ...mealsOn(dayKeys('2026-04-11', '2026-07-02')),
      makeEvent({ type: 'vomit', occurredAt: at('2026-06-01') }),
    ]
    return symptomAria(renderReport(assembleReport(baseInput({ events }))))
  }
  const below = run(SYMPTOM_WEEK_MIN_LOGGED_DAYS - 1)
  assert.ok(below.startsWith(`not read (${SYMPTOM_WEEK_MIN_LOGGED_DAYS - 1} of 7 days logged), 0,`), below)
  const atFloor = run(SYMPTOM_WEEK_MIN_LOGGED_DAYS)
  assert.ok(atFloor.startsWith('0, 0,'), atFloor)
})

Deno.test('CUL-1995 — Cooper: the rise keeps its numbers and names the thin week under it', () => {
  const p = readAs(cooperReport())
  assert.ok(/first 13 d 8 logged 1 → last 13 d 3/.test(p), 'a rise is never hidden')
  assert.ok(/the first half includes Sep 20 – Sep 26, which had a log on 2 of 7 days/.test(p))
})

Deno.test('CUL-1995 — a FALL across an under-logged week is not compared, in the panel and on the tile', () => {
  const run = (lateWeekDays: number): string => {
    idSeq = 0
    // May 23 – May 29 (the eighth weekly bucket) is the thin week, inside the later half.
    const events = [
      ...mealsOn(dayKeys('2026-04-04', '2026-05-22')),
      ...mealsOn(dayKeys('2026-05-23', '2026-05-29').slice(0, lateWeekDays)),
      ...mealsOn(dayKeys('2026-05-30', '2026-07-02')),
      ...['2026-04-08', '2026-04-20', '2026-05-02', '2026-05-12'].map((d) => makeEvent({ type: 'vomit', occurredAt: at(d) })),
      makeEvent({ type: 'vomit', occurredAt: at('2026-06-20') }),
    ]
    return readAs(renderReport(assembleReport(baseInput({ events }))))
  }
  const thin = run(SYMPTOM_WEEK_MIN_LOGGED_DAYS - 1)
  assert.ok(/first 45 d vs last 45 d not compared/.test(thin), 'the panel withholds the pair')
  assert.ok(/May 23 – May 29 had a log on 3 of 7 days — a fall across such a week may be less logging, not fewer entries/.test(thin))
  assert.ok(!/first 45 d \d* ?(logged )?4 → last/.test(thin), 'and prints no 4 → 1')
  assert.ok(/not compared Entries, first vs last half/.test(thin), 'the page-1 tile withholds it too')
  // The mutation: the same record with that week logged on the floor's days compares again.
  const full = run(SYMPTOM_WEEK_MIN_LOGGED_DAYS)
  assert.ok(/first 45 d 4 → last 45 d \d+ logged 1/.test(full), full.slice(full.indexOf('first 45'), full.indexOf('first 45') + 60))
  assert.ok(!/not compared/.test(full))
})

Deno.test('CUL-2001 — Cooper as production seeds it: page 1 says how late the vomiting was logged', () => {
  const p = readAs(cooperReport(true))
  assert.ok(
    /All 4 vomiting entries were entered together on Oct 16 3–16 days after the time given for them\. They were recalled, not recorded as they happened, so the counts on this page may miss episodes, and the dates and times may be off\./.test(p),
    p.slice(p.indexOf('All 4'), p.indexOf('All 4') + 260),
  )
  assert.ok(/4 of 4 logged 3–16 d after the time given/.test(p), 'and the chart panel carries it')
  assert.ok(p.indexOf('All 4 vomiting entries were entered') < p.indexOf('At a glance'), 'on page 1, before the tiles')
  // The fixture as CI pins it logs every row as it happens: silent, never "all logged on time".
  const prompt = readAs(cooperReport(false))
  assert.ok(!/after the time given/.test(prompt) && !/on time/.test(prompt))
})

Deno.test('CUL-2001 — late is a day or more, and a bout logged promptly once is not late', () => {
  const run = (rows: Array<{ occurredAt: string; loggedAt: string }>): string => {
    idSeq = 0
    const events = [...mealsOn(dayKeys('2026-04-04', '2026-07-02')), ...rows.map((r) => makeEvent({ type: 'vomit', ...r }))]
    return readAs(renderReport(assembleReport(baseInput({ events }))))
  }
  const o = at('2026-06-01')
  const plus = (h: number): string => new Date(Date.parse(o) + h * 3_600_000).toISOString()
  assert.ok(!/after the time given/.test(run([{ occurredAt: o, loggedAt: plus(LATE_LOG_MIN_HOURS - 1) }])))
  assert.ok(/1 of 1 vomiting entry was entered 1 day after the time given for it\. It was recalled/.test(run([{ occurredAt: o, loggedAt: plus(LATE_LOG_MIN_HOURS) }])))
  // One bout, two rows: logged a week late once and promptly once — the record caught it. Both
  // row orders, so neither the bout's first nor its last row alone can stand in for the bout.
  assert.ok(!/after the time given/.test(run([{ occurredAt: o, loggedAt: plus(24 * 7) }, { occurredAt: o, loggedAt: plus(1) }])))
  assert.ok(!/after the time given/.test(run([{ occurredAt: o, loggedAt: plus(1) }, { occurredAt: o, loggedAt: plus(24 * 7) }])))
  // Part of the record late: "Those were", and the clause counts only the late ones.
  assert.ok(
    /1 of 2 vomiting entries were entered 7 days after the time given for it\. That one was recalled, not recorded as it happened/.test(
      run([{ occurredAt: o, loggedAt: plus(24 * 7) }, { occurredAt: at('2026-06-10'), loggedAt: at('2026-06-10') }]),
    ),
  )
})

Deno.test('CUL-2003 — Cooper: the band names the checks that ran and did not trigger, with what they saw, never as a clearance', () => {
  const p = readAs(cooperReport(true))
  const band = p.slice(p.indexOf('Safety — flags for review'), p.indexOf('Tracking Venison'))
  const fl = chronicityFloorsFor('vomit', 'dog', DEFAULT_CONFIG.chronicity)
  assert.ok(
    band.includes(
      `Not triggered Ran and did not trigger, which does not rule these out: ongoing vomiting (4 episodes in 22 logged days of this 27-day report, all the check could see; it triggers at ${fl.minEpisodes} or more episodes over ${fl.minSpanDays / 7} or more weeks, in ${fl.minActiveWeeks} separate weeks, the latest within ${fl.ongoingRecencyDays} days); vomiting getting worse (it triggers at ${DEFAULT_CONFIG.reflection.worseningMinEpisodes} or more in the 7 days from 15:00 on Oct 9 to 15:00 on Oct 16, and more, or on more days (counted in UTC), than the 7 days from 15:00 on Oct 2 to 15:00 on Oct 9). Vomiting entries were logged late, so these checks may have counted fewer than happened.`,
    ),
    band,
  )
  assert.ok(!/Checked/.test(band), 'never a CHECKED tag a vet reads as "checked, OK"')
})

Deno.test('CUL-2003 — with no flag, the checks still show where the band sits, and say what could not be checked', () => {
  idSeq = 0
  // Logging stops Jun 15, so the last two weeks cannot be compared.
  const events = [
    ...mealsOn(dayKeys('2026-04-04', '2026-06-15')),
    ...['2026-05-20', '2026-06-01'].map((d) => makeEvent({ type: 'vomit', occurredAt: at(d) })),
  ]
  const snap = assembleReport(baseInput({ events }))
  assert.equal(snap.safetyFlags.length, 0)
  const p = readAs(renderReport(snap))
  assert.ok(!/Safety — flags for review/.test(p), 'still no band and no all-clear (§5.3)')
  assert.ok(!/No safety flag/.test(p), 'and no statement of none: the band shows only what this report renders')
  assert.ok(/Ran and did not trigger, which does not rule these out: ongoing vomiting \(2 episodes in 40 logged days of the last 8 weeks; no event of any kind logged after Jun 15 \(the last 17 days\); it triggers at/.test(p), p.slice(p.indexOf('Ran and'), p.indexOf('Ran and') + 300))
  assert.ok(
    /Vomiting getting worse: not checked, too few days logged to compare, counted in UTC \(0 of the 7 days from 08:00 on Jun 25 to 08:00 on Jul 2 logged, 0 of the 7 days from 08:00 on Jun 18 to 08:00 on Jun 25; it needs 3 logged days in each\)\./.test(p),
  )
  // The mutation: a record with no symptom in it has no check to name.
  idSeq = 0
  const quiet = readAs(renderReport(assembleReport(baseInput({ events: mealsOn(dayKeys('2026-04-04', '2026-07-02')) }))))
  assert.ok(!/did not trigger/.test(quiet))
})

Deno.test('CUL-2003 — a check that DID flag is never also listed as not flagging', () => {
  idSeq = 0
  // Eight vomits across five weeks, the last two days ago, on a fully logged record: ongoing fires.
  const vomits = ['2026-05-20', '2026-05-24', '2026-05-29', '2026-06-04', '2026-06-10', '2026-06-17', '2026-06-24', '2026-06-30']
  const events = [...mealsOn(dayKeys('2026-04-04', '2026-07-02')), ...vomits.map((d) => makeEvent({ type: 'vomit', occurredAt: at(d) }))]
  const snap = assembleReport(baseInput({ events }))
  assert.ok(snap.safetyFlags.some((f) => f.kind === 'chronicity'), 'the fixture fires the ongoing flag')
  const p = readAs(renderReport(snap))
  assert.ok(!/ongoing vomiting \(\d+ episodes/.test(p), 'the fired check is not named as quiet')
  assert.ok(!/vomiting getting worse/i.test(p.slice(p.indexOf('Not triggered'))), 'nor the getting-worse check it absorbs')
})

// ── Adversarial pass 1 (CUL-2003): each break, pinned on the record that produced it ─────────

// The record CUL-2003 adv 1 pinned the stopgap line on: ongoing, rising vomiting (4 this week, 1
// the week before) and loose stool going from 0 to 3. Vomiting is the steepest rise and its card
// folds into the ongoing flag.
const foldedVomitDog = (extra: ReturnType<typeof makeEvent>[] = []) => {
  idSeq = 0
  const vomits = ['2026-05-20', '2026-05-27', '2026-06-03', '2026-06-10', '2026-06-17', '2026-06-26', '2026-06-28', '2026-06-30', '2026-07-01']
  return assembleReport(
    baseInput({
      events: [
        ...mealsOn(dayKeys('2026-04-04', '2026-07-02')),
        ...vomits.map((d) => makeEvent({ type: 'vomit', occurredAt: at(d) })),
        ...['2026-06-27', '2026-06-29', '2026-07-01'].map((d) => makeEvent({ type: 'diarrhea', occurredAt: at(d, '20:00:00') })),
        ...extra,
      ],
    }),
  )
}

Deno.test('CUL-2022 — a rise behind a card folded into an ongoing flag is flagged itself, never "did not trigger"', () => {
  const snap = foldedVomitDog()
  assert.ok(snap.safetyFlags.some((f) => f.kind === 'chronicity' && f.symptomType === 'vomit'))
  const worse = snap.safetyFlags.filter((f) => f.kind === 'symptom_worsening')
  assert.deepEqual(worse.map((f) => 'symptomType' in f && f.symptomType), ['diarrhea'], 'the loose-stool rise takes the one card')
  const p = readAs(renderReport(snap))
  assert.ok(/Rising frequency\. Loose stool rose from 0 episodes in the prior 7 days to 3 in the recent 7 days\./.test(p), p.slice(p.indexOf('Safety'), p.indexOf('Safety') + 1500))
  assert.ok(!/Loose stool getting worse: not assessed on its own/.test(p), 'the stopgap line no longer stands in for the flag')
  assert.ok(!/loose stool getting worse \(it triggers/.test(p))
})

Deno.test('CUL-2022 — the stopgap line stays where it is true: a third symptom behind the one card', () => {
  const snap = foldedVomitDog([makeEvent({ type: 'itch', occurredAt: at('2026-06-30', '09:00:00') })])
  const itch = snap.safetyChecks.find((c) => c.kind === 'worsening' && c.symptomType === 'itch')
  assert.ok(itch && itch.kind === 'worsening' && itch.state === 'not_separate', JSON.stringify(itch))
  const p = readAs(renderReport(snap))
  assert.ok(/getting worse: not assessed on its own, because the check reports only the steepest rise\./.test(p))
})

Deno.test('CUL-2022 — when only the ongoing symptom rose, the others were assessed, so "not assessed on its own" would be false', () => {
  idSeq = 0
  const vomits = ['2026-05-20', '2026-05-27', '2026-06-03', '2026-06-10', '2026-06-17', '2026-06-26', '2026-06-28', '2026-06-30', '2026-07-01']
  const events = [
    ...mealsOn(dayKeys('2026-04-04', '2026-07-02')),
    ...vomits.map((d) => makeEvent({ type: 'vomit', occurredAt: at(d) })),
    // Flat: one the week before, one this week.
    ...['2026-06-20', '2026-06-29'].map((d) => makeEvent({ type: 'diarrhea', occurredAt: at(d, '20:00:00') })),
  ]
  const snap = assembleReport(baseInput({ events }))
  assert.ok(snap.safetyFlags.some((f) => f.kind === 'chronicity' && f.symptomType === 'vomit'))
  assert.ok(!snap.safetyFlags.some((f) => f.kind === 'symptom_worsening'))
  const c = snap.safetyChecks.find((x) => x.kind === 'worsening' && x.symptomType === 'diarrhea')
  assert.ok(c && c.kind === 'worsening' && c.state !== 'not_separate', JSON.stringify(c))
  assert.ok(!/not assessed on its own/.test(readAs(renderReport(snap))))
})

Deno.test('CUL-2003 adv 2 — a course the engine could not measure is "not checked", never "did not trigger"', () => {
  idSeq = 0
  // No meals: the only logged days are the vomits. Six episodes over 29 days, in four separate
  // weeks, the latest two days ago — every printed floor met — but the first half of the span
  // holds two logged days, under the engine's logging gate, so it never measured the course.
  const events = ['2026-06-01', '2026-06-08', '2026-06-22', '2026-06-25', '2026-06-28', '2026-06-30'].map((d) => makeEvent({ type: 'vomit', occurredAt: at(d) }))
  const snap = assembleReport(baseInput({ events }))
  assert.ok(!snap.safetyFlags.some((f) => f.kind === 'chronicity'), 'the engine withheld it on its logging gate')
  const c = snap.safetyChecks.find((x) => x.kind === 'ongoing')
  assert.ok(c && c.kind === 'ongoing' && c.state === 'too_few_days', JSON.stringify(c))
  const p = readAs(renderReport(snap))
  assert.ok(/Ongoing vomiting: not checked, too few episodes or logged days to measure a course \(6 episodes in 6 logged days of the last 8 weeks; no event of any kind logged after Jun 30 \(the last 2 days\)\)\./.test(p))
  assert.ok(!/ongoing vomiting \(6 episodes/.test(p))
  // The mutation: the same six with a third first-half day logged are measured, and fire.
  idSeq = 0
  const measured = assembleReport(baseInput({ events: [...events, mealEvent('2026-06-05')] }))
  assert.ok(measured.safetyFlags.some((f) => f.kind === 'chronicity'))
})

Deno.test('CUL-2003 adv 3 — the count printed is the one inside the check\'s lookback, so a 90-day chart cannot contradict it', () => {
  idSeq = 0
  // Nine in the window, four inside the engine's 8-week lookback (from May 7).
  const vomits = ['2026-04-08', '2026-04-15', '2026-04-22', '2026-04-29', '2026-05-05', '2026-05-24', '2026-06-10', '2026-06-22', '2026-06-30']
  const events = [...mealsOn(dayKeys('2026-04-04', '2026-07-02')), ...vomits.map((d) => makeEvent({ type: 'vomit', occurredAt: at(d) }))]
  const snap = assembleReport(baseInput({ events }))
  assert.ok(!snap.safetyFlags.some((f) => f.kind === 'chronicity'), 'nine in the window, under six inside the lookback: silent')
  const p = readAs(renderReport(snap))
  const c = snap.safetyChecks.find((x) => x.kind === 'ongoing')!
  assert.ok(c.kind === 'ongoing' && c.episodes === 4, JSON.stringify(c))
  assert.ok(new RegExp(`ongoing vomiting \\(${c.episodes} episodes in 56 logged days of the last 8 weeks;`).test(p), p.slice(p.indexOf('Ran and'), p.indexOf('Ran and') + 200))
})

Deno.test('CUL-2003 adv 4 — under EN-11 a rise under the card floor says so, never a bare "did not trigger"', () => {
  idSeq = 0
  const events = [...mealsOn(dayKeys('2026-04-04', '2026-07-02')), ...['2026-06-28', '2026-07-01'].map((d) => makeEvent({ type: 'vomit', occurredAt: at(d) }))]
  const p = readAs(renderReport(assembleReport(baseInput({ events, engineFlags: { on: ['engines_v3_en11'], readOk: true } }))))
  assert.ok(/Vomiting getting worse: did not trigger, but a sign on this record rose over the 7 days from 08:00 on Jun 25 to 08:00 on Jul 2 below the 3 the flag needs\./.test(p), p.slice(p.indexOf('Vomiting getting'), p.indexOf('Vomiting getting') + 300))
  // The mutation: flag off, the same rise is a worsening flag.
  idSeq = 0
  const off = assembleReport(baseInput({ events: [...mealsOn(dayKeys('2026-04-04', '2026-07-02')), ...['2026-06-28', '2026-07-01'].map((d) => makeEvent({ type: 'vomit', occurredAt: at(d) }))] }))
  assert.ok(off.safetyFlags.some((f) => f.kind === 'symptom_worsening'))
})

Deno.test('CUL-2348 — a record that began four days ago names its four logged days, never eight weeks of watching', () => {
  idSeq = 0
  // Juniper: a new account on the 90-day fallback, two vomits in four logged days.
  const events = [
    ...mealsOn(dayKeys('2026-06-28', '2026-07-01')),
    ...['2026-06-29', '2026-07-01'].map((d) => makeEvent({ type: 'vomit', occurredAt: at(d) })),
  ]
  const snap = assembleReport(baseInput({ events }))
  assert.equal(snap.scope.windowDays, 90)
  const c = snap.safetyChecks.find((x) => x.kind === 'ongoing')
  assert.ok(c && c.kind === 'ongoing' && c.loggedDays === 4 && c.loggedDays === snap.atAGlance.loggedDays, JSON.stringify(c))
  const p = readAs(renderReport(snap))
  assert.ok(/\(2 episodes in 4 logged days of the last 8 weeks[;)]/.test(p), p.slice(p.indexOf('vomiting ('), p.indexOf('vomiting (') + 200))
  assert.ok(!/2 episodes in the last 8 weeks/.test(p), 'the bare eight-week count is gone')
})

Deno.test('CUL-2348 — the getting-worse windows end on the report date, and say so, so "2 of the 7 before" reconciles', () => {
  idSeq = 0
  // Mira: logged every day Jun 1 to Jun 19, the report run Jul 2 at noon. The windows run back from
  // the report's now in 24h steps: Jun 25 to Jul 2 holds nothing, Jun 18 noon to Jun 25 noon holds
  // Jun 18 and Jun 19. Counted from the record's last day it would have read as one.
  const events = [
    ...mealsOn(dayKeys('2026-06-01', '2026-06-19')).map((e) => ({ ...e, occurredAt: e.occurredAt.replace('T12:00:00', 'T14:00:00') })),
    ...['2026-06-05', '2026-06-12'].map((d) => makeEvent({ type: 'vomit', occurredAt: at(d) })),
  ]
  const snap = assembleReport(baseInput({ events }))
  const w = snap.safetyChecks.find((x) => x.kind === 'worsening')
  assert.ok(w && w.kind === 'worsening' && w.state === 'too_few_days', JSON.stringify(w))
  assert.equal(w.endDate, '2026-07-02')
  assert.equal(w.priorEndDate, '2026-06-25')
  assert.equal(w.priorLoggingDays, 2)
  const p = readAs(renderReport(snap))
  assert.ok(
    p.includes('Vomiting getting worse: not checked, too few days logged to compare, counted in UTC (0 of the 7 days from 08:00 on Jun 25 to 08:00 on Jul 2 logged, 2 of the 7 days from 08:00 on Jun 18 to 08:00 on Jun 25; it needs 3 logged days in each).'),
    p.slice(p.indexOf('Vomiting getting'), p.indexOf('Vomiting getting') + 300),
  )
  // The unit is days: never the bare "0 of the last 7" a vet reads as "no vomiting last week".
  assert.ok(!/0 of the last 7,/.test(p))
})

Deno.test('CUL-2348 — the logged days never exceed the span the check saw', () => {
  idSeq = 0
  // A meal every afternoon and one this morning: the 56 × 24h lookback from noon touches 57 days.
  const events = [
    ...dayKeys('2026-04-04', '2026-07-01').map((d) => makeEvent({ type: 'meal', occurredAt: at(d, '13:00:00') })),
    makeEvent({ type: 'meal', occurredAt: at('2026-07-02', '08:00:00') }),
    ...['2026-06-10', '2026-06-30'].map((d) => makeEvent({ type: 'vomit', occurredAt: at(d) })),
  ]
  const snap = assembleReport(baseInput({ events }))
  const c = snap.safetyChecks.find((x) => x.kind === 'ongoing')
  assert.ok(c && c.kind === 'ongoing' && c.loggedDays === 56, JSON.stringify(c))
  assert.ok(/episodes in 56 logged days of the last 8 weeks/.test(readAs(renderReport(snap))))
})

Deno.test('CUL-2348 adv 1 — a DST fall-back inside a short window never prints an episode on no logged day', () => {
  idSeq = 0
  // New York, a custom window Oct 20 – Nov 12 run Nov 20: 24 × 24h back from Nov 12's last instant
  // lands an hour into Oct 20, past a 00:30 vomit the engine still counts.
  const snap = assembleReport(
    baseInput({
      now: '2026-11-20T17:00:00Z',
      timezone: 'America/New_York',
      requestedWindow: { startDate: '2026-10-20', endDate: '2026-11-12' },
      events: [makeEvent({ type: 'vomit', occurredAt: '2026-10-20T04:30:00Z' })],
    }),
  )
  const c = snap.safetyChecks.find((x) => x.kind === 'ongoing')
  assert.ok(c && c.kind === 'ongoing' && c.episodes === 1 && c.loggedDays === 1, JSON.stringify(c))
  assert.ok(!/in 0 logged days/.test(readAs(renderReport(snap))))
})

Deno.test('CUL-2368 / CUL-2439 — a calendar-week rise fires the check, never "did not trigger"', () => {
  idSeq = 0
  // The issue's counterexample eleven: meals daily; vomits Jun 18 15:00 EDT, then Jun 22, 24, 27, 29
  // and Jul 1; run Jul 2 08:00 EDT. The 7 × 24h weeks take in the Jun 18 afternoon vomit and compare
  // 3 vs 3. By calendar days (Jun 26–Jul 2 vs Jun 19–25) it rises 3 vs 2, which meets the printed
  // rule. Until CUL-2439 the check did not fire and the band printed it under "Ran and did not
  // trigger"; the engine now reads the owner's calendar weeks too, so it fires on the calendar count.
  const events = [
    ...mealsOn(dayKeys('2026-04-04', '2026-07-02')),
    makeEvent({ type: 'vomit', occurredAt: '2026-06-18T19:00:00Z' }),
    ...['2026-06-22', '2026-06-24', '2026-06-27', '2026-06-29', '2026-07-01'].map((d) => makeEvent({ type: 'vomit', occurredAt: at(d) })),
  ]
  const snap = assembleReport(baseInput({ events }))
  const flag = snap.safetyFlags.find((f) => f.kind === 'symptom_worsening')
  assert.ok(flag && flag.kind === 'symptom_worsening', 'the engine fires on the calendar weeks')
  assert.deepEqual([flag.symptomType, flag.currentCount, flag.priorCount], ['vomit', 3, 2], 'the card carries the calendar count')
  assert.ok(!snap.safetyChecks.some((x) => x.kind === 'worsening' && x.symptomType === 'vomit'), JSON.stringify(snap.safetyChecks))
  const p = readAs(renderReport(snap))
  assert.ok(!/vomiting getting worse \(it triggers at/.test(p), 'never listed under "did not trigger"')
})

Deno.test('CUL-2368 — a week across a clock change names its own start and end hours', () => {
  idSeq = 0
  // New York, run Nov 3 08:00 EST (13:00Z): the prior week ends 7 × 24h earlier, Oct 27 13:00Z,
  // which is 09:00 EDT. "08:00" on both would misplace the prior week by an hour.
  const events = [
    // Logging stops Oct 26, so the recent week cannot be compared and the sentence names both ends.
    ...mealsOn(dayKeys('2026-08-10', '2026-10-26')),
    makeEvent({ type: 'vomit', occurredAt: '2026-10-25T16:00:00Z' }),
  ]
  const snap = assembleReport(baseInput({ now: '2026-11-03T13:00:00Z', events }))
  const w = snap.safetyChecks.find((x) => x.kind === 'worsening')
  assert.ok(w && w.kind === 'worsening' && w.state === 'too_few_days', JSON.stringify(snap.safetyChecks))
  assert.equal(w.priorEndIso, '2026-10-27T13:00:00.000Z')
  const p = readAs(renderReport(snap))
  const s = p.slice(p.indexOf('getting worse'), p.indexOf('getting worse') + 400)
  assert.ok(s.includes('(0 of the 7 days from 09:00 on Oct 27 to 08:00 on Nov 3 logged, 6 of the 7 days from 09:00 on Oct 20 to 09:00 on Oct 27;'), s)
})

Deno.test('CUL-2368 adv 1 — across a fall-back, the not-triggered week names the start the engine measured from', () => {
  idSeq = 0
  // Run Nov 5 08:00 EST (13:00Z). The engine's current week starts Oct 29 13:00Z, which is 09:00
  // EDT, so an 08:30 EDT vomit that morning is in its PRIOR week: 2 now vs 3 before, no fire. Named
  // by its end alone ("to 08:00 on Nov 5 … the 7 days before that") a vet counting back to 08:00
  // Oct 29 reads 3 vs 2 under "did not trigger"; the start must be printed.
  const events = [
    ...mealsOn(dayKeys('2026-08-10', '2026-11-05')),
    ...['2026-10-24', '2026-10-26'].map((d) => makeEvent({ type: 'vomit', occurredAt: at(d) })),
    makeEvent({ type: 'vomit', occurredAt: '2026-10-29T12:30:00Z' }),
    ...['2026-11-01', '2026-11-03'].map((d) => makeEvent({ type: 'vomit', occurredAt: at(d) })),
  ]
  const snap = assembleReport(baseInput({ now: '2026-11-05T13:00:00Z', events }))
  assert.ok(!snap.safetyFlags.some((f) => f.kind === 'symptom_worsening'), 'the engine compares 2 vs 3 and does not fire')
  const p = readAs(renderReport(snap))
  assert.ok(
    p.includes(
      'in the 7 days from 09:00 on Oct 29 to 08:00 on Nov 5, and more, or on more days (counted in UTC), than the 7 days from 09:00 on Oct 22 to 09:00 on Oct 29',
    ),
    p.slice(p.indexOf('vomiting getting worse'), p.indexOf('vomiting getting worse') + 300),
  )
})

Deno.test('CUL-2348 adv 1 — a 7 × 24h week touching 8 days never prints "8 of the 7 days"', () => {
  idSeq = 0
  const events = [
    ...dayKeys('2026-06-25', '2026-07-01').map((d) => ({ ...mealEvent(d), occurredAt: at(d, '13:00:00') })),
    { ...mealEvent('2026-07-02'), occurredAt: at('2026-07-02', '09:00:00') },
    makeEvent({ type: 'vomit', occurredAt: at('2026-06-30') }),
  ]
  const snap = assembleReport(baseInput({ events }))
  const w = snap.safetyChecks.find((x) => x.kind === 'worsening')
  assert.ok(w && w.kind === 'worsening' && w.state === 'too_few_days' && w.currentLoggingDays === 7, JSON.stringify(w))
  const p = readAs(renderReport(snap))
  assert.ok(p.includes('(7 of the 7 days from 08:00 on Jun 25 to 08:00 on Jul 2 logged, 0 of the 7 days from 08:00 on Jun 18 to 08:00 on Jun 25;'), p.slice(p.indexOf('Vomiting getting'), p.indexOf('Vomiting getting') + 300))
})

Deno.test('CUL-2003 adv 5 — a report window shorter than the span floor cannot claim the ongoing check ran', () => {
  idSeq = 0
  const events = [...mealsOn(dayKeys('2026-06-19', '2026-07-02')), makeEvent({ type: 'vomit', occurredAt: at('2026-06-25') })]
  const snap = assembleReport(baseInput({ events, vetVisits: [{ visitedAt: '2026-06-19', clinicName: null, vetName: null, reason: null }] }))
  assert.equal(snap.scope.windowDays, 14)
  const p = readAs(renderReport(snap))
  assert.ok(/Ongoing vomiting: not checked, because this 14-day report is shorter than the 3 weeks the check needs\./.test(p))
  assert.ok(!/ongoing vomiting \(\d+ episodes/.test(p))
})

Deno.test('CUL-1995 adv 6 — a fully logged part-week tail does not withhold a fall for ever', () => {
  idSeq = 0
  const events = [
    ...mealsOn(dayKeys('2026-06-03', '2026-07-02')),
    ...['2026-06-04', '2026-06-07', '2026-06-10', '2026-06-13'].map((d) => makeEvent({ type: 'vomit', occurredAt: at(d) })),
    makeEvent({ type: 'vomit', occurredAt: at('2026-06-28') }),
  ]
  const snap = assembleReport(baseInput({ events, vetVisits: [{ visitedAt: '2026-06-03', clinicName: null, vetName: null, reason: null }] }))
  assert.equal(snap.scope.windowDays, 30)
  const p = readAs(renderReport(snap))
  assert.ok(/first 15 d 4 → last 15 d 1/.test(p), p.slice(p.indexOf('first 15'), p.indexOf('first 15') + 80))
  assert.ok(!/not compared/.test(p))
})

Deno.test('CUL-2001 adv 7 — a found pile logged when it was found is not late', () => {
  const run = (loggedAt: string): string => {
    idSeq = 0
    const events = [
      ...mealsOn(dayKeys('2026-04-04', '2026-07-02')),
      makeEvent({
        type: 'vomit',
        occurredAt: '2026-06-20T12:00:00Z',
        occurredAtConfidence: 'window',
        occurredAtEarliest: '2026-06-19T12:00:00Z',
        occurredAtLatest: '2026-06-21T12:00:00Z',
        loggedAt,
      }),
    ]
    return readAs(renderReport(assembleReport(baseInput({ events }))))
  }
  assert.ok(!/after the time given/.test(run('2026-06-21T12:10:00Z')))
  assert.ok(/1 of 1 vomiting entry was entered 2 days after the time given for it\. It was recalled, not recorded as it happened/.test(run('2026-06-23T13:00:00Z')))
})

// ── Adversarial pass 2 / cold read r2 ────────────────────────────────────────────────────────

Deno.test('CUL-2003 adv2 Q1 — a burden card fired leads the band, and the page never says "No safety flag"', () => {
  idSeq = 0
  // A cat vomiting three days running, twice: the engine's burden card ("call today").
  const vomits = ['2026-06-19', '2026-06-20', '2026-06-21', '2026-06-29', '2026-06-30', '2026-07-01']
  const events = [...mealsOn(dayKeys('2026-04-04', '2026-07-02')), ...vomits.map((d) => makeEvent({ type: 'vomit', occurredAt: at(d) }))]
  const snap = assembleReport(baseInput({ events }))
  const b = snap.safetyFlags.find((f) => f.kind === 'symptom_burden')
  assert.ok(b && b.kind === 'symptom_burden', JSON.stringify(snap.safetyFlags.map((f) => f.kind)))
  const p = readAs(renderReport(snap))
  assert.ok(/Safety — flags for review/.test(p), 'the band renders')
  assert.ok(new RegExp(`Burden ${b.count} vomiting entries in the last ${b.windowDays} days, on ${b.runDays} days in a row\\.`).test(p), p.slice(p.indexOf('Safety'), p.indexOf('Safety') + 400))
  assert.ok(!/No safety flag/.test(p))
})

Deno.test('CUL-2664 — the burden row quotes the ask the owner read, at each tier', () => {
  // The weight row's pattern: the report states the card's own ask, "your vet" made "the vet".
  const finding = (tier: 'today' | 'soon', countArm: boolean) =>
    ({ type: 'symptom_burden', symptomType: 'vomit', count: 6, days: 4, runDays: 3, windowDays: 7, tier, countArm, persistenceArm: tier === 'today', countIsFloor: false }) as never
  for (const [tier, countArm] of [['today', true], ['soon', true], ['soon', false]] as const) {
    const card = templateBurden(finding(tier, countArm), 'Nyx')
    const ask = card.slice(card.indexOf(' — ') + 3, -1).replace('your vet', 'the vet')
    idSeq = 0
    const snap = assembleReport(baseInput({ events: mealsOn(dayKeys('2026-04-04', '2026-07-02')) }))
    const flag: (typeof snap.safetyFlags)[number] = { kind: 'symptom_burden', symptomType: 'vomit', count: 6, days: 4, runDays: 3, windowDays: 7, tier, tierSource: 'computed', cardReadDay: null }
    const p = readAs(renderReport({ ...snap, safetyFlags: [flag] }))
    const row = p.slice(p.indexOf('Burden 6'), p.indexOf('Burden 6') + 300)
    assert.ok(row.includes(`The owner was told it is ${ask}.`), `${tier}: "${ask}" missing from: ${row}`)
    assert.ok(!/to call the vet/.test(row), row)
  }
})

// ── CUL-2676 — the burden row states the tier the owner's card showed ────────────────────────
//
// Four vomits on alternate days in the last week: the count arm fires, no run of three, so the
// report's own detection computes 'soon'. Home, over an incomplete read, held the previous
// Signal's 'today' card. The row must say what the owner was told.
const CUL2676_VOMITS = ['2026-06-25', '2026-06-27', '2026-06-29', '2026-07-01']
function cul2676Input(ownerSignal: ReportInput['ownerSignal'], overrides: Partial<ReportInput> = {}): ReportInput {
  idSeq = 0
  const events = [
    ...mealsOn(dayKeys('2026-04-04', '2026-07-02')),
    ...CUL2676_VOMITS.map((d) => makeEvent({ type: 'vomit', occurredAt: at(d) })),
  ]
  return baseInput({ events, ownerSignal, ...overrides })
}
function burdenCard(tier: string, extra: Record<string, unknown> = {}): unknown {
  return { rank: 0, finding: { type: 'symptom_burden', priorityClass: 'safety', symptomType: 'vomit', count: 6, days: 4, runDays: 3, windowDays: 7, tier, ...extra } }
}
const burdenTierOf = (input: ReportInput): string | undefined => {
  const b = assembleReport(input).safetyFlags.find((f) => f.kind === 'symptom_burden')
  return b && b.kind === 'symptom_burden' ? b.tier : undefined
}

Deno.test('CUL-2676 — the fixture computes soon on its own (the hold is what the tests below move)', () => {
  assert.equal(burdenTierOf(cul2676Input(null)), 'soon')
  assert.equal(burdenTierOf(cul2676Input(undefined)), 'soon')
})

Deno.test('CUL-2676 — a card Home held at today: the burden row says the owner was told to call today, and from which read', () => {
  const input = cul2676Input({ findings: [burdenCard('today')], generatedAt: '2026-07-02T08:00:00Z' })
  const snap = assembleReport(input)
  const b = snap.safetyFlags.find((f) => f.kind === 'symptom_burden')
  assert.ok(b && b.kind === 'symptom_burden' && b.tier === 'today' && b.tierSource === 'card', JSON.stringify(snap.safetyFlags))
  const p = readAs(renderReport(snap))
  const row = p.slice(p.indexOf('Burden '), p.indexOf('Burden ') + 400)
  assert.ok(row.includes("The owner was told it is worth a call to the vet today; the app's card kept that ask from its read of Jul 2, 2026."), row)
  assert.ok(!/worth booking a vet visit soon/.test(row), row)
})

Deno.test('CUL-2676 — a card that matches the run is the run\'s, and the row reads as before', () => {
  const snap = assembleReport(cul2676Input({ findings: [burdenCard('soon')], generatedAt: '2026-07-02T08:00:00Z' }))
  const b = snap.safetyFlags.find((f) => f.kind === 'symptom_burden')
  assert.ok(b && b.kind === 'symptom_burden' && b.tier === 'soon' && b.tierSource === 'computed', JSON.stringify(b))
  const p = readAs(renderReport(snap))
  const row = p.slice(p.indexOf('Burden '), p.indexOf('Burden ') + 400)
  assert.ok(/to compare\. The owner was told it is worth booking a vet visit soon\.( |$)/.test(row), row)
})

Deno.test('CUL-2676 adv 2 — Home shows the latest row whatever its age, so no age drops its card; the row dates it', () => {
  // Pass 2's fixture: written 30 min before the report, carried from a read 13 d 23 h 45 m before that.
  const nearLimit = { findings: [burdenCard('today', { carriedFrom: '2026-06-18T11:45:00Z' })], generatedAt: '2026-07-02T11:30:00Z' }
  assert.equal(burdenTierOf(cul2676Input(nearLimit)), 'today')
  const p = readAs(renderReport(assembleReport(cul2676Input(nearLimit))))
  assert.ok(p.includes("the app's card kept that ask from its read of Jun 18, 2026."), p.slice(p.indexOf('Burden '), p.indexOf('Burden ') + 400))
  // A held card on a row 15 days old, Home's regen failing since: still the card on the owner's screen.
  const stale = { findings: [burdenCard('today')], generatedAt: '2026-06-17T09:00:00Z' }
  assert.equal(burdenTierOf(cul2676Input(stale)), 'today')
  // A row stamped after the report's now (a regen mid-build, or clock skew) counts as well.
  assert.equal(burdenTierOf(cul2676Input({ findings: [burdenCard('today')], generatedAt: '2026-07-02T12:00:02Z' })), 'today')
  // A card with no usable date still lifts the tier, and says "an earlier read".
  const undated = assembleReport(cul2676Input({ findings: [burdenCard('today')], generatedAt: null }))
  const ub = undated.safetyFlags.find((f) => f.kind === 'symptom_burden')
  assert.ok(ub && ub.kind === 'symptom_burden' && ub.tier === 'today' && ub.cardReadDay === null, JSON.stringify(ub))
  assert.ok(readAs(renderReport(undated)).includes("the app's card kept that ask from an earlier read."))
})

Deno.test('CUL-2676 adv — a failed card read is never vouched for: the row says the ask is the check\'s, unconfirmed', () => {
  const snap = assembleReport(cul2676Input({ readFailed: true }))
  const b = snap.safetyFlags.find((f) => f.kind === 'symptom_burden')
  assert.ok(b && b.kind === 'symptom_burden' && b.tierSource === 'card_unread', JSON.stringify(b))
  const p = readAs(renderReport(snap))
  const row = p.slice(p.indexOf('Burden '), p.indexOf('Burden ') + 400)
  assert.ok(row.includes("The app's check reads it as worth booking a vet visit soon. The owner's card could not be read for this report, so what they were shown is not confirmed here."), row)
  assert.ok(!/The owner was told/.test(row), row)
  // A past window is CUL-2677's: the failed read changes nothing there.
  const past = assembleReport(cul2676Input({ readFailed: true }, { requestedWindow: { startDate: '2026-04-04', endDate: '2026-07-01' } }))
  const pb = past.safetyFlags.find((f) => f.kind === 'symptom_burden')
  assert.ok(!pb || (pb.kind === 'symptom_burden' && pb.tierSource === 'computed'), JSON.stringify(pb))
})

Deno.test('CUL-2676 — the card never lowers a tier, and is ignored where it is not about this row', () => {
  const now = '2026-07-02T12:00:00Z'
  const t = (f: { symptomType: 'vomit'; tier: 'today' | 'soon' }, sig: Parameters<typeof burdenTierFromCard>[1], ends = true) =>
    burdenTierFromCard(f, sig, ends).tier
  const today = { symptomType: 'vomit', tier: 'today' } as const
  const soon = { symptomType: 'vomit', tier: 'soon' } as const
  // A softer card leaves today, and the source stays the run's.
  assert.equal(t(today, { findings: [burdenCard('soon')], generatedAt: now }), 'today')
  assert.equal(burdenTierFromCard(today, { findings: [burdenCard('today')], generatedAt: now }, true).source, 'computed')
  const held = { findings: [burdenCard('today')], generatedAt: '2026-07-01T12:00:00Z' }
  assert.equal(t(soon, held), 'today')
  // A past window: the card is about now, the row about that window.
  assert.equal(t(soon, held, false), 'soon')
  // Another sign's card, a malformed or unknown tier.
  assert.equal(t(soon, { findings: [burdenCard('today', { symptomType: 'diarrhea' })], generatedAt: now }), 'soon')
  assert.equal(t(soon, { findings: [burdenCard('call_now')], generatedAt: now }), 'soon')
  assert.equal(t(soon, { findings: [{ finding: null }, 7, null], generatedAt: now }), 'soon')
  assert.equal(t(soon, { findings: { not: 'an array' }, generatedAt: now }), 'soon')
  assert.equal(t(soon, null), 'soon')
})

Deno.test('CUL-2676 — a past window ignores the card end to end', () => {
  const input = cul2676Input(
    { findings: [burdenCard('today')], generatedAt: '2026-07-02T08:00:00Z' },
    { requestedWindow: { startDate: '2026-04-04', endDate: '2026-07-01' } },
  )
  const tier = burdenTierOf(input)
  assert.ok(tier === undefined || tier === 'soon', String(tier))
})

Deno.test('CUL-2003 adv2 Q1 — a safety finding the report does not detail is still named, and opens the band', () => {
  idSeq = 0
  const events = [...mealsOn(dayKeys('2026-04-04', '2026-07-02')), makeEvent({ type: 'vomit', occurredAt: at('2026-06-01') })]
  const snap = assembleReport(baseInput({ events }))
  assert.equal(snap.safetyFlags.length, 0)
  // The engine's other safety findings reach the band through this kind; pinned on the renderer.
  // (weight_loss was the example until CUL-2026 gave it its own row; the red flag still rides here.)
  const html = renderReport({ ...snap, safetyFlags: [{ kind: 'engine_other', findingTypes: ['incident_red_flag'] }] })
  const p = readAs(html)
  assert.ok(/Safety — flags for review Also flagged The app's checks also flagged a red flag on a photographed incident \(see the incident appendix\)\. This report does not detail it here\./.test(p))
})

Deno.test('CUL-2003 adv2 Q2 — a window exactly the span floor long cannot claim the ongoing check ran', () => {
  idSeq = 0
  const fl = chronicityFloorsFor('vomit', 'cat', DEFAULT_CONFIG.chronicity)
  const start = new Date(Date.parse('2026-07-02T12:00:00Z') - (fl.minSpanDays - 1) * 86_400_000).toISOString().slice(0, 10)
  const events = [...mealsOn(dayKeys(start, '2026-07-02')), makeEvent({ type: 'vomit', occurredAt: at('2026-06-25') })]
  const snap = assembleReport(baseInput({ events, vetVisits: [{ visitedAt: start, clinicName: null, vetName: null, reason: null }] }))
  assert.equal(snap.scope.windowDays, fl.minSpanDays)
  const c = snap.safetyChecks.find((x) => x.kind === 'ongoing')
  assert.ok(c && c.kind === 'ongoing' && c.state === 'window_short', JSON.stringify(c))
})

Deno.test('CUL-2001 r2 — entries entered in one sitting say so; spread-out late entries do not', () => {
  const run = (loggedAts: string[]): string => {
    idSeq = 0
    const occ = ['2026-06-01', '2026-06-05', '2026-06-09']
    const events = [
      ...mealsOn(dayKeys('2026-04-04', '2026-07-02')),
      ...occ.map((d, i) => makeEvent({ type: 'vomit', occurredAt: at(d), loggedAt: loggedAts[i] })),
    ]
    return readAs(renderReport(assembleReport(baseInput({ events }))))
  }
  const together = run(['2026-06-20T15:00:00Z', '2026-06-20T15:05:00Z', '2026-06-20T15:10:00Z'])
  assert.ok(/All 3 vomiting entries were entered together on Jun 20 11–19 days after/.test(together), together.slice(together.indexOf('All 3'), together.indexOf('All 3') + 120))
  const spread = run(['2026-06-03T15:00:00Z', '2026-06-08T15:00:00Z', '2026-06-20T15:00:00Z'])
  assert.ok(/All 3 vomiting entries were entered 2–11 days after/.test(spread))
  assert.ok(!/together/.test(spread))
})

// ── CUL-2026 / CUL-2027: the band misses nothing Home shows ────────────────────────────────────

/** A cat who lost ~12% on a home scale: two agreeing readings at 5.0 kg, then two at 4.4 kg. */
function losingWeighIns(): ReportWeightCheckInput[] {
  return [
    { eventId: 'w-1', weightKg: 5.0, occurredAt: at('2026-03-01'), source: 'home_scale' },
    { eventId: 'w-2', weightKg: 5.0, occurredAt: at('2026-03-08'), source: 'home_scale' },
    { eventId: 'w-3', weightKg: 4.4, occurredAt: at('2026-06-20'), source: 'home_scale' },
    { eventId: 'w-4', weightKg: 4.4, occurredAt: at('2026-06-27'), source: 'home_scale' },
  ]
}
const EN8: ReportInput['engineFlags'] = { on: ['engines_v3_en8'], readOk: true }

Deno.test('CUL-2026 — Home\'s weight card leads the band, in the card\'s own readings, days, sources and ask', () => {
  idSeq = 0
  const weighIns = losingWeighIns()
  const snap = assembleReport(baseInput({ events: mealsOn(dayKeys('2026-04-04', '2026-07-02')), weightChecks: weighIns, weightHistory: weighIns, engineFlags: EN8 }))
  const w = snap.safetyFlags.find((f) => f.kind === 'weight_loss')
  assert.ok(w && w.kind === 'weight_loss', JSON.stringify(snap.safetyFlags.map((f) => f.kind)))
  // Home, over the same readings at the same clock: the card the owner read.
  const home = detectWeightLoss({
    pet: { name: 'Nyx', species: 'cat', dietTrialActive: false },
    symptomEvents: [], mealEvents: [], feedingArrangements: [], medicationWindows: [],
    weight: { readings: weighIns.map((r) => ({ kg: r.weightKg, occurredAt: r.occurredAt, source: r.source! })), dateOfBirth: '2019-04-01' },
    timezone: TZ,
    now: NOW,
  })
  assert.equal(home.length, 1)
  const card = templateWeightLoss(home[0], 'Nyx')
  assert.equal(w.tier, home[0].tier)
  const p = readAs(renderReport(snap))
  const row = p.slice(p.indexOf('Weight Weighed'), p.indexOf('Weight Weighed') + 400)
  assert.ok(p.includes('Weight Weighed'), p.slice(p.indexOf('Safety'), p.indexOf('Safety') + 400))
  // Every reading Home names (its pounds, its day, its source) is on the report's row.
  // Home spells the month out ("June 27"); the report abbreviates every date ("Jun 27"), so the
  // month is compared on its first three letters. Everything else is compared verbatim.
  const readings = [...card.matchAll(/(\d+\.\d) lb on ([A-Z][a-z]{2})[a-z]* (\d+, \d{4}) (at the vet|on a home scale)(, a single reading)?/g)]
  assert.equal(readings.length, 2, card)
  for (const m of readings) {
    const expected = `${m[1]} lb) on ${m[2]} ${m[3]} ${m[4]}${m[5] ?? ''}`
    assert.ok(row.includes(expected), `${expected} missing from: ${row}`)
  }
  // CUL-2357 (ruling W, spec v2 §5.8): the report states the change as a whole percent; WG-4's
  // "no percentage" binds the app screens, never the report. 5.00 → 4.40 kg is 12%.
  assert.ok(/Weighed 4\.40 kg \(9\.7 lb\) on Jun 27, 2026 on a home scale(, a single reading)?, down from 5\.00 kg \(11\.0 lb\) on Mar \d+, 2026 on a home scale(, a single reading)? — about 12 ?% of body weight\./.test(row), row)
  const ask = home[0].tier === 'firm' ? 'worth booking a vet visit' : 'worth raising with the vet'
  // CUL-2274: Home draws no weight_loss row yet, so the ask is the app's read, never what the owner was told.
  assert.ok(row.includes(`The app's weight check reads it as ${ask}.`), row)
  assert.ok(!/The owner was told/.test(row), row)
  assert.equal((row.match(/% of body weight/g) ?? []).length, 1, 'the percent prints once on the flag')
})

Deno.test('CUL-2026 — the weight flag sits where Home ranks it: below burden, above chronicity', () => {
  idSeq = 0
  const vomits = ['2026-05-10', '2026-05-17', '2026-05-24', '2026-05-31', '2026-06-07', '2026-06-14', '2026-06-29', '2026-06-30', '2026-07-01']
  const events = [...mealsOn(dayKeys('2026-04-04', '2026-07-02')), ...vomits.map((d) => makeEvent({ type: 'vomit', occurredAt: at(d) }))]
  const weighIns = losingWeighIns()
  const kinds = assembleReport(baseInput({ events, weightChecks: weighIns, weightHistory: weighIns, engineFlags: EN8 })).safetyFlags.map((f) => f.kind)
  const b = kinds.indexOf('symptom_burden')
  const w = kinds.indexOf('weight_loss')
  const c = kinds.indexOf('chronicity')
  assert.ok(b >= 0 && w > b, JSON.stringify(kinds))
  if (c >= 0) assert.ok(c > w, JSON.stringify(kinds))
})

Deno.test('CUL-2026 — no weight flag where Home has none: the key off, or the weigh-in read incomplete', () => {
  const weighIns = losingWeighIns()
  idSeq = 0
  const off = assembleReport(baseInput({ events: mealsOn(dayKeys('2026-04-04', '2026-07-02')), weightChecks: weighIns, weightHistory: weighIns }))
  assert.ok(!off.safetyFlags.some((f) => f.kind === 'weight_loss'), 'engines_v3_en8 off: Home shows no weight card')
  idSeq = 0
  const partial = assembleReport(baseInput({ events: mealsOn(dayKeys('2026-04-04', '2026-07-02')), weightChecks: weighIns, engineFlags: EN8 }))
  assert.ok(!partial.safetyFlags.some((f) => f.kind === 'weight_loss'), 'no history (an older caller): no lane')
  // The mutation: the same input with the history present fires, so the two absences are the gate.
  idSeq = 0
  const on = assembleReport(baseInput({ events: mealsOn(dayKeys('2026-04-04', '2026-07-02')), weightChecks: weighIns, weightHistory: weighIns, engineFlags: EN8 }))
  assert.ok(on.safetyFlags.some((f) => f.kind === 'weight_loss'))
})

Deno.test('CUL-3478: a raised loss past a year old is on the flag and the change line, over the days really read; lane off, 365', () => {
  const w = (eventId: string, weightKg: number, day: string): ReportWeightCheckInput => ({ eventId, weightKg, occurredAt: at(day), source: 'home_scale' })
  const rows = [w('a', 4.4, '2025-01-01'), w('b', 4.4, '2025-01-15'), w('c', 4.1, '2025-05-01'), w('d', 4.1, '2025-05-15'), w('e', 3.85, '2026-05-20'), w('f', 3.85, '2026-06-20')]
  const build = (engineFlags?: ReportInput['engineFlags']) => {
    idSeq = 0
    return assembleReport(baseInput({ events: mealsOn(dayKeys('2026-04-04', '2026-07-02')), weightChecks: rows, weightHistory: rows, ...(engineFlags ? { engineFlags } : {}) }))
  }
  const on = build(EN8)
  const f = on.safetyFlags.find((x) => x.kind === 'weight_loss')
  assert.ok(f && f.kind === 'weight_loss')
  assert.deepEqual([f.tier, f.highBefore.kg, f.highBefore.day], ['firm', 4.4, '2025-01-01'])
  assert.ok(f.windowDays > 500, String(f.windowDays))
  const read = on.checkOutcomes?.find((o) => o.check === 'weight_loss')
  assert.deepEqual([read?.seen, read?.windowDays, read?.state], [6, f.windowDays, 'flagged'])
  assert.deepEqual([on.weight.change?.highBefore?.day, on.weight.change?.windowDays], ['2025-01-01', f.windowDays])
  const p = readAs(renderReport(on))
  assert.ok(p.includes(`highest before it in the last ${f.windowDays} days`), 'the page says how far back it looked')
  assert.ok(!p.includes('in the last 365 days'), 'never the plain window over a reading older than it')
  // Adversarial pass 1: a high confirmed by the entry it replaced. The flag and the change line agree.
  idSeq = 0
  const min = [w('z', 4.9, '2025-05-20'), w('a', 5.1, '2025-06-01'), { ...w('b', 5.0, '2025-06-01'), occurredAt: new Date(Date.parse(at('2025-06-01')) + 36_000).toISOString() }, w('c', 4.7, '2025-08-01'), w('d', 4.7, '2025-08-08')]
  const both = assembleReport(baseInput({ events: mealsOn(dayKeys('2026-04-04', '2026-07-02')), weightChecks: min, weightHistory: min, engineFlags: EN8 }))
  const flag = both.safetyFlags.find((x) => x.kind === 'weight_loss')
  assert.ok(flag && flag.kind === 'weight_loss')
  assert.deepEqual([both.weight.change?.highBefore?.kg, both.weight.change?.windowDays], [flag.highBefore.kg, flag.windowDays])
  // Lane off: the app raised nothing, so the change line keeps its year and names no older weight.
  const off = build()
  assert.deepEqual([off.weight.change?.latest.kg, off.weight.change?.windowDays], [3.85, 365])
  assert.notEqual(off.weight.change?.highBefore?.kg, 4.4)
})

Deno.test('CUL-3463: a drop on one weigh-in, which Home asks about, is never a finding on the report', () => {
  const weighIns = losingWeighIns().slice(0, 3).map((w, i) => (i === 2 ? { ...w, weightKg: 4.7 } : w))
  assert.equal(weightStory({
    readings: weighIns.map((r) => ({ kg: r.weightKg, occurredAt: r.occurredAt, source: r.source! })), nowMs: Date.parse(NOW), dateOfBirth: '2019-04-01',
  }).state, 'drop_unconfirmed')
  const build = (engineFlags?: ReportInput['engineFlags']) => {
    idSeq = 0
    return assembleReport(baseInput({ events: mealsOn(dayKeys('2026-04-04', '2026-07-02')), weightChecks: weighIns, weightHistory: weighIns, ...(engineFlags ? { engineFlags } : {}) }))
  }
  const snap = build(EN8)
  assert.deepEqual(snap.safetyFlags, build().safetyFlags)
  assert.ok(!JSON.stringify(snap).includes('weight_recheck'))
})

Deno.test('CUL-2027 — a past-ending window\'s checks run to the owner\'s local midnight, not UTC\'s', () => {
  const scopeIn = (timezone: string, endDate: string) =>
    resolveScope({ now: NOW, timezone, requestedWindow: { startDate: '2026-04-01', endDate }, vetVisits: [], dietTrials: [] })
  assert.equal(scopeIn('America/New_York', '2026-06-20').detectionNowIso, '2026-06-21T03:59:59.999Z')
  assert.equal(scopeIn('America/Los_Angeles', '2026-06-20').detectionNowIso, '2026-06-21T06:59:59.999Z')
  assert.equal(scopeIn('Asia/Tokyo', '2026-06-20').detectionNowIso, '2026-06-20T14:59:59.999Z')
  assert.equal(scopeIn('UTC', '2026-06-20').detectionNowIso, '2026-06-20T23:59:59.999Z')
  // A fall-back day is 25 hours long; it still ends at the next local midnight (EST, UTC−5).
  assert.equal(
    resolveScope({ now: '2026-12-01T12:00:00Z', timezone: 'America/New_York', requestedWindow: { startDate: '2026-10-01', endDate: '2026-11-01' }, vetVisits: [], dietTrials: [] }).detectionNowIso,
    '2026-11-02T04:59:59.999Z',
  )
  // A window ending today still reads as of real-now.
  assert.equal(scopeIn('America/New_York', '2026-07-02').detectionNowIso, NOW)
})

Deno.test('CUL-2027 — a west-of-UTC 8 pm vomit on the window\'s last day reaches the safety checks', () => {
  idSeq = 0
  // Three evenings running in New York; the third at 8 pm EDT on the window's last day, which is
  // already the next UTC day. Three local days running is Home's burden card.
  const events = [
    ...mealsOn(dayKeys('2026-04-01', '2026-06-20')),
    makeEvent({ type: 'vomit', occurredAt: '2026-06-19T00:00:00Z' }), // Jun 18, 8 pm EDT
    makeEvent({ type: 'vomit', occurredAt: '2026-06-20T00:00:00Z' }), // Jun 19, 8 pm EDT
    makeEvent({ type: 'vomit', occurredAt: '2026-06-21T00:00:00Z' }), // Jun 20, 8 pm EDT
  ]
  const snap = assembleReport(baseInput({ events, requestedWindow: { startDate: '2026-04-01', endDate: '2026-06-20' } }))
  assert.equal(snap.scope.endDate, '2026-06-20')
  const b = snap.safetyFlags.find((f) => f.kind === 'symptom_burden')
  assert.ok(b && b.kind === 'symptom_burden' && b.runDays === 3, JSON.stringify(snap.safetyFlags))
})

Deno.test('CUL-2026 cold read — a clinic reading against home-scale ones says the scales differ; one scale does not', () => {
  const mixed: ReportWeightCheckInput[] = [
    { eventId: 'w-1', weightKg: 5.0, occurredAt: at('2026-03-01'), source: 'clinic' },
    { eventId: 'w-3', weightKg: 4.4, occurredAt: at('2026-06-20'), source: 'home_scale' },
    { eventId: 'w-4', weightKg: 4.4, occurredAt: at('2026-06-27'), source: 'home_scale' },
  ]
  const run = (weighIns: ReportWeightCheckInput[]) => {
    idSeq = 0
    const snap = assembleReport(baseInput({ events: mealsOn(dayKeys('2026-04-04', '2026-07-02')), weightChecks: weighIns, weightHistory: weighIns, engineFlags: EN8 }))
    const w = snap.safetyFlags.find((f) => f.kind === 'weight_loss')
    return { w, p: readAs(renderReport(snap)) }
  }
  const m = run(mixed)
  assert.ok(m.w && m.w.kind === 'weight_loss' && m.w.mixedInstruments, JSON.stringify(m.w))
  assert.ok(/at the vet/.test(m.p) && /The two readings come from different scales\./.test(m.p))
  const one = run(losingWeighIns())
  assert.ok(one.w && !/come from different scales/.test(one.p))
})

Deno.test('CUL-2026 cold read r2 — with a Weight flag, the tile and the weight block defer to it; without one, neither does', () => {
  // The window holds only the two agreeing late readings; the high sits before it, so the window's
  // own delta is flat while the flag names the loss.
  const weighIns = losingWeighIns()
  const run = (engineFlags: ReportInput['engineFlags']) => {
    idSeq = 0
    const inWindow = weighIns.filter((w) => w.occurredAt >= '2026-04-04')
    return readAs(renderReport(assembleReport(baseInput({ events: mealsOn(dayKeys('2026-04-04', '2026-07-02')), weightChecks: inWindow, weightHistory: weighIns, engineFlags }))))
  }
  const on = run(EN8)
  assert.ok(/-0\.60 kg Weight since Mar \d+, 2026 \(-1\.3 lb\) see the Weight flag/.test(on), on.slice(on.indexOf('At a glance'), on.indexOf('At a glance') + 600))
  assert.ok(/See the Weight flag above: it compares the latest reading with the highest in the last 365 days \(5\.00 kg \(11\.0 lb\) on Mar \d+, 2026\), which this block does not plot\./.test(on))
  const off = run({ on: [], readOk: true })
  assert.ok(!/see the Weight flag|See the Weight flag/.test(off))
  // CUL-2286 — with the flag off the tile no longer falls back to the window's flat 4.40 → 4.40:
  // it reads weightStory's change, the latest against the highest before it, with its percent.
  assert.ok(/-0\.60 kg Weight since Mar \d+, 2026 \(-1\.3 lb\) &asymp;12% of body weight/.test(off), off.slice(off.indexOf('At a glance'), off.indexOf('At a glance') + 600))
})

// ── CUL-2026 adversarial pass ─────────────────────────────────────────────────────────────────

Deno.test('CUL-2026 adv — a past window ending before the loss still flags the card Home shows today, dated after it', () => {
  idSeq = 0
  const weighIns = losingWeighIns() // the low readings are Jun 20 and 27
  const snap = assembleReport(baseInput({
    events: mealsOn(dayKeys('2026-04-01', '2026-06-15')),
    weightChecks: weighIns,
    weightHistory: weighIns,
    engineFlags: EN8,
    requestedWindow: { startDate: '2026-04-01', endDate: '2026-06-15' },
  }))
  const w = snap.safetyFlags.find((f) => f.kind === 'weight_loss')
  assert.ok(w && w.kind === 'weight_loss' && w.asOf === 'now' && w.latest.day === '2026-06-27', JSON.stringify(snap.safetyFlags))
  const p = readAs(renderReport(snap))
  assert.ok(/The latest reading is after this window\. The app's weight check reads it as worth booking a vet visit\./.test(p), p.slice(p.indexOf('Weight Weighed'), p.indexOf('Weight Weighed') + 500))
})

Deno.test('CUL-2026 adv — a loss as of a past window\'s end that has since recovered is flagged, never as what the owner was told', () => {
  idSeq = 0
  const weighIns: ReportWeightCheckInput[] = [
    ...losingWeighIns(),
    { eventId: 'w-5', weightKg: 5.0, occurredAt: at('2026-07-01'), source: 'home_scale' },
    { eventId: 'w-6', weightKg: 5.0, occurredAt: at('2026-07-02', '10:00:00'), source: 'home_scale' },
  ]
  const snap = assembleReport(baseInput({
    events: mealsOn(dayKeys('2026-04-01', '2026-06-28')),
    weightChecks: weighIns,
    weightHistory: weighIns,
    engineFlags: EN8,
    requestedWindow: { startDate: '2026-04-01', endDate: '2026-06-28' },
  }))
  const w = snap.safetyFlags.find((f) => f.kind === 'weight_loss')
  assert.ok(w && w.kind === 'weight_loss' && w.asOf === 'window_end', JSON.stringify(snap.safetyFlags))
  const p = readAs(renderReport(snap))
  assert.ok(/As of this window's end the app's weight check reads it as worth booking a vet visit; it does not read so today\./.test(p))
  assert.ok(!/The owner was told it is worth/.test(p))
})

Deno.test('CUL-2026 adv — a small pet\'s loss never prints as the same kilograms twice', () => {
  idSeq = 0
  const weighIns: ReportWeightCheckInput[] = [
    { eventId: 'k-1', weightKg: 1.95, occurredAt: at('2026-05-01'), source: 'clinic' },
    { eventId: 'k-2', weightKg: 1.85, occurredAt: at('2026-06-27'), source: 'clinic' },
  ]
  const snap = assembleReport(baseInput({ events: mealsOn(dayKeys('2026-04-04', '2026-07-02')), weightChecks: weighIns, weightHistory: weighIns, engineFlags: EN8 }))
  assert.ok(snap.safetyFlags.some((f) => f.kind === 'weight_loss'), JSON.stringify(snap.safetyFlags))
  const p = readAs(renderReport(snap))
  assert.ok(/Weighed 1\.85 kg \(4\.1 lb\) on Jun 27, 2026 at the vet(, a single reading)?, down from 1\.95 kg \(4\.3 lb\)/.test(p), p.slice(p.indexOf('Weight Weighed'), p.indexOf('Weight Weighed') + 300))
})

Deno.test('CUL-2026 adv — as of a past window\'s end, a reading after it never reaches the lane', () => {
  const weighIns: ReportWeightCheckInput[] = [
    { eventId: 'in', weightKg: 5.0, occurredAt: '2026-06-14T12:00:00Z', source: 'clinic' },
    { eventId: 'after', weightKg: 4.4, occurredAt: '2026-06-15T04:05:00Z', source: 'clinic' }, // Jun 15, 00:05 EDT
  ]
  const input = baseInput({ weightHistory: weighIns, engineFlags: EN8 })
  assert.deepEqual(weightLaneFor(input, new Set(), '2026-06-15T03:59:59.999Z').weight?.readings.map((r) => r.occurredAt), ['2026-06-14T12:00:00Z'])
  assert.equal(weightLaneFor(input, new Set()).weight?.readings.length, 2)
})

Deno.test('CUL-2026 adv 2 — a partial recovery after a past window never softens the window\'s firmer loss', () => {
  // Firm 5.00 → 4.30 kg as of Jul 15. A recovery to 4.60 kg by Sep is not the weight regained, so
  // today's card stays firm too (CUL-3547), and the larger loss leads.
  const weighIns: ReportWeightCheckInput[] = [
    { eventId: 'a', weightKg: 5.0, occurredAt: '2026-03-01T14:00:00Z', source: 'home_scale' },
    { eventId: 'b', weightKg: 5.0, occurredAt: '2026-03-08T14:00:00Z', source: 'home_scale' },
    { eventId: 'c', weightKg: 4.3, occurredAt: '2026-06-20T14:00:00Z', source: 'home_scale' },
    { eventId: 'd', weightKg: 4.3, occurredAt: '2026-06-27T14:00:00Z', source: 'home_scale' },
    { eventId: 'e', weightKg: 4.6, occurredAt: '2026-09-20T14:00:00Z', source: 'home_scale' },
    { eventId: 'f', weightKg: 4.6, occurredAt: '2026-09-27T14:00:00Z', source: 'home_scale' },
  ]
  idSeq = 0
  const snap = assembleReport(baseInput({
    now: '2026-10-15T12:00:00Z',
    events: mealsOn(dayKeys('2026-04-01', '2026-07-15')),
    weightChecks: weighIns,
    weightHistory: weighIns,
    engineFlags: EN8,
    requestedWindow: { startDate: '2026-04-01', endDate: '2026-07-15' },
  }))
  const flags = snap.safetyFlags.filter((f) => f.kind === 'weight_loss')
  assert.deepEqual(flags.map((f) => f.kind === 'weight_loss' && [f.tier, f.asOf]), [['firm', 'window_end'], ['firm', 'now']])
  const p = readAs(renderReport(snap))
  assert.ok(/As of this window's end the app's weight check reads it as worth booking a vet visit\./.test(p))
  assert.ok(/The app's weight check reads it as worth booking a vet visit\./.test(p))
  assert.ok(/-0\.70 kg Weight since Mar 8, 2026|-0\.70 kg Weight since Mar 1, 2026/.test(p), 'the tile states the firmer row')
})

Deno.test('CUL-3547 — a newer weigh-in near the high: the flag names the low one by its day, and the newer one beside it', () => {
  const at = (eventId: string, weightKg: number, day: string): ReportWeightCheckInput => (
    { eventId, weightKg, occurredAt: `${day}T14:00:00Z`, source: 'home_scale' })
  const build = (rows: ReportWeightCheckInput[]) => {
    idSeq = 0
    return assembleReport(baseInput({
      now: '2026-07-02T20:00:00Z', events: mealsOn(dayKeys('2026-04-04', '2026-07-02')), weightChecks: rows, weightHistory: rows, engineFlags: EN8,
    }))
  }
  const loss = [at('a', 5, '2026-04-10'), at('b', 5, '2026-04-17'), at('c', 4.3, '2026-05-10'), at('d', 4.3, '2026-05-17')]
  const held = build([...loss, at('e', 4.95, '2026-06-20')])
  const flag = held.safetyFlags.find((f) => f.kind === 'weight_loss')
  assert.ok(flag && flag.kind === 'weight_loss' && flag.tier === 'firm' && flag.latest.day === '2026-05-17', JSON.stringify(held.safetyFlags))
  const p = readAs(renderReport(held))
  assert.ok(/Weighed 4\.95 kg.{0,20} since, on Jun 20, 2026 on a home scale, a single reading ?: the loss is not confirmed as regained\./.test(p))
  assert.ok(/The May 17, 2026 reading against the highest before it/.test(p) && !/The latest reading against the highest before it in the last 365 days, not a diagnosis/.test(p))
  assert.ok(/Weight from Apr 10, 2026 to May 17, 2026/.test(p))
  assert.ok(/it compares the reading on May 17, 2026 with the highest/.test(p))
  // A past window that closed before the regain says it the same way.
  const back = [...loss, at('e', 4.95, '2026-05-25'), at('f', 5, '2026-06-20'), at('g', 5, '2026-06-27')]
  idSeq = 0
  const past = assembleReport(baseInput({
    now: '2026-07-02T20:00:00Z', events: mealsOn(dayKeys('2026-04-04', '2026-06-01')), weightChecks: back, weightHistory: back, engineFlags: EN8,
    requestedWindow: { startDate: '2026-04-04', endDate: '2026-06-01' },
  }))
  assert.deepEqual(past.safetyFlags.flatMap((f) => (f.kind === 'weight_loss' ? [[f.asOf, f.latest.day, f.since?.day]] : [])), [['window_end', '2026-05-17', '2026-05-25']])
  const pastText = readAs(renderReport(past))
  assert.ok(/The May 17, 2026 reading against the highest before it/.test(pastText) && !/The latest reading against the highest before it in the last 365 days, not a diagnosis/.test(pastText))
  // Weighed again the same day: the row never says no weigh-in follows and then names one.
  const again = readAs(renderReport(build([...loss, { ...at('e', 4.95, '2026-05-17'), occurredAt: '2026-05-17T20:00:00Z' }])))
  assert.ok(/Weighed 4\.95 kg.{0,20} since, on May 17, 2026/.test(again) && !/No weigh-in is recorded after it/.test(again))
  // With nothing newer, every word is as it was.
  const plain = readAs(renderReport(build(loss)))
  assert.ok(!/not confirmed as regained/.test(plain) && /Weight since Apr 10, 2026/.test(plain) && /it compares the latest reading with/.test(plain))
})

Deno.test('CUL-2026 adv 2 — a weigh-in record that did not load in full says so in the band, never silence', () => {
  idSeq = 0
  const snap = assembleReport(baseInput({ events: mealsOn(dayKeys('2026-04-04', '2026-07-02')), weightHistory: [], engineFlags: EN8, incompletePulls: ['weight_checks'] }))
  assert.ok(snap.safetyFlags.some((f) => f.kind === 'weight_unchecked'))
  assert.ok(/Weight The weigh-in record did not load in full, so the app's weight-loss check ran on part of it and may have missed a loss\./.test(readAs(renderReport(snap))))
  idSeq = 0
  const off = assembleReport(baseInput({ events: mealsOn(dayKeys('2026-04-04', '2026-07-02')), incompletePulls: ['weight_checks'] }))
  assert.ok(!off.safetyFlags.some((f) => f.kind === 'weight_unchecked'), 'key off: Home has no weight check to speak of')
})

// ── CUL-2286 (VR2-6) / CUL-2326 — every weight figure through weightStory, kg at 2 dp with lb ──
// Fixtures through `lbsToKg`, the app's one entry rule: owners type pounds, storage is 2 dp kg.

/** Every kilogram the rendered page prints, with its sign and the pounds beside it, if any. */
function kgPrints(text: string): Array<{ signed: boolean; kg: string; lb: string | null }> {
  return [...text.matchAll(/([+-]?)(\d+(?:\.\d+)?) kg(?: \((-?\d+(?:\.\d+)?) lb\))?/g)].map((m) => ({
    signed: m[1] !== '',
    kg: m[2],
    lb: m[3] ?? null,
  }))
}

/**
 * CUL-2326's acceptance test: every kilogram on the page prints the stored 2 dp; every READING
 * carries its pounds at 0.1 beside it and is a reading the record holds; every signed CHANGE is
 * the Weight block's own change. Run against the flag on and off, so neither branch keeps a 1 dp.
 */
function assertEveryKgMatchesTheBlock(snap: ReturnType<typeof assembleReport>, stored: number[]): string {
  const text = readAs(renderReport(snap))
  const prints = kgPrints(text)
  assert.ok(prints.length >= 4, `the page prints its weights: ${JSON.stringify(prints)}`)
  const storedKg = new Set(stored.map((k) => k.toFixed(2)))
  const changes = new Set<string>()
  if (snap.weight.change?.deltaKg != null) changes.add(Math.abs(snap.weight.change.deltaKg).toFixed(2))
  for (const f of snap.safetyFlags) {
    if (f.kind === 'weight_loss') changes.add(Math.abs(Math.round((f.latest.kg - f.highBefore.kg) * 100) / 100).toFixed(2))
  }
  for (const p of prints) {
    assert.ok(/^\d+\.\d\d$/.test(p.kg), `a kilogram at the stored 2 dp: ${p.kg} kg in ${text}`)
    if (p.signed) {
      assert.ok(changes.has(p.kg), `a change on the page is the block's change: ${p.kg} not in ${[...changes]}`)
    } else {
      assert.ok(storedKg.has(p.kg), `a reading on the page is a stored reading: ${p.kg}`)
      assert.equal(p.lb, kgToLbsNum(Number(p.kg)).toFixed(1), `${p.kg} kg carries its pounds at 0.1 beside it`)
    }
  }
  return text
}

function smallCatWeighIns(): ReportWeightCheckInput[] {
  // 4.3 lb twice then 4.1 lb twice: stored 1.95 and 1.86 kg, a 4.6% loss that 1 dp printed as steady.
  return [
    { eventId: 'sc-1', weightKg: lbsToKg(4.3), occurredAt: at('2026-04-20'), source: 'home_scale' },
    { eventId: 'sc-2', weightKg: lbsToKg(4.3), occurredAt: at('2026-05-04'), source: 'home_scale' },
    { eventId: 'sc-3', weightKg: lbsToKg(4.1), occurredAt: at('2026-06-15'), source: 'home_scale' },
    { eventId: 'sc-4', weightKg: lbsToKg(4.1), occurredAt: at('2026-06-29'), source: 'home_scale' },
  ]
}

Deno.test('CUL-2326 — every kg on the page is 2 dp, carries its lb, and matches the Weight block (flag on and off)', () => {
  const w = smallCatWeighIns()
  assert.deepEqual(w.map((r) => r.weightKg), [1.95, 1.95, 1.86, 1.86], 'the fixture is what a pound entry stores')
  for (const engineFlags of [EN8, { on: [], readOk: true }] as ReportInput['engineFlags'][]) {
    idSeq = 0
    const snap = assembleReport(baseInput({ events: mealsOn(dayKeys('2026-04-04', '2026-07-02')), weightChecks: w, weightHistory: w, engineFlags }))
    const text = assertEveryKgMatchesTheBlock(snap, w.map((r) => r.weightKg))
    assert.ok(!/\b1\.9 kg|\b1\.9 →/.test(text), 'the loss never reads as steady')
    assert.ok(/latest weight 1\.86 kg \(4\.1 lb\) on Jun 29/.test(text), 'the signalment line: 2 dp with lb (CUL-2326 item 2)')
    assert.ok(/1\.86 kg \(4\.1 lb\) on Jun 29, 2026 on a home scale(, a single reading)?, down from 1\.95 kg \(4\.3 lb\) on (Apr 20|May 4), 2026 on a home scale(, a single reading)? · -0\.09 kg \(-0\.2 lb\), about 5 ?% of body weight/.test(text), text.slice(text.indexOf('owner weigh-in') - 200, text.indexOf('owner weigh-in') + 500))
    assert.ok(/-0\.09 kg/.test(text), 'the tile prints the change at 2 dp (CUL-2326 item 1)')
  }
})

Deno.test('CUL-2326 — a 0.04 kg loss prints "-0.04 kg" on the tile, never "-0.0 kg"', () => {
  idSeq = 0
  const w: ReportWeightCheckInput[] = [
    { eventId: 'z-1', weightKg: 1.9, occurredAt: at('2026-06-01'), source: 'home_scale' },
    { eventId: 'z-2', weightKg: 1.86, occurredAt: at('2026-06-20'), source: 'home_scale' },
  ]
  const snap = assembleReport(baseInput({ events: mealsOn(dayKeys('2026-04-04', '2026-07-02')), weightChecks: w }))
  const html = renderReport(snap)
  assert.ok(/-0\.04<small>&nbsp;kg<\/small>/.test(html), html.slice(html.indexOf('Weight since') - 200, html.indexOf('Weight since') + 200))
  assert.ok(!/-0\.0<small>/.test(html), 'a real loss never reads as no change')
  assert.ok(/&asymp;2% of body weight/.test(html), 'and its whole percent is stated, with no floor')
  assertEveryKgMatchesTheBlock(snap, [1.9, 1.86])
})

Deno.test('CUL-2286 — a kitten that grew then fell reads as a loss from its highest, never a gain from its earliest', () => {
  // Weight lane attack 10b: 1.0 → 2.0 → 1.7 kg. First-to-last read +0.70 kg; the story reads
  // the latest against the highest before it: -0.30 kg, 15%.
  idSeq = 0
  const w: ReportWeightCheckInput[] = [
    { eventId: 'k-1', weightKg: 1.0, occurredAt: at('2026-04-10'), source: 'home_scale' },
    { eventId: 'k-2', weightKg: 2.0, occurredAt: at('2026-05-20'), source: 'clinic' },
    { eventId: 'k-3', weightKg: 1.7, occurredAt: at('2026-06-25'), source: 'clinic' },
  ]
  const input = baseInput({ events: mealsOn(dayKeys('2026-04-04', '2026-07-02')), weightChecks: w })
  input.pet.dateOfBirth = '2026-01-15'
  const snap = assembleReport(input)
  assert.equal(snap.weight.change!.highBefore!.kg, 2.0)
  assert.equal(snap.weight.change!.deltaKg, -0.3)
  assert.equal(snap.weight.change!.pct, 15)
  const text = readAs(renderReport(snap))
  assert.ok(/1\.70 kg \(3\.7 lb\) on Jun 25, 2026 at the vet, down from 2\.00 kg \(4\.4 lb\) on May 20, 2026 at the vet · -0\.30 kg \(-0\.7 lb\), about 15 ?% of body weight/.test(text), text.slice(text.indexOf('owner weigh-in') - 100, text.indexOf('owner weigh-in') + 500))
  assert.ok(!/\+0\.70/.test(text), 'never the first-to-last gain')
})

Deno.test('CUL-2286 — an estimate is never counted as a change end', () => {
  idSeq = 0
  const w: ReportWeightCheckInput[] = [
    { eventId: 'e-1', weightKg: 4.4, occurredAt: at('2026-05-01'), source: 'home_scale' },
    { eventId: 'e-2', weightKg: 3.5, occurredAt: at('2026-06-28'), source: 'estimate' },
  ]
  const snap = assembleReport(baseInput({ events: mealsOn(dayKeys('2026-04-04', '2026-07-02')), weightChecks: w }))
  assert.equal(snap.weight.change!.latest.kg, 4.4)
  assert.equal(snap.weight.change!.highBefore, null, 'one counted reading: no change to state')
  assert.ok(!/of body weight/.test(readAs(renderReport(snap))), 'no change is invented from the estimate')
})

Deno.test('CUL-2286 — a reading after a past window\'s end is not the window\'s change', () => {
  // The story's own 10-minute future slack must not pull a later reading in, and a window that
  // ends in the past reads the change as of its end (the same cut `weightLaneFor` makes).
  idSeq = 0
  const w: ReportWeightCheckInput[] = [
    { eventId: 'p-1', weightKg: 5.0, occurredAt: at('2026-04-10'), source: 'clinic' },
    { eventId: 'p-2', weightKg: 4.8, occurredAt: at('2026-05-10'), source: 'clinic' },
    { eventId: 'p-3', weightKg: 4.0, occurredAt: at('2026-06-30'), source: 'clinic' },
  ]
  const nowMs = Date.parse('2026-05-31T23:59:00Z')
  const change = weightChangeOf(w, new Date(nowMs).toISOString(), '2019-04-01', TZ, true)
  assert.equal(change!.latest.kg, 4.8)
  assert.equal(change!.highBefore!.kg, 5.0)
})

Deno.test('CUL-2286 — without the weight flag, no weight line enters the safety band (BRK-13)', () => {
  idSeq = 0
  const w = losingWeighIns()
  const snap = assembleReport(baseInput({ events: mealsOn(dayKeys('2026-04-04', '2026-07-02')), weightChecks: w, weightHistory: w }))
  assert.ok(!snap.safetyFlags.some((f) => f.kind === 'weight_loss'), 'the key is off: no flag')
  const text = readAs(renderReport(snap))
  const bandStart = text.indexOf('Safety — flags for review')
  const band = bandStart === -1 ? '' : text.slice(bandStart, text.indexOf('At a glance'))
  assert.ok(!/Weight/.test(band), `the band carries no weight line: ${band}`)
  assert.ok(/of body weight/.test(text), 'the change still prints, in the block and the tile')
})

Deno.test('CUL-2286 — an owner estimate is listed, never the latest weigh-in on the tile or the signalment (adversarial pass 1)', () => {
  // Confirmed 5.00/4.98 kg in Feb and 4.00/4.02 kg in Mar, then an estimate of 5.00 kg on Jun 28.
  idSeq = 0
  const w: ReportWeightCheckInput[] = [
    { eventId: 'x-1', weightKg: 5.0, occurredAt: at('2026-02-01'), source: 'home_scale' },
    { eventId: 'x-2', weightKg: 4.98, occurredAt: at('2026-02-08'), source: 'home_scale' },
    { eventId: 'x-3', weightKg: 4.0, occurredAt: at('2026-03-01'), source: 'home_scale' },
    { eventId: 'x-4', weightKg: 4.02, occurredAt: at('2026-03-08'), source: 'home_scale' },
    { eventId: 'x-5', weightKg: 5.0, occurredAt: at('2026-06-28'), source: 'estimate' },
  ]
  const snap = assembleReport(baseInput({ events: mealsOn(dayKeys('2026-04-04', '2026-07-02')), weightChecks: w, weightHistory: w }))
  assert.equal(snap.signalment.latestWeight!.kg, 4.02, 'the signalment names the latest scale reading')
  const text = readAs(renderReport(snap))
  assert.ok(!/Latest weigh-in \(11\.0 lb\)/.test(text), 'the estimate is never the tile\'s latest weigh-in')
  assert.ok(/latest weight 4\.02 kg \(8\.9 lb\) on Mar 8/.test(text), text.slice(text.indexOf('latest weight'), text.indexOf('latest weight') + 80))
  assert.ok(/Owner estimate, not a scale reading and not counted above: 5\.00 kg \(11\.0 lb\) on Jun 28, 2026\./.test(text), 'listed, never counted')
})

Deno.test('CUL-2286 — an estimate saved 30 s after a scale reading never swallows it (adversarial pass 2)', () => {
  idSeq = 0
  const w: ReportWeightCheckInput[] = [
    { eventId: 'q-1', weightKg: 5.0, occurredAt: at('2026-05-01'), source: 'home_scale' },
    { eventId: 'q-2', weightKg: 5.0, occurredAt: at('2026-05-05'), source: 'home_scale' },
    { eventId: 'q-3', weightKg: 4.1, occurredAt: at('2026-06-28', '14:00:00'), source: 'home_scale' },
    { eventId: 'q-4', weightKg: 4.5, occurredAt: at('2026-06-28', '14:00:30'), source: 'estimate' },
  ]
  const snap = assembleReport(baseInput({ events: mealsOn(dayKeys('2026-04-04', '2026-07-02')), weightChecks: w, weightHistory: w }))
  assert.equal(snap.weight.change!.latest.kg, 4.1, 'the 4.10 kg scale reading survives')
  assert.equal(snap.weight.change!.deltaKg, -0.9)
  assert.equal(snap.signalment.latestWeight!.kg, 4.1)
  assert.deepEqual(snap.weight.notCounted.map((e) => e.kg), [4.5], 'and the estimate is still listed')
  const text = readAs(renderReport(snap))
  assert.ok(!/no change/.test(text), 'never "no change" over an 18% loss')
  assert.ok(/-0\.90 kg/.test(text))
})

Deno.test('CUL-2286 — a partial weigh-in pull never carries the noise caveat (adversarial pass 2)', () => {
  // The newest-first cut lost January's 5.00 kg highs, so the story over the remainder reads a
  // 14% loss as 4.50 → 4.30, single, inside the band. With the engine key off nothing flags the cut.
  idSeq = 0
  const w: ReportWeightCheckInput[] = [
    { eventId: 'pp-3', weightKg: 4.5, occurredAt: at('2026-05-01'), source: 'home_scale' },
    { eventId: 'pp-4', weightKg: 4.3, occurredAt: at('2026-06-28'), source: 'home_scale' },
  ]
  const make = (incompletePulls: string[]) => {
    idSeq = 0
    return assembleReport(baseInput({ events: mealsOn(dayKeys('2026-04-04', '2026-07-02')), weightChecks: w, weightHistory: w, incompletePulls }))
  }
  const full = make([])
  assert.equal(full.weight.change!.withinNoise, true, 'the counterexample is live: the remainder reads within_noise')
  assert.ok(/moves about that much on its own/.test(readAs(renderReport(full))), 'non-vacuous: the caveat shows on a complete record')
  const cut = readAs(renderReport(make(['weight_checks'])))
  assert.ok(!/moves about that much on its own/.test(cut), 'never over a record that did not load in full')
  assert.ok(!/inside a home scale/.test(cut))
})

// ── CUL-2480 instance 3: partial doses outside the window still count ───────────────────────────

Deno.test('CUL-2480 — a course whose partial doses all fall before the window still says how many were partial', () => {
  const rec = lateConfiguredCourse()
  // The four doses of Jul 17–18 were partial; the window (Jul 25 – Aug 4) holds none.
  const lifetimeDoses = rec.lifetimeDoses.map((d, i) => (i < 4 ? { ...d, adherence: 'partial' } : d))
  const snap = assembleReport(
    baseInput({
      now: MED_NOW,
      ...rec,
      lifetimeDoses,
      doses: lifetimeDoses,
      requestedWindow: { startDate: '2026-07-25', endDate: '2026-08-04' },
    }),
  )
  const otic = snap.medications.find((m) => m.drugName === 'Motozol')!
  assert.equal(otic.partialDoses, 0, 'the window holds no partial dose')
  assert.equal(otic.lifetimePartialDoses, 4, 'the whole record does')
  const entry = snap.medicationHistory!.entries.find((e) => e.drugName === 'Motozol')!
  assert.equal(entry.partialDoses, 4)
  const html = renderReport(snap).replace(/<[^>]+>/g, '')
  assert.ok(/administered across the whole course, 4 of them partial/.test(html), 'page 1')
  assert.ok(/28 of 28 \(4 partial\)/.test(html), 'the lifetime table')
})

// ── CUL-2512 — a food first logged in the window is a change wherever changes are listed ──

Deno.test('CUL-2512 — a food first logged mid-window reaches the markers, the legend and "Reading the trend"', () => {
  idSeq = 0
  const events = [
    ...dayKeys('2026-03-20', '2026-07-01').map((d) => mealEvent(d, { label: 'House Kibble' })),
    ...['2026-06-10', '2026-06-11', '2026-06-14'].map((d) => mealEvent(d, { label: 'Chicken Treat', foodType: 'treat', format: 'treat', protein: 'chicken' })),
    ...['2026-05-02', '2026-06-12', '2026-06-15', '2026-06-20'].map((d) => makeEvent({ type: 'vomit', occurredAt: at(d, '09:00:00') })),
  ]
  const snap = assembleReport(baseInput({ events }))
  assert.deepEqual(
    snap.windowNewFoods?.map((c) => ({ kind: c.kind, label: c.label, startDate: c.startDate, fedDays: c.fedDays, ongoing: c.ongoing, endInWindow: c.endInWindow })),
    [{ kind: 'new_food', label: 'Chicken Treat (Treat)', startDate: '2026-06-10', fedDays: 3, ongoing: false, endInWindow: null }],
  )
  assert.ok(snap.windowNewFoods![0].bucketIndex !== null, 'it draws a marker')
  // Additive: the builder's interventions are unchanged, so a consumer drawing them as spans is not.
  assert.ok(!snap.concurrentChanges.some((c) => c.kind === 'new_food'))
  const html = renderReport(snap)
  assert.ok(html.includes('<b>One change overlaps this window:</b>'), 'the trend note counts it')
  assert.ok(
    html.includes('Chicken Treat (Treat) (a food first logged in this window) (first logged Jun 10, none earlier in the record this report read; logged as fed on <span class="num">3</span> days in this window)'),
    html.slice(html.indexOf('Reading the trend'), html.indexOf('Reading the trend') + 600),
  )
  assert.ok(html.includes('the food Chicken Treat (Treat), first logged in this window, from Jun 10'), 'the marker legend names it')
  assert.ok(html.includes('new food'), 'the chart marker carries its face')
})

Deno.test('CUL-2512 — a record that starts at the window edge does not call its foods new', () => {
  idSeq = 0
  // Logging begins Jun 1; every food is first logged within NEW_FOOD_MIN_PRIOR_DAYS of the first meal.
  const events = [
    ...dayKeys('2026-06-01', '2026-07-01').map((d) => mealEvent(d, { label: 'House Kibble' })),
    mealEvent('2026-06-03', { label: 'Chicken Treat', foodType: 'treat', format: 'treat' }),
  ]
  assert.deepEqual(assembleReport(baseInput({ events })).windowNewFoods, [])
  // And a food fed before the window is not new inside it.
  const before = [
    ...dayKeys('2026-03-20', '2026-07-01').map((d) => mealEvent(d, { label: 'House Kibble' })),
    mealEvent('2026-03-25', { label: 'Chicken Treat', foodType: 'treat', format: 'treat' }),
    mealEvent('2026-06-10', { label: 'Chicken Treat', foodType: 'treat', format: 'treat' }),
  ]
  assert.deepEqual(assembleReport(baseInput({ events: before })).windowNewFoods, [])
})

Deno.test('CUL-2512 — a food fed alone and in a mixed bowl is one new food, not two', () => {
  idSeq = 0
  const events = [
    ...dayKeys('2026-03-20', '2026-07-01').map((d) => mealEvent(d, { label: 'House Kibble' })),
    mealEvent('2026-06-14', { label: 'Applaws', format: 'wet_canned' }),
  ]
  const bowl = mealEvent('2026-06-10', { label: 'House Kibble' })
  bowl.meal = {
    ...bowl.meal!,
    foodItemId: null,
    bowl: {
      status: 'mix',
      compositionKey: 'k',
      compositionKeyWithRatio: 'k',
      writtenAtMs: null,
      components: [
        { foodItemId: 'Applaws', snapshotLabel: 'Applaws', foodKey: 'applaws', foodType: 'meal', format: 'wet_canned', primaryProtein: null, brand: null, productName: 'Applaws', share: null, normalizedShare: null, shareSource: 'unknown', amountValue: null, amountUnit: null, proteins: [] } as never,
        { foodItemId: 'House Kibble', snapshotLabel: 'House Kibble', foodKey: 'house kibble', foodType: 'meal', format: 'dry_kibble', primaryProtein: null, brand: null, productName: 'House Kibble', share: null, normalizedShare: null, shareSource: 'unknown', amountValue: null, amountUnit: null, proteins: [] } as never,
      ],
    },
  }
  events.push(bowl)
  const foods = assembleReport(baseInput({ events })).windowNewFoods!
  assert.deepEqual(foods.map((c) => [c.label, c.startDate, c.fedDays]), [['Applaws (Wet)', '2026-06-10', 2]])
})

Deno.test('CUL-2512 pass 1 — a permitted extra, or a past trial’s food, first fed in the window is new', () => {
  idSeq = 0
  const events = [
    ...dayKeys('2026-03-20', '2026-07-01').map((d) => mealEvent(d, { label: 'House Kibble' })),
    mealEvent('2026-06-10', { label: 'Chicken Jerky', foodType: 'treat', format: 'treat' }),
  ]
  const trial = (id: string, startedAt: string, endedAt: string | null) => ({
    id, foodItemId: 'House Kibble', startedAt, targetDurationDays: 56, status: endedAt ? 'completed' : 'active', completedAt: endedAt, endedAt, vetName: null, foodLabel: 'House Kibble', primaryProtein: 'duck',
    allowedFoods: [
      { foodItemId: 'House Kibble', foodLabel: 'House Kibble', role: 'primary_diet' as const, allowedFrom: startedAt, allowedUntil: null, primaryProtein: 'duck', brand: null, productName: 'House Kibble', proteins: ['duck'], ingredientsNotes: null },
      { foodItemId: 'Chicken Jerky', foodLabel: 'Chicken Jerky', role: 'permitted_treat' as const, allowedFrom: startedAt, allowedUntil: null, primaryProtein: 'chicken', brand: null, productName: 'Chicken Jerky', proteins: ['chicken'], ingredientsNotes: null },
    ],
  })
  for (const t of [trial('past', '2026-01-02', '2026-02-20'), trial('now', '2026-04-01', null)]) {
    const foods = assembleReport(baseInput({ events, dietTrials: [t] as never })).windowNewFoods!
    assert.deepEqual(foods.map((c) => c.label), ['Chicken Jerky (Treat)'], t.id)
  }
})

Deno.test('CUL-2512 pass 1 — a food with no id is one food fed alone or in a bowl', () => {
  idSeq = 0
  const plainMeal = mealEvent('2026-06-14', { label: 'Applaws', format: 'wet_canned' })
  plainMeal.meal = { ...plainMeal.meal!, foodItemId: null }
  const bowl = mealEvent('2026-06-10', { label: 'House Kibble' })
  bowl.meal = {
    ...bowl.meal!,
    foodItemId: null,
    bowl: {
      status: 'mix', compositionKey: 'k', compositionKeyWithRatio: 'k', writtenAtMs: null,
      components: [
        { foodItemId: null, snapshotLabel: 'Applaws', foodKey: 'applaws', foodType: 'meal', format: 'wet_canned', primaryProtein: null, brand: null, productName: 'Applaws', share: null, normalizedShare: null, shareSource: 'unknown', amountValue: null, amountUnit: null, proteins: [] } as never,
      ],
    },
  }
  const events = [...dayKeys('2026-03-20', '2026-07-01').map((d) => mealEvent(d, { label: 'House Kibble' })), plainMeal, bowl]
  assert.deepEqual(assembleReport(baseInput({ events })).windowNewFoods!.map((c) => [c.label, c.fedDays]), [['Applaws (Wet)', 2]])
})

// ── CUL-2529 instance 5 — partial doses joined to the dosed meal's intake ──────
Deno.test('CUL-2529 — partial doses are joined to the meal each rode in, and the buckets partition them', () => {
  idSeq = 0
  const mealEv = (id: string, date: string, rating: 'picked' | 'all' | null): ReportEventInput =>
    makeEvent({
      id,
      type: 'meal',
      occurredAt: at(date, '08:00:00'),
      meal: {
        foodItemId: null,
        intakeRating: rating,
        quantity: null,
        foodType: 'meal',
        format: null,
        primaryProtein: 'rabbit',
        proteins: ['rabbit'],
        ingredientsNotes: null,
        brand: 'RC',
        productName: 'Wet',
      },
    })
  const dose = (eventId: string, date: string, adherence: string, paired: string | null) => ({
    eventId,
    occurredAt: at(date, '08:05:00'),
    medicationId: 'reg-pred',
    medicationItemId: 'mi-pred',
    adherence,
    doseAmount: '5 mg',
    pairedEventId: paired,
  })
  const snap = assembleReport(
    baseInput({
      events: [mealEv('m1', '2026-06-20', 'picked'), mealEv('m2', '2026-06-21', null), mealEv('m3', '2026-06-22', null), mealEv('m4', '2026-06-23', 'all')],
      medications: [
        {
          id: 'reg-pred',
          medicationItemId: 'mi-pred',
          drugName: 'Prednisolone',
          doseAmount: '5 mg',
          route: 'oral',
          dosesPerDay: 1,
          scheduleNotes: null,
          indication: null,
          prescribedBy: null,
          startedAt: '2026-06-20',
          targetDurationDays: null,
          status: 'active',
          endedAt: null,
          isPrescription: true,
          strength: '5 mg',
        },
      ],
      medicationItems: [
        { id: 'mi-pred', genericName: 'prednisolone', brandName: null, strength: '5 mg', route: 'oral', isPrescription: true, form: 'tablet' },
      ],
      doses: [
        dose('d1', '2026-06-20', 'partial', 'm1'),
        dose('d2', '2026-06-21', 'partial', 'm2'),
        dose('d3', '2026-06-22', 'partial', 'm3'),
        dose('d4', '2026-06-23', 'given', 'm4'), // given, not partial: never counted here
        dose('d5', '2026-06-24', 'partial', null),
        dose('d6', '2026-06-25', 'partial', 'gone'), // paired to an event the report did not read
      ],
    }),
  )
  const m = snap.medications.find((x) => x.drugName === 'Prednisolone')!
  assert.deepEqual(m.partialDoseVehicles, {
    partial: 5,
    inMeal: 3,
    rated: [{ rating: 'picked', n: 1 }],
    unrated: 2,
    pairedUnread: 1,
    notPaired: 1,
  })
  const v = m.partialDoseVehicles!
  assert.equal(v.inMeal + v.pairedUnread + v.notPaired, v.partial, 'the buckets partition the partial doses')
  assert.equal(v.partial, m.lifetimePartialDoses, 'the same population as the partial count the row prints')
})

Deno.test('CUL-2529 — a course with no partial dose carries no vehicle fact (never a zero)', () => {
  assert.equal(partialDoseVehiclesOf([], new Map()), null)
})

Deno.test('CUL-2529 adversarial 1 (QUIET) — a dose paired to the unrated twin of a refused re-log reads the cluster’s worst rating', () => {
  idSeq = 0
  const meal = (id: string, time: string, rating: 'refused' | null): ReportEventInput =>
    makeEvent({
      id,
      type: 'meal',
      occurredAt: at('2026-06-20', time),
      meal: {
        foodItemId: 'food-1',
        intakeRating: rating,
        quantity: null,
        foodType: 'meal',
        format: null,
        primaryProtein: 'rabbit',
        proteins: ['rabbit'],
        ingredientsNotes: null,
        brand: 'RC',
        productName: 'Wet',
      },
    })
  const snap = assembleReport(
    baseInput({
      events: [meal('m1a', '08:00:00', null), meal('m1b', '08:00:30', 'refused')],
      medications: [
        {
          id: 'reg-pred',
          medicationItemId: 'mi-pred',
          drugName: 'Prednisolone',
          doseAmount: '5 mg',
          route: 'oral',
          dosesPerDay: 1,
          scheduleNotes: null,
          indication: null,
          prescribedBy: null,
          startedAt: '2026-06-20',
          targetDurationDays: null,
          status: 'active',
          endedAt: null,
          isPrescription: true,
          strength: '5 mg',
        },
      ],
      medicationItems: [
        { id: 'mi-pred', genericName: 'prednisolone', brandName: null, strength: '5 mg', route: 'oral', isPrescription: true, form: 'tablet' },
      ],
      doses: [
        { eventId: 'd1', occurredAt: at('2026-06-20', '08:05:00'), medicationId: 'reg-pred', medicationItemId: 'mi-pred', adherence: 'partial', doseAmount: '5 mg', pairedEventId: 'm1a' },
      ],
    }),
  )
  const v = snap.medications.find((x) => x.drugName === 'Prednisolone')!.partialDoseVehicles!
  assert.deepEqual(v.rated, [{ rating: 'refused', n: 1 }], 'the twin pair is one refused meal, never "not recorded"')
  assert.equal(v.unrated, 0)
})

// ── CUL-2274 — the weight row never claims the owner was told what Home cannot show ────────────

Deno.test('CUL-2274 — a current weight finding with no Home weight row reads as the app\'s check, never "The owner was told"', () => {
  idSeq = 0
  // The gate this test rests on: Home draws no weight_loss row until PR-37 (CUL-1414) flips it.
  assert.equal(HOME_DRAWS_WEIGHT_ROW, false)
  const weighIns = losingWeighIns()
  const snap = assembleReport(baseInput({ events: mealsOn(dayKeys('2026-04-04', '2026-07-02')), weightChecks: weighIns, weightHistory: weighIns, engineFlags: EN8 }))
  const w = snap.safetyFlags.find((f) => f.kind === 'weight_loss')
  assert.ok(w && w.kind === 'weight_loss' && w.asOf === 'now', JSON.stringify(snap.safetyFlags))
  const html = renderReport(snap)
  const p = readAs(html)
  const row = p.slice(p.indexOf('Weight Weighed'), p.indexOf('Weight Weighed') + 600)
  const ask = w.tier === 'firm' ? 'worth booking a vet visit' : 'worth raising with the vet'
  // The row and its ask print unchanged; only the claim about the owner goes.
  assert.ok(row.includes(`The app's weight check reads it as ${ask}.`), row)
  assert.ok(!/owner was told/i.test(p.slice(p.indexOf('Weight Weighed'))), 'no weight sentence anywhere claims the owner was told')
  assert.ok(!/The owner was told it is worth (booking a vet visit|raising with the vet)/.test(html))
})

// ── CUL-2715 — a refused trial's bottom line says how much was eaten, the weight, and what was fed ──

function refusalCallout(snap: ReturnType<typeof assembleReport>): string {
  const text = plainText(renderReport(snap))
  const i = text.indexOf('Interpreting this record')
  assert.ok(i >= 0, 'the callout rendered')
  return text.slice(i, text.indexOf('Symptom frequency', i))
}

Deno.test('CUL-2715 — the CUL-1823 refusal box states the eaten grade, the missing weigh-in and the off-diet food', () => {
  idSeq = 0
  const box = refusalCallout(cul1823RefusalSnap())
  // The refusal register leads, unchanged, with one clause added: the owner's grade.
  assert.ok(box.includes('Not one rated feeding of the trial diet was finished (0 of 21 finished); the owner rated every one "ate some", so this record documents a refusal rather than an elimination'), box)
  assert.ok(box.includes('No weigh-in is recorded, so any weight change during the refusal is unknown here.'), box)
  assert.ok(box.includes('Also fed off the trial diet: 1 feeding of Hearth Chicken Jerky, carrying chicken, on May 10, 2026 (appendix C; a floor, not a total).'), box)
  // Order: refusal, then the weight gap, then the off-diet fact.
  assert.ok(box.indexOf('finished') < box.indexOf('No weigh-in') && box.indexOf('No weigh-in') < box.indexOf('Also fed'), box)
})

Deno.test('CUL-2813 — beside a refusal, a bowl naming a protein also says its other food was not read; a plain feeding never does', () => {
  idSeq = 0
  const snap = cul1823RefusalSnap()
  const off = snap.trial!.exposures.items.filter((x) => x.classification.offDiet)
  assert.equal(off.length, 1)
  // A plain feeding with a named protein and no stored `panelWasRead` (a copy from before the field):
  // it has proteins on file by construction, so nothing is said to be unread.
  delete (off[0] as Partial<typeof off[0]>).panelWasRead
  assert.ok(!refusalCallout(snap).includes('not read'), refusalCallout(snap))
  // The same feeding as a bowl whose second off-diet food has no ingredients on file (the shape
  // `mixedBowl.test.ts` builds through the pipeline): both halves print.
  off[0].classification = { ...off[0].classification, components: [off[0].classification, off[0].classification] }
  off[0].panelWasRead = false
  const box = refusalCallout(snap)
  assert.ok(
    box.includes('Also fed off the trial diet: 1 feeding of Hearth Chicken Jerky, carrying chicken; a second food in the same bowl has no protein on file, on May 10, 2026 (appendix C; a floor, not a total).'),
    box,
  )
})

Deno.test('CUL-2813 — beside a refusal, a food named by one feeding\'s protein still counts its unread feedings', () => {
  idSeq = 0
  const snap = cul1823RefusalSnap()
  const ex = snap.trial!.exposures
  const off = ex.items.filter((x) => x.classification.offDiet)
  // A second feeding under the same label with nothing on file (two library rows sharing a label).
  ex.items.push({ ...structuredClone(off[0]), eventId: 'unread-twin', classification: { ...off[0].classification, antigens: [] }, panelWasRead: false })
  ex.offDiet += 1
  const box = refusalCallout(snap)
  assert.ok(box.includes('2 feedings of Hearth Chicken Jerky, carrying chicken; ingredient list not read for 1 of these feedings,'), box)
})

Deno.test('CUL-2715 — mixed grades are listed, never collapsed to one word', () => {
  idSeq = 0
  const events = [
    ...dailyMeals('2026-05-08', '2026-05-24', 'some'),
    ...dailyMeals('2026-05-25', '2026-05-28', null).map((e) => ({ ...e, meal: { ...e.meal!, intakeRating: 'refused' } })),
  ] as ReportEventInput[]
  const snap = assembleReport(baseInput({
    requestedWindow: { startDate: '2026-05-08', endDate: '2026-05-28' },
    dietTrials: [cul1779Trial({ status: 'abandoned', stoppedReason: 'refused', endedAt: '2026-05-28' })],
    events,
  }))
  const box = refusalCallout(snap)
  assert.ok(/0 of 21 finished\); the owner rated them "ate some" × 17 · "refused" × 4 ,/.test(box), box)
})

Deno.test('CUL-2715 — a weigh-in during the trial: no missing-weight clause', () => {
  idSeq = 0
  const weighIns: ReportWeightCheckInput[] = [
    { eventId: 'w-1', weightKg: 4.0, occurredAt: at('2026-05-09'), source: 'home_scale' },
    { eventId: 'w-2', weightKg: 4.0, occurredAt: at('2026-05-20'), source: 'home_scale' },
  ]
  const snap = assembleReport(baseInput({
    requestedWindow: { startDate: '2026-05-08', endDate: '2026-05-28' },
    dietTrials: [cul1779Trial({ status: 'abandoned', stoppedReason: 'refused', endedAt: '2026-05-28' })],
    events: dailyMeals('2026-05-08', '2026-05-28', 'some'),
    weightChecks: weighIns,
    weightHistory: weighIns,
  }))
  const box = refusalCallout(snap)
  assert.ok(box.includes('the owner rated every one "ate some"'), box)
  assert.ok(!/No weigh-in is recorded/.test(box), box)
})

Deno.test('CUL-2715 — the latest weigh-in predates the trial: the gap is stated with its date', () => {
  idSeq = 0
  const weighIns: ReportWeightCheckInput[] = [{ eventId: 'w-1', weightKg: 4.0, occurredAt: at('2026-04-20'), source: 'clinic' }]
  const snap = assembleReport(baseInput({
    requestedWindow: { startDate: '2026-05-08', endDate: '2026-05-28' },
    dietTrials: [cul1779Trial({ status: 'abandoned', stoppedReason: 'refused', endedAt: '2026-05-28' })],
    events: dailyMeals('2026-05-08', '2026-05-28', 'some'),
    weightChecks: weighIns,
    weightHistory: weighIns,
  }))
  const box = refusalCallout(snap)
  assert.ok(box.includes('No weigh-in is recorded since the trial began (the latest is from Apr 20, 2026), so any weight change during the refusal is unknown here.'), box)
})

Deno.test('CUL-2715 adv — a rival food rated "ate it all" never lends its grades to the trial diet\'s total refusal', () => {
  idSeq = 0
  // The adversarial pass's counterexample: the trial diet logged with no food type (in the refusal
  // fact, outside the meal rows) and refused 21 times, beside another meal food finished 21 times.
  const trialDiet = dailyMeals('2026-05-08', '2026-05-28', null).map((e) => ({ ...e, meal: { ...e.meal!, foodType: null, intakeRating: 'refused' } }))
  const rival = dailyMeals('2026-05-08', '2026-05-28', 'all').map((e) => ({ ...e, occurredAt: e.occurredAt.replace('T14:', 'T19:'), meal: { ...e.meal!, foodItemId: 'rival', primaryProtein: 'chicken', proteins: ['chicken'], ingredientsNotes: 'Chicken.' } }))
  const snap = assembleReport(baseInput({
    requestedWindow: { startDate: '2026-05-08', endDate: '2026-05-28' },
    dietTrials: [cul1779Trial({ status: 'abandoned', stoppedReason: 'refused', endedAt: '2026-05-28' })],
    events: [...trialDiet, ...rival] as ReportEventInput[],
  }))
  const box = refusalCallout(snap)
  assert.ok(/Not one rated feeding of the trial diet was finished \(0 of \d+ finished\)/.test(box), box)
  assert.ok(!/ate it all/.test(box), box)
  // The grades named are the trial diet's own, or none.
  assert.ok(!/the owner rated/.test(box) || /the owner rated every one "refused"/.test(box), box)
})

Deno.test('CUL-2715 adv — a trial that began before the window: a weigh-in inside the trial is never "before the trial began"', () => {
  idSeq = 0
  const weighIns: ReportWeightCheckInput[] = [{ eventId: 'w-1', weightKg: 4.0, occurredAt: at('2026-04-15'), source: 'clinic' }]
  const snap = assembleReport(baseInput({
    requestedWindow: { startDate: '2026-05-08', endDate: '2026-05-28' },
    dietTrials: [cul1779Trial({ startedAt: '2026-04-01', status: 'abandoned', stoppedReason: 'refused', endedAt: '2026-05-28' })],
    events: dailyMeals('2026-04-01', '2026-05-28', 'some'),
    weightChecks: weighIns,
    weightHistory: weighIns,
  }))
  const box = refusalCallout(snap)
  assert.ok(/documents a refusal/.test(box), `non-vacuity: the refusal sentence rendered: ${box}`)
  assert.ok(!/since the trial began/.test(box), box)
})

Deno.test('CUL-2715 adv 2 — a trial-diet treat logged before the first meal day is never graded beside the refusal', () => {
  idSeq = 0
  // Adversarial pass 2: a feeding outside the refusal fact's range (before the first logged meal day)
  // must not lend its grade, even when the counts coincide.
  const early = proteinMeal({ occurredAt: at('2026-05-08', '09:00:00'), foodItemId: 'f-trial', foodType: 'treat', format: 'treat', primaryProtein: 'duck', proteins: ['duck'], ingredientsNotes: 'Duck, duck meal, brewers rice.', extractionConfidence: { proteins: 0.9 }, intakeRating: 'some' })
  const snap = assembleReport(baseInput({
    requestedWindow: { startDate: '2026-05-08', endDate: '2026-05-28' },
    dietTrials: [cul1779Trial({ status: 'abandoned', stoppedReason: 'refused', endedAt: '2026-05-28' })],
    events: [
      early,
      ...dailyMeals('2026-05-10', '2026-05-28', null).map((e) => ({ ...e, meal: { ...e.meal!, intakeRating: 'refused' } })),
    ] as ReportEventInput[],
  }))
  const grades = snap.trial?.trialDietIntakeGrades ?? []
  assert.ok(!grades.some((g) => g.rating === 'some'), `the early treat is outside the fact's range: ${JSON.stringify(grades)}`)
  const box = refusalCallout(snap)
  assert.ok(!/ate some/.test(box), box)
})

// ── Visit summary PR-15 (CUL-3036): the S4 split in the report's own detection (CUL-3054) ──
// The report runs its own detection, so it takes the Signal's rule on the same key: a course a
// summary made with no dose logged builds no confounder window; every other section still reads
// it. Flag off (or a dose pull that did not read to the end) is the shipped report.
Deno.test('Visit summary PR-15 — a dose-less summary course builds no confounder window under engines_v3_visit_origin', () => {
  const VO: EngineFlags = { on: ['engines_v3_visit_origin'], readOk: true }
  const made = apoCourse({ visitOrigin: 'summary_made', endedAt: null, status: 'active' })
  const windows = (over: Partial<ReportInput>) =>
    (buildDetectionInput(baseInput({ medications: [made], lifetimeDoses: [], ...over }), resolveScope(baseInput()), [], new Set()).medicationWindows ?? [])
      .filter((w) => w.activeFrom === made.startedAt).length

  assert.equal(windows({}), 1, 'flag off: the course is a confounder, as shipped')
  assert.equal(windows({ engineFlags: VO }), 0, 'flag on, no dose logged: no window')
  assert.equal(windows({ engineFlags: VO, lifetimeDoses: [apoDose('2026-01-03', 'given')] }), 1, 'a dose logged, at any date: a confounder again')
  assert.equal(windows({ engineFlags: VO, lifetimeDoses: [apoDose('2026-06-12', 'partial')] }), 1, 'a partial dose credits the course')
  assert.equal(windows({ engineFlags: VO, lifetimeDoses: [apoDose('2026-06-12', 'missed'), apoDose('2026-06-13', 'refused')] }), 0, 'missed and refused are no evidence it was given')
  assert.equal(windows({ engineFlags: VO, lifetimeDoses: [apoDose('2026-06-12', 'given', { regimen: null })] }), 0, 'a loose dose credits no course')
  assert.equal(windows({ engineFlags: VO, incompletePulls: ['medication_administrations'] }), 1, 'a dose pull short of the end excludes nothing')
  assert.equal(windows({ engineFlags: VO, lifetimeDoses: undefined }), 1, 'no dose history handed in excludes nothing')
  assert.equal(
    windows({ engineFlags: VO, medications: [apoCourse({ visitOrigin: 'summary_added', endedAt: null, status: 'active' })] }),
    1,
    'a course added from a summary confounds as before',
  )
})

Deno.test('Visit summary PR-15 — the excluded course still reaches the report\'s medication sections', () => {
  const VO: EngineFlags = { on: ['engines_v3_visit_origin'], readOk: true }
  const made = apoCourse({ visitOrigin: 'summary_made' })
  const snap = assembleReport(baseInput({ medications: [made], lifetimeDoses: [], engineFlags: VO }))
  assert.equal(snap.medications.some((m) => m.regimenId === made.id), true)
  const src = Deno.readTextFileSync(new URL('./index.ts', import.meta.url))
  assert.match(src, /'status, ended_at, vet_visit_id, visit_origin, medication_items\(is_prescription, strength\)'/)
})
