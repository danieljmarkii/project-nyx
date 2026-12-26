// Reads the shelf and the vet list the way a worried owner and a vet would, and counts what could hurt.
//
//   deno run --no-lock --allow-read --allow-write --allow-env scripts/engine-clues/testShelf.deno.ts --seeds 10 --from 1 --mode shelf [--part 1/4] [--pets a,b] [--who reviewer] [--engine ../other-folder] [--out rows.json]
//   ... --sum <rows1.json> <rows2.json> ...
//   ... --mode vet
//
// `shelf` runs today's Signal and the clue shelf together, every evening, so what she would have had on Home, and how
// soon, is a fair race between the two. `vet` gives each pet visits, weights,
// photos and a booking at made up times, then recounts every number on the list from the raw log, with code that
// shares nothing with tellTheVet.ts. `--engine` points at another copy of this folder, to compare two versions.

import { chance, stream } from '../../supabase/functions/_shared/engineCorpus/trajectory/rng.ts'
import { onDay, signWord, type Clue } from './clues.ts'
import { DAY, LOOKBACK_DAYS, type ClueRecord } from './clueRecord.ts'
import { dayEnd, makePet, PETS } from './madeUpPets.ts'
import { makeReviewerPet, REVIEWER } from './reviewerPets.ts'
import { judge } from './testClues.deno.ts'
import { pointsAt, verdictOf } from './testToday.deno.ts'
import { asksForACall, asksForTheVet, makeTodaysEngine } from './todaysEngine.ts'

const arg = (k: string, dflt: string): string => { const i = Deno.args.indexOf(k); return i >= 0 ? Deno.args[i + 1] : dflt }
const where = arg('--engine', '.')
const { knownAt } = await import(`${where}/clueRecord.ts`) as typeof import('./clueRecord.ts')
const { readClues } = await import(`${where}/clues.ts`) as typeof import('./clues.ts')
const { shelfFor } = await import(`${where}/clueTier.ts`) as typeof import('./clueTier.ts')
const { vetList } = await import(`${where}/tellTheVet.ts`) as typeof import('./tellTheVet.ts')
const old = where !== '.'
const seeds = Number(arg('--seeds', '10'))
const from = Number(arg('--from', '1'))
const only = arg('--pets', '').split(',').filter(Boolean)
const [part, of] = arg('--part', '1/1').split('/').map(Number)
const theirs = arg('--who', '') === 'reviewer'
const make = theirs ? makeReviewerPet : makePet
const pets = (theirs ? REVIEWER : PETS).filter((p) => only.length === 0 || only.includes(p.id)).filter((_, i) => i % of === part - 1)
const tally = new Map<string, number>()
const add = (k: string, x = 1): void => { tally.set(k, (tally.get(k) ?? 0) + x) }
const examples = new Map<string, string>()
const bad = (k: string, text: string): void => { add(k); if (!examples.has(k)) examples.set(k, text) }
/** The first evening each thing was said, for one pet. "List" is everything the engine had, call nights too. */
interface Row { pet: string; seed: number; find: boolean; since: number; list: number | null; home: number | null; wrongList: number | null; wrongHome: number | null; leansHome: number | null; today: number | null; half: number | null; todayWrong: number | null; warned: number | null }
const rows: Row[] = []

/** What an owner would have had in front of her, clue shelf and Signal side by side. */
function race(all: Row[]): void {
  const pc = (a: number, b: number): string => (b ? `${Math.round((100 * a) / b)}%` : '-')
  const table = (name: string, mine: Row[]): void => {
    const got = (f: (r: Row) => number | null): string => { const days = mine.flatMap((r) => { const d = f(r); return d === null ? [] : [Math.max(0, d - r.since)] }).sort((a, b) => a - b); return `${pc(days.length, mine.length)}${days.length ? ` day ${days[Math.floor(days.length / 2)]}` : ''}`.padStart(13) }
    const either = (r: Row): number | null => (r.home === null ? r.today : r.today === null ? r.home : Math.min(r.home, r.today))
    console.log(`${name.padEnd(30)}${String(mine.length).padStart(5)} |${got((r) => r.list)}${got((r) => r.home)} |${got((r) => r.today)}${got((r) => r.half)} |${got(either)} |${pc(mine.filter((r) => r.wrongList !== null).length, mine.length).padStart(6)}${pc(mine.filter((r) => r.wrongHome !== null).length, mine.length).padStart(6)}${pc(mine.filter((r) => r.leansHome !== null && r.wrongHome === null).length, mine.length).padStart(6)} |${pc(mine.filter((r) => r.todayWrong !== null).length, mine.length).padStart(6)}`)
  }
  console.log(`${'every evening, both engines'.padEnd(30)}${'logs'.padStart(5)} |${'clue: had it'.padStart(13)}${'on Home'.padStart(13)} |${'today: right'.padStart(13)}${'half'.padStart(13)} |${'either'.padStart(13)} |${'wrong'.padStart(6)}${'Home'.padStart(6)}${'leans'.padStart(6)} |${'today'.padStart(6)}`)
  for (const id of [...new Set(all.map((r) => r.pet))]) table(id, all.filter((r) => r.pet === id))
  table('SOMETHING TO FIND', all.filter((r) => r.find))
  table('NOTHING TO FIND', all.filter((r) => !r.find))
}

