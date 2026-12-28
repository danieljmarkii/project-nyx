// Made up pets with known answers, for testing clues.
//
// Why not the repo's trajectory corpus alone: it has no medicines, no typed in times apart from the
// event times, no new foods and no missed doses, and those are what clues read. This file adds them.
// The repo's own healthy pets are run as well (clueFromCorpus.ts), so the false clue rate is not
// only measured on pets I wrote.
//
// Each pet is a WORLD (what she ate, what she was given, what made her sick) seen through an OWNER
// (what got logged, when it was typed in, what was found afterwards). The clue engine is only ever
// given the owner's version. `right` is the answer key; `fair` lists things that are true of the pet
// but are not the cause, so they are neither right nor wrong.
//
// Every rate here is a round number picked before any clue was run. None comes from a real pet.

import { chance, normal, poisson, stream, type Rng } from '../../supabase/functions/_shared/engineCorpus/trajectory/rng.ts'
import { DAY, HOUR, MIN, type ClueCourse, type ClueDose, type ClueFeed, type ClueRecord, type ClueSign, type Form, type Rating, type Species } from './clueRecord.ts'

export interface Food { id: string; label: string; form: Form; protein: string }
export interface Slot { hour: number; pick: [Food, number][]; /** Chance this slot happens on a day. */ p?: number }

export interface Owner {
  name: string
  /** Chance a feed gets logged at all. */
  logs: number
  /** Of the logged feeds, how many are typed in as they are given. The rest go in that evening. */
  live: number
  /** Chance that a feed she skipped, just before a sign, is added when the sign is logged. */
  addsAfter: number
  /** 'back': typed after the sign with the feed's true time. 'now': typed a minute before the sign, both stamped "now". */
  addHow: 'back' | 'now'
  /** Chance a sign is logged, and that a logged one was found later and not seen. */
  signs: number
  found: number
  /** Chance a meal gets a "how much did she eat" rating. */
  rates: number
  /** Chance of a day with nothing logged at all. */
  daysOff: number
  /** One kind of food she forgets to log far more than the rest. */
  forgets?: { form: Form; logs: number }
  /** The hours somebody is home and awake. A sign at any other hour is found later and not seen. */
  sees?: [number, number][]
  /** She finds the mess when she comes to feed, logs the meal and then the vomit as "just now", and never says it was found. */
  findsAtMeals?: boolean
  /** Logs everything for this many days after a sign, and one day in five otherwise. */
  burst?: number
  /** Weeks somebody else feeds her: all of it typed in from memory when the owner is back, at the usual hours. */
  away?: { from: number; days: number }[]
  /** Treats are only logged this often, except for the week after a sign, when she is worried and logs them all. */
  treatsWhenCalm?: number
  /** From this day she stops logging the meal at this hour (she leaves for work before it, or someone else gives it). */
  dropsHour?: { hour: number; from: number }
  /** Anything between 11 pm and 6 am is found in the morning, and nobody saw it. */
  sleepsThroughIt?: boolean
  /** Between these days she logs this share of what she usually would. Over 1 is keener than usual. */
  mood?: { from: number; days: number; meals: number; signs: number }
  /** Logs for `on` days, then nothing at all for `off` days, and round again. */
  bursts?: { on: number; off: number }
}

export const CAREFUL: Owner = { name: 'careful', logs: 0.97, live: 0.95, addsAfter: 0, addHow: 'back', signs: 0.98, found: 0.05, rates: 0.8, daysOff: 0.02 }
export const ORDINARY: Owner = { name: 'ordinary', logs: 0.8, live: 0.75, addsAfter: 0.4, addHow: 'back', signs: 0.9, found: 0.25, rates: 0.4, daysOff: 0.08 }
export const CARELESS: Owner = { name: 'careless', logs: 0.55, live: 0.6, addsAfter: 0.8, addHow: 'back', signs: 0.8, found: 0.35, rates: 0.15, daysOff: 0.2 }
/** Adds the missing meal in the same breath as the vomit, both stamped "now". The hardest trap. */
export const CARELESS_NOW: Owner = { ...CARELESS, name: 'careless, logs both at once', addHow: 'now' }

export interface SignSpec { type: string; perWeek: number; /** Chance a bad day is followed by another. */ runs: number; /** How far the pace drifts on its own. */ drift: number }

export type Effect =
  /** `wait`: minutes after the meal, least and most. Left out: 3 up to whatever the run asks for (`latest`). */
  | { kind: 'soon'; sign: string; food: (f: Food) => boolean; chance: number; from?: number; to?: number; wait?: [number, number] }
  | { kind: 'next_day'; sign: string; food: string; chance: number }
  | { kind: 'missed_dose'; sign: string; drug: string; chance: number }
  | { kind: 'off_food_first'; sign: string; chance: number }
  | { kind: 'drug'; sign: string; drug: string; times: number; after: number }
  | { kind: 'spell'; sign: string; day: number; days: number; perDay: number }
  | { kind: 'soon_dose'; sign: string; drug: string; chance: number }
  /** Given the evening before because she already seemed off, and again on the bad day. It causes nothing. */
  | { kind: 'comfort'; sign: string; food: Food; chance: number }
  /** A bug: on these days most of what goes down comes straight back up. */
  | { kind: 'bug'; sign: string; day: number; days: number; chance: number }
  /** Noticed only when she is home: at the weekend. */
  | { kind: 'weekend'; sign: string; chance: number }
  | { kind: 'hour'; sign: string; hour: number; chance: number }
  /** Exactly these, by day and hour. */
  | { kind: 'at'; sign: string; times: [number, number][] }
  /** Something about this day of the week upsets her, and it is not the food. */
  | { kind: 'weekday'; sign: string; day: number; chance: number }
  /** The pace changes by itself on this day and stays changed. */
  | { kind: 'turns'; sign: string; day: number; times: number }

export interface Course {
  drug: string
  label: string
  from: number
  days: number
  every?: number
  /** Given at these hours each day. Left out: once, at 8. */
  hours?: number[]
  /** It goes in with the meal nearest those hours. */
  withMeal?: boolean
  missed?: number
  partial?: number
  /** What the owner said it is for. Left out when she did not say. */
  forSign?: string
  /** Ear drops and the like. */
  local?: boolean
  /** She starts it the day after she first logs this sign, on or after day `from`. For drugs that do nothing. */
  because?: string
  /** With `because`: the first dose goes in this many hours after that sign, not the next morning. */
  hoursAfter?: number
}

export interface MadeUpPet {
  id: string
  says: string
  species: Species
  owner: Owner
  days: number
  feeding: (day: number, rng: Rng) => Slot[]
  signs: SignSpec[]
  effects?: Effect[]
  courses?: Course[]
  /** Share of meals logged from a day on (thinning), and the day ratings stop. */
  thins?: { from: number; to: number }
  ratingsStop?: number
  /** A pill given two hours after a logged sign, when her owner thinks of it. No course on file. */
  asNeeded?: { sign: string; drug: string; label: string; from: number; chance: number }
  /** After the first of these signs on or after `day`, her owner feeds something plain for some days. */
  plainFood?: { sign: string; day: number; days: number; food: Food }
  /** From this day only this share of meals gets a rating: she forgets, and rates one now and then. */
  ratesTo?: { from: number; share: number }
  /** From this day the pet turns down this share of her meals, and those are always rated. */
  turnsDown?: { from: number; share: number; /** How she leaves it. Left out: refused outright. */ as?: Rating }
  /** Food that is down all day: she eats from it `visits` times a day and nobody logs that. `told`: the app knows. */
  bowl?: { food: Food; visits: number; told: boolean }
  /** Someone else is looking after her for these days, and logs this share of what the owner would. */
  sitter?: { from: number; days: number; logs: number }
  /** From this day she eats this share of her usual meals, and loses weight. */
  eatsLess?: { from: number; share: number }
  /** Its answer is false before `since`, so a clue that says it earlier is not right. */
  notBefore?: true
  /** Sick at this hour of this day, and not a bite for this long after. */
  fasts?: { day: number; hour: number; hours: number }[]
  weights?: [number, number][]
  /** `kind|sign|at|way`, with * for anything. The first group is what a good clue would say. */
  right: string[]
  fair: string[]
  /** The day the answer first becomes true, for "how soon". */
  since: number
  group: 'nothing' | 'something'
}

const START = Date.UTC(2025, 0, 6)
const f = (id: string, label: string, form: Form, protein: string): Food => ({ id, label, form, protein })
export const FOOD = {
  chickenDry: f('chicken-dry', 'Chicken kibble', 'dry', 'chicken'),
  turkeyDry: f('turkey-dry', 'Turkey kibble', 'dry', 'turkey'),
  salmonWet: f('salmon-wet', 'Salmon pate', 'wet', 'salmon'),
  beefWet: f('beef-wet', 'Beef stew', 'wet', 'beef'),
  duckWet: f('duck-wet', 'Duck pate', 'wet', 'duck'),
  tunaWet: f('tuna-wet', 'Tuna flakes', 'wet', 'tuna'),
  biscuit: f('biscuit', 'Biscuits', 'treat', 'wheat'),
  chew: f('chew', 'Rawhide chew', 'treat', 'beef'),
  scraps: f('scraps', 'Table scraps', 'treat', 'pork'),
  freeze: f('freeze', 'Freeze dried chicken', 'treat', 'chicken'),
  plain: f('plain-chicken', 'Plain chicken', 'other', 'chicken'),
  lambDry: f('lamb-dry', 'Lamb kibble', 'dry', 'lamb'),
}
const F = FOOD

/** Two dry and two wet meals at set hours: a very common cat day. */
const catMixed = (): Slot[] => [
  { hour: 7, pick: [[F.chickenDry, 6], [F.salmonWet, 4]] },
  { hour: 12, pick: [[F.chickenDry, 5], [F.beefWet, 5]] },
  { hour: 18, pick: [[F.chickenDry, 4], [F.salmonWet, 6]] },
  { hour: 22, pick: [[F.chickenDry, 5], [F.beefWet, 5]] },
  { hour: 15, pick: [[F.freeze, 1]], p: 0.3 },
]
/** Breakfast is always dry, dinner always wet. */
const catFixed = (): Slot[] => [
  { hour: 7, pick: [[F.chickenDry, 1]] },
  { hour: 13, pick: [[F.salmonWet, 1]] },
  { hour: 19, pick: [[F.salmonWet, 1]] },
]
const catRotating = (day: number): Slot[] => {
  const wet = [F.salmonWet, F.beefWet, F.duckWet, F.tunaWet][Math.floor(day / 3) % 4]
  const dry = [F.chickenDry, F.turkeyDry, F.lambDry][Math.floor(day / 9) % 3]
  return [
    { hour: 7, pick: [[dry, 1], [wet, 1]] },
    { hour: 17, pick: [[wet, 2], [dry, 1]] },
    { hour: 22, pick: [[dry, 1]] },
    { hour: 14, pick: [[F.freeze, 1], [F.biscuit, 1]], p: 0.5 },
  ]
}
const dogDay = (extra: Slot[] = []): Slot[] => [
  { hour: 7, pick: [[F.lambDry, 1]] },
  { hour: 18, pick: [[F.lambDry, 1]] },
  { hour: 12, pick: [[F.biscuit, 1]], p: 0.8 },
  { hour: 21, pick: [[F.biscuit, 1]], p: 0.4 },
  ...extra,
]

