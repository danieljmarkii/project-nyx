// The env boundary: `lib/rundown` reaches `lib/supabase` through the analytics chain,
// and that module throws at IMPORT when the anon key is unset. Nothing under test
// calls it — `buildWorthRaising` is pure and takes every input — so a bare stub is
// enough. Declared before the imports because `jest.mock` is hoisted anyway, and
// writing it here keeps the reason next to the thing it explains.
jest.mock('./supabase', () => ({ supabase: {} }));

import * as fs from 'fs';
import * as path from 'path';

import {
  buildWorthRaising,
  INTAKE_TRIGGER_ORDER,
  getReadyIntakeDeclines,
  localIntakeDeclines,
  WORTH_RAISING_CAP,
} from './getReady';
import { allFromBefore, atTheClock } from './worthRaisingCarry';
import { detectIntakeDecline } from './analytics';
import { intakeDeclineFacts } from './dietTrialFacts';
import { visitIntakeDeclines } from './getReadyIntake';
import { FLOOR_ASK } from './incidentAskWords';
import { rundownToPlainText } from './rundown';
import { medHistoryCutoffMs } from './rundown';
import { visibleFindings } from './signalVisible';
import type { AnalyticsMeal, IntakeDeclineFlag } from './analytics';
import type { WorthRaisingInput } from './getReady';
import type { CachedFinding, IntakeDeclineFinding, SignalFinding } from './signal';
import type { Rundown, RundownTile } from './rundown';
import type { MedicationCourse, MedicationCourseEnd } from './medicationHistory';
import { resolveTrialStrip } from './dietTrialCard';
import type { TrialStripModel } from './dietTrialCard';
import type { TrialScreenTrial } from './trialScreenModel';

// "Worth raising" — the quoting rules, the cap, and the two never-say invariants
// (CUL-903 VV-5; spec §7 AC 5).
//
// The subject here is not "does it render a list". It is the four things AC 5 makes
// this module answerable for: every row is a VERBATIM quote of a sentence the app
// already states, a safety finding leads and is never capped away, a quiet record
// gets no section at all, and no row turns a decline into a taste.

const DAY = 86_400_000;
// C-29 on the TIME axis: anchored to the clock rather than to an absolute date, so
// the 12-month course window is measured from the run rather than from a literal that
// ages into a different answer on a calendar boundary.
const NOW = Date.now();

/** The drug-name cache, so a dose-derived course can be named (`resolveCourseName`). */
const NAMES = new Map([['item-x', { generic: null, brand: 'Cerenia' }]]);

const weighIn = (daysAgo: number) => ({
  weightKg: 4.1,
  occurredAt: new Date(NOW - daysAgo * DAY).toISOString(),
});

function tile(over: Partial<RundownTile> = {}): RundownTile {
  return { key: 'weight', label: 'Weight', value: '4.0–4.2 kg', tap: null, ...over };
}

/**
 * The QUIET default, and it is shaped the way `buildRundown` actually produces one
 * (C-35: a fixture production cannot create is green over nothing).
 *
 * Specifically the weight half: a tile whose value is a RANGE always comes with
 * readings behind it, and `empty` is set on exactly the branch that reads "No
 * weigh-ins logged". The first cut of this file paired a range with `weighIns: []`,
 * a combination the builder cannot emit — and it silently added a weight row to
 * every case in the file, which is how the module's own gate turned out to be
 * asking the readings while printing the tile.
 */
function rundown(over: Partial<Rundown> = {}): Rundown {
  return {
    petName: 'Mochi',
    generatedAtMs: NOW,
    tiles: [tile()],
    pastMedications: [],
    facts: {
      courses: [],
      medItemNames: NAMES,
      lastVisitAt: null,
      weighIns: [{ weightKg: 4.1, occurredAt: new Date(NOW - 5 * DAY).toISOString() }],
    },
    ...over,
  };
}

function finding(over: Partial<CachedFinding> & { text: string; rank: number }): CachedFinding {
  return {
    rank: over.rank,
    text: over.text,
    finding:
      over.finding ??
      ({
        // A FLAT week (CUL-1216): a falling vomit pair is withheld beside an intake decline,
        // and these fixtures sit beside one to test ORDER and the CAP, not that rule — which
        // has its own case below ('a falling vomit week beside an intake decline').
        type: 'reflection',
        priorityClass: 'insight',
        symptomType: 'vomit',
        currentCount: 2,
        priorCount: 2,
        direction: 'flat',
        windowDays: 30,
      } satisfies SignalFinding),
  };
}

const SAFETY = {
  type: 'intake_decline',
  priorityClass: 'safety',
  trigger: 'consecutive_low',
  species: 'cat',
  // 1, never 3: `daysBelowBaseline` is the species constant on both the phone and the
  // server (cat 1, dog 2). This fixture said 3 until CUL-950 — a shape the detector
  // cannot emit for a cat, which is what C-35 forbids.
  daysBelowBaseline: 1,
  refusedFoodLabel: null,
  ratedMealsConsidered: 8,
} satisfies SignalFinding;

// ── Intake fixtures built by the REAL detector (CUL-950) ──────────────────────────
//
// C-35: a fixture shaped unlike production is green over nothing. So the device's
// declines are not hand-written here — they are what `detectIntakeDecline` returns
// over a meal record, turned into facts by the loader's own `intakeDeclineFacts`.
// The Signal's side is the SAME detector run at an EARLIER clock over an EARLIER
// record, which is exactly how the two come apart in production: Get ready reads a
// cache written before the owner's latest logs (AC 4 never refreshes it).
//
// The detector buckets days by UTC date, so the clock is pinned to UTC noon of the
// run's own day (C-29: anchored to the clock, never to a literal) and every meal sits
// between 08:00 and 11:00 UTC — the same answer in every CI timezone.
const HOUR = 3_600_000;
const DETECT_NOW = Math.floor(NOW / DAY) * DAY + 12 * HOUR;
const CACHE_NOW = DETECT_NOW - DAY; // the cache was written yesterday at noon

const CHICKEN = { id: 'f-chicken', label: 'Purina Chicken Pâté' };
const SALMON = { id: 'f-salmon', label: 'Purina Salmon Loaf' };

function meal(
  daysAgo: number,
  hourUtc: number,
  food: { id: string; label: string | null },
  intakeRating: 'all' | 'most' | 'some' | 'picked' | 'refused',
): AnalyticsMeal {
  return {
    ms: DETECT_NOW - 12 * HOUR - daysAgo * DAY + hourUtc * HOUR,
    foodItemId: food.id,
    foodLabel: food.label,
    foodType: 'meal',
    primaryProtein: null,
    intakeRating,
  };
}

/**
 * Ten days of a cat finishing both of her foods — the baseline a decline departs from.
 * `chicken` lets one record carry the food under a different label on the device,
 * the way a stale food cache or a rename leaves it.
 */
function baseline(chicken: { id: string; label: string | null } = CHICKEN): AnalyticsMeal[] {
  return Array.from({ length: 10 }, (_, i) => [
    meal(i + 3, 8, chicken, 'all'),
    meal(i + 3, 10, SALMON, 'all'),
  ]).flat();
}

function detect(meals: AnalyticsMeal[], nowMs: number, ateWellYesterday = true): IntakeDeclineFlag[] {
  // A third food eaten well 23 hours before each read: a day past her last good meal the not-eating
  // floor (CUL-2394) replaces the eating-less card these fixtures are about.
  const ateWell: AnalyticsMeal = {
    ms: nowMs - 23 * HOUR, foodItemId: 'f-rabbit', foodLabel: 'Rabbit Stew', foodType: 'meal', primaryProtein: null, intakeRating: 'all',
  };
  const result = detectIntakeDecline({
    species: 'cat',
    nowMs,
    meals: ateWellYesterday ? [...meals, ateWell] : meals,
    freeFedSpans: [],
    // The fixture's days are UTC days (`hourUtc`), so the detector's are too, in every zone CI runs.
    timeZone: 'UTC',
  });
  return result.status === 'watch' ? result.flags : [];
}

/**
 * The server's cached findings for these flags: the engine's rank order (an outright
 * refusal leads a consecutive-low — `rankFindings`), and the template's sentence
 * (`generate-signal/phrasing.ts` `templateIntakeDecline`, mirrored — the app's
 * type-check does not reach `supabase/functions`). The merge never reads this text;
 * it is here so the verbatim assertions quote a real Signal sentence.
 *
 * NARROWER THAN THE TEMPLATE, and loudly so (C-36): it mirrors only the one-day span
 * ("today"), because every fixture here is a cat and a cat's `daysBelowBaseline` is
 * always 1. The template's "the last N days" branch is not mirrored; a fixture that
 * reaches it throws here rather than going green over a sentence production never
 * writes.
 */
function signalFrom(flags: IntakeDeclineFlag[], pet = 'Mochi'): CachedFinding[] {
  if (flags.some((f) => f.trigger === 'consecutive_low' && f.daysBelowBaseline > 1)) {
    throw new Error('signalFrom mirrors only the one-day span; extend it before using a multi-day fixture');
  }
  const serverOrder = [...flags].sort(
    (a, b) => (a.trigger === 'refused_normal_food' ? 0 : 1) - (b.trigger === 'refused_normal_food' ? 0 : 1),
  );
  return serverOrder.map((f, i) => ({
    rank: i,
    text:
      f.trigger === 'refused_normal_food'
        ? `${pet} just turned down ${f.refusedFoodLabel ?? 'a food they usually finish'}, which ${pet} normally eats — worth keeping an eye on, and a word with your vet if it carries on.`
        : f.allRefused === true
          ? `${pet} refused every meal you rated today — worth keeping an eye on, and a word with your vet if it carries on.`
          : `${pet} has eaten less than usual today — worth keeping an eye on, and a word with your vet if it carries on.`,
    finding: {
      type: 'intake_decline',
      priorityClass: 'safety',
      trigger: f.trigger,
      species: 'cat',
      daysBelowBaseline: f.daysBelowBaseline,
      refusedFoodLabel: f.refusedFoodLabel,
      ratedMealsConsidered: f.ratedMealsConsidered,
      ...(f.allRefused === undefined ? {} : { allRefused: f.allRefused }),
    },
  }));
}

/** A cat that ate little today, and nothing else: `[consecutive_low]`. */
function catLowFlag(): IntakeDeclineFlag {
  const flags = detect(
    [...baseline(), meal(0, 8, SALMON, 'picked'), meal(0, 10, SALMON, 'picked')],
    DETECT_NOW,
  );
  expect(flags.map((f) => f.trigger)).toEqual(['consecutive_low']);
  return flags[0];
}

function input(over: Partial<WorthRaisingInput> = {}): WorthRaisingInput {
  return {
    findings: [],
    withholdFallingVomit: false,
    // No trial anchor: the cache's stamp and the running trial are unknown (CUL-1364's
    // cases set both).
    signalAnchor: { generatedAt: null, trial: null },
    // The redesign off: no Signal screen to quote (CUL-1570's cases set it).
    screenSentences: new Map(),
    trialStrip: null,
    trialScreen: null,
    // No oral-route read answered (CUL-1342's lane is `trialRecheck.test.ts`'s to prove).
    trialFacts: { status: 'unknown' },
    trialResponseCounts: null,
    intakeDecline: [],
    intakeUnavailable: false,
    rundown: rundown(),
    nowMs: NOW,
    ...over,
  };
}

/**
 * A course the way `deriveMedicationCourses` can actually emit one INTO
 * `splitPastCourses().shown` — which is narrower than it looks, and the narrowness is
 * the whole of the course row's design (C-35).
 *
 * `shown` excludes active courses, and for a REGIMEN `end.kind === 'ended'` ⟺
 * `status ∈ {completed, stopped}` ⟺ `!isActive`. So a shown regimen ALWAYS carries an
 * owner-recorded end, and the first cut's fixture — `source: 'regimen'`, `isActive:
 * false`, `end: {kind:'none'}` — is a combination the derivation cannot produce. Two
 * tests were green over it while the production row rendered for nobody.
 *
 * A dose-derived course is the only thing the H1 register can ever show as "No end
 * recorded", so that is what this builds.
 */
