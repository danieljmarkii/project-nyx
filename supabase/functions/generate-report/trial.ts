// The vet report's diet-trial adapter (B-417 PR 7). Spec: §7 + §7.2.
//
// ── WHAT THIS FILE IS FOR ────────────────────────────────────────────────────
//
// `docs/nyx-vet-report-requirements.md:21` names the report's FIRST clinical
// question: "Is this diet trial working?" Until PR 1–5 there was no substrate to
// answer it — `diet_trials` held zero rows in production and the report's off-diet
// computation (`report.ts`'s `confounderFeedings`) never consulted the trial at
// all. It counted every treat and every human food, so it listed the vet-PERMITTED
// treat as a contaminant and could not see a different-brand kibble fed as a meal.
//
// This module is the seam between the report and `lib/dietTrial.ts` — the ONE
// shared predicate (§5.3 D4), which the client and `ask` already import. It holds
// NO opinion about what "off-diet" means: every verdict on this page comes from
// `classifyFeeding`, and every threshold from `computeTrialFacts`. What it does
// own is the shape §7 renders: the two-element block (C4), the coverage/exposure
// split (§5.1), the antigen tally (D-B), the permitted-food counts, the allowed
// set with its effective dates, and the medication overlap.
//
// ── WHY IT IMPORTS NOTHING FROM report.ts ────────────────────────────────────
//
// `report.ts` imports THIS file (for `TrialBlock`), so a back-import would make a
// module cycle out of two files that both run at import time. The input shapes
// below are therefore declared structurally and narrowly: `ReportDietTrialInput`,
// `ReportEventInput` and `MedicationAdherence` all satisfy them by structure, and
// the narrowing doubles as documentation of exactly which columns the trial answer
// depends on.
//
// ── THE TWO RULES THAT GOVERN EVERY NUMBER BELOW ─────────────────────────────
//
//   G2 (§5.2), ruled as a RULE and not a threshold: the NEGATIVE claim is never
//   rendered, at any coverage, on any surface. There is no field here whose
//   meaning is "no off-diet foods were eaten" — `offDiet` is a FLOOR, and
//   `mayClaimAllMatched` is the one-directional gate that can only ever withhold
//   the affirmative sentence. Two-sided: below the coverage floor the report may
//   neither claim a clean trial nor raise an absence-based alarm.
//
//   §6.1: Culprit never scores the trial. Coverage, exposures and the symptom
//   trend are three separate facts; the owner reports the outcome; the vet decides
//   what it means. Nothing computed here is a verdict, and `interpretability` is a
//   statement about the RECORD, never about the pet and never about the owner.
import {
  buildTrialContext,
  carriesTrialDiet,
  classifyFeeding,
  computeTrialFacts,
  deriveTrialTransition,
  newFoodsIntroduced,
  dayIndexOf,
  feedingWasFinished,
  interpretabilityStatement,
  offDietBreakOnRecord,
  refusalDocumentedOn,
  isTrialRunning,
  isWithinChallengeWindow,
  contaminationFindings,
  mayClaimAllMatched,
  mayStateRecordClean,
  narrowTrialFoodRole,
  trialEffectiveEndDayIndex,
  trialFoodKey,
  CHALLENGE_WINDOW_DAYS,
  UNHYDRATED_SET_FLOOR,
  REFUSAL_MIN_DAYS,
  REFUSAL_MIN_RATED,
  REFUSAL_SHARE,
  type AllowedFood,
  type AntigenTallyEntry,
  type ContaminationFact,
  type FeedingClassification,
  type Interpretability,
  type NewFoodIntroduced,
  type OralRouteExposure,
  type OralRouteOnList,
  type TrialDietRefusal,
  type TrialDose,
  type TrialFeeding,
  type TrialFoodRole,
  type TrialSpecies,
} from '../../../lib/dietTrial.ts'
export type { ContaminationFact } from '../../../lib/dietTrial.ts'
import { localDayIndexOf, trialDayCounter } from '../../../lib/utils.ts'
import { ALL_SIGNS, courseEffectOn, MASK_TAIL_DAYS, resolveDrugClasses } from '../../../lib/maskingSpans.ts'
import { mayClaimCompleteProteinSet } from '../generate-signal/protein.ts'

const MS_PER_DAY = 86_400_000


// ── Narrow input shapes (structurally satisfied by report.ts's rows) ─────────

/**
 * CUL-1979 — `photo` when the label extractor ran on this food (it is the only writer of
 * `ai_extraction_confidence`; a manual capture leaves it NULL, `lib/protein.ts` provenance
 * 1), else `owner`. Says nothing about completeness, which stays D10's gate.
 */
export type ProteinSource = 'photo' | 'owner'
export function proteinSourceOf(extractionConfidence: unknown): ProteinSource {
  return extractionConfidence != null ? 'photo' : 'owner'
}

export interface TrialFoodSource {
  foodItemId: string
  foodLabel: string
  role: string
  allowedFrom: string
  allowedUntil: string | null
  primaryProtein: string | null
  brand: string | null
  productName: string | null
  proteins?: string[] | null
  /** CUL-1979 — `food_items.ai_extraction_confidence`, already spread in by
   *  `mapFoodProteins`; read only for the provenance word (`proteinSourceOf`). */
  extractionConfidence?: unknown
  /** CUL-2492: `food_items.ingredients_notes`, read only for the panel verdict (`panelComplete`). */
  ingredientsNotes?: string | null
}

export interface TrialSource {
  id: string
  startedAt: string
  targetDurationDays: number
  status: string
  completedAt: string | null
  endedAt?: string | null
  vetName: string | null
  foodLabel?: string | null
  indication?: 'skin' | 'gi' | 'other' | null
  outcome?: 'improved' | 'no_change' | 'worse' | 'unsure' | null
  outcomeNotes?: string | null
  stoppedReason?: string | null
  /** CUL-1041 / migration 068 — §5.1's window provenance, read as ONE fact through
   *  `deriveWindowChange`. Optional because a display-only fixture may omit them and
   *  because PostgREST omits a column it cannot read; absent is "never moved".
   *
   *  `targetDurationDaysInitial` has a SECOND reader (CUL-1038): the coverage
   *  denominator's freeze, which measures the printed ratio over the DESIGNED window
   *  so no owner action can move it (TE-6, §5.4). The two uses agree about the value
   *  and differ about the question — this one asks "what did it move from", that one
   *  asks "what is the ratio over". Neither compares it against `targetDurationDays`
   *  to decide whether the window moved; that is `targetDurationSetAt`. */
  targetDurationDaysInitial?: number | null
  targetDurationSetAt?: string | null
  targetDurationVetDirected?: boolean | null
  allowedFoods?: TrialFoodSource[]
}

export interface TrialMealSource {
  id: string
  occurredAt: string
  meal: {
    foodItemId: string | null
    intakeRating: string | null
    foodType: string | null
    brand: string | null
    productName: string | null
    proteins?: string[] | null
    /** A MIXED BOWL (CUL-2052), read through `_shared/mealBowl.ts`. Then the fields
     *  above describe the bowl and name no food (T2); identity is per component. */
    bowl?: {
      status: 'mix' | 'incomplete'
      components: TrialMealComponentSource[]
    } | null
  } | null
}

export interface TrialMealComponentSource {
  foodItemId: string | null
  /** The component's food identity: the handle the report finds it by again. */
  foodKey: string
  snapshotLabel: string
  brand: string | null
  productName: string | null
  foodType: string | null
  proteins?: string[] | null
  primaryProtein?: string | null
  normalizedShare: number | null
}

export interface TrialDoseSource {
  eventId: string
  occurredAt: string
  medicationItemId: string | null
  adherence: string | null
  pairedEventId: string | null
  /** CUL-2525 — `how_given`: an unpaired dose logged in food is still a vehicle dose. */
  howGiven?: string | null
}

export interface TrialMedItemSource {
  id: string
  genericName: string | null
  brandName: string | null
  form?: string | null
}

export interface TrialMedicationSource {
  drugName: string
  isSupplement: boolean
  startedAt: string
  endedAt: string | null
  indication: string | null
  /** CUL-2509 — provenance, carried onto the overlap row: a regimen (false) or an ad-hoc dose group (true). */
  adHoc?: boolean
  /** The medication item behind the row, when one is recorded. */
  itemId?: string | null
}

export interface TrialArrangementSource {
  foodItemId: string
  foodLabel: string | null
  method: string
  activeFrom: string | null
  activeUntil: string | null
}

// ── The rendered shape ───────────────────────────────────────────────────────

/** A medication or supplement whose span overlaps the trial window (§7, element 1).
 *
 *  EXPLICITLY NOT JUDGED. Antipruritics are permitted throughout a trial and a
 *  2–3 week prednisolone course is a documented protocol, so an app that flagged
 *  steroids as a compliance violation would be scolding an owner for following
 *  their vet. Without this block a derm trial is unreadable: a steroid course and
 *  a successful elimination produce the identical improving curve. */
/** CUL-1919 — a course that ENDED BEFORE THE TRIAL BEGAN, but inside its masking tail of it.
 *
 *  A steroid stopped two days before Day 1 is still the confound a derm or GI trial most
 *  needs named, and `medicationOverlap` (a calendar overlap) cannot hold it. The rule is the
 *  Signal's (`lib/maskingSpans.ts`): a course that can mask a sign (or whose name the table
 *  cannot read) masks from its start to its end plus MASK_TAIL_DAYS. Not judged, like the
 *  overlap rows: it states the dates and lets the vet weigh them. */
export interface TrialMaskingTail {
  drugName: string
  isSupplement: boolean
  /** As recorded; null when the start could not be read. */
  startedAt: string | null
  /** The last day of the course (day key). */
  endedOn: string
  /** Whole days between the course's last day and the trial's first (≥ 1). */
  daysBeforeTrial: number
  /** True when the drug table could not read the name: it is taken as masking, the louder side. */
  unresolved: boolean
}

export interface TrialMedicationOverlap {
  drugName: string
  isSupplement: boolean
  /** As recorded; null only when the regimen predates any recorded start. */
  startedAt: string | null
  endedAt: string | null
  /** The overlap span, clipped to the trial window. */
  fromDate: string
  toDate: string
  daysOverlapping: number
  /** Still running at the window end — the "is this confound still in play?" answer. */
  activeAtWindowEnd: boolean
  overlapsLast7Days: boolean
  /**
   * PRESENCE-ONLY. True when the drug's name matches a known antibacterial AND the
   * trial's indication is 'gi'. §7: "a steroid's effect withdraws, a course of
   * metronidazole's effect on the microbiome does not."
   *
   * FALSE IS NOT A CLAIM. The match is over a name list, so an unlisted or
   * misspelled antibiotic reads false; no copy anywhere may say a trial was free of
   * antibiotics. The flag only ever ADDS a sentence.
   */
  antibacterialInGiTrial: boolean
  /**
   * RENDER-LAYER ONLY, never written by the builder (CUL-2440). Set by `withRecordOverlaps`
   * (medicationFacts.ts) on an ad-hoc drug whose record reaches before its window: the span
   * above has been re-dated from this earliest logged dose.
   */
  recordStart?: { firstDoseDay: string; atHistoryFloor: boolean }
  /**
   * RENDER-LAYER ONLY (CUL-2480, from #1428's cold read). Set beside `recordStart`: an ad-hoc drug
   * has no course, so its span in days ("87 d") reads as continuous cover. These are the doses the
   * row is made of: the days dosed in the trial days this report covers, and the doses on record in all.
   */
  adHocDoses?: { inTrialInWindowDays: number; onRecord: number }
  /**
   * CUL-2509 — BUILDER-WRITTEN PROVENANCE. True when the row was built from an ad-hoc (no-regimen)
   * dose group, false from a regimen. Name plus start day could not tell a regimen from an ad-hoc
   * group that began the same day, so the render left the ad-hoc row un-re-dated. Absent on a copy
   * stored before it: the render then falls back to that name-and-day guess.
   */
  adHoc?: boolean
  itemId?: string | null
  /**
   * CUL-2509 instance 3 — an ad-hoc row's DAYS dosed (administered doses, by local day) in the trial
   * days BEFORE this window, read from the lifetime dose record. Null when this window holds the
   * whole trial's head, or the lifetime read was not passed (unknown, never zero).
   */
  adHocEarlierTrialDoseDays?: number | null
  /** True when the dose pull was short: the count is a floor ("at least"). */
  adHocEarlierTrialDoseDaysIsFloor?: boolean
}

/**
 * RENDER-LAYER ONLY (CUL-2480 instance 4), set by `withRecordOverlaps`: an ad-hoc drug whose doses
 * on record run from before the trial's last day to after its first, with no overlap row (the
 * builder sees only the window's doses, and those all fell outside the trial). Doses during the
 * trial are not counted anywhere in the report, so the row says the span crosses the trial and
 * that the report does not count which doses fell in it. It never claims a dose was given then.
 */
export interface TrialRecordOnlyOverlap {
  drugName: string
  isSupplement: boolean
  route: string | null
  firstDoseDay: string
  lastDoseDay: string
  dosesOnRecord: number
  atHistoryFloor: boolean
  antibacterialInGiTrial: boolean
}

/** One permitted food, with the count §7 asks for ("DentaStix — 168 feedings"). */
export interface TrialPermittedFood {
  label: string
  role: TrialFoodRole
  allowedFrom: string
  allowedUntil: string | null
  /** In-range feedings that rung 1 permitted via this row. */
  feedings: number
  /** The row opened after the trial did — §7's "the set changed after started_at". */
  addedAfterStart: boolean
  /** The row's membership was closed before the window ended. */
  endedBeforeWindowEnd: boolean
  /**
   * The protein set read from this food's label, and whether a label was read at all.
   *
   * Rendered ON the allowed list because there is nowhere else it can go. Appendix B's
   * protein table holds MEAL foods only, so page 1's trailing "Full protein sets in
   * appendix B" pointed a vet at a table that does not contain the treats — and round 4
   * found the second-most-fed item in the record ("Royal Canin Hydrolyzed Treats ×39")
   * with no ingredient data anywhere in the document. The same page warns that "a
   * vet-approved extra that carries a second protein is as trial-invalidating as a
   * contaminated primary diet, and less likely to be noticed", so withholding the set
   * for 39 feedings defeats the report's own stated hazard. Empty + `panelRead: false`
   * is silence about an unread label, never an all-clear (D10).
   */
  proteins: string[]
  panelRead: boolean
  /** CUL-1979 — photo-read vs owner-entered, for the provenance note beside a
   *  contamination claim about this food. Optional for the fixture corpus. */
  source?: ProteinSource
  /**
   * CUL-2492: the food's ingredient panel was captured and read (`mayClaimCompleteProteinSet`, the
   * verdict behind every "ingredient list not captured" marker). Optional for the fixture corpus and
   * frozen snapshots; absent is read as NOT read, never as read.
   */
  panelComplete?: boolean
}