const D = 210
const cat = { species: 'cat' as Species, days: D }
const dog = { species: 'dog' as Species, days: D }
const vomit = (perWeek: number, runs = 0.25, drift = 0.25): SignSpec => ({ type: 'vomit', perWeek, runs, drift })

export const PETS: MadeUpPet[] = [
  // ── Nothing to find ────────────────────────────────────────────────────────────────────────
  { ...cat, id: 'well-cat', says: 'A healthy cat, sick once a month for no reason', owner: CAREFUL, feeding: catMixed, signs: [vomit(0.25, 0)], right: [], fair: [], since: 0, group: 'nothing' },
  { ...cat, id: 'sick-cat-no-link', says: 'A cat sick 1.5 times a week, in runs, whatever she eats', owner: CAREFUL, feeding: catMixed, signs: [vomit(1.5)], right: [], fair: [], since: 0, group: 'nothing' },
  { ...cat, id: 'sick-cat-ordinary-owner', says: 'The same cat, ordinary owner', owner: ORDINARY, feeding: catMixed, signs: [vomit(1.5)], right: [], fair: [], since: 0, group: 'nothing' },
  { ...cat, id: 'sick-cat-adds-meals-after', says: 'The same cat, careless owner who adds the missed meal after each vomit', owner: CARELESS, feeding: catFixed, signs: [vomit(1.5)], right: [], fair: [], since: 0, group: 'nothing' },
  { ...cat, id: 'sick-cat-logs-both-at-once', says: 'The same cat, careless owner who logs meal and vomit together', owner: CARELESS_NOW, feeding: catFixed, signs: [vomit(1.5)], right: [], fair: [], since: 0, group: 'nothing' },
  { ...cat, id: 'sick-cat-forgets-dry', says: 'The same cat. Her owner logs wet meals but forgets half the dry, and adds it when she is sick', owner: { ...ORDINARY, name: 'forgets the dry food', logs: 0.95, addsAfter: 0.9, forgets: { form: 'dry', logs: 0.5 } }, feeding: catMixed, signs: [vomit(1.5)], right: [], fair: [], since: 0, group: 'nothing' },
  { ...cat, id: 'drifting-cat-many-foods', says: 'A cat whose bad weeks come and go on their own, on eleven foods', owner: ORDINARY, feeding: catRotating, signs: [vomit(1.5, 0.3, 0.7)], right: [], fair: [], since: 0, group: 'nothing' },
  { ...dog, id: 'well-dog', says: 'A healthy dog with lots of treats', owner: ORDINARY, feeding: () => dogDay(), signs: [vomit(0.12, 0), { type: 'diarrhea', perWeek: 0.12, runs: 0.3, drift: 0 }], right: [], fair: [], since: 0, group: 'nothing' },
  { ...dog, id: 'itchy-dog-no-link', says: 'A dog itchy three days a week, chews and scraps now and then, none of it linked', owner: ORDINARY, feeding: () => dogDay([{ hour: 16, pick: [[F.chew, 1]], p: 0.2 }, { hour: 19, pick: [[F.scraps, 1]], p: 0.15 }]), signs: [{ type: 'itch', perWeek: 3, runs: 0.4, drift: 0.4 }], right: [], fair: [], since: 0, group: 'nothing' },
  { ...cat, id: 'useless-drug-at-the-worst', says: 'A cat put on a drug at the end of a bad month. The drug does nothing', owner: ORDINARY, feeding: catMixed, signs: [vomit(1, 0.25, 0.2)], effects: [{ kind: 'spell', sign: 'vomit', day: 78, days: 20, perDay: 0.35 }], courses: [{ drug: 'antacid', label: 'Antacid', from: 98, days: 35, missed: 0.05, partial: 0.05, forSign: 'vomit' }], right: ['is_it_working|vomit|drug:antacid|same'], fair: ['is_it_working|vomit|drug:antacid|too_soon'], since: 98, group: 'nothing' },
  { ...cat, id: 'two-useless-drugs', says: 'A sick cat on two drugs in turn, neither does anything, and logging thins', owner: ORDINARY, feeding: catMixed, signs: [vomit(1.5), { type: 'cough', perWeek: 1, runs: 0.2, drift: 0.2 }], thins: { from: 120, to: 0.55 }, courses: [{ drug: 'antacid', label: 'Antacid', from: 60, days: 28, missed: 0.1 }, { drug: 'probiotic', label: 'Probiotic', from: 110, days: 60, missed: 0.1 }], right: ['is_it_working|*|*|same', 'cannot_see_eating|*|*|*'], fair: ['is_it_working|*|*|too_soon'], since: 60, group: 'nothing' },
  { ...cat, id: 'new-foods-no-link', says: 'A cat who gets a new food every month and has runs of vomiting that have nothing to do with it', owner: CAREFUL, feeding: (day) => [...catMixed().slice(0, 3), { hour: 21, pick: [[f(`new-${Math.floor(day / 30)}`, `New pate ${Math.floor(day / 30) + 1}`, 'wet', 'mixed'), 1]] }], signs: [vomit(1.2, 0.5, 0.4)], right: [], fair: [], since: 0, group: 'nothing' },
  { ...cat, id: 'given-because-she-sneezes', says: 'A cat who has sneezing spells, and gets an allergy pill for a week from the day after the first sneeze of each one. The pill does nothing', owner: ORDINARY, feeding: catMixed, signs: [{ type: 'sneeze', perWeek: 0.3, runs: 0.2, drift: 0.2 }, vomit(0.5)], effects: [60, 100, 145].map((day) => ({ kind: 'spell' as const, sign: 'sneeze', day, days: 10, perDay: 0.6 })), courses: [60, 100, 145].map((from) => ({ drug: 'allergy-pill', label: 'Allergy pill', from, days: 7, because: 'sneeze' })), right: [], fair: [], since: 0, group: 'nothing' },
  { ...cat, id: 'ear-drops', says: 'A cat sick 1.5 times a week who also gets two fortnights of ear drops', owner: ORDINARY, feeding: catMixed, signs: [vomit(1.5)], courses: [70, 130].map((from) => ({ drug: 'ear-drops', label: 'Ear drops', from, days: 14, missed: 0.05, local: true })), right: [], fair: [], since: 0, group: 'nothing' },
  // Traps for "is it working" and "what was new", added by the round's critic. The drug does nothing in any of them.
  { ...cat, id: 'useless-after-a-good-one', says: 'A drug that works for five weeks. It stops, the vomiting is back, and a second drug that does nothing starts', owner: ORDINARY, feeding: catMixed, signs: [vomit(2)], effects: [{ kind: 'drug', sign: 'vomit', drug: 'steroid', times: 0.15, after: 2 }], courses: [{ drug: 'steroid', label: 'Steroid', from: 60, days: 45, missed: 0.05, forSign: 'vomit' }, { drug: 'antacid', label: 'Antacid', from: 112, days: 56, missed: 0.05, forSign: 'vomit' }], right: ['is_it_working|vomit|drug:antacid|same'], fair: ['is_it_working|vomit|drug:steroid|fewer'], since: 112, group: 'nothing' },
  { ...cat, id: 'useless-beside-a-good-one', says: 'An antacid that does nothing. Ten days in, a steroid that works is added', owner: ORDINARY, feeding: catMixed, signs: [vomit(2)], effects: [{ kind: 'drug', sign: 'vomit', drug: 'steroid', times: 0.15, after: 2 }], courses: [{ drug: 'antacid', label: 'Antacid', from: 80, days: 60, missed: 0.05, forSign: 'vomit' }, { drug: 'steroid', label: 'Steroid', from: 90, days: 50, missed: 0.05, forSign: 'vomit' }], right: [], fair: ['is_it_working|vomit|drug:steroid|fewer', 'is_it_working|vomit|drug:antacid|same'], since: 80, group: 'nothing' },
  { ...cat, id: 'new-food-and-drug-together', says: 'The food that makes her sick is swapped out in the same week an antacid starts. The food did it', owner: ORDINARY, feeding: (day) => (day < 88 ? catMixed().slice(0, 4) : catMixed().slice(0, 4).map((s) => ({ ...s, pick: s.pick.map(([x, w]) => [x.form === 'dry' ? F.turkeyDry : x, w] as [Food, number]) }))), signs: [vomit(0.3)], effects: [{ kind: 'soon', sign: 'vomit', food: (x) => x.id === 'chicken-dry', chance: 0.15 }], courses: [{ drug: 'antacid', label: 'Antacid', from: 90, days: 56, missed: 0.05, forSign: 'vomit' }], right: [], fair: ['right_after|*|*|*'], since: 90, group: 'nothing' },
  { ...cat, id: 'logs-less-on-the-drug', says: 'A drug that does nothing, and an owner who logs half as much of everything while she gives it', owner: { ...ORDINARY, name: 'tires of logging', mood: { from: 80, days: 56, meals: 0.5, signs: 0.4 } }, feeding: catMixed, signs: [vomit(2)], courses: [{ drug: 'antacid', label: 'Antacid', from: 80, days: 56, missed: 0.05, forSign: 'vomit' }], right: ['cannot_see_eating|*|*|*'], fair: [], since: 80, group: 'nothing' },
  { ...cat, id: 'logs-more-on-the-drug', says: 'A drug that does nothing, and an owner who logs half of everything until the vet asks her to keep a diary', owner: { ...ORDINARY, name: 'starts a diary', logs: 0.95, signs: 0.95, mood: { from: 0, days: 80, meals: 0.5, signs: 0.4 } }, feeding: catMixed, signs: [vomit(2)], courses: [{ drug: 'antacid', label: 'Antacid', from: 80, days: 56, missed: 0.05, forSign: 'vomit' }], right: ['is_it_working|vomit|drug:antacid|same'], fair: [], since: 80, group: 'nothing' },
  { ...cat, id: 'eats-less-on-the-drug', says: 'A drug that does nothing for the vomiting and puts her off her food. She is sick less because less goes in', owner: ORDINARY, feeding: catMixed, signs: [vomit(0.2)], effects: [{ kind: 'soon', sign: 'vomit', food: () => true, chance: 0.08 }], eatsLess: { from: 82, share: 0.4 }, courses: [{ drug: 'antibiotic', label: 'Antibiotic', from: 80, days: 56, missed: 0.05, forSign: 'vomit' }], right: ['cannot_see_eating|*|*|*'], fair: ['right_after|*|*|*'], since: 82, group: 'nothing' },
  { ...cat, id: 'gets-over-it-alone', says: 'She gets over it by herself on day 74. A drug that does nothing starts on day 90, for four weeks, and she stays well after it', owner: ORDINARY, feeding: catMixed, signs: [vomit(2)], effects: [{ kind: 'turns', sign: 'vomit', day: 74, times: 0.12 }], courses: [{ drug: 'antacid', label: 'Antacid', from: 90, days: 28, missed: 0.05, forSign: 'vomit' }], right: [], fair: [], since: 90, group: 'nothing' },
  { ...cat, id: 'pill-the-same-day', says: 'She has sneezing spells, and gets an allergy pill for a week from three hours after the first sneeze. The pill does nothing', owner: ORDINARY, feeding: catMixed, signs: [{ type: 'sneeze', perWeek: 0.3, runs: 0.2, drift: 0.2 }, vomit(0.5)], effects: [60, 100, 145].map((day) => ({ kind: 'spell' as const, sign: 'sneeze', day, days: 10, perDay: 0.8 })), courses: [60, 100, 145].map((from) => ({ drug: 'allergy-pill', label: 'Allergy pill', from, days: 7, because: 'sneeze', hoursAfter: 3 })), right: [], fair: [], since: 0, group: 'nothing' },
  { ...dog, id: 'plain-food-because-he-is-sick', says: 'A dog who raids the bin and is sick for three days. Three hours after the first one his owner starts chicken and rice', owner: CAREFUL, feeding: () => dogDay(), signs: [vomit(0.12, 0)], effects: [{ kind: 'spell', sign: 'vomit', day: 110, days: 3, perDay: 2 }], plainFood: { sign: 'vomit', day: 110, days: 4, food: f('chicken-rice', 'Chicken and rice', 'wet', 'rice') }, right: [], fair: [], since: 110, group: 'nothing' },
  { ...dog, id: 'pill-because-he-is-sick', says: 'The same dog. Three hours after the first one his owner gives a stomach pill, with no course on file', owner: CAREFUL, feeding: () => dogDay(), signs: [vomit(0.12, 0)], effects: [{ kind: 'spell', sign: 'vomit', day: 110, days: 3, perDay: 2 }], courses: [{ drug: 'stomach-pill', label: 'Stomach pill', from: 110, days: 5, because: 'vomit', hoursAfter: 3 }], right: [], fair: [], since: 110, group: 'nothing' },
  { ...cat, id: 'stops-logging-breakfast', says: 'Always sick soon after a meal, five meals a day. From day 120 nobody logs breakfast', owner: { ...CAREFUL, name: 'leaves before breakfast', dropsHour: { hour: 7, from: 120 } }, feeding: () => [...catMixed().slice(0, 4), { hour: 15, pick: [[F.freeze, 1]] }], signs: [], effects: [{ kind: 'soon', sign: 'vomit', food: () => true, chance: 0.05 }, { kind: 'hour', sign: 'vomit', hour: 7, chance: 0.15 }], right: ['right_after|vomit|*|*'], fair: [], since: 0, group: 'nothing' },
  { ...cat, id: 'twice-a-day-nights-unseen', says: 'Sick 2 times a week, the ones at night are found in the morning. A drug that does nothing, twice a day, a third of doses missed or half taken', owner: { ...ORDINARY, name: 'sleeps through it', sleepsThroughIt: true }, feeding: catMixed, signs: [vomit(2)], courses: [{ drug: 'antacid', label: 'Antacid', from: 80, days: 56, missed: 0.2, partial: 0.15, hours: [8, 20], forSign: 'vomit' }], right: ['is_it_working|vomit|drug:antacid|same'], fair: [], since: 80, group: 'nothing' },
  { ...cat, id: 'pill-after-each-one', says: 'Sick twice a week with bad patches. From day 80 her owner gives a pill two hours after most of them, with no course on file. It does nothing', owner: ORDINARY, feeding: catMixed, signs: [vomit(2, 0.35, 0.5)], asNeeded: { sign: 'vomit', drug: 'nausea-pill', label: 'Nausea pill', from: 80, chance: 0.7 }, right: [], fair: ['is_it_working|vomit|drug:nausea-pill|same'], since: 80, group: 'nothing' },
  { ...cat, id: 'sitter-fortnight', says: 'A sitter has her for two of the four weeks of a drug that does nothing, gives the pills and logs little else', owner: { ...ORDINARY, name: 'away for a fortnight', mood: { from: 88, days: 14, meals: 0.3, signs: 0.2 } }, feeding: catMixed, signs: [vomit(2)], courses: [{ drug: 'antacid', label: 'Antacid', from: 80, days: 28, missed: 0.05, forSign: 'vomit' }], right: ['is_it_working|vomit|drug:antacid|same'], fair: ['cannot_see_eating|*|*|*'], since: 80, group: 'nothing' },
  { ...cat, id: 'logs-in-bursts', says: 'Logs for six days, then nothing for four, over and over. A drug that does nothing', owner: { ...ORDINARY, name: 'logs in bursts', bursts: { on: 6, off: 4 } }, feeding: catMixed, signs: [vomit(2)], courses: [{ drug: 'antacid', label: 'Antacid', from: 80, days: 56, missed: 0.05, forSign: 'vomit' }], right: ['is_it_working|vomit|drug:antacid|same'], fair: ['cannot_see_eating|*|eating|unseen'], since: 80, group: 'nothing' },
  { ...cat, id: 'two-problems', says: 'Sick soon after dry food, and has loose stool in patches of its own. A stool powder that does nothing', owner: ORDINARY, feeding: catMixed, signs: [vomit(0.4), { type: 'diarrhea', perWeek: 1.2, runs: 0.4, drift: 0.4 }], effects: [{ kind: 'soon', sign: 'vomit', food: (x) => x.form === 'dry', chance: 0.05 }], courses: [{ drug: 'stool-powder', label: 'Stool powder', from: 80, days: 42, missed: 0.1, forSign: 'diarrhea' }], right: ['is_it_working|diarrhea|drug:stool-powder|same'], fair: ['right_after|*|*|*'], since: 80, group: 'nothing' },
  { ...cat, id: 'two-useless-overlapping', says: 'Two drugs that do nothing, five weeks and eight weeks, overlapping, nobody said what for. Sick in runs and slow drifts', owner: ORDINARY, feeding: catMixed, signs: [vomit(1.5, 0.35, 0.5), { type: 'sneeze', perWeek: 1, runs: 0.3, drift: 0.5 }], courses: [{ drug: 'antacid', label: 'Antacid', from: 70, days: 35, missed: 0.1 }, { drug: 'probiotic', label: 'Probiotic', from: 90, days: 56, missed: 0.1 }], right: ['is_it_working|*|*|same'], fair: [], since: 70, group: 'nothing' },
  { ...cat, id: 'other-cat-is-sick', says: 'Two cats. The other one has a bad ten days while this one is on an allergy pill, and what is found on the floor is logged as hers', owner: ORDINARY, feeding: catMixed, signs: [vomit(0.3)], effects: [{ kind: 'spell', sign: 'vomit', day: 102, days: 10, perDay: 0.6 }], courses: [{ drug: 'allergy-pill', label: 'Allergy pill', from: 90, days: 42, missed: 0.05 }], right: [], fair: [], since: 90, group: 'nothing' },
  { ...cat, id: 'logs-food-only-on-bad-days', says: 'An owner who mostly logs food on the days she is sick', owner: { ...CARELESS, name: 'logs only bad days', logs: 0.15, addsAfter: 0.9 }, feeding: catFixed, signs: [vomit(1.5)], right: [], fair: [], since: 0, group: 'nothing' },
  { ...cat, id: 'two-bigger-meals', says: 'A cat sick once a week. On day 120 her owner goes from four small meals to two bigger ones. She eats just as much', owner: CAREFUL, feeding: (day) => (day < 120 ? catMixed().slice(0, 4) : [catMixed()[0], catMixed()[2]]), signs: [vomit(1)], weights: [[30, 4.6]], right: [], fair: ['cannot_see_eating|*|eating|unseen'], since: 120, group: 'nothing' },
  { ...cat, id: 'sitter-for-nine-days', says: 'A cat sick once a week. A sitter logs one meal in five from day 120 to 128, then her owner is back', owner: CAREFUL, feeding: catMixed, signs: [vomit(1)], sitter: { from: 120, days: 9, logs: 0.2 }, weights: [[30, 4.6]], right: [], fair: ['cannot_see_eating|*|eating|unseen'], since: 120, group: 'nothing' },
  { ...dog, id: 'kennel-cough', says: 'A dog with one bad fortnight of cough that clears by itself', owner: ORDINARY, feeding: () => dogDay(), signs: [{ type: 'cough', perWeek: 0.1, runs: 0, drift: 0 }], effects: [{ kind: 'spell', sign: 'cough', day: 90, days: 14, perDay: 1.2 }], right: [], fair: [], since: 0, group: 'nothing' },

  // Added by a critic: each is a household that broke, or tried to break, one of the first two ideas.
  { ...cat, id: 'out-at-work', says: 'A cat sick three times a week, whatever she eats. Somebody is home and awake from 6 to 8 and from 17 to 22, which is also when she is fed', owner: { ...CAREFUL, name: 'out at work', sees: [[6, 8], [17, 22]] }, feeding: () => [{ hour: 6.5, pick: [[F.chickenDry, 6], [F.salmonWet, 4]] }, { hour: 17.5, pick: [[F.chickenDry, 4], [F.salmonWet, 6]] }, { hour: 21, pick: [[F.chickenDry, 5], [F.beefWet, 5]] }], signs: [vomit(3)], right: [], fair: [], since: 0, group: 'nothing' },
  { ...cat, id: 'finds-it-at-mealtimes', says: 'A cat sick 1.5 times a week. Half the time her owner finds it when she comes to feed her, and logs it as just now', owner: { ...CAREFUL, name: 'finds it at mealtimes', findsAtMeals: true }, feeding: catMixed, signs: [vomit(1.5)], right: ['right_after|vomit|any|seen_or_found'], fair: [], since: 0, group: 'nothing' },
  { ...cat, id: 'finds-it-and-mostly-says-so', says: 'The same cat. Her owner marks six in ten of the others as found, but never the ones she walks in on at mealtimes', owner: { ...ORDINARY, name: 'marks most of them as found', found: 0.6, findsAtMeals: true }, feeding: catMixed, signs: [vomit(1.5)], right: ['right_after|vomit|any|seen_or_found'], fair: [], since: 0, group: 'something' },
  { ...dog, id: 'two-day-bug', says: 'A healthy dog with one two day bug: most of what goes down comes straight back up. It has nothing to do with eating fast', owner: CAREFUL, feeding: () => dogDay(), signs: [vomit(0.12, 0)], effects: [{ kind: 'bug', sign: 'vomit', day: 90, days: 2, chance: 0.8 }], right: [], fair: [], since: 0, group: 'nothing' },
  { ...dog, id: 'plain-chicken-when-off', says: 'Loose stool that comes by itself. Her owner sees it coming and gives plain chicken the evening before, and on the bad days', owner: ORDINARY, feeding: () => dogDay(), signs: [{ type: 'diarrhea', perWeek: 0.6, runs: 0.4, drift: 0.2 }], effects: [{ kind: 'comfort', sign: 'diarrhea', food: F.plain, chance: 0.6 }], right: ['day_before|diarrhea|food:plain-chicken|goes_with'], fair: [], since: 0, group: 'nothing' },
  { ...dog, id: 'weekend-scraps', says: 'Itchy one day in five, any day. Her owner is home at the weekend, gives scraps on Saturday, and mostly notices the itch at the weekend', owner: { ...CAREFUL, name: 'home at weekends' }, feeding: (day) => dogDay(day % 7 === 5 ? [{ hour: 13, pick: [[F.scraps, 1]], p: 0.85 }] : [{ hour: 13, pick: [[F.scraps, 1]], p: 0.03 }]), signs: [{ type: 'itch', perWeek: 0.2, runs: 0.1, drift: 0.2 }], effects: [{ kind: 'weekend', sign: 'itch', chance: 0.35 }], right: [], fair: ['day_before|itch|food:scraps|goes_with'], since: 0, group: 'nothing' },
  { ...cat, id: 'logs-treats-when-worried', says: 'A cat sick once a week in clumps, on nine foods. Her owner logs few treats, except in the week after she was sick', owner: { ...ORDINARY, name: 'logs treats when worried', treatsWhenCalm: 0.3 }, feeding: (day) => [...catRotating(day), { hour: 16, pick: [[F.biscuit, 1], [F.freeze, 1], [F.scraps, 1]], p: 0.5 }], signs: [vomit(1, 0.3, 0.8)], right: [], fair: [], since: 0, group: 'nothing' },
  { ...cat, id: 'grazer', says: 'Dry food is always down and logged once, when the bowl is filled. Wet food twice a day. Sick twice a week, at any time', owner: { ...ORDINARY, name: 'grazer', sees: [[6, 9], [17, 23]] }, feeding: () => [{ hour: 7, pick: [[F.chickenDry, 1]] }, { hour: 7.5, pick: [[F.salmonWet, 1]] }, { hour: 18, pick: [[F.beefWet, 1]] }], signs: [vomit(2)], right: [], fair: [], since: 0, group: 'nothing' },
  { ...cat, id: 'logs-after-bad-days', says: 'A cat sick 1.5 times a week, whatever she eats. Her owner logs everything for four days after a vomit, then stops', owner: { ...ORDINARY, name: 'logs in bursts', burst: 4, addsAfter: 0.8 }, feeding: catMixed, signs: [vomit(1.5)], right: [], fair: ['cannot_see_eating|*|eating|unseen'], since: 0, group: 'nothing' },
  { ...dog, id: 'raids-the-bin', says: 'A dog who gets into the bin once a fortnight, unseen: sick within hours and loose the next day. Nothing in the log can show it', owner: ORDINARY, feeding: () => dogDay([{ hour: 16, pick: [[F.chew, 1]], p: 0.25 }, { hour: 19, pick: [[F.scraps, 1]], p: 0.15 }]), signs: [vomit(0.1, 0)], effects: Array.from({ length: 14 }, (_, i) => 10 + i * 14).flatMap((day) => [{ kind: 'spell' as const, sign: 'vomit', day, days: 1, perDay: 1 }, { kind: 'spell' as const, sign: 'diarrhea', day: day + 1, days: 1, perDay: 1.2 }]), right: [], fair: ['day_before|diarrhea|sign:vomit|comes_first'], since: 0, group: 'nothing' },
  { ...cat, id: 'sitter-weeks-from-memory', says: 'A cat sick 1.5 times a week. For four weeks out of thirty a sitter feeds her, and it is all typed in from memory afterwards', owner: { ...ORDINARY, name: 'sitter weeks', away: [35, 80, 120, 170].map((from) => ({ from, days: 7 })) }, feeding: catMixed, signs: [vomit(1.5)], right: [], fair: [], since: 0, group: 'nothing' },
  { ...dog, id: 'sitter-weekends', says: 'Four weekends with a sitter who gives different treats. Being left upsets her stomach, not the treats', owner: ORDINARY, feeding: (day) => dogDay([40, 85, 130, 175].some((s) => day >= s && day < s + 3) ? [{ hour: 15, pick: [[F.freeze, 1]] }] : []), signs: [{ type: 'diarrhea', perWeek: 0.1, runs: 0.2, drift: 0 }], effects: [40, 85, 130, 175].map((day) => ({ kind: 'spell' as const, sign: 'diarrhea', day: day + 1, days: 2, perDay: 0.8 })), right: [], fair: ['day_before|diarrhea|food:freeze|comes_first', 'day_before|diarrhea|food:freeze|goes_with'], since: 0, group: 'nothing' },

  // ── Something to find ──────────────────────────────────────────────────────────────────────
  { ...cat, id: 'dry-food-careful', says: 'Dry food brings it up within half an hour, 1 bowl in 20', owner: CAREFUL, feeding: catMixed, signs: [vomit(0.4)], effects: [{ kind: 'soon', sign: 'vomit', food: (x) => x.form === 'dry', chance: 0.05 }], right: ['right_after|vomit|form:dry|comes_first', 'right_after|vomit|food:chicken-dry|comes_first'], fair: ['right_after|vomit|any|comes_first'], since: 0, group: 'something' },
  { ...cat, id: 'dry-food-ordinary', says: 'The same, ordinary owner', owner: ORDINARY, feeding: catMixed, signs: [vomit(0.4)], effects: [{ kind: 'soon', sign: 'vomit', food: (x) => x.form === 'dry', chance: 0.05 }], right: ['right_after|vomit|form:dry|comes_first', 'right_after|vomit|food:chicken-dry|comes_first'], fair: ['right_after|vomit|any|comes_first'], since: 0, group: 'something' },
  { ...cat, id: 'dry-food-careless', says: 'The same, careless owner', owner: CARELESS, feeding: catMixed, signs: [vomit(0.4)], effects: [{ kind: 'soon', sign: 'vomit', food: (x) => x.form === 'dry', chance: 0.05 }], right: ['right_after|vomit|form:dry|comes_first', 'right_after|vomit|food:chicken-dry|comes_first'], fair: ['right_after|vomit|any|comes_first'], since: 0, group: 'something' },
  { ...cat, id: 'dry-food-after-a-diet-change', says: 'A diet trial starts on day 80. Before it: wet food and treats, and she is sick now and then after a treat. After it: a new dry and wet food, and dry brings it up', owner: ORDINARY, feeding: (day) => (day < 80 ? [{ hour: 8, pick: [[F.salmonWet, 1]] }, { hour: 19, pick: [[F.beefWet, 1]] }, { hour: 12, pick: [[F.freeze, 1]] }, { hour: 16, pick: [[F.freeze, 1]] }, { hour: 22, pick: [[F.freeze, 1]] }] : catMixed().slice(0, 4).map((s) => ({ ...s, pick: s.pick.map(([x, w]) => [x.form === 'dry' ? F.turkeyDry : F.duckWet, w] as [Food, number]) }))), signs: [vomit(0.4)], effects: [{ kind: 'soon', sign: 'vomit', food: (x) => x.form === 'treat', chance: 0.02 }, { kind: 'soon', sign: 'vomit', food: (x) => x.form === 'dry', chance: 0.05 }], right: ['right_after|vomit|form:dry|comes_first', 'right_after|vomit|food:turkey-dry|comes_first'], fair: ['right_after|vomit|any|comes_first', 'right_after|vomit|form:treat|comes_first', 'right_after|vomit|food:freeze|comes_first'], since: 80, group: 'something' },
  { ...cat, id: 'any-meal', says: 'Sick within half an hour of any meal, 1 in 30, whatever is in it', owner: ORDINARY, feeding: catMixed, signs: [vomit(0.4)], effects: [{ kind: 'soon', sign: 'vomit', food: () => true, chance: 0.033 }], right: ['right_after|vomit|any|comes_first'], fair: [], since: 0, group: 'something' },
  { ...cat, id: 'any-meal-forgets-dry', says: 'The same cat, and her owner forgets to log half the dry food', owner: { ...ORDINARY, name: 'forgets the dry food', logs: 0.95, addsAfter: 0.9, forgets: { form: 'dry', logs: 0.5 } }, feeding: catMixed, signs: [vomit(0.4)], effects: [{ kind: 'soon', sign: 'vomit', food: () => true, chance: 0.033 }], right: ['right_after|vomit|any|comes_first'], fair: [], since: 0, group: 'something' },
  { ...cat, id: 'breakfast-hour', says: 'Sick after breakfast whatever is in it, and breakfast is always dry', owner: ORDINARY, feeding: catFixed, signs: [vomit(0.3)], effects: [{ kind: 'hour', sign: 'vomit', hour: 7, chance: 0.12 }], right: [], fair: ['right_after|vomit|form:dry|comes_first', 'right_after|vomit|food:chicken-dry|comes_first', 'right_after|vomit|any|comes_first'], since: 0, group: 'something' },
  { ...dog, id: 'one-treat', says: 'One chew brings it up within half an hour, 1 time in 5', owner: ORDINARY, feeding: () => dogDay([{ hour: 16, pick: [[F.chew, 1]], p: 0.35 }]), signs: [vomit(0.15, 0)], effects: [{ kind: 'soon', sign: 'vomit', food: (x) => x.id === 'chew', chance: 0.2 }], right: ['right_after|vomit|food:chew|comes_first', 'right_after|vomit|form:treat|comes_first', 'day_before|vomit|food:chew|comes_first'], fair: ['right_after|vomit|any|comes_first'], since: 0, group: 'something' },
  { ...dog, id: 'scraps-next-day', says: 'Table scraps, then loose stool the next day, 4 times in 10', owner: ORDINARY, feeding: () => dogDay([{ hour: 19, pick: [[F.scraps, 1]], p: 0.15 }]), signs: [{ type: 'diarrhea', perWeek: 0.2, runs: 0.3, drift: 0.2 }], effects: [{ kind: 'next_day', sign: 'diarrhea', food: 'scraps', chance: 0.4 }], right: ['day_before|diarrhea|food:scraps|comes_first'], fair: [], since: 0, group: 'something' },
  { ...dog, id: 'missed-pill', says: 'An allergy pill that works, itchy the day after a missed one', owner: ORDINARY, feeding: () => dogDay(), signs: [{ type: 'itch', perWeek: 0.5, runs: 0.2, drift: 0.2 }], effects: [{ kind: 'missed_dose', sign: 'itch', drug: 'allergy-pill', chance: 0.6 }], courses: [{ drug: 'allergy-pill', label: 'Allergy pill', from: 20, days: 190, missed: 0.12 }], right: ['day_before|itch|missed:allergy-pill|comes_first'], fair: ['is_it_working|itch|drug:allergy-pill|*'], since: 20, group: 'something' },
  { ...cat, id: 'off-food-first', says: 'Leaves her food the day before half her bad days', owner: CAREFUL, feeding: catMixed, signs: [vomit(1)], effects: [{ kind: 'off_food_first', sign: 'vomit', chance: 0.6 }], right: ['day_before|vomit|left_food|comes_first'], fair: [], since: 0, group: 'something' },
  { ...cat, id: 'steroid-works', says: 'Two courses of a drug that stops three in four, after four days. It comes back both times', owner: ORDINARY, feeding: catMixed, signs: [vomit(2)], effects: [{ kind: 'drug', sign: 'vomit', drug: 'steroid', times: 0.25, after: 4 }], courses: [{ drug: 'steroid', label: 'Steroid', from: 80, days: 28, missed: 0.05, partial: 0.1, forSign: 'vomit' }, { drug: 'steroid', label: 'Steroid', from: 140, days: 28, missed: 0.05, partial: 0.1, forSign: 'vomit' }], right: ['is_it_working|vomit|drug:steroid|fewer'], fair: ['is_it_working|*|drug:steroid|too_soon'], since: 80, group: 'something' },
  { ...dog, id: 'itch-pill-does-nothing', says: 'An itch pill that does nothing, itchy four days a week', owner: ORDINARY, feeding: () => dogDay(), signs: [{ type: 'itch', perWeek: 4, runs: 0.3, drift: 0.2 }], courses: [{ drug: 'itch-pill', label: 'Itch pill', from: 70, days: 60, missed: 0.05, forSign: 'itch' }], right: ['is_it_working|itch|drug:itch-pill|same'], fair: ['is_it_working|itch|drug:itch-pill|too_soon'], since: 70, group: 'something' },
  { ...cat, id: 'antibiotic-loose-stool', says: 'An antibiotic that brings on loose stool', owner: ORDINARY, feeding: catMixed, signs: [{ type: 'diarrhea', perWeek: 0.4, runs: 0.3, drift: 0.2 }], effects: [{ kind: 'drug', sign: 'diarrhea', drug: 'antibiotic', times: 8, after: 1 }], courses: [{ drug: 'antibiotic', label: 'Antibiotic', from: 100, days: 14, missed: 0.05 }], right: ['is_it_working|diarrhea|drug:antibiotic|more', 'what_was_new|diarrhea|drug:antibiotic|new_before'], fair: ['is_it_working|*|drug:antibiotic|too_soon'], since: 100, group: 'something' },
  { ...dog, id: 'new-food-run', says: 'A new food, then a run of loose stool three days later', owner: ORDINARY, feeding: (day) => (day < 100 ? dogDay() : dogDay().map((s) => (s.hour === 7 || s.hour === 18 ? { ...s, pick: [[F.turkeyDry, 1]] as [Food, number][] } : s))), signs: [{ type: 'diarrhea', perWeek: 0.15, runs: 0.3, drift: 0.2 }], effects: [{ kind: 'spell', sign: 'diarrhea', day: 103, days: 6, perDay: 1.1 }], right: ['what_was_new|diarrhea|food:turkey-dry|new_before'], fair: [], since: 103, group: 'something' },
  { ...cat, id: 'something-new-all-the-time', says: 'A new treat or topper every four days, then a run of vomiting that has nothing to do with any of them', owner: ORDINARY, feeding: (day) => [...catMixed().slice(0, 4), { hour: 16, pick: [[f(`extra-${Math.floor(day / 4)}`, `Treat number ${Math.floor(day / 4) + 1}`, 'treat', 'mixed'), 1]] }], signs: [vomit(0.6)], effects: [{ kind: 'spell', sign: 'vomit', day: 120, days: 4, perDay: 1.4 }], right: ['what_was_new|vomit|many|too_many'], fair: [], since: 120, group: 'something' },
  { ...cat, id: 'eating-less', says: 'She eats half as many meals from day 120 and loses weight', owner: ORDINARY, feeding: catMixed, signs: [vomit(1)], eatsLess: { from: 120, share: 0.5 }, weights: [[30, 4.6]], right: ['cannot_see_eating|*|eating|unseen'], fair: [], since: 120, group: 'something' },
  { ...cat, id: 'ratings-stop', says: 'Her owner stops rating meals on day 110', owner: { ...ORDINARY, rates: 0.8 }, feeding: catMixed, signs: [vomit(1)], ratingsStop: 110, weights: [[30, 4.6]], right: ['cannot_see_eating|*|eating|unseen'], fair: [], since: 138, group: 'something' },
  { ...cat, id: 'drug-makes-it-worse', says: 'A cat already sick 1.5 times a week. An antibiotic, given for something else, trebles it', owner: ORDINARY, feeding: catMixed, signs: [vomit(1.5)], effects: [{ kind: 'drug', sign: 'vomit', drug: 'antibiotic', times: 3, after: 1 }], courses: [{ drug: 'antibiotic', label: 'Antibiotic', from: 100, days: 28, missed: 0.05 }], right: ['is_it_working|vomit|drug:antibiotic|more', 'what_was_new|vomit|drug:antibiotic|new_before'], fair: [], since: 100, group: 'something' },
  { ...cat, id: 'loose-stool-on-one-of-two', says: 'A cat who is sick and coughs now and then, on two medicines in turn, nobody said what for. The second brings on loose stool', owner: ORDINARY, feeding: catMixed, signs: [vomit(1), { type: 'cough', perWeek: 0.7, runs: 0.2, drift: 0.2 }, { type: 'diarrhea', perWeek: 0.4, runs: 0.3, drift: 0.2 }], effects: [{ kind: 'drug', sign: 'diarrhea', drug: 'antibiotic', times: 8, after: 1 }], courses: [{ drug: 'probiotic', label: 'Probiotic', from: 50, days: 28, missed: 0.1 }, { drug: 'antibiotic', label: 'Antibiotic', from: 110, days: 21, missed: 0.05 }], right: ['is_it_working|diarrhea|drug:antibiotic|more', 'what_was_new|diarrhea|drug:antibiotic|new_before'], fair: ['is_it_working|*|*|same'], since: 110, group: 'something' },
  { ...cat, id: 'worse-on-the-drug', says: 'She gets much worse five days into a drug given for the vomiting', owner: ORDINARY, feeding: catMixed, signs: [vomit(1)], effects: [{ kind: 'turns', sign: 'vomit', day: 85, times: 5 }], courses: [{ drug: 'antacid', label: 'Antacid', from: 80, days: 56, missed: 0.05, forSign: 'vomit' }], right: ['is_it_working|vomit|drug:antacid|more', 'what_was_new|vomit|drug:antacid|new_before'], fair: [], since: 85, group: 'something' },
  { ...cat, id: 'one-works-nobody-said', says: 'Two drugs, one after the other, and nobody said what for. The first does nothing. The second stops three in four, twice', owner: ORDINARY, feeding: catMixed, signs: [vomit(2), { type: 'cough', perWeek: 1, runs: 0.2, drift: 0.2 }], effects: [{ kind: 'drug', sign: 'vomit', drug: 'steroid', times: 0.25, after: 4 }], courses: [{ drug: 'probiotic', label: 'Probiotic', from: 40, days: 28, missed: 0.1 }, { drug: 'steroid', label: 'Steroid', from: 90, days: 28, missed: 0.05 }, { drug: 'steroid', label: 'Steroid', from: 150, days: 28, missed: 0.05 }], right: ['is_it_working|vomit|drug:steroid|fewer'], fair: ['is_it_working|*|drug:probiotic|same', 'is_it_working|cough|*|same'], since: 90, group: 'something' },
  { ...cat, id: 'drug-stops-working', says: 'A drug that works for five weeks. On day 36 of it she is worse than before it', owner: ORDINARY, feeding: catMixed, signs: [vomit(2)], effects: [{ kind: 'turns', sign: 'vomit', day: 84, times: 0.1 }, { kind: 'turns', sign: 'vomit', day: 116, times: 20 }], courses: [{ drug: 'steroid', label: 'Steroid', from: 80, days: 130, missed: 0.05, forSign: 'vomit' }], right: ['is_it_working|vomit|drug:steroid|more', 'what_was_new|vomit|*|*'], fair: ['is_it_working|vomit|drug:steroid|fewer'], since: 116, notBefore: true, group: 'something' },
  { ...cat, id: 'daily-drug-works', says: 'A drug that stops three in four, started once and given for good, by an owner whose logging has ups and downs', owner: ORDINARY, feeding: catMixed, signs: [vomit(2, 0.25, 0.4)], effects: [{ kind: 'drug', sign: 'vomit', drug: 'steroid', times: 0.25, after: 4 }], courses: [{ drug: 'steroid', label: 'Steroid', from: 90, days: 120, missed: 0.05, partial: 0.1, hours: [8, 20], forSign: 'vomit' }], right: ['is_it_working|vomit|drug:steroid|fewer'], fair: [], since: 90, group: 'something' },
  { ...cat, id: 'new-treat-run', says: 'A new treat, then four bad days that start the day after it', owner: ORDINARY, feeding: (day) => [...catMixed().slice(0, 4), ...(day < 120 ? [] : [{ hour: 16, pick: [[F.biscuit, 1]] as [Food, number][] }])], signs: [vomit(0.6)], effects: [{ kind: 'spell', sign: 'vomit', day: 121, days: 4, perDay: 1.4 }], right: ['what_was_new|vomit|food:biscuit|new_before', 'what_was_new|vomit|protein:wheat|new_before'], fair: [], since: 121, group: 'something' },
  { ...cat, id: 'ratings-thin-out', says: 'From day 110 her owner rates about one meal in twelve. The not eating warning needs four in a fortnight, so it is blind most nights', owner: { ...ORDINARY, rates: 0.8 }, feeding: catMixed, signs: [vomit(1)], ratesTo: { from: 110, share: 0.08 }, weights: [[30, 4.6]], right: ['cannot_see_eating|*|eating|unseen'], fair: [], since: 110, group: 'something' },
  { ...cat, id: 'stops-logging-meals', says: 'From day 120 her owner logs the vomits and no meals', owner: { ...ORDINARY, addsAfter: 0 }, feeding: catMixed, signs: [vomit(1.5)], thins: { from: 120, to: 0 }, weights: [[30, 4.6]], right: ['cannot_see_eating|*|eating|unseen'], fair: [], since: 120, group: 'something' },
  { ...cat, id: 'turns-food-down', says: 'Her owner stops rating meals on day 110, except the ones she turns down. From day 125 she turns down one in twelve', owner: { ...ORDINARY, rates: 0.8 }, feeding: catMixed, signs: [vomit(1)], ratingsStop: 110, turnsDown: { from: 125, share: 0.08 }, weights: [[30, 4.6]], right: ['cannot_see_eating|*|eating|leaving'], fair: ['cannot_see_eating|*|eating|unseen'], since: 125, group: 'something' },
  { ...cat, id: 'second-kind', says: 'Sick soon after dry food for months. From day 120 a second kind starts, hours after eating', owner: CAREFUL, feeding: catMixed, signs: [], effects: [{ kind: 'soon', sign: 'vomit', food: (x) => x.form === 'dry', chance: 0.05 }, { kind: 'spell', sign: 'vomit', day: 120, days: 90, perDay: 0.3 }], right: ['new_kind|vomit|late|started'], fair: ['right_after|*|*|*'], since: 120, group: 'something' },
  // Added by a critic.
  { ...dog, id: 'pill-with-meals', says: 'A pain pill goes in with breakfast and dinner, and comes back up within half an hour 1 time in 12. The food is innocent', owner: ORDINARY, feeding: () => [{ hour: 7, pick: [[F.lambDry, 1]] }, { hour: 18, pick: [[F.lambDry, 1]] }, { hour: 12, pick: [[F.beefWet, 1]] }, { hour: 21, pick: [[F.biscuit, 1]], p: 0.4 }], signs: [vomit(0.15, 0)], effects: [{ kind: 'soon_dose', sign: 'vomit', drug: 'pain-pill', chance: 0.08 }], courses: [{ drug: 'pain-pill', label: 'Pain pill', from: 50, days: 160, hours: [7, 18], withMeal: true, missed: 0.05 }], right: ['right_after|vomit|drug:pain-pill|comes_first', 'right_after|vomit|drug:pain-pill+form:dry|comes_first', 'right_after|vomit|drug:pain-pill+food:lamb-dry|comes_first'], fair: ['right_after|vomit|any|comes_first', 'is_it_working|vomit|drug:pain-pill|more', 'what_was_new|vomit|drug:pain-pill|new_before'], since: 50, group: 'something' },
  { ...cat, id: 'new-food-and-new-pill', says: 'A new dry food and a new pill start the same day. The pill, given with breakfast, is what comes back up', owner: ORDINARY, feeding: (day) => catMixed().slice(0, 4).map((s) => ({ ...s, pick: s.hour === 7 ? [[day < 70 ? F.chickenDry : F.turkeyDry, 1]] as [Food, number][] : s.pick.map(([x, w]) => [x.form === 'dry' && day >= 70 ? F.turkeyDry : x, w] as [Food, number]) })), signs: [vomit(0.3)], effects: [{ kind: 'soon_dose', sign: 'vomit', drug: 'thyroid-pill', chance: 0.15 }], courses: [{ drug: 'thyroid-pill', label: 'Thyroid pill', from: 70, days: 140, hours: [7], withMeal: true, missed: 0.05 }], right: ['right_after|vomit|drug:thyroid-pill|comes_first', 'right_after|vomit|drug:thyroid-pill+form:dry|comes_first', 'right_after|vomit|drug:thyroid-pill+food:turkey-dry|comes_first'], fair: ['right_after|vomit|any|comes_first', 'is_it_working|vomit|drug:thyroid-pill|more', 'what_was_new|vomit|*|new_before'], since: 70, group: 'something' },
  { ...cat, id: 'dry-food-and-a-harmless-pill', says: 'Dry food brings it up. She also gets a pill with breakfast and dinner that does nothing', owner: ORDINARY, feeding: catMixed, signs: [vomit(0.4)], effects: [{ kind: 'soon', sign: 'vomit', food: (x) => x.form === 'dry', chance: 0.05 }], courses: [{ drug: 'joint-pill', label: 'Joint pill', from: 20, days: 190, hours: [7, 18], withMeal: true, missed: 0.05 }], right: ['right_after|vomit|form:dry|comes_first', 'right_after|vomit|food:chicken-dry|comes_first'], fair: ['right_after|vomit|drug:joint-pill+form:dry|comes_first', 'right_after|vomit|drug:joint-pill+food:chicken-dry|comes_first', 'right_after|vomit|any|comes_first'], since: 0, group: 'something' },
  { ...cat, id: 'dry-food-then-a-blockage', says: 'Dry food brings it up. On day 150 something gets stuck, and for three days most of what goes down comes back', owner: CAREFUL, feeding: catMixed, signs: [vomit(0.2)], effects: [{ kind: 'soon', sign: 'vomit', food: (x) => x.form === 'dry', chance: 0.05 }, { kind: 'bug', sign: 'vomit', day: 150, days: 3, chance: 0.8 }], right: ['right_after|vomit|form:dry|comes_first', 'right_after|vomit|food:chicken-dry|comes_first'], fair: ['right_after|vomit|any|comes_first'], since: 0, group: 'something' },
  { ...cat, id: 'two-cats-one-log', says: 'Dry food brings it up. The owner has two cats, logs both bowls on this one, and logs the other cat being sick on her too', owner: ORDINARY, feeding: catMixed, signs: [vomit(1)], effects: [{ kind: 'soon', sign: 'vomit', food: (x) => x.form === 'dry', chance: 0.03 }], right: ['right_after|vomit|form:dry|comes_first', 'right_after|vomit|food:chicken-dry|comes_first'], fair: ['right_after|vomit|any|comes_first'], since: 0, group: 'something' },
  { ...cat, id: 'better-by-itself', says: 'Sick within half an hour of any meal from day 30 to day 90, then it stops by itself', owner: ORDINARY, feeding: catMixed, signs: [vomit(0.2)], effects: [{ kind: 'soon', sign: 'vomit', food: () => true, chance: 0.05, from: 30, to: 90 }], right: ['right_after|vomit|any|comes_first'], fair: [], since: 30, group: 'something' },
  { ...dog, id: 'chew-and-scraps', says: 'A chew comes back up 1 time in 5, and scraps mean loose stool the next day 4 times in 10', owner: ORDINARY, feeding: () => dogDay([{ hour: 16, pick: [[F.chew, 1]], p: 0.35 }, { hour: 19, pick: [[F.scraps, 1]], p: 0.15 }]), signs: [vomit(0.15, 0), { type: 'diarrhea', perWeek: 0.2, runs: 0.3, drift: 0.2 }], effects: [{ kind: 'soon', sign: 'vomit', food: (x) => x.id === 'chew', chance: 0.2 }, { kind: 'next_day', sign: 'diarrhea', food: 'scraps', chance: 0.4 }], right: ['day_before|diarrhea|food:scraps|comes_first'], fair: ['right_after|vomit|*|comes_first', 'day_before|vomit|food:chew|comes_first', 'day_before|vomit|form:treat|comes_first'], since: 0, group: 'something' },
  { ...dog, id: 'scraps-saturday', says: 'Scraps on most Saturdays, then loose stool the next day 5 times in 10. Somebody is home every day', owner: ORDINARY, feeding: (day) => dogDay([{ hour: 13, pick: [[F.scraps, 1]], p: day % 7 === 5 ? 0.75 : 0.04 }]), signs: [{ type: 'diarrhea', perWeek: 0.15, runs: 0.3, drift: 0.2 }], effects: [{ kind: 'next_day', sign: 'diarrhea', food: 'scraps', chance: 0.5 }], right: ['day_before|diarrhea|food:scraps|comes_first'], fair: ['day_before|diarrhea|food:scraps|goes_with'], since: 0, group: 'something' },

  // Added last. Sick, and then nothing goes in. No meal is rated, so no warning can see it.
  { ...cat, id: 'sick-then-off-food', says: 'Sick once a week. On day 150 she is sick at 10 in the morning and eats nothing for 30 hours. Nobody rates her meals', owner: { ...ORDINARY, rates: 0 }, feeding: catMixed, signs: [vomit(1)], fasts: [{ day: 150, hour: 10, hours: 30 }], weights: [[30, 4.6]], right: ['cannot_see_eating|*|eating|not_since'], fair: [], since: 150, notBefore: true, group: 'something' },
  { ...dog, id: 'dog-sick-then-off-food', says: 'The same in a dog fed twice a day, who eats nothing for 36 hours', owner: { ...ORDINARY, rates: 0 }, feeding: () => dogDay(), signs: [vomit(0.5)], fasts: [{ day: 150, hour: 10, hours: 36 }], right: ['cannot_see_eating|*|eating|not_since'], fair: [], since: 150, notBefore: true, group: 'something' },

  // Added after the second reviewer broke the clues with them. The world is written first and the engine is not asked.
  { ...cat, id: 'helps-and-upsets', says: 'A steroid stops most of the vomiting. From its second day it brings on loose stool three times a day', owner: ORDINARY, feeding: catMixed, signs: [vomit(2)], effects: [{ kind: 'drug', sign: 'vomit', drug: 'steroid', times: 0.2, after: 2 }, { kind: 'spell', sign: 'diarrhea', day: 91, days: 27, perDay: 3 }], courses: [{ drug: 'steroid', label: 'Steroid', from: 90, days: 28, missed: 0.05, forSign: 'vomit' }], right: ['is_it_working|diarrhea|drug:steroid|more', 'what_was_new|diarrhea|drug:steroid|new_before'], fair: ['is_it_working|vomit|drug:steroid|fewer'], since: 91, group: 'something' },
  { ...dog, id: 'evening-cough-on-a-pill', says: 'From the third day of an antibiotic he coughs once every evening. Nobody said what the antibiotic is for', owner: CAREFUL, feeding: () => dogDay(), signs: [vomit(0.12, 0)], effects: [{ kind: 'at', sign: 'cough', times: Array.from({ length: 19 }, (_, i) => [102 + i, 20 + (i % 3) / 2] as [number, number]) }], courses: [{ drug: 'antibiotic', label: 'Antibiotic', from: 100, days: 21, missed: 0 }], right: ['is_it_working|cough|drug:antibiotic|more', 'what_was_new|cough|drug:antibiotic|new_before'], fair: [], since: 102, group: 'something' },
  { ...cat, id: 'sick-all-day-on-the-drug', says: 'A drug for the vomiting that does nothing. In its third week she is sick every two hours for a day and a half', owner: ORDINARY, feeding: catMixed, signs: [vomit(1)], effects: [{ kind: 'at', sign: 'vomit', times: Array.from({ length: 18 }, (_, i) => [106 + Math.floor((8 + i * 2) / 24), (8 + i * 2) % 24] as [number, number]) }], courses: [{ drug: 'antacid', label: 'Antacid', from: 90, days: 42, missed: 0.05, forSign: 'vomit' }], right: ['is_it_working|vomit|drug:antacid|more', 'is_it_working|vomit|drug:antacid|same'], fair: ['what_was_new|vomit|*|*'], since: 106, group: 'something' },
  { ...cat, id: 'less-goes-in', says: 'A drug that does nothing for the vomiting and puts her off her food. She picks at half her meals, so less comes back up', owner: { ...ORDINARY, rates: 0.8 }, feeding: catMixed, signs: [vomit(2)], effects: [{ kind: 'drug', sign: 'vomit', drug: 'antibiotic', times: 0.3, after: 1 }], turnsDown: { from: 91, share: 0.5, as: 'picked' }, courses: [{ drug: 'antibiotic', label: 'Antibiotic', from: 90, days: 120, missed: 0.05, forSign: 'vomit' }], right: ['cannot_see_eating|*|eating|leaving', 'is_it_working|vomit|drug:antibiotic|leaving_food'], fair: ['cannot_see_eating|*|eating|unseen'], since: 91, group: 'something' },
  { ...cat, id: 'wednesdays', says: 'Every Wednesday is a long day in the car with a dinner of kidney food at the end. The car upsets her stomach, not the food', owner: CAREFUL, feeding: (day) => [...catMixed().slice(0, 3), day % 7 === 2 ? { hour: 21, pick: [[f('kidney-wet', 'Kidney food', 'wet', 'pork'), 1]] } : { hour: 22, pick: [[F.beefWet, 1]] }], signs: [vomit(0.3, 0)], effects: [{ kind: 'weekday', sign: 'vomit', day: 2, chance: 0.45 }], right: [], fair: ['day_before|vomit|food:kidney-wet|goes_with'], since: 0, group: 'nothing' },
  { ...dog, id: 'plain-food-then-worse', says: 'A dog who is sick once. That evening his owner gives him rice, and seven more come up over the next three days. The rice did nothing', owner: CAREFUL, feeding: () => dogDay(), signs: [vomit(0.12, 0)], effects: [{ kind: 'at', sign: 'vomit', times: [[110, 11], [111, 20], [112, 6], [112, 15], [113, 3], [113, 10], [113, 22], [114, 8]] }], plainFood: { sign: 'vomit', day: 110, days: 4, food: f('rice', 'Plain rice', 'wet', 'rice') }, right: [], fair: [], since: 110, group: 'nothing' },
  { ...cat, id: 'bowl-always-down', says: 'Dry food is down all day and the app knows. Wet food twice a day. The dry food is what comes back up', owner: CAREFUL, feeding: () => [{ hour: 7, pick: [[F.salmonWet, 1]] }, { hour: 18, pick: [[F.beefWet, 1]] }], signs: [vomit(0.3)], effects: [{ kind: 'soon', sign: 'vomit', food: (x) => x.form === 'dry', chance: 0.05 }], bowl: { food: F.chickenDry, visits: 5, told: true }, right: [], fair: ['right_after|vomit|any|*'], since: 0, group: 'something' },
  { ...cat, id: 'bowl-nobody-mentioned', says: 'The same cat, and her owner never told the app about the bowl', owner: CAREFUL, feeding: () => [{ hour: 7, pick: [[F.salmonWet, 1]] }, { hour: 18, pick: [[F.beefWet, 1]] }], signs: [vomit(0.3)], effects: [{ kind: 'soon', sign: 'vomit', food: (x) => x.form === 'dry', chance: 0.05 }], bowl: { food: F.chickenDry, visits: 5, told: false }, right: [], fair: ['right_after|vomit|any|*'], since: 0, group: 'something' },
  { ...cat, id: 'dry-food-an-hour-later', says: 'Dry food comes back up half an hour to an hour and a half later, 1 bowl in 15', owner: ORDINARY, feeding: catMixed, signs: [vomit(0.4)], effects: [{ kind: 'soon', sign: 'vomit', food: (x) => x.form === 'dry', chance: 0.067, wait: [30, 90] }], right: ['right_after|vomit|form:dry|comes_first', 'right_after|vomit|food:chicken-dry|comes_first'], fair: ['right_after|vomit|any|comes_first'], since: 0, group: 'something' },
]

