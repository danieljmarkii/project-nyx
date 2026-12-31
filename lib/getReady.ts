import { raises } from './signalEntry';
import { visibleFindings } from './signalVisible';
import type { LatestFindings } from './trialWarningMemory';
import { damagedTrialWent, trialNumbersOf } from './trialNumbers';
import { countedAnotherTrial, signalTrialWindowFor, type SignalTrialAnchor } from './signalTrialAnchor';
import { signalTitle } from './signalTitle';
import { isStoodDown, WARNING_URGENCY, warningKind, warningUrgency } from './signalCopy';
import { FLOOR_ASK } from './incidentAskWords';
import { foldLabel } from './sameDecline';
import { careContextLinesOf } from './careContext';
import {
  splitPastCourses,
  pastMedTileValue,
  pastMedEndDetail,
  resolveCourseName,
} from './rundown';
// The C-19-correct date formatter (year-stamped outside this year), and the
// companion's own — Get ready is a companion surface.
import { formatVisitDate } from './vetVisits';
import { toLocalDayKey } from './utils';
import type { CachedFinding, IntakeDeclineFinding, IntakeDeclineTrigger, SignalFinding } from './signal';
import type { Rundown, RundownTile } from './rundown';
import type { TrialCardInput, TrialStripModel } from './dietTrialCard';
import type { MedicationCourse } from './medicationHistory';
import type { MedItemName } from './rundown';
import type { TrialScreenModel } from './trialScreenModel';
import { TRIAL_RESPONSE_COUNTS_DEFAULTS, type TrialResponseCounts } from './trialResponseCounts';
import { buildTrialRecheck, withoutUndatedSymptoms, type TrialRecheck } from './trialRecheck';
import type { TrialFactsState } from '../hooks/useTrialFacts';

// "Worth raising" — the Get-ready block (CUL-903 VV-5; spec §4.1 B1, §7 AC 5, mock B1).
//
// ── THE ONE RULE THIS MODULE EXISTS TO KEEP ──────────────────────────────────────
// DETERMINISTIC, ONE SOURCE PER ROW, QUOTED NEVER RE-DERIVED (G6).
//
// Every row here is a sentence the app ALREADY states somewhere else, reproduced. No
// row counts anything, and no row opens a window of its own — because a second count
// over the same population with a different window is how CUL-746 shipped: the vet
// report scored a pet's PRESCRIBED trial diet as an off-diet breach, and it did so
// without any module being individually wrong. This page is read aloud to a
// clinician, so a number invented here is a number the owner will say in the room.
//
// Concretely, the four sources and what each contributes:
//   • the Signal   → `CachedFinding.text`, the server-composed phrased sentence, the
//                    exact string `InsightCard` renders on Home. Never re-phrased. Its
//                    detail is EN-10's lines, the strings the finding's screen draws.
//   • the trial    → `TrialStripModel.header` / `.line`, the exact strings the Home
//                    trial strip renders.
//   • a course     → `pastMedTileValue` / `pastMedEndDetail`, the exact strings the
//                    rundown's own past-medications row renders, over the course
//                    derivation that build already ran (`Rundown.facts`).
//   • the weight   → the rundown's own weight tile, plus a DATE from the record.
//
// ── WHY SAFETY SITS ABOVE THE CAP ────────────────────────────────────────────────
// Jordan's cap is four. Principle 3 says safety insights "always lead and are never
// dropped to honor a layout cap", and the Signal's findings are unbounded server-side
// — nothing caps them at three. So the cap governs the OPTIONAL rows and every safety
// finding renders above it. A list that silently dropped the fourth safety finding to
// make room for a weight date would be the exact trade Principle 3 forbids.
//
// ── WHY THE TRIAL OUTRANKS A NON-SAFETY SIGNAL ROW ───────────────────────────────
// Below the safety rows the order is the trial, the course, the weight, and only then
// the remaining Signal findings. That is not the issue's listed order, and the reason
// is the case this feature exists for: a wedge owner at a RECHECK for the diet trial,
// whose Signal happens to carry four benign findings, would otherwise open Get ready
// and find four symptom sentences and no mention of the trial — at the appointment
// the trial is the subject of. The Signal's own findings are on Home in full and its
// symptom counts are in the rundown block directly below this one; the trial, the
// unterminated course and the weight gap appear nowhere else on this page.
//
// ── WHAT IS ABSENT, AND WHAT IS NOT SAID ─────────────────────────────────────────
// A quiet record renders NO SECTION (mock B1b), never a row saying "nothing to
// raise". Absence is a coverage fact, never wellness — the rundown's own "None logged
// in 30 days" is the only sentence about it, and it already carries its denominator.
//
// A read that FAILED is not a quiet record (C-12). `findings: null` means the Signal
// cache could not be reached; the section still renders, with the gap named, because
// an owner who cannot tell "nothing standing" from "we could not look" will read the
// first and walk into the room reassured.

/** Which of the record's own voices a row is quoting. */
export type WorthRaisingSource = 'signal' | 'intake' | 'trial' | 'course' | 'weight';

export interface WorthRaisingRow {
  /** Stable within one build — the list is re-derived at render, never stored. */
  id: string;
  /** The quoted sentence. */
  text: string;
  /** A second quoted line: the trial's coverage line, the course's end register. */
  detail: string | null;
  source: WorthRaisingSource;
  /** 'from the Signal' — named on every row, so the owner can say where it came from. */
  sourceLabel: string;
  /** True for a Signal finding whose own priority class is safety. Never capped away. */
  isSafety: boolean;
  /**
   * The trial row grown into the vet's recheck questions (TS-8), on the trial row only.
   * Absent on every other row, and where `trialScreen` is null (the strip's header + line).
   */
  recheck?: TrialRecheck;
  /**
   * The row is the last build's, kept because the read behind it did not answer this time
   * (CUL-2952; `lib/worthRaisingCarry.ts`). Its `sourceLabel` says so. A build sets it only
   * on a row whose warning is held from an earlier read (CUL-3554).
   */
  fromBefore?: boolean;
  /**
   * The cached finding a Signal row quotes, so a row CARRIED past a read that did not answer
   * can still be re-timed on the clock (CUL-2954; `lib/worthRaisingCarry.ts`): an intake
   * card's softer ask becomes the floor at 24 hours whether or not the Signal answered.
   * Absent on every other row. Never drawn.
   */
  finding?: SignalFinding;
  /**
   * CUL-2965 (adversarial pass 1, B1): a device intake row's sentence WITH the floor's ask, for
   * a pet that is not a dog. Used only when the row is CARRIED past a device read that did not
   * answer (`lib/worthRaisingCarry.ts`): then nobody can say the cat ate well since, and an
   * unchecked floor counts as met. Absent for a dog and for a Signal row.
   */
  floorIfUnread?: string;
  /**
   * CUL-3506: a device row's own ask and trigger rank, so the row can be placed again after a
   * page puts its rows to the clock (`placeSafetyRows`). A Signal row reads both off `finding`.
   * Set on every device row the build makes. Never drawn.
   */
  devicePlace?: { urgency: number; trigger: number };
  /**
   * CUL-3545: which trial the trial's row speaks about, so a row CARRIED past a trial that could
   * not be read is never kept beside a different trial (`lib/worthRaisingCarry.ts`). Set by the
   * build (`lib/getReadyBuild.ts`) on that row only. Never drawn.
   */
  trialId?: string;
  /**
   * CUL-3545: true when everything this trial row's safety lines come from was read, so a row with
   * none has none, and an earlier one is not kept beside it. Set with `trialId`. Never drawn.
   */
  trialSafetyRead?: boolean;
  /** CUL-3574: the trial's own row was not read, so this row holds its warning and no other answer.
   *  A fuller earlier row is kept over it (`lib/worthRaisingCarry.ts`). Never drawn. */
  trialRowUnread?: true;
  /** CUL-3637: the vomiting counts and the food note this trial row was built on, so a carried row can
   *  tell whether the phone has read either since (`lib/worthRaisingCarry.ts`). Never drawn. */
  trialSaid?: Omit<LatestFindings, 'trialId'> & {
    /** CUL-3686: this row left its count to a row that says it with its date, and takes it back when
     *  that row goes. */
    leftDated?: true;
  };
}

