// The weight lane's one predicate (EN-8, Engines v3 PR-19, CUL-1413).
// Spec: docs/nyx-weight-lane-requirements.md §5. Values: docs/clinical-ruling-sheet-2026-10.md
// §2.3, every row ruled A on 2026-10-02 (§2.0a). Still provisional for GA: PMD-9 is re-run on this
// exact definition, by weighing cadence, before the lane goes live (the sheet's W1 verdict).
//
// Pure and import-free on purpose: it is in the Edge Functions' import closure (generate-signal
// imports it), so it must carry no client dependency, and every weight surface is meant to call it
// (WG-1) rather than compute its own anchor. Kilograms in, kilograms out; owner surfaces convert.
//
// What it decides, in one place:
//   • the SENTENCE every surface says: the latest reading and the highest reading before it in
//     the window, each with its date, source and whether it is a confirmed level (§5.2);
//   • the STATE, which alone decides whether the Signal raises a row (§5.1). A raised row and the
//     noise caveat are one decision, so they can never both hold (WG-6, §5.4).
//
// It never reassures (WG-7): a steady or rising weight is `level_or_up`, a description, never a
// verdict, and silence below the lines is never wellness.

export type WeightSource = 'clinic' | 'home_scale' | 'estimate'
export type WeightSourceBasis = 'entry' | 'owner' | 'legacy'

/** One `weight_checks` row as the lane reads it. Soft-deleted rows are the caller's to exclude. */
export interface WeightReading {
  kg: number
  /** ISO-8601 instant. */
  occurredAt: string
  source: WeightSource
  sourceBasis?: WeightSourceBasis
  /** ISO instant the entry was made: what settles two readings at one `occurredAt`. */
  createdAt?: string
}

function sortKey(iso: string | null | undefined): number {
  const ms = iso ? Date.parse(iso) : NaN
  return Number.isFinite(ms) ? ms : -Infinity
}

/**
 * Oldest first: when it was taken, then when it was entered, so at one instant the entry made
 * last is the later reading (CUL-3378: a tie dropped the correction, and a 16% loss read as 1%).
 * Every weigh-in sort uses this. Instants are parsed, never compared as text (C-40): text puts
 * `…:00.001+00:00` before `…:00+00:00`.
 */
export function compareWeighIns(
  a: { occurredAt: string; createdAt?: string | null },
  b: { occurredAt: string; createdAt?: string | null },
): number {
  const byTaken: [number, number] = [sortKey(a.occurredAt), sortKey(b.occurredAt)]
  const [x, y] = byTaken[0] !== byTaken[1] ? byTaken : [sortKey(a.createdAt), sortKey(b.createdAt)]
  return x < y ? -1 : x > y ? 1 : 0
}

/** Two weigh-ins closer than this are one, and the entry made last is the one that counts. */
export const SAME_WEIGH_IN_MS = 60_000

/**
 * The weigh-ins that count, oldest first, each with the ones it replaced: a weigh-in gives way to
 * another under a minute away that was entered after it (CUL-3380: a correction dated 10:30 lost
 * to the wrong weight logged at 10:30:42, and a 16% loss read as 1%). Asked of every
 * pair, never along a chain of kept rows, so the answer cannot depend on which row a gap is
 * measured from. Entries made at one moment fall back to when they were taken.
 */
function weighInsWithReplaced<T extends { occurredAt: string; createdAt?: string | null }>(
  rows: readonly T[],
): { counts: T; replaced: T[] }[] {
  const sorted = [...rows].sort(compareWeighIns)
  const taken = sorted.map((r) => sortKey(r.occurredAt))
  const entered = sorted.map((r) => sortKey(r.createdAt))
  const enteredAfter = (i: number, j: number) => (entered[i] !== entered[j] ? entered[i] > entered[j] : i > j)
  const replacedBy = sorted.map((_, i) => {
    let last = i
    for (const step of [-1, 1]) {
      // An unreadable time is NaN away from everything, so it replaces nothing and stays.
      for (let j = i + step; Math.abs(taken[j] - taken[i]) < SAME_WEIGH_IN_MS; j += step) {
        if (enteredAfter(j, last)) last = j
      }
    }
    return last
  })
  // Down a run of replacements to the one that counts. Each step is to a later entry, so it ends.
  const countsFor = (i: number): number => (replacedBy[i] === i ? i : countsFor(replacedBy[i]))
  return sorted.flatMap((r, i) => (
    replacedBy[i] === i ? [{ counts: r, replaced: sorted.filter((_, j) => j !== i && countsFor(j) === i) }] : []
  ))
}

/**
 * The weigh-ins that count, oldest first: one replaced under a minute away is dropped.
 * `COUNTED_WEIGH_IN_SQL` (lib/weightQueries.ts) is the same rule for the phone's queries.
 */
export function collapseWeighIns<T extends { occurredAt: string; createdAt?: string | null }>(rows: readonly T[]): T[] {
  return weighInsWithReplaced(rows).map((w) => w.counts)
}

/**
 * A vet-set planned-loss state (ruling sheet W6; who may set it is CUL-1390 W6, PR-37's client
 * work). Nothing writes one yet, so every caller passes none today.
 */
export interface WeightPlan {
  /** ISO instant the plan was set. Readings before it never anchor again (spec §5.6, attack 12). */
  startedAt: string
  /** The recheck date the plan names. Absent ⇒ the plan lapses 12 weeks after `startedAt`. */
  recheckAt?: string | null
  /** A later visit's plan that ends it. */
  endedAt?: string | null
  /** The plan's target loss as a share of the start level (0.1 = 10%). Absent ⇒ 10%. */
  targetLossFrac?: number | null
}

