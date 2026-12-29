// The read's copy on the phone (History v2 §5.3, HV-5 / CUL-1162), on a REAL SQLite
// engine built from the production DDL (`BASE_SCHEMA_SQL`), because every promise this
// module makes lives in SQL: the four-column table, the upsert whose WHERE decides last
// write wins on parsed instants (C-40), and the pull whose watermark only moves when a
// count proves it complete (C-42). A mocked database would pass all of them over a typo.
// The pull's own promise, that no row it misses can sort behind the watermark, is driven
// against a table that CHANGES between pages (the reviews on #912).
// node:sqlite, require()'d to stay off the babel/jest-expo path (the monthReads
// precedent).

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { DatabaseSync } = require('node:sqlite');

interface Db {
  exec(sql: string): void;
  prepare(sql: string): {
    all(...a: unknown[]): Record<string, unknown>[];
    get(...a: unknown[]): Record<string, unknown> | undefined;
    run(...a: unknown[]): unknown;
  };
}

let mockDb: Db;
const mockAdapter = {
  getAllAsync: async <T,>(sql: string, params: unknown[] = []) => mockDb.prepare(sql).all(...params) as T[],
  getFirstAsync: async <T,>(sql: string, params: unknown[] = []) => (mockDb.prepare(sql).get(...params) ?? null) as T | null,
  runAsync: async (sql: string, params: unknown[] = []) => ({
    changes: Number((mockDb.prepare(sql).run(...params) as { changes: number | bigint }).changes),
  }),
};
jest.mock('./db', () => ({
  getDb: () => mockAdapter,
  // The two watermark helpers, over the same table the production pair writes. Re-typed
  // because `lib/db.ts` imports expo-sqlite, which jest cannot load; neither is under test.
  getWatermark: async (table: string) =>
    (mockDb.prepare('SELECT watermark FROM sync_watermarks WHERE table_name = ?').get(table) as { watermark: string } | undefined)
      ?.watermark ?? null,
  setWatermark: async (table: string, value: string) => {
    mockDb
      .prepare(
        `INSERT INTO sync_watermarks (table_name, watermark) VALUES (?, ?)
         ON CONFLICT(table_name) DO UPDATE SET watermark = excluded.watermark`,
      )
      .run(table, value);
  },
}));

// CUL-1105: the writer arms a Signal rebuild per pet whose settled read moved the copy.
// Counted here; lib/signal.ts loads the network client and the sync fabric.
const mockRegen = jest.fn();
jest.mock('./signal', () => ({ triggerSignalRegenDebounced: (petId: string) => mockRegen(petId) }));

// ── A fake PostgREST over `event_ai_analysis` ─────────────────────────────────
// It honours the calls a pull can make (select with an exact head count, gte, gt, eq,
// the keyset `or`, order, limit, range, maybeSingle), compares instants to the
// MICROSECOND as Postgres does (a JS Date stops at the millisecond), PROJECTS each row
// onto the columns asked for, and can cap a page below the size asked (the server's
// `max-rows`), fail a call, hold a page until a test releases it, change the table
// between pages, or ignore the cursor. It still speaks offsets (`range`) on purpose: the
// offset pull this module replaced can be run against these tests, and fails them.
interface ServerRow {
  event_id: string;
  status: string;
  recommendation: string | null;
  updated_at: string;
  read_text?: string | null;
  dismissed_at?: string | null;
  // Migration 075's stamps. The read stamps travel to the phone; the payload stamps
  // (model_id, prompt_hash) must not.
  photo_set_key?: unknown;
  rule_version?: unknown;
  engine_flags?: unknown;
  model_id?: string | null;
  prompt_hash?: string | null;
  contextual_flags?: unknown;
  visual_flags?: unknown;
  blood_present?: unknown;
  stool_blood_present?: unknown;
  foreign_material_present?: unknown;
}
interface Query {
  cols: string;
  head: boolean;
  gte: string | null;
  gt: [string, string][];
  eq: string | null;
  or: string | null;
  order: string[];
  limit: number | null;
  range: [number, number] | null;
}
let mockServer: ServerRow[] = [];
let mockMaxRows = Number.POSITIVE_INFINITY;
let mockFail: (q: Query) => string | null = () => null;
let mockHold: ((q: Query) => Promise<void> | null) | null = null;
/** Runs before the Nth list request (1-based) is answered: the table changing between
 *  pages, while the app sat suspended or another device wrote. */
let mockBeforePage: ((n: number) => void) | null = null;
/** The Nth list request answers `[]` with no error, however many rows remain: the
 *  "data:[] under load" answer `reconcileDeletedMeals` documents. */
let mockEmptyPage: number | null = null;
/** A server that drops the keyset filter and answers from the top again. */
let mockIgnoreCursor = false;
let mockPagesServed = 0;
const mockQueries: Query[] = [];
/** The wall clock the pull times itself by; a test that suspends the app moves it. */
let mockNow = Date.parse('2026-09-25T09:30:00Z');

/** A list read: what the pull pages through (not the count, not a read by id). */
const isPage = (q: Query) => !q.head && q.eq === null;

/** An instant in microseconds since the epoch: exact in a double until the year 2255. */
function mockMicros(ts: string): number {
  const m = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,6}))?(Z|[+-]\d{2}:\d{2})$/.exec(ts);
  if (!m) throw new Error(`fake PostgREST: not a timestamptz: ${ts}`);
  return Date.parse(`${m[1]}${m[3]}`) * 1000 + Number((m[2] ?? '').padEnd(6, '0'));
}
const KEYSET = /^updated_at\.gt\.([^,()]+),and\(updated_at\.eq\.([^,()]+),event_id\.gt\.([^,()]+)\)$/;
function mockAfterCursor(filter: string): (r: ServerRow) => boolean {
  const m = KEYSET.exec(filter);
  if (!m || m[1] !== m[2]) throw new Error(`fake PostgREST: unexpected or() filter: ${filter}`);
  const at = mockMicros(m[1]);
  const id = m[3];
  return (r) => mockMicros(r.updated_at) > at || (mockMicros(r.updated_at) === at && r.event_id > id);
}
function mockCompare(a: ServerRow, b: ServerRow, order: string[]): number {
  for (const col of order) {
    const c =
      col === 'updated_at'
        ? mockMicros(a.updated_at) - mockMicros(b.updated_at)
        : a.event_id < b.event_id
          ? -1
          : a.event_id > b.event_id
            ? 1
            : 0;
    if (c !== 0) return c;
  }
  return 0;
}

function mockAnswer(q: Query, pageNo: number | null): { data: unknown; error: { message: string } | null; count?: number | null } {
  const failure = mockFail(q);
  if (failure) return { data: null, error: { message: failure }, count: null };
  let rows = mockServer.filter((r) => (q.gte ? mockMicros(r.updated_at) >= mockMicros(q.gte) : true));
  for (const [col, v] of q.gt) {
    rows = rows.filter((r) => (col === 'updated_at' ? mockMicros(r.updated_at) > mockMicros(v) : r.event_id > v));
  }
  if (q.eq) rows = rows.filter((r) => r.event_id === q.eq);
  if (q.head) return { data: null, error: null, count: rows.length };
  if (pageNo !== null && pageNo === mockEmptyPage) return { data: [], error: null };
  if (q.or && !mockIgnoreCursor) rows = rows.filter(mockAfterCursor(q.or));
  rows = [...rows].sort((a, b) => mockCompare(a, b, q.order));
  if (q.range) rows = rows.slice(q.range[0], q.range[1] + 1);
  if (q.limit !== null) rows = rows.slice(0, q.limit);
  if (pageNo !== null) rows = rows.slice(0, mockMaxRows);
  const cols = q.cols.split(',').map((c) => c.trim());
  const projected = rows.map((r) => Object.fromEntries(cols.map((c) => [c, (r as unknown as Record<string, unknown>)[c]])));
  return { data: projected, error: null };
}

jest.mock('./supabase', () => ({
  supabase: {
    from: (table: string) => {
      if (table !== 'event_ai_analysis') throw new Error(`unexpected table ${table}`);
      const q: Query = { cols: '', head: false, gte: null, gt: [], eq: null, or: null, order: [], limit: null, range: null };
      const run = async () => {
        const pageNo = isPage(q) ? ++mockPagesServed : null;
        if (pageNo !== null) mockBeforePage?.(pageNo);
        // Snapshot the answer when the request is MADE, then hold it if asked: the
        // interleaving test needs a page that left the server before a newer write.
        const answer = mockAnswer(q, pageNo);
        mockQueries.push({ ...q, gt: [...q.gt], order: [...q.order] });
        const held = mockHold?.(q);
        if (held) await held;
        return answer;
      };
      const b: Record<string, unknown> = {
        select: (cols: string, opts?: { count?: string; head?: boolean }) => {
          q.cols = cols;
          q.head = !!opts?.head && opts?.count === 'exact';
          return b;
        },
        gte: (_c: string, v: string) => ((q.gte = v), b),
        gt: (c: string, v: string) => (q.gt.push([c, v]), b),
        or: (f: string) => ((q.or = f), b),
        order: (c: string, opts?: { ascending?: boolean }) => {
          if (opts?.ascending === false) throw new Error('fake PostgREST: the pull never reads descending');
          q.order.push(c);
          return b;
        },
        limit: (n: number) => ((q.limit = n), b),
        range: (f: number, t: number) => ((q.range = [f, t]), b),
        eq: (_c: string, v: string) => ((q.eq = v), b),
        maybeSingle: async () => {
          const res = await run();
          const data = Array.isArray(res.data) ? (res.data[0] ?? null) : null;
          return { data: res.error ? null : data, error: res.error };
        },
        then: (onOk: (v: unknown) => unknown, onErr?: (e: unknown) => unknown) => run().then(onOk, onErr),
      };
      return b;
    },
  },
}));

