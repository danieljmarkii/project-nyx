// The clues one real pet would have had, evening by evening, beside what the Signal said.
//
//   deno run --no-lock --allow-read --allow-write scripts/engine-clues/replayClues.deno.ts \
//     --record <private>/q1.json --meals <private>/q2.json --signal <private>/faithful.json --tz America/Chicago --out <private>/clues.json
//
// `--signal` is replaySignal.deno.ts's output: it says which nights asked for a call. The replay is a
// demonstration on one pet. No number in the engine may be changed because of what it prints.
//
// `--answer saw`: the first evening the shelf asks "did you see these come up, or find them?", the owner taps "I saw
// them all" the next morning. `--answer found`: she taps "I found some" and marks each one logged on the same visit as
// a meal as found. With neither, the question stays open. Nobody has asked the real owner, so the answers are what ifs.

import { clueRecordAtT } from './clueFromDump.ts'
import { knownAt, MIN } from './clueRecord.ts'
import { CLUE_CONFIG, readClues } from './clues.ts'
import { shelfFor, type Shelf, type ShelfMemory } from './clueTier.ts'
import { vetList, type VetList } from './tellTheVet.ts'
import { parseDump } from './dumpRows.ts'
import { asksForACall, asksForTheVet, signsWarnedOf } from './todaysEngine.ts'

export interface ClueEvening { day: string; call: boolean; signal: string[]; shelf: Shelf; vet: VetList | null }

if (import.meta.main) {
  const arg = (k: string): string => { const i = Deno.args.indexOf(k); if (i < 0) throw new Error(`missing ${k}`); return Deno.args[i + 1] }
  const read = (p: string) => JSON.parse(Deno.readTextFileSync(p))
  const record = read(arg('--record'))
  record.tz = arg('--tz')
  const dump = parseDump(record, read(arg('--meals')))
  const nights = read(arg('--signal')) as { day: string; at: string; cards: { text: string; safety: boolean; sign?: string | null }[] }[]
  const answer = Deno.args.includes('--answer') ? arg('--answer') : null
  let answered: number | null = null
  let memory: ShelfMemory = {}
  let calledFor: number | null = null
  const out: ClueEvening[] = []
  const seen = new Set<string>()
  let lastVet = ''
  for (const e of nights) {
    const T = Date.parse(e.at)
    const call = asksForACall(e.cards)
    const rec = clueRecordAtT(dump, T)
    if (answered !== null) rec.answers = [{ typed: answered, to: 'seen_or_found' }]
    if (answered !== null && answer === 'found') {
      const near = (s: { at: number; typed: number }): boolean => rec.feeds.some((f) => f.at < s.at && s.typed >= f.typed && s.typed - f.typed <= CLUE_CONFIG.sameVisitMinutes * MIN && s.typed - s.at <= CLUE_CONFIG.sameVisitMinutes * MIN)
      rec.signs = rec.signs.map((s) => (s.type === 'vomit' && s.typed <= (answered ?? 0) && near(s) ? { ...s, timed: false } : s))
    }
    const k = knownAt(rec, T)
    const shelf = shelfFor(k, memory, { call, warning: asksForTheVet(e.cards), calledFor })
    memory = shelf.memory
    if (answer && answered === null && shelf.clues.some((c) => c.points.way === 'seen_or_found')) {
      answered = T + 12 * 3_600_000
      console.log(`\n${e.day}  (asked "did you see these come up, or find them?"; the answer tried here is "${answer}")`)
    }
    if (call) calledFor = T
    const vet = vetList(k, readClues(k, new Set(Object.keys(memory))), call, signsWarnedOf(e.cards))
    out.push({ day: e.day, call, signal: e.cards.map((c) => c.text), shelf, vet })
    for (const [i, c] of [...shelf.clues, ...shelf.rest].entries()) {
      const id = `${c.title}|${c.points.way}|${c.strength}`
      if (seen.has(id)) continue
      seen.add(id)
      console.log(`\n${e.day}  [${c.label}]${i < shelf.clues.length ? '' : ' (behind "more clues")'}  ${c.title}\n   ${c.says}\n   Could also be: ${c.maybe ?? '-'}\n   Settles it: ${c.settle}${c.test ? `\n   Test: ${c.test}` : ''}${c.notNow ? `\n   No food test now: ${c.notNow}` : ''}\n   ${c.score ?? ''} ${JSON.stringify(c.facts)}`)
    }
    for (const d of shelf.dropped) console.log(`\n${e.day}  DROPPED ${d}`)
    if (vet && vet.lines.join('|') !== lastVet && Deno.args.includes('--vet')) console.log(`\n${e.day}  ${vet.title}\n   - ${vet.lines.join('\n   - ')}`)
    lastVet = vet ? vet.lines.join('|') : lastVet
  }
  Deno.writeTextFileSync(arg('--out'), JSON.stringify(out))
  const withClue = out.filter((x) => x.shelf.clues.length > 0).length
  console.log(`\n${out.length} evenings, ${withClue} with a clue on the shelf, ${new Set(out.flatMap((x) => [...x.shelf.clues, ...x.shelf.rest].map((c) => c.key))).size} different clues`)
}
