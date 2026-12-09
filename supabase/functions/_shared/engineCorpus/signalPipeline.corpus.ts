// The Engines v3 guard corpus: the Signal pipeline (Engines v3 PR-11b, CUL-1267).
//
// HAND-BUILT, NEVER EXPORTED. Every row below was written by hand to state one scenario;
// none came from a real pet's record, and none may (real-record exports never enter the
// repo: the engine-replay README, PMD-12 / CUL-1313). It lives under supabase/functions/
// because that is the only tree CI's Deno job reads (ci.yml `--allow-read`).
//
// Rows are in the shape PostgREST hands generate-signal/index.ts (snake_case, embeds as
// objects), so a case exercises the mapping as well as the engine. Each case states, by
// hand, the finding types the shipped pipeline puts in the cache row (stand-down markers
// included, in order) and any mapping fact the case exists for. They are the flag-off
// expectations: what EN-F promises every account not on an allowlist keeps. A Signal phase
// that adds a key adds each case's flag-on expectation beside it, as PR-13a does for the
// vomit corpus.
//
// PR-15 (CUL-508) writes the synthetic population beside this file; it does not edit it.

import { EMPTY_CARE_RECORD } from '../../generate-signal/careState.ts'
import type { CareContextFacts } from '../../generate-signal/careContext.ts'
import type {
  ArrangementRow,
  CareRecord,
  IncidentAnalysisRow,
  MealEventRow,
  MedDoseEventRow,
  PriorSignal,
  RegimenRow,
  SignalRows,
  SymptomRow,
} from '../../generate-signal/pipeline.ts'

export interface SignalPipelineCase {
  name: string
  nowIso: string
  rows: SignalRows
  prior: PriorSignal | null
  // The cache row's `findings[].finding.type`, in order, stated by hand.
  expectedTypes: string[]
  // A fact about the mapping or the run this case exists to pin, checked by the guard.
  expect?: {
    dietTrialActive?: boolean
    vehicleMealIds?: string[]
    medicationWindowCount?: number
    isBuilding?: boolean
    hasRecentActivity?: boolean
  }
}

const DAY = 86_400_000
export const NOW = '2026-09-10T12:00:00.000Z'
const NOW_MS = Date.parse(NOW)

// ISO for `days` before NOW at `hour`:00 UTC, in PostgREST's `+00:00` spelling when asked
// (the pipeline parses every instant, C-40).
const ago = (days: number, hour = 11, spelling: 'Z' | '+00:00' = 'Z'): string => {
  const d = new Date(NOW_MS - days * DAY)
  d.setUTCHours(hour, 0, 0, 0)
  const iso = d.toISOString()
  return spelling === 'Z' ? iso : iso.replace('.000Z', '+00:00')
}

let seq = 0
const id = (prefix: string) => `${prefix}-${String(++seq).padStart(4, '0')}`

const KIBBLE = {
  primary_protein: 'chicken',
  proteins: ['chicken'],
  food_type: 'meal',
  format: 'dry',
  brand: 'Acme',
  product_name: 'Chicken Kibble',
}
const TREAT = {
  primary_protein: 'beef',
  proteins: ['beef'],
  food_type: 'treat',
  format: 'treat',
  brand: 'Acme',
  product_name: 'Beef Bites',
}

const meal = (
  days: number,
  rating: string | null = 'all',
  food: typeof KIBBLE = KIBBLE,
  hour = 8,
  mealId = id('meal'),
): MealEventRow => ({
  id: mealId,
  occurred_at: ago(days, hour),
  occurred_at_confidence: null,
  meals: { food_item_id: food === KIBBLE ? 'food-kibble' : 'food-treat', intake_rating: rating, food_items: food },
})
const mealsDaily = (from: number, to: number, rating: string | null = 'all'): MealEventRow[] => {
  const out: MealEventRow[] = []
  for (let d = from; d <= to; d++) out.push(meal(d, rating))
  return out
}
const symptom = (type: string, days: number, hour = 11): SymptomRow => ({
  id: id(type),
  event_type: type,
  occurred_at: ago(days, hour, days % 2 === 0 ? 'Z' : '+00:00'),
  occurred_at_confidence: 'witnessed',
  severity: null,
})
// A q2-day course of `type` from `newest` to `oldest` days ago.
const courseQ2 = (type: string, newest: number, oldest: number): SymptomRow[] => {
  const out: SymptomRow[] = []
  for (let d = newest; d <= oldest; d += 2) out.push(symptom(type, d))
  return out
}

