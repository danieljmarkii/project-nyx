// The three pets in the repo's own set (supabase/functions/_shared/engineCorpus/trajectory) whose vomiting has
// something to do with eating, read every evening by both engines. They were written by other sessions, before
// clues existed, and they are hard: two or three vomits a month, and a food that only makes one likelier.
//
//   deno run --no-lock --allow-read --allow-write scripts/engine-clues/testCorpusFoods.deno.ts --part 1/4 --out <file.json>
//   deno run --no-lock --allow-read scripts/engine-clues/testCorpusFoods.deno.ts --sum <file1.json> ...
//
// It prints what each engine ever said, how many of the 40 runs saw it, and the median day it first came up. The
// true answers are in the scenarios themselves: soon after any meal; beef; chicken, half of it inside a "duck" food.

import { NULL_OBSERVER, simulate, TRAJECTORY_CORPUS } from '../../supabase/functions/_shared/engineCorpus/trajectory/index.ts'
import { clueRecordOfCorpus } from './clueFromCorpus.ts'
import { DAY, knownAt } from './clueRecord.ts'
import { readClues } from './clues.ts'
import { makeTodaysEngine } from './todaysEngine.ts'

interface FoodRun { id: string; vomits: number; said: Record<string, number> }

const PETS = ['inj-postprandial', 'inj-protein-reaction-rr3', 'inj-protein-reaction-hidden']
const PATTERN = new Set(['postprandial_timing', 'timeofday_clustering', 'empty_stomach_timing', 'timing_story', 'food_symptom_correlation'])
const BLIND_SPOTS = new Set(['no_weight', 'cannot_see_eating'])

function runOne(id: string, seed: number): FoodRun {
  const { record } = simulate(TRAJECTORY_CORPUS.filter((s) => s.id === id)[0], seed, NULL_OBSERVER)
  const rec = clueRecordOfCorpus(record, record.pets[0].key)
  const today = makeTodaysEngine(rec)
  const times = [...rec.signs, ...rec.feeds].map((x) => x.at)
  const from = times.reduce((a, b) => Math.min(a, b), Infinity)
  const to = times.reduce((a, b) => Math.max(a, b), -Infinity)
  const said: Record<string, number> = {}
  const held = new Set<string>()
  for (let T = from + 20 * DAY; T <= to; T += DAY) {
    const say = (what: string): void => { if (!(what in said)) said[what] = Math.round((T - from) / DAY) }
    const clues = readClues(knownAt(rec, T), held)
    held.clear()
    for (const c of clues) held.add(c.key)
    for (const c of clues) if (!BLIND_SPOTS.has(c.kind)) say(`clue: ${c.title}`)
    for (const c of today(T).cards) if (PATTERN.has(c.type)) say(`today: ${[c.type, ...c.proteins].join(' ')}`)
  }
  return { id, vomits: rec.signs.length, said }
}

const middle = (xs: number[]): number => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]

if (import.meta.main) {
  const sum = Deno.args.indexOf('--sum')
  if (sum >= 0) {
    const runs = Deno.args.slice(sum + 1).flatMap((f) => JSON.parse(Deno.readTextFileSync(f)) as FoodRun[])
    for (const id of PETS) {
      const mine = runs.filter((r) => r.id === id)
      console.log(`\n${id}: ${mine.length} runs, ${middle(mine.map((r) => r.vomits))} vomits logged in half a year (the middle one)`)
      const days = new Map<string, number[]>()
      for (const r of mine) for (const [k, d] of Object.entries(r.said)) days.set(k, [...(days.get(k) ?? []), d])
      for (const [k, d] of [...days].sort((a, b) => b[1].length - a[1].length)) console.log(`  ${String(d.length).padStart(3)}  ${k}, day ${middle(d)}`)
    }
  } else {
    const [part, of] = (Deno.args[Deno.args.indexOf('--part') + 1] ?? '1/1').split('/').map(Number)
    const jobs = PETS.flatMap((id) => Array.from({ length: 40 }, (_, i) => ({ id, seed: 20001 + i }))).filter((_, i) => i % of === part - 1)
    Deno.writeTextFileSync(Deno.args[Deno.args.indexOf('--out') + 1], JSON.stringify(jobs.map((j) => runOne(j.id, j.seed))))
  }
}
