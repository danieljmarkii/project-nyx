// EN-9's care state (Engines v3 PR-23, CUL-1417; docs/nyx-care-state-requirements.md §3–§4,
// the C1a co-signs in docs/clinical-ruling-sheet-2026-10.md §2.0a).
//
// A recurring concern (a chronicity or worsening SAFETY finding about one sign) is raised: Home
// asks for the vet. When the owner says the vet knows, the concern moves to `with_vet` and
// stops asking. It comes back (`raised_again`) only on a TESTED CHANGE in the record, never on a
// timer, never on one bad day, and once back it stays back until the owner answers again.
//
// PURE and offline-tested (careState.test.ts): no I/O, no clock. The pipeline runs it last,
// behind `engines_v3_en9`, on a complete read only. It reads what the shell read (the owner's
// answers, the trial or course an answer names, lethargy instants) and the events detection
// already read. It never runs a detector and never touches an ESCALATION: an incident red flag,
// an intake decline, the burden card or any other safety finding that is not a concern keeps
// its sentence, its ask and every rank it had, or a better one (§3.1, AC-3).
//
// WHAT AN ANSWER IS. A dated fact the owner caused about ONE sign (§3.2). A visit alone is
// nothing; no visit, appointment or answer enters a count, a floor, a window or a statistic
// (AC 10 as amended). Every number below is computed from events, from a DATE the answer names.
//
// HOW THE TESTS STAY HONEST WITHOUT MEMORY. The engine keeps no table of its own, so the re-raise
// is recomputed from the record on every run: each past evening since the answer is evaluated as
// the daily run would have evaluated it, and the persistence rule (fire at t and again within
// t+7..t+14, no evening between below the coverage floor) is applied over those evenings. A run
// that missed an evening therefore changes nothing. Two things the record cannot always rebuild
// are carried from the previous cache row, and only in the LOUDER direction: the latch (the
// instant a run first said the concern was back, `raisedAgainAt`, held until a live answer is
// written after it about a day on or after it, CUL-1545) and the frozen reference (§4.2: stored once,
// disclosed, never re-derived, so a relabelled cat is compared against what was frozen). The
// prior row is owner-writable (ai_signals_owner), so nothing read from it may quiet a concern:
// a carried reference is used only when the record can no longer rebuild one.
//
// KNOWN GAPS, stated (C-38). A pet that never improves never re-raises in v1 (§4.1). CUL-1290's
// question (`recheckQuestionFor`, §4.8) is built for it and ships OFF: `recheckQuestionDays` is null.
// A BOOKED VISIT (CUL-2652, ruled 2026-11-07). Any appointment within BOOKED_VISIT_HORIZON_DAYS
// is the owner's answer to "worth booking a vet visit": no topic test (the shell reads dates only,
// AC 10 as amended), so the guard is time, and the row names the sign so the owner brings it up.
// It quiets a raised chronicity concern (`visit_booked`) and the weight card; a worsening card
// keeps its ask, re-worded by the client to "worth calling before {date}" (PM ruling A); a
// raised_again concern and every escalation keep theirs and only gain the date. The weight fact
// line (§4.1) is EN-8's gate and is not built here. Source 3 of C1a (the intake
// predicate) waits on GAP-28's shared module. The latch is rebuilt from the record on every run
// (CUL-1600, ruling B: `rebuiltMarker`) and a run that skips the step stamps the prior marker on
// its concern cards, but the replay cannot see the cough/vomit pair (it reads the lane as it
// stands now) or an answer whose reference left the read; those hold only while a prior row
// carries them. (The full run after a failed flag read is the exception: it does replay the pair,
// CUL-3569.) A re-raise from before the concern left the set and came back within one course
// is rebuilt too (louder). The D4 lapse list lives in the cache row; a prior row the shell could
// not read lapses every answer written before the run (CUL-1663, ruled expire: the owner answers
// once more), and so does a missing row, or one whose findings say nothing (CUL-1667, ruled A). A run that
// skips the step carries each detected concern's lapse list forward (`careCarry`, CUL-2662) when its own prior
// vouched (never with the key read as off; with the flags unread, only where EN-11's
// config holds the concern too, CUL-3569), so an incomplete read no longer voids every answer. The replay reads a trial's or course's end date, status and newest dose as they
// stand TODAY, not as they stood on each past evening: a newer course that
// lapsed over a dosing gap of more than 14 days and was dosed again reads as covering the gap, and
// an end that synced late reads as on time. Both are quieter only with no prior row (the cache's
// marker covers them otherwise), and the second matches the record as corrected.

import { collapseToEpisodeOnsets } from '../../../lib/symptomEpisodes.ts'
import { dayKeyFromIndex, localDayIndex, localDayIndexOf } from '../../../lib/utils.ts'
import { careClaimReason } from '../../../lib/careClaimScreens.ts'
import { maskingSpansFor, windowTouchesSpan, type MaskCourse } from '../../../lib/maskingSpans.ts'
import type { Finding, SymptomEvent, SymptomType, WorseningOnSign } from './detection.ts'
import { SYMPTOM_LABEL, templateForFinding } from './phrasing.ts'
import { formatDay, ZERO_COVERAGE_FLOOR } from './careContext.ts'

const MS_PER_DAY = 86_400_000

// ── The knobs (PR-16 sets them from the measured frontier, §0.3) ──────────────────────

export interface CareStateConfig {
  /** §4.2 one-sided significance. PR-16's grid: {0.05, 0.1}. */
  alpha: number
  /** §4.2 minimum rate ratio, current over reference. PR-16's grid: {1.5, 2}. */
  rateRatio: number
  /** §4.2 reference window length, days. PR-16's grid: {28, 56}. */
  referenceDays: number
  /** §4.2 days with anything logged the reference must reach (20 of 28, scaled). */
  referenceFloor: number
  /** §4.2 current window and its floor: the last 14 days, logged on at least 10. */
  currentDays: number
  currentFloor: number
  /** §4.2 persistence: the second firing comes 7 to 14 days after the first. */
  persistMinDays: number
  persistMaxDays: number
  /** §4.3 the dense-day arm: the sign on at least this many of the last `denseWindowDays`. */
  denseDayFloor: number
  denseWindowDays: number
  /** C1a: a co-sign returns a watched concern on at least this many local days in the current
   *  window. PR-16 sets it inside the 5% cap; 2 is the ruled minimum ("never one day"). */
  coSignMinDays: number
  /** C1a "new": no row of the co-sign in this many days before the answer's anchor. */
  coSignNewDays: number
  /** §3.2 a vet-started course with no target lapses this many days after the answer. */
  courseNoTargetCapDays: number
  /** §3.2 a vet-started course lapses this many days after its last logged dose. */
  courseAfterLastDoseDays: number
  /** CUL-1290 (PR-34) the vet-keyed fallback: days after the answer before a watched concern with
   *  no recheck recorded asks "Did your vet want to see {name} again?". NULL IS OFF, and off is
   *  the shipped engine byte for byte (the field is never written). It stays off until the PM
   *  rules on the two-sided test and DF-5 (§4.8). */
  recheckQuestionDays: number | null
}

export const CARE_STATE_CONFIG: CareStateConfig = {
  // The quieter corner of PR-16's starting grid: the 5% cap on false returns binds first (§0.3),
  // and the burden card and the dense-day arm are the net for fast worsening (§4.4).
  alpha: 0.05,
  rateRatio: 2,
  referenceDays: 28,
  referenceFloor: 20,
  currentDays: 14,
  currentFloor: 10,
  persistMinDays: 7,
  persistMaxDays: 14,
  denseDayFloor: 4,
  denseWindowDays: 7,
  coSignMinDays: 2,
  coSignNewDays: 28,
  courseNoTargetCapDays: 56,
  courseAfterLastDoseDays: 14,
  recheckQuestionDays: null,
}

// ── The inputs ────────────────────────────────────────────────────────────────

export type AckSource = 'at_vet_tick' | 'visit_answer' | 'my_vet_knows' | 'vet_started_trial' | 'vet_started_course'

/** The trial a `vet_started_trial` answer names (diet_trials, by explicit columns). */
export interface AckTrialScope {
  startedOn: string
  /** `ended_at`, the day it stopped or completed, or null while it runs. */
  endedOn: string | null
  /** `target_duration_days_initial`, else the current target: an extension re-asks (§3.2). */
  initialTargetDays: number | null
}

/** The course a `vet_started_course` answer names (medications, by explicit columns). */
export interface AckCourseScope {
  /** The regimen's `drug_name`, for "{pet's} vet started {drug} for it". */
  drugLabel: string | null
  startedOn: string | null
  endedOn: string | null
  status: string | null
  /** Whether the course carries a target (days or doses). No target ⇒ the 56-day cap. */
  hasTarget: boolean
  /** `occurred_at` of its newest given or partial dose, or null when none is logged. */
  lastDoseAt: string | null
}

/** One row of `care_acknowledgements`, with the scope its source names. */
export interface AckFact {
  id: string
  sign: SymptomType
  source: AckSource
  /** The visit day, the tap day, or the trial / course start (a local DATE). */
  anchorOn: string
  /** When the owner wrote it. Co-sign rows must postdate it, and the latch reads it. */
  createdAt: string
  /** Set on a retraction row: the answer it takes back. A retraction is never an answer. */
  retracts: string | null
  trial: AckTrialScope | null
  course: AckCourseScope | null
  /** The visit a visit-sourced answer names, as the shell found it, or null when the read found
   *  none (no link, a hard-deleted visit, another pet's). Required so no caller can leave it out:
   *  only `answerStandsOnAnExam` reads it. Ignored on every other source. */
  visit: AckVisitFact | null
}

/** The visit behind an `at_vet_tick` / `visit_answer` (vet_visits, by `id, channel, deleted_at, visited_at`). */
export interface AckVisitFact {
  /** `vet_visits.channel`: 'in_clinic' is an exam; 'phone', 'text', 'email' are contacts. */
  channel: string | null
  deleted: boolean
  /** `vet_visits.visited_at` as it stands NOW (a local DATE), or null when the row holds none.
   *  Required so no caller can leave it out (CUL-2934 ruling A): only `answerStandsOnAnExam` reads it. */
  visitedOn: string | null
}

/**
 * CUL-2841 (PM ruling A on CUL-2835): a visit answer stands only on an EXAM. "Talked about it" on a
 * visit later corrected to a call, text or email is no longer an answer about an exam, so it never
 * stands a concern down. The phone retracts what it still holds; this covers the answers it does
 * not (another phone, a reinstall). Every unknown fails loud: no visit, a deleted one, a NULL or
 * unrecognised channel, and (CUL-2934 A) a visit no longer dated the answer's `anchor_on`. A `my_vet_knows`, trial or course answer names no visit and is untouched.
 * The ONE predicate: `lapseReason` and the re-raise replay both read it, so the two cannot drift.
 */
export function answerStandsOnAnExam(ack: Pick<AckFact, 'source' | 'visit' | 'anchorOn'>): boolean {
  if (ack.source !== 'at_vet_tick' && ack.source !== 'visit_answer') return true
  const v = ack.visit
  if (v === null || v === undefined || v.deleted || v.channel !== 'in_clinic') return false
  // CUL-2934 ruling A (PM, 2026-12-02; CUL-2957 instance 1): the answer is about the visit ON ITS
  // DAY. A visit whose date has since moved, on any phone, through any writer, no longer stands
  // behind an answer stamped with the old day: moved earlier it may predate the concern, moved
  // later the answer's reference month is the wrong one. A NULL or different date fails loud.
  // The phone retracts what it holds; this covers the answers it does not and the gaps between
  // a read and a write. Exact string equality: both are the same Postgres DATE, read as text.
  return typeof v.visitedOn === 'string' && v.visitedOn === ack.anchorOn
}

/** An appointment, reduced to its dates (§4.7; AC 10 as amended allows exactly these columns)
 *  and one boolean the shell derives from its reason (CUL-2793, below). */
export interface AppointmentFact {
  id: string
  scheduledAt: string
  cancelledAt: string | null
  deletedAt: string | null
  /** CUL-2793: a booking the old "set a date" wheel may have written by itself, so nobody may
   *  have booked it. It never stands as a booked visit. The shell sets it from the row's reason
   *  with `isPossibleRecheckPhantom` and passes no reason text on. */
  possibleRecheckPhantom: boolean
  /** CUL-2829: what the appointment's own attendance link (`vet_visit_id`) says the visit was.
   *  'unlinked': no visit logged against it yet. 'exam': an `in_clinic` visit. 'not_exam': a call,
   *  text or email, a deleted visit, a NULL or unknown channel, or a link the read did not return
   *  (every unknown fails loud). Required so no caller can leave it out: only
   *  `passedBookingCanQuiet` reads it. The shell passes the link's verdict, never the visit. */
  attendance: AppointmentAttendance
}

export type AppointmentAttendance = 'unlinked' | 'exam' | 'not_exam'

/**
 * CUL-2793: the client's rule, on the server. It mirrors `isPhantomRecheckBooking` in
 * lib/vetVisits.ts (CUL-2788, #1542), and guards/recheckPhantomParity.test.ts holds the two to the
 * same answer on every reason (C-34). Before the after-visit fix, spinning the recheck wheel wrote a real `vet_appointments`
 * row with reason `recheck`, and installed old builds still do; no narrower test told those apart
 * from a booking the owner made (two adversarial passes on #1542). So every reason-`recheck` row
 * is a possible phantom, and a phantom never quiets a concern: the engine errs loud. A booking the
 * owner really made from the recheck row carries the same reason and stops quieting too (LOUD).
 * Telling them apart needs a mark an old build cannot write, which is the PM's ruling.
 */
export function isPossibleRecheckPhantom(reason: string | null | undefined): boolean {
  return typeof reason === 'string' && reason.trim().toLowerCase() === 'recheck'
}

/** The record BEHIND the Signal's lookback, back to the earliest answer's anchor less the
 *  reference window, so §4.2's reference is always rebuilt from the record and never read back
 *  from the cache (adversarial D7). Disjoint from the Signal's own pulls: [sinceIso, lookback). */
export interface CareHistory {
  sinceIso: string
  symptoms: readonly { id: string; type: SymptomType; occurredAt: string }[]
  /** Every non-deleted event instant (but the look's `check_in`): "days with anything logged". */
  loggedAt: readonly string[]
  /** The lethargy rows in it (C1a's "new" reads the 28 days before the anchor). */
  lethargyAt: readonly string[]
}

