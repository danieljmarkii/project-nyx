// CUL-2956: a save that starts after sign-out began leaves no row and no file behind.
//
// CUL-2953's seal holds a transaction that starts while the wipe runs and releases it when the
// wipe has finished, so the held save committed AFTER the wipe's last read-back and stayed on
// the phone. Driven over a REAL engine (node:sqlite) through the same adapter as
// `db.wipeSeal.test.ts`, in the order `wipeLocalSession` runs it: raise the fence, fence the
// connection, wipe, lower the fence.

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

jest.mock('./transientFiles', () => ({ clearTransientFiles: () => undefined }));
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

import { clearLocalData, getDb, STUCK_TRANSACTION_LOOKS, TRANSACTION_TURN_WAIT_MS } from './db';
import { LOCAL_WIPE_TABLES } from './hydration';
import {
  fenceConnection,
  isSignOutWriteFenceUp,
  lowerSignOutWriteFence,
  raiseSignOutWriteFence,
  SignOutWriteRefusedError,
} from './signOutWriteFence';


/** The one table given a `local_uri` column here, so the wipe derives it as file-bearing. */
const FILE_TABLE = 'event_attachments';

const countAll = (): number =>
  LOCAL_WIPE_TABLES.reduce(
    (n, t) => n + (mockEngine.raw!.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n,
    0,
  );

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
  // Every test lowers what it raised; this keeps one failure from fencing the next test.
  while (isSignOutWriteFenceUp()) lowerSignOutWriteFence();
});

/** The fence as `wipeLocalSession` takes it, before its first await. */
function beginSignOut(): void {
  raiseSignOutWriteFence();
  fenceConnection(getDb());
}

/** An owner's photo save: the event and its attachment row, together, as the log sheet writes. */
function savePhoto(id: string): Promise<void> {
  return getDb().withTransactionAsync(async () => {
    await getDb().runAsync(`INSERT INTO events (id) VALUES ('${id}')`);
    await getDb().runAsync(
      `INSERT INTO ${FILE_TABLE} (id, local_uri, event_id) VALUES ('${id}-photo', 'file:///docs/${id}.jpg', '${id}')`,
    );
  });
}

const lastReadBack = (): number =>
  mockEngine.log.reduce((at, s, i) => (/^SELECT EXISTS/.test(s) ? i : at), -1);

describe('a save that starts after sign-out began', () => {
  it('a save released after the wipe’s last read-back: no row lands', async () => {
    beginSignOut();
    const wipe = clearLocalData();
    // Started while the wipe runs: the seal would hold it and release it after the read-back.
    const late = savePhoto('late').catch((e: unknown) => e);
    await wipe;
    const readBackEnded = lastReadBack();
    const outcome = await late;
    lowerSignOutWriteFence();
    // Nothing is left on the phone (unfenced, the event and its photo row are both here)...
    expect(countAll()).toBe(0);
    // ...because nothing the save would have written reached the engine after the read-back.
    expect(mockEngine.log.slice(readBackEnded + 1).filter((s) => /^INSERT/.test(s))).toEqual([]);
    expect(outcome).toBeInstanceOf(SignOutWriteRefusedError);
  });

  it('a plain statement issued after the last read-back is refused too', async () => {
    beginSignOut();
    await clearLocalData();
    const outcome = await getDb()
      .runAsync(`INSERT INTO meals (id) VALUES ('after-read-back')`)
      .catch((e: unknown) => e);
    lowerSignOutWriteFence();
    expect(outcome).toBeInstanceOf(SignOutWriteRefusedError);
    expect(countAll()).toBe(0);
  });

  it('a transaction open before sign-out whose next statement comes after it is ended, not left to land', async () => {
    let resume!: () => void;
    const gap = new Promise<void>((r) => (resume = r));
    const open = getDb()
      .withTransactionAsync(async () => {
        await getDb().runAsync(`INSERT INTO events (id) VALUES ('half-saved')`);
        await gap; // the owner's second row, still to come when the sign-out begins
        await getDb().runAsync(`INSERT INTO meals (id) VALUES ('half-saved-meal')`);
      })
      .catch((e: unknown) => e);
    beginSignOut();
    const wipe = clearLocalData();
    resume();
    expect(await open).toBeInstanceOf(SignOutWriteRefusedError);
    await wipe;
    lowerSignOutWriteFence();
    expect(countAll()).toBe(0);
  });
});

