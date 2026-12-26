// The clues tier: what an owner could be told before anything is proven.
//
// WHAT A CLUE IS. Something in the log that fits a pattern better than luck does, shown before it
// passes the tests a warning or a finding has to pass. It says it is not confirmed, prints its
// counts, names the strongest other explanation, and names the one thing to log next that would
// settle it. When the next logs go against it, the engine drops it and says so.
//
// WHAT A CLUE CAN NEVER DO. This module reads the record and returns a list of its own. It is given
// no warning, returns none, and has no way to change, hold back or reorder one (clueTier.ts puts the
// two lists together and clues.test.ts proves the warnings come through untouched).
//
// THE NUMBERS. Each constant says where it comes from. None was chosen by looking at a real pet.

import { atLeast, atLeastOf, hitsTo, jumped, missesTo, newStake, play, slideShare, worth, type Stake } from './clueMath.ts'
import { DAY, HOUR, hourOf, isMeal, knownAt, LOOKBACK_DAYS, MIN, type ClueBowl, type ClueDose, type ClueSign, type ClueWeight, type Form, type Known, type Rating, type Sitting } from './clueRecord.ts'
import { ALL_SIGNS, maskingSpansFor, type MaskSign } from '../../lib/maskingSpans.ts'
import { DEFAULT_MEAL_TIMING_CONFIG } from '../../lib/mealTiming.ts'
import { WEIGHT_RULES } from '../../lib/weightStory.ts'

export type ClueKind = 'right_after' | 'day_before' | 'is_it_working' | 'what_was_new' | 'new_kind' | 'cannot_see_eating' | 'no_weight'

export interface Clue {
  /** Stable across evenings, so the tier can tell a new clue from one it already showed. */
  key: string
  kind: ClueKind
  title: string
  says: string
  /** The strongest other explanation, in the owner's words. */
  maybe: string | null
  /** The one thing to log next, and what it will tell her. */
  settle: string
  /** A way to find out for sure, worded as a question for the vet. Only when the clue names a food. */
  test?: string
  /** Why there is no food test on offer tonight, when there would have been one: her weight, or food she is leaving. */
  notNow?: string
  /** 'early': not confirmed. 'firm': it kept coming true. */
  strength: 'early' | 'firm'
  /** Each time the clue was tested, in order: did it fit? The tier counts the ones since it was first shown. */
  trail: { at: number; fit: boolean }[]
  /** What the test set scores: the thing the clue points at. */
  points: { sign: string | null; at: string; way: 'comes_first' | 'goes_with' | 'seen_or_found' | 'fewer' | 'more' | 'same' | 'cannot_tell' | 'too_soon' | 'new_before' | 'too_many' | 'started' | 'unseen' | 'unweighed' | 'leaving' | 'not_since' }
  facts: Record<string, number | string>
  /** What `settle` says instead while a card above sends her to the vet, when `settle` asks for more time. */
  above?: string
  /** The same sentences, each version shorter than the one before, for a list with little room. Only on a medicine's card. */
  versions?: string[]
}

/** The longest a card's sentences, or one line of the vet list, may be: what the live Signal allows one card (`validatePhrasing`, phrasing.ts). */
export const LINE_MAX = 320

export const CLUE_CONFIG = {
  /** Show at a stake of 4: at most 1 pet in 4 with nothing there could ever see the clue, however long
   *  the engine looks. The PM accepts that some clues are wrong; this is the number that says how many. */
  showAt: 4,
  /** Firm at 20: at most 1 in 20. */
  firmAt: 20,
  /** Drop it once the stake is back near where it began. */
  dropAt: 1.5,
  /** The engine's own "soon after eating" window (lib/mealTiming.ts), not a new number. */
  soonMinutes: DEFAULT_MEAL_TIMING_CONFIG.rapidWindowMinutes,
  /** "Comes right after" is asked at that width, at twice it and at four times it, with the stake split between the
   *  three. Food that comes straight back up is caught by the first, food that sits for an hour or two by the others. */
  widths: [DEFAULT_MEAL_TIMING_CONFIG.rapidWindowMinutes, 2 * DEFAULT_MEAL_TIMING_CONFIG.rapidWindowMinutes, 4 * DEFAULT_MEAL_TIMING_CONFIG.rapidWindowMinutes],
  /** A food is named when it was there at least this often (four times in five), and when its share of her meals would
   *  put it there that often at most 1 time in 7: three out of three after a food that is half her meals (1 in 8) is
   *  enough, two out of two is not. Below that the clue gives the tally and names none. Both are
   *  read over the vomits that came while the food was on the menu: her share of it in the four weeks
   *  before each one, so a change of diet does not blur it. */
  nearlyAlways: 0.8,
  nameAt: 0.15,
  /** A meal typed in this close to the vomit was typed in because of it. */
  sameSittingMinutes: 2,
  /** A vomit logged within ten minutes of the meal (the engine's own "typed in as it happened" lag) may have
   *  been found when she came to feed, so it can raise the question but can't answer it. */
  sameVisitMinutes: 10,
  /** How far back "how often does she get this food" looks: four weeks is long enough for a share and
   *  short enough to follow a change of diet. */
  shareDays: 28,
  minSittingsForShare: 15,
  /** A clue goes quiet once this long passes with nothing new to say about it: a month and a half, so that something
   *  that comes once a month still gets its next chance. */
  restDays: 45,
  /** "The day before": a day and a half covers the meals of the day before whatever hour the sign comes. */
  beforeHours: 36,
  /** A bad spell starts after this many clear logged days. */
  clearDays: 2,
  /** A thing there on more than this share of ordinary days has too little left to show. */
  oftenThere: 0.6,
  /** A treatment's days are one run while doses are no further apart than this (every other day dosing, plus one
   *  missed), or than twice their own even distance when they keep one: a weekly tablet is one treatment. */
  runGapDays: 4,
  /** A medicine is judged on set days, not every evening: looking nightly finds luck. Four and eight
   *  weeks in, once it has stopped, and three weeks after that. */
  lookDays: [28, 56],
  lookAfterDays: 21,
  /** The fortnight before a first dose is left out: medicines are started in bad patches, so counting
   *  it flatters every one of them. */
  runUpDays: 14,
  /** "Less" is at least four in ten fewer. For a pet sick once or twice a week, a month that low comes by luck about
   *  1 time in 7, and three in ten fewer comes 1 time in 4. */
  lessAt: 0.6,
  /** "No change" is from three in ten fewer to one in five more. Past that she has had more, not the same, and the
   *  clue says it has not eased. */
  sameBand: [0.7, 1.2],
  /** "More of it" is at least twice as many as off the medicine. For a sign she hardly had before, too few to be sure of
   *  still says more, and never "no less": three on it and none before is not a medicine that has yet to help. */
  twice: 2,
  /** Below this many bouts expected on the drug if it did nothing, no answer. At 3, none at all would
   *  happen by luck 1 time in 20. */
  expectAtLeast: 3,
  /** How special a treatment's days must be among the same days slid along the record: 1 in 20 on a set
   *  day for the sign it was given for. When nobody said what it is for, 1 in 40 shared between the signs
   *  she has and the medicines like that, since each pair is another chance for luck. A sign she rarely had before (under one a fortnight) that starts on a medicine is the
   *  exception: that is how side effects look, so it is checked every night, at 1 in 50. */
  slideAt: 0.05,
  sideEffectAt: 0.02,
  rareBefore: 1 / 14,
  /** A sign that was already up in the three days (to the hour) before the first dose is why the drug was given
   *  and not what the drug did. For a sign she rarely has, any at all counts. For one she often has, a course needs
   *  more than her usual pace would put there 6 times in 7 (`nameAt`), because a cat sick every few days has often been
   *  sick in the last three. Each course is asked on its own, and more than half of them have to say so. Things that
   *  started this close to a course are also what it can't be told apart from. */
  justBeforeDays: 3,
  /** A first pill that goes in within half a day of a bout was given because of it, and so were pills that keep to the
   *  bouts and not to a clock. */
  givenForHours: 12,
  /** Something else was there "for most of" a course: on at least half its days, and at least twice as often
   *  as on the days off it. */
  most: 0.5,
  /** "No change" is only said after four weeks on it, and only when a halving would have shown: if the
   *  drug halved them, seeing this many would happen at most 1 time in 10. Anything weaker is "too soon". */
  sameAt: 0.1,
  sameDays: 21,
  /** A bad spell: this many bouts in three days, under 1 in 50 at her own recent pace, and more than
   *  any three days in the two months before. Her own recent normal is the yardstick herd health work
   *  found best. */
  spellBouts: 3,
  spellHours: 72,
  rare: 0.02,
  recentDays: 60,
  /** "New": first time on file, or back after three weeks away. Looked for in the two weeks before. */
  newAfterDays: 21,
  newWithinDays: 14,
  /** What the live "not eating" warning needs before it can speak (intakeDecline in detection.ts:
   *  minRatedMealsForBaseline, over baselineWindowDays). clues.test.ts holds these two to it. */
  eatingWarningNeeds: 4,
  eatingWarningDays: 14,
  /** Meals down by about a third: past an ordinary owner's ups and downs. Below it she is eating less or the log
   *  is thinner, and nothing that dropped can be called better news. */
  mealsDown: 0.65,
  /** A gut sign that has gone on this long needs a weight beside it. The four numbers are the live
   *  warning's own (chronicity in detection.ts); clues.test.ts holds these to it. */
  longDays: 56,
  longSpan: 21,
  longBouts: 6,
  longWeeks: 3,
  /** A fair test runs until this many would have come if nothing changed: seeing none by luck is then
   *  1 in 20. Past eight weeks it is too much to ask of anyone. */
  testExpects: 3,
  testWeeks: [2, 8],
  /** Naming a food costs her nothing. Taking it away costs weeks, so the test, and a title that says the food
   *  and nothing else, wait until its share of her meals would explain it at most 1 time in 20, the same odds a
   *  firm clue needs. */
  testAt: 0.05,
  /** A vomit of another kind can land near a meal by luck while the food is away, and would clear a food that does it. The
   *  test is only offered when two or more of those would come at most 1 time in 10. */
  testClears: 0.1,
  /** This many new things in the two weeks before a bad spell and no one of them can be blamed. */
  tooMany: 3,
  /** Near misses luck alone should have made by now, this close: at most this many. The same odds it takes to name a
   *  food (`nameAt`). Halved, one new thing is named less often; doubled, it is named wrongly more often. */
  luckyNear: 0.15,
  /** A clue that compared many things in the log at once is held to twice the stake (`showAt`): with forty foods in
   *  the log, the best of them looks good by luck far more often than any one of them does. */
  showManyAt: 8,
} as const

const C = CLUE_CONFIG
const FORM_WORD: Record<Form, string> = { dry: 'dry food', wet: 'wet food', treat: 'treats', other: 'other food' }
const SIGN_WORD: Record<string, { is: string; one: string; many: string }> = {
  vomit: { is: 'vomiting', one: 'vomit', many: 'vomits' },
  diarrhea: { is: 'loose stool', one: 'loose stool', many: 'loose stools' },
  itch: { is: 'itching', one: 'itchy spell', many: 'itchy spells' },
  scratch: { is: 'scratching', one: 'scratching spell', many: 'scratching spells' },
  skin_reaction: { is: 'skin trouble', one: 'skin flare', many: 'skin flares' },
  cough: { is: 'coughing', one: 'cough', many: 'coughs' },
  sneeze: { is: 'sneezing', one: 'sneeze', many: 'sneezes' },
  lethargy: { is: 'low energy', one: 'spell of low energy', many: 'spells of low energy' },
}
export const signWord = (t: string): { is: string; one: string; many: string } => SIGN_WORD[t] ?? { is: t.replace(/_/g, ' '), one: t.replace(/_/g, ' '), many: `${t.replace(/_/g, ' ')}s` }
export const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1)
export const n = (k: number, one: string, many = `${one}s`): string => `${k} ${k === 1 ? one : many}`
const inTen = (x: number): string => (x >= 0.95 ? 'nearly all' : x < 0.05 ? 'very few' : `about ${Math.max(1, Math.round(x * 10))} in 10`)
const oneIn = (x: number): string => (x >= 0.3 ? `about ${Math.round(x * 10)} times in 10` : `about 1 time in ${Math.max(2, Math.round(1 / Math.max(x, 0.02)))}`)
const round = (x: number): number => (Number.isFinite(x) ? Math.round(x * 100) / 100 : 999)
export const half = (x: number): string => (x >= 2.75 ? String(Math.round(x)) : (Math.round(x * 2) / 2).toString())
const usually = (x: number): string => (Math.round(x) < 1 ? 'one or none' : `about ${Math.round(x)}`)
const span = (d: number): string => (d < 14 ? n(d, 'day') : d < 60 ? `${Math.round(d / 7)} weeks` : `${Math.round(d / 30)} months`)
export function listOf(xs: string[]): string {
  return xs.length < 2 ? (xs[0] ?? '') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`
}
const dateFmt = new Map<string, Intl.DateTimeFormat>()
export function dateOf(ms: number, tz: string): string {
  let f = dateFmt.get(tz)
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone: tz, month: 'short', day: 'numeric' })
    dateFmt.set(tz, f)
  }
  return f.format(ms)
}
/** A local day number, as a date. */
export const onDay = (d: number): string => dateOf(d * DAY + 12 * HOUR, 'UTC')
/** "about 10 am". The clock an owner reads, to the nearest hour: a vomit is rarely timed better than that. */
export function clockOf(ms: number, tz: string): string {
  const h = hourOf(ms + 30 * MIN, tz)
  return `about ${h === 0 ? 'midnight' : h === 12 ? 'noon' : `${h % 12} ${h < 12 ? 'am' : 'pm'}`}`
}
const pron = (k: Known): { she: string; her: string } =>
  k.rec.pet.sex === 'female' ? { she: 'she', her: 'her' } : k.rec.pet.sex === 'male' ? { she: 'he', her: 'his' } : { she: 'they', her: 'their' }

/** Every clue the record supports tonight, strongest reason to look first. `held`: clues shown on an
 *  earlier evening, so one that fades is dropped out loud instead of blinking off. */
export function readClues(k: Known, held: ReadonlySet<string> = new Set()): Clue[] {
  const blind = cannotSeeEating(k)
  return [...blind, ...(blind.length ? [] : noWeight(k)), ...whatWasNew(k), ...newKind(k), ...rightAfter(k, held).map((c) => runFirst(k, c)), ...isItWorking(k), ...dayBefore(k, held).map((c) => runFirst(k, c))]
}

/**
 * While the sign is running high (three or more in the last three days, or a spell out of the ordinary for this
 * pet that began in the last week), an everyday explanation ("eating too fast can do
 * this") would talk an owner out of a call. For those days the clue keeps its counts, gives up its
 * explanation and its test, and says what to do instead. It never speaks for a warning: it only steps back.
 */
function runFirst(k: Known, c: Clue): Clue {
  const type = c.points.sign
  if (type !== 'vomit' && type !== 'diarrhea') return c
  const lately = entries(k, type, k.now - C.spellHours * HOUR).length // each one, not each bout: eight in an evening is a run
  const count = lately >= C.spellBouts ? lately : (oddSpell(k, type)?.spell.bouts.length ?? 0)
  if (count === 0) return c
  const { she } = pron(k)
  const pill = c.points.at.startsWith('drug:') ? k.doses.find((d) => c.points.at.slice(5).split('+')[0] === d.drug)?.label : undefined
  return {
    ...c,
    maybe: 'A run like this can have its own cause, and not the one in this clue.',
    settle: `We counted ${n(count, signWord(type).one, signWord(type).many)} in three days. That matters more than this clue. If ${she} can't keep water down, ${she === 'they' ? 'seem' : 'seems'} weak, or ${she === 'they' ? 'stop' : 'stops'} eating, call your vet now.${pill ? ` Mention ${pill}, and ask before you stop or change it.` : ''}`,
    test: undefined,
    notNow: undefined,
    facts: { ...c.facts, run: count },
  }
}

// ─── 1. What comes right after ────────────────────────────────────────────────────────────────

/** How often a food was there, against how often its share of her meals would put it there. */
interface Tally { on: number; hits: number; expect: number }
interface Bet { key: string; name: string; stake: Stake; hits: number; plays: number; share: number; trail: { at: number; fit: boolean }[]; hourTied: number }
const newBet = (key: string, name: string): Bet => ({ key, name, stake: newStake(), hits: 0, plays: 0, share: 0, trail: [], hourTied: 0 })

type Level = 'form' | 'food' | 'pill'
/** One vomit that came soon after a meal. `first`: the meal was on the log before it, and no bowl was down all day, so
 *  this one can say which food came first. */
interface Soon { at: number; sit: Sitting; late: boolean; first: boolean; pills: Set<string> }
/** Everything read at one width: soon after eating means within this many minutes. */
interface Width {
  minutes: number
  time: Stake
  /** The same bet, less any vomit logged on the same visit as the meal. */
  away: Stake
  soon: Soon[]
  /** How many the clock alone would put this close to a meal, and how many the bet allows for. */
  clock: number
  allowed: number
  sameVisit: number
  trail: Clue['trail']
  forms: Map<string, Bet>
  foods: Map<string, Bet>
  pills: Map<string, Bet>
  /** The food bets once more, held to the larger of two shares: of all her meals, and of the meals at that hour. */
  sameHour: Map<string, Stake>
  tallies: Map<string, Tally>
  /** How long each meal reaches: this width, or up to the next meal if that comes first. */
  reach: Map<Sitting, number>
}
const WIDTH_WORD: Record<number, string> = { 30: 'half an hour', 60: 'an hour', 120: 'two hours' }

/**
 * Two questions, kept apart, because the log can answer the first long before the second.
 *
 * SOON AFTER EATING? Every vomit someone can time is one play: did it land soon after a meal more often than the
 * clock would put it there? A meal typed in because of the vomit still happened, so it counts, but an owner who
 * adds meals that way may be missing others, so for her the clock is given twice the meals she logged. It is asked
 * at three widths, half an hour, an hour and two, with the stake split between them. Some food comes straight back
 * up and some an hour or two later, and nobody knows beforehand which this pet does.
 *
 * THE FOOD, OR JUST EATING? Of those, did the food come first more often than its share of her meals?
 * Only meals typed in BEFORE the vomit count here: one added because of it says which meals get
 * forgotten, not which ones come first. This takes far longer, and until it is settled the clue says so.
 */
