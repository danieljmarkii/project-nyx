// summarize-record: the reads (CUL-3338). Service role, every one of them scoped to a pet the
// gate proved is the caller's, and every one throwing on an error: a failed read is not an
// empty record, and an answer built on one would say less happened than did.
//
// LOOKS ARE NEVER FETCHED (T-8). The `looks` table is not named in this function, and their
// parent entry (`check_in`) is excluded in the query itself, so no row of one reaches it.
//
// ONLY `events.notes` IS QUOTED. What was typed on a photo's details is read too, for blood and its colors alone
// (`markedOn`, CUL-3585), and no word of it leaves this file. A meal's, a weigh-in's, a visit's or a trial's own notes are
// other fields: 137's guard can only vouch for the entry's, so no other may be quoted.
//
// EVERY ROW IS THE OWNER'S, CHILDREN INCLUDED (rls-privacy-reviewer pass 1, B2). RLS is off on this
// path, and a client can hang its own meal, dose or weigh-in on an event id, or name a food it
// does not own, because a foreign key check ignores RLS. So each child row carries its own
// `pet_id` and one that is not this pet's is read as absent, and a food or medicine whose creator
// is not this caller gives nothing of its own here.
//
// NO FOOD'S NAME AND NO TRIAL'S PROTEIN IS READ (CUL-3445). A bowl's `food_label` and a medicine's name
// are, for the key that counts one food or medicine as one; no fact is made of either (facts.ts).
//
// NEVER A PART RECORD. Each pull pages to its counted end (`fetchAll`, C-42); one that can't say
// it reached it refuses the summary.

import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { isFreeFedIntakeMeal, parseFreeFedIntakeSpans } from '../../../lib/freeFedIntake.ts'
import { agedOut, bloodNamed, drugKeyOf } from '../../../lib/recordSummaryEntries.ts'
import { bowlFoodType, bowlOf, type MealComponentJoin } from '../_shared/mealBowl.ts'
import { fetchAll } from '../_shared/pull.ts'
import type { Owned } from './gate.ts'
import type { Entry, PetRecord, Trial, Warning } from './facts.ts'

type One<T> = T | T[] | null | undefined
const first = <T>(v: One<T>): T | null => (Array.isArray(v) ? v[0] ?? null : v ?? null)

const LOOK_PARENT = 'check_in'

interface FoodRow { id: string; food_type: string | null; created_by_user_id: string | null }
export interface EntryRow {
  id: string
  event_type: string
  occurred_at: string
  notes: string | null
  meals?: One<{ pet_id: string; food_item_id: string | null; intake_rating: string | null; component_count?: number | null; food_items?: One<FoodRow> }>
  meal_components?: (MealComponentJoin<FoodRow> & { pet_id: string })[] | null
  weight_checks?: One<{ pet_id: string; weight_kg: number | string }>
  medication_administrations?: One<{ pet_id: string; medication_id: string | null; medication_item_id: string | null; adherence: string | null; medication_items?: One<{ generic_name: string | null; created_by_user_id: string | null }> }>
}
/** What a photo of a vomit or stool showed, as it stands after the owner's edits (clinical-guardrails
 *  Pattern 9: the fields, never the cached read). */
interface PhotoRow { event_id: string; colour: string | null; stool_colour: string | null; stool_blood_type: string | null; blood_present: string | null; stool_blood_present: string | null; foreign_material_present: string | null; foreign_material_note: string | null; description: string | null; /** Set once the owner has edited any of these. */ edited_at: string | null }
interface CourseRow { id: string; medication_item_id: string | null; drug_name: string | null }
interface BowlRow { id: string; food_item_id: string | null; active_from: string | null; active_until: string | null; created_at: string | null; ended_at: string | null }
interface VisitRow { id: string; visited_at: string }
interface TrialRow { id: string; started_at: string; ended_at: string | null; completed_at: string | null; target_duration_days: number | null }