export interface WorthRaising {
  rows: WorthRaisingRow[];
  /**
   * True when the Signal cache could not be READ (offline, or a failed request) — as
   * distinct from a cache that answered with no findings.
   *
   * The section renders a quiet line naming the gap rather than pretending to
   * completeness. It is not an error state: every other row still built from local
   * SQLite, so the page is useful, just not whole.
   */
  signalUnavailable: boolean;
  /**
   * True when the device's own eating check did not answer (CUL-1972): the read threw,
   * as distinct from a check that ran and saw no decline. Like `signalUnavailable` it
   * names a gap, never an error, and with it set the section can never render as the
   * quiet record: a cat whose eating nobody checked is not a calm one.
   */
  intakeUnavailable: boolean;
  /**
   * True when the diet trial could not be read, or a running one was read without part of
   * what its row states (CUL-3545): as distinct from a pet read and found to be on no trial.
   * A refusal or a rise the trial would have stated may be missing, so like the two flags above it names a
   * gap and the section can never render as the quiet record.
   */
  trialUnavailable: boolean;
  /**
   * The next instant this build's Signal rows would be worded differently on the clock alone
   * (an intake card reaching the floor, a stood-down line expiring), or null when none moves
   * (CUL-2954; `lib/visitClock.ts`). A page left open rebuilds then. Set by the build only.
   */
  changesAtMs?: number | null;
  /** CUL-3637: what the phone last found about the trial, however this build's read of it went; its
   *  rise as a line where it is one, and any count above none as a bare one. For the carry alone.
   *  Never drawn. */
  trialLatest?: LatestFindings & { riseLine: string | null; countLine: string | null };
}

/** Jordan: "never more than four." Governs the optional rows; safety sits above it. */
export const WORTH_RAISING_CAP = 4;

/**
 * Words that turn a decline into a taste.
 *
 * The intake invariant: decline or refusal is frequently a DISEASE signal, so it is
 * never softened to "picky". This screen runs over rows this module ASSEMBLES from
 * parts — where owner free-text (a drug name) and this module's own joins meet — and
 * NEVER over a quoted Signal sentence.
 *
 * That asymmetry is deliberate and is the only safe direction. AC 5 requires the
 * Signal's sentence verbatim; silently editing or dropping one would (a) break that
 * requirement and (b) be able to remove a SAFETY statement from the list, which is
 * the one outcome nothing here may cause. The Signal's own copy is screened where it
 * is composed — `generate-signal/phrasing.ts` — which is where a fix belongs.
 * `guards/worthRaising.test.ts` holds the build-time half over this module's source.
 */
const PREFERENCE_RE = /\b(fussy|fussiness|picky|pickiness|prefers?|preference[sd]?)\b/i;

export interface WorthRaisingInput {
  /** The cached findings, or null when the cache could not be read (see above). */
  findings: CachedFinding[] | null;
  /** Home's B-789 suppression, passed through so the two surfaces cannot disagree. */
  withholdFallingVomit: boolean;
  /**
   * The Signal's trial anchor (CUL-1360 / CUL-1364): the cache row's `generated_at` and
   * the trial running for the APPOINTMENT's pet (`signalTrialWindowOf`). The same anchor
   * Home's stack reads, so a trial finding counted over a trial since replaced gets Home's
   * answer here: a falling pair is not quoted, a rising one is quoted with its own day
   * named. REQUIRED, never defaulted (C-37): a default would quote an older trial's
   * reassurance under the new trial's row by writing nothing.
   */
  signalAnchor: SignalTrialAnchor;
  /** `resolveTrialStrip`'s model for this pet, or null when no trial is running. */
  trialStrip: TrialStripModel | null;
  /**
   * The trial screen's own model for this pet (`buildTrialScreenModel`), or null when the
   * host has no pet to build it for — and null is the strip's trial row. REQUIRED, never defaulted (C-37): on a refusing cat this is what carries the
   * refusal onto the page, and a default would drop it by writing nothing.
   */
  trialScreen: TrialScreenModel | null;
  /**
   * The trial's predicate facts, read for the recheck's oral-route lane (CUL-1342: the
   * chewable and food-paired doses `buildTrialRecheck` quotes under *anything besides the
   * trial diet*). Built with `recheckFactsState`, so a read that failed or answered for a
   * different trial is `unreadable`. REQUIRED, never defaulted (C-37): a default would
   * leave a logged chewable off the page by writing nothing. Read only with `trialScreen`.
   */
  trialFacts: TrialFactsState;
  /**
   * The device's own vomiting counts behind the recheck's symptoms sentence
   * (`TrialCardInput.trialResponse`), or null. Read only to decide whether the Signal's
   * trial-response row says the SAME thing (see `sameVomitingSnapshot`). REQUIRED, never
   * defaulted (C-37): a default would read as "not the same", which is the safe answer,
   * but a caller that forgets it should be told so by the compiler.
   */
  trialResponseCounts: TrialResponseCounts | null;
  /**
   * The DEVICE-LOCAL intake declines (`localIntakeDeclines`), every flag the device
   * holds, empty when it holds none. Separate from `trialStrip` because
   * `resolveTrialStrip` deliberately DISCARDS them — see `intakeRow`.
   *
   * Structured, not a sentence, because this module has to know WHICH decline each
   * one is: a phone decline the Signal already states is dropped, and one the Signal
   * does not state is kept (`mergeIntake`, CUL-950). REQUIRED, never defaulted — a
   * default here would hand over a safety fact by writing nothing (C-37).
   */
  intakeDecline: readonly LocalIntakeDecline[];
  /**
   * True when the pet's own intake-decline read did not answer (`readIntakeDecline`
   * returned null, CUL-1972). Then `intakeDecline` above is only what the trial input
   * held, which may be nothing, and nothing here may treat it as "no decline": the
   * falling vomit pair is withheld (unknown withholds, as Home's B-789 rule does on
   * unloaded facts) and the section names the gap. REQUIRED, never defaulted (C-37).
   */
  intakeUnavailable: boolean;
  /**
   * The Signal screen's composed sentence for each finding whose screen recounts it from the
   * record (GC-4 PR 3, CUL-1570), keyed by `screenSentenceKey` of the cached finding it was
   * composed from. Under Design v2 the screen states a counted finding (chronicity, worsening,
   * reflection) in its own bars' numbers, and Home's row already carries those (CUL-1569); this
   * page quotes the same sentence so the number an owner carries into the exam room is one
   * number. A finding with no entry quotes the cached sentence, as it always did: the screen
   * kept the engine's words (the escalate-only gate, a masking span), its read failed, or the
   * screen answered for a different generation of the cache. EMPTY with the redesign off, which
   * is today's page byte for byte. REQUIRED, never defaulted (C-37).
   */
  screenSentences: ReadonlyMap<string, string>;
  /** The rundown built for this same screen — quoted, and the source of `facts`. */
  rundown: Rundown;
  nowMs: number;
}

