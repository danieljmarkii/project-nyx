// Every way the first review got a clue to soften, delay or take back a warning, kept as a test.
// Each world is built by hand, one meal and one vomit at a time, so the answer is known without a random pet.

import { readFileSync } from 'fs'
import { dirname, join, resolve } from 'path'
import { DAY, HOUR, isMeal, knownAt, MIN, type ClueCourse, type ClueDose, type ClueFeed, type ClueRecord, type ClueSign, type Form, type Rating } from './clueRecord'
import { clueRecordAtT } from './clueFromDump'
import { validatePhrasing } from '../../supabase/functions/generate-signal/phrasing'
import type { Finding } from '../../supabase/functions/generate-signal/detection'
import { LINE_MAX, readClues, runsOf, type Clue } from './clues'
import { shelfFor, shelfOrNothing, type Shelf, type ShelfMemory } from './clueTier'
import type { Dump } from './dumpRows'
import { dayEnd, makePet, PETS } from './madeUpPets'
import { vetList } from './tellTheVet'

const START = Date.UTC(2025, 0, 6) // a Monday
const at = (d: number, h: number): number => START + d * DAY + h * HOUR
const evening = (d: number): number => at(d, 21.5)
let id = 0
const sign = (type: string, t: number, o: { timed?: boolean; typed?: number } = {}): ClueSign => ({ id: `s${id++}`, type, at: t, typed: o.typed ?? t + 2 * MIN, timed: o.timed ?? true })
const dose = (t: number, label: string, taken: ClueDose['taken'] = 'full'): ClueDose => ({ at: t, typed: t + MIN, drug: label.toLowerCase(), label, taken })
const course = (label: string, from: number, forSign: string | null = null): ClueCourse => ({ drug: label.toLowerCase(), label, from: at(from, 8), to: null, typed: at(from, 9), forSign })
type Food = readonly [string, string, Form, string]
const DRY: Food = ['kib', 'Kibble', 'dry', 'chicken']
const WET: Food = ['pate', 'Pate', 'wet', 'salmon']
const TREAT: Food = ['bis', 'Biscuit', 'treat', 'chicken']
const meals = (from: number, to: number, slots: [number, (d: number) => Food][], rating: (d: number, h: number) => Rating | null = () => null): ClueFeed[] =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i).flatMap((d) => slots.map(([h, pick]) => {
    const [food, label, form, protein] = pick(d)
    return { id: `f${id++}`, at: at(d, h), typed: at(d, h) + MIN, food, label, form, proteins: [protein], rating: rating(d, h) }
  }))
const three = (to: number, rating?: (d: number, h: number) => Rating | null): ClueFeed[] => meals(0, to, [[7, () => DRY], [13, () => WET], [19, () => WET]], rating)
const pills = (label: string, from: number, days: number): ClueDose[] => Array.from({ length: days }, (_, i) => dose(at(from + i, 8), label))
const log = (r: Partial<ClueRecord>): ClueRecord => {
  const byTime = <T extends { at: number }>(rows: T[] | undefined): T[] => [...(rows ?? [])].sort((a, b) => a.at - b.at)
  return { pet: { name: 'Poppy', species: 'cat', sex: 'female' }, tz: 'UTC', courses: [], weights: [], visits: [], photoFlags: [], otherLogs: [], booked: [], ...r, signs: byTime(r.signs), feeds: byTime(r.feeds), doses: byTime(r.doses) }
}
const quiet = { call: false, warning: false }
/** The shelf night after night, as she would have seen it. */
function nights(rec: ClueRecord, from: number, to: number, warm = 20): { d: number; shelf: Shelf; all: Clue[] }[] {
  let memory: ShelfMemory = {}
  const out: { d: number; shelf: Shelf; all: Clue[] }[] = []
  for (let d = warm; d <= to; d += 1) {
    const shelf = shelfFor(knownAt(rec, evening(d)), memory, quiet)
    memory = shelf.memory
    if (d >= from) out.push({ d, shelf, all: [...shelf.clues, ...shelf.rest] })
  }
  return out
}
const isWorking = (rec: ClueRecord, d: number): Clue | undefined => readClues(knownAt(rec, evening(d))).find((c) => c.kind === 'is_it_working')

