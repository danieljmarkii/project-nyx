// CUL-3437: `pullToRefresh` answers whether the server was read. With no signal it does not throw
// (each table's failure is swallowed so the next still gets its turn), so a pull to refresh
// that only caught an error told the owner it had worked.
//
// Driven end to end over a fake Supabase, the shape hydrateColdStartMarker.test.ts uses.
const mockWatermarks = new Map<string, string>();
const mockCounts = new Map<string, number>();
const mockFailing = new Set<string>();
let mockSession: { user: { id: string } } | null = { user: { id: 'u1' } };
const mockOnPull: { fn: ((table: string) => void) | null } = { fn: null };

function mockQueryFor(table: string): unknown {
  mockOnPull.fn?.(table);
  let counting = false;
  const q: Record<string, unknown> = {};
  for (const m of ['select', 'order', 'range', 'gte', 'eq', 'is', 'in', 'not', 'lte', 'limit', 'delete', 'or', 'lt']) q[m] = () => q;
  q.select = (_columns: string, opts?: { head?: boolean }) => {
    counting = opts?.head === true;
    return q;
  };
  q.then = (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) =>
    Promise.resolve(
      mockFailing.has(table) || (counting && mockFailing.has(`${table}:count`)) ? { data: null, error: { message: 'Network request failed' } } : { data: [], error: null, count: mockCounts.get(table) ?? 0 },
    ).then(res, rej);
  return q;
}

const mockClips = { fn: async (): Promise<void> => undefined };
jest.mock('./phoneClips', () => ({ settlePhoneClips: () => mockClips.fn() }));
jest.mock('./storage', () => ({ uploadPhoto: jest.fn(), compressForUpload: jest.fn() }));
jest.mock('./supabase', () => ({
  supabase: {
    auth: { getSession: async () => ({ data: { session: mockSession } }) },
    from: (table: string) => mockQueryFor(table),
    storage: { from: () => ({ download: async () => ({ data: null, error: { message: 'n/a' } }) }) },
  },
}));
jest.mock('./db', () => ({
  getDb: () => ({
    runAsync: async () => ({ changes: 1 }),
    getAllAsync: async () => [],
    getFirstAsync: async () => null,
    execAsync: async () => undefined,
    withTransactionAsync: async (cb: () => Promise<void>) => cb(),
  }),
  getWatermark: async (table: string) => mockWatermarks.get(table) ?? null,
  setWatermark: async (table: string, value: string) => {
    mockWatermarks.set(table, value);
  },
}));
jest.mock('./medications', () => ({
  medicationItemRowToRemote: jest.fn(),
  medicationRowToRemote: jest.fn(),
  administrationRowToRemote: jest.fn(),
}));

import { flushPendingForSignOut, notifySignedOut, pullToRefresh, syncNow } from './sync';

describe('pullToRefresh answers whether it read the server', () => {
  let warn: jest.SpyInstance;
  beforeEach(() => {
    mockWatermarks.clear();
    mockFailing.clear();
    mockCounts.clear();
    mockSession = { user: { id: 'u1' } };
    mockOnPull.fn = null;
    mockClips.fn = async () => undefined;
    warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => warn.mockRestore());

  it('true when every table answered', async () => {
    expect(await pullToRefresh()).toBe(true);
  });

  it.each(['events', 'meals', 'vet_visits', 'notification_preferences', 'event_ai_analysis', 'food_items', 'medication_items', 'meals:count'])(
    'false when %s could not be read, and true again once it can',
    async (table) => {
      mockFailing.add(table);
      expect(await pullToRefresh()).toBe(false);
      mockFailing.clear();
      expect(await pullToRefresh()).toBe(true);
    },
  );

  it('false with no session: an expired one cannot renew offline', async () => {
    mockSession = null;
    expect(await pullToRefresh()).toBe(false);
  });

  it('false when the account signed out mid-pull', async () => {
    mockOnPull.fn = (table) => {
      if (table === 'vet_visits') notifySignedOut();
    };
    expect(await pullToRefresh()).toBe(false);
  });

  it('false when the session is lost partway: RLS then answers empty, with no error', async () => {
    mockOnPull.fn = (table) => {
      if (table === 'diet_trials') mockSession = null;
    };
    expect(await pullToRefresh()).toBe(false);
  });

  it('false when the photo reads came back short of their count', async () => {
    mockCounts.set('event_ai_analysis', 3);
    expect(await pullToRefresh()).toBe(false);
  });

  it('false when a table threw while it was read', async () => {
    mockOnPull.fn = (table) => {
      if (table === 'meals') throw new Error('boom');
    };
    expect(await pullToRefresh()).toBe(false);
  });

  it('a step that asks the server for nothing is never said as a server it could not reach', async () => {
    mockClips.fn = async () => {
      throw new Error('disk');
    };
    expect(await pullToRefresh()).toBe(true);
  });

  it('a call that arrives mid-cycle starts nothing and takes the running cycle\'s answer', async () => {
    let pulls = 0;
    mockOnPull.fn = (table) => {
      if (table === 'vet_appointments') pulls += 1;
    };
    mockFailing.add('events');
    const [first, second] = await Promise.all([pullToRefresh(), pullToRefresh()]);
    expect([first, second]).toEqual([false, false]);
    expect(pulls).toBe(1);
  });

  it('a pull joins a background cycle; a background sync met by a running one still returns at once', async () => {
    let done = false;
    const background = syncNow().then(() => { done = true; });
    await syncNow();
    expect(done).toBe(false);
    mockFailing.add('vet_visits');
    expect(await pullToRefresh()).toBe(false);
    await background;
  });

  it('a cycle that threw frees the slot for the next', async () => {
    const boom = new Error('boom');
    mockOnPull.fn = (table) => {
      if (table === 'medication_items') throw boom;
    };
    await expect(pullToRefresh()).rejects.toBe(boom);
    mockOnPull.fn = null;
    expect(await pullToRefresh()).toBe(true);
  });

  it('the sign-out flush holds the slot and frees it', async () => {
    const flush = flushPendingForSignOut();
    expect(await pullToRefresh()).toBe(false);
    await flush;
    expect(await pullToRefresh()).toBe(true);
  });
});
