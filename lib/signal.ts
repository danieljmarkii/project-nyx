// AI Signal — client cache read + async regeneration (B-045 Step 3).
//
// The home Signal surface is CACHE-ONLY: it reads the ordered findings set that
// the generate-signal Edge Function wrote to ai_signals (migration 015). The home
// NEVER makes a live LLM call on open (spec §2 hard rule). Regeneration is async
// and happens off the render path:
//   - daily-expiry — the hook kicks a regen when the cached row is past expires_at
//   - debounced-after-log — a new event/meal schedules a single regen (below)
// In both cases the screen shows the last cached set (or the building/stale state)
// meanwhile; the regen updates the cache and the next cache read picks it up.
//
// This file is the I/O half (supabase reads + the regen invoke + the debounce
// timer). The pure, owner-facing copy + display-state logic lives in ./signalCopy
// so it can be unit-tested offline.

import { supabase } from './supabase';
import { useSyncStore } from '../store/syncStore';
import { syncPendingEvents, syncPendingMeals } from './sync';
import { countRecordGaps } from './db';
import { readNearBuild } from './readCopy';
import { visitMovedNearBuild } from './vetVisits';
import { clearSignalUnseen, markSignalUnseen, readSignalUnseenToken, visitPushInFlight } from './signalUnseen';
import { currentSignOutEpoch } from './signOutEpoch';
import { raises, readEntries } from './signalEntry';
import { compareStarts, holdsWarning, rowAsk, startsAhead, withWarningsBeside } from './signalKept';
import { sameWarning } from './sameDecline';
import { NO_GOOD_MEAL_HOURS } from './warningClock';

// ── Client mirror of the cached finding shape ────────────────────────────────
// The jsonb column ai_signals.findings is the contract. These types mirror the
// fields the home renders from supabase/functions/generate-signal/{detection,
// phrasing}.ts (RankedFinding → CachedFinding). Mirrored, not imported, so the RN
// bundle never pulls in the Deno detection module. Source of truth for the full
// shape: detection.ts; keep these in sync if a rendered field is added there.

export type InsightType =
  | 'food_symptom_correlation'
  | 'intake_decline'
  | 'reflection'
  | 'symptom_worsening'
  // Engines v3 PR-14d (CUL-1410) — absolute burden, the safety card that needs no earlier week.
  | 'symptom_burden'
  | 'symptom_chronicity'
  | 'postprandial_timing'
  | 'timeofday_clustering'
  | 'incident_red_flag'
  // EN-8 (CUL-1414): a drop between two weigh-ins, behind the server's engines_v3_en8.
  | 'weight_loss'
  // CUL-3463: a drop on one weigh-in, a plain request for a second. Never a warning.
  | 'weight_recheck'
  // Signals v2 (B-755) — the decomposed timing lanes. `empty_stomach_timing` is L1's lone
  // card (CUL-7); `timing_story` is the merged ⑤+L1 A2 card (CUL-12); `trial_response` is the
  // event-driven trial card (L2, CUL-8/CUL-13). GA'd (CUL-548): the client renders these
  // whenever the payload carries them; the server's B-777 eligibility gate governs whether an
  // account's payload carries one (until GA-3). The G10 unknown-type contract still protects a
  // future lane merged ahead of its renderer.
  | 'empty_stomach_timing'
  | 'timing_story'
  | 'trial_response'
  // CUL-786 — the labeled stand-down marker. Not a detector output: minted by the engine's
  // shell when a chronicity course goes quiet on its recency floor. See StoodDownMarker.
  | 'stood_down';
export type PriorityClass = 'safety' | 'insight';
export type EvidenceTier = 'early' | 'established';
// W1 (CUL-676 PR-3a): cough + sneeze join the CLIENT mirror before the engine learns them
// (HR-2 release-order asymmetry) — the union carries every W1 leaf so a later engine config
// flip needs no client cut. A payload can still outrun an installed build's union (a future
// wave's type on an old build), which is why every label read goes through symptomWord().
export type SignalSymptomType =
  | 'vomit' | 'diarrhea' | 'itch' | 'scratch' | 'skin_reaction' | 'cough' | 'sneeze';
// The visible red-flag kinds a per-incident photo read can surface (B-340). Mirror of
// IncidentFlagKind in detection.ts; blood before foreign_material is the engine's stable order.
export type IncidentFlagKind = 'blood' | 'foreign_material';
// Mirror of detection.ts IncidentCategory — the coarse family a per-incident red flag belongs to.
// Stool ('stool_normal' + 'diarrhea' server-side) collapses to 'stool' with a NEUTRAL noun, so a
// blood flag on a formed stool never reads as "loose stool". Picks the owner-facing noun only.
export type IncidentCategory = 'vomit' | 'stool';
// `refused_then_vomited` (I5, Engines v3 PR-30s): a cat that vomited minutes after turning down a
// bowl on two days. Server-emitted only under `engines_v3_en5`; every switch on the trigger in THIS
// build names it. A build from before PR-30s does not know it and falls through to the
// consecutive-low copy ("Eating less than usual"), so the key may not flip for an account still on
// such a build (adversarial pass D4; the condition is on CUL-1725).
// `sustained_refusal` (CUL-2394): no rated meal eaten well since a cat's last good meal a day or more
// ago, or in a dog's last three days. A build from before it falls through to the consecutive-low
// copy, as I5 did; that copy still raises the card.
export type IntakeDeclineTrigger = 'consecutive_low' | 'refused_normal_food' | 'refused_then_vomited' | 'sustained_refusal';

/** Mirror of detection.ts SustainedRefusalFacts. Counts over the named window, never a rate. */
export interface SustainedRefusalFacts {
  meals: number;
  refused: number;
  picked: number;
  /** Rated "ate some"; absent on a cache written before CUL-2404 (a), read as 0. */
  some?: number;
  days: number;
  windowHours: number;
  /** The window opens at a meal eaten well (CUL-2394). Absent on a cache from before the field. */
  opensAtGoodMeal?: boolean;
  /** Refused meals in a row, ending at the last one rated (CUL-2394). Absent on an older cache. */
  refusedRun?: number;
  firstIso: string;
  /** Absent on a pre-CUL-2404 cache: the window ended at now. */
  endIso?: string;
  endLocalDay?: string;
  anchoredToLastRating?: boolean;
}

/** Mirror of detection.ts RefusedThenVomitedFacts (I5). A count over a named population, never a
 *  rate: absence says nothing, so no surface ever prints a zero of it. */
export interface RefusedThenVomitedFacts {
  episodeCount: number;
  dayCount: number;
  firstIso: string;
  /** The first onset's day in the owner's zone (YYYY-MM-DD), the date every line prints. */
  firstLocalDay: string;
  windowMinutes: number;
}
export type ReflectionDirection = 'flat' | 'improving';
export type WorseningTrigger = 'more_episodes' | 'more_days';
export type WorseningTier = 'firm' | 'standard' | 'soft';
// Chronicity urgency register (⑦, B-182) — duration-anchored, resolved in the engine
// (firm = ≥6-week span OR firm-inherited from a suppressed same-symptom ④). No 'soft':
// a symptom recurring for ≥3 weeks always points at the vet (§4.6).
export type ChronicityTier = 'standard' | 'firm';

// ── SR-4 additive payload facts (B-721) ───────────────────────────────────────
// The two decoration facts generate-signal attaches POST-detection (SR-4, #615) and
// the client consumes in SR-5. Both are OPTIONAL on the mirror for the same reason the
// slice-6 protein cluster is: `ai_signals.findings` is a cache with a 24h TTL, so after
// SR-4 deploys the client still reads rows written by the PREVIOUS deployment, which
// carry neither field. Every consumer must render byte-identically when they're absent
// (which is also the flag-off contract, FR-FLAG-2). Source of truth: detection.ts
// MedOnBoardContext / ReflectionDensity — keep in sync.

// Medication-on-board context (§5.4) — a nameable drug with ≥1 administered dose in the
// finding's context window. Attached to correlation + timing findings only; the client
// composes the §9 line ("During an active {drug} course — {n} doses logged.") around it.
export interface MedOnBoardContext {
  /** Owner-facing drug name (regimen drug_name preferred, else library brand/generic). Non-empty, VERBATIM owner text. */
  drugLabel: string;
  /** Administered on-board doses of this drug in the context window (missed/refused excluded). ≥1. */
  doseCount: number;
}

// Reflection logging-density comparison (§3.3) — the week-over-week "days-with-any-log"
// counts + whether they are comparable enough to trust a FALLING reflection's
// comparison. When `comparable` is false the server already withheld the "down from N"
// clause from the sentence (templateReflection); the client discloses WHY in the expand.
// Attached to reflection findings only.
export interface ReflectionDensity {
  /** Whether the two weeks' logging density is comparable enough to trust a falling comparison (§3.3). */
  comparable: boolean;
  /** Distinct UTC days carrying ANY logged event in the CURRENT window ("{a} this week"). */
  currentLoggingDays: number;
  /** Distinct UTC days carrying ANY logged event in the PRIOR window ("{b} last"). */
  priorLoggingDays: number;
}

// v1.1-b (CUL-787, fold spec §0 DF-9(b)) — the counted 4-week halves of the chronicity
// finding's own lookback, so the change an easing course shows can be said INSIDE the
// safety card's expand + phone script. The reflection lane is muted while any symptom is
// chronic (the engine's §4.4 valve), and this is the register that replaces F2's second
// calm card — never a card of its own, nothing on the face or in the sentence (§3.5).
// Both halves always carried (S2); `comparable` reuses the §3.3 density rule and only
// chooses which disclosure line sits beside a FALLING pair — a rising pair is never gated.
// Mirror of detection.ts ChronicityCompare — keep in sync. Attached to chronicity only.
export interface ChronicityCompare {
  /** Days per half (the lookback / 2 — 28) — the "{n} weeks" each half is labelled with. */
  halfDays: number;
  /** Collapsed episodes in the recent half [now − halfDays, now). */
  recentCount: number;
  /** Collapsed episodes in the prior half [now − 2·halfDays, now − halfDays). */
  priorCount: number;
  /** Distinct UTC days carrying any logged event in the recent half. */
  recentLoggingDays: number;
  /** Distinct UTC days carrying any logged event in the prior half. */
  priorLoggingDays: number;
  /** Whether the two halves were logged with comparable density (§3.3 — the SR-4 rule). */
  comparable: boolean;
}

// EN-10's context lines (Engines v3 PR-22 server, PR-38 client; docs/nyx-care-state-requirements.md
// §5). A window, the count of the finding's sign in it and the days with anything logged, beside a
// visit, a diet trial or a medication course. The server composes `text` deterministically (no
// model ever phrases it) and has already withheld every zero the §5.1 rules forbid, so the client
// RELAYS the sentence and never recomposes one from the numbers. Mirror of detection.ts
// CareContextLine. OPTIONAL on each line-bearing finding: absent while `engines_v3_en10` is off,
// on a cache written before PR-22, and wherever no line applies. Read through
// `careContextLinesOf` (lib/careContext.ts), never off the field directly.
export interface CareContextLine {
  kind: 'course' | 'trial' | 'visit';
  /** The DATE the window hangs on: the course start, the trial start or the visit day. */
  anchorOn: string;
  /** Days in the window. */
  days: number;
  /** Null when the line states no count (a withheld zero, or a window the read does not reach). */
  count: number | null;
  loggedDays: number | null;
  /** The owner's name for the drug, on a course line only. */
  drugLabel?: string;
  text: string;
}

