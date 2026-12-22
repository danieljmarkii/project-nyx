// CUL-1459, pinned at the WIRING: the provenance fill runs over every row the hydrate
// FETCHED, not only the rows last-write-wins chose to rewrite (code review of d8992fa,
// item 5).
//
// An upgraded phone gains a trial's window provenance and the course and trial visit
// links as NULL columns, and the re-pull after the upgrade returns each row at the SAME
// updated_at the phone already holds, which reconcileBatch rightly skips. So the fill in
// hydrateDietTrials / hydrateMedications is the only thing that writes those values, and
// what decides it is which collection its loop iterates. lib/trialProvenanceUpgrade.test.ts
// runs the fill STATEMENTS out of lib/sync.ts; it cannot see the loop, so iterating
// `toWrite` (the LWW-filtered rows) instead of `rows` brought the bug back with that file
// green. This drives the real hydrateFromCloud, with the real reconcileBatch, over the
// runtime schema in node:sqlite, against a server whose rows match the phone's at the
// same instant: every value below can only have come from the fill.

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { DatabaseSync } = require('node:sqlite');

type Row = Record<string, unknown>;

// `mock`-prefixed so the factories below may read them; they are read at call time.
const mockLocal = {
  db: null as InstanceType<typeof DatabaseSync> | null,
  /** Every local write, in order. */
  writes: [] as string[],
  /** Runs just before a local write whose SQL matches: a write landing INSIDE the hydrate. */
  interleave: null as { before: RegExp; run: () => void } | null,
};
const mockServerRows: Record<string, Row[]> = {};

/** A PostgREST query builder: every filter returns the builder, and awaiting it answers
 *  with the table's rows (the hydrate pulls fit in one page). */
function mockQuery(table: string): unknown {
  const rows = mockServerRows[table] ?? [];
  const q: Record<string, unknown> = {};
  for (const m of ['select', 'order', 'range', 'gte', 'eq', 'is', 'in', 'not', 'or', 'lte', 'limit']) q[m] = () => q;
  q.then = (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) =>
    Promise.resolve({ data: rows, error: null, count: rows.length }).then(res, rej);
  return q;
}

function mockAdapter() {
  const db = () => {
    if (!mockLocal.db) throw new Error('no local database');
    return mockLocal.db;
  };
  return {
    runAsync: async (sql: string, params: unknown[] = []) => {
      mockLocal.writes.push(sql);
      const gap = mockLocal.interleave;
      if (gap && gap.before.test(sql)) {
        mockLocal.interleave = null; // once
        gap.run();
      }
      const r = db().prepare(sql).run(...(params as never[]));
      return { changes: Number(r.changes), lastInsertRowId: Number(r.lastInsertRowid) };
    },
    getAllAsync: async (sql: string, params: unknown[] = []) => {
      const rows = db().prepare(sql).all(...(params as never[]));
      // A read can open a gap too: the write lands just AFTER the rows were read.
      const gap = mockLocal.interleave;
      if (gap && gap.before.test(sql)) {
        mockLocal.interleave = null;
        gap.run();
      }
      return rows;
    },
    getFirstAsync: async (sql: string, params: unknown[] = []) =>
      db().prepare(sql).get(...(params as never[])) ?? null,
    execAsync: async (sql: string) => {
      db().exec(sql);
    },
    withTransactionAsync: async (cb: () => Promise<void>) => {
      db().exec('BEGIN');
      try {
        await cb();
        db().exec('COMMIT');
      } catch (e) {
        db().exec('ROLLBACK');
        throw e;
      }
    },
  };
}

jest.mock('./db', () => ({
  getDb: () => mockAdapter(),
  getWatermark: async () => null,
  setWatermark: async () => undefined,
}));
jest.mock('./supabase', () => ({
  supabase: {
    auth: { getSession: async () => ({ data: { session: { user: { id: 'user-1' } } } }) },
    from: (table: string) => mockQuery(table),
    storage: { from: () => ({ download: async () => ({ data: null, error: { message: 'n/a' } }) }) },
  },
}));
jest.mock('./storage', () => ({ uploadPhoto: jest.fn(), compressForUpload: jest.fn() }));

import { BASE_SCHEMA_SQL, applyColumnUpgrades } from './localSchema';
import { MEDICATION_SCHEMA_SQL } from './medications';
import { DIET_TRIAL_SCHEMA_SQL, dietTrialRowToRemote, type LocalDietTrial } from './dietTrialMirror';
import { NOTIFICATION_SCHEMA_SQL } from './notificationPreferences';
import { hydrateFromCloud } from './sync';

