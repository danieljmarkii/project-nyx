// Pure logic of the per-pet widget snapshot (lib/widgetSnapshot.ts, Widget V2):
// the today-state classification the widget tiles render, the local-day windowing,
// the resolution-lib integration (learned slots, trial day), and the v2 block
// assembly (today's events by class, the up-next window, the 7-day pips, the trial
// strip). The file I/O half (publishWidgetSnapshots) is thin App Group glue
// verified on-device; the shape the widget consumes is pinned here. The resolution
// logic itself is exercised exhaustively in widgetResolution.test.ts and the v2
// builders in widgetSnapshotV2.test.ts — this suite pins the WIRING.

jest.mock('expo-file-system', () => ({
  Directory: class {},
  // `writeSync` so the publish path below can complete a pet: the snapshot is only
  // returned once its file has been written.
  File: class {
    writeSync(): void {}
  },
  Paths: { appleSharedContainers: {} },
}));
jest.mock('expo-sqlite', () => ({ openDatabaseSync: jest.fn() }));
jest.mock('./db', () => ({ getDb: jest.fn() }));
jest.mock('./feedingArrangements', () => ({
  getActiveArrangementsForPet: jest.fn().mockResolvedValue([]),
}));
jest.mock('./appGroup', () => ({
  APP_GROUP_ID: 'group.test',
  getCaptureInboxDirectory: jest.fn(() => null),
  getSnapshotDirectory: jest.fn(() => null),
  clearWidgetData: jest.fn(),
}));

import {
  buildWidgetSnapshot,
  localDayBounds,
  publishWidgetSnapshots,
  WIDGET_SNAPSHOT_SCHEMA_VERSION,
  type SnapshotMealRow,
  type SnapshotPet,
  widgetTrialCoverage,
} from './widgetSnapshot';
import { getDb } from './db';
import * as dietTrialFacts from './dietTrialFacts';
import type { TrialFacts } from './dietTrial';
import { withholdingReasons, type TrialCardInput, type TrialCardWithholding } from './dietTrialCard';
import { buildPetPanel } from './widgetProps';
import { getSnapshotDirectory } from './appGroup';
import { BASE_SCHEMA_SQL, applyColumnUpgrades } from './localSchema';
import { MEDICATION_SCHEMA_SQL } from './medications';
import { DIET_TRIAL_SCHEMA_SQL } from './dietTrialMirror';
import { toLocalDayKey } from './utils';

const PET: SnapshotPet = { id: 'pet-1', name: 'Pixel', species: 'cat' };

function mealRow(occurred_at: string, food_type: string | null, extras: Partial<SnapshotMealRow> = {}): SnapshotMealRow {
  return {
    occurred_at,
    food_type,
    food_item_id: extras.food_item_id ?? null,
    brand: extras.brand ?? null,
    product_name: extras.product_name ?? null,
  };
}

// `generatedAt` is built from device-LOCAL components (the sibling suites'
// convention): buildWidgetSnapshot reads it in the DEVICE zone (the trial day
// counter, the v2 local-day filter) and takes no zone argument by design (the
// publisher runs on the device, whose own zone IS the owner's midnight, B-421).
// `dayBounds` stays an explicit UTC window here on purpose for the meal-split
// tests — it is a caller-computed INPUT and those tests never read the clock and
// the window together. The v2-wiring tests below use a local-consistent fixture.
const NOW_LOCAL = new Date(2026, 6, 24, 20, 0);

const base = {
  generatedAt: NOW_LOCAL.toISOString(),
  dayKey: '2026-07-24',
  freeFed: false,
  bowlConfirmedAt: null as string | null,
  meals: [] as SnapshotMealRow[],
  dayBounds: {
    startMs: Date.parse('2026-07-24T00:00:00.000Z'),
    endMs: Date.parse('2026-07-25T00:00:00.000Z'),
  },
  trial: null,
};