function lookAt(k: Known, minutes: number): { width: Width; timed: number; folded: boolean } {
  const wide = minutes * MIN
  const w: Width = {
    minutes, time: newStake(), away: newStake(), soon: [], clock: 0, allowed: 0, sameVisit: 0, trail: [],
    forms: new Map((['dry', 'wet', 'treat'] as Form[]).map((f) => [f, newBet(f, FORM_WORD[f])])), foods: new Map(), pills: new Map(), sameHour: new Map(), tallies: new Map(),
    reach: new Map(k.sittings.map((s, i) => [s, Math.min(wide, (k.sittings[i + 1]?.start ?? Infinity) - s.end)])),
  }
  for (const d of k.doses) if (!d.local && d.taken !== 'none' && !w.pills.has(d.drug)) w.pills.set(d.drug, newBet(d.drug, d.label))
  const givenBefore = (drug: string, t: number): boolean => k.doses.some((d) => d.drug === drug && d.taken !== 'none' && d.at < t && t - d.at <= wide)
  /** What part of her eating has this in it, each meal counting for as long as it reaches. */
  const shareOf = (sits: Sitting[], has: (s: Sitting) => boolean): number => {
    let mine = 0
    let all = 0
    for (const s of sits) { const r = w.reach.get(s) ?? wide; all += r; if (has(s)) mine += r }
    return all > 0 ? mine / all : 0
  }
  let timed = 0
  let lastDay = -1
  let folded = false
  for (const v of k.bouts('vomit')) {
    if (!v.timed) continue
    if (k.day(v.at) === lastDay) { folded = true; continue } // one bad day is one piece of news, however often she was sick in it
    const past = k.sittings.filter((s) => s.start < v.at && s.start >= v.at - C.shareDays * DAY)
    const days = new Set(past.map((s) => k.day(s.start))).size
    if (days < 7) continue
    lastDay = k.day(v.at)
    timed += 1
    const sit = past[past.length - 1]
    const hit = v.at - sit.end <= wide
    const late = hit && (sit.typed >= v.at || v.typed - sit.typed < C.sameSittingMinutes * MIN)
    // What the clock alone would do: the part of the day that is this close to a logged meal. The bet is made against
    // more than that, two ways, and the larger one counts: twice the meals she logged, over the whole day; or the
    // meals she logged, over the hours of the day somebody is about to see a vomit. She is home when she feeds, so a
    // vomit she sees is near a meal more often than a day of 24 hours says.
    const plain = past.reduce((a, s) => a + (w.reach.get(s) ?? 0), 0) / (days * DAY)
    const about = new Set([...past.filter((s) => s.live).map((s) => s.hour), ...k.signs.filter((x) => x.timed && x.at < v.at && x.at >= v.at - C.shareDays * DAY).map((x) => hourOf(x.at, k.rec.tz))]).size
    const fair = Math.min(0.95, plain * Math.max(2, about >= 3 ? 24 / about : 0))
    w.clock += plain
    w.allowed += fair
    w.trail.push({ at: v.at, fit: hit })
    // Meals this close together leave the clock too little to be wrong about.
    if (fair <= C.oftenThere) w.time = play(w.time, fair, hit)
    const visit = hit && v.typed > k.answeredAt && v.typed - sit.typed >= 0 && v.typed - sit.typed <= C.sameVisitMinutes * MIN && v.typed - v.at <= C.sameVisitMinutes * MIN
    if (visit) w.sameVisit += 1
    else if (fair <= C.oftenThere) w.away = play(w.away, fair, hit)
    if (!hit) continue
    const first = !late && !bowlAt(k, v.at)
    w.soon.push({ at: v.at, sit, late, first, pills: new Set([...w.pills.keys()].filter((p) => givenBefore(p, v.at))) })
    const others = past.filter((s) => s !== sit)
    const count = (key: string, has: (s: Sitting) => boolean): void => {
      // This meal counts as one of them, so a food or a pill that is new is not dropped for being rare.
      const share = shareOf(past, has)
      if (share === 0 || share > 0.95) return
      const t = w.tallies.get(key) ?? { on: 0, hits: 0, expect: 0 }
      w.tallies.set(key, { on: t.on + 1, hits: t.hits + (has(sit) ? 1 : 0), expect: t.expect + share })
    }
    // A medicine that goes down with meals is asked the same question: was it given just before the vomit more
    // often than in the same stretch around her other meals? The dose is its own log, so a meal typed in late does not
    // take it out of the count.
    const wait = v.at - sit.end
    for (const p of w.pills.keys()) count(`pill:${p}`, (s) => givenBefore(p, s.end + wait))
    if (!first) continue
    for (const f of w.forms.keys()) count(`form:${f}`, (s) => s.forms.has(f as Form))
    for (const id of new Set([...others, sit].flatMap((s) => [...s.foods]))) count(`food:${id}`, (s) => s.foods.has(id))
    const live = past.filter((s) => s.live && s.start < sit.start)
    if (live.length < C.minSittingsForShare) continue
    const near = live.filter((s) => { const h = Math.abs(s.hour - sit.hour); return Math.min(h, 24 - h) <= 2 })
    const bet = (b: Bet, has: (s: Sitting) => boolean, strict?: string): void => {
      const share = shareOf(live, has)
      if (!onMenu(share)) return
      const fit = has(sit)
      if (strict) {
        const held = Math.max(share, near.length >= 5 ? shareOf(near, has) : 0)
        w.sameHour.set(strict, onMenu(held) ? play(w.sameHour.get(strict) ?? newStake(), held, fit) : w.sameHour.get(strict) ?? newStake())
      }
      b.stake = play(b.stake, share, fit)
      b.plays += 1
      b.share += share
      if (!fit) return
      b.hits += 1
      if (near.length >= 5 && near.filter(has).length / near.length > 0.9) b.hourTied += 1
    }
    for (const [f, b] of w.forms) bet(b, (s) => s.forms.has(f as Form), `form:${f}`)
    for (const s of live) for (const id of s.foods) if (!w.foods.has(id)) w.foods.set(id, newBet(id, k.label.get(id) ?? id))
    for (const [id, b] of w.foods) bet(b, (s) => s.foods.has(id), `food:${id}`)
    for (const [id, b] of w.pills) bet(b, (s) => givenBefore(id, s.end + wait))
  }
  return { width: w, timed, folded }
}

/** The bowl that was down at this hour, if one was. */
const bowlAt = (k: Known, t: number): ClueBowl | undefined => k.bowls.find((b) => b.from <= t && (b.to === null || b.to >= t))

/**
 * Everything one width has to say against "her meals have nothing to do with it". Soon after a meal or not is the first
 * bet; which meal it was is a second one, placed after it, so the two multiply. Half the stake sits the second one out,
 * so a pet who is sick after any food loses at most half by it. This is what finds food that comes back an hour or two
 * later: by then most of the day is "soon after a meal", the clock can say nothing, and the food still can.
 * The hour has to be ruled out here, because a cat who is only seen in the mornings is only seen after breakfast.
 */
const linkOf = (w: Width): number => {
  const level = (kind: string): number => { const xs = [...w.sameHour].filter(([id]) => id.startsWith(kind)).map(([, x]) => worth(x)); return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 1 }
  return (worth(w.time) * (1 + (level('form:') + level('food:')) / 2)) / 2
}

export function rightAfter(k: Known, held: ReadonlySet<string> = new Set()): Clue[] {
  const looks = C.widths.map((m) => lookAt(k, m))
  const byClock = looks.reduce((a, l) => a + worth(l.width.time), 0) / looks.length
  const stake = looks.reduce((a, l) => a + linkOf(l.width), 0) / looks.length
  const { width: w, timed, folded } = looks.reduce((a, b) => (linkOf(b.width) > linkOf(a.width) ? b : a)) // the narrowest of equals
  const { soon, forms, foods, pills, tallies } = w
  const last = soon[soon.length - 1]
  const key = 'right_after'
  // Three of them, in three separate spells or three separate weeks: a bug that sends every meal back up for two
  // days is one piece of news, not two.
  const spells = soon.filter((x, i) => i === 0 || k.day(x.at) - k.day(soon[i - 1].at) > C.clearDays).length
  const apart = spells >= 3 || new Set(soon.map((x) => Math.floor((x.at - soon[0].at) / (7 * DAY)))).size >= C.longWeeks
  if (!last || soon.length < 3 || !(stake >= C.showAt || (held.has(key) && stake > C.dropAt)) || !apart || k.now - last.at > C.restDays * DAY) return []

  const { name } = k.rec.pet
  const { her, she } = pron(k)
  const them_ = them(k)
  const within_ = WIDTH_WORD[w.minutes]
  const fast = w.minutes === C.soonMinutes
  const lead = `${soon.length} of the ${timed} vomits we could time came within ${within_} of eating. By the clock alone it would be ${usually(w.clock)}.${folded ? ' We count one a day.' : ''}`
  // This week's on their own, for the list she reads from when she rings: they are why she is ringing, and they may not be
  // the kind this clue is about.
  const week = w.trail.filter((t) => k.today - k.day(t.at) < 7)
  const facts = { week: week.length, weekSoon: week.filter((t) => t.fit).length, soon: soon.length, timed, minutes: w.minutes, clock: round(w.clock), stake: round(stake), sameVisit: w.sameVisit, found: k.bouts('vomit').filter((v) => !v.timed).length, away: round(worth(w.away)) }

  // Seen, or found? Logged on the same visit as the meal, the two look the same here. So when the clue rests on those,
  // the question comes before the clue, whoever the owner is, until it is answered. Not once the food is settled:
  // finding a mess at mealtimes happens after any food alike.
  const byFood = 0.5 * mean(forms) + 0.5 * mean(foods)
  if (w.sameVisit > soon.length / 2 && worth(w.away) < C.showAt && byFood < C.firmAt) return [{
    key, kind: 'right_after', title: 'Did you see these come up, or find them?', strength: 'early', trail: [],
    says: `${lead} But ${w.sameVisit === soon.length ? 'all of them' : `${w.sameVisit} of those`} were logged within ten minutes of the meal.`,
    maybe: `You may have found them when you came to feed ${them_}. Then they say nothing about the food.`,
    settle: `Tap "I saw them all", or tap "I found some" and change those entries to "Found it". Until you do, we won't guess.`,
    points: { sign: 'vomit', at: 'any', way: 'seen_or_found' }, facts,
  }]

  // Which food or medicine, if one was there nearly every time. The kind of food first; the exact food only
  // when it explains the vomits clearly better than its kind does.
  const givenBefore = (drug: string, t: number): boolean => k.doses.some((d) => d.drug === drug && d.taken !== 'none' && d.at < t && t - d.at <= w.minutes * MIN)
  const now = k.sittings.filter((s) => s.start >= k.now - C.shareDays * DAY)
  const has = (level: Level, id: string) => (s: Sitting): boolean => (level === 'form' ? s.forms.has(id as Form) : level === 'food' ? s.foods.has(id) : givenBefore(id, s.end + w.minutes * MIN))
  const still = (level: Level, id: string): boolean => now.length === 0 || onMenu(Math.min(0.95, now.filter(has(level, id)).length / now.length))
  const pick = (m: Map<string, Bet>, level: Level): { bet: Bet; count: number; on: number; share: number } | undefined =>
    [...m].flatMap(([id, bet]) => {
      const t = tallies.get(`${level}:${id}`)
      return t && still(level, id) ? [{ bet, count: t.hits, on: t.on, share: t.expect / t.on }] : []
    })
      .filter((x) => x.count >= 3 && x.count / x.on >= C.nearlyAlways && atLeastOf(x.count, x.on, x.share) <= C.nameAt)
      .sort((x, y) => worth(y.bet.stake) - worth(x.bet.stake) || y.count - x.count)[0]
  const form = pick(forms, 'form')
  const food = pick(foods, 'food')
  const pill = pick(pills, 'pill')
  const top = food && (!form || worth(food.bet.stake) > 3 * worth(form.bet.stake)) ? { ...food, exact: true } : form ? { ...form, exact: false } : null
  const usable = soon.filter((x) => x.first).length
  const after = soon.filter((x) => x.late).length
  // A bowl that is always down hides what she ate last. While one is, no food is named for certain and none is taken away.
  const bowl = bowlAt(k, k.now)
  const bowlThen = soon.filter((x) => bowlAt(k, x.at)).length
  const bowlLine = bowl ? ` ${cap(bowl.label)} is down all day too, so we can't tell what ${she} ate last.` : ''
  const loggedFirst = usable === soon.length ? '' : bowlThen > 0 ? ` A bowl was down all day for ${bowlThen} of those, so ${usable} can show which food came first.` : ` The meal was logged first for ${usable} of those.`
  // The running score is about what the title names: each vomit we could time since the food or the pill came in, and
  // whether it came soon after that one.
  const scoreOf = (hits: (x: Soon) => boolean, from: number): Clue['trail'] => {
    const by = new Map(soon.map((x) => [x.at, x]))
    return w.trail.filter((t) => t.at >= from).flatMap((t) => { const x = by.get(t.at); return x && !x.first ? [] : [{ at: t.at, fit: x !== undefined && hits(x) }] })
  }
  // A medicine that went down just before nearly all of them. It is named alone when it explains them clearly
  // better than the food does. When both were there nearly every time the log can't tell them apart, so the clue
  // names both and offers no food test: taking a food away for nothing would hide a medicine nobody asked about.
  if (pill) {
    const what = pill.bet.name
    const alone = !top || worth(pill.bet.stake) > 3 * worth(top.bet.stake)
    const of = (x: { count: number; on: number }): string => (x.count === x.on ? `all ${x.count}` : `${x.count} of ${x.on}`)
    const began = k.doses.find((d) => d.drug === pill.bet.key && d.taken !== 'none')?.at ?? 0
    return [{
      key, kind: 'right_after', title: alone ? `Sick soon after ${what}` : `Sick soon after ${top.bet.name} or ${what}`, strength: 'early', trail: scoreOf((x) => x.pills.has(pill.bet.key), began),
      says: `${lead}${alone ? '' : loggedFirst} ${what} was given up to ${within_} before ${of(pill)} of them${pill.on < soon.length ? ' since it started' : ''}. ${alone ? `${cap(inTen(pill.share))} of ${her} meals come with it.` : `${cap(top.bet.name)} came before ${of(top)}.`}`,
      maybe: alone ? `It goes down with a meal, so it could be the meal${fast ? ' or eating fast' : ''}, and not ${what}.` : `They go down together, so we can't tell which one it is.${fast ? ' It could also be eating fast.' : ''}`,
      settle: `Tell your vet about this now. Ask before you stop or change ${what}. Log each dose and each meal as you give it, so we can see if it keeps happening.`,
      points: { sign: 'vomit', at: `drug:${pill.bet.key}${alone ? '' : `+${top.exact ? 'food' : 'form'}:${top.bet.key}`}`, way: 'comes_first' },
      facts: { ...facts, count: pill.count, on: pill.on, share: round(pill.share), loggedAfter: after },
    }]
  }
  const withPill = [...pills.values()].map((b) => ({ b, c: soon.filter((x) => x.pills.has(b.key)).length })).filter((x) => x.c >= 2 && x.c >= C.most * soon.length).sort((x, y) => y.c - x.c)[0]
  const alsoPill = withPill ? ` ${withPill.b.name} was given just before ${withPill.c} of them, so ask your vet about that too.` : ''
  // Most of the lately timed ones did not come after eating. The habit is still true and no longer the story, so the
  // title says so, the card sends that to the vet, and nothing about the food is firm or put to a test meanwhile.
  const recent = k.bouts('vomit').filter((b) => k.now - b.at <= C.newAfterDays * DAY)
  const fits = recent.filter((b) => soon.some((x) => x.at === b.at)).length
  const elsewhere = recent.filter((b) => b.timed).length - fits
  const changed = elsewhere >= C.spellBouts && elsewhere > fits && !bowlAt(k, k.now)
  const lately = changed ? `Of the ${n(recent.length, 'vomit')} in the last three weeks, ${fits === 0 ? 'none' : fits} came soon after eating${recent.length > fits + elsewhere ? `, ${elsewhere} did not, and ${recent.length - fits - elsewhere} ${recent.length - fits - elsewhere === 1 ? 'was' : 'were'} found` : ` and ${elsewhere} did not`}. This clue doesn't explain those.` : ''
  const ask = 'Tell your vet it has changed. When the next one comes, log what came up: food, foam or yellow liquid. If you see blood, or meals are being left, call now.'
  if (!top) {
    // "Soon after eating" with no food in it is a claim about the clock, so the clock has to carry it alone.
    if (byClock < (held.has(key) ? C.dropAt : C.showAt)) return []
    const each = [...forms.keys()].map((f) => ({ f: f as Form, c: soon.filter((x) => x.sit.forms.has(f as Form)).length })).filter((x) => x.c > 0).sort((x, y) => y.c - x.c)
    const lead1 = each[0]
    const usual = lead1 ? k.sittings.filter((s) => s.start >= soon[0].at - C.shareDays * DAY) : []
    const share1 = lead1 ? usual.filter((s) => s.forms.has(lead1.f)).length / Math.max(1, usual.length) : 0
    const tally = bowlLine ? bowlLine : usable < 3 ? (bowlThen > 0 ? loggedFirst : ` The meal was logged after the vomit for ${after} of those, so they can't show which food it is.`) : !lead1 ? '' : lead1.c === soon.length ? ` All ${soon.length} came after ${FORM_WORD[lead1.f]}, but so ${share1 >= 0.5 ? 'do' : 'does'} ${inTen(share1)} of ${her} meals, so we can't blame it yet.` : ` ${cap(listOf(each.map((x) => `${FORM_WORD[x.f]} came first ${n(x.c, 'time')}`)))}.`
    return [{
      key, kind: 'right_after', title: changed ? 'Sick soon after eating, and at other times now' : 'Sick soon after eating', strength: 'early', trail: w.trail,
      says: `${lead}${tally}`,
      maybe: changed ? lately : `${fast ? 'Eating too fast can do this. So can trouble in the food pipe, where food slides back up with no heaving.' : 'It could be something in the food, or how much goes down at once.'}${alsoPill}`,
      settle: changed ? ask : fast ? 'Film the next one, or note whether there was heaving and whether the food looked chewed. That tells your vet which of the two it is.' : 'Film the next one, or note whether there was heaving and what came up: food, foam or yellow liquid. That tells your vet a lot.',
      points: { sign: 'vomit', at: 'any', way: 'comes_first' }, facts: { ...facts, loggedAfter: after, changed: changed ? 1 : 0 },
    }]
  }
  const { bet, count, on, exact, share } = top
  const part = 0.5 / (exact ? foods.size : forms.size)
  const contrast = bet.plays ? part * worth(bet.stake) : 0
  const settled = contrast >= 1 && byFood >= C.firmAt && !bowl && !changed
  const more = Math.min(12, hitsTo(bet.stake, Math.max(share, 0.05), C.firmAt, part))
  const mine = (s: Sitting): boolean => (exact ? s.foods.has(bet.key) : s.forms.has(bet.key as Form))
  // Pace of the vomits this food explains, over the last eight weeks it was on the menu.
  const mineNow = soon.filter((x) => mine(x.sit) && k.now - x.at <= C.longDays * DAY)
  const eaten = k.sittings.filter((s) => mine(s) && k.now - s.start <= C.longDays * DAY)
  const weeksOn = eaten.length ? Math.max(1, (k.now - eaten[0].start) / (7 * DAY)) : 0
  const weeks = weeksOn > 0 && mineNow.length >= 3 ? Math.max(C.testWeeks[0], Math.ceil(C.testExpects / (mineNow.length / weeksOn))) : Infinity
  const likely = !bowl && (settled || atLeastOf(count, on, share) <= C.testAt)
  // A vomit of another kind can land near a meal by luck. If two of those are likely while the food is away, the test
  // would clear a food that does it, so it is not offered.
  const rest = w.trail.filter((t) => !t.fit && k.now - t.at <= C.longDays * DAY).length
  const near = Math.min(0.9, w.allowed / Math.max(1, timed))
  const stray = weeks < Infinity ? (rest / (1 - near)) * near * (weeks / Math.max(1, Math.min(C.longDays * DAY, k.now - k.sittings[0].start) / (7 * DAY))) : 0
  const hold = holdFood(k)
  const fair = weeks <= C.testWeeks[1] && !withPill && likely && !changed && atLeast(2, stray) <= C.testClears
  const test = fair && !hold ? `Ask your vet about ${weeks} weeks without ${bet.name}, what to feed instead, and weighing ${them_}. Change nothing else. Count only vomits you see within ${within_} of a meal: expect about ${C.testExpects} if it isn't the food. None points at the food, one is no answer, more points elsewhere. If ${she} ${she === 'they' ? 'eat' : 'eats'} less, call that day.` : undefined
  // A brand's dry food that is nearly all the dry food she gets can't be told apart from dry food of any kind.
  const kin = exact ? (['dry', 'wet', 'treat'] as Form[]).find((f) => eaten.length > 0 && eaten.every((s) => s.forms.has(f))) : undefined
  const alike = kin ? k.sittings.filter((s) => s.forms.has(kin) && k.now - s.start <= C.longDays * DAY).length : 0
  const only = kin && eaten.length >= C.nearlyAlways * alike ? ` It is nearly all the ${FORM_WORD[kin]} ${she} ${she === 'they' ? 'get' : 'gets'}, so it could be any ${FORM_WORD[kin]}.` : ''
  const those = usable < soon.length ? 'them' : 'those'
  const what = on < usable ? `${bet.name} ${/[^s]s$/.test(bet.name) ? 'were' : 'was'} on the menu for ${on} of ${those}, and ${count === on ? `all ${count}` : count} came after it` : `${count === on ? `all ${count}` : `${count} of ${usable < soon.length ? `those ${on}` : `the ${on}`}`} came after ${bet.name}`
  const hourly = bet.hits > 0 && bet.hourTied >= C.nearlyAlways * bet.hits
  const how = fast ? `how fast ${name} eats it` : `how much of it ${name} eats at once`
  const began = k.sittings.find(mine)?.start ?? 0
  return [{
    key, kind: 'right_after', title: changed ? `Sick soon after ${likely ? bet.name : 'eating'}, and at other times now` : likely ? `Sick soon after ${bet.name}` : `Sick soon after eating, mostly ${bet.name} so far`, strength: settled ? 'firm' : 'early', trail: scoreOf((x) => mine(x.sit), began),
    says: `${lead}${loggedFirst} ${cap(what)}.${bowlLine}`,
    maybe: changed ? lately : settled
      ? (hourly ? `At that hour it is nearly always ${bet.name}, so it could be the hour and not the food.` : `It could be ${how}, or one thing in it, and not ${bet.name} as such.`) + only + alsoPill
      : `${share >= 0.3 ? `${cap(inTen(share))} of ${her} meals ${exact ? 'include it' : `are ${bet.name}`} anyway, so it could be ${fast ? 'eating fast' : 'eating at all'} and not the food.` : `It could be ${how}, or the hour it is given.`}${only}${alsoPill}`,
    settle: changed ? ask : settled ? `It is ${bet.name} more than its share of ${her} meals, and it has kept coming true. Show this to your vet.`
      : `Log each meal as you put it down, before anything happens. ${cap(n(more, 'more time'))} like this would make ${bet.name} stand out${hourly ? ', though it could still be the hour' : ''}. ${after > 0 ? `${after} so far had the food logged afterwards, which can't show that. ` : ''}If they start to follow other food, we will say so.`,
    ...(test ? { test } : fair && hold ? { notNow: hold } : {}),
    points: { sign: 'vomit', at: exact ? `food:${bet.key}` : `form:${bet.key}`, way: 'comes_first' },
    facts: { ...facts, count, on, hits: bet.hits, plays: bet.plays, share: round(share), contrast: round(contrast), loggedAfter: after, toFirm: more, hourTied: bet.hourTied, stray: round(stray), testWeeks: weeks === Infinity ? -1 : weeks, changed: changed ? 1 : 0 },
  }]
}

