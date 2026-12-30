// CUL-3569: a run that could not read the Engines flags forgets nothing the row before it knew of a
// worry that came back.
// Run with: deno test --allow-read=supabase/functions supabase/functions/generate-signal/flagReadMemory.test.ts
//
// A failed flag read answers "every key off, not read" (engineFlags.ts), so the care step does not
// run. Its row dropped the re-raise marker and the lapse list, and a later answer about a visit from
// before the return then read as "your vet knows". Everything here goes through the real pipeline, and
// the record holds no trace of the return, so the row is the only memory of it (the cough and vomit
// pair, or a care history that did not load).
// Proven by mutation: gating `keepsCareMemory` on `en9On` alone, or `replayPair` off, or the failed run's
// own marker (`unreadRunMarkers`) off, each reds several; dropping both halves of the gate reds the
// key-off test; the EN-11 vouch, the null carry on a carried card, handing `unread` on, stopping the
// walk back at 28 days, and `supersededOn` each red their own.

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
const rowOf = (r: Run, atMs: number, flags: EngineFlags = OFF): PriorSignal => JSON.parse(JSON.stringify({ findings: cardsOf(r), generatedAt: new Date(atMs).toISOString(), engineFlags: flags.on }))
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
interface World {
  row: PriorSignal
  acks: AckFact[]
  // The model: whether the worry came back, and whether an answer since then clears it.
  returned: boolean
  answered: boolean
}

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
        next = { ...w, row: rowOf(run, nowMs)}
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

// Adversarial pass 1, B1 and B2: the return itself can begin during a failed read. A dog coughs every
// three days and vomits now and then; the next vomit makes the vomiting chronic too, which brings the
// answered cough back. That return is not replayed for an answer still standing, except by the full run
// after a failed read.
const PAIR_VOMITS = [-20, -16, -12, -9, -6]
const PAIR_START = NOW_MS
const pairDay = (d: number) => PAIR_START + d * DAY
function pairGo(flags: EngineFlags, prior: PriorSignal | null, d: number, acks: AckFact[], turnedOn: number | null, incomplete = false, vomits = PAIR_VOMITS, coughsLoaded = true) {
  const nowMs = pairDay(d)
  const events = [
    ...Array.from({ length: 24 }, (_, i) => ({ type: 'cough', d: -49.2 + i * 3 })),
    ...[...vomits, ...(turnedOn === null ? [] : [turnedOn])].map((x) => ({ type: 'vomit', d: x })),
  ].filter((e) => e.d <= d && (coughsLoaded || e.type !== 'cough'))
  const like = COURSE.symptoms[0]
  const symptoms = events.map((e, i) => ({ ...like, id: `s${i}`, event_type: e.type, occurred_at: new Date(pairDay(e.d)).toISOString() }))
  const read = flags.on.includes('engines_v3_en9')
  return runSignalPipeline({
    rows: { ...COURSE, meals: [], symptoms: symptoms as typeof COURSE.symptoms },
    incompletePulls: incomplete ? ['meals'] : [],
    prior,
    priorReadFailed: false,
    nowMs,
    engineFlags: flags,
    careRecord: read ? { ...EMPTY_CARE_RECORD, acknowledgements: acks } : EMPTY_CARE_RECORD,
    careContextFacts: read ? { ...POPULATED_CARE_CONTEXT_FACTS, lastVisitOn: null, lastContactOn: null, loggedAt: Array.from({ length: 170 }, (_, i) => new Date(nowMs - i * DAY).toISOString()), readSinceIso: new Date(nowMs - 180 * DAY).toISOString() } : null,
    weightFacts: null,
  })
}
const coughOf = (r: Run) => cardsOf(r).find((e) => e.finding.type === 'symptom_chronicity' && e.finding.symptomType === 'cough')!
const coughState = (r: Run) => careStateOf(coughOf(r).finding as never)?.state
const about = (id: string, d: number, createdD: number): AckFact => ({ ...visitAnswer(id, dayKey(pairDay(d)), pairDay(createdD)), sign: 'cough' })