export interface WeightStoryInput {
  readings: readonly WeightReading[]
  nowMs: number
  /** `pets.date_of_birth` ('YYYY-MM-DD' or ISO). Null or unreadable reads YOUNG (W5 as ruled). */
  dateOfBirth: string | null
  plans?: readonly WeightPlan[]
  /**
   * ISO instants of the owner's stand-downs of an earlier weight finding (EN-9, PR-20/PR-23).
   * A stand-down ends that finding: readings at or before the latest one never anchor again
   * (spec §5.5, attack 11). None exist yet.
   */
  standDowns?: readonly string[]
  /**
   * False where the lane is off for the account: the app raised nothing there, so no loss outlives
   * the window. Every other caller leaves it out (CUL-3478).
   */
  keepRaised?: boolean
}

// ── The ruled values (ruling sheet §2.3; real-vet list items 2–6, 17, 18) ────────────────────

export const WEIGHT_RULES = {
  /** W4: the soft and firm lines, as a share of the confirmed high. */
  softLossFrac: 0.05,
  firmLossFrac: 0.1,
  /** W4: the window, record-anchored (Freeman 2016's pre-diagnosis year). A loss the app raised
   *  outlives it (`openLoss`; PM, 2026-12-29, CUL-3478). */
  windowDays: 365,
  /** W4: the noise band is the SMALLER of these two: ≤ 5% and ≤ 0.5 lb. */
  noiseFrac: 0.05,
  noiseKg: 0.5 / 2.20462,
  /** W2: a difference this large confirms both ends (3 × a 0.2 kg scale). */
  noiseScaledConfirmKg: 0.6,
  /** W1's louder fix: a confirmed level this far below a single earlier reading raises the soft row. */
  singleHighSoftFrac: 0.1,
  /** W5: under this age a pet is a juvenile. */
  juvenileMonths: 12,
  /** W6: the planned-loss firm rate, and the gap the rate is measured over. */
  plannedRatePerWeek: 0.02,
  plannedRateMinDays: 7,
  /** W6: a plan with no recheck date lapses after this, and its cumulative line when it names no target. */
  planLapseDays: 84,
  /** A recheck date further out than this is capped (a typo like 2062 would quiet the lines for decades). */
  planMaxDays: 365,
  plannedDefaultTargetFrac: 0.1,
  plannedTargetMin: 0.02,
  plannedTargetMax: 0.3,
  /** DISPLAY only: two readings further apart than this never support each other. */
  agreeMaxDays: 60,
  /**
   * DISPLAY only (no row depends on it): a home reading is "one reading" in the sentence unless a
   * neighbouring home reading sits within this share of the band of it. Half the band, so a lone
   * spike between two ordinary readings still reads as one reading (spec §5.3's stable-cat case).
   */
  agreeBandShare: 0.5,
  /** A reading this far past `nowMs` still counts: the weigh-in's own regen must see it (clock skew). */
  futureSlackMs: 10 * 60_000,
} as const

const MS_PER_DAY = 86_400_000

// ── Output ───────────────────────────────────────────────────────────────────

/** A reading as the sentence and the row name it: value, date, source, and whether it is a confirmed level. */
export interface WeightPoint {
  kg: number
  occurredAt: string
  source: Exclude<WeightSource, 'estimate'>
  /** False when this end rests on one reading (the sentence says "one reading"). */
  confirmed: boolean
}

export type WeightState =
  | 'none' // no counted reading in the window
  | 'one_reading' // exactly one
  | 'level_or_up' // the latest is at or above the highest before it, or down by less than a raised row needs
  | 'within_noise' // down inside the band, and one end is a single reading: the caveat's ONLY state
  | 'down_unsupported' // down past the band, but no confirmed level supports a row (descriptive only)
  | 'drop_unconfirmed' // a confirmed level, then one reading below it past the line (CUL-1390 W5's plain row)
  | 'drop_confirmed' // a raised soft row
  | 'drop_firm' // a raised firm row

/** Which rule raised the row. Every one of them names its two ends. */
export type WeightRowBasis =
  | 'confirmed_levels' // PMD-9: both ends are confirmed levels (W1)
  | 'noise_scaled' // a difference ≥ 0.6 kg confirmed both ends (W2)
  | 'single_high' // a confirmed level ≥ 10% below a single earlier reading (W1's fix); soft only
  | 'planned_rate' // during a plan: faster than 2% a week between confirmed levels (W6)

export interface WeightRow {
  /**
   * What the row SAYS (spec §5.2 over the readings the decision may use, WG-5): the latest reading
   * and the highest reading before it after any stand-down or finished plan. Never a reading the
   * decision has stopped anchoring on.
   */
  says: { latest: WeightPoint; highBefore: WeightPoint }
  tier: 'soft' | 'firm'
  basis: WeightRowBasis
  /** The higher end the row compares with. `confirmed: false` only under `single_high`. */
  high: WeightPoint
  /** The lower end: always a confirmed level. */
  low: WeightPoint
  /** One end clinic and the other home scale: the band was added to the line (spec §5.3). */
  mixedInstruments: boolean
  /** A plan was running: the soft line was off (W6). */
  planned: boolean
  /** Juvenile lines applied (under 12 months, or no readable birthday). */
  juvenile: boolean
}

/** One reading past the line below a confirmed level (CUL-1390 W5): what its row says. */
export interface UnconfirmedDrop {
  /** As `WeightRow.says`: never a reading the decision has stopped anchoring on. */
  says: { latest: WeightPoint; highBefore: WeightPoint }
  /**
   * "One reading so far" is true: every earlier reading in the window is still near the high
   * (within half the band). Said over a fall under way, or after a loss the app already raised, it
   * would play the loss down. A pet that grew into its high loses the words too, the safe side.
   */
  loneLow: boolean
}

