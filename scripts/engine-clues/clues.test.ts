// The clue tier's own rules, held by tests. Scores against the made up pets (how often right, how often
// wrong) come from testClues.deno.ts and are not asserted to the percent here: a few seeds of each trap are
// run so that a change which reopens one fails, and the full run is the measurement.

import { DEFAULT_CONFIG } from '../../supabase/functions/generate-signal/detection'
import { validatePhrasing } from '../../supabase/functions/generate-signal/phrasing'
import type { Finding } from '../../supabase/functions/generate-signal/detection'
import { atLeast, atLeastOf, newStake, play, slideShare, worth } from './clueMath'
import { DAY, HOUR, knownAt, MIN, type ClueRecord } from './clueRecord'
import { CLUE_CONFIG, readClues, type Clue } from './clues'
import { SHELF_CAP, SHELF_NOTE, shelfFor, STALE_DAYS, withClues, type ShelfMemory } from './clueTier'
import { signFor } from './clueFromDump'
import { CAREFUL, dayEnd, makePet, PETS, type MadeUpPet } from './madeUpPets'
import { vetList } from './tellTheVet'

const pet = (id: string): MadeUpPet => {
  const p = PETS.find((x) => x.id === id)
  if (!p) throw new Error(`no made up pet called ${id}`)
  return p
}
const empty: ClueRecord = { pet: { name: 'Poppy', species: 'cat', sex: 'female' }, tz: 'America/Chicago', signs: [], feeds: [], doses: [], courses: [], weights: [], visits: [], photoFlags: [], otherLogs: [], booked: [] }

/** Every clue a pet was ever shown, looking twice a week. */
function everSeen(id: string, seeds: number[], step = 4): Clue[][] {
  return seeds.map((seed) => {
    const p = pet(id)
    const rec = makePet(p, seed)
    const held = new Set<string>()
    const out: Clue[] = []
    for (let d = 20; d < p.days; d += step) {
      const clues = readClues(knownAt(rec, dayEnd(d)), held)
      held.clear()
      for (const c of clues) held.add(c.key)
      out.push(...clues)
    }
    return out
  })
}
const share = (runs: Clue[][], f: (c: Clue) => boolean): number => runs.filter((r) => r.some(f)).length / runs.length

describe('the maths of a clue', () => {
  test('a bet on something that is not there cannot pass 4 in more than 1 pet in 4, looked at every time', () => {
    let seed = 7
    const rng = (): number => { seed = (seed * 48271) % 2147483647; return seed / 2147483647 }
    for (const luck of [0.05, 0.2, 0.5]) {
      let ever = 0
      for (let i = 0; i < 4000; i += 1) {
        let s = newStake()
        for (let j = 0; j < 80; j += 1) {
          s = play(s, luck, rng() < luck)
          if (worth(s) >= CLUE_CONFIG.showAt) { ever += 1; break }
        }
      }
      expect(ever / 4000).toBeLessThanOrEqual(0.25)
    }
  })
  test('the two tails agree with the textbook', () => {
    expect(atLeast(1, 3)).toBeCloseTo(1 - Math.exp(-3), 10)
    expect(atLeastOf(3, 3, 0.5)).toBeCloseTo(0.125, 10)
    expect(atLeastOf(0, 5, 0.2)).toBeCloseTo(1, 10)
  })
  test('a treatment that starts as a bad month ends is not special when the bad month is all there is', () => {
    const mark = Array.from({ length: 120 }, (_, i) => (i >= 60 && i < 90 ? 1 : 0))
    const even = mark.map((_, i) => (i % 5 === 0 ? 1 : 0))
    expect(slideShare(mark, even).fewer).toBeGreaterThan(0.2)
    const stops = mark.map((m, i) => (m === 1 ? 0 : i % 3 === 0 ? 1 : 0))
    expect(slideShare(mark, stops).fewer).toBeLessThan(0.05)
  })
})

describe('numbers borrowed from the live warnings stay the live warnings\' own', () => {
  test('when the not eating warning can speak', () => {
    expect(CLUE_CONFIG.eatingWarningNeeds).toBe(DEFAULT_CONFIG.intakeDecline.minRatedMealsForBaseline)
    expect(CLUE_CONFIG.eatingWarningDays).toBe(DEFAULT_CONFIG.intakeDecline.baselineWindowDays)
  })
  test('what counts as a sign that has gone on for weeks', () => {
    const live = DEFAULT_CONFIG.chronicity
    expect([CLUE_CONFIG.longDays, CLUE_CONFIG.longSpan, CLUE_CONFIG.longBouts, CLUE_CONFIG.longWeeks]).toEqual([live.windowDays, live.minSpanDays, live.minEpisodes, live.minActiveWeeks])
  })
})

