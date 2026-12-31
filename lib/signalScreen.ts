// The Signal's own screen — its model and its loader (Design v2 — the whole day, D2-3 ·
// CUL-1065; design authority `docs/culprit-design-v4-mockups.html` §03, ruled on the six
// reads of §06).
//
// The screen draws the evidence behind ONE finding: the weekly chart with every week's
// count and logged days, the count-anchored sentence, the before/during compare, the
// "timed from meals" lanes, the photographed episodes each with its OWN verdict, and why
// it is a Signal. Everything counted here is counted through the modules that already
// own the count — `lib/signalWindows.ts` for every window (one predicate for the card's
// bars, its line, the compare and the lanes), `lib/chartModels.ts` for the buckets,
// `lib/mealTiming.ts` for the minutes since a meal (G9: no second timing math) — and
// this file composes.
//
// ── TWO THINGS THE SIX READS RULED, KEPT HERE BY SHAPE ─────────────────────────
//   • PER-EPISODE VERDICTS, NEVER AN AGGREGATE. Dr. Chen: "the other three, monitor"
//     reassures by aggregation. The gallery model is one tile per photographed episode,
//     each carrying its own read (or the honest "no read yet"); there is no field for a
//     summary verdict, and `signalScreen.test.ts` greps every string this module can
//     produce for "the other".
//   • MEDICATION INSIDE THE WINDOW IS NAMED. Cerenia dosed on four days inside the trial
//     window is a fact the compare cannot show and the reader must have: `whyLines`
//     names every drug dosed inside either compare window with its dates, from the
//     record (delivered doses only — `given` / `partial`, the dose-duration rule D1),
//     and says nothing about medication when none was.
//
// ── THE READS ────────────────────────────────────────────────────────────────────
// Local SQLite, all of it: the record (the finding's episodes with their attachments,
// every logged day, the feedings + free-fed spans the lanes time against, the trial, the
// doses) and, since HV-5 (CUL-1162), the per-incident verdicts, from the PHONE'S COPY
// (`lib/readCopy.ts`) through the one read predicate every surface shares
// (`readVerdictOf`, `lib/readState.ts`). They used to be the one server fetch, so offline
// every tile said "no read yet". A copy that cannot be read leaves the episodes as "no
// read yet" rather than failing the screen: a verdict absent from the screen is not a
// reassurance (the tile says "no read yet"), and the record is still the record. A tile
// is read across its WHOLE bout (`readTileVerdicts`): the rose on any row of it is the
// tile's rose, and nothing calmer crosses from one row to another.
//
// C-9: the pet is the FINDING's pet — the id the route carries — named through
// `resolveRecordPetName`, never `activePet`.

import { getDietTrialProgress } from './analytics';
import { episodeDaysOf, type CompareWindowsModel, type WeeklyBucketsModel } from './chartModels';
import { getDb } from './db';
import { LOOK_EVENT_TYPE } from './monthReads';
import { withKnownTrialWarnings } from './trialWarningMemory';
import { notEatingFact, resolveTrialStrip, trialGapLine, trialIdentityLabel, type TrialCardTrial } from './dietTrialCard';
import { isTrialRunning } from './dietTrial';
import { loadDietTrialFacts, loadTrialPredicateFacts, readIntakeDecline } from './dietTrialFacts';
import { classifyEpisodeSet, collapseEpisodes, compareOnsets, DEFAULT_MEAL_TIMING_CONFIG, type OnsetConfidence } from './mealTiming';
import { drugDisplayName } from './medications';
import { CORRELATION_SYMPTOM_TYPES, readFeedingRows, readFreeFedSpans, TIMING_SYMPTOM_TYPE } from './patternsTiming';
import { cardOpenedBy } from './signalKept';
import { readSignalCacheOrLast, type CachedFinding, type SignalFinding } from './signal';
import { careContextLinesOf } from './careContext';
import {
  engineCompareMode,
  findingMaskVerdict,
  riseKeptSentence,
  type FindingMaskVerdict,
  keyMinus,
  loadMaskingRecord,
  maskingFor,
  type EngineCompareMode,
  maskCaption,
  maskScriptRows,
  maskedTrialSentence,
  courseLabel,
  withClause,
  touches,
  type PhoneScriptMasking,
  type ScreenMasking,
} from './screenMasking';
import { trialNumberLost, trialWent } from './trialNumbers';
import { holdsLost, refusalVomitLessLost, sentencesLessLost, withLostMarked } from './warningNumbers';
import { DENSITY_WITHHELD, evidenceText, hasBannedSignalVocabulary, incidentRedFlagSentenceAt, intakeSentenceAt, reflectionExpandedExtras, REFUSAL_VET_TAIL, sustainedRefusalOf, symptomWord, type PhoneScriptCounting } from './signalCopy';
import { isFallingVomitPair, signalSaysNotEating, visibleFindings } from './signalVisible';
import {
  compareGateCounts,
  compareWithheld,
  weekLineWithheld,
  type FallingPairWithheld,
  type NotEatingFact,
} from './signalWithhold';
import { TRIAL_RESPONSE_COUNTS_DEFAULTS } from './trialResponseCounts';
import { foldIdentity } from './signalFold';
import { isWeightFinding } from './weightFinding';
import {
  composedWindowStart,
  countedAtLine,
  countedPriorStated,
  countedScriptFinding,
  countedSentence,
  countedTitle,
  countedUnitLine,
  countsMayCompose,
  engineCountedAtLine,
  isCountedFinding,
  signalCountsOf,
  statedCounts,
  type CountedFinding,
  type SignalCounts,
} from './signalCounts';
import { hasSignalTitleRule, signalTitle } from './signalTitle';
import { isOtherTrialReassurance, signalTrialWindowFor } from './signalTrialAnchor';
import {
  boutSpansOfEpisodes,
  signalCompare,
  signalCompareSpec,
  signalLanes,
  CORRELATION_LOOKBACK_DAYS,
  signalChartSymptomOf,
  signalSymptomOf,
  signalWeeks,
  trialTooYoungToCompare,
  weekLine,
  MAX_COMPARE_DAYS,
  MIN_COMPARE_DAYS,
  type SignalLanesModel,
  type SignalWindowSpec,
  type SignalTrialWindow,
} from './signalWindows';
import { analysisChainOutstanding } from './analysisChain';
import { readCopies } from './readCopy';
import { readVerdictOf, type ReadCopyRow } from './readState';
import { isCallDisplay, louderCall, TIER_WORDS, TIERED_CALLS_READ_AS, type CallDisplay, type ChipWords, type TierDisplay } from './incidentTierWords';
import { dayKeyFromIndex, formatCalendarDate, formatTime, localDayIndexOf, toLocalDayKey } from './utils';
import { resolveRecordPetName, usePetStore } from '../store/petStore';

// ── The model ─────────────────────────────────────────────────────────────────

/** The words that stand for a per-incident read, as the tier-word map names them (EN-3,
 *  `lib/incidentTierWords.ts`): the four tiers on a new-rule read, the shipped three on
 *  an earlier-rule one. The words themselves live in the map, which the gallery reads;
 *  this module carries the key only. */
export type EpisodeVerdict = TierDisplay;

export interface SignalScreenPhoto {
  localUri: string | null;
  storagePath: string;
}

/** One episode of the finding's symptom, after the engine's own re-log collapse. */
export interface SignalScreenEpisode {
  eventId: string;
  occurredAt: string;
  /** The device's local day key for `occurredAt` — the caller's one zone decision. */
  dayKey: string;
  /** Minutes since the preceding logged meal where the engine could time it; null where not. */
  minutesSinceMeal: number | null;
  photo: SignalScreenPhoto | null;
  /** When the row `eventId` names was logged, where that is not the bout's onset — the
   *  re-log that holds the photo (CUL-1219, BRK-8). A tile speaks the time of the record it
   *  opens; every count still keys on the bout's `dayKey`. Absent reads as `occurredAt`. */
  openedAt?: string;
  /** Every logged row the engine's re-log collapse folded into this episode, the tile's
   *  own row among them. The loader reads the bout's verdicts from it; the builder never
   *  does. Absent reads as the one row `eventId` names. */
  boutIds?: readonly string[];
  /** The local day of the bout's LAST row, so a week the bout carries into says so (Q12,
   *  CUL-1791). Required: a fallback to `dayKey` would be the silent zero one hop down. */
  endDayKey: string;
}

/** One delivered dose on one local day. */
export interface SignalDoseDay {
  drugLabel: string;
  dayKey: string;
}

export interface SignalScreenInput {
  cached: CachedFinding;
  petName: string;
  today: string;
  /** The clock the screen was read at (PR-30c, CUL-1739): a call now past its first day is
   *  re-phrased in its dated form. Absent keeps the server's sentence, the loud form. */
  nowMs?: number;
  trial: SignalTrialWindow | null;
  episodes: readonly SignalScreenEpisode[];
  /** Every local day with any log — never derived from the episodes (C-3). The chart's
   *  COVERAGE ticks. */
  loggedDays: readonly string[];
  /** The days a falling-pair GATE counts (`readGateLoggedDays`: the engine's comparison-gate
   *  symptoms, a meal, the finding's own sign) — never the coverage days (CUL-1216, F3). */
  gateLoggedDays: readonly string[];
  /** The gate's read failed (C-12): its days are unknown, not none. The gates fail closed on
   *  the empty set as before, and no compare is drawn at all — its strips and its why would
   *  print "logged on 0 and 0" beside real episodes (adversarial pass on CUL-1212). */
  gateUnanswered?: boolean;
  recordStart: string | null;
  /** Verdict by event id; an absent key is "no read yet". */
  verdicts: Readonly<Record<string, EpisodeVerdict | null>>;
  /** A call tile's words by event id, keyed by its bout's reasons as the record keys them
   *  (`tileChipOf`, CUL-2678). Absent: the map's words for the verdict, as before. */
  chips?: Readonly<Record<string, ChipWords>>;
  doses: readonly SignalDoseDay[];
  /**
   * The pet's not-eating register (CUL-1216, BRK-6): `notEatingFact` over the route's pet's
   * trial facts, OR'd with the device's own eating check and an `intake_decline` in its
   * Signal; null when the facts or the check did not answer (CUL-2006). A falling vomit pair
   * is withheld on true AND on null (fail closed).
   */
  notEating: NotEatingFact;
  /**
   * The trial strip's vomiting sentence for the route's pet, verbatim
   * (`resolveTrialStrip(input).trialResponseLine`), or null when the strip withholds it, the
   * facts did not answer, or no trial runs. On a running trial this is the screen's ONLY
   * before/during statement (CUL-1216, BRK-5 · PM ruling (a), 2026-09-27): the strip's fixed
   * 49-day baseline, its logged-day floors, its density gate and its not-eating gate, from
   * the one module that writes it — never a second trial compare over the screen's windows.
   */
  trialVomitingLine: string | null;
  /** What of the trial could not be read (`trialGapLine`, CUL-3554). Absent or null with nothing missing. */
  trialGap?: string | null;
  /** The trial read failed, so `trial` is null by ignorance, not by fact (C-12): a falling
   *  week line then withholds (CUL-1216 re-review, N1). */
  trialUnanswered: boolean;
  /**
   * Where a zero of this finding's sign may not appear (CUL-1440): a masking drug on board or in
   * its tail, or a recent visit (`lib/screenMasking.ts`). Null when the Signal row was not
   * written with EN-10 on, which is the screen exactly as it was. Required — a default here would
   * be the decision (C-37).
   */
  masking: ScreenMasking | null;
  /** The day the engine counted (the cache row's `generated_at`, local), the end of the windows
   *  a safety script's compare row states. Null: today stands in, widened by a day. */
  generatedOn: string | null;
  /** When the screen read the record its counts come from (CUL-1217, GC-4: "with an as-of
   *  time"). Required: the composed sentence is only as true as this moment. */
  countedAtMs: number;
  /** When the engine wrote the cached sentence (the row's `generated_at`), for the line under
   *  it where the screen keeps the engine's words (`countsMayCompose`). Null: unknown. */
  generatedAtMs: number | null;
}

