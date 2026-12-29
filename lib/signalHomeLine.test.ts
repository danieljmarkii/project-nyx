// The Signal row's words (CUL-1270 · D1 = B). The load-bearing claim is PARITY: every
// number the Home row states is a number the screen's sentence states, and the ask is the
// sentence's own words — so the owner carries one count from Home to the screen (the
// issue's review line: "a count on Home must equal the screen's").
//
// The sentence is not re-derived here (C-34: a test that restates the rule is a tautology
// with fixtures). It is RENDERED, by the server's own module: `generate-signal/phrasing.ts`
// imports types only, so jest loads it as-is, and `templateForFinding` is the exact
// function that writes `cached.text` for every template-only type and the validation floor
// for the rest. The fixtures are engine-shaped (every field the detector emits, in the
// ranges it emits them) and swept over the boundaries each composer branches on.

import { templateForFinding } from '../supabase/functions/generate-signal/phrasing';
import type {
  CorrelationFinding,
  EmptyStomachTimingFinding,
  IncidentRedFlagFinding,
  IntakeDeclineFinding,
  PostprandialTimingFinding,
  ReflectionFinding,
  SignalFinding,
  SignalSymptomType,
  SymptomBurdenFinding,
  SymptomChronicityFinding,
  SymptomWorseningFinding,
  TimeOfDayClusteringFinding,
  TimingStoryFinding,
  TrialResponseFinding,
  WeightLossFinding,
} from './signal';
import { signalTitle } from './signalTitle';
import { hasTitleVerdictWord } from './signalTitle';
import { askStandalone, signalHomeAsk, signalHomeLabel, signalHomeLine, timingRowDenominatorLine, type SignalHomeLine } from './signalHomeLine';
import { isTimingFinding, timingCompareRows } from './signalCopy';

// CUL-2680: one instant per file, so two fixtures built a millisecond apart stay equal.
const ATE_WELL_2H_AGO = new Date(Date.now() - 2 * 3_600_000).toISOString();

const PET = 'Nyx';
const SYMPTOMS: SignalSymptomType[] = ['vomit', 'diarrhea', 'itch', 'scratch', 'skin_reaction', 'cough', 'sneeze'];

function sentence(f: SignalFinding): string {
  // The server's Finding union and the client's mirror are the same shapes (the client
  // type file says so); the cast crosses the module boundary, not the data.
  return templateForFinding(f as never, PET);
}

function numbersIn(s: string): string[] {
  return s.match(/\d+/g) ?? [];
}

function line(f: SignalFinding): SignalHomeLine {
  const l = signalHomeLine(f);
  if (!l) throw new Error(`no row for ${f.type}`);
  return l;
}

// ── Engine-shaped fixtures, swept ─────────────────────────────────────────────

// Onsets at the UTC month boundary: a local-time read would name the next month in
// UTC+14 and the previous one in UTC−10 (the non-UTC CI job runs this file in both).
const ONSETS = ['2026-08-01T00:10:00Z', '2026-08-31T23:50:00Z', '2026-01-15T12:00:00Z', '2026-12-31T23:59:00Z'];

function chronicities(s: SignalSymptomType): SymptomChronicityFinding[] {
  const out: SymptomChronicityFinding[] = [];
  for (const tier of ['standard', 'firm'] as const)
    for (const [episodeCount, activeWeeks, windowDays] of [
      [1, 1, 56],
      [14, 5, 56],
      [23, 7, 56],
      [120, 12, 84],
      // Not a whole number of weeks: round (the template) and ceil part ways at 57.
      [9, 4, 57],
    ])
      for (const firstOnsetIso of ONSETS)
        out.push({
          type: 'symptom_chronicity',
          priorityClass: 'safety',
          symptomType: s,
          episodeCount,
          spanDays: 40,
          activeWeeks,
          symptomDays: 12,
          daysSinceLastEpisode: 1,
          firstOnsetIso,
          tier,
          windowDays,
          ...(s === 'vomit' || s === 'cough' ? { coughVomitAdjacent: true as const } : {}),
        });
  return out;
}

