// Today's shipped Signal, run over the same made up pets as the clue engine, so the two can be compared.
//
// It imports the live pipeline unchanged and gives it the rows its own reads would have returned at T:
// what had been typed in by then, 180 days back, with the switches the first account to get everything
// has on. The live engine never receives the time a row was typed in, so it is not handed over here.

import { runSignalPipeline, templatePayload, type SignalPayload, type SignalPipelineInput } from '../../supabase/functions/generate-signal/pipeline.ts'
import { CORRELATION_SYMPTOM_TYPES } from '../../supabase/functions/generate-signal/detection.ts'
import { EMPTY_CARE_RECORD, type AckFact } from '../../supabase/functions/generate-signal/careState.ts'
import type { EngineFlags } from '../../supabase/functions/_shared/engineFlags.ts'
import { DAY, LOOKBACK_DAYS, type ClueRecord } from './clueRecord.ts'

/** Every engine switch that is on for the first account today. */
export const LIVE_FLAGS: EngineFlags = {
  on: ['engines_v3_en0', 'engines_v3_en3', 'engines_v3_en4', 'engines_v3_en5', 'engines_v3_en8', 'engines_v3_en9', 'engines_v3_en10', 'engines_v3_en11'],
  readOk: true,
} as EngineFlags

export interface TodaysCard { type: string; sign: string | null; safety: boolean; proteins: string[]; text: string }
export interface TodaysEvening { payload: SignalPayload; cards: TodaysCard[]; callTonight: boolean }

const TYPES = new Set<string>(CORRELATION_SYMPTOM_TYPES as readonly string[])
const iso = (ms: number): string => new Date(ms).toISOString()
const isoDay = (ms: number, tz: string): string => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(ms)

/** The pipeline's input for one evening, less the previous evening's Signal. */
export function inputAt(rec: ClueRecord, T: number): Omit<SignalPipelineInput, 'prior'> {
  const from = T - LOOKBACK_DAYS * DAY
  const seen = <R extends { at: number; typed: number }>(xs: readonly R[]): R[] => xs.filter((x) => x.typed <= T && x.at <= T && x.at >= from)
  const signs = seen(rec.signs)
  const feeds = seen(rec.feeds)
  return {
    rows: {
      pet: { name: rec.pet.name, species: rec.pet.species },
      symptoms: signs.filter((s) => TYPES.has(s.type)).map((s) => ({ id: s.id, event_type: s.type, occurred_at: iso(s.at), occurred_at_confidence: s.timed ? 'witnessed' : 'window', severity: null })),
      meals: feeds.map((f) => ({
        id: f.id,
        occurred_at: iso(f.at),
        occurred_at_confidence: 'witnessed',
        meals: {
          food_item_id: f.food,
          intake_rating: f.rating,
          food_items: {
            primary_protein: f.proteins[0] ?? null, proteins: f.proteins, food_type: f.form === 'treat' ? 'treat' : 'meal',
            format: f.form === 'dry' ? 'dry_kibble' : f.form === 'wet' ? 'wet_canned' : f.form === 'treat' ? 'treat' : 'other', brand: '', product_name: f.label,
          },
        },
      })) as SignalPipelineInput['rows']['meals'],
      activeTrials: [],
      // A bowl that is always down, as the app stores it. The live engine reads these, so it is handed them too.
      arrangements: (rec.bowls ?? []).filter((b) => b.typed <= T && b.from <= T).map((b, i) => {
        const over = b.to !== null && b.to <= T
        const proteins = rec.feeds.find((f) => f.food === b.food)?.proteins ?? []
        return { id: `bowl-${i}`, food_item_id: b.food, created_at: iso(b.typed), is_shared: false, active_from: isoDay(b.from, rec.tz), active_until: over ? isoDay(b.to as number, rec.tz) : null, ended_at: over ? iso(b.to as number) : null, food_items: { primary_protein: proteins[0] ?? null, proteins: proteins.length > 0 ? proteins : null } }
      }) as SignalPipelineInput['rows']['arrangements'],
      timezone: rec.tz,
      regimens: rec.courses.filter((c) => c.typed <= T).map((c, i) => {
        const ended = c.to !== null && c.to <= T
        return { id: `${c.drug}-${i}`, drug_name: c.label, medication_item_id: c.drug, started_at: isoDay(c.from, rec.tz), ended_at: ended ? isoDay(c.to as number, rec.tz) : null, status: ended ? 'completed' : 'active', visit_origin: null, medication_items: { generic_name: c.label, brand_name: null } }
      }),
      doseEvents: [],
      incidentAnalyses: [],
    },
    incompletePulls: [],
    priorReadFailed: false,
    nowMs: T,
    engineFlags: LIVE_FLAGS,
    careRecord: EMPTY_CARE_RECORD,
    careContextFacts: { lastVisitOn: null, lastContactOn: null, loggedAt: [...signs, ...feeds].map((x) => iso(x.at)), readSinceIso: iso(from) },
    weightFacts: { readings: seen(rec.weights).map((w) => ({ kg: w.kg, occurredAt: iso(w.at), source: 'home_scale' as const })), dateOfBirth: null },
  }
}

type Input = Omit<SignalPipelineInput, 'prior'>

/** What a real account has and the made up pets do not, in the shapes the live reads return: a photo read on every
 *  third vomit or loose stool, one in eight of them with blood in it, every dose, a diet trial, a visit, a booking,
 *  and an owner who has tapped "my vet knows". Only the proof uses it, so that the cards made from these are on
 *  screen while it runs. */