Deno.test('CUL-3569 adversarial B1, B2: a return first seen by a failed read is remembered, and only a later visit clears it', () => {
  const first = about('first', 0, 0.1)
  for (const blinds of [[4], [4, 4.5]]) {
    for (const [answer, expected] of [[about('old', -10, 4.1), 'raised_again'], [about('seen', 3, 4.1), 'with_vet']] as const) {
      let row = rowOf(pairGo(ON, null, 0, [], null), pairDay(0))
      const calm = pairGo(ON, row, 1, [first], null)
      assertStrictEquals(coughState(calm), 'with_vet', 'control: answered, and the vomiting is not chronic yet')
      row = rowOf(calm, pairDay(1))
      for (const d of blinds) {
        const run = pairGo(UNREAD, row, d, [], 3)
        assertEquals([coughOf(run).finding.careCarry, coughOf(run).finding.raisedAgainLatch], [{ lapsed: [], reason: null, unread: true }, { at: new Date(pairDay(3)).toISOString(), on: dayKey(pairDay(3)) }])
        row = rowOf(run, pairDay(d))
      }
      assertStrictEquals(coughState(pairGo(ON, row, 5, [first, answer], 3)), expected, `${blinds.length} failed reads, ${answer.id}`)
    }
  }
})

Deno.test('CUL-3569 adversarial pass 2 B1: the vomiting starting a NEW course brings the cough back too, though the row before held the old one', () => {
  const vomits = [-36, -32, -28, -24, -20, -16, -12]
  const first = about('first', 0, 0.1)
  for (const blinds of [[4.05], [4.05, 4.6]]) {
    let row = rowOf(pairGo(ON, null, 0, [], null, false, vomits), pairDay(0))
    const calm = pairGo(ON, row, 1, [first], null, false, vomits)
    assertEquals([coughState(calm), cardsOf(calm).some((e) => e.finding.type === 'symptom_chronicity' && e.finding.symptomType === 'vomit')], ['with_vet', true], 'control: both on the row')
    row = rowOf(calm, pairDay(1))
    for (const d of blinds) {
      const run = pairGo(UNREAD, row, d, [], 4, false, vomits)
      assertEquals((coughOf(run).finding.raisedAgainLatch as Loose | undefined)?.on, dayKey(pairDay(4)), 'the failed run marks the new course itself')
      row = rowOf(run, pairDay(d))
    }
    assertStrictEquals(coughState(pairGo(ON, row, 5, [first, about('old', -10, 4.1)], 4, false, vomits)), 'raised_again', `${blinds.length} failed reads`)
  }
})

Deno.test('CUL-3569 adversarial pass 2 B2: a return a failed read missed with the vomit is found once the vomit arrives', () => {
  const first = about('first', 0, 0.1)
  let row = rowOf(pairGo(ON, rowOf(pairGo(ON, null, 0, [], null), pairDay(0)), 1, [first], null), pairDay(1))
  for (const d of [4, 4.5]) row = rowOf(pairGo(UNREAD, row, d, [], null, true), pairDay(d))
  // The vomit from day 3 reaches the server only now.
  assertStrictEquals(coughState(pairGo(ON, row, 5, [first, about('old', -10, 4.1)], 3)), 'raised_again')
})

Deno.test('CUL-3569: an ongoing partner marks no return; a later marker is never replaced', () => {
  const vomits = [-28, -24, -20, -16, -12, -9, -6, -2]
  const start = rowOf(pairGo(ON, null, 0, [], null, false, vomits), pairDay(0))
  const ongoing = pairGo(UNREAD, start, 1, [], null, false, vomits)
  assertStrictEquals(cardsOf(ongoing).some((e) => e.finding.type === 'symptom_chronicity' && e.finding.symptomType === 'vomit'), true, 'control: the vomiting is ongoing')
  const plain = coughOf(ongoing).finding
  assertEquals([plain.careCarry, plain.raisedAgainLatch], [{ lapsed: [], reason: null, unread: true }, undefined], 'the vomiting was already ongoing on the row before')
  // The return the partner's log would date (day 3) is earlier than the marker already held (day 3.5).
  const calm = rowOf(pairGo(ON, null, 0, [], null), pairDay(0))
  const held = { raisedAgainAt: new Date(pairDay(3.5)).toISOString(), raisedAgainOn: dayKey(pairDay(3.5)) }
  const later = coughOf(pairGo(UNREAD, withCare(calm, held), 4, [], 3)).finding
  assertEquals(later.raisedAgainLatch, { at: held.raisedAgainAt, on: held.raisedAgainOn })
  // And a row with no care fact for the sign gets no marker from the turn.
  const none = rowOf(pairGo(OFF, null, 0, [], null), pairDay(0))
  const untouched = coughOf(pairGo(UNREAD, none, 4, [], 3)).finding
  assertEquals(['raisedAgainLatch' in untouched, 'careCarry' in untouched], [false, false])
})