export interface WeightStory {
  state: WeightState
  /** The latest counted reading in the window. Null under `none`. */
  latest: WeightPoint | null
  /** The highest counted reading before the latest, in the window. Null under `none` / `one_reading`. */
  highBefore: WeightPoint | null
  /** Set exactly when `state` is `drop_confirmed` or `drop_firm`. */
  row: WeightRow | null
  /** Set exactly when `state` is `drop_unconfirmed`. */
  unconfirmed?: UnconfirmedDrop
  /** Readings the owner marked as estimates: listed, never counted (spec §4.2, attack 6). */
  notCounted: WeightReading[]
  /** The days back from `nowMs` the story read: `WEIGHT_RULES.windowDays`, or more while a raised
   *  loss is open. Any surface that says how far back it looked says this one. */
  windowDays: number
}

// ── Internals ────────────────────────────────────────────────────────────────

interface Indexed {
  r: WeightReading & { source: 'clinic' | 'home_scale' }
  ms: number
  /** Readings this one replaced under a minute away. They support it and are never an end. */
  replaced: Indexed[]
}

/** A confirmed level: a value the record supports, the reading that carries it, and where it ends. */
interface Level {
  kg: number
  reading: Indexed
  /** The index of the latest reading the level rests on ("before" compares these). */
  end: number
}

function isFiniteKg(kg: unknown): kg is number {
  return typeof kg === 'number' && Number.isFinite(kg) && kg > 0
}

/**
 * A reading and one it replaced under a minute away, equal to the gram: one weigh-in saved twice,
 * so it is not the second reading that confirms the first. Two WEIGH-INS that match exactly do
 * confirm each other (Q3.1 A, ruled 2026-10-23, CUL-1544; built with W5's row, CUL-3463).
 */
function savedTwice(a: WeightReading, b: WeightReading): boolean {
  return Math.round(a.kg * 1000) === Math.round(b.kg * 1000)
}

/** The band around a value: the smaller of 5% of it and 0.5 lb. */
export function noiseBandKg(kg: number): number {
  return Math.min(WEIGHT_RULES.noiseFrac * kg, WEIGHT_RULES.noiseKg)
}

/**
 * Juvenile by birthday. Unknown or unreadable reads YOUNG (W5 as ruled, matching T7's "unknown
 * age reads young"): reading adult was the quieter choice for a large-breed puppy.
 */
export function isJuvenile(dateOfBirth: string | null, nowMs: number): boolean {
  const cutoff = grownAtMs(dateOfBirth)
  return cutoff === null || Date.parse(dateOfBirth ?? '') > nowMs || nowMs < cutoff
}

/** When the adult lines take over, or null with no readable birthday. */
function grownAtMs(dateOfBirth: string | null): number | null {
  const born = dateOfBirth ? Date.parse(dateOfBirth) : NaN
  if (!Number.isFinite(born)) return null
  const d = new Date(born)
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + WEIGHT_RULES.juvenileMonths, d.getUTCDate())
}

function point(x: Indexed, confirmed: boolean): WeightPoint {
  return { kg: x.r.kg, occurredAt: x.r.occurredAt, source: x.r.source, confirmed }
}

/** The plan running at `nowMs`, if any: started, not ended, not past its recheck (or 12 weeks). */
function runningPlan(plans: readonly WeightPlan[], nowMs: number): { plan: WeightPlan; startMs: number } | null {
  let best: { plan: WeightPlan; startMs: number } | null = null
  for (const plan of plans) {
    const startMs = validPlanStart(plan, nowMs)
    if (startMs === null || planEndMs(plan, startMs) <= nowMs) continue
    if (best === null || startMs > best.startMs) best = { plan, startMs }
  }
  return best
}

/**
 * The anchor floor and the boundary's ONE anchor. Readings at or before the floor never enter the
 * decision; the record's level at the boundary survives as a single anchor value that may stand
 * only as a confirmed HIGH level, never as a raw reading for W2 or W1's fix (adversarial pass 2:
 * keeping the boundary's readings let a stood-down drop re-raise itself on the next regen).
 *   • A running plan: readings before its start never anchor (attack 12); a weigh-in in the day
 *     before the plan was set is the plan's start level (the visit weighs, then sets the plan).
 *   • A finished plan (ended, or lapsed at its recheck / 12 weeks): the loss is measured from
 *     the plan's END level (ruling sheet W6, counterexample 1), never its start.
 *   • A stand-down: the same, at the stand-down. A relapse after "she's gained it back" is
 *     measured from the regained weight, and the drop the owner stood down never re-raises itself.
 * The level at a boundary is the LOWER of the last two readings before it (PMD-9's high-level
 * rule), or the one reading there is: after a drop it is the dropped weight, after a spike it is
 * the reading beside the spike.
 */
interface Boundary {
  floor: number
  anchor: Indexed | null
}

function boundaryAt(counted: readonly Indexed[], t: number, notBefore: number): Boundary {
  const before = counted.filter((x) => x.ms <= t && x.ms >= notBefore)
  if (before.length === 0) return { floor: t, anchor: null }
  const last = before[before.length - 1]
  // A clinic reading is a level on its own (a vet-confirmed regain anchors the next finding).
  if (last.r.source === 'clinic') return { floor: t, anchor: last }
  const prev = before.length >= 2 ? before[before.length - 2] : null
  let anchor = prev !== null && prev.r.kg < last.r.kg ? prev : last
  // A reading `last` replaced may be the nearer of the two. It only ever raises the level, and
  // only to one from the same kind of scale, so the mixed margin never joins with it.
  for (const y of last.replaced) {
    const level = y.r.kg < last.r.kg ? y : last
    if (y.ms <= t && !savedTwice(y.r, last.r) && level.r.kg > anchor.r.kg && level.r.source === anchor.r.source) anchor = level
  }
  return { floor: t, anchor }
}