const EMPTY = {
  symptoms: [] as SymptomRow[],
  meals: [] as MealEventRow[],
  activeTrials: [],
  arrangements: [] as ArrangementRow[],
  timezone: null,
  regimens: [] as RegimenRow[],
  doseEvents: [] as MedDoseEventRow[],
  incidentAnalyses: [] as IncidentAnalysisRow[],
}
const dog = { name: 'Rex', species: 'dog' }
const cat = { name: 'Miso', species: 'cat' }

// The critique's GAP-5 counterexample (CUL-1311, Dr. Chen), for PR-14d (CUL-1410): a cat quiet
// last week (meals logged every day, no vomit) vomits Monday, Tuesday and Wednesday mornings in
// Los Angeles; the Signal runs Thursday at 5 am local. Three vomits is below the count arm, so the
// persistence arm (three days running) is what fires, at the 'today' ask. With `photos`, each
// vomit carries a completed read that shows nothing flagged, which must not quiet it: the
// per-incident read counts only 2 in 4 h and 3 in 24 h, and these are a day apart.
function GAP5_COUNTEREXAMPLE(photos: boolean): SignalPipelineCase {
  const mornings = [3, 2, 1].map((d) => ({ id: `gap5-vomit-${photos ? 'photo' : 'plain'}-${d}`, at: ago(d, 15, '+00:00') }))
  return {
    name: `a quiet cat vomits Monday, Tuesday and Wednesday, ${photos ? 'each with a clean photo read' : 'no photos'} (GAP-5)`,
    nowIso: NOW,
    rows: {
      pet: cat,
      ...EMPTY,
      timezone: 'America/Los_Angeles',
      symptoms: mornings.map((m) => ({ id: m.id, event_type: 'vomit', occurred_at: m.at, occurred_at_confidence: 'witnessed', severity: null })),
      meals: mealsDaily(0, 20),
      incidentAnalyses: photos
        ? mornings.map((m) => ({
          event_id: m.id,
          incident_type: 'vomit',
          status: 'completed',
          blood_present: 'none_visible',
          stool_blood_present: null,
          foreign_material_present: 'no',
          contents: ['food'],
          bile_present: 'no',
          events: { occurred_at: m.at },
        }))
        : [],
    },
    prior: null,
    // ④ fires too (three against a logged zero) and Home drops it under the burden card.
    expectedTypes: ['symptom_burden'],
  }
}

// The chronicity card as the previous run cached it (the stand-down's memory).
const priorChronicityRow = (engineFlags: unknown): PriorSignal => ({
  findings: [
    {
      rank: 0,
      text: 'Rex has vomited on and off for six weeks. Worth a call to your vet.',
      finding: {
        type: 'symptom_chronicity',
        priorityClass: 'safety',
        symptomType: 'vomit',
        episodeCount: 21,
        spanDays: 42,
        activeWeeks: 6,
        symptomDays: 21,
        daysSinceLastEpisode: 14,
        firstOnsetIso: ago(56),
        tier: 'firm',
        windowDays: 56,
        associationalOnly: true,
      },
    },
  ],
  generatedAt: new Date(NOW_MS - DAY).toISOString(),
  engineFlags,
})