function course(over: Partial<MedicationCourse> = {}): MedicationCourse {
  const lastDose = new Date(NOW - 7 * DAY).toISOString();
  return {
    key: 'item:item-x',
    source: 'doses',
    regimenId: null,
    medicationItemId: 'item-x',
    drugName: null,
    isActive: false,
    tally: { given: 9, partial: 0, missed: 0, refused: 0, unrated: 0 },
    dosesLogged: 9,
    firstDoseIso: new Date(NOW - 40 * DAY).toISOString(),
    lastDoseIso: lastDose,
    firstDoseDay: new Date(NOW - 40 * DAY).toISOString().slice(0, 10),
    lastDoseDay: lastDose.slice(0, 10),
    startedAt: new Date(NOW - 40 * DAY).toISOString().slice(0, 10),
    dosesPerDay: null,
    scheduleNotes: null,
    route: null,
    doseAmount: null,
    plannedDoses: null,
    targetDurationDays: null,
    runDays: null,
    // The REAL union member. The first cut wrote `{ kind: 'no_end_recorded' }` behind
    // an `as`, which is not a member at all — `end.kind !== 'ended'` happened to be
    // true for it, so the test passed over a shape `deriveMedicationCourses` cannot
    // produce. The cast is what hid it; `satisfies` is what would not have.
    end: { kind: 'none', lastDoseIso: lastDose } satisfies MedicationCourseEnd,
    ...over,
  };
}

describe('a row is a QUOTE, never a new claim', () => {
  it("renders the Signal's phrased sentence character-for-character", () => {
    const text = 'Mochi has finished 2 of 8 meals since Sunday.';
    const { rows } = buildWorthRaising(input({ findings: [finding({ text, rank: 1 })] }));
    expect(rows).toHaveLength(1);
    // Not `toContain`, not a regex: the Change Contract's count-anchored sentence is
    // the unit, and re-wrapping it — "The overnight pattern — …" — would be this
    // module making a claim the engine did not.
    expect(rows[0].text).toBe(text);
    expect(rows[0].sourceLabel).toBe('from the Signal');
  });

  it('leaves out a request to weigh again: it asks the owner, not the vet (CUL-3463)', () => {
    const recheck = { rank: 0, text: 'Weigh again', finding: { type: 'weight_recheck', priorityClass: 'insight' } } as unknown as CachedFinding;
    const { rows } = buildWorthRaising(input({ findings: [recheck, finding({ text: 'kept', rank: 1 })] }));
    expect(rows.map((r) => r.text)).toEqual(['kept']);
  });

  it("quotes the trial strip's own header and line, not a re-phrasing", () => {
    const strip: TrialStripModel = {
      header: 'Diet trial · day 23 of 56',
      line: 'Hydrolyzed · ends Oct 12 · 41 of 48 meals finished',
      progressFraction: 0.41,
      trialResponseLine: null,
      cardLine: null,
    };
    const { rows } = buildWorthRaising(input({ trialStrip: strip }));
    expect(rows[0].text).toBe(strip.header);
    expect(rows[0].detail).toBe(strip.line);
  });

  it("quotes the course's H1 register — silence reads 'No end recorded', never 'completed'", () => {
    const { rows } = buildWorthRaising(
      input({ rundown: rundown({ facts: { courses: [course()], medItemNames: NAMES, lastVisitAt: null, weighIns: [weighIn(5)] } }) }),
    );
    expect(rows[0].text).toContain('Cerenia');
    expect(rows[0].text).toContain('9 doses');
    expect(rows[0].detail).toBe('No end recorded');
    expect(rows[0].sourceLabel).toBe('from the course');
  });

  it('never raises a course the owner DID end — that question is answered', () => {
    // A REGIMEN, because only a regimen can carry an ending: `end.kind === 'ended'` is
    // constructed from `status ∈ {completed, stopped}`, and a dose-derived course has no
    // status at all. This is the shape `splitPastCourses().shown` is mostly full of.
    const ended = course({
      key: 'r1',
      source: 'regimen',
      regimenId: 'r1',
      drugName: 'Prednisolone',
      medicationItemId: null,
      end: {
        kind: 'ended',
        status: 'completed',
        endedAt: new Date(NOW - 5 * DAY).toISOString().slice(0, 10),
      } satisfies MedicationCourseEnd,
    });
    const { rows } = buildWorthRaising(
      input({ rundown: rundown({ facts: { courses: [ended], medItemNames: NAMES, lastVisitAt: null, weighIns: [weighIn(5)] } }) }),
    );
    expect(rows).toHaveLength(0);
  });
});

describe('a safety finding leads, and is never capped away', () => {
  it('puts a safety finding above a benign one the engine ranked higher', () => {
    // The engine already ranks safety first, so this only diverges if it ever did
    // not — and AC 5's "a safety finding leads" is the requirement that wins there.
    const { rows } = buildWorthRaising(
      input({
        findings: [
          finding({ text: 'A benign observation.', rank: 1 }),
          finding({ text: 'Mochi has finished 2 of 8 meals since Sunday.', rank: 2, finding: SAFETY }),
        ],
      }),
    );
    expect(rows[0].text).toBe('Mochi has finished 2 of 8 meals since Sunday.');
    expect(rows[0].isSafety).toBe(true);
  });

  it('renders SIX safety findings even though the cap is four', () => {
    // Principle 3: safety insights "always lead and are never dropped to honor a
    // layout cap". The Signal's findings are unbounded server-side, so this is
    // reachable rather than theoretical.
    const six = Array.from({ length: 6 }, (_, i) =>
      finding({ text: `Safety ${i}.`, rank: i + 1, finding: SAFETY }),
    );
    const { rows } = buildWorthRaising(input({ findings: six }));
    expect(rows.filter((r) => r.isSafety)).toHaveLength(6);
    expect(rows.length).toBeGreaterThan(WORTH_RAISING_CAP);
  });

  it('caps the OPTIONAL rows at four', () => {
    const benign = Array.from({ length: 9 }, (_, i) => finding({ text: `Benign ${i}.`, rank: i + 1 }));
    const { rows } = buildWorthRaising(input({ findings: benign }));
    expect(rows).toHaveLength(WORTH_RAISING_CAP);
  });

  // CUL-3637: a calm trial takes one of the four, so a rise ranked last was cut.
  it.each([['trial_response', 'more_during_trial'], ['trial_response', undefined], ['gap_shortening', undefined]])(
    'never cuts a rise (%s, %s), and still cuts everything else',
    (type, comparisonDirection) => {
      const benign = Array.from({ length: 5 }, (_, i) => finding({ text: `Benign ${i}.`, rank: i + 1 }));
      const of = (direction: string | undefined) => finding({
        text: 'RISE', rank: 9,
        finding: { type, priorityClass: 'insight', comparisonDirection: direction, trialDayNumber: 10, pooledTrialCount: direction === 'fewer_during_trial' ? 1 : 7, pooledBaselineCount: direction === 'fewer_during_trial' ? 10 : 0 } as never,
      });
      const texts = buildWorthRaising(input({ findings: [...benign, of(comparisonDirection)] })).rows.map((r) => r.text);
      expect(texts).toEqual(['Benign 0.', 'Benign 1.', 'Benign 2.', 'Benign 3.', 'RISE']);
      if (type === 'trial_response') {
        expect(buildWorthRaising(input({ findings: [...benign, of('fewer_during_trial')] })).rows).toHaveLength(WORTH_RAISING_CAP);
      }
    },
  );

  it.each([['14 against 3', 14, 3, true], ['9 against 10, more a day', 9, 10, true], ['1 against 10', 1, 10, false], ['a lost count', undefined, 3, true]])(
    'a trial pair whose direction was lost is judged by its counts: %s',
    (_n, trialCount, baselineCount, kept) => {
      const benign = Array.from({ length: 5 }, (_, i) => finding({ text: `Benign ${i}.`, rank: i + 1 }));
      const pair = finding({ text: 'PAIR', rank: 9, finding: {
        type: 'trial_response', priorityClass: 'insight', trialDayNumber: 10, baselineWindowDays: 49, pooledTrialCount: trialCount, pooledBaselineCount: baselineCount,
      } as never });
      expect(buildWorthRaising(input({ findings: [...benign, pair] })).rows.some((r) => r.text === 'PAIR')).toBe(kept);
    },
  );

  it('keeps the trial above a crowd of benign Signal findings', () => {
    // The case this ordering exists for: a wedge owner at a RECHECK for the trial,
    // whose Signal happens to carry four benign findings. Signal-first would render
    // four symptom sentences and never mention the trial — at the appointment the
    // trial is the subject of.
    const benign = Array.from({ length: 4 }, (_, i) => finding({ text: `Benign ${i}.`, rank: i + 1 }));
    const strip: TrialStripModel = {
      header: 'Diet trial · day 23 of 56',
      line: null,
      progressFraction: 0.41,
      trialResponseLine: null,
      cardLine: null,
    };
    const { rows } = buildWorthRaising(input({ findings: benign, trialStrip: strip }));
    expect(rows.map((r) => r.source)).toContain('trial');
    expect(rows[0].source).toBe('trial');
  });
});

describe('the adversarial counterexample the issue names', () => {
  // "a record with a stood-down chronicity card AND a fresh intake decline → the
  // decline leads, the stood-down card is quoted in its own stand-down wording, no
  // count is re-derived, no row says picky."
  const STOOD_DOWN = {
    type: 'stood_down',
    priorityClass: 'insight',
    symptomType: 'vomit',
    recencyDays: 14,
    tier: 'standard',
    lastEpisodeIso: new Date(NOW - 20 * DAY).toISOString(),
    // Minted YESTERDAY, so `stoodDownExpired` (seven days) cannot quietly remove this
    // row and make the assertion below true for the wrong reason.
    stoodDownAt: new Date(NOW - 1 * DAY).toISOString(),
    formerRank: 2,
  } satisfies SignalFinding;

  const standDownText = 'No vomiting logged for Mochi in 14 days.';
  const declineText = 'Mochi has finished 2 of 8 meals since Sunday.';

  const built = () =>
    buildWorthRaising(
      input({
        findings: [
          finding({ text: standDownText, rank: 1, finding: STOOD_DOWN }),
          finding({ text: declineText, rank: 2, finding: SAFETY }),
        ],
      }),
    );

  it('the decline leads', () => {
    expect(built().rows[0].text).toBe(declineText);
  });

  it("the stood-down card is quoted in its own stand-down wording", () => {
    const standDown = built().rows.find((r) => r.text === standDownText);
    expect(standDown).toBeDefined();
    expect(standDown?.text).toBe(standDownText);
  });

  it('no row says picky, fussy or preference', () => {
    for (const row of built().rows) {
      expect(row.text).not.toMatch(/picky|fussy|preference/i);
    }
  });
});

describe('the preference screen — and its deliberate asymmetry', () => {
  it('refuses a COMPOSED row that turns a decline into a taste', () => {
    // Owner free-text reaches a composed row through the drug name. Dropping it is
    // safe here and only here: an assembled row is never a safety statement.
    const named = course({ drugName: 'Picky-Chew' });
    const { rows } = buildWorthRaising(
      input({ rundown: rundown({ facts: { courses: [named], medItemNames: NAMES, lastVisitAt: null, weighIns: [weighIn(5)] } }) }),
    );
    expect(rows).toHaveLength(0);
  });

  it('does NOT edit or drop a QUOTED Signal sentence, even one carrying the word', () => {
    // The asymmetry is the whole design. AC 5 requires the Signal verbatim, and a
    // silent drop here could remove a SAFETY statement from the list — the one
    // outcome this module may not cause. A bad Signal string is a bug in
    // `generate-signal/phrasing.ts`, and that is where it gets fixed.
    const text = 'Mochi has been picky about 3 of 8 meals.';
    const { rows } = buildWorthRaising(
      input({ findings: [finding({ text, rank: 1, finding: SAFETY })] }),
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].text).toBe(text);
  });
});

describe('a quiet record gets NO section — and a failed read is not a quiet record', () => {
  it('renders no rows at all when nothing is standing', () => {
    const { rows, signalUnavailable } = buildWorthRaising(input({ findings: [] }));
    expect(rows).toEqual([]);
    expect(signalUnavailable).toBe(false);
  });

  it('flags an unreadable Signal cache rather than reporting an empty one', () => {
    // `null` is "we could not look"; `[]` is "nothing standing". An owner who cannot
    // tell them apart reads the first as the second and walks into the room reassured.
    const { signalUnavailable } = buildWorthRaising(input({ findings: null }));
    expect(signalUnavailable).toBe(true);
  });

  it('still builds the LOCAL rows when the Signal could not be read', () => {
    // Offline, everything but the Signal came from SQLite and is complete.
    const strip: TrialStripModel = {
      header: 'Diet trial · day 23 of 56',
      line: null,
      progressFraction: 0.41,
      trialResponseLine: null,
      cardLine: null,
    };
    const { rows, signalUnavailable } = buildWorthRaising(input({ findings: null, trialStrip: strip }));
    expect(signalUnavailable).toBe(true);
    expect(rows.map((r) => r.source)).toEqual(['trial']);
  });
});

