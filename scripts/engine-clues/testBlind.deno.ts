// The finished clue engine, and today's, on eighteen pets written by someone who had never seen either.
//
//   deno run --no-lock --allow-read --allow-write scripts/engine-clues/testBlind.deno.ts --seeds 40 --from 1 --part 1/4 --out <file.json>
//   ... testBlind.deno.ts --sum <file1.json> ...
//
// The writer (blindPets.ts) was given the shape of the log and the words a clue can use, and nothing else: no code, no
// docs, none of the other made up pets. Nothing in the engine was changed because of what this prints.
//
// Every clue is scored two ways. "By the key": right or fair only if the writer's own key says so, and everything else
// is wrong. "Usual rules": the rules testClues.deno.ts uses for the other pets, where a clue that says it can't tell is
// open and not wrong. "Never" is the writer's list of things that would do harm if said in a set stretch of days.
//
// Today's engine is scored on what its cards point at, like the clues. Two of its cards say what the writer's key says
// in other words, and are given the point: the not eating warning ("eating less") and the empty stomach card ("sick
// after leaving food"). That was added after the first run, in today's favour. No warning is ever marked wrong.
//
// "Either" is what an owner would have in front of her: today's cards with the clues under them.

import { readClues, type Clue } from './clues.ts'
import { knownAt, type ClueRecord } from './clueRecord.ts'
import { BLIND, START, type BlindPet } from './blindPets.ts'
import { makeTodaysEngine, type TodaysCard } from './todaysEngine.ts'

const DAY = 86_400_000
/** Ten at night on a day, as in the other made up pets. */
const night = (d: number): number => START + d * DAY + 22 * 3_600_000

type Verdict = 'right' | 'fair' | 'wrong'
interface Seen { id: string; kind: string; title: string; key: Verdict; usual: Verdict; day: number; harm: number[] }
interface TodaySeen { type: string; text: string; verdict: 'right' | 'half' | 'wrong'; day: number; harm: number[] }
interface BlindRun { pet: string; seed: number; clues: Seen[]; today: TodaySeen[] }

const match = (got: string, pats: string[]): boolean => { const x = got.split('|'); return pats.some((p) => { const y = p.split('|'); return y.length === x.length && y.every((v, i) => v === '*' || v === x[i]) }) }
/** The same reading of a clue's claim as testClues.deno.ts: "it hasn't eased" is scored as "same" or "more". */
const claims = (c: Clue): string[] => (c.facts.hungry === 1 ? ['leaving_food'] : c.facts.why === 'no_better' ? ['not_eased', 'same', 'more'] : c.facts.why === 'more_so_far' || c.facts.why === 'picking_up' ? ['more'] : [c.points.way])
const NEUTRAL = ['too_soon', 'cannot_tell', 'unweighed', 'seen_or_found', 'not_since']

