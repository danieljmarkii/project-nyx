// These tests exercise only the PURE helpers; mock ./db so the static getDb
// import in rundown.ts doesn't pull expo-sqlite into the jest environment (the
// orchestrator's DB reads are covered by the aggregate layer's own tests).
// Controllable local-DB mock (names are `mock`-prefixed so the hoisted factory
// may close over them). Default: an empty store. Individual tests set per-query
// implementations via mockGetAllAsync/mockGetFirstAsync.
const mockGetAllAsync = jest.fn().mockResolvedValue([]);
const mockGetFirstAsync = jest.fn().mockResolvedValue(null);
jest.mock('./db', () => ({
  getDb: () => ({ getAllAsync: mockGetAllAsync, getFirstAsync: mockGetFirstAsync }),
}));
// Break the transitive import chain to ./supabase (which throws without env
// config) — analytics and weight both reach it. Stub the client + ./sync at the
// root so the modules under test load cleanly; ./utils stays real
// (distinctLocalDays uses the real toLocalDayKey).
jest.mock('./supabase', () => ({ supabase: { from: jest.fn() } }));
jest.mock('./sync', () => ({}));
// Override only the async aggregate WRAPPERS the orchestrator calls; keep the
// real pure cores (calendarWindow / WINDOW_DAYS / isNotEnoughData / computeWeightTrend).
const mockGetSymptomCounts = jest.fn().mockResolvedValue([]);
const mockGetIntakeRate = jest.fn().mockResolvedValue({ status: 'not_enough_data', samples: 0, needed: 4 });
const mockGetWeightHistory = jest.fn().mockResolvedValue([]);
jest.mock('./analytics', () => ({
  ...jest.requireActual('./analytics'),
  getSymptomCounts: (...a: unknown[]) => mockGetSymptomCounts(...a),
  getIntakeRate: (...a: unknown[]) => mockGetIntakeRate(...a),
}));
jest.mock('./weight', () => ({
  ...jest.requireActual('./weight'),
  getWeightHistory: (...a: unknown[]) => mockGetWeightHistory(...a),
}));

import {
  buildRundown,
  computeTimingCluster,
  computeWeightRange,
  distinctLocalDays,
  symptomTileValue,
  timingTileValue,
  weightTileValue,
  weighInCountLabel,
  appetiteTileValue,
  frequencyLabel,
  lastDoseLabel,
  sinceVisitValue,
  sinceVisitTap,
  visitDateLabel,
  SINCE_VISIT_LABEL,
  countSinceVisitChanges,
  rundownDateLine,
  rundownToPlainText,
  doseTotalLine,
  medHistoryCutoffMs,
  courseRecencyMs,
  formatMedDate,
  formatMedDateRange,
  doseCountPhrase,
  pastMedTileValue,
  pastMedEndDetail,
  earlierCoursesTile,
  pastMedCourseTile,
  pastCourseTap,
  currentMedTiles,
  splitPastCourses,
  buildPastMedications,
  pastMedsSectionLabel,
  RUNDOWN_MED_HISTORY_MONTHS,
  TIME_BANDS,
  TIMING_MIN_EVENTS,
  type TimingCluster,
  type Rundown,
  type MedItemName,
} from './rundown';
import type { MedicationCourse } from './medicationHistory';
import { resolveMedAnchorRegimenId } from './profileFocus';
import { dayKeyToLocalDate, localDayIndexOf } from './utils';
import type { SinceVisitDay } from './visitWindow';

// A derived MedicationCourse fixture for the pure past-meds copy/split tests — full defaults
// (a quiet, ended-less regimen course), overridable. The buildRundown integration test below
// exercises the real `deriveMedicationCourses` end-to-end; these pin rundown's OWN logic.
function course(over: Partial<MedicationCourse> = {}): MedicationCourse {
  return {
    key: 'reg-1',
    source: 'regimen',
    regimenId: 'reg-1',
    medicationItemId: 'item-1',
    drugName: 'Metronidazole',
    isActive: false,
    tally: { given: 0, partial: 0, missed: 0, refused: 0, unrated: 0 },
    dosesLogged: 0,
    firstDoseIso: null,
    lastDoseIso: null,
    firstDoseDay: null,
    lastDoseDay: null,
    startedAt: null,
    dosesPerDay: null,
    scheduleNotes: null,
    route: null,
    doseAmount: null,
    plannedDoses: null,
    targetDurationDays: null,
    runDays: null,
    end: { kind: 'none', lastDoseIso: null },
    ...over,
  };
}

describe('computeTimingCluster', () => {
  it('returns null below the minimum event floor', () => {
    expect(computeTimingCluster([1, 2])).toBeNull();
    expect(TIMING_MIN_EVENTS).toBe(3);
  });

  it('reports a clear overnight cluster', () => {
    // 5 of 7 between 12am–8am — the mock's canonical shape.
    const cluster = computeTimingCluster([1, 2, 3, 4, 5, 14, 20]);
    expect(cluster).not.toBeNull();
    expect(cluster?.band.key).toBe('overnight');
    expect(cluster?.count).toBe(5);
    expect(cluster?.total).toBe(7);
  });

  it('returns null when events are spread with no majority band', () => {
    // 3 bands, evenly split → no band holds ≥ half.
    expect(computeTimingCluster([1, 2, 10, 11, 18, 20])).toBeNull();
  });

  it('resolves a tie toward the earliest band (keeps overnight legible)', () => {
    // 2 overnight (0–8), 2 evening (16–24), total 4 → each 50%; earliest wins.
    const cluster = computeTimingCluster([1, 6, 18, 22]);
    expect(cluster?.band.key).toBe('overnight');
    expect(cluster?.count).toBe(2);
  });

  it('ignores out-of-range / non-integer hours', () => {
    const cluster = computeTimingCluster([1, 2, 3, -1, 24, 12.5, NaN]);
    expect(cluster?.total).toBe(3);
    expect(cluster?.band.key).toBe('overnight');
  });

  it('covers the full clock across the three bands with no gap', () => {
    expect(TIME_BANDS.map((b) => [b.startHour, b.endHour])).toEqual([
      [0, 8],
      [8, 16],
      [16, 24],
    ]);
  });
});

describe('computeWeightRange', () => {
  it('returns null with no readings', () => {
    expect(computeWeightRange([])).toBeNull();
    expect(computeWeightRange([NaN, Infinity])).toBeNull();
  });

  it('collapses a single reading to a point', () => {
    expect(computeWeightRange([9.5])).toEqual({ minLbs: 9.5, maxLbs: 9.5, count: 1 });
  });

  it('reports min/max over a series', () => {
    expect(computeWeightRange([9.5, 9.3, 9.7, 9.4])).toEqual({
      minLbs: 9.3,
      maxLbs: 9.7,
      count: 4,
    });
  });
});

describe('distinctLocalDays', () => {
  it('counts distinct local calendar days (midday UTC is TZ-robust)', () => {
    expect(
      distinctLocalDays([
        '2026-07-10T12:00:00Z',
        '2026-07-10T18:00:00Z',
        '2026-07-11T12:00:00Z',
      ]),
    ).toBe(2);
  });

  it('ignores unparseable timestamps', () => {
    expect(distinctLocalDays(['not-a-date', '2026-07-10T12:00:00Z'])).toBe(1);
    expect(distinctLocalDays([])).toBe(0);
  });
});

describe('symptomTileValue', () => {
  it('formats the 30-day count and this-week count', () => {
    expect(symptomTileValue(7, 3)).toBe('7 in 30 days · 3 this week');
  });
  it('says "none this week" for a zero week count (never blank)', () => {
    expect(symptomTileValue(4, 0)).toBe('4 in 30 days · none this week');
  });
});