function worsenings(s: SignalSymptomType): SymptomWorseningFinding[] {
  const out: SymptomWorseningFinding[] = [];
  for (const tier of ['firm', 'standard', 'soft'] as const)
    for (const trigger of ['more_days', 'more_episodes'] as const)
      for (const [currentCount, priorCount, currentDays, priorDays] of [
        [5, 0, 4, 0],
        [7, 2, 5, 2],
        [1, 0, 1, 0],
        [12, 12, 6, 3],
      ])
        out.push({ type: 'symptom_worsening', priorityClass: 'safety', symptomType: s, currentCount, priorCount, currentDays, priorDays, trigger, tier, windowDays: 7 });
  return out;
}

function reflections(s: SignalSymptomType): ReflectionFinding[] {
  const out: ReflectionFinding[] = [];
  for (const direction of ['flat', 'improving'] as const)
    for (const [currentCount, priorCount] of [
      [1, 1],
      [3, 5],
      [0, 4],
    ])
      for (const density of [undefined, { comparable: true }, { comparable: false }] as const)
        out.push({
          type: 'reflection',
          priorityClass: 'insight',
          symptomType: s,
          currentCount,
          priorCount,
          direction,
          windowDays: 14,
          ...(density ? { density: { ...density, currentLoggedDays: 3, priorLoggedDays: 6 } as never } : {}),
        });
  return out;
}

function timings(s: SignalSymptomType): SignalFinding[] {
  const post: PostprandialTimingFinding = {
    type: 'postprandial_timing',
    priorityClass: 'insight',
    symptomType: s,
    rapidCount: 9,
    eligibleCount: 10,
    totalEpisodes: 12,
    rapidWindowMinutes: 30,
    lastTwoEligibleRapid: true,
    medianMinutesSinceFeeding: 12,
    feedingFormsInEvidence: [],
    windowDays: 60,
  };
  const clock: TimeOfDayClusteringFinding = {
    type: 'timeofday_clustering',
    priorityClass: 'insight',
    symptomType: s,
    clusterStartLocalHour: 23,
    clusterWindowHours: 4,
    clusterCount: 5,
    eligibleCount: 8,
    totalEpisodes: 9,
    timezone: 'America/Chicago',
    windowDays: 56,
  };
  const empty: EmptyStomachTimingFinding = {
    type: 'empty_stomach_timing',
    priorityClass: 'insight',
    symptomType: s,
    longCount: 4,
    eligibleCount: 6,
    bandCounts: { rapid: 1, mid: 1, long: 4 },
    totalEpisodes: 8,
    longGapHours: 6,
    lastTwoEligibleLong: false,
    medianHoursSinceFeeding: 8,
    feedingFormsInEvidence: [],
    windowDays: 56,
  };
  const story: TimingStoryFinding = {
    type: 'timing_story',
    priorityClass: 'insight',
    symptomType: s,
    bandCounts: { rapid: 3, mid: 2, long: 4 },
    eligibleCount: 9,
    totalEpisodes: 11,
    rapidWindowMinutes: 30,
    longGapHours: 6,
    windowDays: 56,
    rapid: { count: 3, medianMinutesSinceFeeding: 10, lastTwoEligible: false, feedingFormsInEvidence: [] },
    long: { count: 4, medianHoursSinceFeeding: 8, lastTwoEligible: false, feedingFormsInEvidence: [], clockBand: { startLocalHour: 4, windowHours: 4 }, clockCount: 3 },
  };
  // CUL-1195: the long band's refused-bowl subset, below and at the long count (the row and the
  // sentence must say the same numbers either way).
  const refusals: SignalFinding[] = [
    { ...empty, longAfterRefusalCount: 3 },
    { ...empty, longAfterRefusalCount: 4, lastTwoEligibleLong: true },
    { ...story, long: { ...story.long, afterRefusalCount: 2 } },
  ];
  return [post, { ...post, rapidCount: 1, eligibleCount: 1, lastTwoEligibleRapid: false }, clock, { ...clock, clusterStartLocalHour: 4 }, empty, story, ...refusals];
}