/** The instant both copies were last written, as PostgREST spells it. */
const UPDATED_AT = '2026-09-20T08:15:00+00:00';

/** The window provenance (068) and the visit link (066): NULL on an upgraded phone. */
const TRIAL_PROVENANCE = [
  'target_duration_days_initial',
  'target_duration_set_at',
  'target_duration_vet_directed',
  'vet_visit_id',
] as const;

function serverTrial(id: string, provenance: {
  initial: number; setAt: string; vetDirected: boolean | null; visit: string;
}): Row {
  return {
    id, pet_id: 'pet-1', food_item_id: 'food-1', started_at: '2026-08-01', target_duration_days: 84,
    status: 'active', completed_at: null, vet_name: 'Dr. Okafor', notes: null, food_label: 'Hydrolyzed dry',
    indication: 'skin', phase: 'elimination', outcome: null, outcome_notes: null, stopped_reason: null,
    ended_at: null, transition_started_at: null, target_protein: null, target_protein_set_at: null,
    target_duration_days_initial: provenance.initial,
    target_duration_set_at: provenance.setAt,
    target_duration_vet_directed: provenance.vetDirected,
    vet_visit_id: provenance.visit,
    created_at: '2026-08-01T09:00:00+00:00', updated_at: UPDATED_AT,
  };
}

const SERVER_TRIALS = [
  serverTrial('t-vet-directed', { initial: 56, setAt: '2026-09-17T10:00:00+00:00', vetDirected: true, visit: 'visit-1' }),
  serverTrial('t-owner-choice', { initial: 42, setAt: '2026-09-18T11:00:00+00:00', vetDirected: false, visit: 'visit-2' }),
  serverTrial('t-unanswered', { initial: 70, setAt: '2026-09-19T12:00:00+00:00', vetDirected: null, visit: 'visit-3' }),
];

const SERVER_COURSE: Row = {
  id: 'm-cerenia', pet_id: 'pet-1', medication_item_id: null, drug_name: 'Cerenia', dose_amount: '16 mg',
  route: 'oral', doses_per_day: 1, schedule_notes: null, indication: 'vomiting', prescribed_by: 'Dr. Okafor',
  started_at: '2026-09-01', target_duration_days: 5, target_duration_doses: null, status: 'active',
  ended_at: null, notes: null, vet_visit_id: 'visit-1',
  created_at: '2026-09-01T09:00:00+00:00', updated_at: UPDATED_AT,
};

/** The row as the phone holds it: the server's own row, pulled by a build that predated
 *  the provenance columns, so they are NULL here; synced, at the same updated_at. */
function insertLocal(table: string, serverRow: Row, nulled: readonly string[]): void {
  const row: Row = { ...serverRow, synced: 1 };
  for (const c of nulled) row[c] = null;
  const cols = Object.keys(row);
  mockLocal.db!
    .prepare(`INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`)
    .run(...cols.map((c) => row[c] as never));
}

const localRow = (table: string, id: string) =>
  mockLocal.db!.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id) as Row;

/** A row with the named columns left out, to compare everything the fill must not touch. */
const without = (row: Row, cols: readonly string[]) =>
  Object.fromEntries(Object.entries(row).filter(([c]) => !cols.includes(c)));

let warn: jest.SpyInstance;

beforeEach(async () => {
  mockLocal.db = new DatabaseSync(':memory:');
  for (const sql of [BASE_SCHEMA_SQL, MEDICATION_SCHEMA_SQL, DIET_TRIAL_SCHEMA_SQL, NOTIFICATION_SCHEMA_SQL]) {
    mockLocal.db.exec(sql);
  }
  await applyColumnUpgrades(async (sql) => mockLocal.db!.exec(sql));
  mockLocal.writes.length = 0;
  mockLocal.interleave = null;
  for (const t of Object.keys(mockServerRows)) delete mockServerRows[t];
  mockServerRows.diet_trials = SERVER_TRIALS;
  mockServerRows.medications = [SERVER_COURSE];
  for (const t of SERVER_TRIALS) insertLocal('diet_trials', t, TRIAL_PROVENANCE);
  insertLocal('medications', SERVER_COURSE, ['vet_visit_id']);
  warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
});

