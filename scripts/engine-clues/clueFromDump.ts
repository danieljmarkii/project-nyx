// One real pet's private dump, turned into what the clue engine reads, as it stood at T.
// No data is in this file. The live engine would need exactly one more column than it pulls today
// (the time a row was typed in) and the doses it already has behind a switch.

import { onsetIsTimeEligible, type OnsetConfidence } from '../../lib/mealTiming.ts'
import { DAY, type ClueRecord, type CluePhotoFlag, type Form, type Rating } from './clueRecord.ts'
import type { Dump, Json } from './dumpRows.ts'

const ms = (v: Json | undefined): number => Date.parse(String(v))
/** A date with no time (a visit, a course) sits at midday, or it lands on the day before for anyone west of Greenwich. */
const day = (v: Json | undefined): number => ms(v) + (/^\d{4}-\d{2}-\d{2}$/.test(String(v)) ? 12 * 3_600_000 : 0)
const str = (v: Json | undefined): string | null => (typeof v === 'string' && v !== '' ? v : null)

/** What was in the bowl, by its format first: a kibble given as a treat is still kibble. */
export function formOf(format: string | null, type: string | null): Form {
  if (format === 'dry_kibble') return 'dry'
  if (format === 'wet_canned') return 'wet'
  if (type === 'treat' || format === 'treat' || format === 'jerky' || format === 'freeze_dried') return 'treat'
  return 'other'
}

/** A name short enough to read on a card: the maker and the meat ("Instinct rabbit"), else the product cut
 *  at a word. */
export function shortName(brand: string | null, product: string | null, protein: string | null, form: Form = 'other'): string {
  const full = `${brand ?? ''} ${product ?? ''}`.trim()
  const name = brand && protein ? `${brand} ${protein.toLowerCase()}` : full.length <= 32 ? full : `${full.slice(0, 32).replace(/\s+\S*$/, '')}`
  // One brand sells the same meat dry, wet and as a treat, so the name says which.
  const kind = form === 'dry' ? 'dry food' : form === 'wet' ? 'wet food' : form === 'treat' ? 'treats' : ''
  return !kind || /\b(dry|kibble|biscuits?|wet|pate|canned|treats?|jerky)\b/i.test(name) ? name : `${name} ${kind}`
}

/** The owner's "what is it for", as a sign the app logs. Anything else ("ear infection") is null. */
export function signFor(text: string | null): string | null {
  if (!text) return null
  const t = text.toLowerCase()
  if (/cough|asthma|wheez/.test(t)) return 'cough'
  if (/vomit|nausea|throwing up/.test(t)) return 'vomit'
  if (/diarr|loose stool/.test(t)) return 'diarrhea'
  if (/sneez|congest|runny nose/.test(t)) return 'sneeze'
  if (/itch|scratch|allerg/.test(t)) return 'itch'
  return null
}
const LOCAL = new Set(['otic', 'ophthalmic', 'topical', 'drops'])

const SIGNS = new Set(['vomit', 'diarrhea', 'itch', 'scratch', 'skin_reaction', 'cough', 'sneeze', 'lethargy'])