export interface CorrelationFinding {
  type: 'food_symptom_correlation';
  priorityClass: 'insight';
  tier: EvidenceTier;
  symptomType: SignalSymptomType;
  /**
   * Owner-facing LABEL, never a key: one protein (`chicken`) or a whole collinearity
   * cluster named together (`chicken and duck`). See detection.ts CorrelationFinding
   * for why the joint case is carried in this field rather than a representative — the
   * short version is that a reader which knows nothing about clusters must still name
   * every implicated protein, so it can never exonerate one by omission.
   */
  protein: string;
  /**
   * The candidate's protein cluster — canonical keys, ascending (B-351 slice 6).
   *
   * OPTIONAL ON PURPOSE. `ai_signals.findings` is a cache with a 24h TTL, so after this
   * ships the client will read rows written by the PREVIOUS deployment of
   * generate-signal, which had no such field. Every consumer must therefore fall back
   * to `[protein]` rather than assume the array — see `proteinCluster`.
   */
  proteins?: string[];
  /** `proteins.length > 1` — statistically inseparable in this pet's logged diet. */
  jointCandidate?: boolean;
  /** Which resolving action the engine authorised for a joint candidate. Mirrors
   *  detection.ts; absent on a pre-slice-6 cached row (which is never joint anyway). */
  jointGuidance?: 'feed_apart' | 'ask_vet' | null;
  matchedPairs: number;
  symptomEventCount: number;
  correlationWindowHours: number;
  /** SR-4 (§5.4) — medication on board in the context window; absent otherwise (old cache / no course). */
  medContext?: MedOnBoardContext;
}

// Per-incident visual red flag (B-340) — the SAFETY-class lane that elevates a blood /
// foreign-material flag from a photo the owner logged of a symptom onto the Home Signal, where
// "safety insights always lead" (Principle 3). Derived server-side from the owner-editable
// structured fields (override-aware by construction), so an owner clearing the field clears the
// card. ESCALATE-ON-PRESENCE, NEVER REASSURE (clinical-guardrails): it fires on the PRESENCE of a
// visible flag and routes to the vet; its absence is silence, never an all-clear. The main card
// sentence is the server template (templateIncidentRedFlag); the client composes the sample line +
// tap-to-expand evidence around it (lib/signalCopy.ts). Ranks at the TOP of the safety band.
// Mirror of detection.ts IncidentRedFlagFinding (rendered fields). incidentType is the coarse
// family ('vomit' B-340 / 'stool' B-364) — the same InsightType + renderer serve both; the
// category only picks the noun. The server emits at most one finding per family (a bloody vomit AND
// a bloody stool render as two cards — distinct nouns, keyed by `${type}-${rank}`, neither dropped).
export interface IncidentRedFlagFinding {
  type: 'incident_red_flag';
  priorityClass: 'safety';
  incidentType: IncidentCategory;
  flags: IncidentFlagKind[];
  mostRecentFlaggedIso: string;
  flaggedIncidentCount: number;
  windowDays: number;
  /** Engines v3 PR-30a (CUL-1511): the family's loudest NEW-RULE call. Present ⇒ the ask is the
   *  tier-word map's words; absent ⇒ the shipped "worth a call to your vet". Mirror of detection.ts. */
  tier?: 'call_now' | 'call_today';
  /** The most recent read at `tier`: the read whose words the ask is. Present exactly when `tier` is. */
  tierIso?: string;
  /** A later read saying call today, under an older read's call now: its occurred_at. */
  laterCallTodayIso?: string;
  /** Engines v3 PR-30c (CUL-1739): when the card's call was last SAID (the later of its event and
   *  its read's last write). The phone dates a call now a day after this; absent keeps "now". */
  tierReadIso?: string;
  /** PR-30c (ruling 2a's rank half): under a call now, when the family's call today was last said.
   *  Ranks the banner only, never a word. Mirror of detection.ts. */
  callTodaySaidIso?: string;
  /** Present when no photo flagged anything and a read's call is the whole card: then `flags` is
   *  empty, the count is the CALLED reads', and the date is `tierIso`. The card never says where
   *  the call came from (the row cannot tell). Never present without `tier`. */
  callOnly?: true;
  /** CUL-2232: the owner's calendar day (YYYY-MM-DD) of each dated instant, stamped by the engine
   *  from the stored timezone so the server sentence names the owner's day. Absent without a zone
   *  or on an older cache; the phone dates from the instants in its own zone either way. */
  mostRecentFlaggedLocalDay?: string;
  tierLocalDay?: string;
  laterCallTodayLocalDay?: string;
}

export interface IntakeDeclineFinding {
  type: 'intake_decline';
  priorityClass: 'safety';
  trigger: IntakeDeclineTrigger;
  species: 'dog' | 'cat' | 'other';
  daysBelowBaseline: number;
  refusedFoodLabel: string | null;
  ratedMealsConsidered: number;
  /** I5: on a `refused_then_vomited` card it is the claim; on the other two it is the card's extra
   *  line. Absent on every cache written without `engines_v3_en5`. */
  refusedThenVomited?: RefusedThenVomitedFacts;
  /** The floor's counts: present on a `sustained_refusal` card and only there. */
  sustainedRefusal?: SustainedRefusalFacts;
  /** CUL-2424: the engine's refusal fact. On a `consecutive_low` card, true when every recent
   *  rated meal was refused, so the card says "refused", never "eating less". Absent on a cache
   *  written before the engine set it, and on every other trigger. Read through `intakeAllRefused`. */
  allRefused?: boolean;
  /** CUL-2680: the latest certainly-watched meal rated Most or All (ISO), or null: D3's anchor,
   *  which `intakeMeetsCatFloor` re-checks by the clock. Absent on a cache from before the field. */
  lastGoodMealIso?: string | null;
  /** CUL-2680: D3 when the engine ran (no meal rated Most or All in 24 h). Read through
   *  `intakeMeetsCatFloor`. Absent on a cache from before the field. */
  noGoodMeal24h?: boolean;
}

// Reflection (③, B-051) — descriptive symptom-count trend, no causal/wellness
// claim. Renders only for a flat or improving (falling) trend; ranks below safety
// and below correlations. Mirror of detection.ts ReflectionFinding (rendered fields).
export interface ReflectionFinding {
  type: 'reflection';
  priorityClass: 'insight';
  symptomType: SignalSymptomType;
  currentCount: number;
  priorCount: number;
  direction: ReflectionDirection;
  windowDays: number;
  /** SR-4 (§3.3) — week-over-week logging density; absent otherwise (old cache / unparseable now). */
  density?: ReflectionDensity;
}

// Symptom-frequency worsening (④) — the SAFETY-class counterpart to reflection: a
// rising symptom trend (more episodes, or the same count spread across more days)
// that detector ③'s worsening gate suppresses. Descriptive frequency, never causal,
// never reassuring; leads the surface (below intake-decline). Mirror of detection.ts
// SymptomWorseningFinding (rendered fields). `tier` drives the copy urgency register.
export interface SymptomWorseningFinding {
  type: 'symptom_worsening';
  priorityClass: 'safety';
  symptomType: SignalSymptomType;
  currentCount: number;
  priorCount: number;
  currentDays: number;
  priorDays: number;
  trigger: WorseningTrigger;
  tier: WorseningTier;
  windowDays: number;
  /** CUL-989 / CUL-1575 — the engine read an incomplete record, so every count here is a floor
   *  ("at least N") and the engine's sentence drops its comparing clause. Absent on a complete
   *  read. Mirrors detection.ts FindingBase.countIsFloor. */
  countIsFloor?: true;
}

// Absolute symptom burden (Engines v3 PR-14d, CUL-1410; the critique's GAP-5) — the SAFETY card
// for a high count with NO earlier week to compare to: 4+ vomits in 7 days, or a vomit on 3+
// consecutive local days. Vomit only. A count and a run of days, never causal, never a severity
// verdict, never reassures; ranks below intake-decline and above chronicity. On Home it replaces
// a same-sign ④ card (the server drops it: one card per sign per week). Mirror of detection.ts
// SymptomBurdenFinding (rendered fields; the server-only `associationalOnly` marker is omitted).
// `tier` is the ask: 'today' = "worth a call to your vet today", 'soon' = "worth booking a vet
// visit soon" (④'s firm ask, so the replacement never asks for less).
export type BurdenTier = 'today' | 'soon';
export interface SymptomBurdenFinding {
  type: 'symptom_burden';
  priorityClass: 'safety';
  symptomType: SignalSymptomType;
  /** Vomits in the window, re-logs within 60 s collapsed. */
  count: number;
  /** Distinct local days in the window with a vomit. */
  days: number;
  /** The run of consecutive local days the card states. */
  runDays: number;
  /** Local days since that run's last day (0 = it includes today). */
  daysSinceRunEnd: number;
  countArm: boolean;
  persistenceArm: boolean;
  tier: BurdenTier;
  windowDays: number;
  /** CUL-989 / CUL-1575 — the engine read an incomplete record: the count and the run are floors
   *  ("at least N", as the engine's sentence says). Mirrors detection.ts FindingBase.countIsFloor. */
  countIsFloor?: true;
}

// Symptom chronicity / persistence (⑦, B-182) — the SAFETY-class lane that fires on
// DURATION + sustained burden + still-ongoing, orthogonal to ④'s week-over-week delta.
// It states the sentence the engine never said: "this has been going on for weeks and is
// not resolving." Descriptive duration/recurrence, never causal, never a severity verdict,
// never reassures; leads the surface (below intake-decline, above ④ — §5). Mirror of
// detection.ts SymptomChronicityFinding (rendered fields). `tier` drives the copy urgency
// register. The server-only `associationalOnly: true` marker is intentionally omitted (it is
// a phrasing-layer guardrail flag, not a rendered field — matching the ⑤/⑥ mirrors).
export interface SymptomChronicityFinding {
  type: 'symptom_chronicity';
  priorityClass: 'safety';
  symptomType: SignalSymptomType;
  episodeCount: number;
  spanDays: number;
  /** The engine's FLOOR measure (greedy 7-day packing). It can read lower than the weeks a reader
   *  counts, so copy prints a week count only through `chronicityWeeks` (lib/signalCopy.ts). */
  activeWeeks: number;
  /** CUL-1799 — the week count the sentence says, never below `activeWeeks`. Optional because
   *  findings cached before that engine version lack it. Mirrors detection.ts. */
  episodeWeeks?: number;
  symptomDays: number;
  daysSinceLastEpisode: number;
  firstOnsetIso: string;
  tier: ChronicityTier;
  windowDays: number;
  /** §9 cough↔vomit adjacency (CUL-676) — set by the engine's composition layer on the
   *  LEADING chronicity finding when this pet has both a chronic cough and a chronic
   *  vomiting course. Optional because every cached finding written before that engine
   *  version lacks it, and because most findings will never carry it. */
  coughVomitAdjacent?: true;
  /** v1.1-b (CUL-787) — the counted 4-week halves of this finding's lookback (expand + phone
   *  script only). Optional because every finding cached before that engine version lacks it,
   *  and an old cache renders exactly the pre-v1.1-b card. */
  compare?: ChronicityCompare;
  /** EN-10 (PR-38) — the visit, trial and course lines; absent otherwise (flag off / old cache / none apply). */
  careContext?: CareContextLine[];
  /** CUL-989 / CUL-1575 — the engine read an incomplete record, so every count here is a floor
   *  ("at least N") and the engine's sentence drops its comparing clause. Absent on a complete
   *  read. Mirrors detection.ts FindingBase.countIsFloor. */
  countIsFloor?: true;
}

