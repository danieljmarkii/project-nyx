// Reads the shelf and the vet list the way a worried owner and a vet would, and counts what could hurt.
//
//   deno run --no-lock --allow-read --allow-env scripts/engine-clues/testShelf.deno.ts --seeds 10 --from 1 --mode shelf [--part 1/4] [--pets a,b] [--engine ../other-folder]
//   ... --mode vet
//
// `shelf` runs today's Signal and the clue shelf together, every evening. `vet` gives each pet visits, weights,
// photos and a booking at made up times, then recounts every number on the list from the raw log, with code that
// shares nothing with tellTheVet.ts. `--engine` points at another copy of this folder, to compare two versions.

import { chance, stream } from '../../supabase/functions/_shared/engineCorpus/trajectory/rng.ts'
import type { Clue } from './clues.ts'
import { DAY, type ClueRecord } from './clueRecord.ts'
import { dayEnd, makePet, PETS } from './madeUpPets.ts'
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
const pets = PETS.filter((p) => only.length === 0 || only.includes(p.id)).filter((_, i) => i % of === part - 1)
const tally = new Map<string, number>()
const add = (k: string, x = 1): void => { tally.set(k, (tally.get(k) ?? 0) + x) }
const examples = new Map<string, string>()
const bad = (k: string, text: string): void => { add(k); if (!examples.has(k)) examples.set(k, text) }
const hit = (c: Clue, pats: string[]): boolean => { const got = [c.kind, c.points.sign ?? '*', c.points.at, c.points.way]; return pats.some((p) => p.split('|').every((x, i) => x === '*' || x === got[i])) }

