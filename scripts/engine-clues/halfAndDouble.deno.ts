// Halves and doubles every number the clue engine uses, one at a time, and scores it again: does any one of them
// carry the result by itself?
//
//   deno run --no-lock --allow-read --allow-write scripts/engine-clues/halfAndDouble.deno.ts --seeds 6 --from 501 --part 1/4 --out half.1.txt
//
// "right" is the share of pets with something to find that are ever shown a right clue. "wrong on nothing" is the
// share of pets with nothing to find that are ever shown a wrong one. Nyx is not in it.

import { CLUE_CONFIG } from './clues.ts'
import { PETS } from './madeUpPets.ts'
import { runPet } from './testClues.deno.ts'

const arg = (k: string, dflt: string): string => { const i = Deno.args.indexOf(k); return i >= 0 ? Deno.args[i + 1] : dflt }
const seeds = Number(arg('--seeds', '6'))
const from = Number(arg('--from', '501'))
const [part, of] = arg('--part', '1/1').split('/').map(Number)
const SOMETHING = ['dry-food-careful', 'dry-food-ordinary', 'any-meal', 'one-treat', 'scraps-next-day', 'missed-pill', 'off-food-first', 'steroid-works', 'itch-pill-does-nothing', 'antibiotic-loose-stool', 'worse-on-the-drug', 'new-food-run', 'second-kind', 'ratings-stop', 'turns-food-down', 'eating-less']
const NOTHING = ['well-cat', 'sick-cat-no-link', 'sick-cat-ordinary-owner', 'itchy-dog-no-link', 'new-foods-no-link', 'two-day-bug', 'pill-because-he-is-sick', 'given-because-she-sneezes', 'out-at-work', 'grazer']
const config = CLUE_CONFIG as unknown as Record<string, number | number[]>

function share(ids: string[], verdict: 'right' | 'wrong'): number {
  let hits = 0
  for (const id of ids) {
    const p = PETS.find((x) => x.id === id)
    if (!p) throw new Error(`no pet ${id}`)
    for (let s = from; s < from + seeds; s += 1) if (runPet(p, s, 4).shown.some((c) => c.verdict === verdict)) hits += 1
  }
  return Math.round((100 * hits) / (ids.length * seeds))
}

const rows: string[] = []
const score = (name: string): void => {
  rows.push(`${name.padEnd(40)} right ${String(share(SOMETHING, 'right')).padStart(3)}   wrong on nothing ${String(share(NOTHING, 'wrong')).padStart(3)}`)
}
if (part === 1) score('as built')
Object.keys(config).flatMap((k) => [0.5, 2].map((f) => ({ k, f }))).forEach(({ k, f }, i) => {
  if (i % of !== part - 1) return
  const was = config[k]
  // A share that would pass 1 goes halfway to it. A whole number stays whole.
  const by = (x: number): number => (x <= 1 && x * f > 1 ? (1 + x) / 2 : Number.isInteger(x) && x > 1 ? Math.max(1, Math.round(x * f)) : x * f)
  config[k] = Array.isArray(was) ? was.map(by) : by(was)
  score(`${k} ${JSON.stringify(was)} to ${JSON.stringify(config[k])}`)
  config[k] = was
})
const out = arg('--out', '')
if (out) Deno.writeTextFileSync(out, `${rows.join('\n')}\n`)
console.log(rows.join('\n'))