afterEach(() => {
  warn.mockRestore();
  mockLocal.db?.close();
  mockLocal.db = null;
});

describe('hydrate fills provenance on rows last-write-wins skips (CUL-1459, the wiring)', () => {
  it("fills a trial's window provenance and visit link from the server, moving nothing else", async () => {
    const before = Object.fromEntries(SERVER_TRIALS.map((t) => [t.id, localRow('diet_trials', String(t.id))]));

    await hydrateFromCloud();

    // Non-vacuity: the step ran clean, and last-write-wins wrote none of these rows, so
    // every value below came from the fill.
    expect(warn.mock.calls.some((c) => String(c[0]).includes('diet_trials step failed'))).toBe(false);
    expect(mockLocal.writes.some((sql) => /INSERT INTO diet_trials/.test(sql))).toBe(false);

    expect(localRow('diet_trials', 't-vet-directed')).toMatchObject({
      target_duration_days_initial: 56, target_duration_set_at: '2026-09-17T10:00:00+00:00',
      target_duration_vet_directed: 1, vet_visit_id: 'visit-1',
    });
    expect(localRow('diet_trials', 't-owner-choice')).toMatchObject({
      target_duration_days_initial: 42, target_duration_set_at: '2026-09-18T11:00:00+00:00',
      target_duration_vet_directed: 0, vet_visit_id: 'visit-2',
    });
    // An unanswered box stays NULL: the pull never turns silence into "no".
    expect(localRow('diet_trials', 't-unanswered')).toMatchObject({
      target_duration_days_initial: 70, target_duration_set_at: '2026-09-19T12:00:00+00:00',
      target_duration_vet_directed: null, vet_visit_id: 'visit-3',
    });
    // Everything else, `updated_at` and `synced` included, is exactly as it was: the fill
    // records what the server already holds, and queues nothing.
    for (const t of SERVER_TRIALS) {
      const after = localRow('diet_trials', String(t.id));
      expect(without(after, TRIAL_PROVENANCE)).toEqual(without(before[String(t.id)], TRIAL_PROVENANCE));
      expect(after).toMatchObject({ updated_at: UPDATED_AT, synced: 1 });
    }
  });

  it("fills a course's visit link from the server, moving nothing else", async () => {
    const before = localRow('medications', 'm-cerenia');

    await hydrateFromCloud();

    expect(warn.mock.calls.some((c) => String(c[0]).includes('medications step failed'))).toBe(false);
    expect(mockLocal.writes.some((sql) => /INSERT INTO medications/.test(sql))).toBe(false);

    const after = localRow('medications', 'm-cerenia');
    expect(after.vet_visit_id).toBe('visit-1');
    expect(without(after, ['vet_visit_id'])).toEqual(without(before, ['vet_visit_id']));
    expect(after).toMatchObject({ updated_at: UPDATED_AT, synced: 1 });
  });
});

// CUL-3037 — the visit summary origin fills with its link, including on a phone that already
// holds the link (upgraded from a build that never pulled the column). Without it, a take off
// and Undo there pushed NULL over the server's summary_made (adversarial pass 1, blocking 2).
describe('hydrate fills the visit summary origin with its link (CUL-3037)', () => {
  it('fills the origin where the phone already holds the same link', async () => {
    mockServerRows.medications = [{ ...SERVER_COURSE, visit_origin: 'summary_made' }];
    mockLocal.db!.prepare('UPDATE medications SET vet_visit_id = ? WHERE id = ?').run('visit-1', 'm-cerenia');
    await hydrateFromCloud();
    expect(localRow('medications', 'm-cerenia')).toMatchObject({ vet_visit_id: 'visit-1', visit_origin: 'summary_made', updated_at: UPDATED_AT, synced: 1 });
  });

  it('fills link and origin together where the phone holds neither', async () => {
    mockServerRows.medications = [{ ...SERVER_COURSE, visit_origin: 'summary_made' }];
    await hydrateFromCloud();
    expect(localRow('medications', 'm-cerenia')).toMatchObject({ vet_visit_id: 'visit-1', visit_origin: 'summary_made' });
  });

  it('never fills an origin under a different local link', async () => {
    mockServerRows.medications = [{ ...SERVER_COURSE, visit_origin: 'summary_made' }];
    mockLocal.db!.prepare('UPDATE medications SET vet_visit_id = ? WHERE id = ?').run('visit-other', 'm-cerenia');
    await hydrateFromCloud();
    expect(localRow('medications', 'm-cerenia')).toMatchObject({ vet_visit_id: 'visit-other', visit_origin: null });
  });
});