// The labeled stand-down (CUL-786 — Signal fold v1.1-a; spec §0 DF-9(a)). NOT a finding: a
// marker the engine's shell mints when a chronicity course stopped firing on its recency floor
// (14 days; 28 for cough) with logging held across the gap, so the card can SAY it stood down
// instead of vanishing — "reassurance-by-absence wearing an honesty costume" (Dr. Chen). It
// rides the `findings` array so it occupies the card's former slot, but it is 'insight' class
// (never leads, never a rail, never the cross-pet banner) and every consumer other than the
// one-line renderer skips it via `isStoodDown`. The server composes `text` (Dr. Chen's line,
// template-only); the client renders that text and nothing else. Mirror of standDown.ts
// StoodDownMarker (rendered fields). Expires on the client STOOD_DOWN_TTL_DAYS after
// `stoodDownAt` even if the cache never regenerates — the one place a clock is read here,
// because the spec's bound is "seven days pass".
export interface StoodDownMarker {
  type: 'stood_down';
  priorityClass: 'insight';
  symptomType: SignalSymptomType;
  /** The recency floor that fired, in days — the "in 14 days" of the line. */
  recencyDays: number;
  /** The tier the card LAST carried — decides which conditional ask survived. */
  tier: ChronicityTier;
  /** ISO-8601 UTC of the most recent logged episode. */
  lastEpisodeIso: string;
  /** ISO-8601 UTC of the regen that minted the marker. */
  stoodDownAt: string;
  /** The rank the chronicity card held before it stood down. */
  formerRank: number;
}

// The marker's helpers (`isStoodDown`, `stoodDownExpired`, STOOD_DOWN_TTL_DAYS) live in
// lib/signalCopy.ts: this module imports the live supabase client, and the Signal surface's
// component tests render against the pure copy module.

// Rapid post-prandial timing (⑤, B-078) — a descriptive count of timed vomiting
// episodes that happened within `rapidWindowMinutes` of eating, over an explicit
// eligible denominator. ASSOCIATIONAL/anamnesis only: the owner surface names TIMING,
// never a food/cause/mechanism (§9.1/§9.2). An 'insight' (cap-subject), ranked below
// safety and below correlations. Mirror of detection.ts PostprandialTimingFinding
// (rendered fields). `feedingFormsInEvidence` is carried for the Step-9 vet report; the
// owner copy does not render it (§9.1).
export interface PostprandialTimingFinding {
  type: 'postprandial_timing';
  priorityClass: 'insight';
  symptomType: SignalSymptomType;
  rapidCount: number;
  eligibleCount: number;
  totalEpisodes: number;
  rapidWindowMinutes: number;
  lastTwoEligibleRapid: boolean;
  medianMinutesSinceFeeding: number;
  feedingFormsInEvidence: string[];
  windowDays: number;
  /** SR-4 (§5.4) — medication on board in the context window; absent otherwise (old cache / no course). */
  medContext?: MedOnBoardContext;
  /** Real-time distribution (Option A — docs/nyx-postprandial-receipt-requirements.md §5).
   *  Every timed-eligible episode's minutes-since-nearest-feeding (in- and out-of-window), so the
   *  client can plot the true distribution instead of an even-spread. Length === eligibleCount.
   *  Additive-optional (the medContext pattern above): absent on a row cached before the payload
   *  shipped ⇒ the even-spread `dotLaneModel` fallback renders, byte-identical to today. */
  eligibleMinutes?: number[];
  /** The detector's judgment that "minutes since feeding" is meaningful for this pet/window (§7).
   *  false/undefined ⇒ the gated split (fail-safe: only an explicit `true` clears the gate). Ships
   *  together with `eligibleMinutes`; its exact predicate is validation-gated (§7). */
  timingReliable?: boolean;
  /** EN-10 (PR-38) — the visit, trial and course lines; absent otherwise (flag off / old cache / none apply). */
  careContext?: CareContextLine[];
}

// Time-of-day clustering (⑥, B-079) — a descriptive count of witnessed vomiting episodes
// that fall in one band of the pet's LOCAL day, over an explicit witnessed denominator.
// ASSOCIATIONAL/anamnesis only: names a clock band, never a cause or mechanism (§4.5). An
// 'insight' (cap-subject), ranked below safety and below correlations, and MUTUALLY
// EXCLUSIVE with ⑤ (⑤ wins — §4.4). Mirror of detection.ts TimeOfDayClusteringFinding
// (rendered fields). `timezone` is carried so the Step-9 vet report can render the clock
// band in the pet's local time; owner copy renders the local band words, not the raw zone.
// TRUST & SAFETY (B-085): the raw IANA zone is coarse-location-adjacent — it is engine
// input only and must NOT be rendered verbatim into the vet report or any share surface.
// When Step 9 resumes, derive the band words from it and drop the zone string; never print
// 'America/New_York'. The server-only `associationalOnly: true` marker
// is intentionally omitted — like the ⑤ and correlation mirrors, it is a phrasing-layer
// guardrail flag, not a rendered field, so the client mirror carries only what it renders.
export interface TimeOfDayClusteringFinding {
  type: 'timeofday_clustering';
  priorityClass: 'insight';
  symptomType: SignalSymptomType;
  clusterStartLocalHour: number;
  clusterWindowHours: number;
  clusterCount: number;
  eligibleCount: number;
  totalEpisodes: number;
  timezone: string;
  windowDays: number;
  /** SR-4 (§5.4) — medication on board in the context window; absent otherwise (old cache / no course). */
  medContext?: MedOnBoardContext;
  /** EN-10 (PR-38) — the visit, trial and course lines; absent otherwise (flag off / old cache / none apply). */
  careContext?: CareContextLine[];
}

// ── L3 photo-record composition (Signals v2 / B-755 / CUL-9 §2 L3) ────────────
// Additive photographed-content EVIDENCE decorated onto a vomit timing finding
// POST-detection (never a finding type, never a fire gate). PRESENT-ONLY by
// construction: a field is attached ONLY when its `count` ≥ 1, so a zero is
// SILENCE, never "0 of N" — hair especially never reassures (G4). Each field's
// `denominator` is "reads that answered this question" (yes|no), never the raw
// episode count. Mirror of detection.ts PhotoComposition / PhotoCompositionField
// (rendered fields); OPTIONAL on the finding for the cache-tolerance reason the
// medContext block above documents (an old cached row carries neither).
export interface PhotoCompositionField {
  /** Photographed-and-analyzed episodes whose completed read AFFIRMS the marker (`yes`). ≥1 when present. */
  count: number;
  /** Reads that returned a definite yes OR no on this marker. Always ≥ count, ≥1 when the field is present. */
  denominator: number;
}
export interface PhotoComposition {
  /** Recognizable/partially-digested food in the LONG band (empty_stomach_timing / timing_story only). */
  retainedFood?: PhotoCompositionField;
  /** Hair in the completed vomit reads. NEVER reassures (G4) — present-only, regex-screened in copy. */
  hair?: PhotoCompositionField;
  /** Bile in the completed vomit reads (the authoritative bile field, migration 013). */
  bile?: PhotoCompositionField;
}

// Empty-stomach timing (L1, Signals v2 / B-755 / CUL-7 — the ⑤ mirror). The LONE
// empty-stomach card: of the vomiting episodes we could time, how many happened
// ≥ `longGapHours` (6h — §0 D10) after the last feeding. ASSOCIATIONAL/anamnesis
// ONLY, exactly like ⑤: owner copy names the TIMING BAND, never the syndrome
// ('empty stomach'/'bilious' are the vet's inference — MECHANISM_RE), never a
// food/form, never a feeding-schedule suggestion (G3). A below-floor result is
// SILENCE, never inverted. Mirror of detection.ts EmptyStomachTimingFinding
// (rendered fields); the server-only `associationalOnly` / `longEpisodeOnsets`
// markers are omitted (the ⑤/⑥ mirror convention — carry only what renders).
// Renders whenever the payload carries it (GA'd, CUL-548); no confidence tag (it
// shows its sample size). Ranks with the timing lane.
export interface EmptyStomachTimingFinding {
  type: 'empty_stomach_timing';
  priorityClass: 'insight';
  symptomType: SignalSymptomType;
  /** Eligible episodes ≥ longGapHours after the last feeding (the numerator). */
  longCount: number;
  /** The honest denominator: timed-eligible episodes (the SAME set ⑤ counts). */
  eligibleCount: number;
  /** The three-band split over the eligible denominator (rapid ≤30m / mid / long ≥6h) — the A2 face. */
  bandCounts: { rapid: number; mid: number; long: number };
  /** All in-window vomit episodes (any confidence) — "of N total, M could be timed". */
  totalEpisodes: number;
  /** The empty-stomach band boundary in HOURS (6; feline gastric-emptying anchor, §0 D10). */
  longGapHours: number;
  /** The two most-recent eligible episodes are both long — powers recency salience. */
  lastTwoEligibleLong: boolean;
  /** Median HOURS-since-feeding across the long episodes — the actual observed timing (evidence). */
  medianHoursSinceFeeding: number;
  /** Of `longCount`, the episodes whose last bowl before the onset was refused (CUL-1195): a
   *  disclosure beside the long count. Optional so a cache written before the field renders as before. */
  longAfterRefusalCount?: number;
  /** Forms of the feedings before the long episodes — vet-report parity ONLY, never the claim (§9.1). */
  feedingFormsInEvidence: string[];
  /** Clock concentration of the LONG episodes (evidence — the 2–8am fact renders in the expand). Absent
   *  when no valid timezone was available; NEVER a fire gate. Paired with clockCount or both absent. */
  clockBand?: { startLocalHour: number; windowHours: number };
  /** Count of long episodes in `clockBand` (of `longCount`). */
  clockCount?: number;
  /** The analysis window in days (bounds the denominator to the pet's current era). */
  windowDays: number;
  /** SR-4 (§5.4) — medication on board in the context window; absent otherwise (old cache / no course). */
  medContext?: MedOnBoardContext;
  /** L3 (CUL-9 §2 L3) — photographed-content evidence; absent otherwise (old cache / no photos). */
  photoComposition?: PhotoComposition;
  /** EN-10 (PR-38) — the visit, trial and course lines; absent otherwise (flag off / old cache / none apply). */
  careContext?: CareContextLine[];
}

