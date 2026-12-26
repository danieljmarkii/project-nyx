// Every way the first review got a clue to soften, delay or take back a warning, kept as a test.
// Each world is built by hand, one meal and one vomit at a time, so the answer is known without a random pet.

import { readFileSync } from 'fs'
import { dirname, join, resolve } from 'path'
import { DAY, HOUR, knownAt, MIN, type ClueCourse, type ClueDose, type ClueFeed, type ClueRecord, type ClueSign, type Form, type Rating } from './clueRecord'
import { readClues, type Clue } from './clues'
import { shelfFor, shelfOrNothing, type Shelf, type ShelfMemory } from './clueTier'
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
  test('nearly her old pace again, but not rare for her days on it: some is back, and how many more would settle it', () => {
    const rec = log({ signs: [...before, 82, 88, 97, 109, 112, 114, 116, 119].map((d) => sign('vomit', at(d, 15))), feeds: three(122), ...on(80, 60) })
    const c = isWorking(rec, 120)
    expect(c?.title).toBe('Steroid: less vomiting at first, but some is back')
    expect(c?.maybe).toMatch(/^5 vomits in the last 13 days\. Without Steroid it was about 7 in that time\./)
    expect(c?.settle).toBe('Mention it to your vet. One more this week and it looks like it has come back: call then. Ask before you stop or change Steroid.')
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
  test('it leads on Home, is still there the next evening, and is gone after three days', () => {
    const rec = log({ signs: sick, feeds: four(20, after(20, 10)) })
    const shelf = shelfFor(knownAt(rec, evening(21)), {}, quiet)
    expect(shelf.clues[0].says).toMatch(/^She was sick at about 10 am yesterday/)
    expect(asked(rec, 24)).toBeUndefined()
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
    const k = knownAt(log({ signs: [sign('vomit', at(19, 9)), sign('vomit', at(20, 8)), { ...sign('vomit', at(20, 10)), timed: false }], feeds: four(20, after(20, 10)) }), evening(20))
    expect(vetList(k, readClues(k), true)?.lines.join('\n')).toMatch(/Eating: no meal logged since a vomit was found on \w+ \d+ at about 10 am\./)
  })
})

describe('a sign that comes in runs, on a medicine that does nothing for it', () => {
  // Sneezing for four days, every five weeks, before the powder and on it.
  const flares = (to: number): ClueSign[] => Array.from({ length: to + 1 }, (_, d) => d).filter((d) => d % 35 >= 13 && d % 35 <= 16).map((d) => sign('sneeze', at(d, 12)))
  test('a card that could never tell does not turn into "tell your vet now" at the next run', () => {
    const rec = log({ signs: flares(170), feeds: three(170), doses: pills('Powder', 90, 80), courses: [course('Powder', 90, 'sneeze')] })
    for (let d = 94; d <= 168; d += 1) expect([d, isWorking(rec, d)?.settle ?? '']).toEqual([d, expect.not.stringMatching(/Tell your vet about this now/)])
    expect(isWorking(rec, 155)?.title).toBe("Powder: we can't tell yet")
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