// CUL-2821 — the fill is refused when the phone's NULL is the NEWER fact.
//
// The sequence: the owner takes a course off its visit (NULL, a moved `updated_at`,
// queued); a hydrate has already fetched the row as the server held it, link and all; the
// push lands and marks the row synced; the hydrate then reaches its fill step. Before the
// gate the fill wrote the old link back onto the synced row and queued nothing, so the
// course's next edit pushed it over the server's NULL and the vet report went back to
// naming the visit the owner had taken it off. The local row below is that moment: synced,
// NULL, and written AFTER the fetched version. The first suite in this file is the control
// that proves the fill still runs when the versions match.
describe('hydrate does not put back a link the owner took off (CUL-2821)', () => {
  /** The take off's own stamp, as a local write spells it: later than UPDATED_AT. */
  const TAKEN_OFF_AT = '2026-09-21T10:00:00.000Z';

  const takeOff = (table: string, id: string) =>
    mockLocal.db!
      .prepare(`UPDATE ${table} SET vet_visit_id = NULL, updated_at = ?, synced = 1 WHERE id = ?`)
      .run(TAKEN_OFF_AT, id);

  it('leaves a course NULL when the fetched row is older than the take off', async () => {
    takeOff('medications', 'm-cerenia');

    await hydrateFromCloud();

    expect(warn.mock.calls.some((c) => String(c[0]).includes('medications step failed'))).toBe(false);
    expect(localRow('medications', 'm-cerenia')).toMatchObject({
      vet_visit_id: null, updated_at: TAKEN_OFF_AT, synced: 1,
    });
  });

  it('leaves a trial NULL too, and still fills the window provenance it never held', async () => {
    takeOff('diet_trials', 't-vet-directed');

    await hydrateFromCloud();

    expect(warn.mock.calls.some((c) => String(c[0]).includes('diet_trials step failed'))).toBe(false);
    expect(localRow('diet_trials', 't-vet-directed')).toMatchObject({
      vet_visit_id: null, target_duration_days_initial: 56, target_duration_vet_directed: 1,
      updated_at: TAKEN_OFF_AT, synced: 1,
    });
    // A trial nobody touched still fills: the gate is per row.
    expect(localRow('diet_trials', 't-owner-choice').vet_visit_id).toBe('visit-2');
  });

  // The adversarial pass (CUL-2821, pass 1) broke the first cut three ways. Each is pinned here.

  it('a take off that lands and syncs INSIDE the hydrate is not overwritten by the upsert (B1)', async () => {
    // The phone holds the linked row at an OLDER version, so last-write-wins queues the
    // fetched row for the upsert. Then, in the gap before that upsert runs, the owner takes
    // the course off, the push lands and marks it synced. The upsert must not write the
    // fetched (older) row over it: `synced = 1` alone lets it through.
    const OLDER = '2026-09-19T08:00:00+00:00';
    mockLocal.db!.prepare('UPDATE medications SET vet_visit_id = ?, updated_at = ? WHERE id = ?').run('visit-1', OLDER, 'm-cerenia');
    mockLocal.interleave = { before: /INSERT INTO medications/, run: () => takeOff('medications', 'm-cerenia') };

    await hydrateFromCloud();

    // Non-vacuity: the upsert was attempted, and the take off did land in the gap.
    expect(mockLocal.writes.some((sql) => /INSERT INTO medications/.test(sql))).toBe(true);
    expect(mockLocal.interleave).toBeNull();
    expect(localRow('medications', 'm-cerenia')).toMatchObject({ vet_visit_id: null, updated_at: TAKEN_OFF_AT, synced: 1 });
  });

  it('the same for a trial (B1)', async () => {
    const OLDER = '2026-09-19T08:00:00+00:00';
    mockLocal.db!.prepare('UPDATE diet_trials SET vet_visit_id = ?, updated_at = ? WHERE id = ?').run('visit-1', OLDER, 't-vet-directed');
    mockLocal.interleave = { before: /INSERT INTO diet_trials/, run: () => takeOff('diet_trials', 't-vet-directed') };

    await hydrateFromCloud();

    expect(mockLocal.interleave).toBeNull();
    expect(localRow('diet_trials', 't-vet-directed')).toMatchObject({ vet_visit_id: null, updated_at: TAKEN_OFF_AT, synced: 1 });
  });

  it('with no write in the gap, the upsert still applies a newer server row (the control)', async () => {
    const OLDER = '2026-09-19T08:00:00+00:00';
    mockLocal.db!.prepare('UPDATE medications SET vet_visit_id = NULL, updated_at = ? WHERE id = ?').run(OLDER, 'm-cerenia');
    await hydrateFromCloud();
    expect(localRow('medications', 'm-cerenia')).toMatchObject({ vet_visit_id: 'visit-1', updated_at: UPDATED_AT, synced: 1 });
  });

  it('a take off that lands between the fill gate’s read and the fill statement is not filled over', async () => {
    // Same version on both sides, so the gate says fill. The take off then lands before
    // the statement runs: the version it read is gone, so `updated_at IS ?` matches nothing.
    mockLocal.interleave = { before: /UPDATE medications SET vet_visit_id = COALESCE/, run: () => takeOff('medications', 'm-cerenia') };
    await hydrateFromCloud();
    expect(mockLocal.interleave).toBeNull();
    expect(localRow('medications', 'm-cerenia')).toMatchObject({ vet_visit_id: null, updated_at: TAKEN_OFF_AT });
  });

  it('and the same between the gate and the trial fill', async () => {
    mockLocal.interleave = { before: /UPDATE diet_trials SET\s+target_duration_days_initial/, run: () => takeOff('diet_trials', 't-vet-directed') };
    await hydrateFromCloud();
    expect(mockLocal.interleave).toBeNull();
    expect(localRow('diet_trials', 't-vet-directed')).toMatchObject({ vet_visit_id: null, updated_at: TAKEN_OFF_AT });
  });

  it('the fill never orders a phone stamp against a server stamp: a take off stamped EARLIER by a slow phone clock stays off', async () => {
    // The phone is 30 seconds behind the server. Its take off is stamped before the server's
    // pre-take-off version, so "fetched is not older" would fill. Same version only: no fill.
    //
    // Scope, stated: this pins the FILL. Last-write-wins itself still orders the two clocks
    // (`reconcileBatch`), for every column of every table; that class is filed from CUL-2821.
    const SLOW_PHONE = '2026-09-20T08:14:50.000Z';
    expect(new Date(SLOW_PHONE).getTime()).toBeLessThan(new Date(UPDATED_AT).getTime());
    mockLocal.db!
      .prepare('UPDATE medications SET vet_visit_id = NULL, updated_at = ?, synced = 0 WHERE id = ?')
      .run(SLOW_PHONE, 'm-cerenia');
    // Unpushed, so last-write-wins leaves it alone and only the fill could touch it; then
    // the push marks it synced in the gap before the fill.
    mockLocal.interleave = {
      before: /SELECT updated_at FROM medications/,
      run: () => { mockLocal.db!.prepare('UPDATE medications SET synced = 1 WHERE id = ?').run('m-cerenia'); },
    };
    await hydrateFromCloud();
    expect(localRow('medications', 'm-cerenia')).toMatchObject({ vet_visit_id: null, updated_at: SLOW_PHONE });
  });

  it('reads the two spellings of one instant as the same version (C-40)', async () => {
    // The phone's copy at the SAME instant as the server's, spelled the way a local write
    // spells it. As text, '…00.000Z' sorts after '…00+00:00'; parsed, they are equal, and
    // an equal version is the upgrade case the fill exists for.
    const sameInstant = '2026-09-20T08:15:00.000Z';
    expect(new Date(sameInstant).getTime()).toBe(new Date(UPDATED_AT).getTime());
    expect(sameInstant > UPDATED_AT).toBe(true);
    mockLocal.db!.prepare('UPDATE medications SET updated_at = ? WHERE id = ?').run(sameInstant, 'm-cerenia');

    await hydrateFromCloud();

    expect(localRow('medications', 'm-cerenia').vet_visit_id).toBe('visit-1');
  });
});