describe('buildWidgetSnapshot — the today split (meals/treats)', () => {
  it('splits meals from treats by food_type and tracks the latest of each', () => {
    const snap = buildWidgetSnapshot(PET, {
      ...base,
      meals: [
        mealRow('2026-07-24T08:00:00.000Z', 'meal'),
        mealRow('2026-07-24T12:30:00.000Z', 'meal'),
        mealRow('2026-07-24T15:00:00.000Z', 'treat'),
      ],
    });
    expect(snap.today).toEqual({
      mealCount: 2,
      treatCount: 1,
      lastMealAt: '2026-07-24T12:30:00.000Z',
      lastTreatAt: '2026-07-24T15:00:00.000Z',
    });
  });

  it('applies the authoritative ms window, not the lexical SQL prefilter (B-055 class)', () => {
    const snap = buildWidgetSnapshot(PET, {
      ...base,
      meals: [
        mealRow('2026-07-24T00:00:00+00:00', 'meal'),
        mealRow('2026-07-23T23:59:30.000Z', 'meal'),
        mealRow('2026-07-25T00:00:00.000Z', 'meal'),
      ],
    });
    expect(snap.today.mealCount).toBe(1);
    expect(snap.today.lastMealAt).toBe('2026-07-24T00:00:00+00:00');
  });

  it('counts an unknown-food row (food_type null) as a meal — matching History', () => {
    const snap = buildWidgetSnapshot(PET, { ...base, meals: [mealRow('2026-07-24T08:00:00.000Z', null)] });
    expect(snap.today.mealCount).toBe(1);
    expect(snap.today.treatCount).toBe(0);
  });

  it('renders an unlogged day as honest zeros/nulls — a gap, never an assumed state', () => {
    const snap = buildWidgetSnapshot(PET, base);
    expect(snap.today).toEqual({ mealCount: 0, treatCount: 0, lastMealAt: null, lastTreatAt: null });
  });

  it('carries identity, the day key, and the bowl fact; sparse history yields NO learned slots', () => {
    const snap = buildWidgetSnapshot(PET, { ...base, freeFed: true });
    expect(snap.schemaVersion).toBe(WIDGET_SNAPSHOT_SCHEMA_VERSION);
    expect(snap.petId).toBe('pet-1');
    expect(snap.dayKey).toBe('2026-07-24');
    expect(snap.freeFed).toBe(true);
    expect(snap.slots).toEqual([]);
    expect(snap.trialDay).toBeNull();
  });

  it('learns slots + the trial day counter from history (resolution wiring)', () => {
    const meals: SnapshotMealRow[] = [];
    for (let d = 18; d <= 23; d++) {
      meals.push(mealRow(`2026-07-${d}T07:00:00.000Z`, 'meal', { food_item_id: 'food-1', brand: "Hill's", product_name: 'z/d' }));
    }
    const snap = buildWidgetSnapshot(PET, {
      ...base,
      meals,
      trial: { startedAt: '2026-07-13', targetDurationDays: 28, foodItemId: 'food-1', foodLabel: "Hill's z/d" },
    });
    expect(snap.slots).toHaveLength(1);
    expect(snap.slots[0].loggedAt).toBeNull(); // today's gap is honest
    expect(snap.trialDay).toBe(12); // 2026-07-13 → day 12 on 07-24 (B-084 math)
    expect(snap.trialTargetDays).toBe(28);
  });
});