describe('timingTileValue', () => {
  it('is a factual recount, no "clustered" verdict', () => {
    const cluster: TimingCluster = {
      band: { key: 'overnight', label: '12am–8am', startHour: 0, endHour: 8 },
      count: 5,
      total: 7,
    };
    expect(timingTileValue(cluster)).toBe('5 of 7 between 12am–8am');
  });
});

describe('weightTileValue / weighInCountLabel', () => {
  it('renders a range in lbs', () => {
    expect(weightTileValue({ minLbs: 9.3, maxLbs: 9.7, count: 6 })).toBe('9.3–9.7 lbs');
  });
  it('renders a single value when min === max', () => {
    expect(weightTileValue({ minLbs: 9.5, maxLbs: 9.5, count: 1 })).toBe('9.5 lbs');
  });
  it('pluralises weigh-ins', () => {
    expect(weighInCountLabel(1)).toBe('1 weigh-in');
    expect(weighInCountLabel(6)).toBe('6 weigh-ins');
  });
});

describe('appetiteTileValue', () => {
  it('reports a finished-of-rated fraction, never a verdict or "picky"', () => {
    const value = appetiteTileValue({
      rate: 24 / 28,
      finishedMeals: 24,
      ratedMeals: 28,
      freeFedExcluded: 0,
      intakeNotDirectlyObserved: false,
    });
    expect(value).toBe('24 of 28 meals finished');
    expect(value).not.toMatch(/picky|usual|good|fine|normal|healthy/i);
  });

  it('is honest about a data gap rather than guessing', () => {
    expect(appetiteTileValue({ status: 'not_enough_data' })).toBe(
      'Too few meals logged to read appetite',
    );
  });
});

describe('frequencyLabel', () => {
  it('maps a null schedule to As needed (PRN)', () => {
    expect(frequencyLabel(null)).toBe('As needed');
  });
  it('names the common schedules', () => {
    expect(frequencyLabel(1)).toBe('Once a day');
    expect(frequencyLabel(2)).toBe('Twice a day');
    expect(frequencyLabel(3)).toBe('3× a day');
    expect(frequencyLabel(5)).toBe('5× a day');
  });
});

// The rundown's day for the pure date helpers (H-10: a year only outside this year).
const TODAY = '2026-09-25';

describe('lastDoseLabel', () => {
  it('is honest — "no dose logged yet", never "none needed"', () => {
    expect(lastDoseLabel(null, TODAY)).toBe('no dose logged yet');
    expect(lastDoseLabel('garbage', TODAY)).toBe('no dose logged yet');
  });
  // Built from LOCAL components (C-29): midday UTC is already tomorrow at UTC+14.
  const localNoon = (y: number, m: number, d: number) => new Date(y, m - 1, d, 12).toISOString();
  it('prefixes the dose\'s LOCAL day with "last", bare in the current year', () => {
    expect(lastDoseLabel(localNoon(2026, 7, 10), TODAY)).toBe('last Jul 10');
  });
  it('stamps the year on a dose from another year (CUL-1126: a dormant PRN course)', () => {
    expect(lastDoseLabel(localNoon(2025, 7, 10), TODAY)).toBe('last Jul 10, 2025');
  });
  it('names the LOCAL day of a late-evening dose, not its UTC day', () => {
    const lateEvening = new Date(2026, 6, 10, 23, 30).toISOString();
    expect(lastDoseLabel(lateEvening, TODAY)).toBe('last Jul 10');
  });
});

describe('sinceVisitValue', () => {
  it('joins both deltas', () => {
    expect(sinceVisitValue({ newFoods: 2, newMeds: 1 })).toBe('2 new foods · 1 new med');
  });
  it('singular/plural per part', () => {
    expect(sinceVisitValue({ newFoods: 1, newMeds: 0 })).toBe('1 new food');
    expect(sinceVisitValue({ newFoods: 0, newMeds: 2 })).toBe('2 new meds');
  });
  it('states nothing changed plainly', () => {
    expect(sinceVisitValue({ newFoods: 0, newMeds: 0 })).toBe('No new foods or meds logged');
  });
});

describe('sinceVisitTap', () => {
  it('routes a food change to Foods', () => {
    expect(sinceVisitTap({ newFoods: 2, newMeds: 0 })).toEqual({ kind: 'foods' });
    expect(sinceVisitTap({ newFoods: 1, newMeds: 1 })).toEqual({ kind: 'foods' });
  });
  it('routes a MED-ONLY change to meds (never the food library)', () => {
    expect(sinceVisitTap({ newFoods: 0, newMeds: 1 })).toEqual({ kind: 'meds' });
  });
  it('routes no change to History, since the last visit (HV-11)', () => {
    expect(sinceVisitTap({ newFoods: 0, newMeds: 0 })).toEqual({ kind: 'history', door: { scope: 'since-visit' } });
  });
});

describe('rundownDateLine', () => {
  it('self-dates the artifact with its window (P6 record hygiene)', () => {
    const line = rundownDateLine(Date.parse('2026-07-18T12:00:00Z'));
    expect(line).toMatch(/^As of /);
    expect(line).toContain('last 30 days');
  });
});

describe('visitDateLabel (H-10, CUL-1126)', () => {
  const day = (k: string) => k as SinceVisitDay;
  it('is the visit day, bare in the current year', () => {
    expect(visitDateLabel(day('2026-07-02'), TODAY)).toBe('Jul 2');
  });
  it('carries the year outside it: fourteen months never reads as eleven weeks', () => {
    // The issue's counterexample: a visit on Jul 2, 2025 read in September 2026.
    expect(visitDateLabel(day('2025-07-02'), TODAY)).toBe('Jul 2, 2025');
  });
  it('reads the key as a calendar day, never as UTC midnight (the day before, behind UTC)', () => {
    // `Date.parse('2026-07-02')` is UTC midnight, which the old label printed as Jul 1 at
    // every negative offset. The non-UTC CI job runs this at UTC−10.
    expect(visitDateLabel(day('2026-07-02'), TODAY)).not.toBe('Jul 1');
  });
  it('the tile is named as History names the window', () => {
    expect(SINCE_VISIT_LABEL).toBe('Since the last vet visit');
  });
});

// ── Past medications (B-140 PR 4) — pure copy, windowing, and the H1 register ──────
// The reassurance/H1 invariants are re-asserted end-to-end in buildRundown's own
// past-meds case below (clinical-guardrails Pattern 8); these pin the pieces.

describe('medHistoryCutoffMs / pastMedsSectionLabel', () => {
  it('is roughly 12 months before now (zone-robust range)', () => {
    const now = Date.parse('2026-08-04T12:00:00Z');
    const daysBefore = (now - medHistoryCutoffMs(now)) / 86_400_000;
    expect(daysBefore).toBeGreaterThanOrEqual(360);
    expect(daysBefore).toBeLessThanOrEqual(372);
    expect(RUNDOWN_MED_HISTORY_MONTHS).toBe(12);
  });
  it('labels the section from the same window constant (pins the copy)', () => {
    expect(pastMedsSectionLabel()).toBe('Medications — past 12 months');
  });
});