import { BASE_SCHEMA_SQL } from './localSchema';
import { HYDRATE_WATERMARK_OVERLAP_MS } from './hydration';
import {
  READ_COPY_COLUMNS,
  READ_COPY_REASON_COLUMNS,
  READ_COPY_PAGE,
  READ_COPY_PULL_BUDGET_MS,
  READ_COPY_WATERMARK_KEY,
  keysetAfter,
  photoSetStaleOf,
  pullReadCopies,
  pullReadCopyFor,
  readCopies,
  readPetSeamReads,
  readNearBuild,
  writeCopies,
} from './readCopy';
import { newSinceLineOf } from './ruleSeam';
import { usePetStore } from '../store/petStore';

const never = () => false;

function copyRows(): Record<string, unknown>[] {
  return mockDb.prepare('SELECT event_id, status, recommendation, updated_at FROM event_ai_verdicts ORDER BY event_id').all();
}
function copyOf(id: string): Record<string, unknown> | undefined {
  return mockDb.prepare('SELECT event_id, status, recommendation, updated_at FROM event_ai_verdicts WHERE event_id = ?').get(id);
}
function watermark(): string | null {
  return (
    (mockDb.prepare('SELECT watermark FROM sync_watermarks WHERE table_name = ?').get(READ_COPY_WATERMARK_KEY) as
      | { watermark: string }
      | undefined)?.watermark ?? null
  );
}
const row = (event_id: string, updated_at: string, recommendation: string | null = 'monitor', status = 'completed'): ServerRow => ({
  event_id,
  status,
  recommendation,
  updated_at,
  // What the server row also holds, and the copy must never take.
  read_text: 'Streaks of red in tonight’s photo are worth a call.',
  dismissed_at: '2026-09-20T08:00:00+00:00',
  model_id: 'claude-sonnet-4-6',
  prompt_hash: 'f'.repeat(64),
});

let nowSpy: jest.SpyInstance<number, []>;
beforeEach(() => {
  mockNow = Date.parse('2026-09-25T09:30:00Z');
  nowSpy = jest.spyOn(Date, 'now').mockImplementation(() => mockNow);
});
afterEach(() => {
  nowSpy.mockRestore();
});

beforeEach(() => {
  mockDb = new DatabaseSync(':memory:') as Db;
  mockDb.exec(BASE_SCHEMA_SQL);
  mockServer = [];
  mockMaxRows = Number.POSITIVE_INFINITY;
  mockFail = () => null;
  mockHold = null;
  mockBeforePage = null;
  mockEmptyPage = null;
  mockIgnoreCursor = false;
  mockPagesServed = 0;
  mockQueries.length = 0;
});

// Seven columns until EN-3 (CUL-1133) added the tier and CUL-2678 the five reasons; the name
// stays so the history reads.
const SEVEN = [
  'event_id', 'status', 'recommendation', 'updated_at', 'photo_set_key', 'rule_version', 'engine_flags', 'tier',
  'contextual_flags', 'visual_flags', 'blood_present', 'stool_blood_present', 'foreign_material_present',
];

describe('what the phone keeps: seven columns, never the words, the hide or the payload stamps', () => {
  it('the real DDL builds exactly the seven columns', () => {
    const cols = (mockDb.prepare('PRAGMA table_info(event_ai_verdicts)').all() as { name: string }[]).map((c) => c.name);
    expect(cols).toEqual(SEVEN);
  });

  it('the module asks the server for exactly those seven, in every request it makes', async () => {
    expect(READ_COPY_COLUMNS.split(',').map((c) => c.trim())).toEqual(SEVEN);
    mockServer = [row('a', '2026-09-24T10:00:00+00:00')];
    await pullReadCopies(mockAdapter, never);
    await pullReadCopyFor(mockAdapter, 'a', never);
    const rowReads = mockQueries.filter((q) => !q.head);
    expect(rowReads.length).toBeGreaterThanOrEqual(2);
    for (const q of rowReads) expect(q.cols).toBe(READ_COPY_COLUMNS);
    // The count asks for the key alone.
    for (const q of mockQueries.filter((x) => x.head)) expect(q.cols).toBe('event_id');
  });

  it('a server row carrying the words, the hide and the payload stamps lands as the seven columns only', async () => {
    mockServer = [row('a', '2026-09-24T10:00:00+00:00', 'worth_a_call')];
    await pullReadCopies(mockAdapter, never);
    expect(mockDb.prepare('SELECT * FROM event_ai_verdicts').all()).toEqual([
      {
        event_id: 'a',
        status: 'completed',
        recommendation: 'worth_a_call',
        updated_at: '2026-09-24T10:00:00+00:00',
        photo_set_key: null,
        rule_version: null,
        engine_flags: null,
        tier: null,
        contextual_flags: null,
        visual_flags: null,
        blood_present: null,
        stool_blood_present: null,
        foreign_material_present: null,
      },
    ]);
  });
});

describe('readCopies — local only', () => {
  it('returns the rows asked for, by id; an id with no row is absent', async () => {
    await writeCopies(mockAdapter, [row('a', '2026-09-24T10:00:00+00:00', 'worth_a_call'), row('b', '2026-09-24T10:00:00+00:00')], never);
    const got = await readCopies(['a', 'missing']);
    expect([...got.keys()]).toEqual(['a']);
    expect(got.get('a')).toMatchObject({ status: 'completed', recommendation: 'worth_a_call' });
  });

  it('reads past SQLite’s parameter budget in chunks, and asks nothing for nothing', async () => {
    const ids = Array.from({ length: 950 }, (_, i) => `e${String(i).padStart(4, '0')}`);
    await writeCopies(mockAdapter, ids.map((id) => row(id, '2026-09-24T10:00:00+00:00')), never);
    expect((await readCopies(ids)).size).toBe(950);
    expect((await readCopies([])).size).toBe(0);
  });
});

describe('writeCopies — the one statement, last write wins on parsed instants (C-40)', () => {
  it('inserts a row the copy does not hold', async () => {
    await writeCopies(mockAdapter, [row('a', '2026-09-24T10:00:00+00:00', 'worth_a_call')], never);
    expect(copyOf('a')).toMatchObject({ recommendation: 'worth_a_call' });
  });

  it('says how many rows it changed: an insert and a newer row count, a refused row does not', async () => {
    expect(await writeCopies(mockAdapter, [row('a', '2026-09-24T10:00:00+00:00', 'monitor')], never)).toBe(1);
    // Older, and the same instant spelled the other way: both refused, neither counted.
    expect(await writeCopies(mockAdapter, [row('a', '2026-09-24T09:00:00+00:00', 'worth_a_call')], never)).toBe(0);
    expect(await writeCopies(mockAdapter, [row('a', '2026-09-24T10:00:00.000Z', 'worth_a_call')], never)).toBe(0);
    expect(
      await writeCopies(mockAdapter, [row('a', '2026-09-24T11:00:00+00:00', 'worth_a_call'), row('b', '2026-09-24T11:00:00+00:00')], never),
    ).toBe(2);
  });

  it('a strictly newer row replaces, across the two spellings of an instant', async () => {
    await writeCopies(mockAdapter, [row('a', '2026-09-24T10:00:00.000Z', 'monitor')], never);
    await writeCopies(mockAdapter, [row('a', '2026-09-24T10:00:01+00:00', 'worth_a_call')], never);
    expect(copyOf('a')).toMatchObject({ recommendation: 'worth_a_call', updated_at: '2026-09-24T10:00:01+00:00' });
  });

  it('an older row never replaces a newer one', async () => {
    await writeCopies(mockAdapter, [row('a', '2026-09-24T10:00:00+00:00', 'worth_a_call')], never);
    await writeCopies(mockAdapter, [row('a', '2026-09-24T09:59:59.999999+00:00', 'monitor', 'failed')], never);
    expect(copyOf('a')).toMatchObject({ recommendation: 'worth_a_call', status: 'completed' });
  });

  it('the same instant spelled the other way is a no-op, where a text compare would rewrite', async () => {
    // As TEXT, '…00.000Z' sorts after '…00+00:00' ('.' 0x2E after '+' 0x2B), so a lexical
    // `>` would call the incoming row newer and replace a row with itself-but-different.
    await writeCopies(mockAdapter, [row('a', '2026-09-24T10:00:00+00:00', 'worth_a_call')], never);
    await writeCopies(mockAdapter, [row('a', '2026-09-24T10:00:00.000Z', 'monitor')], never);
    expect(copyOf('a')).toMatchObject({ recommendation: 'worth_a_call' });
  });

  it('decides by instant where the text order says the opposite', async () => {
    // 12:00+02:00 is 10:00Z; 11:00Z is an hour LATER, though it sorts earlier as text.
    await writeCopies(mockAdapter, [row('a', '2026-09-24T12:00:00+02:00', 'monitor')], never);
    await writeCopies(mockAdapter, [row('a', '2026-09-24T11:00:00Z', 'worth_a_call')], never);
    expect(copyOf('a')).toMatchObject({ recommendation: 'worth_a_call' });
  });

  it('an undated incoming row never replaces; an undated stored row is replaced by a dated one', async () => {
    await writeCopies(mockAdapter, [row('a', '2026-09-24T10:00:00+00:00', 'worth_a_call')], never);
    await writeCopies(mockAdapter, [row('a', 'not-a-date', 'monitor')], never);
    expect(copyOf('a')).toMatchObject({ recommendation: 'worth_a_call' });
    mockDb.prepare("UPDATE event_ai_verdicts SET updated_at = 'garbage' WHERE event_id = 'a'").run();
    await writeCopies(mockAdapter, [row('a', '2026-09-24T09:00:00+00:00', 'monitor')], never);
    expect(copyOf('a')).toMatchObject({ recommendation: 'monitor' });
  });

  it('checks the sign-out epoch before EVERY row, not once before the loop (FR-9)', async () => {
    let calls = 0;
    const staleAfterFirst = () => calls++ >= 1;
    await writeCopies(mockAdapter, [row('a', '2026-09-24T10:00:00+00:00'), row('b', '2026-09-24T10:00:00+00:00')], staleAfterFirst);
    expect(copyRows().map((r) => r.event_id)).toEqual(['a']);
  });

  it('skips a row it cannot key and writes the rest', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      await writeCopies(
        mockAdapter,
        [{ status: 'completed', recommendation: 'worth_a_call', updated_at: '2026-09-24T10:00:00+00:00' }, row('b', '2026-09-24T10:00:00+00:00')],
        never,
      );
      expect(copyRows().map((r) => r.event_id)).toEqual(['b']);
      expect(warn).toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });
});