/** C5, ruled: the symptom trend is rendered AGAINST logging density over the same
 *  window. An owner-logged event stream decays with attention — highest at trial
 *  start, lowest by week 6 — so a falling symptom count is biased toward apparent
 *  improvement and a vet cannot tell a real remission from a tiring owner.
 *  Measure and disclose the bias; do NOT correct it with an owner-scored severity
 *  instrument the app has refused on every event type (A-1 REJECTED). */
export interface TrialLoggingDensity {
  /**
   * TWO SERIES, AND NO VERDICT — because there is no third series to adjudicate with.
   *
   * The cold read broke both single-series versions of this, in opposite directions,
   * and the pair of failures is the finding:
   *
   * - denominating on ALL events let habitual, app-prompted meal logging saturate it,
   *   so a 12 → 1 itch collapse rendered *"Logging held up … a change in symptom
   *   counts is not explained by a change in how often anything was logged"* — the
   *   report certifying the exact artefact C5 exists to disclose;
   * - denominating on NON-MEAL events fixed the saturation and bought a worse bug: on
   *   a pet whose only discretionary logs ARE its symptoms, the series **is** the
   *   symptom series (11 + 6 = the 17 charted symptom events), so *"Logging fell over
   *   the trial, so a fall in symptom counts cannot be separated from the fall in
   *   logging"* is a tautology that revokes the trial's own result. A vet reading it
   *   tells the owner six weeks were wasted.
   *
   * Neither verdict was in C5, which says the trend is *rendered against* density — not
   * adjudicated by it. Round 4 deleted the verdict and rendered both series, naming the
   * circularity in the non-meal one rather than hiding inside it. **Round 5 rejected
   * that too, and was right:** naming a defect does not repair it. Its label
   * ("any other event") was also simply false — treats are meal-typed, and doses and
   * weigh-ins are not in the event table at all, so on both artifacts the series was
   * *exactly* the symptom count (Cooper 11/6 = his 11 and 6 symptom days; Mira 2/3 =
   * her 5 vomiting days), while 65 treat feedings, 3 weigh-ins and 2 doses went
   * uncounted. A row that prints the symptom count and then says "read the symptom
   * counts below against these" induces the misreading it exists to prevent.
   *
   * So only the MEAL series survives. It is the one that answers C5's actual question —
   * did the owner keep logging? — without circling, because it is independent of the
   * symptom count by construction: 43-of-43 across both halves really does mean nobody
   * disengaged, and 16-of-16 → 0-of-16 really does mean they did. The symptom charts
   * already carry their own days-logged denominators. A second series that is either
   * circular or empty adds nothing a vet can use.
   */
  meals: { firstHalf: { daysLogged: number; days: number }; lastHalf: { daysLogged: number; days: number } }
}

/**
 * CUL-2481 — a food fed after the trial that was never on its list, with its feedings DURING the
 * trial when there were any (off-diet by construction, dated in appendix C). `inTrial` absent is a
 * stored copy from before the field; null is "none in the range this report covers".
 */
export type TrialNewFood = NewFoodIntroduced & { inTrial?: { feedings: number; firstDate: string } | null }

/** One off-diet feeding, resolved by `classifyFeeding` (§5.3). */
/** CUL-3119 — an incomplete bowl the classifier could not call: an unknown exposure. */
export interface TrialUnknownBowl {
  eventId: string
  occurredAt: string
  dayIndex: number
  label: string | null
  /** A visible component is the trial diet. */
  withTrialDiet: boolean
}

export interface TrialExposure {
  eventId: string
  occurredAt: string
  dayIndex: number
  label: string | null
  classification: FeedingClassification
  /**
   * A symptom was logged inside the species' forward challenge window after this
   * feeding (`isWithinChallengeWindow` — dog 14d, cat 7d, forward only, never
   * same-day). TIMING ONLY. It is not a cause, not an attribution and not a
   * finding: an unlogged exposure is always possible, so no pairing can be
   * exclusive. It exists so the two series can be read side by side rather than
   * re-derived by whichever surface draws them next.
   */
  symptomInChallengeWindow: boolean
  /**
   * #6 — rung 3 fires for TWO different reasons and the copy asserted only one.
   * `off_diet_unrecognised` means "not on the list", and that is reached both when no
   * ingredient panel was ever captured AND when the panel WAS read and carried nothing
   * unsanctioned. The adversarial pass produced the contradiction from §5.4's own
   * premise: an owner re-photographs the bag, extraction mints a duplicate row, and
   * Appendix C rendered `Not on the trial's list; ingredients not read | Soy | ×23` —
   * the cell saying the ingredients were not read, beside the protein that was read,
   * for 23 feedings of the prescribed diet. That is this PR's own new AC ("every
   * caption is checked against the code beneath it") failing inside the PR that added
   * it, and it hides the duplicate the vet most needs to spot.
   */
  panelWasRead: boolean
  /** CUL-2816 (QUIET) — a mixed bowl whose record lacks one of its foods, so the protein the
   *  headline names is not the bowl's whole exposure. Absent on a stored copy reads as false. */
  incompleteBowl?: boolean
  /** B-529/R7(c) — was the antigen arm actually consulted for this feeding? The
   *  "Why it's here" column asserts an all-clear on rung 3 when a panel was read,
   *  and that inference is only valid if something looked. False means "not
   *  checked", which is a different sentence. */
  attributionChecked: boolean
  /**
   * The date this same food *did* become permitted, when it is later than this
   * feeding — so the Why column can name the reason that actually placed the row here.
   * `null` when the food is never on the list (the ordinary case).
   */
  permittedLaterFrom: string | null
  /**
   * The allowed-set role that later permission carried (CUL-746). Page 1 has no item
   * column, so once the dated-membership clause leads it must say WHICH food — and
   * `primary_diet` is the one that inverts the reading: those feedings are the trial
   * diet itself. Read off the same re-classification as `permittedLaterFrom`, never a
   * second lookup, so the two can never name different allowed rows.
   */
}

/**
 * CUL-1041 §5.1 — THE WINDOW MOVED, AND WHEN. Null when it never did.
 *
 * `target_duration_days` is overwritten in place, so an 8-week trial extended on day
 * 56 is byte-identical, everywhere, to a 12-week trial started on day 1 (TE-4) — and
 * *that the signs had not resolved at eight weeks* is the finding the extension is
 * evidence of. These are the fields that let the report say so.
 *
 * DERIVED HERE, NOT IN THE RENDERER, because placing the move on a trial day needs
 * `ctx.startDayIndex` and the report's timezone, neither of which `render.ts` can
 * see. A consumer re-deriving a bound at a layer that cannot see the clip is the seam
 * mistake rounds 2/3/4 of the trial block each paid for once.
 */
export interface TrialWindowChange {
  /**
   * `target_duration_days_initial` — the window the trial was DESIGNED against.
   *
   * NULL means NOT RECORDED and is never rendered as a number: a trial created between
   * migration 068 and the PR 2 write path lands here, and so does any row written by a
   * path that stamped `set_at` without it. The clause degrades to naming the date.
   */
  fromDays: number | null
  /**
   * `target_duration_set_at` as a local day key. Null only when the stored value does
   * not parse — a corruption, not a state any write path produces. The clause is still
   * rendered without it, because hiding the move is the defect this whole object
   * exists to close, and a floor may only ever move toward disclosing more.
   */
  movedOnDate: string | null
  /**
   * The TRIAL DAY the move landed on — the clinical signal, per §5.1: a window
   * extended at day 56 says the signs had not resolved at eight weeks.
   *
   * Null when the stamp predates `started_at`. `trialDayCounter` floors at 1, so
   * taking it unconditionally would print "day 1" for a move that happened before the
   * trial began — a confident wrong number in place of an honest silence.
   */
  movedOnDay: number | null
  /**
   * How far past the ORIGINAL window the trial has run, as of now. Null when it has
   * not, or when the original window was never recorded.
   *
   * This is the sentence the extension deletes: `daysPastTarget` is computed against
   * the CURRENT target, so one tap turns *"day 50 — 22 days past the 28-day window"*
   * into *"day 50 of 64"*, removing the report's only staleness disclosure in the same
   * breath that changes the stated window length.
   *
   * ⚠️ IT IS ANCHORED ON NOW, NOT ON THE MOVE, AND THE DIFFERENCE IS THE WHOLE POINT
   * (`adversarial-reviewer`, 2026-09-17, executed). The first cut computed
   * `movedOnDay - fromDays` — how far past the prior window the trial already was WHEN
   * it moved — which welds the FIRST window to the LAST change, the exact weld the verb
   * beside it was reworded to avoid. Run against the spec's own D5 ladder: a cat·gi
   * trial on the 42-day default whose owner meets `This trial is done` at days 42, 56
   * and 70 and taps `Keep going` each time. `stateFor` returns `milestone` only at
   * `overrunDays === 0`, so **every tap is exactly on time and the trial is never past
   * its window** — and the report printed *"Window extended from 42 days; last moved
   * Jun 27 (day 70) — 28 days past that window."* An adherence accusation §6.9 forbids
   * even when the arithmetic is right, over a history that did not happen. The same
   * three column values are also produced by one 42→84 move after a real 28-day
   * overrun, and D2(a) chose three columns over a history table, so **the record cannot
   * tell those apart and must not assert either.**
   *
   * `trialDaysElapsed - fromDays` asserts only what the record holds: the trial's own
   * length against the window it was designed for. True under one move and under five,
   * and a statement about the TRIAL rather than about when the owner acted.
   */
  daysPastOriginalWindowNow: number | null
  /**
   * `target_duration_vet_directed === true`, and ONLY that.
   *
   * NULL and FALSE are deliberately indistinguishable and both mean SILENCE. An
   * unchecked box is never rendered as "the owner did this on their own" — the
   * two-sided rule the trial spec already applies to off-diet marking, where a mark's
   * absence is never a verdict. TRUE means the OWNER checked a box, never that a vet
   * was consulted, which the app cannot verify and must never assert.
   */
  vetDirected: boolean
  /**
   * The verb, which FOLLOWS THE ARITHMETIC rather than the feature's name.
   *
   * `shortened` is reachable — TE-3 makes the mid-trial sheet forward-only, but the
   * shipped milestone path and any pre-068 row are not bound by it — and it is the
   * direction §5.2 is about: a 56-day trial shortened to 28 and marked complete prints
   * *"Ran its course — the full window was completed."* Naming a shortening
   * "extended" would hide exactly the move that laundering needs hidden. `changed` is
   * the honest word when `fromDays` is null or equal to the current target.
   */
  direction: 'extended' | 'shortened' | 'changed'
}

/**
 * §5.1's window provenance, resolved from the three columns migration 068 added.
 *
 * THE PREDICATE IS `targetDurationSetAt != null`, never `initial !== current` — stated
 * in the column's own COMMENT and true for two independent reasons: two equal numbers
 * are also what a corrected typo looks like, and a trial created between 068 and the
 * PR 2 write path can move its window with a NULL initial. On null, the other two
 * columns are not read at all.
 */
export function deriveWindowChange(
  trial: Pick<
    TrialSource,
    | 'targetDurationDays'
    | 'targetDurationDaysInitial'
    | 'targetDurationSetAt'
    | 'targetDurationVetDirected'
  >,
  startDayIndex: number,
  /** The trial's OWN elapsed length (`trialDaysElapsed`) — the span a trial day may
   *  name. Bounded at `min(today, its end)`, so it also bounds a future-dated stamp:
   *  `extendTrial` writes `new Date().toISOString()` from the DEVICE clock. */
  trialDaysElapsed: number,
  timeZone: string | null,
): TrialWindowChange | null {
  const setAt = trial.targetDurationSetAt
  if (!setAt) return null

  const movedIdx = dayIndexOfValue(setAt, timeZone)
  const fromDaysRaw = trial.targetDurationDaysInitial
  // A non-positive initial is not a window, so it is "not recorded" rather than a
  // number to print. `target_duration_days` is INTEGER NOT NULL and the app writes
  // positives, but this column is nullable with no CHECK and is backfilled from a
  // sibling, so the render must not be the first thing that assumes its range.
  //
  // ⚠️ TRUNCATE FIRST, THEN RANGE-CHECK. The first cut checked `> 0` on the raw value
  // and truncated after, so `0.5` passed the guard and printed *"extended from 0
  // days"* — the one output the guard's own comment says it exists to prevent
  // (`adversarial-reviewer`, 2026-09-17). A guard that runs on a different value than
  // the one it admits is not checking the value it admits.
  const fromDaysWhole =
    typeof fromDaysRaw === 'number' && Number.isFinite(fromDaysRaw) ? Math.trunc(fromDaysRaw) : null
  const fromDays = fromDaysWhole !== null && fromDaysWhole > 0 ? fromDaysWhole : null

  // ── THE TRIAL DAY IS BOUNDED AT BOTH ENDS, AND ONLY ONE END WAS GUARDED ──────
  //
  // `trialDayCounter` floors at 1, so an early stamp printed "day 1" for a move made
  // before the trial began — guarded from the first cut, with a comment saying why.
  // The upper end had neither (`adversarial-reviewer`, 2026-09-17, executed): a stamp
  // past the trial's own span produced "day 390" on a trial whose counter is 56, "day
  // 50" on a completed trial that has thirty, and — on a device whose clock runs fast
  // — a move "last moved" a week in the future. C-37's tell, exactly: if you reach
  // outside the window, check you reach for the accusing number too.
  //
  // `trialDaysElapsed` is the trial's own span, so a move outside it has no trial day
  // to name. The date survives; the day does not, on the same reasoning as the lower
  // bound — correct-but-partial beats confidently wrong.
  const elapsedEndDayIndex = startDayIndex + Math.max(0, trialDaysElapsed - 1)
  const movedOnDay =
    movedIdx !== null && movedIdx >= startDayIndex && movedIdx <= elapsedEndDayIndex
      ? trialDayCounter(startDayIndex, movedIdx)
      : null

  const current = trial.targetDurationDays
  const direction: TrialWindowChange['direction'] =
    fromDays === null || fromDays === current
      ? 'changed'
      : fromDays < current
        ? 'extended'
        : 'shortened'

  return {
    fromDays,
    movedOnDate: movedIdx !== null ? dayKeyFromIndex(movedIdx) : null,
    movedOnDay,
    daysPastOriginalWindowNow:
      fromDays !== null && trialDaysElapsed > fromDays ? trialDaysElapsed - fromDays : null,
    vetDirected: trial.targetDurationVetDirected === true,
    direction,
  }
}