function anchorBoundary(input: WeightStoryInput, counted: readonly Indexed[]): Boundary {
  const { nowMs } = input
  let best: Boundary = { floor: -Infinity, anchor: null }
  const take = (b: Boundary) => {
    if (b.floor > best.floor) best = b
  }
  for (const sd of input.standDowns ?? []) {
    const ms = Date.parse(sd)
    if (Number.isFinite(ms) && ms <= nowMs) take(boundaryAt(counted, ms, -Infinity))
  }
  for (const p of input.plans ?? []) {
    const startMs = validPlanStart(p, nowMs)
    if (startMs === null) continue
    const end = planEndMs(p, startMs)
    if (end > nowMs) {
      take({ floor: startMs - 1, anchor: boundaryAt(counted, startMs - 1, startMs - MS_PER_DAY).anchor })
    } else {
      take(boundaryAt(counted, end, startMs - MS_PER_DAY))
    }
  }
  return best
}

/** A plan's start, or null for one not yet started, unreadable, or ending before it starts. */
function validPlanStart(plan: WeightPlan, nowMs: number): number | null {
  const startMs = Date.parse(plan.startedAt)
  if (!Number.isFinite(startMs) || startMs > nowMs) return null
  const endMs = plan.endedAt ? Date.parse(plan.endedAt) : NaN
  if (Number.isFinite(endMs) && endMs < startMs) return null
  return startMs
}

/** When a plan stops quieting the lines: its end, else its recheck date, else 12 weeks on. */
function planEndMs(plan: WeightPlan, startMs: number): number {
  const endMs = plan.endedAt ? Date.parse(plan.endedAt) : NaN
  // A recheck date before the plan's start is a typo, read as no recheck (adversarial pass 3).
  const rawRecheck = plan.recheckAt ? Date.parse(plan.recheckAt) : NaN
  const recheckMs = Number.isFinite(rawRecheck) && rawRecheck > startMs
    ? Math.min(rawRecheck, startMs + WEIGHT_RULES.planMaxDays * MS_PER_DAY)
    : NaN
  const lapseMs = Number.isFinite(recheckMs) ? recheckMs : startMs + WEIGHT_RULES.planLapseDays * MS_PER_DAY
  return Number.isFinite(endMs) ? Math.min(endMs, lapseMs) : lapseMs
}

/**
 * The confirmed levels over a decision set (spec §5.3):
 *   • a clinic reading is a confirmed level on its own, high and low;
 *   • two consecutive home readings confirm the lower as a high level and the higher as a low
 *     level. Two that match exactly confirm each other too. ⚠ Once vet readings exist (PR-37), an
 *     equal HOME reading after a vet-to-vet loss can soften its row or silence it (vet 4.5, vet
 *     4.2, home 4.2): Q4 W7's condition must hold before anything writes one;
 *   • a home reading right after a clinic reading confirms the higher of the two as a low
 *     level (the conservative reading of "the higher of the latest two");
 *   • `withReplaced`: a home reading and any it replaced pair as two readings do, since the animal may have been weighed twice (CUL-3380). A mistyped weight pairs too, and
 *     can stand where a real level would, so the caller decides both ways and keeps the louder.
 */
function levels(set: readonly Indexed[], withReplaced: boolean): { highs: Level[]; lows: Level[] } {
  const highs: Level[] = []
  const lows: Level[] = []
  for (let k = 0; k < set.length; k++) {
    const x = set[k]
    if (x.r.source === 'clinic') {
      highs.push({ kg: x.r.kg, reading: x, end: k })
      lows.push({ kg: x.r.kg, reading: x, end: k })
    }
    for (const y of withReplaced && x.r.source === 'home_scale' ? x.replaced : []) {
      if (savedTwice(x.r, y.r)) continue
      const [lo, hi] = y.r.kg <= x.r.kg ? [y, x] : [x, y]
      if (y.r.source === 'home_scale') highs.push({ kg: lo.r.kg, reading: lo, end: k })
      lows.push({ kg: hi.r.kg, reading: hi, end: k })
    }
    if (k === 0) continue
    const a = set[k - 1]
    const lo = a.r.kg <= x.r.kg ? a : x
    const hi = a.r.kg <= x.r.kg ? x : a
    if (a.r.source === 'home_scale' && x.r.source === 'home_scale') {
      highs.push({ kg: lo.r.kg, reading: lo, end: k })
      lows.push({ kg: hi.r.kg, reading: hi, end: k })
    } else if (x.r.source === 'home_scale') {
      // A home reading after a clinic one: the higher of the two. (A clinic reading LAST is
      // its own confirmed low, pushed above, so it is never displaced by its neighbour.)
      lows.push({ kg: hi.r.kg, reading: hi, end: k })
    }
  }
  return { highs, lows }
}

/** The lines that apply, as a required difference in kg against a high of `highKg`. */
function lines(
  highKg: number,
  mixed: boolean,
  juvenile: boolean,
  plan: WeightPlan | null,
): Lines {
  const margin = mixed ? noiseBandKg(highKg) : 0
  if (plan !== null) {
    // W6: while a plan runs the soft line is off and the firm line is the CUMULATIVE line, the
    // plan's target (else 10%) from its start level. A target above 10% is honoured: a cat losing
    // what she was asked to lose is not "further than the plan allows".
    // Clamped (adversarial pass 2): 1% would fire inside the noise band; 100%, or a percent typed
    // as 10, would switch the cumulative line off. PR-37's writer validates too.
    const raw = plan.targetLossFrac
    const target =
      raw != null && Number.isFinite(raw) && raw > 0
        ? Math.min(WEIGHT_RULES.plannedTargetMax, Math.max(WEIGHT_RULES.plannedTargetMin, raw))
        : WEIGHT_RULES.plannedDefaultTargetFrac
    return { softKg: null, softStrict: false, firmKg: target * highKg + margin }
  }
  const firmKg = WEIGHT_RULES.firmLossFrac * highKg + margin
  // A juvenile's soft row needs only a drop that CLEARS the band (strictly beyond it, W5); the
  // adult line is "at or past" 5%. Firm is 10% for both (W5's first §2.9 fix).
  if (juvenile) return { softKg: noiseBandKg(highKg) + margin, softStrict: true, firmKg }
  return { softKg: WEIGHT_RULES.softLossFrac * highKg + margin, softStrict: false, firmKg }
}