function correlations(s: SignalSymptomType): CorrelationFinding[] {
  const base: CorrelationFinding = {
    type: 'food_symptom_correlation',
    priorityClass: 'insight',
    tier: 'early',
    symptomType: s,
    protein: 'chicken',
    matchedPairs: 4,
    symptomEventCount: 6,
    correlationWindowHours: 11.6,
  };
  return [
    base,
    { ...base, tier: 'established', matchedPairs: 9 },
    { ...base, protein: 'chicken and duck', proteins: ['chicken', 'duck'], jointCandidate: true, jointGuidance: 'ask_vet' },
    { ...base, tier: 'established', protein: 'chicken and duck', proteins: ['chicken', 'duck'], jointCandidate: true, jointGuidance: 'feed_apart' },
  ];
}

const trialCard: TrialResponseFinding = {
  type: 'trial_response',
  priorityClass: 'insight',
  trialDayNumber: 21,
  targetDurationDays: 56,
  trialLoggedDays: 20,
  baselineLoggedDays: 40,
  baselineWindowDays: 49,
  pooledTrialCount: 4,
  pooledBaselineCount: 20,
  rapid: { trial: 2, baseline: 9 },
  long: { trial: 0, baseline: 3 },
  rapidWindowMinutes: 30,
  longGapHours: 6,
  treatShare: { trial: null, baseline: null },
  mealsPerDay: { trial: null, baseline: null },
  comparisonDirection: 'fewer_during_trial',
  trialWindowDays: 21,
};

function intakes(): IntakeDeclineFinding[] {
  const low: IntakeDeclineFinding = {
    type: 'intake_decline',
    priorityClass: 'safety',
    trigger: 'consecutive_low',
    species: 'cat',
    daysBelowBaseline: 3,
    refusedFoodLabel: null,
    ratedMealsConsidered: 9,
    // CUL-2680: ate well 2 h ago, so only a card's own trigger can raise the floor.
    lastGoodMealIso: ATE_WELL_2H_AGO,
  };
  return [
    low,
    { ...low, daysBelowBaseline: 1 },
    { ...low, daysBelowBaseline: 2 },
    { ...low, daysBelowBaseline: 7 },
    { ...low, daysBelowBaseline: 8 },
    { ...low, daysBelowBaseline: 9 },
    { ...low, trigger: 'refused_normal_food', refusedFoodLabel: 'Kibble' },
    { ...low, trigger: 'refused_normal_food', refusedFoodLabel: null },
    // I5 (Engines v3 PR-30s): the card alone, with a second vomit on one day, and riding on ②.
    { ...low, trigger: 'refused_then_vomited', daysBelowBaseline: 0, ratedMealsConsidered: 0, refusedThenVomited: { episodeCount: 2, dayCount: 2, firstIso: '2026-09-06T18:20:00.000Z', firstLocalDay: '2026-09-06', windowMinutes: 30 } },
    { ...low, trigger: 'refused_then_vomited', daysBelowBaseline: 0, ratedMealsConsidered: 0, refusedThenVomited: { episodeCount: 3, dayCount: 2, firstIso: '2026-09-06T18:20:00.000Z', firstLocalDay: '2026-09-06', windowMinutes: 30 } },
    { ...low, daysBelowBaseline: 1, refusedThenVomited: { episodeCount: 2, dayCount: 2, firstIso: '2026-09-06T18:20:00.000Z', firstLocalDay: '2026-09-06', windowMinutes: 30 } },
  ];
}

