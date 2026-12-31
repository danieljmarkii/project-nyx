// What a saved warning asks for at the moment it is SHOWN (CUL-3505; the rule is CUL-2680's and
// CUL-3491's, moved here from `lib/signalCopy.ts`; a field that cannot be read is now tolerated).
//
// The engine writes a card's sentence and place when it runs. A cat's 24 hours without a meal rated
// Most or All can run out hours later, while that card stands, so every surface that quotes one
// reads the clock again: Home, the Signal screen, Record and the banner across pets through
// `lib/signalCopy.ts`, and Ask (`supabase/functions/ask/answer.ts`) straight from here.
//
// A SMALL FILE ON PURPOSE. Ask runs under Deno, which cannot load `signalCopy.ts`, and whatever Ask
// imports redeploys it. So this imports only the ask words, by a `.ts` path, and nothing that only
// the phone needs belongs here. The server's own mirror for the moment of the run is detection.ts
// `intakeMeetsCatFloor` / `safetyCallsToday`; `warningUrgency.test.ts` holds the two together.
import { FLOOR_ASK } from './incidentAskWords.ts';

/** A saved finding's fields as this file reads them. `ai_signals` is a cache its owner can write, so
 *  no field is trusted to be there or to be what the engine wrote. A `SignalFinding` is one. */
export interface WarningFields {
  type?: unknown;
  trigger?: unknown;
  species?: unknown;
  tier?: unknown;
  daysBelowBaseline?: unknown;
  refusedFoodLabel?: unknown;
  allRefused?: unknown;
  lastGoodMealIso?: unknown;
  noGoodMeal24h?: unknown;
}

/**
 * CUL-2424 (PM ruling (a) + option 1, 2026-11-05): a consecutive-low card whose recent rated meals
 * were all refused. The engine sets the fact (`allRefused`); no surface infers it from a score.
 * Such a card is worded as refusal on every surface, never "eating less".
 */
export function intakeAllRefused(finding: WarningFields): boolean {
  return finding.type === 'intake_decline' && finding.trigger === 'consecutive_low' && finding.allRefused === true;
}

/**
 * CUL-2593 (PM ruling option (1), 2026-11-06): an all-refused card asks for a call today unless the
 * pet is a dog (a cat's liver window is about 48 hours). A cat, `'other'` or a missing species asks
 * the louder one. The mirror of generate-signal detection.ts `allRefusedCallsToday`; keep the two in sync.
 */
export function intakeAllRefusedCallsToday(finding: WarningFields): boolean {
  return intakeAllRefused(finding) && finding.type === 'intake_decline' && finding.species !== 'dog';
}

/** D3's window (clinical-guardrails line 85): no meal rated Most or All in this many hours.
 *  The mirror of detection.ts `NO_GOOD_MEAL_HOURS`. */
export const NO_GOOD_MEAL_HOURS = 24;

/** Why a partial intake card takes the floor. The mirror of phrasing.ts `NO_GOOD_MEAL_CLAUSE`. */
export const NO_GOOD_MEAL_CLAUSE = "hasn't eaten most of any meal you rated in the last 24 hours";

/**
 * True when a saved meal is dated past the clock, which is read as no time at all (CUL-3617): the engine
 * never saves one, and counted from it a cat's 24 hours would not run out for as long as it stood. A
 * phone whose clock is slow sees a real meal this way, so five minutes are allowed; past them the
 * warning asks for the call until the clock gets there. Ask's own copy is `isFutureMeal`
 * (`supabase/functions/ask/answer.ts`), with the same five minutes; `warningClock.test.ts` holds them together.
 */
const MEAL_SKEW_MS = 5 * 60_000;
const mealIsAhead = (mealMs: number, nowMs: number): boolean => mealMs > nowMs + MEAL_SKEW_MS;

/**
 * Whether anyone checked the 24 hours the clause above speaks of (CUL-3599): the engine at its run, or
 * the clock from a last good meal that can be read and that it has reached. A null beside the engine's
 * own yes or no is its answer too: no meal eaten well on the record. Otherwise the floor stands and its
 * reason goes unsaid.
 */
