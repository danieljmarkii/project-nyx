// Does the fair test a clue suggests give the right answer?
//
//   deno run --no-lock --allow-read scripts/engine-clues/testFairTest.deno.ts --seeds 60 --from 20001 [--pet dry-food-ordinary,any-meal] [--delay 60]
//
// The first evening a clue names a food and offers a test, a copy of the pet goes on that test: the food is
// swapped for another one the pet already eats, for the weeks the clue asked for, and nothing else changes. Then
// the log is read the way the clue said it would be: no vomit soon after eating points at the food, one or more
// says it is something else. One left over is no answer. When they stop, the food comes back for as many weeks: if
// they come back too, it is settled. The last column is the same test read the wrong way, by an owner who counts every
// vomit and not only the ones soon after a meal: how often she would still be pointed at the food. `--delay` is the
// longest a made up pet waits between eating and being sick.

import { DAY, MIN, knownAt } from './clueRecord.ts'
import { CLUE_CONFIG, readClues } from './clues.ts'
import { dayEnd, makePet, PETS, type Food, type MadeUpPet } from './madeUpPets.ts'

const arg = (k: string, dflt: string): string => { const i = Deno.args.indexOf(k); return i >= 0 ? Deno.args[i + 1] : dflt }

const delay = Number(arg('--delay', '25'))

/** Quick vomits (someone saw it, within half an hour of a logged meal) typed in between two days. Or all of them. */
function quick(p: MadeUpPet, seed: number, from: number, to: number, every = false): number {
  const k = knownAt(makePet(p, seed, delay), dayEnd(to))
  return k.bouts('vomit').filter((b) => {
    if (every) return k.day(b.at) >= k.today - (to - from) + 1
    if (!b.timed || k.day(b.at) < k.today - (to - from) + 1) return false
    const s = k.sittings.filter((x) => x.start < b.at).pop()
    return s !== undefined && b.at - s.end <= CLUE_CONFIG.soonMinutes * MIN
  }).length
}

if (import.meta.main) {
  const seeds = Number(arg('--seeds', '60'))
  const first = Number(arg('--from', '1'))
  const only = arg('--pet', '').split(',').filter(Boolean)
  console.log('pet'.padEnd(30), 'offered'.padStart(8), 'day'.padStart(4), 'weeks'.padStart(6), 'names'.padStart(6), ' points at the food | no answer | points elsewhere ; back with the food ; points at the food if she counts every vomit')
  for (const p of PETS) {
    if (only.length && !only.includes(p.id)) continue
    let offered = 0
    let isFood = 0
    let unsure = 0
    let settled = 0
    let anyLeft = 0
    const days: number[] = []
    const weeks: number[] = []
    const named = new Map<string, number>()
    for (let s = first; s < first + seeds; s += 1) {
      const rec = makePet(p, s, delay)
      const held = new Set<string>()
      for (let d = 20; d < p.days; d += 2) {
        const clues = readClues(knownAt(rec, dayEnd(d)), held)
        held.clear()
        for (const c of clues) held.add(c.key)
        const c = clues.find((x) => x.test)
        if (!c) continue
        const w = Number(c.facts.testWeeks)
        offered += 1
        days.push(d)
        weeks.push(w)
        named.set(c.points.at, (named.get(c.points.at) ?? 0) + 1)
        const out = (x: Food): boolean => c.points.at === `form:${x.form}` || c.points.at === `food:${x.id}`
        const others = p.feeding(d, Math.random).flatMap((sl) => sl.pick.map(([x]) => x)).filter((x) => !out(x))
        const swap = others.find((x) => x.form !== 'treat') ?? others[0]
        const to = d + 7 * w
        const onTest: MadeUpPet = {
          ...p, days: to + 7 * w + 1,
          feeding: (day, rng) => p.feeding(day, rng).flatMap((sl) => (day <= d || day > to || !sl.pick.some(([x]) => out(x)) ? [sl] : swap ? [{ ...sl, pick: sl.pick.map(([x, q]) => [out(x) ? swap : x, q] as [Food, number]) }] : [])),
        }
        const left = quick(onTest, s, d, to)
        if (quick(onTest, s, d, to, true) > 0) anyLeft += 1
        if (left === 1) unsure += 1
        if (left === 0) {
          isFood += 1
          if (quick(onTest, s, to, to + 7 * w) > 0) settled += 1
        }
        break
      }
    }
    const med = (xs: number[]): string => (xs.length ? String([...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]) : '')
    if (offered > 0) console.log(p.id.padEnd(30), `${Math.round((100 * offered) / seeds)}%`.padStart(8), med(days).padStart(4), med(weeks).padStart(6), String(offered).padStart(6), ` ${Math.round((100 * isFood) / offered)}% | ${Math.round((100 * unsure) / offered)}% | ${Math.round((100 * (offered - isFood - unsure)) / offered)}% ; ${Math.round((100 * settled) / offered)}% ; counting all: ${Math.round((100 * (offered - anyLeft)) / offered)}%   named: ${[...named].map(([k, v]) => `${k} ${v}`).join(', ')}`)
  }
}