export function entryOf(r: EntryRow, who: { petId: string; uid: string }, courses: ReadonlyMap<string, CourseRow>, spans: ReturnType<typeof parseFreeFedIntakeSpans>): Entry | null {
  const ms = Date.parse(r.occurred_at)
  if (!Number.isFinite(ms)) return null
  const mine = <T extends { pet_id: string }>(v: One<T>): T | null => { const c = first(v); return c && c.pet_id === who.petId ? c : null }
  const own = (f: FoodRow | null): FoodRow | null => (f && f.created_by_user_id === who.uid ? f : null)
  const e: Entry = { id: r.id, type: r.event_type, ms, note: r.notes }
  if (r.event_type === 'meal') {
    const m = mine(r.meals)
    const bowl = bowlOf(m, (r.meal_components ?? []).filter((c) => c.pet_id === who.petId))
    if (bowl) {
      // A mixed bowl is one meal of several foods (T2): each was logged that day, so each counts
      // as logged, and a food's first day can be one it shared a bowl on.
      e.meal = {
        foods: bowl.components.map((c) => ({ key: c.foodItemId ?? c.foodKey, name: null })),
        treat: bowlFoodType(bowl.components.map((c) => own(c.food)?.food_type)) === 'treat',
        rating: m?.intake_rating ?? null, freeFed: false,
      }
    } else {
      const f = own(first(m?.food_items))
      const foodId = m?.food_item_id ?? null
      e.meal = {
        foods: foodId ? [{ key: foodId, name: null }] : [],
        treat: f?.food_type === 'treat', rating: m?.intake_rating ?? null, freeFed: isFreeFedIntakeMeal(foodId, ms, spans),
      }
    }
  } else if (r.event_type === 'medication') {
    const a = mine(r.medication_administrations)
    const course = a?.medication_id ? courses.get(a.medication_id) : undefined
    const item = first(a?.medication_items)
    const drug = course?.drug_name ?? (item?.created_by_user_id === who.uid ? item.generic_name : null) ?? null
    e.dose = { drugKey: drugKeyOf(drug, a?.medication_id ?? a?.medication_item_id ?? r.id), drug, adherence: a?.adherence ?? null }
  } else if (r.event_type === 'weight_check') {
    const kg = Number(mine(r.weight_checks)?.weight_kg)
    if (Number.isFinite(kg) && kg > 0) e.kg = kg
  }
  return e
}

/** `components/event/vomitFields.ts` and `stoolFields.ts`: every red or black choice an owner has. */
const BLOOD_COLOURS: ReadonlySet<string> = new Set(['pink_red', 'dark_red', 'black_coffee_ground', 'red_streaked', 'black_tarry', 'fresh_red', 'dark_tarry'])

const NO_BLOOD = /\b(?:(and|but|with|has|had|there (?:is|was)) )?(no|without)(?: (?:visible|obvious|signs? of|any))* (?:blood|bleeding)\b(?: (?:is |was )?(?:seen|visible))?(?: in (?:it|(?:the )?(?:vomit|stool|poop|photo|image)))?/gi
const words = (s: string): ReadonlySet<string> => new Set(s.split(' '))
/** How it looked, and what it was. No word that something is there, how sure, when or where ("Now present", "Hard to
 *  tell", "Stool: visible"). */
const LOOKS = words('eaten digested undigested food kibble grass hairball hair foam foamy froth frothy bile liquid fluid mucus slimy watery soft loose formed firm solid chunks yellow white clear green brown tan orange foreign material object objects')
/** Nothing alone, and something only of the word it stands on: "partially digested" is a look, "mostly no blood" is not. */
const JOINS = words('and with the a')
const HOW_MUCH = words('or mostly partly partially')
/** In the photo read's own prose, before "no blood" alone. After it they can be where the blood was: "No blood in
 *  vomit, some in stool". */
const PROSE_LOOKS = words('stool vomit poop pile puddle chunky bubbles well-formed')
const PROSE_SIZE = words('small large pale light')
const PROSE_HOW_MUCH = words('some few several')
/** Said of a part, they leave the rest open: "Some stool had no blood". */
const A_PART = /\b(?:some|few|several|small|large|mostly|piles?|puddles?|part(?:ial)?ly(?! (?:un)?(?:digested|eaten)))\b/i
/** Only a color can follow it: a dark stool can be digested blood. */
const DARK_COLOUR = /\bdark (?=(?:brown|green|yellow|orange|tan)\b)/gi
const ON_A_SURFACE = / on (?:(?:the|a) )?(?:grass|floor|carpet|rug|towel|tile|pavement|sidewalk)\b/gi