describe('courseRecencyMs', () => {
  it('prefers the last dose (an instant), then the ended date, then the start', () => {
    // A real instant → its absolute ms.
    expect(courseRecencyMs(course({ lastDoseIso: '2026-07-10T09:00:00Z' }))).toBe(
      Date.parse('2026-07-10T09:00:00Z'),
    );
    // A DATE-only field → LOCAL midnight (via dayKeyToLocalDate), NOT Date.parse's UTC
    // midnight — so the split compares on the same local basis as medHistoryCutoffMs (B-441).
    expect(
      courseRecencyMs(
        course({ lastDoseIso: null, end: { kind: 'ended', status: 'completed', endedAt: '2026-03-16' } }),
      ),
    ).toBe(dayKeyToLocalDate('2026-03-16')!.getTime());
    expect(courseRecencyMs(course({ lastDoseIso: null, startedAt: '2026-02-01' }))).toBe(
      dayKeyToLocalDate('2026-02-01')!.getTime(),
    );
  });
  it('is null (→ never folded) when the course carries no usable date', () => {
    expect(courseRecencyMs(course({ lastDoseIso: null, startedAt: null }))).toBeNull();
  });
});

describe('formatMedDate', () => {
  it('formats a day key as "Mon D", picking the right day (TZ-stable)', () => {
    expect(formatMedDate('2026-03-16', TODAY)).toBe('Mar 16');
  });
  it('stamps the year outside the current year (the block spans twelve months)', () => {
    expect(formatMedDate('2025-10-16', TODAY)).toBe('Oct 16, 2025');
  });
  it('slices a stray datetime to its calendar day', () => {
    expect(formatMedDate('2026-03-16T09:00:00Z', TODAY)).toBe('Mar 16');
  });
  it('returns null for absent/malformed input (never a guessed date)', () => {
    expect(formatMedDate(null, TODAY)).toBeNull();
    expect(formatMedDate('garbage', TODAY)).toBeNull();
    expect(formatMedDate('2026-02-30', TODAY)).toBeNull();
  });
});

describe('formatMedDateRange (the year stated once, H-10)', () => {
  it('collapses a same-month range to "Mon D – D"', () => {
    expect(formatMedDateRange('2026-03-03', '2026-03-16', TODAY)).toBe('Mar 3 – 16');
  });
  it('keeps both months across a same-year boundary', () => {
    expect(formatMedDateRange('2026-03-30', '2026-04-02', TODAY)).toBe('Mar 30 – Apr 2');
  });
  it('states another year once, at the end', () => {
    expect(formatMedDateRange('2025-10-03', '2025-10-16', TODAY)).toBe('Oct 3 – 16, 2025');
  });
  it('across a new year, stamps only the side outside this year (never a bare "Dec 30 – Jan 2")', () => {
    expect(formatMedDateRange('2025-12-30', '2026-01-02', TODAY)).toBe('Dec 30, 2025 – Jan 2');
    // Read the following year, both sides are outside it.
    expect(formatMedDateRange('2025-12-30', '2026-01-02', '2027-02-01')).toBe('Dec 30, 2025 – Jan 2, 2026');
  });
  it('renders a single day when the endpoints coincide', () => {
    expect(formatMedDateRange('2026-02-11', '2026-02-11', TODAY)).toBe('Feb 11');
  });
  it('renders the one known endpoint, or null when neither is known', () => {
    expect(formatMedDateRange('2026-02-11', null, TODAY)).toBe('Feb 11');
    expect(formatMedDateRange(null, '2026-02-11', TODAY)).toBe('Feb 11');
    expect(formatMedDateRange(null, null, TODAY)).toBeNull();
  });
  it('an end recorded before its start prints the start alone, never an inverted window', () => {
    expect(formatMedDateRange('2026-03-16', '2026-03-03', TODAY)).toBe('Mar 16');
  });
});

describe('doseCountPhrase', () => {
  it('pluralises', () => {
    expect(doseCountPhrase(1)).toBe('1 dose');
    expect(doseCountPhrase(26)).toBe('26 doses');
    expect(doseCountPhrase(0)).toBe('0 doses');
  });
});

describe('pastMedTileValue', () => {
  it('an ended course leads with its window, then length, then count', () => {
    const v = pastMedTileValue(
      course({
        startedAt: '2026-03-03',
        runDays: 14,
        dosesLogged: 26,
        end: { kind: 'ended', status: 'completed', endedAt: '2026-03-16' },
      }),
      TODAY,
    );
    expect(v).toBe('Mar 3 – 16 · 14 days · 26 doses');
  });
  it('a no-end course leads with the dose count, then the logged span', () => {
    const v = pastMedTileValue(
      course({
        source: 'doses',
        drugName: null,
        dosesLogged: 3,
        firstDoseDay: '2026-06-02',
        lastDoseDay: '2026-06-09',
        end: { kind: 'none', lastDoseIso: '2026-06-09T09:00:00Z' },
      }),
      TODAY,
    );
    expect(v).toBe('3 doses · Jun 2 – 9');
  });
  it('a single logged dose reads "1 dose · Mon D"', () => {
    const v = pastMedTileValue(
      course({
        source: 'doses',
        drugName: null,
        dosesLogged: 1,
        firstDoseDay: '2026-02-11',
        lastDoseDay: '2026-02-11',
      }),
      TODAY,
    );
    expect(v).toBe('1 dose · Feb 11');
  });
});

describe('pastMedEndDetail (H1 — ending only from an owner action)', () => {
  it('renders "Ended {date}" ONLY for an owner-ended course', () => {
    expect(
      pastMedEndDetail(course({ end: { kind: 'ended', status: 'completed', endedAt: '2026-03-16' } }), TODAY),
    ).toBe('Ended Mar 16');
    expect(
      pastMedEndDetail(course({ end: { kind: 'ended', status: 'completed', endedAt: '2025-11-02' } }), TODAY),
    ).toBe('Ended Nov 2, 2025');
    // Ended but the date did not survive: still "Ended", never a guessed date.
    expect(
      pastMedEndDetail(course({ end: { kind: 'ended', status: 'stopped', endedAt: null } }), TODAY),
    ).toBe('Ended');
  });
  it('renders "No end recorded" for silence — never "completed"/"ongoing"/a wellness word', () => {
    const d = pastMedEndDetail(course({ end: { kind: 'none', lastDoseIso: null } }), TODAY);
    expect(d).toBe('No end recorded');
    expect(d).not.toMatch(/\b(complete|completed|ongoing|active|fine|well|good|normal)\b/i);
  });
});

describe('earlierCoursesTile (the D3 fold)', () => {
  it('is a quiet, non-tappable disclosure with a pluralised count', () => {
    expect(earlierCoursesTile(3)).toEqual({
      key: 'meds_past',
      label: 'Earlier',
      value: '3 earlier courses, over a year ago',
      tap: null,
      empty: true,
    });
    expect(earlierCoursesTile(1).value).toBe('1 earlier course, over a year ago');
  });
});

describe('pastMedCourseTile (tap targets)', () => {
  // CUL-1350: `/medication/[id]` reads the drug LIBRARY, so a regimen id there resolved no row.
  it('a regimen course opens its drug\'s library item, never the course id', () => {
    const tap = pastMedCourseTile(
      course({ source: 'regimen', regimenId: 'reg-9', medicationItemId: 'item-metro' }),
      'Metronidazole',
      TODAY,
    ).tap;
    expect(tap).toEqual({ kind: 'medication', medicationItemId: 'item-metro' });
  });
  it('a regimen course with no library item opens History on that course', () => {
    expect(pastCourseTap(course({ key: 'reg-9', regimenId: 'reg-9', medicationItemId: null }))).toEqual({
      kind: 'history',
      door: { scope: 'course', courseKey: 'reg-9' },
    });
  });
  it('a dose-derived course (no regimen) taps to History, on that course (HV-11)', () => {
    expect(
      pastMedCourseTile(course({ key: 'item:item-1', source: 'doses', regimenId: null, drugName: null }), 'Zyrtec', TODAY).tap,
    ).toEqual({ kind: 'history', door: { scope: 'course', courseKey: 'item:item-1' } });
  });
});

