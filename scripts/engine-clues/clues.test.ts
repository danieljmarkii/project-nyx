// The clue tier's own rules, held by tests. Scores against the made up pets (how often right, how often
// wrong) come from testClues.deno.ts and are not asserted to the percent here: a few seeds of each trap are
// run so that a change which reopens one fails, and the full run is the measurement.

import { DEFAULT_CONFIG } from '../../supabase/functions/generate-signal/detection'
import { validatePhrasing } from '../../supabase/functions/generate-signal/phrasing'
import type { Finding } from '../../supabase/functions/generate-signal/detection'
import { atLeast, atLeastOf, jumped, newStake, play, slideShare, worth } from './clueMath'
import { DAY, HOUR, knownAt, MIN, type ClueRecord } from './clueRecord'
import { CLUE_CONFIG, readClues, type Clue } from './clues'
import { FIRST_ABOVE, SHELF_CAP, SHELF_NOTE, shelfFor, STALE_DAYS, withClues, type ShelfMemory } from './clueTier'
import { shortName, signFor } from './clueFromDump'
import { CAREFUL, dayEnd, makePet, PETS, type MadeUpPet } from './madeUpPets'
import { CALL_DAYS, vetList, VET_LINES } from './tellTheVet'
import { asksForTheVet } from './todaysEngine'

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
  test('a pace that has not changed is called a jump at most 1 time in 20, looking every evening of a long course', () => {
    let seed = 11
    const rng = (): number => { seed = (seed * 48271) % 2147483647; return seed / 2147483647 }
    for (const perDay of [0.03, 0.15, 0.5]) {
      let ever = 0
      for (let i = 0; i < 3000; i += 1) {
        let count = 0
        for (let d = 1; d <= 120; d += 1) {
          let left = Math.exp(-perDay)
          for (let u = rng(); u > left && left > 0; count += 1) u *= rng()
          if (jumped(count, perDay * d) >= CLUE_CONFIG.firmAt) { ever += 1; break }
        }
      }
      expect(ever / 3000).toBeLessThanOrEqual(0.05)
    }
    expect(jumped(3, 0.1)).toBeGreaterThan(CLUE_CONFIG.firmAt)
    expect(jumped(14, 5)).toBeGreaterThan(CLUE_CONFIG.firmAt)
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
  test('the week a call is counted over', () => {
    expect(CALL_DAYS).toBe(DEFAULT_CONFIG.reflection.windowDays)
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
      // A second clue goes behind "more" only when Home is full, or when it was set aside.
      if (s.clues.length < SHELF_CAP) for (const c of s.rest) expect(['unseen', 'unweighed', 'cannot_tell', 'fewer']).toContain(c.points.way)
    }
  })
  test('a clue with nothing new to say steps behind a newer one, and one that says fewer meals are going in never does', () => {
    const k = knownAt(makePet(pet('two-useless-drugs'), 1), dayEnd(150))
    const first = shelfFor(k, {}, { call: false, warning: false })
    const all = [...first.clues, ...first.rest]
    const eating = all.find((c) => c.facts.dropped === 1) as Clue
    const other = all.find((c) => c !== eating) as Clue
    const aged = (lead: Clue): ShelfMemory => ({ ...first.memory, [lead.key]: { ...first.memory[lead.key], first: k.now - 40 * DAY, newsAt: k.now - (STALE_DAYS + 1) * DAY } })
    const order = (memory: ShelfMemory): string[] => { const s = shelfFor(k, memory, { call: false, warning: false }); return [...s.clues, ...s.rest].map((c) => c.key) }
    expect(order(aged(other)).pop()).toBe(other.key)
    expect(order(aged(eating))[0]).toBe(eating.key)
    // The same for one of two that are both ordinary.
    const dry = knownAt(makePet(pet('dry-food-careful'), 1), dayEnd(150))
    const both = shelfFor(dry, {}, { call: false, warning: false })
    const lead = both.clues[0]
    const later = shelfFor(dry, { ...both.memory, [lead.key]: { ...both.memory[lead.key], first: dry.now - 40 * DAY, newsAt: dry.now - (STALE_DAYS + 1) * DAY } }, { call: false, warning: false })
    expect(both.clues.length + both.rest.length).toBeGreaterThan(1)
    expect([...later.clues, ...later.rest].pop()?.key).toBe(lead.key)
  })
  test('keeps score in the open from the night it was first shown', () => {
    const k = knownAt(rec, dayEnd(200))
    const clue = readClues(k).find((c) => c.kind === 'right_after')
    if (!clue) throw new Error('this pet has a clue by day 200')
    const first = clue.trail[clue.trail.length - 4].at
    const score = (at: string): string | null | undefined => {
      const s = shelfFor(k, { right_after: { first, title: 'Sick soon after eating', at, way: clue.points.way, trail: [], news: '', newsAt: first } }, { call: false, warning: false })
      return [...s.clues, ...s.rest].find((c) => c.key === 'right_after')?.score
    }
    const since = clue.trail.filter((t) => t.at > first)
    expect(since).toHaveLength(3)
    expect(score(clue.points.at)).toContain(`right ${since.filter((t) => t.fit).length} time`)
    // "Soon after eating" being right three times is not "after dry food" being right three times.
    expect(score('any')).toBeNull()
  })
})