export interface GalleryTile {
  eventId: string;
  occurredAt: string;
  /** "Sep 17" */
  dateWord: string;
  /** "5:11 PM" */
  timeWord: string;
  /** This episode's OWN read, or null when the record holds none yet. */
  verdict: EpisodeVerdict | null;
  /** The call's words, keyed by its bout's reasons (CUL-2678); absent on a quiet tile, or
   *  where the loader had none, which draws the map's words for `verdict`. */
  chip?: ChipWords;
  photo: SignalScreenPhoto;
  /** The bout's rows the verdict was read across (`readTileVerdicts`), as the loader read
   *  them: what `carryTileRoses` checks before keeping a rose that may be another row's. */
  boutIds?: readonly string[];
}

/** An episode in the drawn weeks with no photo, and its bout's call where the read is one
 *  (CUL-1200, the PM's ruling (b)): never a tile, named in the count line instead. */
export interface PhotolessEpisode {
  eventId: string;
  /** Its bout's rows, sorted and joined: what `carryTileRoses` checks before keeping a call. */
  boutKey: string;
  /** The loudest call on any row of its bout, else null. Null is never spoken as calm. */
  call: CallDisplay | null;
}

export interface SignalScreenEpisodes {
  /** Every episode that BEGAN in the drawn weeks: the bars' total. */
  total: number;
  /** Bouts that began before the first drawn week and ran into it (CUL-1958): shown as tiles
   *  (or photoless reads), said beside `total`, never added to it. 0 or 1. */
  carriedIn: number;
  photographedCount: number;
  /** How many weeks are drawn: the count line's window. */
  weeks: number;
  /** "21, nine photographed" — the count line beside the section's title, plus the
   *  episodes with no photo whose read is a call (CUL-1200). */
  countLine: string;
  /** Newest first. */
  tiles: GalleryTile[];
  /** The episodes with no photo, each with its call: the count line's second clause. */
  photoless: PhotolessEpisode[];
  /** Whether these episodes are evidence for a finding Home is TRACKING
   *  (`findingTracksPattern`): where a new-rule `logged` read is drawn "Part of a pattern"
   *  (K2, CUL-1515, `lib/incidentPattern.ts`). The record asks the same field. */
  tracksPattern: boolean;
}

export interface SignalScreenModel {
  /** `foldIdentity(finding)`. The route's key is the card's (`warningCardKey`). */
  identity: string;
  finding: SignalFinding;
  title: string;
  /** The count-anchored sentence: composed from the drawn chart's counts for a counted finding
   *  (`lib/signalCounts.ts`, CUL-1217 GC-4), else phrased server-side (`CachedFinding.text`). */
  sentence: string;
  /** When the sentence's numbers were counted: "Counted at 9:14 AM." under a composed one, or
   *  the engine's moment beside "the bars count what is logged now" where a counted type keeps
   *  the server's words; null on every other type. */
  countedAt: string | null;
  /** The finding the safety phone script reads: the composed sentence's numbers where it is
   *  composed (one count on one screen, CUL-1568), else the cached finding itself. */
  scriptFinding: SignalFinding;
  /** Whose numbers the phone script reads (CUL-1570): the composed sentence's, in its words for
   *  its windows, or the engine's, dated to when the card was raised. Null on every type the
   *  screen never recounts, whose script is the shipped one. */
  scriptCounting: PhoneScriptCounting | null;
  /** The lower-case noun every chart takes ("vomiting"), or null for a finding that counts none. */
  noun: string | null;
  weekly: WeeklyBucketsModel | null;
  weekLine: string | null;
  compare: CompareWindowsModel | null;
  /** Why no compare is drawn where one would have been (CUL-1216), else null. */
  compareWithheld: FallingPairWithheld | null;
  lanes: SignalLanesModel | null;
  episodes: SignalScreenEpisodes | null;
  /** *Why this is a Signal* — the lines, in order. */
  why: string[];
  /** EN-10's *Around this* — the server's visit, trial and course lines, verbatim and in its
   *  order (`careContextLinesOf`); empty when the finding carries none (flag off, old cache). */
  context: string[];
  /** The Home card is plain text for these (S1); the screen carries the phone script. */
  safety: boolean;
  /** The not-eating register as the phone script needs it: withhold a falling vomit
   *  chronicity compare unless the facts answered "eating" (CUL-1216, fail closed). */
  withholdFallingVomit: boolean;
  /** The weekly bars' masked weeks and their caption (CUL-1440, D1); null when none is masked. */
  weeklyMask: { masked: boolean[]; caption: string | null } | null;
  /** The compare's masked windows and their caption (D1); null when neither is masked. */
  compareMask: { masked: [boolean, boolean]; caption: string | null } | null;
  /** The lanes' caption when a lane is masked (the lanes carry `masked` themselves). */
  lanesMaskCaption: string | null;
  /** The safety phone script's masking rows and compare gate (D3); null off EN-10's rule. */
  scriptMasking: PhoneScriptMasking | null;
  /** The counts the title and sentence were composed from, and whether the sentence stated the
   *  earlier window — null where the engine's words stand. Home's row reads THESE, never a
   *  second count (CUL-1569), so the door and the screen it opens state one number. */
  composed: { finding: CountedFinding; counts: SignalCounts; priorStated: boolean } | null;
  /** The strip's vomiting sentence exactly where *Why* prints it, else null (CUL-1569: the
   *  trial row's count line is the screen's, never the engine's 49-day pair beside it). */
  trialLineShown: string | null;
}

function plural(n: number, one: string, many = `${one}s`): string {
  return n === 1 ? one : many;
}

const SMALL_NUMBERS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];

/** "nine" up to twelve, then the numeral — the mock's "21, nine photographed". */
function smallNumber(n: number): string {
  return n >= 0 && n < SMALL_NUMBERS.length ? SMALL_NUMBERS[n] : String(n);
}

function indexOf(key: string): number {
  const i = localDayIndexOf(key);
  if (i == null) throw new Error(`signalScreen: not a day key: ${key}`);
  return i;
}

/** The episodes the gallery shows: every bout with a row inside the drawn weeks. `onset` is
 *  those that BEGAN there — what the chart counts; `carried` is the bout that began before the
 *  first drawn day and ran into it (CUL-1958): its photographed re-log is inside the window, so
 *  it keeps its tile, and the count line says it is not in the bars (Q12). Bouts never overlap,
 *  so at most one is carried. Bounded above by TODAY, the bound the buckets use: a mis-dated
 *  episode tomorrow is "dated after what is drawn" on the chart and must not be a tile (C-4 —
 *  the two counts partition; adversarial pass, B6). */
function episodesInWeeks(
  episodes: readonly SignalScreenEpisode[],
  weekly: WeeklyBucketsModel,
  today: string,
): { onset: SignalScreenEpisode[]; carried: SignalScreenEpisode[] } {
  const first = indexOf(weekly.firstKey);
  const last = Math.min(indexOf(weekly.lastKey), indexOf(today));
  const onset: SignalScreenEpisode[] = [];
  const carried: SignalScreenEpisode[] = [];
  for (const e of episodes) {
    const i = indexOf(e.dayKey);
    if (i >= first && i <= last) onset.push(e);
    else if (i < first && indexOf(e.endDayKey) >= first) carried.push(e);
  }
  return { onset, carried };
}

/**
 * Whether a finding is one Home is TRACKING (K2, CUL-1515): one whose episodes on this screen
 * ARE its evidence, so a calm read among them is "Part of a pattern" (`lib/incidentPattern.ts`).
 * An allowlist, exhaustive over the union, so a new type is a typecheck failure until someone
 * decides (the `leadTakesChartCard` shape). Every other gate is the loader's own (Home's
 * visibility stack, masking, an unsupported type).
 *
 *   • The frequency findings count every episode of the sign by the week, so every episode
 *     drawn is their evidence: worsening, burden, chronicity, a flat reflection, a trial pair
 *     that is not falling.
 *   • NOT a finding about improvement (an improving reflection, a falling trial pair): a fresh
 *     vomit is not "part of" a fall, and the door would open a screen saying the sign is
 *     down. n=1 never reassures, so the read keeps "Keep an eye out" (adversarial pass, F1).
 *   • NOT a timing finding, a correlation or a photo red flag: their claim is a time from a
 *     meal, an hour, a food or a photo finding, and the bars count episodes the claim never
 *     made (`leadTakesChartCard`'s own reading), so the drawn episodes are not their evidence
 *     (spec §4, "in the live finding's evidence set"; adversarial pass, F2).
 *   • NOT the stood-down line, which says Home stopped, nor intake decline (no episodes).
 *
 * The evidence is the DRAWN weeks, which can be wider than a finding's own window: a 7-day
 * burden is drawn over two weeks, and the screen reads episodes logged since the engine ran.
 * Both over-include on the louder side, under a finding of the same sign, and the record and
 * the gallery still agree because both read this one set (adversarial pass, round 2).
 */
export function findingTracksPattern(finding: SignalFinding): boolean {
  switch (finding.type) {
    case 'symptom_worsening':
    case 'symptom_burden':
    case 'symptom_chronicity':
      return true;
    case 'reflection':
      return finding.direction !== 'improving';
    case 'trial_response':
      return finding.comparisonDirection !== 'fewer_during_trial';
    case 'postprandial_timing':
    case 'timeofday_clustering':
    case 'empty_stomach_timing':
    case 'timing_story':
    case 'food_symptom_correlation':
    case 'incident_red_flag':
    case 'intake_decline':
    case 'weight_loss':
    case 'weight_recheck':
    case 'stood_down':
      return false;
    default: {
      const unknownType: never = finding;
      void unknownType;
      return false;
    }
  }
}

function galleryOf(
  inWeeks: { onset: readonly SignalScreenEpisode[]; carried: readonly SignalScreenEpisode[] },
  verdicts: SignalScreenInput['verdicts'],
  weeks: number,
  tracksPattern: boolean,
  chips: SignalScreenInput['chips'] = {},
): SignalScreenEpisodes {
  const shown = [...inWeeks.onset, ...inWeeks.carried];
  const photographed = shown
    .filter((e): e is SignalScreenEpisode & { photo: SignalScreenPhoto } => e.photo != null)
    .sort((a, b) => Date.parse(b.occurredAt) - Date.parse(a.occurredAt));
  const tiles: GalleryTile[] = photographed.map((e) => {
    // The tile names the record it opens (BRK-8): a bout whose photo sits on its re-log
    // says the re-log's time, which is the time that record's screen shows.
    const opened = e.openedAt ?? e.occurredAt;
    const d = new Date(opened);
    const day = Number.isNaN(d.getTime()) ? e.dayKey : toLocalDayKey(d);
    return {
      eventId: e.eventId,
      occurredAt: opened,
      dateWord: formatCalendarDate(day) ?? day,
      timeWord: Number.isNaN(d.getTime()) ? '' : formatTime(d),
      verdict: verdicts[e.eventId] ?? null,
      ...(chips[e.eventId] ? { chip: chips[e.eventId] } : {}),
      photo: e.photo,
      ...(e.boutIds ? { boutIds: [...e.boutIds] } : {}),
    };
  });
  const photoless: PhotolessEpisode[] = shown
    .filter((e) => e.photo == null)
    .map((e) => {
      const v = verdicts[e.eventId] ?? null;
      return { eventId: e.eventId, boutKey: boutKeyOf(e.eventId, e.boutIds), call: isCallDisplay(v) ? v : null };
    });
  const total = inWeeks.onset.length;
  const carriedIn = inWeeks.carried.length;
  const n = photographed.length;
  return {
    total,
    carriedIn,
    photographedCount: n,
    weeks,
    countLine: galleryCountLine(total, weeks, n, photoless, carriedIn),
    tiles,
    photoless,
    tracksPattern,
  };
}

/** A bout's rows as one key, the tile's own row among them. */
function boutKeyOf(eventId: string, boutIds: readonly string[] | undefined): string {
  return [...new Set([eventId, ...(boutIds ?? [])])].sort().join('|');
}