/** Does something in it turn a "no blood", or leave a part of it open? */
function turned(note: string): boolean {
  // None in one place says nothing of the other.
  if (/\bvomit/i.test(note) && /\b(?:stool|poop)/i.test(note)) return true
  // "No foam without blood" says there is some, and "some stool had no blood" that there may be. So either before it
  // turns it, unless "no blood" stands apart from that one.
  return [...note.matchAll(NO_BLOOD)].some((m) => {
    const before = note.slice(0, m.index), lead = (m[1] ?? '').toLowerCase()
    const apart = m[2].toLowerCase() === 'no' && (lead === 'and' || lead === 'but' || (lead === '' && /[.,;]\s*$/.test(before)))
    return (!apart && (/\b(?:no|without)\b/i.test(before) || A_PART.test(before))) ||
      (/^ha[sd]$/.test(lead) && !/^\s*(?:the )?(?:vomit|stool|poop)\s*$/i.test(before))
  })
}

/** A photo's words with "no blood" let go, or all of them where any other word is not how it looked (CUL-3641). A list
 *  of what doubts or turns it missed one each time it was read ("Almost no blood", "No blood in vomit, a streak in
 *  stool", "Hard to tell in this light, but no blood visible"). Once the owner has edited the details the words can be
 *  theirs, and the prose words count for nothing: "Stool with and without blood". That is loud where they are still
 *  the photo read's own. */
function denied(note: string, edited: boolean): string {
  if (turned(note) || /[§@]/.test(note)) return note
  const marked = edited
    ? note.replace(/^\s*there (?:is|was) (?=(?:no|without)\b)/i, '').replace(NO_BLOOD, (_all: string, lead?: string) => (lead && !/^(?:and|with)$/i.test(lead) ? ` ${lead} § ` : ' § '))
    : note.replace(NO_BLOOD, ' § ')
  const at = marked.indexOf('§')
  if (at < 0) return note
  // Before it alone: "No blood on the carpet" is one place more.
  const text = edited ? marked : `${marked.slice(0, at).replace(DARK_COLOUR, ' ').replace(ON_A_SURFACE, ' @ ')}${marked.slice(at).replace(DARK_COLOUR, ' ')}`
  const read: readonly string[] = text.toLowerCase().match(/[.,;:]|[^\s.,;:]+/g) ?? []
  const first = read.indexOf('§')
  const prose = (i: number): boolean => !edited && i < first
  const looked = (i: number): boolean => LOOKS.has(read[i]) || (prose(i) && PROSE_LOOKS.has(read[i]))
  const sized = (i: number): boolean => prose(i) && PROSE_SIZE.has(read[i])
  const joins = (i: number): boolean => JOINS.has(read[i]) || (prose(i) && read[i] === 'of')
  const howMuch = (i: number): boolean => read[i] === 'no' || (!edited && HOW_MUCH.has(read[i])) || (prose(i) && PROSE_HOW_MUCH.has(read[i]))
  /** Is this word a look, or one that leans on a look? A size alone may lean over a comma: "small, brown puddle". */
  const leads = (i: number): boolean => {
    if (looked(i)) return true
    if (sized(i)) return leads(read[i + 1] === ',' ? i + 2 : i + 1)
    if (howMuch(i)) return !joins(i + 1) && leads(i + 1)
    // "Soft with and firm without blood": the first "with" is of the blood.
    return joins(i) && !(read[i] === 'with' && ['and', 'or'].includes(read[i + 1])) && leads(i + 1)
  }
  const plain = read.every((w, i) => {
    // "No blood mostly" is how much, and "without blood no foam" turns it.
    if (w === '§') return !['no', 'mostly', 'partly', 'partially'].includes(read[i + 1])
    if (w === '@') return i > 0 && looked(i - 1)
    return /^[.,;:]$/.test(w) || leads(i)
  })
  return plain ? note.replace(NO_BLOOD, ' ') : note
}

