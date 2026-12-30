// No detail of a warning is left out of the comparison that hides one card behind another (CUL-3594).
//
// `saysMore` (`lib/signalKept.ts`), over `worse` and `words`, decides which of two cards stands when their order is not known, so a
// detail it does not read can be hidden. This holds the two together from the sentences' side: every
// field of a warning, and every other field the sentence code is SEEN to read, either decides the
// comparison or is named below with why it cannot be the worse part of a card.
//
// Read is not enough: each field is changed alone on the newer card, and one of the changes must keep it
// from being hidden by an older card with the higher count. WHICH change does is not asked: that a detail
// is worse the right way round needs its own case in `lib/signalKept.test.ts`.
//
// The fields are complete by type (`Full`), so one added to a warning fails the typecheck here first.
jest.mock('./db', () => ({ getDb: () => ({}) }));
jest.mock('./supabase', () => ({ supabase: {} }));

import { templateCarried, templateForFinding } from '../supabase/functions/generate-signal/phrasing';
import { bookedVisitRowLine, careBackLine, careStateBody, careStateViewOf } from './careState';
import { careContextLinesOf } from './careContext';
import { gapWarnings, warningWords } from './recordWarning';
import type { CachedFinding, IncidentRedFlagFinding, IntakeDeclineFinding, SignalCacheRow, SignalFinding, SymptomBurdenFinding, SymptomChronicityFinding, SymptomWorseningFinding, TrialResponseFinding, WeightLossFinding } from './signal';
import * as copy from './signalCopy';
import { signalHomeLine } from './signalHomeLine';
import { withWarningsBeside } from './signalKept';
import { signalTitle } from './signalTitle';
import { cardFirstDay } from './vetContactLine';

const NOW = Date.parse('2026-12-29T17:00:00Z');
const iso = (h: number) => new Date(NOW + h * 3_600_000).toISOString();

type Full<T> = T extends readonly unknown[] ? T : T extends object ? { [K in keyof T]-?: Full<Exclude<T[K], undefined>> } : T;
/** What the server writes beside a concern or a call, which no finding type here lists. */
const care = {
  askSinceIso: iso(-30), careState: { state: 'raised_again', raisedAgainAt: iso(-31), text: 'Back.', backLine: 'Back because it came more often.', bookedVisit: { on: '2027-01-04', appointmentId: 'a', passed: false } },
};
const booked = { askSinceIso: iso(-30), bookedVisit: { on: '2027-01-04', appointmentId: 'a', passed: false } };