/**
 * "22 in these 8 weeks, nine photographed" and, where an episode with no photo was read as
 * a call, the escalations without a photo after it (CUL-1200, the PM's ruling (b)): the
 * gallery stays photos, and the line says what it cannot show. Each rule's calls are their
 * own clause, never summed (EN-3). Nothing is said when there are none: "none read as a
 * call" would be an all-clear the record cannot give (n=1 never reassures).
 */
export function galleryCountLine(
  total: number,
  weeks: number,
  photographedCount: number,
  photoless: readonly Pick<PhotolessEpisode, 'call'>[],
  /** Bouts that began before the first drawn week and ran into it (CUL-1958): tiles and
   *  photoless reads the bars do not count, so the line says so beside the bars' total. */
  carriedIn: number,
): string {
  // The count names its window (CUL-223: a display-window count spoken as a record fact
  // is the anti-pattern; adversarial pass, B8): these are the drawn weeks' episodes. A bout
  // that began earlier and ran in is said beside it, never added (the bars count onsets, Q12).
  // With nothing that began in the window, the carried bout is the line, and no "0" leads it:
  // a zero over masked weeks is the numeral D1 withholds (CUL-1440; the adversarial pass).
  const span = `${weeks} ${plural(weeks, 'week')}`;
  const scope =
    carriedIn > 0
      ? total === 0
        ? `A bout that began earlier ran into these ${span}`
        : `${total} in these ${span}, and a bout that began earlier ran into them`
      : `${total} in these ${span}`;
  const parts = [photographedCount === 0 ? `${scope}, none photographed` : `${scope}, ${smallNumber(photographedCount)} photographed`];
  let earlier = 0;
  let tiered = 0;
  for (const p of photoless) {
    if (p.call === null) continue;
    if (TIER_WORDS[p.call].rule === 'earlier') earlier += 1;
    else tiered += 1;
  }
  if (earlier > 0) parts.push(`${smallNumber(earlier)} read as ${TIER_WORDS.worth_a_call.readAs} with no photo`);
  if (tiered > 0) parts.push(`${smallNumber(tiered)} read as ${TIERED_CALLS_READ_AS} with no photo`);
  return parts.join(', ');
}

// ── Why this is a Signal ──────────────────────────────────────────────────────

/** "Sep 9–12" for a contiguous run of days, "Sep 9" for one, else "on 4 days between Sep 9
 *  and Sep 20" — the dates the record holds, never a course the record did not log. */
export function doseDatesPhrase(dayKeys: readonly string[]): string {
  const idxs = [...new Set(dayKeys)].map(indexOf).sort((a, b) => a - b);
  const first = dayKeyFromIndex(idxs[0]);
  const last = dayKeyFromIndex(idxs[idxs.length - 1]);
  const firstWord = formatCalendarDate(first) ?? first;
  const lastWord = formatCalendarDate(last) ?? last;
  if (idxs.length === 1) return firstWord;
  const contiguous = idxs[idxs.length - 1] - idxs[0] === idxs.length - 1;
  if (contiguous) {
    // "Sep 9–12" inside one month; "Sep 29–Oct 2" across one.
    const sameMonth = first.slice(0, 7) === last.slice(0, 7);
    return sameMonth ? `${firstWord}–${last.slice(8).replace(/^0/, '')}` : `${firstWord}–${lastWord}`;
  }
  return `on ${idxs.length} days between ${firstWord} and ${lastWord}`;
}

function lowerFirst(s: string): string {
  return s.length === 0 ? s : s[0].toLowerCase() + s.slice(1);
}

/**
 * An owner-typed label (a drug, a food) made safe for a Signal line: a strength or a
 * percentage token ("Baytril 2.5%", "Weruva 95% Chicken") is REMOVED rather than the
 * whole line dropped. The B-733 rule dropped the med-context line on a benign card as
 * decoration; here the line is the confounder disclosure Dr. Chen conditioned round 3
 * on, and "95%" foods and "2.5%" injectables are ordinary names — a better-than-the-rule
 * case (adversarial pass, B5). Null only when the repaired label still trips the screen.
 */