/** Blood or foreign material marked present or possible, or named in what was typed. "None" says nothing.
 *  The words are the photo read's own until the owner edits them. "No blood seen" is let go only where the blood field beside it says none too. */
export function markedOn(r: Omit<PhotoRow, 'event_id'>): Entry['marked'] {
  const none = r.blood_present === 'none_visible' || r.stool_blood_present === 'no'
  const said = (note: string | null) => (!none || note === null ? note : denied(note, !!r.edited_at))
  const typed = [r.description, r.foreign_material_note].flatMap((note) => bloodNamed({ type: 'vomit', note: said(note) }))
  const blood = r.blood_present === 'fresh_red' || r.blood_present === 'coffee_ground' || r.stool_blood_present === 'yes' || typed.includes('blood') || typed.includes('grounds')
  // Often blood, and said as the color it is: the blood field beside it can say it is unclear.
  const colour = !blood && (typed.length > 0 || BLOOD_COLOURS.has(r.colour ?? '') || BLOOD_COLOURS.has(r.stool_colour ?? '') || BLOOD_COLOURS.has(r.stool_blood_type ?? ''))
  // "Unsure" beside a note of what it may be, too: the entry's own page shows it as possible (CUL-3641).
  const foreign = r.foreign_material_present === 'yes' || (r.foreign_material_present === 'unsure' && (r.foreign_material_note ?? '').trim() !== '')
  return blood || colour || foreign ? { blood, colour, foreign } : undefined
}

/** Are these notes still on live entries of this pet, word for word? Asked before each request
 *  that carries them: an entry deleted while the model writes is not sent again. */
export async function notesStand(admin: SupabaseClient, petId: string, quotes: readonly { event_id: string; quote: string }[]): Promise<boolean> {
  if (quotes.length === 0) return true
  try {
    const { data, error } = await admin.from('events').select('id, notes').eq('pet_id', petId).is('deleted_at', null).in('id', quotes.map((q) => q.event_id))
    if (error || !Array.isArray(data)) return false
    const now = new Map((data as { id: string; notes: string | null }[]).map((e) => [e.id, e.notes]))
    return quotes.every((q) => now.get(q.event_id)?.includes(q.quote))
  } catch {
    return false
  }
}

