// summarize-record: the reads (CUL-3338). Service role, every one of them scoped to a pet the
// gate proved is the caller's, and every one throwing on an error: a failed read is not an
// empty record, and an answer built on one would say less happened than did.
//
// LOOKS ARE NEVER FETCHED (T-8). The `looks` table is not named in this function, and their
// parent entry (`check_in`) is excluded in the query itself, so no row of one reaches it.
//
// ONLY `events.notes` IS READ. A meal's, a weigh-in's, a visit's or a trial's own notes are
// other fields: 137's guard can only vouch for the entry's, so no other may be quoted.
//
// NEVER A PART RECORD. Each pull pages to its counted end (`fetchAll`, C-42); one that can't say
// it reached it refuses the summary.

import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { isFreeFedIntakeMeal, parseFreeFedIntakeSpans } from '../../../lib/freeFedIntake.ts'
import { fetchAll } from '../_shared/pull.ts'
import type { Owned } from './gate.ts'
import type { Entry, PetRecord, Trial, Warning } from './facts.ts'

type One<T> = T | T[] | null | undefined
const first = <T>(v: One<T>): T | null => (Array.isArray(v) ? v[0] ?? null : v ?? null)

const LOOK_PARENT = 'check_in'

export const ENTRY_COLUMNS = 'id, event_type, occurred_at, notes, ' +
  'meals(food_item_id, intake_rating, component_count, food_items(brand, product_name, food_type)), ' +
  'weight_checks(weight_kg), ' +
  'medication_administrations!medication_administrations_event_id_fkey(medication_id, medication_item_id, adherence, medication_items(generic_name))'

export interface EntryRow {
  id: string
  event_type: string
  occurred_at: string
  notes: string | null
  meals?: One<{ food_item_id: string | null; intake_rating: string | null; component_count?: number | null; food_items?: One<{ brand: string | null; product_name: string | null; food_type: string | null }> }>
  weight_checks?: One<{ weight_kg: number | string }>
  medication_administrations?: One<{ medication_id: string | null; medication_item_id: string | null; adherence: string | null; medication_items?: One<{ generic_name: string | null }> }>
}
interface CourseRow { id: string; medication_item_id: string | null; drug_name: string | null }
interface BowlRow { id: string; food_item_id: string | null; active_from: string | null; active_until: string | null; created_at: string | null; ended_at: string | null }
interface VisitRow { id: string; visited_at: string }
interface TrialRow { id: string; started_at: string; ended_at: string | null; completed_at: string | null; target_duration_days: number | null; target_protein: string | null }

export function entryOf(r: EntryRow, courses: ReadonlyMap<string, CourseRow>, spans: ReturnType<typeof parseFreeFedIntakeSpans>): Entry | null {
  const ms = Date.parse(r.occurred_at)
  if (!Number.isFinite(ms)) return null
  const e: Entry = { id: r.id, type: r.event_type, ms, note: r.notes }
  if (r.event_type === 'meal') {
    const m = first(r.meals)
    const f = first(m?.food_items)
    // A mixed bowl is several foods: counted as one meal, named as none of them (T2).
    const mixed = typeof m?.component_count === 'number' && m.component_count > 1
    const foodId = mixed ? null : m?.food_item_id ?? null
    e.meal = {
      foodKey: foodId, food: f ? `${f.brand ?? ''} ${f.product_name ?? ''}`.trim() || null : null,
      treat: !mixed && f?.food_type === 'treat', rating: m?.intake_rating ?? null,
      freeFed: isFreeFedIntakeMeal(foodId, ms, spans),
    }
  } else if (r.event_type === 'medication') {
    const a = first(r.medication_administrations)
    const course = a?.medication_id ? courses.get(a.medication_id) : undefined
    const drug = course?.drug_name ?? first(a?.medication_items)?.generic_name ?? null
    // One medicine is one key, however a dose reached it: its course and its library item differ.
    e.dose = { drugKey: drug ? drug.trim().toLowerCase() : `dose:${a?.medication_id ?? a?.medication_item_id ?? r.id}`, drug, adherence: a?.adherence ?? null }
  } else if (r.event_type === 'weight_check') {
    const kg = Number(first(r.weight_checks)?.weight_kg)
    if (Number.isFinite(kg) && kg > 0) e.kg = kg
  }
  return e
}