function redFlags(): IncidentRedFlagFinding[] {
  const out: IncidentRedFlagFinding[] = [];
  for (const incidentType of ['vomit', 'stool'] as const)
    for (const flags of [['blood'], ['foreign_material'], ['blood', 'foreign_material']] as const)
      for (const flaggedIncidentCount of [1, 3])
        // CUL-2232 (C-29): 23:30 LOCAL on Sep 22, which is the next UTC day west of UTC. The
        // engine stamps the owner's day, so the sentence and the eyebrow both say Sep 22.
        out.push({ type: 'incident_red_flag', priorityClass: 'safety', incidentType, flags: [...flags], mostRecentFlaggedIso: new Date(2026, 8, 22, 23, 30).toISOString(), mostRecentFlaggedLocalDay: '2026-09-22', flaggedIncidentCount, windowDays: 14 });
  return out;
}

// Engines v3 PR-14d (CUL-1410): both tiers, each arm alone and both, counts that equal the run
// and counts that do not (so a swapped field cannot hide), and a floored read.
function burdens(): SymptomBurdenFinding[] {
  const out: SymptomBurdenFinding[] = [];
  for (const [count, days, runDays, daysSinceRunEnd, countArm, persistenceArm, tier] of [
    [3, 3, 3, 1, false, true, 'today'],
    [7, 5, 4, 0, true, true, 'today'],
    [5, 3, 1, 4, true, false, 'soon'],
    [4, 4, 2, 2, true, false, 'soon'],
    [3, 3, 3, 3, false, true, 'soon'],
    [6, 4, 3, 2, true, true, 'soon'],
  ] as const)
    for (const countIsFloor of [undefined, true] as const)
      out.push({
        type: 'symptom_burden', priorityClass: 'safety', symptomType: 'vomit',
        count, days, runDays, daysSinceRunEnd, countArm, persistenceArm, tier, windowDays: 7,
        ...(countIsFloor ? ({ countIsFloor } as object) : {}),
      });
  return out;
}

/** EN-8 (CUL-1414): every source pair, single or confirmed ends, late entry, plan and tier. */
function weights(): WeightLossFinding[] {
  const out: WeightLossFinding[] = [];
  const sources = ['clinic', 'home_scale'] as const;
  for (const tier of ['soft', 'firm'] as const)
    for (const a of sources)
      for (const b of sources)
        for (const single of [0, 1, 2, 3])
          for (const late of [0, 1, 2, 3])
            for (const [latestDay, highBeforeDay] of [['2026-11-14', '2026-06-15'], ['2027-01-04', '2026-06-15']])
              out.push({
                type: 'weight_loss',
                priorityClass: 'safety',
                tier,
                latest: { kg: 3.69, source: a, confirmed: (single & 1) === 0 },
                highBefore: { kg: 4.4, source: b, confirmed: (single & 2) === 0 },
                latestDay,
                highBeforeDay,
                ...(late & 1 ? { latestEnteredDay: '2027-02-01' } : {}),
                ...(late & 2 ? { highBeforeEnteredDay: '2026-10-09' } : {}),
                planned: single === 3,
              });
  return out;
}

function everyFinding(): SignalFinding[] {
  const out: SignalFinding[] = [trialCard, ...weights(), ...intakes(), ...redFlags(), ...burdens()];
  for (const s of SYMPTOMS) out.push(...chronicities(s), ...worsenings(s), ...reflections(s), ...timings(s), ...correlations(s));
  return out;
}

// ── Parity ────────────────────────────────────────────────────────────────────