// ── B-422 — the staleness gate reaches the header counter AND the v2 trial strip ──
//
// Nothing auto-completes a trial and §4.3's milestone needs an owner tap, so a
// trial nobody closed stays `status = 'active'` indefinitely — stale-active is the
// steady state. The gate drops it from BOTH the "Day N of M" header counter and the
// ground-band trial strip, so neither can render a trial that is months over.
describe('a trial past its effective end (B-422)', () => {
  const staleTrial = {
    // Day 1 of 28 on 2026-01-01 → target ends 2026-01-28, grace ends 2026-02-25.
    startedAt: '2026-01-01',
    targetDurationDays: 28,
    foodItemId: 'food-1',
    foodLabel: "Hill's z/d",
  };
  const coverage = { daysLogged: 10, daysElapsed: 28 };

  it('retires the day counter AND the trial strip on a stale trial', () => {
    const snap = buildWidgetSnapshot(PET, {
      ...base,
      trial: staleTrial,
      trialCoverage: coverage,
      trialCoveredDayIndices: [],
    });
    expect(snap.trialDay).toBeNull();
    expect(snap.trialTargetDays).toBeNull();
    expect(snap.trial).toBeNull(); // the strip goes too — never "Day 412 of 56"
  });

  it('keeps a trial merely in overrun, inside its grace — counter and strip both render', () => {
    // Day 1 on 2026-07-01, 14-day target → target ends 07-14, grace runs to 08-11;
    // today is 07-24.
    const snap = buildWidgetSnapshot(PET, {
      ...base,
      trial: { ...staleTrial, startedAt: '2026-07-01', targetDurationDays: 14 },
      trialCoverage: { daysLogged: 20, daysElapsed: 24 },
      trialCoveredDayIndices: [],
    });
    expect(snap.trialDay).toBe(24);
    expect(snap.trial).toMatchObject({ daysLogged: 20, daysElapsed: 24 });
  });
});