// The golden stand-down shape (standDown.test.ts): a q2-day vomiting course whose last
// episode was 15 days ago, one past the 14-day recency floor, with meals logged every day
// across the gap. Silent under the real floors; the prior card makes it a stand-down.
const stoppedCourse = (): Omit<SignalRows, 'pet'> => ({
  ...EMPTY,
  symptoms: courseQ2('vomit', 15, 55),
  meals: mealsDaily(0, 15),
})

const vehicleMealId = 'meal-vehicle'
// Visit summary PR-15: the case and course the S4 split's guard reads by name.
export const SUMMARY_COURSE_CASE = 'a course saved from a visit with no dose logged, over a flare (S4 split)'
export const SUMMARY_COURSE_ID = 'reg-summary-1'
export const SUMMARY_COURSE_CAP_CASE = 'a course saved from a visit with no dose logged, running throughout (S4 split, the tier cap)'
export const SUMMARY_COURSE_CAP_ID = 'reg-summary-2'

export const SIGNAL_PIPELINE_CORPUS: SignalPipelineCase[] = [
  {
    name: 'a new pet with nothing logged',
    nowIso: NOW,
    rows: { pet: dog, ...EMPTY },
    prior: null,
    expectedTypes: [],
    expect: { isBuilding: true, hasRecentActivity: false },
  },
  {
    name: 'a dog eating well every day, no symptoms',
    nowIso: NOW,
    rows: { pet: dog, ...EMPTY, meals: mealsDaily(0, 20) },
    prior: null,
    expectedTypes: [],
    expect: { isBuilding: true, hasRecentActivity: true },
  },
  {
    name: 'a q2-day vomiting course, still going, meals daily',
    nowIso: NOW,
    rows: { pet: dog, ...EMPTY, symptoms: courseQ2('vomit', 1, 55), meals: mealsDaily(0, 55) },
    prior: null,
    expectedTypes: ['symptom_chronicity'],
    expect: { isBuilding: false },
  },
  {
    name: 'the stopped course, the previous card was chronicity: a stand-down',
    nowIso: NOW,
    rows: { pet: dog, ...stoppedCourse() },
    prior: priorChronicityRow([]),
    expectedTypes: ['stood_down'],
  },
  {
    name: 'the stopped course, the previous row pre-dates the stamps (engine_flags NULL)',
    nowIso: NOW,
    rows: { pet: dog, ...stoppedCourse() },
    prior: priorChronicityRow(null),
    expectedTypes: ['stood_down'],
  },
  {
    name: 'the stopped course, the previous row ran under another key (the Signal reads none yet)',
    nowIso: NOW,
    rows: { pet: dog, ...stoppedCourse() },
    prior: priorChronicityRow(['engines_v3_en0']),
    expectedTypes: ['stood_down'],
  },
  {
    name: 'the stopped course, the previous row could not be read',
    nowIso: NOW,
    rows: { pet: dog, ...stoppedCourse() },
    prior: null,
    expectedTypes: [],
  },
  {
    name: 'the stopped course, the previous row is malformed',
    nowIso: NOW,
    rows: { pet: dog, ...stoppedCourse() },
    prior: { findings: 'not an array', generatedAt: 'not a date', engineFlags: 7 },
    expectedTypes: [],
  },
  {
    name: 'a photographed vomit showing fresh blood, yesterday',
    nowIso: NOW,
    rows: {
      pet: dog,
      ...EMPTY,
      symptoms: [{ ...symptom('vomit', 1), id: 'vomit-blood' }],
      meals: mealsDaily(0, 10),
      incidentAnalyses: [
        {
          event_id: 'vomit-blood',
          incident_type: 'vomit',
          status: 'completed',
          blood_present: 'fresh_red',
          stool_blood_present: null,
          foreign_material_present: 'no',
          contents: ['food'],
          bile_present: 'no',
          events: { occurred_at: ago(1, 11, '+00:00') },
        },
      ],
    },
    prior: null,
    expectedTypes: ['incident_red_flag'],
  },
  {
    name: 'a cat that ate everything for two weeks and refused both meals yesterday',
    nowIso: NOW,
    rows: {
      pet: cat,
      ...EMPTY,
      meals: [...mealsDaily(2, 16, 'all'), meal(1, 'refused', KIBBLE, 8), meal(1, 'refused', KIBBLE, 18)],
    },
    prior: null,
    // Two intake cards: the refused food, and yesterday as a low day (CUL-94: with no rated meal
    // yet today, the day-count arm judges yesterday instead of an empty UTC today).
    expectedTypes: ['intake_decline', 'intake_decline'],
  },
  {
    // I5 (Engines v3 PR-30s, CUL-1725): the critique's alternate-night refuser. Breakfast eaten
    // every day, dinner turned down on two nights and a witnessed vomit 20 minutes later each time.
    // Detector ② stays quiet (the latest bowl was eaten, and no day is in its recent window), so
    // flag off this case has no intake card; under engines_v3_en5 it gains one ((c-en5)).
    name: 'a cat that turns down dinner and vomits 20 minutes later, on two nights',
    nowIso: NOW,
    rows: {
      pet: cat,
      ...EMPTY,
      // I5 needs the owner's zone to count days (silent without one, like ⑥).
      timezone: 'UTC',
      meals: [...mealsDaily(1, 16, 'all'), meal(2, 'refused', KIBBLE, 18), meal(4, 'refused', KIBBLE, 18)],
      symptoms: [2, 4].map((d) => ({
        id: id('vomit'),
        event_type: 'vomit',
        occurred_at: new Date(Date.parse(ago(d, 18)) + 20 * 60_000).toISOString(),
        occurred_at_confidence: 'witnessed',
        severity: null,
      })),
    },
    prior: null,
    expectedTypes: ['symptom_worsening'],
  },
  {
    name: 'a diet trial in its third week, nothing else of note',
    nowIso: NOW,
    rows: {
      pet: dog,
      ...EMPTY,
      meals: mealsDaily(0, 20),
      activeTrials: [{ started_at: ago(20, 0).slice(0, 10), target_duration_days: 56 }],
    },
    prior: null,
    expectedTypes: [],
    expect: { dietTrialActive: true },
  },
  {
    name: 'a diet trial whose target ran out months ago (status still active)',
    nowIso: NOW,
    rows: {
      pet: dog,
      ...EMPTY,
      meals: mealsDaily(0, 20),
      activeTrials: [{ started_at: ago(150, 0).slice(0, 10), target_duration_days: 56 }],
    },
    prior: null,
    expectedTypes: [],
    expect: { dietTrialActive: false },
  },
  {
    name: 'a pill in a treat: the treat is the drug vehicle; a refused dose is not on board',
    nowIso: NOW,
    rows: {
      pet: dog,
      ...EMPTY,
      meals: [...mealsDaily(0, 10), meal(2, 'all', TREAT, 9, vehicleMealId)],
      regimens: [
        { id: 'reg-1', drug_name: 'Metronidazole', medication_item_id: 'med-1', started_at: ago(5, 0).slice(0, 10), ended_at: null },
      ],
      doseEvents: [
        {
          occurred_at: ago(2, 9),
          medication_administrations: {
            medication_id: 'reg-1',
            medication_item_id: 'med-1',
            medication_items: { generic_name: 'metronidazole', brand_name: null },
            adherence: 'given',
            paired_event_id: vehicleMealId,
          },
        },
        {
          occurred_at: ago(1, 9),
          medication_administrations: {
            medication_id: 'reg-1',
            medication_item_id: 'med-1',
            medication_items: { generic_name: 'metronidazole', brand_name: null },
            adherence: 'refused',
            paired_event_id: null,
          },
        },
      ],
    },
    prior: null,
    expectedTypes: [],
    // The regimen span plus the given dose; the refused dose is dropped.
    expect: { vehicleMealIds: [vehicleMealId], medicationWindowCount: 2 },
  },
  // ── Visit summary PR-15 (CUL-3036; S4 split, CUL-3054) ──
  // A course the owner saved from a visit summary, with no dose ever logged against it, running
  // exactly over a four-day vomit flare on which a beef treat was the only new food. Flag off it
  // is a case-enriched confounder and suppresses "beef -> vomit", as any course does. Under
  // engines_v3_visit_origin, with no dose credited, it builds no window and beef surfaces; a dose
  // logged against it puts it back (signalPipeline.test.ts (c-visit-origin)).
  {
    name: SUMMARY_COURSE_CASE,
    nowIso: NOW,
    rows: {
      pet: dog,
      ...EMPTY,
      meals: [...mealsDaily(0, 20), ...[11, 12, 13, 14].map((d) => meal(d, 'all', TREAT, 10))],
      symptoms: [11, 12, 13, 14].map((d) => symptom('vomit', d)),
      regimens: [
        { id: SUMMARY_COURSE_ID, drug_name: 'Motozol', medication_item_id: null, started_at: ago(14, 0).slice(0, 10), ended_at: ago(11, 0).slice(0, 10), visit_origin: 'summary_made' },
      ],
    },
    prior: null,
    expectedTypes: [],
    expect: { medicationWindowCount: 1 },
  },
  // The tier cap half: the same kind of course, running the whole time (concordant), over six clean
  // beef pairs. Flag off it caps the beef correlation at Early; under the key, undosed, it does not.
  {
    name: SUMMARY_COURSE_CAP_CASE,
    nowIso: NOW,
    rows: {
      pet: dog,
      ...EMPTY,
      meals: [...mealsDaily(0, 12), ...[1, 2, 3, 4, 5, 6].map((d) => meal(d, 'all', TREAT, 10))],
      symptoms: [1, 2, 3, 4, 5, 6].map((d) => symptom('vomit', d)),
      regimens: [
        { id: SUMMARY_COURSE_CAP_ID, drug_name: 'Motozol', medication_item_id: null, started_at: ago(30, 0).slice(0, 10), ended_at: null, visit_origin: 'summary_made' },
      ],
    },
    prior: null,
    expectedTypes: ['symptom_burden', 'food_symptom_correlation'],
    expect: { medicationWindowCount: 1 },
  },
  // ── Engines v3 PR-09 (CUL-989): the shapes the incomplete-read rule acts on ──
  // Before these the corpus fired no reflection, no worsening and no trial response, so the
  // with-and-without diff (signalPipeline.test.ts (g)–(i)) would have withheld nothing and
  // floored nothing, and passed over an empty set.
  {
    name: 'a quieter week than the last (the reflection an incomplete read withholds)',
    nowIso: NOW,
    rows: {
      pet: dog,
      ...EMPTY,
      symptoms: [symptom('vomit', 1), symptom('vomit', 3), symptom('vomit', 8), symptom('vomit', 10), symptom('vomit', 12)],
      meals: mealsDaily(0, 29),
    },
    prior: null,
    expectedTypes: ['reflection'],
  },
  {
    // Five vomits this week against one the week before. Before PR-14d this was ④'s firm card;
    // the burden card (CUL-1410) now leads, and Home drops the same-sign ④ under it. Every firm
    // ④ (4+ symptom days) is at least 4 vomits, so on Home a firm ④ for vomit is always the
    // burden card now; the vet report keeps ④ (it runs detectSignals and reads no burden type).
    name: 'vomiting on five of the last seven days (the burden card an incomplete read floors)',
    nowIso: NOW,
    rows: {
      pet: dog,
      ...EMPTY,
      symptoms: [1, 2, 3, 4, 5, 10].map((d) => symptom('vomit', d)),
      meals: mealsDaily(0, 29),
    },
    prior: null,
    expectedTypes: ['symptom_burden'],
  },
  {
    // CUL-2022: the same burden week with loose stool going from 0 to 3 behind it. ④'s one card
    // is vomiting's and Home drops it under the burden card, so before the re-pick the loose-stool
    // rise was flagged nowhere. Now its card takes the dropped one's slot.
    name: 'a burden week of vomiting with loose stool rising behind it (the re-picked worsening)',
    nowIso: NOW,
    rows: {
      pet: dog,
      ...EMPTY,
      symptoms: [...[1, 2, 3, 4, 5, 10].map((d) => symptom('vomit', d)), ...[1, 3, 5].map((d) => symptom('diarrhea', d, 20))],
      meals: mealsDaily(0, 29),
    },
    prior: null,
    expectedTypes: ['symptom_burden', 'symptom_worsening'],
  },
  {
    // A rise below both burden arms: three vomits on separate, non-consecutive days against one.
    // ④ keeps its card here, so the corpus still holds the worsening an incomplete read floors.
    name: 'three vomits on separate days after one last week (the worsening an incomplete read floors)',
    nowIso: NOW,
    rows: {
      pet: dog,
      ...EMPTY,
      symptoms: [1, 3, 5, 10].map((d) => symptom('vomit', d)),
      meals: mealsDaily(0, 29),
    },
    prior: null,
    expectedTypes: ['symptom_worsening'],
  },
  GAP5_COUNTEREXAMPLE(false),
  GAP5_COUNTEREXAMPLE(true),
  {
    name: 'a recurring course, fewer episodes on the trial than before it',
    nowIso: NOW,
    rows: {
      pet: dog,
      ...EMPTY,
      symptoms: [...Array.from({ length: 14 }, (_, i) => symptom('vomit', 30 + i * 3)), symptom('vomit', 5), symptom('vomit', 20)],
      meals: mealsDaily(0, 79),
      activeTrials: [{ started_at: ago(28, 0).slice(0, 10), target_duration_days: 56 }],
    },
    prior: null,
    expectedTypes: ['symptom_chronicity', 'trial_response'],
    expect: { dietTrialActive: true },
  },
]