/** The last year of weights. A lone reading that is out by the pounds and kilos step from the ones on both sides of
 *  it is left out. */
export function weightsKept(k: Known): ClueWeight[] {
  const year = k.weights.filter((w) => k.now - w.at <= WEIGHT_RULES.windowDays * DAY)
  return year.filter((w, i) => !(i > 0 && i < year.length - 1 && unitSlip(w.kg, year[i - 1].kg) && unitSlip(w.kg, year[i + 1].kg) && w.kg > year[i - 1].kg === w.kg > year[i + 1].kg))
}

/** Down from the highest of them by the live weight warning's first line (WEIGHT_RULES), or null. */
export function weightDown(k: Known): { last: ClueWeight; top: ClueWeight; before: ClueWeight } | null {
  const all = weightsKept(k)
  const last = all[all.length - 1]
  const before = all.filter((w) => last && k.day(w.at) < k.day(last.at))
  if (!last || before.length === 0) return null
  const top = before.reduce((a, b) => (b.kg >= a.kg ? b : a))
  return (top.kg - last.kg) / top.kg >= WEIGHT_RULES.softLossFrac ? { last, top, before: before[before.length - 1] } : null
}

/** One weight is about 2.2 times the other: a number typed in under the wrong unit looks just like this. */
export const unitSlip = (a: number, b: number): boolean => Math.abs(Math.max(a, b) / Math.min(a, b) / 2.20462 - 1) <= 0.1

/** The meals rated in the last two weeks, and how many of those were not mostly eaten. */
function ratedLately(k: Known): { rated: number; left: number; refused: number } {
  const rated = k.feeds.filter((f) => isMeal(f) && f.rating !== null && k.today - k.day(f.at) < C.eatingWarningDays)
  const left = rated.filter((f) => f.rating === 'refused' || f.rating === 'picked' || f.rating === 'some').length
  return { rated: rated.length, left, refused: rated.filter((f) => f.rating === 'refused').length }
}

/** In the last two weeks a meal was turned down, or at least half of those rated were not mostly eaten. Any hint is
 *  enough here, because all it does is hold something back. Saying it to an owner takes more: see `isItWorking`. */
function leavingFood(k: Known): boolean {
  const { rated, left, refused } = ratedLately(k)
  return refused > 0 || (rated > 0 && left >= C.most * rated)
}

/**
 * Taking a food away is for a pet who can spare it. A vet does not start step by step food tests in one who is
 * losing weight or off her food, so the clue asks about that first. A loss stops holding it back once a weight from
 * the last four weeks is no lower than the one before it, give or take what the shipped weight rules call noise.
 */
function holdFood(k: Known): string | null {
  const { name } = k.rec.pet
  if (leavingFood(k)) return `${name} has been leaving food, so now is not the time to take one away. Ask your vet about that first.`
  const down = weightDown(k)
  if (!down || unitSlip(down.last.kg, down.top.kg)) return null
  const fresh = k.today - k.day(down.last.at) <= C.shareDays
  if (fresh && down.last.kg >= down.before.kg - Math.min(WEIGHT_RULES.noiseFrac * down.before.kg, WEIGHT_RULES.noiseKg)) return null
  return `${name}'s weight is down, so now is not the time to take a food away. ${fresh ? '' : `Weigh ${them(k)} first. `}Ask your vet about the weight, then about a food test.`
}

/** Nothing to learn from a food that is always there or never there. */
const onMenu = (share: number): boolean => share >= 0.02 && share <= 0.95

const mean = (m: Map<string, Bet>): number => (m.size ? [...m.values()].reduce((a, b) => a + worth(b.stake), 0) / m.size : 0)

function lastSitting(sits: Sitting[], at: number): Sitting | null {
  let lo = 0
  let hi = sits.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (sits[mid].start < at) lo = mid + 1
    else hi = mid
  }
  return lo > 0 ? sits[lo - 1] : null
}

// ─── 2. The day before a bad day ──────────────────────────────────────────────────────────────

/**
 * What tends to be on the page the day before a bad spell starts, and is not on an ordinary day. For
 * things that come and go (a chew, a scrap, a missed pill, a poor appetite). A thing that is there for
 * weeks at a time belongs to "is it working".
 */
type DayBet = Bet & { block: number; /** Bad spells with it again in the day and a half AFTER they began. */ after: number; /** Hits that fell where that day of the week nearly always has it. */ dayTied: number; weekdays: number[] }

export function dayBefore(k: Known, held: ReadonlySet<string> = new Set()): Clue[] {
  const out: Clue[] = []
  const back = C.beforeHours * HOUR
  const marks = occasional(k)
  for (const type of ['vomit', 'diarrhea', 'itch', 'scratch', 'skin_reaction', 'cough']) {
    const starts = spellStarts(k, type)
    if (starts.length < 3) continue
    const covered = k.covered(type)
    const bets = new Map<string, DayBet>()
    for (const v of starts) {
      const d = k.day(v.at)
      for (const m of marks) {
        if (m.key === `sign:${type}`) continue
        const inWindow = (t: number): Mark['at'][number] | undefined => m.at.find((e) => e.at < t && e.at >= t - back && e.typed < t)
        // How often is it there on an ordinary day: the same span of hours, ending at the same time,
        // on every other logged day of the last eight weeks.
        let days = 0
        let with_ = 0
        let sameDays = 0
        let sameWith = 0
        for (let q = 2; q <= 56; q += 1) {
          if (!covered.has(d - q) || !covered.has(d - q - 1)) continue
          const t = v.at - q * DAY
          if (t - back < m.since) break
          const on = inWindow(t) !== undefined
          days += 1
          if (on) with_ += 1
          if (q % 7 !== 0) continue
          sameDays += 1
          if (on) sameWith += 1
        }
        if (days < 20) continue
        const hit = inWindow(v.at)
        // The bad day counts as one of the days. If it is like the rest, each of them is equally likely to be the
        // one with the thing on it, so this share is exactly fair however few days there are, and a rare thing
        // that shows up on a bad day is not thrown away for being rare.
        const share = (with_ + (hit ? 1 : 0)) / (days + 1)
        if (share === 0 || share > C.oftenThere) continue
        const b = bets.get(m.key) ?? { ...newBet(m.key, m.name), block: -1, after: 0, dayTied: 0, weekdays: [] }
        if (hit && hit.block === b.block) continue // one stretch of a food can only count once
        b.stake = play(b.stake, share, hit !== undefined)
        b.plays += 1
        b.share += share
        b.trail.push({ at: v.at, fit: hit !== undefined })
        if (m.at.some((e) => e.at > v.at && e.at <= v.at + back)) b.after += 1
        if (hit) {
          b.hits += 1
          b.block = hit.block
          b.weekdays.push(k.day(hit.at) % 7)
          if (sameDays >= 4 && sameWith / sameDays > C.oftenThere) b.dayTied += 1
        }
        bets.set(m.key, b)
      }
    }
    if (bets.size === 0) continue
    const total = [...bets.values()].reduce((a, b) => a + worth(b.stake), 0) / bets.size
    const top = [...bets.values()].sort((a, b) => worth(b.stake) - worth(a.stake))[0]
    const key = `day_before:${type}:${top.key}`
    if (!(total >= C.showManyAt || (held.has(key) && total > C.dropAt)) || top.hits < 3 || k.now - top.trail[top.trail.length - 1].at > C.restDays * DAY) continue
    const w = signWord(type)
    const share = top.share / top.plays
    const sign = top.key.startsWith('sign:') || top.key === 'left_food'
    const more = hitsTo(top.stake, share, C.firmAt, 1 / bets.size)
    const miss = missesTo(top.stake, share, C.dropAt, 1 / bets.size)
    const firm = total >= C.firmAt
    const { she } = pron(k)
    const says = `${k.rec.pet.name} had ${n(top.plays, 'bad spell')} of ${w.is} we could check. ${top.hits === top.plays ? 'All of them' : `${top.hits} of them`} started within a day and a half of ${top.name}. On an ordinary day that is there ${oneIn(share)}.`
    const base = { key, kind: 'day_before' as const, trail: top.trail }
    const facts = { hits: top.hits, plays: top.plays, share: round(share), stake: round(total), looked: bets.size, toFirm: more, toDrop: miss, after: top.after, dayTied: top.dayTied }
    // Two ways a food lines up with bad days and is innocent, both of them readable in the log. It is given again
    // once she is sick, as plain chicken is: then it may be given because she seems off. Or it has its own day of
    // the week: then the whole of that day is the suspect. Neither is ever firm, because more of the same can't
    // tell them apart.
    if (top.key.startsWith('food:') && top.after >= 2 && atLeastOf(top.after, top.plays, share) <= C.testAt) {
      out.push({
        ...base, title: `${cap(top.name)} around bad days`, strength: 'early',
        says: `${says} You also gave it just after ${n(top.after, 'of them', 'of them')} began.`,
        maybe: `You may give it because ${she} already ${she === 'they' ? 'seem' : 'seems'} off. Then it comes with the bad day and does not cause it.`,
        settle: `Next time you give it, add a note saying why. If ${she} already seemed off, write down what you saw. That first sign tells your vet more than the food does.`,
        points: { sign: type, at: top.key, way: 'goes_with' }, facts,
      })
      continue
    }
    // An extra can be left out for three weeks and cost her nothing. Her own food, a pill or a poor appetite is not a thing
    // to try out, whatever day it falls on.
    const own = ownDay(k, marks.find((m) => m.key === top.key))
    const day = top.dayTied > C.most * top.hits ? WEEKDAYS[mostOf(top.weekdays)] : own === null ? null : WEEKDAYS[own]
    const extra = top.key.startsWith('food:') && k.feeds.every((f) => `food:${f.food}` !== top.key || (f.form !== 'dry' && f.form !== 'wet'))
    if (day && extra) {
      out.push({
        ...base, title: `${cap(top.name)} or the day itself, then ${w.is}`, strength: 'early', says,
        maybe: `It is mostly there on a ${day}. So it could be anything else about that day, or that you are home to notice.`,
        settle: `Ask your vet about leaving ${top.name} out for the next three ${day}s, and log each day after. If the ${w.is} still comes as often, look at the day and not at ${top.name}.`,
        points: { sign: type, at: top.key, way: 'goes_with' }, facts,
      })
      continue
    }
    const log = top.key === 'left_food' ? 'Rate every meal, on good days too' : top.key.startsWith('missed:') ? 'Log every dose, given or missed' : `Log ${top.name} every time, on good days too`
    const onThatDay = day ? ` It is mostly there on a ${day}, so it could be something else about that day.` : ''
    out.push({
      ...base, title: sign ? `${cap(top.name)} often comes the day before` : `${cap(top.name)}, then ${w.is}`, strength: firm && !day ? 'firm' : 'early', says,
      maybe: (top.key === 'left_food' ? `Leaving food may be the start of the bad day and not its cause. If ${she} ${she === 'they' ? 'leave' : 'leaves'} most of it for a full day, call your vet and don't wait to see.` : sign ? `Both may come from one thing we can't see, like something ${she} got into. That still makes it an early sign to watch for.` : top.key.startsWith('missed:') ? `The dose may have been missed because ${she} already felt off. We compared ${n(bets.size, 'thing')} to find this one.` : `Something that goes with ${top.name} could be the real reason, or you may give it when ${she} already ${she === 'they' ? 'seem' : 'seems'} off. We compared ${n(bets.size, 'thing')} to find this one.`) + onThatDay,
      settle: day ? `${log}, and note what else happens on a ${day}. If they start to come apart, we can tell which it is.` : firm ? 'This has kept coming true. Show it to your vet.' : `${log}. ${cap(n(more, 'more bad spell'))} like this would make it stand out from luck. If ${miss === 1 ? 'the next one starts' : `the next ${miss} start`} without it, we will drop it.`,
      points: { sign: type, at: top.key, way: day ? 'goes_with' : 'comes_first' },
      facts,
    })
  }
  return out
}

const WEEKDAYS = ['Thursday', 'Friday', 'Saturday', 'Sunday', 'Monday', 'Tuesday', 'Wednesday'] // day 0 is a Thursday
const mostOf = (xs: readonly number[]): number => [...xs].sort((a, b) => xs.filter((x) => x === b).length - xs.filter((x) => x === a).length)[0]

/** The day of the week a thing keeps to, when most of the days it was logged on in the last eight weeks are that day.
 *  Read from the thing itself, so a thing that only began a month ago is not waited on for eight weeks of history. */
function ownDay(k: Known, m: Mark | undefined): number | null {
  const days = [...new Set((m?.at ?? []).map((e) => k.day(e.at)))].filter((d) => d > k.today - 56).map((d) => d % 7)
  const most = mostOf(days)
  const on = days.filter((d) => d === most).length
  return on > C.oftenThere * days.length && 7 * atLeastOf(on, days.length, 1 / 7) <= C.testAt ? most : null
}

interface Mark { key: string; name: string; since: number; at: { at: number; typed: number; block: number }[] }

/** Things in the log that come and go. A thing that mostly runs for more than five days is not one. */
function occasional(k: Known): Mark[] {
  const raw = new Map<string, { name: string; at: { at: number; typed: number }[] }>()
  const add = (key: string, name: string, at: number, typed: number): void => {
    const r = raw.get(key) ?? { name, at: [] }
    r.at.push({ at, typed })
    raw.set(key, r)
  }
  for (const f of k.feeds) {
    if (f.rating === 'refused' || f.rating === 'picked' || f.rating === 'some') add('left_food', 'leaving food', f.at, f.typed)
    if (f.rating !== 'refused') add(`food:${f.food}`, f.label, f.at, f.typed)
  }
  for (const d of k.doses) if (d.taken === 'none') add(`missed:${d.drug}`, `a missed ${d.label}`, d.at, d.typed)
  for (const s of k.signs) add(`sign:${s.type}`, signWord(s.type).is, s.at, s.typed)
  const since = k.feeds[0]?.at ?? k.now
  const out: Mark[] = []
  for (const [key, r] of raw) {
    const at: Mark['at'] = []
    let block = 0
    let blockFrom = -1
    let last = -1
    let long = 0
    for (const e of r.at.sort((a, b) => a.at - b.at)) {
      const d = k.day(e.at)
      if (last < 0 || d - last > 2) {
        block += 1
        blockFrom = d
      } else if (d - blockFrom >= 5) long += 1
      last = d
      at.push({ ...e, block })
    }
    if (block >= 3 && long / at.length <= 0.3) out.push({ key, name: r.name, since, at })
  }
  return out
}