// ── v2 block assembly (spec §3) ───────────────────────────────────────────────
//
// A local-consistent fixture: dayBounds from localDayBounds(NOW_LOCAL) and every
// event timestamp built from local components, so the meal-split window and the v2
// local-day filter agree in EVERY runner zone (the "App (jest, non-UTC timezones)"
// CI job runs UTC+14 / UTC+12:45 / UTC−10).
describe('the v2 block', () => {
  const at = (h: number, m = 0) => new Date(2026, 6, 24, h, m).toISOString();
  const b = localDayBounds(NOW_LOCAL);
  const v2base = { ...base, dayBounds: { startMs: b.startMs, endMs: b.endMs } };

  it('folds today’s meals + treats + meds + symptoms into todayByClass', () => {
    const snap = buildWidgetSnapshot(PET, {
      ...v2base,
      meals: [
        mealRow(at(7, 42), 'meal', { food_item_id: 'f1', brand: "Hill's", product_name: 'z/d' }),
        mealRow(at(15, 5), 'treat', { food_item_id: 't1', brand: 'Dental', product_name: 'chew' }),
      ],
      medDoses: [{ name: 'Amoxicillin', occurredAt: at(8) }],
      medExpectedToday: 2,
      symptomEvents: [{ label: 'Vomiting', occurredAt: at(16, 40) }],
    });
    expect(snap.todayByClass?.meals).toMatchObject({ count: 1, names: ["Hill's z/d"] });
    expect(snap.todayByClass?.treats).toMatchObject({ count: 1, names: ['Dental chew'] });
    expect(snap.todayByClass?.meds).toMatchObject({ count: 1, names: ['Amoxicillin'], expectedToday: 2 });
    expect(snap.todayByClass?.symptoms).toMatchObject({ count: 1, leadingType: 'Vomiting' });
  });

  it('carries medExpectedToday = null through when the cadence is not known', () => {
    const snap = buildWidgetSnapshot(PET, {
      ...v2base,
      medDoses: [{ name: 'Gabapentin', occurredAt: at(8) }],
      medExpectedToday: null,
    });
    expect(snap.todayByClass?.meds.expectedToday).toBeNull();
  });

  it('builds the up-next tile from a learned unlogged window', () => {
    // A ~6p routine on 6 prior local days, with nothing logged today — the next
    // unlogged window. LOCAL-component instants (B-514): a UTC '18:00Z' would land
    // on a different local day at UTC±extremes and shift one meal into "today",
    // logging the slot and emptying the tile.
    const now = new Date(2026, 6, 24, 16, 0); // 4pm local — the 6pm window is ahead
    const bounds = localDayBounds(now);
    const meals: SnapshotMealRow[] = [];
    for (let d = 18; d <= 23; d++) {
      meals.push(mealRow(new Date(2026, 6, d, 18, 0).toISOString(), 'meal', { food_item_id: 'f1', brand: "Hill's", product_name: 'z/d' }));
    }
    const snap = buildWidgetSnapshot(PET, {
      ...v2base,
      generatedAt: now.toISOString(),
      dayBounds: { startMs: bounds.startMs, endMs: bounds.endMs },
      meals,
    });
    expect(snap.upNext).not.toBeNull();
    expect(snap.upNext?.label).toBe('Dinner');
  });

  it('builds the 7-day pips from the coverage row', () => {
    const snap = buildWidgetSnapshot(PET, {
      ...v2base,
      sevenDayEvents: [
        { occurredAt: at(8), isSymptom: false },
        { occurredAt: at(16), isSymptom: true },
      ],
    });
    expect(snap.sevenDays).toHaveLength(7);
    expect(snap.sevenDays?.[6]).toMatchObject({ dayKey: '2026-07-24', logged: true, symptomLogged: true });
  });

  it('paints the trial strip from the shared coverage numbers + covered-day indices', () => {
    const trial = { startedAt: '2026-07-13', targetDurationDays: 28, foodItemId: 'f1', foodLabel: "Hill's z/d" };
    const { localDayIndexOf } = require('./utils');
    const start = localDayIndexOf('2026-07-13');
    const snap = buildWidgetSnapshot(PET, {
      ...v2base,
      trial,
      trialCoverage: { daysLogged: 2, daysElapsed: 12 },
      trialCoveredDayIndices: [start, start + 3],
    });
    expect(snap.trial).toMatchObject({ day: 12, target: 28, daysLogged: 2, daysElapsed: 12 });
    expect(snap.trial?.stripDays).toHaveLength(12);
    expect(snap.trial?.stripDays[0].logged).toBe(true);
    expect(snap.trial?.stripDays[3].logged).toBe(true);
    expect(snap.trial?.stripDays[1].logged).toBe(false);
  });

  it('has no field that could carry Signal/AI copy or monetization state (D9 by construction)', () => {
    const snap = buildWidgetSnapshot(PET, base);
    expect(Object.keys(snap).sort()).toEqual(
      [
        'bowlConfirmedAt', 'dayKey', 'freeFed', 'generatedAt', 'petId', 'petName',
        'schemaVersion', 'sevenDays', 'slots', 'species', 'today', 'todayByClass',
        'trial', 'trialDay', 'trialTargetDays', 'upNext',
        // CUL-1475, PM-ruled: the one look-derived field, a boolean (pinned below).
        'lookOnlyToday',
      ].sort(),
    );
  });

  it('carries a look as ONE boolean and nothing else — no word, note or count (CUL-1475)', () => {
    // The PM's amendment to the daily-look spec §5.5 row: existence only, for the
    // absence line. A look-derived field that grew a payload would fail here.
    const snap = buildWidgetSnapshot(PET, {
      ...base,
      dayRows: [{ occurredAt: base.generatedAt, isLook: true }],
    });
    expect(snap.lookOnlyToday).toBe(true); // non-vacuity: the bit is set
    expect(typeof snap.lookOnlyToday).toBe('boolean');
    // The key list above is what keeps any other look-bearing field out.
  });
});

describe('localDayBounds', () => {
  it('brackets the given time inside a 24h device-local window', () => {
    const now = new Date(2026, 6, 24, 21, 30);
    const { startIso, endIso } = localDayBounds(now);
    const start = new Date(startIso).getTime();
    const end = new Date(endIso).getTime();
    expect(start).toBeLessThanOrEqual(now.getTime());
    expect(end).toBeGreaterThan(now.getTime());
    expect(end - start).toBe(24 * 60 * 60 * 1000);
  });

  it('starts at the LOCAL midnight, not the UTC rollover', () => {
    const now = new Date(2026, 6, 24, 0, 5);
    const { startIso } = localDayBounds(now);
    expect(new Date(startIso).getTime()).toBe(new Date(2026, 6, 24, 0, 0).getTime());
  });
});

// ── The 7-day pips over the REAL coverage read (a look is not coverage) ──────
//
// The coverage read is private to the publisher, so this drives
// `publishWidgetSnapshots` itself: the production SQL over the production DDL on
// node:sqlite (the lib/historyQueries.test.ts shape), down to the pips the widget
// draws. A look is the owner's answer to a question, never another surface's
// coverage (daily-look spec §2 item 5), so a day holding only a look stays unlit.