/**
 * The switch onto the trial diet, DERIVED from the record at read (Mixed meals, CUL-2052;
 * spec §6, P-6). Never a state, never moved Day 1, and printed beside the owner-entered
 * Day 1 rather than in place of it. Null when there is no trial-diet feeding before Day 1
 * and nothing after Day 1 contradicts it: the report then says nothing new.
 */
export interface TrialTransitionBlock {
  /** The earliest trial-diet feeding before Day 1, inside the lookback. */
  firstFedDate: string | null
  firstFedMixed: boolean
  /** The trial diet's share of that bowl, as the owner estimated it (null: unknown). */
  firstFedShare: number | null
  /** Local days before Day 1 the trial diet was fed at all, and those with a mixed bowl. */
  fedDaysBeforeDay1: number
  mixedDaysBeforeDay1: number
  otherFoodLabels: string[]
  /** The first day of trial-food-only feeding, when it is later than Day 1 ('after'), or
   *  'unknown' when the record cannot say; null when the run reaches Day 1 (nothing
   *  to add beside the owner's date). */
  firstExclusive: { kind: 'after'; date: string } | { kind: 'unknown' } | null
}

export interface TrialBlock {
  id: string
  status: 'active' | 'completed' | 'abandoned'
  startedAt: string
  /** `ended_at` (B-455) — present on BOTH completed and abandoned trials. */
  endedAt: string | null
  targetDurationDays: number
  /** CUL-1041 §5.1 — the provenance of the number above, or null when the window has
   *  never moved. `targetDurationDays` alone cannot tell a 12-week trial from an
   *  8-week one that was extended (TE-4); this is what can. */
  windowChange: TrialWindowChange | null
  vetName: string | null
  indication: 'skin' | 'gi' | 'other' | null
  species: TrialSpecies

  /** Every `primary_diet` label in force over the range (a real trial is often a
   *  wet and a dry of the same diet — §4.1's multi-food ruling). Falls back to
   *  `diet_trials.food_label` when the allowed set never hydrated. */
  trialDietLabels: string[]

  /** Day N as of the window end. NEVER rendered as "day N of M" when it exceeds
   *  the target — see `daysPastTarget` (B-457's sibling on the report). */
  dayCounter: number
  daysPastTarget: number

  /** The ONE overlap range both §5.1 metrics are computed over (`max(scope start,
   *  trial start, first log) … min(today, ended_at, scope end)`), rendered
   *  explicitly because a window-scoped numerator over a trial-scoped denominator
   *  is what made a well-logged 8-week trial read "27 / 56". */
  rangeStartDate: string
  rangeEndDate: string
  /** The range starts later than the trial did (a report scope or a first log clipped it). */
  rangeClipped: boolean
  /**
   * THE EVIDENCE SPAN — every row every count on this block was computed over.
   *
   * `range*` above is the COVERAGE window and is clipped at both ends (head by
   * §10 S3, tail by B-422's overrun rule). Round 2 converted the itemisation loop
   * to the evidence window and left five other consumers reading `range*` as if
   * it were one; round 3 executed all five. So the rule, stated where it can be
   * checked: **a field is an EVIDENCE bound if losing a row changes what the
   * report says, and every such field reads these two. `range*` may only ever
   * appear next to the word "coverage."**
   *
   * What round 3 found reading the wrong one: the safety band's own dates (176
   * days of refusals dated inside a 98-day window, last refusal reported 79 days
   * early), `weightDuringTrial`'s containment gate (a MORE RECENT weigh-in
   * deleted the weight-loss sentence from the B-494 band), Appendix C's caption
   * (excluded rows in its own table), and the dagger footnote's base rate
   * (understated 2.5×).
   */
  evidenceStartDate: string
  evidenceEndDate: string
  /**
   * CUL-2441 — the in-window local days carrying a meal-type event, ascending: the SAME series as
   * `loggingDensity` (C5), so the record line under the owner's read names the un-logged days by
   * the predicate the "Symptoms vs logging" row beside it uses. A day holding only a dose is not a
   * day the owner was watching meals, and counting it as logged read a dose-only week as attended.
   * Optional: a stored copy assembled before it lacks it, and the line then says so.
   */
  mealLoggedDayKeys?: string[]
  /** §10 S3 — days between `started_at` and the first log, reported as UNTRACKED
   *  rather than counted as failure. Only ever non-zero when the range opens on
   *  the trial's own first day (B-600): a scope that opens the range mid-trial has
   *  no basis for the claim and does not get the allowance. */
  untrackedDaysBeforeFirstLog: number
  /**
   * CUL-1038 — `TrialRange.closedByOverrun`: this trial has a target, nobody
   * ended it, and the calendar is past the window it was DESIGNED against, so the
   * coverage ratio is measured over that window while the day counter keeps
   * climbing. The disclosure B-422's own clip comment has cited since it shipped
   * and no surface rendered (C-38).
   *
   * It describes the TRIAL's state, not the clip's arithmetic — true even where a
   * narrow report scope was already the binding constraint — so a sentence built
   * on it may say how coverage is MEASURED and may not assert that the printed
   * range ends where the window did. And it is not "the window moved": that
   * question is `target_duration_set_at`, which nothing writes yet (PR 2).
   */
  coverageClosedByOverrun: boolean
  /** CUL-1038 R2 — the same record over the window CURRENTLY IN FORCE. Equal to
   *  `coverage` on every un-extended trial; where they differ, the difference is
   *  the span the printed ratio excludes and how much of it is logged. */
  gateCoverage: { daysLogged: number; daysElapsed: number } | null
  /**
   * B-600 — ELAPSED TRIAL DAYS THIS REPORT'S SCOPE LEAVES OUT, either side.
   *
   * The block's day counter counts the TRIAL; everything else in it is computed
   * over the OVERLAP. On the first report of a trial those coincide and this is
   * `{0, 0}`. On the second — the one an owner sends at or after a recheck, where
   * `since_visit` opens the window at the visit — they do not, and every sentence
   * in the block that names "the trial" is claiming ground the record in front of
   * it does not cover.
   */
  trialDaysOutsideRange: { before: number; after: number }
  /** The trial's OWN elapsed length. `dayCounter` is bounded at the evidence end and
   *  is not this; the two differ by `trialDaysOutsideRange.after`. Anything rendering
   *  "a trial that has run N" reads THIS. */
  trialDaysElapsed: number
  /**
   * B-613 — THE TRIAL'S OWN ELAPSED SPAN, as local-day indices: `started_at` to
   * `min(today, its end)`. The same span `trialDaysElapsed` measures, expressed as
   * the two bounds instead of a length.
   *
   * It exists because `trialDaysOutsideRange` says HOW MANY trial days this window
   * leaves out and nothing in the block could say WHICH ONES, so a consumer asking
   * "what was logged in the cropped days?" had to reconstruct the bounds from
   * `scope.startDayNum - before`. That reconstruction is only valid while
   * `before > 0`, and it is the same seam mistake rounds 2/3/4 paid for three times
   * — a consumer re-deriving a bound at a layer that cannot see the clip. So the
   * bounds are published from where `ctx.startDayIndex` and the elapsed length both
   * live, and `elapsedEnd - elapsedStart + 1 === trialDaysElapsed` is an identity
   * asserted as one.
   *
   * ⚠️ THIS IS NEITHER AN EVIDENCE BOUND NOR A COVERAGE BOUND. It is the TRIAL, not
   * the report's view of it — deliberately wider than both `range*` and `evidence*`
   * — so no count over the record may be bounded by it. Its only sanctioned use is
   * asking what falls OUTSIDE this report's window but inside the trial.
   */
  elapsedStartDayIndex: number
  elapsedEndDayIndex: number

  coverage: { daysLogged: number; daysElapsed: number } | null
  /** §6 — the derived switch, or null when there is nothing to add (CUL-2052). */
  transition?: TrialTransitionBlock | null
  /** §6.3 — foods fed after the trial ENDED that were never on its list, each with the
   *  symptoms in its forward windows SIDE BY SIDE, never as attribution. Empty while
   *  the trial runs. */
  newFoods?: TrialNewFood[]
  exposures: {
    totalFeedings: number
    /** A FLOOR, never a total (§5.2). */
    offDiet: number
    /** Of `offDiet`: mixed bowls that also held the trial diet (§6.2). */
    mixedWithTrialDiet?: number
    byRung: { derived_protein: number; unrecognised: number }
    /**
     * Exposures whose food IS on the allowed list, just not on the day it was fed — the
     * THIRD reason a row can be here. Round 5 caught page 1 saying "Of those 4: 4
     * carried a protein the trial diet does not" while appendix C's Why column showed
     * three protein rows and one dated-membership row, so a vet cross-checking got 4
     * against 3 and the timing violation never surfaced on page 1 at all.
     *
     * NOT orthogonal to the rungs, which is what this comment used to claim and what
     * the round-5 fix was built on (CUL-746). Every off-diet feeding carries a rung —
     * only rungs 2 and 3 ever set `offDiet` — so these rows are ALSO inside `byRung`,
     * and rendering both as independent counts reported the same feedings twice under
     * two reasons. They are one population seen two ways, and the renderer resolves it
     * by PRECEDENCE (`exposureReasonOf`), never by addition.
     */
    fedBeforePermitted: number
    /** Feedings naming no food — excluded from BOTH sides above and disclosed. */
    unclassifiable: number
    items: TrialExposure[]
    /**
     * CUL-3119 (QUIET) — the incomplete bowls inside `unclassifiable`: a mixed bowl whose record
     * lacks a food and whose visible foods are not off the list. The missing food is an UNKNOWN
     * EXPOSURE: never counted off-diet (the record does not show a break) and never "named no
     * food" (it named one). Appendix C, the headline and the floor sentences list it by its day.
     * Absent reads as empty.
     */
    unknownBowls?: TrialUnknownBowl[]
  }
  antigenTally: AntigenTallyEntry[]
  permittedFoods: TrialPermittedFood[]
  allowedSetChangedAfterStart: boolean
  /** The allowed set never arrived (or holds no usable `primary_diet` row), so
   *  §5.3 could not run. Everything exposure-shaped is withheld and the report
   *  says so — silence, never a clean read. */
  allowedSetUnavailable: boolean

  interpretability: Interpretability
  /** §7.2's one sentence. Null below `MIN_INTERPRETABLE_DAYS` (`not_yet`). */
  interpretabilityStatement: string | null
  belowCoverageFloor: boolean
  /** PR 5's one-directional gate, verbatim: FALSE ⇒ the module computed a reason
   *  the affirmative sentence is false (a refused trial diet, an off-list bowl, an
   *  oral-route dose, a feeding naming no food). */
  mayClaimAllMatched: boolean
  /**
   * THE GATE EVERY SURFACE ON THIS REPORT ASKS. `mayClaimAllMatched` plus the three
   * report-level reasons the sentence is unsayable that PR 5 has no way to know
   * about:
   *
   *   • the allowed set never arrived — nothing was checked against anything;
   *   • the record is below the coverage floor — §5.2 is TWO-SIDED, and more days
   *     missing than present cannot evidence a clean elimination any more than it
   *     can evidence a dirty one;
   *   • the trial was STOPPED because the pet would not eat it — a diet that was
   *     not eaten cannot be read as one that was followed, and that is a rule, not
   *     a copy preference (the round-1b Jordan finding: "All 54 matched the trial
   *     diet" rendered three lines above "wouldn't eat it").
   *
   * It exists as ONE field because the affirmative sentence has three renderers —
   * the At-a-glance tile, the page-1 record line, and Appendix C's empty row — and
   * a rule re-derived in three places is a rule that will hold in two of them. The
   * refusal case is exactly how that was found.
   */
  mayStateRecordClean: boolean

