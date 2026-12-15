// CUL-3057 — a medication or trial saved while a sync pull holds a transaction.
//
// expo-sqlite answers its own refused BEGIN with a ROLLBACK, and that ROLLBACK ends the
// transaction that IS open: the pull's earlier rows are undone, its later ones autocommit,
// its COMMIT throws. So the two start writers must neither fail nor nest: they wait for the
// open transaction and then begin their own (`withOwnTransactionAsync`, `lib/db.ts`).
//
// Driven over a REAL engine (node:sqlite) through the REAL `lib/db.ts`, with expo-sqlite's
// own BEGIN / task / COMMIT / ROLLBACK body, because a rollback of someone else's work is
// exactly what a recording mock cannot show (the `db.wipeSeal.test.ts` harness).

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { DatabaseSync } = require('node:sqlite');

const mockEngine = {
  raw: null as null | {
    exec(sql: string): void;
    prepare(sql: string): { all(...p: unknown[]): unknown[]; get(...p: unknown[]): unknown; run(...p: unknown[]): { changes: number } };
    close(): void;
  },
};

jest.mock('./transientFiles', () => ({ clearTransientFiles: () => undefined }));
jest.mock('expo-file-system', () => ({
  File: class {
    get exists() { return false; }
    delete() { /* no files in this suite */ }
  },
}));
jest.mock('expo-sqlite', () => ({
  openDatabaseSync: () => {
    const handle = {
      execAsync: async (sql: string) => {
        mockEngine.raw!.exec(sql);
      },
      runAsync: async (sql: string, params: unknown[] = []) => {
        const r = mockEngine.raw!.prepare(sql).run(...params);
        return { changes: r.changes, lastInsertRowId: 0 };
      },
      getAllAsync: async (sql: string, params: unknown[] = []) => mockEngine.raw!.prepare(sql).all(...params),
      getFirstAsync: async (sql: string, params: unknown[] = []) =>
        mockEngine.raw!.prepare(sql).get(...params) ?? null,
      // expo-sqlite 58's own body (node_modules/expo-sqlite/src/SQLiteDatabase.ts).
      withTransactionAsync: async (task: () => Promise<void>) => {
        try {
          await handle.execAsync('BEGIN');
          await task();
          await handle.execAsync('COMMIT');
        } catch (e) {
          try {
            await handle.execAsync('ROLLBACK');
          } catch {
            // already rolled back
          }
          throw e;
        }
      },
    };
    return handle;
  },
}));

const mockSyncMedications = jest.fn().mockResolvedValue(undefined);
const mockSyncTrials = jest.fn().mockResolvedValue(undefined);
const mockSyncTrialFoods = jest.fn().mockResolvedValue(undefined);
jest.mock('./sync', () => ({
  syncPendingMedications: () => mockSyncMedications(),
  syncPendingDietTrials: () => mockSyncTrials(),
  syncPendingDietTrialFoods: () => mockSyncTrialFoods(),
}));
jest.mock('./dailyRecapOffer', () => ({
  surfaceOfferForValueMoment: jest.fn().mockResolvedValue(undefined),
}));

import { getDb, withOwnTransactionAsync, TransactionBusyError, transactionsSettledWithin } from './db';
import { MEDICATION_SCHEMA_SQL, type RegimenWritePayload } from './medications';
import { DIET_TRIAL_SCHEMA_SQL } from './dietTrialMirror';
import { startRegimen } from './medicationSetup';
import { startDietTrial, type StartTrialInput } from './dietTrialSetup';

const tick = (ms = 15) => new Promise<void>((r) => setTimeout(r, ms));
const rows = (sql: string, ...p: unknown[]) => mockEngine.raw!.prepare(sql).all(...p) as Record<string, unknown>[];

function regimen(startedAt: string): RegimenWritePayload {
  return {
    medication_item_id: null, drug_name: 'prednisolone', dose_amount: '5 mg', route: 'oral',
    doses_per_day: 2, schedule_notes: null, indication: 'itchy skin', prescribed_by: null,
    started_at: startedAt, target_duration_days: 14, target_duration_doses: null,
  };
}

function trial(startedAt: string, vetVisitId: string): StartTrialInput {
  return {
    petId: 'pet-1', vetVisitId,
    primaryFoods: [{ id: 'food-1', brand: 'Hill’s', product_name: 'z/d', food_type: 'dry' }],
    permittedFoods: [{ id: 'food-2', brand: 'Hill’s', product_name: 'z/d wet', food_type: 'wet' }],
    indication: 'skin', targetDurationDays: 56, startedAt, vetName: null, targetProtein: null,
  };
}

