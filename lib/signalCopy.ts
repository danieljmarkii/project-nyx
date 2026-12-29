// AI Signal — pure owner-facing copy + display-state logic (B-045 Step 3).
//
// The home Signal card body, confidence tag, sample line, and tap-to-expand
// evidence are derived HERE from the structured finding (not from the model). The
// main card sentence (`CachedFinding.text`) is produced server-side by the
// phrasing layer; everything on this surface that the client composes around it
// lives in this module so it is unit-testable and held to one voice.
//
// Voice rules: nyx-voice skill (first-person pet / second-person owner, plain
// language not jargon, specific over generic, no exclamation marks). Clinical
// rule: clinical-guardrails — a safety finding (intake-decline) is surfaced
// clearly and points to the vet; it NEVER reassures and is NEVER softened into
// "picky". These strings are hand-written guardrail-clean (they are not passed
// through the server's validatePhrasing).

import type {
  CachedFinding,
  CorrelationFinding,
  CoverageDiagnostic,
  EmptyStomachTimingFinding,
  IncidentCategory,
  IncidentFlagKind,
  IncidentRedFlagFinding,
  IntakeDeclineFinding,
  RefusedThenVomitedFacts,
  SustainedRefusalFacts,
  MedOnBoardContext,
  PhotoComposition,
  PostprandialTimingFinding,
  ReflectionDensity,
  ReflectionFinding,
  SignalFinding,
  StoodDownMarker,
  SignalSymptomType,
  StapleSource,
  SymptomBurdenFinding,
  SymptomChronicityFinding,
  ChronicityCompare,
  SymptomWorseningFinding,
  TimeOfDayClusteringFinding,
  TimingStoryFinding,
  TrialResponseFinding,
} from './signal';
import { isWeightFinding, weightDetail, weightRecheckDetail } from './weightFinding';
import { dateTimeFormat, localDayIndex, localDayIndexOf } from './utils';
import type { BackBecauseReason } from './signalFold';
import { formatTimingBandLabel } from './timingBandLabels';
import { careClaimReason } from './careClaimScreens';
import { correlationCluster } from './findingIdentity';
import { DEFERENTIAL_ASK, FLOOR_ASK, WORD_STRIP_ASKS } from './incidentAskWords';
import { TIER_WORDS } from './incidentTierWords';
import { careStateQuietsAsk } from './careState';
import { callNowIsDated, CALL_NOW_ASK, datedCallNowAsk, localCallDay } from './callNowDated';

// A timing finding — the two types whose evidence renders as a receipt (SR-1, §4).
type TimingFinding = PostprandialTimingFinding | TimeOfDayClusteringFinding;

/** True for the two timing findings — the only types that render a card-face strip
 *  (§4 assignments). Exported so the renderer can narrow without re-importing the
 *  concrete types. */
export function isTimingFinding(finding: SignalFinding): finding is TimingFinding {
  return finding.type === 'postprandial_timing' || finding.type === 'timeofday_clustering';
}

// The two Signals-v2 timing-story types (CUL-12) — the A2 combined card and its lone
// empty-stomach sibling. Distinct from isTimingFinding above: those (⑤/⑥) render the
// SR-1 receipt; these render the dedicated A2 face + expand (three-band compare,
// per-phenotype lanes, L3 composition). Kept as its own predicate so the A2 renderers
// narrow the union cleanly.
type TimingStoryLike = TimingStoryFinding | EmptyStomachTimingFinding;

/** True for the A2 timing card and its lone empty-stomach sibling (CUL-12). */
export function isTimingStory(finding: SignalFinding): finding is TimingStoryLike {
  return finding.type === 'timing_story' || finding.type === 'empty_stomach_timing';
}

export type DisplayState = 'building' | 'no_pattern' | 'stale' | 'live';

// Owner-facing symptom words (nyx-voice Pattern 5 — plain language, never the
// stored enum). Mirrors SYMPTOM_LABEL in the generate-signal phrasing module.
const SYMPTOM_LABEL: Record<SignalSymptomType, string> = {
  vomit: 'vomiting',
  diarrhea: 'loose stool',
  itch: 'itching',
  scratch: 'scratching',
  skin_reaction: 'skin irritation',
  cough: 'coughing',
  sneeze: 'sneezing',
};

/** Owner-facing word for a finding's symptom — ALWAYS through here, never a direct
 *  `SYMPTOM_LABEL[...]` index. The union says the map is total, but a finding comes off the
 *  SERVER payload (and the 24h `ai_signals` cache), so a build can receive a symptomType its
 *  union has never heard of — a later wave's leaf on an installed app. Release order (client
 *  mirrors before engine, HR-2) makes that rare; this makes it safe: the humanized token
 *  ("labored_breathing" → "labored breathing") reads plainly instead of rendering literal
 *  "recurring undefined" on the cross-pet safety banner. The incidentFlagPhrase cache-defense
 *  below is the house precedent. */
export function symptomWord(symptomType: SignalSymptomType): string {
  return SYMPTOM_LABEL[symptomType] ?? String(symptomType).replace(/_/g, ' ');
}

/** The N of every "N of the last 8 weeks" said from the engine's payload (CUL-3200): the weeks a
 *  reader counts, falling back to the number a card cached before the field always printed.
 *  Never `activeWeeks` directly: that is the floor's measure, and it reads a steady
 *  every-5-or-6-day course as 5 weeks of 8. The server's sentence uses the same rule
 *  (templateChronicity, CUL-1799), so the two never name different numbers. */
export function chronicityWeeks(finding: SymptomChronicityFinding): number {
  return finding.episodeWeeks ?? finding.activeWeeks;
}

// Owner-facing noun for a per-incident red-flag card, by family (B-340 vomit / B-364 stool). NOT
// SYMPTOM_LABEL: stool reads the NEUTRAL "stool", never "loose stool" — blood is a red flag in a
// FORMED stool too, so the card must not assert a consistency it didn't measure. Mirrors
// INCIDENT_NOUN in the generate-signal phrasing module (the server template must match this).
const INCIDENT_NOUN: Record<IncidentCategory, string> = {
  vomit: 'vomiting',
  stool: 'stool',
};

function count(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

// ── Protein cluster (B-351 slice 6) ───────────────────────────────────────────

/**
 * The finding's protein cluster, tolerant of a CACHED finding written before slice 6
 * shipped (`ai_signals.findings` has a 24h TTL, so those rows are read for up to a day
 * after deploy — and indefinitely if regeneration fails). Falls back to the single
 * label, which is exactly what those rows mean.
 *
 * Every client consumer goes through this rather than reading `finding.proteins`
 * directly, so an old cached row can never render as an empty list.
 */
export function proteinCluster(finding: CorrelationFinding): string[] {
  return correlationCluster(finding);
}

/** True when the engine could not separate this candidate's proteins (D5). */
export function isJointCandidate(finding: CorrelationFinding): boolean {
  return finding.jointCandidate === true && proteinCluster(finding).length > 1;
}

/** Title-cased cluster member for the linked-pair chips ("chicken" → "Chicken"). */
export function displayProteinName(protein: string): string {
  return protein.charAt(0).toUpperCase() + protein.slice(1);
}

// Per-incident red-flag phrasing (B-340) — "possible" because these are AI reads of a single
// photo, not confirmed findings (matches the detail-screen "AI · unconfirmed" register). Mirror of
// INCIDENT_FLAG_PHRASE in the generate-signal phrasing module; KEEP IN SYNC. Blood-before-foreign
// is the engine's stable flag order, so the two-flag joiner reads deterministically.
const INCIDENT_FLAG_PHRASE: Record<IncidentFlagKind, string> = {
  blood: 'possible blood',
  foreign_material: 'possible foreign material',
};
export function incidentFlagPhrase(flags: IncidentFlagKind[]): string {
  // The engine guarantees ≥1 flag (a finding is only emitted when deriveIncidentFlags is non-empty),
  // but this reads from the cache — defend a corrupt/empty array with a safe, still-escalating phrase
  // rather than rendering "undefined" on a safety card (never reassures either way).
  if (flags.length === 0) return 'a possible red flag';
  return flags.length === 2
    ? `${INCIDENT_FLAG_PHRASE.blood} and ${INCIDENT_FLAG_PHRASE.foreign_material}`
    : INCIDENT_FLAG_PHRASE[flags[0]];
}

// ── The red-flag card's call (Engines v3 PR-30a, CUL-1511) ───────────────────
// docs/nyx-incident-tiers-requirements.md §2, §4 (K1 = A). A card whose family holds a NEW-RULE
// call asks in the tier-word map's own words ("call your vet now" / "call your vet today"); every
// other card keeps the shipped "worth a call to your vet", because an earlier-rule call is never
// relabelled (spec §5). The words come from the map, never restated here, so the Home row, the
// banner and the record say one thing. The server's sentence reads the same map
// (generate-signal `phrasing.ts`, `incidentRedFlagAsk`).

/** The tier a red-flag card asks in, or null for the shipped words. A cached value this build
 *  does not know is null too: it keeps the shipped ask, never a word the build cannot back. */
export function incidentCallOf(finding: IncidentRedFlagFinding): 'call_now' | 'call_today' | null {
  return finding.tier === 'call_now' || finding.tier === 'call_today' ? finding.tier : null;
}

/** True when the card's call is a new-rule call now whose read is a full day old at `nowMs`
 *  (Engines v3 PR-30c, CUL-1739; `lib/callNowDated.ts`). Every surface that would say "now"
 *  steps to the dated form then. No clock (`nowMs` absent) keeps "now": the loud form is the
 *  default, never the quiet one. */
export function incidentCallNowDated(finding: IncidentRedFlagFinding, nowMs: number | undefined): boolean {
  return datedCallNowIsoOf(finding, nowMs) !== null;
}

/** When a dated call now was SAID (`tierReadIso`: the later of its event and its read's last
 *  write, so a call raised late gets its full first day), or null while it still says "now".
 *  A card without `tierReadIso` (a cache written before PR-30c's server half) is never dated. */
export function datedCallNowIsoOf(finding: IncidentRedFlagFinding, nowMs: number | undefined): string | null {
  if (nowMs === undefined || incidentCallOf(finding) !== 'call_now') return null;
  const said = typeof finding.tierReadIso === 'string' ? finding.tierReadIso : null;
  return said !== null && callNowIsDated(said, nowMs) ? said : null;
}

/** The card's ask, lower-case, verbatim as its sentence says it. After its first day a call now
 *  is the dated form ("on Oct 3, the read said: call your vet now", PR-30c). */
export function incidentRedFlagAsk(finding: IncidentRedFlagFinding, nowMs?: number): string {
  const call = incidentCallOf(finding);
  // CUL-2675 (a): an earlier-rule card is a photo flag (blood or foreign material, or a flag the
  // cache cannot name), so it is the floor and says the floor's words.
  if (call === null) return FLOOR_ASK.inline;
  const saidIso = datedCallNowIsoOf(finding, nowMs);
  if (saidIso !== null) {
    const d = localCallDay(saidIso);
    // A call from a different read than the flagged photo is "a read", as the sentence says it
    // (PR-30a's adversarial #3): the eyebrow above dates the photo, not this read.
    if (d) return datedCallNowAsk(d.short, callFromOtherRead(finding) ? 'a read' : 'the read');
  }
  const label = TIER_WORDS[call].label;
  return label.charAt(0).toLowerCase() + label.slice(1);
}

/** True when a read's call is the whole card: no photo flag, a new-rule tier. Such a card never
 *  says where the call came from: the row cannot tell a contextual sign from the model's own call
 *  on a clean photo or a call whose blood the owner cleared (the adversarial pass on PR-30a). */
export function isCallOnlyFinding(finding: IncidentRedFlagFinding): boolean {
  return finding.callOnly === true && finding.flags.length === 0 && incidentCallOf(finding) !== null;
}

/** Two ISO instants, compared parsed and never as text (C-40). */
function sameInstant(a: string, b: string): boolean {
  return Date.parse(a) === Date.parse(b);
}

/** A red-flag card whose call came from a different read than its flagged photo. */
export function callFromOtherRead(finding: IncidentRedFlagFinding): boolean {
  return finding.tierIso !== undefined && !isCallOnlyFinding(finding) && !sameInstant(finding.tierIso, finding.mostRecentFlaggedIso);
}

/** A later read saying call today under the card's call now (PR-30a), or null. */
export function laterCallTodayIsoOf(finding: IncidentRedFlagFinding): string | null {
  return incidentCallOf(finding) === 'call_now' && typeof finding.laterCallTodayIso === 'string' ? finding.laterCallTodayIso : null;
}

/** " A later read, on {date}, says to call your vet today." or nothing. */
function laterCallTodaySentence(finding: IncidentRedFlagFinding): string {
  const iso = laterCallTodayIsoOf(finding);
  if (iso === null) return '';
  const label = TIER_WORDS.call_today.label;
  // PR-30c: the phone's local day, as every dated call-now form prints, so the two days in one
  // sentence never disagree by a time zone (the third adversarial pass).
  return ` A later read, on ${localCallDay(iso)?.long ?? shortDateUTC(iso)}, says to ${label.charAt(0).toLowerCase()}${label.slice(1)}.`;
}

/** A read's noun by family, for a call-only card ("a vomit read", "a stool read"). */
export const INCIDENT_READ_NOUN: Record<IncidentCategory, string> = { vomit: 'vomit', stool: 'stool' };

/** The evidence of a call now past its first day (PR-30c): the read's provenance, then the call
 *  quoted with its day. Never a word that the call has passed, never a source the row cannot back. */
function datedCallNowEvidence(finding: IncidentRedFlagFinding, petName: string, saidIso: string): string {
  const day = localCallDay(saidIso)?.long ?? shortDateUTC(saidIso);
  if (isCallOnlyFinding(finding)) {
    const noun = INCIDENT_READ_NOUN[finding.incidentType];
    const lead =
      finding.flaggedIncidentCount === 1
        ? `The read of ${petName}'s ${noun} is an automated read, not a confirmed finding and not a diagnosis.`
        : `The reads of ${petName}'s ${noun} logs are automated reads, not confirmed findings and not a diagnosis.`;
    return `${lead} On ${day}, the read said: ${CALL_NOW_ASK}. The read itself says why.${laterCallTodaySentence(finding)}`;
  }
  const symptom = INCIDENT_NOUN[finding.incidentType];
  const phrase = incidentFlagPhrase(finding.flags);
  const single = finding.flaggedIncidentCount === 1;
  const lead = single
    ? `A photo you logged of ${petName}'s ${symptom} showed ${phrase}`
    : `Photos you logged of ${petName}'s ${symptom} have shown ${phrase}`;
  const readNoun = single ? 'a single photo' : 'those photos';
  const article = callFromOtherRead(finding) ? 'a' : 'the';
  return (
    `${lead} — an automated read of ${readNoun}, not a confirmed finding and not a diagnosis. ` +
    `On ${day}, ${article} read said: ${CALL_NOW_ASK}.${laterCallTodaySentence(finding)} ` +
    `Your vet can look at what you logged and tell you what it means.`
  );
}

/**
 * The red-flag card's sentence at `nowMs` (PR-30c, CUL-1739). The server phrased the sentence
 * when it ran, and a cached sentence can be days old, so a call now past its first day is
 * re-phrased here in the dated form; every other card returns the server's sentence verbatim.
 * Read by the Signal screen and by Home's arrival speech, the two places the sentence is said.
 */
export function incidentRedFlagSentenceAt(finding: SignalFinding, petName: string, serverText: string, nowMs: number | undefined): string {
  const saidIso = finding.type === 'incident_red_flag' ? datedCallNowIsoOf(finding, nowMs) : null;
  if (finding.type !== 'incident_red_flag' || saidIso === null) return serverText;
  const day = localCallDay(saidIso)?.long ?? shortDateUTC(saidIso);
  const later = laterCallTodaySentence(finding);
  const tail = 'This is a read of your logs, not a diagnosis.';
  if (isCallOnlyFinding(finding)) {
    return `On ${day}, the read of ${petName}'s ${INCIDENT_READ_NOUN[finding.incidentType]} said: ${CALL_NOW_ASK}.${later} ${tail}`;
  }
  const symptom = INCIDENT_NOUN[finding.incidentType];
  const phrase = incidentFlagPhrase(finding.flags);
  const when = redFlagDay(finding.mostRecentFlaggedIso);
  const lead =
    finding.flaggedIncidentCount === 1 && (finding as { countIsFloor?: unknown }).countIsFloor !== true
      ? `A photo you logged of ${petName}'s ${symptom} showed ${phrase}, on ${when}`
      : `Photos you logged of ${petName}'s ${symptom} have shown ${phrase}, most recently on ${when}`;
  // Always the said-at day, in the phone's local day like the lead's photo day (CUL-2232), so a
  // reader never has to infer when the call was said from it.
  const call = `On ${day}, ${callFromOtherRead(finding) ? 'a' : 'the'} read said: ${CALL_NOW_ASK}.`;
  return `${lead}. ${call}${later} ${tail}`;
}

// Plain 12-hour clock label for a local hour 0..23 (⑥, B-079): 0→'12am', 4→'4am',
// 12→'12pm', 23→'11pm'. Mirror of clockHourLabel in the generate-signal phrasing module —
// keep the two in sync (the client can't import the Deno detection/phrasing code).
function clockHourLabel(hour: number): string {
  const norm = ((Math.round(hour) % 24) + 24) % 24;
  const period = norm < 12 ? 'am' : 'pm';
  const h12 = norm % 12 === 0 ? 12 : norm % 12;
  return `${h12}${period}`;
}

// The cluster band in plain words (⑥): start 4 width 4 → "between 4am and 8am"; a
// wrap-around start 23 width 4 → "between 11pm and 3am". Mirror of localHourBand in phrasing.ts.
export function localHourBand(startHour: number, windowHours: number): string {
  const end = (startHour + windowHours) % 24;
  return `between ${clockHourLabel(startHour)} and ${clockHourLabel(end)}`;
}

// Chronicity recency (⑦, B-182) — days-since-last-episode in plain words. Reinforces the
// "still ongoing" honesty of the recency floor (the engine only fires when an episode is
// within ongoingRecencyDays), never a resolution claim. 0→"today", 1→"yesterday", N→"N days ago".
function recencyPhrase(daysSince: number): string {
  if (daysSince <= 0) return 'today';
  if (daysSince === 1) return 'yesterday';
  return `${daysSince} days ago`;
}

// UTC month name for the chronicity "since {month}" onset anchor (⑦) — concrete and
// trust-building, never clinical (§4.1). Mirror of onsetMonth/MONTH_NAMES in phrasing.ts
// (the RN bundle can't import the Deno module); UTC to match the engine's day-bucketing.
// KEEP IN SYNC with phrasing.ts.
const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];
export function onsetMonth(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? 'then' : MONTH_NAMES[d.getUTCMonth()];
}

// ── Display state (the quiet line, CUL-1838; ruled on CUL-1936) ───────────────
// Findings the zone can draw → live. With none, the Signal is one quiet line — a header
// and a subtitle — in one of three states, never an all-clear (§9):
//   - building  — "Too early to tell": no events yet, the first days, or a record of
//     daily looks alone (a look is never coverage, so it never ages a record into
//     "week 1", CUL-1484).
//   - stale     — "Nothing logged since {day}": 48h or more with no meal, symptom or
//     other log. ZERO EVENTS IS NEVER STALE: a record that never started has not gone
//     quiet, it has not begun.
//   - no_pattern — "No pattern right now": a substantial record (8+ events over 7+ days,
//     B-051) where nothing cleared a floor. About the DATA, never the pet's health.
// The escalate-only gap warning takes the whole card in any of the three (CUL-1468); the
// zone decides that, because it is a client read the state cannot see.
export function deriveDisplayState(
  findingCount: number,
  eventCount: number,
  hasRecentActivity: boolean,
  hasSubstantialHistory: boolean,
): DisplayState {
  if (findingCount > 0) return 'live';
  if (eventCount === 0) return 'building';
  if (!hasRecentActivity) return 'stale';
  return hasSubstantialHistory ? 'no_pattern' : 'building';
}

// The CulpritMark pulse contract (B-284 PR N2 §3) used to live here —
// `signalFindingsSignature` + `hasUnseenFinding`, which together decided whether the
// Home header's mark pulsed for an unseen finding set. CUL-600 (app-polish D4)
// deleted that cue: no looping animation in app chrome, ever. Both helpers had
// exactly that one reader, so they went with it rather than staying as a plausible-
// looking "what's new" mechanism that feeds nothing. Git holds them if a future
// surface ever needs a structural "is this finding set the one they saw" test.

// ── The quiet line's words (B-721 §9 as amended by CUL-1838, round 7 of the Signal mock) ─
// Verbatim-governed: pinned character-for-character by signalCopy.test.ts, so a voice
// edit here is a spec change. Retired with this block (CUL-1838): "We're getting to know
// {pet}", "Day N — K events so far", the watching-for list and its ghost receipts, the
// stale paragraph, the old floor line ("If something needs attention sooner, it won't
// wait for the week") and the old nothing-found sub's "keep logging, and the moment
// something clears it, it'll be here". The floor line's job — the vet's call signs are
// never behind a pattern — is now the foot's "When to call the vet ›", drawn in every
// quiet state.

/** Too early: the header. */
export const QUIET_TOO_EARLY_HEADER = 'Too early to tell';
/** Too early: what each log does now, then an honest word on patterns. "If any" keeps it
 *  from promising a pattern a quiet record will never get (round 7 · 02). */
export function quietTooEarlySub(petName: string): string {
  return `Every log goes into ${petName}'s vet report. Patterns, if any, take weeks.`;
}

/** Gone quiet: dated, never calm. When a daily look was logged after the last log, the
 *  header names what stopped — meals and symptoms — so it never contradicts the look the
 *  owner can see in Today. `day` comes from `quietDayLabel`. */
export function quietGoneQuietHeader(day: string, lookSinceLastLog: boolean): string {
  return lookSinceLastLog ? `No meals or symptoms since ${day}` : `Nothing logged since ${day}`;
}
export const QUIET_GONE_QUIET_SUB = "Signal can only read what's logged.";

/** Nothing found. "Right now" because the claim is about this read of the record, and the
 *  sub is the load-bearing clause: absence is never wellness. */
export const NO_PATTERN_HEADLINE = 'No pattern right now';
export const NO_PATTERN_SUB = "That isn't an all-clear.";

/** The {day} in the gone-quiet header: the weekday ("Tue") inside the last six local
 *  days, else the calendar date ("Sep 22"), so a weekday never names last week. The
 *  state only exists 48h+ after the last log, so "today" and "yesterday" never arise.
 *  English formatting, like every other string on the card. */
export function quietDayLabel(lastLoggedIso: string, nowMs: number): string | null {
  const ms = Date.parse(lastLoggedIso);
  const idx = localDayIndexOf(lastLoggedIso);
  if (!Number.isFinite(ms) || idx === null) return null;
  const daysBack = localDayIndex(nowMs) - idx;
  const d = new Date(ms);
  return daysBack <= 6
    ? dateTimeFormat('en-US', { weekday: 'short' }).format(d)
    : dateTimeFormat('en-US', { month: 'short', day: 'numeric' }).format(d);
}

// ── The gap warning (B-755 / CUL-14, §4.4 / G8; the watching list's one survivor) ────
// The watching system's timing and change rows retired with the quiet line (CUL-1838):
// "N of the 6 episodes a pattern needs" and "This is week N" were progress toward a
// Signal, which round 7 stopped promising. The gap lane survives because it is not
// progress, it is a concerning fact about the record, and it now takes the whole card.

/** Gap lane (escalate-only, G5) — the recent inter-episode gaps for a symptom, stated
 *  plainly ("6 days, then 3, then 2"). A TRUE fact about the record: a descriptive count
 *  in time order, never a verdict (G1), never a cause (G3), never a mechanism. The row
 *  renders only on a SHORTENING run, so no reassuring "settling"/"improving" is ever
 *  reachable (a lengthening or steady sequence renders nothing — absence ≠ wellness).
 *  B-769 (GA Phase 0, PM-ruled D4): the row LEADS with "are getting shorter" so the one
 *  escalation row is legible AS one — the raw sequence alone made the owner do the
 *  direction math. Still descriptive change, count-anchored and time-ordered (Change
 *  Contract v1.1): the detector only ever hands this a strictly-decreasing run, so the
 *  clause states the run's own defining fact, never a verdict about the pet. */
export function watchingGapRow(symptomLabel: string, gapSequence: string): string {
  return `Gaps between ${symptomLabel} episodes are getting shorter — ${gapSequence}.`;
}

// "6 days, then 3, then 2" (unit stated once when uniform) or "3 days, then 18 hours,
// then 9 hours" (each unit stated when the run crosses the day/hour boundary — an honest
// big shortening). The client mirror of generate-signal/phrasing.ts's formatGapSequence,
// re-stated here because that file is Deno-only (the watching gap row has no server
// counterpart — the server emits the gap_shortening FINDING only at the ≥4-gap firing
// floor, while this is the ≥3-gap sub-floor watching row). Kept byte-for-byte identical
// so that, once the L4 finding deploys (PR 10), the two never disagree about the same
// gaps. ROUND ONCE (min 1h), then bucket off the rounded value — bucketing off raw hours
// would let a gap in [23.5, 24) read "24 hours" yet bucket as 'hour', rendering flat-or-
// backwards prose (the server's code-review finding, mirrored).
function formatGapUnit(hours: number): { value: number; unit: 'day' | 'hour' } {
  const wholeHours = Math.max(1, Math.round(hours));
  return wholeHours >= 24
    ? { value: Math.round(wholeHours / 24), unit: 'day' }
    : { value: wholeHours, unit: 'hour' };
}