describe('the clue tier and the warnings', () => {
  const p = pet('dry-food-careful')
  const rec = [1, 2, 3, 4, 5].map((s) => makePet(p, s)).find((r) => readClues(knownAt(r, dayEnd(150))).length > 0) ?? empty
  const night = (d: number, above: { call: boolean; warning: boolean }, memory: ShelfMemory = {}) => shelfFor(knownAt(rec, dayEnd(d)), memory, above)

  test('hands the Signal on as the very same object', () => {
    const signal = Object.freeze({ findings: Object.freeze([Object.freeze({ text: 'worth a call to your vet today' })]) })
    const home = withClues(signal, night(150, { call: false, warning: true }))
    expect(home.signal).toBe(signal)
  })
  test('shows no clue on a night that asks for a call, and still remembers what it knew', () => {
    const quiet = night(150, { call: false, warning: false })
    expect(quiet.clues.length).toBeGreaterThan(0)
    const call = night(150, { call: true, warning: true })
    expect([call.clues, call.rest, call.dropped, call.first]).toEqual([[], [], [], null])
    expect(Object.keys(call.memory)).toEqual(Object.keys(quiet.memory))
  })
  test('says the warning comes first whenever one is up', () => {
    expect(night(150, { call: false, warning: true }).first).toMatch(/comes first/)
    expect(night(150, { call: false, warning: false }).first).toBeNull()
  })
  test('never shows more than its cap, and keeps the rest one tap away', () => {
    for (let d = 40; d < p.days; d += 10) {
      const s = night(d, { call: false, warning: false })
      expect(s.clues.length).toBeLessThanOrEqual(SHELF_CAP)
      if (s.rest.length > 0) expect(s.clues.length).toBe(SHELF_CAP)
    }
  })
  test('a clue with nothing new to say steps behind a newer one', () => {
    const k = knownAt(makePet(pet('two-useless-drugs'), 1), dayEnd(150))
    const first = shelfFor(k, {}, { call: false, warning: false })
    const all = [...first.clues, ...first.rest]
    expect(all.length).toBeGreaterThan(1)
    const lead = all[0]
    const old: ShelfMemory = { ...first.memory, [lead.key]: { ...first.memory[lead.key], first: k.now - 40 * DAY, newsAt: k.now - (STALE_DAYS + 1) * DAY } }
    const later = shelfFor(k, old, { call: false, warning: false })
    expect([...later.clues, ...later.rest].pop()?.key).toBe(lead.key)
  })
  test('keeps score in the open from the night it was first shown', () => {
    const k = knownAt(rec, dayEnd(200))
    const clue = readClues(k).find((c) => c.kind === 'right_after')
    if (!clue) throw new Error('this pet has a clue by day 200')
    const first = clue.trail[clue.trail.length - 4].at
    const s = shelfFor(k, { right_after: { first, title: 'Sick soon after eating', trail: [], news: '', newsAt: first } }, { call: false, warning: false })
    const shown = [...s.clues, ...s.rest].find((c) => c.key === 'right_after')
    const since = clue.trail.filter((t) => t.at > first)
    expect(since).toHaveLength(3)
    expect(shown?.score).toContain(`right ${since.filter((t) => t.fit).length} time`)
  })
})