const { DatabaseSync } = require('node:sqlite');

describe('publishWidgetSnapshots — the 7-day pips over the real coverage read', () => {
  let raw: InstanceType<typeof DatabaseSync>;

  /** Local noon `daysAgo` days before now: the publisher reads the real clock (C-29). */
  const localNoon = (daysAgo: number): Date => {
    const d = new Date();
    d.setHours(12, 0, 0, 0);
    d.setDate(d.getDate() - daysAgo);
    return d;
  };

  function insertEvent(id: string, type: string, at: Date) {
    const iso = at.toISOString();
    raw
      .prepare(
        `INSERT INTO events (id, pet_id, event_type, occurred_at, occurred_at_confidence, notes,
                             source, created_at, updated_at, deleted_at, synced)
         VALUES (?, ?, ?, ?, 'witnessed', NULL, 'manual', ?, ?, NULL, 1)`,
      )
      .run(id, PET.id, type, iso, iso, iso);
  }

  beforeEach(async () => {
    raw = new DatabaseSync(':memory:');
    raw.exec(BASE_SCHEMA_SQL);
    raw.exec(MEDICATION_SCHEMA_SQL);
    raw.exec(DIET_TRIAL_SCHEMA_SQL);
    await applyColumnUpgrades(async (sql: string) => {
      try {
        raw.exec(sql);
      } catch {
        /* a column one of the constants above already declares */
      }
    });
    (getDb as jest.Mock).mockReturnValue({
      getAllAsync: async (sql: string, params: unknown[] = []) => raw.prepare(sql).all(...(params as never[])),
      getFirstAsync: async (sql: string, params: unknown[] = []) =>
        raw.prepare(sql).get(...(params as never[])) ?? null,
    });
    (getSnapshotDirectory as jest.Mock).mockReturnValue({ list: () => [] });
  });

  afterEach(() => {
    (getSnapshotDirectory as jest.Mock).mockReturnValue(null);
    raw.close();
  });

  it('leaves a look-only day unlit, and still lights a day with a meal', async () => {
    insertEvent('look-1', 'check_in', localNoon(2));
    insertEvent('meal-1', 'meal', localNoon(1));

    const { snapshots } = await publishWidgetSnapshots([PET]);

    expect(snapshots).toHaveLength(1);
    const pip = (daysAgo: number) =>
      snapshots[0].sevenDays?.find((d) => d.dayKey === toLocalDayKey(localNoon(daysAgo)));
    // Non-vacuity: the read reaches the pips, so a day with a meal lights.
    expect(pip(1)).toMatchObject({ logged: true, symptomLogged: false });
    expect(pip(2)).toMatchObject({ logged: false, symptomLogged: false });
  });

  it('lights a day holding a weight, a dose or a normal stool, a look beside it or not', async () => {
    insertEvent('weight-1', 'weight_check', localNoon(3));
    insertEvent('dose-1', 'medication', localNoon(4));
    insertEvent('stool-1', 'stool_normal', localNoon(5));
    insertEvent('look-2', 'check_in', localNoon(5));

    const { snapshots } = await publishWidgetSnapshots([PET]);

    const pip = (daysAgo: number) =>
      snapshots[0].sevenDays?.find((d) => d.dayKey === toLocalDayKey(localNoon(daysAgo)));
    // Only the look is skipped: a pip is any logging, not only meals and symptoms.
    for (const daysAgo of [3, 4, 5]) {
      expect([daysAgo, pip(daysAgo)]).toMatchObject([daysAgo, { logged: true, symptomLogged: false }]);
    }
  });

  // CUL-1475 — the same real read, to the one look-derived bit the snapshot carries.
  // `lookOnlyToday` must hold only when EVERY row today is a look: the line it buys
  // ("nothing else logged yet") is a claim about the whole day.
  it('marks a day whose only rows are looks, and only that day', async () => {
    insertEvent('look-today', 'check_in', localNoon(0));
    insertEvent('meal-yday', 'meal', localNoon(1));

    const { snapshots } = await publishWidgetSnapshots([PET]);

    expect(snapshots[0].lookOnlyToday).toBe(true);
  });

  it('does not mark a look beside a weight, which the four tiles never show', async () => {
    // The case the "every row" rule exists for: the empty-day branch fires (no meal,
    // dose, treat or symptom), and "nothing else logged yet" would be false. The plain
    // line it falls back to is false beside the weight too; that is CUL-1563.
    insertEvent('look-today', 'check_in', localNoon(0));
    insertEvent('weight-today', 'weight_check', localNoon(0));

    const { snapshots } = await publishWidgetSnapshots([PET]);

    expect(snapshots[0].lookOnlyToday).toBe(false);
  });

  it('does not mark a day with no rows, nor carry yesterday\'s look', async () => {
    insertEvent('look-yday', 'check_in', localNoon(1));

    const { snapshots } = await publishWidgetSnapshots([PET]);

    expect(snapshots[0].lookOnlyToday).toBe(false);
  });

  it('ignores a look that was taken back (soft-deleted)', async () => {
    insertEvent('look-undone', 'check_in', localNoon(0));
    raw.prepare(`UPDATE events SET deleted_at = ? WHERE id = 'look-undone'`).run(new Date().toISOString());

    const { snapshots } = await publishWidgetSnapshots([PET]);

    expect(snapshots[0].lookOnlyToday).toBe(false);
  });

  // CUL-2697 — the Meals tile's refusal comes from the real meal query, which must
  // select `intake_rating`, and a rating added after the meal changes the next publish.
  /** Today at a local clock time: the publisher reads the real clock (C-29). */
  const todayAt = (h: number, m = 0): Date => {
    const d = new Date();
    d.setHours(h, m, 0, 0);
    return d;
  };
  function insertMeal(id: string, at: Date, rating: string | null) {
    insertEvent(id, 'meal', at);
    raw
      .prepare(`INSERT INTO meals (id, event_id, pet_id, food_item_id, intake_rating) VALUES (?, ?, ?, NULL, ?)`)
      .run(`m-${id}`, id, PET.id, rating);
  }

  it('reads each meal\'s intake rating: a mixed day with the latest bowl refused', async () => {
    insertMeal('ate', todayAt(7, 0), 'all');
    insertMeal('ref-noon', todayAt(12, 10), 'refused');
    insertMeal('ref-eve', todayAt(18, 5), 'refused');

    const { snapshots } = await publishWidgetSnapshots([PET]);

    expect(snapshots[0].todayByClass?.meals).toMatchObject({ count: 3, refusedCount: 2, lastRefused: true });
  });

  it('counts only Refused: picked-at and unrated bowls are not refusals', async () => {
    insertMeal('picked', todayAt(7, 0), 'picked');
    insertMeal('unrated', todayAt(12, 0), null);
    insertMeal('ref', todayAt(9, 0), 'refused');

    const { snapshots } = await publishWidgetSnapshots([PET]);

    expect(snapshots[0].todayByClass?.meals).toMatchObject({ count: 3, refusedCount: 1, lastRefused: false });
  });

  it('a rating added after the meal was logged reaches the next publish', async () => {
    insertMeal('late', todayAt(7, 42), null);
    const before = await publishWidgetSnapshots([PET]);
    expect(before.snapshots[0].todayByClass?.meals).toMatchObject({ count: 1, refusedCount: 0, lastRefused: false });

    raw.prepare(`UPDATE meals SET intake_rating = 'refused' WHERE event_id = 'late'`).run();
    const after = await publishWidgetSnapshots([PET]);

    expect(after.snapshots[0].todayByClass?.meals).toMatchObject({ count: 1, refusedCount: 1, lastRefused: true });
  });
});