export function formatWatchingGapSequence(hoursSeq: readonly number[]): string {
  const parts = hoursSeq.map(formatGapUnit);
  if (parts.length === 0) return '';
  const uniform = parts.every((p) => p.unit === parts[0].unit);
  if (uniform) {
    const [head, ...rest] = parts;
    const first = `${head.value} ${head.unit}${head.value === 1 ? '' : 's'}`;
    return [first, ...rest.map((p) => String(p.value))].join(', then ');
  }
  return parts.map((p) => `${p.value} ${p.unit}${p.value === 1 ? '' : 's'}`).join(', then ');
}

// ── The gap row's honest rendering (GA Phase 0, adversarial finding ②) ─────────
// Day-rounding can collapse a strictly-decreasing run to equal printed values: a
// bimodal record (monthly gaps, then 30h → 26h → 25h) passes all three detector gates
// yet formats as "1 day, then 1, then 1" — and D4's "are getting shorter" cue would
// then state a direction its own receipt denies (the Change Contract's count-anchor,
// violated on the one escalate-only row). The fix lives in the RENDER, never the gate
// (the row must not drop — escalate-only): when the default units flatten any adjacent
// same-unit pair, re-render the whole run in hours (where the real decrease shows);
// when even hours flatten (sub-hour differences), the cue degrades to the neutral
// pre-D4 phrasing — the sequence still renders, it just stops claiming a direction the
// printed numbers can't show. `formatWatchingGapSequence` itself stays byte-identical
// to the server mirror; the same run-aware fix is queued for the server's
// formatGapSequence on the GA-3 redeploy (CUL-550), like B-727's server half.
function gapPartsFlatten(parts: readonly { value: number; unit: 'day' | 'hour' }[]): boolean {
  for (let i = 1; i < parts.length; i++) {
    if (parts[i].unit === parts[i - 1].unit && parts[i].value >= parts[i - 1].value) return true;
  }
  return false;
}

export function watchingGapRowFromHours(symptomLabel: string, hoursSeq: readonly number[]): string {
  const parts = hoursSeq.map(formatGapUnit);
  if (!gapPartsFlatten(parts)) {
    return watchingGapRow(symptomLabel, formatWatchingGapSequence(hoursSeq));
  }
  // Default units flatten — drop everything to hours, where a strictly-decreasing run
  // over a >1h step is visible again ("30 hours, then 26, then 25").
  const hourValues = hoursSeq.map((h) => Math.max(1, Math.round(h)));
  const strictlyDecreasingHours = hourValues.every((v, i) => i === 0 || v < hourValues[i - 1]);
  if (strictlyDecreasingHours) {
    const [head, ...rest] = hourValues;
    const sequence = [`${head} ${head === 1 ? 'hour' : 'hours'}`, ...rest.map(String)].join(', then ');
    return watchingGapRow(symptomLabel, sequence);
  }
  // Sub-hour shortening — no unit can print the decrease. Neutral pre-D4 phrasing:
  // still a true, time-ordered fact; no directional claim the numbers deny.
  return `Gaps between ${symptomLabel} episodes — ${formatWatchingGapSequence(hoursSeq)}.`;
}

// The post-log acknowledgment line (B-721 SR-3, §5.3 / §9). Shown ABOVE the still-
// readable findings between a fresh event log and the debounced regeneration settling —
// never a spinner, never blanking the findings. nyx-voice: no exclamation, second-person
// owner / third-person pet, a single ellipsis. Kept as a helper (not an inline literal)
// so it's screened by the same voice/guardrail tests as the rest of the surface.
export function ackUpdatingCopy(petName: string): string {
  return `Noted — updating ${petName}'s picture…`;
}

// The first-insight arrival's screen-reader line (CUL-636; the moment itself is CUL-601
// §4 / DP-3). The arrival's entire "something just arrived" semantic is carried by ~1.2s
// of motion and one soft tap, so an owner on VoiceOver got the tap and no words at all.
//
// IT MARKS THE OCCASION, IT DOES NOT READ THE CARD. The insight is already rendered and
// already reachable in the a11y tree by the time this fires, so repeating it here would
// make the owner hear the finding twice and hear the *occasion* never. This is the
// round-1 mock's own headline for this moment (`docs/culprit-app-polish-mockups.html`
// §02, option 2a) — deliberately NOT a claim about the pet's health, only about the
// record: a pattern exists now where none did before.
//
// Whether a line like this should also RENDER — durably, and in particular for the
// safety-led owner whose moment §4 correctly draws nothing for — is CUL-638, a PM copy
// round. This helper is announce-only and stays silent wherever the moment is silent.
export function arrivalAnnouncementCopy(petName: string): string {
  return `${petName}'s first pattern is ready`;
}

// ── Coverage diagnostics (B-053) ──────────────────────────────────────────────
// On the no_pattern surface (E2), lead with the TOP coverage diagnostic's one-line
// WHY there's no signal yet + at most one safe corrective ACTION (in place of a
// generic "no patterns yet" line). Template-only (no LLM, like reflections ③). Hard rules,
// enforced here and asserted in signalCopy.test.ts:
//   - About DATA COVERAGE, never wellness — "no pattern" never reads as "fine"
//     (clinical-guardrails / §9). No reassurance vocabulary, ever.
//   - staple_washout is EXPLANATION ONLY: it carries NO action. It must never ask
//     the owner to vary the diet (that sabotages a vet-directed elimination trial),
//     and it stays associational — never a causal claim about the protein.
//   - Warm, specific, not nagging (nyx-voice): the action is folded into the
//     surface, never a push, and never an exclamation.
export interface CoverageCopy {
  /** One-line reason there's no signal yet. */
  why: string;
  /** A single safe corrective action, or null for explanation-only diagnostics. */
  action: string | null;
}

export function coverageCopy(diagnostic: CoverageDiagnostic, petName: string): CoverageCopy {
  // B-080 (a) meal-type collapse — the LOGGED diet is treats-only on most recent days.
  // The non-negotiable honesty device (Dr. Chen + Trust, §5.1): the copy carries the
  // log-only acknowledgement ("if that's the full picture" / "if {pet} ate more than you
  // logged") — the engine sees only the log and must not imply it knows what was eaten.
  // Never a judgment of the owner, never reassurance, never causal.
  if (diagnostic.type === 'meal_type_collapse') {
    return {
      why: `On ${diagnostic.gapDays} of the last ${diagnostic.windowDays} days, only treats were logged for ${petName} — no meals, so we can't yet see a full diet to weigh against the symptoms you're tracking.`,
      action: `If that's the full picture, it's worth sharing with your vet. If ${petName} ate more than you logged, adding those meals helps us spot patterns.`,
    };
  }
  // B-080 (b) diet churn — several brand-new foods appeared while symptoms are active.
  // A coverage observation: each new food reduces what the engine can conclude. Warm and
  // non-judgmental ("trying new foods is completely understandable"), never causal, never
  // a verdict. The day count is driven by windowDays so the copy stays true if it's tuned.
  if (diagnostic.type === 'diet_churn') {
    return {
      why: `${count(diagnostic.novelFoodCount, 'new food', 'new foods')} first appeared in ${petName}'s logs in the last ${diagnostic.windowDays} days — each new food makes it harder for us to tell what might be linked to the symptoms you're tracking.`,
      action: `Trying new foods is completely understandable. If you're able to keep the diet steady for a stretch, patterns get easier to spot.`,
    };
  }
  if (diagnostic.type === 'rate_meals') {
    // ACTION diagnostic: detector ② is dormant for lack of rated meals. Rating more
    // wakes it. About coverage of appetite data, not a verdict on how the pet is.
    return {
      why: `${petName}'s meals aren't rated often enough yet for us to watch for changes in appetite.`,
      action: `Add a quick rating when you log a meal, and we'll start watching how much ${petName} eats.`,
    };
  }
  // staple_washout — EXPLANATION ONLY, no action. Honest uncertainty ("we can't tell
  // yet"), never reassurance, never a "vary the diet" ask, associational not causal.
  // B-070: the lead clause matches the staple's STRUCTURE (engine-resolved stapleSource) so
  // it never claims "every meal" when the staple is treat-borne — a false premise that could
  // misdirect an elimination-diet talk (e.g. Nyx's chicken arrives as treats; her meals are
  // tuna). The "usually as treats rather than meals" texture is descriptive, never an action
  // ("cut the treats" would be a diet-varying ask that sabotages a vet-directed trial).
  const { protein } = diagnostic;
  // stapleSource is engine-resolved (B-070). Default a MISSING value (a row cached before
  // B-070 shipped — see the field doc) to the safe day-based 'mixed' register explicitly,
  // rather than relying on undefined falling through. The Record is exhaustive by
  // construction: a future StapleSource member won't compile until its copy is written.
  const source: StapleSource = diagnostic.stapleSource ?? 'mixed';
  const leadBySource: Record<StapleSource, string> = {
    meals: `${petName} eats ${protein} in most meals`,
    treats: `${petName} has ${protein} most days, usually as treats rather than meals`,
    mixed: `${petName} eats ${protein} most days`,
  };
  return {
    why: `${leadBySource[source]}, so we can't yet tell whether it's linked to the symptoms you're tracking — there's nothing to compare it against.`,
    action: null,
  };
}

// ── Confidence tag (§6) ───────────────────────────────────────────────────────
// Calm + subordinate, and only where confidence genuinely varies. An Early
// correlation wears the provisional tag; an Established one drops the qualifier
// (absence of a tag IS the "this is solid" signal). A deterministic safety flag
// carries no confidence tag — its weight is shown by leading + the priority rail,
// and its honest framing is in the sentence itself. Returns null when no tag.
export function confidenceTag(finding: SignalFinding): string | null {
  if (finding.type === 'food_symptom_correlation' && finding.tier === 'early') {
    return 'Early pattern';
  }
  return null;
}

// ── Sample line (calm sub-line under the sentence) ────────────────────────────
// Shows the evidence weight at a glance — §6: a finding "needs its sample size
// shown". Associational only for correlations; never reassuring for the flag.
export function sampleLine(finding: SignalFinding): string {
  if (finding.type === 'incident_red_flag') {
    // The honest sample weight + provenance (§6): an AI read of the flagged photo(s), never a
    // count that implies a confirmed finding. "AI read" mirrors the detail-screen unconfirmed
    // register; the count is episode-collapsed bouts (B-368), so a re-logged bout reads as one.
    // PR-30a: a call-only card counts the reads that call, and names no photo or source.
    if (isCallOnlyFinding(finding)) {
      const noun = INCIDENT_READ_NOUN[finding.incidentType];
      return `From ${count(finding.flaggedIncidentCount, `${noun} read`, `${noun} reads`)} that call for your vet`;
    }
    return `From an AI read of ${count(finding.flaggedIncidentCount, 'logged photo', 'logged photos')}`;
  }
  if (finding.type === 'food_symptom_correlation') {
    return `${count(finding.symptomEventCount, 'episode', 'episodes')} across ${count(
      finding.matchedPairs,
      'matched day',
      'matched days',
    )} of logs`;
  }
  if (finding.type === 'reflection') {
    return `${count(finding.currentCount, 'episode', 'episodes')} this week, ${finding.priorCount} last week`;
  }
  if (finding.type === 'symptom_burden') {
    // Engines v3 PR-14d (CUL-1410): the vomits and the days they fell on — the card's own two numbers.
    return `${count(finding.count, 'vomit', 'vomits')} on ${count(finding.days, 'day', 'days')} this week`;
  }
  if (finding.type === 'symptom_worsening') {
    // Show the axis that actually rose: days for the more_days arm, episodes otherwise.
    if (finding.trigger === 'more_days') {
      return `${count(finding.currentDays, 'day', 'days')} this week, ${finding.priorDays} last week`;
    }
    return `${count(finding.currentCount, 'episode', 'episodes')} this week, ${finding.priorCount} last week`;
  }
  if (finding.type === 'symptom_chronicity') {
    // The honest denominator (§4.1): episodes across the ACTIVE weeks over the lookback —
    // never an implied continuity the data can't support ("6 of the last 8 weeks", not
    // "8 weeks"). Phrasing kept identical to the evidence + server template denominator.
    return `${count(finding.episodeCount, 'episode', 'episodes')} across ${chronicityWeeks(finding)} of the last ${Math.round(finding.windowDays / 7)} weeks`;
  }
  if (finding.type === 'postprandial_timing') {
    // The honest denominator: rapid over the episodes we could TIME, never the raw total.
    return `${finding.rapidCount} of ${count(finding.eligibleCount, 'timed episode', 'timed episodes')} within ${finding.rapidWindowMinutes} min of eating`;
  }
  if (finding.type === 'timeofday_clustering') {
    // The honest denominator: clustered over the episodes we could place on the clock.
    return `${finding.clusterCount} of ${count(finding.eligibleCount, 'timed episode', 'timed episodes')} ${localHourBand(finding.clusterStartLocalHour, finding.clusterWindowHours)}`;
  }
  if (finding.type === 'empty_stomach_timing' || finding.type === 'timing_story') {
    // The A2 timing card's meta sample (CUL-12). TimingStoryBody renders this via
    // timingStorySampleLine directly; this branch keeps sampleLine total over the union.
    return timingStorySampleLine(finding);
  }
  if (finding.type === 'trial_response') {
    // The trial card's meta sample (CUL-13). TrialResponseBody renders this via
    // trialResponseSampleLine directly; this branch keeps sampleLine total over the union.
    return trialResponseSampleLine(finding);
  }
  if (finding.type === 'stood_down') {
    // CUL-786 — a stood-down marker is one server-composed line, never a card: it has no sample,
    // no receipt, no expand. `LiveStack` renders it before InsightCard is reached; this branch
    // only keeps sampleLine total over the union (and prints nothing if ever reached).
    return '';
  }
  // The row's own line about the two readings (CUL-1414): their sources and which one stands alone.
  if (finding.type === 'weight_loss') return weightDetail(finding) ?? 'From two weigh-ins';
  if (finding.type === 'weight_recheck') return weightRecheckDetail(finding);
  if (finding.trigger === 'refused_normal_food') {
    return finding.ratedMealsConsidered > 0
      ? `Compared with ${count(finding.ratedMealsConsidered, 'recent meal', 'recent meals')}`
      : 'Compared with what you usually log';
  }
  if (finding.trigger === 'sustained_refusal') {
    // The floor: no baseline is compared, so the line says what was counted.
    const r = sustainedRefusalOf(finding);
    return r
      ? `${count(r.meals, 'rated meal', 'rated meals')} on ${count(r.days, 'day', 'days')}, ${floorAllRefused(r) ? 'all refused' : 'none eaten well'}`
      : 'Rated meals, none eaten well';
  }
  if (finding.trigger === 'refused_then_vomited') {
    // I5: no baseline is compared, so the line says what was counted and where it came from.
    const r = refusedThenVomitedOf(finding);
    return r ? `${count(r.episodeCount, 'episode', 'episodes')} you saw, each soon after a refused meal` : 'Episodes you saw, soon after a refused meal';
  }
  // CUL-2405: only the consecutive-low card compares with a usual; an unknown trigger never does.
  if (finding.trigger !== 'consecutive_low') return UNKNOWN_INTAKE_COPY.sample;
  if (intakeAllRefused(finding)) return allRefusedSample(finding.daysBelowBaseline, finding.ratedMealsConsidered);
  return `${count(finding.daysBelowBaseline, 'day', 'days')} below the usual, across ${count(
    finding.ratedMealsConsidered,
    'recent meal',
    'recent meals',
  )}`;
}

// ── `New`-for-worsening (B-721 SR-3, §3.2 / Change Contract v1.1) ──────────────
// A worsening finding whose prior week held zero episodes is NEW, not a trend: the
// count pair "N this week, 0 last week" fakes precision (0 → 4 is not a 2× rise, it's
// a first appearance), so the meta row wears a small `New` chip instead. CLIENT-
// DERIVABLE — the one v1 case of the `New` chip (timing/first-appearance for other
// types is v2, needing generate-signal prior-set memory). A type guard so the sample-
// line swap at the call site is type-safe.
export function isNewWorsening(finding: SignalFinding): finding is SymptomWorseningFinding {
  return finding.type === 'symptom_worsening' && finding.priorCount === 0;
}

// The sample line for a `New` worsening — the current axis count WITHOUT the "0 last
// week" pair the `New` chip replaces (§3.2, S10: the chip and the line must not both
// carry the novelty). priorCount === 0 ⇒ priorDays === 0 ⇒ the trigger is more_episodes
// (a flat-count more_days arm needs priorCount ≥ the episode floor), but we branch on
// the axis defensively so an unexpected shape can never print the "0 last week" this
// exists to drop. B-727 (CUL-239, GA Phase 0): the client `evidenceText` worsening branch
// below now leads its zero-prior arms with the same New fact ("New this week: …"), and the
// card a11y label carries the chip's fact (InsightCard). The ONE remaining "after none"
// surface is the SERVER card sentence, which retires with the GA-3 `generate-signal`
// redeploy — until then the sentence and the evidence phrase the same fact differently,
// never contradict.
export function worseningNewSampleLine(finding: SymptomWorseningFinding): string {
  return finding.trigger === 'more_days'
    ? `${count(finding.currentDays, 'day', 'days')} this week`
    : `${count(finding.currentCount, 'episode', 'episodes')} this week`;
}

// ── Density-withheld reflection sample line (SR-5, §3.3) ───────────────────────
// SR-4 withheld the "down from N last week" clause from the reflection SENTENCE when
// week-over-week logging density fell (`density.comparable === false`). The card-face
// sample line still carried the same week-pair ("2 episodes this week, 5 last week"),
// so the face re-asserted the exact comparison the sentence dropped and the expanded
// state (below) explains it can't trust. The client withholds it here too — the
// current week's count WITHOUT the incomparable prior — so the whole card face agrees.
// CLIENT-DERIVED + FLAG-GATED at the call site (like worseningNewSampleLine): flag-off
// keeps the shipped week-pair, so the shipped surface is byte-identical (FR-FLAG-2).

/** A FALLING reflection whose SR-4 density gate marks the week-over-week comparison
 *  incomparable (§3.3). A type guard so the sample-line swap at the call site is
 *  type-safe. Falls false for a flat reflection, an absent density (old cache), or a
 *  comparable one — every case that keeps the shipped week-pair. */
export function isReflectionDensityWithheld(finding: SignalFinding): finding is ReflectionFinding {
  return (
    finding.type === 'reflection' &&
    finding.direction === 'improving' &&
    finding.density?.comparable === false
  );
}

/** The sample line for a density-withheld falling reflection — this week's count without
 *  the "M last week" the gate withholds. Mirrors the shipped reflection sample line minus
 *  the incomparable prior. */
export function reflectionWithheldSampleLine(finding: ReflectionFinding): string {
  return `${count(finding.currentCount, 'episode', 'episodes')} this week`;
}

// ── The labeled stand-down (CUL-786 — Signal fold v1.1-a) ─────────────────────
// A marker, not a finding (lib/signal.ts StoodDownMarker): the engine's shell mints it when a
// chronicity course goes quiet on its recency floor with logging held across the gap, and the
// client renders the server's line in the card's former slot. These helpers are the client's
// only logic about it — identify it, and expire it.

/** The spec's bound: the line shows for at most seven days (until the weekly review, F5, can
 *  say the ending as a count — not yet built). Mirrors standDown.ts STOOD_DOWN_TTL_DAYS. */
export const STOOD_DOWN_TTL_DAYS = 7;

export function isStoodDown(finding: SignalFinding): finding is StoodDownMarker {
  return finding.type === 'stood_down';
}

/** True once STOOD_DOWN_TTL_DAYS have passed since the marker was minted. An unparseable
 *  `stoodDownAt` counts as expired — a line about absence with no honest clock is not shown.
 *  Takes `nowMs` explicitly: the one clock read on the Signal surface, and it can only ever
 *  REMOVE a line (never re-open a card — the fold spec's DF-5 forbids that direction). */
export function stoodDownExpired(marker: StoodDownMarker, nowMs: number): boolean {
  const minted = Date.parse(marker.stoodDownAt);
  if (!Number.isFinite(minted)) return true;
  return nowMs - minted >= STOOD_DOWN_TTL_DAYS * 86_400_000;
}

// ── Universal banned-vocabulary screen (SR-5, §3.5) ───────────────────────────
// Mirror of phrasing.ts GLYPH_RE / PERCENT_RE + hasBannedSignalVocabulary — the RN
// bundle can't import the Deno module, so the universally-banned Signal vocabulary
// (direction glyphs → S5, percentages → S3) is duplicated here like the banner regexes
// below. KEEP IN SYNC with phrasing.ts. Screens CLIENT-COMPOSED copy that folds in owner
// free-text (the med-on-board line's drug name), so a "%" in a real name like
// "Baytril 2.5%" can never reach a Signal card (B-733).
const SIGNAL_GLYPH_RE = /[↑↓→←➘➚➔⬆⬇]|->|<-|\bslope\b/i;
const SIGNAL_PERCENT_RE = /%|\bpercent(?:ages?|iles?)?\b/i;
export function hasBannedSignalVocabulary(text: string): boolean {
  const t = text ?? '';
  return SIGNAL_GLYPH_RE.test(t) || SIGNAL_PERCENT_RE.test(t);
}

// ── Med-on-board context line (SR-5, §5.4 / §9) ───────────────────────────────
// The slate-toned context line on a correlation or timing card when a medication course
// is active in the finding window (SR-4 attaches `medContext`). Stated as a bare fact —
// never an explanation, never a verdict, no causal adjacency (§5.4).
//
// The drug label is OWNER FREE-TEXT carried VERBATIM from generate-signal — a drug name
// is data, not generated copy, and screening it server-side would corrupt a legitimate
// name like "Baytril 2.5%" (medContext.ts §resolveDrugLabel documents this). So the
// COMPOSED line is screened HERE against the universally-banned Signal vocabulary (§3.5):
// a "%" in a drug name trips the percent screen (B-733). If it trips, the line is DROPPED
// (null) rather than rendered — the med context is non-essential decoration on a BENIGN
// (insight-lane) card, so its silence never reassures and never inverts a safety finding
// (the banner's fail-safe posture). doseCount is pluralised (B-733): the §9 copy hardcodes
// "doses", but a course can hold exactly one administered dose.

/** The finding's med-on-board context, or undefined for the types SR-4 never decorates
 *  (only correlation + the two timing findings carry it). */
export function medContextOf(finding: SignalFinding): MedOnBoardContext | undefined {
  if (
    finding.type === 'food_symptom_correlation' ||
    finding.type === 'postprandial_timing' ||
    finding.type === 'timeofday_clustering' ||
    finding.type === 'empty_stomach_timing' ||
    finding.type === 'timing_story' ||
    finding.type === 'trial_response'
  ) {
    return finding.medContext;
  }
  return undefined;
}

/** The composed §9 med-on-board line, or null when the finding carries no context, the
 *  facts are degenerate (blank label / non-positive count — the server guarantees neither,
 *  but this reads a cache), or the composed sentence trips the guardrail screen (§3.5). */
export function medContextLine(finding: SignalFinding): string | null {
  const ctx = medContextOf(finding);
  const label = ctx?.drugLabel?.trim();
  if (!ctx || !label || !Number.isFinite(ctx.doseCount) || ctx.doseCount < 1) return null;
  const line = `During an active ${label} course — ${count(ctx.doseCount, 'dose logged', 'doses logged')}.`;
  return hasBannedSignalVocabulary(line) ? null : line;
}