const chronicity: Full<SymptomChronicityFinding> = {
  type: 'symptom_chronicity', priorityClass: 'safety', symptomType: 'vomit', episodeCount: 9, spanDays: 40, activeWeeks: 5, episodeWeeks: 6, symptomDays: 8,
  daysSinceLastEpisode: 1, firstOnsetIso: iso(-900), tier: 'standard', windowDays: 56, coughVomitAdjacent: true, countIsFloor: true,
  compare: { halfDays: 28, recentCount: 6, priorCount: 3, recentLoggingDays: 20, priorLoggingDays: 20, comparable: true },
  careContext: [{ kind: 'visit', anchorOn: '2026-12-01', days: 28, count: 5, loggedDays: 20, text: 'Since the visit: 5.' }],
};
const worsening: Full<SymptomWorseningFinding> = {
  type: 'symptom_worsening', priorityClass: 'safety', symptomType: 'itch', currentCount: 5, priorCount: 2, currentDays: 4, priorDays: 2,
  trigger: 'more_episodes', tier: 'firm', windowDays: 7, countIsFloor: true,
};
const burden: Full<SymptomBurdenFinding> = {
  type: 'symptom_burden', priorityClass: 'safety', symptomType: 'vomit', count: 5, days: 3, runDays: 3, daysSinceRunEnd: 2, countArm: true, persistenceArm: true,
  tier: 'today', windowDays: 7, countIsFloor: true,
};
const intake: Full<IntakeDeclineFinding> = {
  type: 'intake_decline', priorityClass: 'safety', trigger: 'sustained_refusal', species: 'cat', daysBelowBaseline: 2, refusedFoodLabel: 'Salmon', ratedMealsConsidered: 9,
  allRefused: false, lastGoodMealIso: iso(-2), noGoodMeal24h: false,
  refusedThenVomited: { episodeCount: 3, dayCount: 2, firstIso: iso(-90), firstLocalDay: '2026-12-25', windowMinutes: 60 },
  sustainedRefusal: { meals: 7, refused: 3, picked: 2, some: 2, days: 3, windowHours: 72, opensAtGoodMeal: false, refusedRun: 3, firstIso: iso(-70), endIso: iso(-1), endLocalDay: '2026-12-29', anchoredToLastRating: true },
};
const weight: Full<WeightLossFinding> = {
  type: 'weight_loss', priorityClass: 'safety', tier: 'firm', latest: { kg: 4.6, source: 'clinic', confirmed: false }, highBefore: { kg: 6, source: 'home_scale', confirmed: false },
  latestDay: '2026-12-20', highBeforeDay: '2026-06-15', latestEnteredDay: '2026-12-28', highBeforeEnteredDay: '2026-08-01', planned: true,
};
const trial: Full<TrialResponseFinding> = {
  type: 'trial_response', priorityClass: 'insight', trialDayNumber: 20, targetDurationDays: 56, trialLoggedDays: 18, baselineLoggedDays: 40, baselineWindowDays: 49,
  pooledTrialCount: 8, pooledBaselineCount: 4, rapid: { trial: 2, baseline: 1 }, mid: { trial: 1, baseline: 1 }, long: { trial: 4, baseline: 1 }, longAfterRefusal: { trial: 2, baseline: 1 },
  rapidWindowMinutes: 30, longGapHours: 6, treatShare: { trial: 0.1, baseline: 0.4 }, mealsPerDay: { trial: 2, baseline: 2 }, comparisonDirection: 'more_during_trial',
  densityComparable: false, trialWindowDays: 20, medContext: { drugName: 'x', dosesInWindow: 2 } as never,
};
const photo: Full<IncidentRedFlagFinding> = {
  type: 'incident_red_flag', priorityClass: 'safety', incidentType: 'vomit', flags: ['blood'], mostRecentFlaggedIso: iso(-60), flaggedIncidentCount: 2, windowDays: 14, tier: 'call_now',
  tierIso: iso(-40), laterCallTodayIso: iso(-5), tierReadIso: iso(-39), callTodaySaidIso: iso(-4), callOnly: true, mostRecentFlaggedLocalDay: '2026-12-27', tierLocalDay: '2026-12-28', laterCallTodayLocalDay: '2026-12-29',
};
const readEarlier = { earlierCall: { from: iso(-80) } };
const gap = { type: 'gap_shortening', priorityClass: 'insight', symptomType: 'vomit', recentGapsHours: [150, 70, 40, 20], medianGapHours: 90, latestGapHours: 20, gapCount: 8, episodeCount: 9, lastOnsetIso: iso(-3), countIsFloor: true };

const WINDOW = 'the window the counts are taken over: the engine fixes it';
const UNSAID = 'no sentence says it';
const FLOOR = '"at least" on the count, which it settles only when the counts are the same';
const BESIDE = 'on this kind a visit is carried in its state';
const NO_STATE = 'read for a booked visit alone: on this kind no state changes what it asks';