/** What the shell read for EN-9, only while `engines_v3_en9` is on. */
export interface CareRecord {
  acknowledgements: readonly AckFact[]
  appointments: readonly AppointmentFact[]
  /** `occurred_at` of every non-deleted `lethargy` row in the read window (C1a source 2). */
  lethargyAt: readonly string[]
  /** Null when every answer's reference lies inside the Signal's own lookback. */
  history: CareHistory | null
}

// CUL-2844: a Signal row's `generated_at` is the instant its build STARTED reading, and the row
// was written up to the function's wall-clock limit later (150 s free, 400 s paid). The §3.2 lapse
// asks whether an answer came before the row that dropped its concern, so it measures against the
// latest that row could have been WRITTEN: an answer given while the build ran lapses (the louder
// side: the owner is asked once more). Its own constant, not the client's GENERATION_LAG_CEILING_MS
// (lib/signalTrialAnchor.ts), which answers a different question at the same ten minutes (C-34).
export const PRIOR_ROW_WRITE_CEILING_MS = 10 * 60_000

export const EMPTY_CARE_RECORD: CareRecord = { acknowledgements: [], appointments: [], lethargyAt: [], history: null }

/**
 * CUL-2847: does an answer predate the previous row (§3.2 D4), so it lapses? `created_at` is the
 * server's clock when the answer SYNCED, not when it was tapped (082 grants the phone no write to
 * it), so an answer tapped offline before that row and synced after it looked newer than the row
 * and quieted the concern when it came back. What the server does hold:
 * - "My vet knows" is tapped only on a concern card carrying a care state (`careStateTakesAnswers`).
 *   A previous row that dropped the concern, or held it with no care fact, offered no such card, so
 *   one standing beside it was tapped on an older card: it lapses whenever it synced.
 * - `dropped` (the row held no concern on the sign): every other answer also lapses when its
 *   `anchor_on` (the visit's day, the trial's or course's start) is no later than the day after the
 *   row's. One tapped before the drop is anchored on or before that day however late it synced; the
 *   day of slack covers a phone east of the profile's zone (adversarial pass 1). A visit two or more
 *   days after the drop is vet contact after the concern left, and stands. A row that held the
 *   concern keeps the server-clock test for these: an answer about an old visit, written after it,
 *   is the owner's word on a concern that may never have left.
 * Every arm only adds lapses (the owner is asked once more). An unreadable anchor lapses too.
 */
export function answerPredatesRow(a: AckFact, rowWrittenByMs: number, tz: string | undefined, dropped: boolean): boolean {
  if (a.source === 'my_vet_knows') return true
  if (Date.parse(a.createdAt) < rowWrittenByMs) return true
  if (!dropped) return false
  const anchor = localDayIndexOf(a.anchorOn, tz)
  return anchor === null || anchor <= localDayIndex(rowWrittenByMs, tz) + 1
}

/** How far back the shell will read for a reference: an answer anchored earlier than this lapses. */
export const CARE_HISTORY_MAX_DAYS = 730

export interface CareStateArgs {
  record: CareRecord
  symptoms: readonly SymptomEvent[]
  /** Every event instant in the read (EN-10's `loggedAt`): "days with anything logged". */
  loggedAt: readonly string[]
  /** The instant the pulls read from. A window before it is not counted. */
  readSinceIso: string
  /** The last visit before today, a DATE (EN-10's read), or null. A zero is withheld near it. */
  lastVisitOn: string | null
  /** CUL-2765 — the last contact of any channel before today, a DATE, or null. Masking only: a
   *  zero is withheld near it as near an exam (R5); it is never a visit day. */
  lastContactOn: string | null
  courses: readonly MaskCourse[]
  timezone: string | undefined
  nowMs: number
  petName: string
  episodeGapHours: number
  /** ⑦'s recency floor for the sign (`chronicityFloorsFor(...).ongoingRecencyDays`). */
  recencyDaysFor: (sign: SymptomType) => number
  /** The previous cache row's findings, untyped (the latch and the frozen reference). */
  priorFindings: unknown
  /** When the previous row was generated, or null. */
  priorGeneratedAtMs: number | null
  /** The shell asked for the previous row and the read failed (CUL-1663). Absent means false.
   *  The step treats a missing row the same way (CUL-1667): an answer implies a row was written. */
  priorReadFailed?: boolean
  /** Whether `sign`'s chronicity lane fired over the record as it stood at `ms` (the pipeline
   *  runs detection over the events up to then). Absent in unit tests: the pair falls back to
   *  the other sign's first onset. */
  wasChronicAt?: (sign: SymptomType, ms: number) => boolean
  /** CUL-2898: is `sign` rising on its own stats (detection's `foldedWorsening`)? A chronicity card
   *  whose sign reads anything but 'not_rising' keeps Ruling A's no-quiet exemption. Absent counts
   *  as 'not_measured': a missed wiring is louder, never quieter. */
  risingOnSign?: (sign: SymptomType) => WorseningOnSign
  config?: CareStateConfig
}

// ── The output ────────────────────────────────────────────────────────────────

export type CareStateValue = 'raised' | 'with_vet' | 'recheck_booked' | 'visit_booked' | 'raised_again'

/** CUL-2652: the booked visit a finding carries. `on` is the appointment's LOCAL day (YYYY-MM-DD);
 *  `passed` is set in the week after it, while "How did it go?" is unanswered. */
export interface BookedVisit {
  on: string
  appointmentId: string
  passed: boolean
}
export type ReRaiseReason = 'rate' | 'dense' | 'co_sign' | 'pair'

/** The frozen reference (§4.2): its window, as epoch-day indexes, and what it counted. */
export interface CareReference {
  fromDay: number
  toDay: number
  episodes: number
  loggedDays: number
  /** True when it was taken before the anchor; false when it was the first window after. */
  beforeAnchor: boolean
}

/** The `careState` field on a concern finding. Absent on every finding flag-off. */
export interface CareStateFact {
  state: CareStateValue
  /** The live answer this state rests on; null on `raised`. */
  ackId: string | null
  source: AckSource | null
  anchorOn: string | null
  reference: CareReference | null
  /** Set on `raised_again`: which test brought it back. */
  reason: ReRaiseReason | null
  /** Set on `recheck_booked`: the appointment's day. */
  recheckOn: string | null
  /** CUL-2652: the booked visit, on `visit_booked` (upcoming or just passed) and, upcoming only,
   *  on a `raised` worsening card or a `raised_again` concern. Absent when none: the key is never
   *  written without one, so a pet with no booking keeps the shipped row byte for byte. */
  bookedVisit?: BookedVisit
  /** CUL-1545: when a run first said this concern was back (an ISO instant). Kept on every later
   *  state while the concern stays in the set, so the latch (§4.5) holds until a live answer
   *  written after it, about a day on or after it, exists, and comes back if that answer is
   *  retracted or lapses. Replaced only by a fresh re-raise. Absent on a concern never re-raised. */
  raisedAgainAt?: string
  /** CUL-1600: the local day of `raisedAgainAt` (YYYY-MM-DD) as the run that set it saw it, so a
   *  later run whose timezone read failed (UTC) still compares an answer's date against the day
   *  the owner lived. Written beside `raisedAgainAt`, always. */
  raisedAgainOn?: string
  /** Set on `raised_again`: the "Back because …" sentence on its own (DF-8), which also opens
   *  `text`. Its own field so Home draws it without splitting a sentence that carries the
   *  pet's name ("Mr. Biggles"), PR-35's code review. Absent on every other state. */
  backLine?: string | null
  /** CUL-1290 (PR-34): on `with_vet` only, the one question when the answer is old and no recheck
   *  is recorded. The key is ABSENT while the knob is off
   *  (`recheckQuestionDays` null), so the cache row is byte-identical to the shipped engine. */
  recheckQuestion?: string | null
  /** The cached sentence for this state, template-only (AC 8). Null on `raised`: the lane's own
   *  sentence stands, phrased as it always was. */
  text: string | null
  /** Answers about this sign that lapsed when the concern left the set (§3.2). Carried forward
   *  run to run (only ever louder), because the run that saw the concern gone is the only one
   *  that can tell. */
  lapsed: string[]
}

export type WithCareState<F extends Finding = Finding> = F & { careState?: CareStateFact }

// ── Small helpers ─────────────────────────────────────────────────────────────

const CONCERN_TYPES = new Set<Finding['type']>(['symptom_chronicity', 'symptom_worsening'])

/** A concern is a chronicity or worsening SAFETY finding: one sign, one care state (§3.1). */
export function concernSignOf(f: Finding): SymptomType | null {
  if (!CONCERN_TYPES.has(f.type) || f.priorityClass !== 'safety') return null
  const s = (f as { symptomType?: unknown }).symptomType
  return typeof s === 'string' ? (s as SymptomType) : null
}

/** `with_vet`, `recheck_booked` and `visit_booked`: the states that carry no ask. */
export function isWatched(state: CareStateValue | null | undefined): boolean {
  return state === 'with_vet' || state === 'recheck_booked' || state === 'visit_booked'
}

export function careStateOf(f: Finding): CareStateFact | null {
  const c = (f as { careState?: unknown }).careState
  return c && typeof c === 'object' ? (c as CareStateFact) : null
}

/** The cached sentence for a finding's care state, or null when the lane's own stands. */
export function careStateText(f: Finding): string | null {
  const c = careStateOf(f)
  return c && typeof c.text === 'string' && c.text.length > 0 ? c.text : null
}

const possessive = (name: string) => (name.endsWith('s') ? `${name}'` : `${name}'s`)
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

// ── The exact conditional binomial (§4.2) ─────────────────────────────────────

const LOG_FACT: number[] = [0]
function logFact(n: number): number {
  for (let i = LOG_FACT.length; i <= n; i += 1) LOG_FACT[i] = LOG_FACT[i - 1] + Math.log(i)
  return LOG_FACT[n]
}

/** P(X ≥ a) for X ~ Binomial(n, q). Exact; n here is tens of episodes. */
export function binomialUpperTail(a: number, n: number, q: number): number {
  if (a <= 0) return 1
  if (a > n) return 0
  if (q <= 0) return 0
  if (q >= 1) return 1
  let p = 0
  for (let k = a; k <= n; k += 1) {
    p += Math.exp(logFact(n) - logFact(k) - logFact(n - k) + k * Math.log(q) + (n - k) * Math.log(1 - q))
  }
  return Math.min(1, p)
}

/**
 * The Poisson rate comparison, as the exact conditional binomial (§4.2): given n = a + b episodes
 * over logged days Lc (current) and Lr (reference), a ~ Binomial(n, Lc / (Lc + Lr)) under no
 * change; one-sided for excess. Fires when p < α AND the current rate is at least r × the
 * reference rate (a·Lr ≥ r·b·Lc, so a reference of zero episodes needs only the p-value).
 */
export function rateTestFires(a: number, b: number, lc: number, lr: number, cfg: CareStateConfig): boolean {
  if (lc <= 0 || lr <= 0) return false
  if (a * lr < cfg.rateRatio * b * lc) return false
  return binomialUpperTail(a, a + b, lc / (lc + lr)) < cfg.alpha
}

// ── The record, indexed by local day ──────────────────────────────────────────

interface DayIndex {
  today: number
  /** The first local day the read covers in full. */
  firstFullDay: number
  /** Episode onsets per local day, for one sign (⑦'s 3 h collapse, §4.2's unit). */
  onsets: (sign: SymptomType) => number[]
  /** Distinct local days carrying a row of the sign (the dense-day arm's unit). */
  signDays: (sign: SymptomType) => Set<number>
  /** Distinct local days with anything logged. */
  logged: Set<number>
}

function indexRecord(args: CareStateArgs): DayIndex {
  const tz = args.timezone
  const today = localDayIndex(args.nowMs, tz)
  const readFromMs = Date.parse(args.readSinceIso)
  const firstFullDay = Number.isFinite(readFromMs) ? localDayIndex(readFromMs, tz) + 1 : Number.POSITIVE_INFINITY
  const logged = new Set<number>()
  for (const iso of args.loggedAt) {
    const ms = Date.parse(iso)
    if (Number.isFinite(ms)) logged.add(localDayIndex(ms, tz))
  }
  for (const e of args.symptoms) {
    const ms = Date.parse(e.occurredAt)
    if (Number.isFinite(ms)) logged.add(localDayIndex(ms, tz))
  }
  const onsetCache = new Map<SymptomType, number[]>()
  const dayCache = new Map<SymptomType, Set<number>>()
  const msOf = (sign: SymptomType) =>
    args.symptoms.filter((e) => e.type === sign).map((e) => Date.parse(e.occurredAt)).filter((ms) => Number.isFinite(ms)).sort((x, y) => x - y)
  return {
    today,
    firstFullDay,
    logged,
    onsets: (sign) => {
      let v = onsetCache.get(sign)
      if (!v) {
        v = collapseToEpisodeOnsets(msOf(sign), args.episodeGapHours).map((ms) => localDayIndex(ms, tz))
        onsetCache.set(sign, v)
      }
      return v
    },
    signDays: (sign) => {
      let v = dayCache.get(sign)
      if (!v) {
        v = new Set(msOf(sign).map((ms) => localDayIndex(ms, tz)))
        dayCache.set(sign, v)
      }
      return v
    },
  }
}

function countIn(days: readonly number[], from: number, to: number): number {
  let c = 0
  for (const d of days) if (d >= from && d <= to) c += 1
  return c
}
function loggedIn(logged: Set<number>, from: number, to: number): number {
  let k = 0
  for (let d = from; d <= to; d += 1) if (logged.has(d)) k += 1
  return k
}

/** What a sign's course is read from. */
type CourseRecord = Pick<CareStateArgs, 'symptoms' | 'episodeGapHours' | 'recencyDaysFor'>

// ── The live answer (§3.2) ────────────────────────────────────────────────────

/**
 * The first onset of the sign's CURRENT course: the first episode after the last quiet gap long
 * enough that ⑦ stopped firing (its recency floor). An answer given before it belongs to an
 * earlier course and lapsed at that stand-down (§3.2, AC 14). Null when no episode is in the read.
 */