// ── Tap-to-expand evidence (§3.2) ─────────────────────────────────────────────
// The honest detail behind the card, revealed on tap — how an owner trusts a card
// enough to act on it. Associational framing on correlations (a pattern in the
// logs, not a proven link). The safety flag points at the vet and never reassures.
// The §9 adjacency note names the sign the card is NOT about (CUL-778). The engine marks only
// a cough-or-vomit card, so `null` is unreachable by construction; callers keep a two-sign
// fallback so the sentence can never be wrong.
function adjacencyOtherSign(symptomType: SymptomChronicityFinding['symptomType']): 'coughing' | 'vomiting' | null {
  if (symptomType === 'cough') return 'vomiting';
  if (symptomType === 'vomit') return 'coughing';
  return null;
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export function evidenceText(
  finding: SignalFinding,
  petName: string,
  /** The clock a call now is read against (PR-30c). Absent keeps "now", the loud form. */
  nowMs?: number,
): string {
  if (finding.type === 'incident_red_flag') {
    // PR-30c (CUL-1739): after its first day a call now quotes the read with its day, in the
    // past tense, and keeps the ask. Every other card is untouched.
    const saidIso = datedCallNowIsoOf(finding, nowMs);
    const dated = saidIso !== null ? datedCallNowEvidence(finding, petName, saidIso) : null;
    if (dated !== null) return dated;
    // Tap-to-expand evidence (B-340): names WHAT the photo showed + the symptom + the pet, is
    // honest about the AI provenance (an automated read of a single photo, unconfirmed), and routes
    // to the vet. ESCALATE-ON-PRESENCE — NEVER reassures (the "not confirmed / not a diagnosis"
    // clause is a provenance disclaimer, immediately followed by the vet ask, never an all-clear),
    // NEVER diagnoses, NEVER assigns a cause. The date lives in the main card sentence, so the
    // tap-through adds the provenance + why-it-matters rather than repeating it.
    const ask = incidentRedFlagAsk(finding);
    if (isCallOnlyFinding(finding)) {
      // PR-30a (K1 = A): a read's call with no photo finding. That it is a read and not a
      // diagnosis, then the ask; never a source, which the row cannot back. The record's own
      // card says why it called.
      const noun = INCIDENT_READ_NOUN[finding.incidentType];
      const lead =
        finding.flaggedIncidentCount === 1
          ? `The read of ${petName}'s ${noun} is an automated read, not a confirmed finding and not a diagnosis.`
          : `The reads of ${petName}'s ${noun} logs are automated reads, not confirmed findings and not a diagnosis.`;
      return `${lead} ${capitalize(ask)}: the read itself says why.${laterCallTodaySentence(finding)}`;
    }
    const symptom = INCIDENT_NOUN[finding.incidentType]; // 'vomiting' | 'stool' (neutral, never "loose stool")
    const phrase = incidentFlagPhrase(finding.flags);
    const single = finding.flaggedIncidentCount === 1;
    const lead = single
      ? `A photo you logged of ${petName}'s ${symptom} showed ${phrase}`
      : `Photos you logged of ${petName}'s ${symptom} have shown ${phrase}`;
    const readNoun = single ? 'a single photo' : 'those photos';
    // PR-30a: a new-rule call asks in the map's words; every other card keeps the shipped line.
    // A call from a different read than the flagged photo is dated as its own (adversarial #3).
    const otherRead =
      finding.tierIso !== undefined && callFromOtherRead(finding)
        ? `A read on ${localCallDay(finding.tierIso)?.long ?? shortDateUTC(finding.tierIso)} says to ${ask}.${laterCallTodaySentence(finding)} `
        : '';
    const tail =
      incidentCallOf(finding) === null
        // CUL-2675 (a): the earlier-rule card's photo flag is a floor sign: the floor's words.
        ? `${capitalize(FLOOR_ASK.inline)}: they can look at what you logged and tell you what it means.`
        : otherRead
          ? `${otherRead}Your vet can look at what you logged and tell you what it means.`
          : `${capitalize(ask)}: they can look at what you logged and tell you what it means.${laterCallTodaySentence(finding)}`;
    return `${lead} — an automated read of ${readNoun}, not a confirmed finding and not a diagnosis. ${tail}`;
  }
  if (finding.type === 'food_symptom_correlation') {
    const symptom = symptomWord(finding.symptomType);
    const window = Math.round(finding.correlationWindowHours);
    // A JOINT candidate (B-351 slice 6) earns one extra clause, and it is the honest
    // one: WHY the app can't say which protein it is. The card sentence already carries
    // the resolving action, so the tap-through explains the evidence rather than
    // repeating the ask. `finding.protein` already names every member of the cluster.
    // NOT "…it's both of them or either one" (an earlier draft) — that forecloses
    // "neither", which is a stronger claim than an associational finding can support: the
    // pattern could be driven by something not on this list at all.
    //
    // The follow-on differs by the ENGINE's resolved guidance, never by a client decision.
    // On an active diet trial the app must not suggest varying a vet-directed elimination
    // diet, so it routes to the vet instead. Anything other than an explicit 'feed_apart'
    // takes the safe branch, so a row cached before that field existed — or any future path
    // that forgets to set it — can never surface the trial-breaking wording.
    const cantSeparate = isJointCandidate(finding)
      ? ` Those proteins always turn up together in what you've logged, so this pattern can't tell them apart yet.` +
        (finding.jointGuidance === 'feed_apart'
          ? ` Feeding one without the other would start to separate them.`
          : ` Your vet is the right person to weigh that up before you change anything.`)
      : '';
    return (
      `Across ${count(finding.matchedPairs, 'matched day', 'matched days')} of logs, ${petName}'s ${symptom} ` +
      `has tended to follow meals containing ${finding.protein} within about ${window} hours.` +
      cantSeparate +
      ` This is a pattern in your logs, not a proven link — worth mentioning to your vet.`
    );
  }
  if (finding.type === 'reflection') {
    const symptom = symptomWord(finding.symptomType);
    // CUL-1216 (BRK-4): a falling pair the SR-4 density gate marked incomparable never mints
    // "down from N" here either. The face already swaps to this week's count alone
    // (`isReflectionDensityWithheld`) and the expanded box says why (`DENSITY_WITHHELD`), so
    // this text states the week's count and nothing about last week — no second sentence
    // about the gate, which the box beside it already carries. This path is live for every
    // account (the shipped card's expand and the Design v2 screen's *Why* both read it).
    // The same swap `isReflectionDensityWithheld` makes (spelled out: a type guard would
    // narrow the else-branch of an already-narrowed reflection to `never`).
    const withheld = finding.direction === 'improving' && finding.density?.comparable === false;
    const trend = withheld
      ? null
      : finding.direction === 'improving'
        ? `down from ${count(finding.priorCount, 'episode', 'episodes')} the week before`
        : 'about the same as the week before';
    return (
      `We've logged ${count(finding.currentCount, 'episode', 'episodes')} of ${symptom} for ${petName} this week${trend ? ` — ${trend}` : ''}. ` +
      `This is a count we're tracking with you — not a diagnosis, and not a verdict on how ${petName} is doing. Keep logging and we'll keep watching the trend.`
    );
  }
  if (finding.type === 'symptom_burden') {
    // Engines v3 PR-14d (CUL-1410). Why this card speaks with no earlier week to compare to: the
    // count or the run is the finding. Counts and days only — no cause, no severity word, and the
    // ask the server's tier chose, in the server's own words.
    // CUL-1575: over an incomplete read the count and the run are floors, as the engine says.
    const atLeast = finding.countIsFloor === true ? 'at least ' : '';
    if (finding.tier === 'today' && !finding.persistenceArm) {
      // A 'today' held over an incomplete read (the server's holdPriorTier) with no qualifying run
      // in what loaded: the count, never a run the record did not show.
      return (
        `We've logged ${atLeast}${count(finding.count, 'vomit', 'vomits')} for ${petName} this week. An earlier update ` +
        `asked for a call to your vet today, and part of the record didn't load for this one — a read of ` +
        `your logs, not a diagnosis.`
      );
    }
    if (finding.tier === 'today') {
      return (
        `${petName} has vomited on ${atLeast}${count(finding.runDays, 'day', 'days')} in a row. Vomiting that comes back day ` +
        `after day is worth a call to your vet today, whatever the week before looked like — a read of your logs, ` +
        `not a diagnosis.`
      );
    }
    if (finding.countArm) {
      return (
        `We've logged ${atLeast}${count(finding.count, 'vomit', 'vomits')} for ${petName} in the last ${finding.windowDays} ` +
        `days, on ${atLeast}${count(finding.days, 'day', 'days')}. That many in a week is worth booking a vet visit soon, ` +
        `whatever the week before looked like — a read of your logs, not a diagnosis.`
      );
    }
    return (
      `${petName} vomited on ${atLeast}${count(finding.runDays, 'day', 'days')} in a row earlier this week. A run like that is ` +
      `worth booking a vet visit soon — a read of your logs, not a diagnosis.`
    );
  }
  if (finding.type === 'symptom_worsening') {
    const symptom = symptomWord(finding.symptomType);
    // B-727 (CUL-239 client half, GA Phase 0): a zero-prior worsening is a FIRST
    // APPEARANCE, not a trend — the retired "after none the week before" dressed 0 → N
    // as a comparison (fake trend precision, the same reason the §3.2 New chip replaced
    // the "0 last week" pair). The zero-prior arms lead with the New fact — SCOPED:
    // "the first in over a week", because the payload carries only the two 7-day
    // windows, so an unscoped "new" would assert lifetime novelty the data can't
    // support (a 3-weeks-ago relapse with an empty prior week is priorCount 0 —
    // adversarial ③). The isNew branch comes FIRST in each tier: priorCount === 0
    // ⇒ trigger is more_episodes today (see worseningNewSampleLine), but a
    // version-skewed cache must never reach a zero-pair "up from 0 days" arm while
    // the New chip also shows (S10: one carrier). The server card sentence retires
    // its own "after none" with the GA-3 redeploy — its replacement must keep a
    // week-scope cue too (recorded on CUL-550).
    // CUL-989 / CUL-1575 (the adversarial pass on #1055): over an incomplete read every count is
    // a floor, and the week before is a floor too, so the comparison goes (the engine's floor
    // sentence drops it) and so does the New arm's "first in over a week". This expand sits
    // directly above the phone script, which already says "at least"; the two must agree.
    if (finding.countIsFloor === true) {
      // The tier's own ask, in the order the card face states it (the second adversarial pass).
      const ask =
        finding.tier === 'firm'
          ? 'Symptoms on most days is a pattern worth a vet visit soon — a read of your logs, not a diagnosis.'
          : finding.tier === 'soft'
            ? "It's a pattern in your logs, not a diagnosis — worth keeping an eye on, and a word with your vet if it carries on."
            : "It's a pattern in your logs, not a diagnosis — worth a word with your vet, and keeping an eye on whether it carries on.";
      return (
        `We've logged at least ${count(finding.currentCount, 'episode', 'episodes')} of ${symptom} for ${petName} ` +
        `on at least ${count(finding.currentDays, 'day', 'days')} this week. Part of ${petName}'s record didn't load, ` +
        `so the real numbers may be higher, and last week isn't compared. ${ask}`
      );
    }
    const isNew = finding.priorCount === 0;
    const priorPhrase = `up from ${count(finding.priorCount, 'episode', 'episodes')} the week before`;
    // Firm tier — symptoms on most days. Phrase the rise on the axis that actually rose
    // (the trigger). For more_days the episode count is flat-or-falling, so compare on
    // days, not episodes (adversarial review — avoids the "4 episodes, up from 6" miscount).
    if (finding.tier === 'firm') {
      if (isNew) {
        return (
          `New this week: ${count(finding.currentCount, 'episode', 'episodes')} of ${symptom} logged for ${petName} ` +
          `on ${count(finding.currentDays, 'day', 'days')} — the first in over a week. Symptoms on most days is a ` +
          `pattern worth a vet visit soon — a read of your logs, not a diagnosis.`
        );
      }
      if (finding.trigger === 'more_days') {
        return (
          `We've logged ${symptom} for ${petName} on ${count(finding.currentDays, 'day', 'days')} this week, up ` +
          `from ${count(finding.priorDays, 'day', 'days')} the week before. Symptoms on most days is a pattern ` +
          `worth a vet visit soon — a read of your logs, not a diagnosis.`
        );
      }
      return (
        `We've logged ${count(finding.currentCount, 'episode', 'episodes')} of ${symptom} for ${petName} on ` +
        `${count(finding.currentDays, 'day', 'days')} this week, ${priorPhrase}. Symptoms on most days is a pattern ` +
        `worth a vet visit soon — a read of your logs, not a diagnosis.`
      );
    }
    if (isNew) {
      // Standard, first appearance — the New fact leads, week-scoped; no zero-count pair.
      return (
        `New this week: ${count(finding.currentCount, 'episode', 'episodes')} of ${symptom} logged for ${petName} — ` +
        `the first in over a week. It's a pattern in your logs, not a diagnosis — worth a word with your vet, and ` +
        `keeping an eye on whether it carries on.`
      );
    }
    // The more_days-only arm (same episode count, more spread): talk in days, gentlest ask.
    if (finding.trigger === 'more_days') {
      return (
        `We've logged ${symptom} for ${petName} on ${count(finding.currentDays, 'day', 'days')} this week, up from ` +
        `${count(finding.priorDays, 'day', 'days')} the week before. It's a pattern in your logs, not a diagnosis — ` +
        `worth keeping an eye on, and a word with your vet if it carries on.`
      );
    }
    // Standard — an episode-count rise, not dense.
    return (
      `We've logged ${count(finding.currentCount, 'episode', 'episodes')} of ${symptom} for ${petName} this week, ` +
      `${priorPhrase}. It's a pattern in your logs, not a diagnosis — worth a word with your vet, and keeping an ` +
      `eye on whether it carries on.`
    );
  }
  if (finding.type === 'symptom_chronicity') {
    // Tap-to-expand evidence (⑦, B-182): names DURATION + RECURRENCE + COUNT + still-ongoing
    // recency, routed to the vet on the resolved tier. DESCRIPTIVE only — never a cause, never a
    // mechanism/severity verdict, never a diagnosis, never reassures (§4.7). The honest
    // denominator is the active weeks over the lookback; the recency clause carries the
    // "ongoing/unresolved" honesty (the engine only fired because the last episode is recent).
    const symptom = symptomWord(finding.symptomType);
    const weeks = Math.round(finding.windowDays / 7);
    const vetAsk = finding.tier === 'firm' ? 'booking a vet visit' : 'a word with your vet';
    // CUL-989 / CUL-1575 (the adversarial pass on #1055): over an incomplete read the counts are
    // floors and the onset month is the one date that reads younger than the course, so the floor
    // arm drops the month and says "at least", as the engine's sentence and the script below do.
    const lead =
      finding.countIsFloor === true
        ? `We've logged at least ${count(finding.episodeCount, 'episode', 'episodes')} of ${symptom} for ${petName} ` +
          `across at least ${chronicityWeeks(finding)} of the last ${weeks} weeks, the most recent ` +
          `${recencyPhrase(finding.daysSinceLastEpisode)}. Part of ${petName}'s record didn't load, so the real numbers ` +
          `may be higher. A symptom that keeps recurring over weeks is worth ${vetAsk}`
        : `Since ${onsetMonth(finding.firstOnsetIso)}, we've logged ${count(finding.episodeCount, 'episode', 'episodes')} of ` +
          `${symptom} for ${petName} across ${chronicityWeeks(finding)} of the last ${weeks} weeks, the most recent ` +
          `${recencyPhrase(finding.daysSinceLastEpisode)}. A symptom that keeps recurring over weeks is worth ${vetAsk}`;
    // §9 adjacency (CUL-676). The card face carries the server-composed sentence, but the
    // EXPAND is composed here — so without this the disclosure vanished exactly where an
    // owner goes for more detail (adversarial pass, 2026-08-28). Names misattribution, not
    // overlap: either count can be understated as readily as overstated.
    // Reworded 2026-09-01 (CUL-778): the PM read "easily confused" on device and could not
    // tell what it meant. The clause now names the other sign as logged, carries its own
    // premise (see the matching note on templateChronicity in generate-signal/phrasing.ts),
    // attributes the blur to the SIGNS rather than to the owner's logging, and sits BEFORE
    // the disclaimer so the expand closes on the same line the card does.
    if (!finding.coughVomitAdjacent) return `${lead} — a read of your logs, not a diagnosis.`;
    const other = adjacencyOtherSign(finding.symptomType);
    const bridge = other ? `${capitalize(other)} is logged too.` : 'Coughing and vomiting are both logged.';
    return (
      `${lead}. ${bridge} A cough can look like retching, and a hard one can end in vomiting, so the two ` +
      `can be hard to tell apart even when you're watching closely — either count could run low as easily as ` +
      `high. Worth raising both with your vet together. This is a read of your logs, not a diagnosis.`
    );
  }
  if (finding.type === 'postprandial_timing') {
    // Tap-to-expand evidence (§3.3): show the actual observed timings (the median minutes,
    // since the window is a descriptive bucket, not a clinical threshold) + the honesty
    // context "of N total, M could be timed". Timing ONLY — no food/cause/mechanism (§9.1/
    // §9.2). The food forms live in the payload for the Step-9 vet report, not here.
    const symptom = symptomWord(finding.symptomType);
    return (
      `Of ${petName}'s ${count(finding.totalEpisodes, 'episode', 'episodes')} of ${symptom} in the last ` +
      `${finding.windowDays} days, ${finding.eligibleCount} could be timed against a recent feeding — and ` +
      `${finding.rapidCount} of those happened within ${finding.rapidWindowMinutes} minutes of eating ` +
      `(typically about ${finding.medianMinutesSinceFeeding} minutes). This is a timing pattern in your ` +
      `logs, not a diagnosis — worth mentioning to your vet.`
    );
  }
  if (finding.type === 'empty_stomach_timing') {
    // Tap-to-expand evidence (L1, CUL-7/CUL-12): the honest denominator + the actual observed
    // long-gap timing (the median hours). TIMING ONLY — the band, never the syndrome ('empty
    // stomach'/'bilious' — MECHANISM_RE), never a food/cause, never a feeding-schedule
    // suggestion (G3). Never inverted: a below-floor result never reached here.
    const symptom = symptomWord(finding.symptomType);
    return (
      `Of ${petName}'s ${count(finding.totalEpisodes, 'episode', 'episodes')} of ${symptom} in the last ` +
      `${finding.windowDays} days, ${finding.eligibleCount} could be timed against a recent meal — and ` +
      `${finding.longCount} of those came ${finding.longGapHours} or more hours after eating (typically about ` +
      `${finding.medianHoursSinceFeeding} hours). This is a timing pattern in your logs, not a diagnosis — ` +
      `worth mentioning to your vet.`
    );
  }
  if (finding.type === 'timing_story') {
    // Tap-to-expand evidence (the A2 combined card, CUL-12): both phenotypes count-anchored
    // over the ONE shared eligible denominator. TIMING ONLY, same guardrail class as its parts
    // — no syndrome, no food/cause, no management advice.
    const symptom = symptomWord(finding.symptomType);
    return (
      `Of ${petName}'s ${count(finding.totalEpisodes, 'episode', 'episodes')} of ${symptom} in the last ` +
      `${finding.windowDays} days, ${finding.eligibleCount} could be timed against a recent meal. ` +
      `${finding.rapid.count} came within ${finding.rapidWindowMinutes} minutes of eating; ${finding.long.count} ` +
      `came ${finding.longGapHours} or more hours after. This is a timing pattern in your logs, not a diagnosis ` +
      `— worth mentioning to your vet.`
    );
  }
  if (finding.type === 'timeofday_clustering') {
    // Tap-to-expand evidence (§4): the honest denominator ("of N total, M had a clear time")
    // + the clock band in plain words. Timing ONLY — no cause/mechanism (§4.5). The IANA zone
    // rides the payload for the Step-9 vet report, not this owner-facing copy.
    const symptom = symptomWord(finding.symptomType);
    const band = localHourBand(finding.clusterStartLocalHour, finding.clusterWindowHours);
    return (
      `Of ${petName}'s ${count(finding.totalEpisodes, 'episode', 'episodes')} of ${symptom} in the last ` +
      `${finding.windowDays} days, ${finding.eligibleCount} had a clear enough time to place in the day — and ` +
      `${finding.clusterCount} of those happened ${band}. This is a timing pattern in your logs, not a ` +
      `diagnosis — worth mentioning to your vet.`
    );
  }
  if (finding.type === 'trial_response') {
    // The trial card's "why we're showing this" (L2, CUL-13): frames the honest DENOMINATOR (counts
    // from logged days, both stretches) and routes to the vet. COUNT-ANCHORED, NEVER a verdict on the
    // trial (the RTM/confound box + the §3.4 adjacency below carry the "can't say why yet" honesty);
    // NO attribution (G1), NO syndrome (G3). The pooled counts + day-count are in the lead sentence,
    // so this adds the framing rather than repeating them.
    const weeks = baselineWeeksOf(finding);
    return (
      `These are counts from the days you logged — during the trial, and in the ` +
      `${weeks === 1 ? 'week' : `${weeks} weeks`} before it. A change like this is worth reviewing with your ` +
      `vet. It's a read of your logs, never a verdict on the trial.`
    );
  }
  if (finding.type === 'stood_down') {
    // CUL-786 — no expand on the stand-down line: the sentence IS the whole surface (the server's
    // `text`), and an evidence view under a sentence about absence would be the reassurance the
    // line exists to refuse. Kept only so evidenceText stays total over the union.
    return '';
  }
  if (isWeightFinding(finding)) {
    return `This compares ${petName}'s latest weigh-in with the highest one before it. It's a read of your logs, not a diagnosis.`;
  }
  // I5 (PR-30s): on the two other intake cards the refused-then-vomited facts follow the card's own
  // reason, as a sentence of their own (empty when the cache carries none).
  const i5 = refusedThenVomitedLine(finding, petName);
  const i5Tail = i5 ? ` ${i5}` : '';
  if (finding.trigger === 'sustained_refusal') {
    // The floor's whole claim: the counts, what is counted, and why there is no comparison. A
    // free-fed bowl and an unrated meal are not counted; neither is said to be eaten.
    const r = sustainedRefusalOf(finding);
    // A window that opens at a meal eaten well has a recent normal, so it never says there is none.
    const noNormal = r?.opensAtGoodMeal === true ? '' : ", so there's no recent normal to compare with";
    return r
      ? `${sustainedRefusalSentence(r, petName, finding.species)} Only meals you watched and rated are counted, and none in that time was rated "ate most" or better${noNormal}.${i5Tail}`
      : `${petName} hasn't eaten well at any meal you watched and rated lately${sustainedRefusalAsk(finding.species)}${i5Tail}`;
  }
  if (finding.trigger === 'refused_then_vomited') {
    // Only witnessed vomits count (a found pile's time is a guess), and nothing is said of the
    // nights she refused and did not vomit: ratings are exception-only, so no rate is honest.
    const floorTail = intakeMeetsCatFloor(finding, nowMs) ? ` ${petName} ${NO_GOOD_MEAL_CLAUSE}, so ${FLOOR_ASK.inline}.` : '';
    return i5
      ? `${i5} Only vomiting you saw is counted, each time measured from a meal you marked Refused.${floorTail}`
      : `${petName} vomited soon after turning down a meal. That's worth mentioning to your vet.${floorTail}`;
  }
  if (finding.trigger === 'refused_normal_food') {
    const food = finding.refusedFoodLabel ?? 'a food they normally finish';
    // CUL-2680: the mirror of phrasing.ts's floor sentence for this trigger.
    if (intakeMeetsCatFloor(finding, nowMs)) {
      return `${petName} just turned down ${food}, which is normally eaten, and ${NO_GOOD_MEAL_CLAUSE}. Eating less can be an early sign something's off, so ${FLOOR_ASK.inline}.${i5Tail}`;
    }
    return (
      `${petName} just turned down ${food}, which is normally eaten. Eating less can be an early sign ` +
      `something's off, so it's worth keeping an eye on — and a word with your vet if it carries on.${i5Tail}`
    );
  }
  // CUL-2405: an unknown trigger reads at its most cautious, never as the consecutive-low card.
  if (finding.trigger !== 'consecutive_low') return `${unknownIntakeSentence(petName)}${i5Tail}`;
  if (intakeAllRefused(finding)) {
    // CUL-2424: the mirror of phrasing.ts templateIntakeDecline's all-refused sentence, with the
    // comparison this card's expanded text always carries.
    return (
      `${petName} refused every meal you rated ${allRefusedSpan(finding.daysBelowBaseline)}, compared with ` +
      `${count(finding.ratedMealsConsidered, 'recent meal', 'recent meals')}. Refusing food can be an early sign ` +
      (intakeMeetsCatFloor(finding, nowMs)
        ? `something's off, so ${FLOOR_ASK.inline}.${i5Tail}`
        : `something's off, so it's worth keeping an eye on — and a word with your vet if it carries on.${i5Tail}`)
    );
  }
  if (intakeMeetsCatFloor(finding, nowMs)) {
    // CUL-2680: a cat (any species but a dog) with no meal eaten well in 24 h is the floor,
    // whatever the card's trigger. The mirror of phrasing.ts templateIntakeDecline.
    return (
      `${petName} has eaten less than usual for ${count(finding.daysBelowBaseline, 'day', 'days')}, ` +
      `compared with ${count(finding.ratedMealsConsidered, 'recent meal', 'recent meals')}, and ${NO_GOOD_MEAL_CLAUSE}. ` +
      `Eating less can be an early sign something's off, so ${FLOOR_ASK.inline}.${i5Tail}`
    );
  }
  return (
    `${petName} has eaten less than usual for ${count(finding.daysBelowBaseline, 'day', 'days')}, ` +
    `compared with ${count(finding.ratedMealsConsidered, 'recent meal', 'recent meals')}. Eating less can be ` +
    `an early sign something's off, so it's worth keeping an eye on — and a word with your vet if it carries on.${i5Tail}`
  );
}

// ── Reflection density + trial adjacency (SR-5, §3.3 / §3.4 / §9) ──────────────
// The FALLING reflection's expanded-state extras, consuming SR-4's `density` payload and
// the one trial predicate (`isTrialRunning`, lib/dietTrial — resolved by the caller and
// passed as a boolean, never re-derived here). All EXPANDED-ONLY and FALLING-ONLY
// (`direction === 'improving'`): a flat reflection gets neither — its "about the same" is
// not a comparison to withhold (§3.2 — falling only) nor a weakening to caveat (§3.4 —
// weakening only). The card FACE stays sentence-only (S1/S10); nothing here renders
// collapsed.
//
// Two mutually-exclusive density lines, keyed on the SR-4 gate:
//   • comparable      → the DISCLOSURE line (§9 verbatim): the day counts that back the
//     "down from N" the sentence still carries.
//   • NOT comparable  → the WITHHELD line: the server already dropped "down from N" from
//     the sentence (and the client dropped it from the sample line); this says why.

/** The expanded density box title — the round-2.1 mock's "Counted honestly" (the design
 *  authority for this surface; a §9 copy-table addition is flagged for PM). */
export const DENSITY_BOX_TITLE = 'Counted honestly';

/** The trial adjacency line (§3.4 verbatim) — appended to a FALLING reflection's expanded
 *  text while a trial is running. Dr. Chen-sanctioned §9 copy; weakening-only, expand-only. */
export const TRIAL_ADJACENCY =
  "A quieter week partway through a diet trial isn't the trial's verdict — the full run is what makes it readable.";

/**
 * The density-WITHHELD line for a not-comparable falling reflection. B-733 / Dr. Chen
 * reword of the §9 verbatim ("…so we can't tell yet whether there was less to log").
 *
 * WHY IT DEVIATES FROM §9: the gate measures "days-with-any-log", NOT symptom-specific
 * coverage — a week of meals-only logging keeps the day count up while symptom logging
 * lapses (the adversarial-review residual behind B-733). The §9 line's "whether there was
 * less to log" reads as if the gate could adjudicate whether the quiet is real, which
 * over-claims what days-with-any-log can see. This grounds the uncertainty in the actual
 * measure — fewer LOGGED DAYS can look like fewer episodes — and declines the comparison
 * rather than promising a later verdict ("yet"). Never reassures (it withholds the
 * reassuring read); fail-toward-escalation (§3.3). The §9 copy-table edit is a flagged
 * Tier-2 change awaiting PM approval.
 */
export const DENSITY_WITHHELD =
  "You also logged on fewer days this week, so we're not comparing it with last week — fewer logged days can look like fewer episodes on their own.";

/** The disclosure line for a COMPARABLE falling reflection — §9 verbatim: the logged-day
 *  counts that back the comparison the sentence carries. */
export function densityDisclosureLine(density: ReflectionDensity): string {
  return `Counted from days you logged: ${density.currentLoggingDays} this week, ${density.priorLoggingDays} last.`;
}

export interface ReflectionExpanded {
  /** The density line (disclosure when comparable, withheld when not), or null when the
   *  reflection isn't falling or carries no density payload (an old cached row). */
  densityLine: string | null;
  /** The mid-trial adjacency line (§3.4), or null when not falling / no trial running. */
  trialAdjacency: string | null;
}

/** The expanded-state extras for a reflection — the density line + the trial adjacency,
 *  each null when it doesn't apply. Pure; the caller renders them (both null → the caller
 *  draws no box). `trialRunning` is `isTrialRunning` resolved upstream. */
export function reflectionExpandedExtras(
  finding: ReflectionFinding,
  trialRunning: boolean,
): ReflectionExpanded {
  if (finding.direction !== 'improving') {
    return { densityLine: null, trialAdjacency: null };
  }
  const d = finding.density;
  const densityLine = d ? (d.comparable ? densityDisclosureLine(d) : DENSITY_WITHHELD) : null;
  return { densityLine, trialAdjacency: trialRunning ? TRIAL_ADJACENCY : null };
}

// ── v1.1-b (CUL-787): the counted 4-week compare INSIDE the standing safety card ──
// The change an easing chronic course shows lives in the chronicity card's OWN expand and
// phone script — never a separate calm card (the engine mutes the reflection lane while any
// symptom is chronic, and that valve stays shut), nothing on the face, nothing in the
// sentence (§3.5 — week-pair framing stays barred there). Two-sided by construction (S2 —
// both halves always printed, a zero is "0", never an absence claim), count-anchored and
// time-ordered, never a verdict word (no "down"/"better"/"improving"/"quieter"). When the
// pair is FALLING the why-it-stands clause renders beneath: the ask does not move because a
// count did. When it is rising or flat the sentence and the ask already carry it — nothing.

/** The why-it-stands clause (Dr. Chen, fold session 2026-09-03; reworded under option (a),
 *  PM 2026-09-03, so it clears the causal screen — "before a cause is found" tripped
 *  CAUSAL_RE, the very vocabulary the clause exists to avoid). No mechanism, no cause, no
 *  diagnosis: it names what a falling count does NOT settle, and where the whole run goes. */
export const CHRONICITY_WHY_IT_STANDS =
  "Fewer lately doesn't change the ask — a course that eases before it's been looked into hasn't been explained, and your vet will want the whole run.";

/** Whole weeks per half (28d → 4). The label denominator, derived from the payload so a
 *  changed lookback can never leave a stale "4" on the card. */
function compareHalfWeeks(c: ChronicityCompare): number {
  return Math.max(1, Math.round(c.halfDays / 7));
}

/** "{w} weeks" / "1 week" — the singular exists for the label's sake only (a 7-day half is
 *  unreachable at the shipped lookback, but "1 weeks" must not be the day it becomes reachable). */
function weeksWord(w: number): string {
  return w === 1 ? '1 week' : `${w} weeks`;
}

/** The pair is FALLING when the recent half holds fewer episodes than the half before. Flat
 *  and rising are not "falling" — the clause is for the one direction an owner could read as
 *  the ask having lapsed. */
export function isChronicityCompareFalling(c: ChronicityCompare): boolean {
  return c.recentCount < c.priorCount;
}

/** The Shape-C two-row compare (§4): the recent half above the half before, both counts
 *  printed, bars proportional to the larger. Both rows wear the symptom hue descriptively
 *  (a pattern wears the hue; a calm-toned recent row beside a rose prior row would be
 *  reassurance by colour), muted only at a true zero. */
export function chronicityCompareRows(c: ChronicityCompare): [CompareRow, CompareRow] {
  const w = compareHalfWeeks(c);
  return [
    { label: `Recent ${weeksWord(w)}`, count: c.recentCount, tone: c.recentCount >= 1 ? 'concern' : 'muted' },
    { label: `The ${w} before`, count: c.priorCount, tone: c.priorCount >= 1 ? 'concern' : 'muted' },
  ];
}

/** The logged-days line under the compare — the denominators, where the reader meets the
 *  claim (C-3). The disclosure form by default. The withheld form ONLY when the pair is
 *  FALLING and the recent half was thinner-logged (§3.3 — the gate reads a falling pair
 *  only; a rising comparison is never gated, and "a lower count there" is a false sentence
 *  over a rise — the CUL-787 adversarial pass rendered it on 8 vs 6). Grounded in logged
 *  days exactly as DENSITY_WITHHELD is (B-733 — the gate sees days-with-any-log, never
 *  symptom coverage). Both counts stay printed above it either way (S2); this line only
 *  says how far the recent one may be read. */
export function chronicityCompareDensityLine(c: ChronicityCompare): string {
  const w = compareHalfWeeks(c);
  if (c.comparable || !isChronicityCompareFalling(c)) {
    return `Counted from days you logged: ${c.recentLoggingDays} in the recent ${weeksWord(w)}, ${c.priorLoggingDays} in the ${w} before.`;
  }
  return `You also logged on fewer days in the recent ${weeksWord(w)} — ${c.recentLoggingDays}, against ${c.priorLoggingDays} before — so a lower count there can be fewer logs, not fewer episodes.`;
}

export interface ChronicityCompareExpanded {
  rows: [CompareRow, CompareRow];
  densityLine: string;
  /** The why-it-stands clause, present only when the pair is falling. */
  whyItStands: string | null;
}

/**
 * A vomit chronicity course's FALLING compare beside a pet not known to be eating (CUL-1216,
 * BRK-6): an empty stomach has less to bring up, so "Recent 4 weeks: 2 · the 4 before: 12" is
 * the reassuring composition §5.2 forbids beside a refusal. The card stays (it is safety, and
 * its ask does not move); only the pair goes, in the expand and in the phone script alike.
 * A rise or a flat pair, and every other symptom, keep printing.
 */
export function chronicityCompareWithheld(f: SymptomChronicityFinding, withholdFallingVomit: boolean): boolean {
  return withholdFallingVomit && f.symptomType === 'vomit' && f.compare != null && isChronicityCompareFalling(f.compare);
}

/** Everything the chronicity expand's "Counted honestly" box renders, or null when the cached
 *  finding carries no compare (an old cache — the pre-v1.1-b expand, byte-identical), or when
 *  the compare is withheld beside a not-eating record (`chronicityCompareWithheld`). */
export function chronicityCompareExtras(
  f: SymptomChronicityFinding,
  withholdFallingVomit: boolean,
): ChronicityCompareExpanded | null {
  const c = f.compare;
  // CUL-1575: over an incomplete read the halves are floors and the engine's sentence states
  // none of them, so the box is withheld with the script's row.
  if (!c || f.countIsFloor === true || chronicityCompareWithheld(f, withholdFallingVomit)) return null;
  return {
    rows: chronicityCompareRows(c),
    densityLine: chronicityCompareDensityLine(c),
    whyItStands: isChronicityCompareFalling(c) ? CHRONICITY_WHY_IT_STANDS : null,
  };
}

/** The one two-sided phone-script row (the issue's form verbatim: "Recent 4 weeks: 2 · the 4
 *  before: 12"), with the logged-day denominators on the same row — the script is read aloud
 *  to a vet, so the scope travels with the claim rather than in a box the owner may not
 *  read out. Each denominator is SPOKEN ("27 of the recent 28 days"): the adversarial pass
 *  read the first cut aloud and "logged on 27 and 28 of those days" parsed as two dates
 *  beside a "First logged: July" row, with no antecedent for "those days". Never a
 *  direction word. */
export function chronicityComparePhoneScriptFact(c: ChronicityCompare): PhoneScriptFact {
  const w = compareHalfWeeks(c);
  return {
    label: `Recent ${weeksWord(w)}`,
    value: `${c.recentCount} · the ${w} before: ${c.priorCount} · logged on ${c.recentLoggingDays} of the recent ${c.halfDays} days, and ${c.priorLoggingDays} of the ${c.halfDays} before`,
  };
}

// ══════════════════════════════════════════════════════════════════════════════
// Receipts (SR-1, B-721) — pure models for the Signal evidence strips.
// ══════════════════════════════════════════════════════════════════════════════
// The design-uplift receipt system (docs/nyx-signal-home-requirements.md §4). Every
// model below is derived from the finding's EXISTING counts — no new payload, no
// lib/signal.ts change (§4 Engineering): the dot lane draws one dot per TIMEABLE
// episode, split by the named window; the compare prints the two counts the sentence
// subordinates; the phone script restates the facts a vet call needs. The un-timeable
// remainder is always disclosed, never hidden (S2 control-side, S10 earn-its-place).
//
// Only the two timing types render a card-face strip (§4 assignments). Correlation,
// intake-decline, reflection and every safety card face stay sentence-only (S1/S10)
// — plainness on the safety face is itself the severity signal (S1). These helpers
// are pure so the geometry + copy are unit-testable off-device.

// Above this many TIMEABLE episodes, individual dots stop being countable, so the dot
// lane degrades to the Shape C compare — never to bins (§4 / SD-4). A legibility
// constant, not a clinical threshold; the A→C degradation is asserted at cap±1.
export const DOT_LANE_MAX = 12;

/** A single episode mark on the dot lane: horizontal position 0..1 and whether it
 *  falls inside the named window. Positions are spread evenly WITHIN each zone — the
 *  honest facts are the in/out SPLIT and the COUNT, not a per-episode offset the
 *  payload doesn't carry (so the lane never implies a precision it can't back). */
export interface LaneDot {
  pos: number;
  inWindow: boolean;
}
/** The named window as a [start,end] fraction of the lane. Two entries when a clock
 *  band wraps past midnight (e.g. 11pm–3am). */
export interface LaneBand {
  start: number;
  end: number;
}
export interface DotLaneModel {
  dots: LaneDot[];
  bands: LaneBand[];
  /** Evenly-spaced axis words under the lane (§4 "minimal axis words"). The ⑤/⑥ lanes use
   *  three; the A2 combined lane uses four (`ate · 30m · 2h · 6h+`). A 3-tuple is a valid
   *  string[], so relaxing this from a fixed tuple is backward-compatible with dotLaneModel. */
  axis: string[];
}

function clampCount(n: number, max: number): number {
  return Math.max(0, Math.min(Math.round(n), Math.round(max)));
}

// The gaps outside the given bands over [0,1] — the region the out-of-window dots
// live in. Bands are assumed within [0,1]; overlaps are merged by the sweep.
function complementIntervals(bands: LaneBand[]): LaneBand[] {
  const sorted = [...bands].sort((a, b) => a.start - b.start);
  const gaps: LaneBand[] = [];
  let cursor = 0;
  for (const b of sorted) {
    if (b.start > cursor) gaps.push({ start: cursor, end: b.start });
    cursor = Math.max(cursor, b.end);
  }
  if (cursor < 1) gaps.push({ start: cursor, end: 1 });
  return gaps;
}

// Spread n points evenly across the UNION of the given intervals, centred by
// arc-length so the first/last dots don't hug the edges. Degenerate (zero-width)
// intervals stack the points at the start rather than dividing by zero.
function spreadInIntervals(intervals: LaneBand[], n: number): number[] {
  if (n <= 0) return [];
  const widths = intervals.map((i) => Math.max(0, i.end - i.start));
  const total = widths.reduce((a, b) => a + b, 0);
  const anchor = intervals[0]?.start ?? 0.5;
  if (total <= 0) return Array.from({ length: n }, () => anchor);
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    let t = ((i + 0.5) / n) * total; // centred arc-length position
    for (let k = 0; k < intervals.length; k++) {
      if (t <= widths[k] || k === intervals.length - 1) {
        out.push(intervals[k].start + Math.min(t, widths[k]));
        break;
      }
      t -= widths[k];
    }
  }
  return out;
}