/** Why each field the comparison does not read cannot be the worse part of a card. A name covers what is under it. */
const NOT_WORSE: Record<string, Record<string, string>> = {
  symptom_chronicity: {
    spanDays: UNSAID, symptomDays: UNSAID, windowDays: WINDOW,
    activeWeeks: 'the weeks said are `episodeWeeks`; this stands in only where that is absent, and is read then',
    'compare.halfDays': WINDOW, 'compare.priorCount': 'the rest of the total and the recent half, both read',
    'compare.recentLoggingDays': 'how much was logged, not how bad', 'compare.priorLoggingDays': 'how much was logged, not how bad', 'compare.comparable': 'how much was logged, not how bad',
    bookedVisit: BESIDE,
  },
  symptom_worsening: {
    bookedVisit: BESIDE, windowDays: WINDOW, trigger: 'which of the two counts leads; both are read',
  },
  symptom_burden: { windowDays: WINDOW, countIsFloor: FLOOR, countArm: 'whether the count is said; the count is read', careState: NO_STATE },
  intake_decline: {
    ratedMealsConsidered: 'how many meals it was compared with, not how bad',
    'refusedThenVomited.firstIso': UNSAID, 'refusedThenVomited.windowMinutes': WINDOW,
    'sustainedRefusal.some': 'meals partly eaten: the milder part of a total that is read', 'sustainedRefusal.opensAtGoodMeal': 'why there is no comparison, not how bad',
    'sustainedRefusal.firstIso': UNSAID, 'sustainedRefusal.endIso': UNSAID, 'sustainedRefusal.endLocalDay': 'which hours; how many is read', 'sustainedRefusal.anchoredToLastRating': 'which hours; how many is read',
    careState: NO_STATE,
  },
  weight_loss: {
    'latest.source': 'where it was weighed', 'highBefore.source': 'where it was weighed', 'highBefore.confirmed': 'a caution about the drop, which makes it less sure',
    latestDay: 'which weigh-in; the drop between the two is read', highBeforeDay: 'which weigh-in; the drop between the two is read', careState: NO_STATE,
  },
  trial_response: {
    trialDayNumber: 'how far into the trial', targetDurationDays: 'how long the trial is', trialLoggedDays: 'how much was logged, not how bad', baselineLoggedDays: 'how much was logged, not how bad',
    baselineWindowDays: WINDOW, trialWindowDays: WINDOW, rapidWindowMinutes: WINDOW, longGapHours: WINDOW, densityComparable: 'how much was logged, not how bad', countIsFloor: FLOOR,
    comparisonDirection: 'a fall is no warning, and none is ever put beside a rise',
    'rapid.baseline': 'a part of the count before the trial, which is read', 'mid.baseline': 'a part of the count before the trial, which is read',
    treatShare: 'what was fed', mealsPerDay: 'what was fed', medContext: 'a medicine given in those days',
  },
  incident_red_flag: {
    windowDays: WINDOW, tierIso: 'the day of the read whose call it is: when it was said is read', callOnly: 'no photo flag, and the flags are read',
    mostRecentFlaggedLocalDay: 'the day of an instant that is read', tierLocalDay: 'the day of the read whose call it is', laterCallTodayLocalDay: 'the day of an instant that is read', careState: NO_STATE,
    bookedVisit: 'a visit booked beside the call, which keeps its ask word for word',
    earlierCall: 'which read the call came from: the call, and when it was said, are read',
  },
  gap_shortening: { medianGapHours: UNSAID, gapCount: UNSAID, episodeCount: UNSAID, lastOnsetIso: UNSAID, countIsFloor: UNSAID, trigger: 'another kind of card is asked for it' },
};

