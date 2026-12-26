// One real pet's private dump, turned into what the clue engine reads, as it stood at T.
// No data is in this file. The live engine would need exactly one more column than it pulls today
// (the time a row was typed in) and the doses it already has behind a switch.

import { onsetIsTimeEligible, type OnsetConfidence } from '../../lib/mealTiming.ts'
import type { ClueRecord, CluePhotoFlag, Form, Rating } from './clueRecord.ts'
import type { Dump, Json } from './dumpRows.ts'

const ms = (v: Json | undefined): number => Date.parse(String(v))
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
export function shortName(brand: string | null, product: string | null, protein: string | null): string {
  if (brand && protein) return `${brand} ${protein.toLowerCase()}`
  const full = `${brand ?? ''} ${product ?? ''}`.trim()
  return full.length <= 32 ? full : `${full.slice(0, 32).replace(/\s+\S*$/, '')}`
}

const SIGNS = new Set(['vomit', 'diarrhea', 'itch', 'scratch', 'skin_reaction', 'cough', 'sneeze'])

export function clueRecordAtT(d: Dump, T: number): ClueRecord {
  const here = (r: Record<string, Json>): boolean => ms(r.created_at) <= T && (r.deleted_at == null || ms(r.deleted_at) > T)
  const events = d.events.filter(here)
  const drugName = (id: Json | undefined): string => {
    const m = d.medItems.get(String(id))
    return (m && (str(m.brand_name) ?? str(m.generic_name))) ?? 'the medicine'
  }
  const adminByEvent = new Map(d.administrations.map((a) => [String(a.event_id), a]))
  const flags: CluePhotoFlag[] = []
  for (const a of d.analyses) {
    if (ms(a.created_at) > T) continue
    const e = events.find((x) => x.id === a.event_id)
    if (!e) continue
    if (a.blood_present === 'fresh_red' || a.blood_present === 'coffee_ground') flags.push({ at: ms(e.occurred_at), typed: ms(a.created_at), sign: String(e.event_type), flag: 'blood' })
    if (a.foreign_material_present === 'yes') flags.push({ at: ms(e.occurred_at), typed: ms(a.created_at), sign: String(e.event_type), flag: 'foreign' })
  }
  return {
    pet: { name: d.pet.name, species: d.pet.species === 'dog' ? 'dog' : 'cat', sex: d.pet.sex === 'female' || d.pet.sex === 'male' ? d.pet.sex : null, units: 'lb' },
    tz: d.tz,
    signs: events.filter((e) => SIGNS.has(String(e.event_type))).map((e) => ({
      id: String(e.id), type: String(e.event_type), at: ms(e.occurred_at), typed: ms(e.created_at),
      timed: onsetIsTimeEligible(str(e.occurred_at_confidence) as OnsetConfidence | null),
    })),
    feeds: d.meals.filter(here).map((m) => {
      const f = d.foods.get(String(m.food_item_id))
      const label = f ? shortName(str(f.brand), str(f.product_name), str(f.primary_protein)) : 'a mixed bowl'
      return {
        id: String(m.event_id), at: ms(m.occurred_at), typed: ms(m.created_at), food: String(m.food_item_id ?? `mixed:${m.event_id}`), label,
        form: formOf(f ? str(f.format) : null, f ? str(f.food_type) : null),
        proteins: f && Array.isArray(f.proteins) ? (f.proteins as string[]) : [],
        rating: str(m.intake_rating) as Rating | null,
      }
    }),
    doses: events.filter((e) => e.event_type === 'medication' && adminByEvent.has(String(e.id))).map((e) => {
      const a = adminByEvent.get(String(e.id)) as Record<string, Json>
      return { at: ms(e.occurred_at), typed: ms(e.created_at), drug: String(a.medication_item_id), label: drugName(a.medication_item_id), taken: a.adherence === 'given' ? 'full' : a.adherence === 'partial' ? 'partial' : 'none', sized: a.dose_amount != null && a.dose_amount !== '' }
    }),
    courses: d.regimens.map((c) => ({ drug: String(c.medication_item_id), label: drugName(c.medication_item_id), from: ms(c.started_at), to: c.ended_at == null ? null : ms(c.ended_at), typed: ms(c.created_at) })),
    weights: d.weights.flatMap((w) => {
      const e = events.find((x) => x.id === w.event_id)
      return e ? [{ at: ms(e.occurred_at), typed: ms(e.created_at), kg: Number(w.weight_kg) }] : []
    }),
    visits: d.visits.filter(here).map((v) => ({ at: ms(v.visited_at), typed: ms(v.created_at) })),
    photoFlags: flags,
    otherLogs: events.filter((e) => !SIGNS.has(String(e.event_type)) && e.event_type !== 'medication').map((e) => ({ at: ms(e.occurred_at), typed: ms(e.created_at), kind: String(e.event_type) })),
    booked: d.appointments.filter((a) => here(a) && a.cancelled_at == null).map((a) => ({ at: ms(a.scheduled_at), typed: ms(a.created_at) })),
  }
}