// Postprandial band: the eating-relative window as a fraction of a nominal 2h lane
// (the axis reads `ate · {window}m · 2h+`). Clamped so a tiny or huge window still
// draws a legible band.
function postprandialBands(windowMinutes: number): LaneBand[] {
  const NOMINAL_MAX_MIN = 120;
  const end = Math.min(0.5, Math.max(0.12, windowMinutes / NOMINAL_MAX_MIN));
  return [{ start: 0, end }];
}

// Time-of-day band: the clock band as a fraction of the 24h lane, split into two
// segments when it wraps past midnight.
function timeOfDayBands(startHour: number, windowHours: number): LaneBand[] {
  const start = ((((startHour % 24) + 24) % 24) / 24);
  const w = Math.max(0, Math.min(24, windowHours)) / 24;
  const end = start + w;
  if (end <= 1) return [{ start, end }];
  return [
    { start, end: 1 },
    { start: 0, end: end - 1 },
  ];
}

/** The dot-lane geometry for a timing finding (§4 Shape A). One dot per timeable
 *  episode: `inCount` inside the named window, the rest (`eligibleCount − inCount`)
 *  outside but present — the exceptions are the honesty. Dots are returned in
 *  left-to-right order so the render is stable. */
export function dotLaneModel(finding: TimingFinding): DotLaneModel {
  const bands =
    finding.type === 'postprandial_timing'
      ? postprandialBands(finding.rapidWindowMinutes)
      : timeOfDayBands(finding.clusterStartLocalHour, finding.clusterWindowHours);
  const inCount = clampCount(
    finding.type === 'postprandial_timing' ? finding.rapidCount : finding.clusterCount,
    finding.eligibleCount,
  );
  const outCount = Math.max(0, clampCount(finding.eligibleCount, finding.eligibleCount) - inCount);
  const inPos = spreadInIntervals(bands, inCount);
  const outPos = spreadInIntervals(complementIntervals(bands), outCount);
  const dots: LaneDot[] = [
    ...inPos.map((pos) => ({ pos, inWindow: true })),
    ...outPos.map((pos) => ({ pos, inWindow: false })),
  ].sort((a, b) => a.pos - b.pos);
  const axis: [string, string, string] =
    finding.type === 'postprandial_timing'
      ? ['ate', `${finding.rapidWindowMinutes}m`, '2h+']
      : ['12am', '12pm', '12am'];
  return { dots, bands, axis };
}

/** True when the timeable-episode count exceeds the legibility cap, so the card-face
 *  strip degrades from the dot lane to the Shape C compare (§4). */
export function timingReceiptDegrades(finding: TimingFinding): boolean {
  return finding.eligibleCount > DOT_LANE_MAX;
}

// ══ Real-time distribution (Option A) — docs/nyx-postprandial-receipt-requirements.md ══
// The postprandial receipt's DEFAULT state plots each timeable episode at its TRUE
// minutes-after-eating, on an expanded-early scale so the clinically-relevant first
// half-hour is legible (D2). Pure + unit-tested; the renderer (PR 2) consumes it only
// when the detector ships `eligibleMinutes[]` (§5). Absent ⇒ the even-spread `dotLaneModel`
// fallback above, byte-identical to today. A confident cluster never renders on unreliable
// timing — the gate (`timingUnreliable`) routes those to the split (§2/§6).

// Expanded-early scale (§3): the first EARLY_MIN minutes take EARLY_FRAC of the lane; the
// rest of the nominal window compresses into the tail.
export const POSTPRANDIAL_EARLY_MIN = 30;
export const POSTPRANDIAL_EARLY_FRAC = 0.6;
export const POSTPRANDIAL_MAX_MIN = 120;

/** Fraction 0..1 along the lane for a minutes-since-feeding value, on the expanded-early
 *  scale. Clamped to [0, POSTPRANDIAL_MAX_MIN] (a late outlier pins to the lane end, never
 *  overflows). Monotonic non-decreasing, so left-to-right order === time order. */
export function postprandialPos(minutes: number): number {
  const m = Math.max(0, Math.min(minutes, POSTPRANDIAL_MAX_MIN));
  if (m <= POSTPRANDIAL_EARLY_MIN) return (m / POSTPRANDIAL_EARLY_MIN) * POSTPRANDIAL_EARLY_FRAC;
  return (
    POSTPRANDIAL_EARLY_FRAC +
    ((m - POSTPRANDIAL_EARLY_MIN) / (POSTPRANDIAL_MAX_MIN - POSTPRANDIAL_EARLY_MIN)) *
      (1 - POSTPRANDIAL_EARLY_FRAC)
  );
}

/** A single plotted episode: its lane fraction, whether it fell in the rapid window, and a
 *  deterministic vertical jitter ROW (0 centred, negative up, positive down) so near-ties
 *  don't overprint. Row → px is the renderer's call; the row keeps the geometry testable. */
export interface DistributionDot {
  pos: number;
  inWindow: boolean;
  jitterRow: number;
}
export interface DistributionAxisTick {
  pos: number;
  label: string;
}
export interface PostprandialDistributionModel {
  /** Left-to-right, ascending time. Length === eligibleCount. */
  dots: DistributionDot[];
  /** The rapid window as [0, bandEnd] fraction; the dashed edge is the boundary. */
  bandEnd: number;
  /** Median rapid timing as a lane fraction, or null when unknown. */
  medianPos: number | null;
  axis: DistributionAxisTick[];
}

// Minimum x-gap (lane fraction) before two dots are treated as colliding — about one 8px dot
// on a ~280px lane. A near-tie bumps to the next jitter row rather than overprinting.
const DIST_COLLISION_GAP = 0.03;

// Deterministic beeswarm rows for ASCENDING positions: greedily place each dot in the lowest
// row whose last dot is ≥ gap away, then map row index 0,1,2,3,4… to signed offsets
// 0,−1,+1,−2,+2… (alternating around the centre line). No RNG — tests can pin it.
function assignJitterRows(sortedPositions: number[]): number[] {
  const lastXByRow: number[] = [];
  return sortedPositions.map((x) => {
    let row = 0;
    while (lastXByRow[row] !== undefined && x - lastXByRow[row] < DIST_COLLISION_GAP) row++;
    lastXByRow[row] = x;
    return row === 0 ? 0 : row % 2 === 1 ? -Math.ceil(row / 2) : Math.ceil(row / 2);
  });
}

// The honest positioned axis — real minute values at their true (non-linear) positions, so
// "30m" sits on the window edge (postprandialPos(30) === EARLY_FRAC), fixing the shipped
// mid-lane mislabel. Coupled to the shipped 30-min rapid bucket; revisit if it goes per-finding.
const POSTPRANDIAL_AXIS: DistributionAxisTick[] = [
  { pos: 0, label: 'ate' },
  { pos: postprandialPos(15), label: '15m' },
  { pos: postprandialPos(30), label: '30m' },
  { pos: postprandialPos(60), label: '1h' },
  { pos: postprandialPos(120), label: '2h' },
];

/** True when the finding carries real per-episode timings (§5 payload shipped) — so the
 *  distribution state is renderable. Absent ⇒ the even-spread `dotLaneModel` fallback. */
export function hasRealTimings(finding: PostprandialTimingFinding): boolean {
  return Array.isArray(finding.eligibleMinutes) && finding.eligibleMinutes.length > 0;
}

/** The gate (§2/§7): render the honest split instead of a confident cluster when the detector
 *  could not stand behind the timing. FAIL-SAFE — real timings present but reliability unknown
 *  (undefined) counts as unreliable; only an explicit `timingReliable === true` clears the gate,
 *  so an un-vetted finding never defaults into the cluster. False when no real timings exist (the
 *  fallback path owns that case). */
export function timingUnreliable(finding: PostprandialTimingFinding): boolean {
  return hasRealTimings(finding) && finding.timingReliable !== true;
}

/** The distribution-state geometry (§3): one dot per timed-eligible episode at its true
 *  minutes-after-eating on the expanded-early scale, split in/out of the rapid window, with
 *  deterministic jitter, the median tick and the honest axis. Reads `eligibleMinutes`. Callers
 *  select this state per the §2 ordering — only when `hasRealTimings` AND not `timingUnreliable`
 *  (→ split) AND not `timingReceiptDegrades` (→ compare). */
export function postprandialDistributionModel(
  finding: PostprandialTimingFinding,
): PostprandialDistributionModel {
  // Drop any non-finite entry defensively (a malformed cache row degrades to fewer dots
  // rather than a NaN position — matching the median guard below); clamp to the lane, then
  // sort so left-to-right === time order.
  const minutes = (finding.eligibleMinutes ?? [])
    .filter((m) => Number.isFinite(m))
    .map((m) => Math.max(0, Math.min(m, POSTPRANDIAL_MAX_MIN)))
    .sort((a, b) => a - b);
  const positions = minutes.map(postprandialPos);
  const rows = assignJitterRows(positions);
  const dots: DistributionDot[] = minutes.map((m, i) => ({
    pos: positions[i],
    inWindow: m <= finding.rapidWindowMinutes,
    jitterRow: rows[i],
  }));
  const medianPos = Number.isFinite(finding.medianMinutesSinceFeeding)
    ? postprandialPos(finding.medianMinutesSinceFeeding)
    : null;
  return {
    dots,
    bandEnd: postprandialPos(finding.rapidWindowMinutes),
    medianPos,
    axis: POSTPRANDIAL_AXIS,
  };
}

// A compact clock range for a compare-row label: 4→8/4 → "4am–8am".
function hourRangeLabel(startHour: number, windowHours: number): string {
  const end = (startHour + windowHours) % 24;
  return `${clockHourLabel(startHour)}–${clockHourLabel(end)}`;
}

/** A stacked-compare row (§4 Shape C): a label, a printed count, and the tone its bar
 *  wears. `concern` = the pattern side (rose, the symptom hue used descriptively, as
 *  the dots are); `muted` = the control side (neutral); `calm` (teal) is reserved for
 *  a genuine before/after improvement compare — unused in SR-1, built for reuse. */
export interface CompareRow {
  label: string;
  count: number;
  tone: 'concern' | 'muted' | 'calm';
  /** OPTIONAL two-sided "N · was M" form (CUL-13 trial rows). When set, the count renders as
   *  "{count} · was {baseline}" and the bar scales against the max of BOTH counts across all rows,
   *  so a reduction reads as a shorter bar. Absent on every timing/⑤/⑥ row → the shipped single-count
   *  render, byte-identical (the flag-off / pre-CUL-13 contract). Never a verdict — G2's two-sided
   *  count is always safe (a zero is "0 · was 7", never an inverted "no empty-stomach vomiting"). */
  baseline?: number;
}

/** The two-sided compare for a timing finding — the pattern side vs the rest of the
 *  timeable episodes. Used both as the card-face receipt when the dot lane degrades,
 *  and as the expanded-state control side (§4). Both counts always printed. */
export function timingCompareRows(finding: TimingFinding): [CompareRow, CompareRow] {
  if (finding.type === 'postprandial_timing') {
    const inn = clampCount(finding.rapidCount, finding.eligibleCount);
    return [
      { label: `Within ${finding.rapidWindowMinutes} min of eating`, count: inn, tone: 'concern' },
      { label: 'Timed, but later', count: Math.max(0, finding.eligibleCount - inn), tone: 'muted' },
    ];
  }
  const inn = clampCount(finding.clusterCount, finding.eligibleCount);
  return [
    {
      label: hourRangeLabel(finding.clusterStartLocalHour, finding.clusterWindowHours),
      count: inn,
      tone: 'concern',
    },
    { label: 'Other times of day', count: Math.max(0, finding.eligibleCount - inn), tone: 'muted' },
  ];
}

/** The honest remainder line for a timing expand: the episodes that couldn't be
 *  placed against the window at all (§4 "N episodes weren't near any logged meal").
 *  Null when every episode was timeable (nothing to disclose). */
export function timingControlDisclosure(finding: TimingFinding): string | null {
  const untimed = Math.max(0, finding.totalEpisodes - finding.eligibleCount);
  if (untimed <= 0) return null;
  return finding.type === 'postprandial_timing'
    ? `${count(untimed, 'episode', 'episodes')} ${untimed === 1 ? "wasn't" : "weren't"} near any logged meal`
    : `${count(untimed, 'episode', 'episodes')} didn't have a clear enough time to place`;
}

/** A full-sentence a11y label for the dot lane (§11 "a11y labels are full sentences").
 *  Mirrors what the sample line already says, phrased as a sentence for a screen
 *  reader that lands on the strip. */
export function dotLaneA11yLabel(finding: TimingFinding): string {
  if (finding.type === 'postprandial_timing') {
    return `${finding.rapidCount} of ${count(finding.eligibleCount, 'timed episode', 'timed episodes')} fell within ${finding.rapidWindowMinutes} minutes of eating.`;
  }
  return `${finding.clusterCount} of ${count(finding.eligibleCount, 'timed episode', 'timed episodes')} fell ${localHourBand(finding.clusterStartLocalHour, finding.clusterWindowHours)}.`;
}

