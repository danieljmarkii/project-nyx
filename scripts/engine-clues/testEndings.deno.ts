// How does a medicine card stop saying "it is back, tell your vet"? And how often does a milder card say less than it
// did before, while the sign is still coming? Every made up pet on a medicine, every evening.
//   deno run --no-lock --allow-read --allow-write scripts/engine-clues/testEndings.deno.ts --seeds 10 --from 30001 [--part 1/4] [--out f.json]
//   ... --sum f1.json f2.json ...
// "Still coming" means at least one in the last two weeks. A card that comes down is counted too, not only one that is reworded.

import { type Clue, CLUE_CONFIG, isItWorking, runsOf } from './clues.ts'
import { knownAt } from './clueRecord.ts'
import { dayEnd, makePet, PETS } from './madeUpPets.ts'

interface Out { evenings: number; endings: [string, number][]; quieter: [string, number, string[]][] }
const arg = (k: string, dflt: string): string => { const i = Deno.args.indexOf(k); return i >= 0 ? Deno.args[i + 1] : dflt }
const sum = Deno.args.indexOf('--sum')
const files = sum >= 0 ? Deno.args.slice(sum + 1).map((f) => JSON.parse(Deno.readTextFileSync(f)) as Out) : [run()]
const ends = new Map<string, number>()
const quiet = new Map<string, { n: number; pets: Set<string> }>()
for (const f of files) {
  for (const [why, n] of f.endings) ends.set(why, (ends.get(why) ?? 0) + n)
  for (const [what, n, pets] of f.quieter) { const q = quiet.get(what) ?? { n: 0, pets: new Set<string>() }; q.n += n; for (const p of pets) q.pets.add(p); quiet.set(what, q) }
}
console.log(`"It is back, tell your vet": ${[...ends.values()].reduce((a, b) => a + b, 0)} times it stopped saying so`)
for (const [why, n] of [...ends].sort((a, b) => b[1] - a[1])) console.log(`${String(n).padStart(6)}  ${why}`)
console.log(`\nA card that named the vet, and later says less while the sign is still coming. ${files.reduce((a, f) => a + f.evenings, 0)} evenings with a medicine card`)
for (const [what, q] of [...quiet].sort((a, b) => b[1].n - a[1].n)) console.log(`${String(q.n).padStart(6)} evenings  ${String(q.pets.size).padStart(3)} pets  ${what}`)

function headline(c: Clue): string {
  if (/^(Less|Fewer)/.test(c.title)) return /fewer meals/.test(c.title) ? 'fewer, and fewer meals too' : 'less'
  if (/^No change/.test(c.title)) return 'no change'
  if (/^Too soon/.test(c.title)) return 'too soon to judge'
  return /can't tell yet/.test(c.title) ? "can't tell yet" : 'something else'
}

function run(): Out {
  const seeds = Number(arg('--seeds', '10'))
  const from = Number(arg('--from', '30001'))
  const [part, of] = arg('--part', '1/1').split('/').map(Number)
  const endings = new Map<string, number>()
  const quieter = new Map<string, { n: number; pets: Set<string> }>()
  let evenings = 0
  for (const p of PETS.filter((_, i) => i % of === part - 1)) for (let seed = from; seed < from + seeds; seed += 1) {
    const rec = makePet(p, seed)
    if (rec.doses.length === 0) continue
    const back = new Map<string, string>() // the medicine, and the sign that is back
    const told = new Map<string, { why: string; sign: string }>()
    for (let day = 40; day < p.days; day += 1) {
      const k = knownAt(rec, dayEnd(day))
      const lately = (sign: string): boolean => { const b = k.bouts(sign); return b.length > 0 && k.today - k.day(b[b.length - 1].at) < CLUE_CONFIG.runUpDays }
      const cards = isItWorking(k)
      evenings += cards.length
      for (const [key, sign] of back) {
        const c = cards.find((x) => x.key === key)
        if (c?.facts.why === 'back') continue
        const latest = runsOf(k, key.slice('is_it_working:'.length)).at(-1)
        const why = !lately(sign) ? 'two weeks went by without any'
          : !c ? (latest && k.today - latest.to > CLUE_CONFIG.restDays ? `the card came down, ${CLUE_CONFIG.restDays} days after the course ended` : 'the card came down for another reason')
          : /^Tell your vet/.test(c.settle) ? 'another line that still says to tell the vet'
          : latest?.open && k.today - latest.from + 1 >= CLUE_CONFIG.lookDays[0] ? 'a new course had its four weeks'
          : `"${headline(c)}", with the sign still coming`
        endings.set(why, (endings.get(why) ?? 0) + 1)
        back.delete(key)
      }
      for (const c of cards) {
        const sign = String(c.points.sign)
        if (c.facts.why === 'back') back.set(c.key, sign)
        if (/^(Tell your vet|Ask your vet if)/.test(c.settle)) { told.set(c.key, { why: String(c.facts.why), sign }); continue }
        const was = told.get(c.key)
        if (!was || was.sign !== sign) continue
        if (!lately(sign)) { told.delete(c.key); continue }
        const what = `${was.why} -> ${headline(c)}`
        const q = quieter.get(what) ?? { n: 0, pets: new Set<string>() }
        q.n += 1; q.pets.add(`${p.id}:${seed}`); quieter.set(what, q)
      }
    }
  }
  const out: Out = { evenings, endings: [...endings], quieter: [...quieter].map(([w, q]) => [w, q.n, [...q.pets]]) }
  const file = arg('--out', '')
  if (file) Deno.writeTextFileSync(file, JSON.stringify(out))
  return out
}