export function noGoodMealChecked(finding: WarningFields, nowMs: number = Date.now()): boolean {
  const { lastGoodMealIso: anchor, noGoodMeal24h: ran } = finding;
  if (ran === true || (anchor === null && ran === false)) return true;
  // The shape too: Node reads a date out of "meal 1".
  if (typeof anchor !== 'string' || !/^\d{4}-\d{2}-\d{2}T/.test(anchor)) return false;
  const t = Date.parse(anchor);
  return Number.isFinite(t) && !mealIsAhead(t, nowMs);
}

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
export function intakeSentenceAt(finding: WarningFields, petName: string | null | undefined, serverText: string, nowMs?: number): string {
  if (finding.type !== 'intake_decline' || !intakeMeetsCatFloor(finding, nowMs)) return serverText;
  // Every use opens a sentence, so a pet with no name on file is "Your pet" (pass 2, B4).
  const name = petName?.trim() || 'Your pet';
  // The all-refused card and the sustained-refusal floor are floored by their own trigger, which
  // the server's template already words; only a card raised by the clock is re-phrased here.
  if (intakeAllRefusedCallsToday(finding) || finding.trigger === 'sustained_refusal') return serverText;
  if (serverText.toLowerCase().includes(FLOOR_ASK.inline)) return serverText;
  const checked = noGoodMealChecked(finding, nowMs);
  const why = checked ? `, and ${NO_GOOD_MEAL_CLAUSE}` : '';
  if (finding.trigger === 'refused_normal_food') {
    const label = finding.refusedFoodLabel;
    const food = typeof label === 'string' && label.trim() !== '' ? label : 'a food they usually finish';
    return `${name} just turned down ${food}, which ${name} normally eats${why} — ${FLOOR_ASK.inline}.`;
  }
  const days = finding.daysBelowBaseline;
  if (finding.trigger === 'consecutive_low' && !intakeAllRefused(finding) && typeof days === 'number' && Number.isFinite(days)) {
    const span = days <= 1 ? 'today' : `for ${days} days`;
    return `${name} has eaten less than usual ${span}${why} — ${FLOOR_ASK.inline}.`;
  }
  // Any other shape (the refused-then-vomited sentence, a model sentence, a trigger this build
  // does not know, a count that cannot be read): the server's words stand, and the floor follows
  // them, as phrasing.ts does for the refused-then-vomited card.
  const said = serverText.trim();
  if (checked) return `${said} ${name} ${NO_GOOD_MEAL_CLAUSE}, so ${FLOOR_ASK.inline}.`.trim();
  return said ? `${said} Eating less can be an early sign something's off, so ${FLOOR_ASK.inline}.` : `${name} had something stand out in the meals you logged — ${FLOOR_ASK.inline}.`;
}

/**
 * CUL-2680 (D3, clinical-guardrails line 85: the predicate wins over the card type): whether an
 * intake card meets the floor, for any species but a dog. An all-refused card does; so does a
 * card whose pet has had no meal rated Most or All for 24 hours, by the engine's fact OR by the
 * clock since its last good meal (`lastGoodMealIso`), so a cat crossing the 24 hours after the
 * run firms up without waiting for one. The mirror of detection.ts `intakeMeetsCatFloor`, plus
 * the clock.
 *
 * Fails toward the floor: a last good meal the clock has not reached counts as met (`mealIsAhead`), and
 * so does a cache written before `lastGoodMealIso`, until the engine runs again. Its `lastFullMealIso`
 * is no stand-in: it counts a free-fed bowl rated All, which D3 does not (adversarial pass 1, F5). `liveCheck` is a caller's own meal check (the strip's
 * `catNoGoodMeal24h`); it can only add the floor.
 */
export function intakeMeetsCatFloor(finding: WarningFields, nowMs: number = Date.now(), liveCheck?: boolean): boolean {
  if (finding.type !== 'intake_decline' || finding.species === 'dog') return false;
  if (intakeAllRefusedCallsToday(finding) || finding.noGoodMeal24h === true || liveCheck === true) return true;
  const anchor = finding.lastGoodMealIso;
  if (anchor === undefined || anchor === null) return true;
  const t = typeof anchor === 'string' ? Date.parse(anchor) : NaN;
  return !Number.isFinite(t) || !Number.isFinite(nowMs) || mealIsAhead(t, nowMs) || nowMs - t >= NO_GOOD_MEAL_HOURS * 3_600_000;
}