/** A full-sentence a11y label for a stacked compare — reads the labelled counts in
 *  order so a screen reader hears the whole comparison, not two loose numbers. A two-sided
 *  row (CUL-13 trial) reads "…, 4, was 8" so the screen reader hears both counts; a single-
 *  count row is unchanged (byte-identical for every timing/⑤/⑥ caller). */
export function stackedCompareA11yLabel(rows: CompareRow[]): string {
  return rows.map((r) => (r.baseline != null ? `${r.label}, ${r.count}, was ${r.baseline}` : `${r.label}, ${r.count}`)).join('; ') + '.';
}

// ══ The A2 combined timing card (Signals v2 / B-755 / CUL-12, D1) ══════════════
// The timing_story card (both phenotypes) and the lone empty_stomach_timing card share
// this face + expand: a THREE-band Shape-C compare (≤30m / in between / 6h+, every count
// printed — S2, never a numerator-only visual), and an expand carrying per-phenotype dot
// lanes, the early-morning clock lane, the honest un-timeable remainder, the §5.4 med
// line, the L3 photographed-content lines, and a plain for-your-vet relay. Every string
// here is TIMING-ONLY: it names the band, never the syndrome ('empty stomach'/'bilious'
// are the vet's inference — the server bars them with MECHANISM_RE, and these hand-
// written strings stay clean by the same rule), never a food/form, never a cause, never a
// management suggestion (G1/G3). A below-floor phenotype is a small count in a band, never
// an inverted "no empty-stomach vomiting" claim (G2 — the counts are two-sided).

/** The A2 card's badge — a plain category tag, sibling to the correlation 'Early pattern'. */
export const TIMING_STORY_BADGE = 'Timing pattern';

// Normalized reads of the fields that sit in different places on the two shapes:
// timing_story nests the long/clock evidence under `.long`; empty_stomach_timing carries
// it at the top level. One accessor set so nothing downstream branches on the type again.
function longCountOf(f: TimingStoryLike): number {
  return f.type === 'timing_story' ? f.long.count : f.longCount;
}
function clockOf(
  f: TimingStoryLike,
): { band?: { startLocalHour: number; windowHours: number }; count?: number } {
  return f.type === 'timing_story'
    ? { band: f.long.clockBand, count: f.long.clockCount }
    : { band: f.clockBand, count: f.clockCount };
}
// ⑤'s config is a fixed 30 min; timing_story carries it, empty_stomach_timing doesn't (its
// meal lane treats the rapid boundary as a schematic axis tick, never a highlighted band).
function rapidBoundaryMinutes(f: TimingStoryLike): number {
  return f.type === 'timing_story' ? f.rapidWindowMinutes : 30;
}

/** The A2 meta sample line: "{eligible} timed of {total} episodes · {window} days" (the
 *  mock's meta row) — the honest denominator up front: how many of all the episodes could
 *  be placed against a meal at all. */
export function timingStorySampleLine(f: TimingStoryLike): string {
  return `${f.eligibleCount} timed of ${count(f.totalEpisodes, 'episode', 'episodes')} · ${f.windowDays} days`;
}

/** The A2 face — the three-band Shape-C compare over the shared eligible denominator, each
 *  count printed (S2). TIME-ORDERED (§4.1): ≤rapid / in between / ≥long, every label anchored
 *  to its boundary so the middle band never has to be inferred (pm-feature-review). The band
 *  that is a PATTERN wears the symptom hue (concern); the rest are muted. On the combined story
 *  BOTH ends are patterns (⑤ + L1 both fired); on a LONE empty-stomach card ⑤ did NOT fire, so
 *  its rapid band rides muted — matching the meal lane's paled rapid dots and the lead, which
 *  names only the long phenotype (a rose rapid band there would assert a pattern the card never
 *  found). Only the long band is ever unconditionally concern. */
export function timingStoryBandRows(f: TimingStoryLike): [CompareRow, CompareRow, CompareRow] {
  const mins = rapidBoundaryMinutes(f);
  const rapidTone: CompareRow['tone'] = f.type === 'timing_story' ? 'concern' : 'muted';
  return [
    { label: formatTimingBandLabel('rapid', mins, f.longGapHours), count: f.bandCounts.rapid, tone: rapidTone },
    { label: formatTimingBandLabel('mid', mins, f.longGapHours), count: f.bandCounts.mid, tone: 'muted' },
    { label: formatTimingBandLabel('long', mins, f.longGapHours), count: f.bandCounts.long, tone: 'concern' },
  ];
}

// The meal-relative lane's three zones as [start,end] fractions. Equal-ish thirds with the
// two phenotype ends as the highlightable bands; the middle is the in-between gap. The
// positions are schematic (the payload carries band COUNTS, not per-episode times), so the
// zones are legibility-sized, not time-proportional — the axis words label them.
const MEAL_LANE_ZONES = {
  rapid: { start: 0, end: 0.3 },
  mid: { start: 0.3, end: 0.7 },
  long: { start: 0.7, end: 1 },
} as const;

/** The A2 meal-relative dot lane (Shape A) — every timed-eligible episode placed in its
 *  band on an `ate · 30m · 2h · 6h+` axis. For the combined story BOTH phenotype bands
 *  (rapid + long) are highlighted; a lone empty-stomach card highlights only the long band
 *  (its rapid dots ride pale — present, but not this card's pattern). Positions are the
 *  honest even-spread WITHIN each zone (the dotLaneModel discipline — the split and the
 *  count are the facts, not a per-episode offset the payload can't back). */
export function timingStoryMealLaneModel(f: TimingStoryLike): DotLaneModel {
  // Unlike dotLaneModel's binary in/out split (where `out` is derived by subtraction), the A2
  // meal lane is a TERNARY split — rapid/mid/long are three independent payload counts — so each
  // is clamped to eligibleCount independently; a well-formed payload has them partition the
  // eligible set (dots.length === eligibleCount), and a malformed one degrades safely (the
  // renderer's DOT_LANE_MAX gate below reads dots.length, so an over-count simply hides the lane).
  const rapidIn = f.type === 'timing_story'; // a lone empty-stomach card's rapid band is not the pattern
  const zones: { zone: LaneBand; n: number; inWindow: boolean }[] = [
    { zone: MEAL_LANE_ZONES.rapid, n: f.bandCounts.rapid, inWindow: rapidIn },
    { zone: MEAL_LANE_ZONES.mid, n: f.bandCounts.mid, inWindow: false },
    { zone: MEAL_LANE_ZONES.long, n: f.bandCounts.long, inWindow: true },
  ];
  const dots: LaneDot[] = zones
    .flatMap(({ zone, n, inWindow }) =>
      spreadInIntervals([zone], clampCount(n, f.eligibleCount)).map((pos) => ({ pos, inWindow })),
    )
    .sort((a, b) => a.pos - b.pos);
  const bands: LaneBand[] = rapidIn
    ? [MEAL_LANE_ZONES.rapid, MEAL_LANE_ZONES.long]
    : [MEAL_LANE_ZONES.long];
  return { dots, bands, axis: ['ate', `${rapidBoundaryMinutes(f)}m`, '2h', `${f.longGapHours}h+`] };
}

/** The A2 early-morning clock lane (Shape A) — the LONG episodes placed by time of day,
 *  the concentration band highlighted (§2 L1: no separate clock card; the 2–8am fact is the
 *  empty-stomach card's evidence). Null when the finding carries no clock band (no valid
 *  timezone was available — never guessed, §4.2). */
export function timingStoryClockLaneModel(f: TimingStoryLike): DotLaneModel | null {
  const { band, count: inBand } = clockOf(f);
  if (!band || inBand == null) return null;
  const total = longCountOf(f);
  const bands = timeOfDayBands(band.startLocalHour, band.windowHours);
  const inCount = clampCount(inBand, total);
  const outCount = Math.max(0, clampCount(total, total) - inCount);
  const dots: LaneDot[] = [
    ...spreadInIntervals(bands, inCount).map((pos) => ({ pos, inWindow: true })),
    ...spreadInIntervals(complementIntervals(bands), outCount).map((pos) => ({ pos, inWindow: false })),
  ].sort((a, b) => a.pos - b.pos);
  return { dots, bands, axis: ['12am', '6am', '12pm', '6pm'] };
}

// CUL-1195 — PROVISIONAL wording, Dr. Chen's to ratify at the CUL-583 sitting (nyx-voice). The
// long band is timed from the last meal EATEN (CUL-1122), which is true, and a cat who turns down
// dinner and vomits minutes later still lands in it, the band whose owner reading is the
// harmless-looking one. So the face says how many of the long episodes followed a refused bowl.
// "Followed" is sequence, never cause. Present-only: null at zero or on a cache written before the
// field, because "none followed a refused meal" would reassure over a record whose bowls are rated
// only by exception (CUL-1118). Clamped to the long count, so a malformed cache can never print
// "12 of the 11".
// I4 (ruling sheet §2.7, PM 10/02): the card surfaces that print the refused-bowl count end on this
// tail, a sentence of its own, never a fragment. It is the guard against the hunger reading ("give
// her a snack") of a vomit long after eating. One constant so the timing card, the trial card and
// the Patterns panel cannot drift; the terse Home row omits it because it opens the card.
export const REFUSAL_VET_TAIL = "That's worth mentioning to your vet.";

// CUL-2405: an intake trigger this build does not know. The server can ship a new trigger before
// the app build that names it, and every switch below once fell through to the consecutive-low
// copy: "eaten less than usual … compared with 6 recent meals … if it carries on" on a card
// whose own claim may be "call your vet today". So the consecutive-low copy is named, never
// defaulted to, and the default is the most cautious intake wording this build has: no baseline
// ("less than usual", "below the usual", "compared with"), no "if it carries on", and the
// loudest vet ask any intake card carries (the sustained-refusal floor's call today). It can
// out-ask the unknown card's own sentence; that residual errs loud, by design (clinical-guardrails).
// A client default protects only builds that carry it.
export const UNKNOWN_INTAKE_COPY = {
  /** The strip's name line, and so Home's headline (`signalTitle`). */
  name: 'Something in recent meals',
  /** The sample line and the strip's count line: where the facts came from, no count it cannot back. */
  sample: 'From the meals you logged',
  /** The ask, verbatim, as Home and the evidence text say it. A trigger this build does not know
   *  is the floor (CUL-2667), so it is the floor's own words. */
  ask: FLOOR_ASK.inline,
  /** The evidence row's concern. */
  concern: 'something in recent meals',
} as const;

/** The cautious evidence sentence for an unknown intake trigger. */
export function unknownIntakeSentence(petName: string): string {
  return `Something in ${petName}'s recent meals stood out in what you logged. ${capitalize(UNKNOWN_INTAKE_COPY.ask)}.`;
}

/** I5 (Engines v3 PR-30s): the refused-then-vomited facts on an intake card, or null. Present only
 *  on caches written under `engines_v3_en5`; a malformed count reads as absent, never as a zero. */
export function refusedThenVomitedOf(finding: SignalFinding): RefusedThenVomitedFacts | null {
  if (finding.type !== 'intake_decline') return null;
  const r = finding.refusedThenVomited;
  if (!r) return null;
  const ok = (n: number) => Number.isFinite(n) && n >= 1;
  // A cache written before `firstLocalDay` (none: the field shipped with the trigger) or a
  // malformed one reads as absent.
  return ok(r.episodeCount) && ok(r.dayCount) && ok(r.windowMinutes) && typeof r.firstLocalDay === 'string' ? r : null;
}

/** I5's sentence, the mirror of `refusedThenVomitedSentence` in generate-signal/phrasing.ts (keep
 *  the two in sync; the parity test pins them). Sequence, never cause; never "nausea", never
 *  "picky"; counts and a date the owner can check, and I4's vet tail. On a `refused_then_vomited`
 *  card it is the claim; on the other two intake cards it is the extra line under the sentence.
 *  Null when the cache carries no facts: nothing is ever said of their absence. */
export function refusedThenVomitedLine(finding: SignalFinding, petName: string): string | null {
  const r = refusedThenVomitedOf(finding);
  if (!r) return null;
  const times = r.episodeCount === r.dayCount ? '' : `${r.episodeCount} times, `;
  return `${petName} vomited within ${r.windowMinutes} minutes of turning down a meal ${times}on ${r.dayCount} days since ${shortDateUTC(r.firstLocalDay)}. ${REFUSAL_VET_TAIL}`;
}

/** The face line under an intake card's sentence: I5's line on the two cards whose own claim is
 *  something else. Null on the `refused_then_vomited` card, whose sentence already says it. */
export function intakeRefusedThenVomitedFaceLine(finding: SignalFinding, petName: string): string | null {
  if (finding.type !== 'intake_decline' || finding.trigger === 'refused_then_vomited') return null;
  return refusedThenVomitedLine(finding, petName);
}

/** The sustained-refusal floor's facts off a cached card, or null when the card is another trigger
 *  or the cache is malformed (a malformed cache never prints "NaN meals"). */
export function sustainedRefusalOf(finding: SignalFinding): SustainedRefusalFacts | null {
  if (finding.type !== 'intake_decline' || finding.trigger !== 'sustained_refusal') return null;
  const r = finding.sustainedRefusal;
  if (!r) return null;
  const ok = (n: number) => Number.isFinite(n) && n >= 1;
  const okZero = (n: number) => Number.isFinite(n) && n >= 0;
  return ok(r.meals) && ok(r.days) && ok(r.windowHours) && okZero(r.refused) && okZero(r.picked) && (r.some === undefined || okZero(r.some)) ? r : null;
}

/**
 * CUL-2424 (PM ruling (a) + option 1, 2026-11-05): a consecutive-low card whose recent rated meals
 * were all refused. The engine sets the fact (`allRefused`); no surface infers it from a score.
 * Such a card is worded as refusal on every surface, never "eating less".
 */
export function intakeAllRefused(finding: SignalFinding): boolean {
  return finding.type === 'intake_decline' && finding.trigger === 'consecutive_low' && finding.allRefused === true;
}

/**
 * CUL-2593 (PM ruling option (1), 2026-11-06): an all-refused card asks for a call today unless the
 * pet is a dog (a cat's liver window is about 48 hours). A cat, `'other'` or a missing species asks
 * the louder one. The mirror of generate-signal detection.ts `allRefusedCallsToday`; keep the two in sync.
 */
export function intakeAllRefusedCallsToday(finding: SignalFinding): boolean {
  return intakeAllRefused(finding) && finding.type === 'intake_decline' && finding.species !== 'dog';
}

/** D3's window (clinical-guardrails line 85): no meal rated Most or All in this many hours.
 *  The mirror of detection.ts `NO_GOOD_MEAL_HOURS`. */
export const NO_GOOD_MEAL_HOURS = 24;

/** Why a partial intake card takes the floor. The mirror of phrasing.ts `NO_GOOD_MEAL_CLAUSE`. */
export const NO_GOOD_MEAL_CLAUSE = "hasn't eaten most of any meal you rated in the last 24 hours";

/**
 * CUL-2680 (adversarial pass 1, F4): an intake card's SENTENCE at the moment of showing. The
 * server wrote it at its last run; a cat who crossed 24 h without a good meal since then has a
 * stored sentence that still says "a word with your vet if it carries on" while Home's own ask,
 * the banner and the strip (all on the clock, `intakeMeetsCatFloor`) say the floor. So when the
 * clock says the floor and the stored sentence does not, the sentence is re-phrased here in the
 * server's floor form (phrasing.ts templateIntakeDecline). Every other card, and an intake card
 * whose sentence already says the floor, returns the server's sentence verbatim. Read by the
 * card's face, the Signal screen and Home's arrival speech, the places the sentence is said.
 */
export function intakeSentenceAt(finding: SignalFinding, petName: string | null | undefined, serverText: string, nowMs?: number): string {
  if (finding.type !== 'intake_decline' || !intakeMeetsCatFloor(finding, nowMs)) return serverText;
  // Every use opens a sentence, so a pet with no name on file is "Your pet" (pass 2, B4).
  const name = petName?.trim() || 'Your pet';
  // The all-refused card and the sustained-refusal floor are floored by their own trigger, which
  // the server's template already words; only a card raised by the clock is re-phrased here.
  if (intakeAllRefusedCallsToday(finding) || finding.trigger === 'sustained_refusal') return serverText;
  if (serverText.toLowerCase().includes(FLOOR_ASK.inline)) return serverText;
  if (finding.trigger === 'refused_normal_food') {
    const food = finding.refusedFoodLabel ?? 'a food they usually finish';
    return `${name} just turned down ${food}, which ${name} normally eats, and ${NO_GOOD_MEAL_CLAUSE} — ${FLOOR_ASK.inline}.`;
  }
  if (finding.trigger === 'consecutive_low' && !intakeAllRefused(finding)) {
    const span = finding.daysBelowBaseline <= 1 ? 'today' : `for ${count(finding.daysBelowBaseline, 'day', 'days')}`;
    return `${name} has eaten less than usual ${span}, and ${NO_GOOD_MEAL_CLAUSE} — ${FLOOR_ASK.inline}.`;
  }
  // Any other shape (the refused-then-vomited sentence, a model sentence, a trigger this build
  // does not know): the server's words stand, and the floor follows them, as phrasing.ts does
  // for the refused-then-vomited card.
  return `${serverText.trim()} ${name} ${NO_GOOD_MEAL_CLAUSE}, so ${FLOOR_ASK.inline}.`;
}

/** `intakeSentenceAt` over a list of cached rows, for a page that quotes the cached sentences
 *  (Get ready's "Worth raising", pass 2 B3). Each finding stays the same object, so a key built
 *  from it (`screenSentenceKey`) still finds it. */
export function withIntakeSentencesAt<T extends { finding: SignalFinding; text: string }>(
  rows: readonly T[],
  petName: string | null | undefined,
  nowMs?: number,
): T[] {
  return rows.map((r) => {
    const text = intakeSentenceAt(r.finding, petName, r.text, nowMs);
    return text === r.text ? r : { ...r, text };
  });
}

/**
 * CUL-2680 (D3, clinical-guardrails line 85: the predicate wins over the card type): whether an
 * intake card meets the floor, for any species but a dog. An all-refused card does; so does a
 * card whose pet has had no meal rated Most or All for 24 hours, by the engine's fact OR by the
 * clock since its last good meal (`lastGoodMealIso`), so a cat crossing the 24 hours after the
 * run firms up without waiting for one. The mirror of detection.ts `intakeMeetsCatFloor`, plus
 * the clock.
 *
 * Fails toward the floor: a cache written before `lastGoodMealIso` counts as met until the engine
 * runs again. Its `lastFullMealIso` is no stand-in: it counts a free-fed bowl rated All, which D3
 * does not (adversarial pass 1, F5). `liveCheck` is a caller's own meal check (the strip's
 * `catNoGoodMeal24h`); it can only add the floor.
 */
export function intakeMeetsCatFloor(finding: SignalFinding, nowMs: number = Date.now(), liveCheck?: boolean): boolean {
  if (finding.type !== 'intake_decline' || finding.species === 'dog') return false;
  if (intakeAllRefusedCallsToday(finding) || finding.noGoodMeal24h === true || liveCheck === true) return true;
  const anchor = finding.lastGoodMealIso;
  if (anchor === undefined || anchor === null) return true;
  const t = Date.parse(anchor);
  return !Number.isFinite(t) || !Number.isFinite(nowMs) || nowMs - t >= NO_GOOD_MEAL_HOURS * 3_600_000;
}

/**
 * CUL-2604: how loud a non-incident safety card's ask is, inside its own lane: 0 is the lane's
 * softest ask. An intake card asking for a call today (an all-refused card, the sustained-refusal
 * floor) is 1 over "if it carries on"; a burden card's "today" is 1 over "soon"; a chronicity or
 * worsening tier counts up to `firm`. It never compares two lanes: `warningUrgency`
 * and then the lane order do that. The
 * spoken arrival re-speaks a card whose level rises (lib/signalSafetySpeech.ts), and the cross-pet
 * banner breaks a same-lane tie by it (`bannerRankOf`).
 */
export function safetyAskLevel(finding: SignalFinding, nowMs?: number): number {
  switch (finding.type) {
    case 'intake_decline':
      return finding.trigger === 'sustained_refusal' || intakeMeetsCatFloor(finding, nowMs) ? 1 : 0;
    case 'symptom_burden':
      return finding.tier === 'today' ? 1 : 0;
    case 'symptom_chronicity':
      return finding.tier === 'firm' ? 1 : 0;
    case 'symptom_worsening':
      return finding.tier === 'firm' ? 2 : finding.tier === 'standard' ? 1 : 0;
    case 'weight_loss':
      return finding.tier === 'soft' ? 0 : 1;
    default:
      return 0;
  }
}

/** How soon a safety card's own ask is, most urgent first (PM ruling A, CUL-3473 and CUL-3491). */
export const WARNING_URGENCY = { call: 0, asks: 1, vetKnows: 2 } as const;

/** Whether the card's ask says to call now or today, in either register ("Call your vet today",
 *  "worth a call to your vet today"). `signalHomeAsk` is where the words are;
 *  `warningUrgency.test.ts` holds the two together. */
function asksForCallToday(finding: SignalFinding, nowMs: number | undefined): boolean {
  switch (finding.type) {
    case 'incident_red_flag':
      return true;
    case 'intake_decline':
      return (
        intakeMeetsCatFloor(finding, nowMs) ||
        // A sustained refusal calls for every species, and a trigger this build does not know asks
        // at the floor (CUL-2405, CUL-2667).
        !(['consecutive_low', 'refused_normal_food', 'refused_then_vomited'] as string[]).includes(finding.trigger)
      );
    case 'symptom_burden':
      return finding.tier === 'today';
    default:
      return false;
  }
}

/**
 * The first thing every surface sorts its warnings by: Home's stack, the banner across pets and
 * Record's strip. A kind of finding has no fixed urgency (meals refused and then vomiting asks for
 * a mention, then for a call today once a cat has gone 24 hours without a good meal), so the kind
 * orders cards only inside one of these. Read at DRAW time: the 24 hours can run out while the
 * saved Signal stands. Mirrored on the server for the moment of the run (detection.ts
 * `safetyCallsToday`).
 */
export function warningUrgency(finding: SignalFinding, nowMs?: number): number {
  if (careStateQuietsAsk(finding)) return WARNING_URGENCY.vetKnows;
  return asksForCallToday(finding, nowMs) ? WARNING_URGENCY.call : WARNING_URGENCY.asks;
}

/** CUL-2604: a red-flag card's call, as a level: a call now 2, a call today 1, no call 0. Speech only;
 *  the banner keeps the incident order PR-30a and PR-30c ruled. */
export function incidentAskLevel(finding: IncidentRedFlagFinding): number {
  const call = incidentCallOf(finding);
  return call === 'call_now' ? 2 : call === 'call_today' ? 1 : 0;
}

/** "today" or "over the last two days": the span an all-refused card names. */
function allRefusedSpan(days: number): string {
  return days <= 1 ? 'today' : `over the last ${days} days`;
}

/** The sample and count lines of an all-refused card: the days of refusals, and what they were compared with. */
function allRefusedSample(days: number, compared: number): string {
  return `${count(days, 'day', 'days')} of refused meals, against ${count(compared, 'recent meal', 'recent meals')}`;
}

/** Every meal the floor counts was refused: the card says refused, never "not eaten well". The
 *  mirror of detection.ts `floorAllRefused` (the PM's rulings on CUL-2424 and CUL-2589). */
function floorAllRefused(r: SustainedRefusalFacts | null): boolean {
  return r !== null && r.refused > 0 && r.refused === r.meals;
}

/** How many meals a card may say were refused "last", or 0: only when they are all her refusals and two
 *  or more. The mirror of detection.ts `floorRefusedLast` (the reason is there). */
export function floorRefusedLast(r: { meals: number; refused: number; refusedRun?: number }): number {
  const run = r.refusedRun ?? 0;
  return r.refused < r.meals && run >= 2 && run === r.refused ? run : 0;
}

/** What a short surface says the floor saw, refusal first, never a part of it that sounds like the whole:
 *  every meal, the last few (all her refusals), or none eaten well with how many were refused. */
function floorLead(finding: SignalFinding): string {
  const r = sustainedRefusalOf(finding);
  if (r === null || r.refused === 0) return 'no meal eaten well';
  if (floorAllRefused(r)) return 'refused every meal you rated';
  const last = floorRefusedLast(r);
  return last > 0 ? `refused the last ${last} meals you rated` : `no meal eaten well, ${r.refused} of ${r.meals} refused`;
}

/** The window, the mirror of phrasing.ts `sustainedRefusalSpan`. */
function sustainedRefusalSpan(r: SustainedRefusalFacts): string {
  return r.anchoredToLastRating && r.endLocalDay
    ? `the ${count(r.windowHours, 'hour', 'hours')} to ${shortDateUTC(r.endLocalDay)}`
    : `the last ${count(r.windowHours, 'hour', 'hours')}`;
}

/** The counts, the mirror of phrasing.ts `sustainedRefusalCounts`. */
function sustainedRefusalCounts(r: SustainedRefusalFacts): string {
  const some = r.some ?? 0;
  const parts = [
    r.refused > 0 ? `${r.refused} refused` : null,
    r.picked > 0 ? `${r.picked} picked at` : null,
    some > 0 ? `${some} ate some` : null,
  ].filter((p): p is string => p !== null);
  return `${mealsOnDays(r)} (${parts.join(', ')})`;
}

function mealsOnDays(r: SustainedRefusalFacts): string {
  return `${count(r.meals, 'meal', 'meals')} on ${count(r.days, 'day', 'days')}`;
}