Deno.test('CUL-3569: a cough card carried over a failed read that missed the coughs still says it was followed', () => {
  const first = about('first', 0, 0.1)
  let row = rowOf(pairGo(ON, rowOf(pairGo(ON, null, 0, [], null), pairDay(0)), 1, [first], null), pairDay(1), ON)
  const run = pairGo(UNREAD, row, 4, [], 3, true, PAIR_VOMITS, false)
  assertEquals([coughOf(run).finding.careCarry, typeof coughOf(run).finding.carriedFrom], [null, 'string'])
  row = rowOf(run, pairDay(4))
  assertStrictEquals(coughState(pairGo(ON, row, 5, [first, about('old', -10, 4.1)], 3)), 'raised_again')
})

Deno.test('CUL-3569: a return is never made up: with both signs ongoing all along, a failed read adds no "Back since"', () => {
  // Nothing turned after the answer, so an answer about an old visit is a first answer: no marker, and
  // no date in front of the owner that names a return that never happened.
  const vomits = [-28, -24, -20, -16, -12, -9, -6, -2, 2]
  const first = about('first', 0, 0.1)
  for (const middle of [[], [ON]]) {
    let row = rowOf(pairGo(ON, rowOf(pairGo(ON, null, 0, [], null, false, vomits), pairDay(0)), 1, [first], null, false, vomits), pairDay(1), ON)
    for (const flags of middle) row = rowOf(pairGo(flags, row, 2.5, [first], null, true, vomits), pairDay(2.5), ON)
    row = rowOf(pairGo(UNREAD, row, 3, [], null, false, vomits), pairDay(3))
    const cough = coughOf(pairGo(ON, row, 5, [first, about('old', -10, 4.1)], null, false, vomits))
    assertEquals([/Back|back/.test(cough.text), (cough.finding.careState as Loose).raisedAgainAt], [false, undefined])
  }
})

Deno.test('CUL-3569: the return is dated on the day the other sign turned, however old the answer', () => {
  // Answered 40 days ago; the vomiting turned chronic on day 3 (three weeks from its first log).
  const first = about('first', -40, -40)
  const before = pairGo(ON, null, 1, [], null)
  const row = withCare(rowOf(before, pairDay(1), ON), { state: 'with_vet', ackId: 'first' })
  const failed = rowOf(pairGo(UNREAD, row, 8, [], 3), pairDay(8))
  const cough = coughOf(pairGo(ON, failed, 9, [first, about('old', -10, 8.1)], 3))
  const care = cough.finding.careState as Loose
  assertEquals([care.state, care.raisedAgainOn], ['raised_again', dayKey(pairDay(3))])
  assertStrictEquals(/^Back since Sep 13\./.test(cough.text), true, cough.text)
})

Deno.test('CUL-3569: an answer a trial was covering when the other sign turned comes back when the trial ends, not before', () => {
  const first = about('first', 0, 0.1)
  const trial: AckFact = { ...about('trial', 1, 1.1), source: 'vet_started_trial', visit: null, trial: { startedOn: dayKey(pairDay(1)), endedOn: dayKey(pairDay(5)), initialTargetDays: 56 } }
  const row = rowOf(pairGo(ON, rowOf(pairGo(ON, null, 0, [], null), pairDay(0)), 1, [first], null), pairDay(1), ON)
  const failed = rowOf(pairGo(UNREAD, row, 8, [], 3), pairDay(8))
  const care = coughOf(pairGo(ON, failed, 9, [first, trial], 3)).finding.careState as Loose
  assertStrictEquals(care.raisedAgainOn, dayKey(pairDay(6)))
})

Deno.test('CUL-3569: a card carried beside one this run vouched for does not take the vouch back', () => {
  // Loose stools, so no pair: the ongoing card is found again and the getting-worse one is carried.
  const rows = { ...COURSE, symptoms: COURSE.symptoms.map((e) => ({ ...e, event_type: 'diarrhea' })) } as SignalRows
  const found = rowOf(go({ rows, flags: OFF, prior: null }), NOW_MS - HOUR)
  const worse = { rank: 9, text: 'x', finding: { type: 'symptom_worsening', priorityClass: 'safety', symptomType: 'diarrhea', currentCount: 6, priorCount: 2, currentDays: 5, priorDays: 2, trigger: 'more_episodes', tier: 'standard', windowDays: 7 } }
  const prior = withCare({ ...found, findings: [...(found.findings as unknown[]), worse] }, {})
  const cards = concernsOf(go({ rows, flags: UNREAD, prior, incomplete: true }))
  assertEquals(cards.map((e) => [e.finding.type, e.finding.careCarry]), [['symptom_chronicity', { lapsed: [], reason: null, unread: true }], ['symptom_worsening', undefined]])
})