describe('currentMedTiles', () => {
  it('None active is the designed empty row, opening the medications section', () => {
    expect(currentMedTiles([], [], TODAY)).toEqual([
      { key: 'meds', label: 'Current meds', value: 'None active', tap: { kind: 'meds' }, empty: true },
    ]);
  });
  it('reads last dose off the shared course, and says so honestly when there is none', () => {
    const regs = [
      { id: 'reg-a', medicationItemId: 'item-a', drugName: 'Amoxicillin', dosesPerDay: 2 },
      { id: 'reg-b', medicationItemId: null, drugName: 'Gabapentin', dosesPerDay: null },
    ];
    const tiles = currentMedTiles(
      regs,
      [course({ key: 'reg-a', regimenId: 'reg-a', isActive: true, lastDoseIso: '2026-07-10T12:00:00Z' })],
      TODAY,
    );
    expect(tiles[0].value).toMatch(/· last /);
    expect(tiles[1].value).toMatch(/no dose logged yet$/);
  });
});

describe('splitPastCourses', () => {
  const now = Date.parse('2026-08-04T12:00:00Z');
  it('shows recent past courses, folds older ones, and drops active courses', () => {
    const recent = course({ key: 'recent', lastDoseIso: '2026-07-01T12:00:00Z' });
    const old = course({ key: 'old', lastDoseIso: '2024-01-01T12:00:00Z' });
    const active = course({ key: 'active', isActive: true, lastDoseIso: '2026-08-01T12:00:00Z' });
    const { shown, earlierCount } = splitPastCourses([recent, old, active], now);
    expect(shown.map((c) => c.key)).toEqual(['recent']);
    expect(earlierCount).toBe(1);
  });
});

describe('buildPastMedications', () => {
  const now = Date.parse('2026-08-04T12:00:00Z');
  const names = new Map<string, MedItemName>([
    ['item-zyrtec', { generic: 'cetirizine', brand: 'Zyrtec' }],
  ]);
  // Recency order (newest last dose first), as the derivation would hand them over.
  const orphan = course({
    key: 'item:item-zyrtec',
    source: 'doses',
    regimenId: null,
    drugName: null,
    medicationItemId: 'item-zyrtec',
    dosesLogged: 3,
    firstDoseDay: '2026-06-02',
    lastDoseDay: '2026-06-09',
    lastDoseIso: '2026-06-09T12:00:00Z',
    end: { kind: 'none', lastDoseIso: '2026-06-09T12:00:00Z' },
  });
  const ended = course({
    key: 'reg-metro',
    source: 'regimen',
    regimenId: 'reg-metro',
    medicationItemId: 'item-metro',
    drugName: 'Metronidazole',
    startedAt: '2026-03-03',
    runDays: 14,
    dosesLogged: 26,
    lastDoseIso: '2026-03-16T12:00:00Z',
    end: { kind: 'ended', status: 'completed', endedAt: '2026-03-16' },
  });

  it('names each course (brand-first for dose-derived) and sets the register + tap', () => {
    const tiles = buildPastMedications([orphan, ended], names, now);
    expect(tiles).toHaveLength(2);
    expect(tiles[0].label).toBe('Zyrtec'); // brand-first (B-171)
    expect(tiles[0].value).toContain('3 doses');
    expect(tiles[0].detail).toBe('No end recorded');
    expect(tiles[0].tap).toEqual({ kind: 'history', door: { scope: 'course', courseKey: 'item:item-zyrtec' } });
    expect(tiles[1].label).toBe('Metronidazole');
    expect(tiles[1].detail).toMatch(/^Ended /);
    expect(tiles[1].tap).toEqual({ kind: 'medication', medicationItemId: 'item-metro' });
  });

  it('falls back to "Medication" for a dose-derived course with no cached name', () => {
    const nameless = course({ source: 'doses', regimenId: null, drugName: null, medicationItemId: 'item-unknown' });
    expect(buildPastMedications([nameless], names, now)[0].label).toBe('Medication');
  });

  it('appends the folded "earlier courses" row when older courses exist', () => {
    const old = course({ key: 'old', drugName: 'Prednisolone', lastDoseIso: '2024-05-01T12:00:00Z' });
    const tiles = buildPastMedications([ended, old], names, now);
    // ended shown; old folded → the final row is the fold, non-tappable.
    expect(tiles[tiles.length - 1]).toEqual(earlierCoursesTile(1));
  });
});