/**
 * One decline the device holds: which it is, the food a refusal names, and its
 * sentence. `trigger: null` is an UNKNOWN decline (a sentence with no flag behind
 * it), and an unknown decline matches nothing — so it is never the one dropped.
 */
export interface LocalIntakeDecline {
  trigger: IntakeDeclineTrigger | null;
  refusedFoodLabel: string | null;
  headline: string;
  /** CUL-2424: the detector's refusal fact on a `consecutive_low`; part of its identity. */
  allRefused?: boolean;
  /**
   * CUL-2965: the floor's ask for this decline (`lib/getReadyIntake.ts`), set when the device's
   * own check meets it for any species but a dog. `null` is checked and not met; ABSENT is
   * never checked (the trial input's copy of a flag carries no 24-hour fact). Not part of the
   * decline's identity: two reads of one decline are one decline, floored or not.
   */
  floor?: IntakeDeclineFloor | null;
  /** The floor's sentence as if the check had met it, for a pet that is not a dog: what a
   *  carried row says once its read stops answering (`WorthRaisingRow.floorIfUnread`). */
  floorIfUnread?: string;
  /**
   * CUL-2971: the row's sentence where the floor is checked and not met, or the pet is a dog:
   * the decline's own fact, then the ask Home's card gives the same decline (`lib/getReadyIntake.ts`).
   * Absent for an unknown decline on any species but a dog (CUL-2982), and wherever `floor` is set.
   */
  belowFloor?: string;
}

/** The floor's words for one device decline (CUL-2965). Composed in `lib/getReadyIntake.ts`
 *  from `FLOOR_ASK` and `NO_GOOD_MEAL_CLAUSE`, never written here. */
export interface IntakeDeclineFloor {
  /** The row's sentence: the decline's own fact, then the ask. */
  sentence: string;
  /** Added to a Signal row stating the SAME decline without the ask (`mergeIntake`). */
  signalTail: string;
}

/**
 * The trial input's declines, as this module takes them.
 *
 * `loadDietTrialFacts` sets `intakeDeclineFacts` beside the headline from the same
 * read, so in production the facts are always there. An input built any other way
 * may carry only the sentence; that becomes an UNKNOWN decline, which is kept
 * whatever the Signal says. The failure is an extra row, never a dropped one.
 */
export function localIntakeDeclines(
  trial: Pick<TrialCardInput, 'intakeDeclineHeadline' | 'intakeDeclineFacts'> | null,
): LocalIntakeDecline[] {
  if (!trial) return [];
  if (trial.intakeDeclineFacts) return [...trial.intakeDeclineFacts];
  return trial.intakeDeclineHeadline
    ? [{ trigger: null, refusedFoodLabel: null, headline: trial.intakeDeclineHeadline }]
    : [];
}

/**
 * The declines Get ready states (CUL-1093): the pet's own read, for every pet, joined
 * by any the trial input holds that the pet's read does not.
 *
 * `loadDietTrialFacts` returns before its decline read when the pet has no trial, so
 * the trial input alone handed this page nothing for a cat that stopped eating with no
 * trial running. For a trial pet the two are the same detector on the same clock from
 * two reads, so they agree; when they do not (one read failed soft to `[]`, or a meal
 * landed between them) the union keeps both rather than choosing. This can add a row
 * to the page, never remove one.
 */
export function getReadyIntakeDeclines(
  petDeclines: readonly LocalIntakeDecline[],
  trial: Pick<TrialCardInput, 'intakeDeclineHeadline' | 'intakeDeclineFacts'> | null,
): LocalIntakeDecline[] {
  const merged = [...petDeclines];
  for (const t of localIntakeDeclines(trial)) {
    if (!merged.some((p) => sameLocalDecline(p, t))) merged.push(t);
  }
  return merged;
}

/** One decline, two reads: the same trigger and, for a refusal, the same food. An
 *  unknown decline (no trigger) matches only its own sentence, so it is kept. */
function sameLocalDecline(a: LocalIntakeDecline, b: LocalIntakeDecline): boolean {
  if (a.trigger === null || b.trigger === null) return a.headline === b.headline;
  if (a.trigger !== b.trigger) return false;
  if (a.trigger === 'consecutive_low') return (a.allRefused === true) === (b.allRefused === true);
  if (a.trigger !== 'refused_normal_food') return true;
  return foldLabel(a.refusedFoodLabel ?? '') === foldLabel(b.refusedFoodLabel ?? '');
}

/**
 * The engine's order for two intake declines — a MIRROR of `rankFindings`' intake
 * comparator (`supabase/functions/generate-signal/detection.ts`, "an outright refusal
 * leads a consecutive-low"). Same value and the same question — which of two intake
 * declines the owner meets first — so it is mirrored and the source named (C-34), and
 * `getReady.test.ts` reads the engine's comparator and fails if the two ever differ.
 * CUL-1084 proposes swapping the engine's order; when it lands, this moves with it.
 *
 * Why the engine's order and not this page's own: the vet hears the same order the
 * owner saw on Home that morning, and a stale cache catching up never makes the two
 * rows swap places between one opening and the next (the CUL-950 panel, 2026-09-22).
 */
export const INTAKE_TRIGGER_ORDER: Readonly<Record<IntakeDeclineTrigger, number>> = {
  // The sustained-refusal floor leads, as in the engine: no meal eaten well since a cat's last good
  // one a day ago, or in a dog's three days.
  sustained_refusal: 0,
  refused_normal_food: 1,
  consecutive_low: 2,
  // I5 (PR-30s): the server-only trigger. The device never holds it, so no local row ranks here.
  refused_then_vomited: 3,
};

/** What this module builds. Whether the trial was READ is the caller's to know, and the type makes
 *  it say so (CUL-3545): nothing here is a `WorthRaising` until `trialUnavailable` is added. */
export type RaisedRows = Omit<WorthRaising, 'trialUnavailable'>;