Deno.test('CUL-3569: a failed run dates the return by the log the other sign turned on, so a visit between that and its newest log clears it', () => {
  const vomits = [...PAIR_VOMITS, 3, 6, 9]
  const first = about('first', 0, 0.1)
  const row = rowOf(pairGo(ON, rowOf(pairGo(ON, null, 0, [], null, false, vomits), pairDay(0)), 1, [first], null, false, vomits), pairDay(1), ON)
  const failed = pairGo(UNREAD, row, 10, [], null, false, vomits)
  assertStrictEquals((coughOf(failed).finding.raisedAgainLatch as Loose).on, dayKey(pairDay(3)))
  const after = (visit: AckFact) => coughState(pairGo(ON, rowOf(failed, pairDay(10)), 11, [first, visit], null, false, vomits))
  assertEquals([after(about('seen', 5, 10.1)), after(about('old', -10, 10.1))], ['with_vet', 'raised_again'])
})

// The second look's four histories, each beside the same one with every flag read answering.
const EVERY_THIRD_FROM_3 = Array.from({ length: 16 }, (_, i) => 3 + i * 3)
for (const [name, vomits, steps] of [
  ['the vomiting stops being ongoing before the next full run', [...PAIR_VOMITS, 3], [[16, 'un'], [16.1, 'old'], [18, 'full']]],
  ['the next full run is a month after the turn', [...PAIR_VOMITS, ...EVERY_THIRD_FROM_3], [[4, 'un'], [4.1, 'old'], [34, 'full'], [40, 'full']]],
  ['a failed read long after a return keeps its day', [...PAIR_VOMITS, ...EVERY_THIRD_FROM_3], [[4, 'full'], [20, 'full'], [44, 'un'], [44.1, 'old'], [45, 'full'], [46, 'full']]],
  ['the failed read came before the turn, with a full run between', [...PAIR_VOMITS, 3], [[2, 'un'], [2.5, 'full'], [4, 'full'], [4.1, 'old'], [5, 'full']]],
] as [string, number[], [number, 'un' | 'full' | 'old'][]][]) {
  Deno.test(`CUL-3569 second look: ${name}`, () => {
    const acks = [about('first', 0, 0.1)]
    const start = rowOf(pairGo(ON, rowOf(pairGo(ON, null, 0, [], null, false, vomits), pairDay(0)), 1, acks, null, false, vomits), pairDay(1), ON)
    let real = start
    let ideal = start
    for (const [d, step] of steps) {
      if (step === 'old') {
        acks.push(about('old', -10, d))
        continue
      }
      const flags = step === 'un' ? UNREAD : ON
      const got = pairGo(flags, real, d, step === 'un' ? [] : acks, null, false, vomits)
      const want = pairGo(ON, ideal, d, acks, null, false, vomits)
      if (step === 'full') {
        assertStrictEquals(coughState(got), coughState(want), `day ${d}`)
        const on = (coughOf(got).finding.careState as Loose).raisedAgainOn
        if (coughState(got) === 'raised_again') assertEquals([dayKey(pairDay(3)), dayKey(pairDay(4))].includes(on as string), true, `day ${d}: dated ${on}`)
      }
      real = rowOf(got, pairDay(d), flags)
      ideal = rowOf(want, pairDay(d), ON)
    }
    assertStrictEquals(coughState(pairGo(ON, real, steps[steps.length - 1][0] + 0.2, acks, null, false, vomits)), 'raised_again')
  })
}