/**
 * True when a card calls ONLY because its last good meal is ahead of the clock. That call ends when the
 * clock gets there, so it never outranks one that stands on a meal somebody read (`safetyAskLevel`), and
 * when it began cannot be said (`lib/vetContactLine.ts`).
 */
export function callsOnMealAhead(finding: WarningFields, nowMs: number = Date.now()): boolean {
  if (finding.type !== 'intake_decline') return false;
  const anchor = finding.lastGoodMealIso;
  if (typeof anchor !== 'string' || !Number.isFinite(nowMs) || !mealIsAhead(Date.parse(anchor), nowMs)) return false;
  return intakeMeetsCatFloor(finding, nowMs) && !intakeMeetsCatFloor({ ...finding, lastGoodMealIso: new Date(nowMs).toISOString() }, nowMs);
}

/** How soon a safety card's own ask is, most urgent first (PM ruling A, CUL-3473 and CUL-3491). */
export const WARNING_URGENCY = { call: 0, asks: 1, vetKnows: 2 } as const;

/** Whether the card's ask says to call now or today, in either register ("Call your vet today",
 *  "worth a call to your vet today"). `signalHomeAsk` is where the words are;
 *  `warningUrgency.test.ts` holds the two together. */
function asksForCallToday(finding: WarningFields, nowMs: number | undefined): boolean {
  switch (finding.type) {
    case 'incident_red_flag':
      return true;
    case 'intake_decline':
      return (
        intakeMeetsCatFloor(finding, nowMs) ||
        // A sustained refusal calls for every species, and a trigger this build does not know asks
        // at the floor (CUL-2405, CUL-2667).
        !(['consecutive_low', 'refused_normal_food', 'refused_then_vomited'] as string[]).includes(finding.trigger as string)
      );
    case 'symptom_burden':
      return finding.tier === 'today';
    default:
      return false;
  }
}

/** The class of a card's ask at `nowMs`. `vetKnows` is the caller's own reading of the care state. */
export function urgencyOf(finding: WarningFields, vetKnows: boolean, nowMs?: number): number {
  if (vetKnows) return WARNING_URGENCY.vetKnows;
  return asksForCallToday(finding, nowMs) ? WARNING_URGENCY.call : WARNING_URGENCY.asks;
}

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
// The gate itself is `isBannerSafetyFinding` (`lib/signalCopy.ts`); this is its order.
export const BANNER_SAFETY_PRIORITY: Record<
  'incident_red_flag' | 'intake_decline' | 'symptom_burden' | 'symptom_chronicity' | 'symptom_worsening',
  number
> = {
  incident_red_flag: 0,
  intake_decline: 1,
  symptom_burden: 2,
  symptom_chronicity: 3,
  symptom_worsening: 4,
};

/** `warningKind` of a type this build does not know. */
export const UNKNOWN_KIND = 9;

/** A safety card's KIND, lowest first, with no ask in it: the engine's `safetyRankOf` order. */
export function warningKind(f: WarningFields): number {
  if (f.type === 'intake_decline' && f.trigger === 'refused_then_vomited') return 2.5;
  if (f.type === 'weight_loss') return 2.4;
  const kind: unknown = (BANNER_SAFETY_PRIORITY as Readonly<Record<string, unknown>>)[f.type as string];
  // A type named like an object's own machinery ("constructor") finds a function, never a rank.
  return typeof kind === 'number' ? kind : UNKNOWN_KIND;
}

/** The order of one pet's warnings: the most urgent ask, then the kind. 0 when they tie, which the
 *  caller breaks by the saved order. Why the kind is compared: `compareWarnings`. */
export function compareAsks<F extends WarningFields>(a: F, b: F, urgency: (f: F) => number): number {
  return urgency(a) - urgency(b) || warningKind(a) - warningKind(b);
}
