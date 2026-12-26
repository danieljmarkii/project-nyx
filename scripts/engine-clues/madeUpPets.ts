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
}

export const CAREFUL: Owner = { name: 'careful', logs: 0.97, live: 0.95, addsAfter: 0, addHow: 'back', signs: 0.98, found: 0.05, rates: 0.8, daysOff: 0.02 }
export const ORDINARY: Owner = { name: 'ordinary', logs: 0.8, live: 0.75, addsAfter: 0.4, addHow: 'back', signs: 0.9, found: 0.25, rates: 0.4, daysOff: 0.08 }
export const CARELESS: Owner = { name: 'careless', logs: 0.55, live: 0.6, addsAfter: 0.8, addHow: 'back', signs: 0.8, found: 0.35, rates: 0.15, daysOff: 0.2 }
/** Adds the missing meal in the same breath as the vomit, both stamped "now". The hardest trap. */
export const CARELESS_NOW: Owner = { ...CARELESS, name: 'careless, logs both at once', addHow: 'now' }

export interface SignSpec { type: string; perWeek: number; /** Chance a bad day is followed by another. */ runs: number; /** How far the pace drifts on its own. */ drift: number }

export type Effect =
  | { kind: 'soon'; sign: string; food: (f: Food) => boolean; chance: number; from?: number }
  | { kind: 'next_day'; sign: string; food: string; chance: number }
  | { kind: 'missed_dose'; sign: string; drug: string; chance: number }
  | { kind: 'off_food_first'; sign: string; chance: number }
  | { kind: 'drug'; sign: string; drug: string; times: number; after: number }
  | { kind: 'spell'; sign: string; day: number; days: number; perDay: number }
  | { kind: 'hour'; sign: string; hour: number; chance: number }

export interface Course { drug: string; label: string; from: number; days: number; every?: number; missed?: number; partial?: number; /** What the owner said it is for. Left out when she did not say. */ forSign?: string; /** Ear drops and the like. */ local?: boolean; /** She starts it the day after she first logs this sign, on or after day `from`. For drugs that do nothing. */ because?: string }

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
  /** From this day she eats this share of her usual meals, and loses weight. */
  eatsLess?: { from: number; share: number }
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
  { ...cat, id: 'logs-food-only-on-bad-days', says: 'An owner who mostly logs food on the days she is sick', owner: { ...CARELESS, name: 'logs only bad days', logs: 0.15, addsAfter: 0.9 }, feeding: catFixed, signs: [vomit(1.5)], right: [], fair: [], since: 0, group: 'nothing' },
  { ...dog, id: 'kennel-cough', says: 'A dog with one bad fortnight of cough that clears by itself', owner: ORDINARY, feeding: () => dogDay(), signs: [{ type: 'cough', perWeek: 0.1, runs: 0, drift: 0 }], effects: [{ kind: 'spell', sign: 'cough', day: 90, days: 14, perDay: 1.2 }], right: [], fair: [], since: 0, group: 'nothing' },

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
  { ...cat, id: 'second-kind', says: 'Sick soon after dry food for months. From day 120 a second kind starts, hours after eating', owner: CAREFUL, feeding: catMixed, signs: [], effects: [{ kind: 'soon', sign: 'vomit', food: (x) => x.form === 'dry', chance: 0.05 }, { kind: 'spell', sign: 'vomit', day: 120, days: 90, perDay: 0.3 }], right: ['new_kind|vomit|late|started'], fair: ['right_after|*|*|*'], since: 120, group: 'something' },
]

interface Ate { at: number; food: Food; day: number }

