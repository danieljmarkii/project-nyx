import {
  deriveDisplayState,
  watchingGapRow,
  formatWatchingGapSequence,
  NO_PATTERN_HEADLINE,
  NO_PATTERN_SUB,
  QUIET_TOO_EARLY_HEADER,
  QUIET_GONE_QUIET_SUB,
  quietTooEarlySub,
  quietGoneQuietHeader,
  quietDayLabel,
  ackUpdatingCopy,
  arrivalAnnouncementCopy,
  isNewWorsening,
  worseningNewSampleLine,
  isReflectionDensityWithheld,
  reflectionWithheldSampleLine,
  hasBannedSignalVocabulary,
  CHRONICITY_WHY_IT_STANDS,
  chronicityCompareRows,
  chronicityCompareDensityLine,
  chronicityCompareExtras,
  chronicityComparePhoneScriptFact,
  isChronicityCompareFalling,
  medContextLine,
  densityDisclosureLine,
  reflectionExpandedExtras,
  DENSITY_WITHHELD,
  TRIAL_ADJACENCY,
  confidenceTag,
  sampleLine,
  evidenceText,
  proteinCluster,
  isJointCandidate,
  displayProteinName,
  coverageCopy,
  selectCrossPetSafetyFinding,
  bannerCopy,
  bannerUnreadCopy,
  validateBannerPhrasing,
  dotLaneModel,
  postprandialPos,
  postprandialDistributionModel,
  hasRealTimings,
  timingUnreliable,
  timingReceiptDegrades,
  timingCompareRows,
  timingControlDisclosure,
  dotLaneA11yLabel,
  stackedCompareA11yLabel,
  phoneScript,
  isTimingFinding,
  isTimingStory,
  medContextOf,
  TIMING_STORY_BADGE,
  timingStoryBandRows,
  timingStorySampleLine,
  timingStoryMealLaneModel,
  timingStoryClockLaneModel,
  timingStoryControlDisclosure,
  timingStoryRefusalLine,
  REFUSAL_VET_TAIL,
  photoCompositionLines,
  timingStoryVetLine,
  DOT_LANE_MAX,
  isTrialResponse,
  TRIAL_RTM_CONFOUND,
  trialResponseCompareRows,
  trialResponseTimedReconciliationLine,
  trialResponseRefusalLine,
  trialResponseDayBadge,
  trialResponseSampleLine,
  trialResponseDensityLine,
  trialResponseDietStructureLine,
  type BannerSafetyFinding,
} from './signalCopy';
import {
  intakeRefusedThenVomitedFaceLine,
  refusedThenVomitedLine,
  STRIP_ASKS,
  stripAskLine,
  stripCountLine,
  stripNameLine,
} from './signalCopy';
import { refusedThenVomitedSentence as serverRefusedThenVomitedSentence } from '../supabase/functions/generate-signal/phrasing';
import type {
  CachedFinding,
  CorrelationFinding,
  EmptyStomachTimingFinding,
  IncidentRedFlagFinding,
  IntakeDeclineFinding,
  ReflectionFinding,
  SymptomWorseningFinding,
  SymptomChronicityFinding,
  SymptomBurdenFinding,
  PostprandialTimingFinding,
  TimeOfDayClusteringFinding,
  TimingStoryFinding,
  TrialResponseFinding,
  RateMealsDiagnostic,
  StapleWashoutDiagnostic,
  MealTypeCollapseDiagnostic,
  DietChurnDiagnostic,
} from './signal';

// CUL-2680: one instant per file, so two fixtures built a millisecond apart stay equal.
const ATE_WELL_2H_AGO = new Date(Date.now() - 2 * 3_600_000).toISOString();

const correlation = (over: Partial<CorrelationFinding> = {}): CorrelationFinding => ({
  type: 'food_symptom_correlation',
  priorityClass: 'insight',
  tier: 'early',
  symptomType: 'vomit',
  protein: 'chicken',
  matchedPairs: 4,
  symptomEventCount: 4,
  correlationWindowHours: 12,
  ...over,
});

const intakeDecline = (over: Partial<IntakeDeclineFinding> = {}): IntakeDeclineFinding => ({
  type: 'intake_decline',
  priorityClass: 'safety',
  trigger: 'consecutive_low',
  species: 'cat',
  daysBelowBaseline: 2,
  refusedFoodLabel: null,
  ratedMealsConsidered: 9,
  // CUL-2680: ate well 2 h ago, so only a card's own trigger can raise the floor.
  lastGoodMealIso: ATE_WELL_2H_AGO,
  ...over,
});

const incidentRedFlag = (
  over: Partial<IncidentRedFlagFinding> = {},
): IncidentRedFlagFinding => ({
  type: 'incident_red_flag',
  priorityClass: 'safety',
  incidentType: 'vomit',
  flags: ['blood'],
  mostRecentFlaggedIso: '2026-07-16T08:00:00.000Z',
  flaggedIncidentCount: 1,
  windowDays: 14,
  ...over,
});

const reflection = (over: Partial<ReflectionFinding> = {}): ReflectionFinding => ({
  type: 'reflection',
  priorityClass: 'insight',
  symptomType: 'vomit',
  currentCount: 4,
  priorCount: 4,
  direction: 'flat',
  windowDays: 7,
  ...over,
});

const worsening = (over: Partial<SymptomWorseningFinding> = {}): SymptomWorseningFinding => ({
  type: 'symptom_worsening',
  priorityClass: 'safety',
  symptomType: 'vomit',
  currentCount: 4,
  priorCount: 2,
  currentDays: 2,
  priorDays: 2,
  trigger: 'more_episodes',
  tier: 'standard',
  windowDays: 7,
  ...over,
});

const chronicity = (over: Partial<SymptomChronicityFinding> = {}): SymptomChronicityFinding => ({
  type: 'symptom_chronicity',
  priorityClass: 'safety',
  symptomType: 'vomit',
  episodeCount: 20,
  spanDays: 42,
  activeWeeks: 6,
  symptomDays: 18,
  daysSinceLastEpisode: 0,
  firstOnsetIso: '2026-05-15T08:00:00.000Z',
  tier: 'firm',
  windowDays: 56,
  ...over,
});

const postprandial = (over: Partial<PostprandialTimingFinding> = {}): PostprandialTimingFinding => ({
  type: 'postprandial_timing',
  priorityClass: 'insight',
  symptomType: 'vomit',
  rapidCount: 4,
  eligibleCount: 12,
  totalEpisodes: 14,
  rapidWindowMinutes: 30,
  lastTwoEligibleRapid: true,
  medianMinutesSinceFeeding: 18,
  feedingFormsInEvidence: ['dry treat'],
  windowDays: 60,
  ...over,
});

const timeofday = (over: Partial<TimeOfDayClusteringFinding> = {}): TimeOfDayClusteringFinding => ({
  type: 'timeofday_clustering',
  priorityClass: 'insight',
  symptomType: 'vomit',
  clusterStartLocalHour: 4,
  clusterWindowHours: 4,
  clusterCount: 5,
  eligibleCount: 8,
  totalEpisodes: 8,
  timezone: 'America/New_York',
  windowDays: 60,
  ...over,
});

// Signals v2 (CUL-12) — the A2 combined timing card + its lone empty-stomach sibling.
const timingStory = (over: Partial<TimingStoryFinding> = {}): TimingStoryFinding => ({
  type: 'timing_story',
  priorityClass: 'insight',
  symptomType: 'vomit',
  bandCounts: { rapid: 7, mid: 6, long: 7 },
  eligibleCount: 20,
  totalEpisodes: 26,
  rapidWindowMinutes: 30,
  longGapHours: 6,
  windowDays: 60,
  rapid: { count: 7, medianMinutesSinceFeeding: 12, lastTwoEligible: true, feedingFormsInEvidence: ['dry treat'] },
  long: {
    count: 7,
    medianHoursSinceFeeding: 9,
    lastTwoEligible: false,
    feedingFormsInEvidence: ['wet food'],
    clockBand: { startLocalHour: 2, windowHours: 6 },
    clockCount: 6,
  },
  ...over,
});

const emptyStomach = (over: Partial<EmptyStomachTimingFinding> = {}): EmptyStomachTimingFinding => ({
  type: 'empty_stomach_timing',
  priorityClass: 'insight',
  symptomType: 'vomit',
  longCount: 7,
  eligibleCount: 12,
  bandCounts: { rapid: 2, mid: 3, long: 7 },
  totalEpisodes: 15,
  longGapHours: 6,
  lastTwoEligibleLong: true,
  medianHoursSinceFeeding: 9,
  feedingFormsInEvidence: ['wet food'],
  clockBand: { startLocalHour: 2, windowHours: 6 },
  clockCount: 6,
  windowDays: 60,
  ...over,
});

const cached = (
  finding:
    | CorrelationFinding
    | IncidentRedFlagFinding
    | IntakeDeclineFinding
    | ReflectionFinding
    | SymptomWorseningFinding
    | SymptomChronicityFinding
    | PostprandialTimingFinding
    | TimeOfDayClusteringFinding
    | EmptyStomachTimingFinding
    | TimingStoryFinding
    | SymptomBurdenFinding,
  rank = 0,
): CachedFinding => ({
  rank,
  text: 'placeholder sentence',
  finding,
});