  oralRoute: OralRouteExposure[]
  /**
   * CUL-2525 — doses by mouth given inside a food ON the allowed list, over the same doses and
   * window as `oralRoute` (one decision, `doseRouteOf`). Not exposures; page 1 and appendix B
   * state them so a vet can see a vehicle was in play. Optional: older copies lack it.
   */
  oralRouteOnList?: OralRouteOnList[]
  /**
   * `startRecorded` is FALSE when the bowl's `active_from` was never captured (B-233: the
   * column holds the day the owner first LOGGED the food, not the day the bowl went down,
   * and it is routinely null). The trial block asserts such a bowl was available
   * "continuously" alongside the trial — which is the right default, and is an INFERENCE.
   * Cold-read secondary (B-532): saying "continuously" without saying the dates are not
   * recorded reads as an observed fact, and "Reading the trend" says "start not recorded"
   * about the same bowl four sections down, so the document disagreed with itself.
   */
  arrangementExposures: Array<{ label: string | null; startRecorded: boolean }>
  /**
   * ANY free-choice bowl overlapping the trial — including one holding the trial diet
   * itself, which `arrangementExposures` is empty for by construction (it lists only
   * OFF-LIST bowls).
   *
   * Exposed because `mayClaimAllMatched` withholds the clean sentence on it (B-529's
   * "unobservable is not clean") and the render had no way to say why: with an on-list
   * bowl the page printed *"see 'Also during the trial' below"* while that row was
   * never emitted, so page 1 pointed at a section that does not exist — the class the
   * round-5 cold read treated as blocking (B-599).
   */
  intakeNotDirectlyObserved: boolean
  /**
   * FINDINGS ONLY (B-529/R7). `trialContamination` now also returns facts whose
   * only content is `derivedFromPrimary` — a hydrolysed diet naming its own
   * source twice (`hydrolyzed chicken` on the front of pack, `chicken` on the
   * panel). Those are NOT contaminations, and the filter is applied HERE, at the
   * snapshot boundary, rather than in the render.
   *
   * Doing it at the boundary is deliberate: five render sites consume this array
   * and four of them branch on `.length`, so letting a kin-only fact through
   * would print an empty "Label contamination" block AND — via `render.ts:1536`
   * — keep generating the caveat that suppresses the earned interpretability
   * statement, which is precisely half of the defect R7 exists to remove. One
   * filter at the source cannot be forgotten by the sixth consumer.
   *
   * Nothing is hidden from the reader as a result: appendix B renders each
   * food's protein set verbatim, so both terms are still on the page — the
   * report simply stops calling their co-occurrence a contamination.
   */
  contamination: ContaminationFact[]
  /**
   * B-529/R7(c) — labels of the `primary_diet` foods that carry no designated
   * main protein anywhere in this range, so the antigen tally was DARK for part
   * of it.
   *
   * Rendered, not merely carried. R7(c) says the arm "goes quiet and says why",
   * and the first cut said why on the owner's card and nowhere on this page —
   * the surface the ruling exists to protect. An unexplained short tally on a
   * report that teaches the reader to scan for antigens is read as a negative
   * result, which is the B-494 rule ("a page that teaches the reader to scan a
   * zone may not leave that zone silent") and the reassurance-on-absence
   * `clinical-guardrails` forbids. Empty on every trial whose foods are all
   * designated, which is the ordinary case.
   */
  antigenAttributionPaused: string[]
  /** B-529 — the arm was dark for at least one feeding, whether or not a food can
   *  be named. A `primary_diet` membership gap darkens it with nothing to name,
   *  and gating on the list's length let that state keep the clean sentence. */
  antigenArmDark: boolean
  trialDietRefusal: TrialDietRefusal | null
  /**
   * THE SAME FACT, OVER THE WHOLE RANGE — because a report is a history and PR 5's
   * `trialDietRefusal` is a now-fact.
   *
   * `REFUSAL_WINDOW_DAYS = 14` is a recency bound, and it is right for the CARD: it
   * exists so a wobble during the transition week cannot latch the card into a
   * viability state for the remaining fifty days. Consumed by a REPORT it silently
   * changes meaning. The adversarial pass produced it: a cat that refused every bowl
   * for days 1–21 of a 42-day trial and then ate normally rendered `84 feedings in
   * total — 64 matched, 20 did not` plus *"supports interpreting it"*, with the word
   * "refused" appearing nowhere in the trial block — and `weightDuringTrial`, which
   * only renders inside the refusal branch, vanished with it.
   *
   * That directly violates this PR's own rule: an adherence figure of ANY shape reads
   * a diet that went uneaten as one that was followed. The rule was being enforced
   * for 14 days out of a 56-day document.
   *
   * Same floors, same `feedingWasFinished` predicate — only the window differs, so
   * there is one definition of "not being eaten" and two windows over it, each named.
   */
  rangeRefusal: TrialDietRefusal | null
  /**
   * Does `rangeRefusal` span more than one EPISODE (`REFUSAL_MIN_SPAN_MS`)?
   *
   * ABSENT FROM THIS INTERFACE UNTIL B-494 NEEDED IT, and its absence was a defect the
   * moment `rangeRefusal` stopped merely narrating the trial block. The range fact drops
   * the span guard deliberately — right for a HISTORY, where a multi-week refusal is the
   * failure mode — but B-494 promoted the same fact to an above-the-fold ESCALATION, and
   * `dietTrialCard.ts` refuses to let a present-tense register speak without it. Executed:
   * three refusals in one 3.5-hour bout straddling local midnight fired the vet report's
   * safety band ("Diet not eaten … across 2 days", plus the feline lipidosis window) over a
   * record the owner's own card is silent on. One record, two surfaces, opposite answers,
   * with the VET's artifact taking the louder one — and the report could not add the guard
   * because the fact it needed was not on this type.
   */
  rangeRefusalSpansEpisodes: boolean
  /** CUL-2565: the refusal check's own counts over the range, fired or not (`TrialFacts.refusalCheck`).
   *  Optional so a snapshot frozen before it existed still renders. */
  refusalCheck?: { rated: number; days: number; population: 'trial_diet' | 'meal_record' }
  /**
   * CUL-2479 — the in-range feedings that carried the trial diet (rung 1 on a `primary_diet` row,
   * or a mixed bowl holding it), by event id. The report's intake flag reads every meal; this is
   * how the trial block knows when the meals behind it were the trial diet. Optional: a stored
   * copy assembled before it existed reads as unknown, never as "not the trial diet".
   */
  trialDietFeedingEventIds?: string[]
  /**
   * CUL-2715 — the owner's intake grades on the in-range feedings rung 1 permitted as the trial
   * diet (a `primary_diet` row; mixed bowls are left out, their ratings are the bowl's), in scale
   * order. The refusal box states them beside a total refusal only when they add up to the
   * refusal fact's rated count, so a grade never speaks for feedings it does not cover. Optional:
   * a stored copy assembled before it existed prints no grades.
   */
  trialDietIntakeGrades?: Array<{ rating: string; count: number }>
  /** PR 3's token. `refused` is load-bearing: §4.3 routes it to the intake-decline
   *  HEALTH lane and forbids rendering it as a compliance outcome. */
  stoppedReason: string | null
  outcome: 'improved' | 'no_change' | 'worse' | 'unsure' | null
  outcomeNotes: string | null

  medicationOverlap: TrialMedicationOverlap[]
  /** CUL-1919: courses that ended before the trial whose masking tail reaches into it. The builder
   *  writes the regimens and the window's ad-hoc groups; `withRecordOverlaps` (medicationFacts.ts)
   *  adds ad-hoc courses the window cannot see from `medicationHistory`. Optional: a stored copy built
   *  before it existed renders as it did then (no tail rows), unless its history holds one. */
  maskingTailOverlap?: TrialMaskingTail[]
  /** CUL-2480 instance 4: render-layer only, never written by the builder (`withRecordOverlaps`). */
  recordOnlyOverlap?: TrialRecordOnlyOverlap[]
  loggingDensity: TrialLoggingDensity | null
  /** The species' forward challenge window in days — the legend for
   *  `symptomInChallengeWindow`. */
  challengeWindowDays: number
  /**
   * The dagger's HONEST base rate: the share of in-range days on which a feeding would
   * have earned the marker, i.e. days with any symptom inside the following
   * `challengeWindowDays`. Percent, 0–100.
   *
   * The footnote used to disclose the SYMPTOM-DAY rate instead (17 of 46 days, 37%),
   * which is a different quantity and always the smaller one — cold read round 6 worked
   * the real figure out by hand from appendix A and got **83%**: itching ran May 21 –
   * Jun 25 with no gap wider than 5 days, so every feeding date from May 18 to Jun 24
   * qualified. Disclosing 37% where the operative rate is 83% makes "it marks 3 of 4
   * rows" read as selective when it is very nearly unavoidable — in the footnote whose
   * entire purpose is to admit the marker does not discriminate on a dense record.
   */
  challengeMarkerBaseRatePct: number
}

// ── Trial selection ──────────────────────────────────────────────────────────

/**
 * Which trial does this report describe?
 *
 * The old answer was `dietTrials.find(t => t.status === 'active')`, which has a
 * failure mode §11 names outright: "the day after the owner taps Complete, the
 * trial section, coverage, off-diet list and clinical framing all vanish and the
 * window falls to the 90-day fallback. The most valuable report this feature
 * produces would be the one it destroys." PR 6 (the completion milestone) is
 * gated on this function existing.
 *
 * So: the trial whose SPAN OVERLAPS THE WINDOW, active or ended. An active trial
 * wins over an ended one (a pet has at most one active trial — migration 040's
 * UNIQUE partial index); among equals, the most recent start.
 */
/**
 * The trial's LAST DAY — declared or effective (B-422).
 *
 * `trialEndValue` answers "when did the owner say it ended", which is null for
 * every trial nobody ended — and since nothing auto-completes a trial, that is
 * the STEADY STATE rather than an edge. Read literally it means a trial started
 * eighteen months ago and never closed is still "running" today, so it wins the
 * `active` rank forever, anchors every report on itself, and never ages out of
 * the ended-trial grace because it never enters it.
 *
 * So the last day is the EARLIER of the declared end and the B-422 effective
 * end. Deriving one value here, rather than adding a second staleness branch to
 * each caller, is what keeps the grace machinery singular: an overrun trial is
 * simply a trial that ended on its effective end, and `endedGraceDays` /
 * `TRIAL_ANCHOR_GRACE_DAYS` then govern its afterlife exactly as they govern a
 * completed one.
 */
export function trialLastDayNum(t: TrialSource, timeZone: string | null): number | null {
  const ends = [
    dayIndexOfValue(trialEndValue(t), timeZone),
    trialEffectiveEndDayIndex(
      { startedAt: t.startedAt, targetDurationDays: t.targetDurationDays },
      timeZone ?? undefined,
    ),
  ].filter((v): v is number => v !== null)
  return ends.length > 0 ? Math.min(...ends) : null
}

export function selectReportTrial<T extends TrialSource>(
  trials: readonly T[],
  window: { startDayNum: number; endDayNum: number },
  timeZone: string | null,
  /** How long after a trial ENDS it still describes the report. Must match
   *  `report.TRIAL_ANCHOR_GRACE_DAYS` (90 — R5, B-538), or the window can be
   *  anchored on a trial the block then refuses to render (or the reverse). */
  endedGraceDays = 90,
): T | null {
  let best: T | null = null
  let bestKey: [number, number, string] = [-1, -Infinity, '']
  for (const t of trials) {
    const startDn = dayIndexOfValue(t.startedAt, timeZone)
    if (startDn === null) continue
    const endDn = dayIndexOfValue(trialEndValue(t), timeZone)
    // An open-ended trial runs through the window end; one that ended before the
    // window opened never overlaps.
    const spanEnd = endDn ?? window.endDayNum
    if (startDn > window.endDayNum || spanEnd < window.startDayNum) continue
    // ── B-422 DELIBERATELY DOES NOT REACH THIS TEST ────────────────────────────
    //
    // A first cut ranked on `isTrialRunning` here, so an un-ended trial aged out
    // at its effective end + `endedGraceDays` exactly as a completed one does.
    // The symmetry is tidy and it is the wrong answer, because of WHAT this
    // function gates: the trial block carries `trial_diet_refusal`, and dropping
    // the block drops the SAFETY FLAG with it.
    //
    // The adversarial pass rendered the consequence on the canonical case — an
    // 8-year-old cat who has refused every one of ~336 logged bowls of the
    // prescribed diet since day 1 and is refusing today. Her trial had aged out,
    // so `snap.safetyFlags` went from `['trial_diet_refusal']` to `[]`, and the
    // legend flipped from "absence of a flag is never shown as an all-clear" to
    // "nothing is printed here when no flag fired". Her OWNER's card still fired
    // the refusal headline off the same record. One record, two answers, and the
    // vet is the one who loses the finding.
    //
    // That is precisely what the PM's B-494 ruling forbids: a report that teaches
    // the reader to scan a zone may not leave that zone silent on a patient the
    // record already knows is in trouble. It also inverts the ruling's own
    // reasoning, since an owner still logging refusals daily is the strongest
    // possible evidence the trial has NOT stopped — the record contradicts the
    // inference, and evidence outranks inference.
    //
    // So this stays on `status` — AND SO DOES `resolveScope` RUNG 2, which is the
    // correction round 3 caught this comment getting backwards. The two must rank
    // IDENTICALLY (round 1 produced the divergence from a real input), so gating
    // only one of them is how the pair silently splits again. Neither is gated.
    // Whether an un-ended trial should eventually stop being the report's SUBJECT
    // — and how to do that without taking its safety band with it — is a Dr. Chen
    // + cold-read question that belongs with B-538's grace windows → B-594.
    const running = t.status === 'active'
    // OVERLAP IS NOT ENOUGH FOR AN ENDED TRIAL. The report belongs to a trial
    // that is running, or one that stopped inside the grace. R5 (B-538) sized
    // that grace to the RECHECK, not the milestone: appointments book three-plus
    // weeks out, and a trial that "finished ten weeks ago" is precisely the one
    // the owner is now sitting in the consult room to discuss — so the full
    // trial report must still generate for any recheck within three months.
    // Beyond it, the trial is history and symptom monitoring is the honest frame.
    if (!running && (endDn === null || window.endDayNum - endDn > endedGraceDays)) continue
    // Ties break on `id`, matching `resolveScope` rung 2 — the query has no ORDER BY,
    // so two ended trials with the same start otherwise resolve by array order and the
    // report flips on a re-order (the B-188 shape, and the pair must not disagree).
    const key: [number, number, string] = [running ? 1 : 0, startDn, t.id]
    if (
      key[0] > bestKey[0] ||
      (key[0] === bestKey[0] && key[1] > bestKey[1]) ||
      (key[0] === bestKey[0] && key[1] === bestKey[1] && key[2] > bestKey[2])
    ) {
      best = t
      bestKey = key
    }
  }
  return best
}

/** `ended_at` first (written on BOTH outcomes, §3.1), `completed_at` as the
 *  pre-migration-040 fallback. B-455 is exactly the absence of the first term. */
export function trialEndValue(t: TrialSource): string | null {
  return t.endedAt ?? t.completedAt ?? null
}

// ── The build ────────────────────────────────────────────────────────────────

export interface BuildTrialBlockArgs {
  trial: TrialSource
  species: TrialSpecies
  /** Deduped, window-scoped meal events — the SAME set page 1 counts, so the two
   *  can never disagree about how many feedings there were. */
  meals: readonly TrialMealSource[]
  /** Every deduped event, for the vehicle lookup (rung 4) — a paired vehicle may
   *  sit just outside the meal projection. */
  eventsById: ReadonlyMap<string, TrialMealSource>
  doses: readonly TrialDoseSource[]
  medicationItems: readonly TrialMedItemSource[]
  medications: readonly TrialMedicationSource[]
  arrangements: readonly TrialArrangementSource[]
  /** C5's density series: local-day indices of days carrying a meal-type event. The
   *  only series that answers "did the owner keep logging?" without circling back on
   *  the symptom count it would be checking — see `TrialLoggingDensity`. */
  mealLoggedDayIndices: readonly number[]
  /** Local-day indices of every in-window symptom event. */
  symptomDayIndices: readonly number[]
  /** Every deduped meal in the pull, not only the window's (CUL-2052): the switch onto
   *  the trial diet happens BEFORE Day 1 and §6.3's new foods after its end, so §6 reads
   *  the record. Its DATES may reach outside the window; its one count is scoped "before
   *  Day 1" in the sentence that prints it (C-37). Absent: the window's meals. */
  recordMeals?: readonly TrialMealSource[]
  /** Every deduped symptom event in the pull, for §6.3's side-by-side windows. */
  recordSymptoms?: readonly { occurredAt: string; eventType: string }[]
  scope: { startDate: string; endDate: string; endDayNum: number }
  nowMs: number
  timeZone: string | null
}

