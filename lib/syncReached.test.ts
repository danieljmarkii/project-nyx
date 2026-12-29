// CUL-3437: `syncNow` answers whether the server was read. With no signal it does not throw
// (each table's failure is swallowed so the next still gets its turn), so a pull to refresh
// that only caught an error told the owner it had worked.
//
// Driven end to end over a fake Supabase, the shape hydrateColdStartMarker.test.ts uses.
const mockWatermarks = new Map<string, string>();
const mockFailing = new Set<string>();
let mockSession: { user: { id: string } } | null = { user: { id: 'u1' } };
const mockOnPull: { fn: ((table: string) => void) | null } = { fn: null };

function mockQueryFor(table: string): unknown {
  mockOnPull.fn?.(table);
  const q: Record<string, unknown> = {};
  for (const m of ['select', 'order', 'range', 'gte', 'eq', 'is', 'in', 'not', 'lte', 'limit', 'delete', 'or', 'lt']) q[m] = () => q;
  q.then = (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) =>
    Promise.resolve(
      mockFailing.has(table) ? { data: null, error: { message: 'Network request failed' } } : { data: [], error: null, count: 0 },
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

import { flushPendingForSignOut, notifySignedOut, syncNow } from './sync';

describe('syncNow answers whether it read the server', () => {
  let warn: jest.SpyInstance;
  beforeEach(() => {
    mockWatermarks.clear();
    mockFailing.clear();
    mockSession = { user: { id: 'u1' } };
    mockOnPull.fn = null;
    mockClips.fn = async () => undefined;
    warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => warn.mockRestore());

  it('true when every table answered', async () => {
    expect(await syncNow()).toBe(true);
  });

  it.each(['events', 'meals', 'vet_visits', 'notification_preferences', 'event_ai_analysis'])(
    'false when %s could not be read, and true again once it can',
    async (table) => {
      mockFailing.add(table);
      expect(await syncNow()).toBe(false);
      mockFailing.clear();
      expect(await syncNow()).toBe(true);
    },
  );

  it('false with no session: an expired one cannot renew offline', async () => {
    mockSession = null;
    expect(await syncNow()).toBe(false);
  });

  it('false when the account signed out mid-pull', async () => {
    mockOnPull.fn = (table) => {
      if (table === 'vet_visits') notifySignedOut();
    };
    expect(await syncNow()).toBe(false);
  });

  it('a step that asks the server for nothing is never said as a server it could not reach', async () => {
    mockClips.fn = async () => {
      throw new Error('disk');
    };
    expect(await syncNow()).toBe(true);
  });

  it('a call that arrives mid-cycle starts nothing and takes the running cycle\'s answer', async () => {
    let pulls = 0;
    mockOnPull.fn = (table) => {
      if (table === 'vet_appointments') pulls += 1;
    };
    mockFailing.add('events');
    const [first, second] = await Promise.all([syncNow(), syncNow()]);
    expect([first, second]).toEqual([false, false]);
    expect(pulls).toBe(1);
  });

  it('a cycle that threw frees the slot for the next', async () => {
    const boom = new Error('boom');
    mockOnPull.fn = (table) => {
      if (table === 'food_items') throw boom;
    };
    await expect(syncNow()).rejects.toBe(boom);
    mockOnPull.fn = null;
    expect(await syncNow()).toBe(true);
  });

  it('the sign-out flush holds the slot and frees it', async () => {
    const flush = flushPendingForSignOut();
    expect(await syncNow()).toBe(false);
    await flush;
    expect(await syncNow()).toBe(true);
  });
});
