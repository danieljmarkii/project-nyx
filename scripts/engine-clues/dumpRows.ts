// One pet's record, read from the local dumps, as it stood at any instant.
//
// The live engine (supabase/functions/generate-signal/index.ts) reads the database. This file
// restates those READS over two local JSON files, so a past evening can be replayed through the
// shipped pipeline with nothing about the engine restated. No data is in this file or in the
// repo: the dumps are private and are passed in by path.
//
// The as-of rule is the repo's own (generate-signal/eval/asOf.ts): a row counts at T when it was
// typed in by T, was not yet deleted at T, and says it happened by T. Edits made after T cannot be
// undone (the dumps keep only the latest version), except a photo read's owner edit, which can.

import { CORRELATION_SYMPTOM_TYPES } from '../../supabase/functions/generate-signal/detection.ts'
import { mapWeightCheckRows, type SignalRows } from '../../supabase/functions/generate-signal/pipeline.ts'
import type { WeightLaneInput } from '../../supabase/functions/generate-signal/detection.ts'
import type { AckFact, CareRecord } from '../../supabase/functions/generate-signal/careState.ts'
import type { CareContextFacts } from '../../supabase/functions/generate-signal/careContext.ts'

const DAY = 86_400_000
export const LOOKBACK_DAYS = 180

export type Json = string | number | boolean | null | Json[] | { [k: string]: Json }
type Row = Record<string, Json>

export interface Dump {
  pet: { name: string; species: string; dob: string | null; sex: string | null }
  tz: string
  events: Row[]
  meals: Row[]
  components: Row[]
  foods: Map<string, Row>
  analyses: Row[]
  administrations: Row[]
  medItems: Map<string, Row>
  regimens: Row[]
  trials: Row[]
  arrangements: Row[]
  weights: Row[]
  acks: Row[]
  visits: Row[]
  appointments: Row[]
}

const str = (v: Json | undefined): string | null => (typeof v === 'string' ? v : null)
const num = (v: Json | undefined): number | null => (typeof v === 'number' ? v : typeof v === 'string' && v !== '' ? Number(v) : null)
const list = (v: Json | undefined): Row[] => (Array.isArray(v) ? (v as Row[]) : [])

export function parseDump(record: Row, mealsFile: Row): Dump {
  const cols = mealsFile.meal_cols as string[]
  const meals = (mealsFile.meals as Json[][]).map((m) => Object.fromEntries(cols.map((c, i) => [c, m[i]])) as Row)
  const pet = record.pet as Row
  return {
    pet: { name: String(pet.name), species: String(pet.species), dob: str(pet.date_of_birth), sex: str(pet.sex) },
    tz: String(record.tz),
    events: list(record.events_not_meals),
    meals,
    components: list(mealsFile.components),
    foods: new Map(list(mealsFile.foods).map((f) => [String(f.id), f])),
    analyses: list(record.event_ai_analysis),
    administrations: list(record.medication_administrations),
    medItems: new Map(list(record.medication_items).map((m) => [String(m.id), m])),
    regimens: list(record.medications),
    trials: list(record.diet_trials),
    arrangements: list(record.feeding_arrangements),
    weights: list(record.weight_checks),
    acks: list(record.care_acknowledgements),
    visits: list(record.vet_visits),
    appointments: list(record.vet_appointments),
  }
}

const ms = (v: Json | undefined): number => Date.parse(String(v))
/** Typed in by T, not yet deleted at T. */
const existsAt = (r: Row, T: number): boolean => ms(r.created_at) <= T && (r.deleted_at == null || ms(r.deleted_at) > T)
const visible = (r: Row, T: number, lookbackDays = LOOKBACK_DAYS): boolean =>
  existsAt(r, T) && ms(r.occurred_at) <= T && ms(r.occurred_at) >= T - lookbackDays * DAY

const foodJoin = (f: Row | undefined) =>
  f
    ? {
      primary_protein: str(f.primary_protein),
      proteins: (f.proteins ?? null) as string[] | null,
      food_type: str(f.food_type),
      format: str(f.format),
      brand: String(f.brand ?? ''),
      product_name: String(f.product_name ?? ''),
    }
    : null

/** `rows` as the live shell would have read them at T. `doses` is what the shell leaves out today
 *  (SIGNAL_DOSE_LANES_ON is false); pass true to hand them in and see what changes. */