describe('PARITY: the Home row counts from the sentence’s own fields (the screen and Home say one number)', () => {
  it('every number on the row appears in the server’s sentence, across every engine-shaped finding', () => {
    let checked = 0;
    for (const f of everyFinding()) {
      const l = line(f);
      const said = new Set(numbersIn(sentence(f)));
      // One declared exception: the trial card's title is the trial's own day-of-target
      // (D2-3's rule, unchanged), which the screen's title prints too.
      const onRow = [
        ...(l.eyebrow ? numbersIn(l.eyebrow) : []),
        ...(f.type === 'trial_response' ? [] : numbersIn(l.headline)),
        ...(l.count ? numbersIn(l.count) : []),
      ];
      // A MULTISET check: the row may say a number no more often than the sentence does, so
      // a line that prints this week's count where last week's belongs (7 and 7 for a
      // sentence's 7 and 2) cannot hide behind set membership.
      const budget = new Map<string, number>();
      for (const n of numbersIn(sentence(f))) budget.set(n, (budget.get(n) ?? 0) + 1);
      for (const n of onRow) {
        const left = budget.get(n) ?? 0;
        if (left === 0) throw new Error(`${f.type}: "${n}" is on the row (${JSON.stringify(l)}) more often than in the sentence: ${sentence(f)}`);
        budget.set(n, left - 1);
      }
      checked += 1;
    }
    expect(checked).toBeGreaterThan(400);
  });

  // CUL-2668 (row 3) moved the server's sentences onto the floor's words, so the row-2 exception
  // (a floor ask on the row over the server's earlier ask) is gone: every safety ask is the
  // sentence's own words, with no pair excepted.
  it('the ask is the sentence’s own words, verbatim, on every safety finding', () => {
    for (const f of everyFinding().filter((x) => x.priorityClass === 'safety')) {
      const ask = line(f).ask;
      expect(ask).not.toBeNull();
      expect([f.type, ask, sentence(f).includes(ask as string)]).toEqual([f.type, ask, true]);
    }
  });

  it('the photo read’s headline is the sentence’s own phrase (“possible …”) and its date the sentence’s own (local) day', () => {
    for (const f of redFlags()) {
      const l = line(f);
      const phrase = l.headline.replace(/ in (a )?\w+ photos?$/, '').toLowerCase();
      expect(sentence(f).toLowerCase()).toContain(phrase);
      expect(l.eyebrow).toMatch(/Sep 22$/);
    }
  });

  it('intake’s span is the sentence’s own words — it spells small counts out, so digits cannot check it', () => {
    for (const f of intakes().filter((i) => i.trigger === 'consecutive_low')) {
      expect(sentence(f)).toContain((line(f).count as string).toLowerCase());
    }
  });

  it('the recurrence counts the weeks its headline names, never "since <month>" (CUL-1217, BRK-3)', () => {
    // The engine's onset month is the first onset INSIDE its 56-day lookback, not the record's
    // first: "since August" undercounted a safety row and shrank as the window slid.
    for (const f of chronicities('vomit')) {
      expect(line(f).count).not.toMatch(/\bsince\b/);
      expect(line(f).count).toBe(`${f.episodeCount} ${f.episodeCount === 1 ? 'episode' : 'episodes'} in those weeks`);
    }
  });
});

// ── Roles: every number in its place ──────────────────────────────────────────
//
// Membership cannot see a swap (a rise read as flat when the prior slot prints the current
// count), so each type is also pinned with ALL-DISTINCT field values, where the only way to
// print the right string is to read the right field.

