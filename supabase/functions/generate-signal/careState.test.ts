// EN-9's care state (Engines v3 PR-23, CUL-1417): docs/nyx-care-state-requirements.md §3–§4 and
// §4.6's tested-on list, the C1a co-signs (clinical ruling sheet §2.0a), and AC 1, 4–6, 8, 14–19.
// Run with: deno test supabase/functions/generate-signal/careState.test.ts
//
// Every fixture is built the way the shell hands the step its input: symptom events, the
// logging instants (meals every day unless a case says otherwise), and the owner's answers.

import { assert, assertEquals, assertStrictEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts'
import { LANE_SYMPTOM_TYPES, type Finding, type SymptomType } from './detection.ts'
import { careClaimReason } from '../../../lib/careClaimScreens.ts'
import {
  answerStandsOnAnExam,
  binomialUpperTail,
  CARE_STATE_CONFIG,
  careStateOf,
  EMPTY_CARE_RECORD,
  EN9_CARE_STATE_STEP,
  TAKE_BACK_PROBE_CAP,
  PRIOR_ROW_WRITE_CEILING_MS,
  isPossibleRecheckPhantom,
  priorCareCarry,
  rankWatchedLast,
  readPriorCare,
  rateTestFires,
  type AckFact,
  type AckVisitFact,
  type CareRecord,
  type CareStateArgs,
  type CareStateFact,
} from './careState.ts'

const DAY = 86_400_000
const NOW_MS = Date.UTC(2026, 8, 30, 21) // Sep 30, 21:00 UTC
const at = (daysAgo: number, hour = 12) => new Date(Date.UTC(2026, 8, 30 - daysAgo, hour)).toISOString()
const dayOf = (daysAgo: number) => at(daysAgo).slice(0, 10)

function chronicity(sign: SymptomType = 'vomit', tier: 'firm' | 'standard' = 'firm'): Finding {
  return {
    type: 'symptom_chronicity', priorityClass: 'safety', symptomType: sign, episodeCount: 20, spanDays: 80,
    activeWeeks: 10, symptomDays: 20, daysSinceLastEpisode: 1, firstOnsetIso: at(160), tier, windowDays: 56,
    associationalOnly: true,
  } as unknown as Finding
}
const burden = (sign: SymptomType = 'vomit'): Finding =>
  ({ type: 'symptom_burden', priorityClass: 'safety', symptomType: sign, tier: 'today', count: 5 } as unknown as Finding)
const insight = (): Finding => ({ type: 'timeofday_clustering', priorityClass: 'insight', symptomType: 'vomit' } as unknown as Finding)

/** Episodes of `sign` on each listed day-ago (one per day at noon unless repeated). */
const events = (sign: SymptomType, daysAgo: number[], hour = 12) =>
  daysAgo.map((d, i) => ({ id: `${sign}-${i}-${d}`, type: sign, occurredAt: at(d, hour), severity: null, occurredAtConfidence: null }))
const everyNth = (n: number, from: number, to = 0) => {
  const out: number[] = []
  for (let d = from; d >= to; d -= n) out.push(d)
  return out
}
const range = (from: number, to: number) => everyNth(1, from, to)

// A fixture's visit may leave its day out: it is then the answer's own day, so the visit still stands
// unless the test moves it (CUL-2934 A). A test that names `visitedOn` is testing the date.
type VisitIn = Omit<AckVisitFact, 'visitedOn'> & { visitedOn?: string | null }
function ack(over: Omit<Partial<AckFact>, 'visit'> & { daysAgo: number; visit?: VisitIn | null }): AckFact {
  const anchorOn = over.anchorOn ?? dayOf(over.daysAgo)
  const visit = over.visit !== undefined ? over.visit : { channel: 'in_clinic', deleted: false }
  return {
    id: over.id ?? `ack-${over.daysAgo}`,
    sign: over.sign ?? 'vomit',
    source: over.source ?? 'my_vet_knows',
    anchorOn,
    createdAt: over.createdAt ?? at(over.daysAgo, 19),
    retracts: over.retracts ?? null,
    trial: over.trial ?? null,
    course: over.course ?? null,
    // CUL-2841: every fixture's visit is an exam unless the test says otherwise, so each pinned
    // result below is also the differential: with no contact anywhere, nothing moves.
    visit: visit === null ? null : { ...visit, visitedOn: visit.visitedOn !== undefined ? visit.visitedOn : anchorOn },
  }
}

interface Case {
  findings?: Finding[]
  symptoms: ReturnType<typeof events>
  acks?: AckFact[]
  record?: Partial<CareRecord>
  loggedDaysAgo?: number[]
  priorFindings?: unknown
  priorGeneratedAtMs?: number | null
  courses?: CareStateArgs['courses']
  lastVisitOn?: string | null
  lastContactOn?: string | null
  nowMs?: number
  /** CUL-2898: the per-sign rise read. Every fixture here is a steady course unless it says
   *  otherwise, so the default answers as production's `foldedWorsening` would for one: 'not_rising'
   *  inside ④'s lane, 'not_measured' outside it (cough). The step's own default (no read wired) is
   *  the loud one, tested on its own. */
  risingOnSign?: CareStateArgs['risingOnSign'] | null
}

// CUL-1667: an answer is given on a concern card, so a case with no prior row of its own carries
// the row that held its concerns (a neutral care fact each). A missing row beside an answer is the
// lost write, continuity unknown; a case tests it by passing `priorFindings: null` explicitly.
function heldRow(c: Case): unknown {
  return (c.findings ?? [chronicity()]).map((finding, rank) => ({ rank, finding: { ...finding, careState: { state: 'raised', ackId: null, lapsed: [] } } }))
}

const steadyRead = (sign: SymptomType) => LANE_SYMPTOM_TYPES.symptomDelta.includes(sign) ? 'not_rising' as const : 'not_measured' as const

function args(c: Case): CareStateArgs {
  const now = c.nowMs ?? NOW_MS
  const held = !('priorFindings' in c)
  const nowDaysAgo = Math.round((NOW_MS - now) / DAY)
  return {
    record: { ...EMPTY_CARE_RECORD, acknowledgements: c.acks ?? [], ...c.record },
    symptoms: c.symptoms,
    loggedAt: (c.loggedDaysAgo ?? range(175, nowDaysAgo)).map((d) => at(d, 8)),
    readSinceIso: new Date(now - 180 * DAY).toISOString(),
    lastVisitOn: c.lastVisitOn ?? null,
    lastContactOn: c.lastContactOn ?? c.lastVisitOn ?? null,
    courses: c.courses ?? [],
    timezone: 'UTC',
    nowMs: now,
    petName: 'Nyx',
    episodeGapHours: 3,
    recencyDaysFor: () => 14,
    priorFindings: held ? heldRow(c) : c.priorFindings ?? null,
    priorGeneratedAtMs: held && !('priorGeneratedAtMs' in c) ? now - DAY : c.priorGeneratedAtMs ?? null,
    ...(c.risingOnSign === null ? {} : { risingOnSign: c.risingOnSign ?? steadyRead }),
  }
}

function step(c: Case) {
  const findings = (c.findings ?? [chronicity()]).map((finding, rank) => ({ rank, finding }))
  return EN9_CARE_STATE_STEP(findings, args(c))
}
const stateOf = (c: Case, type: Finding['type'] = 'symptom_chronicity', sign: SymptomType = 'vomit'): CareStateFact =>
  careStateOf(step(c).find((r) => r.finding.type === type && (r.finding as { symptomType?: string }).symptomType === sign)!.finding)!

// A stable cat at 2/week across the whole read.
const STABLE = events('vomit', everyNth(3.5, 170).map(Math.round))

// ── The test itself ──

Deno.test('the exact conditional binomial: tails are right, and the test needs both p and the ratio', () => {
  assertStrictEquals(binomialUpperTail(0, 10, 0.5), 1)
  assertStrictEquals(Math.abs(binomialUpperTail(10, 10, 0.5) - 1 / 1024) < 1e-12, true)
  assertStrictEquals(Math.abs(binomialUpperTail(8, 10, 0.5) - 56 / 1024) < 1e-12, true)
  // 8 in 14 logged days against 4 in 28: a quadrupled rate, p ≈ 0.0002.
  assertStrictEquals(rateTestFires(8, 4, 14, 28, CARE_STATE_CONFIG), true)
  // The same rate: never.
  assertStrictEquals(rateTestFires(2, 4, 14, 28, CARE_STATE_CONFIG), false)
  // A big ratio on tiny counts: p too large.
  assertStrictEquals(rateTestFires(1, 0, 14, 28, CARE_STATE_CONFIG), false)
})

// ── §4.6, tested on ──

Deno.test('§4.6 a stable cat at 2/week stays with your vet, and the row asks nothing (AC 4)', () => {
  const s = stateOf({ symptoms: STABLE, acks: [ack({ daysAgo: 40 })] })
  assertStrictEquals(s.state, 'with_vet')
  assert(s.text!.startsWith("Nyx's vomiting, your vet knows. You said on Aug 21 Nyx's vet knows. Since Aug 21, 40 days: "), s.text!)
  assert(/: \d+ episodes, with something logged on 40 of 40\.$/.test(s.text!), s.text!)
  assertStrictEquals(/worth/i.test(s.text!), false, 'a watched row carries no ask')
})

Deno.test('§4.6 a true doubling at full logging comes back, with the compared pair and its ask', () => {
  // 2/week until 21 days ago, then daily-ish (6/week).
  const doubling = events('vomit', [...everyNth(3.5, 170, 22).map(Math.round), ...range(20, 0).filter((d) => d % 7 !== 0)])
  const out = step({ symptoms: doubling, acks: [ack({ daysAgo: 60 })] })
  const s = careStateOf(out[0].finding)!
  assertStrictEquals(s.state, 'raised_again')
  assert(s.text!.startsWith('Back because '), s.text!)
  // PR-35: the back line also travels on its own, so Home never splits the sentence to find it.
  assert(s.backLine && s.backLine.startsWith('Back because ') && s.text!.startsWith(s.backLine), String(s.backLine))
  assert(s.text!.includes('worth booking a vet visit'), 'the lane\'s own ask comes back word for word')
  assert(s.text!.includes('You said on Aug 1 Nyx\'s vet knows.'), 'the earlier answer stays, as a fact')
})

Deno.test('§4.2 the rate arm alone: a rise the dense-day arm cannot see comes back, naming the compared pair', () => {
  // 2/week before; then 6 episodes a week packed into 3 days (two a day, 6 h apart): never
  // 4 of 7 days, so only the count can bring it back.
  const packed = [0, 1, 2].flatMap((w) => [1, 3, 5].map((d) => 21 - w * 7 - d + 7)).filter((d) => d >= 0)
  const sym = [
    ...events('vomit', everyNth(3.5, 170, 22).map(Math.round)),
    ...events('vomit', packed, 6),
    ...events('vomit', packed, 14),
  ]
  const a = args({ symptoms: sym, acks: [ack({ daysAgo: 60 })] })
  const out = EN9_CARE_STATE_STEP([{ rank: 0, finding: chronicity() }], { ...a, config: { ...CARE_STATE_CONFIG, denseDayFloor: 8 } })
  const s = careStateOf(out[0].finding)!
  assertStrictEquals(s.state, 'raised_again')
  assertStrictEquals(s.reason, 'rate')
  assert(s.text!.startsWith('Back because the vomiting is coming more often.'), s.text!)
  assert(/\d+ episodes in the last 2 weeks; 8 in the 4 weeks before Aug 1\./.test(s.text!), s.text!)
})

Deno.test('§4.6 a doubling behind a 50% logging lapse does not count, and the row says so', () => {
  const doubling = events('vomit', [...everyNth(3.5, 170, 22).map(Math.round), ...everyNth(2, 20, 0)])
  const logged = [...range(175, 21), ...everyNth(2, 20, 0)]
  const s = stateOf({ symptoms: doubling, acks: [ack({ daysAgo: 60 })], loggedDaysAgo: logged })
  assertStrictEquals(s.state, 'with_vet')
  assert(s.text!.endsWith('Something logged on 7 of the last 14 days, too few to count from.'), s.text!)
})

Deno.test('§4.6 every other day going to daily comes back (the old ceiling is gone)', () => {
  const sym = events('vomit', [...everyNth(2, 170, 22), ...range(21, 0)])
  assertStrictEquals(stateOf({ symptoms: sym, acks: [ack({ daysAgo: 60 })] }).state, 'raised_again')
})

Deno.test('§4.6 a dog with one-day spikes never comes back on one bad day (AC 5)', () => {
  // Stable 2/week plus one garbage-raid day with four episodes 4 h apart, 10 days ago.
  const spike = [...STABLE, ...[6, 10, 14, 18].map((h, i) => ({ id: `spike-${i}`, type: 'vomit' as const, occurredAt: at(10, h), severity: null, occurredAtConfidence: null }))]
  assertStrictEquals(stateOf({ symptoms: spike, acks: [ack({ daysAgo: 40 })] }).state, 'with_vet')
})

Deno.test('§4.6 a January answer, a stand-down, then a recurrence: born raised (AC 14)', () => {
  // Course 1 from 170 to 100 days ago, a 50-day quiet gap, course 2 from 50 days ago.
  const sym = events('vomit', [...everyNth(3, 170, 100), ...everyNth(3, 50, 0)])
  assertStrictEquals(stateOf({ symptoms: sym, acks: [ack({ daysAgo: 120 })] }).state, 'raised')
  // The same answer given inside the current course stands.
  assertStrictEquals(stateOf({ symptoms: sym, acks: [ack({ daysAgo: 30 })] }).state, 'with_vet')
})

Deno.test('§4.6 a visit answer for a visit before the concern\'s onset is refused (AC 14)', () => {
  const sym = events('vomit', everyNth(3, 60, 0))
  const before = ack({ daysAgo: 5, source: 'visit_answer', anchorOn: dayOf(90) })
  const after = ack({ daysAgo: 5, source: 'visit_answer', anchorOn: dayOf(30) })
  assertStrictEquals(stateOf({ symptoms: sym, acks: [before] }).state, 'raised')
  assertStrictEquals(stateOf({ symptoms: sym, acks: [after] }).state, 'with_vet')
})

Deno.test('§4.6 a trial ending mid-concern, and an extension, end the trial-scoped answer', () => {
  const trialAck = (endedOn: string | null, initialTargetDays: number) =>
    ack({ daysAgo: 20, source: 'vet_started_trial', anchorOn: dayOf(30), trial: { startedOn: dayOf(30), endedOn, initialTargetDays } })
  assertStrictEquals(stateOf({ symptoms: STABLE, acks: [trialAck(null, 56)] }).state, 'with_vet')
  assertStrictEquals(stateOf({ symptoms: STABLE, acks: [trialAck(dayOf(3), 56)] }).state, 'raised')
  // Past the INITIAL target: an extended trial re-asks rather than silently extending.
  assertStrictEquals(stateOf({ symptoms: STABLE, acks: [trialAck(null, 28)] }).state, 'raised')
  // The trial-scoped count starts on the trial's first day, and names the trial.
  const s = stateOf({ symptoms: STABLE, acks: [trialAck(null, 56)] })
  assert(s.text!.includes("You said Nyx's vet started the trial for it. Since Aug 31, 31 days: "), s.text!)
})

Deno.test('a vet-started course lapses at its end, 14 days after its last dose, or 56 days with no target', () => {
  const courseAck = (over: Partial<NonNullable<AckFact['course']>>, daysAgo = 20) =>
    ack({ daysAgo, source: 'vet_started_course', anchorOn: dayOf(30), course: { drugLabel: 'Cerenia', startedOn: dayOf(30), endedOn: null, status: 'active', hasTarget: true, lastDoseAt: at(1), ...over } })
  assertStrictEquals(stateOf({ symptoms: STABLE, acks: [courseAck({})] }).state, 'with_vet')
  assert(stateOf({ symptoms: STABLE, acks: [courseAck({})] }).text!.includes("You said Nyx's vet started Cerenia for it."))
  assertStrictEquals(stateOf({ symptoms: STABLE, acks: [courseAck({ endedOn: dayOf(2) })] }).state, 'raised')
  assertStrictEquals(stateOf({ symptoms: STABLE, acks: [courseAck({ status: 'stopped' })] }).state, 'raised')
  assertStrictEquals(stateOf({ symptoms: STABLE, acks: [courseAck({ lastDoseAt: at(20) })] }).state, 'raised')
  assertStrictEquals(stateOf({ symptoms: STABLE, acks: [courseAck({ hasTarget: false, lastDoseAt: null }, 60)] }).state, 'raised')
  // A drug name that makes a care claim is never printed.
  assert(!stateOf({ symptoms: STABLE, acks: [courseAck({ drugLabel: 'Cerenia (helped last time)' })] }).text!.includes('helped'))
})

Deno.test('a retracted answer is not an answer; the newest live one wins', () => {
  const a = ack({ id: 'a', daysAgo: 30 })
  const undo = ack({ id: 'undo', daysAgo: 10, retracts: 'a' })
  assertStrictEquals(stateOf({ symptoms: STABLE, acks: [a, undo] }).state, 'raised')
  const b = ack({ id: 'b', daysAgo: 5 })
  assertEquals(stateOf({ symptoms: STABLE, acks: [a, undo, b] }).ackId, 'b')
})

Deno.test('CV-10.5 (CUL-2826): a deleted visit\'s "talked about it" stops quieting the concern', () => {
  // The visit answer quiets the concern while its visit stands.
  const answer = ack({ id: 'v', daysAgo: 20, source: 'visit_answer' })
  assertStrictEquals(stateOf({ symptoms: STABLE, acks: [answer] }).state, 'with_vet')
  // The delete writes a retraction row (lib/visitDelete.ts): the concern is raised again.
  const retraction = ack({ id: 'r', daysAgo: 0, source: 'visit_answer', retracts: 'v' })
  assertStrictEquals(stateOf({ symptoms: STABLE, acks: [answer, retraction] }).state, 'raised')
  // And the tombstone alone, before the retraction lands (another phone, a failed push), does the
  // same: the server reads the visit deleted and the answer is no exam answer (CUL-2841).
  const onDeleted = ack({ id: 'v', daysAgo: 20, source: 'visit_answer', visit: { channel: 'in_clinic', deleted: true } })
  assertStrictEquals(stateOf({ symptoms: STABLE, acks: [onDeleted] }).state, 'raised')
  // A booked visit deleted: its booking comes back unlinked and passed, and the answer, retracted,
  // named a deleted visit. Neither the booking nor the answer may quiet it (adversarial pass 1).
  const released = { id: 'b', scheduledAt: at(3, 10), cancelledAt: null, deletedAt: null, possibleRecheckPhantom: false, attendance: 'unlinked' as const }
  const retracted = ack({ id: 'v', daysAgo: 3, source: 'visit_answer', visit: { channel: 'in_clinic', deleted: true } })
  const undo = ack({ id: 'r', daysAgo: 0, source: 'visit_answer', retracts: 'v', visit: { channel: 'in_clinic', deleted: true } })
  assertStrictEquals(stateOf({ symptoms: STABLE, acks: [retracted, undo], record: { appointments: [released] } }).state, 'raised')
})

Deno.test('§4.6 meals logged with symptoms not logged: "something logged", never a bare "logged on" (§4.2)', () => {
  // Vomiting logged until the answer, then none; meals every day.
  const sym = events('vomit', everyNth(3, 170, 15))
  const s = stateOf({ symptoms: sym, acks: [ack({ daysAgo: 14 })] })
  assertStrictEquals(s.state, 'with_vet')
  assert(s.text!.includes('with something logged on 14 of 14'), s.text!)
  assertStrictEquals(/(?<!something )logged on \d+ of \d+/.test(s.text!), false)
})

// ── The reference (§4.2, AC 18) ──

Deno.test('the reference is taken before the anchor when it can be, after it when it cannot, and never slides (AC 18)', () => {
  const pre = stateOf({ symptoms: STABLE, acks: [ack({ daysAgo: 40 })] })
  assertEquals([pre.reference!.beforeAnchor, pre.reference!.loggedDays], [true, 28])
  // Thin logging before the anchor (none for 60 days before it): the first qualifying window after.
  const logged = [...range(175, 101), ...range(40, 0)]
  const post = (now: number) => stateOf({ symptoms: STABLE, acks: [ack({ daysAgo: 45 })], loggedDaysAgo: logged.filter((d) => d >= Math.round((NOW_MS - now) / DAY)), nowMs: now })
  const first = post(NOW_MS)
  assertStrictEquals(first.reference!.beforeAnchor, false)
  const later = post(NOW_MS + 5 * DAY)
  assertEquals(later.reference, first.reference, 'the reference slid')
})

Deno.test('an answer whose reference window has left the read lapses: the cache is never trusted for it (D7)', () => {
  const frozen = { fromDay: 1, toDay: 28, episodes: 900, loggedDays: 28, beforeAnchor: true }
  // A forged reference in the (owner-writable) prior row would silence the rate arm; it is not read.
  const prior = [{ rank: 0, finding: { type: 'symptom_chronicity', symptomType: 'vomit', priorityClass: 'safety', careState: { state: 'with_vet', lapsed: [], ackId: 'old', reference: frozen } } }]
  const old = ack({ id: 'old', daysAgo: 160, anchorOn: dayOf(165) })
  const s = stateOf({ symptoms: events('vomit', everyNth(3, 175, 0)), acks: [old], priorFindings: prior, priorGeneratedAtMs: NOW_MS - DAY })
  assertStrictEquals(s.state, 'raised')
})

// ── The latch (§4.5, AC 15) ──

Deno.test('raised_again latches until an answer dated after it (AC 15)', () => {
  const prior = [{ rank: 0, finding: { type: 'symptom_chronicity', symptomType: 'vomit', priorityClass: 'safety', careState: { state: 'raised_again', lapsed: [], ackId: 'a', reason: 'rate' } } }]
  const a = ack({ id: 'a', daysAgo: 40 })
  // The record is quiet again; the prior said raised_again for this answer: it stays.
  const gen = NOW_MS - DAY
  const s = stateOf({ symptoms: STABLE, acks: [a], priorFindings: prior, priorGeneratedAtMs: gen })
  assertStrictEquals(s.state, 'raised_again')
  assert(s.text!.includes('worth booking a vet visit'))
  // A newer answer (written after the row that said raised_again) clears it.
  assertStrictEquals(stateOf({ symptoms: STABLE, acks: [a, ack({ id: 'b', daysAgo: 0, createdAt: at(0, 13) })], priorFindings: prior, priorGeneratedAtMs: gen }).state, 'with_vet')
  // A watched prior never latches anything.
  const other = [{ rank: 0, finding: { type: 'symptom_chronicity', symptomType: 'vomit', priorityClass: 'safety', careState: { state: 'with_vet', lapsed: [], ackId: 'a' } } }]
  assertStrictEquals(stateOf({ symptoms: STABLE, acks: [a], priorFindings: other, priorGeneratedAtMs: gen }).state, 'with_vet')
})

// ── The latch reads what an answer is ABOUT, and the live set (CUL-1545) ──

const reRaisedRow = (state: string, raisedAgainAt: string | undefined, ackId = 'a') =>
  [{ rank: 0, finding: { type: 'symptom_chronicity', symptomType: 'vomit', priorityClass: 'safety', careState: { state, lapsed: [], ackId, reason: 'rate', ...(raisedAgainAt ? { raisedAgainAt } : {}) } } }]

Deno.test('CUL-1545 F1: an answer written after the re-raise about a visit, trial or course from before it holds the latch', () => {
  const a = ack({ id: 'a', daysAgo: 40 })
  const marker = at(5, 21) // the run that first said "Back because…", five days ago
  const prior = reRaisedRow('raised_again', marker)
  const gen = NOW_MS - DAY
  const oldVisit = ack({ id: 'v', daysAgo: 0, source: 'visit_answer', anchorOn: dayOf(10), createdAt: at(0, 13) })
  const oldTrial = ack({ id: 't', daysAgo: 0, source: 'vet_started_trial', anchorOn: dayOf(8), createdAt: at(0, 13), trial: { startedOn: dayOf(8), endedOn: null, initialTargetDays: 56 } })
  for (const late of [oldVisit, oldTrial]) {
    const s = stateOf({ symptoms: STABLE, acks: [a, late], priorFindings: prior, priorGeneratedAtMs: gen })
    assertStrictEquals(s.state, 'raised_again', `${late.source} anchored before the re-raise`)
    assertStrictEquals(s.raisedAgainAt, marker, 'the held latch keeps its first instant')
  }
  // A visit on the re-raise day or after it, written after it, is an answer: with_vet, the marker kept.
  for (const anchorOn of [dayOf(5), dayOf(2)]) {
    const v = ack({ id: 'v2', daysAgo: 0, source: 'visit_answer', anchorOn, createdAt: at(0, 13) })
    const s = stateOf({ symptoms: STABLE, acks: [a, v], priorFindings: prior, priorGeneratedAtMs: gen })
    assertEquals([s.state, s.ackId, s.raisedAgainAt], ['with_vet', 'v2', marker])
  }
  // "My vet knows" anchors on the tap day: tapped after the re-raise, it answers.
  const tap = ack({ id: 'k', daysAgo: 0, createdAt: at(0, 13) })
  assertStrictEquals(stateOf({ symptoms: STABLE, acks: [a, tap], priorFindings: prior, priorGeneratedAtMs: gen }).state, 'with_vet')
  // Anchored on the re-raise day but WRITTEN before that run: the answer it was tested against, never a release.
  const before = ack({ id: 'b', daysAgo: 5, createdAt: at(5, 9) })
  assertStrictEquals(stateOf({ symptoms: STABLE, acks: [before], priorFindings: prior, priorGeneratedAtMs: gen }).state, 'raised_again')
})

Deno.test('CUL-1545 N2: "My vet knows", then Undo, hands the concern back to the latch, not to the older answer', () => {
  const a = ack({ id: 'a', daysAgo: 40 })
  const marker = at(3, 21)
  const b = ack({ id: 'b', daysAgo: 1, createdAt: at(1, 10) })
  // The run after the answer released the latch and carried the marker.
  const released = stateOf({ symptoms: STABLE, acks: [a, b], priorFindings: reRaisedRow('raised_again', marker), priorGeneratedAtMs: NOW_MS - 2 * DAY })
  assertEquals([released.state, released.raisedAgainAt], ['with_vet', marker])
  // Undo: a retraction of b. The prior row says with_vet, and the concern is back.
  const undo: AckFact = { ...ack({ id: 'u', daysAgo: 0, createdAt: at(0, 11) }), retracts: 'b' }
  const prior = reRaisedRow('with_vet', marker, 'b')
  const s = stateOf({ symptoms: STABLE, acks: [a, b, undo], priorFindings: prior, priorGeneratedAtMs: NOW_MS - DAY })
  assertEquals([s.state, s.ackId, s.raisedAgainAt], ['raised_again', 'a', marker])
  // Every answer retracted: raised, still carrying it, so an answer about an older visit cannot quiet it.
  const undoA: AckFact = { ...ack({ id: 'ua', daysAgo: 0, createdAt: at(0, 11) }), retracts: 'a' }
  const bare = stateOf({ symptoms: STABLE, acks: [a, b, undo, undoA], priorFindings: prior, priorGeneratedAtMs: NOW_MS - DAY })
  assertEquals([bare.state, bare.raisedAgainAt], ['raised', marker])
  const oldVisit = ack({ id: 'v', daysAgo: 0, source: 'visit_answer', anchorOn: dayOf(10), createdAt: at(0, 13) })
  const rowRaised = [{ rank: 0, finding: { type: 'symptom_chronicity', symptomType: 'vomit', priorityClass: 'safety', careState: { state: 'raised', lapsed: [], ackId: null, raisedAgainAt: marker } } }]
  assertStrictEquals(stateOf({ symptoms: STABLE, acks: [a, b, undo, undoA, oldVisit], priorFindings: rowRaised, priorGeneratedAtMs: NOW_MS - DAY }).state, 'raised_again')
})

Deno.test('CUL-1545: a qualifying answer that lapses re-latches; an older-visit answer added after it does not', () => {
  const a = ack({ id: 'a', daysAgo: 40 })
  const marker = at(20, 21)
  const prior = reRaisedRow('with_vet', marker, 't')
  // A trial the vet started after the re-raise, ended two days ago: the answer lapses, the latch is back.
  const t = ack({ id: 't', daysAgo: 18, source: 'vet_started_trial', anchorOn: dayOf(18), trial: { startedOn: dayOf(18), endedOn: dayOf(2), initialTargetDays: 56 } })
  assertStrictEquals(stateOf({ symptoms: STABLE, acks: [a, t], priorFindings: prior, priorGeneratedAtMs: NOW_MS - DAY }).state, 'raised_again')
  // A live qualifying answer, then a newer one about an older visit: still answered, still with_vet.
  const k = ack({ id: 'k', daysAgo: 15 })
  const oldVisit = ack({ id: 'v', daysAgo: 0, source: 'visit_answer', anchorOn: dayOf(30), createdAt: at(0, 13) })
  const s = stateOf({ symptoms: STABLE, acks: [a, k, oldVisit], priorFindings: reRaisedRow('with_vet', marker, 'k'), priorGeneratedAtMs: NOW_MS - DAY })
  assertEquals([s.state, s.raisedAgainAt], ['with_vet', marker])
})

Deno.test('CUL-1545: a fresh re-raise stamps this run; a row from before the marker stands on its generation time', () => {
  const doubling = events('vomit', [...everyNth(4, 120, 30), ...everyNth(1, 29, 0)])
  const fresh = stateOf({ symptoms: doubling, acks: [ack({ daysAgo: 60 })] })
  assertEquals([fresh.state, fresh.raisedAgainAt], ['raised_again', new Date(NOW_MS).toISOString()])
  // A never-re-raised concern writes no key (the shipped row's shape).
  assertStrictEquals('raisedAgainAt' in stateOf({ symptoms: STABLE, acks: [ack({ daysAgo: 70 })] }), false)
  // Legacy: raised_again with no marker. Its generation time stands in (never earlier than the true re-raise).
  const a = ack({ id: 'a', daysAgo: 40 })
  const gen = NOW_MS - 3 * DAY
  const legacy = reRaisedRow('raised_again', undefined)
  const early = ack({ id: 'v', daysAgo: 0, source: 'visit_answer', anchorOn: dayOf(4), createdAt: at(0, 13) })
  const s = stateOf({ symptoms: STABLE, acks: [a, early], priorFindings: legacy, priorGeneratedAtMs: gen })
  assertEquals([s.state, s.raisedAgainAt], ['raised_again', new Date(gen).toISOString()])
  const onDay = ack({ id: 'v', daysAgo: 0, source: 'visit_answer', anchorOn: dayOf(3), createdAt: at(0, 13) })
  assertStrictEquals(stateOf({ symptoms: STABLE, acks: [a, onDay], priorFindings: legacy, priorGeneratedAtMs: gen }).state, 'with_vet')
})

// ── C1a co-signs ──

Deno.test('C1a: diarrhea on two days after the answer brings a watched vomiting concern back, in the ruled words', () => {
  const sym = [...STABLE, ...events('diarrhea', [6, 3])]
  const s = stateOf({ symptoms: sym, acks: [ack({ daysAgo: 40 })] })
  assertStrictEquals(s.state, 'raised_again')
  assertStrictEquals(s.reason, 'co_sign')
  assert(s.text!.startsWith('Back because Nyx has also had loose stools on 2 days since Sep 24.'), s.text!)
})

Deno.test('C1a: one day never; a sign present in the 28 days before the anchor is not new; rows before the answer do not count', () => {
  assertStrictEquals(stateOf({ symptoms: [...STABLE, ...events('diarrhea', [3])], acks: [ack({ daysAgo: 40 })] }).state, 'with_vet')
  assertStrictEquals(stateOf({ symptoms: [...STABLE, ...events('diarrhea', [50, 6, 3])], acks: [ack({ daysAgo: 40 })] }).state, 'with_vet')
  // A re-answer after the diarrhea: the earlier rows do not bounce it straight back.
  const sym = [...STABLE, ...events('diarrhea', [8, 6])]
  assertStrictEquals(stateOf({ symptoms: sym, acks: [ack({ daysAgo: 40 }), ack({ id: 'again', daysAgo: 4 })] }).state, 'with_vet')
})

Deno.test('C1a: lethargy on two days brings back vomiting or diarrhea; cough and itch take no co-signs', () => {
  const lethargyAt = [at(5, 9), at(2, 9)]
  assertStrictEquals(stateOf({ symptoms: STABLE, acks: [ack({ daysAgo: 40 })], record: { lethargyAt } }).state, 'raised_again')
  const cough = events('cough', everyNth(3.5, 170).map(Math.round))
  const s = stateOf({ findings: [chronicity('cough')], symptoms: cough, acks: [ack({ daysAgo: 40, sign: 'cough' })], record: { lethargyAt } }, 'symptom_chronicity', 'cough')
  assertStrictEquals(s.state, 'with_vet')
})

// ── One sign, one state (AC 1) and the pair (GAP-29) ──

Deno.test('an answer about vomiting never changes coughing (AC 1)', () => {
  const sym = [...STABLE, ...events('cough', everyNth(3.5, 170).map(Math.round), 9)]
  const out = step({ findings: [chronicity('vomit'), chronicity('cough')], symptoms: sym, acks: [ack({ daysAgo: 40 })] })
  const byS = Object.fromEntries(out.map((r) => [(r.finding as { symptomType: string }).symptomType, careStateOf(r.finding)!.state]))
  assertEquals(byS, { vomit: 'with_vet', cough: 'raised' })
  // The raised cough leads the watched vomiting.
  assertEquals(out.map((r) => (r.finding as { symptomType: string }).symptomType), ['cough', 'vomit'])
})

Deno.test('the pair: coughing turning chronic after the answer brings watched vomiting back', () => {
  const cough = { ...chronicity('cough'), firstOnsetIso: at(20) } as Finding
  const s = stateOf({ findings: [chronicity('vomit'), cough], symptoms: [...STABLE, ...events('cough', everyNth(2, 20, 0), 9)], acks: [ack({ daysAgo: 40 })] })
  assertStrictEquals(s.state, 'raised_again')
  assertStrictEquals(s.reason, 'pair')
  // A cough course already running before the answer, and already on the prior row, is not a change.
  const old = { ...chronicity('cough'), firstOnsetIso: at(100) } as Finding
  const prior = [
    { rank: 0, finding: { type: 'symptom_chronicity', symptomType: 'vomit', priorityClass: 'safety', careState: { state: 'with_vet', lapsed: [], ackId: 'ack-40' } } },
    { rank: 1, finding: { type: 'symptom_chronicity', symptomType: 'cough', priorityClass: 'safety' } },
  ]
  assertStrictEquals(stateOf({ findings: [chronicity('vomit'), old], symptoms: STABLE, acks: [ack({ daysAgo: 40 })], priorFindings: prior, priorGeneratedAtMs: NOW_MS - DAY }).state, 'with_vet')
})

// ── A booked recheck (§4.7, AC 6, AC 16) ──

Deno.test('a booked visit within 30 days moves with_vet to recheck_booked; anything else does not (AC 6, AC 16, CUL-2652)', () => {
  const appt = (over: Partial<CareRecord['appointments'][number]>) => ({ id: 'x', scheduledAt: at(-10, 10), cancelledAt: null, deletedAt: null, possibleRecheckPhantom: false, attendance: 'unlinked' as const, ...over })
  const with_ = (a: ReturnType<typeof appt>) => stateOf({ symptoms: STABLE, acks: [ack({ daysAgo: 40 })], record: { appointments: [a] } })
  const booked = with_(appt({}))
  assertStrictEquals(booked.state, 'recheck_booked')
  assert(booked.text!.endsWith('Recheck booked for Oct 10.'), booked.text!)
  assertStrictEquals(with_(appt({ cancelledAt: at(1) })).state, 'with_vet')
  assertStrictEquals(with_(appt({ deletedAt: at(1) })).state, 'with_vet')
  assertStrictEquals(with_(appt({ scheduledAt: at(3) })).state, 'with_vet')
  // CUL-2652 ruling 2: no topic test; the guard is time. A visit 31 days out never quiets it.
  assertStrictEquals(with_(appt({ scheduledAt: at(-31, 10) })).state, 'with_vet', 'a visit past the horizon')
  assertStrictEquals(with_(appt({ scheduledAt: at(-30, 10) })).state, 'recheck_booked', 'the horizon is inclusive')
  // CUL-2793: a booking the old recheck wheel may have made up is never a booked recheck.
  assertStrictEquals(with_(appt({ possibleRecheckPhantom: true })).state, 'with_vet', 'a phantom recheck booking')
  // A worsening re-raises straight through a booked recheck.
  const doubling = events('vomit', [...everyNth(3.5, 170, 22).map(Math.round), ...range(20, 0).filter((d) => d % 7 !== 0)])
  assertStrictEquals(stateOf({ symptoms: doubling, acks: [ack({ daysAgo: 60 })], record: { appointments: [appt({})] } }).state, 'raised_again')
})

// ── No zero beside a masking drug or a recent visit (AC 17) ──

Deno.test('no zero on the row beside a masking drug or within 42 days of a visit (AC 17)', () => {
  const quiet = events('vomit', everyNth(3, 170, 15))
  const pred = { drugLabel: 'Prednisolone', names: ['prednisolone'], startedOn: dayOf(14), endedOn: null, status: 'active' }
  const course = stateOf({ symptoms: quiet, acks: [ack({ daysAgo: 14 })], courses: [pred] })
  assertStrictEquals(/\b0 episodes\b/.test(course.text!), false, course.text!)
  assert(course.text!.endsWith('Since Sep 16, 14 days, with something logged on 14 of 14.'), course.text!)
  const visit = stateOf({ symptoms: quiet, acks: [ack({ daysAgo: 14, source: 'at_vet_tick' })] })
  assertStrictEquals(/\b0 episodes\b/.test(visit.text!), false, visit.text!)
  // With neither, the honest zero stands (a count over full logging, never "it worked").
  const plain = stateOf({ symptoms: quiet, acks: [ack({ daysAgo: 14 })] })
  assert(plain.text!.includes(': 0 episodes, with something logged on 14 of 14.'), plain.text!)
  // CUL-2765 (R5): a phone contact 10 days ago, no exam on record, withholds the zero as an exam
  // does: the vet may have phoned in a drug the record does not hold.
  const call = stateOf({ symptoms: quiet, acks: [ack({ daysAgo: 14 })], lastVisitOn: null, lastContactOn: dayOf(10) })
  assertStrictEquals(/\b0 episodes\b/.test(call.text!), false, call.text!)
})

// ── Ranking (§3.3) and copy (AC 8, AC 19) ──

Deno.test('a watched concern ranks below every other safety finding; nothing else moves', () => {
  const out = step({ findings: [chronicity('vomit'), burden('vomit'), insight()], symptoms: STABLE, acks: [ack({ daysAgo: 40 })] })
  assertEquals(out.map((r) => r.finding.type), ['symptom_burden', 'symptom_chronicity', 'timeofday_clustering'])
  assertEquals(out.map((r) => r.rank), [0, 1, 2])
  // The burden card's object is untouched (AC-3).
  assertEquals(out[0].finding, burden('vomit'))
  // No watched row: the order is returned as it came.
  const rows = [{ rank: 0, finding: insight() }]
  assertStrictEquals(rankWatchedLast(rows), rows)
})

Deno.test('every care-state sentence names the pet and the sign, passes the care-claim screens, and avoids the barred words (AC 8, AC 19)', () => {
  const cases: Case[] = [
    { symptoms: STABLE, acks: [ack({ daysAgo: 40 })] },
    { symptoms: STABLE, acks: [ack({ daysAgo: 40, source: 'at_vet_tick' })] },
    { symptoms: [...STABLE, ...events('diarrhea', [6, 3])], acks: [ack({ daysAgo: 40 })] },
    { symptoms: events('vomit', [...everyNth(2, 170, 22), ...range(21, 0)]), acks: [ack({ daysAgo: 60 })] },
  ]
  for (const c of cases) {
    const s = stateOf(c)
    const t = s.text!
    assert(t.includes('Nyx'), t)
    assert(/vomit/i.test(t), t)
    assertStrictEquals(careClaimReason(t.replace(/worth[^.]*\./g, '')), null, t)
    assertStrictEquals(t.includes('!'), false, t)
    for (const w of ['seen', 'acknowledged', 'resolved', 'watching', 'stood down', 'under control', 'helping']) {
      assertStrictEquals(t.toLowerCase().includes(w), false, `${w}: ${t}`)
    }
  }
})

Deno.test('no answer: the concern is raised and its own sentence stands (text null)', () => {
  const s = stateOf({ symptoms: STABLE })
  assertEquals([s.state, s.text, s.ackId], ['raised', null, null])
})

// ── The adversarial pass (2026-10-03), one regression per defect ──

Deno.test('D2: an anchor in the future, or a "my vet knows" dated after it was written, is not an answer', () => {
  assertStrictEquals(stateOf({ symptoms: STABLE, acks: [ack({ daysAgo: 2, source: 'visit_answer', anchorOn: dayOf(-20) })] }).state, 'raised')
  assertStrictEquals(stateOf({ symptoms: STABLE, acks: [ack({ daysAgo: 10, anchorOn: dayOf(5) })] }).state, 'raised')
})

Deno.test('D3: a course with a target and no logged dose lapses at the 56-day cap', () => {
  const c = ack({ daysAgo: 60, source: 'vet_started_course', anchorOn: dayOf(60), course: { drugLabel: 'Cerenia', startedOn: dayOf(60), endedOn: null, status: 'active', hasTarget: true, lastDoseAt: null } })
  assertStrictEquals(stateOf({ symptoms: STABLE, acks: [c] }).state, 'raised')
})

Deno.test('D4: an answer lapses when its concern left the set, and stays lapsed after it returns', () => {
  const a = ack({ id: 'a', daysAgo: 30 })
  // The previous row (written after the answer) held no vomiting concern.
  const gone = [{ rank: 0, finding: { type: 'timeofday_clustering', priorityClass: 'insight', symptomType: 'vomit' } }]
  const s = stateOf({ symptoms: STABLE, acks: [a], priorFindings: gone, priorGeneratedAtMs: NOW_MS - DAY })
  assertEquals([s.state, s.lapsed], ['raised', ['a']])
  // The next run's prior holds the concern again, raised, carrying the lapse: still raised.
  const back = [{ rank: 0, finding: { type: 'symptom_chronicity', symptomType: 'vomit', priorityClass: 'safety', careState: { state: 'raised', ackId: null, lapsed: ['a'] } } }]
  assertStrictEquals(stateOf({ symptoms: STABLE, acks: [a], priorFindings: back, priorGeneratedAtMs: NOW_MS - DAY }).state, 'raised')
  // A newer answer stands.
  assertStrictEquals(stateOf({ symptoms: STABLE, acks: [a, ack({ id: 'b', daysAgo: 0, createdAt: at(0, 13) })], priorFindings: back, priorGeneratedAtMs: NOW_MS - DAY }).state, 'with_vet')
  // The row that held the concern, read, lapses nothing (a MISSING row is CUL-1667's, below).
  assertStrictEquals(stateOf({ symptoms: STABLE, acks: [a] }).state, 'with_vet')
})

Deno.test('CUL-2847: an answer is timed by its tap, not its sync, against the row that dropped its concern', () => {
  // The issue's case: the run that drops vomiting is stamped at T. At T+30 s the owner, offline,
  // taps "My vet knows" on the stale card; it syncs at T+15 min, so the server stamps it then.
  const T = NOW_MS - 3_600_000
  const gone = [{ rank: 0, finding: { type: 'timeofday_clustering', priorityClass: 'insight', symptomType: 'vomit' } }]
  const late = ack({ id: 'late', daysAgo: 0, anchorOn: dayOf(0), createdAt: new Date(T + 15 * 60_000).toISOString() })
  const reRaise = stateOf({ symptoms: STABLE, acks: [late], priorFindings: gone, priorGeneratedAtMs: T })
  assertEquals([reRaise.state, reRaise.ackId, reRaise.lapsed], ['raised', null, ['late']])
  // However late it synced: "My vet knows" is tapped only on a concern card, so one standing
  // beside a row that held no such concern was tapped on a stale card.
  const days = ack({ id: 'days', daysAgo: 0, anchorOn: dayOf(0), createdAt: new Date(NOW_MS - 60_000).toISOString() })
  assertEquals(stateOf({ symptoms: STABLE, acks: [days], priorFindings: gone, priorGeneratedAtMs: NOW_MS - 3 * DAY }).lapsed, ['days'])
  // A visit answer tapped before the drop and synced after it: its visit day is on or before the
  // drop's day, so it lapses too.
  const visit = ack({ id: 'v', daysAgo: 0, source: 'visit_answer', anchorOn: dayOf(1), createdAt: new Date(T + 15 * 60_000).toISOString() })
  assertEquals(stateOf({ symptoms: STABLE, acks: [visit], priorFindings: gone, priorGeneratedAtMs: T }).lapsed, ['v'])
  // A visit two days after the drop is vet contact after the concern left: it stands.
  const after = ack({ id: 'v2', daysAgo: 0, source: 'visit_answer', anchorOn: dayOf(1), createdAt: at(0, 13) })
  const s = stateOf({ symptoms: STABLE, acks: [after], priorFindings: gone, priorGeneratedAtMs: NOW_MS - 3 * DAY })
  assertEquals([s.state, s.lapsed], ['with_vet', []])
  // A phone a day ahead of the profile's zone (Sydney against UTC) anchors the visit the day after
  // the drop's UTC day: one day of slack lapses it (adversarial pass 1), louder for a genuine one.
  const east = ack({ id: 'e', daysAgo: 0, source: 'visit_answer', anchorOn: dayOf(1), createdAt: at(0, 13) })
  assertEquals(stateOf({ symptoms: STABLE, acks: [east], priorFindings: gone, priorGeneratedAtMs: Date.UTC(2026, 8, 28, 22) }).lapsed, ['e'])
  // Q2 (adversarial pass 1): the previous row held the concern but skipped the step, because this
  // phone's push of the stale answer had not landed. That row's card offered no "My vet knows", so
  // the answer was tapped on an older one: it lapses.
  const skipped = [{ rank: 0, finding: { type: 'symptom_chronicity', symptomType: 'vomit', priorityClass: 'safety' } }]
  const pending = ack({ id: 'p', daysAgo: 0, anchorOn: dayOf(0), createdAt: new Date(T + 40 * 60_000).toISOString() })
  assertEquals(stateOf({ symptoms: STABLE, acks: [pending], priorFindings: skipped, priorGeneratedAtMs: T + 16 * 60_000 }).lapsed, ['p'])
  // The re-raised concern answered on its own card (the prior row holds it) still stands.
  const back = [{ rank: 0, finding: { type: 'symptom_chronicity', symptomType: 'vomit', priorityClass: 'safety', careState: { state: 'raised', ackId: null, lapsed: ['late'] } } }]
  const fresh = ack({ id: 'fresh', daysAgo: 0, createdAt: at(0, 20) })
  assertStrictEquals(stateOf({ symptoms: STABLE, acks: [late, fresh], priorFindings: back, priorGeneratedAtMs: T }).state, 'with_vet')
})

Deno.test('CUL-2844: an answer given while the build that dropped its concern was running lapses', () => {
  // Build 1 starts reading at T (its stamp) and drops the vomiting concern; its row lands up to the
  // function's wall-clock limit later. The owner answers at T + 30 s on the card still showing.
  const T = NOW_MS - DAY
  const gone = [{ rank: 0, finding: { type: 'timeofday_clustering', priorityClass: 'insight', symptomType: 'vomit' } }]
  const during = ack({ id: 'during', daysAgo: 1, createdAt: new Date(T + 30_000).toISOString() })
  const s = stateOf({ symptoms: STABLE, acks: [during], priorFindings: gone, priorGeneratedAtMs: T })
  assertEquals([s.state, s.lapsed], ['raised', ['during']])
  // At the edge of the ceiling it still lapses; past it the row was already written, so it stands.
  // A visit answer about an older visit, beside a previous row that held the concern but skipped
  // the step: there only the server clock can lapse it ("My vet knows" lapses whenever it was
  // written, CUL-2847), so this is where the ceiling is load-bearing (adversarial pass 2, C-35).
  const skipped = [{ rank: 0, finding: { type: 'symptom_chronicity', symptomType: 'vomit', priorityClass: 'safety' } }]
  const visit = (id: string, createdAtMs: number) => ack({ id, daysAgo: 1, source: 'visit_answer', anchorOn: dayOf(5), createdAt: new Date(createdAtMs).toISOString() })
  assertEquals(stateOf({ symptoms: STABLE, acks: [visit('during-v', T + 30_000)], priorFindings: skipped, priorGeneratedAtMs: T }).lapsed, ['during-v'])
  assertEquals(stateOf({ symptoms: STABLE, acks: [visit('edge', T + PRIOR_ROW_WRITE_CEILING_MS - 1_000)], priorFindings: skipped, priorGeneratedAtMs: T }).lapsed, ['edge'])
  assertEquals(stateOf({ symptoms: STABLE, acks: [visit('after', T + PRIOR_ROW_WRITE_CEILING_MS + 60_000)], priorFindings: skipped, priorGeneratedAtMs: T }).lapsed, [])
  // The ceiling covers the Edge Function's wall-clock limit (400 s on the paid plan).
  assertStrictEquals(PRIOR_ROW_WRITE_CEILING_MS >= 400_000, true)
})

Deno.test('CUL-1667: R1 → R2 lost write → R3: a missing prior row beside an answer is continuity unknown', () => {
  // R1 raised the concern and the owner answered A. R2 stood the concern down, deleted R1's row and
  // lost its insert, so R3's read answers with NO row. The concern is back at R3 within one course.
  const a = ack({ id: 'a', daysAgo: 30 })
  const r3 = stateOf({ symptoms: STABLE, acks: [a], priorFindings: null, priorGeneratedAtMs: null })
  assertEquals([r3.state, r3.ackId, r3.lapsed], ['raised', null, ['a']])
  // R4 reads R3's row: the lapse is carried, so A never revives.
  const r3Row = [{ rank: 0, finding: { ...chronicity(), careState: r3 } }]
  assertEquals([stateOf({ symptoms: STABLE, acks: [a], priorFindings: r3Row, priorGeneratedAtMs: NOW_MS - DAY }).state], ['raised'])
  // A fresh answer after R3 stands, as after any lapse.
  const b = ack({ id: 'b', daysAgo: 0, createdAt: at(0, 13) })
  assertStrictEquals(stateOf({ symptoms: STABLE, acks: [a, b], priorFindings: r3Row, priorGeneratedAtMs: NOW_MS - DAY }).state, 'with_vet')
  // The same as an unreadable row: the two unknowns write the same fact.
  const failed = careStateOf(EN9_CARE_STATE_STEP([{ rank: 0, finding: chronicity() }], { ...args({ symptoms: STABLE, acks: [a], priorFindings: null }), priorReadFailed: true })[0].finding)!
  assertEquals(r3, failed)
})

Deno.test('CUL-1667: a first run with no answers is unchanged; a row that says nothing about continuity lapses', () => {
  const a = ack({ id: 'a', daysAgo: 30 })
  // A first run, no row and no answers: raised, nothing to lapse.
  const first = stateOf({ symptoms: STABLE, acks: [], priorFindings: null, priorGeneratedAtMs: null })
  assertEquals([first.state, first.lapsed], ['raised', []])
  // A row read cleanly whose findings are not a list (owner-writable): no more than no row.
  for (const bad of [{}, 'x', 7]) {
    assertEquals(stateOf({ symptoms: STABLE, acks: [a], priorFindings: bad, priorGeneratedAtMs: NOW_MS - DAY }).lapsed, ['a'])
  }
  // A row naming the concern with no generation time cannot bound anything either.
  const held = [{ rank: 0, finding: { ...chronicity(), careState: { state: 'raised', ackId: null, lapsed: [] } } }]
  assertEquals(stateOf({ symptoms: STABLE, acks: [a], priorFindings: held, priorGeneratedAtMs: null }).lapsed, ['a'])
  assertEquals(stateOf({ symptoms: STABLE, acks: [a], priorFindings: held, priorGeneratedAtMs: NaN }).lapsed, ['a'])
  assertEquals(stateOf({ symptoms: STABLE, acks: [a], priorFindings: held, priorGeneratedAtMs: NOW_MS - DAY }).lapsed, [])
  // Only this sign's answers written before the run.
  const cough = ack({ id: 'c', daysAgo: 30, sign: 'cough' })
  const after = ack({ id: 'n', daysAgo: 0, createdAt: new Date(NOW_MS).toISOString() })
  assertEquals(stateOf({ symptoms: STABLE, acks: [a, cough, after], priorFindings: null }).lapsed, ['a'])
})

Deno.test('CUL-1663: an unreadable prior row lapses every answer written before the run, and only those', () => {
  // The issue's case: an answer from before a stand-down. The row that recorded the stand-down
  // could not be read, so nothing says whether the concern left the set: continuity unknown.
  const a = ack({ id: 'a', daysAgo: 30 })
  const failed = (acks: AckFact[]) => EN9_CARE_STATE_STEP([{ rank: 0, finding: chronicity() }], { ...args({ symptoms: STABLE, acks }), priorReadFailed: true })
  const s = careStateOf(failed([a])[0].finding)!
  assertEquals([s.state, s.ackId, s.lapsed], ['raised', null, ['a']])
  // An answer given moments before the run lapses too (the owner answers once more, the ruled cost).
  const fresh = ack({ id: 'f', daysAgo: 0, createdAt: new Date(NOW_MS - 60_000).toISOString() })
  assertEquals(careStateOf(failed([a, fresh])[0].finding)!.lapsed, ['a', 'f'])
  // An answer stamped at or after the run's instant is not "written before this run".
  const after = ack({ id: 'n', daysAgo: 0, createdAt: new Date(NOW_MS).toISOString() })
  assertEquals(careStateOf(failed([after])[0].finding)!.lapsed, [])
  // Another sign's answer is that sign's business: it lapses on its own concern, never here.
  const cough = ack({ id: 'c', daysAgo: 30, sign: 'cough' })
  assertEquals(careStateOf(failed([a, cough])[0].finding)!.lapsed, ['a'])
  // A read that answered (no row, or false) lapses nothing.
  assertStrictEquals(stateOf({ symptoms: STABLE, acks: [a] }).state, 'with_vet')
  const readOk = EN9_CARE_STATE_STEP([{ rank: 0, finding: chronicity() }], { ...args({ symptoms: STABLE, acks: [a] }), priorReadFailed: false })
  assertStrictEquals(careStateOf(readOk[0].finding)!.state, 'with_vet')
})

Deno.test('D5: a re-raise never drops back to an older answer when the newer one lapses', () => {
  const older = ack({ id: 'older', daysAgo: 60 })
  const trial = ack({ id: 'trial', daysAgo: 30, source: 'vet_started_trial', anchorOn: dayOf(31), trial: { startedOn: dayOf(31), endedOn: dayOf(2), initialTargetDays: 56 } })
  const prior = [{ rank: 0, finding: { type: 'symptom_chronicity', symptomType: 'vomit', priorityClass: 'safety', careState: { state: 'raised_again', lapsed: [], ackId: 'trial', reason: 'rate' } } }]
  assertStrictEquals(stateOf({ symptoms: STABLE, acks: [older, trial], priorFindings: prior, priorGeneratedAtMs: NOW_MS - DAY }).state, 'raised_again')
})

Deno.test('D6: the pair reads whether the other sign was chronic when the answer was written, not the previous row', () => {
  const cough = { ...chronicity('cough'), firstOnsetIso: at(100) } as Finding
  const base = { findings: [chronicity('vomit'), cough], symptoms: STABLE, acks: [ack({ daysAgo: 40 })] }
  const run = (was: boolean) => {
    const a = args(base)
    const out = EN9_CARE_STATE_STEP(base.findings.map((finding, rank) => ({ rank, finding })), { ...a, wasChronicAt: () => was })
    return careStateOf(out.find((r) => (r.finding as { symptomType: string }).symptomType === 'vomit')!.finding)!
  }
  // Cough was not yet chronic at the answer: it turned after, whatever the previous row held.
  assertEquals([run(false).state, run(false).reason], ['raised_again', 'pair'])
  // It was already chronic: no change, no re-raise.
  assertStrictEquals(run(true).state, 'with_vet')
})

// The record behind the 180-day lookback, as the shell's history read returns it.
const historyBack = (fromDaysAgo: number, toDaysAgo: number, now = NOW_MS) => ({
  sinceIso: new Date(now - fromDaysAgo * DAY).toISOString(),
  symptoms: everyNth(3.5, fromDaysAgo - 1, toDaysAgo).map((d, i) => ({ id: `h-${i}`, type: 'vomit' as const, occurredAt: new Date(now - Math.round(d) * DAY + 12 * 3_600_000).toISOString() })),
  loggedAt: range(fromDaysAgo - 1, toDaysAgo).map((d) => new Date(now - d * DAY + 8 * 3_600_000).toISOString()),
  lethargyAt: [] as string[],
})

Deno.test('D7: with the history behind the lookback, the reference never slides and no answer re-asks on the calendar', () => {
  const old = ack({ id: 'old', daysAgo: 140 })
  const at = (d: number, withHistory: boolean) => stateOf({
    symptoms: events('vomit', everyNth(3.5, 170 + d, -d).map(Math.round).filter((x) => x <= 179 - d)),
    acks: [old],
    nowMs: NOW_MS + d * DAY,
    loggedDaysAgo: range(175, -d),
    record: withHistory ? { history: historyBack(260, 181 - d + 1, NOW_MS) } : {},
  })
  const first = at(0, true)
  assertStrictEquals(first.reference!.beforeAnchor, true)
  for (const d of [5, 13, 20, 40]) {
    const s = at(d, true)
    assertStrictEquals(s.state, 'with_vet', `day ${d}`)
    assertEquals([s.reference!.fromDay, s.reference!.toDay], [first.reference!.fromDay, first.reference!.toDay], `day ${d}: the reference moved`)
  }
  // Without the history read (it failed, or the anchor is past the two-year cap): the answer lapses.
  assertStrictEquals(at(13, false).state, 'raised')
})

Deno.test('third pass: an answer written today about an old visit or course holds when the history is read', () => {
  const visit = ack({ id: 'v', daysAgo: 1, source: 'visit_answer', anchorOn: dayOf(155) })
  const sym = events('vomit', everyNth(3.5, 170).map(Math.round))
  assertStrictEquals(stateOf({ symptoms: sym, acks: [visit], record: { history: historyBack(200, 181) } }).state, 'with_vet')
  assertStrictEquals(stateOf({ symptoms: sym, acks: [visit] }).state, 'raised', 'no history: lapses (louder)')
})

Deno.test('third pass D6: a cough chronic all along never brings vomiting back on a timer', () => {
  const cough = { ...chronicity('cough'), firstOnsetIso: at(50) } as Finding // ⑦'s sliding window start
  const base = { findings: [chronicity('vomit'), cough], symptoms: [...STABLE, ...events('cough', everyNth(2, 170, 0), 9)], acks: [ack({ daysAgo: 60 })] }
  const out = EN9_CARE_STATE_STEP(base.findings.map((finding, rank) => ({ rank, finding })), { ...args(base), wasChronicAt: () => true })
  assertStrictEquals(careStateOf(out.find((r) => (r.finding as { symptomType: string }).symptomType === 'vomit')!.finding)!.state, 'with_vet')
})

Deno.test('D4 re-check: a run that skipped the step cannot revive a lapsed answer', () => {
  const a = ack({ id: 'a', daysAgo: 30 })
  // The previous row held the concern but no care fact (an incomplete read skipped the step).
  const skipped = [{ rank: 0, finding: { type: 'symptom_chronicity', symptomType: 'vomit', priorityClass: 'safety' } }]
  assertStrictEquals(stateOf({ symptoms: STABLE, acks: [a], priorFindings: skipped, priorGeneratedAtMs: NOW_MS - DAY }).state, 'raised')
})

Deno.test('D6 re-check: a cough course that stood down and came back after the answer still brings vomiting back', () => {
  const cough = { ...chronicity('cough'), firstOnsetIso: at(20) } as Finding
  // Cough until 80 days ago, a quiet gap, then a new course from 20 days ago.
  const sym = [...STABLE, ...events('cough', [...everyNth(2, 170, 80), ...everyNth(2, 20, 0)], 9)]
  const base = { findings: [chronicity('vomit'), cough], symptoms: sym, acks: [ack({ daysAgo: 40 })] }
  const out = EN9_CARE_STATE_STEP(base.findings.map((finding, rank) => ({ rank, finding })), { ...args(base), wasChronicAt: () => true })
  const s = careStateOf(out.find((r) => (r.finding as { symptomType: string }).symptomType === 'vomit')!.finding)!
  assertEquals([s.state, s.reason], ['raised_again', 'pair'])
})

Deno.test('N1: the dense-day arm counts only weeks wholly after the answer', () => {
  // Vomiting on 6 of every 7 days, before and after an answer given 9 days ago. Under the old
  // rule the first dense week could end on the answer day, so the persistence pair completed by
  // day 7; now the first dense week must START on the answer day, so 9 days is too soon.
  const sym = events('vomit', range(170, 0).filter((d) => d % 7 !== 3))
  assertStrictEquals(stateOf({ symptoms: sym, acks: [ack({ daysAgo: 9 })] }).reason === 'dense', false)
  // Sustained for long enough after the answer, the floor the engine trusts still brings it back.
  assertStrictEquals(stateOf({ symptoms: sym, acks: [ack({ daysAgo: 30 })] }).reason, 'dense')
})

// ── CUL-1290 (PR-34): the vet-keyed fallback question, §4.8 ──

const ASKS_ON: Partial<CareStateArgs['config']> = { recheckQuestionDays: 56 }
function stepOn(c: Case, over: Partial<NonNullable<CareStateArgs['config']>> = {}) {
  const findings = (c.findings ?? [chronicity()]).map((finding, rank) => ({ rank, finding }))
  return EN9_CARE_STATE_STEP(findings, { ...args(c), config: { ...CARE_STATE_CONFIG, ...ASKS_ON, ...over } })
}
const questionOf = (c: Case, over: Partial<NonNullable<CareStateArgs['config']>> = {}) => careStateOf(stepOn(c, over)[0].finding)!

Deno.test('CUL-1290: off is the shipped row byte for byte, and on adds only the question', () => {
  const c: Case = { symptoms: STABLE, acks: [ack({ daysAgo: 70 })] }
  const off = step(c)
  assertStrictEquals(CARE_STATE_CONFIG.recheckQuestionDays, null, 'ships off until the PM rules (§4.8)')
  assertStrictEquals('recheckQuestion' in careStateOf(off[0].finding)!, false, 'off never writes the key')
  const on = stepOn(c)
  const s = careStateOf(on[0].finding)!
  assertStrictEquals(s.recheckQuestion, 'Did your vet want to see Nyx again?')
  // Nothing else moves: the state, the sentence (count and coverage included), the rank.
  const { recheckQuestion: _q, ...rest } = s
  assertEquals(rest, careStateOf(off[0].finding))
  assertEquals(on.map((r) => r.rank), off.map((r) => r.rank))
  assertStrictEquals(s.state, 'with_vet')
  assertStrictEquals(/worth/i.test(s.recheckQuestion!), false, 'a question, never the original ask')
})

Deno.test('CUL-1290: never before the answer is N days old (a calendar from the answer, not from today)', () => {
  assertStrictEquals(questionOf({ symptoms: STABLE, acks: [ack({ daysAgo: 55 })] }).recheckQuestion, null)
  assertStrictEquals(questionOf({ symptoms: STABLE, acks: [ack({ daysAgo: 56 })] }).recheckQuestion, 'Did your vet want to see Nyx again?')
})

Deno.test('CUL-1290: no improvement gate: a fall, a peak-taken reference or thin symptom logging never withholds it', () => {
  // The adversarial pass's three breaks of the gate PR-34 first built, kept as the reason it is gone.
  // (1) A visibly improving pet is still asked: the question never reads a fall.
  const improved = events('vomit', [...everyNth(3.5, 170, 57).map(Math.round), ...everyNth(12, 56, 0)])
  assertStrictEquals(questionOf({ symptoms: improved, acks: [ack({ daysAgo: 70 })] }).recheckQuestion, 'Did your vet want to see Nyx again?')
  // (2) A steady cat whose answer followed a flare month (16 in the 28 days before) is asked.
  const flare = events('vomit', [...everyNth(3.5, 170, 99).map(Math.round), ...everyNth(1.75, 98, 71).map(Math.round), ...everyNth(4, 69, 0)])
  assertStrictEquals(questionOf({ symptoms: flare, acks: [ack({ daysAgo: 70 })] }).recheckQuestion, 'Did your vet want to see Nyx again?')
  // (3) One vomit in four logged, every meal logged: asked.
  const sparse = events('vomit', [...everyNth(3.5, 170, 71).map(Math.round), ...everyNth(13, 69, 0)])
  assertStrictEquals(questionOf({ symptoms: sparse, acks: [ack({ daysAgo: 70 })] }).recheckQuestion, 'Did your vet want to see Nyx again?')
})

Deno.test('CUL-1290: counted from the later of the anchor and the day it was written; an undefined knob is off', () => {
  // "My vet knows" written 10 days ago but dated 90 days back: not yet.
  const backdated = ack({ daysAgo: 90, createdAt: at(10, 19) })
  assertStrictEquals(questionOf({ symptoms: STABLE, acks: [backdated] }).recheckQuestion, null)
  // A partial config whose knob is undefined never reads as "ask from day zero".
  const s = careStateOf(EN9_CARE_STATE_STEP([{ rank: 0, finding: chronicity() }], {
    ...args({ symptoms: STABLE, acks: [ack({ daysAgo: 3 })] }),
    config: { ...CARE_STATE_CONFIG, recheckQuestionDays: undefined as unknown as number },
  })[0].finding)!
  assertStrictEquals('recheckQuestion' in s, false)
})

Deno.test('CUL-1290: a recheck recorded ahead withholds it; a cancelled or past one does not', () => {
  const appt = (over: Partial<CareRecord['appointments'][number]>) => ({ id: 'x', scheduledAt: at(-10, 10), cancelledAt: null, deletedAt: null, possibleRecheckPhantom: false, attendance: 'unlinked' as const, ...over })
  const q = (a: ReturnType<typeof appt>) => questionOf({ symptoms: STABLE, acks: [ack({ daysAgo: 70 })], record: { appointments: [a] } }).recheckQuestion
  assertStrictEquals(q(appt({})), null, 'a visit booked within four weeks is recheck_booked, which carries no question')
  assertStrictEquals(q(appt({ scheduledAt: at(-40, 10) })), 'Did your vet want to see Nyx again?', 'a visit 40 days out does not answer it')
  assertStrictEquals(q(appt({ cancelledAt: at(1) })), 'Did your vet want to see Nyx again?')
  assertStrictEquals(q(appt({ deletedAt: at(1) })), 'Did your vet want to see Nyx again?')
  assertStrictEquals(q(appt({ scheduledAt: at(5) })), 'Did your vet want to see Nyx again?')
  // CUL-2793: a booking the old recheck wheel may have made up never withholds the question.
  assertStrictEquals(q(appt({ possibleRecheckPhantom: true })), 'Did your vet want to see Nyx again?', 'a phantom recheck booking')
  // A booked visit within the horizon is recheck_booked, which carries no question.
  const booked = questionOf({ symptoms: STABLE, acks: [ack({ daysAgo: 70 })], record: { appointments: [appt({})] } })
  assertStrictEquals(booked.state, 'recheck_booked')
  assertStrictEquals(booked.recheckQuestion, null)
})

Deno.test('CUL-1290: a vet-started trial or course never asks (each ends on its own rules)', () => {
  const course = ack({
    daysAgo: 70, source: 'vet_started_course',
    course: { drugLabel: 'Cerenia', startedOn: dayOf(70), endedOn: null, status: 'active', hasTarget: true, lastDoseAt: at(1) },
  })
  const s = questionOf({ symptoms: STABLE, acks: [course] })
  assertStrictEquals(s.state, 'with_vet')
  assertStrictEquals(s.recheckQuestion, null)
})

Deno.test('CUL-1290: a re-raised concern carries the ask, never the question', () => {
  const doubling = events('vomit', [...everyNth(3.5, 170, 22).map(Math.round), ...range(20, 0).filter((d) => d % 7 !== 0)])
  const s = questionOf({ symptoms: doubling, acks: [ack({ daysAgo: 70 })] })
  assertStrictEquals(s.state, 'raised_again')
  assertStrictEquals(s.recheckQuestion ?? null, null)
})

// ── The latch survives a night the step skipped, and a prior row that cannot be read (CUL-1600) ──

// The issue's r0→r3: 2 a week, then daily for the last 30 days; the answer 60 days old.
const DOUBLING = events('vomit', [...everyNth(4, 120, 30), ...everyNth(1, 29, 0)])
// r2's row: an incomplete read at r1 skipped the step, so r2 lapsed the old answer (D4 re-check)
// and wrote `raised` with the lapse and no marker. The marker r0 wrote is gone from the cache.
const r2Row = [{ rank: 0, finding: { type: 'symptom_chronicity', symptomType: 'vomit', priorityClass: 'safety', careState: { state: 'raised', ackId: null, lapsed: ['a'] } } }]
const daysAgoOf = (key: string) => Math.round((Date.UTC(2026, 8, 30) - Date.parse(`${key}T00:00:00Z`)) / DAY)

Deno.test('CUL-1600 r0→r3: the marker is rebuilt from the record, so an answer about an older visit cannot quiet a doubling', () => {
  const a = ack({ id: 'a', daysAgo: 60 })
  // r2: the old answer lapsed, the concern asks, and the rebuilt marker is on the row.
  const r2 = stateOf({ symptoms: DOUBLING, acks: [a], priorFindings: [{ rank: 0, finding: { type: 'symptom_chronicity', symptomType: 'vomit', priorityClass: 'safety' } }], priorGeneratedAtMs: NOW_MS - DAY })
  assertStrictEquals(r2.state, 'raised')
  assert(typeof r2.raisedAgainOn === 'string', 'r2 carries the rebuilt marker')
  assertStrictEquals(r2.raisedAgainOn, '2026-09-10', 'the persistence day of the doubling, from the record')
  const reRaisedDaysAgo = daysAgoOf(r2.raisedAgainOn!)
  // r3: the owner writes a visit anchored before the re-raise. Still back, named by its day.
  const oldVisit = ack({ id: 'v', daysAgo: 0, source: 'visit_answer', anchorOn: dayOf(reRaisedDaysAgo + 1), createdAt: at(0, 13) })
  const r3 = stateOf({ symptoms: DOUBLING, acks: [a, oldVisit], priorFindings: r2Row, priorGeneratedAtMs: NOW_MS - DAY })
  assertEquals([r3.state, r3.ackId, r3.raisedAgainOn], ['raised_again', 'v', r2.raisedAgainOn])
  // The same with no prior row at all (the read failed): the record alone holds it.
  assertStrictEquals(stateOf({ symptoms: DOUBLING, acks: [a, oldVisit] }).state, 'raised_again')
  // Control: a visit on the re-raise day, written after it, is an answer.
  const visit = ack({ id: 'w', daysAgo: 0, source: 'visit_answer', anchorOn: dayOf(reRaisedDaysAgo), createdAt: at(0, 13) })
  assertStrictEquals(stateOf({ symptoms: DOUBLING, acks: [a, visit], priorFindings: r2Row, priorGeneratedAtMs: NOW_MS - DAY }).state, 'with_vet')
  // Control: with no re-raise in the record, no marker is invented.
  assertStrictEquals('raisedAgainAt' in stateOf({ symptoms: STABLE, acks: [a, oldVisit], priorFindings: r2Row, priorGeneratedAtMs: NOW_MS - DAY }), false)
})

Deno.test('CUL-1600: a re-raise the step would never have tested (a newer answer was live) never latches', () => {
  // Diarrhea once 80 days ago, then on two days 55 and 50 days ago. Against the 120-day answer it
  // is a new co-sign on day −50; against the 65-day answer it is not new (day −80 is within 28 days
  // of its anchor), and from day −65 that newer answer was the one the step tested.
  const symptoms = [...STABLE, ...events('diarrhea', [80, 55, 50])]
  const a = ack({ id: 'a', daysAgo: 120 })
  const k = ack({ id: 'k', daysAgo: 65 })
  const s = stateOf({ symptoms, acks: [a, k], record: { history: null } })
  assertEquals([s.state, s.ackId, 'raisedAgainAt' in s], ['with_vet', 'k', false])
  // Undone before day −50: the older answer was the live one, its re-raise stands, and an answer
  // about a visit before it does not quiet it.
  const undo: AckFact = { ...ack({ id: 'u', daysAgo: 60 }), retracts: 'k' }
  const oldVisit = ack({ id: 'v', daysAgo: 0, source: 'visit_answer', anchorOn: dayOf(52), createdAt: at(0, 13) })
  assertStrictEquals(stateOf({ symptoms, acks: [a, k, undo, oldVisit] }).state, 'raised_again')
})

Deno.test('CUL-1600 residual 2: the marker\'s own day decides, not this run\'s reading of the instant', () => {
  // Auckland: 12:30 UTC on Sep 25 is 00:30 on Sep 26. This run fell back to UTC.
  const marker = '2026-09-25T12:30:00.000Z'
  const row = [{ rank: 0, finding: { type: 'symptom_chronicity', symptomType: 'vomit', priorityClass: 'safety', careState: { state: 'raised_again', lapsed: [], ackId: 'a', reason: 'rate', raisedAgainAt: marker, raisedAgainOn: '2026-09-26' } } }]
  const eve = ack({ id: 'v', daysAgo: 0, source: 'visit_answer', anchorOn: '2026-09-25', createdAt: at(0, 13) })
  const s = stateOf({ symptoms: STABLE, acks: [ack({ id: 'a', daysAgo: 40 }), eve], priorFindings: row, priorGeneratedAtMs: NOW_MS - DAY })
  assertEquals([s.state, s.raisedAgainAt, s.raisedAgainOn], ['raised_again', marker, '2026-09-26'])
})

Deno.test('CUL-3569: a stored day far before its own instant never lets an old visit clear the return', () => {
  // Proven by mutation: taking the stored day whenever it reads reds the first four rows, and always
  // taking the instant's day reds the last two.
  const marker = at(5, 21)
  const answered = (on: string, visitDaysAgo: number, where: 'state' | 'latch') => {
    const held = where === 'state'
      ? { careState: { state: 'raised_again', lapsed: [], ackId: 'a', reason: 'rate', raisedAgainAt: marker, raisedAgainOn: on } }
      : { careCarry: { lapsed: [], reason: 'rate' }, raisedAgainLatch: { at: marker, on } }
    const row = [{ rank: 0, finding: { type: 'symptom_chronicity', symptomType: 'vomit', priorityClass: 'safety', ...held } }]
    const v = ack({ id: 'v', daysAgo: 0, source: 'visit_answer', anchorOn: dayOf(visitDaysAgo), createdAt: at(0, 13) })
    const s = stateOf({ symptoms: STABLE, acks: [ack({ id: 'a', daysAgo: 40 }), v], priorFindings: row, priorGeneratedAtMs: NOW_MS - DAY })
    return [s.state, s.raisedAgainAt, s.raisedAgainOn]
  }
  for (const where of ['state', 'latch'] as const) {
    assertEquals(answered('2026-01-01', 12, where), ['raised_again', marker, dayOf(5)], where)
    assertEquals(answered(dayOf(7), 7, where), ['raised_again', marker, dayOf(5)], `${where}: two days before`)
    // A visit from the day it came back still answers it.
    assertEquals(answered('2026-01-01', 5, where)[0], 'with_vet', where)
    // One day either way is the owner's zone, and a later day is louder: both stand as stored.
    assertEquals(answered(dayOf(6), 6, where), ['with_vet', marker, dayOf(6)], `${where}: one day before`)
    assertEquals(answered(dayOf(2), 4, where), ['raised_again', marker, dayOf(2)], `${where}: a later day`)
  }
})

Deno.test('CUL-1600 residual 3: each lane resolves its own marker before the latest wins', () => {
  const gen = NOW_MS - DAY
  // The worsening lane carries an early marker; the chronicity lane says raised_again with none.
  // The marked lane comes first: the old reader pooled it, then skipped the fallback.
  const row = [
    { rank: 0, finding: { type: 'symptom_worsening', symptomType: 'vomit', priorityClass: 'safety', careState: { state: 'with_vet', lapsed: [], ackId: 'a', raisedAgainAt: at(30, 21) } } },
    { rank: 1, finding: { type: 'symptom_chronicity', symptomType: 'vomit', priorityClass: 'safety', careState: { state: 'raised_again', lapsed: [], ackId: 'a', reason: 'rate' } } },
  ]
  const visit = ack({ id: 'v', daysAgo: 0, source: 'visit_answer', anchorOn: dayOf(10), createdAt: at(0, 13) })
  const s = stateOf({ symptoms: STABLE, acks: [ack({ id: 'a', daysAgo: 40 }), visit], priorFindings: row, priorGeneratedAtMs: gen })
  assertEquals([s.state, s.raisedAgainAt], ['raised_again', new Date(gen).toISOString()])
})

Deno.test('CUL-1600 residual 4: a trial answer is about the trial\'s start, whatever day it names', () => {
  const marker = at(5, 21)
  const t = ack({ id: 't', daysAgo: 0, source: 'vet_started_trial', anchorOn: dayOf(0), createdAt: at(0, 13), trial: { startedOn: dayOf(10), endedOn: null, initialTargetDays: 56 } })
  const s = stateOf({ symptoms: STABLE, acks: [ack({ id: 'a', daysAgo: 40 }), t], priorFindings: reRaisedRow('raised_again', marker), priorGeneratedAtMs: NOW_MS - DAY })
  assertStrictEquals(s.state, 'raised_again')
  // A trial started on or after the re-raise day still answers it.
  const t2 = ack({ ...t, id: 't2', daysAgo: 0, trial: { startedOn: dayOf(4), endedOn: null, initialTargetDays: 56 } })
  assertStrictEquals(stateOf({ symptoms: STABLE, acks: [ack({ id: 'a', daysAgo: 40 }), t2], priorFindings: reRaisedRow('raised_again', marker), priorGeneratedAtMs: NOW_MS - DAY }).state, 'with_vet')
})

Deno.test('CUL-1600 residual 5: a held latch with nothing new names the day it came back', () => {
  const s = stateOf({ symptoms: STABLE, acks: [ack({ id: 'a', daysAgo: 40 })], priorFindings: reRaisedRow('raised_again', at(5, 21)), priorGeneratedAtMs: NOW_MS - DAY })
  assertEquals([s.state, s.backLine], ['raised_again', 'Back since Sep 25.'])
  assert(s.text!.startsWith('Back since Sep 25. '), s.text!)
  assertStrictEquals(careClaimReason(s.text!), null)
})

Deno.test('CUL-1600: a skipped run\'s bare latch is read as a held marker, with no state', () => {
  const marker = at(5, 21)
  const stamped = [{ rank: 0, finding: { type: 'symptom_chronicity', symptomType: 'vomit', priorityClass: 'safety', raisedAgainLatch: { at: marker, on: dayOf(5) } } }]
  const oldVisit = ack({ id: 'v', daysAgo: 0, source: 'visit_answer', anchorOn: dayOf(10), createdAt: at(0, 13) })
  const s = stateOf({ symptoms: STABLE, acks: [ack({ id: 'a', daysAgo: 40 }), oldVisit], priorFindings: stamped, priorGeneratedAtMs: NOW_MS - DAY })
  // The old answer lapses (continuity unknown, D4), the older visit does not answer the latch.
  assertEquals([s.state, s.ackId, s.raisedAgainAt], ['raised_again', 'v', marker])
})

Deno.test('CUL-1600 adversarial #2: a re-raise that surfaces when a newer answer ends is rebuilt, prior row or none', () => {
  // Once every 14 days, then twice a day every third day from day −80 (under the dense floor).
  const rec = [...events('vomit', everyNth(14, 170, 81)), ...events('vomit', everyNth(3, 80, 0), 8), ...events('vomit', everyNth(3, 80, 0), 18)]
  const a = ack({ id: 'A', daysAgo: 45, source: 'visit_answer', anchorOn: dayOf(100) })
  // An eight-week trial from day −44 with a 34-day target covers A's first trigger, then ends.
  const b = ack({ id: 'B', daysAgo: 44, source: 'vet_started_trial', anchorOn: dayOf(44), trial: { startedOn: dayOf(44), endedOn: null, initialTargetDays: 34 } })
  const c = ack({ id: 'C', daysAgo: 0, source: 'visit_answer', anchorOn: dayOf(12), createdAt: at(0, 13) })
  assertStrictEquals(stateOf({ symptoms: rec, acks: [a, b], nowMs: NOW_MS - 12 * DAY }).state, 'with_vet', 'during the trial')
  const s = stateOf({ symptoms: rec, acks: [a, b, c] })
  assertEquals([s.state, s.raisedAgainOn], ['raised_again', dayOf(10)], 'back from the day the trial ended, though no prior row says so')
  // A visit from after the trial ended answers it.
  const d = ack({ id: 'D', daysAgo: 0, source: 'visit_answer', anchorOn: dayOf(5), createdAt: at(0, 13) })
  assertStrictEquals(stateOf({ symptoms: rec, acks: [a, b, d] }).state, 'with_vet')
})

Deno.test('CUL-1600 adversarial #3: markers combine field by field, so a prior row\'s earlier day never wins', () => {
  const a = ack({ id: 'a', daysAgo: 60 })
  const base = stateOf({ symptoms: DOUBLING, acks: [a], priorFindings: [{ rank: 0, finding: { type: 'symptom_chronicity', symptomType: 'vomit', priorityClass: 'safety' } }], priorGeneratedAtMs: NOW_MS - DAY })
  const d = daysAgoOf(base.raisedAgainOn!)
  // A later instant beside a day forty days earlier: the owner-writable row trying to quiet it.
  const forged = [{ rank: 0, finding: { type: 'symptom_chronicity', symptomType: 'vomit', priorityClass: 'safety', careState: { state: 'with_vet', ackId: 'a', lapsed: [], raisedAgainAt: new Date(Date.parse(base.raisedAgainAt!) + 3_600_000).toISOString(), raisedAgainOn: dayOf(d + 40) } } }]
  const v = ack({ id: 'v', daysAgo: 0, source: 'visit_answer', anchorOn: dayOf(d + 10), createdAt: at(0, 13) })
  const s = stateOf({ symptoms: DOUBLING, acks: [a, v], priorFindings: forged, priorGeneratedAtMs: NOW_MS - DAY })
  assertEquals([s.state, s.raisedAgainOn], ['raised_again', base.raisedAgainOn])
})

Deno.test('CUL-1600: the rebuilt marker is the local day in the owner\'s zone, and names its reason', () => {
  const a = ack({ id: 'a', daysAgo: 60 })
  const gone = [{ rank: 0, finding: { type: 'symptom_chronicity', symptomType: 'vomit', priorityClass: 'safety' } }]
  const utc = stateOf({ symptoms: DOUBLING, acks: [a], priorFindings: gone, priorGeneratedAtMs: NOW_MS - DAY })
  assertEquals([utc.raisedAgainOn, utc.raisedAgainAt], ['2026-09-10', '2026-09-10T00:00:00.000Z'])
  const nz = careStateOf(EN9_CARE_STATE_STEP([{ rank: 0, finding: chronicity() }], { ...args({ symptoms: DOUBLING, acks: [a], priorFindings: gone, priorGeneratedAtMs: NOW_MS - DAY }), timezone: 'Pacific/Auckland' })[0].finding)!
  assertEquals([nz.raisedAgainOn, nz.raisedAgainAt], ['2026-09-11', '2026-09-10T12:00:00.000Z'], 'local midnight in Auckland')
  // The held latch keeps the reason the record found, not a default.
  const oldVisit = ack({ id: 'v', daysAgo: 0, source: 'visit_answer', anchorOn: dayOf(25), createdAt: at(0, 13) })
  const held = stateOf({ symptoms: DOUBLING, acks: [a, oldVisit], priorFindings: r2Row, priorGeneratedAtMs: NOW_MS - DAY })
  assertEquals([held.state, held.reason], ['raised_again', 'dense'])
})

Deno.test('CUL-1600: a stand-in day names no date in the copy', () => {
  // A pre-marker raised_again row: its generation time is an upper bound, never "since" a day.
  const s = stateOf({ symptoms: STABLE, acks: [ack({ id: 'a', daysAgo: 40 })], priorFindings: reRaisedRow('raised_again', undefined), priorGeneratedAtMs: NOW_MS - 3 * DAY })
  assertEquals([s.state, s.backLine], ['raised_again', 'Still back.'])
  // A day after today is a row nobody honest wrote: louder, never dated.
  const future = [{ rank: 0, finding: { type: 'symptom_chronicity', symptomType: 'vomit', priorityClass: 'safety', careState: { state: 'raised_again', lapsed: [], ackId: 'a', raisedAgainAt: at(-5, 12), raisedAgainOn: dayOf(-5) } } }]
  const f = stateOf({ symptoms: STABLE, acks: [ack({ id: 'a', daysAgo: 40 })], priorFindings: future, priorGeneratedAtMs: NOW_MS - DAY })
  assertEquals([f.state, f.backLine], ['raised_again', 'Still back.'])
})

Deno.test('CUL-1600 adversarial round 2 F3: a trial written before it starts covers nothing until it starts', () => {
  const rec = [...events('vomit', everyNth(14, 170, 81)), ...events('vomit', everyNth(3, 80, 0), 8), ...events('vomit', everyNth(3, 80, 0), 18)]
  const a = ack({ id: 'A', daysAgo: 45, source: 'visit_answer', anchorOn: dayOf(100) })
  // Written on day −44 for a trial starting on day −30: until then the step tested A.
  const b = ack({ id: 'B', daysAgo: 44, source: 'vet_started_trial', anchorOn: dayOf(30), trial: { startedOn: dayOf(30), endedOn: null, initialTargetDays: 56 } })
  const s = stateOf({ symptoms: rec, acks: [a, b] })
  assertEquals([s.state, s.raisedAgainOn], ['raised_again', '2026-08-23'], 'A\'s re-raise, with no prior row')
  // The issue's shape: a skipped night with no stamp, D4 lapses both, then a visit before the re-raise.
  const skipped = [{ rank: 0, finding: { type: 'symptom_chronicity', symptomType: 'vomit', priorityClass: 'safety' } }]
  const v = ack({ id: 'v', daysAgo: 0, source: 'visit_answer', anchorOn: dayOf(40), createdAt: at(0, 13) })
  assertStrictEquals(stateOf({ symptoms: rec, acks: [a, b, v], priorFindings: skipped, priorGeneratedAtMs: NOW_MS - DAY }).state, 'raised_again')
})

Deno.test('CUL-1600 adversarial round 2 F1: a course stopped with no end date keeps its own re-raise, and covers only to its last dose', () => {
  const course = (id: string, daysAgo: number, status: string, lastDoseDaysAgo: number) =>
    ack({ id, daysAgo, source: 'vet_started_course', anchorOn: dayOf(daysAgo), course: { drugLabel: 'Cerenia', startedOn: dayOf(daysAgo), endedOn: null, status, hasTarget: true, lastDoseAt: at(lastDoseDaysAgo) } })
  const visit = (anchorDaysAgo: number) => ack({ id: 'v', daysAgo: 0, source: 'visit_answer', anchorOn: dayOf(anchorDaysAgo), createdAt: at(0, 13) })
  // Its own re-raise (the doubling, while it ran) survives the stop: a visit before it does not answer it.
  for (const status of ['stopped', 'completed']) {
    const s = stateOf({ symptoms: DOUBLING, acks: [course('a', 60, status, 8), visit(25)] })
    assertStrictEquals(s.state, 'raised_again', `${status} with no end date`)
  }
  // As the newer answer it covers the older one only to its last dose (day −6), then the older one's re-raise surfaces.
  const s = stateOf({ symptoms: DOUBLING, acks: [ack({ id: 'a', daysAgo: 60 }), course('b', 30, 'stopped', 6), ack({ id: 'c', daysAgo: 0, source: 'visit_answer', anchorOn: dayOf(12), createdAt: at(0, 13) })] })
  assertEquals([s.state, s.raisedAgainOn], ['raised_again', '2026-09-25'], 'the day after its last dose')
})

// ── A booked visit quiets "worth booking" (CUL-2652, ruled 2026-11-07) ──

const apptAt = (over: Partial<CareRecord['appointments'][number]> & { daysAhead: number; hour?: number }): CareRecord['appointments'][number] => ({
  id: over.id ?? `appt-${over.daysAhead}`,
  scheduledAt: over.scheduledAt ?? at(-over.daysAhead, over.hour ?? 15),
  cancelledAt: over.cancelledAt ?? null,
  deletedAt: over.deletedAt ?? null,
  possibleRecheckPhantom: over.possibleRecheckPhantom ?? false,
  attendance: over.attendance ?? 'unlinked',
})
const worsening = (sign: SymptomType = 'vomit'): Finding =>
  ({ type: 'symptom_worsening', priorityClass: 'safety', symptomType: sign, tier: 'firm', currentDays: 4, priorDays: 1, windowDays: 7 } as unknown as Finding)
const weight = (): Finding =>
  ({ type: 'weight_loss', priorityClass: 'safety', tier: 'firm', latestDay: dayOf(20) } as unknown as Finding)
const BOOKED_DOUBLING = events('vomit', [...everyNth(3.5, 170, 22).map(Math.round), ...range(20, 0).filter((d) => d % 7 !== 0)])

Deno.test('CUL-2652: Nyx on Nov 7, a raised concern with a visit booked a week out goes quiet and names the sign', () => {
  const rows = step({
    findings: [burden(), chronicity('vomit'), chronicity('cough')],
    symptoms: [...STABLE, ...events('cough', everyNth(7, 160), 9)],
    record: { appointments: [apptAt({ id: 'nov-14', daysAhead: 7 })] },
  })
  const vomit = careStateOf(rows.find((r) => r.finding.type === 'symptom_chronicity' && r.finding.symptomType === 'vomit')!.finding)!
  assertStrictEquals(vomit.state, 'visit_booked')
  assertStrictEquals(vomit.text, 'A vet visit is booked for Oct 7. Worth mentioning Nyx\'s vomiting.')
  assertEquals(vomit.bookedVisit, { on: '2026-10-07', appointmentId: 'nov-14', passed: false })
  assertStrictEquals(vomit.ackId, null, 'a booking is not an answer: nothing is acknowledged')
  // CUL-2898: cough sits outside ④'s lane, so no read can say it is not rising: the booking leaves
  // its ask standing, with the date beside it.
  const cough = careStateOf(rows.find((r) => r.finding.type === 'symptom_chronicity' && r.finding.symptomType === 'cough')!.finding)!
  assertStrictEquals(cough.state, 'raised')
  assertStrictEquals(cough.text, null)
  assertEquals(cough.bookedVisit, { on: '2026-10-07', appointmentId: 'nov-14', passed: false })
  // The escalation leads, keeps its type, tier and every field, and gains only the date (AC-3).
  assertStrictEquals(rows[0].finding.type, 'symptom_burden')
  const { bookedVisit, ...rest } = rows[0].finding as unknown as Record<string, unknown>
  assertEquals(rest, burden() as unknown as Record<string, unknown>)
  assertEquals(bookedVisit, { on: '2026-10-07', appointmentId: 'nov-14', passed: false })
  assertStrictEquals('careState' in rows[0].finding, false, 'an escalation never carries a care state')
})

Deno.test('CUL-2652 guard = A: only a standing visit within 30 days quiets the ask', () => {
  const s = (a: ReturnType<typeof apptAt>) => stateOf({ symptoms: STABLE, record: { appointments: [a] } })
  assertStrictEquals(s(apptAt({ daysAhead: 0 })).state, 'visit_booked', 'a visit today')
  assertStrictEquals(s(apptAt({ daysAhead: 30 })).state, 'visit_booked', 'the horizon is inclusive')
  assertStrictEquals(s(apptAt({ daysAhead: 31 })).state, 'raised', 'a visit further out leaves the ask standing')
  assertStrictEquals(s(apptAt({ daysAhead: 7, cancelledAt: at(1) })).state, 'raised', 'cancelled')
  assertStrictEquals(s(apptAt({ daysAhead: 7, deletedAt: at(1) })).state, 'raised', 'deleted')
  assertStrictEquals(s(apptAt({ daysAhead: 7, scheduledAt: 'not a date' })).state, 'raised', 'a malformed date')
  assertStrictEquals(stateOf({ symptoms: STABLE }).state, 'raised', 'no appointment')
  assertStrictEquals('bookedVisit' in stateOf({ symptoms: STABLE }), false, 'no booking writes no key')
})

// ── CUL-2793: a booking the old recheck wheel may have made up never quiets anything ──

Deno.test('CUL-2793: a reason-recheck booking never quiets a raised concern, upcoming or just passed; a real one beside it still does', () => {
  const phantom = (daysAhead: number) => apptAt({ id: `phantom-${daysAhead}`, daysAhead, possibleRecheckPhantom: true })
  for (const d of [0, 7, 30, -1, -7]) {
    const s = stateOf({ symptoms: STABLE, record: { appointments: [phantom(d)] } })
    assertStrictEquals(s.state, 'raised', `a phantom ${d} days out`)
    assertStrictEquals('bookedVisit' in s, false, 'a phantom names no booked visit')
  }
  // A real booking still quiets, and the phantom beside it (sooner) is never the one named.
  const both = stateOf({ symptoms: STABLE, record: { appointments: [phantom(3), apptAt({ id: 'real', daysAhead: 12 })] } })
  assertStrictEquals(both.state, 'visit_booked')
  assertEquals(both.bookedVisit, { on: '2026-10-12', appointmentId: 'real', passed: false })
})

Deno.test('CUL-2793: a reason-recheck booking never quiets the weight card, and never adds a date to an escalation', () => {
  const p = apptAt({ daysAhead: 7, possibleRecheckPhantom: true })
  assertEquals(step({ findings: [weight()], symptoms: STABLE, record: { appointments: [p] } })[0].finding, weight())
  const rows = step({ findings: [burden(), chronicity()], symptoms: STABLE, record: { appointments: [p] } })
  assertEquals(rows[0].finding, burden())
  assertStrictEquals(careStateOf(rows[1].finding)!.state, 'raised')
})

Deno.test('CUL-2793 adv #1: a reason-recheck visit never quiets, but still SPENDS the quiet window (loud on both sides)', () => {
  // An unanswered reason-recheck visit 20 days ago may be a real recheck the owner booked and
  // attended: it spends ruling A's one window, so the real booking 9 days out does not re-quiet it.
  const spent = [apptAt({ id: 'p', daysAhead: -20, possibleRecheckPhantom: true }), apptAt({ id: 'next', daysAhead: 9 })]
  assertStrictEquals(stateOf({ symptoms: STABLE, record: { appointments: spent } }).state, 'raised')
  // The weight card the same way.
  const w = step({ findings: [weight()], symptoms: STABLE, record: { appointments: [apptAt({ id: 'p', daysAhead: -10, possibleRecheckPhantom: true }), apptAt({ id: 'next', daysAhead: 5 })] } })[0].finding
  assertEquals(w, weight(), 'the weight card asks: no care state written')
  // A cancelled one still never spends it.
  const cancelled = [apptAt({ id: 'p', daysAhead: -20, possibleRecheckPhantom: true, cancelledAt: at(19) }), apptAt({ id: 'next', daysAhead: 9 })]
  assertStrictEquals(stateOf({ symptoms: STABLE, record: { appointments: cancelled } }).state, 'visit_booked')
})

Deno.test('CUL-2793 adv #2: a reason-recheck booking sooner than a real one drops the call-before date, never moves it later', () => {
  const phantomFirst = { appointments: [apptAt({ id: 'p', daysAhead: 15, possibleRecheckPhantom: true }), apptAt({ id: 'real', daysAhead: 24 })] }
  // A re-raise keeps its ask and carries no date at all (main named the 15th; the 24th would be a delay).
  const again = stateOf({ symptoms: BOOKED_DOUBLING, acks: [ack({ daysAgo: 60 })], record: phantomFirst })
  assertStrictEquals(again.state, 'raised_again')
  assertStrictEquals('bookedVisit' in again, false)
  // An escalation the same way: untouched.
  const rows = step({ findings: [burden(), chronicity()], symptoms: STABLE, record: phantomFirst })
  assertEquals(rows[0].finding, burden())
  // The quiet concern still names the real booking (a quiet state is not a deadline).
  assertEquals(careStateOf(rows[1].finding)!.bookedVisit, { on: '2026-10-24', appointmentId: 'real', passed: false })
  // A phantom AFTER the real booking changes nothing: the real date stands beside the ask.
  const realFirst = stateOf({ symptoms: BOOKED_DOUBLING, acks: [ack({ daysAgo: 60 })], record: { appointments: [apptAt({ id: 'real', daysAhead: 7 }), apptAt({ id: 'p', daysAhead: 15, possibleRecheckPhantom: true })] } })
  assertEquals(realFirst.bookedVisit, { on: '2026-10-07', appointmentId: 'real', passed: false })
  // A phantom on the SAME day is no delay: the real date stands.
  const sameDay = stateOf({ symptoms: BOOKED_DOUBLING, acks: [ack({ daysAgo: 60 })], record: { appointments: [apptAt({ id: 'p', daysAhead: 7, hour: 9, possibleRecheckPhantom: true }), apptAt({ id: 'real', daysAhead: 7 })] } })
  assertEquals(sameDay.bookedVisit, { on: '2026-10-07', appointmentId: 'real', passed: false })
  // A cancelled phantom before it drops nothing.
  const cancelled = stateOf({ symptoms: BOOKED_DOUBLING, acks: [ack({ daysAgo: 60 })], record: { appointments: [apptAt({ id: 'p', daysAhead: 3, possibleRecheckPhantom: true, cancelledAt: at(1) }), apptAt({ id: 'real', daysAhead: 7 })] } })
  assertEquals(cancelled.bookedVisit, { on: '2026-10-07', appointmentId: 'real', passed: false })
})

Deno.test('CUL-2793: a fact that does not say it is a real booking counts as a phantom (errs loud)', () => {
  const base = apptAt({ daysAhead: 7 })
  const unsaid = { ...base, possibleRecheckPhantom: undefined as unknown as boolean }
  const asText = { ...base, possibleRecheckPhantom: 'false' as unknown as boolean }
  const { possibleRecheckPhantom: _drop, ...absent } = base
  for (const [name, a] of [['undefined', unsaid], ['the string false', asText], ['the key absent', absent]] as const) {
    assertStrictEquals(stateOf({ symptoms: STABLE, record: { appointments: [a as typeof base] } }).state, 'raised', name)
  }
})

Deno.test('CUL-2793: isPossibleRecheckPhantom is the client rule (reason "recheck", trimmed, any case)', () => {
  for (const r of ['recheck', 'Recheck', ' RECHECK ']) assertStrictEquals(isPossibleRecheckPhantom(r), true, r)
  for (const r of [null, undefined, '', 'rechecks', 'dental', 'recheck ears']) assertStrictEquals(isPossibleRecheckPhantom(r), false, String(r))
})

Deno.test('CUL-2652 frame 3 D: the week after the visit stays quiet and asks how it went; day 8 asks again', () => {
  const s = (daysAgo: number) => stateOf({ symptoms: STABLE, record: { appointments: [apptAt({ id: 'v', daysAhead: -daysAgo })] } })
  const day1 = s(1)
  assertStrictEquals(day1.state, 'visit_booked')
  assertStrictEquals(day1.text, "Nyx's vomiting: the Sep 29 visit has passed, and how it went isn't recorded yet.")
  assertEquals(day1.bookedVisit, { on: '2026-09-29', appointmentId: 'v', passed: true })
  assertStrictEquals(s(7).state, 'visit_booked')
  assertStrictEquals(s(8).state, 'raised', 'unanswered past the week, the ask returns')
  // An upcoming visit wins over one just passed.
  const both = stateOf({ symptoms: STABLE, record: { appointments: [apptAt({ id: 'past', daysAhead: -2 }), apptAt({ id: 'next', daysAhead: 12 })] } })
  assertEquals(both.bookedVisit, { on: '2026-10-12', appointmentId: 'next', passed: false })
})

Deno.test('CUL-2652 ruling A: a worsening card keeps its ask over a booking, and carries the upcoming date only', () => {
  const rows = step({ findings: [worsening(), chronicity()], symptoms: STABLE, record: { appointments: [apptAt({ daysAhead: 7 })] } })
  const w = careStateOf(rows.find((r) => r.finding.type === 'symptom_worsening')!.finding)!
  assertStrictEquals(w.state, 'raised')
  assertStrictEquals(w.text, null, "the lane's own sentence stands")
  assertEquals(w.bookedVisit, { on: '2026-10-07', appointmentId: 'appt-7', passed: false })
  assertStrictEquals(careStateOf(rows.find((r) => r.finding.type === 'symptom_chronicity')!.finding)!.state, 'visit_booked')
  // The worsening card ranks above the quiet chronicity card.
  assert(rows.findIndex((r) => r.finding.type === 'symptom_worsening') < rows.findIndex((r) => r.finding.type === 'symptom_chronicity'))
  // Once the visit has passed, the worsening card is plainly raised: no date to call before.
  const after = careStateOf(step({ findings: [worsening()], symptoms: STABLE, record: { appointments: [apptAt({ daysAhead: -2 })] } })[0].finding)!
  assertStrictEquals(after.state, 'raised')
  assertStrictEquals('bookedVisit' in after, false)
})

Deno.test('CUL-2652: a re-raise punches straight through a booking and keeps its ask, with the date beside it', () => {
  const s = stateOf({ symptoms: BOOKED_DOUBLING, acks: [ack({ daysAgo: 60 })], record: { appointments: [apptAt({ daysAhead: 7 })] } })
  assertStrictEquals(s.state, 'raised_again')
  assertEquals(s.bookedVisit, { on: '2026-10-07', appointmentId: 'appt-7', passed: false })
  // With no answer at all, the burden card stays the net: it is never quieted (AC-3).
  const rows = step({ findings: [burden(), chronicity()], symptoms: BOOKED_DOUBLING, record: { appointments: [apptAt({ daysAhead: 7 })] } })
  assertStrictEquals(rows[0].finding.type, 'symptom_burden')
  assertStrictEquals((rows[0].finding as { tier?: string }).tier, 'today')
})

Deno.test('CUL-2652 ruling 4 = A: the weight card goes quiet on a booking and is untouched without one', () => {
  const booked = careStateOf(step({ findings: [weight()], symptoms: STABLE, record: { appointments: [apptAt({ daysAhead: 7 })] } })[0].finding)!
  assertStrictEquals(booked.state, 'visit_booked')
  assertStrictEquals(booked.text, "A vet visit is booked for Oct 7. Worth mentioning Nyx's weight.")
  const none = step({ findings: [weight()], symptoms: STABLE })[0].finding
  assertEquals(none, weight(), 'no booking: the weight card is the shipped one, no care state written')
  const far = step({ findings: [weight()], symptoms: STABLE, record: { appointments: [apptAt({ daysAhead: 45 })] } })[0].finding
  assertEquals(far, weight())
})

Deno.test('CUL-2652: an insight is untouched by a booking, and no booking leaves every finding as it was', () => {
  const rows = step({ findings: [burden(), insight()], symptoms: STABLE, record: { appointments: [apptAt({ daysAhead: 7 })] } })
  assertEquals(rows[1].finding, insight())
  const plain = step({ findings: [burden(), insight()], symptoms: STABLE })
  assertEquals(plain.map((r) => r.finding), [burden(), insight()])
})

Deno.test('CUL-2652: the 30 days are LOCAL days (a Los Angeles owner, an evening visit)', () => {
  // Now is Sep 30, 14:00 in Los Angeles. Oct 30 at 19:00 local is 02:00 UTC on Oct 31.
  const run = (iso: string) =>
    careStateOf(EN9_CARE_STATE_STEP([{ rank: 0, finding: chronicity() }], {
      ...args({ symptoms: STABLE, record: { appointments: [{ id: 'x', scheduledAt: iso, cancelledAt: null, deletedAt: null, possibleRecheckPhantom: false, attendance: 'unlinked' }] } }),
      timezone: 'America/Los_Angeles',
    })[0].finding)!
  const in30 = run('2026-10-31T02:00:00.000Z')
  assertStrictEquals(in30.state, 'visit_booked', 'Oct 30 local is day 30')
  assertStrictEquals(in30.bookedVisit?.on, '2026-10-30')
  assertStrictEquals(run('2026-10-31T08:00:00.000Z').state, 'raised', 'Oct 31 local is day 31')
})

// ── CUL-2652, adversarial pass 1 ──

Deno.test('CUL-2652 adv #2: a passed visit before the concern began never quiets it; one after it does', () => {
  const late = { ...chronicity(), firstOnsetIso: at(5) } as Finding
  const before = stateOf({ findings: [late], symptoms: STABLE, record: { appointments: [apptAt({ daysAhead: -6 })] } })
  assertStrictEquals(before.state, 'raised', 'a vaccine visit six days before a new course')
  const after = stateOf({ findings: [late], symptoms: STABLE, record: { appointments: [apptAt({ daysAhead: -3 })] } })
  assertStrictEquals(after.state, 'visit_booked')
  // The weight card the same way, by its latest reading's day.
  const w = { ...weight(), latestDay: dayOf(4) } as Finding
  assertEquals(step({ findings: [w], symptoms: STABLE, record: { appointments: [apptAt({ daysAhead: -6 })] } })[0].finding, w)
  assertStrictEquals(careStateOf(step({ findings: [w], symptoms: STABLE, record: { appointments: [apptAt({ daysAhead: -2 })] } })[0].finding)!.state, 'visit_booked')
})

Deno.test('CUL-2652 ruling A: one quiet window per course; a visit whose week passed unanswered spends it', () => {
  // A cat on a monthly injection: a visit 20 days ago (unanswered), the next one 9 days out.
  const monthly = [apptAt({ id: 'past', daysAhead: -20 }), apptAt({ id: 'next', daysAhead: 9 })]
  assertStrictEquals(stateOf({ symptoms: STABLE, record: { appointments: monthly } }).state, 'raised', 'the ask returns, and the next booking does not quiet it')
  // Day 7 after is still the open week; day 8 spends it.
  assertStrictEquals(stateOf({ symptoms: STABLE, record: { appointments: [apptAt({ daysAhead: -7 }), apptAt({ id: 'n', daysAhead: 9 })] } }).state, 'visit_booked')
  assertStrictEquals(stateOf({ symptoms: STABLE, record: { appointments: [apptAt({ daysAhead: -8 }), apptAt({ id: 'n', daysAhead: 9 })] } }).state, 'raised')
  // A cancelled visit ("It didn't") never spends the window; neither does one before the course began.
  assertStrictEquals(stateOf({ symptoms: STABLE, record: { appointments: [apptAt({ daysAhead: -20, cancelledAt: at(19) }), apptAt({ id: 'n', daysAhead: 9 })] } }).state, 'visit_booked')
  const late = { ...chronicity(), firstOnsetIso: at(15) } as Finding
  assertStrictEquals(stateOf({ findings: [late], symptoms: STABLE, record: { appointments: [apptAt({ daysAhead: -20 }), apptAt({ id: 'n', daysAhead: 9 })] } }).state, 'visit_booked')
  // "Talked about it" writes an answer, and the concern leaves this path for with_vet / recheck_booked.
  const answered = stateOf({ symptoms: STABLE, acks: [ack({ daysAgo: 20, source: 'visit_answer' })], record: { appointments: monthly } })
  assertStrictEquals(answered.state, 'recheck_booked')
  // The weight card the same way, from its latest reading's day.
  const w = { ...weight(), latestDay: dayOf(30) } as Finding
  assertEquals(step({ findings: [w], symptoms: STABLE, record: { appointments: monthly } })[0].finding, w)
})

// ── A skipped run's carry vouches only for what its own prior vouched for (CUL-2662) ──

Deno.test('CUL-2662: priorCareCarry stamps only over a readable, bounded row holding the concern with a care fact or a carry', () => {
  const card = (extra: Record<string, unknown>, priorityClass = 'safety') =>
    ({ rank: 0, text: 'x', finding: { type: 'symptom_chronicity', symptomType: 'vomit', priorityClass, ...extra } })
  const held = [card({ careState: { state: 'with_vet', ackId: 'a1', lapsed: ['old'], reason: 'dense' } })]
  const gen = Date.parse('2026-10-28T16:44:09Z')
  assertEquals([...priorCareCarry(held, gen, false)], [['vomit', { lapsed: ['old'], reason: 'dense' }]])
  // A carry is itself a care fact for the next skip, so a chain of skipped runs carries hop by hop.
  assertEquals([...priorCareCarry([card({ careCarry: { lapsed: ['old'], reason: null } })], gen, false)], [['vomit', { lapsed: ['old'], reason: null }]])
  // Every unknown stamps nothing, so the next full run lapses exactly as before.
  assertStrictEquals(priorCareCarry(held, gen, true).size, 0, 'an unreadable prior (CUL-1663) was vouched for')
  assertStrictEquals(priorCareCarry(held, null, false).size, 0, 'a prior with no generation time was vouched for')
  assertStrictEquals(priorCareCarry(held, Number.NaN, false).size, 0, 'an unparseable generation time was vouched for')
  assertStrictEquals(priorCareCarry(null, gen, false).size, 0, 'a missing row (CUL-1667) was vouched for')
  assertStrictEquals(priorCareCarry({ not: 'a list' }, gen, false).size, 0, 'a row whose findings say nothing was vouched for')
  assertStrictEquals(priorCareCarry([card({})], gen, false).size, 0, 'a concern with no care fact was vouched for')
  assertStrictEquals(priorCareCarry([card({ careState: { state: 'with_vet', lapsed: [] } }, 'insight')], gen, false).size, 0, 'a card that is not a safety concern was vouched for')
  assertStrictEquals(priorCareCarry([card({ careCarry: { lapsed: 'old' } })], gen, false).size, 0, 'a malformed carry was vouched for')
})

Deno.test('CUL-2662: readPriorCare reads a carry as a raised fact holding its lapses, pooled louder with a care state', () => {
  const card = (extra: Record<string, unknown>) => ({ finding: { type: 'symptom_chronicity', symptomType: 'vomit', priorityClass: 'safety', ...extra } })
  assertEquals(readPriorCare([card({ careCarry: { lapsed: ['b', 'a'], reason: 'rate' } })]).get('vomit'), { state: 'raised', ackId: null, reason: 'rate', lapsed: ['b', 'a'] })
  const pooled = readPriorCare([card({ careState: { state: 'raised_again', ackId: null, lapsed: ['x'], reason: 'dense' } }), card({ careCarry: { lapsed: ['y'], reason: null } })]).get('vomit')
  assertEquals(pooled, { state: 'raised_again', ackId: null, reason: 'dense', lapsed: ['x', 'y'] })
  // X4: a care fact or carry on a card that is not a safety concern speaks for no sign.
  const insight = (extra: Record<string, unknown>) => ({ finding: { type: 'symptom_worsening', symptomType: 'vomit', priorityClass: 'insight', ...extra } })
  assertStrictEquals(readPriorCare([insight({ careCarry: { lapsed: [], reason: null } })]).size, 0, 'an insight card\'s carry vouched')
  assertStrictEquals(readPriorCare([insight({ careState: { state: 'with_vet', ackId: 'a', lapsed: [] } })]).size, 0, 'an insight card\'s care state vouched')
})

// ── CUL-2841: a visit answer stands only on an exam ──

Deno.test('CUL-2841: an answer about the Sep 18 exam stands the concern down; corrected to a call, text or email, deleted, missing or unknown, it does not', () => {
  const visitAns = (visit: VisitIn | null, source: 'visit_answer' | 'at_vet_tick' = 'visit_answer') =>
    ack({ id: 'v', daysAgo: 12, source, anchorOn: '2026-09-18', visit })
  const exam = { channel: 'in_clinic', deleted: false }
  for (const source of ['visit_answer', 'at_vet_tick'] as const) {
    const s = stateOf({ symptoms: STABLE, acks: [visitAns(exam, source)] })
    assertEquals([s.state, s.ackId], ['with_vet', 'v'], `${source} on an exam`)
    for (const [why, visit] of [
      ['phone', { channel: 'phone', deleted: false }],
      ['text', { channel: 'text', deleted: false }],
      ['email', { channel: 'email', deleted: false }],
      ['an unknown channel', { channel: 'video', deleted: false }],
      ['a NULL channel', { channel: null, deleted: false }],
      ['a deleted exam', { channel: 'in_clinic', deleted: true }],
      ['no visit found', null],
    ] as [string, VisitIn | null][]) {
      const t = stateOf({ symptoms: STABLE, acks: [visitAns(visit, source)] })
      assertEquals([t.state, t.ackId, t.text], ['raised', null, null], `${source} on ${why}`)
    }
  }
})

Deno.test('CUL-2841: a "my vet knows" answer names no visit and is untouched', () => {
  for (const visit of [null, { channel: 'phone', deleted: false }, { channel: 'in_clinic', deleted: true }]) {
    const s = stateOf({ symptoms: STABLE, acks: [ack({ id: 'k', daysAgo: 12, visit })] })
    assertEquals([s.state, s.ackId], ['with_vet', 'k'])
  }
})

Deno.test('CUL-2841: a corrected call falls back to the older answer, never quieter than it', () => {
  const older = ack({ id: 'k', daysAgo: 40 })
  const call = ack({ id: 'v', daysAgo: 12, source: 'visit_answer', anchorOn: '2026-09-18', visit: { channel: 'phone', deleted: false } })
  const s = stateOf({ symptoms: STABLE, acks: [older, call] })
  assertEquals([s.state, s.ackId], ['with_vet', 'k'])
})

Deno.test('CUL-2841: a corrected call never covers an older answer\'s re-raise (the replay)', () => {
  // The CUL-1600 fixture: against the 120-day answer, diarrhea on days −55 and −50 is a new co-sign;
  // the 65-day answer, while it is live, is the one the step tests, so that re-raise never latches.
  const symptoms = [...STABLE, ...events('diarrhea', [80, 55, 50])]
  const a = ack({ id: 'a', daysAgo: 120 })
  const examK = ack({ id: 'k', daysAgo: 65, source: 'visit_answer', anchorOn: dayOf(65) })
  const control = stateOf({ symptoms, acks: [a, examK], record: { history: null } })
  assertEquals([control.state, control.ackId, 'raisedAgainAt' in control], ['with_vet', 'k', false], 'control: on an exam it covers')
  // The same answer once its visit is a call: it never stood, so the older answer's re-raise stands.
  const callK = { ...examK, visit: { channel: 'phone', deleted: false, visitedOn: examK.anchorOn } }
  const s = stateOf({ symptoms, acks: [a, callK], record: { history: null } })
  assertStrictEquals(s.state === 'with_vet' || s.state === 'recheck_booked' || s.state === 'visit_booked', false, s.state)
  assertStrictEquals(s.ackId === 'k', false)
  // The replay itself: a newer EXAM answer about a visit before the re-raise is the live one, so only
  // the rebuilt marker can hold the re-raise. Covered by an exam, there is none to hold; covered by
  // a call, the marker stands and the visit before it does not quiet the concern.
  const oldVisit = ack({ id: 'w', daysAgo: 0, source: 'visit_answer', anchorOn: dayOf(52), createdAt: at(0, 13) })
  assertStrictEquals(stateOf({ symptoms, acks: [a, examK, oldVisit] }).state, 'with_vet', 'control: the exam covered day −50')
  const r = stateOf({ symptoms, acks: [a, callK, oldVisit] })
  assertEquals([r.state, r.ackId], ['raised_again', 'w'])
})

Deno.test('CUL-2841 adv pass 1 B1: a passed booking never stands in for a visit answer refused as not an exam', () => {
  const passed = { appointments: [apptAt({ id: 'sep-27', daysAhead: -3 })] }
  const answer = (visit: VisitIn | null, over: Omit<Partial<AckFact>, 'visit'> = {}) =>
    ack({ id: 'v', daysAgo: 2, source: 'visit_answer', anchorOn: dayOf(3), visit, ...over })
  const call = { channel: 'phone', deleted: false }
  // Control: on an exam it is an answer; with no answer at all the passed booking quiets as designed.
  assertStrictEquals(stateOf({ symptoms: STABLE, acks: [answer({ channel: 'in_clinic', deleted: false })], record: passed }).state, 'with_vet')
  assertStrictEquals(stateOf({ symptoms: STABLE, record: passed }).state, 'visit_booked')
  // Corrected to a call (or deleted, or missing): the ask returns, never "how it went isn't recorded".
  for (const visit of [call, { channel: 'in_clinic', deleted: true }, null]) {
    const s = stateOf({ symptoms: STABLE, acks: [answer(visit)], record: passed })
    assertEquals([s.state, s.text], ['raised', null])
  }
  // The phone retracted it when the channel changed: the visit is still a call, so the same.
  const undo: AckFact = { ...ack({ id: 'u', daysAgo: 1 }), retracts: 'v' }
  assertStrictEquals(stateOf({ symptoms: STABLE, acks: [answer(call), undo], record: passed }).state, 'raised')
  // An undo on an EXAM answer is not a contact: the passed booking quiets as before.
  assertStrictEquals(stateOf({ symptoms: STABLE, acks: [answer({ channel: 'in_clinic', deleted: false }), undo], record: passed }).state, 'visit_booked')
  // Pass 2: any refused answer this course keeps every booking from quieting, the louder reading.
  // A call about a day before the passed booking: the ask returns.
  assertStrictEquals(stateOf({ symptoms: STABLE, acks: [answer(call, { anchorOn: dayOf(5), createdAt: at(4, 19) })], record: passed }).state, 'raised')
  // A booking still ahead: the ask stands with the date beside it ("phoned, then booked an exam").
  const ahead = stateOf({ symptoms: STABLE, acks: [answer(call)], record: { appointments: [apptAt({ id: 'oct-7', daysAhead: 7 })] } })
  assertEquals([ahead.state, ahead.bookedVisit], ['raised', { on: '2026-10-07', appointmentId: 'oct-7', passed: false }])
  // Control: with no refused answer the booking quiets as designed.
  assertStrictEquals(stateOf({ symptoms: STABLE, record: { appointments: [apptAt({ daysAhead: 7 })] } }).state, 'visit_booked')
})

// ── CUL-2934 ruling A (CUL-2957 instance 1): a visit answer stands only on its visit's CURRENT day ──
// Proven by mutation: dropping the `visitedOn === anchorOn` line from `answerStandsOnAnExam` reds
// every "raised" / "raised_again" line below, and each control stays green.

Deno.test('CUL-2934 A: the predicate — an exam answer stands only while the visit is still dated its anchor', () => {
  const a = (visit: AckVisitFact | null, source: AckFact['source'] = 'visit_answer') => ({ source, anchorOn: '2026-09-18', visit })
  assertStrictEquals(answerStandsOnAnExam(a({ channel: 'in_clinic', deleted: false, visitedOn: '2026-09-18' })), true, 'control: same day')
  for (const visitedOn of ['2026-09-17', '2026-09-19', '2026-08-18', null, '', '2026-09-18T00:00:00Z']) {
    assertStrictEquals(answerStandsOnAnExam(a({ channel: 'in_clinic', deleted: false, visitedOn })), false, `visit now ${visitedOn}`)
    assertStrictEquals(answerStandsOnAnExam(a({ channel: 'in_clinic', deleted: false, visitedOn }, 'at_vet_tick')), false, `tick, visit now ${visitedOn}`)
  }
  // An answer that names no visit is untouched, whatever a stray visit fact says.
  assertStrictEquals(answerStandsOnAnExam(a({ channel: 'in_clinic', deleted: false, visitedOn: '2026-01-01' }, 'my_vet_knows')), true)
})

Deno.test('CUL-2934 A: a visit moved EARLIER, before the vomiting began, stands nothing down', () => {
  // Vomiting from Sep 14 (16 days ago). Visit saved as Sep 20, answered that day, then corrected to Sep 10.
  const symptoms = events('vomit', everyNth(2, 16, 0))
  const answer = (visitedOn: string) =>
    ack({ id: 'v', daysAgo: 10, source: 'visit_answer', anchorOn: dayOf(10), visit: { channel: 'in_clinic', deleted: false, visitedOn } })
  const control = stateOf({ symptoms, acks: [answer(dayOf(10))] })
  assertEquals([control.state, control.ackId], ['with_vet', 'v'], 'control: the visit still dated Sep 20')
  const moved = stateOf({ symptoms, acks: [answer(dayOf(20))] })
  assertEquals([moved.state, moved.ackId, moved.text], ['raised', null, null])
})

Deno.test('CUL-2934 A: a visit moved LATER keeps no answer about the old reference month', () => {
  for (const shift of [1, 5]) {
    const s = stateOf({
      symptoms: STABLE,
      acks: [ack({ id: 'v', daysAgo: 12, source: 'visit_answer', anchorOn: dayOf(12), visit: { channel: 'in_clinic', deleted: false, visitedOn: dayOf(12 - shift) } })],
    })
    assertEquals([s.state, s.ackId], ['raised', null], `moved ${shift} day(s) later`)
  }
  // Control: the same answer on its own day stands.
  assertStrictEquals(stateOf({ symptoms: STABLE, acks: [ack({ id: 'v', daysAgo: 12, source: 'visit_answer', anchorOn: dayOf(12) })] }).state, 'with_vet')
})

Deno.test('CUL-2934 A: a second phone\'s answer, never taken back here, lapses once the visit is moved; an older answer still stands', () => {
  // The answer reached the server from phone B; phone A moved the date and held nothing to retract.
  const older = ack({ id: 'k', daysAgo: 40 })
  const fromB = ack({ id: 'b', daysAgo: 12, source: 'visit_answer', anchorOn: dayOf(12), createdAt: at(12, 20), visit: { channel: 'in_clinic', deleted: false, visitedOn: dayOf(14) } })
  assertEquals([stateOf({ symptoms: STABLE, acks: [fromB] }).state], ['raised'])
  // Never quieter than the record without it: the older answer is the one that stands.
  const s = stateOf({ symptoms: STABLE, acks: [older, fromB] })
  assertEquals([s.state, s.ackId], ['with_vet', 'k'])
})

Deno.test('CUL-2934 A: a re-raised concern whose answer\'s visit is re-dated stays back, booking or not', () => {
  const examA = ack({ id: 'a', daysAgo: 60, source: 'visit_answer', anchorOn: dayOf(60) })
  const movedA = { ...examA, visit: { channel: 'in_clinic', deleted: false, visitedOn: dayOf(58) } }
  for (const [name, appointments] of Object.entries({ none: [], upcoming: [apptAt({ id: 'up', daysAhead: 7 })], passed: [apptAt({ id: 'past', daysAhead: -3 })] })) {
    assertStrictEquals(stateOf({ symptoms: DOUBLING, acks: [examA], record: { appointments } }).state, 'raised_again', `control, ${name}`)
    const s = stateOf({ symptoms: DOUBLING, acks: [movedA], record: { appointments } })
    assertEquals([s.state, s.ackId], ['raised_again', null], name)
  }
})

Deno.test('CUL-2957 adversarial: a refused newest answer never hides its pair re-raise behind an older answer', () => {
  // Vomiting is chronic and answered twice: "my vet knows" 60 days ago, written while the cough
  // was chronic, and "talked about it" 30 days ago, written while it was not. The cough is chronic
  // now, so against the 30-day answer the pair arm fires ("back because the cough"). Re-date that
  // visit, or turn it into a call: the answer is refused and the older one takes over, and the
  // cough never turned after IT. The re-raise must stand all the same. Proven by mutation:
  // passing NO_PAIR for every answer in `rebuiltMarker` reds the three refused lines.
  const cough = { ...chronicity('cough'), firstOnsetIso: at(170) } as Finding
  const symptoms = [...STABLE, ...events('cough', everyNth(2, 170, 0), 9)]
  const older = ack({ id: 'older', daysAgo: 60 })
  const answer = (visit: VisitIn) => ack({ id: 'b', daysAgo: 30, source: 'visit_answer', visit })
  const bCreated = Date.parse(answer({ channel: 'in_clinic', deleted: false }).createdAt)
  const vomitState = (b: AckFact) => {
    const base = { findings: [chronicity('vomit'), cough], symptoms, acks: [older, b] }
    const out = EN9_CARE_STATE_STEP(base.findings.map((finding, rank) => ({ rank, finding })), { ...args(base), wasChronicAt: (_s: string, ms: number) => ms < bCreated - DAY })
    return careStateOf(out.find((r) => (r.finding as { symptomType: string }).symptomType === 'vomit')!.finding)!
  }
  const standing = vomitState(answer({ channel: 'in_clinic', deleted: false }))
  assertEquals([standing.state, standing.reason, standing.ackId], ['raised_again', 'pair', 'b'], 'control: the visit as answered')
  for (const [why, visit] of [
    ['moved later', { channel: 'in_clinic', deleted: false, visitedOn: dayOf(27) }],
    ['moved earlier', { channel: 'in_clinic', deleted: false, visitedOn: dayOf(33) }],
    ['corrected to a call', { channel: 'phone', deleted: false }],
  ] as [string, VisitIn][]) {
    const s = vomitState(answer(visit))
    assertEquals([s.state, s.reason], ['raised_again', 'pair'], why)
  }
})

// CUL-2964: taking back the newest answer never makes Home quieter than that answer was. The
// CUL-2957 fixture: "my vet knows" 60 days ago, written while the cough was chronic; "talked about
// it" 30 days ago, written while it was not. The cough turns chronic again before the take-back,
// and no run sees it in between, so no prior row carries the re-raise. Proven by mutation:
// dropping the take-back replay reds each "taken back" test; starting it today reds 1 and 29 days
// ago; replacing the lane-at-take-back bound with `true` reds "turned after the take-back";
// replacing `pairTurnedAfter` with `true` reds "the cough never stopped".
const C2964 = (() => {
  const cough = { ...chronicity('cough'), firstOnsetIso: at(170) } as Finding
  const symptoms = [...STABLE, ...events('cough', everyNth(2, 170, 0), 9)]
  const older = ack({ id: 'older', daysAgo: 60 })
  const b = ack({ id: 'b', daysAgo: 30, source: 'visit_answer' })
  const bCreated = Date.parse(b.createdAt)
  const takeBack = (createdAt: string) => ack({ id: 'undo', daysAgo: 0, createdAt, source: 'visit_answer', retracts: 'b' })
  // The cough's lane: firing before b, not when b was written, firing again from `turnMs`.
  const lane = (turnMs: number) => (_s: string, ms: number) => ms < bCreated - DAY || ms >= turnMs
  const vomitState = (acks: AckFact[], wasChronicAt: (s: string, ms: number) => boolean, timezone = 'UTC') => {
    const base = { findings: [chronicity('vomit'), cough], symptoms, acks }
    const out = EN9_CARE_STATE_STEP(base.findings.map((finding, rank) => ({ rank, finding })), { ...args(base), wasChronicAt, timezone })
    return careStateOf(out.find((r) => (r.finding as { symptomType: string }).symptomType === 'vomit')!.finding)!
  }
  return { older, b, takeBack, lane, vomitState }
})()

for (const [when, takeBackAt] of [['today', at(0, 11)], ['1 day ago', at(1, 19)], ['29 days ago', at(29, 19)]] as [string, string][]) {
  Deno.test(`CUL-2964: taken back ${when}, the pair re-raise the answer would have shown survives behind the older answer`, () => {
    const { older, b, takeBack, lane, vomitState } = C2964
    const firing = lane(Date.parse(takeBackAt) - 3_600_000)
    // Control: never taken back, the step tests b live and the pair fires against it.
    const standing = vomitState([older, b], firing)
    assertEquals([standing.state, standing.reason, standing.ackId], ['raised_again', 'pair', 'b'], 'control')
    // Taken back: the older answer stands, and the re-raise b would have shown stays,
    // dated on the take-back day, never today (CUL-2966's creep stays off this path).
    const s = vomitState([older, b, takeBack(takeBackAt)], firing)
    assertEquals([s.state, s.reason, s.ackId, s.raisedAgainOn], ['raised_again', 'pair', 'older', takeBackAt.slice(0, 10)])
  })
}

Deno.test('CUL-2964: taken back before the cough turned, or with the cough never stopped, the older answer stands quiet', () => {
  const { older, b, takeBack, lane, vomitState } = C2964
  for (const takeBackAt of [at(0, 11), at(1, 19), at(29, 19)]) {
    // The cough turned only AFTER the take-back: b never showed it. Inside the probe cap that is
    // read, and nothing is replayed. Past it (b stood more than TAKE_BACK_PROBE_CAP evenings) the
    // replay raises unprobed on the take-back day: the stated LOUD residual, since the pair turned
    // after b and is live now, so b would be raising today had it stood.
    const tested = Math.round((Date.parse(takeBackAt) - Date.parse(b.createdAt)) / DAY) + 1
    const later = vomitState([older, b, takeBack(takeBackAt)], lane(Date.parse(takeBackAt) + 3_600_000))
    assertEquals([later.state, later.ackId], tested <= TAKE_BACK_PROBE_CAP ? ['with_vet', 'older'] : ['raised_again', 'older'], `turned after the take-back, ${takeBackAt}`)
    // The cough's lane fired throughout, b included: the pair never turned after b, so nothing to replay.
    const always = () => true
    assertEquals([vomitState([older, b], always).state, vomitState([older, b], always).ackId], ['with_vet', 'b'], 'control: never stopped')
    const never = vomitState([older, b, takeBack(takeBackAt)], always)
    assertEquals([never.state, never.ackId], ['with_vet', 'older'], `the cough never stopped, ${takeBackAt}`)
  }
})

Deno.test('CUL-2964: the take-back day is the LOCAL day, and a live answer after it still answers the re-raise', () => {
  const { older, b, takeBack, lane, vomitState } = C2964
  // Auckland (NZDT, UTC+13): 12:30 UTC on Sep 29 is 01:30 on Sep 30, a day the UTC slice would miss.
  const nzAt = '2026-09-29T12:30:00.000Z'
  const nz = vomitState([older, b, takeBack(nzAt)], lane(Date.parse(nzAt) - 3_600_000), 'Pacific/Auckland')
  assertEquals([nz.state, nz.reason, nz.ackId, nz.raisedAgainOn], ['raised_again', 'pair', 'older', '2026-09-30'])
  // A live answer written after the take-back day clears the latch, as CUL-1545 rules.
  const after = ack({ id: 'after', daysAgo: 5 })
  const answered = vomitState([older, b, takeBack(at(29, 19)), after], lane(Date.parse(at(29, 19)) - 3_600_000))
  assertEquals([answered.state, answered.ackId], ['with_vet', 'after'])
})

// Adversarial pass 1 on CUL-2964. Proven by mutation: probing the lane only at the take-back reds
// the first; reading the take-back time uncapped reds the second; dating the marker on the
// take-back day instead of the first evening it would have fired reds the third.
Deno.test('CUL-2964 adv 1 #1: a cough that fired while the answer stood and stopped before the take-back keeps its re-raise', () => {
  const { older, b, takeBack, vomitState } = C2964
  const bCreated = Date.parse(b.createdAt)
  // Firing before b, quiet when b was written, firing 25 to 12 days ago, quiet at the take-back
  // 10 days ago, firing again from 5 days ago (the cough's finding is live now).
  const dip = (_s: string, ms: number) => ms < bCreated - DAY || (ms >= Date.parse(at(25)) && ms < Date.parse(at(12))) || ms >= Date.parse(at(5))
  assertEquals([vomitState([older, b], dip).state, vomitState([older, b], dip).ackId], ['raised_again', 'b'], 'control')
  const s = vomitState([older, b, takeBack(at(10, 19))], dip)
  // Dated the first evening the step would have said it, while b was the answer being tested.
  assertEquals([s.state, s.reason, s.ackId, s.raisedAgainOn], ['raised_again', 'pair', 'older', dayOf(25)])
})

Deno.test('CUL-2964 adv 1 #9: a take-back stamped after the run\'s clock, or with no readable time, is still a take-back', () => {
  const { older, b, takeBack, lane, vomitState } = C2964
  const firing = lane(Date.parse(at(25)))
  for (const createdAt of [new Date(NOW_MS + 3_600_000).toISOString(), new Date(NOW_MS + 2 * DAY).toISOString(), 'not a time']) {
    const s = vomitState([older, b, takeBack(createdAt)], firing)
    assertEquals([s.state, s.reason, s.ackId], ['raised_again', 'pair', 'older'], createdAt)
  }
})

Deno.test('CUL-2964 adv 1 #6: an older answer taken back never latches against a later answer about a visit that saw the cough', () => {
  const { takeBack, vomitState } = C2964
  // o2 written 60 days ago while the cough was not firing; the cough fires from 100 days ago otherwise.
  const o2 = ack({ id: 'o2', daysAgo: 60 })
  const o2Created = Date.parse(o2.createdAt)
  const was = (_s: string, ms: number) => !(ms >= o2Created - DAY && ms < o2Created + DAY) && ms >= Date.parse(at(100))
  const n = ack({ id: 'n', daysAgo: 10, anchorOn: dayOf(25), source: 'visit_answer' })
  const undo = { ...takeBack(at(20, 19)), retracts: 'o2' }
  assertEquals([vomitState([o2, n], was).state, vomitState([o2, n], was).ackId], ['with_vet', 'n'], 'control')
  const s = vomitState([o2, n, undo], was)
  assertEquals([s.state, s.ackId], ['with_vet', 'n'])
})

// Adversarial pass 2 on CUL-2964. Proven by mutation: dating the replayed marker at the day's
// midnight reds the first; dropping the replay's `supersededOn` skip reds the second; removing the
// probe cap's fallback reds the third.
Deno.test('CUL-2964 adv 2 #A: an older answer written earlier the same day never answers the replayed re-raise', () => {
  const { takeBack, vomitState } = C2964
  const a = ack({ id: 'a', daysAgo: 60, createdAt: at(60, 9) })
  const b = ack({ id: 'b', daysAgo: 60, createdAt: at(60, 19), source: 'visit_answer' })
  // The cough fires throughout but for the two hours around b.
  const was = (_s: string, ms: number) => !(ms >= Date.parse(at(60, 18)) && ms < Date.parse(at(60, 20)))
  assertEquals([vomitState([a, b], was).state, vomitState([a, b], was).ackId], ['raised_again', 'b'], 'control')
  const s = vomitState([a, b, takeBack(at(30, 19))], was)
  assertEquals([s.state, s.reason, s.ackId], ['raised_again', 'pair', 'a'])
})

Deno.test('CUL-2964 adv 2 #B: the replay skips the evenings a newer answer covered, so a later answer about an even later day cannot answer it early', () => {
  const { older, takeBack, vomitState } = C2964
  const b = ack({ id: 'b', daysAgo: 60, source: 'visit_answer' })
  const n = ack({ id: 'n', daysAgo: 58, source: 'visit_answer' })
  const l = ack({ id: 'l', daysAgo: 50, source: 'vet_started_trial', anchorOn: dayOf(10), trial: { startedOn: dayOf(10), endedOn: null, initialTargetDays: 56 } })
  const was = (_s: string, ms: number) => ms < Date.parse(at(62)) || ms >= Date.parse(at(55))
  const undoN = { ...takeBack(at(45, 19)), id: 'undo-n', retracts: 'n' }
  const undoB = { ...takeBack(at(40, 19)), id: 'undo-b', retracts: 'b' }
  const s = vomitState([older, b, n, l, undoN, undoB], was)
  assertEquals([s.state, s.reason, s.ackId], ['raised_again', 'pair', 'l'])
})

Deno.test('CUL-2964 adv 2 #D: past the probe cap the replay raises on the take-back day, never quietly', () => {
  const { takeBack, vomitState } = C2964
  // b written well past the cap before its take-back; the cough fires only from the take-back on,
  // so no probed evening fires and the cap is spent. The older answer predates b, as in the fixture.
  const daysAgo = TAKE_BACK_PROBE_CAP + 40
  const older = ack({ id: 'older', daysAgo: daysAgo + 10 })
  const b = ack({ id: 'b', daysAgo, source: 'visit_answer' })
  const bCreated = Date.parse(b.createdAt)
  const tbAt = at(20, 19)
  const was = (_s: string, ms: number) => ms < bCreated - DAY || ms >= Date.parse(tbAt) - 3_600_000
  const s = vomitState([older, b, takeBack(tbAt)], was)
  assertEquals([s.state, s.reason, s.ackId, s.raisedAgainOn], ['raised_again', 'pair', 'older', dayOf(20)])
})

// CUL-2829 (PR-09 adversarial pass 2): a passed booking whose visit was a call quiets nothing,
// whichever sign it was about, and the weight card too. Proven by mutation: making
// `passedBookingCanQuiet` return true reds every "raised" and weight line below.
Deno.test('CUL-2829: a passed booking linked to a call, or carrying any sign\'s refused visit answer on its day, quiets no card', () => {
  const passed = (attendance: 'unlinked' | 'exam' | 'not_exam') => ({ appointments: [apptAt({ id: 'sep-27', daysAhead: -3, attendance })] })
  // Control: unlinked or an exam, the passed booking quiets as CUL-2652 ruled.
  assertStrictEquals(stateOf({ symptoms: STABLE, record: passed('unlinked') }).state, 'visit_booked')
  assertStrictEquals(stateOf({ symptoms: STABLE, record: passed('exam') }).state, 'visit_booked')
  // Its own link says the visit was a call (or deleted, or not returned): the ask stands, no date.
  const linked = stateOf({ symptoms: STABLE, record: passed('not_exam') })
  assertEquals([linked.state, linked.text, linked.bookedVisit], ['raised', null, undefined])
  // A refused answer about ANOTHER sign on the booking's day: the vomiting card keeps its ask too.
  const otherSign = ack({ id: 'd', daysAgo: 2, sign: 'diarrhea', source: 'visit_answer', anchorOn: dayOf(3), visit: { channel: 'phone', deleted: false } })
  assertStrictEquals(stateOf({ symptoms: STABLE, acks: [otherSign], record: passed('unlinked') }).state, 'raised')
  // A day either side is the zone's slack; three days off is another contact, and the booking quiets.
  assertStrictEquals(stateOf({ symptoms: STABLE, acks: [{ ...otherSign, anchorOn: dayOf(2) }], record: passed('unlinked') }).state, 'raised')
  assertStrictEquals(stateOf({ symptoms: STABLE, acks: [{ ...otherSign, anchorOn: dayOf(6) }], record: passed('unlinked') }).state, 'visit_booked')
  // An exam answer about another sign on that day is not a refusal: the booking quiets.
  assertStrictEquals(stateOf({ symptoms: STABLE, acks: [{ ...otherSign, visit: { channel: 'in_clinic', deleted: false, visitedOn: otherSign.anchorOn } }], record: passed('unlinked') }).state, 'visit_booked')
  // The weight card: quiet on an exam or an unlinked booking, the shipped card on a call.
  const w = { ...weight(), latestDay: dayOf(4) } as Finding
  assertStrictEquals(careStateOf(step({ findings: [w], symptoms: STABLE, record: passed('exam') })[0].finding)!.state, 'visit_booked')
  assertEquals(step({ findings: [w], symptoms: STABLE, record: passed('not_exam') })[0].finding, w)
  assertEquals(step({ findings: [w], symptoms: STABLE, acks: [otherSign], record: passed('unlinked') })[0].finding, w)
  // An upcoming booking is a plan, not a claim about a visit: it quiets as before, unlinked or an exam.
  assertStrictEquals(stateOf({ symptoms: STABLE, record: { appointments: [apptAt({ daysAhead: 7, attendance: 'exam' })] } }).state, 'visit_booked')
  // Adversarial pass 1, B3: one already recorded as attended by a call quiets nothing, whatever its day.
  const calledAhead = stateOf({ symptoms: STABLE, record: { appointments: [apptAt({ daysAhead: 7, attendance: 'not_exam' })] } })
  assertEquals([calledAhead.state, calledAhead.text], ['raised', null])
  const wAhead = { ...weight(), latestDay: dayOf(4) } as Finding
  assertEquals(step({ findings: [wAhead], symptoms: STABLE, record: { appointments: [apptAt({ daysAhead: 7, attendance: 'not_exam' })] } })[0].finding, wAhead)
  // Every other safety card keeps the upcoming date beside its ask, as before.
  const b = step({ findings: [burden()], symptoms: STABLE, record: { appointments: [apptAt({ id: 'oct-7', daysAhead: 7, attendance: 'not_exam' })] } })[0].finding
  assertEquals((b as { bookedVisit?: unknown }).bookedVisit, { on: '2026-10-07', appointmentId: 'oct-7', passed: false })
})

Deno.test('CUL-2829: a refused passed booking moves no sentence, rank or ask: the card is the no-booking card', () => {
  const rows = (record: Partial<CareRecord>) => step({ findings: [chronicity(), burden(), insight()], symptoms: STABLE, record })
  const none = rows({})
  const call = rows({ appointments: [apptAt({ id: 'sep-27', daysAhead: -3, attendance: 'not_exam' })] })
  assertEquals(call, none)
})

Deno.test('CUL-2841 adv pass 2 B2: a re-raised concern whose answer is corrected to a call stays back, booking or not', () => {
  // The doubling: an exam answer 60 days ago re-raises today. Corrected to a call, the answer is
  // refused; the re-raise it carried must stay, never become "A vet visit is booked".
  const examA = ack({ id: 'a', daysAgo: 60, source: 'visit_answer', anchorOn: dayOf(60) })
  const callA = { ...examA, visit: { channel: 'phone', deleted: false, visitedOn: examA.anchorOn } }
  const bookings = {
    none: [],
    upcoming: [apptAt({ id: 'up', daysAhead: 7 })],
    passed: [apptAt({ id: 'past', daysAhead: -3 })],
  }
  for (const [name, appointments] of Object.entries(bookings)) {
    const exam = stateOf({ symptoms: DOUBLING, acks: [examA], record: { appointments } })
    assertStrictEquals(exam.state, 'raised_again', `control, exam, ${name}`)
    const call = stateOf({ symptoms: DOUBLING, acks: [callA], record: { appointments } })
    assertStrictEquals(call.state, 'raised_again', `call, ${name}`)
    assert(typeof call.backLine === 'string' && call.backLine.startsWith('Back'), `${name}: ${call.backLine}`)
    assert(call.text!.includes('Back') && !call.text!.includes('{lane}'), call.text!)
    assertStrictEquals(call.ackId, null)
    if (name === 'upcoming') assertEquals(call.bookedVisit, { on: '2026-10-07', appointmentId: 'up', passed: false })
  }
})


// ── CUL-2898: a chronicity card whose own sign is rising keeps Ruling A's ask past a booking ──
// The read is per sign (detection's `foldedWorsening`): a ④ folded into the card, a rise behind a
// steeper sign's ④ card, and a rise below ④'s card floor all read 'rising'. Only 'not_rising' quiets.

Deno.test('CUL-2898: a rising or unmeasured chronicity card keeps its ask over an upcoming booking, with the date beside it', () => {
  for (const read of ['rising', 'not_measured'] as const) {
    const s = stateOf({ symptoms: STABLE, record: { appointments: [apptAt({ daysAhead: 7 })] }, risingOnSign: () => read })
    assertStrictEquals(s.state, 'raised', read)
    assertStrictEquals(s.text, null, `${read}: the lane's own ask stands`)
    assertEquals(s.bookedVisit, { on: '2026-10-07', appointmentId: 'appt-7', passed: false }, read)
  }
  // The differential: the same card, not rising, goes quiet.
  assertStrictEquals(stateOf({ symptoms: STABLE, record: { appointments: [apptAt({ daysAhead: 7 })] }, risingOnSign: () => 'not_rising' }).state, 'visit_booked')
})

Deno.test('CUL-2898: a passed visit never quiets a rising chronicity card, and names no date', () => {
  const s = stateOf({ symptoms: STABLE, record: { appointments: [apptAt({ daysAhead: -2 })] }, risingOnSign: () => 'rising' })
  assertStrictEquals(s.state, 'raised')
  assertStrictEquals('bookedVisit' in s, false)
})

Deno.test('CUL-2898: no rise read wired counts as not measured (loud)', () => {
  assertStrictEquals(stateOf({ symptoms: STABLE, record: { appointments: [apptAt({ daysAhead: 7 })] }, risingOnSign: null }).state, 'raised')
})

Deno.test('CUL-2898: the read is per sign, asked only for a card a booking would quiet, and once per sign', () => {
  const asked: SymptomType[] = []
  const read = (sign: SymptomType) => {
    asked.push(sign)
    return sign === 'vomit' ? 'rising' as const : 'not_rising' as const // a lane sign, steady (cough stands in)
  }
  const rows = step({
    findings: [chronicity('vomit'), chronicity('cough')],
    symptoms: [...STABLE, ...events('cough', everyNth(7, 160), 9)],
    record: { appointments: [apptAt({ daysAhead: 7 })] },
    risingOnSign: read,
  } as Case)
  const of = (sign: SymptomType) => careStateOf(rows.find((r) => (r.finding as { symptomType?: string }).symptomType === sign)!.finding)!
  assertStrictEquals(of('vomit').state, 'raised', 'the rising sign keeps its ask')
  assertStrictEquals(of('cough').state, 'visit_booked', 'the steady sign beside it goes quiet')
  assertEquals(asked.sort(), ['cough', 'vomit'])
  // No booking: nothing would quiet, so the read (four weeks of replayed detection) is never asked.
  asked.length = 0
  step({ findings: [chronicity('vomit')], symptoms: STABLE, risingOnSign: read })
  assertEquals(asked, [])
})

Deno.test('CUL-2898 stopgap: a card whose own four-week halves rose keeps its ask, though ④ never read a rise', () => {
  // Every 14 days, then weekly (adversarial pass 1, Q12): under two a week, so ④'s test never fires.
  const withCompare = (recentCount: number, priorCount: number, comparable = true) =>
    ({ ...chronicity(), compare: { halfDays: 28, recentCount, priorCount, recentLoggingDays: comparable ? 28 : 16, priorLoggingDays: 28, comparable } } as unknown as Finding)
  const booked = { appointments: [apptAt({ daysAhead: 5 })] }
  const s = stateOf({ findings: [withCompare(4, 2)], symptoms: STABLE, record: booked })
  assertStrictEquals(s.state, 'raised')
  assertEquals(s.bookedVisit, { on: '2026-10-05', appointmentId: 'appt-5', passed: false })
  // The week after the visit the same way.
  assertStrictEquals(stateOf({ findings: [withCompare(4, 2)], symptoms: STABLE, record: { appointments: [apptAt({ daysAhead: -3 })] } }).state, 'raised')
  // The differential: level or falling halves, with ④ reading no rise, still quiet.
  assertStrictEquals(stateOf({ findings: [withCompare(3, 3)], symptoms: STABLE, record: booked }).state, 'visit_booked')
  assertStrictEquals(stateOf({ findings: [withCompare(2, 4)], symptoms: STABLE, record: booked }).state, 'visit_booked')
  // Any rise at all keeps the ask, one episode included (pass 2, R4b: a steady course can flip by
  // phase; louder, filed with the ruling on CUL-2907).
  assertStrictEquals(stateOf({ findings: [withCompare(4, 3)], symptoms: STABLE, record: booked }).state, 'raised')
  // Halves logged unlike each other cannot say steady (pass 2, R3c): equal counts still keep the ask.
  assertStrictEquals(stateOf({ findings: [withCompare(4, 4, false)], symptoms: STABLE, record: booked }).state, 'raised')
})

// ── CUL-3538: a damaged care fact never quiets ──
const damagedRow = (over: Record<string, unknown>) => [{ rank: 0, finding: { type: 'symptom_chronicity', symptomType: 'vomit', priorityClass: 'safety', ...over } }]

Deno.test('CUL-3538: a lapse list that cannot be read never brings a lapsed answer back', () => {
  const a = ack({ id: 'a', daysAgo: 30 })
  const read = (lapsed: unknown) => stateOf({ symptoms: STABLE, acks: [a], priorFindings: damagedRow({ careState: { state: 'raised', ackId: null, lapsed } }), priorGeneratedAtMs: NOW_MS - DAY })
  // The two readable lists, for contrast: 'a' lapsed, and nothing lapsed.
  assertStrictEquals(read(['a']).state, 'raised')
  assertStrictEquals(read([]).state, 'with_vet')
  for (const lost of [undefined, null, 'a', { 0: 'a' }, [7], ['b', null]]) {
    const s = read(lost)
    assertEquals([s.state, s.lapsed], ['raised', ['a']], JSON.stringify(lost))
  }
  // A skipped run's carry reads the same way, and vouches for nothing.
  for (const lapsed of ['a', [7]]) {
    const row = damagedRow({ careCarry: { lapsed, reason: null } })
    assertStrictEquals(priorCareCarry(row, NOW_MS - DAY, false).size, 0)
    assertStrictEquals(stateOf({ symptoms: STABLE, acks: [a], priorFindings: row, priorGeneratedAtMs: NOW_MS - DAY }).state, 'raised')
  }
  // One lane of the sign read, the other not: the sign has no care fact.
  const both = [...damagedRow({ careState: { state: 'with_vet', ackId: 'a', lapsed: [] } }), { rank: 1, finding: { type: 'symptom_worsening', symptomType: 'vomit', priorityClass: 'safety', careState: { state: 'with_vet', ackId: 'a', lapsed: 'x' } } }]
  assertStrictEquals(stateOf({ symptoms: STABLE, acks: [a], priorFindings: both, priorGeneratedAtMs: NOW_MS - DAY }).state, 'raised')
  assertStrictEquals(stateOf({ symptoms: STABLE, acks: [a], priorFindings: [...both].reverse(), priorGeneratedAtMs: NOW_MS - DAY }).state, 'raised')
  const carryLost = [both[0], { rank: 1, finding: { type: 'symptom_worsening', symptomType: 'vomit', priorityClass: 'safety', careCarry: { lapsed: 'x', reason: null } } }]
  assertStrictEquals(stateOf({ symptoms: STABLE, acks: [a], priorFindings: carryLost, priorGeneratedAtMs: NOW_MS - DAY }).state, 'raised')
  for (const careState of [null, 'zz', 7, { state: 'zz', lapsed: ['a'] }, { lapsed: ['a'] }]) {
    const odd = [both[0], { rank: 1, finding: { type: 'symptom_worsening', symptomType: 'vomit', priorityClass: 'safety', careState } }]
    assertStrictEquals(stateOf({ symptoms: STABLE, acks: [a], priorFindings: odd, priorGeneratedAtMs: NOW_MS - DAY }).state, 'raised', JSON.stringify(careState))
  }
  // Nor does the good lane speak for one stored under another class.
  assertStrictEquals(stateOf({ symptoms: STABLE, acks: [a], priorFindings: [both[0], { rank: 1, finding: { ...both[1].finding, priorityClass: 'insight', careState: { state: 'raised', ackId: null, lapsed: ['a'] } } }], priorGeneratedAtMs: NOW_MS - DAY }).state, 'raised')
  // A visit answer given after that row still stands: the owner is asked again, not for good.
  assertStrictEquals(stateOf({ symptoms: STABLE, acks: [a, ack({ id: 'b', daysAgo: 0, source: 'visit_answer', createdAt: at(0, 13) })], priorFindings: both, priorGeneratedAtMs: NOW_MS - DAY }).state, 'with_vet')
})

Deno.test('CUL-3538: a re-raise whose instant cannot be read stands on the row, never forgotten', () => {
  // Answered 40 days ago, back since, and the answer that settled it was undone: only the marker keeps it back.
  const a = ack({ id: 'a', daysAgo: 40 })
  const withMarker = (over: Record<string, unknown>) => stateOf({ symptoms: STABLE, acks: [a], priorFindings: damagedRow({ careState: { state: 'with_vet', ackId: 'b', lapsed: [], ...over } }), priorGeneratedAtMs: NOW_MS - DAY })
  assertStrictEquals(withMarker({}).state, 'with_vet')
  assertStrictEquals(withMarker({ raisedAgainAt: at(5, 21) }).state, 'raised_again')
  for (const lost of ['zz', 5, {}, '', '5', '2026', 'Jan 5']) {
    assertStrictEquals(withMarker({ state: 'raised_again', raisedAgainAt: lost }).state, 'raised_again')
    const s = withMarker({ raisedAgainAt: lost })
    assertEquals([s.state, s.raisedAgainAt], ['raised_again', new Date(NOW_MS - DAY).toISOString()], JSON.stringify(lost))
  }
  // An answer given after the row, about a visit from before the re-raise, lapses nothing and answers
  // nothing: only the marker keeps the concern back, whatever was lost beside it.
  const oldVisit = ack({ id: 'v', daysAgo: 0, source: 'visit_answer', anchorOn: dayOf(12), createdAt: at(0, 13) })
  const answered = (over: Record<string, unknown>) => stateOf({ symptoms: STABLE, acks: [oldVisit], priorFindings: damagedRow(over), priorGeneratedAtMs: NOW_MS - DAY }).state
  assertStrictEquals(answered({ careState: { state: 'raised', ackId: null, lapsed: [] } }), 'with_vet')
  assertStrictEquals(answered({ careState: { state: 'raised_again', ackId: null, lapsed: [], raisedAgainAt: at(5, 21), raisedAgainOn: dayOf(5) } }), 'raised_again')
  for (const careState of [null, 'zz', 7, {}, [], { state: 'zz', lapsed: [] }, { state: 'with_vet', lapsed: [], raisedAgainOn: dayOf(5) }, { state: 'raised', lapsed: [], raisedAgainAt: null }]) {
    assertStrictEquals(answered({ careState }), 'raised_again', JSON.stringify(careState))
  }
  assertStrictEquals(answered({ careCarry: { lapsed: [], reason: null } }), 'with_vet')
  assertStrictEquals(answered({ careCarry: { lapsed: [], reason: null }, raisedAgainLatch: null }), 'raised_again')
  const withLatch = (raisedAgainLatch: unknown) => stateOf({ symptoms: STABLE, acks: [a], priorFindings: damagedRow({ careCarry: { lapsed: [], reason: null }, raisedAgainLatch }), priorGeneratedAtMs: NOW_MS - DAY }).state
  assertStrictEquals(withLatch(undefined), 'with_vet')
  for (const lost of ['zz', 5, {}, { at: 'zz', on: '2026-09-01' }]) assertStrictEquals(withLatch(lost), 'raised_again', JSON.stringify(lost))
})