/** A sync pull: one row, then a wait on the network, then a second row, in ONE transaction. */
function holdPull(): { done: Promise<void>; release: () => void } {
  let release!: () => void;
  const held = new Promise<void>((r) => (release = r));
  const done = getDb().withTransactionAsync(async () => {
    await getDb().runAsync(`INSERT INTO pulled (id) VALUES ('pulled-1')`);
    await held;
    await getDb().runAsync(`INSERT INTO pulled (id) VALUES ('pulled-2')`);
  });
  return { done, release };
}

beforeEach(() => {
  mockEngine.raw = new DatabaseSync(':memory:');
  mockEngine.raw!.exec('CREATE TABLE events (id TEXT PRIMARY KEY, deleted_at TEXT)');
  mockEngine.raw!.exec(MEDICATION_SCHEMA_SQL);
  mockEngine.raw!.exec(DIET_TRIAL_SCHEMA_SQL);
  mockEngine.raw!.exec('CREATE TABLE vet_visits (id TEXT PRIMARY KEY, pet_id TEXT, visited_at TEXT, deleted_at TEXT)');
  mockEngine.raw!.exec('CREATE TABLE pulled (id TEXT)');
  const addVisit = mockEngine.raw!.prepare('INSERT INTO vet_visits (id, pet_id, visited_at, deleted_at) VALUES (?, ?, ?, NULL)');
  addVisit.run('visit-sep', 'pet-1', '2026-09-16');
  addVisit.run('visit-nov', 'pet-1', '2026-11-14');
});

afterEach(() => mockEngine.raw!.close());

describe('startRegimen while a sync pull holds a transaction', () => {
  it('saves after the pull commits, and the pull keeps every row', async () => {
    const pull = holdPull();
    const save = startRegimen({ petId: 'pet-1', payload: regimen('2026-11-13'), vetVisitId: 'visit-sep' });
    await tick();
    // Waiting, not nested: nothing of the course yet, and the pull's first row still stands.
    expect(rows('SELECT id FROM medications')).toHaveLength(0);
    pull.release();
    await expect(pull.done).resolves.toBeUndefined();
    const { id, visitLink } = await save;

    expect(rows('SELECT id FROM pulled ORDER BY id').map((r) => r.id)).toEqual(['pulled-1', 'pulled-2']);
    expect(rows('SELECT vet_visit_id, synced FROM medications WHERE id = ?', id)).toEqual([
      { vet_visit_id: 'visit-sep', synced: 0 },
    ]);
    expect(visitLink?.linked).toBe(true);
  });

  it('the visit claim still holds: a course begun after the next visit saves without the link', async () => {
    const pull = holdPull();
    const save = startRegimen({ petId: 'pet-1', payload: regimen('2026-12-01'), vetVisitId: 'visit-sep' });
    await tick();
    pull.release();
    await pull.done;
    const { id, visitLink } = await save;

    expect(rows('SELECT vet_visit_id FROM medications WHERE id = ?', id)).toEqual([{ vet_visit_id: null }]);
    expect(visitLink).toMatchObject({ linked: false, verdict: { reason: 'started_after_visit' } });
  });
});

describe('startDietTrial while a sync pull holds a transaction', () => {
  it('saves the trial and its whole allowed set after the pull commits, and the pull keeps every row', async () => {
    const pull = holdPull();
    const save = startDietTrial(trial('2026-11-13', 'visit-sep'));
    await tick();
    expect(rows('SELECT id FROM diet_trials')).toHaveLength(0);
    pull.release();
    await expect(pull.done).resolves.toBeUndefined();
    const { id, visitLink } = await save;

    expect(rows('SELECT id FROM pulled ORDER BY id').map((r) => r.id)).toEqual(['pulled-1', 'pulled-2']);
    expect(rows('SELECT vet_visit_id FROM diet_trials WHERE id = ?', id)).toEqual([{ vet_visit_id: 'visit-sep' }]);
    expect(rows('SELECT food_item_id FROM diet_trial_foods WHERE diet_trial_id = ? ORDER BY food_item_id', id))
      .toEqual([{ food_item_id: 'food-1' }, { food_item_id: 'food-2' }]);
    expect(visitLink?.linked).toBe(true);
  });

  it('the visit claim still holds: a trial begun after the next visit saves without the link', async () => {
    const pull = holdPull();
    const save = startDietTrial(trial('2026-12-01', 'visit-sep'));
    await tick();
    pull.release();
    await pull.done;
    const { id, visitLink } = await save;

    expect(rows('SELECT vet_visit_id FROM diet_trials WHERE id = ?', id)).toEqual([{ vet_visit_id: null }]);
    expect(visitLink).toMatchObject({ linked: false, verdict: { reason: 'started_after_visit' } });
  });
});