/** The sustained-refusal card's ask, with its lead-in: the floor for every species but a dog (the
 *  cat floor, CUL-2654 D3, D4; a species the cache does not carry is the floor), a dog's the
 *  deferential call today. The mirror of phrasing.ts `sustainedRefusalSentence`'s tail (CUL-2668). */
function sustainedRefusalAsk(species: string | null | undefined): string {
  return species === 'dog' ? `. That's ${DEFERENTIAL_ASK.inline}.` : ` — ${FLOOR_ASK.inline}.`;
}

/** The mirror of `sustainedRefusalSentence` in generate-signal/phrasing.ts (keep the two in sync;
 *  signalCopy.sustainedRefusal.test.ts pins them). Counts over the named window and the call. */
export function sustainedRefusalSentence(r: SustainedRefusalFacts, petName: string, species?: string | null): string {
  const facts = floorAllRefused(r)
    ? `refused every meal you watched and rated in ${sustainedRefusalSpan(r)}: ${mealsOnDays(r)}`
    : `${floorRefusedLast(r) > 0 ? `refused the last ${floorRefusedLast(r)} meals you watched and rated, and hasn't eaten well at any` : "hasn't eaten well at any meal you watched and rated"} in ${sustainedRefusalSpan(r)}: ${sustainedRefusalCounts(r)}`;
  return `${petName} ${facts}${sustainedRefusalAsk(species)}`;
}

function refusalCountOf(f: TimingStoryLike): number {
  const raw = f.type === 'timing_story' ? f.long.afterRefusalCount : f.longAfterRefusalCount;
  return raw == null || !Number.isFinite(raw) ? 0 : clampCount(raw, longCountOf(f));
}

/** The long band's refused-bowl disclosure, printed on the face under the three-band compare. Null
 *  when no long episode followed a refused bowl (never a zero line). */
export function timingStoryRefusalLine(f: TimingStoryLike): string | null {
  const k = refusalCountOf(f);
  if (k < 1) return null;
  return `${k} of the ${count(longCountOf(f), 'episode', 'episodes')} ${f.longGapHours}h or more after eating followed a refused meal. ${REFUSAL_VET_TAIL}`;
}

/** The honest un-timeable remainder (S2) — episodes we couldn't place against a meal at
 *  all. Null when every in-window episode was timeable (nothing to disclose). */
export function timingStoryControlDisclosure(f: TimingStoryLike): string | null {
  const untimed = Math.max(0, f.totalEpisodes - f.eligibleCount);
  if (untimed <= 0) return null;
  return `${count(untimed, 'episode', 'episodes')} ${untimed === 1 ? "wasn't" : "weren't"} near any logged meal — we can't time those.`;
}

/** L3 photographed-content lines (CUL-9 §2 L3) — present-only descriptors, each over its
 *  OWN "reads that answered" denominator. Every line is a plain sighting count; NONE
 *  reassures — a field is present only when its count ≥ 1, so "0 of N" is structurally
 *  impossible (G4, and most of all for hair: frequent hairballs are themselves a disease
 *  marker). No mechanism word, no determination — the descriptor travels, the label never
 *  does (the vet reads it). Empty when the finding carries no photo composition. */
export function photoCompositionLines(f: TimingStoryLike): string[] {
  const pc: PhotoComposition | undefined = f.photoComposition;
  if (!pc) return [];
  const reads = (n: number) => count(n, 'photo we could read', 'photos we could read');
  // Defend the present-only contract at the READ, exactly as medContextLine guards doseCount:
  // the server attaches a field only when count ≥ 1 (photoComposition.ts field()), but this reads
  // a CACHE, and a malformed/stale/regressed row with count 0 must NEVER render "Hair: 0 of N" —
  // the reassurance-on-absence G4 forbids outright (hair most of all: a hairball count of zero is
  // never an all-clear). `denominator ≥ count ≥ 1` also blocks a nonsensical "3 of 2". The guard
  // narrows each field, so no non-null assertions.
  const lines: string[] = [];
  const { retainedFood: rf, hair: hr, bile: bl } = pc;
  // Retained food is the LONG-band marker — food still recognizable long after eating is the
  // notable fact, so the line names the band it belongs to.
  if (rf && rf.count >= 1 && rf.denominator >= rf.count) {
    lines.push(`Recognizable food ${f.longGapHours}h or more after eating: ${rf.count} of ${reads(rf.denominator)}.`);
  }
  if (hr && hr.count >= 1 && hr.denominator >= hr.count) lines.push(`Hair: ${hr.count} of ${reads(hr.denominator)}.`);
  if (bl && bl.count >= 1 && bl.denominator >= bl.count) lines.push(`Bile: ${bl.count} of ${reads(bl.denominator)}.`);
  return lines;
}

/** The for-your-vet relay (§4.1 — descriptors, never labels): one plain sentence the owner can
 *  say to the vet. It LEADS with the fact the face hasn't already shown — the clock-time
 *  clustering — rather than reprinting the band counts a fourth time (pm-feature-review S10). No
 *  mechanism word, no syndrome — the timing itself is the useful detail. No daypart word either:
 *  the band can sit at any hour (a 10pm–2am cluster is not "early-morning", CUL-1191), so the
 *  band's own hours are the only name the cluster gets. With no clock cluster to add, the relay
 *  ask itself is the content (never a re-count). */
export function timingStoryVetLine(f: TimingStoryLike): string {
  const { band, count: inBand } = clockOf(f);
  const photoTail = f.photoComposition ? ' Photos are attached to some of these.' : '';
  if (band && inBand != null) {
    return `The time of day is worth flagging to your vet — ${inBand} of the ${count(longCountOf(f), 'episode', 'episodes')} ${f.longGapHours}h or more after eating fell ${localHourBand(band.startLocalHour, band.windowHours)}.${photoTail}`;
  }
  return `The timing here — how long after eating these come — is the useful detail to mention to your vet.${photoTail}`;
}

// The A2 card's OWN accessibilityLabel folds the three-band compare (the face receipt) via
// stackedCompareA11yLabel(timingStoryBandRows(...)), exactly as the ⑤/⑥ card folds its
// dot-lane sentence — the receipt Views are decorative (swallowed by the outer Pressable, per
// the InsightCard idiom). The expand's lanes carry no separate a11y label for the same reason
// the shipped SR-1 expand receipts don't: they sit inside that same Pressable, so their meaning
// rides the readable expand Text (control/vet/L3), never a swallowed self-label.

// ── The trial-response card (L2 — the wedge; Signals v2 / B-755 / CUL-13, §4.2) ────────────────
// The event-driven Signal trial card's client-composed pieces around the server lead sentence
// (`cached.text` — the pooled count comparison, direction-neutral): the two per-phenotype count
// rows, the day-count badge, the sample line, and the expand (RTM/confound verbatim + the §3.4
// adjacency + the logged-days density disclosure + the diet-structure context in words). Every
// string is guardrail-clean by construction: COUNT-ANCHORED, NEVER VERDICTED (no "working"/
// "improving"/"cleared"), NO attribution (G1), NO syndrome/mechanism (G3), and — being a Signal
// card — NO "%" (B-733). The D2 absence-shaped SENTENCE lead is NOT here (open, Dr. Chen gate); the
// count-row form below is the unconditional one (G2).

/** True for the trial-response finding — its own renderer + expand (CUL-13). */
export function isTrialResponse(finding: SignalFinding): finding is TrialResponseFinding {
  return finding.type === 'trial_response';
}

/** The §2 L2 RTM/confound honesty block — VERBATIM from the spec (mock B3). Three things changed at
 *  once, so a calm stretch can't yet attribute (Guilford 2001 / regression-to-the-mean). The one
 *  string; the client renders it above the §3.4 adjacency line in the expand. */
export const TRIAL_RTM_CONFOUND =
  "Three things changed at once when the trial started — the new food, far fewer treats, more and steadier meals. A calmer stretch can't yet say which one mattered, and calm stretches also happen on their own.";

/** The A2 count rows for the trial card — per-phenotype, TIME-ORDERED, each two-sided ("4 · was 8"
 *  via `CompareRow.baseline`; a zero renders "0 · was 7", never an inverted absence claim — G2).
 *  Labels are the SAME mechanism-free band labels the A2 timing card uses (`timingStoryBandRows`), so
 *  the two surfaces name the phenotypes identically and no owner copy ever says "empty stomach"
 *  (MECHANISM_RE). A phenotype PRESENT during the trial (trial count ≥ 1) wears the symptom hue used
 *  descriptively (the timing card's "a pattern wears the hue" rule); a phenotype at zero, and the
 *  in-between band, ride muted — the "· was N" text carries the two-sided fact.
 *
 *  B-766 — THREE bands (rapid ≤30m / mid 30m–6h / long ≥6h), the same partition the sibling A2 card
 *  draws. Before this the card showed only rapid + long, so the two rows summed to LESS than the
 *  pooled lead ("4 in the trial · 20 before" with rows "0 · 7" + "4 · 8" = 15, not 20) — the mid band
 *  and the un-timeable episodes were dropped with no disclosure, and "the numbers don't add up" is how
 *  a reactive owner stops trusting the numbers on the wedge's trust surface. The three bands now
 *  partition the TIMED-eligible episodes; `trialResponseTimedReconciliationLine` discloses the
 *  un-timeable remainder so rows + remainder = the pooled lead. `mid` absent (a cache written before
 *  B-766) ⇒ the pre-B-766 two-row form, byte-identical — never a crash, and the reconciliation line is
 *  null there too. */
export function trialResponseCompareRows(f: TrialResponseFinding): CompareRow[] {
  const rapidRow: CompareRow = {
    label: formatTimingBandLabel('rapid', f.rapidWindowMinutes, f.longGapHours),
    count: f.rapid.trial,
    baseline: f.rapid.baseline,
    tone: f.rapid.trial >= 1 ? 'concern' : 'muted',
  };
  const longRow: CompareRow = {
    label: formatTimingBandLabel('long', f.rapidWindowMinutes, f.longGapHours),
    count: f.long.trial,
    baseline: f.long.baseline,
    tone: f.long.trial >= 1 ? 'concern' : 'muted',
  };
  if (!f.mid) return [rapidRow, longRow]; // old cache — the pre-B-766 two-row face
  return [
    rapidRow,
    {
      label: formatTimingBandLabel('mid', f.rapidWindowMinutes, f.longGapHours),
      count: f.mid.trial,
      baseline: f.mid.baseline,
      tone: 'muted',
    },
    longRow,
  ];
}

/** B-766 — the un-timeable reconciliation line, so the trial card's count rows FOOT with the pooled
 *  lead. The three bands partition the episodes we could time to a meal; the lead counts EVERY
 *  vomiting episode. `pooled − (rapid + mid + long)` per window is the remainder that had no recent
 *  meal to place it against. This line names the timed-of-pooled split for both windows so the reader
 *  reconciles the (smaller) row sum with the (larger) lead — the same honesty the A2 card carries in
 *  its "N timed of M episodes" sample line. Null when there is nothing to reconcile: the pre-B-766
 *  cache (no `mid`, so no partition claim) or every episode was timeable in both windows (the rows
 *  already sum to the lead). Each fraction is WITHIN one window ("15 of 20 before"), never a cross-
 *  window magnitude, so the B-775 unequal-window read does not apply here. Count-anchored, never a
 *  verdict, never a mechanism word (G1/G3). */
export function trialResponseTimedReconciliationLine(f: TrialResponseFinding): string | null {
  if (!f.mid) return null;
  const timedTrial = f.rapid.trial + f.mid.trial + f.long.trial;
  const timedBaseline = f.rapid.baseline + f.mid.baseline + f.long.baseline;
  const untimeableTrial = Math.max(0, f.pooledTrialCount - timedTrial);
  const untimeableBaseline = Math.max(0, f.pooledBaselineCount - timedBaseline);
  if (untimeableTrial === 0 && untimeableBaseline === 0) return null;
  return `Timed to a meal: ${timedTrial} of ${f.pooledTrialCount} in the trial · ${timedBaseline} of ${f.pooledBaselineCount} before.`;
}

/** CUL-1195 (provisional, as `timingStoryRefusalLine`): the long row's refused-bowl subset, so
 *  "6h or more after eating: 3 · was 0" over a cat refusing the trial diet says what it holds. A
 *  subset of the long row, never an addition, so the face still foots with the pooled lead.
 *
 *  PRESENT-ONLY PER WINDOW, deliberately NOT two-sided like the rows (adversarial pass): ratings are
 *  exception-only (CUL-1118), so "0 in the trial" beside "2 before" is an absence claim, and on this
 *  card a fall reads as "the trial fixed her refusals" — the falling-count-as-improvement trap. So a
 *  window with none is left unsaid, never printed as a zero. Null when neither window has one, or on
 *  a cache written before the field. Clamped per window. */
export function trialResponseRefusalLine(f: TrialResponseFinding): string | null {
  const r = f.longAfterRefusal;
  if (!r) return null;
  const safe = (n: number, max: number) => (Number.isFinite(n) ? clampCount(n, max) : 0);
  const trial = safe(r.trial, f.long.trial);
  const baseline = safe(r.baseline, f.long.baseline);
  const parts = [trial > 0 ? `${trial} in the trial` : null, baseline > 0 ? `${baseline} before it` : null].filter(
    (p): p is string => p != null,
  );
  if (parts.length === 0) return null;
  return `Of those ${f.longGapHours} hours or more after eating, these followed a refused meal: ${parts.join(' · ')}. ${REFUSAL_VET_TAIL}`;
}

/** The day-count badge — "Day N of M" (target set) or "Day N" (unset). `target_duration_days` is the
 *  ONLY authority on trial length (never the elapsed days), matching the strip's own header. */
export function trialResponseDayBadge(f: TrialResponseFinding): string {
  return f.targetDurationDays != null
    ? `Day ${f.trialDayNumber} of ${f.targetDurationDays}`
    : `Day ${f.trialDayNumber}`;
}

/** The meta sample line — the C5 denominator disclosure in one glance ("counted from days you
 *  logged"), so the face never implies a per-calendar-day rate. */
export function trialResponseSampleLine(_f: TrialResponseFinding): string {
  return 'counted from days you logged';
}

/** Whole weeks the baseline window spans (49d → 7), for the "N weeks before" copy. Matches the
 *  server template's `Math.max(1, Math.round(baselineWindowDays / 7))`. */
function baselineWeeksOf(f: TrialResponseFinding): number {
  return Math.max(1, Math.round(f.baselineWindowDays / 7));
}

/** The logged-days density disclosure (§4.2) — the C5 denominators named, plus the honest caveat
 *  when the two stretches were NOT logged with comparable intensity (a MORE card can fire on uneven
 *  logging; the fewer direction is already gated server-side, §3.3). `densityComparable` absent on an
 *  old cache ⇒ treated as comparable (no caveat), matching the server's pre-gate behaviour. */
export function trialResponseDensityLine(f: TrialResponseFinding): string {
  const weeks = baselineWeeksOf(f);
  const base = `Counted from the days you logged — ${count(f.trialLoggedDays, 'day', 'days')} during the trial, ${f.baselineLoggedDays} in the ${weeks === 1 ? 'week' : `${weeks} weeks`} before.`;
  if (f.densityComparable === false) {
    return `${base} One stretch was logged more often than the other, so read the counts as a rough comparison.`;
  }
  return base;
}

// Coarse WORDS for a treat SHARE fraction (§4.2 — a Signal card carries no "%", B-733). Presentation
// buckets, NOT statistical thresholds (so no G6 clinical anchor): they turn a 0..1 share into the
// plain word an owner would use. Boundaries chosen to read naturally across the range; the diet-
// structure line only renders when two shares land in DIFFERENT buckets, so a boundary wobble can
// never flip a "no change" into a spurious "changed".
function treatShareWord(x: number): string {
  if (x <= 0) return 'none';
  if (x < 0.15) return 'a few';
  if (x < 0.4) return 'some';
  if (x < 0.6) return 'about half';
  if (x < 0.85) return 'most';
  return 'nearly all';
}

/** The diet-structure "what else changed" context (§2 L2 — the observable half of the RTM confound),
 *  in WORDS (no "%" on a Signal card, B-733) and NEVER a verdict (the RTM block already says a change
 *  "can't yet say which one mattered"). Two independent clauses: the treat SHARE (coarse words) and
 *  the MEALS-PER-DAY rate ("from about 2 to about 4"), each rendered only when both windows carry the
 *  value AND the values are meaningfully different (so an unchanged structure renders nothing, not a
 *  noisy "stayed the same"). Null when neither clause applies — the expand then shows no structure
 *  line, only the density disclosure. */
export function trialResponseDietStructureLine(f: TrialResponseFinding): string | null {
  const clauses: string[] = [];

  const { trial: treatT, baseline: treatB } = f.treatShare;
  if (treatT != null && treatB != null) {
    const wt = treatShareWord(treatT);
    const wb = treatShareWord(treatB);
    if (wt !== wb) clauses.push(`Treats went from ${wb} of the feedings to ${wt}.`);
  }

  const { trial: mealsT, baseline: mealsB } = f.mealsPerDay;
  if (mealsT != null && mealsB != null) {
    const rt = Math.round(mealsT);
    const rb = Math.round(mealsB);
    if (rt !== rb) clauses.push(`Meals a day went from about ${rb} to about ${rt}.`);
  }

  return clauses.length > 0 ? clauses.join(' ') : null;
}

/** The trial card's OWN accessibilityLabel folds the two count rows via
 *  `stackedCompareA11yLabel(trialResponseCompareRows(...))`, exactly as the ⑤/⑥/A2 cards fold their
 *  receipts (the outer Pressable swallows a self-label on the strip Views). The day badge is carried
 *  in the label too so VoiceOver hears the same day-count a sighted owner reads. */

// ── The safety phone-call script (§4 / §9) ────────────────────────────────────
// "Scripts convert, sirens don't" (session doc §1): the safety tap-through carries the
// facts to say on the phone — symptom, count, span, most recent — derived from the
// finding's structured fields. SR-1 ships this SANS the active-meds line (that rides
// SR-4's payload). Recency ("Most recent") renders ONLY where the payload carries it
// (chronicity, incident_red_flag), never invented. The strings are hand-written and
// guardrail-clean (asserted in the tests): descriptive facts, never a cause, never a
// severity verdict, never reassurance.

export interface PhoneScriptFact {
  label: string;
  value: string;
}

/**
 * Whose numbers the script reads, on the Design v2 Signal screen (CUL-1570 · GC-4 PR 3). The
 * shipped card passes null: its script is exactly as it always was.
 *
 * - `composed`: the screen's sentence was composed from its own bars (`lib/signalCounts.ts`),
 *   and the finding handed in already carries those counts (`countedScriptFinding`). The rows
 *   then take the sentence's words for its windows ("Last 7 days", "The 7 before"), so a vet
 *   hears the window the owner just read rather than a "this week" that means a calendar week
 *   on the bars beneath. `firstLoggedDay` is the local day *First logged* names on a chronicity
 *   course: the earlier of the phone's first episode and the engine's onset, so it can only make
 *   the course older, never younger. `lookbackStart` / `lookbackWeeks` are the drawn weeks the
 *   sentence counts, so a date before them says so (C-37).
 * - `engine`: the gate kept the engine's sentence (`countsMayCompose` said no), and the script
 *   reads the engine's numbers with it. A *Counted* row dates them to when the card was raised,
 *   as the line under the sentence does, so the bars below (the record as it is now) are never
 *   mistaken for what the script states.
 */
export type PhoneScriptCounting =
  | { kind: 'composed'; firstLoggedDay: string | null; lookbackStart: string; lookbackWeeks: number }
  | { kind: 'engine'; raisedOn: string | null };

// UTC short date for a recency fact ("August 6") — matches onsetMonth's UTC bucketing
// (the engine days-bucket in UTC), so it stays pinnable in a fixture per B-514.
/** A red flag instant's day as the owner lived it ("October 27"); the UTC day only when the
 *  phone cannot read the instant locally (CUL-2232: the strip, the sentence and the script agree). */
function redFlagDay(iso: string): string {
  return localCallDay(iso)?.long ?? shortDateUTC(iso);
}

function shortDateUTC(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'recently';
  return `${MONTH_NAMES[d.getUTCMonth()]} ${d.getUTCDate()}`;
}

/** The phone-call script facts for a SAFETY finding, or null for any other type (the
 *  script renders only on the safety expand). Each fact is one row (§4 phone script);
 *  the last recency row appears only when the payload carries a "most recent". */
export function phoneScript(
  finding: SignalFinding,
  petName: string,
  /** The pet's not-eating register (CUL-1216): true drops a FALLING vomit chronicity compare
   *  row (`chronicityCompareWithheld`). Required — a default here would be the decision. */
  withholdFallingVomit: boolean,
  /** A masking drug or a recent visit beside this script (CUL-1440, D3): its rows name each one
   *  after the dates, and `withholdCompare` drops the comparing row (a zero, or a fall, in a
   *  window a span touches). Null where the screen is not under EN-10's rule, which is the
   *  script as it always was. Required — a default here would be the decision (C-37). */
  masking: { rows: readonly PhoneScriptFact[]; withholdCompare: boolean; recentOnly: boolean } | null,
  /** Whose numbers the script reads on the Design v2 screen (`PhoneScriptCounting`); null on the
   *  shipped card. Required — a default here would be the decision (C-37). */
  counting: PhoneScriptCounting | null,
): PhoneScriptFact[] | null {
  const facts = phoneScriptFacts(finding, petName, withholdFallingVomit, masking?.withholdCompare === true, counting);
  if (!facts || !masking) return facts;
  // A rise over a masked zero keeps its recent count (the escalation direction) without the zero
  // beside it: the chronicity compare row, recent half only. Never over a floor read (CUL-1575):
  // the halves are the engine's counts too, and the engine's sentence states none of them.
  const withRecent =
    masking.recentOnly && finding.type === 'symptom_chronicity' && finding.compare && finding.countIsFloor !== true
      ? insertBefore(facts, 'Most recent', chronicityRecentOnlyFact(finding.compare))
      : facts;
  // Only the scripts that read a sign's count aloud carry the drug beside it.
  if (masking.rows.length === 0) return withRecent;
  if (finding.type !== 'symptom_chronicity' && finding.type !== 'symptom_worsening' && finding.type !== 'symptom_burden') return withRecent;
  return [...withRecent, ...masking.rows];
}

function insertBefore(facts: PhoneScriptFact[], label: string, fact: PhoneScriptFact): PhoneScriptFact[] {
  const i = facts.findIndex((f) => f.label === label);
  return i < 0 ? [...facts, fact] : [...facts.slice(0, i), fact, ...facts.slice(i)];
}

/** The chronicity compare row with the recent half only (CUL-1440): "Recent 4 weeks · 9 ·
 *  logged on 27 of the recent 28 days". */
export function chronicityRecentOnlyFact(c: ChronicityCompare): PhoneScriptFact {
  const w = compareHalfWeeks(c);
  return {
    label: `Recent ${weeksWord(w)}`,
    value: `${c.recentCount} · logged on ${c.recentLoggingDays} of the recent ${c.halfDays} days`,
  };
}

/** "August 5, 2026" from a local day key — the year always, because *First logged* can reach
 *  back past any window the screen draws (C-19). Locale-independent, read aloud to a vet. */
function dayWithYear(dayKey: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dayKey);
  if (!m) return null;
  return `${MONTH_NAMES[Number(m[2]) - 1]} ${Number(m[3])}, ${m[1]}`;
}

/** The *Counted* row of an engine-worded script on the Design v2 screen (`PhoneScriptCounting`). */
function countedWhenFact(raisedOn: string | null): PhoneScriptFact {
  const day = raisedOn ? dayWithYear(raisedOn) : null;
  return { label: 'Counted', value: day ? `${day}, when this was raised` : 'when this was raised' };
}