describe('a save called before sign-out that is still waiting its turn (CUL-2955)', () => {
  it('passed the fence at the call, and is still refused: nothing lands once the fence is down', async () => {
    fenceConnection(getDb());
    let finish!: () => void;
    const held = new Promise<void>((r) => (finish = r));
    const open = getDb().withTransactionAsync(() => held);
    const waiting = savePhoto('waiting').catch((e: unknown) => e);
    beginSignOut();
    const wipe = clearLocalData();
    finish();
    await open;
    await wipe;
    lowerSignOutWriteFence();
    expect(await waiting).toBeInstanceOf(SignOutWriteRefusedError);
    expect(countAll()).toBe(0);
  });
});

describe('a stuck save the queue already ended, that comes back during a sign-out (CUL-2955)', () => {
  afterEach(() => jest.useRealTimers());

  it('is still waited for, so its late write meets the fence and is not left behind', async () => {
    jest.useFakeTimers();
    fenceConnection(getDb());
    let revive!: () => void;
    const held = new Promise<void>((r) => (revive = r));
    let late: unknown = 'never ran';
    void getDb()
      .withTransactionAsync(async () => {
        await held;
        late = await getDb().runAsync(`INSERT INTO meals (id) VALUES ('late')`).catch((e: unknown) => e);
        if (late instanceof Error) throw late;
      })
      .catch(() => undefined);
    await jest.advanceTimersByTimeAsync(STUCK_TRANSACTION_LOOKS * TRANSACTION_TURN_WAIT_MS);
    beginSignOut();
    let wiped = false;
    const wipe = clearLocalData().then(() => { wiped = true; lowerSignOutWriteFence(); });
    await jest.advanceTimersByTimeAsync(1000);
    expect(wiped).toBe(false);
    revive();
    await jest.advanceTimersByTimeAsync(1); // no ceiling to sit out once the task is over
    await wipe;
    expect(late).toBeInstanceOf(SignOutWriteRefusedError);
    expect(countAll()).toBe(0);
  });
});

describe('the wipe itself is never fenced out', () => {
  it('with the fence up, the real wipe still empties every table and confirms', async () => {
    beginSignOut();
    expect(countAll()).toBe(LOCAL_WIPE_TABLES.length);
    await expect(clearLocalData()).resolves.toBeUndefined();
    lowerSignOutWriteFence();
    expect(countAll()).toBe(0);
  });
});

describe('the fence is only up while a sign-out is under way', () => {
  it('down, writes land as before; up, they are refused; overlapping sign-outs keep it up until both end', async () => {
    fenceConnection(getDb());
    await savePhoto('before');
    expect(countAll()).toBe(LOCAL_WIPE_TABLES.length + 2);
    raiseSignOutWriteFence();
    raiseSignOutWriteFence(); // the recovery reconcile and SIGNED_OUT, overlapping
    lowerSignOutWriteFence();
    await expect(savePhoto('overlap')).rejects.toBeInstanceOf(SignOutWriteRefusedError);
    lowerSignOutWriteFence();
    await expect(savePhoto('after')).resolves.toBeUndefined();
    // Never below zero: an extra lower does not leave the next raise ineffective.
    lowerSignOutWriteFence();
    raiseSignOutWriteFence();
    expect(isSignOutWriteFenceUp()).toBe(true);
  });

  it('wrapping the connection twice is one wrap', async () => {
    fenceConnection(getDb());
    const once = getDb().runAsync;
    fenceConnection(getDb());
    expect(getDb().runAsync).toBe(once);
  });
});