export function clueRecordAtT(d: Dump, T: number): ClueRecord {
  const here = (r: Record<string, Json>): boolean => ms(r.created_at) <= T && (r.deleted_at == null || ms(r.deleted_at) > T)
  const events = d.events.filter(here)
  const drugName = (id: Json | undefined): string => {
    const m = d.medItems.get(String(id))
    return (m && (str(m.brand_name) ?? str(m.generic_name))) ?? 'the medicine'
  }
  const adminByEvent = new Map(d.administrations.map((a) => [String(a.event_id), a]))
  const isLocal = (id: Json | undefined): boolean => {
    const m = d.medItems.get(String(id))
    return (m !== undefined && (LOCAL.has(String(m.form)) || LOCAL.has(String(m.default_route)))) || d.regimens.some((r) => r.medication_item_id === id && LOCAL.has(String(r.route)))
  }
  const partsOf = new Map<string, string[]>()
  for (const c of d.components) if (ms(c.created_at) <= T && (c.deleted_at == null || ms(c.deleted_at) > T) && c.food_item_id != null) partsOf.set(String(c.event_id), [...(partsOf.get(String(c.event_id)) ?? []), String(c.food_item_id)])
  const flags: CluePhotoFlag[] = []
  for (const a of d.analyses) {
    if (ms(a.created_at) > T) continue
    const e = events.find((x) => x.id === a.event_id)
    if (!e) continue
    // What the photo read said that evening. An owner may have corrected it weeks later, and the correction is not
    // known yet. The live engine's replay does the same (dumpRows.ts).
    const raw = (a.ai_raw_payload ?? {}) as Record<string, Json>
    const editedLater = a.edited_at != null && ms(a.edited_at) > T
    const then = (field: string): string | null => (editedLater ? str(raw[field]) ?? str(a[field]) : str(a[field]))
    if (then('blood_present') === 'fresh_red' || then('blood_present') === 'coffee_ground') flags.push({ at: ms(e.occurred_at), typed: ms(a.created_at), sign: String(e.event_type), flag: 'blood' })
    if (then('foreign_material_present') === 'yes') flags.push({ at: ms(e.occurred_at), typed: ms(a.created_at), sign: String(e.event_type), flag: 'foreign' })
  }
  return {
    pet: { name: d.pet.name, species: d.pet.species === 'dog' ? 'dog' : 'cat', sex: d.pet.sex === 'female' || d.pet.sex === 'male' ? d.pet.sex : null, units: 'lb' },
    tz: d.tz,
    signs: events.filter((e) => SIGNS.has(String(e.event_type))).map((e) => ({
      id: String(e.id), type: String(e.event_type), at: ms(e.occurred_at), typed: ms(e.created_at),
      timed: onsetIsTimeEligible(str(e.occurred_at_confidence) as OnsetConfidence | null),
    })),
    // A mixed bowl is read as its parts, all put down together. One whose parts were never named is left as
    // one unnamed food, so it can never look like something new.
    feeds: d.meals.filter(here).flatMap((m) => {
      const parts = m.food_item_id != null ? [String(m.food_item_id)] : partsOf.get(String(m.event_id)) ?? ['unnamed']
      return parts.map((id) => {
        const f = d.foods.get(id)
        const form = formOf(f ? str(f.format) : null, f ? str(f.food_type) : null)
        return {
          id: `${String(m.event_id)}:${id}`, at: ms(m.occurred_at), typed: ms(m.created_at), food: id,
          label: f ? shortName(str(f.brand), str(f.product_name), str(f.primary_protein), f.food_type === 'treat' ? 'treat' : form) : 'a food with no name', // a dry treat counts as dry, and is still called a treat
          form,
          proteins: f && Array.isArray(f.proteins) ? (f.proteins as string[]) : [],
          rating: str(m.intake_rating) as Rating | null,
          ...(f?.food_type === 'treat' ? { treat: true } : {}),
        }
      })
    }),
    doses: events.filter((e) => e.event_type === 'medication' && adminByEvent.has(String(e.id))).map((e) => {
      const a = adminByEvent.get(String(e.id)) as Record<string, Json>
      return { at: ms(e.occurred_at), typed: ms(e.created_at), drug: String(a.medication_item_id), label: drugName(a.medication_item_id), taken: a.adherence === 'given' ? 'full' : a.adherence === 'partial' ? 'partial' : 'none', sized: a.dose_amount != null && a.dose_amount !== '', local: isLocal(a.medication_item_id) }
    }),
    courses: d.regimens.map((c) => ({ drug: String(c.medication_item_id), label: drugName(c.medication_item_id), from: day(c.started_at), to: c.ended_at == null ? null : day(c.ended_at), typed: ms(c.created_at), forSign: signFor(str(c.indication)), local: isLocal(c.medication_item_id) })),
    weights: d.weights.flatMap((w) => {
      const e = events.find((x) => x.id === w.event_id)
      return e ? [{ at: ms(e.occurred_at), typed: ms(e.created_at), kg: Number(w.weight_kg) }] : []
    }),
    visits: d.visits.filter(here).map((v) => ({ at: day(v.visited_at), typed: ms(v.created_at) })),
    photoFlags: flags,
    otherLogs: events.filter((e) => !SIGNS.has(String(e.event_type)) && e.event_type !== 'medication').map((e) => ({ at: ms(e.occurred_at), typed: ms(e.created_at), kind: String(e.event_type) })),
    booked: d.appointments.filter((a) => here(a) && a.cancelled_at == null).map((a) => ({ at: ms(a.scheduled_at), typed: ms(a.created_at) })),
    bowls: d.arrangements.filter((a) => a.method === 'free_choice' && here(a)).map((a) => {
      const f = d.foods.get(String(a.food_item_id))
      const form = formOf(f ? str(f.format) : null, f ? str(f.food_type) : null)
      const end = a.ended_at != null ? ms(a.ended_at) : a.active_until == null ? null : ms(a.active_until) + DAY // the last day counts
      return { food: String(a.food_item_id), label: f ? shortName(str(f.brand), str(f.product_name), str(f.primary_protein), form) : 'a bowl', form, from: ms(a.active_from), to: end, typed: ms(a.created_at) }
    }),
  }
}