export function buildWorthRaising(input: WorthRaisingInput): RaisedRows {
  const signal = buildSignalRows(input);
  const weight = weightRow(input.rundown);
  // TS-8: the trial row is the screen's model under the vet's questions, and the weight
  // row folds into its *Weight?* (PM ruling D2) so the page says the weight once. With no
  // screen model, or no running trial on the screen's read, the row below is the strip's.
  const recheck = input.trialScreen
    ? buildTrialRecheck({
        screen: input.trialScreen,
        rundown: input.rundown,
        weight: weight && weight.id === 'weight-stale' ? { text: weight.text, detail: weight.detail } : null,
        statedDeclines: input.intakeDecline.map((d) => d.headline),
        facts: input.trialFacts,
        nowMs: input.nowMs,
      })
    : null;
  const trial = recheck ? recheckRow(recheck) : trialRow(input.trialStrip);
  // The trial leads the optional rows, the Signal's insight findings follow, and the
  // course and the weight gap come last.
  //
  // Why the insights sit ABOVE the course and the weight rather than below everything
  // (the first cut) — the adversarial pass measured it: with a trial, an unterminated
  // course and a weight gap all present, three of four slots went to the two weakest
  // rows and an ESTABLISHED food–symptom correlation, the most actionable thing the app
  // can say, never reached the page.
  //
  // Why the trial still outranks them: a wedge owner at a RECHECK for the trial, whose
  // Signal carries four benign findings, would otherwise open this page and find no
  // mention of the trial the appointment is about.
  //
  // A STOOD-DOWN MARKER STAYS IN, and that was reconsidered rather than assumed. It
  // ranks at the TOP of the insight band (`generate-signal/standDown.ts` puts it at
  // `max(formerRank, safetyCount)`), so the first instinct on seeing it displace a
  // correlation was to drop the whole class as "an absence, not a thing to raise".
  // That is wrong on the clinical read and the issue says so directly: the marker's
  // own copy refuses to reassure (*"That isn't an all-clear"*), and "the vomiting has
  // been quiet a fortnight" is exactly what a vet wants at a recheck for vomiting.
  // The ORDER is what fixes the displacement — the two weakest rows yield, not the
  // Signal's band.
  const optional = [
    trial && !trial.isSafety ? trial : null,
    ...signal.filter((s) => !s.row.isSafety).map((s) => s.row),
    courseRow(
      input.rundown.facts.courses,
      input.rundown.facts.medItemNames,
      // The RUNDOWN's clock, not a fresh one. `splitPastCourses` windows at 12 months,
      // and reading `Date.now()` here opened a second window over the population the
      // block below already split — seconds wide, and enough for Worth raising to
      // disagree with the rows printed under it about which courses exist.
      input.rundown.generatedAtMs,
    ),
    recheck ? null : weight,
  ].filter((r): r is WorthRaisingRow => r !== null);

  // THE PARTITION IS THE SAFETY RULE. Every safety row leads and sits ABOVE the cap;
  // the cap applies to `optional` alone. The server already ranks safety first, so in
  // every ordinary case this is also the server's order — but it holds even if the
  // engine ever ranked a benign finding higher, which is what AC 5 requires.
  //
  // The device-local declines join them, each one only if the Signal is not already
  // saying it (see `mergeIntake`).
  const safety = mergeIntake(
    signal.filter((s) => s.row.isSafety),
    input.intakeDecline,
    // A trial row carrying a safety register (a refusal, or the ask under a decline) joins the band.
    trial?.isSafety ? trial : null,
    input.nowMs,
  );
  // A rise is never one of the rows the cap cuts (CUL-3637). It takes no other row's place.
  const rises = new Set(signal.filter((s) => isRise(s.finding)).map((s) => s.row));
  const rows = [...safety, ...optional.filter((r, i) => i < WORTH_RAISING_CAP || rises.has(r))];

  // ONE VOMITING COMPARISON PER PAGE, ONLY WHEN THEY ARE ONE (adversarial passes, TS-8;
  // G6 / CUL-746). The recheck's *symptoms* answer is the Home strip's sentence, computed
  // on the device now; a Signal `trial_response` row is the engine's, from a cache this page
  // never refreshes (AC 4). When both describe the same snapshot (same trial day, same two
  // counts) printing both reads one fact twice, so the recheck's comparison goes and the
  // Signal's phrased row stays. A refusal's count with its last date is no comparison and stays
  // too: the Signal's row has no date (CUL-3678).
  //
  // When they DIFFER, both stay. The first cut dropped the device's line whenever a Signal
  // row was printed, and the re-run broke it: a cache written on day 30 ("2 in the trial's
  // 30 days · 10 before") replaced the device's day-33 rise ("14 in the trial's 33 days"),
  // so Get ready showed only the stale fall while Home showed the rise (S7). Two sentences
  // that each carry their own day count are a duplication the reader can resolve; a dropped
  // escalation is not. Asked of the rows actually PRINTED, so a Signal row capped away
  // leaves the strip's sentence in place.
  const duplicateTrialResponse = signal.some(
    (s) =>
      s.finding.type === 'trial_response' &&
      rows.includes(s.row) &&
      sameVomitingSnapshot(s.finding, input.trialResponseCounts),
  );
  const at = rows.findIndex((r) => r.recheck);
  if (duplicateTrialResponse && at !== -1) {
    const row = rows[at];
    rows[at] = { ...row, recheck: withoutUndatedSymptoms(row.recheck as TrialRecheck) };
  }
  return {
    rows,
    signalUnavailable: input.findings === null,
    intakeUnavailable: input.intakeUnavailable,
  };
}

/**
 * The Signal's findings as rows, safety first.
 *
 * `visibleFindings` is the SHARED predicate Home's own card stack uses
 * (`lib/signalVisible.ts`), not a second copy: it carries the B-789 suppression that
 * withholds a reassuring "0 vomiting · was 20" over a pet whose record shows a
 * not-eating concern. Re-deriving "the leading findings" here would bring that
 * sentence back as a thing to RAISE WITH A VET, over a starving cat.
 *
 * The order inside this list is HOME'S — `visibleFindings` returns it sorted (the server's
 * rank, the most urgent ask first among the warnings) and the filters below preserve it.
 *
 * Safety-first is NOT done here, and a first draft that re-sorted by
 * `isSafety` here was dead code: `buildWorthRaising` partitions this list into
 * `safety` and `optional` and concatenates them, so a safety row leads whatever
 * order it arrives in. Caught by mutation — removing the sort changed no behaviour
 * and no test — and deleted rather than kept, because a line that looks like it
 * enforces the safety rule while enforcing nothing is worse than no line: the next
 * reader trusts it.
 *
 * Each row travels with the finding it quotes, inside this module only, so the
 * intake merge can ask WHICH decline a Signal row states from the finding's own
 * fields rather than from its sentence (which may be model-phrased).
 */
function buildSignalRows(input: WorthRaisingInput): SignalEntry[] {
  if (!input.findings) return [];
  // AT MOST ONE STAND-DOWN MARKER. They are ABSENCE statements — *"Vomiting has been
  // quiet for 14 days. That isn't an all-clear."* — and one is useful context at a
  // recheck, which is why the class is not dropped (the issue's own counterexample
  // expects it quoted). Two is not: `mergeStandDowns` ranks every marker at the TOP of
  // the insight band, so a GI pet whose chronic vomiting AND chronic loose stool both
  // quieted during the trial — the wedge case exactly — spent two capped slots saying
  // nothing happened, and pushed an ESTABLISHED food–symptom correlation off a page
  // where it appears nowhere else. The rundown block has a tile for timing and none for
  // a correlation; the correlation is the row with no second home.
  let standDowns = 0;
  // An eating check that did not answer withholds on its own (CUL-1972), whatever the
  // caller computed: the page cannot know the pet is eating, so a falling pair may not
  // be raised as good news. Here, not only at the caller, so no host can forget it.
  const withhold = input.withholdFallingVomit || input.intakeUnavailable;
  return visibleFindings(input.findings, withhold, input.nowMs, input.signalAnchor)
    .filter((f) => !isStoodDown(f.finding) || ++standDowns <= 1)
    // CUL-3463: a request to weigh again asks the owner, not the vet (W5: no vet ask).
    .filter((f) => f.finding.type !== 'weight_recheck')
    .map((f, i) => ({
      finding: f.finding,
      row: {
        id: `signal-${i}`,
        // VERBATIM. The Change Contract's phrased, count-anchored sentence is the unit: the
        // Signal screen's own sentence where it composed one from the same cached finding
        // (CUL-1570), else the cached sentence. Quoted, never recounted here (G6).
        text: input.screenSentences.get(screenSentenceKey(f.finding)) ?? f.text,
        // CUL-1364: a rising trial pair counted over a trial since replaced says "in the
        // trial's 22 days" under a trial row reading day 1. It is named by its own day, the
        // title Home gives it ("Diet trial, day 22 of 56"); every other row has no detail.
        // EN-10 (CUL-1421, mock §05 5c): a chronicity or timing row carries the finding's
        // visit, trial and course lines as its detail, VERBATIM and in the server's order —
        // the same strings the finding's own screen draws under *Around this*, so this row
        // quotes and never counts (G6). The two details never meet: only a trial-response
        // finding can count another trial, and the reader takes no lines off that type.
        detail: countedAnotherTrial(f.finding, input.signalAnchor)
          ? signalTitle(f.finding, signalTrialWindowFor(f.finding, input.signalAnchor))
          : careContextDetail(f.finding),
        source: 'signal' as const,
        sourceLabel: 'from the Signal',
        isSafety: f.finding.priorityClass === 'safety',
        finding: f.finding,
      },
    }));
}