// The clinical guardrail (clinical-guardrails Patterns 6/8): client-composed copy
// on a safety finding must never reassure, never call the pet "picky", never shout.
// Kept IDENTICAL to the server's screen in phrasing.ts (REASSURANCE_RE/DISMISSIVE_RE/
// CAUSAL_RE) so client-template copy is held to the same bar the model-phrased paths
// are, and a future copy edit can't drift past the weaker subset (adversarial review).
const REASSURANCE_RE =
  /\b(fine|okay|ok|healthy|all clear|nothing to worry|nothing serious|probably fine|no concern|don't worry|doing great|doing well|all good|on the mend|mend|mending|thriving|recover(?:s|ed|ing)?|much better|back to normal|right track)\b/i;
const DISMISSIVE_RE = /\b(picky|fussy|finicky)\b/i;
// Correlation copy is associational only — no causal verbs.
const CAUSAL_RE = /\b(cause[sd]?|causing|because|due to|trigger(?:s|ed|ing)?|responsible for|allerg(?:y|ic)|intoleran(?:t|ce)|reacts? to|leads? to|results? in)\b/i;

// CUL-1838 — the quiet line's routing. The zone hands over the count of findings it can
// DRAW (CUL-1941), the non-look event count, recency and the B-051 floor.
describe('deriveDisplayState', () => {
  it('is live when any drawable finding is present', () => {
    expect(deriveDisplayState(1, 0, false, false)).toBe('live');
  });
  it('zero events is never stale: a record that never started reads too early (CUL-1838)', () => {
    expect(deriveDisplayState(0, 0, false, false)).toBe('building');
    expect(deriveDisplayState(0, 0, false, true)).toBe('building');
  });
  it('is building with recent activity but little history', () => {
    expect(deriveDisplayState(0, 3, true, false)).toBe('building');
  });
  it('is no_pattern with recent activity and substantial history (B-051)', () => {
    expect(deriveDisplayState(0, 40, true, true)).toBe('no_pattern');
  });
  it('is stale once logged and quiet, whatever the history', () => {
    expect(deriveDisplayState(0, 3, false, false)).toBe('stale');
    expect(deriveDisplayState(0, 40, false, true)).toBe('stale');
  });
});

// ── The quiet line (B-721 §9 as amended by CUL-1838; round 7 of the Signal mock) ──────
describe('the quiet line (§9 verbatim; absence ≠ wellness)', () => {
  it('too early: the header and the subtitle round 7 applied', () => {
    expect(QUIET_TOO_EARLY_HEADER).toBe('Too early to tell');
    expect(quietTooEarlySub('Pixel')).toBe("Every log goes into Pixel's vet report. Patterns, if any, take weeks.");
  });
  it('gone quiet: dated, and it names meals and symptoms when a look was logged since', () => {
    expect(quietGoneQuietHeader('Tue', false)).toBe('Nothing logged since Tue');
    expect(quietGoneQuietHeader('Tue', true)).toBe('No meals or symptoms since Tue');
    expect(QUIET_GONE_QUIET_SUB).toBe("Signal can only read what's logged.");
  });
  it('nothing found: "right now", and the sub says it is not an all-clear', () => {
    expect(NO_PATTERN_HEADLINE).toBe('No pattern right now');
    expect(NO_PATTERN_SUB).toBe("That isn't an all-clear.");
  });
  it('every quiet string is guardrail-clean: no exclamation, no reassurance, no promise, no nag', () => {
    for (const str of [
      QUIET_TOO_EARLY_HEADER,
      quietTooEarlySub('Pixel'),
      quietGoneQuietHeader('Tue', false),
      quietGoneQuietHeader('Sep 22', true),
      QUIET_GONE_QUIET_SUB,
      NO_PATTERN_HEADLINE,
      NO_PATTERN_SUB,
    ]) {
      expect(str.includes('!')).toBe(false);
      expect(REASSURANCE_RE.test(str)).toBe(false);
      // Round 7 · 02: never a promise a Signal is coming, never the Signal as the reason to log.
      expect(str).not.toMatch(/\b(keep logging|log more|will surface|coming soon|first week|week 1)\b/i);
    }
  });
});

describe('quietDayLabel — the gone-quiet header\'s {day}', () => {
  // B-514: instants built from LOCAL components, so the local-day difference holds in every zone.
  it('names the weekday inside the last six local days', () => {
    const now = new Date(2026, 9, 15, 12, 0).getTime(); // Thu 15 Oct 2026
    expect(quietDayLabel(new Date(2026, 9, 13, 9, 0).toISOString(), now)).toBe('Tue');
    expect(quietDayLabel(new Date(2026, 9, 9, 9, 0).toISOString(), now)).toBe('Fri');
  });
  it('names the date from a week back, so a weekday never means last week', () => {
    const now = new Date(2026, 9, 15, 12, 0).getTime();
    expect(quietDayLabel(new Date(2026, 9, 8, 9, 0).toISOString(), now)).toBe('Oct 8');
  });
  it('a malformed stamp is null, never a guessed day', () => {
    expect(quietDayLabel('not-a-date', Date.now())).toBeNull();
  });
});

describe('the gap warning\'s copy', () => {
  it('is the ratified gap row (B-769 D4 cue) and guardrail-clean', () => {
    const s = watchingGapRow('vomiting', formatWatchingGapSequence([6 * 24, 3 * 24, 2 * 24]));
    expect(s).toBe('Gaps between vomiting episodes are getting shorter — 6 days, then 3, then 2.');
    expect(s.includes('!')).toBe(false);
    expect(REASSURANCE_RE.test(s)).toBe(false);
  });
});

describe('confidenceTag', () => {
  it('tags an early correlation as provisional', () => {
    expect(confidenceTag(correlation({ tier: 'early' }))).toBe('Early pattern');
  });
  it('drops the qualifier on an established correlation', () => {
    expect(confidenceTag(correlation({ tier: 'established' }))).toBeNull();
  });
  it('gives a safety flag no confidence tag', () => {
    expect(confidenceTag(intakeDecline())).toBeNull();
  });
  it('gives a reflection no confidence tag (a count carries no tier)', () => {
    expect(confidenceTag(reflection())).toBeNull();
  });
});

describe('sampleLine', () => {
  it('shows episode + matched-day counts for a correlation, no causal language', () => {
    const s = sampleLine(correlation({ symptomEventCount: 5, matchedPairs: 6 }));
    expect(s).toContain('5 episodes');
    expect(s).toContain('6 matched days');
    expect(CAUSAL_RE.test(s)).toBe(false);
  });
  it('singularizes counts of one', () => {
    expect(sampleLine(correlation({ symptomEventCount: 1, matchedPairs: 1 }))).toBe(
      '1 episode across 1 matched day of logs',
    );
  });
  it('describes a consecutive-low decline by days', () => {
    expect(sampleLine(intakeDecline({ daysBelowBaseline: 2, ratedMealsConsidered: 9 }))).toContain(
      '2 days below the usual',
    );
  });
  it('handles a refusal with no rated-meal history gracefully', () => {
    expect(
      sampleLine(intakeDecline({ trigger: 'refused_normal_food', ratedMealsConsidered: 0 })),
    ).toBe('Compared with what you usually log');
  });
  it('shows a week-over-week count for a reflection, no causal/reassurance language', () => {
    const s = sampleLine(reflection({ currentCount: 4, priorCount: 5 }));
    expect(s).toBe('4 episodes this week, 5 last week');
    expect(CAUSAL_RE.test(s)).toBe(false);
    expect(REASSURANCE_RE.test(s)).toBe(false);
  });
});

describe('ackUpdatingCopy (SR-3 §5.3 / §9) — the post-log acknowledgment line', () => {
  it('is the verbatim §9 string with the pet name and a single ellipsis, no exclamation', () => {
    expect(ackUpdatingCopy('Nyx')).toBe("Noted — updating Nyx's picture…");
    expect(ackUpdatingCopy('Mochi')).toBe("Noted — updating Mochi's picture…");
  });
  it('is guardrail-clean (no exclamation, no reassurance/causal vocabulary — absence ≠ wellness)', () => {
    for (const name of ['Nyx', 'Mochi', 'Pixel']) {
      const s = ackUpdatingCopy(name);
      expect(s.includes('!')).toBe(false);
      expect(REASSURANCE_RE.test(s)).toBe(false);
      expect(CAUSAL_RE.test(s)).toBe(false);
    }
  });
});

describe('arrivalAnnouncementCopy (CUL-636) — the arrival moment’s screen-reader line', () => {
  it('is the round-1 mock’s line, named for the pet', () => {
    expect(arrivalAnnouncementCopy('Nyx')).toBe("Nyx's first pattern is ready");
    expect(arrivalAnnouncementCopy('Mochi')).toBe("Mochi's first pattern is ready");
  });

  it('carries the second-person fallback verbatim when the name is unavailable', () => {
    // nyx-voice Pattern 1: the caller's fallback is 'your pet', never 'the pet'. The
    // sentence has to survive it, because a nameless account is exactly the one that
    // would otherwise read "'s first pattern is ready".
    expect(arrivalAnnouncementCopy('your pet')).toBe("your pet's first pattern is ready");
  });

  it('marks the OCCASION — it never restates the finding', () => {
    // The insight is already rendered and already reachable in the a11y tree when this
    // fires. Duplicating it would make the owner hear the finding twice and the occasion
    // never, which is the defect inverted rather than fixed.
    const s = arrivalAnnouncementCopy('Nyx');
    expect(s.split(/\s+/).length).toBeLessThanOrEqual(6);
    // Length alone is a weak proxy, so also pin the SHAPE of a restatement: every finding
    // this can be spoken over carries a magnitude or an anchor (nyx-voice Pattern 2 —
    // "3 hours", "60%", a food name). A line that quotes one necessarily carries a digit;
    // the occasion never does.
    expect(/\d/.test(s)).toBe(false);
  });

  it('is guardrail-clean (no exclamation, no reassurance/causal vocabulary — absence ≠ wellness)', () => {
    // "A pattern exists now" is a fact about the RECORD. It must never drift toward a
    // claim about the pet: this line is spoken over a finding nobody has read yet.
    for (const name of ['Nyx', 'Mochi', 'Pixel']) {
      const s = arrivalAnnouncementCopy(name);
      expect(s.includes('!')).toBe(false);
      expect(REASSURANCE_RE.test(s)).toBe(false);
      expect(CAUSAL_RE.test(s)).toBe(false);
      expect(DISMISSIVE_RE.test(s)).toBe(false);
    }
  });
});

describe('isNewWorsening + worseningNewSampleLine (SR-3 §3.2 — client-derived New)', () => {
  it('is New only when a worsening finding had zero prior episodes', () => {
    expect(isNewWorsening(worsening({ priorCount: 0 }))).toBe(true);
    expect(isNewWorsening(worsening({ priorCount: 2 }))).toBe(false);
    expect(isNewWorsening(worsening({ priorCount: 1 }))).toBe(false);
  });
  it('is never New for a non-worsening finding (the other New cases are v2)', () => {
    // reflection carries a priorCount of 0 too, but the New chip is worsening-only in v1.
    expect(isNewWorsening(reflection({ priorCount: 0 }))).toBe(false);
    expect(isNewWorsening(correlation())).toBe(false);
    expect(isNewWorsening(intakeDecline())).toBe(false);
  });
  it('the New sample line states the current count only — never the "0 last week" pair it replaces', () => {
    // more_episodes arm (the shape priorCount === 0 actually produces).
    const s = worseningNewSampleLine(worsening({ priorCount: 0, currentCount: 4, trigger: 'more_episodes' }));
    expect(s).toBe('4 episodes this week');
    expect(s).not.toContain('last week');
    expect(s).not.toContain('0');
  });
  it('states the count on the axis that rose (days for the more_days arm), singularised', () => {
    expect(
      worseningNewSampleLine(worsening({ priorCount: 0, currentDays: 5, trigger: 'more_days' })),
    ).toBe('5 days this week');
    expect(
      worseningNewSampleLine(worsening({ priorCount: 0, currentCount: 1, trigger: 'more_episodes' })),
    ).toBe('1 episode this week');
  });
  it('the New sample line is guardrail-clean (no exclamation / reassurance / causal)', () => {
    const s = worseningNewSampleLine(worsening({ priorCount: 0 }));
    expect(s.includes('!')).toBe(false);
    expect(REASSURANCE_RE.test(s)).toBe(false);
    expect(CAUSAL_RE.test(s)).toBe(false);
  });
});

// ── SR-5 (B-721) — med-on-board line, density expand, trial adjacency ──────────
describe('hasBannedSignalVocabulary (SR-5, §3.5 — the client screen mirror)', () => {
  it('flags a percentage or a direction glyph; passes clean prose', () => {
    expect(hasBannedSignalVocabulary('Baytril 2.5%')).toBe(true);
    expect(hasBannedSignalVocabulary('up 40 percent')).toBe(true);
    expect(hasBannedSignalVocabulary('vomiting ↑ this week')).toBe(true);
    expect(hasBannedSignalVocabulary('5 -> 2 episodes')).toBe(true);
    expect(hasBannedSignalVocabulary('During an active Apoquel course — 3 doses logged.')).toBe(false);
  });
});

describe('medContextLine (SR-5, §5.4 / §9 — the med-on-board context line)', () => {
  it('composes the §9 line on a correlation carrying medContext', () => {
    expect(medContextLine(correlation({ medContext: { drugLabel: 'Apoquel', doseCount: 3 } }))).toBe(
      'During an active Apoquel course — 3 doses logged.',
    );
  });
  it('renders on both timing types too (§5.4)', () => {
    const ctx = { drugLabel: 'Metronidazole', doseCount: 4 };
    expect(medContextLine(postprandial({ medContext: ctx }))).toBe(
      'During an active Metronidazole course — 4 doses logged.',
    );
    expect(medContextLine(timeofday({ medContext: ctx }))).toBe(
      'During an active Metronidazole course — 4 doses logged.',
    );
  });
  it('pluralises the dose count (B-733 — doseCount can be 1)', () => {
    expect(medContextLine(correlation({ medContext: { drugLabel: 'Apoquel', doseCount: 1 } }))).toBe(
      'During an active Apoquel course — 1 dose logged.',
    );
    expect(medContextLine(correlation({ medContext: { drugLabel: 'Apoquel', doseCount: 2 } }))).toBe(
      'During an active Apoquel course — 2 doses logged.',
    );
  });
  it('drops the line (null) when a "%" in the drug name trips the guardrail (B-733)', () => {
    // "Baytril 2.5%" is a legitimate owner drug name carried verbatim; the composed line
    // trips the percent screen (S3), so it is dropped rather than shipped with a "%".
    expect(medContextLine(correlation({ medContext: { drugLabel: 'Baytril 2.5%', doseCount: 2 } }))).toBeNull();
  });
  it('returns null for a type that never carries med context', () => {
    for (const f of [reflection(), worsening(), intakeDecline(), chronicity(), incidentRedFlag()]) {
      expect(medContextLine(f)).toBeNull();
    }
  });
  it('returns null when the finding carries no medContext (old cache / no active course)', () => {
    expect(medContextLine(correlation())).toBeNull();
    expect(medContextLine(postprandial())).toBeNull();
  });
  it('defends a degenerate cached fact (blank label / non-positive count) rather than render a gap', () => {
    expect(medContextLine(correlation({ medContext: { drugLabel: '   ', doseCount: 3 } }))).toBeNull();
    expect(medContextLine(correlation({ medContext: { drugLabel: 'Apoquel', doseCount: 0 } }))).toBeNull();
  });
  it('the composed line is a bare fact — guardrail-clean, never a verdict (§5.4)', () => {
    const s = medContextLine(correlation({ medContext: { drugLabel: 'Apoquel', doseCount: 3 } }))!;
    expect(s.includes('!')).toBe(false);
    expect(REASSURANCE_RE.test(s)).toBe(false);
    expect(CAUSAL_RE.test(s)).toBe(false);
    expect(hasBannedSignalVocabulary(s)).toBe(false);
  });
});

describe('reflection sample-line gating (SR-5, §3.3)', () => {
  it('isReflectionDensityWithheld is true only for a falling reflection with density.comparable === false', () => {
    expect(
      isReflectionDensityWithheld(
        reflection({ direction: 'improving', density: { comparable: false, currentLoggingDays: 2, priorLoggingDays: 6 } }),
      ),
    ).toBe(true);
    // comparable → keep the shipped pair
    expect(
      isReflectionDensityWithheld(
        reflection({ direction: 'improving', density: { comparable: true, currentLoggingDays: 6, priorLoggingDays: 6 } }),
      ),
    ).toBe(false);
    // flat → not gated (§3.2 falling only)
    expect(
      isReflectionDensityWithheld(
        reflection({ direction: 'flat', density: { comparable: false, currentLoggingDays: 2, priorLoggingDays: 6 } }),
      ),
    ).toBe(false);
    // no density (old cache) → keep the pair; wrong type → false
    expect(isReflectionDensityWithheld(reflection({ direction: 'improving' }))).toBe(false);
    expect(isReflectionDensityWithheld(worsening())).toBe(false);
  });
  it('reflectionWithheldSampleLine drops the incomparable prior, pluralised', () => {
    expect(reflectionWithheldSampleLine(reflection({ currentCount: 2 }))).toBe('2 episodes this week');
    expect(reflectionWithheldSampleLine(reflection({ currentCount: 1 }))).toBe('1 episode this week');
  });
});

describe('reflection density + trial adjacency (SR-5, §3.3 / §3.4 / §9)', () => {
  it('the disclosure line is §9 verbatim with the logged-day counts', () => {
    expect(densityDisclosureLine({ comparable: true, currentLoggingDays: 6, priorLoggingDays: 5 })).toBe(
      'Counted from days you logged: 6 this week, 5 last.',
    );
  });
  it('the trial adjacency line is the §9 verbatim string', () => {
    expect(TRIAL_ADJACENCY).toBe(
      "A quieter week partway through a diet trial isn't the trial's verdict — the full run is what makes it readable.",
    );
  });
  it('comparable falling → the disclosure line, no withheld line', () => {
    const x = reflectionExpandedExtras(
      reflection({ direction: 'improving', density: { comparable: true, currentLoggingDays: 6, priorLoggingDays: 5 } }),
      false,
    );
    expect(x.densityLine).toBe('Counted from days you logged: 6 this week, 5 last.');
    expect(x.trialAdjacency).toBeNull();
  });
  it('NOT-comparable falling → the withheld line', () => {
    const x = reflectionExpandedExtras(
      reflection({ direction: 'improving', density: { comparable: false, currentLoggingDays: 2, priorLoggingDays: 6 } }),
      false,
    );
    expect(x.densityLine).toBe(DENSITY_WITHHELD);
  });
  it('a flat reflection gets neither density nor adjacency even with a trial running (§3.2/§3.4)', () => {
    const x = reflectionExpandedExtras(
      reflection({ direction: 'flat', density: { comparable: false, currentLoggingDays: 2, priorLoggingDays: 6 } }),
      true,
    );
    expect(x.densityLine).toBeNull();
    expect(x.trialAdjacency).toBeNull();
  });
  it('the adjacency appends only when a trial is running (falling)', () => {
    expect(reflectionExpandedExtras(reflection({ direction: 'improving' }), true).trialAdjacency).toBe(TRIAL_ADJACENCY);
    expect(reflectionExpandedExtras(reflection({ direction: 'improving' }), false).trialAdjacency).toBeNull();
  });
  it('an old cached falling reflection (no density) still gets the adjacency, but no density line', () => {
    const x = reflectionExpandedExtras(reflection({ direction: 'improving' }), true);
    expect(x.densityLine).toBeNull();
    expect(x.trialAdjacency).toBe(TRIAL_ADJACENCY);
  });
  it('the withheld line is Dr. Chen-clean: never reassures, no causal/glyph/%, and grounds itself in LOGGED DAYS (B-733)', () => {
    expect(DENSITY_WITHHELD.includes('!')).toBe(false);
    expect(REASSURANCE_RE.test(DENSITY_WITHHELD)).toBe(false);
    expect(CAUSAL_RE.test(DENSITY_WITHHELD)).toBe(false);
    expect(hasBannedSignalVocabulary(DENSITY_WITHHELD)).toBe(false);
    // The B-733 fix: the uncertainty is grounded in the actual measure (days-with-any-log),
    // not symptom coverage — so it names "logged days", never "less to log".
    expect(DENSITY_WITHHELD.toLowerCase()).toContain('logged days');
    expect(DENSITY_WITHHELD).not.toContain('less to log');
  });
  it('the disclosure + adjacency are guardrail-clean', () => {
    const disclosure = densityDisclosureLine({ comparable: true, currentLoggingDays: 6, priorLoggingDays: 5 });
    for (const s of [disclosure, TRIAL_ADJACENCY]) {
      expect(s.includes('!')).toBe(false);
      expect(REASSURANCE_RE.test(s)).toBe(false);
      expect(hasBannedSignalVocabulary(s)).toBe(false);
    }
  });
});

describe('evidenceText — correlation', () => {
  it('is associational (never causal), names the food + window + pet, points to the vet', () => {
    const s = evidenceText(correlation({ protein: 'chicken', correlationWindowHours: 12 }), 'Pixel');
    expect(s).toContain('Pixel');
    expect(s).toContain('chicken');
    expect(s).toContain('12 hours');
    expect(s).toContain('vet');
    expect(s.includes('!')).toBe(false);
    expect(CAUSAL_RE.test(s)).toBe(false);
  });
});

describe('B-351 slice 6 — the joint candidate (D5)', () => {
  const joint = (over: Partial<CorrelationFinding> = {}) =>
    correlation({
      protein: 'chicken and duck',
      proteins: ['chicken', 'duck'],
      jointCandidate: true,
      jointGuidance: 'feed_apart',
      ...over,
    });

  it('proteinCluster falls back to [protein] for a finding cached before slice 6', () => {
    // ai_signals has a 24h TTL, so pre-slice-6 rows are read for at least a day after
    // deploy — and indefinitely if regeneration keeps failing. They must render, not blank.
    expect(proteinCluster(correlation({ protein: 'chicken' }))).toEqual(['chicken']);
    expect(proteinCluster(correlation({ protein: 'chicken', proteins: [] }))).toEqual(['chicken']);
    expect(isJointCandidate(correlation({ protein: 'chicken' }))).toBe(false);
  });

  it('isJointCandidate needs BOTH the flag and a real cluster (a lone member is not a pair)', () => {
    expect(isJointCandidate(joint())).toBe(true);
    // Defensive: a malformed row claiming jointness with one protein renders as a normal
    // single-protein card rather than a linked pair with nothing to link.
    expect(isJointCandidate(correlation({ jointCandidate: true, proteins: ['chicken'] }))).toBe(false);
  });

  it('evidenceText explains WHY the proteins cannot be separated, names both, stays associational', () => {
    const s = evidenceText(joint(), 'Pixel');
    expect(s).toContain('chicken');
    expect(s).toContain('duck');
    expect(s).toContain("can't tell them apart");
    expect(s).toContain('vet');
    expect(s.includes('!')).toBe(false);
    expect(CAUSAL_RE.test(s)).toBe(false);
  });

  it('never forecloses "neither" — the pattern could be driven by something not on the list', () => {
    // An earlier draft said "it's both of them or either one", which is a stronger claim
    // than an associational finding supports.
    expect(evidenceText(joint(), 'Pixel')).not.toContain('either one');
  });

  it('on an ACTIVE DIET TRIAL the tap-through never suggests feeding them apart', () => {
    // The client half of the slice-6 adversarial pass's highest-severity finding: the app
    // must not suggest varying a vet-directed elimination diet, on any surface.
    const s = evidenceText(joint({ jointGuidance: 'ask_vet' }), 'Pixel');
    expect(s).not.toMatch(/feeding one without the other/i);
    expect(s).not.toMatch(/separate them/i);
    expect(s).toContain('vet');
    expect(s).toContain('chicken');
    expect(s).toContain('duck');
  });

  it('an ABSENT jointGuidance degrades to the safe branch, not the trial-breaking one', () => {
    const s = evidenceText(joint({ jointGuidance: undefined }), 'Pixel');
    expect(s).not.toMatch(/feeding one without the other/i);
    expect(s).toContain('vet');
  });

  it('evidenceText never reassures about a member it did not single out', () => {
    // There is no un-named member — that is the whole design — so no wellness verdict
    // about "the other one" can appear.
    const s = evidenceText(joint(), 'Pixel');
    expect(/\b(fine|okay|all clear|nothing to worry|no concern|rule(d)? out)\b/i.test(s)).toBe(false);
  });

  it("a single-protein finding gets NO can't-separate clause (regression fence)", () => {
    const s = evidenceText(correlation({ protein: 'chicken' }), 'Pixel');
    expect(s).not.toContain('always turn up together');
  });

  it('displayProteinName title-cases a canonical key for the linked-pair chips', () => {
    expect(displayProteinName('chicken')).toBe('Chicken');
    expect(displayProteinName('')).toBe('');
  });
});

describe('evidenceText — intake-decline safety flag', () => {
  it('never reassures, never says picky, points to the vet (consecutive low)', () => {
    const s = evidenceText(intakeDecline({ trigger: 'consecutive_low' }), 'Pixel');
    expect(REASSURANCE_RE.test(s)).toBe(false);
    expect(DISMISSIVE_RE.test(s)).toBe(false);
    expect(s).toContain('vet');
    expect(s.includes('!')).toBe(false);
  });
  it('names the refused food and stays guardrail-clean (refusal)', () => {
    const s = evidenceText(
      intakeDecline({ trigger: 'refused_normal_food', refusedFoodLabel: 'Tiki Cat salmon' }),
      'Pixel',
    );
    expect(s).toContain('Tiki Cat salmon');
    expect(REASSURANCE_RE.test(s)).toBe(false);
    expect(DISMISSIVE_RE.test(s)).toBe(false);
  });
});

describe('incident_red_flag (B-340) — client copy', () => {
  it('sampleLine shows the AI-read provenance + the episode-collapsed count, singular/plural', () => {
    expect(sampleLine(incidentRedFlag({ flaggedIncidentCount: 1 }))).toBe(
      'From an AI read of 1 logged photo',
    );
    expect(sampleLine(incidentRedFlag({ flaggedIncidentCount: 2 }))).toBe(
      'From an AI read of 2 logged photos',
    );
  });

  it('sampleLine never reassures, never causal, never shouts', () => {
    for (const n of [1, 2, 5]) {
      const s = sampleLine(incidentRedFlag({ flaggedIncidentCount: n }));
      expect(REASSURANCE_RE.test(s)).toBe(false);
      expect(CAUSAL_RE.test(s)).toBe(false);
      expect(s.includes('!')).toBe(false);
    }
  });

  it('evidenceText names the flag + symptom + pet, is honest about the AI read, points to the vet', () => {
    const s = evidenceText(incidentRedFlag({ flags: ['blood'] }), 'Pixel');
    expect(s).toContain('Pixel');
    expect(s).toContain('vomiting');
    expect(s).toContain('possible blood');
    expect(s.toLowerCase()).toContain('not a diagnosis');
    expect(s).toContain('vet');
  });

  it('evidenceText phrases foreign material and the both-flags union (blood before foreign)', () => {
    expect(evidenceText(incidentRedFlag({ flags: ['foreign_material'] }), 'Pixel')).toContain(
      'possible foreign material',
    );
    const both = evidenceText(incidentRedFlag({ flags: ['blood', 'foreign_material'] }), 'Pixel');
    expect(both).toContain('possible blood and possible foreign material');
  });

  it('evidenceText reads a single photo (n=1) distinctly from multiple flagged bouts', () => {
    expect(evidenceText(incidentRedFlag({ flaggedIncidentCount: 1 }), 'Pixel')).toContain(
      'a single photo',
    );
    const plural = evidenceText(incidentRedFlag({ flaggedIncidentCount: 3 }), 'Pixel');
    expect(plural).toContain('Photos you logged');
  });

  it('evidenceText is guardrail-clean across flag sets and counts (never reassures/causal/shouts)', () => {
    for (const flags of [['blood'], ['foreign_material'], ['blood', 'foreign_material']] as const) {
      for (const flaggedIncidentCount of [1, 2]) {
        const s = evidenceText(incidentRedFlag({ flags: [...flags], flaggedIncidentCount }), 'Nyx');
        expect(REASSURANCE_RE.test(s)).toBe(false);
        expect(DISMISSIVE_RE.test(s)).toBe(false);
        expect(CAUSAL_RE.test(s)).toBe(false);
        expect(s.includes('!')).toBe(false);
      }
    }
  });

  it('carries no confidence tag (a safety flag shows weight by the rail + lead, not a tag)', () => {
    expect(confidenceTag(incidentRedFlag())).toBeNull();
  });
});

describe('incident_red_flag (B-364) — stool client copy', () => {
  const stoolFlag = (over: Partial<IncidentRedFlagFinding> = {}): IncidentRedFlagFinding =>
    incidentRedFlag({ incidentType: 'stool', ...over });

  it('evidenceText reads the NEUTRAL "stool", never "loose stool" (a formed stool can bleed too)', () => {
    const s = evidenceText(stoolFlag({ flags: ['blood'] }), 'Pixel');
    expect(s).toContain("Pixel's stool");
    expect(s.toLowerCase()).not.toContain('loose stool');
    expect(s).toContain('possible blood');
    expect(s.toLowerCase()).toContain('not a diagnosis');
    expect(s).toContain('vet');
  });

  it('evidenceText is guardrail-clean for stool across flag sets/counts (never reassures/causal/shouts)', () => {
    for (const flags of [['blood'], ['foreign_material'], ['blood', 'foreign_material']] as const) {
      for (const flaggedIncidentCount of [1, 2]) {
        const s = evidenceText(stoolFlag({ flags: [...flags], flaggedIncidentCount }), 'Nyx');
        expect(s.toLowerCase()).not.toContain('loose stool');
        expect(REASSURANCE_RE.test(s)).toBe(false);
        expect(DISMISSIVE_RE.test(s)).toBe(false);
        expect(CAUSAL_RE.test(s)).toBe(false);
        expect(s.includes('!')).toBe(false);
      }
    }
  });

  it('sampleLine (AI-read provenance) is unchanged by family — same honest photo count', () => {
    expect(sampleLine(stoolFlag({ flaggedIncidentCount: 1 }))).toBe('From an AI read of 1 logged photo');
    expect(sampleLine(stoolFlag({ flaggedIncidentCount: 2 }))).toBe('From an AI read of 2 logged photos');
  });
});

describe('coverageCopy (B-053)', () => {
  const rateMeals = (over: Partial<RateMealsDiagnostic> = {}): RateMealsDiagnostic => ({
    type: 'rate_meals',
    actionability: 'action',
    ratedMeals: 1,
    ratedMealsNeeded: 4,
    ...over,
  });
  const stapleWashout = (over: Partial<StapleWashoutDiagnostic> = {}): StapleWashoutDiagnostic => ({
    type: 'staple_washout',
    actionability: 'explanation',
    protein: 'chicken',
    symptomEpisodes: 3,
    stapleSource: 'meals',
    ...over,
  });

  it('rate_meals: names the pet, carries a calm action, never reassures or shouts', () => {
    const { why, action } = coverageCopy(rateMeals(), 'Nyx');
    expect(why).toContain('Nyx');
    expect(why.includes('!')).toBe(false);
    expect(REASSURANCE_RE.test(why)).toBe(false);
    expect(action).not.toBeNull();
    expect(action).toContain('Nyx');
    expect(action!.toLowerCase()).toContain('rat'); // "rating"/"rate"
    expect(action!.includes('!')).toBe(false);
    expect(REASSURANCE_RE.test(action!)).toBe(false);
  });

  it('staple_washout: EXPLANATION ONLY — no action, associational, never causal/reassuring', () => {
    const { why, action } = coverageCopy(stapleWashout({ protein: 'chicken' }), 'Nyx');
    expect(action).toBeNull(); // never a "vary the diet" ask
    expect(why).toContain('Nyx');
    expect(why).toContain('chicken');
    expect(why.includes('!')).toBe(false);
    expect(CAUSAL_RE.test(why)).toBe(false); // associational, not causal
    expect(REASSURANCE_RE.test(why)).toBe(false); // coverage, never wellness
  });

  // B-070: the copy register must match where the staple actually shows up. The headline
  // danger is a FALSE "every meal" claim on a treat-borne staple — it can misdirect an
  // elimination-diet talk (the owner switches the meal protein while the chicken keeps
  // arriving as treats). All three registers stay explanation-only and never causal/reassuring.
  it('staple_washout (B-070): meal-borne staple may say "in most meals"', () => {
    const { why } = coverageCopy(stapleWashout({ protein: 'chicken', stapleSource: 'meals' }), 'Nyx');
    expect(why).toContain('in most meals');
  });

  it('staple_washout (B-070): a TREAT-borne staple never claims "every/most meals" — names the treats', () => {
    const { why, action } = coverageCopy(stapleWashout({ protein: 'chicken', stapleSource: 'treats' }), 'Nyx');
    expect(why).toContain('chicken');
    expect(why.toLowerCase()).toContain('treats'); // the honest texture
    // The crux of B-070: the treat-borne register must NOT assert the chicken is in her meals.
    expect(why).not.toContain('in most meals');
    expect(why).not.toContain('every meal');
    expect(action).toBeNull(); // "cut the treats" would be a diet-varying ask — never
    expect(CAUSAL_RE.test(why)).toBe(false);
    expect(REASSURANCE_RE.test(why)).toBe(false);
  });

  it('staple_washout (B-070): a mixed-source staple uses the neutral day-based register', () => {
    const { why } = coverageCopy(stapleWashout({ protein: 'chicken', stapleSource: 'mixed' }), 'Nyx');
    expect(why).toContain('most days');
    expect(why).not.toContain('in most meals');
    expect(why).not.toContain('every meal');
  });

  it('staple_washout (B-070): a pre-B-070 cached row (no stapleSource) falls to the safe register', () => {
    // A staple_washout cached before B-070 shipped has no stapleSource (client field is
    // optional; 24h TTL bounds the window). It must default to the safe day-based register,
    // NEVER the false "every meal" claim — the worst thing to surface on stale data.
    const { why } = coverageCopy(stapleWashout({ protein: 'chicken', stapleSource: undefined }), 'Nyx');
    expect(why).toContain('most days');
    expect(why).not.toContain('in most meals');
    expect(why).not.toContain('every meal');
    expect(REASSURANCE_RE.test(why)).toBe(false);
  });

  it('never reads as an all-clear for either diagnostic (§9 — coverage, not wellness)', () => {
    for (const d of [
      rateMeals(),
      stapleWashout({ stapleSource: 'meals' }),
      stapleWashout({ stapleSource: 'treats' }),
      stapleWashout({ stapleSource: 'mixed' }),
    ]) {
      const { why, action } = coverageCopy(d, 'Pixel');
      for (const s of [why, action].filter((x): x is string => x !== null)) {
        expect(REASSURANCE_RE.test(s)).toBe(false);
        expect(DISMISSIVE_RE.test(s)).toBe(false);
        expect(s.includes('!')).toBe(false);
      }
    }
  });

  // ── B-080 diet-structure observations (coverage lane per §9.3) ──────────────
  const collapse = (
    over: Partial<MealTypeCollapseDiagnostic> = {},
  ): MealTypeCollapseDiagnostic => ({
    type: 'meal_type_collapse',
    actionability: 'explanation',
    gapDays: 6,
    loggedDays: 8,
    treatsPerDayMedian: 2,
    windowDays: 10,
    ...over,
  });
  const churn = (over: Partial<DietChurnDiagnostic> = {}): DietChurnDiagnostic => ({
    type: 'diet_churn',
    actionability: 'explanation',
    novelFoodCount: 3,
    symptomEpisodesInWindow: 2,
    windowDays: 14,
    ...over,
  });

  it('meal_type_collapse: names the pet + the specific count, never causal/reassuring/shouting', () => {
    const { why, action } = coverageCopy(collapse({ gapDays: 6, windowDays: 10 }), 'Nyx');
    expect(why).toContain('Nyx');
    expect(why).toContain('6 of the last 10 days');
    expect(why.includes('!')).toBe(false);
    expect(CAUSAL_RE.test(why)).toBe(false);
    expect(REASSURANCE_RE.test(why)).toBe(false);
    expect(action).not.toBeNull();
    expect(action!.includes('!')).toBe(false);
    expect(CAUSAL_RE.test(action!)).toBe(false);
    expect(REASSURANCE_RE.test(action!)).toBe(false);
  });

  it('meal_type_collapse: carries the NON-NEGOTIABLE log-only acknowledgement (§5.1)', () => {
    // The engine sees only the log; the copy must hedge that it cannot know what was
    // actually eaten ("if that's the full picture" / "if {pet} ate more than you logged").
    const { action } = coverageCopy(collapse(), 'Nyx');
    expect(action).not.toBeNull();
    expect(action!.toLowerCase()).toContain('full picture');
    expect(action!.toLowerCase()).toContain('more than you logged');
    expect(action!.toLowerCase()).toContain('vet');
  });

  it('diet_churn: names the new-food count, warm + non-judgmental, never causal/reassuring', () => {
    const { why, action } = coverageCopy(churn({ novelFoodCount: 3 }), 'Nyx');
    expect(why).toContain('Nyx');
    expect(why).toContain('3 new foods');
    expect(why.includes('!')).toBe(false);
    expect(CAUSAL_RE.test(why)).toBe(false);
    expect(REASSURANCE_RE.test(why)).toBe(false);
    expect(action).not.toBeNull();
    expect(action!.includes('!')).toBe(false);
    expect(CAUSAL_RE.test(action!)).toBe(false);
    expect(REASSURANCE_RE.test(action!)).toBe(false);
  });

  it('diet_churn: pluralizes a single new food correctly', () => {
    const { why } = coverageCopy(churn({ novelFoodCount: 1 }), 'Nyx');
    expect(why).toContain('1 new food ');
    expect(why).not.toContain('1 new foods');
  });

  it('diet_churn: the window in the copy is driven by windowDays, never hardcoded', () => {
    expect(coverageCopy(churn({ windowDays: 14 }), 'Nyx').why).toContain('the last 14 days');
    // If churnWindowDays is ever tuned, the copy must follow it (regression for the
    // hardcoded "two weeks" the code review caught).
    expect(coverageCopy(churn({ windowDays: 21 }), 'Nyx').why).toContain('the last 21 days');
  });

  it('never reads as an all-clear for the diet-structure diagnostics either (§9)', () => {
    for (const d of [collapse(), churn()]) {
      const { why, action } = coverageCopy(d, 'Pixel');
      for (const s of [why, action].filter((x): x is string => x !== null)) {
        expect(REASSURANCE_RE.test(s)).toBe(false);
        expect(DISMISSIVE_RE.test(s)).toBe(false);
        expect(s.includes('!')).toBe(false);
      }
    }
  });
});

describe('evidenceText — reflection (B-051)', () => {
  it('flat: names the count + pet, never causal, never an all-clear', () => {
    const s = evidenceText(reflection({ direction: 'flat', currentCount: 4, priorCount: 4 }), 'Nyx');
    expect(s).toContain('Nyx');
    expect(s).toContain('4 episodes');
    expect(s).toContain('vomiting');
    expect(s.includes('!')).toBe(false);
    expect(CAUSAL_RE.test(s)).toBe(false);
    expect(REASSURANCE_RE.test(s)).toBe(false);
  });
  it('improving: reads "down from N" but is still not a wellness verdict', () => {
    const s = evidenceText(reflection({ direction: 'improving', currentCount: 2, priorCount: 6 }), 'Nyx');
    expect(s).toContain('down from 6 episodes');
    expect(CAUSAL_RE.test(s)).toBe(false);
    expect(REASSURANCE_RE.test(s)).toBe(false);
  });
  // CUL-1216 (BRK-4): the counterexample — logging fell to 4 of 7 days, the engine withheld
  // the pair, and *Why* still said "down from 5". Live for every account.
  it('improving on incomparable logging density: never mints "down from", states this week only', () => {
    const s = evidenceText(
      reflection({
        direction: 'improving',
        currentCount: 1,
        priorCount: 5,
        density: { comparable: false, currentLoggingDays: 4, priorLoggingDays: 7 },
      }),
      'Nyx',
    );
    expect(s).not.toMatch(/down from|the week before|last week/);
    expect(s).toContain('1 episode of vomiting for Nyx this week.');
    expect(REASSURANCE_RE.test(s)).toBe(false);
  });
  it('improving on COMPARABLE density keeps "down from" (the gate withholds only what it must)', () => {
    const s = evidenceText(
      reflection({
        direction: 'improving',
        currentCount: 2,
        priorCount: 5,
        density: { comparable: true, currentLoggingDays: 7, priorLoggingDays: 7 },
      }),
      'Nyx',
    );
    expect(s).toContain('down from 5 episodes the week before');
  });
});

describe('sampleLine — symptom-worsening (④)', () => {
  it('shows the week-over-week EPISODE count for the more_episodes arm', () => {
    const s = sampleLine(worsening({ trigger: 'more_episodes', currentCount: 4, priorCount: 2 }));
    expect(s).toContain('4 episodes');
    expect(s).toContain('2 last week');
    expect(CAUSAL_RE.test(s)).toBe(false);
    expect(REASSURANCE_RE.test(s)).toBe(false);
  });
  it('shows the week-over-week DAY count for the more_days arm', () => {
    const s = sampleLine(worsening({ trigger: 'more_days', currentDays: 3, priorDays: 1 }));
    expect(s).toContain('3 days');
    expect(s).toContain('1 last week');
  });
});

describe('evidenceText — symptom-worsening (④)', () => {
  it('standard: names the rise, points to the vet, never causal, never reassures', () => {
    const s = evidenceText(worsening({ tier: 'standard', currentCount: 4, priorCount: 2 }), 'Nyx');
    expect(s).toContain('Nyx');
    expect(s).toContain('4 episodes');
    expect(s).toMatch(/word with your vet/i);
    expect(s.includes('!')).toBe(false);
    expect(CAUSAL_RE.test(s)).toBe(false);
    expect(REASSURANCE_RE.test(s)).toBe(false);
  });
  it('standard with prior 0 leads with the SCOPED New fact — no "after none", no unscoped novelty claim (B-727, adversarial ③)', () => {
    const s = evidenceText(worsening({ tier: 'standard', currentCount: 3, priorCount: 0 }), 'Nyx');
    expect(s).toMatch(/^New this week: 3 episodes of vomiting logged for Nyx — the first in over a week\./);
    expect(s).not.toMatch(/after none/i);
    expect(s).not.toMatch(/0 (episodes|last week)/i); // no zero-count pair either
    expect(s).toMatch(/not a diagnosis/i);
    expect(REASSURANCE_RE.test(s)).toBe(false);
  });
  it('firm with prior 0 leads with the scoped New fact too, keeping the firm-tier vet ask (B-727)', () => {
    const s = evidenceText(
      worsening({ tier: 'firm', currentCount: 5, priorCount: 0, currentDays: 4, trigger: 'more_episodes' }),
      'Nyx',
    );
    expect(s).toMatch(/^New this week: 5 episodes of vomiting logged for Nyx on 4 days — the first in over a week\./);
    expect(s).not.toMatch(/after none/i);
    expect(s).toMatch(/vet visit soon/i);
    expect(REASSURANCE_RE.test(s)).toBe(false);
  });
  it('a version-skewed more_days + prior-0 shape takes the New arm, never a zero-pair "up from 0 days" (adversarial ③a)', () => {
    // Unreachable from today's server (priorCount 0 ⇒ more_episodes), but the isNew
    // branch is ordered FIRST so a skewed cache can never print the retired zero pair
    // while the New chip also shows (S10: one carrier).
    const s = evidenceText(
      worsening({ tier: 'standard', currentCount: 2, priorCount: 0, currentDays: 2, trigger: 'more_days' }),
      'Nyx',
    );
    expect(s).toMatch(/^New this week:/);
    expect(s).not.toMatch(/up from 0/i);
  });
  it('firm: leads with day density and the firmest calm ask', () => {
    const s = evidenceText(
      worsening({ tier: 'firm', currentCount: 6, priorCount: 2, currentDays: 5 }),
      'Nyx',
    );
    expect(s).toMatch(/5 days/i);
    expect(s).toMatch(/vet visit soon/i);
    expect(CAUSAL_RE.test(s)).toBe(false);
    expect(REASSURANCE_RE.test(s)).toBe(false);
  });
  it('firm via more_days on a falling count compares on DAYS, never "up from N episodes"', () => {
    const s = evidenceText(
      worsening({ tier: 'firm', trigger: 'more_days', currentCount: 4, priorCount: 6, currentDays: 4, priorDays: 2 }),
      'Nyx',
    );
    expect(s).toMatch(/on 4 days this week/i);
    expect(s).toMatch(/up from 2 days the week before/i);
    expect(/up from 6/.test(s)).toBe(false); // the episode count fell — never imply a rise
    expect(s).toMatch(/vet visit soon/i);
    expect(CAUSAL_RE.test(s)).toBe(false);
    expect(REASSURANCE_RE.test(s)).toBe(false);
  });
  it('soft (more_days): talks in days, gentlest ask', () => {
    const s = evidenceText(
      worsening({ tier: 'soft', trigger: 'more_days', currentDays: 3, priorDays: 1 }),
      'Nyx',
    );
    expect(s).toMatch(/3 days/i);
    expect(s).toMatch(/keeping an eye on/i);
    expect(CAUSAL_RE.test(s)).toBe(false);
    expect(REASSURANCE_RE.test(s)).toBe(false);
  });
  it('every tier/arm is guardrail-clean (never reassures/dismissive/causal, no "!")', () => {
    for (const tier of ['firm', 'standard', 'soft'] as const) {
      for (const trigger of ['more_episodes', 'more_days'] as const) {
        for (const priorCount of [0, 2]) {
          const s = evidenceText(
            worsening({ tier, trigger, currentCount: 5, priorCount, currentDays: 5, priorDays: 2 }),
            'Nyx',
          );
          expect(REASSURANCE_RE.test(s)).toBe(false);
          expect(DISMISSIVE_RE.test(s)).toBe(false);
          expect(CAUSAL_RE.test(s)).toBe(false);
          expect(s.includes('!')).toBe(false);
        }
      }
    }
  });
  it('carries no confidence tag (safety weight is shown by the rail + lead, not a tag)', () => {
    expect(confidenceTag(worsening())).toBe(null);
  });
});

// The ⑤/⑥ owner surface must read as TIMING anamnesis — never a food/cause/mechanism.
// Includes "empty stomach" for ⑥ parity with the server-side phrasing guardrail (§4.5).
const MECHANISM_RE =
  /\b(regurgitat|reflux|esophag|eating speed|eats? too fast|wolf|gulp|bilious|empty.?stomach)\b/i;
const FOOD_RE = /\b(chicken|beef|turkey|lamb|duck|salmon|tuna|kibble|treats?|protein)\b/i;

describe('symptom-chronicity (⑦, B-182) — client copy', () => {
  it('sampleLine cites episodes over the honest active-weeks-over-lookback denominator', () => {
    const s = sampleLine(chronicity({ episodeCount: 20, activeWeeks: 6, windowDays: 56 }));
    expect(s).toContain('20 episodes');
    // Same denominator wording as the evidence + server template ("of the last N weeks").
    expect(s).toContain('across 6 of the last 8 weeks');
  });

  it('CUL-3200: every line says the weeks a reader counts, never the floor’s lower measure', () => {
    const f = chronicity({ episodeCount: 11, activeWeeks: 5, episodeWeeks: 8, windowDays: 56 });
    const howOften = (x: typeof f) => phoneScript(x, 'Nyx', false, null, null)?.find((r) => r.label === 'How often')?.value;
    expect(sampleLine(f)).toBe('11 episodes across 8 of the last 8 weeks');
    expect(evidenceText(f, 'Nyx')).toContain('across 8 of the last 8 weeks');
    expect(howOften(f)).toBe('11 episodes across 8 of 8 weeks');
    const floor = { ...f, countIsFloor: true as const };
    expect(evidenceText(floor, 'Nyx')).toContain('across at least 8 of the last 8 weeks');
    expect(howOften(floor)).toBe('at least 11 episodes across at least 8 of 8 weeks');
  });

  it('CUL-3200: a card cached before the field reads exactly as it did', () => {
    const f = chronicity({ episodeCount: 11, activeWeeks: 5, windowDays: 56 });
    expect(f.episodeWeeks).toBeUndefined();
    expect(sampleLine(f)).toBe('11 episodes across 5 of the last 8 weeks');
    expect(evidenceText(f, 'Nyx')).toContain('across 5 of the last 8 weeks');
    expect(phoneScript(f, 'Nyx', false, null, null)).toContainEqual({ label: 'How often', value: '11 episodes across 5 of 8 weeks' });
  });

  it('evidenceText names the onset month, duration, recurrence + ongoing recency, points to the vet (firm)', () => {
    const s = evidenceText(
      chronicity({
        tier: 'firm',
        episodeCount: 20,
        activeWeeks: 6,
        windowDays: 56,
        daysSinceLastEpisode: 0,
        firstOnsetIso: '2026-05-15T08:00:00.000Z',
      }),
      'Nyx',
    );
    expect(s).toContain('Nyx');
    expect(s).toMatch(/since May/i); // the onset anchor the main card sentence also carries
    expect(s).toContain('20 episodes');
    expect(s).toContain('6 of the last 8 weeks');
    expect(s).toMatch(/most recent today/i);
    expect(s).toMatch(/keeps recurring over weeks/i);
    expect(s).toMatch(/booking a vet visit/i);
    expect(s).toMatch(/not a diagnosis/i);
  });

  it('evidenceText uses the gentler ask for the standard tier', () => {
    const s = evidenceText(chronicity({ tier: 'standard', activeWeeks: 3, episodeCount: 6 }), 'Nyx');
    expect(s).toMatch(/word with your vet/i);
    expect(/booking a vet visit/i.test(s)).toBe(false);
  });

  it('recency reads "yesterday" and "N days ago", reinforcing ongoing (never "resolved")', () => {
    expect(evidenceText(chronicity({ daysSinceLastEpisode: 1 }), 'Nyx')).toMatch(/most recent yesterday/i);
    expect(evidenceText(chronicity({ daysSinceLastEpisode: 9 }), 'Nyx')).toMatch(/most recent 9 days ago/i);
  });

  it('carries no confidence tag (a deterministic safety count shows its own weight)', () => {
    expect(confidenceTag(chronicity())).toBeNull();
  });

  it('every tier/symptom/recency is guardrail-clean (never reassures/dismissive/causal/mechanism/food, no "!")', () => {
    for (const tier of ['firm', 'standard'] as const) {
      for (const symptomType of ['vomit', 'diarrhea', 'itch', 'scratch', 'skin_reaction'] as const) {
        for (const daysSinceLastEpisode of [0, 1, 7]) {
          const f = chronicity({ tier, symptomType, daysSinceLastEpisode, episodeCount: 8, activeWeeks: 4 });
          for (const s of [evidenceText(f, 'Nyx'), sampleLine(f)]) {
            expect(REASSURANCE_RE.test(s)).toBe(false);
            expect(DISMISSIVE_RE.test(s)).toBe(false);
            expect(CAUSAL_RE.test(s)).toBe(false);
            expect(MECHANISM_RE.test(s)).toBe(false);
            expect(FOOD_RE.test(s)).toBe(false);
            expect(s.includes('!')).toBe(false);
          }
        }
      }
    }
  });

  it('rides the SAFETY rail (priorityClass), leading the surface', () => {
    expect(chronicity().priorityClass).toBe('safety');
  });

  describe('§9 cough↔vomit adjacency (CUL-676, reworded CUL-778)', () => {
    // The PM read "Coughing and vomiting are easily confused" on device and could not tell
    // what it meant: it was the CONCLUSION of the clinical caveat with its premise deleted.
    // The expand now says why, in both directions, names the pet, and still never suggests
    // either count is merely inflated (the deflationary reading the adversarial pass rejected).
    it('evidenceText names the other sign as logged, carries the premise in both directions, and blames the signs, not the owner', () => {
      const s = evidenceText(chronicity({ symptomType: 'vomit', coughVomitAdjacent: true }), 'Nyx');
      expect(s).toMatch(/Coughing is logged too\./);
      expect(s).toMatch(/cough can look like retching/);
      expect(s).toMatch(/can end in vomiting/);
      expect(s).toMatch(/either count could run low as easily as high/);
      expect(s).toMatch(/raising both with your vet together/);
      expect(s).not.toMatch(/easily confused/);
      expect(s).not.toMatch(/same moments|overlap|blur/i);
      expect(s).not.toMatch(/hairball/i);
      // The read attributes the blur to the signs, never to the owner's record.
      expect(s).not.toMatch(/counts may (each )?be off|logged it wrong|your counts/i);
      // The cough-led card names vomiting as the other sign.
      const c = evidenceText(chronicity({ symptomType: 'cough', coughVomitAdjacent: true }), 'Nyx');
      expect(c).toMatch(/Vomiting is logged too\./);
      expect(c).not.toMatch(/Coughing is logged too/);
    });

    it('evidenceText keeps the adjacency BEFORE the disclaimer, so the expand closes on the same line the card does', () => {
      const s = evidenceText(chronicity({ symptomType: 'vomit', coughVomitAdjacent: true }), 'Nyx');
      const clause = s.indexOf('cough can look like retching');
      const disclaimer = s.indexOf('not a diagnosis');
      expect(clause).toBeGreaterThan(-1);
      expect(disclaimer).toBeGreaterThan(clause);
      expect(s.trim().endsWith('not a diagnosis.')).toBe(true);
    });

    it('evidenceText is byte-identical to the pre-CUL-778 shape when not marked (refactor safety)', () => {
      const s = evidenceText(chronicity({ symptomType: 'vomit', tier: 'firm', episodeCount: 20, activeWeeks: 6, windowDays: 56, daysSinceLastEpisode: 0 }), 'Nyx');
      expect(s).toBe(
        "Since May, we've logged 20 episodes of vomiting for Nyx across 6 of the last 8 weeks, the most recent today. " +
          'A symptom that keeps recurring over weeks is worth booking a vet visit — a read of your logs, not a diagnosis.',
      );
    });

    it('evidenceText carries nothing of it when the finding is not marked', () => {
      const s = evidenceText(chronicity({ symptomType: 'vomit' }), 'Nyx');
      expect(s).not.toMatch(/retching|cough/);
    });

    it('the adjacency arm is guardrail-clean (never causal/mechanism/food/reassuring, no "!")', () => {
      for (const symptomType of ['vomit', 'cough'] as const) {
        const s = evidenceText(chronicity({ symptomType, coughVomitAdjacent: true }), 'Nyx');
        expect(REASSURANCE_RE.test(s)).toBe(false);
        expect(DISMISSIVE_RE.test(s)).toBe(false);
        expect(CAUSAL_RE.test(s)).toBe(false);
        expect(MECHANISM_RE.test(s)).toBe(false);
        expect(FOOD_RE.test(s)).toBe(false);
        expect(s.includes('!')).toBe(false);
      }
    });

    it('phoneScript adds an "Also mention" row naming the other sign and the one reason episodes may be mis-filed', () => {
      const facts = phoneScript(chronicity({ symptomType: 'vomit', coughVomitAdjacent: true }), 'Nyx', false, null, null);
      const row = facts?.find((f) => f.label === 'Also mention');
      expect(row).toBeTruthy();
      expect(row?.value).toBe(
        'coughing as well — a cough can look like retching, so some episodes may be logged the other way round',
      );
      // Never the double-count reading: "blur"/"overlap" invites a vet to discount both numbers.
      expect(row?.value).not.toMatch(/easily confused|hairball|blur|overlap/i);
      // Last row: it is a rider on the script, after the sign's own facts.
      expect(facts?.[facts.length - 1]).toEqual(row);
      // And the cough-led card names vomiting.
      const c = phoneScript(chronicity({ symptomType: 'cough', coughVomitAdjacent: true }), 'Nyx', false, null, null);
      expect(c?.find((f) => f.label === 'Also mention')?.value).toMatch(/^vomiting as well/);
    });

    it('phoneScript carries no "Also mention" row when the finding is not marked', () => {
      const facts = phoneScript(chronicity({ symptomType: 'vomit' }), 'Nyx', false, null, null);
      expect(facts?.map((f) => f.label)).not.toContain('Also mention');
    });
  });
});

describe('postprandial timing (⑤, B-078) — client copy', () => {
  it('sampleLine cites rapid over the TIMED denominator, never the raw total', () => {
    const s = sampleLine(postprandial({ rapidCount: 4, eligibleCount: 12, rapidWindowMinutes: 30 }));
    expect(s).toContain('4 of 12 timed episodes');
    expect(s).toContain('within 30 min of eating');
  });

  it('carries no confidence tag (a deterministic count shows its sample size, §2)', () => {
    expect(confidenceTag(postprandial())).toBeNull();
  });

  it('evidenceText shows the actual median timing + the honest denominator, points to the vet', () => {
    const s = evidenceText(
      postprandial({ totalEpisodes: 14, eligibleCount: 12, rapidCount: 4, medianMinutesSinceFeeding: 18 }),
      'Nyx',
    );
    expect(s).toContain('14 episodes');
    expect(s).toContain('12 could be timed');
    expect(s).toContain('about 18 minutes');
    expect(s).toMatch(/vet/i);
  });

  it('owner copy names timing only — never a food, cause, or mechanism (§9.1/§9.2)', () => {
    const s = evidenceText(postprandial({ feedingFormsInEvidence: ['dry treat', 'chicken kibble'] }), 'Nyx');
    expect(MECHANISM_RE.test(s)).toBe(false);
    expect(FOOD_RE.test(s)).toBe(false);
    expect(CAUSAL_RE.test(s)).toBe(false);
    expect(s.includes('!')).toBe(false);
    // The sample line is equally clean.
    const sl = sampleLine(postprandial());
    expect(MECHANISM_RE.test(sl)).toBe(false);
    expect(FOOD_RE.test(sl)).toBe(false);
  });

  it('ranks as a cap-subject insight, never on the safety rail', () => {
    expect(postprandial().priorityClass).toBe('insight');
  });
});

describe('time-of-day clustering (⑥, B-079) — client copy', () => {
  it('sampleLine cites the cluster over the TIMED denominator + the local band', () => {
    const s = sampleLine(timeofday({ clusterCount: 5, eligibleCount: 8, clusterStartLocalHour: 4 }));
    expect(s).toContain('5 of 8 timed episodes');
    expect(s).toContain('between 4am and 8am');
  });

  it('sampleLine renders a wrap-around band naturally', () => {
    const s = sampleLine(timeofday({ clusterStartLocalHour: 23 }));
    expect(s).toContain('between 11pm and 3am');
  });

  it('carries no confidence tag (a deterministic count shows its sample size, §2)', () => {
    expect(confidenceTag(timeofday())).toBeNull();
  });

  it('evidenceText shows the honest denominator + the clock band, points to the vet', () => {
    const s = evidenceText(
      timeofday({ totalEpisodes: 10, eligibleCount: 8, clusterCount: 5, clusterStartLocalHour: 4 }),
      'Nyx',
    );
    expect(s).toContain('10 episodes');
    expect(s).toContain('8 had a clear enough time');
    expect(s).toContain('between 4am and 8am');
    expect(s).toMatch(/vet/i);
  });

  it('owner copy names a clock band only — never a cause or mechanism (§4.5)', () => {
    const s = evidenceText(timeofday(), 'Nyx');
    expect(MECHANISM_RE.test(s)).toBe(false);
    expect(CAUSAL_RE.test(s)).toBe(false);
    expect(REASSURANCE_RE.test(s)).toBe(false);
    expect(s.includes('!')).toBe(false);
    const sl = sampleLine(timeofday());
    expect(MECHANISM_RE.test(sl)).toBe(false);
    expect(CAUSAL_RE.test(sl)).toBe(false);
  });

  it('ranks as a cap-subject insight, never on the safety rail', () => {
    expect(timeofday().priorityClass).toBe('insight');
  });
});

// ── The A2 combined timing card (Signals v2 / B-755 / CUL-12) ──────────────────
describe('A2 timing card — isTimingStory guard', () => {
  it('is true for timing_story + empty_stomach_timing, false for the ⑤/⑥ lanes and others', () => {
    expect(isTimingStory(timingStory())).toBe(true);
    expect(isTimingStory(emptyStomach())).toBe(true);
    expect(isTimingStory(postprandial())).toBe(false);
    expect(isTimingStory(timeofday())).toBe(false);
    expect(isTimingStory(correlation())).toBe(false);
    expect(isTimingStory(reflection())).toBe(false);
    // Distinct from isTimingFinding: the A2 types are NOT the SR-1 ⑤/⑥ receipt path.
    expect(isTimingFinding(timingStory())).toBe(false);
    expect(isTimingFinding(emptyStomach())).toBe(false);
  });
});

describe('A2 timing card — the three-band face (S2, time-ordered)', () => {
  it('bandRows are time-ordered ≤rapid / in between / ≥long, every label anchored, each count printed', () => {
    const rows = timingStoryBandRows(timingStory({ bandCounts: { rapid: 7, mid: 6, long: 7 } }));
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({ label: 'Within 30 min of eating', count: 7, tone: 'concern' });
    // The middle band is anchored to its boundaries, never a bare "In between" to infer.
    expect(rows[1]).toMatchObject({ label: '30 min to 6h after eating', count: 6, tone: 'muted' });
    expect(rows[2]).toMatchObject({ label: '6h or more after eating', count: 7, tone: 'concern' });
  });

  it('the combined story tones BOTH phenotype ends concern; a lone empty-stomach card tones ONLY the long band', () => {
    // On timing_story ⑤ + L1 both fired → rapid + long are patterns.
    expect(timingStoryBandRows(timingStory()).map((r) => r.tone)).toEqual(['concern', 'muted', 'concern']);
    // On a lone empty_stomach card ⑤ did NOT fire → the rapid band is muted, only long is concern
    // (matching the meal lane's paled rapid dots + the lead — a rose rapid here would over-assert).
    expect(timingStoryBandRows(emptyStomach()).map((r) => r.tone)).toEqual(['muted', 'muted', 'concern']);
    // Every band prints a count — even a zero band renders as "0", never omitted (S2).
    expect(timingStoryBandRows(emptyStomach({ bandCounts: { rapid: 0, mid: 0, long: 7 } })).map((r) => r.count)).toEqual([0, 0, 7]);
  });

  it('the long-band label reflects the payload boundary (6h — §0 D10), not a hardcoded 4h', () => {
    expect(timingStoryBandRows(timingStory({ longGapHours: 6 }))[2].label).toBe('6h or more after eating');
  });

  it('the sample line is "N timed of M episodes · D days", honest denominator up front', () => {
    expect(timingStorySampleLine(timingStory({ eligibleCount: 20, totalEpisodes: 26, windowDays: 60 }))).toBe(
      '20 timed of 26 episodes · 60 days',
    );
    expect(timingStorySampleLine(emptyStomach({ eligibleCount: 12, totalEpisodes: 15, windowDays: 60 }))).toBe(
      '12 timed of 15 episodes · 60 days',
    );
  });

  it('carries a plain category badge, never a confidence tag', () => {
    expect(TIMING_STORY_BADGE).toBe('Timing pattern');
    expect(confidenceTag(timingStory())).toBeNull();
    expect(confidenceTag(emptyStomach())).toBeNull();
  });
});

describe('A2 timing card — the meal-relative dot lane (Shape A)', () => {
  it('plots one dot per timed-eligible episode, across the three bands', () => {
    const model = timingStoryMealLaneModel(timingStory({ bandCounts: { rapid: 7, mid: 6, long: 7 }, eligibleCount: 20 }));
    expect(model.dots).toHaveLength(20);
    expect(model.axis).toEqual(['ate', '30m', '2h', '6h+']);
  });

  it("highlights BOTH phenotype bands for the combined story (rapid + long dots are 'in')", () => {
    const model = timingStoryMealLaneModel(timingStory({ bandCounts: { rapid: 7, mid: 6, long: 7 }, eligibleCount: 20 }));
    expect(model.bands).toHaveLength(2); // rapid + long
    // rapid (7) + long (7) are the pattern; the middle (6) rides pale.
    expect(model.dots.filter((d) => d.inWindow)).toHaveLength(14);
    expect(model.dots.filter((d) => !d.inWindow)).toHaveLength(6);
  });

  it('a lone empty-stomach card highlights ONLY the long band (its rapid dots ride pale)', () => {
    const model = timingStoryMealLaneModel(emptyStomach({ bandCounts: { rapid: 2, mid: 3, long: 7 }, eligibleCount: 12 }));
    expect(model.bands).toHaveLength(1); // long only
    expect(model.dots.filter((d) => d.inWindow)).toHaveLength(7); // long
    expect(model.dots.filter((d) => !d.inWindow)).toHaveLength(5); // rapid + mid, pale
  });

  it('the long axis tick reflects the payload boundary', () => {
    expect(timingStoryMealLaneModel(emptyStomach({ longGapHours: 6 })).axis[3]).toBe('6h+');
  });
});

describe('A2 timing card — the early-morning clock lane', () => {
  it('is null when the finding carries no clock band (no valid timezone — never guessed)', () => {
    expect(timingStoryClockLaneModel(emptyStomach({ clockBand: undefined, clockCount: undefined }))).toBeNull();
    const noClock = timingStory({
      long: { count: 7, medianHoursSinceFeeding: 9, lastTwoEligible: false, feedingFormsInEvidence: [] },
    });
    expect(timingStoryClockLaneModel(noClock)).toBeNull();
  });

  it('plots the LONG episodes by clock, the concentration band highlighted', () => {
    const model = timingStoryClockLaneModel(emptyStomach({ longCount: 7, clockBand: { startLocalHour: 2, windowHours: 6 }, clockCount: 6 }));
    expect(model).not.toBeNull();
    expect(model!.dots).toHaveLength(7); // longCount
    expect(model!.dots.filter((d) => d.inWindow)).toHaveLength(6); // clockCount
    expect(model!.axis).toEqual(['12am', '6am', '12pm', '6pm']);
  });

  it('reads the clock evidence from `.long` on a timing_story (normalized accessor)', () => {
    const model = timingStoryClockLaneModel(timingStory());
    expect(model).not.toBeNull();
    expect(model!.dots).toHaveLength(7);
    expect(model!.dots.filter((d) => d.inWindow)).toHaveLength(6);
  });
});

describe('A2 timing card — the control side + L3 composition (S2, G4)', () => {
  it('discloses the un-timeable remainder, null when every episode was timeable', () => {
    expect(timingStoryControlDisclosure(timingStory({ totalEpisodes: 26, eligibleCount: 20 }))).toContain(
      "6 episodes weren't near any logged meal",
    );
    expect(timingStoryControlDisclosure(emptyStomach({ totalEpisodes: 12, eligibleCount: 12 }))).toBeNull();
    expect(timingStoryControlDisclosure(emptyStomach({ totalEpisodes: 13, eligibleCount: 12 }))).toContain(
      "1 episode wasn't near any logged meal",
    );
  });

  it('photo lines are present-only with their own "reads that answered" denominators — no field ⇒ empty', () => {
    expect(photoCompositionLines(timingStory({ photoComposition: undefined }))).toEqual([]);
    const lines = photoCompositionLines(
      timingStory({
        photoComposition: {
          retainedFood: { count: 4, denominator: 6 },
          hair: { count: 2, denominator: 8 },
          bile: { count: 3, denominator: 5 },
        },
      }),
    );
    expect(lines).toHaveLength(3);
    expect(lines[0]).toBe('Recognizable food 6h or more after eating: 4 of 6 photos we could read.');
    expect(lines[1]).toBe('Hair: 2 of 8 photos we could read.');
    expect(lines[2]).toBe('Bile: 3 of 5 photos we could read.');
  });

  it('a present-only payload can never render "0 of N" — hair never reassures (G4)', () => {
    const onlyHair = photoCompositionLines(timingStory({ photoComposition: { hair: { count: 1, denominator: 9 } } }));
    expect(onlyHair).toEqual(['Hair: 1 of 9 photos we could read.']);
    expect(onlyHair.join(' ')).not.toMatch(/\b0 of\b/);
  });

  it('DEFENDS the cache: a malformed count-0 (or count>denominator) field renders NOTHING, never "0 of N" (G4)', () => {
    // The server attaches a field only when count ≥ 1, but this reads a cache — a corrupt/stale/
    // regressed row must not become reassurance-on-absence. The guard drops it fail-quiet.
    expect(
      photoCompositionLines(timingStory({ photoComposition: { hair: { count: 0, denominator: 9 } } })),
    ).toEqual([]);
    // A nonsensical "3 of 2" is dropped too (denominator < count).
    expect(
      photoCompositionLines(timingStory({ photoComposition: { bile: { count: 3, denominator: 2 } } })),
    ).toEqual([]);
    // A mixed payload keeps only the valid field, drops the zero one — no "0 of N" leaks.
    const mixed = photoCompositionLines(
      timingStory({ photoComposition: { hair: { count: 0, denominator: 4 }, bile: { count: 2, denominator: 5 } } }),
    );
    expect(mixed).toEqual(['Bile: 2 of 5 photos we could read.']);
    expect(mixed.join(' ')).not.toMatch(/\b0 of\b/);
  });

  it('singularizes a one-photo denominator', () => {
    const lines = photoCompositionLines(timingStory({ photoComposition: { bile: { count: 1, denominator: 1 } } }));
    expect(lines[0]).toBe('Bile: 1 of 1 photo we could read.');
  });
});

describe('A2 timing card — the for-your-vet relay (descriptors, never labels)', () => {
  it('LEADS with the clock clustering (the fact the face has not shown), + photo attachment when present', () => {
    const line = timingStoryVetLine(
      emptyStomach({ longCount: 7, clockCount: 6, clockBand: { startLocalHour: 2, windowHours: 6 }, photoComposition: { hair: { count: 2, denominator: 5 } } }),
    );
    expect(line).toContain('The time of day is worth flagging to your vet');
    expect(line).toContain('6 of the 7 episodes 6h or more after eating fell between 2am and 8am');
    expect(line).toContain('Photos are attached to some of these.');
  });

  // CUL-1191: the band can sit at any hour, so the line never names a fixed daypart. A cat timed
  // from her last eaten meal clusters in the evening; the vet relay must repeat those hours only.
  it.each([
    [{ startLocalHour: 22, windowHours: 4 }, 'between 10pm and 2am'],
    [{ startLocalHour: 5, windowHours: 4 }, 'between 5am and 9am'],
    [{ startLocalHour: 18, windowHours: 4 }, 'between 6pm and 10pm'],
  ])('names a %o band by its own hours, never a daypart word', (clockBand, hours) => {
    const line = timingStoryVetLine(emptyStomach({ longCount: 7, clockCount: 5, clockBand, photoComposition: undefined }));
    expect(line).toBe(`The time of day is worth flagging to your vet — 5 of the 7 episodes 6h or more after eating fell ${hours}.`);
    expect(line).not.toMatch(/early|morning|evening|night|overnight|afternoon/i);
  });

  it('with no clock band, the relay ask is the content — no re-count, no photo tail without photos', () => {
    const line = timingStoryVetLine(emptyStomach({ longCount: 7, clockBand: undefined, clockCount: undefined, photoComposition: undefined }));
    expect(line).toBe('The timing here — how long after eating these come — is the useful detail to mention to your vet.');
    // It does NOT reprint the band count (pm-feature-review S10) and adds no photo tail.
    expect(line).not.toMatch(/\b7 episodes\b/);
    expect(line).not.toContain('Photos are attached');
  });
});

describe('A2 timing card — evidenceText + guardrails (timing only, never a mechanism)', () => {
  it('timing_story evidence carries both phenotypes over the ONE denominator, points to the vet', () => {
    const s = evidenceText(timingStory({ totalEpisodes: 26, eligibleCount: 20, rapid: { count: 7, medianMinutesSinceFeeding: 12, lastTwoEligible: true, feedingFormsInEvidence: [] }, long: { count: 7, medianHoursSinceFeeding: 9, lastTwoEligible: false, feedingFormsInEvidence: [] } }), 'Nyx');
    expect(s).toContain('26 episodes');
    expect(s).toContain('20 could be timed');
    expect(s).toContain('7 came within 30 minutes of eating');
    expect(s).toContain('7 came 6 or more hours after');
    expect(s).toMatch(/vet/i);
  });

  it('empty_stomach evidence shows the long-gap count + the median hours, points to the vet', () => {
    const s = evidenceText(emptyStomach({ totalEpisodes: 15, eligibleCount: 12, longCount: 7, medianHoursSinceFeeding: 9 }), 'Nyx');
    expect(s).toContain('15 episodes');
    expect(s).toContain('12 could be timed');
    expect(s).toContain('7 of those came 6 or more hours after eating');
    expect(s).toContain('about 9 hours');
    expect(s).toMatch(/vet/i);
  });

  it('EVERY composed A2 string names timing only — no syndrome/mechanism, food, cause, reassurance, or "!"', () => {
    // The whole surface's copy, swept against the same bars the server enforces (§2 L1:
    // 'empty stomach'/'bilious' are the vet's inference, never owner copy — MECHANISM_RE).
    const strings: string[] = [
      ...timingStoryBandRows(timingStory()).map((r) => r.label),
      timingStorySampleLine(timingStory()),
      timingStoryControlDisclosure(timingStory()) ?? '',
      timingStoryRefusalLine(emptyStomach({ longCount: 11, eligibleCount: 11, longAfterRefusalCount: 11 })) ?? '',
      timingStoryVetLine(timingStory({ photoComposition: { hair: { count: 1, denominator: 3 } } })),
      timingStoryVetLine(emptyStomach({ clockBand: undefined, clockCount: undefined })),
      evidenceText(timingStory(), 'Nyx'),
      evidenceText(emptyStomach(), 'Nyx'),
      ...photoCompositionLines(timingStory({ photoComposition: { retainedFood: { count: 2, denominator: 4 }, hair: { count: 1, denominator: 3 }, bile: { count: 1, denominator: 2 } } })),
      TIMING_STORY_BADGE,
    ];
    for (const s of strings) {
      expect(MECHANISM_RE.test(s)).toBe(false);
      expect(FOOD_RE.test(s)).toBe(false);
      expect(CAUSAL_RE.test(s)).toBe(false);
      expect(REASSURANCE_RE.test(s)).toBe(false);
      expect(s.includes('!')).toBe(false);
      expect(hasBannedSignalVocabulary(s)).toBe(false); // no glyphs, no percentages (S3/S5)
    }
  });
});

describe('A2 timing card — plumbing', () => {
  it('medContextOf reads the med line off both A2 types', () => {
    expect(medContextOf(timingStory({ medContext: { drugLabel: 'Metronidazole', doseCount: 4 } }))).toMatchObject({
      drugLabel: 'Metronidazole',
      doseCount: 4,
    });
    expect(medContextOf(emptyStomach({ medContext: { drugLabel: 'Cerenia', doseCount: 2 } }))).toMatchObject({
      drugLabel: 'Cerenia',
    });
    expect(medContextOf(timingStory())).toBeUndefined();
  });

  it('the A2 types rank as cap-subject insights, never on the safety rail', () => {
    expect(timingStory().priorityClass).toBe('insight');
    expect(emptyStomach().priorityClass).toBe('insight');
  });
});

// ── Cross-pet safety banner (multi-pet §4, mock A3) ───────────────────────────
// This is a clinical escalation surface — the selection/ranking is adversarial-
// review-mandatory (§4). These assertions encode the contract the reviewer attacks.

// Banner-specific alarm vocabulary (mirror of BANNER_ALARM_RE in signalCopy.ts).
const ALARM_RE =
  /\b(emergency|urgent(?:ly)?|immediately|right away|danger(?:ous)?|critical|severe|asap|rush|alarm(?:ing)?)\b/i;

type AnyFinding = Parameters<typeof cached>[0];
const candidate = (id: string, findings: AnyFinding[]) => ({
  pet: { id, name: id },
  findings: findings.map((f, i) => cached(f, i)),
});

// Engines v3 PR-14d's burden card (CUL-1410): the run arm, the count arm, and both.
const burden = (over: Partial<SymptomBurdenFinding> = {}): SymptomBurdenFinding => ({
  type: 'symptom_burden',
  priorityClass: 'safety',
  symptomType: 'vomit',
  count: 4,
  days: 3,
  runDays: 3,
  daysSinceRunEnd: 0,
  countArm: true,
  persistenceArm: false,
  tier: 'soon',
  windowDays: 7,
  ...over,
});

// Every banner copy variant, for the guardrail sweep. EVERY type the banner can carry and
// every symptom key its templates name: for a variant missing here, the runtime screen is
// the only guard, and a hit silences the whole banner (adversarial-reviewer, release QA:
// "urgent" injected into the burden template left every suite green).
const ALL_BANNER_FINDINGS: BannerSafetyFinding[] = [
  incidentRedFlag({ flags: ['blood'], flaggedIncidentCount: 1 }),
  incidentRedFlag({ flags: ['foreign_material'], flaggedIncidentCount: 1 }),
  incidentRedFlag({ flags: ['blood', 'foreign_material'], flaggedIncidentCount: 2 }),
  intakeDecline({ trigger: 'refused_normal_food', refusedFoodLabel: 'salmon pâté' }),
  intakeDecline({ trigger: 'refused_normal_food', refusedFoodLabel: null }),
  intakeDecline({ trigger: 'consecutive_low', daysBelowBaseline: 1 }),
  intakeDecline({ trigger: 'consecutive_low', daysBelowBaseline: 4 }),
  burden({ countArm: true, persistenceArm: false, count: 4 }),
  burden({ countArm: false, persistenceArm: true, runDays: 3, tier: 'today' }),
  burden({ countArm: true, persistenceArm: true, count: 6, runDays: 4, tier: 'today' }),
  ...(['vomit', 'diarrhea', 'itch', 'scratch', 'skin_reaction', 'cough', 'sneeze'] as const).flatMap(
    (symptomType) => [
      worsening({ trigger: 'more_episodes', symptomType }),
      worsening({ trigger: 'more_days', symptomType }),
    ],
  ),
  ...(['vomit', 'diarrhea', 'itch', 'scratch', 'skin_reaction', 'cough', 'sneeze'] as const).flatMap(
    (symptomType) => [
      chronicity({ tier: 'firm', symptomType }),
      chronicity({ tier: 'standard', symptomType }),
    ],
  ),
];

it('the sweep covers every type the banner can carry (a new one must join it)', () => {
  // A Record over the union: a type added to BannerSafetyFinding without a key here is a
  // compile error, and one with a key but no variant above reds this test.
  const carried: Record<BannerSafetyFinding['type'], true> = {
    incident_red_flag: true,
    intake_decline: true,
    symptom_burden: true,
    symptom_chronicity: true,
    symptom_worsening: true,
  };
  const swept = new Set(ALL_BANNER_FINDINGS.map((f) => f.type));
  expect([...swept].sort()).toEqual(Object.keys(carried).sort());
});

describe('selectCrossPetSafetyFinding', () => {
  // CUL-2604: inside a lane the louder ask takes the banner; a pet's place in the list never does.
  describe('a louder ask inside one lane leads (CUL-2604)', () => {
    const soft = intakeDecline({ daysBelowBaseline: 1 });
    const callToday = intakeDecline({ daysBelowBaseline: 1, allRefused: true });
    const floor = intakeDecline({ trigger: 'sustained_refusal' });
    it('a call-today intake card on a later pet takes the banner from a soft intake card', () => {
      expect(selectCrossPetSafetyFinding([candidate('soft', [soft]), candidate('call', [callToday])])?.pet.id).toBe('call');
      expect(selectCrossPetSafetyFinding([candidate('call', [callToday]), candidate('soft', [soft])])?.pet.id).toBe('call');
    });
    it('sustained refusal does too', () => {
      const refusal = intakeDecline({ trigger: 'refused_normal_food', refusedFoodLabel: 'Kibble' });
      expect(selectCrossPetSafetyFinding([candidate('soft', [refusal]), candidate('floor', [floor])])?.pet.id).toBe('floor');
    });
    it('within a pet, the call-today card is the one the banner names', () => {
      const refusal = intakeDecline({ trigger: 'refused_normal_food', refusedFoodLabel: 'Kibble' });
      expect(selectCrossPetSafetyFinding([candidate('A', [refusal, callToday])])?.finding).toBe(callToday);
    });
    it('a dog\'s all-refused card asks no louder, so list order still breaks the tie', () => {
      const dogCall = intakeDecline({ species: 'dog', daysBelowBaseline: 2, allRefused: true });
      expect(selectCrossPetSafetyFinding([candidate('soft', [soft]), candidate('dog', [dogCall])])?.pet.id).toBe('soft');
    });
    it('a burden "today" takes the banner from a burden "soon"', () => {
      const soon = burden();
      const today = burden({ persistenceArm: true, tier: 'today' });
      expect(selectCrossPetSafetyFinding([candidate('soon', [soon]), candidate('today', [today])])?.pet.id).toBe('today');
    });
    // CUL-3491 (PM ruling A): a call today now crosses lanes; two asks as urgent keep the lane order.
    it('across lanes a call today leads a soft intake card, a red flag leads both, and otherwise the lane decides', () => {
      const today = burden({ persistenceArm: true, tier: 'today' });
      expect(selectCrossPetSafetyFinding([candidate('intake', [soft]), candidate('burden', [today])])?.pet.id).toBe('burden');
      expect(selectCrossPetSafetyFinding([candidate('burden', [today]), candidate('intake', [callToday])])?.pet.id).toBe('intake');
      expect(selectCrossPetSafetyFinding([candidate('soon', [burden()]), candidate('intake', [soft])])?.pet.id).toBe('intake');
      expect(selectCrossPetSafetyFinding([candidate('call', [callToday]), candidate('flag', [incidentRedFlag()])])?.pet.id).toBe('flag');
      const firm = worsening({ tier: 'firm' });
      expect(selectCrossPetSafetyFinding([candidate('w', [firm]), candidate('c', [chronicity({ tier: 'standard' })])])?.pet.id).toBe('c');
    });
  });

  it('returns null with no candidates', () => {
    expect(selectCrossPetSafetyFinding([])).toBeNull();
  });

  it('returns null when no candidate has a safety finding — non-safety classes never cross over (§4)', () => {
    // The whole point: reflections, correlations and descriptive timing lanes must
    // NOT raise a cross-pet banner, even when they are a pet's only findings.
    const onlyInsights = candidate('A', [
      correlation(),
      reflection(),
      postprandial(),
      timeofday(),
    ]);
    expect(selectCrossPetSafetyFinding([onlyInsights])).toBeNull();
  });

  it('selects a single intake_decline candidate', () => {
    const sel = selectCrossPetSafetyFinding([candidate('A', [intakeDecline()])]);
    expect(sel?.pet.id).toBe('A');
    expect(sel?.finding.type).toBe('intake_decline');
  });

  it('selects a single symptom_worsening candidate', () => {
    const sel = selectCrossPetSafetyFinding([candidate('A', [worsening()])]);
    expect(sel?.finding.type).toBe('symptom_worsening');
  });

  it('selects a single symptom_chronicity candidate — the lane can now cross over (B-191)', () => {
    // The whole point of B-191: a secondary pet whose ONLY safety finding is a
    // weeks-long unresolved course must raise the banner, not stay silent.
    const sel = selectCrossPetSafetyFinding([candidate('A', [chronicity()])]);
    expect(sel?.finding.type).toBe('symptom_chronicity');
  });

  it('selects a single incident_red_flag candidate — a photographed red flag can cross over (B-340)', () => {
    // A secondary pet whose only flag is a photographed blood / foreign-body red flag must be able
    // to raise the banner (same rationale as B-191), not stay silent on a detail screen.
    const sel = selectCrossPetSafetyFinding([candidate('A', [incidentRedFlag()])]);
    expect(sel?.finding.type).toBe('incident_red_flag');
  });

  it('B-364: a secondary pet\'s STOOL red flag also raises the banner, with a guardrail-clean sentence', () => {
    // Stool inherits the cross-pet allow-list (same InsightType); the banner rest ("has a logged
    // photo showing possible blood — worth a look") is family-agnostic, so it reads cleanly for stool.
    const stoolFlag = incidentRedFlag({ incidentType: 'stool', flags: ['blood'] });
    const sel = selectCrossPetSafetyFinding([candidate('A', [stoolFlag])]);
    expect(sel?.finding.type).toBe('incident_red_flag');
    const { text } = bannerCopy(sel!.finding, sel!.pet.name);
    expect(text).toContain('possible blood');
    expect(text.includes('!')).toBe(false);
    expect(REASSURANCE_RE.test(text)).toBe(false);
    expect(CAUSAL_RE.test(text)).toBe(false);
  });

  it('incident_red_flag leads every other safety lane, within a pet and across pets (SAFETY_TYPE_ORDER)', () => {
    // Mirrors the engine: incident_red_flag (0) > intake_decline (1) > chronicity (2) > worsening (3).
    const within = candidate('A', [worsening(), intakeDecline(), chronicity(), incidentRedFlag()]);
    expect(selectCrossPetSafetyFinding([within])?.finding.type).toBe('incident_red_flag');
    // Across pets, order-independent: the red-flag pet wins over an intake_decline pet either way.
    const flagPet = candidate('flag', [incidentRedFlag()]);
    const declinePet = candidate('decline', [intakeDecline()]);
    expect(selectCrossPetSafetyFinding([declinePet, flagPet])?.pet.id).toBe('flag');
    expect(selectCrossPetSafetyFinding([flagPet, declinePet])?.pet.id).toBe('flag');
  });

  it('within one pet with BOTH safety findings, picks intake_decline over worsening (§4 ranking)', () => {
    // worsening passed FIRST (rank 0) — class priority must still pick intake_decline,
    // never the lower-priority finding just because it leads the pet's own stack.
    const both = candidate('A', [worsening(), intakeDecline()]);
    expect(selectCrossPetSafetyFinding([both])?.finding.type).toBe('intake_decline');
  });

  it('within one pet, chronicity outranks worsening but yields to intake_decline (SAFETY_TYPE_ORDER)', () => {
    // The banner priority mirrors the engine's per-pet SAFETY_TYPE_ORDER exactly:
    // intake_decline (0) > symptom_chronicity (1) > symptom_worsening (2).
    const chronicVsWorsen = candidate('A', [worsening(), chronicity()]);
    expect(selectCrossPetSafetyFinding([chronicVsWorsen])?.finding.type).toBe('symptom_chronicity');
    const declineVsChronic = candidate('B', [chronicity(), intakeDecline()]);
    expect(selectCrossPetSafetyFinding([declineVsChronic])?.finding.type).toBe('intake_decline');
  });

  it('I5 (PR-30s, adversarial D2): a refused-then-vomited card yields to a burden card and leads chronicity', () => {
    const i5 = intakeDecline({
      trigger: 'refused_then_vomited',
      daysBelowBaseline: 0,
      ratedMealsConsidered: 0,
      refusedThenVomited: { episodeCount: 2, dayCount: 2, firstIso: '2026-09-06T18:20:00.000Z', firstLocalDay: '2026-09-06', windowMinutes: 30 },
    });
    const i5Pet = candidate('i5', [i5]);
    const burdenPet = candidate('burden', [burden()]);
    expect(selectCrossPetSafetyFinding([i5Pet, burdenPet])?.pet.id).toBe('burden');
    expect(selectCrossPetSafetyFinding([burdenPet, i5Pet])?.pet.id).toBe('burden');
    expect(selectCrossPetSafetyFinding([candidate('A', [burden(), i5])])?.finding.type).toBe('symptom_burden');
    expect(selectCrossPetSafetyFinding([candidate('B', [chronicity(), i5])])?.finding.type).toBe('intake_decline');
    // ②'s own cards keep their place above burden.
    expect(selectCrossPetSafetyFinding([candidate('C', [burden(), intakeDecline()])])?.finding.type).toBe('intake_decline');
  });

  it('across two pets, intake_decline outranks worsening regardless of list order (§4)', () => {
    const declinePet = candidate('decline', [intakeDecline()]);
    const worsenPet = candidate('worsen', [worsening()]);
    expect(selectCrossPetSafetyFinding([worsenPet, declinePet])?.pet.id).toBe('decline');
    expect(selectCrossPetSafetyFinding([declinePet, worsenPet])?.pet.id).toBe('decline');
  });

  it('across pets, chronicity beats worsening but loses to intake_decline, order-independent (B-191)', () => {
    const chronicPet = candidate('chronic', [chronicity()]);
    const worsenPet = candidate('worsen', [worsening()]);
    const declinePet = candidate('decline', [intakeDecline()]);
    // chronicity > worsening
    expect(selectCrossPetSafetyFinding([worsenPet, chronicPet])?.pet.id).toBe('chronic');
    expect(selectCrossPetSafetyFinding([chronicPet, worsenPet])?.pet.id).toBe('chronic');
    // intake_decline > chronicity
    expect(selectCrossPetSafetyFinding([chronicPet, declinePet])?.pet.id).toBe('decline');
    expect(selectCrossPetSafetyFinding([declinePet, chronicPet])?.pet.id).toBe('decline');
  });

  it('never stacks — returns exactly one finding even when several pets qualify', () => {
    const sel = selectCrossPetSafetyFinding([
      candidate('A', [worsening()]),
      candidate('B', [intakeDecline()]),
      candidate('C', [worsening()]),
    ]);
    // The return type is a single SelectedBanner, not an array — one banner, by type.
    expect(sel?.pet.id).toBe('B');
  });

  it('breaks same-class ties by candidate order (oldest-first), deterministically', () => {
    const a = candidate('A', [intakeDecline({ daysBelowBaseline: 2 })]);
    const b = candidate('B', [intakeDecline({ daysBelowBaseline: 9 })]);
    expect(selectCrossPetSafetyFinding([a, b])?.pet.id).toBe('A');
    expect(selectCrossPetSafetyFinding([b, a])?.pet.id).toBe('B');
  });

  it('selects the safety finding when it is mixed with non-safety findings', () => {
    const mixed = candidate('A', [correlation(), intakeDecline(), reflection()]);
    expect(selectCrossPetSafetyFinding([mixed])?.finding.type).toBe('intake_decline');
  });

  it('a pet with only non-safety findings is skipped, but another with a safety finding still wins', () => {
    const noisy = candidate('noisy', [correlation(), reflection(), timeofday()]);
    const real = candidate('real', [worsening()]);
    expect(selectCrossPetSafetyFinding([noisy, real])?.pet.id).toBe('real');
  });
});

describe('bannerCopy', () => {
  it('intake_decline / refused — names the food and starts with the pet name', () => {
    const c = bannerCopy(
      intakeDecline({ trigger: 'refused_normal_food', refusedFoodLabel: 'tuna pâté' }),
      'Juniper',
    );
    expect(c.text.startsWith('Juniper')).toBe(true);
    expect(c.text).toContain('tuna pâté');
    expect(c.text).toMatch(/worth a look/);
  });

  it('intake_decline / refused with no label — reads naturally, no doubled clause (code-review fix)', () => {
    const c = bannerCopy(
      intakeDecline({ trigger: 'refused_normal_food', refusedFoodLabel: null }),
      'Juniper',
    );
    expect(c.text).toBe('Juniper turned down a meal they usually finish — worth a look.');
    // The trailing ", which they usually finish" clause is dropped in the no-label
    // case so "usually finish" never appears twice.
    expect(c.text).not.toContain('finish, which');
    expect(c.text.match(/usually finish/g)?.length).toBe(1);
  });

  it('intake_decline / refused with a very long label — truncates so a real banner is never silently suppressed', () => {
    const longLabel =
      'Super Premium Grain-Free Wild-Caught Pacific Salmon & Sweet Potato Recipe Pâté (Limited Ingredient)';
    const c = bannerCopy(
      intakeDecline({ trigger: 'refused_normal_food', refusedFoodLabel: longLabel }),
      'Juniper',
    );
    expect(c.text).toContain('…'); // label was truncated
    // The whole point: the finding is real, so the banner must still pass the
    // length-capped guardrail (it must NOT fail-safe to silence on a long label).
    expect(validateBannerPhrasing(c.text)).toBe(true);
  });

  it('intake_decline / consecutive_low — says "today" for one day, "for N days" otherwise', () => {
    expect(bannerCopy(intakeDecline({ daysBelowBaseline: 1 }), 'Pixel').text).toContain('today');
    expect(bannerCopy(intakeDecline({ daysBelowBaseline: 3 }), 'Pixel').text).toContain('for 3 days');
  });

  it('symptom_worsening — names the symptom and the axis that rose (days vs episodes)', () => {
    const days = bannerCopy(worsening({ trigger: 'more_days', symptomType: 'vomit' }), 'Pixel').text;
    expect(days).toContain('vomiting on more days this week than last');
    const eps = bannerCopy(worsening({ trigger: 'more_episodes', symptomType: 'itch' }), 'Pixel').text;
    expect(eps).toContain('more itching this week than last');
  });

  it('symptom_chronicity — names the symptom + onset month, reads as a recurring course (B-191)', () => {
    // Anchored to the onset MONTH (matching the pet's own chronicity Signal copy),
    // so the teaser reads as duration, not a week-over-week delta.
    const c = bannerCopy(
      chronicity({ symptomType: 'vomit', firstOnsetIso: '2026-05-15T08:00:00.000Z' }),
      'Pixel',
    );
    expect(c.text).toBe('Pixel has had recurring vomiting since May — worth a look.');
    expect(c.text.startsWith('Pixel')).toBe(true);
  });

  it('symptom_chronicity — a bad onset ISO degrades to "then", never crashes or leaks a raw date', () => {
    const c = bannerCopy(chronicity({ firstOnsetIso: 'not-a-date' }), 'Pixel');
    expect(c.text).toContain('since then');
    expect(validateBannerPhrasing(c.text)).toBe(true);
  });

  it('incident_red_flag — names what the photo showed, starts with the pet name, singular/plural', () => {
    const one = bannerCopy(incidentRedFlag({ flags: ['blood'], flaggedIncidentCount: 1 }), 'Pixel');
    expect(one.text).toBe('Pixel has a logged photo showing possible blood — call your vet today.'); // D4
    const many = bannerCopy(
      incidentRedFlag({ flags: ['blood', 'foreign_material'], flaggedIncidentCount: 2 }),
      'Pixel',
    );
    expect(many.text).toBe(
      'Pixel has logged photos showing possible blood and possible foreign material — call your vet today.',
    );
    expect(validateBannerPhrasing(one.text)).toBe(true);
    expect(validateBannerPhrasing(many.text)).toBe(true);
  });

  it('text === petName + rest for every variant (the bold-name render invariant)', () => {
    for (const f of ALL_BANNER_FINDINGS) {
      const c = bannerCopy(f, 'Pixel');
      expect(c.text).toBe(`Pixel${c.rest}`);
      expect(c.text.startsWith('Pixel')).toBe(true);
    }
  });

  it('every variant is guardrail-clean: never reassures, never "picky", never causal, never alarms, never shouts (§4)', () => {
    // The adversarial-as-test: the banner can ONLY escalate attention. If any
    // variant ever drifts into reassurance / cause / alarm, this fails loudly.
    for (const f of ALL_BANNER_FINDINGS) {
      const { text } = bannerCopy(f, 'Pixel');
      expect(text.includes('!')).toBe(false);
      expect(REASSURANCE_RE.test(text)).toBe(false);
      expect(DISMISSIVE_RE.test(text)).toBe(false);
      expect(CAUSAL_RE.test(text)).toBe(false);
      expect(ALARM_RE.test(text)).toBe(false);
      // And it passes the runtime guardrail screen the hook applies.
      expect(validateBannerPhrasing(text)).toBe(true);
      expect(validateBannerPhrasing(bannerCopy(f, 'Pixel').screened)).toBe(true);
    }
  });

  // The screen reads the APP's words, never the owner's. Real product names and pet names the
  // screens' everyday vocabulary catches: screened inside the rendered sentence, each one
  // silenced a REAL safety banner, because the hook fails safe to silence.
  const OWNER_FOODS = [
    "Hill's Science Diet Healthy Weight", // reassurance: "healthy"
    'a/d Urgent Care', // alarm: "urgent" (the recovery food of a very sick pet)
    'Oxbow Critical Care', // alarm: "critical"
    'Fussy Cat Chicken', // dismissive: "fussy"
    'Allergy Relief Chews', // causal: "allergy"
    'Yum! Chicken', // the no-"!" rule
  ];
  const OWNER_PET_NAMES = ['Trigger', 'Danger', 'Ok', 'Bam!'];

  it("the screen's input is the template: a food's name never silences a refused-food banner", () => {
    for (const label of OWNER_FOODS) {
      const c = bannerCopy(intakeDecline({ trigger: 'refused_normal_food', refusedFoodLabel: label }), 'Juniper');
      expect(c.text).toContain(label); // rendered as the owner typed it
      // Non-vacuity: the full sentence DOES trip the screen — this is the silence that shipped.
      expect(validateBannerPhrasing(c.text)).toBe(false);
      expect(c.screened).not.toContain(label);
      expect(validateBannerPhrasing(c.screened)).toBe(true);
    }
  });

  it("the screen's input is the template: a pet's name never silences any of its banners", () => {
    for (const name of OWNER_PET_NAMES) {
      for (const f of ALL_BANNER_FINDINGS) {
        const c = bannerCopy(f, name);
        expect(c.text.startsWith(name)).toBe(true);
        expect(validateBannerPhrasing(c.text)).toBe(false);
        expect(c.screened.startsWith(name)).toBe(false);
        expect(validateBannerPhrasing(c.screened)).toBe(true);
      }
    }
  });

  it('the stand-in keeps the template branch: a blank label screens the no-label sentence', () => {
    const blank = bannerCopy(intakeDecline({ trigger: 'refused_normal_food', refusedFoodLabel: '  ' }), 'Juniper');
    expect(blank.text).toBe('Juniper turned down a meal they usually finish — worth a look.');
    expect(blank.screened).toBe('Pixel turned down a meal they usually finish — worth a look.');
    const named = bannerCopy(intakeDecline({ trigger: 'refused_normal_food', refusedFoodLabel: 'tuna pâté' }), 'Juniper');
    expect(named.screened).toBe('Pixel turned down the food, which they usually finish — worth a look.');
  });
});

describe('bannerUnreadCopy (PM ruling A, CUL-3537)', () => {
  it('says the loss, in the ruled words, and passes the screen whatever the pet is called', () => {
    expect(bannerUnreadCopy('Mochi').text).toBe("Couldn't read everything in Mochi's Signal");
    for (const name of ['Mochi', 'Trigger', 'Lucky Fine']) {
      const c = bannerUnreadCopy(name);
      expect(c.text).toBe(`${c.lead}${name}${c.rest}`);
      expect(c.screened).not.toContain(name);
      expect(validateBannerPhrasing(c.screened)).toBe(true);
    }
  });
});

describe('validateBannerPhrasing', () => {
  it('accepts a clean, calm banner sentence', () => {
    expect(validateBannerPhrasing('Juniper has eaten less than usual for 3 days — worth a look.')).toBe(true);
  });

  it('rejects an exclamation mark (no manufactured alarm)', () => {
    expect(validateBannerPhrasing('Juniper has eaten less than usual — worth a look!')).toBe(false);
  });

  it('rejects reassurance on this safety surface (absence ≠ wellness)', () => {
    expect(validateBannerPhrasing('Juniper is probably fine — worth a look.')).toBe(false);
    expect(validateBannerPhrasing('Juniper is doing well this week.')).toBe(false);
  });

  it('rejects "picky"/"fussy" framing of an intake decline', () => {
    expect(validateBannerPhrasing('Juniper is just being picky lately.')).toBe(false);
  });

  it('rejects a causal claim', () => {
    expect(validateBannerPhrasing("Juniper's vomiting is caused by the new food.")).toBe(false);
    expect(validateBannerPhrasing('Juniper threw up because of dinner.')).toBe(false);
  });

  it('rejects alarm/urgency vocabulary (§4: never alarm)', () => {
    expect(validateBannerPhrasing('Juniper — emergency, see a vet immediately.')).toBe(false);
    expect(validateBannerPhrasing('Juniper needs urgent care right away.')).toBe(false);
  });

  it('rejects too-short and too-long strings', () => {
    expect(validateBannerPhrasing('hi')).toBe(false);
    expect(validateBannerPhrasing('a'.repeat(201))).toBe(false);
  });

  // CUL-1271 — the strategy page's own caption passed this screen at ffacb4e.
  it('rejects delegation / containment and treatment attribution (CUL-1271)', () => {
    expect(validateBannerPhrasing("Juniper's vomiting is in the vet's hands now, with 4 episodes since.")).toBe(false);
    expect(validateBannerPhrasing("Juniper's vomiting is under control since the Sep 16 visit.")).toBe(false);
    expect(validateBannerPhrasing("The prednisone seems to be helping Juniper's cough.")).toBe(false);
    expect(validateBannerPhrasing("Juniper's cough has settled since the prednisone started.")).toBe(false);
    // The honest form of the same fact still passes.
    expect(validateBannerPhrasing('Juniper has vomited 4 times since the Sep 16 visit — worth a look.')).toBe(true);
  });
});

// ══════════════════════════════════════════════════════════════════════════════
// Receipts (SR-1, B-721) — the pure evidence models.
// ══════════════════════════════════════════════════════════════════════════════
// The geometry and copy behind the Signal design-uplift strips. These are derived
// from the finding's EXISTING counts (no payload change), so the invariants under
// test are: one dot per timeable episode split correctly by the window; the A→C
// degradation at the legibility cap; both compare counts printed; the un-timeable
// remainder always disclosed; and the safety phone-script held to the same guardrail
// screen the rest of the safety copy is (never reassures / dismisses / blames / shouts).

describe('isTimingFinding', () => {
  it('is true for the two timing types only', () => {
    expect(isTimingFinding(postprandial())).toBe(true);
    expect(isTimingFinding(timeofday())).toBe(true);
    expect(isTimingFinding(correlation())).toBe(false);
    expect(isTimingFinding(worsening())).toBe(false);
    expect(isTimingFinding(reflection())).toBe(false);
    expect(isTimingFinding(intakeDecline())).toBe(false);
  });
});

describe('postprandial real-time distribution (Option A) — geometry + gate', () => {
  // Expanded-early scale: the first 30 min → 0–60% of the lane; 30–120 min → 60–100%.
  describe('postprandialPos', () => {
    it('anchors ate=0, the 30-min edge at 60%, and 2h at the lane end', () => {
      expect(postprandialPos(0)).toBeCloseTo(0, 6);
      expect(postprandialPos(30)).toBeCloseTo(0.6, 6);
      expect(postprandialPos(120)).toBeCloseTo(1, 6);
    });
    it('gives the first half-hour more room than a linear scale would', () => {
      // 15 min is ⅛ of the nominal 2h window but sits at 30% of the lane.
      expect(postprandialPos(15)).toBeCloseTo(0.3, 6);
      expect(postprandialPos(15)).toBeGreaterThan(15 / 120);
    });
    it('is monotonic and clamps beyond 2h / below 0 to the lane ends', () => {
      expect(postprandialPos(60)).toBeGreaterThan(postprandialPos(30));
      expect(postprandialPos(200)).toBe(postprandialPos(120));
      expect(postprandialPos(-5)).toBe(0);
    });
  });

  describe('postprandialDistributionModel', () => {
    // 8 and 9 min collide on x (Δ < 1.5 min); 3 within the window, 2 outside; median 9.
    const finding = postprandial({
      rapidCount: 3,
      eligibleCount: 5,
      rapidWindowMinutes: 30,
      medianMinutesSinceFeeding: 9,
      eligibleMinutes: [44, 9, 8, 108, 22], // unsorted on purpose
    });

    it('plots one dot per eligible minute, in ascending time order', () => {
      const m = postprandialDistributionModel(finding);
      expect(m.dots).toHaveLength(5);
      const xs = m.dots.map((d) => d.pos);
      expect(xs).toEqual([...xs].sort((a, b) => a - b));
    });
    it('positions each dot at its true minute on the expanded scale', () => {
      const m = postprandialDistributionModel(finding);
      // sorted minutes: 8, 9, 22, 44, 108
      expect(m.dots[0].pos).toBeCloseTo(postprandialPos(8), 6);
      expect(m.dots[4].pos).toBeCloseTo(postprandialPos(108), 6);
    });
    it('splits in/out of the rapid window by the real minute, matching rapidCount', () => {
      const m = postprandialDistributionModel(finding);
      expect(m.dots.filter((d) => d.inWindow)).toHaveLength(3); // 8, 9, 22 ≤ 30
      expect(m.dots.filter((d) => !d.inWindow)).toHaveLength(2); // 44, 108
    });
    it('the band edge tracks the rapid window (30 min → 60%)', () => {
      expect(postprandialDistributionModel(finding).bandEnd).toBeCloseTo(0.6, 6);
    });
    it('places the median tick at the real median minute', () => {
      expect(postprandialDistributionModel(finding).medianPos).toBeCloseTo(postprandialPos(9), 6);
    });
    it('jitters near-ties off the centre line, deterministically', () => {
      const m = postprandialDistributionModel(finding);
      expect(m.dots[0].jitterRow).toBe(0); // 8 min, first placed
      expect(m.dots[1].jitterRow).not.toBe(0); // 9 min collides → bumped off centre
      // Same input → identical rows (no RNG).
      const again = postprandialDistributionModel(finding);
      expect(again.dots.map((d) => d.jitterRow)).toEqual(m.dots.map((d) => d.jitterRow));
    });
    it('keeps every dot within the lane; a far outlier clamps to the end', () => {
      const m = postprandialDistributionModel(
        postprandial({ eligibleMinutes: [1, 300], eligibleCount: 2, rapidCount: 1 }),
      );
      for (const d of m.dots) {
        expect(d.pos).toBeGreaterThanOrEqual(0);
        expect(d.pos).toBeLessThanOrEqual(1);
      }
      expect(m.dots[1].pos).toBe(1); // 300 min clamps to 2h
    });
    it('renders honest axis ticks with 30m on the window edge', () => {
      const m = postprandialDistributionModel(finding);
      expect(m.axis.map((t) => t.label)).toEqual(['ate', '15m', '30m', '1h', '2h']);
      const at30 = m.axis.find((t) => t.label === '30m');
      expect(at30?.pos).toBeCloseTo(m.bandEnd, 6);
    });

    it('holds the model invariants across a swept corpus (§10)', () => {
      // A hand-built corpus (house convention, not a fuzzer) covering empties, boundaries,
      // ties, clamps and the non-finite guard. Invariants: one dot per FINITE minute, ascending
      // order, every pos ∈ [0,1], and the in/out split matches minutes ≤ the window.
      const corpus: number[][] = [
        [], [0], [30], [120], [0, 30, 120],
        [5, 5, 5, 5], [29, 30, 31], [8, 9, 10, 11, 12],
        [4, 6, 7, 9, 11, 18, 28, 44, 79, 108],
        [200, -5, 60, 15], [10, NaN, 20, Infinity],
      ];
      for (const mins of corpus) {
        const m = postprandialDistributionModel(
          postprandial({ eligibleMinutes: mins, rapidWindowMinutes: 30 }),
        );
        const finite = mins.filter((x) => Number.isFinite(x));
        expect(m.dots).toHaveLength(finite.length); // non-finite entries dropped
        const xs = m.dots.map((d) => d.pos);
        expect(xs).toEqual([...xs].sort((a, b) => a - b)); // ascending
        for (const d of m.dots) {
          expect(d.pos).toBeGreaterThanOrEqual(0);
          expect(d.pos).toBeLessThanOrEqual(1);
        }
        const expectedIn = finite.filter((x) => Math.max(0, Math.min(x, 120)) <= 30).length;
        expect(m.dots.filter((d) => d.inWindow)).toHaveLength(expectedIn);
      }
    });
  });

  describe('gate + fallback predicates', () => {
    it('hasRealTimings is true only when eligibleMinutes is present and non-empty', () => {
      expect(hasRealTimings(postprandial())).toBe(false); // no field → fallback
      expect(hasRealTimings(postprandial({ eligibleMinutes: [] }))).toBe(false);
      expect(hasRealTimings(postprandial({ eligibleMinutes: [5] }))).toBe(true);
    });
    it('timingUnreliable is false without real timings (the fallback owns that case)', () => {
      expect(timingUnreliable(postprandial())).toBe(false);
      expect(timingUnreliable(postprandial({ timingReliable: false }))).toBe(false); // no minutes yet
    });
    it('with real timings, only an explicit timingReliable===true clears the gate', () => {
      expect(timingUnreliable(postprandial({ eligibleMinutes: [5, 40], timingReliable: true }))).toBe(false);
      expect(timingUnreliable(postprandial({ eligibleMinutes: [5, 40], timingReliable: false }))).toBe(true);
      // Fail-safe: real timings but reliability unknown → gated (never default into the cluster).
      expect(timingUnreliable(postprandial({ eligibleMinutes: [5, 40] }))).toBe(true);
    });
  });

  it('fallback: a finding without real timings still renders the shipped even-spread model', () => {
    // dotLaneModel is unchanged for the absent-payload case (byte-identical to today).
    const m = dotLaneModel(postprandial({ rapidCount: 4, eligibleCount: 9 }));
    expect(m.dots).toHaveLength(9);
    expect(m.dots.filter((d) => d.inWindow)).toHaveLength(4);
  });
});

describe('dotLaneModel — Shape A geometry', () => {
  it('postprandial: one dot per timeable episode, split in/out of the window', () => {
    const m = dotLaneModel(postprandial({ rapidCount: 4, eligibleCount: 12 }));
    // 12 timeable episodes → 12 dots; 4 within the window, 8 outside (never the raw total).
    expect(m.dots).toHaveLength(12);
    expect(m.dots.filter((d) => d.inWindow)).toHaveLength(4);
    expect(m.dots.filter((d) => !d.inWindow)).toHaveLength(8);
  });

  it('postprandial: the window is a single band anchored at the start of the lane', () => {
    const m = dotLaneModel(postprandial({ rapidWindowMinutes: 30 }));
    expect(m.bands).toHaveLength(1);
    expect(m.bands[0].start).toBe(0);
    expect(m.bands[0].end).toBeGreaterThan(0);
    expect(m.bands[0].end).toBeLessThanOrEqual(0.5);
    expect(m.axis).toEqual(['ate', '30m', '2h+']);
  });

  it('postprandial: in-window dots fall inside the band, out dots outside it', () => {
    const m = dotLaneModel(postprandial({ rapidCount: 3, eligibleCount: 9 }));
    const bandEnd = m.bands[0].end;
    for (const d of m.dots) {
      if (d.inWindow) expect(d.pos).toBeLessThanOrEqual(bandEnd + 1e-9);
      else expect(d.pos).toBeGreaterThanOrEqual(bandEnd - 1e-9);
    }
    // Dots are returned left-to-right so the render order is stable.
    const positions = m.dots.map((d) => d.pos);
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
    // Every position is a real lane fraction.
    for (const p of positions) {
      expect(p).toBeGreaterThanOrEqual(0);
      expect(p).toBeLessThanOrEqual(1);
    }
  });

  it('timeofday: a non-wrapping band is one segment; dots split by the clock band', () => {
    const m = dotLaneModel(timeofday({ clusterStartLocalHour: 4, clusterWindowHours: 4, clusterCount: 5, eligibleCount: 8 }));
    expect(m.bands).toHaveLength(1);
    expect(m.bands[0].start).toBeCloseTo(4 / 24, 6);
    expect(m.bands[0].end).toBeCloseTo(8 / 24, 6);
    expect(m.dots).toHaveLength(8);
    expect(m.dots.filter((d) => d.inWindow)).toHaveLength(5);
    expect(m.axis).toEqual(['12am', '12pm', '12am']);
  });

  it('timeofday: a band that crosses midnight is drawn as two segments (no lost band)', () => {
    // 11pm + 4h → 3am wraps the lane edge.
    const m = dotLaneModel(timeofday({ clusterStartLocalHour: 23, clusterWindowHours: 4, clusterCount: 4, eligibleCount: 6 }));
    expect(m.bands).toHaveLength(2);
    expect(m.bands.some((b) => b.end === 1)).toBe(true); // the pre-midnight segment reaches the edge
    expect(m.bands.some((b) => b.start === 0)).toBe(true); // the post-midnight segment starts at the edge
    // In-window dots land inside one of the two segments.
    const inBand = (p: number) => m.bands.some((b) => p >= b.start - 1e-9 && p <= b.end + 1e-9);
    for (const d of m.dots.filter((x) => x.inWindow)) expect(inBand(d.pos)).toBe(true);
    expect(m.dots.filter((d) => d.inWindow)).toHaveLength(4);
  });

  it('clamps a malformed cache (rapidCount > eligibleCount) rather than drawing negative dots', () => {
    const m = dotLaneModel(postprandial({ rapidCount: 20, eligibleCount: 5 }));
    expect(m.dots).toHaveLength(5);
    expect(m.dots.filter((d) => d.inWindow)).toHaveLength(5); // capped at eligible, never 20
    expect(m.dots.filter((d) => !d.inWindow)).toHaveLength(0);
  });
});

describe('timingReceiptDegrades — the A→C legibility cap (§4 / cap±1)', () => {
  it('renders the dot lane at exactly the cap', () => {
    expect(timingReceiptDegrades(postprandial({ eligibleCount: DOT_LANE_MAX }))).toBe(false);
    expect(timingReceiptDegrades(timeofday({ eligibleCount: DOT_LANE_MAX }))).toBe(false);
  });
  it('degrades to the compare one past the cap', () => {
    expect(timingReceiptDegrades(postprandial({ eligibleCount: DOT_LANE_MAX + 1 }))).toBe(true);
    expect(timingReceiptDegrades(timeofday({ eligibleCount: DOT_LANE_MAX + 1 }))).toBe(true);
  });
});

describe('timingCompareRows — Shape C, both counts printed', () => {
  it('postprandial: pattern side (rose/concern) vs the rest (muted), counts printed', () => {
    const [inRow, outRow] = timingCompareRows(postprandial({ rapidCount: 4, eligibleCount: 12, rapidWindowMinutes: 30 }));
    expect(inRow).toEqual({ label: 'Within 30 min of eating', count: 4, tone: 'concern' });
    expect(outRow).toEqual({ label: 'Timed, but later', count: 8, tone: 'muted' });
  });

  it('timeofday: the clock range labels the pattern side; other times are the control', () => {
    const [inRow, outRow] = timingCompareRows(timeofday({ clusterStartLocalHour: 4, clusterWindowHours: 4, clusterCount: 5, eligibleCount: 8 }));
    expect(inRow).toEqual({ label: '4am–8am', count: 5, tone: 'concern' });
    expect(outRow).toEqual({ label: 'Other times of day', count: 3, tone: 'muted' });
  });

  it('never emits a negative control count from a malformed cache', () => {
    const [, outRow] = timingCompareRows(postprandial({ rapidCount: 20, eligibleCount: 5 }));
    expect(outRow.count).toBe(0);
  });
});

describe('timingControlDisclosure — the honest un-timeable remainder', () => {
  it('names the episodes that were not near any logged meal', () => {
    expect(timingControlDisclosure(postprandial({ eligibleCount: 12, totalEpisodes: 14 }))).toBe(
      "2 episodes weren't near any logged meal",
    );
  });
  it('singularises (subject-verb agreement at one)', () => {
    expect(timingControlDisclosure(postprandial({ eligibleCount: 12, totalEpisodes: 13 }))).toBe(
      "1 episode wasn't near any logged meal",
    );
  });
  it('names the episodes with no clear time for time-of-day', () => {
    expect(timingControlDisclosure(timeofday({ eligibleCount: 8, totalEpisodes: 11 }))).toBe(
      "3 episodes didn't have a clear enough time to place",
    );
  });
  it('is null when every episode was timeable (nothing to disclose)', () => {
    expect(timingControlDisclosure(postprandial({ eligibleCount: 12, totalEpisodes: 12 }))).toBeNull();
    expect(timingControlDisclosure(timeofday({ eligibleCount: 8, totalEpisodes: 8 }))).toBeNull();
  });
});

describe('a11y labels are full sentences (§11)', () => {
  it('dot lane reads its split as a sentence', () => {
    expect(dotLaneA11yLabel(postprandial({ rapidCount: 4, eligibleCount: 12, rapidWindowMinutes: 30 }))).toBe(
      '4 of 12 timed episodes fell within 30 minutes of eating.',
    );
    expect(dotLaneA11yLabel(timeofday({ clusterStartLocalHour: 4, clusterWindowHours: 4, clusterCount: 5, eligibleCount: 8 }))).toBe(
      '5 of 8 timed episodes fell between 4am and 8am.',
    );
  });
  it('stacked compare reads its labelled counts in order', () => {
    const rows = timingCompareRows(postprandial({ rapidCount: 4, eligibleCount: 12, rapidWindowMinutes: 30 }));
    expect(stackedCompareA11yLabel(rows)).toBe('Within 30 min of eating, 4; Timed, but later, 8.');
  });
});

describe('phoneScript — the safety phone-call facts (§4/§9)', () => {
  it('is null for every non-safety type (the script is safety-only)', () => {
    expect(phoneScript(correlation(), 'Nyx', false, null, null)).toBeNull();
    expect(phoneScript(reflection(), 'Nyx', false, null, null)).toBeNull();
    expect(phoneScript(postprandial(), 'Nyx', false, null, null)).toBeNull();
    expect(phoneScript(timeofday(), 'Nyx', false, null, null)).toBeNull();
  });

  it('worsening: symptom + this-week/last-week counts + window, NO recency (payload has none)', () => {
    const facts = phoneScript(worsening({ symptomType: 'vomit', currentCount: 5, priorCount: 2, currentDays: 3, windowDays: 14 }), 'Nyx', false, null, null);
    expect(facts).toEqual([
      { label: 'Sign', value: 'vomiting' },
      { label: 'This week', value: '5 episodes on 3 days' },
      { label: 'Week before', value: '2 episodes' },
      { label: 'Watched over', value: 'the last 14 days' },
    ]);
    // recency renders only where the payload carries it — worsening never does.
    expect(facts?.some((f) => f.label === 'Most recent')).toBe(false);
  });

  it('worsening (more_days arm): talks in days, never miscounts on the episode axis', () => {
    const facts = phoneScript(worsening({ trigger: 'more_days', currentDays: 4, priorDays: 2, symptomType: 'itch' }), 'Nyx', false, null, null);
    expect(facts).toContainEqual({ label: 'This week', value: '4 days with itching' });
    expect(facts).toContainEqual({ label: 'Week before', value: '2 days' });
  });

  it('chronicity: carries the recency line (payload has daysSinceLastEpisode)', () => {
    const facts = phoneScript(chronicity({ daysSinceLastEpisode: 1, episodeCount: 20, activeWeeks: 6, windowDays: 56, firstOnsetIso: '2026-05-15T08:00:00.000Z' }), 'Nyx', false, null, null);
    // "First logged", not "Ongoing since" (CUL-687): this row sat directly above
    // "Most recent — N days ago", so the read-aloud script asserted a continuing state and
    // then dated its last observation weeks back. Cough's widened recency floor made that
    // pairing reachable; span/onset and recency are each stated once now.
    expect(facts).toContainEqual({ label: 'First logged', value: 'May' });
    expect(facts?.map((f) => f.label)).not.toContain('Ongoing since');
    expect(facts).toContainEqual({ label: 'How often', value: '20 episodes across 6 of 8 weeks' });
    expect(facts).toContainEqual({ label: 'Most recent', value: 'yesterday' });
  });

  it('incident_red_flag: carries what a photo showed + a most-recent date', () => {
    const facts = phoneScript(incidentRedFlag({ flags: ['blood'], incidentType: 'vomit', flaggedIncidentCount: 2, mostRecentFlaggedIso: new Date(2026, 6, 16, 8, 0).toISOString() }), 'Nyx', false, null, null);
    expect(facts).toContainEqual({ label: 'What a photo showed', value: "possible blood in Nyx's vomiting" });
    expect(facts).toContainEqual({ label: 'From', value: '2 logged photos' });
    expect(facts).toContainEqual({ label: 'Most recent', value: 'July 16' });
  });

  it('intake_decline (refusal): names the refused food, capping a long free-text label', () => {
    const longLabel = 'Some Very Long Brand Name Premium Grain-Free Ocean Whitefish Recipe';
    const facts = phoneScript(intakeDecline({ trigger: 'refused_normal_food', refusedFoodLabel: longLabel, ratedMealsConsidered: 9 }), 'Nyx', false, null, null);
    expect(facts?.[0]).toEqual({ label: 'Concern', value: 'refused a food normally eaten' });
    const food = facts?.find((f) => f.label === 'Food');
    expect(food).toBeTruthy();
    expect((food?.value.length ?? 0)).toBeLessThanOrEqual(40);
  });

  it('intake_decline (consecutive low): span + comparison, no invented recency', () => {
    const facts = phoneScript(intakeDecline({ trigger: 'consecutive_low', daysBelowBaseline: 3, ratedMealsConsidered: 9 }), 'Nyx', false, null, null);
    expect(facts).toEqual([
      { label: 'Concern', value: 'eating less than usual' },
      { label: 'How long', value: '3 days below the usual' },
      { label: 'Compared with', value: '9 recent meals' },
    ]);
  });

  it('every safety phone-script string passes the guardrail screen (never reassures/dismisses/blames)', () => {
    const safety: BannerSafetyFinding[] = [
      worsening(),
      worsening({ trigger: 'more_days' }),
      chronicity(),
      incidentRedFlag(),
      incidentRedFlag({ flags: ['blood', 'foreign_material'], incidentType: 'stool' }),
      intakeDecline({ trigger: 'consecutive_low' }),
      intakeDecline({ trigger: 'refused_normal_food', refusedFoodLabel: 'Chicken & Rice' }),
    ];
    for (const f of safety) {
      const facts = phoneScript(f, 'Nyx', false, null, null);
      expect(facts).not.toBeNull();
      const blob = facts!.map((x) => `${x.label} ${x.value}`).join(' ');
      expect(blob).not.toMatch(REASSURANCE_RE);
      expect(blob).not.toMatch(DISMISSIVE_RE);
      expect(blob).not.toMatch(CAUSAL_RE);
      expect(blob).not.toContain('!');
    }
  });
});

// ── The trial card copy (L2 — the wedge; CUL-13, §4.2) ──────────────────────────────────────────────
const trialResponse = (over: Partial<TrialResponseFinding> = {}): TrialResponseFinding => ({
  type: 'trial_response',
  priorityClass: 'insight',
  trialDayNumber: 20,
  targetDurationDays: 56,
  trialLoggedDays: 18,
  baselineLoggedDays: 40,
  baselineWindowDays: 49,
  pooledTrialCount: 4,
  pooledBaselineCount: 20,
  rapid: { trial: 4, baseline: 8 },
  mid: { trial: 0, baseline: 3 },
  long: { trial: 0, baseline: 7 },
  rapidWindowMinutes: 30,
  longGapHours: 6,
  treatShare: { trial: 0.1, baseline: 0.8 },
  mealsPerDay: { trial: 4, baseline: 2 },
  comparisonDirection: 'fewer_during_trial',
  densityComparable: true,
  trialWindowDays: 20,
  ...over,
});

describe('trial card — type guards (CUL-13)', () => {
  it('isTrialResponse narrows only the trial finding', () => {
    expect(isTrialResponse(trialResponse())).toBe(true);
    expect(isTrialResponse(correlation())).toBe(false);
  });
});

describe('trialResponseCompareRows (CUL-13 / B-766 — the two-sided count rows)', () => {
  it('is THREE bands, time-ordered (rapid / mid / long), mechanism-free, two-sided, present-tone by trial count', () => {
    const rows = trialResponseCompareRows(trialResponse());
    // B-766: three bands that partition the timed episodes, same labels as the A2 timing card.
    expect(rows.map((r) => r.label)).toEqual([
      'Within 30 min of eating',
      '30 min to 6h after eating',
      '6h or more after eating',
    ]);
    // No mechanism word ("empty stomach"/"bilious") on any band.
    for (const r of rows) expect(r.label.toLowerCase()).not.toContain('empty stomach');
    // Two-sided: count = trial, baseline carried for the "· was M" render.
    expect(rows[0]).toMatchObject({ count: 4, baseline: 8, tone: 'concern' }); // rapid present → symptom hue
    expect(rows[1]).toMatchObject({ count: 0, baseline: 3, tone: 'muted' }); // the in-between band always muted
    expect(rows[2]).toMatchObject({ count: 0, baseline: 7, tone: 'muted' }); // long zero-during-trial → muted
  });

  it('a phenotype still present during the trial wears the concern hue; the mid band always rides muted', () => {
    const rows = trialResponseCompareRows(
      trialResponse({ rapid: { trial: 2, baseline: 2 }, mid: { trial: 1, baseline: 1 }, long: { trial: 3, baseline: 1 } }),
    );
    expect(rows[0].tone).toBe('concern'); // rapid present
    expect(rows[1].tone).toBe('muted'); // the in-between band is never a highlighted phenotype
    expect(rows[2].tone).toBe('concern'); // long present
  });

  it('B-766: an OLD cache (no `mid`) renders the pre-B-766 two-row form — never a crash', () => {
    const rows = trialResponseCompareRows(trialResponse({ mid: undefined }));
    expect(rows.map((r) => r.label)).toEqual(['Within 30 min of eating', '6h or more after eating']);
  });
});

describe('CUL-1195 — the long band says when its vomits followed a refused bowl (provisional wording)', () => {
  it('the timing card: the subset beside the long count, on either shape', () => {
    expect(timingStoryRefusalLine(emptyStomach({ longCount: 11, eligibleCount: 11, longAfterRefusalCount: 11 }))).toBe(
      "11 of the 11 episodes 6h or more after eating followed a refused meal. That's worth mentioning to your vet.",
    );
    const story = timingStory();
    expect(timingStoryRefusalLine(timingStory({ long: { ...story.long, afterRefusalCount: 1 } }))).toBe(
      `1 of the ${story.long.count} episodes 6h or more after eating followed a refused meal. That's worth mentioning to your vet.`,
    );
  });
  it('the timing card: nothing at zero, on an old cache, or on a non-number — never "none followed"', () => {
    expect(timingStoryRefusalLine(emptyStomach({ longAfterRefusalCount: 0 }))).toBeNull();
    expect(timingStoryRefusalLine(emptyStomach())).toBeNull();
    expect(timingStoryRefusalLine(emptyStomach({ longAfterRefusalCount: Number.NaN }))).toBeNull();
  });
  it('the timing card: a malformed count never exceeds the long count', () => {
    expect(timingStoryRefusalLine(emptyStomach({ longCount: 4, longAfterRefusalCount: 9 }))).toMatch(/^4 of the 4 episodes/);
  });
  it('the trial card: each window that has one, a subset of the long row', () => {
    expect(
      trialResponseRefusalLine(trialResponse({ long: { trial: 3, baseline: 7 }, longAfterRefusal: { trial: 3, baseline: 2 } })),
    ).toBe("Of those 6 hours or more after eating, these followed a refused meal: 3 in the trial · 2 before it. That's worth mentioning to your vet.");
    expect(
      trialResponseRefusalLine(trialResponse({ long: { trial: 3, baseline: 7 }, longAfterRefusal: { trial: 3, baseline: 0 } })),
    ).toBe("Of those 6 hours or more after eating, these followed a refused meal: 3 in the trial. That's worth mentioning to your vet.");
  });
  it('the trial card: a window with none is never printed as a zero (a fall would read as the trial fixing it)', () => {
    const line = trialResponseRefusalLine(trialResponse({ long: { trial: 2, baseline: 7 }, longAfterRefusal: { trial: 0, baseline: 2 } }));
    expect(line).toBe("Of those 6 hours or more after eating, these followed a refused meal: 2 before it. That's worth mentioning to your vet.");
    expect(line).not.toMatch(/\b0\b/);
  });
  it('the trial card: nothing when neither window has one, or on an old cache; clamped per window', () => {
    expect(trialResponseRefusalLine(trialResponse({ longAfterRefusal: { trial: 0, baseline: 0 } }))).toBeNull();
    expect(trialResponseRefusalLine(trialResponse())).toBeNull();
    // long.trial is 0 in the fixture, so a malformed trial count clamps to zero and only the baseline speaks.
    expect(trialResponseRefusalLine(trialResponse({ longAfterRefusal: { trial: 5, baseline: 2 } }))).toBe(
      "Of those 6 hours or more after eating, these followed a refused meal: 2 before it. That's worth mentioning to your vet.",
    );
  });
});

describe('trialResponseTimedReconciliationLine (B-766 — the face foots with the pooled lead)', () => {
  it('discloses the un-timeable remainder so bands + remainder = the pooled lead', () => {
    // base: pooled 4/20; timed = 4/(8+3+7=18); so 0 un-timeable in the trial, 2 before.
    expect(trialResponseTimedReconciliationLine(trialResponse())).toBe(
      'Timed to a meal: 4 of 4 in the trial · 18 of 20 before.',
    );
  });

  it('is null when every episode was timeable in both windows (nothing to reconcile)', () => {
    // pooled 4/18 exactly equals the timed sum (4 and 8+3+7) → the three bands already sum to the lead.
    expect(
      trialResponseTimedReconciliationLine(trialResponse({ pooledBaselineCount: 18 })),
    ).toBeNull();
  });

  it('is null for an OLD cache (no `mid`) — the pre-B-766 face makes no partition claim', () => {
    expect(trialResponseTimedReconciliationLine(trialResponse({ mid: undefined }))).toBeNull();
  });
});

describe('trialResponseDayBadge / trialResponseSampleLine (CUL-13 — the meta row)', () => {
  it('reads "Day N of M" with a target, "Day N" without', () => {
    expect(trialResponseDayBadge(trialResponse())).toBe('Day 20 of 56');
    expect(trialResponseDayBadge(trialResponse({ targetDurationDays: null }))).toBe('Day 20');
  });
  it('the sample line discloses the logged-days denominator in one glance', () => {
    expect(trialResponseSampleLine(trialResponse())).toBe('counted from days you logged');
  });
});

describe('trialResponseDensityLine (CUL-13 — the C5 denominator disclosure)', () => {
  it('names both logged-day denominators, pluralised, with the baseline weeks', () => {
    expect(trialResponseDensityLine(trialResponse())).toBe(
      'Counted from the days you logged — 18 days during the trial, 40 in the 7 weeks before.',
    );
    expect(trialResponseDensityLine(trialResponse({ trialLoggedDays: 1 }))).toContain('1 day during the trial');
  });
  it('adds the uneven-logging caveat only when densityComparable is false (a more card)', () => {
    expect(trialResponseDensityLine(trialResponse())).not.toContain('rough comparison');
    expect(trialResponseDensityLine(trialResponse({ densityComparable: false }))).toContain(
      'read the counts as a rough comparison',
    );
    // Absent on an old cache (undefined) ⇒ treated as comparable (no caveat).
    expect(trialResponseDensityLine(trialResponse({ densityComparable: undefined }))).not.toContain('rough comparison');
  });
});

describe('trialResponseDietStructureLine (CUL-13 — diet structure in words, no "%")', () => {
  it('renders treat-share in coarse words + meals/day as a rate, never a percentage', () => {
    const line = trialResponseDietStructureLine(trialResponse());
    expect(line).toBe('Treats went from most of the feedings to a few. Meals a day went from about 2 to about 4.');
    expect(line).not.toContain('%');
  });
  it('renders only the clauses that meaningfully changed', () => {
    // Treats unchanged bucket, meals changed → only the meals clause.
    const onlyMeals = trialResponseDietStructureLine(
      trialResponse({ treatShare: { trial: 0.8, baseline: 0.82 }, mealsPerDay: { trial: 4, baseline: 2 } }),
    );
    expect(onlyMeals).toBe('Meals a day went from about 2 to about 4.');
    // Nothing changed → null (no noisy "stayed the same").
    expect(
      trialResponseDietStructureLine(trialResponse({ treatShare: { trial: 0.8, baseline: 0.82 }, mealsPerDay: { trial: 2, baseline: 2 } })),
    ).toBeNull();
  });
  it('renders null when a window carries no classifiable structure', () => {
    expect(
      trialResponseDietStructureLine(trialResponse({ treatShare: { trial: null, baseline: null }, mealsPerDay: { trial: null, baseline: null } })),
    ).toBeNull();
  });
});

describe('trial card copy — guardrails (CUL-13)', () => {
  const TRIAL_VERDICT_RE = /\b(working|helping|improv|resolv|cleared|cured|fixed|better|worse|ruled out|clean)\b/i;
  it('the RTM/confound block is verbatim, count-neutral, and carries no verdict', () => {
    expect(TRIAL_RTM_CONFOUND).toContain('Three things changed at once when the trial started');
    expect(TRIAL_RTM_CONFOUND).not.toMatch(TRIAL_VERDICT_RE);
    expect(TRIAL_RTM_CONFOUND).not.toContain('!');
  });
  it('no trial-card string carries a verdict, a "%", or an exclamation', () => {
    const strings = [
      ...trialResponseCompareRows(trialResponse()).map((r) => r.label),
      trialResponseTimedReconciliationLine(trialResponse()) ?? '',
      trialResponseRefusalLine(trialResponse({ long: { trial: 3, baseline: 7 }, longAfterRefusal: { trial: 3, baseline: 0 } })) ?? '',
      trialResponseDayBadge(trialResponse()),
      trialResponseSampleLine(trialResponse()),
      trialResponseDensityLine(trialResponse()),
      trialResponseDensityLine(trialResponse({ densityComparable: false })),
      trialResponseDietStructureLine(trialResponse()) ?? '',
      TRIAL_RTM_CONFOUND,
      evidenceText(trialResponse(), 'Nyx'),
      sampleLine(trialResponse()),
    ];
    for (const s of strings) {
      expect(s).not.toMatch(TRIAL_VERDICT_RE);
      expect(s).not.toContain('%');
      expect(s).not.toContain('!');
    }
  });
  it('sampleLine + evidenceText stay total over the union for trial_response', () => {
    expect(sampleLine(trialResponse())).toBe('counted from days you logged');
    expect(evidenceText(trialResponse(), 'Nyx')).toContain('never a verdict on the trial');
  });
});

// ── v1.1-b (CUL-787): the counted 4-week compare INSIDE the standing safety card ──
// Adversarial focus: the compare is expand + phone-script only (the face label and the
// sentence carry nothing — §3.5); both halves always print (S2); the why-it-stands clause
// renders on a FALLING pair only; every string clears the guardrail screens and the fold
// spec's vetoed vocabulary; an old cache (no `compare`) renders the pre-v1.1-b card.
describe('symptom-chronicity — the counted 4-week compare (v1.1-b, CUL-787)', () => {
  const nyx = { halfDays: 28, recentCount: 2, priorCount: 12, recentLoggingDays: 27, priorLoggingDays: 28, comparable: true } as const;
  const thin = { ...nyx, recentLoggingDays: 10, comparable: false } as const;
  const rising = { halfDays: 28, recentCount: 9, priorCount: 0, recentLoggingDays: 26, priorLoggingDays: 0, comparable: true } as const;
  const flat = { ...nyx, recentCount: 6, priorCount: 6 } as const;
  // The fold spec §4 veto list (Dr. Chen, standing) — none may appear on any Signal surface.
  const FOLD_VETO_RE = /\b(resolved|cleared|all clear|settled|better|improving|quieter|down|streak|dismissed|hidden|snoozed|seen)\b|↓|%/i;

  it('renders the two halves as a Shape-C two-row compare, recent first, both counts printed (S2)', () => {
    expect(chronicityCompareRows(nyx)).toEqual([
      { label: 'Recent 4 weeks', count: 2, tone: 'concern' },
      { label: 'The 4 before', count: 12, tone: 'concern' },
    ]);
  });

  it('a true zero prints as 0 in a muted row — never an absence claim', () => {
    expect(chronicityCompareRows(rising)[1]).toEqual({ label: 'The 4 before', count: 0, tone: 'muted' });
  });

  it('derives the week label from the payload, never a hard-coded 4', () => {
    expect(chronicityCompareRows({ ...nyx, halfDays: 21 })[0].label).toBe('Recent 3 weeks');
    expect(chronicityCompareRows({ ...nyx, halfDays: 21 })[1].label).toBe('The 3 before');
  });

  it('is falling only when the recent half holds FEWER episodes than the half before', () => {
    expect(isChronicityCompareFalling(nyx)).toBe(true);
    expect(isChronicityCompareFalling(rising)).toBe(false);
    expect(isChronicityCompareFalling(flat)).toBe(false);
  });

  it('the why-it-stands clause renders beneath a FALLING pair only', () => {
    expect(chronicityCompareExtras(chronicity({ compare: nyx }), false)?.whyItStands).toBe(CHRONICITY_WHY_IT_STANDS);
    expect(chronicityCompareExtras(chronicity({ compare: thin }), false)?.whyItStands).toBe(CHRONICITY_WHY_IT_STANDS);
    expect(chronicityCompareExtras(chronicity({ compare: rising }), false)?.whyItStands).toBeNull();
    expect(chronicityCompareExtras(chronicity({ compare: flat }), false)?.whyItStands).toBeNull();
  });

  it('the clause is the option-(a) reword — it never says "cause" (CAUSAL_RE) and carries the ask', () => {
    expect(CHRONICITY_WHY_IT_STANDS).toBe(
      "Fewer lately doesn't change the ask — a course that eases before it's been looked into hasn't been explained, and your vet will want the whole run.",
    );
    expect(CAUSAL_RE.test(CHRONICITY_WHY_IT_STANDS)).toBe(false);
  });

  it('the density line is the disclosure form when comparable, the withheld form when not — counts printed either way', () => {
    expect(chronicityCompareDensityLine(nyx)).toBe(
      'Counted from days you logged: 27 in the recent 4 weeks, 28 in the 4 before.',
    );
    expect(chronicityCompareDensityLine(thin)).toBe(
      'You also logged on fewer days in the recent 4 weeks — 10, against 28 before — so a lower count there can be fewer logs, not fewer episodes.',
    );
    // The withheld line never removes the counts: the rows still print both halves (S2).
    expect(chronicityCompareExtras(chronicity({ compare: thin }), false)?.rows.map((r) => r.count)).toEqual([2, 12]);
  });

  it('the withheld form renders on a FALLING thin-logged pair ONLY — a rising or flat pair over thin logging keeps the disclosure (§3.3)', () => {
    // Adversarial pass (2026-09-03): "a lower count there can be fewer logs" rendered on 8 vs 6.
    const risingThin = { ...rising, priorLoggingDays: 28, recentLoggingDays: 10, comparable: false, recentCount: 8, priorCount: 6 } as const;
    const flatThin = { ...flat, recentLoggingDays: 10, comparable: false } as const;
    expect(chronicityCompareDensityLine(risingThin)).toBe('Counted from days you logged: 10 in the recent 4 weeks, 28 in the 4 before.');
    expect(chronicityCompareDensityLine(flatThin)).toBe('Counted from days you logged: 10 in the recent 4 weeks, 28 in the 4 before.');
    expect(chronicityCompareDensityLine(thin)).toMatch(/^You also logged on fewer days/);
  });

  it('a 7-day half reads "1 week", never "1 weeks"', () => {
    const week = { ...nyx, halfDays: 7 } as const;
    expect(chronicityCompareRows(week)[0].label).toBe('Recent 1 week');
    expect(chronicityCompareDensityLine(week)).toBe('Counted from days you logged: 27 in the recent 1 week, 28 in the 1 before.');
  });

  it('an old cache (no compare) renders the pre-v1.1-b expand: no box, no script row', () => {
    expect(chronicityCompareExtras(chronicity(), false)).toBeNull();
    const labels = phoneScript(chronicity(), 'Nyx', false, null, null)!.map((f) => f.label);
    expect(labels).toEqual(['Sign', 'First logged', 'How often', 'Most recent']);
  });

  it('the phone script gains ONE two-sided row between the total and the most-recent date, denominators on the row', () => {
    const facts = phoneScript(chronicity({ compare: nyx }), 'Nyx', false, null, null)!;
    expect(facts.map((f) => f.label)).toEqual(['Sign', 'First logged', 'How often', 'Recent 4 weeks', 'Most recent']);
    expect(facts[3].value).toBe('2 · the 4 before: 12 · logged on 27 of the recent 28 days, and 28 of the 28 before');
    expect(chronicityComparePhoneScriptFact(rising).value).toBe('9 · the 4 before: 0 · logged on 26 of the recent 28 days, and 0 of the 28 before');
  });

  it('the compare never reaches the face: sample line, evidence sentence and face copy are unchanged by it', () => {
    const plain = chronicity();
    const withCompare = chronicity({ compare: nyx });
    expect(sampleLine(withCompare)).toBe(sampleLine(plain));
    expect(evidenceText(withCompare, 'Nyx')).toBe(evidenceText(plain, 'Nyx'));
  });

  it('every composed string clears the guardrail screens and the fold veto list', () => {
    const risingThin = { ...rising, priorLoggingDays: 28, recentLoggingDays: 10, comparable: false } as const;
    const flatThin = { ...flat, recentLoggingDays: 10, comparable: false } as const;
    for (const c of [nyx, thin, rising, flat, risingThin, flatThin, { ...nyx, halfDays: 7 }]) {
      const strings = [
        ...chronicityCompareRows(c).map((r) => r.label),
        chronicityCompareDensityLine(c),
        chronicityComparePhoneScriptFact(c).value,
        CHRONICITY_WHY_IT_STANDS,
      ];
      for (const str of strings) {
        expect(hasBannedSignalVocabulary(str)).toBe(false);
        expect(REASSURANCE_RE.test(str)).toBe(false);
        expect(DISMISSIVE_RE.test(str)).toBe(false);
        expect(CAUSAL_RE.test(str)).toBe(false);
        expect(FOLD_VETO_RE.test(str)).toBe(false);
        expect(str.includes('!')).toBe(false);
      }
    }
  });
});

describe('I4 (ruling sheet §2.7): every card surface that prints the refused-bowl count ends on the vet tail', () => {
  const tail = REFUSAL_VET_TAIL;
  it('the tail is a whole sentence of its own, never a fragment', () => {
    expect(tail).toBe("That's worth mentioning to your vet.");
  });
  it('the timing card face, the trial card and the Patterns panel all end on it', () => {
    expect(timingStoryRefusalLine(emptyStomach({ longCount: 3, eligibleCount: 4, longAfterRefusalCount: 2 }))).toMatch(
      new RegExp(`refused meal\\. ${tail.replace(/[.']/g, (c) => `\\${c}`)}$`),
    );
    const trial = trialResponseRefusalLine(
      trialResponse({ long: { trial: 3, baseline: 7 }, longAfterRefusal: { trial: 3, baseline: 2 } }),
    );
    expect(trial?.endsWith(` ${tail}`)).toBe(true);
  });
  it('the trial card states the claim BEFORE the middot, so no window can read as exempt from it', () => {
    const trial = trialResponseRefusalLine(
      trialResponse({ long: { trial: 3, baseline: 7 }, longAfterRefusal: { trial: 3, baseline: 2 } }),
    )!;
    expect(trial.indexOf('followed a refused meal')).toBeLessThan(trial.indexOf('·'));
  });
});

describe('I5 (Engines v3 PR-30s): refused, then vomited within minutes, on every client surface', () => {
  const facts = { episodeCount: 2, dayCount: 2, firstIso: '2026-09-06T18:20:00.000Z', firstLocalDay: '2026-09-06', windowMinutes: 30 };
  const alone = intakeDecline({ trigger: 'refused_then_vomited', daysBelowBaseline: 0, ratedMealsConsidered: 0, refusedThenVomited: facts });
  const riding = intakeDecline({ refusedThenVomited: { ...facts, episodeCount: 3 } });
  const SENTENCE = "Pixel vomited within 30 minutes of turning down a meal on 2 days since September 6. That's worth mentioning to your vet.";

  it('the line is the server’s sentence, character for character (one sentence, two modules)', () => {
    expect(refusedThenVomitedLine(alone, 'Pixel')).toBe(SENTENCE);
    expect(refusedThenVomitedLine(alone, 'Pixel')).toBe(serverRefusedThenVomitedSentence(facts, 'Pixel'));
    const three = { ...facts, episodeCount: 3 };
    expect(refusedThenVomitedLine(riding, 'Pixel')).toBe(serverRefusedThenVomitedSentence(three, 'Pixel'));
    expect(refusedThenVomitedLine(riding, 'Pixel')).toContain('3 times, on 2 days');
  });

  it('absent, malformed or zero facts say nothing, never a zero (absence says nothing about her eating)', () => {
    expect(refusedThenVomitedLine(intakeDecline(), 'Pixel')).toBeNull();
    for (const bad of [0, Number.NaN, -1]) {
      expect(refusedThenVomitedLine(intakeDecline({ refusedThenVomited: { ...facts, episodeCount: bad } }), 'Pixel')).toBeNull();
    }
  });

  it('the face line rides only on the cards whose own claim is something else', () => {
    expect(intakeRefusedThenVomitedFaceLine(alone, 'Pixel')).toBeNull();
    expect(intakeRefusedThenVomitedFaceLine(riding, 'Pixel')).toContain('within 30 minutes of turning down a meal');
    expect(intakeRefusedThenVomitedFaceLine(intakeDecline(), 'Pixel')).toBeNull();
  });

  it('every branch names the new trigger: none falls through to “eating less than usual”', () => {
    expect(stripNameLine(alone)).toBe('Vomited after a refused meal');
    expect(stripAskLine(alone)).toBe(STRIP_ASKS.tell);
    expect(stripCountLine(alone)).toBe('On 2 days · since Sep 6');
    expect(sampleLine(alone)).toBe('2 episodes you saw, each soon after a refused meal');
    expect(evidenceText(alone, 'Pixel')).toContain(SENTENCE);
    expect(bannerCopy(alone, 'Pixel').text).toBe('Pixel vomited soon after turning down a meal on more than one day — worth a look.');
    const script = phoneScript(alone, 'Pixel', false, null, null)!;
    expect(script.map((f) => f.label)).toEqual(['Concern', 'Vomited soon after a refused meal', 'Within', 'First']);
    for (const s of [stripNameLine(alone), sampleLine(alone), evidenceText(alone, 'Pixel'), bannerCopy(alone, 'Pixel').text, ...script.map((f) => f.value)]) {
      expect(s).not.toMatch(/eat(en|ing) less|below the usual|nause|picky|fussy|because|caus/i);
      expect(s).not.toContain('!');
    }
  });

  it('on a ② card the facts follow the card’s own reason, in the expand and the phone script', () => {
    expect(evidenceText(riding, 'Pixel')).toMatch(/if it carries on\. Pixel vomited within 30 minutes/);
    const labels = phoneScript(riding, 'Pixel', false, null, null)!.map((f) => f.label);
    expect(labels.slice(0, 3)).toEqual(['Concern', 'How long', 'Compared with']);
    expect(labels).toContain('Vomited soon after a refused meal');
  });
});
