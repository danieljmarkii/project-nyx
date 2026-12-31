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
// to an insight makes older builds say they could not read everything: check the installed builds first.
import { DEFERENTIAL_ASK, FLOOR_ASK } from './incidentAskWords.ts';
import { TIER_WORDS } from './incidentTierWords.ts';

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

/** The tiers of a warning. An insight's are 'early' and 'established'. */
const CALL_TIERS: readonly unknown[] = ['call_now', 'call_today', 'today'];
const WARNING_TIERS: readonly unknown[] = ['soft', 'standard', 'firm', 'soon'];

/** The words of a call to a vet, which no insight makes. */
const CALL_WORDS: readonly string[] = [TIER_WORDS.call_now.label, FLOOR_ASK.inline, DEFERENTIAL_ASK.inline].map((w) => w.toLowerCase());

/** The stand-down marker's own words (`templateStoodDown`), never a warning's. */
const MARKER_WORDS_RE = /\bcard has stood down\b|\ball-clear\b/i;

/** The insights whose own sentence never speaks of the owner's vet, so one that does was a warning's. The
 *  others may speak of one ("worth mentioning to your vet"), so under their names such words do not tell it.
 *  Held to the engine's templates by savedInsight.test.ts. A weigh-in "at the vet" and a pet named Vet are neither. */
export const VETLESS_INSIGHTS: ReadonlySet<string> = new Set(['reflection', 'weight_recheck', 'gap_shortening']);
const VET_WORDS_RE = /\byour vet\b|\bvet visit\b/i;

/** Whether an entry under an insight's name is one, or a warning that lost its name. */
export function isInsight(type: string, finding: object, text: unknown): boolean {
  if (!INSIGHT_TYPES.has(type) || Object.keys(finding).some((k) => WARNING_ONLY_FIELDS.has(k))) return false;
  const { tier } = finding as { tier?: unknown };
  const saved = typeof text === 'string' ? text : '';
  if (CALL_TIERS.includes(tier) || CALL_WORDS.some((w) => saved.toLowerCase().includes(w))) return false;
  // The marker carries a warning's tier, so its words are what tell it from one.
  if (type === 'stood_down') return MARKER_WORDS_RE.test(saved);
  return !WARNING_TIERS.includes(tier) && !(VETLESS_INSIGHTS.has(type) && VET_WORDS_RE.test(saved));
}