/** Each warning, in enough forms that every branch of its words is taken. */
const FORMS: Record<string, object[]> = {
  symptom_chronicity: [{ ...chronicity, ...care }, { ...chronicity, countIsFloor: undefined, coughVomitAdjacent: undefined, tier: 'firm' }, { ...chronicity, careState: { state: 'with_vet', text: 'Since December 1: 2 episodes.' } }],
  symptom_worsening: (['firm', 'standard', 'soft'] as const).flatMap((tier) => (['more_episodes', 'more_days'] as const).flatMap((trigger) => [true, undefined].map((countIsFloor) => ({ ...worsening, ...care, tier, trigger, countIsFloor })))).concat({ ...worsening, ...care, careState: { ...care.careState, state: 'raised' } } as never, { ...worsening, careState: { state: 'with_vet', text: 'Since December 1: 2 episodes.' } } as never),
  symptom_burden: (['today', 'soon'] as const).flatMap((tier) => [true, false].flatMap((persistenceArm) => [true, false].map((countArm) => ({ ...burden, ...booked, tier, persistenceArm, countArm })))),
  intake_decline: (['sustained_refusal', 'refused_then_vomited', 'consecutive_low', 'refused_normal_food'] as const).flatMap((trigger) => [{}, { allRefused: true }, { noGoodMeal24h: true }, { species: 'dog' }, { sustainedRefusal: { ...intake.sustainedRefusal, refusedRun: 0 } }].map((x) => ({ ...intake, ...booked, trigger, ...x }))),
  weight_loss: [{ ...weight, bookedVisit: booked.bookedVisit }, { ...weight, tier: 'soft', planned: false, latest: { ...weight.latest, confirmed: true } }],
  trial_response: [trial, { ...trial, longAfterRefusal: { trial: 6, baseline: 3 } }, { ...trial, long: { trial: 4, baseline: 5 } }],
  incident_red_flag: [{ ...photo, bookedVisit: booked.bookedVisit, ...readEarlier }, { ...photo, callOnly: undefined }, { ...photo, callOnly: undefined, tier: undefined }, { ...photo, tier: 'call_today' }],
  gap_shortening: [gap],
};

/** The finding, writing down the path of every field read from it. */
function watched<T extends object>(source: T, seen: Set<string>, under = ''): T {
  return new Proxy(source, {
    get(target, key) {
      const value: unknown = Reflect.get(target, key);
      if (typeof key !== 'string') return value;
      if (typeof value === 'object' && value !== null && !Array.isArray(value)) return watched(value, seen, `${under}${key}.`);
      seen.add(under + key);
      return value;
    },
  });
}

const fieldsOf = (o: object, under = ''): string[] => Object.entries(o).flatMap(([k, v]) =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? fieldsOf(v, `${under}${k}.`) : [under + k]);

/** Every place that words a warning. Some do not know every kind, which is not this test's question. */
const SAYS: ((f: SignalFinding) => unknown)[] = [
  (f) => signalHomeLine(f, null, NOW), (f) => signalTitle(f, null), (f) => warningWords(f, null, NOW), (f) => gapWarnings(null, [{ rank: 0, text: '', finding: f }]),
  (f) => copy.sampleLine(f), (f) => copy.evidenceText(f, 'Nyx', NOW), (f) => copy.phoneScript(f, 'Nyx', false, null, null), (f) => copy.medContextLine(f),
  (f) => copy.phoneScript(f, 'Nyx', false, { rows: [], withholdCompare: false, recentOnly: true }, null),
  (f) => copy.stripNameLine(f), (f) => copy.stripAskLine(f, { nowMs: NOW }), (f) => copy.stripCountLine(f, {}), (f) => copy.stripA11yLabel(f, {}), (f) => copy.confidenceTag(f),
  (f) => copy.isBannerSafetyFinding(f) && copy.bannerCopy(f, 'Nyx', NOW), (f) => copy.incidentRedFlagSentenceAt(f, 'Nyx', '', NOW), (f) => copy.intakeSentenceAt(f, 'Nyx', '', NOW),
  (f) => copy.intakeRefusedThenVomitedFaceLine(f, 'Nyx'), (f) => cardFirstDay(f, { day: '2026-12-29', iso: iso(0) } as never, NOW),
  (f) => careContextLinesOf(f), (f) => bookedVisitRowLine(f, 'call your vet today'), (f) => { const v = careStateViewOf(f); return v && [careStateBody(v), careBackLine(v)]; },
  (f) => f.type === 'trial_response' && [copy.trialResponseCompareRows(f), copy.trialResponseTimedReconciliationLine(f), copy.trialResponseRefusalLine(f), copy.trialResponseDayBadge(f), copy.trialResponseDensityLine(f), copy.trialResponseDietStructureLine(f)],
  (f) => templateForFinding(f as never, 'Nyx'), (f) => templateCarried(f as never, 'Nyx', iso(-20)),
];