// CUL-2800 — "a vet asked for this" fills only from the server copy of the SAME move.
//
// A vet-attested move synced. Later a hydrate fetched that row; while it ran the owner tapped
// *Keep going*, which writes a new date and a NULL answer, and its push landed. The fill then
// put the old `true` beside the new date, and the trial's next edit pushed it: the vet report
// said a vet asked for a change the owner made alone. The first suite in this file is the
// control for the upgraded phone the fill exists for.
describe("hydrate never answers for a later window move (CUL-2800)", () => {
  const MOVED_AT = '2026-09-21T10:00:00.000Z';

  /** The row `changeTrialWindow` leaves after an owner-only move, once pushed. */
  const ownerMoves = (id: string) =>
    mockLocal.db!
      .prepare(`UPDATE diet_trials
                   SET target_duration_days = 112,
                       target_duration_days_initial = COALESCE(target_duration_days_initial, target_duration_days),
                       target_duration_set_at = ?, target_duration_vet_directed = NULL,
                       updated_at = ?, synced = 1
                 WHERE id = ?`)
      .run(MOVED_AT, MOVED_AT, id);

  /** The phone holds the server's row whole: the earlier move, answer included. */
  const holdsServerRow = (t: Row) =>
    mockLocal.db!
      .prepare(`UPDATE diet_trials SET target_duration_days_initial = ?, target_duration_set_at = ?,
                       target_duration_vet_directed = ? WHERE id = ?`)
      .run(t.target_duration_days_initial as number, t.target_duration_set_at as string,
        t.target_duration_vet_directed ? 1 : 0, t.id as string);

  const fillRan = () => mockLocal.writes.some((sql) => /UPDATE diet_trials SET\s+target_duration_days_initial/.test(sql));
  const noStepFailed = () => !warn.mock.calls.some((c) => String(c[0]).includes('diet_trials step failed'));

  // `t-vet-directed` holds a true, `t-owner-choice` a false: unknown stays unknown either way.
  it.each([['t-vet-directed', SERVER_TRIALS[0]], ['t-owner-choice', SERVER_TRIALS[1]]])(
    'leaves the answer NULL when the fetched row is about an earlier move (%s)',
    async (id, server) => {
      holdsServerRow(server);
      ownerMoves(id);

      await hydrateFromCloud();

      expect(noStepFailed()).toBe(true);
      expect(fillRan()).toBe(true);
      const row = localRow('diet_trials', id);
      expect(row).toMatchObject({
        target_duration_days: 112, target_duration_set_at: MOVED_AT, target_duration_vet_directed: null,
        updated_at: MOVED_AT, synced: 1,
      });
      // What the trial's next edit would push.
      expect(dietTrialRowToRemote(row as unknown as LocalDietTrial).target_duration_vet_directed).toBeNull();
    },
  );

  it.each([
    ['just after the version read', /SELECT updated_at FROM diet_trials/],
    ['just after the move read', /SELECT target_duration_set_at FROM diet_trials/],
    ['just before the fill', /UPDATE diet_trials SET\s+target_duration_days_initial/],
  ])('a move that lands and syncs INSIDE the hydrate, %s, keeps its NULL', async (_when, before) => {
    // An upgraded phone (every provenance column NULL), so each earlier read says "fill".
    // One row only: the gap opens on the first match, so it must be this trial's.
    mockServerRows.diet_trials = [SERVER_TRIALS[0]];
    mockLocal.interleave = { before, run: () => ownerMoves('t-vet-directed') };

    await hydrateFromCloud();

    expect(noStepFailed()).toBe(true);
    expect(mockLocal.interleave).toBeNull(); // the move did land in the gap
    expect(localRow('diet_trials', 't-vet-directed')).toMatchObject({
      target_duration_set_at: MOVED_AT, target_duration_vet_directed: null, updated_at: MOVED_AT,
    });
  });

  it('still fills the answer for the same move, in the other spelling and at a later version (C-40)', async () => {
    // The move is the server's; a later edit (a note) moved this phone's version on.
    const server = SERVER_TRIALS[0].target_duration_set_at as string;
    const sameInstant = '2026-09-17T10:00:00.000Z';
    expect(new Date(sameInstant).getTime()).toBe(new Date(server).getTime());
    expect(sameInstant).not.toBe(server);
    mockLocal.db!
      .prepare('UPDATE diet_trials SET target_duration_set_at = ?, updated_at = ? WHERE id = ?')
      .run(sameInstant, MOVED_AT, 't-vet-directed');

    await hydrateFromCloud();

    expect(localRow('diet_trials', 't-vet-directed')).toMatchObject({
      target_duration_set_at: sameInstant, target_duration_vet_directed: 1, updated_at: MOVED_AT,
    });
  });

  it('refuses the answer of a LATER fetched move too: same move only, never "not older"', async () => {
    // Another phone's move (Sep 17), beside this phone's earlier one, whose version is ahead.
    const EARLIER_MOVE = '2026-09-10T10:00:00.000Z';
    mockLocal.db!
      .prepare('UPDATE diet_trials SET target_duration_set_at = ?, updated_at = ? WHERE id = ?')
      .run(EARLIER_MOVE, MOVED_AT, 't-vet-directed');

    await hydrateFromCloud();

    expect(fillRan()).toBe(true);
    expect(localRow('diet_trials', 't-vet-directed')).toMatchObject({
      target_duration_set_at: EARLIER_MOVE, target_duration_vet_directed: null,
    });
  });

  it('refuses an answer that arrives with no readable date', async () => {
    mockServerRows.diet_trials = [{ ...SERVER_TRIALS[0], target_duration_set_at: null }];
    await hydrateFromCloud();
    expect(fillRan()).toBe(true);
    expect(localRow('diet_trials', 't-vet-directed')).toMatchObject({
      target_duration_set_at: null, target_duration_vet_directed: null,
    });
  });
});