describe('a side effect is never made to look smaller, later or like luck', () => {
  test.each([6, 10, 14, 17, 19, 21, 22, 23])('a cough once a day at %i:00, on a pill that is given at 8:00, is said by the fifth day', (h) => {
    const signs = [10, 26, 41, 63].map((d) => sign('vomit', at(d, 10)))
    for (let d = 90; d < 123; d += 1) if (h > 8 || d > 90) signs.push(sign('cough', at(d, h)))
    const rec = log({ signs, feeds: three(125), doses: pills('Antibiotic', 90, 33), courses: [course('Antibiotic', 90, 'vomit')] })
    expect(isWorking(rec, 94)?.title).toMatch(/^More coughing (than usual since|on) Antibiotic/)
    expect(isWorking(rec, 94)?.settle).toMatch(/Tell your vet about this now/)
    expect(isWorking(rec, 118)?.title).toBe('More coughing on Antibiotic')
  })
  test('while a sign she never had comes three times a day, a pill is never "too soon to judge"', () => {
    const start = 35
    const signs = [3, 11, 19, 27].map((d) => sign('vomit', at(d, 10)))
    for (let d = start + 2; d <= start + 30; d += 1) for (const h of [6, 14, 21]) signs.push(sign('cough', at(d, h)))
    const rec = log({ signs, feeds: three(start + 30), doses: pills('Steroid', start, 31), courses: [course('Steroid', start, 'vomit')] })
    for (const n of nights(rec, start + 2, start + 30)) {
      expect(n.shelf.clues[0]?.title).toMatch(/^More coughing (than usual since|on) Steroid/)
      expect(n.all.some((c) => /^Too soon|^Less/.test(c.title))).toBe(false)
    }
  })
  test('a cough that carries on after the pill given for it has "not eased", and then is "more"', () => {
    const signs = [3, 10, 17, 24, 79].map((d) => sign('cough', at(d, 10)))
    for (let d = 80; d < 108; d += 1) signs.push(sign('cough', at(d, 20)))
    const rec = log({ signs, feeds: three(112), doses: pills('Antibiotic', 80, 30), courses: [course('Antibiotic', 80, 'cough')] })
    for (let d = 82; d < 108; d += 1) expect(isWorking(rec, d)?.title).toMatch(/^Coughing hasn't eased on Antibiotic so far|^More coughing (than usual since|on) Antibiotic/)
    expect(isWorking(rec, 84)?.settle).toMatch(/^Tell your vet it has not eased\. Ask before you stop or change Antibiotic\. If it gets worse, call now\.$/)
    expect(isWorking(rec, 94)?.title).toMatch(/^More coughing/)
  })
  test('twice as sick on the medicine is not "no change", and not luck', () => {
    const signs = Array.from({ length: 23 }, (_, i) => sign('vomit', at(Math.floor(((i + 0.5) * 80) / 23), 10)))
    for (let i = 0; i < 15; i += 1) signs.push(sign('vomit', at(80 + Math.floor(((i + 0.5) * 28) / 15), 16)))
    const rec = log({ signs, feeds: three(130), doses: pills('Steroid', 80, 40), courses: [course('Steroid', 80, 'vomit')] })
    const c = isWorking(rec, 107)
    expect(c?.title).toMatch(/^Vomiting hasn't eased on Steroid|^More vomiting on Steroid/)
    expect(`${c?.maybe} ${c?.settle}`).not.toMatch(/luck|no change/i)
  })
  test('nineteen vomits in a day and a half are not one bad spell, and the steroid gets no credit after them', () => {
    const signs = Array.from({ length: 26 }, (_, i) => sign('vomit', at(1 + i * 3, ((1 + i * 3) * 7) % 24)))
    for (let h = 6; h <= 42; h += 2) signs.push(sign('vomit', at(100, h) + 20 * MIN))
    const rec = log({ signs, feeds: three(150), doses: pills('Steroid', 80, 70), courses: [course('Steroid', 80, 'vomit')] })
    expect(knownAt(rec, evening(102)).bouts('vomit').filter((b) => b.at > at(99, 0)).length).toBeGreaterThanOrEqual(8)
    for (const n of nights(rec, 101, 125, 60)) expect(n.all.filter((c) => /^Less/.test(c.title))).toEqual([])
  })
  test('sick less because she is leaving her food is not the medicine working', () => {
    // Every eleventh meal that goes down comes back. From day 82 two bowls in three are picked at, so less comes back.
    for (const left of ['picked', 'refused'] as const) {
      const feeds = meals(0, 170, [[7, () => DRY], [12, () => WET], [17, () => DRY], [22, () => WET]], (d, h) => (d >= 82 && (d + h) % 3 !== 0 ? left : 'all'))
      const signs = feeds.filter((f) => f.rating === 'all').filter((_, i) => i % 11 === 5).map((f) => sign('vomit', f.at + 12 * MIN))
      const rec = log({ signs, feeds, doses: pills('Antibiotic', 80, 90), courses: [course('Antibiotic', 80, 'vomit')] })
      const said = nights(rec, 107, 150, 60).flatMap((n) => n.all)
      expect(said.filter((c) => /^Less/.test(c.title))).toEqual([])
    }
  })
})

describe('a clue never takes a warning back, or gives an order', () => {
  test('when a clue comes down, "call your vet" and "tell your vet" are not taken down with it', () => {
    const rec = makePet(PETS.find((p) => p.id === 'sick-cat-ordinary-owner') ?? PETS[0], 1)
    const k = knownAt(rec, dayEnd(100))
    const was = (key: string, title: string, at_: string, way: Clue['points']['way']): string => shelfFor(k, { [key]: { first: k.now - 40 * DAY, title, at: at_, way, trail: [{ at: k.now - 60 * DAY, fit: true }], news: '', newsAt: k.now - 40 * DAY } }, quiet).dropped.join(' ')
    expect(was('day_before:vomit', 'Leaving food often comes the day before', 'left:food', 'goes_with')).toBe('')
    expect(was('day_before:vomit', 'A missed Allergy pill, then vomiting', 'missed:allergy-pill', 'goes_with')).toBe('')
    expect(was('right_after', 'Sick soon after Pain pill', 'drug:pain-pill', 'comes_first')).toMatch(/It is still worth telling your vet\. Ask before you stop or change it\./)
    expect(was('right_after', 'Sick soon after dry food', 'form:dry', 'comes_first')).toMatch(/We took down .* If you changed anything because of it, tell your vet\./)
    expect(was('right_after', 'Did you see these come up, or find them?', 'form:dry', 'seen_or_found')).toBe('')
  })
  test('something that always falls on the same day is asked about, never ordered to stop, skip or move', () => {
    const wednesday = (d: number): boolean => d % 7 === 2 && d > 25
    const signs = Array.from({ length: 110 }, (_, d) => d).filter((d) => d % 7 === 3 && d > 30 && Math.floor(d / 7) % 4 !== 0)
    const foods = meals(0, 110, [[7, () => DRY], [13, () => WET], [18, (d) => (wednesday(d) ? ['kd', 'Kidney diet', 'wet', 'pork'] : WET)]])
    const left = meals(0, 110, [[7, () => DRY], [13, () => WET], [18, () => WET]], (d, h) => (wednesday(d) && h === 18 ? 'some' : 'all'))
    const pill = Array.from({ length: 110 }, (_, d) => dose(at(d, 8), 'Allergy pill', wednesday(d) ? 'none' : 'full'))
    const worlds = [
      { rec: log({ signs: signs.map((d) => sign('vomit', at(d, 11))), feeds: foods }), next: /^Log Kidney diet every time, on good days too, and note what else happens on a Wednesday\./ },
      { rec: log({ signs: signs.map((d) => sign('vomit', at(d, 11))), feeds: left }), next: /^Rate every meal, on good days too, and note what else happens on a Wednesday\./ },
      { rec: log({ signs: signs.map((d) => sign('itch', at(d, 11))), feeds: three(110), doses: pill, courses: [course('Allergy pill', 0, 'itch')] }), next: /^Log every dose, given or missed, and note what else happens on a Wednesday\./ },
    ]
    for (const { rec, next } of worlds) {
      const c = Array.from({ length: 65 }, (_, i) => 45 + i).map((d) => readClues(knownAt(rec, evening(d))).find((x) => x.kind === 'day_before')).find((x) => x)
      expect(c?.settle).toMatch(next)
      expect(`${c?.settle} ${c?.maybe}`).not.toMatch(/\b(skip|stop|leave out|move|change|swap)\b/i)
    }
  })
  test('a medicine check never asks for one log a day: the eating warning needs every meal', () => {
    const rec = log({ signs: [3, 11, 19, 27, 35, 43, 51, 59, 67, 75].map((d) => sign('vomit', at(d, 10))), feeds: three(112, () => 'most'), doses: pills('Steroid', 84, 30), courses: [course('Steroid', 84, 'vomit')] })
    expect(isWorking(rec, 86)?.settle).toMatch(/^Keep logging every meal, and log something on quiet days too\./)
  })
  test('nothing that goes wrong in the clues can reach the Signal', () => {
    const rec = { ...log({ signs: [sign('vomit', at(3, 9))], feeds: three(5) }), tz: 'Mars/Olympus' }
    const memory: ShelfMemory = { right_after: { first: 1, title: 'x', at: 'any', way: 'comes_first', trail: [], news: '', newsAt: 1 } }
    expect(() => knownAt(rec, evening(5))).toThrow()
    expect(shelfOrNothing(() => knownAt(rec, evening(5)), memory, quiet)).toEqual({ first: null, clues: [], rest: [], dropped: [], memory })
  })
})

describe('the blame does not land on something harmless', () => {
  test('a remedy given after the first vomit is not what made him sick', () => {
    const bland: Food = ['bland', 'Chicken and rice', 'other', 'chicken']
    const rec = log({
      pet: { name: 'Rex', species: 'dog', sex: 'male' },
      feeds: meals(0, 70, [[7, () => DRY], [18, (d) => (d === 60 || d === 61 ? bland : DRY)]]),
      signs: [sign('vomit', at(60, 9)), ...[61, 62, 63].flatMap((d) => [6, 13, 21].map((h) => sign('vomit', at(d, h))))],
    })
    for (let d = 60; d <= 70; d += 1) for (const c of readClues(knownAt(rec, evening(d)))) expect(`${c.title} ${c.says} ${c.points.at}`).not.toMatch(/chicken and rice|bland/i)
  })
  test('a bowl that is always down is never logged, so the logged meal beside it is not named', () => {
    const after = [30, 34, 39, 43, 47, 52, 56, 61, 65, 70, 74, 79]
    const rec = log({ feeds: meals(0, 80, [[7, () => WET], [13, () => WET], [19, () => ['tr', 'Treat', 'treat', 'duck']]]), signs: after.map((d, i) => sign('vomit', at(d, i % 2 ? 7 : 13) + 11 * MIN)) })
    const named = (r: ClueRecord): Clue | undefined => readClues(knownAt(r, evening(80))).find((c) => c.kind === 'right_after')
    // Nobody told the app: it names the wet food, and that is the limit of what a log can say.
    expect(named(rec)?.points.at).toMatch(/^form:wet|^food:pate/)
    const told = named({ ...rec, bowls: [{ food: 'kib', label: 'Kibble', form: 'dry', from: at(0, 0), to: null, typed: at(0, 1) }] })
    expect(told?.points.at ?? 'any').toBe('any')
    expect(told?.title ?? '').not.toMatch(/wet/i)
    expect(told?.test).toBeUndefined()
  })
  test('a meal logged after the vomit is never the food that is named', () => {
    const late = Array.from({ length: 8 }, (_, i) => ({ id: `late-${i}`, at: at(30 + i * 6, 13), typed: at(30 + i * 6, 13) + 11 * MIN, food: 'kib', label: 'Kibble', form: 'dry' as const, proteins: [], rating: null }))
    const rec = log({ feeds: [...meals(0, 79, [[8, (d) => (d % 2 ? DRY : WET)], [18, (d) => (d % 2 ? WET : DRY)]]), ...late], signs: late.map((f) => sign('vomit', f.at + 10 * MIN, { typed: f.at + 10.5 * MIN })) })
    const c = readClues(knownAt(rec, at(79, 21))).find((x) => x.kind === 'right_after')
    expect(c?.title).toBe('Sick soon after eating')
    expect(c?.says).toMatch(/The meal was logged after the vomit for 8 of those, so they can't show which food it is\./)
  })
  test('the fair test says which vomits to count, and that none is only a pointer', () => {
    const feeds = meals(0, 140, [[7, () => DRY], [13, () => WET], [19, (d) => (d % 2 ? DRY : WET)]])
    const signs = feeds.filter((f) => f.form === 'dry').filter((_, i) => i % 11 === 6).map((f) => sign('vomit', f.at + 12 * MIN))
    const c = readClues(knownAt(log({ signs, feeds }), evening(140))).find((x) => x.test)
    expect(c?.title).toMatch(/^Sick soon after dry food/)
    expect(c?.test).toMatch(/^Ask your vet about \d+ weeks without dry food/)
    expect(c?.test).toMatch(/Count only vomits you see within half an hour of a meal/)
    expect(c?.test).toMatch(/one is no answer/)
    expect((c?.test ?? '').length).toBeLessThanOrEqual(300)
  })
})

describe('the vet list leaves nothing out', () => {
  test('on a call night the sign that asked for the call leads, and every other sign is at least named', () => {
    const signs: ClueSign[] = []
    for (let d = 3; d <= 100; d += 1) { signs.push(sign('itch', at(d, 9))); if (d % 7 < 5) signs.push(sign('sneeze', at(d, 15)), sign('cough', at(d, 20))) }
    for (const d of [98, 99, 100]) signs.push(sign('vomit', at(d, 11)))
    const k = knownAt(log({ pet: { name: 'Rex', species: 'dog', sex: 'male' }, signs, feeds: meals(0, 100, [[7, () => DRY], [18, () => DRY]]) }), evening(100))
    const list = vetList(k, readClues(k), true, ['vomit'])
    expect(list?.lines[0]).toMatch(/^In the last 7 days \(7 of 7 days logged\): vomiting 3 times on 3 days/)
    for (const word of ['itching', 'sneezing', 'coughing']) expect(list?.lines.join(' ')).toContain(word)
  })
  test('two days of log still make a list, with both vomits on it', () => {
    const k = knownAt(log({ signs: [sign('vomit', at(0, 20)), sign('vomit', at(1, 5))], feeds: three(1), booked: [{ at: at(2, 10), typed: at(0, 9) }] }), evening(1))
    expect(vetList(k, readClues(k), false)?.lines[0]).toMatch(/^Since the log began on Jan 6 \(2 of 2 days logged\): vomiting 2 times on 2 days\./)
  })
  test('two medicines started together are both on it, each with what came after it', () => {
    const loose = Array.from({ length: 31 }, (_, i) => 41 + i).flatMap((d) => [2, 10, 18].map((h) => sign('diarrhea', at(d, h))))
    const rec = log({ signs: [...loose, ...[3, 10, 17, 24, 31, 38].map((d) => sign('vomit', at(d, 12)))], feeds: three(72), doses: [...pills('Antibiotic', 40, 32), ...pills('Antacid', 41, 31)], booked: [{ at: at(72, 10), typed: at(60, 9) }] })
    const k = knownAt(rec, evening(71))
    const lines = vetList(k, readClues(k), false)?.lines.join('\n') ?? ''
    expect(lines).toMatch(/Medicines on the log: Antibiotic since Feb 15 and Antacid since Feb 16\./)
    expect(lines).toMatch(/More loose stool on Antibiotic\./)
    expect(lines).toMatch(/More loose stool than usual since Antacid started\.|we can't tell which one did it/)
  })
})

describe('the proof that no warning changed', () => {
  test('the half that writes down what the Signal says alone never loads the clue tier, by any road', () => {
    const seen = new Set<string>()
    const walk = (file: string): void => {
      if (seen.has(file)) return
      seen.add(file)
      for (const m of readFileSync(file, 'utf8').matchAll(/^(?:import|export) (?!type )[^'";]*from '(\.{1,2}\/[^']+)'/gm)) walk(resolve(dirname(file), m[1].endsWith('.ts') ? m[1] : `${m[1]}.ts`))
    }
    walk(join(__dirname, 'signalAlone.deno.ts'))
    const names = [...seen].map((f) => f.split('/').pop())
    expect(names).toContain('detection.ts')
    for (const file of ['clues.ts', 'clueTier.ts', 'tellTheVet.ts', 'proveNoWarningChanged.deno.ts']) expect(names).not.toContain(file)
  })
})

describe('what the blind pets caught', () => {
  const plate = (left: number[], from: number, to: number) => (d: number, h: number): Rating | null => (h === 7 && d >= from && d <= to ? (left.includes(d) ? 'some' : 'all') : null)
  // Itch most days for five weeks, then a tablet, then next to none.
  const itchy = (rating: (d: number, h: number) => Rating | null): ClueRecord => log({
    pet: { name: 'Poppy', species: 'dog', sex: 'female' },
    signs: [...Array.from({ length: 24 }, (_, i) => sign('itch', at(2 + Math.floor(i * 1.5), 20))), sign('itch', at(45, 20))],
    feeds: three(75, rating), doses: pills('Tablet', 40, 36), courses: [course('Tablet', 40, 'itch')],
  })
  test('one plate left out of two rated is not "leaving food"', () => {
    const c = isWorking(itchy((d, h) => (h === 7 && d === 70 ? 'some' : h === 7 && d === 72 ? 'all' : null)), 74)
    expect(c?.title).toBe('Less itching on Tablet')
    expect(c?.maybe).toBe('Poppy left food at 1 of the 2 meals you rated in two weeks. If that goes on, call your vet, whatever the itching does.')
  })
  test('four left out of six is, and an itch does not come back up', () => {
    const c = isWorking(itchy(plate([68, 70, 72, 73], 68, 73)), 74)
    expect(c?.title).toBe('Fewer itchy spells on Tablet, but Poppy is leaving food')
    expect(c?.maybe).toMatch(/^4 of the 6 meals you rated in two weeks were left or barely touched/)
    expect(c?.maybe).not.toMatch(/coming back up/)
  })
  test.each([null, 'cough'])('three on a medicine and none before it is never "no less" (given for: %s)', (forSign) => {
    const type = forSign ?? 'vomit'
    const rec = log({ signs: [sign('sneeze', at(5, 9)), sign('sneeze', at(9, 9)), sign('sneeze', at(14, 9)), ...[52, 57, 63].map((d) => sign(type, at(d, 15)))], feeds: three(80), doses: pills('Tablet', 45, 30), courses: [course('Tablet', 45, forSign)] })
    const said = Array.from({ length: 28 }, (_, i) => isWorking(rec, 47 + i)?.title ?? '')
    expect(said.filter((x) => /no less|hasn't eased|No change/i.test(x))).toEqual([])
    expect(said.some((x) => /^More (vomiting|coughing)/.test(x))).toBe(true)
  })
  test('an old habit says so when the new ones do not fit it, and stops being a food test', () => {
    // Up within minutes of dry food once a week for ten weeks; then foam in the small hours as well.
    const habit = Array.from({ length: 12 }, (_, i) => sign('vomit', at(8 + i * 7, 7.2), { typed: at(8 + i * 7, 7.4) }))
    const foam = [80, 83, 86, 89, 91].map((d) => sign('vomit', at(d, 3)))
    const before = readClues(knownAt(log({ signs: habit, feeds: three(95) }), evening(78))).find((c) => c.kind === 'right_after')
    expect(before?.title).toBe('Sick soon after dry food')
    const k = knownAt(log({ signs: [...habit, ...foam], feeds: three(95), booked: [{ at: at(96, 10), typed: at(85, 9) }] }), evening(92))
    const shown = readClues(k, new Set(['right_after']))
    const c = shown.find((x) => x.kind === 'right_after')
    expect(c?.title).toBe('Sick soon after dry food, and at other times now')
    expect(c?.maybe).toBe("Of the 7 vomits in the last three weeks, 2 came soon after eating and 5 did not. This clue doesn't explain those.")
    expect(c?.settle).toMatch(/^Tell your vet it has changed/)
    expect([c?.strength, c?.test, c?.notNow]).toEqual(['early', undefined, undefined])
    expect(vetList(k, shown.filter((x) => x.kind !== 'new_kind'), false)?.lines.join(' ')).toMatch(/Of the 7 vomits in the last three weeks, 2 came soon after eating and 5 did not/)
    expect(shown.some((x) => x.title === 'A different kind of vomiting')).toBe(true) // every meal is on this log, so the stricter clue sees it too
  })
  test('an itch that was already building is not pinned on the food that was new that week', () => {
    const slow = [30, 38, 46, 50, 53, 55, 57, 59].map((d) => sign('itch', at(d, 20)))
    const run = [62, 62.4, 63, 63.4].map((d) => sign('itch', at(Math.floor(d), d % 1 ? 21 : 9)))
    const NEW: Food = ['new', 'Salmon kibble', 'dry', 'salmon']
    const feeds = [...three(61), ...meals(62, 70, [[7, () => NEW], [13, () => WET], [19, () => WET]])]
    const newOnes = (signs: ClueSign[]): Clue[] => readClues(knownAt(log({ signs, feeds }), evening(64))).filter((c) => c.kind === 'what_was_new')
    expect(newOnes(run).length).toBe(1) // out of nowhere, and the new food is worth naming
    expect(newOnes([...slow, ...run])).toEqual([])
  })
})

describe('a card never says "less" while she is being sick again, and never "picking up" about days off the medicine', () => {
  // Sick every other day, then a quieter fortnight, then the medicine and a quiet month.
  const before = [...Array.from({ length: 33 }, (_, i) => 1 + i * 2), 70, 76]
  const on = (from: number, days: number): Partial<ClueRecord> => ({ doses: pills('Steroid', from, days), courses: [{ ...course('Steroid', from, 'vomit'), to: at(from + days - 1, 8) }] })
  test('"less, but it began before" comes down on the fourth vomit of a bad patch', () => {
    const rec = (n: number): ClueRecord => log({ signs: [...before, 90, ...[117, 118, 119, 120].slice(0, n)].map((d) => sign('vomit', at(d, 15))), feeds: three(120), ...on(80, 60) })
    expect(isWorking(rec(0), 116)?.title).toBe('Less vomiting, but it began before Steroid')
    expect(isWorking(rec(4), 120)?.title).toBe('It was less on Steroid, but the vomiting is picking up')
    expect(isWorking(rec(4), 120)?.settle).toMatch(/^Tell your vet about this now/)
  })
  test('and just as fast when the bad patch comes weeks after the card went up', () => {
    const rec = log({ signs: [...before, 90, 126, 127, 129, 130, 131].map((d) => sign('vomit', at(d, 15))), feeds: three(132), ...on(80, 60) })
    expect(isWorking(rec, 125)?.title).toMatch(/^Less vomiting/)
    expect(isWorking(rec, 131)?.title).toBe('It was less on Steroid, but the vomiting is picking up')
  })
  test('nearly her old pace again, but not rare for her days on it: some is back', () => {
    const rec = log({ signs: [...before, 82, 88, 97, 109, 112, 114, 116, 119].map((d) => sign('vomit', at(d, 15))), feeds: three(122), ...on(80, 60) })
    const c = isWorking(rec, 120)
    expect(c?.title).toBe('Steroid: less vomiting at first, but some is back')
    expect(c?.says).toMatch(/^5 vomits in the last 13 days\. Without Steroid it was about 7 in that time\. /)
    expect(c?.settle).toBe('Tell your vet some of it is back. Ask before you stop or change Steroid. If it gets worse, call now.')
    expect(c?.facts.worse).toBe(0)
  })
  test('a second course, started because it came back, is not said to have stopped working on its first day', () => {
    const gap = Array.from({ length: 14 }, (_, i) => 111 + i * 2)
    const steady = Array.from({ length: 40 }, (_, i) => i * 2)
    const two = { doses: [...pills('Steroid', 80, 28), ...pills('Steroid', 140, 28)], courses: [{ ...course('Steroid', 80, 'vomit'), to: at(107, 8) }, { ...course('Steroid', 140, 'vomit'), to: at(167, 8) }] }
    const rec = log({ signs: [...steady, 95, ...gap].map((d) => sign('vomit', at(d, 15))), feeds: three(150), ...two })
    for (const d of [140, 141, 145, 150]) expect(isWorking(rec, d)?.title).not.toMatch(/picking up|lately/)
    const worse = log({ signs: [...steady, 95, ...gap, 141, 143, 145, 147, 149].map((d) => sign('vomit', at(d, 15))), feeds: three(150), ...two })
    expect(isWorking(worse, 149)?.title).toMatch(/picking up|hasn't eased/)
  })
})

describe('has she eaten since', () => {
  const four = (to: number, skip: (d: number, h: number) => boolean = () => false): ClueFeed[] => meals(0, to, [[7, () => DRY], [12, () => WET], [18, () => DRY], [21, () => WET]]).filter((f) => !skip(Math.floor((f.at - at(0, 0)) / DAY), Math.floor(((f.at - at(0, 0)) % DAY) / HOUR)))
  const after = (d: number, h: number) => (x: number, y: number): boolean => x > d || (x === d && y >= h)
  const asked = (rec: ClueRecord, d: number): Clue | undefined => readClues(knownAt(rec, evening(d))).find((c) => c.points.way === 'not_since')
  const sick = [sign('vomit', at(20, 10))]

  test('sick at 10 and nothing logged since, on a log that always has a meal by now', () => {
    const c = asked(log({ signs: sick, feeds: four(20, after(20, 10)) }), 20)
    expect([c?.title, c?.says, c?.maybe, c?.settle]).toEqual([
      'Has Poppy eaten since she was sick?',
      'She was sick at about 10 am today, and no meal has been logged since. There is nearly always one by now.',
      'You may just not have logged it.',
      'If she has eaten, log it. If not, or she turns food down, call your vet today. For a cat, one day without food is enough to call.',
    ])
  })
  test('it leads on Home, is still there three days on, and after two weeks it is the log that has stopped', () => {
    const rec = log({ signs: sick, feeds: four(20, after(20, 10)) })
    const shelf = shelfFor(knownAt(rec, evening(21)), {}, quiet)
    expect(shelf.clues[0].says).toMatch(/^She was sick at about 10 am yesterday/)
    expect(asked(rec, 24)?.title).toBe('Has Poppy eaten since she was sick?')
    expect(asked(rec, 35)?.title).not.toBe('Has Poppy eaten since she was sick?')
  })
  test('one meal logged since ends it. A treat does not', () => {
    expect(asked(log({ signs: sick, feeds: four(20, after(20, 19)) }), 20)).toBeUndefined()
    expect(asked(log({ signs: sick, feeds: [...four(20, after(20, 10)), ...meals(20, 20, [[15, () => TREAT]])] }), 20)).toBeDefined()
  })
  test('an owner who often forgets the evening meals is not asked', () => {
    expect(asked(log({ signs: sick, feeds: four(20, (d, h) => after(20, 10)(d, h) || (d % 5 === 0 && h >= 12)) }), 20)).toBeUndefined()
  })
  test('nor is one who types every meal in at night, when it is asked before that hour', () => {
    const night = four(20, after(20, 10)).map((f) => ({ ...f, typed: at(Math.floor((f.at - at(0, 0)) / DAY), 23) }))
    expect(asked(log({ signs: sick, feeds: night }), 20)).toBeUndefined()
  })
  test('nor is one with a bowl always down, or with less than two weeks of meals', () => {
    expect(asked(log({ signs: sick, feeds: four(20, after(20, 10)), bowls: [{ from: at(0, 0), to: null, typed: at(0, 0), food: 'dry', label: 'Dry food', form: 'dry' }] }), 20)).toBeUndefined()
    expect(asked(log({ signs: [sign('vomit', at(12, 10))], feeds: four(12, after(12, 10)) }), 12)).toBeUndefined()
  })
  test('on a call night it is on the vet list, where she will be asked it first', () => {
    const k = knownAt(log({ signs: [sign('vomit', at(19, 9)), { ...sign('vomit', at(20, 10)), timed: false }], feeds: four(20, after(20, 10)) }), evening(20))
    expect(vetList(k, readClues(k), true)?.lines.join('\n')).toMatch(/Eating: no meal logged since a vomit was found on \w+ \d+ at about 10 am\./)
  })
})

describe('a sign that comes in runs, on a medicine that does nothing for it', () => {
  // Sneezing for four days, every five weeks, before the powder and on it.
  const flares = (to: number): ClueSign[] => Array.from({ length: to + 1 }, (_, d) => d).filter((d) => d % 35 >= 13 && d % 35 <= 16).map((d) => sign('sneeze', at(d, 12)))
  test('a card that could never tell does not turn into "tell your vet now" at the next run', () => {
    const rec = log({ signs: flares(170), feeds: three(170), doses: pills('Powder', 90, 80), courses: [course('Powder', 90, 'sneeze')] })
    for (let d = 94; d <= 168; d += 1) expect([d, isWorking(rec, d)?.settle ?? '']).toEqual([d, expect.not.stringMatching(/Tell your vet about this now/)])
    expect(isWorking(rec, 150)?.title).toBe("Powder: we can't tell yet")
    // A flare at twice her usual is said, with the softer ask.
    expect(isWorking(rec, 155)?.title).toBe('More sneezing lately on Powder')
    expect(isWorking(rec, 155)?.settle).toMatch(/^Tell your vet it has gone up lately\./)
  })
})

describe('on a call night the vet list is about this week', () => {
  // Sick right after her dry food every fifth day for four months. Then four in a week, each hours after any food.
  const habit = Array.from({ length: 23 }, (_, i) => sign('vomit', at(8 + i * 5, 7.25)))
  const list = (signs: ClueSign[], d: number, call = true, feeds = three(130)): string => {
    const k = knownAt(log({ signs, feeds, booked: [{ at: at(d + 3, 10), typed: at(d - 1, 9) }] }), evening(d))
    return vetList(k, readClues(k), call, ['vomit'])?.lines.join('\n') ?? ''
  }
  test('a habit says how many of this week\'s fit it, even when none do', () => {
    const now = [121, 122, 123, 124].map((d) => sign('vomit', at(d, 11)))
    expect(list([...habit, ...now.slice(0, 2)], 122)).toMatch(/^Early clue, not confirmed: 23 of the 25 vomits we could time came within half an hour of eating\..* In the last 7 days, 1 of the 3 we could time came that soon after eating\.$/m)
    // In a run the card gives up its second half. The list still says it, in one line a vet can use.
    const run = list([...habit, ...now, sign('vomit', at(125, 11))], 125)
    expect(run).toMatch(/ In the last 7 days, none of the 5 we could time came that soon after eating\.$/m)
    expect(run).not.toMatch(/^A run like this/m)
    // The clue for a new kind counts both kinds since it began, not only the new one.
    expect(list([...habit, ...[111, 116, 121, 126].map((d) => sign('vomit', at(d, 11)))], 127)).toMatch(/ 4 of the 6 since then did not\. Two kinds can mean two causes/)
    // With no run, and most of three weeks the other kind, the line under the habit says so, and it is said once.
    const late = list([...habit, ...[70, 84, 98, 111, 116, 121, 126].map((d) => sign('vomit', at(d, 11)))], 127)
    expect(late).toMatch(/^Of the \d vomits in the last three weeks, \d came soon after eating and 4 did not\.$/m)
    expect(late).not.toMatch(/In the last 7 days, .* we could time/)
    expect(list(habit, 122)).toMatch(/ The one we could time in the last 7 days did too\.$/m)
    // Before a booked visit there is no week to set apart.
    expect(list([...habit, ...now.slice(0, 2)], 122, false)).not.toMatch(/last 7 days/)
  })
  test('it says fewer meals are on the log, and that this may be the owner', () => {
    const fewer = [...three(100), ...meals(101, 125, [[7, () => DRY]])]
    for (const call of [true, false]) expect(list(habit, 114, call, fewer)).toMatch(/^Eating: Meals on the log are down to about 1 a day, from about 3\. That is eating less or logging less, and the log can't say which\.$/m)
    expect(list(habit, 122)).not.toMatch(/Meals on the log/)
    // With a weight to put it beside, it doesn't take a line of its own.
    const k = knownAt(log({ signs: habit, feeds: fewer, weights: [{ at: at(100, 9), typed: at(100, 9), kg: 4 }] }), evening(114))
    expect(vetList(k, readClues(k), true)?.lines.filter((l) => /Meals on the log/.test(l))).toEqual([expect.stringMatching(/^Weight: 4\.0 kg on Apr 16\. It is the only one logged\. Meals on the log are down to about 1 a day, from about 3\./)])
  })
})

describe('the vet list never prints a zero that something may be hiding', () => {
  const list = (o: Partial<ClueRecord>, call = false): string => {
    const rec = log({ signs: [...Array.from({ length: 12 }, (_, i) => sign('vomit', at(60 + i * 3, 12))), sign('cough', at(110, 9)), sign('cough', at(115, 9))], feeds: three(125), booked: [{ at: at(128, 10), typed: at(120, 9) }], ...o })
    return vetList(knownAt(rec, evening(124)), [], call)?.lines.find((l) => /logged\)/.test(l)) ?? ''
  }
  test('with nothing on board, none is none', () => {
    expect(list({})).toMatch(/^In the last 28 days \(28 of 28 days logged\): coughing 2 times on 2 days and no vomiting\. The 28 days before \(28 logged\): no coughing and vomiting 9 times on 9 days\.$/)
  })
  test.each([['Prednisolone 5mg', 96, 28], ['Prednisolone 5mg', 70, 15], ['Mystery drops', 96, 28]])('%s from day %i for %i days: it says what may be hiding it', (label, from, days) => {
    const line = list({ doses: pills(label, from, days) })
    expect(line).toMatch(new RegExp(`coughing 2 times on 2 days\\. We can't count vomiting: ${label} may be hiding it\\.`))
    expect(line).not.toMatch(/no vomiting/)
  })
  test('with two that could, it names the steroid she is on, not one pill of something the table does not know', () => {
    expect(list({ doses: [...pills('Mystery drops', 90, 1), ...pills('Prednisolone', 96, 28)] })).toMatch(/We can't count vomiting: Prednisolone may be hiding it\./)
    // Two steroids, one after the other: the one still going.
    expect(list({ doses: [...pills('Prednisolone', 80, 10), ...pills('Dexamethasone', 100, 25)] })).toMatch(/We can't count vomiting: Dexamethasone may be hiding it\./)
    // One it doesn't know, still being given, and a visit: the visit, where a steroid may have been injected.
    expect(list({ doses: pills('Mystery drops', 105, 20), visits: [{ at: at(100, 10), typed: at(100, 12) }] })).toMatch(/We can't count vomiting: anything given at the visit may be hiding it\./)
  })
  test('it reads the course as well as the doses, whichever ends later: the last dose is often not logged', () => {
    // Days 40 to 55, with nothing ticked after day 54. Six weeks on from day 55 is day 97, where this stretch begins.
    const day = { drug: 'prednisolone', label: 'Prednisolone', from: at(40, 9), to: at(55, 9), typed: at(40, 9) }
    expect(list({ doses: pills('Prednisolone', 40, 15) })).toMatch(/and no vomiting\./)
    expect(list({ doses: pills('Prednisolone', 40, 15), courses: [day] })).toMatch(/We can't count vomiting: Prednisolone may be hiding it\./)
    // One left open, with no dose ticked for two months, is still being given for all the log knows.
    expect(list({ doses: pills('Prednisolone', 40, 10), courses: [{ ...day, to: null }] })).toMatch(/We can't count vomiting: Prednisolone may be hiding it\./)
  })
  test('a medicine that ended more than six weeks before the stretch, and one that hides nothing, leave the zero alone', () => {
    expect(list({ doses: pills('Prednisolone', 40, 10) })).toMatch(/and no vomiting\./)
    expect(list({ doses: pills('Meloxicam', 96, 28) })).toMatch(/and no vomiting\./)
  })
  test('nor after a visit, where an injection may have been given and never logged', () => {
    expect(list({ visits: [{ at: at(100, 10), typed: at(100, 12) }] })).toMatch(/^Since the visit on Apr 16 .*We can't count vomiting: anything given at the visit may be hiding it\./)
  })
  test('and on a call night too', () => {
    expect(list({ doses: pills('Prednisolone', 96, 28), signs: [...Array.from({ length: 12 }, (_, i) => sign('vomit', at(80 + i * 3, 12))), ...[120, 121, 122].map((d) => sign('diarrhea', at(d, 9)))] }, true)).toMatch(/^In the last 7 days \(7 of 7 days logged\): loose stool 3 times on 3 days\. We can't count vomiting: Prednisolone may be hiding it\./)
  })
})

// ─── The second review. Nine ways a clue could go quiet, or say something untrue, while she got worse ─────────────

const days = (from: number, to: number, step = 1): number[] => Array.from({ length: Math.floor((to - from) / step) + 1 }, (_, i) => from + i * step)
const every = (type: string, from: number, to: number, step = 1, h = 12): ClueSign[] => days(from, to, step).map((d) => sign(type, at(d, h)))
const given = (label: string, from: number, to: number, forSign: string | null, step = 1): Pick<ClueRecord, 'doses' | 'courses'> => ({ doses: days(from, to, step).map((d) => dose(at(d, 8), label)), courses: [{ ...course(label, from, forSign), to: at(to, 9) }] })
const words = (c: Clue | undefined): string => (c ? [c.title, c.says, c.maybe, c.settle].join(' ') : '')

describe('after the last dose, the card looks at what came next', () => {
  // A cough every other day, none on the tablet, and back two days after the last one.
  const back = log({ signs: [...every('cough', 0, 78, 2), ...[144, 145, 146, 147, 148, 149, 150, 152, 153, 155, 156, 158].map((d) => sign('cough', at(d, 12)))], feeds: three(160), ...given('Tablet', 80, 142, 'cough') })
  test('three back, and it leads with that, says to tell the vet now, and never goes back to good news', () => {
    for (const n of nights(back, 146, 158, 120)) {
      expect([n.d, n.shelf.clues[0]?.title]).toEqual([n.d, 'Coughing is back since Tablet ended'])
      expect(n.shelf.clues[0]?.settle).toBe('Tell your vet about this now, and when Tablet ended. Ask before you give it again.')
      expect(n.all.some((c) => /^Less|^No change/.test(c.title))).toBe(false)
    }
    expect(isWorking(back, 148)?.says).toMatch(/^5 coughs in the 6 days since the last dose on May 28\. Without Tablet it was about 3 in that time\. Coughing: \d+ in \d+ logged days off it\. Fewer on it, over 56 logged days\./)
    expect(isWorking(back, 148)?.maybe).toBe('Tablet may have been holding it down, or this may be a new bad patch.')
  })
  test('one or two back, and the count is on the card from that evening', () => {
    expect(isWorking(back, 143)?.says).not.toMatch(/since the last dose/)
    expect(isWorking(back, 144)?.says).toMatch(/^1 cough since the last dose on May 28\. /)
    expect(isWorking(back, 145)?.says).toMatch(/^2 coughs since the last dose on May 28\. /)
  })
  test('"tell your vet now" does not turn into "less" when the tablets run out', () => {
    const itch = log({ pet: { name: 'Poppy', species: 'dog', sex: 'female' }, signs: [...every('itch', 0, 78, 2), ...days(116, 130).flatMap((d) => [sign('itch', at(d, 8)), sign('itch', at(d, 16))])], feeds: three(130), ...given('Tablet', 80, 115, 'itch') })
    for (const n of nights(itch, 117, 130, 100)) {
      const c = n.all.find((x) => x.kind === 'is_it_working')
      expect([n.d, c?.settle]).toEqual([n.d, expect.stringMatching(/^Tell your vet about this now/)])
    }
  })
  test('it is never said to have stayed away when it has not', () => {
    // One cough three days after the last tablet, then every day from day 149.
    const rec = log({ signs: [...every('cough', 0, 98, 2), sign('cough', at(130, 12)), ...every('cough', 149, 172)], feeds: three(172), ...given('Tablet', 100, 127, 'cough') })
    expect(isWorking(rec, 148)?.says).toMatch(/^1 cough since the last dose on May 13\. /)
    for (let d = 128; d <= 172; d += 1) expect(words(isWorking(rec, d))).not.toMatch(/not come back/)
    for (const d of [152, 155, 171]) expect([d, isWorking(rec, d)?.title]).toEqual([d, 'Coughing is back since Tablet ended'])
  })
  test('back after every course is said, since that is the best evidence there is', () => {
    const two = { doses: [...pills('Tablet', 60, 28), ...pills('Tablet', 120, 28)], courses: [60, 120].map((d) => ({ ...course('Tablet', d, 'cough'), to: at(d + 27, 9) })) }
    const rec = log({ signs: [...every('cough', 0, 58, 2), ...every('cough', 89, 119, 2), ...every('cough', 149, 170, 2)], feeds: three(170), ...two })
    expect(isWorking(rec, 158)?.maybe).toBe('It came back after both courses, so Tablet may have been holding it down.')
  })
  test('another medicine that was there for the same days and ended too is named, since it could be that one', () => {
    const coughs = [...every('cough', 0, 78, 2), ...every('cough', 143, 160, 2)]
    const card = (rec: ClueRecord, label: string): Clue | undefined => readClues(knownAt(rec, evening(156))).find((c) => c.kind === 'is_it_working' && c.title.endsWith(`${label} ended`))
    const both = (to: number): ClueRecord => { const a = given('Tablet', 80, 140, 'cough'); const b = given('Syrup', 85, to, 'cough'); return log({ signs: coughs, feeds: three(160), doses: [...a.doses, ...b.doses].sort((x, y) => x.at - y.at), courses: [...a.courses, ...b.courses] }) }
    expect(card(both(140), 'Tablet')?.title).toBe('Coughing is back since Tablet ended')
    expect(card(both(140), 'Tablet')?.maybe).toBe('Tablet and Syrup were given over the same days and have both ended. Either may have been holding it down, or this may be a new bad patch.')
    expect(card(both(140), 'Syrup')?.maybe).toBe('Syrup and Tablet were given over the same days and have both ended. Either may have been holding it down, or this may be a new bad patch.')
    // One she is still on is not what was holding it down: it is back all the same.
    expect(card(both(160), 'Tablet')?.maybe).toBe('Tablet may have been holding it down, or this may be a new bad patch.')
  })
  test('fewer meals logged on it, and the card says it may never have gone down', () => {
    const thin = three(160).filter((f) => { const d = Math.floor((f.at - at(0, 0)) / DAY); return d < 80 || d > 140 || (f.at - at(d, 0)) / 3_600_000 < 9 })
    const rec = log({ signs: [...every('cough', 0, 78, 2), ...every('cough', 84, 138, 9), ...every('cough', 143, 160, 2)], feeds: thin, ...given('Tablet', 80, 140, 'cough') })
    expect(isWorking(rec, 156)?.title).toBe('Coughing is back since Tablet ended')
    expect(isWorking(rec, 156)?.maybe).toBe('You logged fewer meals while she was on Tablet, so some coughs may have been missed then, and it may never have gone down. Or this may be a new bad patch.')
    expect(isWorking(rec, 156)?.settle).toMatch(/^Tell your vet about this now/)
  })
  test('a medicine that has stopped is not one to "keep giving", or to "stop or change"', () => {
    const same = log({ signs: every('cough', 0, 120, 2), feeds: three(125), ...given('Tablet', 80, 110, 'cough') })
    expect(words(isWorking(same, 109))).toMatch(/Keep giving it until you have asked/)
    expect(words(isWorking(same, 120))).not.toMatch(/[Kk]eep giving|stop or change/)
    const worse = log({ signs: [...every('vomit', 0, 78, 13), ...every('vomit', 82, 108, 2)], feeds: three(125), ...given('Tablet', 80, 108, 'itch') })
    expect(isWorking(worse, 105)?.settle).toMatch(/^Tell your vet about this now.*Ask before you stop or change Tablet\./)
    expect(isWorking(worse, 118)?.settle).toBe('Tell your vet about this, and ask before you give Tablet again. It was last logged on Apr 24.')
  })
})

describe('on a medicine, the last two weeks count as much as the day we looked', () => {
  test('good news counted up to three weeks ago starts with what has come since, from the first one, and wears its date at three', () => {
    // None on the tablet from day 80. Back at the old pace from day 116, while she is still on it.
    const rec = log({ signs: [...every('cough', 0, 78, 2), ...every('cough', 116, 130, 2)], feeds: three(130), ...given('Tablet', 80, 130, 'cough') })
    expect(isWorking(rec, 114)?.title).toBe('Less coughing on Tablet')
    expect(isWorking(rec, 114)?.says).toMatch(/^Coughing: \d+ in \d+ logged days off it\. Fewer on it, over 28 logged days\. 7 more coughs came in the two weeks before the first dose\. We leave them out\. Counted up to Apr 23\.$/)
    expect(isWorking(rec, 116)?.says).toMatch(/^1 cough since Apr 23\. Coughing: \d+ in \d+ logged days off it\. Fewer on it, over 28 logged days\./)
    expect(isWorking(rec, 118)?.says).toMatch(/^2 coughs since Apr 23\. /)
    for (let d = 120; d <= 130; d += 1) expect([d, isWorking(rec, d)?.title]).toEqual([d, expect.not.stringMatching(/^(Less coughing|No change in coughing) on Tablet( yet)?$/)])
  })
  test('counts made tonight say how many of them came this week', () => {
    // The set day is day 107, and the last three days before it hold every cough on the tablet.
    const rec = log({ signs: [...every('cough', 0, 78, 1), ...[105, 106, 107].map((d) => sign('cough', at(d, 12)))], feeds: three(130), ...given('Tablet', 80, 130, 'cough') })
    expect(isWorking(rec, 107)?.title).toBe('Less coughing on Tablet, up to this week')
    expect(isWorking(rec, 107)?.says).toMatch(/^3 coughs in the last 7 days\. Coughing: 3 in 28 logged days on it, /)
  })
  test('"no change" does not stand while the last two weeks are twice her usual', () => {
    const rec = log({ signs: [...every('cough', 0, 115, 5), ...every('cough', 118, 140, 2)], feeds: three(140), ...given('Tablet', 80, 140, 'cough') })
    expect(isWorking(rec, 112)?.title).toBe('No change in coughing on Tablet yet')
    const c = isWorking(rec, 134)
    expect(c?.title).toBe('No less coughing on Tablet, and more lately')
    expect(c?.says).toMatch(/^7 coughs in the last 14 days\. Without Tablet it was about 3 in that time\./)
    expect(c?.settle).toBe('Tell your vet it has gone up lately. Ask before you stop or change Tablet. If it gets worse, call now.')
  })
  test('"some is back" never says how many more to wait for, and says so when it is back to its old pace', () => {
    const some = log({ signs: [...every('vomit', 0, 78, 2), ...[82, 88, 97, 109, 112, 114, 116, 119].map((d) => sign('vomit', at(d, 15)))], feeds: three(122), doses: pills('Steroid', 80, 60), courses: [course('Steroid', 80, 'vomit')] })
    expect(isWorking(some, 120)?.title).toBe('Steroid: less vomiting at first, but some is back')
    expect(isWorking(some, 120)?.settle).toBe('Tell your vet some of it is back. Ask before you stop or change Steroid. If it gets worse, call now.')
    expect(words(isWorking(some, 120))).not.toMatch(/more this week|call then/)
  })
  test('the counts say what day they were counted up to', () => {
    const rec = log({ signs: every('cough', 0, 78, 2), feeds: three(140), ...given('Tablet', 80, 140, 'cough') })
    expect(isWorking(rec, 107)?.says).toBe('Coughing: 33 in 66 logged days off it. Fewer on it, over 28 logged days. 7 more coughs came in the two weeks before the first dose. We leave them out.')
    expect(isWorking(rec, 120)?.says).toBe('Coughing: 33 in 66 logged days off it. Fewer on it, over 28 logged days. 7 more coughs came in the two weeks before the first dose. We leave them out. Counted up to Apr 23.')
  })
})

describe('a harmful medicine is not let off', () => {
  // Sick about twice a week. An antibiotic for itching, and sick every day on it. No worse than usual before either course.
  const world = (starts: number[], forSign: string | null): ClueRecord => log({
    signs: [...every('vomit', 1, 57, 4), ...(starts.includes(60) ? every('vomit', 61, 73) : []), ...every('vomit', 77, 93, 4), ...every('vomit', 96, 108), ...every('vomit', 112, 116, 4), ...every('itch', 0, 118, 3)], feeds: three(118),
    doses: starts.flatMap((s) => pills('Antibiotic', s, 14)), courses: starts.map((s) => ({ ...course('Antibiotic', s, forSign), to: at(s + 13, 9) })),
  })
  test.each([['one course', [95], 'itch'], ['two courses', [60, 95], 'itch'], ['two courses, and nobody said what it is for', [60, 95], null]] as const)('%s', (_, starts, forSign) => {
    for (const d of [102, 108, 111, 114]) {
      const c = isWorking(world([...starts], forSign), d)
      expect([d, c?.title]).toEqual([d, expect.stringMatching(/^More vomiting (than usual since|on) Antibiotic/)])
      expect(c?.settle).toMatch(/^Tell your vet about this now/)
      expect(words(c)).not.toMatch(/already up|in the three days before/)
    }
  })
  test('given for it each time it came, the card says so, and with a count', () => {
    // A pill two hours after most sneezes, for a cat who sneezes in runs.
    const runs = [20, 60, 100].flatMap((d) => [d, d + 1, d + 2, d + 3])
    const rec = log({ signs: runs.map((d) => sign('sneeze', at(d, 9))), feeds: three(130), doses: runs.map((d) => dose(at(d, 11), 'Allergy tablet')) })
    const c = days(104, 125).map((d) => isWorking(rec, d)).find((x) => x?.facts.why === 'came_first')
    expect(c?.title).toBe('More sneezing around Allergy tablet')
    expect(c?.maybe).toMatch(/^Sneezing came in the three days before (both|all 3) of its courses, so it may be why Allergy tablet was given\.$/)
  })
  test('once a week is one treatment, not a new one each time', () => {
    const rec = log({ signs: [...every('vomit', 3, 79, 14), ...every('vomit', 81, 110, 1, 15), ...every('itch', 0, 110, 3)], feeds: three(110), doses: days(80, 110, 7).map((d) => dose(at(d, 8), 'Weekly tablet')), courses: [course('Weekly tablet', 80, 'itch')] })
    for (const d of days(84, 110)) {
      const c = isWorking(rec, d)
      expect([d, c?.title]).toEqual([d, expect.stringMatching(/^More vomiting (than usual since|on) Weekly tablet/)])
      if (/^Day/.test(c?.says ?? '')) expect(c?.says).toMatch(new RegExp(`^Day ${d - 79}\\.`))
    }
    // With no course on file, the doses themselves show the spacing once there are three.
    const bare = isWorking({ ...rec, courses: [] }, 100)
    expect(bare?.title).toMatch(/^More vomiting (than usual since|on) Weekly tablet/)
  })
  test('a day with a single dose is neither on it nor off it', () => {
    const one = { signs: [...every('cough', 0, 78, 2), sign('cough', at(31, 15))], feeds: three(120), courses: [{ ...course('Tablet', 80, 'cough'), to: at(110, 9) }] }
    const off = (r: ClueRecord): number => Number(isWorking(r, 107)?.facts.offDays)
    expect(off(log({ ...one, doses: [dose(at(31, 8), 'Tablet'), ...pills('Tablet', 80, 31)] }))).toBe(off(log({ ...one, doses: pills('Tablet', 80, 31) })) - 1)
  })
  test('what started "the same week" as a course did', () => {
    const NEW: Food = ['new', 'New stew', 'wet', 'beef']
    const world_ = (from: number): string => {
      const feeds = meals(0, 125, [[7, () => DRY], [13, (d) => (d >= from ? NEW : WET)], [19, () => WET]])
      const two = { doses: [...pills('Tablet', 40, 10), ...pills('Tablet', 95, 28)], courses: [40, 95].map((d, i) => ({ ...course('Tablet', d, 'cough'), to: at(d + (i ? 27 : 9), 9) })) }
      return String(isWorking(log({ signs: every('cough', 0, 125, 6), feeds, ...two }), 124)?.facts.fair)
    }
    expect(world_(96)).toMatch(/^New stew started the same week, so we can't tell which one did it\.$/)
    expect(world_(41)).not.toMatch(/same week/)
  })
})

describe('until a meal is eaten', () => {
  const four = (to: number, upTo: (d: number, h: number) => boolean): ClueFeed[] => meals(0, to, [[7, () => DRY], [12, () => WET], [18, () => DRY], [21, () => WET]]).filter((f) => upTo(Math.floor((f.at - at(0, 0)) / DAY), Math.floor(((f.at - at(0, 0)) % DAY) / HOUR)))
  const before = four(40, (d, h) => d < 40 || h < 10)
  const sick = [3, 12, 22, 40].map((d) => sign('vomit', at(d, 10)))
  const turned = (d: number, h: number, rating: Rating): ClueFeed => ({ ...meals(d, d, [[h, () => WET]])[0], rating })
  const asked = (rec: ClueRecord, d: number): Clue | undefined => readClues(knownAt(rec, evening(d))).find((c) => c.kind === 'cannot_see_eating')
  test('no meal ever again: something is said about it every evening', () => {
    const rec = log({ signs: [...sick, sign('cough', at(44, 12)), sign('cough', at(50, 12))], feeds: before })
    for (const n of nights(rec, 40, 62)) expect([n.d, n.shelf.clues[0]?.kind]).toEqual([n.d, 'cannot_see_eating'])
    expect(asked(rec, 45)?.says).toBe('She was sick at about 10 am on Feb 15, and no meal has been logged since. That is 5 days.')
  })
  test('one turned down does not end it, and is said. One eaten does', () => {
    const rec = log({ signs: sick, feeds: [...before, turned(40, 18, 'refused')] })
    for (const d of [40, 41, 42, 45]) expect([d, asked(rec, d)?.title]).toEqual([d, 'Has Poppy eaten since she was sick?'])
    expect(asked(rec, 40)?.says).toBe('She was sick at about 10 am today, and the one meal logged since was turned down.')
    expect(asked(rec, 40)?.settle).toBe('If she has eaten since, log it. If not, call your vet today. For a cat, one day without food is enough to call.')
    const picked = log({ signs: sick, feeds: [...before, turned(40, 18, 'refused'), turned(41, 7, 'picked')] })
    expect(asked(picked, 41)?.says).toBe('She was sick at about 10 am yesterday, and the 2 meals logged since were turned down or barely touched.')
    expect(asked(log({ signs: sick, feeds: [...before, turned(40, 18, 'refused'), turned(41, 7, 'some')] }), 41)?.title).not.toBe('Has Poppy eaten since she was sick?')
  })
  test('sick again an hour ago does not start the count over', () => {
    const again = log({ signs: [...sick, sign('vomit', at(41, 20.5))], feeds: before })
    expect(asked(again, 41)?.says).toMatch(/^She was sick at about 10 am yesterday, and no meal has been logged since\./)
  })
  test('the vet list says what was offered', () => {
    const rec = log({ signs: sick, feeds: [...before, turned(40, 18, 'refused')] })
    const k = knownAt(rec, evening(41))
    expect(vetList(k, readClues(k), true)?.lines.join('\n')).toMatch(/^Eating: no meal eaten since Poppy was sick on Feb 15 at about 10 am\. Before that|^Eating: no meal eaten since Poppy was sick on Feb 15 at about 10 am\. 1 meal offered since was turned down/m)
  })
})

describe('eating less for a long time is still eating less', () => {
  const at4 = (from: number, to: number, hours: number[], rating: Rating | null): ClueFeed[] => meals(from, to, hours.map((h) => [h, () => (h % 2 ? DRY : WET)] as [number, () => Food]), () => rating)
  const cough = [6, 20, 34, 48, 62, 76, 90, 104, 118].map((d) => sign('cough', at(d, 12)))
  test('four meals a day down to one: on Home from the second week, and still there after two months', () => {
    const rec = log({ signs: cough, feeds: [...at4(0, 59, [7, 12, 17, 20], 'all'), ...at4(60, 120, [7], null)] })
    for (const n of nights(rec, 70, 120, 40)) expect([n.d, n.shelf.clues.some((c) => c.kind === 'cannot_see_eating')]).toEqual([n.d, true])
    expect(readClues(knownAt(rec, evening(120))).find((c) => c.kind === 'cannot_see_eating')?.says).toMatch(/^You log about 1 meal a day now, down from about 4 before\./)
  })
  test('an owner who moved to fewer, bigger meals, and says they are finished, is not asked for ever', () => {
    const rec = log({ signs: cough, feeds: [...at4(0, 59, [7, 12, 17, 20], 'all'), ...at4(60, 120, [7], 'all')] })
    expect(readClues(knownAt(rec, evening(118))).some((c) => c.kind === 'cannot_see_eating')).toBe(false)
  })
  test('fewer meals that are all finished is only her new pace once it has lasted, and stopped falling', () => {
    // One a day from four, four to six weeks ago: much of the six weeks it is read against was still at four.
    const lately = log({ signs: cough, feeds: [...at4(0, 59, [7, 12, 17, 20], 'all'), ...at4(60, 120, [7], 'all')] })
    for (const d of [90, 96, 100, 104]) expect([d, readClues(knownAt(lately, evening(d))).some((c) => c.kind === 'cannot_see_eating')]).toEqual([d, true])
    // Two a day for two months, then one. The two had become her pace. The one has not.
    const again = log({ signs: cough, feeds: [...at4(0, 39, [7, 12, 17, 20], 'all'), ...at4(40, 105, [7, 17], 'all'), ...at4(106, 130, [7], 'all')] })
    expect(readClues(knownAt(again, evening(104))).some((c) => c.kind === 'cannot_see_eating')).toBe(false)
    for (const d of [119, 122, 126]) expect([d, readClues(knownAt(again, evening(d))).some((c) => c.kind === 'cannot_see_eating')]).toEqual([d, true])
  })
  test('hardly any meals logged is on the vet list too, on a night she calls', () => {
    const rec = log({ signs: [...every('vomit', 3, 73, 10), ...every('vomit', 85, 88)], feeds: [...three(70), ...meals(75, 88, [[7, () => DRY]]).filter((_, i) => i % 6 === 0)] })
    const k = knownAt(rec, evening(88))
    expect(vetList(k, readClues(k), true)?.lines.join('\n')).toMatch(/^Eating: Meals were logged on only 3 days of the last two weeks\./m)
  })
})

describe('the vet list never prints a zero that something may be hiding, in either half', () => {
  const booked = [{ at: at(91, 10), typed: at(87, 10) }]
  const line = (o: Partial<ClueRecord>, d = 88, call = false): string => { const k = knownAt(log({ feeds: three(d), booked, ...o }), evening(d)); return vetList(k, readClues(k), call)?.lines.find((l) => /logged\)/.test(l)) ?? '' }
  test('the four weeks before are looked at as hard as the last four', () => {
    const l = line({ signs: [...every('vomit', 2, 30, 3), ...every('vomit', 62, 88, 3)], ...given('Prednisolone', 32, 60, 'vomit') })
    expect(l).not.toMatch(/no vomiting/)
    expect(l).toMatch(/ The 28 days before \(28 logged\): we can't count vomiting, since Prednisolone may have been hiding it\.$/)
  })
  test('ear drops count too, as they do in the live app, but a medicine that is swallowed is named first', () => {
    const drops = { doses: pills('Ear drops', 60, 29).map((d) => ({ ...d, local: true })), courses: [{ ...course('Ear drops', 60, 'itch'), local: true }] }
    const l = line({ signs: every('itch', 2, 58, 2), ...drops })
    expect(l).not.toMatch(/no itching/)
    expect(l).toMatch(/We can't count itching: Ear drops may be hiding it\./)
    expect(line({ signs: [...every('vomit', 2, 50, 5), sign('cough', at(80, 9))], ...drops })).not.toMatch(/no vomiting/)
    const both = { doses: [...drops.doses, ...pills('Prednisolone', 50, 10)].sort((a, b) => a.at - b.at), courses: drops.courses }
    expect(line({ signs: every('itch', 2, 58, 2), ...both })).toMatch(/We can't count itching: Prednisolone may be hiding it\./)
  })
})

describe('what the vet list says about a medicine', () => {
  const booked = [{ at: at(91, 10), typed: at(87, 10) }]
  const list = (o: Partial<ClueRecord>, d = 88, call = false): string => { const k = knownAt(log({ feeds: three(d), booked, ...o }), evening(d)); return vetList(k, readClues(k), call)?.lines.join('\n') ?? '' }
  test('given now and then, it says from when, and that it was now and then', () => {
    expect(list({ signs: every('vomit', 2, 88, 6), doses: [...pills('Allergy tablet', 60, 1), ...pills('Allergy tablet', 67, 6), ...pills('Allergy tablet', 80, 8)] })).toMatch(/Medicines on the log: Allergy tablet on and off since Mar 7\./)
    expect(list({ signs: every('vomit', 2, 88, 6), doses: pills('Allergy tablet', 80, 9) })).toMatch(/Medicines on the log: Allergy tablet since Mar 27\./)
  })
  test('all three that started together are named, not the first two', () => {
    const three_ = { doses: ['Alpha', 'Bravo', 'Charlie'].flatMap((l) => pills(l, 60, 29)), courses: ['Alpha', 'Bravo', 'Charlie'].map((l) => course(l, 60)) }
    const l = list({ signs: [...every('vomit', 3, 57, 9), ...every('vomit', 61, 88), ...every('vomit', 61, 88, 1, 18)], ...three_ }, 88, true)
    for (const name of ['Alpha', 'Bravo', 'Charlie']) expect(l).toMatch(new RegExp(`(More vomiting (on|than usual since) |The same goes for [A-Za-z ]*)${name}`))
  })
})

describe('small things that were not true', () => {
  test('a run that is part of a cough five weeks old is not "one run", and nobody calls it a bug', () => {
    const cough = (from: number): ClueSign[] => [...every('cough', from, 78, 9), ...[84, 85, 85, 86, 86].map((d, i) => sign('cough', at(d, 9 + 5 * (i % 2))))]
    const rec = (from: number): ClueRecord => log({ signs: [...every('vomit', 3, 80, 25), ...cough(from)], feeds: [...three(90), ...meals(83, 90, [[16, () => ['new', 'New stew', 'wet', 'duck'] as Food]])] })
    const run = (from: number): Clue | undefined => readClues(knownAt(rec(from), evening(87))).find((c) => c.kind === 'what_was_new' && c.points.sign === 'cough')
    expect(run(51)?.maybe).toBe('The coughing has come and gone since Feb 26, so this may be more of the same.')
    expect(run(200)?.maybe).toBe('One run can be chance, or a bug, or something neither of us could see.')
  })
  test('"on it" says how many of those days had a dose, when many did not', () => {
    const some = days(80, 125).filter((d) => d % 8 < 5).map((d) => dose(at(d, 8), 'Allergy tablet'))
    const says = (doses: ClueDose[]): string => isWorking(log({ signs: every('sneeze', 0, 125, 2), feeds: three(125), doses, courses: [course('Allergy tablet', 80, 'sneeze')] }), 112)?.says ?? ''
    expect(says(some)).toMatch(/in 28 logged days on it \(a dose on 19\), /)
    expect(says(pills('Allergy tablet', 80, 46))).toMatch(/in 28 logged days on it, /)
    expect(says(days(80, 125).filter((d) => d % 7 === 3).map((d) => dose(at(d, 8), 'Allergy tablet')))).not.toMatch(/a dose on/)
  })
  test('what a photo read said that evening is what was known, not what it was corrected to later. A dry treat is called a treat', () => {
    const iso = (t: number): string => new Date(t).toISOString()
    const food = (o: Record<string, string>): Dump['foods'] extends Map<string, infer R> ? R : never => ({ id: 'x', brand: 'Acme', product_name: 'Crunchy', primary_protein: 'Chicken', format: 'dry_kibble', food_type: 'treat', ...o })
    const dump = {
      pet: { name: 'Poppy', species: 'cat', dob: null, sex: 'female' }, tz: 'UTC',
      events: [{ id: 'e1', event_type: 'vomit', occurred_at: iso(at(10, 9)), created_at: iso(at(10, 9)), deleted_at: null, occurred_at_confidence: 'witnessed' }],
      meals: [{ event_id: 'm1', occurred_at: iso(at(10, 7)), created_at: iso(at(10, 7)), deleted_at: null, food_item_id: 'x', intake_rating: null }],
      components: [], foods: new Map([['x', food({})]]), administrations: [], medItems: new Map(), regimens: [], trials: [], arrangements: [], weights: [], acks: [], visits: [], appointments: [],
      analyses: [{ event_id: 'e1', created_at: iso(at(10, 9.1)), edited_at: iso(at(30, 9)), blood_present: 'none', foreign_material_present: 'no', ai_raw_payload: { blood_present: 'coffee_ground' } }],
    } as unknown as Dump
    expect(clueRecordAtT(dump, evening(11)).photoFlags.map((f) => f.flag)).toEqual(['blood'])
    expect(clueRecordAtT(dump, evening(31)).photoFlags).toEqual([])
    expect(clueRecordAtT(dump, evening(11)).feeds.map((f) => [f.label, f.form, f.treat, isMeal(f)])).toEqual([['Acme chicken treats', 'dry', true, false]])
  })
  test('kibble given as a treat is not one of her meals: not on the vet list, not in "has she eaten", not in the pace', () => {
    // Two rated meals a day for a week, and the same again in handfuls of kibble logged as treats, one of them turned down.
    const snack = days(83, 89).map((d): ClueFeed => ({ id: `s${d}`, at: at(d, 15), typed: at(d, 15), food: 'k', label: 'Acme turkey treats', form: 'dry', proteins: ['turkey'], rating: d === 86 ? 'refused' : 'all', treat: true }))
    const rated = three(90).map((f): ClueFeed => (f.at > at(83, 0) ? { ...f, rating: f.at > at(89, 0) ? 'some' : 'all' } : f))
    const eatingLine = (feeds: ClueFeed[]): string | undefined => { const k = knownAt(log({ signs: every('vomit', 5, 90, 9), feeds }), evening(90)); return vetList(k, readClues(k), true)?.lines.find((l) => l.startsWith('Eating:')) }
    expect(eatingLine(rated)).toMatch(/^Eating: \d+ meals rated in two weeks, \d only partly eaten\./)
    expect(eatingLine([...rated, ...snack])).toMatch(/ A treat was turned down on Apr \d+\.$/)
    expect(eatingLine([...rated, ...snack])?.replace(/ A treat was turned down on Apr \d+\.$/, '')).toBe(eatingLine(rated))
    expect(eatingLine([...rated, ...snack.map(({ treat: _, ...f }) => f)])).not.toBe(eatingLine(rated))
    // Sick at noon, and a handful of kibble since: that is not a meal, so it still asks.
    const sick = log({ signs: [...every('vomit', 5, 80, 15), sign('vomit', at(89, 12))], feeds: [...three(90).filter((f) => f.at < at(89, 12)), { ...snack[0], id: 'last', at: at(89, 20), typed: at(89, 20) }] })
    expect(readClues(knownAt(sick, at(90, 13))).some((c) => c.points.way === 'not_since')).toBe(true)
  })
})

describe('what "off it" and "the last dose" mean', () => {
  test('days on another medicine that are left out are said to be left out', () => {
    // Sneezing on the steroid's days, none on ordinary days, and the allergy tablet is judged against ordinary days only.
    const doses = [...pills('Allergy tablet', 60, 28), ...pills('Steroid', 95, 20)]
    const rec = log({ signs: [...every('sneeze', 62, 86, 2), ...every('sneeze', 96, 114, 2)], feeds: three(120), doses, courses: [{ ...course('Allergy tablet', 60, 'sneeze'), to: at(87, 9) }] })
    const c = readClues(knownAt(rec, evening(112))).find((x) => x.kind === 'is_it_working' && x.points.at === 'drug:allergy tablet')
    expect(c?.says).toMatch(/, none logged in \d+ off it and off Steroid\./)
    const alone = log({ ...rec, doses: pills('Allergy tablet', 60, 28) })
    expect(readClues(knownAt(alone, evening(112))).find((x) => x.points.at === 'drug:allergy tablet')?.says).not.toMatch(/and off/)
  })
  test('one more tablet given on its own later is the last dose', () => {
    const doses = [...pills('Tablet', 80, 28), dose(at(118, 8), 'Tablet')]
    const rec = log({ signs: [...every('cough', 0, 78, 2), ...every('cough', 109, 130, 1)], feeds: three(130), doses, courses: [{ ...course('Tablet', 80, 'cough'), to: at(107, 9) }] })
    expect(isWorking(rec, 124)?.says).toMatch(/^6 coughs in the 6 days since the last dose on May 4\. /)
    expect(words(isWorking(rec, 124))).not.toMatch(/Apr 23\. Without|last dose on Apr/)
  })
  test('more of it on a medicine, and as much since the last dose: it says the medicine may not be it', () => {
    const on = every('vomit', 80, 100, 2)
    const rec = (after: ClueSign[]): ClueRecord => log({ signs: [...every('vomit', 3, 75, 24), ...on, ...after], feeds: three(125), doses: pills('Antibiotic', 80, 21), courses: [{ ...course('Antibiotic', 80, 'itch'), to: at(100, 9) }] })
    expect(isWorking(rec(every('vomit', 102, 124, 2)), 118)?.maybe).toBe('It has gone on since the last dose, so it may not be Antibiotic.')
    expect(isWorking(rec(every('vomit', 102, 124, 2)), 118)?.settle).toMatch(/^Tell your vet about this now\./)
    expect(isWorking(rec([]), 118)?.maybe).not.toMatch(/gone on/)
  })
  test('given with no rhythm is not "every other day"', () => {
    const gaps = [1, 3, 1, 2, 3, 2, 1, 3, 2, 2, 1, 3]
    const doses = gaps.reduce((ds, g) => [...ds, ds[ds.length - 1] + g], [80]).map((d) => dose(at(d, 8), 'Tablet'))
    const k = knownAt(log({ signs: every('cough', 0, 110, 3), feeds: three(110), doses }), evening(104))
    expect(runsOf(k, 'tablet').map((r) => [r.every, r.to - r.last])).toEqual([[0, 0]])
    const other = knownAt(log({ signs: every('cough', 0, 110, 3), feeds: three(110), doses: days(80, 104).filter((d) => d % 2 === 0).map((d) => dose(at(d, 8), 'Tablet')) }), evening(104))
    expect(runsOf(other, 'tablet').map((r) => r.every)).toEqual([2])
  })
})

describe('every bout in the log is on a medicine card somewhere', () => {
  const says = (rec: ClueRecord, d: number, drug = 'tablet'): string => readClues(knownAt(rec, evening(d))).find((c) => c.kind === 'is_it_working' && c.points.at === `drug:${drug}`)?.says ?? ''
  test('the ones in the two weeks before the first dose are not counted, and it says how many', () => {
    // 40 coughs before the tablet: 33 on the days off it, 7 in the two weeks before it.
    const rec = log({ signs: every('cough', 0, 78, 2), feeds: three(140), ...given('Tablet', 80, 140, 'cough') })
    expect(says(rec, 107)).toBe('Coughing: 33 in 66 logged days off it. Fewer on it, over 28 logged days. 7 more coughs came in the two weeks before the first dose. We leave them out.')
    expect(says(rec, 120)).toMatch(/ 7 more coughs came in the two weeks before the first dose\. We leave them out\. Counted up to Apr 23\.$/)
  })
  test('so "none logged off it" is never read beside a log that has some off it', () => {
    // Four coughs before the tablet: three in the two weeks before it, and one on the day of a single tablet a month earlier.
    const signs = [51, 70, 74, 78, 83, 87, 91, 95].map((d) => sign('cough', at(d, 12)))
    const rec = log({ signs, feeds: three(110), doses: [dose(at(51, 8), 'Tablet'), ...pills('Tablet', 80, 31)], courses: [course('Tablet', 80, 'cough')] })
    expect(says(rec, 107)).toMatch(/, none logged in \d+ off it\. 4 more coughs came in the two weeks before the course or around a one off dose\. We leave them out\./)
  })
  test('one on a day with nothing else logged, and one from long before, are said too', () => {
    const bare = three(158).filter((f) => ![40, 41].includes(Math.floor((f.at - START) / DAY)))
    const rec = log({ signs: every('cough', 0, 128, 4), feeds: bare, ...given('Tablet', 130, 158, 'cough') })
    // Days 0 to 39 are more than three months before the first dose. Day 40 has a cough and nothing else.
    expect(says(rec, 157)).toMatch(/ off it\. Fewer on it, over 28 logged days\. 15 more coughs came more than three months before the first dose, in the two weeks before the first dose or on a day with nothing else logged\. We leave them out\.$/)
  })
  test('when naming every reason would run past what a card can hold, it still says how many', () => {
    const bare = three(180).filter((f) => ![48, 49].includes(Math.floor((f.at - START) / DAY)))
    const [name, from] = ['A tablet with a long name', 135]
    const rec = log({ signs: [...every('cough', 0, 133, 4), ...every('cough', 170, 179, 3)], feeds: bare, doses: pills(name, from, 34), courses: [{ ...course(name, from, 'cough'), to: at(from + 33, 9) }] })
    const c = readClues(knownAt(rec, evening(179))).find((x) => x.kind === 'is_it_working')
    expect(c?.title).toBe('Coughing is back since A tablet with a long name ended')
    expect(c?.says).toMatch(/ 1[0-9] more coughs came on days we can't compare\. We leave them out\. Counted up to /)
    // The version that names all three reasons is there, and is too long for a card.
    expect(c?.versions?.some((v) => v.length > LINE_MAX && /more than three months before the first dose/.test(v) && /two weeks before the first dose/.test(v) && /nothing else logged/.test(v))).toBe(true)
    expect(c?.says.length).toBeLessThanOrEqual(LINE_MAX)
  })
  test('a second thing that went up on the medicine is still said when room is short', () => {
    // A medicine that quiets the cough and upsets the gut, ended: the cough is back, and the loose stool is why it matters.
    const p = PETS.find((x) => x.id === 'loose-stool-on-one-of-two')
    if (!p) throw new Error('no such pet')
    const c = readClues(knownAt(makePet(p, 23), dayEnd(166))).find((x) => x.facts.why === 'back')
    expect(c?.says).toMatch(/^8 coughs in the 36 days since the last dose on May 16\. .* There was also more loose stool than usual on it: 8 in 21 days\.$/)
    expect(c?.says.length).toBeLessThanOrEqual(LINE_MAX)
  })
  test('with more than one course it says "a course"', () => {
    const two = { doses: [...pills('Tablet', 60, 28), ...pills('Tablet', 120, 28)], courses: [60, 120].map((d) => ({ ...course('Tablet', d, 'cough'), to: at(d + 27, 9) })) }
    const rec = log({ signs: [...every('cough', 0, 58, 2), ...every('cough', 90, 118, 2)], feeds: three(150), ...two })
    expect(says(rec, 148)).toMatch(/ 14 more coughs came in the two weeks before a course\. We leave them out\./)
  })
  test('when nothing was left out it says nothing', () => {
    const rec = log({ signs: every('cough', 1, 61, 3), feeds: three(140), ...given('Tablet', 80, 140, 'cough') })
    expect(says(rec, 107)).toMatch(/off it\. Fewer on it, over 28 logged days\.$/)
  })
  test('the counts and what is left out add up to the log, on every made up pet', () => {
    const NOUN: Record<string, string> = { Vomiting: 'vomit', 'Loose stool': 'diarrhea', Coughing: 'cough', Sneezing: 'sneeze', Itching: 'itch' }
    const ONE: Record<string, RegExp> = { vomit: /(\d+) more vomits?\b/, diarrhea: /(\d+) more (?:loose stools?|bouts? of loose stool)\b/, cough: /(\d+) more coughs?\b/, sneeze: /(\d+) more sneezes?\b/, itch: /(\d+) more (?:itch\w*|bouts? of itching|itchy \w+)\b/ }
    let seen = 0
    const bad: string[] = []
    for (const p of PETS) for (const d of [95, 106, 118, 140, 166, 190]) {
      const k = knownAt(makePet(p, 23), dayEnd(d))
      for (const c of readClues(k)) if (c.says.length > LINE_MAX) bad.push(`${p.id} ${d}: ${c.says.length} characters. ${c.says}`)
      for (const c of readClues(k)) for (const m of c.says.matchAll(/([A-Z][a-z ]+?)(?:, up to ([A-Z][a-z]+ \d+))?: (?:(none logged|\d+) in \d+ logged days on it(?: \(a dose on \d+\))?, (none logged|\d+) in \d+ off it|(\d+) in \d+ logged days off it)( and off [^.]*)?/g)) {
        const type = NOUN[m[1]]
        if (!type) { bad.push(`${p.id} ${d}: no sign called ${m[1]}`); continue }
        if (m[5]) continue // a hidden zero has its own test
        seen += 1
        const until = m[2] ?? /Counted up to ([A-Z][a-z]+ \d+)\./.exec(c.says)?.[1]
        const last = until ? Array.from({ length: 220 }, (_, i) => k.today - i).find((x) => new Date(x * DAY + 12 * HOUR).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }) === until) : k.today
        const all = k.bouts(type).filter((b) => k.day(b.at) <= (last ?? NaN)).length
        const num = (x: string | undefined): number => (x === undefined || x === 'none logged' ? 0 : Number(x))
        const sum = num(m[3]) + num(m[4]) + num(ONE[type].exec(c.says)?.[1])
        // "And off Steroid" says that days on the steroid are in neither count, so the rest came on another medicine's days.
        const others = m[6] ? [...new Set(k.doses.map((x) => x.drug))].filter((x) => `drug:${x}` !== c.points.at).flatMap((x) => runsOf(k, x)) : []
        const elsewhere = k.bouts(type).filter((b) => k.day(b.at) <= (last ?? NaN) && others.some((r) => k.day(b.at) >= r.from && k.day(b.at) <= r.to)).length
        if (sum > all || all - sum > elsewhere) bad.push(`${p.id} ${d}: the log has ${all}, the card accounts for ${sum}, and ${elsewhere} came on another medicine. ${c.says}`)
      }
    }
    expect(bad).toEqual([])
    expect(seen).toBeGreaterThan(100)
  })
})

test('the longest line is the longest the live Signal allows', () => {
  const any = { type: 'incident', priorityClass: 'safety' } as unknown as Finding
  expect([LINE_MAX, LINE_MAX + 1].map((x) => validatePhrasing(`Coughing ${'a '.repeat(200)}`.slice(0, x - 1) + '.', any))).toEqual([true, false])
})

describe('a pill every day, and most days no meal', () => {
  const some = (to: number, keep: (d: number) => boolean): ClueFeed[] => three(to).filter((f) => keep(Math.floor((f.at - START) / DAY)))
  const eating = (rec: ClueRecord, d: number): Clue | undefined => readClues(knownAt(rec, evening(d))).find((c) => c.kind === 'cannot_see_eating')
  const now = (d: number): boolean => d < 60 || d % 7 < 3 // three days a week with meals on them
  test('she is still given her tablet, so the owner is still logging: it asks, on Home and on the vet list, and goes on asking', () => {
    const rec = log({ signs: every('cough', 5, 88, 9), feeds: some(90, now), doses: pills('Tablet', 50, 41), courses: [course('Tablet', 50, 'cough')] })
    for (let d = 74; d <= 88; d += 1) {
      const c = eating(rec, d)
      expect(c?.title).toBe('Is Poppy eating less, or are you logging less?')
      expect(c?.says).toMatch(/^You log about 1(\.5)? meals? a day now, down from about 3 before\. On [78] of the last 14 days you logged something else and no meal\./)
      expect(c?.settle).toMatch(/call your vet now and don't wait for the log/)
      expect(vetList(knownAt(rec, evening(d)), readClues(knownAt(rec, evening(d))), true)?.lines.join(' ')).toMatch(/Meals on the log are down to about 1(\.5)? a day, from about 3\. That is eating less or logging less/)
    }
    expect(nights(rec, 74, 88).every((n) => n.shelf.clues.some((c) => c.kind === 'cannot_see_eating'))).toBe(true)
  })
  test('the same meals and nothing else on the blank days is an owner who was not there, and it does not ask yet', () => {
    const rec = log({ signs: [5, 14, 23, 32, 41, 50, 63, 70, 77, 84].map((d) => sign('cough', at(d, 9))), feeds: some(90, now) })
    expect(eating(rec, 80)?.says ?? '').not.toMatch(/you logged something else/)
  })
  test('meals that stop dead, with a pill still logged on every day, are asked about by the eighth day', () => {
    const rec = log({ signs: every('cough', 5, 88, 9), feeds: some(90, (d) => d < 74 || d === 76), doses: pills('Tablet', 50, 41), courses: [course('Tablet', 50, 'cough')] })
    expect(eating(rec, 73)?.says ?? '').not.toMatch(/down from/)
    for (let d = 81; d <= 88; d += 1) expect(eating(rec, d)?.title).toBe('Is Poppy eating less, or are you logging less?')
    expect(eating(rec, 86)?.says).toMatch(/^You log about 0\.5 meals a day now, down from about 3 before\. On 12 of the last 14 days you logged something else and no meal\./)
    expect(eating(rec, 88)?.says).toMatch(/^Only 3 meals have been logged in two weeks, down from about 3 a day\. On 13 of the last 14 days/)
    expect(eating(rec, 90)?.says).toMatch(/^No meal has been logged in two weeks, down from about 3 a day\. On every one of the last 14 days/)
    expect(vetList(knownAt(rec, evening(88)), readClues(knownAt(rec, evening(88))), true)?.lines.join(' ')).toMatch(/Meals on the log are down to 3 in two weeks, from about 3 a day\. That is eating less or logging less/)
    expect(vetList(knownAt(rec, evening(90)), readClues(knownAt(rec, evening(90))), true)?.lines.join(' ')).toMatch(/No meal has been logged in two weeks\. That is eating less or logging less/)
  })
  test('a dog fed once a day, on a daily pill that took the itch away, whose meals stop being logged', () => {
    // No sign for a month, and one meal a day before that: too few for "down from about 3", and the owner is plainly still there.
    const rec = log({ pet: { name: 'Poppy', species: 'dog', sex: 'female' }, signs: every('itch', 5, 47, 3), feeds: meals(0, 90, [[18, () => DRY]]).filter((f) => f.at < at(76, 0)), doses: pills('Tablet', 50, 41), courses: [course('Tablet', 50, 'itch')] })
    expect(eating(rec, 75)).toBeUndefined()
    for (let d = 86; d <= 90; d += 1) expect([d, eating(rec, d)?.title]).toEqual([d, "We can't see how much Poppy is eating"])
    expect(eating(rec, 90)?.says).toMatch(/^No meal has been logged in two weeks\./)
    expect(eating(rec, 90)?.settle).toMatch(/call your vet now and don't wait for the log/)
    // Nothing logged at all is an owner who has stopped, and is not asked.
    expect(eating(log({ ...rec, doses: pills('Tablet', 50, 26), courses: [{ ...course('Tablet', 50, 'itch'), to: at(75, 9) }] }), 90)).toBeUndefined()
  })
  test('an owner who skips two days in five, and starts to log a pill on every one of them, is not asked', () => {
    const rec = log({ signs: every('cough', 5, 100, 9), feeds: some(100, (d) => d % 5 < 3), doses: pills('Tablet', 60, 41), courses: [course('Tablet', 60, 'cough')] })
    for (let d = 60; d <= 100; d += 2) expect(eating(rec, d)?.says ?? '').not.toMatch(/you logged something else/)
  })
  test('a pill that takes the cough away and her food with it: four weeks with no cough is not four weeks of being well', () => {
    const less = three(110).filter((f) => f.at < at(75, 0) || f.at % DAY === at(0, 13) % DAY)
    const rec = log({ signs: every('cough', 1, 58, 3), feeds: less, ...given('Tablet', 60, 110, 'cough') })
    for (let d = 90; d <= 110; d += 2) expect(eating(rec, d)?.title).toBe('Is Poppy eating less, or are you logging less?')
    // Off everything and well for a month, she is left alone: an owner who logs less for a well pet is usual.
    expect(eating({ ...rec, doses: [], courses: [] }, 100)).toBeUndefined()
    // A monthly tablet is not a treatment she is on.
    expect(eating({ ...rec, doses: [70, 100].map((d) => dose(at(d, 8), 'Tablet')), courses: [] }, 105)).toBeUndefined()
  })
  test('two weeks on, with two other cards to show, it still holds its place on Home', () => {
    const rec = makePet(PETS.find((p) => p.id === 'eats-less-on-the-drug') as (typeof PETS)[number], 30006)
    let memory: ShelfMemory = {}
    let seen = 0
    for (let d = 60; d <= 130; d += 1) {
      const shelf = shelfFor(knownAt(rec, dayEnd(d)), memory, { call: false, warning: d >= 114 })
      memory = shelf.memory
      const found = [...shelf.clues, ...shelf.rest].find((c) => c.kind === 'cannot_see_eating' && c.facts.dropped === 1)
      if (!found) continue
      seen += 1
      expect(`day ${d}: ${shelf.clues.map((c) => c.title).join(' | ')}`).toMatch(/Is Poppy eating less, or are you logging less\?/)
    }
    expect(seen).toBeGreaterThan(14)
  })
  test('an owner who has always logged pills without meals is not asked', () => {
    const rec = log({ signs: every('cough', 5, 88, 9), feeds: some(90, (d) => d % 7 < 3), doses: pills('Tablet', 0, 91), courses: [course('Tablet', 0, 'cough')] })
    for (let d = 60; d <= 88; d += 4) expect(eating(rec, d)?.says ?? '').not.toMatch(/you logged something else/)
  })
  test('three rated meals a day for three days, all eaten, is what it asked for, and it stops', () => {
    const back = three(94, () => 'all').filter((f) => f.at >= at(89, 0))
    const rec = log({ signs: every('cough', 5, 94, 9), feeds: [...some(88, now), ...back], doses: pills('Tablet', 50, 45), courses: [course('Tablet', 50, 'cough')] })
    expect(eating(rec, 92)?.says ?? '').not.toMatch(/you logged something else/)
  })
})

describe('a medicine that can hide a sign, and a count of none', () => {
  const on = (label: string, days: number) => log({ signs: every('cough', 1, 58, 3), feeds: three(110), doses: pills(label, 60, days), courses: [course(label, 60, 'cough')] })
  const says = (rec: ClueRecord, from: number, to: number): string => Array.from({ length: to - from + 1 }, (_, i) => isWorking(rec, from + i)).map((c) => (c ? `${c.title}. ${c.says}` : '')).join('\n')
  test.each(['Prednisolone', 'Tablet'])('%s: the card never says there were none, early or late', (label) => {
    const text = says(on(label, 40), 60, 105)
    expect(text).toMatch(/Too soon to judge/)
    expect(text).toMatch(/Less coughing on/)
    expect(text).not.toMatch(/none logged in \d+ logged days on it|No coughing logged so far/)
    expect(text).toMatch(/Coughing: \d+ in \d+ logged days off it\. Fewer on it, over 28 logged days\./)
    expect(text).toMatch(/Day 3\. At Poppy's usual pace it would be/)
  })
  test.each(['Meloxicam', 'Cerenia'])('%s cannot hide a cough, so the count is printed', (label) => {
    const text = says(on(label, 40), 60, 105)
    expect(text).toMatch(/No coughing logged so far/)
    expect(text).toMatch(/Coughing: none logged in 28 logged days on it, \d+ in \d+ off it/)
  })
  test('a list for the vet that says it cannot count a sign does not go on to count none of it', () => {
    const rec = { ...on('Prednisolone', 40), booked: [{ at: at(106, 10), typed: at(90, 10) }] }
    for (const [d, call] of [[98, false], [98, true], [104, false], [104, true]] as const) {
      const text = vetList(knownAt(rec, evening(d)), readClues(knownAt(rec, evening(d))), call)?.lines.join('\n') ?? ''
      expect(text).toMatch(/Prednisolone/)
      expect(text).not.toMatch(/none logged in \d+ logged days on it|No coughing logged/)
    }
  })
})

describe('what she is on tonight is never left off the list', () => {
  test('six lines are full of what matters more, and the pill she started last week is still named', () => {
    const pet = makePet(PETS.find((p) => p.id === 'useless-after-a-good-one') as (typeof PETS)[number], 30011)
    const T = dayEnd(119)
    const ago = (d: number): number => T - d * DAY
    const rec: ClueRecord = {
      ...pet, booked: [{ at: T + 2 * DAY, typed: T - DAY }], visits: [],
      weights: [[120, 5], [40, 4.8], [9, 4.3]].map(([d, kg]) => ({ at: ago(d), typed: ago(d), kg })),
      photoFlags: [{ at: ago(4), typed: ago(4), sign: 'vomit', flag: 'blood' }],
    }
    const list = vetList(knownAt(rec, T), readClues(knownAt(rec, T)), false)
    const text = list?.lines.join('\n') ?? ''
    expect(list?.lines.length).toBe(6)
    expect(text).toMatch(/blood/)
    expect(text).toMatch(/down from/)
    expect(text).toMatch(/Vomiting is back since Steroid ended/)
    expect(text).toMatch(/ Also on the log: Antacid since Apr 28\./)
    expect(Math.max(...(list?.lines ?? []).map((l) => l.length))).toBeLessThanOrEqual(320)
  })
})

describe('a day with no meal logged never takes a question about eating away', () => {
  const eating = (rec: ClueRecord, d: number): Clue | undefined => readClues(knownAt(rec, evening(d))).find((c) => c.kind === 'cannot_see_eating')
  const HOURS = [7, 11, 16, 20]
  // Four meals a day for three months, then one, then two or three. The day with one is two weeks old on the first evening with none.
  const count = (d: number): number => (d < 90 ? 4 : d === 90 ? 1 : d > 103 ? 0 : d % 3 === 0 ? 2 : 3)
  const fed = (to: number, n = count): ClueFeed[] => Array.from({ length: to + 1 }, (_, d) => d).flatMap((d) => meals(d, d, HOURS.slice(0, n(d)).map((h) => [h, () => WET])))
  const sick = [20, 48, 77, 95, 103].map((d) => sign('vomit', at(d, 6.5)))
  test('two weeks of fewer meals, then a day with none: it still asks, and says there was none', () => {
    const rec = log({ signs: sick, feeds: fed(103) })
    expect(eating(rec, 103)?.title).toBe('Is Poppy eating less, or are you logging less?')
    expect(eating(rec, 104)?.title).toBe('Is Poppy eating less, or are you logging less?')
    expect(eating(rec, 104)?.says).toMatch(/^No meal is logged for today yet\. Before that you logged about 2\.5 meals a day, down from about 4\./)
    expect(eating(rec, 105)?.says).toMatch(/^No meal is logged since Apr 19\. Before that/)
  })
  test('and so does the vet list', () => {
    const rec = log({ signs: sick, feeds: fed(103), booked: [{ at: at(108, 10), typed: at(100, 10) }] })
    const text = vetList(knownAt(rec, evening(104)), readClues(knownAt(rec, evening(104))), false)?.lines.join('\n') ?? ''
    expect(text).toMatch(/No meal is logged for today yet\. Before that, meals on the log were down to about 2\.5 a day, from about 4\./)
  })
  test('a meal ends the wait, and the count is read as it always was', () => {
    const rec = log({ signs: sick, feeds: fed(104, (d) => (d === 104 ? 3 : count(d))) })
    expect(eating(rec, 104)?.says ?? '').not.toMatch(/No meal is logged/)
  })
  test('it starts nothing: on a pet who was not being asked about, an empty day is only an empty day', () => {
    const rec = log({ signs: sick, feeds: fed(103, (d) => (d > 103 ? 0 : 4)) })
    for (const d of [103, 104, 105, 107]) expect(eating(rec, d)).toBeUndefined()
  })
  test.each(['eating-less', 'stops-logging-meals', 'turns-food-down', 'sick-then-off-food', 'ratings-stop'])('%s: once it asks, it goes on asking until a meal is logged', (pet) => {
    const p = PETS.find((x) => x.id === pet) as (typeof PETS)[number]
    let evenings = 0
    for (let seed = 30001; seed <= 30004; seed += 1) {
      const rec = makePet(p, seed)
      let asked = false
      let typed = 0
      for (let d = 100; d < p.days; d += 1) {
        const k = knownAt(rec, dayEnd(d))
        const up = readClues(k).some((c) => c.kind === 'cannot_see_eating')
        const now = k.feeds.filter(isMeal)
        const latest = Math.max(...now.map((f) => f.typed))
        // No meal typed in since last night's look, and the last one within two weeks.
        if (asked && latest <= typed && k.today - k.day(now[now.length - 1].at) < 14) { evenings += 1; expect([pet, seed, d, up]).toEqual([pet, seed, d, true]) }
        asked = up
        typed = latest
      }
    }
    expect(evenings).toBeGreaterThan(0)
  })
})

describe('a treat turned down', () => {
  test('is on the vet list, with the day, and is never counted as a meal', () => {
    const treat = (d: number): ClueFeed => ({ ...meals(d, d, [[15, () => TREAT]])[0], rating: 'refused' })
    const rec = log({ signs: [10, 40, 70, 98].map((d) => sign('vomit', at(d, 10))), feeds: [...three(100), treat(96)], booked: [{ at: at(104, 10), typed: at(95, 10) }] })
    const text = vetList(knownAt(rec, evening(100)), readClues(knownAt(rec, evening(100))), false)?.lines.join('\n') ?? ''
    expect(text).toMatch(/A treat was turned down on Apr 12\./)
    expect(text).not.toMatch(/turned down in two weeks|1 turned down/)
  })
})

describe('"it is back, tell your vet now" is not taken back by a slower week', () => {
  const card = (rec: ClueRecord, d: number): Clue | undefined => isWorking(rec, d)
  const cough = (days: readonly number[]): ClueSign[] => days.map((d) => sign('cough', at(d, 10)))
  const often = Array.from({ length: 28 }, (_, i) => 3 + i * 2.5).map(Math.floor)
  const tablet = (last: number, more: readonly number[]): ClueRecord => log({ signs: cough([...often, 84, 97, ...more]), feeds: three(last + 60), doses: pills('Tablet', 75, last - 74), courses: [{ ...course('Tablet', 75, 'cough'), to: at(last, 8) }] })
  test('back after the last dose, then slower: it stays up until two weeks have gone by without any', () => {
    const rec = tablet(116, [118, 119, 120, 129, 137])
    expect(card(rec, 121)?.title).toBe('Coughing is back since Tablet ended')
    for (let d = 121; d <= 150; d += 1) {
      const c = card(rec, d)
      expect([d, /^(Less|Fewer)|can't tell yet/.test(c?.title ?? '')]).toEqual([d, false])
      expect([d, /^Tell your vet about this now/.test(c?.settle ?? '')]).toEqual([d, true])
      expect([d, /^\d+ coughs?/.test(c?.says ?? '')]).toEqual([d, true])
    }
    expect(card(rec, 140)?.title).toBe('Coughing came back after Tablet ended')
    expect(card(rec, 140)?.maybe).toMatch(/slower.*until two weeks/i)
    expect(card(rec, 153)?.settle ?? '').not.toMatch(/Tell your vet about this now/)
  })
  test('picking up while she is on it, and the tablets run out: still "tell your vet now"', () => {
    const rec = tablet(116, [108, 109, 110, 111, 112, 113])
    expect(card(rec, 113)?.title).toBe('It was less on Tablet, but the coughing is picking up')
    for (let d = 113; d <= 126; d += 1) expect([d, /^Tell your vet about this now/.test(card(rec, d)?.settle ?? '')]).toEqual([d, true])
  })
  test('one leftover pill does not switch it off, and the words fit a medicine she has just had again', () => {
    const one = tablet(116, [118, 119, 120, 129])
    const rec = log({ ...one, doses: [...one.doses, dose(at(123, 8), 'Tablet')] })
    for (let d = 121; d <= 142; d += 1) {
      const c = card(rec, d)
      expect([d, /^(Coughing is back since|Coughing came back after) Tablet ended$/.test(c?.title ?? '')]).toEqual([d, true])
      expect([d, /^Tell your vet about this now/.test(c?.settle ?? '')]).toEqual([d, true])
    }
    expect(card(rec, 124)?.says).toMatch(/^\d coughs in the last 14 days\. Tablet was started again on May 9\. /)
    expect(card(rec, 124)?.settle).toBe('Tell your vet about this now. Ask before you stop or change Tablet.')
  })
  test('a new course ends it on its own set day, not on its first', () => {
    // A cough every ten days or so on the second course: far fewer than before, and never two quiet weeks.
    const more = [118, 119, 120, 129, 139, 149, 159, 169]
    const rec = log({ signs: cough([...often, 84, 97, ...more]), feeds: three(190), doses: [...pills('Tablet', 75, 42), ...pills('Tablet', 135, 40)], courses: [{ ...course('Tablet', 75, 'cough'), to: at(116, 8) }, { ...course('Tablet', 135, 'cough'), to: at(174, 8) }] })
    for (let d = 135; d < 162; d += 1) expect([d, card(rec, d)?.title]).toEqual([d, 'Coughing came back after Tablet ended'])
    expect(card(rec, 163)?.title).toMatch(/^Less coughing on Tablet/)
  })
})

describe('the second sign on a medicine card', () => {
  test('what has come since the counts stopped is said for both signs, not only the first', () => {
    // Sneezing drops on the tablet and stays low. The cough does too, and then comes back after the day we looked.
    const signs = [...Array.from({ length: 24 }, (_, i) => sign('sneeze', at(4 + i * 3, 9))), ...Array.from({ length: 24 }, (_, i) => sign('cough', at(5 + i * 3, 15))), sign('sneeze', at(92, 9)), sign('cough', at(95, 15)), ...[111, 115].map((d) => sign('sneeze', at(d, 9))), ...[110, 113, 116].map((d) => sign('cough', at(d, 15)))]
    const rec = log({ signs, feeds: three(125), doses: pills('Tablet', 80, 40), courses: [course('Tablet', 80)] })
    expect(isWorking(rec, 114)?.says).toMatch(/^1 sneeze since Apr 23\. 2 coughs since Apr 23\. /)
    expect(isWorking(rec, 117)?.says).toMatch(/^3 coughs in the last 10 days\. Without Tablet it was about 3 in that time\. 2 sneezes since Apr 23\. /)
  })
})