describe('ROLES: with every field distinct, each number comes from the field its words name', () => {
  const W = { type: 'symptom_worsening', priorityClass: 'safety', symptomType: 'vomit', currentCount: 7, priorCount: 2, currentDays: 5, priorDays: 3, windowDays: 9 } as const;
  const cases: [SignalFinding, string, string | null][] = [
    [{ ...W, trigger: 'more_days', tier: 'firm' }, 'Vomiting on 5 of the last 9 days', '3 days the week before'],
    [{ ...W, trigger: 'more_episodes', tier: 'firm' }, 'Vomiting on 5 of the last 9 days', '7 episodes, 2 the week before'],
    [{ ...W, trigger: 'more_days', tier: 'soft' }, 'Vomiting on 5 separate days this week', '3 days last week'],
    [{ ...W, trigger: 'more_episodes', tier: 'standard' }, 'Vomiting, 7 episodes this week', '2 last week'],
    [
      { type: 'symptom_chronicity', priorityClass: 'safety', symptomType: 'vomit', episodeCount: 14, spanDays: 40, activeWeeks: 5, symptomDays: 12, daysSinceLastEpisode: 1, firstOnsetIso: '2026-08-03T12:00:00Z', tier: 'firm', windowDays: 56 },
      'Vomiting in 5 of the last 8 weeks',
      '14 episodes in those weeks',
    ],
    [
      { type: 'symptom_chronicity', priorityClass: 'safety', symptomType: 'vomit', episodeCount: 14, spanDays: 40, activeWeeks: 5, episodeWeeks: 7, symptomDays: 12, daysSinceLastEpisode: 1, firstOnsetIso: '2026-08-03T12:00:00Z', tier: 'firm', windowDays: 56 },
      'Vomiting in 7 of the last 8 weeks',
      '14 episodes in those weeks',
    ],
    [{ type: 'reflection', priorityClass: 'insight', symptomType: 'vomit', currentCount: 3, priorCount: 5, direction: 'improving', windowDays: 14 }, 'Vomiting, week over week', '3 this week, 5 last week'],
    [timings('vomit')[0], 'Vomiting soon after meals', '9 of 10 timed episodes within 30 min of eating'],
    [timings('vomit')[2], 'Vomiting between 11pm and 3am', '5 of 8 timed episodes'],
    [timings('vomit')[4], 'Vomiting long after meals', '4 of 6 timed episodes, at least 6 hours after eating'],
    [{ ...correlations('vomit')[1] }, 'Vomiting after chicken', 'A tendency, compared across 9 days of logs'],
    [trialCard, 'Diet trial, day 21 of 56', '4 episodes of vomiting in the trial, 20 in the 49 days before, a longer stretch'],
    [burdens()[0], 'Vomiting on 3 days in a row', null],
    [burdens()[2], 'Vomiting on 4 days in a row', '7 times this week'],
    [burdens()[4], 'Vomiting, 5 times in the last 7 days', null],
    [burdens()[8], 'Vomiting on 3 days in a row this week', null],
    [intakes()[0], 'Eating less than usual', 'The last three days'],
    [{ ...intakes()[0], daysBelowBaseline: 2 }, 'Eating less than usual', 'The last two days'],
    [{ ...intakes()[0], daysBelowBaseline: 1 }, 'Eating less than usual', 'Today'],
  ];
  it.each(cases.map(([f, h, c]) => [f.type, f, h, c] as const))('%s', (_t, f, headline, count) => {
    const l = line(f);
    expect(l.headline).toBe(headline);
    expect(l.count).toBe(count);
    expect(l.headline).toBe(signalTitle(f, null));
  });
});

// ── The words ─────────────────────────────────────────────────────────────────

