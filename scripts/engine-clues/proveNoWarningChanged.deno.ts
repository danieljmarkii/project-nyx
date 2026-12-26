// Proof that the clue tier changes no warning.
//
//   deno run --no-lock --allow-read scripts/engine-clues/proveNoWarningChanged.deno.ts --seeds 3 --part 1/4
//   ... --record <private>/q1.json --meals <private>/q2.json --tz America/Chicago --from 2026-05-20 --to 2026-12-25
//   ... --break         (a clue tier that edits a warning, to show this check can fail)
//
// Two copies of today's Signal run side by side over the same pet, evening after evening. One runs alone. The
// other has the clue tier working beside it on the same rows. Everything the clue tier is handed is frozen, so
// a write would throw. Then the two Signals are compared byte for byte: every card, every word, the order, the
// summary line. It also counts any clue on a night that asks for a call. Both counts have to be nought.

import { NULL_OBSERVER, simulate, TRAJECTORY_CORPUS } from '../../supabase/functions/_shared/engineCorpus/trajectory/index.ts'
import type { SignalPayload } from '../../supabase/functions/generate-signal/pipeline.ts'
import { localToUtc } from '../../supabase/functions/generate-signal/eval/asOf.ts'
import { clueRecordOfCorpus } from './clueFromCorpus.ts'
import { clueRecordAtT } from './clueFromDump.ts'
import { DAY, knownAt, type ClueRecord } from './clueRecord.ts'
import { readClues } from './clues.ts'
import { shelfFor, withClues, type ShelfMemory } from './clueTier.ts'
import { parseDump } from './dumpRows.ts'
import { dayEnd, makePet, PETS } from './madeUpPets.ts'
import { makeReplayer, readJson } from './replaySignal.deno.ts'
import { vetList } from './tellTheVet.ts'
import { asksForACall, asksForTheVet, makeTodaysEngine } from './todaysEngine.ts'

export function freeze<T>(x: T): T {
  if (x && typeof x === 'object' && !Object.isFrozen(x)) {
    Object.freeze(x)
    for (const v of Object.values(x)) freeze(v)
  }
  return x
}

export interface Tally { evenings: number; cards: number; warnings: number; different: number; clueNights: number; clueOnCall: number; threw: number }
export const zero = (): Tally => ({ evenings: 0, cards: 0, warnings: 0, different: 0, clueNights: 0, clueOnCall: 0, threw: 0 })

interface Evening { payload: SignalPayload; cards: { text: string; safety: boolean }[] }

/** One pet. `alone` and `beside` are two separate copies of the live Signal. */
export function compare(times: number[], alone: (T: number) => Evening, beside: (T: number) => Evening, recordAt: (T: number) => ClueRecord, broken = false): Tally {
  const out = zero()
  let memory: ShelfMemory = {}
  let calledFor: number | null = null
  for (const T of times) {
    const a = JSON.stringify(alone(T).payload)
    const e = beside(T)
    out.evenings += 1
    out.cards += e.cards.length
    out.warnings += e.cards.filter((c) => c.safety).length
    try {
      freeze(e.payload)
      const k = knownAt(freeze(recordAt(T)), T)
      const call = asksForACall(e.cards)
      const shelf = shelfFor(k, memory, { call, warning: asksForTheVet(e.cards), calledFor })
      memory = shelf.memory
      if (call) calledFor = T
      vetList(k, readClues(k, new Set(Object.keys(memory))), call)
      if (broken) for (const f of e.payload.findings as { text: string }[]) f.text = f.text.replace('worth', 'maybe worth')
      const home = withClues(e.payload, shelf)
      if (JSON.stringify(home.signal) !== a) out.different += 1
      if (home.shelf.clues.length > 0) out.clueNights += 1
      if (call && home.shelf.clues.length + home.shelf.rest.length > 0) out.clueOnCall += 1
    } catch (err) {
      if (!(err instanceof TypeError)) throw err
      out.threw += 1
    }
  }
  return out
}

if (import.meta.main) {
  const arg = (k: string, dflt = ''): string => { const i = Deno.args.indexOf(k); return i >= 0 ? Deno.args[i + 1] : dflt }
  const broken = Deno.args.includes('--break')
  const total = zero()
  let pets = 0
  const add = (t: Tally): void => { pets += 1; for (const k of Object.keys(t) as (keyof Tally)[]) total[k] += t[k] }
  if (arg('--record')) {
    const d = parseDump(readJson(arg('--record')), readJson(arg('--meals')))
    d.tz = arg('--tz', d.tz)
    const times: number[] = []
    for (let t = Date.parse(`${arg('--from')}T12:00:00Z`); t <= Date.parse(`${arg('--to')}T12:00:00Z`); t += DAY) times.push(localToUtc(new Date(t).toISOString().slice(0, 10), 21, d.tz))
    add(compare(times, makeReplayer(d), makeReplayer(d), (T) => clueRecordAtT(d, T), broken))
  } else {
    const seeds = Number(arg('--seeds', '3'))
    const [part, of] = arg('--part', '1/1').split('/').map(Number)
    let job = 0
    for (const p of PETS) for (let s = 1; s <= seeds; s += 1) {
      if (job++ % of !== part - 1) continue
      const times: number[] = []
      for (let d = 20; d < p.days; d += 7) times.push(dayEnd(d))
      add(compare(times, makeTodaysEngine(makePet(p, s)), makeTodaysEngine(freeze(makePet(p, s))), () => makePet(p, s), broken))
    }
    for (const sc of TRAJECTORY_CORPUS) for (let s = 1; s <= seeds; s += 1) {
      if (job++ % of !== part - 1) continue
      const { record } = simulate(sc, s, NULL_OBSERVER)
      for (const pet of record.pets) {
        const rec = clueRecordOfCorpus(record, pet.key)
        const at = [...rec.signs, ...rec.feeds].map((x) => x.at)
        const from = at.reduce((x, y) => Math.min(x, y), Infinity)
        const to = at.reduce((x, y) => Math.max(x, y), -Infinity)
        const times: number[] = []
        for (let T = from + 20 * DAY; T <= to; T += 7 * DAY) times.push(T)
        add(compare(times, makeTodaysEngine(rec), makeTodaysEngine(freeze(structuredClone(rec))), () => structuredClone(rec), broken))
      }
    }
  }
  console.log(JSON.stringify({ pets, ...total }))
  if (!broken && (total.different > 0 || total.threw > 0 || total.clueOnCall > 0)) Deno.exit(1)
}