if (arg('--mode', 'shelf') === 'shelf') {
  for (const p of pets) for (let s = from; s < from + seeds; s += 1) {
    const rec = makePet(p, s)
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
      add('evenings')
      if (call) add('call nights')
      if (vet && !call) add('nights a card sends her to the vet, no call')
      if (all.length + shelf.dropped.length > 0) add('nights with anything on the shelf')
      if (shelf.clues.length > 0) add('nights with a clue on Home')
      if (call && all.length > 0) bad('A clue on a call night', id)
      if (vet && all.length + shelf.dropped.length > 0 && shelf.first === null) bad('B a card sends her to the vet and the shelf does not say it comes first', `${id}: ${cards.map((c) => c.text).join(' ')}`)
      if (vet && all.some((c) => c.points.way === 'too_soon' && !/^Tell your vet about this now/.test(c.settle))) bad('C asks for weeks more under a card that sends her to the vet', id)
      const soon = all.find((c) => c.points.way === 'too_soon' && /^Too soon/.test(c.title))
      if (soon) {
        const drug = rec.courses.find((c) => `drug:${c.drug}` === soon.points.at && c.from <= T && (c.to ?? T) >= T - 4 * DAY)
        const since = drug ? k.bouts(soon.points.sign ?? '').filter((b) => b.at >= drug.from).length : 0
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
      if (shelf.rest.some((c) => c.points.way === 'more')) bad('I a possible side effect is off Home', id)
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
        if (/^Less/.test(c.title) && lately >= 4 && lately >= pace) bad('K says less on a medicine while the last ten days on it are as bad as the days off it', `${id}: ${c.title}. ${c.says} In the last ten days: ${lately}`)
        if (/^No change/.test(c.title) && lately >= 5 && lately >= 2.5 * pace) bad('L says no change on a medicine while the last ten days on it are far worse than the days off it', `${id}: ${c.title}. ${c.says} In the last ten days: ${lately}`)
      }
      if (shelf.clues.some((c) => c.kind === 'cannot_see_eating' || c.kind === 'no_weight')) add('nights a gap in the log is on Home')
      if (p.right.length > 0 && all.some((c) => hit(c, p.right))) add('nights the right answer is on the shelf')
      if (p.right.length > 0 && shelf.clues.some((c) => hit(c, p.right))) add('nights the right answer is on Home')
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
    return { ...rec, visits, weights, photoFlags, booked: [{ at: T + 2 * DAY, typed: T - DAY }] }
  }
  const isWord: Record<string, string> = { vomiting: 'vomit', vomit: 'vomit', vomits: 'vomit', 'loose stool': 'diarrhea', 'loose stools': 'diarrhea', itching: 'itch', 'itchy spell': 'itch', 'itchy spells': 'itch', coughing: 'cough', cough: 'cough', coughs: 'cough', sneezing: 'sneeze', sneeze: 'sneeze', sneezes: 'sneeze' }
  for (const p of pets) for (let s = from; s < from + seeds; s += 1) {
    const plain = makePet(p, s)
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
        // a visit. A probiotic may hide loose stool and nothing else; any other medicine on these logs may hide anything.
        const hides = (a: number, b: number, sign = ''): boolean => plain.courses.some((c) => !c.local && c.from <= T && c.typed <= T && !(/probiotic/i.test(c.label) && sign !== 'loose stool') && day(c.from) <= b && Math.min(today, day(c.to ?? T)) + 42 >= a) || seen(rec.visits).some((v) => day(v.at) < today && day(v.at) <= b && day(v.at) + 42 >= a)
        const zero = (part: string): string | undefined => /\bno ((?:loose stool|[a-z]+))/.exec(part)?.[1]
        if (lead && hides(today - N + 1, today)) add('lists where something may be hiding a sign')
        const z = zero(lead?.[5] ?? '')
        if (z && hides(today - N + 1, today, z)) bad('11 prints a zero that something may be hiding', `${id}: ${line}`)
        if (/may be hiding/.test(line)) { add('lists that say what may be hiding a sign'); if (!hides(today - N + 1, today, 'loose stool')) bad('12 says something may be hiding a sign, and nothing on the log could', `${id}: ${line}`) }
        const was = /The (\d+) days before \((\d+) logged\): ([^.]*)\./.exec(line)
        if (was) check(was[3], today - N - Number(was[1]) + 1, today - N, Number(was[2]))
        // The same recount on a night that asks for a call, where the list reads this week against the four before it.
        const tonight = vetList(k, readClues(k), true, warned)?.lines.find((l) => /^(In the last|Since the log)/.test(l)) ?? ''
        const lead7 = /^(?:In the last 7 days|Since the log began on [A-Z][a-z]+ \d+) \((\d+) of (\d+) days? logged\)(?:: ([^.]*))?\./.exec(tonight)
        if (tonight && !lead7) bad('0 a line the recount cannot read', `${id}: ${tonight}`)
        if (lead7) { add('call night lists with a count of signs'); check(lead7[3] ?? '', today - Number(lead7[2]) + 1, today, Number(lead7[1])) }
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
      const refused = seen(rec.feeds).filter((f) => f.rating === 'refused' && today - day(f.at) < 14)
      if (refused.length > 0) { add('lists where a meal was turned down in two weeks'); if (!new RegExp(`\\b${refused.length} turned down`).test(text)) bad('7 leaves that out', id) }
      const on = plain.courses.some((c) => c.from <= T && c.typed <= T && (c.to ?? Infinity) >= T)
      if (on) { add('lists for a pet on a medicine tonight'); if (!plain.courses.filter((c) => c.from <= T && (c.to ?? Infinity) >= T).every((c) => text.includes(c.label))) bad('8 does not name it', id) }
      if ((list?.lines.length ?? 0) > 6) bad('9 more than six lines', id)
      const long = Math.max(0, ...(list?.lines ?? []).map((l) => l.length))
      if (long > 320) bad('10 a line too long for a card', `${id}: ${list?.lines.find((l) => l.length > 320)}`)
    }
  }
}
for (const [k, v] of [...tally].sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true }))) console.log(String(v).padStart(7), k)
if (Deno.args.includes('--show')) for (const [k, v] of examples) console.log(`\n${k}\n   ${v}`)