/** The first bout after `clearDays` logged days without the sign. */
function spellStarts(k: Known, type: string): ClueSign[] {
  const bouts = k.bouts(type)
  const covered = k.covered(type)
  const days = new Set(bouts.map((b) => k.day(b.at)))
  const out: ClueSign[] = []
  let lastDay = -99
  for (const b of bouts) {
    const d = k.day(b.at)
    if (d === lastDay) continue
    let clear = b.timed
    for (let q = 1; q <= C.clearDays; q += 1) if (days.has(d - q) || !covered.has(d - q)) clear = false
    if (clear) out.push(b)
    lastDay = d
  }
  return out
}

// ─── 3. Is it working ─────────────────────────────────────────────────────────────────────────

interface Run { from: number; /** The last day that counts as on it. */ to: number; /** The hour the first dose went in. */ at: number; /** The day of the last dose. */ last: number; doses: ClueDose[]; open: boolean; /** Days from one dose to the next, when they keep an even distance. */ every: number }

/**
 * A drug's stretches of days, from the doses; from the course dates when no dose was logged. A tablet given once a week
 * is one treatment and not four a month: doses that keep an even distance may be twice that far apart. Until they show
 * one (it takes three), or when they are far apart and uneven, a course written down holds them together for as long as
 * it takes to get to its first look.
 */
export function runsOf(k: Known, drug: string): Run[] {
  const doses = k.doses.filter((d) => d.drug === drug)
  const written = k.courses.filter((c) => c.drug === drug).map((c) => ({ at: c.from, from: k.day(c.from), to: c.to === null ? Infinity : k.day(c.to), open: c.to === null || c.to > k.now }))
  // Days with nothing logged at all are not days without a dose: an owner who logs in bursts has not stopped it.
  const logged = k.covered('')
  const gone = (from: number, to: number): number => { let c = 1; for (let d = from + 1; d < to; d += 1) if (logged.has(d)) c += 1; return c }
  const given = [...new Set(doses.filter((d) => d.taken !== 'none').map((d) => k.day(d.at)))]
  const steps = given.slice(1).map((d, i) => d - given[i]).sort((a, b) => a - b)
  const usual = steps.length >= 2 ? steps[Math.floor((steps.length - 1) / 2)] : null
  // A day either side still keeps a rhythm, once the doses are three days apart or more. One to three days is no rhythm.
  const slack = (x: number): number => (x > 2 ? Math.max(1, x / 7) : 0)
  const even = usual !== null && steps.filter((x) => Math.abs(x - usual) <= slack(usual)).length > C.oftenThere * steps.length ? usual : 0
  const sparse = usual === null || usual > C.runGapDays
  const heldBy = (from: number, to: number): boolean => sparse && written.some((c) => c.from <= from && c.to >= to)
  const mayPass = (from: number, to: number): number => Math.max(C.runGapDays, C.twice * even, heldBy(from, to) ? C.lookDays[0] : 0)
  const runs: Run[] = []
  for (const d of doses) {
    if (d.taken === 'none') continue
    const day = k.day(d.at)
    const r = runs[runs.length - 1]
    if (r && gone(r.last, day) <= mayPass(r.last, day)) r.last = day
    else runs.push({ from: day, to: day, at: d.at, last: day, doses: [], open: false, every: even })
  }
  for (const r of runs) {
    r.doses = doses.filter((d) => k.day(d.at) >= r.from && k.day(d.at) <= r.last)
    r.open = gone(r.last, k.today) < mayPass(r.last, k.today)
    // It counts as on it until the next one is due, or to the end of a course whose doses are far apart.
    const until = heldBy(r.last, k.today) && r.open ? k.today : Math.max(0, ...written.filter((c) => sparse && c.from <= r.last && c.to >= r.last && c.to < Infinity).map((c) => c.to))
    r.to = Math.min(k.today, Math.max(r.last + Math.max(0, even - 1), until))
  }
  if (runs.length === 0) for (const c of written) { const to = c.open ? k.today : c.to; runs.push({ from: c.from, at: c.at, to, last: to, doses: [], open: c.open || gone(to, k.today) < C.runGapDays, every: 0 }) }
  return runs
}

/** The last set day that has passed for this treatment, or null before the first. */
function lookDay(runs: Run[], today: number): { day: number; next: number | null } {
  const days: number[] = []
  for (const r of runs) {
    for (const x of C.lookDays) if (r.open || r.to >= r.from + x - 1) days.push(r.from + x - 1)
    if (!r.open && r.to - r.from < C.lookDays[0] - 1) days.push(r.to + C.runGapDays) // a short course is judged when it ends
    if (!r.open) days.push(r.to + C.lookAfterDays)
  }
  days.sort((a, b) => a - b)
  const past = days.filter((d) => d <= today)
  return { day: past.length ? past[past.length - 1] : -1, next: days.find((d) => d > today) ?? null }
}

interface Line { sign: string; way: 'more' | 'fewer' | 'same' | 'cannot_tell'; on: number; onDays: number; off: number; offDays: number; ratio: number; slide: number; /** Days on it with a dose logged. */ dosed: number; /** Other medicines whose days were left out of the days off it. */ apart: string[]; /** The last day these counts take in. */ upTo: number; /** The ones in neither count. */ left: Left; sideEffect?: boolean; why?: Why }
/** Bouts in the log that are in neither count, by the reason. An owner who checks her log has to find every one of them. */
type Left = Record<'long' | 'before' | 'single' | 'bare' | 'early', number>
/** What stops a gap from being the medicine's doing. Each has its own words. */
type Why = { is: 'logged_more' | 'logged_less' | 'eased_first' | 'stayed_low' | 'no_better' | 'more_so_far' } | { is: 'came_first'; because: string } | { is: 'together'; with: string[] }
  | { is: 'some_back'; since: number; days: number; usual: number } | { is: 'picking_up'; was: 'fewer' | 'same'; since: number; days: number; held?: true } | { is: 'more_lately'; was: 'same' | 'unsure'; since: number; days: number; usual: number }
  /** `held`: an evening before tonight said so, and there has been no quiet fortnight since. See `stillBack`.
   *  `every`: it came back after each course, and there were this many. `with`: other medicines given over the same days
   *  that have ended too. `thin`: fewer meals were logged on it, so the low count may only be fewer things written down. */
  | { is: 'back'; was: 'fewer' | 'same' | 'unsure'; since: number; days: number; usual: number; every: number; with: string[]; thin: boolean; held?: true }
/** There is more of it now, whatever the reason. An owner reads this before any good news about another sign. */
const isUp = (l: Line): boolean => l.way === 'more' || ['came_first', 'logged_more', 'picking_up', 'some_back', 'more_so_far', 'more_lately', 'back'].includes(l.why?.is ?? '')
/** Good news in the numbers, whoever gets the credit for it. */
const isLess = (l: Line): boolean => l.way === 'fewer' || l.why?.is === 'logged_less' || l.why?.is === 'together' || l.why?.is === 'eased_first' || l.why?.is === 'stayed_low'

/** Every medicine in the log and the name it goes by. `local`: the ones that stay in the ear or on the skin. */
function medicinesIn(k: Known): { drugs: Map<string, string>; local: Set<string> } {
  const drugs = new Map<string, string>()
  const local = new Set([...k.doses, ...k.courses].filter((d) => d.local).map((d) => d.drug))
  for (const d of k.doses) drugs.set(d.drug, d.label)
  for (const c of k.courses) if (!drugs.has(c.drug)) drugs.set(c.drug, c.label)
  return { drugs, local }
}

/** One medicine on one evening: its courses, and a line for each sign there is something to say about. */
interface Medicine {
  label: string; forSign: string | null; every: Run[]; runs: Run[]; latest: Run; lastDay: number; look: { day: number; next: number | null }; dayOn: number
  judged: (sign: string) => boolean; lines: Line[]
  /** The counts up to tonight, for each sign the verdict can be about. */
  tonights: Map<string, Line>
  wait: { sign: string; none: number; half: number; rate: number } | null
  still: { sign: string; soFar: number; usual: number; before: string | null } | null
  jump: { sign: string; soFar: number; usual: number } | null
}

/**
 * What a treatment is and is not doing, sign by sign: bouts on its days against bouts off them, over logged days only.
 * This is the reading of one evening by itself. `isItWorking` puts it beside the evenings before, and into words.
 */
function medicineOn(k: Known, drug: string): Medicine | null {
  const { drugs, local } = medicinesIn(k)
  const label = drugs.get(drug)
  if (label === undefined) return null
  const unsaid = Math.max(1, [...drugs.keys()].filter((d) => !local.has(d) && !k.courses.some((c) => c.drug === d && c.forSign)).length)
  // A bowl turned down or picked at is not a meal that could have come back up.
  const mealsOn = new Map<number, number>()
  for (const f of k.feeds) if (isMeal(f) && f.rating !== 'refused' && f.rating !== 'picked') mealsOn.set(k.day(f.at), (mealsOn.get(k.day(f.at)) ?? 0) + 1)
  // What the owner said it is for. A medicine that stays in the ear or on the skin is judged on that
  // sign or not at all.
  const forSign = k.courses.filter((c) => c.drug === drug && c.forSign).pop()?.forSign ?? null
  if (local.has(drug) && !forSign) return null
  const every = runsOf(k, drug)
  const runs = every.filter((r) => r.to - r.from >= 3 || r.open)
  if (runs.length === 0) return null
  const latest = runs[runs.length - 1]
  // A dose or two on their own are not a course, and those days are not days without it either. One given after the
  // course is still the last dose.
  const odd = every.filter((r) => !runs.includes(r))
  const lastDay = every[every.length - 1].last
  if (k.today - latest.to > C.restDays) return null
  const look = lookDay(runs, k.today)
  const others = [...drugs].filter(([id]) => id !== drug).map(([id, other]) => ({ name: other, runs: runsOf(k, id) }))
  const lines: Line[] = []
  const tonights = new Map<string, Line>()
  let wait: { sign: string; none: number; half: number; rate: number } | null = null
  let still: { sign: string; soFar: number; usual: number; before: string | null } | null = null
  let jump: { sign: string; soFar: number; usual: number } | null = null
  const dayOn = (latest.open ? k.today : latest.to) - latest.from + 1
  const types = [...new Set(k.signs.map((s) => s.type))].filter((t) => k.bouts(t).length >= 3 && (!local.has(drug) || t === forSign))
  // The verdict is about the sign the medicine is for; the others are only watched for getting worse. When
  // nobody said what it is for, every sign is a chance for luck, and so is every such medicine, so the bar goes
  // up and the clue asks.
  const known = forSign !== null && types.includes(forSign)
  const judged = (type: string): boolean => forSign === null || type === forSign
  const slideAt = known ? C.slideAt : C.slideAt / (2 * Math.max(1, types.length) * unsaid)
  for (const type of types) {
    const covered = k.covered(type)
    const boutDays = new Map<number, number>()
    for (const b of k.bouts(type)) boutDays.set(k.day(b.at), (boutDays.get(k.day(b.at)) ?? 0) + 1)
    const first = Math.max(runs[0].from - 90, k.day(k.feeds[0]?.at ?? k.now))
    // The sign the owner said it is for, another one, or null when nobody said.
    const named = forSign === null ? null : type === forSign
    const cameFirstIn = whyFirst(k, type, runs, label, named)
    const dosedOn = new Set(runs.flatMap((r) => r.doses).filter((d) => d.taken !== 'none').map((d) => k.day(d.at)))
    const read = (until: number): Line & { expected: number; rate: number; keener: number; thin: boolean } => {
      const days: number[] = []
      for (let d = first; d <= until; d += 1) if (covered.has(d)) days.push(d) // a day with only the sign on it would count bad days and miss quiet ones
      const on = days.filter((d) => within(runs, d))
      // Another medicine that ran while this one did not would make the days off it look like that one's days.
      // They are left out, unless it was there for most of this course too: then the two are alike in that.
      const apart = others.filter((o) => on.filter((d) => within(o.runs, d)).length < C.most * on.length)
      const aside = (d: number): boolean => within(odd, d) || runs.some((r) => d < r.from && d >= r.from - C.runUpDays)
      const mark = days.map((d) => (within(runs, d) ? 1 : aside(d) || apart.some((o) => within(o.runs, d)) ? -1 : 0))
      const leftOut = apart.filter((o) => days.some((d) => within(o.runs, d) && !within(runs, d) && !aside(d))).map((o) => o.name)
      const count = days.map((d) => boutDays.get(d) ?? 0)
      const left: Left = { long: 0, before: 0, single: 0, bare: 0, early: 0 }
      for (const [d, c] of boutDays) {
        if (d > until || (d >= first && covered.has(d) && (within(runs, d) || !aside(d)))) continue
        left[d < runs[0].from - 90 ? 'long' : d < first ? 'early' : within(odd, d) ? 'single' : aside(d) && !within(runs, d) ? 'before' : 'bare'] += c
      }
      const meals = days.map((d) => mealsOn.get(d) ?? 0)
      const sum = (m: number): number => count.reduce((a, c, i) => a + (mark[i] === m ? c : 0), 0)
      const len = (m: number): number => mark.filter((x) => x === m).length
      const onDays = len(1)
      const offDays = len(0)
      const rate = offDays ? sum(0) / offDays : 0
      const expected = rate * onDays
      const s = onDays >= 3 && offDays >= C.runUpDays ? slideShare(mark, count) : { fewer: 1, more: 1 }
      const ratio = expected > 0 ? sum(1) / expected : sum(1) > 0 ? Infinity : 1
      // The same gap, counted by the meal and not by the day. An owner who logs half as much sees half as many
      // bouts, and so does a cat who eats half as much: a gap has to be there both ways to be the medicine's.
      const fed = (m: number): number => meals.reduce((a, c, i) => a + (mark[i] === m ? c : 0), 0)
      const byMeal = fed(1) > 0 && fed(0) > 0 ? ratio * (fed(0) / offDays) / (fed(1) / onDays) : ratio
      // How many times more meals a day get logged on it than off it: an owner who starts a diary with a
      // medicine sees more of everything.
      const keener = fed(1) > 0 && fed(0) > 0 ? Math.max(1, (fed(1) / onDays) / (fed(0) / offDays)) : 1
      const thin = byMeal > C.lessAt || fed(1) / Math.max(1, onDays) <= C.mealsDown * (fed(0) / Math.max(1, offDays))
      const base = { sign: type, on: sum(1), onDays, dosed: on.filter((d) => dosedOn.has(d)).length, apart: leftOut, off: sum(0), offDays, ratio, expected, rate, keener, thin, upTo: until, left }
      type Read = typeof base & Line
      if (offDays < C.runUpDays) return { ...base, way: 'cannot_tell', slide: -1 }
      const cameFirst = ratio > 1 ? cameFirstIn(rate, until) : null
      const sideEffect = rate < C.rareBefore && cameFirst === null
      const slideByMeal = (): { fewer: number; more: number } => (fed(1) > 0 && fed(0) > 0 ? slideShare(mark, count, meals) : s)
      const maybe = (why: Why): Read => ({ ...base, way: 'cannot_tell', why, slide: Math.min(s.fewer, s.more) })
      if (base.on >= 4 && ratio >= C.twice && s.more <= (sideEffect ? C.sideEffectAt : slideAt)) {
        if (cameFirst !== null) return maybe({ is: 'came_first', because: cameFirst })
        return byMeal >= 2 && slideByMeal().more <= (sideEffect ? C.sideEffectAt : slideAt) ? { ...base, way: 'more', slide: s.more, sideEffect } : maybe({ is: 'logged_more' })
      }
      if (!judged(type)) return { ...base, way: 'cannot_tell', slide: expected >= C.expectAtLeast ? 1 : -1 }
      if (expected >= C.expectAtLeast && ratio <= C.lessAt && s.fewer <= slideAt) {
        const back = comesBack(k, type, runs)
        const runUp = days.filter((d) => runs.some((r) => d < r.from && d >= r.from - C.runUpDays) && !within(runs, d))
        const easing = runUp.reduce((a, d) => a + (boutDays.get(d) ?? 0), 0) < C.most * rate * runUp.length
        const ended = !runs.some((r) => r.open) && until - runs[runs.length - 1].to >= C.lookAfterDays
        const both = changedWith(k, days, runs, others)
        if (thin) return maybe({ is: 'logged_less' })
        if (both.length > 0) return maybe({ is: 'together', with: both })
        if (ended && back.after === 0 && days.filter((d) => d > lastDay).reduce((a, d) => a + (boutDays.get(d) ?? 0), 0) <= C.lessAt * rate * (until - lastDay)) return maybe({ is: 'stayed_low' })
        if (easing && runUp.length > 0 && back.after === 0) return maybe({ is: 'eased_first' })
        return { ...base, way: 'fewer', slide: s.fewer }
      }
      // More of it than off the medicine, and at least three: "no change", and "can be luck", would both be too kind.
      if (base.on >= C.spellBouts && (ratio > C.sameBand[1] || (ratio >= 1 && byMeal > C.sameBand[1]))) return { ...base, way: 'cannot_tell', why: cameFirst !== null ? { is: 'came_first', because: cameFirst } : { is: sideEffect && ratio >= C.twice ? 'more_so_far' : 'no_better' }, slide: Math.min(s.fewer, s.more) }
      if (onDays >= C.sameDays && ratio >= C.sameBand[0] && ratio <= C.sameBand[1] && byMeal >= C.sameBand[0] && atLeast(base.on, expected / 2) <= C.sameAt) return { ...base, way: 'same', slide: Math.min(s.fewer, s.more) }
      return { ...base, way: 'cannot_tell', slide: expected >= C.expectAtLeast ? Math.min(s.fewer, s.more) : -1 }
    }
    // A set day's answer stays up for weeks. If the days since then say otherwise, it may not stand: "less" while
    // she is being sick again, or "no change" while it gets worse, would keep an owner from calling. "Less, but it began
    // before" and the other half answers with a low count in them go the same way. This is looked at every evening,
    // while she is on it and after the last dose.
    const lately = (days: number): number => k.bouts(type).filter((b) => k.day(b.at) > k.today - days).length
    const isLow = (set: Line & { expected: number }): boolean => set.way === 'fewer' || (set.expected >= C.expectAtLeast && set.ratio <= C.lessAt)
    const plainly = (set: Line): boolean => set.way === 'same' || (set.way === 'cannot_tell' && !set.why)
    // Twice her usual or more in the last fortnight: "no change" and "we can't tell" would both be too kind.
    const moreLately = (set: Line & { rate: number }): Line => {
      const since = lately(C.runUpDays)
      const usual = set.rate * C.runUpDays
      return plainly(set) && since >= C.spellBouts && since >= C.twice * usual ? { ...set, way: 'cannot_tell', why: { is: 'more_lately', was: set.way === 'same' ? 'same' : 'unsure', since, days: C.runUpDays, usual } } : set
    }
    // WHILE SHE IS ON IT. "Less" comes down as soon as the last days look like her days off the medicine. "It is picking
    // up, tell your vet now" also needs them to be rare for her days ON it so far: at two a month, three in a fortnight
    // is often luck. Between the two the card says that some is back. It never says how many more to wait for.
    const turned = (set: Line & { rate: number; expected: number }, tonight: Line): Line => {
      const less = isLow(set)
      // "We can't tell" is no answer, so there is nothing to take back, and reading her last fortnight again every
      // evening for "tell your vet now" would only be one more chance for luck each night. A rise is still said.
      if (!(less || set.way === 'same')) return moreLately(set)
      // "No change" can also be a good month and a bad one added together.
      const month = latest.from + C.lookDays[0]
      const early = k.bouts(type).filter((b) => k.day(b.at) >= latest.from && k.day(b.at) < month).length
      // Counted over the last fortnight, and since the set day when that is longer ago: a slow return shows in the
      // second and a fast one in the first. Only days on this course count. What came back in the gap before it is
      // why it was given again, not a sign it has stopped working.
      let some: Line | null = null
      for (const day of [k.today - C.runUpDays, ...(less ? [look.day] : [])]) {
        const from = Math.max(latest.from, less ? look.day + 1 : 0, day + 1)
        const since = k.bouts(type).filter((b) => k.day(b.at) >= from).length
        const pace = set.rate * (k.today - from + 1)
        const wasLess = less || (from >= month && early <= C.lessAt * set.rate * C.lookDays[0])
        // A bad patch that ended a fortnight ago is not "picking up".
        if (lately(C.runUpDays) > 0 && since >= C.spellBouts && (less ? since > C.lessAt * pace : wasLess ? since > pace : atLeast(since, pace) <= C.rare)) {
          const days = k.today - from + 1
          const onIt = ((set.on + 1) / Math.max(1, set.onDays)) * days
          if (less && atLeast(since, onIt) > C.rare) {
            some ??= { ...tonight, way: 'cannot_tell', why: { is: 'some_back', since, days, usual: pace } }
            continue
          }
          return { ...tonight, way: 'cannot_tell', why: { is: 'picking_up', was: wasLess ? 'fewer' : 'same', since, days } }
        }
      }
      return some ?? moreLately(set)
    }
    // AFTER THE LAST DOSE. The best evidence there is about a medicine is what happens without it, and it is the moment
    // an owner most needs to hear that a sign is back. Read since the last dose, over the last fortnight and over the last
    // week, so a fast return and a slow one both show. "Less" gives way as soon as any of the three is past the "less"
    // band. An answer that never said "less" gives way when there is far more now than on it, or than her usual.
    const after = (set: Line & { rate: number; expected: number; thin: boolean }): Line => {
      const less = isLow(set)
      if (!(less || plainly(set))) return set
      const whole = k.today - lastDay
      for (const days of [whole, C.runUpDays, 7]) {
        const since = lately(days)
        const usual = set.rate * days
        if (days > whole || since < C.spellBouts || lately(C.runUpDays) === 0) continue
        const than = set.way === 'same' ? usual : ((set.on + 1) / Math.max(1, set.onDays)) * days
        if (less ? since <= C.lessAt * usual : since <= C.lessAt * usual || atLeast(since, than) > C.rare) continue
        const before = comesBack(k, type, runs.slice(0, -1))
        // One that ended with it could be the one that was holding it down. One she is still on is not: it is back all the same.
        const gone = others.filter((o) => o.runs.length > 0 && !o.runs[o.runs.length - 1].open)
        const alike = changedWith(k, [...covered].filter((d) => d >= first && d <= k.today), runs, gone).filter((x) => gone.some((o) => o.name === x))
        return { ...set, way: 'cannot_tell', why: { is: 'back', was: less ? 'fewer' : set.way === 'same' ? 'same' : 'unsure', since, days, usual, every: before.runs > 0 && before.after === before.runs ? before.runs + 1 : 0, with: alike, thin: less && set.thin } }
      }
      return moreLately(set)
    }
    // A new sign on a drug is said as soon as it shows. Everything else waits for a set day.
    const tonight = read(k.today)
    if (judged(type)) tonights.set(type, tonight)
    const set = look.day >= 0 ? read(look.day) : null
    // Far more than her usual since the first dose, for ANY sign, whatever the medicine is for. Her usual is the
    // highest of three: her days off it (with one bout added, so that a sign she hardly ever had still has a
    // pace), the fortnight before the first dose, and the last three days when it was already there in them. The bar
    // is any clue's own (`showAt`), times the signs looked at when it is not the one the medicine is for. When the
    // sign was there before the first dose the medicine may have been given for it, in a bad patch that carried on by
    // itself, so then the bar is a firm clue's. Until it is passed the card says it has not eased, with the counts.
    const since = (days: number): number => k.bouts(type).filter((b) => b.at < latest.at && b.at >= latest.at - days * DAY).length
    const pace = (tonight.off + 1) / Math.max(1, tonight.offDays)
    const soFar = k.bouts(type).filter((b) => b.at >= latest.at && k.day(b.at) <= latest.from + dayOn - 1).length
    const before = whyFirst(k, type, [latest], label, named)(tonight.rate, k.today) ?? cameFirstIn(tonight.rate, k.today)
    const usual = Math.max(pace, since(C.runUpDays) / C.runUpDays, before !== null ? since(C.justBeforeDays) / C.justBeforeDays : 0) * tonight.keener * dayOn
    if (tonight.offDays >= C.runUpDays && soFar >= C.spellBouts && jumped(soFar, usual) >= (before !== null ? C.firmAt : C.showAt) * (type === forSign ? 1 : types.length) && (!jump || soFar / usual > jump.soFar / jump.usual)) jump = { sign: type, soFar, usual }
    // Past her usual pace already, by less than that: not eased, whatever the reason, and not a thing to wait on.
    const plain = tonight.rate * dayOn
    if (latest.open && tonight.offDays >= C.runUpDays && judged(type) && soFar >= C.spellBouts && soFar > C.sameBand[1] * plain && (!still || soFar - plain > still.soFar - still.usual)) still = { sign: type, soFar, usual: plain, before }
    if (tonight.way === 'more' && tonight.sideEffect) lines.push(tonight)
    else if (set && set.slide >= 0) lines.push(!judged(type) ? set : latest.open ? turned(set, tonight) : after(set))
    else if (tonight.rate > 0 && tonight.off >= 3 && tonight.offDays >= C.runUpDays && latest.open && judged(type)) {
      // Days on it before "none at all" (3 expected) or "half as many" (about 12 expected) would stand out.
      const none = Math.ceil(C.expectAtLeast / tonight.rate)
      if (!wait || none < wait.none) wait = { sign: type, none, half: Math.ceil(12 / tonight.rate), rate: tonight.rate }
    }
  }
  return { label, forSign, every, runs, latest, lastDay, look, dayOn, judged, lines, tonights, wait, still, jump }
}