// A populated care record (EN-9, PR-23): a "My vet knows" answer about vomiting three days ago,
// a retracted answer about diarrhea, lethargy rows, and an appointment four days out. The
// flag-off guard hands it in with every flag state, so a gate that leaked would show.
export const POPULATED_CARE_RECORD: CareRecord = {
  acknowledgements: [
    { id: 'ack-1', sign: 'vomit', source: 'my_vet_knows', anchorOn: ago(3).slice(0, 10), createdAt: ago(3, 19), retracts: null, trial: null, course: null, visit: null },
    { id: 'ack-2', sign: 'diarrhea', source: 'my_vet_knows', anchorOn: ago(9).slice(0, 10), createdAt: ago(9, 19), retracts: null, trial: null, course: null, visit: null },
    { id: 'ack-3', sign: 'diarrhea', source: 'my_vet_knows', anchorOn: ago(8).slice(0, 10), createdAt: ago(8, 19), retracts: 'ack-2', trial: null, course: null, visit: null },
  ],
  appointments: [
    { id: 'appt-1', scheduledAt: ago(-4, 15), cancelledAt: null, deletedAt: null, possibleRecheckPhantom: false, attendance: 'unlinked' },
  ],
  lethargyAt: [ago(2, 9), ago(1, 9)],
  history: null,
}
export { EMPTY_CARE_RECORD }

// EN-10 (PR-22): the facts the shell reads while engines_v3_en10 is on. A visit 10 days ago,
// something logged every day of the lookback, read from the shell's 180-day lookback. The
// flag-off guard hands these in with every flag state, so a gate that leaked would show.
export const POPULATED_CARE_CONTEXT_FACTS: CareContextFacts = {
  lastVisitOn: ago(10).slice(0, 10),
  // The visit is a contact too (CUL-2765): the last contact of any channel is the same day.
  lastContactOn: ago(10).slice(0, 10),
  loggedAt: Array.from({ length: 170 }, (_, i) => ago(i, 8)),
  readSinceIso: new Date(NOW_MS - 180 * DAY).toISOString(),
}
