// CUL-2953 — the sign-out wipe is sealed against work in flight, and confirms itself.
//
// The wipe and every other writer share ONE connection, and expo-sqlite's
// `withTransactionAsync` is not exclusive: a statement issued while a transaction is open
// runs inside it. So a wipe that ran while one was open could be rolled back with it, and a
// write issued just before the sign-out stayed out of the wiped store only because of the
// order the wipe happened to run in. Both are driven here over a REAL engine (node:sqlite),
// because a rollback is exactly what a recording mock cannot do, through an adapter that
// mirrors expo-sqlite's own BEGIN / task / COMMIT / ROLLBACK.

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { DatabaseSync } = require('node:sqlite');

type Hook = (sql: string) => void;

const mockEngine = {
  raw: null as null | { exec(sql: string): void; prepare(sql: string): { all(...p: unknown[]): unknown[]; get(...p: unknown[]): unknown; run(...p: unknown[]): unknown } },
  /** Every statement, in the order the engine ran it. */
  log: [] as string[],
  /** Runs right after a statement has executed: how a test lands a write mid-wipe. */
  afterExec: null as Hook | null,
};

// Links PR-13: no path here is a phone clip, so the row wipe deletes every one it names.
jest.mock('./transientFiles', () => ({ clearTransientFiles: () => undefined, isPhoneClipUri: () => false }));
const mockDeletedFiles: string[] = [];
jest.mock('expo-file-system', () => ({
  File: class {
    mockUri: string;
    constructor(mockUri: string) { this.mockUri = mockUri; }
    get exists() { return true; }
    delete() { mockDeletedFiles.push(this.mockUri); }
  },
}));
jest.mock('expo-sqlite', () => ({
  openDatabaseSync: () => {
    const run = (sql: string) => {
      mockEngine.log.push(sql.replace(/\s+/g, ' ').trim());
    };
    const handle = {
      execAsync: async (sql: string) => {
        run(sql);
        mockEngine.raw!.exec(sql);
        mockEngine.afterExec?.(sql);
      },
      runAsync: async (sql: string, params: unknown[] = []) => {
        run(sql);
        mockEngine.raw!.prepare(sql).run(...params);
        return { changes: 1, lastInsertRowId: 0 };
      },
      getAllAsync: async (sql: string, params: unknown[] = []) => {
        run(sql);
        const rows = mockEngine.raw!.prepare(sql).all(...params);
        mockEngine.afterExec?.(sql);
        return rows;
      },
      getFirstAsync: async (sql: string, params: unknown[] = []) => {
        run(sql);
        return mockEngine.raw!.prepare(sql).get(...params) ?? null;
      },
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

import { clearLocalData, getDb, LocalWipeUnconfirmedError, WIPE_TRANSACTION_WAIT_MS } from './db';
import { LOCAL_WIPE_TABLES } from './hydration';
import { SignOutWriteRefusedError } from './signOutWriteFence';

/** The one table given a `local_uri` column here, so the wipe derives it as file-bearing. */
const FILE_TABLE = 'event_attachments';
const deletesOf = (t: string) => new RegExp(`^DELETE FROM ${t}( RETURNING local_uri)?$`);

const countAll = (): number =>
  LOCAL_WIPE_TABLES.reduce(
    (n, t) => n + (mockEngine.raw!.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n,
    0,
  );
const tick = (ms = 15) => new Promise<void>((r) => setTimeout(r, ms));

beforeEach(() => {
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  mockEngine.raw = new DatabaseSync(':memory:');
  mockEngine.log = [];
  mockEngine.afterExec = null;
  mockDeletedFiles.length = 0;
  // The seal is about the connection, not the columns: every wiped table, one column, and
  // the previous account's row in each.
  // One real parent and child, as the runtime schema has them (lib/localSchema.ts): the
  // cascade is what a late photo row used to disappear through.
  mockEngine.raw!.exec('PRAGMA foreign_keys = ON');
  for (const t of LOCAL_WIPE_TABLES) {
    const cols =
      t === FILE_TABLE
        ? 'id TEXT, local_uri TEXT, event_id TEXT REFERENCES events(id) ON DELETE CASCADE'
        : t === 'events'
          ? 'id TEXT PRIMARY KEY'
          : 'id TEXT';
    mockEngine.raw!.exec(`CREATE TABLE ${t} (${cols})`);
  }
  // Parents first: the wipe list runs children first.
  for (const t of [...LOCAL_WIPE_TABLES].reverse()) {
    mockEngine.raw!.exec(
      t === FILE_TABLE
        ? `INSERT INTO ${t} (id, event_id) VALUES ('previous-account', 'previous-account')`
        : `INSERT INTO ${t} (id) VALUES ('previous-account')`,
    );
  }
});

afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

describe('instance 1: a transaction open at sign-out cannot take the wipe down with it', () => {
  it('a pull whose transaction then throws: the rollback restores nothing', async () => {
    let fail!: (e: Error) => void;
    const held = new Promise<void>((_, reject) => (fail = reject));
    const pull = getDb().withTransactionAsync(async () => {
      await getDb().runAsync(`INSERT INTO diet_trial_foods (id) VALUES ('mid-pull')`);
      await held; // a statement issued before the sign-out, about to throw
    });
    const wipe = clearLocalData();
    // Long enough for an unsealed wipe to have run every delete inside the open transaction.
    await tick();
    fail(new Error('SQLITE_CONSTRAINT'));
    await expect(pull).rejects.toThrow('SQLITE_CONSTRAINT');
    await expect(wipe).resolves.toBeUndefined();
    expect(countAll()).toBe(0);
    // And the order that makes it so: no delete ran before the transaction had ended.
    const firstDelete = mockEngine.log.findIndex((s) => /^DELETE FROM/.test(s));
    expect(mockEngine.log.indexOf('ROLLBACK')).toBeGreaterThan(-1);
    expect(firstDelete).toBeGreaterThan(mockEngine.log.indexOf('ROLLBACK'));
  });

  it('an owner write that saves two rows together and then commits: both are wiped', async () => {
    let finish!: () => void;
    const held = new Promise<void>((resolve) => (finish = resolve));
    const write = getDb().withTransactionAsync(async () => {
      await getDb().runAsync(`INSERT INTO events (id) VALUES ('meal-event')`);
      await held;
      await getDb().runAsync(`INSERT INTO meals (id) VALUES ('meal')`);
    });
    const wipe = clearLocalData();
    await tick();
    finish();
    await Promise.all([write, wipe]);
    expect(countAll()).toBe(0);
    expect(mockEngine.log.findIndex((s) => /^DELETE FROM/.test(s))).toBeGreaterThan(
      mockEngine.log.indexOf('COMMIT'),
    );
  });

  it('a transaction that starts while the wipe runs is held until the wipe has finished', async () => {
    const wipe = clearLocalData();
    const late = getDb().withTransactionAsync(async () => undefined);
    await Promise.all([wipe, late]);
    const lastWipeStatement = mockEngine.log.reduce(
      (at, s, i) => (/^(DELETE FROM|SELECT EXISTS)/.test(s) ? i : at),
      -1,
    );
    // The LAST begin: the first is the wipe's own probe that no transaction is open.
    expect(mockEngine.log.lastIndexOf('BEGIN')).toBeGreaterThan(lastWipeStatement);
  });
});

// CUL-2955: transactions wait their turn, so one can be waiting when a sign-out begins. It was
// called before the write fence went up, so nothing but the queue itself can refuse it.
describe('a save still waiting its turn when the wipe begins', () => {
  it('is refused and writes nothing after the wipe', async () => {
    let finish!: () => void;
    const held = new Promise<void>((resolve) => (finish = resolve));
    const open = getDb().withTransactionAsync(async () => {
      await getDb().runAsync(`INSERT INTO events (id) VALUES ('open')`);
      await held;
    });
    const task = jest.fn(async () => {
      await getDb().runAsync(`INSERT INTO meals (id) VALUES ('waiting')`);
    });
    const waiting = getDb().withTransactionAsync(task).catch((e: unknown) => e);
    const wipe = clearLocalData();
    await tick();
    finish();
    await Promise.all([open, wipe]);
    expect(await waiting).toBeInstanceOf(SignOutWriteRefusedError);
    expect(task).not.toHaveBeenCalled();
    expect(countAll()).toBe(0);
    // The line is clear: the next account's save runs.
    await expect(getDb().withTransactionAsync(async () => undefined)).resolves.toBeUndefined();
  });

  it('two of them: the second only wakes once the wipe is over, and is refused all the same', async () => {
    let finish!: () => void;
    const held = new Promise<void>((resolve) => (finish = resolve));
    const open = getDb().withTransactionAsync(() => held);
    const waiting = ['first', 'second'].map((id) =>
      getDb()
        .withTransactionAsync(async () => {
          await getDb().runAsync(`INSERT INTO meals (id) VALUES ('${id}')`);
        })
        .catch((e: unknown) => e));
    const wipe = clearLocalData();
    finish();
    await Promise.all([open, wipe]);
    for (const outcome of await Promise.all(waiting)) expect(outcome).toBeInstanceOf(SignOutWriteRefusedError);
    expect(countAll()).toBe(0);
  });

  it('two saves called while the wipe runs are both held, and then take turns', async () => {
    const wipe = clearLocalData();
    const two = Promise.all(['a', 'b'].map((id) =>
      getDb().withTransactionAsync(async () => {
        await getDb().runAsync(`INSERT INTO meals (id) VALUES ('${id}')`);
        await tick(5);
      })));
    await wipe;
    await expect(two).resolves.toBeDefined();
    expect(countAll()).toBe(2);
  });
});

describe('instance 2: the wipe does not depend on its own order', () => {
  it('a write that lands after the wipe has begun deleting is wiped too, even in a table already read back as empty', async () => {
    const [first, second, , trigger] = LOCAL_WIPE_TABLES;
    let landed = 0;
    mockEngine.afterExec = (sql) => {
      // Pass 1: an in-flight write lands behind a delete, in a table ALREADY cleared.
      if (landed === 0 && sql === `DELETE FROM ${trigger}`) {
        landed = 1;
        mockEngine.raw!.exec(`INSERT INTO ${first} (id) VALUES ('in-flight')`);
      } else if (landed === 1 && sql === `DELETE FROM ${first}`) {
        // Pass 2 is clearing it; another lands in a table pass 1 CONFIRMED empty. Only a
        // read-back of every table, not just the ones still held, can see this one.
        landed = 2;
        mockEngine.raw!.exec(`INSERT INTO ${second} (id) VALUES ('in-flight-2')`);
      }
    };
    await clearLocalData();
    expect(landed).toBe(2);
    expect(countAll()).toBe(0);
  });

  it('a photo row that lands after the file walk loses its file with its row', async () => {
    // The walk over `local_uri` runs once, before the deletes. A row landing after it used to
    // be deleted by the row pass with its file left on disk, where nothing could find it.
    const before = LOCAL_WIPE_TABLES[LOCAL_WIPE_TABLES.indexOf(FILE_TABLE) - 1];
    mockEngine.raw!.exec(`UPDATE ${FILE_TABLE} SET local_uri = 'file:///docs/known.jpg'`);
    mockEngine.afterExec = (sql) => {
      if (sql === `DELETE FROM ${before}`) {
        mockEngine.raw!.exec(`INSERT INTO ${FILE_TABLE} (id, local_uri) VALUES ('late', 'file:///docs/late.jpg')`);
      }
    };
    await clearLocalData();
    expect(mockDeletedFiles).toEqual(expect.arrayContaining(['file:///docs/known.jpg', 'file:///docs/late.jpg']));
    expect(countAll()).toBe(0);
  });

  it('a photo row that lands after its own table was cleared is not lost to its parent’s cascade', async () => {
    // It lands between `DELETE FROM event_attachments` and `DELETE FROM events`. With foreign
    // keys on, the events delete cascaded the row away: no statement returned its path, every
    // table read back empty, and the photo stayed on disk with nothing naming it.
    mockEngine.afterExec = (sql) => {
      if (deletesOf(FILE_TABLE).test(sql) && mockDeletedFiles.length === 0) {
        mockEngine.raw!.exec(
          `INSERT INTO ${FILE_TABLE} (id, local_uri, event_id) VALUES ('late', 'file:///docs/cascade.jpg', 'previous-account')`,
        );
      }
    };
    await clearLocalData();
    expect(mockDeletedFiles).toContain('file:///docs/cascade.jpg');
    expect(countAll()).toBe(0);
  });

  it('a photo row that lands after its parent is gone is taken too, not refused with its file already copied', async () => {
    let landed = false;
    mockEngine.afterExec = (sql) => {
      if (!landed && sql === 'DELETE FROM events') {
        landed = true;
        mockEngine.raw!.exec(
          `INSERT INTO ${FILE_TABLE} (id, local_uri, event_id) VALUES ('orphan', 'file:///docs/orphan.jpg', 'previous-account')`,
        );
      }
    };
    await clearLocalData();
    expect(landed).toBe(true);
    expect(mockDeletedFiles).toContain('file:///docs/orphan.jpg');
    expect(countAll()).toBe(0);
  });

  it('foreign keys are back on when the wipe ends, whether it confirmed or threw', async () => {
    const foreignKeys = () => (mockEngine.raw!.prepare('PRAGMA foreign_keys').get() as { foreign_keys: number }).foreign_keys;
    await clearLocalData();
    expect(foreignKeys()).toBe(1);
    const stuck = LOCAL_WIPE_TABLES[5];
    mockEngine.afterExec = (sql) => {
      if (sql === `DELETE FROM ${stuck}`) mockEngine.raw!.exec(`INSERT INTO ${stuck} (id) VALUES ('x')`);
    };
    await expect(clearLocalData()).rejects.toBeInstanceOf(LocalWipeUnconfirmedError);
    expect(foreignKeys()).toBe(1);
  });

  it('confirms: every table is read back after the last delete', async () => {
    await clearLocalData();
    const lastDelete = mockEngine.log.reduce((at, s, i) => (/^DELETE FROM/.test(s) ? i : at), -1);
    const readBack = mockEngine.log.slice(lastDelete + 1);
    expect(mockEngine.log.some((q) => deletesOf(FILE_TABLE).test(q))).toBe(true);
    for (const t of LOCAL_WIPE_TABLES) {
      expect(readBack).toContain(`SELECT EXISTS (SELECT 1 FROM ${t}) AS held`);
    }
  });

  it('a table that will not empty makes the wipe throw, naming the table and no row', async () => {
    const stuck = LOCAL_WIPE_TABLES[5];
    mockEngine.afterExec = (sql) => {
      if (sql === `DELETE FROM ${stuck}`) mockEngine.raw!.exec(`INSERT INTO ${stuck} (id) VALUES ('secret-row-id')`);
    };
    const error: unknown = await clearLocalData().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(LocalWipeUnconfirmedError);
    expect((error as LocalWipeUnconfirmedError).tables).toEqual([stuck]);
    expect((error as Error).message).not.toContain('secret-row-id');
    // Three passes, and every other table is still empty.
    expect(mockEngine.log.filter((s) => s === `DELETE FROM ${stuck}`)).toHaveLength(3);
    expect(countAll()).toBe(1);
  });

  it('a table that cannot be read back is not confirmed', async () => {
    const gone = LOCAL_WIPE_TABLES[7];
    mockEngine.raw!.exec(`DROP TABLE ${gone}`);
    const error: unknown = await clearLocalData().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(LocalWipeUnconfirmedError);
    expect((error as LocalWipeUnconfirmedError).tables).toEqual([gone]);
  });

  it('a wipe that failed releases the gate: the next transaction and the next wipe both run', async () => {
    const stuck = LOCAL_WIPE_TABLES[5];
    mockEngine.afterExec = (sql) => {
      if (sql === `DELETE FROM ${stuck}`) mockEngine.raw!.exec(`INSERT INTO ${stuck} (id) VALUES ('x')`);
    };
    await expect(clearLocalData()).rejects.toBeInstanceOf(LocalWipeUnconfirmedError);
    mockEngine.afterExec = null;
    await expect(getDb().withTransactionAsync(async () => undefined)).resolves.toBeUndefined();
    await expect(clearLocalData()).resolves.toBeUndefined();
    expect(countAll()).toBe(0);
  });
});

// LAST in the file on purpose: its transaction never ends, so it stays open on the shared
// connection for every wipe that would follow it.
describe('ruling A: a stuck transaction', () => {
  it('a transaction that never ends does not stop the sign-out, and cannot undo it afterwards', async () => {
    jest.useFakeTimers();
    const warn = console.warn as jest.Mock;
    void getDb()
      .withTransactionAsync(async () => {
        await getDb().runAsync(`INSERT INTO meals (id) VALUES ('stuck-write')`);
        await new Promise<void>(() => undefined);
      })
      .catch(() => undefined);
    const wipe = clearLocalData();
    await jest.advanceTimersByTimeAsync(WIPE_TRANSACTION_WAIT_MS - 1);
    expect(mockEngine.log.some((s) => /^DELETE FROM/.test(s))).toBe(false);
    await jest.advanceTimersByTimeAsync(1);
    await wipe;
    expect(warn.mock.calls.some(([m]) => /still open after/.test(String(m)))).toBe(true);
    // The stuck transaction was ended BEFORE the first delete, so the deletes are durable...
    const rollback = mockEngine.log.indexOf('ROLLBACK');
    expect(rollback).toBeGreaterThan(-1);
    expect(mockEngine.log.findIndex((s) => /^DELETE FROM/.test(s))).toBeGreaterThan(rollback);
    // ...and the next account's first transaction neither fails nor brings the rows back.
    jest.useRealTimers();
    await expect(
      getDb().withTransactionAsync(async () => {
        await getDb().getAllAsync('SELECT 1');
      }),
    ).resolves.toBeUndefined();
    expect(countAll()).toBe(0);
  });
});