export function safeLabel(label: string | null | undefined): string | null {
  const stripped = (label ?? '')
    .replace(/\s*\d+(?:[.,]\d+)?\s*%/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  if (!stripped || hasBannedSignalVocabulary(stripped)) return null;
  return stripped;
}

/**
 * The medication lines: one per drug dosed inside either compare window, dated from the
 * record. Which window is said ("the trial's 55 days" / "the 55 days before it" / "both
 * windows"), because a course that straddles the start is a different fact from one
 * inside the trial. A line that trips the guardrail screen (a "%" in a drug name — the
 * med-context line's precedent, B-733) is dropped, never rendered.
 */
export function medicationLines(input: SignalScreenInput): string[] {
  // A correlation names no window of the screen's (CUL-1218): its matched days span the
  // engine's 180-day read, so "inside the recent 28 days" would name a window the finding
  // never counted and miss a dose on a matched day months back. No lines, never wrong ones.
  if (input.cached.finding.type === 'food_symptom_correlation') return [];
  const [before, during] = medicationWindowSpec(input);
  const beforeStart = indexOf(before.startDay);
  const beforeEnd = beforeStart + before.days - 1;
  const duringStart = indexOf(during.startDay);
  const end = duringStart + during.days - 1;
  const byDrug = new Map<string, { before: string[]; during: string[] }>();
  for (const d of input.doses) {
    const label = safeLabel(d.drugLabel);
    if (!label) continue;
    const i = indexOf(d.dayKey);
    // Membership in each window, tested on its own: past the cap the two are apart, and a
    // dose in the gap between them is in neither window the lines name.
    const inBefore = i >= beforeStart && i <= beforeEnd;
    const inDuring = i >= duringStart && i <= end;
    if (!inBefore && !inDuring) continue;
    const entry = byDrug.get(label) ?? { before: [], during: [] };
    (inDuring ? entry.during : entry.before).push(d.dayKey);
    byDrug.set(label, entry);
  }
  const lines: string[] = [];
  for (const [label, days] of byDrug) {
    const all = [...days.before, ...days.during];
    const where =
      days.before.length > 0 && days.during.length > 0
        ? 'across both windows'
        : days.during.length > 0
          ? `inside ${lowerFirst(during.label)}`
          : `inside ${lowerFirst(before.label)}`;
    const line = `${label} was given ${doseDatesPhrase(all)}, ${where}.`;
    if (!hasBannedSignalVocabulary(line)) lines.push(line);
  }
  return lines;
}

/**
 * The two windows the medication lines name. Off a trial, or on one under the compare floor,
 * the screen's own compare windows. On a running trial the windows the printed trial sentence
 * counts (CUL-1216, BRK-5): the strip's fixed baseline immediately before the trial
 * (`TRIAL_RESPONSE_COUNTS_DEFAULTS.baselineDays`, 49) and the trial's own days — so a drug is
 * named exactly when it was dosed inside a window the reader is told about. The trial window
 * is anchored on the day counter, as every Signal surface's is, and capped at
 * `MAX_COMPARE_DAYS` so its dates stay inside the last year (C-19); past the cap it names
 * "the trial's last N days".
 */
export function medicationWindowSpec(input: Pick<SignalScreenInput, 'cached' | 'today' | 'trial'>): [SignalWindowSpec, SignalWindowSpec] {
  const trial = input.trial;
  if (trial && !trialTooYoungToCompare(trial)) {
    const todayIdx = indexOf(input.today);
    const run = Math.max(1, Math.floor(trial.dayCounter));
    const trialStart = todayIdx - run + 1;
    const days = Math.min(run, MAX_COMPARE_DAYS);
    const baseline = TRIAL_RESPONSE_COUNTS_DEFAULTS.baselineDays;
    return [
      { label: `The ${baseline} days before the trial`, startDay: dayKeyFromIndex(trialStart - baseline), days: baseline },
      {
        label: days < run ? `The trial's last ${days} days` : `The trial's ${days} ${plural(days, 'day')}`,
        startDay: dayKeyFromIndex(todayIdx - days + 1),
        days,
      },
    ];
  }
  return signalCompareSpec(input.cached.finding, input.today, input.trial);
}

/** "Day 55 of 56 on Royal Canin Selected Protein PR." — never completion language at N ≥ M
 *  (the medication-duration rule D7, applied to the trial); past the window, the shipped
 *  strip's own words. */
export function trialLine(trial: SignalTrialWindow): string {
  const food = safeLabel(trial.foodLabel);
  const on = food ? ` on ${food}` : '';
  const over = trial.dayCounter - trial.targetDays;
  if (trial.targetDays > 0 && over > 0) {
    return `Day ${trial.dayCounter} — ${over} ${plural(over, 'day')} past the window you set${on}.`;
  }
  return trial.targetDays > 0 ? `Day ${trial.dayCounter} of ${trial.targetDays}${on}.` : `Day ${trial.dayCounter}${on}.`;
}

/**
 * Why a compare the screen would have drawn is not drawn (CUL-1216). Counts are never
 * adjudicated here; the line says which fact stops the two from being read side by side,
 * and it is TRUE of the record it describes (adversarial pass, F5): the density line names
 * the window that was logged less, whichever it is. The days it names are the gate's
 * (`gateLogged`), the days that could have shown this sign. `not_eating_unknown` never
 * claims the pet is not eating: it says the app could not check.
 */
export function compareWithheldLine(
  reason: FallingPairWithheld,
  petName: string,
  compare: CompareWindowsModel,
  gateLogged: readonly [number, number],
): string {
  const n = compare.windows[0].days;
  const [a, b] = gateLogged;
  const logged = `Two windows of ${n} ${plural(n, 'day')}, with symptoms or meals logged on ${a} and ${b} of them.`;
  switch (reason) {
    case 'not_eating':
      return `The record says ${petName} hasn't been eating normally, so the vomiting counts aren't compared here. Less in the stomach can mean fewer episodes on its own.`;
    case 'not_eating_unknown':
      return `We couldn't check how ${petName} has been eating, so the vomiting counts aren't compared here. Less in the stomach can mean fewer episodes on its own.`;
    case 'thin':
      return `${logged} That's too few logged days to compare their counts.`;
    case 'density':
      return b < a
        ? `${logged} The recent one was logged on fewer days, so their counts aren't compared here: fewer logged days can look like fewer episodes on their own.`
        : `${logged} Logged that unevenly, their counts aren't compared here.`;
  }
}

/** The mock's §03 block, composed: the shipped why, the compare stated as counts and
 *  disclaimed (benign findings only — CUL-1216, BRK-39), or the reason it is withheld, or on
 *  a running trial the strip's own sentence; a falling reflection's density line and the
 *  mid-trial adjacency; the medication inside the windows; the diet line. */
export function whyLines(
  input: SignalScreenInput,
  compare: CompareWindowsModel | null,
  withheld: { reason: FallingPairWithheld; compare: CompareWindowsModel; gateLogged: readonly [number, number] } | null = null,
  /** The drawn compare's masking (CUL-1440): its caption replaces "Compared as counts", because
   *  two windows beside a drug that can hide the sign are not a before and after (D2). */
  compareMask: { masked: [boolean, boolean]; caption: string | null } | null = null,
  /** The sentence was composed from the chart (`countsMayCompose`). */
  composed: boolean = false,
): string[] {
  const { finding } = input.cached;
  // A composed sentence carries the chart's numbers (GC-4); the server's evidence restated the
  // engine's, so *Why* says instead what a bar and an episode are. Where the engine's sentence
  // stands, its own evidence stands with it.
  const lines: string[] = [composed ? countedUnitLine() : evidenceLessLost(finding, input.petName, input.nowMs)];
  // A correlation's own window (CUL-1218): the matched days above come from the engine's
  // whole read, which the payload does not carry and nothing else on the screen states. No
  // chart sits under it to disagree — a correlation draws none (`signalChartSymptomOf`).
  if (finding.type === 'food_symptom_correlation') lines.push(correlationWindowLine(input.petName));
  // CUL-1576, ruled (a): the burden card counts each logged vomit (a run of five in an afternoon
  // is what it exists to catch), while the bars on its screen count 3-hour episodes. Each count
  // names its unit (C-3), so the two numbers are never read as one.
  if (finding.type === 'symptom_burden') lines.push(burdenUnitLine());
  // A falling reflection's own extras (SR-5), which the shipped card draws in its expand and
  // this screen had dropped: the engine's density line (disclosure or withheld) and, on a
  // running trial, the adjacency line. Falling-only, as on the card.
  const reflection = finding.type === 'reflection' ? reflectionExpandedExtras(finding, input.trial != null) : null;
  if (reflection?.densityLine) lines.push(reflection.densityLine);
  if (withheld) {
    // The engine's WITHHELD line already says the week pair is not compared; a second
    // density sentence would say it twice. Only that line: the engine's comparable
    // disclosure ("Counted from days you logged…") is not a reason, and beside it the
    // withheld compare still owes its own (adversarial pass, F4).
    const engineSaidIt = withheld.reason === 'density' && reflection?.densityLine === DENSITY_WITHHELD;
    if (!engineSaidIt) lines.push(compareWithheldLine(withheld.reason, input.petName, withheld.compare, withheld.gateLogged));
  } else if (compare) {
    const [a, b] = compare.windows;
    const n = a.days;
    // The logged days are NAMED in the sentence, both windows, always (S2: the control
    // side is present where the claim is; C-3: "two windows of 55 days" beside a partial
    // enumeration is a claim about the enumeration). A diligent baseline against a
    // drifting trial — 19 over 55 logged days vs 5 over 16, one rate — reads as a 4×
    // improvement from the bars alone; the sentence is where the reader learns why not
    // (adversarial pass, B3). Naming the asymmetry is not the word "fairly".
    const logged = `Two windows of ${n} ${plural(n, 'day')}, with symptoms or meals logged on ${a.loggedCount} and ${b.loggedCount} of them.`;
    lines.push(
      compareMask?.caption
        ? `${logged} ${withClause(compareMask.caption, "so they aren't a before and after")}`
        : `${logged} Compared as counts, not a verdict on how ${input.petName} is doing.`,
    );
  } else if (trialTooYoungToCompare(input.trial)) {
    // The floor, said (B1): no compare below `MIN_COMPARE_DAYS` days on the diet.
    lines.push(
      `${trialDayWord(input.trial as SignalTrialWindow)} — fewer than ${MIN_COMPARE_DAYS} days in, so there is no before-and-during compare yet.`,
    );
  } else if (
    input.trial &&
    input.trialVomitingLine &&
    finding.priorityClass !== 'safety' &&
    signalSymptomOf(finding) === 'vomit'
  ) {
    // On a running trial the one before/during statement is the strip's, verbatim — and
    // nothing when the strip withholds it (the trial screen's T-1 shape). A vomiting finding
    // only (it is a vomiting sentence), and never on a safety screen, whose one compare is
    // the engine's, in its phone script (BRK-39).
    lines.push(input.trialVomitingLine);
  }
  if (input.trial && input.trialGap && signalSymptomOf(finding) === 'vomit') lines.push(input.trialGap);
  if (reflection?.trialAdjacency) lines.push(reflection.trialAdjacency);
  lines.push(...medicationLines(input));
  if (input.trial) {
    lines.push('A diet change is one of several things that can move this.');
    lines.push(trialLine(input.trial));
  }
  return lines.filter((l) => l.trim().length > 0 && !hasBannedSignalVocabulary(l));
}

/** Leads *Why* where its own words lost a number that could not be read (CUL-3615). */
export const NUMBERS_LOST_LINE = "Part of this couldn't be read, so some of its numbers are left out.";

/** The evidence with only what could not be read left out: every other sentence, its ask among them,
 *  stays, and a fact the words drop whole is said without its number. */
function evidenceLessLost(marked: SignalFinding, petName: string, nowMs: number | undefined): string {
  const whole = evidenceText(marked, petName, nowMs);
  const kept = sentencesLessLost(marked, whole, petName);
  const floorLost = marked.type === 'intake_decline' && marked.trigger === 'sustained_refusal' && marked.sustainedRefusal != null && sustainedRefusalOf(marked) === null;
  const claim = floorLost ? signalTitle(marked, null) : '';
  const vomited = refusalVomitLessLost(marked);
  if (kept === whole && !floorLost && !vomited) return whole;
  const bare = `${petName} vomited soon after turning down a meal.`;
  const said = vomited ? `${petName} ${vomited}.` : '';
  return [
    NUMBERS_LOST_LINE,
    /^Refused/.test(claim) ? `${petName} ${claim[0].toLowerCase()}${claim.slice(1)}.` : '',
    vomited ? kept.replace(bare, () => said) : kept,
    vomited && !kept.includes(bare) ? `${said} ${REFUSAL_VET_TAIL}` : '',
  ].filter(Boolean).join(' ');
}

/** The burden screen's two units, in words (CUL-1576 (a)). */
export function burdenUnitLine(): string {
  const h = DEFAULT_MEAL_TIMING_CONFIG.episodeGapHours;
  return `This card counts each vomit logged. The bars count episodes: vomits logged within ${h} hours of each other count as one.`;
}

/** Where a correlation's matched days come from: the engine's read (`CORRELATION_LOOKBACK_DAYS`). */
export function correlationWindowLine(petName: string): string {
  return `The pattern comes from the last ${CORRELATION_LOOKBACK_DAYS} days of ${petName}'s logs.`;
}

/** "Day 2 of the trial" — the floor line's opening. */
function trialDayWord(trial: SignalTrialWindow): string {
  return `Day ${trial.dayCounter} of the ${lowerFirst(trial.identity)}`;
}

/**
 * Whether the screen's first chart is the timing lanes (CUL-1270 · D2 = a): the finding
 * CLAIMS a time-from-a-meal, so the lanes are its evidence and lead; the weekly bars move
 * below the sentence. A recurrence or a frequency finding claims weeks, so its bars lead.
 * The clock-band finding claims an hour of the day, which the lanes do not draw, so it keeps
 * the bars first. No lanes to draw (a symptom the engine does not time) — the bars lead.
 */
export function screenLeadsWithLanes(model: Pick<SignalScreenModel, 'finding' | 'lanes'>): boolean {
  if (!model.lanes) return false;
  const t = model.finding.type;
  return t === 'postprandial_timing' || t === 'empty_stomach_timing' || t === 'timing_story';
}

// ── The builder (pure) ────────────────────────────────────────────────────────

export function buildSignalScreenModel(given: SignalScreenInput): SignalScreenModel {
  // A number that cannot be read places no window and is never printed (CUL-3615).
  const input = { ...given, cached: { ...given.cached, finding: withLostMarked(given.cached.finding) } };
  const { finding } = input.cached;
  const symptom = signalChartSymptomOf(finding);
  const noun = symptom ? symptomWord(symptom) : null;
  const identity = foldIdentity(finding);
  const safety = finding.priorityClass === 'safety';
  const title = signalTitle(finding, input.trial);

  if (!symptom) {
    return {
      identity,
      finding: given.cached.finding,
      title,
      // A red-flag call now past its first day is dated at the clock (PR-30c); every other
      // card keeps the server's sentence verbatim.
      // CUL-2680 (pass 2, B1): an intake card past D3 since its run says the floor's sentence.
      sentence: intakeSentenceAt(finding, input.petName, incidentRedFlagSentenceAt(finding, input.petName, input.cached.text, input.nowMs), input.nowMs),
      countedAt: null,
      scriptFinding: finding,
      scriptCounting: null,
      noun,
      weekly: null,
      weekLine: null,
      compare: null,
      compareWithheld: null,
      lanes: null,
      episodes: null,
      why: whyLines(input, null),
      context: careContextLinesOf(finding),
      safety,
      withholdFallingVomit: input.notEating !== false,
      weeklyMask: null,
      compareMask: null,
      lanesMaskCaption: null,
      scriptMasking: scriptMaskingOf(input, false),
      composed: null,
      trialLineShown: null,
    };
  }

  const episodeDays = input.episodes.map((e) => e.dayKey);
  const windows = {
    finding,
    today: input.today,
    trial: input.trial,
    episodeDays,
    boutSpans: boutSpansOfEpisodes(input.episodes),
    loggedDays: input.loggedDays,
    recordStart: input.recordStart,
  };
  const weekly = signalWeeks(windows);
  const gate = { finding, symptom, notEating: input.notEating, gateLoggedDays: input.gateLoggedDays };
  // THE ONE DRAWN COMPARE (CUL-1216). None on a SAFETY finding: its compare is the engine's,
  // in the phone script, over the engine's windows and denominator — drawing a second one
  // over local windows counted one population two ways (BRK-39). None on a running trial:
  // the screen's windows grew a baseline with the trial, counted looks as logged days and
  // carried none of the strip's gates, so the strip's own sentence stands in (BRK-5, PM
  // ruling (a)); a drawn trial compare is CUL-1308's question. Otherwise the halves of the
  // lookback, withheld when the pair falls and may not be read (BRK-4 / BRK-6).
  const trialCompares = input.trial != null && !trialTooYoungToCompare(input.trial);
  // The compare's strips count the GATE's days (CUL-1212): a window's "logged" beside a
  // comparison is the comparison-gate question ("could this window have caught the sign"),
  // the set its withheld line already names — never the bars' coverage ticks, where a dose
  // or a weight counts. `signalCompare` returns null where no compare is drawn at all.
  const drawable =
    safety || trialCompares || trialTooYoungToCompare(input.trial) || input.gateUnanswered
      ? null
      : signalCompare({ ...windows, loggedDays: input.gateLoggedDays });
  const specs = signalCompareSpec(finding, input.today, input.trial);
  const withheldReason = drawable ? compareWithheld(drawable, specs, gate) : null;
  const compare = withheldReason ? null : drawable;
  const withheld =
    withheldReason && drawable
      ? { reason: withheldReason, compare: drawable, gateLogged: compareGateCounts(specs, input.gateLoggedDays) }
      : null;
  const lineWithheld = weekLineWithheld(weekly, { ...gate, trial: input.trial, trialUnanswered: input.trialUnanswered });
  // The lanes time against meals, which the engine does for vomiting only (the shipped
  // panel's symptom); a cough has no "minutes after eating".
  const laneEpisodes = input.episodes.map((e) => ({ dayKey: e.dayKey, minutesSinceMeal: e.minutesSinceMeal }));
  // CUL-1440 (D4): a masking course that started inside the trial's lane splits it, and every
  // lane whose dates a span touches is hatched. Null masking: exactly the lanes as before.
  const laneMasking = input.masking
    ? {
        split: laneSplitOf(input.masking, finding, input.today, input.trial),
        laneMasked: (from: string, to: string) => touches(input.masking, from, to),
      }
    : {};
  const split =
    symptom === TIMING_SYMPTOM_TYPE
      ? signalLanes({ finding, today: input.today, trial: input.trial, episodes: laneEpisodes, ...laneMasking })
      : null;
  // The two trial lanes ("Before the trial · In the trial") are a before/during pair too,
  // over the screen's own windows (adversarial pass, F2). They stay split where they show
  // the timing shape on a flat or rising count; on a safety screen (one compare, the
  // engine's — BRK-39) and wherever the in-trial lane holds FEWER episodes (the pair ruling
  // (a) and the not-eating gate withhold), they are one undivided lane over the lookback.
  // With a masking course splitting the trial's lane there are three lanes; "the in-trial
  // lane" is then every lane after the first, summed, so the ruling reads the same question.
  const inTrialTotal = split ? split.lanes.slice(1).reduce((a, l) => a + l.total, 0) : 0;
  const undivide = split != null && split.lanes.length >= 2 && (safety || inTrialTotal < split.lanes[0].total);
  const lanes = undivide
    ? signalLanes({ finding, today: input.today, trial: input.trial, episodes: laneEpisodes, undivided: true, laneMasked: laneMasking.laneMasked })
    : split;
  const inWeeks = episodesInWeeks(input.episodes, weekly, input.today);
  // GC-4 (CUL-1217): a frequency claim's title and sentence are the chart's own numbers, read
  // off the bars just built, so the two cannot disagree, but for a chronicity's weeks where the
  // engine counted more (`statedCounts`). Every other type keeps the server's.
  // Escalate-only (`countsMayCompose`): the chart's numbers speak only where none is lower than
  // the engine's and no masking span touches their windows; otherwise the engine's sentence
  // stands, dated, and the line under it says the bars count the record as it is now.
  const counted = isCountedFinding(finding) ? finding : null;
  const counts = counted ? signalCountsOf(counted, weekly, input.episodes, input.today) : null;
  const composed =
    counted &&
    counts &&
    countsMayCompose(counted, counts, {
      maskTouched: touches(input.masking, composedWindowStart(counted, weekly), input.today),
      elapsedDays: input.generatedOn ? Math.max(0, indexOf(input.today) - indexOf(input.generatedOn)) : 0,
    })
      ? { finding: counted, counts: statedCounts(counted, counts) }
      : null;
  const scriptMasking = scriptMaskingOf(input, composed != null);
  const priorStated = composed ? countedPriorStated(composed.finding, composed.counts, lineWithheld != null) : true;
  const why = whyLines(input, compare, withheld, compare ? compareMaskOf(input.masking, compare, specs) : null, composed != null);

  return {
    identity,
    finding: given.cached.finding,
    title: composed ? countedTitle(composed.finding, composed.counts) : title,
    // CUL-2680: an intake card past D3 since its run says the floor's sentence (`intakeSentenceAt`).
    sentence: composed ? countedSentence(composed.finding, composed.counts, input.petName, lineWithheld != null) : intakeSentenceAt(finding, input.petName, input.cached.text, input.nowMs),
    countedAt: composed
      ? countedAtLine(input.countedAtMs)
      : counted
        ? engineCountedAtLine(input.generatedAtMs, input.countedAtMs)
        : null,
    scriptFinding: composed ? countedScriptFinding(composed.finding, composed.counts) : finding,
    scriptCounting: composed
      ? composedScriptCounting(composed.finding, composed.counts, weekly, episodeDays)
      : counted
        ? { kind: 'engine', raisedOn: input.generatedAtMs != null && Number.isFinite(input.generatedAtMs) ? toLocalDayKey(new Date(input.generatedAtMs)) : null }
        : null,
    noun,
    weekly,
    weekLine: weekLine(weekly, lineWithheld != null),
    compare,
    compareWithheld: withheldReason,
    lanes,
    // A masked record with nothing in the drawn weeks prints no "0 in these 5 weeks" (CUL-1440,
    // the adversarial pass): the gallery's count line is a count over those weeks too.
    episodes:
      inWeeks.onset.length === 0 && inWeeks.carried.length === 0 && weeklyMaskOf(input.masking, weekly, input.today)
        ? null
        : galleryOf(inWeeks, input.verdicts, weekly.weeks.length, findingTracksPattern(finding), input.chips),
    why,
    context: careContextLinesOf(finding),
    safety,
    withholdFallingVomit: input.notEating !== false,
    weeklyMask: weeklyMaskOf(input.masking, weekly, input.today),
    compareMask: compare ? compareMaskOf(input.masking, compare, specs) : null,
    lanesMaskCaption: lanesMaskCaptionOf(input.masking, lanes, input.today),
    // A composed script drops its earlier-window row wherever the sentence did (a fall under a
    // safety card, a zero, a withheld pair), so the script read aloud never prints a fall the
    // sentence above it held back.
    scriptMasking:
      composed && !priorStated
        ? { rows: scriptMasking?.rows ?? [], withholdCompare: true, recentOnly: false }
        : scriptMasking,
    composed: composed ? { ...composed, priorStated } : null,
    trialLineShown: input.trialVomitingLine != null && why.includes(input.trialVomitingLine) ? input.trialVomitingLine : null,
  };
}

/**
 * The composed script's counting (CUL-1570 · GC-4 PR 3). *First logged* is the earlier of the
 * phone's first episode of this sign and the engine's onset: the engine's onset is the first
 * episode inside its own lookback, so on its own it understates how long a course has run when
 * there is backfill before it; the phone alone may not yet hold another device's oldest rows.
 * The earlier of the two can only make the course older, never younger (escalate-only, as the
 * counts are). The engine's onset is an instant (the first episode's time); the phone holds the
 * same row, so both read on the same local day.
 */
function composedScriptCounting(
  finding: CountedFinding,
  counts: SignalCounts,
  weekly: WeeklyBucketsModel,
  episodeDays: readonly string[],
): PhoneScriptCounting {
  let first: string | null = null;
  for (const k of episodeDays) if (first == null || indexOf(k) < indexOf(first)) first = k;
  if (finding.type === 'symptom_chronicity') {
    const onset = new Date(finding.firstOnsetIso);
    const onsetDay = Number.isNaN(onset.getTime()) ? null : toLocalDayKey(onset);
    if (onsetDay && (first == null || indexOf(onsetDay) < indexOf(first))) first = onsetDay;
  }
  return { kind: 'composed', firstLoggedDay: first, lookbackStart: composedWindowStart(finding, weekly), lookbackWeeks: counts.lookbackWeeks };
}

// ── The masking (CUL-1440) ────────────────────────────────────────────────────
// Every chart keeps its marks inside a masking span and drops only a zero's numeral (D1); a
// sentence that compares two windows goes quiet on a fall beside one (D2). The rules and the
// words are `lib/screenMasking.ts`'s; these place them on this screen's windows.

function lastDrawnDay(endKey: string, today: string): string {
  return indexOf(endKey) > indexOf(today) ? today : endKey;
}

/** The weeks a span touches, and the words under the bars. Null when none is touched. */
export function weeklyMaskOf(
  m: ScreenMasking | null,
  weekly: WeeklyBucketsModel,
  today: string,
): { masked: boolean[]; caption: string | null } | null {
  if (!m) return null;
  const masked = weekly.weeks.map((w) => touches(m, w.startKey, lastDrawnDay(w.endKey, today)));
  if (!masked.some(Boolean)) return null;
  const zeroWithheld = weekly.weeks.some((w, i) => masked[i] && w.count === 0);
  const caption = maskCaption(m, weekly.firstKey, lastDrawnDay(weekly.weeks[weekly.weeks.length - 1].endKey, today), {
    zeroWithheld,
    unit: 'week',
  });
  return { masked, caption };
}

/** The compare's masked windows and the words under it. Null when neither is touched. */
export function compareMaskOf(
  m: ScreenMasking | null,
  compare: CompareWindowsModel,
  specs: readonly [SignalWindowSpec, SignalWindowSpec],
): { masked: [boolean, boolean]; caption: string | null } | null {
  if (!m) return null;
  const endOf = (w: SignalWindowSpec) => dayKeyFromIndex(indexOf(w.startDay) + w.days - 1);
  const masked: [boolean, boolean] = [touches(m, specs[0].startDay, endOf(specs[0])), touches(m, specs[1].startDay, endOf(specs[1]))];
  if (!masked[0] && !masked[1]) return null;
  return { masked, caption: maskCaption(m, specs[0].startDay, endOf(specs[1]), { zeroWithheld: false, unit: 'window' }) };
}

/** The words under the lanes when one is hatched. */
function lanesMaskCaptionOf(m: ScreenMasking | null, lanes: SignalLanesModel | null, today: string): string | null {
  if (!m || !lanes || !lanes.lanes.some((l) => l.masked === true)) return null;
  const hatched = lanes.lanes.filter((l) => l.masked === true && l.window != null);
  if (hatched.length === 0) return null;
  const zeroWithheld = hatched.some((l) => l.total === 0 || l.bucketCounts.includes(0));
  const from = hatched.map((l) => (l.window as { startDay: string }).startDay).sort()[0];
  const to = hatched.map((l) => (l.window as { endDay: string }).endDay).sort().reverse()[0];
  return maskCaption(m, from, lastDrawnDay(to, today), { zeroWithheld, unit: 'lane' });
}

/** Where the trial's lane splits: the first masking COURSE that started inside the trial and
 *  on or before today (D4). A visit never splits a lane; its span only hatches one. */
function laneSplitOf(
  m: ScreenMasking,
  finding: SignalFinding,
  today: string,
  trial: SignalTrialWindow | null,
): { day: string; drug: string } | null {
  if (!trial || m.unreadable) return null;
  const during = signalCompareSpec(finding, today, trial)[1];
  const from = indexOf(during.startDay);
  const to = indexOf(today);
  for (const span of m.spans) {
    if (span.kind !== 'course') continue;
    if (span.fromDay > from && span.fromDay <= to) {
      return { day: dayKeyFromIndex(span.fromDay), drug: courseLabel(span.course.course) };
    }
  }
  return null;
}

/** The script's comparing row needs a number that cannot be read (CUL-3615): one it prints or, where the
 *  screen checks for a drug that hides the sign, the window that says which days to check. */
function scriptCompareLost(f: SignalFinding, masked: boolean): boolean {
  if (f.type === 'symptom_chronicity') return f.compare != null && (typeof f.compare !== 'object' || holdsLost(f.compare));
  if (f.type !== 'symptom_worsening') return false;
  const pair = f.trigger === 'more_days' ? [f.currentDays, f.priorDays] : [f.currentCount, f.priorCount];
  return pair.some(Number.isNaN) || (masked && Number.isNaN(f.windowDays));
}

/** The safety phone script's masking (D3): the rows naming each span on board, and whether its
 *  comparing row must stay quiet. The engine counted the script's windows at `generatedOn`; with
 *  no date, today stands in and the windows widen by a day toward it. */
function scriptMaskingOf(input: SignalScreenInput, composed: boolean): PhoneScriptMasking | null {
  const m = input.masking;
  const f = input.cached.finding;
  // A composed script compares the phone's own weeks, which no span touches (`countsMayCompose`).
  if (scriptCompareLost(f, m != null)) return { rows: m ? maskScriptRows(m, input.today) : [], withholdCompare: !composed, recentOnly: false };
  if (!m) return null;
  const anchor = input.generatedOn ?? input.today;
  const slack = input.generatedOn ? 0 : 1;
  let mode: EngineCompareMode = 'show';
  if (f.type === 'symptom_chronicity' && f.compare) {
    const h = f.compare.halfDays;
    // The halves are instant windows ending at the run; one day of slack each way places them
    // on the calendar without ever narrowing what they cover.
    mode = engineCompareMode(
      m,
      { fromKey: keyMinus(anchor, h + 1), toKey: input.today, count: f.compare.recentCount },
      { fromKey: keyMinus(anchor, 2 * h + 1 + slack), toKey: keyMinus(anchor, h - 1), count: f.compare.priorCount },
    );
  } else if (f.type === 'symptom_worsening') {
    // `windowDays` is EACH window's length (detection.ts: current [now − 7d, now), prior
    // [now − 14d, now − 7d)), not the pair's: the adversarial pass caught half-width windows.
    const w = Math.max(1, Math.floor(f.windowDays));
    const days = f.trigger === 'more_days';
    mode = engineCompareMode(
      m,
      { fromKey: keyMinus(anchor, w + 1), toKey: input.today, count: days ? f.currentDays : f.currentCount },
      { fromKey: keyMinus(anchor, 2 * w + 1 + slack), toKey: keyMinus(anchor, w - 1), count: days ? f.priorDays : f.priorCount },
    );
  }
  return { rows: maskScriptRows(m, input.today), withholdCompare: mode !== 'show', recentOnly: mode === 'recent_only' };
}

// ── The loader ────────────────────────────────────────────────────────────────

export type SignalScreenLoad =
  | {
      status: 'ready';
      model: SignalScreenModel;
      petName: string;
      /** Set when the finding came from the last row this process read because the network
       *  read failed (CUL-1219, GAP-7): the line that says how old the sentence is. Null on
       *  a live read. */
      asOfLine: string | null;
      /** Set when the phone's copy of the reads could not be read (CUL-1198): every tile
       *  says "No read yet" because nobody could look. `carryTileRoses` keeps the roses
       *  the screen already drew. */
      verdictsUnanswered?: boolean;
    }
  /** No cache row for this pet, or the finding is no longer in it. */
  | { status: 'missing'; petName: string }
  /** The finding is in the cache and this build has no title rule for its type (CUL-1218,
   *  G10 extended): refused, never a blank screen titled "Signal". Never "missing" — the
   *  finding has not gone anywhere. */
  | { status: 'unsupported'; petName: string }
  /** The finding is in the cache and Home withholds it: a falling vomit pair over a pet that
   *  may not be eating (TS-9 · CUL-1305). Never "missing": that would read as "it stopped". */
  | { status: 'withheld'; petName: string }
  /** The finding's OWN sentence compares a window a masking span touches (CUL-1440): a trial
   *  pair, a falling reflection or a stood-down line beside a drug that can hide the sign. Set
   *  aside, with the drug named, never "missing" (it has not stopped). */
  | { status: 'set_aside'; petName: string; lines: string[] };

/** The unsupported state's copy (CUL-1218): true, and no promise the app cannot keep. */
export const UNSUPPORTED_LINE = "I can't show this kind of signal yet.";

/** The withheld state's copy (TS-9 · CUL-1305). Why it is set aside, in plain words, and the
 *  shipped health backstop as the next step; never a count, never a direction as good news. */
export function withheldLines(petName: string): string[] {
  return [
    `This one is set aside while ${petName} may not be eating. Fewer vomits from an empty stomach isn't a sign of getting better.`,
    `If you're worried about ${petName}, your vet is the best call.`,
  ];
}

const vetLine = (petName: string): string => `If you're worried about ${petName}, your vet is the best call.`;

/** A card that lost a part, set aside without saying which way it went. */
const partUnreadLines = (petName: string): string[] => ["Part of this couldn't be read, so it is set aside for now.", vetLine(petName)];

interface EpisodeRow {
  id: string;
  occurred_at: string;
  occurred_at_confidence: string | null;
}

interface AttachmentRow {
  event_id: string;
  local_uri: string | null;
  storage_path: string;
}

interface DoseRow {
  occurred_at: string;
  generic_name: string | null;
  brand_name: string | null;
}

/** The finding's episodes from the local record, collapsed, with attachments and — for
 *  vomiting — the minutes since the preceding meal through the one timing predicate. */
export async function readSignalEpisodes(petId: string, symptomType: string): Promise<SignalScreenEpisode[]> {
  const db = getDb();
  const rows = await db.getAllAsync<EpisodeRow>(
    `SELECT id, occurred_at, occurred_at_confidence FROM events
     WHERE pet_id = ? AND event_type = ? AND deleted_at IS NULL`,
    [petId, symptomType],
  );
  // `confidence` is the key `compareOnsets` reads, so a same-instant seen + found pair
  // opens on the found row here as it does on Home and in the engine (CUL-1230).
  const stamped = rows
    .map((r) => ({
      ...r,
      ms: Date.parse(r.occurred_at),
      confidence: (r.occurred_at_confidence as OnsetConfidence | null) ?? null,
    }))
    .filter((r) => Number.isFinite(r.ms));
  const episodes = collapseEpisodes(stamped, DEFAULT_MEAL_TIMING_CONFIG.episodeGapHours);
  if (episodes.length === 0) return [];

  // A bout is EVERY row the collapse folded into its representative — the owner who logs
  // a vomit at 17:11, photographs the blood and re-logs at 17:31 has the photo (and its
  // read) on the SECOND row. Attachments are read for every member, and a bout's photo is
  // the first member's that has one (adversarial pass, B2). The same chained-gap rule as
  // the collapse (`collapseEpisodes`: a new episode starts >gap after its predecessor).
  const members = boutMembers(stamped, episodes, DEFAULT_MEAL_TIMING_CONFIG.episodeGapHours);
  const allIds = stamped.map((r) => r.id);
  const placeholders = allIds.map(() => '?').join(',');
  const attachments = await db.getAllAsync<AttachmentRow>(
    `SELECT event_id, local_uri, storage_path FROM event_attachments
     WHERE pet_id = ? AND event_id IN (${placeholders})
     ORDER BY sort_order ASC, created_at DESC, id DESC`,
    [petId, ...allIds],
  );
  // `id DESC` is `readCopies`' own tiebreak (lib/readCopy.ts): the tile must show the photo
  // the stale check tested, or a calm read could stand silent over an image no read saw
  // (CUL-1233's adversarial pass, R2: since a calm tile draws no word, the two orders must
  // agree on a tie of `created_at`).
  const photoByRow = new Map<string, SignalScreenPhoto>();
  for (const a of attachments) {
    if (!photoByRow.has(a.event_id)) photoByRow.set(a.event_id, { localUri: a.local_uri, storagePath: a.storage_path });
  }
  // The bout's photo, and the ROW that holds it — the tile opens that record and the
  // verdict is read for that row, since the read is keyed on the photographed event.
  const photoByEpisode = new Map<string, { eventId: string; photo: SignalScreenPhoto }>();
  const occurredAtById = new Map(stamped.map((r) => [r.id, r.occurred_at]));
  for (const e of episodes) {
    for (const id of members.get(e.id) ?? [e.id]) {
      const photo = photoByRow.get(id);
      if (photo) {
        photoByEpisode.set(e.id, { eventId: id, photo });
        break;
      }
    }
  }

  let minutesByOnset = new Map<number, number>();
  if (symptomType === TIMING_SYMPTOM_TYPE) {
    const [feedings, freeFedSpans] = await Promise.all([readFeedingRows(petId), readFreeFedSpans(petId)]);
    const timing = classifyEpisodeSet(
      episodes.map((e) => ({ onsetMs: e.ms, confidence: e.confidence })),
      feedings,
      freeFedSpans,
    );
    minutesByOnset = new Map(timing.eligible.map((t) => [t.onsetMs, t.minutesSinceFeeding]));
  }

  const msById = new Map(stamped.map((r) => [r.id, r.ms]));
  return episodes.map((e) => {
    const held = photoByEpisode.get(e.id) ?? null;
    const boutIds = members.get(e.id) ?? [e.id];
    // The bout's last row, by instant, from its own members — the same membership the tiles read.
    const lastMs = boutIds.reduce((m, id) => Math.max(m, msById.get(id) ?? e.ms), e.ms);
    return {
      eventId: held ? held.eventId : e.id,
      occurredAt: e.occurred_at,
      dayKey: toLocalDayKey(new Date(e.ms)),
      minutesSinceMeal: minutesByOnset.get(e.ms) ?? null,
      photo: held ? held.photo : null,
      ...(held && held.eventId !== e.id ? { openedAt: occurredAtById.get(held.eventId) ?? e.occurred_at } : {}),
      boutIds,
      endDayKey: toLocalDayKey(new Date(lastMs)),
    };
  });
}

/** Representative id → every member id of its bout, walking the collapse's own chained
 *  gap rule over the rows in the collapse's own ORDER (`compareOnsets`), so the two can
 *  never disagree about a boundary. On the instant alone a same-instant member could sort
 *  ahead of its representative, open a bout of its own and take its photo off the tile. */
export function boutMembers<T extends { id: string; ms: number; confidence?: OnsetConfidence | null }>(
  rows: readonly T[],
  representatives: readonly T[],
  gapHours: number,
): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const sorted = [...rows].sort(compareOnsets);
  const repIds = new Set(representatives.map((r) => r.id));
  const gapMs = gapHours * 3_600_000;
  let current: string | null = null;
  let prev = Number.NEGATIVE_INFINITY;
  for (const r of sorted) {
    if (current === null || r.ms - prev > gapMs || (repIds.has(r.id) && r.id !== current)) current = r.id;
    const list = out.get(current) ?? [];
    list.push(r.id);
    out.set(current, list);
    prev = r.ms;
  }
  return out;
}