describe('pullReadCopies — the hydrate step', () => {
  it('a cold start pulls every row through pages a server cap makes short, and sets the watermark', async () => {
    mockServer = Array.from({ length: 7 }, (_, i) => row(`e${i}`, `2026-09-2${i}T10:00:00+00:00`));
    mockMaxRows = 3; // every page comes back short of READ_COPY_PAGE while rows remain
    await pullReadCopies(mockAdapter, never);
    expect(copyRows()).toHaveLength(7);
    expect(watermark()).toBe('2026-09-26T10:00:00+00:00');
    // Each page after the first asks from the last row RECEIVED, in one order, and the
    // pull ends on an EMPTY page, not a short one.
    const pages = mockQueries.filter(isPage);
    expect(pages.map((q) => q.or)).toEqual([
      null,
      keysetAfter({ updated_at: '2026-09-22T10:00:00+00:00', event_id: 'e2' }),
      keysetAfter({ updated_at: '2026-09-25T10:00:00+00:00', event_id: 'e5' }),
      keysetAfter({ updated_at: '2026-09-26T10:00:00+00:00', event_id: 'e6' }),
    ]);
    for (const q of pages) {
      expect(q.order).toEqual(['updated_at', 'event_id']);
      expect(q.range).toBeNull();
    }
    expect(READ_COPY_PAGE).toBeGreaterThan(3);
  });

  it('an incremental pull asks from the watermark less the commit-skew overlap, then from the cursor', async () => {
    mockServer = [row('a', '2026-09-24T10:00:00+00:00')];
    await pullReadCopies(mockAdapter, never);
    mockQueries.length = 0;
    mockServer.push(row('b', '2026-09-25T10:00:00+00:00', 'worth_a_call'));
    await pullReadCopies(mockAdapter, never);
    const floor = new Date(Date.parse('2026-09-24T10:00:00+00:00') - HYDRATE_WATERMARK_OVERLAP_MS).toISOString();
    const [count, first, ...later] = mockQueries;
    expect(count).toMatchObject({ head: true, gte: floor });
    expect(first).toMatchObject({ head: false, gte: floor, or: null });
    expect(later.length).toBeGreaterThan(0);
    for (const q of later) expect(q).toMatchObject({ gte: null, or: keysetAfter({ updated_at: '2026-09-25T10:00:00+00:00', event_id: 'b' }) });
    expect(copyOf('b')).toMatchObject({ recommendation: 'worth_a_call' });
    expect(watermark()).toBe('2026-09-25T10:00:00+00:00');
  });

  it('a tie wider than a page is read to its end before the pull moves on', async () => {
    // One instant for seven rows: a server backfill, or one transaction's rows (NOW() is
    // the transaction's start). A cursor on the instant alone would skip t4 to t7.
    const at = '2026-09-24T10:00:00.123456+00:00';
    mockServer = [
      ...['t1', 't2', 't3', 't4', 't5', 't6', 't7'].map((id) => row(id, at)),
      row('u1', '2026-09-24T11:00:00+00:00', 'worth_a_call'),
    ];
    mockMaxRows = 3;
    await pullReadCopies(mockAdapter, never);
    expect(copyRows()).toHaveLength(8);
    expect(copyOf('u1')).toMatchObject({ recommendation: 'worth_a_call' });
    expect(watermark()).toBe('2026-09-24T11:00:00+00:00');
    // The cursor inside the tie is the server's own string, microseconds and offset
    // intact: re-spelled through a JS Date it would sit before its own row.
    expect(mockQueries.filter(isPage)[1].or).toBe(keysetAfter({ updated_at: at, event_id: 't3' }));
  });

  it('a row deleted behind the cursor and one inserted ahead of it cost the pull nothing', async () => {
    // The code review's trace on #912: under the offset pull this shifted `c` out of view
    // while `f` made the count look whole, and the watermark moved past `c`.
    mockServer = ['a', 'b', 'c', 'd', 'e'].map((id, i) => row(id, `2026-09-24T10:0${i}:00+00:00`));
    mockMaxRows = 2;
    mockBeforePage = (n) => {
      if (n !== 2) return;
      mockServer = mockServer.filter((r) => r.event_id !== 'a'); // its event's cascade
      mockServer.push(row('f', '2026-09-24T10:30:00+00:00', 'worth_a_call')); // a new read lands
    };
    await pullReadCopies(mockAdapter, never);
    for (const id of ['b', 'c', 'd', 'e', 'f']) expect(copyOf(id)).toBeDefined();
    expect(watermark()).toBe('2026-09-24T10:30:00+00:00');
  });

  it('a row the pull already passed, re-read while the app sat suspended, still arrives', async () => {
    // The adversarial pass's F5: `a` is received as monitor, the app is backgrounded for
    // twenty minutes, `a` is re-read to worth_a_call at 09:20 and `e` changes at 09:23,
    // then the pull resumes. The offset pull never came back for `a`, and the watermark it
    // set (09:23, less two minutes) put `a`'s new verdict behind every later pull too.
    mockServer = ['a', 'b', 'c', 'd', 'e'].map((id, i) => row(id, `2026-09-24T09:0${i}:00+00:00`, 'monitor'));
    mockMaxRows = 2;
    mockBeforePage = (n) => {
      if (n !== 2) return;
      mockNow += 20 * 60_000;
      mockServer = mockServer.map((r) =>
        r.event_id === 'a'
          ? row('a', '2026-09-24T09:20:00+00:00', 'worth_a_call')
          : r.event_id === 'e'
            ? row('e', '2026-09-24T09:23:00+00:00', 'monitor')
            : r,
      );
    };
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      await pullReadCopies(mockAdapter, never);
      // The new verdict arrives in the SAME pull: it moved ahead of the cursor.
      expect(copyOf('a')).toMatchObject({ recommendation: 'worth_a_call', updated_at: '2026-09-24T09:20:00+00:00' });
      // A pull that sat suspended past its budget holds the watermark (the next case says
      // why); the next pull, run without a pause, moves it.
      expect(watermark()).toBeNull();
      mockBeforePage = null;
      await pullReadCopies(mockAdapter, never);
      expect(watermark()).toBe('2026-09-24T09:23:00+00:00');
    } finally {
      warn.mockRestore();
    }
  });

  it('commit skew across a long pause: a row behind the cursor is read by the next pull, because the watermark waited', async () => {
    // The second adversarial pass: `x`'s transaction BEGAN at 09:00:59.997 (its
    // updated_at, 3 ms before `b`'s) and COMMITTED just after page 1 was read, so it sits
    // behind the cursor, unseen. The app then sits suspended for three minutes while `e`
    // is written at 09:23. Had the watermark moved to 09:23, every later pull would start
    // at 09:21 and never reach `x`.
    mockServer = [row('a', '2026-09-24T09:00:00+00:00', 'monitor'), row('b', '2026-09-24T09:01:00.000000+00:00', 'monitor')];
    mockBeforePage = (n) => {
      if (n !== 2) return;
      mockServer.push(row('x', '2026-09-24T09:00:59.997000+00:00', 'worth_a_call'));
      mockNow += 3 * 60_000;
      mockServer.push(row('e', '2026-09-24T09:23:00+00:00', 'monitor'));
    };
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      // Every counted row came, and `x` is still unseen: never answered as read (CUL-3437).
      expect(await pullReadCopies(mockAdapter, never)).toBe(false);
      expect(copyOf('x')).toBeUndefined();
      expect(watermark()).toBeNull();
      expect(warn).toHaveBeenCalledWith('[read-copy] the pull outran its time budget; holding the watermark');
      mockBeforePage = null;
      expect(await pullReadCopies(mockAdapter, never)).toBe(true);
      expect(copyOf('x')).toMatchObject({ recommendation: 'worth_a_call' });
      expect(watermark()).toBe('2026-09-24T09:23:00+00:00');
    } finally {
      warn.mockRestore();
    }
  });

  it('the same skew inside the budget is caught by the overlap, and the watermark moves', async () => {
    mockServer = [row('a', '2026-09-24T09:00:00+00:00', 'monitor'), row('b', '2026-09-24T09:01:00.000000+00:00', 'monitor')];
    mockBeforePage = (n) => {
      if (n !== 2) return;
      mockServer.push(row('x', '2026-09-24T09:00:59.997000+00:00', 'worth_a_call'));
      mockNow += READ_COPY_PULL_BUDGET_MS; // exactly the budget: still in it
    };
    await pullReadCopies(mockAdapter, never);
    expect(watermark()).toBe('2026-09-24T09:01:00.000000+00:00');
    mockBeforePage = null;
    await pullReadCopies(mockAdapter, never);
    expect(copyOf('x')).toMatchObject({ recommendation: 'worth_a_call' });
  });

  it('a clock set backwards mid-pull reads as over budget: the watermark waits one cycle', async () => {
    mockServer = [row('a', '2026-09-24T09:00:00+00:00'), row('b', '2026-09-24T09:01:00+00:00')];
    mockBeforePage = (n) => {
      if (n === 2) mockNow -= 60 * 60_000;
    };
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      await pullReadCopies(mockAdapter, never);
      expect(copyRows()).toHaveLength(2);
      expect(watermark()).toBeNull();
    } finally {
      warn.mockRestore();
    }
  });

  it('a pull the count cannot vouch for writes what it has and HOLDS the watermark', async () => {
    mockServer = Array.from({ length: 5 }, (_, i) => row(`e${i}`, `2026-09-2${i}T10:00:00+00:00`));
    mockMaxRows = 2;
    // The second page comes back empty with rows remaining: a spurious end.
    mockEmptyPage = 2;
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      await pullReadCopies(mockAdapter, never);
      expect(copyRows()).toHaveLength(2);
      // The rows it missed all sort after its cursor, so the next pull would reach them
      // from there as well; the count still decides, and it says the pull fell short.
      expect(watermark()).toBeNull();
      expect(warn).toHaveBeenCalledWith('[read-copy] pull incomplete, holding the watermark for the next cycle');
      // The next cycle, answered in full, completes and advances.
      mockEmptyPage = null;
      await pullReadCopies(mockAdapter, never);
      expect(copyRows()).toHaveLength(5);
      expect(watermark()).toBe('2026-09-24T10:00:00+00:00');
    } finally {
      warn.mockRestore();
    }
  });

  it('a server that ignores the cursor cannot keep the pull going', async () => {
    mockServer = [row('a', '2026-09-24T10:00:00+00:00'), row('b', '2026-09-24T10:01:00+00:00')];
    mockIgnoreCursor = true;
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      await pullReadCopies(mockAdapter, never);
      expect(mockQueries.filter(isPage)).toHaveLength(2);
      expect(copyRows()).toHaveLength(2);
      expect(watermark()).toBeNull();
      expect(warn).toHaveBeenCalledWith('[read-copy] a page repeated rows already received; stopping the pull');
    } finally {
      warn.mockRestore();
    }
  });

  it('a failed count or a failed page writes nothing and moves nothing', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      mockServer = [row('a', '2026-09-24T10:00:00+00:00', 'worth_a_call')];
      mockFail = (q) => (q.head ? 'count timed out' : null);
      await pullReadCopies(mockAdapter, never);
      expect(copyRows()).toEqual([]);
      mockFail = (q) => (q.head ? null : 'page failed');
      await pullReadCopies(mockAdapter, never);
      expect(copyRows()).toEqual([]);
      expect(watermark()).toBeNull();
    } finally {
      warn.mockRestore();
    }
  });

  it('a sign-out during the fetch writes nothing and moves nothing (FR-9)', async () => {
    mockServer = [row('a', '2026-09-24T10:00:00+00:00', 'worth_a_call')];
    let signedOut = false;
    mockHold = (q) => (q.head ? null : Promise.resolve().then(() => void (signedOut = true)));
    await pullReadCopies(mockAdapter, () => signedOut);
    expect(copyRows()).toEqual([]);
    expect(watermark()).toBeNull();
  });

  it('a sign-out between pages stops the pull: the previous account’s cursor never leaves the phone', async () => {
    // Privacy's second pass on #912: the next page's filter carries the last event id
    // received, and after a sign-out it would go out under whoever holds the session now.
    mockServer = ['a', 'b', 'c'].map((id, i) => row(id, `2026-09-24T09:0${i}:00+00:00`, 'worth_a_call'));
    mockMaxRows = 1;
    let signedOut = false;
    mockHold = (q) => (isPage(q) && q.or === null ? Promise.resolve().then(() => void (signedOut = true)) : null);
    await pullReadCopies(mockAdapter, () => signedOut);
    expect(mockQueries.filter(isPage)).toHaveLength(1);
    expect(mockQueries.some((q) => q.or !== null)).toBe(false);
    expect(copyRows()).toEqual([]);
    expect(watermark()).toBeNull();
  });

  it('a sign-out after the writes, before the watermark, leaves no watermark behind (FR-9)', async () => {
    // A watermark written after the wipe would outlive it, and the next account's first
    // pull would start from the previous account's place and never see its older reads.
    mockServer = [row('a', '2026-09-24T10:00:00+00:00', 'worth_a_call')];
    let signedOut = false;
    const signsOutAfterWriting = {
      getAllAsync: mockAdapter.getAllAsync,
      runAsync: async (sql: string, params: (string | number | null)[]) => {
        const result = await mockAdapter.runAsync(sql, params);
        signedOut = true;
        return result;
      },
    };
    await pullReadCopies(signsOutAfterWriting, () => signedOut);
    expect(watermark()).toBeNull();
  });

  it('nothing changed since the watermark: no page is asked for', async () => {
    mockServer = [row('a', '2026-09-24T10:00:00+00:00')];
    await pullReadCopies(mockAdapter, never);
    mockServer = [];
    mockQueries.length = 0;
    await pullReadCopies(mockAdapter, never);
    expect(mockQueries.filter(isPage)).toEqual([]);
  });
});