// The combined timing card (A2 — Signals v2 / B-755 / CUL-7 / CUL-12, D1). A
// COMPOSITION-ONLY finding: emitted server-side when BOTH ⑤ (postprandial) AND L1
// (empty-stomach) fire for the SAME symptom, so one card face carries both
// phenotypes rather than two cards saying overlapping things. A lone ⑤ stays
// `postprandial_timing`; a lone L1 stays `empty_stomach_timing`. Same guardrail
// class as its parts: timing only, no syndrome name, no food-naming, no advice.
// Mirror of detection.ts TimingStoryFinding (rendered fields). Renders whenever the
// payload carries it (GA'd, CUL-548).
export interface TimingStoryFinding {
  type: 'timing_story';
  priorityClass: 'insight';
  symptomType: SignalSymptomType;
  /** The three-band split over the shared eligible denominator (the A2 Shape-C compare face). */
  bandCounts: { rapid: number; mid: number; long: number };
  /** The honest shared denominator: timed-eligible episodes (⑤ and L1 measure the identical set). */
  eligibleCount: number;
  /** All in-window vomit episodes (any confidence) — "of N total, M could be timed". */
  totalEpisodes: number;
  /** The rapid bucket boundary in minutes (30; from ⑤'s config). */
  rapidWindowMinutes: number;
  /** The empty-stomach band boundary in hours (6; from L1's config). */
  longGapHours: number;
  /** The analysis window in days (⑤ and L1 share it). */
  windowDays: number;
  /** ⑤'s phenotype evidence — always present in a timing_story (the merge only fires when ⑤ did). */
  rapid: {
    count: number;
    medianMinutesSinceFeeding: number;
    lastTwoEligible: boolean;
    feedingFormsInEvidence: string[];
  };
  /** L1's phenotype evidence — always present in a timing_story (the merge only fires when L1 did). */
  long: {
    count: number;
    medianHoursSinceFeeding: number;
    lastTwoEligible: boolean;
    /** Of `count`, the long episodes after a refused bowl (CUL-1195). Optional for older caches. */
    afterRefusalCount?: number;
    feedingFormsInEvidence: string[];
    clockBand?: { startLocalHour: number; windowHours: number };
    clockCount?: number;
  };
  /** SR-4 (§5.4) — medication on board in the context window; absent otherwise (old cache / no course). */
  medContext?: MedOnBoardContext;
  /** L3 (CUL-9 §2 L3) — photographed-content evidence; absent otherwise (old cache / no photos). */
  photoComposition?: PhotoComposition;
  /** EN-10 (PR-38) — the visit, trial and course lines; absent otherwise (flag off / old cache / none apply). */
  careContext?: CareContextLine[];
}

// The event-driven trial card (L2 — the wedge; Signals v2 / B-755 / CUL-8 / CUL-13, D3). Surfaces
// on Home ONLY when the pooled trial-era-vs-baseline vomit contrast "changed materially"
// (detectTrialResponse's emission IS the trigger); the standing Pet-tab strip line shows the
// trial-so-far counts regardless, from local data (lib/trialResponseCounts). The card is
// COUNT-ANCHORED / TIME-ORDERED / NEVER VERDICTED (Guilford 2001 — diet response ≠ proof; RTM): the
// server lead sentence (cached.text) states the two pooled counts in time order and routes to the
// vet; the client renders per-phenotype count rows (rapid ≤30m / long ≥6h, each two-sided
// "N · was M" — G2), a day-count badge, and an expand carrying the three-things-changed-at-once
// confound honesty verbatim + the §3.4 adjacency line + the logged-days density disclosure. NO
// attribution (G1), NO syndrome name / management advice (G3). The D2 absence-shaped SENTENCE lead
// is NOT here — it ships only on Dr. Chen's sign-off (open); the count-row form is unconditional.
// Mirror of detection.ts TrialResponseFinding (rendered fields); renders whenever the payload
// carries it (GA'd, CUL-548).
export interface TrialResponseFinding {
  type: 'trial_response';
  priorityClass: 'insight';
  /** Day N of the trial (1-based) — the badge "Day N" / "Day N of M". */
  trialDayNumber: number;
  /** The trial's prescribed length M ("day N of M"); null when unset ⇒ "day N", no "of M". */
  targetDurationDays: number | null;
  /** Distinct logged days in the trial era — the C5 denominator, disclosed in the expand. */
  trialLoggedDays: number;
  /** Distinct logged days in the baseline window — the C5 denominator, disclosed in the expand. */
  baselineLoggedDays: number;
  /** The baseline window's span in days (49) — the "N weeks before" the density line names. */
  baselineWindowDays: number;
  /** Pooled VOMIT-episode burden in the trial era (the lead sentence already carries it). */
  pooledTrialCount: number;
  /** Pooled VOMIT-episode burden in the baseline window. */
  pooledBaselineCount: number;
  /** Per-phenotype VOMIT-TIMING counts, trial vs baseline — the A2 count rows ("4 · was 8").
   *  `rapid` = ≤rapidWindowMinutes after eating; `mid` = the 30 min–longGapHours middle band;
   *  `long` = ≥longGapHours after eating. B-766: rapid + mid + long PARTITION the timed-eligible
   *  episodes (the ones we could place against a meal), so `pooled − (rapid + mid + long)` per window
   *  is the un-timeable remainder — the fields that let the card FOOT with the pooled lead. `mid` is
   *  absent on a finding cached before B-766 (old cache) — treat undefined as 0 (the pre-B-766 face,
   *  never a crash). */
  rapid: { trial: number; baseline: number };
  mid?: { trial: number; baseline: number };
  long: { trial: number; baseline: number };
  /** Of `long` per window, the episodes whose last bowl was refused (CUL-1195) — a subset of the
   *  long row. Optional: a cache written before the field reads as it did, with no line. */
  longAfterRefusal?: { trial: number; baseline: number };
  /** The rapid band boundary in minutes (30) — the rapid row label. */
  rapidWindowMinutes: number;
  /** The empty-stomach band boundary in hours (6) — the long row label. */
  longGapHours: number;
  /** Diet-structure deltas (§2 L2 context — the observable half of the RTM confound). `treatShare`
   *  = treat feedings ÷ classifiable feedings (0..1), null when nothing classifiable; `mealsPerDay`
   *  = meal feedings ÷ logged days, null when the window has no logged days. Rendered in WORDS in
   *  the expand (no "%" on a Signal card — B-733 SIGNAL_PERCENT_RE), never a verdict. */
  treatShare: { trial: number | null; baseline: number | null };
  mealsPerDay: { trial: number | null; baseline: number | null };
  /** The pooled direction the finding fired on. The copy is direction-NEUTRAL (the reader sees which
   *  count is higher); carried for the client's own context, never rendered as "more"/"fewer". */
  comparisonDirection: 'more_during_trial' | 'fewer_during_trial';
  /** Whether the two windows were logged with comparable INTENSITY (§3.3). Gates the fewer direction
   *  server-side; the client discloses "we logged less often this stretch" when false. Absent on a
   *  finding cached before the symmetric-gate fix (old cache) — treat undefined as comparable. */
  densityComparable?: boolean;
  /** The trial-era span in days — evidence parity with the report. */
  trialWindowDays: number;
  /** SR-4 (§5.4) — medication on board in the context window; absent otherwise (old cache / no course). */
  medContext?: MedOnBoardContext;
}

/** One weigh-in as the stored finding names it. Mirrors lib/weightStory.ts `WeightPoint`. */
export interface WeightReadingPoint {
  kg?: number;
  source?: 'clinic' | 'home_scale';
  /** False when this end rests on one reading. */
  confirmed?: boolean;
}

/**
 * EN-8 (CUL-1414): a drop in weight. Every field but the type and the class is optional: the
 * finding is a cache, and one written before a field existed must still draw its warning.
 */
export interface WeightLossFinding {
  type: 'weight_loss';
  priorityClass: 'safety';
  tier?: 'soft' | 'firm';
  latest?: WeightReadingPoint;
  highBefore?: WeightReadingPoint;
  /** The owner's local days ('YYYY-MM-DD'). */
  latestDay?: string;
  highBeforeDay?: string;
  /** The day a reading was typed in, only when that was long after it was taken. */
  latestEnteredDay?: string;
  highBeforeEnteredDay?: string;
  planned?: boolean;
}

/**
 * CUL-3463 (W5): one weigh-in past the line, so the row asks for a second and nothing else. Its own
 * type, so nothing that reads a weight warning reads this. Optional fields, as above: it is a cache.
 */
export interface WeightRecheckFinding {
  type: 'weight_recheck';
  priorityClass: 'insight';
  latest?: WeightReadingPoint;
  highBefore?: WeightReadingPoint;
  latestDay?: string;
  highBeforeDay?: string;
  latestEnteredDay?: string;
  highBeforeEnteredDay?: string;
  /** True only when no earlier weigh-in had come down, so "one reading so far" is true. */
  loneLow?: boolean;
}

export type SignalFinding =
  | WeightLossFinding
  | WeightRecheckFinding
  | CorrelationFinding
  | IncidentRedFlagFinding
  | IntakeDeclineFinding
  | ReflectionFinding
  | SymptomWorseningFinding
  | SymptomBurdenFinding
  | SymptomChronicityFinding
  | PostprandialTimingFinding
  | TimeOfDayClusteringFinding
  | EmptyStomachTimingFinding
  | TimingStoryFinding
  | TrialResponseFinding
  | StoodDownMarker;

export interface CachedFinding {
  rank: number;
  text: string;
  finding: SignalFinding;
  /** The start of the build that said it, on a warning put beside another build's row on this phone
   *  (`withWarningsBeside`). Absent on a row's own cards. */
  builtAt?: string | null;
}

// ── Coverage diagnostics (B-053) ──────────────────────────────────────────────
// The "why is there no signal yet?" reasons for the no_pattern surface. Mirror of
// detection.ts CoverageDiagnostic (rendered fields). Cached in the SEPARATE
// ai_signals.coverage column (migration 017), never in `findings` — they describe
// the ABSENCE of a signal and its cause, not a detected pattern, and must never be
// picked up by code iterating the live findings stack. Ranked ACTION before
// EXPLANATION; the surface shows the top one. Per §9 these are about DATA COVERAGE,
// never wellness — "no pattern" is never an all-clear. (The string-literal union
// aliases CoverageDiagnosticType / CoverageActionability live in detection.ts; the
// client needs only the concrete shapes, so they are not re-exported here unused.)

export interface RateMealsDiagnostic {
  type: 'rate_meals';
  actionability: 'action';
  ratedMeals: number;
  ratedMealsNeeded: number;
}

// Where the dominant staple shows up — drives the honest copy register (B-070). Mirror of
// detection.ts StapleSource; the copy must never claim "every meal" when it is treat-borne.
export type StapleSource = 'meals' | 'treats' | 'mixed';