// ── CUL-1580 — the widget withholds its ratio whenever Home does ─────────────
//
// Driven through the REAL `withholdingReasons`: the gate is one list, so the test
// proves each reason reaches the widget rather than re-deriving the list.

/** A plain running-trial card input, the shape `loadDietTrialFacts` returns. */
function cardInput(over: Partial<TrialCardInput> = {}): TrialCardInput {
  return {
    trial: { status: 'active', startedAt: START, targetDurationDays: 56, foodLabel: "Hill's z/d" },
    nowMs: NOW_LOCAL.getTime(),
    petName: 'Pixel',
    species: 'cat',
    coverage: { daysLogged: 22, daysElapsed: 22 },
    exposures: { mayStateRecordClean: true, mayImplyRecordClean: true, totalFeedings: 66, offDiet: 0 },
    ...over,
  };
}

const START = '2026-07-03';

const REFUSING = { days: 11, ratedFeedings: 22, refusedFeedings: 19, population: 'trial_diet' as const };

/**
 * One trigger per withholding reason. A `Record` over the union, so a reason added to
 * `TrialCardWithholding` fails typecheck here until it gets its own case.
 */
const TRIGGER: Record<TrialCardWithholding, Partial<TrialCardInput>> = {
  intake_decline: { intakeDeclineHeadline: 'Pixel has left most of her food for 3 days.' },
  trial_diet_refusal: { trialDietRefusal: REFUSING },
  range_refusal: { rangeRefusal: REFUSING },
  free_fed: { freeFed: { loggedFeedings: 4 } },
  bowl_throughout: { freeFedOverlap: true, freeFedThroughout: { startDayIndex: 0, endDayIndex: 21 } },
  bowl_part: { freeFedOverlap: true },
  allowed_set_unavailable: { allowedSetUnavailable: true },
  antigen_arm_dark: { antigenArmDark: true },
  untracked_head: { untrackedDaysBeforeFirstLog: 12 },
  below_floor: { belowCoverageFloor: true },
  intake_unknown: { intakeDeclineUnknown: true },
  trial_unread: { unreadParts: ['meals'] },
};

