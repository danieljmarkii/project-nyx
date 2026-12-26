// Proof that the clue tier changes no warning.
//
//   deno run --no-lock --allow-read scripts/engine-clues/proveNoWarningChanged.deno.ts --against alone.1.json --seeds 3 --part 1/4
//   ... --break words      (a clue tier that softens a warning)
//   ... --break settings   (a clue tier that turns warnings off through the settings it shares with the live engine)
//
// `signalAlone.deno.ts` has already written what today's Signal says on every one of these evenings, in a process the
// clue tier was never in. Here the clue tier works beside the live Signal, on the same rows, evening after evening.
// The rows it is handed and the live engine's settings are frozen, so a write would throw. Then this evening's Signal
// is compared with the one written alone: every card, every word, the order, the summary line. It also counts any
// clue on a night that asks for a call, and any line of its own the live wording screen would not let onto a warning.
// All of them have to be nought. With --break the check has to fail, and says whether it did.

import * as mealTiming from '../../lib/mealTiming.ts'
import * as weightStory from '../../lib/weightStory.ts'
import * as careState from '../../supabase/functions/generate-signal/careState.ts'
import * as detection from '../../supabase/functions/generate-signal/detection.ts'
import * as phrasing from '../../supabase/functions/generate-signal/phrasing.ts'
import * as pipeline from '../../supabase/functions/generate-signal/pipeline.ts'
import type { SignalPayload } from '../../supabase/functions/generate-signal/pipeline.ts'
import { knownAt } from './clueRecord.ts'
import { readClues } from './clues.ts'
import { shelfFor, withClues, type Shelf, type ShelfMemory } from './clueTier.ts'
import { arg, jobs, print, type Job } from './signalAlone.deno.ts'
import { vetList, type VetList } from './tellTheVet.ts'
import { asksForACall, asksForTheVet, LIVE_FLAGS, signsWarnedOf } from './todaysEngine.ts'

export function freeze<T>(x: T): T {
  if (x && typeof x === 'object' && !Object.isFrozen(x) && (Array.isArray(x) || Object.getPrototypeOf(x) === Object.prototype)) {
    Object.freeze(x)
    for (const v of Object.values(x)) freeze(v)
  }
  return x
}
/** Every setting the live engine reads, wherever it is kept. */
export function freezeSettings(): void {
  for (const m of [detection, careState, pipeline, phrasing, mealTiming, weightStory]) for (const v of Object.values(m)) freeze(v)
  freeze(LIVE_FLAGS)
}

export interface Tally { evenings: number; cards: number; warnings: number; different: number; clueNights: number; clueOnCall: number; soft: number; threw: number }
export const zero = (): Tally => ({ evenings: 0, cards: 0, warnings: 0, different: 0, clueNights: 0, clueOnCall: 0, soft: 0, threw: 0 })

// The live screen, at its strictest: what may be written on a card that is a warning.
const STRICT = { type: 'incident', priorityClass: 'safety' } as unknown as detection.Finding
const words = (s: Shelf, v: VetList | null): string[] => [
  ...(s.first ? [s.first] : []), ...s.dropped,
  ...[...s.clues, ...s.rest].flatMap((c) => [c.title, c.says, c.settle, ...(c.maybe ? [c.maybe] : []), ...(c.test ? [c.test] : []), ...(c.notNow ? [c.notNow] : []), ...(c.score ? [c.score] : [])]),
  ...(v ? [v.title, v.ask, ...(v.first ? [v.first] : []), ...v.lines] : []),
]

/** One pet. `alone` is what the live Signal said on each of these evenings with no clue tier anywhere near it. */
export function compare(job: Job, alone: readonly string[] | undefined, seen: Map<string, number>, sabotage = ''): Tally {
  const out = zero()
  const signal = job.signal()
  let memory: ShelfMemory = {}
  let calledFor: number | null = null
  job.times.forEach((T, i) => {
    const e = signal(T)
    out.evenings += 1
    out.cards += e.cards.length
    out.warnings += e.cards.filter((c) => c.safety).length
    for (const c of e.cards) seen.set(c.type, (seen.get(c.type) ?? 0) + 1)
    try {
      freeze(e.payload)
      const k = knownAt(freeze(job.record(T)), T)
      const call = asksForACall(e.cards)
      const shelf = shelfFor(k, memory, { call, warning: asksForTheVet(e.cards), calledFor })
      memory = shelf.memory
      if (call) calledFor = T
      const list = vetList(k, readClues(k, new Set(Object.keys(memory))), call, signsWarnedOf(e.cards))
      let home = withClues(e.payload, shelf).signal
      if (sabotage === 'words') home = JSON.parse(JSON.stringify(home).replace('worth', 'maybe worth')) as SignalPayload
      if (sabotage === 'settings') (detection.DEFAULT_CONFIG as unknown as { chronicity: { minEpisodes: number } }).chronicity.minEpisodes = 999
      if (print(home) !== alone?.[i]) out.different += 1
      if (shelf.clues.length > 0) out.clueNights += 1
      if (call && shelf.clues.length + shelf.rest.length > 0) out.clueOnCall += 1
      for (const t of words(shelf, list)) if (!phrasing.validatePhrasing(t, STRICT)) { if (out.soft < 3) console.log(`the wording screen refuses: ${t}`); out.soft += 1 }
    } catch (err) {
      if (!(err instanceof TypeError)) throw err
      out.threw += 1
    }
  })
  return out
}

if (import.meta.main) {
  const sabotage = arg('--break')
  if (!detection.DEFAULT_CONFIG.chronicity.minEpisodes) throw new Error('the setting --break settings turns off has moved')
  if (sabotage !== 'settings') freezeSettings()
  const alone = JSON.parse(Deno.readTextFileSync(arg('--against'))) as Record<string, string[]>
  const total = zero()
  const seen = new Map<string, number>()
  let pets = 0
  for (const j of jobs()) {
    pets += 1
    if (!alone[j.id] || alone[j.id].length !== j.times.length) throw new Error(`${j.id}: the other process did not write these evenings`)
    const t = compare(j, alone[j.id], seen, sabotage)
    for (const k of Object.keys(t) as (keyof Tally)[]) total[k] += t[k]
  }
  console.log(JSON.stringify({ pets, ...total, kinds: Object.fromEntries([...seen].sort((a, b) => b[1] - a[1])) }))
  const failed = total.different + total.threw + total.clueOnCall + total.soft > 0
  if (sabotage) console.log(failed ? `caught: --break ${sabotage}` : `NOT CAUGHT: --break ${sabotage}`)
  if (failed !== (sabotage !== '')) Deno.exit(1)
}