/**
 * "It is back, tell your vet now" stands until two weeks have gone by without any. The counts behind it are read again
 * every evening, and one slower week, or a set day that takes the bad days into her usual pace, can turn the same log
 * into "less of it, keep logging" with the pet still being sick. So before good news, or "we can't tell", about a sign
 * that has come in the last two weeks, the evenings before are read as they stood. If one of them said to tell the vet
 * now, and there has been no quiet fortnight since, the card still says it. Two things end that: the quiet fortnight,
 * and a new course that has had the four weeks a first look takes, which is a new answer. A leftover pill is neither.
 *
 * Only "now" is kept like this. A medicine that halves a sign has some of it in every fortnight, so if "some of it is
 * back" stood the same way, a medicine that helps would never be said to.
 */
function stillBack(k: Known, drug: string, m: Medicine): Line[] {
  const lines = [...m.lines]
  const from = m.look.day >= m.latest.from + C.lookDays[0] - 1 ? m.latest.from : m.runs[0].from
  for (const [sign, tonight] of m.tonights) {
    const line = lines.find((l) => l.sign === sign)
    if (line && !isLess(line) && !(line.way === 'cannot_tell' && !line.why)) continue
    const days = k.bouts(sign).map((b) => k.day(b.at))
    const lately = (upTo: number): boolean => days.some((d) => d <= upTo && d > upTo - C.runUpDays)
    if (!lately(k.today)) continue
    for (let ago = 1; k.today - ago >= from && lately(k.today - ago) && days.filter((d) => d >= from && d <= k.today - ago).length >= C.spellBouts; ago += 1) {
      const said = medicineOn(knownAt(k.rec, k.now - ago * DAY), drug)?.lines.find((l) => l.sign === sign)?.why
      if (said?.is !== 'back' && said?.is !== 'picking_up') continue
      const base = line ?? tonight
      const whole = k.today - m.lastDay
      const over = said.is === 'back' && !m.latest.open && days.some((d) => d > m.lastDay) ? whole : C.runUpDays
      const count = { since: days.filter((d) => d > k.today - over).length, days: over, held: true as const }
      const kept: Line = { ...base, way: 'cannot_tell', why: said.is === 'back' ? { ...said, ...count, usual: (base.off / Math.max(1, base.offDays)) * over } : { ...said, ...count } }
      if (line) lines[lines.indexOf(line)] = kept
      else lines.push(kept)
      break
    }
  }
  return lines
}

/**
 * Is it working? Early on, the honest answer is how long it would take to know.
 */