describe('widgetTrialCoverage (CUL-1580: Home\'s withholding list)', () => {
  it('passes the coverage through on a plain record', () => {
    expect(withholdingReasons(cardInput())).toEqual([]);
    expect(widgetTrialCoverage(cardInput(), [1, 2, 3], START)).toEqual({
      coverage: { daysLogged: 22, daysElapsed: 22 },
      coveredDayIndices: [1, 2, 3],
    });
  });

  it.each(Object.entries(TRIGGER) as [TrialCardWithholding, Partial<TrialCardInput>][])(
    'states no ratio under %s',
    (reason, over) => {
      const input = cardInput(over);
      // The fixture trips exactly this reason, so the null below is that reason's.
      expect(withholdingReasons(input)).toEqual([reason]);
      expect(widgetTrialCoverage(input, [1, 2, 3], START)).toBeNull();
    },
  );

  it('states nothing with no input, no trial, no coverage or no covered days', () => {
    expect(widgetTrialCoverage(null, [1], START)).toBeNull();
    expect(widgetTrialCoverage(cardInput({ trial: null }), [1], START)).toBeNull();
    expect(widgetTrialCoverage(cardInput({ coverage: null }), [1], START)).toBeNull();
    expect(widgetTrialCoverage(cardInput(), null, START)).toBeNull();
  });

  // adversarial-reviewer: Home's ratio also needs an ACTIVE trial, outside the list.
  it('states nothing for a trial ended (e.g. stopped for refusal) inside the publish', () => {
    const ended = cardInput();
    const trial = { ...ended.trial!, status: 'completed' as const };
    expect(withholdingReasons({ ...ended, trial })).toEqual([]);
    expect(widgetTrialCoverage({ ...ended, trial }, [1, 2, 3], START)).toBeNull();
  });

  it('states nothing when the card describes a different trial than the header counts', () => {
    expect(widgetTrialCoverage(cardInput(), [1, 2, 3], '2026-06-01')).toBeNull();
  });
});

