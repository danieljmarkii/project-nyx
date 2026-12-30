// Vet Report (Build Step 9) — pure snapshot → canonical HTML render layer.
//
// This is the report's analog of generate-signal/phrasing.ts's OUTPUT stage, but
// with NO LLM: a PURE module (no I/O, no DB, no network) that turns the immutable
// ReportSnapshot (built by report.ts, PR 1) into the one canonical HTML artifact a
// vet reads. It productionizes the two design mocks — docs/vet-report-mock-v3.html
// (the calm diet-trial dog) and docs/vet-report-mock-cat.html (the safety-led cat) —
// as ONE data-driven function: the same renderer emits the calm layout when
// snapshot.safetyFlags is empty and the safety-led layout (safety band above the
// fold) when it is not. Nothing here decides clinical content; it only lays out
// already-true structured facts. See docs/nyx-vet-report-requirements.md ("the
// spec"): §3 (the IA / 60s scan path), §4 (must-carry sections), §5 (honesty rules),
// §5.8 (no load-bearing colour / B&W-print), §12 PR 2.
//
// THE HONESTY INVARIANTS ARE ENFORCED AT THE RENDER LAYER TOO (report.ts bakes them
// into the data; render.ts must not reintroduce them):
//   §5.3  Absence ≠ wellness — the safety band renders ONLY when a flag is present;
//         an EMPTY safetyFlags array renders NOTHING (never a fabricated "all clear").
//   §5.5  Frequency over severity — the symptom read is frequency. The owner-entered
//         severity rating is NOT rendered anywhere in this report (PM round-3 feedback:
//         it was an unused column of blanks that added noise); it stays captured in-app
//         and on the event, but never reaches the artifact, so it is never averaged.
//   §5.8  No load-bearing colour — every datum is carried by a NUMBER, a BAR HEIGHT,
//         a LABEL, or POSITION; the only fills are grayscale, and every fill/swatch
//         carries `print-color-adjust:exact` so it survives a default clinic printer.
//   §5.9  Present-only for blood / foreign / mucus — these render ONLY from the
//         snapshot's present-incident arrays. When those arrays are empty the render
//         is a de-weighted LIMITATION note ("not seen … this is NOT a clearance"),
//         NEVER a "0 of N" (which would fold the enum's `unsure` into a safe zero).
//   §5.10 Assessed denominators — the vomit phenotype mix renders over the ASSESSED
//         (completed) set; completed / uncertain / failed / pending stay distinct and
//         are disclosed, never collapsed into the denominator.
//   §4/B-117 A regimen with adherenceState==='not_tracked' renders "adherence not
//         tracked", NEVER "compliant"/"given" — a zero-dose drug is not a taken drug.
//   §4/B-040 Free-fed intake renders the VERBATIM string "Intake not directly
//         observed"; absence of a logged meal is never rendered as "didn't eat".
//   §4/B-010 A non-witnessed event renders as a time RANGE or estimate, never a false
//         precise point.
//
// PRIVACY (spec §8): this file emits ZERO third-party subresources — no CDN font
// link, no remote image, no external stylesheet — so the token-served page makes no
// third-party request that could leak the share token in a `Referer`. The serif
// display face degrades to the local Georgia/serif stack; self-hosted Newsreader is
// wired in on the share-path PR (rls-privacy-reviewer gate), not baked in here. The
// `Referrer-Policy: no-referrer` meta is included now (harmless, forward-compatible).
// The QR / verify-URL footer furniture from the mocks belongs to the share path
// (there is no token yet at PR 2), so the footer here carries the wordmark +
// pet + range + section label only — no placeholder URL.

import type {
  MixRecord,
  MixRow,
  MixShare,
  ReportSnapshot,
  SafetyFlag,
  SymptomAggregate,
  VomitContentCategory,
  StoolCharacteristics,
  StoolPeriodCounts,
  StoolShortcutSplit,
  WeightSection,
  WeightChangeEnd,
  WeightChangeView,
  DietSummary,
  MedicationAdherence,
  UnlinkedMedicationGroup,
  MedicationHistoryEntry,
  CorrelationSummary,
  EstablishedCorrelation,
  ConcurrentChange,
  SymptomLogEntry,
  IntakeLogEntry,
  ConfounderExposure,
  ScopeInfo,
  Signalment,
  AtAGlance,
  RecordEdge,
  IncidentPhoto,
  SymptomLogPhenotype,
  ProteinSetView,
  NoticedBlock,
  NoticedWordCount,
  ProteinSource,
  WeightFlagReading,
} from './report.ts'
import { floorRefusedLast } from '../generate-signal/detection.ts'
import { kgToLbsNum } from '../../../lib/weightUnits.ts'
import { WEIGHT_RULES } from '../../../lib/weightStory.ts'
// The ONE intake predicate (CUL-497) — a value import, because both surfaces on this page
// have to reach the same verdict about the same ratings.
import { proteinGapsOf, summariseIntake, type ProteinGap } from './report.ts'
// The ONE change predicate (R-14): the chart's marker set, the marker legend's gate and
// "Reading the trend"'s count all switch on it, so they cannot disagree about how many
// changes overlap the window.
import { drawsStopMark, isWindowChange } from './report.ts'
// The symptom chart's week floor and the late-log line's threshold (CUL-1995, CUL-2001): value
// imports, so the chart, the half trend and the copy read the number the snapshot was built on.
import { LATE_LOG_MIN_HOURS, SYMPTOM_WEEK_MIN_LOGGED_DAYS, unloggedTailFloor, type SafetyCheck, type ThinWeek } from './report.ts'
import { NOTICED_STRIP_DAYS } from './noticed.ts'
// §5.5's standing contamination fact, shared with the trial block. Imported from the
// adapter rather than re-declared: the render must not hold its own idea of what a
// contamination finding is.
import type { ContaminationFact, TrialBlock, TrialMaskingTail, TrialMedicationOverlap } from './trial.ts'
// Same list formatter the owner-facing contaminant copy uses — one spelling of
// "chicken, salmon and beef" across the product (B-351 slice 5).
import { proteinList } from '../../../lib/trialProtein.ts'
// The off-diet chart's per-week floor mirrors the trial coverage floor (CUL-1779) — the same
// question ("is this record dense enough to read an absence of off-diet food?"), one constant.
import { CHALLENGE_WINDOW_DAYS, COVERAGE_FLOOR, offDietBreakOnRecord, refusalDocumentedOn } from '../../../lib/dietTrial.ts'
import { dateTimeFormat } from '../../../lib/utils.ts'
import { MASK_TAIL_DAYS } from '../../../lib/maskingSpans.ts'
import { adHocRecordStartOf, withRecordOverlaps, type AdHocRecordStart } from './medicationFacts.ts'
import { CHANNEL_KEY, CONSULT_NOUN, DOCUMENTS_NOUN, type ContactSource, type VetContactRow } from './vetContacts.ts'

// ── HTML escaping — EVERY interpolated data string flows through here ────────────
// The snapshot carries owner-entered free text (pet name, food labels, notes, drug
// names). Unescaped, a `<` breaks the markup and a token-served page becomes an XSS
// sink. `h()` escapes text nodes AND attribute values (quotes included).
export function h(v: string | number | null | undefined): string {
  if (v === null || v === undefined) return ''
  return String(v)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/** A tabular-figures numeric span (cosmetic alignment only; the value is the datum). */
function num(v: string | number): string {
  return `<span class="num">${h(v)}</span>`
}

/**
 * The ONE uniform provenance badge for any AI-derived datum (R2-4 disclaimer consolidation). It
 * replaces the ~per-flag "This is an AI read of an owner photo — owner-reviewable and not confirmed"
 * sentences that the first real artifact repeated ~23 times; a single, scannable "AI read ·
 * unconfirmed" chip carries the same provenance without the prose. Data-qualifiers that change a
 * datum's clinical MEANING (e.g. "a photo cannot exclude bleeding") are NOT hedges and are kept.
 */
function aiBadge(): string {
  return `<span class="aibadge">AI read &middot; unconfirmed</span>`
}

// ── Date / time formatting (deterministic; formats GIVEN instants, no Date.now) ──
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** Parse a 'YYYY-MM-DD' day key into calendar parts (no tz shift — it is already a local day). */
function dayParts(dayKey: string): { y: number; m: number; d: number } | null {
  const mm = /^(\d{4})-(\d{2})-(\d{2})/.exec(dayKey)
  if (!mm) return null
  const m = Number(mm[2])
  const d = Number(mm[3])
  // Bounds-check so an out-of-range month/day degrades to the raw-string fallback (via the
  // callers' `h(dayKey)`) rather than interpolating `MONTHS[12] === undefined` verbatim into
  // a document a vet reads (code-reviewer).
  if (m < 1 || m > 12 || d < 1 || d > 31) return null
  return { y: Number(mm[1]), m, d }
}

/** 'YYYY-MM-DD' → "Mon D" (no year). */
export function fmtDay(dayKey: string | null): string {
  if (!dayKey) return '—'
  const p = dayParts(dayKey)
  return p ? `${MONTHS[p.m - 1]} ${p.d}` : h(dayKey)
}

/** 'YYYY-MM-DD' → "Mon D, YYYY". */
export function fmtDayYear(dayKey: string | null): string {
  if (!dayKey) return '—'
  const p = dayParts(dayKey)
  return p ? `${MONTHS[p.m - 1]} ${p.d}, ${p.y}` : h(dayKey)
}

/**
 * "doses on record since Jul 1, 2026" for an ad-hoc drug whose record reaches before its window
 * (CUL-2440). Record-scoped, so the year is stamped (C-19). When the date is the medication
 * history read's own floor it says so: dosing may predate it (C-37).
 */
function recordSinceBit(rec: AdHocRecordStart, brief = false): string {
  const floor = brief
    ? ', the earliest day this report reads'
    : ', the earliest day this report&rsquo;s medication history reads, so dosing may have begun earlier'
  return `doses on record since ${h(fmtDayYear(rec.firstDoseDay))}${rec.atHistoryFloor ? floor : ''}`
}

/** Doses the trial's oral-route detector read as given inside a food (CUL-2440). */
function vehicleDosesOf(snap: ReportSnapshot): number {
  return snap.trial?.oralRoute.filter((o) => o.trigger === 'food_vehicle').length ?? 0
}

/**
 * CUL-2525 — appendix B's vehicle row quotes page 1's two counts over the trial days, so the
 * row's window-wide feedings cannot read as page 1's population, or the reverse. Empty when
 * the trial block counts no dose given in food.
 */
function trialVehicleSplit(snap: ReportSnapshot): string {
  const t = snap.trial
  if (!t) return ''
  const on = onListDosesOf(snap)
  const noFood = t.oralRoute.filter((o) => o.trigger === 'food_vehicle' && o.noFoodRecorded).length
  const off = vehicleDosesOf(snap) - noFood
  if (on + off + noFood === 0) return ''
  const doses = (n: number): string => `${num(n)} dose${n === 1 ? '' : 's'}`
  const parts = [
    ...(on > 0 ? [`${doses(on)} given inside a food on the allowed list`] : []),
    ...(off > 0 ? [`${doses(off)} given in a food off the list or not identified`] : []),
    ...(noFood > 0 ? [`${doses(noFood)} logged as given in food with no food recorded`] : []),
  ]
  // COLD READ, 22cae53: the row's feedings and page 1's doses read as two unexplained numbers (20
  // beside 18 + 1), and a chicken-treat vehicle dosed after the trial read as an in-trial exposure. The
  // row says its own span first, so the difference is visibly a window, not a disagreement.
  const scope = trialCountScope(t)
  return ` This row counts the whole report window, ${h(fmtSpanFromTo(snap.scope.startDate, snap.scope.endDate))}; ${scope} (to ${h(
    fmtDayYear(t.rangeEndDate),
  )}), page&nbsp;1 counts ${parts.join(' and ')}.`
}

/** CUL-2525 — doses the same detector read as given inside a food ON the allowed list. */
function onListDosesOf(snap: ReportSnapshot): number {
  return snap.trial?.oralRouteOnList?.length ?? 0
}

/**
 * CUL-2525 — the doses given inside an ALLOWED food, page 1's words for them. Not an exposure
 * (the pill hidden in the prescribed diet), and still stated: a page silent about it read as
 * "no dose went in food" beside an appendix B that counted twenty dosed feedings. The same
 * `doseRouteOf` decision feeds this and the oral-route sentence, so the two partition the doses
 * given in food in the trial days (C-4), and appendix B's split quotes both counts.
 */
function onListDosesSentence(t: NonNullable<ReportSnapshot['trial']>, tz: string | null): string | null {
  const on = t.oralRouteOnList ?? []
  if (on.length === 0) return null
  // The owner's local day (C-10), never the UTC slice of the instant.
  const days = on.map((o) => localDayKeyOf(o.occurredAt, tz)).sort()
  const byFood = new Map<string, number>()
  for (const o of on) byFood.set(o.vehicleLabel, (byFood.get(o.vehicleLabel) ?? 0) + 1)
  const foods = [...byFood.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([label, n]) => `${h(label)} &times;&nbsp;${num(n)}`)
    .join('; ')
  const drugs = [...new Set(on.map((o) => o.drugLabel ?? 'a medication'))].map((d) => h(d)).join(', ')
  const span = days[0] === days[days.length - 1] ? `on ${h(fmtDayYear(days[0]))}` : h(fmtSpanFromTo(days[0], days[days.length - 1]))
  // NO CLAIM ABOUT THE VEHICLE'S PROTEIN (adversarial pass 1, QUIET). The first cut closed on "a
  // food on the list carries no protein the trial excludes": false beside a permitted jerky whose
  // label lists chicken, a trial diet whose label does, or a diet nobody read. Being on the list is
  // what keeps a dose out of the count; whether the list is clean is the contamination fact's
  // question, so where a vehicle is named there the sentence points at it, and otherwise says
  // nothing about protein at all.
  const flagged = [...byFood.keys()].filter((label) => t.contamination.some((c) => c.food.label === label))
  const flaggedBit =
    flagged.length > 0
      ? ` <b>${flagged.map((l) => h(l)).join(', ')} ${flagged.length === 1 ? 'is' : 'are'} named above as listing a protein beyond the trial&rsquo;s</b>, so the doses given in ${
          flagged.length === 1 ? 'it' : 'them'
        } went in with that protein.`
      : ''
  // COLD READ, 22cae53 (QUIET): on Nyx both vehicles were foods whose ingredient panel was never
  // captured, and the sentence said "on the list" with nothing beside it, so "on the list" read as
  // "clean". The same test as the trial block's own "panel read for N of M" line (`panelComplete`);
  // a vehicle with no matching entry is unread, the louder reading.
  const unread = [...byFood.keys()].filter(
    (label) => !flagged.includes(label) && t.permittedFoods.find((f) => f.label === label)?.panelComplete !== true,
  )
  const unreadBit =
    unread.length > 0
      ? ` <b>The ingredient panel${unread.length === 1 ? '' : 's'} of ${unread.map((l) => h(l)).join(' and ')} ${unread.length === 1 ? 'was' : 'were'} never captured</b>, so this record cannot say what else the doses given in ${
          unread.length === 1 ? 'it' : 'them'
        } went in with.`
      : ''
  return `<b>${num(on.length)} dose${on.length === 1 ? '' : 's'} by mouth</b> ${
    on.length === 1 ? 'was' : 'were'
  } logged as given inside a food on the allowed list (${foods}), ${span} (${drugs}). Being on the list, ${on.length === 1 ? 'it is' : 'they are'} not counted as ${
    on.length === 1 ? 'an exposure' : 'exposures'
  }.${flaggedBit}${unreadBit}`
}

/**
 * The partial doses behind a course's count (CUL-2440): every section that counts a course's
 * doses says how many were partial, or a vet reads the bare count as full dosing. The window's
 * count is exact for the whole course only when every dose on record falls inside the window;
 * otherwise the figure is scoped to the window, never stretched over the course.
 */
function partialOf(
  m: Pick<MedicationAdherence, 'partialDoses' | 'windowDosesLogged' | 'lifetimeDosesLogged' | 'lifetimePartialDoses'>,
): {
  n: number
  wholeCourse: boolean
} | null {
  // CUL-2480 instance 3: the whole record's partial count, where the snapshot carries it. Without
  // it, a course whose partial doses all fell outside the window printed no partial count at all.
  if (m.lifetimePartialDoses !== undefined) {
    return m.lifetimePartialDoses > 0 ? { n: m.lifetimePartialDoses, wholeCourse: true } : null
  }
  if (!m.partialDoses) return null
  return { n: m.partialDoses, wholeCourse: m.windowDosesLogged >= m.lifetimeDosesLogged }
}

/** 'YYYY-MM-DD' → "Mon YYYY" — month + year, for the lifetime-coverage note (§4.4). */
function fmtMonthYear(dayKey: string | null): string {
  if (!dayKey) return '—'
  const p = dayParts(dayKey)
  return p ? `${MONTHS[p.m - 1]} ${p.y}` : h(dayKey)
}

/** Inclusive window "Mon D – Mon D, YYYY" (single year) or full both-years form. */
export function fmtRange(start: string, end: string): string {
  const s = dayParts(start)
  const e = dayParts(end)
  if (!s || !e) return `${h(start)} – ${h(end)}`
  if (s.y === e.y) return `${MONTHS[s.m - 1]} ${s.d} – ${MONTHS[e.m - 1]} ${e.d}, ${e.y}`
  return `${MONTHS[s.m - 1]} ${s.d}, ${s.y} – ${MONTHS[e.m - 1]} ${e.d}, ${e.y}`
}

/**
 * B-613 — an ISO instant → the owner-local "Mon D", gaining ", YYYY" when it falls in a
 * DIFFERENT year from the report's window.
 *
 * CUL-69's rule, applied where it now bites: a year-less date is safe only while its range
 * is bounded, and the out-of-window guards are the two places on this page whose date is
 * BY DEFINITION outside the window — bounded only by the event pull, which reaches up to
 * 400 days before the window start for a trial. "Most recent: loose stool, May 28" beside
 * a range box reading "Jun 1 – Jun 30, 2026" is read as this May; on a stale-active trial
 * it can be last May, and the whole point of the sentence is how recent that event was.
 *
 * ⚠️ SAFE HERE BECAUSE EACH CALLER'S SENTENCE CARRIES EXACTLY ONE DATE. CUL-69's other
 * half is that a CONDITIONAL year is worse than none once two dates share a sentence — the
 * bare one inherits the stamped one's year and reads as the wrong side of it. Both call
 * sites below are single-date clauses. A future caller that pairs this with another date
 * must decide the year once for the pair, not once per date.
 */
function fmtLocalDayScoped(iso: string, tz: string | null, windowEndDayKey: string): string {
  const ms = Date.parse(iso)
  if (Number.isNaN(ms)) return fmtLocalDay(iso, tz)
  const windowYear = dayParts(windowEndDayKey)?.y ?? null
  let year: number | null = null
  if (tz) {
    try {
      year = Number(
        dateTimeFormat('en-US', { timeZone: tz, year: 'numeric' }).format(new Date(ms)),
      )
    } catch {
      /* invalid IANA zone → UTC fallback below */
    }
  }
  if (year === null || Number.isNaN(year)) year = new Date(ms).getUTCFullYear()
  const day = fmtLocalDay(iso, tz)
  return windowYear !== null && year === windowYear ? day : `${day}, ${year}`
}

/** An ISO instant → the owner-local "Mon D" (falls back to UTC slice on a bad tz). */
export function fmtLocalDay(iso: string, tz: string | null): string {
  const ms = Date.parse(iso)
  if (Number.isNaN(ms)) return h(iso)
  if (tz) {
    try {
      const parts = dateTimeFormat('en-US', {
        timeZone: tz,
        month: 'short',
        day: 'numeric',
      }).formatToParts(new Date(ms))
      const mo = parts.find((p) => p.type === 'month')?.value ?? ''
      const da = parts.find((p) => p.type === 'day')?.value ?? ''
      return `${mo} ${da}`
    } catch {
      /* invalid IANA zone → UTC fallback */
    }
  }
  return fmtDay(new Date(ms).toISOString().slice(0, 10))
}

/**
 * CUL-2391 — whether `tz` is a zone this report can print in. Null and a name `Intl` rejects both
 * fall back to UTC, and every surface that falls back says so: an unlabelled UTC minute reads as
 * local, so a 09:00 New York meal printed as "13:00" and a refusing cat's last meal read hours off.
 */
export function zoneUsable(tz: string | null): boolean {
  if (!tz) return false
  try {
    dateTimeFormat('en-GB', { timeZone: tz })
    return true
  } catch {
    return false
  }
}

/** " (UTC)" when `tz` is not usable (CUL-2391), else ''. The one marker both renderers use. */
export function utcMarker(tz: string | null): string {
  return zoneUsable(tz) ? '' : ' (UTC)'
}

/**
 * An ISO instant → owner-local "HH:MM" 24h. With no usable zone it prints UTC AND SAYS SO
 * ("13:00 (UTC)", CUL-2391): the fallback used to be silent.
 */
export function fmtLocalTime(iso: string, tz: string | null): string {
  const ms = Date.parse(iso)
  if (Number.isNaN(ms)) return '—'
  if (tz) {
    try {
      return dateTimeFormat('en-GB', {
        timeZone: tz,
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      }).format(new Date(ms))
    } catch {
      /* invalid IANA zone → UTC fallback */
    }
  }
  return `${new Date(ms).toISOString().slice(11, 16)} (UTC)`
}

/**
 * B-213 — a whole-hour gap rendered as the clinically-natural unit: hours below the feline
 * 72 h window (so a vet can place the pet in the ≥48–72 h band), days above it. Deterministic,
 * no rounding surprises (input is already whole hours from report.ts). A whole-day value drops
 * the ".0" so "about 3 days" reads cleanly (a "3.0" alongside "about" is self-contradictory —
 * cold-read nit).
 */
function humanizeGap(hours: number): string {
  if (hours < 72) return `${num(hours)}&nbsp;h`
  const days = hours / 24
  const oneDp = days.toFixed(1)
  const d = days >= 30 ? String(Math.round(days)) : oneDp.endsWith('.0') ? oneDp.slice(0, -2) : oneDp
  return `${num(d)}&nbsp;days`
}

// ── Display-label maps ───────────────────────────────────────────────────────────

/** Owner-recorded intake, as a clinical label for the meal appendix (B-213). */
export function intakeLabel(rating: string): string {
  switch (rating) {
    case 'all':
      return 'Ate it all'
    case 'most':
      return 'Ate most'
    case 'some':
      return 'Ate some'
    case 'picked':
      return 'Picked at it'
    case 'refused':
      return 'Refused'
    default:
      return rating.replace(/_/g, ' ')
  }
}

export function symptomLabel(type: string): string {
  switch (type) {
    case 'vomit':
      return 'Vomiting'
    case 'diarrhea':
      return 'Loose stool'
    case 'itch':
      return 'Itching'
    case 'scratch':
      return 'Scratching'
    case 'skin_reaction':
      return 'Skin reaction'
    case 'lethargy':
      return 'Lethargy'
    // Cough + sneeze (W1-PR-3b session 2, CUL-676). The `default` below would have
    // humanized these to "cough" / "sneeze" — safe, but wrong in register: every other
    // entry here is the CLINICAL noun a vet scans for, and this label is what the §3.5
    // frequency table, the chronicity safety flag and the trend chart's aria all read.
    // Discovered by the guards/symptomLists.test.ts scan, not by review (#730).
    case 'cough':
      return 'Coughing'
    case 'sneeze':
      return 'Sneezing'
    case 'stool_normal':
      return 'Stool (normal)'
    case 'meal':
      return 'Meal'
    default:
      return type.replace(/_/g, ' ')
  }
}

function speciesLabel(species: string): string {
  if (species === 'dog') return 'Canine'
  if (species === 'cat') return 'Feline'
  return species.charAt(0).toUpperCase() + species.slice(1)
}

/** "dogs" / "cats" — how the time-to-flare evidence is actually stated (dog TTF90
 *  14d, cat TTF90 7d). `speciesLabel` gives the signalment register (Canine /
 *  Feline), which reads wrong inside a prose sentence. */
function speciesPlural(species: string): string {
  if (species === 'dog') return 'dogs'
  if (species === 'cat') return 'cats'
  return `${species}s`
}

function contentsLabel(cat: VomitContentCategory): string {
  switch (cat) {
    case 'food':
      return 'Undigested / partly-digested food'
    case 'bile':
      return 'Bile'
    case 'hairball':
      return 'Hairball'
    case 'foam_liquid':
      return 'Foam / liquid'
    case 'grass':
      return 'Grass / plant'
    case 'unsure':
      return 'Not classified'
  }
}

/** Fixed render order for the phenotype mix (deterministic segment order). */
const CONTENTS_ORDER: VomitContentCategory[] = ['food', 'bile', 'foam_liquid', 'hairball', 'grass', 'unsure']

/**
 * Bristol Stool Scale plain-language labels (§3.4). Vets think in Bristol, but the report shows
 * "Type N — <plain words>" so both the vet AND an owner relaying the page can read it (never the
 * bare number). Keyed by the stool_consistency enum (migration 034); 'unsure' is filtered upstream.
 */
const BRISTOL_LABEL: Record<string, string> = {
  type_1_hard_lumps: 'Type 1 — separate hard lumps',
  type_2_lumpy: 'Type 2 — lumpy, sausage-shaped',
  type_3_cracked: 'Type 3 — sausage with cracked surface',
  type_4_smooth_soft: 'Type 4 — smooth, soft',
  type_5_soft_blobs: 'Type 5 — soft blobs, clear edges',
  type_6_mushy: 'Type 6 — mushy, ragged edges',
  type_7_watery: 'Type 7 — watery, no solid pieces',
}

/** stool_colour enum → plain label. black_tarry / grey_pale / red_streaked are the clinically loud ones. */
const STOOL_COLOUR_LABEL: Record<string, string> = {
  brown: 'brown',
  dark_brown: 'dark brown',
  yellow: 'yellow',
  green: 'green',
  black_tarry: 'black / tarry',
  grey_pale: 'pale / clay-coloured',
  red_streaked: 'red-streaked',
}

/**
 * vomit_colour enum (migration 013) → plain label, lowercased for mid-sentence use.
 *
 * `black_coffee_ground` RENDERS AS "black", AND THE SECOND WORD IS THE POINT (Dr. Chen, cold read).
 * This first shipped as "black / coffee-ground" on the reasoning that naming it in full errs toward
 * escalation, which is the permitted direction. The cold read rejected it, and the argument is
 * better than mine: "coffee-ground" is not a colour word in veterinary usage, it is THE descriptor
 * for digested blood — and the caveat eight centimetres to the right uses the identical term while
 * asserting "Not seen in the legible photos". A clinician takes both in one pass and gets a
 * contradiction, resolving it as either blood the detector missed or two fields that cannot be
 * trusted. Both are worse than the bare colour. The authoritative blood field stays the sole route
 * to that finding (clinical-guardrails Pattern 9 — never a second, weaker one), and the app's own
 * owner-facing chip has said "Black" all along.
 */
const VOMIT_COLOUR_LABEL: Record<string, string> = {
  clear: 'clear',
  white: 'white',
  yellow: 'yellow',
  green: 'green',
  brown: 'brown',
  tan: 'tan',
  pink_red: 'pink / red',
  dark_red: 'dark red',
  black_coffee_ground: 'black',
  mixed: 'mixed',
}

/** A grayscale ramp for proportion-bar segments — NEVER colour (§5.8). Cycles if >6. */
// A calm mid-to-light grayscale ramp for the phenotype proportion bar + its key swatches. The
// dominant segment used to render near-black (#1a1c22), which read as a heavy "chart" slab on the
// first artifact (PM #1); a muted mid-gray start keeps the segments distinguishable without the
// black shout. No colour carries data (§5.8) — the key's swatch + label + count is the datum.
const GRAY_RAMP = ['#585c64', '#74777f', '#8f929a', '#a9acb2', '#c2c4c9', '#d8d9dd']

// ── Small SVG builders (all non-colour) ──────────────────────────────────────────

/**
 * Y-axis maximum for the weekly bar charts, forced to an EVEN number. The mid gridline is drawn
 * at the geometric midpoint of the plot, whose value is exactly `yMax / 2`; on an ODD max that
 * midpoint is an `x.5` value, and labelling it `round(x.5)` printed the `2.5` gridline as `3`, so
 * a bar of 3 topped visibly ABOVE its own labelled line (B-498). Keeping the max even makes
 * `yMax / 2` a whole number that sits exactly on the line it labels. The floor of 2 keeps a
 * one-episode week off a single-gridline axis.
 */
function evenAxisMax(values: number[]): number {
  const raw = Math.max(2, ...values)
  return raw % 2 === 0 ? raw : raw + 1
}

/**
 * The symptom-frequency bar chart (§3.5, the hero) — non-colour, B&W-safe. Bars are
 * dark; a ZERO week renders as a short "nub" at the baseline with a `0` label (a
 * visible zero, never a blank). Dashed vertical intervention markers (§3.5) are drawn
 * at the bucket where a diet/drug/supplement/free-fed change started, and a DOTTED,
 * flat-headed vertical where one stopped (R-14, CUL-291), so the reader cannot miss
 * that "something changed here" — the full enumeration lives in the `Reading the
 * trend` note below the chart (GP-0).
 *
 * The stop is what a clinician actually asks the chart. A steroid coming off as the
 * flares fall is the strongest argument the record holds for a diet working, and it
 * was undrawable: `endInWindow` reached the prose and nothing else. That reading must
 * be DRAWABLE and must never be WRITTEN — no sentence on this page attributes the
 * fall to the withdrawal, and none is added here.
 */
/**
 * The marker's face — the kind plus its transition, short enough to sit beside its date inside
 * the plot. Two words, because one is ambiguous on the one chart whose question is "diet or
 * drug, starting or stopping?".
 *
 * `diet_allowed` reads `diet added` / `diet removed` rather than `diet start` / `diet stop`: a
 * treat entering the trial's allowed set on Jun 8 did not start the diet, and a face that said
 * so would contradict the diet block eight lines down.
 */
/**
 * The legend's two marks, DRAWN rather than described (cold read: a 60-second scan should not have
 * to translate "a dotted vertical with a flat head" into a glyph it then hunts for). The words stay
 * beside them — a swatch alone is no use to a reader whose images failed — but the reader can now
 * compare the two shapes side by side, which is the whole question the change turns on.
 *
 * Inline, self-contained, no shared defs: this file ships one document with no subresources (§8).
 */
const MARK_KEY_START =
  '<svg viewBox="0 0 12 13" width="12" height="13" aria-hidden="true" style="vertical-align:-2px"><line x1="6" y1="1" x2="6" y2="12" stroke="currentColor" stroke-width="1" stroke-dasharray="3 3"/></svg>'
const MARK_KEY_STOP =
  '<svg viewBox="0 0 12 13" width="12" height="13" aria-hidden="true" style="vertical-align:-2px"><line x1="6" y1="1.5" x2="6" y2="12" stroke="currentColor" stroke-width="1" stroke-dasharray="6 3"/><line x1="1.5" y1="1.5" x2="10.5" y2="1.5" stroke="currentColor" stroke-width="2.25"/></svg>'

const MARKER_FACE: Record<ConcurrentChange['kind'], { start: string; stop: string }> = {
  diet_trial: { start: 'diet start', stop: 'diet stop' },
  medication: { start: 'med start', stop: 'med stop' },
  supplement: { start: 'supplement start', stop: 'supplement stop' },
  free_fed: { start: 'free-fed start', stop: 'free-fed stop' },
  // NOT "diet added": the cold read parsed that as a second diet being introduced, or the trial
  // diet being changed — a materially different clinical fact, and on the real artifact the added
  // item was a chicken-bearing treat, i.e. the thing invalidating the elimination. "Permitted" is
  // the word §7's own allowed list already teaches the reader two inches below.
  diet_allowed: { start: 'permitted', stop: 'permit ended' },
  // CUL-2512: "new food", never "diet change" — the record shows a first logged feeding, not that
  // the diet was switched. No stop: a food is not a course.
  new_food: { start: 'new food', stop: 'new food' },
}

/**
 * CUL-2512 — every change the window's three change surfaces list (chart markers, the marker
 * legend, "Reading the trend"): the builder's interventions plus the foods first logged in this
 * window. One accessor, so the three cannot disagree about whether a new food is a change.
 */
export function windowChangesOf(snap: ReportSnapshot): ConcurrentChange[] {
  return [...snap.concurrentChanges, ...(snap.windowNewFoods ?? [])]
}

/**
 * Approximate rendered width of a `.ann` label — 10px, weight 600, the report's sans stack.
 *
 * An SVG emitter cannot measure text, so the layout below needs a model. It is deliberately a
 * slight OVER-estimate (a wide-ish average advance plus a pad): erring high spends a little
 * headroom and erring low prints one label through another, which is what this exists to stop.
 * Digits and the middot are narrower than letters, so a date-heavy label has margin in hand.
 */
function annWidth(plain: string): number {
  return plain.length * 5.6 + 3
}

/**
 * Place one marker label in the chart's single 10px headroom row, left to right.
 *
 * Tries each candidate text in order (the full label, then whatever shortened forms the caller
 * offers) on each side of the mark, taking the first that clears both the previous label's right
 * edge and the plot's own bounds. Returns null when nothing fits — the caller then draws the mark
 * with no label, which is legible because the legend directly above enumerates every mark with
 * its kind and exact date in the same left-to-right order.
 *
 * Side preference is LEFT first: a label hanging left of its mark cannot be mistaken for the next
 * mark's, while one hanging right reaches toward it.
 */
function placeAnnotation(
  mx: number,
  nextMx: number | null,
  prevRight: number,
  candidates: { html: string; plain: string }[],
  L: number,
  R: number,
): { x: number; anchor: 'start' | 'end'; html: string; right: number } | null {
  const GAP = 5
  // A label may not reach past the NEXT mark: beyond it, it starts labelling someone else's rule,
  // and it also eats the room that mark needs. Without this the greedy pass spent the whole row
  // on the earliest labels and dropped the last one — on the clean fixture that was the
  // mid-trial permit, which is the most decision-relevant mark on the page.
  const ceiling = nextMx === null ? R : Math.min(R, nextMx - GAP)
  for (const cand of candidates) {
    const w = annWidth(cand.plain)
    const endLeft = mx - 3 - w
    if (endLeft >= Math.max(L, prevRight + GAP)) {
      return { x: mx - 3, anchor: 'end', html: cand.html, right: mx - 3 }
    }
    const startLeft = mx + 3
    if (startLeft >= prevRight + GAP && startLeft + w <= ceiling) {
      return { x: startLeft, anchor: 'start', html: cand.html, right: startLeft + w }
    }
  }
  return null
}

function symptomChart(sym: SymptomAggregate, markers: ConcurrentChange[], windowEndDate: string): string {
  const buckets = sym.weeklyBuckets
  const loggedByBucket = sym.loggedDaysByBucket
  const n = Math.max(1, buckets.length)
  const L = 40
  const R = 628
  const BASE = 116
  const TOP = 28
  const plotW = R - L
  const slot = plotW / n
  const barW = Math.max(10, Math.min(30, slot * 0.5))
  const yMax = evenAxisMax(buckets)
  const centerX = (i: number): number => L + (i + 0.5) * slot
  const yFor = (count: number): number => BASE - (count / yMax) * (BASE - TOP)
  // A week may print `0` only when it was logged on enough days for an absence to be read
  // (CUL-1995). Two logged days of seven used to draw the same `0` as a fully logged quiet week,
  // and on the demo record that `0` was the pre-trial baseline a vet read as "no vomiting before
  // the diet". One predicate for the bars, the label band, the alt text and the key.
  const weekRead = (i: number): boolean => (loggedByBucket[i] ?? 0) >= SYMPTOM_WEEK_MIN_LOGGED_DAYS

  const parts: string[] = []
  // Gridlines + baseline axis + Y ticks (max / mid / 0).
  parts.push(`<line class="grid" x1="${L}" y1="${TOP}" x2="${R}" y2="${TOP}"/>`)
  parts.push(`<line class="grid" x1="${L}" y1="${(TOP + BASE) / 2}" x2="${R}" y2="${(TOP + BASE) / 2}"/>`)
  parts.push(`<line class="axis" x1="${L}" y1="${BASE}" x2="${R}" y2="${BASE}"/>`)
  parts.push(`<text class="yl num" x="30" y="${TOP + 3}" text-anchor="end">${yMax}</text>`)
  parts.push(`<text class="yl num" x="30" y="${(TOP + BASE) / 2 + 3}" text-anchor="end">${yMax / 2}</text>`)
  parts.push(`<text class="yl num" x="30" y="${BASE + 3}" text-anchor="end">0</text>`)

  // Intervention markers (verticals + a short date at the top of each). The date carries a small
  // "start"/"stop" prefix and NO ▲ glyph — on the first real artifact the triangle read as a data
  // spike/peak on the chart itself (R2-6); a rule + a labelled "start ·" is unambiguously a
  // divider, and the legend above the panels spells out what it marks.
  //
  // A STOP IS ITS OWN GLYPH (R-14, CUL-291). The legend promised the week something "started" and
  // delivered exactly that, so a steroid coming off as the flares fell — the strongest argument
  // the record holds for a diet working — was drawn by nothing, while "Reading the trend" counted
  // it as a change. The two surfaces disagreed on the page. A stop is a LONG-DASHED rule with a
  // heavy flat head: two independent non-colour channels, because §5.8's bar is a photocopy and a
  // dash pattern is the first thing a photocopy loses. The first cut used a fine dotted rule and
  // an 8px head, and the cold read's 1-bit fax simulation lost the rule entirely while the start's
  // dashes survived — so the head, not the rhythm, is the primary discriminator and is sized like
  // one. It is a flat cap, never a triangle.
  //
  // The mark is WEEK-GRANULAR — drawn at the centre of the 7-day bucket the transition falls in —
  // so the legend promises the WEEK, not the day (B-496). Several transitions of one direction in
  // one week share a vertical: surface the COUNT rather than silently drop the second (the old
  // de-dup discarded it from the chart entirely). Every date is still enumerated in the legend
  // above and in the "Reading the trend" note below.
  const startsByBucket = new Map<number, ConcurrentChange[]>()
  const stopsByBucket = new Map<number, ConcurrentChange[]>()
  const inPlot = (i: number | null): i is number => i !== null && i >= 0 && i < n
  const addTo = (map: Map<number, ConcurrentChange[]>, i: number, m: ConcurrentChange): void => {
    const group = map.get(i) ?? []
    group.push(m)
    map.set(i, group)
  }
  for (const m of markers) {
    // The SAME predicate "Reading the trend" counts on and the legend gates on, so the chart can
    // never draw a different set of changes than the sentence beside it claims (C-4).
    if (!isWindowChange(m)) continue
    // A mark's label prints its date, so a transition with no date cannot be drawn — an
    // invariant of `buildConcurrentChanges` (a bucket is only assigned where a date parsed),
    // restated here because the marker list is also built by hand in tests.
    if (inPlot(m.bucketIndex) && m.startDate !== null) addTo(startsByBucket, m.bucketIndex, m)
    // `drawsStopMark`, NOT `endInWindow`: an ad-hoc course's end is the last dose the record
    // carries, which an owner who simply stopped logging produces too. A glyph cannot hedge, so
    // an undeclared end draws nothing and keeps its honest "last dose logged" in the prose.
    if (inPlot(m.endBucketIndex) && drawsStopMark(m)) addTo(stopsByBucket, m.endBucketIndex, m)
  }
  // The y of a bucket's count label baseline — the band the marker line must NOT cross (CUL-993
  // A.3). The white halo on the label is kept as a belt, but the R-11 cold read zoomed the
  // printed chart and the dashes still ran through the "3" on the marked week, so the line is
  // drawn in two segments with the label's band left open. Mirrors the bar loop's placement.
  const labelBaseline = (i: number): number => {
    const c = buckets[i]
    if (c > 0) return yFor(c) - 6
    return weekRead(i) ? BASE - 7 : BASE - 13
  }
  /**
   * The y below which a rule at `x` is over this bucket's BAR rather than over paper — or null
   * when it never is, because the bucket has no bar or the rule sits beside it.
   *
   * The x test is the half this needs and the first cut did not have. `PAIR_STEP` is sized from
   * the stop's head, but `barW` SHRINKS as the window lengthens (`slot * 0.5`), so above ~14
   * buckets — a 99-day window, and the default `since_visit` scope has no upper bound — a paired
   * rule sits outside the bar while its y still says "below the bar top". Deciding the ink on y
   * alone then drew the whole rule body WHITE ON WHITE: measured at 151 days, 154 of 182 marker
   * pixels invisible, leaving a floating head and two nibs. That is round 1's occluded stub
   * reproduced in the opposite ink, and worse, because the head survives to point at nothing.
   *
   * `BAR_RX` is the bar's corner radius: within that of an edge the bar's top surface curves
   * away, so the boundary drops by the full radius rather than by the exact chord. Conservative
   * in the safe direction — the rule stays INK slightly longer than it must, over paper.
   */
  const BAR_RX = 4
  const overBarBelow = (i: number, x: number): number | null => {
    if (buckets[i] <= 0) return null
    const barX = centerX(i) - barW / 2
    if (x <= barX || x >= barX + barW) return null
    const edgeGap = Math.min(x - barX, barX + barW - x)
    return yFor(buckets[i]) + (edgeGap >= BAR_RX ? 0 : BAR_RX)
  }
  const MARK_TOP = 18
  // How far a start and a stop sharing one week step apart. Small against the narrowest slot the
  // axis ever draws, so the pair still reads as one week rather than two — but wider than the
  // stop's head is half-wide, or the head reaches across to the start's rule and the pair reads
  // as one bracketed glyph rather than two marks (measured on the completed fixture: at a 4px
  // step the 14px head came within 1px of the start rule).
  const CAP_HALF = 7
  const PAIR_STEP = CAP_HALF + 3
  // The head sits AT the stem's top, with no clearance. A first cut pushed it `CAP_CLEARANCE`
  // below, guessing that a bar tucked under a count digit would read as an underline on the
  // number — and the cold read measured what that actually produced on the max-height bar: the
  // stem poked up THROUGH the head, rendering a white "+" instead of the legend's ⊤, with a
  // detached fleck of bar stranded above it. Same mark, two glyphs on one chart. A guess about a
  // rendering lost to a measurement of it.
  const CAP_INSET = 0
  const CAP_CLEARANCE = 6
  /** A marker's own date — the start's for a start rule, the stop's for a stop rule. */
  const dateOf = (c: ConcurrentChange, dir: 'start' | 'stop'): string =>
    (dir === 'start' ? c.startDate : c.endInWindow) ?? ''
  /** The earliest date in a group, for ordering two rules that share a week. */
  const earliest = (group: ConcurrentChange[], dir: 'start' | 'stop'): string =>
    group.reduce((min, c) => (min === '' || dateOf(c, dir) < min ? dateOf(c, dir) : min), '')
  /**
   * One bucket's label clause for one direction, as the markup AND the plain text it measures to
   * (the layout below needs a width, and an entity is one glyph, not seven characters).
   *
   * A shared week lists EVERY date (CUL-982 item 4): "2 starts · Jul 26" labelled the bucket with
   * the earliest start's date, and read as both starting on Jul 26 when the second was Aug 1 — a
   * number that labels a bucket spoken as a record fact (C-3). Past three DATES the label says
   * the count and the week, which does not masquerade as a date; the legend above the chart
   * carries every date regardless.
   *
   * THE COUNT RIDES WHENEVER IT EXCEEDS THE DATES. Four stops on three distinct days rendered
   * "stops · May 16, May 17, May 18" — three dates for four marks, which is CUL-982's own defect
   * reproduced on the new lane (R-14 adversarial finding 3). Where the two differ, the count is
   * stated; where they agree, it would be noise.
   *
   * The face names the KIND (cold read round 2): two bare "start ·" labels were visually
   * identical on the one chart whose question is "diet or drug?", and the kind lived only in
   * the legend paragraph above the section. The legend still carries the name and the date.
   */
  const clauseFor = (group: ConcurrentChange[], dir: 'start' | 'stop'): { html: string; plain: string } => {
    const dated = [...group].sort((a, b) => (dateOf(a, dir) < dateOf(b, dir) ? -1 : 1))
    const days = [...new Set(dated.map((c) => dateOf(c, dir)))].map((d) => fmtDay(d))
    const n1 = dated.length === 1
    const body = days.length <= 3 ? days.join(', ') : ''
    const head = n1
      ? MARKER_FACE[dated[0].kind][dir]
      : `${dated.length > days.length || days.length === 1 ? `${dated.length} ` : ''}${dir}s`
    const plain = body === '' ? `${dated.length} ${dir}s this week` : `${head} · ${body}`
    return { html: h(plain).replace(' · ', ' &middot; '), plain }
  }
  /**
   * One vertical rule, split around the count label's band AND at the bar's top edge.
   *
   * The ink inverts over the bar. Markers used to be emitted before the bars and `--bar` is
   * near-black, so on any tall column the rule was painted over and only the few pixels of
   * headroom above the bar survived — the cold read measured a ~3px stub and could not find the
   * prednisolone stop at all, on the one chart this whole change exists for. It is worst exactly
   * where it matters most: a trial's intervention starts in the week with the most events,
   * because that is why the trial was started. Paper-on-ink over the bar costs no colour (§5.8) —
   * white against black is what a photocopy preserves best of anything on the page.
   */
  const rule = (x: number, dir: 'start' | 'stop', ly: number, barTop: number | null, bucketIndex: number): void => {
    const cls = dir === 'start' ? 'mark' : 'markend'
    const xs = x.toFixed(1)
    const seg = (y1: number, y2: number): void => {
      if (y2 <= y1) return
      const cut = barTop === null ? y2 : Math.min(Math.max(barTop, y1), y2)
      if (cut > y1) markerParts.push(`<line class="${cls}" x1="${xs}" y1="${y1.toFixed(1)}" x2="${xs}" y2="${cut.toFixed(1)}"/>`)
      if (y2 > cut) markerParts.push(`<line class="${cls} on" x1="${xs}" y1="${cut.toFixed(1)}" x2="${xs}" y2="${y2.toFixed(1)}"/>`)
    }
    const bandTop = ly - 11
    const bandBottom = ly + 3
    const topDrawn = bandTop > MARK_TOP
    if (topDrawn) seg(MARK_TOP, bandTop)
    seg(bandBottom, BASE)
    if (dir === 'stop') {
      // The head sits at the top of the rule. On the tallest bar in the window the label's band
      // swallows the upper segment — there is no room above a peak-week count — so it drops
      // below the band by `CAP_CLEARANCE`, clear of the label's 3px white halo (CUL-993 A.3): a
      // horizontal bar tucked right under a digit reads as an underline on the number.
      const capY = topDrawn ? MARK_TOP : bandBottom + CAP_INSET
      // The head is HORIZONTAL, so unlike the stem it can straddle the bar's edge — and on the
      // max-height bar it did, putting ~1px of a white head over white paper and turning a
      // symmetric ⊤ into a left-pointing notch. It is clipped at the edges and each piece takes
      // the ink of the ground it is actually over.
      const inverted = barTop !== null && capY >= barTop
      const barX = centerX(bucketIndex) - barW / 2
      const capFrom = x - CAP_HALF
      const capTo = x + CAP_HALF
      const cap = (from: number, to: number, on: boolean): void => {
        if (to - from < 0.1) return
        markerParts.push(
          `<line class="markcap${on ? ' on' : ''}" x1="${from.toFixed(1)}" y1="${capY.toFixed(1)}" x2="${to.toFixed(1)}" y2="${capY.toFixed(1)}"/>`,
        )
      }
      if (!inverted) {
        cap(capFrom, capTo, false)
      } else {
        cap(capFrom, Math.max(capFrom, barX), false)
        cap(Math.max(capFrom, barX), Math.min(capTo, barX + barW), true)
        cap(Math.min(capTo, barX + barW), capTo, false)
      }
    }
  }
  // Emitted AFTER the bars (see `rule`), so they are collected rather than pushed.
  const markerParts: string[] = []
  const markedBuckets = [...new Set([...startsByBucket.keys(), ...stopsByBucket.keys()])].sort((a, b) => a - b)
  // The label row is ONE line of 10px type in the plot's headroom, and R-14 roughly doubles how
  // many buckets can carry a label while adding a two-clause joined form. On the real clean
  // fixture two marks three days apart landed in adjacent buckets and their labels overprinted
  // into "med start · Jundiet added · Jun 8" — garbled text on a clinical figure, which costs the
  // whole page its credibility. So the row is LAID OUT rather than placed: left to right, each
  // label taking the side that clears its neighbour, degrading to the bare dates and then to
  // nothing rather than overlapping. A dropped label is not a dropped fact — the legend directly
  // above names every mark's kind and its exact date. NOT "in the same order", which an earlier
  // draft of this comment claimed: a change marked at BOTH ends is ONE legend entry carrying two
  // dates, so three marks can sit under two entries and a reader counting to the third finds
  // nothing there. What the drop is paid for with is the legend's COVERAGE, not its position
  // (C-38 — a comment writing a cheque the code does not cash, caught inside this fix).
  let prevRight = L
  for (const bucketIndex of markedBuckets) {
    const starts = startsByBucket.get(bucketIndex) ?? []
    const stops = stopsByBucket.get(bucketIndex) ?? []
    const mx = centerX(bucketIndex)
    const ly = labelBaseline(bucketIndex)

    // Both directions in one week step apart IN DATE ORDER, so the rules never place a stop left
    // of a start that happened after it — the labels beside them carry the exact dates, and a
    // position that contradicts them would be a false claim for free. The step is ordering only:
    // it asserts no day, and the legend's week promise is unchanged.
    const startsFirst = starts.length === 0 || stops.length === 0 || earliest(starts, 'start') <= earliest(stops, 'stop')
    // Each rule resolves its OWN ink boundary: the two of a pair sit at different x and can
    // straddle the bar's edge, so one may be over ink where the other is over paper.
    const at = (x: number, dir: 'start' | 'stop'): void => rule(x, dir, ly, overBarBelow(bucketIndex, x), bucketIndex)
    if (starts.length > 0 && stops.length > 0) {
      at(mx + (startsFirst ? -PAIR_STEP : PAIR_STEP), 'start')
      at(mx + (startsFirst ? PAIR_STEP : -PAIR_STEP), 'stop')
    } else if (starts.length > 0) {
      at(mx, 'start')
    } else {
      at(mx, 'stop')
    }
    // The clauses read in the SAME order the rules are drawn, so the first clause always belongs
    // to the left-hand rule. Assembled starts-first unconditionally, a week where a course ended
    // before another began printed "med start · May 20; med stop · May 16" over a stop drawn on
    // the left — inverting the only reading channel that survives a photocopy (adversarial
    // finding 2, and a branch no fixture exercised).
    const startClause = starts.length > 0 ? clauseFor(starts, 'start') : null
    const stopClause = stops.length > 0 ? clauseFor(stops, 'stop') : null
    const ordered = (startsFirst ? [startClause, stopClause] : [stopClause, startClause]).filter(
      (c): c is { html: string; plain: string } => c !== null,
    )
    const full = { html: ordered.map((c) => c.html).join('; '), plain: ordered.map((c) => c.plain).join('; ') }
    // The bare dates, as the one step of degradation before the label is dropped: the glyph still
    // says start-or-stop and the legend still says which intervention.
    const dates = [
      ...new Set(
        (startsFirst ? [...starts.map((c) => dateOf(c, 'start')), ...stops.map((c) => dateOf(c, 'stop'))] : [...stops.map((c) => dateOf(c, 'stop')), ...starts.map((c) => dateOf(c, 'start'))]).map(
          (d) => fmtDay(d),
        ),
      ),
    ].join(', ')
    const short = { html: h(dates), plain: dates }
    const nextIndex = markedBuckets[markedBuckets.indexOf(bucketIndex) + 1]
    const placed = placeAnnotation(mx, nextIndex === undefined ? null : centerX(nextIndex), prevRight, [full, short], L, R)
    if (placed === null) continue
    prevRight = placed.right
    markerParts.push(`<text class="ann" x="${placed.x.toFixed(1)}" y="11" text-anchor="${placed.anchor}">${placed.html}</text>`)
  }
  // X-axis: week-start date labels (PM) via the shared helper the protein chart also uses, so the
  // two weekly charts align on identical dates. Replaces the month-only ticks (R2-6) with per-week
  // orientation ("May 11, May 18 …"); the exact window bounds stay in the range box + caption.
  parts.push(weekAxisLabels(sym.bucketStartDates, L, slot, n, BASE))
  // Under each date, the days that week had a log, of the days it spans — the off-diet chart's
  // per-column denominator (CUL-1779), so a `0` and a `–` always carry their coverage (CUL-1995).
  // Every other week past 14, matching the dates drawn above them.
  const stride = weekAxisStride(n)
  for (let i = 0; i < n; i += stride) {
    parts.push(
      `<text class="xl dc num" x="${centerX(i).toFixed(1)}" y="${BASE + 28}" text-anchor="middle">${loggedByBucket[i] ?? 0}/${sym.bucketDays[i] ?? 7} d</text>`,
    )
  }

  // Bars + count labels.
  //
  // A ZERO BAR AND AN UNOBSERVED WEEK ARE NOT THE SAME FACT (B-532, cold-read blocking). Both
  // used to draw the identical flat nub with a `0` printed on it, so "the owner logged this week
  // and nothing happened" and "nobody logged anything" were one glyph. The cold read hit the
  // second reading where it costs most: on a trial the owner stopped logging a week early, the
  // final `0` nub is the visual terminus of a descending curve and reads as *resolved* — with no
  // delta-caveat firing, because seven unlogged days out of twenty-eight clear that threshold
  // comfortably. Absence of a log is never evidence a symptom did not occur, and the chart is
  // what a 60-second scan actually takes.
  //
  // So an unobserved week gets no bar and no number: a hollow marker and a dash, which cannot be
  // read as a measured zero. It stays a distinct SHAPE rather than a colour, because §5.8 says
  // this page has to survive a black-and-white print.
  const unobserved: number[] = []
  for (let i = 0; i < n; i++) {
    const c = buckets[i]
    const cx = centerX(i)
    const x = cx - barW / 2
    const observed = weekRead(i)
    if (c > 0) {
      const y = yFor(c)
      const height = BASE - y
      parts.push(`<rect class="bar" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${height.toFixed(1)}" rx="4"/>`)
      parts.push(`<text class="cap num" x="${cx.toFixed(1)}" y="${(y - 6).toFixed(1)}" text-anchor="middle">${c}</text>`)
    } else if (observed) {
      parts.push(`<rect class="nub" x="${x.toFixed(1)}" y="${BASE - 3}" width="${barW.toFixed(1)}" height="3" rx="1.5"/>`)
      parts.push(`<text class="z num" x="${cx.toFixed(1)}" y="${BASE - 7}" text-anchor="middle">0</text>`)
    } else {
      unobserved.push(i)
      parts.push(
        `<rect class="nolog" x="${x.toFixed(1)}" y="${(BASE - 9).toFixed(1)}" width="${barW.toFixed(1)}" height="9" rx="2"/>`,
      )
      parts.push(`<text class="z num" x="${cx.toFixed(1)}" y="${BASE - 13}" text-anchor="middle">&ndash;</text>`)
    }
  }
  // THE MARKERS GO ON LAST. They used to be emitted before the bars, and `--bar` is near-black:
  // every rule crossing a column was simply painted out, which is why the stop this change exists
  // to show could not be found on the one fixture that carries it. `rule` inverts the ink over
  // the bar; the paint order is what lets it.
  parts.push(...markerParts)

  // The marker is only legible where the sheet defines it, and only emitted when one was drawn.
  if (unobserved.length > 0) {
    parts.push(
      `<text class="ann" x="${R}" y="${BASE + 40}" text-anchor="end">&ndash; under ${SYMPTOM_WEEK_MIN_LOGGED_DAYS} days logged that week: not read as a week without entries</text>`,
    )
  }

  // The alt text has to draw the same distinction the bars now do.
  const ariaBuckets = buckets
    .map((c, i) =>
      c > 0 || weekRead(i) ? String(c) : `not read (${loggedByBucket[i] ?? 0} of ${sym.bucketDays[i] ?? 7} days logged)`,
    )
    .join(', ')
  const aria = `${symptomLabel(sym.type)} entries per week: ${ariaBuckets}. Window ends ${h(fmtDay(windowEndDate))}.`
  return `<svg viewBox="0 0 648 162" role="img" aria-label="${h(aria)}">${parts.join('')}</svg>`
}

/**
 * Week-start x-axis labels shared by the symptom + protein charts, so both weekly charts line up
 * on the same dates (PM: "work the week-over-week labels — May 11, May 18 — into the vomit chart").
 * A light tick at each week edge + the week-start date centred under the bar. Every week when there
 * are ≤14; every other above that, so a long window never crowds the axis (never a silent drop —
 * the range box + caption still carry the exact bounds).
 */
/** Every other week past 14 — shared so the off-diet chart's day counts sit under exactly the dates drawn. */
function weekAxisStride(n: number): number {
  return n > 14 ? 2 : 1
}

function weekAxisLabels(bucketStartDates: string[], L: number, slot: number, n: number, BASE: number): string {
  const stride = weekAxisStride(n)
  const parts: string[] = []
  for (let i = 0; i < n; i++) {
    if (i % stride !== 0) continue
    const p = dayParts(bucketStartDates[i] ?? '')
    if (!p) continue
    const xEdge = L + i * slot
    const xMid = L + (i + 0.5) * slot
    parts.push(`<line class="mtick" x1="${xEdge.toFixed(1)}" y1="${BASE}" x2="${xEdge.toFixed(1)}" y2="${BASE + 4}"/>`)
    parts.push(`<text class="xl" x="${xMid.toFixed(1)}" y="${BASE + 15}" text-anchor="middle">${MONTHS[p.m - 1]} ${p.d}</text>`)
  }
  return parts.join('')
}

// ── Protein-over-time stacked bar (#9) ─────────────────────────────────────────────
// The report is otherwise grayscale (§5.8). This one chart introduces a MUTED palette to separate
// up to ~8 proteins — but colour is NEVER load-bearing: every segment ALSO carries a distinct SVG
// texture AND a legend count, so it reads identically in a B&W photocopy (the mock's greyscale
// proof validated this). Largest protein sits on the baseline; a no-recorded-protein band caps it.
const PROTEIN_COLORS = ['#d69a3f', '#6f92c9', '#4c9c8d', '#c67f9a', '#9184bf', '#7f8894', '#b17f63', '#89a25c']
const UNKNOWN_COLOR = '#d3d5d9'

/** A tile-clean, print-visible texture over a muted fill — one per protein index (cycles at 8). */
function proteinPattern(id: string, color: string, texIndex: number): string {
  const ink = 'rgba(20,24,34,.34)'
  let tex = ''
  switch (texIndex % 8) {
    // B-444 — case 0 carries a texture too. The caption promises the chart "reads in
    // black & white", and §5.8 requires every datum be carried by a shape/texture, not
    // colour. A solid case-0 made the LARGEST protein band a flat fill that a photocopy
    // or fax could not tell apart from the solid "no recorded protein" band (`ptc-u`) —
    // both distinguished only by lightness. Solid is now reserved for that no-protein
    // band alone, so every actual protein band carries a mark and the largest no longer
    // collides with it. (Both texture and PROTEIN_COLORS cycle mod 8 over an uncapped
    // protein list, so ≥9 distinct off-diet proteins still repeat a texture+colour pair —
    // a pre-existing limit of the §5.8 colour-carve that wants a Designer, tracked as
    // B-685; not this fix's to redesign.)
    case 0: tex = `<circle cx="4" cy="4" r="1.7" fill="none" stroke="${ink}" stroke-width="1.1"/>`; break // ring (the dominant baseline protein)
    case 1: tex = `<circle cx="4" cy="4" r="1.5" fill="${ink}"/>`; break // dots
    case 2: tex = `<path d="M0 4 H8" stroke="${ink}" stroke-width="1.4"/>`; break // horizontal
    case 3: tex = `<path d="M4 0 V8" stroke="${ink}" stroke-width="1.4"/>`; break // vertical
    case 4: tex = `<path d="M-2 2 L2 -2 M0 8 L8 0 M6 10 L10 6" stroke="${ink}" stroke-width="1.3"/>`; break // diagonal /
    case 5: tex = `<path d="M-2 6 L2 10 M0 0 L8 8 M6 -2 L10 2" stroke="${ink}" stroke-width="1.3"/>`; break // diagonal \
    case 6: tex = `<path d="M0 4 H8 M4 0 V8" stroke="${ink}" stroke-width="1"/>`; break // grid
    case 7: tex = `<path d="M0 0 L8 8 M0 8 L8 0" stroke="${ink}" stroke-width="1"/>`; break // cross
  }
  return `<pattern id="${id}" width="8" height="8" patternUnits="userSpaceOnUse"><rect width="8" height="8" fill="${color}"/>${tex}</pattern>`
}

/** A small legend swatch (self-contained svg + its own pattern def, unique id) mirroring a bar fill. */
function proteinSwatch(id: string, color: string | null, texIndex: number): string {
  const def = color === null
    ? `<pattern id="${id}" width="8" height="8" patternUnits="userSpaceOnUse"><rect width="8" height="8" fill="${UNKNOWN_COLOR}"/></pattern>`
    : proteinPattern(id, color, texIndex)
  return `<svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><defs>${def}</defs><rect width="12" height="12" rx="2" fill="url(#${id})" stroke="rgba(20,24,34,.25)"/></svg>`
}

/** Off-diet feedings charted in a week: protein-band hits (a multi-protein food counts once per band)
 *  plus the no-recorded-protein feedings. `0` iff the week had no off-diet feeding at all. One
 *  definition, shared by the chart and its section so the "is this week empty?" test can't drift. */
function proteinWeekTotal(t: import('./report.ts').ProteinTimeline, w: number): number {
  return (t.bins[w]?.reduce((a, b) => a + b, 0) ?? 0) + (t.unknownByWeek[w] ?? 0)
}

/**
 * The fewest diet-observed days a week needs before the off-diet chart may print a measured `0`
 * for it (CUL-1779). Below it, a week with no off-diet feeding is drawn as NOT OBSERVED.
 *
 * One logged meal used to be enough: a 56-day trial logged one day a week printed seven clean
 * `0`s while page one's coverage tile, over the same record, said "Not established". The report
 * contradicted itself, and the reassuring half was the one drawn as data — §5.2's "no off-diet
 * foods logged" said in a number instead of words.
 *
 * MIRRORED from `COVERAGE_FLOOR` (`lib/dietTrial.ts`) because it answers the same question as
 * page one's tile: is the record dense enough that an absence of off-diet food may be read?
 * Applied to a full seven-day week and held ABSOLUTE rather than scaled to a bucket's length, so a
 * part-week (the window's trailing bucket is 1–7 days) needs the same four observed days — a
 * three-day tail can never print a `0` that looks identical to a full week's (CUL-748 item 4).
 * Exported so the tests derive their boundary from the shipped value (C-34).
 */
export const OFF_DIET_ZERO_MIN_MEAL_DAYS = Math.ceil(COVERAGE_FLOOR * 7)

/**
 * What one column of the off-diet chart is allowed to say. ONE classifier for the bars, the alt
 * text and the notes, so the three cannot drift (CUL-1779):
 *   • `outside` — no day of the week is in the chart's scope (a week before or after the trial's
 *     evidence range). The off-diet set cannot hold a feeding there, so nothing is drawn.
 *   • `bar`     — off-diet feedings were recorded; the count is a floor, never a total.
 *   • `zero`    — a measured clean week: enough meal-days AND the trial module permits a clean read.
 *   • `unread`  — no off-diet feeding, but the week cannot be read as clean: too few meal-days, or
 *                 page one withholds the clean-record statement (`zeroWithheld`).
 */
export type OffDietWeek = 'outside' | 'bar' | 'zero' | 'unread'
// Exported for v2's sheet 1 (CUL-2588 ruling (b)): its off-diet notes name the weeks this same
// classifier leaves unread, so the words and v1's chart can never disagree.
export function offDietWeek(t: import('./report.ts').ProteinTimeline, w: number): OffDietWeek {
  if ((t.scopeDaysByBucket[w] ?? 0) === 0 && proteinWeekTotal(t, w) === 0) return 'outside'
  if (proteinWeekTotal(t, w) > 0) return 'bar'
  if (!t.zeroWithheld && (t.mealDaysByBucket[w] ?? 0) >= OFF_DIET_ZERO_MIN_MEAL_DAYS) return 'zero'
  return 'unread'
}

/** "5/7 d" — the meal-days of a week over the days it covers in scope (the cold read's per-column
 *  denominator, CUL-1779). Printed under every in-scope column, so a `0` always carries its coverage. */
function offDietDayCount(t: import('./report.ts').ProteinTimeline, w: number): string {
  return `${t.mealDaysByBucket[w] ?? 0}/${t.scopeDaysByBucket[w] ?? 0} d`
}

function proteinTimelineChart(t: import('./report.ts').ProteinTimeline): string {
  const n = Math.max(1, t.weekStartDates.length)
  const L = 40
  const R = 628
  const BASE = 124
  const TOP = 20
  const slot = (R - L) / n
  const barW = Math.max(12, Math.min(34, slot * 0.6))
  const weekTotal = (w: number): number => proteinWeekTotal(t, w)
  const yMax = evenAxisMax(Array.from({ length: n }, (_, w) => weekTotal(w)))
  const yFor = (v: number): number => BASE - (v / yMax) * (BASE - TOP)
  const centerX = (i: number): number => L + (i + 0.5) * slot

  const defs =
    t.proteins.map((_, j) => proteinPattern(`ptc-${j}`, PROTEIN_COLORS[j % PROTEIN_COLORS.length], j)).join('') +
    `<pattern id="ptc-u" width="8" height="8" patternUnits="userSpaceOnUse"><rect width="8" height="8" fill="${UNKNOWN_COLOR}"/></pattern>`

  const parts: string[] = []
  parts.push(`<line class="grid" x1="${L}" y1="${TOP}" x2="${R}" y2="${TOP}"/>`)
  parts.push(`<line class="grid" x1="${L}" y1="${(TOP + BASE) / 2}" x2="${R}" y2="${(TOP + BASE) / 2}"/>`)
  parts.push(`<line class="axis" x1="${L}" y1="${BASE}" x2="${R}" y2="${BASE}"/>`)
  parts.push(`<text class="yl num" x="30" y="${TOP + 3}" text-anchor="end">${yMax}</text>`)
  parts.push(`<text class="yl num" x="30" y="${(TOP + BASE) / 2 + 3}" text-anchor="end">${yMax / 2}</text>`)
  parts.push(`<text class="yl num" x="30" y="${BASE + 3}" text-anchor="end">0</text>`)

  // AN OFF-DIET ZERO AND AN UNOBSERVED WEEK ARE NOT THE SAME FACT (B-497). This chart used to draw
  // NOTHING for either — so a week the owner logged meals with no off-diet food (a clean week) was
  // pixel-identical to a week the diet was never observed. On the one chart where blank could mean
  // "clean", blank was indistinguishable from "no data", while the symptom charts beside it drew a
  // labelled nub for the same emptiness — three charts on one page, two meanings for empty. So a
  // week with the diet OBSERVED and nothing off-diet now draws a baseline nub + a `0`, and a week
  // the diet was NOT observed draws a hollow dashed marker + a dash, never a measured `0`
  // (clinical-guardrails: absence of a log is not evidence of adherence).
  //
  // The "observed" test is `mealDaysByBucket` — a MEAL was logged — NOT the symptom chart's any-log
  // signal (adversarial-reviewer, B-497): a logged vomit is not diet observation, and counting it as
  // one would assert a clean off-diet week over a diet nobody watched — the exact reassurance-on-
  // absence this fix exists to kill, landing on the diet-trial owner who logs symptoms but not meals.
  // (Treats/human food are themselves off-diet feedings, so on a zero-total week the only meal-type
  // events left are on-diet meals — the right denominator.)
  //
  // AND ONE MEAL IS NOT A WEEK (CUL-1779). Observed means at least `OFF_DIET_ZERO_MIN_MEAL_DAYS`
  // meal-days — the trial coverage floor over seven days. A week logged on fewer days is drawn
  // exactly like an unobserved one: six unlogged days are not six clean ones.
  const unobservedWeeks: number[] = []
  for (let i = 0; i < n; i++) {
    const cx = centerX(i)
    const x = cx - barW / 2
    const total = weekTotal(i)
    if (total > 0) {
      let yCursor = BASE
      for (let j = 0; j < t.proteins.length; j++) {
        const v = t.bins[i]?.[j] ?? 0
        if (v <= 0) continue
        const hgt = (v / yMax) * (BASE - TOP)
        yCursor -= hgt
        parts.push(
          `<rect x="${x.toFixed(1)}" y="${yCursor.toFixed(1)}" width="${barW.toFixed(1)}" height="${hgt.toFixed(1)}" fill="url(#ptc-${j})" stroke="#fff" stroke-width="0.6"/>`,
        )
      }
      const u = t.unknownByWeek[i] ?? 0
      if (u > 0) {
        const hgt = (u / yMax) * (BASE - TOP)
        yCursor -= hgt
        parts.push(
          `<rect x="${x.toFixed(1)}" y="${yCursor.toFixed(1)}" width="${barW.toFixed(1)}" height="${hgt.toFixed(1)}" fill="url(#ptc-u)" stroke="#fff" stroke-width="0.6"/>`,
        )
      }
      parts.push(`<text class="cap num" x="${cx.toFixed(1)}" y="${(yFor(total) - 5).toFixed(1)}" text-anchor="middle">${total}</text>`)
    } else if (offDietWeek(t, i) === 'outside') {
      // Outside the chart's scope: no marker — the off-diet set cannot hold a feeding here, so a nub
      // or a dash would describe a week the chart never looked at. But an empty slot on a count axis
      // reads as zero (cold read r2), so the column says what it is.
      const firstInScope = t.scopeDaysByBucket.findIndex((d) => d > 0)
      parts.push(`<text class="z" x="${cx.toFixed(1)}" y="${BASE - 6}" text-anchor="middle">${firstInScope === -1 || i < firstInScope ? 'pre-trial' : 'post-trial'}</text>`)
    } else if (offDietWeek(t, i) === 'zero') {
      // A CLEAN week — meals were logged on enough of its days, nothing off-diet was recorded. A
      // measured zero, drawn as the symptom chart's observed-zero nub so "empty" reads the same
      // across every chart on the page.
      parts.push(`<rect class="nub" x="${x.toFixed(1)}" y="${BASE - 3}" width="${barW.toFixed(1)}" height="3" rx="1.5"/>`)
      parts.push(`<text class="z num" x="${cx.toFixed(1)}" y="${BASE - 7}" text-anchor="middle">0</text>`)
    } else {
      // The diet was NOT observed that week (no meal logged, or too few meal-days to read) — never a
      // measured `0`; a hollow marker + a dash keeps "diet not observed" distinct from "a week with
      // zero off-diet food" (B-497, CUL-1779).
      unobservedWeeks.push(i)
      parts.push(
        `<rect class="nolog" x="${x.toFixed(1)}" y="${(BASE - 9).toFixed(1)}" width="${barW.toFixed(1)}" height="9" rx="2"/>`,
      )
      parts.push(`<text class="z num" x="${cx.toFixed(1)}" y="${BASE - 13}" text-anchor="middle">&ndash;</text>`)
    }
  }
  parts.push(weekAxisLabels(t.weekStartDates, L, slot, n, BASE))
  // The day count under every in-scope column (CUL-1779, cold read): a `0` read without its coverage
  // looked identical at 4 of 7 days and at 7 of 7, and a bar on a thinly logged week read as low
  // exposure. Every column now carries the meal-days it rests on.
  // Thinned on the date labels' stride (adversarial pass 2): on a long window every column's count
  // collided, and "under each date" was true of only half of them. The floor, not the count, is what
  // keeps a thin week from printing a zero, so a thinned count drops no protection.
  const countStride = weekAxisStride(n)
  for (let i = 0; i < n; i++) {
    if (offDietWeek(t, i) === 'outside' || i % countStride !== 0) continue
    parts.push(`<text class="xl dc num" x="${centerX(i).toFixed(1)}" y="${BASE + 28}" text-anchor="middle">${offDietDayCount(t, i)}</text>`)
  }
  // The alt text draws the same distinctions the bars do, and carries the same day counts — a week
  // that cannot be read as clean is never voiced as a zero (B-497; the symptom chart's aria does the same).
  const ariaWeeks = Array.from({ length: n }, (_, i) => {
    const md = t.mealDaysByBucket[i] ?? 0
    const of = `meals logged on ${md} of ${t.scopeDaysByBucket[i] ?? 0} days`
    switch (offDietWeek(t, i)) {
      case 'outside': return 'outside the trial'
      case 'bar': return `${weekTotal(i)} (${of})`
      case 'zero': return `0 (${of})`
      case 'unread': return `not read as clean (${of})`
    }
  }).join(', ')
  const aria = `Off-diet protein exposure per week: ${ariaWeeks}.`
  // print-color-adjust:exact inherits to the pattern fills so the bars survive a default clinic printer.
  return `<svg viewBox="0 0 648 160" role="img" aria-label="${h(aria)}" style="-webkit-print-color-adjust:exact;print-color-adjust:exact;"><defs>${defs}</defs>${parts.join('')}</svg>`
}

/** Capitalise a protein label for the legend ("chicken" → "Chicken"), leaving multi-word casing alone. */
function capProtein(p: string): string {
  return p.length ? p.charAt(0).toUpperCase() + p.slice(1) : p
}

// ── Protein sets (B-351 slice 5 — §9, Dr. Chen's three conditions) ────────────
//
// The three conditions govern every string below:
//   1. PROVENANCE, STATED ONCE — `proteinProvenanceNote`, on the appendix sheet
//      that carries the sets. Label-derived, not lab-verified.
//   2. PRIMARY FIRST — the set always renders `proteins[0]` in bold, with the
//      secondaries subordinate behind "also". A 60-second scan never hunts for the
//      headline protein.
//   3. PRESENT-ONLY, NEVER CAUSAL — these render what IS in a food. Nothing here
//      says a protein caused anything, and there is no negative form except the
//      one D10 licenses: "nothing else on the label" renders ONLY behind
//      `complete`, which requires that the panel was actually captured AND read.
//      Without it the copy says the list was not captured, because the commonest
//      reason a set looks clean is that nobody read it — and a vet is exactly the
//      reader who would otherwise act on that silence.
// Names the ACTUAL provenance, which is not "someone read a label": it is an automated
// read of the owner's photo of the ingredient panel. The cold read caught the earlier
// wording implying a human transcription — and the page-1 self-contamination line is the
// most action-changing sentence in the report, so the reader needs the cue to verify it
// against the bag. Matches the register the report already uses for vomit-photo reads.
//
// CUL-1979 — AND THE PROVENANCE IS THE DATA'S, here as on page 1. The cold read of the demo
// report found this sheet calling every set a photo read beside rows reading "ingredient list
// not captured", over two foods the owner typed in. Same decision as `proteinReadCaveat`.
function proteinProvenanceNote(snap: ReportSnapshot): string {
  const src = windowProteinSources(snap)
  const tail = 'owner-correctable &mdash; not lab-verified, and worth confirming against the bag before acting on it.'
  if (src.length === 1 && src[0] === 'photo') {
    return `Proteins are an automated read of the owner&rsquo;s photo of each product&rsquo;s ingredient panel, ${tail}`
  }
  if (src.length === 1 && src[0] === 'owner') {
    return `Proteins are as the owner entered them, not read from a label photo &mdash; ${tail}`
  }
  return `Proteins are either an automated read of the owner&rsquo;s photo of a product&rsquo;s ingredient panel or entered by the owner &mdash; ${tail}`
}

/**
 * "during the trial" — or, when the report sees only part of it, what it actually saw.
 *
 * THE RULE THIS ENFORCES, in the form five review rounds beat it into:
 *
 *   • a POSITIVE EXISTENTIAL survives a subset. "The record shows chicken in Cooper's
 *     diet during the trial" is true however little of the trial the report covers, and
 *     it only ever escalates. These keep "during the trial".
 *   • a COUNT does not. "Chicken ×1 · proteins fed during the trial" is over the
 *     evidence range, and trial scope understates it in the reassuring direction.
 *   • a NEGATIVE EXISTENTIAL does not either — and that clause was MISSING from the
 *     first two statements of this rule, which is how it shipped a live defect.
 *     "No medication or supplement is recorded as overlapping the trial window" printed
 *     over a trial a prednisolone course demonstrably overlapped, because the course sat
 *     in the trial days the window excluded. The report was byte-identical to one with
 *     no medication at all, and the drug caveat that would have suppressed §7.2's
 *     affirmative never fired. Reassurance-on-absence, on the confound §7 calls
 *     decisive: "a steroid course and a successful elimination produce the identical
 *     improving curve."
 *
 * So: an absence is only ever asserted over the span that was actually examined.
 */
function trialCountScope(t: NonNullable<ReportSnapshot['trial']>): string {
  const outside = t.trialDaysOutsideRange.before + t.trialDaysOutsideRange.after
  return outside > 0
    ? `in the ${num(t.trialDaysElapsed - outside)} trial days this report covers`
    : 'during the trial'
}

/** The off-trial marker. Present-only and explicitly non-causal; defined once per sheet. */
export function offTrialFootnote(targetProtein: string | null): string {
  return targetProtein
    ? `<p class="note"><b>*</b> a protein other than the trial protein (${h(
        capProtein(targetProtein),
      )}), on that food&rsquo;s recorded protein list. This records exposure only and is not an association test &mdash; the food&ndash;symptom associations this report states are on page&nbsp;1 under Timing vs symptoms.</p>`
    : ''
}

/**
 * One food's protein set, rendered: bold primary, quiet secondaries, D10 qualifier.
 *
 * `markOffTrial` adds the `*` to each off-trial protein. It is passed in rather than
 * read off the view unconditionally because the marker is only meaningful on a sheet
 * that defines it — an unexplained asterisk on page 1 is worse than none.
 */
function proteinSetPhrase(v: ProteinSetView, markOffTrial: boolean, kind: PanelKind = 'packaged'): string {
  const off = new Set(markOffTrial ? v.offTrial : [])
  const star = (p: string): string => (off.has(p) ? '<b>*</b>' : '')
  const mark = (p: string): string => `${h(capProtein(p))}${star(p)}`
  const [main, ...rest] = v.proteins
  // No captured proteins at all: never "none" (that is a claim), always the absence
  // of a reading. Renders the same under complete/incomplete because an empty set can
  // never be complete — see mayClaimCompleteProteinSet.
  if (!main) return '<span class="rnote">no protein recorded</span>'
  // The marker sits OUTSIDE the emphasis, not inside it. A food whose own primary is
  // off-trial is the common case in this block (any non-trial food fed alongside a
  // trial), and wrapping mark() wholesale produced nested <b>Chicken<b>*</b></b>.
  const head = `<b>${h(capProtein(main))}</b>${star(main)}`
  if (!v.complete) {
    // The one branch that must never imply the set is everything. Secondaries still
    // render — they are real, captured exposures — but the qualifier travels with them.
    const alsoBit = rest.length ? `, also ${rest.map(mark).join(', ')}` : ''
    return `${head}${alsoBit} <span class="rnote">&middot; ${
      kind === 'home' ? 'home food &mdash; other ingredients not recorded' : 'ingredient list not captured'
    }</span>`
  }
  // THE COMPLETE BRANCH READS `kind` TOO (adversarial review). D10 licenses exactly one
  // negative form, "nothing else on the label", and it is a claim about a LABEL — false of a
  // home food whether or not the owner typed out what went in. Ignoring `kind` here put that
  // all-clear on appendix B over a food appendix C simultaneously called "no ingredient panel
  // at all": one document, two opposite claims, with the reassuring one on the earlier sheet.
  if (rest.length === 0) {
    return `${head} <span class="rnote">&middot; ${
      kind === 'home' ? 'nothing else recorded' : 'nothing else on the label'
    }</span>`
  }
  return `${head}, also ${rest.map(mark).join(', ')}`
}

/**
 * The off-trial exposures that make an active trial's protein picture non-clean, split
 * by how they reach the pet (B-351 slice 5).
 *
 * Computed ONCE and shared by the headline, the trial-diet line and the exposure chart,
 * because a cold read caught the three disagreeing: the chart quantified chicken as 7
 * discrete feedings directly above a line saying chicken was continuously available.
 * Same page, same snapshot, two renderers, one of them missing the fact.
 *
 * `inTrialFood` is §8 shape ① (the trial diet contaminating itself); `freeFed` is the
 * worst form of shape ② — an ad-lib competing antigen the discrete tally structurally
 * cannot count, because it is not a feeding event at all.
 */
function trialProteinBreaches(snap: ReportSnapshot): {
  inTrialFood: string[]
  /** §5.5 D-A — a food on the ALLOWED LIST (not the trial diet) whose label carries a
   *  protein beyond its own front-of-pack claim. Its own set and its own sentence: the
   *  finding is about the owner's list and the vet's own prescribing, not about the
   *  trial food's manufacturer. */
  permittedExtras: ContaminationFact[]
  freeFed: string[]
  /** True when the off-trial check could NOT be run at all — an active trial whose food
   *  carries more than one protein but no designated main, so there is nothing to compare
   *  against. Distinct from "no breaches found", and the render must not let the two share
   *  a silence. */
  targetUnknown: boolean
  /** Any breach came from a bowl shared with another pet ⇒ availability, not intake. */
  fromSharedBowl: boolean
} {
  const empty = { inTrialFood: [], permittedExtras: [], freeFed: [], targetUnknown: false, fromSharedBowl: false }
  if (!snap.diet.trial) return empty
  if (snap.diet.trialTargetProtein == null) {
    // The THIRD meaning of page-1 silence, found by the adversarial re-check. The fix
    // commit enumerated two ("this diet is single-protein" and "nobody read the label")
    // and wrote a string for one. This is the case where the owner CLEARED the main
    // protein — a supported action — so the trial food may carry a fully-read,
    // multi-protein set and the check still cannot run, because nothing says which
    // protein the trial is built on. `complete` is true, so the unread escape hatch
    // never fires, and page 1 goes completely quiet on a self-contaminated trial diet.
    return { ...empty, targetUnknown: snap.diet.trial.proteinSet.proteins.length > 1 }
  }
  const freeFedBreaches = snap.diet.freeFed.filter((f) => f.proteinSet.offTrial.length > 0)
  // D-A, ADDED AT B-417 PR 7. `inTrialFood` only ever read the PRIMARY diet's own set,
  // so a permitted EXTRA carrying a second protein — the vet-approved dental chew that
  // lists chicken by-product meal — never reached the headline. The artifact: a dog got
  // chicken on 25 occasions through the allowed list on a hydrolysed-soy skin trial, and
  // page 1's two most prominent numbers (43/43 coverage, 4/154 exposures) both read clean
  // while the invalidating fact sat in grey prose three lines down. A 60-second read
  // concluded "continue to day 56, partial response" where the record says the trial is
  // void. §5.5 D-A: "the vet-approved rabbit jerky that also lists chicken fat is exactly
  // as trial-invalidating as a contaminated primary diet, and less likely to be noticed."
  //
  // IT IS A THIRD SET, NOT AN ADDITION TO THE FIRST — and the first draft of this fix
  // got that wrong, which the cold read ranked above every finding it replaced. Unioning
  // permitted extras into `inTrialFood` made them print in the TRIAL FOOD's voice: page 1
  // said "The trial food's own label also lists Chicken" about a clean hydrolysed diet,
  // while appendix B said "Soy · nothing else on the label" on the same document. That
  // does not under-report a problem, it MISDIRECTS a confident action — discard the
  // prescription diet and blame the manufacturer, where the record says drop the dental
  // chew and continue the diet. Confident wrong action beats timid wrong action for harm.
  // Each breach path owns its own sentence, exactly as `freeFed` already did.
  return {
    inTrialFood: snap.diet.trial.proteinSet.offTrial,
    permittedExtras: (snap.trial?.contamination ?? []).filter((c) => c.food.role !== 'primary_diet'),
    freeFed: [...new Set(freeFedBreaches.flatMap((f) => f.proteinSet.offTrial))],
    targetUnknown: false,
    fromSharedBowl: freeFedBreaches.some((f) => f.isShared),
  }
}

/** The one-clause epistemic qualifier for a protein claim made OUTSIDE appendix B, where
 *  the full provenance note lives. Promoting a claim to page 1 must not leave its
 *  provenance behind — a vet may change a prescription diet on the strength of it.
 *
 *  CUL-1979 — AND IT NAMES THE REAL PROVENANCE. This was one constant, so a food the owner
 *  typed in, whose panel the line before had just called "not captured", was still "read
 *  automatically from the owner's photo of the label". A vet reading both trusts neither.
 *  The photo sentence prints only when every food behind the claim was photo-read; an
 *  unknown source never gets it. */
function proteinReadCaveat(sources: ReadonlyArray<ProteinSource | undefined>): string {
  const known = sources.filter((x): x is ProteinSource => x !== undefined)
  const body =
    known.length > 0 && known.length === sources.length && known.every((x) => x === 'photo')
      ? 'Read automatically from the owner&rsquo;s photo of the label'
      : known.length > 0 && known.length === sources.length && known.every((x) => x === 'owner')
        ? 'Entered by the owner, not read from a label photo'
        : 'Each food&rsquo;s proteins were either read automatically from a label photo or entered by the owner'
  return `<span class="rnote">${body} &mdash; worth confirming against the bag.</span>`
}

/** CUL-1979 — the window's food sources, as a list `proteinReadCaveat` decides over. */
function windowProteinSources(snap: ReportSnapshot): Array<ProteinSource | undefined> {
  const ps = snap.diet.proteinSources
  if (!ps) return [undefined]
  return [...(ps.photo > 0 ? ['photo' as const] : []), ...(ps.owner > 0 ? ['owner' as const] : [])]
}

/** CUL-1979 — an allowed food's source, by the label the contamination fact carries. */
function permittedSource(t: NonNullable<ReportSnapshot['trial']>, label: string): ProteinSource | undefined {
  return t.permittedFoods.find((f) => f.label === label)?.source
}

/**
 * CUL-3169 (QUIET) — appendix B's phrase for a diet food, with a mixed bowl's gaps. A bowl missing
 * a food from its record listed its visible food's protein ("Soy · ingredient list not captured"),
 * read as the bowl's whole set beside its own "another food" label. It now names the unknown, and
 * "not captured" only where a visible food's list truly was not read.
 */
function dietProteinPhrase(
  f: { set: ProteinSetView; kind: PanelKind; gaps?: ProteinGap[] },
  markOffTrial: boolean,
): string {
  const gaps = f.gaps
  if (!gaps || !gaps.includes('missing_food')) return proteinSetPhrase(f.set, markOffTrial, f.kind)
  const off = new Set(markOffTrial ? f.set.offTrial : [])
  const star = (p: string): string => (off.has(p) ? '<b>*</b>' : '')
  const [main, ...rest] = f.set.proteins
  const list = main
    ? `<b>${h(capProtein(main))}</b>${star(main)}${rest.length ? `, also ${rest.map((p) => `${h(capProtein(p))}${star(p)}`).join(', ')}` : ''}`
    : ''
  const markers = [
    ...(gaps.includes('unread') && main ? [f.kind === 'home' ? 'home food &mdash; other ingredients not recorded' : 'ingredient list not captured'] : []),
    ...(gaps.includes('no_protein') ? [main ? BOWL_PART_UNREAD : 'no protein recorded'] : []),
    MISSING_FOOD_PROTEIN_MARKER,
  ]
  return `${list ? `${list} ` : ''}<span class="rnote">${list ? '&middot; ' : ''}${markers.join('; ')}</span>`
}

/**
 * The compact table-cell form (appendices C and E): no bold, order carries prominence.
 *
 * The incompleteness qualifier is WORDS, not a glyph. It was a faint `…` and the cold
 * read called the hierarchy inverted: in a table where the marker is near-universal, the
 * `*` carries little information while "nobody read this product's ingredient list" is
 * the highest-information mark on the sheet — and it was getting the weakest possible
 * treatment. `Beef*…` is not a sentence a vet parses at speed.
 */
function proteinSetCell(v: ProteinSetView, markOffTrial: boolean, kind: PanelKind = 'packaged'): string {
  const off = new Set(markOffTrial ? v.offTrial : [])
  if (v.proteins.length === 0) return ''
  const list = v.proteins.map((p) => `${h(capProtein(p))}${off.has(p) ? '*' : ''}`).join(', ')
  return v.complete ? list : `${list} <span class="rnote">&middot; ${incompleteMarker(kind)}</span>`
}

/**
 * Whether a food HAS an ingredient panel (CUL-292).
 *
 * "List not read" is a statement about a capture failure, and home-prepared food has no list
 * to read: rotisserie chicken off the owner's own plate was marked as though someone had
 * failed to photograph a label that does not exist. The marker is the highest-information
 * mark on appendix C's sheet, so applying it where it is false spends the reader's attention
 * on a gap the app could never close — and hides the real one, which is that a home meal's
 * seasoning, stock and fat are recorded nowhere.
 */
type PanelKind = 'packaged' | 'home'

function incompleteMarker(kind: PanelKind): string {
  return kind === 'home' ? 'home food &mdash; other ingredients not recorded' : 'list not read'
}

/**
 * CUL-3172 (QUIET) — where the off-diet chart counts treats and table food (no trial, or no allowed
 * list), an event record read in part makes its counts floors and withholds its measured zeros.
 * Exported for v2's sheet 1, whose note must say what this chart says.
 */
export function offDietTimeline(snap: ReportSnapshot): { t: ReportSnapshot['proteinTimeline']; partRead: boolean } {
  const partRead = !(snap.trial && !snap.trial.allowedSetUnavailable) && shortEventsPull(snap)
  return { t: partRead ? { ...snap.proteinTimeline, zeroWithheld: true } : snap.proteinTimeline, partRead }
}

export function proteinTimelineSection(snap: ReportSnapshot): string {
  const { t, partRead } = offDietTimeline(snap)
  if (t.proteins.length === 0 && !t.hasUnknown) return '' // nothing off-diet to chart
  // A chart that counts DISCRETE feedings sat directly above a diet line saying a protein
  // was CONTINUOUSLY available, and said nothing about it — so the same page quantified
  // chicken as 7 sporadic events while asserting it was always in the bowl. A vet reads
  // the number, not the contradiction, and concludes the confounding is minor. The
  // appendix-C lead has carried this caveat all along; the chart needs it more, because
  // the chart is the thing that looks like a measurement.
  const freeFedStanding = [...new Set(snap.diet.freeFed.flatMap((f) => f.proteinSet.proteins))]
  const standingBit = freeFedStanding.length
    ? ` ${h(proteinList(freeFedStanding.map(capProtein)))} ${
        freeFedStanding.length === 1 ? 'is' : 'are'
      } also continuously available in a free-fed bowl and cannot be counted as feedings at all, so ${
        freeFedStanding.length === 1 ? 'it does' : 'they do'
      } not appear in these bars.`
    : ''
  const n = t.weekStartDates.length
  const legend =
    t.proteins
      .map((p, j) => `<span class="ptleg">${proteinSwatch(`pts-${j}`, PROTEIN_COLORS[j % PROTEIN_COLORS.length], j)}${h(capProtein(p))} ${num(t.totalByProtein[p] ?? 0)}</span>`)
      .join('') +
    (t.hasUnknown ? `<span class="ptleg">${proteinSwatch('pts-u', null, 0)}no recorded protein ${num(t.unknownByWeek.reduce((a, b) => a + b, 0))}</span>` : '')
  // Name the dashed no-data marker where it is drawn (B-497). A week is unobserved iff no off-diet
  // feeding fell in it AND its meal-days are under the floor — the same test the chart applies
  // bar-by-bar (CUL-1779: one meal is not a week).
  // Deliberately rendered as HTML below the chart, NOT as in-SVG <text> like the symptom chart's
  // twin note: the protein SVG's viewBox has no vertical room for a legend line, and growing it would
  // change chart geometry (which wants its own PNG cold read) — an HTML caption is also more legible
  // to a screen reader. The two notes read identically to the reader; only their host element differs.
  const weeks = t.weekStartDates.map((_, i) => offDietWeek(t, i))
  const scopeSpan = `${fmtDay(t.scopeStartDate)} &ndash; ${fmtDay(t.scopeEndDate)}`
  // The legend shows the marker as DRAWN (cold read: the note printed a bare dash while the chart
  // drew a dashed box) — same class, so it prints the same way.
  // `.key` sizes it: `.trend svg` otherwise stretches every svg in the block to the chart's width.
  const unreadGlyph =
    `<svg class="key" viewBox="0 0 16 10" aria-hidden="true"><rect class="nolog" x="1" y="1" width="14" height="8" rx="2"/></svg>`
  const dayCountNote = `<div class="subnote">Under each date: days with a meal logged, of ${
    // "the trial days this report covers", never "the trial (dates)": a running trial's span here ends
    // at today, and naming it as the trial's own read as a trial that had ended (cold read r3).
    t.trialScoped ? `that week&rsquo;s days within the trial days this report covers (${scopeSpan})` : 'the days that week covers'
  }. A treat alone does not count as a meal.</div>`
  // A part-week shorter than the floor can never reach it however fully it was logged, so a "3/3 d"
  // box needs its own clause or it reads as contradicting the note (cold read r2).
  const shortUnreadWeek = weeks.some((w, i) => w === 'unread' && (t.scopeDaysByBucket[i] ?? 0) < OFF_DIET_ZERO_MIN_MEAL_DAYS)
  const noDataNote = weeks.includes('unread')
    ? partRead
      ? `<div class="subnote">${unreadGlyph}: a week with no off-diet feeding read. Part of the event record could not be read, so no week here is drawn as a zero.</div>`
      : t.zeroWithheld
      ? `<div class="subnote">${unreadGlyph}: a week with no off-diet feeding recorded that is still not read as clean. The clinical summary above withholds this trial&rsquo;s clean-record statement (see <em>Interpreting this record</em>), so no week here is drawn as a zero.</div>`
      : `<div class="subnote">${unreadGlyph}: a week with meals logged on fewer than ${OFF_DIET_ZERO_MIN_MEAL_DAYS} days${
          shortUnreadWeek ? `, including a part-week shorter than ${OFF_DIET_ZERO_MIN_MEAL_DAYS} days` : ''
        } &mdash; too few to read as a week without off-diet food.</div>`
    : ''
  // Name only the labels actually drawn (cold read r3: "post-trial" explained beside no such column).
  const firstInScope = t.scopeDaysByBucket.findIndex((d) => d > 0)
  const outsideLabels = [
    ...new Set(weeks.flatMap((w, i) => (w === 'outside' ? [firstInScope === -1 || i < firstInScope ? 'pre-trial' : 'post-trial'] : []))),
  ]
  const outsideNote = weeks.includes('outside')
    ? `<div class="subnote">${outsideLabels.map((l) => `<em>${l}</em>`).join(' and ')} column${
        weeks.filter((w) => w === 'outside').length === 1 ? '' : 's'
      } ${weeks.filter((w) => w === 'outside').length === 1 ? 'falls' : 'fall'} outside the trial days this report covers (${scopeSpan}) and are not counted here. Treats logged outside the trial are counted in appendix B&rsquo;s treat total, which covers the whole window.</div>`
    : ''
  return `
  <div class="sec">
    <h2>Off-diet protein exposure over time</h2>
    <div class="trend">
      ${proteinTimelineChart(t)}
      ${dayCountNote}
      ${noDataNote}
      ${outsideNote}
      <div class="ptlegend">${legend}</div>
      <div class="subnote">${partRead ? 'At least ' : ''}${num(t.totalFeedings)} off-diet feeding${
        t.totalFeedings === 1 ? '' : 's'
      } ${
        // §12: every caption is checked against the computation beneath it. This chart
        // bins whatever `provenance.confounders` holds, and since PR 7 that is the
        // TRIAL-DERIVED set on a trial report — which includes a rival kibble fed as a
        // MEAL and excludes the vet-permitted treat, so "(treats + human food)" named
        // the wrong set in both directions.
        snap.trial && !snap.trial.allowedSetUnavailable
          ? '(feedings not matched to the trial diet or the allowed list)'
          : '(treats + human food)'
      } over ${
        // CUL-1779 (cold read r2): a trial-scoped chart counts only the trial's days, so "over 8
        // weeks" overstated its span by every pre-/post-trial week drawn beside it.
        t.trialScoped && weeks.includes('outside')
          ? `the ${num(t.scopeDaysByBucket.reduce((a, b) => a + b, 0))} trial days in this window (${scopeSpan})`
          : `${num(n)} week${n === 1 ? '' : 's'}`
      }; each bar is one week, stacked by protein. A food containing several proteins counts once for each, so a week&rsquo;s stack can total more than its feedings.${
        t.incompleteFeedings > 0
          ? ` ${num(t.incompleteFeedings)} feeding${
              t.incompleteFeedings === 1 ? '' : 's'
            } involved ${
              // CUL-3108 (QUIET): the count includes a bowl missing a food, whose lists may all
              // have been read, so the caption names both reasons the bands are a floor.
              (t.missingFoodFeedings ?? 0) > 0
                ? 'a food whose ingredient panel was never captured or a mixed bowl with a food missing from the record'
                : 'a food whose ingredient panel was never captured'
            }, so these bands are a floor.`
          : ''
      }${partRead ? ' Part of the event record could not be read, so every count here is a minimum.' : ''}${standingBit} Colour is a convenience — every protein also carries a texture, so this reads in black &amp; white. Itemised in appendix&nbsp;C.</div>
    </div>
  </div>`
}

/** A tiny weight sparkline (non-colour): polyline over the in-window series + dots. */
function weightSpark(seriesKg: number[]): string {
  const W = 118
  const Hh = 34
  const padX = 6
  const padY = 8
  const n = seriesKg.length
  if (n === 0) return ''
  const min = Math.min(...seriesKg)
  const max = Math.max(...seriesKg)
  const span = max - min || 1
  const xFor = (i: number): number => (n === 1 ? W / 2 : padX + (i * (W - 2 * padX)) / (n - 1))
  // Higher weight sits HIGHER on the sparkline (y inverted).
  const yFor = (v: number): number => padY + (1 - (v - min) / span) * (Hh - 2 * padY)
  const pts = seriesKg.map((v, i) => `${xFor(i).toFixed(0)},${yFor(v).toFixed(0)}`).join(' ')
  const dots = seriesKg
    .map((v, i) => `<circle class="spkdot" cx="${xFor(i).toFixed(0)}" cy="${yFor(v).toFixed(0)}" r="2.6"/>`)
    .join('')
  const line = n >= 2 ? `<polyline class="spk" points="${pts}"/>` : ''
  return `<svg class="spark" width="${W}" height="${Hh}" viewBox="0 0 ${W} ${Hh}" role="img" aria-label="Weight trend over ${n} owner weigh-in${n === 1 ? '' : 's'}.">${line}${dots}</svg>`
}

// ── Page-1 sections ──────────────────────────────────────────────────────────────

// The Culprit "Moon & Signal" brand QR, encoding https://getculprit.app so a vet who reads the
// report can scan through to learn about Culprit (the distribution wedge — vets recommend the app).
// The URL is STATIC across every report, so the module matrix is generated once, offline, and
// embedded as a constant — the Edge Function needs no runtime QR dependency, and the code prints
// black-on-white (§5.8 B&W-safe, carries no data colour). To regenerate if the URL ever changes
// (e.g. to getculprit.app/vets): run scripts/gen-report-qr.mjs and paste its output here.
// Source: "https://getculprit.app", errorCorrectionLevel "Q", 29×29 modules.
const GETCULPRIT_QR: readonly string[] = [
  '11111110000011101010101111111',
  '10000010101001111111101000001',
  '10111010111110101000101011101',
  '10111010000000111101101011101',
  '10111010001001111101001011101',
  '10000010010001010001101000001',
  '11111110101010101010101111111',
  '00000000010110101110000000000',
  '01110110000010110001100000110',
  '01101001101101110000010011001',
  '01100110010010101000001100110',
  '00110001000100110011000001001',
  '10001011011010100100010100111',
  '00100101111011101011001101111',
  '11001010110101100111110111011',
  '01111100010010110111111011000',
  '00000111111111111110111011001',
  '01001101111010101001101100100',
  '10111010001101011001001010100',
  '00011001011010100111011101101',
  '01000110010001100110111111111',
  '00000000111000001010100011011',
  '11111110001111100101101010110',
  '10000010111100001010100010000',
  '10111010000101010010111111110',
  '10111010101010001011000010110',
  '10111010110110111010100100001',
  '10000010101000001011010011010',
  '11111110011001111010110101010',
]

/** Render a QR module matrix as inline SVG (horizontal run-length merged; a 2-module quiet zone). */
function qrSvg(matrix: readonly string[], sizePx: number): string {
  const n = matrix.length
  const quiet = 2
  const dim = n + quiet * 2
  let rects = ''
  for (let y = 0; y < n; y++) {
    const row = matrix[y]
    let x = 0
    while (x < n) {
      if (row[x] === '1') {
        let run = 1
        while (x + run < n && row[x + run] === '1') run++
        rects += `<rect x="${x + quiet}" y="${y + quiet}" width="${run}" height="1"/>`
        x += run
      } else {
        x++
      }
    }
  }
  return (
    `<svg class="hqr" width="${sizePx}" height="${sizePx}" viewBox="0 0 ${dim} ${dim}" ` +
    `role="img" aria-label="QR code linking to getculprit.app">` +
    `<rect width="${dim}" height="${dim}" fill="var(--surface)"/><g fill="var(--ink)">${rects}</g></svg>`
  )
}

/**
 * The "Moon & Signal" brand mark — a moonlight crescent (mask cut-out) + the Signal dot. Rendered
 * MONOCHROME in the letterhead ink (--brand): the report is a clinical artifact and §5.8 keeps
 * colour off the page, so the mark carries the brand by SHAPE, not the app's teal accent (which
 * would read as the "consumer-app" tell the cold-reads flagged). Degrades to dark gray in B&W.
 */
function brandMark(): string {
  return (
    `<svg class="cmark" viewBox="0 0 32 32" aria-hidden="true">` +
    `<defs><mask id="cmMoon"><rect width="32" height="32" fill="#fff"/>` +
    `<circle cx="21" cy="13" r="9.4" fill="#000"/></mask></defs>` +
    `<circle cx="16" cy="16" r="12.4" fill="var(--brand)" mask="url(#cmMoon)"/>` +
    `<circle cx="23.4" cy="22.6" r="2.5" fill="var(--brand)"/></svg>`
  )
}

function letterhead(snap: ReportSnapshot): string {
  // The lettered appendices run A–D, plus a conditional meals appendix (E, whenever the owner
  // logged meals or an intake flag fired) and a conditional incident-photos appendix (PR 7, the
  // last letter — E or F); the closing "How to read" page is deliberately unlettered. State the
  // ACCURATE range — the first round-2 artifact said "A–F", sending a careful vet hunting for a
  // non-existent appendix on a document whose whole pitch is "traces to every figure" (cold-read).
  // And the line no longer says "this page" (CUL-993 A.5): the summary runs two to three
  // printed sheets on every fixture, so it says what is true — the summary comes first.
  const lastAppendix = lastAppendixLetter(snap)
  return `
  <div class="letter">
    <div class="brand">
      ${brandMark()}
      <span class="wordmark">Culprit</span>
      <span class="kind">Owner-reported<br/>pet-health summary</span>
    </div>
    <div class="lh-right">
      <div class="stamp">
        <div><b>Prepared for veterinary review</b></div>
        <div>Not a diagnosis · owner-reported observations</div>
        <div>Generated ${h(fmtDayYear(localDayKeyOf(snap.generatedAt, snap.timezone)))}</div>
      </div>
      <div class="hqrblock">
        ${qrSvg(GETCULPRIT_QR, 66)}
        <span class="hqrcap">getculprit.app</span>
      </div>
    </div>
  </div>
  <div class="rule-brand"></div>
  <div class="orient">Clinical summary first; appendices A&ndash;${lastAppendix} and a legend follow: the reference record behind every figure.</div>${
    // CUL-2391 (cold read at the bundle's head): a grey clause in the orient line went unseen, so
    // the no-zone notice is its own bordered line, the page-1 disclosure register.
    zoneUsable(snap.timezone) ? '' : `<div class="cherry">${utcNotice(snap.timezone).trim()}</div>`
  }`
}

/**
 * CUL-2391 — the one line that covers every DATE on the page when no usable zone is on record.
 * Clock times carry their own "(UTC)"; a bare day cannot, and an evening event west of UTC lands
 * on the next day. Said once, at the top, where a reader meets the first date.
 */
export function utcNotice(tz: string | null): string {
  return zoneUsable(tz)
    ? ''
    : ' <b>Every date and time on this report is in UTC:</b> no usable time zone is on record for this pet, so a time can be hours off the owner\'s local clock and an evening event can fall on the next day.'
}

/**
 * How close to the window's opening day the first logged episode has to be before the
 * chronicity span is stated as a FLOOR rather than as an onset (B-532).
 *
 * A week, and the number is not doing clinical work: it is a statement about the report's
 * own edge. A sign whose first log lands inside the first week of a window that opens at a
 * vet visit is a sign the window is very likely truncating — the owner started logging
 * because of that visit — while one that appears in week four has a start date the record
 * genuinely observed. Erring long only ever ADDS the disclosure, which is the safe
 * direction: the cost of an unnecessary "this is a floor" is a clause, and the cost of a
 * missing one is a vet reading a four-month problem as a five-week one.
 */
const CHRONICITY_LEFT_CENSOR_DAYS = 7

/** Whole days from `fromKey` to `toKey` (both `YYYY-MM-DD`); negative if `toKey` is earlier. */
function daysBetweenDayKeys(fromKey: string, toKey: string): number {
  const a = Date.parse(`${fromKey}T00:00:00Z`)
  const b = Date.parse(`${toKey}T00:00:00Z`)
  if (Number.isNaN(a) || Number.isNaN(b)) return Number.POSITIVE_INFINITY
  return Math.round((b - a) / 86_400_000)
}

/** `YYYY-MM-DD` shifted by `days` whole days (UTC arithmetic on a calendar key). */
function shiftDayKey(dayKey: string, days: number): string | null {
  const ms = Date.parse(`${dayKey}T00:00:00Z`)
  if (Number.isNaN(ms)) return null
  return new Date(ms + days * 86_400_000).toISOString().slice(0, 10)
}

/**
 * CUL-2357 — the chronicity span IN THE CALENDAR DAYS A READER COUNTS.
 *
 * The engine's `spanDays` is `floor((lastOnset − firstOnset) / 24h)` over instants, so an episode at
 * 18:00 on Sep 17 and one at 09:00 on Oct 31 make 43, while the row's own dates ("first logged
 * Sep 17 … most recent 0 days ago" on an Oct 31 report) make 44. A vet who checks the arithmetic
 * finds the band a day short, on the axis the flag exists for.
 *
 * SAME TWO ONSETS, NEVER WIDER (CUL-69, §10 #4). This restates the engine's span between its own
 * first and last onset as local days; it does not reach to the record's earlier entries, which is
 * the widening the chronicity arm's long note forbids. The last onset's day is read back from the
 * window end and `daysSinceLastEpisode`, which is a local-day count when the report's episode set
 * matches the engine's and the engine's UTC count when it does not. So the result is CLAMPED to
 * [spanDays, spanDays + 1]: the calendar difference of two instants is never below the floor of
 * their elapsed days, and never more than one above it, so any value outside that band is the
 * fallback's skew, and the clamp keeps the engine's floor as the minimum (never quieter).
 */
export function chronicitySpanDaysShown(
  f: Extract<SafetyFlag, { kind: 'chronicity' }>,
  snap: Pick<ReportSnapshot, 'timezone' | 'scope'>,
): number {
  const firstKey = localDayKeyOf(f.firstOnsetIso, snap.timezone)
  const lastKey = shiftDayKey(snap.scope.endDate, -f.daysSinceLastEpisode)
  if (lastKey === null || !/^\d{4}-\d{2}-\d{2}$/.test(firstKey)) return f.spanDays
  const calendar = daysBetweenDayKeys(firstKey, lastKey)
  if (!Number.isFinite(calendar)) return f.spanDays
  return Math.min(f.spanDays + 1, Math.max(f.spanDays, calendar))
}

/** The generated-at day, localized (for the letterhead stamp). */
export function localDayKeyOf(iso: string, tz: string | null): string {
  const ms = Date.parse(iso)
  if (Number.isNaN(ms)) return iso.slice(0, 10)
  if (tz) {
    try {
      return dateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(
        new Date(ms),
      )
    } catch {
      /* fallthrough */
    }
  }
  return new Date(ms).toISOString().slice(0, 10)
}

export function scopeBasisLabel(scope: ScopeInfo): string {
  switch (scope.basis) {
    case 'since_visit':
      return 'Since last vet visit'
    case 'diet_trial':
      // #8 — TELL THE TRUTH WHEN THE FLOOR MOVED IT. `MIN_TRIAL_SCOPE_DAYS` extends
      // the window backwards so a trial started today does not collapse the report to
      // one day (B-423), which means the label is false on every trial younger than
      // 28 days: the adversarial pass got "Scoped to since diet-trial start (Jun 5 –
      // Jul 2)" for a trial that started Jun 30. The floor was also undisclosed, so a
      // vet had no way to know why the window predated the intervention.
      return scope.trialStartDate && scope.startDate < scope.trialStartDate
        ? 'Diet trial, extended back for pre-trial baseline'
        : 'Since diet-trial start'
    case 'fallback_90d':
      return 'Last 90 days'
    case 'custom':
      return 'Custom range'
  }
}

/**
 * CUL-979 — "1 other cat" · "2 other cats and 1 dog" · "at least 1 other cat".
 *
 * A count and a species, and nothing else — the `Household` shape cannot carry more, so
 * this cannot print more. "Other" is earned only where it is true: another animal of the
 * SUBJECT's species is "1 other cat"; a dog in a cat's home is "1 dog"; a species the enum
 * files as `other` is "1 other animal" whatever the subject, because the record has no word
 * for it. `null` for a one-pet home and for an unknown household alike: a single pet is
 * NEVER given a line saying so (the common case gains no noise), and the two are
 * indistinguishable on the page by design — silence is not a claim.
 *
 * "At least" when the pull came up short — the count is then a floor and says so, the same
 * register §5.2 uses for off-diet exposures; with a short pull and nothing read there is no
 * count to speak, and the page-1 partial-record disclosure carries the fact instead.
 */
function householdPhrase(s: Signalment): string | null {
  const hh = s.household
  if (!hh || hh.others.length === 0) return null
  const parts = hh.others.map((o) => {
    const word = o.species === 'dog' ? 'dog' : o.species === 'cat' ? 'cat' : 'animal'
    const other = o.species === s.species || o.species === 'other' ? 'other ' : ''
    return `${num(o.count)} ${other}${word}${o.count === 1 ? '' : 's'}`
  })
  return `lives with ${hh.complete ? '' : 'at least '}${joinList(parts)}`
}

function signalmentBlock(snap: ReportSnapshot): string {
  const s: Signalment = snap.signalment
  const sexBit = s.sex === 'unknown' ? 'sex not recorded' : s.sex
  const neuterBit =
    s.neuterStatus === 'not_recorded' ? 'neuter not recorded' : s.neuterStatus
  // An approximate DOB is a computed anchor from an entered age, not a witnessed
  // birthday (B-251) — render it as an estimated age ("~2 yr") and NEVER a birth
  // year, which would present false precision to the vet. Exact DOBs keep "(b. YYYY)".
  const ageBit =
    s.ageYears === null
      ? 'age not recorded'
      : s.dateOfBirthPrecision === 'approximate'
        ? `~${s.ageYears}&nbsp;yr`
        : `${s.ageYears}&nbsp;yr${s.dateOfBirth ? ` (b.&nbsp;${h(dayParts(s.dateOfBirth)?.y ?? '')})` : ''}`
  // CUL-979 — THE HOUSEHOLD RIDES THE SIGNALMENT LINE. "Can she get at the other animal's
  // food?" is the first thing a vet running an elimination trial asks, and the cold read
  // named its absence the report's top withholding finding: the account held two cats and
  // the document's only trace of the second was three owner notes in an appendix table.
  // Stated where a clinician reads species and age, in that line's own register — a
  // fragment, not a box — and absent for a one-pet home (see `householdPhrase`).
  //
  // IT CARRIES ITS PROVENANCE, LIKE EVERYTHING ELSE ON THE PAGE. The cold read on this
  // build called it "the one unhedged clause on a page that tags every other fact's
  // source", and named the failure it invites: a pet that died or was rehomed and whose
  // profile was never archived prints as a current housemate, and a vet acts on it. So the
  // note says two things in the page's own words — this is the owner's record (the tag the
  // conditions line already uses), and it is the record NOW, not during the window (the
  // account cannot say when an animal arrived; `pets.created_at` is a profile date).
  const household = householdPhrase(s)
  const sig = [
    speciesLabel(s.species),
    s.breed ? h(s.breed) : 'breed not recorded',
    `${h(sexBit)}, ${h(neuterBit)}`,
    ageBit,
    ...(household ? [`${household} <span class="rnote">owner-recorded, as of this report</span>`] : []),
  ].join(' &middot; ')
  const ownerBit = s.ownerName ? `Owner: ${h(s.ownerName)}` : 'Owner: not recorded'
  const weightBit = s.latestWeight
    ? ` &middot; latest weight ${weightReadingText(s.latestWeight.kg)} on ${h(fmtDay(s.latestWeight.date))}`
    : ' &middot; no weigh-in recorded'

  // THE ACTIVE PROBLEM LIST BELONGS WITH THE SIGNALMENT (B-532, cold-read blocking).
  //
  // It lived in an Appendix B table row three pages back, and the cold read showed what that
  // costs on the one report shape nobody had rendered before: a completed, well-logged, clean-
  // looking venison trial with a falling itch curve, whose patient is a diagnosed atopic
  // Westie. "Atopic dermatitis (active)" reframes every number on page 1 — it is the competing
  // explanation for the falling curve — and page 1 never said it. Two careful readers took
  // opposite plans off that page, which is exactly the test the report has to pass.
  //
  // A pre-existing diagnosis is not a finding this report computed and is not rendered as one:
  // it is the patient's recorded history, stated where a clinician reads species, age and
  // weight, because that is the block that frames everything after it.
  const active = snap.provenance.conditions.filter((c) => c.status === 'active')
  const condBit =
    active.length > 0
      ? `<div class="cond"><b>Recorded conditions:</b> ${active
          // THE YEAR IS THE POINT. A condition diagnosed months or years before this window
          // is the reason the row belongs on page 1 at all, and a bare "Nov 14" reads as
          // in-window on a report that opens in May.
          .map((c) => `${h(c.name)}${c.diagnosedAt ? ` <span class="rnote">(since ${h(fmtDayYear(c.diagnosedAt))})</span>` : ''}`)
          .join(' &middot; ')} <span class="rnote">owner-recorded history, not a finding in this window</span></div>`
      : ''

  const scope = snap.scope
  return `
  <div class="ident">
    <div class="who">
      <div class="name">${h(s.name)}</div>
      <div class="sig">${sig}</div>
      <div class="wt">${ownerBit}${weightBit}</div>
      ${condBit}
    </div>
    <div class="rangebox">
      <div class="win num">${h(fmtRange(scope.startDate, scope.endDate))}</div>
      <div class="days">${num(scope.windowDays)}&nbsp;days &middot; ${num(snap.atAGlance.loggedDays)}&nbsp;days with a log</div>
      <div class="days">${lastEntryLine(snap)}</div>
      <div class="basis">${h(scopeBasisLabel(scope))}</div>
    </div>
  </div>${cherryPickDisclosure(snap)}${recordEdgeDisclosure(snap)}${truncationDisclosure(snap)}`
}

/**
 * CUL-975 — the record this report could not fully read, said on page 1.
 *
 * WHY IT IS HERE AND NOT IN A FOOTNOTE. The defect that produced this function was
 * undetectable by reading the document: a capped pull dropped every event after a date,
 * and every number on the page agreed with every other number because they all derived
 * from the same short set. Nothing contradicted anything. A completeness fact that a
 * careful reader cannot derive from the page has to be ON the page, beside the range it
 * qualifies — which is where the cherry-pick guard already sits, in the same register.
 *
 * WHAT IT DOES NOT SAY, and the reason. An earlier draft read "the rows that were read are
 * the most recently recorded, so anything missing is older than what is shown". The
 * `adversarial-reviewer` falsified both halves in the one case `events` can actually reach
 * this line: the shortfall there is a row SKIPPED AT A PAGE SEAM, not dropped off the old
 * end — measured with 556 older rows still on the page — and `events` is ordered by when an
 * incident OCCURRED, not by when it was recorded, so a backdated row logged minutes ago is
 * among the first to go. A disclosure that points the reader away from the window is worse
 * than none: it is a second false claim standing where the first one was.
 *
 * It also does not say "counts are minimums" and stop there. For `feeding_arrangements`,
 * `medications`, `conditions` and `diet_trials` a shortfall is not an under-count at all —
 * it is a MISSING CONFOUNDER, and a missing confounder makes a finding read more confident
 * than the record supports (a dropped shared-bowl arrangement un-caps a correlation's tier).
 * So the sentence names both directions: fewer than there were, and less context than there
 * was.
 *
 * PRESENT-ONLY, like every other disclosure on this page: an empty list renders NOTHING,
 * never "the full record was read". A clean bill of health nobody asked for is the
 * B-494 / G2 failure, and here it would also be the one sentence a reader would trust.
 */
export function truncationDisclosure(snap: ReportSnapshot): string {
  if (snap.incompletePulls.length === 0) return ''
  // Table names are OUR vocabulary, not a clinician's. An unmapped table falls back to
  // its own name rather than being dropped: a disclosure that silently omits what it
  // could not label is the absence this whole issue is about.
  const nouns = snap.incompletePulls.map((t) => TRUNCATION_NOUNS[t] ?? t)
  return `
  <div class="cherry"><b>Partial record.</b> Some of this pet's ${h(
    joinList(nouns),
  )} could not be read for this report. Treat the counts below as minimums, and note that context which would qualify a finding may be missing too.</div>`
}

/** The clinical noun for each table a pull can come up short on (CUL-975). */
const TRUNCATION_NOUNS: Record<string, string> = {
  events: 'logged events',
  event_ai_analysis: 'photo analyses',
  event_attachments: 'photos',
  weight_checks: 'weigh-ins',
  medication_administrations: 'medication doses',
  medications: 'medication courses',
  medication_items: 'medication names',
  feeding_arrangements: 'feeding arrangements',
  conditions: 'recorded conditions',
  diet_trials: 'diet trials',
  vet_visits: 'vet visits',
  // CUL-2770 — the contacts list's two pulls. A short read here can drop a "no exam" line, so it
  // is disclosed like any other (the section also says so in place).
  vet_contacts: 'vet contacts',
  vet_documents: 'vet document links',
  // CUL-979 — the household pull. A short read here is not an under-count of anything on
  // the page, it is a MISSING CONFOUNDER (the second animal), which is exactly the class the
  // sentence above names as "context which would qualify a finding".
  pets: 'household',
}

/** "a", "a and b", "a, b and c" — a list a clinician reads as a sentence. */
function joinList(items: string[]): string {
  if (items.length <= 1) return items[0] ?? ''
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`
}

/**
 * CUL-2283 — THE RECORD'S LAST ENTRY, ON EVERY REPORT, WHATEVER THE WINDOW.
 *
 * The range box said how many of the window's days had a log and nothing about the days after it.
 * On a hand-picked window closing Jun 19, made Jul 2, the box read "19 days · 19 days with a log"
 * and the thirteen days nobody logged anything were nowhere on the page. The last entry and its
 * distance from the REPORT date are a fact about the record, not the window, so they print on
 * every report: a window that runs to today and was logged today says "the day of this report".
 * Present on every report on purpose: a line that appears only when something is wrong teaches the
 * reader that its absence means all is well, and a record with no entry at all says so in words.
 */
export function lastEntryLine(snap: ReportSnapshot): string {
  const e = snap.atAGlance.recordEdge
  if (e.lastEntryDate === null || e.lastEntryDaysBeforeReport === null) return `No entry in the record read${futureNote(e)}`
  const d = e.lastEntryDaysBeforeReport
  const when = d === 0 ? 'the day of this report' : `${num(d)}&nbsp;day${d === 1 ? '' : 's'} before this report`
  // A daily look is not an entry in any count (CUL-891), but it is the owner writing something down:
  // a later one is named so "last entry" cannot read as "last word from the owner" (pass 1, finding 2).
  const look =
    e.lastLookDate !== null && e.lastLookDate > e.lastEntryDate
      ? `; last daily look ${h(fmtDayScopedTo(e.lastLookDate, snap.scope.endDate))}`
      : ''
  return `Last entry ${h(fmtDayScopedTo(e.lastEntryDate, snap.scope.endDate))}, ${when}${look}${futureNote(e)}`
}

/**
 * Rows dated after the report date, on every report (adversarial pass 2, R3): the window can run to
 * today and still not reach them, so without this a vomit dated two days ahead printed nowhere.
 */
function futureNote(e: RecordEdge): string {
  if (e.futureDatedEntries === 0) return ''
  // Its symptoms named on every basis (pass 3): on a default window this is the row's only trace.
  const sym =
    e.futureDatedSymptomEntries > 0
      ? `, ${num(e.futureDatedSymptomEntries)} of them ${e.futureDatedSymptomEntries === 1 ? 'a symptom' : 'symptoms'}`
      : ''
  return `; <b>${num(e.futureDatedEntries)} dated after this report${sym}</b>`
}

/** "Jun 19", or "Jan 3, 2027" when the day falls in another year than the range box states. */
export function fmtDayScopedTo(dayKey: string, windowEndKey: string): string {
  const y = dayParts(dayKey)?.y
  return y !== undefined && y !== dayParts(windowEndKey)?.y ? fmtDayYear(dayKey) : fmtDay(dayKey)
}

/**
 * CUL-2283 — A WINDOW THAT ENDS BEFORE THE REPORT DATE SAYS WHAT CAME AFTER IT.
 *
 * Only a hand-picked window can end before the report date (every default basis runs to today), and
 * the cherry-pick guard above it speaks only when SYMPTOM entries fall outside: a window closing on
 * the last day anyone logged had no line at all. Three records, three sentences, never one:
 *   - nothing logged after the window: the silence runs to the report, and is named in days;
 *   - entries after it, none a symptom entry: said as exactly that, and followed by "not read on this
 *     report", because a meal logged as refused is not a symptom entry and "no symptoms after it"
 *     alone would read as quiet days for a cat who stopped eating;
 *   - symptom entries after it: their count, beside the guard that names the most recent.
 * Present-only: a window that runs to the report date renders nothing here.
 */
export function recordEdgeDisclosure(snap: ReportSnapshot): string {
  const e = snap.atAGlance.recordEdge
  if (e.windowEndDaysBeforeReport <= 0) return ''
  const end = snap.scope.endDate
  // The close date carries its year when the report falls in another year (pass 1, finding 6).
  const lead = `<b>Window ends before this report.</b> It closes ${h(fmtDayScopedTo(end, e.reportDate))}, ${dayCount(
    e.windowEndDaysBeforeReport,
  )} before the report date.`
  // "Counted or flagged", not "read": the header's latest weight can be after the window (pass 3).
  const notRead = ` Nothing after ${h(fmtDay(end))} is counted or flagged on this report.`
  const parts: string[] = [lead]
  if (e.afterWindowEntries === 0) {
    if (e.lastEntryDate === null || e.lastEntryDaysBeforeReport === null) {
      parts.push(' Nothing is logged in the record read for this report.')
    } else {
      const what = e.lastLookDate !== null && e.lastLookDate > e.lastEntryDate ? 'no meal, symptom or other entry' : 'no entry of any kind'
      parts.push(
        ` Nothing logged after ${h(fmtDayScopedTo(e.lastEntryDate, end))}: ${what} in the ${dayCount(
          e.lastEntryDaysBeforeReport,
        )} before this report.`,
      )
    }
  } else {
    const through = e.afterWindowLastDate === null ? '' : `, through ${h(fmtDayScopedTo(e.afterWindowLastDate, end))}`
    parts.push(
      ` ${num(e.afterWindowEntries)} entr${e.afterWindowEntries === 1 ? 'y was' : 'ies were'} logged after it${through}.`,
    )
    // INTAKE FIRST, in bold, over its whole denominator (adversarial passes 1 and 2): a refused meal
    // is not a symptom entry, and an unrated meal is not an eaten one.
    if (e.afterWindowMeals > 0) {
      const short =
        e.afterWindowMealsNotFinished > 0
          ? `<b>${num(e.afterWindowMealsNotFinished)} not finished${
              e.afterWindowMealsRefused > 0 ? `, ${num(e.afterWindowMealsRefused)} of them refused` : ''
            }</b>`
          : e.afterWindowMeals > e.afterWindowMealsUnrated
            ? `${num(e.afterWindowMeals - e.afterWindowMealsUnrated)} rated finished`
            : 'none with an intake rating'
      const unrated =
        e.afterWindowMealsUnrated > 0 && e.afterWindowMeals > e.afterWindowMealsUnrated
          ? `; ${num(e.afterWindowMealsUnrated)} with no intake rating`
          : ''
      parts.push(` Of ${num(e.afterWindowMeals)} meal${e.afterWindowMeals === 1 ? '' : 's'}: ${short}${unrated}.`)
    }
    if (e.afterWindowDosesNotGiven > 0) {
      parts.push(
        ` <b>${num(e.afterWindowDosesNotGiven)} dose${e.afterWindowDosesNotGiven === 1 ? ' was' : 's were'} missed, refused or partly given.</b>`,
      )
    }
    if (e.afterWindowObservations > 0) {
      // The owner's own observations lead the symptom count (pass 3): "none is a symptom entry" over
      // a logged collapse read as "nothing clinical".
      parts.push(
        ` <b>${num(e.afterWindowObservations)} ${
          e.afterWindowObservations === 1 ? 'is an observation' : 'are observations'
        } the owner wrote in their own words.</b>`,
      )
    }
    parts.push(
      e.afterWindowSymptomEntries === 0
        ? ` None is ${e.afterWindowObservations > 0 ? 'on the report&rsquo;s symptom list' : 'a symptom entry'}.`
        : ` <b>${num(e.afterWindowSymptomEntries)} ${e.afterWindowSymptomEntries === 1 ? 'is a symptom entry' : 'are symptom entries'}.</b>`,
    )
  }
  if (e.afterWindowLookDays > 0) {
    // The answers, not just the days (pass 2, R1): "answered on 11 days" over eleven days of "hiding,
    // won't touch food" read as an owner who watched and saw nothing.
    const marked =
      e.afterWindowLookDaysMarked > 0
        ? ` <b>On ${dayCount(e.afterWindowLookDaysMarked)} the owner marked something.</b>`
        : ''
    const unread = e.afterWindowLookDaysUnread > 0 ? ` On ${dayCount(e.afterWindowLookDaysUnread)} the answer could not be read.` : ''
    parts.push(` Daily looks were answered on ${dayCount(e.afterWindowLookDays)} after ${h(fmtDay(end))}.${marked}${unread}`)
  }
  if (e.futureDatedEntries > 0) {
    parts.push(
      ` <b>${num(e.futureDatedEntries)} entr${e.futureDatedEntries === 1 ? 'y is' : 'ies are'} dated after the report date${
        e.futureDatedLastDate === null ? '' : ` (latest ${h(fmtDayScopedTo(e.futureDatedLastDate, end))})`
      }${e.futureDatedSymptomEntries > 0 ? `, ${num(e.futureDatedSymptomEntries)} of them ${e.futureDatedSymptomEntries === 1 ? 'a symptom entry' : 'symptom entries'}` : ''}.</b>`,
    )
  }
  if (e.afterWindowEntries > 0 || e.afterWindowLookDays > 0 || e.futureDatedEntries > 0) parts.push(notRead)
  return cherry(parts.join(''))
}

/** "1 day", "13 days" — the number in the report's numeral span. */
function dayCount(n: number): string {
  return `${num(n)} day${n === 1 ? '' : 's'}`
}

function cherry(body: string): string {
  return `
  <div class="cherry">${body}</div>`
}

/** §6 cherry-pick guard — only on a custom window with out-of-window events. */
export function cherryPickDisclosure(snap: ReportSnapshot): string {
  const sc = snap.scope
  if (!sc.isCustomOverride || sc.outOfWindowSymptomCount <= 0) return ''
  // B-613 — THE TYPE, NOT JUST THE DATE. Two cold reads ranked its absence top of the
  // non-blocking list on the same reasoning: "5 symptom events fall outside this window
  // (most recent May 28)" is read as bookkeeping about the window, while naming the sign
  // is read as a fact about the patient. On a completed elimination whose window closes
  // eleven days early, that is the difference between "the trial held to the end" and
  // "she relapsed in the final week" — and the type was already in hand one line above
  // the counter, dropped for no reason but that nothing carried it.
  //
  // The noun is lowercased into the parenthetical (the file's own convention for
  // symptomLabel inside a sentence) and the date is year-scoped, because this date is
  // out-of-window by construction and the range box above it always states a year.
  const recent = sc.outOfWindowMostRecent
    ? ` (most recent: ${
        sc.outOfWindowMostRecentType ? `${h(symptomLabel(sc.outOfWindowMostRecentType).toLowerCase())}, ` : ''
      }${h(fmtLocalDayScoped(sc.outOfWindowMostRecent, snap.timezone, sc.endDate))})`
    : ''
  // WHICH SIDE, WHEN THE CROP HAS TWO (B-600, cold read round 11). A one-ended crop is
  // adequately served by a scalar — everything excluded is on the side the reader can
  // infer. A hand-picked window can crop both ends, and there the same sentence hides
  // the difference between five events the reader already knows predate the window and
  // five sitting in the days AFTER it: on a completed trial reported through a window
  // closing eleven days early, the excluded tail is the part the trial is read on, and
  // the page's visible trend ended on a zero week.
  //
  // This guard is advertised by name ("shown so nothing is cropped to a good week"), so
  // B-494's rule binds it — an advertised guard reads as a complete one.
  const split =
    sc.outOfWindowBefore > 0 && sc.outOfWindowAfter > 0
      ? ` &mdash; ${num(sc.outOfWindowBefore)} before it and <b>${num(
          sc.outOfWindowAfter,
        )} after it</b>`
      : ''
  return `
  <div class="cherry"><b>Custom range.</b> ${num(sc.outOfWindowSymptomCount)} symptom event${
    sc.outOfWindowSymptomCount === 1 ? '' : 's'
  } fall outside this window${split}${recent} — shown so nothing is cropped to a good week.</div>`
}

/**
 * B-613 — WHAT WAS LOGGED IN THE TRIAL DAYS THIS WINDOW CROPS.
 *
 * The sentence this attaches to says how MANY trial days fall outside the report. It was
 * the only thing on the page that knew the view was partial, and it could not say whether
 * the missing part was quiet or the part where everything happened. A vet handed "42 trial
 * days fall before it" has been told the size of a hole and nothing about its contents.
 *
 * WHY IT IS HERE AND NOT IN THE PAGE-1 GUARD. That guard leads "Custom range." and closes
 * "shown so nothing is cropped to a good week" — an owner's question about an owner's
 * choice. The window that produces this is `since_visit`, which the APP picked and which
 * truncates a long trial by construction, so the cherry-pick register would accuse an
 * owner of a crop they did not make. This is a completeness fact about the block's own
 * subject, so it is stated in the block, in the sentence that already re-scopes every
 * number under it.
 *
 * ⚠️ PRESENT-ONLY, AND THAT IS A RULE HERE, NOT A DEFAULT. A zero renders NOTHING — never
 * "no symptom events were logged in those days". The cropped days are typically days the
 * owner was not yet logging (they start at the vet's directive), so an absence sentence
 * would convert "we hold no record" into "nothing happened" on the exact span the report
 * admits it cannot see. That is the diet-trial G2 rule (the negative claim is deleted from
 * the product at every coverage) and B-494's finding in one move. Silence here is not a
 * gap: it attaches to a sentence that has just said the view is partial.
 *
 * "At least N" when the pull did not reach the trial's start — the count is then a floor
 * and says so, the same register §5.2 uses for off-diet exposures.
 *
 * ⚠️ IT IS A CLAUSE, NOT A SENTENCE, AND THE POSITION IS THE REASON. Written as its own
 * sentence after the block's bolded scoping rule, its "those days" had to reach back over
 * an intervening sentence to find "42 trial days fall before it" — a dangling referent on
 * a page a vet scans in sixty seconds. It now joins the day count directly, so the number
 * of cropped days and what was logged in them are one statement, and the bold rule still
 * closes the row. `outsideDays` is passed rather than re-derived because the pronoun
 * agrees with the DAYS, not with the event count: one cropped day holding two vomits is
 * "that day", not "those days".
 */
function trialCropSymptomClause(snap: ReportSnapshot, outsideDays: number): string {
  const c = snap.scope.trialCropSymptoms
  if (!c || c.count <= 0) return ''
  // THE MIX. With more than one sign present the tally carries the types and the
  // most-recent clause only has to say WHICH one was last; with a single type the tally
  // already said it, so repeating it two words later is noise.
  //
  // ONE PARENTHETICAL, NOT A SECOND EM-DASH. The host sentence already spends its dash on
  // "a trial that has run 73 — 42 trial days fall before it"; a second one two clauses
  // later, doing a different job, is what turns a dense clinical line into a list nobody
  // finishes. The page-1 guard uses the same parenthetical shape for the same fact.
  const parts: string[] = []
  if (c.byType.length > 0) {
    parts.push(
      c.byType.map((t) => `${num(t.count)} ${h(symptomLabel(t.type).toLowerCase())}`).join(', '),
    )
  }
  // With more than one sign present the tally carries the types and this only has to say
  // WHICH was last; with a single type the tally already said it two words earlier.
  const namedType = c.byType.length > 1 && c.mostRecentType
    ? `${h(symptomLabel(c.mostRecentType).toLowerCase())}, `
    : ''
  // The date is out-of-window by construction, so it carries its year whenever that is not
  // the window's — CUL-69, and the reason the trial case needs it more than the page-1 box
  // does: a stale-active trial (B-422's steady state) puts these days a year or more back.
  if (c.mostRecentIso) {
    parts.push(
      `most recent${namedType ? ': ' : ' '}${namedType}${h(
        fmtLocalDayScoped(c.mostRecentIso, snap.timezone, snap.scope.endDate),
      )}`,
    )
  }
  const detail = parts.length > 0 ? ` (${parts.join('; ')})` : ''
  const atLeast = c.countIsFloor ? 'at least ' : ''
  return `, and ${atLeast}<b>${num(c.count)} symptom event${c.count === 1 ? '' : 's'}</b> ${
    c.count === 1 ? 'was' : 'were'
  } logged ${outsideDays === 1 ? 'on that day' : 'in those days'}${detail}`
}

/**
 * B-613 — HOW MUCH OF THE CROPPED STRETCH THE OWNER WAS LOGGING, stated ONLY when the
 * answer subtracts confidence.
 *
 * The cold read asked for a denominator: "5 symptom events in 42 days" is a rate if those
 * days were tracked and an unknown if they were not, and the clause could not say which.
 * The first cut answered it symmetrically — "Meals were logged on 42 of those 42 days" —
 * and the adversarial pass broke it on the patient this report exists for.
 *
 * ⚠️ THE COUNTEREXAMPLE, BECAUSE IT IS THE WHOLE REASON THIS FUNCTION IS SHAPED LIKE THIS.
 * A cat whose 42 cropped trial days hold 42 REFUSALS of the prescribed diet, 42 off-diet
 * feedings and 5 vomits, with `safetyFlags: []`. Every one of those refusals and feedings
 * is invisible on this page — the block's exposure counts are window-scoped and appendix C
 * is too — so the only thing the clause can name is the 5 vomits. Adding "42 of 42 days
 * logged" beside it told the reader the stretch was completely tracked AND completely
 * accounted for, and turned a report that had honestly admitted a hole into one asserting
 * the hole was filled. Before the change that record said only "42 trial days fall before
 * it"; after it, it reassured. A completeness ratio next to a partial enumeration is a
 * claim about the enumeration, whatever it is a ratio OF.
 *
 * So it renders the un-logged days and nothing else: silence here can only ever mean "no
 * caveat to add", never "the record is complete", and the sentence can only move a reader
 * toward doubt. The legend carries the scope (symptom events only; feedings and doses in
 * those days are counted nowhere), which is where the other half of that defect lived.
 *
 * ONE PREDICATE. Non-treat meal days, matching `computeTrialFacts`'s coverage definition
 * exactly — the first cut counted any `event_type='meal'`, so a cropped head holding one
 * treat a day and no actual meal rendered "logged on 42 of 42" beside a coverage line
 * built by excluding treats. Two conventions, same words, same row, diverging toward
 * "well tracked": the §5.3 rule, and the specific error `lib/dietTrial.ts` documents at
 * its own coverage predicate ("a single logged treat on day 9 erased eight untracked days
 * from the DENOMINATOR").
 */
/**
 * Un-logged days in the cropped stretch, or 0. ONE expression, read by the sentence and by
 * the legend gate — B-599: a legend may not explain a line the page does not carry, nor
 * leave one it does carry unexplained, and the two drifted the moment the density sentence
 * stopped being gated on the symptom count (the legend still keyed on it, so a crop with
 * zero symptoms and 34 dark days rendered the line with nothing explaining its scope).
 * A second copy of this arithmetic is how that reopens.
 */
function trialCropUnloggedDays(snap: ReportSnapshot): number {
  const c = snap.scope.trialCropSymptoms
  if (!c || c.cropDays <= 0) return 0
  return Math.max(0, c.cropDays - c.mealLoggedDaysInCrop)
}

/** Does the trial-crop disclosure put ANYTHING on the page? The legend gate reads this. */
export function trialCropDisclosureRenders(snap: ReportSnapshot): boolean {
  const c = snap.scope.trialCropSymptoms
  return c !== null && (c.count > 0 || trialCropUnloggedDays(snap) > 0)
}

function trialCropDensitySentence(snap: ReportSnapshot): string {
  const c = snap.scope.trialCropSymptoms
  // NOT GATED ON THE SYMPTOM COUNT. This is a fact about the RECORD, not about the
  // patient, so it is the one thing here that stays sayable when the crop holds no
  // symptoms at all: "42 days nobody logged" and "42 days logged and genuinely quiet"
  // are different findings, and gating this on `count > 0` rendered them identically —
  // as nothing. Suppressing a coverage fact is the reassuring direction, and it is the
  // one direction this block may not go quiet in.
  //
  // Nor is it gated on `countIsFloor` — where the pull fell short, days it never reached
  // count as un-logged, so the number can only be OVERSTATED, which is the safe side.
  //
  // ⚠️ IT IS PHRASED AS A FACT ABOUT THIS REPORT, in one form, for exactly that reason.
  // "No meal is logged on N days" is read as a fact about the owner's RECORD, and under a
  // short pull that is a claim this document cannot support — it holds no log for those
  // days, which is not the same thing. Branching the wording on `countIsFloor` would put
  // two registers on one sentence; saying what the report HOLDS is true in both cases.
  //
  // An honest note on what this can and cannot claim: rendering only the un-logged days
  // means no fully-covered crop ever carries a completeness ratio, which is the defect
  // that cost this sentence a rewrite. It does NOT mean the sentence is incapable of
  // reassuring — "1 of those 42 days" conveys the other 41 — and a denominator that hid
  // its complement would not be a denominator. What bounds that residual is the noun:
  // the count is of MEAL LOGS, and the legend and the clause both say the enumeration
  // above it is of symptom events only.
  if (!c || c.cropDays <= 0) return ''
  const unlogged = trialCropUnloggedDays(snap)
  if (unlogged <= 0) return ''
  // A one-day crop takes the pronoun, never "1 of those 1 days".
  if (c.cropDays === 1) return ` This report holds no meal log for that day.`
  return ` This report holds no meal log for <b>${num(unlogged)} of those ${num(
    c.cropDays,
  )} days</b>.`
}

/**
 * The safety-leads slot (§3.1, §5.3). Renders ONLY when flags are present — an empty
 * array returns '' (never a fabricated "all clear"). Mono-prominent: heavy border +
 * weight, never colour.
 */
/**
 * THE CHECKS THAT RAN AND DID NOT FLAG (CUL-2003). The band showed only what fired, so a vet
 * scanning it could not tell "the ongoing and getting-worse checks ran and stayed under their
 * floors" from "they never ran" — on the demo record, a rising, three-week vomiting course under
 * a band holding only the intake flag read as "intake is the only concern". Each check is named
 * with the floor it applies, and every one carries "not ruled out" in the same sentence:
 * absence ≠ wellness (§5.3), so this line is never a clearance. Null when nothing ran.
 */
export function safetyChecksText(snap: ReportSnapshot): { lead: string | null; rest: string[] } | null {
  const checks = snap.safetyChecks
  if (checks.length === 0) return null
  const lower = (t: string): string => h(symptomLabel(t).toLowerCase())
  const span = (d: number): string => (d % 7 === 0 ? `${num(d / 7)} or more weeks` : `${num(d)} or more days`)
  const weeks = (d: number): string => (d % 7 === 0 ? `${num(d / 7)} weeks` : `${num(d)} days`)
  const notTriggered: string[] = []
  const rest: string[] = []
  // CUL-2101, same class: the ongoing check's count and its "latest within N days" floor both run
  // to the window end, so "0 episodes in the last 8 weeks" over eight weeks nobody logged read as a
  // quiet course. The tail is named inside the count it qualifies.
  const tail = unloggedTailOf(snap.atAGlance)
  const seenTail = tail === null ? '' : `; ${nothingLoggedFor(tail)}`
  // CUL-2348: the getting-worse windows run back from the report's `now`, not from the record's
  // last day, so each names the day it ends on; its numbers are logged days, never episodes.
  // CUL-2368: and both instants. Each window is `windowDays` × 24h back from the detection `now`,
  // so it starts partway through a day; "the 7 days to Jul 2" alone reads as Jun 26 to Jul 2, and a
  // vet counting those calendar days can see a rise the check never measured under "did not
  // trigger". Naming only the end is not enough either: across a clock change the start sits an
  // hour off the end's wall-clock time (adversarial pass 1), so every window is named start to end,
  // each instant formatted on its own. Copy-only stopgap; whether the engine moves to owner-local
  // calendar weeks is the PM's ruling. Null instants (an unparseable `now`) keep the date alone.
  const at = (iso: string): string =>
    `${h(fmtLocalTime(iso, snap.timezone))} on ${h(fmtDayScopedTo(localDayKeyOf(iso, snap.timezone), snap.scope.endDate))}`
  const weekOf = (
    c: Extract<SafetyCheck, { kind: 'worsening' }>,
    startIso: string | null,
    endIso: string | null,
    endKey: string,
  ): string =>
    startIso && endIso
      ? `the ${num(c.windowDays)} days from ${at(startIso)} to ${at(endIso)}`
      : `the ${num(c.windowDays)} days to ${h(fmtDayScopedTo(endKey, snap.scope.endDate))}`
  const current = (c: Extract<SafetyCheck, { kind: 'worsening' }>): string => weekOf(c, c.priorEndIso, c.endIso, c.endDate)
  const prior = (c: Extract<SafetyCheck, { kind: 'worsening' }>): string =>
    weekOf(c, c.priorStartIso, c.priorEndIso, c.priorEndDate)
  for (const c of checks) {
    if (c.kind === 'ongoing') {
      const floors = `it triggers at ${num(c.minEpisodes)} or more episodes over ${span(c.minSpanDays)}, in ${num(
        c.minActiveWeeks,
      )} separate weeks, the latest within ${num(c.ongoingRecencyDays)} days`
      // The OBSERVED count beside the floor, over the span the engine actually saw: its lookback,
      // or this report's window when that is shorter (it is handed only the window's entries).
      // A near miss in an undercounted record is the thing a vet most needs to see (cold read 4).
      // When the tail covers the whole span the check saw, its count was taken over no logged day
      // at all: "0 episodes in the last 8 weeks" is not a measurement and is not printed as one
      // (cold read 2 on CUL-2101).
      const seenSpan = Math.min(c.windowDays, c.lookbackDays)
      const seen =
        // Only when the check saw nothing: its lookback is 24-hour steps, so a tail landing on the
        // lookback's first day can still hold an episode it counted (adversarial pass 2).
        tail !== null && tail.days >= seenSpan && c.episodes === 0
          ? `none of ${
              c.windowDays < c.lookbackDays ? `this ${num(c.windowDays)}-day report` : `the last ${weeks(c.lookbackDays)}`
            } was logged: ${nothingLoggedFor(tail)}`
          : // CUL-2348: the count names the logged days it covers, so a record that began four
            // days ago never reads as eight weeks of watching.
            `${num(c.episodes)} episode${c.episodes === 1 ? '' : 's'} in ${num(c.loggedDays)} logged day${
              c.loggedDays === 1 ? '' : 's'
            } of ${
              c.windowDays < c.lookbackDays
                ? `this ${num(c.windowDays)}-day report, all the check could see`
                : `the last ${weeks(c.lookbackDays)}`
            }` + seenTail
      if (c.state === 'not_triggered') notTriggered.push(`ongoing ${lower(c.symptomType)} (${seen}; ${floors})`)
      else if (c.state === 'window_short')
        rest.push(
          `Ongoing ${lower(c.symptomType)}: not checked, because this ${num(c.windowDays)}-day report is shorter than the ${weeks(
            c.minSpanDays,
          )} the check needs.`,
        )
      else
        rest.push(
          `Ongoing ${lower(c.symptomType)}: not checked, too few episodes or logged days to measure a course (${seen}).`,
        )
    } else if (c.state === 'not_flagged') {
      notTriggered.push(
        `${lower(c.symptomType)} getting worse (it triggers at ${num(c.minEpisodes)} or more in ${current(
          c,
        )}, and more, or on more days (counted in UTC), than ${prior(c)}${seenTail})`,
      )
    } else if (c.state === 'below_card_floor') {
      rest.push(
        `${h(symptomLabel(c.symptomType))} getting worse: did not trigger, but a sign on this record rose over ${current(c)} below the ${num(c.minEpisodes)} the flag needs${seenTail}.`,
      )
    } else if (c.state === 'too_few_days') {
      rest.push(
        // Logged days here are the engine's UTC days too (`loggingDaysInWindow`), and the ongoing
        // clause beside it counts local days: the unit is said (adversarial pass 2).
        `${h(symptomLabel(c.symptomType))} getting worse: not checked, too few days logged to compare, counted in UTC (${num(
          c.currentLoggingDays,
        )} of ${current(c)} logged, ${num(c.priorLoggingDays)} of ${prior(c)}; it needs ${num(
          c.minLoggingDays,
        )} logged days in each).`,
      )
    } else {
      rest.push(
        `${h(symptomLabel(c.symptomType))} getting worse: not assessed on its own, because the check reports only the steepest rise.`,
      )
    }
  }
  // The checks read the same occurred-at times CUL-2001 discloses; a record entered late may hold
  // fewer episodes than happened, and a check under its floor on such a record is weaker still.
  const late = snap.symptoms.filter(
    (s) => s.lateLogged !== null && checks.some((c) => c.symptomType === s.type),
  )
  if (late.length > 0) {
    rest.push(
      `${late.map((s) => h(symptomLabel(s.type))).join(' and ')} entries were logged late, so these checks may have counted fewer than happened.`,
    )
  }
  return {
    lead: notTriggered.length > 0 ? `${notTriggered.join('; ')}.` : null,
    rest,
  }
}

function safetyBand(snap: ReportSnapshot): string {
  const flags = snap.safetyFlags
  const checked = safetyChecksText(snap)
  // "Ran and did not trigger", never "checked": the cold read took a boxed CHECKED tag beside a
  // real flag as "checked, OK". Each clause carries the count it saw against the floor it needs.
  const body =
    checked === null
      ? null
      : [checked.lead === null ? '' : `Ran and did not trigger, which does not rule these out: ${checked.lead}`, ...checked.rest]
          .filter((x) => x !== '')
          .join(' ')
  if (flags.length === 0) {
    // No flag fired: still no band and no "all clear" (§5.3). The checks are named in a muted,
    // unboxed line where the band would sit, so "nothing flagged" reads as "these ran and stayed
    // under their floors", never as "nothing to look at" (PM ruling, 2026-10-19).
    // Never "No safety flag": the band only shows what this report renders as a flag, and a
    // statement of none was false the first time a finding it does not carry fired (pass 2, Q1).
    if (body === null) return ''
    return `
  <div class="limit checked">${body}</div>`
  }
  const rows = flags.map((f) => safetyFlagRow(f, snap, flagRow, V1_FLAG_POINTERS, true)).join('') + (body === null ? '' : flagRow('Not triggered', body))
  const warnIcon = `<svg viewBox="0 0 24 24" fill="#16181d" aria-hidden="true"><path d="M12 2 L23 21 H1 Z"/><rect x="11" y="9" width="2" height="6" fill="#fff"/><rect x="11" y="16.5" width="2" height="2" fill="#fff"/></svg>`
  return `
  <div class="safetyband">
    <div class="h">${warnIcon} Safety — flags for review</div>
    ${rows}
  </div>`
}

function flagRow(tag: string, body: string): string {
  // The type chip leads the line INLINE (not a fixed-width left column) — the same two-column-reads-
  // messy fix applied to the diet section (PM). The body flows full-width after/under the chip.
  return `<div class="flag"><span class="tag">${h(tag)}</span> ${body}</div>`
}

/**
 * The safety-band photo lead (PR 7, §2/§3.1): a safety-flagged photo (blood/foreign) also LEADS
 * the safety band on page 1, so the frame the flag is about is impossible to miss (prominence is
 * orthogonal to Appendix E inclusion). Renders the embedded thumbnails for the flagged incidents,
 * pointing to their full appendix entry. Only photos actually embedded (dataUri set) show here —
 * a photo whose server-side fetch failed still leaves its flag TEXT leading the band (the flag is
 * a fact independent of the image), just without a thumbnail. Photos never carry an n=1 verdict.
 *
 * The data URI is server-generated base64 over a fixed media-type allowlist (index.ts) — NOT owner
 * text — and the base64 alphabet contains none of h()'s escaped characters, so it is interpolated
 * directly (escaping a multi-hundred-KB string per photo would be pure waste); every owner-entered
 * string in this file still flows through h().
 */
function safetyBandThumbs(snap: ReportSnapshot, eventIds: string[]): string {
  const ids = new Set(eventIds)
  const photos = snap.incidentPhotos.filter((p) => ids.has(p.eventId) && p.dataUri)
  if (photos.length === 0) return ''
  const imgs = photos.map((p) => `<img class="sbthumb" src="${p.dataUri}" alt="" />`).join('')
  return `<div class="sbthumbs">${imgs}<span class="sbthumbnote">Full photo${
    photos.length === 1 ? '' : 's'
  } in appendix&nbsp;${photosAppendixLetter(snap)} (incident photos).</span></div>`
}

/**
 * Does ANY chronicity flag on this report reach back past its own counts (CUL-69)? ONE predicate,
 * read by the flag row's year switch AND appendix F's legend gate — they must agree, or the page
 * explains a line it does not carry, or carries one it does not explain (the §5.3 one-predicate
 * rule, and the reason the legend gate is not a second copy of this test).
 *
 * BAND-scoped rather than row-scoped, which is what the year switch needs. Scoped per row, a band
 * carrying two chronic courses — one reaching back, one not — printed the SAME window-open date
 * two ways two lines apart ("This window opens May 7, 2026" above "This window opens May 7"),
 * reachable on a ~57–64 day window. That is the B-532/HR-7 "one page, two renders of one fact"
 * class, which this report has paid for before; a row gaining a year it did not need is merely
 * more explicit.
 */
export function chronicityRecordPrecedesCounts(snap: ReportSnapshot): boolean {
  return snap.safetyFlags.some(
    (f) =>
      f.kind === 'chronicity' &&
      Number.isFinite(Date.parse(f.firstLoggedIso)) &&
      Number.isFinite(Date.parse(f.firstOnsetIso)) &&
      Date.parse(f.firstLoggedIso) < Date.parse(f.firstOnsetIso),
  )
}

// CUL-2290 — exported for v2 sheet 1 (`documentV2.ts`), which prints every band finding through
// THIS function so the v2 band can never word a flag differently from v1 (the superset invariant,
// spec v2 §12). `row` lays the (tag, body) pair out; v1 passes its own `flagRow`, so v1's bytes are
// unchanged.
/**
 * Where a flag row sends the reader for the detail behind it (CUL-2350). Each value is a whole
 * phrase, so a document that prints the detail under another name swaps the phrase and keeps
 * every other word of the row. v1 names its appendices (`V1_FLAG_POINTERS`, the default, so the
 * v1 page is byte-identical); v2 names the sheet that prints the same table
 * (`documentV2.ts` `v2FlagPointersOf`). The superset test swaps exactly these phrases and nothing
 * else, so no other word of a v1 flag can differ on v2.
 */
export interface FlagPointers {
  /** Where the intake ratings are: "Intake ratings in appendix E." */
  mealsIn: string
  /** Where the meal-by-meal rows are: "Meal-by-meal detail in appendix E (meals & intake)." */
  mealsDetailIn: string
  /** Who lists the window's entries: "appendix A lists this window's entries, including those before then". */
  logLists: string
  /** The incident red flag's pointer, or null where the document prints no incident photos. */
  incidents: string | null
}

export const V1_FLAG_POINTERS: FlagPointers = {
  mealsIn: 'in appendix&nbsp;E',
  mealsDetailIn: 'in appendix&nbsp;E (meals &amp; intake)',
  logLists: 'appendix&nbsp;A lists',
  incidents: 'see the incident appendix',
}

/**
 * The same idea for the detail sections v2's back sheets reuse word for word (CUL-2293): the
 * characteristics, the meals introduction and the photo introduction each point at an appendix
 * by letter. v1 passes `V1_SECTION_POINTERS` (byte-identical); v2 passes null for an appendix it
 * does not print yet, and the sentence that pointed there is left out whole, never re-pointed at
 * a page that is not in the document.
 */
export interface SectionPointers {
  /** The event log: "Per-incident detail in appendix A." Null where no event log prints. */
  eventLog: string | null
  /** "Free-fed food is in appendix B and treats in appendix C". Null where neither prints. */
  freeFedAndTreats: string | null
}

export const V1_SECTION_POINTERS: SectionPointers = {
  eventLog: 'appendix&nbsp;A',
  freeFedAndTreats: 'Free-fed food is in appendix&nbsp;B and treats in appendix&nbsp;C',
}

export function safetyFlagRow(
  f: SafetyFlag,
  snap: ReportSnapshot,
  row: (tag: string, body: string) => string = flagRow,
  ptr: FlagPointers = V1_FLAG_POINTERS,
  // CUL-2529: v1's band only. The weight flag's recency and intake coverage, and the refusal flag's
  // named feedings, are v1 sheet-1 fixes; v2's sheet 1 and the AI lead's fact table read this same
  // row and stay byte-identical until v2 adopts them (filed against v2's go-live).
  v1FirstSheet = false,
): string {
  const tz = snap.timezone
  switch (f.kind) {
    case 'present_blood': {
      const n = f.incidents.length
      const dates = f.incidents.map((i) => fmtLocalDay(i.occurredAt, tz)).join(', ')
      const anyFresh = f.incidents.some((i) => i.kind === 'fresh_red')
      const noun = f.source === 'stool' ? 'stool incident' : 'vomiting incident'
      // Blood-kind phrase — with anatomy correct per source. Vomit: fresh vs coffee-ground (digested).
      // Stool: fresh_red = haematochezia (lower-GI / large-bowel); dark_tarry = melena (digested,
      // often UPPER-GI — the anatomy the §3.7 line originally inverted; vet-report-cold-read PR 7).
      let kindPhrase: string
      if (f.source === 'stool') {
        const anyDark = f.incidents.some((i) => i.kind === 'dark_tarry')
        kindPhrase = anyFresh && anyDark
          ? 'possible blood — fresh red (haematochezia, lower-GI) and black/tarry (possible melena — digested blood, often upper-GI)'
          : anyFresh && f.incidents.every((i) => i.kind === 'fresh_red')
            ? 'possible fresh (red) blood — haematochezia, a lower-GI (large-bowel) sign'
            : anyDark && f.incidents.every((i) => i.kind === 'dark_tarry')
              ? 'possible black/tarry stool — melena (digested blood, often upper-GI)'
              : anyDark || anyFresh
                ? 'possible blood (fresh and/or black/tarry)'
                : 'possible blood (subtype unread)'
      } else {
        kindPhrase = anyFresh
          ? f.incidents.every((i) => i.kind === 'fresh_red')
            ? 'possible fresh (red) blood'
            : 'possible blood (fresh and/or digested)'
          : 'possible coffee-ground (digested) blood'
      }
      return row(
        'Possible blood',
        // R2-6 — attribute to the mechanism ("automated photo analysis"), never the brand ("a photo
        // Culprit flagged"). This originally guarded an app-name/patient-name collision (both "Nyx");
        // with the brand now "Culprit" the collision is gone, but mechanism-not-brand is still the
        // correct clinical voice, so the attribution stands. R2-4 — the AI provenance sentence
        // collapses into the uniform badge; the present-only qualifier stays.
        // PR 7 — the flagged photo also leads the band (thumbnail), impossible to miss.
        `<b>${num(n)} ${noun}${n === 1 ? '' : 's'} (${h(dates)})</b> — ${h(kindPhrase)} on automated photo analysis. ${aiBadge()} Shown because it is present; a photo cannot exclude bleeding.${safetyBandThumbs(
          snap,
          f.incidents.map((i) => i.eventId),
        )}`,
      )
    }
    case 'present_foreign': {
      const n = f.incidents.length
      const notes = f.incidents.map((i) => i.note).filter((x): x is string => !!x)
      // The stored note usually ends with its own terminal punctuation — appending an
      // unconditional "." printed "…is notable.." on the first real artifact.
      const note0 = notes.length ? notes[0].trim() : ''
      // CUL-2357 — WHOSE WORDS. `foreign_material_note` is written by `analyze-vomit`, and the
      // owner can overwrite it from the incident screen ("What was it?", `saveVomitFieldEdits`),
      // which stamps `edited_at`. "Owner/AI note" left a vet unable to tell which they were reading;
      // calling every note the model's (this PR's first cut, adversarial pass 1) printed an owner's
      // "just grass, he's fine" with the machine's authority on the safety band. So the label
      // follows the incident's own `edited` bit, and where the record cannot say, it says both.
      const noteIncident = f.incidents.find((i) => !!i.note && i.note.trim() === note0)
      // A COLLAPSED BOUT IS UNKNOWN (adversarial pass 2, QUIET). `edited` is the best-status
      // member's (`pickIncidentAnalysis`) while the note is the first member that read foreign
      // material (`unionPresentFlags`), so on a twin log the two can be different rows: an owner's
      // "just grass, he is fine" on one twin printed as the photo analysis's. Until the note
      // carries its own member's provenance, a bout of more than one entry names both.
      const noteEntry = noteIncident
        ? snap.provenance.symptomLog.find((e) => e.eventId === noteIncident.eventId)
        : undefined
      const noteEdited = noteEntry && noteEntry.dupCount <= 1 ? noteEntry.phenotype?.edited : undefined
      const noteLabel =
        noteEdited === false
          ? 'The photo analysis describes'
          : noteEdited === true
            ? 'The owner&rsquo;s edit of the photo analysis reads'
            : 'Photo analysis note, which the owner may have edited'
      const noteBit = note0 ? ` ${noteLabel}: ${h(note0)}${/[.!?\u2026]$/.test(note0) ? '' : '.'}` : ''
      const dates = f.incidents.map((i) => fmtLocalDay(i.occurredAt, tz)).join(', ')
      return row(
        'Foreign material',
        // R2-6 mechanism-not-brand + R2-4 badge (see present_blood above). PR 7 — thumbnail leads the band.
        `<b>${num(n)} vomiting incident${n === 1 ? '' : 's'} (${h(dates)})</b> — possible foreign material on automated photo analysis.${noteBit} ${aiBadge()}${safetyBandThumbs(
          snap,
          f.incidents.map((i) => i.eventId),
        )}`,
      )
    }
    case 'trial_diet_refusal': {
      // B-494. The feline clock is the reason this flag exists at all: the canonical case is a
      // cat many multiples past the 48–72h hepatic-lipidosis window whose record produced no
      // flag of any kind, because the only intake detector on the page is a RELATIVE one.
      const feline =
        f.species === 'cat'
          ? ' In cats, ≥48–72&nbsp;h of markedly reduced intake is a hepatic-lipidosis risk window.'
          : ''
      const wide = f.refusal?.population === 'meal_record'
      const bits: string[] = []
      if (f.refusal) {
        // THE DENOMINATOR IS NOT OPTIONAL. "38 feedings refused" reads the same whether the
        // owner rated 38 or 380, and the vet's first question is how much of the record this is.
        const r = f.refusal
        // CUL-2357 (cold reads 1–3) — THE FINDING LEADS, AND IT NAMES ITS OWN POPULATION. The lead
        // used to open on every `primary_diet` label (six food names on Nyx) before its point, and
        // it counted "rated feedings" of the trial diet, a treat carrying the diet included (Nyx:
        // 4), one line from a meals count over entries logged as meals (3), with nothing naming
        // the difference. The narrow lead now says what it counts; the food names follow it.
        const noun = wide ? 'rated meal' : 'rated feeding'
        const of = wide ? '' : ' carrying the trial diet'
        const population = wide ? '' : ' (entries with the diet in them, treats included)'
        // THE UNFINISHED DAYS, DATED, where the range fact carries them; the evidence range
        // below stays as the window the counts were taken over, which is a different fact.
        const hist = r.history
        const dayKeyOfIndex = (i: number): string => new Date(i * 86_400_000).toISOString().slice(0, 10)
        // NEVER A RANGE THAT READS AS ENDED WHILE FOOD IS STILL GOING UNEATEN (adversarial pass 1,
        // QUIET). The dated range is the trial diet's alone; refused bowls of a re-photographed bag
        // land in the meal record, not here, so "between Jul 1 and Jul 2" over a cat refusing every
        // bowl since read as a refusal that stopped. The card dates its range only when nothing was
        // left unfinished after it (`refusalIsPastTense`); the band dates it either way and says so.
        //
        // AND NEVER A RANGE THAT READS AS ENDED BECAUSE THE RATINGS STOPPED (adversarial pass 2,
        // QUIET). Refusals Jun 2–9, then three weeks of one-tap meals nobody rated: no other food
        // went uneaten, so the clause above stays silent, and the dated range read as a refusal
        // that ended on Jun 9 — unrated scored as eaten. The card says "Nothing rated since shows
        // whether that has changed" (`lib/dietTrialCard.ts`); the band says the same, from the same
        // two fields, whenever the evidence runs past the last unfinished day.
        const lastUnfinishedKey = hist ? new Date(hist.lastUnfinishedDayIndex * 86_400_000).toISOString().slice(0, 10) : null
        const evidenceRunsPast = lastUnfinishedKey !== null && lastUnfinishedKey < f.evidenceEndDate
        const since = hist?.unfinishedSinceElsewhere
          ? ', and food has been left unfinished again since'
          : hist && evidenceRunsPast && hist.ratedSinceLastUnfinished === 0
            ? (hist.ratedMealsSinceLastUnfinished ?? 0) > 0
              ? `; no ${wide ? 'meal' : 'trial-diet feeding'} rated since shows whether that has changed`
              : '; nothing rated since shows whether that has changed'
            : ''
        const when =
          hist && Number.isFinite(hist.firstUnfinishedDayIndex) && Number.isFinite(hist.lastUnfinishedDayIndex)
            ? hist.firstUnfinishedDayIndex === hist.lastUnfinishedDayIndex
              ? ` on ${h(fmtDay(dayKeyOfIndex(hist.firstUnfinishedDayIndex)))}`
              : ` on ${num(r.days)} day${r.days === 1 ? '' : 's'} between ${h(
                  fmtDay(dayKeyOfIndex(hist.firstUnfinishedDayIndex)),
                )} and ${h(fmtDay(dayKeyOfIndex(hist.lastUnfinishedDayIndex)))}`
            : ` on ${num(r.days)} day${r.days === 1 ? '' : 's'}`
        bits.push(
          `<b>${num(r.refusedFeedings)} of ${num(r.ratedFeedings)} ${noun}${
            r.ratedFeedings === 1 ? '' : 's'
          }${of} left unfinished</b>${population}${when}${wide || !v1FirstSheet ? '' : refusalUnfinishedNamed(snap, r.refusedFeedings, r.ratedFeedings)}${since}.`,
        )
      }
      // The food names, after the finding, never under a `meal_record` population (B-530).
      // CUL-2529 (PM ruling (a), 2026-11-05): past two foods the list moves to the diet-trial block,
      // which leads with the same names, so the drugs and the off-diet protein fit on sheet 1.
      if (!wide && f.trialDietLabels.length > 0) {
        bits.push(
          f.trialDietLabels.length <= 2 || !v1FirstSheet
            ? `Trial diet: ${h(f.trialDietLabels.join(' / '))}.`
            : `Trial diet: the ${num(f.trialDietLabels.length)} trial-diet foods named in the diet-trial block.`,
        )
      }
      // ⚠️ NO SENTENCE HERE ABOUT WHAT THE RECORD DOES NOT CONTAIN. A repair pass added
      // "The trial ran to this window with no intake ratings logged against it" to this
      // branch and `adversarial-reviewer` executed it: `refusal` is null whenever the
      // FLOORS are unmet, not only when ratings are absent, so a trial with 20 rated
      // feedings (5 refused — a 25% share, under `REFUSAL_SHARE`) whose owner marked it
      // `stopped_reason='refused'` printed that line on the safety band beside its own
      // page-1 "15 of 20 rated meals fully eaten". A flatly false claim, self-contradicted
      // one section away, in the zone that can least afford it. The flag payload cannot
      // tell the two causes apart, so the honest move is to say nothing: the
      // owner-declared sentence below already states what this flag rests on.
      //
      // ONE DATE ANCHOR, ON EVERY PATH, and it is labelled for what the value IS. The
      // range is the documented OVERLAP (`max(scope start, trial start, first log) …
      // min(today, ended_at, scope end)`), so calling it the "trial window" asserted
      // something the value does not support — executed on a trial started Apr 1 whose
      // logs begin Jun 15, where the band read "Trial window: Jun 15 – Jul 2" in the same
      // paragraph as "day 93 of 120".
      bits.push(`Dates covered: ${h(fmtRange(f.evidenceStartDate, f.evidenceEndDate))}.`)
      // CUL-2101 (cold read 2): a refusal flag whose dates stop where the owner stopped logging read
      // as a refusal that ended with the diet. The silence after it is named, and what it means.
      const intakeTail = unloggedTailOf(snap.atAGlance)
      if (intakeTail !== null && intakeTail.after !== null) {
        bits.push(`N${nothingLoggedFor(intakeTail).slice(1)}, so current intake is not on this record.`)
      }
      if (wide) {
        // THE ATTRIBUTION GAP IS DISCLOSED, NOT PAPERED OVER (B-530). Under this population the
        // app could not resolve which logged food was the prescribed diet, so naming the diet
        // here would assert exactly what it just failed to establish. The clinical fact — this
        // animal is not finishing what is put down — is unaffected by that failure, which is the
        // whole reason the lane falls back rather than going silent.
        bits.push(
          'These meals could not be matched to the foods on the trial&rsquo;s allowed list, so the food is not named &mdash; the finding is about the meal record.',
        )
      }
      if (f.stoppedForRefusal) {
        bits.push('The owner ended this trial because the pet would not eat the diet.')
      }
      // COMPOSE WITH THE WEIGHT, ON THE FLAG ITSELF. The cold read's finding was not that any
      // one fact was missing — refusal, weight delta, typical intake and the free-fed bowl were
      // all on the page — but that they were distributed across four sections and never put
      // together, so the 60-second scan never assembled the picture. The weight sentence is
      // trial-scoped and already guarded (`weightDuringTrial`); it leads here when it exists.
      const weight = weightDuringTrial(snap)
      if (weight) bits.push(weight)
      bits.push(
        // NEVER "the pet is picky" and never a preference frame: decline is frequently a DISEASE
        // signal, and a prescription diet is not a food the animal chose. Presence-only — this
        // says nothing about a record where intake was never rated.
        //
        // AND THE CLOSING NOUN FOLLOWS THE POPULATION TOO. The wide branch two lines up
        // disclaims the attribution, and this sentence then re-asserted it — "the food is not
        // named" followed by "refusal of a prescribed diet", two clauses apart on a vet's
        // artifact. `trialViabilityNote` was rewritten for exactly this on the card; the
        // report's closing sentence had not been.
        `<b>${
          wide ? 'Food going uneaten' : 'Refusal of a prescribed diet'
        } is a clinical finding in its own right</b>, not a preference.${feline} Shown because it is present in the log; it is not a measure of how much was eaten overall.${
          // Only where appendix E is printed: a refusal-stopped trial with no meals
          // logged has none, and the pointer dangled (release QA, 2026-10-02).
          mealsAppendixVisible(snap) ? ` Intake ratings ${ptr.mealsIn}.` : ''
        }`,
      )
      return row('Diet not eaten', bits.join(' '))
    }
    case 'intake_decline': {
      const feline =
        f.species === 'cat'
          ? ' In cats, ≥48–72&nbsp;h of markedly reduced intake is a hepatic-lipidosis risk window.'
          : ''
      const baselineBit = ` Baseline read over ${num(f.ratedMealsConsidered)} recent rated meal${
        f.ratedMealsConsidered === 1 ? '' : 's'
      }.`
      // B-213 — the recent-intake SLOPE (cold-read fix): show the trajectory into the flag, not
      // just endpoints, so "N days since a full meal" can't be misread as N days of MARKED
      // anorexia. The pet may have eaten partially in between (all → some → picked → refused);
      // naming that shape is honest AND keeps the escalation (a decline TO refusal, not "picky").
      // CUL-1086: only the meals the flag counted; a free-fed bowl's row is listed in appendix E
      // but is not part of the decline this sentence describes.
      const recent = snap.provenance.intakeLog.filter((e) => !e.notCountedFreeFed).slice(0, 4).reverse() // chronological, up to 4
      const trajectoryBit =
        recent.length >= 2
          ? ` Recent rated meals${f.trigger === 'sustained_refusal' ? '' : ' declined'}: ${h(recent.map((e) => intakeLabel(e.intakeRating).toLowerCase()).join(' → '))}.`
          : ''
      // "How long off food?" — time since the last FULLY-eaten meal, the number that places a pet
      // in (or before) the feline window above. Worded "without a full meal" (NOT "of reduced
      // intake") because the pet may have eaten partially since — the trajectory above shows it.
      // A fact the vet weighs: it escalates on a long gap and never reassures on a short one; the
      // flag itself still leads, and a recent full meal does NOT retract the decline that fired it.
      const durationBit =
        f.lastFullMealIso && f.hoursSinceLastFullMeal !== null
          ? ` The most recent fully-eaten meal was ${h(fmtLocalDay(f.lastFullMealIso, tz))} — about ${humanizeGap(
              f.hoursSinceLastFullMeal,
            )} without a full meal.`
          : snap.provenance.intakeLogFreeFedExcluded > 0
            ? // CUL-1086 (adversarial round 2): the bowl may have been rated "ate it all"; the
              // absence this sentence states is of a WATCHED full meal, the word appendix E uses.
              ' No watched meal is recorded as fully eaten in this window.'
            : ' No fully-eaten meal is recorded in this window.'
      // CUL-1086 — said on page 1, beside the claim it scopes (cold read): the first question
      // about a hyporexic pet with a bowl down is whether she is eating from the bowl, and the
      // flag answers it by exclusion. The rows themselves are listed and dated in appendix E.
      const bowlRatings = snap.provenance.intakeLogFreeFedExcluded
      // Cold read r2: the most useful fact the listed rows carry is whether the bowl was rated
      // AFTER the last full meal, i.e. inside the gap page 1 states. Said here, beside the gap,
      // as a count with a pointer; never as a verdict on the gap (the bowl is not observed).
      // report.ts counts it over every bowl row, not the shown ones (C-3).
      const bowlAfter = snap.provenance.intakeLogFreeFedAfterAnchor
      // The pointer promises dates, so it names how many the appendix actually holds (C-3): past
      // the list's cap only the most recent are dated there.
      const anchorMs = f.lastFullMealIso ? Date.parse(f.lastFullMealIso) : NaN
      const bowlAfterShown = snap.provenance.intakeLog.filter(
        (e) => e.notCountedFreeFed && Date.parse(e.occurredAt) > anchorMs,
      ).length
      const bowlAfterPointer =
        bowlAfterShown >= bowlAfter
          ? `(dated ${ptr.mealsIn})`
          : `(the most recent ${num(bowlAfterShown)} dated ${ptr.mealsIn})`
      const freeFedBit =
        bowlRatings > 0
          ? ` ${num(bowlRatings)} rating${bowlRatings === 1 ? '' : 's'} of a free-fed bowl ${
              bowlRatings === 1 ? 'is' : 'are'
            } not counted here: intake from a bowl left down is not directly observed${
              bowlAfter > 0
                ? `; ${bowlRatings === 1 ? 'it falls' : `${num(bowlAfter)} of them fall${bowlAfter === 1 ? 's' : ''}`} after the last full meal ${bowlAfterPointer}`
                : ''
            }.`
          : ''
      const appendixBit =
        snap.provenance.intakeLog.length > 0 ? ` Meal-by-meal detail ${ptr.mealsDetailIn}.` : ''
      // The sustained-refusal floor: no baseline was read, so the row states the counts, never "below
      // baseline", and says there is none to compare against only when the window does not open at a
      // meal eaten well (CUL-2394). The counts are the engine's, over the window it names.
      const sr = f.trigger === 'sustained_refusal' ? f.sustainedRefusal : null
      // CUL-2589 (PM ruling (1) on CUL-2424, 2026-11-05): a run where every recent rated meal was
      // refused is said as refusal, never "reduced intake" or "below baseline", which read as a pet
      // eating less when she ate nothing anyone saw. The engine's fact, never re-derived here.
      const refusedAll = (f.trigger === 'consecutive_low' || f.trigger === 'sustained_refusal') && f.allRefused === true
      // Any refusal leads the row, and as the whole of it: "the last N" only when those are all of them.
      const last = sr ? floorRefusedLast(sr) : 0
      const refusedLead =
        last > 0
          ? `Refused the last ${num(last)} rated meals.`
          : sr && sr.refused > 0
            ? `No rated meal eaten well; ${num(sr.refused)} of ${num(sr.meals)} refused.`
            : 'Reduced intake.'
      const usual = f.refusedUsualFood ?? null
      const usualBit = usual
        ? ` This pet also <b>refused a food it normally eats</b>${usual.label ? ` (${h(usual.label)})` : ''}, baseline read over ${num(usual.baselineMeals)} recent rated meal${usual.baselineMeals === 1 ? '' : 's'}.`
        : ''
      const detail = sr
        ? `<b>${refusedAll ? 'Every' : 'No'} watched meal rated in the ${num(sr.windowHours)}&nbsp;h to ${
            sr.endIso ? h(fmtLocalDay(sr.endIso, tz)) : 'the end of this window'
          } was ${refusedAll ? 'refused' : 'eaten well'}</b>: ${num(sr.meals)} meal${sr.meals === 1 ? '' : 's'} (${[
            sr.refused > 0 ? `${num(sr.refused)} refused` : null,
            sr.picked > 0 ? `${num(sr.picked)} picked at` : null,
            (sr.some ?? 0) > 0 ? `${num(sr.some ?? 0)} ate some` : null,
          ]
            .filter((p): p is string => p !== null)
            .join(', ')}) on ${num(sr.days)} day${sr.days === 1 ? '' : 's'}. None was rated &ldquo;ate most&rdquo; or better${
            sr.opensAtGoodMeal === true || usual !== null || f.lastFullMealIso ? '' : ', so there is no recent baseline to compare against'
          }; the flag is raised on these ratings alone.${
            sr.anchoredToLastRating ? ' The window ends at the last rated meal; no watched meal has been rated since.' : ''
          }${usualBit}`
        : f.trigger === 'refused_normal_food'
          ? `This pet <b>refused a food it normally eats</b>${
              f.refusedFoodLabel ? ` (${h(f.refusedFoodLabel)})` : ''
            }.${baselineBit}`
          : refusedAll
            ? `<b>Every recent rated meal was refused</b>, on ${num(f.daysBelowBaseline)} consecutive day${
                f.daysBelowBaseline === 1 ? '' : 's'
              }.${baselineBit}`
            : `Intake has been <b>below this pet's baseline for ${num(f.daysBelowBaseline)} consecutive day${
                f.daysBelowBaseline === 1 ? '' : 's'
              }</b>.${baselineBit}`
      return row(
        'Intake',
        `<b>${refusedAll ? 'Refused every rated meal.' : refusedLead}</b> ${detail}${trajectoryBit}${durationBit}${freeFedBit}${feline} Recorded as a health signal — not &ldquo;picky.&rdquo;${appendixBit}`,
      )
    }
    case 'chronicity': {
      // activeWeeks is deliberately NOT rendered: it is the engine's phase-stable
      // distribution floor (B-188 buckets), not calendar weeks — next to the calendar
      // weekly chart it read as a contradiction on the first real artifact ("across 5
      // weeks" vs 8 non-zero bars). Span + days + recency carry the clinical picture and
      // every number traces to appendix A.
      // "FIRST NOTED" IS A CLAIM ABOUT THE ANIMAL; THIS NUMBER IS A FACT ABOUT THE WINDOW
      // (B-532, cold-read secondary). The onset is whatever the earliest in-window episode
      // is, so on a report scoped to "since last vet visit" it lands within days of the
      // window opening almost by construction — and the cold read read "first noted ~May 21"
      // off a dog whose pruritus is a MONTHS-old active condition on this same report's own
      // conditions row. A vet who takes that at face value gets a five-week problem where
      // the record holds a four-month one, and chronicity is precisely the axis they are
      // reading this flag for.
      //
      // The span is therefore stated as a FLOOR when the first episode sits near the window
      // edge — the same vocabulary the exposure counts use, for the same reason. Not
      // suppressed and not softened: the flag still fires, still leads, and still says the
      // pattern is sustained. It simply stops asserting a start date it cannot know.
      // THE DATE IS THE RECORD'S; THE SPAN IS THE ENGINE'S (CUL-69, after the adversarial pass).
      // `firstOnsetIso` is the first onset inside the engine's own lookback; `firstLoggedIso` is
      // the first entry in the report's window — the same rows appendix A prints. The two diverge
      // by construction on the default artifact, where the 90-day window strictly contains the
      // 56-day lookback, and the old code stated the former as the latter: a course predating the
      // lookback was dated ~34 days late, contradicting this report's own appendix.
      //
      // THE SPAN DOES NOT MOVE WITH THE DATE, and that is the whole lesson here. The first draft
      // extended `spanDays` by the gap so the two numbers would agree — and re-opened §10 #4, the
      // "two distant data points" break the engine spends three floors closing (`loggingEligible`
      // over both halves of the span, `countDistributionWeeks`' B-188 anti-barbell packing, and
      // the `minSpanDays`/`minEpisodes` conjunction). One stale vomit ten months before a real
      // six-week course printed "spans 335 days · 7 episodes": the duration ran toward alarm and
      // was false, while the DENSITY a vet actually triages on ran toward reassurance — one
      // episode every seven weeks, over a record holding weekly vomiting. Cough was worse, its
      // 28-day recency floor letting a long-quiet course fire and maximising the gap. B-494 names
      // that direction as the one this band may not fail in.
      //
      // So: the earliest logged entry is a FACT ABOUT THE RECORD and free to state; a duration is
      // an INFERENCE the engine guards, and any layer that widens it inherits those guards or must
      // not widen it. This layer does not widen it. Where the record reaches back further than the
      // counts, that is said in its own sentence instead — which is also why the two facts stop
      // sharing the "spans N days (first logged X)" phrasing, whose parenthetical reads as the
      // span's start.
      const firstLoggedKey = localDayKeyOf(f.firstLoggedIso, tz)
      // INSTANT-granular, not day-granular. The lookback cuts at an instant, so entries earlier on
      // the SAME local day as the first counted onset are excluded from the counts too — three
      // morning episodes dropping out of a ten-episode record while a local-day comparison read
      // "nothing is missing". The rendered DATE is still a local day; only this gate is not.
      const firstLoggedMs = Date.parse(f.firstLoggedIso)
      const firstOnsetMs = Date.parse(f.firstOnsetIso)
      const hasUncountedRecord =
        Number.isFinite(firstLoggedMs) && Number.isFinite(firstOnsetMs) && firstLoggedMs < firstOnsetMs
      // YEAR-LESS WAS SAFE BY CONSTRUCTION, AND CUL-69 REMOVED THE CONSTRUCTION. `fmtLocalDay`
      // prints "Mon D" with no year, which was unambiguous while the only date on this line was
      // `firstOnsetIso` — structurally within `windowDays` of the window end. The record anchor is
      // bounded only by the report WINDOW, and that window is unbounded on rung 1 (`since_visit`
      // has no clamp) and rung 2 (a stale `active` trial, the B-594 steady state), so a 2024 anchor
      // beside a 2026 count start read as a two-month-old sign where the record holds 27 months.
      //
      // ALL-OR-NOTHING, NOT CONDITIONAL (adversarial pass 4, which broke the conditional version).
      // Stamping only the out-of-year date is worse than stamping none: `firstLoggedIso` is always
      // <= `firstOnsetIso`, so the stamped one is structurally always the FIRST of the pair, and in
      // ordinary English a bare date following a year-stamped one INHERITS that year. "first logged
      // Nov 23, 2025; these counts begin at May 8" then reads as May 8 2025 — six months BEFORE the
      // anchor, the reversed pair the year was added to remove, now asserted with more confidence.
      // Measured at 236/236 of such pairs on a plain 90-day fallback. So the year is decided ONCE
      // for the whole row: present whenever the record anchor is in play, absent otherwise — and
      // when it is absent the row's only dates are within the lookback of the window end, exactly
      // as B-532 and CUL-687 shipped them. The window-open date in `censorBit` follows the same
      // switch, or it becomes the single bare date on an otherwise fully year-stamped page.
      const withYear = chronicityRecordPrecedesCounts(snap)
      // RESOLVED ONCE FOR THE ROW, not per date — the invariant the paragraph above states, made
      // true rather than asserted. `localDayKeyOf` falls back to the raw ISO prefix on unparseable
      // input and `Intl` does not zero-pad a sub-1000 year, so a per-date guard could pass for one
      // date and fail for the other and split exactly the pair this switch exists to keep together.
      // Not reachable from a `timestamptz`, but a comment claiming an invariant the code does not
      // enforce is the shape that has cost this arm four review rounds already.
      const yearOf = (iso: string): string => localDayKeyOf(iso, tz).slice(0, 4)
      const yearsUsable = [f.firstLoggedIso, f.firstOnsetIso].every((iso) => /^\d{4}$/.test(yearOf(iso)))
      const day = (iso: string): string =>
        withYear && yearsUsable ? `${fmtLocalDay(iso, tz)}, ${yearOf(iso)}` : fmtLocalDay(iso, tz)
      const onsetDay = day(f.firstLoggedIso)
      const scopeStartDay = withYear && yearsUsable ? fmtDayYear(snap.scope.startDate) : fmtDay(snap.scope.startDate)
      // B-532's floor now tests the RECORD anchor. Against `firstOnsetIso` it was testing the
      // boundary that was not binding: on the default report that onset sits ~34 days inside the
      // window by construction, so the floor read "genuinely observed" and stayed silent on
      // exactly the reports whose start really was truncated. The new predicate is IMPLIED by the
      // old one (`firstLoggedIso <= firstOnsetIso` always), so this can only ever fire more often.
      const leftCensored = daysBetweenDayKeys(snap.scope.startDate, firstLoggedKey) <= CHRONICITY_LEFT_CENSOR_DAYS
      // WHICH NUMBER IS THE FLOOR DEPENDS ON WHICH BOUNDARY BINDS (adversarial pass 2). The split
      // keys on `hasUncountedRecord` ITSELF — the condition it is about — never on a comparison of
      // the two window lengths, and that distinction is load-bearing rather than pedantic: a pass-3
      // sweep falsified the tempting shorthand. "hasUncountedRecord entails the report window is
      // longer than the lookback" is FALSE at exactly `windowDays === 56` (the ACVIM skin-trial
      // length, and the natural "8 weeks" custom pick), because the window opens at LOCAL midnight
      // while the lookback opens at `detectionNow − 56d` and `detectionNowFor` stamps a past-ending
      // custom window at the LOCAL day's end (CUL-2027), so the sliver is now only a DST change inside
      // the window (±1 h). Harmless (a row in that sliver lands on `scope.startDate`, which forces `leftCensored` and selects the same
      // branch), but it must not be written down as an invariant for whoever next edits
      // `detectionNowFor`, `CHRONICITY_LEFT_CENSOR_DAYS` or `windowDays`.
      //
      //   • Neither, or only leftCensored → the WINDOW is what truncates the span, `f.spanDays`
      //     is both the course and the record's extent, and B-532's sentence is exactly right.
      //   • Both → the window truncates the RECORD while the lookback truncates the COUNTS, and
      //     no single number is the floor. `f.spanDays` understates it (it counts the course, and
      //     the paragraph above has just cited an earlier entry — measured at a median 32 days
      //     short over dense chronic records, in the reassuring direction B-494 forbids), while
      //     the record's own extent is two logged rows rather than a measured course, so stating
      //     THAT as a duration is first-pass finding 1 arriving through the censor. The window
      //     fact is stated without attaching any duration to it — which is also the honest
      //     reading, since what the window edge bounds here is the record, not the span.
      const spanShown = chronicitySpanDaysShown(f, snap)
      // CUL-2510 (QUIET): THE REPORT ITSELF SHOWS THE SIGN BEFORE THIS WINDOW. "44 days is a floor"
      // dated a course to the window while the trial section, on the same report, counts the same
      // sign in the trial days before it. Said as a DATE, never as a longer duration (C-19), and
      // placed last in the row with its year stamped, so no bare date follows a stamped one.
      const crop = snap.scope.trialCropSymptoms
      const cropType = crop?.byType.find(
        (b) => b.type === f.symptomType && (b.beforeWindow ?? 0) > 0 && typeof b.earliestBeforeWindowIso === 'string',
      )
      // Adversarial pass 1: a floor whenever the trial section's own count is one (a short events pull
      // too), and the earliest date then scoped to what was read (C-37). Named as the record's count,
      // not the trial section's: with both ends cropped that section prints a combined figure.
      const cropFloor = !!crop && (crop.countIsFloor || (snap.incompletePulls ?? []).includes('events'))
      const cropBit =
        crop && cropType && cropType.earliestBeforeWindowIso
          ? ` This window opens ${h(scopeStartDay)}, but the record holds ${cropFloor ? 'at least ' : ''}<b>${num(
              cropType.beforeWindow ?? 0,
            )} ${h(symptomLabel(f.symptomType).toLowerCase())} episode${
              cropType.beforeWindow === 1 ? '' : 's'
            } in the trial days before it, the earliest ${cropFloor ? 'of those read ' : ''}on ${h(
              fmtLocalDay(cropType.earliestBeforeWindowIso, tz),
            )}, ${h(localDayKeyOf(cropType.earliestBeforeWindowIso, tz).slice(0, 4))}</b>: the sign runs back at least that far.`
          : null
      const censorBit = cropBit !== null
        ? cropBit
        : !leftCensored
        ? ''
        : hasUncountedRecord
          // NOT "the record's first entry sits at that edge" — CHRONICITY_LEFT_CENSOR_DAYS is a
          // 7-day TOLERANCE, so that phrasing asserted an exactness it does not have and
          // contradicted the date in the sentence immediately before it by up to a week, on 29 of
          // 156 disclosed flags (adversarial pass 3). B-532's original clause claimed nothing about
          // where the entry sits; this is that clause with the indefensible number removed, and
          // nothing else added.
          ? ` This window opens ${h(scopeStartDay)}, so the record cannot show how long the sign predates it.`
          : ` This window opens ${h(scopeStartDay)}, so ${num(spanShown)} days is a floor &mdash; the record cannot show how long the sign predates it.`
      // DISCLOSURE BESIDE THE NUMBER, never a re-derivation (the C5 logging-density precedent).
      // It names the date the counts actually begin at, never a day COUNT: the lookback is measured
      // back from the window END, so "the most recent 56 days" is not a portion of a 43-day span —
      // it can exceed the span outright, and then reads as the exact inverse of the warning it
      // exists to deliver. A date cannot overstate how much of the span was counted.
      //
      // Two shapes, because the gate is an instant and the rendered dates are local days: when the
      // two anchors straddle the lookback edge WITHIN one local day, naming both prints the same
      // date twice — "was first logged May 7; these counts begin at May 7" — a sentence promising
      // earlier entries while naming nothing they are earlier than. Reachable on ~5% of flags for
      // a boundary-edge cough course logged several times a day, which is the shape cough's floors
      // were tuned for.
      //
      // The tail is SHARED by both shapes and says what appendix A HOLDS, rather than claiming
      // where every earlier entry is (adversarial pass 4). "anything logged before then is in
      // appendix A" is an unrestricted universal the report cannot honour — appendix A carries
      // in-window rows only, and on the default cascade there is no out-of-window disclosure at
      // all — so for a record older than the window it was false in the "you are seeing the whole
      // history" direction, and it flatly contradicted the censor sentence wherever both fire
      // (reachable at a ~57–64 day window: a vet visit eight weeks ago, the canonical recheck
      // interval). It is also number-agnostic, so it does not pluralise over a count this layer
      // does not hold — the stale-singleton case really is one entry.
      const engineOnsetDay = day(f.firstOnsetIso)
      // Ends on the EXCLUSION, not on the pointer. The falsified clause was the unrestricted
      // universal, and the "not in the numbers above" contrast rode out with it — but B-494's
      // ruling is that the safety band must stand without the legend, and this sentence's whole job
      // is to say what the counts leave out.
      const appendixTail =
        ` &mdash; ${ptr.logLists} this window&rsquo;s entries, including those before then; they are not in the numbers above.`
      const recordBit = !hasUncountedRecord
        ? ''
        : firstLoggedKey === localDayKeyOf(f.firstOnsetIso, tz)
          ? ` ${h(symptomLabel(f.symptomType))} was first logged ${h(
              onsetDay,
            )}; these counts begin later that day${appendixTail}`
          : ` ${h(symptomLabel(f.symptomType))} was first logged ${h(
              onsetDay,
            )}; these counts begin at ${h(engineOnsetDay)}${appendixTail}`
      // §9 cough↔vomit adjacency (CUL-676) — the clinical register of the same fact the
      // Signal card states to the owner. Post-tussive vomiting and the cough-mistaken-for-
      // -hairball error make these two owner-logged streams cross-contaminate in BOTH
      // directions, so a reader tallying them as independent problem lines is reading two
      // counts that may share events. Stated as a caveat on the record, never as a
      // reclassification: neither count is adjusted, and the report does not guess which
      // events belong to which sign.
      const adjacencyBit = f.coughVomitAdjacent
        ? ` Cough and vomiting are both flagged chronic for this patient. Post-tussive vomiting, and cough mistaken for hairball retching, are common in both directions, so <b>either count may be understated as readily as overstated</b> &mdash; both are owner-classified, reported separately and un-reclassified.`
        : ''
      // The recency clause carries the unlogged tail (CUL-2101, PM ruling (a)): "most recent 10 days
      // ago" over seven days with no log of any kind reads the silence as quiet days on the lead line
      // of the safety band. The day count rides only where it fits inside the recency: on the
      // engine's UTC fallback it can exceed it by a day, and the date alone is then the honest half.
      const tail = unloggedTailOf(snap.atAGlance)
      // CUL-2357 — "most recent 0 days ago" read as a glitch on the lead line. Zero days is the
      // window's last day: "today" only when that day IS today; on a past window, the date, since
      // "today" would put a finding from weeks ago in the present tense.
      const endsToday = snap.scope.endDate === localDayKeyOf(snap.generatedAt, tz)
      const recencyText =
        f.daysSinceLastEpisode > 0
          ? `most recent ${num(f.daysSinceLastEpisode)} day${f.daysSinceLastEpisode === 1 ? '' : 's'} ago`
          : endsToday
            ? 'most recent today'
            : `most recent on ${h(withYear && yearsUsable ? fmtDayYear(snap.scope.endDate) : fmtDay(snap.scope.endDate))}`
      const recencyTail =
        tail === null
          ? ''
          : `; ${nothingLoggedAfter(tail)}${tail.days <= f.daysSinceLastEpisode ? ` (${tailSpan(tail)})` : ''}`
      return row(
        'Chronicity',
        // "SPANS", not "has been ongoing" (CUL-687, adversarial pass 2026-08-28). This is the
        // BOLD LEAD of the safety band — the zone the legend teaches a vet to scan first — and
        // it asserted a continuing state in the same sentence that then said "most recent 27
        // days ago". Since cough's recency floor widened to 28 days, a course can legitimately
        // fire here having been silent for nearly a month, so the two clauses openly
        // contradicted each other on the highest-stakes line in the report. The span is a fact
        // about the RECORD's extent; whether the sign is current is the recency clause's job,
        // and it is right there. Stating each once removes the contradiction without dropping
        // anything a reader needs.
        // The "(first logged …)" parenthetical is dropped where the record reaches back past the
        // counts: glued to "spans N days" it reads as the span's start, so it would assert a
        // duration nobody measured. `recordBit` then carries both dates in their own sentence.
        // CUL-2510, cold read: where the trial section shows the sign before this window, "first
        // logged Sep 17" is false and the span reads as the course. The span is scoped to the window
        // (never widened, C-19) and the record's earlier date follows in `cropBit`.
        `<b>${h(symptomLabel(f.symptomType))} spans ${num(spanShown)} day${
          spanShown === 1 ? '' : 's'
        }${cropBit !== null ? ' in this window' : ''}</b>${hasUncountedRecord || cropBit !== null ? '' : ` (first logged ${h(onsetDay)})`}: ${num(f.episodeCount)} episode${
          f.episodeCount === 1 ? '' : 's'
        } on ${num(f.symptomDays)} day${f.symptomDays === 1 ? '' : 's'}; ${recencyText}${recencyTail}. A sustained pattern over many samples, not a single incident.${adjacencyBit}${recordBit}${censorBit}`,
      )
    }
    case 'symptom_burden': {
      // CUL-1410's card, now on the report (adversarial pass 2 of CUL-1995's row). Counts only:
      // no cause, no severity word. The tier is what the owner was told, stated as such.
      // The ask is QUOTED from the card the owner read (templateBurden, phrasing.ts), the weight
      // row's pattern below: "your vet" becomes "the vet", nothing else moves. It printed "to call
      // the vet soon" while the owner's soon card says "worth booking a vet visit soon", so the
      // vet got a wrong record of the advice (CUL-2664). report.test.ts pins both tiers to the card.
      const label = h(symptomLabel(f.symptomType).toLowerCase())
      const run = f.runDays >= 2 ? `, on ${num(f.runDays)} days in a row` : ''
      const ask = f.tier === 'today' ? 'worth a call to the vet today' : 'worth booking a vet visit soon'
      // CUL-2676: the tier is the owner's card's when Home held it louder than this report's run
      // (the counts beside it are the report's, so the row says whose the ask is, and from which
      // day's read, since Home shows the card whatever its age); and a card that
      // could not be read is never vouched for: the row states the check's own ask and says so.
      const told =
        f.tierSource === 'card'
          ? `The owner was told it is ${ask}; the app's card kept that ask from ${
              f.cardReadDay ? `its read of ${h(fmtDayYear(f.cardReadDay))}` : 'an earlier read'
            }.`
          : f.tierSource === 'card_unread'
            ? `The app's check reads it as ${ask}. The owner's card could not be read for this report, so what they were shown is not confirmed here.`
            : `The owner was told it is ${ask}.`
      return row(
        'Burden',
        `<b>${num(f.count)} ${label} ${f.count === 1 ? 'entry' : 'entries'} in the last ${num(f.windowDays)} days${run}.</b> A high count on its own, with no earlier week needed to compare. ${told}`,
      )
    }
    case 'weight_loss': {
      // CUL-2026 — Home's weight card on the report, in the card's own facts: the latest reading
      // and the highest before it, their days, where each was taken, whether either stands alone,
      // and the ask. No cause. kg to the column's 2 dp, so a small pet's loss never prints as
      // "1.9 kg, down from 1.9 kg" (adversarial pass); lb, what the owner read on Home, rides beside.
      //
      // THE PERCENT IS ON THE FLAG (CUL-2357, ruling W, spec v2 §5.8, 2026-10-31). WG-4's "no
      // percentage" is an APP-screen rule; the report states the change as a whole percent. The
      // row printed two weights and left the arithmetic to the vet (Nyx: 4.00 → 3.40 kg, 15%),
      // though the size of a loss is what sets its urgency, and the refusal row beside it already
      // stated one. Leaving it out softened the louder of the two rows.
      const reading = (r: WeightFlagReading): string =>
        `${weightReadingText(r.kg)} on ${fmtDayYear(r.day)} ${WEIGHT_WHERE[r.source]}${r.single ? ', a single reading' : ''}`
      const plan = f.planned ? ', faster or further than the weight plan allows' : ''
      // Home's lane already widened its noise band for a clinic-vs-home pair; the vet is told the
      // scales differ so the drop is not read at a single scale's precision (cold read, CUL-2026).
      const scales = f.mixedInstruments ? ' The two readings come from different scales.' : ''
      const after =
        f.highBefore.day > snap.scope.endDate
          ? ' Both readings are after this window.'
          : f.latest.day > snap.scope.endDate
            ? ' The latest reading is after this window.'
            : ''
      const ask = f.tier === 'firm' ? 'worth booking a vet visit' : 'worth raising with the vet'
      // A window-end row says "not today" only when no row from today stands beside it; when one
      // does, that row is today's reading and says so itself.
      const todayRow = snap.safetyFlags.some((x) => x.kind === 'weight_loss' && x.asOf === 'now')
      // CUL-2274: "The owner was told" is a claim about a surface, and Home draws no weight_loss row
      // yet (`HOME_DRAWS_WEIGHT_ROW`), so today's finding is the app's read, stated as the record's.
      const told =
        f.asOf === 'now'
          ? HOME_DRAWS_WEIGHT_ROW
            ? `The owner was told it is ${ask}.`
            : `The app's weight check reads it as ${ask}.`
          : `As of this window's end the app's weight check reads it as ${ask}${todayRow ? '' : '; it does not read so today'}.`
      return row(
        'Weight',
        `<b>Weighed ${reading(f.latest)}, down from ${reading(f.highBefore)} &mdash; ${weightLossPctText(
          f.latest.kg,
          f.highBefore.kg,
        )}${plan}.</b>${v1FirstSheet ? weightFlagRecency(f, snap) : ''}${weightSinceBit(f, snap)} ${weightSinceFlag(f, snap) ? `The ${fmtDayYear(f.latest.day)}` : 'The latest'} reading against the highest before it in the last ${num(
          f.windowDays,
        )} days, not a diagnosis; body condition was not assessed.${scales}${after} ${told}${v1FirstSheet && (f.asOf === 'now' || !todayRow) ? weightFlagIntakeBit(snap) : ''}`,
      )
    }
    case 'weight_unchecked':
      return row(
        'Weight',
        `<b>The weigh-in record did not load in full</b>, so the app&rsquo;s weight-loss check ran on part of it and may have missed a loss. Weigh the patient.`,
      )
    case 'engine_other': {
      const words: Record<string, string> = {
        incident_red_flag: `a red flag on a photographed incident${ptr.incidents === null ? '' : ` (${ptr.incidents})`}`,
      }
      // The words are this file's own markup (v2's pointer carries &ldquo; entities), so they are
      // not escaped again; an unnamed type is engine text and is (CUL-2455: v2 printed "&ldquo;").
      const named = f.findingTypes.map((t) => words[t] ?? h(t.replace(/_/g, ' ')))
      return row('Also flagged', `The app's checks also flagged ${named.join('; ')}. This report does not detail ${f.findingTypes.length === 1 ? 'it' : 'them'} here.`)
    }
    case 'symptom_worsening': {
      // windowDays is the comparison-window LENGTH (7 = week-over-week); priorDays/
      // currentDays are the distinct symptom-DAYS WITHIN each window (density) — not the
      // window length. Conflating them printed an untraceable "prior 2 days" (cold-read
      // blocker). Every number here traces to appendix A: {priorCount} episodes in the
      // prior {windowDays}-day window, {currentCount} in the recent one.
      const sym = h(symptomLabel(f.symptomType))
      const w = f.windowDays
      const detail =
        f.trigger === 'more_days'
          ? `${sym} is spreading across more days — ${num(f.currentCount)} episode${
              f.currentCount === 1 ? '' : 's'
            } on ${num(f.currentDays)} of the recent ${num(w)} days, up from ${num(f.priorDays)} day${
              f.priorDays === 1 ? '' : 's'
            } with an episode in the prior ${num(w)} days.`
          : `${sym} rose from ${num(f.priorCount)} episode${f.priorCount === 1 ? '' : 's'} in the prior ${num(
              w,
            )} days to ${num(f.currentCount)} in the recent ${num(w)} days.`
      return row('Worsening', `<b>Rising frequency.</b> ${detail}`)
    }
    case 'protein_mismatch': {
      // B-704 §6 — the wrong-primary trial food, made a lead safety line rather than a
      // buried disclosure (`vet-report-cold-read` 2026-08-05). The load-bearing sentence
      // is the CONSEQUENCE: if the recorded protein is the real antigen, the trial diet
      // ITSELF is off-target, so the "nearly clean" exposure count is a false-reassurance
      // read. Trial-level and non-causal; never "wrong food" / "mistake" (§8). It states
      // which baseline the figures use so a vet is not misled by them, and moves no count.
      const labels = f.trialDietLabels.length ? h(f.trialDietLabels.join(' / ')) : 'the trial food'
      const recorded = h(capProtein(f.recordedProtein))
      const food = h(capProtein(f.foodProtein))
      return row(
        'Trial protein',
        `<b>The recorded trial protein is not the protein on the trial food&rsquo;s label.</b> The owner recorded <b>${recorded}</b> as this trial&rsquo;s protein; ${labels} lists <b>${food}</b> as its main protein. This record cannot resolve which is the elimination antigen. The exposure figures on this report are measured against ${food} (the food&rsquo;s label); <b>if ${recorded} is the intended antigen, every feeding of the trial diet is itself off-target and the elimination cannot be confirmed from this record.</b> Worth confirming the bag against the prescription.`,
      )
    }
  }
}

/** "3–16 days" / "3 days" / "1 day" — a late entry's lag, floored to whole days (CUL-2001). */
function lateLagPhrase(l: NonNullable<SymptomAggregate['lateLogged']>, unit: 'days' | 'd'): string {
  const range = l.minDays === l.maxDays ? num(l.minDays) : `${num(l.minDays)}&ndash;${num(l.maxDays)}`
  if (unit === 'd') return `${range}&nbsp;d`
  return `${range} ${l.minDays === l.maxDays && l.minDays === 1 ? 'day' : 'days'}`
}

/**
 * THE RECORD SAYS HOW LATE IT WAS WRITTEN (CUL-2001). Page 1 reads every symptom count, date
 * and timing association off `occurredAt`; only appendix A printed when each entry was logged.
 * The demo record's four vomits were all entered in one sitting, 3 to 16 days after the times
 * given for them, and page 1 read them as if caught as they happened — a vet then trusts the
 * trend, the counts and the food timing as observed, and a recalled record can miss episodes.
 *
 * So the lag is stated directly under the headline, where the symptom count is first read.
 * LOUD by construction: it can only say the record may hold LESS than happened, never that it
 * is complete. Silent when nothing was logged a day or more late — never "all logged on time",
 * which would be a completeness claim the page cannot make.
 */
function lateLoggedNote(snap: ReportSnapshot): string {
  const late = snap.symptoms.filter((s) => s.lateLogged !== null)
  if (late.length === 0) return ''
  const clauses = late.map((s) => {
    const l = s.lateLogged!
    const allOfType = l.count === s.count
    // Entered together is a reconstruction, not a lagging log — the cold read's r2 blocker: "3–16
    // days after" alone reads as an ongoing log with a delay.
    const sitting = l.oneSittingDay ? ` together on ${h(fmtDay(l.oneSittingDay))}` : ''
    const who = allOfType && l.count > 1 ? `All ${num(l.count)}` : `${num(l.count)} of ${num(s.count)}`
    return `${who} ${h(symptomLabel(s.type).toLowerCase())} ${s.count === 1 ? 'entry was' : 'entries were'} entered${sitting} ${lateLagPhrase(
      l,
      'days',
    )} after the time given for ${l.count === 1 ? 'it' : 'them'}`
  })
  const all = late.every((s) => s.lateLogged!.count === s.count)
  const one = late.length === 1 && late[0].lateLogged!.count === 1
  const lead = one ? (all ? 'It was' : 'That one was') : all ? 'They were' : 'Those were'
  return `
  <div class="latelog">${clauses.join('; ')}. ${lead} recalled, not recorded as ${one ? 'it' : 'they'} happened, so the counts on this page may miss episodes, and the dates and times may be off. <span class="qual">Late means logged ${num(
    LATE_LOG_MIN_HOURS,
  )}&nbsp;h or more after; each entry's logged time is in appendix&nbsp;A.</span></div>`
}

function headline(snap: ReportSnapshot): string {
  const q = snap.clinicalQuestion
  const prim = snap.atAGlance.primarySymptom
  // CUL-2718 (QUIET): with no symptom logged this fell back to "the logged observations", which
  // reads as a sign being tracked and quiet. Absence is the record's, never the patient's: both
  // branches below say none was logged, in the monitoring tile's words.
  const primPhrase = prim ? `${h(symptomLabel(prim.type).toLowerCase())} (${num(prim.count)} logged)` : null
  // Adversarial pass 1 (QUIET, both): the sentence is scoped to what it counted. "Other" entries and
  // the owner's daily looks sit outside the symptom count, so they are named beside it, and the
  // trial days outside the window carry their own count where the window is named (below).
  const uncat = snap.provenance.uncategorisedObservations
  const noneLogged = `<b>No symptom entry was logged in this window</b>: an absence in the record, not a finding that there were none.${
    uncat > 0
      ? ` ${uncat === 1 ? 'One observation' : `${num(uncat)} observations`} logged as &ldquo;other&rdquo; ${uncat === 1 ? 'is' : 'are'} not in that count.`
      : ''
  }${snap.noticed !== null ? ' The owner&rsquo;s daily looks are reported separately and are not in it.' : ''}`
  if (q.question === 'diet_trial_working' && snap.diet.trial) {
    const t = snap.diet.trial
    const food = t.foodLabel ? h(t.foodLabel) : 'a diet trial'
    // ── A NAMED VET AND THE WINDOW MARKER NEVER SHARE THIS SENTENCE ─────────────
    //
    // `vet-report-cold-read`, 2026-09-17, focused re-read, verdict NOT SAFE — and it
    // made the binding itself: *"'(window extended)' is an agentless passive. The
    // sentence offers exactly one agent, names him, and places him four words before
    // the revision flag. An agentless passive that close to the only named agent
    // inherits that agent. I did not have to infer anything; I had nothing else to
    // attach it to."*
    //
    // Strict grammar says the participle post-modifies "a diet trial" and the
    // parenthetical is a separate annotation on the day count. That parse is defensible
    // and it is not the one a reader makes at speed — and at speed is this line's whole
    // design brief.
    //
    // THE DIRECTION OF THE ERROR IS WHAT MAKES IT UNSHIPPABLE. With the box TICKED the
    // block corrects it downstream ("Owner reports the change was directed by a vet" —
    // unnamed, owner-sourced). With the box UNTICKED there is no such sentence, so the
    // binding stands over a record holding NO attestation for the change at all: *"the
    // less the record knows, the less the page hedges"*, which is absence rendered as a
    // positive.
    //
    // So the name yields, not the marker. It is not lost — the trial block restates it
    // as "Trial directed by <name>", scoped to what it attributes, on the same page. And
    // the suppression is conditional: on the overwhelming majority of reports, where no
    // window ever moved, this line is byte-identical to what it has always rendered.
    const vet =
      t.vetName && !snap.trial?.windowChange ? `, directed by ${h(t.vetName)}` : ''
    // "Day 46 of 56" asserts a trial that is RUNNING. When the record shows an off-trial
    // protein in the trial food or continuously available in a bowl, that assertion is
    // the wrong frame for everything below it — and a cold read proved the cost: scanning
    // top-down and stopping early yielded "40 days of diarrhoea on a well-adhered duck
    // trial → not food-responsive → scope her", when the honest reading was "this has
    // never been an elimination trial; the symptom figures are uninterpretable as a trial
    // result." Opposite plans, and the expensive one was the one the page invited.
    //
    // So the qualifier rides the headline itself, not a section six blocks down. It says
    // what the record shows and stops — no verdict on whether the trial "failed", which is
    // the clinician's call and not derivable from an exposure set.
    const breach = trialProteinBreaches(snap)
    // All three breach paths belong here, and that is safe where it was NOT safe in the
    // diet section: this sentence names the PROTEIN and the PET, never the food, so it
    // cannot mis-attribute the source. "The record shows Chicken in Cooper's diet during
    // the trial" is true of a contaminated trial diet, a contaminated permitted treat and
    // an ad-lib bowl alike, and points at the diet section for which.
    const breachNames = [
      ...new Set([
        ...breach.inTrialFood,
        ...breach.permittedExtras.flatMap((c) => c.extraProteins),
        ...breach.freeFed,
      ]),
    ]
    // "reaching {pet}" asserted CONSUMPTION, and a free-fed bowl is exactly the exposure
    // we cannot say that about — more so a bowl shared with another pet, whose
    // "intake not directly observed" caveat sits a block below, on the line a scanner
    // stops before. Promoting the fact has to promote its qualifier with it: "in the
    // diet" is true of a contaminated trial food AND an available bowl without claiming
    // either was eaten.
    const availabilityBit = breach.freeFed.length
      ? ` (some of it${breach.fromSharedBowl ? ' in a bowl shared with another pet' : ' free-fed'}; intake not directly observed)`
      : ''
    const breachBitBase = breachNames.length
      ? ` <b>The record shows ${h(proteinList(breachNames.map(capProtein)))} in ${h(
          snap.signalment.name,
        )}&rsquo;s diet during the trial${availabilityBit}</b> — see the diet section before reading the trial as a result.`
      : breach.targetUnknown
        ? ` <b>No main protein is recorded for the trial food, so its other proteins cannot be checked against the trial.</b> Its full set is in appendix&nbsp;B.`
        : ''
    // CUL-2581 (stopgap; cold read at the bundle's head, QUIET): intact protein beside a hydrolysed
    // trial diet is the breach such a trial cares about, and it sat only in the diet section while
    // this line named a different protein. Said here too; no count moves.
    const intact = hydrolysedIntactText(snap)
    const breachBit = `${breachBitBase}${intact ? ` <b>${h(intact.lead)}</b> See the diet section.` : ''}`
    // PRESENT TENSE IS A CLAIM. A trial the owner completed or stopped still
    // describes this report (§7's day-after-completion AC), and "Tracking X as a
    // diet trial — day 19 of 28" over a diet the cat came off three weeks ago is
    // B-455 rendered in words. `trialDayPhrase` also refuses to print "day 61 of 56":
    // Dr. Chen on the design lock — "an app that renders Day 61 of 56 tells me nobody
    // is reading it" — and with 70–80% of trials abandoned, overrun is the steady state.
    const tb = snap.trial
    // CUL-2092 — "COMPLETED" IS A CLAIM ABOUT LENGTH TO A VET, and the first bolded word on
    // the page. `completed` only means the owner tapped the milestone, so a trial marked
    // complete at day 23 of 56 led "Completed:" and the cold read took it for a full course.
    // Same predicate as the stop row's "Marked complete at day N — X days short": the trial's
    // OWN span, never the report window (B-600).
    const completedLead =
      tb && tb.trialDaysElapsed < tb.targetDurationDays ? 'Marked complete early' : 'Completed'
    const lead = tb && tb.status !== 'active'
      ? `${tb.status === 'completed' ? completedLead : 'Stopped early'}: <b>${food}</b> as a diet trial${vet}`
      : `Tracking <b>${food}</b> as a diet trial${vet}`
    // ── TWO SPANS IN ONE SENTENCE, AND THE COUNT HAD NO WINDOW (B-600) ─────────
    //
    // `trialDayPhrase` counts the TRIAL ("day 73 of 84"); `primPhrase` counts the
    // WINDOW ("vomiting (1 logged)"). Bolded, first line of the page, no denominator
    // on the count and no dates on either — so the cold read carried the 1 across the
    // 73 and left with "one vomit in seventy-three days on the diet, it's working,
    // finish it and rechallenge." The record supports "once in the eleven logged days
    // of a thirty-one day window", and the two readings end in opposite plans.
    //
    // The trial block's slice disclosure could not save it: that sentence lives four
    // paragraphs down and its own scoping word was "below", which excludes this line
    // by construction. A disclaimer that exempts the sentence needing it is not a
    // disclaimer. So the window rides the headline, at the count, where the collision
    // happens.
    //
    // It names only `outside` and `trialDaysElapsed` — both authoritative — and asserts
    // nothing about how many days it DOES show. The symptom count beside it is over the
    // report window while the trial block's figures are over the overlap, and those two
    // spans are not always equal; a single number here would have to be one or the
    // other and would be read as both.
    // ── THE TARGET IS NOT NECESSARILY THE PLAN, AND THIS IS WHERE THAT BITES ────
    //
    // `vet-report-cold-read`, 2026-09-17, a BLOCKING finding on the artifact: *"a target
    // minted on the generation date, presented as the plan, with no marker anywhere above
    // the fold"*. The trial block carries the full sentence — from what, when, and how far
    // past the original window the trial has run — but it sits below the weight block and
    // the at-a-glance strip, and this line is what a 60-second scan reads first. A vet
    // reading "day 50 of 64" unqualified schedules a recheck against a plan that did not
    // exist yesterday.
    //
    // FOUR WORDS, AND THE DETAIL STAYS IN THE BLOCK. The marker's job is only to stop the
    // number reading as the original design; the moment it tried to carry the from-value
    // or the date it would be competing with `breachBit` below, which is the most
    // actionable sentence on the page.
    //
    // ⚠️ HEADLINE ONLY, DELIBERATELY. The "Trial diet" row at the foot of page 1 repeats
    // "day 50 of 64" and is NOT marked, because it sits BELOW the block: by the time a
    // reader reaches it the full clause is behind them. The rule is mark the number where
    // the reader meets it BEFORE the explanation, never after — a third mention of one
    // fact in one band is the defect this report has paid for elsewhere.
    //
    // The verb follows the arithmetic, same as the block's (`extended` / `shortened` /
    // `changed`), so a shortened window is never announced as an extension here either.
    const windowMovedBit = tb?.windowChange
      ? ` (window ${h(tb.windowChange.direction)})`
      : ''
    const outsideHere = tb ? tb.trialDaysOutsideRange.before + tb.trialDaysOutsideRange.after : 0
    const windowBit =
      outsideHere > 0 && tb
        ? ` <b>This report covers ${h(fmtRange(snap.scope.startDate, snap.scope.endDate))} &mdash; ${num(
            outsideHere,
          )} of the trial&rsquo;s ${num(tb.trialDaysElapsed)} days fall outside it</b>${
            // The absence must not outrun the trial days it does not cover: their count rides here.
            primPhrase ? '' : trialCropSymptomClause(snap, outsideHere)
          }, so ${primPhrase ? 'the count above' : 'that absence'} is over that window, not over the trial.`
        : ''
    // CUL-1978 — THE DISCRETE BREACHES RIDE THE HEADLINE TOO. `breachBit` names proteins the
    // record shows inside a food or a bowl; a beef dinner logged four times is neither, so
    // the demo's headline read "Tracking … day 19 of 42" over four off-diet feedings that only
    // the exposure tile mentioned. Same count and span as that tile, so the two cannot differ.
    const offDiet = tb && !tb.allowedSetUnavailable ? tb.exposures.offDiet : 0
    // CUL-2529 instance 2 (QUIET) — NAME WHAT THEY CARRIED, AND WHEN. Nyx's sheet 1 read "11 of 167
    // … did not match" and never said chicken, while the vomiting that rose after chicken came back
    // (Oct 18–19) sat on printed pages 3–4. Read off the same items appendix C lists, so the two
    // cannot disagree; a feeding carrying no recorded off-trial protein is counted, never dropped.
    const carriedBit = tb && offDiet > 0 ? headlineOffDietCarried(tb) : ''
    // CUL-2714 (QUIET): beside a documented refusal "1 of 22 … did not match" counted 21 refused bowls
    // as feedings of the diet, and "before reading the trial as a result" framed one treat as the
    // reason the result is in doubt. There the count stands bare, as a fact, with its days.
    // Adversarial pass 1 (QUIET): only where the refusal band already leads page 1 above this line.
    // A refusal the band does not raise (one bout of a few rated bowls) has no warning above the
    // headline, so the ratio and its pointer stay: the louder form, never a line with no warning.
    const refused =
      !!tb && trialRefusalDocumented(tb) && snap.safetyFlags.some((f) => f.kind === 'trial_diet_refusal')
    const offDietBit =
      offDiet > 0 && tb
        ? refused
          ? ` <b>Fed off the trial diet: ${num(offDiet)} feeding${offDiet === 1 ? '' : 's'}</b>${carriedBit} (a floor).`
          : tb.belowCoverageFloor
          ? // CUL-747: below the coverage floor the count stands bare with its coverage, never "N of M".
            ` <b>Fed off the trial diet: ${num(offDiet)} feeding${offDiet === 1 ? '' : 's'}</b>${carriedBit} (${h(
              fmtRange(tb.evidenceStartDate, tb.evidenceEndDate),
            )}; ${belowFloorCoverageText(tb)}; a floor)${breachBit ? '.' : ' — see the diet section before reading the trial as a result.'}`
          : ` <b>${num(offDiet)} of ${num(tb.exposures.totalFeedings)} logged feedings did not match the trial diet</b>${carriedBit} (${h(
              fmtRange(tb.evidenceStartDate, tb.evidenceEndDate),
            )}; a floor)${breachBit ? '.' : ' — see the diet section before reading the trial as a result.'}`
        : ''
    const medsBit = tb ? headlineMedicationBit(snap, tb) : ''
    const unknownBowlBit = tb ? headlineUnknownBowls(snap, tb) : ''
    return `
  <div class="headline">${lead} &mdash; ${trialDayPhrase(tb, t.targetDurationDays)}${windowMovedBit}. ${
      primPhrase
        ? `Primary sign logged: <b>${primPhrase}</b>.`
        : noneLogged
    }${windowBit}${offDietBit}${unknownBowlBit}${breachBit}${medsBit}</div>`
  }
  const hasChronic = snap.safetyFlags.some((f) => f.kind === 'chronicity')
  const chronicBit = hasChronic ? ' Ongoing pattern — see the safety flags above.' : ''
  // CUL-3119 (QUIET): a bowl missing a food is an unknown exposure off a trial too.
  const unknownBowlBit = unknownBowlClause(noTrialUnknownBowlDays(snap), shortEventsPull(snap))
  return `
  <div class="headline">${
    primPhrase
      ? `Owner monitoring <b>${primPhrase}</b> over this window — no diet trial; symptom monitoring only.`
      : `${noneLogged} No diet trial; symptom monitoring only.`
  }${chronicBit}${unknownBowlBit}</div>`
}

/**
 * CUL-2529 instance 2 — the off-diet feedings' proteins, each with its count and days: ", carrying
 * Chicken (11) on Oct 18, Oct 19 and Oct 20". A food carrying several proteins counts once for each,
 * as the antigen tally does.
 *
 * CUL-2810 (QUIET) — a feeding with no off-trial protein on file is never described by that absence:
 * "7 with no off-trial protein recorded" read as seven feedings checked and found harmless, over a
 * food nobody read the label of. No panel on file says "ingredients not read". Proteins on file with
 * none flagged says only "protein content not confirmed": `panelWasRead` is "some protein is on
 * file", which a product name or an owner's typing also satisfies, and a bowl can be missing a food,
 * so no wording here may say a list was read and came back clean (cold read + adversarial pass 1).
 * "carrying" opens the clause only when a protein is named, so an unread food carries nothing in print.
 *
 * CUL-2813 (QUIET) — a named protein never hides an off-diet food with no protein on file beside it
 * (a food MISSING from an incomplete bowl is not covered here). A mixed bowl with one food's
 * protein flagged and another off-diet food never read printed only "carrying Chicken". It counts
 * under its protein AND under its own clause, worded as a second food so the two do not read as one
 * feeding described twice, with its count in the protein clause's own form; the bold lead takes `exposures.offDiet`, so no total doubles. Bowls only:
 * a plain feeding with a flagged protein has proteins on file by construction.
 */
export function headlineOffDietCarried(t: NonNullable<ReportSnapshot['trial']>): string {
  const off = t.exposures.items.filter((x) => x.classification.offDiet)
  if (off.length === 0) return ''
  const byProtein = new Map<string, { n: number; days: string[] }>()
  const unread: string[] = []
  const unconfirmed: string[] = []
  const partUnread: string[] = []
  const foodMissing: string[] = []
  for (const x of off) {
    const day = dayKeyOfIndex(x.dayIndex)
    const antigens = [...new Set(x.classification.antigens.map((a) => a.toLowerCase()))]
    if (antigens.length === 0) {
      if (x.panelWasRead === true) unconfirmed.push(day)
      else unread.push(day)
    } else if (bowlPartUnread(x)) partUnread.push(day)
    // CUL-2816 (QUIET): a named protein from a bowl missing a food is not the bowl's exposure.
    // Its own clause, independent of the part-unread one: a bowl can be both.
    // CUL-3119 (QUIET): and with no protein named, too. The clause no longer waits on one.
    if (x.incompleteBowl === true) foodMissing.push(day)
    for (const a of antigens) {
      const g = byProtein.get(a) ?? { n: 0, days: [] }
      g.n++
      g.days.push(day)
      byProtein.set(a, g)
    }
  }
  const named = [...byProtein.entries()]
    .sort((a, b) => b[1].n - a[1].n || a[0].localeCompare(b[0]))
    .map(([p, g]) => `${h(capProtein(p))} (${num(g.n)}) ${dayListText(g.days)}`)
  const clauses: string[] = []
  if (named.length > 0) clauses.push(`carrying ${named.join('; ')}`)
  // CUL-2816 (cold read): the bowl is named by its date, never by a "(n)" that sums beside the
  // bold lead as though it were a further feeding, and it follows the protein clause it qualifies.
  const missingClause =
    foodMissing.length > 0
      ? `the bowl${foodMissing.length === 1 ? '' : 's'} ${dayListText(foodMissing)} also held a food missing from the record`
      : ''
  if (missingClause && named.length > 0) clauses.push(missingClause)
  if (partUnread.length > 0) {
    clauses.push(`${BOWL_PART_UNREAD} (${num(partUnread.length)}) ${dayListText(partUnread)}`)
  }
  if (unread.length > 0) clauses.push(`ingredients not read for ${num(unread.length)} ${dayListText(unread)}`)
  if (unconfirmed.length > 0) {
    clauses.push(`protein content not confirmed for ${num(unconfirmed.length)} ${dayListText(unconfirmed)}`)
  }
  // With no protein named the clause follows the one that counts the bowl, so "also" has a referent.
  if (missingClause && named.length === 0) clauses.push(missingClause)
  return `, ${clauses.join('; ')}`
}

/**
 * CUL-3119 (QUIET) — the trial's `unclassifiable` count, split: feedings that named no food, and
 * mixed bowls whose record lacks a food (the trial block's `unknownBowls`, a subset). The two
 * partition the count, so neither sentence can say the other's thing. Nothing when the allowed
 * list is dark: no exposure was classified, and the trial block says so.
 */
export function unclassifiableSplit(t: NonNullable<ReportSnapshot['trial']>): {
  nameless: number
  bowls: NonNullable<NonNullable<ReportSnapshot['trial']>['exposures']['unknownBowls']>
} {
  const bowls = t.allowedSetUnavailable ? [] : t.exposures.unknownBowls ?? []
  // Never below zero, and never fewer bowls than listed: a list longer than the count is a
  // seam fault, and the louder reading keeps every bowl (the nameless sentence then drops).
  return { nameless: Math.max(0, t.exposures.unclassifiable - bowls.length), bowls }
}

/**
 * CUL-3119 (QUIET) — page 1's unknown-exposure clause: " <b>1 mixed bowl on Oct 3, 2026 held a food
 * missing from the record</b>, so what it carried is unknown (appendix C)." An elimination trial
 * is judged by everything the pet was exposed to, and a missing food is unknown whatever sits
 * beside it. Never counted off-diet: the record does not show a break, only that it cannot say.
 */
export function headlineUnknownBowls(snap: ReportSnapshot, t: NonNullable<ReportSnapshot['trial']>): string {
  return unknownBowlClause(unclassifiableSplit(t).bowls.map((b) => dayKeyOfIndex(b.dayIndex)), shortEventsPull(snap))
}

/** Meals are events: a short events pull makes every bowl count a floor (adversarial pass 1). */
function shortEventsPull(snap: ReportSnapshot): boolean {
  return (snap.incompletePulls ?? []).includes('events')
}

/**
 * CUL-3172 (QUIET) — the treat and table-food counts are events too: over a record read in part a
 * count is a floor and a zero is not an absence. One predicate for page 1 and appendices C and D,
 * so they cannot disagree. A whole pull prints as it did.
 */
function eventFloor(snap: ReportSnapshot, atLeast = 'at least '): string {
  return shortEventsPull(snap) ? atLeast : ''
}

/** The zero over a record read in part, worded once for the tile, the diet line and appendix C. */
const NOT_READ_IN_FULL = 'read from this record, which was not read in full'

/** "(1 unknown exposure above)" / "(at least 2 unknown exposures above)": appendix C's pointer. */
function unknownAbovePointer(snap: ReportSnapshot, n: number): string {
  return `(${shortEventsPull(snap) ? 'at least ' : ''}${num(n)} unknown exposure${n === 1 ? '' : 's'} above)`
}

/** The one wording, by day keys: the trial headline and the no-trial headline both use it. */
function unknownBowlClause(dayKeys: readonly string[], floor: boolean): string {
  const n = dayKeys.length
  if (n === 0) return ''
  return ` <b>${floor ? 'At least ' : ''}${num(n)} mixed bowl${n === 1 ? '' : 's'} ${dayListText(dayKeys)} held a food missing from the record</b>, so what ${
    n === 1 ? 'it' : 'they'
  } carried is unknown (appendix&nbsp;C).`
}

/** CUL-3119 — the no-trial report's unknown-exposure bowls, by day (undated ones are in appendix C). */
function noTrialUnknownBowlDays(snap: ReportSnapshot): string[] {
  return (snap.provenance.unknownExposureBowls ?? []).map((b) => b.dayKey).filter((d): d is string => d !== null)
}

/**
 * CUL-2813 — the one wording for a bowl's unknown food beside a named protein: headline, refusal
 * line, appendix C. It states what the record holds (no protein on file) and never contrasts it with
 * the named food as "not read": a protein on file is not a label read (cold read: the first wording,
 * "ingredients of another food … not read", told a vet the chicken food's list HAD been read).
 */
const BOWL_PART_UNREAD = 'a second food in the same bowl has no protein on file'

/**
 * CUL-2816 (QUIET) — the one wording for a bowl whose record lacks a food, beside a named protein:
 * headline and appendix C's Why column. Appendix B's "+ another food, mixed (record incomplete)"
 * and appendix C's own label say the same thing; a named protein never stands for the whole bowl.
 */
const BOWL_FOOD_MISSING = 'another food in the same bowl is missing from the record'

/**
 * CUL-2813 — a mixed bowl naming an off-trial protein while another off-diet food in it has no
 * ingredients on file (`panelWasRead` on a bowl is "every off-diet component's were", trial.ts).
 * Absent on a stored copy counts as not read: the louder reading.
 */
function bowlPartUnread(x: {
  classification: { antigens: readonly string[]; components?: unknown }
  panelWasRead?: boolean
}): boolean {
  return x.classification.antigens.length > 0 && !!x.classification.components && x.panelWasRead !== true
}

/**
 * CUL-2529 instance 1 (QUIET) — THE DRUGS ON THE FIRST SHEET. Nyx's sheet 1 printed the trial result
 * with no steroid in view: prednisolone Sep 21–Oct 11 first appeared on printed page 3, and a steroid
 * course and a working elimination draw the same improving curve. One clause per drug, from the same
 * overlap rows the trial block's "Medication during the trial" row prints, so the two cannot differ;
 * the partial-dose count rides with a course that has one (CUL-2440), so a vet never reads full dosing.
 */
export function headlineMedicationBit(snap: ReportSnapshot, t: NonNullable<ReportSnapshot['trial']>): string {
  const groups = new Map<string, { rows: TrialMedicationOverlap[]; supplement: boolean }>()
  for (const m of t.medicationOverlap) {
    const g = groups.get(m.drugName)
    if (g) g.rows.push(m)
    else groups.set(m.drugName, { rows: [m], supplement: m.isSupplement })
  }
  const clauses: string[] = []
  for (const [name, g] of groups) {
    const route = routeOfOverlap(snap, g.rows[0])
    const bits: string[] = []
    if (route) bits.push(h(routeLabel(route)))
    if (g.rows.length > 1) bits.push(`${num(g.rows.length)} courses`)
    else {
      const m = g.rows[0]
      if (m.recordStart || m.adHocDoses) bits.push('ad-hoc doses')
      else {
        const start = m.startedAt !== null && m.startedAt.slice(0, 10) < m.fromDate ? m.startedAt.slice(0, 10) : m.fromDate
        const still = m.activeAtWindowEnd ? ', still running' : ''
        bits.push(`${h(fmtDay(start))}&ndash;${h(fmtDay(m.toDate))}${still}`)
      }
    }
    // Each overlap row's OWN regimen (same name and start day, as `routeOfOverlap` matches), never a
    // same-name course that did not overlap (adversarial pass 1); an ad-hoc row has no course to count.
    const matched = g.rows
      .filter((m) => !m.recordStart && !m.adHocDoses && m.startedAt !== null)
      .map((m) => snap.medications.find((r) => r.drugName === name && r.startedAt.slice(0, 10) === m.startedAt!.slice(0, 10)))
      .filter((r): r is MedicationAdherence => r !== undefined)
    // Cold read at f8acadc: what the drug was for, from its own course(s) — a steroid given for the
    // cough the trial is also measuring is the confound a vet weighs first.
    const withInd = matched.filter((r) => !!r.indication?.trim())
    const indications = [...new Set(withInd.map((r) => r.indication!.trim().toLowerCase()))]
    // Every course carries it → "for X"; only some → say how many, so one course's indication is
    // never lent to another (final cold read: Motozol's second course has none on record).
    if (indications.length > 0 && withInd.length === g.rows.length) {
      bits.splice(route ? 1 : 0, 0, `for ${h(indications.join(' and '))}`)
    } else if (indications.length > 0) {
      const at = bits.findIndex((b) => b.endsWith(' courses'))
      const note = `${num(withInd.length)} for ${h(indications.join(' and '))}`
      if (at >= 0) bits[at] = `${bits[at]}, ${note}`
      else bits.push(`${note} of ${num(g.rows.length)}`)
    }
    const parts = matched.map((r) => ({ r, p: partialOf(r) })).filter((x) => x.p !== null)
    if (parts.length > 0) {
      const n = parts.reduce((a, x) => a + x.p!.n, 0)
      const whole = parts.every((x) => x.p!.wholeCourse) && matched.length === g.rows.length
      bits.push(
        whole
          ? `${num(n)} of ${num(matched.reduce((a, r) => a + r.lifetimeDosesLogged, 0))} doses partial`
          : `${num(n)} partial doses in this window`,
      )
    }
    if (g.supplement) bits.unshift('entered as a supplement')
    clauses.push(`${h(name)}${bits.length ? ` (${bits.join(', ')})` : ''}`)
  }
  for (const r of t.recordOnlyOverlap ?? []) {
    if (groups.has(r.drugName)) continue
    const bits = [
      r.isSupplement ? 'entered as a supplement' : null,
      r.route ? h(routeLabel(r.route)) : null,
      'ad-hoc doses on record across the trial',
    ].filter(Boolean)
    clauses.push(`${h(r.drugName)} (${bits.join(', ')})`)
  }
  // CUL-1919 (QUIET): a course that ended before the trial but inside its masking tail. Sheet 1 is
  // where a vet reads the result, so the steroid stopped two days before Day 1 is named here too.
  const tailClauses = (t.maskingTailOverlap ?? []).map((m) => `${tailName(m)} (${tailEndedBit(m)})`)
  const join = (xs: string[]) => (xs.length === 1 ? xs[0] : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`)
  if (clauses.length === 0 && tailClauses.length === 0) return ''
  const tailPart = tailClauses.length > 0 ? `ended before the trial but may still have been acting: ${join(tailClauses)}` : ''
  const lead =
    clauses.length === 0
      ? `Medication ${tailPart}`
      : `Medication overlapping the trial: ${join(clauses)}${tailPart ? `; ${tailPart}` : ''}`
  return ` <b>${lead}</b>, so a change in the signs cannot be attributed to the diet alone (diet-trial block).`
}

/** Days from one 'YYYY-MM-DD' to a later one; null when either does not parse. */
function daysBetweenKeys(from: string, to: string): number | null {
  const a = Date.parse(`${from.slice(0, 10)}T00:00:00Z`)
  const b = Date.parse(`${to.slice(0, 10)}T00:00:00Z`)
  return Number.isFinite(a) && Number.isFinite(b) ? Math.round((b - a) / 86_400_000) : null
}

/** Past this, the Weight flag says how old its latest reading is (CUL-2529 instance 6). */
export const WEIGHT_STALE_DAYS = 14

/**
 * CUL-2529 instance 6 (QUIET) — HOW OLD THE LATEST READING IS, ON THE FLAG. Nyx's 15% loss rested on
 * one weigh-in, 50 days before the report, and only the trial block's prose said none followed. A vet
 * reads "3.73 kg" as her weight today. Record-anchored dates, so a date may reach outside the window
 * (C-19); the gap is days between two named dates, never a duration re-derived from a detector.
 *
 * The anchor is the row's own tense (adversarial pass 1): a row about today counts to the day the
 * report was generated (a past custom window silenced the line on a 50-day-old reading), and a
 * window-end row counts to the window's end. "No weigh-in after it" is said only when this reading is
 * the latest on record; otherwise the line names the gap and that a later reading exists.
 */
export function weightRecencyBit(
  latestDay: string,
  anchorDay: string,
  anchor: 'generated' | 'window_end',
  latestOnRecord: boolean,
): string {
  const gap = daysBetweenKeys(latestDay, anchorDay)
  if (gap === null || gap <= WEIGHT_STALE_DAYS) return ''
  const weeks = Math.floor(gap / 7)
  const span = `${num(gap)} days (${num(weeks)} week${weeks === 1 ? '' : 's'}) before ${h(fmtDayYear(anchorDay))}, ${
    anchor === 'generated' ? 'when this report was generated' : 'the end of this report&rsquo;s window'
  }`
  return latestOnRecord
    ? ` <b>No weigh-in is recorded after it:</b> it is ${span}.`
    : ` <b>This reading is ${span}</b>; a later weigh-in is on record.`
}

/**
 * CUL-2274 — does Home draw the weight_loss finding as a row the owner reads? Not yet: SignalZone has
 * no title rule for it until PR-37 (CUL-1414), so the set stays live without being drawn. The weight
 * row says "The owner was told" only when this is true; PR-37 flips it in the PR that draws the row.
 * A vet reads "the owner was told" as a warning the owner had and acted on, or declined to.
 */
export const HOME_DRAWS_WEIGHT_ROW = false

/**
 * CUL-3547: a warned loss stays until the weight is regained, so today's flag can name a weigh-in a
 * newer, higher one has followed. That one, or null: the flag never calls the low reading the latest
 * beside it. A past window's own flag keeps the words it had.
 */
function weightSinceFlag(f: Extract<SafetyFlag, { kind: 'weight_loss' }>, snap: ReportSnapshot): { kg: number; date: string } | null {
  const w = snap.weight.latest
  return f.asOf === 'now' && w && w.date > f.latest.day ? w : null
}

function weightSinceBit(f: Extract<SafetyFlag, { kind: 'weight_loss' }>, snap: ReportSnapshot): string {
  const w = weightSinceFlag(f, snap)
  return w ? ` <b>Weighed ${weightReadingText(w.kg)} since, on ${fmtDayYear(w.date)}</b>: the loss is not confirmed as regained.` : ''
}

function weightFlagRecency(f: Extract<SafetyFlag, { kind: 'weight_loss' }>, snap: ReportSnapshot): string {
  const generated = localDayKeyOf(snap.generatedAt, snap.timezone)
  const latestOnRecord = !snap.weight.latest || snap.weight.latest.date <= f.latest.day
  // Adversarial pass 2 (QUIET): a window-end row whose reading is still the latest on record counts
  // to the generation day too, or a 93-day-old reading on a past window printed no age beside "it
  // does not read so today". Only a reading a later one superseded is counted to the window's end.
  const toGenerated = f.asOf === 'now' || latestOnRecord
  return weightRecencyBit(f.latest.day, toGenerated ? generated : snap.scope.endDate, toGenerated ? 'generated' : 'window_end', latestOnRecord)
}

/**
 * CUL-2529 instance 8 (QUIET) — INTAKE COVERAGE WHERE THE WEIGHT LOSS IS READ. "Intake recorded for 3
 * of 241 meals" sat in the Feeding row on printed page 7 and in appendix E, while the 15% loss led
 * sheet 1: a vet weighing inadequate intake read the loss with no word that intake was barely
 * recorded. Same counts as the Feeding row (`mealCounts`), so the two cannot differ. Silent only when
 * every meal carries a rating, or none was logged (the Feeding row says that).
 */
export function weightFlagIntakeBit(snap: ReportSnapshot): string {
  const { logged, rated } = mealCounts(snap.diet)
  // Adversarial pass 2 (QUIET): no meal logged at all is the extreme case, never a silence.
  if (logged === 0) {
    return ` <b>No meal is logged in this window</b>, so this record cannot show how much ${h(snap.signalment.name)} is eating.`
  }
  if (rated >= logged) return ''
  return ` <b>Intake was recorded for ${num(rated)} of ${num(logged)} meal${logged === 1 ? '' : 's'} logged in this window</b>, so this record cannot show how much ${h(
    snap.signalment.name,
  )} is eating.`
}

// ── The diet-trial block (B-417 §7) ──────────────────────────────────────────
//
// C4, CLOSED (PM, 2026-07-25, against the round-2 mock): TWO-ELEMENT. It ships the
// medication overlap and the interpretability statement; `diet_class` and the
// derived prior-diet line were cut (the latter survives as B-217).
//
// The block sits ABOVE the symptom trend because §7 rules the report's hierarchy
// the OPPOSITE way round from the card's, deliberately: "the card's job is keeping
// the owner in the trial; the report's job is letting the vet act", so the card
// leads with progress and the report leads with coverage and exposures.
//
// FOUR THINGS MAY NEVER APPEAR HERE, and each one is a rendered sentence someone
// tried to write:
//   • The NEGATIVE claim (§5.2 / G2). No "no off-diet foods logged", at any
//     coverage. The affirmative "all N matched" is a statement about the RECORD and
//     is gated on `mayClaimAllMatched`, which can only ever withhold it.
//   • A VERDICT on the trial (§6.1). Coverage, exposures and the symptom trend are
//     three separate facts; the owner supplies the outcome; the vet decides.
//   • A SCORE for the owner (§6.9). No percentage, grade, bar, streak or badge —
//     coverage is a data-quality statement about the record, never a performance
//     statement about the person.
//   • An ADHERENCE line over a diet that was not eaten. A trial the pet refused is
//     structurally incapable of reading as one that was followed (the round-1b
//     Jordan finding: "All 54 matched the trial diet" three lines above "wouldn't
//     eat it").
/**
 * CUL-2581 (stopgap; the wording and whether these foods count as off-diet await a clinical
 * ruling) — the foods listing the trial's protein INTACT beside a hydrolysed trial diet, as plain
 * text both renderers share (v1's trial block escapes it, v2's record line is escaped by its
 * renderer). Null when the trial is not read as hydrolysed or no such food was fed.
 *
 * LOUD BY CONSTRUCTION: it names every such food and says plainly that the report's counts do not
 * include them, so a clean off-diet tally beside it cannot read as a clean trial.
 */
export function hydrolysedIntactText(snap: ReportSnapshot): { lead: string; rest: string } | null {
  const ht = snap.diet.hydrolysedTrial
  if (!ht || ht.intactFoods.length === 0) return null
  const p = ht.protein
  const list = ht.intactFoods
    .map((f) =>
      f.kind === 'free_fed'
        ? `${f.foodLabel} (free-fed bowl)`
        : `${f.foodLabel} ×${f.feedings}`,
    )
    .join(', ')
  return {
    lead: `${capProtein(p)} fed intact beside a hydrolysed ${p} trial diet.`,
    rest: `${ht.intactFoods.length === 1 ? 'This food is' : 'These foods are'} recorded with ${p}, with nothing saying it is hydrolysed: ${list}. Intact ${p} is the exposure a hydrolysed ${p} trial is meant to exclude; ${
      ht.intactFoods.length === 1 ? 'it is' : 'they are'
    } not counted as off-diet anywhere on this report.`,
  }
}

export function dietTrialSection(snap: ReportSnapshot): string {
  const t = snap.trial
  if (!t) return ''
  const pet = h(snap.signalment.name)
  const rows: string[] = []

  // ── Identity ────────────────────────────────────────────────────────────────
  const labels = t.trialDietLabels.length
    ? t.trialDietLabels.map((l) => h(l)).join(' + ')
    : 'Trial diet (not named)'
  // B-704 §7.4 — NAME THE PROTEIN. `trialTargetProtein` is the EXPOSURE BASELINE (the
  // derived-first key every off-trial marking on this page is measured against), so the
  // identity names the same protein the exposure figures use — the two can never disagree.
  // When the owner CONFIRMS that protein the provenance says so ("owner-confirmed"); when
  // it was read off the label it says that instead; and on a MISMATCH the baseline is the
  // food's own protein (duck), the identity names it as label-read, and the owner's
  // different word (rabbit) leads the safety band above as a `protein_mismatch` flag —
  // never a false "owner-confirmed" over the food's protein. No protein resolves
  // (hydrolyzed / cleared / a thin trial food with no stored value) → the food-label-led
  // form, never a bare "Elimination diet trial —" with nothing after the dash.
  const protein = snap.diet.trialTargetProtein
  const prov = snap.diet.trialProteinProvenance
  // CUL-2492: "CONFIRMED" AND "READ FROM THE LABEL" ARE CLAIMS ABOUT THE PANEL. The owner's word
  // corroborates the label only where the panel was captured and read (`panelComplete`, the same
  // verdict behind every "ingredient list not captured" in the appendices); over a trial diet whose
  // panel nobody captured, the protein is the owner's entry and nothing checked it. Cooper's row read
  // "owner-confirmed protein" over a panel nobody captured. Absent is not read (a frozen snapshot).
  // With several trial-diet foods, some read and some not, neither word is true of the set, so the
  // line says how many were read. COLD READ, pass 1: a photo-sourced protein is not a read panel
  // (nyx-live's RC Wet carries photo-read proteins and no captured panel), so `source` is not the test.
  const primaryFoods = t.permittedFoods.filter((f) => f.role === 'primary_diet')
  const unreadPrimary = primaryFoods.filter((f) => f.panelComplete !== true)
  const readCount = primaryFoods.length - unreadPrimary.length
  const labelRead = primaryFoods.length > 0 && unreadPrimary.length === 0
  const partRead = !labelRead && readCount > 0
  const partWord = `ingredient panel read for ${num(readCount)} of the ${num(primaryFoods.length)} trial-diet foods`
  const provWord = !prov
    ? ''
    : prov.source === 'owner'
      ? `${
          labelRead
            ? 'owner-confirmed protein'
            : partRead
              ? `owner-entered protein; ${partWord}`
              : 'owner-entered protein; label not read'
        }${prov.confirmedDay != null ? ` &middot; recorded on day ${num(prov.confirmedDay)}` : ''}`
      : labelRead
        ? 'protein read from the trial diet&rsquo;s label'
        : partRead
          ? `protein from the trial diet&rsquo;s food records; ${partWord}`
          : 'protein as entered on the trial diet&rsquo;s food record; label not read'
  // (declared above `identity` so the day phrase can take the same decision)
  // THE TRIAL'S OWN DATES TAKE THE BAND'S YEAR DECISION TOO (CUL-746 pass 4). These sit
  // twelve words from the Allowed list and the exposure clause, so leaving them bare is
  // the same one-band-two-renderings defect one row up: a stale trial rendered "Started
  // Nov 15" for 2024 beside "day 463 as of Feb 20", and a completed trial rendered
  // "Nov 2 – Jan 20" for a span crossing New Year. Containment is deliberately NOT
  // applied to them (see `permissionDatesNeedYear`) — a trial starting before the window
  // is the ordinary shape of every mid-trial report.
  const identityDay = permissionDatesNeedYear(t) ? fmtDayYear : fmtDay
  const identity: string[] = [
    // THE JOIN NEEDS ITS OWN PUNCTUATION (cold read round 10, all four artifacts). The
    // phrase was concatenated straight onto the next clause, and on an ended trial that
    // produces a FALSE COMPOUND: "of a 42-day window Jun 1 – Jun 19 · stopped early"
    // asserts a 42-day window spanning nineteen days. A later sentence corrects each
    // one, which is why no artifact was blocked by it — and why one delimiter fixes it
    // on all four.
    protein
      ? `Elimination diet trial &mdash; <b>${h(capProtein(protein))}${snap.diet.hydrolysedTrial ? ' (hydrolysed)' : ''}</b> &middot; ${trialDayPhrase(
          t,
          t.targetDurationDays,
          identityDay === fmtDayYear,
        )}.`
      : `${labels} &middot; ${trialDayPhrase(t, t.targetDurationDays, identityDay === fmtDayYear)}.`,
  ]
  // ── §5.1 — THE WINDOW MOVED, AND WHEN (CUL-1041) ───────────────────────────
  //
  // It sits HERE, directly under the day phrase, because the sentence above it is the
  // one it qualifies: "day 60 of 84" is byte-identical on a trial designed for twelve
  // weeks and on an eight-week trial extended at day 56, and *that the signs had not
  // resolved at eight weeks* is the finding the extension is evidence of (TE-4). The
  // placement follows this block's own precedent — `allowedSetChangedAfterStart` says
  // "the allowed list changed after the trial started" on the row holding the list,
  // not on the headline.
  //
  // It is NOT on the page-1 headline. That line carries two conditional bold
  // escalations already, for a truncated scope and for a protein breach in the diet,
  // and the breach is the most actionable sentence on the page; a third dilutes them.
  const windowMoveLine = trialWindowChangeLine(t, identityDay)
  // The food labels + provenance sub-line, only when the lead named the protein instead
  // of the labels (else the labels already lead and this would repeat them). The labels
  // ALWAYS ride this line so they never vanish; the provenance word rides it only when
  // present (it always is in production — provenance travels with the resolved protein —
  // but a display-only fixture may omit it, so no dangling delimiter either way).
  if (protein) identity.push(`${labels}${provWord ? ` &middot; ${provWord}` : ''}.`)
  identity.push(
    t.status === 'active'
      ? `Started ${h(identityDay(t.startedAt))}.`
      : `${h(identityDay(t.startedAt))} &ndash; ${h(identityDay(t.endedAt))} &middot; ${
          t.status === 'completed' ? 'completed' : 'stopped early'
        }.`,
  )
  if (t.indication) identity.push(`Indication: ${h(indicationLabel(t.indication))}.`)
  // "TRIAL directed by", because an unscoped attribution is BORROWED by the sentence
  // beside it (CUL-1041, `vet-report-cold-read` 2026-09-17, verdict NOT READY on the
  // extended-late artifact). This row now carries two attributable acts — starting the
  // trial and moving its window — and a bare "Directed by Dr. A. Chen" names neither,
  // so on a window that moved with NO recorded attribution the reader reaches for the
  // only name in the paragraph: *"A vet concludes they authorised a 22-day-retroactive
  // re-dating of a lapsed trial that they may never have seen. I would be signing off
  // on my own supposed decision."* The two-sided rule (§5.1) makes the absence of an
  // attribution silence; it cannot also make it immune to a neighbour. One word scopes
  // the sentence to what it actually attributes.
  if (t.vetName) identity.push(`Trial directed by ${h(t.vetName)}.`)
  if (t.stoppedReason) identity.push(`<b>${h(stoppedReasonLine(snap.signalment.name, t.stoppedReason, t))}</b>`)
  rows.push(kv('Trial', identity.join(' ')))
  // CUL-2581 (stopgap): intact protein beside a hydrolysed trial diet, said directly under the
  // trial it threatens. Display only; the ruling on counting it is the PM's.
  const intactLine = hydrolysedIntactText(snap)
  if (intactLine) rows.push(kv('Intact protein', `<b>${h(intactLine.lead)}</b> ${h(intactLine.rest)}`))
  // ── ITS OWN ROW, AND AFTER THE NAME — THE FOURTH COLD READ'S FINDING ────────
  //
  // Three rounds of copy repair fought this as a wording problem and it was a LAYOUT
  // one. The reviewer, given the repaired page, still attributed the extension to the
  // named vet at ~75–80% and diagnosed why: *"It separates them in the data and merges
  // them on the page. This is a render defect, not a data defect."* Four mechanisms, all
  // of them properties of one joined paragraph rather than of any sentence in it:
  //
  //   1. ONE PARAGRAPH. `identity.join(' ')` put the change and `Trial directed by <name>`
  //      in a single unbroken prose run inside one `kv` cell, nine words apart.
  //   2. THE CLASS HAS ONE MEMBER. "a vet" narrows the requester to a class of which
  //      exactly one instance is named on the whole page.
  //   3. ORDER. The disclaimer came BEFORE the name, so the name arrived last and
  //      back-filled the slot the disclaimer had opened.
  //   4. WEIGHT. A bolded claim, then an unbolded refusal, then a proper noun.
  //
  // Its own labelled row answers 1, 3 and 4 at once, and it is a far smaller change than
  // it looks: the row EXISTS ONLY WHEN A WINDOW HAS MOVED, so every report that has never
  // had one renders byte-identically to before this feature. Splitting the whole Trial
  // row into labelled rows — which is what the reviewer proposes in general — is
  // report-wide and remains out of scope; this splits out only what this PR added.
  //
  // IT SITS AFTER THE TRIAL ROW, not before, which is the point of it. The reviewer:
  // *"Reverse them and the disclaimer is at least the reader's final state."* The vet's
  // name is now the Trial row's last word and the record's own limit is the next thing
  // read, instead of the other way round.
  //
  // AND IT UN-CAMOUFLAGES THE ONE HEDGE THAT CHANGES BEHAVIOUR. The same read found the
  // block is ~40% epistemics, so a reader pattern-matches sentences opening with
  // "Culprit" as boilerplate by the fourth one — *"over-hedging is the delivery mechanism
  // for the attribution failure, not a separate complaint about it."* Under its own label
  // this sentence is no longer the fifth of its kind in a run.
  if (windowMoveLine) rows.push(kv('Window change', windowMoveLine))
  // §6 (Mixed meals, CUL-2052; P-6): the switch onto the diet, DERIVED from the record
  // and printed beside the owner's Day 1, never in place of it. Its own row, after the
  // identity, on the window-change precedent: it qualifies the date above it.
  const switchLine = trialSwitchLine(t, identityDay)
  if (switchLine) rows.push(kv('Switch onto the diet', switchLine))
  const newFoodsLine = trialNewFoodsLine(t, identityDay, (type) => symptomLabel(type), (snap.incompletePulls ?? []).includes('events'))
  // CUL-2481: never "new". The list is the foods off the trial's list fed after it, and one of them
  // may also have been fed during it (the line says so, per food).
  if (newFoodsLine) rows.push(kv('Off-list foods after the trial', newFoodsLine))

  // B-704 §6 — the target-vs-label tension does NOT render a second disclosure line here.
  // It leads the SAFETY BAND above (a `protein_mismatch` flag), because a disclosure line
  // in the trial block was where a vet formed a false-reassurance impression before ever
  // reaching it (`vet-report-cold-read` 2026-08-05). The antigen-exposure row below carries
  // a one-clause pointer to that flag so the count is never read out of its context.

  // ── §5.1's two facts, over ONE explicit range, never in one sentence ────────
  //
  // "Coverage is about DAYS WITH MEALS; exposure is about ALL FEEDINGS. They never
  // share a sentence." v0.97 welded them and the welded sentence is false in a
  // common case — a treat-only day is excluded from the day ratio and included in
  // the feeding count, and 15.7% of live covered days are treat-only.
  const recordBits: string[] = []
  // ── B-600 — SAY WHAT SLICE OF THE TRIAL THIS IS, BEFORE ANY OF ITS NUMBERS ──
  //
  // The identity row one line up counts the TRIAL ("day 73 of 84"); every figure
  // from here down is counted over the OVERLAP. On the first report of a trial
  // those are the same span and this says nothing. On the second — the one an
  // owner sends at or after a recheck, where `since_visit` opens the window at the
  // visit — they are not, and a reader who does not know that misreads every
  // count in the block by the same factor.
  //
  // IT LEADS THE RECORD ROW RATHER THAN JOINING §7.2's CAVEATS at the foot of the
  // block, for two reasons. It is not a caveat about the record's quality, it is a
  // statement about what this document is, so it has to arrive before the numbers
  // it re-scopes rather than after them. And round 4 fought to have the refusal
  // sentence LEAD that callout on the sickest patient; a truncated report of a
  // refusing pet must not push "not one rated feeding was finished" into second
  // place to make room for a scoping note.
  //
  // ⚠️ THE ARITHMETIC READS `trialDaysElapsed`, NEVER `dayCounter`. The first cut of
  // this sentence derived both numbers from `dayCounter`, which is already bounded at
  // the EVIDENCE end — so on a hand-picked window ending in the past it subtracted the
  // `after` days a second time and rendered *"This report shows 1 day of a trial that
  // has run 30 — 43 trial days fall after it"* one clause above *"Meals logged on 30 of
  // 30 days"*. Three wrong numbers, contradicting each other and the next sentence, on
  // the cherry-pick basis this disclosure exists for; the raw slice was −13 and only
  // `Math.max(1, …)` made it printable. `shown + before + after === trialDaysElapsed`
  // is an identity, and it is asserted as one.
  const outside = t.trialDaysOutsideRange
  const outsideDays = outside.before + outside.after
  const truncated = outsideDays > 0
  // ── AN EXISTENTIAL SURVIVES A SUBSET; A COUNT DOES NOT ─────────────────────
  //
  // The rule four review rounds converged on, written where it can be applied.
  // "The record shows chicken in Cooper's diet during the trial" stays true however
  // little of the trial the report sees — if it was fed in the window it was fed
  // during the trial, and the claim only ever escalates. "Chicken ×1 · proteins fed
  // during the trial" does not: the count is over the evidence range, and stating it
  // in trial scope is an understatement in the reassuring direction.
  //
  // So: EXISTENTIAL claims about the trial keep "during the trial"; every COUNT
  // named as a trial figure takes this phrase. Four separate sentences were found
  // one round at a time before the rule was named.
  const antigenScope = trialCountScope(t)
  // "Also during the trial" / "Also in the N trial days this report covers" — the label
  // for the row whose sentences disclose what the exposure counts CANNOT hold.
  const blindScope = antigenScope
  if (truncated) {
    const shownDays = t.trialDaysElapsed - outsideDays
    const where =
      outside.before > 0 && outside.after > 0
        ? 'before and after it'
        : outside.before > 0
          ? 'before it'
          : 'after it'
    recordBits.push(
      // NOT "every figure below is counted over the window" — that over-claims, and the
      // B-422 tail clip falsifies it in the very next sentence: on an overrun trial the
      // coverage denominator closes at the target end, inside the window. What is true
      // without exception is the negative, so the negative is what it says. Each figure
      // below carries its own dates.
      `<b>This report shows ${num(shownDays)} day${shownDays === 1 ? '' : 's'} of a trial that has run ${num(
        t.trialDaysElapsed,
      )}</b> &mdash; ${num(outsideDays)} trial day${outsideDays === 1 ? '' : 's'} ${
        outsideDays === 1 ? 'falls' : 'fall'
      } ${where}, outside this report&rsquo;s window${trialCropSymptomClause(
        snap,
        outsideDays,
      )}.${trialCropDensitySentence(
        snap,
      )} <b>No count below is measured over the trial as a whole.</b>`,
    )
  }
  if (t.coverage) {
    // The range is RENDERED, not assumed. A window-scoped numerator over a
    // trial-scoped denominator is what made a well-logged 8-week trial with a
    // week-4 recheck read "27 / 56".
    recordBits.push(
      `Meals logged on <b>${num(t.coverage.daysLogged)} of ${num(t.coverage.daysElapsed)} days</b> (${h(
        fmtRange(t.rangeStartDate, t.rangeEndDate),
      )}).`,
    )
    // ── CUL-1038 / D7c — WHAT THAT DENOMINATOR IS, SAID OUT LOUD ─────────────
    //
    // The disclosure `lib/dietTrial.ts`'s tail clip has cited as its own
    // justification since B-422 and that no surface rendered until now — C-38's
    // "a comment writing a cheque the code does not cash", inside the clip whose
    // whole argument was the disclosure. The freeze half of D7(c) stops an
    // extension moving this figure; this half is why a clinician can see that it
    // is pinned, and it is the sibling of the allowed-list sentence below
    // ("The allowed list changed after the trial started"), which discloses the
    // other mid-trial change to the comparator.
    //
    // IT DESCRIBES THE MEASURE, NOT THE PRINTED RANGE. `closedByOverrun` is true
    // even where the clip itself did nothing — a since-visit scope that already
    // ends before the target does — so a sentence claiming the dates above STOP
    // at the window's end would be false on exactly that scope. And it never says
    // the window MOVED: that is `target_duration_set_at`, which nothing writes
    // yet, and §5.1's "extended from 56 days on 19 Sep" is PR 4's.
    if (t.coverageClosedByOverrun) {
      // THE EXCLUDED SPAN, AS A NUMBER (C-3). The first cut of this sentence
      // replaced a quantified fact — the ratio itself used to carry the silent
      // days in its denominator — with an unquantified clause. `gateCoverage`
      // reads the same record over the window in force, so the difference IS the
      // span, and how much of it holds a meal is the number that decides whether
      // the reader should care.
      const gate = t.gateCoverage
      const extraDays = gate ? gate.daysElapsed - t.coverage.daysElapsed : 0
      const extraLogged = gate ? gate.daysLogged - t.coverage.daysLogged : 0
      const since =
        extraDays > 0
          ? ` The trial has run ${num(gate!.daysElapsed)} days in all; the ${num(extraDays)} since ` +
            `that window closed ${extraDays === 1 ? 'is' : 'are'} not in the ratio above, and the ` +
            `record holds a meal on <b>${num(extraLogged)}</b> of them.`
          : ''
      recordBits.push(
        // NOT "has run past the window it was designed against" — that asserted an
        // overrun the day counter denies on an extended trial ("day 50 of 64"),
        // and the sentence that would reconcile them names a window MOVE, which
        // needs `target_duration_set_at` and is PR 4's. This says what is true of
        // the MEASURE instead, which is what the reader needs to read the ratio.
        `<b>Coverage above is measured over the trial&rsquo;s original window.</b>${since} ` +
          `Feedings logged after it are still counted in the exposures below.`,
      )
    }
  }
  if (t.untrackedDaysBeforeFirstLog > 0) {
    // §10 S3. The normal vet-directed setup, not an edge case: the owner is handed
    // the diet at the clinic, back-dates the trial to the day the vet started it,
    // and begins logging when they get home. Days they could not have logged are
    // not a gap in their record, so they are NAMED as untracked rather than
    // denominated as failure — which would otherwise read "1 of 15" to the vet.
    recordBits.push(
      `The first ${num(t.untrackedDaysBeforeFirstLog)} day${
        t.untrackedDaysBeforeFirstLog === 1 ? '' : 's'
      } of the trial predate any logging and are reported as untracked, not as missed.`,
    )
  }
  recordBits.push(...exposureSentences(t, mealsAppendixVisible(snap)))
  // CUL-2479 (PM ruling (a)): the intake flag's own count, on the trial diet, in the trial block.
  const intakeOnTrial = trialIntakeFlagSentence(snap)
  if (intakeOnTrial) recordBits.push(intakeOnTrial.html)
  // ── B-530: THE WEIGHT FACT IS NO LONGER A PASSENGER ON THE REFUSAL BRANCH ───
  //
  // It used to be pushed from INSIDE `exposureSentences`' refusal branch, so the
  // trial-scoped weight sentence — the single most decisive companion fact on the
  // canonical artifact — rendered if and only if the refusal fact fired. Every
  // identity miss that silenced the refusal lane therefore silenced the weight
  // line too, and the two failures compounded into the quietest possible page over
  // the sickest patient. A weight change measured over the trial is worth stating
  // on ANY trial branch, so it is stated on its own terms here.
  //
  // NOT TWICE, THOUGH. When B-494's flag fired, the same sentence already leads the
  // safety band above the fold, composed with the refusal it belongs to — repeating
  // it verbatim two inches down spends the reader's attention to say nothing new.
  const trialWeight = weightDuringTrial(snap)
  if (trialWeight && !snap.safetyFlags.some((f) => f.kind === 'trial_diet_refusal')) {
    recordBits.push(trialWeight)
  }
  // CUL-2511 — the change across the trial's start, on every trial branch. Not twice: when the
  // owner's read prints, "From the record" carries it (`trialWeightClause`).
  const acrossStart = acrossTrialStartSentence(snap)
  const ownerReadPrints =
    !!t.outcome ||
    !!t.outcomeNotes ||
    (t.stoppedReason !== null && t.stoppedReason !== undefined && t.stoppedReason !== 'completed')
  if (acrossStart && !ownerReadPrints) recordBits.push(acrossStart)
  // The blind-spot qualifier is INLINE and permanent on the claim itself, never a
  // page-level legend (§5.2). It names flavoured NON-chewables specifically because
  // C3 ruled the chewable lane INTO v1 — rung 4 detects those, and the pre-C3
  // wording told the clinician to discount a line in his own appendix C.
  recordBits.push(
    `<span class="qual">Culprit only sees what&rsquo;s logged &mdash; flavoured liquids and tablets, other households and foraging aren&rsquo;t visible here.</span>`,
  )
  rows.push(kv('Record', recordBits.join(' ')))

  // ── The allowed list, with provenance and effective dates ───────────────────
  if (t.permittedFoods.length > 0) {
    // ONE YEAR DECISION FOR THE WHOLE BAND (CUL-746 pass 3, CUL-69 rule 2). These are
    // the SAME permission dates the exposure sentence twelve words above renders, and
    // the predicate did not reach them — so one page-1 band printed "(allowed from
    // Nov 15, 2026)" beside a bare "(from Nov 15)", and the bare copy is the one that
    // resolves to the year BEFORE the feedings, reading as already-permitted. That is
    // the exoneration direction, and the pass-2 guard was green over it because it
    // asserted the sentence's shape and not this row's.
    const withYear = permissionDatesNeedYear(t)
    const listDay = withYear ? fmtDayYear : fmtDay
    const items = t.permittedFoods.map((f) => {
      const dates = f.allowedUntil
        ? ` (${h(listDay(f.allowedFrom))}&ndash;${h(listDay(f.allowedUntil))})`
        : f.addedAfterStart
          ? ` (from ${h(listDay(f.allowedFrom))})`
          : ''
      // COUNTS, not membership (§7). "DentaStix — 168 feedings over 28 days" is the
      // D-B finding a vet cannot get from anywhere else: six dental chews a day
      // reads as a clean elimination to both owner and vet without it.
      // A BARE COUNT NEXT TO A REFUSED DIET READS AS INTAKE. On the refused-cat report
      // the allowed list rendered "Hill's z/d trial diet ×38" beside a page that says
      // every one of those 38 was refused (round 5). The count is a count of FEEDINGS
      // OFFERED, which is the right number for the allowed list — it just cannot stand
      // unqualified on a trial the report elsewhere documents as uneaten.
      const refusedTrial = (t.rangeRefusal ?? t.trialDietRefusal) !== null || t.stoppedReason === 'refused'
      const count =
        f.feedings > 0
          ? refusedTrial && f.role === 'primary_diet'
            ? ` &times;${num(f.feedings)} <span class="rnote">offered</span>`
            : ` &times;${num(f.feedings)}`
          : ''
      // THE SET, HERE, BECAUSE THERE IS NOWHERE ELSE. Appendix B's protein table holds
      // MEAL foods only, so the trailing "Full protein sets in appendix B" sent a vet
      // to a table the treats are not in, and round 4 found the second-most-fed item in
      // the record with no ingredient data anywhere in the document — on a page that
      // warns a vet-approved extra carrying a second protein is as trial-invalidating
      // as a contaminated primary diet, and less likely to be noticed. An unread label
      // says so; it never renders as an all-clear (D10).
      const set = f.panelRead
        ? ` <span class="rnote">${h(proteinList(f.proteins.map(capProtein)))}</span>`
        : ` <span class="rnote">label not read</span>`
      return `${h(f.label)} <span class="rnote">${h(roleLabel(f.role))}</span>${dates}${count}${set}`
    })
    const changed = t.allowedSetChangedAfterStart
      ? ` <b>The allowed list changed after the trial started</b> &mdash; the dates above are when each food was permitted, and feedings are scored against the list in force on the day.`
      : ''
    rows.push(kv('Allowed list', `${items.join(' &middot; ')}.${changed}`))
  }

  // ── D-B: the antigen tally, permitted feedings included ─────────────────────
  //
  // "Compliance is about the owner and stays clean; antigen exposure is about the
  // animal and stays complete." A vet-approved treat keeps its `permitted` verdict
  // — flagging it would score the owner for following instructions — and still
  // contributes its protein here, because "6 poultry exposures, all from an
  // approved treat" is a finding available from no other surface.
  if (t.antigenTally.length > 0) {
    const tally = t.antigenTally
      .map((a) => {
        const from =
          a.fromPermitted === 0
            ? ''
            : a.fromPermitted === a.feedings
              ? ' (all from an approved food)'
              : ` (${num(a.fromPermitted)} from an approved food)`
        return `${h(capProtein(a.protein))} &times;${num(a.feedings)}${from}`
      })
      .join(', ')

    rows.push(
      kv(
        'Antigen exposure',
        // "PROTEINS FED DURING THE TRIAL" IS A WHOLE-TRIAL CLAIM (B-600, cold read
        // round 10 — its blocking finding, and the sharpest of the set). This tally is
        // counted over the evidence range, and on a truncated report that is a fraction
        // of the trial: 31 of 73 days rendered "Chicken ×1 · proteins fed during the
        // trial". It was the ONLY figure on page 1 carrying no denominator of its own,
        // and it is the one a vet copies into the record — "one chicken exposure during
        // the trial" reads as a near-clean elimination, which points at imaging and
        // biopsy rather than at re-running an interpretable trial. The general
        // disclaimer four lines up cannot carry it, because the reader who lifts this
        // number has already stopped reading prose.
        // B-704 — on a mismatch the tally is measured against the trial food's OWN label
        // (`snap.diet.trialTargetProtein` = the derived baseline), which is NOT the protein
        // the owner recorded. A vet who lifts this count must know that, or "Chicken ×3"
        // reads as a near-clean elimination while, if the recorded protein is the antigen,
        // every trial-diet feeding is itself off-target. Points at the safety flag rather
        // than re-arguing it here.
        `${tally}. Proteins fed ${antigenScope} that the trial diet does not contain, counted on approved and unapproved feedings alike.${
          snap.diet.trialProteinMismatch
            ? ` <b>Measured against the trial food&rsquo;s label (${h(capProtein(snap.diet.trialProteinMismatch.foodProtein))}), not the recorded protein (${h(capProtein(snap.diet.trialProteinMismatch.target))}) &mdash; see the trial-protein safety flag.</b>`
            : ''
        } ${proteinReadCaveat(windowProteinSources(snap))}`,
      ),
    )
  }

  // ── B-529/R7(c) — say why the antigen tally is short ────────────────────────
  // Placed immediately after the antigen row it qualifies, because that is where
  // a reader forms the impression this sentence has to correct. Without it the
  // page shows a short (or absent) antigen list on a trial whose protein arm was
  // switched off, and a reader who has just been taught to scan that zone reads
  // the shortfall as a negative result — reassurance on absence, on the artifact
  // a vet acts on. The affirmative "all matched" claim is withheld in the same
  // state (`mayClaimAllMatched`), so the two never compose.
  if (t.antigenArmDark) {
    // TWO VARIANTS, because the arm darkens two ways and only one of them has a
    // food to name. A `primary_diet` MEMBERSHIP GAP leaves nothing on the list at
    // all, so the named sentence would have had no subject — and gating this row
    // on the label list meant the gap rendered no row while appendix C still said
    // "not checked against it (see above)", promising a cross-reference to a row
    // that could not exist.
    const named = t.antigenAttributionPaused.length > 0
    const one = t.antigenAttributionPaused.length === 1
    rows.push(
      kv(
        'Antigen check paused',
        named
          ? `${t.antigenAttributionPaused.map((l) => `<b>${h(l)}</b>`).join(', ')} ${
              one ? 'is recorded' : 'are recorded'
            } as part of the trial diet but ${
              one ? 'has' : 'have'
            } no protein on file that names a source, so proteins fed during the trial could not be checked against the trial diet for part of this window. Feedings are still counted; the protein names are not. This is a gap in the record, not a finding about the animal.`
          : 'For part of this window no trial diet was recorded on the allowed list, so proteins fed then could not be checked against it. Feedings are still counted; the protein names are not. This is a gap in the record, not a finding about the animal.',
      ),
    )
  }

  // ── §5.5's standing fact (D-A) — computed once, never per feeding ───────────
  if (t.contamination.length > 0) {
    // NAME THE FOOD. The cold read could not act on this row: it said a food on the
    // allowed list also lists chicken, called that "as trial-invalidating as a
    // contaminated primary diet", and then withheld WHICH PRODUCT to tell the owner to
    // stop. Per food, with its label and its own extras — a vet reads this in a consult
    // and has to be able to say the product name out loud.
    const items = t.contamination
      .map(
        (c) =>
          // CUL-2513: an extra's proteins are measured against the trial, so it "lists X, which
          // the trial diet does not"; the trial diet's own row is measured against its front.
          c.food.role === 'primary_diet'
            ? `<b>${h(c.food.label)}</b> (the trial diet) also lists ${h(proteinList(c.extraProteins.map(capProtein)))}`
            : c.measuredAgainst === 'trial'
              ? `<b>${h(c.food.label)}</b> lists ${h(proteinList(c.extraProteins.map(capProtein)))}, which the trial diet does not`
              : `<b>${h(c.food.label)}</b> also lists ${h(proteinList(c.extraProteins.map(capProtein)))}`,
      )
      .join('; ')
    const onlyPrimary = t.contamination.every((c) => c.food.role === 'primary_diet')
    rows.push(
      kv(
        'Label contamination',
        `${items}. ${
          onlyPrimary
            ? ''
            : 'A vet-approved extra that carries a second protein is as trial-invalidating as a contaminated primary diet, and less likely to be noticed. '
        }${proteinReadCaveat(t.contamination.map((c) => permittedSource(t, c.food.label)))}`,
      ),
    )
  }

  // ── The channels the feeding count cannot hold ──────────────────────────────
  const blind: string[] = []
  if (t.oralRoute.length > 0) {
    // C3, and §6.8 governs every word: this is NEVER a reason to skip a dose. A
    // missed critical dose is a worse outcome than a contaminated trial, so the
    // sentence names the fact and points at a substitution — never at the next dose.
    const drugs = [...new Set(t.oralRoute.map((o) => o.drugLabel ?? 'a medication'))]
    // SAY THAT THE FLAVOUR IS UNIDENTIFIED, AND THAT THE TALLY EXCLUDES IT. Round 6, on
    // a report whose whole subject is antigen exposure: *"2 doses by mouth … carried a
    // flavour into Cooper (NexGard)"* names no protein — a drug flavouring has no
    // ingredient panel in this data model — and the antigen tally two rows up silently
    // omits these exposures, so the line flags a hazard the page's own count then
    // contradicts. Neither gap is fixable here (there is no source for the flavour's
    // composition), so both are DISCLOSED rather than papered over. Naming the exclusion
    // is what stops the tally reading as complete.
    blind.push(
      // A COUNT, so it takes the scoped phrase (see the rule at `antigenScope`). This
      // sentence exists to disclose an antigen channel the tally CANNOT hold, so
      // halving it and labelling it "during the trial" halves the one disclosure that
      // has no other home.
      //
      // CUL-2443: EACH DOSE BY ITS OWN TRIGGER, AND NO INSTRUCTION. The sentence said "a chewable,
      // or a dose given inside food" over 18 doses that were all food-vehicle pairs, and closed on
      // "Dosing should continue exactly as prescribed", a treatment instruction in a document that
      // states it makes none. The instruction is removed, not softened: §6.8's rule (never a
      // reason to skip a dose) is kept by saying nothing about the next dose at all.
      oralRouteSentence(t.oralRoute, pet, drugs, snap.timezone),
    )
  }
  // CUL-2525: the doses given inside an ALLOWED food, beside the ones that were exposures.
  const onList = onListDosesSentence(t, snap.timezone)
  if (onList) blind.push(onList)
  if (t.arrangementExposures.length > 0) {
    // §5.6. A free-choice bowl of something off the list is a CONTINUOUS exposure
    // that emits no meal events at all, so it is invisible to every count above.
    const bowls = t.arrangementExposures.map((a) => h(a.label ?? 'a free-fed food')).join(', ')
    // SAY THAT "CONTINUOUSLY" IS THE APP'S ASSUMPTION WHEN IT IS (B-532, cold-read
    // secondary). `active_from` is null on the ordinary free-fed row — it records the day
    // the owner first LOGGED the food, not the day the bowl went down — and the trial
    // block then asserted an unbroken presence across the window as though it had been
    // observed, while "Reading the trend" described the same bowl as "start not recorded"
    // four sections below. Same document, two confidences, and the assertive one was the
    // one a scanner takes. The conservative default is kept (a bowl of unknown vintage is
    // treated as present throughout, which is what protects the elimination claim); what
    // changes is that the page says so.
    const anyUndated = t.arrangementExposures.some((a) => !a.startRecorded)
    const datesBit = anyUndated
      ? ` The dates this bowl was down are not recorded, so it is reported as present throughout &mdash; that is the report's assumption, not an observation.`
      : ''
    blind.push(
      `<b>A free-fed bowl</b> of ${bowls} was available alongside the trial &mdash; continuously, and not on the allowed list. Intake not directly observed.${datesBit}`,
    )
  }
  // CUL-3119 (QUIET): an incomplete bowl inside `unclassifiable` named a food. It is its own sentence.
  const { nameless, bowls: unknownBowls } = unclassifiableSplit(t)
  if (nameless > 0) {
    blind.push(
      `${num(nameless)} logged feeding${nameless === 1 ? '' : 's'} named no food, so ${
        nameless === 1 ? 'it is' : 'they are'
      } counted on neither side above.`,
    )
  }
  if (unknownBowls.length > 0) {
    blind.push(
      `${shortEventsPull(snap) ? 'At least ' : ''}${num(unknownBowls.length)} mixed bowl${unknownBowls.length === 1 ? '' : 's'} held a food missing from the record, so what ${
        unknownBowls.length === 1 ? 'it' : 'they'
      } carried is unknown; counted on neither side above (dated in appendix&nbsp;C).`,
    )
  }
  // THE LABEL CARRIES THE SCOPE FOR EVERY SENTENCE UNDER IT (cold read rounds 11 + 15).
  // Round 11 flagged the label/value contradiction while it was still unexercised — a
  // row headed "Also during the trial" whose values say "in the 31 trial days this
  // report covers". Round 15's fixture exercised it, and the in-sentence phrase also
  // split the noun from its verb ("2 logged feedings in the 31 trial days this report
  // covers named no food"). Scoping the label once fixes both, and the pointer at
  // `withheldClaimReason` names the same string.
  if (blind.length > 0) rows.push(kv(`Also ${blindScope}`, blind.join(' ')))

  // ── C5: the symptom trend against logging density ───────────────────────────
  const density = t.loggingDensity
  if (density) {
    const d = density
    // A-1 was REJECTED and the finding underneath it was NOT discharged: an
    // owner-logged stream decays with attention, so a falling symptom count is
    // biased toward apparent improvement and a vet cannot tell a real remission
    // from a tiring owner. The remedy is to DISCLOSE the bias, not to correct it
    // with an owner-scored severity instrument the app has refused on every event
    // type. Rendering the two series together makes it visible at a glance.
    // NO VERDICT, AND THE LABEL NAMES WHAT IT COUNTS. Cold-read round 4 broke both
    // adjudicating forms of this line, in opposite directions, on the two artifacts:
    // *"Logging held up across the trial, so a change in symptom counts is not
    // explained by a change in how often anything was logged"* on a cat logging 2-of-9
    // then 3-of-10 days (an affirmative data-quality all-clear, false on its own
    // numbers, contradicting the sparse-logging caveat directly under the chart); and
    // *"Logging fell over the trial, so a fall in symptom counts cannot be separated
    // from the fall in logging"* on a dog whose meals were logged 43 of 43 days — where
    // the "logging" series WAS the symptom series, so the sentence is a tautology that
    // revokes the one result the trial exists to produce. A vet acting on it tells the
    // owner six weeks were wasted.
    //
    // C5 says the trend is RENDERED AGAINST density, not adjudicated by it, and round 5
    // deleted the second series outright: its "any other event" label was false (treats
    // are meal-typed; doses and weigh-ins are not events), so it was exactly the symptom
    // count while 65 treat feedings, 3 weigh-ins and 2 doses went uncounted.
    const m = d.meals
    // NAME THE RANGE, NOT "THE TRIAL". Fourth attempt at this clause, and every earlier
    // one conflated the OVERLAP RANGE with the TRIAL. Round 6: it read "This covers the
    // trial's 43 days" three inches under a headline saying "day 46 of 56" — 43 is the
    // logged overlap, the trial has run 46 — and then "which extends before it", where
    // the window and the trial start on the SAME day and only the first log is later.
    // Both halves were false about the trial while being true about the range, which is
    // exactly the distinction the medication-overlap fix drew one section up.
    //
    // So the clause describes the range explicitly, by its dates, and asserts nothing
    // about which end or about the trial's own length. The trial's elapsed day count is
    // already on the page, in the headline, where it cannot disagree with itself.
    //
    // ⚠️ AND THE HALVES ARE THE RANGE'S, NOT THE TRIAL'S (B-600). Round 6 wrote the
    // rule above and left this sentence saying "in the trial's first half" — over
    // halves split at the RANGE midpoint. On a since-visit window that is not a
    // near-miss, it is a libel of the record: a dog whose meals were logged twice a
    // day for the first six weeks of a twelve-week trial read *"Days a meal was
    // logged: 0 of 15 in the trial's first half"*, because the range's first half
    // was three silent weeks in the middle of the trial. Same string, same defect,
    // one layer from where round 6 fixed it.
    const window = snap.atAGlance.windowDays
    // THE SPAN, NOT THE SUM OF THE HALVES. Since B-600 the halves are symmetric and
    // an odd span's middle day is in neither, so summing them under-counts by one and
    // the clause fired claiming the window was "wider" than a range identical to it.
    const rangeDays =
      daysBetweenDayKeys(snap.trial!.evidenceStartDate, snap.trial!.evidenceEndDate) + 1
    const scope =
      window > rangeDays
        // EVIDENCE — the halves above are computed over the evidence span (round
        // 4: density over the clipped coverage window hid a 145-day logging
        // blackout on a stale trial, the exact decay C5 exists to disclose), and
        // the evidence span IS §5.1's documented overlap range, so the label and
        // the dates now agree.
        // The dates are already named in the sentence itself (B-600), so this adds
        // only the fact the reader cannot see: the charts below are drawn over a
        // WIDER span than these halves, and the two must not be read as one scale.
        ? ` Those dates are the logged overlap range; the charts below span the report&rsquo;s ${num(
            window,
          )}-day window, which is wider.`
        : ''
    rows.push(
      kv(
        'Symptoms vs logging',
        `Days a meal was logged: ${halvesLine(snap.trial!, m, rangeDays)}${scope} <span class="qual">Meal logging is prompted and habitual, so this tracks whether the owner kept logging at all &mdash; read the symptom counts below with it in view. Culprit does not judge whether a change in one explains a change in the other.</span>`,
      ),
    )
  }

  // ── Element 1: the medication overlap ───────────────────────────────────────
  rows.push(kv('Medication during the trial', medicationOverlapLine(t, snap)))

  // ── The owner's read, AS the owner's ────────────────────────────────────────
  if (t.outcome) {
    const notes = t.outcomeNotes ? ` &ldquo;${h(t.outcomeNotes)}&rdquo;` : ''
    // Attribution is the whole point (§7): the words "confirmed", "diagnosis" and
    // "food allergy" may not appear near this, and it is never rendered as a
    // finding Culprit computed.
    rows.push(
      kv(
        'Owner&rsquo;s read',
        `The owner reported ${pet} was <b>${h(outcomeLabel(t.outcome))}</b> at the end of the trial.${notes} Owner-reported, not a finding.`,
      ),
    )
  } else if (t.outcomeNotes) {
    // A NOTE WITHOUT A VERDICT STILL REACHES THE VET. R4 made the outcome
    // question explicitly optional, and the adversarial pass executed what that
    // made likely: an owner skips the radio, types "she still scratches at
    // night" into the field labelled "Anything you want your vet to know", and
    // the sentence — saved by `endActiveTrial` regardless of outcome — was
    // silently absent from the artifact, because this row's only render site
    // was gated on `t.outcome`. R4's "the report omits the owner line when
    // unanswered" governs the VERDICT, not the owner's own words addressed to
    // the clinician. Same attribution rule as above, no verdict implied.
    rows.push(
      kv(
        'Owner&rsquo;s note',
        `The owner added: &ldquo;${h(t.outcomeNotes)}&rdquo; Owner-reported, not a finding.`,
      ),
    )
  }
  // CUL-2441 (PM ruling (a)): the record, under the owner's words, wherever they print. A stop
  // reason is the owner's words too (adversarial pass 1): "stopped because the symptoms had
  // resolved" collects no verdict by construction (`lib/dietTrialCompletion.ts`), so gating on the
  // verdict alone printed that claim with nothing beside it. Every owner reason counts; `completed`
  // is the milestone tap, a fact about when the trial ended rather than the owner's account of it.
  const ownerStopReason = t.stoppedReason !== null && t.stoppedReason !== undefined && t.stoppedReason !== 'completed'
  if (t.outcome || t.outcomeNotes || ownerStopReason) rows.push(kv('From the record', trialRecordLine(snap)))

  // ── Element 2: the interpretability statement (§7.2) ────────────────────────
  //
  // "Uninterpretable, not negative" is the distinction a specialist draws first,
  // and v0.9 had the inputs for it with nowhere to say it. Strictly about the
  // RECORD: never about the pet (§6.1) and never about the owner (§6.9).
  // §7.2: the statement is derived from coverage + exposures + ANY UNCONTROLLED-ACCESS
  // FLAG. Coverage alone is not enough, and the cold-read artifact proved why: a cat
  // who refused every bowl for nineteen days scores 19-of-19 coverage, so the
  // coverage-only sentence read "supports interpreting it" over a trial in which no
  // elimination ever happened. A vet skimming that concludes the diet was adequately
  // documented and the result can be read. It cannot.
  //
  // These clauses do not soften the statement — each one names a specific reason the
  // RECORD cannot carry a trial result, which is the "uninterpretable, not negative"
  // distinction §7.2 exists to draw. `interpretabilityStatement` stays PR 5's
  // (coverage is its input and it says so); the caveats are the report's.
  const statement = t.interpretabilityStatement
  // ── THE REFUSAL SENTENCE LEADS THIS CALLOUT, ON EVERY RUNG (B-600) ──────────
  //
  // It is held out of `caveats` rather than pushed into it, because round 4's ruling
  // is about ORDER and the old mechanism enforced it only by accident: the statement
  // was suppressed on `supports`, and the canonical refusing cat happened to score
  // `supports`. B-600 moves a truncated record DOWN a rung, so the same cat on a
  // since-visit window kept its statement — and the adversarial pass rendered the
  // result: *"This record covers 29 of 44 days of this report's window — enough to
  // read alongside the rest of the history"* leading the callout, with *"Not one rated
  // feeding of the trial diet was finished (58 of 58)"* pushed into second place.
  // A record-quality sentence outranking a starving cat, on the one line the render's
  // own comment calls what a vet reads for the bottom line.
  //
  // Ordering it explicitly makes it independent of which rung fires, and of whatever
  // moves the rungs next. It still counts toward suppressing the affirmative.
  const caveats: string[] = []
  let refusalCaveat: string | null = null
  // CUL-2707: set only where the bottom line documents a refusal that the whole-range ratings carry;
  // the off-diet sentence beside it then drops its denominator and its elimination verdict.
  let refusalDocumented = false
  // CUL-1978 — A FEEDING OFF THE DIET IS A REASON THE RECORD CANNOT CARRY A CLEAN RESULT, and
  // it was the one this list never named. The demo cold read: four beef feedings in nineteen
  // days, the exposure tile said so, and this callout still opened "covers 19 of 19 days … and
  // supports interpreting it" — coverage printed as validity. What the record positively shows
  // ranks first. `mayClaimAllMatched`'s other two reasons (a feeding naming no food, a dose by
  // mouth) are the same class and get their own sentences beside it.
  const countScope = trialCountScope(t)
  // Adversarial pass 1 (LOUD): a feeding of a food permitted later is a record gap, not a breach, so a
  // trial whose only off-diet rows are those keeps the uncertain sentence.
  const onlyPermittedLater = t.exposures.offDiet > 0 && t.exposures.fedBeforePermitted >= t.exposures.offDiet
  if (t.exposures.offDiet > 0 && !t.allowedSetUnavailable && onlyPermittedLater) {
    // Adversarial pass 2 (QUIET): the uncertain sentence keeps the days and the timing counts. A later
    // permission does not stop beef being the protein the timing line names.
    const d = offDietDetail(snap)
    // CUL-2714: beside a documented refusal the denominator counts the refused bowls as fed; the count
    // stands bare, and the uncertainty it carries stays.
    // CUL-747: and below the coverage floor, where a denominator is a rate the record cannot carry.
    const ofTotal = offDietRatioWithheld(t) ? '' : ` of ${num(t.exposures.totalFeedings)}`
    caveats.push(
      `${num(t.exposures.offDiet)}${ofTotal} feeding${!ofTotal && t.exposures.offDiet === 1 ? '' : 's'} ${countScope} did not match the trial diet${d.when} (dates in appendix&nbsp;C; a floor, not a total), so this record cannot establish that the elimination was clean.${d.timing}`,
    )
  }
  // CUL-2516 (QUIET): A BREAK THE RECORD SHOWS IS NOT AN UNCERTAINTY. "Cannot establish that the
  // elimination was clean" read eleven chicken feedings as a question about the record; they are
  // a fact in it. The bottom line says the diet was not fed exclusively, with the days, and points
  // at the timing line when a protein those feedings carried is named there. Composed below, once
  // the refusal sentence is known (CUL-2707), and put back at the head of the caveats.
  const offDietBroken = offDietBreakOnRecord(t)
  const split = unclassifiableSplit(t)
  if (split.nameless > 0) {
    caveats.push(
      `${num(split.nameless)} logged feeding${split.nameless === 1 ? '' : 's'} ${countScope} name${
        split.nameless === 1 ? 's' : ''
      } no food, so ${split.nameless === 1 ? 'it' : 'they'} could not be checked against the trial.`,
    )
  }
  // CUL-3119 (QUIET): a bowl whose record lacks a food is an unknown exposure, never "no food".
  if (split.bowls.length > 0) {
    const n = split.bowls.length
    caveats.push(
      `${shortEventsPull(snap) ? 'At least ' : ''}${num(n)} mixed bowl${n === 1 ? '' : 's'} ${countScope}, ${dayListText(
        split.bowls.map((b) => dayKeyOfIndex(b.dayIndex)),
      )}, held a food missing from the record, so what ${n === 1 ? 'it' : 'they'} carried could not be checked against the trial (appendix&nbsp;C).`,
    )
  }
  if (t.oralRoute.length > 0) {
    caveats.push(
      `${num(t.oralRoute.length)} dose${t.oralRoute.length === 1 ? '' : 's'} by mouth ${countScope} may carry a protein (above), so the elimination cannot be confirmed clean from this record.`,
    )
  }
  if (t.belowCoverageFloor) {
    // CUL-2809 (QUIET): the two-sided sentence is about absence. Beside a logged break it hedged
    // the break; there it names the unlogged days only.
    caveats.push(
      offDietBroken
        ? 'Sparse logging leaves the unlogged days unknown; it does not make the logged off-diet feedings uncertain.'
        : 'A record this sparse cannot distinguish a clean elimination from an untracked one, in either direction.',
    )
  }
  const refusalFact = t.rangeRefusal ?? t.trialDietRefusal
  if (refusalFact || t.stoppedReason === 'refused') {
    // SAY WHAT THE RECORD SAYS, NOT "LARGELY". This is the one line a vet reads for the
    // bottom line, and round 4 caught it hedging the hardest fact on the page: "largely
    // not eaten" over a record of 38 of 38 rated feedings refused. "Largely" reads as
    // partial intake, which is a different consult — push on versus change the diet
    // today. When every rated feeding was refused, the sentence says so.
    const total =
      refusalFact && refusalFact.ratedFeedings > 0 && refusalFact.refusedFeedings >= refusalFact.ratedFeedings
    // "NOT ONE WAS EATEN" IS A STRONGER CLAIM THAN THE RECORD MAKES (B-532, cold-read round 7).
    // The predicate is `feedingWasFinished`, so this population is "not finished" — and on the
    // canonical artifact appendix E lists `Ate some ×4` against a page-1 sentence saying not one
    // was eaten. In plain English those contradict, and a skeptical reader checks the appendix.
    // The error runs in the alarming direction so it costs no patient anything; it costs the
    // page credibility at the exact point it is being verified, and "took some on four days"
    // does modestly change the lipidosis urgency.
    //
    // CUL-2307 — AND NEVER "LARGELY" ON A PARTIAL ONE. The fact fires at 3 rated feedings and
    // a 0.5 share, so 2 of 4 rated is enough; on the live record those 4 sat among ~167
    // feedings, and "largely" described the ~163 nobody rated. The sentence states the rated
    // count it rests on, in the noun the population allows (B-530: over `meal_record` the
    // trial diet was not identified, so naming it would be a fabricated attribution). With
    // no fact at all, only the owner's recorded stop reason is stated.
    const noun = refusalFact?.population === 'meal_record' ? 'meal' : 'feeding of the trial diet'
    const nouns = refusalFact?.population === 'meal_record' ? 'meals' : 'feedings of the trial diet'
    const eaten = !refusalFact
      ? 'The trial was recorded as stopped because the diet was refused'
      : total
        ? // CUL-1823: "(21 of 21)" after "not one was finished" read as 21 of 21 finished. The
          // bracket counts what the sentence counts, and names it.
          `Not one rated ${noun} was finished (0 of ${num(refusalFact.ratedFeedings)} finished)${refusalGradeBit(snap, refusalFact)}`
        : `${num(refusalFact.refusedFeedings)} of ${num(refusalFact.ratedFeedings)} rated ${nouns} were not finished`
    // CUL-2443: "DOCUMENTS A REFUSAL" ONLY WHERE THE RATINGS CAN CARRY IT. On 4 rated feedings
    // among ~167 the record cannot document a refusal, but it cannot show the diet was eaten
    // either, and that is the reading that stays (intake is not preference: the unfinished
    // feedings are never softened). A total refusal, or no fact at all, keeps the old sentence.
    // ADVERSARIAL PASS 1 (QUIET): any non-total refusal took this branch, so 37 of 38 refused, with
    // the owner's own stop reason "refused", read "cannot show the diet was eaten". It applies
    // only where the ratings are too thin to carry the claim: at most half the rated feedings
    // unfinished, the ratings under a tenth of the feedings, and no owner-recorded refusal.
    // ADVERSARIAL PASS 2 (QUIET): only the whole-range fact. The 14-day `trialDietRefusal`
    // fallback is the RECENT-ONSET decline (weeks of eating, then half the recent bowls left), and
    // its count is not "the feedings that carry a rating": 3 of 6 printed "only 6 carry a rating"
    // over 23 rated, softening exactly the case that must stay loud.
    const partialRefusal =
      !!refusalFact &&
      refusalFact === t.rangeRefusal &&
      !total &&
      t.stoppedReason !== 'refused' &&
      refusalFact.refusedFeedings * 2 <= refusalFact.ratedFeedings &&
      // Off-diet feedings out of the denominator (pass 2: treats diluted it); stricter, so louder.
      refusalFact.ratedFeedings * 10 < t.exposures.totalFeedings - t.exposures.offDiet
    // Adversarial pass 1 (QUIET): only where the whole-range ratings show most of the trial diet left.
    // The owner's stop reason alone, or the 14-day recent-onset fact over weeks of eating, does not
    // make the refused bowls the denominator's bulk, and there the break stays the record's verdict.
    refusalDocumented = trialRefusalDocumented(t)
    refusalCaveat = partialRefusal
      ? `${eaten}; only ${num(refusalFact!.ratedFeedings)} ${nouns} carry a rating, so this record cannot show the diet was eaten as fed &mdash; the coverage figure describes how completely it was tracked, not whether the diet was fed exclusively.`
      : `${eaten}, so this record documents a refusal rather than an elimination &mdash; the coverage figure describes how completely it was tracked, not whether the diet was fed exclusively.`
    // CUL-2715 (Dr. Chen cold read): beside a refusal, a missing weigh-in is the fact that sizes it, and
    // a box silent on weight reads as weight not being a concern. Stated only where the record holds
    // no reading at all, or none since the trial began (the latest predates it).
    // Adversarial pass 1 (LOUD): against the trial's own start, never the window-clipped span's, and
    // "scale" when the only weights are owner estimates (listed beside the Weight block, never counted).
    const scale = snap.weight.notCounted.length > 0 ? 'scale ' : ''
    const noWeight = snap.weight.isEmpty
      ? `No ${scale}weigh-in is recorded, so any weight change during the refusal is unknown here.`
      : snap.weight.latest && snap.weight.latest.date < t.startedAt.slice(0, 10)
        ? `No ${scale}weigh-in is recorded since the trial began (the latest is from ${h(
            fmtDayYear(snap.weight.latest.date),
          )}), so any weight change during the refusal is unknown here.`
        : null
    if (noWeight) refusalCaveat = `${refusalCaveat} ${noWeight}`
  }
  if (t.arrangementExposures.length > 0) {
    caveats.push(
      'Food outside the allowed list was continuously available during the trial, so exclusive feeding cannot be established from this record at any coverage.',
    )
  }
  if (t.allowedSetUnavailable) {
    caveats.push('No allowed-food list is recorded, so nothing here has been checked against the trial.')
  }
  if (t.contamination.length > 0) {
    // The cold read's blocking finding on the well-logged artifact. §5.5 D-A: a food on
    // the allowed list carrying a second protein is as trial-invalidating as a
    // contaminated primary diet. A record with one is not a record that supports reading
    // an elimination result, whatever its coverage.
    // CUL-2505: NAME THE FOOD, AND SAY WHEN IT IS THE TRIAL DIET. The fixed sentence ("a food fed
    // during the trial lists a protein the trial diet does not") printed over the trial diet's OWN
    // label too, pointing a vet at the treats and away from the elimination diet the cat ate 93
    // times, and contradicting the "Label contamination" row it pointed to.
    const extras = (c: (typeof t.contamination)[number]): string =>
      h(proteinList(c.extraProteins.map(capProtein)))
    const own = t.contamination.filter((c) => c.food.role === 'primary_diet')
    const others = t.contamination.filter((c) => c.food.role !== 'primary_diet')
    const clauses: string[] = []
    for (const c of own) {
      clauses.push(`the trial diet&rsquo;s own label (<b>${h(c.food.label)}</b>) also lists ${extras(c)}`)
    }
    for (const c of others) {
      // CUL-2513: `extraProteins` is now measured against the trial (it was the food's own primary,
      // which named a duck trial's duck as the extra), so the clause pass 1 (B4) removed is true
      // again. The words match the Label contamination row they point to.
      // Adversarial pass 1 (CUL-2513): only a fact measured against the trial says so; a dark trial
      // set falls back to the food's own front, where B4's reason for dropping the clause still holds.
      clauses.push(
        c.measuredAgainst === 'trial'
          ? `<b>${h(c.food.label)}</b>, fed during the trial, lists ${extras(c)}, which the trial diet does not`
          : `<b>${h(c.food.label)}</b>, fed during the trial, also lists ${extras(c)}`,
      )
    }
    const joined = clauses.join('; and ')
    caveats.push(
      `${joined.charAt(0).toUpperCase()}${joined.slice(1)} (above), so this record cannot establish that the elimination was clean.`,
    )
  }
  // CUL-2492, from the cold read (Cooper and nyx-live): an unread trial-diet panel is the commonest
  // contamination route on an over-the-counter diet, and the identity row's "label not read" never
  // reached the section a vet reads to judge the trial. Said here, by food.
  if (unreadPrimary.length > 0 && !t.allowedSetUnavailable) {
    const shown = unreadPrimary.slice(0, 3).map((f) => `<b>${h(f.label)}</b>`)
    // Semicolons: product labels carry their own commas ("Royal Canin Selected Protein PR, Wet").
    const list = shown.join('; ')
    const more = unreadPrimary.length > 3 ? `; and ${num(unreadPrimary.length - 3)} more` : ''
    const subject =
      primaryFoods.length === 1
        ? `The trial diet&rsquo;s ingredient panel (${list}) was not read`
        : `The ingredient panel${unreadPrimary.length === 1 ? '' : 's'} of ${num(unreadPrimary.length)} of the ${num(
            primaryFoods.length,
          )} trial-diet foods (${list}${more}) ${unreadPrimary.length === 1 ? 'was' : 'were'} not read`
    caveats.push(
      `${subject}, so a protein in ${unreadPrimary.length === 1 ? 'it' : 'them'} beyond the one recorded would appear nowhere in this record, and the elimination cannot be confirmed clean from it.`,
    )
  }
  // §7, verbatim: "without it a derm trial is unreadable — a steroid course and a
  // successful elimination produce the identical improving curve." The overlap is
  // rendered above and explicitly not judged, which is right — but §7.2 is the sentence
  // about whether the RECORD can be read, and a drug that suppresses the trial's only
  // endpoint belongs in it. The cold read's residual: §7.2 named the exposure caveat and
  // left the continuous oclacitinib out of the one line a reader lifts.
  // CUL-2440: SUPPLEMENTS INCLUDED. This line filtered them out, so on the live record the
  // antihistamine the trial block lists as overlapping was the one drug the line a reader lifts
  // left out: the quieter of two sections. Each drug is named once, with its course count.
  const drugs = t.medicationOverlap
  if (drugs.length > 0) {
    const byName = new Map<string, { courses: number; supplement: boolean }>()
    for (const m of drugs) {
      const g = byName.get(m.drugName)
      if (g) g.courses++
      else byName.set(m.drugName, { courses: 1, supplement: m.isSupplement })
    }
    const named = [...byName.entries()].map(
      ([name, g]) =>
        `${h(name)}${g.courses > 1 ? ` (${num(g.courses)} courses)` : ''}${g.supplement ? ' (entered as a supplement)' : ''}`,
    )
    const names = named.length === 1 ? named[0] : `${named.slice(0, -1).join(', ')} and ${named[named.length - 1]}`
    caveats.push(
      `${names} overlapped the trial, so a change in the signs the trial is measuring cannot be attributed to the diet alone.`,
    )
  }
  // CUL-1919 (QUIET): a course that ended before Day 1 but inside the masking tail the Signal uses
  // (`lib/maskingSpans.ts`). Without it, prednisolone stopped two days before the trial left this
  // callout reading "supports interpreting it". Like every caveat here it withholds the affirmative.
  for (const m of t.maskingTailOverlap ?? []) {
    caveats.push(
      `${tailName(m)} ${tailEndedBit(m)}, and ${tailRuleBit(m)}, so a change in the signs the trial is measuring cannot be attributed to the diet alone.`,
    )
  }
  // CUL-1919 adversarial pass 2 (QUIET): the drug a short pull dropped cannot be named, so the
  // gap is, and the affirmative is withheld beside it.
  if (medicationPullShort(snap)) {
    caveats.push(
      'The medication record could not be read in full, so a drug given before or during the trial may be missing here, and a change in the signs the trial is measuring cannot be attributed to the diet alone.',
    )
  }
  // CUL-2480 instance 4: a drug whose doses on record cross the trial but which no overlap row holds.
  for (const r of t.recordOnlyOverlap ?? []) {
    caveats.push(
      `Doses of ${h(r.drugName)}${r.isSupplement ? ' (entered as a supplement)' : ''} are on record from ${h(
        fmtDayYear(r.firstDoseDay),
      )} to ${h(fmtDayYear(r.lastDoseDay))}, a span that crosses the trial, and this report does not count which fell in it, so a change in the signs the trial is measuring cannot be attributed to the diet alone.`,
    )
  }
  // CUL-979 — THE HOUSEHOLD, AS THE FIFTH ITEM ON THIS LIST. The central compliance
  // question of an elimination trial is whether the pet can get at another animal's food,
  // and the cold read named its absence the report's top withholding finding: the account
  // held a second cat and the only trace on the document was three owner notes ("likely
  // had a few bites of her sisters dry") in an appendix table, below the verdict they
  // undermine. The account holds the structural fact, so the block states it — in the
  // register this list already uses, as a caveat on reading the record, never as a
  // finding.
  //
  // AVAILABILITY, NEVER INTAKE. `trialProteinBreaches` draws that line for a shared bowl
  // ("in a bowl shared with another pet; intake not directly observed"), and this sentence
  // reuses its verbatim qualifier rather than minting a second. The record has no
  // "feeding kept separate" fact, so the sentence says the record does not say — it does
  // not guess in either direction. Whether a PARTICULAR feeding came from the other
  // animal's bowl is owner free text today and is the CUL-974 / CUL-848 ruling, not this.
  //
  // Placed after the RECORDED confounders and before the record GAP: what the record
  // positively shows, then what the household structurally permits, then what the record
  // could not check. And like every item here it suppresses the affirmative variant — a
  // clean two-dog trial loses "…and supports interpreting it", because a paragraph must
  // not open with a sentence it then dismantles.
  //
  // "AS OF THIS REPORT" IS LOAD-BEARING, NOT THROAT-CLEARING. The household is a
  // present-tense fact printed into a sentence about a past window, and the account cannot
  // date an animal's arrival — so a cat adopted last week would otherwise assert
  // availability during a trial that ran in May. The clause puts the tense where the reader
  // meets the claim (C-37: a sentence holding two spans says which is which).
  const household = householdPhrase(snap.signalment)
  if (household) {
    caveats.push(
      `As of this report, ${h(snap.signalment.name)} ${household}, so another animal&rsquo;s food may have been available during the trial (intake not directly observed) &mdash; this record does not say whether feeding was kept separate.`,
    )
  }
  // DO NOT OPEN WITH A SENTENCE THE PARAGRAPH THEN DISMANTLES. The affirmative variant
  // ("…and supports interpreting it") is the clause a busy reader lifts, and the cold
  // read lifted it — off a trial the cat refused, and off a trial invalidated through
  // its own allowed list. When any caveat applies, the coverage figure is already
  // rendered in the Record row above, so the statement adds nothing and costs a wrong
  // conclusion. The non-affirmative variants (partially / does-not-support) are kept:
  // they agree with the caveats rather than contradicting them.
  // B-529/R7(c). A DARK ANTIGEN ARM IS A CAVEAT ON THE BOTTOM LINE, and the first
  // repair wired only `mayClaimAllMatched`. The second adversarial pass executed
  // what that leaves: an identical record with a KNOWN contamination reads "cannot
  // establish that the elimination was clean", while the record with an UNKNOWN one
  // — strictly less known — still read "supports interpreting it". The more
  // ignorant state got the more affirmative sentence, on the one line the render's
  // own comment calls what a vet reads for the bottom line. That is B9's inversion
  // ("the most unknown state must not get the least disclosure") landing on §7.2.
  //
  // Placed LAST, deliberately. An earlier cut put it first "because a caveat here
  // suppresses the affirmative variant" — but `suppressStatement` is
  // POSITION-INDEPENDENT (it tests `caveats.length > 0`), so leading with it
  // bought nothing mechanically and cost the lead: on the canonical B-494 record
  // it pushed "Not one rated feeding of the trial diet was eaten (38 of 38)" into
  // second place, which is precisely the sentence round 4 fought to have lead.
  // A gap in the record ranks below what the record positively shows.
  if (t.antigenArmDark) {
    caveats.push(
      t.antigenAttributionPaused.length > 0
        ? `${
            t.antigenAttributionPaused.length === 1 ? 'A food' : 'Foods'
          } recorded as part of the trial diet ${
            t.antigenAttributionPaused.length === 1 ? 'has' : 'have'
          } no protein on file that names a source, so proteins fed during the trial could not be checked against it for part of this window — the elimination cannot be confirmed clean from this record.`
        : 'For part of this window no trial diet was recorded on the allowed list, so proteins fed then could not be checked against it — the elimination cannot be confirmed clean from this record.',
    )
  }
  // CUL-2479, cold read: the record row carried the flag's count and the callout a vet reads for
  // the bottom line still led with coverage. Where no refusal fact speaks, the flag on the trial diet
  // takes the refusal sentence's place, in the same terms: the record cannot show the diet was eaten.
  if (refusalCaveat === null) {
    const intake = trialIntakeFlagSentence(snap)
    if (intake) {
      refusalCaveat = `${
        intake.onTrialDiet
          ? 'The reduced-intake flag fires on the trial diet (above)'
          : 'The reduced-intake flag fires over meals inside the trial (above)'
      }, so this record cannot show the diet was eaten as fed &mdash; the coverage figure describes how completely it was tracked, not whether the diet was fed exclusively.`
    }
  }
  // CUL-2707 (QUIET): A REFUSAL IS NOT A BROKEN ELIMINATION. Beside "this record documents a refusal
  // rather than an elimination", "so this record shows an elimination that was broken" recast three
  // weeks of partial eating as a compliance slip on the box's last line, and "1 of 22 feedings did
  // not match it" counted the refused bowls as feedings of the diet. There the off-diet feedings are
  // a fact (count, days, timing) with no denominator and no elimination verdict. Only there: beside
  // the thin-ratings sentence or the intake flag (the diet partly eaten), the break is still the
  // record's verdict and stays loud (Cooper's beef jerky on the vomit days).
  if (offDietBroken) {
    caveats.unshift(refusalDocumented ? offDietBesideRefusal(snap) : offDietBottomLine(snap, countScope))
  }
  const suppressStatement =
    (caveats.length > 0 || refusalCaveat !== null) && t.interpretability === 'supports'
  const shown = suppressStatement ? null : statement
  // CUL-2077 (PM ruling a) — COVERAGE IS NOT LENGTH. On an ended trial §7.2's sentence
  // reads "23 of 23 days of the trial window and supports interpreting it", true of the
  // record and silent that the trial stopped at day 23 of 56; the cold read took it for a
  // full, clean trial. The coverage sentence stays verbatim and the run's length is said
  // beside it, on every rung that shows it, and LEADS it (team review, PM go 2026-10-22):
  // the affirmative is the clause a busy reader lifts, so the shortfall comes first. Not a
  // downgrade: on GI, ACVIM counts two weeks' exclusive feeding as a complete trial, so a
  // well-logged 23 days can be read; the vet judges sufficiency from the length. `trialDaysElapsed` is the trial's OWN span
  // (bounded at its end, not the report window), the same number the stop-reason row's
  // "Marked complete at day N" switches on, so a since-visit view of a full trial never
  // calls it short (B-600).
  const ranShort =
    shown !== null && t.status !== 'active' && t.trialDaysElapsed < t.targetDurationDays
      ? `The trial ran ${num(t.trialDaysElapsed)} of a planned ${num(t.targetDurationDays)} days.`
      : null
  // CUL-2511 (QUIET): a LOSS across the trial's start sits beside the refusal on the bottom line,
  // where unfinished trial-diet meals are read. Not a caveat on the record, so it never suppresses
  // the statement; a gain is left to the trial section.
  const across = acrossTrialStartOf(snap)
  const weightLine =
    // Adversarial pass 1 (LOUD): under 1% is scale noise on the bottom line; the trial section keeps it.
    across && across.highBefore && across.deltaKg !== null && across.deltaKg < 0 && (across.pct ?? 0) >= 1
      ? `Weight is down <b>${weightPctText(across)}</b> across the trial&rsquo;s start (${h(
          fmtDayYear(across.highBefore.day),
        )} &rarr; ${h(fmtDayYear(across.latest.day))}; above).`
      : null
  // Refusal first, then the weight across the start, then the run's length, then the
  // record-quality statement, then the remaining caveats.
  const body = [refusalCaveat, weightLine, ranShort, shown ? h(shown) : null, ...caveats].filter(
    (p): p is string => p !== null,
  )
  const callout =
    body.length > 0
      ? `
    <div class="callout"><span class="k">Interpreting this record</span> ${body.join(' ')}</div>`
      : ''

  return `
  <div class="sec">
    <h2>Diet trial <span class="aside">the record, not a result</span></h2>
    <div class="kvcol">${rows.join('')}</div>${callout}
  </div>`
}

/**
 * "day 46 of 56" · "day 61 — 5 days past the 56-day window" · "19 days, of a
 * 28-day window".
 *
 * THE ONE DAY-MATH PATH ON THE REPORT. `DietSummary.trial` used to carry its own
 * unclamped `daysElapsed`, which is how "Day 104 of 28" reached a card and how
 * "day N of M where N > M" got its own acceptance criterion here.
 */
/**
 * The trial-scoped weight change, as a sentence.
 *
 * PERCENT OF BODY WEIGHT, not only the absolute — which is the point. `-0.3 kg` renders
 * identically for a 32 kg Labrador and a 4.4 kg cat, where it is ~7% of body mass; on a
 * refusing animal that is the most action-forcing number on the page and it was sitting
 * greyed in the fourth tile labelled "descriptive" (B-475's finding).
 *
 * IT IS NO LONGER THE REFUSAL LINE'S PASSENGER (B-530). It was originally cleared "for the
 * refusal case only, because that is the case where nothing else composes it", and pushed
 * from inside that branch — so every food-identity miss that silenced the refusal lane
 * silenced this too, and the two failures compounded into the quietest possible page over
 * the sickest patient. There are now two callers, and between them they render it exactly
 * once: the B-494 safety-band row composes it with the refusal above the fold, and
 * `dietTrialSection` states it on every other trial branch.
 *
 * Descriptive, never a verdict, and never rounded finer than an owner's home scale can
 * support: the reading's provenance is stated on the tile it comes from, and a percentage
 * printed more precisely than the instrument justifies is its own defect.
 */
function weightDuringTrial(snap: ReportSnapshot): string | null {
  const t = snap.trial
  // #10a — THE SENTENCE IS TRIAL-SCOPED. The adversarial pass rendered "Weight fell 4.6 → 4.1 kg
  // over May 21 – Jun 19 — 10.9% of body weight" as the refusal's companion fact on a trial that
  // ran 10–19 Jun, with 20 of the 29 days of loss predating it entirely. So `trialChange` is the
  // story over the trial's evidence range only (report.ts `weightChangeOf`), and a loss before the
  // trial is not offered as trial evidence.
  //
  // CUL-2286 (VR2-6) — and it is `weightStory()`'s change (spec §5.8): the latest reading against
  // the HIGHEST before it, both named with day and source, as a whole percent. No 0.15 kg floor:
  // on a 2 kg cat that floor hid a 7% loss (BRK-12), and the lane's noise state carries the caveat
  // instead (WG-6) in the Weight block only.
  //
  // NEVER THE NOISE CAVEAT HERE (adversarial pass 1, QUIET). `trialChange` runs the story over the
  // trial's days only, so its noise state is not the lane's: a refusing cat whose record held a
  // firm 4.80 → 4.12 kg loss read 4.30 → 4.12 inside the trial as "a home scale moves about that
  // much on its own", in the safety band's refusal row, above the firm Weight flag. A day-bounded
  // subset can only ever discount a loss the whole record supports, so it says nothing of noise.
  const c = snap.weight.trialChange
  if (!t || !c || !c.highBefore || c.deltaKg === null || c.deltaKg === 0) return null
  const dir = c.deltaKg < 0 ? 'fell' : 'rose'
  return `Weight ${dir} to ${weightEndText(c.latest, snap)}, from ${weightEndText(c.highBefore, snap)} &mdash; <b>${weightPctText(
    c,
  )}</b> (the latest reading against the highest before it in the trial).`
}

/**
 * CUL-2441 (PM ruling (a), 2026-11-02) — the record, printed under the owner's trial read.
 *
 * The owner's "better at the end of the trial" sat with nothing from the record beside it, on a
 * page whose record held vomiting through the trial's last week and after it. This line prints
 * whenever the owner's words print, whatever they said, and never refers to them: it states counts
 * and weights, and leaves the comparison to the vet. "Better" and "worse" never appear in it.
 *
 * ONLY FACTS THE REPORT ALREADY PRINTS. The signs are appendix A's log (every in-window symptom
 * incident), the logged days are the trial's meal days (the "Symptoms vs logging" row's series), and the weight is
 * `weightDuringTrial`'s change and the Weight flag.
 *
 * Three readings the PM's go covered, each the louder one:
 *   1. EVERY SIGN, not the indication's. Nothing maps an indication to its signs, and a GI trial
 *      that drops the cough the vet would want is the quieter page.
 *   2. AFTER THE TRIAL, TOO. The owner's read is given at the end; when the window runs past it,
 *      what followed is counted. On Nyx's record every one of the last week's vomits came after.
 *   3. THE TRIAL'S OWN WEIGHT CHANGE, never "since it began", which nothing measures. A trial with
 *      one weigh-in says so, and the Weight flag's loss is restated beside it: on Nyx's record the
 *      trial measures no change and the flag reads 15%.
 *
 * A COUNT ALWAYS CARRIES ITS MEAL-LESS DAYS (C-3): stated whenever any day of the span holds no
 * meal log, whatever the count, and never when every day does. An unknown is said, never dropped.
 */
function trialRecordLine(snap: ReportSnapshot): string {
  const t = snap.trial!
  const end = t.evidenceEndDate
  const start = maxDayKey(t.evidenceStartDate, shiftDayKey(end, -6) ?? end)
  const spanDays = Math.max(1, daysBetweenDayKeys(start, end) + 1)
  const endedOn = t.endedAt ? t.endedAt.slice(0, 10) : null
  const endsWithTrial = endedOn !== null && endedOn === end
  const dayWord = (n: number): string => (n === 1 ? 'day' : `${num(n)} days`)
  const span =
    endsWithTrial && spanDays === 7
      ? `the trial&rsquo;s last 7 days`
      : endsWithTrial
        ? `the trial&rsquo;s last ${dayWord(spanDays)} this report covers`
        : `the last ${dayWord(spanDays)} of the trial this report covers`
  const parts = [`${signsClause(snap, start, end, span)}.${offDietInSpanClause(snap, start, end)}${looksInSpanSentence(snap, start, end)}`]
  // CUL-2460 (PM ruling (a), instances 1 and 6): A COMPARATOR, AS COUNTS. The last week alone left the
  // owner's verdict as the only comparison on the row, and a quiet final week read as agreement. The
  // first 7 trial days this report covers sit beside it, per sign, as a pair of counts and nothing
  // more; only where the two weeks do not overlap, because an overlapping pair counts a day twice.
  const firstEnd = shiftDayKey(t.evidenceStartDate, 6)
  const fromTrialStart = t.evidenceStartDate === t.startedAt.slice(0, 10)
  if (firstEnd !== null && firstEnd < start) {
    const firstSpan = fromTrialStart ? 'the trial&rsquo;s first 7 days' : 'the first 7 trial days this report covers'
    parts.push(
      `${signsClause(snap, t.evidenceStartDate, firstEnd, firstSpan)}.${offDietInSpanClause(snap, t.evidenceStartDate, firstEnd)}${looksInSpanSentence(
        snap,
        t.evidenceStartDate,
        firstEnd,
      )}`,
    )
    const pair = signPairSentence(snap, t.evidenceStartDate, firstEnd, start, end, firstSpan, span)
    if (pair) parts.push(pair)
  } else if (t.evidenceStartDate < start) {
    parts.push(
      `The trial days this report covers are too few for a first week to be set beside the last without counting a day twice, so no earlier week is shown.`,
    )
  }
  const crop = trialCropComparison(snap)
  if (crop) parts.push(crop)
  // The window runs on past the trial's end: what the record holds after it, its length said, so
  // two spans of different lengths are never read as one scale (cold read, finding 7).
  const afterStart = endsWithTrial ? shiftDayKey(end, 1) : null
  if (afterStart !== null && afterStart <= snap.scope.endDate) {
    const afterDays = daysBetweenDayKeys(afterStart, snap.scope.endDate) + 1
    const after = afterDays === 1 ? 'the day after the trial ended' : `the ${num(afterDays)} days after the trial ended`
    parts.push(`${signsClause(snap, afterStart, snap.scope.endDate, after)}.`)
  }
  // `other` is outside the report's symptom allow-list, so it is in neither count above. The
  // snapshot carries only the window's total, so the line says how many and where, never a date.
  const uncat = snap.provenance.uncategorisedObservations
  if (uncat > 0) {
    parts.push(
      `${uncat === 1 ? 'One further observation' : `${num(uncat)} further observations`} in this window ${
        uncat === 1 ? 'was' : 'were'
      } logged as &ldquo;other&rdquo; and ${uncat === 1 ? 'is' : 'are'} in neither count.`,
    )
  }
  // CUL-2460 instance 7: "better" and "resolved" compare against BEFORE the trial, and a report whose
  // window holds no pre-trial day cannot show that comparison. Said, never left for the reader to
  // assume the report checked it.
  const trialStart = t.startedAt.slice(0, 10)
  if (snap.scope.startDate >= trialStart) {
    parts.push(
      `${
        snap.scope.startDate === trialStart
          ? 'This report&rsquo;s window opens on the trial&rsquo;s first day'
          : 'This report&rsquo;s window opens after the trial began'
      }, so the comparison with before the trial cannot be made from this report.`,
    )
  }
  // The weight sentence names its scope as the signs do (adversarial pass 2): `trialChange` is
  // bounded to the evidence span, so where that span is not the whole trial it says so.
  const wholeTrial = endsWithTrial && t.evidenceStartDate === t.startedAt.slice(0, 10)
  parts.push(trialWeightClause(snap, wholeTrial ? 'the trial' : 'the trial days this report covers'))
  return parts.join(' ')
}

/**
 * CUL-2491 (PM ruling (a), 2026-11-03): THE CROPPED TRIAL DAYS, SET BESIDE THE ONES THIS REPORT COVERS.
 *
 * Where the window opens after the trial began, the in-window first week is days 53–59 of the trial,
 * and "vomiting 4 and 3" read as flat over a record whose earlier trial days ran lower. The cropped
 * span's count was already on the page (the Record row), but never against the in-window one. So, per
 * sign, two counts and their days, and nothing else: "vomiting 10 in the 52 earlier trial days, 10 in
 * the 35 this report covers". No rate is computed; the reader divides. No events are pulled outside
 * the window: the cropped side is `scope.trialCropSymptoms`, counted in the snapshot builder.
 *
 * ONE SPAN EACH SIDE, WITH ITS OWN DAYS (C-3). The cropped side's days are `cropDays`, built in the
 * same pass as its count; the covered side's days are the trial's elapsed days inside the window,
 * the span its count is taken over. A floor on either side says "at least" on that side's numbers.
 * "Earlier" only when every cropped day is before the window; a tail crop is "outside this report".
 * The un-logged-days sentence on the Record row stays the cropped side's denominator caveat.
 */
function trialCropComparison(snap: ReportSnapshot): string | null {
  const t = snap.trial!
  const c = snap.scope.trialCropSymptoms
  if (!c || c.cropDays <= 0) return null
  const trialFirst = dayKeyOfIndex(t.elapsedStartDayIndex)
  const trialLast = dayKeyOfIndex(t.elapsedEndDayIndex)
  const from = maxDayKey(trialFirst, snap.scope.startDate)
  const to = trialLast < snap.scope.endDate ? trialLast : snap.scope.endDate
  if (to < from) return null
  const coveredDays = daysBetweenDayKeys(from, to) + 1
  const inside = new Map<string, number>()
  for (const e of snap.provenance.symptomLog) {
    const d = localDayKeyOf(e.occurredAt, snap.timezone)
    if (d >= from && d <= to) inside.set(e.type, (inside.get(e.type) ?? 0) + 1)
  }
  const outside = new Map<string, number>(c.byType.map((x) => [x.type, x.count]))
  const types = [...new Set([...outside.keys(), ...inside.keys()])]
  if (types.length === 0) return null
  const total = (k: string): number => (outside.get(k) ?? 0) + (inside.get(k) ?? 0)
  // ADVERSARIAL PASS 1 (B6): a short newest-first events pull loses the OLDEST rows, the cropped
  // head, so it floors that side too.
  const shortPull = (snap.incompletePulls ?? []).includes('events')
  const outFloor = c.countIsFloor || shortPull ? 'at least ' : ''
  const inFloor = shortPull ? 'at least ' : ''
  const tailCropped = t.trialDaysOutsideRange.after > 0
  const outName = `${num(c.cropDays)} ${tailCropped ? 'trial days outside this report' : 'earlier trial days'}`
  const pairs = types
    .sort((x, y) => total(y) - total(x) || symptomLabel(x).localeCompare(symptomLabel(y)))
    .map(
      (k) =>
        `${h(symptomLabel(k).toLowerCase())} ${outFloor}${num(outside.get(k) ?? 0)} in the ${outName}, ${inFloor}${num(
          inside.get(k) ?? 0,
        )} in the ${num(coveredDays)} this report covers`,
    )
  // COLD READ RECHECK: not "over the whole trial". The Record row says "No count below is measured
  // over the trial as a whole", and this line is two counts beside each other, not one trial figure.
  return `Beside the trial days outside this report, per sign: ${pairs.join('; ')}.`
}

/**
 * CUL-2460 instance 2: " <b>11 feedings in those days were off the trial diet</b> (dated in appendix C).",
 * or "" when none. The trial's own off-diet itemisation, by its local day. A count over the span the
 * signs are counted in, so a week that reads as the on-diet end state says it was not. Nothing when
 * no allowed list was recorded: the record could not be checked, and the trial block says so.
 */
export function offDietInSpanClause(snap: ReportSnapshot, start: string, end: string): string {
  const t = snap.trial!
  if (t.allowedSetUnavailable) return ''
  let n = 0
  for (const x of t.exposures.items) {
    if (!x.classification.offDiet) continue
    const d = dayKeyOfIndex(x.dayIndex)
    if (d >= start && d <= end) n += 1
  }
  // CUL-3119 (QUIET): a bowl missing a food in those days is an unknown exposure in them.
  const u = unclassifiableSplit(t).bowls.filter((b) => {
    const d = dayKeyOfIndex(b.dayIndex)
    return d >= start && d <= end
  }).length
  if (n === 0 && u === 0) return ''
  // Meals are events: a short events pull makes this a floor, as it does the signs (adversarial pass 1).
  const floor = (snap.incompletePulls ?? []).includes('events') ? 'At least ' : ''
  const off =
    n > 0
      ? ` <b>${floor}${num(n)} feeding${n === 1 ? '' : 's'} in those days ${n === 1 ? 'was' : 'were'} off the trial diet</b> (dated in appendix&nbsp;C).`
      : ''
  const unknown =
    u > 0
      ? ` <b>${floor}${num(u)} mixed bowl${u === 1 ? '' : 's'} in those days held a food missing from the record</b>, an unknown exposure (dated in appendix&nbsp;C).`
      : ''
  return `${off}${unknown}`
}

/**
 * CUL-2460 instance 12: a POINTER, never a count. A daily look is counted in no figure on this report
 * (§10.5, CUL-891), so the row does not count looks; it says on how many of the span's days the owner
 * marked a concern (or a word this copy cannot read), and where they are listed.
 */
function looksInSpanSentence(snap: ReportSnapshot, start: string, end: string): string {
  const n = snap.noticed
  if (!n || n.days.length === 0) return ''
  const concern = new Set(n.concernWords.map((w) => w.key))
  let marked = 0
  for (const d of n.days) {
    if (d.day < start || d.day > end) continue
    const hit = d.entries.some(
      (e) => e.words.some((w) => concern.has(w.key)) || (e.outcome !== 'nothing_unusual' && e.words.length === 0) || e.unknownWords > 0,
    )
    if (hit) marked += 1
  }
  if (marked === 0) return ''
  return ` The owner&rsquo;s daily look marks a concern on ${n.windowTruncated ? 'at least ' : ''}${num(marked)} of those days (appendix&nbsp;${noticedAppendixLetter(
    snap,
  )}); looks are counted in no figure on this report.`
}

/**
 * CUL-2460 instances 1 and 6: "Per sign, the first 7 trial days this report covers against the trial's
 * last 7 days: vomiting 4 and 3, sneezing 0 and 1." Each span by the name its own clause gives it, so a
 * cropped window's first week is never read as the trial's (cold read).
 * Counts only, in the order the two spans are named; no arrow, no direction, no reading. Null when
 * neither span holds a sign (each clause above already says so).
 */
function signPairSentence(
  snap: ReportSnapshot,
  aStart: string,
  aEnd: string,
  bStart: string,
  bEnd: string,
  aName: string,
  bName: string,
): string | null {
  const a = new Map<string, number>()
  const b = new Map<string, number>()
  for (const e of snap.provenance.symptomLog) {
    const d = localDayKeyOf(e.occurredAt, snap.timezone)
    if (d >= aStart && d <= aEnd) a.set(e.type, (a.get(e.type) ?? 0) + 1)
    else if (d >= bStart && d <= bEnd) b.set(e.type, (b.get(e.type) ?? 0) + 1)
  }
  const types = [...new Set([...a.keys(), ...b.keys()])]
  if (types.length === 0) return null
  const total = (k: string): number => (a.get(k) ?? 0) + (b.get(k) ?? 0)
  const pairs = types
    .sort((x, y) => total(y) - total(x) || symptomLabel(x).localeCompare(symptomLabel(y)))
    .map((k) => `${h(symptomLabel(k).toLowerCase())} ${num(a.get(k) ?? 0)} and ${num(b.get(k) ?? 0)}`)
  const floor = (snap.incompletePulls ?? []).includes('events') ? ' (each count at least: part of the event record could not be read)' : ''
  return `Per sign, ${aName} against ${bName}${floor}: ${pairs.join(', ')}.`
}

/**
 * CUL-2479 (PM ruling (a), 2026-11-03) — WHEREVER THE INTAKE FLAG FIRES ON THE TRIAL DIET INSIDE THE
 * TRIAL SPAN, THE TRIAL BLOCK CARRIES ITS COUNT.
 *
 * Cooper's record: four rated trial-diet meals in a row unfinished (some, picked, some, picked), about
 * 50 hours without a full meal. The page-1 Intake flag fired; the trial block said nothing, because its
 * refusal facts need half the rated trial-diet feedings unfinished (`REFUSAL_SHARE`) over the trial or
 * its last 14 days, and four of ~36 clears neither, while `some` breaks the refusal run. The flag is the
 * detection engine's, over every meal. So the count here is the FLAG'S population: the rated meals it
 * counted after its last-full-meal anchor (every listed one when there is none), the ones of them that
 * were feedings of the trial diet inside the trial span. No new threshold: it prints when the flag
 * fired and at least one of its meals was the trial diet. Intake is not preference: never "picky",
 * never a reassurance, and a later full meal elsewhere is not a retraction.
 */
function trialIntakeFlagSentence(snap: ReportSnapshot): { html: string; onTrialDiet: boolean } | null {
  const t = snap.trial
  const f = snap.safetyFlags.find((x) => x.kind === 'intake_decline')
  if (!t || !f || f.kind !== 'intake_decline') return null
  const tz = snap.timezone
  const trialStart = t.startedAt.slice(0, 10)
  const trialEnd = t.endedAt ? t.endedAt.slice(0, 10) : snap.scope.endDate
  const anchorMs = f.lastFullMealIso ? Date.parse(f.lastFullMealIso) : NaN
  // A short events pull: meals are events, so every count below is a floor (adversarial pass 2).
  const pullFloor = (snap.incompletePulls ?? []).includes('events')
  const since = Number.isFinite(anchorMs)
    ? `inside the trial since the most recent fully-eaten meal (${h(fmtLocalDay(f.lastFullMealIso!, tz))})`
    : 'inside the trial in this window, which records no fully-eaten meal'
  const gap =
    Number.isFinite(anchorMs) && f.hoursSinceLastFullMeal !== null
      ? ` About ${humanizeGap(f.hoursSinceLastFullMeal)} without a full meal.`
      : ''
  const tail = (others: number, after: number, floor: string): string =>
    `${
      others > 0
        ? ` ${floor}${num(others)} other rated meal${others === 1 ? '' : 's'} in that span ${others === 1 ? 'was' : 'were'} not identified as the trial diet.`
        : ''
    }${
      after > 0
        ? ` ${floor}${num(after)} more rated meal${after === 1 ? '' : 's'} after the trial ended ${after === 1 ? 'was' : 'were'} not finished either.`
        : ''
    } Recorded as a health signal, not &ldquo;picky.&rdquo;`
  // THE COUNT IS THE SNAPSHOT'S, over every meal the flag counted (report.ts), never off the capped
  // appendix list: forty post-trial rows filled that list and the trial diet's decline vanished
  // (adversarial pass 2).
  const full = snap.provenance.intakeFlagTrialMeals
  if (full) {
    const unfinished = full.trialDietUnfinished
    if (unfinished.length === 0) return null
    const floor = pullFloor ? 'at least ' : ''
    const first = localDayKeyOf(unfinished[0].occurredAt, tz)
    const last = localDayKeyOf(unfinished[unfinished.length - 1].occurredAt, tz)
    const dates = h(first === last ? fmtDayYear(first) : fmtRange(first, last))
    const ratings =
      unfinished.length <= 8 ? `: ${h(unfinished.map((e) => intakeLabel(e.intakeRating).toLowerCase()).join(' → '))}` : ''
    const n = unfinished.length
    return {
      html: `<b>The reduced-intake flag above fires on the trial diet: ${floor}${num(n)} rated meal${n === 1 ? '' : 's'} of it ${since} ${
        n === 1 ? 'was' : 'were'
      } not finished</b>, ${dates}${ratings}.${gap}${tail(full.otherInTrial, full.afterTrialUnfinished, pullFloor ? 'At least ' : '')}`,
      onTrialDiet: true,
    }
  }
  // AN OLDER STORED COPY, without the count: what its capped list shows, always a floor where the
  // list may not hold every meal (the cap fields themselves may be absent: unknown is a floor), and
  // which meals were the trial diet is unknown. Never silence while the flag's listed meals fall in
  // the trial.
  const listed = snap.provenance.intakeLog.filter(
    (e) => !e.notCountedFreeFed && !e.isLastFullMeal && !(Number.isFinite(anchorMs) && Date.parse(e.occurredAt) <= anchorMs),
  )
  const counted = listed.filter((e) => {
    const d = localDayKeyOf(e.occurredAt, tz)
    return d >= trialStart && d <= trialEnd
  })
  if (counted.length === 0) return null
  const anchorListed = snap.provenance.intakeLog.some((e) => e.isLastFullMeal && e.pinned === false)
  const maybeTruncated = pullFloor || !(snap.provenance.intakeLogHiddenOlder === 0 || anchorListed)
  return {
    html: `<b>The reduced-intake flag above counts ${maybeTruncated ? 'at least ' : ''}${num(counted.length)} rated meal${
      counted.length === 1 ? '' : 's'
    } ${since}</b>; which of them were the trial diet is not recorded in this copy.${gap} Recorded as a health signal, not &ldquo;picky.&rdquo;`,
    onTrialDiet: false,
  }
}

/** Later of two day keys. */
function maxDayKey(a: string, b: string): string {
  return a > b ? a : b
}

/**
 * "Logged in <span>, Oct 14 – Oct 20, 2026: 3 vomiting, 1 sneezing", with its meal-less days. The
 * signs lead, by type (cold read, finding 7): a lumped total mixes a sneeze into a GI trial's count.
 */
function signsClause(snap: ReportSnapshot, start: string, end: string, span: string): string {
  const byType = new Map<string, number>()
  for (const e of snap.provenance.symptomLog) {
    const d = localDayKeyOf(e.occurredAt, snap.timezone)
    if (d < start || d > end) continue
    byType.set(e.type, (byType.get(e.type) ?? 0) + 1)
  }
  // A short events pull makes every count a floor (the page's partial-record banner says why).
  const floor = (snap.incompletePulls ?? []).includes('events')
    ? ' (at least: part of the event record could not be read)'
    : ''
  const dates = h(start === end ? fmtDayYear(start) : fmtRange(start, end))
  const mix = [...byType.entries()]
    .sort((a, b) => b[1] - a[1] || symptomLabel(a[0]).localeCompare(symptomLabel(b[0])))
    .map(([type, n]) => `${num(n)} ${h(symptomLabel(type).toLowerCase())}`)
    .join(', ')
  const counted = mix
    ? `Logged in ${span}, ${dates}${floor}: <b>${mix}</b>`
    : `No symptom event logged in ${span}, ${dates}${floor}`
  return `${counted}${mealLessDaysClause(snap, start, end)}`
}

/**
 * "; no meal was logged on 2 of those 7 days", or "" when every day holds one. MEAL days, the
 * predicate of the "Symptoms vs logging" row beside it (C-3; adversarial pass 1: a dose-only week
 * read as fully logged under the any-log set, beside a row saying meals stopped).
 */
function mealLessDaysClause(snap: ReportSnapshot, start: string, end: string): string {
  const keys = snap.trial?.mealLoggedDayKeys
  // An older stored snapshot lacks the set: say the coverage is unknown, never imply it was full.
  if (!Array.isArray(keys)) return '; which of those days had a meal logged is not recorded in this copy'
  const logged = new Set(keys)
  const days = daysBetweenDayKeys(start, end) + 1
  let without = 0
  for (let i = 0; i < days; i++) {
    const d = shiftDayKey(start, i)
    if (d !== null && !logged.has(d)) without += 1
  }
  if (without === 0) return ''
  const meals =
    without === days
      ? `; no meal was logged on ${days === 1 ? 'that day' : `any of those ${num(days)} days`}`
      : `; no meal was logged on ${num(without)} of those ${num(days)} days`
  // And how many held no log of ANY kind (cold read 2): a count over days nobody logged is a floor,
  // and the meal predicate alone does not say that. Never stated without the any-log set.
  const anyKeys = snap.v2?.loggedDayKeys
  if (!Array.isArray(anyKeys)) return meals
  const anyLogged = new Set(anyKeys)
  let silent = 0
  for (let i = 0; i < days; i++) {
    const d = shiftDayKey(start, i)
    if (d !== null && !anyLogged.has(d)) silent += 1
  }
  if (silent === 0) return meals
  return `${meals}, and nothing at all on ${silent === without ? (without === 1 ? 'it' : 'them') : `${num(silent)} of them`}`
}

/**
 * The trial's weight, as readings: a change, one weigh-in, or none; then any later weigh-in on the
 * report, read as the Weight block reads it; then the Weight flag's loss.
 *
 * A LATER WEIGH-IN IS NEVER LEFT OUT (adversarial pass 2, QUIET): the row reaches past the trial for
 * signs, so it does for weight. "Up about 2% over the trial" printed under "better" while the Weight
 * block read a reading four days later as down about 8%, because only the flag (which a single new
 * reading does not fire) carried it.
 */
/**
 * CUL-2511 (QUIET) — the weight change ACROSS the trial's start, or null. `trialChange` is bounded
 * to the trial, so a loss measured from a pre-trial reading never reached the trial read or its
 * bottom line. Both ends are dated with the year; the earlier one is said to be before the trial.
 */
export function acrossTrialStartOf(snap: ReportSnapshot): WeightChangeView | null {
  if (snap.weight.acrossTrialStart !== undefined) return snap.weight.acrossTrialStart
  // A copy stored before the field: the report's own change says the same thing when its two ends
  // straddle the trial's start and its latest is inside the trial. Read, never re-derived.
  // Failing that, the Weight flag's own pair (nyx-live's capture holds no `change`, and its flag reads
  // Jun 15 → Sep 16 across a Jul 26 start).
  const t = snap.trial
  if (!t) return null
  const start = t.startedAt.slice(0, 10)
  const straddles = (lo: { day: string }, hi: { day: string }): boolean =>
    lo.day < start && hi.day >= start && hi.day <= t.evidenceEndDate
  const ch = snap.weight.change
  if (ch && ch.highBefore && straddles(ch.highBefore, ch.latest)) return ch
  const f = weightFlagOf(snap)
  if (f && straddles(f.highBefore, f.latest)) {
    const deltaKg = Math.round((f.latest.kg - f.highBefore.kg) * 100) / 100
    const end = (e: typeof f.latest): WeightChangeEnd => ({ ...e, lbs: kgToLbsNum(e.kg) })
    return {
      latest: end(f.latest),
      highBefore: end(f.highBefore),
      deltaKg,
      deltaLbs: Math.round((kgToLbsNum(f.latest.kg) - kgToLbsNum(f.highBefore.kg)) * 10) / 10,
      pct: Math.round((Math.abs(deltaKg) / f.highBefore.kg) * 100),
      withinNoise: false,
    }
  }
  return null
}

export function acrossTrialStartSentence(snap: ReportSnapshot): string | null {
  const c = acrossTrialStartOf(snap)
  if (!c || !c.highBefore || c.deltaKg === null || c.deltaKg === 0) return null
  // Adversarial pass 1: each end with its source and "a single reading", as every other weight line.
  return `Across the trial&rsquo;s start, weight is ${c.deltaKg < 0 ? 'down' : 'up'} <b>${weightPctText(c)}</b>: ${weightEndText(
    c.highBefore,
    snap,
  ).replace(/, before this window$/, '')}, before the trial began, &rarr; ${weightEndText(c.latest, snap)}.`
}

function trialWeightClause(snap: ReportSnapshot, scope: string): string {
  const c = snap.weight.trialChange
  const at = (e: WeightChangeEnd): string => `${weightReadingText(e.kg)} on ${h(fmtDayYear(e.day))}`
  const latest = snap.weight.latest
  let s: string
  // `undefined` is a stored copy assembled before the field existed: unknown, never "none".
  if (c === undefined) s = 'The weight over the trial is not recorded in this copy.'
  else if (c === null) s = `No weight recorded in ${scope}.`
  else if (!c.highBefore || c.deltaKg === null)
    // NOT "so no change is measured", which reads aloud as "no change" (cold read, finding 8).
    s = `Weight change over ${scope} cannot be measured: one weigh-in in ${scope}, ${at(c.latest)}.${
      latest && latest.date === c.latest.day ? ' None is recorded after it.' : ''
    }`
  else if (c.deltaKg === 0) s = `Weight unchanged over ${scope}: ${at(c.highBefore)}; ${at(c.latest)}.`
  else
    s = `Weight ${c.deltaKg < 0 ? 'down' : 'up'} <b>${weightPctText(c)}</b> over ${scope}: ${at(
      c.highBefore,
    )} &rarr; ${at(c.latest)}.`
  // The report's latest weigh-in, when it falls after every reading named above.
  const namedUpTo = c ? c.latest.day : null
  if (latest && c !== undefined && (namedUpTo === null || latest.date > namedUpTo)) {
    const ch = snap.weight.change
    const read =
      ch && ch.latest.day === latest.date && ch.highBefore && ch.deltaKg !== null && ch.deltaKg !== 0
        ? `: ${ch.deltaKg < 0 ? 'down' : 'up'} <b>${weightPctText(ch)}</b> from ${at(ch.highBefore)}`
        : ''
    s += ` The latest weigh-in on this report is ${weightReadingText(latest.kg)} on ${h(fmtDayYear(latest.date))}${read}.`
  }
  const across = acrossTrialStartSentence(snap)
  if (across) s += ` ${across}`
  if ((snap.incompletePulls ?? []).includes('weight_checks')) s += ' The weigh-in record did not load in full.'
  const f = weightFlagOf(snap)
  if (f) {
    s += ` The report&rsquo;s Weight flag reads a loss of <b>${weightLossPctText(
      f.latest.kg,
      f.highBefore.kg,
    )}</b> against the highest reading in the last ${num(f.windowDays)} days.`
  }
  return s
}

/** "a 56-day" but "an 84-day" — English takes the article from how the number is
 *  SAID, and `num()` wraps the digits in markup so no template can see them. Eight,
 *  eleven and eighteen (and anything starting with them) take "an". */
function articleFor(n: number): string {
  // Eleven and eighteen take "an" only as THEMSELVES — 112 is "a hundred and twelve",
  // so a `startsWith` test rendered "an 112-day window", and 112 is one tap away (84 +
  // §4.3's "Keep going — 4 more weeks"). Any number spoken starting with "eight" does.
  return String(n)[0] === '8' || n === 11 || n === 18 ? 'an' : 'a'
}

/**
 * §5.1 — the window moved, and when. Empty string when it never did (CUL-1041).
 *
 * WHY THE SENTENCE SAYS "LAST MOVED" AND NOT "ON". Migration 068 stores the FIRST
 * window (`target_duration_days_initial`) and the LAST change (`target_duration_set_at`),
 * and on a trial extended twice those describe different events. D2(a) accepted losing
 * the middle steps; it did not license asserting they never happened, and a 28 → 56 → 84
 * trial rendered as "extended from 28 days on 19 Sep" claims a jump this record cannot
 * support. Multi-move is not the edge case either: D5's own finding is that a GI owner
 * meets `This trial is done` five times before twelve weeks, so the ladder produces
 * exactly this shape. "Last moved" is true of one move and of five, and costs one word.
 *
 * WHY THE VERB FOLLOWS THE ARITHMETIC. `shortened` is reachable — TE-3 makes the
 * mid-trial sheet forward-only, but the shipped milestone path and every pre-068 row
 * predate that rule — and it is the direction §5.2 is about: a 56-day trial shortened
 * to 28 and marked complete prints "Ran its course — the full window was completed."
 * Calling a shortening "extended" would hide precisely the move that laundering needs
 * hidden. `changed` is the honest word when the prior window was never recorded.
 *
 * WHY THE OVERRUN CLAUSE EXISTS. `daysPastTarget` is computed against the CURRENT
 * target, so one tap turns "day 50 — 22 days past the 28-day window" into "day 50 of
 * 64" — deleting the report's only staleness disclosure in the same breath that
 * changes the stated window length. Executed by PR 0 (CUL-1036) against the real
 * report, both scopes. §5.1's clause makes that derivable; this clause restores it as
 * a STATED fact, at the moment it would otherwise be lost. Distinct from D7(c)'s
 * freeze, which governs the coverage denominator and `belowCoverageFloor`, not this
 * line.
 *
 * AND THE ATTRIBUTION IS A SEPARATE, UNBOLDED SENTENCE. "Owner reports" is the whole
 * point of it (§5.1 #3): the app cannot verify a vet instruction and must never assert
 * one. It is not a finding, so it does not take the finding's weight. When the box is
 * unchecked there is no sentence at all — an unchecked box is SILENCE, never "the
 * owner did this on their own" (the two-sided rule, the same one that makes a mark's
 * absence not a verdict on off-diet foods). NULL and FALSE are indistinguishable here
 * by construction: `windowChange.vetDirected` is `=== true` and nothing else.
 */
function trialWindowChangeLine(
  t: NonNullable<ReportSnapshot['trial']>,
  identityDay: (dayKey: string | null) => string,
): string {
  const wc = t.windowChange
  if (!wc) return ''

  const verb = wc.direction === 'changed' ? 'changed' : wc.direction
  // THE FROM-NUMBER IS BOUND TO THE DIRECTION, NOT TO ITS OWN NON-NULLNESS. When the
  // prior window EQUALS the current one the direction is `changed`, and "changed from
  // 56 days" then asserts a move away from 56 on a trial whose window is 56 — the
  // round-trip case (56 → 84 → 56, where the write path's COALESCE keeps the FIRST
  // window and the current one has come back to it). Two changes happened and neither
  // is a net move, so the sentence says the window changed and when, and names no
  // number it would have to be wrong about.
  const fromBit =
    wc.fromDays !== null && wc.direction !== 'changed' ? ` from ${num(wc.fromDays)} days` : ''

  // The "when", assembled from whatever the record actually holds. A date that does
  // not parse is a corruption rather than a state any write path produces, but the
  // clause is still rendered without it: hiding the move is the defect this sentence
  // exists to close, and a floor may only ever move toward disclosing more.
  const whenBit =
    wc.movedOnDate !== null && wc.movedOnDay !== null
      ? `${h(identityDay(wc.movedOnDate))} (day ${num(wc.movedOnDay)})`
      : wc.movedOnDate !== null
        ? h(identityDay(wc.movedOnDate))
        : wc.movedOnDay !== null
          ? `on trial day ${num(wc.movedOnDay)}`
          : 'on a date the record does not hold'

  // ── THE OVERRUN, AND THE ONE PLACE IT IS NOT ALREADY ON THE PAGE ────────────
  //
  // A SEPARATE SENTENCE anchored on the trial, not a trailing clause anchored on the
  // move: `trial.ts` re-based the number after the adversarial pass showed the
  // move-anchored one accuses an owner of a delay the record cannot evidence.
  //
  // AND IT FIRES ONLY INTO THE HOLE THE EXTENSION MAKES. When the trial is past its
  // CURRENT target the day phrase above already says so — "day 70 — 30 days past the
  // 40-day window" — and adding a second, larger overrun against the original window
  // put two "past the window" counts in adjacent sentences, where the nearest
  // antecedent for a pronoun was the wrong one of the two. The extension's whole effect
  // is to move the trial back INSIDE its window and take that sentence away; this
  // replaces it exactly there, and stays silent where nothing was taken.
  const dayPhraseAlreadyDiscloses = t.trialDaysElapsed > t.targetDurationDays
  const overrunBit =
    wc.daysPastOriginalWindowNow !== null && !dayPhraseAlreadyDiscloses
      ? ` The trial has run ${num(wc.daysPastOriginalWindowNow)} day${
          wc.daysPastOriginalWindowNow === 1 ? '' : 's'
        } past that original window.`
      : ''

  // Bolded like `stoppedReasonLine` two entries down this same array, and for the same
  // reason: it is a clinical fact about the trial's shape that a 60-second scan must
  // not step over. The attribution that follows is deliberately not bold.
  const fact = `<b>Window ${verb}${fromBit}; last moved ${whenBit}.${overrunBit}</b>`
  // "A VET", NOT "THE VET" (rls-privacy-reviewer, CUL-1041, 2026-09-17). The definite
  // article has exactly one available referent on this page — `Trial directed by
  // <name>`, four sentences down — and the record cannot support that bind:
  // `diet_trials.vet_name` is WHOLE-TRIAL while `target_duration_vet_directed` is
  // PER-CHANGE, and 068 deliberately declined a richer provenance vocabulary. So a
  // window moved at an ER visit, by a specialist, or by a second practice printed as
  // though the named clinician directed it — an unverifiable instruction attributed to
  // an identifiable, non-consenting person who does not use this app and has no way to
  // correct the record. The mirror case is the same bug inverted: vet_directed TRUE
  // with vet_name NULL said "the vet's" about a clinician the record never names.
  //
  // The indefinite article breaks the bind at zero schema cost, and is the more honest
  // sentence either way: the record says a vet was involved, never which one. Per C-28
  // the rewrite re-entered the voice pass — "Owner reports" still leads, because that
  // hedge is the whole point of the sentence (§5.1 #3).
  //
  // ⚠️ AND THE INDEFINITE ARTICLE ALONE WAS NOT ENOUGH, which a second cold read measured
  // rather than predicted (2026-09-17, attribution-focused, verdict NOT SAFE at ~80%
  // confidence). "a vet" had exactly ONE available antecedent on the page, twenty words
  // later, and both clauses used the same verb: *"an indefinite noun phrase with one
  // available antecedent in the same paragraph is not ambiguous to a reader — it's an
  // anaphor"*, and the indefinite-then-named order is the exact sequence that closes one.
  //
  // So the sentence now severs the referent instead of merely declining to name it, and
  // drops the shared verb. Two mechanisms, two repairs: `asked for` kills the lexical
  // echo with `Trial directed by <name>`, and `Culprit cannot say which` says outright
  // that the record cannot resolve it — which is what an indefinite article was being
  // asked to imply and could not.
  //
  // WHAT THIS DOES NOT FIX, stated because the reviewer measured it too: with the box
  // UNTICKED there is no sentence here at all, and silence next to a named vet is read as
  // concurrence (~55–60%), invisibly, because a cold reader cannot see a sentence that is
  // absent. THE ABSENCE IS NOW STATED — PM ruled brief C (a), 2026-09-17, a deliberate
  // deviation from §5.1's "the clause is simply absent".
  //
  // Two independent cold reads measured the same thing on the unattested page: *"silence
  // inherits the nearest named agent. A cold reader cannot see that a sentence present on
  // another patient's report is missing from this one"* — ~55–60% confidence the reader
  // still credits the named vet. The class the second one named is the decisive part:
  // **absence of an attribution disclaimer was being rendered as attribution**, which is
  // the two-sided rule's own hazard inverted, landing hardest on the record that deserves
  // the most scepticism, because the weaker record got the less hedged page.
  //
  // IT DOES NOT BREAK THE RULE §5.1 EXISTS TO ENFORCE. That rule forbids rendering the
  // absence as *"the owner did this on their own"* — a claim about the owner. This is a
  // claim about the RECORD, and it attributes the change to nobody at all, which is why
  // §8.8 ("with the box unchecked, no clause attributes the change to anyone") still
  // holds with it on the page.
  //
  // The two arms are deliberately parallel — same subject, differing only in what is
  // unknown — so a clinician reading two reports sees one sentence shape, not a presence
  // and an absence they would have to notice the difference between.
  //
  // It fires whenever the window moved without attestation, NOT only when a vet is named.
  // Conditioning it on `vetName` would make a sentence about the change appear and vanish
  // on a field that is not about the change, and the reviewer's finding did not need a
  // name to land: *"nothing on either page tells me trial length is an owner-editable
  // field, and a vet's default prior is that changes to a vet-directed plan are
  // vet-directed."* The report's own house pattern for this is Appendix D's unlogged
  // medication — say what the record cannot say, rather than leaving the gap to be read.
  //
  // ⚠️ AND IT NAMES THE CAPABILITY, WHICH IS WHAT MAKES IT INFORMATIVE (fifth cold read,
  // 2026-09-17). The first cut said only "Culprit cannot say who asked for the change",
  // and a reader could not tell that apart from three different situations: the app has
  // no field for it, it has one and it was blank, or it has one and the value is
  // unattributable. Only the last two say anything about THIS trial. The reviewer:
  // *"neither page ever says that an owner can move the window in the app. Without that
  // one fact, 'cannot say who' is indistinguishable from 'we forgot to write it down',
  // and I will read it as the latter every time."*
  //
  // So the sentence now supplies the fact the reader cannot: an owner CAN move it. That
  // is true today through the shipped milestone one-tap, not only through the mid-trial
  // door. Without it the clause was boilerplate about the app; with it the clause is
  // information about this animal's plan.
  //
  // The two arms keep ONE SHAPE — <fact>; Culprit cannot say <what is unknown> — because a
  // clinician reading two reports should meet the same construction and see only the
  // unknown differ. A test pins that, and it caught the first cut of this very change
  // breaking it.
  //
  // ⚠️ THE ATTESTED ARM CREDITS THE LAST MOVE, NEVER THE SPAN (CUL-2796). The vet flag
  // is PER-CHANGE (re-stamped on every move) while `fromDays` is the FIRST window, so
  // "Window extended from 42 days" beside "a vet asked for the change" handed the vet the
  // whole 42 → 84 on a trial whose owner moved it to 56 alone and recorded only the
  // second step as the vet's. The record cannot tell one move from five (D2(a) kept three
  // columns, no history), so the sentence cannot switch on "moved more than once": it has
  // to be true under both. "That last move" binds to the fact's own "last moved <date>".
  //
  // AND IT SAYS IN WORDS THAT THE SPAN MAY NOT BE THE VET'S. Scoping alone did not hold
  // on two cold reads (2026-11-15, NOT READY at ~80% and ~70%): with "from 42 days" in
  // the bold fact, a reader sized the attested move as 42 → 84 and credited the trial's
  // named vet with all of it, and an abstract "where that move started" was skimmed.
  // So the clause names the from-number and denies it the attribution outright.
  //
  // ⚠️ IT NAMES NO END-NUMBER, though one was tried. "to <current target> days" assumes
  // every writer re-stamps `set_at` and the flag with the target, and builds shipped
  // 2026-07-26 → 2026-09-17 extend the target ALONE (adversarial pass 2): a vet's 56 → 84
  // followed by an old phone's +14 printed "a vet asked for that last move, to 98 days".
  // Without the number the same record reads as the vet's dated move plus a stated doubt
  // about the span, which errs toward scepticism (CUL-2801 repairs the record itself).
  const spanDoubt = fromBit ? `, so the change${fromBit} may not all be a vet’s` : ''
  const attribution = wc.vetDirected
    ? ` Owner reports a vet asked for that last move; Culprit cannot say which vet, or what the window was just before it${spanDoubt}.`
    : ' A trial\u2019s window can be changed by its owner; Culprit cannot say who asked for this one.'
  return `${fact}${attribution}`
}

function trialDayPhrase(t: ReportSnapshot['trial'], targetDays: number, withYear = false): string {
  if (!t) return `${num(targetDays)}-day window`
  // ── IT IS A POSITION AS OF THE WINDOW'S END, AND SAYS SO WHEN THAT IS THE PAST ──
  //
  // `dayCounter` is bounded at the EVIDENCE end, so on a report whose scope closes
  // before today it is the trial day as of the window end, short of the trial's
  // elapsed length by exactly `trialDaysOutsideRange.after`. That is the right number
  // for a report describing a past window — but unlabelled it collided with the slice
  // sentence four lines down: "day 30 of 84" beside "a trial that has run 73", with
  // nothing on the page reconciling them, on 1,680 of 2,500 swept truncated configs
  // (worst gap 45 days). `daysPastTarget` rides the same counter and inherits the same
  // as-of semantics, which is why the suffix is appended to every branch rather than
  // to the position branch alone.
  //
  // The first cut of this fix instead added a sentence NOMINATING this counter as
  // "the only figure here that counts the trial" — endorsing the stale number by
  // reference having just removed it by arithmetic. The pointer is gone; the label is
  // what was actually needed.
  // THE AS-OF TAKES THE BAND'S YEAR DECISION (CUL-746 pass 5). It renders inside the
  // SAME paragraph as `Started {date}`, so leaving it bare while that one is stamped is
  // the one-band-two-renderings defect the stamp exists to remove — and the fix's own
  // comment quoted "Started Nov 15 … beside day 463 as of Feb 20" as the defect while
  // repairing only the first half of that sentence. The chronicity band set the
  // precedent: its year is decided once for the row and `censorBit`'s window-open date
  // follows the same switch, "or it becomes the single bare date on an otherwise fully
  // year-stamped page".
  const asOf =
    t.trialDaysOutsideRange.after > 0
      ? ` as of ${h(withYear ? fmtDayYear(t.evidenceEndDate) : fmtDay(t.evidenceEndDate))}`
      : ''
  // ── AND THE OVERRUN IS A FACT ABOUT NOW, WHICH THE AS-OF POSITION CANNOT CARRY ──
  //
  // `daysPastTarget` is derived from `dayCounter`, so on a window that closed in the
  // past it is 0 whenever the trial had not yet passed its target BY THEN. Executed:
  // an active 56-day trial on day 93 rendered "day 93 — 37 days past the 56-day
  // window" through a window running to today, and "day 50 of 56 as of May 20" through
  // one ending May 20 — the same trial, and narrowing the window DELETED the report's
  // only staleness disclosure and replaced it with an on-track framing (six days to
  // go) on a trial 37 days over. A floor may only ever move toward disclosing more,
  // and that moved it the other way.
  //
  // Re-basing `daysPastTarget` itself onto `trialDaysElapsed` is the wrong repair: it
  // would print "day 50 — 37 days past the 56-day window" and 50 < 56 on its face. The
  // position is as-of and correct; the overrun is a fact about today. So they are
  // stated as two things, each with its own time.
  const overrunNow = t.targetDurationDays > 0 ? t.trialDaysElapsed - t.targetDurationDays : 0
  //
  // ⚠️ ACTIVE ONLY. "Now" is a present-tense position, and a finished trial has none —
  // this branch's own opening comment says a finished trial is a SPAN, not a position.
  // Executed on 9 of 351 fuzzed configs: a completed trial that overran, reported
  // through a window closing before it hit target, rendered "46 days as of Mar 10 (now
  // 12 days past that window), of a 56-day window. Jan 24 – Apr 1 · completed. … Ran
  // its course — the full window was completed." Three mutually contradictory claims in
  // one row. The overrun disclosure exists for the stale-ACTIVE trial (B-422's steady
  // state); an ended trial's afterlife is already governed by its end date.
  const nowPast =
    t.status === 'active' && asOf && overrunNow > 0 && t.daysPastTarget === 0
      ? ` (now ${num(overrunNow)} day${overrunNow === 1 ? '' : 's'} past that window)`
      : ''
  if (t.status !== 'active') {
    // A finished trial is a SPAN, not a position. "Day 19 of 28" on a trial stopped
    // at day 19 reads as one still nine days from its target.
    return `${num(t.dayCounter)} day${
      t.dayCounter === 1 ? '' : 's'
    }${asOf}${nowPast}, of ${articleFor(targetDays)} ${num(targetDays)}-day window`
  }
  if (t.daysPastTarget > 0) {
    return `day ${num(t.dayCounter)}${asOf}${nowPast} &mdash; ${num(t.daysPastTarget)} day${
      t.daysPastTarget === 1 ? '' : 's'
    } past the ${num(targetDays)}-day window`
  }
  return `day ${num(t.dayCounter)} of ${num(targetDays)}${asOf}${nowPast}`
}

/**
 * WHY an off-diet row is here — ONE rule, two consumers (CUL-746).
 *
 * Appendix C's "Why it's here" column has stated the precedence since round 4:
 * DATED MEMBERSHIP OUTRANKS THE RUNG, because when both are true the date is the
 * reason the row is here and the rung is the misleading half. Page 1 never got it.
 * It printed the rung breakdown and appended the date as a trailing "also", so the
 * SAME seven feedings were counted twice under two reasons and the misleading one
 * led, in bold, on the page a vet actually reads:
 *
 *   "Of those 7: 7 were not recognised as trial food (no ingredient list captured,
 *    so nothing more can be said about them). 7 were also fed before that food was
 *    permitted."
 *
 * …four lines under a line naming that same food as the trial diet, and three pages
 * above an appendix that got it right. Cold read 16, on a hydrolysed elimination
 * trial started Apr 21 whose `diet_trial_foods` row records the primary diet as
 * allowed from Jun 1: page 1 told the vet 7 of 8 feedings missed the trial diet —
 * 88% non-compliance — when all seven WERE the prescribed food. Dr. Chen: "the truth
 * is the opposite: this is the best evidence on either page that the owner was
 * actually feeding the prescribed food." C6 makes that the one thing on this report
 * that judges a person, so an additive framing is not a copy nit here.
 *
 * The rule lives in one function rather than in two places that agree today: the
 * appendix's copy of it was already correct while page 1's was absent, which is what
 * a duplicated rule looks like from inside.
 */
type ExposureReason = 'fed_before_permitted' | 'derived_protein' | 'unrecognised'

function exposureReasonOf(row: { rung: string | null; permittedLaterFrom: string | null }): ExposureReason | null {
  // Truthy, not `!== null`, so this is exactly the test the Why column has always
  // applied — and so the `!` its caller keeps is sound rather than merely quiet.
  if (row.permittedLaterFrom) return 'fed_before_permitted'
  if (row.rung === 'derived_protein' || row.rung === 'unrecognised') return row.rung
  return null
}

/**
 * The off-diet rows, partitioned by `exposureReasonOf` (CUL-746).
 *
 * ONE CALLER TODAY — the page-1 sentence. The tile deliberately carries its count and
 * its span and no breakdown (see `trialExposureTile`), so this is not "computed once for
 * two surfaces" any more; that claim was true of a version that was reverted, and left
 * standing it is the sentence a future session would trust when re-adding a tile line.
 *
 * The tile and the prose disagreeing is this issue's own defect, one layer out: cold
 * read 17, run on the artifact where the SENTENCE had already been fixed, still took
 * "9 / 10 · Feedings not matched to the trial diet" off the tile and wrote down
 * "restart the trial, blame the owner" before reaching the line below it that
 * exonerates the owner — at a third of the type size. So both surfaces take the same
 * numbers from the same function, and an edit to one cannot silently leave the other
 * saying something else.
 *
 * The three counts always partition `offDiet` exactly — the number the tile and the
 * sentence both name — so neither can render a breakdown that fails to add up to its
 * own denominator.
 */
interface ExposureBreakdown {
  /** Rows whose reason is the DATE, not the rung. */
  earlyCount: number
  proteinCount: number
  unrecognisedCount: number
  /** The one permission date every moved row shares, else null — with several, naming
   *  any single one would date rows it does not belong to, and both surfaces already
   *  send the reader to appendix C, which carries a date per row. */
  permittedFrom: string | null
}

/**
 * Does a permission date on this report fall outside the evidence window's year?
 * Decided ONCE for every place such a date renders — the page-1 clause and appendix C's
 * Why column and Dates column — never per site (CUL-69).
 *
 * `fmtDay` prints "Mon D" with no year, which was safe here only by a construction this
 * field does not have: an `allowed_from` is bounded by the TRIAL, and on an un-ended
 * trial (B-422's steady state) that is unbounded forward while the report window can be
 * a hand-picked ten days years earlier. The adversarial pass ran it — a trial started
 * Nov 2025, window Nov 1–20 2025, a chew permitted from Mar 2026 — and page 1 printed
 * "(allowed from Mar 15)" beside "Nov 1 – Nov 20, 2025". A reader resolves a bare date
 * to the nearest year, i.e. March 2025, eight months BEFORE the feedings, which flatly
 * contradicts the clause it sits inside.
 *
 * Per band rather than per date, because CUL-69's second half is that a CONDITIONAL year
 * is worse than none when two dates share a sentence or a row: a bare date beside a
 * year-stamped one inherits that year. When this is false the output is byte-identical
 * to what shipped before.
 */
function permissionDatesNeedYear(t: NonNullable<ReportSnapshot['trial']>): boolean {
  const yearOfDay = (d: string | null): number | null => dayParts(d ?? '')?.y ?? null
  const windowYears = new Set(
    [yearOfDay(t.evidenceStartDate), yearOfDay(t.evidenceEndDate)].filter((y): y is number => y !== null),
  )

  // ── THE DECISION READS EVERY DATE IT GOVERNS (CUL-746 pass 4/5) ────────────
  //
  // It governs four renderings: the page-1 exposure clause, appendix C's Why and Dates
  // columns, the Allowed list, and the trial identity line INCLUDING its "as of" day
  // phrase. Deliberately NOT "every date on the page": the medication-overlap row and
  // the out-of-window crop clause hand-roll their own bare dates and are pre-existing
  // (CUL-763) — this comment says what the decision reaches, because the previous
  // version claimed the whole band and was false about its own row.
  //
  // The first cut scanned `exposures.items[].permittedLaterFrom` and applied the answer
  // to the Allowed list, which renders `permittedFoods[].allowedFrom/allowedUntil` — a
  // DIFFERENT population, coinciding only when a food was fed off-diet before its own
  // permission. So a band-level decision was being taken from a fraction of the band.
  // Executed twice, both toward exoneration: a chew permitted from Nov 15 but never fed
  // early printed a bare "(from Nov 15)" over a Jan 5 – Feb 20 2026 window; and a permit
  // withdrawn in Mar 2025 printed "(Dec 1–Mar 15)" on a 2026 window, reading as a
  // permission span CONTAINING the window, directly under the report's own instruction
  // that "feedings are scored against the list in force on the day".
  //
  // The two tests are not interchangeable and are applied where each is meaningful:
  //
  //   YEAR, to every rendered date. A date whose year is not the window's is ambiguous
  //   wherever it appears — including the trial's own start and end, which the band
  //   prints and which the first cut also missed (a stale trial rendered "Started
  //   Nov 15" for 2024 beside "day 463 as of Feb 20").
  //
  //   CONTAINMENT, to the PERMISSION dates only. Those are the ones a reader expects
  //   inside the window, so one far outside it flips on a nearest-year read — the
  //   same-year-far-future case the year test alone cannot see. It is deliberately NOT
  //   applied to `startedAt`: a trial starting before the window is the ordinary shape
  //   of every mid-trial report, and testing containment there would stamp a year on
  //   almost every report, which is the noise CUL-69 warns costs the stamp its signal.
  const renderedPermissionDates = [
    ...t.permittedFoods.flatMap((f) =>
      // Mirrors what the Allowed list actually prints: a closed span shows both ends, an
      // added-after-start row shows its opening, and a food allowed from the trial's own
      // start shows no date at all — so it cannot force a stamp nothing displays.
      f.allowedUntil ? [f.allowedFrom, f.allowedUntil] : f.addedAfterStart ? [f.allowedFrom] : [],
    ),
    ...t.exposures.items.map((x) => x.permittedLaterFrom),
  ]
  const bandDates = [t.startedAt, t.endedAt, ...renderedPermissionDates]

  const yearIsOutside = (d: string | null): boolean => {
    const y = yearOfDay(d)
    return y !== null && windowYears.size > 0 && !windowYears.has(y)
  }
  if (bandDates.some(yearIsOutside)) return true
  return renderedPermissionDates.some(
    (d) => !!d && !!dayParts(d) && (d > t.evidenceEndDate || d < t.evidenceStartDate),
  )
}

function exposureBreakdown(t: NonNullable<ReportSnapshot['trial']>): ExposureBreakdown {
  const { offDiet, byRung } = t.exposures
  // The items array is the adapter's second pass over the SAME predicate and the same
  // evidence range, and is what appendix C's rows are joined from — so page 1, the tile
  // and the appendix all partition the identical population.
  const early = t.exposures.items.filter(
    (x) =>
      exposureReasonOf({ rung: x.classification.rung, permittedLaterFrom: x.permittedLaterFrom }) ===
      'fed_before_permitted',
  )
  // Rows are MOVED out of their rung, never re-counted: `byRung` is the module's own
  // tally and sums to `offDiet` exactly (only rungs 2 and 3 ever set `offDiet`), so
  // debiting it cannot produce a breakdown that fails to add up. Each `Math.min` caps
  // the debit at the rung it is taking from, because a snapshot whose `items` disagreed
  // with its own `byRung` must still render a partition that sums — and a negative
  // count is the one thing worse than the additive framing this replaces.
  const movedProtein = Math.min(
    early.filter((x) => x.classification.rung === 'derived_protein').length,
    byRung.derived_protein,
  )
  const movedUnrecognised = Math.min(
    early.filter((x) => x.classification.rung === 'unrecognised').length,
    byRung.unrecognised,
  )
  const earlyCount = Math.min(movedProtein + movedUnrecognised, offDiet)
  // EACH CLAUSE TAKES WHAT IS LEFT. Identical to `byRung.x - moved.x` whenever the
  // snapshot is self-consistent; on one that is not, this is what stops the breakdown
  // over- or under-running its own denominator, which reads as rows nobody classified
  // — or, worse, as more breaches than the count admits.
  const proteinCount = Math.min(Math.max(0, byRung.derived_protein - movedProtein), offDiet - earlyCount)
  // THE DATE DESCRIBES ALL OF `early`, never a positional prefix — it is printed only
  // when every dated row shares it, so it is true of each one whether the caps credited
  // it or not.
  const dates = [...new Set(early.map((x) => x.permittedLaterFrom))]
  return {
    earlyCount,
    proteinCount,
    unrecognisedCount: offDiet - earlyCount - proteinCount,
    permittedFrom: dates.length === 1 && dates[0] ? dates[0] : null,
  }
}

/**
 * The §5.2 LOCKED exposure sentences. Positive form, describing the RECORD, with
 * their own feeding denominator — never welded to the coverage day ratio.
 *
 * Returns NOTHING rather than a hedge in the two states where an adherence
 * sentence would be a lie by construction:
 *   • the allowed set never arrived, so no feeding was checked against anything;
 *   • the trial diet was logged as refused (or the trial was stopped BECAUSE it
 *     was refused) — a diet that was not eaten cannot be read as one that was
 *     followed, and this is a RULE, not a copy preference.
 */
function exposureSentences(t: NonNullable<ReportSnapshot['trial']>, mealsAppendix: boolean): string[] {
  // THE REFUSAL SENTENCE IS COMPUTED FIRST AND BELONGS TO BOTH BRANCHES BELOW (B-530).
  //
  // It used to live inside branch 2 only, and branch 1 returned EARLY — so the state
  // where food identity fails silenced it there too. That is the compounding failure
  // B-530 is about: the very record that cannot resolve its own diet is the one whose
  // trial block then said only "no allowed-food list is recorded", with the fact that
  // the animal was not eating appearing nowhere in the block at all.
  //
  // `rangeRefusal` is the whole-range fact; `trialDietRefusal` is PR 5's now-fact. The
  // report wants the former — see the field's own note. The latter is still read,
  // because when both are set the recent one is the sharper clinical statement.
  const refused = t.rangeRefusal ?? t.trialDietRefusal
  const refusalBits: string[] = []
  if (refused) {
    // THE NOUN FOLLOWS THE POPULATION (B-530), exactly as it does on the card. Over
    // `meal_record` the app could not identify the trial diet, so "feedings of the trial
    // diet" would assert the identity the fallback exists because it could not establish —
    // and on a vet's artifact that is a fabricated attribution, not a rounding of the copy.
    const wide = refused.population === 'meal_record'
    refusalBits.push(
      `<b>${num(refused.refusedFeedings)} of ${num(refused.ratedFeedings)} rated ${
        wide ? 'meals' : 'feedings of the trial diet'
      } were left unfinished</b>, across ${num(refused.days)} day${refused.days === 1 ? '' : 's'}.${
        wide
          ? ' These feedings could not be matched to the trial&rsquo;s allowed list, so the food is not named here.'
          : ''
      }`,
    )
  }

  // 1. Nothing was checked against anything — but the animal's own record still speaks.
  if (t.allowedSetUnavailable) {
    return [
      ...refusalBits,
      `<b>No allowed-food list is recorded for this trial</b>, so no feeding on this report has been checked against it. The feedings themselves are in appendix&nbsp;C.`,
    ]
  }

  // 2. THE DIET WAS NOT EATEN. This precedes the exposure split, not just the
  //    affirmative: an adherence figure of ANY shape — "81 matched, 3 did not"
  //    included — reads a diet that went uneaten as one that was followed. §4.3
  //    routes a refusal to the intake-decline HEALTH lane and forbids rendering it
  //    as a compliance outcome. The exposures themselves are not suppressed; they
  //    are still itemised in appendix C, where they are a record rather than a score.
  if (refused || t.stoppedReason === 'refused') {
    const bits: string[] = [...refusalBits]
    // THE WEIGHT COMPANION MOVED OUT OF THIS BRANCH (B-530). It is now pushed by the
    // caller on every branch — coupling the single most decisive companion fact to
    // whether the refusal lane happened to fire meant an identity miss silenced both.
    bits.push(
      // NO POINTER TO APPENDIX C HERE. It is the OFF-DIET table, so a trial-diet
      // feeding can never appear in it by construction — the cross-reference could not
      // resolve on any report ever generated, and on this one it lands a vet on "No
      // feeding in this window is listed here." Round 5 counted four dangling pointers
      // on this page; this was the one that was unresolvable in principle rather than
      // by accident. Appendix E is named for what it actually holds — grouped intake
      // ratings, not one row per feeding (itemising it is B-486).
      //
      // And only where appendix E is printed (`mealsAppendix`): with no meals logged there is
      // none, and this pointer dangled on exactly the refusal-stopped trial (release QA).
      `A diet that was not eaten cannot be read as one that was followed, so no adherence figure is reported for this trial. <b>Refusal of food is a clinical finding in its own right</b>${
        mealsAppendix ? ' &mdash; the intake ratings behind it are summarised in appendix&nbsp;E' : ''
      }.`,
    )
    return bits
  }

  // 3. The §5.2 LOCKED split sentence, with the rung breakdown that makes each flag
  //    interrogable (§6.3) rather than an unfalsifiable accusation.
  const { totalFeedings, offDiet, byRung } = t.exposures
  // “IN TOTAL” IS A CLAIM ABOUT THE TRIAL, and this count is over the range
  // (B-600). On a report scoped to a recheck the two differ by most of the trial:
  // twenty-three feedings read as the whole record of a twelve-week elimination
  // when they are eleven days of it. The count itself is right either way — only
  // the noun that says what it is a total OF has to move.
  // …AND THE RANGE IT NAMES IS THE EVIDENCE RANGE, NOT THE REPORT WINDOW. The count is
  // over `exposureRange`, which equals the window only when the trial neither started
  // after it opened nor ended before it closed — and the second of those is the shape
  // `selectReportTrial` exists for (the report an owner sends the day after completing
  // a trial). Executed: a trial that ended Jun 12 inside a window running to Jul 2
  // rendered "42 feedings in this report's window — all 42 matched" while §4 of the
  // same page listed 82 meals across two foods, 40 of them chicken after the trial
  // closed. An affirmative all-clear whose stated scope the document itself falsifies.
  // Naming the dates costs a repetition and cannot be read wrong.
  //
  // Untruncated, "in total" is TRUE and stays: `trialDaysOutsideRange === {0,0}` means
  // the evidence range spans the whole elapsed trial, so the total is the trial's.
  // ── AND ON ALL FOUR RETURN PATHS, NOT THE ONE I HAPPENED TO EDIT ────────────
  //
  // Cold read round 10 found the first cut applied to `feedingScope` alone, so the
  // WITHHELD-CLAIM path — the one a free-fed completed trial takes — still rendered
  // *"98 feedings are logged in this window"* over feedings spanning May 8 – Jun 25
  // of a window running to Jul 2. "This window" is the document's reserved idiom for
  // the REPORT window ("None logged in this window"), so borrowing it for a narrower
  // span reads as the record being more complete and more current than it is.
  //
  // This is the failure the B-529 wrap named and the B-532 session hit again: fixing
  // a composition in one place and leaving an equivalent one live in another. Both
  // phrasings now derive from one pair of values.
  const feedingRange = h(fmtRange(t.evidenceStartDate, t.evidenceEndDate))
  const feedingsAreLogged = `feedings are counted over ${feedingRange}.`
  // "COUNTED OVER", NOT "LOGGED": round 10 found "23 feedings logged Jun 2 – Jul 2"
  // reads as the span the feedings OCCURRED over, which was narrower — a misread
  // toward the record being more evenly spread than it is. The phrase names a scope
  // and has to sound like one.
  //
  // AND UNCONDITIONALLY, NOT BEHIND `trialDaysOutsideRange`. That gate measures how
  // much of the TRIAL the scope cuts, and this sentence is read in the frame of the
  // WINDOW — which the gate says nothing about. Executed: a trial ending Jun 12 inside
  // a window running to Jul 2 scores {0,0} and printed the bolded, undated "53
  // feedings in total — all 53 matched the trial diet or a permitted food" over a page
  // whose own appendix E listed 40 chicken feedings fed Jun 13 – Jul 2. "In total" was
  // TRUE of the trial and false in the frame it was read in. An affirmative that always
  // states its own dates cannot be carried past them and needs no predicate.
  const feedingScope = `feedings counted over ${feedingRange}`
  if (offDiet > 0) {
    // ── PRECEDENCE, NOT ADDITION (CUL-746) — see `exposureBreakdown` ───────────
    //
    // Round 5 put the dated-membership fact on this page as a trailing "also",
    // which fixed the cross-check (4 against 3) and left the misleading half
    // leading. Round 16 executed the cost on the report that shape was built for:
    // seven feedings of the PRESCRIBED diet read as "not recognised as trial food",
    // then "7 were also fed before that food was permitted" — the same seven rows,
    // twice, with the sentence a vet scans first being the false one. A row now gets
    // exactly ONE reason, the same one appendix C and the tile give it.
    // ── AND THE CLAUSE SAYS ONLY WHAT THE RECORD HOLDS (CUL-746, pass 3) ───────
    //
    // Two rounds tried to make this sentence NAME the food ("feedings of the trial
    // diet itself") and then CHARACTERISE it ("a gap in the record, not a departure
    // from the diet"). Three falsification passes broke every version: a mid-trial
    // primary-diet switch made the noun false (on those days the trial diet was the
    // OTHER food, and the same page tallied this one's protein as one the trial diet
    // does not contain); an explicitly withdrawn earlier diet made the register false;
    // a mixed set made page 1 and appendix C disagree about which of the two applied.
    // Ten of the twelve findings across passes 2 and 3 were in this material.
    //
    // The reason is not that the attempts were sloppy — it is that the record does not
    // hold the fact they assert. `diet_trial_foods.allowed_from` says when a row was
    // ENTERED; nothing distinguishes "the app's record started late" from "the vet
    // changed the diet" or "the vet withdrew it". So the clause states the one thing
    // that is true in every shape, in the SAME words appendix C uses, and the question
    // of what those feedings mean goes to CUL-758 as a Dr. Chen ruling.
    const { earlyCount, proteinCount, unrecognisedCount, permittedFrom } = exposureBreakdown(t)
    const parts: string[] = []
    if (earlyCount > 0) {
      const dateBit = permittedFrom
        ? ` (allowed from ${h(permissionDatesNeedYear(t) ? fmtDayYear(permittedFrom) : fmtDay(permittedFrom))})`
        : ''
      parts.push(
        `${num(earlyCount)} ${earlyCount === 1 ? 'was' : 'were'} fed before that food was permitted${dateBit}`,
      )
    }
    if (proteinCount > 0) {
      parts.push(`${num(proteinCount)} carried a protein the trial diet does not`)
    }
    if (unrecognisedCount > 0) {
      // Rung 3 is the MODAL case on a real library, not the edge case, and must
      // never render as a contaminant assertion.
      parts.push(
        `${num(unrecognisedCount)} ${
          unrecognisedCount === 1 ? 'was' : 'were'
        } not recognised as trial food (no ingredient list captured, so nothing more can be said about ${
          unrecognisedCount === 1 ? 'it' : 'them'
        })`,
      )
    }
    if (t.belowCoverageFloor) {
      // CUL-747: no "N matched, K did not" below the coverage floor; that pair is a rate. The count
      // stands with its coverage, and the breakdown of those K is unchanged.
      return [
        `<b>${num(offDiet)} feeding${offDiet === 1 ? '' : 's'} counted over ${feedingRange} did not match the trial diet</b>, on ${belowFloorCoverageText(
          t,
        )}. Of those ${num(offDiet)}: ${parts.join('; ')}. Dates in appendix&nbsp;C. <b>This is a floor, not a total.</b>`,
      ]
    }
    return [
      `<b>${num(totalFeedings)} ${feedingScope} &mdash; ${num(totalFeedings - offDiet)} matched, ${num(
        offDiet,
      )} did not.</b> Of those ${num(offDiet)}: ${parts.join('; ')}. Dates in appendix&nbsp;C. <b>This is a floor, not a total.</b>`,
    ]
  }

  // 4. Zero exposures, and the question is whether that may be SAID.
  if (t.mayStateRecordClean) {
    return [
      `<b>${num(totalFeedings)} ${feedingScope} &mdash; all ${num(
        totalFeedings,
      )} matched the trial diet or a permitted food.</b> This describes the record, and is a floor rather than a total.`,
    ]
  }
  if (t.belowCoverageFloor) {
    // §5.2 is TWO-SIDED, and this is the side that is easy to forget. Below the
    // floor Culprit may neither claim a clean trial NOR raise an absence-based
    // alarm: more days are missing than present, so the modal day in the window has
    // no data at all.
    return [
      `${num(totalFeedings)} ${feedingsAreLogged.replace(/\.$/, '')}, and none of them was matched to a food outside the trial diet or the allowed list. <b>The record is too sparse to read that as a clean elimination</b> &mdash; see below.`,
    ]
  }
  // The module computed a reason the affirmative sentence is false. The card stays
  // quiet here; the REPORT names the blocker, because a vet reading a missing line
  // needs to know it was withheld rather than assume it was clean.
  //
  // AND IT NAMES THE BLOCKER RATHER THAN POINTING AT A ROW THAT MAY NOT EXIST (B-599).
  // This sentence used to end "see 'Also during the trial' below" unconditionally, and
  // that row renders only for an OFF-LIST bowl, an oral-route dose or an unnamed
  // feeding. Two of the reasons the claim is withheld emit no row at all — a free-fed
  // bowl holding the TRIAL DIET (`intakeNotDirectlyObserved` withholds; there is no
  // off-list exposure to list) and a below-`MIN_INTERPRETABLE_DAYS` record — so the
  // phrase occurred exactly once in the document, pointing at nothing. Round 5 treated
  // a page-1 pointer to a missing section as blocking, and it is the right call: a
  // reader who cannot find the referenced row concludes they misread the withholding,
  // not that the report is wrong.
  return [`${num(totalFeedings)} ${feedingsAreLogged} ${withheldClaimReason(t)}`]
}

/**
 * WHY no clean-elimination statement is made — one sentence, always resolvable.
 *
 * Ordered by what the reader can act on, and every branch either names the fact itself
 * or points at a row this same page is guaranteed to render:
 *   1. the "Also during the trial" row exists → point at it (its contents ARE the reason);
 *   2. an unobserved bowl of an on-list food → say so; nothing else on the page will;
 *   3. a dark antigen arm → the "Antigen check paused" row above is guaranteed by the
 *      same flag, so the pointer cannot dangle;
 *   4. anything else (today: a record below the interpretable-days floor) → state the
 *      shape of the gap without inventing a cause.
 */
function withheldClaimReason(t: NonNullable<ReportSnapshot['trial']>): string {
  const alsoRowRenders =
    t.oralRoute.length > 0 || t.arrangementExposures.length > 0 || t.exposures.unclassifiable > 0
  if (alsoRowRenders) {
    return `No clean-elimination statement is made for them &mdash; see &ldquo;Also ${trialCountScope(
      t,
    )}&rdquo; below for what the feeding count cannot cover.`
  }
  if (t.intakeNotDirectlyObserved) {
    // The tightly-controlled feline trial the free-fed state exists for: the bowl holds
    // the trial diet, so nothing is off-list — and BOTH intake lanes are structurally
    // blind, because a topped-up bowl produces no rated feedings at all. Unobservable is
    // not clean, and this is the only line on the page that says why.
    return 'Food was continuously available in a bowl during the trial, so what was eaten from it is not directly observed and the feeding count cannot describe it. <b>No clean-elimination statement is made for this record.</b>'
  }
  if (t.antigenArmDark) {
    return 'No clean-elimination statement is made for them &mdash; see &ldquo;Antigen check paused&rdquo; above.'
  }
  return 'No clean-elimination statement is made for them: the record does not yet cover enough of the trial to read one either way.'
}

/** §7's first element. Descriptive throughout; the ONE additive judgement is the
 *  GI-trial antibacterial note, and it is presence-only. */
/**
 * The two halves, by their own dates, and the middle day an odd span leaves in neither
 * (CUL-2443). "16 of 17 in the first half … 17 of 17 in the second" on a 35-day range did not
 * reconcile with "34 of 35 days" two rows up, because the middle day went unsaid. Its logged
 * state is derived only when the coverage count spans the same range; otherwise only its date is
 * named, never a guess.
 */
function halvesLine(
  t: NonNullable<ReportSnapshot['trial']>,
  m: { firstHalf: { daysLogged: number; days: number }; lastHalf: { daysLogged: number; days: number } },
  rangeDays: number,
): string {
  // The range stays named in the sentence (B-600: the halves are the RANGE's, not the trial's).
  const halves = `${num(m.firstHalf.daysLogged)} of ${num(m.firstHalf.days)} in the first half of ${h(
    fmtRange(t.evidenceStartDate, t.evidenceEndDate),
  )}, ${num(m.lastHalf.daysLogged)} of ${num(m.lastHalf.days)} in the second`
  const middleDays = rangeDays - m.firstHalf.days - m.lastHalf.days
  if (middleDays !== 1) return `${halves}.`
  const middle = shiftDayKey(t.evidenceStartDate, m.firstHalf.days)
  if (!middle) return `${halves}.`
  const cov = t.coverage
  const middleLogged =
    cov && cov.daysElapsed === rangeDays ? cov.daysLogged - m.firstHalf.daysLogged - m.lastHalf.daysLogged : null
  // Only the positive state is derivable: coverage leaves treat-only days out while the halves
  // count them, so a difference of 0 can hide a meal on the middle day (adversarial pass 1).
  const known = middleLogged === 1
  const state = known ? ' and had a meal logged' : ''
  const total = known ? ` (${num(cov!.daysLogged)} of ${num(rangeDays)} in all)` : ''
  return `${halves}; the middle day, ${h(fmtDay(middle))}, is in neither half${state}${total}.`
}

/** The oral-route disclosure (C3), each trigger in its own words (CUL-2443). */
function oralRouteSentence(
  oral: NonNullable<ReportSnapshot['trial']>['oralRoute'],
  pet: string,
  drugs: readonly string[],
  tz: string | null,
): string {
  const chew = oral.filter((o) => o.trigger === 'chewable').length
  // CUL-2525 (cold read): a dose logged in food with NO food recorded is said as exactly that, and
  // dated. "Off the allowed list or not identified" left a chicken treat dosed after the trial open
  // as its vehicle; the record says no food, so the page says no food.
  const noFood = oral.filter((o) => o.trigger === 'food_vehicle' && o.noFoodRecorded)
  const offList = oral.length - chew - noFood.length
  const doses = (n: number): string => `${num(n)} dose${n === 1 ? '' : 's'}`
  const was = (n: number): string => (n === 1 ? 'was' : 'were')
  const noFoodDays = [...new Set(noFood.map((o) => localDayKeyOf(o.occurredAt, tz)))].sort()
  const noFoodWhen =
    noFoodDays.length <= 3 ? noFoodDays.map((d) => h(fmtDay(d))).join(', ') : h(fmtSpanFromTo(noFoodDays[0], noFoodDays[noFoodDays.length - 1]))
  const parts: Array<{ n: number; text: string }> = [
    ...(chew > 0 ? [{ n: chew, text: `${chew === 1 ? 'was a chewable, which carries' : 'were chewables, which carry'} a flavour` }] : []),
    ...(offList > 0 ? [{ n: offList, text: `${was(offList)} logged as given inside a food off the allowed list or not identified` }] : []),
    ...(noFood.length > 0
      ? [{ n: noFood.length, text: `${was(noFood.length)} logged as given in food with no food recorded (${noFoodWhen})` }]
      : []),
  ]
  const how = parts.length === 1 ? parts[0].text : parts.map((p) => `${doses(p.n)} ${p.text}`).join(', and ')
  const lead = parts.length > 1 ? `<b>${doses(oral.length)} by mouth</b> reached ${pet}: ${how}` : `<b>${doses(oral.length)} by mouth</b> ${how}`
  return `${lead} (${drugs.map((d) => h(d)).join(', ')}). <b>The protein ${
    oral.length === 1 ? 'it' : 'they'
  } carried is not recorded anywhere</b>, so ${
    oral.length === 1 ? 'this exposure is' : 'these exposures are'
  } not in the antigen tally above and that tally does not describe ${oral.length === 1 ? 'it' : 'them'}.`
}

/**
 * The route of the record an overlap row was built from, or null (ADVERSARIAL PASS 1, B1, QUIET).
 * Read off the row's OWN record, never pooled by name: a route-less oral steroid beside a same-name
 * eye-drop item printed "in the eye" and discounted a systemic steroid. A regimen row is the regimen
 * of its name starting on its start day; an ad-hoc row (re-dated or not) is the one unlinked group of
 * its name. More than one candidate, or none, or no route on it: nothing is printed.
 */
function routeOfOverlap(snap: ReportSnapshot, m: TrialMedicationOverlap): string | null {
  const start = m.startedAt?.slice(0, 10) ?? null
  const groups = snap.unlinkedMedications.filter((u) => u.drugName === m.drugName)
  const regimens = snap.medications.filter((r) => r.drugName === m.drugName && r.startedAt !== null && r.startedAt.slice(0, 10) === start)
  if (m.recordStart || m.adHocDoses) return groups.length === 1 ? groups[0].route?.trim().toLowerCase() || null : null
  const adHocHere = groups.filter((u) => u.firstDate === start)
  const hits = [...regimens.map((r) => r.route), ...adHocHere.map((u) => u.route)]
  return hits.length === 1 ? hits[0]?.trim().toLowerCase() || null : null
}

/** CUL-1919 — "ended Jul 24, 2 days before the trial". The real dates, never a clipped overlap:
 *  the course did not overlap the trial on the calendar, and saying when it stopped is the fact. */
function tailEndedBit(m: TrialMaskingTail): string {
  return `ended ${h(fmtDay(m.endedOn))}, ${num(m.daysBeforeTrial)} day${m.daysBeforeTrial === 1 ? '' : 's'} before the trial`
}

/** The rule, stated as the report's rule and not as a property of the drug (adversarial pass 1):
 *  famotidine does not act for six weeks, but the Signal counts every drug that can hide a sign
 *  that long (`MASK_TAIL_DAYS`, sized for a depot steroid), and the report says the same thing. */
function tailRuleBit(m: TrialMaskingTail): string {
  const weeks = `${num(MASK_TAIL_DAYS / 7)} weeks`
  return m.unresolved
    ? `this report cannot tell what it is, so it counts it as a drug that may hide signs for up to ${weeks} after the last dose`
    : `this report counts a drug that can hide signs as possibly acting for up to ${weeks} after the last dose`
}

/** CUL-1919 adversarial pass 2 (QUIET): a short medication pull keeps the NEWEST rows (CUL-975), so
 *  the course that ended before the trial is the first one lost, and the row read clean. */
function medicationPullShort(snap: ReportSnapshot): boolean {
  const short = snap.incompletePulls ?? []
  return short.includes('medication_administrations') || short.includes('medications')
}

/** One drug name, as the overlap lines print it. */
function tailName(m: TrialMaskingTail): string {
  return `${h(m.drugName)}${m.isSupplement ? ' (entered as a supplement)' : ''}`
}

/** The trial block's row for a course that ended before the trial inside its masking tail. */
function maskingTailRow(m: TrialMaskingTail): string {
  const span = m.startedAt ? `${h(fmtDay(m.startedAt))}&ndash;${h(fmtDay(m.endedOn))} &middot; ` : ''
  return `${tailName(m)} &middot; ${span}<b>${tailEndedBit(m)}</b>; ${tailRuleBit(m)}, so its effect may reach into the trial.`
}

function medicationOverlapLine(t: NonNullable<ReportSnapshot['trial']>, snap: ReportSnapshot): string {
  // CUL-1919 (QUIET): a steroid stopped two days before Day 1 overlaps nothing on the calendar, so
  // this row read "No medication … overlapping" over the confound a vet most needs named.
  const tails = (t.maskingTailOverlap ?? []).map(maskingTailRow)
  // CUL-2480 instance 4: a drug whose doses on record cross the trial, with no overlap row, is never
  // left under "No medication or supplement is recorded as overlapping".
  const recordOnly = (t.recordOnlyOverlap ?? []).map((r) => {
    const route = r.route ? ` &middot; ${h(routeLabel(r.route))}` : ''
    return `${h(r.drugName)}${r.isSupplement ? ' (entered as a supplement)' : ''}${route} &middot; ad-hoc doses on record ${h(
      fmtDayYear(r.firstDoseDay),
    )}&ndash;${h(fmtDayYear(r.lastDoseDay))}${
      r.atHistoryFloor ? ' (the first is the earliest day this report reads)' : ''
    }, a span that crosses the trial; ${num(r.dosesOnRecord)} dose${
      r.dosesOnRecord === 1 ? '' : 's'
    } on record in all, and this report does not count which fell in the trial.${
      r.antibacterialInGiTrial
        ? ' <b>An antibacterial on record across a GI trial:</b> a steroid&rsquo;s effect withdraws when it stops, a course&rsquo;s effect on the microbiome does not.'
        : ''
    }`
  })
  if (t.medicationOverlap.length === 0 && recordOnly.length === 0 && tails.length > 0) {
    return `${tails.join(' ')} <span class="qual">Dates are the course as recorded. It bears directly on reading the symptom trend; see &ldquo;Interpreting this record&rdquo; below.</span>`
  }
  if (t.medicationOverlap.length === 0 && recordOnly.length > 0) {
    return `${[...recordOnly, ...tails].join(' ')} <span class="qual">No regimen is recorded for ${
      recordOnly.length === 1 ? 'it' : 'them'
    }, so ${recordOnly.length === 1 ? 'its' : 'their'} span is the first and last logged dose, not a continuous course. It bears directly on reading the symptom trend; see &ldquo;Interpreting this record&rdquo; below.</span>`
  }
  if (t.medicationOverlap.length === 0) {
    // NOT "no medications were given" — the report knows only what was logged, and
    // an absence claim here would be the same reassurance-on-absence G2 deletes one
    // line up. This states the record.
    // AN ABSENCE IS ONLY EVER ASSERTED OVER WHAT WAS EXAMINED (adversarial pass 5, and
    // a hole in the rule as first written — see `trialCountScope`). `medicationOverlap`
    // is bounded at the evidence end, so on a report whose window closed before the
    // trial did this sentence claimed the whole trial over a fraction of it: executed
    // with a prednisolone course in the excluded tail, the document was byte-identical
    // to one with no medication, and §7.2 kept its affirmative because the drug caveat
    // never fired.
    if (medicationPullShort(snap)) {
      return 'The medication record could not be read in full, so a course before or during the trial may be missing from this row &mdash; not checked with the owner.'
    }
    const scope = trialCountScope(t)
    return `No medication or supplement is recorded as overlapping ${
      scope === 'during the trial' ? 'the trial window' : scope.replace(/^in /, '')
    } &mdash; not checked with the owner.`
  }
  const rows = t.medicationOverlap.map((m) => {
    // SAY WHEN THE DRUG STARTED, NOT ONLY WHEN THE OVERLAP DID. `fromDate` is
    // `max(drug start, range start)` — a correct OVERLAP, rendered as if it were the
    // course. Cold-read round 4: page 1 read "Apoquel · May 21–Jul 2 · 43 d" while
    // appendix D and the concurrent-changes line both said "since Apr 30", and May 21
    // is merely the first logged day. That difference is clinically decisive — an
    // antipruritic that predates the trial by three weeks cannot explain a change at
    // trial start, and one beginning three days in can explain all of it. Rendering
    // the clipped date silently picked the confounded reading.
    const startedBefore =
      m.startedAt !== null && m.startedAt.slice(0, 10) < m.fromDate ? m.startedAt.slice(0, 10) : null
    const rec = m.recordStart
    const span = rec
      ? `${recordSinceBit(rec)}, overlapping ${h(fmtDay(m.fromDate))}&ndash;${h(fmtDay(m.toDate))}`
      : startedBefore
      ? `since ${h(fmtDay(startedBefore))}, overlapping ${h(fmtDay(m.fromDate))}&ndash;${h(fmtDay(m.toDate))}`
      : `${h(fmtDay(m.fromDate))}&ndash;${h(fmtDay(m.toDate))}`
    // CUL-2440: an ad-hoc drug has no course to be "still running"; its last logged dose is the
    // fact, and when it falls after the trial ended the sentence says so.
    // ADVERSARIAL PASS 2 (QUIET): only when the last dose falls AFTER the trial does that louder
    // fact replace "still running"; otherwise the row keeps the builder's own warnings.
    const still = rec && m.endedAt && m.endedAt.slice(0, 10) > m.toDate
      ? ` (<b>last dose logged ${h(fmtDay(m.endedAt.slice(0, 10)))}, after the trial ended</b>)`
      : m.activeAtWindowEnd
      ? ' <b>still running at the end of this window</b>'
      : m.overlapsLast7Days
        ? ' (ran into the last 7 days)'
        : ''
    const abx = m.antibacterialInGiTrial
      ? ' <b>An antibacterial course overlaps a GI trial:</b> a steroid&rsquo;s effect withdraws when it stops, a course&rsquo;s effect on the microbiome does not.'
      : ''
    // An ad-hoc drug re-dated from the record (CUL-2440) is not a continuous course: say what
    // the span is made of, so the louder date is not read as a prescription.
    const adHoc = rec
      ? ' Ad-hoc doses, no regimen recorded: the span runs from the first logged dose, not a continuous course.'
      : ''
    // From #1428's cold read: the route, so a topical otic product does not sit beside an oral
    // steroid as an equal GI confounder; and an ad-hoc row's length is its doses, never "87 d",
    // which reads as continuous cover.
    const route = routeOfOverlap(snap, m)
    const routeBit = route ? ` &middot; ${h(routeLabel(route))}` : ''
    // CUL-2529 (final cold read): what the course was for, from the same regimen the headline reads,
    // so the first sheet's "for ear infection" has a row to trace to (appendix B lists indications of
    // courses inside the window only, and this course can sit before it).
    const ownCourse =
      !m.recordStart && !m.adHocDoses && m.startedAt !== null
        ? snap.medications.find((r) => r.drugName === m.drugName && r.startedAt.slice(0, 10) === m.startedAt!.slice(0, 10))
        : undefined
    const forBit = ownCourse?.indication?.trim() ? ` &middot; for ${h(ownCourse.indication.trim().toLowerCase())}` : ''
    const length = m.adHocDoses
      ? `ad-hoc, dosed on ${num(m.adHocDoses.inTrialInWindowDays)} of the trial days this report covers; ${num(
          m.adHocDoses.onRecord,
        )} dose${m.adHocDoses.onRecord === 1 ? '' : 's'} on record in all`
      : `${num(m.daysOverlapping)}&nbsp;d`
    // CUL-2509 instance 3 (QUIET): the earlier trial days this report leaves out. Cetirizine read
    // "dosed on 4 of the trial days this report covers" over 52 earlier trial days holding 21 coughs,
    // and its dosing there was counted nowhere. Days dosed, never doses (B2).
    const before = snap.trial?.trialDaysOutsideRange.before ?? 0
    // Adversarial pass 2 (QUIET): a count the builder could not take (null, not a stored copy's absent
    // field) is said, never left out.
    const earlier =
      before <= 0
        ? ''
        : typeof m.adHocEarlierTrialDoseDays === 'number'
          ? `; dosed on <b>${m.adHocEarlierTrialDoseDaysIsFloor ? 'at least ' : ''}${num(m.adHocEarlierTrialDoseDays)} of the ${num(before)} earlier trial days</b> this report leaves out`
          : m.adHocEarlierTrialDoseDays === null
            ? `; its dosing in the ${num(before)} earlier trial days this report leaves out <b>could not be counted</b>`
            : ''
    return `${h(m.drugName)}${m.isSupplement ? ' (entered as a supplement)' : ''}${routeBit}${forBit} &middot; ${span} &middot; ${length}${earlier}${still}.${adHoc}${abx}`
  })
  // EXPLICITLY NOT JUDGED, and the sentence saying so is not optional: antipruritics
  // are permitted throughout a trial and a 2–3 week prednisolone course is a
  // documented protocol, so an app that framed these as compliance violations would
  // be scolding an owner for following their vet. What they ARE is the reason a derm
  // trial is unreadable without them — a steroid course and a successful elimination
  // produce the identical improving curve.
  // SAY WHICH KIND OF PROBLEM IT IS NOT. "Not a problem with the trial" was doing two
  // jobs and only one of them was true: these are not a COMPLIANCE problem — flagging them
  // would scold an owner for following their vet — but they are very much a problem for
  // READING the result, which is what §7.2 says two lines below. The cold read caught the
  // downplaying clause sitting as the weaker of two adjacent statements, and the assertive
  // one should be the caveat.
  // CUL-2478 (PM ruling (a), 2026-11-03): NO CLAIM ABOUT WHAT IS ROUTINE. "Routinely prescribed
  // alongside a trial" is false for a glucocorticoid on a GI trial and for an OTC antihistamine
  // the record says no one prescribed, and it softened the biggest confounder on the page.
  // NAME THE SOURCE OF THE SPAN. These dates come from the regimen the owner recorded,
  // not from logged doses — a course can read "still running" with zero doses logged
  // against it, in a document whose own appendix D closes with "Nothing is counted that
  // the owner did not log." Round 4 read that as duration inferred from two ad-hoc
  // doses. It is not inferred, but nothing on the page said so, and the fix is to cite
  // where it comes from and where the per-regimen adherence lives.
  return `${[...rows, ...recordOnly, ...tails].join(' ')} <span class="qual">Spans are the courses as recorded, not evidence of administration &mdash; per-regimen adherence is in appendix&nbsp;D. It bears directly on reading the symptom trend; see &ldquo;Interpreting this record&rdquo; below.</span>`
}

function indicationLabel(indication: 'skin' | 'gi' | 'other'): string {
  switch (indication) {
    case 'skin':
      return 'skin signs'
    case 'gi':
      return 'gastrointestinal signs'
    default:
      return 'other'
  }
}

function roleLabel(role: string): string {
  switch (role) {
    case 'primary_diet':
      return 'trial diet'
    case 'permitted_treat':
      return 'permitted treat'
    case 'supplement':
      return 'permitted supplement'
    default:
      return 'permitted'
  }
}

/** The stored tokens. An unrecognised value renders verbatim rather than
 *  vanishing — a future reason must never become a silent blank on a clinical page.
 *
 *  ALL SIX of §4.3's reasons are mapped. The three PR 6 added (`cost`, `too_hard`,
 *  `symptoms_resolved`) initially reached this page through the fallback, so a vet
 *  read "Stopped: too_hard." — the fallback doing its job on tokens that were not
 *  unknown at all. This map and the owner-facing one in `lib/dietTrialCard.ts` are
 *  siblings: a new reason means touching both.
 *
 *  Each line is written for a clinician deciding what to prescribe next, which is
 *  the entire justification for capturing the reason — "stopped at day 19, would
 *  not eat it" and "stopped, cost" lead to different prescriptions. */
function stoppedReasonLine(
  petName: string,
  reason: string,
  t: NonNullable<ReportSnapshot['trial']>,
): string {
  switch (reason) {
    case 'refused':
      return `Stopped because ${petName} would not eat it.`
    case 'vet_advised':
      return 'Stopped on veterinary advice to change diets.'
    case 'cost':
      return 'Stopped on cost grounds.'
    case 'too_hard':
      // AGENTLESS, deliberately. "the owner could not maintain exclusive feeding"
      // names the owner as the cause and states it as an inability — and this page
      // is shown to the OWNER in-app under the HTML-first ruling, so §6.9 (Culprit
      // never scores the owner) binds here exactly as it does on the card. The vet
      // needs the fact; the agent is optional. The card's sibling line already got
      // this right, which is how the divergence was spotted.
      return 'Stopped — exclusive feeding could not be maintained in the household.'
    // Clinically load-bearing, and the one reason a vet may want to act on
    // directly: an owner who stopped BECAUSE things improved has stopped a diet
    // that may be working, and on a GI indication that is short of the ACVIM
    // continuation window. Stated as the owner's reason, never as a finding.
    case 'symptoms_resolved':
      return 'Stopped because the owner reported the symptoms had resolved.'
    case 'completed': {
      // "RAN ITS COURSE" IS A CLAIM ABOUT LENGTH, AND NOTHING CHECKED IT (B-532).
      // `completed` is a stored token meaning the owner tapped the completion
      // milestone — §4.3's milestone needs that tap and nothing auto-completes a
      // trial — so it says WHEN the owner ended it, never that the target was
      // reached. The cold read caught this sentence in bold over 49 of 56 days,
      // two inches under a `trialDayPhrase` that had already printed "49 days, of a
      // 56-day window": one line said short, the emphasised one said finished, and
      // the emphasised one is what a 60-second scan takes.
      //
      // A short trial is not a footnote on either indication. On skin, 56 days IS
      // the >90% band and stopping at 49 lands under it; on GI, ACVIM says continue
      // ≥12 weeks, so "ran its course" over a truncated trial reads as permission to
      // stop a diet the guideline says to keep. Stated as arithmetic about the
      // record, never as a judgement of the owner (§6.9).
      //
      // ⚠️ AND IT MEASURES THE TRIAL, NOT THE VIEW (B-600, round 10). This compared
      // `dayCounter` — evidence-bounded — against the target, so a report windowed to
      // the past accused an owner of stopping early on a trial they completed exactly
      // on target: a 56-day trial run to the day, viewed through a window that closed
      // eleven days before it did, printed *"Marked complete at day 45 — 11 days short
      // of the 56-day window"* in bold. The stale-counter class again, this time
      // inverting a B-532 sentence into a false accusation, and §6.9 forbids scoring
      // the owner even when the arithmetic is right.
      const short = t.targetDurationDays - t.trialDaysElapsed
      if (short > 0) {
        return `Marked complete at day ${t.trialDaysElapsed} — ${short} day${
          short === 1 ? '' : 's'
        } short of the ${t.targetDurationDays}-day window.`
      }
      return 'Ran its course — the full window was completed.'
    }
    case 'other':
      return 'Stopped early.'
    default:
      return `Stopped: ${reason}.`
  }
}

function outcomeLabel(outcome: 'improved' | 'no_change' | 'worse' | 'unsure'): string {
  switch (outcome) {
    case 'improved':
      return 'better'
    case 'no_change':
      return 'about the same'
    case 'worse':
      return 'worse'
    default:
      return 'hard to say'
  }
}

/**
 * CUL-2026 cold read — the band's Weight flag compares across the lane's year, while the block and
 * the tile read only this window's weigh-ins. Side by side, an in-window "11.7 → 11.6 kg" or a
 * "-0.1 kg" tile read as a stable weight beside a 1.5 kg loss. When the flag fired, both say what
 * they cover and point at it, so the calmer local number is never the page's weight story.
 */
function weightFlagOf(snap: ReportSnapshot): Extract<SafetyFlag, { kind: 'weight_loss' }> | null {
  const f = snap.safetyFlags.find((x) => x.kind === 'weight_loss')
  return f && f.kind === 'weight_loss' ? f : null
}

function weightFlagNote(snap: ReportSnapshot): string {
  const f = weightFlagOf(snap)
  if (!f) return ''
  const t = snap.weight.trend
  const plotted = t !== null && t.earliestDate !== null && t.latestDate !== null &&
    f.highBefore.day >= t.earliestDate && f.highBefore.day <= t.latestDate
  return ` <b>See the Weight flag above:</b> it compares ${
    weightSinceFlag(f, snap) ? `the reading on ${fmtDayYear(f.latest.day)}` : 'the latest reading'
  } with the highest in the last ${num(
    f.windowDays,
  )} days (${weightReadingText(f.highBefore.kg)} on ${fmtDayYear(f.highBefore.day)})${plotted ? '.' : ', which this block does not plot.'}`
}

/** A weight-flag kilogram: the column's 2 dp (NUMERIC(5,2)), so two readings that differ never print alike. */
function weightKgText(kg: number): string {
  return num(kg.toFixed(2))
}

/**
 * EVERY weight reading on the report prints through this (ruling W, spec §5.8, CUL-2326): kg first
 * at the stored 2 dp, lb at 0.1 beside it (what the owner read on Home). No template calls
 * `toFixed(1)` on a kilogram: at 1 dp a 1.95 → 1.86 kg cat printed "1.9 → 1.9" (BRK-11).
 */
function weightReadingText(kg: number): string {
  return `${weightKgText(kg)}&nbsp;kg (${num(kgToLbsNum(kg).toFixed(1))}&nbsp;lb)`
}

const WEIGHT_WHERE: Record<WeightChangeEnd['source'], string> = { clinic: 'at the vet', home_scale: 'on a home scale' }

/** The weight lane's shipped caveat, printed ONLY in the story's `within_noise` state (WG-6, lane §5.4). */
const WEIGHT_NOISE_CAVEAT = 'a home scale moves about that much on its own'

/**
 * The ONE gate on the noise caveat, for the Weight block and the tile alike. It discounts a change,
 * so every condition errs loud: the story's own `within_noise` state, no safety flag anywhere on the
 * page (WG-6; adversarial pass 1), and a weigh-in record that loaded in full. A partial pull reads
 * newest-first and loses the oldest rows, which are the highs a loss is measured from, so the story
 * over it can call a 14% loss 4% and noise (adversarial pass 2; `weight_unchecked` only flags this
 * with the engine key on). Never the trial-bounded change: `weightDuringTrial` never calls this.
 */
function weightNoiseCaveatShows(c: WeightChangeView, snap: ReportSnapshot): boolean {
  return c.withinNoise && snap.safetyFlags.length === 0 && !(snap.incompletePulls ?? []).includes('weight_checks')
}

/** One end of a change, named as the flag row names its readings (WG-5): value, day, where, one reading. */
function weightEndText(e: WeightChangeEnd, snap: ReportSnapshot): string {
  const before = e.day < snap.scope.startDate ? ', before this window' : ''
  return `${weightReadingText(e.kg)} on ${fmtDayYear(e.day)} ${WEIGHT_WHERE[e.source]}${e.single ? ', a single reading' : ''}${before}`
}

/** A change in kg at the stored 2 dp. Both ends are 2 dp, so a real change is at least 0.01 and never prints "±0.00". */
function signedKgText(d: number): string {
  return `${d > 0 ? '+' : ''}${(d === 0 ? 0 : d).toFixed(2)}`
}

/** A change in lb, the difference of the two ends' 0.1 lb values; a kg change the lb rounding swallows says so. */
function signedLbText(c: WeightChangeView): string {
  const d = c.deltaLbs ?? 0
  if (d === 0) return c.deltaKg !== null && c.deltaKg !== 0 ? 'under 0.1&nbsp;lb' : '0.0&nbsp;lb'
  return `${d > 0 ? '+' : ''}${num(d.toFixed(1))}&nbsp;lb`
}

/**
 * The change as a WHOLE percent of the higher end (spec §5.8, GAP-21). Never an interval, never a
 * decimal, never a floor that drops it: a real change under 1% says "under 1%", not nothing.
 */
/**
 * CUL-2357 — the weight FLAG's whole percent, from the flag's own two readings. MIRRORS
 * `weightChangeOf`'s `pct` (report.ts: |latest − highBefore| / highBefore, rounded to the whole
 * number) because it answers the same question over the same pair: the latest reading against the
 * highest before it. The flag carries the engine's pair, which can differ from the Weight block's
 * story window, so the number is computed here rather than read off `snap.weight`.
 */
export function weightLossPct(latestKg: number, highBeforeKg: number): number | null {
  if (!Number.isFinite(latestKg) || !Number.isFinite(highBeforeKg) || highBeforeKg <= 0) return null
  return Math.round((Math.abs(latestKg - highBeforeKg) / highBeforeKg) * 100)
}

/** "about 15% of body weight"; "under 1% of body weight" below a whole percent (never "no change"). */
function weightLossPctText(latestKg: number, highBeforeKg: number): string {
  const pct = weightLossPct(latestKg, highBeforeKg)
  if (pct === null) return 'a loss whose percent could not be computed'
  return pct < 1 ? 'under 1% of body weight' : `about ${num(pct)}% of body weight`
}

function weightPctText(c: WeightChangeView): string {
  if (c.pct === null || c.deltaKg === null || c.deltaKg === 0) return 'no change'
  return c.pct < 1 ? 'under 1% of body weight' : `about ${num(c.pct)}% of body weight`
}

/**
 * The change line every surface but the flag reads (weight lane §6.5): latest, from the highest
 * before it, the change. The lane's noise caveat rides it only in the story's `within_noise` state
 * AND only when the page carries no safety flag at all (WG-6: the caveat and a raised row never
 * render together; beside a refusal or any other flag, a line discounting a weight change only
 * ever softens the page, so it errs loud and stays off). Adversarial pass 1: on a past window the block's story read 5.02 → 4.85 as noise
 * while the flag as of today read the same loss, continued to 4.42, as firm.
 */
function weightChangeSentence(c: WeightChangeView, snap: ReportSnapshot): string {
  if (!c.highBefore || c.deltaKg === null) return `${weightEndText(c.latest, snap)}`
  const dir = c.deltaKg < 0 ? 'down from' : c.deltaKg > 0 ? 'up from' : 'level with'
  return `${weightEndText(c.latest, snap)}, ${dir} ${weightEndText(c.highBefore, snap)} &middot; ${num(signedKgText(c.deltaKg))}&nbsp;kg (${signedLbText(
    c,
  )}), ${weightPctText(c)}${weightNoiseCaveatShows(c, snap) ? `; ${WEIGHT_NOISE_CAVEAT}` : ''}`
}

/** In-window owner estimates, listed and never counted (weight lane §4.2): the vet sees them, nothing reads them as a weigh-in. */
function weightEstimatesNote(w: WeightSection): string {
  if (w.notCounted.length === 0) return ''
  const list = w.notCounted.map((e) => `${weightReadingText(e.kg)} on ${fmtDayYear(e.day)}`).join('; ')
  return `<br/><span class="l">Owner estimate${w.notCounted.length === 1 ? '' : 's'}, not a scale reading and not counted above: ${list}.</span>`
}

export function weightBlock(snap: ReportSnapshot): string {
  const w: WeightSection = snap.weight
  const flagNote = weightFlagNote(snap)
  // Empty state when there is genuinely nothing to draw. Belt-and-suspenders on `latest`
  // + `trend` (not just `isEmpty`): those are independent fields across the report.ts
  // boundary, and a fabricated "0.0 kg" (from a `?? 0` fallback) would be exactly the
  // invented value this file refuses to render (code-reviewer). Honest "—", never a zero.
  // The copy is the FACT and nothing else (CUL-857): "the owner can log weigh-ins in Culprit"
  // was the app addressing the owner on the vet's page. The logging nudge lives in the app.
  if (w.isEmpty || (!w.latest && !w.trend)) {
    return `
  <div class="weight weight-empty">
    <div class="wt-read"><span class="v">No home weigh-ins recorded.</span><br/>
    <span class="l">No weight trend can be shown; body condition not assessed.${flagNote}</span>${weightEstimatesNote(w)}</div>
  </div>`
  }
  const t = w.trend
  if (!t) {
    // A latest reading exists overall (guaranteed non-null by the guard above), but none
    // inside the window.
    const latest = w.latest!
    // "BEFORE" IS AN ASSUMPTION, NOT A FACT (B-600, cold read round 11 — blocking).
    // The string was hardcoded on the reasoning that a reading outside the window must
    // predate it, which holds for every window ending today and fails for the one basis
    // that can close in the past. On a completed trial reported through a hand-picked
    // window, the patient's ONLY weight — taken ten days after the window closed, at the
    // end of the diet — rendered as "(before this window)" and read as a pre-trial
    // baseline. Going in versus where she landed is a different clinical question, and
    // nothing else on the page corrected it.
    const latestSide =
      latest.date > snap.scope.endDate
        ? 'after this window'
        : 'before this window'
    return `
  <div class="weight">
    <div class="wt-read"><span class="v num">${weightReadingText(latest.kg)}</span> <span class="l">&middot; latest weigh-in ${h(
      fmtDay(latest.date),
    )} (${latestSide})</span><br/>
    <span class="l">No weigh-ins fell inside this window. Descriptive — not a diagnosis; body condition not assessed.${flagNote}</span>${weightEstimatesNote(w)}</div>
  </div>`
  }
  const last = t.latestKg ?? t.seriesKg[t.seriesKg.length - 1]
  // EVERY KILOGRAM HERE PRINTS AT THE COLUMN'S 2 DP WITH LB BESIDE IT (CUL-2284, ruling W). At
  // 1 dp a small cat going 1.95 → 1.86 kg printed "1.9 → 1.9 kg": a 4.6% loss read as steady.
  //
  // THE CHANGE IS THE STORY'S, NOT THE SERIES' (CUL-2286, VR2-6). The block used to state
  // first → last in the window, the anchor the weight lane retired (§5.2): a kitten that grew
  // then fell read as a gain. It now prints `weightStory()`'s latest reading against the highest
  // before it in the days the lane read, both named (WG-5); the sparkline still draws the window.
  const c = w.change
  const changeLine =
    c && c.highBefore
      ? `<br/><span class="l">The latest reading against the highest before it in the last ${num(
        c.windowDays ?? WEIGHT_RULES.windowDays,
      )} days: ${weightChangeSentence(c, snap)}.</span>`
      : ''
  const dateSpan =
    t.earliestDate && t.latestDate && t.readingCount >= 2
      ? `${h(fmtDay(t.earliestDate))} &ndash; ${h(fmtDay(t.latestDate))}`
      : h(fmtDay(t.latestDate ?? t.earliestDate))
  // THE SPARKLINE IS MAGNITUDE-BLIND, SO THE SCALE IS STATED (B-532, cold-read secondary).
  // `weightSpark` normalises to the series' own min/max, which is right for showing SHAPE and
  // wrong for everything else: a 0.2 kg wobble on a Labrador and a 0.6 kg fall on a cat draw
  // the identical cliff, and the cliff is what a 60-second scan takes from the tile. The
  // numbers were adjacent but the drawn RANGE was not, so nothing told the reader how much
  // vertical the line was spending. Named as a scale, never as a finding — the clinical
  // reading of that fall is `weightDuringTrial`'s percent-of-body-weight sentence.
  const lo = Math.min(...t.seriesKg)
  const hi = Math.max(...t.seriesKg)
  const scaleBit =
    t.readingCount >= 2 && hi > lo
      ? ` <span class="l">&middot; chart spans ${weightReadingText(lo)} to ${weightReadingText(hi)}</span>`
      : ''
  return `
  <div class="weight">
    ${weightSpark(t.seriesKg)}
    <div class="wt-read">
      <span class="v num">${weightReadingText(last)}</span> <span class="l">&middot; latest of ${num(t.readingCount)} weigh-in${
        t.readingCount === 1 ? '' : 's'
      } in this window, ${dateSpan}</span>${scaleBit}${changeLine}<br/>
      <span class="l">A weight trend, read as a trajectory rather than a single point. Descriptive — not a diagnosis, and body condition was not assessed.${flagNote}</span>${weightEstimatesNote(w)}
    </div>
  </div>`
}

function atAGlance(snap: ReportSnapshot): string {
  const ag = snap.atAGlance
  // Shape-conditional tile set (R2-2). A diet-trial report keeps the trial-oriented tiles
  // (symptom events · trial-days-logged · weight · coverage). A no-trial / symptom-monitoring
  // report — the first real artifact's shape — gets a symptom-trajectory set instead, because on
  // that shape the old tiles duplicated the trend headline, showed the misleading "0 of 25 fully
  // eaten" for a free-fed grazer (R2-3), and restated the range box.
  const tiles = snap.diet.trial ? trialTiles(snap) : monitoringTiles(snap)
  // B-503 — NOT a blanket "counts over the N-day window". The symptom and weight tiles
  // count over the report window, but the coverage and off-diet tiles count over the
  // trial's own (narrower) range — §5.1 pins the coverage denominator to the trial's
  // overlap, deliberately NOT the report window (else a recheck-scoped report reads
  // "27 / 56"). A single-window heading turned the coverage tile's "43 / 43" into a
  // 100%-of-46 reading; each tile now names the span it counts over, and the heading
  // says which tiles depart from the window rather than overriding them with one number.
  // …AND "THE TRIAL'S OWN RANGE" IS NOT ONE RANGE (CUL-746). Coverage prints the trial's
  // COVERAGE range (clipped at both ends) and off-diet prints its EVIDENCE range; those
  // differ by exactly the clips, and CLAUDE.md's rule is that the two must never be
  // conflated. While the off-diet tile printed no dates the aside was merely vague; now
  // that both tiles name their spans, a reader can see them disagree under a heading
  // asserting they are the same — the B-532/HR-7 one-page-two-renders class. Each tile
  // already states what it counts over, which was B-503's design; the heading only has
  // to say WHICH tiles depart from the window, not re-state a span for them.
  //
  // AND IT SAYS SO NEGATIVELY, because a positive claim is false on four of the
  // off-diet tile's six branches (no allowed list, an off-list bowl, unobserved
  // free-feeding, and the below-floor fallback) — those render a WORD rather than a
  // number and so name no span, by design. "Not window counts" is true on all six,
  // including the ones that are not counts at all, and it is the only thing the
  // heading actually needs to stop: a reader applying the window denominator here.
  // CUL-2026 cold read: with a Weight flag the weight tile states the flag's change since the
  // year's high, so it departs from the window too and the heading names it.
  const aside = snap.diet.trial
    ? weightFlagOf(snap)
      ? `over the ${num(ag.windowDays)}-day window &mdash; except coverage, off-diet &amp; weight, which are not window counts`
      : `over the ${num(ag.windowDays)}-day window &mdash; except coverage &amp; off-diet, which are not window counts`
    : `symptom trajectory over the window`
  return `
  <div class="sec">
    <h2>At a glance <span class="aside">${aside}</span></h2>
    <div class="tiles">${tiles.join('')}</div>
    ${noticedLine(snap)}
    ${noticedGraph(snap)}
  </div>`
}

// ── Noticed — the owner's daily looks (CUL-875 / N-6, spec §8) ────────────────
//
// THREE RULES GOVERN EVERY STRING BELOW, and each of them was a defect first:
//
//  1. **The unit is the answered DAY and the verb is the owner's ACT.** Never
//     "episodes" (§10.2a), never looks (R9). The denominator names what SHE did —
//     *answered on 42 of 46 days* — because a denominator that named her pet's state
//     would make a record-keeping number read as a health number.
//  2. **The absence is her CLAIM, never the report's observation.** *Marked nothing
//     unusual on 34 of the 42* — `marked`, with its denominator, every time. The
//     round-2 adversarial pass (G9) caught the first draft stating it as a finding.
//  3. **The absence is never a bar.** A bar invites a length comparison, and on the
//     first draft the LONGEST bar was the reassuring one (81% of the track). Floor 3:
//     coverage is never a good day. Only symptom-class counts are ever sized here.
//
// And one that is easy to lose in a refactor: ACTIVITY WORDS NEVER APPEAR ON PAGE 1.
// A rise in *Lively* never reassures, and a page-1 tally of activities invites exactly
// that reading. They are ink in the appendix, where the record is read row by row.

/** A word's head, lowercased for mid-sentence use (*off on 6*, *lip-licking on 2*). */
function noticedWordPhrase(label: string, dayCount: number): string {
  // THE WORD KEEPS ITS OWN CASING, as the bars and the appendix show it. Lowercased,
  // *off on 6* reads as a preposition for the first half-second on a line that already
  // begins "Answered on…" (the cold read); capitalised, the owner's picked words scan as
  // the quoted terms they are.
  return `${h(label)} on ${num(dayCount)}`
}

/**
 * The pre-first-day coverage clause — what stops *off on 6* reading as a new problem.
 *
 * Two forms, and the difference is whether the pull can stand behind a start date.
 * Complete ⇒ *(first Sep 2; answered on 118 days before it since May 3)*. Truncated ⇒
 * the count as a FLOOR with no date, because the earliest row is then a fact about the
 * query rather than about the record (C-19).
 */
function noticedFirstClause(w: NoticedWordCount): string {
  // JUST THE DATE — the coverage that makes it legible is stated ONCE for the line
  // (`noticedBaselineSentence`) rather than after every word: three parentheticals all
  // anchored to the same start date turned the sentence into a wall and invited a reader
  // to hunt for meaning in the difference between 120 and 121 (the cold read).
  //
  // BUT THE DATE IS THE RECORD'S AND THE COUNT BESIDE IT IS THE WINDOW'S, so the clause
  // says which is which whenever they differ. A bare *first Sep 2* on a word the record
  // first carries in July is an onset claim the record contradicts — and it was reaching
  // outside the window only for the reassuring number.
  const day = h(fmtDayYear(w.firstDay))
  if (!w.firstDayIsRecordFirst) {
    // The pull may be truncated at the old end, so "first" is a claim about this report's
    // reach and is scoped to it rather than asserted about the record.
    return ` (earliest here ${day})`
  }
  return w.firstDayInWindow ? ` (first ${h(fmtDay(w.firstDay))})` : ` (first marked ${day}, before this window)`
}

/**
 * The one baseline sentence: had she been answering BEFORE any of this started?
 *
 * Anchored to the earliest first-date on the line, so it is true of every word above it.
 * Degrades to a floor with no start date when the pull may be truncated — the earliest
 * row is then a fact about the query rather than about the record (C-19).
 */
function noticedBaselineSentence(n: NoticedBlock): string {
  const b = n.baseline
  if (!b) return ''
  // "the first of these" had no antecedent — the nearest plural was the conflict line's
  // dates — so the day is named. And the numerator gets its denominator: *94 of the 94
  // days* is a far stronger anti-ascertainment fact than *94 of the days* (the cold read).
  const before = `before ${h(fmtDay(b.firstDay))}, the earliest of those dates`
  if (b.sinceDay === null) {
    return ` She had answered on at least ${num(b.answeredDays)} days ${before}.`
  }
  const denom = b.spanDays !== null && b.spanDays > 0 ? ` of the ${num(b.spanDays)}` : ' of the'
  return ` She had been answering since ${h(fmtDay(b.sinceDay))}, on ${num(
    b.answeredDays,
  )}${denom} days ${before}.`
}

/**
 * The absence caveat — *the owner's claim, not a finding*.
 *
 * IT LIVES IN THE PROSE LINE, NOT IN THE BAR BLOCK, and that move is a blocker fix. It
 * used to render inside `noticedBars`, which is suppressed below the fourteen-answered-day
 * floor — so on the thinnest records, where over-reading an absence is most dangerous,
 * page 1 asserted *marked nothing unusual on 6 of the 13* with the guardrail gone and the
 * only surviving caveat in a legend on the last page. A floor that suppresses the
 * protection and keeps the claim is worse than no floor (the cold read).
 */
function noticedAbsenceCaveat(n: NoticedBlock): string {
  if (n.absenceDays === 0) return ''
  return ` &ldquo;Nothing unusual&rdquo; is the owner&rsquo;s claim about a day, not an examination.`
}

/**
 * How often she marked *nothing unusual* on a day the record holds a vomit.
 *
 * Both denominators are answered days. Printed only when it is NON-ZERO: a zero would read
 * as "she caught every one", which is reassurance drawn from an absence on the one surface
 * that exists to say what the record can and cannot support.
 */
function noticedCalibrationSentence(n: NoticedBlock): string {
  if (n.vomitDaysInWindow === 0) return ''
  const total = n.vomitDaysInWindow
  const answered = n.answeredVomitDays
  const unanswered = total - answered
  // THE WHOLE POPULATION, in one sentence. Printing only a fragment of it put "on 2 of
  // the 2 vomit days she answered" three lines above the strip's "2 vomit days were not
  // answered" — one window-scoped, one strip-scoped, 2 + 2 = 4 under a safety band saying
  // six. A vet concluded two of six vomiting days went unobserved; the record said four.
  let out =
    ` The record holds ${num(total)} ${total === 1 ? 'day' : 'days'} with a vomit in this window` +
    `: she answered ${num(answered)}` +
    (unanswered > 0 ? `, and ${num(unanswered)} ${unanswered === 1 ? 'was' : 'were'} not answered` : '') +
    `.`
  // The miss, ORDERED. A look recorded hours BEFORE the episode had nothing to notice —
  // three of five "misses" on the first artifact were 09:00 looks against evening vomits.
  // Escalate-only: nothing prints at zero, because "she caught every one" is reassurance
  // drawn from an absence.
  if (n.absenceOnVomitDays > 0 && n.answeredAfterVomitDays > 0) {
    // NEVER "1 of the 1". A single sample dressed as a ratio is a pattern generator
    // (§6.11's own rule, and it reads as badly here as it does on Patterns), so at n=1 the
    // fact is stated as a fact and nothing is divided.
    out +=
      n.answeredAfterVomitDays === 1
        ? ` On the one she answered after the episode, she marked nothing unusual.`
        : ` On ${num(n.absenceOnVomitDays)} of the ${num(n.answeredAfterVomitDays)} she answered` +
          ` after the episode, she marked nothing unusual.`
  }
  return out
}

/**
 * The intake sentence beside the absence claim (§5 honesty rule 12).
 *
 * The report NEVER withholds — it says the disagreement. Home keeps quiet days off the
 * card while a pet's eating needs attention (T-20); this document does the opposite,
 * because the vet reading it is the person who can act on the contradiction.
 */
/**
 * The record's own intake fact, attached DIRECTLY to the absence claim it contradicts.
 *
 * Placement is the whole point and it was wrong once: written as a trailing sentence after
 * the reconciliation clause, "including 2 of those days…" left a reader to bind "those
 * days" to the nearest plural, which by then was *the days answered* rather than *the days
 * she marked nothing unusual*. §5 rule 12's own worked example hangs the clause off the
 * absence with an em dash, and that is not a stylistic choice — the contradiction is
 * between HER CLAIM and the bowl, and a clause that floats can attach to the wrong half of
 * it.
 */
function noticedDisagreementLine(snap: ReportSnapshot, n: NoticedBlock): string {
  if (n.intake.kind !== 'disagreement') return ''
  const days = n.intake.days
  // B-599 — point at the appendix only when it renders. A pointer to a section that is
  // not on the document is the dangling reference this report has paid for before.
  const pointer = mealsAppendixVisible(snap) ? ` (appendix&nbsp;E)` : ''
  const dates = days.slice(0, 4).map((d) => h(fmtDay(d))).join(', ')
  const more = days.length > 4 ? `, and ${num(days.length - 4)} more` : ''
  // NAME THE MEALS. "those days carry a meal she recorded as refused" described four
  // refusals across forty-eight hours — complete anorexia in a 7-year-old cat — as one
  // skipped supper. The count is the escalation; the hedge belongs only where the record
  // is actually mixed.
  const { left, rated } = n.intake
  const all = rated > 0 && left === rated
  const meals = all
    ? `<b>every one of the ${num(rated)} meals rated on ${days.length === 1 ? 'it' : 'them'}</b> is recorded refused or picked at`
    : `${num(left)} of the ${num(rated)} meals rated on ${
        days.length === 1 ? 'it' : 'them'
      } ${left === 1 ? 'is' : 'are'} recorded refused or picked at`
  return `<div class="noticed-conflict"><b>On ${dates}${more}</b> the owner marked nothing unusual, and ${meals}${pointer}. ${
    days.length === 1 ? 'The record and the day disagree' : 'The record and those days disagree'
  }; both are shown as logged.</div>`
}

/**
 * T-20's blind case: no rated meal in the window at all.
 *
 * A statement about what the RECORD can support rather than about any particular day, so
 * it sits in the note line rather than hanging off the absence count — *marked nothing
 * unusual on 32 of the 42* beside an unrated bowl otherwise reads as though the bowl had
 * been watched.
 */
function noticedBlindIntakeSentence(snap: ReportSnapshot, n: NoticedBlock): string {
  if (n.intake.kind !== 'no_record') return ''
  return ` No meal in this window carries an intake rating, so nothing here speaks to what ${h(
    snap.signalment.name,
  )} ate.`
}

/**
 * The page-1 line (§3 item 4).
 *
 * One sentence of counts, then the reconciliation clause, then intake. The clause is not
 * optional garnish: 6 + 4 + 2 + 34 is 46 over a denominator of 42, which is correct under
 * multi-select and reads as an arithmetic error to a cold reader. It is also stated in
 * BOTH directions — see `activityOnlyDays`.
 */
export function noticedLine(snap: ReportSnapshot): string {
  const n = snap.noticed
  if (!n) return ''
  const parts: string[] = [`Answered on ${num(n.answeredDays)} of ${num(n.windowDays)} days`]
  for (const w of n.concernWords) {
    parts.push(`${noticedWordPhrase(w.label, w.dayCount)}${noticedFirstClause(w)}`)
  }
  if (n.absenceDays > 0) {
    // LAST, and with its denominator. The owner's claim closes the line; it never leads
    // it, and it is never a bare count — and the record's disagreement with it, when
    // there is one, is part of the same clause rather than a sentence away.
    parts.push(`marked nothing unusual on ${num(n.absenceDays)} of the ${num(n.answeredDays)}`)
  }
  // The reconciliation clause, CONDITIONAL — and it names the direction it is in.
  // Printed unconditionally it was false on a real record (6 + 2 + 2 + 32 is exactly 42:
  // a double-counted multi-word day and an omitted activity-only day cancelled), and a
  // disclaimer that is wrong half the time teaches a reader to skim the small print.
  // GATED ON THE REASONS, NOT ON THE SUM. On a real record the two errors CANCELLED —
  // one multi-word day over-counting, one activity-only day under-counting, 6 + 2 + 2 + 32
  // = exactly 42 — so the disclosure vanished precisely where the ambiguity still existed
  // and a vet adding the four numbers concluded the record was fully accounted for.
  let reconcile = ''
  if (n.multiWordDays > 0 || n.activityOnlyDays > 0) {
    const over = n.countsSum > n.answeredDays
    // EACH POPULATION IN ITS OWN WORDS. A day the owner spent reporting her dog was
    // bright and a day carrying a word this build cannot read are both absent from the
    // counts above, and they are not the same fact: one is her observation, the other is
    // the document admitting a gap in itself. Calling both "an activity" told a reader
    // four concerning days were good ones.
    // Only the reasons that APPLY. Seeding the multi-word clause unconditionally made the
    // sparse report attribute part of a one-day gap to multi-select on a record where no
    // day carried two words.
    const reasons: string[] = []
    if (n.multiWordDays > 0) {
      reasons.push(
        `${num(n.multiWordDays)} answered ${n.multiWordDays === 1 ? 'day carries' : 'days carry'} more than one word`,
      )
    }
    if (n.activityOnlyDays > 0) {
      reasons.push(
        `${num(n.activityOnlyDays)} answered ${
          n.activityOnlyDays === 1 ? 'day carries' : 'days carry'
        } only an activity word, which page 1 never lists`,
      )
    }
    const tail = reasons.length > 1 ? `${reasons.slice(0, -1).join(', ')}, and ${reasons[reasons.length - 1]}` : reasons[0]
    // The counts may add to EXACTLY the denominator and still not partition it — which is
    // the case this gate exists for — so the sentence says they do not account for the
    // days rather than claiming an arithmetic mismatch that may not be there.
    const shape =
      n.countsSum === n.answeredDays
        ? `These counts do not partition the ${num(n.answeredDays)} days answered`
        : `These counts ${over ? 'add to more' : 'add to less'} than the ${num(n.answeredDays)} days answered`
    reconcile = `${shape}: ${tail}.`
  }
  // ── The unreadable days are their OWN sentence, gated on their own count ────
  //
  // They were a member of the `reasons` list above, which made them dependent on that
  // clause's gate — and when the gate moved off the arithmetic and onto the multi-word
  // and activity counts, a record whose ONLY oddity was an unrecognised word fell through
  // both: no multi-word day, no activity day, so no reconciliation clause, and the
  // countsSum branch that used to catch it no longer applied. The document went silent
  // about a gap in itself. A sentence about what this report cannot read belongs to
  // nothing but its own count.
  const unreadable =
    n.unreadableDays > 0
      ? ` On ${num(n.unreadableDays)} answered ${
          n.unreadableDays === 1 ? 'day' : 'days'
        } this report cannot read what was recorded.`
      : ''
  // Every count here is a FLOOR when the pull could not reach the window's own start.
  const truncated = n.windowTruncated
    ? ` This report reached its row limit before the start of the window, so every count here is at least the number shown.`
    : ''
  const note =
    `<div class="noticed-note">${reconcile}${unreadable}${truncated}${noticedAbsenceCaveat(n)}` +
    `${noticedBaselineSentence(n)}${noticedCalibrationSentence(n)}${noticedBlindIntakeSentence(snap, n)} ` +
    `The words are the owner's own, picked from a fixed list; they are counted nowhere else on this report. ` +
    `Every entry is listed in appendix&nbsp;${noticedAppendixLetter(snap)}.</div>`
  return `
    <div class="noticed-line">
      <div class="noticed-h">Owner&rsquo;s observations (Noticed)</div>
      <div class="noticed-counts">${parts.join(' &middot; ')}.</div>
      ${noticedDisagreementLine(snap, n)}
      ${note}
    </div>`
}

/**
 * The graph: bars for the symptom-class words, then the dated strip.
 *
 * Below the floor the bars do not render AT ALL — not a shorter bar, not a caveated one.
 * Four answered days and two *Off* draws a bar at half the track on a clinical document,
 * from a self-selected sample of four; the line and the strip carry the same facts with
 * their denominators visible, so nothing is lost but the misreading.
 */
export function noticedGraph(snap: ReportSnapshot): string {
  const n = snap.noticed
  if (!n) return ''
  const bars = noticedBars(snap, n)
  // A SILENT FLOOR IS INDISTINGUISHABLE FROM A CLIPPED PAGE. With the bars suppressed the
  // grid used to leave half a row blank white beside a half-width strip, with nothing
  // saying a breakdown had been withheld or why — on a document that elsewhere is careful
  // to say "None recorded … which is not evidence none was fed" (the cold read). So the
  // withholding is stated, and the strip takes the full width.
  // ONE REASON PER SENTENCE. `noticedBars` returns '' for three different reasons and the
  // caller used to attribute all of them to the floor — so a record with 41 of 46 days
  // answered and no concern word read "Too few days answered (41 of 46)", substituting
  // "the record is too thin" for "she reported nothing wrong" on the most common record
  // there is (C-4: two reasons collapsed into one empty return, caller guessing).
  let held = ''
  if (n.barsWithheld === 'floor') {
    held = `<div class="nb-held">Too few days answered (${num(n.answeredDays)} of ${num(
      n.windowDays,
    )}) to draw a per-word breakdown &mdash; a bar over a handful of self-selected days reads as a rate this record cannot support. The counts above are over the ${num(
      n.answeredDays,
    )} days answered.</div>`
  } else if (n.barsWithheld === 'spread') {
    held = `<div class="nb-held">The ${num(
      n.answeredDays,
    )} days answered are clustered rather than spread across this window, so no per-word breakdown is drawn &mdash; a bar drawn from days chosen while the owner was already worried reads as a rate over the whole span. The counts above are over the days answered, wherever they fall; their dates are in the strip below and in appendix&nbsp;${noticedAppendixLetter(
      snap,
    )}.</div>`
  }
  // `no_concern_words` prints NOTHING. Nothing was withheld: she answered and marked no
  // concern, and the line above already says so with its denominator.
  return `
    <div class="noticed-graph${bars === '' ? ' noticed-graph-1' : ''}">
      ${bars}${held}
      ${noticedStrip(snap, n)}
    </div>`
}

function noticedBars(snap: ReportSnapshot, n: NoticedBlock): string {
  if (!n.barsRender || n.concernWords.length === 0) return ''
  const rows = n.concernWords
    .map((w) => {
      // The fill is days-with-the-word over days ANSWERED — never over the window, which
      // would silently reward a sparse record with a shorter bar.
      const pct = n.answeredDays > 0 ? Math.min(100, (w.dayCount / n.answeredDays) * 100) : 0
      return `
        <div class="nb-row">
          <div class="nb-lab">${h(w.label)}<span class="nb-first">first ${h(fmtDay(w.firstDay))}</span></div>
          <div class="nb-track"><div class="nb-fill" style="width:${pct.toFixed(1)}%"></div></div>
          <div class="nb-val num">${h(w.dayCount)} of ${h(n.answeredDays)}</div>
        </div>`
    })
    .join('')
  // NO ABSENCE SENTENCE HERE. It used to live under the bars, which meant the floor
  // suppressed the caveat and kept the claim; it is now in the prose line
  // (`noticedAbsenceCaveat`), which renders at every coverage. The absence is still never
  // a bar — that rule is unchanged and is the reason it was down here in the first place.
  return `
      <div class="nb">
        <div class="nb-title">Days each word was recorded <span class="aside">${h(
          fmtRange(n.barsStartDate, n.barsEndDate),
        )} &middot; of the ${h(n.answeredDays)} days answered</span></div>
        ${rows}
      </div>`
}

/**
 * The dated 28-day strip.
 *
 * Its span is its OWN and is named in its own title, because it is not the bars' span —
 * the third adversarial pass found a reader meeting *6 of 42* above three ● here with no
 * way to tell they were one word over two windows. The per-word sentence beneath is the
 * reconciliation.
 *
 * An unanswered day draws a FAINT DOT rather than a blank. A blank is the visual default
 * and reads as "nothing seen", so a vomit's ▲ would float over a void.
 */
function noticedStrip(snap: ReportSnapshot, n: NoticedBlock): string {
  const s = n.strip
  if (s.days.length === 0) return ''
  const cells = s.days
    .map((d) => {
      const glyph =
        d.mark === 'clear'
          ? `<span class="ns-o">&#9675;</span>`
          : d.mark === 'concern'
            ? `<span class="ns-f">&#9679;</span>`
            : `<span class="ns-n">&middot;</span>`
      const vom = d.vomit ? `<span class="ns-v">&#9650;</span>` : `<span class="ns-v ns-vn"></span>`
      return `<div class="ns-cell" title="${h(d.day)}">${vom}${glyph}</div>`
    })
    .join('')
  // THE DENOMINATOR IS ANSWERED DAYS, like every other count on this page. It was the
  // cell count, which is calendar days: *off on 5 of these 28* over a record with 13
  // answered days understates the rate by a factor of two, in the reassuring direction.
  const spoken = s.wordDaysInSpan
    .map((w) => `${h(w.label)} on ${num(w.dayCount)} of the ${num(s.answeredDays)} answered here`)
    .join(' &middot; ')
  // CUL-2444: "Scratching more falls entirely before this span" read as "the scratching stopped"
  // (to a hurried reader and to a clinic's summariser), from absence over ANSWERED days. It now
  // says what the record holds: marked before the span, on none of the answered days in it, and
  // nothing either way on the days nobody answered. No decline word, so the extraction check's
  // decline detector has nothing to cut.
  const unanswered = s.days.length - s.answeredDays
  const absent =
    s.wordsAbsentInSpan.length > 0
      ? `${s.wordDaysInSpan.length > 0 ? ' &middot; ' : ''}${s.wordsAbsentInSpan.map((w) => h(w.label)).join(', ')}: marked before this span${
          s.answeredDays > 0
            ? `, on none of the ${num(s.answeredDays)} day${s.answeredDays === 1 ? '' : 's'} answered in it${
                unanswered > 0
                  ? `; the ${num(unanswered)} day${unanswered === 1 ? '' : 's'} not answered say nothing either way`
                  : ''
              }`
            : '; no day in it was answered'
        }`
      : ''
  const reconcile = spoken || absent ? `<div class="ns-words">${spoken}${absent}.</div>` : ''
  // BOTH sides of this count are answered days (§6.11's lesson, applied to a caption):
  // a vomit day nobody answered is not a day nothing was seen, and saying so is what
  // stops the row of ○ reading as "she was fine on the others".
  const vomCaption =
    s.unansweredVomitDays > 0
      ? `<div class="ns-cap">Of the vomit days drawn here, ${num(s.unansweredVomitDays)} ${
          s.unansweredVomitDays === 1 ? 'was' : 'were'
        } not answered &mdash; no observation was recorded for ${
          s.unansweredVomitDays === 1 ? 'it' : 'them'
        }. The whole window's count is above.</div>`
      : ''
  return `
      <div class="ns">
        <div class="nb-title">${
          // NOT "the last four weeks" unconditionally — the strip clips to the window, so
          // a five-day window drew five cells under a title promising twenty-eight. The
          // code's own comment claimed it "says so in its own title"; only the date range
          // did.
          s.days.length >= NOTICED_STRIP_DAYS ? 'The last four weeks' : `The last ${h(s.days.length)} days of this window`
        } <span class="aside">${h(
          fmtRange(s.startDate, s.endDate),
        )} &middot; ${h(s.answeredDays)} of these ${h(s.days.length)} days answered</span></div>
        <div class="ns-row">${cells}</div>
        <div class="ns-legend"><span class="ns-key"><span class="ns-f">&#9679;</span> a concern recorded</span> <span class="ns-key"><span class="ns-o">&#9675;</span> answered, no concern recorded</span> <span class="ns-key"><span class="ns-n">&middot;</span> not answered</span> <span class="ns-key"><span class="ns-v ns-vi">&#9650;</span> a vomit logged that day</span></div>
        ${reconcile}
        ${vomCaption}
      </div>`
}

/**
 * The unlogged tail a claim spans, or null when there is none worth naming (CUL-2101). Every caller
 * renders nothing on null, which is what keeps a report without a tail byte-identical.
 */
function unloggedTailOf(ag: AtAGlance): UnloggedTail | null {
  if (ag.unloggedTailDays < unloggedTailFloor(ag.recordEdge)) return null
  return {
    days: ag.unloggedTailDays,
    after: ag.lastLoggedDate,
    windowEndsEarly: ag.recordEdge.windowEndDaysBeforeReport > 0,
    // A look after the window is the owner writing something down: the record continues (pass 3).
    recordContinues: ag.recordEdge.afterWindowEntries > 0 || ag.recordEdge.afterWindowLookDays > 0,
    toReport: ag.recordEdge.lastEntryDaysBeforeReport,
    looksAfter: ag.lastLoggedDate !== null && ag.recordEdge.lastLookDate !== null && ag.recordEdge.lastLookDate > ag.lastLoggedDate,
  }
}

/**
 * The tail and the two facts that decide how it may be said (CUL-2283). On a window that ends before
 * the report date, "the last 7 days" reads as the seven days before the report, so the count is
 * scoped to the window; and when the record goes on past the window end, "no event of any kind
 * logged after Jun 25" is false (entries exist after it), so the date is scoped to the window too.
 * On a window that runs to the report date both are false and every sentence is unchanged.
 */
interface UnloggedTail {
  days: number
  after: string | null
  windowEndsEarly: boolean
  recordContinues: boolean
  /** The record's silence to the report date, when the tail is the record's (adversarial pass 1). */
  toReport: number | null
  /**
   * A daily look was answered after the tail's date. A look is a `check_in` event, so "no event of
   * any kind" over it is false, and on the intake flag it hid looks marked "not eating" (pass 3).
   */
  looksAfter: boolean
}

/**
 * The tail, said as the RECORD's silence and by date (cold read on CUL-2101): "the last 7 days
 * unlogged" glued to an itching sentence read as seven itch-free days, so it names "of any kind",
 * and a date cannot overstate any window or lookback it sits beside.
 */
function nothingLoggedAfter(t: UnloggedTail): string {
  if (t.after === null) return 'no event of any kind logged in this window'
  const what = t.looksAfter ? 'no meal, symptom or other entry' : 'no event of any kind'
  return `${what} logged ${t.recordContinues ? 'in this window ' : ''}after ${fmtDay(t.after)}`
}

/** The same, with its length: a date alone left the reader to turn it into days (cold read 2). */
function nothingLoggedFor(t: UnloggedTail): string {
  return t.after === null ? nothingLoggedAfter(t) : `${nothingLoggedAfter(t)} (${tailSpan(t)})`
}

/** "the last 7 days", or "the window's last 7 days" when the window ends before the report date. */
function tailSpan(t: UnloggedTail): string {
  const whose = t.windowEndsEarly ? 'window&rsquo;s ' : ''
  const span = t.days === 1 ? `the ${whose}last day` : `the ${whose}last ${num(t.days)} days`
  // A window closing early with nothing logged after it: the window's tail is only the start of the
  // silence, so its length to the report rides in the same clause (adversarial pass 1, finding 5).
  return t.windowEndsEarly && !t.recordContinues && t.toReport !== null && t.toReport > t.days
    ? `${span}; ${num(t.toReport)} days before this report`
    : span
}

/** The diet-trial At-a-glance tiles (the pre-round-2 set — appropriate only when a trial is active). */
function trialTiles(snap: ReportSnapshot): string[] {
  const ag = snap.atAGlance
  const tiles: string[] = []

  // Tile 1 — symptom events + breakdown.
  const breakdown = snap.symptoms
    .map((s) => `${num(s.count)} ${h(symptomLabel(s.type).toLowerCase())}`)
    .join(', ')
  // The count names its logged days WHERE IT IS PRINTED when logging stopped before the window end
  // (CUL-2101): "5 / 88 d" read as five over 88 observed days when all five fell in the 23 anyone
  // logged, and the caveat that said so sat a page further down.
  const tail = unloggedTailOf(ag)
  const tailLine =
    tail === null
      ? ''
      : tail.after === null
        ? '<br/>nothing logged in this window'
        : `<br/>${num(ag.loggedDays)} of ${num(ag.windowDays)} days logged; ${tail.looksAfter ? 'no meal, symptom or other entry' : 'no event'} logged ${tail.recordContinues ? 'in this window ' : ''}after ${fmtDay(tail.after)}`
  // CUL-2718 (QUIET): a bare "0 / 32 d" read as 32 observed symptom-free days. A zero says none was
  // logged, in the monitoring tile's words, and names the days anything was logged at all. Cold read
  // of the first cut: "0 / 32 d logged" read as nothing logged, and "32 of 32 days had an entry"
  // under this label read as a daily symptom check that found none. So the zero stands bare and the
  // days are said to be entries of any kind.
  const none = ag.totalSymptomIncidents === 0
  const empty = none && ag.loggedDays === 0
  const noneLine = !none
    ? ''
    : empty
      ? '<br/>nothing logged in this window'
      : `<br/>none logged in this window${tailLine || `<br/>an entry of any kind on ${num(ag.loggedDays)} of ${num(ag.windowDays)} days &mdash; not a symptom check`}`
  tiles.push(
    tile(
      `${ag.totalSymptomIncidents}`,
      none ? '' : `<small>&nbsp;/&nbsp;${ag.windowDays}&nbsp;d</small>`,
      `Symptom events${breakdown ? `<br/>${breakdown}` : ''}${none ? noneLine : tailLine}`,
    ),
  )

  // Tile 2 — COVERAGE (§5.1). "How completely was this tracked?" — distinct days in
  // the trial's overlap range carrying a logged meal, over days elapsed in the SAME
  // range. Treats are excluded from the numerator: 82% of live feedings are treats
  // and 15.7% of covered days are treat-only, so a "days with food logged" count is
  // clearable entirely by treat data.
  const intake = snap.safetyFlags.find((f) => f.kind === 'intake_decline')
  if (snap.trial?.coverage) {
    // TWO WORDS THE COLD READ CAUGHT. "Days with a meal logged" is one word from "days
    // the cat ate", and on the refused-trial artifact the tile read 19/19 over an animal
    // that ate almost nothing — coverage deliberately does not read intake (§5.1: a bowl
    // put down and refused is a day the owner kept the record), so the label has to say
    // so. And the denominator is the trial's LOGGED SPAN, not its target length, so the
    // range is named rather than left to collide with "of a 56-day window" elsewhere.
    const span = h(fmtRange(snap.trial.rangeStartDate, snap.trial.rangeEndDate))
    // CUL-1038 — the tile is the scan-grid twin of the coverage sentence, so it
    // carries the same disclosure or the two surfaces say different things about
    // one number. Compressed to the caption's register (the sentence above the
    // fold has the full form): what it adds is that this denominator is the
    // DESIGNED window, which the day counter beside it may already exceed.
    const overrunNote = snap.trial.coverageClosedByOverrun
      ? `<br/>over the trial&rsquo;s original window, not the days since`
      : ''
    tiles.push(
      tile(
        `${snap.trial.coverage.daysLogged}`,
        `<small>&nbsp;/&nbsp;${snap.trial.coverage.daysElapsed}</small>`,
        `Days a meal was logged &middot; ${span}<br/>record coverage &mdash; not intake, not a clean-elimination count${overrunNote}`,
      ),
    )
  } else if (intake && intake.kind === 'intake_decline' && intake.trigger === 'sustained_refusal' && intake.sustainedRefusal) {
    const sr = intake.sustainedRefusal
    tiles.push(
      tile(
        `${sr.meals}`,
        `<small>&nbsp;/&nbsp;${sr.meals}</small>`,
        `Rated meals ${intake.allRefused === true ? 'refused' : 'not eaten well'}, ${sr.windowHours}&nbsp;h to ${sr.endIso ? h(fmtLocalDay(sr.endIso, snap.timezone)) : 'window end'}<br/>a health signal, not preference`,
      ),
    )
  } else if (intake && intake.kind === 'intake_decline' && intake.trigger === 'consecutive_low') {
    tiles.push(
      tile(
        `${intake.daysBelowBaseline}`,
        `<small>&nbsp;d</small>`,
        intake.allRefused === true
          ? `Consecutive days every rated meal was refused<br/>a health signal, not preference`
          : `Consecutive days below intake baseline<br/>a health signal, not preference`,
      ),
    )
  } else if (snap.diet.mealCompletion) {
    // A proper finished/rated denominator (avoids a bare, denominator-less count that
    // clashes with the feeding line, cold-read nit). When an intake flag is present the
    // decline itself leads the safety band — the tile points there rather than restating it.
    const mc = snap.diet.mealCompletion
    tiles.push(
      tile(
        `${mc.finishedMeals}`,
        `<small>&nbsp;/&nbsp;${mc.ratedMeals}</small>`,
        `Meals fully eaten (rated meals only)${
          recentNotFullyEatenRun(mc) > 0 ? `<br/><b>last ${num(recentNotFullyEatenRun(mc))} in a row not fully eaten</b>` : ''
        }${intake ? '<br/>recent decline flagged above' : ''}`,
      ),
    )
  } else if (intake && intake.kind === 'intake_decline') {
    tiles.push(tile('—', '', `A normally-eaten food was refused<br/>a health signal — see the flags above`))
  } else {
    tiles.push(tile('—', '', `No rated meals in this window`))
  }

  // Tile 3 — EXPOSURES, the OTHER §5.1 fact, on its own denominator. Coverage and
  // adherence are two questions ("how completely was this tracked?" vs "was the
  // elimination clean?") and D2 deleted the blended number that answered neither.
  // They are adjacent here so a vet can tell them apart in the 60-second scan, and
  // they never share a denominator: coverage counts DAYS WITH MEALS, exposure counts
  // ALL FEEDINGS, and a treat-only day is in one and not the other.
  tiles.push(snap.trial ? trialExposureTile(snap, snap.trial) : coverageTile(ag))
  tiles.push(weightTile(snap))
  return tiles
}

/**
 * CUL-1978 — the trailing run of rated meals not fully eaten, or 0 when it says nothing a
 * ratio beside it does not. `40 of 44 fully eaten` read as a dog who eats fine while the four
 * left were the four most recent in a row, diluting the safety flag above it. A run of one is
 * one meal; a run of every rated meal is already the ratio (`0 of 44`).
 */
function recentNotFullyEatenRun(mc: { ratedMeals: number; recentNotFullyEatenRun?: number }): number {
  const run = mc.recentNotFullyEatenRun ?? 0
  return run >= 2 && run < mc.ratedMeals ? run : 0
}

/**
 * The exposure tile. Three states, and the second is the one G2 exists for.
 *
 * A count of zero may NOT be rendered as a number: "0 off-diet" is the negative
 * claim about the world that §5.2 deletes from the product at every coverage, on
 * every surface. What can be said is the POSITIVE form about the RECORD — "all 84
 * matched" — and only when `mayClaimAllMatched` allows it, i.e. when the module has
 * NOT computed a reason the sentence is false (a refused trial diet, an off-list
 * free-choice bowl, an oral-route exposure, a feeding naming no food).
 */
function trialExposureTile(snap: ReportSnapshot, t: NonNullable<ReportSnapshot['trial']>): string {
  if (t.allowedSetUnavailable) {
    return tile('—', '', `Off-diet exposures<br/>no allowed list recorded for this trial`)
  }
  if (t.exposures.offDiet > 0) {
    // THIS BRANCH NAMES ITS SPAN, AND ITS REASON (CUL-746). Two repairs, one cause:
    // every previous fix landed on the branch a reader is least likely to act on.
    //
    // The span: `mayStateRecordClean` below was repaired for exactly this — the count
    // is over the trial's evidence range, not the window the grid's own header names —
    // and that repair went on the branch that REASSURES while the branch that ACCUSES
    // kept no dates at all.
    //
    // The reason line cold read 17 asked for is NOT here, deliberately. It said the
    // tile is where a 60-second scan stops, so "most of these are the prescribed diet
    // itself" had to be legible here — and it was added, and three falsification passes
    // then showed the app cannot establish that claim (see `exposureSentences`). A tile
    // is the worst possible place to put a sentence the record does not support, so
    // until CUL-758 rules, this cell carries its count and its span and nothing else.
    // CUL-2714 (QUIET): beside a documented refusal "/ 22" counted the refused bowls as feedings of
    // the diet. The count stands bare, with its days; a scan reads it beside the refusal, not as 21
    // of 22 adherent.
    if (trialRefusalDocumented(t)) {
      const days = t.exposures.items.filter((x) => x.classification.offDiet).map((x) => dayKeyOfIndex(x.dayIndex))
      return tile(
        `${t.exposures.offDiet}`,
        '',
        `Fed off the trial diet<br/>${dayListText(days)} &middot; a floor, not a total &mdash; appendix&nbsp;C`,
      )
    }
    // CUL-747: below the coverage floor the count stands bare beside its coverage, never as `/ N`.
    if (t.belowCoverageFloor) {
      return tile(
        `${t.exposures.offDiet}`,
        '',
        `Fed off the trial diet<br/>${h(fmtRange(t.evidenceStartDate, t.evidenceEndDate))} &middot; ${belowFloorCoverageText(
          t,
        )} &middot; a floor, not a total &mdash; dates in appendix&nbsp;C`,
      )
    }
    return tile(
      `${t.exposures.offDiet}`,
      `<small>&nbsp;/&nbsp;${t.exposures.totalFeedings}</small>`,
      `Feedings not matched to the trial diet<br/>${h(
        fmtRange(t.evidenceStartDate, t.evidenceEndDate),
      )} &middot; a floor, not a total &mdash; dates in appendix&nbsp;C`,
    )
  }
  if (t.mayStateRecordClean) {
    // THE TILE CARRIES THE SAME COUNT AT THREE TIMES THE TYPE SIZE (B-600, pass 3 ⑤).
    // The prose sentence below it names its range; this one sat in the scan grid with
    // no dates at all, under a header reading "counts over the N-day window" — and the
    // count is over the trial's evidence range, not the window. The most affirmative
    // cell on the page was the one a reader could carry furthest.
    return tile(
      `${t.exposures.totalFeedings}`,
      `<small>&nbsp;feedings</small>`,
      `All matched the trial diet or a permitted food<br/>${h(
        fmtRange(t.evidenceStartDate, t.evidenceEndDate),
      )} &middot; a floor: Culprit only sees what&rsquo;s logged`,
    )
  }
  // AN EM-DASH IN A COUNT GRID SCANS AS ZERO. This branch is reached exactly when the
  // report has a reason it may not state a count — a refusal, an uncontrolled free-fed
  // bowl, a below-floor record — i.e. the cases where "0" is the most dangerous thing
  // the tile could imply. Round 6 on the refused cat: the tile read "—" for a patient
  // with a competing antigen continuously available, and appendix C got the same fact
  // right in words. So the tile says the WORD, not a dash: a reader who takes nothing
  // else from this cell must not take "none" from it.
  // AND "NOT STATED" IS A FACT ABOUT THE DOCUMENT, NOT ABOUT THE ANIMAL (B-532, cold-read
  // blocking). Round 6 fixed the dash on the off-list-bowl branch and left the fallback saying
  // "Not stated · see the diet-trial block below" — which, in a four-tile row where every other
  // tile is a number, scans as *nothing to report*. The cold read lifted exactly that off the
  // completed-trial artifact, on the report where a clean-looking page is the whole hazard.
  // Every branch now names the WORLD: what could not be established, and why.
  if (t.arrangementExposures.length > 0) {
    return tile('Not countable', '', `Off-diet exposures<br/>off-list food was continuously available &mdash; see below`)
  }
  if (t.intakeNotDirectlyObserved) {
    return tile('Not countable', '', `Off-diet exposures<br/>food was free-fed &mdash; intake not directly observed`)
  }
  // CUL-3119 (cold read): a scan stops here, so an unknown exposure is named on the tile.
  const unknown = unclassifiableSplit(t).bowls
  if (unknown.length > 0) {
    // Adversarial pass 2 (QUIET): a short events pull makes it a floor here too, as on the headline.
    return tile(
      `${shortEventsPull(snap) ? '≥' : ''}${unknown.length}`,
      '<small>&nbsp;unknown</small>',
      `Off-diet exposures<br/>mixed bowl${unknown.length === 1 ? '' : 's'} with a food missing from the record ${dayListText(
        unknown.map((b) => dayKeyOfIndex(b.dayIndex)),
      )} &mdash; appendix&nbsp;C`,
    )
  }
  return tile('Not established', '', `Off-diet exposures<br/>no clean-elimination statement is made &mdash; see below`)
}

/**
 * The no-trial / symptom-monitoring tiles (R2-2): episodes-since-onset · trajectory · days-since ·
 * off-diet. Each tile degrades gracefully when there is no primary symptom (a calm no-symptom
 * monitoring report), so the row is always four filled tiles, never a broken grid.
 */
function monitoringTiles(snap: ReportSnapshot): string[] {
  const ag = snap.atAGlance
  const ps = snap.symptoms[0] ?? null
  const tiles: string[] = []

  // Tile 1 — episodes since onset. An onset-scoped denominator, not the window: for a mid-window
  // onset (Nyx: ~46 of 91 days) the window denominator dilutes the rate a vet actually reads.
  if (ps && ag.sinceOnsetDays !== null) {
    // Same class as the trial tile's count (CUL-2101): the since-onset days run to the window end,
    // so a tail nobody logged is named here. Tile 3 beside it carries the logged-day coverage.
    const tail = unloggedTailOf(ag)
    tiles.push(
      tile(
        `${ps.count}`,
        `<small>&nbsp;/&nbsp;${ag.sinceOnsetDays}&nbsp;d</small>`,
        `${h(symptomLabel(ps.type))} since onset<br/>on ${num(ps.symptomDays)} of ${num(ag.sinceOnsetDays)} days${
          tail === null ? '' : `<br/>${nothingLoggedFor(tail)}`
        }`,
      ),
    )
  } else {
    tiles.push(
      tile(
        `${ag.totalSymptomIncidents}`,
        `<small>&nbsp;/&nbsp;${ag.windowDays}&nbsp;d</small>`,
        `Symptom events<br/>none logged in this window${(() => {
          // CUL-2101: "none logged" over a stretch nobody logged anything is the same quiet read.
          const tail = unloggedTailOf(ag)
          return tail === null || tail.after === null ? '' : `<br/>${nothingLoggedFor(tail)}`
        })()}`,
      ),
    )
  }

  // Tile 2 — trajectory (first half → last half). When the early window is sparsely logged the
  // apparent acceleration is partly an artifact of WHEN logging started, so co-locate that caveat
  // (R2-6) rather than let "2 → 20" read as a clean worsening it can't support.
  //
  // THIS TILE AND THE SYMPTOM PANEL READ THE SAME `trendHalves` (B-532). They did not, and the
  // adversarial pass executed what that cost: the first cut migrated the panel and left this tile
  // on the old `mid * 7` bucket split, so on a fully-logged 36-day `since_visit` window — the
  // DEFAULT basis for the monitoring wedge this tile exists for — page 1 printed "3 → 3" while
  // the panel two inches below printed "first 18 d 1 → last 18 d 5". Same symptom, same window,
  // one page, and the prominent number was the reassuring one. A swept comparison put the two
  // partitions in disagreement on 337 of 393 window lengths. The bias had not been removed, it
  // had been relocated — so the fix is one shared derivation, not two corrected copies.
  const halves = ps?.trendHalves ?? null
  if (ps && halves) {
    const { days, firstCount, lastCount } = halves
    // The same predicate the panel uses, from the same helper — including its denominator, which
    // is where the second break was: this site compared a NEW-partition numerator against an
    // OLD-partition floor, which both lost a caveat at 90 days and printed a false "6 of 21 d".
    const sparse = trendSparseCaveat(halves, ag)
    // The panel's thin-week rule, from the same helper (CUL-1995): a fall across an under-logged
    // week is withheld here too, or the prominent tile would keep the number the panel refuses.
    const thin = trendThinWeeks(halves)
    const thinSub =
      thin?.mode === 'disclose'
        ? `<br/>includes a week logged on under ${SYMPTOM_WEEK_MIN_LOGGED_DAYS} days`
        : ''
    const sub =
      sparse?.side === 'early'
        ? `early window sparsely logged (${num(ag.firstHalfLoggedDays)} of ${num(days)} d)`
        : `first ${num(days)}&nbsp;d &rarr; last ${num(days)}&nbsp;d`
    tiles.push(
      // HR-7 (CUL-676): "Entries", not "Episodes". These are trendHalves counts, incremented
      // per minute-deduped ROW in the same loop as the §3.5 aggregate — so this tile and the
      // trend panel 250 lines below print the SAME numbers, and until this fix they disagreed
      // about the noun on one page. B-532's whole point was that these two must not diverge.
      thin?.mode === 'withhold'
        ? tileHtml(
            `<span class="arw">not compared</span>`,
            `Entries, first vs last half<br/>${thinWeekList(thin.weeks)}`,
          )
        : tileHtml(
            `${firstCount} <span class="arw">&rarr;</span> ${lastCount}`,
            // The last half runs to the window end, so a fall across a tail nobody logged is named
            // on the tile that prints it (CUL-2101, adversarial pass 2).
            `Entries, first &rarr; last half<br/>${sub}${thinSub}${(() => {
              const tail = unloggedTailOf(ag)
              return tail === null ? '' : `<br/>${nothingLoggedFor(tail)}`
            })()}`,
          ),
    )
  } else {
    tiles.push(weightTile(snap))
  }

  // Tile 3 — days since the most recent episode. ADVERSARIAL GUARD (spec §5.3 / this PR's gate):
  // a gap must NEVER read as recovery. Always framed "not recovery"; when the gap spans days that
  // were mostly unlogged, the logged-day coverage is disclosed so the gap is not mistaken for a
  // real symptom-free stretch (absence of a logged episode is not evidence the sign resolved).
  if (ps && ag.daysSinceLastEpisode !== null) {
    const dsl = ag.daysSinceLastEpisode
    const logged = ag.loggedDaysSinceLastEpisode ?? 0
    // Three registers, so the caveat strength SCALES with the recovery-misread risk (adversarial
    // residual — the old logic gave the biggest, best-logged gap the THINNEST disclaimer):
    //   under-logged gap → show the coverage (it may be a logging gap, not a real absence);
    //   long gap (≥14 d) → the most emphatic "not evidence the signs resolved";
    //   short well-logged gap → the plain non-recovery framing.
    const guard =
      dsl >= 3 && logged < dsl
        ? `${num(logged)} of the last ${num(dsl)} days logged — not recovery`
        : dsl >= 14
          ? `a gap is not evidence the signs resolved`
          : `not a measure of recovery`
    // "entry" for the same HR-7 reason — `daysSinceLastEpisode` here is derived from the last
    // deduped ROW's onset, not from a chained episode. The DAY is almost always identical, so
    // this is a wording fix rather than a number fix; it is made anyway because the whole
    // point of the ruling is that the two words stop being interchangeable.
    tiles.push(tile(`${dsl}`, `<small>&nbsp;d</small>`, `Since the most recent entry<br/>${guard}`))
  } else {
    tiles.push(coverageTile(ag))
  }

  // Tile 4 — off-diet load.
  tiles.push(offDietTile(snap))
  return tiles
}

function tile(value: string, small: string, label: string): string {
  return `<div class="tile"><div class="v num">${h(value)}${small}</div><div class="l">${label}</div></div>`
}

/** Like tile(), but the value is pre-built HTML (built ONLY from numbers + safe entities, never owner text). */
function tileHtml(valueHtml: string, label: string): string {
  return `<div class="tile"><div class="v num">${valueHtml}</div><div class="l">${label}</div></div>`
}

/** §3.4 weight tile (the story's change / single reading / empty) — shared by both tile sets. */
function weightTile(snap: ReportSnapshot): string {
  // CUL-2026 cold read: with a Weight flag the tile states the flag's change, never a calmer one
  // of its own, on the line a vet scans first.
  const flag = weightFlagOf(snap)
  if (flag) {
    const d = Math.round((flag.latest.kg - flag.highBefore.kg) * 100) / 100
    const lb = Math.round((kgToLbsNum(flag.latest.kg) - kgToLbsNum(flag.highBefore.kg)) * 10) / 10
    return tile(
      signedKgText(d),
      `<small>&nbsp;kg</small>`,
      `Weight ${
        weightSinceFlag(flag, snap)
          ? `from ${fmtDayYear(flag.highBefore.day)} to ${fmtDayYear(flag.latest.day)}`
          : `since ${fmtDayYear(flag.highBefore.day)}`
      } (${lb > 0 ? '+' : ''}${num(lb.toFixed(1))}&nbsp;lb)<br/><b>see the Weight flag</b>`,
    )
  }
  if (snap.weight.isEmpty) {
    return tile('—', '', `Weight<br/>no weigh-ins yet — a useful trend to log`)
  }
  // IN-WINDOW only: the tile speaks for this window, so its LATEST end must be a reading inside it.
  // weight.latest may be a stale, out-of-window reading — the Weight block discloses it as "(before
  // this window)", but a bare tile cannot carry that caveat (code-review find). The HIGHER end may
  // sit before the window: it is a date, named on the tile (C-37), never a count.
  const tr = snap.weight.trend
  const c = snap.weight.change
  const inWindow = tr !== null && c !== null && c.latest.day >= snap.scope.startDate && c.latest.day <= snap.scope.endDate
  if (inWindow && c.highBefore && c.deltaKg !== null) {
    // CUL-2286 (VR2-6) / CUL-2326 — the story's change at the stored 2 dp, so a 0.04 kg loss
    // prints "-0.04", never "-0.0"; and its WHOLE percent with no floor, so a 2 kg cat's 0.14 kg
    // loss states its 7% (B-495: `-0.3 kg` is species-blind). Descriptive, never reassuring.
    const noise = weightNoiseCaveatShows(c, snap) ? ' &middot; inside a home scale&rsquo;s noise' : ''
    const pct =
      c.deltaKg === 0 ? 'no change' : `<b>${c.pct !== null && c.pct >= 1 ? `&asymp;${c.pct}%` : 'under 1%'} of body weight</b>`
    return tile(
      signedKgText(c.deltaKg),
      `<small>&nbsp;kg</small>`,
      `Weight since ${fmtDayYear(c.highBefore.day)} (${signedLbText(c)})<br/>${pct}${noise} &middot; descriptive`,
    )
  }
  const kg = inWindow ? c.latest.kg : tr?.latestKg ?? null
  return kg === null
    ? tile('—', '', `Weight<br/>no reading in this window`)
    : tile(kg.toFixed(2), `<small>&nbsp;kg</small>`, `Latest weigh-in (${num(kgToLbsNum(kg).toFixed(1))}&nbsp;lb)<br/>single reading — no trend yet`)
}

/** §3.4 logging-coverage tile — shared by both tile sets. */
function coverageTile(ag: AtAGlance): string {
  return tile(`${ag.loggedDays}`, `<small>&nbsp;/&nbsp;${ag.windowDays}</small>`, `Days with any log<br/>gaps could mask events`)
}

/**
 * R2-2 treats & table-food tile — leads with the total treat COUNT (the exposure magnitude a vet
 * weighs), not the distinct-item count. On the first artifact the tile led with "2 distinct", which
 * undersold a 343-feeding load until the sub-label was read (cold-read NIT).
 *
 * MONITORING TILE SET ONLY (`monitoringTiles` is the no-trial branch), and R2 is why the label no
 * longer says "off-diet load": on a report with no trial there is no diet to be off, so the phrase
 * imports a verdict from a comparison that was never made. The tile names what it counts. Under a
 * trial the corresponding tile is `trialTiles`' exposure tile, which is a different measurement
 * against a real allowed list.
 */
function offDietTile(snap: ReportSnapshot): string {
  const treats = snap.diet.treats
  const hf = snap.diet.humanFood
  // CUL-3172 (QUIET): over a short events pull each number is a floor, and a zero is not an absence.
  const floor = eventFloor(snap)
  const mark = eventFloor(snap, '≥')
  if (treats.count > 0) {
    const hfBit = hf.count > 0 ? ` &middot; table food ${floor}${num(hf.days)} d` : ''
    return tile(`${mark}${treats.count}`, `<small>&nbsp;treats</small>`, `Treats &amp; table food<br/>${floor}${num(treats.distinctItems)} distinct${hfBit}`)
  }
  if (hf.count > 0) {
    return tile(`${mark}${hf.count}`, `<small>&nbsp;feedings</small>`, `Table food<br/>on ${floor}${num(hf.days)} day${hf.days === 1 ? '' : 's'}`)
  }
  // Record-scoped (R2): a statement about what is in the log, not a claim that nothing was fed.
  // CUL-3119 (cold read): the missing food in a bowl could have been either.
  // Cold read 2: a dash over the bowl scans as nothing, so the bowl takes the value, as on the trial tile.
  const unknown = noTrialUnknownBowlDays(snap)
  if (unknown.length > 0) {
    return tile(
      `${mark}${unknown.length}`,
      '<small>&nbsp;unknown</small>',
      `Treats &amp; table food<br/>${floor ? `none ${NOT_READ_IN_FULL}` : 'none recorded in this window'} &middot; mixed bowl${unknown.length === 1 ? '' : 's'} with a food missing from the record ${dayListText(unknown)}`,
    )
  }
  return tile('—', '', `Treats &amp; table food<br/>${floor ? `none ${NOT_READ_IN_FULL}` : 'none recorded in this window'}`)
}

function symptomTrend(snap: ReportSnapshot): string {
  if (snap.symptoms.length === 0) {
    return `
  <div class="sec">
    <h2>Symptom frequency &amp; trend</h2>
    <div class="empty">No symptom events were logged in this window. Absence of a log is not evidence a symptom did not occur.</div>
  </div>`
  }
  const panels = snap.symptoms.map((s) => symptomPanel(s, snap)).join('')
  // One legend line for the intervention markers on the charts (R2-6), ABOVE the first
  // chart that uses it (CUL-982 item 4): it sat after the charts, in the lightest grey on the
  // page, and the cold read nearly missed it. It names each mark with its exact date, because
  // the mark itself is week-granular (B-496) and the date has to live somewhere the reader
  // meets the mark; "Reading the trend" below still carries the timing and the co-attribution
  // caution. Only shown when there is at least one marker to explain.
  //
  // R-14 (CUL-291) extends it with the stops. The gate is the SAME predicate the chart draws on
  // and the count below switches on, which is what keeps B-599's rule in both directions: the
  // legend can neither explain a mark the charts do not carry, nor leave one unexplained.
  //
  // Each entry names only the dates that are actually MARKED. A pre-window start is deliberately
  // not repeated here — its "from <date>, before this window" belongs to the prose below; this
  // line exists to tell a reader what the verticals in front of them mean.
  //
  // The gate is per-MARK, not per-change: a change whose only in-window end is undeclared draws
  // only its start, so `markedSpan` names only its start, and a change that draws nothing at all
  // is not in this list. B-599's rule runs in both directions — the legend may not explain a line
  // the page does not carry, nor leave one it does carry unexplained.
  const marked = windowChangesOf(snap)
    .filter((c) => (c.bucketIndex !== null && c.startDate !== null) || drawsStopMark(c))
    .map((c) => ({ c, at: (c.bucketIndex !== null ? c.startDate : null) ?? c.endInWindow ?? '' }))
    .sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0))
  const markerLegend =
    marked.length > 0
      ? `<div class="chartlegend">${MARK_KEY_START} A dashed vertical marks the <b>week</b> a treatment or diet change started; ${MARK_KEY_STOP} a flat-headed vertical marks the <b>week</b> one stopped: ${marked
          .map(({ c }) => `${legendLabel(c)}${markedSpan(c)}`)
          .join('; ')}. Timing and overlap are in &ldquo;Reading the trend&rdquo; below.</div>`
      : ''
  return `
  <div class="sec">
    <h2>Symptom frequency &amp; trend</h2>
    ${markerLegend}
    ${panels}
    ${readingTheTrend(snap)}
  </div>`
}

/**
 * IS THIS DELTA AN ARTEFACT OF WHEN THE OWNER WAS LOGGING? — one derivation, two call sites.
 *
 * Both the page-1 trajectory tile (`monitoringTiles`) and the symptom panel print this
 * comparison, and B-532's first cut migrated only the panel: the tile kept the old bucket split
 * AND compared a new-partition numerator against an old-partition floor. The result was a page
 * that disagreed with itself about direction, with the reassuring number in the prominent slot.
 * Keeping the predicate here is what stops the next change from correcting one copy again.
 *
 * Direction matters. A RISE over an unlogged EARLY window is an artefactual worsening (R2-6). A
 * FALL over an unlogged LATE window is an artefactual *improvement*, which is the direction that
 * ends a diet trial early and sends a sick animal home — the cold read produced exactly that: a
 * cat's vomiting read "first 14 d 4 → last 18 d 1" over a late window holding 5 logged days,
 * because the owner stopped logging the day the trial stopped.
 *
 * THE FLOOR IS `logged * 3 <= days`, i.e. "a third or less of the half was logged" — stated as
 * integer arithmetic rather than as `< ceil(days/3)`, because the ceiling form lost the caveat at
 * a boundary. Executed: a 90-day record with 15 of 45 late logged days and a 3× apparent
 * improvement caveated on `main` (old floor `ceil(48/3) = 16`) and stopped caveating under the
 * new equal halves (`15 < ceil(45/3) = 15` is false). A guard whose whole purpose is the
 * reassuring direction may not get quieter as a side effect of fixing the arithmetic beside it.
 */
function trendSparseCaveat(
  halves: NonNullable<SymptomAggregate['trendHalves']>,
  ag: AtAGlance,
): { side: 'early' | 'late' } | null {
  const sparse = (loggedDays: number): boolean => loggedDays * 3 <= halves.days
  if (halves.lastCount > halves.firstCount && sparse(ag.firstHalfLoggedDays)) return { side: 'early' }
  if (halves.lastCount < halves.firstCount && sparse(ag.secondHalfLoggedDays)) return { side: 'late' }
  return null
}

/**
 * AN UNDER-LOGGED WEEK INSIDE A HALF (CUL-1995) — one derivation, the panel and the tile.
 *
 * The chart now refuses to draw a `0` for a week logged on fewer than
 * `SYMPTOM_WEEK_MIN_LOGGED_DAYS` days, and the half trend above it was still counting such a week
 * as a measured absence: the demo record's "1 → 3" rested on a first half holding Sep 20–26,
 * logged on 2 of 7 days, which a vet read as "the vomiting began on the new diet".
 *
 * Direction decides what it costs (PM ruling, 2026-10-19). A FALL across a thin week is the
 * reassuring misread — it can be less logging, not fewer entries — so the pair is withheld. A
 * RISE or a flat pair keeps its numbers, because a rise is never hidden, and names the week so
 * the reader sees how thin that half's baseline is. `trendSparseCaveat` still fires beside it:
 * that one is a whole-half density threshold, this is a week the chart itself would not read.
 */
function trendThinWeeks(
  halves: NonNullable<SymptomAggregate['trendHalves']>,
): { mode: 'withhold'; weeks: ThinWeek[] } | { mode: 'disclose'; first: ThinWeek[]; last: ThinWeek[] } | null {
  const { first, last } = halves.thinWeeks
  if (first.length === 0 && last.length === 0) return null
  if (halves.lastCount < halves.firstCount) {
    // A week straddling the middle sits in both lists; name it once.
    const weeks = [...first, ...last.filter((w) => !first.some((f) => f.startDate === w.startDate))]
    return { mode: 'withhold', weeks }
  }
  return { mode: 'disclose', first, last }
}

/** "Sep 20 – Sep 26 had a log on 2 of 7 days" (or "…, which had…" after "includes"), up to two
 *  weeks, then the count of the rest. */
function thinWeekList(weeks: ThinWeek[], form: 'clause' | 'which' = 'clause'): string {
  const shown = weeks
    .slice(0, 2)
    .map(
      (w) =>
        `${h(fmtDay(w.startDate))} &ndash; ${h(fmtDay(w.endDate))}${form === 'which' ? ', which' : ''} had a log on ${num(
          w.loggedDays,
        )} of ${num(w.days)} days`,
    )
  const rest = weeks.length - shown.length
  return shown.join('; ') + (rest > 0 ? `; and ${num(rest)} more week${rest === 1 ? '' : 's'} logged on under ${SYMPTOM_WEEK_MIN_LOGGED_DAYS} days` : '')
}

function symptomPanel(s: SymptomAggregate, snap: ReportSnapshot): string {
  // The first-vs-last delta, over EQUAL-LENGTH halves computed in report.ts (B-532).
  //
  // It used to be derived here, from the weekly buckets, and weekly buckets do not halve a
  // window: `mid = floor(nBuckets/2)` gave a first half of `mid × 7` days and a last half of
  // everything else, so the LATE window was systematically the longer one — by up to 6 days
  // normally, and 7-vs-1 on a nine-day report. Two raw counts over unequal exposures are not
  // a comparison, and the bias has a direction: a longer late window inflates the late count
  // and understates a real fall. The cold read found it flattening a 44% improvement in
  // episode rate, and on a diet trial "no improvement" is the reading that ends the diet.
  //
  // The halves and `atAGlance.firstHalfLoggedDays` / `secondHalfLoggedDays` now come from ONE
  // partition, so the sparse-logging caveat can never qualify a split other than the one it
  // is printed under.
  const halves = s.trendHalves
  let deltaHtml = ''
  if (halves) {
    const { days, firstCount, lastCount } = halves
    const sparse = trendSparseCaveat(halves, snap.atAGlance)
    const caveat =
      sparse?.side === 'early'
        ? `<div class="delta-caveat">early window sparsely logged (${num(snap.atAGlance.firstHalfLoggedDays)} of ${num(
            days,
          )}&nbsp;d)</div>`
        : sparse?.side === 'late'
          ? `<div class="delta-caveat">later window sparsely logged (${num(
              snap.atAGlance.secondHalfLoggedDays,
            )} of ${num(days)}&nbsp;d) &mdash; a fall here may be less logging, not fewer entries</div>`
          : ''
    // THE EXPOSURE RIDES THE DELTA ITSELF (B-532, cold-read round 7). The per-half logged-day
    // counts were in the subnote under the chart, and round 7 found the gap that leaves: on the
    // completed-trial artifact "last 28 d 3" counted seven days nobody observed, three
    // centimetres above a chart that had just refused to draw a bar for that same week. The
    // sparse caveat does not fire at 21-of-28 and should not — that is not a sparse record —
    // but the headline number still absorbed an unobserved week into an improvement, on the one
    // report where improvement is the whole story. A threshold cannot carry this; the
    // denominator has to travel with the count.
    const obs = (n: number): string => (n < days ? ` <span class="conf">${num(n)} logged</span>` : '')
    // ── THE EXCLUDED MIDDLE DAY, WHEN IT CARRIES EVIDENCE (B-600, cold read r13) ──
    //
    // On an odd window the middle day is in neither half, which is right: handing the
    // spare day to one side reintroduces the bias equal halves exist to remove. It is
    // only right while the comparison cannot contradict the total. Rendered: a 31-day
    // window whose ONE symptom event fell on the median day printed "first 15 d 0 →
    // last 15 d 0" three centimetres under "1 / 31 d" — the delta had swallowed 100%
    // of the evidence, and two zeroes read as no episodes.
    //
    // The day is neither given to a half nor hidden: it is named beside the
    // comparison, which is C5's disclose-don't-adjudicate applied to a denominator.
    // Silent when it carries nothing, so it never fires on the majority of reports.
    const mid =
      halves.middleCount > 0 && halves.middleDate
        ? `<div class="delta-caveat">${num(halves.middleCount)} on ${h(
            fmtDay(halves.middleDate),
          )} &mdash; the middle day of an odd window, counted in the total above and in neither half</div>`
        : ''
    const thin = trendThinWeeks(halves)
    if (thin?.mode === 'withhold') {
      // The whole-half caveat still prints when it fires; the week list then carries no second
      // copy of its "less logging" clause.
      deltaHtml = `<div class="delta">first ${num(days)}&nbsp;d vs last ${num(days)}&nbsp;d not compared</div><div class="delta-caveat">${thinWeekList(
        thin.weeks,
      )}${
        sparse?.side === 'late' ? '' : ' &mdash; a fall across such a week may be less logging, not fewer entries'
      }</div>${mid}${caveat}`
    } else {
      const thinBit =
        thin?.mode === 'disclose'
          ? [
              thin.first.length > 0 ? `the first half includes ${thinWeekList(thin.first, 'which')}` : '',
              thin.last.length > 0 ? `the later half includes ${thinWeekList(thin.last, 'which')}` : '',
            ]
              .filter((x) => x !== '')
              .map((x) => `<div class="delta-caveat">${x}</div>`)
              .join('')
          : ''
      deltaHtml = `<div class="delta">first ${num(days)}&nbsp;d${obs(
        snap.atAGlance.firstHalfLoggedDays,
      )} <b class="num">${firstCount}</b> &rarr; last ${num(days)}&nbsp;d${obs(
        snap.atAGlance.secondHalfLoggedDays,
      )} <b class="num">${lastCount}</b></div>${mid}${caveat}${thinBit}`
    }
  }
  // NAME THIS ELEMENT'S OWN PARTITION, AND ITS EXPOSURE. The cold read counted four different
  // day-groupings on one page (the window, the weekly bars, these halves, and the trial's own
  // halves) with only the bars dated — so a reader comparing "first 21 d 11" against the chart
  // had no way to know which days it covered. The dates are stated where the numbers are.
  //
  // THE LOGGED-DAY COUNTS RIDE WITH THEM, and that is the part doing clinical work. Equal
  // calendar days are not equal EXPOSURE: 11 episodes over 23 well-logged days against 5 over
  // 23 days the owner logged half as often is not an improvement, and the `days/3` sparse
  // caveat is a coarse threshold that stays silent across most of that range. C5's remedy
  // applies here exactly as it does to the trial's symptom trend — DISCLOSE the density beside
  // the count rather than adjudicate it, so a reader can see whether the two halves are
  // comparable instead of trusting that a threshold would have told them.
  const halvesBit = halves
    ? ` · trend halves: ${h(fmtRange(halves.firstStartDate, halves.firstEndDate))} (${num(
        snap.atAGlance.firstHalfLoggedDays,
      )} of ${num(halves.days)} d logged) vs ${h(fmtRange(halves.lastStartDate, halves.lastEndDate))} (${num(
        snap.atAGlance.secondHalfLoggedDays,
      )} of ${num(halves.days)} d logged)`
    : ''
  const markers = windowChangesOf(snap)
  return `
    <div class="trend">
      <div class="top">
        <div class="who">${h(symptomLabel(s.type))} <span class="win num">${h(fmtDay(snap.scope.startDate))} &rarr; ${h(
    fmtDay(snap.scope.endDate),
  )}</span></div>
        <div class="big">
          <div class="n num">${s.count}<small>&nbsp;${s.count === 1 ? 'entry' : 'entries'}&nbsp;/&nbsp;${s.windowDays}&nbsp;d</small></div>
          ${deltaHtml}
        </div>
      </div>
      ${symptomChart(s, markers, snap.scope.endDate)}
      <div class="subnote">${num(s.symptomDays)} of ${num(s.windowDays)} days had an entry · ${num(
    s.loggedDays,
  )} of ${num(s.windowDays)} days logged${halvesBit}${
    s.lateLogged
      ? ` · ${num(s.lateLogged.count)} of ${num(s.count)} logged ${lateLagPhrase(s.lateLogged, 'd')} after the time given`
      : ''
  }.</div>
    </div>`
}

/**
 * The `Reading the trend` note (§3.5, GP-0) — the single highest-consequence misread
 * to prevent. Names EVERY concurrent confound (diet + drug + supplement + free-fed)
 * with its start date, states the co-attribution caution, and calls out logging gaps.
 */
function readingTheTrend(snap: ReportSnapshot): string {
  const changes = windowChangesOf(snap)
  const gapDays = snap.atAGlance.windowDays - snap.atAGlance.loggedDays
  const gapBit =
    gapDays > 0
      ? ` Nothing was logged on ${num(gapDays)} of ${num(
          snap.atAGlance.windowDays,
        )} days, which could mask events on those days.`
      : ''

  if (changes.length === 0) {
    return `
    <div class="callout">
      <span class="k">Reading the trend</span>
      Read the trend by how often entries occur across the window.${gapBit}</div>`
  }

  // Split real in-window CHANGES (something started or stopped mid-window — a dated event with a
  // chart marker) from STANDING context (a diet/regimen present across the whole window, no
  // in-window transition). A standing maintenance diet is NOT a "change" — it is the constant
  // backdrop the trend can't be cleanly attributed against; framing it as a change was the
  // "why call free-feeding an intervention" complaint (PM #6 / B-233). A pre-window drug that
  // ran throughout, or one that STOPPED mid-window (a dated transition), still counts as a change.
  //
  // The split switches on `isWindowChange` — the SAME call the chart draws its markers from and
  // the legend gates on (R-14). Before it, this filter and the chart's marker filter were two
  // hand-kept statements of one rule, and they had already drifted: a drug that started before
  // the window and stopped inside it was counted here and drawn by nothing, so the sentence
  // claimed a change the chart above it did not show. Because `standing` is now the predicate's
  // complement rather than a second filter, the two can no longer disagree either.
  const started = changes.filter((c) => isWindowChange(c))
  const standing = changes.filter((c) => !isWindowChange(c))
  const parts: string[] = []
  if (started.length > 0) {
    // changeTiming carries the dated transition ("started <date>" / "started <date>, stopped
    // <date>" / "until <date>") — the real in-window change the marker points at.
    const list = started.map((c) => `${changeLabel(c)} (${changeTiming(c, eventFloor(snap))})`).join('; ')
    const s = started.length > 1
    parts.push(`<b>${s ? `${num(started.length)} changes` : 'One change'} overlap${s ? '' : 's'} this window:</b> ${list}.`)
  }
  if (standing.length > 0) {
    // changeTiming renders "ongoing since <date>" for a recorded start (a pre-window steroid) and
    // "ongoing, start not recorded" for a free-fed diet whose only date is a first-food-log, not a
    // real diet start (B-233) — so a maintenance diet is framed as standing context, never a change.
    const list = standing.map((c) => `${changeLabel(c)} (${changeTiming(c, eventFloor(snap))})`).join('; ')
    // "Present during this window" — NOT "across this whole window": a free-fed diet renders
    // null-start (its logged date is unreliable), so a positive full-span duration claim would
    // over-state the data and, for a genuine mid-window free-fed switch the app can't distinguish,
    // could let a vet dismiss a real trigger as "always there" (adversarial direction-of-error).
    parts.push(`<b>Present during this window:</b> ${list}.`)
  }
  // ONE co-attribution caution, keyed to the TOTAL confounder count — a diet PLUS a standing
  // steroid is two things the trend can't be cleanly attributed to, even though only one "changed".
  const caution =
    changes.length > 1
      ? ` A shift in signs over this period <b>cannot be attributed to any one of them alone</b> — they overlap in time.`
      : ` A shift in signs over this period <b>cannot be attributed to it alone</b> while it overlaps.`
  // THE STOP MARKER CARVES OUT AN APPARENTLY DE-CONFOUNDED STRETCH, AND THE CAUTION'S OWN
  // RATIONALE TELLS A SHARP READER THE PROHIBITION LAPSES THERE (cold read, blocking). "They
  // overlap in time" was true of the whole window while the chart drew only starts; it is not
  // true after a withdrawal, and R-14's entire purpose is to make that withdrawal visible. The
  // reading it invites — steroid off May 14, signs stayed low, so the diet is carrying it — is
  // wrong for reasons this report documents elsewhere and the trend section never surfaced: a
  // course stopped on a date does not stop acting on it, and the exposure behind it may itself
  // be thin. So the caveat is stated where the marker is, and only when one is drawn. It REFUSES
  // an attribution rather than making one — no sentence here says what the fall means.
  //
  // TWO REVIEWS CONVERGED ON THE FIRST WORDING AND BOTH WERE RIGHT. It read "One of them ending
  // …" directly after a caution that says "attributed to IT ALONE" on a set of ONE — a reader
  // looks for the other agents and finds none named. And at N=1 the claim it makes is the wrong
  // one: with a single intervention the post-withdrawal stretch is a ZERO-agent period, so "not
  // a single-agent period" is true only on a technicality and reads as "something else is still
  // running", which the page has just denied. The live hazard at every N is CARRYOVER — a course
  // stopped on a date does not stop acting on it — and that was the one claim the sentence did
  // not make, while the comment above named carryover as its reason. So the warrant is stated,
  // and the sentence is coherent at one agent or many.
  //
  // A withdrawn PERMISSION does not fire it. A treat leaving a trial's allowed list is not an
  // agent with an effect to outlast, and calling it one is the exposure reading this pass
  // removed from every other surface.
  const withdrawal = started.some((c) => drawsStopMark(c) && c.kind !== 'diet_allowed')
    ? ` An intervention ending inside this window does not divide it: its effect can outlast its last day.`
    : ''
  return `
    <div class="callout">
      <span class="k">Reading the trend</span>
      ${parts.join(' ')}${caution}${withdrawal}${gapBit}</div>`
}

/**
 * The honest timing clause for a concurrent intervention (adversarial findings): "started
 * <date>" in-window (with a chart marker); "ongoing since <date>" / "ongoing (start not
 * recorded)" for a standing one still active at the window end; "until <date>" when it stopped
 * mid-window — so a completed trial or a finished course is never mislabelled present-tense.
 */
function changeTiming(c: ConcurrentChange, floor: string): string {
  const start = c.startDate ? h(fmtDay(c.startDate)) : null
  const end = c.endInWindow ? h(fmtDay(c.endInWindow)) : null
  // A PERMISSION IS NOT AN EXPOSURE (R-14 adversarial finding 5 + the cold read). A row on the
  // trial's allowed list records that a food became permitted, not that it was fed — the count
  // of feedings is §7's, and may be zero. "Started" over that row manufactures the appearance of
  // a food challenge with a negative result over zero trials, which a vet can rationally read as
  // "those were fine, keep them" — and if that food is the trigger, the next real feeding is an
  // unrecorded relapse. So this lane gets its own verb and never borrows the exposure one.
  // CUL-2512: a first logged feeding, and how often it was logged here. "First logged" is the
  // record's, never a claim the food was never fed before (C-37: scoped to what was read).
  // CUL-3172 (QUIET): the days are events, so `floor` is "at least " over a record read in part.
  if (c.kind === 'new_food') {
    const fed = c.fedDays !== undefined ? `; logged as fed on ${floor}${num(c.fedDays)} day${c.fedDays === 1 ? '' : 's'} in this window` : ''
    return `first logged ${start}, none earlier in the record this report read${fed}`
  }
  if (c.kind === 'diet_allowed') {
    if (!c.ongoing) return end ? `permitted ${start} to ${end}` : `permitted from ${start}`
    return end ? `permitted before this window, until ${end}` : `permitted before this window`
  }
  // AN END THE OWNER NEVER DECLARED IS NOT A STOP. An ad-hoc course's span ends at its last
  // logged dose, so an owner who keeps giving a drug and stops logging it produces the same
  // value as one who stopped it — and §4.4's lifetime table, over the same rows, prints exactly
  // that distinction ("a course shown with no end date is one whose end the owner never
  // recorded, not one still under way"). This is the sentence that has to agree with it.
  const stopClause = (d: string): string => (c.endIsDeclared ? `stopped ${d}` : `last dose logged ${d}`)
  if (!c.ongoing) {
    // An ad-hoc drug whose record reaches before this window (CUL-2440) did not START here: its
    // first dose in the window did. Saying "started" dated it eleven weeks late on the live record.
    if (c.recordStart && start) {
      const first = `first dose in this window ${start}; ${recordSinceBit(c.recordStart, true)}`
      return end ? `${first}; ${stopClause(end)}` : first
    }
    // Started in-window.
    return end ? `started ${start}, ${stopClause(end)}` : `started ${start}`
  }
  // Started before the window (or unrecorded start). SAME ASSUMPTION AS THE WEIGHT
  // STRIP'S (B-600 round 11), and the same fix in waiting: `ongoing` here means the
  // course had no in-window start, which on a past-closing window does not prove it
  // began before the window either. `start` is rendered when known, so the ambiguity is
  // confined to the unrecorded-start branch — named rather than left as a silent
  // assumption, and left for the pass that has an artifact exercising it (no fixture
  // pairs a hand-picked past window with a medication course).
  if (end) {
    const tail = c.endIsDeclared ? `until ${end}` : `last dose logged ${end}`
    return start ? `from ${start}, before this window, ${tail}` : tail
  }
  return start ? `ongoing since ${start}` : 'ongoing, start not recorded'
}

/**
 * The legend's label — kind FIRST, so "afoxolaner (NexGard) (medication)" never happens (the
 * R-11 cold read's double parenthetical): "the medication afoxolaner (NexGard) on Jun 5".
 * `changeLabel` keeps the kind-after form for the "Reading the trend" note, where the label is
 * the subject of a clause.
 */
function legendLabel(c: ConcurrentChange): string {
  switch (c.kind) {
    case 'diet_trial':
      return `the trial diet ${h(c.label)}`
    case 'medication':
      return `the medication ${h(c.label)}`
    // CUL-2480 instance 2: "supplement" is how the owner filed it, not a drug class (cetirizine is
    // an antihistamine), so it is never said bare.
    case 'supplement':
      return `${h(c.label)} (entered as a supplement)`
    case 'free_fed':
      return `free-fed ${h(c.label)}`
    case 'diet_allowed':
      return `the allowed food ${h(c.label)}`
    case 'new_food':
      return `the food ${h(c.label)}, first logged in this window`
  }
}

/**
 * The dates the chart legend names for one intervention — ONLY the ones a mark was drawn for
 * (R-14). A pre-window start has no vertical, so printing it here would send a reader looking
 * for a line that is not on the chart; its real timing is one paragraph down in "Reading the
 * trend", which is the surface that owns the full span.
 */
function markedSpan(c: ConcurrentChange): string {
  const start = c.bucketIndex !== null && c.startDate !== null ? h(fmtDay(c.startDate)) : null
  // `drawsStopMark`, so the legend and the chart cannot disagree about what is on the page: an
  // undeclared end draws no glyph, so it is named here by nothing either. Its date still reaches
  // the reader, in "Reading the trend", with the verb the record supports.
  const stop = drawsStopMark(c) ? h(fmtDay(c.endInWindow as string)) : null
  // The enumeration hangs off a sentence whose only verbs are "started" and "stopped", so a bare
  // " on Jun 8" after a permission row is read as "Dentastix started Jun 8" — which the report's
  // own page 1 refutes ("1 was fed before that food was permitted"). The verb comes with it.
  if (c.kind === 'new_food') return start ? `, from ${start}` : ''
  if (c.kind === 'diet_allowed') {
    if (start && stop) return `, permitted ${start} to ${stop}`
    if (start) return `, permitted from ${start}`
    return stop ? `, permit ended ${stop}` : ''
  }
  // The marker sits on the first dose IN this window; an ad-hoc drug's record can reach further
  // back (CUL-2440), and the legend must not read the marker as its start.
  const firstHere = c.recordStart ? ` (its first dose in this window; ${recordSinceBit(c.recordStart, true)})` : ''
  if (start && stop) return ` from ${start}${firstHere} to ${stop}`
  if (start) return ` on ${start}${firstHere}`
  return stop ? `, stopped ${stop}` : ''
}

function changeLabel(c: ConcurrentChange): string {
  switch (c.kind) {
    case 'diet_trial':
      return `the trial diet (${h(c.label)})`
    case 'medication':
      return `${h(c.label)} (medication)`
    case 'supplement':
      return `${h(c.label)} (entered as a supplement)`
    case 'free_fed':
      return `free-fed ${h(c.label)}`
    case 'diet_allowed':
      // Named for the PERMISSION, not the diet: "the trial diet (Greenies)" would be a false
      // sentence about a treat, and the §7 allowed list is where the vet meets this food again.
      return `${h(c.label)} (an allowed food)`
    case 'new_food':
      return `${h(c.label)} (a food first logged in this window)`
  }
}

/** "none has" / "1 has" / "N have" — the assessed-count subject, agreeing at zero and one. */
function legibleReadCount(n: number): string {
  if (n === 0) return 'none has'
  return `${num(n)} ${n === 1 ? 'has' : 'have'}`
}

/** Vomit characteristics (§3.6) — assessed denominators + present-only blood/foreign. */
/**
 * CUL-2390 instance 2 — the not-a-clearance caveat beside a PRESENT finding. One finding shown
 * (foreign material, say) used to drop the caveat for the other (blood), even with most incidents
 * unread. The sentence is scoped to what is not listed, so it never asserts an absence and never
 * becomes a "0 of N"; its reasons are the nothing-seen branch's, word for word.
 */
// The cold read on the first cut: a caveat naming only bleeding left the OTHER finding (a foreign
// body beside a blood flag, or blood beside a foreign-material flag) unguarded, and nothing tied it
// to the incidents nobody read. So it covers every finding, and names the unread count when there is
// one. A zero is never printed: "0 of 7 … no legible read" would put a "0 of" beside a finding.
function notListedCaveat(unread: number, total: number, noun: string, reasons: string): string {
  const unreadBit =
    unread > 0
      ? ` ${num(unread)} of ${num(total)} ${noun}${total === 1 ? '' : 's'} had no legible read.`
      : ''
  return `What is not listed here is <b>not</b> a clearance for any finding.${unreadBit} ${reasons}`
}
const vomitNotListedCaveat = (unread: number, total: number) =>
  notListedCaveat(
    unread,
    total,
    'incident',
    'A photo cannot exclude bleeding or a swallowed object, digested (coffee-ground) blood photographs poorly, and these are AI reads.',
  )
const stoolNotListedCaveat = (unread: number, total: number) =>
  notListedCaveat(
    unread,
    total,
    'stool event',
    'A photo cannot exclude bleeding or mucus, digested (melena) blood darkens the whole stool rather than showing as red, and these are AI reads. Fresh blood or dark tarry stool warrants a vet conversation regardless of a photo.',
  )

export function vomitCharacteristics(snap: ReportSnapshot, ptr: SectionPointers = V1_SECTION_POINTERS): string {
  const p = snap.vomitPhenotype
  if (!p) return ''
  const assessed = p.assessedCount
  const barSegs = CONTENTS_ORDER.filter((c) => p.contentsMix[c] > 0)
  let mixHtml = ''
  let keyHtml = ''
  // One category is a count, not a chart (CUL-993 A.6, the stool strip's rule applied here).
  const singleCategory = barSegs.length === 1
  if (assessed > 0 && barSegs.length > 0) {
    mixHtml = barSegs
      .map((c, i) => {
        const gray = GRAY_RAMP[i % GRAY_RAMP.length]
        // White text on the two darkest fills (index 0–1), ink on the lighter rest — keeps the
        // segment-count label above the WCAG-AA contrast floor on the lightened ramp (code-reviewer).
        const light = i >= 2
        return `<div class="seg" style="flex:${p.contentsMix[c]};background:${gray}${light ? ';color:#16181d' : ''}">${
          p.contentsMix[c]
        }</div>`
      })
      .join('')
    keyHtml = barSegs
      .map(
        (c, i) =>
          `${
            singleCategory ? '' : `<span class="sw" style="background:${GRAY_RAMP[i % GRAY_RAMP.length]}"></span>`
          }${h(contentsLabel(c))} &times;${p.contentsMix[c]}`,
      )
      .join('&nbsp;&middot;&nbsp; ')
    // CUL-2412 instance 1: the bar spans the full width over the legible reads only, under a line
    // that counts every incident. The key now names the bar's own population first.
    keyHtml = `Contents, from ${assessed === 1 ? 'the one legible read' : `the ${num(assessed)} legible reads`}: ${keyHtml}`
  } else {
    mixHtml = `<div class="seg" style="flex:1;background:#c7c9ce;color:#16181d">no legible read yet</div>`
  }

  // Consistency: name the most-common deterministically (no average). On a TIE for the
  // top count, say so rather than picking one — asserting "most often foamy" when foamy
  // and watery are 2–2 is a false majority (cold-read).
  // CUL-2412 instance 3: a tally, every value with its count, never "most often X" (which dropped
  // the minority reading a vet needs), over the field's own denominator (`distributionBit`'s rule).
  // 'unsure' is the model declining to read the field, never a consistency (the colour tally drops it
  // in report.ts); it is left out here and its read out of the denominator.
  const consistDist = Object.fromEntries(Object.entries(p.consistencyDistribution).filter(([k]) => k !== 'unsure'))
  const consistReads = Object.values(consistDist).reduce((a, b) => a + b, 0)
  const consistBit = distributionBit(
    consistDist,
    `Consistency, from ${consistReads === 1 ? 'the one read' : `the ${num(consistReads)} reads`} where it was legible:`,
    (k) => k.replace(/_/g, ' '),
  )

  // COLOUR, TALLIED — the field the box was aggregating everything BUT (CUL-981). It sits here,
  // beside the blood caveat, because that is the sentence a clinician reads immediately before
  // reaching for colour; scattered across appendix A it had to be tallied by eye. A tally, never a
  // finding: no rank, no flag, no colour-derived verdict, and nothing downstream reads it.
  const colourReads = Object.values(p.colourDistribution).reduce((a, b) => a + b, 0)
  const colourBit = distributionBit(
    p.colourDistribution,
    `Colour, from ${colourReads === 1 ? 'the one read' : `the ${num(colourReads)} reads`} where it was legible:`,
    (k) => VOMIT_COLOUR_LABEL[k] ?? k.replace(/_/g, ' '),
  )

  // The four-state denominator disclosure (§5.10) — kept distinct, never collapsed.
  const noPhoto = p.totalIncidents - p.withAnalysis
  const stateBits: string[] = []
  if (p.states.uncertain) stateBits.push(`${p.states.uncertain} uncertain`)
  if (p.states.failed) stateBits.push(`${p.states.failed} not read (analysis did not complete)`)
  if (p.states.pending) stateBits.push(`${p.states.pending} still processing`)
  if (noPhoto > 0) stateBits.push(`${noPhoto} with no photo read on record`)
  const stateDisclosure = stateBits.length ? ` (${stateBits.join(', ')})` : ''
  const denom = `Across ${p.totalIncidents === 1 ? 'the' : 'all'} ${num(p.totalIncidents)} vomiting incident${
    p.totalIncidents === 1 ? '' : 's'
  }; ${legibleReadCount(assessed)} a legible AI read${stateDisclosure}.${consistBit}${colourBit}${
    ptr.eventLog === null ? '' : ` Per-incident detail in ${ptr.eventLog}.`
  }`

  // COLLAPSE THE EMPTY BLOCK TO A LINE (B-502). With nothing photographed the section said
  // "no photo" three ways — a lead describing a read that never happened, a chart-shaped grey
  // "no legible read yet" bar, and a Blood & foreign block repeating it a third time — ~100
  // words and a quarter page to carry one fact. It collapses to a single note: the denominator
  // (which already discloses the without-a-photo count, §5.10) plus the caveat, and the heading
  // drops its "Automated photo analysis" tag, which advertised a feature this instance never used.
  //
  // THE "NOT A CLEARANCE" CAVEAT STAYS, WORD FOR WORD (B-494). On the artifact where nothing was
  // read it is the only thing keeping the section's silence from reading as a negative result:
  // absence of a photo is not absence of blood. Only the triple repetition of "no photo" goes.
  if (p.withAnalysis === 0) {
    return `
  <div class="sec">
    <h2>Vomit characteristics</h2>
    <p class="note"><b>No photo of any incident was read, so the automated blood and foreign-material check had nothing to look at and could not flag either.</b> ${denom} <b>Not a clearance:</b> a photo cannot exclude bleeding, digested (coffee-ground) blood photographs poorly, and these are AI reads &mdash; if blood or foreign material <b>is</b> seen in any incident, that incident leads the flags for review at the top of the report.</p>
  </div>`
  }

  // Present-only blood/foreign (§5.9).
  const blood = p.bloodPresent
  const foreign = p.foreignPresent
  let sideHtml = ''
  if (blood.length === 0 && foreign.length === 0) {
    // With ZERO legible photos, "not seen in the legible photos" is vacuously true (cold-read NIT) —
    // say plainly that there was nothing to read; the "not a clearance" caveat carries either way.
    const openLine =
      assessed > 0
        ? '<b>Not seen</b> in the legible photos.'
        : '<b>No photos were legible</b> for a blood or foreign-material read.'
    sideHtml = `
      <div class="limit">
        <span class="h">Blood &amp; foreign material</span>
        ${openLine} This is <b>not</b> a clearance — a photo cannot exclude bleeding, digested (coffee-ground) blood photographs poorly, and these are AI reads. If blood or foreign material <b>is</b> seen in any incident, that incident leads the flags for review at the top of the report.
      </div>`
  } else {
    const lines: string[] = []
    if (blood.length > 0) {
      const dates = blood.map((b) => `${fmtLocalDay(b.occurredAt, snap.timezone)} (${b.kind === 'fresh_red' ? 'fresh red' : 'coffee-ground'})`).join(', ')
      lines.push(`<b>Possible blood — ${num(blood.length)} incident${blood.length === 1 ? '' : 's'}:</b> ${h(dates)}.`)
    }
    if (foreign.length > 0) {
      const dates = foreign.map((fo) => fmtLocalDay(fo.occurredAt, snap.timezone)).join(', ')
      lines.push(`<b>Possible foreign material — ${num(foreign.length)} incident${foreign.length === 1 ? '' : 's'}:</b> ${h(dates)}.`)
    }
    sideHtml = `
      <div class="present">
        <span class="h">Present findings</span>
        ${lines.join('<br/>')}<br/>Shown because present. ${aiBadge()} ${
      blood.length > 0 || foreign.length > 0 ? 'These lead the flags for review above.' : ''
    }<br/>${vomitNotListedCaveat(p.totalIncidents - assessed, p.totalIncidents)}
      </div>`
  }

  // The photo-present body (the no-photo case returned above, collapsed to a line). B-532's
  // no-chart-furniture rule is now structural: with zero legible photos the section never
  // reaches this bar at all, so there is no grey "no legible read yet" stand-in to mistake
  // for a finding.
  const body = `<div>
        ${singleCategory && assessed > 0 ? '' : `<div class="barmix">${mixHtml}</div>`}
        <div class="mixkey">${keyHtml}<br/>${denom}</div>
      </div>`
  return `
  <div class="sec">
    <h2>Vomit characteristics <span class="aitag">Automated photo analysis &middot; owner-reviewable</span></h2>
    <p class="note lead">Colour, contents, and consistency are read automatically from the photo the owner took of each incident, then aggregated below &mdash; a read the owner has corrected counts the same as one they have not. Each read is shown for the owner to confirm; none carries a diagnosis or a verdict on a single incident.</p>
    <div class="pheno">
      ${body}
      ${sideHtml}
    </div>
  </div>`
}

/**
 * The same distribution, TALLIED rather than ranked — `lead: a ×6 · b ×1 · c ×1.`
 *
 * WHY NOT A MAJORITY LINE (CUL-981; the stool and consistency lines followed, CUL-2412). A modal line states a majority, which is a claim about
 * which reading dominates; the colour tally is explicitly forbidden from ranking, interpreting or
 * flagging, and "was most often tan" is a ranking with the other three readings deleted. A vet
 * reaching for colour after the blood caveat wants the whole spread — one green in nine is the
 * datum, and it is exactly the datum a modal sentence drops. So this prints every entry with its
 * count, ordered by count and then by key so the same distribution always renders identically.
 *
 * THE CALLER STATES THE TALLY'S OWN DENOMINATOR, and the first cut did not (Dr. Chen, cold read).
 * Leaning on the neighbouring "6 have a legible AI read" worked only because 4+1+1 happened to sum
 * to 6 — the reader was RECONSTRUCTING the denominator, and the reconstruction breaks silently the
 * moment a read is legible for contents and not for colour. Per-read legibility and per-field
 * legibility are different denominators; this one names the field's. Empty ⇒ ''.
 */
function distributionBit(dist: Record<string, number>, lead: string, label: (k: string) => string): string {
  const entries = Object.entries(dist).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
  if (entries.length === 0) return ''
  const bits = entries.map(([k, n]) => `${h(label(k))} &times;${num(n)}`).join(' &middot; ')
  return ` ${lead} ${bits}.`
}

/**
 * Stool characteristics (§3.7). Owner-described normal/loose bar (always) + the automated photo
 * read (§3.4, PR 7) when any stool incident had a legible AI read: Bristol consistency + colour
 * descriptively over the assessed set, and blood/mucus PRESENT-only (§5.9 — never "0 of N"), with
 * the four-state denominator disclosure (§5.10). Mucus is surfaced but framed as monitor-tier, not
 * an escalation (D5). When no stool photo was read, the pre-AI-source limitation note stands.
 */
export function stoolCharacteristics(snap: ReportSnapshot, ptr: SectionPointers = V1_SECTION_POINTERS): string {
  const st: StoolCharacteristics | null = snap.stool
  if (!st) return ''
  const allCats = [
    { n: st.normalCount, label: 'Normal / formed', bg: '#5f636c' },
    { n: st.looseCount, label: 'Loose / watery', bg: '#1a1c22' },
  ]
  const cats = allCats.filter((c) => c.n > 0)
  // A PROPORTION BAR OF ONE CATEGORY IS A NUMBER, NOT A CHART (CUL-993 A.6). With one category
  // the strip drew a full-width black bar labelled "1" over "Loose / watery ×1" — a distribution
  // with no second part, which three cold-read lenses each named. One category prints as its
  // count line; the swatch goes with the bar it keyed.
  const single = cats.length === 1
  // CUL-2390 instance 3 — A SHARE NEEDS A COUNTED DENOMINATOR. Normal stools are logged now and
  // then, so "Normal ×7 · Loose ×5" from 12 logs in 30 days drew a bar that read as "mostly
  // formed" when it is a share of LOGS, not of stools passed. Below one normal stool a day across
  // the window the bar goes and the two numbers print as counts, with the reason beside them. The
  // adversarial pass found the floor alone still drew a 60 / 40 bar from normal logs bunched onto
  // 12 of 30 days, so any day with no log at all also drops it: a share is drawn only when every
  // day carries some log (of any kind; `loggedDays` is not a stool-day count, so stools bunched
  // onto some of those days can still draw a bar, which errs toward a larger loose share) and the
  // normal logs reach one a day. Both conditions only remove the bar.
  const countsOnly = st.normalCount < st.windowDays || st.loggedDays < st.windowDays
  const noBar = single || countsOnly
  const barHtml = noBar
    ? ''
    : `<div class="barmix">${cats
        .map((c) => `<div class="seg" style="flex:${c.n};background:${c.bg}">${c.n}</div>`)
        .join('')}</div>`
  // BOTH categories always, a zero included (cold read round 2): "Loose / watery ×1" alone
  // could be one loose stool of one or of forty, and those are opposite consults. A zero here
  // is a count of the owner's normal-stool logs, stated as a count beside its sibling — not a
  // present-only category and not a clearance.
  // CUL-1978 — A ZERO IS ONLY A COUNT WHEN SOMEONE WAS COUNTING. "Loose / watery ×0" from two
  // stool logs in twenty-seven days read as a clean bowel record; it is two looks. Fewer stool
  // logs than days in the window cannot assess diarrhea, so the page says that and drops the
  // zero. A loose count above zero always prints: it is a finding at any density.
  const thinStool = st.looseCount === 0 && st.total < st.windowDays
  const thinLead = thinStool
    ? `<b>Stool logged ${num(st.total)} time${st.total === 1 ? '' : 's'} in ${num(st.windowDays)} days &mdash; not enough to assess diarrhea.</b> `
    : ''
  const keyLine =
    thinLead +
    allCats
      .filter((c) => !(thinStool && c.n === 0))
      .map((c) => `${noBar ? '' : `<span class="sw" style="background:${c.bg}"></span>`}${c.label} &times;${c.n}`)
      .join('&nbsp;&middot;&nbsp; ') +
    (countsOnly && st.total > 0
      ? '<br/>Normal stools are logged now and then, so a count here is a count of logs, not a share of stools passed.'
      : '')

  // CUL-1658 (FAB PR-29c) — the day a normal stool got its own shortcut in the owner's fan, when
  // it reaches into the window. Easier logging moves what gets RECORDED, not what the pet did, so
  // the normal count and the normal to loose ratio can shift across that date for no clinical
  // reason; the report cannot see that from the rows, so it says so beside them. It DISCLOSES and
  // never adjusts: the counts above are untouched.
  //
  // THE LAST SENTENCE IS THE ONE THAT PROTECTS THE PATIENT, and it names BOTH directions. Loose
  // stool had its own entry before and after, so a RISE in loose stools cannot come from this
  // change; a FALL can, because a borderline stool that once took the only cheap door (Loose) can
  // now take Normal (adversarial F1). The cold read (round 2) found a rise-only sentence left an
  // observed 4 → 2 fall reading as improvement, so the fall is said plainly. Never "the loose count
  // is unaffected"; never "one tap" (each half of the split pill opens a confirm, F4). Year stamped
  // once, only when it differs from the window's (CUL-69). One idea per line, so a 60-second scan
  // meets the change, then each period's counts, then the direction of the bias.
  const shortcutTail =
    '<br/>Loose stools had their own entry throughout, so a rise in loose stools is not explained by this change, but a fall may partly reflect borderline stools now logged as normal.'
  const ns = st.normalShortcut
  const nsDay = (iso: string) => h(fmtLocalDayScoped(iso, snap.timezone, snap.scope.endDate))
  // Ruling 1a (PM, 2026-10-09): the counts on each side of the day, beside the pooled ones, so
  // the ratio is read inside each logging regime. Loose first: it is the count a vet reads across
  // the date. The day string is decided ONCE and reused, so the head and both labels carry the
  // same year decision (CUL-69).
  const period = (label: string, p: StoolPeriodCounts) =>
    `<br/>${label} (${num(p.loggedDays)} of ${num(p.days)} day${p.days === 1 ? '' : 's'} had any log): loose &times;${num(
      p.loose,
    )} &middot; normal &times;${num(p.normal)}`
  const splitLine = (day: string, sp: StoolShortcutSplit | null) =>
    sp ? `${period(`Before ${day}`, sp.before)}${period(`From ${day}`, sp.from)}` : ''
  const changeLine = !ns
    ? ''
    : ns.kind === 'on'
    ? `<br/><b>Logging changed on ${nsDay(ns.at)}:</b> the owner's app added a dedicated normal-stool entry, so normal stools before that date are under-recorded and the normal to loose ratio is not comparable across it.${splitLine(nsDay(ns.at), ns.split)}${shortcutTail}`
    : ns.kind === 'since'
    ? `<br/><b>Logging changed ${ns.exact ? 'on' : 'by'} ${nsDay(ns.at)}, before this window:</b> the owner's app added a dedicated normal-stool entry. Within this window the counts are comparable; against a report covering any period before ${nsDay(ns.at)}, which under-records normal stools, the normal ${countsOnly ? 'count' : 'share'} here will look better from the change alone.${shortcutTail}`
    : ns.kind === 'between'
    ? `<br/><b>Logging changed between ${nsDay(ns.from)} and ${nsDay(ns.to)}:</b> the owner's app added a dedicated normal-stool entry in that span (the phone's and the server's clocks disagree on the day), so normal stools before it are under-recorded and the normal to loose ratio is not comparable across it.${shortcutTail}`
    : ns.kind === 'by'
    ? `<br/><b>Logging changed on or before ${nsDay(ns.at)}:</b> by that date the owner's app had added a dedicated normal-stool entry, so normal stools earlier in this window are likely under-recorded and the normal to loose ratio is not comparable across it.${shortcutTail}`
    : ns.kind === 'spans'
    ? `<br/><b>Logging changed, date not fixed:</b> the owner's app added a dedicated normal-stool entry at a date the record cannot place within this window, so the normal to loose ratio may not be comparable across it.${shortcutTail}`
    : `<br/><b>Logging change not checked:</b> whether the owner's app added a dedicated normal-stool entry during this window could not be read, so the normal to loose ratio may shift for that reason. If it did, a fall in loose stools may partly reflect borderline stools now logged as normal.`

  const ai = st.ai
  // CUL-2412 instance 2: the heading is the owner-logged bar's, so it always says owner-described.
  // The AI badge used to replace it whenever any stool photo was read, which put the owner's own
  // normal / loose counts under "Automated photo analysis". The badge now heads the photo-read line.
  const aiTag = `<span class="aside">${num(st.total)} stool event${st.total === 1 ? '' : 's'} · owner-described</span>`

  // The right-hand column: present-only blood/mucus when a photo was read; else the pre-AI limitation.
  let sideHtml: string
  if (!ai) {
    sideHtml = `
      <div class="limit">
        <span class="h">Blood &amp; mucus</span>
        <b>No photos were read</b> for a blood or mucus finding. This is <b>not</b> an exam finding — large-bowel signs like fresh blood or mucus are not reliably owner-detected without a photo or a fecal check. Absence here is not evidence of their absence.
      </div>`
  } else if (ai.bloodPresent.length === 0 && ai.mucusPresent.length === 0) {
    const openLine =
      ai.assessedCount > 0
        ? '<b>Not seen</b> in the legible photos.'
        : '<b>No photos were legible</b> for a blood or mucus read.'
    sideHtml = `
      <div class="limit">
        <span class="h">Blood &amp; mucus</span>
        ${openLine} This is <b>not</b> a clearance — a photo cannot exclude bleeding, digested (melena) blood darkens the whole stool rather than showing as red, and these are AI reads. Fresh blood or dark tarry stool warrants a vet conversation regardless of a photo.
      </div>`
  } else {
    const lines: string[] = []
    if (ai.bloodPresent.length > 0) {
      // Anatomy correct PER KIND (vet-report-cold-read PR 7): fresh_red = haematochezia (lower-GI);
      // dark_tarry = melena, digested blood (often UPPER-GI). Never a blanket "large-bowel" claim —
      // that inverts the anatomy for melena. Trailing sentence stays anatomy-neutral.
      const dates = ai.bloodPresent
        .map((b) => {
          const kind = b.kind === 'fresh_red'
            ? 'fresh red — haematochezia, a lower-GI sign'
            : b.kind === 'dark_tarry'
            ? 'black / tarry — possible melena, digested blood (often upper-GI)'
            : 'subtype unread'
          return `${fmtLocalDay(b.occurredAt, snap.timezone)} (${kind})`
        })
        .join(', ')
      lines.push(
        `<b>Possible blood — ${num(ai.bloodPresent.length)} incident${
          ai.bloodPresent.length === 1 ? '' : 's'
        }:</b> ${h(dates)}. A stool red flag — worth a vet conversation, and it leads the safety flags at the top of this report.`,
      )
    }
    if (ai.mucusPresent.length > 0) {
      const dates = ai.mucusPresent.map((m) => fmtLocalDay(m.occurredAt, snap.timezone)).join(', ')
      // Surfaced, never dropped, present-only, and never glossed (CUL-2390, PM ruling (a),
      // 2026-11-02, superseding D5's "common and often benign" framing for this sentence): one
      // unconfirmed AI read cannot carry a reassurance, and the mucus can sit days before a
      // fresh-blood read in a large-bowel picture. Not bolded as a red flag either; the line
      // says only what the record shows.
      lines.push(
        `<b>Mucus — ${num(ai.mucusPresent.length)} incident${
          ai.mucusPresent.length === 1 ? '' : 's'
        }:</b> ${h(dates)}. Shown because present.`,
      )
    }
    // CUL-2390 instance 2: a present finding is not a clearance for the rest. With mucus shown
    // and most photos unread, nothing said blood was not excluded; the nothing-seen branch's
    // caveat now prints here too, scoped to what is not listed (never "not seen", never "0 of N").
    sideHtml = `
      <div class="present">
        <span class="h">Present findings</span>
        ${lines.join('<br/>')}<br/>${aiBadge()}<br/>${stoolNotListedCaveat(ai.totalIncidents - ai.assessedCount, ai.totalIncidents)}
      </div>`
  }

  // The automated descriptive line (Bristol + colour + four-state denominator), when a photo was read.
  let aiLine = ''
  if (ai) {
    // CUL-2412 instances 3 and 4: every Bristol type and colour TALLIED with its count over the
    // field's own reads (a modal "most often Type 6" hid the one Type 7, red-streaked stool), and the
    // line counted over the PHOTOGRAPHED events, never "all 12 stool events": that pooled normal
    // and loose logs into one denominator under a counts-only line, inviting a share.
    const tally = (dist: Record<string, number>, field: string, label: (k: string) => string): string => {
      const reads = Object.values(dist).reduce((a, b) => a + b, 0)
      return distributionBit(dist, `${field}, from ${reads === 1 ? 'the one read' : `the ${num(reads)} reads`} where it was legible:`, label)
    }
    const bristolBit = tally(ai.consistencyDistribution, 'Consistency', (k) => BRISTOL_LABEL[k] ?? k.replace(/_/g, ' '))
    const colourBit = tally(ai.colourDistribution, 'Colour', (k) => STOOL_COLOUR_LABEL[k] ?? k.replace(/_/g, ' '))
    const noPhoto = ai.totalIncidents - ai.withAnalysis
    const stateBits: string[] = []
    if (ai.states.uncertain) stateBits.push(`${ai.states.uncertain} uncertain`)
    if (ai.states.failed) stateBits.push(`${ai.states.failed} not read (analysis did not complete)`)
    if (ai.states.pending) stateBits.push(`${ai.states.pending} still processing`)
    const stateDisclosure = stateBits.length ? ` (${stateBits.join(', ')})` : ''
    aiLine = `<br/><span class="aitag">Automated photo analysis &middot; owner-reviewable</span> Photo reads cover ${num(ai.withAnalysis)} of the ${num(
      ai.totalIncidents,
    )} stool event${ai.totalIncidents === 1 ? '' : 's'}${noPhoto > 0 ? ` (${num(noPhoto)} with no photo read on record)` : ''}; of those, ${legibleReadCount(
      ai.assessedCount,
    )} a legible AI read${stateDisclosure}.${bristolBit}${colourBit} Bristol type is the AI's read of the photo, for the owner to confirm; it is not a diagnosis.`
  }

  return `
  <div class="sec">
    <h2>Stool characteristics ${aiTag}</h2>
    <div class="pheno">
      <div>
        ${barHtml}
        <div class="mixkey">${keyLine}${changeLine}<br/>Owner-described${
    // C-3: a coverage density beside a count is the UN-LOGGED days only, and nothing when
    // fully covered. "Owner-described over 43 of 46 days logged" read as a stool denominator
    // (the R-11 cold read: one loose stool out of forty-three), when 43/46 was record coverage.
    // …and it says what the coverage is OF (cold read round 2): beside "1 stool event" a bare
    // "3 of 46 days had no log" implied 43 days of stool coverage, when the record has no
    // per-day stool coverage at all — only days with any log.
    st.windowDays - st.loggedDays > 0
      ? `; nothing of any kind was logged on ${num(st.windowDays - st.loggedDays)} of ${num(
          st.windowDays,
        )} days, so a stool on those days is not in this count`
      : ''
  }.${
    ptr.eventLog === null
      ? ' Normal stools are counted from the owner\'s logs, not itemised.'
      : ` Loose-stool events are itemised in the symptom log (${ptr.eventLog}); normal stools are counted from the owner's logs, not itemised.`
  }${aiLine}</div>
      </div>
      ${sideHtml}
    </div>
  </div>`
}

/**
 * Distinct food-item labels, capped, with an honest "+N more" (never a silent truncation).
 * Human food is logged per-feeding, so four table-scraps of the same item would otherwise
 * render "Ground beef, Ground beef, Ground beef, Ground beef" — a broken-looking list that
 * makes a vet discount the page (cold-read + adversarial finding A6). The count/days stay on
 * the line; this only collapses the ITEM list to what's distinct.
 */
function distinctLabels(items: ReadonlyArray<{ label: string | null }>, cap: number): string {
  const seen: string[] = []
  for (const it of items) {
    const l = it.label ?? 'item'
    if (!seen.includes(l)) seen.push(l)
  }
  const shown = seen.slice(0, cap).map((l) => h(l)).join(', ')
  return seen.length > cap ? `${shown} +${seen.length - cap} more` : shown
}

/** Diet, feeding, medications & supplements (§3.8) — B-040, B-102, B-117, timing. */
export function dietMeds(snap: ReportSnapshot): string {
  const d: DietSummary = snap.diet
  const left: string[] = []
  const right: string[] = []

  if (d.trial) {
    const t = d.trial
    // Shape ① (§8) — the trial diet is itself carrying an off-trial protein. This is
    // the single finding B-351 exists for: a "duck" elimination food that also lists
    // chicken invalidates the trial, and until the set was captured the vet could only
    // learn it by reading the physical bag in-room. It leads page 1 rather than sitting
    // in an appendix because a 60-second scan that misses it draws a wrong conclusion
    // from every symptom figure below.
    //
    // Present-only and non-causal: it states what the label lists. No asterisk here —
    // the marker is only defined on the appendix sheet, and an unexplained one on page 1
    // is worse than none. Nothing renders when the set is clean OR unread: there is no
    // honest "no contaminants" string, because the commonest reason a set looks clean is
    // that the panel was never captured (D10).
    const breach = trialProteinBreaches(snap)
    const selfContam = breach.inTrialFood
    const contamBits: string[] = []
    if (selfContam.length) {
      contamBits.push(`The trial food&rsquo;s own label also lists ${h(proteinList(selfContam.map(capProtein)))}.`)
    }
    // Shape ② at its worst — a CONTINUOUSLY AVAILABLE off-trial protein (§8). A cold read of
    // an earlier draft concluded "contaminated trial food, fix the treats and re-run" from
    // page 1, when the real answer was that an ad-lib chicken bowl meant the elimination diet
    // was never run at all. That fact was on page 3. An ad-lib competing antigen outranks the
    // discrete exposures below it, so it belongs on the line the trial is described on.
    // The permitted extra, in its own voice and naming its own product. It reads as a
    // fact about the OWNER'S ALLOWED LIST — which is a fact about the vet's own
    // prescribing, and the more actionable of the two findings.
    for (const c of breach.permittedExtras) {
      // ITS OWN POINTER. The shared trailing "Full protein sets in appendix B" was
      // written for a MEAL-FED food, and appendix B's protein table holds only those —
      // so a vet following it to see what else the chew carries lands on a table the
      // chew is not in. An allowed-list treat's set is in appendix C, with its rung.
      contamBits.push(
        c.measuredAgainst === 'trial'
          ? `${h(c.food.label)}, on the allowed list, lists ${h(
              proteinList(c.extraProteins.map(capProtein)),
            )}, which the trial diet does not (its full set is in appendix&nbsp;C).`
          : `${h(c.food.label)}, on the allowed list, also lists ${h(
              proteinList(c.extraProteins.map(capProtein)),
            )} (its full set is in appendix&nbsp;C).`,
      )
    }
    const freeFedOff = breach.freeFed
    if (freeFedOff.length) {
      contamBits.push(
        `${h(proteinList(freeFedOff.map(capProtein)))} ${
          freeFedOff.length === 1 ? 'is' : 'are'
        } also continuously available in a free-fed bowl &mdash; intake not directly observed.`,
      )
    }
    // There is no honest "no contaminants" string — but there IS an honest string for
    // the unread case, and refusing both made page-1 silence mean two opposite things
    // on the report's most-scanned line: "this trial diet is single-protein" and
    // "nobody has read this trial diet's label". A cold read cannot tell them apart,
    // and today the second is the common state (nothing has been re-extracted yet), so
    // silence defaults to the reassuring reading. State the gap instead.
    if (!t.proteinSet.complete) {
      contamBits.push(
        `The trial food&rsquo;s ingredient panel has not been captured, so any protein in it beyond ${
          t.primaryProtein ? h(capProtein(t.primaryProtein)) : 'the one on the front of the pack'
        } is unknown here.`,
      )
    }
    // The claim was promoted to page 1; its provenance must come with it. A vet may change
    // a prescription diet on the strength of "the duck food also lists chicken", and that
    // sentence is an automated read of an owner's photo, not a transcription by a person.
    // NAME WHICH SETS APPENDIX B ACTUALLY HOLDS. It carries the MEAL foods, so the bare
    // pointer was false for exactly the foods the sentence above it is about — an
    // allowed-list treat. Under a trial the allowed list on this page now carries each
    // permitted food's own set, so point there instead of at a table it is not in.
    const setPointer = snap.trial
      ? 'Meal-food protein sets in appendix&nbsp;B; each allowed food&rsquo;s set is on the allowed list above.'
      : 'Full protein sets in appendix&nbsp;B.'
    const contamBit = contamBits.length
      ? ` <b>${contamBits.join(' ')}</b> ${proteinReadCaveat([
          ...(selfContam.length > 0 || !t.proteinSet.complete ? [t.proteinSet.source] : []),
          ...breach.permittedExtras.map((c) => (snap.trial ? permittedSource(snap.trial, c.food.label) : undefined)),
          ...d.freeFed.filter((f) => f.proteinSet.offTrial.length > 0).map((f) => f.proteinSet.source),
        ])} ${setPointer}`
      : ''
    left.push(
      kv(
        'Trial diet',
        `${t.foodLabel ? h(t.foodLabel) : 'Trial diet'}${
          // "(duck)" is the skimmable token, and it reads as a statement of composition —
          // which the very next clause contradicts when the label also lists chicken. Say
          // what the parenthetical actually means in that case: how the food is SOLD.
          t.primaryProtein ? ` (${selfContam.length ? 'labelled ' : ''}${h(t.primaryProtein)})` : ''
        } &middot; ${trialDayPhrase(snap.trial, t.targetDurationDays)} &mdash; coverage, exposures and overlapping medication are in the diet-trial block above.${contamBit}`,
      ),
    )
  } else {
    left.push(kv('Diet', 'No active diet trial in this window — symptom monitoring.'))
  }

  // Feeding: meal completion (meals-only) + free-fed verbatim string (B-040).
  const isFreeFed = d.freeFed.length > 0
  // BOTH INTAKE-FAMILY FLAGS, not only the relative detector (B-494). This guard exists so a
  // grazing cat with NO intake concern is described rather than scored — but the new refusal
  // lane fires on precisely the animal the scored figure is right for, and it was not in the
  // test, so a flagged refusal still got the describe-don't-score framing.
  const hasIntakeFlag = snap.safetyFlags.some(
    (f) => f.kind === 'intake_decline' || f.kind === 'trial_diet_refusal',
  )
  const freeFedLabels = d.freeFed.map((f) => (f.foodLabel ? h(f.foodLabel) : 'free-fed food')).join(', ')
  const feedBits: string[] = []
  if (isFreeFed && !hasIntakeFlag) {
    // R2-3 — a free-fed grazer with NO decline flag: DESCRIBE, don't score. "0 of 25 meals fully
    // eaten" reads as anorexia (feline lipidosis territory) for a cat that grazes across the day;
    // the intake-decline engine fired NO flag, so this is normal grazing. Framing only — the engine
    // and its fully-eaten anchor are untouched (clinical-guardrails floor). The verbatim B-040
    // string stays. If a decline flag WERE present, the else-branch keeps the scored figure and the
    // flag leads the safety band.
    const mc = d.mealCompletion
    // THE ADVERB KEEPS ITS DENOMINATOR (B-532, cold-read finding) — and this is a genuine
    // collision between two cold reads, resolved by keeping BOTH rather than trading one
    // finding for the other.
    //
    // R2-3 won this branch its descriptive framing: "0 of 25 meals fully eaten" reads as
    // anorexia — feline lipidosis territory — for a cat that grazes across the day and whose
    // discrete meals routinely go unfinished, on a record where the intake engine fired no
    // flag at all. That reasoning still holds and the mode word stays.
    //
    // But round 7 found the cost of the adverb ALONE: it was the one page-1 intake statement
    // in the whole document set with no numbers behind it, and it appears only on the report
    // that reads well — the refusing cat got "0 of 38", the well-logged dog "86 of 87", and
    // the clean-looking completed trial got `typically "ate it all"` with the real figure
    // (96 of 98) a page later in appendix E. Vagueness that runs only in the reassuring
    // direction is the exact shape this pass exists to remove.
    //
    // Both, then. The count is stated, and what protects the grazer from it is the sentence
    // it sits inside — "Primarily free-fed … Intake not directly observed" leads, and these
    // meals are explicitly "also". Composition is the guard, as it is on the B-494 band; a
    // number a clinician can check beats an adverb they cannot.
    //
    // A TIE IS SAID, NOT SWALLOWED (CUL-497). The predecessor read a mode that was null on
    // BOTH a tie and an empty set, and rendered silence for both — so an evenly split record
    // was indistinguishable from one nobody had summarised, on the one page-1 intake clause
    // a vet reads for texture. `summariseIntake` separates the two, and the tie renders as
    // the split: it picks no side (breaking it toward the calmer rating would manufacture
    // reassurance the intake floor forbids) and it carries more than the adverb could.
    //
    // THE MEALS LOGGED AND THE MEALS RATED ARE TWO NUMBERS (CUL-1274). This clause printed
    // the rated count as "N meals" and vanished when nothing was rated, so an owner who
    // rated only the meals that went wrong showed a vet 4 meals out of 60, and one who rated
    // none showed no meals at all. Where every meal was rated the two are one number and
    // the clause reads as it always did.
    //
    // A PARTLY RATED RECORD IS ITEMISED, NEVER "TYPICALLY". The adverb states a habit of the
    // pet, and the rated meals are a subset nobody chose at random: rating lapses, and the
    // meals that still get a tap are the ones where something looked off (or, for another
    // owner, the ones that went well). "Typically ate it all" over 4 of 60 is a reassurance
    // the other 56 cannot support, so the ratings go with their counts, which are checkable.
    //
    // THE UNKNOWN LEADS, IN THE VET'S WORDS (cold read). "66 meals logged; 4 rated … 0 of 4
    // fully eaten" scanned as "four bad meals out of 66, so she eats fine": the 62 whose intake
    // nobody recorded were never called unknown on page 1. So the count of the unrecorded comes
    // first, and "rated" (the app's word) becomes "intake recorded".
    //
    // AND THE RATINGS NAME THEIR FOODS (adversarial review, two rounds). The names beside
    // "Also fed as meals" are capped at two and ranked by meals logged, while the ratings pool
    // over every food, so ratings given only to a minor topper read as the staples being eaten
    // (or refused). Where one food carries every rating, that food is named beside them; where
    // several do, each gets its own ratings (`recordedByFood`) and no pooled ratio is printed.
    // The legacy forms stand only where they cannot misattribute: every meal rated, one food.
    const shape = mealIntakeShape(d)
    const intake = mc ? summariseIntake(mc.intakeBreakdown) : { kind: 'none' as const }
    const modeBit = !mc
      ? ''
      : intake.kind === 'typical'
        ? `, typically &ldquo;${h(intakeLabel(intake.rating).toLowerCase())}&rdquo;`
        : intake.kind === 'itemised'
          ? `, ratings: ${intakeRatingList(intake.ratings)}`
          : ''
    const ffRun = mc ? recentNotFullyEatenRun(mc) : 0
    const typically = mc
      ? `${modeBit} &mdash; ${ffRun > 0 ? `<b>the last ${num(ffRun)} rated in a row not fully eaten</b>; ` : ''}${num(mc.finishedMeals)} of ${num(mc.ratedMeals)} fully eaten`
      : ''
    // #8 — NAME the foods fed as meals (e.g. a wet diet) on page 1, not just a bare "N discrete
    // meals": the first real artifact left Nyx's wet food unnamed and cited a non-existent appendix.
    const mealNames = distinctLabels(d.mealItems.map((i) => ({ label: i.foodLabel })), 2)
    const pointer = mealsAppendixPointer(snap)
    const mealsBit =
      shape.kind === 'none'
        ? ''
        : shape.kind === 'legacy'
          ? ` Also fed as meals: ${mealNames} (${num(shape.logged)} meal${shape.logged === 1 ? '' : 's'}${typically}; ${pointer}).`
          : shape.kind === 'byFood'
            ? ` Also fed as meals: ${mealNames} (${shape.head}; ${pointer}). Intake recorded, by food: ${shape.byFood}.`
            : ` Also fed as meals: ${mealNames} (${shape.head}${shape.single ? `; ${shape.single}` : ''}; ${pointer}).`
    feedBits.push(`Primarily free-fed: ${freeFedLabels}. <b>Intake not directly observed.</b>${mealsBit}`)
  } else {
    // The same two numbers and the same attribution (CUL-1274). This line was honest about
    // its population, "N of M RATED meals", but silent about the meals beside it: a record
    // with 60 meals and 4 ratings read as a 4-meal record, and one with no ratings fell
    // through to "No rated meals logged" over 60 meals fed. And it pooled every food's
    // ratings directly under the "Trial diet" row, so a topper refused four times read as the
    // trial diet being left, on a record where the diet was eaten every time anyone looked.
    // The shapes are the free-fed branch's; the fully rated one-food line keeps its words.
    //
    // "Treats + free-fed excluded" is said only of what exists: said of a dog with neither,
    // the cold read took it to mean he had both.
    const mc = d.mealCompletion
    const shape = mealIntakeShape(d)
    const pointer = `Meals are ${mealsAppendixPointer(snap)}.`
    // A treat-format food logged as a meal is in both counts (CUL-1322 item 8), so only the
    // treats NOT among the meals are excluded from them.
    const treatsOutsideMeals =
      d.treats.count - d.mealItems.filter((i) => i.format === 'treat').reduce((a, i) => a + i.count, 0)
    const excludedParts = [treatsOutsideMeals > 0 ? 'treats' : null, isFreeFed ? 'free-fed food' : null].filter(
      (x): x is string => x !== null,
    )
    const excluded = excludedParts.length > 0 ? `; ${excludedParts.join(' and ')} excluded` : ''
    if (shape.kind === 'legacy' && mc) {
      // CUL-1978 — the recent run LEADS, and the window ratio is then named as the window's.
      const run = recentNotFullyEatenRun(mc)
      feedBits.push(
        `${run > 0 ? `<b>The last ${num(run)} rated meals in a row were not fully eaten</b>; ` : ''}${num(mc.finishedMeals)} of ${num(
          mc.ratedMeals,
        )} rated meals fully eaten${run > 0 ? ' over the window' : ''} (owner-observed${excluded}). ${pointer}`,
      )
    } else if (shape.kind === 'byFood') {
      feedBits.push(`${shape.head}. Intake recorded (owner-observed), by food: ${shape.byFood}. ${pointer}`)
    } else if (shape.kind === 'single') {
      feedBits.push(`${shape.head}${shape.single ? `; ${shape.single} (owner-observed)` : ''}. ${pointer}`)
    }
    if (isFreeFed) {
      // §4 / B-040 — the verbatim string, non-negotiable.
      feedBits.push(`Free-fed: ${freeFedLabels}. <b>Intake not directly observed.</b>`)
    }
  }
  if (feedBits.length === 0) feedBits.push('No rated meals logged in this window.')
  left.push(kv('Feeding', feedBits.join(' ')))

  // Off-diet. UNDER A TRIAL the definition belongs to `classifyFeeding` and lives in
  // the block above, so this line must not restate a treat count as if it were the
  // off-diet set — that is the disagreement §7's "one definition of off-diet across
  // page 1, the tile and the appendix" exists to close. On live data the treat count
  // IS the disagreement: 82% of feedings are treats, so the heuristic reports ~530
  // exposures across 645 feedings while the trial's allowed list reports a handful.
  // Human food stays named either way — it is the #1 diet-trial confounder (B-102)
  // and a composition fact about the same feedings, not a rival total.
  const offBits: string[] = []
  if (snap.trial && !snap.trial.allowedSetUnavailable) {
    offBits.push(
      `Defined by this trial&rsquo;s allowed list &mdash; see the diet-trial block above; dates in appendix&nbsp;C.`,
    )
  }
  // NOT UNDER A TRIAL-DERIVED HEADING. This count is WINDOW-scoped, and on a
  // trial-derived report the line two above it has just declared the trial's allowed
  // list to be the definition of off-diet. The adversarial pass produced the
  // contradiction: a 91-day window whose four table-chicken feedings all predate the
  // trial rendered "Human food on 4 days (4 feedings) — the #1 diet-trial confounder"
  // beside a tile reading "All matched the trial diet or a permitted food", pointing
  // at an Appendix C that was empty. It fabricates four contaminations, blames the
  // owner for them (§6.9), and dangles its own cross-reference. Human food inside the
  // trial is already in the trial's exposure count and in Appendix C; human food
  // outside it is not this heading's business.
  if (d.humanFood.count > 0 && !(snap.trial && !snap.trial.allowedSetUnavailable)) {
    const items = distinctLabels(d.humanFood.items, 6)
    // Trial-aware framing (adversarial finding A4): "the #1 diet-trial confounder" is the
    // B-102 wedge phrasing, but it asserts a trial. On a no-trial monitoring report it reads
    // as a self-contradiction ("no diet trial" then "the diet-trial confounder").
    const confounderTag = d.trial ? ' — the #1 diet-trial confounder.' : ' — a common dietary confounder.'
    offBits.push(
      `Human food on ${eventFloor(snap)}${num(d.humanFood.days)} day${d.humanFood.days === 1 ? '' : 's'} (${eventFloor(snap)}${num(
        d.humanFood.count,
      )} feeding${d.humanFood.count === 1 ? '' : 's'}: ${items})${confounderTag}`,
    )
  }
  if (d.treats.count > 0) {
    // Under a trial this is COMPOSITION, not the off-diet total — a permitted treat
    // is a treat, and counting it here as an exposure is exactly what the re-base
    // deleted. The wording says which it is.
    // Same scope mismatch as the human-food line: the count is window-wide while the
    // heading's definition is the trial's. Dropped under a trial-derived report — the
    // trial block carries the feeding total that the exposure count denominates on.
    if (!(snap.trial && !snap.trial.allowedSetUnavailable)) {
      offBits.push(
        `${eventFloor(snap, 'At least ')}${num(d.treats.count)} treat${d.treats.count === 1 ? '' : 's'} (${eventFloor(snap)}${num(d.treats.distinctItems)} distinct). Dates in appendix&nbsp;C.`,
      )
    }
  }
  // ── B-531: THE EMPTY LINE, AND THE HEADING IT SITS UNDER ───────────────────
  //
  // The predecessor of this branch pushed 'None logged in this window.' with a
  // comment asserting it could never be reached under a trial, "because the branch
  // above always pushes a line". The branch above pushes a line when the trial has
  // a USABLE allowed list — and the sub-state where it does not (`allowedSetUnavailable`:
  // a cold cache, a half-hydrated set, a re-photographed bag) is exactly where both
  // of the count lines above are also suppressed. So on a real trial report with a
  // dark permit set, all three branches fell through to the one sentence G2 deletes
  // from the product at every coverage, on every surface. Executed by the pre-ship
  // adversarial chair; the comment was the defect, not the guard.
  //
  // R2 (PM, 2026-07-27): G2's jurisdiction is TRIAL reports — and a no-trial report
  // should not be using "off-diet" vocabulary at all, because there is no diet to be
  // off. So the heading names what the section actually lists, and its empty line is
  // record-scoped under that heading rather than a claim about exposure.
  if (offBits.length === 0) {
    offBits.push(
      snap.trial
        ? 'No allowed-food list is recorded for this trial, so no feeding in this window has been checked against one. The feedings themselves are in appendix&nbsp;C.'
        : shortEventsPull(snap)
          ? `No treats or table food were ${NOT_READ_IN_FULL}. That is not evidence none was fed.`
          : 'No treats or table food are recorded in this window.',
    )
  }
  // CUL-3119 (cold read 2): off a trial, the unknown-exposure bowl is named where treats are.
  if (!snap.trial) {
    const unknown = noTrialUnknownBowlDays(snap)
    if (unknown.length > 0) {
      offBits.push(
        `${shortEventsPull(snap) ? 'At least ' : ''}${num(unknown.length)} mixed bowl${unknown.length === 1 ? '' : 's'} ${dayListText(
          unknown,
        )} held a food missing from the record, so what ${unknown.length === 1 ? 'it' : 'they'} carried is unknown (appendix&nbsp;C).`,
      )
    }
  }
  // THE LABEL FOLLOWS THE SAME TEST THE APPENDIX DOES. Branching on `snap.trial` alone
  // left a dark-permit-set report heading this row "Off-diet" while it pointed at an
  // appendix B-531 had just renamed "Treats & table food during the trial" — page 1
  // disagreeing with its own cross-reference, in the direction this PR set out to fix.
  const offDietDerived = !!snap.trial && !snap.trial.allowedSetUnavailable
  left.push(kv(offDietDerived ? 'Off-diet' : 'Treats &amp; table food', offBits.join(' ')))

  // Medications (B-117) + supplements as concurrent interventions.
  // §7 calls the medication overlap "re-siting, not addition", and it is re-sited —
  // but SPLIT rather than moved wholesale, which is a deliberate deviation worth
  // stating. What moves into the trial block is the OVERLAP FRAMING: which drug, over
  // which span, still running at the window end, and the GI-trial antibacterial note.
  // That is the fact "a derm trial is unreadable" without, and a vet reads it beside
  // the trial's own numbers or not at all. What stays here is per-regimen ADHERENCE —
  // doses given, missed, refused, unconfirmed — which answers a different question
  // (was the drug actually taken?) and would be a regression to drop from page 1 of
  // every trial report. Neither line restates the other.
  const meds = snap.medications.filter((m) => m.overlapsWindow && !m.isSupplement)
  const supps = snap.medications.filter((m) => m.overlapsWindow && m.isSupplement)
  // Ad-hoc / OTC doses with no configured regimen (§3.8 orphan-dose gap). Already window-scoped.
  const unlinked = snap.unlinkedMedications
  if (meds.length === 0 && supps.length === 0 && unlinked.length === 0) {
    // CUL-1978 — "none logged" is the record; whether the pet had any is the owner's answer,
    // and the report never asked. Said so where a vet reads it, so the gap prompts the question.
    right.push(kv('Medication', 'None logged in this window &mdash; not checked with the owner.'))
  }
  for (const m of meds) {
    right.push(kv(h(m.drugName), medicationLine(m)))
  }
  for (const u of unlinked) {
    right.push(kv(h(u.drugName), unlinkedMedLine(u)))
  }
  for (const m of supps) {
    right.push(
      kv(
        'Entered as a supplement',
        // "a concurrent intervention over this window" is self-contained; the old copy claimed
        // "named in the trend note above," but that note only renders when symptom events exist
        // (else it points at nothing) — adversarial finding A1 sibling. The note DOES name every
        // overlapping supplement now, so the phrasing holds when it renders without asserting it.
        `${h(m.drugName)}${m.scheduleNotes ? ` &middot; ${h(m.scheduleNotes)}` : ''} &middot; started ${h(
          fmtDay(m.startedAt),
        )} (owner-reported, OTC)${
          // CUL-2770 — a supplement started from a call names it too (pass 1 residual 4).
          m.sourceContact ? `, ${courseSourceClause(m.sourceContact)}` : ''
        } — a concurrent change over this window.`,
      ),
    )
  }

  // Timing vs symptoms (associational; §3.8).
  right.push(kv('Timing vs symptoms', timingLine(snap.correlation, snap)))

  // Single aligned label column (PM #: the two-column split read as messy, especially with a sparse
  // meds column). One definition-list of Diet · Feeding · Off-diet · Medication · Timing, values
  // aligned off a fixed label gutter — the WSAVA-form register a vet scans top-to-bottom.
  return `
  <div class="sec">
    <h2>Diet, feeding, medications &amp; supplements</h2>
    <div class="kvcol">${left.join('')}${right.join('')}</div>
    <p class="ref">Full event log, diet history, off-diet exposures${
      mealsAppendixVisible(snap) ? ', medications &amp; meals: appendices A&ndash;E' : ' &amp; medications: appendices A&ndash;D'
    }.</p>
  </div>`
}

/**
 * CUL-2770 — "started after the Nov 9 phone consult". The year rule is `courseSourceOf`'s
 * (`stampYear`): outside the window, a window crossing a year, or a course from another year.
 */
function courseSourceClause(src: ContactSource): string {
  return `started after the ${h(src.stampYear ? fmtDayYear(src.date) : fmtDay(src.date))} ${CONSULT_NOUN[src.channel]}`
}

/** A sentence from an owner-typed fragment: trimmed, with one closing full stop when it has none. */
function asSentence(text: string): string {
  return /[.!?]$/.test(text) ? h(text) : `${h(text)}.`
}

/** One row of the contacts list, as the plain-HTML fragment both layouts print. */
export function vetContactRowHtml(r: VetContactRow, stampYear: boolean): string {
  const lead = r.channel === 'in_clinic' ? 'Exam.' : 'Consult, no exam.'
  const parts = [lead]
  if (r.reason) parts.push(asSentence(r.reason))
  if (r.channel === 'in_clinic') {
    const who = [r.clinicName, r.vetName].filter((x): x is string => x !== null).map(h).join(', ')
    if (who) parts.push(`${who}.`)
  }
  // Each name as stored, never re-cased (the record's spelling is the vet's own).
  if (r.started.length > 0) parts.push(`Started: ${r.started.map(h).join(', ')}.`)
  // Documents never render (Vet Files D14); the line says where they are instead.
  if (r.hasDocuments) parts.push(`${DOCUMENTS_NOUN[r.channel]} on the owner&rsquo;s phone, not attached.`)
  const day = stampYear ? fmtDayYear(r.date) : fmtDay(r.date)
  return kv(h(day), `<b>${CHANNEL_KEY[r.channel]}</b> &middot; ${parts.join(' ')}`)
}

/**
 * CUL-2770 (spec §4.7, F1) — "Vet contacts in this period": every exam, call, text and email inside
 * the window, in date order. Empty when the flag is off (no block) or the window holds none, except
 * that a short read says so: an empty list over a pull that did not finish is not "none".
 */
export function vetContactsSection(snap: ReportSnapshot): string {
  const body = vetContactsBody(snap)
  if (body === '') return ''
  return `
  <div class="sec">
    <h2>${VET_CONTACTS_HEADING}</h2>
    ${body}
  </div>`
}

export const VET_CONTACTS_HEADING = 'Vet contacts in this period'

/** The section's body without its heading: v2's Medications sheet prints it under its own. */
export function vetContactsBody(snap: ReportSnapshot): string {
  const b = snap.vetContacts
  if (!b) return ''
  if (b.rows.length === 0 && b.complete) return ''
  const stampYear = snap.scope.startDate.slice(0, 4) !== snap.scope.endDate.slice(0, 4)
  const rows = b.rows.map((r) => vetContactRowHtml(r, stampYear))
  // Names what was short: a contact, a course it started, or the note that documents exist.
  const shortWhat = [
    snap.incompletePulls.includes('vet_contacts') ? 'a contact in this window' : null,
    snap.incompletePulls.includes('medications') ? 'a course a contact started' : null,
    snap.incompletePulls.includes('vet_documents') ? 'a note that the vet sent documents' : null,
  ].filter((x): x is string => x !== null)
  const short = b.complete
    ? ''
    : `<p class="ref">The vet contact record could not be read in full; ${
        shortWhat.length > 0 ? joinList(shortWhat) : 'a contact in this window'
      } may be missing.</p>`
  return `<div class="kvcol">${rows.join('')}</div>${short}`
}

function kv(k: string, v: string): string {
  return `<div class="kv"><span class="k">${k}</span><span>${v}</span></div>`
}

/**
 * The regimen's date clause. A COMPLETED / STOPPED course carries its end date so the meds line and
 * Appendix D agree with the "Reading the trend" callout (which already says "stopped <date>") — a
 * cold-read coherence catch: a vet scanning only the meds column otherwise reads an ended ~2-week
 * course as still-active with an ongoing adherence gap. Still-active regimens read "since <start>".
 */
function regimenDates(m: MedicationAdherence): string {
  if (m.endedAt && (m.status === 'completed' || m.status === 'stopped')) {
    // "end recorded by owner", never "course complete" (CUL-982 item 1): `endRegimen` writes
    // `completed` on every End tap, so the status says the owner RECORDED an end and nothing
    // about whether its doses reached the target. On the cold read's record it printed "course
    // complete" over a course with no dose logged for its final ten days. Not "ended by owner"
    // either (the R-11 cold read): to a vet that reads as "the owner stopped the drug", which
    // on a one-dose, twenty-refusal course tells the opposite clinical story from the truth.
    // What the doses actually covered is the span sentence's to say (`dosingSpan`, CUL-994
    // Part 2), beside this clause.
    const verb = m.status === 'completed' ? ' (end recorded by owner)' : ' (stopped by owner)'
    // Year-stamped (C-19): a regimen's dates are RECORD-scoped — an old completed course is a
    // valid historical confounder and the meds pull is deliberately unbounded — so a year-less
    // pair printed a year-long course as "Jun 20 – Jun 25" and a 2025 course as this year's
    // (adversarial round 2). `fmtRange` stamps the year once per range, never per date.
    return `${h(fmtRange(m.startedAt.slice(0, 10), m.endedAt.slice(0, 10)))}${verb}`
  }
  return `since ${h(fmtDayYear(m.startedAt.slice(0, 10)))}`
}

/**
 * The route as a clinician writes it (R-11 cold read: "by oral" and "by otic" are not things a
 * vet writes, and the inconsistency reads as a data-layer tell). Keyed on the app's stored
 * values (`lib/medications.ts` ROUTE options) plus the older free-text spellings; anything
 * unknown prints as it was entered.
 */
const ROUTE_LABEL: Record<string, string> = {
  oral: 'by mouth',
  mouth: 'by mouth',
  topical: 'on the skin',
  otic: 'in the ear',
  ophthalmic: 'in the eye',
  injectable: 'by injection',
  inhaled: 'inhaled',
  rectal: 'rectally',
  other: 'other route',
}
function routeLabel(route: string): string {
  return ROUTE_LABEL[route.trim().toLowerCase()] ?? `by ${route}`
}

/** The B-117 adherence line — "adherence not tracked" on zero doses, NEVER "compliant". */
function medicationLine(m: MedicationAdherence): string {
  // Dedupe strength vs dose-amount — a 250 mg tablet given as a 250 mg dose is ONE
  // "250 mg", not "250 mg · 250 mg" (cold-read nit). Show the dose only when it adds info.
  const doseBit = m.doseAmount && m.doseAmount !== m.strength ? h(m.doseAmount) : null
  const regimen = [
    m.strength ? h(m.strength) : null,
    doseBit,
    m.route ? h(routeLabel(m.route)) : null,
    m.dosesPerDay != null ? `${m.dosesPerDay}×/day` : 'as needed',
    m.indication ? `for ${h(m.indication)}` : null,
    regimenDates(m),
    m.sourceContact ? courseSourceClause(m.sourceContact) : null,
  ]
    .filter(Boolean)
    .join(' &middot; ')

  if (m.adherenceState === 'not_tracked') {
    // §4 trap — a zero-dose drug is not "compliant". Note the claim is over the RECORD now, not
    // the window (CUL-976): a course whose dosing all fell outside the window used to land here
    // and read as untracked, which is a stronger and falser statement than the record supports.
    return `${regimen}. <b>Adherence not tracked</b> — no doses logged against this regimen.`
  }
  // Partial doses are INSIDE the given count, so they ride its parenthetical — "12 doses given
  // (2 partial)" — never this list of rows that were not given, where 12 + 2 read as 14 (CUL-1550
  // cold read 3). The list holds only rows outside the given count.
  const extras: string[] = []
  if (m.unconfirmedDoses) extras.push(`${m.unconfirmedDoses} unconfirmed`)
  // "NONE RECORDED AS REFUSED", NOT "NONE REFUSED" (cold read round 13). Appendix D
  // already says the honest form; page 1 did not. On a regimen where three of seven
  // doses were never logged at all, "none refused" is a claim over the four that were,
  // rendered as though it covered the seven — the exact absence-as-fact this report is
  // otherwise scrupulous about (an unlogged drug reads "adherence not tracked", never
  // "given"). Same rule, one surface behind.
  extras.push(m.refusedDoses ? `${m.refusedDoses} refused` : 'none recorded as refused')
  if (m.missedDoses) extras.push(`${m.missedDoses} missed`)

  // The window clause states COUNTS and never a ratio (CUL-976), in THREE registers, because
  // "nothing administered" and "nothing logged" are different facts and conflating them fails in
  // both directions:
  //
  //   • An EMPTY window says only that, and carries no extras at all. "None recorded as refused"
  //     over zero doses is a claim about nothing that reads as a claim about the course — the
  //     same absence-as-fact the cold-read round 13 comment above forbids, one branch over.
  //   • A window holding ONLY missed / refused / unconfirmed doses says "no doses given" over
  //     the course days, with the split's tail naming the days those rows fell on.
  //     Saying "no doses logged" there would contradict the refusal printed in the same sentence,
  //     and bury the most clinically loaded rows on the page under a phrase that reads as
  //     nothing-to-see. A refused dose of a critical drug is the opposite of nothing to see.
  //   • Otherwise the administered count and the course-day split (CUL-1550, ruling (a′)): the
  //     same `courseDaysGiven` / `courseDaysTail` Appendix D states, so the two pages cannot divide one course's
  //     days differently, and a ratio of given days never sits beside an unstated remainder.
  const windowClause =
    m.windowDosesTotal === 0
      ? `No doses logged in this report's window.`
      : m.windowDosesLogged === 0
        ? `In this window: ${courseDaysNoneGiven(m, false)}${courseDaysTail(m)}.${outsideCourseNote(m)} Other doses against this course in this window: ${extras.join(
            ', ',
          )}.`
        : `In this window: ${num(m.windowDosesLogged)} dose${m.windowDosesLogged === 1 ? '' : 's'} given${givenCountNote(m)}${
            // Every given dose dated outside the course: the head would read "on 0 of N days", so it
            // takes the scoped zero form and the disclosure beside it says where the doses fell.
            m.courseDays.given > 0 ? `, on ${courseDaysGiven(m, false)}` : `; ${courseDaysNoneGiven(m, false)}`
          }${courseDaysTail(m)}.${outsideCourseNote(m)} Other doses against this course in this window: ${extras.join(', ')}.`

  return `${regimen}. ${adherenceClaim(m)}${partialVehicleSentence(m)}${dosingSpan(m)} ${windowClause}`
}

/**
 * The dosing SPAN (CUL-994 Part 2, after adversarial rounds 3 and 4 and two cold reads): what
 * the administered doses of an owner-ended, planned, paced course actually covered, stated as
 * DENSITY + SPAN beside the plan's own arithmetic, so a vet can see a hole, a crammed course
 * or a faster-than-prescribed pace without the page adjudicating any of them.
 *
 *   "The 28 administered doses fell on all 14 days, Jul 17 – Jul 30, 2026 (28 prescribed
 *    doses at 1×/day take 28 days)."
 *   "The 20 administered doses fell on 10 of the 29 days from Jul 1 to Jul 29, 2026 (28
 *    prescribed doses at 1×/day take 28 days)."
 *
 * Every noun names its population, because the sentence sits beside `adherenceClaim`, whose
 * nearest plural noun is the PRESCRIBED set: a bare "Those doses" was readable as "the 28
 * prescribed doses fell on 10 days", an over-dosing story where the truth was under-delivery
 * (round 4). So: "The N administered doses" — the claim's numerator, same population, the
 * three fields with one writer each in report.ts (`lifetimeFirstDoseDay` / `lifetimeLastDoseDay`
 * / `lifetimeDoseDayCount`, inside `if (administered)`) — and the parenthetical says whether
 * its N is the plan ("28 prescribed doses") or the record ("40 doses … 28 were prescribed").
 * The word "logged" never appears in it.
 *
 * THE RATIO PRINTS ONLY WHEN THERE ARE HOLES. Its denominator is the span between the first
 * and last administered day, so it can only ever show what lies BETWEEN them: contiguous
 * dosing reads "N of N" whatever sits outside, and round 4 found that a full-looking fraction
 * in front of a ten-day tail (the CUL-976 reference record: 28 doses over 14 days, End tapped
 * ten days later) read as 100% where the previous bare-count form had read as what it was. So
 * a course dosed on every day of its span says so in words — "on all 14 days" — and the ratio
 * appears only where it measures something: "10 of the 29 days". What lies outside the span is
 * carried by the dates, and the regimen's own recorded dates sit two clauses earlier on the
 * same line; the sentence does not restate the recorded end (round 4's nit: the same date twice
 * in two framings). The plan's arithmetic is the honest yardstick for a tail — `endRegimen`
 * writes TODAY's local day when the owner taps End, so a recorded end is when they got round
 * to it, and R-2's ruling stands: the page does not call a late tap an early stop.
 *
 * WHY IT ALWAYS RENDERS on that class of course (both adversarial rounds agree the always-
 * render shape is safer than the suppression it replaced): the stated predicate — withhold
 * when `count ≥ plan AND span ≥ ceil(plan / dosesPerDay)` — failed in both directions under
 * falsification. A ONE-dose shortfall over the full prescribed length re-armed the sentence
 * and read as a ten-day abandonment; ONE linked dose logged after the End tap moved the last
 * endpoint past the end and deleted the sentence over a fifteen-day hole; a first–last range
 * printed ten dosing days with a nineteen-day hole between them as a 29-day span; and the cold
 * read found the silence itself misleading — a "28 of 28" beside an unexplained "14 of 25
 * days" resolved the record's ambiguity in the reassuring direction by omission. A count
 * condition is a cliff, and two endpoints cannot carry density. The day count carries it; the
 * need is printed rather than tested.
 *
 * DATES CARRY THEIR YEAR (C-19). These are record-scoped — the meds pull is unbounded and
 * `lifetimeDoses` untrimmed — while every other date on this line was window-bounded, and
 * year-less they printed a year-long course as "from Jun 21 to Jun 20" and a 2025 course
 * inside this year's window (round 4). The year is stamped once per range (`fmtRange`'s rule),
 * never per date.
 *
 * THE NEED is exact for any pace the column can hold: N doses at r per day occupy
 * `floor((N − 1) / r) + 1` days (28 at 2 → 14; 28 at 1 → 28; 10 at 0.5 → 19, every other day),
 * computed in hundredths because `doses_per_day` is NUMERIC(4,2) and IEEE doubles understated
 * the need by a day on 367 of the two-decimal paces (round 4 — every one in the reassuring
 * direction). N is the LARGER of the doses administered and the doses planned (CUL-994's
 * worked row 3, its delivered divisor): the arithmetic is about the doses that exist, and the
 * prescribed divisor made the bar easier to clear the more a course was over-counted.
 *
 * WHAT STAYS SILENT, and why (C-4 rule 4 — where the record cannot settle it the page does not
 * answer): no owner-recorded end (H1: silence never becomes an ending); no planned total; no
 * daily pace (PRN — an as-needed course measured against a schedule is a category error, and
 * without a need to print beside them the dates would be R-2's bare gap again); nothing
 * administered (the claim's "0 of N" already says it).
 *
 * KNOWN BLIND SPOTS, stated rather than implied: a day count cannot tell WHERE the holes are
 * (Appendix D lists the dates, and CUL-1013 is the guard that column lacks); a dose linked to a
 * regimen but logged outside its recorded span reaches here undisclosed (CUL-992, both ends);
 * and an under-LOGGED course reads as a sparse dosing pattern — the "only what the owner
 * entered" caveat lives on §4.4's subhead.
 */
function dosingSpan(m: MedicationAdherence): string {
  if (!m.courseEnded || !m.endedAt) return ''
  if (m.prescribedDoses == null) return ''
  if (m.dosesPerDay == null || !(m.dosesPerDay > 0)) return ''
  const first = m.lifetimeFirstDoseDay
  const last = m.lifetimeLastDoseDay
  const days = m.lifetimeDoseDayCount
  const given = m.lifetimeDosesLogged
  if (!first || !last || days < 1 || given < 1) return ''
  const n = Math.max(given, m.prescribedDoses)
  const need = dosingDaysFor(n, m.dosesPerDay)
  const rate = h(String(m.dosesPerDay))
  const needBit =
    given > m.prescribedDoses
      ? `(${num(n)} doses at ${rate}×/day take ${num(need)} day${need === 1 ? '' : 's'}; ${num(m.prescribedDoses)} ${
          m.prescribedDoses === 1 ? 'was' : 'were'
        } prescribed)`
      : `(${num(n)} prescribed dose${n === 1 ? '' : 's'} at ${rate}×/day take${n === 1 ? 's' : ''} ${num(need)} day${
          need === 1 ? '' : 's'
        })`
  // CUL-2443: A PACE THE SCHEDULE NOTE CONTRADICTS IS NOT THE YARDSTICK. "15 prescribed doses at
  // 1×/day take 15 days" beside a note reading "every 24 hours for 10 days, then every 48 hours"
  // made the course's undosed days read as missed. The arithmetic stays; the note is quoted
  // beside any span with gaps, so the vet reads them against the schedule the owner entered.
  const notes = m.scheduleNotes?.trim()
  if (given === 1) return ` That dose was administered on ${h(fmtDayYear(first))} ${needBit}.`
  const subject = `The ${num(given)} administered doses`
  if (days === 1) return ` ${subject} all fell on ${h(fmtDayYear(first))} ${needBit}.`
  const span = daysBetweenDayKeys(first, last) + 1
  if (days >= span) return ` ${subject} fell on all ${num(days)} days, ${h(fmtRange(first, last))} ${needBit}.`
  // Only a span with undosed days inside it needs the note beside it.
  const schedule = notes ? ` ${scheduleNoteBit(notes)}` : ''
  // CUL-2443: THE DENOMINATOR NAMES ITSELF. This span runs first dose to last dose, while the
  // window clause beside it counts the course's recorded days ("15 of 21 days of the course"), so
  // a bare "15 of the 20 days" read as a second, irreconcilable count of the same course.
  return ` ${subject} fell on ${num(days)} of the ${num(span)} days from the first dose to the last, ${h(
    fmtRange(first, last),
  )} ${needBit}.${schedule}`
}

/** The owner's schedule note, quoted as theirs, beside a count of undosed days (CUL-2443). */
function scheduleNoteBit(notes: string): string {
  // Neutral on purpose: it neither calls the gaps missed doses nor excuses them as the schedule.
  return `The schedule note reads &ldquo;${h(notes)}&rdquo;; read the days with no dose against it.`
}

/** "from Mon D to Mon D, YYYY" (one year) or "from Mon D, YYYY to Mon D, YYYY" — the year once per pair (C-19). */
function fmtSpanFromTo(a: string, b: string): string {
  const pa = dayParts(a)
  const pb = dayParts(b)
  if (pa && pb && pa.y === pb.y) return `from ${fmtDay(a)} to ${fmtDay(b)}, ${pb.y}`
  return `from ${fmtDayYear(a)} to ${fmtDayYear(b)}`
}

/**
 * The days N doses at `perDay` occupy when given at that pace. Computed in HUNDREDTHS —
 * `doses_per_day` is NUMERIC(4,2) — so a two-decimal pace never loses a day to a double's
 * rounding (7 / 0.14 is 49.999… in IEEE and exactly 50 in the record).
 */
function dosingDaysFor(n: number, perDay: number): number {
  const perDayHundredths = Math.round(perDay * 100)
  return Math.floor(((n - 1) * 100) / perDayHundredths) + 1
}

/**
 * The course-day split both page 1 and Appendix D state (CUL-1550, PM ruling (a′)) — ONE phrasing
 * over ONE partition (`partitionCourseDays`), so inverting it moves both pages (C-4).
 *
 * `courseDaysGiven` is the head ("12 of 46 days of the course"), `courseDaysTail` the remainder
 * ("; a dose logged but not as given on 3; no dose logged against this course on 31"). A ratio of
 * given days alone reads as "withheld on 34"; the tail says which of those days held a row of
 * the course and which held none. A zero part is omitted, never "on 0" (C-3). The empty part is
 * scoped "against this course", never a bare "nothing logged": the report already uses that for a
 * day with no entry of any kind, and a dose of the drug can sit on another line (a sibling course,
 * an ad-hoc dose) that this course's rows cannot see. Below once a day, the empty part says the
 * cadence, so days a dose was never due are not read as gaps (cold read 4).
 */
function courseDaysGiven(m: MedicationAdherence, sayWindow: boolean): string {
  const g = m.courseDays.given
  const total = m.elapsedDaysInWindow
  return `${num(g)} of ${num(total)} day${total === 1 ? '' : 's'} of the course${sayWindow ? ' in this window' : ''}`
}
/**
 * The ZERO head, scoped to the course (adversarial pass 5). "No doses given on any of the 3 days"
 * is a claim about the animal, and it is false when a dose of the same drug sits on another line
 * that day (a brand/generic pair splits one; until CUL-991 a UTC-day seam orphaned one). The record cannot
 * always join them, so the claim is made about the only thing it can see: this course's rows.
 * The day count is the course's days IN THE WINDOW, and says so where no prefix does (pass 6).
 */
function courseDaysNoneGiven(m: MedicationAdherence, sayWindow: boolean): string {
  const total = m.elapsedDaysInWindow
  const days = total === 1 ? 'its 1 day' : `any of its ${num(total)} days`
  return `no dose given against this course on ${days}${sayWindow ? ' in this window' : ''}`
}
/**
 * What page 1's given count holds besides course days: the partial doses (inside it, so they ride
 * here rather than the not-given list — cold read 3), and any given dose dated OUTSIDE the course,
 * so "5 doses given, on 1 of 13 days" never reads as five doses on one day before the disclosure
 * explains it (pass 6).
 */
function givenCountNote(m: MedicationAdherence): string {
  const partial = m.partialDoses
  const out = m.courseDays.outsideCourseGiven
  // Two OVERLAPPING subsets of the same count (a partial dose can be dated outside the course), so
  // never written as a breakdown that sums: "(1 partial; 4 dated outside the course)" read as the
  // one course dose being the partial, and two partials summed to 6 of 5 (pass 7, D2). Each subset
  // names the whole it is drawn from.
  if (!out) return partial ? ` (${num(partial)} partial)` : ''
  const total = m.windowDosesLogged
  // "of the N" for a proper subset; "both" / "all N" / bare when the subset IS the whole.
  const subset = (k: number, what: string): string =>
    k < total ? `${num(k)} of the ${num(total)} ${what}` : total === 1 ? what : total === 2 ? `both ${what}` : `all ${num(total)} ${what}`
  const parts = [partial ? subset(partial, 'partial') : null, subset(out, 'dated outside the course')].filter(Boolean)
  return ` (${parts.join('; ')})`
}
function courseDaysTail(m: MedicationAdherence): string {
  const p = m.courseDays
  const parts: string[] = []
  if (p.loggedNotGiven > 0) parts.push(`a dose logged but not as given on ${num(p.loggedNotGiven)}`)
  if (p.nothingLogged > 0) parts.push(`no dose logged against this course on ${num(p.nothingLogged)}${cadenceNote(m.dosesPerDay)}`)
  return parts.map((x) => `; ${x}`).join('')
}

/**
 * Below once a day, the empty part names the SCHEDULE, so days a dose was never due are not read
 * as gaps (cold read 4) — as a schedule noun, never "dosed every other day", which beside "no dose
 * given" reads as delivery (pass 6). An interval when exactly one whole-day interval stores to the
 * rate, else the rate. Nothing at or above once a day,
 * and nothing for a rate the record cannot mean (≤ 0, NaN; the column has no CHECK), the guard
 * `dosingSpan` holds.
 */
function cadenceNote(dosesPerDay: number | null): string {
  if (dosesPerDay == null) return ' (on an as-needed schedule)'
  if (!(dosesPerDay > 0) || dosesPerDay >= 1) return ''
  // An interval only when exactly ONE whole-day interval stores to this value at the column's two
  // decimals (NUMERIC(4,2)): 0.03 is every 29–40 days, so a monthly drug must not read "every 33"
  // (pass 7). Ambiguous or no match → the rate itself.
  const stored = Math.round(dosesPerDay * 100)
  const matches: number[] = []
  for (let n = 2; n <= 400; n++) if (Math.round(100 / n) === stored) matches.push(n)
  if (matches.length !== 1) return ` (on a ${dosesPerDay}×/day schedule)`
  const every = matches[0]
  return every === 2
    ? ' (on an every-other-day schedule)'
    : every === 7
      ? ' (on a once-a-week schedule)'
      : ` (on a schedule of a dose every ${every} days)`
}

/**
 * A list of local day keys, dated so a reader can place them: up to four listed, the year stamped
 * once when they share one and on each when they do not (C-19: a year-less date is safe only
 * inside a bounded range, and a since-visit window can run past a year); past four, the span AND
 * the day count, so a range is never read as continuous (the `doseDatesCell` rule).
 */
function datedDays(days: readonly string[]): string {
  if (days.length > 4) return `${h(fmtRange(days[0], days[days.length - 1]))}, on ${num(days.length)} days`
  const years = new Set(days.map((d) => d.slice(0, 4)))
  if (years.size > 1) return days.map((d) => fmtDayYear(d)).join(', ')
  return `${days.map((d) => fmtDay(d)).join(', ')}, ${h(days[0].slice(0, 4))}`
}

/**
 * This course's rows the split cannot hold: in the window, but dated outside the course's own
 * dates (a backdated dose, an edited start date). They are in the dose counts, so they are
 * disclosed with their dates, each kind in its own sentence and each SIDE named — a dose before
 * the start (pre-treatment) and one after the recorded end (a trial confounder) mean different
 * things, and one span across both would contain the course itself (pass 6). Given AND not given
 * (C-37), each with its own dates so the refusal can be placed (pass 5).
 */
function outsideCourseNote(m: MedicationAdherence): string {
  const p = m.courseDays
  const start = m.startedAt.slice(0, 10)
  // "Recorded end" only where the report SHOWS one (`regimenDates`' rule): the span is clipped at
  // any `endedAt`, but a course whose status is not ended reads "since <start>" (pass 7, D3).
  const endShown = m.endedAt !== null && (m.status === 'completed' || m.status === 'stopped')
  const sentence = (n: number, noun: (plural: boolean) => string, days: readonly string[]): string => {
    if (n === 0) return ''
    const before = days.filter((d) => d < start)
    const after = days.filter((d) => d >= start)
    const sides = [
      before.length ? `before its start (${datedDays(before)})` : null,
      after.length
        ? `${endShown ? 'after its recorded end' : `after its end date, ${fmtDayYear(m.endedAt)},`} (${datedDays(after)})`
        : null,
    ].filter(Boolean)
    return ` ${num(n)} ${noun(n !== 1)} ${n === 1 ? 'is' : 'are'} dated outside the course&rsquo;s dates: ${sides.join(' and ')}.`
  }
  // "Not recorded as given", never "not-given": the bucket holds unconfirmed doses, which are
  // unknown rather than withheld (pass 7, D1 — the partition's own rule).
  return (
    sentence(p.outsideCourseGiven, (pl) => `given dose${pl ? 's' : ''}`, p.outsideCourseGivenDays) +
    sentence(p.outsideCourseNotGiven, (pl) => `dose${pl ? 's' : ''} not recorded as given`, p.outsideCourseNotGivenDays)
  )
}

/**
 * The document's ONE adherence claim for a drug (CUL-976), stated against the PRESCRIPTION.
 *
 * The denominator is the course's own planned total — `target_duration_doses`, or
 * `doses_per_day × target_duration_days` — never a figure prorated to the report's window. The
 * prorated one is what let page 5 say "9 of 30" while page 10 said "28 of 28" for the same drug,
 * with the in-window denominator exceeding the whole prescription. It names its basis in words
 * ("of 28 prescribed"), so the ratio cannot be read against some other denominator.
 *
 * With no planned total the course is ongoing / PRN / target-less and there is nothing to divide
 * by, so the report states the count and stops. That is the honest shape, not a degraded one: a
 * pace invented from the window is a denominator the prescription never had.
 *
 * ── The claim NAMES ITS SCOPE, and carries no qualifiers (CUL-994) ───────────────────
 *
 * "across the whole course" is load-bearing, not padding. This numerator is record-scoped and
 * every qualifier on this line — `partial`, `refused`, `missed`, `unconfirmed` — is WINDOW-scoped,
 * in the window clause that follows. Two populations in one paragraph must each say which they
 * are (C-37), and the alternative tried first (record-scoped qualifiers in a parenthetical beside
 * the claim) failed a second falsification pass three ways: `partial` is INSIDE this numerator
 * while `missed` / `refused` are DISJOINT from it, so one unmarked parenthetical mixed a subset
 * with its complement; on the modal report, where the window covers the course, the two sets
 * printed the same integers one clause apart and read as different findings; and the §4.4 cell
 * renders the same numerator bare, so the qualifier half applied to one of the two surfaces the
 * shared predicate exists to keep in step.
 *
 * So the claim states the scope of the number it makes and nothing else. Naming the qualifiers
 * beside a record-scoped numerator without re-creating that ambiguity is CUL-994's problem, and
 * it is a copy decision rather than a code one.
 */
function adherenceClaim(m: MedicationAdherence): string {
  const n = num(m.lifetimeDosesLogged)
  if (
    statesPrescriptionRatio({
      courseEnded: m.courseEnded,
      plannedDoses: m.prescribedDoses,
      dosesLogged: m.lifetimeDosesLogged,
    })
  ) {
    // The noun agrees with the DENOMINATOR it sits beside, not the numerator: "1 of 28 prescribed
    // doses logged", never "1 of 28 prescribed dose logged".
    const planned = m.prescribedDoses!
    return `Adherence: ${n} of ${num(planned)} prescribed dose${
      planned === 1 ? '' : 's'
    } administered across the whole course${partialClause(m)}.`
  }
  // No ratio is available, so the count is stated with the REASON the frame is absent — an empty
  // return with several causes makes the reader guess, and they guess "undertreated" (C-37).
  // Over-delivery is named BEFORE the under-way case, so a mid-course record that has already
  // passed its plan says so rather than reading "course under way, 28 prescribed" beside a count
  // of 45 and leaving the reader to notice.
  const why =
    m.prescribedDoses == null
      ? 'no planned total recorded for this course'
      : m.lifetimeDosesLogged > m.prescribedDoses
        ? `more than the ${num(m.prescribedDoses)} prescribed`
        : `course under way, ${num(m.prescribedDoses)} prescribed`
  return `Adherence: ${n} dose${m.lifetimeDosesLogged === 1 ? '' : 's'} administered across the whole course${partialClause(
    m,
  )}; ${why}.`
}

/**
 * CUL-2529 instance 5 (QUIET) — the partial doses, joined to the meal each rode in and that meal's
 * intake. Nyx's prednisolone read "15 of 15 … 11 of them partial" in a cat down 15%, with nothing
 * saying the dosed food's intake was unrecorded: a vet could not tell an owner's split tablet from a
 * cat leaving the dosed food. Absent on a stored copy: nothing, never a zero. The buckets partition
 * the partial doses, so the sentence never names more doses than it counts.
 */
export function partialVehicleSentence(m: Pick<MedicationAdherence, 'partialDoseVehicles'>): string {
  const v = m.partialDoseVehicles
  if (!v || v.partial === 0) return ''
  const doses = (n: number): string => `${num(n)} dose${n === 1 ? '' : 's'}`
  const parts: string[] = []
  if (v.inMeal > 0) {
    const inner: string[] = []
    if (v.unrated > 0) inner.push(`not recorded for ${num(v.unrated)}`)
    for (const r of v.rated) inner.push(`rated &ldquo;${h(intakeLabel(r.rating).toLowerCase())}&rdquo; for ${num(r.n)}`)
    const joined = inner.length === 1 ? inner[0] : `${inner.slice(0, -1).join(', ')} and ${inner[inner.length - 1]}`
    parts.push(`${doses(v.inMeal)} given inside a meal or treat, whose intake was ${joined}`)
  }
  if (v.notPaired > 0) parts.push(`${doses(v.notPaired)} not logged with a meal`)
  if (v.pairedUnread > 0) parts.push(`${doses(v.pairedUnread)} logged with a meal this report did not read`)
  const unknownIntake = v.unrated + v.pairedUnread
  // Below "ate most", the threshold the flag and appendix E use (`feedingWasFinished`).
  const notFinished = v.rated.filter((r) => flagCountsUnfinished(r.rating)).reduce((a, r) => a + r.n, 0)
  const why =
    notFinished > 0 || unknownIntake > 0
      ? ` A partial dose inside food that was ${
          notFinished > 0 ? 'left unfinished' : v.unrated > 0 ? 'never rated' : 'not read by this report'
        } may be the food going uneaten, not a smaller dose${
          notFinished > 0 && unknownIntake > 0 ? '; where intake was not recorded, this record cannot tell the two apart' : ''
        }.`
      : ''
  return ` <b>Of the ${doses(v.partial)} logged as partial:</b> ${parts.join('; ')}.${why}`
}

/** ", 11 of them partial" / "; 3 partial in this window" (CUL-2440, `partialOf`). */
function partialClause(m: MedicationAdherence): string {
  const p = partialOf(m)
  if (!p) return ''
  return p.wholeCourse ? `, ${num(p.n)} of them partial` : ` (${num(p.n)} partial in this window)`
}

/** Date range for an unlinked-dose group — "on Jul 10" for a single day, else "Jul 2 – Jul 10". */
function unlinkedSpan(u: UnlinkedMedicationGroup): string {
  return u.firstDate === u.lastDate
    ? `on ${h(fmtDay(u.lastDate))}`
    : `${h(fmtDay(u.firstDate))}&ndash;${h(fmtDay(u.lastDate))}`
}

/** Page-1 line for a drug the owner dosed with no configured regimen (§3.8). Factual counts only —
 *  no adherence RATE (no schedule to divide by), and an unconfirmed dose is never read as given. */
function unlinkedMedLine(u: UnlinkedMedicationGroup): string {
  const meta = [u.strength ? h(u.strength) : null, u.route ? h(routeLabel(u.route)) : null]
    .filter(Boolean)
    .join(' &middot; ')
  const prefix = meta ? `${meta}. ` : ''
  const span = unlinkedSpan(u)
  // "in this window" is load-bearing, not padding (CUL-976). This line is window-scoped and the
  // §4.4 lifetime table beside it is not, so the same OTC drug legitimately reads "10 doses,
  // Aug 1–Sep 5" here and a Jul 1 start there. Unnamed, those are two irreconcilable facts about
  // one drug — the same population mismatch as the regimen figures, in a different dress. The
  // dates alone do not disclose it: a reader cannot tell a short span from a clipped one.
  const head =
    u.administeredDoses > 0
      ? `${num(u.administeredDoses)} dose${
          u.administeredDoses === 1 ? '' : 's'
        } given in this window, ${span}`
      : `${num(u.totalDoses)} dose${u.totalDoses === 1 ? '' : 's'} logged in this window, ${span}`
  const extras: string[] = []
  if (u.partialDoses) extras.push(`${num(u.partialDoses)} partial`)
  if (u.unconfirmedDoses) extras.push(`${num(u.unconfirmedDoses)} unconfirmed`)
  if (u.refusedDoses) extras.push(`${num(u.refusedDoses)} refused`)
  if (u.missedDoses) extras.push(`${num(u.missedDoses)} missed`)
  const extrasBit = extras.length ? ` ${extras.join(', ')}.` : ''
  const src = u.isSupplement ? 'owner-reported, OTC' : 'owner-reported'
  return `${prefix}${head} (${src}; no regimen configured).${extrasBit}`
}

/** One Established finding, as the line has always printed it (B-351 slice 6, B-499). */
function establishedSentence(e: CorrelationSummary['established'][number]): string {
  // A JOINT candidate (B-351 slice 6) must declare itself HERE, on the most-scanned
  // line of the report.
  //
  // CURRENTLY UNREACHABLE BY CONSTRUCTION, and kept anyway. After the adversarial pass,
  // a joint candidate caps at Early (§7 #4) and §8.5 admits only Established, so no joint
  // finding reaches this line today. That cap is a spec-vs-build call the PM may rule
  // either way; if it is ever relaxed, the report must not silently render a joint
  // candidate bare. Defence in depth costs one branch here and would cost a vet a wrong
  // diet decision there. Without the clause a vet reads "chicken and duck reached the
  // established association threshold" as two independently-implicated antigens and
  // may drop both from the diet — when the actual finding is that the record cannot
  // yet distinguish them, and the informative next step is to separate them. The
  // engine already refuses to credit one; the report must not un-refuse it by
  // omission.
  const joint =
    e.proteins && e.proteins.length > 1
      ? ` These proteins co-occur in every exposure on record, so the association <b>cannot be attributed to either one individually</b> — separating them would be informative.`
      : ''
  // B-499 — NO "Detail in appendix C". Appendix C is the off-diet exposure table; it
  // holds no correlation detail on any report, and is empty on a clean/refused one, so
  // the pointer dead-ended. The statistical detail — cases, controls, p — is already
  // inline on this line, which is where a vet reads it; there is nowhere else to send them.
  return `${h(e.protein)} reached the established association threshold for ${h(
    symptomLabel(e.symptomType).toLowerCase(),
  )} over this window (${num(e.caseExposed)}/${num(e.matchedPairs)} exposed cases vs ${num(
    e.controlExposed,
  )} controls; p&nbsp;=&nbsp;${e.pValue.toFixed(3)}). An association, <b>not a proven cause</b>.${joint}`
}

function timingLine(c: CorrelationSummary, snap: ReportSnapshot): string {
  // EVERY Early finding, the primary sign's first (adversarial pass 1). Naming only the
  // engine's top-ranked one left the primary sign's out whenever a different symptom ranked
  // higher, beside a line that now names a peer: exoneration by omission. There are always
  // few. The hedge sits INSIDE the bold, so a skim cannot lift the association as a finding,
  // and it states the tier, not a reason: Early also holds findings capped for a shared bowl,
  // a drug on board or a joint candidate, so "too few events" would be false for some.
  const primary = snap.clinicalQuestion.primarySymptom
  const earlies = [...(c.early ?? [])].sort(
    (a, b) => Number(b.symptomType === primary) - Number(a.symptomType === primary),
  )
  const earlyClause = (e: NonNullable<CorrelationSummary['early']>[number]): string =>
    // Each count names its denominator and its window (cold read: "0 controls" alone could
    // not be read). A matched pair is one episode and its time-matched control window; each
    // arm counts the pairs where the protein fell in the window before it.
    // CUL-2443: THE COUNTS, NOT A VERDICT. "Beef shows an early association with vomiting" led
    // in bold as if it were a finding; the clause now states only what the record shows, and the
    // status that governs it ("Not confirmed") is the one thing in bold, ahead of it.
    `${h(capProtein(e.protein))} ${e.proteins && e.proteins.length > 1 ? 'were' : 'was'} in the ${num(
      e.correlationWindowHours,
    )}&nbsp;h before ${num(e.caseExposed)} of ${num(e.matchedPairs)} ${h(
      symptomLabel(e.symptomType).toLowerCase(),
    )} episodes, vs ${num(e.controlExposed)} of ${num(e.matchedPairs)} matched control windows`
  const EARLY_LEAD = '<b>Not confirmed, an early signal short of the established threshold:</b>'
  // A joint candidate caps at Early (§7 #4), so this is where it actually lands: the clause the
  // established branch keeps for it applies here first.
  const earlyJoint = earlies.some((e) => e.proteins && e.proteins.length > 1)
    ? ' Proteins named together co-occur in every exposure on record, so that association <b>cannot be attributed to either one individually</b>.'
    : ''
  if (c.hasEstablished && c.established.length > 0) {
    // EVERY Established finding, the primary sign's first, then every Early one (adversarial
    // pass 2, QUIET). This branch rendered `established[0]` and returned, so a second
    // Established finding and every Early one vanished whenever any finding was established,
    // the primary sign's included, while appendix C's legend sends the reader here for them.
    const established = [...c.established].sort(
      (a, b) => Number(b.symptomType === primary) - Number(a.symptomType === primary),
    )
    const earlyTail =
      earlies.length > 0
        ? ` ${EARLY_LEAD} ${earlies.map(earlyClause).join('; and ')}.${earlyJoint}`
        : ''
    return `${established.map((e) => establishedSentence(e)).join(' ')}${earlyTail}`
  }
  const staple = c.stapleProtein
    // "IS OFFERED", NOT "EATS" (cold read round 10). The staple-washout reason is about
    // what is PRESENT across the record, and it rendered on the refusing cat — whose
    // page-1 lead finding is 38 of 38 rated feedings left unfinished, with the only
    // other source a free-fed bowl nobody observes. "Eats" asserts intake on the one
    // document whose headline is that there wasn't any. Same invariant as the refusal
    // lane: what the app sees is what was put down, never what went in.
    ? ` ${h(capProtein(c.stapleProtein))} is in most of what ${h(snap.signalment.name)} is offered, so it can't be isolated.`
    : ''
  const timing = c.timing
    .map((t): string => {
      const sym = h(symptomLabel(t.symptomType).toLowerCase())
      switch (t.kind) {
        // ⑤ — the shipped post-prandial line (byte-identical to the pre-v2 report).
        case 'postprandial_timing':
          return `${num(t.detail.rapidCount)} of ${num(t.detail.eligibleCount)} timed ${sym} episodes fell within ~${num(t.detail.rapidWindowMinutes)} min of eating`
        // L1 (Signals v2, CUL-564) — the empty-stomach / long-fast band. Band-named only: the report
        // states the timing, the vet makes the bilious/BVS inference.
        case 'empty_stomach_timing':
          return `${num(t.detail.longCount)} of ${num(t.detail.eligibleCount)} timed ${sym} episodes came ${num(t.detail.longGapHours)} h or more after eating`
        // The merged ⑤+L1 story (Signals v2, CUL-564) — both bands over the one shared denominator.
        // This is the card the pre-v2 report path dropped, taking the ⑤ with it. LEADS with the
        // denominator (unlike the lone lines) so the two named bands read as subsets of a stated whole
        // and the un-named middle band renders as "the rest, in between", not a gap (Dr. Chen cold-read).
        case 'timing_story':
          return `Of ${num(t.detail.eligibleCount)} timed ${sym} episodes, ${num(t.detail.rapidCount)} fell within ~${num(t.detail.rapidWindowMinutes)} min of eating and ${num(t.detail.longCount)} came ${num(t.detail.longGapHours)} h or more after`
        // ⑥ timeofday_clustering is extracted but deliberately not surfaced on the report (see
        // runDetection / the TimingFinding doc) — a clock restatement the vet reads from Appendix A.
        case 'timeofday_clustering':
          return ''
      }
    })
    .filter(Boolean)
    .join('; ')
  const timingBit = timing ? ` ${timing} — co-occurrence, not cause.` : ''
  // B-499 — NO "Detail in appendix C" here either: on a null result appendix C carries no
  // correlation content and on a clean/refused report it is empty, so the pointer led a
  // vet who followed it to an off-diet table or a blank page. (The negative branch still
  // owes a denominator/power statement — that is B-489, folded in when either is picked up.)
  // CUL-1978 — THE NULL LINE IS NOT A NEGATIVE, and it read as one. The demo's beef weeks
  // mirrored its vomit weeks, Home showed beef as an early pattern, and this line told a vet
  // no food reached the threshold. An Early finding is named here with its counts and its
  // limit (PM, 2026-10-18, amending spec §8.5); it is never stated as a finding, and no p value
  // rides with it, because Early is exactly the tier whose p a reader must not lean on.
  // THE EARLY ASSOCIATION LEADS (cold read 2, N6): opening on "No food … reached" put the
  // negative clause where a scan stops, ahead of the association it then names.
  const lead =
    earlies.length > 0
      ? `${EARLY_LEAD} ${earlies.map(earlyClause).join('; and ')}; no food or protein reached that threshold over this window. <b>Not a negative result.</b>`
      : `<b>No food or protein reached the established association threshold over this window</b> &mdash; not a negative result: a record this size cannot rule a food out.`
  return `${lead}${staple}${earlyJoint}${timingBit}`
}

// ── Footer (per page/section) ────────────────────────────────────────────────────

/**
 * A section's TAIL — its last block and its footer, kept on one sheet (CUL-993 A.1).
 *
 * Every section closes with `footer()`, and nothing kept that footer with the content above
 * it: when a section's content ended within a footer's height of the sheet bottom, the
 * footer alone opened the next sheet — a page carrying only the running footer, which a
 * printed handout reads as a truncated document (the cold read's blank pages 6, 11 and 18;
 * reproduced on the `completed` fixture as a footer-only sheet 3). Wrapping the footer with
 * the section's last block in one `page-break-inside:avoid` container means the footer can
 * never stand alone: it moves with its anchor or not at all.
 *
 * THE ANCHOR IS THE SMALLEST TRAILING BLOCK THE SECTION HAS, chosen per call site — a closing
 * note, the last row of the photo grid, the legend's last entry — because the container is
 * unbreakable, and an unbreakable block that does not fit is pushed whole to the next sheet,
 * leaving its own height of white beneath the content before it. Where a section ends on a
 * table (Appendix D, the meals appendix) the table is the anchor and that white is bounded by
 * the table's height, which is the trade the issue accepted; the empty Appendix D's own thin
 * sheet is a different defect and is R-13's (CUL-996). A block taller than a sheet breaks
 * inside anyway, exactly as it did before, so this never makes a fold worse.
 */
function sectionTail(anchor: string, foot: string): string {
  return `<div class="tail">${anchor}${foot}</div>`
}

function footer(snap: ReportSnapshot, sectionLabel: string): string {
  // R2-6 — an explicit "Patient:" label. It originally disambiguated the pet's name from the app
  // name (both "Nyx" on the first real artifact); with the brand now "Culprit" that collision is
  // gone, but the label is good PIMS practice so it stays. The owner is the client, labelled as
  // such for PIMS filing.
  const owner = snap.signalment.ownerName ? ` &middot; Owner: ${h(snap.signalment.ownerName)}` : ''
  return `
  <div class="foot">
    <div class="fbrand">
      <div class="fw">
        <span class="w">Culprit</span>
        <div class="scan">Patient: ${h(snap.signalment.name)}${owner} &middot; owner-reported observations &middot; associational, not a diagnosis.</div>
      </div>
    </div>
    <div class="pg">${h(fmtRange(snap.scope.startDate, snap.scope.endDate))}<br/>${h(sectionLabel)}</div>
  </div>`
}

// ── Appendices ────────────────────────────────────────────────────────────────────

/**
 * R2-5 — a divider between the self-sufficient clinical summary (page 1) and the appendices, so a
 * vet who has read the 60-second summary knows the rest is the reference record, and can find the
 * section behind any figure. Rendered at the top of the first appendix page (not its own sheet —
 * true per-section page numbers are a print-CSS / B-144 build item).
 */
/**
 * Appendix E (meals & intake) renders when the owner logged meals OR an intake flag fired. ONE
 * source of truth so the letterhead range, the divider, the page-1 ref line, and the appendix's
 * own guard never drift apart — the exact copy-paste-boolean drift class that produced round-2's
 * dangling-appendix bug (code-reviewer catch).
 */
export function mealsAppendixVisible(snap: ReportSnapshot): boolean {
  return snap.diet.mealItems.length > 0 || snap.provenance.intakeLog.length > 0
}

/** The rated meals of one food: the sum of its ratings, which an unrated meal adds nothing to. */
function ratedCountOf(item: DietSummary['mealItems'][number]): number {
  return item.intakeBreakdown.reduce((a, b) => a + b.count, 0)
}

/** EVERY rating, with its count, along the intake scale — never a summary that deletes one
 *  (B-532). The same list appendix E prints, so the two surfaces agree on a record of one food. */
function intakeRatingList(ratings: DietSummary['mealItems'][number]['intakeBreakdown']): string {
  return ratings
    .map((t) => `&ldquo;${h(intakeLabel(t.rating).toLowerCase())}&rdquo; &times;${num(t.count)}`)
    .join(' &middot; ')
}

/** A meal food's name on page 1; an unlabeled group is still a food, and is said to be one. */
function mealFoodName(item: DietSummary['mealItems'][number]): string {
  return item.foodLabel ? h(item.foodLabel) : 'an unnamed food'
}

const RATING_ORDER: readonly string[] = ['all', 'most', 'some', 'picked', 'refused']

/** A rating below "ate most": the ratings appendix E bolds, and the ones page 1 must never lose. */
function isBelowBaseline(rating: string): boolean {
  return rating !== 'all' && rating !== 'most'
}

/** The last day any meal was logged in the window: what a food's last recorded intake is judged against. */
function lastMealDay(d: DietSummary): string | null {
  let last: string | null = null
  for (const i of d.mealItems) if (i.lastDate !== null && (last === null || i.lastDate > last)) last = i.lastDate
  return last
}

/**
 * The day intake was last recorded, when meals went on being logged after it (CUL-1274, cold
 * read and adversarial review). Rating lapses, so a first week of "ate it all" can sit under
 * three more weeks of meals fed unrated, and undated it read as describing today. Judged
 * against the RECORD's last meal, not the food's own: when the ratings stop because the food
 * stopped, the owner switched to something nobody rated, and the old ratings are just as old.
 * Worded "intake last recorded" because "the last on Jun 8" read as the diet's last feeding.
 * A DATE, record-anchored and free (C-19); the window's counts stay the window's. Day keys are
 * fixed width, so the comparison is chronological (C-40's safe half).
 */
function staleRatingBit(lastRatedDate: string | null, recordLast: string | null): string {
  const stale = lastRatedDate !== null && recordLast !== null && lastRatedDate < recordLast
  return stale ? `, intake last recorded ${h(fmtDay(lastRatedDate))}` : ''
}

/** One food named with its own denominator: "recorded for 7 of the 60 meals of X, intake last recorded Jun 8". */
function recordedOf(item: DietSummary['mealItems'][number], recordLast: string | null): string {
  const rated = ratedCountOf(item)
  const share =
    rated === item.count
      ? item.count === 1
        ? 'the 1 meal'
        : `all ${num(item.count)} meals`
      : `${num(rated)} of the ${num(item.count)} meals`
  return `${share} of ${mealFoodName(item)}${staleRatingBit(item.lastRatedDate, recordLast)}`
}

/**
 * Each rated food's OWN ratings, named, when more than one food carries any (CUL-1274).
 * A food with a rating below "ate most" is named first, then by how many ratings each food
 * carries: ranking by meals logged let a staple's name stand over a topper's ratings, and
 * ranking by ratings alone could send the one refusing food into the anonymous tail. Three
 * foods by name; any further ones pool as "N other foods" with every rating kept.
 */
function recordedByFood(rated: DietSummary['mealItems'], recordLast: string | null): string {
  const declines = (i: DietSummary['mealItems'][number]): number =>
    i.intakeBreakdown.some((b) => isBelowBaseline(b.rating)) ? 1 : 0
  const sorted = [...rated].sort(
    (a, b) =>
      declines(b) - declines(a) ||
      ratedCountOf(b) - ratedCountOf(a) ||
      (a.foodLabel ?? '').localeCompare(b.foodLabel ?? ''),
  )
  const parts = sorted
    .slice(0, 3)
    .map(
      (i) =>
        `${mealFoodName(i)} (${num(ratedCountOf(i))} of ${num(i.count)}${staleRatingBit(i.lastRatedDate, recordLast)}): ${intakeRatingList(
          i.intakeBreakdown,
        )}`,
    )
  const rest = sorted.slice(3)
  if (rest.length > 0) {
    const pooled = new Map<DietSummary['mealItems'][number]['intakeBreakdown'][number]['rating'], number>()
    for (const i of rest) for (const b of i.intakeBreakdown) pooled.set(b.rating, (pooled.get(b.rating) ?? 0) + b.count)
    const rank = (r: string): number => (RATING_ORDER.includes(r) ? RATING_ORDER.indexOf(r) : RATING_ORDER.length)
    const breakdown = [...pooled.entries()]
      .sort((a, b) => rank(a[0]) - rank(b[0]))
      .map(([rating, count]) => ({ rating, count }))
    const restRated = rest.reduce((a, i) => a + ratedCountOf(i), 0)
    const restLogged = rest.reduce((a, i) => a + i.count, 0)
    const restLastRated = rest.reduce<string | null>(
      (a, i) => (i.lastRatedDate !== null && (a === null || i.lastRatedDate > a) ? i.lastRatedDate : a),
      null,
    )
    parts.push(
      `${num(rest.length)} other food${rest.length === 1 ? '' : 's'} (${num(restRated)} of ${num(restLogged)}${staleRatingBit(
        restLastRated,
        recordLast,
      )}): ${intakeRatingList(breakdown)}`,
    )
  }
  return parts.join('; ')
}

/**
 * Which form page 1's meal clause takes (CUL-1274), decided once for both Feeding branches.
 *   none   — no meal logged.
 *   legacy — every meal rated and all of them one food: the one shape pooled figures cannot
 *            misattribute, so the long-standing wording stands.
 *   byFood — more than one food carries a rating: each food's own ratings, no pooled ratio.
 *   single — nothing rated (`single` null), or one food carries every rating that exists,
 *            named beside them.
 * `head` leads with the meals whose intake nobody recorded.
 */
function mealIntakeShape(
  d: DietSummary,
):
  | { kind: 'none' }
  | { kind: 'legacy'; logged: number }
  | { kind: 'byFood'; head: string; byFood: string }
  | { kind: 'single'; head: string; single: string | null } {
  const { logged, rated } = mealCounts(d)
  if (logged === 0) return { kind: 'none' }
  const ratedFoods = d.mealItems.filter((i) => ratedCountOf(i) > 0)
  if (rated === logged && ratedFoods.length === 1) return { kind: 'legacy', logged }
  const head =
    rated === 0
      ? `${num(logged)} meal${logged === 1 ? '' : 's'} logged, ${unrecordedAll(logged)}`
      : rated === logged
        ? `${num(logged)} meals logged, intake recorded for all`
        : `${num(logged)} meals logged, intake not recorded for ${num(logged - rated)}`
  const recordLast = lastMealDay(d)
  if (ratedFoods.length > 1) return { kind: 'byFood', head, byFood: recordedByFood(ratedFoods, recordLast) }
  if (ratedFoods.length === 0) return { kind: 'single', head, single: null }
  const food = ratedFoods[0]
  const finished = food.intakeBreakdown.find((b) => b.rating === 'all')?.count ?? 0
  return {
    kind: 'single',
    head,
    single: `recorded for ${recordedOf(food, recordLast)}: ${intakeRatingList(food.intakeBreakdown)}, ${num(finished)} of ${num(
      rated,
    )} fully eaten`,
  }
}

/** The clause for meals whose intake nobody recorded, in the vet's words rather than the app's. */
function unrecordedAll(logged: number): string {
  return logged === 1 ? 'intake not recorded' : 'intake not recorded for any'
}

/**
 * The meals LOGGED in this window, and how many of them were RATED, off the one list every
 * meal surface renders (CUL-1274). Page 1, the diet history's "Meals logged" row and appendix
 * E's caption each print a meal count, and they printed the rated subset as the meals fed
 * because the list behind them held nothing else. Derived from `mealItems` rather than read
 * off a second field so the three can never count two populations: a number that labels a
 * destination counts what the destination holds (C-3).
 */
function mealCounts(d: DietSummary): { logged: number; rated: number } {
  let logged = 0
  let rated = 0
  for (const i of d.mealItems) {
    logged += i.count
    rated += ratedCountOf(i)
  }
  return { logged, rated }
}

/**
 * What appendix E actually holds, in the ONE phrase every pointer to it uses (CUL-643).
 *
 * Page 1 and appendix B said "itemised in appendix E" at five sites, four of them rendering
 * on any given report. Appendix E itemises nothing. Its first table is GROUPED — one row per
 * food, with a feeding count and a date span — and the second table, which does list
 * individual meals with their times, renders only when a reduced-intake flag fired or the
 * record holds meals the owner did not finish, is capped at the most recent N, and is
 * filtered to one population. So the document promised a meal-by-meal list three or four
 * times and delivered a summary, on the appendix a vet turns to precisely to check a page-1
 * figure. The meal TIMES exist — the not-fully-eaten table prints them.
 *
 * R-15 brief 5 rules the shape and was unruled at build time, so this is the fallback that
 * issue names: the honest direction, provisional. The word goes, the pointer describes the
 * grouping it actually points at, and appendix E says where the per-meal times do live.
 * Option (a) — a real per-meal table, most-recent-N with the older count disclosed — stays
 * open on CUL-643 and would replace this phrase, not add to it.
 *
 * ONE STRING, READ BY EVERY SITE, is the load-bearing part rather than the wording. The
 * promise and the appendix drifted apart because four sites each spelled the promise out,
 * and nothing tied any of them to what the appendix rendered. Derived here from the same two
 * predicates the appendix branches on, so a future change to appendix E's shape cannot leave
 * a stale promise behind on page 1.
 */
function mealsAppendixPointer(snap: ReportSnapshot): string {
  const grouped = 'grouped by food in appendix&nbsp;E'
  if (!mealsAppendixVisible(snap) || snap.provenance.intakeLog.length === 0) return grouped
  // The second table's population is named, never generalised: "the rated meals" would be
  // false of the `unfinished` scope, which is precisely the rows the first table's own
  // ratings are filtered AGAINST.
  //
  // "the most recent" is load-bearing, not padding: the second table is capped at N and
  // discloses the omitted count itself, so a pointer saying it lists "each" such meal
  // contradicts the appendix's own disclosure — the same over-promise as "itemised", one
  // clause smaller. The phrase is true whether or not the cap bit.
  return snap.provenance.intakeLogScope === 'unfinished'
    ? `${grouped}, which also lists the most recent meals recorded as not fully eaten, by date and time`
    : `${grouped}, which also lists the most recent rated meals, by date and time`
}

/**
 * Incident-photo appendix (PR 7). Renders whenever any in-window incident was photographed.
 * Lettering: it is the LAST lettered appendix, after the (conditional) meals appendix — so it is
 * 'F' when meals render and 'E' when they don't (the meals-appendix 'E' cross-references, all
 * gated behind mealsAppendixVisible, never collide). The closing "How to read" page stays
 * unlettered. Kept as ONE source of truth so the letterhead orient line, the appendix divider,
 * this appendix's own heading, and the legend never drift apart.
 */
/**
 * The incident-photos appendix renders when there is a retained photo OR an incident that was
 * photographed + read but whose photo the owner has since removed (which must be DISCLOSED so the
 * "every photographed incident" claim never silently contradicts the analysis-scoped counts on
 * page 1 / Appendix A — vet-report-cold-read finding, PR 7).
 */
export function hasIncidentPhotos(snap: ReportSnapshot): boolean {
  return snap.incidentPhotos.length > 0 || snap.incidentPhotosRemoved.length > 0
}
export function photosAppendixLetter(snap: ReportSnapshot): string {
  return mealsAppendixVisible(snap) ? 'F' : 'E'
}

/**
 * CUL-875 — does the Noticed appendix render, and at which letter?
 *
 * THE LETTER IS COMPUTED, NOT `G`. The spec (§8) names it "Appendix G" on the assumption
 * that A–F always render; they do not. E is the meals appendix and is conditional, the
 * photos appendix takes E or F depending on whether meals rendered, and the "How to read"
 * page is deliberately unlettered. So on a report with no meals and no photos, Noticed is
 * **E**, and printing "G" would put a letter on the page that the letterhead's own
 * *Appendices A–D* line contradicts.
 *
 * That is not a hypothetical: the first round-2 artifact said "A–F" over a document whose
 * last appendix was D, and the cold read found a careful vet hunting for an appendix that
 * was not there — on a document whose entire pitch is "every figure traces to an
 * appendix". One source of truth for the letter, exactly as the photos appendix already
 * has. Noticed sits LAST because it is the owner's own layer beside the record, read after
 * the record, and because appending keeps every existing letter where a reader of an
 * earlier report expects it.
 */
export function hasNoticed(snap: ReportSnapshot): boolean {
  return snap.noticed !== null && snap.noticed.days.length > 0
}
export function noticedAppendixLetter(snap: ReportSnapshot): string {
  if (hasIncidentPhotos(snap)) return mealsAppendixVisible(snap) ? 'G' : 'F'
  return mealsAppendixVisible(snap) ? 'F' : 'E'
}
/** The last LETTERED appendix (drives the page-1 orient line + the divider): Noticed → photos → meals → D. */
function lastAppendixLetter(snap: ReportSnapshot): string {
  if (hasNoticed(snap)) return noticedAppendixLetter(snap)
  if (hasIncidentPhotos(snap)) return photosAppendixLetter(snap)
  return mealsAppendixVisible(snap) ? 'E' : 'D'
}

function appendixDivider(snap: ReportSnapshot): string {
  const eBit = mealsAppendixVisible(snap) ? ' &middot; E — meals &amp; intake' : ''
  const photoBit = hasIncidentPhotos(snap) ? ` &middot; ${photosAppendixLetter(snap)} — incident photos` : ''
  const noticedBit = hasNoticed(snap) ? ` &middot; ${noticedAppendixLetter(snap)} — Noticed (owner's observations)` : ''
  // The lifetime medication-history table (§4.4) is un-lettered by design (one table, not a second
  // appendix — D2) but it renders between C and D, so name it in the map where it sits, or a reader
  // scanning the contents line never learns it exists (cold-read scannability nit).
  // …AND SAY WHERE IT IS (R-13 item 8). Every other entry on this line is addressed by a
  // letter, so an entry without one sent a reader hunting for "appendix" something that does
  // not exist — the dangling-reference failure this document keeps paying for. It is
  // deliberately un-lettered (one table, not a second appendix — D2), which makes its
  // position the only address it has.
  const medHistBit =
    snap.medicationHistory && snap.medicationHistory.entries.length > 0
      ? ' &middot; medication history (as far back as the record reads) &mdash; un-lettered, immediately before D'
      : ''
  return `
  <div class="divider">
    <span class="k">End of clinical summary</span>
    The appendices are the reference record behind every figure on page&nbsp;1: A — event log &middot; B — diet history &middot; C — off-diet exposures${medHistBit} &middot; D — medications${eBit}${photoBit}${noticedBit} &middot; How to read this report.
  </div>`
}

/**
 * Is EVERY row below a witnessed time (R-13 item 9, Dr. Chen)?
 *
 * A column with one value carries no information, and on the clean fixture this one prints
 * `seen` seventeen times — decoration on the sheet a vet scans hardest, which principle 6
 * rules out. So a uniform column states itself once in the preamble and drops the chips.
 *
 * SCOPED TO `seen`, AND THAT SCOPE IS THE WHOLE RULING. The obvious rule — "when every row
 * shares a tag, say it once" — is unsafe for every other class, because a BARE time reads as
 * an exact one. That default reading is true of a witnessed column and false of the rest: a
 * record logged entirely before B-010 is uniformly `unspecified`, and dropping its tags would
 * turn a column of times nobody vouched for into a column of witnessed minutes — silence in
 * the reassuring direction, on the convention the report's own "Why a range and not a time"
 * note asks the reader to trust. A uniform `est` column fails the same way.
 *
 * So the chips go only where their absence says something true, and a MIXED column keeps all
 * of them, including the witnessed ones: there the tag on a `seen` row is what makes the one
 * `est` row visible by contrast, which is what the July cold read valued about the column.
 */
export function allTimesWitnessed(snap: ReportSnapshot): boolean {
  const log = snap.provenance.symptomLog
  return log.length > 0 && log.every((e) => timeConfidence(e) === 'seen')
}

/**
 * Appendix A's parts, so v2's event log sheet (VR2-14) prints the same sentences and the same table
 * under its own heading. `appendixA` composes them into v1's page, byte for byte as before.
 */
export interface EventLogParts {
  /** The preamble: occurred vs logged, the time-confidence gloss, the uncategorised count. */
  subHtml: string
  /** The table of every symptom event in the window. */
  tableHtml: string
  /** "Why a range and not a time", the closing note. */
  noteHtml: string
}

export function eventLogParts(snap: ReportSnapshot, stateWords = false): EventLogParts {
  const uniformSeen = allTimesWitnessed(snap)
  const rows = snap.provenance.symptomLog
    .map((e) => symptomLogRow(e, snap.timezone, uniformSeen, stateWords))
    .join('')
  const count = snap.provenance.symptomLog.length
  // Counted over the rows below with the predicate that tags them (`timeConfidence`), never
  // read off the snapshot: every row that is not `seen` — an estimate, a window, a one-sided
  // bound, or no confidence recorded — is a time the reader must treat as approximate (CUL-634).
  const eN = snap.provenance.symptomLog.filter((e) => timeConfidence(e) !== 'seen').length
  const estBit =
    eN > 0
      ? ` ${num(eN)} of the ${num(count)} events below ${eN === 1 ? 'carries' : 'carry'} no witnessed time (an estimate, a window, or none recorded); treat ${
          eN === 1 ? 'it' : 'those'
        } as approximate.`
      : ''
  // The vocabulary, where it is first used (CUL-634): the tags were defined only on the last
  // sheet and used from sheet 2. One line here; the full key stays in "How to read this report".
  // Only the classes the rows below actually use (R-11 cold read: five definitions over a
  // column of nothing but SEEN is forty words a reader has to discount), in the tag column's
  // own order; the untagged one-sided form is named as untagged so it cannot read as part of
  // the `range` entry.
  const present = new Set(snap.provenance.symptomLog.map(timeConfidence))
  const glossEntries: Array<[ReturnType<typeof timeConfidence>, string]> = [
    ['seen', '<span class="conf">seen</span> witnessed'],
    ['est', '<span class="conf">est</span> estimated'],
    ['range', '<span class="conf">range</span> found later, the window it occurred in'],
    ['bound', 'a bare &ldquo;before&rdquo; or &ldquo;after&rdquo; time is one known bound and carries no tag'],
    ['unspecified', '<span class="conf">unspecified</span> no confidence recorded'],
  ]
  const glossBit = uniformSeen
    ? // The tags are gone, so their vocabulary note goes with them — a legend for a chip the
      // sheet no longer prints is the dangling reference this document keeps paying for. The
      // FACT the column carried is kept, as a sentence, because it is the thing that makes a
      // bare time safe to read as exact.
      ' Every time below was witnessed by the owner.'
    : count > 0
      ? ` Time tags: ${glossEntries
          .filter(([k]) => present.has(k))
          .map(([, text]) => text)
          .join(' &middot; ')}.`
      : ''
  // R-15 brief 7(b) — SAID WHERE THE OVER-CLAIM IS. This preamble opens "Every symptom event
  // in the window, in order", and that is false while an `other` row exists: the allow-list
  // has eight leaves and `other` is not one, so the row reaches no count and no table. A
  // count, never the content — the notes are un-normalised owner text, and putting them in
  // front of a clinician is CUL-848's question rather than this ruling's.
  const uncat = snap.provenance.uncategorisedObservations
  const uncatBit =
    uncat > 0
      ? ` ${num(uncat)} further observation${uncat === 1 ? '' : 's'} in this window ${
          uncat === 1 ? 'was' : 'were'
        } logged under a type this report does not categorise, so ${
          uncat === 1 ? 'it is' : 'they are'
        } in none of the counts above and none of the rows below; what the owner wrote ${
          uncat === 1 ? 'for it' : 'for them'
        } is in the Culprit app.`
      : ''
  const subHtml = `Every symptom event in the window, in order. &ldquo;Occurred&rdquo; is the owner's best account of when it happened; for events found later it is a time range, not the time it was noticed. &ldquo;Logged&rdquo; is when the owner recorded it, and carries a date whenever that fell on a different day from the event; a gap between the two is expected and is itself information, since the longer it is, the more of the reported time is recall.${estBit}${glossBit}${uncatBit} For photographed incidents the automated photo-analysis fields are shown beneath the note (owner-reviewable).`
  const tableHtml = `<table>
    <caption>${num(count)} symptom event${count === 1 ? '' : 's'} &middot; ${h(fmtRange(snap.scope.startDate, snap.scope.endDate))}</caption>
    <thead>
      <tr>
        <th style="width:64px">Date</th>
        <th>Type</th>
        <th style="width:140px">Occurred (owner-reported)</th>
        <th style="width:92px">Logged</th>
        <th>Owner note &amp; photo findings</th>
      </tr>
    </thead>
    <tbody>${rows || `<tr><td colspan="5">No symptom events in this window.</td></tr>`}</tbody>
  </table>`
  const noteHtml = `<b>Why a range and not a time:</b> an event found at 07:44 but occurring around 04:00 changes the interval from the prior meal from minutes to hours — a clinically different picture. Where the owner did not witness the event, the window it occurred in is shown, not the time it was noticed. Photo findings are Culprit's read of the owner's photo, owner-reviewable; they never carry a diagnosis or a single-incident verdict (that stays in the app, off this report).`
  return { subHtml, tableHtml, noteHtml }
}

function appendixA(snap: ReportSnapshot): string {
  const { subHtml, tableHtml, noteHtml } = eventLogParts(snap)
  return `
<section class="page">
  ${appendixDivider(snap)}
  <p class="appx-title serif">Appendix A — Symptom event log</p>
  <p class="appx-sub">${subHtml}</p>
  ${tableHtml}
  ${sectionTail(
    `<p class="note" style="margin-top:9px">${noteHtml}</p>`,
    footer(snap, 'Appendix A — event log'),
  )}
</section>`
}

/**
 * The owner-reviewable, PRESENT-only photo-analysis fields as one inline string — shared by
 * Appendix A's symptom log AND Appendix E's incident-photo caption, so the two can never phrase the
 * same read differently. Completed → colour · contents · consistency · (present-only) blood/foreign;
 * a failed read → "photo not read", an uncertain one → "findings not shown" (CUL-2416); a pending one → "still processing" (never a
 * positive "no", §5.9).
 * Returns '' when there is no phenotype. NEVER an n=1 verdict/recommendation.
 */
function phenotypeFieldBits(ph: SymptomLogPhenotype | null, stateWords = false): string {
  if (!ph) return ''
  if (ph.status === 'completed') {
    // PRESENT-only (§5.9): render blood/foreign/mucus ONLY when present; silence otherwise.
    const bits = [
      ...(ph.kind === 'stool'
        ? [
            ph.bristol ? `consistency ${h(BRISTOL_LABEL[ph.bristol] ?? ph.bristol.replace(/_/g, ' '))}` : null,
            ph.stoolColour ? `colour ${h(STOOL_COLOUR_LABEL[ph.stoolColour] ?? ph.stoolColour.replace(/_/g, ' '))}` : null,
          ]
        : [
            ph.colour ? `colour ${h(ph.colour)}` : null,
            ph.contentsCategory ? `contents ${h(contentsLabel(ph.contentsCategory).toLowerCase())}` : null,
            ph.consistency ? `consistency ${h(ph.consistency.replace(/_/g, ' '))}` : null,
          ]
      ).filter((x): x is string => x !== null),
      // Mucus is monitor-tier (D5): surfaced, present-only, not bolded like a red flag.
      ...presentFlagBits(ph),
    ]
    // v2's event log names every read's state in words, completed included (spec §6.1, GAP-32):
    // a completed read with no present field otherwise prints "Photo:" and nothing, which a
    // reader cannot tell from a read that never ran. v1 keeps its own row.
    return (stateWords ? ['read completed', ...bits] : bits).join(' &middot; ')
  }
  // CUL-2390 instance 4: a pending read was never read, so "not clear enough to read" told a vet
  // there was nothing worth asking to see. Pending says pending, anchored to the report so a vet
  // does not wait on a read that may never come; failed and uncertain were read
  // and keep the legibility wording.
  // CUL-2416: uncertain and failed shared "not clear enough to read", so a hedged read (which may
  // have hinted at blood) read the same as no read, and "present" read as "finding present". Each
  // now says what happened to that photo, and both send the vet to the photo itself.
  //
  // A PRESENT red flag still prints first (adversarial pass 1, QUIET, pre-existing): the bout's
  // blood / foreign / mucus flags are unioned over every member, so the band could say "Possible
  // blood, Oct 11" while this row, its own source, said only "findings not shown".
  const present = presentFlagBits(ph)
  const lead = present.length > 0 ? `${present.join(' &middot; ')} &middot; ` : ''
  if (ph.status === 'failed') return `${lead}photo not read (the analysis did not complete); ask to see the photo`
  if (ph.status === 'uncertain') return `${lead}read uncertain, findings not shown; ask to see the photo`
  return `${lead}still processing — not read as of this report`
}

/** The PRESENT-only red flags a phenotype carries (§5.9), whatever its read state. */
function presentFlagBits(ph: SymptomLogPhenotype): string[] {
  const out: string[] = []
  if (ph.kind === 'stool') {
    if (ph.stoolBlood)
      out.push(
        `<b>blood ${
          ph.stoolBlood === 'fresh_red'
            ? 'possible fresh red (haematochezia)'
            : ph.stoolBlood === 'dark_tarry'
              ? 'possible black/tarry (melena)'
              : 'possible (subtype unread)'
        } (AI, unconfirmed)</b>`,
      )
    if (ph.mucusPresent) out.push('mucus present (AI, unconfirmed)')
  } else {
    if (ph.bloodPresent) out.push(`<b>blood ${ph.bloodPresent === 'fresh_red' ? 'possible fresh red' : 'possible coffee-ground'} (AI, unconfirmed)</b>`)
    if (ph.foreignPresent) out.push(`<b>foreign material possible (AI, unconfirmed)${ph.foreignNote ? ` — ${h(ph.foreignNote)}` : ''}</b>`)
  }
  return out
}

/** The incident types the owner can photograph for a read (vomit, stool); a cough row has none. */
const PHOTO_BEARING_TYPES: ReadonlySet<string> = new Set(['vomit', 'stool_normal', 'diarrhea'])

function symptomLogRow(e: SymptomLogEntry, tz: string | null, uniformSeen = false, stateWords = false): string {
  const dateCell = fmtLocalDay(e.occurredAt, tz)
  const occCell = occurredCell(e, tz, uniformSeen)
  const logged = loggedCell(e, tz)
  const dup = e.dupCount > 1 ? ` <span class="conf">${e.dupCount} logs</span>` : ''
  let noteCell = e.notes ? h(e.notes) : ''
  if (e.phenotype) {
    // CUL-634 — the read outlives the image, so a row can show a complete photo analysis
    // over a photo that no longer exists. Said HERE, beside the findings it qualifies,
    // rather than only as a count on the photos sheet: the findings are what a vet acts on.
    const gone = e.photoRemoved ? ` <span class="conf">photo no longer retained</span>` : ''
    noteCell += `<span class="fields"><b>Photo:</b> ${phenotypeFieldBits(e.phenotype, stateWords)}${gone}</span>`
  } else if (PHOTO_BEARING_TYPES.has(e.type)) {
    // CUL-2442: a vomit or stool row with no read printed a bare dash, which a vet cannot tell from
    // a read gone missing. Said in words, like every read state above; beside a note too, since a
    // note alone says nothing about a photo. `photoAttached` absent (an older snapshot) says the
    // record cannot tell, never "no photo".
    const said =
      e.photoAttached === true
        ? 'photo attached, no read on record'
        : e.photoAttached === false
          ? 'no photo'
          : 'no photo read'
    noteCell += `<span class="fields"><b>Photo:</b> ${said}</span>`
  }
  return `<tr><td class="num">${h(dateCell)}</td><td>${h(symptomLabel(e.type))}</td><td>${occCell}${dup}</td><td class="num">${h(
    logged,
  )}</td><td>${noteCell || '&mdash;'}</td></tr>`
}

/**
 * Appendix A's LOGGED cell (CUL-977) — the moment the OWNER recorded the event, carrying its
 * DATE whenever that falls on a different local day from the event itself.
 *
 * The pair (OCCURRED, LOGGED) exists to show the logging DELAY, because that is what tells a
 * clinician how much of a reported minute is observation and how much is recall — the report
 * argues this itself in "Why a range and not a time". A bare `HH:MM` cannot say "two days
 * later", so on the v15 artifact a window of ~07:02–17:40 on Aug 19, recorded at 09:04 on
 * Aug 21, printed as `logged 09:04` beside it: read off the page, the window closed eight and
 * a half hours AFTER the row was created. The cold read did not read that as a missing date.
 * It read it as a record contradicting itself, and filed a blocking data-integrity finding
 * against the RANGE convention — the one this appendix most needs trusted.
 *
 * C-19 is why this is cheap: a date anchored to the record is free, and only a DURATION would
 * need the detection engine's floors. Nothing here claims a duration; the two dates sit side
 * by side and the reader does their own arithmetic.
 *
 * Two rules hold it honest:
 *
 *  • BOTH DAYS ARE PARSED, never compared as text (C-40). A locally-written row and a
 *    PostgREST-hydrated one are two spellings of one instant (`…T04:00:00.000Z` vs
 *    `…T04:00:00+00:00`), and a day boundary is exactly where these rows sit.
 *    `localDayKeyOf` takes both through `Date.parse` and an `Intl` zone format, so the
 *    comparison is between derived local day keys and never between the stored strings.
 *
 *  • THE DAY IS THE OWNER'S, not UTC. 23:30 in Chicago is 04:30 UTC the next day: judged in
 *    UTC, an event and its log twenty minutes apart would claim a day's delay, and a genuine
 *    cross-midnight delay would hide. The anchor is `occurredAt` — the same value the row's
 *    own Date column prints — so this cell can never contradict the cell beside it.
 *
 * THE YEAR IS DECIDED ONCE FOR THE PAIR, and the pair is this ROW — not the window. C-19
 * needs a year here because this is one of the few dates on the page the letterhead range
 * does not bound: logging can postdate the window end, so a January log of a December event
 * must say which January. The obvious source, `fmtLocalDayScoped`, stamps against the
 * WINDOW's year, and its own header warns that a conditional year is worse than none once
 * two dates share a sentence. This row has two: the Date column, which is always bare.
 *
 * On a window that spans New Year — which the 90-day fallback produces every winter — that
 * combination prints `Dec 15` beside `Dec 17, 2025`, and the bare one inherits the window's
 * 2026. Read literally, the row is again logged before it happened: the exact failure this
 * whole change exists to remove, re-introduced by the fix for it one column over.
 *
 * So the year is stamped when the two LOCAL YEARS of this row differ, and never otherwise.
 * That keeps the pair internally consistent at every window shape, and still answers C-19's
 * question, because a stamped later date implies the bare earlier one.
 */
function loggedCell(e: SymptomLogEntry, tz: string | null): string {
  const time = fmtLocalTime(e.loggedAt, tz)
  const occDay = localDayKeyOf(e.occurredAt, tz)
  const logDay = localDayKeyOf(e.loggedAt, tz)
  if (logDay === occDay) return time
  return logDay.slice(0, 4) === occDay.slice(0, 4)
    ? `${fmtLocalDay(e.loggedAt, tz)}, ${time}`
    : `${fmtDayYear(logDay)}, ${time}`
}

/**
 * A row's time-confidence CLASS — the ONE predicate behind Appendix A's tag column AND its
 * preamble count (CUL-634; C-3: a count beside an enumeration is a claim about the
 * enumeration, and it uses the predicate the rows use). The preamble used to read the
 * snapshot's `estimatedOrWindowCount`, which counts `estimated` + `window` only, so the
 * `unspecified` rows — which the legend itself says to treat as approximate — were left out:
 * "5 of them" over a twelve-row log where six carried no witnessed time.
 *
 *   seen         witnessed — the one class with an exact time
 *   est          an estimated time (a window with no bound at all degrades to one)
 *   range        a two-sided window
 *   bound        a ONE-SIDED window: "before HH:MM" / "after HH:MM". The words are the tag, so
 *                the cell carries no `range` chip beside them — the chip restated what the
 *                cell already said (CUL-634)
 *   unspecified  logged before B-010, no confidence recorded
 */
export function timeConfidence(
  e: Pick<SymptomLogEntry, 'occurredAtConfidence' | 'occurredAtEarliest' | 'occurredAtLatest'>,
): 'seen' | 'est' | 'range' | 'bound' | 'unspecified' {
  const conf = e.occurredAtConfidence
  if (conf === 'window') {
    if (e.occurredAtEarliest && e.occurredAtLatest) return 'range'
    if (e.occurredAtEarliest || e.occurredAtLatest) return 'bound'
    return 'est'
  }
  if (conf === 'estimated') return 'est'
  if (conf === 'witnessed') return 'seen'
  return 'unspecified'
}

/** B-010 occurred cell — witnessed=exact+seen, estimated=~time+est, window=range+range. */
function occurredCell(e: SymptomLogEntry, tz: string | null, uniformSeen = false): string {
  switch (timeConfidence(e)) {
    case 'bound':
      // One-sided window — the "Sometime before/after" capture mode records a single bound
      // (occurred_at IS that bound, B-010 addendum). The first real artifact rendered these as
      // bare, precise-looking points with no tag while the preamble still counted them as
      // windowed — the exact false precision §4/B-010 forbids. Render the bound the owner
      // actually asserted, as words: "before 06:45" IS the confidence statement.
      return e.occurredAtLatest
        ? num(`before ${fmtLocalTime(e.occurredAtLatest, tz)}`)
        : num(`after ${fmtLocalTime(e.occurredAtEarliest!, tz)}`)
    case 'range':
      return `${num(`~${fmtLocalTime(e.occurredAtEarliest!, tz)}–${fmtLocalTime(e.occurredAtLatest!, tz)}`)} <span class="conf">range</span>`
    case 'est':
      return `${num(`~${fmtLocalTime(e.occurredAt, tz)}`)} <span class="conf">est</span>`
    case 'seen':
      // R-13 item 9 — the chip is dropped only when EVERY row is witnessed, and the preamble
      // then states it once. See `allTimesWitnessed` for why no other class may do this.
      return uniformSeen
        ? num(fmtLocalTime(e.occurredAt, tz))
        : `${num(fmtLocalTime(e.occurredAt, tz))} <span class="conf">seen</span>`
    case 'unspecified':
      // null confidence (legacy rows logged before B-010) — tag it explicitly. A bare time in a
      // column of tagged rows reads as MORE certain than a witnessed one, the reassuring
      // direction; the honest render says the confidence was never recorded. Drawn with the
      // estimate's "~" as well (cold read round 2): at minute precision it was visually
      // identical to a witnessed time, distinguished only by a small grey chip, on the block
      // whose own closing note explains why a wrong minute changes the clinical picture.
      return `${num(`~${fmtLocalTime(e.occurredAt, tz)}`)} <span class="conf">unspecified</span>`
  }
}

/**
 * Meals & intake appendix (Appendix E). Renders whenever the owner logged meals in the window —
 * NOT only on an intake-decline flag (#7/#8: the first real artifact discarded the wet-diet meals
 * before render, so a substantial part of the diet was invisible and the page-1 feeding line cited
 * a non-existent appendix). Two layers:
 *   1. A grouped meal-item summary (always, when meals were logged) — the actual foods fed as
 *      meals, grouped like the off-diet table so a wet diet is named + traceable.
 *   2. The detailed recent-meals list + last-full-meal anchor (B-213) — ONLY when a reduced-intake
 *      flag fired, giving the page-1 intake figures ("how long off food") their meal-by-meal home.
 * Escalate-only voice throughout: a declined meal is a possible health signal, NEVER "picky";
 * free-fed food is unobserved, unrated, and never appears here.
 *
 * Lettering: this is appendix E and the closing "How to read" page is deliberately unlettered, so
 * a report with no logged meals runs A–D with no gap (a hardcoded "F" read as a missing page on
 * the first real artifact).
 */
/** Appendix E's opening paragraph, shared with v2's intake sheet (CUL-2293); only the pointer to
 *  the free-fed and treat appendices varies, and with none printed that clause is left out whole. */
export function mealsIntroHtml(ptr: SectionPointers = V1_SECTION_POINTERS): string {
  const listed =
    ptr.freeFedAndTreats === null
      ? 'A food logged as a meal is listed here even where its format also counts it as a treat or as human food.'
      : `${ptr.freeFedAndTreats}; a food logged as a meal is listed here even where its format also counts it as a treat or as human food.`
  return `The meals the owner logged in this window: the foods fed as discrete meals. ${listed} &ldquo;Intake&rdquo; is what the owner recorded after each meal; a declined or barely-touched meal is a possible health signal, never &ldquo;picky.&rdquo; A meal logged with no intake recorded is counted and shown as &ldquo;not recorded&rdquo;: its intake is unknown, neither eaten nor refused. Free-fed food is not directly observed and is not rated, so it does not appear here. Meals are grouped by food below; the time of each individual meal is in the Culprit app.`
}

function mealsAppendix(snap: ReportSnapshot): string {
  const items = snap.diet.mealItems
  const log: IntakeLogEntry[] = snap.provenance.intakeLog
  if (!mealsAppendixVisible(snap)) return ''
  const foot = footer(snap, 'Appendix E — meals & intake')
  // The `*` is only legible where the sheet defines it — a marker whose legend sits two
  // pages back is a marker a reader ignores. Emitted only when this table actually
  // rendered one.
  const mealItemsBlock = `${items.length > 0 ? mealItemsTable(snap, items) : ''}
  ${
    items.length > 0 && items.some((i) => i.proteinSet.offTrial.length > 0)
      ? offTrialFootnote(snap.diet.trialTargetProtein)
      : ''
  }`
  return `
<section class="page">
  <p class="appx-title serif">Appendix E — Meals &amp; intake</p>
  <p class="appx-sub">${mealsIntroHtml()}</p>
  ${
    // The intake table can be a sheet tall, so it is never the anchor: measured on the
    // `refused` fixture, wrapping it whole pushed it to a fresh sheet and cost a page. Its
    // closing note anchors the footer instead; with no intake table the grouped meal-items
    // table (a few rows) does.
    log.length > 0 ? mealItemsBlock : sectionTail(mealItemsBlock, foot)
  }
  ${log.length > 0 ? intakeDetailTable(snap, log, foot) : trialDietRatingsBlock(snap, [])}
</section>`
}

/** The narrow Diet-not-eaten flag's refusal fact, when one leads the band (CUL-2529). */
function narrowTrialRefusal(snap: ReportSnapshot): { refused: number; rated: number } | null {
  for (const f of snap.safetyFlags) {
    if (f.kind !== 'trial_diet_refusal' || !f.refusal || f.refusal.population === 'meal_record') continue
    return { refused: f.refusal.refusedFeedings, rated: f.refusal.ratedFeedings }
  }
  return null
}

/** Below "ate most": the flag's unfinished threshold (`feedingWasFinished` reads most/all as finished). */
function flagCountsUnfinished(r: string): boolean {
  const k = r.trim().toLowerCase()
  return k !== 'all' && k !== 'most'
}

/**
 * CUL-2529 instance 7 (QUIET) — THE FLAG'S POPULATION, TRACEABLE. "2 of 4 rated feedings carrying the
 * trial diet" pointed at this appendix, whose intake table lists meals only: Nyx's two treat ratings
 * (Sep 28, and Oct 8, one of the two unfinished) appeared nowhere. This lists the rated trial-diet
 * feedings the table above does not show, and says how the two add up to the flag's count, or that
 * they do not (different spans), never hiding the gap. Printed only beside a narrow Diet-not-eaten
 * flag; part of the shared intake table, so v2's reprint carries it too.
 */
function trialDietRatingsBlock(snap: ReportSnapshot, log: readonly IntakeLogEntry[]): string {
  const fact = narrowTrialRefusal(snap)
  const all = snap.provenance.trialDietRatings
  if (!fact || !all || all.length === 0) return ''
  const shown = new Set(log.map((e) => e.eventId))
  const extra = all.filter((r) => !shown.has(r.eventId))
  if (extra.length === 0) return ''
  const tz = snap.timezone
  const inTable = all.length - extra.length
  const unfinished = all.filter((r) => flagCountsUnfinished(r.intakeRating)).length
  const reconciles = all.length === fact.rated && unfinished === fact.refused
  const body = extra
    .map((r) => {
      const cell = flagCountsUnfinished(r.intakeRating)
        ? `<b>${h(intakeLabel(r.intakeRating))}</b>`
        : h(intakeLabel(r.intakeRating))
      return `<tr><td class="num">${h(fmtLocalDay(r.occurredAt, tz))}</td><td class="num">${h(
        fmtLocalTime(r.occurredAt, tz),
      )}</td><td>${r.foodLabel ? h(r.foodLabel) : '&mdash;'}${r.isTreat ? ' <span class="conf">treat</span>' : ''}</td><td>${cell}</td></tr>`
    })
    .join('')
  const sum = inTable > 0
    ? `With the ${num(inTable)} trial-diet ${inTable === 1 ? 'meal' : 'meals'} in the table above, these are`
    : 'These are'
  const note = reconciles
    ? `${sum} the ${num(fact.rated)} rated feedings behind the Diet not eaten flag; it counts the ${num(
        fact.refused,
      )} rated below &ldquo;ate most&rdquo; (${all
        .filter((r) => flagCountsUnfinished(r.intakeRating))
        .map((r) => h(fmtLocalDay(r.occurredAt, tz)))
        .join(', ')}) as left unfinished, and ${num(
        all.filter((r) => r.intakeRating.trim().toLowerCase() === 'all').length,
      )} of the ${num(fact.rated)} were rated &ldquo;ate it all&rdquo;.`
    : `The Diet not eaten flag counts ${num(fact.refused)} of ${num(
        fact.rated,
      )} rated feedings over the trial days it covers; these rows and the trial-diet meals above are the rated feedings of the trial diet in this report&rsquo;s window. The two are taken over different spans, so their counts can differ.`
  return `
  <p class="note lead" style="margin-top:16px"><b>Rated feedings carrying the trial diet, not in the table above</b> &mdash; treats included, oldest first. ${note}</p>
  <table>
    <thead><tr><th style="width:64px">Date</th><th style="width:58px">Time</th><th>Food</th><th style="width:150px">Intake</th></tr></thead>
    <tbody>${body}</tbody>
  </table>`
}

/**
 * CUL-2529 instance 7 — the flag's unfinished feedings, named by day and kind, when the listed rows
 * reconcile with its count and there are at most three. Otherwise nothing: appendix E lists them.
 */
export function refusalUnfinishedNamed(snap: ReportSnapshot, refused: number, rated: number): string {
  const rows = snap.provenance.trialDietRatings
  if (!rows || rows.length !== rated) return ''
  const un = rows.filter((r) => flagCountsUnfinished(r.intakeRating))
  if (un.length !== refused || un.length === 0 || un.length > 3) return ''
  const tz = snap.timezone
  // Cold read at f8acadc (QUIET stopgap, filed for a ruling): the flag counts "ate most" as finished,
  // so "2 of 4 left unfinished" stood over a record where none of the 4 was eaten in full. The
  // fully-eaten count rides beside it; the flag's own count and threshold are unchanged.
  const full = rows.filter((r) => r.intakeRating.trim().toLowerCase() === 'all').length
  return ` (${un
    .map((r) => `${h(fmtLocalDay(r.occurredAt, tz))}, ${r.isTreat ? 'a treat' : 'a meal'}, ${h(intakeLabel(r.intakeRating).toLowerCase())}`)
    .join('; ')}; ${num(full)} of the ${num(rated)} rated &ldquo;ate it all&rdquo;)`
}

/** A share the record holds only as a proportion (§6): a common fraction when it is one,
 *  else rounded to 5%. The owner's estimate, always labelled as such where it prints. */
function proportionWord(share: number | null): string {
  if (share === null) return 'ratio not recorded'
  if (share >= 0.999) return 'on its own'
  const FRACTIONS: Array<[number, string]> = [[1 / 4, '¼'], [1 / 3, '⅓'], [1 / 2, '½'], [2 / 3, '⅔'], [3 / 4, '¾']]
  const hit = FRACTIONS.find(([v]) => Math.abs(v - share) < 0.01)
  return hit ? `about ${hit[1]}` : `~${Math.round((share * 100) / 5) * 5}%`
}

/**
 * Page 1's switch row (spec §6.1, §6.2, P-6). Day 1 stays the owner's; what follows is
 * read off the meals. The first-exclusive date prints only when it is LATER than Day 1 or
 * cannot be read: a run that reaches Day 1 agrees with the owner and adds nothing. The
 * wording never says "trial diet only": a permitted treat is on the list too, and a
 * mix after Day 1 can contradict any such claim (§6.2).
 */
export function trialSwitchLine(t: TrialBlock, day: (d: string) => string): string | null {
  const x = t.transition ?? null
  const mixedAfter = t.exposures.mixedWithTrialDiet ?? 0
  if (!x && mixedAfter === 0) return null
  const parts: string[] = [`Day 1 (${h(day(t.startedAt))}) is the date the owner entered.`]
  if (x?.firstFedDate) {
    const others = x.otherFoodLabels.length > 0 ? x.otherFoodLabels.map(h).join(', ') : 'another food'
    const how = x.firstFedMixed
      ? `, mixed with ${others}, trial diet ${h(proportionWord(x.firstFedShare))} of what went into the bowl (owner&rsquo;s estimate, not what was eaten)`
      : ''
    // "In this record" leads, because the read reaches a bounded way back and an earlier
    // feeding may sit behind it (adversarial pass 2, break 9).
    parts.push(`In this record, the trial diet was first fed ${h(day(x.firstFedDate))}${how}.`)
    const fed = x.fedDaysBeforeDay1
    const mixed = x.mixedDaysBeforeDay1
    parts.push(
      `It was fed on ${num(fed)} day${fed === 1 ? '' : 's'} before Day 1${
        mixed > 0 ? `, mixed with ${others} on ${num(mixed)} of them` : ''
      }.`,
    )
  }
  if (x?.firstExclusive?.kind === 'after') {
    parts.push(`First day of an unbroken run of logged days with only foods on the trial&rsquo;s list: ${h(day(x.firstExclusive.date))}.`)
  } else if (x?.firstExclusive?.kind === 'unknown') {
    parts.push('When feeding became only foods on the trial&rsquo;s list cannot be read from the record: an unlogged day or a later mix sits where it would be.')
  }
  if (mixedAfter > 0) {
    parts.push(
      `<b>After Day 1, ${num(mixedAfter)} off-diet feeding${mixedAfter === 1 ? ' was a mixed bowl' : 's were mixed bowls'} that also held the trial diet.</b>`,
    )
  }
  return parts.join(' ')
}

/**
 * Page 1's new-foods row (spec §6.3): each food fed after the trial ended that was never
 * on its list, its first and last feeding, its ramp, and the symptoms logged inside its
 * forward windows (the union of per-feeding windows, same day excluded). SIDE BY SIDE,
 * never as attribution, and a zero is never "none": unlogged days are always possible.
 */
export function trialNewFoodsLine(
  t: TrialBlock,
  day: (d: string) => string,
  symptomName: (type: string) => string,
  /** A short events pull: feedings are events, so the in-trial count is a floor. */
  eventsIncomplete = false,
): string | null {
  const newFoods = t.newFoods ?? []
  if (newFoods.length === 0) return null
  const atLeast = eventsIncomplete ? 'at least ' : ''
  const windowDays = CHALLENGE_WINDOW_DAYS[t.species]
  const foods = newFoods.map((f) => {
    const first = dayKeyOfIndex(f.firstFedDayIndex)
    const last = dayKeyOfIndex(f.lastFedDayIndex)
    const span = first === last ? h(day(first)) : `${h(day(first))} &ndash; ${h(day(last))}`
    const firstShare = f.ramp[0]?.share ?? null
    const lastShare = f.ramp[f.ramp.length - 1]?.share ?? null
    // Cold read: "on its own of what went into the bowl → about ⅓" could not be parsed. Each end
    // says what it is: fed on its own, or a share of the bowl.
    const shareText = (x: number | null): string =>
      x !== null && x >= 0.999 ? 'fed on its own' : `${proportionWord(x)} of what went into the bowl`
    const ramp =
      f.ramp.length > 1 && firstShare !== lastShare
        ? `, ${h(shareText(firstShare))} at first, then ${h(shareText(lastShare))} (owner&rsquo;s estimate, not what was eaten)`
        : firstShare !== null && firstShare < 0.999
          ? `, ${h(proportionWord(firstShare))} of what went into the bowl (owner&rsquo;s estimate, not what was eaten)`
          : ''
    const counts = new Map<string, number>()
    for (const s of f.symptomsInWindow) counts.set(s.eventType, (counts.get(s.eventType) ?? 0) + 1)
    const symptoms =
      counts.size > 0
        ? [...counts.entries()].map(([type, n]) => `${h(symptomName(type))} &times;${num(n)}`).join(', ')
        : '0 logged'
    // The denominator rides with the count: a quiet window over unlogged days is not a
    // clean one (cold read, CUL-2052).
    // "Anything logged on 10 of 10" read as symptoms on 10 of 10 (cold read): it is coverage, and says so.
    const coverage = `the record holds an entry of any kind on ${num(f.windowDaysLogged)} of the ${num(f.windowDaysElapsed)} window day${
      f.windowDaysElapsed === 1 ? '' : 's'
    } so far`
    const fed = `${num(f.ramp.length)} feeding${f.ramp.length === 1 ? '' : 's'} on ${num(f.fedDays)} day${f.fedDays === 1 ? '' : 's'}`
    // CUL-2481: FED DURING THE TRIAL TOO, said beside it. The derivation reads only the days after
    // the end, so on Nyx's record a chicken food fed on the trial's last two days printed with its
    // first post-trial day as if it were new. A stored copy without `inTrial` falls back to the
    // trial's own off-diet itemisation, by the same label.
    const inTrial = f.inTrial !== undefined ? f.inTrial : inTrialFromExposures(t, f.label)
    // A window cropped at the trial's start sees only part of it (adversarial pass 1): scoped, never whole.
    const cropped = t.trialDaysOutsideRange.before > 0 ? ' in the trial days this report covers' : ''
    const during = inTrial
      ? ` <b>Also fed during the trial</b>${cropped}: ${atLeast}${num(inTrial.feedings)} feeding${inTrial.feedings === 1 ? '' : 's'} from ${h(
          day(inTrial.firstDate),
        )}, off the trial diet (dated in appendix&nbsp;C).`
      : ''
    return `${h(f.label)}: ${fed} after the trial, ${span}${ramp}.${during} Symptoms logged within ${num(windowDays)} days after a feeding: ${symptoms} (${coverage}).`
  })
  return `${foods.join(' ')} Shown side by side with the feedings, not as a cause.`
}

/** A stored copy's in-trial feedings of an off-list food, from the trial's off-diet itemisation (the
 *  only place such a feeding can sit: a food never on the list is off-diet whenever it is fed). A
 *  mixed bowl is matched by its component names. */
function inTrialFromExposures(t: TrialBlock, label: string): { feedings: number; firstDate: string } | null {
  let feedings = 0
  let first: string | null = null
  for (const x of t.exposures.items) {
    const names = x.label?.endsWith(', mixed') ? x.label.slice(0, -', mixed'.length).split(' + ') : [x.label]
    if (!names.includes(label)) continue
    feedings += 1
    const d = dayKeyOfIndex(x.dayIndex)
    if (first === null || d < first) first = d
  }
  return first === null ? null : { feedings, firstDate: first }
}

/**
 * The off-diet days as a reader checks them: up to four named, otherwise the count and the span. The
 * year is stamped once per band (C-19), on both ends only when the band crosses a year.
 */
export function dayListText(days: readonly string[]): string {
  const ordered = [...new Set(days)].sort()
  if (ordered.length === 0) return ''
  const first = ordered[0]
  const last = ordered[ordered.length - 1]
  const crossesYear = first.slice(0, 4) !== last.slice(0, 4)
  if (ordered.length === 1) return `on ${h(fmtDayYear(first))}`
  if (ordered.length <= 4) {
    const named = ordered.map((d, i) =>
      i === ordered.length - 1 || crossesYear ? h(fmtDayYear(d)) : h(fmtDay(d)),
    )
    return `on ${named.slice(0, -1).join(', ')} and ${named[named.length - 1]}`
  }
  return `on ${num(ordered.length)} days between ${h(crossesYear ? fmtDayYear(first) : fmtDay(first))} and ${h(
    fmtDayYear(last),
  )}`
}

/**
 * CUL-2516 — "Interpreting this record"'s off-diet sentence. States the break (the trial diet was not
 * fed exclusively), its count and its days, and names the timing finding when one of its proteins is
 * among the proteins those feedings carried (Cooper: beef jerky on the vomit days). The count stays a
 * floor: an unlogged feeding is always possible, never the other way round.
 */
function offDietBottomLine(snap: ReportSnapshot, countScope: string): string {
  const t = snap.trial!
  const { when, timing } = offDietDetail(snap)
  // CUL-747: below the coverage floor the count stands bare, never "N of M".
  const n = t.exposures.offDiet
  const counted = t.belowCoverageFloor
    ? `${num(n)} feeding${n === 1 ? '' : 's'}`
    : `${num(n)} of ${num(t.exposures.totalFeedings)} feedings`
  return `<b>The trial diet was not fed exclusively:</b> ${counted} ${countScope} did not match it${when} (appendix&nbsp;C; a floor, not a total), so this record shows an elimination that was broken, not a clean one.${timing}`
}

/**
 * CUL-2707 — the off-diet sentence when the refusal sentence leads the box. The refusal is the bottom
 * line, so this one states the off-diet feedings as a fact: their count (no denominator, which would
 * count the refused bowls as feedings of the diet), their days and the timing counts, and no verdict
 * on the elimination.
 */
function offDietBesideRefusal(snap: ReportSnapshot): string {
  const n = snap.trial!.exposures.offDiet
  const { when, timing } = offDietDetail(snap)
  return `<b>Also fed off the trial diet:</b> ${num(n)} feeding${n === 1 ? '' : 's'}${offDietFoodsBit(snap)}${when} (appendix&nbsp;C; a floor, not a total).${timing}`
}

/**
 * CUL-2715 — WHAT the off-diet feedings were, beside the refusal: "1 feeding on May 10" left the vet to
 * guess whether it was a treat or a second diet. Each food by its label with the proteins the record
 * read from it, or "ingredient list not read" where none was. Named only when the listed feedings are
 * the whole count, so a name never stands for feedings it does not cover; three foods, then a count.
 */
function offDietFoodsBit(snap: ReportSnapshot): string {
  const t = snap.trial!
  const off = t.exposures.items.filter((x) => x.classification.offDiet)
  if (off.length === 0 || off.length !== t.exposures.offDiet) return ''
  // CUL-2813 (QUIET): a named protein never hides an off-diet food with nothing on file. `partUnread` is a bowl's other food;
  // `wholeUnread` counts feedings under this label with nothing read, which a sibling's protein hid.
  const groups = new Map<
    string,
    { label: string | null; count: number; proteins: Set<string>; unread: boolean; partUnread: boolean; wholeUnread: number }
  >()
  for (const x of off) {
    const key = x.label ?? ''
    const g =
      groups.get(key) ??
      { label: x.label, count: 0, proteins: new Set<string>(), unread: false, partUnread: false, wholeUnread: 0 }
    g.count += 1
    for (const a of x.classification.antigens) g.proteins.add(a.toLowerCase())
    if (!x.panelWasRead) g.unread = true
    if (bowlPartUnread(x)) g.partUnread = true
    if (x.classification.antigens.length === 0 && !x.panelWasRead) g.wholeUnread += 1
    groups.set(key, g)
  }
  const ordered = [...groups.values()].sort((a, b) => b.count - a.count)
  const food = (g: (typeof ordered)[number], times: boolean): string => {
    const what = g.label ? h(g.label) : 'a food with no name logged'
    const carried =
      g.proteins.size > 0
        ? `, carrying ${h(proteinList([...g.proteins].sort()))}${g.partUnread ? `; ${BOWL_PART_UNREAD}` : ''}${
            g.wholeUnread > 0 ? `; ingredient list not read for ${num(g.wholeUnread)} of these feedings` : ''
          }`
        : g.unread
          ? ', ingredient list not read'
          : ''
    return `${what}${times ? ` &times;${num(g.count)}` : ''}${carried}`
  }
  // One food reads as a phrase; several as a list beside the count, each with its own count.
  if (ordered.length === 1) {
    const one = food(ordered[0], false)
    // The closing comma pairs the carrying clause's opening one; a bare name takes none.
    return ` of ${one}${one.includes(', ') ? ',' : ''}`
  }
  const named = ordered.slice(0, 3).map((g) => food(g, true))
  const rest = ordered.length - named.length
  return ` (${named.join('; ')}${rest > 0 ? `; and ${num(rest)} other food${rest === 1 ? '' : 's'}` : ''})`
}

/**
 * CUL-2715 (Dr. Chen cold read) — on a total refusal, HOW MUCH was eaten. "0 of 21 finished" reads as
 * starvation or as nothing logged, and partial intake against none changes the lipidosis urgency. The
 * grades are the trial diet's own feedings' (`trialDietIntakeGrades`, by classification, never a label
 * or a count match against another food), stated only where they are exactly the refusal fact: over
 * the trial diet, adding up to its rated count, and holding no finished grade (adversarial pass 1,
 * QUIET: a rival food's "ate it all" matched by count alone stood beside a total refusal). Otherwise
 * the sentence stands as it was; the ratings stay in appendix E.
 */
function refusalGradeBit(
  snap: ReportSnapshot,
  fact: NonNullable<NonNullable<ReportSnapshot['trial']>['rangeRefusal']>,
): string {
  const grades = snap.trial?.trialDietIntakeGrades
  if (fact.population !== 'trial_diet' || !grades || grades.length === 0) return ''
  if (grades.reduce((a, g) => a + g.count, 0) !== fact.ratedFeedings) return ''
  if (grades.some((g) => g.rating === 'all' || g.rating === 'most')) return ''
  if (grades.length === 1) {
    return `; the owner rated every one &ldquo;${h(intakeLabel(grades[0].rating).toLowerCase())}&rdquo;`
  }
  return `; the owner rated them ${grades
    .map((g) => `&ldquo;${h(intakeLabel(g.rating).toLowerCase())}&rdquo; &times;${num(g.count)}`)
    .join(' &middot; ')}`
}

/**
 * CUL-2707 / CUL-2714 — the record documents a refusal: over the whole range, most of the trial diet's
 * RATED feedings were left unfinished (a share of the rated bowls, not of every bowl), and the off-diet feedings are not the majority. There the refused bowls are not
 * feedings of the diet, so no off-diet count on any surface (box, headline, tile) takes them as its
 * denominator. One predicate for all three, so they cannot disagree.
 *
 * Adversarial pass 1 (QUIET): only the whole-range fact. The owner's stop reason alone, or the 14-day
 * recent-onset fact over weeks of eating, does not make the refused bowls the denominator's bulk.
 * Adversarial pass 2 (LOUD): five refused bowls beside 43 kibble feedings out of 64 are not a
 * denominator of refused bowls; where off-diet feedings are the majority the ratio stays.
 */
export function trialRefusalDocumented(t: NonNullable<ReportSnapshot['trial']>): boolean {
  return refusalDocumentedOn(t)
}

/**
 * CUL-747 — §5.2 IS TWO-SIDED, AND THE ACCUSING SIDE IS THE ONE EVERY SURFACE MUST ASK TOO.
 * Below the coverage floor the report already refuses "clean"; on 8 of 28 logged days it still
 * printed `7 / 8` in the scan grid. A ratio over a record that sparse is a rate the record cannot
 * carry, so the denominator goes and the count stands bare beside the coverage it was read on
 * (ruling sheet §1.4, 2026-09-23). The count is a floor and is never withheld. The refusal reason
 * (CUL-2714) is the other case where the denominator lies; both live here so every site that
 * prints `offDiet` over `totalFeedings` switches on one predicate.
 */
export function offDietRatioWithheld(t: NonNullable<ReportSnapshot['trial']>): boolean {
  return trialRefusalDocumented(t) || t.belowCoverageFloor
}

/**
 * CUL-747 — the coverage reading that TRIPPED the floor, or '' above it. `belowCoverageFloor` is the
 * less reassuring of `coverage` (the report's range) and `gateCoverage` (the whole elapsed trial, wider
 * on an extended one), so printing `coverage` alone could name a reading above the floor as the reason
 * (adversarial pass 1, QUIET: 20 of 28 shown while 22 of 56 tripped it). The range reading leads when
 * it is the one below; the trial-wide one is named as the trial's.
 */
function belowFloorCoverageText(t: NonNullable<ReportSnapshot['trial']>): string {
  if (!t.belowCoverageFloor) return ''
  const below = (c: { daysLogged: number; daysElapsed: number } | null): boolean =>
    !!c && c.daysElapsed > 0 && c.daysLogged / c.daysElapsed < COVERAGE_FLOOR
  if (t.coverage && (below(t.coverage) || !below(t.gateCoverage))) {
    return `meals logged on ${num(t.coverage.daysLogged)} of ${num(t.coverage.daysElapsed)} days`
  }
  if (t.gateCoverage && below(t.gateCoverage)) {
    return `meals logged on ${num(t.gateCoverage.daysLogged)} of the trial&rsquo;s ${num(t.gateCoverage.daysElapsed)} days`
  }
  return 'a record below the coverage floor'
}

/** The off-diet feedings' days and the timing counts of the proteins they carried, for either sentence. */
function offDietDetail(snap: ReportSnapshot): { when: string; timing: string } {
  const t = snap.trial!
  const off = t.exposures.items.filter((x) => x.classification.offDiet)
  const days = off.map((x) => dayKeyOfIndex(x.dayIndex))
  const when = days.length > 0 ? ` ${dayListText(days)}` : ''
  const carried = new Set(off.flatMap((x) => x.classification.antigens.map((a) => a.toLowerCase())))
  // The timing counts are stated here rather than pointed to: this block is reprinted on v2's diet
  // sheet, where a pointer to page 1 would dangle. Same words as the timing line; the tier rides with
  // each, so an Early finding never reads as confirmed.
  const c = snap.correlation
  const carries = (f: EstablishedCorrelation): boolean =>
    (f.proteins && f.proteins.length > 0 ? f.proteins : [f.protein]).some((p) => carried.has(p.toLowerCase()))
  const clauses = [
    ...(c.established ?? []).filter(carries).map((f) => ({ f, tier: 'reached the established association threshold' })),
    ...(c.early ?? []).filter(carries).map((f) => ({ f, tier: 'an early signal, not confirmed' })),
  ].map(
    ({ f, tier }) =>
      `${h(capProtein(f.protein))} ${f.proteins && f.proteins.length > 1 ? 'were' : 'was'} in the ${num(
        f.correlationWindowHours,
      )}&nbsp;h before ${num(f.caseExposed)} of ${num(f.matchedPairs)} ${h(
        symptomLabel(f.symptomType).toLowerCase(),
      )} episodes (${tier})`,
  )
  const timing = clauses.length > 0 ? ` Of the proteins those feedings carried: ${clauses.join('; ')}.` : ''
  return { when, timing }
}

/** 'YYYY-MM-DD' for an epoch-day index (UTC read, the inverse of `localDayIndexOf`). */
function dayKeyOfIndex(dayIndex: number): string {
  return new Date(dayIndex * 86_400_000).toISOString().slice(0, 10)
}

/**
 * One food's share of a mixed bowl, AS THE OWNER ENTERED IT and labelled as their estimate
 * (T8): a chip's fraction as a fraction, measured amounts as amounts, a typed percentage
 * rounded to 5% with "~". A missing share is "ratio not recorded", never a default 50/50.
 */
export function shareWord(s: MixShare | null, missingFood = false): string {
  if (!s) return 'not in this bowl'
  if (s.shareSource === 'amounts' && s.amountValue !== null && s.amountUnit) {
    // Plain text: `mixRampText` is escaped whole where it prints, so `num()`'s markup printed as
    // a literal `<span class="num">` beside the amount (CUL-3169, along the way).
    return `${s.amountValue} ${s.amountUnit}`
  }
  // CUL-3169 (QUIET): a bowl missing a food from its record normalised its shares over the foods
  // it names, so the trial diet beside an unrecorded food printed "~100%". A measured amount
  // above is true on its own; a share of the whole bowl cannot be read.
  if (missingFood) return 'share not known'
  if (s.normalizedShare === null) return 'ratio not recorded'
  if (s.shareSource === 'preset') {
    const FRACTIONS: Array<[number, string]> = [[1 / 4, '¼'], [1 / 3, '⅓'], [1 / 2, '½'], [2 / 3, '⅔'], [3 / 4, '¾']]
    const hit = FRACTIONS.find(([v]) => Math.abs(v - s.normalizedShare!) < 0.01)
    if (hit) return `about ${hit[1]}`
  }
  return `~${Math.round((s.normalizedShare * 100) / 5) * 5}%`
}

/** Appendix E's ramp for a mix row: every food named with its share in the first bowl
 *  and the last, so a ramp cannot print inverted (spec §7.3). The owner's estimate. */
export function mixRampText(mix: MixRow): string {
  // A stored copy without `record` reads its old flag: incomplete was "missing a food".
  const record = mix.record ?? (mix.incomplete ? 'missing_food' : 'whole')
  const missing = record === 'missing_food'
  const foods = mix.foods.map((f) => {
    const a = shareWord(f.first, missing)
    const b = shareWord(f.last, missing)
    return a === b ? `${f.label} ${a}` : `${f.label} ${a} → ${b}`
  })
  return `${foods.join(' · ')} (owner’s estimate of what went into the bowl, not of what was eaten)${mixRecordTail(mix, record)}`
}

/** CUL-3169 — the mix row's record clause, counted, in #1745's unknown-exposure words. Plain
 *  text, never `num()`: the ramp is escaped whole where it prints. */
function mixRecordTail(mix: MixRow, record: MixRecord): string {
  if (record === 'whole') return ''
  const n = mix.bowls
  if (record === 'last_recorded') {
    return n === undefined ? ' · the record of these bowls is incomplete' : ` · the record of ${n === 1 ? 'this bowl' : `these ${n} bowls`} is incomplete`
  }
  if (n === undefined) return ' · these bowls held a food missing from the record, so what they carried is unknown'
  return n === 1
    ? ' · 1 bowl held a food missing from the record, so what it carried is unknown'
    : ` · ${n} bowls held a food missing from the record, so what they carried is unknown`
}

/** The grouped meal-item summary — one row per food fed as meals (label · protein · feedings · span · intake recorded). */
export function mealItemsTable(snap: ReportSnapshot, items: DietSummary['mealItems']): string {
  const { logged: total, rated } = mealCounts(snap.diet)
  const markOffTrial = snap.diet.trialTargetProtein != null
  const rows = items
    .map((i) => {
      const span =
        i.firstDate && i.lastDate && i.firstDate !== i.lastDate
          ? `${h(fmtDay(i.firstDate))} &ndash; ${h(fmtDay(i.lastDate))}`
          : h(fmtDay(i.firstDate ?? i.lastDate))
      const feedings = i.count > 1 ? `&times;${num(i.count)}` : num(1)
      // EVERY RATING, NOT THE MODE (B-532). `intakeMode` is a strict plurality, so a
      // single word here stood for as little as 51% of the feedings and DELETED the
      // rest — on the canonical refusal artifact it printed "Refused" over 38 feedings
      // and silently dropped the four "ate some" meals that were the only intake the
      // cat took in nineteen days. Three strings on this report send the reader here
      // for the ratings; the cell they land on has to hold all of them.
      //
      // Below-baseline ratings carry weight, matching `intakeLogRow` one table down, so
      // the concerning share reads at a glance without becoming a score or a verdict.
      // THE DASH IS THE PREDICATE'S `none` AND NOTHING ELSE (CUL-497). Written as a length
      // check it was correct today and one refactor away from meaning "no honest typical"
      // again, which is how this cell came to stand for ninety rated meals.
      //
      // THE UNRATED MEALS ARE A CELL OF THEIR OWN (CUL-1274). The row counts every meal
      // logged, so ratings alone would be a partial list beside a total: "Ate it all ×3" on
      // a ×60 row reads as the whole row. "Not recorded" is stated, plain, under the column's
      // own word, and never folded into a rating either way: its intake is unknown, not
      // eaten and not refused.
      const unrated = i.count - ratedCountOf(i)
      const cells =
        summariseIntake(i.intakeBreakdown).kind !== 'none'
          ? i.intakeBreakdown.map((b) => {
              const cell = `${h(intakeLabel(b.rating))} &times;${num(b.count)}`
              return b.rating === 'all' || b.rating === 'most' ? cell : `<b>${cell}</b>`
            })
          : []
      if (unrated > 0) cells.push(`Not recorded &times;${num(unrated)}`)
      const typical = cells.length > 0 ? cells.join(' &middot; ') : '&mdash;'
      // The FULL captured set, not the primary (cold-read blocker, B-351 slice 5). This is the
      // table a vet checks to answer "what did she actually eat" — it itemises the bulk of the
      // intake — so rendering a bare `duck` here for a food whose label also lists chicken was
      // the one place in the report that showed the contaminated trial diet as clean. Marked
      // off-trial like every other set, because this sheet defines the marker below.
      const ramp = i.mix ? `<br><span class="rnote">${h(mixRampText(i.mix))}</span>` : ''
      // CUL-3169 (QUIET): a mixed bowl's cell names its gaps, a missing food first among them.
      const kind: PanelKind = i.format === 'human_food' ? 'home' : 'packaged'
      const proteinCell = i.proteinGaps
        ? gappedProteinCell(i.proteinSet, i.proteinGaps, markOffTrial, kind, MISSING_FOOD_PROTEIN_MARKER)
        : proteinSetCell(i.proteinSet, markOffTrial, kind)
      return `<tr><td>${i.foodLabel ? h(i.foodLabel) : '&mdash;'}${ramp}</td><td>${proteinCell}</td><td class="c num">${feedings}</td><td class="num">${span}</td><td>${typical}</td></tr>`
    })
    .join('')
  return `
  <table>
    <caption>${num(total)} logged meal${total === 1 ? '' : 's'} across ${num(items.length)} food${
    items.length === 1 ? '' : 's'
  }${
    // The recorded subset, where it is a subset (CUL-1274): the total above is meals logged.
    // Its own clause with the total restated, because "4 of them" read as four of the foods.
    rated === total
      ? ''
      : rated === 0
        ? ` &middot; ${unrecordedAll(total)}`
        : ` &middot; intake recorded for ${num(rated)} of the ${num(total)}`
  } &middot; ${h(fmtRange(snap.scope.startDate, snap.scope.endDate))}</caption>
    <thead><tr><th>Food</th><th style="width:104px">Protein</th><th class="c" style="width:64px">Meals</th><th style="width:118px">Dates</th><th style="width:150px">Intake recorded</th></tr></thead>
    <tbody>${rows}</tbody>
  </table>`
}

/**
 * The detailed recent-meals list + last-full-meal anchor (B-213) — traceability for the page-1
 * reduced-intake flag. Most-recent-first; the last fully-eaten meal is tagged so the page-1
 * "last full meal" number has an unambiguous home, pinned back in past the cap when needed.
 */
export function intakeDetailTable(snap: ReportSnapshot, log: IntakeLogEntry[], foot: string): string {
  const hidden = snap.provenance.intakeLogHiddenOlder
  // B-532 — the two populations, named. `unfinished` means no reduced-intake flag fired,
  // so there is no page-1 figure for these rows to trace to: they are here because the
  // report keeps pointing at "the intake ratings", and a mode cell is not those.
  const unfinishedOnly = snap.provenance.intakeLogScope === 'unfinished'
  const rows = log
    .map((e) => {
      const brk = e.pinned
        ? `<tr><td colspan="4" class="omit">&hellip; ${num(hidden)} earlier rated meal${
            hidden === 1 ? '' : 's'
          } omitted; the last fully-eaten meal (page&nbsp;1 anchor) is pinned below &hellip;</td></tr>`
        : ''
      return brk + intakeLogRow(e, snap.timezone)
    })
    .join('')
  const hasFull = log.some((e) => e.isLastFullMeal)
  const hasBowlRows = !unfinishedOnly && snap.provenance.intakeLogFreeFedExcluded > 0
  const noun = unfinishedOnly ? 'not-fully-eaten meal' : 'rated meal'
  // B-500 — this list's population is "not FULLY eaten" (`intakeRating !== 'all'` in report.ts),
  // matching page 1's "N of M fully eaten" (`finishedMeals === 'all'`) and this table's own copy.
  // It is deliberately NOT the app's `feedingWasFinished` bar (`most`/`all`), so the rows listed
  // here are a SUPERSET of the rows this table bolds: `intakeLogRow` still bolds only the
  // below-`most` ratings, so an "ate most" row is listed (page 1 counts it as not fully eaten) but
  // rendered plain, since it is not a health signal.
  const hiddenBit =
    hidden > 0
      ? ` ${num(hidden)} earlier ${noun}${hidden === 1 ? '' : 's'} in this window ${
          hidden === 1 ? 'is' : 'are'
        } not shown (the most recent are listed${hasFull && log.some((e) => e.pinned) ? ', plus the last full meal' : ''}).`
      : ''
  // Only claim a tagged anchor row when one exists — a window with no fully-eaten meal has none.
  //
  // THE `unfinished` POPULATION MAKES NEITHER CLAIM (B-532). It has no anchor row by
  // construction, and the no-anchor sentence — "no fully-eaten meal was recorded in this
  // window" — would be flatly FALSE here, because the fully-eaten meals are precisely what
  // this table filters out. Printing an absence claim over a record that contradicts it is
  // the failure class this pass exists to remove, so the branch is explicit rather than
  // falling through to the anchor wording.
  const readingBit = unfinishedOnly
    ? // NAME THE DETECTOR, NOT "A FLAG" (B-532, cold-read round 7). The first cut said "No
      // reduced-intake flag fired on this record" — on a document whose page 1 LEADS with a
      // diet-not-eaten flag over 38 of 38 refusals. Technically true (they are different
      // detectors) and read as a contradiction: a vet skimming takes it as *the intake
      // detector looked and found nothing*, and resolving it means learning the app's
      // vocabulary from a legend three pages on, which the 60-second bar forbids.
      '<b>Reading this:</b> these are the meals rated below &ldquo;ate it all&rdquo;. Fully-eaten meals are counted in the table above and are not repeated here. The <i>relative</i> reduced-intake detector &mdash; which compares recent meals against this pet&rsquo;s own baseline &mdash; did not fire here; that is not a reading of whether intake was adequate, and any safety flag on page&nbsp;1 stands on its own.'
    : `<b>Reading this:</b> ${
        hasFull
          ? 'the &ldquo;last fully-eaten meal&rdquo; on page&nbsp;1 is the row tagged &ldquo;last full meal&rdquo; here; the time since it is how long the pet has gone without a full meal, which sets the urgency of a reduced-intake flag (especially the feline 48&ndash;72&nbsp;h window)'
          : 'no fully-eaten meal was recorded in this window, so page&nbsp;1 shows no &ldquo;last full meal&rdquo; and none is tagged here'
      }. ${
        hasBowlRows
          ? // CUL-1086 (cold read r2): the generic sentence claimed no fully-eaten meal was
            // recorded, directly under bowl rows rated "ate it all". The claim is about meals
            // the owner watched, so it says so.
            'Absence of a full meal is not evidence the pet ate nothing — only that no watched meal was recorded as fully eaten; the free-fed bowl rows are shown to be weighed against it, not counted.'
          : 'Absence of a full meal is not evidence the pet ate nothing — only that no fully-eaten meal was recorded.'
      }`
  // CUL-1086 — the flag list keeps a free-fed bowl's ratings, marked, because a vet must be
  // able to weigh a bowl "ate it all" dated after the anchor; the flag itself does not count them.
  // The window's count and the shown count are two numbers (C-3): the cap can hide older bowl
  // rows, and a vet who counts the tags must get the number the note prints.
  const freeFedRows = snap.provenance.intakeLogFreeFedExcluded
  const freeFedShown = log.filter((e) => e.notCountedFreeFed).length
  // Keyed on the rows SHOWN (adversarial round 2: the singular sentence printed over a caption
  // reading "0 free-fed bowl"), with the window's count beside it whenever the two differ.
  const freeFedBit = !hasBowlRows
    ? ''
    : freeFedShown === 0
      ? ` ${num(freeFedRows)} rating${freeFedRows === 1 ? '' : 's'} of a free-fed bowl in this window ${
          freeFedRows === 1 ? 'is' : 'are'
        } older than every row shown and not listed: intake from a bowl left down is not directly observed, so the flag does not count ${
          freeFedRows === 1 ? 'it' : 'them'
        }.`
      : freeFedShown === 1 && freeFedRows === 1
        ? ' The row marked &ldquo;free-fed bowl&rdquo; is a rating of a bowl left down: intake from it is not directly observed, so the flag does not count it and it is never the last full meal.'
        : ` Rows marked &ldquo;free-fed bowl&rdquo; are ratings of a bowl left down (${num(freeFedRows)} in this window${
            freeFedShown < freeFedRows ? `, ${num(freeFedShown)} shown` : ''
          }): intake from it is not directly observed, so the flag does not count them and none is the last full meal.`
  const lead = unfinishedOnly
    ? '<b>Meals not fully eaten</b> — every rated meal in this window the owner did not record as fully eaten, most recent first.'
    : hasBowlRows
      ? '<b>Recent rated meals</b> — the meals behind the reduced-intake flag on page&nbsp;1, with the free-fed bowl&rsquo;s ratings beside them, most recent first.'
      : '<b>Recent rated meals</b> — the meals behind the reduced-intake flag on page&nbsp;1, most recent first.'
  return `
  <p class="note lead" style="margin-top:16px">${lead}${hiddenBit}${freeFedBit}</p>
  <table>
    <caption>${num(log.length)} ${noun}${log.length === 1 ? '' : 's'} shown${
      // CUL-1086 (cold reads r2, r3): say how this table's rows split so "rated meals" does not
      // name two populations unannounced. NOT "counted by the flag": page 1's "baseline read over
      // N" counts only the baseline half of these rows, and two numbers under one label read as
      // a contradiction. "Watched" is the word the note below uses for the same rows.
      hasBowlRows
        ? ` (${num(log.length - log.filter((e) => e.notCountedFreeFed).length)} watched, ${num(
            log.filter((e) => e.notCountedFreeFed).length,
          )} free-fed bowl)`
        : ''
    } &middot; ${h(
    fmtRange(snap.scope.startDate, snap.scope.endDate),
  )}</caption>
    <thead><tr><th style="width:64px">Date</th><th style="width:58px">Time</th><th>Food</th><th style="width:150px">Intake</th></tr></thead>
    <tbody>${rows}</tbody>
  </table>
  ${sectionTail(`<p class="note" style="margin-top:9px">${readingBit}</p>${trialDietRatingsBlock(snap, log)}`, foot)}`
}

function intakeLogRow(e: IntakeLogEntry, tz: string | null): string {
  const tag = e.isLastFullMeal
    ? ` <span class="conf">last full meal</span>`
    : e.notCountedFreeFed
      ? ` <span class="conf">free-fed bowl</span>`
      : ''
  const eaten = e.intakeRating === 'all' || e.intakeRating === 'most'
  // Below-baseline ratings get weight so the decline reads down the column; a full/most meal
  // stays plain. NOT a colour or a verdict — just typographic emphasis on the concerning rows.
  const intakeCell = eaten ? h(intakeLabel(e.intakeRating)) : `<b>${h(intakeLabel(e.intakeRating))}</b>`
  return `<tr><td class="num">${h(fmtLocalDay(e.occurredAt, tz))}</td><td class="num">${h(
    fmtLocalTime(e.occurredAt, tz),
  )}</td><td>${e.foodLabel ? h(e.foodLabel) : '&mdash;'}</td><td>${intakeCell}${tag}</td></tr>`
}

/**
 * Appendix E/F — incident photos (PR 7). Every photographed in-window incident, most-recent-first,
 * each with its owner-reviewable AI read (present-only; never an n=1 verdict) and owner note. All
 * photos are baked into the artifact (and the PDF), so the record the vet reviews is complete; the
 * bytes are EXIF/GPS-stripped and downscaled server-side (index.ts). A photo whose server-side
 * fetch failed still lists its incident + AI read, with an honest "could not be embedded"
 * placeholder — its metadata is not silently dropped. Incidents that were photographed + read but
 * whose photo the owner has since removed are DISCLOSED (not shown as a card — there is no image),
 * so this appendix's "every photographed incident" claim never silently contradicts the
 * analysis-scoped "Photo:" lines in Appendix A / the phenotype counts on page 1.
 */
/** The incident-photo appendix's opening paragraph, shared with v2's photo strip (CUL-2293).
 *  Only the pointer to the event log varies; with none printed, that sentence is left out whole. */
export function incidentPhotosIntroHtml(snap: ReportSnapshot, ptr: SectionPointers = V1_SECTION_POINTERS): string {
  const photos = snap.incidentPhotos
  const n = photos.length
  const missing = photos.filter((p) => !p.dataUri).length
  const missingNote =
    missing > 0
      ? ` ${num(missing)} photo${missing === 1 ? '' : 's'} could not be embedded and ${
          missing === 1 ? 'is' : 'are'
        } shown as a labelled placeholder rather than dropped.`
      : ''
  // The analysis↔attachment divergence disclosure (cold-read fix): reconciles a vet's "N reads but
  // fewer photos?" cross-check without dropping the reads (which remain in Appendix A).
  // CUL-634 — NAME THEM. The count alone gave a vet "1 further incident" here and an
  // unmarked full photo read on appendix A, with no way to join the two — so the
  // cross-check this sentence exists to enable was the one thing it did not support. The
  // dates and types come from the same list the number does, so they cannot disagree.
  const removedList = snap.incidentPhotosRemoved
  const removed = removedList.length
  const removedNames = joinList(
    removedList.map((r) => `${h(symptomLabel(r.type))} ${h(fmtLocalDay(r.occurredAt, snap.timezone))}`),
  )
  const removedNote =
    removed > 0
      ? ` ${num(removed)} further incident${removed === 1 ? ' was' : 's were'} photographed and read but ${
          removed === 1 ? 'its' : 'their'
        } photo is no longer retained (removed by the owner): ${removedNames}.${
          ptr.eventLog === null
            ? ''
            : ` The read${removed === 1 ? '' : 's'} ${removed === 1 ? 'remains' : 'remain'} in ${ptr.eventLog}, marked there.`
        }`
      : ''
  // R-10 (CUL-2455): a photo the owner left out of this report is still retained, so the lead
  // names what THIS report holds once any was left out. No number for the left-out photos here:
  // v2's strip counts them on the line below, and the lead must not be a second count of them.
  // Absent on a snapshot frozen before PR-23: nothing could be left out then.
  const leftOut = (snap.incidentPhotosLeftOut ?? []).length > 0
  const lead = !leftOut
    ? n > 0
      ? `<span class="num">${n}</span> photographed incident${
          n === 1 ? '' : 's'
        } with a retained photo in this window, most recent first`
      : `No photographed incident in this window still has a retained photo`
    : n > 0
      ? `<span class="num">${n}</span> photographed incident${
          n === 1 ? '' : 's'
        } with a photo in this report, most recent first; the owner left further photos out of this report`
      : `No photo is in this report: the owner left every retained photo out of it`
  return `${lead} — the owner's own photos, attached when the event was logged. For analyzed incidents the automated photo-analysis fields are shown beneath (owner-reviewable, unconfirmed); a photo flagged for possible blood or foreign material also leads the safety flags on page&nbsp;1. Photo metadata (location, device, capture time) is removed before embedding. A clear photo is never an all-clear and these never carry a diagnosis.${missingNote}${removedNote}`
}

function incidentPhotosAppendix(snap: ReportSnapshot): string {
  if (!hasIncidentPhotos(snap)) return ''
  const letter = photosAppendixLetter(snap)
  const photos = snap.incidentPhotos
  const n = photos.length
  // The grid's LAST ROW is the footer's anchor (CUL-993 A.1): the two-column grid is split so
  // its final one or two cards sit in the tail container with the footer, and the rest of the
  // grid breaks between cards as it always has. Wrapping the whole grid would push a nearly
  // sheet-high block to a fresh sheet and leave the previous one mostly white.
  const cardHtml = photos.map((p) => incidentPhotoCard(p, snap.timezone))
  const lastRowStart = n % 2 === 0 ? n - 2 : n - 1
  const headGrid = lastRowStart > 0 ? `<div class="phgrid">${cardHtml.slice(0, lastRowStart).join('')}</div>` : ''
  const tailGrid = n > 0 ? `<div class="phgrid phgrid-tail">${cardHtml.slice(Math.max(0, lastRowStart)).join('')}</div>` : ''
  return `
<section class="page">
  <p class="appx-title serif">Appendix ${letter} — Incident photos</p>
  <p class="appx-sub">${incidentPhotosIntroHtml(snap)}</p>
  ${headGrid}
  ${sectionTail(tailGrid, footer(snap, `Appendix ${letter} — incident photos`))}
</section>`
}

export function incidentPhotoCard(p: IncidentPhoto, tz: string | null): string {
  const date = fmtLocalDay(p.occurredAt, tz)
  const typeLabel = symptomLabel(p.type)
  const safetyTag = p.safety
    ? `<span class="phtag">${p.safety === 'blood' ? 'Possible blood' : 'Foreign material'}</span>`
    : ''
  const img = p.dataUri
    ? `<img class="phimg" src="${p.dataUri}" alt="Owner photo of a ${h(typeLabel.toLowerCase())} incident on ${h(date)}" />`
    : `<div class="phimg phimg-missing">Photo could not be embedded</div>`
  const readBits = phenotypeFieldBits(p.phenotype)
  // An unread photo carries no AI badge (CUL-2390 cold read): the badge claims a read exists.
  const badge = p.phenotype && p.phenotype.status !== 'pending' ? ` ${aiBadge()}` : ''
  const readLine = readBits ? `<div class="phread"><b>Photo:</b> ${readBits}${badge}</div>` : ''
  const note = p.notes ? `<div class="phnote">${h(p.notes)}</div>` : ''
  return `
  <figure class="phcard">
    ${img}
    <figcaption class="phcap">
      <div class="phhead"><span class="phdate num">${h(date)}</span> <span class="phtype">${h(typeLabel)}</span>${safetyTag}</div>
      ${readLine}
      ${note}
    </figcaption>
  </figure>`
}

// Appendices B–D on one sheet, in reading order: diet history FIRST (what the pet is fed),
// then the off-diet exposures (the confounders), then medications (PM round-3 #3 — a vet reads
// the diet before the exceptions to it). Function names track CONTENT, not letter, so the
// physical order here is the letter order.
/**
 * How much of one note this document prints before it says it shortened it.
 *
 * `looks.notes` has NO length bound at rest (N-1's privacy review stored a 2 MB note),
 * and the service role reads whatever is there — so a cap belongs to the render or the
 * PDF is unbounded. The client's field caps at 300, so a normally-written note is never
 * touched by this; it exists for the row the client did not write.
 *
 * NEVER A SILENT TRUNCATION (that review's rule 4): when it bites, the report says so
 * and says where the whole sentence still lives.
 *
 * `index.ts` bounds the note ONE CHARACTER above this on the way in, so the isolate never
 * holds an unbounded column; the comparison below still fires, because the bound leaves
 * exactly one character of headroom for it.
 */
const NOTICED_NOTE_CAP = 1000

function noticedNoteHtml(note: string, petName: string): string {
  if (note.length <= NOTICED_NOTE_CAP) return `<div class="ng-note">&ldquo;${h(note)}&rdquo;</div>`
  return (
    `<div class="ng-note">&ldquo;${h(note.slice(0, NOTICED_NOTE_CAP))}&rdquo; ` +
    `<span class="ng-trunc">[shortened for this report &mdash; the whole note is in ${h(petName)}&rsquo;s record]</span></div>`
  )
}

/**
 * Appendix — Noticed (spec §8).
 *
 * GROUPED BY DAY, and the grouping is a clinical claim, not a layout preference: "units
 * are answered days, never episodes" binds the appendix's SHAPE as well as its counts, so
 * two looks on one day are two lines under ONE day heading and can never be counted as
 * two episodes by a vet scanning rows.
 *
 * Never summarised, never averaged, never coloured. Un-answered days are simply absent —
 * round 1's "didn't look" glyph left with its chip (R8), and the strip on page 1 is where
 * the un-answered days are visible as days.
 *
 * WHAT IS NOT HERE, BY CONSTRUCTION: a soft-deleted look (dropped at the query, N-1 rule
 * 2 — a note the owner took back never prints), a word outside the closed vocabulary
 * (dropped in assembly, rule 1 — the column is unbounded at rest and the review stored
 * `<script>…` in one), and the note itself whenever this is not the owner's own render
 * (§9 rule 4 — an unauthenticated mint carries no notes decision to inherit).
 */
/**
 * The Noticed appendix's parts (VR2-14 prints them on v2's Noticed sheet under its own heading);
 * `noticedAppendix` composes v1's page from them, byte for byte as before. Null where no look
 * prints. `stripPointer` is the sentence's pointer to the four-week strip: v1's "page 1" by default.
 */
export interface NoticedAppendixParts {
  subHtml: string
  tableHtml: string
  footHtml: string
}

export function noticedAppendixParts(snap: ReportSnapshot, stripPointer = 'page&nbsp;1&rsquo;s four-week strip'): NoticedAppendixParts | null {
  const n = snap.noticed
  if (!n || !hasNoticed(snap)) return null
  const petName = snap.signalment.name
  // The WINDOW's vomit days, from the block — not the strip's, which is a 28-day slice.
  // This appendix spans the whole window, so reading the strip would have left every day
  // older than four weeks unmarked while the newer ones were marked, which is worse than
  // marking none: a reader would take the absence of a mark as the absence of a vomit.
  const vomitDays = new Set(n.vomitDays)
  const rows = n.days
    .map((d) => {
      const lines = d.entries
        .map((e) => {
          const words =
            e.words.length > 0
              ? e.words.map((w) => h(w.label)).join(', ')
              : e.outcome === 'nothing_unusual'
                ? `<span class="ng-abs">Nothing unusual</span>`
                : `<span class="ng-abs">&mdash;</span>`
          // Present-only, like every other disclosure on this document: a row that lost
          // nothing says nothing.
          const dropped =
            e.unknownWords > 0
              ? ` <span class="ng-trunc">[${h(e.unknownWords)} word${
                  e.unknownWords === 1 ? '' : 's'
                } this version of the app does not recognise, not shown]</span>`
              : ''
          const note = e.note ? noticedNoteHtml(e.note, petName) : ''
          return `
          <tr>
            <td class="ng-hour num">${h(fmtLocalTime(e.occurredAt, snap.timezone))}</td>
            <td class="ng-words">${words}${dropped}${note}</td>
          </tr>`
        })
        .join('')
      // The join anyone opening this appendix is making: what did she say on the days the
      // record holds a vomit? Marking it here is the difference between a lookup table and
      // a table you have to cross-reference by date against appendix A (the cold read).
      const vomit = vomitDays.has(d.day) ? ` <span class="ng-vom">&#9650; vomit logged</span>` : ''
      return `
        <tr class="ng-day"><td colspan="2">${h(fmtDayYear(d.day))}${vomit}</td></tr>
        ${lines}`
    })
    .join('')
  // The note column's STATE is always said. A column that is simply missing reads as
  // "she wrote nothing"; a withheld one has to say it was withheld, or the report quietly
  // edits the owner's record on her behalf.
  const noteState = n.notesIncluded
    ? n.days.some((d) => d.entries.some((e) => e.note !== null))
      ? ` The owner&rsquo;s own notes are printed beneath the words they belong to.`
      : ''
    : n.notesWithheld > 0
      ? ` ${num(n.notesWithheld)} of these entries carr${n.notesWithheld === 1 ? 'ies' : 'y'} a written note, not printed on this copy.`
      : ''
  const subHtml = `A once-a-day check the owner answers from a fixed list of words, grouped by the day she answered. Two entries on one day are two lines under that day &mdash; they are not two episodes. These are the owner&rsquo;s observations of ${h(
    petName,
  )}, not examination findings, and they are counted nowhere else on this report: no symptom total, no frequency chart and no flag reads them. Days she did not answer are not listed; ${stripPointer} shows them as days.${noteState}`
  const tableHtml = `<table class="tbl ng">
    <thead><tr><th>Time</th><th>What she recorded</th></tr></thead>
    <tbody>${rows}</tbody>
  </table>`
  const footHtml = `There is no observer column: the app records one account per pet today, so every entry here is the account holder&rsquo;s. ${h(
    petName,
  )}&rsquo;s record keeps the full list of words available to her; a word she was never offered cannot appear.`
  return { subHtml, tableHtml, footHtml }
}

function noticedAppendix(snap: ReportSnapshot): string {
  const parts = noticedAppendixParts(snap)
  if (!parts) return ''
  const letter = noticedAppendixLetter(snap)
  // The running footer every other sheet carries (§3.9) — this appendix shipped without one,
  // and it is the sheet holding the owner's verbatim notes, the one a filing clerk most needs
  // to be able to put back with its patient.
  const noticedFoot = footer(snap, `Appendix ${letter} — Noticed (owner's observations)`)
  return `
<section class="page">
  <p class="appx-title serif">Appendix ${h(letter)} &mdash; Noticed (owner&rsquo;s observations)</p>
  <p class="appx-sub">${parts.subHtml}</p>
  ${parts.tableHtml}
  ${sectionTail(
    `<p class="appx-foot">${parts.footHtml}</p>`,
    noticedFoot,
  )}
</section>`
}

function appendixBCD(snap: ReportSnapshot): string {
  // The `*` marker is defined ONCE for the sheet, between its two users (appendix B's
  // protein rows and appendix C's protein column), and only when a marker was actually
  // rendered — a legend for a symbol that never appears is noise on a 60-second scan.
  // …AND BESIDE THE TABLE THAT USED IT (cold read round 13). The condition was one
  // union over BOTH appendices while the legend rendered in one place — under B — so a
  // report whose only marked rows are in C printed the legend beneath a protein list
  // containing no asterisk. A dangling legend on a clinical page sends the reader
  // hunting for a marker that is not there.
  const hasTrial = snap.diet.trial != null
  const markedB =
    hasTrial &&
    (snap.diet.trial!.proteinSet.offTrial.length > 0 ||
      snap.diet.freeFed.some((f) => f.proteinSet.offTrial.length > 0) ||
      snap.diet.mealItems.some((m) => m.proteinSet.offTrial.length > 0))
  const markedC = hasTrial && snap.provenance.confounders.some((c) => c.proteinSet.offTrial.length > 0)
  return `
<section class="page">
  ${dietHistoryAppendix(snap)}
  ${markedB ? offTrialFootnote(snap.diet.trialTargetProtein) : ''}
  ${offDietAppendix(snap)}
  ${!markedB && markedC ? offTrialFootnote(snap.diet.trialTargetProtein) : ''}
  ${medicationHistoryTable(snap)}
  ${sectionTail(medicationAppendix(snap), footer(snap, 'Appendices B–D — diet, exposures & meds'))}
</section>`
}

/**
 * R2-1 — one grouped exposure row per (item, protein) instead of one row per feeding. The first
 * real artifact rendered 346 one-row-per-treat entries (~10–11 of 18 pages — THE thing that scared
 * a vet). Note-less treat/off-diet feedings collapse to a single row with a count + date span;
 * HUMAN FOOD stays itemised (few, and the confounder that matters); and any feeding carrying an
 * owner NOTE stays itemised so no note is silently dropped (§5.1). Sum-of-×N over the grouped rows
 * still equals the page-1 treat count, so provenance holds (§5.6).
 */
interface ConfounderRow {
  category: 'human' | 'treat' | 'other'
  label: string | null
  /** A mixed bowl edited more than 24h after the meal: the edit's day (CUL-2052). */
  editedOn?: string | null
  /** A mixed-bowl row: the bowl's recorded intake ('unrated' when none). Joins the key. */
  bowlIntake?: string | null
  protein: string | null
  /** The full captured set for this row's food (B-351 slice 5) — what the Protein column renders. */
  proteinSet: ProteinSetView
  note: string | null
  count: number
  firstDay: string | null
  lastDay: string | null
  /** Which §5.3 rung classified this row off-diet, on a trial-derived set. Null on a
   *  heuristic report. Grouped rows only carry it when every member agrees, so the
   *  Why column never generalises one feeding's reason onto another's. */
  rung: 'derived_protein' | 'unrecognised' | null
  /** Any member of this row was followed by a symptom inside the species' forward
   *  challenge window. TIMING ONLY — see the footnote it renders. */
  symptomInChallengeWindow: boolean
  /** The food's ingredient panel WAS captured. Rung 3 then means "read, and nothing
   *  in it is outside the trial diet" — not "we never looked" (#6). */
  panelWasRead: boolean
  /** CUL-2814 (QUIET) — every member's off-diet foods have a COMPLETE protein set on file
   *  (`mayClaimCompleteProteinSet`) and no member is a bowl with a food missing from the record.
   *  The second conjunct of the clean-label sentence: `panelWasRead` is only "some protein is on
   *  file". AND-folded like `panelWasRead`; absent on a stored copy counts as not complete. */
  labelComplete: boolean
  /** B-529/R7(c) — the antigen arm was consulted for EVERY member of this row.
   *  False disqualifies the affirmative rung-3 reason: `panelWasRead` says a
   *  label existed, this says something actually compared it. Folded with AND
   *  rather than joining the group key, so one unchecked member cannot inherit
   *  the all-clear from its neighbours — the same rule the `rung` comment states
   *  and the opposite of `symptomInChallengeWindow`'s ANY. */
  attributionChecked: boolean
  /** This same food became permitted LATER — so the row is here because it predates
   *  permission, which outranks whichever rung also fired. Joins the group key
   *  (CUL-746): it decides the Why column, so a group spanning members that disagree
   *  on it would hand one member's excuse to the others. */
  permittedLaterFrom: string | null
  /** CUL-3108 — why the row's protein set is incomplete (`proteinGapsOf`). Decides the
   *  Protein cell's marker and the Why column's missing-food clause, so it joins the key. */
  proteinGaps: ProteinGap[]
}

function confCategory(c: ConfounderExposure): 'human' | 'treat' | 'other' {
  if (c.format === 'human_food') return 'human'
  if (c.foodType === 'treat' || c.format === 'treat') return 'treat'
  return 'other'
}

function confCategoryLabel(cat: 'human' | 'treat' | 'other'): string {
  return cat === 'human' ? 'Human food' : cat === 'treat' ? 'Treat' : 'Off-diet'
}

function groupConfounders(conf: ConfounderExposure[]): ConfounderRow[] {
  const itemised: ConfounderRow[] = []
  const groups = new Map<string, ConfounderRow>()
  for (const c of conf) {
    const cat = confCategory(c)
    const day = c.dayKey ?? c.occurredAt.slice(0, 10)
    // Human food OR any feeding carrying an owner note stays a discrete row (nothing dropped, §5.1).
    // So does a mixed bowl edited after the fact: its edit date belongs to that feeding only.
    const bowlIntake = c.bowlIntake === undefined ? undefined : c.bowlIntake ?? 'unrated'
    if (cat === 'human' || c.note || c.editedOn) {
      itemised.push({
        category: cat,
        label: c.foodLabel,
        editedOn: c.editedOn ?? null,
        bowlIntake,
        protein: c.primaryProtein,
        proteinSet: c.proteinSet,
        note: c.note,
        count: 1,
        firstDay: day,
        lastDay: day,
        rung: c.rung ?? null,
        symptomInChallengeWindow: c.symptomInChallengeWindow ?? false,
        panelWasRead: c.panelWasRead ?? false,
        labelComplete: c.labelComplete === true,
        attributionChecked: c.attributionChecked ?? true,
        permittedLaterFrom: c.permittedLaterFrom ?? null,
        proteinGaps: proteinGapsOf(c),
      })
      continue
    }
    // The captured SET joins the group key (B-351 slice 5). Grouping is by label, and
    // two library rows can share a label while differing in what was actually read off
    // their panels (one re-photographed with the ingredient list, one not) — merging
    // those would silently attribute one row's secondaries to the other's feedings.
    // …AND SO DOES THE PERMISSION DATE (CUL-746). `permittedLaterFrom` decides the Why
    // column outright, and it was the one reason-bearing field left out of the key and
    // taken from whichever member happened to create the group (`panelWasRead` and
    // `attributionChecked` both carry comments saying first-member-wins was a defect;
    // this was the third instance and nobody had named it).
    //
    // The bias is structural, not incidental. A row's candidate `allowedFrom` dates are
    // those AFTER it, so the earliest member's candidate set is a superset of every
    // later member's — earliest-null implies all-null — and `exposures` is date-sorted
    // before grouping, so the group is always created by the member most likely to be
    // excused, and its excuse is then applied to the rest. The adversarial pass ran it:
    // a jerky permitted Jun 10–12, fed Jun 5 and again Jun 20, rendered ONE row reading
    // "Fed before it was permitted (allowed from Jun 10) ×2 | Jun 5 – Jun 20" — the
    // second feeding made eight days after the permission ENDED, excused by the first.
    //
    // It also re-opened round 5's "4 against 3" cross-check from the other side: page 1
    // now partitions on this field, so a group that straddles it made the two pages
    // stop reconciling. Keying on it splits the row, which is what both surfaces need.
    const key = `${cat}||${c.foodLabel ?? ''}||${c.primaryProtein ?? ''}||${c.proteinSet.proteins.join(',')}|${
      c.proteinSet.complete ? 'c' : 'i'
    }|${c.rung ?? ''}|${c.permittedLaterFrom ?? ''}|${bowlIntake ?? ''}|${c.labelComplete === true ? 'L' : ''}|${proteinGapsOf(c)
      .slice()
      .sort()
      .join(',')}`
    let g = groups.get(key)
    if (!g) {
      g = {
        category: cat,
        label: c.foodLabel,
        bowlIntake,
        protein: c.primaryProtein,
        proteinSet: c.proteinSet,
        note: null,
        count: 0,
        firstDay: day,
        lastDay: day,
        rung: c.rung ?? null,
        panelWasRead: c.panelWasRead ?? false,
        labelComplete: c.labelComplete === true,
        attributionChecked: true,
        permittedLaterFrom: c.permittedLaterFrom ?? null,
        proteinGaps: proteinGapsOf(c),
        // ANY member is enough to mark the row: the marker means "at least one of
        // these feedings was followed by a symptom in the window", and a grouped row
        // that hid that would drop the only reason a vet reads a grouped row twice.
        symptomInChallengeWindow: false,
      }
      groups.set(key, g)
    }
    g.count++
    if (c.symptomInChallengeWindow) g.symptomInChallengeWindow = true
    // AND, not ANY: a row may claim "nothing in its label is outside the trial
    // diet" only if every feeding under it was actually compared.
    if (c.attributionChecked === false) g.attributionChecked = false
    // AND-fold `panelWasRead` for the same reason, and because it is the
    // co-conjunct of the all-clear branch: it was first-member-wins, so two
    // feedings of one food — one panel captured, one not — rendered "its label
    // carries nothing the trial diet does not" or "ingredients not read" purely
    // on which was logged first. Same data, different sentence, decided by log
    // order. A row may claim a label was read only if every member's was.
    if (c.panelWasRead !== true) g.panelWasRead = false
    // CUL-2814: the same AND, for the same sentence.
    if (c.labelComplete !== true) g.labelComplete = false
    if (g.firstDay === null || (day && day < g.firstDay)) g.firstDay = day
    if (g.lastDay === null || (day && day > g.lastDay)) g.lastDay = day
  }
  // Order: human-food itemised rows first (the confounder that matters, few), by date; then the
  // grouped rows by descending count (the compressed bulk); then noted non-human rows by date.
  const human = itemised.filter((r) => r.category === 'human').sort((a, b) => (a.firstDay ?? '').localeCompare(b.firstDay ?? ''))
  const notedOther = itemised.filter((r) => r.category !== 'human').sort((a, b) => (a.firstDay ?? '').localeCompare(b.firstDay ?? ''))
  const grouped = [...groups.values()].sort((a, b) => b.count - a.count || (a.label ?? '').localeCompare(b.label ?? ''))
  return [...human, ...grouped, ...notedOther]
}

function confounderRowHtml(
  r: ConfounderRow,
  markOffTrial: boolean,
  trialDerived: boolean,
  // ONE year decision for the whole table, from `permissionDatesNeedYear` (CUL-69/746).
  // It governs the Why column's permission date AND this row's own Dates column: a bare
  // span sitting one column from a year-stamped date inherits that year, which is the
  // defect one column over rather than a fix.
  withYear: boolean,
): string {
  const day = withYear ? fmtDayYear : fmtDay
  const span =
    r.firstDay && r.lastDay && r.firstDay !== r.lastDay
      ? `${h(day(r.firstDay))} &ndash; ${h(day(r.lastDay))}`
      : h(day(r.firstDay))
  // The timing dagger. Marks ONLY that a symptom was logged inside the species'
  // forward challenge window after this feeding — never that one caused the other.
  const dagger = trialDerived && r.symptomInChallengeWindow ? ' <span class="rnote">&dagger;</span>' : ''
  const edited = r.editedOn ? ` <span class="rnote">the foods in this bowl were edited on ${h(day(r.editedOn))}</span>` : ''
  // A MIXED BOWL is an exposure by presence (§5.1); what was eaten of it is unknown, and the
  // row says what intake was recorded so the vet can weigh it (cold read, CUL-2052).
  const offered = r.bowlIntake
    ? ` <span class="rnote">offered in the bowl; intake recorded for the bowl: ${
        r.bowlIntake === 'unrated' ? 'not recorded' : h(intakeLabel(r.bowlIntake).toLowerCase())
      }, so how much of this food was eaten is unknown</span>`
    : ''
  const item = `${r.label ? h(r.label) : '&mdash;'}${dagger}${offered}${edited}${r.note ? ` <span class="rnote">${h(r.note)}</span>` : ''}`
  const feedings = r.count > 1 ? `&times;${num(r.count)}` : num(1)
  // §6.3: "a flag the owner cannot interrogate is an unfalsifiable accusation." On the
  // report the reader is the vet, and the same rule applies — a row listed as off-diet
  // has to say WHICH rung put it there, because rung 3 (the modal case on a real
  // library) means only "not on the list, and nobody has read its ingredients" and must
  // never be read as a contaminant assertion.
  // DATED MEMBERSHIP OUTRANKS THE RUNG, because when both are true the date is the
  // reason the row is here and the rung is the misleading half. Round 4: a Jun 2
  // DentaStix read "Protein not in the trial diet" while page 1 listed the same food as
  // a "permitted treat (from Jun 8) ×25" — and those 25 feedings of the identical
  // protein set are correctly absent from this table. The two lines cannot be
  // reconciled on protein grounds, and a vet reading the protein reason concludes a
  // vet-permitted treat is a contaminant.
  // ONE PRECEDENCE RULE, SHARED WITH PAGE 1 (CUL-746). This column stated it correctly
  // and `exposureSentences` did not, for two rounds — which is what a rule duplicated
  // across two call sites looks like from inside the half that is right.
  const reason = exposureReasonOf(r)
  const why = trialDerived
    ? `<td>${
        reason === 'fed_before_permitted'
          ? `Fed before it was permitted (allowed from ${h(day(r.permittedLaterFrom!))})`
          : reason === 'derived_protein'
            ? // CUL-2813 (QUIET): a bowl row on the protein rung whose other off-diet food was never
              // read says so, in the headline's words; `panelWasRead` is AND-folded over the row.
              // CUL-2816 (QUIET): and a bowl missing a food from its record says so, in the same words.
              `Protein not in the trial diet${r.bowlIntake != null && !r.panelWasRead ? `; ${BOWL_PART_UNREAD}` : ''}${
                r.proteinGaps.includes('missing_food') ? `; ${BOWL_FOOD_MISSING}` : ''
              }`
            : // B-529/R7(c). THREE ROUTES REACH RUNG 3, NOT TWO. This branch read
              // "read, and nothing in it is outside the trial diet" whenever a
              // panel existed — an affirmative all-clear. The silence rule added a
              // third route ("we did not check"), and the third adversarial pass
              // executed the cost on byte-identical input: a correct
              // `Chicken ×5 / "Protein not in the trial diet"` became
              // `[] / "carries nothing the trial diet does not"`, i.e. the column
              // whose whole job is naming which check placed the row here started
              // asserting a check that never ran. Worse, both strings appeared in
              // ONE report for the same chew on different dates.
              // CUL-2814 (QUIET): the clean-label sentence also needs every off-diet food's protein
              // set COMPLETE (a captured list read with confidence) and the bowl's record whole.
              // `panelWasRead` alone is "some protein is on file", which a product name satisfies;
              // short of complete, the headline's words (CUL-2810), never a clearance.
              !r.attributionChecked
              ? 'Not on the trial&rsquo;s list; not checked against it (see above)'
              : r.panelWasRead && r.labelComplete
                ? 'Not on the trial&rsquo;s list; its label carries nothing the trial diet does not'
                : r.panelWasRead
                  ? 'Not on the trial&rsquo;s list; protein content not confirmed'
                  : 'Not on the trial&rsquo;s list; ingredients not read'
      }</td>`
    : ''
  // The Protein column carries the whole captured set, not the primary alone (§9) — the
  // hidden secondary in a treat is exactly the exposure a vet is scanning this table for.
  return `<tr><td>${item}</td><td>${h(confCategoryLabel(r.category))}</td>${why}<td>${confounderProteinCell(
    r,
    markOffTrial,
  )}</td><td class="c num">${feedings}</td><td class="num">${span}</td></tr>`
}

/**
 * CUL-3108 (QUIET) — appendix C's Protein cell names WHY a set is incomplete. A bowl missing a
 * food from its record carries read lists for the foods it names, so "list not read" would be
 * false of it, and a bare list read as the bowl's whole exposure. Its marker shows even when the
 * named foods carry no protein: the missing food is the one unknown that cell must not drop.
 */
function confounderProteinCell(r: ConfounderRow, markOffTrial: boolean): string {
  const kind: PanelKind = r.category === 'human' ? 'home' : 'packaged'
  return gappedProteinCell(r.proteinSet, r.proteinGaps, markOffTrial, kind, MISSING_FOOD_MARKER)
}

/**
 * A set's table cell with its gaps named (appendix C's rule, CUL-3108; appendix E's mixed bowls,
 * CUL-3169). `missingMarker` is the words for a food missing from the record.
 */
function gappedProteinCell(
  set: ProteinSetView,
  gaps: ProteinGap[],
  markOffTrial: boolean,
  kind: PanelKind,
  missingMarker: string,
): string {
  // CUL-2816 (cold read): a bowl whose set names a protein but holds a food with none on file says
  // so; "list not read" alone read as a front-of-pack protein known for every food in it.
  const partNoProtein = gaps.includes('no_protein') && set.proteins.length > 0
  if (!gaps.includes('missing_food') && !partNoProtein) return proteinSetCell(set, markOffTrial, kind)
  const off = new Set(markOffTrial ? set.offTrial : [])
  const list = set.proteins.map((p) => `${h(capProtein(p))}${off.has(p) ? '*' : ''}`).join(', ')
  const markers = [
    ...(gaps.includes('unread') && list ? [incompleteMarker(kind)] : []),
    ...(partNoProtein ? [BOWL_PART_UNREAD] : []),
    ...(gaps.includes('missing_food') ? [missingMarker] : []),
  ]
  return `${list ? `${list} ` : ''}<span class="rnote">${list ? '&middot; ' : ''}${markers.join('; ')}</span>`
}

/** CUL-3169 — appendices B and E name what the missing food leaves unknown: its protein. */
const MISSING_FOOD_PROTEIN_MARKER = 'another food missing from the record, its protein unknown'

/** CUL-3108 — appendix C's marker for a bowl whose record lacks a food. */
const MISSING_FOOD_MARKER = 'another food missing from the record'

export function offDietAppendix(snap: ReportSnapshot): string {
  const conf: ConfounderExposure[] = snap.provenance.confounders
  const hasTrial = !!snap.diet.trial
  // TRIAL-DERIVED means every row here came from `classifyFeeding` against this
  // trial's allowed list, rather than from the treat-or-human-food heuristic. It is
  // what every caption below branches on, because the two sets are not the same set
  // and a caption that describes the wrong one is the defect §7 sent this PR to fix
  // ("`render.ts` claims 'Everything fed outside the trial diet' over a computation
  // that does no such thing"). NOT the same test as `hasTrial`: a trial whose allowed
  // list never hydrated still has a trial and still falls back to the heuristic.
  const trialDerived = !!snap.trial && !snap.trial.allowedSetUnavailable

  // Aggregate-first (R2-1): LEAD with the protein/product tally — the useful antigen picture the
  // first artifact buried at the very end — then the grouped exposure rows below it.
  // CUL-292 — gated like every other legend line on this document (the B-599 rule): a
  // definition for a marker the sheet does not carry sends a reader hunting for it.
  // `proteins.length > 0` is load-bearing, not belt-and-braces: `proteinSetCell` renders an
  // EMPTY cell when nothing was captured, so a bare table-scrap log carries no marker for this
  // sentence to define — the dangling reference the gate exists to prevent, via the gate.
  const homeMarkerNote = snap.provenance.confounders.some(
    (c) => c.format === 'human_food' && !c.proteinSet.complete && c.proteinSet.proteins.length > 0,
  )
    ? ' Home-prepared food has no panel to read at all, so those rows say what is missing instead: the proteins shown are the ones the owner recorded.'
    : ''
  const tally = Object.entries(snap.provenance.proteinExposureTally)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    // Title-cased like the chart legend and the protein column — mixed casing for the
    // same antigen on one sheet reads as two different things at a 60-second scan.
    .map(([p, n]) => `${h(capProtein(p))} &times;${n}`)
    .join(', ')
  // Feedings whose item carries no usable protein (junk sentinels like the literal string "null",
  // or nothing recorded) are counted and disclosed, never tallied as a protein and never silently
  // dropped (§5.1 — the first artifact printed "null ×24" as the second-largest exposure).
  const unknownN = snap.provenance.proteinUnknownCount
  const unknownBit =
    unknownN > 0 ? ` (+&nbsp;${num(unknownN)} feeding${unknownN === 1 ? '' : 's'} with no recorded protein)` : ''
  // A continuously-available free-fed competing protein is the biggest breach of an elimination
  // trial, but it is not a discrete meal event so it never enters the count-based tally
  // (adversarial finding A2). Name it explicitly — a standing exposure, never a fabricated "×N".
  // Free-fed carries its whole set now, not just the primary: an ad-lib bowl is the
  // biggest breach of an elimination trial, and its hidden secondary is the worst
  // version of that (B-351 slice 5).
  // THE TRIAL DIET IS NOT A COMPETING ANTIGEN (B-532, cold-read round 7). The set was the
  // free-fed bowls' whole protein list, and the tightly-controlled setup the free-fed state
  // exists for is a bowl holding the TRIAL DIET — so the artifact printed *"Free-fed alongside
  // the trial: Venison … a competing antigen no per-feeding count can capture"* on a venison
  // trial. Wrong on its face, reads as a template leak, and it costs trust in the sections
  // around it. The sentence is about proteins the trial does NOT sanction; the bowl's own
  // unobserved-intake problem is stated where it belongs, on the trial block and the tile.
  const trialSanctioned = new Set(
    (snap.trial?.permittedFoods ?? [])
      .filter((f) => f.role === 'primary_diet' && f.panelRead)
      .flatMap((f) => f.proteins),
  )
  const freeFedProteins = [
    ...new Set(snap.diet.freeFed.flatMap((f) => f.proteinSet.proteins)),
  ].filter((p) => !trialSanctioned.has(p))
  // The trial-scope phrase, shared with page 1's row (B-600 round 10): on a truncated
  // report "during the trial" is a whole-trial claim over a fraction of it.
  // CUL-3172 (QUIET): the treat and table-food rows are a floor over an event record read in part.
  const rowsFloor = !trialDerived && shortEventsPull(snap)
  const antigenScope = snap.trial ? trialCountScope(snap.trial) : 'during the trial'
  const tallyParts: string[] = []
  // D-B, under a trial: the antigen tally counts the protein on PERMITTED feedings
  // too, and says how many came from an approved food. Rung 1's `stop` is what makes
  // a vet-approved treat permitted, counted, and never protein-checked; without this
  // line six dental chews a day reads as a clean elimination to both owner and vet —
  // a STRONGER false negative than the mislabel this feature replaced, because it
  // arrives with the authority of a two-fact presentation. It replaces the off-diet-
  // only tally rather than sitting beside it: two protein totals on one sheet, one of
  // them a subset of the other, is a sheet a vet cannot reconcile in 60 seconds.
  if (trialDerived && snap.trial!.antigenTally.length > 0) {
    const antigens = snap.trial!.antigenTally
      .map((a) => {
        const from =
          a.fromPermitted === 0
            ? ''
            : a.fromPermitted === a.feedings
              ? ' (all from an approved food)'
              : ` (${num(a.fromPermitted)} from an approved food)`
        return `${h(capProtein(a.protein))} &times;${num(a.feedings)}${from}`
      })
      .join(', ')
    tallyParts.push(
      // SAME SCOPE FIX AS PAGE 1's ROW (B-600 round 10). The cold read named this
      // sibling explicitly, and leaving it would have put the un-scoped phrasing in
      // the appendix a reader is sent to in order to CHECK the page-1 figure.
      // THE LABEL SCOPES IT; THE GLOSS DOES NOT REPEAT IT (cold read round 13). Rendered,
      // the eight-word qualifier appeared twice in this one sentence and outweighed the
      // finding it qualifies — "Antigen exposures in the 31 trial days this report
      // covers: Beef ×1 — proteins fed in the 31 trial days this report covers that…",
      // pushing the number to the middle. The scoping is right; the density was not.
      // B-704 — mirror page 1's baseline caveat onto the appendix a vet is sent here to
      // CHECK the page-1 figure against: on a mismatch this count is measured against the
      // trial food's label, not the recorded protein, and the un-annotated appendix figure
      // is the last spot a mismatch count could be lifted out of that context.
      `<b>Antigen exposures ${antigenScope}:</b> ${antigens}${unknownBit} — proteins fed in that range that the trial diet does not contain, counted on approved and unapproved feedings alike. A food containing several counts once for each.${
        snap.diet.trialProteinMismatch
          ? ` Measured against the trial food&rsquo;s label (${h(capProtein(snap.diet.trialProteinMismatch.foodProtein))}), not the recorded protein (${h(capProtein(snap.diet.trialProteinMismatch.target))}).`
          : ''
      }`,
    )
  } else if (tally) {
    tallyParts.push(
      `<b>Protein exposures (off-diet):</b> ${tally}${unknownBit}${
        hasTrial
          ? ' — the antigens most likely to break an elimination trial.'
          : ' — off-diet protein exposures to weigh against the symptom pattern.'
      } A food containing several proteins counts once for each, so these can total more than the ${
        // Over a record read in part the caption carries the count, as a floor (CUL-3172).
        rowsFloor ? 'feedings' : `${num(snap.proteinTimeline.totalFeedings)} feeding${snap.proteinTimeline.totalFeedings === 1 ? '' : 's'}`
      } below.`,
    )
  }
  // §7: permitted foods rendered WITH COUNTS, not just membership. "DentaStix — 168
  // feedings over 28 days" is what turns an allowed list from a rule into evidence.
  if (trialDerived) {
    // The EXTRAS, not the trial diet — "what else did the animal get that the vet
    // said was OK" is the question this appendix answers, and the prescribed diet's
    // own feeding count is coverage, one section up. Listing it here alongside
    // "permitted" reads as though the diet were an indulgence.
    const permitted = snap.trial!.permittedFoods.filter((f) => f.feedings > 0 && f.role !== 'primary_diet')
    if (permitted.length > 0) {
      tallyParts.push(
        // A COUNT, and the one this file's own comment calls "what turns an allowed
        // list from a rule into evidence" — it sat one line under the already-scoped
        // antigen sentence, disagreeing with it about the same feedings.
        `<b>Permitted extras fed ${antigenScope}:</b> ${permitted
          .map((f) => `${h(f.label)} &times;${num(f.feedings)}`)
          .join(', ')} — on the allowed list, and counted here because the exposure is the animal&rsquo;s even when the compliance is not in question.`,
      )
    }
  }
  // D10 applied to the aggregate. A food whose ingredient list was never captured
  // contributes only the protein on the front of the pack, so the tally above is a
  // FLOOR, never a total — and a floor presented as a total is the same
  // reassurance-on-absence the per-food gate exists to stop, just harder to see. Same
  // framing the diet-trial spec's G2 ruling settled on: disclose the floor, never let
  // a low count read as a clean record.
  //
  // TWO COUNTS OVER ONE POPULATION, PARTITIONED (CUL-292; C-3, C-4). The ratio is a claim
  // about the PACKAGED record — how much of it nobody read — and home food was in both its
  // halves, where "the panel was never captured" is false: there is no panel. Counting it
  // there turned a record of two unread bags into "3 of 4 feedings unverified" and read as
  // a far worse capture rate than the record has. Each count now states itself against its
  // own denominator, and the home-food blind spot is named rather than folded away: it is a
  // real limitation, just a different one.
  //
  // Both numbers come from `proteinTimeline` rather than from subtraction here: the ratio is
  // over the feedings that HAD a panel to read, and deriving its denominator as
  // "total minus home food" quietly re-admitted the no-protein feedings the numerator skips.
  const pt = snap.proteinTimeline
  const packagedTotal = pt.packagedReadable
  const packagedIncomplete = pt.packagedUnread
  const floorParts: string[] = []
  if (packagedIncomplete > 0 && packagedTotal > 0) {
    // "packaged" is PRESENT-ONLY: it exists to separate these feedings from the home-prepared
    // ones, so on a record with none it distinguishes nothing and is four letters a vet has
    // to read past on a 60-second scan. The rest of the sentence is unchanged either way.
    const noun = pt.humanFoodFeedings > 0 ? 'packaged off-diet feeding' : 'off-diet feeding'
    // CUL-2816 (QUIET): "beyond the one on the front of the pack" says one protein is known. A
    // food with no protein on file has none known, so where one is counted the sentence says so.
    const noProtein = pt.packagedNoProtein ?? 0
    floorParts.push(
      `${num(packagedIncomplete)} of ${num(packagedTotal)} ${noun}${
        packagedTotal === 1 ? '' : 's'
      } involved a food whose ingredient panel was never captured (marked &ldquo;list not read&rdquo; below), so ${
        noProtein === 0
          ? 'proteins beyond the one on the front of the pack would not appear in this tally.'
          : `proteins beyond those named would not appear in this tally, and ${
              noProtein === packagedIncomplete
                ? packagedIncomplete === 1
                  ? 'that feeding'
                  : 'each of those feedings'
                : `${num(noProtein)} of ${packagedIncomplete === 1 ? 'it' : 'them'}`
            } included a food with no protein on file at all, so nothing is known of what it contained.`
      }`,
    )
  }
  // CUL-3108 (QUIET): a bowl missing a food from its record. Its named foods may be fully read,
  // so the unread sentence above is false of it, and leaving it out understated the floor.
  const missingFood = pt.missingFoodFeedings ?? 0
  if (missingFood > 0) {
    floorParts.push(
      `${num(missingFood)} off-diet feeding${missingFood === 1 ? ' was a mixed bowl' : 's were mixed bowls'} with a food missing from the record (marked &ldquo;${MISSING_FOOD_MARKER}&rdquo; below); ${
        missingFood === 1 ? 'that food&rsquo;s' : 'those foods&rsquo;'
      } proteins are unknown and do not appear in this tally.`,
    )
  }
  if (pt.humanFoodFeedings > 0) {
    floorParts.push(
      `${num(pt.humanFoodFeedings)} home-prepared feeding${
        pt.humanFoodFeedings === 1 ? ' has' : 's have'
      } no ingredient panel at all &mdash; the proteins shown are what the owner recorded, and seasoning, stock and cooking fat are not.`,
    )
  }
  // CUL-3172 (QUIET): the tally above and the rows below count events. A trial-derived table keeps
  // its own floor (the caption's), so this speaks only where the treat and table-food rows do.
  if (rowsFloor && conf.length > 0) {
    floorParts.push('Part of the event record could not be read, so every count here is a minimum.')
  }
  // NOT GATED ON THE TALLY. The block used to hang off a non-empty `tally`, so on the one
  // record where the protein blind spot is TOTAL — everything fed off-diet is home food, or
  // carries no captured protein, so there is nothing to tally — the report disclosed it
  // nowhere at all. A disclosure that disappears exactly when its subject is everything is
  // the failure class this whole pass is about.
  if (floorParts.length > 0) {
    tallyParts.push(`<b>A floor, not a total:</b> ${floorParts.join(' ')}`)
  }
  if (hasTrial && freeFedProteins.length) {
    // DON'T POINT AT A PARAGRAPH THAT ISN'T THERE. `tally` is empty when no exposure
    // was itemised, and this block is gated only on the free-fed set — so on the
    // refused-cat report the one sentence describing the trial's dominant confounder
    // referred to "the discrete tally above" with nothing above it (round 4).
    tallyParts.push(
      `<b>Free-fed alongside the trial:</b> ${freeFedProteins
        .map((p) => h(capProtein(p)))
        .join(', ')} (continuously available; intake not directly observed) — a competing antigen ${
        tally ? 'the discrete tally above' : 'no per-feeding count'
      } can capture.`,
    )
  }
  const tallyBit = tallyParts.length ? `<p class="note lead">${tallyParts.join(' ')}</p>` : ''
  // CUL-3119 (QUIET): a bowl missing a food whose visible foods do not qualify. Its own line: an
  // unknown exposure is listed where a vet reads the exposures, and counted in nothing above.
  const unknownBowls = [...(snap.provenance.unknownExposureBowls ?? [])].sort(
    (a, b) => (a.dayKey ?? '').localeCompare(b.dayKey ?? '') || a.eventId.localeCompare(b.eventId),
  )
  const unknownBowlBit =
    unknownBowls.length > 0
      ? `<p class="note"><b>Unknown exposure${unknownBowls.length === 1 ? '' : 's'}:</b> ${shortEventsPull(snap) ? 'at least ' : ''}${num(unknownBowls.length)} mixed bowl${
          unknownBowls.length === 1 ? '' : 's'
        } held a food missing from the record, so what ${unknownBowls.length === 1 ? 'it' : 'they'} carried is unknown and ${
          unknownBowls.length === 1 ? 'is' : 'are'
        } not counted ${trialDerived ? 'as off-diet' : 'in the rows'} below: ${unknownBowls
          .map((b) => `${b.dayKey ? h(fmtDayYear(b.dayKey)) : 'date not recorded'}, ${h(b.label)}`)
          .join('; ')}.</p>`
      : ''

  // The `*` is only legible where the sheet defines it, which requires an active trial
  // with a resolvable target protein — see appendixBCD.
  const markOffTrial = snap.diet.trialTargetProtein != null
  const grouped = groupConfounders(conf)
  const withYear = snap.trial ? permissionDatesNeedYear(snap.trial) : false
  const rows = grouped.map((r) => confounderRowHtml(r, markOffTrial, trialDerived, withYear)).join('')
  // THE MARKER'S OWN BASE RATE, stated. The cold read's objection was not that the
  // caveat text was wrong — it is that a dagger firing on 3 of 4 rows, in a dog itching
  // on 16 of 46 days, carries no information while LOOKING like an implication with a
  // literature citation behind it. A marker whose density is disclosed can be discounted;
  // one whose density is hidden cannot.
  const daggerRows = grouped.filter((r) => r.symptomInChallengeWindow).length
  // THE MARKER'S OWN FIRE RATE, not the symptom-day rate. Round 5 fixed this from the
  // per-type maximum to the union of symptom days; round 6 showed the union is still
  // the wrong QUANTITY. The dagger fires when a symptom falls in the days AFTER a
  // feeding, so what discloses its discriminating power is the share of days on which
  // any feeding would have earned it — 83% on the dog artifact, against the 37%
  // symptom-day rate the footnote was printing. Understating it by half makes "it marks
  // 3 of 4 rows" read as a selective finding rather than a near-certainty, inside the
  // footnote that exists to say the opposite.
  const markerBaseRate = snap.trial?.challengeMarkerBaseRatePct ?? 0
  const daggerFootnote =
    trialDerived && daggerRows > 0
      ? `<p class="note"><b>&dagger;</b> a symptom was logged in the ${num(
          snap.trial!.challengeWindowDays,
        )} days after this feeding — the published time-to-flare window for skin signs in ${h(
          speciesPlural(snap.signalment.species),
        )} (Olivry &amp; Mueller); this marker counts any logged symptom, including signs that window was not measured on. <b>Timing only.</b> It is not an attribution, and not the association test on page&nbsp;1: an unlogged exposure is always possible, so no pairing here can be exclusive, and this marker deliberately excludes same-day pairs. It marks ${num(
          daggerRows,
        )} of ${num(grouped.length)} row${grouped.length === 1 ? '' : 's'} here &mdash; but on this record <b>${num(
          markerBaseRate,
        )}% of days would have earned it</b>, so it distinguishes very little. The denser the symptom record, the less this marker means.</p>`
      : ''

  // Reconcile the caption with page 1, which reports treats and human food as SEPARATE counts.
  const humanN = conf.filter((c) => c.format === 'human_food').length
  const treatN = conf.filter((c) => c.format !== 'human_food' && (c.foodType === 'treat' || c.format === 'treat')).length
  const otherN = conf.length - humanN - treatN
  // The trial-derived caption already ends "a floor, not a total"; the treat and table-food one
  // takes the same tag, and "at least", under a short events pull (CUL-3172).
  const partFloor = rowsFloor ? 'at least ' : ''
  const breakdownParts = [
    treatN > 0 ? `${partFloor}${num(treatN)} treat${treatN === 1 ? '' : 's'}` : '',
    humanN > 0 ? `${partFloor}${num(humanN)} human-food feeding${humanN === 1 ? '' : 's'}` : '',
    otherN > 0 ? `${partFloor}${num(otherN)} other` : '',
  ].filter(Boolean)
  const breakdownBit = breakdownParts.length > 1 ? ` (${breakdownParts.join(' + ')})` : ''
  // EVERY CAPTION IS CHECKED AGAINST THE CODE BENEATH IT (§7's generalisable AC).
  // The pre-PR-7 trial caption claimed "Everything fed outside the trial diet" over a
  // computation that never consulted the trial — it listed the vet-permitted treat and
  // could not see a rival kibble at all. These three branches each describe exactly
  // what `confounderFeedings` did.
  const subtitle = trialDerived
    ? `Feedings ${
        antigenScope === 'during the trial' ? 'in the trial window' : antigenScope
      } that Culprit could not match to the trial diet or to a food on the allowed list. Each row names which check placed it here.`
    : hasTrial
      ? `${rowsFloor ? 'Feedings read from this record outside the main diet' : 'Everything fed outside the main diet'} in this window. <b>No allowed-food list is recorded for this trial</b>, so these feedings were not checked against it — they are treats and human food, not a contamination finding.`
      : `${rowsFloor ? 'Feedings read from this record outside the main diet' : 'Everything fed outside the main diet'} — the exposures most worth weighing against the symptom pattern.`
  const colspan = trialDerived ? 6 : 5
  // NOT "no off-diet exposures logged" under a trial: that is the negative claim §5.2
  // deletes from the product at every coverage, on every surface. The positive form is
  // about the RECORD, and it is gated — `mayClaimAllMatched` withholds it whenever the
  // module has computed a reason it is false.
  // B-531 — THE THIRD BRANCH IS A TRIAL REPORT TOO. `trialDerived` is false whenever
  // the allowed list is dark, but the trial is still on the page and G2 still binds:
  // "No off-diet exposures logged in this window" over a trial whose permit set never
  // hydrated is the banned negative claim, asserted about a check that never ran. Only
  // the genuinely trial-less report may speak about this window's treats at all — and
  // per R2 it does so under a heading that names them, not as an exposure verdict.
  const emptyRow = trialDerived
    ? snap.trial!.mayStateRecordClean
      // NAMES ITS RANGE UNCONDITIONALLY (B-600, adversarial pass 3). "In this window"
      // is the document's reserved idiom for the REPORT window, and this count is over
      // the trial's evidence range — which is narrower whenever the trial started after
      // the window opened or ended before it closed. Executed: 21 feedings May 23 –
      // Jun 12 read "every one of the 21 feedings logged in this window matched" on a
      // page whose §4 listed 40 chicken feedings Jun 13 – Jul 2, inside that same
      // window. The exact affirmative pass 2 ruled false on page 1, still standing in
      // the appendix a vet cross-checks page 1 against.
      //
      // NOT gated on `trialDaysOutsideRange`: pass 3's finding ③ is that the gate
      // measures how much of the TRIAL the scope cuts, not how much of the SCOPE the
      // trial fails to fill — and this sentence is false on the second, which the gate
      // reads as {0,0}. An affirmative that always states its own dates cannot be
      // carried past them, so it does not need a predicate.
      ? `Every one of the ${num(
          snap.trial!.exposures.totalFeedings,
        )} feedings logged ${h(
          fmtRange(snap.trial!.evidenceStartDate, snap.trial!.evidenceEndDate),
        )} matched the trial diet or a permitted food. This describes the record and is a floor, not a total.`
      : unknownBowls.length > 0
        ? 'No confirmed off-diet feeding is listed here; the unknown exposure above is not counted as one. See the diet-trial block on page&nbsp;1 before reading that as a clean elimination.'
        : 'No feeding in this window is listed here. See the diet-trial block on page&nbsp;1 before reading that as a clean elimination.'
    : hasTrial
      ? 'Nothing is listed here. This report has no allowed-food list for the trial, so no feeding has been checked against one &mdash; see the diet-trial block on page&nbsp;1.'
      : unknownBowls.length > 0
        ? rowsFloor
          ? `No treats or table food were ${NOT_READ_IN_FULL}. That is not evidence none was fed; the unknown exposure above is not counted as one.`
          : 'No treats or table food are recorded in this window; the unknown exposure above is not counted as one.'
        : rowsFloor
          ? `No treats or table food were ${NOT_READ_IN_FULL}. That is not evidence none was fed.`
          : 'No treats or table food are recorded in this window.'
  return `
  <p class="appx-title serif">Appendix C — ${
    trialDerived
      ? `Off-diet exposures ${antigenScope}`
      : hasTrial
        ? `Treats &amp; table food ${antigenScope}`
        : 'Treats &amp; table food'
  }</p>
  <p class="appx-sub">${subtitle} Repeated items are grouped (with a feeding count and date span); human food is listed feeding-by-feeding. Protein shows the full set read from the label, most prominent first; &ldquo;list not read&rdquo; marks a food whose ingredient panel was never captured, so its set may be incomplete.${homeMarkerNote}</p>
  ${tallyBit}${unknownBowlBit}
  <table>
    <caption>${
      // A BARE ZERO IS THE ONE EXPOSURE FIGURE THAT MUST NEVER STAND ALONE. Page 1
      // renders this exact case as "—" on purpose, and cold-read round 4 found the
      // appendix printing "0 off-diet exposures" three pages later — on the report
      // whose own trial block says food outside the allowed list was CONTINUOUSLY
      // AVAILABLE. Every other exposure figure in the document carries "a floor, not a
      // total"; the reassuring one had lost it. Under a trial the count is never
      // rendered bare, and a zero does not get to be a number at all.
      //
      // B-531 — "under a trial" means `hasTrial`, not `trialDerived`. A dark permit set
      // does not stop the report being a trial report, and "0 off-diet exposures" is the
      // more reassuring reading precisely BECAUSE nothing was checked. The noun also
      // follows the table: outside `trialDerived` these rows are the treat/human-food
      // heuristic, and calling them exposures is the caption-describes-the-wrong-set
      // defect §7 sent PR 7 to fix.
      // CUL-3119 (cold read): beside the unknown-exposure line a bare "No exposure" contradicts it.
      trialDerived && conf.length === 0
        ? unknownBowls.length > 0
          ? `No confirmed off-diet feeding is listed here ${unknownAbovePointer(snap, unknownBowls.length)}`
          : 'No exposure is listed here'
        : hasTrial && conf.length === 0
          ? 'No feeding is listed here'
          : rowsFloor && conf.length === 0
            ? `No treat or table-food feeding is listed here${unknownBowls.length > 0 ? ` ${unknownAbovePointer(snap, unknownBowls.length)}` : ''}`
            : `${rowsFloor ? 'At least ' : ''}${num(conf.length)} ${trialDerived ? 'off-diet exposure' : 'treat or table-food feeding'}${
              conf.length === 1 ? '' : 's'
            }${breakdownBit}${!trialDerived && unknownBowls.length > 0 ? ` ${unknownAbovePointer(snap, unknownBowls.length)}` : ''}`
    } &middot; ${h(
    // EVIDENCE — this captions the exposure TABLE, whose rows come from the
    // evidence window. Off the coverage range the caption excluded rows in its
    // own table ("Jan 1 – Apr 22" over a row dated Apr 27), which is exactly the
    // cross-check a vet uses the appendix for.
    fmtRange(trialDerived ? snap.trial!.evidenceStartDate : snap.scope.startDate, trialDerived ? snap.trial!.evidenceEndDate : snap.scope.endDate),
  )}${trialDerived || rowsFloor ? ' &middot; a floor, not a total' : ''}</caption>
    <thead><tr><th>Item</th><th style="width:92px">Category</th>${
      trialDerived ? '<th style="width:150px">Why it&rsquo;s here</th>' : ''
    }<th style="width:104px">Protein</th><th class="c" style="width:72px">Feedings${rowsFloor ? ' (at least)' : ''}</th><th style="width:118px">Dates</th></tr></thead>
    <tbody>${rows || `<tr><td colspan="${colspan}">${emptyRow}</td></tr>`}</tbody>
  </table>
  ${daggerFootnote}`
}

/**
 * The house shape for a negative on this report (CUL-978): a claim about the RECORD, with
 * what its own silence does not prove, in that order.
 *
 * There is a real difference between "None recorded" — a claim about the world — and
 * "nothing was entered in this table", which is what every one of these lines actually
 * means. The report is otherwise scrupulous about it (appendix D's preamble spells it out
 * at length), and the two lines below were the exceptions: on the v15 artifact p9 told a
 * vet there were no active conditions and no supplements, while p5 named an ear-infection
 * medication and pp2/4/5 called the same patient's antihistamine a supplement.
 *
 * WORDED ONCE, not per site, so a later edit to one cannot drift it from the other — which
 * is exactly how two lines written to the same rule ended up disagreeing about what a
 * negative asserts.
 */
function recordSilence(head: string, whatTheRecordHolds: string, worldClaim: string): string {
  return `${head} &mdash; ${whatTheRecordHolds}, which is not evidence ${worldClaim}.`
}

/**
 * Every supplement THIS DOCUMENT names (CUL-978, site 2).
 *
 * The v15 contradiction was not bad data and not a wording problem: appendix B's row read
 * `snap.medications` ALONE, and an over-the-counter supplement dosed with no configured
 * regimen — which is what an owner-bought antihistamine is — lives in
 * `snap.unlinkedMedications`. So the drug rendered on three other pages and the row beneath
 * them said none was recorded. A negative is only as true as the set it was computed over,
 * and this one was computed over a third of it.
 *
 * All three places the report can name a supplement are read, deduped by name:
 *   • a regimen supplement overlapping the window (the original set);
 *   • an unlinked OTC dose group (the Zyrtec case);
 *   • a `supplement` concurrent change — derived from the same medications, so ordinarily
 *     redundant, and read anyway: this function's whole job is that the row cannot be
 *     contradicted by the document around it, and a derivation that disagrees with its
 *     own source is precisely the case a set-union would otherwise miss.
 */
function supplementsNamedOnReport(snap: ReportSnapshot): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  const push = (name: string, detail: string): void => {
    const key = name.trim().toLowerCase()
    if (!key || seen.has(key)) return
    seen.add(key)
    out.push(`${h(name)}${detail}`)
  }
  for (const m of snap.medications) {
    // Window-scoped like every other medication view (page-1 `dietMeds` and appendix D both
    // filter on `overlapsWindow`) — the meds pull is deliberately unbounded for the
    // concurrent-change logic, so without this guard a supplement stopped years ago would
    // render here as a live entry while page 1 correctly omits it (code-review find).
    if (m.isSupplement && m.overlapsWindow) push(m.drugName, ` (started ${h(fmtDay(m.startedAt))})`)
  }
  for (const u of snap.unlinkedMedications) {
    // No regimen means no start date to state — the honest anchor is the first dose logged,
    // and saying which it is stops the date reading as a prescribed start.
    if (!u.isSupplement) continue
    // CUL-2440: the window's first dose is not the record's. Where the record reaches further
    // back, that earlier date leads and the window's count follows.
    const rec = adHocRecordStartOf(snap, u, u.firstDate)
    push(
      u.drugName,
      rec
        ? ` (no regimen recorded; ${recordSinceBit(rec, true)}; ${num(u.totalDoses)} logged in this window, from ${h(fmtDay(u.firstDate))})`
        : ` (no regimen recorded; doses logged from ${h(fmtDay(u.firstDate))})`,
    )
  }
  for (const c of snap.concurrentChanges) {
    if (c.kind === 'supplement') push(c.label, ' (named among the concurrent changes on page&nbsp;1)')
  }
  return out
}

/**
 * The treated indications the medication record names (CUL-978, site 1).
 *
 * Read from the medications the report itself prints, so the row can never contradict a
 * page the reader has already passed. Deduped on the indication, since two drugs for one
 * problem are one tension, not two.
 */
function indicationsNamedOnReport(snap: ReportSnapshot): Array<{ indication: string; drug: string }> {
  const out: Array<{ indication: string; drug: string }> = []
  const seen = new Set<string>()
  for (const m of snap.medications) {
    const ind = m.indication?.trim()
    if (!ind || !m.overlapsWindow) continue
    const key = ind.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push({ indication: ind, drug: m.drugName })
  }
  return out
}

export function dietHistoryAppendix(snap: ReportSnapshot): string {
  const d = snap.diet
  // "NONE RECORDED" IS ABOUT THE LOG, AND ON A TRIAL REPORT IT IS LOAD-BEARING (B-532,
  // cold-read finding). Appendix D goes to real trouble to say a medication's absence is not
  // evidence it was not given; these three rows carried no such caveat at the point of claim —
  // on the one report where the entire validity of the elimination rests on them. Worse, this
  // appendix's own sub-head says fields the app does not capture are marked "not recorded", so
  // the bare phrase could not be told apart from "treats aren't captured" (they are — the
  // well-logged artifact renders "65 this window"). The caveat is attached where the claim is,
  // not left to the page-1 blind-spot line four sheets away.
  // CUL-3172 (QUIET): a record read in part cannot say nothing was logged. Treats and human food only.
  const NOT_LOGGED = shortEventsPull(snap)
    ? `None ${NOT_READ_IN_FULL}. That is not evidence none was fed.`
    : 'None recorded &mdash; nothing of this kind was logged in this window, which is not evidence none was fed.'
  // CUL-978 site 2 — every supplement the DOCUMENT names, not just the regimen ones this
  // row used to read. `supps` is kept as the window-scoped guard it always was and is now
  // one of three inputs (see `supplementsNamedOnReport`).
  const namedSupps = supplementsNamedOnReport(snap)
  const suppBit = namedSupps.length
    ? namedSupps.join('; ')
    : // AND THE RECONCILIATION SITS HERE, not a page later. It already existed, in appendix
      // D's preamble — which is on the NEXT sheet, so the cold read met the contradiction
      // first and the resolution second, and reported reading both twice. Same words,
      // earlier position: the clause that resolves a negative belongs at the negative.
      `${recordSilence(
        'None recorded',
        'no supplement was logged in this window',
        'none was given',
      )} A supplement given with a meal may have been logged as food instead; those appear in the diet rows above and in appendix&nbsp;C.`
  // B-499 — "Dates in appendix C" only resolves on a NON-trial report, where appendix C
  // IS the treats & table-food table and every treat is a dated row. On a trial report
  // appendix C lists OFF-DIET exposures only, so a PERMITTED treat has no dated row there:
  // the pointer dead-ended for all but the handful of off-diet treats (64 of 65 on the
  // reviewed artifact). Under a trial the treats are otherwise accounted for — the
  // allowed list and the appendix C permitted-extras tally carry their counts — so the
  // honest form states the count without a cross-reference that cannot resolve.
  const treatsDatedInAppendixC = !(snap.trial && !snap.trial.allowedSetUnavailable)
  const treatBit = d.treats.count
    ? `${eventFloor(snap, 'At least ')}${num(d.treats.count)} this window (${eventFloor(snap)}${num(d.treats.distinctItems)} distinct).${
        treatsDatedInAppendixC ? ' Dates in appendix&nbsp;C.' : ''
      }`
    : NOT_LOGGED
  // Meals (#7/#8) — the foods the owner logs AS MEALS (e.g. a wet diet). Previously discarded
  // before render, so a substantial part of the diet was invisible. Name the distinct foods here
  // and itemise them in appendix E; a free-fed-only pet with no logged meals reads "None recorded."
  // Every logged meal, rated or not (CUL-1274): the same count page 1 speaks.
  const mealTotal = mealCounts(d).logged
  const mealsBit = d.mealItems.length
    ? `${num(mealTotal)} logged meal${mealTotal === 1 ? '' : 's'} across ${num(d.mealItems.length)} food${
        d.mealItems.length === 1 ? '' : 's'
      }: ${distinctLabels(d.mealItems.map((i) => ({ label: i.foodLabel })), 4)}. These are ${mealsAppendixPointer(
        snap,
      )}.`
    : 'None logged as discrete meals in this window.'
  const humanBit = d.humanFood.count
    ? `${eventFloor(snap, 'At least ')}${num(d.humanFood.days)} day${d.humanFood.days === 1 ? '' : 's'} (${distinctLabels(d.humanFood.items, 6)}).`
    : NOT_LOGGED
  // A concurrent free_choice bowl MUST appear in the diet history even when a trial is active —
  // an ad-lib competing-protein staple is the single thing most likely to break an elimination
  // trial, and the WSAVA diet history is exactly the section a vet reads to spot it. The old
  // ternary reached the free-fed branch ONLY when there was no trial, so a trial contaminated by
  // a duck bowl rendered a "clean" single-protein history (adversarial + cold-read finding A2 —
  // the highest-consequence WSAVA miss; the no-trial cat listed free-fed correctly, proving it a
  // bug not a design choice).
  const freeFedNames = d.freeFed.map((f) => (f.foodLabel ? h(f.foodLabel) : 'free-fed food')).join(', ')
  const freeFedClause = d.freeFed.length
    ? ` Also free-fed alongside: ${freeFedNames} (free-choice &mdash; intake not directly observed).`
    : ''
  const primaryDiet = d.trial
    ? `${d.trial.foodLabel ? h(d.trial.foodLabel) : 'Trial diet'}. Started ${h(fmtDayYear(d.trial.startedAt))}.${freeFedClause}`
    : d.freeFed.length
      ? `${freeFedNames} (free-choice &mdash; intake not directly observed).`
      : // No structured trial/arrangement to name here; the fed food still appears per-meal in the log
        // (and any refused-food note on page 1). Worded so it does not read as "diet unknown".
        'No diet trial or free-feeding arrangement recorded for this window; the fed diet appears per meal in the log.'
  // ── Proteins in the diet (B-351 slice 5, §9) ───────────────────────────────
  // THE reason this section exists. The first thing a vet does with a diet history in
  // a food-responsive workup is scan for protein OVERLAP — the marketing name on the
  // bag is clinically meaningless, and a "duck" diet that also lists chicken
  // invalidates the elimination trial. Before this, that scan required the owner to
  // bring the physical bags and the vet to read the panels in-room.
  //
  // One row per food the pet actually LIVES on (trial diet · free-fed bowls · foods
  // logged as meals), deduped by label, in that order — off-diet treats carry their
  // own set in appendix C's protein column, one row down the same sheet. Primary
  // bold, secondaries subordinate, D10 qualifier inline.
  const dietFoods: Array<{ label: string; role: string; set: ProteinSetView; kind: PanelKind; gaps?: ProteinGap[] }> = []
  const seenFood = new Set<string>()
  const pushFood = (
    label: string | null,
    role: string,
    set: ProteinSetView,
    kind: PanelKind = 'packaged',
    gaps?: ProteinGap[],
  ): void => {
    const name = label?.trim() || null
    // No label means no row a vet could act on — the set still counts everywhere it is
    // aggregated, it just cannot be attributed to a named bag here.
    if (!name) return
    // The dedupe key includes the SET, not just the label. Duplicate library rows under
    // one label are a known live condition (B-009/B-018), and they can carry different
    // captured sets — one photo-extracted and complete, one manual and unread. A
    // label-only first-wins dedupe rendered the complete row's claim over both, so a
    // label a vet scans for protein overlap could carry an implied-complete set while
    // some of its feedings came from a row nobody read. Same rule appendix C already uses.
    const key = `${name.toLowerCase()}||${set.proteins.join(',')}|${set.complete ? 'c' : 'i'}`
    if (seenFood.has(key)) return
    seenFood.add(key)
    dietFoods.push({ label: name, role, set, kind, ...(gaps ? { gaps } : {}) })
  }
  if (d.trial) pushFood(d.trial.foodLabel, 'trial diet', d.trial.proteinSet)
  for (const f of d.freeFed) pushFood(f.foodLabel, 'free-fed', f.proteinSet)
  for (const m of d.mealItems) {
    pushFood(m.foodLabel, 'fed as meals', m.proteinSet, m.format === 'human_food' ? 'home' : 'packaged', m.proteinGaps)
  }
  const proteinRows = dietFoods
    .map(
      (f) =>
        `<div class="ptrow"><span class="ptfood">${h(f.label)} <span class="rnote">(${h(
          f.role,
        )})</span></span><span class="ptset">${dietProteinPhrase(f, true)}</span></div>`,
    )
    .join('')
  // CUL-2816 (QUIET): "only the protein on the front of the pack is known" is false of a food with
  // no protein on file, alone or mixed into a bowl whose other food names one (cold read), so the
  // sentence claims only the proteins shown; a food with none at all gets its own sentence.
  const anyIncomplete = dietFoods.some((f) => !f.set.complete && f.set.proteins.length > 0)
  const anyNoProtein = dietFoods.some((f) => f.set.proteins.length === 0)
  const proteinsBit = proteinRows
    ? `${proteinRows}<p class="note">${proteinProvenanceNote(snap)}${
        anyIncomplete
          ? ' Where the ingredient list was never captured, only the proteins shown are known &mdash; those foods may contain proteins not listed here.'
          : ''
      }${anyNoProtein ? ' Where no protein is recorded, nothing is known of what the food contains.' : ''}</p>`
    : // Never "no proteins" — that is a claim about foods nobody read. Say what is true:
      // there is no named food to attribute a set to. The provenance note still rides
      // along, because appendix C on this same sheet renders label-derived sets whether
      // or not a named DIET food exists, and §9 condition 1 is "stated once", not
      // "stated only when the diet block happens to be populated".
      `No named diet food in this window to read a protein set from. <span class="rnote">${proteinProvenanceNote(snap)}</span>`

  // CUL-978 site 1 — the negative is cross-checked against the indications the report
  // already prints. NEVER SYNTHESISED INTO A ROW: an indication is what the owner typed
  // against a drug, not a diagnosis the owner entered as history, and promoting one would
  // invent clinical history nobody recorded. Name the tension; let the vet resolve it.
  const indications = indicationsNamedOnReport(snap)
  // CUL-851 — DERIVED, and saying so. The row is not "not recorded" on a record whose own
  // meal log answers the question; nor is it presented as an entered field, because the
  // sub-head above promises that uncaptured fields are marked rather than guessed. The span
  // takes its year ONCE for the pair (C-19): these dates precede the window, so the
  // letterhead's range does not bound them and a bare "May 11" could be any year.
  const prev = d.previousDiet
  const prevDietBit = prev
    ? `Not entered as a field. Derived from the meal log: ${distinctLabels(
        prev.labels.map((label) => ({ label })),
        4,
      )}, fed as meals ${
        prev.firstDay === prev.lastDay ? `on ${h(fmtDayYear(prev.lastDay))}` : h(fmtSpanFromTo(prev.firstDay, prev.lastDay))
      } (${num(prev.feedings)} meal${prev.feedings === 1 ? '' : 's'}). This is what the record holds, and the log may not reach the whole of it.`
    : 'Not recorded.'

  // CUL-852 — the WSAVA vehicle row. The row SAYS whether these feedings are counted as
  // off-diet exposures rather than leaving the reader to assume either way: a pill vehicle
  // is a food the animal eats on the prescription's schedule, so a vet reading the antigen
  // tally needs to know whether it is inside that number. Nothing here widens the tally —
  // `countedInTally` is a count of what the off-diet member set already holds.
  const veh = d.medicationVehicles
  // CUL-2509 instance 2: doses given in food whose food this row cannot name. Said beside the named
  // ones, or on their own; never dropped for want of a meal to point at.
  const unresolved = veh?.unresolvedDoses ?? 0
  const unresolvedBit = `${num(unresolved)} dose${unresolved === 1 ? ' was' : 's were'} logged in this window as given in food or a treat that does not resolve to a meal logged here, so the food is not named.`
  const named = veh && veh.feedings > 0 ? veh : null
  // CUL-2525 (cold read): each vehicle with its count and dates, so a chicken treat dosed after the
  // trial can be placed against the trial's last day, which the split below names.
  const byFoodBit = (v: NonNullable<typeof named>): string => {
    if (!v.byFood || v.byFood.length === 0) return distinctLabels(v.labels.map((label) => ({ label })), 4)
    const shown = v.byFood.slice(0, 4).map((f) => {
      const a = localDayKeyOf(f.firstAt, snap.timezone)
      const b = localDayKeyOf(f.lastAt, snap.timezone)
      return `${h(f.label)} &times;&nbsp;${num(f.feedings)} (${a === b ? h(fmtDayYear(a)) : h(fmtSpanFromTo(a, b))})`
    })
    return `${shown.join('; ')}${v.byFood.length > 4 ? `; +${v.byFood.length - 4} more` : ''}`
  }
  const vehicleBit = named
    ? `${byFoodBit(named)} (${num(named.feedings)} feeding${named.feedings === 1 ? '' : 's'} carried a dose). ${
        named.countedInTally === 0
          ? 'Not counted among the off-diet exposures in appendix&nbsp;C, so the protein tally there does not describe them.'
          : named.countedInTally === named.feedings
            ? 'Counted among the off-diet exposures in appendix&nbsp;C.'
            : `${num(named.countedInTally)} of these ${
                named.countedInTally === 1 ? 'is' : 'are'
              } counted among the off-diet exposures in appendix&nbsp;C; the rest are not, so the protein tally there does not describe those.`
      }${unresolved > 0 ? ` ${unresolvedBit}` : ''}${trialVehicleSplit(snap)}`
    : // An absence here means different things depending on whether there was anything to
      // give, and the vet is reading this row to decide whether a pill vehicle is in play.
      // CUL-2440: NOT WHILE THE TRIAL BLOCK COUNTS ONE. The oral-route detector reads each dose's
      // paired food directly, including a pairing to a meal this row cannot resolve, so on the
      // live record page 1 counted 18 doses given inside a food while this row said none was.
      // The louder of the two stands.
      // CUL-2525: on a tie the row keeps its own window's words and quotes page 1's count after them.
      // The two are different populations (this row: the report window, any adherence; page 1: the
      // trial days, missed and refused excluded), so both numbers are printed and neither replaces
      // the other.
      unresolved > 0 && unresolved >= vehicleDosesOf(snap)
      ? `${unresolvedBit}${trialVehicleSplit(snap)}`
      : vehicleDosesOf(snap) > 0
      ? `${num(vehicleDosesOf(snap))} dose${vehicleDosesOf(snap) === 1 ? ' was' : 's were'} logged ${
          // The trial block's own scope phrase, so the two counts cannot read as two populations
          // ("during the trial" read as the whole 87-day trial beside "the 35 trial days").
          snap.trial ? trialCountScope(snap.trial) : 'during the trial'
        } as given inside a food off the allowed list or not identified, which does not resolve to a meal logged in this window, so the food is not named here (counted among the trial&rsquo;s doses by mouth).${
          onListDosesOf(snap) > 0 ? trialVehicleSplit(snap) : ''
        }`
      : onListDosesOf(snap) > 0
      ? trialVehicleSplit(snap).trim()
      : snap.medications.length > 0 || snap.unlinkedMedications.length > 0
      ? 'Not recorded &mdash; no dose in this window was logged as given in food.'
      : 'Not recorded.'

  const condBit = snap.provenance.conditions.length
    ? snap.provenance.conditions.map((c) => `${h(c.name)} (${h(c.status)})`).join('; ')
    : indications.length
      ? `${recordSilence(
          'None entered',
          'no condition has been recorded in Culprit',
          'there is none',
        )} <b>The medication record names a treated indication this list does not carry:</b> ${indications
          .map((i) => `${h(i.indication)} (${h(i.drug)})`)
          .join('; ')}. An indication is what the owner entered against a drug, not a diagnosis, so it is shown here rather than listed above as a condition.`
      : recordSilence('None entered', 'no condition has been recorded in Culprit', 'there is none')
  const weightBit = snap.weight.isEmpty && weightFlagOf(snap)
    ? 'No weigh-ins in this report&rsquo;s lookback; the Weight flag on page&nbsp;1 names the two readings it compares. Body-condition score and caloric adequacy not assessed in this record.'
    : snap.weight.isEmpty
    ? 'No home weigh-ins recorded. Body-condition score and caloric adequacy not assessed in this record.'
    : `${
        snap.weight.trend
          ? 'Weight trend on page&nbsp;1'
          : 'No weigh-in falls inside this window, so page&nbsp;1 shows no weight trend'
      }. Body-condition score and caloric adequacy not assessed in this record.`
  return `
  <p class="appx-title serif" style="margin-top:22px">Appendix B — Diet history</p>
  <p class="appx-sub">A picture of what ${h(snap.signalment.name)} is fed, in the spirit of the WSAVA Short Diet History Form. Fields the app does not yet capture are marked &ldquo;not recorded&rdquo; rather than guessed.</p>
  <table>
    <tbody>
      <tr><th style="width:180px">Primary diet</th><td>${primaryDiet}</td></tr>
      <tr><th>Proteins in the diet</th><td>${proteinsBit}</td></tr>
      <tr><th>Meals logged</th><td>${mealsBit}</td></tr>
      <tr><th>Previous diet</th><td>${prevDietBit}</td></tr>
      <tr><th>Amount &amp; schedule</th><td>Not recorded in structured form (per-meal quantities are owner-entered free text${
        d.mealItems.length > 0 ? '; the meals themselves are in the Meals-logged row above and in appendix&nbsp;E' : ''
      }).</td></tr>
      <tr><th>Treats</th><td>${treatBit}</td></tr>
      <tr><th>Human food</th><td>${humanBit}</td></tr>
      <tr><th>Food used to give medication</th><td>${vehicleBit}</td></tr>
      <tr><th>Entered as supplements</th><td>${suppBit}</td></tr>
      <tr><th>Active conditions</th><td>${condBit}</td></tr>
      <tr><th>Nutritional status</th><td>${weightBit}</td></tr>
    </tbody>
  </table>`
}

export function medicationAppendix(snap: ReportSnapshot): string {
  const meds = snap.medications.filter((m) => !m.isSupplement && m.overlapsWindow)
  const unlinked = snap.unlinkedMedications
  const regimenRows = meds
    .map((m) => {
      const regimen = [
        m.strength ? h(m.strength) : null,
        m.route ? h(routeLabel(m.route)) : null,
        m.dosesPerDay != null ? `${m.dosesPerDay}×/day` : 'as needed',
      ]
        .filter(Boolean)
        .join(', ')
      // A COUNT, never a ratio (CUL-976). This cell used to print the window-prorated "9 / 30",
      // which made it the document's THIRD adherence figure and its second basis. The table is
      // the windowed dose-level detail; the one adherence claim is stated on page 1 against the
      // prescription, and this column now says how many of those doses landed in the window.
      // The partial count rides beside the count it is part of (CUL-2440): the column says
      // "incl. partial", and a bare 15 beside an ad-hoc row's "2 partial" read as full dosing.
      const logged =
        m.adherenceState === 'not_tracked'
          ? '0'
          : `${num(m.windowDosesLogged)}${m.partialDoses ? ` (${num(m.partialDoses)} partial)` : ''}`
      // THE SAME THREE REGISTERS PAGE 1 CARRIES (CUL-976 pass 3). This cell had two, and the
      // missing one was the empty window — where every extra it prints is a count of zero over a
      // population the window does not contain. On a course refused in its entirety BEFORE the
      // window, that rendered "None recorded as refused" as the only sentence about refusal
      // anywhere on the document, over a record of 28 refusals.
      //
      // It became reachable when `adherenceState` moved to a record basis: the row no longer
      // takes the not_tracked branch, so it fell through to extras counted over a window holding
      // nothing. Page 1's register was added in the same change and this sibling was not — the
      // C-4 rule 1 shape, with the accusing side left broken.
      //
      // "GIVEN on N days", never "Logged on" (CUL-1209 2(a), PM): History uses "logged" for every
      // dose row, and this count is given + partial only. The two "Doses given (incl. partial)"
      // headers below are the same ruling. The day split and its out-of-course disclosure come
      // from `courseDaysGiven` / `courseDaysTail`, the phrasing page 1 states too (ruling (a′)); the counts after
      // it are DOSES, labelled as such, so they are never read as filling the leftover days.
      const doseCounts = [
        m.unconfirmedDoses ? `${num(m.unconfirmedDoses)} unconfirmed` : null,
        m.refusedDoses ? `${num(m.refusedDoses)} refused` : 'none recorded as refused',
        m.missedDoses ? `${num(m.missedDoses)} missed` : null,
      ].filter(Boolean)
      const adherence =
        m.adherenceState === 'not_tracked'
          ? '<b>Adherence not tracked</b> — no doses logged against this regimen; never read as given.'
          : m.windowDosesTotal === 0
            ? 'No doses logged in this window; this drug&rsquo;s doses fall outside it (the lifetime table above carries them).'
            : `${
                m.courseDays.given > 0
                  ? `Given on ${courseDaysGiven(m, true)}`
                  : `No dose given against this course on ${
                      m.elapsedDaysInWindow === 1 ? 'its 1 day' : `any of its ${num(m.elapsedDaysInWindow)} days`
                    } in this window`
              }${courseDaysTail(m)}.${outsideCourseNote(m)} Other doses against this course in this window: ${doseCounts.join(
                ', ',
              )}.${m.scheduleNotes?.trim() && m.courseDays.nothingLogged > 0 ? ` ${scheduleNoteBit(m.scheduleNotes.trim())}` : ''}`
      return `<tr><td>${h(m.drugName)}${m.strength ? ` ${h(m.strength)}` : ''}</td><td>${regimen}${
        m.indication ? ` — for ${h(m.indication)}` : ''
      } &middot; ${regimenDates(m)}</td><td class="c num">${logged}</td><td class="num">${doseDatesCell(
        m.doseDays,
      )}</td><td>${adherence}</td></tr>`
    })
    .join('')
  // Ad-hoc / OTC doses with no regimen (§3.8) — logged but never configured as a course. Reported
  // here so nothing the owner logged is dropped; the "Regimen" cell states plainly there is none.
  const unlinkedRows = unlinked
    .map((u) => {
      const regimen = [`No regimen configured`, u.route ? `by ${h(u.route)}` : null, u.isSupplement ? 'OTC' : null]
        .filter(Boolean)
        .join(' &middot; ')
      const extras: string[] = []
      if (u.partialDoses) extras.push(`${num(u.partialDoses)} partial`)
      if (u.unconfirmedDoses) extras.push(`${num(u.unconfirmedDoses)} unconfirmed`)
      if (u.refusedDoses) extras.push(`${num(u.refusedDoses)} refused`)
      if (u.missedDoses) extras.push(`${num(u.missedDoses)} missed`)
      const adherence = `Owner-logged ad-hoc dose${u.totalDoses === 1 ? '' : 's'}, ${unlinkedSpan(u)} — not part of a configured regimen.${
        extras.length ? ` ${extras.join(', ')}.` : ''
      }`
      return `<tr><td>${h(u.drugName)}${u.strength ? ` ${h(u.strength)}` : ''}</td><td>${regimen}</td><td class="c num">${num(
        u.administeredDoses,
      )}</td><td class="num">${doseDatesCell(u.doseDays)}</td><td>${adherence}</td></tr>`
    })
    .join('')
  const rows = regimenRows + unlinkedRows
  const hasAny = meds.length > 0 || unlinked.length > 0
  // R2-6 — the preamble referenced a page-1 adherence line that does not exist on a no-meds report;
  // make it conditional so an empty Appendix D never points at a section that isn't there.
  //
  // AND THE ABSENCE IS NAMED, ON BOTH BRANCHES (B-532). "No prescription medications overlap
  // this window" is a statement about the LOG, and the cold read read it as a statement about
  // the animal — on a derm trial, where a course of an antipruritic the owner never entered in
  // Culprit is both the commonest confound and completely invisible to this page. The closing
  // legend does carry "Nothing is counted that the owner did not log", but that is three pages
  // away from the table that reads as a negative result, and the B-494 rule is that a report
  // teaching a reader to scan a zone may not let that zone's silence stand as a finding.
  const unloggedCaveat =
    ' <b>This lists only what the owner entered in Culprit.</b> A medication prescribed elsewhere and never logged does not appear here, and its absence is not evidence it was not given — worth confirming against the clinic record, particularly for anti-inflammatories and antipruritics, which suppress the signs a diet trial is measuring.'
  const sub = !hasAny
    ? `No prescription medication is recorded in this window. Over-the-counter supplements, if any, are listed in the diet history (appendix&nbsp;B).${unloggedCaveat}`
    : `Doses are owner-logged, and this table is scoped to the report window &mdash; page&nbsp;1&rsquo;s adherence line counts the whole course, so a drug dosed before this window shows a lower count here than the number stated there. With no dose logged against a regimen at all it reads &ldquo;adherence not tracked,&rdquo; never &ldquo;given.&rdquo; Doses logged without a configured regimen (including over-the-counter medications) appear as ad-hoc entries below; supplements taken as food are listed in the diet history (appendix&nbsp;B).${unloggedCaveat}`
  // AN EMPTY APPENDIX D IS THE SENTENCE (R-13 item 7). With nothing to list it drew a
  // five-column header, one placeholder row repeating the sub-head's own sentence, and the
  // footer — the tail most likely to open a near-blank sheet on a printed report, and a
  // table that tells a reader to scan columns holding nothing. The absence is not dropped:
  // the sub-head states it, with the "only what the owner entered" caveat B-494 requires,
  // and now states it exactly once.
  const table = hasAny
    ? `
  <table>
    <thead><tr><th>Medication</th><th style="width:150px">Regimen</th><th class="c" style="width:118px">Doses given (incl. partial)</th><th style="width:132px">Dose dates</th><th>Adherence</th></tr></thead>
    <tbody>${rows}</tbody>
  </table>`
    : ''
  return `
  <p class="appx-title serif" style="margin-top:22px">Appendix D — Medication log</p>
  <p class="appx-sub">${sub}</p>${table}`
}

/**
 * The DATES an administered dose was logged — Appendix D's answer to "when?" (B-532).
 *
 * The table carried a dose COUNT and no dates at all, and on a derm trial that is the
 * difference between an answerable question and an unanswerable one: two doses of an
 * antipruritic in week 1 and two in week 6 produce the same "4" against symptom curves they
 * explain completely differently. The cold read asked for this column by name.
 *
 * Up to six distinct days are listed outright, because that is the shape a clinician can
 * actually line up against the chart. Past that the list stops being readable, so it degrades
 * to the span plus the day count — and says how many days it is covering, so the range is
 * never mistaken for continuous dosing. Never a bare "—" next to a non-zero count: an
 * administered dose always has a day.
 */
const DOSE_DATE_LIST_MAX = 6
function doseDatesCell(doseDays: readonly string[]): string {
  if (doseDays.length === 0) return '&mdash;'
  if (doseDays.length <= DOSE_DATE_LIST_MAX) return h(doseDays.map((d) => fmtDay(d)).join(', '))
  return `${h(fmtRange(doseDays[0], doseDays[doseDays.length - 1]))}<br/><span class="rnote">${num(
    doseDays.length,
  )} days with a dose given</span>`
}

// ── §4.4 (D2) — the lifetime "Medication history" table ──────────────────────────────
// Window-IGNORING, sits directly above Appendix D. Four terse columns a vet scans in
// seconds (mock §05): Drug · Dates · Course · Doses given (incl. partial). The snapshot carries the
// FACTS (buildMedicationHistory); these helpers own only the clinical phrasing.

/**
 * The Dates cell. H1 lives here in the DATE GRAMMAR (pastMedications.ts's lesson): a closed
 * "start – end" range renders ONLY when the owner recorded BOTH a start AND an end. Every other
 * course states its start (or its dose span, for a dose-derived one) with NO closed range — because
 * a closed range whose right edge is a last-dose day reads as an owner-recorded end that never
 * happened. The four registers, in order, each self-disambiguated by its Course cell:
 *   • owner-ended, both dates      → "Mar 3 – Mar 16, 2026"   (Course: "· ended by owner")
 *   • owner-ended, only an end     → "ended Mar 16, 2026"     (Course: "· ended by owner")
 *   • owner-ended, NO end date     → "started Mar 3, 2026"    (Course: "· ended by owner") — never a
 *       fabricated end (endedAt is nullable + the derivation models `{ended, endedAt:null}`).
 *   • active regimen               → "Jul 22, 2026 – present"
 *   • dose-derived (orphan)        → the dose span              (Course: "No regimen recorded")
 *   • a regimen neither active nor owner-ended (paused / an unknown future status) → "started {day}"
 *       — its Course cell shows a real spec, so a closed dose-span range would read as a FINISHED
 *       course; state only the start, and the absence of both "– present" and "· ended by owner" is
 *       the honest "not asserted current, not asserted ended".
 */
function medHistoryDates(e: MedicationHistoryEntry): string {
  if (e.ended) {
    if (e.startedDay && e.endedDay) return h(fmtRange(e.startedDay, e.endedDay))
    if (e.endedDay) return `ended ${h(fmtDayYear(e.endedDay))}`
    if (e.startedDay) return `started ${h(fmtDayYear(e.startedDay))}` // ended, no date — NEVER fabricate one
    return '&mdash;'
  }
  if (e.isActive && e.startedDay) return `${h(fmtDayYear(e.startedDay))} &ndash; present`
  // A dose-derived (orphan) course: the logged-dose span. A single day is a bare date; a multi-day
  // span is a range, disambiguated by the "No regimen recorded" Course cell + the note (never a
  // continuous prescribed course). Orphans always carry doses, so first/last are present.
  if (e.source === 'doses') {
    if (e.singleDay && e.lastDoseDay) return h(fmtDayYear(e.lastDoseDay))
    if (e.firstDoseDay && e.lastDoseDay) return h(fmtRange(e.firstDoseDay, e.lastDoseDay))
    return h(fmtDayYear(e.lastDoseDay ?? e.firstDoseDay))
  }
  // A regimen that is neither active nor owner-ended (paused / an unknown status the derivation
  // passes through). NEVER a closed range here (its Course cell isn't the orphan tell, so a range
  // reads as finished). State only the start.
  if (e.startedDay) return `started ${h(fmtDayYear(e.startedDay))}`
  if (e.lastDoseDay) return `last dose ${h(fmtDayYear(e.lastDoseDay))}`
  return '&mdash;'
}

/**
 * The Course cell — the regimen's shape, or the dose-derived tell. Days- XOR dose-denominated
 * (the migration-049 CHECK), so exactly one length phrasing applies; "· ended by owner" is the
 * H1 marker and appends ONLY from the owner-action register. A dose-derived course is never a
 * regimen and never ends (H1 by construction): it reads "Single logged dose" / "No regimen recorded".
 */
function medHistoryCourse(e: MedicationHistoryEntry): string {
  if (e.source !== 'regimen') return e.singleDay ? 'Single logged dose' : 'No regimen recorded'
  // Raw numbers in this descriptive cell (the Appendix-D regimen-cell convention); the
  // right-aligned Doses-given column is where num() tabular figures belong.
  const spec: string[] = []
  if (e.targetDurationDoses != null) {
    spec.push(`${e.targetDurationDoses} dose${e.targetDurationDoses === 1 ? '' : 's'} planned`)
  } else if (e.targetDurationDays != null) {
    spec.push(`${e.targetDurationDays} day${e.targetDurationDays === 1 ? '' : 's'}`)
  }
  if (e.dosesPerDay != null) spec.push(`${e.dosesPerDay}×/day`)
  let s = spec.join(', ')
  if (!s) s = 'As needed' // no fixed length AND no daily cadence → PRN
  if (e.ended) s += ' &middot; ended by owner'
  return s
}

/**
 * ── May this course state a delivered-vs-prescribed RATIO at all? ────────────────────
 *
 * ONE predicate, switched on by BOTH surfaces that can print such a ratio — the page-1
 * adherence claim and the §4.4 lifetime cell (CUL-976). Inverting it moves both, which is the
 * only proof the rule is shared rather than duplicated (C-4).
 *
 * It exists because making page 1 state the prescription denominator handed that surface a
 * question the lifetime cell had already answered, and answering it a second time re-created
 * this issue's own defect in a new place: page 1 would have printed "30 of 28" on an
 * over-delivered course while the cell beside it printed "30", and "26 of 28" mid-course where
 * B-618 D7 rules that a ratio reads as a countdown. Three conditions, all pre-existing rulings:
 *
 *   • ENDED — a retrospective delivered-vs-planned fact. An ACTIVE course shows the bare count;
 *     its plan is already in the Course cell, and "of N" mid-course reads as a countdown (D7).
 *   • A PLAN EXISTS — nothing to divide by otherwise, and a window proration is not a substitute.
 *   • NOT OVER-DELIVERED — never "30 of 28"; an owner can log more than was prescribed.
 */
function statesPrescriptionRatio(x: {
  courseEnded: boolean
  plannedDoses: number | null
  dosesLogged: number
}): boolean {
  return x.courseEnded && x.plannedDoses != null && x.dosesLogged <= x.plannedDoses
}

/** The Doses-given cell. H4: the count is `dosesLogged` (given + partial), never re-summed. */
function medHistoryDoses(e: MedicationHistoryEntry, snap: ReportSnapshot): string {
  const count = statesPrescriptionRatio({
    courseEnded: e.ended,
    plannedDoses: e.plannedDoses,
    dosesLogged: e.dosesLogged,
  })
    ? `${num(e.dosesLogged)} of ${num(e.plannedDoses!)}`
    : num(e.dosesLogged)
  return `${count}${medHistoryPartial(e, snap)}`
}

/**
 * The partial count beside a lifetime row (CUL-2440). The history entry carries no partial
 * count, so it is read from the window's view of the same course: exact over the course when
 * every dose on record falls in the window, otherwise scoped to the window in words. A course
 * with no doses in the window says nothing, as before: the header still reads "incl. partial".
 */
function medHistoryPartial(e: MedicationHistoryEntry, snap: ReportSnapshot): string {
  // CUL-2480 instance 3: the course's own partial count, from the same tally as the dose count this
  // cell prints, over the whole record. Window counts below are the fallback for a frozen snapshot.
  if (e.partialDoses !== undefined) return e.partialDoses > 0 ? ` (${num(e.partialDoses)} partial)` : ''
  if (e.source === 'regimen') {
    const m = snap.medications.find((x) => x.regimenId === e.key)
    const p = m ? partialOf(m) : null
    if (!p) return ''
    return p.wholeCourse ? ` (${num(p.n)} partial)` : ` (${num(p.n)} partial in this window)`
  }
  const u = snap.unlinkedMedications.find((x) => x.itemId !== null && e.key === `item:${x.itemId}`)
  if (!u || !u.partialDoses) return ''
  return u.administeredDoses >= e.dosesLogged ? ` (${num(u.partialDoses)} partial)` : ` (${num(u.partialDoses)} partial in this window)`
}

/**
 * The lifetime table (§4.4, D2). Renders nothing when the pet has no medication record — never an
 * empty table with a fabricated "none" row (that would be the false-negative the report guards
 * against elsewhere). The note carries BOTH the coverage AND the H1 disclosure UP FRONT, before the
 * data — a deliberate refinement of the mock's bottom footnote, per the B-494 rule that a load-
 * bearing disclosure a reader must apply to the table cannot sit where a skimmer never reaches it.
 */
export function medicationHistoryTable(snap: ReportSnapshot): string {
  const mh = snap.medicationHistory
  if (!mh || mh.entries.length === 0) return ''
  const rows = mh.entries
    .map(
      (e) =>
        `<tr><td>${h(e.drugName)}</td><td>${medHistoryDates(e)}${
          // The dose on the history's floor day is the read's edge, not a known start (C-37).
          e.source === 'doses' && e.firstDoseDay !== null && e.firstDoseDay === mh.sinceDay && !e.singleDay
            ? ' <span class="rnote">(first dose on the earliest day read)</span>'
            : ''
        }</td><td>${medHistoryCourse(
          e,
        )}</td><td class="c num">${medHistoryDoses(e, snap)}</td></tr>`,
    )
    .join('')
  // CUL-2480 (cold-read recheck): "Lifetime of the record (since Jul 2026)" read as the record's own
  // start, over a record whose meals go back to May. `sinceDay` is the earliest MEDICATION entry the
  // history reads, so it is named as that, and a drug given before it would not appear.
  const since = mh.sinceDay
    ? ` from ${h(fmtMonthYear(mh.sinceDay))}, the earliest medication entry this report reads; a medication given before it would not appear`
    : ''
  return `
  <p class="appx-title serif" style="margin-top:22px">Medication history</p>
  <p class="appx-sub">Medications on record${since} — the medications logged in Culprit, including courses that ended before this report&rsquo;s window; dose-level detail for the report window is in appendix&nbsp;D below. Dates are each course&rsquo;s span: a regimen&rsquo;s own start and end where one was recorded, otherwise the first and last logged dose. A course shown with no end date is one whose end the owner never recorded &mdash; not one still under way. <b>This lists only what the owner entered in Culprit</b> — a medication prescribed or given elsewhere and never logged does not appear here, and its absence is not evidence it was not given.</p>
  <table>
    <thead><tr><th>Medication</th><th style="width:118px">Dates</th><th style="width:186px">Course</th><th class="c" style="width:118px">Doses given (incl. partial)</th></tr></thead>
    <tbody>${rows}</tbody>
  </table>`
}

function appendixF(snap: ReportSnapshot): string {
  const hasSafety = snap.safetyFlags.length > 0
  const safetyDt = hasSafety
    ? // "a prescribed diet going uneaten" is named explicitly (B-494). The list here is what
      // teaches the reader what the zone covers, so a lane missing from it is a lane whose
      // silence the reader will misread as a negative result on exactly the patient it watches.
      `<dt>Safety flags</dt><dd>Shown only when present, above the fold. They escalate on the presence of a concern (chronicity, reduced intake, a prescribed diet going uneaten, weight loss, possible blood/foreign, worsening) and rest on the owner&rsquo;s record, not a diagnosis. Absence of a flag is never shown as an &ldquo;all clear.&rdquo;</dd>`
    : // NOT "none were present in this window". The cold read lifted exactly that clause
      // off a report for an 8-year-old cat with 34 of 38 feedings refused and ~7% of body
      // weight lost in 18 days: one sentence that makes the all-clear claim and then
      // denies making it, and a skimmer reads the first half. Detector silence is not a
      // finding, so the legend states the RULE and stops.
      `<dt>Safety flags</dt><dd>Shown only when present, above the fold. Nothing is printed here when no flag fired &mdash; and that is <b>not</b> an &ldquo;all clear&rdquo;: it means no detector fired, which is not the same as nothing being wrong.</dd>`
  // PR 7 — the incident-photos legend entry only renders when photos exist (so the legend never
  // points at an appendix that isn't there — the dangling-appendix class the meals appendix hit).
  // Gated exactly like `photoDt` below, for the B-599 reason stated there: a legend entry
  // describing a line the report does not carry is a dangling reference. The HR-7 "Entries vs
  // episodes" entry is the precedent — where two measures diverge on purpose, the report says so
  // rather than leaving the reader to infer a cause, and the inference available here (that the
  // engine judged the earlier entries unrelated) runs toward reassurance.
  const chronicityWindowDt = chronicityRecordPrecedesCounts(snap)
    ? `<dt>Where the chronicity counts begin</dt><dd>The chronicity flag reads a fixed recent window, which can be shorter than this report's range. Where it is, the flag says where its counts begin and names the date the sign was <b>first logged</b> &mdash; the earlier entries are real and are listed in appendix&nbsp;A; they are outside the counted window, <b>not</b> judged unrelated. Read the flag's day counts against the window it names, and the sign's extent against appendix&nbsp;A.</dd>`
    : ''
  const photoDt = hasIncidentPhotos(snap)
    ? `<dt>Incident photos</dt><dd>Every photographed incident in the window is in appendix&nbsp;${photosAppendixLetter(
        snap,
      )}, most recent first — the owner's own photos, attached when the event was logged. Location, device and capture-time metadata are removed before embedding, and the images are downscaled. A photo flagged for possible blood or foreign material also leads the safety flags on page&nbsp;1; a clear photo is never an all-clear.</dd>`
    : ''
  // CUL-875 — gated exactly like `photoDt` above, for the same B-599 reason: a legend
  // entry describing a section the report does not carry is a dangling reference. What it
  // teaches is the one thing a vet cannot get from the appendix itself — that these are
  // the owner's words from a fixed list, counted nowhere else, and that a run of
  // "nothing unusual" is a record of her ANSWERING, never a record of health.
  const noticedDt = hasNoticed(snap)
    ? `<dt>Noticed (owner&rsquo;s observations)</dt><dd>A once-a-day check the owner answers by picking from a fixed list of plain-language words — never free text, never a score. The unit is a <b>day she answered</b>, not an episode: several entries on one day count once, and page&nbsp;1 says so where the counts do not sum. <b>&ldquo;Marked nothing unusual&rdquo; is her claim about a day, not an examination and not an all-clear</b>, which is why it is printed with its denominator and never drawn as a bar. These observations are counted <b>nowhere else on this report</b> — no symptom total, no frequency chart, no flag reads them — so a word here and a logged symptom are two separate records and are meant to be read side by side. <b>The day each observation belongs to is the day the owner's phone recorded</b>, fixed when she answered; every other entry on this report is placed by this report's own timezone. The two agree unless she was in a different timezone at the time, in which case an observation and a same-day event can sit a day apart. Every entry is in appendix&nbsp;${noticedAppendixLetter(
        snap,
      )}.</dd>`
    : ''
  return `
<section class="page">
  <p class="appx-title serif">How to read this report</p>
  <dl class="legend">
    ${safetyDt}
    <dt>Owner-reported</dt><dd>Every entry was logged by the owner on a phone. This is a record of what the owner observed, not a clinical examination, and contains no diagnosis or treatment recommendation.</dd>
    <dt>Range</dt><dd>Scoped to ${h(scopeBasisLabel(snap.scope).toLowerCase())} (${h(fmtRange(snap.scope.startDate, snap.scope.endDate))}). A custom (hand-picked) window discloses the count of symptom events that fall outside it, so nothing is cropped to a good week.${
      // B-613 — GATED, so the legend never explains a line the page does not carry (B-599,
      // the incident-photos precedent). Both disclosures are present-only, and a legend
      // entry standing over a report with no crop would advertise a guard as covering
      // something it was never asked about — the shape B-494 rules against.
      trialCropDisclosureRenders(snap)
        ? ` Where a range covers only part of a diet trial &mdash; which the since-last-visit default does by construction &mdash; the trial section names the symptom events logged in the trial days it leaves out, and how many of those days hold no meal log at all. What those meals were &mdash; the foods, the doses, the intake &mdash; is counted nowhere on this report. Neither disclosure reports an absence of symptoms, and a range can exclude days the record never covered.`
        : ''
    }</dd>
    <dt>Denominators</dt><dd>Counts are shown over their window and the days logged, so a count is never read without knowing how long and how completely it was tracked.</dd>
    <dt>Entries vs episodes</dt><dd>Two different measures, deliberately not reconciled into one number. An <b>entry</b> is one logged row (same-minute duplicates already collapsed) &mdash; the unit of the frequency trends. An <b>episode</b> is a bout: entries within three hours of each other are chained into one &mdash; the unit of the chronicity flag. So a sign the owner logs repeatedly during a single bout, such as coughing, will show more entries than episodes, and the <b>ratio between them describes how the sign presents</b> rather than being a discrepancy.</dd>
    <dt>Time confidence</dt><dd><span class="conf">seen</span> witnessed (exact time) &middot; <span class="conf">est</span> an estimated time &middot; <span class="conf">range</span> found later; the window it occurred in is shown, not the time it was noticed &mdash; a one-sided account prints as &ldquo;before&rdquo; or &ldquo;after&rdquo; its one known bound, with no tag beside it &middot; <span class="conf">unspecified</span> logged without a time confidence; treat the time as approximate.</dd>
    <dt>Duplicate logs</dt><dd>A <span class="conf">N logs</span> tag marks the same incident logged more than once (a re-log or sync retry). It is counted once everywhere in this report; the duplicate count is disclosed rather than hidden.</dd>
    <dt>Photo analysis</dt><dd>For photographed incidents, structured fields (colour, contents, blood, foreign material) are read automatically from the photo the owner took. These are owner-reviewable and aggregated over the incidents with a legible read. They never carry a diagnosis or a single-incident verdict, and a clear photo is never an all-clear.</dd>
    ${chronicityWindowDt}
    ${photoDt}
    ${noticedDt}
    <dt>Blood &amp; foreign material</dt><dd>Reported <b>only when seen</b> in an incident — never as a &ldquo;0 of N&rdquo; count, because absence in a photo cannot exclude bleeding (digested blood photographs poorly) and these are AI reads. A flagged incident leads the flags for review at the top.</dd>
    <dt>Weight</dt><dd>Owner weigh-ins (home scale, or at the vet where marked), shown as a trend rather than a single point. The trend is descriptive context, never a diagnosis; body condition is not assessed here. A Weight flag compares the latest reading with the highest in the year before it, which may come from a different scale.</dd>
    <dt>Intake</dt><dd>Where the owner logs meals, a declined or barely-touched meal is recorded as a possible health signal — never &ldquo;picky.&rdquo;${
      // ON THE SCOPE, NOT ON THE LIST'S LENGTH (B-532). The itemisation is no longer gated
      // on the reduced-intake flag, so a non-empty `intakeLog` no longer implies the page-1
      // "time since the last fully-eaten meal" line exists — and describing that line on a
      // report that does not carry it is the same dangling-reference defect B-599 is about,
      // re-entered through the legend.
      snap.provenance.intakeLogScope === 'intake_flag'
        ? ` When intake drops, page&nbsp;1 shows the time since the last <b>fully-eaten</b> meal (how long the pet has gone without a full meal); the meals behind it are ${mealsAppendixPointer(
            snap,
          )} (meals &amp; intake).`
        : snap.provenance.intakeLogScope === 'unfinished'
          ? ` The intake recorded against every food is ${mealsAppendixPointer(
              snap,
            )} (meals &amp; intake). A page-1 &ldquo;time since the last <b>fully-eaten</b> meal&rdquo; line appears only when a reduced-intake flag fired; its absence means no flag fired, not that intake was normal.`
          : snap.diet.mealItems.length > 0
          ? // The same defect as the safety-flag entry, on the one axis where it is
            // worst: "none was raised in this window" told a cold reader the app had
            // examined intake and found nothing, on a cat refusing nearly every bowl.
            // Intake is not preference — refusal is frequently a disease signal — so the
            // legend may state what the line DEPENDS ON and must not certify its absence.
            ` The meals the owner logged are ${mealsAppendixPointer(snap)} (meals &amp; intake). A page-1 &ldquo;time since the last <b>fully-eaten</b> meal&rdquo; line appears only when a reduced-intake flag fired; its absence means no flag fired, not that intake was normal &mdash; read the intake recorded against each food in appendix&nbsp;E.`
          : ' When a reduced-intake flag is raised, page&nbsp;1 adds the time since the last <b>fully-eaten</b> meal and a meals appendix lists the rated meals behind it; no meals were logged in this window.'
    } For free-fed food, intake is <b>not directly observed</b>; absence of a meal log is not read as &ldquo;didn't eat.&rdquo;</dd>
    <dt>Associations</dt><dd>Any timing relationship is reported as co-occurrence with counts for the clinician to weigh. Nothing in this report asserts that a food caused a symptom.</dd>
  </dl>
  ${sectionTail(
    // The legend's last entry, in its own <dl> so it can anchor the footer without changing the
    // float layout (a dt floats within its own list either way) — CUL-993 A.1.
    `<dl class="legend"><dt>Deleted entries</dt><dd>Entries the owner deleted are excluded. The symptom counts on page&nbsp;1 (including loose stools) trace line-by-line to appendix&nbsp;A and the off-diet exposures to appendix&nbsp;C; medication, diet, weight and normal-stool figures summarize the owner's logs for those items rather than itemising each one. Nothing is counted that the owner did not log.</dd></dl>`,
    footer(snap, 'How to read this report'),
  )}
</section>`
}

// ── "Page 1" is a section, not a sheet (CUL-2529 instance 3) ──────────────────────

/**
 * The phrases v1's shared fragments use for the clinical summary, each with the words a reader can
 * find. The summary the fragments call "page 1" runs to seven printed pages on Nyx's record, so a
 * vet sent to "page 1" for Timing vs symptoms turned to the first sheet and found the safety band.
 * Applied to v1's document ONLY, after assembly: v2 reprints the same fragments and rewrites "page 1"
 * by exact phrase (`backSheetsV2.ts`), so the fragments themselves stay byte-identical. Specific
 * phrases first, then the grammatical forms; the render test pins that none survives.
 */
export const V1_SUMMARY_POINTER_REWRITES: ReadonlyArray<readonly [RegExp, string]> = [
  // The one plain-space phrase, kept because v2 rewrites it by this exact text; no owner writes it.
  [/only an activity word, which page 1 never lists/g, 'only an activity word, which this line never lists'],
  [/A page-1 &ldquo;time since/g, 'The clinical summary&rsquo;s &ldquo;time since'],
  // The &nbsp; form only: the code writes every remaining pointer that way, and an owner's own note
  // (escaped, with an ordinary space) is never rewritten.
  [/\bon page&nbsp;1\b/g, 'in the clinical summary'],
  [/\bpage&nbsp;1&rsquo;s/g, 'the clinical summary&rsquo;s'],
  [/\bpage&nbsp;1\b/g, 'the clinical summary'],
]

/** v1's "page 1" pointers, renamed to the section they mean (CUL-2529). */
export function v1SummaryPointers(html: string): string {
  let out = html
  for (const [re, to] of V1_SUMMARY_POINTER_REWRITES) out = out.replace(re, to)
  return out
}

// ── The document ─────────────────────────────────────────────────────────────────

/**
 * Render the immutable snapshot into the one canonical HTML artifact. Pure and
 * deterministic — the ONLY entry point. Emits a complete standalone document (the
 * served/printed report), self-contained (zero third-party subresources).
 */
export function renderReport(input: ReportSnapshot): string {
  // One medication fact per drug, read the same way by every section below (CUL-2440).
  const snap = withRecordOverlaps(input)
  const title = `Owner-reported summary — ${h(snap.signalment.name)} · ${h(
    fmtRange(snap.scope.startDate, snap.scope.endDate),
  )}`
  const page1 = `
<section class="page">
  ${letterhead(snap)}
  ${signalmentBlock(snap)}
  ${safetyBand(snap)}
  ${headline(snap)}
  ${lateLoggedNote(snap)}
  ${weightBlock(snap)}
  ${atAGlance(snap)}
  ${dietTrialSection(snap)}
  ${symptomTrend(snap)}
  ${proteinTimelineSection(snap)}
  ${vomitCharacteristics(snap)}
  ${stoolCharacteristics(snap)}
  ${
    // The whole diet/feeding/meds block is page 1's anchor, not just its closing line: measured
    // on the `completed` fixture, a one-line anchor still opened a sheet holding that line and
    // the footer, which is the thin sheet with one more line on it. The block is bounded (a
    // key-value list), so the white it can leave behind is bounded too.
    // CUL-2770 — the contacts list sits directly above the block whose courses it names. Joined
    // into this expression, not given a line of its own, so a flag-off page is byte-identical.
    vetContactsSection(snap) + sectionTail(dietMeds(snap), footer(snap, 'Clinical summary'))
  }
</section>`

  // Viewport width is pinned to the fixed page width (210mm ≈ 794px), NOT
  // device-width: this is a fixed-layout print document, so a mobile WebView must
  // shrink-to-fit the whole page rather than render it at 1:1 and strand the reader
  // zoomed into the top-left corner (the owner's in-app preview). Print/PDF pagination
  // is driven by the page box, not this meta, so the vet-facing PDF is unaffected.
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=794" />
<meta name="referrer" content="no-referrer" />
<title>${title}</title>
<style>${SHIPPED_STYLE}</style>
</head>
<body>
${v1SummaryPointers(`${page1}
${appendixA(snap)}
${appendixBCD(snap)}
${mealsAppendix(snap)}
${incidentPhotosAppendix(snap)}
${noticedAppendix(snap)}
${appendixF(snap)}`)}
</body>
</html>`
}

// ── Canonical stylesheet (productionized from the v3 + cat mocks) ────────────────
// No colour carries data (§5.8): --ink/--muted/--faint/--hair are grayscale; --brand
// is letterhead furniture only and degrades to dark gray in B&W. Every fill/swatch
// carries print-color-adjust:exact so it survives a default clinic printer.
const STYLE = `
  /* THE TOKENS ARE THE WHOLE PALETTE (CUL-999 item 4). No hex appears below this block —
     guards/../style.test.ts fails the build on one — because the app has enforced
     theme-tokens-only since day one and this stylesheet was the single place it did not:
     eight raw hexes over twenty-eight uses sat beside the tokens, four of them near-white
     tints a reader cannot tell apart and two near-inks nobody chose deliberately.
     --ink2 collapses #25272d and #2a2c31, which were the same intent typed twice.
     Deleted rather than tokenised: --hair2 and --brand-soft had ZERO consumers; --nub
     lost its last two to item 2 below; and the four near-white tints were not tokenised
     at all, because the container pass (CUL-1000 item 3) removes every one of them — a
     token minted for a value nothing may use is a hole, not a rule. */
  :root{
    --ink:#16181d;--ink2:#25272d;--muted:#565961;--faint:#8a8d94;--hair:#e4e5e8;
    --bar:#1a1c22;--fill:#f4f5f7;--surface:#ffffff;--brand:#2e3a4f;--desk:#eceef1;
  }
  *{box-sizing:border-box;}
  html,body{margin:0;padding:0;}
  body{
    background:var(--desk);color:var(--ink);
    font-family:ui-sans-serif,-apple-system,system-ui,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;
    font-size:13.5px;line-height:1.5;-webkit-font-smoothing:antialiased;text-rendering:optimizeLegibility;
    /* CUL-999 item 5. Inherited, so every block of prose on the sheet carries it and no
       single line is left alone at a fold. */
    orphans:3;widows:3;
  }
  /* No font-variant-numeric on the sheet: its tnum glyphs drop out of the PDF text layer (CUL-2385). */
  /* The text layer, part two (CUL-2386, measured 2026-11-02, Chromium page.pdf, pypdf and pdfminer):
     the runner's sans (Inter) swaps punctuation beside a digit for a contextual alternate with no
     ToUnicode entry, so ":" "(" "×" "–" next to a number left the extracted text ("48–72 h" read
     "4872 h"). Off, every one of them extracts; the list marker's UA tnum goes with it. */
  *{font-feature-settings:"calt" 0,"case" 0;}
  ::marker{font-variant-numeric:normal;}
  .serif{font-family:"Newsreader",Georgia,"Iowan Old Style","Palatino Linotype",serif;}

  /* The page's radius and shadow are the IN-APP PREVIEW's, not the sheet's: they draw a
     sheet of paper lying on the desk behind it. The print block below flattens both, so
     the printed document has no radius anywhere — which is why this is the one registered
     exemption to the no-radius rule (CUL-1000 item 2 permits it in exactly these words). */
  .page{
    width:210mm;min-height:297mm;margin:16px auto;padding:15mm 16mm 12mm;
    background:var(--surface);box-shadow:0 1px 3px rgba(20,24,34,.10),0 8px 28px rgba(20,24,34,.10);border-radius:3px;
  }

  /* Letterhead */
  .letter{display:flex;justify-content:space-between;align-items:flex-start;gap:20px;}
  .brand{display:flex;align-items:center;gap:10px;}
  .brand .cmark{width:30px;height:30px;flex:none;-webkit-print-color-adjust:exact;print-color-adjust:exact;}
  .wordmark{font-family:"Newsreader",Georgia,serif;font-weight:600;font-size:27px;letter-spacing:0;color:var(--brand);line-height:1;}
  .brand .kind{font-size:10px;letter-spacing:.12em;text-transform:uppercase;color:var(--faint);font-weight:600;}
  .lh-right{display:flex;align-items:flex-start;gap:16px;}
  .letter .stamp{text-align:right;font-size:11px;line-height:1.55;color:var(--muted);}
  .letter .stamp b{color:var(--ink);font-weight:600;}
  /* Brand QR → getculprit.app. Black-on-white, crisp modules, prints exact. Carries no data (§5.8). */
  .hqrblock{display:flex;flex-direction:column;align-items:center;gap:3px;flex:none;}
  .hqr{display:block;shape-rendering:crispEdges;-webkit-print-color-adjust:exact;print-color-adjust:exact;}
  /* 9px, not 8: the smallest size on the sheet was this caption, and the type scale has no
     8. It is furniture (it names the QR, it carries no clinical datum), which is why it is
     allowed under the 10px informational floor at all — see the registry in the test. */
  .hqrcap{font-size:9px;line-height:1.32;letter-spacing:0;color:var(--faint);text-align:center;white-space:nowrap;}
  .rule-brand{height:2px;background:var(--brand);margin:9px 0 0;border-radius:0;opacity:.9;-webkit-print-color-adjust:exact;print-color-adjust:exact;}

  /* Signalment + range */
  .ident{display:flex;justify-content:space-between;align-items:flex-end;gap:20px;margin-top:14px;}
  .ident .name{font-size:22px;font-weight:700;letter-spacing:0;line-height:1.05;}
  .ident .sig{font-size:12px;color:var(--ink2);margin-top:3px;}
  .ident .wt{font-size:12px;color:var(--muted);margin-top:2px;}
  /* The active problem list, beside the signalment (B-532). Same weight as the rest of the
     identity block — it is history a clinician reads before the numbers, not an alert. */
  .ident .cond{font-size:12px;color:var(--muted);margin-top:3px;}
  /* CUL-1000 item 1: a hairline RULE separating the window from the signalment, in place of
     the tinted, rounded card. The rule does the separating a box was doing; the box was also
     claiming the window is a thing apart from the identity block, which it is not. */
  .rangebox{flex:0 0 auto;text-align:right;border-left:1px solid var(--hair);padding:0 0 0 16px;min-width:190px;}
  .rangebox .win{font-size:13.5px;font-weight:700;letter-spacing:0;}
  .rangebox .days{font-size:11px;color:var(--muted);margin-top:1px;}
  .rangebox .basis{display:inline-block;margin-top:6px;font-size:10px;letter-spacing:.05em;text-transform:uppercase;color:var(--muted);border:1px solid var(--hair);border-radius:0;padding:2px 7px;}
  .cherry{margin-top:9px;border-left:3px solid var(--ink);padding:0 0 0 11px;font-size:11px;}

  /* Safety band — leads the page. Mono-prominent: heavy border + weight, never colour.
     THE ONLY BOX ON THE SHEET (CUL-1000 item 1). Everything else that was boxed is now
     ruled, which is what makes this one read as loud: its prominence is now carried by
     being the exception rather than by being the heaviest of nine containers. */
  .safetyband{border:2px solid var(--ink);border-radius:0;padding:10px 14px 6px;margin-top:14px;}
  .safetyband > .h{font-size:10px;font-weight:800;letter-spacing:.05em;text-transform:uppercase;color:var(--ink);display:flex;align-items:center;gap:8px;padding-bottom:7px;border-bottom:1.5px solid var(--ink);}
  .safetyband > .h svg{width:16px;height:16px;flex:0 0 auto;}
  .safetyband > .h .sub{margin-left:auto;font-weight:500;letter-spacing:0;text-transform:none;font-size:10px;color:var(--muted);}
  .safetyband .flag{padding:8px 0;font-size:12px;line-height:1.5;}
  .safetyband .flag + .flag{border-top:1px solid var(--hair);}
  .safetyband .flag .tag{display:inline-block;font-size:9px;font-weight:800;letter-spacing:.05em;text-transform:uppercase;color:var(--ink);border:1.5px solid var(--ink);border-radius:0;padding:1px 6px;margin-right:4px;vertical-align:2px;}
  .safetyband .flag b{font-weight:700;}

  .headline{margin-top:14px;font-size:13.5px;line-height:1.45;border-left:3px solid var(--ink);padding:2px 0 2px 12px;}
  .limit.checked{margin-top:14px;}
  .latelog{margin-top:6px;font-size:12px;line-height:1.5;border-left:3px solid var(--ink);padding:2px 0 2px 12px;}
  .headline b{font-weight:700;}

  /* Weight strip — ruled above and below (CUL-1000 item 1), not boxed and tinted. */
  .weight{display:flex;align-items:center;gap:14px;margin-top:12px;border-top:1px solid var(--hair);border-bottom:1px solid var(--hair);padding:9px 0;}
  .weight .spark{flex:0 0 auto;}
  .weight .wt-read{font-size:12px;line-height:1.45;}
  .weight .wt-read .v{font-weight:700;font-size:15px;}
  .weight .wt-read .l{color:var(--muted);}
  svg .spk{fill:none;stroke:var(--ink);stroke-width:2;stroke-linejoin:round;stroke-linecap:round;}
  svg .spkdot{fill:var(--ink);}

  /* Sections — the clinical summary gets vertical breathing room (PM #4: don't crowd the summary;
     appendices stay dense). Print keeps the same rhythm; page 1/2 have the room to spare. */
  .sec{margin-top:19px;}
  .sec > h2{font-size:10px;font-weight:700;letter-spacing:.05em;text-transform:uppercase;color:var(--muted);margin:0 0 11px;padding-bottom:6px;border-bottom:1px solid var(--hair);display:flex;justify-content:space-between;align-items:baseline;gap:12px;}
  /* --muted, not --faint (CUL-999 item 1). This aside carries the sentence that tells a
     reader what the section's numbers are NOT — "the record, not a result", "except
     coverage & off-diet, which are not window counts". A caveat set below the legibility
     floor is a caveat the page can claim it made and the reader never received. */
  .sec > h2 .aside{font-weight:500;letter-spacing:0;text-transform:none;font-size:10px;color:var(--muted);}
  .note{font-size:11px;color:var(--muted);margin:6px 0 0;max-width:140mm;}
  .note b{color:var(--ink);}
  .ref{font-size:11px;color:var(--muted);font-style:italic;margin:6px 0 0;max-width:140mm;}
  .empty{font-size:12px;color:var(--muted);border-top:1px solid var(--hair);border-bottom:1px solid var(--hair);padding:11px 0;}

  /* Stat tiles — ONE RULED ROW (CUL-1000 item 5), not four cards. The row's own hairlines
     above and below hold it together and a hairline between cells does the separating the
     borders used to; the gap is now zero, because a gap between borderless cells is the
     thing that stops four numbers reading as one row. */
  .tiles{display:grid;grid-template-columns:repeat(4,1fr);gap:0;border-top:1px solid var(--hair);border-bottom:1px solid var(--hair);}
  .tile{padding:11px 13px;}
  .tile + .tile{border-left:1px solid var(--hair);}
  .tile .v{font-size:22px;font-weight:600;letter-spacing:0;line-height:1.05;}
  .tile .v small{font-size:12px;color:var(--muted);font-weight:600;}
  .tile .l{font-size:11px;color:var(--muted);margin-top:4px;line-height:1.35;}

  /* Noticed — the owner's daily looks (CUL-875 / N-6). ONE HUE, THIN MARKS, DIRECT
     LABELS, NO COLOUR ON A DAY (§5 rule 8): every mark here is --ink / --muted /
     --faint, so the strip and the bars read identically in a B&W photocopy, which is
     what most of these documents become. Nothing below encodes a datum in colour. */
  .noticed-line{margin-top:14px;border-top:1px solid var(--hair);padding-top:11px;}
  .noticed-h{font-size:10px;font-weight:800;letter-spacing:.05em;text-transform:uppercase;color:var(--muted);}
  .noticed-counts{font-size:12px;line-height:1.55;margin-top:4px;}
  .noticed-note{font-size:11px;line-height:1.5;color:var(--muted);margin-top:4px;max-width:140mm;}
  .noticed-graph{margin-top:11px;display:grid;grid-template-columns:1fr 1fr;gap:16px;align-items:start;}
  /* Below the bars' floor there is one column, so the strip gets the full width instead
     of 28 cells in half a page beside an empty white half. */
  .noticed-graph-1{grid-template-columns:1fr;}
  .nb-title{font-size:11px;font-weight:700;color:var(--ink);margin-bottom:6px;}
  .nb-title .aside{font-weight:500;color:var(--muted);letter-spacing:0;text-transform:none;font-size:10px;}
  .nb-row{display:flex;align-items:center;gap:8px;margin-bottom:5px;}
  .nb-lab{flex:0 0 116px;font-size:11px;line-height:1.25;}
  /* --muted (CUL-999 item 1): this is the DATE a word was first marked, and C-37 makes it
     the load-bearing half of a sentence that mixes two spans. A date that qualifies a count
     cannot be fainter than the count it qualifies. */
  .nb-first{display:block;font-size:10px;color:var(--muted);}
  .nb-track{flex:1 1 auto;height:9px;background:var(--fill);border:1px solid var(--hair);border-radius:0;overflow:hidden;-webkit-print-color-adjust:exact;print-color-adjust:exact;}
  .nb-fill{height:100%;background:var(--bar);-webkit-print-color-adjust:exact;print-color-adjust:exact;}
  .nb-val{flex:0 0 auto;font-size:10px;color:var(--muted);white-space:nowrap;}
  /* The record contradicting the owner's claim. Body weight and primary ink, with a rule
     on the left in the headline's register: it is the most actionable sentence the block
     can produce and it rendered as 11px muted grey once. */
  .noticed-conflict{margin-top:6px;border-left:3px solid var(--ink);padding:2px 0 2px 10px;font-size:12px;line-height:1.5;}
  /* Why a per-word breakdown is not drawn. A withheld figure says so; a blank half-row
     is indistinguishable from a clipped page. */
  .nb-held{font-size:11px;line-height:1.5;color:var(--muted);}
  /* The strip. Each cell is a fixed column so 28 days sit on one row at page width; the
     vomit mark rides ABOVE the day's own glyph rather than replacing it, so a vomit mark
     never hides whether the day was answered.
     (No glyph characters in THIS comment: the stylesheet is interpolated into the
     document, so a CSS comment is shipped bytes — the R2-6 test, which forbids a triangle
     anywhere on a chartless report, catches exactly that and caught it here. And no
     backticks either: this comment lives inside a template literal.) */
  .ns-row{display:flex;gap:2px;align-items:flex-end;}
  .ns-cell{flex:1 1 0;min-width:0;text-align:center;line-height:1;}
  /* Sized to the day glyph, not smaller. It was 7px — the smallest mark on the page was
     the only one standing for a hard clinical event, and it is the one a reader most wants
     to cross-reference against the circles; it would not have survived the photocopy this
     document is designed for (the cold read). */
  .ns-v{display:block;font-size:10px;height:11px;color:var(--ink);}
  .ns-vn{visibility:hidden;}
  .ns-o{font-size:10px;color:var(--muted);}
  .ns-f{font-size:10px;color:var(--ink);}
  /* --muted, not --nub. The mark that means NO OBSERVATION WAS RECORDED was the palest
     thing on the page at 1.66:1 against white — on a thin record half the strip is this
     glyph, and it photocopies to blank paper, which is also what a clipped render looks
     like. This document is designed for the photocopy it becomes (the vomit mark was
     sized up for the same reason). */
  .ns-n{font-size:12px;color:var(--muted);}
  /* Keep each legend key whole: the triangle was orphaning onto its own line above the
     words it labels. */
  .ns-key{white-space:nowrap;margin-right:10px;}
  .ns-vi{display:inline;height:auto;font-size:10px;}
  .ns-legend{font-size:10px;color:var(--muted);margin-top:6px;line-height:1.5;}
  .ns-words{font-size:11px;color:var(--ink);margin-top:5px;line-height:1.45;}
  .ns-cap{font-size:11px;color:var(--muted);margin-top:3px;line-height:1.45;}
  /* The Noticed appendix. A day heading spans the table so two entries under one day can
     never be read as two rows a vet counts as two episodes. The BOLD does that work; the
     tint behind it went with the zebra (CUL-1000 item 6) for the same reason — a light
     grey band is noise at 200 dpi, and it was the only thing separating this heading from
     a data row that also spans. */
  .ng-day td{font-weight:700;}
  .ng-hour{white-space:nowrap;width:58px;color:var(--muted);}
  .ng-vom{font-weight:500;font-size:10px;color:var(--muted);margin-left:8px;}
  .ng-abs{color:var(--muted);}
  .ng-note{margin-top:3px;font-size:11px;line-height:1.5;color:var(--ink);max-width:140mm;}
  /* --muted (CUL-999 item 1): this marks that the owner's own words were CUT. A disclosure
     of loss, set below the legibility floor, is the loss happening twice. */
  .ng-trunc{color:var(--muted);font-size:10px;}

  /* Trend charts (the hero) — ruled apart, not boxed (CUL-1000 item 1). The chart's own
     axis and bars are its frame; a border around a chart is a second frame. */
  .trend{padding:0;}
  .trend + .trend{margin-top:10px;border-top:1px solid var(--hair);padding-top:10px;}
  .trend .top{display:flex;justify-content:space-between;align-items:flex-start;gap:16px;}
  .trend .who{font-size:13.5px;font-weight:700;}
  /* --muted (CUL-999 item 1): the window this chart covers. Every bar in the chart is
     meaningless without it. */
  .trend .who .win{font-weight:500;color:var(--muted);font-size:11px;margin-left:2px;}
  .trend .big{text-align:right;line-height:1.1;}
  .trend .big .n{font-size:22px;font-weight:600;letter-spacing:0;}
  .trend .big .n small{font-size:12px;color:var(--muted);font-weight:600;}
  .trend .big .delta{font-size:11px;color:var(--muted);margin-top:1px;}
  .trend .big .delta b{color:var(--ink);font-weight:700;}
  .trend svg{display:block;width:100%;height:auto;margin-top:4px;}
  .trend svg.key{display:inline-block;width:16px;height:10px;margin:0 3px 0 0;vertical-align:-1px;}
  .trend .subnote{font-size:11px;color:var(--muted);margin:2px 0 6px;}
  svg .grid{stroke:var(--hair);stroke-width:1;}
  svg .axis{stroke:var(--ink);stroke-width:1.25;}
  svg .bar{fill:var(--bar);}
  /* BOTH no-count marks now read (CUL-999 item 2, extended). .nolog was the issue's target
     at 1.66:1; .nub is its twin and sat at the same value, so recolouring only one would
     have left the mark meaning "we have no data" DARKER than the mark meaning "we measured
     a zero" — the emphasis inverted, and inverted in the direction that reassures. Both are
     --muted now and the distinction is carried where §5 rule 8 requires it: solid versus
     hollow-and-dashed, a shape, which survives the photocopy and the colour-blind reader
     alike. --nub had no other consumer and is gone. */
  svg .nub{fill:var(--muted);}
  /* An unobserved week (B-532): HOLLOW, so it reads as "no data" and can never be mistaken for
     the solid nub that means a measured zero. Shape + fill, never colour — §5.8 requires this
     page to survive a black-and-white print, which is how most vets will read it. */
  svg .nolog{fill:none;stroke:var(--muted);stroke-width:1;stroke-dasharray:2 2;}
  svg .mark{stroke:var(--ink);stroke-width:1;stroke-dasharray:3 3;}
  /* An intervention STOP (R-14): a LONG-dashed rule with a heavy flat head. Two independent
     non-colour channels, because §5.8's bar is a photocopy and a dash pattern is the first thing
     a photocopy loses — the head still reads when the rhythm has merged, which is why the head
     and not the rhythm is the primary discriminator (the first cut used a fine dotted rule and
     a 1-bit fax simulation lost it entirely while the start's dashes survived). A flat cap,
     never a triangle: R2-6's ▲ was read as a data spike on the chart. */
  svg .markend{stroke:var(--ink);stroke-width:1;stroke-dasharray:6 3;}
  svg .markcap{stroke:var(--ink);stroke-width:2.25;}
  /* Paper-on-ink where a rule crosses a bar. The bar fill is near-black, so a dark rule drawn
     over a column is invisible and one drawn under it is painted out; inverting is the only way
     the mark survives a tall week, which is exactly the week an intervention starts in. Not
     colour (§5.8): white against black is the highest-contrast pair a photocopy has. */
  svg .mark.on, svg .markend.on, svg .markcap.on{stroke:var(--surface);}
  /* R-17/R-18's type pass from main — both axis labels at 10px --muted. Kept as main set them;
     R-14 only ever added the marker rules above. */
  svg text.yl{font-size:10px;fill:var(--muted);}
  svg text.xl{font-size:10px;fill:var(--muted);}
  /* A white halo under the count labels (CUL-993 A.3): the dashed intervention marker runs the
     full plot height through the column its start falls in, and a tall bar's count sits in
     that column, so the number printed with dashes through it. paint-order draws the stroke
     beneath the glyphs; white on white paper, so it survives a B&W print unchanged. */
  svg text.cap{font-size:11px;fill:var(--muted);paint-order:stroke;stroke:var(--surface);stroke-width:3px;stroke-linejoin:round;}
  svg text.z{font-size:11px;fill:var(--muted);paint-order:stroke;stroke:var(--surface);stroke-width:3px;stroke-linejoin:round;}
  svg text.ann{font-size:10px;fill:var(--ink);font-weight:600;}

  /* Reading-the-trend callout — the GP-0 confound guard. A rule-bounded paragraph, not a
     tinted panel (CUL-1000 item 3): the 3px left ink rule is its whole signature now. */
  .callout{margin-top:11px;border-left:3px solid var(--ink);border-radius:0;padding:0 0 0 13px;font-size:12px;line-height:1.5;max-width:140mm;}
  .callout .k{font-weight:700;text-transform:uppercase;letter-spacing:.05em;font-size:10px;color:var(--muted);display:block;margin-bottom:2px;}

  /* Phenotype strips */
  .aitag{font-weight:500;letter-spacing:0;text-transform:none;font-size:10px;color:var(--muted);border:1px solid var(--hair);border-radius:0;padding:1px 7px;white-space:nowrap;}
  .pheno{display:grid;grid-template-columns:1.35fr 1fr;gap:16px;align-items:start;}
  .barmix{display:flex;height:26px;border-radius:0;overflow:hidden;background:var(--surface);border:1px solid var(--hair);}
  .barmix .seg{position:relative;display:flex;align-items:center;justify-content:center;color:var(--surface);font-size:11px;font-weight:600;border-right:1px solid var(--surface);-webkit-print-color-adjust:exact;print-color-adjust:exact;min-width:18px;}
  .barmix .seg:last-child{border-right:0;}
  .mixkey{margin-top:8px;font-size:11px;color:var(--muted);line-height:1.7;}
  .mixkey .sw{display:inline-block;width:9px;height:9px;border-radius:0;margin-right:5px;vertical-align:middle;-webkit-print-color-adjust:exact;print-color-adjust:exact;}
  /* The limitation note keeps its left rule and loses its box and tint (CUL-1000 item 3).
     The rule stays --faint deliberately: this block is DE-WEIGHTED against the findings it
     qualifies, and a 3px rule is a non-text mark, where --faint clears the 3:1 target its
     own text never could. The text inside is --muted and always was. */
  .limit{border-left:3px solid var(--faint);padding:0 0 0 12px;font-size:11px;line-height:1.5;color:var(--muted);max-width:140mm;}
  .limit b{color:var(--ink);}
  .limit .h{display:block;font-weight:700;text-transform:uppercase;letter-spacing:.05em;font-size:10px;color:var(--muted);margin-bottom:3px;}
  /* Present findings — blood or foreign material SEEN. Present-only escalation, adjacent to
     the band, so it loses the four-sided border and keeps the emphasis (CUL-1000 item 4).
     3px, and the call was made on a render, because item 4 asks whether 2px is enough and
     NO FIXTURE DRAWS THIS BLOCK (all five carry the absent case, the de-weighted .limit
     below) — so it was drawn against the shipped sheet beside the two blocks it competes
     with. At 2px it reads LIGHTER than the confound callout sitting above it, which is the
     wrong direction for the only block on the sheet whose contents are an escalation rather
     than a caveat. At 3px the two rules match, and the separation is then carried where the
     issue says it should be: the header. .present .h is --ink at 800; .callout .k is --muted
     at 700; .limit .h is --muted over a --faint rule. Read down the three and the hierarchy
     is escalation, caveat, limitation — which is the order they should be read in. */
  .present{border-left:3px solid var(--ink);padding:0 0 0 12px;font-size:11px;line-height:1.5;}
  .present .h{display:block;font-weight:800;text-transform:uppercase;letter-spacing:.05em;font-size:10px;color:var(--ink);margin-bottom:3px;}
  .present b{color:var(--ink);}

  /* Diet / meds key-value */
  .cols2{display:grid;grid-template-columns:1fr 1fr;gap:16px;}
  .kv{display:flex;gap:8px;margin:4px 0;font-size:12px;}
  .kv .k{flex:0 0 auto;font-weight:600;color:var(--ink2);}
  /* Single aligned column for the diet/feeding/meds list — values align off a fixed label gutter. */
  .kvcol .kv{margin:6px 0;}
  .kvcol .kv .k{flex:0 0 132px;}

  /* Appendix */
  .appx-title{font-size:13.5px;font-weight:700;margin:0 0 2px;}
  .appx-title.serif{font-family:"Newsreader",Georgia,serif;font-weight:600;font-size:15px;}
  /* CUL-999 item 6 — the preamble is prose and was running the full 188mm measure, MEASURED
     at 129 characters a line, which is what the issue estimated at "about 130".
     140mm, not the issue's 120mm, and the difference is not a liberty: the issue asked for
     "~120 mm (about 95 characters)", and those two figures stopped agreeing the moment item
     3 moved prose from 11.5px to 11px. Measured in the browser at the shipped size, 120mm is
     82 characters and 140mm is 96 — so 140mm is the figure that delivers what was asked for.
     The character count is the goal; the millimetre was the estimate of it.
     Tables, charts and the tile row are data and keep the full width. */
  .appx-sub{font-size:11px;color:var(--muted);margin:0 0 11px;line-height:1.5;max-width:140mm;}
  table{width:100%;border-collapse:collapse;font-size:11px;margin-top:4px;}
  caption{caption-side:top;text-align:left;font-size:11px;color:var(--muted);margin-bottom:5px;}
  th,td{text-align:left;padding:5px 8px;border-bottom:1px solid var(--hair);vertical-align:top;}
  thead th{border-bottom:1.5px solid var(--ink);font-weight:700;font-size:10px;letter-spacing:.05em;text-transform:uppercase;color:var(--muted);}
  /* No zebra (CUL-1000 item 6). The row hairline already separates rows, and a tint this
     light is noise on the 200 dpi grayscale scan these documents become — the vet tech read
     banded rows as an artefact of the fax, not as structure. */
  td.r,th.r{text-align:right;}
  td.c,th.c{text-align:center;}
  /* The omitted cell keeps its italic and its centring, which is what carried the meaning;
     the tint behind it went with the zebra, and the colour came up off the floor (CUL-999
     item 1) because "omitted" is a disclosure. */
  td.omit{text-align:center;font-size:11px;font-style:italic;color:var(--muted);}
  .conf{font-size:10px;letter-spacing:.05em;text-transform:uppercase;color:var(--muted);border:1px solid var(--hair);border-radius:0;padding:0 4px;white-space:nowrap;}
  .fields{display:block;color:var(--muted);font-size:10px;margin-top:2px;}
  .fields b{color:var(--ink2);font-weight:600;}
  .legend{font-size:11px;margin-bottom:0;}
  /* The legend's last entry sits in the tail container (sectionTail) as a second list; with the
     lists' own margins zeroed the gap between entries stays the dd's 6px, exactly as one list. */
  .tail > .legend{margin-top:0;}
  .legend dt{font-weight:700;float:left;clear:left;width:120px;color:var(--ink2);}
  .legend dd{margin:0 0 6px 132px;color:var(--ink2);max-width:140mm;}

  /* Footer letterhead */
  .foot{margin-top:20px;border-top:1px solid var(--hair);padding-top:9px;display:flex;justify-content:space-between;align-items:center;gap:14px;font-size:10px;color:var(--muted);}
  .foot .fbrand{display:flex;align-items:center;gap:9px;}
  .foot .fbrand .fw{line-height:1.35;}
  .foot .fbrand .fw .w{font-family:"Newsreader",Georgia,serif;font-weight:600;font-size:13.5px;color:var(--brand);}
  .foot .fbrand .fw .scan{color:var(--muted);}
  /* --muted (CUL-999 item 1). This is the FILING KEY — the range and the section name a
     reader uses to put a loose sheet back with the right patient. It was the palest text on
     the page, on the one line that survives being photocopied out of context. */
  .foot .pg{text-align:right;color:var(--muted);}

  /* Round-2 (B-221) additions */
  .orient{margin-top:7px;font-size:10px;color:var(--muted);letter-spacing:0;}
  .aibadge{display:inline-block;font-size:10px;font-weight:700;letter-spacing:.05em;text-transform:uppercase;color:var(--muted);border:1px solid var(--hair);border-radius:0;padding:1px 5px;white-space:nowrap;vertical-align:baseline;}
  .tile .v .arw{color:var(--faint);font-weight:400;}
  /* --muted (CUL-999 item 1). This is the line that corrects the most misread number on the
     sheet: the tile that reads "3 to 20" is a logging artefact, and this sentence is the
     only thing that says so. The cold read described it as "nine-point grey under it". */
  .trend .big .delta-caveat{font-size:10px;color:var(--muted);margin-top:1px;font-style:italic;}
  /* Above the charts it introduces, in --muted rather than --faint (CUL-982 item 4: the cold
     read nearly missed it in the lightest grey on the page). */
  .chartlegend{font-size:11px;color:var(--muted);margin:0 0 9px;padding-left:2px;}
  /* Protein-over-time legend (#9) — swatch (hue + texture) · protein · count, wrapping. */
  .ptlegend{margin-top:9px;font-size:10px;color:var(--muted);line-height:1.9;}
  .ptleg{display:inline-block;margin-right:13px;white-space:nowrap;}
  .ptleg svg{display:inline-block;width:12px;height:12px;vertical-align:-2px;margin-right:4px;-webkit-print-color-adjust:exact;print-color-adjust:exact;}
  .ptlegend .num{color:var(--ink2);font-weight:600;}
  /* Appendix B "Proteins in the diet" — one row per food, food name left, set right.
     Two columns so a vet scanning for protein overlap reads down a single aligned
     edge instead of hunting the set inside prose (§9 condition 2). */
  .ptrow{display:flex;gap:10px;align-items:baseline;padding:1px 0;}
  .ptrow .ptfood{flex:0 0 46%;}
  .ptrow .ptset{flex:1 1 auto;}
  .chartlegend b{color:var(--ink);font-weight:600;}
  .note.lead{margin:0 0 9px;}
  /* --muted (CUL-999 item 1): "no protein recorded", "ingredient list not captured",
     "nothing else on the label". Every one of these is a statement about what the record
     does NOT contain, which is precisely the class a reader must not skim past. */
  .rnote{color:var(--muted);font-style:italic;}
  .divider{margin:0 0 16px;border-left:3px solid var(--ink);padding:0 0 0 13px;font-size:11px;line-height:1.5;color:var(--muted);max-width:140mm;}
  .divider .k{display:block;font-weight:700;text-transform:uppercase;letter-spacing:.05em;font-size:10px;color:var(--ink);margin-bottom:2px;}
  svg .mtick{stroke:var(--faint);stroke-width:1;}

  /* Incident-photos appendix (PR 7). The chrome is grayscale (§5.8); the photos are the
     source datum, not a colour-coded encoding, so they carry no §5.8 concern. Ruled off
     rather than carded (CUL-1000 item 1); the photo's own letterbox ground stays, because
     it is what gives a pale image an edge on a white sheet. */
  .phgrid{display:grid;grid-template-columns:repeat(2,1fr);gap:13px;margin-top:6px;}
  /* The grid's last row lives in the tail container (sectionTail); when a grid precedes it the
     gap between the two is the grid's own row gap, so the split is invisible. */
  .phgrid + .tail > .phgrid-tail{margin-top:13px;}
  .phcard{margin:0;border-top:1px solid var(--hair);border-radius:0;overflow:hidden;padding-top:8px;}
  .phimg{display:block;width:100%;height:auto;max-height:340px;object-fit:contain;background:var(--fill);-webkit-print-color-adjust:exact;print-color-adjust:exact;}
  .phimg-missing{display:flex;align-items:center;justify-content:center;min-height:120px;font-size:11px;color:var(--muted);font-style:italic;border-bottom:1px solid var(--hair);}
  .phcap{padding:8px 0 10px;font-size:11px;line-height:1.45;}
  .phhead{display:flex;align-items:center;gap:8px;flex-wrap:wrap;}
  .phhead .phdate{font-weight:700;}
  .phhead .phtype{color:var(--muted);}
  .phtag{display:inline-block;font-size:9px;font-weight:800;letter-spacing:.05em;text-transform:uppercase;color:var(--ink);border:1px solid var(--ink);border-radius:0;padding:1px 6px;}
  .phread{color:var(--muted);font-size:10px;margin-top:4px;}
  .phread b{color:var(--ink2);font-weight:600;}
  .phnote{margin-top:4px;color:var(--ink2);}

  /* Safety-band photo lead — a small thumbnail row inside the flag, on page 1. The 1.5px ink
     frame is the BAND's register, not a card: these sit inside the one box on the sheet. */
  .sbthumbs{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-top:7px;}
  .sbthumb{width:66px;height:66px;object-fit:cover;border:1.5px solid var(--ink);border-radius:0;-webkit-print-color-adjust:exact;print-color-adjust:exact;}
  .sbthumbnote{font-size:10px;color:var(--muted);font-style:italic;}

  @media print{
    body{background:var(--surface);font-size:10.4pt;}
    .no-print{display:none !important;}
    .page{width:auto;min-height:0;margin:0;padding:0;box-shadow:none;border-radius:0;}
    .page + .page{page-break-before:always;}
    thead{display:table-header-group;}
    /* Only ATOMIC units resist breaking — never a whole .sec (that fragments the page). */
    /* CUL-875 — the Noticed block joins this list. Measured at A4 it occupied y 853–1047
       against a sheet boundary at 1039, so the strip's caption was pushed alone onto
       sheet 2, detached from the row of glyphs it qualifies; a second condition or a
       second safety flag brought the LEGEND within 6px of the same fold. A 28-cell glyph
       row on one sheet with its key on the next is unreadable, and it survived only by
       luck. (The cold re-read, which rendered to A4 rather than estimating.) */
    tr,.kv,.trend,.tile,.callout,.weight,.safetyband,.present,.divider,.phcard,.noticed-line,.noticed-graph,.noticed-conflict,.nb,.ns{page-break-inside:avoid;}
    /* CUL-999 item 5 — a heading never sits alone at the foot of a sheet. Same class as
       R-11's orphaned footer: a title whose content is on the next sheet is a title the
       reader has to hold in their head across a page turn, and the appendix titles are
       exactly the labels a vet uses to navigate back to a figure. */
    .sec > h2,.appx-title,caption,.trend .top{page-break-after:avoid;break-after:avoid;}
    /* CUL-993 A.1 — a section's tail (its last block + its footer, see sectionTail) is one
       unbreakable unit, so the running footer can never open a sheet alone. The break-before
       on .foot is the belt: Blink honours it, WebKit (the device PDF) does not, which is why
       the container exists. */
    .tail{page-break-inside:avoid;break-inside:avoid;}
    .foot{page-break-before:avoid;break-before:avoid;}
    .rule-brand,.wordmark,.foot .fbrand .fw .w,.hqr,.cmark{-webkit-print-color-adjust:exact;print-color-adjust:exact;}
  }
  /* THE DEVICE WINS (CUL-993 A.2, corrects CUL-855's premise). The PDF the app produces comes
     from expo-print (lib/pdf.ts → Print.printToFileAsync({ html }) with no size), which sets
     the page box itself — 612 × 792 pt, US Letter, its documented default — and never reads
     this declaration (ExpoPrintToFile.swift builds the paperRect from its options). So this
     rule governs only a browser print of the served HTML, and it is declared to match the
     device rather than contradict it: one paper, both paths. The 11 mm margin is the
     browser's; the device applies its own. */
  @page{size:letter portrait;margin:11mm;}
`

/**
 * The stylesheet as SHIPPED — STYLE with its comments removed (CUL-993 / CUL-982 item 2).
 * STYLE is interpolated into every document, so its comments were shipped bytes, and they
 * carried exactly the internal identifiers (§5.8, B-532, CUL-875, B-221) that the no-internal-
 * identifier guard forbids anywhere in the rendered HTML. The rules are byte-identical; only
 * the commentary stays in this file, where it belongs. A CSS comment never nests, so the
 * non-greedy match is the whole grammar.
 *
 * EXPORTED for `style.test.ts` (CUL-999 / CUL-1000), which is the whole reason this is not
 * a private const. The guards there measure contrast, the type scale, the hex rule and the
 * container rules, and they measure them on THIS value rather than on `STYLE` deliberately:
 * a hex or a font-size inside a CSS comment is not a shipped declaration, and a guard that
 * counted one would fail on prose and pass on a real violation hidden behind it. What the
 * vet's printer receives is this string; what the guards read is this string. The link
 * between it and the rendered document — that `renderReport` still interpolates exactly
 * this — is asserted in `render.test.ts`, where the snapshot builders live.
 */
export const SHIPPED_STYLE = STYLE.replace(/\/\*[\s\S]*?\*\//g, '')
