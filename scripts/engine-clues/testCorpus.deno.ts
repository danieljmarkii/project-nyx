// Both engines on the repo's own made up pets (supabase/functions/_shared/engineCorpus/trajectory), written
// for the live Signal by other sessions before clues existed.
//
//   deno run --no-lock --allow-read --allow-write scripts/engine-clues/testCorpus.deno.ts --seeds 20 --from 20001 --step 7 --part 1/4 --out <file.json>
//   deno run --no-lock --allow-read scripts/engine-clues/testCorpus.deno.ts --sum <file1.json> ...
//
// These pets carry no answer key a clue can be marked against, so nothing is called right or wrong here. For
// each kind of pet it prints how many ever saw each clue, and how many ever saw each of today's pattern cards.
// On the "null" pets nothing causes the sign, so every clue that points at a cause there is a false one.

import { NULL_OBSERVER, simulate, TRAJECTORY_CORPUS } from '../../supabase/functions/_shared/engineCorpus/trajectory/index.ts'
import { clueRecordOfCorpus } from './clueFromCorpus.ts'
import { DAY, knownAt } from './clueRecord.ts'
import { readClues } from './clues.ts'
import { makeTodaysEngine } from './todaysEngine.ts'

export interface CorpusRun { id: string; pet: string; seed: number; evenings: number; clues: Record<string, number>; clueNights: number; today: Record<string, number>; todayNights: number; says: string[] }

const PATTERN = new Set(['postprandial_timing', 'timeofday_clustering', 'empty_stomach_timing', 'timing_story', 'food_symptom_correlation'])
/** A clue that names a thing as the likely reason. The rest say what the log cannot show. */
const POINTS = new Set(['comes_first', 'new_before', 'started', 'fewer', 'more'])

export function runScenario(i: number, seed: number, step: number): CorpusRun[] {
  const sc = TRAJECTORY_CORPUS[i]
  const { record } = simulate(sc, seed, NULL_OBSERVER)
  return record.pets.map((p) => {
    const rec = clueRecordOfCorpus(record, p.key)
    const today = makeTodaysEngine(rec)
    const times = [...rec.signs, ...rec.feeds].map((x) => x.at)
    const from = times.reduce((a, b) => Math.min(a, b), Infinity)
    const to = times.reduce((a, b) => Math.max(a, b), -Infinity)
    const out: CorpusRun = { id: sc.id, pet: p.key, seed, evenings: 0, clues: {}, clueNights: 0, today: {}, todayNights: 0, says: [] }
    const held = new Set<string>()
    for (let T = from + 20 * DAY; T <= to; T += step * DAY) {
      out.evenings += 1
      const clues = readClues(knownAt(rec, T), held)
      held.clear()
      for (const c of clues) held.add(c.key)
      const pointing = clues.filter((c) => POINTS.has(c.points.way))
      if (pointing.length > 0) out.clueNights += 1
      for (const c of clues) {
        const id = `${c.kind}:${c.points.way}`
        if (!(id in out.clues)) { out.clues[id] = Math.round((T - from) / DAY); out.says.push(`${c.title}. ${c.says}`) }
      }
      const cards = today(T).cards.filter((c) => PATTERN.has(c.type))
      if (cards.length > 0) out.todayNights += 1
      for (const c of cards) if (!(c.type in out.today)) out.today[c.type] = Math.round((T - from) / DAY)
    }
    return out
  })
}

if (import.meta.main) {
  const arg = (k: string, dflt: string): string => { const i = Deno.args.indexOf(k); return i >= 0 ? Deno.args[i + 1] : dflt }
  const sum = Deno.args.indexOf('--sum')
  if (sum >= 0) {
    const runs = Deno.args.slice(sum + 1).flatMap((f) => JSON.parse(Deno.readTextFileSync(f)) as CorpusRun[])
    const row = (name: string, mine: CorpusRun[]): void => {
      const pct = (f: (r: CorpusRun) => boolean): string => `${Math.round((100 * mine.filter(f).length) / mine.length)}%`
      const eve = mine.reduce((a, r) => a + r.evenings, 0)
      const tally = (get: (r: CorpusRun) => Record<string, number>): string => {
        const m = new Map<string, number>()
        for (const r of mine) for (const k of Object.keys(get(r))) m.set(k, (m.get(k) ?? 0) + 1)
        return [...m].sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${Math.round((100 * v) / mine.length)}`).join(', ')
      }
      console.log(name.padEnd(34), String(mine.length).padStart(4), pct((r) => Object.keys(r.clues).some((k) => POINTS.has(k.split(':')[1]))).padStart(6), `${Math.round((100 * mine.reduce((a, r) => a + r.clueNights, 0)) / eve)}%`.padStart(6), pct((r) => Object.keys(r.today).length > 0).padStart(6), `${Math.round((100 * mine.reduce((a, r) => a + r.todayNights, 0)) / eve)}%`.padStart(6), ' ', tally((r) => r.clues), '|', tally((r) => r.today))
    }
    console.log('pet'.padEnd(34), 'n'.padStart(4), 'clue'.padStart(6), 'nights'.padStart(6), 'today'.padStart(6), 'nights'.padStart(6), '  which clues | which of today\'s pattern cards')
    const ids = [...new Set(runs.map((r) => `${r.id}${runs.some((x) => x.id === r.id && x.pet !== r.pet) ? ` ${r.pet}` : ''}`))]
    for (const id of ids) row(id, runs.filter((r) => id === r.id || id === `${r.id} ${r.pet}`))
    row('ALL NULL PETS', runs.filter((r) => r.id.startsWith('null-')))
  } else {
    const seeds = Number(arg('--seeds', '20'))
    const from = Number(arg('--from', '1'))
    const step = Number(arg('--step', '7'))
    const [part, of] = arg('--part', '1/1').split('/').map(Number)
    const only = arg('--only', '')
    const out: CorpusRun[] = []
    let job = 0
    for (let i = 0; i < TRAJECTORY_CORPUS.length; i += 1) {
      if (only && !TRAJECTORY_CORPUS[i].id.startsWith(only)) continue
      for (let s = from; s < from + seeds; s += 1) { if (job % of === part - 1) out.push(...runScenario(i, s, step)); job += 1 }
    }
    Deno.writeTextFileSync(arg('--out', '/dev/stdout'), JSON.stringify(out))
  }
}
