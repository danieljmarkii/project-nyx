// AI Signal — phrasing, curation & guardrail logic (B-045, Step 2).
//
// The PURE half of the generate-signal Edge Function, kept free of remote/Deno
// imports (mirroring detection.ts) so it is unit-testable offline. It owns
// everything that turns a ranked set of already-true findings into the cached,
// owner-facing card set EXCEPT the live Claude call and DB I/O (those live in
// index.ts):
//   - templated sentences — the deterministic fallback AND the validation floor
//   - validatePhrasing — defense-in-depth against model drift (clinical-
//     guardrails Pattern 8): the model may not reassure on a safety finding,
//     soften a decline into "picky", or make a causal claim on a correlation
//   - curateFindings — the §3.2 visible-card cap, with safety NEVER dropped
//   - the phrasing prompt + payload (no raw event log ever reaches the model)
//
// Voice rules per the nyx-voice skill; clinical no-reassure asymmetry per the
// clinical-guardrails skill + §9 of the requirements doc.

import type {
  Finding,
  CorrelationFinding,
  IntakeDeclineFinding,
  RefusedThenVomitedFacts,
  SustainedRefusalFacts,
  ReflectionFinding,
  SymptomWorseningFinding,
  SymptomBurdenFinding,
  WeightLossFinding,
  WeightRecheckFinding,
  SymptomChronicityFinding,
  PostprandialTimingFinding,
  EmptyStomachTimingFinding,
  TimingStoryFinding,
  TrialResponseFinding,
  GapShorteningFinding,
  TimeOfDayClusteringFinding,
  IncidentRedFlagFinding,
  IncidentFlagKind,
  IncidentCategory,
  RankedFinding,
  SymptomType,
} from './detection.ts'
import { allRefusedCallsToday, floorAllRefused, floorRefusedLast, intakeMeetsCatFloor } from './detection.ts'
import { careClaimReason } from '../../../lib/careClaimScreens.ts'
import { kgToLbsNum } from '../../../lib/weightUnits.ts'
import { TIER_WORDS } from '../../../lib/incidentTierWords.ts'
import { DEFERENTIAL_ASK, FLOOR_ASK } from '../../../lib/incidentAskWords.ts'

// §3.2 visible-card cap: governs the LOW/MEDIUM-priority insight set only.
// Safety/concern findings are exempt — never withheld to honor the cap.
export const VISIBLE_CARD_CAP = 4

// ── Cached shape (matches migration 015 ai_signals.findings) ──────────────────
export interface CachedFinding {
  rank: number
  text: string
  finding: Finding
}

// ── Voice: plain-language symptom labels (nyx-voice Pattern 5) ────────────────
// The owner reads "loose stool", never the stored enum "diarrhea".
export const SYMPTOM_LABEL: Record<SymptomType, string> = {
  vomit: 'vomiting',
  diarrhea: 'loose stool',
  itch: 'itching',
  scratch: 'scratching',
  skin_reaction: 'skin irritation',
  // W1 (CUL-676 3b-s1): compile-forced by the widened SYMPTOM_TYPE_UNIVERSE; matches the
  // client mirror (lib/signalCopy.ts). Unreachable until a lane cell carries the type —
  // no lane does in session 1 — but a label existing BEFORE a finding can is the point.
  cough: 'coughing',
  sneeze: 'sneezing',
}

function numWord(n: number): string {
  return ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven'][n] ?? String(n)
}

// ── Templated sentences (deterministic fallback AND validation floor) ─────────
// Guardrail-compliant by construction: associational-only for correlations,
// never-reassure / never-"picky" for the safety flag, no exclamation marks.
// These are what ship when the LLM is down or its sentence fails validation.

export function templateCorrelation(f: CorrelationFinding, petName: string): string {
  const symptom = SYMPTOM_LABEL[f.symptomType]
  const window = Math.round(f.correlationWindowHours)
  if (f.jointCandidate) {
    // JOINT CANDIDATE (B-351 slice 6, D5). These proteins are always fed together in
    // this pet's logs, so the matched set cannot tell them apart — and the sentence must
    // not pretend otherwise. Two rules govern this copy:
    //   • Name EVERY member, never a representative. Naming one would credit it falsely
    //     AND exonerate the other by omission, on the wedge's own surface.
    //   • End on the ACTION, not the ambiguity (D5: "action-led, never ambiguity-led").
    //     "We can't separate them" is a dead end for an owner; "feed one without the
    //     other" is the one thing that actually resolves it — and it resolves it in the
    //     engine too, since a single window where they differ splits the cluster.
    // Deliberately NOT causal ("tended to follow", never "trigger"/"reaction") and
    // deliberately never reassuring about the un-named member — there is no un-named
    // member.
    const lead =
      f.tier === 'established'
        ? `${petName}'s ${symptom} has tended to follow meals with ${f.protein}, across ${f.matchedPairs} matched days of logs`
        : `${petName}'s ${symptom} has tended to follow meals with ${f.protein} within about ${window} hours`
    // The ACTION is chosen by the engine, never here (f.jointGuidance). On an active diet
    // trial the app must not tell the owner to vary a vet-directed elimination diet — it
    // routes them to the person who can actually change it. `ask_vet` is also the honest
    // default for an unset/unknown guidance, so a finding cached before this field existed
    // degrades to the safe branch rather than the trial-breaking one.
    if (f.jointGuidance === 'feed_apart') {
      // Deliberately "start to separate them", not "tell them apart": separation only
      // registers on a day the matcher selects as a case or control window, so the owner
      // may feed them apart once and see nothing change. Promising a result we cannot
      // guarantee on the next regeneration would be a promise the engine can silently break.
      return `${lead} — they're always fed together, so feeding one without the other is what would start to separate them.`
    }
    return `${lead} — they're always fed together, so which one it is isn't clear yet. Worth raising with your vet before changing anything.`
  }
  if (f.tier === 'established') {
    return `${petName}'s ${symptom} has tended to follow meals with ${f.protein}, across ${f.matchedPairs} matched days of logs.`
  }
  return `${petName}'s ${symptom} has tended to follow meals with ${f.protein} within about ${window} hours — an early pattern worth keeping an eye on as you keep logging.`
}

// I5 (Engines v3 PR-30s, CUL-1725; ruling sheet §2.7, nyx-voice): refused, then vomited within
// minutes. Mirrored on the client (`refusedThenVomitedLine`, lib/signalCopy.ts); keep the two in
// sync. "Within N minutes of turning down a meal" is SEQUENCE, never cause (CAUSAL_RE), never
// "nausea" (a mechanism the record cannot see), never "picky" (intake is not preference). Counts
// and a date, so the owner can check it; the vet tail is the ask, the same words as I4's. When the
// count equals the day count the times are implied by the days ("on 2 days"), so only a second
// vomit on one day adds "3 times,".
export function refusedThenVomitedSentence(r: RefusedThenVomitedFacts, petName: string): string {
  const times = r.episodeCount === r.dayCount ? '' : `${r.episodeCount} times, `
  return `${petName} vomited within ${r.windowMinutes} minutes of turning down a meal ${times}on ${r.dayCount} days since ${onsetDay(r.firstLocalDay)}. That's worth mentioning to your vet.`
}

/**
 * The sustained-refusal floor's sentence. It says what the owner rated, as counts over a named
 * window, and asks for the call: for a cat, 24 hours since her last meal eaten well (CUL-2394);
 * for a dog, three days. Not a "keep an eye on it" card. Never "less than usual" (the floor
 * compares with no usual), never "picky". Mirrored on the
 * client (`sustainedRefusalSentence`, lib/signalCopy.ts); keep the two in sync.
 *
 * CUL-2668 (CUL-2654 D3, D4): for every species but a dog the card meets the cat floor (no meal
 * rated Most or All in 24 h, the cat rule's own clock), so it ends on the floor's words; a
 * species the caller does not hand is the floor too. A dog's keeps the deferential call today.
 */
export function sustainedRefusalSentence(r: SustainedRefusalFacts, petName: string, species?: string | null): string {
  // The window is named in HOURS: 72 hours can touch four of the owner's days (adversarial pass 1,
  // B6). "Watched and rated": a free-fed bowl is not counted (B7). "Hasn't eaten well": since
  // CUL-2404 (a) an "ate some" no longer clears the floor, so "picked at or refused every meal"
  // could be false; the counts say which. A window anchored to an earlier day's last rating names it.
  const facts = floorAllRefused(r)
    ? `${petName} refused every meal you watched and rated in ${sustainedRefusalSpan(r)}: ${mealsOnDays(r)}`
    : floorRefusedLast(r) > 0
      ? `${petName} refused the last ${floorRefusedLast(r)} meals you watched and rated, and hasn't eaten well at any in ${sustainedRefusalSpan(r)}: ${sustainedRefusalCounts(r)}`
      : `${petName} hasn't eaten well at any meal you watched and rated in ${sustainedRefusalSpan(r)}: ${sustainedRefusalCounts(r)}`
  return species === 'dog' ? `${facts}. That's ${DEFERENTIAL_ASK.inline}.` : `${facts} — ${FLOOR_ASK.inline}.`
}

/** "the last 72 hours", or "the 72 hours to July 30" when the window ends at an earlier day's rating. */
function sustainedRefusalSpan(r: SustainedRefusalFacts): string {
  const hours = `${r.windowHours} hour${r.windowHours === 1 ? '' : 's'}`
  return r.anchoredToLastRating ? `the ${hours} to ${onsetDay(r.endLocalDay)}` : `the last ${hours}`
}

/** "6 meals on 3 days (4 refused, 2 picked at)": every non-zero part, in the scale's order. */
function sustainedRefusalCounts(r: SustainedRefusalFacts): string {
  const parts = [
    r.refused > 0 ? `${r.refused} refused` : null,
    r.picked > 0 ? `${r.picked} picked at` : null,
    r.some > 0 ? `${r.some} ate some` : null,
  ].filter((p): p is string => p !== null)
  return `${mealsOnDays(r)} (${parts.join(', ')})`
}

function mealsOnDays(r: SustainedRefusalFacts): string {
  return `${r.meals} meal${r.meals === 1 ? '' : 's'} on ${r.days} day${r.days === 1 ? '' : 's'}`
}

// CUL-2593: the predicate lives with the ranker that also reads it (detection.ts); re-exported here.
export { allRefusedCallsToday, intakeMeetsCatFloor }

/**
 * CUL-2680: why a partial decline takes the floor, said as the record says it (an owner's
 * ratings, a named window), before the floor's words. Mirrored on the client
 * (`NO_GOOD_MEAL_CLAUSE`, lib/signalCopy.ts); keep the two in sync.
 */
export const NO_GOOD_MEAL_CLAUSE = "hasn't eaten most of any meal you rated in the last 24 hours"

/** The vet clause of an all-refused card: the floor's call today (every species but a dog, which
 *  meets the cat floor, CUL-2668 / CUL-2654 D3, D4), or (a dog) the conditional word. */
function allRefusedAsk(f: IntakeDeclineFinding): string {
  return intakeMeetsCatFloor(f)
    ? FLOOR_ASK.inline
    : 'worth keeping an eye on, and a word with your vet if it carries on'
}