/** A finding that says something went up. A trial pair whose saved direction was lost is judged by its
 *  counts a day, and one that lost a count as well may be a rise, so it is kept. */
function isRise(finding: SignalFinding): boolean {
  if (raises({ finding } as CachedFinding)) return true;
  if (finding.type !== 'trial_response') return false;
  const went = damagedTrialWent(finding);
  if (went !== 'unknown') return went === 'rise';
  const { day, baselineDays, trial, baseline } = trialNumbersOf(finding);
  if (day === null || trial === null || baseline === null) return true;
  // The stretch before a trial is one length unless the card says another.
  return trial > baseline || trial / day > baseline / (baselineDays ?? TRIAL_RESPONSE_COUNTS_DEFAULTS.baselineDays);
}

/**
 * The key a screen's sentence is quoted under: the whole cached finding, so a sentence the
 * screen composed is quoted only beside the very finding it was composed from. A cache that
 * regenerated between this page's read and the screen's makes the two differ, and the row
 * quotes its own cached sentence instead (the safe direction: the engine's words).
 */
export function screenSentenceKey(finding: SignalFinding): string {
  return JSON.stringify(finding);
}

/** EN-10's lines as one quoted detail, or null when the finding carries none. */
function careContextDetail(finding: SignalFinding): string | null {
  const lines = careContextLinesOf(finding);
  return lines.length > 0 ? lines.join(' ') : null;
}

/**
 * Whether the Signal's trial-response finding and the device's counts are one snapshot:
 * the same trial day and the same pooled trial and baseline counts. Anything less (a stale
 * cache, a different trial, a missing count) is "not the same", and both sentences print.
 */
export function sameVomitingSnapshot(finding: SignalFinding, counts: TrialResponseCounts | null): boolean {
  if (finding.type !== 'trial_response' || !counts) return false;
  return (
    finding.trialDayNumber === counts.trialDayNumber &&
    finding.pooledTrialCount === counts.trialCount &&
    finding.pooledBaselineCount === counts.baselineCount
  );
}

/** A Signal row and the finding it quotes. Never leaves this module. */
interface SignalEntry {
  row: WorthRaisingRow;
  finding: SignalFinding;
}

/** A row of the safety band with its place in it. Never leaves this module. */
interface PlacedRow {
  row: WorthRaisingRow;
  urgency: number;
  kind: number;
  trigger: number;
  /** 1 for a row read earlier (`fromBefore`): on a tie, what the record says now leads. */
  earlier: number;
}

/** A device decline is one of the intake detector's own triggers, so it takes that lane's kind. */
const DEVICE_DECLINE_KIND = 1;

/**
 * The safety band: the Signal's safety rows with the device's own declines merged
 * in — each device decline only when the Signal is NOT already stating it (CUL-950).
 *
 * ── WHY THIS EXISTS ──────────────────────────────────────────────────────────────
 * The device and the Signal run the same intake detector, so on a reachable cache
 * they usually say the same thing — and printing both put one hunger strike on the
 * list twice, as two numbered items, on the page read aloud to the vet.
 *
 * ── WHY IT IS NOT "DROP THE DEVICE ROW WHEN THE CACHE ANSWERED" ──────────────────
 * That would be a SUPPRESSION, and the device row exists precisely to prevent one
 * (`intakeRow`). A cache can answer with no decline at all (the evidence aged out),
 * so the question is asked of the Signal rows this list will PRINT, never of
 * `input.findings` or of whether the read succeeded.
 *
 * ── WHY IT IS NOT "DROP IT WHEN THE SIGNAL CARRIES ANY INTAKE DECLINE" ───────────
 * The two are the same detector over two different SNAPSHOTS of the record. Get
 * ready reads the cache without refreshing it (AC 4), a rating added after the fact
 * never regenerates it (CUL-1087), and the server counts free-fed bowls the device
 * excludes (CUL-1086). So the cache can hold yesterday's "turned down Chicken Pâté"
 * while the device knows the cat ate well under baseline TODAY — the first day of
 * the 48-hour window. Dropping on any decline read the vet the refusal and not the
 * anorexia. The adversarial pass measured it; the product panel ruled (1), 7/7.
 *
 * ── WHAT "THE SAME DECLINE" MEANS ────────────────────────────────────────────────
 * The same trigger; for a refusal, also the same food. See `sameDecline`.
 *
 * ── WHERE A DEVICE ROW THAT SURVIVES GOES ────────────────────────────────────────
 * Where Home would put its card: by the ask, then the kind, then the ENGINE's trigger order
 * among declines (see `INTAKE_TRIGGER_ORDER`). So a device row that calls today is never under a
 * row that asks for less, nor under a burden card its kind leads (adversarial pass 1, B2).
 * A Signal with no intake row changes nothing (CUL-3506): a device row that asks for less still goes
 * under a red flag's call. With no Signal safety rows at all (a dead cache) the device rows lead,
 * since nothing else is there.
 */
function mergeIntake(
  signalSafety: readonly SignalEntry[],
  local: readonly LocalIntakeDecline[],
  trial: WorthRaisingRow | null,
  nowMs: number,
): WorthRaisingRow[] {
  // The Signal's intake declines AS RETURNED — the rows this list prints.
  const signalIntake = signalSafety.flatMap((s) =>
    s.finding.type === 'intake_decline' ? [s.finding] : [],
  );
  // CUL-2965: a device decline dropped because the Signal states it still owns its floor. The
  // Signal's sentence is the cache's, written at the engine's last run; the device's check is
  // now. So a Signal row stating a decline the device has floored, and not already asking for
  // the call, takes the floor's words after its own. Only ever adds the ask.
  const firmed = signalSafety.map((s) => {
    const finding = s.finding;
    if (finding.type !== 'intake_decline' || carriesFloorAsk(s.row.text)) return s;
    const floor = local.find((l) => l.floor && sameDecline(l, finding))?.floor;
    return floor ? { ...s, row: { ...s.row, text: `${s.row.text.trimEnd()}${floor.signalTail}` } } : s;
  });
  const survivors = local.filter((l) => !signalIntake.some((f) => sameDecline(l, f))).map(intakeRow);
  return placeSafetyRows([...firmed.map((s) => s.row), ...survivors, ...(trial ? [trial] : [])], nowMs);
}

