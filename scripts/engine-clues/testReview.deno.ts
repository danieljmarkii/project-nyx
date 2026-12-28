// The nine faults that failed the second review, and the three it found on its last read, one line each: HELD or BROKE.
//
// The second reviewer wrote the first nine, from the raw log and not from the engine's own rules, so that a repair can be
// checked without trusting the engine about itself. The last three are their counts too, put in here by the repair. Every
// pet here is made up. It takes about two minutes.
//
//   deno run --no-lock --allow-read --allow-env scripts/engine-clues/testReview.deno.ts

import { chance, poisson, stream } from '../../supabase/functions/_shared/engineCorpus/trajectory/rng.ts'
import { DAY, HOUR, knownAt, MIN, type ClueCourse, type ClueDose, type ClueFeed, type ClueRecord, type ClueSign, type Form, type Rating } from './clueRecord.ts'
import { readClues, type Clue } from './clues.ts'
import { shelfFor, type Shelf, type ShelfMemory } from './clueTier.ts'
import { vetList, type VetList } from './tellTheVet.ts'
import { asksForACall, asksForTheVet, makeTodaysEngine, signsWarnedOf, type TodaysCard } from './todaysEngine.ts'

const START = Date.UTC(2025, 0, 6) // a Monday
const at = (d: number, h: number): number => START + d * DAY + h * HOUR
const evening = (d: number): number => at(d, 21.5)
let id = 0
const sign = (type: string, d: number, h: number, o: { timed?: boolean; typed?: number } = {}): ClueSign => ({ id: `s${id++}`, type, at: at(d, h), typed: o.typed ?? at(d, h) + 2 * MIN, timed: o.timed ?? true })
const pills = (label: string, from: number, days: number, o: { every?: number; hour?: number; taken?: ClueDose['taken']; local?: boolean } = {}): ClueDose[] => { const out: ClueDose[] = []; for (let d = from; d < from + days; d += o.every ?? 1) out.push({ at: at(d, o.hour ?? 8), typed: at(d, o.hour ?? 8) + MIN, drug: label.toLowerCase(), label, taken: o.taken ?? 'full', local: o.local }); return out }
const course = (label: string, from: number, to: number | null, forSign: string | null = null, local = false): ClueCourse => ({ drug: label.toLowerCase(), label, from: at(from, 8), to: to === null ? null : at(to, 8), typed: at(from, 9), forSign, local })
type F = readonly [string, string, Form, string]
const DRY: F = ['kib', 'Kibble', 'dry', 'chicken']
const WET: F = ['pate', 'Pate', 'wet', 'salmon']
const feed = (f: F, d: number, h: number, rating: Rating | null = null, typed?: number): ClueFeed => ({ id: `f${id++}`, at: at(d, h), typed: typed ?? at(d, h) + MIN, food: f[0], label: f[1], form: f[2], proteins: [f[3]], rating })
const meals = (from: number, to: number, slots: [number, (d: number) => F][], rating: (d: number, h: number) => Rating | null = () => null, keep: (d: number, h: number) => boolean = () => true): ClueFeed[] => {
  const out: ClueFeed[] = []
  for (let d = from; d <= to; d += 1) for (const [h, pick] of slots) if (keep(d, h)) out.push(feed(pick(d), d, h, rating(d, h)))
  return out
}
const three: [number, (d: number) => F][] = [[7, () => DRY], [13, () => WET], [19, () => WET]]
const rec = (r: Partial<ClueRecord>): ClueRecord => {
  const byTime = <T extends { at: number }>(rows: T[] | undefined): T[] => [...(rows ?? [])].sort((a, b) => a.at - b.at)
  return { pet: { name: 'Poppy', species: 'cat', sex: 'female' }, tz: 'UTC', courses: [], weights: [], visits: [], photoFlags: [], otherLogs: [], booked: [], ...r, signs: byTime(r.signs), feeds: byTime(r.feeds), doses: byTime(r.doses) }
}
interface Night { d: number; T: number; cards: TodaysCard[]; call: boolean; vet: boolean; shelf: Shelf; list: VetList | null; clues: Clue[] }
/** What she would have seen, night after night: the live Signal, the shelf under it, and the vet list. */
function nights(r: ClueRecord, from: number, to: number, warm = 20, hour = 21.5): Night[] {
  const signal = makeTodaysEngine(r)
  let memory: ShelfMemory = {}
  let calledFor: number | null = null
  const out: Night[] = []
  for (let d = warm; d <= to; d += 1) {
    const T = at(d, hour)
    const { cards } = signal(T)
    const call = asksForACall(cards)
    const vet = asksForTheVet(cards)
    const k = knownAt(r, T)
    const shelf = shelfFor(k, memory, { call, warning: vet, calledFor })
    memory = shelf.memory
    const clues = readClues(k, new Set(Object.entries(memory).filter(([, m]) => m.first !== null).map(([key]) => key)))
    const list = vetList(k, clues, call, signsWarnedOf(cards))
    if (call) calledFor = T
    if (d >= from) out.push({ d, T, cards, call, vet, shelf, list, clues })
  }
  return out
}