export function courseStartMs(args: CourseRecord, sign: SymptomType): number | null {
  const ms = collapseToEpisodeOnsets(
    args.symptoms.filter((e) => e.type === sign).map((e) => Date.parse(e.occurredAt)).filter((x) => Number.isFinite(x)).sort((x, y) => x - y),
    args.episodeGapHours,
  )
  if (ms.length === 0) return null
  const gapMs = (args.recencyDaysFor(sign) + 1) * MS_PER_DAY
  let start = ms[0]
  for (let i = 1; i < ms.length; i += 1) if (ms[i] - ms[i - 1] > gapMs) start = ms[i]
  return start
}

/** Why an answer is not live, or null when it is. Exported for the tests. */
export function lapseReason(ack: AckFact, args: CareStateArgs, retracted: ReadonlySet<string>, courseStart: number | null, cfg: CareStateConfig): string | null {
  const tz = args.timezone
  const today = localDayIndex(args.nowMs, tz)
  const created = Date.parse(ack.createdAt)
  const anchor = localDayIndexOf(ack.anchorOn, tz)
  if (!Number.isFinite(created) || anchor === null) return 'malformed'
  if (retracted.has(ack.id)) return 'retracted'
  if (created > args.nowMs) return 'future'
  // A date the owner wrote can lie ahead (adversarial D2): an anchor after today, or a "my vet
  // knows" / visit answer dated after it was written, would hold a count-less "with your vet"
  // until the date arrived. Neither is an answer about what has happened.
  if (anchor > today) return 'future_anchor'
  if (ack.source !== 'vet_started_trial' && ack.source !== 'vet_started_course' && anchor > localDayIndex(created, tz)) return 'anchor_after_answer'
  // An answer given before this course began covered an earlier one (the January answer, a
  // stand-down, a September recurrence: born raised).
  if (courseStart === null || created < courseStart) return 'earlier_course'
  // A visit answer must postdate the concern: a February vaccine visit never covers June.
  if ((ack.source === 'at_vet_tick' || ack.source === 'visit_answer') && anchor < localDayIndex(courseStart, tz)) {
    return 'visit_before_onset'
  }
  // CUL-2841: a visit answer whose visit is not an exam (corrected to a call, deleted, unknown).
  // Not in NEVER_LIVE: the answer may have stood before the correction, so the re-raise replay
  // still walks it (its re-raise is kept, louder), and `supersededOn` never lets it cover another.
  if (!answerStandsOnAnExam(ack)) return 'not_an_exam'
  // §4.2's reference is rebuilt from the record on every run (adversarial D7): the only other store
  // is the previous cache row, which the owner can write. The shell reads the history behind the
  // lookback back to this answer's anchor (CareHistory), so this fires only for an anchor older
  // than CARE_HISTORY_MAX_DAYS, or when that read failed: the concern then asks again (louder).
  const readFrom = Date.parse(args.readSinceIso)
  if (Number.isFinite(readFrom) && anchor - cfg.referenceDays < localDayIndex(readFrom, tz) + 1) return 'reference_out_of_read'
  return scopeLapseReason(ack, today, created, cfg, tz)
}

/** Why a trial or course answer stopped on its own clock as of local day `today`, or null.
 *  Its own function so the record rebuild can ask it alone (CUL-1600): asked through
 *  `lapseReason`, an earlier reason (a reference out of the read) hides it. */
function scopeLapseReason(ack: AckFact, today: number, created: number, cfg: CareStateConfig, tz: string | undefined): string | null {
  if (ack.source === 'vet_started_trial') {
    const t = ack.trial
    if (!t) return 'scope_missing'
    const s = localDayIndexOf(t.startedOn, tz)
    if (s === null) return 'scope_missing'
    if (t.endedOn) {
      const e = localDayIndexOf(t.endedOn, tz)
      if (e === null || e < today) return 'trial_ended'
    }
    const target = t.initialTargetDays
    if (target !== null && Number.isFinite(target) && today > s + Math.floor(target) - 1) return 'trial_target_reached'
  }
  if (ack.source === 'vet_started_course') {
    const c = ack.course
    if (!c) return 'scope_missing'
    if (c.endedOn) {
      const e = localDayIndexOf(c.endedOn, tz)
      if (e === null || e < today) return 'course_ended'
    } else if (c.status === 'completed' || c.status === 'stopped') {
      return 'course_ended'
    }
    if (c.lastDoseAt) {
      const last = Date.parse(c.lastDoseAt)
      if (Number.isFinite(last) && today > localDayIndex(last, tz) + cfg.courseAfterLastDoseDays) return 'course_last_dose'
    }
    // The 56-day cap binds a course with no target, and also one with a target but no logged
    // dose (adversarial D3): otherwise an answer about a course nobody logs never ends.
    if ((!c.hasTarget || c.lastDoseAt === null) && today > localDayIndex(created, tz) + cfg.courseNoTargetCapDays) return 'course_cap'
  }
  return null
}

/** The newest live answer for the sign, or null (the only one lapsed ⇒ raised). */
export function liveAck(sign: SymptomType, args: CareStateArgs, cfg: CareStateConfig, lapsed: ReadonlySet<string> = new Set()): AckFact | null {
  return liveAcks(sign, args, cfg, lapsed)[0] ?? null
}

/** Every live answer about `sign`, newest written first (unretracted, unlapsed). */
function liveAcks(sign: SymptomType, args: CareStateArgs, cfg: CareStateConfig, lapsed: ReadonlySet<string>): AckFact[] {
  const acks = args.record.acknowledgements
  const retracted = new Set([...acks.filter((a) => a.retracts).map((a) => a.retracts as string), ...lapsed])
  const start = courseStartMs(args, sign)
  return acks
    .filter((a) => a.sign === sign && !a.retracts)
    .filter((a) => lapseReason(a, args, retracted, start, cfg) === null)
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt) || (a.id < b.id ? 1 : -1))
}

/**
 * §4.5 (CUL-1545): whether an answer is one "dated after the re-raise". Both halves: WRITTEN after
 * the run that said the concern was back (so the answer the re-raise was tested against never
 * counts), and ABOUT a day on or after that run's day (`anchor_on`: the visit, the trial or course
 * start, the tap day). A visit, trial or course from before the concern came back is an answer
 * about the old concern, however late it is written.
 *
 * CUL-1600: the day half compares against the marker's own day (`raisedAgainOn`, stored by the run
 * that set it), never this run's reading of the instant, so a run that fell back to UTC cannot
 * accept a visit on the eve of the re-raise. And a trial or course answer is about the earlier of
 * the day the owner wrote and the trial's or course's own start: the honest client writes the
 * start, and a later `anchor_on` would turn an old trial into an answer (louder only).
 */
export function answersReRaise(ack: AckFact, raisedAgainMs: number, tz: string | undefined, raisedAgainDay?: number): boolean {
  const created = Date.parse(ack.createdAt)
  const anchor = aboutDay(ack, tz)
  const day = raisedAgainDay ?? localDayIndex(raisedAgainMs, tz)
  return Number.isFinite(created) && created > raisedAgainMs && anchor !== null && anchor >= day
}

/** The day an answer is ABOUT, for the latch: its anchor, or the earlier scope start (CUL-1600). */
function aboutDay(ack: AckFact, tz: string | undefined): number | null {
  const anchor = localDayIndexOf(ack.anchorOn, tz)
  if (anchor === null) return null
  const scopeOn = ack.source === 'vet_started_trial' ? ack.trial?.startedOn : ack.source === 'vet_started_course' ? ack.course?.startedOn : null
  const scope = typeof scopeOn === 'string' ? localDayIndexOf(scopeOn, tz) : null
  return scope === null ? anchor : Math.min(anchor, scope)
}

// ── The reference (§4.2) ──────────────────────────────────────────────────────

/** The day counting starts from: the anchor's next day, or the trial's first day (TD-5 call 2). */
function countFromDay(ack: AckFact, tz: string | undefined): number | null {
  const a = localDayIndexOf(ack.anchorOn, tz)
  if (a === null) return null
  return ack.source === 'vet_started_trial' ? a : a + 1
}

/** The window the reference is taken BEFORE: the anchor, or the trial's start. */
function referenceAnchorDay(ack: AckFact, tz: string | undefined): number | null {
  return localDayIndexOf(ack.anchorOn, tz)
}

/**
 * The reference window, frozen. The 28 days before the anchor when they are in the read and
 * logged on at least 20; else the FIRST 28-day window after the anchor that clears the floor
 * and ends before today's current window starts. It never slides: a fixed rule over the record
 * finds the same window on every run. Null while no window qualifies.
 */
export function referenceFor(
  sign: SymptomType,
  ack: AckFact,
  ix: DayIndex,
  cfg: CareStateConfig,
  tz: string | undefined,
): CareReference | null {
  const anchor = referenceAnchorDay(ack, tz)
  if (anchor === null) return null
  const len = cfg.referenceDays
  const floor = Math.ceil((cfg.referenceFloor * len) / 28)
  const onsets = ix.onsets(sign)
  const pre = { from: anchor - len, to: anchor - 1 }
  if (pre.from >= ix.firstFullDay) {
    const k = loggedIn(ix.logged, pre.from, pre.to)
    if (k >= floor) return { fromDay: pre.from, toDay: pre.to, episodes: countIn(onsets, pre.from, pre.to), loggedDays: k, beforeAnchor: true }
  } else {
    // The window has left the read; lapseReason has already lapsed such an answer, so this is
    // reached only by a direct caller. No reference, never one read back from the cache.
    return null
  }
  // The post-anchor search starts at the anchor, never at the read's edge (a start clamped to the
  // edge would move forward each day). It is in the read whenever the pre-anchor window is.
  const lastEnd = ix.today - cfg.currentDays
  for (let from = anchor + 1; from + len - 1 <= lastEnd; from += 1) {
    const to = from + len - 1
    const k = loggedIn(ix.logged, from, to)
    if (k >= floor) return { fromDay: from, toDay: to, episodes: countIn(onsets, from, to), loggedDays: k, beforeAnchor: false }
  }
  return null
}

// ── The re-raise tests (§4.2, §4.3, C1a, the pair) ─────────────────────────────

/** The current window ending on day d: [d − 13, d]. */
function currentWindow(d: number, cfg: CareStateConfig) {
  return { from: d - cfg.currentDays + 1, to: d }
}

/**
 * Persistence (§4.2): a firing at t and again at t' with t' − t in [7, 14], and no evening in
 * between below the coverage floor. Two unrelated flares months apart never add up. Returns the
 * day of the second firing, or null.
 */
export function persistentDay(
  firesOn: (d: number) => boolean,
  coveredOn: (d: number) => boolean,
  fromDay: number,
  today: number,
  cfg: CareStateConfig,
): number | null {
  for (let t = fromDay; t <= today - cfg.persistMinDays; t += 1) {
    if (!firesOn(t)) continue
    let ok = true
    for (let d = t + 1; d <= Math.min(today, t + cfg.persistMaxDays); d += 1) {
      if (!coveredOn(d)) {
        ok = false
        break
      }
      if (d - t >= cfg.persistMinDays && firesOn(d)) return d
    }
    if (!ok) continue
  }
  return null
}

/** What brought a watched concern back, and the pair the row then states. */
export interface ReRaise {
  reason: ReRaiseReason
  /** Day the trigger completed (an epoch-day index). */
  onDay: number
  /** For the rate arm: the current window's episodes on that day. */
  currentEpisodes?: number
  /** For the dense arm: the days with the sign in the last 7. */
  denseDays?: number
  /** For a co-sign: which sign, on how many days, since when. */
  coSign?: { sign: SymptomType | 'lethargy'; days: number; sinceDay: number }
  /** For the pair: the other sign's first onset (a DATE). */
  pairSign?: SymptomType
  pairSinceDay?: number
}

/** The co-signs C1a names for a concern's sign. Itch, scratch, skin and cough take none in v1. */
export function coSignsFor(sign: SymptomType): (SymptomType | 'lethargy')[] {
  if (sign === 'vomit') return ['diarrhea', 'lethargy']
  if (sign === 'diarrhea') return ['vomit', 'lethargy']
  return []
}

interface ReRaiseArgs {
  sign: SymptomType
  ack: AckFact
  reference: CareReference | null
  ix: DayIndex
  args: CareStateArgs
  cfg: CareStateConfig
  /** The other sign of the cough/vomit pair, when its chronicity finding is live now. */
  pairOnsetIso: string | null
  /** Whether the other sign's chronicity lane fired as of the answer (from the record). */
  pairChronicAtAnswer: boolean | null
  /** The other sign's CURRENT course start under the gap rule (never ⑦'s sliding first onset,
   *  which moves forward with its window: adversarial third pass). */
  pairCourseStartMs: number | null
}

/**
 * The pair arm's ONE rule (the step and the retraction replay both ask it): the other sign's
 * course turned chronic after the answer. Either half is a change after the answer: the lane was
 * not firing then, or the course firing now began after it (a course that stood down and came
 * back). The halves ADD (adversarial re-check of D6: the record read replacing the onset test
 * silenced the second case).
 */
function pairTurnedAfter(x: Pick<ReRaiseArgs, 'pairChronicAtAnswer' | 'pairCourseStartMs'>, createdMs: number): boolean {
  const otherStart = x.pairCourseStartMs
  return x.pairChronicAtAnswer === false || (otherStart !== null && otherStart > createdMs)
}