describe('pullReadCopyFor — a read landing on this device', () => {
  it('copies the one row, says it changed the copy, and moves no watermark', async () => {
    mockServer = [row('a', '2026-09-24T10:00:00+00:00', 'worth_a_call', 'completed')];
    await expect(pullReadCopyFor(mockAdapter, 'a', never)).resolves.toBe(1);
    expect(copyOf('a')).toMatchObject({ recommendation: 'worth_a_call' });
    expect(watermark()).toBeNull();
    // The same row again changes nothing, and says so.
    await expect(pullReadCopyFor(mockAdapter, 'a', never)).resolves.toBe(0);
  });

  it('writes nothing when the server errs, holds no row, or the account signed out', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      mockServer = [row('a', '2026-09-24T10:00:00+00:00', 'worth_a_call')];
      mockFail = () => 'network';
      // NULL, never 0: "could not ask" is not "nothing new" (CUL-1198 item 2).
      await expect(pullReadCopyFor(mockAdapter, 'a', never)).resolves.toBeNull();
      mockFail = () => null;
      await expect(pullReadCopyFor(mockAdapter, 'nothing-here', never)).resolves.toBe(0);
      await pullReadCopyFor(mockAdapter, 'a', () => true);
      expect(copyRows()).toEqual([]);
    } finally {
      warn.mockRestore();
    }
  });

  it('a landing and a sync pull interleave, and the newer verdict survives either order', async () => {
    // The pull's page leaves the server holding the OLD verdict, and is held in flight.
    mockServer = [row('a', '2026-09-24T10:00:00+00:00', 'monitor')];
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    mockHold = (q) => (isPage(q) ? gate : null);
    const pulling = pullReadCopies(mockAdapter, never);
    await new Promise((r) => setTimeout(r, 0));
    // Meanwhile the re-read lands: a newer escalation, copied at once.
    mockHold = null;
    mockServer = [row('a', '2026-09-24T10:05:00+00:00', 'worth_a_call')];
    await pullReadCopyFor(mockAdapter, 'a', never);
    // Now the stale page arrives and is written. It must lose.
    release();
    await pulling;
    expect(copyOf('a')).toMatchObject({ recommendation: 'worth_a_call', updated_at: '2026-09-24T10:05:00+00:00' });
  });
});