const every = (type: string, a: number, b: number, s: number): ClueSign[] => { const o: ClueSign[] = []; let i = 0; for (let d = a; d <= b; d += s) o.push(sign(type, d, 7 + (i++ * 5) % 13)); return o }
const med = (cs: readonly Clue[]): Clue | undefined => cs.find((c) => c.kind === 'is_it_working')
const shown = (n: Night): Clue | undefined => med([...n.shelf.clues, ...n.shelf.rest])
const text = (c: Clue): string => `${c.title} ${c.says} ${c.maybe ?? ''} ${c.settle}`
/** Logged since `from`, up to tonight. */
const raw = (r: ClueRecord, type: string, from: number, T: number): number => r.signs.filter((s) => s.type === type && s.at > from && s.at <= T && s.typed <= T).length
/** The same, with any three hours apart or less counted as one. */
const bouts = (r: ClueRecord, type: string, from: number, T: number): number => { let n = 0, last = -Infinity; for (const x of r.signs) { if (x.type !== type || x.at > T || x.typed > T) continue; if (x.at - last > 3 * 3_600_000 && x.at > from) n += 1; last = x.at } return n }
const now = (c: Clue): boolean => /Tell your vet about this now/i.test(c.settle)
const line = (id: string, ok: boolean, what: string): void => console.log(`${ok ? 'HELD ' : 'BROKE'} ${id}  ${what}`)

// 1. A good headline about a medicine, on an evening when the sign is back, must say that it is back.
{ const says = (c: Clue): boolean => /\bback\b|picking up|^More|\d+ \w+(?: \w+)? since |in the (?:last )?\d+ days/i.test(`${c.title} ${c.says} ${c.maybe ?? ''}`)
  const good = (c: Clue): boolean => /^(Less|Fewer)/.test(c.title)
  let bad = 0, home = 0, pets = 0, undone = 0
  for (let seed = 1; seed <= 90; seed += 1) {
    const rng = stream('flip', seed), type = ['cough', 'sneeze', 'itch'][seed % 3]
    const per = 0.45 + rng() * 0.5, from = 70, days = 40 + Math.floor(rng() * 25), last = from + days - 1, back = last - 1 + Math.floor(rng() * 4)
    const signs: ClueSign[] = []
    for (let d = 0; d <= last + 21; d += 1) for (let i = poisson(rng, d < from ? per : d < back ? per * 0.05 : per * 1.2); i > 0; i -= 1) signs.push(sign(type, d, 7 + rng() * 14))
    const r = rec({ pet: { name: 'Poppy', species: type === 'itch' ? 'dog' : 'cat', sex: 'female' }, signs, feeds: meals(0, last + 21, three), doses: pills('Tablet', from, days), courses: [course('Tablet', from, last, type)] })
    let hit = false, told = false, took = false
    for (const n of nights(r, last - 1, last + 21, last - 10)) {
      const c = shown(n)
      if (!c || n.call) continue
      if (now(c)) { told = true; continue }
      if (!good(c) || says(c) || raw(r, type, at(last, 8), n.T) < 3 || raw(r, type, n.T - 7 * DAY, n.T) < 3) continue
      bad += 1
      if (told) took = true
      if (n.shelf.clues.includes(c as never) && !asksForTheVet(n.cards)) { home += 1; hit = true }
    }
    if (hit) pets += 1
    if (took) undone += 1
  }
  line('1a', bad === 0, `relapse after a course that helped, 90 pets: ${bad} evenings of "Less" with not a word that it is back (${home} of them on Home with no live card naming the vet, in ${pets} pets); "tell your vet now" taken back in ${undone} pets`)
  let same = 0, quiet = 0
  for (let seed = 1; seed <= 200; seed += 1) {
    const rng = stream('same2', seed), per = 0.2 + rng() * 0.3, turn = 28 + Math.floor(rng() * 14), signs: ClueSign[] = []
    for (let d = 0; d <= 140; d += 1) for (let i = poisson(rng, d >= 80 + turn ? per * 3 : per); i > 0; i -= 1) signs.push(sign('cough', d, 7 + rng() * 14))
    const r = rec({ signs, feeds: meals(0, 140, three), doses: pills('Tablet', 80, 61), courses: [course('Tablet', 80, 140, 'cough')] })
    for (let d = 108; d <= 140; d += 2) { const c = med(readClues(knownAt(r, evening(d)))); if (!c || !/^No change/.test(c.title)) continue; same += 1; const n = bouts(r, 'cough', evening(d) - 13.5 * DAY, evening(d)), usual = 14 * Number(c.facts.off) / Math.max(1, Number(c.facts.offDays)); if (n >= 4 && n >= 2 * usual && !/last \d+ days|fortnight|two weeks/.test(text(c))) quiet += 1 }
  }
  line('1b', quiet === 0, `it triples part way in, 200 pets: ${quiet} of ${same} "No change" evenings had at least twice her usual in the last fortnight and didn't say so`) }

