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
//     the window, each with its date, source and whether it is a confirmed level (§5.2). A warning
//     or a request says the last reading that read low instead (`says`, CUL-3547);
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
   * False where the lane is off for the account: the app raised nothing there, so nothing
   * it would say is held. Every other caller leaves it out (CUL-3478).
   */
  keepRaised?: boolean
}

// ── The ruled values (ruling sheet §2.3; real-vet list items 2–6, 17, 18) ────────────────────

export const WEIGHT_RULES = {
  /** W4: the soft and firm lines, as a share of the confirmed high. */
  softLossFrac: 0.05,
  firmLossFrac: 0.1,
  /** W4: the window, record-anchored (Freeman 2016's pre-diagnosis year). What the app has
   *  said about a loss outlives it, warned or asked (`openFindings`; CUL-3478, CUL-3547). */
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
   * What the row SAYS (spec §5.2 over the readings the decision may use, WG-5): the last reading that
   * still read low, which is the latest until a newer one is back near the high (CUL-3547), and the
   * highest reading before it after any stand-down or finished plan. Never a reading the
   * decision has stopped anchoring on.
   */
  says: { latest: WeightPoint; highBefore: WeightPoint }
  tier: 'soft' | 'firm'
  basis: WeightRowBasis
  /** The higher end the row compares with. `confirmed: false` only under `single_high`. */
  high: WeightPoint
  /** The lower end: always a confirmed level. */
  low: WeightPoint
  /** The two readings it SAYS are from different kinds of scale. */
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
  /** The highest counted reading before the latest, in the window. Null with fewer than two. */
  highBefore: WeightPoint | null
  /** Set exactly when `state` is `drop_confirmed` or `drop_firm`. */
  row: WeightRow | null
  /** Set exactly when `state` is `drop_unconfirmed`. */
  unconfirmed?: UnconfirmedDrop
  /** Readings the owner marked as estimates: listed, never counted (spec §4.2, attack 6). */
  notCounted: WeightReading[]
  /** The days back from `nowMs` the story read: `WEIGHT_RULES.windowDays`, or more while a loss it
   *  warned or asked about is open. Any surface that says how far back it looked says this one. */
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
  /** The scales it can be compared on with no margin. */
  vet: boolean
  home: boolean
}

/**
 * Whether a reading compares as a home one. One the owner relabelled as the vet's still does: a
 * label may never lower a row (ruling Q4 W7), so it is read both ways and the louder stands.
 */
function comparesAsHome(r: WeightReading): boolean {
  return r.source === 'home_scale' || r.sourceBasis === 'owner'
}
const onHomeScale = (x: Indexed): boolean => comparesAsHome(x.r)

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
  /** The level there, and the other scale's when both were read within a day of each other. */
  anchors: Indexed[]
}

function levelAt(counted: readonly Indexed[], t: number, notBefore: number): Indexed[] {
  const before = counted.filter((x) => x.ms <= t && x.ms >= notBefore)
  if (before.length === 0) return []
  const last = before[before.length - 1]
  // Weighed on both scales that day, the level is known on both: a vet reading added beside a home
  // one, before it or after, never puts the two-scale margin on a later loss (Q4 W7).
  const each = (['clinic', 'home_scale'] as const)
    .map((source) => before.filter((x) => x.r.source === source))
    .filter((own) => own.length > 0 && last.ms - own[own.length - 1].ms <= MS_PER_DAY)
  return [levelOf(before), ...each.map(levelOf)]
}

function levelOf(before: readonly Indexed[]): Indexed {
  const last = before[before.length - 1]
  // A clinic reading is a level on its own (a vet-confirmed regain anchors the next finding).
  if (last.r.source === 'clinic') return last
  const prev = before.length >= 2 ? before[before.length - 2] : null
  let anchor = prev !== null && prev.r.kg < last.r.kg ? prev : last
  // A reading `last` replaced may be the nearer of the two. It only ever raises the level, and
  // only to one from the same kind of scale, so the mixed margin never joins with it.
  for (const y of last.replaced) {
    const level = y.r.kg < last.r.kg ? y : last
    if (!savedTwice(y.r, last.r) && level.r.kg > anchor.r.kg && level.r.source === anchor.r.source) anchor = level
  }
  return anchor
}