export function buildTrialBlock(args: BuildTrialBlockArgs): TrialBlock | null {
  const { trial, species, timeZone } = args
  const tz = timeZone ?? undefined
  const endedAt = trialEndValue(trial)

  const allowedFoods = mapAllowedFoods(trial.allowedFoods ?? [])
  const ctx = buildTrialContext(
    {
      id: trial.id,
      startedAt: trial.startedAt,
      endedAt,
      targetDurationDays: trial.targetDurationDays,
      species,
    },
    allowedFoods,
    { timeZone: tz },
  )
  if (ctx.startDayIndex === null) return null

  const feedings = args.meals.filter((e) => e.meal).map(toTrialFeeding)
  const doses = mapDoses(args.doses, args.medicationItems, args.eventsById)
  const arrangements = args.arrangements
    .filter((a) => a.method === 'free_choice')
    // OVERLAP THE TRIAL, not merely exist. `arrangementExposures` never reads
    // `endedAt`, so a bowl removed eight days BEFORE the trial started — or set down
    // after it ended — rendered "available alongside the trial — continuously" and
    // drove §7.2's "exclusive feeding cannot be established at any coverage". Worse,
    // `report.ts` date-filters these same rows for `DietSummary.freeFed`, so one
    // document said zero free-fed arrangements in the Diet section and a continuous
    // off-list bowl in the trial block. Filtered HERE rather than in the shared
    // predicate: the trial's window is the report's business, not the predicate's.
    .filter((a) => {
      const from = dayIndexOfValue(a.activeFrom, timeZone)
      const until = dayIndexOfValue(a.activeUntil, timeZone)
      // A null `activeFrom` is a standing bowl of unrecorded origin (B-233) — treat
      // it as present from before the trial, which is the whole point of that null.
      const spanStart = from ?? -Infinity
      const spanEnd = until ?? Infinity
      const trialStart = ctx.startDayIndex as number
      const trialEnd = ctx.endDayIndex ?? localDayIndexOf(new Date(args.nowMs).toISOString(), tz) ?? trialStart
      return spanStart <= trialEnd && spanEnd >= trialStart
    })
    .map((a) => ({
      foodItemId: a.foodItemId,
      // Arrangements carry no brand/product on this input, so identity is the id
      // alone — which `matchAllowed` checks FIRST anyway. The §5.4 key only matters
      // for a re-photographed duplicate, and an arrangement points at one row.
      foodKey: null,
      label: a.foodLabel,
      // A bowl whose start was never recorded is still down DURING the trial
      // (B-233: `active_from` is when the owner first LOGGED the food, not when
      // the diet started), so it resolves on the trial's own first day rather
      // than being dropped for want of a date.
      startedAt: a.activeFrom ?? trial.startedAt,
      endedAt: a.activeUntil,
    }))
  // Captured BEFORE the substitution above erases the distinction (B-532).
  const arrangementStartRecorded = new Map<string, boolean>(
    args.arrangements.filter((a) => a.method === 'free_choice').map((a) => [a.foodItemId, a.activeFrom != null]),
  )

  const facts = computeTrialFacts({
    trial: {
      id: trial.id,
      startedAt: trial.startedAt,
      endedAt,
      targetDurationDays: trial.targetDurationDays,
      // CUL-1038 / D7c — the coverage denominator is frozen at the window the
      // trial was DESIGNED against, so an extension tap cannot move
      // `belowCoverageFloor` / `mayStateRecordClean` / `interpretability` over a
      // record that did not change (TE-6).
      //
      // ONLY HERE. `buildTrialContext` above builds a SECOND spec for this
      // block's other readers, and they all want the LIVE target — the day line,
      // the overrun phrase, the anchor and the stop-reason line describe the
      // window in force today, which an extension is supposed to move. The first
      // cut of this PR put the field on that literal by mistake and nothing read
      // it: the suite stayed green and the freeze did nothing, which is the same
      // shape of half-repair PR 0's markers exist to catch.
      targetDurationDaysInitial: trial.targetDurationDaysInitial,
      species,
    },
    allowedFoods,
    feedings,
    doses,
    arrangements,
    nowMs: args.nowMs,
    scopeStart: args.scope.startDate,
    scopeEnd: args.scope.endDate,
    timeZone: tz,
  })
  if (!facts.range) return null

  // §5.3 CANNOT RUN WITHOUT A USABLE ALLOWED SET, and the failure is not silent —
  // it is loud in the WRONG direction. With an empty or half-hydrated set every
  // feeding falls to rung 3, so 40 feedings of the PRESCRIBED diet render as "0
  // matched, 40 did not" and the vet reads a catastrophic adherence failure off a
  // cold cache. `lib/dietTrialFacts.ts` gates the card on exactly this; the report
  // is the surface where getting it wrong is most expensive.
  //
  // A `primary_diet` row is required, not merely a row: the sanctioned protein set
  // (rung 2's comparator) is built from those alone, and a trial whose only rows
  // are permitted extras has nothing to define the diet with.
  const hasPrimary = allowedFoods.some((f) => f.role === 'primary_diet')

  // B-529 NOTE: this file previously used a B-529-introduced
  // `range.exposureStartDayIndex` here, which clipped the HEAD only. B-422's
  // `facts.exposureRange` supersedes it by clipping both ends — the tail clip
  // matters for exactly the same reason (a feeding past the effective end was
  // counted in `offDiet` and missing from `items`), so the more general bound
  // wins and B-529's narrower one is dropped rather than kept beside it.
  const { startDayIndex, endDayIndex } = facts.range
  // ITEMISATION WALKS THE EVIDENCE WINDOW, NOT THE COVERAGE RANGE (B-422).
  //
  // `facts.range` is clipped at both ends — head by §10 S3, tail by B-422's
  // overrun rule — and both clips belong to the COVERAGE denominator. Using it
  // here re-applied them as an evidence bound, and the adversarial pass rendered
  // the result: a table-chicken feeding logged five days past the effective end
  // on a trial the app still called active was COUNTED in `offDiet` (which comes
  // from the module) and MISSING from `exposures.items` (which comes from this
  // loop) — so page 1 read "1 / 124 — dates in appendix C" while Appendix C read
  // "Every one of the 124 feedings logged in this window matched the trial diet
  // or a permitted food." Emptying the itemisation had unlocked an affirmative
  // all-clear the report has never otherwise printed, and `confounderFeedings`,
  // the protein tally and the protein-over-time chart inherited it from here.
  const evidence = facts.exposureRange ?? { startDayIndex, endDayIndex }
  const inRange = (dn: number | null): dn is number =>
    dn !== null && dn >= evidence.startDayIndex && dn <= evidence.endDayIndex

  // A SECOND PASS OVER THE SAME PREDICATE, not a second predicate. `computeTrialFacts`
  // returns the aggregates; the render also needs per-row provenance (which allowed
  // row permitted a feeding, so §7 can print "DentaStix — 168 feedings"). Both call
  // `classifyFeeding` with the same context over the same range, so they cannot
  // disagree — and the alternative, widening PR 5's return shape from a consumer,
  // is how a shared module stops being shared.
  const permittedCounts = new Map<string, number>()
  // Mixed bowls that held the trial diet (CUL-2052). A bowl of the trial diet with the old
  // food is off-diet, so it never reaches `permittedCounts`; it is still proof the list
  // loaded, and the unhydrated-set guard below must count it (adversarial pass 2, break 1:
  // a trial fed only in mixed bowls printed "No allowed-food list is recorded").
  let bowlsWithTrialDiet = 0
  const symptomDays = [...new Set(args.symptomDayIndices)]
  const exposures: TrialExposure[] = []
  const unknownBowls: TrialUnknownBowl[] = []
  const trialDietFeedingEventIds: string[] = []
  const trialDietGrades = new Map<string, number>()
  for (const e of args.meals) {
    if (!e.meal) continue
    const dn = dayIndexOf(ctx, e.occurredAt)
    if (!inRange(dn)) continue
    const classification = classifyFeeding(ctx, toTrialFeeding(e))
    if (classification.components && carriesTrialDiet(classification)) bowlsWithTrialDiet += 1
    // CUL-2479: which in-range feedings carried the trial diet, so the trial block can say when
    // the report's intake flag fires on it. The same classification, never a label match.
    if (
      (classification.verdict === 'permitted' && classification.role === 'primary_diet') ||
      (classification.components && carriesTrialDiet(classification))
    ) {
      trialDietFeedingEventIds.push(e.id)
    }
    // CUL-2715: the grades on the trial diet's own feedings, by the same classification and over the
    // refusal fact's own range (`facts.range`, not the wider evidence window: adversarial pass 2, a
    // treat-typed trial-diet feeding before the first logged day was graded and not counted). A
    // rating the shared predicate cannot score is no grade, as it is no rating to the refusal fact.
    if (
      classification.verdict === 'permitted' &&
      classification.role === 'primary_diet' &&
      !classification.components &&
      dn >= startDayIndex &&
      dn <= endDayIndex
    ) {
      const r = e.meal.intakeRating
      if (feedingWasFinished(r) !== null) {
        const key = r!.trim().toLowerCase()
        trialDietGrades.set(key, (trialDietGrades.get(key) ?? 0) + 1)
      }
    }
    if (classification.verdict === 'permitted' && classification.permittedBy) {
      const key = allowedRowKey(classification.permittedBy)
      permittedCounts.set(key, (permittedCounts.get(key) ?? 0) + 1)
    }
    // CUL-3119 (QUIET): the one predicate's own verdict, read back, never a second test. An
    // incomplete bowl it could not call is `unclassifiable` (lib/dietTrial.ts `classifyBowl`), so
    // it is inside `facts.exposures.unclassifiable` and listed here by its day.
    if (classification.verdict === 'unclassifiable' && e.meal.bowl?.status === 'incomplete') {
      unknownBowls.push({
        eventId: e.id,
        occurredAt: e.occurredAt,
        dayIndex: dn,
        label: mealLabel(e),
        withTrialDiet: carriesTrialDiet(classification),
      })
    }
    if (!classification.offDiet) continue
    const permittedLater = ((): { from: string; role: TrialFoodRole | null } | null => {
      // ── AND NOT IF IT WAS EVER PERMITTED *BEFORE* THIS FEEDING (CUL-746) ───────
      //
      // "Fed before it was permitted" says the app's record of the permission simply
      // started after the feeding — a bookkeeping gap, not a breach. That is only
      // true when this feeding precedes the food's FIRST membership. §7's dated
      // membership also supports WITHDRAWAL (`allowed_until`, migration 040: removal
      // is an UPDATE and a re-add is a new row), so a food can be permitted, taken
      // off the list, and permitted again later — and a feeding in that gap is the
      // owner feeding something the vet had just withdrawn.
      //
      // Scanning only `allowedFrom > dn` cannot see the earlier row, so it read that
      // feeding as the innocent case. The adversarial pass executed it: a jerky
      // permitted Jun 1–4, withdrawn, re-permitted Jun 20, fed Jun 10 rendered
      // "1 was a feeding of a treat the trial permits, fed before it was permitted
      // (allowed from Jun 20)" — page 1's ONLY statement about that row, exonerating
      // a real breach, with the true rung clause deleted from beside it because the
      // date had outranked it. C6 makes this the one place the report judges a
      // person, and that is judging in the wrong direction.
      //
      // So an earlier permission disqualifies the reason entirely and the row falls
      // back to its rung, which is true (if incomplete — naming the withdrawal as its
      // own, STRONGER reason is CUL-758, not something to invent here).
      //
      // Asked of the one predicate in both directions, never a second copy of the
      // membership rules: the feeding is re-classified as if fed on each other
      // `allowedFrom` date and the predicate's own verdict is read back.
      //
      // ── AND THE EARLIER PROBE IS CLAMPED TO THE TRIAL START (CUL-746, pass 2) ──
      //
      // The re-attack put the same defect straight back through a hole in this scan:
      // `classifyFeeding` returns `out_of_window` for any date before `started_at`
      // (`lib/dietTrial.ts` rung 0), which is not `'permitted'`, so a membership row
      // whose `allowed_from` PREDATES the trial was invisible to the check. Executed:
      // a jerky permitted May 20 – Jun 5 on a trial that started Jun 1, withdrawn,
      // re-permitted Jun 25, fed Jun 15 — ten days after the vet pulled it — rendered
      // "fed before it was permitted (allowed from Jun 25)" again.
      //
      // The blind spot is provably EXACTLY that row shape: at any in-window
      // `allowed_from`, rung 1 must hit the row owning that date, so `out_of_window`
      // is the only escape, and a post-end date can never be <= an in-window feeding.
      // So the probe asks the question at the first day the row could have been in
      // force AND the trial was running — `max(allowed_from, started_at)` — and skips
      // the row when that lands after this feeding.
      //
      // "Today's write paths cannot produce such a row" is NOT a defence available
      // here: `startDietTrial` writes `allowed_from = startedAt` and `addTrialFood`
      // writes today, so they cannot produce the `primary_diet` row dated after
      // `started_at` that this whole issue exists for either — and that one is in
      // production.
      const trialStartDn = dayIndexOfValue(trial.startedAt, timeZone)
      const otherDates = [...new Set(allowedFoods.map((f) => f.allowedFrom))]
        .map((from) => {
          const rawDn = dayIndexOfValue(from, timeZone)
          if (rawDn === null) return null
          const clampedDn = trialStartDn !== null ? Math.max(rawDn, trialStartDn) : rawDn
          return { from: clampedDn === rawDn ? from : trial.startedAt, dn: rawDn, probeDn: clampedDn }
        })
        .filter((x): x is { from: string; dn: number; probeDn: number } => x !== null)
      for (const { from, probeDn } of otherDates
        .filter((x) => x.probeDn <= dn)
        .sort((a, b) => b.probeDn - a.probeDn)) {
        const asIfEarlier = classifyFeeding(ctx, { ...toTrialFeeding(e), occurredAt: from })
        if (asIfEarlier.verdict === 'permitted') return null
      }
      // The LATER loop keys on the raw date — a permission that genuinely postdates
      // the feeding — and is unaffected by the clamp above (a raw date after this
      // feeding is inside the trial by construction, so it clamps to itself).
      for (const { from, dn: rawDn } of otherDates.filter((x) => x.dn > dn).sort((a, b) => a.dn - b.dn)) {
        void rawDn
        const asIfLater = classifyFeeding(ctx, { ...toTrialFeeding(e), occurredAt: from })
        if (asIfLater.verdict === 'permitted') return { from, role: asIfLater.role }
      }
      return null
    })()
    // CUL-2479, adversarial pass 1 (QUIET): the trial diet fed before its list row's `allowed_from`
    // classifies off-diet, and it is still the trial diet. Its intake decline is the trial diet's.
    if (permittedLater?.role === 'primary_diet') trialDietFeedingEventIds.push(e.id)
    // Adversarial pass 2 (QUIET): a transition BOWL is never permitted whole while it holds the old
    // food, so the probe above cannot see the trial diet inside it. Each component is asked alone.
    else if (classification.components && !carriesTrialDiet(classification)) {
      const whole = toTrialFeeding(e)
      const laterDates = [...new Set(allowedFoods.filter((f) => f.role === 'primary_diet').map((f) => f.allowedFrom))].filter((from) => {
        const fdn = dayIndexOfValue(from, timeZone)
        return fdn !== null && fdn > dn
      })
      const holdsDiet = (whole.components ?? []).some((c) =>
        laterDates.some((from) => {
          const alone = classifyFeeding(ctx, {
            ...whole,
            components: undefined,
            foodItemId: c.foodItemId,
            foodKey: c.foodKey,
            label: c.label,
            foodType: c.foodType,
            proteins: c.proteins,
            occurredAt: from,
          })
          return alone.verdict === 'permitted' && alone.role === 'primary_diet'
        }),
      )
      if (holdsDiet) trialDietFeedingEventIds.push(e.id)
    }
    exposures.push({
      eventId: e.id,
      occurredAt: e.occurredAt,
      dayIndex: dn,
      label: mealLabel(e),
      classification,
      // §5.5's named counterexample, held: the juxtaposition is a 1–14 day FORWARD
      // window, species-dependent, never same-day and never a nearest-preceding-meal
      // join. The day indices come from `dayIndexOf(ctx, …)` — the owner's local
      // midnight on the report's clock — never a UTC epoch-day, which is the
      // two-day disagreement B-421 exists to kill.
      symptomInChallengeWindow: symptomDays.some((sd) => isWithinChallengeWindow(dn, sd, species)),
      // A non-empty captured array IS the panel having been read — the same signal
      // rung 2 keys on. Empty means nothing to say; non-empty and still rung 3 means
      // "read, and nothing in it is outside the trial diet", which is a different
      // sentence and a much more interesting one.
      // A bowl's panel was read only when EVERY off-diet component's was: rung 3's
      // "read, and nothing in it is outside the trial diet" is about the foods named.
      panelWasRead: classification.components
        ? classification.components.every(
            (c, i) => !c.offDiet || (classification.componentFoods?.[i]?.proteins.length ?? 0) > 0,
          )
        : (e.meal.proteins ?? []).length > 0,
      incompleteBowl: e.meal.bowl?.status === 'incomplete',
      attributionChecked: classification.attributionChecked,
      // THE OPERATIVE REASON, WHICH IS NEITHER RUNG. This same food IS on the allowed
      // list — just not on this day. §7's dated-membership rule is what makes that
      // possible ("feedings are scored against the list in force on the day"), and
      // cold-read round 4 caught the Why column asserting the wrong check because of
      // it: a Jun 2 DentaStix rendered "Protein not in the trial diet" while page 1
      // listed the identical food as a "permitted treat (from Jun 8) ×25", and those 25
      // later feedings of the identical protein set are correctly absent from this
      // table. A vet cannot reconcile those two lines, and the protein reason is the
      // misleading half — the feeding is here because it predates permission.
      //
      // Computed in the ADAPTER, from the allowed rows plus this feeding's day. The
      // shared predicate is untouched: it answers "off-diet on this day?", and this
      // answers "would it have been permitted later?", which is a report-shaped
      // question about how to explain the row.
      // ASKED OF THE ONE PREDICATE, not answered by a second copy of its identity
      // rules. Re-implementing `matchAllowed`'s food_id-then-food_key match here is
      // precisely the duplication this PR exists to delete, so instead the same
      // feeding is re-classified as if fed on each later `allowedFrom` date and the
      // predicate's own verdict is read back. Distinct dates are a handful at most.
      // The DATE only. Naming which food, and characterising the row, were tried and
      // withdrawn — see `exposureSentences` in render.ts and CUL-758.
      permittedLaterFrom: permittedLater?.from ?? null,
    })
  }
  exposures.sort((a, b) => a.occurredAt.localeCompare(b.occurredAt) || a.eventId.localeCompare(b.eventId))

  // #7 — THE RECONCILIATION GUARD the `allowedSetUnavailable` comment already
  // promised and did not implement. It tested only "is there a `primary_diet` row",
  // while claiming to cover the "empty OR half-hydrated set" case where 40 feedings of
  // the PRESCRIBED diet render as "0 matched, 40 did not". With a thin food join —
  // the exact state `mapAllowedFoods` documents with `foodKey: null` — the adversarial
  // pass got `154 / 154 Feedings not matched to the trial diet` and §7.2 "supports
  // interpreting it".
  //
  // The cheapest possible guard is the one `permittedFoods` had already computed and
  // thrown away: if a `primary_diet` row exists and permitted NONE of a substantial
  // number of feedings, the set did not hydrate — because an owner who logged dozens
  // of feedings on a trial fed the trial diet at least once. It cannot mistake a real
  // finding for a cold cache: a real all-off-diet trial still has its feedings in
  // Appendix C, and what is withheld is the CLAIM, never the record.
  const primaryPermitted = allowedFoods
    .filter((f) => f.role === 'primary_diet')
    .reduce((n, f) => n + (permittedCounts.get(allowedRowKey(f)) ?? 0), 0)
  const allowedSetUnavailable =
    !hasPrimary || (primaryPermitted === 0 && bowlsWithTrialDiet === 0 && facts.exposures.totalFeedings >= UNHYDRATED_SET_FLOOR)

  const sourceByFoodId = new Map((trial.allowedFoods ?? []).map((f) => [f.foodItemId, f.extractionConfidence ?? null]))
  // CUL-2492: the SAME panel verdict the appendices print ("ingredient list not captured"), per food.
  const panelByFoodId = new Map(
    (trial.allowedFoods ?? []).map((f) => [
      f.foodItemId,
      mayClaimCompleteProteinSet(f.proteins ?? [], f.ingredientsNotes ?? null, f.extractionConfidence),
    ]),
  )
  const permittedFoods: TrialPermittedFood[] = allowedFoods
    .map((f) => ({
      label: f.label,
      role: f.role,
      allowedFrom: f.allowedFrom,
      allowedUntil: f.allowedUntil,
      feedings: permittedCounts.get(allowedRowKey(f)) ?? 0,
      addedAfterStart: openedAfter(f.allowedFrom, trial.startedAt, tz),
      // EVIDENCE, not coverage: "this permit was withdrawn before the window
      // ended" is a statement about the record the vet is reading.
      endedBeforeWindowEnd:
        f.allowedUntil !== null &&
        (dayIndexOfValue(f.allowedUntil, timeZone) ?? Infinity) < evidence.endDayIndex,
      proteins: [...(f.proteins ?? [])],
      panelRead: (f.proteins ?? []).length > 0,
      source: proteinSourceOf(sourceByFoodId.get(f.foodItemId)),
      panelComplete: panelByFoodId.get(f.foodItemId) ?? false,
    }))
    .sort(
      (a, b) =>
        roleOrder(a.role) - roleOrder(b.role) || b.feedings - a.feedings || a.label.localeCompare(b.label),
    )

  // #2's computation, RE-BASED ONTO THE SHARED MODULE (B-533).
  //
  // This was a local loop here — same floors, same `feedingWasFinished`, same
  // dropped 12h guard, same clipped range — and it was the ONLY place the
  // whole-range refusal existed. That is precisely why the card could ship an
  // "all 112 matched" claim over a record this file would have withheld: the
  // report had the right question and the client had no way to ask it.
  //
  // `computeTrialFacts` now returns `rangeRefusal` over the same range this loop
  // walked (`facts.range.startDayIndex … endDayIndex`; `inRange` above is the wider evidence window), so the
  // loop is deleted rather than duplicated. Behaviour here is unchanged; what
  // changes is that there is one implementation for both surfaces to be wrong or
  // right together.
  const rangeRefusal: TrialDietRefusal | null = facts.rangeRefusal

  // OFF THE EVIDENCE END, so the report's day counter matches the card's
  // `getDietTrialProgress` (G5). Taking it off the clipped coverage end made the
  // report say "day 112 — 56 days past" where the card said "Day 123 of 56": the
  // report understated the trial's staleness by exactly the overrun it was
  // reporting, which is the one number on that block a vet reads for recency.
  // RE-BASED ON THE SINGLE ORACLE (B-449). The day-1-inclusive subtraction now lives in
  // `lib/utils.trialDayCounter`, the same formula `getDietTrialProgress` uses — so the
  // report's headline "Day N" and the card's can no longer drift in their arithmetic.
  // The END index stays the report's own choice: `evidence.endDayIndex`, NOT today, so a
  // scoped or overrun report reads the day the record shows (see the comment above and
  // analytics.ts:getDietTrialProgress on why the report keeps its own end).
  const dayCounter = trialDayCounter(ctx.startDayIndex as number, evidence.endDayIndex)
  const target = trial.targetDurationDays > 0 ? trial.targetDurationDays : 0

  // §6 — the switch onto the trial diet and, once it has ended, the foods after it. One
  // pass over the record through the shared derivation (`lib/dietTrial.ts`).
  const recordFeedings = (args.recordMeals ?? args.meals).filter((e) => e.meal).map(toTrialFeeding)
  const transitionInput = {
    trial: { id: trial.id, startedAt: trial.startedAt, endedAt, targetDurationDays: trial.targetDurationDays, species },
    allowedFoods,
    feedings: recordFeedings,
    arrangements,
    nowMs: args.nowMs,
    timeZone: tz,
  }
  const derived = deriveTrialTransition(transitionInput)
  const dateOf = (dayIndex: number) => dayKeyFromIndex(dayIndex)
  const firstExclusive: TrialTransitionBlock['firstExclusive'] =
    derived.firstExclusive.kind === 'after_day1'
      ? { kind: 'after', date: dateOf(derived.firstExclusive.dayIndex) }
      : derived.firstExclusive.kind === 'unknown'
        ? { kind: 'unknown' }
        : null
  const transition: TrialTransitionBlock | null =
    derived.firstFed === null && firstExclusive === null
      ? null
      : {
          firstFedDate: derived.firstFed ? dateOf(derived.firstFed.dayIndex) : null,
          firstFedMixed: derived.firstFed?.mixed ?? false,
          firstFedShare: derived.firstFed?.share ?? null,
          fedDaysBeforeDay1: derived.fedDaysBeforeDay1,
          mixedDaysBeforeDay1: derived.mixedDaysBeforeDay1,
          otherFoodLabels: derived.otherFoodLabels,
          firstExclusive,
        }
  // CUL-2481: a food "never on the list" can still have been fed DURING the trial: off-diet, in
  // appendix C. `newFoodsIntroduced` reads only the days after the end, so the row printed its
  // first post-trial day as if the food were new. The in-trial feedings of the same food (by the
  // label the derivation itself keys its output on) ride with it, over the evidence range.
  const inTrialByLabel = new Map<string, { feedings: number; firstDay: string }>()
  for (const e of args.meals) {
    if (!e.meal) continue
    const dn = dayIndexOf(ctx, e.occurredAt)
    if (!inRange(dn)) continue
    const f = toTrialFeeding(e)
    const labels = (f.components?.length ?? 0) > 0 ? [...new Set((f.components ?? []).map((c) => c.label))] : [f.label]
    for (const label of labels) {
      if (!label) continue
      const day = dayKeyFromIndex(dn)
      const got = inTrialByLabel.get(label)
      if (got) {
        got.feedings += 1
        if (day < got.firstDay) got.firstDay = day
      } else inTrialByLabel.set(label, { feedings: 1, firstDay: day })
    }
  }
  const newFoods: TrialNewFood[] = newFoodsIntroduced({ ...transitionInput, symptoms: args.recordSymptoms ?? [] }).map(
    (food) => {
      const fed = inTrialByLabel.get(food.label)
      return { ...food, inTrial: fed ? { feedings: fed.feedings, firstDate: fed.firstDay } : null }
    },
  )

  // The SAME test `exposureReasonOf` applies in the renderer — truthy, not `!== null`.
  const fedBeforePermitted = exposures.filter((x) => Boolean(x.permittedLaterFrom)).length
  return {
    transition,
    newFoods,
    id: trial.id,
    status: normaliseStatus(trial.status),
    startedAt: trial.startedAt,
    endedAt,
    targetDurationDays: trial.targetDurationDays,
    // CUL-1041 §5.1. Taken HERE because `ctx.startDayIndex` and the report's zone are
    // both in hand — `render.ts` has neither, and a trial day derived without the
    // start index is a guess.
    windowChange: deriveWindowChange(
      trial,
      ctx.startDayIndex,
      facts.trialDaysElapsed,
      timeZone,
    ),
    vetName: trial.vetName,
    indication: trial.indication ?? null,
    species,
    trialDietLabels: trialDietLabels(allowedFoods, trial.foodLabel ?? null),
    dayCounter,
    // NEVER "day 61 of 56". Dr. Chen on the design lock: "an app that renders Day
    // 61 of 56 tells me nobody is reading it" — and with 70–80% of trials
    // abandoned, stale-active is the steady state, not the edge case.
    daysPastTarget: target > 0 ? Math.max(0, dayCounter - target) : 0,
    rangeStartDate: dayKeyFromIndex(startDayIndex),
    rangeEndDate: dayKeyFromIndex(endDayIndex),
    evidenceStartDate: dayKeyFromIndex(evidence.startDayIndex),
    evidenceEndDate: dayKeyFromIndex(evidence.endDayIndex),
    mealLoggedDayKeys: [...new Set(args.mealLoggedDayIndices)].sort((a, b) => a - b).map(dayKeyFromIndex),
    rangeClipped: facts.range.clipped,
    // R2 — the RENDER CONDITION, not the trial-state fact. `closedByOverrun` is
    // true even where the clip did nothing, which made the first cut of the
    // report's disclosure false on a scope opening after the window closed.
    coverageClosedByOverrun: facts.range.coverageClippedAtWindowEnd,
    gateCoverage: facts.gateCoverage
      ? { daysLogged: facts.gateCoverage.daysLogged, daysElapsed: facts.gateCoverage.daysElapsed }
      : null,
    untrackedDaysBeforeFirstLog: facts.untrackedDaysBeforeFirstLog,
    trialDaysOutsideRange: facts.trialDaysOutsideRange,
    trialDaysElapsed: facts.trialDaysElapsed,
    // The inverse of `trialDaysElapsed = max(0, trialElapsedEnd - ctx.startDayIndex + 1)`,
    // taken here because `ctx.startDayIndex` is in hand and the length is not enough on
    // its own to place the span. Clamped so a zero-length elapse (a trial whose start is
    // in the future relative to `now`) cannot produce an end BEFORE its start.
    elapsedStartDayIndex: ctx.startDayIndex,
    elapsedEndDayIndex: ctx.startDayIndex + Math.max(0, facts.trialDaysElapsed - 1),
    coverage: facts.coverage
      ? { daysLogged: facts.coverage.daysLogged, daysElapsed: facts.coverage.daysElapsed }
      : null,
    exposures: {
      totalFeedings: facts.exposures.totalFeedings,
      offDiet: facts.exposures.offDiet,
      mixedWithTrialDiet: facts.exposures.items.filter((i) => i.classification.components && carriesTrialDiet(i.classification)).length,
      byRung: facts.exposures.byRung,
      // The SAME test `exposureReasonOf` applies in the renderer — truthy, not
      // `!== null`. Equivalent today (this field is a DATE column or null, never ''),
      // and stated once rather than as two conventions a reader has to reconcile.
      fedBeforePermitted,
      unclassifiable: facts.exposures.unclassifiable,
      items: exposures,
      // Present only when it holds a bowl, so a record with none is byte-identical to before.
      ...(unknownBowls.length > 0
        ? {
            unknownBowls: unknownBowls.sort(
              (a, b) => Date.parse(a.occurredAt) - Date.parse(b.occurredAt) || a.eventId.localeCompare(b.eventId),
            ),
          }
        : {}),
    },
    antigenTally: facts.exposures.antigenTally,
    permittedFoods,
    allowedSetChangedAfterStart: permittedFoods.some((f) => f.addedAfterStart || f.endedBeforeWindowEnd),
    allowedSetUnavailable,
    interpretability: facts.interpretability,
    // CUL-2809: the one break predicate and the one refusal rule, over the values the render's box reads.
    interpretabilityStatement: interpretabilityStatement(
      facts,
      !offDietBreakOnRecord({
        exposures: { offDiet: facts.exposures.offDiet, fedBeforePermitted },
        allowedSetUnavailable,
      })
        ? 'none'
        : refusalDocumentedOn({ rangeRefusal, exposures: facts.exposures })
          ? 'beside_refusal'
          : 'break',
    ),
    belowCoverageFloor: facts.belowCoverageFloor,
    mayClaimAllMatched: mayClaimAllMatched(facts),
    // RE-BASED ONTO THE SHARED GATE (B-533). The three clauses that used to live
    // here — the interpretability floor, the range refusal, and the unreadable
    // permit set — are now inside `mayStateRecordClean` / `mayClaimAllMatched` in
    // `lib/dietTrial.ts`, so the card asks the identical question. This comment's
    // predecessor claimed "`lib/dietTrialFacts.ts` gates the card on exactly
    // this"; it did not, and an executed counterexample proved it. `stoppedReason`
    // is the one input the module cannot see, so it is still passed in.
    //
    // `allowedSetUnavailable` is kept in the `&&` belt-and-braces. The comment
    // here previously claimed this file's derivation was "narrower than the
    // module's" — it was the exact inverse, a strict SUPERSET, because the module
    // checked only `!hasPrimary` while this file also caught the half-hydrated set
    // (a primary row that matches nothing across ten-plus feedings). That gap is
    // what let the card render "0 matched, 110 did not" on a compliant owner. Both
    // disjuncts now live in `computeTrialFacts`; this local one is retained
    // because it counts PERMITTED feedings per allowed ROW, which is a finer
    // reconciliation than the module's role-level count and costs nothing to keep.
    mayStateRecordClean:
      mayStateRecordClean(facts, { stoppedForRefusal: trial.stoppedReason === 'refused' }) &&
      !allowedSetUnavailable &&
      // INTERPRETABILITY, NOT JUST THE FLOOR. `belowCoverageFloor` is
      // `interpretability === 'does_not_support'` and nothing else, so `not_yet` —
      // the state PR 5's own docstring calls "two-sided: Culprit may neither claim a
      // clean trial NOR raise an absence-based alarm" — sailed straight through all
      // three renderers. The adversarial pass proved it on THIS PR's own fixture:
      // day 3 of 56 rendered "all 3 matched the trial diet or a permitted food" while
      // the interpretability callout stayed deliberately silent, and the test asserted
      // the silence by checking only that the callout was absent — the page spoke two
      // rows above where the test looked.
      //
      // The clipped-range case is why this matters beyond a young trial: a week-6
      // recheck two days before the report clips the range to 3 of 46 days, so the
      // page read "day 46 of 56" beside "All matched" while four real exposures
      // (table chicken ×2, a rival kibble) appeared NOWHERE on the document. The
      // recheck is exactly when this report gets sent.
      // The interpretability floor, `stoppedReason !== 'refused'` and
      // `rangeRefusal === null` all moved into `mayStateRecordClean` above.
      true,
    oralRoute: facts.oralRoute,
    oralRouteOnList: facts.oralRouteOnList ?? [],
    arrangementExposures: facts.arrangementExposures.map((a) => ({
      label: a.label,
      // Read off the ORIGINAL input, not the mapped arrangement: the mapping above
      // substitutes the trial's own start day for a null `activeFrom`, so by the time it
      // reaches `facts` the difference between "recorded" and "assumed" is gone.
      startRecorded: arrangementStartRecorded.get(a.arrangement.foodItemId) ?? false,
    })),
    intakeNotDirectlyObserved: facts.intakeNotDirectlyObserved,
    contamination: contaminationFindings(facts.contamination),
    antigenAttributionPaused: facts.antigenAttributionPaused.map((f) => f.label),
    antigenArmDark: facts.antigenArmDark,
    trialDietRefusal: facts.trialDietRefusal,
    rangeRefusal,
    refusalCheck: facts.refusalCheck,
    rangeRefusalSpansEpisodes: facts.rangeRefusalSpansEpisodes,
    trialDietFeedingEventIds,
    trialDietIntakeGrades: (['all', 'most', 'some', 'picked', 'refused'] as const)
      .filter((r) => trialDietGrades.has(r))
      .map((r) => ({ rating: r, count: trialDietGrades.get(r)! })),
    stoppedReason: trial.stoppedReason ?? null,
    outcome: trial.outcome ?? null,
    outcomeNotes: trial.outcomeNotes ?? null,
    medicationOverlap: medicationOverlap(
      args.medications,
      // THE TRIAL'S OWN SPAN, not the logged range. `startDayIndex` is
      // `max(scope start, trial start)`, which is right for coverage and exposures —
      // both are statements about the RECORD — and wrong for a drug overlap, which is
      // a statement about the WORLD. A course does not pause on days the owner did not
      // log. Round 5: a trial that began May 18 with logging from May 21 rendered
      // "Apoquel · overlapping May 21–Jul 2 · 43 d" for a 46-day overlap, understating
      // the exact confound the §7.2 callout below it rests on.
      // …and B-422's tail clip is wrong here for exactly the same reason: it is a
      // COVERAGE bound, and a drug course does not stop because a trial overran
      // its target. Off the clipped end an Apoquel course running the whole
      // logged span rendered "Jun 1 – Sep 20 · 112 d" for a 123-day overlap.
      { startDayIndex: ctx.startDayIndex as number, endDayIndex: evidence.endDayIndex },
      trial.indication ?? null,
      args.scope.endDayNum,
      timeZone,
    ),
    maskingTailOverlap: maskingTailOverlap(args.medications, ctx.startDayIndex as number, timeZone, args.medicationItems),
    // EVIDENCE — round 4 falsified round 3's argument for keeping this on the
    // coverage window. Round 3 was right that the 0/42 artefact was the old
    // `lastMealDay` anchor, but the window CHOICE had its own cost, and it is the
    // disclosure this line exists to make: C5 puts logging density beside the
    // symptom trend so a symptom drop that tracks a logging drop is
    // uninterpretable-and-said-so. The symptom charts span the report window; a
    // density computed over the clipped trial window cannot qualify them. Executed
    // both ways on the refusing cat (logs Jan–Jun, target ends Feb 25): coverage
    // window rendered "28 of 28, 28 of 28" — perfect density — while main showed
    // "100 of 100, 81 of 101"; and on the blackout cat (56/56 logged, then
    // 145 days of silence on a nominally-running trial) the coverage window hid
    // the blackout entirely. The evidence span is ALSO §5.1's documented overlap
    // range (`max(scope start, trial start) … min(today, ended_at, scope end)`),
    // so the render's "logged overlap range" label is more accurate here, not
    // less. The DENOMINATOR two fields up stays clipped; this is the line that
    // says why a clipped denominator is still honest — the silence is shown.
    loggingDensity: loggingDensity(
      args.mealLoggedDayIndices,
      evidence.startDayIndex,
      evidence.endDayIndex,
    ),
    challengeWindowDays: CHALLENGE_WINDOW_DAYS[species],
    challengeMarkerBaseRatePct: (() => {
      // EVIDENCE — the daggered ROWS come from the evidence window, so the base
      // rate that admits "the marker does not discriminate" must share their
      // denominator. Off the coverage clip it read 10% where the operative rate
      // was 25%: the one footnote whose entire purpose is to disclose its own
      // weakness, understating it 2.5x.
      //
      // ⚠️ AND BOTH ENDS OF THAT WINDOW, NOT ONE (B-600). This ran from
      // `ctx.startDayIndex` — the TRIAL's first day — while `symptomDays` is built
      // from `windowEvents` and can only ever hold in-window days. Where the scope
      // opens at the trial start the two indices are identical, which is why all
      // three earlier artifacts agreed and nothing caught it. On a since-visit
      // window they are not: a 31-day view of a 73-day trial printed **19%**
      // (14/73) where the operative rate over the days the rows came from is
      // **45%** (14/31) — the same 2.5× understatement, in the same footnote, one
      // index along. A numerator and a denominator drawn over different spans is
      // not a rate, and here it makes a near-unavoidable marker read as selective
      // on the page where an owner's note already pairs a dagger with a jerky.
      const total = evidence.endDayIndex - evidence.startDayIndex + 1
      if (total <= 0) return 0
      let qualifying = 0
      for (let dn = evidence.startDayIndex; dn <= evidence.endDayIndex; dn++) {
        if (symptomDays.some((sd) => isWithinChallengeWindow(dn, sd, species))) qualifying += 1
      }
      return Math.round((qualifying / total) * 100)
    })(),
  }
}

