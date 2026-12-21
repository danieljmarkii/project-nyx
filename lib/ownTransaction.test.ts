// CUL-2955 (and CUL-3057 before it) — transactions take turns on the one connection.
//
// expo-sqlite answers its own refused BEGIN with a ROLLBACK, and that ROLLBACK ends the
// transaction that IS open: its earlier rows are undone, its later ones autocommit, its
// COMMIT throws. So a second transaction waits for the first (`queueTransactions`,
// `lib/db.ts`), whichever writer either one is.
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

import { getDb, TransactionBusyError, TransactionEndedError, STUCK_TRANSACTION_LOOKS, TRANSACTION_TURN_WAIT_MS } from './db';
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

const pulledIds = () => rows('SELECT id FROM pulled ORDER BY rowid').map((r) => r.id);
/** An owner save: two rows with a gap between them, in one transaction. */
const save = (id: string, gap: () => Promise<void> = () => tick(5)) =>
  getDb().withTransactionAsync(async () => {
    await getDb().runAsync('INSERT INTO pulled (id) VALUES (?)', [`${id}-a`]);
    await gap();
    await getDb().runAsync('INSERT INTO pulled (id) VALUES (?)', [`${id}-b`]);
  });

describe('two saves at the same instant', () => {
  it('both commit whole, in the order they were called', async () => {
    await expect(Promise.all([save('one'), save('two')])).resolves.toBeDefined();
    expect(pulledIds()).toEqual(['one-a', 'one-b', 'two-a', 'two-b']);
  });

  it('five called together, and one called as the first ends, keep their order', async () => {
    const first = save('1');
    const late = first.then(() => save('6'));
    await Promise.all([first, save('2'), save('3'), save('4'), save('5'), late]);
    expect(pulledIds()).toEqual(['1', '2', '3', '4', '5', '6'].flatMap((n) => [`${n}-a`, `${n}-b`]));
  });

  it('a first save that fails rolls back only itself, and the second still runs', async () => {
    const bad = save('bad', async () => { await tick(5); throw new Error('disk full'); });
    const good = save('good');
    await expect(bad).rejects.toThrow('disk full');
    await expect(good).resolves.toBeUndefined();
    expect(pulledIds()).toEqual(['good-a', 'good-b']);
  });

  it('a middle save that fails does not cost the ones either side of it', async () => {
    const all = await Promise.allSettled([
      save('one'), save('bad', async () => { throw new Error('disk full'); }), save('three'),
    ]);
    expect(all.map((r) => r.status)).toEqual(['fulfilled', 'rejected', 'fulfilled']);
    expect(pulledIds()).toEqual(['one-a', 'one-b', 'three-a', 'three-b']);
  });

  it('with nothing open, begins in the same tick', async () => {
    let began = false;
    const spy = jest.spyOn(mockEngine.raw!, 'exec').mockImplementationOnce((sql: string) => {
      began = sql === 'BEGIN';
      Object.getPrototypeOf(mockEngine.raw!).exec.call(mockEngine.raw!, sql);
    });
    const only = save('only');
    expect(began).toBe(true);
    await only;
    spy.mockRestore();
    expect(pulledIds()).toEqual(['only-a', 'only-b']);
  });
});

// The adversarial pass on CUL-3057 reproduced both of these with a pull that began INSIDE the
// start: a course saved, reported as failed and entered twice; a trial's foods with no trial.
describe('a sync pull that begins while a start is open', () => {
  /** Runs `during` once, in the middle of the start's transaction, right after `match`. */
  function interruptAfter(match: RegExp, during: () => void): void {
    const db = getDb();
    const run = db.runAsync.bind(db);
    let fired = false;
    jest.spyOn(db, 'runAsync').mockImplementation((async (sql: string, params: unknown[]) => {
      if (!fired && match.test(sql)) {
        fired = true;
        during();
        await tick();
      }
      return run(sql, params as never);
    }) as never);
  }
  afterEach(() => jest.restoreAllMocks());

  it('S2: the course is saved once and reported saved, and the pull lands after it', async () => {
    let pull: Promise<void> | undefined;
    interruptAfter(/INSERT INTO medications/, () => { pull = save('pull'); });
    const { id } = await startRegimen({ petId: 'pet-1', payload: regimen('2026-11-13'), vetVisitId: 'visit-sep' });
    await expect(pull).resolves.toBeUndefined();
    expect(rows('SELECT id FROM medications')).toEqual([{ id }]);
    expect(pulledIds()).toEqual(['pull-a', 'pull-b']);
  });

  it('S3: the trial keeps its parent and its whole allowed set', async () => {
    let pull: Promise<void> | undefined;
    interruptAfter(/INSERT INTO diet_trial_foods/, () => { pull = save('pull'); });
    const { id } = await startDietTrial(trial('2026-11-13', 'visit-sep'));
    await expect(pull).resolves.toBeUndefined();
    expect(rows('SELECT id FROM diet_trials')).toEqual([{ id }]);
    expect(rows('SELECT food_item_id FROM diet_trial_foods WHERE diet_trial_id = ? ORDER BY food_item_id', id))
      .toEqual([{ food_item_id: 'food-1' }, { food_item_id: 'food-2' }]);
    expect(pulledIds()).toEqual(['pull-a', 'pull-b']);
  });
});

