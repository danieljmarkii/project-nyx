// Whether a saved Signal entry under an insight's name is that insight, or a warning that lost its
// name (CUL-3543, CUL-3597).
//
// `ai_signals.findings` is a column its owner can write, and three readers judge an entry in it: the
// phone (`readEntry`, lib/signalEntry.ts), Ask (`safetyCardsAt`, supabase/functions/ask/answer.ts) and
// a rebuild over a record it could only partly read (`readPriorSafetyEntries`,
// generate-signal/pipeline.ts). This is the one rule all three ask; what each does with a "no" is its own.
//
// Pure, and it imports only modules Deno and the phone both load. A change here redeploys `ask` and
// `generate-signal`. A phone keeps the lists it was built with, so a field or a vet's mention newly given
// to an insight, or a new insight with one of a warning's fields or a new tier, makes older builds say they could not
// read everything: check the installed builds first.
//
// `savedKind` is the other half (CUL-3598): what a warning is, when its name is another warning's.
import { DEFERENTIAL_ASK, FLOOR_ASK } from './incidentAskWords.ts';
import { TIER_WORDS } from './incidentTierWords.ts';
import { UNKNOWN_KIND, urgencyOf, WARNING_URGENCY, warningKind, type WarningFields } from './warningClock.ts';

/** Every type the engine writes as an insight, and its stand-down marker. A name not here under an
 *  `insight` class is a damaged one, which may have been a warning's. Held to the engine's own types by
 *  ask/savedWarnings.test.ts, so a new insight cannot ship without its line here. */
export const INSIGHT_TYPES: ReadonlySet<string> = new Set([
  'food_symptom_correlation', 'reflection', 'weight_recheck', 'postprandial_timing', 'empty_stomach_timing', 'timing_story',
  'trial_response', 'gap_shortening', 'timeofday_clustering', 'stood_down',
]);

/** Every field a warning has and no insight or stand-down marker does. One left on an entry saved as an
 *  insight means it was a warning. Held to the engine's own types by ask/savedWarnings.test.ts. */
export const WARNING_ONLY_FIELDS: ReadonlySet<string> = new Set([
  // the photo flag
  'incidentType', 'flags', 'mostRecentFlaggedIso', 'flaggedIncidentCount', 'tierIso', 'laterCallTodayIso', 'tierReadIso',
  'callTodaySaidIso', 'callOnly', 'mostRecentFlaggedLocalDay', 'tierLocalDay', 'laterCallTodayLocalDay',
  // intake
  'trigger', 'species', 'baselineScore', 'recentScore', 'daysBelowBaseline', 'refusedFoodLabel', 'ratedMealsConsidered',
  'lastFullMealIso', 'refusedThenVomited', 'sustainedRefusal', 'allRefused', 'lastGoodMealIso', 'noGoodMeal24h',
  // coming more often, and several days close together
  'currentDays', 'priorDays', 'count', 'days', 'runDays', 'daysSinceRunEnd', 'countArm', 'persistenceArm',
  // weight
  'basis', 'high', 'low', 'mixedInstruments', 'since', 'planned', 'juvenile',
  // ongoing
  'spanDays', 'activeWeeks', 'episodeWeeks', 'symptomDays', 'daysSinceLastEpisode', 'firstOnsetIso', 'coughVomitAdjacent', 'compare',
  // what the pipeline stamps on a warning after detection
  'careState', 'careCarry', 'raisedAgainLatch', 'askSinceIso', 'bookedVisit', 'carriedFrom', 'ownCard', 'photoReads', 'earlierCall',
]);

/** The only tiers a calm card has (CUL-3625). Any other, one nobody writes included, was a warning's. The
 *  marker carries the tier of the warning it stood down. */
const INSIGHT_TIERS: readonly unknown[] = [undefined, null, 'early', 'established'];
const MARKER_TIERS: readonly unknown[] = [undefined, null, 'firm', 'standard'];

/** The words of a call to a vet, "now" first, which no insight makes. */
const CALL_WORDS: readonly string[] = [TIER_WORDS.call_now.label, FLOOR_ASK.inline, DEFERENTIAL_ASK.inline].map((w) => w.toLowerCase());

/** The stand-down marker's own words (`templateStoodDown`), never a warning's. */
const MARKER_WORDS_RE = /\bcard has stood down\b|\ball-clear\b/i;

/** The insights whose own sentence never speaks of the owner's vet, so one that does was a warning's. The
 *  others may speak of one ("worth mentioning to your vet"), so under their names such words do not tell it.
 *  Held to the engine's templates by savedInsight.test.ts. A weigh-in "at the vet" and a pet named Vet are neither. */