// ── Helpers ──────────────────────────────────────────────────────────────────

function normaliseStatus(status: string): TrialBlock['status'] {
  return status === 'completed' || status === 'abandoned' ? status : 'active'
}

function roleOrder(role: TrialFoodRole): number {
  switch (role) {
    case 'primary_diet':
      return 0
    case 'permitted_treat':
      return 1
    case 'permitted_other':
      return 2
    default:
      return 3
  }
}

/** A row is identified by food + role + start, matching migration 040's UNIQUE —
 *  two dated windows for the same treat are two rows and must count separately. */
function allowedRowKey(f: AllowedFood): string {
  return `${f.foodItemId}|${f.role}|${f.allowedFrom}`
}

function mapAllowedFoods(rows: readonly TrialFoodSource[]): AllowedFood[] {
  return rows.map((r) => ({
    foodItemId: r.foodItemId,
    // Null — not a blank key — when the food row did not join, so membership falls
    // back to the id rather than colliding on the bare separator (`isUsableFoodKey`).
    foodKey: r.brand !== null || r.productName !== null ? trialFoodKey(r.brand, r.productName) : null,
    label: r.foodLabel,
    role: narrowTrialFoodRole(r.role),
    allowedFrom: r.allowedFrom,
    allowedUntil: r.allowedUntil,
    primaryProtein: r.primaryProtein,
    proteins: r.proteins ?? [],
  }))
}