function phoneScriptFacts(
  finding: SignalFinding,
  petName: string,
  withholdFallingVomit: boolean,
  withholdCompare: boolean,
  counting: PhoneScriptCounting | null,
): PhoneScriptFact[] | null {
  const counted = counting?.kind === 'engine' ? [countedWhenFact(counting.raisedOn)] : [];
  if (finding.type === 'symptom_burden') {
    // CUL-1575: over an incomplete read the count and the run are floors, as the engine says.
    const atLeast = finding.countIsFloor === true ? 'at least ' : '';
    return [
      { label: 'Sign', value: symptomWord(finding.symptomType) },
      { label: 'This week', value: `${atLeast}${count(finding.count, 'vomit', 'vomits')} on ${atLeast}${count(finding.days, 'day', 'days')}` },
      ...(finding.persistenceArm ? [{ label: 'Days in a row', value: `${atLeast}${finding.runDays}` }] : []),
      { label: 'Watched over', value: `the last ${finding.windowDays} days` },
    ];
  }
  if (finding.type === 'symptom_worsening') {
    const symptom = symptomWord(finding.symptomType);
    // CUL-989 / CUL-1575: over an incomplete read every count is a floor. The engine's sentence
    // says "at least" and drops its "up from N" clause, because the earlier week is a floor too
    // and could name a rise the full record does not have; the script read aloud does the same.
    const floor = finding.countIsFloor === true;
    const atLeast = floor ? 'at least ' : '';
    const thisWeek =
      finding.trigger === 'more_days'
        ? `${atLeast}${count(finding.currentDays, 'day', 'days')} with ${symptom}`
        : `${atLeast}${count(finding.currentCount, 'episode', 'episodes')} on ${atLeast}${count(finding.currentDays, 'day', 'days')}`;
    const weekBefore =
      finding.trigger === 'more_days'
        ? count(finding.priorDays, 'day', 'days')
        : count(finding.priorCount, 'episode', 'episodes');
    // Composed (GC-4 PR 3): the sentence's own windows, in its words — "the last 7 days" and
    // "the 7 before" — and no *Watched over* row, which would restate the label.
    const composed = counting?.kind === 'composed';
    return [
      { label: 'Sign', value: symptom },
      { label: composed ? 'Last 7 days' : 'This week', value: thisWeek },
      ...(withholdCompare || floor ? [] : [{ label: composed ? 'The 7 before' : 'Week before', value: weekBefore }]),
      ...(composed ? [] : [{ label: 'Watched over', value: `the last ${finding.windowDays} days` }]),
      ...counted,
    ];
  }
  if (finding.type === 'symptom_chronicity') {
    const weeks = Math.round(finding.windowDays / 7);
    // CUL-989 / CUL-1575: over an incomplete read the weeks and the count are floors, and the
    // onset is the one date a read missing the OLDEST rows gets wrong in the calming direction,
    // so the engine's sentence drops it and the halves; the script follows.
    const floor = finding.countIsFloor === true;
    const atLeast = floor ? 'at least ' : '';
    const composed = counting?.kind === 'composed' ? counting : null;
    // Composed (GC-4 PR 3): the first logged day off the phone's record and the engine's onset,
    // whichever is earlier, with its year. Outside the drawn weeks it says so, so a long-ago
    // first entry is never read as the start of the count beneath it (C-37).
    const composedFirst = composed?.firstLoggedDay ? dayWithYear(composed.firstLoggedDay) : null;
    const firstLogged = composed
      ? composedFirst
        ? `${composedFirst}${(composed.firstLoggedDay as string) < composed.lookbackStart ? `, before these ${composed.lookbackWeeks} weeks` : ''}`
        : null
      : floor
        ? null
        : onsetMonth(finding.firstOnsetIso);
    return [
      { label: 'Sign', value: symptomWord(finding.symptomType) },
      // "First logged", not "Ongoing since" (CUL-687, adversarial pass 2026-08-28). This row
      // sat directly above "Most recent — 27 days ago", so the receipt asserted a continuing
      // state and then dated its last observation a month back. Cough's widened recency floor
      // makes that pairing reachable, and this is the script an owner reads ALOUD to their
      // vet — the one surface where an internal contradiction costs the most credibility.
      ...(firstLogged ? [{ label: 'First logged', value: firstLogged }] : []),
      {
        label: 'How often',
        value: `${atLeast}${count(finding.episodeCount, 'episode', 'episodes')} across ${atLeast}${chronicityWeeks(finding)} of ${weeks} weeks`,
      },
      // v1.1-b (CUL-787): the counted halves as ONE two-sided row, only when the cache carries
      // them (an old cache renders the pre-v1.1-b script). Sits between the total and the
      // most-recent date so the script still reads oldest-fact → newest-fact.
      // CUL-1216 (BRK-6): withheld when it falls, counts vomiting, and the pet is not known
      // to be eating — the ask and every other row stay.
      // GC-4 PR 3 (team call, logged on CUL-1570): a composed script carries no halves. The
      // halves are the engine's instant windows; the composed sentence and the eight bars under it
      // count rolling local weeks, and two populations on one screen are the problem the ruling
      // removed. `countedScriptFinding` already drops `compare`; the check here keeps the rule
      // even if a caller hands the engine's finding with a composed counting.
      ...(finding.compare && !composed && !floor && !withholdCompare && !chronicityCompareWithheld(finding, withholdFallingVomit)
        ? [chronicityComparePhoneScriptFact(finding.compare)]
        : []),
      { label: 'Most recent', value: recencyPhrase(finding.daysSinceLastEpisode) },
      // The relay the owner READS ALOUD is the one place this mattered most and the one
      // place the first cut omitted it (adversarial pass, 2026-08-28): "mention both" is an
      // instruction to the owner about the consult itself, so a script without it defeats
      // the disclosure's whole purpose.
      ...(finding.coughVomitAdjacent
        ? [
            {
              label: 'Also mention',
              // Read aloud to the vet (CUL-778): names the other sign as also on the record,
              // then the one reason the two may be mis-filed — never "blur"/"overlap", which
              // is the double-count reading that invites a vet to discount both numbers.
              value: `${adjacencyOtherSign(finding.symptomType) ?? 'coughing and vomiting'} as well — a cough can look like retching, so some episodes may be logged the other way round`,
            },
          ]
        : []),
      ...counted,
    ];
  }
  if (finding.type === 'incident_red_flag') {
    if (isCallOnlyFinding(finding)) {
      // PR-30a: a call-only card has no photo finding to name, and names no source.
      const readNoun = INCIDENT_READ_NOUN[finding.incidentType];
      return [
        { label: 'What says to call', value: `a read of ${petName}'s ${readNoun}` },
        { label: 'From', value: count(finding.flaggedIncidentCount, `${readNoun} read`, `${readNoun} reads`) },
        { label: 'Most recent', value: redFlagDay(finding.tierIso ?? finding.mostRecentFlaggedIso) },
      ];
    }
    const noun = INCIDENT_NOUN[finding.incidentType];
    return [
      { label: 'What a photo showed', value: `${incidentFlagPhrase(finding.flags)} in ${petName}'s ${noun}` },
      { label: 'From', value: count(finding.flaggedIncidentCount, 'logged photo', 'logged photos') },
      { label: 'Most recent', value: redFlagDay(finding.mostRecentFlaggedIso) },
    ];
  }
  if (finding.type === 'intake_decline') {
    // I5 (PR-30s): the refused-then-vomited rows, the whole evidence on its own card and appended
    // to the other two. Counts and a date; no rate (ratings are exception-only).
    const r = refusedThenVomitedOf(finding);
    const i5Rows = r
      ? [
          { label: 'Vomited soon after a refused meal', value: r.episodeCount === r.dayCount ? `on ${count(r.dayCount, 'day', 'days')}` : `${count(r.episodeCount, 'time', 'times')}, on ${count(r.dayCount, 'day', 'days')}` },
          { label: 'Within', value: `${r.windowMinutes} minutes of the refusal` },
          { label: 'First', value: shortDateUTC(r.firstLocalDay) },
        ]
      : [];
    if (finding.trigger === 'refused_then_vomited') {
      return [{ label: 'Concern', value: 'vomited soon after a refused meal' }, ...i5Rows];
    }
    if (finding.trigger === 'sustained_refusal') {
      const sr = sustainedRefusalOf(finding);
      return [
        { label: 'Concern', value: floorLead(finding) },
        ...(sr
          ? [
              { label: 'Meals', value: sustainedRefusalCounts(sr) },
              { label: 'Over', value: sustainedRefusalSpan(sr) },
            ]
          : []),
        ...i5Rows,
      ];
    }
    if (finding.trigger === 'refused_normal_food') {
      const food = truncateFoodLabel(finding.refusedFoodLabel);
      return [
        { label: 'Concern', value: 'refused a food normally eaten' },
        ...(food ? [{ label: 'Food', value: food }] : []),
        {
          label: 'Compared with',
          value:
            finding.ratedMealsConsidered > 0
              ? count(finding.ratedMealsConsidered, 'recent meal', 'recent meals')
              : 'what you usually log',
        },
        ...i5Rows,
      ];
    }
    if (finding.trigger !== 'consecutive_low') {
      // CUL-2405: an unknown trigger states no duration and no comparison it cannot back.
      return [{ label: 'Concern', value: UNKNOWN_INTAKE_COPY.concern }, ...i5Rows];
    }
    if (intakeAllRefused(finding)) {
      return [
        { label: 'Concern', value: 'refused every meal you rated' },
        { label: 'How long', value: count(finding.daysBelowBaseline, 'day', 'days') },
        { label: 'Compared with', value: count(finding.ratedMealsConsidered, 'recent meal', 'recent meals') },
        ...i5Rows,
      ];
    }
    return [
      { label: 'Concern', value: 'eating less than usual' },
      { label: 'How long', value: `${count(finding.daysBelowBaseline, 'day', 'days')} below the usual` },
      { label: 'Compared with', value: count(finding.ratedMealsConsidered, 'recent meal', 'recent meals') },
      ...i5Rows,
    ];
  }
  return null;
}

// ── Cross-pet safety banner (multi-pet §4, mock A3) ───────────────────────────
// A calm banner on the active pet's home when ANOTHER (non-active, non-archived)
// pet has a SAFETY-class finding cached. It can only ever ESCALATE attention — by
// construction it cannot reassure: it renders ONLY on a safety finding, and its
// absence is never an all-clear, because it is a cache read and a stale/missing
// cache renders nothing (§4). Reflections, correlations and the descriptive lanes
// NEVER cross over — only the two safety-lane types below.
//
// This module owns the PURE half: which pet's finding to surface (selection +
// ranking) and the template-only sentence. The cache I/O + freshness regen live
// in lib/signal.ts; the focus-effect + render live in the hook + component.

// The banner-eligible safety types, in cross-pet priority order (lower wins) among findings whose ask
// is as urgent: `warningUrgency` is compared first (`leadsBanner`, CUL-3491).
// incident_red_flag > intake_decline > symptom_chronicity > symptom_worsening — mirroring the
// engine's per-pet SAFETY_TYPE_ORDER (detection.ts §5), so the cross-pet surface can never imply a
// precedence between two safety lanes that contradicts the pet's own Signal.
// An explicit allow-list, NOT `priorityClass === 'safety'`: a future safety detector must be added
// here deliberately (with its own template + guardrail review) before it can reach this clinical
// escalation surface. incident_red_flag (B-340) is added deliberately here — it is the engine's
// top-ranked safety finding (a directly-photographed blood / foreign-body flag), and B-191's own
// rationale applies with full force: a SECONDARY pet whose only flag is a photographed red flag
// must be able to raise the banner, never stay silent while a lower-priority lane on another pet
// would. chronicity (⑦, B-182/B-191) slots below intake_decline; worsening is last. The burden
// card (Engines v3 PR-14d, CUL-1410) is added deliberately, between intake_decline and chronicity
// exactly as the engine ranks it: a pet vomiting on three days running, with no card of any other
// lane, must be able to raise the banner, and its ask can be "today".
const BANNER_SAFETY_PRIORITY: Record<
  'incident_red_flag' | 'intake_decline' | 'symptom_burden' | 'symptom_chronicity' | 'symptom_worsening',
  number
> = {
  incident_red_flag: 0,
  intake_decline: 1,
  symptom_burden: 2,
  symptom_chronicity: 3,
  symptom_worsening: 4,
};

/** PR-30c (2a's rank half): the family's call today was said after its call now. Ranks only, so
 *  a rewrite that moves a call-today row's write time can raise the card, never change a word. */
function callTodaySaidSinceCallNow(f: IncidentRedFlagFinding): boolean {
  if (typeof f.callTodaySaidIso !== 'string' || typeof f.tierReadIso !== 'string') return false;
  const today = Date.parse(f.callTodaySaidIso);
  const now = Date.parse(f.tierReadIso);
  return Number.isFinite(today) && Number.isFinite(now) && today > now;
}

/** A banner finding's place among those that ask as urgently as it does (`warningUrgency` is read
 *  first, `leadsBanner`), mirroring the engine's `safetyRankOf`: I5's `refused_then_vomited` card
 *  (PR-30s) sits below the burden card and above chronicity. */
function bannerRankOf(f: BannerSafetyFinding, nowMs: number | undefined): number {
  // Engines v3 PR-30a (CUL-1511): a new-rule "call your vet now" takes the banner from every other
  // pet's finding, a call today's included, so the household's loudest ask is never the one a
  // pet's place in the list hides. Every other red flag keeps its shipped rank.
  // PR-30c (CUL-1739, PM rulings (a) and 2a): in its first day a call now leads the banner.
  if (f.type === 'incident_red_flag' && incidentCallOf(f) === 'call_now') {
    if (!incidentCallNowDated(f, nowMs)) return -1;
    // Ruling 2a's rank: a dated call now ranks just under a live red flag (a fresh call today on any
    // pet, or in the same pet's other family, takes the banner from it) and above intake decline.
    // A later call today in its own family raises it to a live red flag's rank: `laterCallTodayIso`
    // (event order, or said order once every call read is stamped, CUL-1759) or `callTodaySaidIso`
    // (the call today's said-at, fresher than the call now's). With unstamped reads either half can
    // only raise the rank. Once every read is stamped the two agree, so the rank follows said order:
    // a call today said before the call now leaves the dated card at 0.5, by design (ruling (a)).
    return laterCallTodayIsoOf(f) !== null || callTodaySaidSinceCallNow(f) ? BANNER_SAFETY_PRIORITY.incident_red_flag : 0.5;
  }
  if (f.type === 'intake_decline' && f.trigger === 'refused_then_vomited') return warningKind(f);
  // CUL-2604: inside a lane the louder ask leads, so a pet earlier in the list never takes the
  // banner with "if it carries on" from a pet whose same-lane card asks for a call today. A tenth
  // per level: never across a lane (the deepest is worsening's firm, 3.8, still under chronicity
  // at 3), never past I5 (2.5) or a dated call now (0.5).
  return BANNER_SAFETY_PRIORITY[f.type] - BANNER_ASK_STEP * safetyAskLevel(f, nowMs);
}

const BANNER_ASK_STEP = 0.1;

/** True when `a` takes the banner from `b`: the more urgent ask, then the kind (ruling A, CUL-3491). */
function leadsBanner(a: BannerSafetyFinding, b: BannerSafetyFinding, nowMs: number | undefined): boolean {
  const urgency = warningUrgency(a, nowMs) - warningUrgency(b, nowMs);
  return urgency !== 0 ? urgency < 0 : bannerRankOf(a, nowMs) < bannerRankOf(b, nowMs);
}

/** Where a safety finding's KIND stands among ONE pet's others that ask as urgently, lowest first: the banner's order, with the
 *  weight card, which the banner never draws, where the engine's `safetyRankOf` puts it (under the
 *  burden card, over I5's). A type this build does not know goes last, as it does there. */
export function safetyLeadOrder(f: SignalFinding, nowMs: number | undefined): number {
  if (isBannerSafetyFinding(f)) return bannerRankOf(f, nowMs);
  return warningKind(f);
}

/** A safety card's KIND, lowest first, with no ask in it: the engine's `safetyRankOf` order. */
export function warningKind(f: SignalFinding): number {
  if (f.type === 'intake_decline' && f.trigger === 'refused_then_vomited') return 2.5;
  if (f.type === 'weight_loss') return 2.4;
  return isBannerSafetyFinding(f) ? BANNER_SAFETY_PRIORITY[f.type] : 9;
}

/**
 * The order of one pet's warnings (PM ruling A): the most urgent ask, then the kind. A tie is the
 * caller's to break by the server's rank. The kind is compared here and never left to that rank:
 * the rank was set by the ask each card had at the run, so when a cat's 24 hours run out her card
 * joins the calls from below a burden card its own kind leads (adversarial pass 1, B1).
 */
export function compareWarnings(a: SignalFinding, b: SignalFinding, nowMs?: number): number {
  return warningUrgency(a, nowMs) - warningUrgency(b, nowMs) || warningKind(a) - warningKind(b);
}

export type BannerSafetyFinding =
  | IncidentRedFlagFinding
  | IntakeDeclineFinding
  | SymptomBurdenFinding
  | SymptomChronicityFinding
  | SymptomWorseningFinding;

function isBannerSafetyFinding(f: SignalFinding): f is BannerSafetyFinding {
  // Type-narrow via the explicit allow-list. All four are priorityClass 'safety' by
  // construction (asserted in the tests); the type union is the contract here.
  return (
    f.type === 'incident_red_flag' ||
    f.type === 'intake_decline' ||
    f.type === 'symptom_burden' ||
    f.type === 'symptom_chronicity' ||
    f.type === 'symptom_worsening'
  );
}

// A pet's representative banner finding = its most urgent ask, then its highest-priority kind
// (incident_red_flag preferred, then intake_decline, then chronicity). Returns null if it
// has none — a pet whose only findings are reflections/correlations/descriptive can't raise a banner.
function petTopSafetyFinding(findings: CachedFinding[], nowMs: number | undefined): BannerSafetyFinding | null {
  let best: BannerSafetyFinding | null = null;
  for (const cf of findings) {
    const f = cf.finding;
    if (!isBannerSafetyFinding(f)) continue;
    if (best === null || leadsBanner(f, best, nowMs)) {
      best = f;
    }
  }
  return best;
}

export interface BannerPetCandidate<P> {
  pet: P;
  findings: CachedFinding[];
}

export interface SelectedBanner<P> {
  pet: P;
  finding: BannerSafetyFinding;
}

// Pick the ONE cross-pet banner to show (§4: at most one, never stack). Across all
// candidate pets that have a banner-safety finding, choose the one with the most urgent ask, and
// inside that the highest-priority kind (incident_red_flag > intake_decline > symptom_chronicity > symptom_worsening). Ties (two same-class flags) break
// by candidate order: the caller passes pets oldest-first, so the choice is
// deterministic and implies no false clinical precedence between them — the owner
// reaches the other pet via the switcher. Returns null if none qualifies.
//
// The caller MUST pass only non-active, non-archived pets. Excluding the active
// pet keeps its own safety finding in its Signal zone (no self-banner); the pet
// store holds only non-archived pets, so an archived pet can never be a candidate.
export function selectCrossPetSafetyFinding<P extends { id: string }>(
  candidates: BannerPetCandidate<P>[],
  /** The clock a call now is read against (PR-30c). Absent keeps every call now first. */
  nowMs?: number,
): SelectedBanner<P> | null {
  let best: SelectedBanner<P> | null = null;
  for (const c of candidates) {
    const finding = petTopSafetyFinding(c.findings, nowMs);
    if (!finding) continue;
    // Strictly ahead, so the FIRST candidate wins a same-priority tie (stable order).
    if (best === null || leadsBanner(finding, best.finding, nowMs)) {
      best = { pet: c.pet, finding };
    }
  }
  return best;
}

export interface BannerCopy {
  /** Full sentence — the a11y label. Always starts with the pet name. */
  text: string;
  /** The sentence with the leading pet name removed, so the name can render bold (mock A3). */
  rest: string;
  /** The same sentence with the owner's words (the pet name, a refused food's label) replaced
   *  by stand-ins — the guardrail screen's input, never rendered. */
  screened: string;
}

// Template-only, derived from the finding's structured fields (§4): one specific,
// calm sentence that ESCALATES attention — never reassures, never implies a cause,
// never alarms. Tighter than the Signal templates (it's a teaser; the tap-through
// lands on the pet's full Signal where the calibrated ask lives). Plain symptom
// word (nyx-voice). The sentence always opens with the pet name so the component
// can bold it; `text === petName + rest` by construction.
export function bannerCopy(
  finding: BannerSafetyFinding,
  petName: string,
  /** The clock a call now is read against (PR-30c). Absent keeps "now", the loud form. */
  nowMs?: number,
): BannerCopy {
  const food = finding.type === 'intake_decline' ? truncateFoodLabel(finding.refusedFoodLabel) : null;
  const rest = bannerRest(finding, food, nowMs);
  return {
    text: `${petName}${rest}`,
    rest,
    // A stand-in only where the owner's word is: a blank label keeps the no-label sentence.
    screened: `${SCREEN_PET_NAME}${bannerRest(finding, food === null ? null : SCREEN_FOOD_LABEL, nowMs)}`,
  };
}

// The guardrail screen reads the APP's words, never the owner's. The pet name and a refused
// food's label are owner-typed data the sentence quotes, and the screens' vocabulary is
// everyday English: "Healthy Weight" and "a/d Urgent Care" are foods, not an all-clear or an
// alarm, and a dog called Trigger is not a causal claim. Screening them failed safe to silence
// on a REAL safety finding, which is the one thing this banner exists to say. So the screen
// runs over the template with both replaced by stand-ins that trip nothing; the owner's words
// render as typed, exactly as the pet's own Signal card quotes them.
const SCREEN_PET_NAME = 'Pixel';
const SCREEN_FOOD_LABEL = 'the food';

// A long free-text food label (the meal-log stores brand + product in TEXT
// columns) would stretch the banner over several lines — so cap the rendered
// label. (It once also blew the guardrail's length cap and silenced the banner;
// the screen now reads a stand-in, so the cap is a layout rule only.)
function truncateFoodLabel(label: string | null): string | null {
  const f = label?.trim();
  if (!f) return null;
  const MAX = 40;
  return f.length > MAX ? `${f.slice(0, MAX - 1).trimEnd()}…` : f;
}

// The sentence AFTER the pet name. The name is prepended by bannerCopy, so the
// rest never repeats it — it refers to the pet as "they" where needed (matching
// the Signal evidence copy), so the leading name can render bold once (mock A3).
function bannerRest(finding: BannerSafetyFinding, food: string | null, nowMs: number | undefined): string {
  if (finding.type === 'incident_red_flag') {
    // Per-incident visual red flag (B-340) — the teaser names WHAT the logged photo showed
    // (blood / foreign material), calmly. "possible …" keeps it an unconfirmed AI read; the
    // tap-through lands on the pet's full Signal where the "worth a call to your vet" ask lives.
    // Never a cause, never a severity verdict, never a reassurance (validateBannerPhrasing screens
    // it as defense-in-depth). Refers to the pet by the leading bold name only (no "you"), like
    // the other banner rests.
    // Engines v3 PR-30a (CUL-1511; mock §03): a new-rule call says its tier on the banner, in
    // the map's words, photo or not ("Nyx: a vomit read says call your vet now"). An
    // earlier-rule card keeps today's banner to the byte.
    // PR-30c (CUL-1739): after its first day a call now gains its date and the past tense
    // ("Nyx: on Oct 3, a vomit read said call your vet now.").
    // PR-30c (PM ruling B): a dated call now keeps its own words on the banner, never stepping
    // down to a call today; a later call today raises the card's rank instead (`bannerRankOf`).
    const saidIso = datedCallNowIsoOf(finding, nowMs);
    if (saidIso !== null) {
      const d = localCallDay(saidIso);
      if (d) return `: on ${d.short}, a ${INCIDENT_READ_NOUN[finding.incidentType]} read said ${CALL_NOW_ASK}.`;
    }
    if (incidentCallOf(finding) !== null) {
      return `: a ${INCIDENT_READ_NOUN[finding.incidentType]} read says ${incidentRedFlagAsk(finding)}.`;
    }
    const phrase = incidentFlagPhrase(finding.flags);
    const noun = finding.flaggedIncidentCount === 1 ? 'a logged photo' : 'logged photos';
    // CUL-2667 (D4 ruled (a)): blood or foreign material is the floor, and the floor firms up
    // where today's words were softer ("worth a look" over a blood photo).
    return ` has ${noun} showing ${phrase} — ${FLOOR_ASK.inline}.`;
  }
  if (finding.type === 'intake_decline') {
    if (finding.trigger === 'sustained_refusal') {
      // The floor: what was rated, never "less than usual" (there is no usual to fall from).
      // CUL-2667 (D3, D4): a non-dog's sustained refusal meets the cat floor and firms up; a
      // dog's is deferential and keeps the banner's calm ask.
      const facts = sustainedRefusalOf(finding);
      const lead = floorAllRefused(facts)
        ? 'refused every meal you watched and rated lately'
        : facts !== null && floorRefusedLast(facts) > 0
          ? `refused the last ${floorRefusedLast(facts)} meals you watched and rated, and hasn't eaten well lately`
          : `hasn't eaten well at any meal you watched and rated lately${facts !== null && facts.refused > 0 ? `, and refused ${facts.refused} of ${facts.meals}` : ''}`;
      return finding.species === 'dog'
        ? ` ${lead} — worth a look.`
        : ` ${lead} — ${FLOOR_ASK.inline}.`;
    }
    // CUL-2680: a pet (not a dog) with no meal eaten well in 24 h is the floor on every trigger.
    const look = intakeMeetsCatFloor(finding, nowMs) ? FLOOR_ASK.inline : 'worth a look';
    if (finding.trigger === 'refused_then_vomited') {
      // I5 (PR-30s): the sequence, never a cause; the banner's own calm ask.
      return ` vomited soon after turning down a meal on more than one day — ${look}.`;
    }
    if (finding.trigger === 'refused_normal_food') {
      // Names the refused food (intake, not a timing-only finding — naming it is
      // intended and clinically appropriate, as in the Signal template). With no
      // label, drop the trailing clause so the sentence doesn't read "a meal they
      // usually finish, which they usually finish" (code-review fix).
      return food
        ? ` turned down ${food}, which they usually finish — ${look}.`
        : ` turned down a meal they usually finish — ${look}.`;
    }
    if (finding.trigger !== 'consecutive_low') {
      // CUL-2405: an unknown trigger; no "less than usual", and the ask kept on the banner.
      return `: something in recent meals stood out — ${UNKNOWN_INTAKE_COPY.ask}.`;
    }
    if (intakeAllRefused(finding)) {
      // CUL-2424: a refusal reads as one on the banner too.
      // CUL-2667 (D4): an all-refused card for any species but a dog is floor.
      return ` refused every meal you rated ${allRefusedSpan(finding.daysBelowBaseline)} — ${look}.`;
    }
    const span =
      finding.daysBelowBaseline <= 1 ? 'today' : `for ${finding.daysBelowBaseline} days`;
    return ` has eaten less than usual ${span} — ${look}.`;
  }
  if (finding.type === 'symptom_burden') {
    // Engines v3 PR-14d (CUL-1410) — the run or the count, the card's own words; the ask lives
    // on the pet's Signal, like every banner.
    return finding.persistenceArm
      ? ` has vomited on ${finding.runDays} days in a row — worth a look.`
      : ` has vomited ${finding.count} times this week — worth a look.`;
  }
  if (finding.type === 'symptom_chronicity') {
    // ⑦ (B-182/B-191) — DURATION, not a week-over-week delta. Anchor to the onset
    // month (matching the pet's own chronicity Signal copy, "Since {month}, …") so
    // the teaser reads as a recurring, still-unresolved course — the whole point of
    // the lane. "recurring … since {month}" is descriptive: never a cause, never a
    // severity verdict, never a resolution/reassurance claim (validateBannerPhrasing
    // screens it as defense-in-depth). The tap-through lands on the full Signal where
    // the tiered vet ask ("booking a vet visit" / "a word with your vet") lives.
    const symptom = symptomWord(finding.symptomType);
    return ` has had recurring ${symptom} since ${onsetMonth(finding.firstOnsetIso)} — worth a look.`;
  }
  // symptom_worsening — name the symptom + the axis that actually rose, week over
  // week. Frequency only: "more ... this week than last", never "worse" (a severity
  // verdict) and never a cause.
  const symptom = symptomWord(finding.symptomType);
  if (finding.trigger === 'more_days') {
    return ` has had ${symptom} on more days this week than last — worth a look.`;
  }
  return ` has had more ${symptom} this week than last — worth a look.`;
}