export const VETLESS_INSIGHTS: ReadonlySet<string> = new Set(['reflection', 'weight_recheck', 'gap_shortening']);
const VET_WORDS_RE = /\byour vet\b|\bvet visit\b/i;
/** The asks short of a call, as every warning's sentence spells them. No insight's own does: one whose foods
 *  are always fed together says "raising with your vet before changing anything", and a timing one ends in
 *  "a timing pattern worth mentioning to your vet". Held to the engine's
 *  templates by ask/savedWarnings.test.ts. */
const ASK_WORDS_RE = /\bbooking a vet visit\b|\ba word with your vet\b|\braising with your vet\b(?! before changing)|\bthat's worth mentioning to your vet\b/i;

/** Whether anything here is a warning's own: the card, or what the engine keeps beside one (`memory`). */
export const hasWarningField = (saved: unknown): boolean =>
  typeof saved === 'object' && saved !== null && Object.keys(saved).some((k) => WARNING_ONLY_FIELDS.has(k));

/** Whether an entry under an insight's name is one, or a warning that lost its name. */
export function isInsight(type: string, finding: object, text: unknown): boolean {
  if (!INSIGHT_TYPES.has(type) || hasWarningField(finding)) return false;
  const { tier } = finding as { tier?: unknown };
  const saved = typeof text === 'string' ? text : '';
  if (CALL_WORDS.some((w) => saved.toLowerCase().includes(w))) return false;
  // The marker's own sentence may ask for a word with the vet, so it is known by its other words.
  if (type === 'stood_down') return MARKER_TIERS.includes(tier) && MARKER_WORDS_RE.test(saved);
  return INSIGHT_TIERS.includes(tier) && !ASK_WORDS_RE.test(saved) && !(VETLESS_INSIGHTS.has(type) && VET_WORDS_RE.test(saved));
}

const INTAKE_TRIGGERS: readonly unknown[] = ['consecutive_low', 'refused_normal_food', 'refused_then_vomited', 'sustained_refusal'];

/** What only an eating card has among the warnings, what only a photo's card has, and what only the others have. */
const EATING_FIELDS = ['species', 'baselineScore', 'recentScore', 'daysBelowBaseline', 'refusedFoodLabel', 'ratedMealsConsidered', 'lastFullMealIso', 'refusedThenVomited', 'sustainedRefusal', 'allRefused', 'lastGoodMealIso', 'noGoodMeal24h'];
const PHOTO_FIELDS = ['incidentType', 'flags', 'mostRecentFlaggedIso', 'flaggedIncidentCount', 'tierIso', 'laterCallTodayIso', 'tierReadIso', 'callTodaySaidIso', 'callOnly'];
const OTHER_LANE_FIELDS = ['symptomType', 'highBefore', 'basis', 'tier', 'incidentType', 'mostRecentFlaggedIso'];
const has = (fields: object, keys: readonly string[]): number => keys.filter((k) => k in fields).length;

/** Whether a card named an eating one is another warning's: nothing of an eating card's is on it (CUL-3664).
 *  It keeps that name, whose lost trigger asks for a call today, since its own may ask for less. */
export const isNotEating = (fields: WarningFields): boolean =>
  !INTAKE_TRIGGERS.includes(fields.trigger) && has(fields, EATING_FIELDS) === 0 && has(fields, OTHER_LANE_FIELDS) > 0;

/** Whether an entry holds more of an eating or a photo card's own fields than a stray one or two (CUL-3675). */
export const mostlyEating = (fields: WarningFields): boolean => has(fields, [...EATING_FIELDS, 'trigger']) > 2;
export const mostlyPhoto = (fields: WarningFields): boolean => has(fields, PHOTO_FIELDS) > 2;

/** Whether an entry has what makes a card with no name a photo's: its kind, and flags, read or not. */
export const isPhotoMarked = (fields: WarningFields): boolean =>
  ['vomit', 'stool'].includes((fields as { incidentType?: string }).incidentType ?? '') && 'flags' in fields;

/** Whether a card named a photo's or several days' is an eating card that lost its name (CUL-3675): the kind or sign
 *  that name needs is not there, and an eating card's fields are. The name's own words would print what is missing. */
export const isEatingMisnamed = (fields: WarningFields): boolean => {
  const f = fields as { incidentType?: string; symptomType?: unknown };
  // Each is read only of the name that needs it.
  const lost = fields.type === 'incident_red_flag' ? !['vomit', 'stool'].includes(f.incidentType ?? '') : fields.type === 'symptom_burden' && typeof f.symptomType !== 'string';
  return lost && mostlyEating(fields);
};

/** Whether those two marks are strays on an eating card (CUL-3675): no flag can be read, nothing else of a photo's
 *  is there, and what is there is an eating card's. A tier may be a photo's "now", so one settles it for the photo. */
function photoMarksAreStray(fields: WarningFields): boolean {
  const { flags } = fields as { flags?: unknown };
  return !(Array.isArray(flags) && flags.length > 0) && fields.tier == null && has(fields, PHOTO_FIELDS) === 2 && mostlyEating(fields);
}