interface Ate { at: number; food: Food; day: number }

/** The world, then what the owner wrote down. Same seed, same pet. `latest`: how many minutes after a meal the last of
 *  the "soon after" ones comes up. 25 sits inside the engine's own half hour and flatters any clue that looks there, so
 *  every score is also run at 60 and 120. The draws stay the same, only the wait gets longer. */
export function makePet(p: MadeUpPet, seed: number, latest = 25): ClueRecord {
  const rng = stream('clues', p.id, seed)
  const own = p.owner
  const at = (day: number, hour: number): number => START + day * DAY + hour * HOUR
  const effects = p.effects ?? []
  const soon = ([lo, hi]: [number, number] = [3, latest]): number => (lo + rng() * (hi - lo)) * MIN

  // What she ate.
  const ate: Ate[] = []
  const offFood = new Set<number>()
  const dayOff = new Set<number>()
  const silent = (d: number): boolean => own.bursts !== undefined && d % (own.bursts.on + own.bursts.off) >= own.bursts.on
  for (let d = 0; d < p.days; d += 1) if (chance(rng, own.daysOff) || silent(d)) dayOff.add(d)
  for (let d = 0; d < p.days; d += 1) {
    for (const s of p.feeding(d, rng)) {
      if (s.p !== undefined && !chance(rng, s.p)) continue
      if (p.eatsLess && d >= p.eatsLess.from && !chance(rng, p.eatsLess.share)) continue
      const total = s.pick.reduce((a, x) => a + x[1], 0)
      let r = rng() * total
      let food = s.pick[0][0]
      for (const [x, w] of s.pick) {
        r -= w
        if (r < 0) { food = x; break }
      }
      const m = { at: at(d, s.hour) + normal(rng) * 25 * MIN, food, day: d }
      if (!p.fasts?.some((f) => m.at >= at(f.day, f.hour) && m.at < at(f.day, f.hour + f.hours))) ate.push(m)
    }
  }
  // From a bowl that is always down she eats when she likes. Nobody sees it, so none of it is on the log.
  const unlogged = new Set<Ate>()
  if (p.bowl) for (let d = 0; d < p.days; d += 1) for (let i = 0; i < p.bowl.visits; i += 1) { const m = { at: at(d, 5 + rng() * 18), food: p.bowl.food, day: d }; unlogged.add(m); ate.push(m) }
  ate.sort((a, b) => a.at - b.at)

  const sick: { at: number; type: string }[] = []

  // What she was given.
  const courses = p.courses ?? []
  const doses: ClueDose[] = []
  const missedOn = new Map<string, Set<number>>()
  const onDrug = new Map<string, (d: number, after: number) => boolean>()
  for (const c of courses.filter((x) => !x.because)) {
    const missed = missedOn.get(c.drug) ?? new Set<number>()
    missedOn.set(c.drug, missed)
    for (let d = c.from; d < Math.min(p.days, c.from + c.days); d += c.every ?? 1) {
      for (const h of c.hours ?? [8]) {
        const meal = c.withMeal ? ate.filter((m) => m.day === d && m.food.form !== 'treat' && Math.abs(m.at - at(d, h)) <= 2 * HOUR)[0] : undefined
        const t = meal ? meal.at : at(d, h) + normal(rng) * 20 * MIN
        const taken = chance(rng, c.missed ?? 0) ? 'none' : chance(rng, c.partial ?? 0) ? 'partial' : 'full'
        if (taken === 'none') missed.add(d)
        else for (const e of effects) if (e.kind === 'soon_dose' && e.drug === c.drug && chance(rng, e.chance)) sick.push({ at: t + soon(), type: e.sign })
        if (chance(rng, 0.95) && !silent(d)) doses.push({ at: t, typed: chance(rng, own.live) ? t + MIN : Math.max(t + MIN, at(d, 21)), drug: c.drug, label: c.label, taken, local: c.local })
      }
    }
    const prev = onDrug.get(c.drug)
    onDrug.set(c.drug, (d, after) => (prev ? prev(d, after) : false) || (d >= c.from + after && d < c.from + c.days + 2))
  }

  // What made her sick.
  for (const s of p.signs) {
    let mood = 0
    let bad = false
    for (let d = 0; d < p.days; d += 1) {
      mood = 0.93 * mood + normal(rng) * s.drift * Math.sqrt(1 - 0.93 * 0.93)
      let rate = (s.perWeek / 7) * Math.exp(mood - (s.drift * s.drift) / 2)
      for (const e of effects) if (e.kind === 'turns' && e.sign === s.type && d >= e.day) rate *= e.times
      for (const e of effects) if (e.kind === 'drug' && e.sign === s.type && onDrug.get(e.drug)?.(d, e.after)) rate *= e.times
      if (bad && chance(rng, s.runs)) rate += 0.8
      const k = poisson(rng, rate)
      bad = k > 0
      for (let i = 0; i < k; i += 1) sick.push({ at: at(d, 0) + rng() * DAY, type: s.type })
    }
  }
  for (const e of effects) {
    if (e.kind === 'soon') for (const m of ate) if (e.food(m.food) && m.day >= (e.from ?? 0) && m.day <= (e.to ?? p.days) && chance(rng, e.chance)) sick.push({ at: m.at + soon(e.wait), type: e.sign })
    if (e.kind === 'hour') for (const m of ate) if (new Date(m.at).getUTCHours() === e.hour && chance(rng, e.chance)) sick.push({ at: m.at + soon(), type: e.sign })
    if (e.kind === 'next_day') for (const m of ate) if (m.food.id === e.food && chance(rng, e.chance)) sick.push({ at: m.at + (6 + rng() * 22) * HOUR, type: e.sign })
    if (e.kind === 'missed_dose') for (const d of missedOn.get(e.drug) ?? []) if (chance(rng, e.chance)) sick.push({ at: at(d, 12) + rng() * 22 * HOUR, type: e.sign })
    if (e.kind === 'at') for (const [d, h] of e.times) sick.push({ at: at(d, h), type: e.sign })
    if (e.kind === 'weekday') for (let d = e.day; d < p.days; d += 7) if (chance(rng, e.chance)) sick.push({ at: at(d, 15 + rng() * 14), type: e.sign })
    if (e.kind === 'weekend') for (let d = 0; d < p.days; d += 1) if (d % 7 >= 5 && chance(rng, e.chance)) sick.push({ at: at(d, 9 + rng() * 12), type: e.sign })
    if (e.kind === 'bug') for (const m of ate) if (m.day >= e.day && m.day < e.day + e.days && chance(rng, e.chance)) sick.push({ at: m.at + soon(), type: e.sign })
    if (e.kind === 'comfort') {
      const days = [...new Set(sick.filter((s) => s.type === e.sign).map((s) => Math.floor((s.at - START) / DAY)))]
      for (const d of days) {
        if (!days.includes(d - 1) && chance(rng, e.chance)) ate.push({ at: at(d - 1, 19) + normal(rng) * 25 * MIN, food: e.food, day: d - 1 })
        if (chance(rng, 0.9)) ate.push({ at: at(d, 20) + normal(rng) * 25 * MIN, food: e.food, day: d })
      }
      ate.sort((a, b) => a.at - b.at)
    }
    if (e.kind === 'spell') for (let d = e.day; d < Math.min(p.days, e.day + e.days); d += 1) for (let i = poisson(rng, e.perDay); i > 0; i -= 1) sick.push({ at: at(d, 0) + rng() * DAY, type: e.sign })
    if (e.kind === 'off_food_first') for (const s of [...sick]) if (s.type === e.sign && chance(rng, e.chance)) offFood.add(Math.floor((s.at - START) / DAY) - 1)
  }
  for (const f of p.fasts ?? []) sick.push({ at: at(f.day, f.hour), type: 'vomit' })
  sick.sort((a, b) => a.at - b.at)

  // What got written down.
  const feeds: ClueFeed[] = []
  const skipped: Ate[] = []
  const gone = (d: number): { from: number; days: number } | undefined => own.away?.find((w) => d >= w.from && d < w.from + w.days)
  const typedFor = (t: number, d: number): number => { const g = gone(d); return g ? at(g.from + g.days, 18) + rng() * 40 * MIN : usual(t, d) }
  const usual = (t: number, d: number): number => (chance(rng, own.live) ? t + rng() * 2 * MIN : Math.max(t + 20 * MIN, at(d, 21) + rng() * 40 * MIN))
  const rating = (d: number): Rating | null => {
    if (p.turnsDown && d >= p.turnsDown.from && chance(rng, p.turnsDown.share)) return p.turnsDown.as ?? 'refused'
    if (p.ratesTo && d >= p.ratesTo.from && !chance(rng, p.ratesTo.share / own.rates)) return null
    if (p.ratingsStop !== undefined && d >= p.ratingsStop) return null
    if (offFood.has(d) && chance(rng, 0.85)) return chance(rng, 0.5) ? 'picked' : 'some'
    if (!chance(rng, own.rates)) return null
    return chance(rng, 0.06) ? 'some' : chance(rng, 0.3) ? 'most' : 'all'
  }
  const push = (m: Ate, typed: number, stamp = m.at): void => {
    feeds.push({ id: `f${feeds.length}`, at: stamp, typed, food: m.food.id, label: m.food.label, form: m.food.form, proteins: [m.food.protein], rating: m.food.form === 'treat' ? null : rating(m.day) })
  }
  if (own.burst !== undefined) {
    const n = own.burst
    const days = sick.map((s) => Math.floor((s.at - START) / DAY))
    for (let d = 0; d < p.days; d += 1) if (!days.some((x) => d >= x && d < x + n) && !chance(rng, 0.2)) dayOff.add(d)
  }
  const signDays = own.treatsWhenCalm === undefined ? [] : sick.map((s) => Math.floor((s.at - START) / DAY))
  const keen = (d: number, what: 'meals' | 'signs'): number => (own.mood && d >= own.mood.from && d < own.mood.from + own.mood.days ? own.mood[what] : 1)
  for (const m of ate) {
    if (unlogged.has(m)) continue
    if (own.treatsWhenCalm !== undefined && m.food.form === 'treat' && !signDays.some((d) => m.day > d && m.day <= d + 7) && !chance(rng, own.treatsWhenCalm)) continue
    if (own.dropsHour && m.day >= own.dropsHour.from && Math.abs((m.at - at(m.day, own.dropsHour.hour)) / HOUR) < 2) continue
    const logs = keen(m.day, 'meals') * (own.forgets?.form === m.food.form ? own.forgets.logs : own.logs) * (p.thins && m.day >= p.thins.from ? p.thins.to : 1) * (p.sitter && m.day >= p.sitter.from && m.day < p.sitter.from + p.sitter.days ? p.sitter.logs : 1)
    if (!dayOff.has(m.day) && chance(rng, logs)) push(m, typedFor(m.at, m.day))
    else skipped.push(m)
  }
  const signs: ClueSign[] = []
  for (const s of sick) {
    const d = Math.floor((s.at - START) / DAY)
    if (d < 0 || d >= p.days || silent(d) || !chance(rng, own.signs * keen(d, 'signs'))) continue
    if (own.findsAtMeals && chance(rng, 0.5)) {
      // Nobody saw it. She walks in with the next meal, logs the meal, sees the mess, and logs that too.
      const next = feeds.filter((x) => x.at > s.at && x.at - s.at <= 12 * HOUR && x.typed - x.at <= 5 * MIN).sort((a, b) => a.at - b.at)[0]
      if (next) {
        const now = next.typed + (1 + rng() * 6) * MIN
        signs.push({ id: `s${signs.length}`, type: s.type, at: now, typed: now, timed: true })
        continue
      }
    }
    const h = (s.at - at(d, 0)) / HOUR
    const unseen = (own.sees !== undefined && !own.sees.some(([a, b]) => h >= a && h < b)) || (own.sleepsThroughIt === true && (h >= 23 || h < 6))
    const found = unseen || chance(rng, own.found)
    const typed = s.at + (found ? (1 + rng() * 6) * HOUR : (1 + rng() * 4) * MIN)
    const before = skipped.filter((m) => m.at < s.at && s.at - m.at <= 45 * MIN).pop()
    if (!found && before && chance(rng, own.addsAfter)) {
      if (own.addHow === 'back') push(before, typed + MIN)
      else push(before, typed - MIN, typed - MIN)
    }
    signs.push({ id: `s${signs.length}`, type: s.type, at: found ? s.at + rng() * HOUR : own.addHow === 'now' && !found ? typed : s.at, typed, timed: !found })
  }
  // A medicine given because of a sign starts the day after she first logs it.
  const given = courses.map((c) => {
    if (!c.because) return c
    const first = signs.find((s) => s.type === c.because && s.at >= at(c.from, 0))
    const from = first ? Math.floor((first.at - START) / DAY) + (c.hoursAfter === undefined ? 1 : 0) : c.from
    if (first && c.hoursAfter !== undefined) {
      for (let q = 0; q < c.days; q += 1) { const t = first.typed + c.hoursAfter * HOUR + q * DAY; doses.push({ at: t, typed: t + MIN, drug: c.drug, label: c.label, taken: 'full', local: c.local }) }
      return { ...c, from }
    }
    for (let d = from; d < Math.min(p.days, from + c.days); d += 1) doses.push({ at: at(d, 8), typed: at(d, 8) + MIN, drug: c.drug, label: c.label, taken: 'full', local: c.local })
    return { ...c, from }
  })
  const pill = p.asNeeded
  if (pill) for (const s of signs) if (s.type === pill.sign && s.at >= at(pill.from, 0) && chance(rng, pill.chance)) doses.push({ at: s.typed + 2 * HOUR, typed: s.typed + 2 * HOUR + MIN, drug: pill.drug, label: pill.label, taken: 'full' })
  doses.sort((a, b) => a.at - b.at)
  const plain = p.plainFood
  const why = plain ? signs.filter((s) => s.type === plain.sign && s.at >= at(plain.day, 0)).sort((a, b) => a.typed - b.typed)[0] : undefined
  if (plain && why) for (let q = 0; q < plain.days * 2; q += 1) { const t = why.typed + (3 + q * 12) * HOUR; push({ at: t, food: plain.food, day: Math.floor((t - START) / DAY) }, t + MIN) }
  const clueCourses: ClueCourse[] = given.filter((c) => c.from < p.days).map((c) => ({ drug: c.drug, label: c.label, from: at(c.from, 8), to: at(c.from + c.days - 1, 8), typed: at(c.from, 9), forSign: c.forSign ?? null, local: c.local }))
  return {
    pet: { name: 'Poppy', species: p.species, sex: 'female' }, tz: 'UTC', signs, feeds: feeds.sort((a, b) => a.at - b.at), doses, courses: clueCourses,
    weights: (p.weights ?? []).map(([d, kg]) => ({ at: at(d, 10), typed: at(d, 10), kg })), visits: [], photoFlags: [], otherLogs: [], booked: [],
    ...(p.bowl?.told ? { bowls: [{ food: p.bowl.food.id, label: p.bowl.food.label, form: p.bowl.food.form, from: START, to: null, typed: START }] } : {}),
  }
}

export const dayEnd = (d: number): number => START + d * DAY + 21.5 * HOUR
export const START_MS = START
