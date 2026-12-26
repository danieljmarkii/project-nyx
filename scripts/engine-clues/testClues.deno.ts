// Runs the clue engine over made up pets with known answers and counts how it did.
//   deno run --no-lock --allow-read --allow-write scripts/engine-clues/testClues.deno.ts --seeds 100 --from 20001 --part 1/4 --out <file.json>
// Then: ... testClues.deno.ts --sum <file1.json> <file2.json> ...

import { readClues, type Clue } from './clues.ts'
import { knownAt } from './clueRecord.ts'
import { dayEnd, makePet, PETS, type MadeUpPet } from './madeUpPets.ts'

export interface Shown { key: string; kind: string; verdict: 'right' | 'fair' | 'wrong'; day: number; firmDay: number | null; last: number; title: string }
/** `nights`: evenings looked at; `wrongNights` and `rightNights`: evenings with one of those on the list; `tell`: the
 *  first day a clue said a sign had gone up on a medicine and to tell the vet now. That one is counted apart: it is a
 *  true count on any pet, and what matters is how often a pet with nothing behind it brings it up. */
export interface PetRun { pet: string; seed: number; shown: Shown[]; nights: number; wrongNights: number; rightNights: number; tell: number | null }

const hit = (c: Clue, pats: string[]): boolean => {
  const got = [c.kind, c.points.sign ?? '*', c.points.at, c.points.way]
  return pats.some((p) => p.split('|').every((x, i) => x === '*' || x === got[i]))
}

export function runPet(p: MadeUpPet, seed: number, step = 2): PetRun {
  const rec = makePet(p, seed)
  const held = new Set<string>()
  const shown = new Map<string, Shown>()
  let nights = 0
  let wrongNights = 0
  let rightNights = 0
  let tell: number | null = null
  for (let d = 20; d < p.days; d += step) {
    const clues = readClues(knownAt(rec, dayEnd(d)), held)
    held.clear()
    nights += 1
    const tonight = new Set<Shown['verdict']>()
    for (const c of clues) {
      held.add(c.key)
      if (tell === null && c.kind === 'is_it_working' && (c.points.way === 'more' || c.facts.worse === 1)) tell = d
      // One clue can change what it points at ("soon after eating", later "soon after dry food"): each is scored.
      const id = `${c.key}|${c.points.at}|${c.points.way}`
      const verdict = hit(c, p.right) ? 'right' : hit(c, p.fair) || c.points.way === 'too_soon' || c.points.way === 'cannot_tell' || c.points.way === 'unweighed' || c.points.way === 'seen_or_found' ? 'fair' : 'wrong'
      tonight.add(verdict)
      const s = shown.get(id)
      if (s) {
        s.last = d
        if (c.strength === 'firm' && s.firmDay === null) s.firmDay = d
      } else shown.set(id, { key: id, kind: c.kind, verdict, day: d, firmDay: c.strength === 'firm' ? d : null, last: d, title: c.title })
    }
    if (tonight.has('wrong')) wrongNights += 1
    if (tonight.has('right')) rightNights += 1
  }
  return { pet: p.id, seed, shown: [...shown.values()], nights, wrongNights, rightNights, tell }
}