describe('the weight gap — a DATE, never an invented duration', () => {
  it("raises 'No weigh-ins logged' — the rundown's own sentence — when there are none", () => {
    const { rows } = buildWorthRaising(
      input({ rundown: rundown({ tiles: [tile({ value: 'No weigh-ins logged', empty: true })] }) }),
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].text).toBe('No weigh-ins logged');
    expect(rows[0].detail).toBeNull();
  });

  it('raises the gap when the vet’s own number is still the newest one', () => {
    const lastVisitAt = new Date(NOW - 30 * DAY).toISOString().slice(0, 10);
    const { rows } = buildWorthRaising(
      input({
        rundown: rundown({
          facts: { courses: [], medItemNames: NAMES, lastVisitAt, weighIns: [weighIn(60)] },
        }),
      }),
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].source).toBe('weight');
    // THE CLAIM leads and the range supports it: read aloud, item four of *Worth
    // raising* used to be "4.0–4.2 kg", a range over up to sixty readings, with the
    // actual thing worth raising in fine print underneath.
    expect(rows[0].text).toContain('Last weighed');
    expect(rows[0].text).toContain('before the last visit');
    expect(rows[0].detail).toContain('4.0–4.2 kg');
  });

  it('stays silent when the pet HAS been weighed since the last visit', () => {
    const lastVisitAt = new Date(NOW - 30 * DAY).toISOString().slice(0, 10);
    const { rows } = buildWorthRaising(
      input({
        rundown: rundown({
          facts: { courses: [], medItemNames: NAMES, lastVisitAt, weighIns: [weighIn(10)] },
        }),
      }),
    );
    expect(rows).toHaveLength(0);
  });

  it('states no DURATION anywhere — a duration would inherit a window this page never opened', () => {
    const lastVisitAt = new Date(NOW - 30 * DAY).toISOString().slice(0, 10);
    const { rows } = buildWorthRaising(
      input({
        rundown: rundown({
          facts: { courses: [], medItemNames: NAMES, lastVisitAt, weighIns: [weighIn(94)] },
        }),
      }),
    );
    const printed = `${rows[0].text} ${rows[0].detail ?? ''}`;
    // C-19: a record-anchored date is free; "no weigh-in in 94 days" is a duration,
    // and there is no constant in this app that says how long is too long.
    expect(printed).not.toMatch(/\b\d+\s*(days?|weeks?|months?)\b/i);
  });

  it('under-fires rather than over-claiming when there is no prior visit', () => {
    // Gate 2 is answered against the record, and a first-time owner has no visit for
    // it to be answered against. Silence is the direction this page may be wrong in.
    const { rows } = buildWorthRaising(
      input({
        rundown: rundown({
          facts: { courses: [], medItemNames: NAMES, lastVisitAt: null, weighIns: [weighIn(400)] },
        }),
      }),
    );
    expect(rows).toHaveLength(0);
  });
});

describe('the B-789 suppression is inherited, not re-derived', () => {
  // Only the three fields the suppression switches on are asserted; the rest of
  // `TrialResponseFinding` is carried as the real shape requires it.
  const TRIAL_RESPONSE = {
    type: 'trial_response',
    priorityClass: 'insight',
    comparisonDirection: 'fewer_during_trial',
  } as unknown as SignalFinding;

  const reassuring = finding({ text: 'Vomiting: 0 in the trial’s 20 days · 20 in the 7 weeks before.', rank: 1, finding: TRIAL_RESPONSE });

  it('withholds the reassuring trial card over a not-eating record, exactly as Home does', () => {
    // The hazard: a cat refusing the prescribed diet from day 1 has uniform-low
    // intake, so the relative-decline detector never fires. Home withholds this
    // sentence; re-deriving "the leading findings" here would bring it back as a
    // thing to RAISE WITH A VET, over a starving cat.
    const { rows } = buildWorthRaising(input({ findings: [reassuring], withholdFallingVomit: true }));
    expect(rows).toHaveLength(0);
  });

  it('lets it through when the record shows no refusal', () => {
    const { rows } = buildWorthRaising(input({ findings: [reassuring], withholdFallingVomit: false }));
    expect(rows).toHaveLength(1);
  });

  // CUL-1216 (BRK-6): the same register now takes every falling vomit pair, and the Signal's
  // own intake decline is a register on its own — a pet with no trial has no other.
  it('a falling vomit week beside an intake decline is not raised with the vet; the flat week is', () => {
    const falling = finding({
      text: 'Mochi vomited 2 times this week, down from 5 the week before.',
      rank: 1,
      finding: { type: 'reflection', priorityClass: 'insight', symptomType: 'vomit', currentCount: 2, priorCount: 5, direction: 'improving', windowDays: 14 },
    });
    const flat = finding({ text: 'Mochi vomited 2 times this week, about the same.', rank: 2 });
    const decline = finding({ text: 'Mochi has finished 2 of 6 meals rated since Tuesday.', rank: 0, finding: SAFETY });
    const texts = buildWorthRaising(input({ findings: [decline, falling, flat], withholdFallingVomit: false })).rows.map((r) => r.text);
    expect(texts).not.toContain(falling.text);
    expect(texts).toContain(flat.text);
    // Without the decline and with the pet eating, the falling week is raised as before.
    const eating = buildWorthRaising(input({ findings: [falling], withholdFallingVomit: false })).rows.map((r) => r.text);
    expect(eating).toContain(falling.text);
  });

  // CUL-1972: an eating check that did not answer is not an eating pet. The module
  // withholds on its own, whatever the caller computed, and says the check is missing.
  // Mutation-proven: dropping `|| input.intakeUnavailable` from `buildSignalRows` reds
  // the first case; dropping the output field reds the second.
  it('an eating check that did not answer withholds the falling pair, whatever the caller passed', () => {
    const falling = finding({
      text: 'Mochi vomited 2 times this week, down from 5 the week before.',
      rank: 1,
      finding: { type: 'reflection', priorityClass: 'insight', symptomType: 'vomit', currentCount: 2, priorCount: 5, direction: 'improving', windowDays: 14 },
    });
    const flat = finding({ text: 'Mochi vomited 2 times this week, about the same.', rank: 2 });
    const unknown = buildWorthRaising(
      input({ findings: [reassuring, falling, flat], withholdFallingVomit: false, intakeUnavailable: true }),
    ).rows.map((r) => r.text);
    expect(unknown).not.toContain(reassuring.text);
    expect(unknown).not.toContain(falling.text);
    expect(unknown).toContain(flat.text);
  });

  it('an answered-empty Signal beside an unanswered eating check is never the quiet record', () => {
    // The worst instance on the issue: no rows at all, and before this the page read
    // as a calm record with no gap line, because the gap line named only the Signal.
    const out = buildWorthRaising(input({ findings: [], intakeUnavailable: true }));
    expect(out.rows).toHaveLength(0);
    expect(out.signalUnavailable).toBe(false);
    expect(out.intakeUnavailable).toBe(true);
    // And an answered check is not a gap.
    expect(buildWorthRaising(input({ findings: [] })).intakeUnavailable).toBe(false);
  });
});

// ── The adversarial pass's findings, each pinned (CUL-903, 2026-09-11) ────────────

describe('the ordering keeps the Signal band above the two weakest rows', () => {
  it('does not cap an Established correlation off the page to make room for a weight date', () => {
    // The measured case: a wedge owner's record with a trial, an unterminated course
    // and a weight gap. The first ordering gave three of four optional slots to the
    // trial, the course and the weight, leaving ONE for the whole insight band — and a
    // stand-down marker ranks at the top of that band, so the app's single most
    // actionable sentence did not reach the page read aloud in the exam room.
    const standDown = finding({
      text: 'No vomiting logged for Mochi in 14 days.',
      rank: 1,
      finding: {
        type: 'stood_down',
        priorityClass: 'insight',
        symptomType: 'vomit',
        recencyDays: 14,
        tier: 'standard',
        lastEpisodeIso: new Date(NOW - 20 * DAY).toISOString(),
        stoodDownAt: new Date(NOW - 1 * DAY).toISOString(),
        formerRank: 1,
      } satisfies SignalFinding,
    });
    const correlation = finding({
      text: 'Chicken shows up before Mochi’s vomiting — 7 of 9 episodes.',
      rank: 2,
    });
    const lastVisitAt = new Date(NOW - 40 * DAY).toISOString().slice(0, 10);

    const { rows } = buildWorthRaising(
      input({
        findings: [
          finding({ text: 'Mochi has finished 2 of 6 meals rated since Tuesday.', rank: 0, finding: SAFETY }),
          standDown,
          correlation,
        ],
        trialStrip: {
          header: 'Hydrolyzed trial · day 23 of 56',
          line: 'Royal Canin HP · ends Oct 12 · meals logged on 20 of 23 days',
          progressFraction: 0.41,
          trialResponseLine: null,
          cardLine: null,
        },
        rundown: rundown({
          facts: {
            courses: [course()],
            medItemNames: NAMES,
            lastVisitAt,
            weighIns: [weighIn(200)],
          },
        }),
      }),
    );

    const texts = rows.map((r) => r.text);
    expect(texts[0]).toContain('2 of 6 meals'); // safety still leads, above the cap
    expect(texts).toContain(correlation.text);
    // The stand-down stays too — the issue's own counterexample expects it, and its
    // copy refuses to reassure. It is the WEIGHT row that yields.
    expect(texts).toContain(standDown.text);
    expect(rows.some((r) => r.source === 'weight')).toBe(false);
  });
});

describe('the course row asks a question the record can actually answer', () => {
  it('ignores a ONE-OFF PRN dose — the row’s question is fabricated about it', () => {
    // One tablet given yesterday is a PRN dose, and *is she still meant to be on this?*
    // is not a question the record is posing about it. The boundary is the course's own
    // count, not a threshold over a window.
    const oneOff = course({ dosesLogged: 1 });
    const { rows } = buildWorthRaising(
      input({
        rundown: rundown({
          facts: { courses: [oneOff], medItemNames: NAMES, lastVisitAt: null, weighIns: [weighIn(5)] },
        }),
      }),
    );
    expect(rows).toHaveLength(0);
  });

  it('does not let a one-off dose suppress the repeated run behind it', () => {
    // An earlier cut took the FIRST match of any kind and returned null when it could
    // not name it, so the row in front masked the one behind — while the rundown's
    // past-meds block, printed directly below, named them both.
    const oneOff = course({
      key: 'item:unspecified',
      medicationItemId: null,
      dosesLogged: 1,
      lastDoseIso: new Date(NOW - 1 * DAY).toISOString(),
    });
    const repeated = course({ dosesLogged: 9 });
    const { rows } = buildWorthRaising(
      input({
        rundown: rundown({
          facts: {
            courses: [oneOff, repeated],
            medItemNames: NAMES,
            lastVisitAt: null,
            weighIns: [weighIn(5)],
          },
        }),
      }),
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].text).toContain('Cerenia');
    expect(rows[0].text).toContain('9 doses');
  });
});

describe('the weight gate refuses a future "last visit"', () => {
  it('stays silent when the last visit has not happened yet', () => {
    // `facts.lastVisitAt` was once `readLastVisitDate`'s unbounded MAX(visited_at), and
    // CUL-946 put a tomorrow-dated row there for every visit logged after ~5pm PDT. The
    // rundown now hands over the shared bound (CUL-1127), and this pins the gate's OWN
    // check for any rundown built another way. Without the bound this printed
    // "Last weighed <today> — before the last visit" over a pet weighed an hour ago.
    const tomorrow = new Date(NOW + DAY).toISOString().slice(0, 10);
    const { rows } = buildWorthRaising(
      input({
        rundown: rundown({
          facts: {
            courses: [],
            medItemNames: NAMES,
            lastVisitAt: tomorrow,
            weighIns: [weighIn(0)],
          },
        }),
      }),
    );
    expect(rows).toHaveLength(0);
  });

  it('still fires for a visit strictly before today', () => {
    const { rows } = buildWorthRaising(
      input({
        rundown: rundown({
          facts: {
            courses: [],
            medItemNames: NAMES,
            lastVisitAt: new Date(NOW - 2 * DAY).toISOString().slice(0, 10),
            weighIns: [weighIn(30)],
          },
        }),
      }),
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].source).toBe('weight');
  });
});