if (Deno.args.includes('--sum')) race(Deno.args.slice(Deno.args.indexOf('--sum') + 1).flatMap((f) => JSON.parse(Deno.readTextFileSync(f)) as Row[]))
else if (arg('--mode', 'shelf') === 'shelf') {
  for (const p of pets) for (let s = from; s < from + seeds; s += 1) {
    const rec = make(p, s)
    const row: Row = { pet: p.id, seed: s, find: p.right.length > 0, since: p.since, list: null, home: null, wrongList: null, wrongHome: null, leansHome: null, today: null, half: null, todayWrong: null, warned: null }
    rows.push(row)
    const signal = makeTodaysEngine(rec)
    let memory = {}
    let calledFor: number | null = null
    const shownOn = new Set<string>()
    for (let d = 20; d < p.days; d += 1) {
      const T = dayEnd(d)
      const { cards } = signal(T)
      const call = asksForACall(cards)
      const vet = asksForTheVet(cards)
      const k = knownAt(rec, T)
      const shelf = shelfFor(k, memory, { call, warning: old ? cards.some((c) => c.safety) : vet, calledFor })
      memory = shelf.memory
      const all = [...shelf.clues, ...shelf.rest]
      const id = `${p.id} ${s} day ${d}`
      for (const c of readClues(k, new Set(Object.entries(shelf.memory).filter(([, m]) => m.first !== null).map(([key]) => key)))) { const { verdict } = judge(p, c, d); if (verdict === 'right') row.list ??= d; if (verdict === 'wrong') row.wrongList ??= d }
      for (const c of shelf.clues) { const { verdict, leans } = judge(p, c, d); if (verdict === 'right') row.home ??= d; if (verdict === 'wrong') row.wrongHome ??= d; if (leans) row.leansHome ??= d }
      for (const c of cards) { const got = pointsAt(c, p, d); if (c.safety) row.warned ??= d; if (!got) continue; const v = verdictOf(p, got); if (v === 'right') row.today ??= d; if (v === 'half') row.half ??= d; if (v === 'wrong') row.todayWrong ??= d }
      add('evenings')
      if (call) add('call nights')
      if (vet && !call) add('nights a card sends her to the vet, no call')
      if (all.length + shelf.dropped.length > 0) add('nights with anything on the shelf')
      if (shelf.clues.length > 0) add('nights with a clue on Home')
      if (call && all.length > 0) bad('A clue on a call night', id)
      if (vet && all.length + shelf.dropped.length > 0 && shelf.first === null) bad('B a card sends her to the vet and the shelf does not say it comes first', `${id}: ${cards.map((c) => c.text).join(' ')}`)
      // By the words, whatever the engine calls the card: so many more days or weeks of logging, and not a word about the vet.
      const waits = (c: Clue): boolean => !/\bvet\b/i.test(c.settle) && /\b(?:one|two|three|four|six|eight|\d+)(?: more)? (?:days?|weeks?|months?)\b/i.test(c.settle)
      if (vet) for (const c of all.filter((x) => (x.points.way === 'too_soon' && !/^Tell your vet about this/.test(x.settle)) || waits(x))) bad('C asks for weeks more under a card that sends her to the vet', `${id}: ${c.title}. ${c.settle}`)
      const soon = all.find((c) => c.points.way === 'too_soon' && /^Too soon/.test(c.title))
      if (soon) {
        const drug = rec.courses.find((c) => `drug:${c.drug}` === soon.points.at && c.from <= T && (c.to ?? T) >= T - 4 * DAY)
        // The sneeze that brought the pill on is not one of those since the pill.
        const first = drug ? Math.min(...rec.doses.filter((x) => x.drug === drug.drug && x.at >= drug.from && x.typed <= T).map((x) => x.at), T) : T
        const since = drug ? k.bouts(soon.points.sign ?? '').filter((b) => b.at >= first).length : 0
        const wk = drug ? k.bouts(soon.points.sign ?? '').filter((b) => b.at < drug.from).length / Math.max(1, (drug.from - dayEnd(0)) / DAY) : 0
        if (drug && since >= 3 && since >= 4 * wk * ((T - drug.from) / DAY)) bad('J says too soon to judge a medicine when the sign has come four times as often since it started', id)
      }
      if (cards.some((c) => c.safety) && shelf.clues.some((c) => c.points.way === 'fewer' && cards.some((w) => w.safety && w.sign === c.points.sign))) bad('D says on Home that a sign is less, right under a warning about that sign', id)
      if (calledFor !== null && T - calledFor <= 7 * DAY && !call && all.length > 0 && !/asked you to call/.test(shelf.first ?? '')) bad('E clues in the week after a call night, the call not mentioned', id)
      if (all.some((c) => /If the number is lower, call/.test(c.settle))) bad('F calling the vet hangs on what the scale says', id)
      const rated = rec.feeds.filter((f) => f.rating !== null && f.typed <= T && f.at <= T)
      const last = rated.reduce<(typeof rated)[number] | null>((a, b) => (a === null || b.at > a.at ? b : a), null)
      if (last?.rating === 'refused' && T - last.at <= 14 * DAY && all.some((c) => /logging less/.test(c.title))) bad('G asks if she is only logging less when the last meal rated was turned down', id)
      for (const c of all) {
        const when = /first showed this on (\w+ \d+)/.exec(c.score ?? '')?.[1]
        if (when && !shownOn.has(`${c.key}|${when}`)) bad('H the score starts on a night the clue was not shown', `${id}: ${c.score}`)
        shownOn.add(`${c.key}|${new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' }).format(T)}`)
      }
      // A count of none on a medicine card, beside a medicine that may be hiding the sign. (A probiotic can hide loose stool and
      // nothing else, one for nausea vomiting and nothing else.)
      for (const c of all.filter((x) => x.points.at.startsWith('drug:'))) {
        const none = /([A-Z][a-z ]+)(?:, up to [A-Z][a-z]+ \d+)?: none logged in \d+ logged days on it|\bNo ([a-z ]+) logged so far/.exec(c.says)
        const sign = (none?.[1] ?? none?.[2] ?? '').toLowerCase()
        if (none && !(/Probiotic/.test(c.title) && sign !== 'loose stool') && !(/Cerenia/.test(c.title) && sign !== 'vomiting')) bad('Q prints a count of none beside a medicine that may be hiding it', `${id}: ${c.title}. ${c.says}`)
      }
      // Two cards is all Home holds. A third about the same medicine can wait behind one that already says to tell the vet now.
      if (shelf.rest.some((c) => c.points.way === 'more' && !shelf.clues.some((h) => h.points.at.split('+')[0] === c.points.at && /Tell your vet about this now|call your vet now/.test(h.settle)))) bad('I a possible side effect is off Home', `${id}: ${shelf.clues.map((c) => c.title).join(' | ')}`)
      // By the words and the raw log, not by the engine's own label: a card that opens with "Less" or "No change" about a
      // medicine, while the last ten days on it are as bad as, or twice as bad as, the days off it.
      for (const c of all.filter((x) => x.points.at.startsWith('drug:') && x.points.sign && /^(Less|No change|It was less)/.test(x.title))) {
        const runs = rec.courses.filter((x) => `drug:${x.drug}` === c.points.at && x.from <= T).map((x) => [Math.floor(x.from / DAY), Math.floor(Math.min(x.to ?? T, T) / DAY)] as const)
        const now = runs[runs.length - 1]
        const today = Math.floor(T / DAY)
        if (!now || now[1] < today || today - now[0] < 10) continue
        const at = rec.signs.filter((x) => x.type === c.points.sign && x.typed <= T && x.at <= T).map((x) => x.at).sort((a, b) => a - b)
        const bouts = at.filter((t, i) => i === 0 || t - at[i - 1] > 3 * 3_600_000).map((t) => Math.floor(t / DAY))
        const first = Math.floor(dayEnd(0) / DAY)
        const off = Array.from({ length: today - first }, (_, i) => first + i).filter((x) => !runs.some(([a, b]) => x >= a && x <= b + 2))
        const pace = 10 * bouts.filter((x) => off.includes(x)).length / Math.max(1, off.length)
        const lately = bouts.filter((x) => x > today - 10).length
        // A headline can lag a turn by some days. What it may not do is lag and keep quiet about it.
        const told = /\d+ [a-z ]+? (?:since|in the last)/.test(c.says)
        if (/^Less/.test(c.title) && lately >= 4 && lately >= pace) { add('nights "less on it" stands over ten days as bad as the days off it'); if (!told) bad('K says less on a medicine while the last ten days on it are as bad as the days off it, and does not say what has come since', `${id}: ${c.title}. ${c.says} In the last ten days: ${lately}`) }
        if (/^No change/.test(c.title) && lately >= 5 && lately >= 2.5 * pace) { add('nights "no change" stands over ten days far worse than the days off it'); if (!told) bad('L says no change on a medicine while the last ten days on it are far worse than the days off it, and does not say what has come since', `${id}: ${c.title}. ${c.says} In the last ten days: ${lately}`) }
      }
      // Good news about a medicine, a week or more into the sign being back, has to say that it is back.
      const day_ = (t: number): number => Math.floor(t / DAY)
      for (const c of all.filter((x) => x.points.at.startsWith('drug:') && x.points.sign && /^(?:Less|Fewer)/.test(x.title))) {
        const given = rec.doses.filter((x) => `drug:${x.drug}` === c.points.at && x.taken !== 'none' && x.typed <= T && x.at <= T).map((x) => x.at)
        const last = given.length ? Math.max(...given) : Math.max(...rec.courses.filter((x) => `drug:${x.drug}` === c.points.at && x.from <= T).map((x) => Math.min(x.to ?? T, T)))
        const came = rec.signs.filter((x) => x.type === c.points.sign && x.typed <= T && x.at <= T && day_(x.at) > day_(last) && day_(x.at) > day_(T) - 7).length
        if (came >= 3 && !/\d+ [a-z ]+? (?:since|in the last)/.test(`${c.title} ${c.says}`)) bad('M good news about a medicine, three or more in the last week since it ended, and it does not say so', `${id}: ${c.title}. ${c.says}`)
      }
      // What a card says came off a medicine, against the raw log: every one on a plain day in the six weeks before the first
      // dose, with no other medicine within two weeks of it, is in the count or in what the card says it left out.
      for (const c of all.filter((x) => x.points.at.startsWith('drug:'))) for (const m of c.says.matchAll(/([A-Z][a-z ]+?)(?:, up to [A-Z][a-z]+ \d+)?: (?:(?:none logged|\d+) in \d+ logged days on it(?: \(a dose on \d+\))?, (none logged|\d+) in \d+ off it|(\d+) in \d+ logged days off it)/g)) {
        const type = [...new Set(rec.signs.map((x) => x.type))].find((x) => signWord(x).is === m[1].toLowerCase())
        const drug = c.points.at.slice(5)
        const given = [...rec.doses.filter((x) => x.taken !== 'none' && x.typed <= T && x.at <= T).map((x) => ({ drug: x.drug, from: day_(x.at), to: day_(x.at) })), ...rec.courses.filter((x) => x.typed <= T && x.from <= T).map((x) => ({ drug: x.drug, from: day_(x.from), to: day_(Math.min(x.to ?? T, T)) }))]
        const start = Math.min(...given.filter((x) => x.drug === drug).map((x) => x.from))
        const at = rec.signs.filter((x) => x.type === type && x.typed <= T && x.at <= T && x.at >= T - LOOKBACK_DAYS * DAY).map((x) => x.at).sort((a, b) => a - b)
        const plain = at.filter((t, i) => i === 0 || t - at[i - 1] > 3 * 3_600_000).map(day_).filter((x) => x < start && x >= start - 42 && !given.some((g) => g.drug !== drug && x >= g.from - 14 && x <= g.to + 14)).length
        const w = signWord(type ?? '')
        const said = Number((m[2] ?? m[3]).replace('none logged', '0')) + Number(new RegExp(`(\\d+) more (?:${w.one}|${w.many})\\b`).exec(c.says)?.[1] ?? 0)
        add('counts off a medicine, checked against the raw log')
        if (plain > said) bad('R fewer off a medicine than the log holds, and the card does not say it left some out', `${id}: ${c.title}. ${c.says} In the log: ${plain}`)
      }
      // "Day 12" is the day of the course, for a tablet a week as much as for one a day.
      for (const c of all) {
        const said = /^Day (\d+)\./.exec(c.says)?.[1]
        // The day the course began on file, or the first dose of it that anyone wrote down.
        const began = rec.courses.filter((x) => `drug:${x.drug}` === c.points.at && x.from <= T).flatMap((x) => [day_(x.from), ...rec.doses.filter((y) => y.drug === x.drug && y.taken !== 'none' && y.at >= x.from && y.typed <= T).slice(0, 1).map((y) => day_(y.at))])
        if (said && began.length > 0 && !began.some((x) => Math.abs(day_(T) - x + 1 - Number(said)) <= 1)) bad('N says a day of the course that is not the day of any course', `${id}: ${c.title}. ${c.says}`)
      }
      // Sick, and a whole day with no meal eaten since the last one before it, by an owner who had logged a meal every day
      // for two weeks: something has to ask, or call.
      const bowls = rec.bowls ?? []
      const eaten = rec.feeds.filter((f) => f.form !== 'treat' && f.rating !== 'refused' && f.rating !== 'picked' && f.typed <= T && f.at <= T)
      const lastMeal = Math.max(...eaten.map((f) => f.at))
      const sickAt = Math.min(...rec.signs.filter((x) => x.type === 'vomit' && x.typed <= T && x.at <= T && x.at >= lastMeal).map((x) => x.at))
      if (bowls.length === 0 && T - sickAt >= DAY && T - sickAt <= 21 * DAY && Number.isFinite(lastMeal)) {
        const days_ = new Set(eaten.map((f) => day_(f.at)))
        if (Array.from({ length: 15 }, (_, i) => day_(lastMeal) - i).every((x) => days_.has(x))) {
          add('nights with a day or more and no meal eaten since she was sick')
          // A log that left a gap this long twice or more in the four weeks before can't say one now means anything.
          const gaps = eaten.map((f) => f.at).filter((t) => t > lastMeal - 28 * DAY).sort((a, b) => a - b).filter((t, i, xs) => i > 0 && t - xs[i - 1] >= T - sickAt).length
          if (!call && !shelf.clues.some((c) => c.kind === 'cannot_see_eating') && !cards.some((c) => /\beat|meal|food/i.test(c.text))) {
            if (gaps >= 2) add('of those, nothing asks: her log has had gaps that long before')
            else bad('O sick, no meal eaten for a day or more since, and nothing on Home asks', id)
          }
        }
      }
      // Half the meals of the eight weeks before, for two weeks now, with something logged on nearly every one of those days.
      const inDays = (a: number, b: number): number => rec.feeds.filter((f) => f.form !== 'treat' && f.typed <= T && f.at <= T && day_(f.at) > day_(T) - b && day_(f.at) <= day_(T) - a).length
      const kept = new Set([...rec.signs, ...rec.feeds, ...rec.doses].filter((x) => x.typed <= T && x.at <= T && day_(x.at) > day_(T) - 14).map((x) => day_(x.at))).size
      if (bowls.length === 0 && d >= 70 && kept >= 12 && inDays(14, 70) >= 56 && inDays(0, 14) / kept <= 0.5 * (inDays(14, 70) / 56)
        // She has done what the card asks: four meals or more rated in three days, near the old pace.
        && !(inDays(0, 3) > 0.65 * 3 * (inDays(14, 70) / 56) && rec.feeds.filter((f) => f.rating !== null && f.typed <= T && f.at <= T && day_(f.at) > day_(T) - 3).length >= 4)) {
        add('nights with half the meals for two weeks')
        if (!call && !shelf.clues.some((c) => c.kind === 'cannot_see_eating')) bad('P half the meals for two weeks, and the eating card is not on Home', id)
      }
      if (shelf.clues.some((c) => c.kind === 'cannot_see_eating' || c.kind === 'no_weight')) add('nights a gap in the log is on Home')
      if (p.right.length > 0 && all.some((c) => judge(p, c, d).verdict === 'right')) add('nights the right answer is on the shelf')
      if (p.right.length > 0 && shelf.clues.some((c) => judge(p, c, d).verdict === 'right')) add('nights the right answer is on Home')
      if (call) calledFor = T
    }
  }
} else {
  // Visits, weights, photos and a booking, dropped on at random; then every number is counted again by hand.
  const dress = (rec: ClueRecord, T: number, s: number): ClueRecord => {
    const rng = stream('vet', s, Math.round(T / DAY))
    const ago = (lo: number, hi: number): number => T - (lo + rng() * (hi - lo)) * DAY
    const visits = [...(chance(rng, 0.6) ? [ago(1, 400)] : []), ...(chance(rng, 0.3) ? [ago(1, 12)] : [])].map((at) => ({ at, typed: at }))
    const base = 4 + rng() * 2
    const weights = Array.from({ length: Math.floor(rng() * 6) }, () => ago(1, 330)).sort((a, b) => a - b).map((at) => ({ at, typed: chance(rng, 0.3) ? Math.min(T, at + 20 * DAY) : at, kg: Math.round(base * (0.85 + rng() * 0.3) * 100) / 100 }))
    const photoFlags = Array.from({ length: Math.floor(rng() * 3) }, () => ({ at: ago(1, 70), typed: T - DAY / 2, sign: 'vomit', flag: chance(rng, 0.5) ? 'blood' as const : 'foreign' as const }))
    // On four in ten, a medicine the app's own table knows: a steroid, which can hide any sign, or one for nausea. The made
    // up pets' own medicines have plain names ("Steroid") that the table can't place, so it treats them as able to hide anything.
    const known: ClueRecord['courses'] = []
    if (chance(rng, 0.4)) { const from = ago(1, 80); const label = chance(rng, 0.5) ? 'Prednisolone' : 'Cerenia'; known.push({ drug: label.toLowerCase(), label, from, to: Math.min(T, from + Math.floor(rng() * 30) * DAY), typed: from }) }
    // On three in ten, a treat or two she would not take. It is on the list, and it is never counted as a meal.
    const own = rec.feeds.find((f) => f.form === 'treat')
    const jerky = { food: 'jerky', label: 'Jerky treat', form: 'treat' as const, proteins: ['duck'] }
    const treats = chance(rng, 0.3) ? Array.from({ length: 1 + Math.floor(rng() * 2) }, () => ago(0.1, 20)).map((at, i) => ({ ...(own ?? jerky), id: `turned-down-${i}`, at, typed: at, rating: 'refused' as const })) : []
    // On three in twenty, no meal logged for the last one to five days.
    const blank = chance(rng, 0.15) ? 1 + Math.floor(rng() * 5) : 0
    const pills = known.flatMap((c) => Array.from({ length: Math.round(((c.to ?? T) - c.from) / DAY) + 1 }, (_, i) => ({ at: c.from + i * DAY, typed: c.from + i * DAY, drug: c.drug, label: c.label, taken: 'full' as const })))
    return { ...rec, visits, weights, photoFlags, feeds: [...rec.feeds.filter((f) => f.at <= T - blank * DAY || f.at > T), ...treats].sort((a, b) => a.at - b.at), courses: [...rec.courses, ...known], doses: [...rec.doses, ...pills].sort((a, b) => a.at - b.at), booked: [{ at: T + 2 * DAY, typed: T - DAY }] }
  }
  const isWord: Record<string, string> = { vomiting: 'vomit', vomit: 'vomit', vomits: 'vomit', 'loose stool': 'diarrhea', 'loose stools': 'diarrhea', itching: 'itch', 'itchy spell': 'itch', 'itchy spells': 'itch', coughing: 'cough', cough: 'cough', coughs: 'cough', sneezing: 'sneeze', sneeze: 'sneeze', sneezes: 'sneeze' }
  for (const p of pets) for (let s = from; s < from + seeds; s += 1) {
    const plain = make(p, s)
    for (let d = 21; d < p.days; d += 7) {
      const T = dayEnd(d)
      const rec = dress(plain, T, s)
      const k = knownAt(rec, T)
      // Half the lists are made under a warning about one of this pet's signs, which has to be on the list too.
      const warned = rec.signs.length > 0 && (d + s) % 2 === 0 ? [rec.signs[(d * 7 + s) % rec.signs.length].type] : []
      const list = vetList(k, readClues(k), false, warned)
      add('lists')
      const id = `${p.id} ${s} day ${d}`
      const text = list?.lines.join('\n') ?? ''
      const day = (t: number): number => Math.floor(t / DAY)
      const today = day(T)
      const seen = <R extends { at: number; typed: number }>(xs: R[]): R[] => xs.filter((x) => x.at <= T && x.typed <= T)
      const signs = seen(rec.signs)
      const line = text.split('\n').find((l) => /^(In the last|Since the)/.test(l)) ?? ''
      if (line) add('lists with a count of signs')
      if (old) {
        const N = Number(/In the last (\d+) days/.exec(line)?.[1])
        for (const m of line.matchAll(/(\d+) ([a-z ]+?)(?:, against (\d+) in|;|\.)/g)) {
          const type = isWord[m[2]]
          if (!type) continue
          const real = signs.filter((x) => x.type === type && x.at >= T - N * DAY).length
          if (real !== Number(m[1])) bad('1 a count differs from the log', `${id}: says ${m[0]} the log has ${real}`)
          if (Math.abs(real - Number(m[1])) > 2) add('1b by more than two')
          if (real !== Number(m[1]) && N <= 90) add('1c in a stretch of 90 days or less')
        }
        if (N > 90) bad('2 blames the owner for days the engine never read', `${id}: ${line}`)
      } else {
        const lead = /^(In the last|Since the [a-z]+ (?:began )?on [A-Z][a-z]+ \d+) ?(\d+)? ?(?:days )?\((\d+) of (\d+) days? logged\)(?:: ([^.]*))?\./.exec(line)
        if (line && !lead) bad('0 a line the recount cannot read', `${id}: ${line}`)
        const N = Number(lead?.[4])
        const anything = new Set([...signs, ...seen(rec.feeds), ...seen(rec.doses)].map((x) => day(x.at)))
        const check = (part: string, a: number, b: number, kept: number): void => {
          const inIt = [...anything].filter((x) => x >= a && x <= b).length
          if (inIt !== kept) bad('1 a count differs from the log', `${id}: says ${kept} logged, the log has ${inIt}`)
          for (const m of part.matchAll(/([a-z ]+?) (\d+) times? on (\d+) days?/g)) {
            const type = isWord[m[1].replace(/^.*?no [a-z ]+? and /, '').replace(/^ *and /, '').trim()]
            const mine = signs.filter((x) => x.type === type && day(x.at) >= a && day(x.at) <= b).map((x) => day(x.at))
            if (!type || mine.length !== Number(m[2]) || new Set(mine).size !== Number(m[3])) bad('1 a count differs from the log', `${id}: ${m[0]} but the log has ${mine.length} on ${new Set(mine).size}`)
          }
        }
        if (lead) check(lead[5] ?? '', today - N + 1, today, Number(lead[3]))
        // A bare zero while something that may hide the sign is on board, for six weeks after it, or for six weeks after
        // a visit. A probiotic may hide loose stool and nothing else, one for nausea vomiting and nothing else, and any other
        // medicine on these logs may hide anything.
        const only = (label: string): string | null => (/probiotic/i.test(label) ? 'loose stool' : /cerenia/i.test(label) ? 'vomiting' : null)
        const about_ = (a: number, b: number, sign: string | null): string[] => rec.courses.filter((c) => !c.local && c.from <= T && c.typed <= T && (sign === null || only(c.label) === null || only(c.label) === sign) && day(c.from) <= b && Math.min(today, day(c.to ?? T)) + 42 >= a).map((c) => c.label)
        const visited = (a: number, b: number): boolean => seen(rec.visits).some((v) => day(v.at) < today && day(v.at) <= b && day(v.at) + 42 >= a)
        const hides = (a: number, b: number, sign: string | null = null): boolean => about_(a, b, sign).length > 0 || visited(a, b)
        const zero = (part: string): string | undefined => /\bno ((?:loose stool|[a-z]+))/.exec(part)?.[1]
        const from_ = today - N + 1
        if (lead && hides(from_, today)) add('lists where something may be hiding a sign')
        const z = zero(lead?.[5] ?? '')
        if (z && hides(from_, today, z)) bad('11 prints a zero that something may be hiding', `${id}: ${line}`)
        for (const m of line.matchAll(/We can't count ([a-z, ]+): (.+?) may be hiding (?:it|them)\./g)) {
          add('lists that say what may be hiding a sign')
          for (const sign of m[1].split(/, | and /)) {
            const could = about_(from_, today, sign)
            const sure = could.filter((l) => /^(Prednisolone|Cerenia)$/.test(l))
            if (/^anything given at the visit$/.test(m[2]) ? !visited(from_, today) : !could.includes(m[2])) bad('12 names something that could not be hiding it', `${id}: ${m[0]}`)
            if (sure.length > 0) { add('of those, with a medicine the table knows can hide it'); if (!sure.includes(m[2])) bad('13 names one we only cannot rule out, over one we know can hide it', `${id}: ${m[0]} (${sure.join(', ')})`) }
          }
        }
        const was = /The (\d+) days before \((\d+) logged\): ([^.]*)\./.exec(line)
        if (was) check(was[3], today - N - Number(was[1]) + 1, today - N, Number(was[2]))
        const zWas = zero(was?.[3] ?? '')
        if (was && zWas && hides(today - N - Number(was[1]) + 1, today - N, zWas)) bad('11 prints a zero that something may be hiding', `${id}, the days before: ${line}`)
        // The same recount on a night that asks for a call, where the list reads this week against the four before it.
        const lines = vetList(k, readClues(k), true, warned)?.lines ?? []
        const tonight = lines.find((l) => /^(In the last|Since the log)/.test(l)) ?? ''
        if (lines.length > 6) bad('9 more than six lines', `${id}, a call night`)
        if (lines.some((l) => l.length > 320)) bad('10 a line too long for a card', `${id}, a call night: ${lines.find((l) => l.length > 320)}`)
        // A habit quoted on a call night says how many of this week's fit it: the first one seen each day, and whether any
        // food went down that long before it.
        const habit = lines.find((l) => /^Early clue, not confirmed: \d+ of the \d+ vomits we could time came within/.test(l))
        if (habit) {
          const wide = { 'half an hour': 30, 'an hour': 60, 'two hours': 120 }[/came within (half an hour|an hour|two hours) of eating/.exec(habit)?.[1] ?? ''] ?? NaN
          const ate = seen(rec.feeds).filter((f) => f.rating !== 'refused')
          let bout = -Infinity
          const firsts = new Map<number, boolean>()
          for (const v of signs.filter((x) => x.type === 'vomit').sort((a, b) => a.at - b.at)) {
            if (v.at - bout <= DAY / 8) continue
            bout = v.at
            if (!v.timed || firsts.has(day(v.at)) || new Set(ate.filter((f) => f.at < v.at && f.at >= v.at - 28 * DAY).map((f) => day(f.at))).size < 7) continue
            firsts.set(day(v.at), ate.some((f) => f.at < v.at && v.at - f.at <= wide * 60_000))
          }
          const week = [...firsts].filter(([d_]) => d_ > today - 7).map(([, fit]) => fit)
          const said = /In the last 7 days, (none|\d+) of the (\d+) we could time/.exec(habit)
          const one = /The one we could time in the last 7 days (did too|did not)\./.exec(habit)
          const says = said ? [said[1] === 'none' ? 0 : Number(said[1]), Number(said[2])] : one ? [one[1] === 'did too' ? 1 : 0, 1] : [0, 0]
          add('call night lists that quote a habit')
          if (week.length >= 2 && week.filter(Boolean).length < week.length / 2) add('of those, most of this week was not like it')
          const other = lines.some((l) => /in the last three weeks/.test(l))
          if (!said && !one ? week.length > 0 && !other : says[0] !== week.filter(Boolean).length || says[1] !== week.length) bad('14 quotes a habit, and is wrong or silent about this week', `${id}: ${habit} | the log has ${week.filter(Boolean).length} of ${week.length}`)
        }
        // How many meals she gets, from what, and since when none was logged: every number and date in it, on both lists.
        const plates = seen(rec.feeds).filter((f) => f.form !== 'treat').map((f) => day(f.at))
        const fed = Math.max(...plates)
        const inFort = (e: number): number[] => plates.filter((x) => x > e - 14 && x <= e)
        const perDay = (a: number, b: number): number => { const mine = plates.filter((x) => x >= a && x <= b); return mine.length / Math.max(1, new Set(mine).size) }
        const near = (a: number, b: number): boolean => Math.abs(a - b) <= 0.51
        // "Now" is over the days with a meal on them, or over every day with a meal, a sign or a dose on it. "From" is the last six
        // weeks before that, or the fullest six she has had: over days with a meal, or over them all.
        const now_ = (e: number): number[] => [perDay(e - 13, e), inFort(e).length / Math.max(1, new Set([...signs, ...seen(rec.feeds), ...seen(rec.doses)].map((x) => day(x.at)).filter((x) => x > e - 14 && x <= e)).size)]
        const was_ = (e: number): number[] => [perDay(e - 55, e - 14), ...Array.from({ length: Math.max(1, e - 14 - plates[0]) }, (_, i) => e - 14 - i).flatMap((end) => [perDay(end - 41, end), plates.filter((x) => x > end - 42 && x <= end).length / 42])]
        for (const [which, ls] of [['', list?.lines ?? []], [', a call night', lines]] as const) {
          const said = ls.join(' ')
          const gap = /No meal is logged (?:for today yet|since ([A-Z][a-z]+ \d+))\./.exec(said)
          if (gap) { add('lists that open with no meal logged since a day'); if (gap[1] ? onDay(fed) !== gap[1] || fed >= today - 1 : fed !== today - 1) bad('17 says when the last meal was logged, and is wrong', `${id}${which}: ${gap[0]} the last was ${onDay(fed)}`) }
          // With no meal since, it is read on an evening between that meal and tonight, and it names the evening when it gives a total.
          const ends = (named?: string): number[] => Array.from({ length: gap ? today - fed + 1 : 1 }, (_, i) => today - i).filter((e) => named === undefined || onDay(e) === named)
          const down = /[Mm]eals on the log (?:are|were) down to about ([\d.]+) a day, from about ([\d.]+)\./.exec(said)
          if (down) { add('lists that say fewer meals are logged'); if (!ends().some((e) => now_(e).some((x) => near(x, Number(down[1]))) && was_(e).some((x) => near(x, Number(down[2]))))) bad('15 the meals a day differ from the log', `${id}${which}: ${down[0]}`) }
          const total = /[Mm]eals on the log (?:are|were) down to (\d+) in (?:two weeks|the two weeks to ([A-Z][a-z]+ \d+)), from about ([\d.]+) a day\./.exec(said)
          if (total) { add('lists that say fewer meals are logged'); if (!ends(total[2]).some((e) => inFort(e).length === Number(total[1]) && was_(e).some((x) => near(x, Number(total[3]))))) bad('15 the meals a day differ from the log', `${id}${which}: ${total[0]}`) }
          const only = /Meals were logged on only (\d+) days? of (?:the last two weeks|the two weeks to ([A-Z][a-z]+ \d+))\./.exec(said)
          if (only) { add('lists that say meals were logged on few days'); if (!ends(only[2]).some((e) => new Set(inFort(e)).size === Number(only[1]))) bad('15 the meals a day differ from the log', `${id}${which}: ${only[0]}`) }
          if (/[Mm]eals (?:on the log (?:are|were) down|were logged on only)/.test(said) && !down && !total && !only) bad('0 a line the recount cannot read', `${id}${which}: ${ls.find((l) => /[Mm]eals/.test(l))}`)
          // A treat she would not take: said once, with the last day, and never among the meals.
          const treats = seen(rec.feeds).filter((f) => f.form === 'treat' && f.rating === 'refused' && today - day(f.at) < 14).map((f) => day(f.at))
          if (treats.length > 0 && ls.length > 0) {
            add('lists for a pet who turned a treat down')
            const last = onDay(Math.max(...treats))
            if (!said.includes(treats.length === 1 ? `A treat was turned down on ${last}.` : `${treats.length} treats were turned down, the last on ${last}.`)) bad('18 leaves out a treat turned down, or counts it wrong', `${id}${which}: ${treats.length}, the last on ${last}`)
          } else if (/treats? (?:was|were) turned down/.test(said)) bad('18 leaves out a treat turned down, or counts it wrong', `${id}${which}: none was`)
        }
        // Half the meals of the eight weeks before, on a pet nobody has said has a bowl down: both lists say something about eating.
        const mealsIn = (a: number, b: number): number => seen(rec.feeds).filter((f) => f.form !== 'treat' && day(f.at) >= a && day(f.at) <= b).length
        const anyLog = new Set([...signs, ...seen(rec.feeds), ...seen(rec.doses)].map((x) => day(x.at)).filter((x) => x > today - 14)).size
        if ((rec.bowls ?? []).length === 0 && d >= 70 && anyLog >= 12 && mealsIn(today - 69, today - 14) >= 56 && mealsIn(today - 13, today) / 14 <= 0.5 * (mealsIn(today - 69, today - 14) / 56)) {
          add('lists for a pet on half its meals')
          // The question has been answered when the last three days are near the old pace, four meals or more rated and the last one eaten. Same as check P.
          const three = rec.feeds.filter((f) => f.form !== 'treat' && f.rating !== null && f.typed <= T && f.at <= T && day(f.at) > today - 3).sort((x, y) => x.at - y.at)
          const back = three.length >= 4 && !['refused', 'picked'].includes(String(three[three.length - 1].rating)) && mealsIn(today - 2, today) > 0.65 * 3 * (mealsIn(today - 69, today - 14) / 56)
          for (const [which, ls] of [['', list?.lines ?? []], [', a call night', lines]] as const) if (ls.length > 0 && !ls.some((l) => /^Eating|Meals? on the log|meal/i.test(l))) {
            if (back) add('of those, no line, since she has just had three full days, rated and eaten')
            else bad('16 half the meals for two weeks, and the list does not say so', `${id}${which}`)
          }
        }
        const lead7 = /^(?:In the last 7 days|Since the log began on [A-Z][a-z]+ \d+) \((\d+) of (\d+) days? logged\)(?:: ([^.]*))?\./.exec(tonight)
        if (tonight && !lead7) bad('0 a line the recount cannot read', `${id}: ${tonight}`)
        if (lead7) { add('call night lists with a count of signs'); check(lead7[3] ?? '', today - Number(lead7[2]) + 1, today, Number(lead7[1])) }
        const z28 = zero(/The 28 days before \((\d+) logged\): ([^.]*)\./.exec(tonight)?.[2] ?? '')
        if (z28 && hides(today - 34, today - 7, z28)) bad('11 prints a zero that something may be hiding', `${id}, a call night, the days before: ${tonight}`)
        // A medicine card quoted on either list, with "none logged" on the days she was on it.
        for (const l of [...(list?.lines ?? []), ...lines]) if (/none logged in \d+ logged days on it|\bNo [a-z ]+ logged so far/.test(l) && !/\b(?:Probiotic|Cerenia)\b/.test(l)) bad('11 prints a zero that something may be hiding', `${id}, a medicine card: ${l}`)
        const z7 = zero(lead7?.[3] ?? '')
        if (z7 && hides(today - Number(lead7?.[2]) + 1, today, z7)) bad('11 prints a zero that something may be hiding', `${id}, a call night: ${tonight}`)
        const was28 = /The 28 days before \((\d+) logged\): ([^.]*)\./.exec(tonight)
        if (was28) check(was28[2], today - 34, today - 7, Number(was28[1]))
      }
      const kept = new Set([...signs, ...seen(rec.feeds), ...seen(rec.doses)].filter((x) => day(x.at) > today - 28).map((x) => day(x.at))).size
      if (line && kept < 14 && (old ? /last 28 days/ : /of 28 days/).test(line) && /against|days before \(/.test(line) && !/may be more/.test(line)) bad('3 compares, and does not say most of the last four weeks is blank', `${id}: ${line}`)
      const weights = seen(rec.weights).sort((a, b) => a.at - b.at)
      const lastW = weights[weights.length - 1]
      const top = Math.max(0, ...weights.slice(0, -1).filter((w) => day(w.at) < day(lastW.at)).map((w) => w.kg))
      if (lastW && /there is no weight|No weight/.test(text)) bad('4 says there is no weight when there is one', `${id}: ${weights.map((w) => `${w.kg} ${Math.round((T - w.at) / DAY)}d`).join(', ')}`)
      if (lastW && top > 0 && (top - lastW.kg) / top >= 0.05) { add('lists where weight is down five in a hundred from its high'); if (!/down from/.test(text)) bad('5 does not say so', `${id}: ${weights.map((w) => `${w.kg}kg ${Math.round((T - w.at) / DAY)}d ago`).join(', ')}`) }
      const blood = rec.photoFlags.some((f) => f.flag === 'blood' && T - f.at <= 60 * DAY)
      if (blood) { add('lists with a photo of possible blood'); if (!/blood/.test(text)) bad('6 leaves the blood out', id) }
      const refused = seen(rec.feeds).filter((f) => f.form !== 'treat' && f.rating === 'refused' && today - day(f.at) < 14)
      if (refused.length > 0) { add('lists where a meal was turned down in two weeks'); 
        // Some may be in the line about a pet who has not eaten since she was sick, which counts the meals offered after it.
        const after = /(\d+) meals? offered since (?:was|were) ([a-z ]+)\./.exec(text)
        const before = Number(/\b(\d+) turned down/.exec(text.replace(after?.[0] ?? '', ''))?.[1] ?? 0)
        const all = before + Number(after?.[1] ?? 0)
        if (after && after[2] !== 'turned down' ? all < refused.length : all !== refused.length) bad('7 leaves that out', `${id}: ${refused.length} | ${text.split('\n').find((l) => /^Eating/.test(l))}`)
      }
      const on = plain.courses.some((c) => c.from <= T && c.typed <= T && (c.to ?? Infinity) >= T)
      if (on) { add('lists for a pet on a medicine tonight'); if (!plain.courses.filter((c) => c.from <= T && (c.to ?? Infinity) >= T).every((c) => text.includes(c.label))) bad('8 does not name it', `${id}: ${JSON.stringify(plain.courses.map((c) => [c.label, day(c.from), c.to === null ? null : day(c.to)]))} today ${today} | ${text.split('\n').find((l) => /^Medicines/.test(l)) ?? 'no medicines line'}`) }
      if ((list?.lines.length ?? 0) > 6) bad('9 more than six lines', id)
      const long = Math.max(0, ...(list?.lines ?? []).map((l) => l.length))
      if (long > 320) bad('10 a line too long for a card', `${id}: ${list?.lines.find((l) => l.length > 320)}`)
    }
  }
}
if (rows.length > 0) { race(rows); const file = arg('--out', ''); if (file) Deno.writeTextFileSync(file, JSON.stringify(rows)) }
for (const [k, v] of [...tally].sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true }))) console.log(String(v).padStart(7), k)
if (Deno.args.includes('--show')) for (const [k, v] of examples) console.log(`\n${k}\n   ${v}`)