export function findReRaise(x: ReRaiseArgs): ReRaise | null {
  const { sign, ack, reference, ix, args, cfg } = x
  const tz = args.timezone
  const createdMs = Date.parse(ack.createdAt)
  const evalFrom = Math.max(localDayIndex(createdMs, tz), ix.firstFullDay + cfg.currentDays - 1)
  const covered = (d: number) => {
    const w = currentWindow(d, cfg)
    return w.from >= ix.firstFullDay && loggedIn(ix.logged, w.from, w.to) >= cfg.currentFloor
  }
  const found: ReRaise[] = []

  // §4.2 the rate test, against the frozen reference. The current window must not overlap the
  // reference (a post-anchor reference ends at least a window before the first evaluation).
  if (reference) {
    const onsets = ix.onsets(sign)
    const fires = (d: number) => {
      const w = currentWindow(d, cfg)
      if (w.from <= reference.toDay || !covered(d)) return false
      return rateTestFires(countIn(onsets, w.from, w.to), reference.episodes, loggedIn(ix.logged, w.from, w.to), reference.loggedDays, cfg)
    }
    const day = persistentDay(fires, covered, evalFrom, ix.today, cfg)
    if (day !== null) {
      const w = currentWindow(day, cfg)
      found.push({ reason: 'rate', onDay: day, currentEpisodes: countIn(onsets, w.from, w.to) })
    }
  }

  // §4.3 the dense-day arm: ④'s firm floor, with the same persistence. A floor the engine already
  // trusts is never silenced by a care state.
  {
    const days = ix.signDays(sign)
    const denseOn = (d: number) => countIn([...days], d - cfg.denseWindowDays + 1, d) >= cfg.denseDayFloor
    // A dense week must lie wholly after the answer (adversarial N1): a week the owner had
    // already seen when she answered is not a tested change.
    const denseFrom = Math.max(evalFrom, localDayIndex(createdMs, tz) + cfg.denseWindowDays)
    const day = persistentDay((d) => covered(d) && denseOn(d), covered, denseFrom, ix.today, cfg)
    if (day !== null) found.push({ reason: 'dense', onDay: day, denseDays: countIn([...days], day - cfg.denseWindowDays + 1, day) })
  }

  // C1a co-signs: presence only, on ≥ coSignMinDays local days inside one current window, every
  // qualifying row after the answer was written, and NEW: no row of it in the 28 days before the
  // anchor. A pre-anchor window the read does not reach cannot show "new", so it does not fire
  // (the quieter reading, inside the 5% cap the ruling binds it to).
  const anchor = localDayIndexOf(ack.anchorOn, tz)
  if (anchor !== null && anchor - cfg.coSignNewDays >= ix.firstFullDay) {
    for (const co of coSignsFor(sign)) {
      const instants = co === 'lethargy'
        ? args.record.lethargyAt
        : args.symptoms.filter((e) => e.type === co).map((e) => e.occurredAt)
      const ms = instants.map((i) => Date.parse(i)).filter((m) => Number.isFinite(m))
      const allDays = ms.map((m) => localDayIndex(m, tz))
      if (countIn(allDays, anchor - cfg.coSignNewDays, anchor - 1) > 0) continue
      const afterDays = [...new Set(ms.filter((m) => m > createdMs).map((m) => localDayIndex(m, tz)))].sort((a, b) => a - b)
      for (let i = 0; i + cfg.coSignMinDays - 1 < afterDays.length; i += 1) {
        const last = afterDays[i + cfg.coSignMinDays - 1]
        if (last - afterDays[i] <= cfg.currentDays - 1 && last <= ix.today) {
          found.push({ reason: 'co_sign', onDay: last, coSign: { sign: co, days: countIn(afterDays, last - cfg.currentDays + 1, ix.today), sinceDay: afterDays[i] } })
          break
        }
      }
    }
  }

  // The cough/vomit pair (GAP-29): the other sign's course turned chronic after the answer. Read
  // from the record (was its lane firing when the answer was written?), never from the previous
  // row, so a run that skipped the step cannot lose the transition (adversarial D6). Without
  // that read, its first onset after the answer is the fallback.
  if (x.pairOnsetIso && pairTurnedAfter(x, createdMs)) {
    const onset = Date.parse(x.pairOnsetIso)
    found.push({ reason: 'pair', onDay: ix.today, pairSign: sign === 'vomit' ? 'cough' : 'vomit', pairSinceDay: Number.isFinite(onset) ? Math.max(localDayIndex(onset, tz), localDayIndex(createdMs, tz)) : ix.today })
  }

  // The earliest trigger is the one the row names.
  found.sort((a, b) => a.onDay - b.onDay)
  return found[0] ?? null
}

// ── The prior row (the latch and the frozen reference) ────────────────────────

/** A re-raise marker: the instant, and the local day it was said on (CUL-1600). */
export interface ReRaiseMarker {
  ms: number
  day: number
  /** False when the day is a stand-in (a pre-marker row's generation time): the copy names no date. */
  dated: boolean
  /** What brought it back, when the marker knows (a rebuilt or stored one). */
  reason: ReRaiseReason | null
}

/**
 * The louder of two markers, FIELD BY FIELD: the later instant and the later day, separately
 * (adversarial pass on PR-23c, #3). Picking one whole marker by its instant let a prior row with a
 * slightly later instant carry an EARLIER day in with it, and the day is the half `answersReRaise`
 * reads for "about a day on or after it": an owner-writable field that quieted. Fewer answers
 * postdate a later instant, and fewer are about a later day.
 */
function laterMarker(a: ReRaiseMarker | null, b: ReRaiseMarker | null): ReRaiseMarker | null {
  if (a === null) return b
  if (b === null) return a
  const byDay = b.day > a.day ? b : a
  return { ms: Math.max(a.ms, b.ms), day: byDay.day, dated: byDay.dated, reason: byDay.reason ?? (byDay === a ? b.reason : a.reason) }
}

interface PriorCare {
  state: CareStateValue
  ackId: string | null
  reason: ReRaiseReason | null
  lapsed: string[]
}

/** An instant as the engine stores one, else NaN. `Date.parse` alone reads "5" as a day in 2001. */
export function storedInstant(v: unknown): number {
  return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(v) ? Date.parse(v) : NaN
}

/**
 * A marker as a row stores it: the instant, and the day key when the row carries one. The stored day
 * decides, since this run may read the owner's zone differently (CUL-1600), and a zone nearly always
 * moves a day by one at most. A day further before its own instant than that is a damaged one, and an answer about an old
 * visit would clear it, so the instant's own day stands (CUL-3569). A later day is louder and stays.
 */
function markerOf(at: unknown, on: unknown, tz: string | undefined, reason: unknown = null): ReRaiseMarker | null {
  const ms = storedInstant(at)
  if (!Number.isFinite(ms)) return null
  const day = typeof on === 'string' ? localDayIndexOf(on, tz) : null
  const own = localDayIndex(ms, tz)
  return { ms, day: day === null || day < own - 1 ? own : day, dated: true, reason: reasonOf(reason) }
}

function reasonOf(r: unknown): ReRaiseReason | null {
  return r === 'rate' || r === 'dense' || r === 'co_sign' || r === 'pair' ? r : null
}

const CARE_STATES: Readonly<Record<CareStateValue, true>> = { raised: true, with_vet: true, recheck_booked: true, visit_booked: true, raised_again: true }
const isCareState = (v: unknown): v is CareStateValue => typeof v === 'string' && Object.prototype.hasOwnProperty.call(CARE_STATES, v)

/** The prior row's care state per sign, tolerant of any shape (a malformed entry reads as none). */
export function readPriorCare(raw: unknown): Map<string, PriorCare> {
  const out = new Map<string, PriorCare>()
  if (!Array.isArray(raw)) return out
  // A sign with any lane unread has no care fact, whatever its other lane says.
  const unread = new Set<string>()
  const loud: Record<CareStateValue, number> = { with_vet: 0, recheck_booked: 0, visit_booked: 0, raised: 1, raised_again: 2 }
  for (const e of raw) {
    const f = (e as { finding?: unknown } | null)?.finding as Record<string, unknown> | undefined
    if (!f || typeof f !== 'object' || !CONCERN_TYPES.has(f.type as Finding['type']) || typeof f.symptomType !== 'string') continue
    // CUL-2662 adversarial X4: only a SAFETY concern speaks for a sign, as in `priorConcernSigns`;
    // a care fact or carry on any other card (none the engine writes) could vouch for one with none.
    // The engine writes no other class on one, so the sign's other lane does not speak for it either.
    if (f.priorityClass !== 'safety') {
      unread.add(f.symptomType)
      continue
    }
    const c = f.careState as Record<string, unknown> | undefined
    if (!c || typeof c !== 'object') {
      // CUL-2662: a run that skipped the step left a bare carry instead of a care fact. It vouches
      // that the concern stayed in the set through that run, and it holds the lapses from before
      // it. It reads as `raised` (no answer of its own, never quieter); this run rebuilds the state.
      const carry = readCareCarry(f.careCarry)
      if (!carry) {
        if (f.careState !== undefined || f.careCarry !== undefined) unread.add(f.symptomType)
        continue
      }
      const prev = out.get(f.symptomType)
      out.set(f.symptomType, {
        state: prev && loud[prev.state] >= loud.raised ? prev.state : 'raised',
        ackId: prev?.ackId ?? null,
        reason: prev?.reason ?? carry.reason,
        lapsed: [...new Set([...(prev?.lapsed ?? []), ...carry.lapsed])],
      })
      continue
    }
    const state = c.state
    if (!isCareState(state)) {
      unread.add(f.symptomType)
      continue
    }
    // CUL-3538: the step always writes the list, so one that cannot be read is not "none lapsed": that
    // brought a lapsed answer back to quiet the concern. The sign then has no care fact and every
    // earlier answer lapses.
    const lapsed = readLapsed(c.lapsed)
    if (lapsed === null) {
      unread.add(f.symptomType)
      continue
    }
    const prev = out.get(f.symptomType)
    // Loudest wins when two lanes of one sign disagree; the lapsed lists are pooled (louder too).
    if (prev && loud[prev.state] >= loud[state]) {
      prev.lapsed = [...new Set([...prev.lapsed, ...lapsed])]
      continue
    }
    out.set(f.symptomType, {
      state,
      ackId: typeof c.ackId === 'string' ? c.ackId : null,
      reason: c.reason === 'rate' || c.reason === 'dense' || c.reason === 'co_sign' || c.reason === 'pair' ? c.reason : null,
      lapsed: [...new Set([...(prev?.lapsed ?? []), ...lapsed])],
    })
  }
  for (const sign of unread) out.delete(sign)
  return out
}

/**
 * The prior row's re-raise marker per sign (CUL-1545, CUL-1600). Each LANE resolves its own
 * marker first: the care state's `raisedAgainAt`, else a `raised_again` with no marker stands on
 * the row's generation time (`legacyMs`: no earlier than the true re-raise), else the bare
 * `raisedAgainLatch` a run that skipped the step stamped on the card. Then the latest across lanes
 * wins. A care state, marker or latch that is there and cannot be read stands on the generation time
 * too (CUL-3538): forgotten, an answer from before the re-raise could quiet the concern again. Resolving per lane matters: a pooled marker read before the fallback let one lane's early
 * marker outvote another lane's markerless `raised_again` (CUL-1600 residual 3).
 */
export function readPriorMarkers(raw: unknown, legacyMs: number | null, tz: string | undefined): Map<string, ReRaiseMarker> {
  const out = new Map<string, ReRaiseMarker>()
  if (!Array.isArray(raw)) return out
  for (const e of raw) {
    const f = (e as { finding?: unknown } | null)?.finding as Record<string, unknown> | undefined
    if (!f || typeof f !== 'object' || !CONCERN_TYPES.has(f.type as Finding['type']) || typeof f.symptomType !== 'string') continue
    // Where the row says there was, or may have been, a re-raise it cannot date.
    const standIn = (reason: unknown): ReRaiseMarker | null => legacyMs === null ? null : { ms: legacyMs, day: localDayIndex(legacyMs, tz), dated: false, reason: reasonOf(reason) }
    let lane: ReRaiseMarker | null = null
    if (f.careState !== undefined) {
      const c = (f.careState && typeof f.careState === 'object' ? f.careState : {}) as Record<string, unknown>
      const calm = isCareState(c.state) && c.state !== 'raised_again' && c.raisedAgainAt === undefined && c.raisedAgainOn === undefined
      lane = markerOf(c.raisedAgainAt, c.raisedAgainOn, tz, c.reason) ?? (calm ? null : standIn(c.reason))
    }
    if (f.raisedAgainLatch !== undefined) {
      const latch = (f.raisedAgainLatch && typeof f.raisedAgainLatch === 'object' ? f.raisedAgainLatch : {}) as Record<string, unknown>
      lane = laterMarker(lane, markerOf(latch.at, latch.on, tz) ?? standIn(null))
    }
    if (lane === null) continue
    const pooled = laterMarker(out.get(f.symptomType) ?? null, lane)
    if (pooled) out.set(f.symptomType, pooled)
  }
  return out
}

/**
 * CUL-3569: the signs a row says the care step was following: a care state, a latch or a carry on their
 * concern, readable or not. `unreadOnly` keeps to those a run with the flags unread has held since: a
 * carry marked `unread`, or a carry of null, which such a run leaves where it cannot vouch for the
 * answers (`readPriorCare` reads null as no care fact, so they lapse).
 */
export function followedSigns(rawPrior: unknown, unreadOnly = false): Set<string> {
  const out = new Set<string>()
  if (!Array.isArray(rawPrior)) return out
  for (const e of rawPrior) {
    const f = (e as { finding?: unknown } | null)?.finding as Record<string, unknown> | undefined
    if (!f || typeof f !== 'object' || !CONCERN_TYPES.has(f.type as Finding['type']) || typeof f.symptomType !== 'string') continue
    const held = f.careCarry === null || (f.careCarry as { unread?: unknown } | undefined)?.unread === true
    if (held || (!unreadOnly && (f.careState !== undefined || f.careCarry !== undefined || f.raisedAgainLatch !== undefined))) out.add(f.symptomType)
  }
  return out
}

/**
 * CUL-3569: the markers a run with the flags unread keeps: the prior row's, and the cough and vomit
 * pair's return when it is the first run to see one: the other sign is ongoing now and was not on the
 * prior row, or its course began after that row (`pairTurnedAfter`'s two halves). The next full run
 * looks for the return as well, but only while the other sign is still ongoing. Dated by the log the
 * other sign turned on, never by the clock, so two builds of one record write the same marker. Whether
 * the concern had been answered is not known here, so an unanswered one is marked too (louder).
 */