describe('the screen no longer deletes a denominator', () => {
  it('keeps the trial’s coverage line when the FOOD is named "the kibble she prefers"', () => {
    // The blanket screen nulled the detail of any tripping row, so a real coverage
    // denominator vanished over a word in a food name — silently, with no test.
    const line = 'The kibble she prefers · ends Oct 12 · meals logged on 20 of 23 days';
    const { rows } = buildWorthRaising(
      input({
        trialStrip: {
          header: 'Hydrolyzed trial · day 23 of 56',
          line,
          progressFraction: 0.41,
          trialResponseLine: null,
          cardLine: null,
        },
      }),
    );
    expect(rows[0].detail).toBe(line);
  });
});

describe('the course window runs on the RUNDOWN’s clock, not a fresh one', () => {
  it('shows the same courses the block below it shows', () => {
    // `splitPastCourses` windows at 12 months. Reading `Date.now()` here opened a SECOND
    // window over the population the rundown block had already split, so Worth raising
    // could disagree with the rows printed directly under it about which courses exist.
    //
    // The first version of this test could not see it: both clocks were `NOW` in every
    // fixture, so the mutation that swapped them changed nothing. The two are separated
    // here, and the course is placed in the gap between the two cutoffs — shown under
    // the rundown's clock, folded under a fresh one.
    const generatedAtMs = NOW - 30 * DAY;
    const cutoffRundown = medHistoryCutoffMs(generatedAtMs);
    const cutoffFresh = medHistoryCutoffMs(NOW);
    expect(cutoffRundown).toBeLessThan(cutoffFresh); // the premise

    const inTheGap = new Date((cutoffRundown + cutoffFresh) / 2).toISOString();
    const borderline = course({ drugName: 'Prednisolone', lastDoseIso: inTheGap });

    const { rows } = buildWorthRaising(
      input({
        nowMs: NOW,
        rundown: rundown({
          generatedAtMs,
          facts: {
            courses: [borderline],
            medItemNames: NAMES,
            lastVisitAt: null,
            weighIns: [weighIn(5)],
          },
        }),
      }),
    );
    expect(rows.map((r) => r.text)).toEqual([
      expect.stringContaining('Prednisolone'),
    ]);
  });
});

// ── The RE-RUN's findings (CUL-903, 2026-09-11 — C-19's re-falsification) ─────────

describe('the device’s OWN intake decline is a row, and survives with no network', () => {
  // What `loadDietTrialFacts` hands over for a cat whose device holds a single-day
  // decline: the flag's identity and the sentence `declineHeadline` wrote for it. The
  // headline was "left most of their food for 3 days" until CUL-950 — a sentence the
  // detector cannot produce for a cat (its count is 1, "today").
  const LOCAL = intakeDeclineFacts([catLowFlag()], 'Mochi');
  const HEADLINE = LOCAL[0].headline;

  it('renders it as a SAFETY row even when the Signal cache is unreachable', () => {
    // The measured failure: a cat on day 12 of a hydrolyzed trial whose device holds
    // `consecutive_low` (recorded then as `daysBelowBaseline: 3`; it is 1) — the 48-hour feline hepatic-lipidosis
    // window — with the cache offline. Worth raising rendered ONE row, the trial's day
    // count, under a gap line asserting the local half of this page was complete.
    //
    // `resolveTrialStrip` discards the headline on purpose (on Home the Signal card
    // above owns it). Get ready has no Signal card above it.
    const { rows, signalUnavailable } = buildWorthRaising(
      input({
        findings: null,
        intakeDecline: LOCAL,
        trialStrip: {
          header: 'Diet trial · day 12 of 42',
          line: null,
          progressFraction: 0.28,
          trialResponseLine: null,
          cardLine: null,
        },
      }),
    );
    expect(signalUnavailable).toBe(true);
    expect(rows[0].text).toBe(HEADLINE);
    expect(rows[0].isSafety).toBe(true);
    expect(rows[0].source).toBe('intake');
    // CUL-953 item 5. This read "from this device's record", which carried an
    // implementation fact — this row comes from SQLite, the Signal's from a network
    // cache — into the label on the page most likely to be read aloud in a
    // consulting room. The local-vs-cached split is real and stays argued in the
    // source; it is not a distinction the owner has, and "this device's" reads as a
    // hedge about whether the record is the whole record. Plain, and identical to
    // its siblings, because the owner meets one record.
    expect(rows[0].sourceLabel).toBe('from the record');
  });

  it('never labels the row in implementation language', () => {
    // The defect was one WORD of provenance vocabulary on a safety row, so the
    // assertion is about the register rather than the exact string: no label on this
    // page may name a device, a cache, a table or a sync state.
    const { rows } = buildWorthRaising(input({ intakeDecline: LOCAL }));
    for (const row of rows) {
      expect(row.sourceLabel).not.toMatch(/device|cache|local|sync|database|table/i);
    }
  });

  it('keeps it above the cap, like any other safety row', () => {
    const benign = Array.from({ length: 9 }, (_, i) => finding({ text: `Benign ${i}.`, rank: i + 1 }));
    const { rows } = buildWorthRaising(input({ findings: benign, intakeDecline: LOCAL }));
    expect(rows[0].text).toBe(HEADLINE);
    expect(rows.length).toBeGreaterThan(WORTH_RAISING_CAP);
  });

  it('is absent when the device holds no decline', () => {
    const { rows } = buildWorthRaising(input({ intakeDecline: [] }));
    expect(rows.some((r) => r.source === 'intake')).toBe(false);
  });
});

describe('at most ONE stand-down marker', () => {
  it('does not spend two capped slots saying nothing happened', () => {
    // `mergeStandDowns` ranks every marker at the TOP of the insight band, so a GI pet
    // whose chronic vomiting AND chronic loose stool both quieted during the trial — the
    // wedge case — pushed an Established correlation off a page where it has no second
    // home. The rundown block has a tile for timing and none for a correlation.
    const marker = (symptom: 'vomit' | 'diarrhea', rank: number) =>
      finding({
        text: `${symptom} has been quiet for 14 days. That isn't an all-clear.`,
        rank,
        finding: {
          type: 'stood_down',
          priorityClass: 'insight',
          symptomType: symptom,
          recencyDays: 14,
          tier: 'standard',
          lastEpisodeIso: new Date(NOW - 20 * DAY).toISOString(),
          stoodDownAt: new Date(NOW - 1 * DAY).toISOString(),
          formerRank: rank,
        } satisfies SignalFinding,
      });
    const correlation = finding({
      text: 'Vomiting has followed chicken on 5 of 7 days it was eaten.',
      rank: 3,
    });

    const { rows } = buildWorthRaising(
      input({
        findings: [marker('vomit', 0), marker('diarrhea', 1), correlation],
        trialStrip: {
          header: 'Rabbit trial · day 23 of 56',
          line: null,
          progressFraction: 0.41,
          trialResponseLine: null,
          cardLine: null,
        },
      }),
    );
    expect(rows.filter((r) => r.text.includes("isn't an all-clear"))).toHaveLength(1);
    expect(rows.map((r) => r.text)).toContain(correlation.text);
  });
});

describe('one clock, everywhere in this module', () => {
  it('judges "today" for the weight gate on the RUNDOWN’s clock, not the wall clock', () => {
    // A third clock: the gate read `new Date()` while the sentence printed off
    // `generatedAtMs`, so the CUL-946 bound could not be pinned by a fixture at all.
    const generatedAtMs = NOW - 10 * DAY;
    // Five days AFTER the rundown was built — the CUL-946 shape relative to the row's
    // own clock — but still in the past on the wall clock.
    const lastVisitAt = new Date(NOW - 5 * DAY).toISOString().slice(0, 10);
    const { rows } = buildWorthRaising(
      input({
        rundown: rundown({
          generatedAtMs,
          facts: {
            courses: [],
            medItemNames: NAMES,
            lastVisitAt,
            weighIns: [weighIn(300)],
          },
        }),
      }),
    );
    expect(rows.some((r) => r.source === 'weight')).toBe(false);
  });
});

// ── CUL-950: one decline, one row — and never a suppression ───────────────────────
//
// The device and the Signal run the same intake detector, so on a reachable cache
// they usually say the same thing, and the list printed one hunger strike twice. The
// fix drops a device decline ONLY when a Signal row on this list states the same
// decline (the trigger; for a refusal, the food too). Every case below is a record
// run through the real detector, with the Signal's side computed at an earlier clock
// over an earlier record — the way a cache Get ready never refreshes goes stale.
//
// Proven by mutation, each rule red on the case named for it: no dedupe, dedupe on
// "the cache answered", dedupe on any intake decline, trigger-only identity, a
// nameless refusal never matching, no case fold, an unknown decline matching, both
// placement shortcuts, placement walking past another lane's row, a strict null check
// on an older cache's missing food field, and a swapped engine order. The screen's
// wiring (the declines dropped, or only the first passed) is proven red in
// `app/vet-visits/[id].booked.test.tsx` (the Booked face; Get ready's own suite retired with
// the screen, CUL-2825), and the loader's in `lib/dietTrialFacts.test.ts`.
//
// Two mutants survive and are EQUIVALENT in production, stated rather than tested
// around: removing the label `.trim()` (both sides already trim), and removing the
// `consecutive_low` early return (its food field is always null on both sides).
//
// STATED BLIND SPOT (C-36): the merge reads the Signal rows this list RETURNS, not
// `input.findings`. Today the two are the same set of intake declines —
// `visibleFindings` removes only a suppressed trial response and an expired stand-down
// — so a mutant reading the raw findings survives every case here, and no fixture a
// caller can produce tells them apart. The tripwire at the end of this block reds if
// that premise ever changes, which is the moment the difference starts to matter.

describe('CUL-950 — a decline the Signal already states is printed once, the Signal’s', () => {
  it('the reported bug: the same decline on both sides renders ONE row, the Signal’s sentence', () => {
    const record = [...baseline(), meal(0, 8, SALMON, 'picked'), meal(0, 10, SALMON, 'picked')];
    const flags = detect(record, DETECT_NOW);
    expect(flags.map((f) => f.trigger)).toEqual(['consecutive_low']); // the premise
    const findings = signalFrom(flags); // a fresh cache over the same record

    const { rows } = buildWorthRaising(
      input({ findings, intakeDecline: intakeDeclineFacts(flags, 'Mochi') }),
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].text).toBe(findings[0].text);
    expect(rows[0].source).toBe('signal');
  });

  it('CUL-2424: a device day of refusals is never dropped under a Signal dip (stale or pre-field cache)', () => {
    // Today on a food with no history (so no refusal of a usual food can fire), both refused.
    const NEW = { id: 'f-new', label: 'Hills z/d' };
    const record = [...baseline(), meal(0, 8, NEW, 'refused'), meal(0, 10, NEW, 'refused')];
    const device = detect(record, DETECT_NOW);
    expect(device.map((f) => [f.trigger, f.allRefused])).toEqual([['consecutive_low', true]]); // the premise
    const facts = intakeDeclineFacts(device, 'Mochi');

    // A cache written before the fact existed: the same trigger, no refusal fact, "less" words.
    const preField = signalFrom(device.map(({ allRefused: _drop, ...f }) => f));
    const { rows } = buildWorthRaising(input({ findings: preField, intakeDecline: facts }));
    expect(rows.map((r) => r.text)).toContain('Mochi refused every meal you rated today.');

    // A fresh cache that carries the fact states it once, the Signal's.
    const fresh = signalFrom(device);
    const again = buildWorthRaising(input({ findings: fresh, intakeDecline: facts })).rows;
    expect(again.map((r) => [r.source, r.text])).toEqual([['signal', fresh[0].text]]);
  });

  it('both triggers on both sides: the Signal’s two rows, and none of the device’s', () => {
    // A cat that refused her usual food yesterday AND ate little today. The server
    // emits the two as two findings; the device holds the same two.
    const record = [
      ...baseline(),
      meal(1, 8, CHICKEN, 'refused'),
      meal(1, 9, SALMON, 'all'),
      meal(1, 10, SALMON, 'all'),
      meal(0, 8, SALMON, 'picked'),
      meal(0, 10, SALMON, 'picked'),
    ];
    const flags = detect(record, DETECT_NOW);
    expect(flags.map((f) => f.trigger).sort()).toEqual(['consecutive_low', 'refused_normal_food']);
    const findings = signalFrom(flags);

    const { rows } = buildWorthRaising(
      input({ findings, intakeDecline: intakeDeclineFacts(flags, 'Mochi') }),
    );
    expect(rows.map((r) => r.text)).toEqual(findings.map((f) => f.text));
    expect(rows.every((r) => r.source === 'signal')).toBe(true);
  });
});