export function isItWorking(k: Known): Clue[] {
  const out: Clue[] = []
  // "Is leaving food" is a claim, and a loud one, so it takes the number of rated meals the live warning needs. On
  // fewer than that the card keeps its headline and says what was left, and out of how many.
  const eats = ratedLately(k)
  const leaving = eats.rated >= C.eatingWarningNeeds && eats.left >= C.most * eats.rated
  const leftSome = !leaving && leavingFood(k)
  const { name } = k.rec.pet
  const { she } = pron(k)
  for (const drug of medicinesIn(k).drugs.keys()) {
    const m = medicineOn(k, drug)
    if (!m) continue
    const { label, forSign, every, runs, latest, lastDay, look, dayOn, judged, wait, still, jump } = m
    const lines = stillBack(k, drug, m)
    const fair = fairTest(k, drug, runs)
    const key = `is_it_working:${drug}`
    // `mixed`: the two lines printed were counted up to different days, so the older one carries its own date.
    // "On it" takes in the days between doses. When many of them had none, and the doses keep no rhythm, the card says so.
    const gappy = (l: Line): boolean => l.dosed > 0 && l.dosed < C.nearlyAlways * l.onDays && latest.every <= 1
    // Where the medicine may be hiding the sign, none of it is not printed as none: "fewer" says all we know.
    const pair = (l: Line, mixed = false): string => {
      const other = l.apart.length === 0 ? '' : ` and off ${l.apart.length > 2 ? `${l.apart.length} other medicines` : listOf(l.apart)}`
      const doses = gappy(l) ? ` (a dose on ${l.dosed})` : ''
      const lead = `${cap(signWord(l.sign).is)}${mixed && l.upTo < k.today ? `, up to ${onDay(l.upTo)}` : ''}: `
      if (l.on === 0 && l.off > 0 && canHide(k, l.sign, label)) return `${lead}${l.off} in ${l.offDays} logged days off it${other}. Fewer on it, over ${l.onDays} logged days${doses}`
      return `${lead}${l.on === 0 ? 'none logged' : l.on} in ${l.onDays} logged days on it${doses}, ${l.off === 0 ? 'none logged' : l.off} in ${l.offDays} off it${other}`
    }
    // "None logged off it" beside a log that has some off it is how a card loses her trust. What is in neither count is said.
    const whyLeft: Record<keyof Left, string> = {
      long: `more than three months before ${runs.length > 1 ? 'the first course' : every.length > 1 ? 'the course' : 'the first dose'}`,
      before: `in the two weeks before ${runs.length > 1 ? 'a course' : every.length > 1 ? 'the course' : 'the first dose'}`,
      single: 'around a one off dose', bare: 'on a day with nothing else logged', early: 'before the first meal was logged',
    }
    const leftOut = (ls: Line[], short: boolean): string => {
      const some = ls.map((l) => ({ w: signWord(l.sign), left: l.left, x: Object.values(l.left).reduce((a, b) => a + b, 0) })).filter((s) => s.x > 0)
      const why = (Object.keys(whyLeft) as (keyof Left)[]).map((r) => ({ r, x: some.reduce((a, s) => a + s.left[r], 0) })).filter((w) => w.x > 0).sort((a, b) => b.x - a.x).map((w) => whyLeft[w.r])
      if (short) why.splice(0, why.length, some.reduce((a, s) => a + s.x, 0) === 1 ? "on a day we can't compare" : "on days we can't compare")
      return some.length === 0 ? '' : ` ${listOf(some.map((s) => `${s.x} more ${s.x === 1 ? s.w.one : s.w.many}`))} came ${why.slice(0, -1).join(', ')}${why.length > 1 ? ' or ' : ''}${why[why.length - 1]}. We leave ${some.length === 1 && some[0].x === 1 ? 'it' : 'them'} out.`
    }
    const pairs = (ls: Line[], short = false): string => { const mixed = new Set(ls.map((l) => l.upTo)).size > 1; return `${cap(ls.map((l) => pair(l, mixed)).join('. '))}.${leftOut(ls, short)}${!mixed && ls[0].upTo < k.today ? ` Counted up to ${onDay(ls[0].upTo)}.` : ''}` }
    /** The fullest version a card has room for. The vet list has less, and picks its own. */
    const fit = (versions: string[]): { says: string; versions: string[] } => ({ says: versions.find((t) => t.length <= LINE_MAX) ?? versions[versions.length - 1], versions })
    // What has come since the counts were made is read first, from the very first one, while she is on it and after. The
    // counts can be weeks old, and "less of it" over a week of it coming back is how a relapse gets missed. A zero is never
    // printed: the medicine may still be holding it down.
    const lastOn = onDay(lastDay)
    const daysSince = k.today - lastDay
    const sinceLast = (type: string): number => k.bouts(type).filter((b) => k.day(b.at) > lastDay).length
    const longOver = k.today - Math.max(latest.to, lastDay) >= 2
    /** As much of it since the last dose as on it, near enough: whatever is doing it did not stop with the medicine. */
    const wentOn = (type: string, on: number, onDays: number): boolean => !latest.open && daysSince >= 7 && sinceLast(type) >= C.spellBouts && sinceLast(type) / daysSince > C.lessAt * (on / Math.max(1, onDays))
    const sinceNote = (type: string): string => { const x = sinceLast(type); return x > 0 && longOver ? ` ${n(x, signWord(type).one, signWord(type).many)} since the last dose on ${lastOn}.` : '' }
    const newest = (l: Line): { says: string; upTo: string } => {
      const w = signWord(l.sign)
      const many = (x: number): string => cap(n(x, w.one, w.many))
      const ended = longOver ? sinceLast(l.sign) : 0
      const since = latest.open || l.upTo < lastDay ? k.bouts(l.sign).filter((b) => k.day(b.at) > l.upTo).length : 0
      // Good news counted this week has this week's bouts inside it, where nobody can see that they all came at the end.
      const week = isLess(l) && k.today - l.upTo < 7 ? k.bouts(l.sign).filter((b) => k.day(b.at) > k.today - 7).length : 0
      if (week >= C.spellBouts && week > Math.max(since, ended)) return { says: `${many(week)} in the last 7 days. `, upTo: ', up to this week' }
      const upTo = since >= C.spellBouts ? `, up to ${onDay(l.upTo)}` : ''
      if (ended >= since) return { says: ended === 0 ? '' : `${many(ended)} since the last dose on ${lastOn}. `, upTo }
      return { says: `${many(since)} since ${onDay(l.upTo)}${ended === 0 ? '' : `, ${ended} of them since the last dose on ${lastOn}`}. `, upTo }
    }
    const hold = latest.open ? `Ask before you stop or change ${label}.` : `Ask before you give ${label} again.`
    // "Now" stands for as long as she is on it, for a week after, and for as long as it has gone on faster than her usual.
    const over = (l: Line): boolean => !latest.open && daysSince >= 7 && !(sinceLast(l.sign) >= C.spellBouts && sinceLast(l.sign) > (l.off / Math.max(1, l.offDays)) * daysSince)
    const tell = `Tell your vet about this now. ${hold}`
    // Something is up first, then good news, then the rest. The sign that jumped is one of those that are up.
    const order = (l: Line): number => (l.way === 'more' ? 0 : isUp(l) || l.sign === jump?.sign ? 1 : l.way === 'fewer' ? 2 : l.why?.is === 'no_better' ? 3 : l.way === 'same' ? 4 : 5)
    lines.sort((a, b) => order(a) - order(b) || Number(b.sign === forSign) - Number(a.sign === forSign) || a.slide - b.slide)
    // A sign the medicine is not for only leads when there is more of it.
    if (!lines.some((l) => isUp(l) || judged(l.sign))) lines.length = 0
    // "Too soon to judge", "a gap this size can be luck", "it was up before" and "less of it" must never be what she
    // reads while she is having far more than her usual of anything. Only a card that already says to tell the vet now
    // comes before it.
    // A course that did this and has ended still says so. What has come back since the last dose is newer, and leads.
    // What an earlier evening said is older than a sign that has jumped on the course she is on now.
    if (jump && !lines.some((l) => l.way === 'more' || (l.why?.is === 'back' && !(l.why.held && latest.open)) || (l.why?.is === 'picking_up' && !l.why.held && l.sign === jump.sign))) {
      const w = signWord(jump.sign)
      const good = lines.find(isLess)
      const since = sinceLast(jump.sign)
      const gone = !latest.open && daysSince >= 7 && !(since >= C.spellBouts && since > (jump.usual / dayOn) * daysSince)
      const lead = `${latest.open ? `Day ${dayOn}. ${cap(n(jump.soFar, w.one, w.many))} logged so far.` : `${cap(n(jump.soFar, w.one, w.many))} logged in the ${n(dayOn, 'day')} on it.`} At ${name}'s usual pace it would be ${usually(jump.usual)}.`
      const [fold, ended, beside] = [foldNote(k, jump.sign, latest.at), sinceNote(jump.sign), (short: boolean): string => (good ? ` ${pairs([good], short)}` : '')]
      out.push({
        key, kind: 'is_it_working', title: latest.open ? `More ${w.is} than usual since ${label} started` : `More ${w.is} than usual on ${label}`, strength: 'early', trail: [],
        ...fit([`${lead}${fold}${ended}${beside(false)}`, `${lead}${ended}${beside(false)}`, `${lead}${ended}${beside(true)}`, `${lead}${fold}${ended}`, `${lead}${ended}`]),
        maybe: wentOn(jump.sign, jump.soFar, dayOn) ? `It has gone on since the last dose, so it may not be ${label}.` : `It may be ${jump.sign === forSign || forSign === null ? `why ${label} was given, or ` : ''}a bug, and not ${label}.`,
        settle: gone ? `Tell your vet about this, and ask before you give ${label} again. It was last logged on ${lastOn}.` : latest.open ? `Tell your vet about this now, and don't wait for our next look. ${hold}` : tell,
        points: { sign: jump.sign, at: `drug:${drug}`, way: 'too_soon' },
        facts: { dayOn, soFar: jump.soFar, usual: round(jump.usual), since, worse: 1, fair: fair.length },
      })
    } else if (lines.length > 0) {
      const lead = lines[0]
      const back = comesBack(k, lead.sign, runs)
      const firm = (lead.way === 'fewer' || lead.way === 'more') && lead.slide <= C.sideEffectAt && back.runs >= 2 && back.after === back.runs
      const w = signWord(lead.sign)
      const cameBack = back.after > 0 && lead.way === 'fewer' ? ` It came back ${back.runs > 1 ? `after ${back.after} of ${back.runs} courses` : runs.length > 1 ? 'after the course before' : 'after the last dose'}.` : ''
      const afterwards = `Less is not fixed: a medicine can quiet ${w.is} and leave the cause. Keep logging every meal, and something on quiet days too, for three weeks after the last dose. If it comes back, your vet needs to know.`
      const slower = ' A slower week can be a gap in a bad patch, so this stays up until two weeks go by without any.'
      const why = (y: Why | undefined): { title: string; maybe: string; settle: string } => {
        switch (y?.is) {
          case 'came_first': return { title: `More ${w.is} around ${label}`, maybe: y.because, settle: `${lead.sign === forSign || forSign === null ? `Ask your vet if ${label} is doing what it should.` : `Tell your vet about the ${w.is}, and when ${label} started.`} ${hold} If it gets worse, call now.` }
          case 'logged_more': return { title: `More ${w.is} on ${label}, or more logging?`, maybe: `You log more meals now than you did before ${label}, so some earlier ${w.many} may have been missed.`, settle: `Ask your vet about this, and say that you log more now. ${hold} If it gets worse, call now.` }
          case 'no_better': return notEased(label, w.is, forSign !== null, hold, latest.open)
          case 'more_so_far': return moreSoFar(label, w.is, forSign !== null, hold, latest.open)
          case 'logged_less': return { title: `Fewer ${w.many} on ${label}, and fewer meals too`, maybe: 'Some may not have been logged, or less food is going in. Either would make this number drop.', settle: `If ${she} ${she === 'they' ? 'are' : 'is'} leaving food, call your vet now. If you have been logging less, log every meal and every quiet day for two weeks.` }
          case 'together': return { title: `Less ${w.is}, but more than one thing changed`, maybe: `${listOf(y.with.slice(0, 2))} came in for the same days as ${label}, so we can't tell which one did it.`, settle: 'Ask your vet which one to change next, and change only that one. Then what happens points at one thing.' }
          case 'some_back': return y.since >= y.usual
            ? { title: `${cap(label)}: less ${w.is} at first, now back to the old pace`, maybe: `It could be one bad patch, or ${label} may not be holding it.`, settle: `Tell your vet it is back. ${hold} If it gets worse, call now.` }
            : { title: `${cap(label)}: less ${w.is} at first, but some is back`, maybe: 'It could be one bad patch.', settle: `Tell your vet some of it is back. ${hold} If it gets worse, call now.` }
          case 'more_lately': return { title: y.was === 'same' ? `No less ${w.is} on ${label}, and more lately` : `More ${w.is} lately on ${label}`, maybe: `It may be a bad patch, or ${label} may not be holding it.`, settle: `Tell your vet it has gone up lately. ${hold} If it gets worse, call now.` }
          case 'back': return {
            title: y.was === 'same' ? `More ${w.is} ${y.held ? 'after' : 'since'} ${label} ended` : `${cap(w.is)} ${y.held ? 'came back after' : 'is back since'} ${label} ended`,
            maybe: `${y.every > 0 ? `It came back after ${y.every === 2 ? 'both courses' : `each of the ${y.every} courses`}, so ${label} may have been holding it down.${y.with.length > 0 ? ` ${cap(listOf(y.with.slice(0, 2)))} ended too, so it may not have been ${label}.` : ''}`
              : y.was === 'same' ? `There was no less of it on ${label}, so this may be a new bad patch.`
              : y.with.length > 0 ? `${cap(listOf([label, ...y.with.slice(0, 2)]))} were given over the same days and have ${y.with.length === 1 ? 'both' : 'all'} ended. ${y.with.length === 1 ? 'Either' : 'Any of them'} may have been holding it down, or this may be a new bad patch.`
              : y.thin ? `You logged fewer meals while ${she} ${she === 'they' ? 'were' : 'was'} on ${label}, so some ${w.many} may have been missed then, and it may never have gone down. Or this may be a new bad patch.`
              : `${label} may have been holding it down, or this may be a new bad patch.`}${y.held ? slower : ''}`,
            settle: y.held && latest.open ? tell : `Tell your vet about this now, and when ${label} ended. Ask before you give it again.`,
          }
          case 'picking_up': return { title: y.was === 'fewer' ? `It was less on ${label}, ${y.held ? `then the ${w.is} came back` : `but the ${w.is} is picking up`}` : `More ${w.is} ${y.held ? 'at times' : 'lately'} on ${label}`, maybe: `${cap(n(y.since, w.one, w.many))} in the last ${n(y.days, 'day')}. It could be a bug, or ${label} may not be holding it.${y.held ? slower : ''}`, settle: tell }
          case 'eased_first': return { title: `Less ${w.is}, but it began before ${label}`, maybe: `It had already dropped in the two weeks before the first dose, so ${label} may not be why.`, settle: afterwards }
          case 'stayed_low': return { title: `Less ${w.is}, on ${label} and after it`, maybe: `${label} may have cleared it, or a bad patch may have ended on its own.`, settle: `Keep logging, even quiet days. If the ${w.is} comes back, tell your vet when ${label} ended.` }
          default: return { title: `${cap(label)}: we can't tell yet`, maybe: 'A gap this size can be luck.', settle: 'Log every meal and every quiet day through the course, and for three weeks after it. Ask your vet before starting another one, so the next is a fair test.' }
        }
      }
      // Fewer of them while the bowl comes back full is not good news, whatever did it.
      const hungry = leaving && isLess(lead)
      const words: { title: string; maybe: string | null; settle: string } = hungry ? {
        title: `Fewer ${w.many} on ${label}, but ${name} is leaving food`,
        maybe: lead.sign === 'vomit' || lead.sign === 'diarrhea' ? `Less food going in can mean less ${lead.sign === 'vomit' ? 'coming back up' : 'to come out'}. That is not the same as getting better.` : `${eats.left} of the ${eats.rated} meals you rated in two weeks were left or barely touched. That matters whatever the ${w.is} does.`,
        settle: `Tell your vet about the food now, and don't wait for more logs. ${hold}${k.rec.pet.species === 'cat' ? ' For a cat, one day without food is enough to call.' : ''}`,
      }
        : lead.way === 'fewer' ? { title: `Less ${w.is} on ${label}`, maybe: 'Bad patches also end on their own. We left out the two weeks before the first dose for that reason.', settle: afterwards }
        : lead.way === 'more' ? {
          title: `More ${w.is} on ${label}`,
          maybe: wentOn(lead.sign, lead.on, lead.onDays) ? `It has gone on since the last dose, so it may not be ${label}.` : lead.sign === forSign ? `${cap(label)} is given for the ${w.is}, so bad days bring on doses. That alone can make this look true.` : `It could be a bug, or the illness ${label} was given for, and not ${label}.`,
          settle: `${over(lead) ? `Tell your vet about this, and ask before you give ${label} again. It was last logged on ${lastOn}.` : tell}${forSign === null ? ` Then tell us what ${label} is for, so we watch the right thing.` : ''}`,
        }
        : lead.way === 'same' ? latest.open
          ? { title: `No change in ${w.is} on ${label} yet`, maybe: null, settle: 'Ask your vet what should have changed by now. Keep giving it until you have asked.' }
          : { title: `No change in ${w.is} on ${label}`, maybe: null, settle: `Ask your vet what should have changed. ${hold}` }
        : why(lead.why)
      // Three or more since the counts were made, and good news carries the day it stops at.
      if (isLess(lead) && !hungry) words.title += newest(lead).upTo
      // What has happened lately is read before the long count, which may be weeks old.
      const y = lead.why
      const fresh = y?.is === 'back' && y.held && latest.open ? `${cap(n(y.since, w.one, w.many))} in the last ${n(y.days, 'day')}. ${label} was started again on ${onDay(latest.from)}. Without it, it was ${usually(y.usual)} in that time. `
        : y?.is === 'back' ? `${cap(n(y.since, w.one, w.many))} in the ${y.days === daysSince ? `${n(y.days, 'day')} since the last dose on ${lastOn}` : `last ${n(y.days, 'day')}. The last dose was on ${lastOn}`}. Without ${label} it was ${usually(y.usual)} in that time. `
        : y?.is === 'some_back' || y?.is === 'more_lately' ? `${cap(n(y.since, w.one, w.many))} in the last ${n(y.days, 'day')}. Without ${label} it was ${usually(y.usual)} in that time. ` : newest(lead).says
      const beside = jump && jump.sign !== lead.sign && y?.is === 'back' ? ` There was also more ${signWord(jump.sign).is} than usual on it: ${jump.soFar} in ${n(dayOn, 'day')}.` : ''
      const crumbs = leftSome && isLess(lead) ? `${name} left food at ${eats.left} of the ${n(eats.rated, 'meal')} you rated in two weeks. If that goes on, call your vet, whatever the ${w.is} does.` : null
      const unsure = lead.way === 'cannot_tell' && !lead.why
      const fold = foldNote(k, lead.sign, runs[0].at - 90 * DAY)
      // The second sign's counts stop on a set day too, so what has come since is said for it as well. A card that says
      // "3 sneezes since Aug 8" and nothing of the 8 coughs reads as if there were none.
      const second = lines[1] ? newest(lines[1]).says : ''
      const count = (many: number, end: string, short = false, also = true): string => `${fresh}${also ? second : ''}${pairs(lines.slice(0, many), short)}${beside}${cameBack}${end}`
      const said = forSign !== null || hungry || lead.why || (lead.way !== 'cannot_tell' && lead.way !== 'same')
      out.push({
        key, kind: 'is_it_working', strength: firm && !hungry ? 'firm' : 'early', trail: [], title: words.title,
        // What else went up on it is a warning, so it stays: the long count gives way to what has come lately and to that.
        ...fit([...[...(beside ? [] : [2]), 1].flatMap((many) => [count(many, fold), count(many, ''), count(many, '', true)]), ...(second ? [count(1, fold, false, false), count(1, '', false, false), count(1, '', true, false)] : []), ...(beside ? [`${fresh.trim()}${beside}`] : [])]),
        maybe: crumbs ?? (lead.way === 'more' || lead.why || hungry ? words.maybe : fair[0] ?? words.maybe),
        settle: said ? words.settle
          : `Tell us what ${label} is for, and we will watch that sign first. ${lead.way !== 'same' ? 'Then log every meal and every quiet day through the course, and for three weeks after it.' : latest.open ? 'Keep giving it until you have asked your vet what should have changed by now.' : `Ask your vet what should have changed. ${hold}`}`,
        // "Log, and we'll see" is a reason to wait. Under a card that sends her to the vet, this clue has other words.
        ...(unsure ? { above: `Take this to your vet with the advice above, and ask what should have changed by now. ${hold}` } : {}),
        points: { sign: lead.sign, at: `drug:${drug}`, way: lead.way },
        facts: { on: lead.on, onDays: lead.onDays, off: lead.off, offDays: lead.offDays, ratio: round(lead.ratio), slide: round(lead.slide), runs: runs.length, cameBack: back.after, why: y?.is ?? '', was: y?.is === 'back' ? y.was : '', held: (y?.is === 'back' || y?.is === 'picking_up') && y.held ? 1 : 0, since: sinceLast(lead.sign), worse: hungry || y?.is === 'picking_up' || y?.is === 'back' ? 1 : 0, hungry: hungry ? 1 : 0, lines: lines.map((l) => `${l.sign}:${l.way}`).join(' '), fair: fair.join(' ') },
      })
    } else if ((wait || still) && latest.open && k.today - latest.from <= C.lookDays[0]) {
      // One shot is not a course: "it takes three weeks on it" would be about doses nobody is giving.
      const given = new Set(latest.doses.filter((d) => d.taken !== 'none').map((d) => k.day(d.at))).size
      if (given < 2 && !k.courses.some((c) => c.drug === drug && (c.to === null || c.to > k.now))) continue
      const counted = (sign: string, soFar: number, usual: number): string => `Day ${dayOn}. ${soFar === 0 && canHide(k, sign, label) ? '' : `${soFar === 0 ? `No ${signWord(sign).is}` : cap(n(soFar, signWord(sign).one, signWord(sign).many))} logged so far. `}At ${name}'s usual pace it would be ${usually(usual)}`
      if (still) {
        const many = still.before === null && still.usual < C.rareBefore * dayOn && still.soFar >= C.twice * still.usual
        const not = (many ? moreSoFar : notEased)(label, signWord(still.sign).is, forSign !== null, hold, true)
        out.push({
          key, kind: 'is_it_working', title: not.title, strength: 'early', trail: [],
          says: `${counted(still.sign, still.soFar, still.usual)}.${foldNote(k, still.sign, latest.at)}`,
          maybe: still.before ?? not.maybe,
          settle: not.settle,
          points: { sign: still.sign, at: `drug:${drug}`, way: 'cannot_tell' },
          facts: { dayOn, soFar: still.soFar, usual: round(still.usual), worse: 0, why: many ? 'more_so_far' : 'no_better', fair: fair.length },
        })
      } else if (wait) {
        const { is } = signWord(wait.sign)
        const sign = wait.sign
        const soFar = k.bouts(sign).filter((b) => b.at >= latest.at).length
        out.push({
          key, kind: 'is_it_working', title: `Too soon to judge ${label}`, strength: 'early', trail: [],
          says: `${counted(sign, soFar, wait.rate * dayOn)} even if ${label} did nothing.${foldNote(k, sign, latest.at)} It takes about ${span(wait.none)} on it to see ${is} stop, and about ${span(wait.half)} to see it halve.`,
          maybe: fair[0] ?? null,
          settle: `Keep logging every meal, and log something on quiet days too. A day with nothing logged is a day we have to leave out.${look.next !== null ? ` Our next look is in ${n(look.next - k.today, 'day')}.` : ''} If it gets worse, call your vet before then.`,
          points: { sign, at: `drug:${drug}`, way: 'too_soon' },
          facts: { dayOn, soFar, worse: 0, none: wait.none, half: wait.half, fair: fair.length },
        })
      }
    }
  }
  return out
}

/**
 * Can this medicine hide this sign? Then a count of none beside it would read as "it worked", so none is never printed
 * (docs/nyx-care-state-requirements.md 5.1). The table is the live app's own (lib/maskingSpans.ts), and so is its caution: a
 * name it doesn't know, or a sign it doesn't cover, may be hidden.
 */
function canHide(k: Known, sign: string, label: string): boolean {
  const input = { courses: [{ drugLabel: label, names: [label], startedOn: new Date(k.today * DAY).toISOString().slice(0, 10), endedOn: null }], visitsOn: [], todayIndex: k.today, timeZone: k.rec.tz }
  const known = (ALL_SIGNS as readonly string[]).includes(sign)
  return (known ? [sign as MaskSign] : ALL_SIGNS).some((s) => maskingSpansFor(s, input).length > 0)
}

/** She has had more of it than before, not enough to say the medicine did it, and too much to say "no change". */
const notEased = (label: string, is: string, known: boolean, hold: string, open: boolean): { title: string; maybe: string; settle: string } => ({
  title: known ? `${cap(is)} ${open ? `hasn't eased on ${label} so far` : `didn't ease on ${label}`}` : `${cap(label)}: no less ${is}${open ? ' so far' : ''}`,
  maybe: known ? `It may ${open ? 'need longer' : 'have needed longer'}, or it may not be the right thing for this.` : `We don't know what ${label} is for, so this may not be what it should change.`,
  settle: `Tell your vet ${known ? 'it' : `the ${is}`} ${open ? 'has not eased' : 'did not ease'}. ${hold} If it gets worse, call now.${known ? '' : ` Then tell us what ${label} is for.`}`,
})

/** A sign she hardly had before the medicine, twice as often on it or more, and too few of them to be sure. The headline
 *  says so. (One she often had, and may have been given it for, "has not eased".) The ask stays the one for a
 *  medicine that isn't helping, not "now": a pill given on her bad days looks just like this, and an alarm that goes off
 *  for half of those stops being read. "Now" is kept for the counts luck can't explain. */
const moreSoFar = (label: string, is: string, known: boolean, hold: string, open: boolean): { title: string; maybe: string; settle: string } => ({
  title: `More ${is} on ${label}${open ? ' so far' : ''}`,
  maybe: `A few like this can be chance or a bug${known ? `, or ${label} may not be holding it` : `, or the illness ${label} was given for`}.`,
  settle: `Tell your vet it ${open ? 'has gone' : 'went'} up on ${label}. ${hold} If it gets worse, call now.${known ? '' : ` Then tell us what ${label} is for, so we watch the right thing.`}`,
})

const beforeRun = (k: Known, type: string, r: Run): number => k.bouts(type).filter((b) => b.at < r.at && b.at >= r.at - C.justBeforeDays * DAY).length

/**
 * Did this sign come BEFORE the medicine? Then more of it on the medicine says little about the medicine. This answer
 * takes a warning down, so it is only given for a reason that can be printed, and the reason is what this returns.
 *
 * A course passes when the sign was up in the three days (to the hour) before its first dose, more than her usual pace
 * would put there; or its first dose went in within half a day of one; or the doses kept to the sign and not to a
 * clock. (A cough that comes every evening after a morning pill comes "before" the next morning's pill too, and says
 * nothing about why.) With several courses, more than half have to pass, each on its own.
 *
 * `named`: whether this is the sign the owner said it is for. When she named another one, nobody gave the medicine for
 * this, so only the pace before it counts, and one is not a pace.
 */