/**
 * The COVERAGE days (CUL-1212): every local day with a surviving event that is not a look,
 * and the record's start from the same rows. A look joins no other surface's coverage line
 * (the daily-look spec §5.6, floor 5) — the month (`lib/monthReads.ts`) and the vet report
 * (CUL-891) already exclude it — so a day with only a look on it is an UNLOGGED day here too,
 * and a record whose first entry is a look starts at its first real log (CUL-1194's class).
 *
 * Two questions, two sets (C-34). This answers "was anything logged that day" and feeds the
 * weekly bars' ticks. "Can this window vouch for a comparison" is `readGateLoggedDays`, which
 * the compare's strips and *Why* read instead.
 */
export async function readLoggedDays(petId: string): Promise<{ loggedDays: string[]; recordStart: string | null }> {
  const rows = await getDb().getAllAsync<{ occurred_at: string }>(
    `SELECT occurred_at FROM events WHERE pet_id = ? AND deleted_at IS NULL AND event_type != ?`,
    [petId, LOOK_EVENT_TYPE],
  );
  const days = new Set<string>();
  for (const r of rows) {
    const ms = Date.parse(r.occurred_at);
    if (Number.isFinite(ms)) days.add(toLocalDayKey(new Date(ms)));
  }
  const loggedDays = [...days].sort();
  return { loggedDays, recordStart: loggedDays[0] ?? null };
}