describe('rundownToPlainText', () => {
  const rundown: Rundown = {
    petName: 'Pixel',
    generatedAtMs: 0,
    tiles: [
      { key: 'symptoms', label: 'Vomiting', value: '7 in 30 days · 3 this week', tap: null },
      {
        key: 'timing',
        label: 'Timing',
        value: '5 of 7 · 12am–8am',
        detail: 'Vomiting',
        tap: null,
      },
      { key: 'weight', label: 'Weight', value: 'No weigh-ins logged', tap: null, empty: true },
    ],
    pastMedications: [],
    // Nothing in the plain-text export reads `facts` — it is the derivation Get
    // ready quotes (CUL-903) — so the fixture carries the empty shape rather than a
    // populated one, which keeps this suite's subject the tiles.
    facts: { courses: [], medItemNames: new Map(), lastVisitAt: null, weighIns: [] },
  };

  // Row 04 (CUL-2818; CV-04.6): Get ready's *Copy as text* left the owner's questions out.
  it('carries the owner’s questions, as written, above the sign-off, and only theirs', () => {
    const text = rundownToPlainText(rundown, [
      { text: ' Should I be worried about the weight? ', source: 'owner' },
      { text: 'Vomiting, weekly', source: 'record' },
      { text: 'Which ear?', source: 'owner', answer: 'The left.' },
    ]);
    expect(text).toContain(
      ['Questions for the vet', '• Should I be worried about the weight?', '• Which ear?', '  Answer: The left.'].join('\n'),
    );
    expect(text).not.toContain('• Vomiting, weekly');
    expect(text.indexOf('Questions for the vet')).toBeLessThan(text.indexOf('From Culprit'));
  });

  // CUL-2930 (`pm-feature-review`): the copy carried into the room left out the rows the
  // page led with, because a Signal finding and the trial's line have no tile.
  describe('what the page raised', () => {
    const SAFETY = 'Pixel has had vomiting on 4 of the last 7 days, up from 1 the week before — worth booking a vet visit soon.';
    const raised = {
      rows: [
        { text: SAFETY, detail: null, sourceLabel: 'from the Signal' },
        { text: 'Rabbit trial · day 49 of 56', detail: 'Meals logged on 41 of 49 days', sourceLabel: 'from the trial' },
      ],
      signalUnavailable: false,
      intakeUnavailable: false,
    };

    it('leads the text, word for word, with each row’s source, above the tiles', () => {
      const text = rundownToPlainText(rundown, [], raised);
      expect(text).toContain(
        ['Worth raising', `• ${SAFETY} (from the Signal)`, '• Rabbit trial · day 49 of 56 (from the trial)', '  Meals logged on 41 of 49 days'].join('\n'),
      );
      expect(text.indexOf('Worth raising')).toBeLessThan(text.indexOf('Vomiting: 7 in 30 days'));
    });

    // CUL-2950: the trial row's safety content lives in `recheck.questions`, never in its
    // `text` (the trial's title) or `detail` (its sub-line), so the copy printed a refusing
    // cat's trial as a name and two dates under "Worth raising".
    describe('a trial row carrying the recheck', () => {
      const REFUSAL = 'Nyx has refused 3 of the last 4 trial meals.';
      const ASK = 'A cat that isn’t eating needs a call today, whatever the trial is doing.';
      const COUNT = "Vomiting logged: 2 in the trial's 23 days, the last on Nov 30";
      const trialRow = {
        text: 'Rabbit trial · day 23 of 56',
        detail: 'Royal Canin Rabbit · since Nov 9 · ends Jan 4',
        sourceLabel: 'from the trial',
        recheck: {
          title: 'Rabbit trial · day 23 of 56',
          subline: 'Royal Canin Rabbit · since Nov 9 · ends Jan 4',
          isSafety: true,
          ask: 'call' as const,
          questions: [
            {
              key: 'eating' as const,
              question: 'Is Nyx eating the trial diet?',
              answers: [
                { text: REFUSAL, label: null, role: 'flag' as const },
                { text: ASK, label: null, role: 'flag' as const },
              ],
              doseList: null,
            },
            {
              key: 'symptoms' as const,
              question: 'What have Nyx’s symptoms done?',
              answers: [{ text: COUNT, label: null, role: 'fact' as const }],
              doseList: null,
            },
            {
              key: 'other_meds' as const,
              question: 'What else is Nyx on?',
              answers: [{ text: 'Twice a day · last dose today', label: 'Cerenia', role: 'fact' as const }],
              doseList: null,
            },
          ],
        },
      };
      const flagged = { rows: [trialRow], signalUnavailable: false, intakeUnavailable: false };

      it('prints the refusal and the call-today ask under the trial row, then every other answer', () => {
        const text = rundownToPlainText(rundown, [], flagged);
        expect(text).toContain(
          [
            'Worth raising',
            '• Rabbit trial · day 23 of 56 (from the trial)',
            '  Royal Canin Rabbit · since Nov 9 · ends Jan 4',
            '  What the vet will ask',
            '  Is Nyx eating the trial diet?',
            `    ${REFUSAL}`,
            `    ${ASK}`,
            '  What have Nyx’s symptoms done?',
            `    ${COUNT}`,
            '  What else is Nyx on?',
            '    Cerenia · Twice a day · last dose today',
            '',
          ].join('\n'),
        );
      });

      it('keeps a flag line first under its question, whatever order the answers arrive in', () => {
        const eating = trialRow.recheck.questions[0];
        const reordered = {
          ...flagged,
          rows: [{
            ...trialRow,
            recheck: {
              ...trialRow.recheck,
              questions: [{
                ...eating,
                answers: [{ text: 'Most meals don’t yet say how much was eaten.', label: null, role: 'fact' as const }, ...eating.answers],
              }],
            },
          }],
        };
        const text = rundownToPlainText(rundown, [], reordered);
        expect(text.indexOf(REFUSAL)).toBeLessThan(text.indexOf('Most meals don’t yet say'));
        expect(text.indexOf(ASK)).toBeLessThan(text.indexOf('Most meals don’t yet say'));
      });

      it('says the total of the capped dose rows, where the screen draws its door', () => {
        const byMouth = {
          key: 'by_mouth' as const,
          question: 'Has Nyx had anything besides the trial diet, chewable medicine included?',
          answers: [{ text: 'Nov 30, 8:00 AM · flavoured chewable', label: 'Rimadyl', role: 'fact' as const }],
          doseList: { label: 'See all 7 logged doses given by mouth', total: 7 },
        };
        const capped = { ...flagged, rows: [{ ...trialRow, recheck: { ...trialRow.recheck, questions: [byMouth] } }] };
        const text = rundownToPlainText(rundown, [], capped);
        expect(doseTotalLine(7)).toBe('7 logged doses given by mouth. The newest are listed here.');
        expect(text).toContain(`    Rimadyl · Nov 30, 8:00 AM · flavoured chewable\n    ${doseTotalLine(7)}`);
        // The door's own words are a button's, and a text has no button.
        expect(text).not.toContain('See all');
        // Uncapped, nothing is said about a total.
        const uncapped = { ...flagged, rows: [{ ...trialRow, recheck: { ...trialRow.recheck, questions: [{ ...byMouth, doseList: null }] } }] };
        expect(rundownToPlainText(rundown, [], uncapped)).not.toContain('The newest are listed here');
      });

      it('a row with no recheck, or a recheck with no question, prints as it did', () => {
        const { recheck: _recheck, ...bare } = trialRow;
        const plain = rundownToPlainText(rundown, [], { ...flagged, rows: [bare] });
        expect(plain).not.toContain('What the vet will ask');
        const empty = { ...flagged, rows: [{ ...trialRow, recheck: { ...trialRow.recheck, questions: [] } }] };
        expect(rundownToPlainText(rundown, [], empty)).toBe(plain);
      });
    });

    it('a read that did not answer is said in the text, which never saw the page’s gap line', () => {
      const text = rundownToPlainText(rundown, [], { rows: [], signalUnavailable: true, intakeUnavailable: true });
      expect(text).toContain('Pixel’s Signal couldn’t be read when this was copied, so anything it has flagged isn’t in this list.');
      expect(text).toContain('How Pixel has been eating couldn’t be checked when this was copied.');
    });

    it('a Signal read only in part keeps its rows and says the list may be short (CUL-3471)', () => {
      const flagged = { text: 'Pixel has eaten less.', detail: null, sourceLabel: 'from the Signal', source: 'signal' };
      const text = rundownToPlainText(rundown, [], { rows: [flagged], signalUnavailable: true, intakeUnavailable: false });
      expect(text).toContain('Pixel has eaten less.');
      expect(text).toContain('Pixel’s Signal couldn’t be read in full when this was copied, so this list may be missing something it has flagged.');
      expect(text).not.toContain('isn’t in this list');
    });

    it('a trial read only in part is named, with what the owner can say instead (CUL-3545)', () => {
      const trial = { text: 'Rabbit trial · day 10 of 56', detail: null, sourceLabel: 'from the trial', source: 'trial' };
      const text = rundownToPlainText(rundown, [], { rows: [trial], signalUnavailable: false, intakeUnavailable: false, trialUnavailable: true });
      expect(text).toContain('Pixel’s diet trial couldn’t be read in full when this was copied, so this list may be missing something it has flagged. Tell the vet if Pixel has been leaving the trial food.');
    });

    it('rows that had not answered are named as missing, never left out in silence', () => {
      const text = rundownToPlainText(rundown, [], { rows: [], signalUnavailable: false, intakeUnavailable: false, unread: true });
      expect(text).toContain('Pixel’s record couldn’t be read in full when this was copied, so this list may be missing things.');
    });

    it('a quiet record that answered adds no section and no absence line', () => {
      const quiet = { rows: [], signalUnavailable: false, intakeUnavailable: false };
      expect(rundownToPlainText(rundown, [], quiet)).toBe(rundownToPlainText(rundown));
      expect(rundownToPlainText(rundown, [], quiet)).not.toMatch(/nothing to raise/i);
    });
  });

  it('with no questions the text is exactly what it was', () => {
    expect(rundownToPlainText(rundown, [])).toBe(rundownToPlainText(rundown));
    expect(rundownToPlainText(rundown)).not.toContain('Questions for the vet');
  });

  it('renders a titled, denominator-carrying plain-text artifact', () => {
    const text = rundownToPlainText(rundown);
    expect(text).toContain('Pixel — visit rundown');
    expect(text).toMatch(/As of .+ · last 30 days/);
    expect(text).toContain('Vomiting: 7 in 30 days · 3 this week');
    expect(text).toContain('Timing: 5 of 7 · 12am–8am (Vomiting)');
    expect(text).toContain('Weight: No weigh-ins logged');
    expect(text).toContain("From Culprit — your pet's logged record.");
  });

  it('carries no verdict / reassurance vocabulary', () => {
    expect(rundownToPlainText(rundown)).not.toMatch(/\b(fine|healthy|normal|picky|good|well)\b/i);
  });

  it('delineates the past-meds section under its own heading when present', () => {
    const withPast: Rundown = {
      ...rundown,
      pastMedications: [
        { key: 'meds_past', label: 'Metronidazole', value: 'Mar 3 – 16 · 14 days · 26 doses', detail: 'Ended Mar 16', tap: null },
        earlierCoursesTile(2),
      ],
    };
    const text = rundownToPlainText(withPast);
    expect(text).toContain(pastMedsSectionLabel());
    expect(text).toContain('Metronidazole: Mar 3 – 16 · 14 days · 26 doses (Ended Mar 16)');
    expect(text).toContain('Earlier: 2 earlier courses, over a year ago');
    // The section sits above the sign-off, not after it.
    expect(text.indexOf(pastMedsSectionLabel())).toBeLessThan(text.indexOf('From Culprit'));
  });
});