export interface StapleWashoutDiagnostic {
  type: 'staple_washout';
  actionability: 'explanation';
  protein: string;
  // Retained for parity with the cached shape + future copy (e.g. citing the count);
  // coverageCopy() does not render it today.
  symptomEpisodes: number;
  // B-070: resolved in the engine so coverageCopy() picks a register matching the staple's
  // structure (a treat-borne staple is NOT "every meal" — a false premise could misdirect).
  // OPTIONAL on the CLIENT (unlike the engine, which always writes it): a staple_washout row
  // cached BEFORE B-070 shipped has no such field. The 24h TTL bounds that window, and
  // coverageCopy() defaults a missing value to the safe day-based 'mixed' register.
  stapleSource?: StapleSource;
}

// B-080 diet-structure observations (descriptive lane Phase 3), rendered in the
// coverage lane per the §9.3 PM decision. Mirror of detection.ts; coverageCopy()
// renders gapDays/windowDays (collapse) and novelFoodCount (churn). The remaining
// fields ride for parity with the cached shape + the Step-9 vet report.
export interface MealTypeCollapseDiagnostic {
  type: 'meal_type_collapse';
  actionability: 'explanation';
  gapDays: number;
  loggedDays: number;
  treatsPerDayMedian: number;
  windowDays: number;
}

export interface DietChurnDiagnostic {
  type: 'diet_churn';
  actionability: 'explanation';
  novelFoodCount: number;
  symptomEpisodesInWindow: number;
  windowDays: number;
}

export type CoverageDiagnostic =
  | RateMealsDiagnostic
  | StapleWashoutDiagnostic
  | MealTypeCollapseDiagnostic
  | DietChurnDiagnostic;

export interface SignalCacheRow {
  signalText: string | null;
  isBuilding: boolean;
  findings: CachedFinding[];
  coverage: CoverageDiagnostic[];
  /** When the engine counted (the row's `generated_at`) — the anchor for the chronicity
   *  strip's fallback last-episode date (CUL-785). Null on a row written before the column
   *  was selected here (never in practice: the column has always had a default). */
  generatedAt: string | null;
  expiresAt: string;
  /** The row's `engine_flags` stamp (migration 075): the engine keys on when it was written.
   *  Read for one decision only, whether EN-10's no-zero rule governs the screens around its
   *  lines (`lib/screenMasking.ts`, CUL-1440). Absent on a row built without it, which reads as
   *  "not written under EN-10", the flag-off screen. */
  engineFlags?: unknown;
  /** The saved list, or an entry in it, could not be read (`readEntries`): `findings` holds the
   *  rest, and what is missing may be a warning, so this is never "no findings" (CUL-3333). */
  findingsUnreadable?: true;
}

// ── Cache read (RLS-scoped to the owner via the caller's session) ─────────────
// The Edge Function swaps a pet's row in one step (CUL-3500), so there is at most one and "no row"
// is rare; we still order by freshness and take one defensively.
export function readSignalCache(petId: string): Promise<SignalCacheRow | null> {
  return readSavedRow(petId, keepAnswer);
}

/** One read of the saved row, handed to `take` unless the account signed out meanwhile. */
async function readSavedRow(
  petId: string,
  take: (petId: string, row: SignalCacheRow | null, asked: number) => void,
): Promise<SignalCacheRow | null> {
  // A read already in flight at sign-out must not write the outgoing account's row back
  // into the kept map after the wipe cleared it (rls-privacy-reviewer, CUL-1219).
  const epoch = keptEpoch;
  const asked = ++readsAsked;
  const { data, error } = await supabase
    .from('ai_signals')
    .select('signal_text, is_building, findings, coverage, generated_at, expires_at, engine_flags')
    .eq('pet_id', petId)
    .order('expires_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  if (!data) {
    if (epoch === keptEpoch) take(petId, null, asked);
    return null;
  }
  const { findings, unreadable } = readEntries(data.findings);
  const row: SignalCacheRow = {
    signalText: (data.signal_text as string) ?? null,
    isBuilding: (data.is_building as boolean) ?? true,
    findings,
    coverage: Array.isArray(data.coverage) ? (data.coverage as CoverageDiagnostic[]) : [],
    generatedAt: (data.generated_at as string | null) ?? null,
    expiresAt: data.expires_at as string,
    engineFlags: (data as { engine_flags?: unknown }).engine_flags ?? null,
  };
  if (unreadable) row.findingsUnreadable = true;
  if (epoch === keptEpoch) take(petId, row, asked);
  return row;
}

// ── The last answered row, for a read that cannot reach the network (CUL-1219, GAP-7) ──
// Every episode and photo the Signal's screen draws is on the phone; only the finding
// itself lives in `ai_signals`. So the last row this process READ for a pet is kept, and
// a screen whose read throws (an exam room with no signal) draws from it, labelled with
// when the engine wrote it, rather than "I couldn't open this signal". A pet whose read
// answered "no row" keeps that answer too: null is an answer, absence is not.
//
// Account state in JS memory, so it is cleared with the regen state in
// `cancelPendingSignalRegens` (called from `wipeLocalSession`). Memory only, on purpose:
// a copy on disk would be a new place health data rests, which is a Trust & Safety call.
const lastAnsweredRows = new Map<string, SignalInHand>();
/** The same from ordinary reads alone, which is all `keepRow` orders them by, and what the reads made
 *  after a failed rebuild brought since (CUL-3534). `lastAnsweredRows` is the first with the second on it. */
const ordinaryRows = new Map<string, SignalInHand>();
const addedRows = new Map<string, { row: SignalCacheRow; asked: number }[]>();
/** The row the one on the screens was made from, before `publish` marked it. */
const drawnFrom = new Map<string, SignalInHand>();
/** The latest-asked ordinary read that brought a row it could read in full. */
const answeredAt = new Map<string, number>();
/** The kept row as the server sent it, before any warning was put beside it: how the same build is known
 *  when it is read again. */
const sentRows = new Map<string, SignalCacheRow>();
/** How many reads had been asked when what is kept last changed, when the server last said "no row",
 *  and when a start was last seen not to order. A read with a higher number was asked
 *  after it, so it saw the server later. */
const landedAt = new Map<string, number>();
const emptyAt = new Map<string, number>();
const unsureAt = new Map<string, number>();
/** The same count when a read of the build in hand last could not be read in full. Apart from `landedAt`,
 *  which orders builds: this one only says which read may take that mark down (CUL-3643). */
const damagedAt = new Map<string, number>();
/** The same count when any row that could not be read in full last landed, whichever read brought it: what
 *  the line the screens draw waits on (`partUnread`). Apart from `damagedAt`, so that `keepRow` still
 *  picks and orders the ordinary rows as if a failed rebuild's read had never been made. */
const unreadAt = new Map<string, number>();
/** When it was last left open which row the server holds, and the one read out to settle it. */
const openAt = new Map<string, number>();
const questions = new Map<string, number>();
/** The build the server last said it no longer has. */
const goneBuild = new Map<string, string>();
let readsAsked = 0;
const answerListeners = new Set<() => void>();

/** A pet's kept row, and the one question every screen asks of it (CUL-3528). */
export interface SignalInHand {
  row: SignalCacheRow | null;
  /** The server's last word: false once it has said "no row" since. Then the row is old, and a newer
   *  warning may exist that nobody here has read, so a screen takes only what `signalThatCounts`
   *  gives it. A read that could not reach the server answers false too, for its caller alone: the
   *  shared row is still the last thing the server said. */
  lastWord: boolean;
}

/**
 * What a screen may draw of a pet's kept row. All of it when it is the server's last word. If not,
 * only its warnings, and its request to weigh again, which is an ask and not calm: an old calm line
 * is not today's answer. The calm lines stay only where that same build is already on this screen
 * (`onScreen`), so losing the connection never blanks what the owner is reading.
 */
export function signalThatCounts({ row, lastWord }: SignalInHand, onScreen: SignalCacheRow | null = null): SignalCacheRow | null {
  if (row === null || lastWord || sameBuild(row, onScreen)) return row;
  return { ...row, signalText: null, coverage: [], findings: row.findings.filter((f) => raises(f) || f.finding.type === 'weight_recheck') };
}

/** What it says is compared too: a row that could not be read in full can carry an older warning, and
 *  a row already cut to its asks is not the whole of it. */
const sameBuild = (row: SignalCacheRow, other: SignalCacheRow | null): boolean =>
  other !== null && row.generatedAt !== null && row.generatedAt === other.generatedAt && saidBy(row) === saidBy(other);
const saidBy = ({ findings, coverage, signalText }: SignalCacheRow): string => JSON.stringify([findings, coverage, signalText]);

/**
 * One row is kept, and drawn whole: the one the server holds (CUL-3501). It saves one Signal per pet,
 * and a build that started before the saved one never replaces it. So:
 *
 *   · a read ASKED AFTER the kept row landed saw the server later. That is proof, whatever the stamps
 *     say, and its row is the one held;
 *   · reads in flight together prove nothing by their order. The later start leads, as in the save, and
 *     when the earlier row held a warning the server is asked which it holds (`askAgain`). Until it
 *     answers, a warning only the earlier row held stays beside it. A warning both hold is the later
 *     row's: its count and its meal times are the newer ones. A photo's card is about its own photo, so
 *     there both stay unless one says all of the other.
 *
 * The question is there because a start does not always order. The server replaces a row dated over five
 * minutes ahead of its clock with an earlier one, and a phone with a wrong clock cannot see that. Where
 * the phone can see it (ahead of its clock, equal, unreadable, or a start already seen not to order),
 * neither row leads: each warning is the form that asks for more, then says more, then started later.
 *
 * Two things stay loud. "No row" is not a build: it takes no warning down, and only makes the kept row
 * no longer the server's last word (`SignalInHand`). And a calm row stamped EARLIER than a kept
 * warning does not take it down, though the server holds it: nothing the server does today leads
 * there, so it is no news that the warning resolved. A kept row still runs out on its own expiry.
 *
 * A row that could not be read in full keeps the older warnings beside it for as long as it stands
 * (CUL-3471): what it lost may be one of them.
 */
function keepAnswer(petId: string, row: SignalCacheRow | null, asked: number): void {
  // An ordinary read saw the server after what was added before it was asked, and stands in its place.
  // "No row" takes no warning down, and one it could not read in full may have lost that very warning.
  if (row !== null && !row.findingsUnreadable) {
    addedRows.set(petId, (addedRows.get(petId) ?? []).filter((a) => a.asked > asked));
    answeredAt.set(petId, Math.max(asked, answeredAt.get(petId) ?? 0));
  }
  if (row?.findingsUnreadable) unreadAt.set(petId, readsAsked);
  // Any answer asked for no earlier settles the question, so one that hangs never blocks the next.
  const question = questions.get(petId);
  const settling = question !== undefined && asked >= question;
  if (settling) questions.delete(petId);
  // Something landed since this was asked, and it may be the newer of the two.
  const reopened = settling && row !== null && asked <= (openAt.get(petId) ?? 0);
  const settled = keepRow(petId, row, asked);
  publish(petId);
  if (!settled || reopened) askAgain(petId);
}