export function unreadRunMarkers(x: {
  markers: ReadonlyMap<string, ReRaiseMarker>
  prior: unknown
  priorGeneratedAtMs: number | null
  findings: readonly Finding[]
  record: CourseRecord
  wasChronicAt: (sign: SymptomType, ms: number) => boolean
  nowMs: number
  tz: string | undefined
}): Map<string, ReRaiseMarker> {
  const out = new Map(x.markers)
  const followed = followedSigns(x.prior)
  if (!Array.isArray(x.prior) || x.priorGeneratedAtMs === null) return out
  const gen = x.priorGeneratedAtMs
  const ongoing = (list: readonly unknown[], sign: SymptomType) => list.some((f) => {
    const g = f as { type?: unknown; symptomType?: unknown } | null | undefined
    return g?.type === 'symptom_chronicity' && g.symptomType === sign
  })
  const before = x.prior.map((e) => (e as { finding?: unknown } | null)?.finding)
  for (const [sign, other] of [['vomit', 'cough'], ['cough', 'vomit']] as const) {
    if (!followed.has(sign) || !ongoing(x.findings, other)) continue
    const symptoms = x.record.symptoms.filter((e) => e.type === other && Date.parse(e.occurredAt) <= x.nowMs)
    const start = courseStartMs({ ...x.record, symptoms }, other)
    if (start === null || (ongoing(before, other) && start <= gen)) continue
    const logs = symptoms.map((e) => Date.parse(e.occurredAt)).sort((a, b) => a - b)
    // A log from before the prior row that reached the server after it leaves none to find: the newest.
    const turned = logs.filter((m) => m > gen && m >= start).slice(0, TAKE_BACK_PROBE_CAP).find((m) => x.wasChronicAt(other, m + 1))
    const ms = turned ?? logs[logs.length - 1]
    const marker = laterMarker(x.markers.get(sign) ?? null, { ms, day: localDayIndex(ms, x.tz), dated: true, reason: 'pair' })
    if (marker) out.set(sign, marker)
  }
  return out
}

/**
 * The answer state a run that SKIPPED the step stamps on a concern card it detected (CUL-2662,
 * ruled A 2026-11-07): the prior row's lapse list for the sign, and its re-raise reason. Without
 * it the next full run reads "held the concern without a care fact" as continuity unknown and
 * lapses every answer (D4's re-check), and an incomplete read is routine (unsent phone entries,
 * CUL-1984), so one open with unsynced entries voided every answer for good.
 */
export interface CareCarry {
  lapsed: string[]
  reason: ReRaiseReason | null
  /** CUL-3569: a run since the last care step could not read the flags, so it could neither test an
   *  answer nor mark a return. The next full run looks for one (`replayPair`). */
  unread?: true
}

function readCareCarry(raw: unknown): CareCarry | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const lapsed = readLapsed(r.lapsed)
  return lapsed === null ? null : { lapsed, reason: reasonOf(r.reason), ...(r.unread === true ? { unread: true } : {}) }
}

/** A stored lapse list, or null when it, or an id in it, cannot be read. */
function readLapsed(raw: unknown): string[] | null {
  return Array.isArray(raw) && raw.every((x) => typeof x === 'string') ? [...raw as string[]] : null
}

/**
 * Per sign, the carry a skipping run stamps, or nothing. It may vouch only for what ITS prior row
 * vouched for: the read succeeded, the row has a generation time, and it holds the concern WITH a
 * care fact or a carry. Any other prior (unreadable, missing, unbounded, the concern absent, or
 * present with no care fact) gets no carry, so the next full run lapses exactly as it would have.
 * Louder than the record by construction: the carry only ever adds the lapses it was handed.
 */
export function priorCareCarry(priorFindings: unknown, priorGeneratedAtMs: number | null, priorReadFailed: boolean, flagsUnread = false): Map<string, CareCarry> {
  const out = new Map<string, CareCarry>()
  if (priorReadFailed || priorGeneratedAtMs === null || !Number.isFinite(priorGeneratedAtMs)) return out
  const signs = priorConcernSigns(priorFindings)
  if (signs === null) return out
  const unread = followedSigns(priorFindings, true)
  for (const [sign, p] of readPriorCare(priorFindings)) {
    if (signs.has(sign)) out.set(sign, { lapsed: [...p.lapsed].sort(), reason: p.reason, ...(flagsUnread || unread.has(sign) ? { unread: true } : {}) })
  }
  return out
}

/** A marker as the bare latch a skipped run stamps on a concern card (CUL-1600). */
export interface RaisedAgainLatch {
  at: string
  on: string
}

export function latchOf(m: ReRaiseMarker): RaisedAgainLatch {
  return { at: new Date(m.ms).toISOString(), on: dayKeyFromIndex(m.day) }
}
// (A stamped latch carries no `dated` flag: a stand-in day is restamped as a dated one. That is
// a copy imprecision only, never a quieter state, and only on a pre-marker row skipped once.)

/** The first instant of local day `day` in `tz` (zone offsets are whole quarter hours). */
function localDayStartMs(day: number, tz: string | undefined): number {
  const step = 15 * 60_000
  for (let ms = day * MS_PER_DAY - 15 * 3_600_000; ms <= day * MS_PER_DAY + 15 * 3_600_000; ms += step) {
    if (localDayIndex(ms, tz) >= day) return ms
  }
  return day * MS_PER_DAY
}

// Why an answer was never live in this course at all (it cannot have been re-raised against).
const NEVER_LIVE = new Set(['malformed', 'future', 'future_anchor', 'anchor_after_answer', 'earlier_course', 'visit_before_onset', 'scope_missing'])

/**
 * CUL-1600 (PM ruling B, 2026-10-06): the re-raise marker rebuilt from the RECORD, with no
 * dependency on the cache row. The step tests only the newest live answer, so a re-raise against
 * an older one is visible to this run only through the marker the cache carried; a run that
 * skipped the step (an incomplete read) or a prior row that could not be read dropped it, and the
 * next answer about an older visit was judged as a first one.
 *
 * So the step's own evening-by-evening replay (`findReRaise`) is run against every answer this
 * course has had but `exceptId` (the one the step tests live: its re-raise is this run's `rr`).
 * Retracted and D4-lapsed answers count, because the re-raise against them happened. A candidate
 * day counts only if that answer was the one the step would have tested that evening: no newer
 * answer written on an EARLIER local day was live then (not yet retracted, not past its trial or
 * course), and the answer itself was not past its own. The latest surviving day is the marker,
 * dated from the start of that local day. The cough/vomit pair is replayed only for an answer
 * refused as not an exam (CUL-2957; it reads the lane as it stands now), taken back (CUL-2964,
 * onto its take-back day, when the other lane was firing then), or on a sign a run with the
 * flags unread has held (CUL-3569), and an answer whose
 * reference left the read replays its other arms only;
 * the cache's marker, and a skipped run's stamp, cover both while a prior row exists.
 */
/** The cough/vomit pair's inputs for `findReRaise`, as of `ack`: the step's and the replay's one rule. */
function pairInputs(sign: SymptomType, ack: AckFact, args: CareStateArgs, chronicOnset: ReadonlyMap<SymptomType, string>) {
  const pairSign: SymptomType | null = sign === 'vomit' ? 'cough' : sign === 'cough' ? 'vomit' : null
  const pairOnsetIso = pairSign ? chronicOnset.get(pairSign) ?? null : null
  const pairChronicAtAnswer = pairSign && pairOnsetIso && args.wasChronicAt ? args.wasChronicAt(pairSign, Date.parse(ack.createdAt)) : null
  const pairCourseStartMs = pairSign && pairOnsetIso ? courseStartMs(args, pairSign) : null
  return { pairOnsetIso, pairChronicAtAnswer, pairCourseStartMs }
}

const NO_PAIR = { pairOnsetIso: null, pairChronicAtAnswer: null, pairCourseStartMs: null } as const

/** CUL-2964: the most evenings a taken-back answer's pair replay asks the record about, per run. */
// The step's own four-week horizon: one detection run per evening, ~4 to 17 ms each measured
// (adversarial pass 2, #D), so a sign's walk stays well inside the function's 2 s CPU limit.
export const TAKE_BACK_PROBE_CAP = 28

function rebuiltMarker(sign: SymptomType, args: CareStateArgs, ix: DayIndex, cfg: CareStateConfig, exceptId: string | null, chronicOnset: ReadonlyMap<SymptomType, string>, replayPair: boolean): ReRaiseMarker | null {
  const tz = args.timezone
  const start = courseStartMs(args, sign)
  if (start === null) return null
  const none = new Set<string>()
  const acks = args.record.acknowledgements
  const valid = acks
    .filter((a) => a.sign === sign && !a.retracts && !NEVER_LIVE.has(lapseReason(a, args, none, start, cfg) ?? ''))
    .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt) || (a.id < b.id ? -1 : 1))
  // Where an answer stood on local day d, asked of the record as it stood THEN (adversarial round 2):
  // today's record answers some of these wrongly for a past day, so each is asked per day.
  //   • Its anchor: a trial or course may be written before it starts, and the step tested the
  //     older answer until that day came (`future_anchor`).
  //   • A course marked stopped or completed with no end date ended on a day the record does not
  //     hold. For the answer's OWN walk it is treated as running (louder: its re-raise is kept);
  //     as a NEWER answer covering an older one, as ended after its last logged dose, or always
  //     when none is logged (louder: it covers nothing it cannot be shown to have covered).
  const anchorDayOf = (a: AckFact) => localDayIndexOf(a.anchorOn, tz)
  const endUnknown = (a: AckFact) =>
    a.source === 'vet_started_course' && !!a.course && !a.course.endedOn && (a.course.status === 'completed' || a.course.status === 'stopped')
  const scopeAsOf = (a: AckFact, d: number) =>
    scopeLapseReason(endUnknown(a) ? { ...a, course: { ...(a.course as AckCourseScope), status: null } } : a, d, Date.parse(a.createdAt), cfg, tz)
  const ownScopeEnded = (a: AckFact, d: number) => scopeAsOf(a, d) !== null
  const coveredOn = (b: AckFact, d: number) => {
    // CUL-2841: an answer that does not stand on an exam never covered anything, so it can never
    // hide an older answer's re-raise (the corrected call keeping a "back again" quiet).
    if (!answerStandsOnAnExam(b)) return false
    if (scopeAsOf(b, d) !== null) return false
    if (!endUnknown(b)) return true
    const last = b.course?.lastDoseAt ? Date.parse(b.course.lastDoseAt) : NaN
    return Number.isFinite(last) && d <= localDayIndex(last, tz)
  }
  const retractedBy = (a: AckFact, d: number) =>
    acks.some((r) => r.retracts === a.id && Number.isFinite(Date.parse(r.createdAt)) && localDayIndex(Date.parse(r.createdAt), tz) <= d)
  // Whether a newer answer, written on an earlier local day, was the one the step tested on d.
  const supersededOn = (a: AckFact, d: number) => {
    const createdMs = Date.parse(a.createdAt)
    return valid.some((b) => {
      const bMs = Date.parse(b.createdAt)
      const bAnchor = anchorDayOf(b)
      return b !== a && bMs > createdMs && localDayIndex(bMs, tz) < d && bAnchor !== null && bAnchor <= d && !retractedBy(b, d) && coveredOn(b, d)
    })
  }
  // When `a` was first taken back, or null. The earliest retraction row is the one that ended it.
  // Capped at this run's clock (adversarial pass 1, #9: a take-back stamped just after `nowMs`, the
  // midnight race, is still a take-back), and a row whose time does not parse counts as now: the
  // step already treats the answer as taken back whatever the row's time (`liveAcks`).
  const retractedAtMs = (a: AckFact): number | null => {
    let first: number | null = null
    for (const r of acks) {
      if (r.retracts !== a.id) continue
      const parsed = Date.parse(r.createdAt)
      const ms = Number.isFinite(parsed) ? Math.min(parsed, args.nowMs) : args.nowMs
      if (first === null || ms < first) first = ms
    }
    return first
  }
  let best: { day: number; reason: ReRaiseReason; ms?: number } | null = null
  // Once its test has fired, the step says the concern is back on the FIRST evening this answer
  // is the one it tests: the trigger day, or the day a newer answer covering it lapsed or was
  // taken back (adversarial pass on PR-23c, #2: testing the trigger day alone missed a re-raise
  // that surfaced when an eight-week trial ended). Its own retraction or scope end is final.
  // Not before its own anchor: under CARE_STATE_CONFIG no arm can confirm before it (the rate
  // reference ends the day before it, the dense arm's earliest second firing lands on it, a
  // co-sign must be new against it), so this binds only if PR-16 retunes the knobs. A mutation
  // removing it survives the tests for that reason, measured.
  const walk = (a: AckFact, onDay: number, reason: ReRaiseReason) => {
    for (let d = Math.max(onDay, anchorDayOf(a) ?? onDay); d <= ix.today; d += 1) {
      if (retractedBy(a, d - 1) || ownScopeEnded(a, d)) break
      if (supersededOn(a, d)) continue
      if (best === null || d > best.day) best = { day: d, reason }
      break
    }
  }
  for (const a of valid) {
    if (a.id === exceptId) continue
    const takenBackMs = retractedAtMs(a)
    // CUL-2957 (adversarial pass on CUL-2934 A): an answer refused because its visit is no longer
    // an exam on its day was, until the correction, the one the step tested, pair arm included.
    // Its pair re-raise is replayed with the step's own inputs, so a refusal the phone did not
    // also take back cannot hand the concern to an older answer that hides "back because the
    // cough turned chronic". The pair reads the lane as it stands now and is dated today. Known
    // residual (LOUD, CUL-2957's PR, CUL-2966): the replayed day is today on every run, so the
    // marker moves forward until an answer dated after it. A taken-back answer is replayed below.
    const pair = answerStandsOnAnExam(a) || takenBackMs !== null ? NO_PAIR : pairInputs(sign, a, args, chronicOnset)
    const rr = findReRaise({ sign, ack: a, reference: referenceFor(sign, a, ix, cfg, tz), ix, args, cfg, ...pair })
    if (rr) walk(a, rr.onDay, rr.reason)
    // CUL-2964: a taken-back answer (Undo, Show on Home again, the phone's take-back when a visit's
    // date moves) was, until the take-back, the one the step tested, pair arm included. Taking it
    // back withdraws its quiet, never the evidence: on any evening it was the answer being tested
    // and the other sign's lane was firing (having turned after the answer, the step's own rule),
    // the step would have said "back because the cough", whether or not a run came. So the pair is
    // replayed over those days, from the evening the answer was written (or its anchor came) to the
    // take-back, asking the record for the lane as of each evening (adversarial pass 1, #1: asking
    // only at the take-back lost a cough that fired while the answer stood and stopped before it).
    // The marker is the FIRST such evening the answer was not superseded: the day the step would
    // have said it, so a live answer dated after it still clears the latch (pass 1, #6: dating it
    // at the take-back latched against a later answer about a visit that already saw the cough).
    // A cough that never fired while the answer stood was never shown against it: nothing is
    // replayed, and the older answer stands, the record without the retracted one. Cost: one
    // record read per probed evening, stopping at the first that fires, capped below; only a
    // taken-back answer whose pair turned after it and is live now is probed.
    if (takenBackMs !== null) {
      const p = pairInputs(sign, a, args, chronicOnset)
      const pairSign: SymptomType | null = sign === 'vomit' ? 'cough' : sign === 'cough' ? 'vomit' : null
      const createdMs = Date.parse(a.createdAt)
      if (p.pairOnsetIso && pairSign && pairTurnedAfter(p, createdMs)) {
        // Without the record read (unit tests, the eval observer), the other sign's onset on or
        // before the evening stands in for its lane.
        const onsetMs = Date.parse(p.pairOnsetIso)
        const onsetDay = Number.isFinite(onsetMs) ? localDayIndex(onsetMs, tz) : null
        const firingBy = (ms: number) => args.wasChronicAt
          ? args.wasChronicAt(pairSign, ms)
          : onsetDay === null || onsetDay <= localDayIndex(ms, tz)
        const lastDay = localDayIndex(takenBackMs, tz)
        // Never before the answer itself (adversarial pass 2, #A): a marker at the day's midnight
        // was answered by an older answer written earlier that same day.
        const mark = (d: number) => {
          if (best === null || d > best.day) best = { day: d, reason: 'pair', ms: Math.max(localDayStartMs(d, tz), createdMs + 1) }
        }
        let probes = 0
        for (let d = Math.max(localDayIndex(createdMs, tz), anchorDayOf(a) ?? -Infinity); d <= lastDay; d += 1) {
          if (ownScopeEnded(a, d)) break
          if (supersededOn(a, d)) continue
          // Each probe is a full detection run (adversarial pass 2, #D: a long-standing answer cost
          // ~180 of them, past the function's CPU budget). Past the cap the replay raises on the
          // take-back day unprobed: the louder side, since the pair turned after this answer and is
          // live now, so the answer would be raising today had it stood.
          if (probes >= TAKE_BACK_PROBE_CAP) { mark(lastDay); break }
          probes += 1
          if (!firingBy(Math.min(localDayStartMs(d + 1, tz) - 1, takenBackMs))) continue
          mark(d)
          break
        }
      }
    }
  }
  // CUL-3569: a run with the flags unread could neither test an answer nor see all of a return, so on a
  // sign one has held (`replayPair`) the pair is replayed for every answer, the live one included (its
  // own test would date the return today). When the other sign turned
  // after an answer, the concern came back on the first evening the other sign was firing that the
  // answer was the one the step tested. The other sign's present run of firing is walked back from
  // today, by weeks and then by days, no further than the oldest answer that needs it: about 30
  // detection runs over the whole read, once for all the answers, and the day it finds is a real one.
  if (replayPair) {
    const pairSign: SymptomType | null = sign === 'vomit' ? 'cough' : sign === 'cough' ? 'vomit' : null
    const turnedAfter = valid
      .filter((a) => answerStandsOnAnExam(a) && retractedAtMs(a) === null)
      .map((a) => ({ a, createdMs: Date.parse(a.createdAt), p: pairInputs(sign, a, args, chronicOnset) }))
      .filter((x) => pairTurnedAfter(x.p, x.createdMs))
    const onsetIso = pairSign ? chronicOnset.get(pairSign) : undefined
    if (pairSign && onsetIso !== undefined && turnedAfter.length > 0) {
      const onsetDay = localDayIndex(Date.parse(onsetIso), tz)
      const firingOn = (d: number) => args.wasChronicAt ? args.wasChronicAt(pairSign, localDayStartMs(d + 1, tz) - 1) : onsetDay <= d
      const floor = Math.min(...turnedAfter.map((x) => localDayIndex(x.createdMs, tz)))
      let since = ix.today
      for (const step of [7, 1]) while (since - step >= floor && firingOn(since - step)) since -= step
      for (const { a, createdMs, p } of turnedAfter) {
        // Firing already when the answer was written: what turned after it is the course that began since.
        const from = p.pairChronicAtAnswer === true && p.pairCourseStartMs !== null ? Math.max(since, localDayIndex(p.pairCourseStartMs, tz)) : since
        for (let d = Math.max(from, localDayIndex(createdMs, tz), anchorDayOf(a) ?? from); d <= ix.today; d += 1) {
          if (ownScopeEnded(a, d)) break
          if (supersededOn(a, d)) continue
          if (best === null || d > best.day) best = { day: d, reason: 'pair', ms: Math.max(localDayStartMs(d, tz), createdMs + 1) }
          break
        }
      }
    }
  }
  // Assigned inside `walk`, so the compiler cannot see it change: read it through its declared type.
  const found = best as { day: number; reason: ReRaiseReason; ms?: number } | null
  return found === null ? null : { ms: found.ms ?? localDayStartMs(found.day, tz), day: found.day, dated: true, reason: found.reason }
}

