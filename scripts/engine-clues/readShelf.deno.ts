// Prints Home as an owner would read it, evening by evening: the live Signal's own words, then the clue shelf
// and the vet list under them. A night is printed only when something on it changed.
//
//   deno run --no-lock --allow-read --allow-env scripts/engine-clues/readShelf.deno.ts --pet eating-less --seed 1 --from 100 --to 200 --step 1

import { knownAt } from './clueRecord.ts'
import { readClues } from './clues.ts'
import { shelfFor, type ShelfMemory } from './clueTier.ts'
import { dayEnd, makePet, PETS } from './madeUpPets.ts'
import { vetList } from './tellTheVet.ts'
import { asksForACall, asksForTheVet, makeTodaysEngine, signsWarnedOf } from './todaysEngine.ts'

const arg = (k: string, dflt: string): string => { const i = Deno.args.indexOf(k); return i >= 0 ? Deno.args[i + 1] : dflt }
const p = PETS.find((x) => x.id === arg('--pet', ''))
if (!p) throw new Error('name a pet with --pet')
const rec = makePet(p, Number(arg('--seed', '1')))
const signal = makeTodaysEngine(rec)
let memory: ShelfMemory = {}
let calledFor: number | null = null
let last = ''
for (let d = Number(arg('--from', '20')); d < Math.min(p.days, Number(arg('--to', '999'))); d += Number(arg('--step', '1'))) {
  const T = dayEnd(d)
  const { cards } = signal(T)
  const k = knownAt(rec, T)
  const call = asksForACall(cards)
  const shelf = shelfFor(k, memory, { call, warning: asksForTheVet(cards), calledFor })
  memory = shelf.memory
  if (call) calledFor = T
  const vet = vetList(k, readClues(k, new Set(Object.keys(memory))), call, signsWarnedOf(cards))
  const key = [cards.map((c) => c.type), shelf.clues.map((c) => c.title), shelf.first, shelf.dropped].join('|')
  if (key === last) continue
  last = key
  console.log(`\n═══ day ${d}${call ? '  CALL NIGHT' : ''}`)
  for (const c of cards) console.log(`  ${c.safety ? 'WARNING' : 'card   '} ${c.text}`)
  if (shelf.first) console.log(`  -- ${shelf.first}`)
  for (const c of shelf.clues) console.log(`  [${c.label}] ${c.title}\n      ${c.says}\n      Maybe: ${c.maybe ?? '-'}\n      Next: ${c.settle}${c.test ? `\n      Test: ${c.test}` : ''}${c.notNow ? `\n      Not now: ${c.notNow}` : ''}${c.score ? `\n      ${c.score}` : ''}`)
  if (shelf.rest.length > 0) console.log(`  more: ${shelf.rest.map((c) => c.title).join(' / ')}`)
  for (const x of shelf.dropped) console.log(`  dropped: ${x}`)
  if (vet) console.log(`  VET LIST ${vet.title}${vet.first ? `\n    ${vet.first}` : ''}\n    - ${vet.lines.join('\n    - ')}\n    ${vet.ask}`)
}