interface Lines {
  softKg: number | null
  softStrict: boolean
  firmKg: number
}

// Float slack for "at or past a line": 4.40 − 3.73 is 0.66999… in binary.
const EPS = 1e-9

function clearsSoft(diffKg: number, l: Lines): boolean {
  if (l.softKg === null) return false
  return l.softStrict ? diffKg > l.softKg + EPS : diffKg + EPS >= l.softKg
}

function tierFor(diffKg: number, l: Lines): 'soft' | 'firm' | null {
  if (diffKg + EPS >= l.firmKg) return 'firm'
  if (clearsSoft(diffKg, l)) return 'soft'
  return null
}

function louder(a: WeightRow | null, b: WeightRow | null): WeightRow | null {
  if (a === null) return b
  if (b === null) return a
  if (a.tier !== b.tier) return a.tier === 'firm' ? a : b
  // Same tier: prefer the row whose ends are both confirmed, then the larger drop.
  if (a.high.confirmed !== b.high.confirmed) return a.high.confirmed ? a : b
  return a.high.kg - a.low.kg >= b.high.kg - b.low.kg ? a : b
}

// ── The predicate ────────────────────────────────────────────────────────────

/**
 * CUL-2565: how many weigh-ins the story counts (clinic and home scale) and over how many days, so
 * a report can say what the weight check read. It is the told story's own list, so the two cannot
 * disagree.
 */
export function weighInsRead(input: WeightStoryInput): { count: number; windowDays: number } {
  const { count, story } = told(input)
  return { count, windowDays: story.windowDays }
}

export function weightStory(input: WeightStoryInput): WeightStory {
  return told(input).story
}

interface Told {
  story: WeightStory
  count: number
}

/**
 * The story over the window, and over each raised loss still open (CUL-3478): the loudest is told.
 * Every one is asked, because a longer read can also hide a loss: one held clinic weight takes the
 * highest place from a home weight just under it, and the pair the window alone would raise is
 * then never compared (adversarial pass 1).
 */
function told(input: WeightStoryInput): Told {
  const { nowMs } = input
  const windowStart = nowMs - WEIGHT_RULES.windowDays * MS_PER_DAY
  const all = input.readings
    .map((r) => ({ r, ms: Date.parse(r.occurredAt) }))
    .filter(({ r, ms }) => isFiniteKg(r.kg) && Number.isFinite(ms) && ms <= nowMs + WEIGHT_RULES.futureSlackMs)
    // Canonical order, so the answer never depends on the order the read chose: the value and the
    // source decide only between entries nothing else tells apart.
    .sort((a, b) => compareWeighIns(a.r, b.r) || a.r.kg - b.r.kg || a.r.source.localeCompare(b.r.source))
  // With nothing older than the window there is nothing it could have forgotten.
  const open = input.keepRaised !== false && all.some(({ ms }) => ms <= windowStart) ? openLosses(input, countedOf(all)) : []
  const starts = [...new Set([...open.map((o) => Math.min(o.fromMs, windowStart)), windowStart])].sort((a, b) => a - b)
  // Widest first, and a tie stays with it: the row the owner was shown.
  return starts
    .map((start) => tellOver(input, all.filter(({ ms }) => ms > start), start, start < windowStart, open.length > 0))
    .reduce((a, b) => (tellsLouder(b.story, a.story) ? b : a))
}

function tellsLouder(b: WeightStory, a: WeightStory): boolean {
  if (a.row !== null || b.row !== null) return beats(b.row, a.row)
  return b.unconfirmed !== undefined && a.unconfirmed === undefined
}

/** Whether `b` is the louder row, and not merely as loud. */
function beats(b: WeightRow | null, a: WeightRow | null): boolean {
  return b !== null && louder(a, b) === b
}

interface Dated {
  r: WeightReading
  ms: number
}

/** Told apart from the estimates first: one is never the same weigh-in as a scale reading. */
function countedOf(readings: readonly Dated[]): Indexed[] {
  const index = (r: Indexed['r'], replaced: Indexed['r'][]): Indexed => (
    { r, ms: Date.parse(r.occurredAt), replaced: replaced.map((y) => index(y, [])) }
  )
  return weighInsWithReplaced(
    readings.map(({ r }) => r).filter((r): r is Indexed['r'] => r.source === 'clinic' || r.source === 'home_scale'),
  ).map((w) => index(w.counts, w.replaced))
}

interface Decision {
  boundary: Boundary
  /** The readings after the boundary: the ones the decision may use. */
  set: Indexed[]
  anchorHigh: Level[]
  juvenile: boolean
  planPlan: WeightPlan | null
  row: WeightRow | null
  /** The highest weight any rule raised a row from. 0 with no row. */
  raisedHighKg: number
}

/**
 * Whether these readings raise a row, and which. `says` is only what the row names.
 * `heldLoss`: read for a raised loss still open, so W2 tests the highest reading from EACH kind of
 * scale. A held clinic weight, with the margin two scales need, otherwise takes the one place from
 * a home weight just under it, and that loss goes unsaid. With both, a longer read hides nothing.
 */
