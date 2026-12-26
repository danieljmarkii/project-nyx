// Today's shipped Signal on the same made up pets, scored against the same answer key.
//
//   deno run --no-lock --allow-read --allow-write scripts/engine-clues/testToday.deno.ts --seeds 40 --from 1 --step 7 --part 1/4 --out <file.json>
//   deno run --no-lock --allow-read scripts/engine-clues/testToday.deno.ts --sum <file1.json> ...
//
// Three things are counted. "Right": a card that points at the thing the answer key names. "Half": one that is
// true of the pet and stops short of it ("soon after eating", when the answer is dry food; or an hour of the
// day, when what brings it up is served at set hours). "Wrong": a card that points at a food, an hour or a meal
// the answer key does not name. Warnings (vomiting on four of eight
// weeks, weight, not eating) say how bad it is and not what is behind it, so they are counted apart and are
// never marked wrong here. "Not eating" is also the answer for a pet who is leaving food, so there it counts as right.

import { dayEnd, makePet, PETS, type MadeUpPet } from './madeUpPets.ts'
import { makeTodaysEngine, type TodaysCard } from './todaysEngine.ts'

export interface TodayRun { pet: string; seed: number; evenings: number; warned: number; call: number; quiet: number; right: Said[]; half: Said[]; wrong: Said[]; kinds: string[] }
interface Said { day: number; type: string; text: string }

/** What today's card points at on evening `d`, in the answer key's own words. Null for a card that only says how much. */
export function pointsAt(c: TodaysCard, p: MadeUpPet, d: number): string[] | null {
  // The live "not eating" warning reads the ratings. Where the key says she is leaving food, that is the finding, from the
  // day it began. (The last review found that it was never credited: on two of the pets it is up in every run.)
  if (c.type === 'intake_decline') return d >= p.since && p.right.some((r) => /\|leaving(_food)?$/.test(r)) ? ['cannot_see_eating|any|eating|leaving'] : null
  if (c.type === 'postprandial_timing') return ['right_after|vomit|any|comes_first']
  if (c.type === 'timeofday_clustering') return ['hour']
  if (c.type === 'empty_stomach_timing' || c.type === 'timing_story') return ['timing']
  if (c.type === 'food_symptom_correlation') {
    // It names a protein. Give it the point for any food or kind of food made of that protein.
    const foods = new Map<string, { id: string; form: string }>()
    for (let d = 0; d < p.days; d += 5) for (const s of p.feeding(d, Math.random)) for (const [f] of s.pick) if (c.proteins.includes(f.protein)) foods.set(f.id, { id: f.id, form: f.form })
    return [...foods.values()].flatMap((f) => [`right_after|${c.sign}|food:${f.id}|comes_first`, `right_after|${c.sign}|form:${f.form}|comes_first`, `day_before|${c.sign}|food:${f.id}|comes_first`, `what_was_new|${c.sign}|food:${f.id}|new_before`])
  }
  return null
}

export const matches = (got: string[], pats: string[]): boolean => got.some((g) => { const x = g.split('|'); return pats.some((p) => { const y = p.split('|'); return y.length === x.length && y.every((v, i) => v === '*' || v === x[i]) }) })

/** Right, half or wrong, for one card that points at something. */
export function verdictOf(p: MadeUpPet, at: string[]): 'right' | 'half' | 'wrong' {
  const byTheClock = (p.effects ?? []).some((e) => e.kind === 'soon' || e.kind === 'hour')
  return matches(at, p.right) ? 'right' : matches(at, p.fair) || (byTheClock && at.every((x) => x === 'hour' || x === 'timing')) ? 'half' : 'wrong'
}