describe('CUL-950 — a decline the Signal does NOT state is never dropped', () => {
  // The panel's deciding case and the adversarial pass's counterexample. Yesterday
  // the cat refused her usual Chicken Pâté but finished the rest, and the cache was
  // written then. Today she ate little — logged offline, or rated after the fact,
  // neither of which regenerates the cache. For a cat, one low day is the first day
  // of the 48-hour window.
  const yesterday = [
    ...baseline(),
    meal(1, 8, CHICKEN, 'refused'),
    meal(1, 9, SALMON, 'all'),
    meal(1, 10, SALMON, 'all'),
  ];
  const today = [...yesterday, meal(0, 8, SALMON, 'picked'), meal(0, 10, SALMON, 'picked')];

  it('premise: the cache holds only the refusal, the device holds the refusal AND today’s decline', () => {
    expect(detect(yesterday, CACHE_NOW).map((f) => f.trigger)).toEqual(['refused_normal_food']);
    expect(detect(today, DETECT_NOW).map((f) => f.trigger)).toEqual([
      'consecutive_low',
      'refused_normal_food',
    ]);
  });

  it('keeps today’s decline beside the Signal’s refusal, and drops only the duplicate refusal', () => {
    const findings = signalFrom(detect(yesterday, CACHE_NOW));
    const local = intakeDeclineFacts(detect(today, DETECT_NOW), 'Mochi');
    const { rows } = buildWorthRaising(input({ findings, intakeDecline: local }));

    // The engine's order: the refusal, then the decline — as Home ranks them.
    expect(rows.map((r) => [r.source, r.text])).toEqual([
      ['signal', findings[0].text],
      ['intake', 'Mochi has eaten less than usual today.'],
    ]);
    expect(rows.every((r) => r.isSafety)).toBe(true);
  });

  it('keeps a refusal of a DIFFERENT food — two foods in two days is not one fact', () => {
    // Yesterday: Chicken Pâté refused (the cache). Today: the owner opened the Salmon
    // Loaf and she refused that too, while finishing her Chicken. Dr. Chen: the move
    // from one food to several is the move from aversion to anorexia.
    const record = [
      ...yesterday,
      meal(0, 8, SALMON, 'refused'),
      meal(0, 9, CHICKEN, 'all'),
      meal(0, 10, CHICKEN, 'all'),
    ];
    const cache = detect(yesterday, CACHE_NOW);
    const device = detect(record, DETECT_NOW);
    expect(device.map((f) => [f.trigger, f.refusedFoodLabel])).toEqual([
      ['refused_normal_food', SALMON.label],
    ]);

    const findings = signalFrom(cache);
    const { rows } = buildWorthRaising(
      input({ findings, intakeDecline: intakeDeclineFacts(device, 'Mochi') }),
    );
    expect(rows.map((r) => [r.source, r.text])).toEqual([
      ['signal', findings[0].text],
      ['intake', 'Mochi just turned down Purina Salmon Loaf, which Mochi normally eats.'],
    ]);
  });

  it('places a device refusal AHEAD of a Signal decline — the engine’s order, not the source’s', () => {
    // The reverse: the cache holds yesterday's low day, the device holds today's refusal.
    const lowYesterday = [
      ...baseline(),
      meal(1, 8, CHICKEN, 'picked'),
      meal(1, 10, SALMON, 'picked'),
    ];
    const record = [
      ...lowYesterday,
      meal(0, 8, SALMON, 'refused'),
      meal(0, 9, CHICKEN, 'all'),
      meal(0, 10, CHICKEN, 'all'),
    ];
    const cache = detect(lowYesterday, CACHE_NOW);
    const device = detect(record, DETECT_NOW);
    expect(cache.map((f) => f.trigger)).toEqual(['consecutive_low']);
    expect(device.map((f) => f.trigger)).toEqual(['refused_normal_food']);

    const findings = signalFrom(cache);
    const { rows } = buildWorthRaising(
      input({ findings, intakeDecline: intakeDeclineFacts(device, 'Mochi') }),
    );
    expect(rows.map((r) => [r.source, r.text])).toEqual([
      ['intake', 'Mochi just turned down Purina Salmon Loaf, which Mochi normally eats.'],
      ['signal', findings[0].text],
    ]);
  });

  it('still gives the optional rows all four slots when two intake rows lead', () => {
    const findings = [
      ...signalFrom(detect(yesterday, CACHE_NOW)),
      ...Array.from({ length: 9 }, (_, i) => finding({ text: `Benign ${i}.`, rank: 10 + i })),
    ];
    const { rows } = buildWorthRaising(
      input({ findings, intakeDecline: intakeDeclineFacts(detect(today, DETECT_NOW), 'Mochi') }),
    );
    expect(rows.filter((r) => r.isSafety)).toHaveLength(2);
    expect(rows.filter((r) => !r.isSafety)).toHaveLength(WORTH_RAISING_CAP);
  });
});

describe('CUL-950 — the device’s rows when the Signal has no intake row to state', () => {
  // The record: a cat that ate little today and refused her Chicken Pâté yesterday.
  const record = [
    ...baseline(),
    meal(1, 8, CHICKEN, 'refused'),
    meal(1, 9, SALMON, 'all'),
    meal(1, 10, SALMON, 'all'),
    meal(0, 8, SALMON, 'picked'),
    meal(0, 10, SALMON, 'picked'),
  ];
  const local = () => intakeDeclineFacts(detect(record, DETECT_NOW), 'Mochi');
  const DEVICE_ROWS = [
    'Mochi just turned down Purina Chicken Pâté, which Mochi normally eats.',
    'Mochi has eaten less than usual today.',
  ];

  it('cache unreachable: EVERY device decline renders, in the engine’s order', () => {
    // The (A) ruling: not `flags[0]` alone. Reading only the first flag printed "eaten
    // less than usual today" and never mentioned the refused food.
    const { rows, signalUnavailable } = buildWorthRaising(
      input({ findings: null, intakeDecline: local() }),
    );
    expect(signalUnavailable).toBe(true);
    expect(rows.map((r) => r.text)).toEqual(DEVICE_ROWS);
    expect(rows.every((r) => r.source === 'intake' && r.isSafety)).toBe(true);
    expect(new Set(rows.map((r) => r.id)).size).toBe(rows.length); // distinct React keys
  });

  it('cache answered with NOTHING (the evidence was not there yet): the device rows render', () => {
    // Written before either decline existed — the aged-out / not-yet-in shape. "The
    // cache answered" is not the test; a Signal row stating the decline is.
    const cache = detect(baseline(), CACHE_NOW);
    expect(cache).toEqual([]);
    const { rows, signalUnavailable } = buildWorthRaising(
      input({ findings: signalFrom(cache), intakeDecline: local() }),
    );
    expect(signalUnavailable).toBe(false);
    expect(rows.map((r) => r.text)).toEqual(DEVICE_ROWS);
  });

  it('cache answered with a DIFFERENT safety finding: the device rows still render, where their ask and kind put them', () => {
    const redFlag = finding({
      text: 'Mochi’s vomit on Tuesday had what looked like blood in it — worth a call to your vet.',
      rank: 0,
      finding: {
        type: 'incident_red_flag',
        priorityClass: 'safety',
        incidentType: 'vomit',
        flags: ['blood'],
        mostRecentFlaggedIso: new Date(DETECT_NOW - 2 * DAY).toISOString(),
        flaggedIncidentCount: 1,
        windowDays: 14,
      } satisfies SignalFinding,
    });
    const { rows } = buildWorthRaising(input({ findings: [redFlag], intakeDecline: local() }));
    // CUL-3506: these rows' 24 hours were never checked, so they are placed as calls, and among
    // calls a photographed red flag leads by kind, as on Home. They led it before the ruling.
    expect(rows.map((r) => r.text)).toEqual([redFlag.text, ...DEVICE_ROWS]);
  });

  it('neither side holds a decline: no intake row at all', () => {
    const quiet = detect(baseline(), DETECT_NOW);
    expect(quiet).toEqual([]);
    for (const findings of [signalFrom(detect(baseline(), CACHE_NOW)), null]) {
      const { rows } = buildWorthRaising(
        input({ findings, intakeDecline: intakeDeclineFacts(quiet, 'Mochi') }),
      );
      expect(rows.some((r) => r.source === 'intake')).toBe(false);
    }
  });
});

describe('CUL-950 — what counts as the SAME refused food', () => {
  const refusedYesterday = (chicken: { id: string; label: string | null }) => [
    ...baseline(chicken),
    meal(1, 8, chicken, 'refused'),
    meal(1, 9, SALMON, 'all'),
    meal(1, 10, SALMON, 'all'),
  ];
  // The server's side always names the food: `brand` and `product_name` are NOT NULL.
  const findings = () => signalFrom(detect(refusedYesterday(CHICKEN), CACHE_NOW));
  const deviceSeeing = (chicken: { id: string; label: string | null }) =>
    intakeDeclineFacts(detect(refusedYesterday(chicken), DETECT_NOW), 'Mochi');

  it('a device refusal with NO food name matches the Signal’s refusal (defensive — unreachable today)', () => {
    // NOT A SHAPE PRODUCTION CREATES TODAY, and labelled so (C-35/C-36). The device's
    // meal read drops a meal whose food row is missing (`classifyRatedMeals` keeps
    // `foodType === 'meal'` only), and the capture forms refuse a blank brand and
    // product — so a device refusal never carries a null label now. This pins the
    // panel's ruled answer for the day that read changes: one refusal, read once.
    const local = deviceSeeing({ id: CHICKEN.id, label: null });
    expect(local.map((l) => [l.trigger, l.refusedFoodLabel])).toEqual([['refused_normal_food', null]]);
    const { rows } = buildWorthRaising(input({ findings: findings(), intakeDecline: local }));
    // One refusal, read once — not "Chicken Pâté" and "a food they usually finish".
    expect(rows.map((r) => r.source)).toEqual(['signal']);
  });

  it('a label that differs only in case is the same food', () => {
    const { rows } = buildWorthRaising(
      input({ findings: findings(), intakeDecline: deviceSeeing({ id: CHICKEN.id, label: 'purina chicken PÂTÉ' }) }),
    );
    expect(rows.map((r) => r.source)).toEqual(['signal']);
  });

  it('a RENAMED food shows both rows — the known leftover, and the safe direction', () => {
    // The device's cache has the new name, the Signal's sentence the old one. The
    // label is the only identity the Signal's finding carries, so the rename reads as
    // two foods: an extra row the owner can see, never a dropped one.
    const { rows } = buildWorthRaising(
      input({
        findings: findings(),
        intakeDecline: deviceSeeing({ id: CHICKEN.id, label: 'Purina Chicken Pâté Kitten' }),
      }),
    );
    expect(rows.map((r) => r.source)).toEqual(['signal', 'intake']);
  });
});