if (import.meta.main) {
  const arg = (k: string, dflt: string): string => { const i = Deno.args.indexOf(k); return i >= 0 ? Deno.args[i + 1] : dflt }
  const sum = Deno.args.indexOf('--sum')
  if (sum >= 0) {
    const runs = Deno.args.slice(sum + 1).flatMap((f) => JSON.parse(Deno.readTextFileSync(f)) as PetRun[])
    const med = (xs: number[]): string => (xs.length ? String([...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]) : '')
    console.log('pet'.padEnd(30), 'n'.padStart(4), 'right'.padStart(6), 'days'.padStart(5), 'firm'.padStart(5), 'wrong'.padStart(6), 'nights'.padStart(6), 'firmW'.padStart(6), ' fair'.padStart(6), 'tell'.padStart(5), 'days'.padStart(5), ' what was wrong (nights: share of evenings with a wrong clue on the list)')
    for (const p of PETS) {
      const mine = runs.filter((r) => r.pet === p.id)
      if (!mine.length) continue
      const pct = (f: (r: PetRun) => boolean): string => `${Math.round((100 * mine.filter(f).length) / mine.length)}%`
      const first = mine.flatMap((r) => { const x = r.shown.filter((s) => s.verdict === 'right').map((s) => s.day); return x.length ? [Math.max(0, Math.min(...x) - p.since)] : [] })
      const bad = new Map<string, number>()
      for (const r of mine) for (const k of new Set(r.shown.filter((s) => s.verdict === 'wrong').map((s) => s.kind))) bad.set(k, (bad.get(k) ?? 0) + 1)
      console.log(p.id.padEnd(30), String(mine.length).padStart(4), (p.right.length ? pct((r) => r.shown.some((s) => s.verdict === 'right')) : '-').padStart(6), med(first).padStart(5),
        pct((r) => r.shown.some((s) => s.verdict === 'right' && s.firmDay !== null)).padStart(5), pct((r) => r.shown.some((s) => s.verdict === 'wrong')).padStart(6), `${Math.round((100 * mine.reduce((a, r) => a + r.wrongNights, 0)) / mine.reduce((a, r) => a + r.nights, 0))}%`.padStart(6), pct((r) => r.shown.some((s) => s.verdict === 'wrong' && s.firmDay !== null)).padStart(6),
        pct((r) => r.shown.some((s) => s.verdict === 'fair' && !/(too_soon|cannot_tell|unweighed|seen_or_found)$/.test(s.key))).padStart(6),
        pct((r) => r.tell !== null).padStart(5), med(mine.flatMap((r) => (r.tell === null ? [] : [Math.max(0, r.tell - p.since)]))).padStart(5), ' ', [...bad].map(([k, v]) => `${k} ${Math.round((100 * v) / mine.length)}%`).join(', '))
    }
    // By idea. "Found" and "days": pets whose true answer is of that kind. "Shown" and what follows: every clue of that
    // kind on any pet, once each. The mix of made up pets sets those shares, so they compare ideas and are not a promise.
    const IDEAS: Record<string, string[]> = { 'comes right after': ['right_after'], 'the day before': ['day_before'], 'is it working': ['is_it_working'], 'what was new': ['what_was_new'], 'a new kind': ['new_kind'], 'cannot see eating': ['cannot_see_eating'], 'no weight': ['no_weight'], 'all of them': [] }
    const by = new Map(PETS.map((p) => [p.id, p]))
    const quiet = PETS.filter((p) => p.right.length === 0)
    console.log(`\nby idea\n${'idea'.padEnd(20)}${'found in'.padStart(9)}${'pets'.padStart(6)}${'days'.padStart(6)}${'shown'.padStart(8)}${'right'.padStart(7)}${'open'.padStart(6)}${'wrong'.padStart(7)}   wrong ever, pets with nothing to find (${quiet.length} kinds)`)
    for (const [idea, kinds] of Object.entries(IDEAS)) {
      const of = (kind: string): boolean => kinds.length === 0 || kinds.includes(kind)
      const able = runs.filter((r) => by.get(r.pet)?.right.some((x) => of(x.split('|')[0])))
      const got = able.flatMap((r) => { const x = r.shown.filter((s) => of(s.kind) && s.verdict === 'right').map((s) => s.day); return x.length ? [Math.max(0, Math.min(...x) - (by.get(r.pet)?.since ?? 0))] : [] })
      const all = runs.flatMap((r) => r.shown.filter((s) => of(s.kind)))
      const pc = (a: number, b: number): string => (b ? `${Math.round((100 * a) / b)}%` : '-')
      const still = runs.filter((r) => by.get(r.pet)?.right.length === 0)
      console.log(idea.padEnd(20) + pc(got.length, able.length).padStart(9) + String(able.length).padStart(6) + med(got).padStart(6) + String(all.length).padStart(8) + pc(all.filter((s) => s.verdict === 'right').length, all.length).padStart(7) + pc(all.filter((s) => s.verdict === 'fair').length, all.length).padStart(6) + pc(all.filter((s) => s.verdict === 'wrong').length, all.length).padStart(7) + `   ${pc(still.filter((r) => r.shown.some((s) => of(s.kind) && s.verdict === 'wrong')).length, still.length)}`)
    }
  } else {
    const seeds = Number(arg('--seeds', '40'))
    const from = Number(arg('--from', '1')) // the build was tuned on 1 to 60 and 5001 on; report from anywhere else
    const [part, of] = arg('--part', '1/1').split('/').map(Number)
    const only = arg('--pet', '')
    const out: PetRun[] = []
    for (const p of PETS) {
      if (only && p.id !== only) continue
      for (let s = from; s < from + seeds; s += 1) if (s % of === part - 1) out.push(runPet(p, s))
    }
    Deno.writeTextFileSync(arg('--out', '/dev/stdout'), JSON.stringify(out))
  }
}