/** The pet's record, or null when any part of it could not be read to its end. */
export async function readRecord(admin: SupabaseClient, owned: Owned): Promise<PetRecord | null> {
  const petId = owned.petId
  try {
    const [events, courses, bowls, visits, trials, photos] = await Promise.all([
      fetchAll<EntryRow>('events', (r) => r.id, (from, to) => admin.from('events').select(
        'id, event_type, occurred_at, notes, ' +
          'meals(pet_id, food_item_id, intake_rating, component_count, food_items(id, food_type, created_by_user_id)), ' +
          'meal_components(pet_id, id, position, food_item_id, food_label, share, share_source, amount_value, amount_unit, updated_at, deleted_at, food_items(id, food_type, created_by_user_id)), ' +
          'weight_checks(pet_id, weight_kg), ' +
          'medication_administrations!medication_administrations_event_id_fkey(pet_id, medication_id, medication_item_id, adherence, medication_items(generic_name, created_by_user_id))',
        { count: 'exact' })
        .eq('pet_id', petId).is('deleted_at', null).neq('event_type', LOOK_PARENT)
        .order('occurred_at', { ascending: false }).order('id', { ascending: false }).range(from, to)),
      fetchAll<CourseRow>('medications', (r) => r.id, (from, to) => admin.from('medications').select('id, medication_item_id, drug_name', { count: 'exact' })
        .eq('pet_id', petId).order('created_at', { ascending: false }).order('id', { ascending: false }).range(from, to)),
      fetchAll<BowlRow>('feeding_arrangements', (r) => r.id, (from, to) => admin.from('feeding_arrangements').select('id, food_item_id, active_from, active_until, created_at, ended_at', { count: 'exact' })
        .eq('pet_id', petId).eq('method', 'free_choice').is('deleted_at', null).order('created_at', { ascending: false }).order('id', { ascending: false }).range(from, to)),
      // visit-read: exam — "since the last visit" is the page's own window: a call or a text never starts it
      fetchAll<VisitRow>('vet_visits', (r) => r.id, (from, to) => admin.from('vet_visits').select('id, visited_at', { count: 'exact' })
        .eq('pet_id', petId).is('deleted_at', null).eq('channel', 'in_clinic').order('visited_at', { ascending: false }).order('id', { ascending: false }).range(from, to)),
      fetchAll<TrialRow>('diet_trials', (r) => r.id, (from, to) => admin.from('diet_trials').select('id, started_at, ended_at, completed_at, target_duration_days', { count: 'exact' })
        .eq('pet_id', petId).order('created_at', { ascending: false }).order('id', { ascending: false }).range(from, to)),
      // Tested here and never sent, the typed words included (`Sheet.told`).
      fetchAll<PhotoRow>('event_ai_analysis', (r) => r.event_id, (from, to) => admin.from('event_ai_analysis').select('event_id, colour, stool_colour, stool_blood_type, blood_present, stool_blood_present, foreign_material_present, foreign_material_note, description, edited_at', { count: 'exact' })
        .eq('pet_id', petId).order('event_id', { ascending: false }).range(from, to)),
    ])
    if (![events, courses, bowls, visits, trials, photos].every((p) => p.complete)) return null
    const byId = new Map(courses.rows.map((c) => [c.id, c]))
    const spans = parseFreeFedIntakeSpans(bowls.rows.map((b) => ({
      foodItemId: b.food_item_id, activeFrom: b.active_from, activeUntil: b.active_until, createdAt: b.created_at, endedAt: b.ended_at,
    })) as Parameters<typeof parseFreeFedIntakeSpans>[0])
    const entries = events.rows.map((r) => entryOf(r, { petId, uid: owned.uid }, byId, spans))
    // Hung on this pet's own live entries alone: a row for any other finds nothing to hang on.
    const marks = new Map(photos.rows.map((r) => [r.event_id, markedOn(r)]))
    for (const e of entries) { const m = e && marks.get(e.id); if (m) e.marked = m }
    // An entry with no readable time can't be placed, so it can't be counted: not a whole record.
    if (entries.some((e) => e === null)) return null
    return {
      petName: owned.petName, sex: owned.sex, entries: entries as Entry[],
      exams: visits.rows.map((v) => v.visited_at),
      trials: trials.rows.map((t): Trial => ({ startedAt: t.started_at, endedAt: t.ended_at ?? t.completed_at, targetDurationDays: t.target_duration_days })),
    }
  } catch {
    return null
  }
}

const SHORT_LIFE_MS = 3_600_000

/**
 * The live warnings the page's strip reads (`ai_signals`, §4), or null when they are unknown: no
 * row, a failed read, a finding that can't be read, or a row past its hour. The engine sets that hour
 * at the moment a cat's 24 hours without a good meal run out, so an expired row may already be too
 * mild (second look, 3).
 * A row that lives an hour or less was built from a record the engine could not read to its end
 * (`INCOMPLETE_READ_TTL_MS`), or ends as a cat's not-eating call falls due: what it leaves out is
 * not known to be absent, so it is unknown too (adversarial pass 3, B2).
 * `builtAt` goes back with an answer: the page draws it only beside that very Signal (pass 4, 7).
 * Unknown is never "none": AI never appears on a page whose warnings are unknown.
 */