describe('CUL-950 — two more shapes the adversarial pass tried', () => {
  it('seats a surviving device row INSIDE the intake run, above a later safety row', () => {
    // The Signal leads with its refusal and follows with a chronicity card (the
    // engine's safety order: intake before chronicity). The device's low day is not
    // on the list, so it joins the intake run — after the refusal, and never below a
    // row from another lane.
    const yesterday = [
      ...baseline(),
      meal(1, 8, CHICKEN, 'refused'),
      meal(1, 9, SALMON, 'all'),
      meal(1, 10, SALMON, 'all'),
    ];
    const today = [...yesterday, meal(0, 8, SALMON, 'picked'), meal(0, 10, SALMON, 'picked')];
    const chronicity = finding({
      text: 'Mochi has been vomiting on and off for 5 weeks — worth a word with your vet.',
      rank: 1,
      finding: {
        type: 'symptom_chronicity',
        priorityClass: 'safety',
        symptomType: 'vomit',
        episodeCount: 9,
        spanDays: 35,
        activeWeeks: 5,
        symptomDays: 9,
        daysSinceLastEpisode: 3,
        firstOnsetIso: new Date(DETECT_NOW - 35 * DAY).toISOString(),
        tier: 'standard',
        windowDays: 90,
      } satisfies SignalFinding,
    });
    const findings = [...signalFrom(detect(yesterday, CACHE_NOW)), chronicity];
    const { rows } = buildWorthRaising(
      input({ findings, intakeDecline: intakeDeclineFacts(detect(today, DETECT_NOW), 'Mochi') }),
    );
    expect(rows.map((r) => r.text)).toEqual([
      findings[0].text,
      'Mochi has eaten less than usual today.',
      chronicity.text,
    ]);
  });

  it('reads a cached refusal from an older engine (no food field) as unnamed, not as a crash', () => {
    // The engine writes `refusedFoodLabel` on every intake finding today; a cache from
    // before that field would lack it. It must read as an unnamed Signal refusal — the
    // named device refusal is kept beside it — never throw and take the page down.
    const [cached] = signalFrom(
      detect(
        [...baseline(), meal(1, 8, CHICKEN, 'refused'), meal(1, 9, SALMON, 'all'), meal(1, 10, SALMON, 'all')],
        CACHE_NOW,
      ),
    );
    const { refusedFoodLabel: _dropped, ...olderShape } = cached.finding as IntakeDeclineFinding;
    const legacy = { ...cached, finding: olderShape as unknown as SignalFinding };
    const local = intakeDeclineFacts(
      detect(
        [...baseline(), meal(1, 8, CHICKEN, 'refused'), meal(1, 9, SALMON, 'all'), meal(1, 10, SALMON, 'all')],
        DETECT_NOW,
      ),
      'Mochi',
    );
    const { rows } = buildWorthRaising(input({ findings: [legacy], intakeDecline: local }));
    expect(rows.map((r) => r.source)).toEqual(['signal', 'intake']);
  });
});

describe('CUL-3491 — a device decline goes where Home would put its card: the ask, then the kind', () => {
  const HOURS = 3_600_000;
  const card = (rank: number, text: string, over: object): CachedFinding =>
    ({ rank, text, finding: { priorityClass: 'safety', ...over } } as unknown as CachedFinding);
  const now = input().nowMs;
  const burden = (tier: string, rank: number) =>
    card(rank, 'BURDEN', { type: 'symptom_burden', symptomType: 'vomit', count: 5, days: 4, runDays: 3, countArm: true, persistenceArm: true, tier, windowDays: 7 });
  const refused = (rank: number) =>
    card(rank, 'REFUSED', { type: 'intake_decline', trigger: 'refused_normal_food', species: 'cat', refusedFoodLabel: 'Kibble', ratedMealsConsidered: 9, daysBelowBaseline: 0, noGoodMeal24h: false, lastGoodMealIso: new Date(now - 5 * HOURS).toISOString() });
  const flag = card(0, 'PHOTO', { type: 'incident_red_flag', incidentType: 'vomit', flags: ['blood'], flaggedIncidentCount: 1, mostRecentFlaggedIso: new Date(now - 9 * HOURS).toISOString(), windowDays: 14 });
  const floor = { sentence: 'DEVICE. Call your vet today.', signalTail: ' Call your vet today.' };
  const device = (over: object = {}) => ({ trigger: 'consecutive_low' as const, refusedFoodLabel: null, headline: 'DEVICE.', allRefused: true, ...over });
  const order = (findings: CachedFinding[], intakeDecline: ReturnType<typeof device>[]) =>
    buildWorthRaising(input({ findings, intakeDecline })).rows.map((r) => r.text.split(/[ .]/)[0]);

  it('one that calls today leads a burden card that calls, and never a red flag (adversarial pass 1, B2)', () => {
    expect(order([burden('today', 0), refused(1)], [device({ floor })])).toEqual(['DEVICE', 'BURDEN', 'REFUSED']);
    expect(order([flag, burden('today', 1), refused(2)], [device({ floor })])).toEqual(['PHOTO', 'DEVICE', 'BURDEN', 'REFUSED']);
  });
  it('one that asks for less stays under every call, and above a burden card that only books', () => {
    expect(order([burden('today', 0), refused(1)], [device({ floor: null })])).toEqual(['BURDEN', 'REFUSED', 'DEVICE']);
    expect(order([refused(0), burden('soon', 1)], [device({ floor: null })])).toEqual(['REFUSED', 'DEVICE', 'BURDEN']);
  });
  it('with no eating row in the Signal, one that asks for less still goes under every call (CUL-3506)', () => {
    expect(order([flag], [device({ floor: null })])).toEqual(['PHOTO', 'DEVICE']);
    expect(order([flag, burden('today', 1)], [device({ floor: null })])).toEqual(['PHOTO', 'BURDEN', 'DEVICE']);
    expect(order([burden('soon', 0)], [device({ floor: null })])).toEqual(['DEVICE', 'BURDEN']);
  });
  it('with no eating row in the Signal, one that asks for the call leads a row that asks for less (CUL-3506)', () => {
    expect(order([burden('soon', 0)], [device({ floor })])).toEqual(['DEVICE', 'BURDEN']);
    expect(order([burden('today', 0)], [device({ floor })])).toEqual(['DEVICE', 'BURDEN']);
    expect(order([flag, burden('soon', 1)], [device({ floor })])).toEqual(['PHOTO', 'DEVICE', 'BURDEN']);
  });
  it('with no Signal rows at all the device rows lead, over every optional row (CUL-3506)', () => {
    const benign = finding({ text: 'BENIGN.', rank: 0 });
    for (const findings of [null, [], [benign]]) {
      const { rows } = buildWorthRaising(input({ findings, intakeDecline: [device({ floor: null })], trialStrip: RUNNING_STRIP }));
      expect(rows[0].text).toBe('DEVICE.');
      expect(rows.length).toBeGreaterThan(1);
    }
  });
  it('a Signal row the device firmed to a call moves up with its new words', () => {
    const same = device({ trigger: 'refused_normal_food', refusedFoodLabel: 'Kibble', allRefused: undefined, floor });
    const { rows } = buildWorthRaising(input({ findings: [burden('today', 0), refused(1)], intakeDecline: [same] as never }));
    expect(rows.map((r) => r.text)).toEqual(['REFUSED Call your vet today.', 'BURDEN']);
  });
});

describe('CUL-950 — an input with no decline facts behind its sentence', () => {
  const headline = 'Mochi has eaten less than usual today.';

  it('adapts the trial input: facts when present, an UNKNOWN decline for a bare sentence, nothing for none', () => {
    const facts = intakeDeclineFacts([catLowFlag()], 'Mochi');
    expect(localIntakeDeclines({ intakeDeclineHeadline: headline, intakeDeclineFacts: facts })).toEqual(facts);
    expect(localIntakeDeclines({ intakeDeclineHeadline: headline })).toEqual([
      { trigger: null, refusedFoodLabel: null, headline },
    ]);
    expect(localIntakeDeclines({ intakeDeclineHeadline: null })).toEqual([]);
    expect(localIntakeDeclines(null)).toEqual([]);
  });

  it('an unknown decline is never dropped, even beside the same sentence from the Signal', () => {
    // The failure the missing field is allowed to cause is an EXTRA row. It may never
    // be a missing one.
    const findings = signalFrom([catLowFlag()]);
    const { rows } = buildWorthRaising(
      input({ findings, intakeDecline: localIntakeDeclines({ intakeDeclineHeadline: headline }) }),
    );
    expect(rows.map((r) => r.source)).toEqual(['intake', 'signal']);
  });
});

describe('CUL-950 — the intake order is the ENGINE’s, pinned to its source (C-34)', () => {
  it('matches `rankFindings`’ intake comparator in generate-signal/detection.ts', () => {
    // A mirrored constant answering the same question, so it is read off the source
    // rather than trusted to drift together. CUL-1084 proposes swapping the engine's
    // order; when it does, this reds until Get ready moves with it.
    const src = fs.readFileSync(
      path.resolve(__dirname, '../supabase/functions/generate-signal/detection.ts'),
      'utf8',
    );
    // PR-30s moved the order into one constant the comparator and I5's line placement share;
    // pin both the comparator's use of it and its body.
    // CUL-2593 lifted the call-today all-refused card above refused_normal_food (`intakeRankOf`),
    // a step a device row cannot mirror (it carries no species); the trigger order beneath it is
    // still this constant's, and that is what is pinned. The device row only places, never drops.
    expect(/x\.type === 'intake_decline' && y\.type === 'intake_decline'\)\s*\{[^}]*return intakeRankOf\(x\) - intakeRankOf\(y\)/.test(src)).toBe(true);
    expect(/function intakeRankOf\(f: IntakeDeclineFinding\): number \{\s*return allRefusedCallsToday\(f\) \? INTAKE_CALL_TODAY_RANK : INTAKE_TRIGGER_RANK\[f\.trigger\]/.test(src)).toBe(true);
    const block = /const INTAKE_TRIGGER_RANK: Readonly<Record<IntakeDeclineTrigger, number>> = \{([^}]*)\}/.exec(src);
    expect(block).not.toBeNull();
    const engine = Object.fromEntries(
      Array.from((block as RegExpExecArray)[1].matchAll(/(\w+):\s*(\d+)/g), (m) => [m[1], Number(m[2])]),
    );
    expect(engine).toEqual(INTAKE_TRIGGER_ORDER);
  });
});

describe('CUL-950 — the premise the blind spot above rests on', () => {
  it('`visibleFindings` never withholds an intake decline, under either suppression state', () => {
    // If this ever reds, the Signal's returned rows and its raw findings stop being the
    // same set of intake declines. The merge already reads the returned rows, so it
    // stays correct — but the survived mutant above starts to matter, and the case
    // that separates the two can finally be written. Write it then.
    const findings = signalFrom(
      detect(
        [
          ...baseline(),
          meal(1, 8, CHICKEN, 'refused'),
          meal(1, 9, SALMON, 'all'),
          meal(1, 10, SALMON, 'all'),
          meal(0, 8, SALMON, 'picked'),
          meal(0, 10, SALMON, 'picked'),
        ],
        DETECT_NOW,
      ),
    );
    expect(findings).toHaveLength(2);
    for (const suppress of [true, false]) {
      expect(visibleFindings(findings, suppress, DETECT_NOW)).toEqual(findings);
    }
  });
});

// ── TS-8 (CUL-1304): the trial row grown into the recheck ──────────────────────────
//
// Where the grown row goes, what it displaces and what stays byte-identical flag-off. The
// ANSWERS are held to the trial screen in `trialRecheck.test.ts`, over the real loaders;
// this block is about placement, so the screen model here is a hand fixture in the shape
// `buildTrialScreenModel` returns for a running trial.

function screenTrial(over: Partial<TrialScreenTrial> = {}): TrialScreenTrial {
  return {
    kind: 'trial',
    state: 'clean',
    petName: 'Mochi',
    title: 'Rabbit trial · day 23 of 56',
    subline: 'Royal Canin Rabbit · since Jul 3 · ends Aug 27',
    safety: null,
    gap: null,
    retry: false,
    safetyAsk: null,
    forTheCall: null,
    headline: null,
    decision: null,
    allowedFoods: null,
    ledger: null,
    ledgerUnreadable: null,
    facts: [
      { role: 'fact', text: 'Meals logged on 21 of 23 days.' },
      { role: 'fact', text: '22 feedings in total, all the trial diet.' },
    ],
    vomiting: "Vomiting: 3 in the trial's 23 days · 11 in the 49 days before, a longer stretch.",
    freeFed: false,
    notEating: false,
    qualifier: null,
    standingMeta: null,
    standingNote: null,
    exposures: null,
    getReady: null,
    report: null,
    actions: [],
    manage: null,
    ...over,
  };
}

const RUNNING_STRIP: TrialStripModel = {
  header: 'Rabbit trial · day 23 of 56',
  line: 'Royal Canin Rabbit · ends Aug 27 · meals logged on 21 of 23 days',
  progressFraction: 0.41,
  trialResponseLine: null,
  cardLine: null,
};