/** `keepAnswer`'s decision. False when it cannot tell which row the server holds. */
function keepRow(petId: string, row: SignalCacheRow | null, asked: number): boolean {
  const held = ordinaryRows.get(petId);
  const kept = held?.row ?? null;
  const askedAfter = (mark: Map<string, number>) => asked > (mark.get(petId) ?? 0);
  if (row === null) {
    emptyAt.set(petId, readsAsked);
    // Asked before the kept row landed, it may be from before that build was written.
    if (kept?.generatedAt && askedAfter(landedAt)) goneBuild.set(petId, kept.generatedAt);
    keep(petId, { row: kept, lastWord: kept === null });
    return true;
  }
  // Asked before "no row" landed, it may be the very row that is gone. So is the build it said
  // was gone, whenever that was asked for.
  const gone = row.generatedAt !== null && row.generatedAt === goneBuild.get(petId);
  const lastWord = askedAfter(emptyAt) && askedAfter(openAt) && !gone;
  let next = kept && row.findingsUnreadable ? withWarningsBeside(row, kept) : row;
  if (held && kept && sameBuild(next, kept)) {
    // The words match, so only the mark can differ, and only a read asked after it landed takes it down.
    if (row.findingsUnreadable) damagedAt.set(petId, readsAsked);
    else if (kept.findingsUnreadable && !(askedAfter(landedAt) && askedAfter(damagedAt))) next = { ...next, findingsUnreadable: true };
    keep(petId, { row: next, lastWord: lastWord || held.lastWord });
    return true;
  }
  if (!held || !kept) {
    sentRows.set(petId, row);
    landedAt.set(petId, readsAsked);
    keep(petId, { row: next, lastWord });
    return true;
  }

  const order = compareStarts(row.generatedAt, kept.generatedAt);
  if (askedAfter(landedAt)) {
    if (order < 0) {
      unsureAt.set(petId, readsAsked);
      openAt.set(petId, readsAsked);
      if (holdsWarning(kept) && !holdsWarning(row) && !startsAhead(kept.generatedAt)) {
        keep(petId, { row: kept, lastWord: false });
        return true;
      }
    }
    sentRows.set(petId, row);
    landedAt.set(petId, readsAsked);
    keep(petId, { row: next, lastWord });
    return true;
  }
  // The build in hand, read once more by a read already out: it says nothing new.
  if (sameBuild(row, sentRows.get(petId) ?? null)) return true;

  if (order !== 0 && !startsAhead(row.generatedAt) && !startsAhead(kept.generatedAt) && askedAfter(unsureAt)) {
    const [later, earlier] = order > 0 ? [row, kept] : [kept, row];
    if (!holdsWarning(earlier)) {
      if (later === row) {
        sentRows.set(petId, row);
        landedAt.set(petId, readsAsked);
        keep(petId, { row, lastWord });
      }
      return true;
    }
    next = withWarningsBeside(later, earlier);
    if (later === row) sentRows.set(petId, row);
  } else {
    const louder = rowAsk(kept) - rowAsk(row);
    const keptLeads = louder < 0 || (louder === 0 && order < 0);
    next = keptLeads ? withWarningsBeside(kept, row, false) : withWarningsBeside(row, kept, false);
    if (!keptLeads) sentRows.set(petId, row);
    unsureAt.set(petId, readsAsked);
  }
  openAt.set(petId, readsAsked);
  landedAt.set(petId, readsAsked);
  keep(petId, { row: next, lastWord: false });
  return false;
}

/** One more read, asked after everything in hand. One at a time for a pet, and asked again only when
 *  another read landed meanwhile, so it stops when they do. */
function askAgain(petId: string): void {
  if (questions.has(petId)) return;
  const asked = readsAsked + 1;
  questions.set(petId, asked);
  readSignalCache(petId).catch((e: unknown) => {
    // The next focus asks again; until then the row in hand is not taken as the server's last word.
    if (questions.get(petId) === asked) questions.delete(petId);
    console.warn('[signal] could not settle which Signal is the latest:', e);
  });
}

/**
 * What a read made because a rebuild FAILED may change (CUL-3534): it only adds. This phone still owes
 * the pet a rebuild that will not run until the next open, so the saved row may lack what this phone
 * just logged. Taken whole it could take a warning down, or put a calm line up, with nothing on its way
 * to correct it. So it is held apart from the ordinary reads, which are kept and ordered as if it had
 * never been made, and goes on top of what they hold until one asked later brings a row.
 */
function addWarnings(petId: string, row: SignalCacheRow | null, asked: number): void {
  if (row === null || asked < (answeredAt.get(petId) ?? 0)) return;
  if (row.findingsUnreadable) unreadAt.set(petId, readsAsked);
  addedRows.set(petId, [...(addedRows.get(petId) ?? []), { row, asked }]);
  publish(petId);
}

/** `inHand` with an added row's warnings beside its own: a warning both hold keeps the form that asks for
 *  more, and the result is not the server's last word. `inHand` itself when there is nothing to add. */
function withAdded(inHand: SignalInHand | undefined, { row }: { row: SignalCacheRow }): SignalInHand | undefined {
  const kept = inHand?.row ?? null;
  if (kept === null) return holdsWarning(row) ? { row, lastWord: false } : inHand;
  // A card said word for word already is not news, whichever build says it.
  const said = new Set(kept.findings.map((f) => JSON.stringify(f.finding)));
  const fresh = row.findings.filter((f) => !said.has(JSON.stringify(f.finding)) && !kept.findings.some((k) => callsBefore(k, f, kept)));
  const outrun = kept.findings.filter((k) => fresh.some((f) => callsBefore(f, k, kept)));
  // What could not be read may be a warning, so no calm line stays beside that mark either.
  const lost = row.findingsUnreadable === true && kept.findingsUnreadable !== true;
  let base = kept;
  if (outrun.length > 0) base = { ...base, findings: base.findings.filter((k) => !outrun.includes(k)) };
  if (lost) base = { ...(signalThatCounts({ row: base, lastWord: false }) ?? base), findingsUnreadable: true };
  const next = withWarningsBeside(base, { ...row, findings: fresh }, false);
  return next === kept ? inHand : { row: next, lastWord: false };
}

/** True when the clock will turn the first card into a call before the second, the same warning, becomes
 *  one: a cat's day without a good meal, counted from an earlier meal. Once it has turned, what each asks
 *  and says now decides. */
function callsBefore(first: CachedFinding, second: CachedFinding, row: SignalCacheRow): boolean {
  if (first.finding.type !== 'intake_decline' || !sameWarning(first.finding, second.finding)) return false;
  const turns = Date.parse(first.finding.lastGoodMealIso ?? '') + NO_GOOD_MEAL_HOURS * 3_600_000;
  const ask = (f: CachedFinding, ms: number) => rowAsk({ ...row, findingsUnreadable: undefined, findings: [f] }, ms);
  return turns > Date.now() && ask(second, turns) > ask(first, turns);
}

function keep(petId: string, next: SignalInHand): void {
  const held = ordinaryRows.get(petId);
  if (held && held.row === next.row && held.lastWord === next.lastWord) return;
  ordinaryRows.set(petId, next);
}

/** True until a whole row asked for after the last damaged one landed has landed itself: any other says
 *  nothing of what was lost. Decided once, here, for the row the screens draw, so it holds whichever way
 *  either row came in (CUL-3650). */
const partUnread = (petId: string): boolean => (answeredAt.get(petId) ?? 0) <= (unreadAt.get(petId) ?? -1);

/** What every screen draws: the ordinary reads' row, with what was added on it, marked while a part of
 *  the Signal is still unread. The mark coming off is no news by itself: a screen takes a new object here
 *  for a new answer and would draw a calm line it holds back, so it goes with the next row kept. */
function publish(petId: string): void {
  const from = (addedRows.get(petId) ?? []).reduce(withAdded, ordinaryRows.get(petId));
  const mark = from?.row != null && !from.row.findingsUnreadable && partUnread(petId);
  if (from === undefined || (from === drawnFrom.get(petId) && (!mark || lastAnsweredRows.get(petId)?.row?.findingsUnreadable))) return;
  drawnFrom.set(petId, from);
  const next = mark && from.row ? { ...from, row: { ...from.row, findingsUnreadable: true as const } } : from;
  lastAnsweredRows.set(petId, next);
  answerListeners.forEach((heard) => heard());
}

/** Calls back whenever any pet's kept row changes, or stops being the server's last word, sign-out's
 *  wipe included. Returns the undo. */
export function onSignalAnswered(heard: () => void): () => void {
  answerListeners.add(heard);
  return () => answerListeners.delete(heard);
}
/** Bumped by every wipe: a read that started under an earlier epoch keeps nothing. */
let keptEpoch = 0;

export interface SignalCacheRead extends SignalInHand {
  /** True when the network read threw and `row` is the last one this process answered. */
  fromLast: boolean;
  /** The server answered "no row" and `row` is the one kept from before: a rebuild is due. */
  serverEmpty?: true;
}

/** `readSignalCache`, falling back to the last answered row when the read throws. Throws
 *  only when the read fails and nothing has ever answered for this pet. */
export async function readSignalCacheOrLast(petId: string): Promise<SignalCacheRead> {
  try {
    const row = await readSignalCache(petId);
    // A slow read answers with the row that superseded it, so every caller holds the kept one.
    // Nothing kept is a sign-out mid-read: an answer for the account that left, never the last word.
    const held = lastAnsweredRows.get(petId) ?? { row, lastWord: false };
    return { ...held, fromLast: false, ...(row === null && held.row !== null ? { serverEmpty: true as const } : {}) };
  } catch (e) {
    const held = lastAnsweredRows.get(petId);
    if (!held) throw e;
    return { row: held.row, lastWord: false, fromLast: true };
  }
}

/** The last row ANY surface read for this pet in this process, now and with no read: a null row
 *  when the read answered "no row", undefined when none has answered. Record's warning strip draws
 *  from it (CUL-3333), so what Home has read is never missing one tab over. */
export function lastAnsweredSignal(petId: string): SignalInHand | undefined {
  return lastAnsweredRows.get(petId);
}

// No cached row, or the row is past its 24h TTL → a fresh regen is due.
export function isSignalCacheStale(row: SignalCacheRow | null, nowMs = Date.now()): boolean {
  if (!row) return true;
  const exp = Date.parse(row.expiresAt);
  if (Number.isNaN(exp)) return true;
  return exp <= nowMs;
}