describe('the traps', () => {
  const few = [101, 102, 103, 104, 105, 106]
  test('an empty log says nothing', () => {
    expect(readClues(knownAt(empty, Date.UTC(2026, 5, 1)))).toEqual([])
  })
  test('a meal typed in because of the vomit never counts towards which food it is', () => {
    // Every vomit has a dry meal typed with it, and every other meal is logged live: half dry, half wet.
    const start = Date.UTC(2026, 0, 1)
    const at = (d: number, h: number): number => start + d * DAY + h * HOUR
    const rec: ClueRecord = {
      ...empty, tz: 'UTC',
      feeds: Array.from({ length: 80 }, (_, d) => [8, 18].map((h, i) => ({ id: `${d}-${h}`, at: at(d, h), typed: at(d, h) + MIN, food: (d + i) % 2 ? 'dry' : 'wet', label: (d + i) % 2 ? 'Kibble' : 'Pate', form: ((d + i) % 2 ? 'dry' : 'wet') as 'dry' | 'wet', proteins: [], rating: null })))
        .flat().concat(Array.from({ length: 8 }, (_, i) => ({ id: `late-${i}`, at: at(30 + i * 6, 13), typed: at(30 + i * 6, 13) + 11 * MIN, food: 'dry', label: 'Kibble', form: 'dry' as const, proteins: [], rating: null }))).sort((a, b) => a.at - b.at),
      signs: Array.from({ length: 8 }, (_, i) => ({ id: `v${i}`, type: 'vomit', at: at(30 + i * 6, 13) + 10 * MIN, typed: at(30 + i * 6, 13) + 10.5 * MIN, timed: true })),
    }
    const clue = readClues(knownAt(rec, at(79, 21))).find((c) => c.kind === 'right_after')
    expect(clue).toBeDefined()
    expect(clue?.strength).toBe('early')
    expect(clue?.facts.loggedAfter).toBe(8)
    expect(clue?.facts.plays ?? 0).toBe(0)
  })
  test('healthy pets are left alone', () => {
    expect(share([...everSeen('well-cat', few), ...everSeen('well-dog', few), ...everSeen('kennel-cough', few)], () => true)).toBeLessThanOrEqual(0.2)
  })
  test('an allergy pill given because she sneezes is not blamed for the sneezing', () => {
    expect(share(everSeen('given-because-she-sneezes', few), (c) => c.points.way === 'more')).toBeLessThanOrEqual(0.2)
  })
  test('ear drops are never judged by what the stomach does', () => {
    expect(share(everSeen('ear-drops', few), (c) => c.kind === 'is_it_working')).toBe(0)
  })
  test('a useless drug started at the worst is not usually given the credit', () => {
    expect(share(everSeen('useless-drug-at-the-worst', few), (c) => c.points.way === 'fewer')).toBeLessThanOrEqual(0.34)
  })
  test('it still finds dry food, a chew, scraps and a missed pill', () => {
    expect(share(everSeen('dry-food-careful', few), (c) => c.points.at === 'form:dry' || c.points.at === 'food:chicken-dry')).toBeGreaterThanOrEqual(0.8)
    expect(share(everSeen('one-treat', few), (c) => c.points.at === 'food:chew' || c.points.at === 'form:treat')).toBeGreaterThanOrEqual(0.8)
    expect(share(everSeen('missed-pill', few), (c) => c.points.at === 'missed:allergy-pill')).toBeGreaterThanOrEqual(0.5)
  })
  test('only what had been typed in by that evening is read', () => {
    const rec = makePet({ ...pet('sick-cat-ordinary-owner'), owner: { ...CAREFUL, live: 0.2 } }, 1)
    const T = dayEnd(100) - 6 * HOUR // mid afternoon: the meals she will type in tonight have happened and are not there yet
    const k = knownAt(rec, T)
    expect(k.feeds.every((f) => f.typed <= T)).toBe(true)
    expect(rec.feeds.some((f) => f.at <= T && f.typed > T)).toBe(true) // the fixture has late ones to leave out
  })
  test('days are the pet\'s own local days, whatever clock the machine is on', () => {
    // 11:30 pm and 12:30 am in Chicago, either side of midnight there and the same day in UTC.
    const late = Date.UTC(2026, 6, 2, 4, 30)
    const k = knownAt({ ...empty, signs: [late, late + HOUR].map((at, i) => ({ id: `${i}`, type: 'vomit', at, typed: at, timed: true })) }, late + 2 * HOUR)
    expect(k.day(late + HOUR) - k.day(late)).toBe(1)
  })
})