// CUL-2821, adversarial pass 2 — the document hydrate carries the same guard.
//
// A document can be taken off a visit too, and `hydrateVetDocuments` is last-write-wins
// like the two above. Pass 2 drove the gap on it: a two-page invoice held at an older
// version, a take off that lands and syncs before the upsert (the link came back whole) or
// between the two pages' upserts (the group ended half filed).
describe('hydrate does not file a document back under a visit the owner took it off (CUL-2821)', () => {
  const OLDER = '2026-09-19T08:00:00+00:00';
  const TAKEN_OFF_AT = '2026-09-21T10:00:00.000Z';
  const page = (id: string, index: number): Row => ({
    id, pet_id: 'pet-1', vet_visit_id: 'visit-1', document_group_id: 'g-invoice', kind: 'invoice',
    title: 'Nyx - Invoice', document_date: null, notes: null, source: 'camera', source_filename: null,
    storage_path: `u/${id}.jpg`, mime_type: 'image/jpeg', file_size_bytes: 1, page_index: index,
    deleted_at: null, created_at: '2026-09-16T09:00:00+00:00', updated_at: UPDATED_AT,
  });
  const takeOff = () =>
    mockLocal.db!
      .prepare(`UPDATE vet_documents SET vet_visit_id = NULL, updated_at = ?, synced = 1 WHERE document_group_id = 'g-invoice'`)
      .run(TAKEN_OFF_AT);
  const links = () =>
    mockLocal.db!.prepare(`SELECT id, vet_visit_id, updated_at FROM vet_documents ORDER BY page_index`).all();

  beforeEach(() => {
    mockServerRows.vet_documents = [page('p0', 0), page('p1', 1)];
    for (const p of mockServerRows.vet_documents) {
      insertLocal('vet_documents', { ...p, updated_at: OLDER, local_uri: '' }, []);
    }
  });

  it('with no write in the gap, the newer server pages are applied (the control)', async () => {
    await hydrateFromCloud();
    expect(warn.mock.calls.some((c) => String(c[0]).includes('vet_documents step failed'))).toBe(false);
    expect(links()).toEqual([
      { id: 'p0', vet_visit_id: 'visit-1', updated_at: UPDATED_AT },
      { id: 'p1', vet_visit_id: 'visit-1', updated_at: UPDATED_AT },
    ]);
  });

  it('a take off that syncs before the first page is upserted stays off, on both pages', async () => {
    mockLocal.interleave = { before: /INSERT INTO vet_documents/, run: takeOff };
    await hydrateFromCloud();
    expect(mockLocal.interleave).toBeNull();
    expect(links()).toEqual([
      { id: 'p0', vet_visit_id: null, updated_at: TAKEN_OFF_AT },
      { id: 'p1', vet_visit_id: null, updated_at: TAKEN_OFF_AT },
    ]);
  });

  it('a take off that syncs BETWEEN the two pages never leaves the document half filed', async () => {
    let upserts = 0;
    const second = { test: (sql: string) => /INSERT INTO vet_documents/.test(sql) && ++upserts === 2 } as RegExp;
    mockLocal.interleave = { before: second, run: takeOff };
    await hydrateFromCloud();
    expect(mockLocal.interleave).toBeNull();
    expect(links().map((p: unknown) => (p as Row).vet_visit_id)).toEqual([null, null]);
  });
});