// ── A read that landed after the Signal was built (CUL-1105) ─────────────────────
// The primary path is the copy's writer (`lib/readCopy.ts` `writeCopies`), which arms a
// rebuild for a pet whenever a settled read moves the copy, by any caller. That rebuild is
// an in-memory timer, so it dies with the app. This is the BACKSTOP, run when Home and the
// cross-pet banner read a row still inside its expiry:
//   · a settled read at or after the row's `generated_at` is one the row never saw;
//   · a settled read inside `LANDED_READ_RACE_MS` BEFORE it may not have been seen either.
//     Since CUL-2844 `generated_at` is the instant generate-signal took before its first read,
//     so a read landing during a rebuild, however slow, is at or after it. The margin now
//     covers only what that stamp cannot: a read committed after the build's pull but timed
//     by the database at its transaction's start, and the clock gap between the function and
//     the database (adversarial pass 2: the read lands mid-rebuild, the owner swipes the app
//     away inside the writer's 5s debounce, and on the next launch the pull finds the copy
//     unchanged).
// Either rebuild is a write to the record and goes as a log, which the per-pet cap never
// turns away (CUL-2059).
//
// Each rebuild has a key, so none can chain on the signalTick its success bumps:
//   · after the build: once per ROW (pet, generated_at). A success writes a later row, a
//     new key, which the read no longer postdates;
//   · inside the margin: once per READ VERSION (pet, read updated_at), per app process. The
//     next row is still within the margin of the same read, so a row key would rebuild it
//     again on every success until the margin ran out; the read key stops at one. Its cost
//     is at most one extra counted rebuild per read per launch (the loud side).
// A rebuild that FAILS releases its key, so the next open asks again (a failure bumps no
// tick, so that cannot loop). Account state, cleared by `cancelPendingSignalRegens`. A
// failed local read keeps the cached Signal (the expiry still rebuilds it).
export const LANDED_READ_RACE_MS = 120_000;
const readRebuiltRows = new Set<string>();

/** The key a landed read's rebuild runs under, or null when the row has seen every read and
 *  every visit corrected to a contact or deleted (CUL-2842). */
export async function landedReadRebuildKey(petId: string, row: SignalCacheRow | null): Promise<string | null> {
  if (!row?.generatedAt) return null;
  // CUL-2846: a rebuild this phone still owes the pet (`lib/signalUnseen.ts`), asked before any
  // time check because it needs no clock: a write armed a rebuild and none that read it has
  // succeeded, so the app was closed first. Skipped while this process has one armed or in
  // flight (the acknowledgment flag), which will settle it. Fresh or expired row alike (the
  // key makes it a log, CUL-2842 B1). Once per token per process; a failure releases it.
  if (!useSyncStore.getState().signalAcknowledging[petId]) {
    let owed: string | null = null;
    try {
      owed = await readSignalUnseenToken(petId);
    } catch (e) {
      // Falls through to the time checks, which still run.
      console.warn('[signal] owed-rebuild check failed:', e);
    }
    if (owed) {
      const key = `unseen|${petId}|${owed}`;
      if (!readRebuiltRows.has(key)) return key;
    }
  }
  // An expired row is the expiry's rebuild for a READ (CUL-1105, unchanged). A moved VISIT is
  // asked on an expired row too (CUL-2842 pass 2, B1): the expiry's rebuild goes as a refresh,
  // which the per-pet cap can turn away, and the cached "with your vet" would then outlive the
  // call it rests on. The key makes it a log, which the cap never turns away.
  let near: Awaited<ReturnType<typeof readNearBuild>> = null;
  if (!isSignalCacheStale(row)) {
    try {
      near = await readNearBuild(petId, row.generatedAt, LANDED_READ_RACE_MS);
    } catch (e) {
      // Falls through to the visit check (pass 2, B2): a failing read side never switches it off.
      console.warn('[signal] read-change check failed:', e);
    }
  }
  if (near) {
    const key = near.afterBuild ? `row|${petId}|${row.generatedAt}` : `read|${petId}|${near.updatedAt}`;
    if (!readRebuiltRows.has(key)) return key;
  }
  // CUL-2842: the same backstop for a visit corrected to a call, text or email, or deleted,
  // after the build (`visitMovedNearBuild`). Same keys, same economics: once per row after the
  // build, once per visit version inside the margin, a failure releases its key.
  let moved: Awaited<ReturnType<typeof visitMovedNearBuild>>;
  try {
    moved = await visitMovedNearBuild(petId, row.generatedAt, LANDED_READ_RACE_MS);
  } catch (e) {
    console.warn('[signal] visit-change check failed:', e);
    return null;
  }
  if (!moved) return null;
  const key = moved.afterBuild ? `row|${petId}|${row.generatedAt}` : `visit|${petId}|${moved.updatedAt}`;
  return readRebuiltRows.has(key) ? null : key;
}

/** The rebuild `landedReadRebuildKey` asked for: a log-reason regen, held under its key. */
export function regenerateForLandedRead(petId: string, key: string): Promise<{ error: string | null }> {
  readRebuiltRows.add(key);
  return regenerateSignal(petId, 'log').then((res) => {
    if (res.error) readRebuiltRows.delete(key);
    return res;
  });
}

// ── Regeneration ──────────────────────────────────────────────────────────────
// generate-signal recomputes detection over the pet's data IN SUPABASE (not local
// SQLite), then phrases + writes the cache. So we flush the offline queue first,
// or the function computes on stale server data and the new event is invisible to
// it. Mirrors lib/analysis.ts:triggerVomitAnalysis. Fire-and-forget friendly:
// returns the error rather than throwing.
//
// CUL-2059: `reason` tells generate-signal why it was asked. 'log' (the debounced rebuild
// after a write, below) is never turned away by the per-pet cap; 'refresh' (an expired row,
// the cross-pet banner, pull to refresh) is, uncounted.
export type SignalRegenReason = 'log' | 'refresh';
export function regenerateSignal(
  petId: string,
  reason: SignalRegenReason = 'refresh',
): Promise<{ error: string | null }> {
  // Taken when asked for, not when it runs: a run can wait behind another past a sign-out.
  const epoch = currentSignOutEpoch();
  return serializeRegen(petId, reason, (r) => runRegen(petId, r, epoch));
}

// ── One regen at a time, per pet (CUL-642) ────────────────────────────────────
// The debounce collapses rapid triggers, but `clearTimeout` can only cancel a
// timer that has not FIRED yet. Once it has, a fresh trigger schedules a SECOND,
// independent regen beside the first. When this was written `generate-signal` saved with
// a delete then an insert, so whichever reached the server last won: a removal at
// t=5.001s (or any History Remove, which is untethered from the card's dwell entirely)
// left a regen in flight over a record that still held the removed event, and if that one
// settled last it re-cached the stale finding with a fresh 24h TTL. Since CUL-3500 the
// save is one step and a build that started earlier never replaces a later one
// (`save_ai_signal`), so the server holds that order itself. This still keeps one phone
// from racing itself: two at once can cost a dropped build and a second one in its
// place, and at worst an error (409), which settles nothing. The re-arm alone closes only the sub-case where the
// reversal beats its own log's timer, which is the example the issue happens to
// name — not the general case. (code-reviewer, CUL-642; reproduced with a slow
// first invoke and a fast second.)
//
// So the LAST regen to settle is the FRESHEST one, by refusing to run two at
// once for a pet. Same shape as `serializeQueuePush` (lib/sync.ts, CUL-622) and the
// same four rules, which are load-bearing there for reasons that hold here too:
//
//   · the trailing slot is checked BEFORE the in-flight slot — the active run's
//     `.finally` clears its slot several microtask jobs before the trailing run
//     starts, and a caller landing in that window would otherwise start a third
//     run beside the pending trailing one;
//   · a caller arriving mid-run joins the TRAILING run, never the active one — the
//     active run may already have pushed and invoked, so it cannot be promised to
//     reflect a change made after it started;
//   · the trailing run calls `startRegen`, never `serializeRegen` — recursing
//     defeats the ceiling, because past it the slot is still held;
//   · the wait is BOUNDED. Past the ceiling a trailing run goes anyway, so a hung
//     invoke degrades to exactly the concurrent behaviour this had before, never to
//     a new failure mode where a removal's regen never runs at all.
const REGEN_WAIT_CEILING_MS = 15_000;

const regenInFlight = new Map<string, Promise<{ error: string | null }>>();
const regenTrailing = new Map<string, Promise<{ error: string | null }>>();
// CUL-2059: pets whose pending trailing run a LOG has joined. The trailing run reads it when
// it starts, so a log arriving behind a refresh is never sent as a refresh (which the cap
// may turn away).
const regenTrailingForLog = new Set<string>();

function settledOrCeiling(active: Promise<unknown>): Promise<void> {
  return new Promise<void>((resolve) => {
    const ceiling = setTimeout(resolve, REGEN_WAIT_CEILING_MS);
    active.catch(() => {}).then(() => {
      clearTimeout(ceiling);
      resolve();
    });
  });
}

function serializeRegen(
  petId: string,
  reason: SignalRegenReason,
  run: (reason: SignalRegenReason) => Promise<{ error: string | null }>,
): Promise<{ error: string | null }> {
  const waiting = regenTrailing.get(petId);
  if (waiting) {
    if (reason === 'log') regenTrailingForLog.add(petId);
    return waiting;
  }

  const active = regenInFlight.get(petId);
  if (!active) return startRegen(petId, () => run(reason));

  if (reason === 'log') regenTrailingForLog.add(petId);
  const trailing = settledOrCeiling(active).then(() => {
    regenTrailing.delete(petId);
    const trailingReason: SignalRegenReason = regenTrailingForLog.delete(petId) ? 'log' : 'refresh';
    return startRegen(petId, () => run(trailingReason));
  });
  regenTrailing.set(petId, trailing);
  return trailing;
}

function startRegen(
  petId: string,
  run: () => Promise<{ error: string | null }>,
): Promise<{ error: string | null }> {
  // Identity-checked, not a bare delete: past the ceiling a newer run owns the slot
  // while this one is still outstanding, and clearing it then would let a third
  // caller start beside the run that is genuinely active.
  const started = run().finally(() => {
    if (regenInFlight.get(petId) === started) regenInFlight.delete(petId);
  });
  regenInFlight.set(petId, started);
  return started;
}

// Q14 (CUL-772) / CUL-2037: whether the server's copy is missing rows this device holds, read
// AFTER the push. A push that resolved only says a drain ran, not that a row landed, so the
// rebuild cannot assume the server's copy is whole. `refusedRows`: a row the server refused
// (`sync_error` set), which no retry moves. `unsentRows`: a row a drain will still send, OR a
// refused one, so a generate-signal that ignores `refusedRows` (a rollback) still takes the
// incomplete read. Refused rows count (PM ruling (a), 2026-10-19): a vomit stuck on the phone
// must not let a calm Signal renew for a day. Known cost: a row that stays refused holds every
// Signal at the 1-hour expiry and spends the per-pet cap until the owner can clear it (CUL-2038).
// Device wide, not per pet, because the queue is global (the louder error). A failed read says
// unsent, never refused: it must not claim a refusal it could not see.
export async function readSignalRecordGaps(): Promise<{ unsentRows: boolean; refusedRows: boolean }> {
  try {
    const { unsent, refused } = await countRecordGaps();
    const refusedRows = refused > 0;
    return { unsentRows: unsent > 0 || refusedRows, refusedRows };
  } catch {
    return { unsentRows: true, refusedRows: false };
  }
}

/** A rebuild that saved nothing: the saved row may still be another build's, with a warning this phone
 *  has not read (CUL-3534). No tick and no rebuild key, so it can start no build, and the rebuild stays
 *  owed. Not awaited: a read that hangs must not hold the pet's rebuild slot. */