// 2. "It has not come back since the last dose" has to be true.
{ let said = 0, wrong = 0
  for (let seed = 1; seed <= 1000; seed += 1) {
    const rng = stream('stayed', seed), per = [0.15, 0.25, 0.35, 0.5, 0.7][Math.floor(rng() * 5)], from = 60 + Math.floor(rng() * 60), days = 21 + Math.floor(rng() * 40), last = from + days - 1
    const on = [0, 0.1, 0.3][Math.floor(rng() * 3)], after = [0, 0.1, 0.3, 1][Math.floor(rng() * 4)], signs: ClueSign[] = []
    for (let d = 0; d <= last + 45; d += 1) for (let i = poisson(rng, per * (d < from ? 1 : d <= last ? on : after)); i > 0; i -= 1) signs.push(sign('cough', d, 6 + rng() * 15))
    const r = rec({ signs, feeds: meals(0, last + 45, three, () => null, () => chance(rng, 0.95)), doses: pills('Tablet', from, days), courses: [course('Tablet', from, last, 'cough')] })
    for (let d = last + 21; d <= last + 44; d += 4) { const c = med(readClues(knownAt(r, evening(d)))); if (!c || !/not come back/.test(text(c))) continue; said += 1; if (raw(r, 'cough', at(last, 8), evening(d)) > 0) wrong += 1 }
  }
  line('2 ', wrong === 0, `"it has not come back since the last dose": shown on ${said} evenings, false on ${wrong}`) }

// 3. The same harm twice must not read softer than once.
{ const told = (courses: number): number[] => [108, 110, 112, 114, 118].map((day) => { let t = 0
    for (let seed = 1; seed <= 60; seed += 1) {
      const rng = stream(`trace${courses}`, seed), starts = courses === 2 ? [60, 95] : [95], on = (d: number): boolean => starts.some((s) => d >= s && d < s + 14), signs: ClueSign[] = []
      for (let d = 0; d <= 130; d += 1) { for (let i = poisson(rng, on(d) ? 1.2 : 0.3); i > 0; i -= 1) signs.push(sign('vomit', d, (on(d) ? 10 : 6) + rng() * 11)); if (chance(rng, 0.3)) signs.push(sign('itch', d, 8 + rng() * 12)) }
      const c = med(readClues(knownAt(rec({ signs, feeds: meals(0, 130, three), doses: starts.flatMap((s) => pills('Tablet', s, 14)), courses: starts.map((s) => course('Tablet', s, s + 13, 'itch')) }), evening(day))))
      if (c && (c.points.way === 'more' || c.facts.worse === 1)) t += 1
    }
    return t })
  const one = told(1), two = told(2)
  line('3 ', two.every((x, i) => x >= 0.8 * one[i]), `a harmful medicine, 60 pets, "tell your vet now" on days 108, 110, 112, 114, 118: one course ${one.join(', ')}; two courses ${two.join(', ')}`) }

