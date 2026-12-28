// Runs the clue engine over made up pets with known answers and counts how it did.
//   deno run --no-lock --allow-read --allow-write scripts/engine-clues/testClues.deno.ts --seeds 100 --from 20001 --part 1/4 --out <file.json>
// Then: ... testClues.deno.ts --sum <file1.json> <file2.json> ...

import { readClues, type Clue } from './clues.ts'
import { knownAt } from './clueRecord.ts'
import { dayEnd, makePet, PETS, type MadeUpPet } from './madeUpPets.ts'

export interface Shown { key: string; kind: string; verdict: 'right' | 'fair' | 'wrong'; day: number; firmDay: number | null; last: number; title: string; /** Its headline leans one way ("more ... around ...") though it says it cannot tell. */ leans: boolean }
/** `nights`: evenings looked at; `since`: those after the answer became true; `wrongNights`: evenings with a
 *  wrong one on the list; `rightNights`: evenings since then with a right one; `tell`: the
 *  first day a clue said a sign had gone up on a medicine and to tell the vet now. That one is counted apart: it is a
 *  true count on any pet, and what matters is how often a pet with nothing behind it brings it up. `back`: the first day
 *  a clue said the sign is back since a medicine ended, which asks for the same call and blames nothing. */
export interface PetRun { pet: string; seed: number; shown: Shown[]; nights: number; since: number; wrongNights: number; rightNights: number; tell: number | null; back: number | null }

const hit = (c: Clue, pats: string[]): boolean => {
  const got = [c.kind, c.points.sign ?? '*', c.points.at, c.points.way]
  return pats.some((p) => p.split('|').every((x, i) => x === '*' || x === got[i]))
}

/** What a headline claims, in the answer key's own words. The engine files several of its medicine cards under "can't
 *  tell", and an owner reads the headline, so the headline is what gets scored.
 *  "It hasn't eased" and "no less on it, and more lately": right where the medicine does nothing or harm, wrong where the
 *  world says it works. On a pet whose key asks for something else they are true and beside the point, so they are open.
 *  "It is back since it ended" says the medicine was holding it down, so it is wrong where the medicine does nothing.
 *  Food left while the vomiting drops is its own claim. The rest keep the engine's own word for it. */
export const claimOf = (c: Clue): string[] => (c.facts.hungry === 1 ? ['leaving_food']
  : c.facts.why === 'no_better' || c.facts.why === 'more_lately' ? ['not_eased', 'same', 'more']
  : c.facts.why === 'more_so_far' || c.facts.why === 'picking_up' ? ['more']
  : c.facts.why === 'back' && c.facts.was === 'fewer' ? ['fewer'] : [c.points.way])
export const NEUTRAL = ['too_soon', 'cannot_tell', 'unweighed', 'seen_or_found', 'not_since'] // the last is a question. testEaten.deno.ts counts how often it is asked of a pet who has eaten
/** The right thing, held back: "table scraps, or the day itself" where it is the scraps. Weaker than the truth and not
 *  against it, so it is open. The other way round, blaming what only goes along with the bad days, stays wrong. */
const heldBack = (p: MadeUpPet, c: Clue): boolean => c.points.way === 'goes_with' && hit({ ...c, points: { ...c.points, way: 'comes_first' } }, [...p.right, ...p.fair])
const worksIn = (p: MadeUpPet, c: Clue): boolean => (p.effects ?? []).some((e) => e.kind === 'drug' && e.times < 1 && e.sign === c.points.sign && c.points.at === `drug:${e.drug}`)
/** "It came before the first dose too, so it may be why it was given" excuses the medicine. Open, unless the medicine is
 *  what does it: then it is the most harmful thing this card can get wrong. */
const excuses = (p: MadeUpPet, c: Clue): boolean => c.facts.why === 'came_first' && hit({ ...c, points: { ...c.points, way: 'more' } }, p.right)