/** EXPORTED for the app's parity suite (`lib/dietTrialFactsBowl.test.ts`): the phone's
 *  `feedingOfBowl` must hand the predicate the same bowl this does. */
export function toTrialFeeding(e: TrialMealSource): TrialFeeding {
  const m = e.meal!
  if (m.bowl) {
    // A MIXED BOWL: identity, type and proteins are each component's own (§5.2). The
    // bowl-level food is never read: it names no food (T2).
    return {
      eventId: e.id,
      occurredAt: e.occurredAt,
      foodItemId: null,
      foodKey: null,
      label: mealLabel(e),
      foodType: m.foodType,
      proteins: [],
      intakeRating: m.intakeRating,
      incompleteBowl: m.bowl.status === 'incomplete',
      components: m.bowl.components.map((c) => ({
        foodItemId: c.foodItemId,
        // A purged component (food row gone) still has its snapshot name, which is the
        // §5.4 key's product half; the brand is lost with the row, so the key is the
        // name alone and matches only an allowed row keyed the same way.
        foodKey: c.brand !== null || c.productName !== null
          ? trialFoodKey(c.brand, c.productName)
          : c.foodItemId === null
            ? trialFoodKey(null, c.snapshotLabel)
            : null,
        label: componentName(c),
        foodType: c.foodType,
        proteins: [...(c.primaryProtein ? [c.primaryProtein] : []), ...(c.proteins ?? [])],
        share: c.normalizedShare,
        ref: c.foodKey,
      })),
    }
  }
  return {
    eventId: e.id,
    occurredAt: e.occurredAt,
    foodItemId: m.foodItemId,
    foodKey: m.brand !== null || m.productName !== null ? trialFoodKey(m.brand, m.productName) : null,
    label: mealLabel(e),
    foodType: m.foodType,
    proteins: m.proteins ?? [],
    intakeRating: m.intakeRating,
  }
}

function componentName(c: TrialMealComponentSource): string {
  return `${c.brand ?? ''} ${c.productName ?? ''}`.trim() || c.snapshotLabel
}

function mealLabel(e: TrialMealSource): string | null {
  const m = e.meal
  if (!m) return null
  if (m.bowl) return `${m.bowl.components.map(componentName).join(' + ')}, mixed`
  const label = `${m.brand ?? ''} ${m.productName ?? ''}`.trim()
  return label.length > 0 ? label : null
}