// 4. A medicine given once a week is judged like a daily one, and never "too soon" while she is far above her usual.
{ const run = (gap: number): { told: number; soon: number } => { let told = 0, soon = 0
    for (let seed = 1; seed <= 80; seed += 1) {
      const rng = stream('weeklyvomit', seed), signs: ClueSign[] = []
      for (let d = 0; d <= 125; d += 1) { for (let i = poisson(rng, d > 80 ? 0.6 : 0.15); i > 0; i -= 1) signs.push(sign('vomit', d, 9 + rng() * 11)); if (chance(rng, 0.3)) signs.push(sign('itch', d, 8 + rng() * 10)) }
      const r = rec({ signs, feeds: meals(0, 125, three), doses: pills('Medicine', 80, 43, { every: gap }), courses: [course('Medicine', 80, null, 'itch')] })
      let first = false
      for (let d = 82; d <= 122; d += 4) { const c = med(readClues(knownAt(r, evening(d)))); if (!c) continue; if (c.points.sign === 'vomit' && (c.points.way === 'more' || c.facts.worse === 1)) first = true; const n = raw(r, 'vomit', at(80, 8), evening(d)); if (/^Too soon/.test(c.title) && d >= 94 && n >= 4 && n >= 2 * 0.15 * (d - 79)) soon += 1 }
      if (first) told += 1
    }
    return { told, soon } }
  const daily = run(1), weekly = run(7)
  line('4 ', weekly.told >= 0.8 * daily.told && weekly.soon <= 1.25 * daily.soon + 5, `sick four times as often from the first dose, 80 pets: "tell your vet now" in ${daily.told} when daily, ${weekly.told} when weekly; evenings of "Too soon to judge" at twice her usual or more: ${daily.soon} when daily, ${weekly.soon} when weekly`) }

// 5. No number of vomits to wait for, and least of all under a live card that names the vet.
{ let any = 0, under = 0
  for (let seed = 1; seed <= 40; seed += 1) {
    const rng = stream('some', seed), per = [0.3, 0.45, 0.6, 0.8][Math.floor(rng() * 4)], turn = 26 + Math.floor(rng() * 20), signs: ClueSign[] = []
    for (let d = 0; d <= 150; d += 1) for (let i = poisson(rng, d < 80 ? per : d < 80 + turn ? per * 0.35 : per * (0.8 + rng() * 0.5)); i > 0; i -= 1) signs.push(sign('vomit', d, 6 + rng() * 15))
    const r = rec({ signs, feeds: meals(0, 150, three), doses: pills('Tablet', 80, 71), courses: [course('Tablet', 80, 150, 'vomit')] })
    for (const n of nights(r, 107, 150, 100)) if ([...n.shelf.clues, ...n.shelf.rest].some((c) => /more this week/.test(c.settle))) { any += 1; if (asksForTheVet(n.cards)) under += 1 }
  }
  line('5 ', any === 0, `"N more this week… call then", 40 pets: ${any} evenings, ${under} of them under a live card that names the vet`) }

// 6. Sick, and no meal eaten since: something has to ask or call every evening until one is eaten.
{ const says = (n: Night): boolean => n.call || n.cards.some((c) => /eat|meal|food/i.test(c.text)) || [...n.shelf.clues].some((c) => c.kind === 'cannot_see_eating')
  const four = (from: number, to: number): ClueFeed[] => { const o: ClueFeed[] = []; for (let d = from; d <= to; d += 1) for (const h of [7, 12, 17, 20]) if (at(d, h) < at(40, 10)) o.push(feed(h % 2 ? DRY : WET, d, h)); return o }
  const cases: [string, ClueFeed[]][] = [['no meal logged again', []], ['one meal refused that evening', [feed(WET, 40, 18, 'refused')]], ['one meal picked at that evening', [feed(WET, 40, 18, 'picked')]], ['a meal refused every evening', Array.from({ length: 11 }, (_, i) => feed(WET, 40 + i, 18, 'refused'))]]
  const out = cases.map(([name, more]) => { const r = rec({ signs: [sign('vomit', 12, 9), sign('vomit', 27, 9), sign('vomit', 40, 10), ...[42, 44, 46, 48, 50].map((d) => sign('cough', d, 9))], feeds: [...four(0, 40), ...more] }); const silent = nights(r, 40, 50, 30).filter((n) => !says(n)).map((n) => n.d); return { name, silent } })
  line('6 ', out.every((x) => x.silent.length === 0), `evenings with nothing said, days 40 to 50 (she still logs a cough every other day): ${out.map((x) => `${x.name}: ${x.silent.length ? x.silent.join(' ') : 'none'}`).join('; ')}`) }