describe('the claim reads the rows the pull committed', () => {
  it('a pull that lands the NEXT visit while the save waits: the link is refused', async () => {
    mockEngine.raw!.exec(`DELETE FROM vet_visits WHERE id = 'visit-nov'`);
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    const pull = getDb().withTransactionAsync(async () => {
      await held;
      await getDb().runAsync(
        `INSERT INTO vet_visits (id, pet_id, visited_at, deleted_at) VALUES ('visit-nov', 'pet-1', '2026-11-14', NULL)`,
      );
    });
    const course = startRegimen({ petId: 'pet-1', payload: regimen('2026-12-01'), vetVisitId: 'visit-sep' });
    const diet = startDietTrial(trial('2026-12-01', 'visit-sep'));
    await tick();
    release();
    await pull;
    const [c, d] = await Promise.all([course, diet]);

    expect(c.visitLink).toMatchObject({ linked: false, verdict: { reason: 'started_after_visit' } });
    expect(d.visitLink).toMatchObject({ linked: false, verdict: { reason: 'started_after_visit' } });
    expect(rows('SELECT vet_visit_id FROM medications WHERE id = ?', c.id)).toEqual([{ vet_visit_id: null }]);
    expect(rows('SELECT vet_visit_id FROM diet_trials WHERE id = ?', d.id)).toEqual([{ vet_visit_id: null }]);
  });
});

describe('withOwnTransactionAsync past its ceiling', () => {
  it('throws, writes nothing, and leaves the open transaction alone', async () => {
    const pull = holdPull();
    await tick(1);
    const own = withOwnTransactionAsync(async () => {
      await getDb().runAsync(`INSERT INTO pulled (id) VALUES ('own')`);
    }, 30);
    await expect(own).rejects.toBeInstanceOf(TransactionBusyError);
    pull.release();
    await expect(pull.done).resolves.toBeUndefined();
    expect(rows('SELECT id FROM pulled ORDER BY id').map((r) => r.id)).toEqual(['pulled-1', 'pulled-2']);
  });

  it('two waiters behind one pull take turns: neither rolls the other back', async () => {
    const pull = holdPull();
    await tick(1);
    const write = (id: string) =>
      withOwnTransactionAsync(async () => {
        await getDb().runAsync(`INSERT INTO pulled (id) VALUES (?)`, [`${id}-a`]);
        await tick(5);
        await getDb().runAsync(`INSERT INTO pulled (id) VALUES (?)`, [`${id}-b`]);
      });
    const both = Promise.all([write('one'), write('two')]);
    await tick();
    pull.release();
    await expect(both).resolves.toBeDefined();
    await pull.done;
    expect(rows('SELECT id FROM pulled ORDER BY id').map((r) => r.id)).toEqual([
      'one-a', 'one-b', 'pulled-1', 'pulled-2', 'two-a', 'two-b',
    ]);
  });

  it('with nothing open, begins at once', async () => {
    await withOwnTransactionAsync(async () => {
      await getDb().runAsync(`INSERT INTO pulled (id) VALUES ('own')`);
    });
    expect(rows('SELECT id FROM pulled')).toEqual([{ id: 'own' }]);
  });
});

// CUL-3198 — the floor fallback's proof that a plain write landed: true only once every
// transaction that could have held it has settled.
describe('transactionsSettledWithin', () => {
  it('true at once when nothing is open', async () => {
    await expect(transactionsSettledWithin(0)).resolves.toBe(true);
  });

  it('waits for an open pull to commit, then answers true', async () => {
    const pull = holdPull();
    await tick(1);
    const settled = transactionsSettledWithin(500);
    await tick();
    pull.release();
    await expect(settled).resolves.toBe(true);
    await pull.done;
  });

  it('false at the ceiling while the pull is still open', async () => {
    const pull = holdPull();
    await tick(1);
    await expect(transactionsSettledWithin(20)).resolves.toBe(false);
    pull.release();
    await pull.done;
  });
});