export function runToday(p: MadeUpPet, seed: number, step: number, latest = 25): TodayRun {
  const run = makeTodaysEngine(makePet(p, seed, latest))
  const out: TodayRun = { pet: p.id, seed, evenings: 0, warned: 0, call: 0, quiet: 0, right: [], half: [], wrong: [], kinds: [] }
  const kinds = new Set<string>()
  const said = new Set<string>()
  for (let d = 20; d < p.days; d += step) {
    const e = run(dayEnd(d))
    out.evenings += 1
    if (e.cards.some((c) => c.safety)) out.warned += 1
    if (e.callTonight) out.call += 1
    if (e.cards.length === 0) out.quiet += 1
    for (const c of e.cards) {
      kinds.add(c.type)
      const at = pointsAt(c, p, d)
      if (!at) continue
      const id = `${c.type}:${c.sign}:${c.proteins.join('+')}`
      if (said.has(id)) continue
      said.add(id)
      const row = { day: d, type: c.type, text: c.text }
      out[verdictOf(p, at)].push(row)
    }
  }
  out.kinds = [...kinds]
  return out
}

if (import.meta.main) {
  const arg = (k: string, dflt: string): string => { const i = Deno.args.indexOf(k); return i >= 0 ? Deno.args[i + 1] : dflt }
  const sum = Deno.args.indexOf('--sum')
  if (sum >= 0) {
    const runs = Deno.args.slice(sum + 1).flatMap((f) => JSON.parse(Deno.readTextFileSync(f)) as TodayRun[])
    console.log('pet'.padEnd(30), 'n'.padStart(4), 'right'.padStart(6), 'days'.padStart(5), 'half'.padStart(5), 'days'.padStart(5), 'wrong'.padStart(6), 'warned'.padStart(7), 'call'.padStart(5), ' what was wrong | the kinds of card')
    for (const p of PETS) {
      const mine = runs.filter((r) => r.pet === p.id)
      if (!mine.length) continue
      const pct = (f: (r: TodayRun) => boolean): string => `${Math.round((100 * mine.filter(f).length) / mine.length)}%`
      const med = (f: (r: TodayRun) => Said[]): string => { const x = mine.flatMap((r) => (f(r).length ? [Math.max(0, Math.min(...f(r).map((s) => s.day)) - p.since)] : [])).sort((a, b) => a - b); return String(x[Math.floor(x.length / 2)] ?? '') }
      const bad = new Map<string, number>()
      for (const r of mine) for (const k of new Set(r.wrong.map((s) => s.type))) bad.set(k, (bad.get(k) ?? 0) + 1)
      const kinds = new Map<string, number>()
      for (const r of mine) for (const k of r.kinds) kinds.set(k, (kinds.get(k) ?? 0) + 1)
      const eve = mine.reduce((a, r) => a + r.evenings, 0)
      console.log(p.id.padEnd(30), String(mine.length).padStart(4), pct((r) => r.right.length > 0).padStart(6), med((r) => r.right).padStart(5), pct((r) => r.half.length > 0).padStart(5), med((r) => r.half).padStart(5), pct((r) => r.wrong.length > 0).padStart(6),
        `${Math.round((100 * mine.reduce((a, r) => a + r.warned, 0)) / eve)}%`.padStart(7), `${Math.round((100 * mine.reduce((a, r) => a + r.call, 0)) / eve)}%`.padStart(5), ' ',
        [...bad].map(([k, v]) => `${k} ${Math.round((100 * v) / mine.length)}%`).join(', '), '|', [...kinds].sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${Math.round((100 * v) / mine.length)}`).join(', '))
    }
  } else {
    const seeds = Number(arg('--seeds', '40'))
    const from = Number(arg('--from', '1'))
    const step = Number(arg('--step', '7'))
    const [part, of] = arg('--part', '1/1').split('/').map(Number)
    const only = arg('--pet', '').split(',').filter(Boolean)
    const latest = Number(arg('--delay', '25')) // minutes from the meal to the last of the "soon after" ones
    const out: TodayRun[] = []
    for (const p of PETS) {
      if (only.length > 0 && !only.includes(p.id)) continue
      for (let s = from; s < from + seeds; s += 1) if (s % of === part - 1) out.push(runToday(p, s, step, latest))
    }
    Deno.writeTextFileSync(arg('--out', '/dev/stdout'), JSON.stringify(out))
  }
}