/**
 * The days a falling-pair GATE counts for this finding's sign (CUL-1216, adversarial pass
 * F3): a day with a comparison-gate symptom (`CORRELATION_SYMPTOM_TYPES`, the engine's
 * `countsTowardComparisonGate` cell, parity-pinned), a meal, or the finding's OWN sign (the
 * engine's `alsoCounts` rule — a cough compare counts cough days). Never a dose, a weight,
 * a note or a look: those are coverage, and they cannot vouch for the sign being watched.
 * The engine's `loggingDaysInWindow`, on the phone.
 */
export async function readGateLoggedDays(petId: string, symptomType: string | null): Promise<string[]> {
  const types = [...new Set<string>([...CORRELATION_SYMPTOM_TYPES, 'meal', ...(symptomType ? [symptomType] : [])])];
  const rows = await getDb().getAllAsync<{ occurred_at: string }>(
    `SELECT occurred_at FROM events WHERE pet_id = ? AND deleted_at IS NULL AND event_type IN (${types.map(() => '?').join(', ')})`,
    [petId, ...types],
  );
  const days = new Set<string>();
  for (const r of rows) {
    const ms = Date.parse(r.occurred_at);
    if (Number.isFinite(ms)) days.add(toLocalDayKey(new Date(ms)));
  }
  return [...days].sort();
}

/** Delivered doses (`given` / `partial` — D1's therapy-delivered count) since `fromIso`,
 *  one entry per dose day, named through the shipped display-name rule. */
export async function readDoseDays(petId: string, fromIso: string): Promise<SignalDoseDay[]> {
  const rows = await getDb().getAllAsync<DoseRow>(
    `SELECT e.occurred_at, mi.generic_name, mi.brand_name
       FROM medication_administrations ma
       JOIN events e ON e.id = ma.event_id
       LEFT JOIN medication_items_cache mi ON mi.id = ma.medication_item_id
      WHERE ma.pet_id = ? AND e.pet_id = ? AND e.deleted_at IS NULL
        AND ma.adherence IN ('given', 'partial')
        AND substr(e.occurred_at, 1, 19) >= substr(?, 1, 19)`,
    // C-40: a local write spells an instant `…T04:00:00.000Z`, a hydrated row `…T04:00:00+00:00`,
    // and '+' sorts before '.', so a text bound drops the hydrated row at the boundary
    // second. The fixed-width first 19 characters are the same spelling on both sides,
    // so the bound compares equal instants as equal; the day of slack stays.
    [petId, petId, fromIso],
  );
  const out: SignalDoseDay[] = [];
  for (const r of rows) {
    const ms = Date.parse(r.occurred_at);
    const label = drugDisplayName(r.generic_name, r.brand_name);
    if (!Number.isFinite(ms) || !label) continue;
    out.push({ drugLabel: label, dayKey: toLocalDayKey(new Date(ms)) });
  }
  return out;
}