export function rowsAtT(d: Dump, T: number, doses = false): SignalRows {
  const symptomTypes = new Set<string>(CORRELATION_SYMPTOM_TYPES as readonly string[])
  const live = d.events.filter((e) => visible(e, T))
  const byId = new Map(d.events.map((e) => [String(e.id), e]))
  const compByEvent = new Map<string, Row[]>()
  for (const c of d.components) {
    const k = String(c.event_id)
    compByEvent.set(k, [...(compByEvent.get(k) ?? []), c])
  }
  const medJoin = (id: Json | undefined) => {
    const m = d.medItems.get(String(id))
    return m ? { generic_name: str(m.generic_name), brand_name: str(m.brand_name) } : null
  }
  const adminByEvent = new Map(d.administrations.map((a) => [String(a.event_id), a]))

  return {
    pet: { name: d.pet.name, species: d.pet.species },
    symptoms: live.filter((e) => symptomTypes.has(String(e.event_type))).map((e) => ({
      id: String(e.id),
      event_type: String(e.event_type),
      occurred_at: String(e.occurred_at),
      occurred_at_confidence: str(e.occurred_at_confidence),
      severity: num(e.severity),
    })),
    meals: d.meals.filter((m) => visible(m, T)).map((m) => {
      const id = String(m.event_id)
      const comps = (compByEvent.get(id) ?? []).filter((c) => ms(c.created_at) <= T)
      const liveComps = comps.filter((c) => c.deleted_at == null || ms(c.deleted_at) > T)
      return {
        id,
        occurred_at: String(m.occurred_at),
        occurred_at_confidence: str(m.confidence),
        meals: {
          food_item_id: str(m.food_item_id),
          intake_rating: str(m.intake_rating),
          component_count: liveComps.length > 1 ? liveComps.length : null,
          food_items: foodJoin(d.foods.get(String(m.food_item_id))),
        },
        meal_components: comps.map((c) => ({
          id: String(c.id),
          position: Number(c.position),
          food_item_id: str(c.food_item_id),
          food_label: String(c.food_label ?? ''),
          share: num(c.share),
          share_source: String(c.share_source ?? 'unknown'),
          amount_value: num(c.amount_value),
          amount_unit: str(c.amount_unit),
          updated_at: String(c.updated_at),
          deleted_at: c.deleted_at != null && ms(c.deleted_at) <= T ? String(c.deleted_at) : null,
          food_items: foodJoin(d.foods.get(String(c.food_item_id))),
        })),
      }
    }) as SignalRows['meals'],
    // `status = 'active'` as it stood at T: written by T, and not yet marked finished at T.
    activeTrials: d.trials
      .filter((t) => ms(t.created_at) <= T && (t.status === 'active' || ms(t.updated_at) > T))
      .slice(0, 1)
      .map((t) => ({
        started_at: String(t.started_at),
        target_duration_days: Number(t.target_duration_days),
        indication: str(t.indication),
        target_protein: str(t.target_protein),
      })) as SignalRows['activeTrials'],
    arrangements: d.arrangements
      .filter((a) => a.method === 'free_choice' && existsAt(a, T))
      .map((a) => {
        const f = d.foods.get(String(a.food_item_id))
        return {
          id: String(a.id),
          food_item_id: str(a.food_item_id),
          created_at: String(a.created_at),
          is_shared: a.is_shared === true,
          active_from: String(a.active_from),
          active_until: str(a.active_until),
          ended_at: a.ended_at != null && ms(a.ended_at) <= T ? String(a.ended_at) : null,
          food_items: f ? { primary_protein: str(f.primary_protein), proteins: (f.proteins ?? null) as string[] | null } : null,
        }
      }) as SignalRows['arrangements'],
    timezone: d.tz,
    regimens: d.regimens.filter((r) => ms(r.created_at) <= T).map((r) => {
      const ended = r.ended_at != null && ms(r.updated_at) <= T
      return {
        id: String(r.id),
        drug_name: String(r.drug_name),
        medication_item_id: str(r.medication_item_id),
        started_at: str(r.started_at),
        ended_at: ended ? String(r.ended_at) : null,
        status: ended ? str(r.status) : 'active',
        visit_origin: str(r.visit_origin),
        medication_items: medJoin(r.medication_item_id),
      }
    }),
    doseEvents: !doses ? [] : live.filter((e) => e.event_type === 'medication').map((e) => {
      const a = adminByEvent.get(String(e.id))
      return {
        id: String(e.id),
        occurred_at: String(e.occurred_at),
        medication_administrations: a
          ? {
            medication_id: str(a.medication_id),
            medication_item_id: str(a.medication_item_id),
            medication_items: medJoin(a.medication_item_id),
            adherence: str(a.adherence),
            paired_event_id: str(a.paired_event_id),
          }
          : null,
      }
    }),
    incidentAnalyses: d.analyses.flatMap((a) => {
      const ev = byId.get(String(a.event_id))
      if (!ev || !visible(ev, T) || ms(a.created_at) > T) return []
      const raw = (a.ai_raw_payload ?? {}) as Row
      const editedLater = a.edited_at != null && ms(a.edited_at) > T
      const pick = (k: string): string | null => (editedLater ? str(raw[k]) ?? str(a[k]) : str(a[k]))
      return [{
        event_id: String(a.event_id),
        incident_type: String(a.incident_type),
        status: String(a.status),
        blood_present: pick('blood_present'),
        stool_blood_present: str(a.stool_blood_present),
        foreign_material_present: pick('foreign_material_present'),
        contents: (a.contents ?? null) as string[] | null,
        bile_present: str(a.bile_present),
        recommendation: str(a.recommendation),
        tier: str(a.tier),
        engine_flags: (a.engine_flags ?? null) as string[] | null,
        updated_at: str(a.updated_at),
        call_said_at: str(a.call_said_at),
        events: { occurred_at: String(ev.occurred_at) },
      }]
    }),
  }
}