// The publisher's wiring: the card input it reads is the one the gate judges, and a
// withheld ratio leaves the header's day line standing (option A, PM 2026-11-09).
describe('publishWidgetSnapshots — the trial ratio follows Home (CUL-1580)', () => {
  let raw: InstanceType<typeof DatabaseSync>;
  const startKey = (() => {
    const d = new Date();
    d.setHours(12, 0, 0, 0);
    d.setDate(d.getDate() - 9);
    return toLocalDayKey(d);
  })();

  beforeEach(async () => {
    raw = new DatabaseSync(':memory:');
    raw.exec(BASE_SCHEMA_SQL);
    raw.exec(MEDICATION_SCHEMA_SQL);
    raw.exec(DIET_TRIAL_SCHEMA_SQL);
    await applyColumnUpgrades(async (sql: string) => {
      try {
        raw.exec(sql);
      } catch {
        /* a column one of the constants above already declares */
      }
    });
    raw
      .prepare(
        `INSERT INTO diet_trials
           (id, pet_id, food_item_id, started_at, target_duration_days, status,
            ended_at, completed_at, stopped_reason, outcome, indication, food_label, synced)
         VALUES ('t1', ?, NULL, ?, 56, 'active', NULL, NULL, NULL, NULL, NULL, 'Trial food', 1)`,
      )
      .run(PET.id, startKey);
    (getDb as jest.Mock).mockReturnValue({
      getAllAsync: async (sql: string, params: unknown[] = []) => raw.prepare(sql).all(...(params as never[])),
      getFirstAsync: async (sql: string, params: unknown[] = []) =>
        raw.prepare(sql).get(...(params as never[])) ?? null,
    });
    (getSnapshotDirectory as jest.Mock).mockReturnValue({ list: () => [] });
  });

  afterEach(() => {
    jest.restoreAllMocks();
    (getSnapshotDirectory as jest.Mock).mockReturnValue(null);
    raw.close();
  });

  /** Stubs the two READS only; the gate and the band are the real code. */
  function stubReads(over: TrialCardInput) {
    const input = { ...over, trial: { ...over.trial!, startedAt: startKey } };
    jest.spyOn(dietTrialFacts, 'loadDietTrialFacts').mockResolvedValue(input);
    jest.spyOn(dietTrialFacts, 'loadTrialPredicateFacts').mockResolvedValue({
      trial: input.trial!,
      stoppedForRefusal: false,
      facts: { coveredDayIndices: [] } as unknown as TrialFacts,
    });
  }

  it('states the ratio on a plain record', async () => {
    stubReads(cardInput({ coverage: { daysLogged: 9, daysElapsed: 10 } }));
    const { snapshots } = await publishWidgetSnapshots([PET]);
    expect(snapshots[0].trial).toMatchObject({ daysLogged: 9, daysElapsed: 10 });
    const panel = buildPetPanel(0, true, PET.name, snapshots[0]);
    expect(panel.band).toMatchObject({ type: 'trial', caption: '9 of 10 trial days logged' });
    expect(panel.trialRecord).not.toBeNull();
  });

  it('withholds caption, dots and record tile for a cat refusing the diet, and keeps the day', async () => {
    stubReads(cardInput({ coverage: { daysLogged: 10, daysElapsed: 10 }, trialDietRefusal: REFUSING }));
    const { snapshots } = await publishWidgetSnapshots([PET]);
    expect(snapshots[0].trial).toBeNull();
    const panel = buildPetPanel(0, true, PET.name, snapshots[0]);
    expect(panel.contextLine).toBe('Day 10 of 56');
    expect(panel.band?.type).not.toBe('trial');
    expect(panel.trialRecord).toBeNull();
    expect(JSON.stringify(panel)).not.toMatch(/trial days logged|every day logged/);
  });

  it('withholds when the card read fails', async () => {
    stubReads(cardInput());
    jest.spyOn(dietTrialFacts, 'loadDietTrialFacts').mockRejectedValue(new Error('read failed'));
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    const { snapshots } = await publishWidgetSnapshots([PET]);
    expect(snapshots[0].trial).toBeNull();
    expect(buildPetPanel(0, true, PET.name, snapshots[0]).contextLine).toBe('Day 10 of 56');
  });
});