/** The pet's record, or null when any part of it could not be read to its end. */
export async function readRecord(admin: SupabaseClient, owned: Owned): Promise<PetRecord | null> {
  const petId = owned.petId
  try {
    const [events, courses, bowls, visits, trials] = await Promise.all([
      fetchAll<EntryRow>('events', (r) => r.id, (from, to) => admin.from('events').select(ENTRY_COLUMNS, { count: 'exact' })
        .eq('pet_id', petId).is('deleted_at', null).neq('event_type', LOOK_PARENT)
        .order('occurred_at', { ascending: false }).order('id', { ascending: false }).range(from, to)),
      fetchAll<CourseRow>('medications', (r) => r.id, (from, to) => admin.from('medications').select('id, medication_item_id, drug_name', { count: 'exact' })
        .eq('pet_id', petId).order('created_at', { ascending: false }).order('id', { ascending: false }).range(from, to)),
      fetchAll<BowlRow>('feeding_arrangements', (r) => r.id, (from, to) => admin.from('feeding_arrangements').select('id, food_item_id, active_from, active_until, created_at, ended_at', { count: 'exact' })
        .eq('pet_id', petId).eq('method', 'free_choice').is('deleted_at', null).order('created_at', { ascending: false }).order('id', { ascending: false }).range(from, to)),
      // visit-read: exam — "since the last visit" is the page's own window: a call or a text never starts it
      fetchAll<VisitRow>('vet_visits', (r) => r.id, (from, to) => admin.from('vet_visits').select('id, visited_at', { count: 'exact' })
        .eq('pet_id', petId).is('deleted_at', null).eq('channel', 'in_clinic').order('visited_at', { ascending: false }).order('id', { ascending: false }).range(from, to)),
      fetchAll<TrialRow>('diet_trials', (r) => r.id, (from, to) => admin.from('diet_trials').select('id, started_at, ended_at, completed_at, target_duration_days, target_protein', { count: 'exact' })
        .eq('pet_id', petId).order('created_at', { ascending: false }).order('id', { ascending: false }).range(from, to)),
    ])
    if (![events, courses, bowls, visits, trials].every((p) => p.complete)) return null
    const byId = new Map(courses.rows.map((c) => [c.id, c]))
    const spans = parseFreeFedIntakeSpans(bowls.rows.map((b) => ({
      foodItemId: b.food_item_id, activeFrom: b.active_from, activeUntil: b.active_until, createdAt: b.created_at, endedAt: b.ended_at,
    })) as Parameters<typeof parseFreeFedIntakeSpans>[0])
    const entries = events.rows.map((r) => entryOf(r, byId, spans))
    // An entry with no readable time can't be placed, so it can't be counted: not a whole record.
    if (entries.some((e) => e === null)) return null
    return {
      petName: owned.petName, sex: owned.sex, entries: entries as Entry[],
      exams: visits.rows.map((v) => v.visited_at),
      trials: trials.rows.map((t): Trial => ({ startedAt: t.started_at, endedAt: t.ended_at ?? t.completed_at, targetDurationDays: t.target_duration_days, protein: t.target_protein })),
    }
  } catch {
    return null
  }
}

/**
 * The live warnings the page's strip reads (`ai_signals`, §4), or null when they are unknown: no
 * row, a failed read, a finding that can't be read, or, for a new summary, a row past its hour.
 * Unknown is never "none": AI never appears on a page whose warnings are unknown.
 */
export async function readWarnings(admin: SupabaseClient, petId: string, freshAtMs: number | null): Promise<Warning[] | null> {
  try {
    const { data, error } = await admin.from('ai_signals').select('findings, expires_at').eq('pet_id', petId)
      .order('expires_at', { ascending: false }).limit(1).maybeSingle()
    if (error || !data) return null
    const row = data as { findings?: unknown; expires_at?: unknown }
    if (freshAtMs !== null && !(typeof row.expires_at === 'string' && Date.parse(row.expires_at) > freshAtMs)) return null
    if (!Array.isArray(row.findings)) return null
    const out: Warning[] = []
    for (const raw of row.findings as { text?: unknown; finding?: Record<string, unknown> }[]) {
      const f = raw?.finding
      if (!f || typeof f.type !== 'string') return null
      if (f.priorityClass === 'insight' || f.type === 'stood_down') continue
      if (f.priorityClass !== 'safety' || typeof raw.text !== 'string' || raw.text.trim() === '') return null
      out.push({
        type: f.type, text: raw.text,
        ...(typeof f.symptomType === 'string' ? { symptomType: f.symptomType } : {}),
        ...(typeof f.incidentType === 'string' ? { incidentType: f.incidentType } : {}),
      })
    }
    return out
  } catch {
    return null
  }
}

/** Which warnings, not their words: a count inside one can move without the warning changing. */
export function warningPrint(warnings: readonly Warning[]): string[] {
  return [...new Set(warnings.map((w) => [w.type, w.symptomType ?? '', w.incidentType ?? ''].join(':')))].sort()
}
