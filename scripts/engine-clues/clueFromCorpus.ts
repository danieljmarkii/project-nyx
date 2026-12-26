// The repo's own made up pets (supabase/functions/_shared/engineCorpus/trajectory), as the clue engine
// reads them. They were written for the live Signal, by someone else, before clues existed, so they are
// the fairer half of the false clue test.

import type { SyntheticRecord } from '../../supabase/functions/_shared/engineCorpus/trajectory/types.ts'
import type { ClueRecord, Rating } from './clueRecord.ts'

const SIGNS = new Set(['vomit', 'diarrhea', 'itch', 'scratch', 'skin_reaction', 'cough', 'sneeze', 'lethargy'])

export function clueRecordOfCorpus(r: SyntheticRecord, petKey: string): ClueRecord {
  const pet = r.pets.find((p) => p.key === petKey)
  if (!pet) throw new Error(`no pet ${petKey} in ${r.scenarioId}`)
  const foods = new Map(r.foods.map((f) => [f.id, f]))
  const alive = <T extends { petKey: string }>(xs: T[]): T[] => xs.filter((x) => x.petKey === petKey && (x as { del?: string | null }).del == null)
  const weightAt = new Map(r.weightChecks.filter((w) => w.petKey === petKey).map((w) => [w.event_id, w.weight_kg]))
  const events = alive(r.events)
  return {
    pet: { name: pet.name, species: pet.species === 'dog' ? 'dog' : 'cat' },
    tz: r.tz,
    signs: events.filter((e) => SIGNS.has(e.ty)).map((e) => ({ id: e.id, type: e.ty, at: Date.parse(e.at), typed: Date.parse(e.cr), timed: e.cf !== 'window' })),
    feeds: alive(r.meals).map((m) => {
      const f = foods.get(m.foodItemId)
      return { id: m.id, at: Date.parse(m.at), typed: Date.parse(m.cr), food: m.foodItemId, label: f?.productName ?? 'food', form: f?.foodType ?? 'other', proteins: f?.proteins ?? [], rating: (m.rating ?? null) as Rating | null }
    }),
    doses: [], courses: [],
    weights: events.filter((e) => weightAt.has(e.id)).map((e) => ({ at: Date.parse(e.at), typed: Date.parse(e.cr), kg: weightAt.get(e.id) as number })),
    visits: [], photoFlags: [], otherLogs: [], booked: [],
  }
}