function decide(input: WeightStoryInput, counted: readonly Indexed[], says: WeightRow['says'], heldLoss: boolean): Decision {
  const { nowMs } = input
  // ── The decision, over readings after the anchor floor ─────────────────────
  const boundary = anchorBoundary(input, counted)
  const set = counted.filter((x) => x.ms > boundary.floor)
  // The boundary's anchor stands only as a confirmed HIGH level, before everything in `set`.
  const anchorHigh: Level[] = boundary.anchor ? [{ kg: boundary.anchor.r.kg, reading: boundary.anchor, end: -1 }] : []
  const juvenile = isJuvenile(input.dateOfBirth, nowMs)
  const plan = runningPlan(input.plans ?? [], nowMs)
  const planned = plan !== null
  const planPlan = plan?.plan ?? null

  let row: WeightRow | null = null
  let raisedHighKg = 0
  const raise = (r: WeightRow) => {
    row = louder(row, r)
    raisedHighKg = Math.max(raisedHighKg, r.high.kg)
  }
  if (set.length + anchorHigh.length >= 2 && set.length >= 1) {
    // Decided on the readings that count, then again with the ones they replaced: the louder row
    // stands, so a replaced weight can add a row and never take one away (CUL-3380).
    for (const withReplaced of [false, true]) {
      const { highs: setHighs, lows } = levels(set, withReplaced)
      const highs = [...anchorHigh, ...setHighs]
      // The confirmed low: the most recent low level (spec §5.3), the lowest one resting on it.
      const low = lows.reduce<Level | null>(
        (acc, l) => (acc === null || l.end > acc.end || (l.end === acc.end && l.kg <= acc.kg) ? l : acc), null)

      if (low !== null) {
        const lowPt = point(low.reading, true)
        const mixedWith = (src: WeightSource) => src !== low.reading.r.source
        const make = (high: WeightPoint, basis: WeightRowBasis, tier: 'soft' | 'firm', mixed: boolean): WeightRow => ({
          says,
          tier,
          basis,
          high,
          low: lowPt,
          mixedInstruments: mixed,
          planned,
          juvenile,
        })

        // (a) PMD-9: the highest confirmed high level before the confirmed low.
        const before = highs.filter((h) => h.end < low.end)
        for (const h of before) {
          const mixed = mixedWith(h.reading.r.source)
          const t = tierFor(h.kg - low.kg, lines(h.kg, mixed, juvenile, planPlan))
          if (t) raise(make(point(h.reading, true), 'confirmed_levels', t, mixed))
        }

        // (c) W1's louder fix: a confirmed level ≥ 10% below a single earlier home reading raises
        // the SOFT row, and says the high was one reading. Not while a plan runs (its soft line is off).
        if (!planned) {
          const atALevel = new Set(highs.map((h) => h.reading))
          for (let k = 0; k < set.length; k++) {
            const x = set[k]
            if (x.r.source !== 'home_scale' || k >= low.end || x === low.reading) continue
            if (x.r.kg <= low.kg) continue
            const mixed = mixedWith(x.r.source)
            const need = WEIGHT_RULES.singleHighSoftFrac * x.r.kg + (mixed ? noiseBandKg(x.r.kg) : 0)
            if (x.r.kg - low.kg + EPS >= need) {
              raise(make(point(x, atALevel.has(x)), 'single_high', 'soft', mixed))
            }
          }
        }
      }

      // (b) W2: a difference ≥ 0.6 kg between the highest reading before the latest and the latest
      // confirms both ends; the lines still apply.
      const sLast = set[set.length - 1]
      const highest = (within: readonly Indexed[]): Indexed[] =>
        within.length === 0 ? [] : [within.reduce((top, x) => (x.r.kg > top.r.kg ? x : top))]
      const earlier = set.slice(0, -1)
      const sHighs = heldLoss
        ? (['clinic', 'home_scale'] as const).flatMap((source) => highest(earlier.filter((x) => x.r.source === source)))
        : highest(earlier)
      for (const sHigh of sHighs) {
        if (sHigh.r.kg - sLast.r.kg + EPS < WEIGHT_RULES.noiseScaledConfirmKg) continue
        const mixed = sHigh.r.source !== sLast.r.source
        const t = tierFor(sHigh.r.kg - sLast.r.kg, lines(sHigh.r.kg, mixed, juvenile, planPlan))
        if (t) {
          raise({
            says,
            tier: t,
            basis: 'noise_scaled',
            high: point(sHigh, true),
            low: point(sLast, true),
            mixedInstruments: mixed,
            planned,
            juvenile,
          })
        }
      }

      // (d) W6: during a plan, losing faster than 2% a week between confirmed levels ≥ 7 days apart.
      // The cumulative line is (a) and (b) above, through `lines`: the plan's start level is the
      // highest confirmed level after the floor, and the firm line is its target (else 10%).
      if (planned && low !== null) {
        for (const h of highs.filter((h) => h.end < low.end)) {
          const days = (low.reading.ms - h.reading.ms) / MS_PER_DAY
          if (days < WEIGHT_RULES.plannedRateMinDays || h.kg <= low.kg) continue
          const ratePerWeek = (h.kg - low.kg) / h.kg / (days / 7)
          if (ratePerWeek > WEIGHT_RULES.plannedRatePerWeek + EPS) {
            raise({
              says,
              tier: 'firm',
              basis: 'planned_rate',
              high: point(h.reading, true),
              low: point(low.reading, true),
              mixedInstruments: h.reading.r.source !== low.reading.r.source,
              planned,
              juvenile,
            })
          }
        }
      }
    }
  }
  return { boundary, set, anchorHigh, juvenile, planPlan, row, raisedHighKg }
}

/** A loss the app raised and nothing has ended (CUL-3478). */
interface OpenLoss {
  /** Just before the oldest reading the story read when it raised the loss: it keeps them all, so
   *  the row says what it said the day before they turned a year old. */
  fromMs: number
  raisedAtMs: number
  /** The last weigh-in the record held while this loss was still raised. Only a weight after it can
   *  regain the loss: never the day of the low the row names, which can be the earlier of two. */
  lowMs: number
  /** The highest weight a row of this loss was raised from. */
  highKg: number
}