/** The running trial, as the windows need it, or null when none is running today. */
export async function readSignalTrial(
  pet: { id: string; name: string; species: 'dog' | 'cat' | 'other'; sex?: 'male' | 'female' | 'unknown' },
  nowMs: number,
): Promise<SignalTrialWindow | null> {
  const core = await loadTrialPredicateFacts(pet, nowMs);
  return core ? signalTrialWindowOf(core.trial, nowMs) : null;
}

/**
 * The trial row as the windows need it, or null when it is not running today. Pure, so the
 * screen's loader can build it from the trial row `loadDietTrialFacts` already read rather
 * than reading the row a second time (CUL-1216 review).
 */
export function signalTrialWindowOf(trial: TrialCardTrial, nowMs: number): SignalTrialWindow | null {
  // The ONE predicate (`lib/dietTrial.ts`): a terminal or ended trial is not "on this
  // diet today", whatever its dates say (B-422).
  if (!isTrialRunning({ startedAt: trial.startedAt, targetDurationDays: trial.targetDurationDays, status: trial.status, endedAt: trial.endedAt }, nowMs)) {
    return null;
  }
  const progress = getDietTrialProgress({ startedAt: trial.startedAt, targetDurationDays: trial.targetDurationDays }, nowMs);
  if (!progress) return null;
  const startIdx = localDayIndexOf(trial.startedAt);
  if (startIdx == null) return null;
  return {
    startDay: dayKeyFromIndex(startIdx),
    identity: trialIdentityLabel(trial),
    dayCounter: progress.dayCounter,
    targetDays: progress.targetDays,
    foodLabel: trial.foodLabel ?? null,
  };
}

/**
 * The per-incident verdicts for the photographed episodes of one symptom, from the
 * phone's copy through the one read predicate (HV-5 / CUL-1162). Every id asked for gets
 * an answer: `worth_a_call` for the rose (a verdict the app does not recognise included,
 * spoken in the rose's words rather than the blank a raw lookup gave it), the standing
 * calm verdict for a finished calm read, and null — "no read yet" — for a read in flight,
 * a read that did not finish, or no read on this phone. A calm verdict never stands in
 * front of a read in flight, since it may describe a replaced photo (CUL-812's
 * reasoning). A copy that cannot be read answers NULL and never throws the screen: "no
 * read on this phone" and "could not look" are two answers (CUL-1198), and only the first
 * may take a rose off a tile the screen already drew (`carryTileRoses`).
 */
export async function readVerdicts(
  eventIds: readonly string[],
  eventType: string,
): Promise<Record<string, EpisodeVerdict | null> | null> {
  return (await readVerdictReads(eventIds, eventType))?.verdicts ?? null;
}

/** `readVerdicts`, with each call's reason-keyed words beside its verdict (CUL-2678). */
async function readVerdictReads(
  eventIds: readonly string[],
  eventType: string,
): Promise<{ verdicts: Record<string, EpisodeVerdict | null>; chips: Record<string, ChipWords> } | null> {
  const out: Record<string, EpisodeVerdict | null> = {};
  const chips: Record<string, ChipWords> = {};
  if (eventIds.length === 0) return { verdicts: out, chips };
  let copies: Map<string, ReadCopyRow>;
  try {
    copies = await readCopies(eventIds);
  } catch (e) {
    console.warn('[signal-screen] read copy failed:', e);
    return null;
  }
  for (const eventId of eventIds) {
    const read = readVerdictOf({
      eventType,
      // The gallery asks about its tiles' bouts. `hasPhoto` only separates the states
      // that carry no verdict (none, unread, off), so a photoless row of a bout is still
      // answered truly: its verdict is null unless its read finished.
      hasPhoto: true,
      copy: copies.get(eventId),
      inFlight: analysisChainOutstanding(eventId),
      // The gallery speaks only `display`, which `off` and `unread` share, so the owner's
      // choice changes nothing here (CUL-1174 wires it where the STATE draws: the rows).
      readingOff: false,
    });
    out[eventId] = read.display;
    if (isCallDisplay(read.display) && read.chip) chips[eventId] = read.chip;
  }
  return { verdicts: out, chips };
}

/**
 * One verdict per photographed tile, read across its WHOLE bout (the adversarial pass's
 * F3 on #912). A tile shows one photo, but its bout may hold a second photographed row,
 * or a photoless row whose contextual read escalated (a cat that has not eaten, a second
 * vomit that hour); reading the tile's row alone put a calm word, or "no read yet",
 * over a rose sitting one row away. So the rose on ANY row of the bout is the tile's
 * (presence escalates: the month's own "the worse verdict wins"), and anything calmer
 * stays the tile's own row's, because a calm or missing read of another row says nothing
 * about this photo. A photoless row is asked about through the same predicate: its
 * verdict is null whenever it is not a finished read, whatever `hasPhoto` says. NULL when
 * the copy could not be read, as `readVerdicts`.
 */
export async function readTileVerdicts(
  tiles: readonly Pick<SignalScreenEpisode, 'eventId' | 'boutIds'>[],
  eventType: string,
): Promise<Record<string, EpisodeVerdict | null> | null> {
  return (await readTileReads(tiles, eventType))?.verdicts ?? null;
}

/** `readTileVerdicts`, with each call tile's words (`tileChipOf`, CUL-2678). */
export async function readTileReads(
  tiles: readonly Pick<SignalScreenEpisode, 'eventId' | 'boutIds'>[],
  eventType: string,
): Promise<{ verdicts: Record<string, EpisodeVerdict | null>; chips: Record<string, ChipWords> } | null> {
  const boutOf = (t: Pick<SignalScreenEpisode, 'eventId' | 'boutIds'>) => [t.eventId, ...(t.boutIds ?? [])];
  const each = await readVerdictReads([...new Set(tiles.flatMap(boutOf))], eventType);
  if (each === null) return null;
  const out: Record<string, EpisodeVerdict | null> = {};
  const chips: Record<string, ChipWords> = {};
  for (const tile of tiles) {
    out[tile.eventId] = tileVerdictOf(tile.eventId, boutOf(tile), each.verdicts);
    const chip = tileChipOf(boutOf(tile), each.chips);
    if (isCallDisplay(out[tile.eventId]) && chip) chips[tile.eventId] = chip;
  }
  return { verdicts: out, chips };
}

/**
 * A call tile's words from its bout's (CUL-2678): the LOUDEST words any row of the bout says,
 * as the record of that row would (call now, then the floor, then a deferential call today,
 * then an earlier-rule "Worth a call"). Ranked by words, not by tier, because a bout holding a
 * deferential call today and an earlier-rule read over blood is a floor bout: that row's record
 * says "Call your vet today", and the tile must not say less. Null with no call in the bout.
 */
export function tileChipOf(bout: readonly string[], chips: Readonly<Record<string, ChipWords>>): ChipWords | null {
  const rank = (c: ChipWords) =>
    c.label === TIER_WORDS.call_now.label ? 4 : c.label === TIER_WORDS.call_today.label ? 3 : c.label === TIER_WORDS.worth_a_call.label ? 1 : 2;
  let loudest: ChipWords | null = null;
  for (const id of bout) {
    const c = chips[id];
    if (c && (loudest === null || rank(c) > rank(loudest))) loudest = c;
  }
  return loudest;
}

/**
 * The tile's words from its bout's (EN-3). A call on any row is the tile's, and among calls
 * the louder by the month's own rule (`louderCall`: call now over the rest, the new rule's
 * words over the shipped ones at the same rank), so the tile and the month's day never word
 * one bout two ways. With no call, the tile's own row's words, as before.
 */
export function tileVerdictOf(
  own: string,
  bout: readonly string[],
  each: Readonly<Record<string, EpisodeVerdict | null>>,
): EpisodeVerdict | null {
  let loudest: CallDisplay | null = null;
  for (const id of bout) {
    const d = each[id] ?? null;
    if (isCallDisplay(d)) loudest = louderCall(loudest, d);
  }
  return loudest ?? each[own] ?? null;
}

/**
 * Everything the screen draws for one finding of one pet. The pet is the ROUTE's pet
 * (C-9), named from the store's list by id; the finding is found in that pet's cache by
 * its identity, so a re-ranked payload still resolves.
 */