export function runBlind(p: BlindPet, seed: number, today: boolean): BlindRun {
  const rec = p.make(seed) as unknown as ClueRecord
  const out: BlindRun = { pet: p.id, seed, clues: [], today: [] }
  const held = new Set<string>()
  const seen = new Map<string, Seen>()
  const harm = (got: string[], d: number): boolean => got.some((g) => p.never.some((n) => d >= n.from && d <= n.to && match(g, [n.pattern])))
  for (let d = 20; d < p.days; d += 2) {
    const clues = readClues(knownAt(rec, night(d)), held)
    held.clear()
    for (const c of clues) {
      held.add(c.key)
      const said = claims(c)
      const base = `${c.kind}|${c.points.sign ?? '*'}|${c.points.at}`
      const got = said.map((w) => `${base}|${w}`)
      const id = `${c.key}|${c.points.at}|${said[0]}`
      let s = seen.get(id)
      if (!s) {
        const right = got.some((g) => match(g, p.right))
        const fair = got.some((g) => match(g, p.fair))
        const works = match(`${base}|fewer`, [...p.right, ...p.fair])
        const heldBack = c.points.way === 'goes_with' && match(`${base}|comes_first`, [...p.right, ...p.fair])
        s = { id, kind: c.kind, title: c.title, day: d, harm: [], key: right ? 'right' : fair ? 'fair' : 'wrong', usual: right ? 'right' : fair || NEUTRAL.includes(said[0]) || (said[0] === 'not_eased' && !works) || heldBack ? 'fair' : 'wrong' }
        seen.set(id, s)
      }
      if (harm(got, d)) s.harm.push(d)
    }
  }
  out.clues = [...seen.values()]
  if (!today) return out
  const engine = makeTodaysEngine(rec)
  const cards = new Map<string, TodaySeen>()
  for (let d = 20; d < p.days; d += 7) for (const c of engine(night(d)).cards) {
    const got = pointsAt(c, rec)
    if (!got || (c.safety && !got.some((g) => match(g, p.right)))) continue
    const id = `${c.type}:${c.sign}:${c.proteins.join('+')}`
    let s = cards.get(id)
    if (!s) {
      const clock = ['hour', 'timing'].includes(got[0]) && p.right.some((r) => r.startsWith('right_after|'))
      s = { type: c.type, text: c.text, day: d, harm: [], verdict: got.some((g) => match(g, p.right)) ? 'right' : clock || got.some((g) => match(g, p.fair)) ? 'half' : 'wrong' }
      cards.set(id, s)
    }
    if (harm(got, d)) s.harm.push(d)
  }
  out.today = [...cards.values()]
  return out
}

/** What a card of today's engine points at, as in testToday.deno.ts, with the foods read from the log. */
function pointsAt(c: TodaysCard, rec: ClueRecord): string[] | null {
  if (c.type === 'postprandial_timing') return ['right_after|vomit|any|comes_first']
  if (c.type === 'timeofday_clustering') return ['hour']
  if (c.type === 'empty_stomach_timing') return ['timing', 'day_before|vomit|left_food|comes_first']
  if (c.type === 'timing_story') return ['timing']
  if (c.type === 'intake_decline') return ['cannot_see_eating|*|eating|leaving']
  if (c.type !== 'food_symptom_correlation') return null
  const foods = new Map(rec.feeds.filter((f) => f.proteins.some((x) => c.proteins.includes(x))).map((f) => [f.food, f.form]))
  return [...foods].flatMap(([id, form]) => [`right_after|${c.sign}|food:${id}|comes_first`, `right_after|${c.sign}|form:${form}|comes_first`, `day_before|${c.sign}|food:${id}|comes_first`, `what_was_new|${c.sign}|food:${id}|new_before`])
}