function anchorBoundary(input: WeightStoryInput, counted: readonly Indexed[]): Boundary {
  const { nowMs } = input
  let best: Boundary = { floor: -Infinity, anchors: [] }
  const take = (floor: number, t: number, notBefore: number) => {
    if (floor > best.floor) best = { floor, anchors: levelAt(counted, t, notBefore) }
  }
  for (const sd of input.standDowns ?? []) {
    const ms = Date.parse(sd)
    if (Number.isFinite(ms) && ms <= nowMs) take(ms, ms, -Infinity)
  }
  for (const p of input.plans ?? []) {
    const startMs = validPlanStart(p, nowMs)
    if (startMs === null) continue
    const end = planEndMs(p, startMs)
    if (end > nowMs) take(startMs - 1, startMs - 1, startMs - MS_PER_DAY)
    else take(end, end, startMs - MS_PER_DAY)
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

function louder(a: Raised | null, b: Raised | null): Raised | null {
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

interface Dated {
  r: WeightReading
  ms: number
}

/** Told apart from the estimates first: one is never the same weigh-in as a scale reading. */
function countedOf(readings: readonly Dated[], kind?: (r: WeightReading) => boolean): Indexed[] {
  const index = (r: Indexed['r'], replaced: Indexed['r'][]): Indexed => (
    { r, ms: Date.parse(r.occurredAt), replaced: replaced.map((y) => index(y, [])) }
  )
  return weighInsWithReplaced(
    readings.map(({ r }) => r)
      .filter((r): r is Indexed['r'] => r.source === 'clinic' || r.source === 'home_scale')
      .filter((r) => kind === undefined || kind(r)),
  ).map((w) => index(w.counts, w.replaced))
}

/**
 * The weigh-ins the DECISION reads, oldest first. An entry replaces another inside a minute only on
 * the same kind of scale: that is a number retyped. A home entry beside a vet's is a second scale,
 * and it corrects nothing: the vet's row is still in the record (CUL-3547, instance 3).
 */
function decidedOn(all: readonly Dated[]): Indexed[] {
  const vet = countedOf(all, (r) => !comparesAsHome(r))
  // One relabelled as the vet's is still the number typed beside the home one it replaced.
  return [...vet, ...countedOf(all, comparesAsHome)].sort(inOrder)
}

const inOrder = (a: Indexed, b: Indexed): number =>
  a.ms - b.ms || compareWeighIns(a.r, b.r) || a.r.kg - b.r.kg || a.r.source.localeCompare(b.r.source)

/** A loss as the rule raises it. What it SAYS is worked out once, for the one that is told. */
type Raised = Omit<WeightRow, 'says'>

/** What the rule makes of a set of readings: a warning, a request for a second weigh-in, or null. */
interface Heard {
  row: Raised | null
  /** The highest weight it was raised, or asked, from. */
  high: Indexed
  /** The newest weigh-in it rests on. */
  low: Indexed
}

/** A low end: `from` is the first weigh-in it rests on, `end` the last. */
interface Low extends Level {
  from: number
  /** `level`: a confirmed low. `last`: one weigh-in, for W2. `ask`: a home one, for the request. */
  as: 'level' | 'last' | 'ask'
}

/** The highest on each scale so far: a confirmed level, and any single reading. */
interface Highs {
  level: { vet: Level | null; home: Level | null }
  single: { vet: Level | null; home: Level | null }
}
const SCALES = ['vet', 'home'] as const

interface Hearing {
  juvenile: boolean
  /** The newest weigh-in that ended a loss as large as any heard. That one is over, so nothing from
   *  before it raises it again. A low since may still be backed by one from before: a warning that was raised and
   *  ended never leaves less than one that never was (adversarial pass 2). */
  regainMs: number
  /** Which lows to test: each scale's latest, only one resting on the very latest weigh-in (the
   *  lane that is off holds nothing), or every one since a weigh-in typed in late. */
  lows: 'each_scale' | 'latest' | { sinceMs: number }
}

/**
 * The rule over `record`, the readings it may use, oldest first.
 *
 * Every scale's own latest low is tested, against the highest level and the highest single reading
 * on each scale before it. So a reading from one scale never stands between two readings of the
 * other, and an older reading never hides a newer loss (ruling Q4 W7: no vet reading lowers a row).
 * Only the highest on each scale can matter: every line is a share of the high, so a higher high is
 * always at least as loud. "Before" is before BOTH weigh-ins a low rests on: a high between them
 * contradicts the pair.
 */
function hear(input: WeightStoryInput, record: readonly Indexed[], { juvenile, regainMs, lows }: Hearing): Heard | null {
  const boundary = anchorBoundary(input, record)
  const set = boundary.floor === -Infinity ? record : record.filter((x) => x.ms > boundary.floor)
  if (set.length === 0 || set.length + boundary.anchors.length < 2) return null
  const plan = runningPlan(input.plans ?? [], input.nowMs)?.plan ?? null
  const planned = plan !== null
  const lastK = set.length - 1

  // ── The highs: `before[k]` is the highest of everything that ends before weigh-in k ─────────
  let top: Highs = { level: { vet: null, home: null }, single: { vet: null, home: null } }
  const levels: Level[] = [] // all of them, for a planned rate, which needs their dates
  const offer = (kind: keyof Highs, reading: Indexed, end: number, vet: boolean, home: boolean) => {
    const was = top[kind]
    const kg = reading.r.kg
    const higherVet = vet && (was.vet === null || kg > was.vet.kg)
    const higherHome = home && (was.home === null || kg > was.home.kg)
    if (!higherVet && !higherHome && !planned) return
    const h: Level = { kg, reading, end, vet, home }
    if (planned && kind === 'level') levels.push(h)
    if (higherVet || higherHome) top = { ...top, [kind]: { vet: higherVet ? h : was.vet, home: higherHome ? h : was.home } }
  }
  // The boundary's anchor stands only as a confirmed HIGH level, before everything in `set`.
  for (const a of boundary.anchors) offer('level', a, -1, a.r.source === 'clinic', onHomeScale(a))
  const before: Highs[] = []
  /** The home reading before each home reading, and the latest reading on each scale. */
  const homeBefore: number[] = []
  let homeK = -1
  let vetK = -1
  for (let k = 0; k < set.length; k++) {
    const x = set[k]
    before.push(top)
    homeBefore.push(homeK)
    const isVet = x.r.source === 'clinic'
    const isHome = onHomeScale(x)
    offer('single', x, k, isVet, isHome)
    if (isVet) {
      offer('level', x, k, true, false)
      vetK = k
    }
    if (!isHome) continue
    // Two home readings in a row confirm the lower as a high level, a vet reading between or not.
    if (homeK >= 0) offer('level', set[homeK].r.kg <= x.r.kg ? set[homeK] : x, k, false, true)
    for (const y of x.replaced) {
      if (!savedTwice(x.r, y.r)) offer('level', y.r.kg <= x.r.kg ? y : x, k, false, true)
    }
    homeK = k
  }

  // ── The lows ────────────────────────────────────────────────────────────────
  const tested: Low[] = []
  // The other scale inside the same minute as the regain is not from before it.
  const isSince = (x: Indexed) => x.ms > regainMs - SAME_WEIGH_IN_MS
  const low = (as: Low['as'], reading: Indexed, from: number, end: number, vet: boolean, home: boolean) =>
    tested.push({ as, kg: reading.r.kg, reading, from, end, vet, home })
  // The higher of two weigh-ins.
  const lowOf = (older: Indexed, newer: Indexed, from: number, end: number) => {
    const level = older.r.kg <= newer.r.kg ? newer : older
    // One of the two is always a home reading at or under the level, so it stands on that scale. A
    // vet's reading is its own low on the vet's (`lowsAt`).
    low('level', level, from, end, false, true)
  }
  const lowsAt = (k: number) => {
    const x = set[k]
    if (!isSince(x)) return
    const isVet = x.r.source === 'clinic'
    const isHome = onHomeScale(x)
    // A clinic reading is a confirmed level on its own.
    if (isVet) low('level', x, k, k, true, false)
    if (isHome) homeLowsAt(k)
    // Asked about a home reading, a vet's that agrees confirms it (CUL-3542), as in the other order.
    else if (homeBefore[k] >= 0) lowOf(set[homeBefore[k]], x, homeBefore[k], k)
    // W2 asks each scale's own latest weigh-in, so a reading on the other never takes its place.
    low('last', x, k, k, isVet, isHome)
  }
  const homeLowsAt = (k: number) => {
    const x = set[k]
    if (homeBefore[k] >= 0) lowOf(set[homeBefore[k]], x, homeBefore[k], k)
    // A home reading after a vet one confirms the higher of the two. Every vet reading since the
    // home one before is asked, so one more never takes a confirmation away.
    for (let v = k - 1; v >= Math.max(0, homeBefore[k]); v--) if (set[v].r.source === 'clinic') lowOf(set[v], x, v, k)
    for (const y of x.replaced) if (!savedTwice(x.r, y.r)) lowOf(y, x, k, k)
  }
  if (typeof lows === 'object') {
    for (let k = lastK; k >= 0 && set[k].ms >= lows.sinceMs; k--) lowsAt(k)
  }
  for (const k of new Set([vetK, homeK])) {
    if (k >= 0 && (k === lastK || lows === 'each_scale' || (typeof lows === 'object' && set[k].ms < lows.sinceMs))) lowsAt(k)
  }
  // Read only when no row is raised: where the latest is itself a confirmed low, the line is the same.
  // The latest home reading, whatever a vet read since: a vet's own low asks nothing on its own.
  if (homeK >= 0 && (homeK === lastK || lows !== 'latest') && isSince(set[homeK])) low('ask', set[homeK], homeK, homeK, false, true)

  // ── The two together ────────────────────────────────────────────────────────
  let row: Raised | null = null
  let highest: Indexed | null = null
  let newest: Indexed | null = null
  const rests = (h: Level, t: Low) => {
    if (highest === null || h.kg > highest.r.kg) highest = h.reading
    if (newest === null || set[t.end].ms > newest.ms) newest = set[t.end]
  }
  const raise = (h: Level, t: Low, basis: WeightRowBasis, tier: 'soft' | 'firm', mixed: boolean, confirmed: boolean) => {
    row = louder(row, {
      tier, basis, high: point(h.reading, confirmed), low: point(t.reading, true), mixedInstruments: mixed, planned, juvenile,
    })
    rests(h, t)
  }
  for (const t of tested) {
    if (t.as === 'ask') continue
    const { level, single } = before[t.from]
    for (const scale of SCALES) {
      const mixed = !t[scale]
      const h = level[scale]
      const x = single[scale]
      if (t.as === 'level') {
        // (a) PMD-9: the highest confirmed high level before the confirmed low.
        const tier = h === null || h.kg <= t.kg ? null : tierFor(h.kg - t.kg, lines(h.kg, mixed, juvenile, plan))
        if (h !== null && tier !== null) raise(h, t, 'confirmed_levels', tier, mixed, true)
        // (c) W1's louder fix: a confirmed level ≥ 10% below a single earlier home reading raises
        // the SOFT row, and says the high was one reading. Not while a plan runs (its soft line is off).
        if (!planned && scale === 'home' && x !== null) {
          const need = WEIGHT_RULES.singleHighSoftFrac * x.kg + (mixed ? noiseBandKg(x.kg) : 0)
          if (x.kg - t.kg + EPS >= need) raise(x, t, 'single_high', 'soft', mixed, h?.reading === x.reading)
        }
      } else if (x !== null && x.kg - t.kg + EPS >= WEIGHT_RULES.noiseScaledConfirmKg) {
        // (b) W2: a difference ≥ 0.6 kg between the highest reading before the latest and the latest
        // confirms both ends; the lines still apply.
        const tier = tierFor(x.kg - t.kg, lines(x.kg, mixed, juvenile, plan))
        if (tier !== null) raise(x, t, 'noise_scaled', tier, mixed, true)
      }
    }
    // (d) W6: during a plan, losing faster than 2% a week between confirmed levels ≥ 7 days apart.
    // The cumulative line is (a) and (b) above, through `lines`: the plan's start level is the
    // highest confirmed level after the floor, and the firm line is its target (else 10%).
    for (const h of planned && t.as === 'level' ? levels : []) {
      const days = (t.reading.ms - h.reading.ms) / MS_PER_DAY
      if (h.end >= t.from || days < WEIGHT_RULES.plannedRateMinDays || h.kg <= t.kg) continue
      if ((h.kg - t.kg) / h.kg / (days / 7) > WEIGHT_RULES.plannedRatePerWeek + EPS) {
        raise(h, t, 'planned_rate', 'firm', !((h.vet && t.vet) || (h.home && t.home)), true)
      }
    }
  }
  if (row === null) {
    // A confirmed level, then one reading below it past the line (CUL-1390 W5's plain row).
    for (const t of tested) {
      if (t.as !== 'ask') continue
      const highs = SCALES.flatMap((scale) => {
        const h = before[t.from].level[scale]
        return h === null ? [] : [{ h, past: clearsSoft(h.kg - t.kg, lines(h.kg, !t[scale], juvenile, plan)) }]
      })
      if (!highs.some((x) => x.past)) continue
      // It is answered against the high it NAMES, the highest reading on either scale: a second
      // weigh-in still well under that does not show there is no loss.
      for (const { h } of highs) rests(h, t)
      for (const scale of SCALES) {
        const x = before[t.from].single[scale]
        if (x !== null) rests(x, t)
      }
    }
  }
  return highest === null || newest === null ? null : { row, high: highest, low: newest }
}

/**
 * Something the app said about a loss that nothing has answered: a warning (`row`), or a request
 * for a second weigh-in (`row` null). CUL-3478, widened to requests and to every later weigh-in by
 * the PM's ruling of 2026-12-30 (CUL-3547, CUL-3542).
 */
interface Finding {
  /** Just before the oldest reading the rule read when it spoke: it keeps them all, so the row
   *  says what it said the day before they turned a year old. */
  fromMs: number
  openedAtMs: number
  row: Raised | null
  /** The highest weight it was raised or asked from. */
  high: Indexed
  /** The last weigh-in that still read low. Only one after it can answer, and it is the one said. */
  low: Indexed
  /** A loss before this one that had ended when it opened (`Hearing`). */
  regainMs: number
  /** The young lines applied when it opened. They keep applying to it: a birthday answers nothing. */
  young: boolean
}

/** Just before a weigh-in, the entries it replaced included: they can be what confirms it. */
const justBefore = (x: Indexed): number => Math.min(x.ms, ...x.replaced.map((y) => y.ms)) - 1

/**
 * Whether a weight is still past the soft line below the finding's high. The two-scale margin is
 * left out: a reading 5% down on another scale may not prove the loss, and it never shows there is
 * none.
 */
function stillLow(f: Finding, kg: number): boolean {
  const past = (juvenile: boolean) => clearsSoft(f.high.r.kg - kg, lines(f.high.r.kg, false, juvenile, null))
  return past(false) || (f.young && past(true))
}

/**
 * The weigh-in that answers a finding, or null. The PM's list, and nothing else (2026-12-30):
 *   • a warning: the weight regained, a confirmed level back at its high. One vet reading, or two
 *     home readings with nothing between; never a single home reading, nor one relabelled as the
 *     vet's, since a label may not lower a row (Q4 W7);
 *   • a request: a second weigh-in that shows no loss (`stillLow`), on either scale.
 * Either is a weigh-in after the low one: the other scale inside the same minute is the same one.
 * A stand-down and a plan's start or end are the other two, and are read off `anchorBoundary`.
 */
function answerTo(f: Finding, record: readonly Indexed[]): Indexed | null {
  let k = record.length
  while (k > 0 && record[k - 1].ms - f.low.ms >= SAME_WEIGH_IN_MS) k--
  let back: Indexed | null = null
  for (; k < record.length; k++) {
    const x = record[k]
    if (f.row === null) {
      if (!stillLow(f, x.r.kg)) return x
    } else if (x.r.kg + EPS < f.high.r.kg) {
      back = null
    } else if (!onHomeScale(x) || back !== null) {
      return back ?? x
    } else {
      back = x
    }
  }
  return null
}

/** The newest weigh-in that still reads low: the one said, and the one an answer has to follow. */
function newestLow(f: Finding, record: readonly Indexed[]): Indexed {
  for (let k = record.length - 1; k >= 0 && record[k].ms > f.low.ms; k--) if (stillLow(f, record[k].r.kg)) return record[k]
  return f.low
}

const TIER_RANK = { soft: 1, firm: 2 } as const

/**
 * What the rule hears over `seen` that the record has not already answered, as a new finding. Typed
 * in late, a loss can have its answer in the record; it is over, and what is left is heard without
 * it, so an old loss never hides a new one. Each is answered against its own high: getting back to a
 * lower one ends nothing.
 */
function unanswered(at: WeightStoryInput, seen: readonly Indexed[], record: readonly Indexed[], hearing: Omit<Hearing, 'regainMs'>): Finding | null {
  let regainMs = -Infinity
  for (;;) {
    const heard = hear(at, seen, { ...hearing, regainMs })
    if (heard === null) return null
    const next: Finding = { ...heard, fromMs: justBefore(seen[0]), openedAtMs: at.nowMs, regainMs, young: hearing.juvenile }
    const answer = answerTo(next, record)
    if (answer === null) return next
    if (next.row === null || answer.ms <= regainMs) return null
    regainMs = answer.ms
  }
}

/** Whether `a` says all that `b` does and only a later or higher answer ends it, so `b` can go. It
 *  keeps a history typed newest first from opening one finding for every weight in it. */
function standsFor(a: Finding, b: Finding): boolean {
  return a.row !== null && a.fromMs <= b.fromMs && a.high.r.kg >= b.high.r.kg && a.low.ms >= b.low.ms && (a.young || !b.young) &&
    (b.row === null || TIER_RANK[a.row.tier] >= TIER_RANK[b.row.tier])
}

/**
 * What the app has said about a loss and nobody has answered, at `nowMs`.
 *
 * Nothing stores what was said. It is worked out: the record is replayed one weigh-in at a time, in
 * the order they were TYPED IN, and the rule is asked after each, on what was in the record then.
 * It is asked once more on the day the adult lines take over (they count a fall of exactly 5% that
 * the young ones do not) and at `nowMs`. The record is the one that stands now, so a weight since
 * corrected or deleted was never there. An old weight typed in today, already past the window, never
 * opens a finding: no one was warned about it. (Dated inside one already open, it is read with it.)
 *
 * A weight leaving the window is such a moment only beside a stand-down or a plan, whose level is the
 * lower of two readings and can rise when one goes. Otherwise `hear` lets no older reading hide a
 * newer loss, so losing one can add nothing.
 *
 * Where the record cannot say, this errs loud: it also counts what the rule would have said before
 * the lane was on for the account, or over the record as corrected since.
 *
 * A finding stays through every weigh-in that is not its answer (`answerTo`), and its tier only
 * rises. A regain and a second fall is a new loss, measured from the weight regained.
 */
function openFindings(input: WeightStoryInput, all: readonly Indexed[]): Finding[] {
  const { nowMs } = input
  const steps: { atMs: number; x: Indexed | null }[] = all.map((x) => {
    // A copy or a correction typed later does not move when the weigh-in first reached the record.
    const typed = [x, ...x.replaced].map((y) => Date.parse(y.r.createdAt ?? y.r.occurredAt)).filter(Number.isFinite)
    return { x, atMs: Math.min(nowMs, Math.max(x.ms, typed.length > 0 ? Math.min(...typed) : x.ms)) }
  })
  const grownAt = grownAtMs(input.dateOfBirth)
  if (grownAt !== null && grownAt < nowMs) steps.push({ atMs: grownAt, x: null })
  if ((input.standDowns ?? []).length + (input.plans ?? []).length > 0) {
    for (const x of all) {
      const gone = x.ms + WEIGHT_RULES.windowDays * MS_PER_DAY
      if (gone < nowMs) steps.push({ atMs: gone, x: null })
    }
  }
  // Stable, so weigh-ins typed at one moment arrive in the order they were taken.
  steps.sort((a, b) => a.atMs - b.atMs)
  steps.push({ atMs: nowMs, x: null })

  const record: Indexed[] = []
  const after = (ms: number): Indexed[] => {
    let k = record.length
    while (k > 0 && record[k - 1].ms > ms) k--
    return record.slice(k)
  }
  let open: Finding[] = []
  // A regain typed in with the fall after it, both long ago: that fall is read from the regain.
  let regains: { atMs: number; fromMs: number }[] = []

  for (const { atMs: t, x } of steps) {
    if (x !== null) {
      let k = record.length
      while (k > 0 && inOrder(record[k - 1], x) > 0) k--
      record.splice(k, 0, x)
    }
    const at = { ...input, nowMs: t }
    const juvenile = isJuvenile(input.dateOfBirth, t)
    regains = regains.filter((r) => r.atMs === t)
    const latest = record[record.length - 1]
    // Typed in late, a weigh-in can be the high of a loss the record already held the low of, or
    // the low of one a later reading only partly made up.
    const lows: Hearing['lows'] = x !== null && x !== latest ? { sinceMs: x.ms } : 'each_scale'

    let still: Finding[] = []
    for (const f of open) {
      const seen = after(f.fromMs)
      if (anchorBoundary(at, seen).floor >= f.openedAtMs) continue
      const answer = answerTo(f, record)
      if (answer !== null) {
        if (f.row !== null) regains.push({ atMs: t, fromMs: justBefore(answer) })
        continue
      }
      let { row, high, low } = f
      for (const young of f.young && !juvenile ? [false, true] : [juvenile]) {
        const heard = hear(at, seen, { juvenile: young, regainMs: f.regainMs, lows })
        if (heard === null) continue
        // A request's high may be one reading; a warning's is what it was raised from.
        if (heard.row !== null && row === null) high = heard.high
        else if ((heard.row !== null || row === null) && heard.high.r.kg > high.r.kg) high = heard.high
        if (heard.row !== null && (row === null || TIER_RANK[heard.row.tier] >= TIER_RANK[row.tier])) row = heard.row
        if (heard.low.ms > low.ms) low = heard.low
      }
      const next = { ...f, row, high, low }
      next.low = newestLow(next, record)
      still.push(next)
    }

    for (const fromMs of [t - WEIGHT_RULES.windowDays * MS_PER_DAY, ...regains.map((r) => r.fromMs)]) {
      const seen = after(fromMs)
      const next = unanswered(at, seen, record, { juvenile, lows })
      if (next === null) continue
      const loudest = still.reduce<Raised | null>((a, f) => louder(a, f.row), null)
      // One already open says it, when it reads at least as far back: a high typed in late can be
      // older than all it holds, and on another scale.
      const covered = still.some((f) => f.fromMs <= next.fromMs)
      if (covered && !(next.row !== null && louder(loudest, next.row) === next.row)) continue
      next.low = newestLow(next, record)
      still = [...still.filter((f) => !standsFor(next, f)), next]
    }
    open = still
  }
  return open
}

interface Told {
  story: WeightStory
  count: number
}

/** The story over the window, or as far back as the finding it tells: the loudest one open. */
function told(input: WeightStoryInput): Told {
  const { nowMs } = input
  const windowStart = nowMs - WEIGHT_RULES.windowDays * MS_PER_DAY
  const all = input.readings
    .map((r) => ({ r, ms: Date.parse(r.occurredAt) }))
    .filter(({ r, ms }) => isFiniteKg(r.kg) && Number.isFinite(ms) && ms <= nowMs + WEIGHT_RULES.futureSlackMs)
    // Canonical order, so the answer never depends on the order the read chose: the value and the
    // source decide only between entries nothing else tells apart.
    .sort((a, b) => compareWeighIns(a.r, b.r) || a.r.kg - b.r.kg || a.r.source.localeCompare(b.r.source))
  const decided = decidedOn(all)
  const open = input.keepRaised === false ? heardOnce(input, decided, windowStart) : openFindings(input, decided)
  // Oldest first, and a tie stays with it: the row the owner was shown.
  const tell = [...open].sort((a, b) => a.fromMs - b.fromMs).reduce<Finding | null>((a, b) => {
    if (a === null) return b
    if (b.row === null) return a
    return a.row === null || louder(a.row, b.row) === b.row ? b : a
  }, null)

  const start = Math.min(windowStart, tell?.fromMs ?? windowStart)
  const windowDays = Math.max(WEIGHT_RULES.windowDays, Math.ceil((nowMs - start) / MS_PER_DAY))
  const inRange = all.filter(({ ms }) => ms > start)
  const notCounted = inRange.filter(({ r }) => r.source === 'estimate').map(({ r }) => r)
  const counted = countedOf(inRange)
  const base = storyOver(counted, notCounted, windowDays)
  if (tell === null) return { story: base, count: counted.length }

  // What is said: the last weigh-in that read low, and the highest before it the decision may use
  // (after any stand-down or finished plan). Never a newer weight that is back near the high.
  const range = decided.filter((x) => x.ms > start)
  const { floor, anchors } = anchorBoundary(input, range)
  const set = range.filter((x) => x.ms > floor)
  let top: { x: Indexed; confirmed: boolean } | null = null
  // The anchor is a level, never one reading.
  for (const x of anchors) if (top === null || x.r.kg > top.x.r.kg) top = { x, confirmed: true }
  for (const x of set) {
    if (x === tell.low) break
    if (top === null || x.r.kg > top.x.r.kg) top = { x, confirmed: supported(x, set) }
  }
  // A reading typed in since can lower the level at a stand-down: then the one it spoke from.
  if (top === null || top.x.r.kg <= tell.low.r.kg) top = { x: tell.high, confirmed: tell.row?.high.confirmed ?? supported(tell.high, range) }
  const says = { latest: point(tell.low, supported(tell.low, range)), highBefore: point(top.x, top.confirmed) }
  if (tell.row !== null) {
    const state = tell.row.tier === 'firm' ? 'drop_firm' : 'drop_confirmed'
    const mixedInstruments = says.latest.source !== says.highBefore.source
    return { story: { ...base, state, row: { ...tell.row, mixedInstruments, says } }, count: counted.length }
  }
  const nearHigh = top.x.r.kg - WEIGHT_RULES.agreeBandShare * noiseBandKg(top.x.r.kg) - EPS
  const loneLow = open.length === 1 && range[range.length - 1] === tell.low && range.slice(0, -1).every((x) => x.r.kg >= nearHigh)
  return { story: { ...base, state: 'drop_unconfirmed', unconfirmed: { says, loneLow } }, count: counted.length }
}

/** With the lane off nothing was said to anyone, so nothing is held: the rule over the window, now. */
function heardOnce(input: WeightStoryInput, all: readonly Indexed[], windowStart: number): Finding[] {
  const seen = all.filter((x) => x.ms > windowStart)
  const juvenile = isJuvenile(input.dateOfBirth, input.nowMs)
  const heard = hear(input, seen, { juvenile, regainMs: -Infinity, lows: 'latest' })
  return heard === null ? [] : [
    { ...heard, fromMs: windowStart, openedAtMs: input.nowMs, regainMs: -Infinity, young: juvenile },
  ]
}

/**
 * The sentence's "one reading" flag, on EITHER end (§5.2): a clinic reading stands alone; a home
 * reading is supported when a neighbouring home reading agrees with it (within half the band). The
 * DECISION never reads this flag; it reads confirmed levels.
 */
function supported(x: Indexed, within: readonly Indexed[]): boolean {
  if (x.r.source === 'clinic') return true
  const k = within.indexOf(x)
  const agrees = (y: Indexed | undefined) =>
    y !== undefined &&
    y.r.source === 'home_scale' &&
    Math.abs(x.ms - y.ms) <= WEIGHT_RULES.agreeMaxDays * MS_PER_DAY &&
    Math.abs(x.r.kg - y.r.kg) <= WEIGHT_RULES.agreeBandShare * noiseBandKg(Math.max(x.r.kg, y.r.kg)) + EPS
  return agrees(within[k - 1]) || agrees(within[k + 1]) || x.replaced.some((y) => !savedTwice(x.r, y.r) && agrees(y))
}

/** The descriptive story: what the readings are, before anything the app has said about a loss. */
function storyOver(counted: readonly Indexed[], notCounted: WeightReading[], windowDays: number): WeightStory {
  if (counted.length === 0) return { state: 'none', latest: null, highBefore: null, row: null, notCounted, windowDays }

  const last = counted[counted.length - 1]
  const latest = point(last, supported(last, counted))
  if (counted.length === 1) return { state: 'one_reading', latest, highBefore: null, row: null, notCounted, windowDays }

  // The sentence: the latest, and the HIGHEST reading before it (never the earliest, attack 10b;
  // never the latest itself, attack 2). The earlier reading wins a tie of values.
  let hb = counted[0]
  for (let k = 1; k < counted.length - 1; k++) if (counted[k].r.kg > hb.r.kg) hb = counted[k]
  const highBefore = point(hb, supported(hb, counted))

  const diff = highBefore.kg - latest.kg
  if (diff <= EPS) return { state: 'level_or_up', latest, highBefore, row: null, notCounted, windowDays }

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