function whyFirst(k: Known, type: string, runs: readonly Run[], label: string, named: boolean | null): (rate: number, until: number) => string | null {
  const w = signWord(type)
  const seen = runs.map((r) => {
    const just = beforeRun(k, type, r)
    const given = r.doses.filter((d) => d.taken !== 'none')
    const fresh = given.filter((d, i) => i > 0 && k.day(d.at) - k.day(given[i - 1].at) >= 2)
    const kept = fresh.filter((d) => followed(k, type, d.at)).length
    return { r, just, chosen: named !== false && just > 0 && (followed(k, type, r.at) || (kept >= 2 && kept >= C.most * fresh.length)) }
  })
  return (rate, until) => {
    const began = seen.filter((x) => x.r.from <= until)
    const pass = began.filter((x) => x.chosen || (x.just >= (named === false ? 2 : 1) && (rate < C.rareBefore || atLeast(x.just, rate * C.justBeforeDays) <= C.nameAt)))
    if (pass.length === 0 || 2 * pass.length <= began.length) return null
    const so = named === null ? `so it may be why ${label} was given` : named ? `so a bad patch may have begun before ${label} did` : `so it was up before ${label} began`
    return began.length === 1 ? `${cap(n(pass[0].just, w.one, w.many))} came in the three days before the first dose, ${so}.` : `${cap(w.is)} came in the three days before ${pass.length < began.length ? `${pass.length} of its ${began.length} courses` : began.length === 2 ? 'both of its courses' : `all ${began.length} of its courses`}, ${so}.`
  }
}
/** Did this sign come in the half day before? Then whatever was given was given for it. */
const followed = (k: Known, type: string, at: number): boolean => k.bouts(type).some((b) => b.at < at && at - b.at <= C.givenForHours * HOUR)
const within = (runs: readonly Run[], d: number): boolean => runs.some((r) => d >= r.from && d <= r.to)
/** Said when the number printed is smaller than the number of entries, so an owner who counts her log is not left wondering. */
const foldNote = (k: Known, type: string, from: number): string => (entries(k, type, from).length > k.bouts(type).filter((b) => b.at >= from).length ? ' We count any within three hours as one.' : '')
/** The entries themselves. One vomit logged twice in the same minute is one, as in the live warnings. */
const entries = (k: Known, type: string, from: number): ClueSign[] => k.signs.filter((s) => s.type === type && s.at >= from).filter((s, i, all) => i === 0 || s.at - all[i - 1].at > MIN)

/** Foods and other medicines that were there for most of this course and far less off it. Whatever happened on
 *  those days, they could have done it as easily as the medicine. */
function changedWith(k: Known, days: number[], runs: Run[], others: { name: string; runs: Run[] }[]): string[] {
  const fedOn = new Map<string, Set<number>>()
  for (const f of k.feeds) if (f.food !== 'unnamed') fedOn.set(f.food, (fedOn.get(f.food) ?? new Set()).add(k.day(f.at)))
  const on = days.filter((d) => within(runs, d))
  const off = days.filter((d) => !within(runs, d))
  const moved = (there: (d: number) => boolean): boolean => {
    const mine = on.filter(there).length / Math.max(1, on.length)
    return mine >= C.most && off.filter(there).length / Math.max(1, off.length) <= C.most * mine
  }
  return [...others.filter((o) => moved((d) => within(o.runs, d))).map((o) => o.name), ...[...fedOn].filter(([, on]) => moved((d) => on.has(d))).map(([id]) => k.label.get(id) ?? id)]
}

/** After each finished run, did the sign come back within three weeks, faster than its pace on the drug? */
function comesBack(k: Known, type: string, runs: Run[]): { runs: number; after: number } {
  const days = k.bouts(type).map((b) => k.day(b.at))
  let done = 0
  let after = 0
  for (const r of runs) {
    if (r.open || k.today - r.to < 7) continue
    done += 1
    const end = Math.min(k.today, r.to + C.lookAfterDays)
    const on = days.filter((d) => d >= r.from && d <= r.to).length / (r.to - r.from + 1)
    const off = days.filter((d) => d > r.to && d <= end).length
    if (off >= 2 && off / (end - r.to) >= 1.5 * on) after += 1
  }
  return { runs: done, after }
}

/** What else would explain it: things that started within three days of the course she is on or has just finished, and
 *  doses not taken. */
function fairTest(k: Known, drug: string, runs: Run[]): string[] {
  const out: string[] = []
  const starts = newThings(k).filter((s) => s.key !== `drug:${drug}` && Math.abs(s.day - runs[runs.length - 1].from) <= C.justBeforeDays)
  const names = [...new Set(starts.filter((s) => s.level !== 'protein').map((s) => s.name))]
  if (names.length > 0) out.push(`${listOf(names.slice(-2))} started the same week, so we can't tell which one did it.`)
  const all = runs.flatMap((r) => r.doses)
  const short = all.filter((d) => d.taken !== 'full').length
  if (all.length >= 5 && short / all.length >= 0.3) out.push(`${short} of ${all.length} doses were not fully taken, so this is not a full test of it.`)
  return out
}

// ─── 4. What was new, and a new kind ──────────────────────────────────────────────────────────

interface NewThing { key: string; level: 'food' | 'protein' | 'drug'; name: string; day: number; /** The hour it first went in. */ at: number; back: boolean; /** Ear, eye or skin. */ local?: boolean }

/** Foods, proteins and medicines first seen, or back after three weeks away, once there are three
 *  weeks of meals to compare with. Foods go by the name the owner sees, so two entries for one food are one food. */
function newThings(k: Known): NewThing[] {
  const out: NewThing[] = []
  const seen = new Map<string, number>()
  const id = new Map<string, string>()
  for (const f of k.feeds) if (!id.has(f.label)) id.set(f.label, f.food)
  const start = k.feeds[0] ? k.day(k.feeds[0].at) : k.today
  for (const f of k.feeds) {
    const d = k.day(f.at)
    const see = (key: string, level: NewThing['level'], name: string): void => {
      const prev = seen.get(key)
      if (d - start >= C.newAfterDays && (prev === undefined || d - prev >= C.newAfterDays)) out.push({ key, level, name, day: d, at: f.at, back: prev !== undefined })
      seen.set(key, d)
    }
    if (f.food !== 'unnamed') see(`food:${id.get(f.label) ?? f.food}`, 'food', f.label)
    for (const p of f.proteins) see(`protein:${p}`, 'protein', p)
  }
  for (const [d, label] of new Map(k.doses.map((x) => [x.drug, x.label]))) runsOf(k, d).forEach((r, i) => out.push({ key: `drug:${d}`, level: 'drug', name: label, day: r.from, at: r.at, back: i > 0, local: k.doses.some((x) => x.drug === d && x.local) }))
  return out.sort((a, b) => a.day - b.day)
}

interface Spell { from: number; day: number; bouts: ClueSign[] }

/** When a spell truly began: back from its worst three days for as long as there were not two clear days between one bout
 *  and the next, a week at most. What was given after that was given to a pet who was already sick, so it can't be
 *  why, and it may well be the remedy. */
function ranFrom(k: Known, type: string, spell: Spell): number {
  let from = spell.from
  for (const b of k.bouts(type).filter((x) => x.at < spell.from && spell.from - x.at <= 7 * DAY).reverse()) {
    if (k.day(from) - k.day(b.at) > C.clearDays) break
    from = b.at
  }
  return from
}

/** A spell starting at bout `i`, when it is out of the ordinary for the two months before it. */
function oddSpellAt(k: Known, type: string, bouts: ClueSign[], i: number): Spell | null {
  const wide = C.spellHours * HOUR
  const from = bouts[i].at
  const inside = bouts.filter((b) => b.at >= from && b.at < from + wide)
  if (inside.length < C.spellBouts) return null
  const day = k.day(from)
  const before = bouts.filter((b) => b.at < from && b.at >= from - C.recentDays * DAY)
  const covered = k.covered(type)
  let logged = 0
  for (let d = day - C.recentDays; d < day; d += 1) if (covered.has(d)) logged += 1
  if (logged < C.newAfterDays) return null
  const mean = (Math.max(before.length, 0.5) / logged) * (C.spellHours / 24)
  if (atLeast(inside.length, mean) >= C.rare) return null
  const most = Math.max(0, ...before.map((b) => before.filter((x) => x.at >= b.at && x.at < b.at + wide).length))
  return inside.length > most ? { from, day, bouts: inside } : null
}

/** The newest odd spell, begun in the last week, and how many odd spells this pet has had so far. */
function oddSpell(k: Known, type: string): { spell: Spell; soFar: number } | null {
  const bouts = k.bouts(type)
  let i = bouts.length - 1
  // Look three days further back than it is shown for. Otherwise, as the first bad day passes a week old, the
  // same run is read again from its second day, and whatever was given for it now comes "before" it.
  const back = 7 * DAY + C.spellHours * HOUR
  while (i > 0 && k.now - bouts[i - 1].at <= back) i -= 1
  // The run starts where three days hold the most, so one stray bout two days before it does not count as its start.
  let spell: Spell | null = null
  for (; i >= 0 && i < bouts.length; i += 1) {
    const x = k.now - bouts[i].at <= back ? oddSpellAt(k, type, bouts, i) : null
    if (x && (!spell || x.bouts.length > spell.bouts.length)) spell = x
  }
  if (!spell || k.now - spell.from > 7 * DAY) return null
  let soFar = 1
  for (const t of new Set(k.signs.map((x) => x.type))) {
    const all = k.bouts(t)
    let last = -Infinity
    for (let j = 0; j < all.length && all[j].at < spell.from - C.spellHours * HOUR; j += 1) {
      if (all[j].at - last > 7 * DAY && oddSpellAt(k, t, all, j)) {
        soFar += 1
        last = all[j].at
      }
    }
  }
  return { spell, soFar }
}

/**
 * A spell that is out of the ordinary for this pet, and what was new in the two weeks before it. The
 * first question a vet asks, answered from the log. A pet who often has something new, or often has an
 * odd spell, will line the two up by luck, so the engine counts how often luck should have done it.
 */
export function whatWasNew(k: Known): Clue[] {
  const out: Clue[] = []
  for (const type of ['vomit', 'diarrhea', 'skin_reaction', 'itch', 'cough']) {
    const odd = oddSpell(k, type)
    if (!odd) continue
    const { spell, soFar } = odd
    const from = ranFrom(k, type, spell)
    const beganOn = k.day(from)
    const all = newThings(k).filter((t) => t.at < from && !(t.level === 'drug' && followed(k, type, t.at)) && (!t.local || type === 'itch' || type === 'skin_reaction')) // plain food or a pill given because she was sick is not what made her sick
    const days = beganOn - k.day(k.feeds[0]?.at ?? k.now) - C.newAfterDays
    if (days < C.newAfterDays) continue
    // Her usual is the higher of two paces: the two months before, and the last two weeks. Itch that has been building
    // since the pollen came has a worst three days in it somewhere, and whatever was new that week did not start it.
    const fortnight = k.bouts(type).filter((b) => b.at < from && b.at >= from - C.runUpDays * DAY).length
    if (atLeast(spell.bouts.length, (fortnight / C.runUpDays) * (C.spellHours / 24)) >= C.rare) continue
    let best: { thing: NewThing; lucky: number } | null = null
    const levels = new Set(all.map((t) => t.level))
    for (const level of levels) {
      const mine = all.filter((t) => t.level === level)
      const thing = mine[mine.length - 1]
      if (!thing || beganOn - thing.day > C.newWithinDays) continue
      // How many times should luck alone have put an odd spell this soon after something new, by now?
      // (new things so far) x (odd spells so far) x (days between, counting the first) / (days watched).
      const lucky = (new Set(mine.map((t) => t.day)).size * soFar * (beganOn - thing.day + 1) * levels.size) / days
      if (!best || lucky < best.lucky) best = { thing, lucky }
    }
    const w = signWord(type)
    // This card comes up in the middle of a bad patch. It must never read as "log it and see".
    const { she } = pron(k)
    const unwell = `If ${she} ${she === 'they' ? 'stop' : 'stops'} eating, ${she === 'they' ? 'seem' : 'seems'} unwell or it isn't easing, call your vet. Don't wait for this clue.`
    // A cough five weeks old is not "one run", and calling it a bug would be a reason to wait. It is followed back for as
    // long as no two weeks passed without one.
    let went = beganOn
    for (const b of k.bouts(type).filter((x) => x.at < from).reverse()) { if (went - k.day(b.at) > C.newWithinDays) break; went = k.day(b.at) }
    const goneOn = k.today - went >= C.longSpan ? `The ${w.is} has come and gone since ${onDay(went)}, so this may be more of the same.` : null
    const run = `${k.rec.pet.name} had ${n(spell.bouts.length, w.one, w.many)} in three days, more than in any three days on the log in the last two months.${foldNote(k, type, spell.from)}`
    if (!best || best.lucky > C.luckyNear) {
      const lately = all.filter((t) => t.level !== 'protein' && beganOn - t.day <= C.newWithinDays)
      const names = [...new Set(lately.map((t) => t.name))]
      if (names.length < C.tooMany) continue
      out.push({
        key: `what_was_new:${type}:${spell.day}`, kind: 'what_was_new', title: `A run of ${w.is}, and too much was new to say why`, strength: 'early', trail: [],
        says: `${run} ${cap(n(names.length, 'thing'))} were new or came back in the two weeks before it${names.length > 3 ? ', the latest being ' : ': '}${listOf(names.slice(-3))}. With that many, one of them always comes first.`,
        maybe: `It may be none of them. ${goneOn ?? 'One run can be chance, or a bug.'}`,
        settle: `${unwell} Ask what to hold still: one change at a time, two or three weeks apart, is the only way the next run can point at anything.`,
        points: { sign: type, at: 'many', way: 'too_many' },
        facts: { bouts: spell.bouts.length, things: names.length, lucky: best ? round(best.lucky) : -1 },
      })
      continue
    }
    const { thing } = best
    const gap = beganOn - thing.day
    out.push({
      key: `what_was_new:${type}:${spell.day}`, kind: 'what_was_new', title: `A run of ${w.is} after something new`, strength: 'early', trail: [],
      says: `${run} ${cap(thing.name)} ${thing.back ? 'came back' : 'was new'} ${gap === 0 ? 'the same day as' : gap === 1 ? 'the day before' : `${gap} days before`} the first one.`,
      maybe: goneOn ?? 'One run can be chance, or a bug, or something neither of us could see.',
      settle: thing.level === 'drug' ? `Tell your vet about this now, and ask before you stop or change ${thing.name}. Log every one until the run ends.` : `${unwell} Ask before ${thing.name} is given again, and log the day if it is: a second run after it would say far more than this one.`,
      points: { sign: type, at: thing.key, way: 'new_before' },
      facts: { bouts: spell.bouts.length, daysBefore: gap, lucky: round(best.lucky), thing: thing.key },
    })
  }
  return out
}

/**
 * Two kinds of vomiting counted as one number hide each other. When most of this pet's vomits came
 * soon after a meal and a run of recent ones did not, say so: they may be two problems.
 */
export function newKind(k: Known): Clue[] {
  const soonIn = C.soonMinutes * MIN
  const perDay = new Map<number, number>()
  for (const s of k.sittings) perDay.set(k.day(s.start), (perDay.get(k.day(s.start)) ?? 0) + 1)
  const starts = k.sittings.map((s) => s.start)
  /** On most of her logged days, was there a meal in the two hours before this time of day? */
  const usualAt = (at: number): boolean => {
    const days = perDay.size
    const hit = new Set(starts.filter((x) => { const gap = (((at - x) % DAY) + DAY) % DAY; return gap <= 2 * HOUR }).map((x) => k.day(x))).size
    return days > 0 && hit >= C.most * days
  }
  const kinds: { at: number; soon: boolean }[] = []
  for (const b of k.bouts('vomit')) {
    if (!b.timed || bowlAt(k, b.at)) continue // with a bowl always down, nobody can say how long since she ate
    const s = lastSitting(k.sittings, b.at)
    if (s && b.at - s.end <= soonIn) { kinds.push({ at: b.at, soon: true }); continue }
    // "Not after a meal" only counts on a day whose meals look fully logged for this pet.
    const d = k.day(b.at)
    const usual = [...perDay].filter(([x]) => x < d && x >= d - C.shareDays).map(([, c]) => c).sort((x, y) => x - y)
    const mid = usual[Math.floor(usual.length / 2)] ?? 0
    // ...and only when the meal she nearly always has before this hour is there. An owner who stops logging
    // breakfast still logs her usual number of meals, give or take one, and every breakfast vomit would look new.
    if (usual.length >= 10 && (perDay.get(d) ?? 0) >= 0.75 * mid && !(b.at - (s?.end ?? 0) > 2 * HOUR && usualAt(b.at))) kinds.push({ at: b.at, soon: false })
  }
  const recent = kinds.filter((x) => k.now - x.at <= C.newAfterDays * DAY)
  // Her last ten before that, however far back they go: a set number follows a change of routine better
  // than a set stretch of days does.
  const before = kinds.filter((x) => k.now - x.at > C.newAfterDays * DAY).slice(-10)
  const late = recent.filter((x) => !x.soon)
  const soonBefore = before.filter((x) => x.soon).length
  if (late.length < C.spellBouts || before.length < 5 || soonBefore / before.length < 0.6) return []
  // Bad days in a row are one event here: a single upset can bring several late vomits.
  const spells = (xs: { at: number }[]): number => xs.filter((x, i) => i === 0 || x.at - xs[i - 1].at > 2 * DAY).length
  const lateBefore = spells(before.filter((x) => !x.soon))
  const lateNow = spells(late)
  const days = Math.max(28, k.today - C.newAfterDays - k.day(before[0].at))
  const mean = (Math.max(lateBefore, 0.5) / days) * C.newAfterDays
  const share = C.newAfterDays / (C.newAfterDays + days)
  const steady = lateNow >= 3 && atLeastOf(lateNow, lateNow + lateBefore, share) <= C.rare / 2
  const burst = late.length >= C.spellBouts && late[late.length - 1].at - late[0].at <= C.spellHours * HOUR && lateBefore <= 1
  if (!steady && !burst) return []
  const since = recent.filter((x) => x.at >= late[0].at).length
  return [{
    key: 'new_kind:vomit', kind: 'new_kind', title: 'A different kind of vomiting', strength: 'early', trail: [],
    says: `Before ${dateOf(late[0].at, k.rec.tz)}, ${soonBefore} of the ${before.length} vomits we could time came within half an hour of eating. ${late.length === since ? late.length : `${late.length} of the ${since}`} since then did not. Two kinds can mean two causes, and one total hides that.`,
    maybe: 'A meal that was not logged would make a vomit look like this. We only counted days with your usual number of meals.',
    settle: 'Tell your vet it has changed. When the next one comes, log what came up: food, foam or yellow liquid. If you see blood, or meals are being left, call now.',
    points: { sign: 'vomit', at: 'late', way: 'started' },
    facts: { late: late.length, soonBefore, before: before.length, mean: round(mean) },
  }]
}

