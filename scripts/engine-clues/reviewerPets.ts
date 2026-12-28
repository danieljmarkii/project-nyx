// Eight more made up pets, by the second reviewer. The reviewer had read the clue code and set out to break it, so these
// lean on its weak spots: a medicine that does harm twice, a careless owner, food that comes up an hour later, a cat who
// turns down every meal. testShelf.deno.ts runs them with `--who reviewer`.

import { DAY, HOUR, MIN, type ClueRecord } from './clueRecord.ts'
import { CARELESS, CAREFUL, makePet, ORDINARY, type Food, type MadeUpPet, type Slot } from './madeUpPets.ts'

const food = (id: string, label: string, form: Food['form'], protein: string): Food => ({ id, label, form, protein })
const rabbit = food('rabbit-pate', 'Rabbit pate', 'wet', 'rabbit')
const venison = food('venison-dry', 'Venison kibble', 'dry', 'venison')
const cod = food('cod-wet', 'Cod flakes', 'wet', 'cod')
const yak = food('yak-chew', 'Yak chew', 'treat', 'yak')
const porkBite = food('pork-bite', 'Pork bites', 'treat', 'pork')
const catDay = (): Slot[] => [{ hour: 7, pick: [[venison, 1]] }, { hour: 12, pick: [[cod, 1]] }, { hour: 18, pick: [[venison, 1]] }]
const dogDay = (extra: Slot[] = []): Slot[] => [{ hour: 7, pick: [[venison, 1]] }, { hour: 17, pick: [[venison, 1]] }, { hour: 10, pick: [[porkBite, 1]], p: 0.7 }, ...extra]
const base = { days: 200, group: 'something' as const }

