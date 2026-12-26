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

import { atLeast, atLeastOf, hitsTo, missesTo, newStake, play, slideShare, worth, type Stake } from './clueMath.ts'
import { DAY, HOUR, MIN, type ClueDose, type ClueSign, type Form, type Known, type Sitting } from './clueRecord.ts'
import { DEFAULT_MEAL_TIMING_CONFIG } from '../../lib/mealTiming.ts'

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
  /** 'early': not confirmed. 'firm': it kept coming true. */
  strength: 'early' | 'firm'
  /** Each time the clue was tested, in order: did it fit? The tier counts the ones since it was first shown. */
  trail: { at: number; fit: boolean }[]
  /** What the test set scores: the thing the clue points at. */
  points: { sign: string | null; at: string; way: 'comes_first' | 'fewer' | 'more' | 'same' | 'cannot_tell' | 'too_soon' | 'new_before' | 'too_many' | 'started' | 'unseen' | 'unweighed' }
  facts: Record<string, number | string>
}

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
  /** A food is named when it was there at least this often, and when its share of her meals would put it
   *  there that often at most 1 time in 7. Below that the clue gives the tally and names none. Both are
   *  read over the vomits that came while the food was on the menu: her share of it in the four weeks
   *  before each one, so a change of diet does not blur it. */
  nearlyAlways: 0.8,
  nameAt: 0.15,
  /** A meal typed in this close to the vomit was typed in because of it. */
  sameSittingMinutes: 2,
  /** How far back "how often does she get this food" looks: four weeks is long enough for a share and
   *  short enough to follow a change of diet. */
  shareDays: 28,
  minSittingsForShare: 15,
  /** A clue goes quiet once this long passes with nothing new to say about it. */
  restDays: 45,
  /** "The day before": a day and a half covers the meals of the day before whatever hour the sign comes. */
  beforeHours: 36,
  /** A bad spell starts after this many clear logged days. */
  clearDays: 2,
  /** A treatment's days are one run while doses are no further apart than this (every other day
   *  dosing, plus one missed). */
  runGapDays: 4,
  /** A medicine is judged on set days, not every evening: looking nightly finds luck. Four and eight
   *  weeks in, once it has stopped, and three weeks after that. */
  lookDays: [28, 56],
  lookAfterDays: 21,
  /** The fortnight before a first dose is left out: medicines are started in bad patches, so counting
   *  it flatters every one of them. */
  runUpDays: 14,
  /** Below this many bouts expected on the drug if it did nothing, no answer. At 3, none at all would
   *  happen by luck 1 time in 20. */
  expectAtLeast: 3,
  /** How special a treatment's days must be among the same days slid along the record: 1 in 20 on a set
   *  day for the sign it was given for. When nobody said what it is for, 1 in 40 shared between the signs
   *  she has, since each sign is another chance for luck. A sign she rarely had before (under one a fortnight) that starts on a medicine is the
   *  exception: that is how side effects look, so it is checked every night, at 1 in 50. */
  slideAt: 0.05,
  sideEffectAt: 0.02,
  rareBefore: 1 / 14,
  /** A sign logged in the three days before the first dose, on at least half of the courses, is why the
   *  drug was given and not what the drug did. */
  justBeforeDays: 3,
  cameFirst: 0.5,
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
  /** This many new things in the two weeks before a bad spell and no one of them can be blamed. */
  tooMany: 3,
  /** Near misses luck alone should have made by now, this close: at most this many. */
  luckyNear: 0.15,
  /** A clue that compared many things in the log at once is held to a higher stake. */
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
}
export const signWord = (t: string): { is: string; one: string; many: string } => SIGN_WORD[t] ?? { is: t.replace(/_/g, ' '), one: t.replace(/_/g, ' '), many: `${t.replace(/_/g, ' ')}s` }
export const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1)
export const n = (k: number, one: string, many = `${one}s`): string => `${k} ${k === 1 ? one : many}`
const inTen = (x: number): string => (x >= 0.95 ? 'nearly all' : x < 0.05 ? 'very few' : `about ${Math.max(1, Math.round(x * 10))} in 10`)
const oneIn = (x: number): string => (x >= 0.3 ? `about ${Math.round(x * 10)} times in 10` : `about 1 time in ${Math.max(2, Math.round(1 / Math.max(x, 0.02)))}`)
const round = (x: number): number => (Number.isFinite(x) ? Math.round(x * 100) / 100 : 999)
const half = (x: number): string => (x >= 2.75 ? String(Math.round(x)) : (Math.round(x * 2) / 2).toString())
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
const pron = (k: Known): { she: string; her: string } =>
  k.rec.pet.sex === 'female' ? { she: 'she', her: 'her' } : k.rec.pet.sex === 'male' ? { she: 'he', her: 'his' } : { she: 'they', her: 'their' }

/** Every clue the record supports tonight, strongest reason to look first. `held`: clues shown on an
 *  earlier evening, so one that fades is dropped out loud instead of blinking off. */
export function readClues(k: Known, held: ReadonlySet<string> = new Set()): Clue[] {
  const blind = cannotSeeEating(k)
  return [...blind, ...(blind.length ? [] : noWeight(k)), ...whatWasNew(k), ...newKind(k), ...rightAfter(k, held), ...isItWorking(k), ...dayBefore(k, held)]
}