const rowOf = (finding: object, generatedAt = iso(-1)): SignalCacheRow => ({
  signalText: null, isBuilding: false, coverage: [], generatedAt, expiresAt: iso(24), findings: [{ rank: 0, text: '', finding } as CachedFinding],
});

/** What makes an older card of each kind the worse one in the count alone. */
const HIGHER: Record<string, object> = {
  symptom_chronicity: { episodeCount: 90 }, symptom_worsening: { currentCount: 90 }, symptom_burden: { count: 90 }, intake_decline: { daysBelowBaseline: 90 },
  weight_loss: { highBefore: { ...weight.highBefore, kg: 60 } }, trial_response: { pooledTrialCount: 90 }, incident_red_flag: { flaggedIncidentCount: 90 }, gap_shortening: { latestGapHours: 1 },
};
/** One of these is another value for any field, higher or later or simply different. */
const VALUES: unknown[] = [undefined, true, false, 0, 1, 2, 3, 4, 5, 6, 500, iso(-2000), iso(-23), iso(-1), '2025-01-02', '2027-06-07', 'firm', 'today', 'call_now', 'call_today', 'dog', 'cat', 'raised', 'raised_again',
  'refused_then_vomited', 'consecutive_low', 'vomit', 'stool', 'cough', 'Back because of a new reason.',  ['blood', 'foreign_material'], [150, 71, 40, 20], [{ kind: 'visit', text: 'Since the visit: 6.' }]];

const changed = (o: object, [key, ...rest]: string[], value: unknown): object =>
  ({ ...o, [key]: rest.length === 0 ? value : changed((o as Record<string, object | undefined>)[key] ?? {}, rest, value) });

/** Whether the newer card is still shown beside the older one, on a slow phone, whichever landed first. */
const stands = (older: object, newer: object): boolean => {
  const [was, is] = [rowOf(older, iso(0.1)), rowOf(newer, iso(0.2))];
  return [withWarningsBeside(was, is, false, NOW), withWarningsBeside(is, was, false, NOW)].every((r) => r.findings.some((f) => f.finding === newer));
};

describe.each(Object.keys(FORMS))('%s', (type) => {
  const said = new Set<string>(FORMS[type].flatMap((f) => fieldsOf(f)));
  const failed: string[] = [];
  for (const form of FORMS[type]) {
    SAYS.forEach((say, i) => {
      try { say(watched(form, said) as SignalFinding); } catch (e) { failed.push(`${i}: ${String(e)}`); }
    });
  }
  const decides = (field: string) => FORMS[type].some((form) => VALUES.some((value) => stands({ ...form, ...HIGHER[type] }, changed(form, field.split('.'), value))));
  const reasons = Object.keys(NOT_WORSE[type]);
  const under = (field: string, name: string) => field === name || field.startsWith(`${name}.`);

  it('is worded by every place that words it', () => expect(failed).toEqual([]));

  it('hides the newer card behind the higher count when nothing else differs', () => {
    for (const form of FORMS[type]) expect(stands({ ...form, ...HIGHER[type] }, form)).toBe(false);
  });

  it('has no detail that neither decides nor is named', () => {
    expect([...said].filter((f) => f !== 'type' && f !== 'priorityClass' && !reasons.some((r) => under(f, r)) && !decides(f)).sort()).toEqual([]);
  });

  it('and no name that is out of date', () => {
    expect(reasons.filter((r) => ![...said].some((f) => under(f, r)) || [...said].some((f) => under(f, r) && decides(f)))).toEqual([]);
  });
});