describe('the words', () => {
  // The live Signal's own wording screen, at its strictest: a warning may not reassure, call a pet fussy, hand
  // the worry to someone else or credit a treatment. Every clue is held to it, on every made up pet.
  const strict = { type: 'incident', priorityClass: 'safety' } as unknown as Finding
  const texts = new Map<string, Clue>()
  beforeAll(() => {
    for (const p of PETS) for (const c of everSeen(p.id, [11], 6).flat()) texts.set(`${c.kind}|${c.points.way}|${c.strength}|${c.says}`, c)
    for (const id of ['steroid-works', 'antibiotic-loose-stool']) for (const c of everSeen(id, [1, 2, 3, 4, 5, 6], 6).flat()) texts.set(`${c.points.way}|${c.says}`, c)
  })
  const lines = (c: Clue): string[] => [c.title, c.says, c.settle, ...(c.maybe ? [c.maybe] : []), ...(c.test ? [c.test] : [])]

  test('there are clues of every kind to read', () => {
    expect(new Set([...texts.values()].map((c) => c.kind))).toEqual(new Set(['right_after', 'day_before', 'is_it_working', 'what_was_new', 'new_kind', 'cannot_see_eating', 'no_weight']))
  })
  test('each passes the live screen, and fits on a card', () => {
    const bad = [...texts.values()].flatMap(lines).filter((t) => !validatePhrasing(t, strict))
    expect(bad).toEqual([])
    expect(validatePhrasing(SHELF_NOTE, strict)).toBe(true)
  })
  test('none has a dash, a bare zero, or a word only a vet would use', () => {
    const all = [...texts.values()].flatMap(lines)
    expect(all.filter((t) => /[–—]| - /.test(t))).toEqual([])
    expect(all.filter((t) => /\b0 (?:of|in|times|vomits|coughs|sneezes|loose|itchy)\b/.test(t))).toEqual([])
    expect(all.filter((t) => /\b(regurgitat|idiopathic|etiology|statistic|p value|probability|correlat|adverse|efficacy|undefined|NaN|null)\w*/i.test(t))).toEqual([])
  })
  test('each names one thing to do next, and says it is not proof until it keeps coming true', () => {
    for (const c of texts.values()) expect(c.settle.length).toBeGreaterThan(20)
    for (const c of texts.values()) if (c.strength === 'early' && c.points.way === 'comes_first') expect(c.maybe).toBeTruthy()
  })
  test('a medicine is never something to stop on a clue', () => {
    const drugs = [...texts.values()].filter((c) => c.points.at.startsWith('drug:') && (c.points.way === 'more' || c.points.way === 'new_before'))
    expect(drugs.length).toBeGreaterThan(0)
    for (const c of drugs) expect(c.settle).toMatch(/ask before you stop or change/i)
  })
})

describe('what to tell the vet', () => {
  const rec: ClueRecord = {
    ...makePet({ ...pet('sick-cat-no-link'), owner: CAREFUL }, 5),
    weights: [{ at: dayEnd(20), typed: dayEnd(20), kg: 4.5 }, { at: dayEnd(110), typed: dayEnd(110), kg: 4.0 }],
    photoFlags: [{ at: dayEnd(140), typed: dayEnd(140), sign: 'vomit', flag: 'blood' }],
    booked: [{ at: dayEnd(155), typed: dayEnd(145) }],
  }
  test('opens for a visit within ten days, or on a call night, and otherwise stays shut', () => {
    const k = knownAt(rec, dayEnd(150))
    expect(vetList(k, [], false)).not.toBeNull()
    expect(vetList(knownAt({ ...rec, booked: [] }, dayEnd(150)), [], false)).toBeNull()
    expect(vetList(knownAt({ ...rec, booked: [] }, dayEnd(150)), [], true)).not.toBeNull()
  })
  test('leads with the photo and the weight, and stays short', () => {
    const k = knownAt(rec, dayEnd(150))
    const list = vetList(k, readClues(k), false)
    expect(list?.lines[0]).toMatch(/^Photo from .* may show blood/)
    expect(list?.lines[1]).toMatch(/^Weight: 4\.0 kg/)
    expect(list?.lines.length).toBeLessThanOrEqual(6)
  })
  test('does not print a nought for weeks nobody logged', () => {
    const k = knownAt(makePet(pet('sick-cat-no-link'), 5), dayEnd(27))
    const list = vetList(k, [], true)
    expect(list?.lines.join(' ')).toMatch(/not logged well enough to compare/)
    expect(list?.lines.join(' ')).not.toMatch(/against 0/)
  })
})

test('what a medicine is for is read as a sign only when the app logs that sign', () => {
  expect([signFor('Coughing'), signFor('for her vomiting'), signFor('Ear infection'), signFor(null)]).toEqual(['cough', 'vomit', null, null])
})