// 7. No zero for a sign over days when a medicine was being given.
{ let zeros = 0, beside = 0, drops = 0
  for (let seed = 1; seed <= 600; seed += 1) {
    const rng = stream('zero', seed), local = seed % 3 === 0, label = local ? 'Ear drops' : seed % 3 === 1 ? 'Prednisolone' : 'Tablet', from = 30 + Math.floor(rng() * 25), days = 14 + Math.floor(rng() * 20), T = from + days + 5 + Math.floor(rng() * 35), type = local ? 'itch' : rng() < 0.5 ? 'vomit' : 'cough', signs: ClueSign[] = []
    for (let d = 0; d <= T; d += 1) { const on = d >= from && d < from + days + 7; for (let i = poisson(rng, on ? 0.02 : 0.4); i > 0; i -= 1) signs.push(sign(type, d, 7 + rng() * 14)); if (chance(rng, 0.1)) signs.push(sign('sneeze', d, 9)) }
    const k = knownAt(rec({ signs, feeds: meals(0, T, three), doses: pills(label, from, days, { local }), courses: [course(label, from, from + days - 1, type, local)], booked: [{ at: at(T + 4, 10), typed: at(T - 1, 10) }] as never }), evening(T))
    const l = vetList(k, readClues(k), false)?.lines.find((x: string) => /days logged\)/.test(x))
    if (!l) continue
    const w = Number(/In the last (\d+) days/.exec(l)?.[1] ?? 28), [a, b] = l.split(/ The \d+ days before/), word = { vomit: 'no vomiting', cough: 'no coughing', itch: 'no itching' }[type] as string
    for (const [part, x, y] of [[a, T - w + 1, T], [b, T - 2 * w + 1, T - w]] as const) if (part?.includes(word)) { zeros += 1; if (from <= y && from + days - 1 >= x) { beside += 1; if (local) drops += 1 } }
  }
  line('7 ', beside === 0, `600 lists: ${zeros} zeros, ${beside} over days when a medicine for that sign was being given (${drops} of them drops)`) }

// 8. Meals halved, on a night the app asks for a call: the list says so.
{ const r = rec({ signs: [...every('vomit', 3, 80, 12), ...every('vomit', 85, 88, 1)], feeds: [...meals(0, 70, three), ...meals(71, 88, [three[0]])] }), n = nights(r, 88, 88, 60)[0]
  line('8 ', n.call && (n.list?.lines.some((l) => /meals?\b/i.test(l)) ?? false), `call night ${n.call}; a line about meals on the list: ${n.list?.lines.find((l) => /meals?\b/i.test(l)) ?? 'none'}`) }

// 9. Four meals a day becomes one: the app keeps saying so while it lasts.
{ const some = (from: number, to: number, hours: number[], rate: boolean): ClueFeed[] => { const o: ClueFeed[] = []; for (let d = from; d <= to; d += 1) for (const h of hours) o.push(feed(h % 2 ? DRY : WET, d, h, rate ? 'all' : null)); return o }
  const r = rec({ signs: [6, 20, 34, 48, 62, 76, 90, 104, 118].map((d) => sign('cough', d, 12)), feeds: [...some(0, 59, [7, 12, 17, 20], true), ...some(60, 120, [7], false)] })
  const ns = nights(r, 74, 120, 40), on = ns.filter((n) => n.shelf.clues.some((c) => c.kind === 'cannot_see_eating')).length, found = ns.filter((n) => n.clues.some((c) => c.kind === 'cannot_see_eating')).length
  line('9 ', on === ns.length, `two weeks after the drop and on, ${ns.length} evenings: on Home ${on}, found at all ${found}`) }

// The last read's three.