export interface Judged { claim: string; verdict: Shown['verdict']; /** The headline leans one way though the card says it cannot tell. */ leans: boolean }
/** One clue on one evening, against the pet's answer key. */
export function judge(p: MadeUpPet, c: Clue, d: number): Judged {
  const claim = claimOf(c)
  const as = (pats: string[]): boolean => claim.some((way) => hit({ ...c, points: { ...c.points, way: way as Clue['points']['way'] } }, pats))
  // Said before it was true, or about a day she had eaten, it is not the answer.
  const early = (p.notBefore === true && d < p.since) || (p.fasts !== undefined && !p.fasts.some((f) => d >= f.day && d <= f.day + 2))
  const verdict = excuses(p, c) ? 'wrong' : !early && as(p.right) ? 'right' : (!early && as(p.fair)) || NEUTRAL.includes(claim[0]) || (claim[0] === 'not_eased' && !worksIn(p, c)) || heldBack(p, c) ? 'fair' : 'wrong'
  return { claim: claim[0], verdict, leans: claim[0] === 'cannot_tell' && Boolean(c.facts.why) }
}

export function runPet(p: MadeUpPet, seed: number, step = 2, latest = 25): PetRun {
  const rec = makePet(p, seed, latest)
  const held = new Set<string>()
  const shown = new Map<string, Shown>()
  let nights = 0
  let since = 0
  let wrongNights = 0
  let rightNights = 0
  let tell: number | null = null
  let back: number | null = null
  for (let d = 20; d < p.days; d += step) {
    const clues = readClues(knownAt(rec, dayEnd(d)), held)
    held.clear()
    nights += 1
    if (d >= p.since) since += 1
    const tonight = new Set<Shown['verdict']>()
    for (const c of clues) {
      held.add(c.key)
      if (c.kind === 'is_it_working' && c.facts.why === 'back') back ??= d
      else if (c.kind === 'is_it_working' && (c.points.way === 'more' || c.facts.worse === 1)) tell ??= d
      // One clue can change what it points at ("soon after eating", later "soon after dry food"): each is scored.
      const { claim, verdict, leans } = judge(p, c, d)
      const key = `${c.key}|${c.points.at}|${claim}`
      tonight.add(verdict)
      const id = `${key}|${verdict}`
      const s = shown.get(id)
      if (s) {
        s.last = d
        if (c.strength === 'firm' && s.firmDay === null) s.firmDay = d
      } else shown.set(id, { key, kind: c.kind, verdict, day: d, firmDay: c.strength === 'firm' ? d : null, last: d, title: c.title, leans })
    }
    if (tonight.has('wrong')) wrongNights += 1
    if (tonight.has('right') && d >= p.since) rightNights += 1
  }
  return { pet: p.id, seed, shown: [...shown.values()], nights, since, wrongNights, rightNights, tell, back }
}