// ─── 5. What the log can't see ───────────────────────────────────────────────────────────────

const them = (k: Known): string => (k.rec.pet.sex === 'female' ? 'her' : k.rec.pet.sex === 'male' ? 'him' : 'them')

/**
 * Sick for weeks and never weighed. Slow weight loss is the one serious thing an owner cannot see day to
 * day, and no warning can speak without a number. It never tells her to wait for the scale: a sign that has
 * gone on this long is reason to call already, so the ask says so whatever the number turns out to be.
 */
export function noWeight(k: Known): Clue[] {
  const from = k.now - C.longDays * DAY
  const last = k.weights[k.weights.length - 1]
  if (last && last.at >= from) return []
  for (const type of ['vomit', 'diarrhea']) {
    const bouts = k.bouts(type).filter((b) => b.at >= from)
    if (bouts.length < C.longBouts || (bouts[bouts.length - 1].at - bouts[0].at) / DAY < C.longSpan) continue
    const weeks = new Set(bouts.map((b) => Math.floor((k.now - b.at) / (7 * DAY)))).size
    if (weeks < C.longWeeks) continue
    const { name } = k.rec.pet
    const is = signWord(type).is
    const seen = k.visits.filter((v) => v.at >= from).pop()
    // No count of weeks here: the warning above counts them its own way, and two counts that differ by one
    // on the same screen make her doubt both.
    return [{
      key: 'no_weight', kind: 'no_weight', title: last ? `No weight logged for ${name} since ${dateOf(last.at, k.rec.tz)}` : `No weight logged for ${name}`, strength: 'early', trail: [],
      says: `The ${is} has gone on for weeks, and ${last ? `the last weight is ${n(k.today - k.day(last.at), 'day')} old` : 'no weight has been logged'}. Slow weight loss is hard to see day to day, and we can't warn you about it without a number.`,
      maybe: null,
      settle: `${seen ? `Ask your vet for the weight from ${dateOf(seen.at, k.rec.tz)} and log it. Then weigh` : 'Weigh'} ${them(k)} this week, and every four weeks after on the same scale. Don't wait for the numbers to call your vet. Weeks of ${is} is reason enough, whatever they say.`,
      points: { sign: type, at: 'weight', way: 'unweighed' },
      facts: { weeks, bouts: bouts.length, weightAge: last ? k.today - k.day(last.at) : -1 },
    }]
  }
  return []
}

// ─── 5a. Has she eaten since? ────────────────────────────────────────────────────────────────

/** Turned down, or barely touched. It was a meal on offer, and it did not go in. */
const notEaten = (f: { rating: Rating | null }): boolean => f.rating === 'refused' || f.rating === 'picked'

/**
 * She was sick, and no meal has gone in since. A vet asks about this first, and no warning can: the live one needs
 * a meal with a rating on it, and here there may be no meal at all. It is asked only when her own log says there would be
 * one by now. In the same hours on the four weeks before she stopped, a meal had been eaten and typed in by this time on
 * all but 1 day in 20 (`testAt`), so an owner who forgets some, or who types them all in at night, is not asked every
 * time. It counts from the first vomit after her last meal, so being sick again does not start it over. It is a question,
 * and one thing ends it: a meal that was eaten. A meal turned down is said, and does not. Nor does waiting longer: the
 * days she is compared with move back as the wait goes on, and an old gap among them can make a long one look usual, so
 * a question that was right to ask last night is still asked. Two weeks after her last meal it is the log that has
 * stopped, and the card below takes over, if it has something to say.
 */
export function notEatenSince(k: Known): Clue | null {
  const meals = k.feeds.filter(isMeal)
  const eaten = meals.filter((f) => !notEaten(f))
  const last = eaten[eaten.length - 1]
  const sick = last && k.signs.find((s) => s.type === 'vomit' && s.at >= last.at)
  if (!sick || k.now - sick.at > C.shareDays * DAY || k.bowls.some((b) => b.from <= k.now && (b.to === null || b.to >= sick.at))) return null
  /** Would there be a meal by `now`, going by the four weeks before? The days it looks at, and how many had none. */
  const usual = (now: number): { days: number; empty: number } | null => {
    const skip = Math.ceil((now - last.at) / DAY) // the days she is being compared with all end before that last meal
    const back = Array.from({ length: C.shareDays }, (_, i) => (i + Math.max(1, skip)) * DAY).filter((ms) => eaten[0].at <= sick.at - ms)
    const empty = back.filter((ms) => !eaten.some((f) => f.at > sick.at - ms && f.at <= now - ms && f.typed <= now - ms)).length
    return back.length >= C.runUpDays && empty <= C.testAt * back.length ? { days: back.length, empty } : null
  }
  if (k.today - k.day(last.at) >= C.eatingWarningDays) return null
  let asked = usual(k.now)
  for (let now = k.now - DAY; !asked && now > sick.at; now -= DAY) asked = usual(now)
  if (!asked) return null
  const { name, species } = k.rec.pet
  const { she } = pron(k)
  const were = she === 'they' ? 'were' : 'was'
  const ago = k.today - k.day(sick.at)
  const when = `${clockOf(sick.at, k.rec.tz)} ${ago === 0 ? 'today' : ago === 1 ? 'yesterday' : `on ${dateOf(sick.at, k.rec.tz)}`}`
  const offered = meals.filter((f) => f.at > sick.at)
  const how = [...new Set(offered.map((f) => (f.rating === 'refused' ? 'turned down' : 'barely touched')))].sort().reverse().join(' or ')
  const since = offered.length === 0 ? 'no meal has been logged since' : offered.length === 1 ? `the one meal logged since was ${how}` : `the ${offered.length} meals logged since were ${how}`
  return {
    key: 'cannot_see_eating', kind: 'cannot_see_eating', title: `Has ${name} eaten since ${she} ${were} sick?`, strength: 'early', trail: [],
    says: `${sick.timed ? `${cap(she)} ${were} sick at ${when}` : `You found a vomit at ${when}`}, and ${since}.${ago >= 2 ? ` That is ${n(ago, 'day')}.` : offered.length === 0 ? ' There is nearly always one by now.' : ''}`,
    maybe: offered.length === 0 ? 'You may just not have logged it.' : null,
    settle: `If ${she} ${she === 'they' ? 'have' : 'has'} eaten${offered.length > 0 ? ' since' : ''}, log it. If not,${offered.length > 0 ? '' : ` or ${she} ${she === 'they' ? 'turn' : 'turns'} food down,`} call your vet today.${species === 'cat' ? ' For a cat, one day without food is enough to call.' : ''}`,
    points: { sign: 'vomit', at: 'eating', way: 'not_since' }, facts: { sickAt: sick.at, ateAt: last.at, found: sick.timed ? 0 : 1, ...asked, offered: offered.length, how },
  }
}

// ─── 5b. Eating less, or logging less ──────────────────────────────────────────────────────────

/**
 * The "not eating" warning needs ratings. When an owner stops rating, or logs fewer meals, that warning
 * goes blind and nothing says so. This says so, and asks for what gives it its sight back: a few days of
 * every meal, rated. A weight comes too late to ask for first, since a pet can stop eating for days before
 * a scale shows it. If the last ratings say she is turning food down, it is not a logging question any
 * more, and the clue says that instead.
 */
export function cannotSeeEating(k: Known): Clue[] {
  const since = notEatenSince(k)
  if (since && k.now - Number(since.facts.ateAt) <= C.eatingWarningDays * DAY) return [since]
  const gap = eatingGap(k)
  return since && gap.length === 0 ? [since] : gap
}

function eatingGap(k: Known): Clue[] {
  // A day with no meal on it is not a day of eating well. Read by itself it takes a low day off the far end of the fortnight
  // and puts nothing in its place, the average goes up, and the question goes away on the one evening she has had nothing.
  // So if it was right to ask on any evening since her last meal, it is still asked. A meal ends that, and so do two weeks
  // with none: by then it is the log that has stopped, and tonight's own answer says whether to ask about that.
  const fed = Math.max(-Infinity, ...k.feeds.filter(isMeal).map((f) => k.day(f.at)))
  const back = k.today - fed < C.eatingWarningDays ? fed : k.today
  for (let t = k.today; t >= back; t -= 1) {
    const asks = eatingGapOn(k, t, fed)
    if (asks.length > 0) return asks
  }
  return []
}

/** The same question, read as of one day: today, or an earlier one with no meal since. `lastFed`: the last day with a meal. */
function eatingGapOn(k: Known, t: number, lastFed: number): Clue[] {
  const fort = C.eatingWarningDays
  // The six months behind that day, not behind tonight: what was asked last night is read from the same rows tonight.
  const since = k.now - (k.today - t + LOOKBACK_DAYS) * DAY
  const feeds = t === k.today ? k.feeds : k.rec.feeds.filter((f) => f.typed <= k.now && f.at <= k.now && f.at >= since).sort((a, b) => a.at - b.at || a.typed - b.typed)
  // Someone to watch: a sign in four weeks, or a medicine she is on. One that takes the sign away can take her appetite too.
  const onNow = new Set(k.doses.filter((d) => d.taken !== 'none' && t - k.day(d.at) < fort).map((d) => k.day(d.at))).size >= C.spellBouts
  const care = onNow || k.signs.some((s) => k.now - (k.today - t) * DAY - s.at <= 28 * DAY)
  if (!care || feeds.length < 40) return []
  const meals = feeds.filter(isMeal)
  const count = (from: number, to: number): { perDay: number; days: number; rated: number; feeds: number } => {
    const mine = meals.filter((f) => k.day(f.at) >= from && k.day(f.at) <= to)
    const days = new Set(mine.map((f) => k.day(f.at))).size
    return { perDay: days ? mine.length / days : 0, days, rated: mine.filter((f) => f.rating !== null).length, feeds: mine.length }
  }
  const lately = count(t - fort + 1, t)
  // Six weeks at a time, back to the first meal. The latest six are what ratings are read against. How many meals a day
  // is read against the best six she has had: next to the last six, a drop that has gone on for two months becomes the
  // pace it is compared with, and the question goes away with the pet still on a quarter of her meals.
  const began = Math.min(...feeds.map((f) => k.day(f.at)))
  const stretches = Array.from({ length: Math.ceil(LOOKBACK_DAYS / fort) }, (_, i) => t - fort * (i + 1)).filter((end) => end - began >= fort - 1)
    .map((end) => ({ ...count(Math.max(began, end - 41), end), span: end - Math.max(began, end - 41) + 1 })).filter((x) => x.days >= fort)
  if (stretches.length === 0) return []
  const recent = { ...count(t - 55, t - fort), span: t - fort - Math.max(t - 55, began) + 1 }
  const was = stretches.reduce((a, b) => (b.perDay > a.perDay ? b : a))
  const kept = stretches.reduce((a, b) => (b.days / b.span > a.days / a.span ? b : a))
  // What a fortnight at her old pace would hold, over the days she has been on the log.
  const usual = (x: number, over: number): number => (x / over) * fort
  /** Fewer than an uneven logger's own ups and downs would give. */
  const low = (got: number, due: number, at: number): boolean => 1 - atLeast(got + 1, due) <= at
  // Her ratings come and go, and this looks every evening, so the bar is shared between the fortnights in the
  // stretch the engine reads. At one bar for each look, one steady owner in five was asked for no reason.
  const eachFortnight = (C.rare * fort) / LOOKBACK_DAYS
  const rated = meals.filter((f) => f.rating !== null && t - k.day(f.at) < fort)
  const last = rated[rated.length - 1]
  const poor = last !== undefined && (last.rating === 'refused' || last.rating === 'picked')
  // She has done what the clue asks: three days of meals, rated, back near the old pace, the last one eaten.
  const three = count(t - 2, t)
  const answered = !poor && three.rated >= C.eatingWarningNeeds && three.perDay > C.mealsDown * was.perDay
  // The days of this fortnight with something else on them, a sign or a dose.
  const other = new Set([...k.signs, ...k.doses].map((x) => k.day(x.at)).filter((d) => d <= t && t - d < fort))
  const fed = new Set(meals.map((f) => k.day(f.at)))
  // Or the smaller number has been her pace for most of two months and she finishes what is put down: fewer, bigger meals.
  // Both halves of the six weeks before have to be at it, and it has to have stopped falling: read as one, three weeks at
  // her old pace and three of less already look like a new pace, with the pet now on half of even that.
  // That is a meal on nearly every day. A day with a pill and no meal is not one of those.
  const halves = [count(t - 55, t - 35), count(t - 34, t - fort)]
  const lasted = halves.every((x) => x.days >= 7 && x.perDay <= C.mealsDown * was.perDay) && lately.perDay > C.mealsDown * recent.perDay
  const settled = [...other].filter((d) => !fed.has(d)).length <= (1 - C.nearlyAlways) * fort && lasted && rated.length >= C.eatingWarningNeeds && rated.every((f) => f.rating === 'most' || f.rating === 'all')
  // Down by a third or more on the days she still logs.
  const dropped = !answered && !settled && lately.days >= 7 && was.perDay >= 1.5 && lately.perDay <= C.mealsDown * was.perDay && low(lately.feeds, was.perDay * lately.days, C.rare / 2)
  // Hardly any meals logged at all, by an owner who is still logging the bad days, or the medicine that ended them.
  const unlogged = lately.days < 7 && (onNow || k.signs.some((s) => t - k.day(s.at) < fort)) && low(lately.days, usual(kept.days, kept.span), eachFortnight)
  // A pill given or a cough seen, on day after day with no meal on it. An owner who had stopped logging would have left the
  // whole day blank, so blank days are left out and these are not: meals over every day she logged anything, against her
  // own fullest six weeks. Those are counted by the calendar, blank days and all, so that an owner who skips days is not
  // asked about it on the day a pill has her logging every one.
  const bare = [...other].filter((d) => !fed.has(d)).length
  const over = lately.days + bare
  const full = stretches.reduce((x, y) => (y.feeds / y.span > x.feeds / x.span ? y : x))
  const pace = full.feeds / full.span
  const mealless = !answered && !settled && bare > 0 && over >= 7 && pace >= 1.5 && lately.feeds <= C.mealsDown * pace * over && low(lately.feeds, pace * over, eachFortnight)
  const unrated = lately.rated < C.eatingWarningNeeds && recent.days >= fort && low(lately.rated, usual(recent.rated, recent.span), eachFortnight)
  if (!dropped && !unlogged && !mealless && !unrated) return []

  const { name, species } = k.rec.pet
  const { she } = pron(k)
  const isCat = species === 'cat'
  const now = mealless ? lately.feeds / over : lately.perDay
  const before = mealless ? pace : was.perDay
  const down = dropped || mealless
  const facts = { now: round(now), was: round(before), dropped: down ? 1 : 0, stopped: unrated ? 1 : 0, unlogged: unlogged ? 1 : 0, days: lately.days, feeds: lately.feeds, bare: mealless ? bare : 0, rated: rated.length, behind: k.today - t, fedAgo: k.today - lastFed }
  // Under a quarter of a meal a day rounds to none, and there were some. Those are counted, not averaged.
  // Counts read on an earlier day say which two weeks they are.
  const [two, last14] = t < k.today ? [`the two weeks to ${onDay(t)}`, `the ${fort} days to ${onDay(t)}`] : ['two weeks', `the last ${fort} days`]
  const few = `${lately.feeds === 0 ? 'No meal has' : `Only ${n(lately.feeds, 'meal')} ${lately.feeds === 1 ? 'has' : 'have'}`} been logged in ${two}`
  if (poor) {
    return [{
      key: 'cannot_see_eating', kind: 'cannot_see_eating', title: `${name} ${last.rating === 'refused' ? 'turned down' : 'barely touched'} the last meal you rated`, strength: 'early', trail: [],
      says: `That was on ${dateOf(last.at, k.rec.tz)}. ${rated.length < C.eatingWarningNeeds ? `Only ${n(rated.length, 'meal')} ${rated.length === 1 ? 'has' : 'have'} been rated in ${two}, so our warning for not eating can miss this.` : now < 0.25 ? `${few}, down from about ${half(before)} a day.` : `You also log about ${n(Number(half(now)), 'meal')} a day now, down from about ${half(before)} before.`}`,
      maybe: null,
      settle: `Rate the very next meal. If ${name} turns that down too, call your vet today and don't wait for more logs.${isCat ? ' For a cat, one day without food is enough to call.' : ''}`,
      points: { sign: null, at: 'eating', way: 'leaving' }, facts,
    }]
  }
  const w = k.weights[k.weights.length - 1]
  const age = w ? k.today - k.day(w.at) : null
  const parts: string[] = []
  const blank = t === k.today ? null : `No meal is logged ${k.today - lastFed === 1 ? 'for today yet' : `since ${onDay(lastFed)}`}.`
  if (blank) parts.push(blank)
  if (down) parts.push(`${now < 0.25 ? `${few}, down from about ${half(before)} a day.` : blank ? `Before that you logged about ${n(Number(half(now)), 'meal')} a day, down from about ${half(before)}.` : `You log about ${n(Number(half(now)), 'meal')} a day now, down from about ${half(before)} before.`} ${mealless ? `On ${bare === fort ? 'every one' : bare} of ${last14} you logged something else and no meal.` : 'The log can\'t tell us why.'}`)
  if (unlogged && !mealless) parts.push(lately.days === 0 ? 'No meal has been logged in two weeks.' : `Meals were logged on only ${n(lately.days, 'day')} of ${blank ? two : 'the last two weeks'}.`)
  if (unrated && !unlogged && !mealless) parts.push(`${lately.rated === 0 ? 'No meal has' : `Only ${n(lately.rated, 'meal')} ${lately.rated === 1 ? 'has' : 'have'}`} been rated in ${two}.`)
  if (unrated) parts.push(`Our warning for not eating needs those ratings, so right now it can't see.`)
  // The weight she has just given us is not asked for again.
  if (age === null) parts.push('No weight has been logged.')
  else if (age > 28) parts.push(`The last weight is ${n(age, 'day')} old.`)
  return [{
    key: 'cannot_see_eating', kind: 'cannot_see_eating', title: down ? `Is ${name} eating less, or are you logging less?` : `We can't see how much ${name} is eating`, strength: 'early', trail: [],
    says: parts.join(' '), maybe: down && !mealless ? 'Fewer, bigger meals would look like this too.' : null,
    settle: `Log every meal for three days, and how much of it went. If ${she} ${she === 'they' ? 'are' : 'is'} leaving food or turning it down, call your vet now and don't wait for the log.${isCat ? ' For a cat, one day without food is enough to call.' : ''}`,
    points: { sign: null, at: 'eating', way: 'unseen' }, facts: { ...facts, weightAge: age ?? -1 },
  }]
}