export function templateIntakeDecline(f: IntakeDeclineFinding, petName: string): string {
  // Safety finding: calm, clear, points toward keeping an eye on it + the vet.
  // Never reassures, never frames reduced eating as fussiness.
  // CUL-2680: a partial card for a pet (not a dog) with no meal eaten well in 24 h is the floor.
  const floor = intakeMeetsCatFloor(f)
  if (f.trigger === 'refused_then_vomited' && f.refusedThenVomited) {
    const sentence = refusedThenVomitedSentence(f.refusedThenVomited, petName)
    return floor ? `${sentence} ${petName} ${NO_GOOD_MEAL_CLAUSE}, so ${FLOOR_ASK.inline}.` : sentence
  }
  if (f.trigger === 'sustained_refusal' && f.sustainedRefusal) {
    return sustainedRefusalSentence(f.sustainedRefusal, petName, f.species)
  }
  if (f.trigger === 'refused_normal_food') {
    const food = f.refusedFoodLabel ?? 'a food they usually finish'
    if (floor) return `${petName} just turned down ${food}, which ${petName} normally eats, and ${NO_GOOD_MEAL_CLAUSE} — ${FLOOR_ASK.inline}.`
    return `${petName} just turned down ${food}, which ${petName} normally eats — worth keeping an eye on, and a word with your vet if it carries on.`
  }
  const span = f.daysBelowBaseline <= 1 ? 'today' : `the last ${numWord(f.daysBelowBaseline)} days`
  if (f.allRefused === true) {
    // CUL-2424 (PM ruling (a) + option 1, 2026-11-05): a day of nothing but refusals is a refusal,
    // never "eating less". "You rated" scopes it to the record; it never claims an unrated meal.
    // Mirrored on the client (`evidenceText` and `bannerRest`, lib/signalCopy.ts); keep them in sync.
    const when = f.daysBelowBaseline <= 1 ? 'today' : `over ${span}`
    return `${petName} refused every meal you rated ${when} — ${allRefusedAsk(f)}.`
  }
  if (floor) return `${petName} has eaten less than usual ${span}, and ${NO_GOOD_MEAL_CLAUSE} — ${FLOOR_ASK.inline}.`
  return `${petName} has eaten less than usual ${span} — worth keeping an eye on, and a word with your vet if it carries on.`
}

export function templateReflection(f: ReflectionFinding, petName: string): string {
  // Descriptive count only (B-051 / §7.1 rung ②). Never causal, never reassuring,
  // never an absence-of-symptom all-clear. Plain symptom word, specific numbers.
  const symptom = SYMPTOM_LABEL[f.symptomType]
  const noun = f.currentCount === 1 ? 'episode' : 'episodes'
  if (f.direction === 'improving') {
    // SR-4 falling-comparison density gate (B-721 §3.3). A FALLING reflection states its
    // week-over-week comparison ONLY when this week was logged with density comparable to
    // last week. When density FELL (`density.comparable === false`), the "down from N last
    // week" clause is WITHHELD — a quieter-looking week may just be a less-logged one, and
    // minting a reassuring fall out of that is exactly the false reassurance §3.3 forbids
    // (fail-toward-escalation: withhold, never soften). The client (SR-5) says why in the
    // expanded state. The gate fires ONLY on an explicit `comparable === false`, so an
    // ABSENT `density` (an old cached finding, or a null compute) renders the comparison
    // exactly as before SR-4 — the gate can only ever REMOVE a comparison, never add one,
    // which is why it is safe flag-on AND flag-off (§7). Only the FALLING arm is gated: a
    // flat "about the same" is not a reassuring claim of improvement (§3.2 — falling only).
    if (f.density?.comparable === false) {
      return `We've logged ${f.currentCount} ${noun} of ${symptom} for ${petName} this week.`
    }
    return `We've logged ${f.currentCount} ${noun} of ${symptom} for ${petName} this week, down from ${f.priorCount} last week.`
  }
  return `We've logged ${f.currentCount} ${noun} of ${symptom} for ${petName} this week — about the same as last week.`
}

// Engines v3 PR-14d (CUL-1410) — the burden card. A count and a run of days, routed to the vet
// at the tier the engine resolved; never a cause, a mechanism or a severity word, never reassures.
// Vomit only, so the verb is the plain one an owner would use ("vomited"), not the label.
// 'today' names the run that earned it; 'soon' names the count when that arm holds, otherwise the
// run, placed in the week (it ended at least two days ago, so "in a row" alone would read as now).
export function templateBurden(f: SymptomBurdenFinding, petName: string): string {
  const floor = f.countIsFloor ? 'at least ' : ''
  const times = `${floor}${f.count} ${f.count === 1 ? 'time' : 'times'}`
  const days = `${floor}${f.runDays} ${f.runDays === 1 ? 'day' : 'days'} in a row`
  if (f.tier === 'today') {
    // The run is stated only when it IS the persistence arm. A 'today' tier HELD from the previous
    // Signal over an incomplete read (pipeline.ts holdPriorTier) can sit on a finding whose run no
    // longer qualifies; stating it then printed "at least 1 days in a row — call today" (the
    // adversarial pass). The count carries the held ask instead, and is true of any subset.
    if (!f.persistenceArm) return `${petName} has vomited ${times} this week — worth a call to your vet today.`
    const countClause = f.countArm ? `${times} this week, ` : ''
    return `${petName} has vomited ${countClause}on ${days} — worth a call to your vet today.`
  }
  if (f.countArm) {
    return `${petName} has vomited ${times} in the last ${f.windowDays} days — worth booking a vet visit soon.`
  }
  return `${petName} vomited on ${days} this week — worth booking a vet visit soon.`
}

// Engines v3 PR-19 (EN-8, CUL-1413) — the weight row (docs/nyx-weight-lane-requirements.md §6.1).
// Two readings and their dates, each with where it was taken, in pounds to 0.1 lb (the owner's own
// unit and precision); never a percentage and never a difference (WG-4), never a cause, never
// "stable" or any verdict (WG-7). A high end that is one reading says so (ruling sheet W1's fix).
// The ask is the tier's: soft "worth raising with your vet", firm "worth booking a vet visit". A
// running plan is named, because a planned loss only fires when it goes faster or further than
// the plan (W6). Template only: validatePhrasing refuses every model sentence for this type.
const WEIGHT_SOURCE_WORDS: Record<WeightLossFinding['low']['source'], string> = {
  clinic: 'at the vet',
  home_scale: 'on a home scale',
}

// The reading's LOCAL day with its year: the window is twelve months, so a date without a year
// is ambiguous (C-19), and every date on the card carries one. Pounds always to one decimal.
function weightDay(isoDay: string): string {
  const [y, m, d] = isoDay.split('-').map(Number)
  if (!y || !m || !d) return 'a recent day'
  return `${MONTH_NAMES[m - 1]} ${d}, ${y}`
}

function weightReadingPhrase(p: WeightLossFinding['low'], isoDay: string, single: boolean, enteredDay: string | undefined): string {
  const one = single ? ', a single reading' : ''
  const typed = enteredDay ? `, typed in on ${weightDay(enteredDay)}` : ''
  return `${kgToLbsNum(p.kg).toFixed(1)} lb on ${weightDay(isoDay)} ${WEIGHT_SOURCE_WORDS[p.source]}${one}${typed}`
}

export function templateWeightLoss(f: WeightLossFinding, petName: string): string {
  // The sentence's two readings (spec §5.2), never the decision's levels: the last weigh-in that
  // read low, by its date, and the highest before it. A newer one can exist, so never "the latest".
  // Either end that rests on one reading says so (§5.2), and one typed in long after its date
  // says when (CUL-1414).
  const latest = weightReadingPhrase(f.latest, f.latestDay, !f.latest.confirmed, f.latestEnteredDay)
  const high = weightReadingPhrase(f.highBefore, f.highBeforeDay, !f.highBefore.confirmed, f.highBeforeEnteredDay)
  const ask = f.tier === 'firm' ? 'worth booking a vet visit' : 'worth raising with your vet'
  const plan = f.planned ? ', faster or further than the weight plan allows' : ''
  return `${petName} weighed ${latest}, down from ${high}${plan} — ${ask}.`
}

/**
 * CUL-3463 (W5's words, docs/clinical-ruling-sheet-2026-10-b.md Q4): the plain request for a second
 * weigh-in. No vet ask, no percentage, no verdict. "One reading so far" only where it is true.
 */
export function templateWeightRecheck(f: WeightRecheckFinding, petName: string): string {
  const latest = weightReadingPhrase(f.latest, f.latestDay, false, f.latestEnteredDay)
  const high = weightReadingPhrase(f.highBefore, f.highBeforeDay, !f.highBefore.confirmed, f.highBeforeEnteredDay)
  // Two weights that print the same would deny the drop (a small kitten), as on Home's row.
  if (kgToLbsNum(f.latest.kg).toFixed(1) === kgToLbsNum(f.highBefore.kg).toFixed(1)) {
    return `${petName} weighed less on ${weightDay(f.latestDay)} than on ${weightDay(f.highBeforeDay)}. Weigh again this week to check.`
  }
  const lead = f.loneLow ? 'One reading so far. Weigh' : 'Weigh'
  return `${petName} weighed ${latest}, down from ${high}. ${lead} again this week to check.`
}

export function templateWorsening(f: SymptomWorseningFinding, petName: string): string {
  // Detector ④ — descriptive frequency, routed to concern. Never causal, never a
  // severity verdict ("worse"), never reassures. Urgency rides the resolved tier
  // (density-anchored, decided in the engine). Calm register mirrors intake-decline.
  const symptom = SYMPTOM_LABEL[f.symptomType]
  const episodeNoun = f.currentCount === 1 ? 'episode' : 'episodes'

  // CUL-989 — over an incomplete read every count is a floor. The card still escalates (the
  // ruling), but the week-over-week clause goes: last week's count is a floor too, so "up from
  // N" could name a rise the full record does not have. What stays is true of any subset.
  if (f.countIsFloor) {
    const ask =
      f.tier === 'firm'
        ? 'worth booking a vet visit soon'
        : f.tier === 'soft'
          ? 'worth keeping an eye on, and a word with your vet if it carries on'
          : 'worth a word with your vet'
    if (f.tier === 'standard') {
      return `${petName} has had at least ${f.currentCount} ${episodeNoun} of ${symptom} this week — ${ask}.`
    }
    return `${petName} has had ${symptom} on at least ${f.currentDays} of the last ${f.windowDays} days — ${ask}.`
  }

  if (f.tier === 'firm') {
    // Dense current week — symptoms on most days. Phrase the rise on the axis that
    // ACTUALLY rose (the trigger): for more_days the episode count is flat-or-FALLING
    // (density did the lifting), so an "up from {priorCount}" episode clause would be a
    // miscount — compare on days instead (adversarial review, B-reshaped firm wart).
    if (f.trigger === 'more_days') {
      return `${petName} has had ${symptom} on ${f.currentDays} of the last ${f.windowDays} days, up from ${f.priorDays} the week before — worth booking a vet visit soon.`
    }
    // more_episodes — the count rose; lead with day density, carry the episode count.
    const priorClause =
      f.priorCount === 0 ? 'after none last week' : `up from ${f.priorCount} last week`
    return `${petName} has had ${symptom} on ${f.currentDays} of the last ${f.windowDays} days (${f.currentCount} ${episodeNoun}), ${priorClause} — worth booking a vet visit soon.`
  }

  if (f.tier === 'soft') {
    // The more_days-only arm (same episode count, more spread), not dense. priorDays ≥ 1
    // by construction here (the counts are flat at ≥ worseningMinEpisodes).
    return `${petName} has had ${symptom} on ${f.currentDays} separate days this week, up from ${f.priorDays} last week — worth keeping an eye on, and a word with your vet if it carries on.`
  }

  // 'standard' — an episode-count rise, not dense.
  const priorClause =
    f.priorCount === 0 ? 'after none last week' : `up from ${f.priorCount} last week`
  return `${petName} has had ${f.currentCount} ${episodeNoun} of ${symptom} this week, ${priorClause} — worth a word with your vet.`
}

// UTC month names for the chronicity "since {month}" anchor (UTC, matching the engine's
// UTC day-bucketing). A concrete, trust-building, non-clinical onset anchor (§4.1).
const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
]
function onsetMonth(iso: string): string {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? 'then' : MONTH_NAMES[d.getUTCMonth()]
}