if (import.meta.main) {
  const arg = (k: string, dflt: string): string => { const i = Deno.args.indexOf(k); return i >= 0 ? Deno.args[i + 1] : dflt }
  const sum = Deno.args.indexOf('--sum')
  if (sum >= 0) {
    const runs = Deno.args.slice(sum + 1).flatMap((f) => JSON.parse(Deno.readTextFileSync(f)) as PetRun[])
    const med = (xs: number[]): string => (xs.length ? String([...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]) : '')
    console.log('pet'.padEnd(30), 'n'.padStart(4), 'right'.padStart(6), 'days'.padStart(5), 'eves'.padStart(5), 'firm'.padStart(5), 'wrong'.padStart(6), 'leans'.padStart(6), 'nights'.padStart(6), 'firmW'.padStart(6), ' fair'.padStart(6), 'tell'.padStart(5), 'days'.padStart(5), ' what was wrong')
    console.log('  eves: share of evenings since the answer became true with the right clue on the list. wrong: pets ever shown a wrong one. leans: shown no wrong one, and a headline that leans one way while the card says it cannot tell. nights: share of evenings with a wrong one.')
    for (const p of PETS) {
      const mine = runs.filter((r) => r.pet === p.id)
      if (!mine.length) continue
      const pct = (f: (r: PetRun) => boolean): string => `${Math.round((100 * mine.filter(f).length) / mine.length)}%`
      const first = mine.flatMap((r) => { const x = r.shown.filter((s) => s.verdict === 'right').map((s) => s.day); return x.length ? [Math.max(0, Math.min(...x) - p.since)] : [] })
      const bad = new Map<string, number>()
      for (const r of mine) for (const k of new Set(r.shown.filter((s) => s.verdict === 'wrong').map((s) => s.kind))) bad.set(k, (bad.get(k) ?? 0) + 1)
      console.log(p.id.padEnd(30), String(mine.length).padStart(4), (p.right.length ? pct((r) => r.shown.some((s) => s.verdict === 'right')) : '-').padStart(6), med(first).padStart(5), (p.right.length ? `${Math.round((100 * mine.reduce((a, r) => a + r.rightNights, 0)) / Math.max(1, mine.reduce((a, r) => a + r.since, 0)))}%` : '-').padStart(5),
        pct((r) => r.shown.some((s) => s.verdict === 'right' && s.firmDay !== null)).padStart(5), pct((r) => r.shown.some((s) => s.verdict === 'wrong')).padStart(6), pct((r) => r.shown.some((s) => s.leans) && !r.shown.some((s) => s.verdict === 'wrong')).padStart(6), `${Math.round((100 * mine.reduce((a, r) => a + r.wrongNights, 0)) / mine.reduce((a, r) => a + r.nights, 0))}%`.padStart(6), pct((r) => r.shown.some((s) => s.verdict === 'wrong' && s.firmDay !== null)).padStart(6),
        pct((r) => r.shown.some((s) => s.verdict === 'fair' && !/(too_soon|cannot_tell|unweighed|seen_or_found|not_eased)$/.test(s.key))).padStart(6),
        pct((r) => r.tell !== null).padStart(5), med(mine.flatMap((r) => (r.tell === null ? [] : [Math.max(0, r.tell - p.since)]))).padStart(5), ' ', [...bad].map(([k, v]) => `${k} ${Math.round((100 * v) / mine.length)}%`).join(', '))
    }
    // By idea. "Found" and "days": pets whose true answer is of that kind. "Shown" and what follows: every clue of that
    // kind on any pet, once each. The mix of made up pets sets those shares, so they compare ideas and are not a promise.
    const IDEAS: Record<string, string[]> = { 'comes right after': ['right_after'], 'the day before': ['day_before'], 'is it working': ['is_it_working'], 'what was new': ['what_was_new'], 'a new kind': ['new_kind'], 'cannot see eating': ['cannot_see_eating'], 'no weight': ['no_weight'], 'all of them': [] }
    const by = new Map(PETS.map((p) => [p.id, p]))
    const quiet = PETS.filter((p) => p.right.length === 0)
    console.log(`\nby idea\n${'idea'.padEnd(20)}${'found in'.padStart(9)}${'pets'.padStart(6)}${'days'.padStart(6)}${'shown'.padStart(8)}${'right'.padStart(7)}${'open'.padStart(6)}${'wrong'.padStart(7)}   wrong ever, pets with nothing to find (${quiet.length} kinds) | wrong or leaning`)
    for (const [idea, kinds] of Object.entries(IDEAS)) {
      const of = (kind: string): boolean => kinds.length === 0 || kinds.includes(kind)
      const able = runs.filter((r) => by.get(r.pet)?.right.some((x) => of(x.split('|')[0])))
      const got = able.flatMap((r) => { const x = r.shown.filter((s) => of(s.kind) && s.verdict === 'right').map((s) => s.day); return x.length ? [Math.max(0, Math.min(...x) - (by.get(r.pet)?.since ?? 0))] : [] })
      const all = runs.flatMap((r) => r.shown.filter((s) => of(s.kind)))
      const pc = (a: number, b: number): string => (b ? `${Math.round((100 * a) / b)}%` : '-')
      const still = runs.filter((r) => by.get(r.pet)?.right.length === 0)
      console.log(idea.padEnd(20) + pc(got.length, able.length).padStart(9) + String(able.length).padStart(6) + med(got).padStart(6) + String(all.length).padStart(8) + pc(all.filter((s) => s.verdict === 'right').length, all.length).padStart(7) + pc(all.filter((s) => s.verdict === 'fair').length, all.length).padStart(6) + pc(all.filter((s) => s.verdict === 'wrong').length, all.length).padStart(7) + `   ${pc(still.filter((r) => r.shown.some((s) => of(s.kind) && s.verdict === 'wrong')).length, still.length)} | ${pc(still.filter((r) => r.shown.some((s) => of(s.kind) && (s.verdict === 'wrong' || s.leans))).length, still.length)}`)
    }
    // "Tell your vet about this now", by what the medicine really does. The days run from the start of the course she
    // was on that evening, and from the day the answer became true when that is later (a medicine that stops working).
    // "Back since it ended" is the same call for another reason, so it has a column of its own: right when the medicine
    // was holding the sign down, and no reason at all when it did nothing.
    const does = (id: string): string => {
      const ways = (by.get(id)?.right ?? []).map((x) => x.split('|')).filter((x) => x[0] === 'is_it_working').map((x) => x[3])
      return ways.some((w) => w === 'more' || w === 'leaving_food') ? 'upsets the pet' : ways.includes('same') ? 'does nothing' : ways.includes('fewer') ? 'works' : (by.get(id)?.right.length ?? 0) === 0 ? 'nothing to find' : ''
    }
    const into = (r: PetRun): number => {
      const p = by.get(r.pet)
      if (r.tell === null || !p) return Infinity
      const tell = r.tell
      const starts = (p.courses ?? []).map((c) => c.from).filter((d) => d <= tell)
      return tell - Math.max(...starts, p.since <= tell ? p.since : 0)
    }
    console.log('\n"tell your vet about this now" about a medicine: pets who were ever told, and by when\n' + 'the medicine'.padEnd(20) + 'pets'.padStart(6) + '2 weeks'.padStart(9) + '4 weeks'.padStart(9) + '8 weeks'.padStart(9) + 'ever'.padStart(7) + '   told it is back since the medicine ended')
    for (const what of ['upsets the pet', 'works', 'does nothing', 'nothing to find']) {
      const mine = runs.filter((r) => does(r.pet) === what)
      const pc = (days: number): string => (mine.length ? `${Math.round((100 * mine.filter((r) => r.tell !== null && into(r) <= days).length) / mine.length)}%` : '-')
      console.log(what.padEnd(20) + String(mine.length).padStart(6) + pc(14).padStart(9) + pc(28).padStart(9) + pc(56).padStart(9) + pc(Infinity).padStart(7) + (mine.length ? `${Math.round((100 * mine.filter((r) => r.back !== null).length) / mine.length)}%` : '-').padStart(8))
    }
  } else {
    const seeds = Number(arg('--seeds', '40'))
    const from = Number(arg('--from', '1')) // the build was tuned on 1 to 60 and 5001 on; report from anywhere else
    const [part, of] = arg('--part', '1/1').split('/').map(Number)
    const only = arg('--pet', '').split(',').filter(Boolean)
    const latest = Number(arg('--delay', '25')) // minutes from the meal to the last of the "soon after" ones
    const out: PetRun[] = []
    for (const p of PETS) {
      if (only.length > 0 && !only.includes(p.id)) continue
      for (let s = from; s < from + seeds; s += 1) if (s % of === part - 1) out.push(runPet(p, s, 2, latest))
    }
    Deno.writeTextFileSync(arg('--out', '/dev/stdout'), JSON.stringify(out))
  }
}