// CUL-1818 — Get ready quotes the strip's line verbatim, so a thin record with nothing
// off-diet logged used to read "Zignature Kangaroo Formula · ends Aug 27": a bare date
// that reads as a clean trial. Driven through the REAL `resolveTrialStrip`, not a
// hand-written strip, so the pin breaks if the clause leaves the line.
describe('CUL-1818 — the trial row says the off-diet check is incomplete on a thin record', () => {
  const trialInput = (mayImplyRecordClean: boolean | undefined) => ({
    trial: { status: 'active' as const, startedAt: '2026-07-03', targetDurationDays: 56, foodLabel: 'Zignature Kangaroo Formula' },
    nowMs: new Date(2026, 6, 25, 12, 0, 0).getTime(),
    petName: 'Biscuit',
    species: 'dog' as const,
    // Below the floor: the strip withholds its ratio, the shape the issue reported.
    coverage: { daysLogged: 12, daysElapsed: 23 },
    belowCoverageFloor: true,
    exposures: { mayStateRecordClean: true, mayImplyRecordClean, totalFeedings: 30, offDiet: 0 },
  });

  it.each([false, undefined])('zero off-diet with mayImplyRecordClean %s → "off-diet check incomplete"', (gate) => {
    const strip = resolveTrialStrip(trialInput(gate));
    const { rows } = buildWorthRaising(input({ trialStrip: strip, trialScreen: null }));
    const trial = rows.find((r) => r.id === 'trial')!;
    expect(trial.detail).toBe('Zignature Kangaroo Formula · ends Aug 27 · off-diet check incomplete');
    expect(trial.detail).not.toMatch(/no off-diet/i);
  });

  it('a record that may imply clean keeps the line without the clause', () => {
    const strip = resolveTrialStrip({
      ...trialInput(true),
      coverage: { daysLogged: 22, daysElapsed: 23 },
      belowCoverageFloor: false,
    });
    const { rows } = buildWorthRaising(input({ trialStrip: strip, trialScreen: null }));
    expect(rows.find((r) => r.id === 'trial')!.detail).toBe(
      'Zignature Kangaroo Formula · ends Aug 27 · meals logged on 22 of 23 days',
    );
  });
});

describe('TS-8 — the trial row asks the recheck questions', () => {
  it('with no screen model (trialScreen null) the trial row is the strip’s, from the strip, with no recheck', () => {
    const { rows } = buildWorthRaising(input({ trialStrip: RUNNING_STRIP, trialScreen: null }));
    expect(rows[0]).toEqual({
      id: 'trial',
      text: RUNNING_STRIP.header,
      detail: RUNNING_STRIP.line,
      source: 'trial',
      sourceLabel: 'from the trial',
      isSafety: false,
    });
    expect('recheck' in rows[0]).toBe(false);
  });

  it('with the screen model the trial row carries the questions, under the screen’s title and sub-line', () => {
    const { rows } = buildWorthRaising(input({ trialStrip: RUNNING_STRIP, trialScreen: screenTrial() }));
    const trial = rows.find((r) => r.id === 'trial')!;
    expect(trial.text).toBe('Rabbit trial · day 23 of 56');
    expect(trial.detail).toBe('Royal Canin Rabbit · since Jul 3 · ends Aug 27');
    expect(trial.recheck!.questions.map((q) => q.key)).toEqual(['by_mouth', 'symptoms', 'weight']);
    expect(trial.isSafety).toBe(false);
    // It is still one row against the cap, in the trial's slot (first of the optional rows).
    expect(rows[0]).toBe(trial);
  });

  it('the weight row folds into the trial row’s *Weight?* — the page says the weight once (D2)', () => {
    const lastVisitAt = new Date(NOW - 30 * DAY).toISOString().slice(0, 10);
    const stale = rundown({ facts: { courses: [], medItemNames: NAMES, lastVisitAt, weighIns: [weighIn(60)] } });
    // Non-vacuity: flag-off, the same record raises the weight row.
    const off = buildWorthRaising(input({ rundown: stale, trialStrip: RUNNING_STRIP }));
    const offWeight = off.rows.find((r) => r.source === 'weight')!;
    expect(offWeight.text).toContain('before the last visit');

    const on = buildWorthRaising(input({ rundown: stale, trialStrip: RUNNING_STRIP, trialScreen: screenTrial() }));
    expect(on.rows.filter((r) => r.source === 'weight')).toEqual([]);
    const weightQ = on.rows[0].recheck!.questions.find((q) => q.key === 'weight')!;
    expect(weightQ.answers.map((a) => a.text)).toEqual([offWeight.text, offWeight.detail]);
  });

  it('the weight row stays when there is no running trial to fold into', () => {
    const lastVisitAt = new Date(NOW - 30 * DAY).toISOString().slice(0, 10);
    const stale = rundown({ facts: { courses: [], medItemNames: NAMES, lastVisitAt, weighIns: [weighIn(60)] } });
    const ended = screenTrial({ state: 'completed' });
    const { rows } = buildWorthRaising(input({ rundown: stale, trialStrip: null, trialScreen: ended }));
    expect(rows.map((r) => r.source)).toEqual(['weight']);
  });

  it('a refusing trial leads as a safety row, above the cap and after the clinical lane (Principle 3)', () => {
    const refusal = screenTrial({
      state: 'trial_refusal',
      safety: [
        '4 feedings of the 5 trial-diet feedings you’ve rated were left unfinished, across 2 days.',
        'A diet Mochi isn’t eating can’t answer the question the trial was started for.',
      ],
      safetyAsk: 'call',
      facts: [],
      vomiting: null,
    });
    const benign = [1, 2, 3, 4, 5].map((i) => finding({ text: `Benign finding ${i}.`, rank: i }));
    const signalSafety = finding({ text: 'Mochi has eaten less than usual.', rank: 0, finding: SAFETY });
    const { rows } = buildWorthRaising(
      input({ findings: [signalSafety, ...benign], trialStrip: RUNNING_STRIP, trialScreen: refusal }),
    );
    expect(rows[0].text).toBe('Mochi has eaten less than usual.');
    expect(rows[1].id).toBe('trial');
    expect(rows[1].isSafety).toBe(true);
    // The cap still governs the optional rows below: four benign findings, none displaced
    // by the trial, which now sits above the cap.
    expect(rows.slice(2).map((r) => r.text)).toEqual(benign.slice(0, WORTH_RAISING_CAP).map((f) => f.text));
  });

  it('the device’s decline headline is not repeated inside the trial row', () => {
    const headline = 'Mochi has eaten less than usual for 1 day.';
    const decline = screenTrial({
      state: 'intake_decline',
      safety: [headline, 'A cat that stops eating needs a call today, whatever the trial is doing.'],
      safetyAsk: 'call',
      facts: [],
      vomiting: null,
    });
    const { rows } = buildWorthRaising(
      input({
        trialStrip: RUNNING_STRIP,
        trialScreen: decline,
        intakeDecline: [{ trigger: 'consecutive_low', refusedFoodLabel: null, headline }],
      }),
    );
    expect(rows[0].text).toBe(headline);
    const eating = rows[1].recheck!.questions.find((q) => q.key === 'eating')!;
    expect(eating.answers.map((a) => a.text)).toEqual([
      'A cat that stops eating needs a call today, whatever the trial is doing.',
    ]);
    // The headline appears once on the list.
    const all = rows.flatMap((r) => [r.text, ...(r.recheck?.questions.flatMap((q) => q.answers.map((a) => a.text)) ?? [])]);
    expect(all.filter((t) => t === headline)).toHaveLength(1);
  });
});

// CUL-3515 (PM ruling A, 2026-12-30): the trial row goes where its ask puts it, under every eating row.
describe('CUL-3515 — a trial row is placed by its ask, and stays under the eating rows', () => {
  const HOURS = 3_600_000;
  const card = (rank: number, text: string, over: object): CachedFinding =>
    ({ rank, text, finding: { priorityClass: 'safety', ...over } } as unknown as CachedFinding);
  const burden = (tier: string, rank: number, text = tier === 'today' ? 'BURDEN' : 'BOOKS') =>
    card(rank, text, { type: 'symptom_burden', symptomType: 'vomit', count: 5, days: 4, runDays: 3, countArm: true, persistenceArm: true, tier, windowDays: 7 });
  const withVet = (rank: number) => card(rank, 'WITHVET', { type: 'symptom_chronicity', symptomType: 'vomit', tier: 'firm', careState: { state: 'with_vet' } });
  /** A Signal decline that asks for less than a call: her last good meal was five hours ago. */
  const eating = (rank: number, trigger: string, text: string) =>
    card(rank, text, { type: 'intake_decline', trigger, species: 'cat', refusedFoodLabel: null, ratedMealsConsidered: 9, daysBelowBaseline: 1, allRefused: false, noGoodMeal24h: false, lastGoodMealIso: new Date(NOW - 5 * HOURS).toISOString() });
  const photo = card(0, 'PHOTO', { type: 'incident_red_flag', incidentType: 'vomit', flags: ['blood'] });
  const device = (floored: boolean) => ({
    trigger: 'consecutive_low' as const, refusedFoodLabel: null, headline: 'DEVICE.', allRefused: true,
    floor: floored ? { sentence: 'DEVICE. Call your vet today.', signalTail: ' Call your vet today.' } : null,
  });
  const trial = (safetyAsk: TrialScreenTrial['safetyAsk'], safety: string[] | null = ['A register line.']) =>
    screenTrial({ title: 'TRIAL', safety, safetyAsk, facts: [], vomiting: null });
  const page = (findings: CachedFinding[], screen: TrialScreenTrial, intakeDecline: ReturnType<typeof device>[] = []) =>
    ({ ...buildWorthRaising(input({ findings, intakeDecline, trialStrip: RUNNING_STRIP, trialScreen: screen })), trialUnavailable: false });
  /** The build's order, after checking that the page put to a clock keeps it. */
  const order = (...args: Parameters<typeof page>) => {
    const built = page(...args);
    const words = (rows: { text: string }[]) => rows.map((r) => r.text.split(/[ .]/)[0]);
    expect(words(atTheClock(built, { petName: 'Mochi', nowMs: NOW }).rows)).toEqual(words(built.rows));
    expect(words(allFromBefore(built, { petName: 'Mochi', nowMs: NOW }).rows)).toEqual(words(built.rows));
    return words(built.rows);
  };

  it('a call today leads a card that only books and one already with the vet, and follows every call', () => {
    expect(order([burden('soon', 0)], trial('call'))).toEqual(['TRIAL', 'BOOKS']);
    expect(order([withVet(0)], trial('call'))).toEqual(['TRIAL', 'WITHVET']);
    expect(order([photo, burden('today', 1), burden('soon', 2), withVet(3)], trial('call'))).toEqual(['PHOTO', 'BURDEN', 'TRIAL', 'BOOKS', 'WITHVET']);
  });

  it('it stays under an eating row, whatever that one asks and whichever side holds it', () => {
    for (const floored of [true, false]) {
      expect(order([burden('soon', 0)], trial('call'), [device(floored)])).toEqual(['DEVICE', 'TRIAL', 'BOOKS']);
    }
    expect(order([eating(0, 'consecutive_low', 'EATSLESS'), burden('soon', 1)], trial('call'))).toEqual(['EATSLESS', 'TRIAL', 'BOOKS']);
    expect(order([eating(0, 'sustained_refusal', 'REFUSES'), burden('soon', 1)], trial('call'))).toEqual(['REFUSES', 'TRIAL', 'BOOKS']);
  });

  it('a softer eating row under a card that books is lifted over the trial, and no call drops', () => {
    const both = [photo, burden('soon', 1), eating(2, 'refused_then_vomited', 'THENVOMITED')];
    // The premise: without the trial the eating row sits under the card that books.
    expect(order(both, trial(null, null))).toEqual(['PHOTO', 'BOOKS', 'THENVOMITED', 'TRIAL']);
    expect(order(both, trial('call'))).toEqual(['PHOTO', 'THENVOMITED', 'TRIAL', 'BOOKS']);
    expect(order([...both, withVet(3)], trial('asks'))).toEqual(['PHOTO', 'BOOKS', 'THENVOMITED', 'TRIAL', 'WITHVET']);
  });

  it('a dog’s refusal asks for less: under a card that books, over one already with the vet', () => {
    expect(order([burden('soon', 0), withVet(1)], trial('asks'))).toEqual(['BOOKS', 'TRIAL', 'WITHVET']);
    expect(order([burden('soon', 0)], trial('asks'), [device(false)])).toEqual(['DEVICE', 'BOOKS', 'TRIAL']);
  });

  it('a safety line whose ask nobody named is placed as a call', () => {
    expect(order([burden('soon', 0)], trial(null))).toEqual(['TRIAL', 'BOOKS']);
  });

  it('a trial row with no safety line stays in the capped band, under every safety row', () => {
    const { rows } = page([withVet(0)], trial(null, null));
    expect(rows.map((r) => [r.text, r.isSafety])).toEqual([['WITHVET', true], ['TRIAL', false]]);
  });
});