/** Just before a weigh-in, the entries it replaced included: they can be what confirms it. */
const justBefore = (x: Indexed): number => Math.min(x.ms, ...x.replaced.map((y) => y.ms)) - 1

/**
 * The raised losses still open at `nowMs` (PM, 2026-12-29, CUL-3478: a loss the app raised keeps
 * its high until a weigh-in regains it or the owner stands it down, a year old or not).
 *
 * Nothing stores what was raised. It is worked out: the rule is run again at each moment its answer
 * could change, on what was in the record then. Those are when a weigh-in was TYPED IN, when one
 * leaves the window, which can raise a loss it was hiding, and when the adult lines take over,
 * which count a fall of exactly 5% that the young ones do not. Going by the day a weight was typed
 * in means an old weight entered today, already past the window, never opens a loss: no one was
 * warned about it. (Dated inside a loss already open, it is read with the rest of that loss.)
 *
 * Where the record cannot say, this errs loud: it also counts a loss from before the lane was on
 * for the account, and one that only the record as corrected since would have raised.
 *
 * A loss ends when:
 *   • a confirmed level after its low is back at its high. Never one home reading: a kitchen
 *     scale's one high number must not take a warning's high away;
 *   • a stand-down, or a plan's start or end, comes after it was raised (`anchorBoundary`).
 * A regain and a second fall is a new loss, measured from the regained weight, however old that is.
 *
 * A loss already open reads everything since, so it holds the later ones too (`decide`, `heldLoss`).
 * A new one opens only when the window raises a louder row, or raises it from a weight older than
 * any open loss reads: one typed in late. So a record rarely has more than two.
 */
function openLosses(input: WeightStoryInput, all: readonly Indexed[]): OpenLoss[] {
  const { nowMs } = input
  const windowMs = WEIGHT_RULES.windowDays * MS_PER_DAY
  const known = all.map((x) => {
    // A copy or a correction typed later does not move when the weigh-in first reached the record.
    const typed = [x, ...x.replaced].map((y) => Date.parse(y.r.createdAt ?? y.r.occurredAt)).filter(Number.isFinite)
    return { x, atMs: Math.min(nowMs, Math.max(x.ms, typed.length > 0 ? Math.min(...typed) : x.ms)) }
  })
  const moments = new Set([nowMs])
  const grownAt = grownAtMs(input.dateOfBirth)
  if (grownAt !== null && grownAt < nowMs) moments.add(grownAt)
  for (const { x, atMs } of known) {
    moments.add(atMs)
    if (x.ms + windowMs < nowMs) moments.add(x.ms + windowMs)
  }

  let open: OpenLoss[] = []
  for (const t of [...moments].sort((a, b) => a - b)) {
    const at = { ...input, nowMs: t }
    const plainStart = t - windowMs
    const record = known.filter((k) => k.atMs <= t).map((k) => k.x)
    const after = (ms: number) => record.filter((x) => x.ms > ms)
    const raisedOver = (seen: readonly Indexed[], heldLoss: boolean): { row: WeightRow; highKg: number } | null => {
      if (seen.length < 2) return null
      const last = point(seen[seen.length - 1], false)
      const { row, raisedHighKg } = decide(at, seen, { latest: last, highBefore: last }, heldLoss)
      return row === null ? null : { row, highKg: raisedHighKg }
    }
    const opened = (seen: readonly Indexed[], r: { row: WeightRow; highKg: number }): OpenLoss => (
      { fromMs: justBefore(seen[0]), raisedAtMs: t, lowMs: seen[seen.length - 1].ms, highKg: r.highKg }
    )

    let loudest: WeightRow | null = null
    const still: OpenLoss[] = []
    const hold = (o: OpenLoss, row: WeightRow | null) => {
      if (!still.some((s) => s.fromMs === o.fromMs)) still.push(o)
      loudest = row === null ? loudest : louder(loudest, row)
    }
    for (const o of open) {
      // Over its own readings alone: an older one typed in since is the window's to raise, below.
      const seen = after(o.fromMs)
      if (anchorBoundary(at, seen).floor >= o.raisedAtMs) continue
      const since = seen.filter((x) => x.ms > o.lowMs)
      const regained = levels(since, false).highs.find((h) => h.kg + EPS >= o.highKg)
      if (regained) {
        const again = after(justBefore(since[Math.max(0, regained.end - 1)]))
        const r = raisedOver(again, true)
        if (r !== null) hold(opened(again, r), r.row)
        continue
      }
      const r = raisedOver(seen, true)
      // The low moves down with the loss: a weight from before it, typed in late, regains nothing.
      hold(r === null ? o : { ...o, lowMs: Math.max(o.lowMs, seen[seen.length - 1].ms), highKg: Math.max(o.highKg, r.highKg) }, r?.row ?? null)
    }
    const plain = after(plainStart)
    const r = raisedOver(plain, false)
    if (r !== null) {
      const highMs = Date.parse(r.row.high.occurredAt)
      if (beats(r.row, loudest) || !still.some((o) => o.fromMs < highMs)) hold(opened(plain, r), r.row)
    }
    open = still
  }
  return open
}

/** The story over `inWindow` alone, the readings after `start`. `heldLoss`: it is an open loss's
 *  own read. `anyOpen`: some raised loss is open, here or not. */
function tellOver(input: WeightStoryInput, inWindow: readonly Dated[], start: number, heldLoss: boolean, anyOpen: boolean): Told {
  const windowDays = Math.max(WEIGHT_RULES.windowDays, Math.ceil((input.nowMs - start) / MS_PER_DAY))
  const notCounted = inWindow.filter(({ r }) => r.source === 'estimate').map(({ r }) => r)
  const counted = countedOf(inWindow)
  return { story: storyOver(input, counted, notCounted, windowDays, heldLoss, anyOpen), count: counted.length }
}