/** The signs the prior row held a concern on (a chronicity or worsening safety card). */
function priorConcernSigns(raw: unknown): Set<string> | null {
  if (!Array.isArray(raw)) return null
  const out = new Set<string>()
  for (const e of raw) {
    const f = (e as { finding?: unknown } | null)?.finding as Record<string, unknown> | undefined
    if (f && CONCERN_TYPES.has(f.type as Finding['type']) && f.priorityClass === 'safety' && typeof f.symptomType === 'string') out.add(f.symptomType)
  }
  return out
}

// ── Copy (template-only, AC 8; nyx-voice pass at PR-35) ───────────────────────


/** The source sentence, verbatim from §3.3: always "you said", never "your vet saw". */
export function sourceSentence(ack: AckFact, petName: string, today: number, tz: string | undefined, drugLabel: string | null): string {
  const a = localDayIndexOf(ack.anchorOn, tz)
  const on = a === null ? ack.anchorOn : formatDay(a, today)
  switch (ack.source) {
    case 'at_vet_tick':
    case 'visit_answer':
      return `You said you talked about it at the ${on} visit.`
    case 'my_vet_knows':
      return `You said on ${on} ${possessive(petName)} vet knows.`
    case 'vet_started_trial':
      return `You said ${possessive(petName)} vet started the trial for it.`
    case 'vet_started_course':
      return `You said ${possessive(petName)} vet started ${drugLabel ?? 'the medication'} for it.`
  }
}

interface SinceCount {
  /** Days in the window. */
  n: number
  count: number | null
  logged: number | null
  fromDay: number
}

/** The count since the answer's date, with its logging, or what may be said instead (§3.3, §5.1). */
function sinceLine(sign: SymptomType, ack: AckFact, ix: DayIndex, args: CareStateArgs, cfg: CareStateConfig): string {
  const tz = args.timezone
  const from = countFromDay(ack, tz)
  const today = ix.today
  if (from === null) return ''
  const n = today - from + 1
  // Below §4.2's coverage floor the test cannot run, and the row says so instead of counting.
  const cw = currentWindow(today, cfg)
  const k14 = cw.from >= ix.firstFullDay ? loggedIn(ix.logged, cw.from, cw.to) : null
  if (k14 !== null && k14 < cfg.currentFloor && n >= cfg.currentDays) {
    return `Something logged on ${k14} of the last ${cfg.currentDays} days, too few to count from.`
  }
  if (n < 1) return ''
  // "Since {the answer's date}": the anchor itself (a trial counts from its first day, the
  // others from the day after, TD-5 call 2), so the date named is always the one the owner gave.
  const sinceOn = formatDay(localDayIndexOf(ack.anchorOn, tz) as number, today)
  if (from < ix.firstFullDay) return `Since ${sinceOn}, ${plural(n, 'day', 'days')}.`
  const c: SinceCount = { n, count: countIn(ix.onsets(sign), from, today), logged: loggedIn(ix.logged, from, today), fromDay: from }
  // A zero reads as "it worked": withheld beside a drug that can mask the sign, within 42 days of a
  // visit (an answer's own visit day included), and over thin logging (§5.1, PR-22's ruling).
  const visits = [args.lastVisitOn, args.lastContactOn, ack.source === 'at_vet_tick' || ack.source === 'visit_answer' ? ack.anchorOn : null]
    .filter((v): v is string => typeof v === 'string')
  const spans = maskingSpansFor(sign as Parameters<typeof maskingSpansFor>[0], { courses: args.courses, visitsOn: visits, todayIndex: today, timeZone: tz })
  const zeroWithheld = c.count === 0 && (windowTouchesSpan(spans, from, today) || (c.logged as number) < ZERO_COVERAGE_FLOOR * n)
  if (zeroWithheld) return `Since ${sinceOn}, ${plural(n, 'day', 'days')}, with something logged on ${c.logged} of ${n}.`
  return `Since ${sinceOn}, ${plural(n, 'day', 'days')}: ${plural(c.count as number, 'episode', 'episodes')}, with something logged on ${c.logged} of ${n}.`
}

function backBecauseLine(r: ReRaise, sign: SymptomType, petName: string, today: number): string {
  const label = SYMPTOM_LABEL[sign]
  switch (r.reason) {
    case 'rate':
      return `Back because the ${label} is coming more often.`
    case 'dense':
      return `Back because ${possessive(petName)} ${label} has been logged on ${r.denseDays} of the last 7 days.`
    case 'co_sign': {
      const cs = r.coSign!
      const since = formatDay(cs.sinceDay, today)
      if (cs.sign === 'diarrhea') return `Back because ${petName} has also had loose stools on ${plural(cs.days, 'day', 'days')} since ${since}.`
      if (cs.sign === 'vomit') return `Back because ${petName} has also vomited on ${plural(cs.days, 'day', 'days')} since ${since}.`
      return `Back because ${petName} has also been logged with lethargy on ${plural(cs.days, 'day', 'days')} since ${since}.`
    }
    case 'pair': {
      const label = SYMPTOM_LABEL[r.pairSign as SymptomType]
      return `Back because ${possessive(petName)} ${label} has been coming back too, since ${formatDay(r.pairSinceDay as number, today)}.`
    }
  }
}

/** The compared pair (§4.2): counts with their windows, never a rate or a percentage. */
function pairLine(r: ReRaise, ref: CareReference | null, today: number): string | null {
  if (r.reason !== 'rate' || !ref) return null
  const span = ref.beforeAnchor
    ? `in the ${Math.round((ref.toDay - ref.fromDay + 1) / 7)} weeks before`
    : `from ${formatDay(ref.fromDay, today)} to ${formatDay(ref.toDay, today)}`
  return `${plural(r.currentEpisodes as number, 'episode', 'episodes')} in the last 2 weeks; ${ref.episodes} ${span}${ref.beforeAnchor ? ` ${formatDay(ref.toDay + 1, today)}` : ''}.`
}

// ── The step ──────────────────────────────────────────────────────────────────

export type CareStateStep = <T extends { rank: number; finding: Finding }>(findings: T[], args: CareStateArgs) => T[]

/**
 * EN-9's step: each concern gains `careState`; the watched ones rank below every other safety
 * finding; nothing else changes. Every escalation keeps its finding object untouched.
 */
