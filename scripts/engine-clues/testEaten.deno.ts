// "Has she eaten since she was sick?" How often is it asked of a pet who has eaten, and how soon of one who has not.
//   deno run --no-lock --allow-read scripts/engine-clues/testEaten.deno.ts --seeds 20 --from 20001 [--part 1/4] [--out f.json]
//   ... --sum f1.json f2.json ...
// Every made up pet eats after being sick, but for the ones with `fasts`. So on all the others the question means a meal
// that was not logged. It is counted by the day with a vomit, looking at 9, at 15 and at midnight on that day and the next.

import { notEatenSince } from './clues.ts'
import { knownAt } from './clueRecord.ts'
import { dayEnd, makePet, PETS } from './madeUpPets.ts'

interface Row { owner: string; pet: string; fast: boolean; vomits: number; asked: number; pets: number; petsAsked: number; first: number[] }
const arg = (k: string, dflt: string): string => { const i = Deno.args.indexOf(k); return i >= 0 ? Deno.args[i + 1] : dflt }
const sum = Deno.args.indexOf('--sum')
const rows: Row[] = []
if (sum >= 0) for (const f of Deno.args.slice(sum + 1)) rows.push(...(JSON.parse(Deno.readTextFileSync(f)) as Row[]))
else {
  const seeds = Number(arg('--seeds', '20'))
  const from = Number(arg('--from', '20001'))
  const [part, of] = arg('--part', '1/1').split('/').map(Number)
  const mine = PETS.filter((p) => p.fasts || p.signs.some((s) => s.type === 'vomit') || (p.effects ?? []).some((e) => e.sign === 'vomit')).filter((_, i) => i % of === part - 1)
  for (const p of mine) {
    const r: Row = { owner: p.owner.name, pet: p.id, fast: p.fasts !== undefined, vomits: 0, asked: 0, pets: 0, petsAsked: 0, first: [] }
    for (let seed = from; seed < from + seeds; seed += 1) {
      const rec = makePet(p, seed)
      const LOOKS = [-15 * 3_600_000, -9 * 3_600_000, 0] // from the end of the day
      const asks = (d: number): boolean => LOOKS.some((ms) => notEatenSince(knownAt(rec, dayEnd(d) + ms)) !== null)
      const hours = (d: number, h: number): number => { const x = Array.from({ length: 24 }, (_, i) => (i + 1) * 3).find((n) => notEatenSince(knownAt(rec, dayEnd(d) - 86_400_000 + (h + n) * 3_600_000)) !== null); return x ?? -1 }
      const sick = [...new Set(rec.signs.filter((s) => s.type === 'vomit').map((s) => Math.floor((s.at - dayEnd(0)) / 86_400_000) + 1))].filter((d) => d >= 20 && d < p.days - 1)
      const fast = new Map((p.fasts ?? []).map((f) => [f.day, f.hour]))
      let any = false
      for (const d of sick) {
        if (fast.has(d)) continue
        r.vomits += 1
        if (asks(d) || asks(d + 1)) { r.asked += 1; any = true }
      }
      r.pets += 1
      if (any) r.petsAsked += 1
      for (const [d, h] of fast) r.first.push(hours(d, h))
    }
    rows.push(r)
  }
  const out = arg('--out', '')
  if (out) Deno.writeTextFileSync(out, JSON.stringify(rows))
}
const pc = (a: number, b: number): string => (b ? `${Math.round((1000 * a) / b) / 10}%` : '-')
console.log('Days with a vomit on a pet who ate after it: how often the question comes up that day or the next')
const owners = [...new Set(rows.map((r) => r.owner))]
for (const o of owners) { const m = rows.filter((r) => r.owner === o); console.log(`  ${o.padEnd(34)} ${pc(m.reduce((a, r) => a + r.asked, 0), m.reduce((a, r) => a + r.vomits, 0)).padStart(6)} of ${m.reduce((a, r) => a + r.vomits, 0)}`) }
console.log(`  ${'all'.padEnd(34)} ${pc(rows.reduce((a, r) => a + r.asked, 0), rows.reduce((a, r) => a + r.vomits, 0)).padStart(6)} of ${rows.reduce((a, r) => a + r.vomits, 0)}; pets ever asked in about six months ${pc(rows.reduce((a, r) => a + r.petsAsked, 0), rows.reduce((a, r) => a + r.pets, 0))}`)
console.log('Pets who did not eat, looked at every three hours: asked within 12 hours, 24, 36, ever')
const none = new Map<string, number[]>()
for (const r of rows.filter((x) => x.fast)) none.set(r.pet, [...(none.get(r.pet) ?? []), ...r.first])
for (const [pet, first] of none) console.log(`  ${pet.padEnd(34)} ${[12, 24, 36, 999].map((n) => pc(first.filter((x) => x > 0 && x <= n).length, first.length).padStart(6)).join('  ')}   of ${first.length}`)