/**
 * The one placement of Get ready's safety rows, the way Home orders its cards (`compareWarnings`):
 * the ask, then the kind, then the trigger among declines (PM ruling A, CUL-3491). The build calls
 * it, and so does a page that puts its rows to the clock (`lib/worthRaisingCarry.ts`, CUL-3506):
 * a row whose words firm to the call takes the call's place. The trial's row goes in last
 * (`placeTrialRow`). Every row given comes back.
 */
export function placeSafetyRows(rows: readonly WorthRaisingRow[], nowMs?: number): WorthRaisingRow[] {
  // Stable: the Signal's rows arrive in Home's order, so only a row firmed since can move, and two
  // that tie on the ask and the kind keep the order they came in.
  const placed = rows
    .filter((r) => r.source === 'signal')
    .map((r) => placeOf(r, nowMs))
    .sort((a, b) => a.urgency - b.urgency || a.kind - b.kind);
  // Stable, so two device rows of one rank keep the detector's order.
  const device = rows
    .filter((r) => r.source === 'intake')
    .map((r) => placeOf(r, nowMs))
    .sort((a, b) => a.urgency - b.urgency || a.trigger - b.trigger || a.earlier - b.earlier);
  // After the Signal's refusal and before its consecutive-low, and after a Signal row of its own
  // rank (the order the owner already saw on Home comes first), unless that row was read earlier.
  for (const d of device) {
    const at = placed.findIndex(
      (p) => (p.urgency - d.urgency || p.kind - d.kind || p.trigger - d.trigger || p.earlier - d.earlier) > 0,
    );
    placed.splice(at === -1 ? placed.length : at, 0, d);
  }
  for (const row of rows) if (row.source !== 'signal' && row.source !== 'intake') placeTrialRow(placed, row);
  return placed.map((p) => p.row);
}

/**
 * The trial's own safety row, by its ask (CUL-3515, PM ruling A of 2026-12-30): after every row that
 * asks as urgently, over every row that asks for less, and under every eating row whatever that one
 * asks, since the eating row is the fact the trial speaks about (vet-visits spec §4.1 B1, ruling 4).
 * It depends on the ask alone, never on where the row stood, so the build and the carry agree.
 *
 * A softer eating row can sit under a card that asks for less than the trial: meals refused and then
 * vomiting ranks below a burden or weight card asking the same (`warningKind`). It is lifted to stand
 * over the trial. Only a row that does not call drops, where leaving the trial under both would put a
 * call today under a card that books.
 */
function placeTrialRow(placed: PlacedRow[], row: WorthRaisingRow): void {
  // An ask nobody named is a call: a row is never set lower on something this page could not see.
  const urgency = WARNING_URGENCY[row.recheck?.ask ?? 'call'];
  const first = placed.findIndex((p) => p.urgency > urgency);
  const softer = first === -1 ? [] : placed.splice(first);
  placed.push(
    ...softer.filter((p) => isEatingRow(p.row)),
    { row, urgency, kind: DEVICE_DECLINE_KIND, trigger: 0, earlier: row.fromBefore ? 1 : 0 },
    ...softer.filter((p) => !isEatingRow(p.row)),
  );
}

/** A decline, the Signal's or the device's. */
function isEatingRow(row: WorthRaisingRow): boolean {
  return row.source === 'intake' || row.finding?.type === 'intake_decline';
}

function placeOf(row: WorthRaisingRow, nowMs: number | undefined): PlacedRow {
  const f = row.finding;
  // A row whose own words ask for the call is placed as a call, whatever the saved finding or the
  // device's last check asked. A row that carries no ask to read is placed as one too: a row is
  // never set lower on something this page could not see.
  const asked = f ? warningUrgency(f, nowMs) : (row.devicePlace?.urgency ?? WARNING_URGENCY.call);
  return {
    row,
    urgency: carriesFloorAsk(row.text) ? WARNING_URGENCY.call : asked,
    kind: f ? warningKind(f) : DEVICE_DECLINE_KIND,
    trigger: f ? (f.type === 'intake_decline' ? intakeRank(f.trigger) : 0) : (row.devicePlace?.trigger ?? intakeRank(null)),
    earlier: row.fromBefore ? 1 : 0,
  };
}

/** Whether a sentence already asks for the call today, in the floor's words (any case). */
export function carriesFloorAsk(text: string): boolean {
  return text.toLowerCase().includes(FLOOR_ASK.inline);
}

/** An unknown decline leads its run: it is the one whose place nothing can argue. */
function intakeRank(trigger: IntakeDeclineTrigger | null): number {
  return trigger === null ? -1 : INTAKE_TRIGGER_ORDER[trigger];
}

/**
 * Whether the Signal row states the SAME decline the device holds. Read off the
 * finding's own fields, never its sentence — the Signal's text may be the model's.
 *
 * ── THE IDENTITY ─────────────────────────────────────────────────────────────────
 *   • An unknown device decline matches nothing. The failure is an extra row.
 *   • A different trigger is a different fact. "Ate less than usual today" and
 *     "turned down Chicken Pâté" are two things to tell a vet, and the server itself
 *     emits them as two rows when both fire.
 *   • `consecutive_low` is identified by its trigger AND its refusal fact (CUL-2424).
 *     Its day count is the species constant on both sides (`daysBelowBaseline`: cat 1,
 *     dog 2), but a day of nothing but refusals is not a dip: a device "refused every
 *     meal you rated" is never dropped under a Signal "eaten less than usual" (a stale
 *     cache, or one written before the fact existed, which reads as not refused). A
 *     mismatch either way prints both rows; the failure is an extra row.
 *   • A refusal is identified by its FOOD as well. Two normally-eaten foods refused
 *     on consecutive days is the move from aversion to anorexia — the history
 *     Dr. Chen said she most needs — and a trigger-only match read the vet the
 *     older food and dropped the newer one.
 *   • A device refusal with NO food name matches any Signal refusal. The device
 *     cannot show it is a second food, and printing both would read one refusal to
 *     the vet as two ("Chicken Pâté" and "a food they usually finish"). DEFENSIVE,
 *     and unreachable today (adversarial pass): the device's meal read drops a meal
 *     whose food row is missing (`classifyRatedMeals` keeps `foodType === 'meal'`
 *     only), and the capture forms refuse a blank brand and product. It is the ruled
 *     answer for the day that read changes, not a path anything takes now.
 *   • A Signal refusal with no food name matches only an unnamed device refusal, so
 *     a named device refusal is kept beside it. Rare (the server's food row was
 *     missing), and it errs toward stating the food. `!= null`, not `!== null`: a
 *     cache written by an older engine may lack the field entirely, and that must
 *     read as unnamed rather than crash the page.
 *
 * Labels compare by case and spacing only (`foldLabel`, Class A). The two sides build them
 * the same way from NOT NULL columns, so they differ only after a rename — and a
 * rename shows both rows, which is the safe direction.
 */
function sameDecline(local: LocalIntakeDecline, signal: IntakeDeclineFinding): boolean {
  if (local.trigger === null || local.trigger !== signal.trigger) return false;
  // The sustained-refusal floor, like consecutive-low, is one per pet: its counts move with the
  // clock on both sides, so the trigger alone identifies it.
  if (local.trigger === 'consecutive_low') return (local.allRefused === true) === (signal.allRefused === true);
  if (local.trigger === 'sustained_refusal') return true;
  if (local.refusedFoodLabel === null) return true;
  return (
    signal.refusedFoodLabel != null &&
    foldLabel(local.refusedFoodLabel) === foldLabel(signal.refusedFoodLabel)
  );
}