/** Rung 4's inputs (C3). `form` comes from the medication_items catalog; the
 *  vehicle's identity from B-156's `paired_event_id`. Without the vehicle a daily
 *  pill hidden in the PRESCRIBED DIET counts as an exposure every day of the
 *  trial — C2's alarm-fatigue failure applied to the one food the owner cannot
 *  stop feeding. */
function mapDoses(
  doses: readonly TrialDoseSource[],
  items: readonly TrialMedItemSource[],
  eventsById: ReadonlyMap<string, TrialMealSource>,
): TrialDose[] {
  const byId = new Map(items.map((i) => [i.id, i]))
  return doses.map((d) => {
    const item = d.medicationItemId ? byId.get(d.medicationItemId) ?? null : null
    const vehicle = d.pairedEventId ? eventsById.get(d.pairedEventId) ?? null : null
    const vm = vehicle?.meal ?? null
    return {
      eventId: d.eventId,
      occurredAt: d.occurredAt,
      drugLabel: item?.brandName ?? item?.genericName ?? null,
      form: item?.form ?? null,
      pairedEventId: d.pairedEventId,
      adherence: d.adherence,
      howGiven: d.howGiven ?? null,
      vehicleFoodItemId: vm?.foodItemId ?? null,
      vehicleFoodKey:
        vm && (vm.brand !== null || vm.productName !== null) ? trialFoodKey(vm.brand, vm.productName) : null,
    }
  })
}

function trialDietLabels(allowed: readonly AllowedFood[], fallback: string | null): string[] {
  const labels = allowed
    .filter((f) => f.role === 'primary_diet')
    .map((f) => f.label.trim())
    .filter((l) => l.length > 0)
  const deduped = [...new Set(labels)]
  if (deduped.length > 0) return deduped
  return fallback && fallback.trim().length > 0 ? [fallback.trim()] : []
}

/**
 * Did this allowed-set row open AFTER the trial did? `permittedFoods` renders it as §7's
 * "the set changed after started_at", and `buildConcurrentChanges` (R-14) draws a marker from
 * it — so the two surfaces answer the question with ONE call rather than two implementations
 * that are equal until one of them is edited (C-4).
 */
export function openedAfter(allowedFrom: string, startedAt: string, tz: string | undefined): boolean {
  const from = dayIndexOfValue(allowedFrom, tz ?? null)
  const start = dayIndexOfValue(startedAt, tz ?? null)
  return from !== null && start !== null && from > start
}

/** The §7 element the trial block re-sites rather than adds.
 *
 *  Every field here is descriptive. The one judgement-adjacent value is
 *  `antibacterialInGiTrial`, which is presence-only and additive. */
function medicationOverlap(
  medications: readonly TrialMedicationSource[],
  range: { startDayIndex: number; endDayIndex: number },
  indication: 'skin' | 'gi' | 'other' | null,
  scopeEndDayNum: number,
  timeZone: string | null,
): TrialMedicationOverlap[] {
  const out: TrialMedicationOverlap[] = []
  for (const m of medications) {
    const startDn = dayIndexOfValue(m.startedAt, timeZone)
    const endDn = m.endedAt ? dayIndexOfValue(m.endedAt, timeZone) : null
    // An unrecorded start is a STANDING course, not an absent one — the steroid
    // begun before the range and running throughout is precisely the confound that
    // makes a derm trial unreadable, so it is never dropped for want of a date.
    const spanStart = startDn ?? -Infinity
    const spanEnd = endDn ?? scopeEndDayNum
    if (spanStart > range.endDayIndex || spanEnd < range.startDayIndex) continue
    const from = Math.max(spanStart, range.startDayIndex)
    const to = Math.min(spanEnd, range.endDayIndex)
    out.push({
      drugName: m.drugName,
      isSupplement: m.isSupplement,
      startedAt: startDn === null ? null : m.startedAt,
      endedAt: m.endedAt,
      fromDate: dayKeyFromIndex(from),
      toDate: dayKeyFromIndex(to),
      daysOverlapping: to - from + 1,
      activeAtWindowEnd: endDn === null || endDn >= range.endDayIndex,
      overlapsLast7Days: to >= range.endDayIndex - 6,
      antibacterialInGiTrial: indication === 'gi' && looksAntibacterial(m.drugName),
      ...(m.adHoc !== undefined ? { adHoc: m.adHoc, itemId: m.itemId ?? null } : {}),
    })
  }
  return out.sort(
    (a, b) => a.fromDate.localeCompare(b.fromDate) || a.drugName.localeCompare(b.drugName),
  )
}

/**
 * CUL-1919 — the courses `medicationOverlap` cannot hold: ended before the trial's first day,
 * with the trial's first day inside their masking tail. ONE RULE WITH THE SIGNAL: the tail is
 * `MASK_TAIL_DAYS` from `lib/maskingSpans.ts`, and a course carries one only when the drug
 * table says it can mask some sign (`courseEffectOn`), an unreadable name counting as masking.
 * A course with no readable end is not here: `medicationOverlap` already runs it to the scope end.
 */
export function maskingTailOverlap(
  medications: readonly TrialMedicationSource[],
  trialStartDayIndex: number,
  timeZone: string | null,
  items: readonly TrialMedItemSource[],
): TrialMaskingTail[] {
  const byId = new Map(items.map((i) => [i.id, i]))
  const out: TrialMaskingTail[] = []
  for (const m of medications) {
    const endDn = m.endedAt ? dayIndexOfValue(m.endedAt, timeZone) : null
    if (endDn === null || endDn >= trialStartDayIndex) continue
    if (endDn + MASK_TAIL_DAYS < trialStartDayIndex) continue
    // The Signal's names: the owner's label plus the library item's generic and brand.
    const item = m.itemId ? byId.get(m.itemId) ?? null : null
    const classes = resolveDrugClasses(
      [m.drugName, item?.genericName ?? null, item?.brandName ?? null].filter((n): n is string => !!n),
    )
    if (!ALL_SIGNS.some((sign) => courseEffectOn(classes, sign).masks)) continue
    const startDn = dayIndexOfValue(m.startedAt, timeZone)
    // A course recorded as ending before it began is a data error, not a span to reason over.
    if (startDn !== null && startDn > endDn) continue
    out.push({
      drugName: m.drugName,
      isSupplement: m.isSupplement,
      startedAt: startDn === null ? null : dayKeyFromIndex(startDn),
      endedOn: dayKeyFromIndex(endDn),
      daysBeforeTrial: trialStartDayIndex - endDn,
      unresolved: classes === null,
    })
  }
  // Nearest the trial first: the course most likely still acting leads.
  return out.sort((a, b) => a.daysBeforeTrial - b.daysBeforeTrial || a.drugName.localeCompare(b.drugName))
}

/**
 * Presence-only name match against the antibacterials a small-animal GI patient
 * actually receives (generic stems + the brands owners type instead).
 *
 * A NEGATIVE IS NOT A FINDING. This is a name list, not a drug database: an
 * unlisted, misspelled or compounded antibiotic reads false, so no copy built on
 * it may ever say a trial was antibiotic-free. It can only add a sentence to a GI
 * trial that already renders the drug by name in the overlap list above.
 */
const ANTIBACTERIAL_STEMS = [
  'metronidazol',
  'flagyl',
  'tylosin',
  'tylan',
  'amoxicillin',
  'clavulan',
  'clavamox',
  'synulox',
  'enrofloxacin',
  'baytril',
  'marbofloxacin',
  'zeniquin',
  'doxycyclin',
  'tetracyclin',
  'cephalexin',
  'cefalexin',
  'cefpodoxime',
  'simplicef',
  'cefovecin',
  'convenia',
  'clindamycin',
  'antirobe',
  'azithromycin',
  'erythromycin',
  'trimethoprim',
  'sulfamethoxazole',
  'sulfadiazine',
  'chloramphenicol',
  'rifaximin',
  'neomycin',
  'gentamicin',
  'nitrofurantoin',
]

export function looksAntibacterial(drugName: string): boolean {
  const n = drugName.toLowerCase()
  return ANTIBACTERIAL_STEMS.some((s) => n.includes(s))
}

/**
 * THE ONE HALF-PARTITION RULE (B-600). Day-exact and symmetric: both halves are
 * `floor(days / 2)` long, and on an odd span the middle day is in NEITHER — handing
 * the spare day to one side is a bias in miniature, which is the argument B-532 made
 * for the symptom delta and which applies identically here.
 *
 * It lives in one place because two of them existed and disagreed. `loggingDensity`
 * split at `start + floor(days/2)` and gave the middle day to the LAST half;
 * `report.ts`'s trend partition dropped it. Over different spans that is invisible;
 * over the SAME span it is a contradiction printed twenty lines apart — a truncated
 * report rendered "11 of 16 in the second" in the trial block and "11 of 15 d logged"
 * in the trend footnote, both about Jun 18 – Jul 2. Neither number is dangerous; a
 * clinical page that disagrees with itself about a figure a reader can check loses
 * the credibility of every figure they cannot.
 *
 * The excluded middle day is dropped from these two DENOMINATORS and from nothing
 * else — it stays in `coverage`, in the bars, in appendix A and in appendix E.
 *
 * The MINIMUM SPAN is each caller's own (14 days here, `TREND_HALF_MIN_WINDOW_DAYS`
 * for the trend): the rule shared is the arithmetic, not the threshold.
 */
export function halfPartition(
  startDayIndex: number,
  endDayIndex: number,
): { halfDays: number; firstEndDayIndex: number; lastStartDayIndex: number } {
  const halfDays = Math.floor((endDayIndex - startDayIndex + 1) / 2)
  return {
    halfDays,
    firstEndDayIndex: startDayIndex + halfDays - 1,
    lastStartDayIndex: endDayIndex - halfDays + 1,
  }
}

/** C5's disclosure. Split at the range midpoint, the same first-half/last-half
 *  shape the symptom delta uses, so the two are read against each other. */
/**
 * C5's disclosure, and the denominator is the whole design.
 *
 * IT COUNTS DISCRETIONARY LOGGING, NOT ANY LOG. Denominating on every event was the
 * adversarial pass's fourth break, and it inverted the mechanism into its opposite:
 * on a diet trial, meal logging is habitual and app-prompted, so it saturates the
 * denominator — a 42-day trial with meals logged twice daily and an itch count
 * collapsing 12 → 1 rendered "Logging held up across the trial, so a change in
 * symptom counts is not explained by a change in how often anything was logged."
 * That is the report affirmatively certifying the exact artefact C5 exists to
 * disclose, on the modal tiring owner, in the direction that ends a trial early.
 *
 * One series, no verdict — see the interface note for why the second one was deleted
 * rather than caveated.
 */
function loggingDensity(
  mealDayIndices: readonly number[],
  startDayIndex: number,
  endDayIndex: number,
): TrialLoggingDensity | null {
  const days = endDayIndex - startDayIndex + 1
  // Under a fortnight the halves are too short for the comparison to mean anything,
  // and a spurious density note on a two-week trial would discredit a record that is
  // fine. Silence, not a weak claim.
  if (days < 14) return null
  const { halfDays, firstEndDayIndex, lastStartDayIndex } = halfPartition(startDayIndex, endDayIndex)
  const split = (indices: readonly number[]) => {
    let first = 0
    let last = 0
    const seen = new Set<number>()
    for (const dn of indices) {
      if (dn < startDayIndex || dn > endDayIndex || seen.has(dn)) continue
      seen.add(dn)
      if (dn <= firstEndDayIndex) first += 1
      else if (dn >= lastStartDayIndex) last += 1
    }
    return {
      firstHalf: { daysLogged: first, days: halfDays },
      lastHalf: { daysLogged: last, days: halfDays },
    }
  }
  return { meals: split(mealDayIndices) }
}

/** Local-day index of a DATE or instant, on the report's clock — the SAME helper
 *  `dayIndexOf` resolves to, for the callers that have no trial context yet
 *  (`selectReportTrial` runs before one exists). */
function dayIndexOfValue(value: string | null, timeZone: string | null): number | null {
  if (!value) return null
  return localDayIndexOf(value, timeZone ?? undefined)
}

function dayKeyFromIndex(dayIndex: number): string {
  return new Date(dayIndex * MS_PER_DAY).toISOString().slice(0, 10)
}

// ── R-16 (CUL-998 / CUL-861) — the pre-send fact ─────────────────────────────
//
// The report tells the vet, more than once, when no allowed-food list was recorded
// for the trial — and until R-16 it told the OWNER nothing before they tapped Send,
// so Jordan learned about a setting she had never seen by reading it in front of her
// vet. This is the report's own verdict, returned so the app can say it first.
//
// Two scopings, both deliberate:
//
//  • "MISSING" IS THE LIST'S ABSENCE, NOT THE HEURISTIC. `allowedSetUnavailable` has
//    two arms: no `primary_diet` row (the list was never set up) OR a primary row that
//    matched none of ≥10 feedings (the UNHYDRATED_SET_FLOOR guess that the set is a
//    cold cache). The line the app renders says the list "is not set", and the door
//    that restores `Set it up` (CUL-1004) would send an owner with a list she already
//    has to set one up — so only the first arm counts. The heuristic's caveat still
//    prints on the report; that half is CUL-480.
//
//  • ONLY WHILE THE TRIAL IS RUNNING, by the shared `isTrialRunning` (B-422's belief
//    side) — the predicate the allowed-set screen resolves the running trial with, so
//    the fact stays true of the trial an owner could act on. A trial that ended inside
//    the report's 90-day grace still anchors the report and still prints the caveat,
//    but there is nothing left to set up, so the pre-send line stays off. (The app
//    ships the line without its button today — CUL-1004 is the door — and keeping this
//    scope is what lets the button return without the fact changing under it.)
export function trialAllowedListMissing(
  trial: {
    permittedFoods: readonly { role: TrialFoodRole }[]
    startedAt: string
    targetDurationDays: number
    status: string
    endedAt: string | null
  } | null,
  nowMs: number,
  timeZone: string | null,
): boolean {
  if (!trial) return false
  if (trial.permittedFoods.some((f) => f.role === 'primary_diet')) return false
  return isTrialRunning(
    {
      startedAt: trial.startedAt,
      targetDurationDays: trial.targetDurationDays,
      status: trial.status,
      endedAt: trial.endedAt,
    },
    nowMs,
    timeZone ?? undefined,
  )
}