// ── Engines v3 PR-12 (CUL-1267): the three read stamps ──────────────────────

const A1 = '0a1b2c3d-0000-4000-8000-000000000001';
const A2 = '0a1b2c3d-0000-4000-8000-000000000002';
const A3 = '0a1b2c3d-0000-4000-8000-000000000003';
/** A server row written under the stamps (PR-11a onward). */
const stamped = (
  event_id: string,
  updated_at: string,
  over: Partial<ServerRow> = {},
): ServerRow => ({
  ...row(event_id, updated_at),
  photo_set_key: A1,
  rule_version: 'f1.vomit1',
  engine_flags: [],
  ...over,
});
function stampsOf(id: string): Record<string, unknown> | undefined {
  return mockDb
    .prepare('SELECT photo_set_key, rule_version, engine_flags FROM event_ai_verdicts WHERE event_id = ?')
    .get(id);
}
/** Photos this phone holds for an event, oldest first: each is created a second after the
 *  one before, so the LAST id listed is the one the event shows (EVENT_ATTACHMENT_ORDER).
 *  The attachments' FK to events is not what is under test, so it is off for the insert. */
function holdPhotos(event_id: string, ids: string[]): void {
  mockDb.exec('PRAGMA foreign_keys = OFF');
  ids.forEach((id, i) => {
    mockDb
      .prepare(
        'INSERT INTO event_attachments (id, event_id, pet_id, local_uri, storage_path, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run(id, event_id, 'pet-1', `file:///${id}.jpg`, `pet-1/${event_id}/${id}.jpg`, `2026-09-28 10:00:0${i}`);
  });
}

describe('the stamps land as the copy stores them', () => {
  it('keeps the three read stamps, engine_flags as a sorted JSON array', async () => {
    await writeCopies(
      mockAdapter,
      [
        stamped('a', '2026-09-28T10:00:00+00:00', { engine_flags: ['engines_v3_z', 'engines_v3_en0'] }),
        stamped('b', '2026-09-28T10:00:00+00:00', { photo_set_key: null }),
      ],
      never,
    );
    expect(stampsOf('a')).toEqual({ photo_set_key: A1, rule_version: 'f1.vomit1', engine_flags: '["engines_v3_en0","engines_v3_z"]' });
    // Every key off is '[]', never NULL: NULL is reserved for "written before the stamps".
    expect(stampsOf('b')).toEqual({ photo_set_key: null, rule_version: 'f1.vomit1', engine_flags: '[]' });
  });

  it('a malformed stamp stores NULL for that stamp and never costs the row its verdict', async () => {
    const bad = [
      stamped('a', '2026-09-28T10:00:00+00:00', { recommendation: 'worth_a_call', photo_set_key: 'https://x/y.jpg' }),
      stamped('b', '2026-09-28T10:00:00+00:00', { recommendation: 'worth_a_call', rule_version: 'F1 VOMIT' }),
      stamped('c', '2026-09-28T10:00:00+00:00', { recommendation: 'worth_a_call', engine_flags: ['ok', 'Not-A-Key'] }),
      stamped('d', '2026-09-28T10:00:00+00:00', { recommendation: 'worth_a_call', engine_flags: '{engines_v3_en0}' }),
      stamped('e', '2026-09-28T10:00:00+00:00', { recommendation: 'worth_a_call', engine_flags: Array(33).fill('k') }),
    ];
    expect(await writeCopies(mockAdapter, bad, never)).toBe(5);
    expect(copyRows().map((r) => r.recommendation)).toEqual(Array(5).fill('worth_a_call'));
    expect(stampsOf('a')?.photo_set_key).toBeNull();
    expect(stampsOf('b')?.rule_version).toBeNull();
    for (const id of ['c', 'd', 'e']) expect(stampsOf(id)?.engine_flags).toBeNull();
  });

  it('the landed-read pull carries the stamps too', async () => {
    mockServer = [stamped('a', '2026-09-28T10:00:00+00:00', { engine_flags: ['engines_v3_en0'] })];
    expect(await pullReadCopyFor(mockAdapter, 'a', never)).toBe(1);
    expect(stampsOf('a')).toEqual({ photo_set_key: A1, rule_version: 'f1.vomit1', engine_flags: '["engines_v3_en0"]' });
  });
});

describe('a row pulled before the stamps existed gains them, once', () => {
  it('the same version fills a pre-stamp row, and then converges as a no-op', async () => {
    await writeCopies(mockAdapter, [row('a', '2026-09-28T10:00:00+00:00')], never);
    expect(stampsOf('a')).toEqual({ photo_set_key: null, rule_version: null, engine_flags: null });
    expect(await writeCopies(mockAdapter, [stamped('a', '2026-09-28T10:00:00+00:00')], never)).toBe(1);
    expect(stampsOf('a')).toEqual({ photo_set_key: A1, rule_version: 'f1.vomit1', engine_flags: '[]' });
    // A re-pulled boundary row after that is the no-op it always was.
    expect(await writeCopies(mockAdapter, [stamped('a', '2026-09-28T10:00:00+00:00')], never)).toBe(0);
  });

  it('fills across the two spellings of one instant (C-40)', async () => {
    await writeCopies(mockAdapter, [row('a', '2026-09-28T10:00:00+00:00')], never);
    expect(await writeCopies(mockAdapter, [stamped('a', '2026-09-28T10:00:00.000Z')], never)).toBe(1);
    expect(stampsOf('a')?.engine_flags).toBe('[]');
  });

  it('never rewrites a stamped row at the same instant, and never un-stamps one', async () => {
    await writeCopies(mockAdapter, [stamped('a', '2026-09-28T10:00:00+00:00', { engine_flags: ['engines_v3_en0'] })], never);
    expect(await writeCopies(mockAdapter, [stamped('a', '2026-09-28T10:00:00+00:00', { engine_flags: [] })], never)).toBe(0);
    expect(await writeCopies(mockAdapter, [row('a', '2026-09-28T10:00:00+00:00')], never)).toBe(0);
    expect(stampsOf('a')?.engine_flags).toBe('["engines_v3_en0"]');
  });

  it('an OLDER version never fills, even into a pre-stamp row', async () => {
    await writeCopies(mockAdapter, [row('a', '2026-09-28T10:00:00+00:00', 'worth_a_call')], never);
    expect(await writeCopies(mockAdapter, [stamped('a', '2026-09-28T09:59:59+00:00', { recommendation: 'monitor' })], never)).toBe(0);
    expect(copyOf('a')).toMatchObject({ recommendation: 'worth_a_call' });
  });

  it('an upgraded phone re-pulls every row once under the new watermark key', async () => {
    // What an earlier build left behind: rows with NULL stamps, and a watermark under the
    // OLD key past all of them.
    await writeCopies(mockAdapter, [row('a', '2026-09-28T10:00:00+00:00'), row('b', '2026-09-28T11:00:00+00:00')], never);
    mockDb
      .prepare('INSERT INTO sync_watermarks (table_name, watermark) VALUES (?, ?)')
      .run('event_ai_verdicts', '2026-09-28T11:00:00+00:00');
    mockServer = [stamped('a', '2026-09-28T10:00:00+00:00'), stamped('b', '2026-09-28T11:00:00+00:00', { photo_set_key: A2 })];
    await pullReadCopies(mockAdapter, never);
    // No floor on the count or the first page: the whole table was read.
    expect(mockQueries.every((q) => q.gte === null)).toBe(true);
    expect(stampsOf('a')?.photo_set_key).toBe(A1);
    expect(stampsOf('b')?.photo_set_key).toBe(A2);
    expect(watermark()).not.toBeNull();
    expect(READ_COPY_WATERMARK_KEY).not.toBe('event_ai_verdicts');
  });
});

describe('the millisecond tie (CUL-1201): an equal julianday is decided on the seconds', () => {
  const jd = (ts: string) => (mockDb.prepare('SELECT julianday(?) AS j').get(ts) as { j: number }).j;
  const OLDER = '2026-09-28T10:00:00.123100+00:00';
  const NEWER = '2026-09-28T10:00:00.123300+00:00';

  it('the fixture is the case: two versions julianday cannot tell apart', () => {
    expect(jd(OLDER)).toBe(jd(NEWER));
  });

  it('a newer version inside the same millisecond replaces', async () => {
    await writeCopies(mockAdapter, [stamped('a', OLDER, { recommendation: 'monitor' })], never);
    expect(await writeCopies(mockAdapter, [stamped('a', NEWER, { recommendation: 'worth_a_call' })], never)).toBe(1);
    expect(copyOf('a')).toMatchObject({ recommendation: 'worth_a_call', updated_at: NEWER });
  });

  it('an older one inside the same millisecond does not', async () => {
    await writeCopies(mockAdapter, [stamped('a', NEWER, { recommendation: 'worth_a_call' })], never);
    expect(await writeCopies(mockAdapter, [stamped('a', OLDER, { recommendation: 'monitor' })], never)).toBe(0);
    expect(copyOf('a')).toMatchObject({ recommendation: 'worth_a_call' });
  });

  it('across offsets: the seconds field does not move with the offset', async () => {
    await writeCopies(mockAdapter, [stamped('a', '2026-09-28T12:00:00.123100+02:00', { recommendation: 'monitor' })], never);
    expect(await writeCopies(mockAdapter, [stamped('a', NEWER, { recommendation: 'worth_a_call' })], never)).toBe(1);
  });
});

describe('photoSetStaleOf — was the photo this phone shows read', () => {
  const s = (photo_set_key: string | null, engine_flags: string | null = '[]') => ({ photo_set_key, engine_flags });

  it('the shown photo in the stamped set is current, in any case', () => {
    expect(photoSetStaleOf(s(A1), A1)).toBe(false);
    expect(photoSetStaleOf(s(`${A1},${A2}`), A2.toUpperCase())).toBe(false);
  });

  it('a replaced or added photo no read covered is stale', () => {
    expect(photoSetStaleOf(s(A1), A3)).toBe(true);
    expect(photoSetStaleOf(s(`${A1},${A2}`), A3)).toBe(true);
  });

  it('a read written over no photo is stale once the phone shows one', () => {
    expect(photoSetStaleOf(s(null), A1)).toBe(true);
  });

  it('cannot tell, so says current: pre-stamp, no photo shown here, the hash form', () => {
    expect(photoSetStaleOf(s(A1, null), A3)).toBe(false);
    expect(photoSetStaleOf(s(null, null), A3)).toBe(false);
    expect(photoSetStaleOf(s(A1), null)).toBe(false);
    expect(photoSetStaleOf(s('ab'.repeat(32)), A3)).toBe(false);
  });

  it('an id that is a prefix of a stamped one is not in the set', () => {
    expect(photoSetStaleOf(s(A1), A1.slice(0, 20))).toBe(true);
  });
});

describe('readCopies hands every copy its photoSetStale', () => {
  it('checks the photo each event shows, per event', async () => {
    const id = (n: number) => `0a1b2c3d-0000-4000-8000-0000000001${String(n).padStart(2, '0')}`;
    await writeCopies(
      mockAdapter,
      [
        stamped('read', '2026-09-28T10:00:00+00:00', { photo_set_key: id(1) }),
        stamped('swapped', '2026-09-28T10:00:00+00:00', { photo_set_key: id(2) }),
        // The adversarial pass's case 1: a replace made offline. The server's remote delete
        // never happened, so the read after the replace was stamped over BOTH; this phone
        // holds only the new one. A set compare called this stale forever.
        stamped('offline-replace', '2026-09-28T10:00:00+00:00', { photo_set_key: [id(4), id(5)].sort().join(',') }),
        // Case 2: a replace made on another phone. The re-read was stamped over the new
        // photo only; this phone never learns the old row was deleted and holds both.
        stamped('other-phone', '2026-09-28T10:00:00+00:00', { photo_set_key: id(7) }),
        stamped('none-here', '2026-09-28T10:00:00+00:00', { photo_set_key: id(1) }),
        row('pre-stamp', '2026-09-28T10:00:00+00:00'),
      ],
      never,
    );
    holdPhotos('read', [id(1)]);
    holdPhotos('swapped', [id(2), id(3)]); // id(3) replaced id(2); no read of it landed
    holdPhotos('offline-replace', [id(5)]);
    holdPhotos('other-phone', [id(6), id(7)]); // id(6) old, id(7) the replacement shown
    holdPhotos('pre-stamp', [id(8)]);
    const got = await readCopies(['read', 'swapped', 'offline-replace', 'other-phone', 'none-here', 'pre-stamp']);
    expect(got.get('read')?.photoSetStale).toBe(false);
    expect(got.get('swapped')?.photoSetStale).toBe(true);
    expect(got.get('offline-replace')?.photoSetStale).toBe(false);
    expect(got.get('other-phone')?.photoSetStale).toBe(false);
    expect(got.get('none-here')?.photoSetStale).toBe(false);
    expect(got.get('pre-stamp')?.photoSetStale).toBe(false);
    expect(got.get('swapped')).toMatchObject({ photo_set_key: id(2), engine_flags: '[]', rule_version: 'f1.vomit1' });
  });

  it('an event with photos and no copy is still absent', async () => {
    holdPhotos('x', [A1]);
    expect((await readCopies(['x'])).size).toBe(0);
  });
});

describe('the tier (EN-3, CUL-1133)', () => {
  const tierOf = (id: string) =>
    (mockDb.prepare('SELECT tier FROM event_ai_verdicts WHERE event_id = ?').get(id) as { tier: string | null } | undefined)?.tier;

  it('a tiered row keeps its tier, and readCopies hands it over', async () => {
    await writeCopies(mockAdapter, [{ ...row('a', '2026-09-30T10:00:00+00:00', 'worth_a_call'), tier: 'call_now' }], never);
    expect(tierOf('a')).toBe('call_now');
    expect((await readCopies(['a'])).get('a')?.tier).toBe('call_now');
  });

  it('a tier this build does not know is kept, never dropped to NULL (the map speaks it as a call)', async () => {
    await writeCopies(mockAdapter, [{ ...row('a', '2026-09-30T10:00:00+00:00', 'worth_a_call'), tier: 'call_within_the_hour' }], never);
    expect(tierOf('a')).toBe('call_within_the_hour');
    // Not a tier's shape at all: NULL, and the verdict still stands.
    await writeCopies(mockAdapter, [{ ...row('b', '2026-09-30T10:00:00+00:00', 'worth_a_call'), tier: 'Call Now!' }], never);
    expect(tierOf('b')).toBeNull();
  });

  it('the same version fills a NULL tier once, and never clears one', async () => {
    await writeCopies(mockAdapter, [stamped('a', '2026-09-30T10:00:00+00:00', { recommendation: 'worth_a_call' })], never);
    expect(tierOf('a')).toBeNull();
    expect(
      await writeCopies(mockAdapter, [{ ...stamped('a', '2026-09-30T10:00:00+00:00', { recommendation: 'worth_a_call' }), tier: 'call_today' }], never),
    ).toBe(1);
    expect(tierOf('a')).toBe('call_today');
    expect(await writeCopies(mockAdapter, [stamped('a', '2026-09-30T10:00:00+00:00', { recommendation: 'worth_a_call' })], never)).toBe(0);
    expect(tierOf('a')).toBe('call_today');
  });

  it('the watermark key moved, so every phone re-pulls once and gains the tier', () => {
    // `:v3` gained the tier; CUL-2678's `:v4` re-pulls once more for the reasons.
    expect(READ_COPY_WATERMARK_KEY).not.toBe('event_ai_verdicts:v2');
    expect(READ_COPY_WATERMARK_KEY).toBe('event_ai_verdicts:v4');
  });
});

describe('readPetSeamReads — the pet\'s reads for EN-3\'s "New since" line (CUL-1513)', () => {
  function event(id: string, petId: string, occurredAt: string, deletedAt: string | null = null) {
    mockDb
      .prepare('INSERT INTO events (id, pet_id, event_type, occurred_at, deleted_at) VALUES (?, ?, ?, ?, ?)')
      .run(id, petId, 'vomit', occurredAt, deletedAt);
  }

  it("reads this pet's live events only, and the line lands on the first new-rule read", async () => {
    event('old', 'nyx', '2026-09-22T05:30:00.000Z');
    event('first', 'nyx', '2026-10-21T00:05:00.000Z');
    event('later', 'nyx', '2026-10-23T00:05:00.000Z');
    event('gone', 'nyx', '2026-10-20T12:00:00.000Z', '2026-10-20T13:00:00.000Z');
    event('other', 'milo', '2026-10-19T00:00:00.000Z');
    await writeCopies(
      mockAdapter,
      [
        stamped('old', '2026-09-22T05:31:00+00:00', { recommendation: 'worth_a_call' }),
        stamped('first', '2026-10-21T00:06:00+00:00', { recommendation: 'monitor', engine_flags: ['engines_v3_en3'], tier: 'logged' } as Partial<ServerRow>),
        stamped('later', '2026-10-23T00:06:00+00:00', { recommendation: 'worth_a_call', engine_flags: ['engines_v3_en3'], tier: 'call_today' } as Partial<ServerRow>),
        // A deleted event's tiered read is not the pet's, so it cannot take the line.
        stamped('gone', '2026-10-20T12:01:00+00:00', { recommendation: 'monitor', engine_flags: ['engines_v3_en3'], tier: 'logged' } as Partial<ServerRow>),
        stamped('other', '2026-10-19T00:01:00+00:00', { recommendation: 'monitor', engine_flags: ['engines_v3_en3'], tier: 'logged' } as Partial<ServerRow>),
      ],
      never,
    );
    const reads = await readPetSeamReads('nyx');
    expect(reads.map((r) => r.event_id).sort()).toEqual(['first', 'later', 'old']);
    expect(newSinceLineOf('first', reads, '2026-10-20', 'Nyx')).toMatch(/^New since /);
    expect(newSinceLineOf('later', reads, '2026-10-20', 'Nyx')).toBeNull();
    // Milo has only new-rule reads: nothing to keep its words, so no line.
    expect(newSinceLineOf('other', await readPetSeamReads('milo'), '2026-10-20', 'Milo')).toBeNull();
  });
});

// ── CUL-2678: the read's reasons, and the record's cat check ───────────────────────────────────
describe('the reasons (CUL-2678): the copy keeps what a chip needs to pick the record’s words', () => {
  const EN3 = ['engines_v3_en3'];
  const reasonsOf = (id: string) =>
    mockDb
      .prepare('SELECT contextual_flags, visual_flags, blood_present, stool_blood_present, foreign_material_present FROM event_ai_verdicts WHERE event_id = ?')
      .get(id);
  const callToday = (id: string, over: Partial<ServerRow> = {}) => ({
    ...stamped(id, '2026-09-30T10:00:00+00:00', { recommendation: 'worth_a_call', engine_flags: EN3 }),
    tier: 'call_today',
    contextual_flags: ['repeated_vomiting'],
    visual_flags: [],
    blood_present: 'none_visible',
    foreign_material_present: 'no',
    ...over,
  });

  it('a server row lands with its two flag arrays as JSON and its three signs as text', async () => {
    await writeCopies(mockAdapter, [callToday('a', { visual_flags: ['blood'], blood_present: 'fresh_red' })], never);
    expect(reasonsOf('a')).toEqual({
      contextual_flags: '["repeated_vomiting"]',
      visual_flags: '["blood"]',
      blood_present: 'fresh_red',
      stool_blood_present: null,
      foreign_material_present: 'no',
    });
  });

  it('an unreadable array or member is a flag no build knows (the floor on every tier); only an absent one is NULL', async () => {
    await writeCopies(mockAdapter, [callToday('a', { contextual_flags: 'repeated_vomiting', visual_flags: ['Blood!', 'blood'] })], never);
    expect(reasonsOf('a')).toMatchObject({ contextual_flags: '["?"]', visual_flags: '["?","blood"]' });
    await writeCopies(mockAdapter, [callToday('b', { contextual_flags: null, visual_flags: Array.from({ length: 33 }, () => 'blood') })], never);
    expect(reasonsOf('b')).toMatchObject({ contextual_flags: null, visual_flags: '["?"]' });
  });

  it('the same version fills reasons a row pulled before this build lacks, once', async () => {
    const before = { ...callToday('a') } as Record<string, unknown>;
    for (const k of ['contextual_flags', 'visual_flags', 'blood_present', 'stool_blood_present', 'foreign_material_present']) delete before[k];
    await writeCopies(mockAdapter, [before as Partial<ServerRow>], never);
    expect(reasonsOf('a')).toMatchObject({ contextual_flags: null, visual_flags: null });
    expect(await writeCopies(mockAdapter, [callToday('a')], never)).toBe(1);
    expect(reasonsOf('a')).toMatchObject({ contextual_flags: '["repeated_vomiting"]', visual_flags: '[]' });
    expect(await writeCopies(mockAdapter, [callToday('a')], never)).toBe(0);
  });

  it('the pull asks for the five reasons, and never for the words', () => {
    for (const c of READ_COPY_REASON_COLUMNS) expect(READ_COPY_COLUMNS).toContain(c);
    expect(READ_COPY_COLUMNS).not.toMatch(/read_text|dismissed_at|ai_raw_payload|edited_at/);
  });

  describe('the cat check on a call today (the record’s `catNoGoodMeal24hOf`, read where the copy is)', () => {
    // `Date.now()` is pinned to 2026-09-25T09:30Z above.
    const NOW = Date.parse('2026-09-25T09:30:00Z');
    const iso = (hoursAgo: number) => new Date(NOW - hoursAgo * 3_600_000).toISOString();
    let mealN = 0;
    const event = (id: string, petId: string) =>
      mockDb.prepare("INSERT INTO events (id, pet_id, event_type, occurred_at) VALUES (?, ?, 'vomit', ?)").run(id, petId, iso(1));
    const meal = (petId: string, hoursAgo: number, rating: string, foodItemId: string | null = 'kibble') => {
      const id = `meal-${(mealN += 1)}`;
      mockDb.prepare("INSERT INTO events (id, pet_id, event_type, occurred_at) VALUES (?, ?, 'meal', ?)").run(id, petId, iso(hoursAgo));
      mockDb.prepare('INSERT INTO meals (id, event_id, pet_id, food_item_id, intake_rating) VALUES (?, ?, ?, ?, ?)').run(`m-${id}`, id, petId, foodItemId, rating);
    };
    const pets = (list: { id: string; species: 'cat' | 'dog' | 'other' }[]) =>
      usePetStore.setState({ pets: list.map((p) => ({ ...p, name: p.id })) } as never);

    beforeEach(() => {
      mockDb.exec('ALTER TABLE meals ADD COLUMN intake_rating TEXT');
      pets([]);
    });

    it('a cat 37 hours past her last Most or All meal meets it; a cat who ate well this morning does not', async () => {
      pets([{ id: 'kiki', species: 'cat' }, { id: 'momo', species: 'cat' }]);
      event('k', 'kiki');
      event('m', 'momo');
      meal('kiki', 37, 'all');
      for (const h of [26, 12, 2]) meal('kiki', h, 'some');
      meal('momo', 3, 'most');
      await writeCopies(mockAdapter, [callToday('k'), callToday('m')], never);
      const got = await readCopies(['k', 'm']);
      expect(got.get('k')?.catNoGoodMeal24h).toBe(true);
      expect(got.get('m')?.catNoGoodMeal24h).toBe(false);
    });

    it('a dog and an `other` get no check; a pet the store does not know is checked as a cat; an event the phone lacks counts as met', async () => {
      pets([{ id: 'rex', species: 'dog' }, { id: 'pip', species: 'other' }]);
      event('r', 'rex');
      event('p', 'pip');
      event('u', 'unknown-pet');
      event('u2', 'unknown-rater');
      // The record's own rule: a species it cannot see is a cat's, read from the pet's meals.
      for (const h of [30, 20, 6]) meal('unknown-rater', h, 'little');
      await writeCopies(mockAdapter, [callToday('r'), callToday('p'), callToday('u'), callToday('u2'), callToday('gone')], never);
      const got = await readCopies(['r', 'p', 'u', 'u2', 'gone']);
      expect(got.get('r')?.catNoGoodMeal24h).toBeUndefined();
      expect(got.get('p')?.catNoGoodMeal24h).toBeUndefined();
      // No rated meal this week: not an owner who rates meals, so D3 cannot be met (the record's
      // `intakeFlagAt`, the same answer).
      expect(got.get('u')?.catNoGoodMeal24h).toBe(false);
      expect(got.get('u2')?.catNoGoodMeal24h).toBe(true);
      expect(got.get('gone')?.catNoGoodMeal24h).toBe(true);
    });

    it('a shared free-fed bowl or a mixed bowl rated All is not her eating (stricter than the record: louder, never quieter)', async () => {
      pets([{ id: 'kiki', species: 'cat' }, { id: 'momo', species: 'cat' }]);
      event('k', 'kiki');
      event('m', 'momo');
      mockDb
        .prepare("INSERT INTO feeding_arrangements (id, pet_id, food_item_id, method, active_from, created_at) VALUES ('fa1', 'kiki', 'bowl-food', 'free_choice', '2026-08-01', ?)")
        .run(iso(24 * 60));
      meal('kiki', 37, 'all');
      meal('kiki', 3, 'all', 'bowl-food');
      meal('momo', 37, 'all');
      meal('momo', 3, 'all', null);
      await writeCopies(mockAdapter, [callToday('k'), callToday('m')], never);
      const got = await readCopies(['k', 'm']);
      expect(got.get('k')?.catNoGoodMeal24h).toBe(true);
      expect(got.get('m')?.catNoGoodMeal24h).toBe(true);
    });

    it('only a call today is checked', async () => {
      pets([{ id: 'kiki', species: 'cat' }]);
      event('e', 'kiki');
      await writeCopies(mockAdapter, [{ ...callToday('e'), tier: 'call_now' }], never);
      expect((await readCopies(['e'])).get('e')?.catNoGoodMeal24h).toBeUndefined();
    });

    it('a meal read that fails keeps the floor', async () => {
      pets([{ id: 'kiki', species: 'cat' }]);
      event('k', 'kiki');
      await writeCopies(mockAdapter, [callToday('k')], never);
      mockDb.exec('DROP TABLE meals');
      const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
      expect((await readCopies(['k'])).get('k')?.catNoGoodMeal24h).toBe(true);
      warn.mockRestore();
    });
  });
});

// ── CUL-1105: a read near the Signal's build ─────────────────────────────────────────────
// Home asks with its Signal row's `generated_at`. The copy holds the server's `+00:00`
// spelling; the Signal row can carry the `.000Z` one. Same instant, different text (C-40):
// the test pins both halves so a text compare cannot pass it.
describe("readNearBuild — a read the pet's Signal may not have seen (CUL-1105)", () => {
  function event(id: string, petId: string, deletedAt: string | null = null) {
    mockDb
      .prepare('INSERT INTO events (id, pet_id, event_type, occurred_at, deleted_at) VALUES (?, ?, ?, ?, ?)')
      .run(id, petId, 'vomit', '2026-11-11T02:00:00.000Z', deletedAt);
  }
  const verdict = (eventId: string, updatedAt: string, status = 'completed') =>
    mockDb
      .prepare('INSERT INTO event_ai_verdicts (event_id, status, recommendation, updated_at) VALUES (?, ?, ?, ?)')
      .run(eventId, status, 'worth_a_call', updatedAt);
  const BUILT = '2026-11-11T02:00:05.000Z';
  const MARGIN = 120_000;

  it('a read after the build is after it; one well before the margin is nothing', async () => {
    event('ev', 'nyx');
    verdict('ev', '2026-11-11T02:00:40+00:00');
    expect(await readNearBuild('nyx', BUILT, MARGIN)).toEqual({ updatedAt: '2026-11-11T02:00:40+00:00', afterBuild: true });
    expect(await readNearBuild('nyx', '2026-11-11T02:10:00.000Z', MARGIN)).toBeNull();
  });

  it('a read written during the rebuild (before generated_at, inside the margin) is reported, not after', async () => {
    event('ev', 'nyx');
    verdict('ev', '2026-11-11T02:00:09+00:00');
    expect(await readNearBuild('nyx', '2026-11-11T02:00:12.000Z', MARGIN)).toEqual({
      updatedAt: '2026-11-11T02:00:09+00:00',
      afterBuild: false,
    });
  });

  it('prefers a read after the build over a newer-looking one inside the margin, then the newest', async () => {
    event('a', 'nyx');
    event('b', 'nyx');
    event('c', 'nyx');
    verdict('a', '2026-11-11T02:00:01+00:00');
    verdict('b', '2026-11-11T02:00:30+00:00');
    verdict('c', '2026-11-11T02:00:50+00:00');
    expect(await readNearBuild('nyx', BUILT, MARGIN)).toEqual({ updatedAt: '2026-11-11T02:00:50+00:00', afterBuild: true });
  });

  it('the same instant in the other spelling is after (a tie rebuilds), though as text it sorts earlier', async () => {
    event('ev', 'nyx');
    verdict('ev', '2026-11-11T02:00:05+00:00');
    // The trap: '+' sorts before '.', so a text >= would call this read older than the Signal.
    expect('2026-11-11T02:00:05+00:00' >= BUILT).toBe(false);
    expect(Date.parse('2026-11-11T02:00:05+00:00')).toBe(Date.parse(BUILT));
    expect((await readNearBuild('nyx', BUILT, MARGIN))?.afterBuild).toBe(true);
  });

  it("only this pet's live events, and never a read still pending", async () => {
    event('mine-pending', 'nyx');
    event('mine-deleted', 'nyx', '2026-11-11T03:00:00.000Z');
    event('milo-ev', 'milo');
    verdict('mine-pending', '2026-11-11T02:00:40+00:00', 'pending');
    verdict('mine-deleted', '2026-11-11T02:00:40+00:00');
    verdict('milo-ev', '2026-11-11T02:00:40+00:00');
    expect(await readNearBuild('nyx', BUILT, MARGIN)).toBeNull();
    expect(await readNearBuild('milo', BUILT, MARGIN)).not.toBeNull();
  });

  // CUL-2844: a build slower than the margin. generate-signal stamps the row with the instant it
  // took before its first read; a read landing early in the build is after that stamp. The old
  // end-of-build stamp put the same read more than the margin before it, and Home never rebuilt.
  it('a read landing early in a build slower than LANDED_READ_RACE_MS is after the start stamp (CUL-2844)', async () => {
    const { LANDED_READ_RACE_MS } = jest.requireActual('./signal') as typeof import('./signal');
    const startMs = Date.parse('2026-11-11T02:00:00.000Z');
    const buildMs = LANDED_READ_RACE_MS + 180_000;
    const landedMs = startMs + 30_000;
    event('ev', 'nyx');
    verdict('ev', new Date(landedMs).toISOString().replace('.000Z', '+00:00'));
    const startStamp = new Date(startMs).toISOString();
    expect(await readNearBuild('nyx', startStamp, LANDED_READ_RACE_MS)).toEqual({
      updatedAt: '2026-11-11T02:00:30+00:00',
      afterBuild: true,
    });
    // The stamp it replaced: the end of the build, which this read sat out of reach of.
    expect(buildMs - (landedMs - startMs)).toBeGreaterThan(LANDED_READ_RACE_MS);
    expect(await readNearBuild('nyx', new Date(startMs + buildMs).toISOString(), LANDED_READ_RACE_MS)).toBeNull();
  });

  it('an instant it cannot parse reads as after (the loud side)', async () => {
    event('ev', 'nyx');
    verdict('ev', '2026-11-11T01:00:00+00:00');
    expect((await readNearBuild('nyx', 'not a time', MARGIN))?.afterBuild).toBe(true);
  });
});

// ── CUL-1105: the writer rebuilds the Signal of every pet whose settled read moved ──────
// The adversarial pass's break 1: the owner logs at 2am and locks the phone, the app is
// killed overnight, and the read reaches this phone only on the next morning's sync pull,
// after Home's own check ran against a copy that did not hold it yet. The pull itself must
// arm the rebuild, for the event's pet, keyed on the copy moving (never on a timestamp,
// so a read written while a rebuild was running is caught too: break 2).
describe('writeCopies — a settled read that moved the copy rebuilds its pet’s Signal (CUL-1105)', () => {
  function event(id: string, petId: string) {
    mockDb
      .prepare('INSERT INTO events (id, pet_id, event_type, occurred_at) VALUES (?, ?, ?, ?)')
      .run(id, petId, 'vomit', '2026-11-11T02:00:00.000Z');
  }
  beforeEach(() => mockRegen.mockReset());

  it('Home checked first (nothing on the phone), then the pull lands the read: the pull rebuilds', async () => {
    event('ev', 'nyx');
    // Home's check, against a copy that does not hold the read yet.
    expect(await readNearBuild('nyx', '2026-11-11T02:00:05.000Z', 120_000)).toBeNull();
    mockServer = [row('ev', '2026-11-11T02:00:40+00:00', 'worth_a_call')];
    await pullReadCopies(mockAdapter, never);
    expect(mockRegen).toHaveBeenCalledTimes(1);
    expect(mockRegen).toHaveBeenCalledWith('nyx');
  });

  it('a read written while a rebuild ran (older than its generated_at) still rebuilds when it moves the copy', async () => {
    event('ev', 'nyx');
    // updated_at 02:00:09, a rebuild stamped at 02:00:12: the read sorts before the row…
    mockServer = [row('ev', '2026-11-11T02:00:09+00:00', 'worth_a_call')];
    await pullReadCopies(mockAdapter, never);
    expect((await readNearBuild('nyx', '2026-11-11T02:00:12.000Z', 120_000))?.afterBuild).toBe(false);
    // …and the writer armed the rebuild on the move itself.
    expect(mockRegen).toHaveBeenCalledWith('nyx');
  });

  it('one rebuild per pet, each for its own pet', async () => {
    event('a1', 'nyx');
    event('a2', 'nyx');
    event('b1', 'milo');
    await writeCopies(
      mockAdapter,
      [row('a1', '2026-11-11T02:00:40+00:00'), row('a2', '2026-11-11T02:00:41+00:00'), row('b1', '2026-11-11T02:00:42+00:00')],
      never,
    );
    expect(mockRegen.mock.calls.map((c) => c[0]).sort()).toEqual(['milo', 'nyx']);
  });

  it('a pending row, a rewrite that moved nothing, and an event with no local row arm nothing', async () => {
    event('ev', 'nyx');
    await writeCopies(mockAdapter, [row('ev', '2026-11-11T02:00:10+00:00', null, 'pending')], never);
    expect(mockRegen).not.toHaveBeenCalled();
    await writeCopies(mockAdapter, [row('ev', '2026-11-11T02:00:40+00:00')], never);
    expect(mockRegen).toHaveBeenCalledTimes(1);
    mockRegen.mockReset();
    // The same version again: the last-write-wins rule refuses it, the copy does not move.
    await writeCopies(mockAdapter, [row('ev', '2026-11-11T02:00:40+00:00')], never);
    // A verdict whose event this phone does not hold: no pet to name, never a guess.
    await writeCopies(mockAdapter, [row('orphan', '2026-11-11T02:00:50+00:00')], never);
    expect(mockRegen).not.toHaveBeenCalled();
  });

  it('a sign-out during the write arms nothing (CUL-642’s class)', async () => {
    event('ev', 'nyx');
    let signedOut = false;
    const stale = () => signedOut;
    const original = mockAdapter.getAllAsync;
    // The sign-out lands while the pet lookup is out.
    mockAdapter.getAllAsync = (async (sql: string, params: unknown[] = []) => {
      const out = await original(sql, params);
      if (/SELECT DISTINCT pet_id FROM events/.test(sql)) signedOut = true;
      return out;
    }) as typeof original;
    try {
      await writeCopies(mockAdapter, [row('ev', '2026-11-11T02:00:40+00:00')], stale);
    } finally {
      mockAdapter.getAllAsync = original;
    }
    expect(mockRegen).not.toHaveBeenCalled();
  });
});