/**
 * The device's OWN intake-decline flag — the one row here that does not need the
 * network, and the reason this function exists at all.
 *
 * `resolveTrialStrip` discards `intakeDeclineHeadline` on purpose: on Home the Signal
 * card ABOVE the trial strip owns that statement, so repeating it in the strip would
 * say the same thing twice. **Get ready has no Signal card above it.** So passing only
 * `resolveTrialStrip(trialInput)` dropped the headline entirely — and dropped it
 * hardest in the state where it is the only safety fact available, because the Signal's
 * findings come from a network cache and this comes from SQLite.
 *
 * The measured shape (adversarial re-run): a cat on day 12 of a hydrolyzed trial whose
 * device holds `consecutive_low` — the 48-hour feline hepatic-lipidosis window — with
 * the cache unreachable. Worth raising rendered one row, the trial's day count, under a
 * gap line asserting that the local half of this page was COMPLETE. It was not. (The
 * pass recorded `daysBelowBaseline: 3`, which the detector cannot emit: the count is
 * the species constant, 1 for a cat. Corrected under CUL-950 — C-35.)
 *
 * One row per decline the device holds that the Signal is not already stating
 * (`mergeIntake`). `isSafety: true` and above the cap, like any other safety row.
 * Quoted verbatim from the sentence `declineHeadline` composed for that flag, with the
 * floor's ask after it when the device's own check meets the floor (CUL-2965), and below the
 * floor the ask Home's card gives that decline (CUL-2971): this row has no card beside it to
 * supply the "call your vet" half, so it says it itself.
 */
function intakeRow(decline: LocalIntakeDecline): WorthRaisingRow {
  return {
    // Keyed by the decline, so two device rows never share a React key: the trigger,
    // and the food for a refusal, since two refusals of two foods are two rows
    // (CUL-1093). An unknown decline is keyed by its sentence.
    id:
      decline.trigger === null
        ? `intake-decline-${decline.headline}`
        : `intake-${decline.trigger}${decline.allRefused === true ? '-refused' : ''}${decline.refusedFoodLabel === null ? '' : `-${decline.refusedFoodLabel.trim().toLowerCase()}`}`,
    text: decline.floor?.sentence ?? decline.belowFloor ?? decline.headline,
    detail: null,
    source: 'intake',
    // Was "from this device's record", which carried an IMPLEMENTATION fact — this
    // row comes from SQLite while the Signal's come from a network cache — into the
    // one label on the page most likely to be read aloud in a consulting room. The
    // distinction is real and it is load-bearing in the comment above; it is not a
    // distinction an owner has, or a vet needs, and "this device's" reads as a
    // hedge about whether the record is the whole record (CUL-953 item 5). Plain,
    // and identical to its siblings, because the owner meets one record.
    sourceLabel: 'from the record',
    isSafety: true,
    ...(decline.floorIfUnread ? { floorIfUnread: decline.floorIfUnread } : {}),
    devicePlace: {
      // `floor: null` is checked and not met. Met, never checked, or a decline this page cannot
      // name is placed as a call: a row is never set lower on a check that did not run.
      urgency:
        decline.floor !== null || decline.trigger === null || decline.trigger === 'sustained_refusal'
          ? WARNING_URGENCY.call
          : WARNING_URGENCY.asks,
      trigger: intakeRank(decline.trigger),
    },
  };
}

/** The running trial, in the Home strip's own words. */
function trialRow(strip: TrialStripModel | null): WorthRaisingRow | null {
  if (!strip) return null;
  // Not screened: every character here is the Home trial strip's own, rendered
  // unscreened there and quoted unchanged here (see `screen`).
  return {
    id: 'trial',
    // "Diet trial · day 23 of 56". `line` is null while a safety flag is live on the
    // strip, and the row is header-only then rather than borrowing another line.
    text: strip.header,
    detail: strip.line,
    source: 'trial',
    sourceLabel: 'from the trial',
    isSafety: false,
  };
}

/**
 * The running trial under the vet's recheck questions (TS-8). Every string in it is quoted
 * (`buildTrialRecheck`); `text` / `detail` carry the header and sub-line so a reader of
 * the row that does not know `recheck` (the plain-text accessibility label) still says
 * which trial it is.
 */
function recheckRow(recheck: TrialRecheck): WorthRaisingRow {
  return {
    id: 'trial',
    text: recheck.title,
    detail: recheck.subline,
    source: 'trial',
    sourceLabel: 'from the trial',
    isSafety: recheck.isSafety,
    recheck,
  };
}

/**
 * The most recent course the owner never ended — "is she still meant to be on this?".
 *
 * `splitPastCourses` is the rundown's own 12-month window (D3), so this can never
 * surface a 2019 course, and `end.kind !== 'ended'` is the H1 register: `Ended`
 * renders only from an OWNER ACTION, and the record's silence reads "No end
 * recorded" — never softened to "completed" or "ongoing".
 *
 * Active courses are already excluded by `splitPastCourses` (they belong to the
 * rundown's Current meds block), which is what keeps this row about the ambiguous
 * case rather than about every med the pet is on.
 */
function courseRow(
  courses: MedicationCourse[],
  names: Map<string, MedItemName>,
  nowMs: number,
): WorthRaisingRow | null {
  const { shown } = splitPastCourses(courses, nowMs);
  // WHAT "no end recorded" CAN ACTUALLY MEAN, worked out the hard way across two
  // adversarial passes — the first found the row over-firing, the second found the
  // correction had killed it outright.
  //
  // `splitPastCourses` drops active courses (the Current-meds block owns them), and for
  // a REGIMEN `end.kind === 'ended'` ⟺ `status ∈ {completed, stopped}` ⟺ `!isActive`.
  // So among the shown courses, a regimen ALWAYS has an owner-recorded end, and
  // `source === 'regimen' && end.kind !== 'ended'` is UNSATISFIABLE for every state the
  // database can hold. It rendered nothing at all — and took `screen()`, the runtime
  // half of AC 5's preference guard, down with it, since this is its only call site.
  //
  // A dose-derived course is therefore the only thing the H1 register can ever show as
  // "No end recorded" — which is what the source set names. The first pass's objection
  // stands and is answered by the COUNT, not by the kind: one Cerenia tablet given
  // yesterday is a PRN dose and the question *is she still meant to be on this?* is
  // fabricated about it; nine doses across five weeks with no regimen behind them is a
  // pattern nobody wrote down, and that is exactly the thing to say out loud. `>= 2` is
  // the plainest boundary between a one-off and a repeat, and it is the course's OWN
  // count (`dosesLogged`, quoted), not a threshold over a window.
  //
  // Residual, stated rather than hidden: a genuinely open regimen — the steroid started
  // in July and never ended — is `status = 'active'`, so it sits in Current meds and
  // never reaches here. Raising every active course would fire for every medicated pet.
  // Filed rather than invented.
  //
  // `.find` rather than `[0]`, and no early return on an unnameable row: an earlier cut
  // returned null when it could not name a course, so a nameless orphan SUPPRESSED the
  // one behind it while the block below named them both.
  const course = shown.find((c) => c.source === 'doses' && c.dosesLogged >= 2);
  if (!course) return null;
  // The rundown's own day, so the quoted strings carry the same years the block below
  // prints for the same course (H-10: a year only outside the current year).
  const today = toLocalDayKey(new Date(nowMs));
  return screen({
    id: `course-${course.key}`,
    // `resolveCourseName` is the RUNDOWN's own namer, exported rather than reimplemented.
    // The first cut had a private copy without its `?? 'Medication'` fallback, which is
    // how the two surfaces came to disagree about whether a course had a name at all.
    text: `${resolveCourseName(course, names)} — ${pastMedTileValue(course, today)}`,
    detail: pastMedEndDetail(course, today),
    source: 'course',
    sourceLabel: 'from the course',
    isSafety: false,
  });
}