describe('nobody reads the shelf and does less than the warning asks', () => {
  const up = { call: false, warning: true }
  const nothing = { call: false, warning: false }
  const all = (s: ReturnType<typeof shelfFor>): Clue[] => [...s.clues, ...s.rest]
  const onDrug = knownAt(makePet(pet('two-useless-drugs'), 2), dayEnd(66))
  const rec1 = [1, 2, 3, 4, 5].map((s) => makePet(pet('dry-food-careful'), s)).find((r) => readClues(knownAt(r, dayEnd(150))).some((c) => c.points.at === 'form:dry')) ?? empty

  test('a card that says the visit is still worth booking counts, though the Signal does not call it a warning', () => {
    expect(asksForTheVet([{ safety: false, text: "That isn't an all-clear. If you haven't been, the visit is still worth booking." }])).toBe(true)
    expect(asksForTheVet([{ safety: false, text: "We've logged 2 vomits for Rex this week, down from 3 last week." }])).toBe(false)
    expect(asksForTheVet([{ safety: false, text: "That isn't an all-clear. If you haven't yet, it's still worth a word with your vet." }])).toBe(true)
  })
  test('nothing asks for more weeks under a card that sends her to the vet', () => {
    expect(all(shelfFor(onDrug, {}, nothing)).some((c) => c.points.way === 'too_soon')).toBe(true)
    expect(all(shelfFor(onDrug, {}, up)).some((c) => c.points.way === 'too_soon')).toBe(false)
  })
  test('a medicine check prints what the log has, and stops asking for time when the sign has jumped', () => {
    const early = [1, 2, 3, 4, 5, 6].flatMap((s) => [104, 106, 108, 110, 112].flatMap((d) => readClues(knownAt(makePet(pet('antibiotic-loose-stool'), s), dayEnd(d))).filter((c) => /^Day \d+\./.test(c.says))))
    expect(early.every((c) => /^Day \d+\. (\d+ \D+ logged so far\. )?At /.test(c.says))).toBe(true)
    const jumped = early.filter((c) => c.facts.worse === 1)
    expect(jumped.length).toBeGreaterThan(0)
    for (const c of jumped) expect([c.title, c.settle].join(' ')).toMatch(/^More loose stool than usual since Antibiotic started .*Tell your vet about this now, and don't wait .*Ask before you stop or change/)
  })
  test('that one stays up under a card that sends her to the vet, and leads', () => {
    const k = [1, 2, 3, 4, 5, 6].flatMap((s) => [106, 108, 110, 112].map((d) => knownAt(makePet(pet('antibiotic-loose-stool'), s), dayEnd(d)))).find((x) => readClues(x).some((c) => c.facts.worse === 1))
    if (!k) throw new Error('one of these cats has that clue')
    expect(shelfFor(k, {}, up).clues[0]?.facts.worse).toBe(1)
  })
  test('"less vomiting on it" is one tap away while a card above sends her to the vet', () => {
    const found = [1, 2, 3, 4, 5, 6].map((s) => knownAt(makePet(pet('steroid-works'), s), dayEnd(172))).find((k) => readClues(k).some((c) => c.points.way === 'fewer'))
    if (!found) throw new Error('one of these cats has that clue')
    expect(shelfFor(found, {}, nothing).clues.some((c) => c.points.way === 'fewer')).toBe(true)
    const s = shelfFor(found, {}, up)
    expect([s.clues.some((c) => c.points.way === 'fewer'), s.rest.some((c) => c.points.way === 'fewer')]).toEqual([false, true])
  })
  test('for a week after a night that asked for a call it says so, until a visit is logged', () => {
    const calledFor = onDrug.now - 2 * DAY
    expect(shelfFor(onDrug, {}, { ...nothing, calledFor }).first).toMatch(/we asked you to call your vet\. If you haven't yet, that comes first/)
    expect(shelfFor(onDrug, {}, { ...nothing, calledFor: onDrug.now - 8 * DAY }).first).toBeNull()
    expect(shelfFor({ ...onDrug, visits: [{ at: onDrug.now - DAY, typed: onDrug.now - DAY }] }, {}, { ...nothing, calledFor }).first).toBeNull()
  })
  test('a clue first found on a call night is scored from the first night it is shown', () => {
    const rec = makePet(pet('dry-food-careful'), 3)
    const a = shelfFor(knownAt(rec, dayEnd(150)), {}, { call: true, warning: true })
    expect(Object.values(a.memory).every((m) => m.first === null)).toBe(true)
    const b = shelfFor(knownAt(rec, dayEnd(151)), a.memory, nothing)
    expect(Object.values(b.memory).every((m) => m.first === knownAt(rec, dayEnd(151)).now || m.first === null)).toBe(true)
    expect(b.clues.every((c) => c.score === null)).toBe(true)
  })
  test('a clue taken down on a call night is still taken down out loud on the next night', () => {
    const k = knownAt(makePet(pet('sick-cat-ordinary-owner'), 1), dayEnd(100))
    const was: ShelfMemory = { right_after: { first: k.now - 40 * DAY, title: 'Sick soon after dry food', at: 'form:dry', way: 'comes_first', trail: [{ at: k.now - 60 * DAY, fit: true }], news: '', newsAt: k.now - 40 * DAY } }
    const call = shelfFor(k, was, { call: true, warning: true })
    expect(call.dropped).toEqual([])
    const next = shelfFor(k, call.memory, up)
    expect(next.dropped.join(' ')).toMatch(/took down "Sick soon after dry food"/)
    expect(next.first).toBe(FIRST_ABOVE)
  })
  test('a pet hardly ever sick before a medicine, and often since, is never told it is too soon or luck', () => {
    // One vomit in sixty days, then one a day from the second week on it.
    const days = [20, ...Array.from({ length: 12 }, (_, i) => 88 + i)]
    const base = makePet(pet('itch-pill-does-nothing'), 1)
    const rec2: ClueRecord = { ...base, signs: days.map((d, i) => ({ id: `v${i}`, type: 'vomit', at: dayEnd(d) - 6 * HOUR, typed: dayEnd(d) - 6 * HOUR, timed: true })), courses: base.courses.map((c) => ({ ...c, forSign: 'vomit' })) }
    for (const d of [92, 96, 99, 105]) {
      const c = readClues(knownAt(rec2, dayEnd(d))).find((x) => x.kind === 'is_it_working')
      expect(c?.title).toMatch(/^More vomiting (than usual since|on) Itch pill/)
      expect(c?.settle).toMatch(/Tell your vet about this now/)
    }
  })
  test('a named food says whether it is dry, wet or a treat', () => {
    expect(shortName('Acme', 'Hydrolysed adult 2 kg', 'Duck', 'dry')).toBe('Acme duck dry food')
    expect(shortName('Acme', 'Duck pate', 'Duck', 'wet')).toBe('Acme duck wet food')
    expect(shortName(null, 'Duck jerky', null, 'treat')).toBe('Duck jerky')
    expect(shortName('Acme', 'Mixed', 'Duck')).toBe('Acme duck')
  })
  test('a question first, and once she has answered it the clue itself. Never by guessing what she knows', () => {
    const base = makePet(pet('finds-it-at-mealtimes'), 3)
    const at = dayEnd(90)
    const after = (rec: ClueRecord, d = 90): Clue | undefined => readClues(knownAt(rec, dayEnd(d))).find((c) => c.kind === 'right_after')
    expect(after(base)?.points.way).toBe('seen_or_found')
    // Three others marked as found do not answer for these.
    const others = [5, 25, 45].map((d, i) => ({ id: `f${i}`, type: 'vomit', at: dayEnd(d) - 20 * HOUR, typed: dayEnd(d) - 12 * HOUR, timed: false }))
    expect(after({ ...base, signs: [...base.signs, ...others].sort((a, b) => a.at - b.at) })?.points.way).toBe('seen_or_found')
    // She says she saw them: the clue. She says she found them: they stop counting, and it is gone.
    const answers = [{ typed: at - DAY, to: 'seen_or_found' as const }]
    expect(after({ ...base, answers })?.points.way).toBe('comes_first')
    const found = base.signs.map((s) => (s.type === 'vomit' && base.feeds.some((f) => Math.abs(f.typed - s.typed) < 10 * MIN) ? { ...s, timed: false } : s))
    expect(after({ ...base, signs: found, answers })?.points.way).not.toBe('comes_first')
  })
  test('a food the clue no longer names is taken down out loud, and going from a kind of food to one food is not', () => {
    const k = knownAt(rec1, dayEnd(150))
    const now = readClues(k).find((c) => c.kind === 'right_after')
    if (!now) throw new Error('this pet has that clue')
    const was = (at: string): ShelfMemory => ({ right_after: { first: k.now - 40 * DAY, title: 'Sick soon after what it was', at, way: now.points.way, trail: now.trail, news: '', newsAt: k.now - 40 * DAY } })
    expect(now.points.at).toBe('form:dry')
    expect(shelfFor(k, was('form:wet'), nothing).dropped.join(' ')).toMatch(/took down "Sick soon after what it was"/)
    expect(shelfFor(k, was('food:chicken-dry'), nothing).dropped).toEqual([])
    expect(shelfFor(k, was('any'), nothing).dropped).toEqual([])
  })
  test('a gap in the log is on Home for two weeks and then one tap away. Food turned down never steps back', () => {
    const later = (id: string, d: number): { home: string[]; rest: string[] } => {
      const k = knownAt(makePet(pet(id), 1), dayEnd(d))
      const c = readClues(k).find((x) => x.kind === 'cannot_see_eating')
      if (!c) throw new Error(`${id} has that clue on day ${d}`)
      const s = shelfFor(k, { [c.key]: { ...shelfFor(k, {}, nothing).memory[c.key], first: k.now - 40 * DAY, newsAt: k.now - (STALE_DAYS + 1) * DAY } }, nothing)
      return { home: s.clues.map((x) => x.points.way), rest: s.rest.map((x) => x.points.way) }
    }
    expect(later('ratings-stop', 135).rest).toContain('unseen')
    const down = Array.from({ length: 60 }, (_, i) => 128 + i).find((d) => readClues(knownAt(makePet(pet('turns-food-down'), 1), dayEnd(d))).some((c) => c.points.way === 'leaving'))
    expect(later('turns-food-down', down ?? 0).home[0]).toBe('leaving')
  })
  test('so is a rise that was there before the first dose. It is no use every night, and it is still on the vet list', () => {
    const rec = makePet(pet('pill-because-he-is-sick'), 1)
    const found = Array.from({ length: 80 }, (_, i) => 92 + i).map((d) => knownAt(rec, dayEnd(d))).map((k) => ({ k, c: readClues(k).find((x) => x.facts.why === 'came_first' && x.facts.worse !== 1) })).find((x) => x.c)
    if (!found?.c) throw new Error('this pet has that card')
    const { k, c } = found
    const shelf = (days: number): { home: string[]; rest: string[] } => {
      const s = shelfFor(k, { [c.key]: { ...shelfFor(k, {}, nothing).memory[c.key], first: k.now - 40 * DAY, newsAt: k.now - days * DAY } }, nothing)
      return { home: s.clues.map((x) => x.key), rest: s.rest.map((x) => x.key) }
    }
    expect(shelf(STALE_DAYS - 1).home).toContain(c.key)
    expect(shelf(STALE_DAYS + 1)).toEqual({ home: expect.not.arrayContaining([c.key]), rest: expect.arrayContaining([c.key]) })
  })
})

describe('what the log cannot see', () => {
  const eating = (id: string, seed: number, d: number, change: (r: ClueRecord) => ClueRecord = (r) => r): Clue | undefined => readClues(knownAt(change(makePet(pet(id), seed)), dayEnd(d))).find((c) => c.kind === 'cannot_see_eating')
  const rateFrom = (from: number, rating: 'all' | 'refused') => (r: ClueRecord): ClueRecord => ({ ...r, feeds: r.feeds.map((f) => (f.at > dayEnd(from) ? { ...f, rating } : f)) })

  test('three days of rated meals, which is what it asks for, are enough to end it', () => {
    for (const seed of [1, 2, 3]) {
      expect(eating('ratings-stop', seed, 135)?.points.way).toBe('unseen')
      expect(eating('ratings-stop', seed, 138, rateFrom(135, 'all'))).toBeUndefined()
    }
  })
  test('never asks if she is only logging less when the last meal rated was turned down', () => {
    const one = (r: ClueRecord): ClueRecord => { const next = r.feeds.find((f) => f.at > dayEnd(135) && f.form !== 'treat'); return { ...r, feeds: r.feeds.map((f) => (f === next ? { ...f, rating: 'refused' } : f)) } }
    const c = eating('ratings-stop', 1, 136, one)
    expect(c?.title).toBe('Poppy turned down the last meal you rated')
    expect(c?.settle).toMatch(/call your vet today/)
  })
  test('an owner who stops logging meals and still logs the vomits is told: first about the pet, and after two weeks about the log', () => {
    for (const s of [1, 2, 3, 4]) {
      for (const d of [132, 136, 140]) expect([s, d, eating('stops-logging-meals', s, d)?.title]).toEqual([s, d, expect.stringMatching(/^(Has Poppy eaten since she was sick\?|We can't see how much Poppy is eating)$/)])
      expect([s, eating('stops-logging-meals', s, 144)?.title]).toEqual([s, "We can't see how much Poppy is eating"])
    }
  })
  test('the weight is asked for without making the call to the vet wait for it', () => {
    const c = readClues(knownAt(makePet(pet('sick-cat-no-link'), 1), dayEnd(80))).find((x) => x.kind === 'no_weight')
    expect(c?.settle).toMatch(/Don't wait for the numbers to call your vet/)
    expect(c?.settle).not.toMatch(/if the number is lower/i)
  })
  test('a weight from last year is a weight', () => {
    const at = dayEnd(80) - 300 * DAY
    const c = readClues(knownAt({ ...makePet(pet('sick-cat-no-link'), 1), weights: [{ at, typed: at, kg: 5 }] }, dayEnd(80))).find((x) => x.kind === 'no_weight')
    expect(c?.title).toMatch(/^No weight logged for Poppy since /)
    expect(c?.says).toMatch(/300 days old/)
  })
  test('reads right for a pet called they, and for a dog', () => {
    const c = eating('ratings-stop', 1, 135, (r) => ({ ...r, pet: { name: 'Rex', species: 'dog', sex: null } }))
    expect(c?.settle).toMatch(/If they are leaving food/)
    expect(c?.settle).not.toMatch(/cat/)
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
    expect(clue?.title).toBe('Sick soon after eating')
    expect(clue?.points.at).toBe('any')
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
  test('plain food or a pill given because he is sick is not what made him sick', () => {
    for (const id of ['plain-food-because-he-is-sick', 'pill-because-he-is-sick']) expect(share(everSeen(id, few), (c) => c.points.way === 'new_before' || c.points.way === 'more')).toBeLessThanOrEqual(0.2)
    expect(share(everSeen('pill-after-each-one', few), (c) => c.points.way === 'more')).toBeLessThanOrEqual(0.2)
  })
  test('fewer in the log is never called less when the meals dropped as well', () => {
    for (const id of ['logs-less-on-the-drug', 'eats-less-on-the-drug']) {
      const seen = everSeen(id, few)
      expect(share(seen, (c) => c.points.way === 'fewer')).toBeLessThanOrEqual(0.2)
      expect(seen.flat().some((c) => c.facts.why === 'logged_less' && /leaving food, call your vet now/.test(c.settle))).toBe(true)
    }
  })
  test('one medicine does not get the credit when a second one, or a new food, came in with it', () => {
    for (const id of ['useless-beside-a-good-one', 'new-food-and-drug-together']) expect(share(everSeen(id, few), (c) => c.points.way === 'fewer')).toBeLessThanOrEqual(0.2)
  })
  test('getting worse on a medicine is said within three weeks more often than not', () => {
    // Measured on 40 pets: half are told within a fortnight of it getting worse and 6 in 10 within three weeks. The
    // rest see "too soon to judge", which prints the count beside her usual and says to call if it gets worse. The
    // live warnings are up by then on nearly all of them. The floor sits under the measured rate, for 20 pets.
    const p = pet('worse-on-the-drug')
    const seeds = Array.from({ length: 20 }, (_, i) => 101 + i)
    const told = seeds.filter((seed) => {
      const rec = makePet(p, seed)
      for (let d = p.since; d <= p.since + 21; d += 1) if (readClues(knownAt(rec, dayEnd(d))).some((c) => (c.points.way === 'more' || c.facts.worse === 1) && /Tell your vet about this now/.test(c.settle))) return true
      return false
    })
    expect(told.length / seeds.length).toBeGreaterThanOrEqual(0.5)
  })
  test('a medicine given because of the sign, or a diary started with it, seldom brings up "tell your vet now"', () => {
    // Measured on 40 pets: 23, 40 and 43 in 100. A pill started on the worst day of a sign does look like this for a
    // while, and "tell your vet it is worse since the first dose" is true of it, so the ceiling is a half and not nought.
    for (const id of ['given-because-she-sneezes', 'logs-more-on-the-drug', 'pill-the-same-day']) expect(share(everSeen(id, [...few, 1, 2, 3, 4, 5, 6]), (c) => c.facts.worse === 1)).toBeLessThanOrEqual(0.5)
  })
  test('"less" comes down when a medicine stops holding', () => {
    const p = pet('drug-stops-working')
    let less = 0
    let nights = 0
    for (const seed of [...few, 1, 2, 3, 4, 5, 6]) {
      const rec = makePet(p, seed)
      for (let d = p.since + 14; d < p.days; d += 4) { nights += 1; if (readClues(knownAt(rec, dayEnd(d))).some((c) => c.points.way === 'fewer')) less += 1 }
    }
    expect(less / nights).toBeLessThanOrEqual(0.03)
  })
  test('a breakfast nobody logs any more does not look like a new kind of vomiting', () => {
    expect(share(everSeen('stops-logging-breakfast', few), (c) => c.kind === 'new_kind')).toBeLessThanOrEqual(0.2)
  })
  test('it still finds dry food, a chew, scraps and a missed pill', () => {
    expect(share(everSeen('dry-food-careful', few), (c) => c.points.at === 'form:dry' || c.points.at === 'food:chicken-dry')).toBeGreaterThanOrEqual(0.8)
    expect(share(everSeen('one-treat', few), (c) => c.points.at === 'food:chew' || c.points.at === 'form:treat')).toBeGreaterThanOrEqual(0.8)
    expect(share(everSeen('missed-pill', few), (c) => c.points.at === 'missed:allergy-pill')).toBeGreaterThanOrEqual(0.5)
  })
  test('an owner who finds it when she comes to feed is asked, not told', () => {
    const seen = everSeen('finds-it-at-mealtimes', few)
    expect(share(seen, (c) => c.points.way === 'seen_or_found')).toBeGreaterThanOrEqual(0.8)
    expect(share(seen, (c) => c.kind === 'right_after' && c.points.way === 'comes_first')).toBeLessThanOrEqual(0.2)
  })
  test('one bug is not a pattern of being sick after eating', () => {
    expect(share(everSeen('two-day-bug', few), (c) => c.kind === 'right_after')).toBeLessThanOrEqual(0.2)
  })
  test('a pill that goes down with the meal is named, and no food test is offered beside it', () => {
    const seen = everSeen('pill-with-meals', few)
    expect(share(seen, (c) => c.points.at.startsWith('drug:pain-pill'))).toBeGreaterThanOrEqual(0.8)
    for (const c of seen.flat().filter((x) => x.points.at.startsWith('drug:') && x.kind === 'right_after')) {
      expect(c.test).toBeUndefined()
      expect(c.settle).toMatch(/ask before you stop or change/i)
    }
  })
  test('scraps with their own day of the week are never blamed alone and never firm', () => {
    const seen = everSeen('weekend-scraps', few)
    expect(share(seen, (c) => c.points.at === 'food:scraps' && c.points.way === 'goes_with')).toBeGreaterThanOrEqual(0.4)
    expect(seen.flat().filter((c) => c.points.way === 'goes_with' && c.strength === 'firm')).toEqual([])
  })
  test('while she is far sicker than usual, no clue gives an everyday reason or a food test', () => {
    const p = pet('dry-food-then-a-blockage')
    let looked = 0
    for (const seed of few) {
      const c = readClues(knownAt(makePet(p, seed), dayEnd(152)), new Set(['right_after'])).find((x) => x.kind === 'right_after')
      if (!c) continue
      looked += 1
      expect(`${c.maybe} ${c.settle}`).not.toMatch(/fast/)
      expect(c.settle).toMatch(/call your vet now/)
      expect(c.test).toBeUndefined()
    }
    expect(looked).toBeGreaterThan(3)
  })
  test('no food test while her weight is falling, or while she is leaving food. The clue still shows, and asks about that first', () => {
    const p = pet('dry-food-careful')
    const w = (d: number, kg: number): ClueRecord['weights'][number] => ({ at: dayEnd(d), typed: dayEnd(d), kg })
    const read = (change: Partial<ClueRecord>, seed: number): Clue | undefined => readClues(knownAt({ ...makePet(p, seed), ...change }, dayEnd(140)), new Set(['right_after'])).find((c) => c.kind === 'right_after')
    let offered = 0
    for (const seed of few) {
      const before = read({ weights: [] }, seed)
      if (!before?.test) continue
      offered += 1
      expect(before.test).toMatch(/and weighing (her|him|them)\. Change nothing else\./)
      expect(before.test.length + 'Royal Farms rabbit '.length).toBeLessThanOrEqual(320) // the live screen's limit, with a long name
      // Down by the live warning's own line, on the last weight.
      const down = read({ weights: [w(20, 4.4), w(130, 4.0)] }, seed)
      expect(down?.title).toBe(before.title)
      expect(down?.test).toBeUndefined()
      expect(down?.settle).toBe(before.settle)
      expect(down?.notNow).toMatch(/weight is down, so now is not the time to take a food away\. Ask your vet about the weight/)
      // The same loss, last weighed two months ago: weigh first.
      expect(read({ weights: [w(20, 4.4), w(80, 4.0)] }, seed)?.notNow).toMatch(/Weigh (her|him|them) first/)
      // Lost, and then held there on a weight from this month: the test is back.
      expect(read({ weights: [w(20, 4.4), w(80, 4.0), w(130, 4.0)] }, seed)?.test).toBeDefined()
      // A steady weight, or one typed in the wrong unit, holds nothing back.
      expect(read({ weights: [w(20, 4.4), w(130, 4.3)] }, seed)?.test).toBeDefined()
      expect(read({ weights: [w(20, 9.7), w(130, 4.4)] }, seed)?.test).toBeDefined()
      // One meal turned down in two weeks, or most of them only picked at.
      const meals = makePet(p, seed).feeds
      const eaten = (r: (i: number) => 'all' | 'picked' | 'refused'): ClueRecord['feeds'] => { let i = 0; return meals.map((f) => (f.at > dayEnd(126) && f.form !== 'treat' ? { ...f, rating: r(i++) } : f)) }
      for (const feeds of [eaten((i) => (i === 5 ? 'refused' : 'all')), eaten((i) => (i % 3 ? 'picked' : 'all'))]) {
        const leaving = read({ weights: [], feeds }, seed)
        expect(leaving?.test).toBeUndefined()
        expect(leaving?.notNow).toMatch(/has been leaving food/)
      }
      expect(read({ weights: [], feeds: eaten((i) => (i % 8 ? 'all' : 'picked')) }, seed)?.test).toBeDefined()
    }
    expect(offered).toBeGreaterThan(3)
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
  const lines = (c: Clue): string[] => [c.title, c.says, c.settle, ...(c.maybe ? [c.maybe] : []), ...(c.test ? [c.test] : []), ...(c.notNow ? [c.notNow] : [])]

  test('there are clues of every kind to read', () => {
    expect(new Set([...texts.values()].map((c) => c.kind))).toEqual(new Set(['right_after', 'day_before', 'is_it_working', 'what_was_new', 'new_kind', 'cannot_see_eating', 'no_weight']))
  })
  test('each passes the live screen, and fits on a card', () => {
    const bad = [...texts.values()].flatMap(lines).filter((t) => !validatePhrasing(t, strict))
    expect(bad).toEqual([])
    for (const t of [SHELF_NOTE, FIRST_ABOVE]) expect(validatePhrasing(t, strict)).toBe(true)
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
  test('a card that comes up in a bad patch says to call, and not only to log', () => {
    for (const c of texts.values()) if (c.kind === 'what_was_new' || c.kind === 'new_kind' || c.points.way === 'more' || c.points.way === 'too_soon' || c.facts.worse === 1) expect(c.settle).toMatch(/(call|tell) your vet/i)
  })
  test('a medicine is never something to stop on a clue', () => {
    const drugs = [...texts.values()].filter((c) => c.points.at.startsWith('drug:') && (c.points.way === 'more' || c.points.way === 'new_before'))
    expect(drugs.length).toBeGreaterThan(0)
    for (const c of drugs) expect(c.settle).toMatch(/ask before you (stop or change|give .+ again)/i)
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
    expect(list?.lines.find((l) => l.startsWith('Weight'))).toMatch(/^Weight: 4\.0 kg on Apr 26, down from 4\.5 kg on Jan 26\.$/)
    expect(list?.lines.length).toBeLessThanOrEqual(VET_LINES)
  })
  test('does not print a nought for weeks nobody logged', () => {
    const k = knownAt({ ...makePet(pet('sick-cat-no-link'), 5), booked: [{ at: dayEnd(30), typed: dayEnd(26) }] }, dayEnd(27))
    const list = vetList(k, [], false)
    expect(list?.lines.join(' ')).toMatch(/too little logged before that to compare/)
    expect(list?.lines.join(' ')).not.toMatch(/days before \(/)
  })
  const at = (d: number): { at: number; typed: number } => ({ at: dayEnd(d), typed: dayEnd(d) })
  const line = (change: Partial<ClueRecord>, d: number, start: string): string | undefined => {
    const k = knownAt({ ...rec, booked: [{ at: dayEnd(d + 3), typed: dayEnd(d - 1) }], ...change }, dayEnd(d))
    return vetList(k, [], false)?.lines.find((l) => l.startsWith(start))
  }
  test('counts what the log shows: three vomits in one hour are three', () => {
    const v = [0, 20, 40].map((m) => ({ id: `x${m}`, type: 'vomit', at: dayEnd(149) + m * MIN, typed: dayEnd(149) + m * MIN, timed: true }))
    expect(line({ signs: v }, 150, 'In the last')).toMatch(/^In the last 28 days \(28 of 28 days logged\): vomiting 3 times on 1 day\./)
  })
  test('a visit a year ago, or last week, does not set the stretch. One a month ago does', () => {
    expect(line({ visits: [at(150 - 340)] }, 150, 'In the last 28 days')).toBeDefined()
    expect(line({ visits: [at(120), at(145)] }, 150, 'In the last 28 days')).toBeDefined()
    expect(line({ visits: [at(110)] }, 150, 'Since the visit on Apr 26 (')).toBeDefined()
  })
  test('a pet logged for three weeks is counted from the day the log began', () => {
    expect(line({}, 20, 'Since the log began on Jan 6 (21 of 21 days logged)')).toBeDefined()
  })
  test('says when most of the days are blank', () => {
    const quiet = { feeds: rec.feeds.filter((f) => f.at < dayEnd(125)), signs: rec.signs.filter((s) => s.at < dayEnd(130)).concat([131, 132, 133].map((d) => ({ id: `q${d}`, type: 'vomit', ...at(d), timed: true }))) }
    expect(line(quiet, 150, 'In the last')).toMatch(/Most days have nothing logged, so there may be more/)
  })
  test('weight is read from the high, whenever it was typed in, in her own units, and a slip of units is caught', () => {
    const w = (d: number, kg: number, typed = d): ClueRecord['weights'][number] => ({ at: dayEnd(d), typed: dayEnd(typed), kg })
    expect(line({ weights: [w(20, 4.2), w(80, 5), w(140, 4.3)] }, 150, 'Weight')).toMatch(/4\.3 kg on .*, down from 5\.0 kg/)
    expect(line({ weights: [w(20, 5, 149), w(140, 4.3)] }, 150, 'Weight')).toMatch(/down from 5\.0 kg on Jan 26/)
    expect(line({ weights: [w(20, 5, 151), w(140, 4.3)] }, 150, 'Weight')).toMatch(/It is the only one logged/)
    expect(line({ weights: [w(20, 4.5), w(80, 9.9), w(140, 4.4)] }, 150, 'Weight')).toMatch(/4\.4 kg on .*\. Before that, 4\.5 kg/)
    expect(line({ weights: [w(80, 9.9), w(140, 4.5)] }, 150, 'Weight')).toMatch(/Check that both are in the same unit/)
    expect(line({ pet: { ...rec.pet, units: 'lb' }, weights: [w(140, 4.5)] }, 150, 'Weight')).toMatch(/9\.9 lb/)
  })
  test('says what is new in the bowl, every one of them, and never something she has had all along', () => {
    // Counted here from the raw meals, not with the engine's own helper: new is not fed in the three weeks before.
    let said = 0
    const wrong: string[] = []
    for (const p of PETS) for (const [seed, d] of [[11, 60], [12, 130], [13, 150]]) for (const call of [true, false]) {
      const k = knownAt({ ...makePet(p, seed), booked: [{ at: dayEnd(d + 3), typed: dayEnd(d - 1) }] }, dayEnd(d))
      const text = vetList(k, [], call)?.lines.find((l) => l.startsWith('New to eat'))
      const began = k.feeds.length ? k.day(k.feeds[0].at) : 0
      const days = new Map<string, number[]>()
      for (const f of k.feeds) if (f.food !== 'unnamed') days.set(f.label, [...(days.get(f.label) ?? []), k.day(f.at)])
      const fresh = [...days].filter(([, on]) => on.some((x, i) => x > k.today - 28 && x - began >= 21 && (i === 0 || x - on[i - 1] >= 21))).map(([label]) => label)
      if (text) said += 1
      if (Boolean(text) !== fresh.length > 0) wrong.push(`${p.id} ${d}: ${text ?? 'nothing'} v ${fresh.join()}`)
      for (const [label] of days) if (text && fresh.length <= 3 && text.includes(`${label} `) !== fresh.includes(label)) wrong.push(`${p.id} ${d}: ${label} in "${text}"`)
    }
    expect(wrong).toEqual([])
    expect(said).toBeGreaterThan(20)
  })
  test('a food that came back is said to be back, with its day, on a call night too', () => {
    const feeds = Array.from({ length: 150 }, (_, i) => ({ id: `f${i}`, ...at(i), food: 'duck', label: 'duck wet food', form: 'wet' as const, proteins: ['duck'], rating: null }))
    const hen = [10, 141].map((d) => ({ id: `h${d}`, ...at(d), food: 'hen', label: 'chicken wet food', form: 'wet' as const, proteins: ['chicken'], rating: null }))
    const k = knownAt({ ...rec, feeds: [...feeds, ...hen].sort((a, b) => a.at - b.at) }, dayEnd(150))
    for (const call of [true, false]) expect(vetList(k, [], call)?.lines).toContain('New to eat in the last four weeks: chicken wet food back on May 27.')
    // The same food saved twice in the owner's library is one food, and is not new when its twin was eaten all along.
    const twin = [130, 144].map((d) => ({ id: `t${d}`, ...at(d), food: `duck-${d}`, label: 'duck wet food', form: 'wet' as const, proteins: ['duck'], rating: null }))
    const two = knownAt({ ...rec, feeds: [...feeds, ...twin].sort((a, b) => a.at - b.at) }, dayEnd(150))
    expect(vetList(two, [], true)?.lines.join(' ')).not.toMatch(/New to eat/)
  })
  test('a later photo of something else does not hide the one of blood', () => {
    expect(line({ photoFlags: [{ ...at(130), sign: 'vomit', flag: 'blood' }, { ...at(145), sign: 'vomit', flag: 'foreign' }] }, 150, 'Photo')).toMatch(/^Photo from May 16 may show blood, fresh or old\. Photo from May 31 may show something that is not food\./)
  })
  test('on a call night this week leads, against the four before it', () => {
    const k = knownAt({ ...makePet(pet('dry-food-then-a-blockage'), 7) }, dayEnd(153))
    const list = vetList(k, [], true)
    expect(list?.lines[0]).toMatch(/^In the last 7 days \(7 of 7 days logged\): vomiting \d+ times on 3 days\. The 28 days before \(\d+ logged\): vomiting \d times? on \d days?\.$/)
  })
  test('on a call night it says to call first and never sends her to look something up', () => {
    const list = vetList(knownAt(rec, dayEnd(150)), [], true)
    expect(list?.first).toMatch(/^Call first/)
    expect(list?.lines.join(' ')).not.toMatch(/Not on the log/)
  })
  test('names the day of the visit, so a booking that moved is easy to spot', () => {
    expect(vetList(knownAt(rec, dayEnd(150)), [], false)?.title).toMatch(/ on Jun \d+$/)
    expect(vetList(knownAt({ ...rec, booked: [{ at: dayEnd(175), typed: dayEnd(149) }] }, dayEnd(150)), [], false)).toBeNull()
  })
  test('passes the live wording screen on every made up pet, and has no dash', () => {
    const strict = { type: 'incident', priorityClass: 'safety' } as unknown as Finding
    const bad: string[] = []
    for (const p of PETS) for (const d of [30, 105, 130, 160, 200]) {
      const k = knownAt({ ...makePet(p, 11), booked: [{ at: dayEnd(d + 3), typed: dayEnd(d - 1) }] }, dayEnd(d))
      for (const call of [true, false]) {
        const list = vetList(k, readClues(k), call)
        if (!list) continue
        const words = [list.title, list.ask, ...(list.first ? [list.first] : []), ...list.lines]
        bad.push(...words.filter((t) => !validatePhrasing(t, strict) || /[–—]| - |undefined|NaN|null/.test(t)))
      }
    }
    expect(bad).toEqual([])
  })
})

test('what a medicine is for is read as a sign only when the app logs that sign', () => {
  expect([signFor('Coughing'), signFor('for her vomiting'), signFor('Ear infection'), signFor(null)]).toEqual(['cough', 'vomit', null, null])
})