function readAfterFailedRegen(petId: string, epoch: number): void {
  if (currentSignOutEpoch() !== epoch) return;
  readSavedRow(petId, addWarnings).catch((e: unknown) => {
    console.warn('[signal] could not read the saved Signal after a failed rebuild:', e);
  });
}

async function runRegen(petId: string, reason: SignalRegenReason, epoch: number): Promise<{ error: string | null }> {
  try {
    // CUL-2846: the rebuild this phone owes, captured BEFORE the flush, so everything it names
    // was written before this build was asked for. Only that token is settled on success; a
    // write made from here on sets a new one and is still owed.
    let owed: string | null = null;
    try {
      owed = await readSignalUnseenToken(petId);
    } catch (e) {
      console.warn('[signal] owed-rebuild read failed (it stays owed):', e);
    }
    await syncPendingEvents().catch(() => {});
    await syncPendingMeals().catch(() => {});
    // generate-signal treats either flag as an incomplete read: the 1-hour expiry and no
    // reassurance, so a calm Signal is never renewed for a day over rows it has not seen.
    const { unsentRows, refusedRows } = await readSignalRecordGaps();
    const { data, error } = await supabase.functions.invoke('generate-signal', {
      body: { petId, unsentRows, refusedRows, reason },
    });
    // CUL-2037: over the cap the function answers 200 `{ cap_reached: true }` and writes
    // nothing. Bumping the tick then would re-run useSignal and the cross-pet banner over the
    // same expired row, each regen refused and still counted, until the MONTHLY cap was gone
    // and no new safety card could be built for weeks. A refused row holds every expiry at an
    // hour, which is what makes the cap reachable.
    const capped = (data as { cap_reached?: unknown } | null)?.cap_reached === true;
    if (!error && !capped) {
      // Settled before the tick below, so the re-read it starts does not find the debt still
      // there and rebuild again. A row still unsent keeps it owed (`clearSignalUnseen`).
      // Not while a visits push runs (pass 2): this build did not flush it, and a visit that
      // lands after its read started is one it never saw. The drain re-owes or nudges.
      if (owed && !visitPushInFlight()) {
        await clearSignalUnseen(petId, owed).catch((e: unknown) => {
          console.warn('[signal] could not settle the owed rebuild (one extra rebuild next open):', e);
        });
      }
      // A successful regen wrote a fresh cache. Bump the signal tick so the Home
      // Signal (useSignal) and the cross-pet safety banner (useCrossPetSafetyBanner)
      // re-read it without waiting for a screen re-focus — closes the B-150 window
      // where a non-active pet's RESOLVED finding lingered on the banner.
      useSyncStore.getState().bumpSignalTick();
    } else {
      readAfterFailedRegen(petId, epoch);
    }
    return { error: error ? error.message : null };
  } catch (e) {
    readAfterFailedRegen(petId, epoch);
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

// ── All-active-pets freshness + cross-pet read (multi-pet §4) ─────────────────
// The home Signal regen must cover EVERY active pet, not just the one whose home
// is open, so the cross-pet safety banner has a fresh cache to read. The active
// pet is covered by useSignal; this covers the rest. For each pet: read its cached
// signal (the banner needs the findings) and, if the cache is stale/missing, kick
// an OFF-PATH daily-expiry regen — exactly like the active pet's path, never a live
// call on the render. The banner uses whatever is cached NOW; a stale/missing cache
// for another pet renders nothing (acceptable v1 degradation, §4) and the kicked
// regen makes the next visit fresh. The after-log debounce stays per-logged-pet
// (triggerSignalRegenDebounced, below) — unchanged. Never throws.
export async function readSignalsAndRefresh(
  petIds: string[],
): Promise<Map<string, CachedFinding[]>> {
  const byPet = new Map<string, CachedFinding[]>();
  // CUL-1105 (adversarial pass): each rebuild below is armed after an await, so one armed
  // after a sign-out would carry the outgoing account's pet id under the next session
  // (CUL-642's class). The epoch is taken first and checked at each arm.
  const epoch = currentSignOutEpoch();
  for (const petId of petIds) {
    try {
      const row = await readSignalCache(petId);
      // CUL-2842 pass 2 (B1): asked on an expired row too; a key turns the rebuild into a log.
      const key = await landedReadRebuildKey(petId, row);
      if (key) {
        if (currentSignOutEpoch() === epoch) regenerateForLandedRead(petId, key).catch(() => {});
      } else if (isSignalCacheStale(row)) {
        if (currentSignOutEpoch() === epoch) regenerateSignal(petId).catch(() => {});
      }
      byPet.set(petId, row?.findings ?? []);
    } catch {
      // Unreadable cache (offline / never generated) → no findings → no banner for
      // this pet. Silence, never an all-clear.
      byPet.set(petId, []);
    }
  }
  return byPet;
}

// ── Debounced-after-log regen ─────────────────────────────────────────────────
// Called from the log flow after an event/meal is saved (spec §2 freshness rule).
// A debounce collapses rapid logs (a meal + the symptom that followed, logged in
// one sitting) into a single regen, so we don't fan out phrasing calls or race
// several generate-signal invocations. Per-pet timer; fire-and-forget.
const REGEN_DEBOUNCE_MS = 5000;

// B-721 SR-3 (§5.3) — the acknowledgment line's ceiling PAST the debounced regen:
// fail-quiet if the regen hangs, so "Noted — updating …" never strands. Renewed on each
// log (below), so a sustained burst can't clip it before the final regen lands.
// Comfortably over a live regen; a legitimately slower one just lands without the line.
const ACK_REGEN_BUDGET_MS = 10000;

const regenTimers = new Map<string, ReturnType<typeof setTimeout>>();
const ackCeilingTimers = new Map<string, ReturnType<typeof setTimeout>>();
// Monotonic per-pet generation so an EARLIER regen still in flight can't clear the ack
// that belongs to a NEWER log. The race it closes: a debounce fires and immediately
// deletes its timer, then a new log arrives before that regen's network call has resolved
// — clearTimeout can't cancel an in-flight call, so two regens run concurrently and the
// first to SETTLE would otherwise clear the flag while the latest is still pending.
const regenGeneration = new Map<string, number>();

/**
 * Drop every pending regen and its acknowledgment state (CUL-642, rls-privacy-reviewer).
 *
 * Called from `wipeLocalSession`, because these maps are ACCOUNT STATE resting in JS
 * memory — the same FR-9 parity rule that already puts the App Group, the moment
 * store and the trial-context cache in that teardown. A pending timer holds the
 * signing-out account's pet UUID, and `supabase.functions` resolves its Authorization
 * header at REQUEST time, not at arming time: so a timer armed by account A and left
 * to fire after account B signs in on a shared device invokes `generate-signal` with
 * A's pet id under B's identity. B's RLS refuses the pet (404 before any event read,
 * so no health data crosses), but `record_ai_usage` is SECURITY DEFINER and takes its
 * scope id straight from the body — leaving A's pet UUID persisted under B's row,
 * readable by B and includable in a B-039 export. Reproduced end to end.
 *
 * WHAT THIS CANNOT DO, stated rather than implied: an invocation already on the wire
 * cannot be recalled. That one carries the OUTGOING account's own token, so it stays
 * within its own account — it can cause a recompute of a record this device has just
 * wiped, which is untidy rather than a leak. Clearing `regenGeneration` also makes any
 * such straggler's `.finally` a no-op (its generation is gone, so the guard returns
 * early), which is why the ack state cannot be re-raised after this runs.
 */
export function cancelPendingSignalRegens(): void {
  for (const t of regenTimers.values()) clearTimeout(t);
  regenTimers.clear();
  for (const t of ackCeilingTimers.values()) clearTimeout(t);
  ackCeilingTimers.clear();
  regenGeneration.clear();
  // The serializer's slots go too: holding a signed-out account's in-flight promise
  // would make the next account's first regen for that pet id wait behind it.
  regenInFlight.clear();
  regenTrailing.clear();
  regenTrailingForLog.clear();
  // The kept rows are the signing-out account's findings (CUL-1219).
  lastAnsweredRows.clear();
  ordinaryRows.clear();
  addedRows.clear();
  drawnFrom.clear();
  answeredAt.clear();
  sentRows.clear();
  landedAt.clear();
  emptyAt.clear();
  unsureAt.clear();
  damagedAt.clear();
  unreadAt.clear();
  openAt.clear();
  questions.clear();
  goneBuild.clear();
  answerListeners.forEach((heard) => heard());
  readRebuiltRows.clear();
  keptEpoch += 1;
  useSyncStore.setState({ signalAcknowledging: {} });
}

export function triggerSignalRegenDebounced(petId: string, delayMs = REGEN_DEBOUNCE_MS): void {
  const existing = regenTimers.get(petId);
  if (existing) clearTimeout(existing);
  const existingCeiling = ackCeilingTimers.get(petId);
  if (existingCeiling) clearTimeout(existingCeiling); // renew the ceiling on each log

  // B-721 SR-3 (§5.3) — raise the acknowledgment flag the moment a fresh log schedules a
  // regen, so the Home Signal can show the quiet "Noted — updating …" line. The LATEST
  // log's regen clears it (the generation guard in .finally below — success OR failure,
  // fail-quiet, never an error surface). The setter no-ops when already up, so a burst is
  // idempotent at the store.
  const generation = (regenGeneration.get(petId) ?? 0) + 1;
  regenGeneration.set(petId, generation);
  useSyncStore.getState().setSignalAcknowledging(petId, true);
  // CUL-2846: owe the rebuild on disk too, so one lost to an app kill inside the debounce is
  // still owed on the next open (Home's backstop and the saved moment read it). A failed write
  // leaves the time checks as the backstop, as before this existed.
  markSignalUnseen(petId).catch((e: unknown) => {
    console.warn('[signal] could not record the owed rebuild:', e);
  });
  // CUL-1947 — every caller schedules this after its local write has landed, so the
  // phone's own reads (the gap warning) re-run NOW, not on the regen's success: a regen
  // that fails or never fires (offline) must not leave the calm line standing.
  useSyncStore.getState().bumpRecordTick();

  ackCeilingTimers.set(
    petId,
    setTimeout(() => {
      ackCeilingTimers.delete(petId);
      useSyncStore.getState().setSignalAcknowledging(petId, false);
    }, delayMs + ACK_REGEN_BUDGET_MS),
  );

  regenTimers.set(
    petId,
    setTimeout(() => {
      regenTimers.delete(petId);
      // regenerateSignal never rejects (it catches internally), but keep the .catch so a
      // future contract change can't strand the ack line up.
      regenerateSignal(petId, 'log')
        .catch(() => {})
        .finally(() => {
          // Only the latest log's regen clears the ack — a superseded earlier call that
          // happens to settle first leaves the line up for the newer one still in flight.
          if (regenGeneration.get(petId) !== generation) return;
          const ceiling = ackCeilingTimers.get(petId);
          if (ceiling) {
            clearTimeout(ceiling);
            ackCeilingTimers.delete(petId);
          }
          useSyncStore.getState().setSignalAcknowledging(petId, false);
        });
    }, delayMs),
  );
}