describe('TS-8 — one vomiting comparison per page, only when they are one (adversarial passes: G6, S7)', () => {
  const DEVICE = {
    trialDayNumber: 37,
    trialCount: 1,
    baselineCount: 18,
    trialLoggedDays: 30,
    baselineLoggedDays: 40,
    baselineWindowDays: 70,
    densityComparable: true,
    trialLastEpisodeDayIndex: null,
  };
  function signalTrial(day: number, trialCount: number, baselineCount: number, rank = 1) {
    return finding({
      text: `Vomiting: ${trialCount} in the trial’s ${day} days · ${baselineCount} in the 70 days before.`,
      rank,
      finding: {
        type: 'trial_response',
        priorityClass: 'insight',
        trialDayNumber: day,
        pooledTrialCount: trialCount,
        pooledBaselineCount: baselineCount,
      } as unknown as SignalFinding,
    });
  }
  const symptomsAsked = (rows: ReturnType<typeof buildWorthRaising>['rows']) =>
    rows.find((r) => r.recheck)!.recheck!.questions.map((q) => q.key).includes('symptoms');

  it('the same snapshot prints once: the recheck’s question goes, the Signal’s row stays', () => {
    const same = signalTrial(37, 1, 18);
    // Non-vacuity: without the Signal row, the recheck asks it.
    const alone = buildWorthRaising(
      input({ trialStrip: RUNNING_STRIP, trialScreen: screenTrial(), trialResponseCounts: DEVICE }),
    );
    expect(symptomsAsked(alone.rows)).toBe(true);

    const { rows } = buildWorthRaising(
      input({ findings: [same], trialStrip: RUNNING_STRIP, trialScreen: screenTrial(), trialResponseCounts: DEVICE }),
    );
    expect(symptomsAsked(rows)).toBe(false);
    expect(rows.map((r) => r.text)).toContain(same.text);
  });

  it('a stale cache that says less keeps the device’s fresh rise on the page (the re-run’s break)', () => {
    // Cache from day 30 says 2; the device on day 33 knows 14.
    const stale = signalTrial(30, 2, 10);
    const device = { ...DEVICE, trialDayNumber: 33, trialCount: 14, baselineCount: 10 };
    const { rows } = buildWorthRaising(
      input({ findings: [stale], trialStrip: RUNNING_STRIP, trialScreen: screenTrial(), trialResponseCounts: device }),
    );
    expect(symptomsAsked(rows)).toBe(true);
    expect(rows.map((r) => r.text)).toContain(stale.text);
  });

  it('no device counts is never "the same"', () => {
    const { rows } = buildWorthRaising(
      input({ findings: [signalTrial(37, 1, 18)], trialStrip: RUNNING_STRIP, trialScreen: screenTrial() }),
    );
    expect(symptomsAsked(rows)).toBe(true);
  });

  it('keeps the strip’s sentence when the Signal’s row is capped away', () => {
    const benign = [2, 3, 4, 5].map((i) => finding({ text: `Benign finding ${i}.`, rank: i }));
    const capped = signalTrial(37, 1, 18, 9);
    const { rows } = buildWorthRaising(
      input({ findings: [...benign, capped], trialStrip: RUNNING_STRIP, trialScreen: screenTrial(), trialResponseCounts: DEVICE }),
    );
    expect(rows.map((r) => r.text)).not.toContain(capped.text);
    expect(symptomsAsked(rows)).toBe(true);
  });
});

describe('EN-10 (CUL-1421) — a Signal row quotes its context lines as its detail', () => {
  const PRED_LINE = 'Prednisone since Sep 21, 6 days: 2 episodes, with something logged on 6 of 6.';
  const VISIT_LINE = 'Since the Sep 16 visit, 11 days: 4 episodes, with something logged on 11 of 11.';
  const chronic = (careContext?: unknown): SignalFinding =>
    ({
      type: 'symptom_chronicity',
      priorityClass: 'safety',
      symptomType: 'vomit',
      episodeCount: 11,
      spanDays: 40,
      activeWeeks: 5,
      symptomDays: 10,
      daysSinceLastEpisode: 1,
      firstOnsetIso: new Date(NOW - 40 * DAY).toISOString(),
      tier: 'standard',
      windowDays: 56,
      ...(careContext === undefined ? {} : { careContext }),
    }) as SignalFinding;
  const TEXT = 'Mochi has vomited 11 times across 5 of the last 8 weeks. Worth a vet visit.';

  it('the lines ride under the sentence, verbatim and in the server’s order (mock 5c)', () => {
    const lines = [
      { kind: 'course', anchorOn: '2026-09-21', days: 6, count: 2, loggedDays: 6, drugLabel: 'Prednisone', text: PRED_LINE },
      { kind: 'visit', anchorOn: '2026-09-16', days: 11, count: 4, loggedDays: 11, text: VISIT_LINE },
    ];
    const { rows } = buildWorthRaising(input({ findings: [finding({ text: TEXT, rank: 0, finding: chronic(lines) })] }));
    expect(rows[0].text).toBe(TEXT);
    expect(rows[0].detail).toBe(`${PRED_LINE} ${VISIT_LINE}`);
  });

  it('no lines (the key off, an old cache, or a malformed set): the row is what it was', () => {
    for (const careContext of [undefined, [], [{ kind: 'visit', text: VISIT_LINE }, { kind: 'appointment', text: 'x' }]]) {
      const { rows } = buildWorthRaising(input({ findings: [finding({ text: TEXT, rank: 0, finding: chronic(careContext) })] }));
      expect(rows[0].text).toBe(TEXT);
      expect(rows[0].detail).toBeNull();
    }
  });
});

// CUL-1093: the pet's own decline read joined with the trial input's, for every pet.
describe('getReadyIntakeDeclines — every pet, never fewer rows', () => {
  const low = { trigger: 'consecutive_low' as const, refusedFoodLabel: null, headline: 'Mochi has eaten less than usual today.' };
  const pate = {
    trigger: 'refused_normal_food' as const,
    refusedFoodLabel: 'Chicken Pâté',
    headline: 'Mochi just turned down Chicken Pâté, which Mochi normally eats.',
  };
  const tuna = {
    trigger: 'refused_normal_food' as const,
    refusedFoodLabel: 'Tuna Loaf',
    headline: 'Mochi just turned down Tuna Loaf, which Mochi normally eats.',
  };

  it('a pet with no trial keeps its own read', () => {
    expect(getReadyIntakeDeclines([low], null)).toEqual([low]);
  });

  it('keeps the trial input’s declines when the pet read holds none', () => {
    expect(getReadyIntakeDeclines([], { intakeDeclineHeadline: low.headline, intakeDeclineFacts: [low, pate] })).toEqual([
      low,
      pate,
    ]);
  });

  it('states one decline once when both reads hold it, whatever the case and spacing of the food', () => {
    const shouted = { ...pate, refusedFoodLabel: ' CHICKEN  PÂTÉ ' };
    expect(getReadyIntakeDeclines([low, pate], { intakeDeclineFacts: [low, shouted] })).toEqual([low, pate]);
  });

  it('two refusals of different foods are two declines', () => {
    expect(getReadyIntakeDeclines([pate], { intakeDeclineFacts: [tuna] })).toEqual([pate, tuna]);
  });

  it('two refusals reach the page as two rows with two keys (the adversarial pass)', () => {
    const { rows } = buildWorthRaising(input({ intakeDecline: getReadyIntakeDeclines([pate], { intakeDeclineFacts: [tuna] }) }));
    const intake = rows.filter((r) => r.source === 'intake');
    expect(intake.map((r) => r.text)).toEqual([pate.headline, tuna.headline]);
    expect(new Set(rows.map((r) => r.id)).size).toBe(rows.length);
  });

  it('an unknown decline from the trial input is kept beside a known one', () => {
    const unknown = getReadyIntakeDeclines([low], { intakeDeclineHeadline: 'Something the device saw.' });
    expect(unknown).toHaveLength(2);
  });
});

describe('CUL-2965 — the device row asks for the call when its own check meets the floor', () => {
  // A cat that picked at her one meal today after a baseline of good ones, judged at noon (a second
  // picked meal would be the not-eating floor's, CUL-2394): the
  // device's check says no meal rated Most or All in the 24 hours (the premise, asserted).
  const record = () => [...baseline(), meal(0, 10, SALMON, 'picked')];
  const floored = () => {
    const flags = detect(record(), DETECT_NOW, false);
    expect(flags.map((f) => [f.trigger, f.noGoodMeal24h])).toEqual([['consecutive_low', true]]);
    return { flags, declines: visitIntakeDeclines(flags, 'cat', 'Mochi') };
  };

  it('with no Signal row beside it, the row carries the floor ask (and Copy as text prints it)', () => {
    const { declines } = floored();
    const raised = buildWorthRaising(input({ intakeDecline: declines }));
    expect(raised.rows.map((r) => [r.source, r.text])).toEqual([
      ['intake', `Mochi has eaten less than usual today, and hasn't eaten most of any meal you rated in the last 24 hours — ${FLOOR_ASK.inline}.`],
    ]);
    expect(rundownToPlainText(rundown(), [], raised)).toContain(`— ${FLOOR_ASK.inline}. (from the record)`);
  });

  it('a row below the floor still carries the floor’s sentence for a read that stops answering (B1)', () => {
    const { flags } = floored();
    const notMet = visitIntakeDeclines(flags.map((f) => ({ ...f, noGoodMeal24h: false })), 'cat', 'Mochi');
    const [row] = buildWorthRaising(input({ intakeDecline: notMet })).rows;
    // CUL-2971: below the floor the row carries Home's conditional ask, never the bare fact.
    expect(row.text).toBe('Mochi has eaten less than usual today — worth keeping an eye on, and a word with your vet if it carries on.');
    expect(row.floorIfUnread).toContain(FLOOR_ASK.inline);
  });

  it('a dog’s row is never floored, and carries Home’s ask for a dog (CUL-2971)', () => {
    const { flags } = floored();
    const raised = buildWorthRaising(input({ intakeDecline: visitIntakeDeclines(flags, 'dog', 'Rex') }));
    expect(raised.rows.map((r) => r.text)).toEqual([
      'Rex has eaten less than usual today — worth keeping an eye on, and a word with your vet if it carries on.',
    ]);
  });

  it('a Signal row stating the same decline without the ask takes the floor’s words after its own', () => {
    const { flags, declines } = floored();
    const findings = signalFrom(flags);
    const { rows } = buildWorthRaising(input({ findings, intakeDecline: declines }));
    expect(rows).toHaveLength(1);
    expect(rows[0].source).toBe('signal');
    expect(rows[0].text).toBe(`${findings[0].text} Mochi hasn't eaten most of any meal you rated in the last 24 hours, so ${FLOOR_ASK.inline}.`);
  });

  it('a Signal row that already asks for the call is printed as it is, once', () => {
    const { flags, declines } = floored();
    const asks = signalFrom(flags).map((f) => ({ ...f, text: `Mochi has eaten less than usual today — ${FLOOR_ASK.inline}.` }));
    const { rows } = buildWorthRaising(input({ findings: asks, intakeDecline: declines }));
    expect(rows.map((r) => r.text)).toEqual([asks[0].text]);
  });

  it('a device decline checked and not floored leaves the Signal row untouched', () => {
    const { flags } = floored();
    const findings = signalFrom(flags);
    const notMet = visitIntakeDeclines(flags.map((f) => ({ ...f, noGoodMeal24h: false })), 'cat', 'Mochi');
    const { rows } = buildWorthRaising(input({ findings, intakeDecline: notMet }));
    expect(rows.map((r) => r.text)).toEqual([findings[0].text]);
  });
});