export async function loadSignalScreen(petId: string, identity: string, nowMs: number = Date.now()): Promise<SignalScreenLoad> {
  const pets = usePetStore.getState().pets;
  const petName = resolveRecordPetName(pets, petId);
  // Offline, the last row this process read stands in, and says when it was written
  // (CUL-1219): the episodes, photos and days below are all the phone's own. So does the row the
  // server has said it no longer holds: neither is its last word (CUL-3528).
  const read = await readSignalCacheOrLast(petId);
  const { row } = read;
  // The kept row speaks only for a pet this account's list holds: a link carrying another
  // pet's id never opens from memory (rls-privacy-reviewer, CUL-1219). A row that is the server's
  // last word was given under RLS.
  if (!read.lastWord && !pets.some((p) => p.id === petId)) throw new Error('not the server’s last word, and the pet is not in this account’s list');
  // CUL-1213: two findings answering to one identity is a route that cannot say which it
  // meant, so the screen refuses to pick rather than drawing one card's evidence under the
  // other's title. Two photo cards of one sign are the exception (PM, 2026-12-30, CUL-3501): both are
  // warnings, beside a row that could not be read in full or until the server says which it holds. The
  // one that asks soonest opens, so a live call is never said to be gone. Two foods refused are the other
  // (CUL-3606): the door names the food, so the card tapped is the one that opens.
  const cached = cardOpenedBy(identity, row?.findings ?? [], nowMs);
  if (!cached) return { status: 'missing', petName };
  // A weight row has no screen of its own yet (CUL-1414): it opens the readings.
  if (!hasSignalTitleRule(cached.finding) || isWeightFinding(cached.finding)) return { status: 'unsupported', petName };

  const today = toLocalDayKey(new Date(nowMs));
  const pet = pets.find((p) => p.id === petId) ?? null;
  const symptom = signalChartSymptomOf(cached.finding);

  const [episodes, logged, gateRead, trialFacts, deviceDecline] = await Promise.all([
    symptom ? readSignalEpisodes(petId, symptom) : Promise.resolve([]),
    readLoggedDays(petId),
    // A gate that cannot read its days is UNANSWERED (C-12): no compare is drawn, and the
    // falling-pair gates see no days, so they withhold rather than print.
    symptom ? readGateLoggedDays(petId, symptom).catch(() => null) : Promise.resolve([] as string[]),
    // The route's pet's trial facts (C-9), the strip's own loader: the trial window, the
    // not-eating register and the strip's vomiting sentence all come from this ONE read of
    // the trial row. A failed read is null: no trial window (as a failed trial read always
    // was), and the register not answered — never "eating".
    pet
      ? loadDietTrialFacts({
          pet: { id: pet.id, name: pet.name, species: pet.species, sex: pet.sex },
          otherPetNames: pets.filter((p) => p.id !== pet.id).map((p) => p.name),
          signalsV2: true,
          nowMs,
          rethrowUnreadable: true,
        }).then((facts) => withKnownTrialWarnings(pet.id, facts)).catch((e) => {
          console.warn('[signal-screen] trial facts read failed:', e);
          return null;
        })
      : Promise.resolve(null),
    // CUL-2006 — the device's own eating check, for every pet, as Home reads it (CUL-1975).
    // For a pet with no trial the loader above returns its base input before any decline
    // read, so without this the screen never saw a decline the phone can see. Null is "did
    // not answer" (it catches its own throw), never "eating".
    pet ? readIntakeDecline({ id: pet.id, name: pet.name, species: pet.species, sex: pet.sex }, nowMs) : Promise.resolve(null),
  ]);
  // CUL-1360: which trial the cached finding counted. A trial finding from a trial since
  // replaced or restarted is not this trial's: the screen draws a rising one in its own day
  // (no trial window — the title, the compare and the lanes all speak in the finding's own
  // span) and answers a falling one as Home does, not in the picture.
  const trialAnchor = {
    generatedAt: row?.generatedAt ?? null,
    trial: trialFacts?.trial ? signalTrialWindowOf(trialFacts.trial, nowMs) : null,
  };
  const trial = signalTrialWindowFor(cached.finding, trialAnchor);
  // Any positive fact withholds: the Signal's own intake decline, the trial register or the
  // device's decline answers on its own, whatever the other reads did (a positive fact in
  // hand is never downgraded to "unknown"). Otherwise an eating check that did not answer —
  // the trial read thrown, its decline read thrown (`notEatingFact` null, CUL-1972) or the
  // device read thrown — is null, never "eating" (CUL-2006): the falling pair stays out. So is a saved
  // set that lost an entry, which may have been the not-eating card (CUL-3471).
  const trialNotEating = trialFacts ? notEatingFact(trialFacts) : null;
  const notEating: NotEatingFact =
    signalSaysNotEating(row?.findings ?? []) || trialNotEating === true || (deviceDecline?.length ?? 0) > 0
      ? true
      : trialNotEating === null || deviceDecline === null || row?.findingsUnreadable === true
        ? null
        : false;
  // THE SCREEN ANSWERS ONLY FOR A FINDING HOME WOULD DRAW (TS-9 · CUL-1305, adversarial pass).
  // The route is reachable without Home's stack in between: a stale door (the trial screen's
  // Signal row, a card tapped a beat before a regen landed), a deep link. The sentence is the
  // server's own and is drawn whole, so a falling vomit pair over a pet that may not be eating
  // would print its counts here while Home withholds the card (B-789, §5.2). Same predicate,
  // same register, failing closed (`notEating` null withholds, as Home does): a finding the
  // stack drops is not in the picture, and the screen says so.
  //
  // Three causes, three answers (C-37: return the REASON): a register that has not answered is
  // a failed read with Try again, never a permanent-sounding "gone" (the screen re-runs when the
  // pet list arrives); a withheld pair says why it is set aside; the stood-down line's offline
  // expiry and an older trial's falling pair (CUL-1360), the other things `visibleFindings`
  // drops, are "not in the picture".
  if (!visibleFindings(row?.findings ?? [], notEating !== false, nowMs, trialAnchor).includes(cached)) {
    // An older trial's falling pair is dropped by the anchor, not withheld by the register:
    // no retry and no reason about eating would be true of it.
    if (isOtherTrialReassurance(cached.finding, trialAnchor)) return { status: 'missing', petName };
    if (!isFallingVomitPair(cached.finding)) return { status: 'missing', petName };
    // A pet the loaded list does not hold (archived, or gone) can never answer: a retry would
    // be a dead button, so it is not in the picture (a raw deep link is the only way here).
    if (notEating === null && pets.length > 0 && !pet) return { status: 'missing', petName };
    if (notEating === null) throw new Error('the not-eating register has not answered');
    // It may be a rise, so it is never said to be fewer (CUL-3618).
    if (cached.finding.type === 'trial_response' && trialWent(cached.finding) === 'unknown') {
      return { status: 'set_aside', petName, lines: partUnreadLines(petName) };
    }
    return { status: 'withheld', petName };
  }
  // CUL-1440: where a zero of the finding's sign may not appear on this screen. Null unless the
  // row was written with EN-10 on, and then every surface below renders exactly as before.
  const maskRecord = await loadMaskingRecord({ petId, today, engineFlags: row?.engineFlags ?? null });
  // A trial pair counts vomiting whatever its own field says; every other finding, its sign.
  const sign = cached.finding.type === 'trial_response' ? 'vomit' : signalSymptomOf(cached.finding);
  const masking = sign ? maskingFor(maskRecord, sign, symptomWord(sign), today) : null;
  const generatedOn = row?.generatedAt ? toLocalDayKey(new Date(row.generatedAt)) : null;
  // A finding whose own sentence compares a window beside a masking span is set aside, with the
  // drug named (the adversarial pass, findings 1 and 2): the sentence is the server's, drawn
  // whole, so nothing on this screen could take its zero or its fall back out.
  const maskVerdict = findingMaskVerdict(cached.finding, masking, today, generatedOn);
  if (maskVerdict.mode !== 'show') {
    return { status: 'set_aside', petName, lines: setAsideLines(masking as ScreenMasking, petName, cached.finding, maskVerdict) };
  }
  // The strip's vomiting sentence, quiet where it would compare a fall, or print a zero, beside a
  // masking span (counterexample 3, D2). It counts vomiting, whatever the finding's sign.
  const stripLine = trialFacts ? (resolveTrialStrip(trialFacts)?.trialResponseLine ?? null) : null;
  const trialVomitingLine =
    trialFacts?.trialResponse && stripLine != null
      ? maskedTrialSentence(maskingFor(maskRecord, 'vomit', symptomWord('vomit'), today), trialFacts.trialResponse, stripLine, today)
      : stripLine;

  // The doses that could fall inside either window the lines name: read from the earlier
  // window's first day, one day wide of it (a UTC instant is at most a day off a local
  // day, the med strip's own over-fetch).
  const [before] = medicationWindowSpec({ cached, today, trial });
  const fromIso = new Date((indexOf(before.startDay) - 1) * 86_400_000).toISOString();
  const doses = await readDoseDays(petId, fromIso).catch(() => [] as SignalDoseDay[]);

  // Every episode is the finding's symptom (`readSignalEpisodes` reads one type), so the
  // symptom is every bout row's type. Every episode is asked about, photographed or not
  // (CUL-1200, the PM's ruling (b)): a call with no photo is never a tile, and the count line
  // names it.
  const tileReads = episodes.length > 0 && symptom ? await readTileReads(episodes, symptom) : { verdicts: {}, chips: {} };
  const tileVerdicts = tileReads?.verdicts ?? null;
  // A copy that could not be read draws every tile "No read yet" here; the screen lays the
  // roses it already drew back over them (`carryTileRoses`, CUL-1198).
  const verdicts = tileVerdicts ?? {};
  const chips = tileReads?.chips ?? {};

  const model = buildSignalScreenModel({
    cached,
    petName,
    today,
    nowMs,
    trial,
    episodes,
    loggedDays: logged.loggedDays,
    gateLoggedDays: gateRead ?? [],
    gateUnanswered: gateRead == null,
    recordStart: logged.recordStart,
    verdicts,
    chips,
    doses,
    notEating,
    trialVomitingLine,
    trialGap: trialFacts ? trialGapLine(trialFacts) : null,
    // `trialFacts` is null only when the read threw (a trial-less pet answers the base input).
    trialUnanswered: pet != null && trialFacts == null,
    masking,
    generatedOn,
    countedAtMs: nowMs,
    generatedAtMs: row?.generatedAt ? Date.parse(row.generatedAt) : null,
  });
  return {
    status: 'ready',
    model,
    petName,
    asOfLine: !read.lastWord ? asOfLineOf(row?.generatedAt ?? null, nowMs) : null,
    ...(tileVerdicts === null ? { verdictsUnanswered: true } : {}),
  };
}

/**
 * A re-read laid over the screen it replaces (CUL-1198 item 1). When the phone's copy
 * answered, the fresh load stands whole. When it could not be read, every tile came back
 * "No read yet", and a tile that was drawn with a CALL on the screen before keeps it: a
 * rose the screen showed never blinks out because a local look failed. Only a call is
 * carried, never a calm word: a calm read may since have been replaced by a rose the
 * failed look could not see, and "No read yet" claims nothing, where a stale calm would
 * stand in front of an escalation (CUL-812's class; n=1 never reassures). A tile that left
 * the gallery leaves with its rose, and so does a tile whose BOUT changed: its call may have
 * been read off another row of the bout (`tileVerdictOf`), and a row that left the record
 * takes its rose with it (G5; the adversarial pass on this PR). The result stays marked
 * unanswered, so the next failed look carries the same roses again.
 */
export function carryTileRoses(
  prev: SignalScreenLoad | { status: 'loading' } | { status: 'failed' },
  next: SignalScreenLoad,
): SignalScreenLoad {
  if (next.status !== 'ready' || !next.verdictsUnanswered || prev.status !== 'ready') return next;
  const before = prev.model.episodes?.tiles ?? [];
  const boutKey = (t: GalleryTile) => [t.eventId, ...(t.boutIds ?? [])].sort().join('|');
  const calls = new Map<string, { verdict: CallDisplay; chip?: ChipWords; bout: string }>();
  for (const t of before) if (isCallDisplay(t.verdict)) calls.set(t.eventId, { verdict: t.verdict, chip: t.chip, bout: boutKey(t) });
  const episodes = next.model.episodes;
  // The calls with no photo the count line named (CUL-1200) are kept the same way: on an
  // episode still in the window, still photoless, over the same bout.
  const lastPhotoless = new Map<string, PhotolessEpisode>();
  for (const p of prev.model.episodes?.photoless ?? []) if (p.call !== null) lastPhotoless.set(p.eventId, p);
  if ((calls.size === 0 && lastPhotoless.size === 0) || !episodes) return next;
  const tiles = episodes.tiles.map((t) => {
    const call = calls.get(t.eventId);
    return t.verdict === null && call && call.bout === boutKey(t)
      ? { ...t, verdict: call.verdict, ...(call.chip ? { chip: call.chip } : {}) }
      : t;
  });
  // Kept while every row the call could have been read off is still in the bout: a bout that
  // GREW keeps it (a re-log joined), a bout that lost a row drops it, because the call may have
  // been that row's (G5; the adversarial pass on CUL-1200).
  const photoless = (episodes.photoless ?? []).map((p) => {
    const last = lastPhotoless.get(p.eventId);
    if (p.call !== null || !last) return p;
    const now = new Set(p.boutKey.split('|'));
    return last.boutKey.split('|').every((id) => now.has(id)) ? { ...p, call: last.call } : p;
  });
  const countLine = galleryCountLine(episodes.total, episodes.weeks, episodes.photographedCount, photoless, episodes.carriedIn);
  return { ...next, model: { ...next.model, episodes: { ...episodes, tiles, photoless, countLine } } };
}

/** The offline line (CUL-1219): when the engine wrote the sentence the screen is showing.
 *  Says it could not check, never that nothing changed. */
export function asOfLineOf(generatedAt: string | null, nowMs: number): string {
  const d = generatedAt ? new Date(generatedAt) : null;
  if (!d || Number.isNaN(d.getTime())) return "Couldn't refresh just now. This is the last picture I had.";
  const day = toLocalDayKey(d);
  const when = day === toLocalDayKey(new Date(nowMs)) ? `today at ${formatTime(d)}` : `${formatCalendarDate(day) ?? day} at ${formatTime(d)}`;
  return `Couldn't refresh just now. Last updated ${when}.`;
}

/** The set-aside screen's words: what is on board, why the comparison is set aside, the vet.
 *  It names only the spans that touch the days the finding counted (`verdict`'s window), so it
 *  can never name a drug that had nothing to do with it. */
export function setAsideLines(m: ScreenMasking, petName: string, finding: CachedFinding['finding'], verdict: FindingMaskVerdict): string[] {
  const named = maskCaption(m, verdict.fromKey, verdict.toKey, { zeroWithheld: false, unit: 'window' });
  const vet = vetLine(petName);
  const lead = named ? [named] : [];
  if (verdict.mode === 'rise_kept' && finding.type === 'trial_response') {
    // A rise over a masked baseline zero: the trial's count stays (D2: a rise always shows), the
    // zero beside it does not.
    return [...lead, riseKeptSentence(finding, m.signWord), vet];
  }
  // A damaged card is set aside because it MAY be a fall, so it never says there were fewer (CUL-3599).
  // Nor is a drug or visit named where its days could not be placed beside one.
  if (!named || (finding.type === 'trial_response' && trialNumberLost(finding))) return [...lead, ...partUnreadLines(petName)];
  const why =
    finding.type === 'stood_down'
      ? `A quiet stretch beside it isn't a sign ${petName}'s ${m.signWord} has settled, so this is set aside for now.`
      : `Fewer episodes beside it isn't a sign of getting better, so this comparison is set aside for now.`;
  return [...lead, why, vet];
}

/** One entry per episode through the engine's collapse, for a caller holding instants —
 *  re-exported so a test can build the fixture the loader would. */
export { episodeDaysOf };