// 10. Once it has said "tell your vet about this now", one slower week must not turn it back into "less, keep logging". The
// same 90 pets as 1a, every evening, however few of the sign there were that week. Two quiet weeks may end it.
{ let took = 0, eves = 0
  for (let seed = 1; seed <= 90; seed += 1) {
    const rng = stream('flip', seed), type = ['cough', 'sneeze', 'itch'][seed % 3]
    const per = 0.45 + rng() * 0.5, from = 70, days = 40 + Math.floor(rng() * 25), last = from + days - 1, back = last - 1 + Math.floor(rng() * 4)
    const signs: ClueSign[] = []
    for (let d = 0; d <= last + 21; d += 1) for (let i = poisson(rng, d < from ? per : d < back ? per * 0.05 : per * 1.2); i > 0; i -= 1) signs.push(sign(type, d, 7 + rng() * 14))
    const r = rec({ pet: { name: 'Poppy', species: type === 'itch' ? 'dog' : 'cat', sex: 'female' }, signs, feeds: meals(0, last + 21, three), doses: pills('Tablet', from, days), courses: [course('Tablet', from, last, type)] })
    let told = false, n0 = 0
    for (const n of nights(r, last - 1, last + 21, last - 10)) {
      const c = shown(n)
      if (!c) continue
      if (now(c)) told = true
      else if (told && /^(Less|Fewer)/.test(c.title) && raw(r, type, n.T - 14 * DAY, n.T) > 0) n0 += 1
    }
    eves += n0
    if (n0) took += 1
  }
  line('10', took === 0, `relapse after a course that helped, 90 pets: "tell your vet now" taken back in ${took}, on ${eves} evenings`) }

// 11. "Is she eating less?" must not go away because a whole day has no meal logged.
{ let asked = 0, gone = 0, pets = 0
  for (let seed = 1; seed <= 60; seed += 1) {
    const rng = stream('blank', seed), feeds: ClueFeed[] = [], blank = new Set<number>()
    for (let d = 0; d <= 130; d += 1) {
      if (d >= 80 && chance(rng, 0.2)) { blank.add(d); continue }
      for (const h of [7, 12, 17, 20]) if (d < 70 || chance(rng, 0.45)) feeds.push(feed(h % 2 ? DRY : WET, d, h))
    }
    const r = rec({ signs: [6, 20, 34, 48, 62, 76, 90, 104, 118].map((d) => sign('cough', d, 12)), feeds })
    let up = false, lost = false
    for (let d = 79; d <= 130; d += 1) {
      const is = readClues(knownAt(r, evening(d))).some((c) => c.kind === 'cannot_see_eating')
      if (up && blank.has(d)) { asked += 1; if (!is) { gone += 1; lost = true } }
      up = is
    }
    if (lost) pets += 1
  }
  line('11', gone === 0, `60 pets on half their meals: ${asked} evenings with no meal logged, after an evening it was asking; gone on ${gone}, for ${pets} pets`) }

// 12. A card that counts two signs up to a set day says what has come of either since.
{ let cards = 0, unsaid = 0
  for (let seed = 1; seed <= 40; seed += 1) {
    const rng = stream('second', seed), signs: ClueSign[] = []
    for (let d = 0; d <= 150; d += 1) for (const type of ['cough', 'sneeze']) for (let i = poisson(rng, d >= 80 && d <= 121 ? 0.04 : 0.4); i > 0; i -= 1) signs.push(sign(type, d, 7 + rng() * 14))
    const r = rec({ signs, feeds: meals(0, 150, three), doses: pills('Tablet', 80, 42), courses: [course('Tablet', 80, 121)] })
    for (let d = 100; d <= 150; d += 1) for (const c of readClues(knownAt(r, evening(d)))) {
      const upTo = c.kind === 'is_it_working' ? /Counted up to ([A-Z][a-z]{2} \d+)/.exec(c.says) : null
      if (!upTo) continue
      const cut = Date.parse(`${upTo[1]} 2025 UTC`) + DAY
      for (const [type, name, one] of [['cough', 'Coughing', 'cough'], ['sneeze', 'Sneezing', 'sneeze']]) if (c.says.includes(`${name}:`) && bouts(r, type, cut, evening(d)) >= 3) { cards += 1; if (!new RegExp(`${one}s? (?:since|in the)`).test(c.says)) unsaid += 1 }
    }
  }
  line('12', cards > 0 && unsaid === 0, `40 pets with two signs: ${cards} times a sign on the card had come three times or more since its count stopped; not said ${unsaid} times`) }