function storyOver(
  input: WeightStoryInput,
  counted: readonly Indexed[],
  notCounted: WeightReading[],
  windowDays: number,
  heldLoss: boolean,
  anyOpen: boolean,
): WeightStory {
  if (counted.length === 0) return { state: 'none', latest: null, highBefore: null, row: null, notCounted, windowDays }

  // The sentence's "one reading" flag, on EITHER end (§5.2): a clinic reading stands alone; a
  // home reading is supported when a neighbouring home reading agrees with it (within half the
  // band). The DECISION never reads this flag; it reads confirmed levels.
  const supported = (x: Indexed, within: readonly Indexed[]): boolean => {
    if (x.r.source === 'clinic') return true
    const k = within.indexOf(x)
    const agrees = (y: Indexed | undefined) =>
      y !== undefined &&
      y.r.source === 'home_scale' &&
      Math.abs(x.ms - y.ms) <= WEIGHT_RULES.agreeMaxDays * MS_PER_DAY &&
      Math.abs(x.r.kg - y.r.kg) <= WEIGHT_RULES.agreeBandShare * noiseBandKg(Math.max(x.r.kg, y.r.kg)) + EPS
    return agrees(within[k - 1]) || agrees(within[k + 1]) || x.replaced.some((y) => !savedTwice(x.r, y.r) && agrees(y))
  }
  const confirmedHigh = (x: Indexed) => supported(x, counted)
  const confirmedLow = (x: Indexed) => supported(x, counted)

  const last = counted[counted.length - 1]
  if (counted.length === 1) {
    return { state: 'one_reading', latest: point(last, confirmedLow(last)), highBefore: null, row: null, notCounted, windowDays }
  }

  // The sentence: the latest, and the HIGHEST reading before it (never the earliest, attack 10b;
  // never the latest itself, attack 2). The earlier reading wins a tie of values.
  let hb = counted[0]
  for (let k = 1; k < counted.length - 1; k++) if (counted[k].r.kg > hb.r.kg) hb = counted[k]
  const latest = point(last, confirmedLow(last))
  const highBefore = point(hb, confirmedHigh(hb))

  const decided = decide(input, counted, { latest, highBefore }, heldLoss)
  const { boundary, set, anchorHigh, juvenile, planPlan } = decided

  // A row names the readings the decision may use: the latest, and the highest after the floor.
  let shb: Indexed | null = boundary.anchor
  let shbSupported = true // the anchor is a level, never one reading
  for (let k = 0; k < set.length - 1; k++) {
    if (shb === null || set[k].r.kg > shb.r.kg) {
      shb = set[k]
      shbSupported = supported(set[k], set)
    }
  }

  if (decided.row !== null) {
    const row = shb === null ? decided.row : { ...decided.row, says: { latest, highBefore: point(shb, shbSupported) } }
    return { state: row.tier === 'firm' ? 'drop_firm' : 'drop_confirmed', latest, highBefore, row, notCounted, windowDays }
  }

  // ── No row: the descriptive states ─────────────────────────────────────────
  const diff = highBefore.kg - latest.kg
  if (diff <= EPS) return { state: 'level_or_up', latest, highBefore, row: null, notCounted, windowDays }

  // A confirmed level, then one reading below it past the line (CUL-1390 W5's plain row).
  if (set.length + anchorHigh.length >= 2 && set[set.length - 1] === last) {
    const { lows } = levels(set, false)
    const highs = [...anchorHigh, ...levels(set, true).highs]
    const lastK = set.length - 1
    if (!lows.some((l) => l.reading === last)) {
      for (const h of highs.filter((h) => h.end < lastK)) {
        const l = lines(h.kg, h.reading.r.source !== last.r.source, juvenile, planPlan)
        if (clearsSoft(h.kg - last.r.kg, l)) {
          const high = shb ?? h.reading
          const nearHigh = high.r.kg - WEIGHT_RULES.agreeBandShare * noiseBandKg(high.r.kg) - EPS
          return {
            state: 'drop_unconfirmed',
            latest,
            highBefore,
            row: null,
            unconfirmed: {
              says: { latest, highBefore: point(high, shbSupported) },
              loneLow: !anyOpen && counted.slice(0, -1).every((x) => x.r.kg >= nearHigh),
            },
            notCounted,
            windowDays,
          }
        }
      }
    }
  }

  // The caveat: inside the band, AND one end is a single reading, AND not clinic-to-clinic (§5.4).
  const inBand = diff <= noiseBandKg(highBefore.kg) + EPS
  const clinicToClinic = latest.source === 'clinic' && highBefore.source === 'clinic'
  // A change the last two readings agree on never carries it, whatever its size (attack 5): both
  // sit below the high, so the caveat cannot sit over a slow, steady loss.
  const prev = counted[counted.length - 2]
  const lastTwoAgree =
    prev !== hb &&
    prev.r.kg < hb.r.kg - EPS &&
    Math.abs(prev.r.kg - last.r.kg) <= WEIGHT_RULES.agreeBandShare * noiseBandKg(prev.r.kg) + EPS
  if (inBand && !clinicToClinic && !lastTwoAgree && (!latest.confirmed || !highBefore.confirmed)) {
    return { state: 'within_noise', latest, highBefore, row: null, notCounted, windowDays }
  }
  // Outside the band with no row: a drop that rests on a single reading at either end says so
  // (`down_unsupported`); one both ends confirm sits under the line and is described as numbers.
  if (inBand || (latest.confirmed && highBefore.confirmed)) {
    return { state: 'level_or_up', latest, highBefore, row: null, notCounted, windowDays }
  }
  return { state: 'down_unsupported', latest, highBefore, row: null, notCounted, windowDays }
}