export async function readWarnings(admin: SupabaseClient, petId: string, nowMs: number): Promise<{ list: Warning[]; builtAt: string } | null> {
  try {
    const { data, error } = await admin.from('ai_signals').select('findings, expires_at, generated_at').eq('pet_id', petId)
      .order('expires_at', { ascending: false }).limit(1).maybeSingle()
    if (error || !data) return null
    const row = data as { findings?: unknown; expires_at?: unknown; generated_at?: unknown }
    if (!(typeof row.expires_at === 'string' && Date.parse(row.expires_at) > nowMs)) return null
    const life = typeof row.generated_at === 'string' ? Date.parse(row.expires_at) - Date.parse(row.generated_at) : NaN
    if (!(life > SHORT_LIFE_MS)) return null
    if (!Array.isArray(row.findings)) return null
    const out: Warning[] = []
    for (const raw of row.findings as { text?: unknown; finding?: Record<string, unknown> }[]) {
      const f = raw?.finding
      if (!f || typeof f.type !== 'string') return null
      if (f.priorityClass === 'insight' || f.type === 'stood_down') continue
      if (f.priorityClass !== 'safety' || typeof raw.text !== 'string' || raw.text.trim() === '') return null
      const text = unnamed(f, raw.text)
      if (text === null) return null
      out.push({
        type: f.type, text, state: `${stateOf(f)};${agedOut(f, nowMs)}`,
        ...(typeof f.symptomType === 'string' ? { symptomType: f.symptomType } : {}),
        ...(typeof f.incidentType === 'string' ? { incidentType: f.incidentType } : {}),
        ...(alsoOf(f).length > 0 ? { also: alsoOf(f) } : {}),
      })
    }
    return { list: out, builtAt: row.generated_at as string }
  } catch {
    return null
  }
}

/** The signs a warning speaks of beside its own (CUL-3585): a cat that vomits after turning food down is
 *  an eating card, and a long cough card says that vomiting is logged too (`phrasing.ts`). */
export function alsoOf(f: Record<string, unknown>): string[] {
  if (f.coughVomitAdjacent === true) return ['cough', 'vomit']
  return f.trigger === 'refused_then_vomited' || (f.refusedThenVomited !== undefined && f.refusedThenVomited !== null) ? ['vomit'] : []
}

/** A warning's words with no food or medicine named, for the second model (CUL-3445). The engine
 *  prints a typed name in two sentences (`phrasing.ts` `templateIntakeDecline`, `careState.ts`
 *  `sourceSentence`), and each has its own words for when there is none: those stand in. Null when a
 *  food's name is there and that sentence is not: the warning is then unread. */
export function unnamed(f: Record<string, unknown>, text: string): string | null {
  // The food first: its name can hold anything, the other sentence's words too.
  const food = f.refusedFoodLabel
  let out = text
  if (typeof food === 'string' && food !== '') {
    const said = `turned down ${food}, which`
    if (text.includes(said)) out = text.replace(said, 'turned down a food they usually finish, which')
    else if (text.includes(food)) return null
  }
  return out.replace(/( vet started ).+( for it\.)/s, (all, a: string, b: string) => (all === `${a}the trial${b}` ? all : `${a}the medication${b}`))
}

/** A finding's flags and named states, one level down too, with no count, date or free text. How
 *  soon to act is a `tier` on some findings and a pair of booleans on others (a cat that ate
 *  nothing in 24 hours: adversarial pass 2, C), and a new one would be missed by name. So all of
 *  them count: an answer read beside "keep an eye on it" is not one to show beside "call today". */
export function stateOf(f: Record<string, unknown>, deep = true): string {
  return Object.keys(f).sort().flatMap((k) => {
    const v = f[k]
    if (/(?:label|text|name|note)s?$/i.test(k)) return [] // a food's name is the owner's words, not a state
    if (typeof v === 'boolean') return [`${k}=${v}`]
    if (typeof v === 'string' && /^[a-z][a-z_]*$/.test(v)) return [`${k}=${v}`]
    if (typeof v === 'string' && k.endsWith('Iso')) return [`${k} set`]
    if (deep && v !== null && typeof v === 'object' && !Array.isArray(v)) return [`${k}(${stateOf(v as Record<string, unknown>, false)})`]
    if (deep && Array.isArray(v)) return [`${k}[${v.filter((x) => typeof x === 'string' && /^[a-z][a-z_]*$/.test(x)).sort().join()}]`]
    return []
  }).join(';')
}

/** Which warnings and how urgent, not their words: a count inside one can move without the warning changing. */
export function warningPrint(warnings: readonly Warning[]): string[] {
  return [...new Set(warnings.map((w) => [w.type, w.symptomType ?? '', w.incidentType ?? '', w.state].join(':')))].sort()
}