// ── Orchestrator (buildRundown) — the never-reassure invariant as a TEST, not a
// comment (clinical-guardrails Pattern 8). The empty-store case is where
// reassurance-by-absence is the real hazard; a populated case pins the tile
// assembly + tap targets.
const REASSURANCE_RE = /\b(fine|okay|healthy|nothing to worry|well|normal|good|picky|stable|all clear)\b/i;

function assertNoReassuranceAcrossTiles(r: Rundown): void {
  // Every rendered string, including the past-meds block (H1/reassurance ride on it too).
  for (const tile of [...r.tiles, ...r.pastMedications]) {
    for (const s of [tile.label, tile.value, tile.detail ?? '']) {
      expect(s).not.toMatch(REASSURANCE_RE);
      expect(s).not.toContain('!');
    }
  }
}

describe('buildRundown', () => {
  beforeEach(() => {
    mockGetAllAsync.mockReset().mockResolvedValue([]);
    mockGetFirstAsync.mockReset().mockResolvedValue(null);
    mockGetSymptomCounts.mockReset().mockResolvedValue([]);
    mockGetIntakeRate.mockReset().mockResolvedValue({ status: 'not_enough_data', samples: 0, needed: 4 });
    mockGetWeightHistory.mockReset().mockResolvedValue([]);
  });

  it('an empty record yields honest empty states with NO reassurance', async () => {
    const r = await buildRundown('pet-1', 'Pixel', Date.parse('2026-07-18T12:00:00Z'));
    const byKey = (k: string) => r.tiles.find((t) => t.key === k);

    // Symptoms: coverage fact, never wellness (G2).
    expect(byKey('symptoms')?.value).toBe('None logged in 30 days');
    // Its door is the claim's own scope (HV-11): an absence, audited over All symptoms.
    expect(byKey('symptoms')?.tap).toEqual({ kind: 'history', door: { scope: 'symptoms-30d' } });
    // No timing tile without symptoms.
    expect(byKey('timing')).toBeUndefined();
    // Appetite: honest data-gap, not a guess.
    expect(byKey('appetite')?.value).toBe('Too few meals logged to read appetite');
    expect(byKey('weight')?.value).toBe('No weigh-ins logged');
    expect(byKey('meds')?.value).toBe('None active');
    expect(byKey('since_visit')?.value).toBe('No prior visit logged');
    // No regimens, no doses → no past-meds block (silence, not an empty-state finding).
    expect(r.pastMedications).toEqual([]);

    assertNoReassuranceAcrossTiles(r);
  });

  it('assembles the populated rundown (counts, timing, meds, since-visit) with NO reassurance', async () => {
    mockGetSymptomCounts.mockImplementation(async (_petId: string, window: string) =>
      window === 'week'
        ? [{ symptomType: 'vomit', current: 3, prior: 2, delta: 1 }]
        : [{ symptomType: 'vomit', current: 7, prior: 5, delta: 2 }],
    );
    mockGetIntakeRate.mockResolvedValue({
      rate: 24 / 28,
      finishedMeals: 24,
      ratedMeals: 28,
      freeFedExcluded: 0,
      intakeNotDirectlyObserved: false,
    });
    mockGetWeightHistory.mockResolvedValue([
      { weightKg: 4.2, occurredAt: '2026-06-20T12:00:00Z' },
      { weightKg: 4.3, occurredAt: '2026-07-10T12:00:00Z' },
    ]);

    // Local components throughout (C-29), so every CI zone reads the same days.
    const at = (m: number, d: number, h = 12) => new Date(2026, m - 1, d, h).toISOString();
    mockGetAllAsync.mockImplementation(async (sql: string) => {
      // readActiveRegimens (the "Current meds" block) — matched by its status filter.
      if (sql.includes("status = 'active'")) {
        return [{ id: 'reg-1', medication_item_id: 'item-cerenia', drug_name: 'Cerenia', doses_per_day: null }];
      }
      // The shared visit bound (`readLatestVisitBefore`): every live visit day, filtered
      // in code. Jul 18 is the rundown's own day and Jul 25 is ahead: neither anchors.
      if (sql.includes('FROM vet_visits')) {
        return [{ visited_at: '2026-06-01' }, { visited_at: '2026-07-02' }, { visited_at: '2026-07-18' }, { visited_at: '2026-07-25' }];
      }
      // Since-visit foods: food-a was first fed before the visit, b and c after it.
      if (sql.includes('m.food_item_id AS food_item_id')) {
        return [
          { food_item_id: 'food-a', occurred_at: at(6, 1) },
          { food_item_id: 'food-a', occurred_at: at(7, 5) },
          { food_item_id: 'food-b', occurred_at: at(7, 3) },
          { food_item_id: 'food-c', occurred_at: at(7, 10) },
        ];
      }
      // Since-visit regimens: one started ON the visit day (the window includes it).
      if (sql.includes('SELECT started_at FROM medications')) {
        return [{ started_at: '2026-07-02' }, { started_at: '2026-06-01' }];
      }
      // The course reads: the one active regimen and its one linked dose (its last dose),
      // so no past course exists and the past block is absent.
      if (sql.includes('target_duration_doses')) {
        return [{
          id: 'reg-1', medication_item_id: 'item-cerenia', drug_name: 'Cerenia', dose_amount: null,
          route: null, doses_per_day: null, schedule_notes: null, started_at: '2026-07-01',
          target_duration_days: null, target_duration_doses: null, status: 'active', ended_at: null,
        }];
      }
      if (sql.includes('ma.medication_id AS medication_id')) {
        return [{ medication_id: 'reg-1', medication_item_id: 'item-cerenia', adherence: 'given', deleted_at: null, occurred_at: at(7, 10, 9) }];
      }
      if (sql.includes('medication_items_cache')) return []; // readMedicationItemNames
      if (sql.includes('event_type = ?')) {
        // 7 vomit events all at the same instant → one band, TZ-robust 7-of-7 cluster.
        return Array.from({ length: 7 }, () => ({ occurred_at: '2026-07-14T05:00:00Z' }));
      }
      // readEventTimestamps (days-logged)
      return [{ occurred_at: '2026-07-14T12:00:00Z' }, { occurred_at: '2026-07-15T12:00:00Z' }];
    });
    const r = await buildRundown('pet-1', 'Pixel', new Date(2026, 6, 18, 12).getTime());
    const byKey = (k: string) => r.tiles.find((t) => t.key === k);

    expect(byKey('symptoms')?.value).toBe('7 in 30 days · 3 this week');
    expect(byKey('symptoms')?.tap).toEqual({ kind: 'symptom', symptomType: 'vomit' });
    expect(byKey('timing')?.value).toMatch(/^7 of 7 between /);
    expect(byKey('timing')?.detail).toBe('Vomit'); // the app's canonical symptomLabel
    expect(byKey('appetite')?.value).toBe('24 of 28 meals finished');
    expect(byKey('appetite')?.detail).toMatch(/meals logged on \d+ of 30 days/);
    expect(byKey('weight')?.value).toMatch(/lbs$/);
    expect(byKey('meds')?.label).toBe('Cerenia');
    expect(byKey('meds')?.value).toBe('As needed · last Jul 10');
    // The shared bound: the latest visit strictly before the rundown's day (Jul 2), never
    // today's or a future-dated row, and History's own name for the window (CUL-1127).
    expect(byKey('since_visit')?.label).toBe('Since the last vet visit');
    expect(byKey('since_visit')?.value).toBe('2 new foods · 1 new med');
    expect(byKey('since_visit')?.detail).toBe('Jul 2');
    expect(byKey('since_visit')?.tap).toEqual({ kind: 'foods' });
    expect(r.facts.lastVisitAt).toBe('2026-07-02');
    expect(r.pastMedications).toEqual([]);

    assertNoReassuranceAcrossTiles(r);
  });

  it('builds the past-meds block end-to-end (ended + dose-derived), excluding active courses', async () => {
    // Two regimens (one active, one owner-ended) + an ad-hoc dose-derived course. The whole
    // path — local rows → deriveMedicationCourses → the block — offline and deterministic.
    mockGetAllAsync.mockImplementation(async (sql: string) => {
      if (sql.includes("status = 'active'")) {
        // Current-meds block: the active course only.
        return [{ id: 'reg-amox', drug_name: 'Amoxicillin', doses_per_day: 2, last_dose: '2026-08-01T12:00:00Z' }];
      }
      if (sql.includes('target_duration_doses')) {
        // readAllRegimens — active + ended, both statuses (the amnesia B-140 undoes).
        return [
          {
            id: 'reg-amox', medication_item_id: 'item-amox', drug_name: 'Amoxicillin', dose_amount: '50 mg',
            route: 'oral', doses_per_day: 2, schedule_notes: null, started_at: '2026-07-28',
            target_duration_days: 10, target_duration_doses: null, status: 'active', ended_at: null,
          },
          {
            id: 'reg-metro', medication_item_id: 'item-metro', drug_name: 'Metronidazole', dose_amount: '250 mg',
            route: 'oral', doses_per_day: 2, schedule_notes: null, started_at: '2026-03-03',
            target_duration_days: 14, target_duration_doses: null, status: 'completed', ended_at: '2026-03-16',
          },
        ];
      }
      if (sql.includes('ma.medication_id AS medication_id')) {
        // readAllDoses: 2 linked to the active regimen, 2 to the ended one, 3 ad-hoc (orphan).
        return [
          { medication_id: 'reg-amox', medication_item_id: 'item-amox', adherence: 'given', deleted_at: null, occurred_at: '2026-07-30T12:00:00Z' },
          { medication_id: 'reg-amox', medication_item_id: 'item-amox', adherence: 'given', deleted_at: null, occurred_at: '2026-08-01T12:00:00Z' },
          { medication_id: 'reg-metro', medication_item_id: 'item-metro', adherence: 'given', deleted_at: null, occurred_at: '2026-03-05T12:00:00Z' },
          { medication_id: 'reg-metro', medication_item_id: 'item-metro', adherence: 'given', deleted_at: null, occurred_at: '2026-03-15T12:00:00Z' },
          { medication_id: null, medication_item_id: 'item-zyrtec', adherence: 'given', deleted_at: null, occurred_at: '2026-06-02T12:00:00Z' },
          { medication_id: null, medication_item_id: 'item-zyrtec', adherence: 'given', deleted_at: null, occurred_at: '2026-06-05T12:00:00Z' },
          { medication_id: null, medication_item_id: 'item-zyrtec', adherence: 'given', deleted_at: null, occurred_at: '2026-06-09T12:00:00Z' },
        ];
      }
      if (sql.includes('medication_items_cache')) {
        return [{ id: 'item-zyrtec', generic_name: 'cetirizine', brand_name: 'Zyrtec' }];
      }
      if (sql.includes('event_type = ?')) return [];
      return [];
    });

    const r = await buildRundown('pet-1', 'Pixel', Date.parse('2026-08-04T12:00:00Z'));

    // The active course drives the current-meds tile and is NOT duplicated into the past block.
    expect(r.tiles.find((t) => t.key === 'meds')?.label).toBe('Amoxicillin');
    const past = r.pastMedications;
    expect(past.map((t) => t.label)).not.toContain('Amoxicillin');

    // The ended regimen renders with its window + length + count, and "Ended" (H1: owner action).
    const metro = past.find((t) => t.label === 'Metronidazole');
    expect(metro).toBeDefined();
    expect(metro?.value).toContain('14 days'); // DATE-derived span — TZ-stable
    expect(metro?.value).toContain('2 doses');
    expect(metro?.detail).toMatch(/^Ended /);
    expect(metro?.tap).toEqual({ kind: 'medication', medicationItemId: 'item-metro' });

    // The ad-hoc course renders brand-first, "No end recorded" (H1: silence never an ending).
    const zyrtec = past.find((t) => t.label === 'Zyrtec');
    expect(zyrtec).toBeDefined();
    expect(zyrtec?.value).toContain('3 doses');
    expect(zyrtec?.detail).toBe('No end recorded');
    // The key History's course filter reads is the derivation's own (`deriveMedicationCourses`,
    // which History's `courseKeysOf` also runs), so the door lands on this course's doses.
    expect(zyrtec?.tap).toEqual({ kind: 'history', door: { scope: 'course', courseKey: 'item:item-zyrtec' } });

    assertNoReassuranceAcrossTiles(r);
  });

  // CUL-1350. Every medication tile's door must resolve on the screen it opens: the Pet tab
  // resolves a med key against its active regimens (`resolveMedAnchorRegimenId`), and
  // `/medication/[id]` reads `medication_items` by id. Driven through the real builder.
  it('every medication tile opens a screen that resolves its id (CUL-1350)', async () => {
    const regimenRows = [
      {
        id: 'reg-amox', medication_item_id: 'item-amox', drug_name: 'Amoxicillin', dose_amount: null,
        route: null, doses_per_day: 2, schedule_notes: null, started_at: '2026-07-28',
        target_duration_days: 10, target_duration_doses: null, status: 'active', ended_at: null,
      },
      {
        id: 'reg-gaba', medication_item_id: null, drug_name: 'Gabapentin', dose_amount: null,
        route: null, doses_per_day: null, schedule_notes: null, started_at: '2026-06-01',
        target_duration_days: null, target_duration_doses: null, status: 'active', ended_at: null,
      },
      {
        id: 'reg-metro', medication_item_id: 'item-metro', drug_name: 'Metronidazole', dose_amount: null,
        route: null, doses_per_day: 2, schedule_notes: null, started_at: '2026-03-03',
        target_duration_days: 14, target_duration_doses: null, status: 'completed', ended_at: '2026-03-16',
      },
      {
        id: 'reg-pred', medication_item_id: null, drug_name: 'Prednisolone', dose_amount: null,
        route: null, doses_per_day: 1, schedule_notes: null, started_at: '2026-05-01',
        target_duration_days: 7, target_duration_doses: null, status: 'completed', ended_at: '2026-05-07',
      },
    ];
    const active = regimenRows.filter((r) => r.status === 'active');
    const libraryItemIds = new Set(['item-amox', 'item-metro']);
    mockGetAllAsync.mockImplementation(async (sql: string) => {
      if (sql.includes("status = 'active'")) {
        return [...active]
          .sort((a, b) => b.started_at.localeCompare(a.started_at))
          .map((r) => ({ id: r.id, medication_item_id: r.medication_item_id, drug_name: r.drug_name, doses_per_day: r.doses_per_day }));
      }
      if (sql.includes('target_duration_doses')) return regimenRows;
      if (sql.includes('ma.medication_id AS medication_id')) {
        return [
          // Amoxicillin's only dose was logged with no course link, inside its window: the shared
          // rule attributes it by drug, so the tile must not read "no dose logged yet".
          { medication_id: null, medication_item_id: 'item-amox', adherence: 'given', deleted_at: null, occurred_at: new Date(2026, 7, 1, 12).toISOString() },
          { medication_id: 'reg-metro', medication_item_id: 'item-metro', adherence: 'given', deleted_at: null, occurred_at: '2026-03-05T12:00:00Z' },
          { medication_id: 'reg-pred', medication_item_id: null, adherence: 'given', deleted_at: null, occurred_at: '2026-05-03T12:00:00Z' },
        ];
      }
      return [];
    });

    const r = await buildRundown('pet-1', 'Pixel', Date.parse('2026-08-04T12:00:00Z'));
    const medTiles = [...r.tiles.filter((t) => t.key === 'meds'), ...r.pastMedications];
    expect(medTiles.map((t) => t.label)).toEqual(['Amoxicillin', 'Gabapentin', 'Prednisolone', 'Metronidazole']);

    const regimenIds = new Set(regimenRows.map((r) => r.id));
    for (const tile of medTiles) {
      const tap = tile.tap;
      if (tap?.kind === 'meds') {
        // An active course lands on ITS row of the Pet tab's medications card.
        const regimen = active.find((a) => a.drug_name === tile.label);
        expect(resolveMedAnchorRegimenId(active, tap.medKey)).toBe(regimen?.id);
      } else if (tap?.kind === 'medication') {
        expect(libraryItemIds.has(tap.medicationItemId)).toBe(true);
        expect(regimenIds.has(tap.medicationItemId)).toBe(false);
      } else {
        // History's course door, keyed by the same derivation History runs.
        expect(tap).toEqual({ kind: 'history', door: { scope: 'course', courseKey: 'reg-pred' } });
        expect(r.facts.courses.some((c) => c.key === 'reg-pred')).toBe(true);
      }
    }
    expect(medTiles.find((t) => t.label === 'Metronidazole')?.tap).toEqual({ kind: 'medication', medicationItemId: 'item-metro' });
    expect(medTiles.find((t) => t.label === 'Amoxicillin')?.value).toBe('Twice a day · last Aug 1');
    expect(medTiles.find((t) => t.label === 'Gabapentin')?.value).toMatch(/no dose logged yet$/);
  });

  it('a visit saved TODAY anchors nothing until tomorrow (H-11): no window, never "since today"', async () => {
    mockGetAllAsync.mockImplementation(async (sql: string) =>
      sql.includes('FROM vet_visits') ? [{ visited_at: '2026-07-18' }] : [],
    );
    const r = await buildRundown('pet-1', 'Pixel', new Date(2026, 6, 18, 12).getTime());
    const tile = r.tiles.find((t) => t.key === 'since_visit');
    expect(tile?.value).toBe('No prior visit logged');
    expect(tile?.detail).toBeUndefined();
    expect(r.facts.lastVisitAt).toBeNull();
  });

  it('a visit from another year carries its year on the tile (CUL-1126\'s counterexample)', async () => {
    mockGetAllAsync.mockImplementation(async (sql: string) =>
      sql.includes('FROM vet_visits') ? [{ visited_at: '2025-07-02' }] : [],
    );
    const r = await buildRundown('pet-1', 'Pixel', new Date(2026, 8, 25, 12).getTime());
    expect(r.tiles.find((t) => t.key === 'since_visit')?.detail).toBe('Jul 2, 2025');
  });

  it('a failed visit read fails the rundown, never a quiet "No prior visit logged"', async () => {
    // Null from the bound is a FACT (no visit before today); a failed read is not that fact.
    const logged = jest.spyOn(console, 'error').mockImplementation(() => {});
    mockGetAllAsync.mockImplementation(async (sql: string) => {
      if (sql.includes('FROM vet_visits')) throw new Error('disk I/O error');
      return [];
    });
    await expect(buildRundown('pet-1', 'Pixel', new Date(2026, 6, 18, 12).getTime())).rejects.toThrow('disk I/O error');
    expect(logged).toHaveBeenCalled();
    logged.mockRestore();
  });
});