/** The kind of warning a card's own fields say it is, or null. */
function kindOfFields(fields: WarningFields, known: boolean): string | null {
  // With no name to weigh against, a photo's kind and its flags settle it (CUL-3651): that card always asks for a
  // call, so one stray field of an eating card's cannot soften it. One stray field of a photo's settles nothing.
  if (!known && isPhotoMarked(fields)) return photoMarksAreStray(fields) ? 'intake_decline' : 'incident_red_flag';
  // A named card with its own sign or weight is one: a stray field on it is the damage, not the name.
  if (!known || !('symptomType' in fields || 'highBefore' in fields)) {
    if ('lastGoodMealIso' in fields || 'noGoodMeal24h' in fields || INTAKE_TRIGGERS.includes(fields.trigger)) return 'intake_decline';
    if ('incidentType' in fields || 'mostRecentFlaggedIso' in fields) return 'incident_red_flag';
  }
  // A burden card has the others' sign too, so it is told by its count and the one tier only it has.
  return known && fields.tier === 'today' && 'count' in fields ? 'symptom_burden' : null;
}

/**
 * What kind of warning a saved card is (CUL-3598). A name no warning has gives way to the fields. A real
 * one gives way only where the fields make it a louder call at `nowMs` than the name does, so the answer is
 * never a softer card: a cat's eating card under another's name keeps its 24 hours, and a photo flag or a
 * burden card that calls keeps its name. Words that say "now" keep any name: an eating card's "today" is
 * written over them.
 */
export function savedKind(named: string, fields: WarningFields, text: unknown, nowMs: number): string {
  const known = warningKind({ ...fields, type: named }) !== UNKNOWN_KIND;
  const kind = kindOfFields(fields, known);
  if (kind === null || (kind === 'intake_decline' && typeof text === 'string' && text.toLowerCase().includes(CALL_WORDS[0]))) return named;
  return !known || callOf(kind, fields, nowMs) > callOf(named, fields, nowMs) ? kind : named;
}

/** The call a card of this type makes at `nowMs`: 2 for now, 1 for today, 0 for none. */
function callOf(type: string, fields: WarningFields, nowMs: number): number {
  if (type === 'incident_red_flag' && fields.tier === 'call_now') return 2;
  return (type === 'symptom_burden' && fields.tier !== 'soon') || urgencyOf({ ...fields, type }, false, nowMs) === WARNING_URGENCY.call ? 1 : 0;
}

/** An eating card that must keep a call its own fields do not make (CUL-3675): with its trigger taken as unread it
 *  asks for today, as one that lost it does. A call that needs the clock is not enough: a kept sentence has none. */
const stillCalling = <T extends object>(fields: T, nowMs: number): T =>
  callOf('intake_decline', { ...fields, lastGoodMealIso: new Date(nowMs).toISOString() }, nowMs) > 0 ? fields : { ...fields, trigger: undefined };

/** `savedKind`, with the fields to read it by. An eating card with a photo's marks on it asked for a call as the
 *  photo, so it still does as itself. */
export function savedReading<T extends object>(named: string, fields: T, text: unknown, nowMs: number): KeptReading<T> {
  const type = savedKind(named, fields, text, nowMs);
  return { type, fields: type === 'intake_decline' && type !== named && isPhotoMarked(fields) ? stillCalling(fields, nowMs) : fields };
}

/** A saved warning as one that is kept, on a screen or on a later row. */
export interface KeptReading<T> {
  type: string;
  fields: T;
}

/**
 * The readings of a warning that will be kept past `nowMs`, the one to use first. A cat's hours can run out
 * while it is held, so under another's name hours that have not are taken as unread, and the card asks at its
 * loudest at once. The other is for a reader that cannot say the first (`readPriorSafetyEntries`).
 */
export function keptReadings<T extends object>(named: string, fields: T, text: unknown, nowMs: number): KeptReading<T>[] {
  const known = warningKind({ ...fields, type: named }) !== UNKNOWN_KIND;
  const own = kindOfFields(fields, known);
  const asNamed = { type: named, fields };
  if (own === null || own === named) return [asNamed];
  // Home draws no row for a name it does not know, whatever its words say.
  if (!known) return [{ type: own, fields: own === 'intake_decline' && isPhotoMarked(fields) ? stillCalling(fields, nowMs) : fields }, asNamed];
  const unread = 'lastGoodMealIso' in fields ? { ...fields, lastGoodMealIso: undefined } : fields;
  const now = savedKind(named, fields, text, nowMs);
  // Where the name it cannot be said by makes a call, so does the card that stands in for it (CUL-3675).
  const eating = callOf(named, fields, nowMs) > 0 ? stillCalling(unread, nowMs) : unread;
  const asOwn = { type: own, fields: now === own || own !== 'intake_decline' ? fields : eating };
  return (now === own ? now : savedKind(named, unread, text, nowMs)) === own ? [asOwn, asNamed] : [asNamed, asOwn];
}