Deno.test('CUL-3569: an incomplete read between two failed ones hands on that the cough was followed', () => {
  const first = about('first', 0, 0.1)
  for (const last of ['failed', 'full'] as const) {
    let row = rowOf(pairGo(ON, rowOf(pairGo(ON, null, 0, [], null), pairDay(0)), 1, [first], null), pairDay(1), ON)
    row = rowOf(pairGo(UNREAD, row, 2, [], null), pairDay(2))
    const partial = pairGo(ON, row, 2.5, [first], null, true)
    assertEquals(coughOf(partial).finding.careCarry, { lapsed: [], reason: null, unread: true })
    row = rowOf(partial, pairDay(2.5), ON)
    // The vomiting turns on day 3, and this run is the first to see it.
    row = last === 'failed' ? rowOf(pairGo(UNREAD, row, 4, [], 3), pairDay(4)) : rowOf(pairGo(ON, row, 4, [first], 3), pairDay(4), ON)
    assertStrictEquals(coughState(pairGo(ON, row, 5, [first, about('old', -10, 4.1)], 3)), 'raised_again', last)
  }
})

// Two histories side by side, four steps in every order and then a full run: `real` is the code, and
// `ideal` had every flag read answer. The code before CUL-3569 is no yardstick: it lapsed every answer
// after a failed read, one about a visit since the return included.
Deno.test('CUL-3569: whatever a failed read is first to see, no full run is quieter than if the flags had been read', () => {
  const PAIR_STEPS = ['turns', 'full', 'flags unread', 'incomplete', 'both', 'old visit', 'visit today'] as const
  const quiet = (r: Run) => ['with_vet', 'recheck_booked', 'visit_booked'].includes(coughState(r) ?? '')
  const seen = { compared: 0, returns: 0, quiet: 0 }
  interface Rows { real: PriorSignal; ideal: PriorSignal }
  const walk = (rows: Rows, acks: AckFact[], turnedOn: number | null, path: string[]) => {
    const last = path.length === 4
    for (const step of last ? ['full'] as const : PAIR_STEPS) {
      const d = 1 + (path.length + 1) * 0.5
      const here = [...path, step]
      if (step === 'turns') {
        if (turnedOn === null) walk(rows, acks, d - 0.1, here)
        continue
      }
      if (step === 'old visit' || step === 'visit today') {
        walk(rows, [...acks, about(`a${path.length}`, step === 'old visit' ? -10 : Math.floor(d), d)], turnedOn, here)
        continue
      }
      const blind = step === 'flags unread' || step === 'both'
      const partial = step === 'incomplete' || step === 'both'
      const go3 = (row: PriorSignal, flags: EngineFlags) => pairGo(flags, row, d, flags === ON ? acks : [], turnedOn, partial)
      const real = go3(rows.real, blind ? UNREAD : ON)
      const ideal = go3(rows.ideal, ON)
      if (!blind && !partial) {
        seen.compared++
        if (coughState(ideal) === 'raised_again') seen.returns++
        if (quiet(real)) seen.quiet++
        assertStrictEquals(quiet(real) && !quiet(ideal), false, `${here.join(' → ')}: quieter than with the flags read`)
      }
      if (last) continue
      const at = pairDay(d)
      const flags = blind ? UNREAD : ON
      walk({ real: rowOf(real, at, flags), ideal: rowOf(ideal, at, ON) }, acks, turnedOn, here)
    }
  }
  const first = about('first', 0, 0.1)
  const start = rowOf(pairGo(ON, rowOf(pairGo(ON, null, 0, [], null), pairDay(0)), 1, [first], null), pairDay(1), ON)
  walk({ real: start, ideal: start }, [first], null, [])
  assertStrictEquals(seen.compared > 1000 && seen.returns > 100 && seen.quiet > 100, true, `the walk met too little: ${JSON.stringify(seen)}`)
})

Deno.test('CUL-3569: a failed flag read keeps both memories; a key read as off keeps neither, as before', () => {
  const prior = withCare(rowOf(go({ flags: OFF, prior: null }), NOW_MS - HOUR), { lapsed: ['x'], reason: 'rate', ...MARKER })
  for (const incomplete of [false, true]) {
    const kept = concernsOf(go({ flags: UNREAD, prior, incomplete }))
    assertStrictEquals(kept.length > 0, true)
    for (const e of kept) {
      assertEquals(e.finding.raisedAgainLatch, { at: MARKER.raisedAgainAt, on: MARKER.raisedAgainOn })
      assertEquals(e.finding.careCarry, { lapsed: ['x'], reason: 'rate', unread: true })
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
    assertEquals([cards[0].finding.careCarry !== null, 'raisedAgainLatch' in cards[0].finding], [vouched, true])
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