const localDay = (T: number, tz: string): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(T))

/** Every live row's instant, the daily look left out, as both care reads take it. */
function loggedInstants(d: Dump, T: number, fromMs: number, toMs = T): string[] {
  return [...d.events.filter((e) => e.event_type !== 'check_in'), ...d.meals]
    .filter((e) => existsAt(e, T) && ms(e.occurred_at) >= fromMs && ms(e.occurred_at) <= toMs)
    .map((e) => String(e.occurred_at))
}

export function careFactsAtT(d: Dump, T: number): CareContextFacts {
  const today = localDay(T, d.tz)
  const seen = d.visits.filter((v) => existsAt(v, T) && String(v.visited_at) < today)
  const latest = (rows: Row[]): string | null => rows.map((v) => String(v.visited_at)).sort().at(-1) ?? null
  const since = T - LOOKBACK_DAYS * DAY
  return {
    lastVisitOn: latest(seen.filter((v) => v.channel === 'in_clinic')),
    lastContactOn: latest(seen),
    loggedAt: loggedInstants(d, T, since),
    readSinceIso: new Date(since).toISOString(),
  }
}

export function weightFactsAtT(d: Dump, T: number): WeightLaneInput {
  const byId = new Map(d.events.map((e) => [String(e.id), e]))
  const rows = d.weights.filter((w) => ms(w.created_at) <= T).flatMap((w) => {
    const ev = byId.get(String(w.event_id))
    if (!ev || !existsAt(ev, T)) return []
    return [{
      id: String(w.id),
      weight_kg: Number(w.weight_kg),
      source: str(w.source),
      source_basis: str(w.source_basis),
      created_at: String(w.created_at),
      events: { occurred_at: String(ev.occurred_at) },
    }]
  })
  return { readings: mapWeightCheckRows(rows), dateOfBirth: d.pet.dob }
}

export function careRecordAtT(d: Dump, T: number, referenceDays: number): CareRecord {
  const trials = new Map(d.trials.map((t) => [String(t.id), t]))
  const visits = new Map(d.visits.map((v) => [String(v.id), v]))
  const acks: AckFact[] = d.acks.filter((a) => ms(a.created_at) <= T).map((a) => {
    const t = trials.get(String(a.diet_trial_id))
    const v = visits.get(String(a.vet_visit_id))
    return {
      id: String(a.id),
      sign: String(a.symptom_type) as AckFact['sign'],
      source: String(a.source) as AckFact['source'],
      anchorOn: String(a.anchor_on),
      createdAt: String(a.created_at),
      retracts: str(a.retracts),
      // The live shell also reads the trial's first length here. That field is reserved for the vet
      // report (guards/dietTrialProvenance.test.ts), so this copy uses the current length. On the
      // one record it was checked against, no evening's Signal changes.
      trial: t
        ? {
          startedOn: String(t.started_at),
          endedOn: t.ended_at != null && ms(t.updated_at) <= T ? String(t.ended_at) : null,
          initialTargetDays: num(t.target_duration_days),
        }
        : null,
      course: null,
      visit: v ? { channel: str(v.channel), deleted: v.deleted_at != null, visitedOn: str(v.visited_at) } : null,
    }
  })
  const since = T - LOOKBACK_DAYS * DAY
  const anchors = acks.filter((a) => !a.retracts).map((a) => Date.parse(`${a.anchorOn}T00:00:00Z`))
  const wanted = anchors.length > 0 ? Math.min(...anchors) - (referenceDays + 2) * DAY : since
  const symptomTypes = new Set<string>(CORRELATION_SYMPTOM_TYPES as readonly string[])
  const older = d.events.filter((e) => e.event_type !== 'check_in' && existsAt(e, T) && ms(e.occurred_at) >= wanted && ms(e.occurred_at) < since)
  return {
    acknowledgements: acks,
    appointments: d.appointments.filter((a) => ms(a.created_at) <= T && ms(a.scheduled_at) >= since).map((a) => {
      const v = visits.get(String(a.vet_visit_id))
      const linked = a.vet_visit_id != null && v !== undefined && ms(v.created_at) <= T
      return {
        id: String(a.id),
        scheduledAt: String(a.scheduled_at),
        cancelledAt: str(a.cancelled_at),
        deletedAt: str(a.deleted_at),
        possibleRecheckPhantom: false,
        attendance: !linked ? 'unlinked' : v.deleted_at == null && v.channel === 'in_clinic' ? 'exam' : 'not_exam',
      }
    }),
    lethargyAt: d.events.filter((e) => e.event_type === 'lethargy' && visible(e, T)).map((e) => String(e.occurred_at)),
    history: wanted >= since ? null : {
      sinceIso: new Date(wanted).toISOString(),
      symptoms: older.filter((e) => symptomTypes.has(String(e.event_type)))
        .map((e) => ({ id: String(e.id), type: String(e.event_type) as AckFact['sign'], occurredAt: String(e.occurred_at) })),
      loggedAt: loggedInstants(d, T, wanted, since - 1),
      lethargyAt: older.filter((e) => e.event_type === 'lethargy').map((e) => String(e.occurred_at)),
    },
  }
}