/**
 * The weight gap — and it ships with NO invented duration, which is the whole design.
 *
 * "When no weigh-in is recent" needs a meaning for *recent*, and the obvious one is a
 * threshold in days. A threshold would be a new claim over a new window on a page
 * whose entire rule is that it makes none (G6 / CUL-746), and there is no such
 * constant anywhere in the app to mirror — inventing one here would mean this module
 * deciding, alone, how long is too long between weigh-ins for any species, age or
 * condition. That is a clinical judgment, not a render-layer one.
 *
 * So *recent* is answered against the RECORD instead, in two gates that each read
 * dates the record already holds:
 *
 *   1. No weigh-in at all — asked of the RUNDOWN's own tile (its `empty` branch is
 *      exactly the one whose value reads "No weigh-ins logged"), so the gate and the
 *      sentence it prints can never come from two different places.
 *   2. The newest weigh-in predates the last logged visit — i.e. THE VET'S OWN NUMBER
 *      IS STILL THE NEWEST ONE. Nothing has been measured since they last saw this
 *      animal, which is precisely the thing worth saying out loud at the next visit.
 *      Bounded to a visit STRICTLY BEFORE TODAY, the report's own rung-1 rule: the
 *      date behind it was once an unbounded `MAX(visited_at)`, and a future-dated row
 *      made the gate fire over a pet weighed an hour ago (the rundown now hands over
 *      the shared bound, CUL-1127; the gate keeps its own check).
 *
 * Gate 2 fires only for a pet with a logged prior visit, so a first-time owner sees
 * it only through gate 1. That under-fires rather than over-claims, which is the
 * direction this page is allowed to be wrong in.
 *
 * What the row PRINTS is a date, never a duration (C-19): a record-anchored date
 * costs nothing, while "no weigh-in in 94 days" is a duration that would inherit
 * whichever window produced it.
 */
function weightRow(rundown: Rundown): WorthRaisingRow | null {
  const tile = rundown.tiles.find((t: RundownTile) => t.key === 'weight');
  if (!tile) return null;
  const { weighIns, lastVisitAt } = rundown.facts;

  // GATE 1 is answered by the TILE, not by the readings — quoted, never re-derived.
  // `buildRundown` sets `empty` on exactly the branch whose value is "No weigh-ins
  // logged", so this asks the rundown whether it is saying there is nothing, rather
  // than asking the readings and printing a sentence composed from something else.
  if (tile.empty === true) {
    // Not screened: the rundown's own tile value, quoted (see `screen`).
    return {
      id: 'weight-none',
      text: tile.value,
      detail: null,
      source: 'weight',
      sourceLabel: 'from the record',
      isSafety: false,
    };
  }

  if (!lastVisitAt || weighIns.length === 0) return null;
  // Oldest-first from `getWeightHistory`, so the last element is the newest reading.
  const newest = weighIns[weighIns.length - 1];
  const newestMs = Date.parse(newest.occurredAt);
  // A visit is a DATE with no time; comparing against the START of its own day means a
  // weigh-in taken later the same day as the visit counts as "since", which is the
  // reading the owner would give it.
  const visitMs = Date.parse(`${lastVisitAt}T00:00:00`);
  if (Number.isNaN(newestMs) || Number.isNaN(visitMs)) return null;

  // A FUTURE-DATED VISIT IS NOT "THE LAST VISIT" (adversarial pass). `facts.lastVisitAt`
  // was once `readLastVisitDate`'s unbounded `MAX(visited_at)`, so a visit row dated
  // tomorrow made this gate fire against a pet weighed an hour ago and print "Last
  // weighed Sep 11 — before the last visit" on a page that also says the visit has not
  // happened (CUL-946 stored every evening's visit as tomorrow).
  //
  // Since CUL-1127 `buildRundown` fills it from the shared bound (`lib/visitWindow.ts`):
  // the latest visit STRICTLY BEFORE the rundown's day, the report's own rung 1, so this
  // page and the document it hands the vet agree about which visit is the last one. The
  // check below stays because the rule belongs to this gate, not to its one producer: a
  // rundown built any other way (a fixture, a future caller) must not reopen the hole.
  // THE RUNDOWN'S CLOCK, like every other read in this module. A fresh `new Date()`
  // here was a THIRD clock (the re-run found it): the gate judged "today" on the wall
  // clock while the sentence below printed its date off `generatedAtMs`, so the two
  // could disagree for any caller that passes `buildRundown` an explicit `nowMs` — and
  // it made the CUL-946 bound impossible to pin with a fixture.
  const startOfToday = new Date(rundown.generatedAtMs);
  startOfToday.setHours(0, 0, 0, 0);
  if (visitMs >= startOfToday.getTime()) return null;

  if (newestMs >= visitMs) return null;

  const when = formatVisitDate(localDateKeyOf(newest.occurredAt), new Date(rundown.generatedAtMs));
  return {
    id: 'weight-stale',
    // THE CLAIM LEADS, the range supports it (Dr. Chen's lens, adversarial pass). The
    // first cut put `tile.value` here — so read aloud, item four of *Worth raising* was
    // "8.6–9.4 lb", a range over up to sixty readings, with the actual thing worth
    // raising in tertiary fine print underneath.
    //
    // Both halves are still record-anchored: a DATE, and the order of two dates the
    // record already holds. No duration is stated and no window is opened (C-19).
    text: `Last weighed ${when} — before the last visit`,
    detail: tile.detail ? `${tile.value} · ${tile.detail}` : tile.value,
    source: 'weight',
    sourceLabel: 'from the record',
    isSafety: false,
  };
}

/** An instant's local calendar day, so `formatVisitDate` reads it in the owner's zone. */
function localDateKeyOf(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * Refuse a row whose text THIS MODULE composed, if it turns a decline into a taste.
 *
 * ── WHAT IT COVERS, AND WHY THAT IS NARROWER THAN THE FIRST CUT ──────────────────
 * Exactly one row is composed here: the course row's `${name} — ${value}` join, where
 * owner free-text (a drug name) meets a string this module wrote. Everything else is
 * QUOTED VERBATIM from a module that renders the same sentence elsewhere on the same
 * screen — the trial strip's header and line, the rundown's weight tile — and
 * screening those here would mean Worth raising silently disagreeing with the identical
 * string printed two hundred pixels below it. Quoted, never re-derived, applies to the
 * screen as much as to the counts.
 *
 * That narrowing came from a measured harm, not from principle alone. The blanket
 * version nulled the DETAIL of any tripping row — so a trial whose food is called
 * "the kibble she prefers" lost its coverage denominator (*meals logged on 20 of 23
 * days*), silently, with no test and no way for the owner to know a number had been
 * removed. A screen that deletes evidence to avoid a word is the wrong trade on a page
 * a clinician reads.
 *
 * Dropping the whole row is safe here and only here: the course row is not a safety
 * statement, so its absence warns nobody of nothing. The Signal's rows never reach this
 * function at all — see `PREFERENCE_RE`.
 */
function screen(row: WorthRaisingRow): WorthRaisingRow | null {
  return PREFERENCE_RE.test(row.text) ? null : row;
}
