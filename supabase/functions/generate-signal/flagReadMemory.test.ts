// CUL-3569: a run that could not read the Engines flags forgets nothing the row before it knew of a
// worry that came back.
// Run with: deno test --allow-read=supabase/functions supabase/functions/generate-signal/flagReadMemory.test.ts
//
// A failed flag read answers "every key off, not read" (engineFlags.ts), so the care step does not
// run. Its row dropped the re-raise marker and the lapse list, and a later answer about a visit from
// before the return then read as "your vet knows". Everything here goes through the real pipeline, and
// the record holds no trace of the return, so the row is the only memory of it (the cough and vomit
// pair, or a care history that did not load).
// Proven by mutation: gating `keepsCareMemory` on `en9On` alone reds the model and the row test;
// dropping `en9On` and `readOk` from it reds the key-off test; removing the EN-11 vouch reds its own.

import { assertEquals, assertStrictEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts'
import { runSignalPipeline, templatePayload, type PriorSignal, type SignalRows } from './pipeline.ts'
import { careStateOf, concernSignOf, EMPTY_CARE_RECORD, type AckFact } from './careState.ts'
import type { EngineFlags } from '../_shared/engineFlags.ts'
import { NOW, POPULATED_CARE_CONTEXT_FACTS, SIGNAL_PIPELINE_CORPUS } from '../_shared/engineCorpus/signalPipeline.corpus.ts'

const HOUR = 3_600_000
const DAY = 24 * HOUR
const NOW_MS = Date.parse(NOW)
const ON: EngineFlags = { on: ['engines_v3_en9'], readOk: true }
const OFF: EngineFlags = { on: [], readOk: true }
const UNREAD: EngineFlags = { on: [], readOk: false }

const caseNamed = (start: string) => SIGNAL_PIPELINE_CORPUS.find((c) => c.name.startsWith(start))!
const COURSE = caseNamed('a q2-day vomiting course').rows
const dayKey = (ms: number) => new Date(ms).toISOString().slice(0, 10)

function go(o: { rows?: SignalRows; flags: EngineFlags; prior: PriorSignal | null; nowMs?: number; incomplete?: boolean; acks?: AckFact[] }) {
  // As the shell does: the answers and the logging facts are read only under the key (index.ts 1d, 1e).
  const read = o.flags.on.includes('engines_v3_en9')
  return runSignalPipeline({
    rows: o.rows ?? COURSE,
    incompletePulls: o.incomplete ? ['meals'] : [],
    prior: o.prior,
    priorReadFailed: false,
    nowMs: o.nowMs ?? NOW_MS,
    engineFlags: o.flags,
    careRecord: read ? { ...EMPTY_CARE_RECORD, acknowledgements: o.acks ?? [] } : EMPTY_CARE_RECORD,
    careContextFacts: read ? POPULATED_CARE_CONTEXT_FACTS : null,
    weightFacts: null,
  })
}
type Run = ReturnType<typeof go>
type Loose = Record<string, unknown>
const cardsOf = (r: Run) => templatePayload(r).findings as unknown as { rank: number; text: string; finding: Loose; memory?: unknown }[]
const concernsOf = (r: Run) => cardsOf(r).filter((e) => concernSignOf(e.finding as never) !== null)
/** The row as saved, read back from JSON as the next run reads it. */
const rowOf = (r: Run, atMs: number): PriorSignal => JSON.parse(JSON.stringify({ findings: cardsOf(r), generatedAt: new Date(atMs).toISOString(), engineFlags: [] }))
/** The same row with a care state on each concern. */
const withCare = (row: PriorSignal, over: Loose): PriorSignal => ({
  ...row,
  findings: (row.findings as { finding: Loose }[]).map((e) => concernSignOf(e.finding as never) === null ? e : { ...e, finding: { ...e.finding, careState: { state: 'raised', ackId: null, lapsed: [], ...(e.finding.careState as Loose | undefined), ...over } } }),
})
const bare = (e: { finding: Loose }) => {
  const { raisedAgainLatch: _l, careCarry: _c, askSinceIso: _a, ...rest } = e.finding
  return { ...e, finding: rest }
}
const visitAnswer = (id: string, anchorOn: string, createdMs: number): AckFact => ({
  id, sign: 'vomit', source: 'visit_answer', anchorOn, createdAt: new Date(createdMs).toISOString(), retracts: null, trial: null, course: null,
  visit: { channel: 'in_clinic', deleted: false, visitedOn: anchorOn },
})

// What can happen between two opens: the worry comes back, a full run, a failed flag read, an
// incomplete read, both at once, an answer about a visit 12 days ago, an answer about one today.
const STEPS = ['returns', 'full', 'flags unread', 'incomplete', 'both', 'old visit', 'visit today'] as const
type Step = typeof STEPS[number]
interface World { row: PriorSignal; acks: AckFact[]; /** The model. */ returned: boolean; answered: boolean }

Deno.test('CUL-3569: in every order of steps, a return is never forgotten and never cleared by an older visit', () => {
  let fulls = 0
  let blind = 0
  const quietEnds = { with_vet: 0, raised_again: 0, raised: 0 } as Record<string, number>
  const walk = (w: World, path: Step[]) => {
    if (path.length === 4) return
    for (const step of STEPS) {
      const here = [...path, step]
      const label = here.join(' → ')
      const nowMs = NOW_MS + here.length * HOUR
      let next: World = w
      if (step === 'old visit' || step === 'visit today') {
        const old = step === 'old visit'
        next = {
          ...w,
          acks: [...w.acks, visitAnswer(`a${here.length}`, dayKey(old ? NOW_MS - 12 * DAY : NOW_MS), nowMs)],
          // An answer clears a return only from a visit on or after the day it came back.
          answered: w.answered || !old || !w.returned,
        }
      } else if (step === 'flags unread' || step === 'incomplete' || step === 'both') {
        const opts = { flags: step === 'incomplete' ? ON : UNREAD, nowMs, incomplete: step !== 'flags unread', acks: w.acks }
        const run = go({ ...opts, prior: w.row })
        // The card is the one a run with no row behind it writes: what it carries changes nothing on it.
        if (step === 'flags unread') assertEquals(cardsOf(run).map(bare), cardsOf(go({ ...opts, prior: null })).map(bare), label)
        for (const e of concernsOf(run)) {
          blind++
          assertStrictEquals(careStateOf(e.finding as never), null, label)
          assertStrictEquals(e.finding.raisedAgainLatch !== undefined, w.returned, `${label}: the latch`)
        }
        next = { ...w, row: rowOf(run, nowMs) }
      } else {
        const run = go({ flags: ON, prior: w.row, nowMs, acks: w.acks })
        const expected = w.answered ? 'with_vet' : w.returned && w.acks.length > 0 ? 'raised_again' : 'raised'
        for (const e of concernsOf(run)) {
          fulls++
          quietEnds[expected]++
          assertStrictEquals(careStateOf(e.finding as never)?.state, expected, label)
        }
        const row = rowOf(run, nowMs)
        // The return itself: what the step writes on the evening it finds one.
        next = step === 'full'
          ? { ...w, row }
          : { ...w, returned: true, answered: false, row: withCare(row, { state: 'raised_again', reason: 'pair', raisedAgainAt: new Date(nowMs).toISOString(), raisedAgainOn: dayKey(nowMs) }) }
      }
      walk(next, here)
    }
  }
  walk({ row: rowOf(go({ flags: ON, prior: null }), NOW_MS), acks: [], returned: false, answered: false }, [])
  assertStrictEquals(fulls > 500 && blind > 500, true, `only ${fulls} full and ${blind} blind cards`)
  assertStrictEquals(Object.values(quietEnds).every((n) => n > 50), true, `an outcome was hardly met: ${JSON.stringify(quietEnds)}`)
})

const MARKER = { raisedAgainAt: new Date(NOW_MS - 5 * DAY).toISOString(), raisedAgainOn: dayKey(NOW_MS - 5 * DAY) }

Deno.test('CUL-3569: a failed flag read keeps both memories; a key read as off keeps neither, as before', () => {
  const prior = withCare(rowOf(go({ flags: OFF, prior: null }), NOW_MS - HOUR), { lapsed: ['x'], reason: 'rate', ...MARKER })
  for (const incomplete of [false, true]) {
    const kept = concernsOf(go({ flags: UNREAD, prior, incomplete }))
    assertStrictEquals(kept.length > 0, true)
    for (const e of kept) {
      assertEquals(e.finding.raisedAgainLatch, { at: MARKER.raisedAgainAt, on: MARKER.raisedAgainOn })
      assertEquals(e.finding.careCarry, { lapsed: ['x'], reason: 'rate' })
    }
    for (const e of concernsOf(go({ flags: OFF, prior, incomplete }))) {
      assertEquals(['raisedAgainLatch' in e.finding, 'careCarry' in e.finding], [false, false])
    }
  }
})

Deno.test('CUL-3569: an account whose rows hold no memory gets the row it always got', () => {
  for (const c of SIGNAL_PIPELINE_CORPUS) {
    const nowMs = Date.parse(c.nowIso)
    const prior = rowOf(go({ rows: c.rows, flags: OFF, prior: null, nowMs: nowMs - HOUR }), nowMs - HOUR)
    for (const incomplete of [false, true]) {
      const unread = go({ rows: c.rows, flags: UNREAD, prior, nowMs, incomplete })
      const off = go({ rows: c.rows, flags: OFF, prior, nowMs, incomplete })
      assertEquals([unread.findings, unread.carried], [off.findings, off.carried], c.name)
      assertEquals(cardsOf(unread).map((e) => e.memory), cardsOf(off).map((e) => e.memory), `${c.name}: what a card keeps beside it`)
    }
  }
})

Deno.test('CUL-3569: the carry vouches only for a concern EN-11 holds too; the latch stays either way', () => {
  // Two vomits this week after none: the default config's worsening card, and none under EN-11 (which
  // needs three). Read whole, an EN-11 account's concern would have left, and its answers lapsed.
  const three = caseNamed('three vomits on separate days').rows
  const sorted = [...three.symptoms].sort((a, b) => Date.parse(b.occurred_at) - Date.parse(a.occurred_at))
  const two: SignalRows = { ...three, symptoms: sorted.slice(0, 2) }
  for (const [rows, vouched] of [[three, true], [two, false]] as const) {
    const prior = withCare(rowOf(go({ rows, flags: OFF, prior: null }), NOW_MS - HOUR), { ...MARKER })
    const cards = concernsOf(go({ rows, flags: UNREAD, prior }))
    assertStrictEquals(cards.length, 1)
    assertStrictEquals(concernsOf(go({ rows, flags: { on: ['engines_v3_en11'], readOk: true }, prior })).length, vouched ? 1 : 0)
    assertEquals(['careCarry' in cards[0].finding, 'raisedAgainLatch' in cards[0].finding], [vouched, true])
  }
})

Deno.test('CUL-3569: two builds of one record write the same memory', () => {
  const prior = withCare(rowOf(go({ flags: OFF, prior: null }), NOW_MS - HOUR), { ...MARKER })
  const memory = (r: Run) => concernsOf(r).map((e) => [e.finding.raisedAgainLatch, e.finding.careCarry])
  const first = go({ flags: UNREAD, prior })
  assertEquals(memory(go({ flags: UNREAD, prior, nowMs: NOW_MS + 5_000 })), memory(first))
  // And built again over the row the first one saved, as a dropped build is.
  assertEquals(memory(go({ flags: UNREAD, prior: rowOf(first, NOW_MS), nowMs: NOW_MS + 5_000 })), memory(first))
})