/** The world, then what the owner wrote down. Same seed, same pet. */
export function makePet(p: MadeUpPet, seed: number): ClueRecord {
  const rng = stream('clues', p.id, seed)
  const own = p.owner
  const at = (day: number, hour: number): number => START + day * DAY + hour * HOUR
  const effects = p.effects ?? []

  // What she ate.
  const ate: Ate[] = []
  const offFood = new Set<number>()
  const dayOff = new Set<number>()
  for (let d = 0; d < p.days; d += 1) if (chance(rng, own.daysOff)) dayOff.add(d)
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
      ate.push({ at: at(d, s.hour) + normal(rng) * 25 * MIN, food, day: d })
    }
  }
  ate.sort((a, b) => a.at - b.at)

  // What she was given.
  const courses = p.courses ?? []
  const doses: ClueDose[] = []
  const missedOn = new Map<string, Set<number>>()
  const onDrug = new Map<string, (d: number, after: number) => boolean>()
  for (const c of courses.filter((x) => !x.because)) {
    const missed = missedOn.get(c.drug) ?? new Set<number>()
    missedOn.set(c.drug, missed)
    for (let d = c.from; d < Math.min(p.days, c.from + c.days); d += c.every ?? 1) {
      const t = at(d, 8) + normal(rng) * 20 * MIN
      const taken = chance(rng, c.missed ?? 0) ? 'none' : chance(rng, c.partial ?? 0) ? 'partial' : 'full'
      if (taken === 'none') missed.add(d)
      if (chance(rng, 0.95)) doses.push({ at: t, typed: chance(rng, own.live) ? t + MIN : at(d, 21), drug: c.drug, label: c.label, taken, local: c.local })
    }
    const prev = onDrug.get(c.drug)
    onDrug.set(c.drug, (d, after) => (prev ? prev(d, after) : false) || (d >= c.from + after && d < c.from + c.days + 2))
  }

  // What made her sick.
  const sick: { at: number; type: string }[] = []
  for (const s of p.signs) {
    let mood = 0
    let bad = false
    for (let d = 0; d < p.days; d += 1) {
      mood = 0.93 * mood + normal(rng) * s.drift * Math.sqrt(1 - 0.93 * 0.93)
      let rate = (s.perWeek / 7) * Math.exp(mood - (s.drift * s.drift) / 2)
      for (const e of effects) if (e.kind === 'drug' && e.sign === s.type && onDrug.get(e.drug)?.(d, e.after)) rate *= e.times
      if (bad && chance(rng, s.runs)) rate += 0.8
      const k = poisson(rng, rate)
      bad = k > 0
      for (let i = 0; i < k; i += 1) sick.push({ at: at(d, 0) + rng() * DAY, type: s.type })
    }
  }
  for (const e of effects) {
    if (e.kind === 'soon') for (const m of ate) if (e.food(m.food) && chance(rng, e.chance)) sick.push({ at: m.at + (3 + rng() * 22) * MIN, type: e.sign })
    if (e.kind === 'hour') for (const m of ate) if (new Date(m.at).getUTCHours() === e.hour && chance(rng, e.chance)) sick.push({ at: m.at + (3 + rng() * 22) * MIN, type: e.sign })
    if (e.kind === 'next_day') for (const m of ate) if (m.food.id === e.food && chance(rng, e.chance)) sick.push({ at: m.at + (6 + rng() * 22) * HOUR, type: e.sign })
    if (e.kind === 'missed_dose') for (const d of missedOn.get(e.drug) ?? []) if (chance(rng, e.chance)) sick.push({ at: at(d, 12) + rng() * 22 * HOUR, type: e.sign })
    if (e.kind === 'spell') for (let d = e.day; d < Math.min(p.days, e.day + e.days); d += 1) for (let i = poisson(rng, e.perDay); i > 0; i -= 1) sick.push({ at: at(d, 0) + rng() * DAY, type: e.sign })
    if (e.kind === 'off_food_first') for (const s of [...sick]) if (s.type === e.sign && chance(rng, e.chance)) offFood.add(Math.floor((s.at - START) / DAY) - 1)
  }
  sick.sort((a, b) => a.at - b.at)

  // What got written down.
  const feeds: ClueFeed[] = []
  const skipped: Ate[] = []
  const typedFor = (t: number, d: number): number => (chance(rng, own.live) ? t + rng() * 2 * MIN : Math.max(t + 20 * MIN, at(d, 21) + rng() * 40 * MIN))
  const rating = (d: number): Rating | null => {
    if (p.ratingsStop !== undefined && d >= p.ratingsStop) return null
    if (offFood.has(d) && chance(rng, 0.85)) return chance(rng, 0.5) ? 'picked' : 'some'
    if (!chance(rng, own.rates)) return null
    return chance(rng, 0.06) ? 'some' : chance(rng, 0.3) ? 'most' : 'all'
  }
  const push = (m: Ate, typed: number, stamp = m.at): void => {
    feeds.push({ id: `f${feeds.length}`, at: stamp, typed, food: m.food.id, label: m.food.label, form: m.food.form, proteins: [m.food.protein], rating: m.food.form === 'treat' ? null : rating(m.day) })
  }
  for (const m of ate) {
    const logs = (own.forgets?.form === m.food.form ? own.forgets.logs : own.logs) * (p.thins && m.day >= p.thins.from ? p.thins.to : 1)
    if (!dayOff.has(m.day) && chance(rng, logs)) push(m, typedFor(m.at, m.day))
    else skipped.push(m)
  }
  const signs: ClueSign[] = []
  for (const s of sick) {
    const d = Math.floor((s.at - START) / DAY)
    if (d < 0 || d >= p.days || !chance(rng, own.signs)) continue
    const found = chance(rng, own.found)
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
    const from = first ? Math.floor((first.at - START) / DAY) + 1 : c.from
    for (let d = from; d < Math.min(p.days, from + c.days); d += 1) doses.push({ at: at(d, 8), typed: at(d, 8) + MIN, drug: c.drug, label: c.label, taken: 'full', local: c.local })
    return { ...c, from }
  })
  doses.sort((a, b) => a.at - b.at)
  const clueCourses: ClueCourse[] = given.filter((c) => c.from < p.days).map((c) => ({ drug: c.drug, label: c.label, from: at(c.from, 8), to: at(c.from + c.days - 1, 8), typed: at(c.from, 9), forSign: c.forSign ?? null, local: c.local }))
  return {
    pet: { name: 'Poppy', species: p.species, sex: 'female' }, tz: 'UTC', signs, feeds: feeds.sort((a, b) => a.at - b.at), doses, courses: clueCourses,
    weights: (p.weights ?? []).map(([d, kg]) => ({ at: at(d, 10), typed: at(d, 10), kg })), visits: [], photoFlags: [], otherLogs: [], booked: [],
  }
}

export const dayEnd = (d: number): number => START + d * DAY + 21.5 * HOUR
export const START_MS = START