describe('past the ceiling', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('a save whose turn never comes throws, writes nothing, leaves the open one alone, and those behind it still wait', async () => {
    const pull = holdPull();
    const early = save('early').catch((e: unknown) => e);
    await jest.advanceTimersByTimeAsync(TRANSACTION_TURN_WAIT_MS - 1);
    const behind = save('behind');
    await jest.advanceTimersByTimeAsync(1);
    expect(await early).toBeInstanceOf(TransactionBusyError);
    pull.release();
    await expect(pull.done).resolves.toBeUndefined();
    await jest.advanceTimersByTimeAsync(50);
    await expect(behind).resolves.toBeUndefined();
    expect(pulledIds()).toEqual(['pulled-1', 'pulled-2', 'behind-a', 'behind-b']);
  });

  it('a transaction opened inside another’s task fails loudly, rolls the outer one back, and the next save runs', async () => {
    const outer = getDb()
      .withTransactionAsync(async () => {
        await getDb().runAsync(`INSERT INTO pulled (id) VALUES ('outer')`);
        await save('inner');
      })
      .catch((e: unknown) => e);
    await jest.advanceTimersByTimeAsync(TRANSACTION_TURN_WAIT_MS);
    expect(await outer).toBeInstanceOf(TransactionBusyError);
    const next = save('next');
    await jest.advanceTimersByTimeAsync(50);
    await next;
    expect(pulledIds()).toEqual(['next-a', 'next-b']);
  });

  it('a transaction that never ends is rolled back, and what is logged after that is kept', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const stuck = holdPull();
    const outcome = stuck.done.catch((e: unknown) => e);
    const plain = (id: string) => getDb().runAsync('INSERT INTO pulled (id) VALUES (?)', [id]);
    const stuckFor = STUCK_TRANSACTION_LOOKS * TRANSACTION_TURN_WAIT_MS;
    await jest.advanceTimersByTimeAsync(stuckFor - 1);
    expect(pulledIds()).toEqual(['pulled-1']); // not a moment early
    const waiting = save('waiting');
    await jest.advanceTimersByTimeAsync(1);
    await jest.advanceTimersByTimeAsync(50);
    await expect(waiting).resolves.toBeUndefined();
    await plain('cough');
    // An app kill now undoes whatever is still open. Nothing is: the cough is on disk.
    expect(() => mockEngine.raw!.exec('ROLLBACK')).toThrow(/no transaction is active/);
    expect(pulledIds()).toEqual(['waiting-a', 'waiting-b', 'cough']);
    expect(await outcome).toBeInstanceOf(TransactionEndedError);
    warn.mockRestore();
  });

  it.each([['finishes', false], ['throws', true]])(
    'a stuck transaction that comes back to life and %s cannot commit or undo the one open by then',
    async (_how, throws) => {
      const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
      let revive!: () => void;
      const held = new Promise<void>((r) => (revive = r));
      const stuck = getDb()
        .withTransactionAsync(async () => {
          await held;
          if (throws) throw new Error('late');
        })
        .catch((e: unknown) => e);
      await jest.advanceTimersByTimeAsync(STUCK_TRANSACTION_LOOKS * TRANSACTION_TURN_WAIT_MS);
      expect(await stuck).toBeInstanceOf(TransactionEndedError);
      const next = save('next', async () => { revive(); await tick(20); throw new Error('disk full'); }).catch((e: Error) => e.message);
      const after = save('after');
      await jest.advanceTimersByTimeAsync(100);
      expect(await next).toBe('disk full');
      await after;
      // `next` still owned its transaction to the end: its first row went with its own failure.
      expect(pulledIds()).toEqual(['after-a', 'after-b']);
      warn.mockRestore();
    },
  );

  it('a revived one does not undo a save that is about to succeed', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    let revive!: (e: Error) => void;
    const held = new Promise<void>((_, reject) => (revive = reject));
    void getDb().withTransactionAsync(() => held).catch(() => undefined);
    await jest.advanceTimersByTimeAsync(STUCK_TRANSACTION_LOOKS * TRANSACTION_TURN_WAIT_MS);
    const next = save('next', async () => { revive(new Error('late')); await tick(20); });
    await jest.advanceTimersByTimeAsync(100);
    await expect(next).resolves.toBeUndefined();
    expect(pulledIds()).toEqual(['next-a', 'next-b']);
    warn.mockRestore();
  });

  it('a healthy save leaves no timer behind', async () => {
    const only = save('only');
    await jest.advanceTimersByTimeAsync(50);
    await only;
    expect(jest.getTimerCount()).toBe(0);
  });
});