// ─── 1. What comes right after ────────────────────────────────────────────────────────────────

/** How often a food was there, against how often its share of her meals would put it there. */
interface Tally { on: number; hits: number; expect: number }
interface Bet { key: string; name: string; stake: Stake; hits: number; plays: number; share: number; trail: { at: number; fit: boolean }[]; hourTied: number }
const newBet = (key: string, name: string): Bet => ({ key, name, stake: newStake(), hits: 0, plays: 0, share: 0, trail: [], hourTied: 0 })

/**
 * Two questions, kept apart, because the log can answer the first long before the second.
 *
 * SOON AFTER EATING? Every vomit someone can time is one play: did it land within half an hour of a
 * meal more often than the clock would put it there? Meals cover a small part of the day, so three or
 * four are enough. A meal typed in because of the vomit still happened, so it counts, but an owner who
 * adds meals that way may be missing others, so for her the clock is given twice the meals she logged.
 *
 * THE FOOD, OR JUST EATING? Of those, did the food come first more often than its share of her meals?
 * Only meals typed in BEFORE the vomit count here: one added because of it says which meals get
 * forgotten, not which ones come first. This takes far longer, and until it is settled the clue says so.
 */
export function rightAfter(k: Known, held: ReadonlySet<string> = new Set()): Clue[] {
  const forms = new Map<string, Bet>((['dry', 'wet', 'treat'] as Form[]).map((f) => [f, newBet(f, FORM_WORD[f])]))
  const foods = new Map<string, Bet>()
  const soon: { at: number; sit: Sitting; late: boolean }[] = []
  const tallies = new Map<string, Tally>()
  let time = newStake()
  let timed = 0
  let byClock = 0
  const trail: Clue['trail'] = []

  for (const v of k.bouts('vomit')) {
    if (!v.timed) continue
    const past = k.sittings.filter((s) => s.start < v.at && s.start >= v.at - C.shareDays * DAY)
    const days = new Set(past.map((s) => k.day(s.start))).size
    if (days < 7) continue
    const sit = lastSitting(k.sittings, v.at)
    const hit = sit !== null && v.at - sit.end <= C.soonMinutes * MIN
    const late = hit && (sit.typed >= v.at || v.typed - sit.typed < C.sameSittingMinutes * MIN)
    const clock = Math.min(0.5, ((past.length / days) * C.soonMinutes * 2) / (24 * 60)) // twice the logged meals
    timed += 1
    byClock += clock
    time = play(time, clock, hit)
    trail.push({ at: v.at, fit: hit })
    if (!hit) continue
    soon.push({ at: v.at, sit, late })
    const others = past.filter((s) => s !== sit)
    const count = (key: string, has: (s: Sitting) => boolean): void => {
      const share = others.filter(has).length / Math.max(1, others.length)
      if (!onMenu(share)) return
      const t = tallies.get(key) ?? { on: 0, hits: 0, expect: 0 }
      tallies.set(key, { on: t.on + 1, hits: t.hits + (has(sit) ? 1 : 0), expect: t.expect + share })
    }
    for (const f of forms.keys()) count(`form:${f}`, (s) => s.forms.has(f as Form))
    for (const id of new Set(others.flatMap((s) => [...s.foods]))) count(`food:${id}`, (s) => s.foods.has(id))
    const live = past.filter((s) => s.live && s.start < sit.start)
    if (late || live.length < C.minSittingsForShare) continue
    const near = live.filter((s) => { const h = Math.abs(s.hour - sit.hour); return Math.min(h, 24 - h) <= 2 })
    const bet = (b: Bet, has: (s: Sitting) => boolean): void => {
      const share = live.filter(has).length / live.length
      if (!onMenu(share)) return
      const fit = has(sit)
      b.stake = play(b.stake, share, fit)
      b.plays += 1
      b.share += share
      b.trail.push({ at: v.at, fit })
      if (!fit) return
      b.hits += 1
      if (near.length >= 5 && near.filter(has).length / near.length > 0.9) b.hourTied += 1
    }
    for (const [f, b] of forms) bet(b, (s) => s.forms.has(f as Form))
    for (const s of live) for (const id of s.foods) if (!foods.has(id)) foods.set(id, newBet(id, k.label.get(id) ?? id))
    for (const [id, b] of foods) bet(b, (s) => s.foods.has(id))
  }
  const last = soon[soon.length - 1]
  const key = 'right_after'
  if (!last || soon.length < 3 || !(worth(time) >= C.showAt || (held.has(key) && worth(time) > C.dropAt)) || k.now - last.at > C.restDays * DAY) return []

  // Which food, if one was there nearly every time. The kind of food first; the exact food only when it
  // explains the vomits clearly better than its kind does.
  const { name } = k.rec.pet
  const { her } = pron(k)
  const now = k.sittings.filter((s) => s.start >= k.now - C.shareDays * DAY)
  const still = (level: 'form' | 'food', id: string): boolean => now.length === 0 || onMenu(Math.min(0.95, now.filter((s) => (level === 'form' ? s.forms.has(id as Form) : s.foods.has(id))).length / now.length))
  const pick = <T extends string>(m: Map<T, Bet>, level: 'form' | 'food'): { bet: Bet; count: number; on: number; share: number } | undefined =>
    [...m].flatMap(([id, bet]) => {
      const t = tallies.get(`${level}:${id}`)
      return t && still(level, id) ? [{ bet, count: t.hits, on: t.on, share: t.expect / t.on }] : []
    })
      .filter((x) => x.count >= 3 && x.count / x.on >= C.nearlyAlways && atLeastOf(x.count, x.on, x.share) <= C.nameAt)
      .sort((x, y) => worth(y.bet.stake) - worth(x.bet.stake) || y.count - x.count)[0]
  const form = pick(forms as Map<Form, Bet>, 'form')
  const food = pick(foods, 'food')
  const top = food && (!form || worth(food.bet.stake) > 3 * worth(form.bet.stake)) ? { ...food, exact: true } : form ? { ...form, exact: false } : null
  const after = soon.filter((x) => x.late).length
  const lead = `${soon.length} of the ${timed} vomits we could time came within half an hour of eating. By the clock alone it would be about ${Math.max(1, Math.round(byClock))}.`
  if (!top) {
    const each = [...forms.keys()].map((f) => ({ f: f as Form, c: soon.filter((x) => x.sit.forms.has(f as Form)).length })).filter((x) => x.c > 0).sort((x, y) => y.c - x.c)
    const lead1 = each[0]
    const usual = lead1 ? k.sittings.filter((s) => s.start >= soon[0].at - C.shareDays * DAY) : []
    const share1 = lead1 ? usual.filter((s) => s.forms.has(lead1.f)).length / Math.max(1, usual.length) : 0
    const tally = !lead1 ? '' : lead1.c === soon.length ? `All ${soon.length} came after ${FORM_WORD[lead1.f]}, but so ${share1 >= 0.5 ? 'do' : 'does'} ${inTen(share1)} of ${her} meals, so we can't blame it yet.` : `${cap(listOf(each.map((x) => `${FORM_WORD[x.f]} came first ${n(x.c, 'time')}`)))}.`
    return [{
      key, kind: 'right_after', title: 'Sick soon after eating', strength: 'early', trail,
      says: `${lead} ${tally}`,
      maybe: 'Eating too fast can do this. So can trouble in the food pipe, where food slides back up with no heaving.',
      settle: 'Film the next one, or note whether there was heaving and whether the food looked chewed. That tells your vet which of the two it is.',
      points: { sign: 'vomit', at: 'any', way: 'comes_first' }, facts: { soon: soon.length, timed, clock: round(byClock), stake: round(worth(time)), loggedAfter: after },
    }]
  }
  const { bet, count, on, exact, share } = top
  const w = 0.5 / (exact ? foods.size : forms.size)
  const contrast = bet.plays ? w * worth(bet.stake) : 0
  const settled = contrast >= 1 && 0.5 * mean(forms) + 0.5 * mean(foods) >= C.firmAt
  const more = Math.min(12, hitsTo(bet.stake, Math.max(share, 0.05), C.firmAt, w))
  // Pace of the vomits this food explains, over the last eight weeks it was on the menu.
  const mineNow = soon.filter((x) => (exact ? x.sit.foods.has(bet.key) : x.sit.forms.has(bet.key as Form)) && k.now - x.at <= C.longDays * DAY)
  const eaten = k.sittings.filter((s) => (exact ? s.foods.has(bet.key) : s.forms.has(bet.key as Form)) && k.now - s.start <= C.longDays * DAY)
  const weeksOn = eaten.length ? Math.max(1, (k.now - eaten[0].start) / (7 * DAY)) : 0
  const weeks = weeksOn > 0 && mineNow.length >= 3 ? Math.max(C.testWeeks[0], Math.ceil(C.testExpects / (mineNow.length / weeksOn))) : Infinity
  const { she } = pron(k)
  const test = weeks <= C.testWeeks[1] ? `To find out for sure, ask your vet about ${weeks} weeks without ${bet.name}, with everything else the same, and what to feed instead. If nothing changed, we would count about ${C.testExpects} of these in that time. None would point at ${bet.name}. If they carry on, it is more likely how ${she} ${she === 'they' ? 'eat' : 'eats'}.` : undefined
  const what = on < soon.length ? `${bet.name} was on the menu for ${on} of those, and ${count === on ? `all ${count}` : count} came after it` : `${count === on ? `all ${count}` : `${count} of those ${on}`} came after ${bet.name}`
  return [{
    key, kind: 'right_after', title: `Sick soon after ${bet.name}`, strength: settled ? 'firm' : 'early', trail: settled ? bet.trail : trail,
    says: `${lead} ${cap(what)}.`,
    maybe: settled
      ? (bet.hourTied >= 0.8 * bet.hits ? `At that hour it is nearly always ${bet.name}, so it could be the hour and not the food.` : `It could be how fast ${name} eats it, or one thing in it, and not ${bet.name} as such.`)
      : share >= 0.3 ? `${cap(inTen(share))} of ${her} meals ${exact ? 'include it' : `are ${bet.name}`} anyway, so it could be eating fast and not the food.` : `It could be how fast ${name} eats it, or the hour it is given.`,
    settle: settled ? `It is ${bet.name} more than its share of ${her} meals, and it has kept coming true. Show this to your vet.` : `Log each meal as you put it down, before anything happens. ${cap(n(more, 'more time'))} like this would show it is the food. ${after > 0 ? `${after} so far had the food logged afterwards, which can't show that. ` : ''}If they start to follow other food, we will say so.`,
    ...(test ? { test } : {}),
    points: { sign: 'vomit', at: exact ? `food:${bet.key}` : `form:${bet.key}`, way: 'comes_first' },
    facts: { soon: soon.length, timed, clock: round(byClock), stake: round(worth(time)), count, on, hits: bet.hits, plays: bet.plays, share: round(share), contrast: round(contrast), loggedAfter: after, toFirm: more, hourTied: bet.hourTied, testWeeks: weeks === Infinity ? -1 : weeks },
  }]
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
export function dayBefore(k: Known, held: ReadonlySet<string> = new Set()): Clue[] {
  const out: Clue[] = []
  const back = C.beforeHours * HOUR
  const marks = occasional(k)
  for (const type of ['vomit', 'diarrhea', 'itch', 'scratch', 'skin_reaction', 'cough']) {
    const starts = spellStarts(k, type)
    if (starts.length < 3) continue
    const covered = k.covered(type)
    const bets = new Map<string, Bet & { block: number }>()
    for (const v of starts) {
      const d = k.day(v.at)
      for (const m of marks) {
        if (m.key === `sign:${type}`) continue
        const inWindow = (t: number): Mark['at'][number] | undefined => m.at.find((e) => e.at < t && e.at >= t - back && e.typed < t)
        // How often is it there on an ordinary day: the same span of hours, ending at the same time,
        // on every other logged day of the last eight weeks.
        let days = 0
        let with_ = 0
        for (let q = 2; q <= 56; q += 1) {
          if (!covered.has(d - q) || !covered.has(d - q - 1)) continue
          const t = v.at - q * DAY
          if (t - back < m.since) break
          days += 1
          if (inWindow(t)) with_ += 1
        }
        if (days < 20) continue
        const share = with_ / days
        if (share < 0.02 || share > 0.6) continue
        const b = bets.get(m.key) ?? { ...newBet(m.key, m.name), block: -1 }
        const hit = inWindow(v.at)
        if (hit && hit.block === b.block) continue // one stretch of a food can only count once
        b.stake = play(b.stake, share, hit !== undefined)
        b.plays += 1
        b.share += share
        b.trail.push({ at: v.at, fit: hit !== undefined })
        if (hit) {
          b.hits += 1
          b.block = hit.block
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
    out.push({
      key, kind: 'day_before', title: sign ? `${cap(top.name)} often comes the day before` : `${cap(top.name)}, then ${w.is}`, strength: firm ? 'firm' : 'early', trail: top.trail,
      says: `${k.rec.pet.name} had ${n(top.plays, 'bad spell')} of ${w.is} we could check. ${top.hits === top.plays ? 'All of them' : `${top.hits} of them`} started within a day and a half of ${top.name}. On an ordinary day that is there ${oneIn(share)}.`,
      maybe: sign ? 'This may be the start of the bad day and not its cause. That still makes it an early sign to watch for.' : `Something that goes with ${top.name} could be the real reason. We compared ${n(bets.size, 'thing')} to find this one.`,
      settle: firm ? 'This has kept coming true. Show it to your vet.' : `Log ${top.name} every time, on good days too. ${cap(n(more, 'more bad spell'))} like this would settle it. If ${miss === 1 ? 'the next one starts' : `the next ${miss} start`} without it, we will drop it.`,
      points: { sign: type, at: top.key, way: 'comes_first' },
      facts: { hits: top.hits, plays: top.plays, share: round(share), stake: round(total), looked: bets.size, toFirm: more, toDrop: miss },
    })
  }
  return out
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

interface Run { from: number; to: number; doses: ClueDose[]; open: boolean }

/** A drug's stretches of days, from the doses; from the course dates when no dose was logged. */
export function runsOf(k: Known, drug: string): Run[] {
  const doses = k.doses.filter((d) => d.drug === drug)
  const runs: Run[] = []
  for (const d of doses) {
    if (d.taken === 'none') continue
    const day = k.day(d.at)
    const r = runs[runs.length - 1]
    if (r && day - r.to <= C.runGapDays) r.to = day
    else runs.push({ from: day, to: day, doses: [], open: false })
  }
  if (runs.length === 0) {
    for (const c of k.courses.filter((x) => x.drug === drug)) runs.push({ from: k.day(c.from), to: c.to !== null && c.to <= k.now ? k.day(c.to) : k.today, doses: [], open: c.to === null || c.to > k.now })
  }
  for (const r of runs) {
    r.doses = doses.filter((d) => k.day(d.at) >= r.from && k.day(d.at) <= r.to)
    if (k.today - r.to < C.runGapDays) r.open = true
  }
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

interface Line { sign: string; way: 'more' | 'fewer' | 'same' | 'cannot_tell'; on: number; onDays: number; off: number; offDays: number; ratio: number; slide: number; sideEffect?: boolean; /** It was already up before the first dose. */ cameFirst?: boolean }

/**
 * What a treatment is and is not doing, sign by sign: bouts on its days against bouts off them, over
 * logged days only. Early on, the honest answer is how long it would take to know.
 */
export function isItWorking(k: Known): Clue[] {
  const out: Clue[] = []
  const drugs = new Map<string, string>()
  const local = new Set([...k.doses, ...k.courses].filter((d) => d.local).map((d) => d.drug))
  for (const d of k.doses) drugs.set(d.drug, d.label)
  for (const c of k.courses) if (!drugs.has(c.drug)) drugs.set(c.drug, c.label)
  for (const [drug, label] of drugs) {
    // What the owner said it is for. A medicine that stays in the ear or on the skin is judged on that
    // sign or not at all.
    const forSign = k.courses.filter((c) => c.drug === drug && c.forSign).pop()?.forSign ?? null
    if (local.has(drug) && !forSign) continue
    const runs = runsOf(k, drug).filter((r) => r.to - r.from >= 3 || r.open)
    if (runs.length === 0) continue
    const latest = runs[runs.length - 1]
    if (k.today - latest.to > C.restDays) continue
    const look = lookDay(runs, k.today)
    const lines: Line[] = []
    let wait: { sign: string; none: number; half: number; rate: number } | null = null
    const types = [...new Set(k.signs.map((s) => s.type))].filter((t) => k.bouts(t).length >= 3 && (!local.has(drug) || t === forSign))
    // The verdict is about the sign the medicine is for; the others are only watched for getting worse. When
    // nobody said what it is for, every sign is a chance for luck, so the bar goes up and the clue asks.
    const known = forSign !== null && types.includes(forSign)
    const slideAt = known ? C.slideAt : C.slideAt / (2 * Math.max(1, types.length))
    for (const type of types) {
      const covered = k.covered(type)
      const boutDays = new Map<number, number>()
      for (const b of k.bouts(type)) boutDays.set(k.day(b.at), (boutDays.get(k.day(b.at)) ?? 0) + 1)
      const first = Math.max(runs[0].from - 90, k.day(k.feeds[0]?.at ?? k.now))
      const read = (until: number): Line & { expected: number; rate: number } => {
        const mark: number[] = []
        const count: number[] = []
        for (let d = first; d <= until; d += 1) {
          if (!covered.has(d)) continue // a day with only the sign on it would count bad days and miss quiet ones
          mark.push(runs.some((r) => d >= r.from && d <= r.to) ? 1 : runs.some((r) => d < r.from && d >= r.from - C.runUpDays) ? -1 : 0)
          count.push(boutDays.get(d) ?? 0)
        }
        const sum = (m: number): number => count.reduce((a, c, i) => a + (mark[i] === m ? c : 0), 0)
        const len = (m: number): number => mark.filter((x) => x === m).length
        const onDays = len(1)
        const offDays = len(0)
        const rate = offDays ? sum(0) / offDays : 0
        const expected = rate * onDays
        const s = onDays >= 3 && offDays >= 14 ? slideShare(mark, count) : { fewer: 1, more: 1 }
        const ratio = expected > 0 ? sum(1) / expected : sum(1) > 0 ? Infinity : 1
        const base = { sign: type, on: sum(1), onDays, off: sum(0), offDays, ratio, expected, rate }
        if (offDays < 14) return { ...base, way: 'cannot_tell', slide: -1 }
        // Already up in the fortnight before the first dose, a sign is what the medicine was given for, not
        // what it did. People give a cat an allergy pill because she is sneezing.
        const began = runs.filter((r) => r.from <= until)
        const already = began.filter((r) => { for (let q = 1; q <= C.justBeforeDays; q += 1) if (boutDays.has(r.from - q)) return true; return false }).length
        const cameFirst = ratio > 1 && already > 0 && already >= C.cameFirst * began.length
        const sideEffect = rate < C.rareBefore && !cameFirst
        if (base.on >= 4 && ratio >= 2 && !cameFirst && s.more <= (sideEffect ? C.sideEffectAt : slideAt)) return { ...base, way: 'more', slide: s.more, sideEffect }
        if (known && type !== forSign) return { ...base, way: 'cannot_tell', slide: expected >= C.expectAtLeast ? 1 : -1 }
        if (expected >= C.expectAtLeast && ratio <= 0.6 && s.fewer <= slideAt) return { ...base, way: 'fewer', slide: s.fewer }
        if (onDays >= C.sameDays && ratio >= 0.7 && ratio <= 1.5 && atLeast(base.on, expected / 2) <= C.sameAt) return { ...base, way: 'same', slide: Math.min(s.fewer, s.more) }
        return { ...base, way: 'cannot_tell', cameFirst, slide: expected >= C.expectAtLeast ? Math.min(s.fewer, s.more) : -1 }
      }
      // A new sign on a drug is said as soon as it shows. Everything else waits for a set day.
      const tonight = read(k.today)
      const set = look.day >= 0 ? read(look.day) : null
      if (tonight.way === 'more' && tonight.sideEffect) lines.push(tonight)
      else if (set && set.slide >= 0) lines.push(set)
      else if (tonight.rate > 0 && tonight.off >= 3 && latest.open && (!known || type === forSign)) {
        // Days on it before "none at all" (3 expected) or "half as many" (about 12 expected) would stand out.
        const none = Math.ceil(C.expectAtLeast / tonight.rate)
        if (!wait || none < wait.none) wait = { sign: type, none, half: Math.ceil(12 / tonight.rate), rate: tonight.rate }
      }
    }
    const fair = fairTest(k, drug, runs)
    if (lines.length > 0) {
      const order = { more: 0, fewer: 1, same: 2, cannot_tell: 3 }
      const mine = (l: Line): number => (l.sign === forSign ? 0 : 1)
      lines.sort((a, b) => order[a.way] - order[b.way] || mine(a) - mine(b) || a.slide - b.slide)
      const lead = lines[0]
      const back = comesBack(k, lead.sign, runs)
      const firm = (lead.way === 'fewer' || lead.way === 'more') && lead.slide <= C.sideEffectAt && back.runs >= 2 && back.after === back.runs
      const w = signWord(lead.sign)
      const many = (c: number, l: Line): string => (c === 0 ? `none logged` : String(c))
      const pair = (l: Line): string => `${cap(signWord(l.sign).is)}: ${many(l.on, l)} in ${l.onDays} logged days on it, ${many(l.off, l)} in ${l.offDays} off it`
      const cameBack = back.after > 0 && lead.way === 'fewer' ? ` It came back ${back.runs === 1 ? 'after the last dose' : `after ${back.after} of ${back.runs} courses`}.` : ''
      const words = {
        fewer: { title: `Less ${w.is} on ${label}`, maybe: 'Bad patches also end on their own. We left out the two weeks before the first dose for that reason.', settle: `Less is not fixed: a medicine can quiet ${w.is} and leave the cause. Log every day for three weeks after the last dose, even quiet ones. If it comes back, your vet needs to know.` },
        more: {
          title: `More ${w.is} on ${label}`,
          maybe: lead.sign === forSign ? `${cap(label)} is given for the ${w.is}, so bad days bring on doses. That alone can make this look true.` : `It could be a bug, or the illness ${label} was given for, and not ${label}.`,
          settle: `${forSign === null ? `Tell us what ${label} is for. If you give it for the ${w.is}, that explains this. If not, tell your vet now.` : 'Tell your vet about this now.'} Ask before you stop or change ${label}.`,
        },
        same: { title: `No change in ${w.is} on ${label} yet`, maybe: null, settle: 'Ask your vet what should have changed by now. Keep giving it until you have asked.' },
        cannot_tell: { title: `${cap(label)}: we can't tell yet`, maybe: lead.cameFirst ? `The ${w.is} was already there in the days before the first dose, so it may be why ${label} was given.` : 'A gap this size can be luck.', settle: 'Log every day through the course and for three weeks after it. Ask your vet before starting another one, so the next is a fair test.' },
      }[lead.way]
      out.push({
        key: `is_it_working:${drug}`, kind: 'is_it_working', strength: firm ? 'firm' : 'early', trail: [], title: words.title,
        says: `${cap(lines.slice(0, 2).map(pair).join('. '))}.${cameBack}`,
        maybe: lead.way === 'more' || lead.cameFirst ? words.maybe : fair[0] ?? words.maybe,
        settle: forSign !== null || (lead.way !== 'cannot_tell' && lead.way !== 'same') ? words.settle
          : `Tell us what ${label} is for, and we will watch that sign first. ${lead.way === 'same' ? 'Keep giving it until you have asked your vet what should have changed by now.' : 'Then log every day through the course and for three weeks after it.'}`,
        points: { sign: lead.sign, at: `drug:${drug}`, way: lead.way },
        facts: { on: lead.on, onDays: lead.onDays, off: lead.off, offDays: lead.offDays, ratio: round(lead.ratio), slide: round(lead.slide), runs: runs.length, cameBack: back.after, lines: lines.map((l) => `${l.sign}:${l.way}`).join(' '), fair: fair.join(' ') },
      })
    } else if (wait && latest.open && k.today - latest.from <= 28) {
      const w = signWord(wait.sign)
      const dayOn = k.today - latest.from + 1
      const due = Math.round(wait.rate * dayOn)
      out.push({
        key: `is_it_working:${drug}`, kind: 'is_it_working', title: `Too soon to judge ${label}`, strength: 'early', trail: [],
        says: `Day ${dayOn}. At ${k.rec.pet.name}'s usual pace we would count ${due < 1 ? 'one or none' : `about ${n(due, w.one, w.many)}`} by now even if it did nothing. It takes about ${span(wait.none)} on it to see ${w.is} stop, and about ${span(wait.half)} to see it halve.`,
        maybe: fair[0] ?? null,
        settle: `One log a day, even on quiet days. A day with nothing logged is a day we have to leave out.${look.next !== null ? ` Our next look is in ${n(look.next - k.today, 'day')}.` : ''}`,
        points: { sign: wait.sign, at: `drug:${drug}`, way: 'too_soon' },
        facts: { dayOn, none: wait.none, half: wait.half, fair: fair.length },
      })
    }
  }
  return out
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

/** What else would explain it: things that started the same week, and doses not taken. */
function fairTest(k: Known, drug: string, runs: Run[]): string[] {
  const out: string[] = []
  const starts = newThings(k).filter((s) => s.key !== `drug:${drug}` && runs.some((r) => Math.abs(s.day - r.from) <= 3))
  const names = [...new Set(starts.filter((s) => s.level !== 'protein').map((s) => s.name))]
  if (names.length > 0) out.push(`${listOf(names.slice(-2))} started the same week, so we can't tell which one did it.`)
  const all = runs.flatMap((r) => r.doses)
  const short = all.filter((d) => d.taken !== 'full').length
  if (all.length >= 5 && short / all.length >= 0.3) out.push(`${short} of ${all.length} doses were not fully taken, so this is not a full test of it.`)
  return out
}

// ─── 4. What was new, and a new kind ──────────────────────────────────────────────────────────

interface NewThing { key: string; level: 'food' | 'protein' | 'drug'; name: string; day: number; back: boolean }

/** Foods, proteins and medicines first seen, or back after three weeks away, once there are three
 *  weeks of meals to compare with. */
function newThings(k: Known): NewThing[] {
  const out: NewThing[] = []
  const seen = new Map<string, number>()
  const start = k.feeds[0] ? k.day(k.feeds[0].at) : k.today
  for (const f of k.feeds) {
    const d = k.day(f.at)
    const see = (key: string, level: NewThing['level'], name: string): void => {
      const prev = seen.get(key)
      if (d - start >= C.newAfterDays && (prev === undefined || d - prev >= C.newAfterDays)) out.push({ key, level, name, day: d, back: prev !== undefined })
      seen.set(key, d)
    }
    if (f.food !== 'unnamed') see(`food:${f.food}`, 'food', f.label)
    for (const p of f.proteins) see(`protein:${p}`, 'protein', p)
  }
  for (const [d, label] of new Map(k.doses.map((x) => [x.drug, x.label]))) runsOf(k, d).forEach((r, i) => out.push({ key: `drug:${d}`, level: 'drug', name: label, day: r.from, back: i > 0 }))
  return out.sort((a, b) => a.day - b.day)
}

interface Spell { from: number; day: number; bouts: ClueSign[] }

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
  while (i > 0 && k.now - bouts[i - 1].at <= 7 * DAY) i -= 1
  let spell: Spell | null = null
  for (; i >= 0 && i < bouts.length && !spell; i += 1) if (k.now - bouts[i].at <= 7 * DAY) spell = oddSpellAt(k, type, bouts, i)
  if (!spell) return null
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
    const all = newThings(k)
    const days = spell.day - k.day(k.feeds[0]?.at ?? k.now) - C.newAfterDays
    if (days < C.newAfterDays) continue
    let best: { thing: NewThing; lucky: number } | null = null
    const levels = new Set(all.map((t) => t.level))
    for (const level of levels) {
      const mine = all.filter((t) => t.level === level && t.day <= spell.day)
      const thing = mine[mine.length - 1]
      if (!thing || spell.day - thing.day > C.newWithinDays) continue
      // How many times should luck alone have put an odd spell this soon after something new, by now?
      // (new things so far) x (odd spells so far) x (days between, counting the first) / (days watched).
      const lucky = (new Set(mine.map((t) => t.day)).size * soFar * (spell.day - thing.day + 1) * levels.size) / days
      if (!best || lucky < best.lucky) best = { thing, lucky }
    }
    const w = signWord(type)
    const run = `${k.rec.pet.name} had ${n(spell.bouts.length, w.one, w.many)} in three days, more than in any three days of the last two months.`
    if (!best || best.lucky > C.luckyNear) {
      const lately = all.filter((t) => t.level !== 'protein' && t.day <= spell.day && spell.day - t.day <= C.newWithinDays)
      const names = [...new Set(lately.map((t) => t.name))]
      if (names.length < C.tooMany) continue
      out.push({
        key: `what_was_new:${type}:${spell.day}`, kind: 'what_was_new', title: `A run of ${w.is}, and too much was new to say why`, strength: 'early', trail: [],
        says: `${run} ${cap(n(names.length, 'thing'))} were new or came back in the two weeks before it${names.length > 3 ? ', the latest being ' : ': '}${listOf(names.slice(-3))}. With that many, one of them always comes first.`,
        maybe: 'It may be none of them. One run can be chance, or a bug.',
        settle: `Ask your vet what to hold still. One change at a time, with two or three weeks between, is the only way the next run can point at anything.`,
        points: { sign: type, at: 'many', way: 'too_many' },
        facts: { bouts: spell.bouts.length, things: names.length, lucky: best ? round(best.lucky) : -1 },
      })
      continue
    }
    const { thing } = best
    const gap = spell.day - thing.day
    out.push({
      key: `what_was_new:${type}:${spell.day}`, kind: 'what_was_new', title: `A run of ${w.is} after something new`, strength: 'early', trail: [],
      says: `${run} ${cap(thing.name)} ${thing.back ? 'came back' : 'was new'} ${gap === 0 ? 'the same day' : gap === 1 ? 'the day before' : `${gap} days before`} the first one.`,
      maybe: 'One run can be chance, or a bug, or something neither of us could see.',
      settle: thing.level === 'drug' ? `Tell your vet about this now, and ask before you stop or change ${thing.name}. Log every one until the run ends.` : `Log every meal until it stops. If ${thing.name} is ever given again, log the day it starts: a second run after it would say far more than this one.`,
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
  const kinds: { at: number; soon: boolean }[] = []
  for (const b of k.bouts('vomit')) {
    if (!b.timed) continue
    const s = lastSitting(k.sittings, b.at)
    if (s && b.at - s.end <= soonIn) { kinds.push({ at: b.at, soon: true }); continue }
    // "Not after a meal" only counts on a day whose meals look fully logged for this pet.
    const d = k.day(b.at)
    const usual = [...perDay].filter(([x]) => x < d && x >= d - C.shareDays).map(([, c]) => c).sort((x, y) => x - y)
    const mid = usual[Math.floor(usual.length / 2)] ?? 0
    if (usual.length >= 10 && (perDay.get(d) ?? 0) >= 0.75 * mid) kinds.push({ at: b.at, soon: false })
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
  return [{
    key: 'new_kind:vomit', kind: 'new_kind', title: 'A different kind of vomiting', strength: 'early', trail: [],
    says: `Before ${dateOf(late[0].at, k.rec.tz)}, ${soonBefore} of the ${before.length} vomits we could time came within half an hour of eating. ${late.length} since then did not. Two kinds can mean two causes, and one total hides that.`,
    maybe: 'A meal that was not logged would make a vomit look like this. We only counted days with your usual number of meals.',
    settle: 'When the next one comes, log what came up: food, foam, or yellow liquid. A short video helps your vet more than any count.',
    points: { sign: 'vomit', at: 'late', way: 'started' },
    facts: { late: late.length, soonBefore, before: before.length, mean: round(mean) },
  }]
}

// ─── 5. What the log can't see ───────────────────────────────────────────────────────────────

/**
 * Sick for weeks and never weighed. Slow weight loss is the one serious thing an owner cannot see day to
 * day, and no warning can speak without a number. This is a fact and not a guess, so it can't be wrong.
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
    const { her } = pron(k)
    const { name } = k.rec.pet
    return [{
      key: 'no_weight', kind: 'no_weight', title: last ? `No weight for ${name} since ${dateOf(last.at, k.rec.tz)}` : `No weight on file for ${name}`, strength: 'early', trail: [],
      says: `${cap(signWord(type).is)} was logged in ${weeks} of the last 8 weeks, and ${last ? `the last weight is ${n(k.today - k.day(last.at), 'day')} old` : 'there is no weight on file'}. Slow weight loss is hard to see day to day, and we can't warn you about it without a number.`,
      maybe: null,
      settle: `Weigh ${her === 'his' ? 'him' : her === 'their' ? 'them' : 'her'} this week, and again in four weeks on the same scale. If the number is lower, call your vet.`,
      points: { sign: type, at: 'weight', way: 'unweighed' },
      facts: { weeks, bouts: bouts.length, weightAge: last ? k.today - k.day(last.at) : -1 },
    }]
  }
  return []
}

// ─── 5b. Eating less, or logging less ──────────────────────────────────────────────────────────

/**
 * The "not eating" warning needs ratings. When an owner stops rating, or logs fewer meals, that
 * warning goes blind and nothing says so. This says so, and asks for the one number that settles it.
 */
export function cannotSeeEating(k: Known): Clue[] {
  const care = k.signs.some((s) => k.now - s.at <= 28 * DAY)
  if (!care || k.feeds.length < 40) return []
  const count = (from: number, to: number): { perDay: number; days: number; rated: number; feeds: number } => {
    const days = new Set<number>()
    let feeds = 0
    let rated = 0
    for (const f of k.feeds) {
      const d = k.day(f.at)
      if (d < from || d > to || f.form === 'treat') continue
      days.add(d)
      feeds += 1
      if (f.rating !== null) rated += 1
    }
    return { perDay: days.size ? feeds / days.size : 0, days: days.size, rated, feeds }
  }
  const t = k.today
  const lately = count(t - 13, t)
  const was = count(t - 55, t - 14)
  const rated = count(t - 27, t)
  const ratedWas = count(t - 111, t - 28)
  const usually = (ratedWas.rated / 84) * C.eatingWarningDays
  // Down by a third or more, and by more than an uneven logger's own ups and downs would give.
  const due = was.perDay * lately.days
  const dropped = was.days >= 14 && lately.days >= 7 && was.perDay >= 1.5 && lately.perDay <= 0.65 * was.perDay && 1 - atLeast(lately.feeds + 1, due) <= C.rare / 2
  const stopped = rated.feeds >= 20 && rated.rated < C.eatingWarningNeeds && usually >= 1.5 * C.eatingWarningNeeds
  if (!dropped && !stopped) return []
  const w = k.weights[k.weights.length - 1]
  const age = w ? k.today - k.day(w.at) : null
  const { her, she } = pron(k)
  const parts: string[] = []
  if (dropped) parts.push(`You log about ${half(lately.perDay)} meals a day now, down from about ${half(was.perDay)} last month.`)
  if (stopped) parts.push(`${rated.rated === 0 ? 'No meal has' : `Only ${n(rated.rated, 'meal')} ${rated.rated === 1 ? 'has' : 'have'}`} been rated in four weeks. Our warning for not eating needs those ratings, so right now it can't see.`)
  parts.push(`We can't tell which it is.${age === null ? ' There is no weight on file.' : ` The last weight is ${n(age, 'day')} old.`}`)
  return [{
    key: 'cannot_see_eating', kind: 'cannot_see_eating', title: `Is ${k.rec.pet.name} eating less, or are you logging less?`, strength: 'early', trail: [],
    says: parts.join(' '), maybe: null,
    settle: `A weight. It tells the two apart.${k.rec.pet.species === 'cat' ? ` Step on the scale holding ${her === 'his' ? 'him' : her === 'their' ? 'them' : 'her'}, then without.` : ''} If ${she} ${she === 'they' ? 'are' : 'is'} leaving food, call your vet and don't wait for the scale.`,
    points: { sign: null, at: 'eating', way: 'unseen' },
    facts: { now: round(lately.perDay), was: round(was.perDay), dropped: dropped ? 1 : 0, stopped: stopped ? 1 : 0, weightAge: age ?? -1 },
  }]
}