export const REVIEWER: MadeUpPet[] = [
  { ...base, id: 'hairball-cat', says: 'Sick a little under once a week, at random, for as long as anyone can remember. Nothing to find', species: 'cat', owner: CAREFUL, feeding: catDay, signs: [{ type: 'vomit', perWeek: 0.8, runs: 0, drift: 0 }], right: [], fair: ['no_weight|*|*|*'], since: 0, group: 'nothing' },
  { ...base, id: 'old-dog-coughs', says: 'An old dog who coughs in patches. Nothing to find', species: 'dog', owner: ORDINARY, feeding: () => dogDay([{ hour: 20, pick: [[yak, 1]], p: 0.2 }]), signs: [{ type: 'cough', perWeek: 2.5, runs: 0.35, drift: 0.4 }], right: [], fair: [], since: 0, group: 'nothing' },
  { ...base, id: 'sore-dog', says: 'Three weeks of a pain tablet, and sick four times a week on it', species: 'dog', owner: ORDINARY, feeding: () => dogDay(), signs: [{ type: 'vomit', perWeek: 0.25, runs: 0, drift: 0.1 }], effects: [{ kind: 'spell', sign: 'vomit', day: 91, days: 20, perDay: 0.57 }], courses: [{ drug: 'pain-tablet', label: 'Pain tablet', from: 90, days: 21, missed: 0.05, partial: 0.05 }], right: ['is_it_working|vomit|drug:pain-tablet|more'], fair: ['what_was_new|vomit|drug:pain-tablet|*'], since: 91 },
  { ...base, id: 'skin-cat-two-courses', says: 'A skin antibiotic makes her sick six times as often, and she is put on it twice', species: 'cat', owner: ORDINARY, feeding: catDay, signs: [{ type: 'vomit', perWeek: 1.5, runs: 0.1, drift: 0.1 }, { type: 'itch', perWeek: 2, runs: 0.2, drift: 0.2 }], effects: [{ kind: 'drug', sign: 'vomit', drug: 'antibiotic', times: 6, after: 0 }], courses: [80, 120].map((from) => ({ drug: 'antibiotic', label: 'Antibiotic', from, days: 10, missed: 0.03, forSign: 'itch' })), right: ['is_it_working|vomit|drug:antibiotic|more'], fair: ['what_was_new|vomit|drug:antibiotic|*'], since: 80 },
  { ...base, id: 'itchy-dog-helped', says: 'A tablet stops four itchy spells in five. A careless owner', species: 'dog', owner: CARELESS, feeding: () => dogDay(), signs: [{ type: 'itch', perWeek: 5, runs: 0.2, drift: 0.2 }], effects: [{ kind: 'drug', sign: 'itch', drug: 'allergy-tablet', times: 0.2, after: 3 }], courses: [{ drug: 'allergy-tablet', label: 'Allergy tablet', from: 80, days: 70, missed: 0.12, partial: 0.05, forSign: 'itch' }], right: ['is_it_working|itch|drug:allergy-tablet|fewer'], fair: ['cannot_see_eating|*|*|*'], since: 83 },
  { ...base, id: 'yak-chew-dog', says: 'Loose stool the day after a chew, one time in two', species: 'dog', owner: ORDINARY, feeding: () => dogDay([{ hour: 19, pick: [[yak, 1]], p: 0.28 }]), signs: [{ type: 'diarrhea', perWeek: 0.3, runs: 0.1, drift: 0.1 }], effects: [{ kind: 'next_day', sign: 'diarrhea', food: 'yak-chew', chance: 0.5 }], right: ['day_before|diarrhea|food:yak-chew|comes_first'], fair: ['new_kind|*|*|*'], since: 0 },
  { ...base, id: 'slow-rabbit-cat', says: 'Rabbit comes back up 45 to 110 minutes later, one time in three', species: 'cat', owner: ORDINARY, feeding: () => [{ hour: 7, pick: [[venison, 1]] }, { hour: 12, pick: [[rabbit, 1], [cod, 1]] }, { hour: 18, pick: [[venison, 1]] }, { hour: 22, pick: [[rabbit, 1], [cod, 1]] }], signs: [{ type: 'vomit', perWeek: 0.25, runs: 0, drift: 0 }], effects: [{ kind: 'soon', sign: 'vomit', food: (x) => x.id === 'rabbit-pate', chance: 0.33, wait: [45, 110] }], right: ['right_after|vomit|food:rabbit-pate|comes_first'], fair: ['right_after|vomit|form:wet|comes_first', 'right_after|vomit|any|*', 'day_before|vomit|food:rabbit-pate|comes_first'], since: 0 },
  { ...base, id: 'turns-it-all-down', says: 'Sick at ten on day 120, then turns down every meal for 36 hours. Each one is written down as it happens', species: 'cat', owner: { ...ORDINARY, rates: 0.15 }, feeding: catDay, signs: [{ type: 'vomit', perWeek: 1, runs: 0.1, drift: 0.1 }], right: ['cannot_see_eating|*|*|not_since', 'cannot_see_eating|*|*|leaving'], fair: ['cannot_see_eating|*|*|*'], since: 120 },
]

export function makeReviewerPet(p: MadeUpPet, seed: number): ClueRecord {
  const r = makePet(p, seed)
  if (p.id !== 'turns-it-all-down') return r
  const day0 = Date.UTC(2025, 0, 6)
  const from = day0 + 120 * DAY + 10 * HOUR
  const to = from + 36 * HOUR
  const refused = [[120, 12], [120, 18], [121, 7], [121, 12], [121, 18]].map(([d, h]) => ({ at: day0 + d * DAY + h * HOUR, noon: h === 12 })).filter((x) => x.at <= to)
    .map((x, i) => ({ id: `no${i}`, at: x.at, typed: x.at + 5 * MIN, food: x.noon ? cod.id : venison.id, label: x.noon ? cod.label : venison.label, form: x.noon ? cod.form : venison.form, proteins: [x.noon ? cod.protein : venison.protein], rating: 'refused' as const }))
  return {
    ...r,
    signs: [...r.signs.filter((s) => s.at < from - 12 * HOUR || s.at > to), { id: 'the-one', type: 'vomit', at: from, typed: from + 2 * MIN, timed: true }].sort((a, b) => a.at - b.at),
    feeds: [...r.feeds.filter((f) => f.at < from || f.at > to), ...refused].sort((a, b) => a.at - b.at),
  }
}