describe('the row’s words', () => {
  it('Nyx’s live Signal, as the mock draws it', () => {
    const [redFlag] = redFlags().filter((f) => f.incidentType === 'vomit' && f.flags.length === 1 && f.flags[0] === 'foreign_material');
    expect(line(redFlag)).toEqual({
      eyebrow: 'Photo read · Sep 22',
      headline: 'Possible foreign material in a vomit photo',
      count: null,
      ask: 'call your vet today', // CUL-2675 (a): a photo flag is the floor
    });
    const vomiting = chronicities('vomit').find((c) => c.episodeCount === 14 && c.tier === 'firm' && c.firstOnsetIso.startsWith('2026-08-01')) as SymptomChronicityFinding;
    expect(line(vomiting)).toEqual({
      eyebrow: null,
      headline: 'Vomiting in 5 of the last 8 weeks',
      count: '14 episodes in those weeks',
      ask: 'worth booking a vet visit',
    });
    expect(line(timings('vomit')[0])).toEqual({
      eyebrow: null,
      headline: 'Vomiting soon after meals',
      count: '9 of 10 timed episodes within 30 min of eating',
      ask: null,
    });
  });

  it('benign rows carry no ask (the PM’s ruling on CUL-1270, build call ii); every safety row carries one', () => {
    for (const f of everyFinding()) {
      if (f.priorityClass === 'safety') expect(line(f).ask).not.toBeNull();
      else expect(line(f).ask).toBeNull();
    }
  });

  it('the ask map covers every safety tier, and nothing else', () => {
    for (const f of everyFinding()) expect(signalHomeAsk(f) !== null).toBe(f.priorityClass === 'safety');
  });

  it('the density gate withholds the prior exactly as the sentence does (SR-4)', () => {
    const [withheld] = reflections('vomit').filter((r) => r.direction === 'improving' && r.density?.comparable === false);
    expect(line(withheld).count).toBe(`${withheld.currentCount} this week`);
    expect(sentence(withheld)).not.toMatch(/last week/);
  });

  it('a flat week says “about the same”, as its sentence does, never a prior the sentence omits', () => {
    const [flat] = reflections('vomit').filter((r) => r.direction === 'flat' && r.currentCount === 3);
    expect(line(flat).count).toBe('3 this week, about the same as last week');
  });

  it('no row line carries a direction word, a glyph or a percentage (S5; the title list)', () => {
    for (const f of everyFinding()) {
      const l = line(f);
      // One declared exception: a weight drop's headline says "down from", the spec's own words
      // between its two dated weights (CUL-1414). Nothing else on that row may.
      const headline = f.type === 'weight_loss' ? l.headline.replace(' lb on ', ' ').replace(', down from ', ' ') : l.headline;
      for (const text of [l.eyebrow, headline, l.count].filter((x): x is string => x != null)) {
        if (hasTitleVerdictWord(text)) throw new Error(`${f.type}: ${text}`);
        expect(text).not.toMatch(/!/);
      }
    }
  });

  it('the trial row keeps the sentence’s B-775 guard and its noun (pm-feature-review)', () => {
    // Day 21 against a 49-day baseline: ≥ 1.5×, so the fall is over-stated without the cue.
    expect(line(trialCard).count).toBe('4 episodes of vomiting in the trial, 20 in the 49 days before, a longer stretch');
    expect(sentence(trialCard)).toContain(', a longer stretch');
    const older = { ...trialCard, trialDayNumber: 40, trialWindowDays: 40 };
    expect(line(older).count).toBe('4 episodes of vomiting in the trial, 20 in the 49 days before');
    expect(sentence(older)).not.toContain('a longer stretch');
  });

  it('the cue is on the row exactly when the sentence carries it, at every trial day', () => {
    for (let day = 1; day <= 60; day++) {
      const f = { ...trialCard, trialDayNumber: day, trialWindowDays: day };
      expect((line(f).count as string).includes('a longer stretch')).toBe(sentence(f).includes('a longer stretch'));
    }
  });

  it('a dense worsening says “the week before” under “the last 7 days”, never “last week”', () => {
    for (const f of worsenings('vomit').filter((w) => w.tier === 'firm')) expect(line(f).count).not.toMatch(/last week/);
  });

  it('the conditional asks keep their verb', () => {
    const conditional = intakes().filter((i) => i.trigger !== 'refused_then_vomited');
    for (const f of [...conditional, ...worsenings('vomit').filter((w) => w.tier === 'soft')]) {
      expect(line(f).ask).toBe('worth keeping an eye on, and a word with your vet if it carries on');
    }
  });

  it('I5 (PR-30s): the refused-then-vomited row asks with I4’s tail and counts in the sentence’s own form', () => {
    const [two, three] = intakes().filter((i) => i.trigger === 'refused_then_vomited');
    expect(line(two).ask).toBe('worth mentioning to your vet');
    expect(line(two).count).toBe('On 2 days');
    expect(line(three).count).toBe('3 times, on 2 days');
    expect(line(two).headline).toBe('Vomited after a refused meal');
  });

  it('the refusal carries the sentence’s time anchor and the food it names', () => {
    const [refused, unnamed] = intakes().filter((i) => i.trigger === 'refused_normal_food');
    expect(line(refused).count).toBe('Kibble, just now');
    expect(line(unnamed).count).toBe('Just now');
  });

  it('CUL-1195: the empty-stomach row names the refused-bowl subset beside its count, and nothing at zero', () => {
    const [, , , , empty] = timings('vomit') as [unknown, unknown, unknown, unknown, EmptyStomachTimingFinding];
    expect(line({ ...empty, longAfterRefusalCount: 3 }).count).toBe(
      '4 of 6 timed episodes, at least 6 hours after eating; 3 followed a refused meal',
    );
    expect(line({ ...empty, longAfterRefusalCount: 0 }).count).not.toMatch(/refus/);
    expect(line(empty).count).not.toMatch(/refus/);
    // A malformed cache never prints more refusals than long episodes.
    expect(line({ ...empty, longAfterRefusalCount: 9 }).count).toContain('; 4 followed a refused meal');
    expect(line({ ...empty, longAfterRefusalCount: Number.NaN }).count).not.toMatch(/refus/);
    expect(line({ ...empty, longAfterRefusalCount: -2 }).count).not.toMatch(/refus/);
  });

  it('the stand-down marker is not a row', () => {
    expect(
      signalHomeLine({
        type: 'stood_down',
        priorityClass: 'insight',
        symptomType: 'vomit',
        recencyDays: 9,
        tier: 'standard',
        lastEpisodeIso: '2026-09-01T00:00:00Z',
        stoodDownAt: '2026-09-10T00:00:00Z',
        formerRank: 0,
      }),
    ).toBeNull();
  });

  // CUL-1218 (G10 extended): the engine emits `gap_shortening`; this build has no title for
  // it, so there is no row — never a door headlined "Signal".
  it('a type with no title rule is not a row', () => {
    expect(signalHomeLine({ type: 'gap_shortening', priorityClass: 'insight', symptomType: 'vomit' } as never)).toBeNull();
  });
});