// ── Since the visit, by local DAY (CUL-1127 item 1; C-40) ───────────────────────
// The old bound was a TEXT comparison of the visit's 'YYYY-MM-DD' against ISO instants,
// i.e. UTC midnight. Every instant below is built from LOCAL components, so under the
// non-UTC CI job (UTC−10 … UTC+14) each assertion is the case the text bound got wrong
// in one direction or the other.
describe('countSinceVisitChanges', () => {
  const since = localDayIndexOf('2026-07-02') as number;
  const at = (d: number, h: number, min = 0) => new Date(2026, 6, d, h, min).toISOString();

  it('a food first fed the EVENING BEFORE the visit is not new (behind UTC, the text bound said it was)', () => {
    const r = countSinceVisitChanges([{ food_item_id: 'f', occurred_at: at(1, 20) }], [], since);
    expect(r.newFoods).toBe(0);
  });

  it('a food first fed the MORNING OF the visit is new (ahead of UTC, the text bound missed it)', () => {
    const r = countSinceVisitChanges([{ food_item_id: 'f', occurred_at: at(2, 8) }], [], since);
    expect(r.newFoods).toBe(1);
  });

  it('the boundary minute: local midnight is in, one minute before is out', () => {
    expect(countSinceVisitChanges([{ food_item_id: 'f', occurred_at: at(2, 0, 0) }], [], since).newFoods).toBe(1);
    expect(countSinceVisitChanges([{ food_item_id: 'f', occurred_at: at(1, 23, 59) }], [], since).newFoods).toBe(0);
  });

  it('"new" is the FIRST-EVER feed: a food fed before the visit and again after is not new', () => {
    const r = countSinceVisitChanges(
      [
        { food_item_id: 'f', occurred_at: at(5, 12) },
        { food_item_id: 'f', occurred_at: at(1, 12) },
      ],
      [],
      since,
    );
    expect(r.newFoods).toBe(0);
  });

  it('reads both spellings of one instant alike (`…Z` local, `…+00:00` hydrated)', () => {
    const z = at(2, 8);
    const plus = z.replace(/\.\d{3}Z$/, '+00:00');
    const r = countSinceVisitChanges(
      [
        { food_item_id: 'a', occurred_at: z },
        { food_item_id: 'b', occurred_at: plus },
      ],
      [],
      since,
    );
    expect(r.newFoods).toBe(2);
  });

  it('an unparseable time is skipped for that food, never guessed into the window', () => {
    const r = countSinceVisitChanges(
      [
        { food_item_id: 'f', occurred_at: 'garbage' },
        { food_item_id: 'f', occurred_at: at(1, 12) },
      ],
      [],
      since,
    );
    expect(r.newFoods).toBe(0);
  });

  it('a regimen started ON the visit day is new (the window includes its day); before it is not', () => {
    const r = countSinceVisitChanges(
      [],
      [{ started_at: '2026-07-02' }, { started_at: '2026-07-01' }, { started_at: null }],
      since,
    );
    expect(r.newMeds).toBe(1);
  });
});