export const EN9_CARE_STATE_STEP: CareStateStep = (findings, argsIn) => {
  const cfg = argsIn.config ?? CARE_STATE_CONFIG
  const args = withHistory(argsIn)
  const ix = indexRecord(args)
  const tz = args.timezone
  const prior = readPriorCare(args.priorFindings)
  const priorSigns = priorConcernSigns(args.priorFindings)
  const priorGen = args.priorGeneratedAtMs
  const priorContinuityUnknown = args.priorReadFailed === true || priorSigns === null || priorGen === null || !Number.isFinite(priorGen)
  // A row from before the marker existed that said raised_again stands on its own generation time,
  // which is no earlier than the true re-raise (the louder reading); with no generation time, on now.
  const priorMarkers = readPriorMarkers(args.priorFindings, priorGen ?? args.nowMs, tz)
  // CUL-3569: the signs a run with the flags unread has held since the last care step.
  const heldUnread = followedSigns(args.priorFindings, true)
  // CUL-2652: one booked visit per pet, read once (dates only, no topic test).
  const booked = bookedVisitFor(args)
  // The date beside an ask that still stands (ruling 3's "call before" line). CUL-2793 adv pass 2:
  // when a possible phantom falls BEFORE the booking named, the date is dropped, never moved later:
  // the phantom may be a real recheck, and a later deadline is a delay. No date leaves the plain ask.
  const upcoming = booked && !booked.fact.passed && !phantomBefore(args, booked.day) ? booked : null
  // CUL-2829: the booking that may QUIET. A passed one whose visit was a call (its own link, or any
  // sign's refused visit answer on its day) quiets nothing; the upcoming date above is untouched.
  const quietBooking = booked && passedBookingCanQuiet(args, booked) ? booked : null
  const chronicOnset = new Map<SymptomType, string>()
  for (const r of findings) {
    if (r.finding.type === 'symptom_chronicity') chronicOnset.set(r.finding.symptomType, r.finding.firstOnsetIso)
  }
  // One state per SIGN (chronicity and worsening for one sign share it, §2 finding identity).
  const bySign = new Map<SymptomType, CareStateFact>()
  const stateFor = (sign: SymptomType): CareStateFact => {
    const cached = bySign.get(sign)
    if (cached) return cached
    const p = prior.get(sign) ?? null
    // §3.2: an answer lapses when its concern leaves the set (adversarial D4). The previous row
    // is the record of that: written after the answer and holding no concern on this sign, it
    // lapses every answer given before it: its write bounded by PRIOR_ROW_WRITE_CEILING_MS past its
    // stamp (CUL-2844), and timed by when the answer was given, not when it synced
    // (`answerPredatesRow`, CUL-2847). Lapses are carried, so they outlive that one row.
    const lapsed = new Set<string>(p?.lapsed ?? [])
    // A previous row that held the concern WITHOUT a care fact did not run this step (an
    // incomplete read, a failed flag or logging read, the flag-off engine), so it carried no lapse
    // list and cannot vouch that the concern never left (adversarial re-check of D4). Continuity
    // unknown is treated as broken: the louder reading, and the owner answers once more. A row
    // that skipped the step with the key not read as off stamps a `careCarry` instead (CUL-2662,
    // CUL-3569) when its own prior vouched, which
    // `readPriorCare` reads as the care fact it stands in for, so this does not fire on it.
    if (priorSigns !== null && priorGen !== null && (!priorSigns.has(sign) || !prior.has(sign))) {
      for (const a of args.record.acknowledgements) {
        if (a.sign !== sign) continue
        if (answerPredatesRow(a, priorGen + PRIOR_ROW_WRITE_CEILING_MS, tz, !priorSigns.has(sign))) lapsed.add(a.id)
      }
    }
    // A previous row the shell could not read (CUL-1663, ruled expire 2026-10-08) is the same
    // unknown with no generation time to bound it: every answer written before this run lapses,
    // and the owner answers once more. Louder by construction; the lapse is carried like any other.
    // So is a row that is MISSING while the record holds an answer (CUL-1667, ruled A 2026-10-08):
    // answers are given on a concern card, so a row was written, and only the shell's own
    // delete-then-insert removes one: its insert lost, or a second run reading between the two
    // (two devices, or past the client's regen wait). Either way the owner answers once more, the
    // louder side (CUL-1673 holds the atomic replace). A row whose findings are not a list, or that
    // names concerns with no usable generation time, says no more about continuity.
    if (priorContinuityUnknown) {
      for (const a of args.record.acknowledgements) {
        if (a.sign === sign && Date.parse(a.createdAt) < args.nowMs) lapsed.add(a.id)
      }
    }
    const lapsedList = [...lapsed].sort()
    const live = liveAcks(sign, args, cfg, lapsed)
    const ack = live[0] ?? null
    // §4.5 the latch (CUL-1545): the instant a run first said this concern was back, carried on
    // every state since while the concern stayed in the set (or stamped by a run that skipped the
    // step), and the same marker REBUILT from the record (CUL-1600, ruling B), so a skipped night or
    // an unreadable prior row cannot drop it. The later of the two: later is louder.
    const carried = laterMarker(priorMarkers.get(sign) ?? null, rebuiltMarker(sign, args, ix, cfg, ack?.id ?? null, chronicOnset, heldUnread.has(sign)))
    const keep = carried === null ? {} : { raisedAgainAt: new Date(carried.ms).toISOString(), raisedAgainOn: dayKeyFromIndex(carried.day) }
    if (!ack) {
      // CUL-2652 (ruling 1 = A): a booked visit is the answer to "worth booking a vet visit", so a
      // raised concern with one inside the horizon goes quiet and names the visit. The worsening
      // card for the sign keeps its ask (ruling A on the worsening brief), below.
      // A PASSED visit quiets only a concern it could have been about: its day on or after the
      // concern's first onset (§3.2's rule for a visit answer). A vaccine visit six days before a
      // new course never quiets it (CUL-2652's adversarial pass). Unknown onset: louder.
      const onsetIso = chronicOnset.get(sign) ?? null
      const onsetMs = onsetIso === null ? NaN : Date.parse(onsetIso)
      const onsetDay = Number.isFinite(onsetMs) ? localDayIndex(onsetMs, tz) : null
      // CUL-2841 (adversarial passes 1 and 2): a visit answer about this course, refused because its
      // visit was not an exam (a call, text or email, or deleted or missing), keeps the concern off
      // every booked-visit quiet. Before the correction it stood as an answer, and on main it was
      // one; a booking must never make the corrected record QUIETER than that answer was (pass 2:
      // a doubling's "Back because" became "A vet visit is booked"). Retracted or not, the visit's
      // own channel is the evidence. Bound to the course by its onset with a day's slack, so an
      // unknown zone (UTC days) cannot slip it; unknown onset counts every refused answer. Louder
      // by design: "phoned, then booked an exam" keeps its ask beside the date.
      const refusedHere = args.record.acknowledgements.some((a) => {
        if (a.sign !== sign || a.retracts || answerStandsOnAnExam(a)) return false
        const d = localDayIndexOf(a.anchorOn, tz)
        return onsetDay === null || d === null || d >= onsetDay - 1
      })
      if (refusedHere && carried !== null) {
        // The re-raise the refused answer was carrying stays: the latch's own back line, the lane's ask.
        const back = carried.dated && carried.day <= ix.today ? `Back since ${formatDay(carried.day, ix.today)}.` : 'Still back.'
        const again: CareStateFact = {
          state: 'raised_again', ackId: null, source: null, anchorOn: null, reference: null, reason: carried.reason ?? p?.reason ?? 'rate', recheckOn: null,
          text: [back, LANE_TOKEN].join(' '),
          backLine: back,
          lapsed: lapsedList,
          raisedAgainAt: new Date(carried.ms).toISOString(),
          raisedAgainOn: dayKeyFromIndex(carried.day),
          ...(upcoming ? { bookedVisit: upcoming.fact } : {}),
        }
        bySign.set(sign, again)
        return again
      }
      const covers = quietBooking !== null && !refusedHere && (!quietBooking.fact.passed || (onsetDay !== null && quietBooking.day >= onsetDay))
      // PM ruling A (2026-11-07, adversarial pass 1 #3): ONE quiet window per course. Once a visit
      // in this course has passed its week with no answer, a later booking never quiets it again:
      // the ask stands until the owner says how it went. Unknown onset: any spent window counts.
      if (quietBooking && covers && !quietWindowSpent(args, onsetDay, ix.today)) {
        const quiet: CareStateFact = {
          state: 'visit_booked', ackId: null, source: null, anchorOn: null, reference: null, reason: null, recheckOn: null,
          text: bookedVisitSentence(quietBooking.fact, quietBooking.day, ix.today, `${possessive(args.petName)} ${SYMPTOM_LABEL[sign]}`),
          lapsed: lapsedList, bookedVisit: quietBooking.fact, ...keep,
        }
        bySign.set(sign, quiet)
        return quiet
      }
      const raised: CareStateFact = {
        state: 'raised', ackId: null, source: null, anchorOn: null, reference: null, reason: null, recheckOn: null, text: null, lapsed: lapsedList, ...keep,
        // CUL-2841: a refused visit answer skipped the booked quiet; the ask stands with the date beside it.
        ...(refusedHere && upcoming ? { bookedVisit: upcoming.fact } : {}),
      }
      bySign.set(sign, raised)
      return raised
    }
    const createdMs = Date.parse(ack.createdAt)
    // The frozen reference: rebuilt from the record on every run by one fixed rule, so it never
    // slides; an answer whose window left the read has lapsed (adversarial D7).
    const reference = referenceFor(sign, ack, ix, cfg, tz)
    const rr = findReRaise({ sign, ack, reference, ix, args, cfg, ...pairInputs(sign, ack, args, chronicOnset) })
    // §4.5 the latch: it holds until SOME live answer is dated after the re-raise (written after
    // it, about a day on or after it). Not only the newest: an answer about an older visit added
    // after a qualifying one must not bring the concern back on its own. Keyed on time, never on
    // the answer's id (adversarial D5), and on the live set, so a retracted or lapsed answer
    // hands the concern back to the latch, never to an older answer, quietly (CUL-1545 N2).
    const latched = carried !== null && !live.some((a) => answersReRaise(a, carried.ms, tz, carried.day))
    const drug = ack.source === 'vet_started_course' ? courseLabelFor(ack) : null
    const source = sourceSentence(ack, args.petName, ix.today, tz, drug)
    if (rr || latched) {
      const reason: ReRaiseReason = rr?.reason ?? (latched ? (carried as ReRaiseMarker).reason : null) ?? p?.reason ?? 'rate'
      // A held latch with no fresh trigger names the day it came back, never "something changed":
      // a qualifying answer lapsing on its own clock changes nothing in the record (CUL-1600 res. 5).
      // The date is named only when the marker knows it: a pre-marker row's generation time is
      // an upper bound, and a day after today is a row nobody honest wrote.
      const held = carried as ReRaiseMarker
      const back = rr
        ? backBecauseLine(rr, sign, args.petName, ix.today)
        : held.dated && held.day <= ix.today ? `Back since ${formatDay(held.day, ix.today)}.` : 'Still back.'
      const pair = rr ? pairLine(rr, reference, ix.today) : null
      const fact: CareStateFact = {
        state: 'raised_again', ackId: ack.id, source: ack.source, anchorOn: ack.anchorOn, reference, reason, recheckOn: null,
        // The lane's own sentence (its ask word for word) is spliced in per card below, since
        // chronicity and worsening for one sign share the state but not the sentence.
        text: [back, LANE_TOKEN, pair, source].filter((x): x is string => !!x).join(' '),
        backLine: back,
        lapsed: lapsedList,
        // A held latch keeps its first instant; a fresh re-raise (nothing carried, or the carried
        // one answered) starts a new one at this run.
        raisedAgainAt: new Date(latched ? (carried as ReRaiseMarker).ms : args.nowMs).toISOString(),
        raisedAgainOn: dayKeyFromIndex(latched ? (carried as ReRaiseMarker).day : ix.today),
        // CUL-2652: the ask stands; the client re-words it to "worth calling before {date}".
        ...(upcoming ? { bookedVisit: upcoming.fact } : {}),
      }
      bySign.set(sign, fact)
      return fact
    }
    const recheck = recheckFor(sign, ack, args)
    // D6 (ruled 2026-10-01 on CUL-1440): "your vet knows", the owner's own words (the button
    // is "My vet knows"). "With your vet" read as the pet being at the clinic, or the vet
    // having taken over; neither is true. The head opens the sentence so it stands alone
    // where Get ready and Ask relay it (GAP-17); Home's row shows the tag instead.
    const head = `${possessive(args.petName)} ${SYMPTOM_LABEL[sign]}, your vet knows.`
    const tail = recheck
      ? `Recheck booked for ${formatDay(recheck.day, ix.today)}.`
      : sinceLine(sign, ack, ix, args, cfg)
    const fact: CareStateFact = {
      state: recheck ? 'recheck_booked' : 'with_vet', ackId: ack.id, source: ack.source, anchorOn: ack.anchorOn, reference, reason: null,
      recheckOn: recheck ? recheck.on : null,
      text: [head, source, tail].filter((x) => x.length > 0).join(' '),
      lapsed: lapsedList,
      ...keep,
    }
    // CUL-1290: written only while the knob is on, so the shipped row never gains the key.
    if (knobOn(cfg)) fact.recheckQuestion = recheck ? null : recheckQuestionFor(ack, ix, args, cfg)
    bySign.set(sign, fact)
    return fact
  }
  // CUL-2898: read lazily and once per sign (the read replays four weeks of detection).
  const rising = new Map<SymptomType, WorseningOnSign>()
  const risingFor = (sign: SymptomType): WorseningOnSign => {
    const cached = rising.get(sign)
    if (cached) return cached
    const read = args.risingOnSign ? args.risingOnSign(sign) : 'not_measured'
    rising.set(sign, read)
    return read
  }
  // CUL-2898 stopgap (adversarial pass 1, Q12): ④'s test needs two episodes in a week, so a course
  // that doubles at under two a week (every 14 days, then weekly) never reads 'rising', while the
  // card's own four-week halves say recent > prior. Those halves count as a rise too, pending the
  // PM's ruling on what "getting worse" means under Ruling A. Louder only: it can never quiet.
  const chronicRising = (f: Finding, sign: SymptomType): boolean => {
    const compare = (f as { compare?: { recentCount: number; priorCount: number; comparable: boolean } }).compare
    if (compare && compare.recentCount > compare.priorCount) return true
    // Pass 2, R3c: halves logged unlike each other cannot say "steady" (didn't log is not didn't happen).
    if (compare && compare.comparable === false) return true
    return risingFor(sign) !== 'not_rising'
  }
  const decorated = findings.map((r) => {
    const sign = concernSignOf(r.finding)
    // CUL-2829: the weight card quiets only on `quietBooking`, so a booking whose visit was a call
    // never quiets it either. Every other safety card takes only `upcoming`, beside its ask.
    if (sign === null) return booked ? withBookedVisit(r, booked, quietBooking !== null, upcoming, ix.today, args) : r
    const fact = stateFor(sign)
    // Ruling A (worsening brief, 2026-11-07): a firing worsening lane IS "coming more often", and a
    // never-answered concern has no reference to re-raise from, so a booking never quiets it. The
    // card stays raised, ask intact, and carries the upcoming date only (none once it has passed).
    // CUL-2898: the same holds for a chronicity card whose own sign is rising, read per sign (a ④
    // folded into it, a rise behind a steeper sign's card, a rise below ④'s card floor). Only
    // 'not_rising' may quiet; 'not_measured' (or no read wired) keeps the ask.
    if (fact.state === 'visit_booked' && (r.finding.type === 'symptom_worsening' || (r.finding.type === 'symptom_chronicity' && chronicRising(r.finding, sign)))) {
      const { bookedVisit: _drop, ...rest } = fact
      const loud: CareStateFact = { ...rest, state: 'raised', text: null, ...(upcoming ? { bookedVisit: upcoming.fact } : {}) }
      return { ...r, finding: { ...r.finding, careState: loud } as unknown as Finding }
    }
    const text = fact.state === 'raised_again' && fact.text
      ? fact.text.replace(LANE_TOKEN, templateForFinding(r.finding, args.petName))
      : fact.text
    return { ...r, finding: { ...r.finding, careState: { ...fact, text } } as unknown as Finding }
  })
  return rankWatchedLast(decorated)
}


/** The step's view of the record: the Signal's own read plus the care history behind it. */
export function withHistory(args: CareStateArgs): CareStateArgs {
  const h = args.record.history
  if (!h || !(Date.parse(h.sinceIso) < Date.parse(args.readSinceIso))) return args
  return {
    ...args,
    record: { ...args.record, lethargyAt: [...h.lethargyAt, ...args.record.lethargyAt] },
    symptoms: [...h.symptoms.map((e) => ({ id: e.id, type: e.type, occurredAt: e.occurredAt, severity: null, occurredAtConfidence: null })), ...args.symptoms] as SymptomEvent[],
    loggedAt: [...h.loggedAt, ...args.loggedAt],
    readSinceIso: h.sinceIso,
  }
}

/** Where a raised_again row's lane sentence goes. */
const LANE_TOKEN = '{lane}'

function courseLabelFor(ack: AckFact): string | null {
  const label = ack.course?.drugLabel?.trim()
  // An owner's label that itself makes a care claim ("Cerenia (helped last time)") is never
  // printed (CUL-1271's screen, as EN-10's course line does); the plain noun stands in.
  return label && careClaimReason(label) === null ? label : null
}

/** How far ahead a booked visit quiets an ask (CUL-2652, guard = A): §4.7's "a dental four months
 *  out never quiets vomiting" now comes from time, since ruling 2 dropped the topic test. */
