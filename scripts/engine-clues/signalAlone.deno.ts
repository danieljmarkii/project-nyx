// Today's Signal by itself, evening by evening, with a fingerprint of every one. Half of the proof that the clue
// tier changes no warning; `proveNoWarningChanged.deno.ts` is the other half.
//
//   deno run --no-lock --allow-read --allow-write scripts/engine-clues/signalAlone.deno.ts --seeds 3 --part 1/4 --out alone.1.json
//   ... --record <private>/q1.json --meals <private>/q2.json --tz America/Chicago --from 2026-05-20 --to 2026-12-25 --out alone.json
//
// It runs as its own process and never loads the clue tier, not even by way of another file (a test reads its
// imports). The two share the live engine's settings, so a clue tier that quietly turned a warning off would turn it
// off in both copies if they lived in one process, and the comparison would pass. The first version of the proof did.

import { createHash } from 'node:crypto'
import { NULL_OBSERVER, simulate, TRAJECTORY_CORPUS } from '../../supabase/functions/_shared/engineCorpus/trajectory/index.ts'
import type { SignalPayload } from '../../supabase/functions/generate-signal/pipeline.ts'
import { localToUtc } from '../../supabase/functions/generate-signal/eval/asOf.ts'
import { clueRecordOfCorpus } from './clueFromCorpus.ts'
import { clueRecordAtT } from './clueFromDump.ts'
import { DAY, type ClueRecord } from './clueRecord.ts'
import { parseDump } from './dumpRows.ts'
import { dayEnd, makePet, PETS } from './madeUpPets.ts'
import { makeReplayer, readJson } from './replaySignal.deno.ts'
import { fuller, makeTodaysEngine } from './todaysEngine.ts'

export interface Evening { payload: SignalPayload; cards: { type: string; sign?: string | null; text: string; safety: boolean }[] }
export interface Job { id: string; times: number[]; /** A fresh copy of the live Signal. */ signal: () => (T: number) => Evening; /** What the clue tier reads. */ record: (T: number) => ClueRecord }

export const arg = (k: string, dflt = ''): string => { const i = Deno.args.indexOf(k); return i >= 0 ? Deno.args[i + 1] : dflt }
export const print = (p: SignalPayload): string => createHash('sha256').update(JSON.stringify(p)).digest('hex')

/** Every pet and every evening, in one fixed order, for both processes. */
export function* jobs(): Generator<Job> {
  if (arg('--record')) {
    const d = parseDump(readJson(arg('--record')), readJson(arg('--meals')))
    d.tz = arg('--tz', d.tz)
    const times: number[] = []
    for (let t = Date.parse(`${arg('--from')}T12:00:00Z`); t <= Date.parse(`${arg('--to')}T12:00:00Z`); t += DAY) times.push(localToUtc(new Date(t).toISOString().slice(0, 10), 21, d.tz))
    yield { id: 'record', times, signal: () => makeReplayer(d), record: (T) => clueRecordAtT(d, T) }
    return
  }
  const seeds = Number(arg('--seeds', '3'))
  const step = Number(arg('--step', '7'))
  const [part, of] = arg('--part', '1/1').split('/').map(Number)
  let job = 0
  for (const p of PETS) for (let s = 1; s <= seeds; s += 1) {
    if (job++ % of !== part - 1) continue
    const times: number[] = []
    for (let d = 20; d < p.days; d += step) times.push(dayEnd(d))
    // Every second copy also gets photos, doses, a diet trial and a vet visit, as a real account has.
    const rec = makePet(p, s)
    yield { id: `${p.id}|${s}`, times, signal: () => makeTodaysEngine(rec, s % 2 === 0 ? fuller(rec, s) : undefined), record: () => makePet(p, s) }
  }
  for (const sc of TRAJECTORY_CORPUS) for (let s = 1; s <= seeds; s += 1) {
    if (job++ % of !== part - 1) continue
    const { record } = simulate(sc, s, NULL_OBSERVER)
    for (const pet of record.pets) {
      const rec = clueRecordOfCorpus(record, pet.key)
      const at = [...rec.signs, ...rec.feeds].map((x) => x.at)
      const to = at.reduce((x, y) => Math.max(x, y), -Infinity)
      const times: number[] = []
      for (let T = at.reduce((x, y) => Math.min(x, y), Infinity) + 20 * DAY; T <= to; T += step * DAY) times.push(T)
      yield { id: `${sc.id}|${pet.key}|${s}`, times, signal: () => makeTodaysEngine(rec, s % 2 === 0 ? fuller(rec, s) : undefined), record: () => structuredClone(rec) }
    }
  }
}

if (import.meta.main) {
  const out: Record<string, string[]> = {}
  for (const j of jobs()) {
    const signal = j.signal()
    out[j.id] = j.times.map((T) => print(signal(T).payload))
  }
  Deno.writeTextFileSync(arg('--out'), JSON.stringify(out))
  console.log(JSON.stringify({ pets: Object.keys(out).length, evenings: Object.values(out).reduce((a, x) => a + x.length, 0) }))
}