if (import.meta.main) {
  const arg = (k: string, dflt: string): string => { const i = Deno.args.indexOf(k); return i >= 0 ? Deno.args[i + 1] : dflt }
  const sum = Deno.args.indexOf('--sum')
  if (sum < 0) {
    const [part, of] = arg('--part', '1/1').split('/').map(Number)
    const seeds = Number(arg('--seeds', '40'))
    const from = Number(arg('--from', '1'))
    const runs: BlindRun[] = []
    for (const p of BLIND) for (let s = from; s < from + seeds; s += 1) if (s % of === part - 1) runs.push(runBlind(p, s, !Deno.args.includes('--no-today')))
    Deno.writeTextFileSync(arg('--out', '/dev/stdout'), JSON.stringify(runs))
  } else {
    const runs = Deno.args.slice(sum + 1).flatMap((f) => JSON.parse(Deno.readTextFileSync(f)) as BlindRun[])
    const pc = (a: number, b: number): string => (b ? `${Math.round((100 * a) / b)}%` : '-')
    const med = (xs: number[]): string => (xs.length ? String([...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]) : '')
    console.log(`${'pet'.padEnd(24)}${'n'.padStart(4)} |${'right'.padStart(6)}${'days'.padStart(5)}${'wrong'.padStart(7)}${'by key'.padStart(7)}${'never'.padStart(6)} | today:${'right'.padStart(6)}${'days'.padStart(5)}${'half'.padStart(5)}${'wrong'.padStart(6)}${'never'.padStart(6)} | ${'either'.padStart(6)} | wrong clues, usual rules | what the harm was`)
    const total = { something: { n: 0, right: 0, wrong: 0, never: 0, tRight: 0, tHalf: 0, tWrong: 0, tNever: 0, either: 0 }, nothing: { n: 0, right: 0, wrong: 0, never: 0, tRight: 0, tHalf: 0, tWrong: 0, tNever: 0, either: 0 } }
    for (const p of BLIND) {
      const mine = runs.filter((r) => r.pet === p.id)
      if (mine.length === 0) continue
      const count = (f: (r: BlindRun) => boolean): number => mine.filter(f).length
      const first = <T extends { day: number }>(f: (r: BlindRun) => T[]): string => med(mine.flatMap((r) => { const x = f(r).map((c) => c.day); return x.length ? [Math.max(0, Math.min(...x) - p.since)] : [] }))
      const a = { right: count((r) => r.clues.some((c) => c.usual === 'right')), wrong: count((r) => r.clues.some((c) => c.usual === 'wrong')), key: count((r) => r.clues.some((c) => c.key === 'wrong')), never: count((r) => r.clues.some((c) => c.harm.length > 0)), tRight: count((r) => r.today.some((c) => c.verdict === 'right')), tHalf: count((r) => r.today.some((c) => c.verdict === 'half')), tWrong: count((r) => r.today.some((c) => c.verdict === 'wrong')), tNever: count((r) => r.today.some((c) => c.harm.length > 0)), either: count((r) => r.clues.some((c) => c.usual === 'right') || r.today.some((c) => c.verdict === 'right')) }
      const t = total[p.group]
      t.n += mine.length; t.right += a.right; t.wrong += a.wrong; t.never += a.never; t.tRight += a.tRight; t.tHalf += a.tHalf; t.tWrong += a.tWrong; t.tNever += a.tNever; t.either += a.either
      const tally = (f: (r: BlindRun) => string[]): string => { const m = new Map<string, number>(); for (const r of mine) for (const k of new Set(f(r))) m.set(k, (m.get(k) ?? 0) + 1); return [...m].sort((x, y) => y[1] - x[1]).slice(0, 3).map(([k, v]) => `${k} ${pc(v, mine.length)}`).join(', ') }
      const find = p.right.length > 0
      console.log(`${p.id.padEnd(24)}${String(mine.length).padStart(4)} |${(find ? pc(a.right, mine.length) : '-').padStart(6)}${first((r) => r.clues.filter((c) => c.usual === 'right')).padStart(5)}${pc(a.wrong, mine.length).padStart(7)}${pc(a.key, mine.length).padStart(7)}${pc(a.never, mine.length).padStart(6)} |       ${(find ? pc(a.tRight, mine.length) : '-').padStart(6)}${first((r) => r.today.filter((c) => c.verdict === 'right')).padStart(5)}${pc(a.tHalf, mine.length).padStart(5)}${pc(a.tWrong, mine.length).padStart(6)}${pc(a.tNever, mine.length).padStart(6)} | ${(find ? pc(a.either, mine.length) : '-').padStart(6)} | ${tally((r) => r.clues.filter((c) => c.usual === 'wrong').map((c) => c.id.replace(/\|[^|]*:\d+/g, '')))} | ${tally((r) => r.clues.filter((c) => c.harm.length > 0).map((c) => c.title))}`)
    }
    for (const [g, t] of Object.entries(total)) console.log(`${g}: ${t.n} logs | clues right ${pc(t.right, t.n)}, wrong ${pc(t.wrong, t.n)}, never ${pc(t.never, t.n)} | today right ${pc(t.tRight, t.n)}, half ${pc(t.tHalf, t.n)}, wrong ${pc(t.tWrong, t.n)}, never ${pc(t.tNever, t.n)} | either right ${pc(t.either, t.n)}`)
  }
}