export const BOOKED_VISIT_HORIZON_DAYS = 30
/** How long after the visit's day the row stays quiet, pointing at "How did it go?" (frame 3 D).
 *  Unanswered past it, the ask returns. "It didn't" cancels the appointment and returns it at once. */
export const BOOKED_VISIT_AFTER_DAYS = 7

/** The appointments that stand as BOOKED: not cancelled, not deleted, not a possible phantom
 *  (CUL-2793), with a date that parses. Every reader that can quiet goes through here or
 *  `standsAsBooked`; the one that can only re-raise (`quietWindowSpent`) reads `spendingAppointments`. */
function standsAsBooked(a: AppointmentFact): boolean {
  // `!== false`: a fact that does not say it is a real booking is treated as a phantom (loud).
  return !a.cancelledAt && !a.deletedAt && a.possibleRecheckPhantom === false
}

function standingAppointments(args: CareStateArgs): { id: string; day: number; on: string }[] {
  return datedAppointments(args, standsAsBooked)
}

/** Every appointment not cancelled and not deleted, a possible phantom INCLUDED: what may SPEND a
 *  quiet window (ruling A). A possible phantom never quiets (above) but always spends, so it errs
 *  loud on both sides: a real recheck the owner booked, attended and never answered carries the
 *  same reason, and must not buy the course a second quiet window (adversarial pass 1, CUL-2793). */
function spendingAppointments(args: CareStateArgs): { id: string; day: number; on: string }[] {
  return datedAppointments(args, (a) => !a.cancelledAt && !a.deletedAt)
}

/** CUL-2793: a possible phantom that stands (not cancelled, not deleted) from today up to, not
 *  including, `day`. */
function phantomBefore(args: CareStateArgs, day: number): boolean {
  const today = localDayIndex(args.nowMs, args.timezone)
  return datedAppointments(args, (a) => !a.cancelledAt && !a.deletedAt && a.possibleRecheckPhantom !== false)
    .some((x) => x.day >= today && x.day < day)
}

function datedAppointments(args: CareStateArgs, keep: (a: AppointmentFact) => boolean): { id: string; day: number; on: string }[] {
  const tz = args.timezone
  return args.record.appointments
    .filter(keep)
    .map((a) => ({ a, ms: Date.parse(a.scheduledAt) }))
    .filter((x) => Number.isFinite(x.ms))
    .map((x) => ({ id: x.a.id, on: x.a.scheduledAt, day: localDayIndex(x.ms, tz) }))
}

/**
 * CUL-2652: the pet's booked visit, by date alone. The soonest one from today to today +
 * BOOKED_VISIT_HORIZON_DAYS; failing that, the latest in the BOOKED_VISIT_AFTER_DAYS before today
 * (`passed`). Null otherwise: a visit further out leaves every ask standing until it comes within
 * the horizon, and one more than a week past leaves it to the ask again.
 */
export function bookedVisitFor(args: CareStateArgs): { day: number; fact: BookedVisit } | null {
  const today = localDayIndex(args.nowMs, args.timezone)
  const standing = standingAppointments(args)
  const next = standing.filter((x) => x.day >= today && x.day <= today + BOOKED_VISIT_HORIZON_DAYS).sort((a, b) => a.day - b.day || a.id.localeCompare(b.id))[0]
  if (next) return { day: next.day, fact: { on: dayKeyFromIndex(next.day), appointmentId: next.id, passed: false } }
  const last = standing.filter((x) => x.day < today && x.day >= today - BOOKED_VISIT_AFTER_DAYS).sort((a, b) => b.day - a.day || a.id.localeCompare(b.id))[0]
  return last ? { day: last.day, fact: { on: dayKeyFromIndex(last.day), appointmentId: last.id, passed: true } } : null
}

/**
 * CUL-2829 (PR-09's adversarial pass 2): whether a booking may quiet anything. Never one whose own
 * attendance link names a call, text or email, a deleted visit, or a row the read did not return
 * (`attendance: 'not_exam'`), whatever its day. Otherwise an upcoming one may (its date is a plan,
 * not a claim about a visit). A PASSED one says "the visit has passed, and how it went isn't
 * recorded yet", which is a claim that an exam happened, so it may not when the record says the
 * visit was not an exam: ANY sign's visit answer refused by `answerStandsOnAnExam` anchors within a day of the
 *     booking's day (the zone's slack, as CUL-2841 bounds its own refusal). PR-09 lifted the quiet
 *     only for the sign the refused answer was about; the visit it names quiets no other sign.
 * Louder by design: "phoned, then went in the same day" keeps its ask until the owner answers. A
 * refused booking still SPENDS its quiet window (`quietWindowSpent` reads every appointment).
 */
export function passedBookingCanQuiet(args: CareStateArgs, booked: { day: number; fact: BookedVisit }): boolean {
  const appt = args.record.appointments.find((a) => a.id === booked.fact.appointmentId)
  // `!== 'unlinked' && !== 'exam'`: a fact that does not say what it is fails loud. Checked before
  // the day (adversarial pass 1, B3): a booking already recorded as attended by a call, text or
  // email is no exam to come, so it never quiets, upcoming or passed.
  if (!appt || (appt.attendance !== 'unlinked' && appt.attendance !== 'exam')) return false
  if (!booked.fact.passed) return true
  const tz = args.timezone
  return !args.record.acknowledgements.some((a) => {
    if (a.retracts || answerStandsOnAnExam(a)) return false
    const d = localDayIndexOf(a.anchorOn, tz)
    return d === null || Math.abs(d - booked.day) <= 1
  })
}

/**
 * PM ruling A (2026-11-07): a booking quiets a never-answered concern ONCE per course. The window
 * is spent when a standing visit on or after the course's first day (`fromDay`; null reads the
 * whole read) is more than BOOKED_VISIT_AFTER_DAYS behind today. An answered visit is not spent:
 * "Talked about it" writes an answer, and the concern leaves this path for `with_vet`. "Not this
 * time" writes nothing, so the window is spent and the ask returns, and stays. A cancelled visit
 * ("It didn't") never spends one. Without it, a cat on a monthly injection always has a visit
 * inside the horizon and its ask never comes back.
 */
export function quietWindowSpent(args: CareStateArgs, fromDay: number | null, today: number): boolean {
  return spendingAppointments(args).some((x) => (fromDay === null || x.day >= fromDay) && x.day < today - BOOKED_VISIT_AFTER_DAYS)
}

/** The quiet state's cached sentence (template-only, AC 8; nyx-voice). It stands alone, since Get
 *  ready, Ask and the summary relay it verbatim (GAP-17): it names the pet and the sign. Home's row
 *  draws the mock's shorter line from `bookedVisit` itself. `what` is "Nyx's vomiting" or "Nyx's
 *  weight". Upcoming: "A vet visit is booked for Nov 14. Worth mentioning Nyx's vomiting." Passed:
 *  "Nyx's vomiting: the Nov 14 visit has passed, and how it went isn't recorded yet." No ask, and
 *  never a word that the visit settled anything. */
export function bookedVisitSentence(v: BookedVisit, day: number, today: number, what: string): string {
  const d = formatDay(day, today)
  return v.passed
    ? `${what}: the ${d} visit has passed, and how it went isn't recorded yet.`
    : `A vet visit is booked for ${d}. Worth mentioning ${what}.`
}

/**
 * CUL-2652 for a finding that is not a care-state concern. The weight card (ruling 4 = A) is a
 * booking-only concern: `visit_booked` while a visit stands, nothing at all otherwise. Every other
 * SAFETY finding is an escalation: its sentence, ask and rank are untouched (§3.1, AC-3) and it gains
 * only the upcoming date, beside its finding (never a care state), for ruling 3's context line.
 * Insights are untouched.
 */
function withBookedVisit<T extends { rank: number; finding: Finding }>(
  r: T,
  booked: { day: number; fact: BookedVisit },
  canQuiet: boolean,
  upcoming: { day: number; fact: BookedVisit } | null,
  today: number,
  args: CareStateArgs,
): T {
  const petName = args.petName
  if (r.finding.priorityClass !== 'safety') return r
  if (r.finding.type === 'weight_loss') {
    // CUL-2829: a booking whose visit was a call (`passedBookingCanQuiet`) leaves the shipped card.
    if (!canQuiet) return r
    // A passed visit quiets the weight card only if it fell on or after the day of the low reading it says:
    // a visit before the drop was recorded was not about it.
    const latest = (r.finding as { latestDay?: unknown }).latestDay
    const latestDay = typeof latest === 'string' ? localDayIndexOf(latest, undefined) : null
    if (booked.fact.passed && (latestDay === null || booked.day < latestDay)) return r
    // Ruling A: one quiet window per drop, counted from that reading's day.
    if (quietWindowSpent(args, latestDay, today)) return r
    const quiet: CareStateFact = {
      state: 'visit_booked', ackId: null, source: null, anchorOn: null, reference: null, reason: null, recheckOn: null,
      text: bookedVisitSentence(booked.fact, booked.day, today, `${possessive(petName)} weight`),
      lapsed: [], bookedVisit: booked.fact,
    }
    return { ...r, finding: { ...r.finding, careState: quiet } as unknown as Finding }
  }
  return upcoming ? { ...r, finding: { ...r.finding, bookedVisit: upcoming.fact } as unknown as Finding } : r
}

/** §4.7, as CUL-2652 re-rules it: a `with_vet` concern moves to `recheck_booked` on any standing
 *  appointment after the answer's anchor, from today to the horizon. No topic test (ruling 2). */
export function recheckFor(_sign: SymptomType, ack: AckFact, args: CareStateArgs): { day: number; on: string } | null {
  const tz = args.timezone
  const today = localDayIndex(args.nowMs, tz)
  const anchor = localDayIndexOf(ack.anchorOn, tz)
  if (anchor === null) return null
  const first = standingAppointments(args)
    .filter((x) => x.day > anchor && x.day >= today && x.day <= today + BOOKED_VISIT_HORIZON_DAYS)
    .sort((a, b) => a.day - b.day)[0]
  return first ? { day: first.day, on: first.on } : null
}

/** The knob reads as on only for a real number of days: an `undefined` from a partial config
 *  spread is off, never "ask from day zero" (adversarial pass, P5). */
function knobOn(cfg: CareStateConfig): cfg is CareStateConfig & { recheckQuestionDays: number } {
  const d = cfg.recheckQuestionDays
  return typeof d === 'number' && Number.isFinite(d) && d > 0
}

/** How far ahead a booked visit makes the question moot: the appointment strip already holds the
 *  ask for it. A visit further out than this does not answer "did your vet want to see her?". */
export const RECHECK_QUESTION_BOOKED_HORIZON_DAYS = 28

/**
 * CUL-1290 (PR-34), the vet-keyed fallback (§4.8): one question on a WATCHED row, "Did your vet
 * want to see {name} again?", when all of these hold. Null otherwise. It is a question, never the
 * original ask, and it moves nothing: the state stays `with_vet`, the rank and the ask are
 * untouched, and the row keeps printing its count since the answer with its logging (§3.3).
 *
 *   · the knob is on (`recheckQuestionDays`), and the answer is at least that many days old,
 *     counted from the later of its anchor and the day it was written, so a "My vet knows"
 *     dated back three months does not ask the evening it is given (DF-5's nag);
 *   · the answer is a visit, a tick or "My vet knows". A vet-started trial or course ends on its
 *     own rules (§3.2), so it never needs a calendar backstop;
 *   · no visit is booked in the next RECHECK_QUESTION_BOOKED_HORIZON_DAYS (one about the sign is
 *     `recheck_booked` already). The shell passes no appointments today (CUL-1531, AC 10), so in
 *     production this always holds; PR-34's harness measures it that way.
 *
 * NO IMPROVEMENT GATE. PR-34 built one (a tested fall against the frozen reference withheld the
 * question) and the adversarial pass broke it three ways: the pre-anchor reference is taken at the
 * flare that sent the owner to the vet, so a steady cat regressing to its own mean read as improved
 * at every grid point; an owner logging one vomit in four while logging every meal read as improved;
 * and a quieting test re-run nightly with no persistence withheld the question from 11 to 72% of
 * steady cats on some evening. A gate that withholds a care prompt is a reassurance path, and E-6
 * puts the burden of proof on the quieter change; it failed that proof, so it is gone, and the
 * question asks every concern still watched at the line (§4.8 carries the measurement).
 */
export function recheckQuestionFor(
  ack: AckFact,
  ix: DayIndex,
  args: CareStateArgs,
  cfg: CareStateConfig,
): string | null {
  if (!knobOn(cfg)) return null
  if (ack.source === 'vet_started_trial' || ack.source === 'vet_started_course') return null
  const tz = args.timezone
  const anchor = localDayIndexOf(ack.anchorOn, tz)
  const created = Date.parse(ack.createdAt)
  if (anchor === null || !Number.isFinite(created)) return null
  const from = Math.max(anchor, localDayIndex(created, tz))
  if (ix.today - from < cfg.recheckQuestionDays) return null
  const booked = args.record.appointments.some((a) => {
    if (!standsAsBooked(a)) return false
    const ms = Date.parse(a.scheduledAt)
    if (!Number.isFinite(ms)) return false
    const day = localDayIndex(ms, tz)
    return day >= ix.today && day <= ix.today + RECHECK_QUESTION_BOOKED_HORIZON_DAYS
  })
  if (booked) return null
  return `Did your vet want to see ${args.petName} again?`
}

/**
 * The one server re-rank Home, Ask, Get ready and the banner inherit (§3.3), at its narrowest:
 * the watched concerns move below every other safety finding, in their own order; nothing else
 * moves relative to anything else. So an escalation only ever moves UP, and a raised concern is
 * never placed below a watched one.
 */
export function rankWatchedLast<T extends { rank: number; finding: Finding }>(rows: T[]): T[] {
  const watched = (r: T) => r.finding.priorityClass === 'safety' && isWatched(careStateOf(r.finding)?.state)
  const watchedRows = rows.filter(watched)
  if (watchedRows.length === 0) return rows
  const remaining = rows.filter((r) => !watched(r))
  let at = remaining.reduce((last, r, i) => (r.finding.priorityClass === 'safety' ? i + 1 : last), -1)
  if (at === -1) at = rows.findIndex(watched)
  return [...remaining.slice(0, at), ...watchedRows, ...remaining.slice(at)].map((r, i) => ({ ...r, rank: i }))
}