export function fuller(rec: ClueRecord, seed: number): (input: Input, T: number) => Input {
  const read = rec.signs.filter((s) => s.type === 'vomit' || s.type === 'diarrhea').filter((_, i) => (i + seed) % 3 === 0)
  const first = rec.feeds[0]?.at ?? 0
  const trialFrom = first + (30 + (seed % 5) * 7) * DAY
  const seenOn = first + (60 + (seed % 7) * 5) * DAY
  const sick = rec.signs.find((s) => s.type === 'vomit' || s.type === 'itch' || s.type === 'cough')
  return (input, T) => {
    const lastVisitOn = seenOn <= T ? isoDay(seenOn, rec.tz) : null
    const ack = sick && seenOn + 2 * DAY <= T
      ? [{ id: 'ack-1', sign: sick.type as AckFact['sign'], source: 'my_vet_knows', anchorOn: isoDay(seenOn + 2 * DAY, rec.tz), createdAt: iso(seenOn + 2 * DAY), retracts: null, trial: null, course: null, visit: null } as AckFact]
      : []
    return {
      ...input,
      rows: {
        ...input.rows,
        activeTrials: trialFrom <= T ? [{ started_at: isoDay(trialFrom, rec.tz), target_duration_days: 56, indication: 'gi', target_protein: 'rabbit' }] : [],
        doseEvents: rec.doses.filter((d) => d.typed <= T && d.at <= T && d.at >= T - LOOKBACK_DAYS * DAY).map((d, i) => ({
          id: `dose-${i}`, occurred_at: iso(d.at),
          medication_administrations: { medication_id: null, medication_item_id: d.drug, medication_items: { generic_name: d.label, brand_name: null }, adherence: d.taken === 'full' ? 'given' : d.taken === 'partial' ? 'partial' : 'missed', paired_event_id: null },
        })) as unknown as SignalPipelineInput['rows']['doseEvents'],
        incidentAnalyses: read.filter((s) => s.typed <= T && s.at <= T).map((s, i) => ({
          event_id: s.id, incident_type: s.type, status: 'completed',
          blood_present: s.type === 'vomit' ? ((i + seed) % 8 === 0 ? 'fresh_red' : 'none_visible') : null,
          stool_blood_present: s.type === 'diarrhea' ? ((i + seed) % 8 === 0 ? 'fresh_red' : 'none_visible') : null,
          foreign_material_present: 'no', contents: null, bile_present: null, recommendation: (i + seed) % 8 === 0 ? 'worth_a_call' : 'monitor',
          tier: null, engine_flags: null, updated_at: iso(s.typed), call_said_at: null, events: { occurred_at: iso(s.at) },
        })) as unknown as SignalPipelineInput['rows']['incidentAnalyses'],
      },
      careRecord: { ...EMPTY_CARE_RECORD, acknowledgements: ack, appointments: seenOn - 5 * DAY <= T ? [{ id: 'visit-1', scheduledAt: iso(seenOn), cancelledAt: null, deletedAt: null, possibleRecheckPhantom: false, attendance: 'exam' }] : [] },
      careContextFacts: { loggedAt: [], readSinceIso: iso(T - LOOKBACK_DAYS * DAY), ...input.careContextFacts, lastVisitOn, lastContactOn: lastVisitOn },
    }
  }
}

/** One pet's evenings in order. The previous Signal is carried forward, as the server does. */
export function makeTodaysEngine(rec: ClueRecord, more: (input: Input, T: number) => Input = (x) => x): (T: number) => TodaysEvening {
  let prior: { payload: SignalPayload; at: string } | null = null
  return (T) => {
    const result = runSignalPipeline({ ...more(inputAt(rec, T), T), prior: prior ? { findings: prior.payload.findings, generatedAt: prior.at, engineFlags: LIVE_FLAGS.on } : null })
    const payload = templatePayload(result)
    prior = { payload, at: iso(T) }
    const cards = payload.findings.map((e): TodaysCard => {
      const f = ((e as { finding?: unknown }).finding ?? {}) as Record<string, unknown>
      return { type: String(f.type ?? 'stood_down'), sign: (f.symptomType ?? f.incidentType ?? null) as string | null, safety: f.priorityClass === 'safety', proteins: Array.isArray(f.proteins) ? (f.proteins as string[]) : [], text: String((e as { text?: unknown }).text ?? '') }
    })
    return { payload, cards, callTonight: asksForACall(cards) }
  }
}

/** Is tonight a night the Signal asks for a call? Read from the words Home shows, and wider than any one
 *  phrase: a call missed here would put clues beside it. The real build reads the card's own tier. */
export const asksForACall = (cards: readonly { text: string }[]): boolean => cards.some((c) => /\bcall (to )?(your|the|a|an) ((emergency )?vet|(emergency )?clinic)\b|\bcall (today|now)\b/i.test(c.text))

/** Does any card up there send her to the vet? Wider than the live "safety" mark, which leaves out the card
 *  that says a warning has stood down and that the visit is still worth booking. */
export const asksForTheVet = (cards: readonly { text: string; safety: boolean }[]): boolean => cards.some((c) => c.safety || /\b(vet|visit|clinic)\b/i.test(c.text))

/** The signs tonight's warnings are about, from the cards themselves, for the vet list. */
export const signsWarnedOf = (cards: readonly { sign?: string | null; safety: boolean; text: string }[]): string[] => [...new Set(cards.filter((c) => c.sign && (c.safety || asksForTheVet([c]))).map((c) => c.sign as string))]