// A concrete "Month Day" anchor (UTC, matching onsetMonth's UTC bucketing). Handed a local
// YYYY-MM-DD it prints that day as is (a date-only string parses as UTC midnight).
function onsetDay(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return 'a recent day'
  return `${MONTH_NAMES[d.getUTCMonth()]} ${d.getUTCDate()}`
}

// CUL-2232: the red flag card's day is the OWNER'S calendar day (detection stamps it from
// `user_profiles.timezone`), so an evening vomit west of UTC is not dated tomorrow in the stored
// sentence that Ask relays word for word. With no stored zone (or a cache from before the stamp)
// it is the UTC day, as before: nothing new is said.
function incidentDay(iso: string, localDay: string | undefined): string {
  return isCalendarDay(localDay) ? onsetDay(localDay) : onsetDay(iso)
}

/** A real YYYY-MM-DD: the shape AND a day that exists (no 2026-13-01, no 2026-02-30 rolling over). */
function isCalendarDay(s: string | undefined): s is string {
  if (s === undefined || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false
  const d = new Date(s)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s
}

// Plain, calm phrasing for each visible red-flag kind — "possible" because these are AI reads of
// a single photo, not confirmed findings (matches the detail-screen "AI · unconfirmed" register).
const INCIDENT_FLAG_PHRASE: Record<IncidentFlagKind, string> = {
  blood: 'possible blood',
  foreign_material: 'possible foreign material',
}

// Owner-facing noun for a per-incident red-flag card, by family (B-340 vomit / B-364 stool). NOT
// SYMPTOM_LABEL: stool must read the NEUTRAL "stool", never "loose stool" — blood is a red flag in a
// FORMED stool as much as in diarrhoea (the finding's family collapses stool_normal + diarrhea), so
// the card must not assert a consistency it didn't measure. "vomiting" matches SYMPTOM_LABEL.vomit.
const INCIDENT_NOUN: Record<IncidentCategory, string> = {
  vomit: 'vomiting',
  stool: 'stool',
}

// Engines v3 PR-30a (CUL-1511; docs/nyx-incident-tiers-requirements.md §2, §4). A card whose
// family holds a NEW-RULE call now asks in the tier-word map's own words, lower-cased
// mid-sentence ("call your vet now"). Every other card asks in the floor's words ("call your
// vet today", lib/incidentAskWords.ts): a new-rule call today, because the card cannot name the
// call's reason and an unseen reason is the floor (CUL-2667); and an earlier-rule card, because
// it is a photo flag, blood or foreign material, which is the floor whenever the read was written
// (CUL-2675 (a); CUL-2668 mirrors the phone, `lib/signalCopy.ts` incidentRedFlagAsk). The words are
// read from the modules, never restated, so Home, the banner and the record cannot drift apart.

function lowerFirst(s: string): string {
  return s.charAt(0).toLowerCase() + s.slice(1)
}

/** The red-flag card's ask, verbatim as its sentence says it. */
export function incidentRedFlagAsk(f: Pick<IncidentRedFlagFinding, 'tier'>): string {
  return f.tier === 'call_now' ? lowerFirst(TIER_WORDS.call_now.label) : FLOOR_ASK.inline
}

/** A read's noun by family ("a vomit read", "a stool read"), for the card a record call raised. */
const INCIDENT_READ_NOUN: Record<IncidentCategory, string> = {
  vomit: 'vomit',
  stool: 'stool',
}

/** True when the card fires only on a call the record raised: no photo flag, a new-rule tier. */
function isCallOnly(f: IncidentRedFlagFinding): boolean {
  return f.callOnly === true && f.flags.length === 0 && (f.tier === 'call_now' || f.tier === 'call_today')
}

export function templateIncidentRedFlag(f: IncidentRedFlagFinding, petName: string): string {
  const ask = incidentRedFlagAsk(f)
  // CUL-3567: a "now" no read in hand says (photoMemory.ts) is said as an earlier read's, after what the
  // photos showed and never on one of them.
  const earlier = (f as { earlierCall?: { from: string } }).earlierCall
  if (earlier !== undefined) {
    const photos = f.flags.length > 0 ? `${incidentPhotoLead(f, petName)}. ` : ''
    return `${photos}${earlierReadSentence(petName, earlier.from, `a ${INCIDENT_READ_NOUN[f.incidentType]} read that called for your vet`, ask)}${laterCallTodayClause(f)} This is a read of your logs, not a diagnosis.`
  }
  if (isCallOnly(f)) {
    // PR-30a (K1 = A): a read that says to call, with no photo finding on the card. It names the
    // read, its day and the ask, and NEVER where the call came from: the row cannot tell a
    // contextual sign from the model's own call on a clean photo or a call whose blood the owner
    // cleared, so any source named here could be false (adversarial pass, #1/#2). The record's
    // card says why. Dated by the read whose words the ask is (`tierIso`).
    const noun = INCIDENT_READ_NOUN[f.incidentType]
    return `The read of ${petName}'s ${noun} on ${f.tierIso !== undefined ? incidentDay(f.tierIso, f.tierLocalDay) : incidentDay(f.mostRecentFlaggedIso, f.mostRecentFlaggedLocalDay)} says to ${ask}.${laterCallTodayClause(f)} This is a read of your logs, not a diagnosis.`
  }
  return templateIncidentRedFlagPhoto(f, petName, ask)
}

/** What the family's photos showed, and the latest day one did. */
function incidentPhotoLead(f: IncidentRedFlagFinding, petName: string): string {
  // Detector — per-incident visual red flag (B-340). SAFETY class, template-only (no LLM, like
  // ③–⑦) — a structural never-reassure guarantee. ESCALATE-ON-PRESENCE: it names what the photo
  // showed and routes to the vet. NEVER reassures, NEVER diagnoses, NEVER assigns a cause ("showed
  // possible blood" is a visible finding, not "the food caused it"). "Possible" keeps it an
  // unconfirmed AI read. Derived upstream from the owner-editable structured fields, so an owner
  // override clears the card by construction. Finalized voice is PR 2 (Designer + Dr. Chen +
  // nyx-voice); this template is the guardrail-clean floor + the deterministic fallback.
  const symptom = INCIDENT_NOUN[f.incidentType] // 'vomiting' | 'stool' (neutral — never "loose stool")
  const phrase =
    f.flags.length === 2
      ? `${INCIDENT_FLAG_PHRASE.blood} and ${INCIDENT_FLAG_PHRASE.foreign_material}`
      : INCIDENT_FLAG_PHRASE[f.flags[0]]
  const when = incidentDay(f.mostRecentFlaggedIso, f.mostRecentFlaggedLocalDay)
  // CUL-989 — over an incomplete read "a photo" may be one of several; the plural lead is true
  // of one flagged photo or many, and it names the most recent date either way.
  return f.flaggedIncidentCount === 1 && !f.countIsFloor
    ? `A photo you logged of ${petName}'s ${symptom} showed ${phrase}, on ${when}`
    : `Photos you logged of ${petName}'s ${symptom} have shown ${phrase}, most recently on ${when}`
}

function templateIncidentRedFlagPhoto(f: IncidentRedFlagFinding, petName: string, ask: string): string {
  const lead = incidentPhotoLead(f, petName)
  // PR-30a: when the louder call is a DIFFERENT read from the flagged photo, the sentence says so
  // and dates it, rather than pinning the call on the older photo (adversarial pass, #3).
  // Instants compared parsed, never as text (C-40).
  if (f.tierIso !== undefined && Date.parse(f.tierIso) !== Date.parse(f.mostRecentFlaggedIso)) {
    return `${lead}. A read on ${incidentDay(f.tierIso, f.tierLocalDay)} says to ${ask}.${laterCallTodayClause(f)} This is a read of your logs, not a diagnosis.`
  }
  return `${lead} — ${ask}.${laterCallTodayClause(f)} This is a read of your logs, not a diagnosis.`
}

/** PR-30a: a call today newer than the card's call now, said as its own dated sentence (with a
 *  leading space), or nothing. The words are the map's, like the card's own ask. */
function laterCallTodayClause(f: IncidentRedFlagFinding): string {
  if (f.tier !== 'call_now' || f.laterCallTodayIso === undefined) return ''
  return ` A later read, on ${incidentDay(f.laterCallTodayIso, f.laterCallTodayLocalDay)}, says to ${FLOOR_ASK.inline}.`
}

// The §9 adjacency note opens by naming the sign the card is NOT about, so an owner reading
// the vomiting card learns the cough is on the record before being told the two can blur
// (CUL-778). The composition layer marks only a cough-or-vomit card, so the third branch
// is unreachable by construction and kept only so the sentence can never be wrong.
function adjacencyBridge(symptomType: SymptomType): string {
  if (symptomType === 'cough') return 'Vomiting is logged too'
  if (symptomType === 'vomit') return 'Coughing is logged too'
  return 'Coughing and vomiting are both logged'
}

export function templateChronicity(f: SymptomChronicityFinding, petName: string): string {
  // Detector ⑦ (B-182) — template-only (no LLM, like ③/④/⑤/⑥), a structural never-reassure
  // guarantee. Names DURATION + RECURRENCE + COUNT, routed to the vet. NEVER causal, never a
  // mechanism/severity verdict, never a diagnosis, never reassures. The honest denominator is
  // ACTIVE WEEKS over the lookback ("N of the last M weeks"), never an implied continuity the
  // data can't support; "since {month}" anchors the first logged onset (concrete, trust-building,
  // non-clinical — §4.1). Urgency rides the resolved tier (duration-anchored, decided in the
  // engine). Finalized voice (PR 3 — Designer + Dr. Chen + nyx-voice); the matching client copy
  // (metricText/evidenceText) lives in lib/signalCopy.ts and validatePhrasing screens this path.
  const symptom = SYMPTOM_LABEL[f.symptomType]
  const windowWeeks = Math.round(f.windowDays / 7)
  const noun = f.episodeCount === 1 ? 'episode' : 'episodes'
  const vetAsk = f.tier === 'firm' ? 'worth booking a vet visit' : 'worth a word with your vet'
  // §9's cough↔vomit adjacency (CUL-676). Appended ONLY when both courses are chronic
  // (the composition layer decides — see coughVomitAdjacent). It deliberately does not net
  // either count down, name a mechanism, or offer the hairball explanation the deep-dive
  // names as the canonical diagnosis-delaying error.
  //
  // TWO THINGS THE ADVERSARIAL PASS CORRECTED HERE (2026-08-28), both worth keeping written
  // down, because the first draft got each of them wrong in a way no test would have caught:
  //
  // 1. LENGTH. The first draft composed to 382 characters against validatePhrasing's 320-char
  //    cap — so it would have been REJECTED by the screen this comment used to claim screened
  //    it. It shipped anyway only because chronicity is template-only and phraseFinding
  //    returns the template BEFORE validating (index.ts), i.e. the copy was out of contract
  //    and the contract was not being applied. Both halves are now fixed: the clause is short
  //    enough that the composed line fits with headroom for a long pet name and 3-digit
  //    counts, and phrasing.test.ts asserts validatePhrasing accepts the adjacency arm on a
  //    deliberately worst-case finding. Keep any future edit inside that test.
  // 2. WHICH ERROR MODEL IT NAMES. The draft said the two counts "may describe some of the
  //    same moments" — i.e. DOUBLE-COUNTING, which is the benign reading and, on a safety
  //    card, the deflationary one. The failure §9 actually names is MISATTRIBUTION: a cough
  //    logged as hairball retching, or post-tussive vomiting logged as a cough. That makes
  //    one count too LOW as readily as the other too high, so the sentence names the
  //    confusion, never "overlap", and must not suggest either number is inflated.
  //
  // AND ONE THING THE PM CAUGHT ON DEVICE THAT NEITHER PASS DID (2026-09-01, CUL-778):
  //
  // 3. THE PREMISE WAS MISSING. The corrected clause read "Coughing and vomiting are easily
  //    confused, so raise both with your vet together" — the CONCLUSION of the clinical
  //    caveat with its premise deleted to fit the cap. To an owner who has logged both signs
  //    deliberately it reads as a non sequitur, or as the app doubting the record ("how does
  //    that even make sense?"). The adversarial pass fixed the error model and the length,
  //    and nobody re-read the result for voice — there was no Designer / nyx-voice sign-off
  //    on the PR at all. The clause now states WHY in plain words (nyx-voice Pattern 2:
  //    specific over generic): a cough can look like retching (cough logged as a vomit), and
  //    a hard cough can end in vomiting (a vomit that rides on a cough). Both directions,
  //    no mechanism word (MECHANISM_RE), no cause word (CAUSAL_RE), and still never the
  //    hairball explanation — "retching" names what the owner SEES, not what it means.
  //    The cold owner read (pm-feature-review) then caught the residual half of the same
  //    defect: the card said "We've logged vomiting…" and then "A cough can look like…"
  //    with the cough arriving from nowhere, because the note never said the OTHER sign is
  //    on the record. So the clause opens by naming it ("Vomiting is logged too"), which
  //    is why the composition layer may only mark a cough-or-vomit card.
  //    LENGTH, AGAIN: the first bridge draft measured "worst case" against a MAY onset —
  //    the shortest month name — and read 318/320; the same card with a September onset
  //    was 323 and failed the contract the comment beside it cited (adversarial pass
  //    2026-09-01). The premise is now the shorter "look like retching or end in
  //    vomiting" (the "hard" qualifier lives on in the expand, where there is room), and
  //    the cap test pins the LONGEST month with a long name, on BOTH tiers (the non-firm
  //    ask is the longer one — the second pass found that after the first found the
  //    month). Real ceiling 307/320: ~13 chars of headroom, a 24-letter pet name.
  const adjacency = f.coughVomitAdjacent
    ? ` ${adjacencyBridge(f.symptomType)} — a cough can look like retching or end in vomiting. Mention both.`
    : ''
  // CUL-989 — over an incomplete read the weeks and the count are floors, and the onset month is
  // the one fact a read missing the OLDEST rows gets wrong in the calming direction (the course
  // looks younger than it is: "since August" for a course that began in July, adversarial pass).
  // So the floor arm drops the month and says "at least" twice; it is shorter than the shipped
  // arm, so the cap above still holds (pinned on the same worst case in phrasing.test.ts).
  // CUL-1799: the sentence prints the reader's week count (blocks holding an episode), never
  // the floor's greedy packing, which read a steady every-5-or-6-day course as fewer weeks.
  // A payload cached before the field existed falls back to the number it always printed.
  const weeks = f.episodeWeeks ?? f.activeWeeks
  if (f.countIsFloor) {
    return `We've logged ${symptom} for ${petName} across at least ${weeks} of the last ${windowWeeks} weeks — at least ${f.episodeCount} ${noun}. A symptom that keeps recurring over weeks is ${vetAsk}.${adjacency} This is a read of your logs, not a diagnosis.`
  }
  return `We've logged ${symptom} for ${petName} across ${weeks} of the last ${windowWeeks} weeks — ${f.episodeCount} ${noun} since ${onsetMonth(f.firstOnsetIso)}. A symptom that keeps recurring over weeks is ${vetAsk}.${adjacency} This is a read of your logs, not a diagnosis.`
}

export function templatePostprandialTiming(f: PostprandialTimingFinding, petName: string): string {
  // Detector ⑤ (B-078) — template-only (no LLM, like ③/④). Names TIMING ONLY: never a
  // food/protein/brand/form (§9.1 — those ride feedingFormsInEvidence into the vet report),
  // never causal ("of eating" is a timing reference, not "because of"), never a mechanism
  // word ("regurgitation"/"eating speed" — §9.2), never inverted on a below-floor result
  // (that case never reaches here — the engine stays silent). Honest denominator: "we could
  // time" (the eligible count), never the raw episode count.
  const symptom = SYMPTOM_LABEL[f.symptomType]
  const lastTwo = f.lastTwoEligibleRapid ? ', including the last two' : ''
  return `${f.rapidCount} of the ${f.eligibleCount} ${symptom} episodes we could time for ${petName} happened within ${f.rapidWindowMinutes} minutes of eating${lastTwo} — a timing pattern worth mentioning to your vet.`
}

// Plain 12-hour clock label for a local hour 0..23: 0→'12am', 4→'4am', 12→'12pm', 23→'11pm'.
// Pure presentation; mirrored on the client (lib/signalCopy.ts) — keep the two in sync.
export function clockHourLabel(hour: number): string {
  const norm = ((Math.round(hour) % 24) + 24) % 24
  const period = norm < 12 ? 'am' : 'pm'
  const h12 = norm % 12 === 0 ? 12 : norm % 12
  return `${h12}${period}`
}

// The cluster band in plain words, e.g. start 4 width 4 → "between 4am and 8am"; a
// wrap-around start 23 width 4 → "between 11pm and 3am". The upper bound is the window's
// exclusive end (start + width), which reads naturally as the span ("a 4-hour window from 4am").
export function localHourBand(startHour: number, windowHours: number): string {
  const end = (startHour + windowHours) % 24
  return `between ${clockHourLabel(startHour)} and ${clockHourLabel(end)}`
}

export function templateTimeOfDayClustering(f: TimeOfDayClusteringFinding, petName: string): string {
  // Detector ⑥ (B-079) — template-only (no LLM, like ③/④/⑤). Names a CLOCK BAND only:
  // never a cause ("happened between 4am and 8am" is a timing reference, not "because"),
  // never a mechanism word ('bilious'/'empty stomach' — §4.5), never inverted on a
  // below-floor result (that case never reaches here — the engine stays silent). Honest
  // denominator: "timed episodes" (the witnessed/placeable count), never the raw total.
  const symptom = SYMPTOM_LABEL[f.symptomType]
  const band = localHourBand(f.clusterStartLocalHour, f.clusterWindowHours)
  return `${f.clusterCount} of ${petName}'s ${f.eligibleCount} timed ${symptom} episodes happened ${band} — a timing pattern worth mentioning to your vet.`
}

// CUL-1195 — PROVISIONAL wording, Dr. Chen's to ratify at the CUL-583 sitting (through nyx-voice).
// The long band is timed from the last meal EATEN, which is true, and a cat who turns down dinner
// and vomits minutes later still lands in it: "6 or more hours after eating" alone reads as the
// harmless-looking pattern. So the sentence says how many of the long episodes followed a refused
// bowl. "Followed" is sequence, never cause (CAUSAL_RE), and the clause is absent at zero: a
// missing clause claims nothing, where "none followed a refused meal" would be a reassurance over
// a record that may simply not rate its bowls (ratings are exception-only, CUL-1118).
// `count` is optional so a finding built before the field existed renders as it did.
function refusalClause(count: number | undefined, ofWhat: string): string {
  if (count == null || count < 1) return ''
  return `; ${count} of ${ofWhat} followed a refused meal`
}

export function templateEmptyStomachTiming(f: EmptyStomachTimingFinding, petName: string): string {
  // Detector L1 (Signals v2 / CUL-7 — the ⑤ mirror) — template-only (no LLM, like ③/④/⑤/⑥). Names
  // TIMING ONLY: "N or more hours after eating" is a timing reference, never the syndrome
  // ('bilious'/'empty stomach' — banned by MECHANISM_RE), never a food/form (§9.1), never a cause,
  // never a feeding-schedule SUGGESTION (G3). Honest denominator: "we could time" (the eligible
  // count). Below-floor never reaches here (the engine stays silent).
  const symptom = SYMPTOM_LABEL[f.symptomType]
  const lastTwo = f.lastTwoEligibleLong ? ', including the last two' : ''
  return `${f.longCount} of the ${f.eligibleCount} ${symptom} episodes we could time for ${petName} happened ${f.longGapHours} or more hours after eating${lastTwo}${refusalClause(f.longAfterRefusalCount, 'those')} — a timing pattern worth mentioning to your vet.`
}

export function templateTimingStory(f: TimingStoryFinding, petName: string): string {
  // The combined timing card (Signals v2 / CUL-7 — a same-symptom ⑤ + L1 merge) — template-only.
  //
  // B-755 / CUL-15 "two kinds of time" (PR 10, PM/Designer-vetoable): the lead names the BIMODAL SHAPE
  // in words — the card's central insight is that she clusters at BOTH extremes, and that fact was
  // carried only by the receipt's coloring before, not the sentence. It is deliberately NOT a reprint
  // of the band counts: the three-band Shape-C receipt on the card face already prints ≤30m / mid / 6h+,
  // so restating those counts here would violate S10 (a receipt earns its place by carrying what the
  // sentence can't, and vice versa — the sentence must not duplicate the receipt). The one fact the
  // band receipt CANNOT show, and which this sentence therefore carries, is the CLOCK concentration of
  // the long-gap episodes (L1's `clockBand` — the early-morning cluster that is the clinically useful
  // "not-meal-adjacent" signal). Same guardrail class as its parts: timing only, never a mechanism or
  // syndrome word (G3 — a clock band, never "empty stomach"/"bilious"), never causal, never a verdict.
  const symptom = SYMPTOM_LABEL[f.symptomType]
  const clock =
    f.long.clockBand && (f.long.clockCount ?? 0) >= 2
      ? `, ${f.long.clockCount} of them ${localHourBand(f.long.clockBand.startLocalHour, f.long.clockBand.windowHours)}`
      : ''
  return `${petName}'s ${symptom} keeps two kinds of time — some soon after eating, and some a long time after${clock}${refusalClause(f.long.afterRefusalCount, 'the long-after ones')} — a timing pattern worth mentioning to your vet.`
}

export function templateTrialResponse(f: TrialResponseFinding, petName: string): string {
  // The trial-response lane (Signals v2 / CUL-8 — L2, the wedge) — template-only (no LLM, like
  // ③/④/⑤/⑥/⑦). The phrasing contract Dr. Chen ratifies (spec §2 L2): COUNT-ANCHORED, TIME-ORDERED,
  // NEVER VERDICTED. It states the two pooled counts in time order (during the trial / before it) and
  // routes to the vet — it NEVER says "working"/"helping"/"improvement"/"ruled out"/"clean", never
  // "better"/"worse", never names the diet or a food (G1: no attribution). It is deliberately
  // DIRECTION-NEUTRAL: the reader sees which count is higher; the copy asserts no judgment about it
  // (Guilford 2001 — diet response alone is not proof; RTM — a calm stretch happens on its own; the
  // three-things-changed confound is the vet's to weigh, disclosed in the client expand, PR 6).
  // Indication-blind: the day-count is context, NEVER an assessment-point verdict. The card only
  // exists when the pooled contrast changed materially (detectTrialResponse), so a comparison is
  // always licensed here; the counts-only state is the standing Pet-tab line (PR 6), not this card.
  const trialNoun = f.pooledTrialCount === 1 ? 'episode' : 'episodes'
  const trialDays = f.trialDayNumber
  const baselineDays = f.baselineWindowDays
  const trialDayNoun = trialDays === 1 ? 'day' : 'days'
  const baselineDayNoun = baselineDays === 1 ? 'day' : 'days'
  // B-775 — the two windows are UNEQUAL (the trial era grows; the baseline is a fixed 49-day span), so a
  // bare "4 vs 20" read as a like-for-like pair looks like a ~5× fall when the underlying per-day rate
  // roughly halved. That error is ALWAYS in the reassuring direction when the count falls (a falling
  // count over the shorter recent window against a longer baseline over-states the improvement —
  // clinical-guardrails / intake-is-not-preference). Two fixes, both kept inside the direction-neutral
  // contract (no rate, no "down"/"fewer", the reader still computes the direction): (1) BOTH windows in
  // the SAME unit — days, not "7 weeks" — so the length gap is legible in the numbers themselves; and
  // (2) when the baseline covers materially more time (≥1.5× the trial era — a presentation threshold,
  // not a clinical one), a plain "a longer stretch" clause so the count pair can't be read as
  // like-for-like. Once the trial era is the LONGER window the falling count UNDER-states improvement
  // (the safe direction), so no clause. The C-test render-gate is unchanged — it already handles the
  // unequal exposure with its window-length offset; this fix is presentation-only. NEVER verdicted
  // ("worth reviewing", never "working"/"better"); vomit-only (the round-2 masking fix), so "symptom
  // episodes" would over-claim a whole-body read the count does not support.
  const lengthCue = baselineDays >= trialDays * 1.5 ? ', a longer stretch' : ''
  // CUL-989 — over an incomplete read both pooled counts are floors (only the more-during-trial
  // direction reaches here then; the other is withheld in the pipeline).
  const atLeast = f.countIsFloor ? 'at least ' : ''
  return `We've logged ${atLeast}${f.pooledTrialCount} ${trialNoun} of vomiting for ${petName} in the trial's ${trialDays} ${trialDayNoun}, compared with ${atLeast}${f.pooledBaselineCount} in the ${baselineDays} ${baselineDayNoun} before it${lengthCue} — worth reviewing with your vet.`
}

/** Render one inter-episode gap (hours) as a friendly value + unit. ≥24h → whole days, else whole
 *  hours — so a sub-day gap never reads as a dishonest "0 days". ROUND ONCE, THEN bucket off the
 *  rounded value: bucketing off the raw hours would let a gap in [23.5, 24) fall in the 'hour' bucket
 *  yet round up to display "24 hours", so a genuinely-shortening pair (30h → 23.6h) could render
 *  "1 day, then 24 hours" — flat-or-backwards prose that undercuts the one thing this row states
 *  honestly (code-review finding). Rounding to whole units can still make two genuinely-distinct gaps
 *  display equal (a residual cosmetic limit; the exact gaps ride in the payload for the client, CUL-12+). */
function formatGapUnit(hours: number): { value: number; unit: 'day' | 'hour' } {
  const wholeHours = Math.max(1, Math.round(hours))
  return wholeHours >= 24
    ? { value: Math.round(wholeHours / 24), unit: 'day' }
    : { value: wholeHours, unit: 'hour' }
}

/** "6 days, then 3, then 2" (unit stated once when uniform) or "3 days, then 18 hours, then 9 hours"
 *  (each unit stated when the run crosses the day/hour boundary — an honest big shortening). */
function formatGapSequence(hoursSeq: readonly number[]): string {
  const parts = hoursSeq.map(formatGapUnit)
  const uniform = parts.every((p) => p.unit === parts[0].unit)
  if (uniform) {
    const [head, ...rest] = parts
    const first = `${head.value} ${head.unit}${head.value === 1 ? '' : 's'}`
    return [first, ...rest.map((p) => String(p.value))].join(', then ')
  }
  return parts.map((p) => `${p.value} ${p.unit}${p.value === 1 ? '' : 's'}`).join(', then ')
}

export function templateGapShortening(f: GapShorteningFinding, petName: string): string {
  // The gap-shortening lane (Signals v2 / CUL-10 — L4, the sub-floor lane) — template-only (no LLM,
  // like ③/④/⑤/⑥/⑦), itself a structural never-reassure guarantee. The D2 mock's form: state the
  // recent inter-episode gaps as PLAIN COUNTS in time order and let the numbers speak — no verdict
  // word ("worsening"/"worse"/"getting worse"), no cause (G1), no mechanism, no syndrome name (G3),
  // and — because the lane fires ONLY on shortening — no reassuring "settling"/"improving" is ever
  // reachable (G5, escalate-only). The closer is understated (a WATCHING row, not a full card): it
  // flags the pattern without alarming and without an imperative to log more (G8 register). The exact
  // gaps ride in the payload for the client; this fallback rounds to whole days/hours.
  const symptom = SYMPTOM_LABEL[f.symptomType]
  const sequence = formatGapSequence(f.recentGapsHours)
  return `For ${petName}, the gaps between ${symptom} episodes have been ${sequence} — a pattern worth keeping an eye on.`
}

/** What an earlier read found, dated by it, with its ask, and why it has not been checked again. */
function earlierReadSentence(petName: string, fromIso: string, what: string, ask: string): string {
  return `An earlier read of ${petName}'s record, on ${onsetDay(fromIso)}, showed ${what} — ${ask}. Part of the record didn't load for this update, so it hasn't been checked again yet.`
}

// CUL-989 — a safety card CARRIED from the previous Signal over an incomplete read. Never the
// card's old sentence: that one was true on the day it was computed ("just turned down", "up from
// 1 last week") and goes false as the days pass (adversarial pass, this PR). This names the lane,
// dates the read that found it, keeps the card's own vet ask, and says why it is not re-checked.
// No count, no "since": the numbers belong to a read this run could not repeat.
export function templateCarried(f: Finding, petName: string, carriedFromIso: string): string {
  const what =
    f.type === 'symptom_chronicity'
      ? `${SYMPTOM_LABEL[f.symptomType]} recurring over several weeks`
      : f.type === 'symptom_worsening'
        ? `${SYMPTOM_LABEL[f.symptomType]} coming more often`
        : f.type === 'symptom_burden'
          ? `${SYMPTOM_LABEL[f.symptomType]} on several days close together`
        : f.type === 'weight_loss'
          ? 'a drop in weight between two weight readings'
        : f.type === 'intake_decline'
          ? f.trigger === 'refused_normal_food'
            ? 'turning down a food they usually eat'
            : f.trigger === 'refused_then_vomited'
              ? 'vomiting soon after turning down a meal'
              : f.trigger === 'sustained_refusal'
                ? f.sustainedRefusal && floorAllRefused(f.sustainedRefusal)
                  ? 'refusing every meal you rated'
                  : (f.sustainedRefusal?.refused ?? 0) > 0
                    ? 'meals refused and none you rated eaten well'
                    : 'no rated meal eaten well'
                : f.allRefused === true
                  ? 'refusing every meal you rated'
                  : 'eating less than usual'
          : f.type === 'incident_red_flag'
            ? isCallOnly(f)
              ? `a ${INCIDENT_READ_NOUN[f.incidentType]} read that called for your vet`
              : `a photo of ${INCIDENT_NOUN[f.incidentType]} showing ${f.flags.map((k) => INCIDENT_FLAG_PHRASE[k]).join(' and ')}${
                // CUL-3567: a "now" from another read than the photo's is named, never put on the photo.
                f.tier === 'call_now' && ((f as { earlierCall?: unknown }).earlierCall !== undefined || (f.tierIso !== undefined && Date.parse(f.tierIso) !== Date.parse(f.mostRecentFlaggedIso)))
                  ? ` and a ${INCIDENT_READ_NOUN[f.incidentType]} read that called for your vet`
                  : ''
              }`
            : 'a pattern'
  const ask =
    f.type === 'incident_red_flag'
      ? incidentRedFlagAsk(f)
      : f.type === 'symptom_burden'
        ? f.tier === 'today'
          ? DEFERENTIAL_ASK.inline
          : 'worth booking a vet visit'
        : f.type === 'weight_loss'
          ? f.tier === 'firm'
            ? 'worth booking a vet visit'
            : 'worth raising with your vet'
        : (f.type === 'symptom_chronicity' || f.type === 'symptom_worsening') && f.tier === 'firm'
          ? 'worth booking a vet visit'
        : f.type === 'intake_decline' && (!known(INTAKE_TRIGGERS, f.trigger) || f.trigger === 'sustained_refusal' || intakeMeetsCatFloor(f))
          ? // CUL-2668: the carried card keeps the live card's clock and register: the floor for
            // every species but a dog, a dog's sustained refusal the deferential call today. A trigger
            // that cannot be read asks at the floor, as the phone's own ask does (CUL-3538).
            f.trigger === 'sustained_refusal' && f.species === 'dog'
            ? DEFERENTIAL_ASK.inline
            : FLOOR_ASK.inline
          : 'worth a word with your vet'
  return `${earlierReadSentence(petName, carriedFromIso, what, ask)}${f.type === 'incident_red_flag' ? laterCallTodayClause(f) : ''}`
}

const known = (map: object, k: unknown): boolean => typeof k === 'string' && Object.prototype.hasOwnProperty.call(map, k)
/** Every intake trigger the engine writes. */
export const INTAKE_TRIGGERS: Record<IntakeDeclineFinding['trigger'], true> = { consecutive_low: true, refused_normal_food: true, refused_then_vomited: true, sustained_refusal: true }

/**
 * Whether `templateCarried` can render this prior entry with every word it needs. A prior row is
 * read back from jsonb the owner can write, so a lane name alone is not enough: an unknown symptom
 * printed "undefined", and a red flag with no `flags` threw inside the pipeline (adversarial
 * third check, CUL-989). An entry that fails is not carried; the pipeline reports it lost (CUL-3538).
 */
const CARRYABLE_TIERS = { soft: true, standard: true, firm: true }
const CARRYABLE_BURDEN_TIERS = { today: true, soon: true }
const CARRYABLE_WEIGHT_TIERS = { soft: true, firm: true }

export function canRenderCarried(f: unknown): boolean {
  if (!f || typeof f !== 'object') return false
  const x = f as { type?: unknown; symptomType?: unknown; incidentType?: unknown; flags?: unknown; tier?: unknown; trigger?: unknown }
  switch (x.type) {
    case 'symptom_chronicity':
    case 'symptom_worsening':
      return known(SYMPTOM_LABEL, x.symptomType) && (x.tier === undefined || known(CARRYABLE_TIERS, x.tier))
    case 'symptom_burden':
      return known(SYMPTOM_LABEL, x.symptomType) && known(CARRYABLE_BURDEN_TIERS, x.tier)
    case 'weight_loss':
      return known(CARRYABLE_WEIGHT_TIERS, x.tier)
    case 'intake_decline':
      return x.trigger === undefined || typeof x.trigger === 'string'
    case 'incident_red_flag': {
      // PR-30a: a tier, when present, must be one this build can say; a card with no photo flag is
      // carryable only as a record call, which always carries one.
      const r = f as { tier?: unknown; callOnly?: unknown }
      const tierOk = r.tier === undefined || r.tier === 'call_now' || r.tier === 'call_today'
      if (!tierOk || !known(INCIDENT_NOUN, x.incidentType) || !Array.isArray(x.flags)) return false
      if (x.flags.length === 0) return r.callOnly === true && r.tier !== undefined
      return x.flags.every((k) => known(INCIDENT_FLAG_PHRASE, k))
    }
    default:
      return false
  }
}

type TieredFinding = Extract<Finding, { type: 'symptom_burden' | 'symptom_chronicity' | 'symptom_worsening' | 'weight_loss' }>
/** The tiers the engine gives each lane, and the loudest of them. The type check holds the list to the
 *  engine's own, so a new tier cannot be mended away. The phone keeps the same three symptom lanes in
 *  `TIERS` (lib/signalEntry.ts), and a weight card with an odd tier already asks at its loudest there. */
const LANE_TIERS: { readonly [T in TieredFinding['type']]: { loudest: Extract<TieredFinding, { type: T }>['tier']; all: Readonly<Record<Extract<TieredFinding, { type: T }>['tier'], true>> } } = {
  symptom_burden: { loudest: 'today', all: { today: true, soon: true } },
  symptom_chronicity: { loudest: 'firm', all: { firm: true, standard: true } },
  symptom_worsening: { loudest: 'firm', all: { firm: true, standard: true, soft: true } },
  weight_loss: { loudest: 'firm', all: { firm: true, soft: true } },
}
const isTiered = (type: string): type is TieredFinding['type'] => known(LANE_TIERS, type)

/**
 * A saved warning with one damaged field, put back in a form `templateCarried` can say (CUL-3538),
 * reading each field as the phone does (`mended`, lib/signalEntry.ts), so the rebuild never says less
 * than Home was saying. Its type has already said it is a warning, so its class is set. A lost tier
 * asks at its loudest. A photo read whose flags are lost is said as a read that called for the vet,
 * which every one of them did. Nothing is taken from the saved sentence: the owner can write the row.
 *
 * `lostSome` when the card now says less than the saved one may have: a photo read's tier that is there
 * and cannot be read may have said "now", and a flag that cannot be read is not named. The phone says it
 * could not read everything for both. Whether the result can be said at all is still
 * `canRenderCarried`'s to decide.
 */
export function mendCarried(saved: { type: string }): { finding: Record<string, unknown>; lostSome: boolean } {
  const f: Record<string, unknown> = { ...saved, priorityClass: 'safety' }
  if (isTiered(saved.type) && !known(LANE_TIERS[saved.type].all, f.tier)) f.tier = LANE_TIERS[saved.type].loudest
  if (saved.type === 'intake_decline' && typeof f.trigger !== 'string') delete f.trigger
  if (saved.type !== 'incident_red_flag') return { finding: f, lostSome: false }
  const oddTier = f.tier !== undefined && f.tier !== null && f.tier !== 'call_now' && f.tier !== 'call_today'
  if (oddTier || f.tier === null) delete f.tier
  const flags = Array.isArray(f.flags) ? f.flags.filter((k) => known(INCIDENT_FLAG_PHRASE, k)) : []
  const oddFlags = !Array.isArray(f.flags) || flags.length !== f.flags.length
  f.flags = flags
  if (flags.length === 0) {
    f.callOnly = true
    f.tier ??= 'call_today'
  }
  return { finding: f, lostSome: oddTier || oddFlags }
}

export function templateForFinding(finding: Finding, petName: string): string {
  switch (finding.type) {
    case 'food_symptom_correlation':
      return templateCorrelation(finding, petName)
    case 'intake_decline':
      return templateIntakeDecline(finding, petName)
    case 'reflection':
      return templateReflection(finding, petName)
    case 'symptom_worsening':
      return templateWorsening(finding, petName)
    case 'symptom_burden':
      return templateBurden(finding, petName)
    case 'weight_loss':
      return templateWeightLoss(finding, petName)
    case 'weight_recheck':
      return templateWeightRecheck(finding, petName)
    case 'symptom_chronicity':
      return templateChronicity(finding, petName)
    case 'postprandial_timing':
      return templatePostprandialTiming(finding, petName)
    case 'empty_stomach_timing':
      return templateEmptyStomachTiming(finding, petName)
    case 'timing_story':
      return templateTimingStory(finding, petName)
    case 'trial_response':
      return templateTrialResponse(finding, petName)
    case 'gap_shortening':
      return templateGapShortening(finding, petName)
    case 'timeofday_clustering':
      return templateTimeOfDayClustering(finding, petName)
    case 'incident_red_flag':
      return templateIncidentRedFlag(finding, petName)
  }
}

export function buildBuildingText(petName: string, hasRecentActivity: boolean): string {
  // Empty findings → building/stale, never an all-clear (§9). Distinguish the
  // two states so the cached single line is honest for any pre-Step-3 reader.
  if (!hasRecentActivity) {
    return `Not enough recent logs to show a pattern for ${petName} yet — log today and we'll keep building the picture.`
  }
  return `We're still getting to know ${petName} — keep logging and the first patterns will start to surface.`
}

// ── Phrasing validation (defense in depth; clinical-guardrails Pattern 8) ─────
// The template is guardrail-safe by construction; the MODEL is not. Any model
// sentence that asserts wellness on a safety finding, softens it to "picky",
// makes a causal claim on a correlation, or shouts is REJECTED to the template.
// The invariant is a code check + a test assertion, not a comment.

// Broadened after the B-051 adversarial review surfaced reassurance *synonyms* the
// model slipped past the original list ("on the mend", "thriving", "much better").
// This is a keyword screen, not a paraphrase-proof guarantee — the structural
// defense for the reflection layer is that it is phrased template-only (index.ts),
// never by the model. This list still hardens the model-phrased safety/correlation
// paths against the obvious wellness vocabulary.
const REASSURANCE_RE =
  /\b(fine|okay|ok|healthy|all clear|nothing to worry|nothing serious|probably fine|no concern|don't worry|doing great|doing well|all good|on the mend|mend|mending|thriving|recover(?:s|ed|ing)?|much better|back to normal|right track)\b/i
const DISMISSIVE_RE = /\b(picky|fussy|finicky)\b/i
const CAUSAL_RE =
  /\b(cause[sd]?|causing|because|due to|trigger(?:s|ed|ing)?|responsible for|allerg(?:y|ic)|intoleran(?:t|ce)|reacts? to|leads? to|results? in)\b/i
// Detector ⑤ (B-078) must never imply a MECHANISM — the card reports a timing pattern
// for the vet to interpret, never "regurgitation"/"reflux"/"eating speed" (§9.2 / kickoff).
const MECHANISM_RE =
  /\b(regurgitat\w*|reflux|esophag\w*|megaesophagus|eating speed|eats? too fast|wolf(?:s|ed|ing)? (?:it )?down|gulp\w*|swallow\w* too fast|bilious|empty stomach)\b/i
// …nor name a FOOD/protein/form (§9.1 — owner copy is timing-only; form rides the vet
// report). A timing claim that mentions a protein or form is a model drift back to
// attribution. "eating" is a timing reference, not a food, so it is not screened.
const FOOD_NAMING_RE =
  /\b(chicken|beef|turkey|lamb|duck|salmon|tuna|whitefish|fish|pork|rabbit|venison|bison|kibble|treats?|dry food|wet food|protein)\b/i
// The trial-response lane (CUL-8) is a COUNT COMPARISON, never a verdict on the trial. This screen
// bars the verdict vocabulary the phrasing contract names verbatim — "working"/"helping"/
// "improvement"/"ruled out"/"clean" — plus its obvious kin (better/worse, resolved, cleared, cured,
// fixed, effective, responding, on the mend). The domain rule behind the ban: diet response alone is
// not proof of food sensitivity (Guilford 2001's improved-without-relapse arm), and a calm stretch
// happens on its own (regression to the mean) — so the engine states counts and lets the vet judge,
// and NEVER judges for them. Screened in addition to CAUSAL/MECHANISM/FOOD/REASSURANCE.
// REUSED by the gap-shortening lane (CUL-10): its "worse"/"worsen*" arm is exactly the verdict L4's
// escalate-only copy must never state over a shortening run (the numbers state the pattern, the copy
// never labels it) — so this trial-named screen does double duty; keep the vocabulary superset-safe for both.
const TRIAL_VERDICT_RE =
  /\b(works?|worked|working|helps?|helped|helping|helpful|improv\w+|better|worse|worsen\w*|resolv\w+|clear(?:ed|ing|s)?|clean|cured?|curing|cures|fixe[ds]|fixing|success\w*|fail\w+|respond\w+|effective|ineffective|on the mend|turn(?:ed|ing) a corner)\b|\brule[ds]?\s+out\b/i
// SR-4 (B-721 §3.5, spine S3/S5) — UNIVERSALLY banned Signal vocabulary, screened on EVERY
// finding type. Change lives in the phrased, counted sentence, never a direction glyph
// (S5), and the sample line is the honest confidence display, never a percentage or
// composite score (S3). No Signal template emits either; this screen holds the line against
// any model-phrased drift (correlation / intake) and pins the templates against regressions.
const GLYPH_RE = /[↑↓→←➘➚➔⬆⬇]|->|<-|\bslope\b/i
const PERCENT_RE = /%|\bpercent(?:ages?|iles?)?\b/i

/** True when `text` carries any universally-banned Signal vocabulary (glyphs / percentages,
 *  §3.5). Exported so the SR-4 guardrail-coverage tests can screen the med-on-board line and
 *  the density-withheld sentence — copy that isn't itself a finding sentence — with the same
 *  screen validatePhrasing applies. */
export function hasBannedSignalVocabulary(text: string): boolean {
  const t = text ?? ''
  return GLYPH_RE.test(t) || PERCENT_RE.test(t)
}

export function validatePhrasing(text: string, finding: Finding): boolean {
  const t = text?.trim() ?? ''
  if (t.length < 8 || t.length > 320) return false
  if (t.includes('!')) return false // nyx-voice Pattern 4 — no manufactured enthusiasm
  if (hasBannedSignalVocabulary(t)) return false // §3.5 — no glyphs, no percentages, any type
  // CUL-1271 — never hand a concern off ("under control", "in the vet's hands") or credit a
  // treatment with an effect ("the prednisone is helping"), on ANY finding type. Neither class
  // carries a wellness word, so the per-type lexicons below passed both; and neither depends on
  // priority class (trial_response is insight-class and is exactly where "working" lives).
  // Shared with Ask, the summary and the banner (lib/careClaimScreens.ts, one module).
  if (careClaimReason(t)) return false
  if (finding.priorityClass === 'safety') {
    // Never reassure on a safety flag; never reframe a decline as fussiness.
    if (REASSURANCE_RE.test(t) || DISMISSIVE_RE.test(t)) return false
  }
  if (finding.type === 'intake_decline' && finding.trigger === 'sustained_refusal') {
    // The sustained-refusal floor: NO MODEL SENTENCE IS EVER ACCEPTED. Its load is counts and a
    // call; a free sentence has no baseline to anchor and slides to "less than usual" or "picky".
    // index.ts routes the card to its template; this is the backstop.
    return false
  }
  if (finding.type === 'intake_decline' && finding.allRefused === true) {
    // CUL-2424: NO MODEL SENTENCE IS EVER ACCEPTED on a day of nothing but refusals. The model is
    // handed "days eating less" and words it as less; the template says refused. index.ts routes
    // the card to its template; this is the backstop.
    return false
  }
  if (finding.type === 'intake_decline' && intakeMeetsCatFloor(finding)) {
    // CUL-2680: NO MODEL SENTENCE IS EVER ACCEPTED on a card that meets the floor. The model's
    // payload has no 24-hour fact, so it words a partial card conditionally ("if it carries on");
    // the template says the floor. The rejected sentence falls back to that template.
    return false
  }
  if (finding.type === 'intake_decline' && finding.refusedThenVomited !== undefined) {
    // Engines v3 PR-30s (I5): NO MODEL SENTENCE IS EVER ACCEPTED while the card carries the
    // refused-then-vomited facts. A free sentence over "she vomited soon after refusing" slides to
    // "because she refused" or "a sign of nausea", which REASSURANCE_RE and DISMISSIVE_RE do not
    // read (adversarial pass D1). index.ts routes the card to its template; this is the backstop.
    return false
  }
  if ((finding.type === 'intake_decline' || finding.type === 'food_symptom_correlation') && finding.carriedFrom === undefined) {
    // CUL-3112 (PM ruling (a), 2026-12-11): NO MODEL SENTENCE IS EVER ACCEPTED on an intake or a
    // correlation card. The screens below are word lists: they accepted "she may just be choosy",
    // "common and usually passes on its own", a sentence naming chicken on a beef finding, "9 of
    // his 12" on a 4-of-4 one and "try switching foods". None can check that the food and the
    // counts are the finding's. index.ts routes both types to their templates; this is the
    // backstop. A CARRIED line is never model-phrased (pipeline.ts templates it), so it still
    // reaches the screens, which is how the corpus guard reads it.
    return false
  }
  if (finding.type === 'weight_loss') {
    // Engines v3 PR-19 (EN-8, CUL-1413): NO MODEL SENTENCE IS EVER ACCEPTED, for the burden card's
    // reason below: the load is two readings, their sources and the tier's ask, and no screen over
    // a free sentence holds a number. A carried line is held to its exact template.
    if (finding.carriedFrom === undefined) return false
    const name = /^An earlier read of (.+)'s record, /.exec(t)?.[1]
    return name !== undefined && t === templateCarried(finding, name, finding.carriedFrom)
  }
  // CUL-3463: template-only, for the weight card's reason. It is never carried.
  if (finding.type === 'weight_recheck') return false
  if (finding.type === 'symptom_burden') {
    // Engines v3 PR-14d (CUL-1410): NO MODEL SENTENCE IS EVER ACCEPTED. The card's load is its ask
    // ("a call to your vet today" vs "a vet visit soon") and its numbers, and no screen over a free
    // sentence holds them: a keyword list let "probably something she ate" through, and a
    // "the template's tail, any short prefix" rule let "Not urgent but Miso has vomited…" through
    // (both found by review). This function's one runtime caller is index.ts's model path, so
    // refusing here makes the card template-only: it always renders `templateBurden`, the fallback.
    // (index.ts's own template-only list is outside PR-14d; CUL-1426 adds the type there, which
    // only saves the call.) A CARRIED line is never model-phrased; it is held to its exact template
    // so the corpus guard can screen it like every other carried card.
    if (finding.carriedFrom === undefined) return false
    const name = /^An earlier read of (.+)'s record, /.exec(t)?.[1]
    return name !== undefined && t === templateCarried(finding, name, finding.carriedFrom)
  }
  if (finding.type === 'food_symptom_correlation') {
    // Associational only — the model may not assert causation.
    if (CAUSAL_RE.test(t)) return false
  }
  if (finding.type === 'reflection') {
    // A reflection is a descriptive count (B-051): it may not assert a cause, and
    // — crucially — may not reassure. "Same as last week" is a count, not an
    // all-clear; the reduction of a symptom is never a wellness verdict (§9).
    if (CAUSAL_RE.test(t) || REASSURANCE_RE.test(t)) return false
  }
  if (finding.type === 'symptom_worsening') {
    // Detector ④ is a descriptive frequency rise routed to concern. Reassurance/
    // "picky" are already barred by the safety branch above; it ALSO may not assert
    // a cause (it is frequency, never causation). Defense-in-depth: ④ is template-
    // only (index.ts) so the model is never in this loop, but if that ever changes
    // this screen still holds the never-causal line.
    if (CAUSAL_RE.test(t)) return false
  }
  if (finding.type === 'symptom_chronicity') {
    // Detector ⑦ (B-182) is a descriptive DURATION/RECURRENCE statement routed to the vet.
    // Reassurance/"picky" are already barred by the safety branch above; it ALSO may not
    // assert a cause, imply a mechanism, or name a food/protein/form — chronicity is a
    // frequency-over-weeks claim, never causal, never a mechanism/severity verdict, never a
    // diagnosis (§4.7 #3). Template-only (index.ts) so the model is never in this loop, but
    // if that ever changes this screen holds all three lines.
    if (CAUSAL_RE.test(t) || MECHANISM_RE.test(t) || FOOD_NAMING_RE.test(t)) return false
  }
  if (finding.type === 'postprandial_timing') {
    // Detector ⑤ (B-078) is a descriptive TIMING count — anamnesis, never mechanism.
    // It may not assert a cause, imply a mechanism ('regurgitation'/'eating speed'),
    // name a food/protein/form (§9.1), or reassure (a below-floor result is silence,
    // never "not meal-related"). Template-only (index.ts) so the model is never in this
    // loop — but if that ever changes, this screen holds all four lines.
    if (CAUSAL_RE.test(t) || MECHANISM_RE.test(t) || FOOD_NAMING_RE.test(t) || REASSURANCE_RE.test(t)) {
      return false
    }
  }
  if (finding.type === 'empty_stomach_timing' || finding.type === 'timing_story') {
    // Signals v2 (CUL-7) — L1 (empty-stomach) and the merged timing_story are descriptive TIMING
    // counts, the same guardrail class as ⑤. Crucially, MECHANISM_RE bars 'empty stomach' / 'bilious':
    // the lane names the TIMING BAND ("6 or more hours after eating"), never the syndrome the vet
    // infers from it. No cause, no food/form (§9.1), no reassurance (below-floor is silence).
    // Template-only, but the screen holds all four lines if the model is ever in this loop.
    if (CAUSAL_RE.test(t) || MECHANISM_RE.test(t) || FOOD_NAMING_RE.test(t) || REASSURANCE_RE.test(t)) {
      return false
    }
  }
  if (finding.type === 'timeofday_clustering') {
    // Detector ⑥ (B-079) is a descriptive CLOCK-BAND count — anamnesis, never mechanism.
    // It may not assert a cause, imply a mechanism ('bilious'/'empty stomach' — §4.5), or
    // reassure (a below-floor result is silence, never "no particular time of day").
    // Template-only (index.ts) so the model is never in this loop — but if that ever
    // changes, this screen holds the line.
    if (CAUSAL_RE.test(t) || MECHANISM_RE.test(t) || REASSURANCE_RE.test(t)) return false
  }
  if (finding.type === 'incident_red_flag') {
    // Detector — per-incident visual red flag (B-340) is a SAFETY finding naming what a photo
    // VISIBLY showed, routed to the vet. Reassurance/"picky" are already barred by the safety
    // branch above; it ALSO may not assert a CAUSE — it reports a visible finding ("showed
    // possible blood"), never "the food caused it" — nor drift into a MECHANISM verdict or name a
    // FOOD/protein (a visible read is not an attribution). Template-only (index.ts) so the model is
    // never in this loop, but if that ever changes this screen holds all three lines (parity with
    // ⑤/⑦'s screens — defense-in-depth even for a currently-dormant path).
    if (CAUSAL_RE.test(t) || MECHANISM_RE.test(t) || FOOD_NAMING_RE.test(t)) return false
  }
  if (finding.type === 'trial_response') {
    // The trial-response lane (CUL-8) is a COUNT-ANCHORED comparison the vet interprets — never a
    // verdict. Beyond the universal glyph/percent screen it may not: assert a CAUSE (G1 — no
    // attribution to the diet, a food, or a med), imply a MECHANISM, name a FOOD/protein/form,
    // REASSURE, or VERDICT the trial ("working"/"helping"/"improvement"/"ruled out"/"clean" and kin).
    // It is 'insight' class, so the safety-branch reassurance screen does NOT run for it — the
    // REASSURANCE_RE test here is what holds that line. Template-only (index.ts) so the model is never
    // in this loop, but the screen holds all five lines if that ever changes.
    if (
      CAUSAL_RE.test(t) ||
      MECHANISM_RE.test(t) ||
      FOOD_NAMING_RE.test(t) ||
      REASSURANCE_RE.test(t) ||
      TRIAL_VERDICT_RE.test(t)
    ) {
      return false
    }
  }
  if (finding.type === 'gap_shortening') {
    // The gap-shortening lane (CUL-10) is a descriptive count of INTER-EPISODE GAPS routed as a quiet
    // watching row. It is 'insight' class, so the safety-branch reassurance screen does NOT run for it —
    // the REASSURANCE_RE test here is what holds the never-reassure line, which matters doubly because
    // the lane is escalate-only (a "settling"/"improving" sentence must never appear, and firing only on
    // SHORTENING makes it structurally unreachable — this screen is the defense-in-depth). It also may
    // not assert a CAUSE (G1 — the shortening is attributed to nothing), imply a MECHANISM, name a
    // FOOD/protein/form, or VERDICT the trend as clinical worsening (TRIAL_VERDICT_RE covers "worse"/
    // "worsening"/"worsened" and kin — the numbers state the pattern; the copy never judges it G3).
    // Template-only (index.ts) so the model is never in this loop; the screen holds all five lines
    // if that ever changes.
    if (
      CAUSAL_RE.test(t) ||
      MECHANISM_RE.test(t) ||
      FOOD_NAMING_RE.test(t) ||
      REASSURANCE_RE.test(t) ||
      TRIAL_VERDICT_RE.test(t)
    ) {
      return false
    }
  }
  return true
}

// ── Curation & cap (§3.2 + §5) ────────────────────────────────────────────────
// The detection engine has already RANKED (safety first). Curation only trims
// the low/medium-priority tail to the visible cap; every safety finding stays.
export function curateFindings(ranked: RankedFinding[], cap = VISIBLE_CARD_CAP): RankedFinding[] {
  let insightCount = 0
  const kept: Finding[] = []
  for (const r of ranked) {
    if (r.finding.priorityClass === 'safety') {
      kept.push(r.finding) // never dropped — high-priority override
    } else if (r.finding.type === 'weight_recheck') {
      // CUL-3463: kept without taking a slot, so asking for a weigh-in never pushes out another
      // card (the gap warning ranks last and was the one to go).
      kept.push(r.finding)
    } else if (insightCount < cap) {
      kept.push(r.finding)
      insightCount++
    }
  }
  return kept.map((finding, i) => ({ finding, rank: i }))
}

// ── Phrasing prompt + payload (no raw logs — only the already-true finding) ───

export function phrasingPayload(finding: Finding, petName: string): Record<string, unknown> {
  if (finding.type === 'food_symptom_correlation') {
    return {
      insight_type: 'food_symptom_correlation',
      pet_name: petName,
      symptom: SYMPTOM_LABEL[finding.symptomType],
      protein: finding.protein,
      // B-351 slice 6 — the machine-readable cluster. A joint candidate is phrased
      // TEMPLATE-ONLY (index.ts) so this never actually reaches the model today; it is
      // sent anyway, with the matching PHRASING_SYSTEM rule, so that the payload can
      // never quietly become the reason a future routing change loses a member.
      proteins: finding.proteins,
      evidence_tier: finding.tier, // 'early' | 'established'
      window_hours: Math.round(finding.correlationWindowHours),
      matched_days: finding.matchedPairs,
      symptom_episodes: finding.symptomEventCount,
      relationship: 'associational', // the symptom TENDS TO FOLLOW the food; NOT causal
    }
  }
  if (finding.type === 'reflection') {
    return {
      insight_type: 'reflection',
      pet_name: petName,
      symptom: SYMPTOM_LABEL[finding.symptomType],
      count_this_week: finding.currentCount,
      count_last_week: finding.priorCount,
      direction: finding.direction, // 'flat' | 'improving' (never 'worsening' — suppressed upstream)
      relationship: 'descriptive_count', // a count we are noting — NOT a cause and NOT an all-clear
    }
  }
  if (finding.type === 'symptom_worsening') {
    // Template-only (index.ts), so this payload is never actually sent to the model;
    // kept for shape-correctness and parity with the other types.
    return {
      insight_type: 'symptom_worsening',
      pet_name: petName,
      symptom: SYMPTOM_LABEL[finding.symptomType],
      count_this_week: finding.currentCount,
      count_last_week: finding.priorCount,
      days_this_week: finding.currentDays,
      days_last_week: finding.priorDays,
      tier: finding.tier, // 'firm' | 'standard' | 'soft' — urgency register
      relationship: 'descriptive_count', // a frequency we are noting — NOT a cause
      severity: 'calm_safety_flag', // surface clearly, never reassure
    }
  }
  if (finding.type === 'symptom_burden') {
    // Engines v3 PR-14d (CUL-1410). validatePhrasing refuses every model sentence for this type, so
    // a model sentence never reaches the card; kept for shape-correctness and to
    // narrow the union for the intake_decline fallthrough below. Counts only, no cause.
    return {
      insight_type: 'symptom_burden',
      pet_name: petName,
      symptom: SYMPTOM_LABEL[finding.symptomType],
      count_this_week: finding.count,
      consecutive_days: finding.runDays,
      tier: finding.tier, // 'today' | 'soon'
      relationship: 'descriptive_count',
      severity: 'calm_safety_flag',
    }
  }
  if (finding.type === 'symptom_chronicity') {
    // Template-only (index.ts), so this payload is never actually sent to the model; kept
    // for shape-correctness and parity. Carries DURATION/RECURRENCE/COUNT only — no cause,
    // no mechanism, no severity verdict (§4.7). Also narrows the union so the intake_decline
    // fallthrough below stays well-typed.
    return {
      insight_type: 'symptom_chronicity',
      pet_name: petName,
      symptom: SYMPTOM_LABEL[finding.symptomType],
      // The key keeps its name; it carries the week count the sentence prints (CUL-1799), not the floor's.
      active_weeks: finding.episodeWeeks ?? finding.activeWeeks,
      window_weeks: Math.round(finding.windowDays / 7),
      episode_count: finding.episodeCount,
      span_days: finding.spanDays,
      tier: finding.tier, // 'firm' | 'standard' — duration-anchored urgency register
      relationship: 'descriptive_duration', // a recurrence over weeks we are noting — NOT a cause
      severity: 'calm_safety_flag', // surface clearly, never reassure
    }
  }
  if (finding.type === 'postprandial_timing') {
    // Template-only (index.ts), so this payload is never actually sent to the model;
    // kept for shape-correctness and parity. Deliberately carries TIMING ONLY — no food
    // form (§9.1: form stays in feedingFormsInEvidence for the vet report, never the claim).
    return {
      insight_type: 'postprandial_timing',
      pet_name: petName,
      symptom: SYMPTOM_LABEL[finding.symptomType],
      rapid_count: finding.rapidCount,
      eligible_count: finding.eligibleCount,
      window_minutes: finding.rapidWindowMinutes,
      including_last_two: finding.lastTwoEligibleRapid,
      relationship: 'associational_timing', // a timing pattern we are noting — NOT a cause, NOT a mechanism
    }
  }
  if (finding.type === 'timeofday_clustering') {
    // Template-only (index.ts), so this payload is never actually sent to the model; kept
    // for shape-correctness and parity. Carries the CLOCK BAND only — no mechanism, no cause.
    return {
      insight_type: 'timeofday_clustering',
      pet_name: petName,
      symptom: SYMPTOM_LABEL[finding.symptomType],
      cluster_count: finding.clusterCount,
      eligible_count: finding.eligibleCount,
      cluster_start_local_hour: finding.clusterStartLocalHour,
      cluster_window_hours: finding.clusterWindowHours,
      relationship: 'associational_timing', // a clock pattern we are noting — NOT a cause, NOT a mechanism
    }
  }
  if (finding.type === 'empty_stomach_timing') {
    // Signals v2 (CUL-7). Template-only, so never sent to the model; kept for shape-parity. Carries
    // TIMING ONLY (no food form — forms ride feedingFormsInEvidence into the vet report, §9.1).
    return {
      insight_type: 'empty_stomach_timing',
      pet_name: petName,
      symptom: SYMPTOM_LABEL[finding.symptomType],
      long_count: finding.longCount,
      eligible_count: finding.eligibleCount,
      long_gap_hours: finding.longGapHours,
      including_last_two: finding.lastTwoEligibleLong,
      long_after_refusal_count: finding.longAfterRefusalCount,
      relationship: 'associational_timing', // a timing pattern we are noting — NOT a cause, NOT a mechanism
    }
  }
  if (finding.type === 'timing_story') {
    // Signals v2 (CUL-7) — the merged ⑤ + L1 card. Template-only; both phenotypes' counts, timing only.
    return {
      insight_type: 'timing_story',
      pet_name: petName,
      symptom: SYMPTOM_LABEL[finding.symptomType],
      rapid_count: finding.rapid.count,
      long_count: finding.long.count,
      long_after_refusal_count: finding.long.afterRefusalCount,
      eligible_count: finding.eligibleCount,
      window_minutes: finding.rapidWindowMinutes,
      long_gap_hours: finding.longGapHours,
      relationship: 'associational_timing', // two timing patterns we are noting — NOT a cause, NOT a mechanism
    }
  }
  if (finding.type === 'trial_response') {
    // Signals v2 (CUL-8) — template-only (index.ts), so never actually sent to the model; kept for
    // shape-parity. Carries the COUNTS + day-count ONLY — there is deliberately NO verdict/direction
    // field asking the model to judge the trial (the reader sees which count is higher; the copy
    // never says). relationship is a descriptive count comparison, never a cause and never a verdict.
    return {
      insight_type: 'trial_response',
      pet_name: petName,
      trial_day_number: finding.trialDayNumber,
      target_duration_days: finding.targetDurationDays,
      pooled_trial_count: finding.pooledTrialCount,
      pooled_baseline_count: finding.pooledBaselineCount,
      baseline_window_days: finding.baselineWindowDays,
      relationship: 'descriptive_count', // a count comparison we are noting — NOT a cause, NOT a verdict
    }
  }
  if (finding.type === 'gap_shortening') {
    // Signals v2 (CUL-10) — template-only (index.ts), so never actually sent to the model; kept for
    // shape-parity, and explicit so it never falls through to the intake_decline default below. Carries
    // the GAPS + median ONLY — no verdict/direction field asking the model to judge the trend (the
    // numbers state the shortening; the copy never says "worsening"). Descriptive count, never a cause.
    return {
      insight_type: 'gap_shortening',
      pet_name: petName,
      symptom: SYMPTOM_LABEL[finding.symptomType],
      recent_gaps_hours: finding.recentGapsHours,
      median_gap_hours: finding.medianGapHours,
      episode_count: finding.episodeCount,
      relationship: 'descriptive_count', // inter-episode gaps we are noting — NOT a cause, NOT a verdict
    }
  }
  if (finding.type === 'weight_loss') {
    // Engines v3 PR-19 (CUL-1413). validatePhrasing refuses every model sentence for this type, so
    // this payload is never used; kept for shape-correctness and to narrow the union for the
    // intake_decline fallthrough below. Readings only, in pounds; no percentage, no cause.
    return {
      insight_type: 'weight_loss',
      pet_name: petName,
      latest_lb: kgToLbsNum(finding.latest.kg),
      earlier_lb: kgToLbsNum(finding.highBefore.kg),
      tier: finding.tier,
      relationship: 'descriptive_readings',
      severity: 'calm_safety_flag',
    }
  }
  if (finding.type === 'weight_recheck') {
    // Template-only: never sent. Kept for shape-parity and to narrow the union.
    return {
      insight_type: 'weight_recheck',
      pet_name: petName,
      latest_lb: kgToLbsNum(finding.latest.kg),
      earlier_lb: kgToLbsNum(finding.highBefore.kg),
      relationship: 'descriptive_readings',
    }
  }
  if (finding.type === 'incident_red_flag') {
    // Template-only (index.ts), so this payload is never actually sent to the model; kept for
    // shape-correctness and parity. Carries the visible FLAG + recency only — no cause, no
    // diagnosis, no severity verdict beyond the calm safety-flag marker.
    return {
      insight_type: 'incident_red_flag',
      pet_name: petName,
      incident: INCIDENT_NOUN[finding.incidentType],
      flags: finding.flags, // ('blood' | 'foreign_material')[]
      flagged_incident_count: finding.flaggedIncidentCount,
      tier: finding.tier ?? null, // PR-30a: a new-rule call's tier, or null (the shipped ask)
      relationship: 'visible_finding', // what the photo showed — NOT a cause, NOT a diagnosis
      severity: 'calm_safety_flag', // surface clearly, route to vet, never reassure
    }
  }
  return {
    insight_type: 'intake_decline',
    pet_name: petName,
    // 'refused_then_vomited' (I5) and 'sustained_refusal' never reach the model: template-only (index.ts).
    trigger: finding.trigger, // 'consecutive_low' | 'refused_normal_food'
    species: finding.species,
    days_eating_less: finding.daysBelowBaseline,
    refused_food: finding.refusedFoodLabel,
    severity: 'calm_safety_flag', // surface clearly, never reassure, never "picky"
  }
}

export const PHRASE_TOOL = {
  name: 'phrase_insight',
  description:
    'Return the single owner-facing sentence for this already-verified pet-health insight.',
  input_schema: {
    type: 'object',
    properties: {
      sentence: {
        type: 'string',
        description: 'One warm, plain-language sentence for the pet owner. No exclamation marks.',
      },
    },
    required: ['sentence'],
  },
}

export const PHRASING_SYSTEM =
  'You write one sentence of copy for Nyx, a calm pet-health app. You are given ONE ' +
  'already-verified finding about a specific pet, as structured JSON. Your only job is to ' +
  'phrase it as a single, warm, plain-language sentence for the owner. You do NOT decide ' +
  'whether the finding is true — it already is. You may not add any fact, number, food, ' +
  'symptom, cause, or reassurance that is not in the JSON. Hard rules: ' +
  '(1) Use the pet\'s name; address the owner as "you". ' +
  '(2) Plain language, never clinical jargon (say "vomiting" not "emesis", "loose stool" not "diarrhea"). ' +
  '(3) No exclamation marks. Calm, never alarming, never cute. Exactly one sentence. ' +
  '(4) For a food_symptom_correlation: ASSOCIATIONAL ONLY — say the symptom "tends to follow" ' +
  'meals with the protein. NEVER say or imply the food causes, triggers, or is responsible for the ' +
  'symptom, and never call it an allergy or intolerance. If evidence_tier is "early", say it is an ' +
  'early pattern worth keeping an eye on. If "proteins" holds MORE THAN ONE protein, they are always ' +
  'fed together and cannot be told apart: name EVERY one of them, never single one out and never ' +
  'leave one unmentioned, and close by saying that feeding one without the other would tell them ' +
  'apart. ' +
  '(5) For an intake_decline: surface it calmly and clearly and point toward keeping an eye on it ' +
  'and a word with the vet. The one exception is the floor: a cat with no meal rated Most or All in ' +
  `the last 24 hours gets the plain words "${FLOOR_ASK.inline}", never a softer ask. ` +
  'NEVER reassure, NEVER say the pet is fine/okay/healthy, NEVER call the ' +
  'pet "picky" or frame eating less as fussiness. ' +
  '(6) For a reflection: state the COUNT of episodes this week and compare it to last week as a plain ' +
  'fact — "about the same as last week" when direction is "flat", "fewer than last week" when ' +
  '"improving". It is DESCRIPTIVE ONLY: NEVER suggest or imply a cause, and NEVER reassure — do not say ' +
  'the pet is fine/okay/healthy/all clear, and never imply that fewer or unchanged symptoms mean the pet ' +
  'is well. It is a count you are noting together, not a verdict. ' +
  '(7) VISITS, CARE AND TREATMENTS (Ask\'s rule 10, shared): a vet visit, a medication or a diet ' +
  'may appear only as a DATED FACT beside a COUNT that is in the JSON (in the shape "Since the {date} visit, ' +
  '{n} vomiting episodes are logged."). NEVER describe a concern as handled or held: do not say it is ' +
  'under control, covered, in the vet\'s hands, taken care of, dealt with, resolved, or that there is ' +
  'nothing more to do. NEVER credit a treatment with an effect: do not say a medication, diet or visit ' +
  'is helping or working, or that a symptom settled, eased or calmed since it started. ' +
  'Call phrase_insight with your one sentence.'