describe('the spoken label', () => {
  it('says every line, the eyebrow’s dot as a comma, and the ask with a capital', () => {
    const [redFlag] = redFlags();
    expect(signalHomeLabel(line(redFlag))).toBe('Photo read, Sep 22. Possible blood in a vomit photo. Call your vet today.');
  });

  it('every safety row speaks its ask — never behind a tap, for any reader', () => {
    for (const f of everyFinding().filter((x) => x.priorityClass === 'safety')) {
      expect(signalHomeLabel(line(f))).toContain(askStandalone(line(f).ask as string));
    }
  });
});

// CUL-1499: the timing row draws the two-count compare, never a lane, so the line under it
// must carry what the compare cannot: every episode (the untimed ones are the gap) and the
// window the engine counted.
describe('the timing row: the compare and its denominator line', () => {
  it('names the timed, the total and the window, each from the field its words name', () => {
    const post = { ...(timings('vomit')[0] as PostprandialTimingFinding), rapidCount: 8, eligibleCount: 9, totalEpisodes: 12, windowDays: 60 };
    expect(timingRowDenominatorLine(post)).toBe('9 timed of 12 episodes · last 60 days');
    const clock = { ...(timings('vomit')[2] as TimeOfDayClusteringFinding), eligibleCount: 1, totalEpisodes: 1, windowDays: 56 };
    expect(timingRowDenominatorLine(clock)).toBe('1 timed of 1 episode · last 56 days');
  });

  it('is null for every type the row does not draw a timing compare for', () => {
    for (const f of everyFinding().filter((x) => !isTimingFinding(x))) expect(timingRowDenominatorLine(f)).toBeNull();
  });

  it('the compare partitions the timed episodes: its two counts add up to the line’s timed number', () => {
    for (const f of everyFinding().filter(isTimingFinding)) {
      const [inside, later] = timingCompareRows(f);
      expect(inside.count + later.count).toBe(f.eligibleCount);
      expect(timingRowDenominatorLine(f)).toContain(`${f.eligibleCount} timed of `);
    }
  });
});