// ── Banner guardrail screen (validatePhrasing applied client-side, §4) ─────────
// Mirror of the generate-signal guardrail screens (phrasing.ts) — the RN bundle
// can't import the Deno module, so the regexes are duplicated here (same as the
// CachedFinding types and the clock-band helpers). KEEP IN SYNC with phrasing.ts.
// The banner is always safety-class, so reassurance / dismissive / causal are all
// barred, plus a banner-specific alarm screen (§4 / voice note: "never alarm").
const BANNER_REASSURANCE_RE =
  /\b(fine|okay|ok|healthy|all clear|nothing to worry|nothing serious|probably fine|no concern|don't worry|doing great|doing well|all good|on the mend|mend|mending|thriving|recover(?:s|ed|ing)?|much better|back to normal|right track)\b/i;
const BANNER_DISMISSIVE_RE = /\b(picky|fussy|finicky)\b/i;
const BANNER_CAUSAL_RE =
  /\b(cause[sd]?|causing|because|due to|trigger(?:s|ed|ing)?|responsible for|allerg(?:y|ic)|intoleran(?:t|ce)|reacts? to|leads? to|results? in)\b/i;
// Banner-specific: no urgency/panic vocabulary. The banner escalates attention
// calmly; the tiered ask ("book a vet visit soon" etc.) lives in the pet's own Signal.
const BANNER_ALARM_RE =
  /\b(emergency|urgent(?:ly)?|immediately|right away|danger(?:ous)?|critical|severe|asap|rush|alarm(?:ing)?)\b/i;

// validatePhrasing applies to the banner (§4): the template copy is guardrail-clean
// by construction, but this screens it as defense-in-depth. Any drift FAILS SAFE —
// the caller drops the banner (silence), never a bad escalation, never a reassurance.
// The caller hands it `BannerCopy.screened`, never `text`: the owner's words are not
// the app's claim, and screening them silenced real findings (see bannerCopy).
export function validateBannerPhrasing(text: string): boolean {
  const t = text?.trim() ?? '';
  if (t.length < 8 || t.length > 200) return false;
  if (t.includes('!')) return false; // nyx-voice Pattern 4 — no manufactured alarm
  if (BANNER_REASSURANCE_RE.test(t)) return false;
  if (BANNER_DISMISSIVE_RE.test(t)) return false;
  if (BANNER_CAUSAL_RE.test(t)) return false;
  if (BANNER_ALARM_RE.test(t)) return false;
  // CUL-1271 — never hand the concern off ("in the vet's hands") or credit a treatment
  // ("the prednisone is helping"). Imported, not mirrored: the same module the server
  // screens use, so this arm cannot drift out of sync with phrasing.ts.
  if (careClaimReason(t)) return false;
  return true;
}

// ── The Signal fold — strip lines + the Back-because line (CUL-784 / CUL-785, fold spec §3.1 / §4) ──
//
// A folded card compresses to a strip: the finding's NAME on one line, on a safety strip
// the ASK on its own line beneath it, and a COMPACT count on the last line — each its own
// `Text` node so an ask can never break mid-phrase (FS-11). The strip is a compression of
// the face, so every count here is derived from the SAME fields `sampleLine` reads — one
// source per fact, nothing stated twice (S10) — and every composed line is screened by
// `hasBannedSignalVocabulary` at build (test-pinned per type).
//
// THE ASK IS THE CARD'S VERB, NEVER STRONGER AND NEVER SOFTER (DF-2, Dr. Chen's condition).
// Each safety strip carries the verb its card's sentence carries, compressed to fit one
// line: "worth booking a vet visit" → `Worth a vet visit`; "worth a word with your vet" →
// `Tell your vet`; "a word with your vet if it carries on" → `Check with your vet`; "worth a
// call to your vet" → `Call your vet`. The tier / trigger rules below mirror the server
// templates (generate-signal `phrasing.ts`) and the client evidence text; a strip may not
// out-escalate its own card, so a verb the sentence does not say (the spec's `Call your vet
// today`) is not minted here — it lands when the engine's sentence gains it (CUL-785 brief C).
// A safety strip without its ask is a BUILD FAILURE (FS-3; `signalCopy.strip.test.ts`), and
// the renderer refuses to draw one (`FoldedStrip`).
//
// FS-11's length bounds. The spec names ≤30 (name) / ≤40 (count), but its own verbatim
// forms exceed them (the timing_story name is 35 characters for vomiting; its correlation
// example is 34), so the binding requirement is the one the numbers were standing in for:
// ONE LINE on a 375pt device at default type, nothing truncated. The strip's text column is
// ~282pt wide there (375 − 2×16 screen inset − 2×16 card padding − rail 3 − gap 8 − chevron
// ~10 − gap 8); Geist Medium at 13pt averages ~7.2pt a character (≈39 fit) and Geist at 11pt
// ~6.1pt (≈46 fit). The caps below sit under those with margin, and the per-type test pins
// every form at its realistic maximum (two-digit counts, the longest symptom word the type
// can carry). The ask line is Geist Regular 13pt: 20 characters is ~144pt, half the column.
export const STRIP_NAME_LINE_MAX = 36;
export const STRIP_ASK_LINE_MAX = 20;
export const STRIP_COUNT_LINE_MAX = 44;

/**
 * The ratified ask set (§4; Dr. Chen signs the strings). Every safety strip's ask line is
 * one of these and nothing else — the FS-3 guard walks this object, so a new safety type
 * cannot invent a fifth verb without a signature.
 */
export const STRIP_ASKS = {
  /** The card says "worth booking a vet visit" (chronicity firm; worsening firm). */
  visit: 'Worth a vet visit',
  /** The card says "worth a word with your vet" (chronicity standard; worsening standard). */
  tell: WORD_STRIP_ASKS.tell,
  /** The card says "a word with your vet if it carries on" (intake decline's conditional cards; worsening soft). */
  check: WORD_STRIP_ASKS.check,
  /** A floor finding (CUL-2667): a photo red flag, a call-only card, a cat's sustained refusal or
   *  all-refused card, a cat meeting the 24 h predicate, and any trigger this build does not know. */
  call: FLOOR_ASK.strip,
  /** A deferential call today: burden today, a dog's sustained refusal or all-refused card. */
  callToday: DEFERENTIAL_ASK.strip,
} as const;

/**
 * What the strip needs beyond the finding: the date of the most recent episode of the
 * finding's symptom, from the LOCAL RECORD (§3.4 — `MAX(occurred_at)` over the pet's
 * non-deleted events of that type, read by `useLastEpisodeDates`). `null` means the read
 * did not answer; absent means the caller has nothing to offer. Either way the strip
 * renders without a date rather than inventing one — a wrong date on a safety strip is
 * worse than none (Dr. Chen: a DATE, never a counter; and never a guess).
 */
export interface StripContext {
  lastEpisodeIso?: string | null;
  /** CUL-2667: the live D3 predicate for this pet (no meal rated Most or All in 24 h, for an
   *  owner who rates meals). Only ever adds the floor. */
  catNoGoodMeal24h?: boolean;
  /** CUL-2680: the clock the 24 hours are read against; absent, the device's. */
  nowMs?: number;
}

/** A year-less day for the strip: the short form printed, the spoken form for VoiceOver. */
export interface StripDay {
  short: string;
  spoken: string;
}

const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * The DEVICE-ZONE calendar day of an instant, year-less (§3.4; B-514 — the day boundary is
 * local midnight, so the day is read off local components, never off the UTC string).
 * Year-less is safe because every standing finding's lookback bounds it well under a year
 * (C-19: a record-anchored date is free; a duration is guarded). Null for an unparseable
 * instant — the strip then renders no date.
 */
export function stripDayLocal(iso: string): StripDay | null {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return { short: `${MONTH_SHORT[d.getMonth()]} ${d.getDate()}`, spoken: `${MONTH_NAMES[d.getMonth()]} ${d.getDate()}` };
}

/**
 * The UTC calendar day, year-less — for a date-only `YYYY-MM-DD` the engine already put on the
 * owner's calendar (`firstLocalDay`), which parses as UTC midnight. Never for an instant: the red
 * flag's dates are the owner's local day (`stripDayLocal`), as the server sentence now names them
 * (CUL-2232; it once printed the UTC day, a day late for an evening west of UTC).
 */
export function stripDayUTC(iso: string): StripDay | null {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return { short: `${MONTH_SHORT[d.getUTCMonth()]} ${d.getUTCDate()}`, spoken: `${MONTH_NAMES[d.getUTCMonth()]} ${d.getUTCDate()}` };
}

/**
 * The chronicity strip's FALLBACK last-episode instant (§3.4) — used only when the local
 * record could not be read. The engine counted `daysSinceLastEpisode` at `generatedAt` (the
 * cache row's `generated_at`; never the expiry, whose TTL is a migration default this
 * module must not be coupled to), so the last episode fell `daysSinceLastEpisode` days
 * before that instant.
 *
 * The bound, stated so nobody has to re-derive it: `daysSinceLastEpisode` is a FLOOR, so the
 * true onset lies in `(generatedAt − (d+1) days, generatedAt − d days]` and this returns the
 * upper end — systematically LATE by up to one calendar day (plus the engine's UTC
 * bucketing against the local day rendered), never early. Late is the escalating direction
 * for a "last episode" on a safety strip. Null when the row's anchor is missing or
 * unparseable — then the strip prints no date at all rather than a guess. Worsening has no
 * such field and no fallback.
 */
export function chronicityLastEpisodeFallbackIso(
  finding: SymptomChronicityFinding,
  generatedAt: string | null,
): string | null {
  if (!generatedAt) return null;
  const gen = Date.parse(generatedAt);
  if (!Number.isFinite(gen)) return null;
  const DAY_MS = 24 * 60 * 60 * 1000;
  return new Date(gen - finding.daysSinceLastEpisode * DAY_MS).toISOString();
}

/**
 * The strip's name line — the finding's name only, no count, no verdict, no pet name. Null
 * for a type with no strip (the stand-down marker, an unknown future type), so a caller can
 * never render a strip with a blank first line.
 */
export function stripNameLine(finding: SignalFinding): string | null {
  switch (finding.type) {
    case 'symptom_burden':
      // The arm that fired, no count (the count line carries it).
      return finding.persistenceArm
        ? `${capitalize(symptomWord(finding.symptomType))} days in a row`
        : `${capitalize(symptomWord(finding.symptomType))} this week`;
    case 'weight_loss':
      return 'A drop in weight';
    case 'weight_recheck':
      return 'One lower weigh-in';
    case 'symptom_chronicity':
      return `Recurring ${symptomWord(finding.symptomType)}`;
    case 'symptom_worsening':
      // "up this week" is the shipped Change-Contract direction word ("up from N last week");
      // the strip states the axis rose and nothing about severity (never "worse").
      return `${capitalize(symptomWord(finding.symptomType))} up this week`;
    case 'intake_decline':
      return finding.trigger === 'refused_normal_food'
        ? 'Refused the usual food'
        : finding.trigger === 'refused_then_vomited'
          ? 'Vomited after a refused meal'
          : finding.trigger === 'sustained_refusal'
            ? capitalize(floorLead(finding))
            : finding.trigger === 'consecutive_low'
              ? intakeAllRefused(finding)
                ? 'Refused every meal you rated'
                : 'Eating less than usual'
              : UNKNOWN_INTAKE_COPY.name;
    case 'incident_red_flag':
      // Blood leads when both flags are set (the engine's own stable order, and the more
      // urgent read); the sentence and the expand still name both. The noun is the family
      // ("vomit" / "stool"), never a consistency the photo did not measure.
      return `${finding.flags.includes('blood') ? 'Blood' : 'Something unusual'} in a ${finding.incidentType} photo`;
    case 'postprandial_timing':
      return `${capitalize(symptomWord(finding.symptomType))} soon after eating`;
    case 'empty_stomach_timing':
      return `${capitalize(symptomWord(finding.symptomType))} long after eating`;
    case 'timing_story':
      return `${capitalize(symptomWord(finding.symptomType))} soon or hours after eating`;
    case 'timeofday_clustering':
      return `${capitalize(symptomWord(finding.symptomType))} ${localHourBand(finding.clusterStartLocalHour, finding.clusterWindowHours)}`;
    case 'food_symptom_correlation':
      // `{Symptom} after {protein}` — the spec's `{Protein} — {symptom} tends to follow` runs
      // to 41 characters for `skin irritation`, past the single-line bound, so the name line
      // takes the same temporal shape as the timing strips ("… after eating"): a sequence
      // observed, no attribution (G1) — the hedge lives in the sentence and the evidence,
      // where there is room for it. A joint candidate names EVERY member (the label already
      // does — `chicken and duck`) and may wrap: dropping a member would be the false
      // exoneration the cluster exists to prevent (FS-11's one sanctioned exception).
      return `${capitalize(symptomWord(finding.symptomType))} after ${finding.protein}`;
    case 'reflection':
      return `${capitalize(symptomWord(finding.symptomType))}, week over week`;
    case 'trial_response':
      return finding.targetDurationDays != null
        ? `Trial diet — day ${finding.trialDayNumber} of ${finding.targetDurationDays}`
        : `Trial diet — day ${finding.trialDayNumber}`;
    default:
      return null;
  }
}

/**
 * The ask line (§3.1 line 2, safety strips only) — the card's own vet verb, compressed to
 * one short line so it can never wrap mid-phrase. Null for every benign type: an ask on a
 * benign strip would be the escalation the S1 plainness rule reserves for the safety lane.
 */
export function stripAskLine(finding: SignalFinding, ctx: StripContext = {}): string | null {
  switch (finding.type) {
    case 'symptom_burden':
      // templateBurden: today → "worth a call to your vet today" (deferential, CUL-2667); soon →
      // "worth booking a vet visit soon".
      return finding.tier === 'today' ? STRIP_ASKS.callToday : STRIP_ASKS.visit;
    case 'weight_loss':
      return finding.tier === 'soft' ? STRIP_ASKS.tell : STRIP_ASKS.visit;
    case 'symptom_chronicity':
      // templateChronicity: firm → "worth booking a vet visit", else "worth a word with your vet".
      return finding.tier === 'firm' ? STRIP_ASKS.visit : STRIP_ASKS.tell;
    case 'symptom_worsening':
      // templateWorsening: firm → "worth booking a vet visit soon"; standard → "worth a word
      // with your vet"; soft → "a word with your vet if it carries on" (the conditional
      // register intake shares). The spec's §4 table gave worsening one form; the card has
      // three verbs, and the strip follows the card (CUL-785 brief B; the soft rung was the
      // pm-feature-review's catch — `Tell your vet` hardened a conditional into an imperative).
      return finding.tier === 'firm' ? STRIP_ASKS.visit : finding.tier === 'soft' ? STRIP_ASKS.check : STRIP_ASKS.tell;
    case 'intake_decline':
      // CUL-2667 (D3 ruled (a)): the floor is a cat with no meal rated Most or All in 24 h. Every
      // non-dog sustained refusal and all-refused card meets it (a dog's sustained refusal is deferential); a cat meeting the live check
      // wins over its card type; a trigger this build does not know is floor.
      if (finding.trigger === 'sustained_refusal') return finding.species === 'dog' ? STRIP_ASKS.callToday : STRIP_ASKS.call;
      // CUL-2593: an all-refused card asks for a call today for every species but a dog, whose
      // card keeps its conditional ask (the strip never out-escalates its card).
      // CUL-2680: and a pet (not a dog) with no meal eaten well in 24 h, by the engine's fact or
      // the clock since its last good meal, or by a caller's own live check.
      if (intakeMeetsCatFloor(finding, ctx.nowMs, ctx.catNoGoodMeal24h)) return STRIP_ASKS.call;
      if (finding.trigger === 'refused_then_vomited') return STRIP_ASKS.tell;
      return finding.trigger === 'consecutive_low' || finding.trigger === 'refused_normal_food' ? STRIP_ASKS.check : STRIP_ASKS.call;
    case 'incident_red_flag':
      // A photo flag is floor; a call-only card cannot name its reason, so it is floor too.
      return STRIP_ASKS.call;
    default:
      return null;
  }
}

// The count line, in its printed form (`· last Aug 26`) or its spoken form (`, last August
// 26` — VoiceOver reads a middle dot as nothing and "Aug" as a syllable).
function stripCount(finding: SignalFinding, ctx: StripContext, spoken: boolean): string | null {
  const lastLocal = ctx.lastEpisodeIso ? stripDayLocal(ctx.lastEpisodeIso) : null;
  const suffix = (day: StripDay | null): string => (day ? (spoken ? `, last ${day.spoken}` : ` · last ${day.short}`) : '');
  switch (finding.type) {
    case 'weight_loss':
      return weightDetail(finding) ?? 'From two weigh-ins';
    case 'weight_recheck':
      return weightRecheckDetail(finding);
    case 'symptom_burden':
      // The run only when it is the arm that fired: a count-only card's run can be 1.
      return finding.persistenceArm
        ? `${finding.count} this week, ${finding.runDays} in a row${suffix(lastLocal)}`
        : `${finding.count} this week${suffix(lastLocal)}`;
    case 'symptom_chronicity':
      // Dr. Chen's own strip form: the face's "14 episodes across 5 of the last 8 weeks" said
      // in fewer words, plus the date of the last episode from the record.
      return `${count(finding.episodeCount, 'episode', 'episodes')}, ${chronicityWeeks(finding)} of ${Math.round(finding.windowDays / 7)} weeks${suffix(lastLocal)}`;
    case 'symptom_worsening': {
      // The axis that rose (the sample line's rule): days for more_days, episodes otherwise —
      // bare numbers, the noun is the name line. A zero-prior (`New`) worsening drops the
      // "0 last week" pair exactly as the face does (worseningNewSampleLine, S10).
      const pair =
        finding.trigger === 'more_days'
          ? `${count(finding.currentDays, 'day', 'days')} this week, ${finding.priorDays} last week`
          : finding.priorCount === 0
            ? `${finding.currentCount} this week`
            : `${finding.currentCount} this week, ${finding.priorCount} last week`;
      return `${pair}${suffix(lastLocal)}`;
    }
    case 'intake_decline':
      // The sample line's facts, compressed. The acute strips carry their recency from the
      // finding itself (§3.4): the day count IS the recency here.
      if (finding.trigger === 'refused_normal_food') {
        return finding.ratedMealsConsidered > 0
          ? `Compared with ${count(finding.ratedMealsConsidered, 'recent meal', 'recent meals')}`
          : 'Compared with what you usually log';
      }
      if (finding.trigger === 'sustained_refusal') {
        const r = sustainedRefusalOf(finding);
        return r ? `${count(r.meals, 'rated meal', 'rated meals')} on ${count(r.days, 'day', 'days')}, ${floorAllRefused(r) ? 'all refused' : 'none eaten well'}` : 'None eaten well';
      }
      if (finding.trigger === 'refused_then_vomited') {
        // I5 (PR-30s): the count and the days, with the first one's date as the recency.
        const r = refusedThenVomitedOf(finding);
        if (!r) return 'Soon after a refused meal';
        const first = stripDayUTC(r.firstLocalDay);
        const since = first ? (spoken ? `, since ${first.spoken}` : ` · since ${first.short}`) : '';
        const days = count(r.dayCount, 'day', 'days');
        const body = r.episodeCount === r.dayCount ? `On ${days}` : `${count(r.episodeCount, 'time', 'times')}, on ${days}`;
        return `${body}${since}`;
      }
      if (finding.trigger !== 'consecutive_low') return UNKNOWN_INTAKE_COPY.sample;
      if (intakeAllRefused(finding)) return allRefusedSample(finding.daysBelowBaseline, finding.ratedMealsConsidered);
      return `${count(finding.daysBelowBaseline, 'day', 'days')} below the usual, ${count(finding.ratedMealsConsidered, 'recent meal', 'recent meals')}`;
    case 'incident_red_flag':
      // "AI read" keeps it an unconfirmed read (the detail-screen register); the date is the
      // photo record's own, the owner's local day like the sentence and the phone script (CUL-2232).
      return `AI read of ${count(finding.flaggedIncidentCount, 'logged photo', 'logged photos')}${suffix(stripDayLocal(finding.mostRecentFlaggedIso))}`;
    case 'postprandial_timing':
      return `${finding.rapidCount} of ${finding.eligibleCount} timed within ${finding.rapidWindowMinutes} min of eating`;
    case 'empty_stomach_timing':
      return `${finding.longCount} of ${finding.eligibleCount} timed ${finding.longGapHours}h or more after eating`;
    case 'timing_story':
      return `${finding.bandCounts.rapid} soon · ${finding.bandCounts.mid} between · ${finding.bandCounts.long} long, of ${finding.eligibleCount} timed`;
    case 'timeofday_clustering':
      return `${finding.clusterCount} of ${finding.eligibleCount} timed ${localHourBand(finding.clusterStartLocalHour, finding.clusterWindowHours)}`;
    case 'food_symptom_correlation':
      return `${count(finding.symptomEventCount, 'episode', 'episodes')} across ${count(finding.matchedPairs, 'matched day', 'matched days')}`;
    case 'reflection': {
      // The same swap `isReflectionDensityWithheld` makes on the face (a type guard there;
      // spelled out here because `finding` is already narrowed to a reflection).
      const withheld = finding.direction === 'improving' && finding.density?.comparable === false;
      return withheld
        ? `${finding.currentCount} this week`
        : `${finding.currentCount} this week, ${finding.priorCount} last week`;
    }
    case 'trial_response':
      return `${finding.pooledTrialCount} during the trial, ${finding.pooledBaselineCount} before`;
    default:
      return null;
  }
}

/**
 * The strip's compact count line — the face's sample line said in fewer words, from the
 * same fields. Time-ordered and direction-neutral where a pair is involved; the
 * density-withheld reflection swap is preserved (the strip must not re-assert a
 * comparison the sentence withheld — §3.3). The standing safety strips end with the date
 * of the last episode when `ctx` carries one (§3.4). Null for a type with no strip.
 */
export function stripCountLine(finding: SignalFinding, ctx: StripContext = {}): string | null {
  return stripCount(finding, ctx, false);
}

/**
 * The strip as one accessible sentence (§7): "{name}. {ask}. {count}." — the safety strip's
 * label therefore SAYS the ask and the date, with the month spoken in full. Null when the
 * name or count is missing, and null for a SAFETY finding with no ask (FS-3): a safety
 * strip that cannot say its ask is not rendered, so it has no label.
 */
export function stripA11yLabel(finding: SignalFinding, ctx: StripContext = {}): string | null {
  const name = stripNameLine(finding);
  const cnt = stripCount(finding, ctx, true);
  if (!name || !cnt) return null;
  const ask = stripAskLine(finding);
  if (finding.priorityClass === 'safety' && !ask) return null;
  return ask ? `${name}. ${ask}. ${cnt}.` : `${name}. ${cnt}.`;
}

// The fold's control + caption strings (§4). Verbatim; nyx-voice-governed.
export const FOLD_CONTROL_LABEL = 'Keep it compact';
export const FOLD_CONTROL_HINT = 'Folds this insight to one line. It reopens on its own when the picture changes.';
export const FOLD_CAPTION = 'It comes back on its own when the picture changes.';
export const EVIDENCE_CONTROL_LABEL = "Why we're showing this";
export const EVIDENCE_CONTROL_LABEL_OPEN = 'Hide details';
export const STRIP_A11Y_HINT = 'Opens this insight.';

/**
 * The Back-because line (DF-8) — one `textXS` line above a re-opened card naming why it
 * came back. Names what the RECORD did, never a verdict word (the §4 veto list). The
 * `timing_changed` line is this build's one addition to the spec's table: a timing card's
 * structural flips (the clock band shifting, the last-two flag) are re-open triggers whose
 * cause is not always a new episode, and "a new episode was logged" must not be a guess.
 */
export function backBecauseCopy(reason: BackBecauseReason): string {
  switch (reason) {
    case 'new_episode':
      return 'Back because a new episode was logged.';
    case 'new_week':
      return "Back because a new week's counts are in.";
    case 'tier_established':
      return 'Back because this pattern is now established.';
    case 'ask_changed':
      return 'Back because the vet ask changed.';
    case 'trial_counts':
      return 'Back because the trial counts moved.';
    case 'intake_day':
      return 'Back because another day came in below the usual.';
    case 'photo_record':
      return 'Back because the photo record changed.';
    case 'timing_changed':
      return 'Back because the timing changed.';
  }
}
