import {
  cancelPendingSignalRegens,
  readSignalCacheOrLast,
  readSignalsAndRefresh,
  regenerateSignal,
  regenerateForLandedRead,
  landedReadRebuildKey,
  LANDED_READ_RACE_MS,
  triggerSignalRegenDebounced,
  isSignalCacheStale,
  lastAnsweredSignal,
  onSignalAnswered,
  type SignalCacheRow,
} from './signal';
import { supabase } from './supabase';
import { syncPendingEvents, syncPendingMeals } from './sync';
import { useSyncStore } from '../store/syncStore';
import { notifySignedOut } from './signOutEpoch';

// signal.ts imports the real supabase client (fail-fast env check) and the sync
// queue. Replace both before signal.ts resolves them — same pattern as
// lib/profile.test.ts (from-chain stand-in) + lib/account.test.ts (thin invoke).
// These pin readSignalsAndRefresh's load-bearing properties: per-pet ISOLATION
// (one pet's cache failure must not suppress another pet's banner) and the
// stale-only, OFF-PATH freshness regen (multi-pet §4).
jest.mock('./supabase', () => ({
  supabase: { from: jest.fn(), functions: { invoke: jest.fn() } },
}));
jest.mock('./sync', () => ({
  syncPendingEvents: jest.fn().mockResolvedValue(undefined),
  syncPendingMeals: jest.fn().mockResolvedValue(undefined),
}));

// CUL-1105: whether a read landed after the Signal was built is a local copy read
// (`lib/readCopy.ts`, tested on real SQLite there). Stubbed to none, so every older case here
// runs as before.
type Near = { updatedAt: string; afterBuild: boolean } | null;
const mockReadNear = jest.fn(async (_petId: string, _since: string, _margin: number): Promise<Near> => null);
jest.mock('./readCopy', () => ({
  readNearBuild: (petId: string, since: string, margin: number) => mockReadNear(petId, since, margin),
}));
// CUL-2842: the same backstop over a visit corrected to a contact or deleted (`lib/vetVisits.ts`
// `visitMovedNearBuild`, tested on real SQLite in lib/vetContacts.test.ts). Stubbed to none.
const mockVisitMoved = jest.fn(async (_petId: string, _since: string, _margin: number): Promise<Near> => null);
jest.mock('./vetVisits', () => ({
  visitMovedNearBuild: (petId: string, since: string, margin: number) => mockVisitMoved(petId, since, margin),
}));

// CUL-2846: the "rebuild owed" marker (`lib/signalUnseen.ts`, its SQL tested on real SQLite in
// lib/signalUnseen.test.ts). A stand-in store here, so these tests drive the WIRING: who sets
// it, who reads it, and which token a rebuild settles. `mockPetUnsent` stands in for its rule
// that a row still unsent keeps the debt.
const mockOwed = new Map<string, string>();
const mockPetUnsent = new Set<string>();
let mockOweSeq = 0;
let mockOwedReadFails = false;
jest.mock('./signalUnseen', () => ({
  markSignalUnseen: async (petId: string) => {
    mockOwed.set(petId, `t${++mockOweSeq}`);
  },
  readSignalUnseenToken: async (petId: string) => {
    if (mockOwedReadFails) throw new Error('db gone');
    return mockOwed.get(petId) ?? null;
  },
  clearSignalUnseen: async (petId: string, token: string) => {
    if (mockOwed.get(petId) === token && !mockPetUnsent.has(petId)) mockOwed.delete(petId);
  },
  visitPushInFlight: () => mockVisitPushing,
}));
let mockVisitPushing = false;

const mockedFrom = supabase.from as jest.Mock;
const mockedInvoke = supabase.functions.invoke as jest.Mock;

type SignalSelectRow = {
  signal_text: string | null;
  is_building: boolean;
  findings: unknown;
  coverage: unknown;
  expires_at: string;
};
type CacheResult = { data: SignalSelectRow | null; error: { message: string } | null };

// A minimal safety finding shaped like the cached contract (lib/signal CachedFinding).
const safetyFinding = (rank = 0) => ({
  rank,
  text: 'placeholder',
  finding: {
    type: 'intake_decline',
    priorityClass: 'safety',
    trigger: 'consecutive_low',
    species: 'cat',
    daysBelowBaseline: 2,
    refusedFoodLabel: null,
    ratedMealsConsidered: 9,
  },
});

const row = (over: Partial<SignalSelectRow> = {}): SignalSelectRow => ({
  signal_text: 'x',
  is_building: false,
  findings: [safetyFinding()],
  coverage: [],
  expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(), // fresh by default
  ...over,
});

// Drive readSignalCache's chain (.select().eq('pet_id', id).order().limit().maybeSingle())
// per pet, keyed off the id passed to .eq.
function installCaches(byPet: Record<string, CacheResult>) {
  mockedFrom.mockImplementation(() => {
    let petId = '';
    const maybeSingle = () =>
      Promise.resolve(byPet[petId] ?? { data: null, error: null });
    const limit = () => ({ maybeSingle });
    const order = () => ({ limit });
    const eq = (_col: string, val: string) => {
      petId = val;
      return { order };
    };
    const select = () => ({ eq });
    return { select };
  });
}

// Let the fire-and-forget regen chain (syncPendingEvents → syncPendingMeals →
// functions.invoke) drain before asserting on it.
const flush = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  jest.clearAllMocks();
  mockedInvoke.mockResolvedValue({ error: null });
  (syncPendingEvents as jest.Mock).mockResolvedValue(undefined);
  (syncPendingMeals as jest.Mock).mockResolvedValue(undefined);
});

describe('isSignalCacheStale', () => {
  const base: SignalCacheRow = {
    signalText: 'x',
    isBuilding: false,
    findings: [],
    coverage: [],
    generatedAt: new Date(Date.now() - 60_000).toISOString(),
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
  };
  it('treats a missing row as stale (a regen is due)', () => {
    expect(isSignalCacheStale(null)).toBe(true);
  });
  it('is fresh before expiry, stale at/after it', () => {
    expect(isSignalCacheStale(base)).toBe(false);
    expect(isSignalCacheStale({ ...base, expiresAt: new Date(Date.now() - 1).toISOString() })).toBe(true);
  });
  it('treats an unparseable expiry as stale (never trusts a bad timestamp)', () => {
    expect(isSignalCacheStale({ ...base, expiresAt: 'not-a-date' })).toBe(true);
  });
});

describe('readSignalCacheOrLast — the offline open (CUL-1219, GAP-7)', () => {
  beforeEach(() => cancelPendingSignalRegens());

  it('a live read answers live', async () => {
    installCaches({ P: { data: row(), error: null } });
    const read = await readSignalCacheOrLast('P');
    expect(read.fromLast).toBe(false);
    expect(read.row?.findings).toHaveLength(1);
  });

  it('a failed read after an answered one draws the last answered row, and says so', async () => {
    installCaches({ P: { data: row(), error: null } });
    await readSignalCacheOrLast('P');
    installCaches({ P: { data: null, error: { message: 'offline' } } });
    const read = await readSignalCacheOrLast('P');
    expect(read.fromLast).toBe(true);
    expect(read.row?.findings).toHaveLength(1);
  });

  it('"no row" is an answer too: offline it stays no row, never a throw', async () => {
    installCaches({ P: { data: null, error: null } });
    await readSignalCacheOrLast('P');
    installCaches({ P: { data: null, error: { message: 'offline' } } });
    expect(await readSignalCacheOrLast('P')).toEqual({ row: null, lastWord: false, fromLast: true });
  });

  it('a failed read with nothing ever answered still throws (the screen says it could not open)', async () => {
    installCaches({ P: { data: null, error: { message: 'offline' } } });
    await expect(readSignalCacheOrLast('P')).rejects.toBeTruthy();
  });

  it('the kept row is per pet: another pet’s answer never stands in', async () => {
    installCaches({ A: { data: row(), error: null } });
    await readSignalCacheOrLast('A');
    installCaches({ B: { data: null, error: { message: 'offline' } } });
    await expect(readSignalCacheOrLast('B')).rejects.toBeTruthy();
  });

  it('a read in flight across sign-out keeps nothing: the late answer never refills the map (rls-privacy-reviewer)', async () => {
    let release: ((v: CacheResult) => void) | null = null;
    mockedFrom.mockImplementation(() => ({
      select: () => ({ eq: () => ({ order: () => ({ limit: () => ({ maybeSingle: () => new Promise((r) => (release = r)) }) }) }) }),
    }));
    const inFlight = readSignalCacheOrLast('PET_A');
    cancelPendingSignalRegens();
    release!({ data: row({ signal_text: 'A secret finding' }), error: null });
    await inFlight;
    installCaches({ PET_A: { data: null, error: { message: 'offline' } } });
    await expect(readSignalCacheOrLast('PET_A')).rejects.toBeTruthy();
  });

  it('sign-out (`cancelPendingSignalRegens`, from wipeLocalSession) drops every kept row', async () => {
    installCaches({ P: { data: row(), error: null } });
    await readSignalCacheOrLast('P');
    cancelPendingSignalRegens();
    installCaches({ P: { data: null, error: { message: 'offline' } } });
    await expect(readSignalCacheOrLast('P')).rejects.toBeTruthy();
  });
});

// CUL-3465. A row is stamped when its build STARTED and the last build to WRITE stands, so the row
// the server holds can be the earlier stamped one. Each read is asked and answered by hand.
describe('two builds that overlapped: a warning the server holds is never lost to its stamp', () => {
  type Reply = (v: { data: unknown; error: null }) => void;
  let asks: Reply[] = [];
  const at = (minute: number) => `2026-12-29T17:0${minute}:00.000Z`;
  const built = (minute: number, findings: unknown[]) => ({ data: { ...row({ findings }), generated_at: at(minute) }, error: null });
  /** Asks a read; its answer is what the caller is handed. */
  const ask = () => {
    const read = readSignalCacheOrLast('P');
    const reply = asks[asks.length - 1];
    return async (v: { data: unknown; error: null }) => { reply(v); return (await read).row; };
  };
  const held = () => lastAnsweredSignal('P')?.row?.findings ?? [];
  const other = { rank: 0, text: 'x', finding: { type: 'symptom_chronicity', priorityClass: 'safety', symptomType: 'vomit', tier: 'soft' } };

  beforeEach(() => {
    cancelPendingSignalRegens();
    asks = [];
    mockedFrom.mockImplementation(() => {
      const chain: Record<string, unknown> = {};
      Object.assign(chain, { select: () => chain, eq: () => chain, order: () => chain, limit: () => chain, maybeSingle: () => new Promise((r) => asks.push(r as Reply)) });
      return chain;
    });
  });

  it('the calm row read first: the warning asked for after it is handed to the caller, and kept', async () => {
    await ask()(built(2, []));
    const answered = await ask()(built(1, [safetyFinding()]));
    expect(answered?.findings).toHaveLength(1);
    expect(held()).toHaveLength(1);
  });

  it('the warning read first: a calm row asked for before it lands late, and takes nothing down', async () => {
    const slow = ask();
    await ask()(built(1, [safetyFinding()]));
    expect((await slow(built(2, [])))?.findings).toHaveLength(1);
    expect(lastAnsweredSignal('P')?.row?.generatedAt).toBe(at(2));
  });

  it('asked for while the calm read was still out, it counts too', async () => {
    const calm = ask();
    const warned = ask();
    await calm(built(2, []));
    await warned(built(1, [safetyFinding()]));
    expect(held()).toHaveLength(1);
  });

  // Reads in flight together can be served in either order, so the order they were asked proves
  // nothing. The loud cost: a slow reply can bring back a warning since resolved.
  it('asked for first and answered last, the warning counts, until the next read', async () => {
    const slow = ask();
    await ask()(built(2, []));
    expect((await slow(built(1, [safetyFinding()])))?.findings).toHaveLength(1);
    await ask()(built(2, []));
    expect(held()).toEqual([]);
  });

  it('a calm row asked for after the warning was, and before it landed, takes nothing down', async () => {
    const warned = ask();
    const calm = ask();
    await warned(built(1, [safetyFinding()]));
    await calm(built(2, []));
    expect(held()).toHaveLength(1);
  });

  it('the calm row that carried it does not make it newer: a read asked since clears it', async () => {
    const calm = ask();
    await ask()(built(1, [safetyFinding()]));
    const since = ask();
    await calm(built(2, []));
    expect(held()).toHaveLength(1);
    await since(built(2, []));
    expect(held()).toEqual([]);
  });

  it('a warning only the later built row holds stays beside it', async () => {
    await ask()(built(2, [other]));
    await ask()(built(1, [safetyFinding()]));
    expect(held().map((f) => f.finding.type)).toEqual(['intake_decline', 'symptom_chronicity']);
  });

  it('a third overlapping build adds its own, though it is stamped earliest', async () => {
    await ask()(built(3, []));
    await ask()(built(2, [safetyFinding()]));
    await ask()(built(1, [other]));
    expect(held()).toHaveLength(2);
  });

  it('and still does when it was asked for before the second one, and lands after it', async () => {
    await ask()(built(3, []));
    const third = ask();
    await ask()(built(2, [safetyFinding()]));
    await third(built(1, [other]));
    expect(held()).toHaveLength(2);
  });

  it.each([['a row built later', 3], ['the calm row, still what the server holds', 2]])('%s, asked for after, takes it down', async (_name, minute) => {
    await ask()(built(2, []));
    await ask()(built(1, [safetyFinding()]));
    await ask()(built(minute, []));
    expect(held()).toEqual([]);
  });

  it('the calm row asked for before the warning, answering last, does not', async () => {
    await ask()(built(2, []));
    const slow = ask();
    await ask()(built(1, [safetyFinding()]));
    await slow(built(2, []));
    expect(held()).toHaveLength(1);
  });

  it('a warning both rows held, last read from the earlier one, survives a late calm row too', async () => {
    await ask()(built(2, [safetyFinding()]));
    const slow = ask();
    await ask()(built(1, [safetyFinding()]));
    await slow(built(3, []));
    expect(held()).toHaveLength(1);
  });

  it('an older calm row, or the same row again, tells no screen anything', async () => {
    await ask()(built(2, []));
    await ask()(built(1, [safetyFinding()]));
    const heard = jest.fn();
    const stop = onSignalAnswered(heard);
    await ask()(built(1, []));
    await ask()(built(1, [safetyFinding()]));
    stop();
    expect(heard).not.toHaveBeenCalled();
  });
});

describe('readSignalsAndRefresh', () => {
  it('returns each pet\'s findings keyed by id', async () => {
    installCaches({
      A: { data: row({ findings: [safetyFinding(0)] }), error: null },
      B: { data: row({ findings: [] }), error: null },
    });
    const byPet = await readSignalsAndRefresh(['A', 'B']);
    expect(byPet.get('A')).toHaveLength(1);
    expect(byPet.get('B')).toEqual([]);
  });

  it('isolates a per-pet read failure — one pet erroring never drops another', async () => {
    // readSignalCache throws when the row carries an error; readSignalsAndRefresh
    // must catch PER pet so B's real finding still surfaces.
    installCaches({
      A: { data: null, error: { message: 'boom' } },
      B: { data: row({ findings: [safetyFinding(0)] }), error: null },
    });
    const byPet = await readSignalsAndRefresh(['A', 'B']);
    expect(byPet.get('A')).toEqual([]); // failed read → empty, not a throw
    expect(byPet.get('B')).toHaveLength(1); // unaffected
  });

  it('kicks an off-path regen only for a stale/missing cache, not a fresh one', async () => {
    installCaches({
      fresh: { data: row({ expires_at: new Date(Date.now() + 3_600_000).toISOString() }), error: null },
      stale: { data: row({ expires_at: new Date(Date.now() - 1_000).toISOString() }), error: null },
      missing: { data: null, error: null },
    });
    await readSignalsAndRefresh(['fresh', 'stale', 'missing']);
    await flush(); // let the fire-and-forget regens drain
    const regenned = mockedInvoke.mock.calls.map((c) => (c[1] as { body: { petId: string } }).body.petId);
    expect(regenned).toContain('stale');
    expect(regenned).toContain('missing');
    expect(regenned).not.toContain('fresh');
  });

  it('never throws and returns an entry for every pet even when all reads fail', async () => {
    installCaches({}); // every pet → {data:null,error:null} → [] (no throw)
    const byPet = await readSignalsAndRefresh(['A', 'B', 'C']);
    expect([...byPet.keys()].sort()).toEqual(['A', 'B', 'C']);
    expect(byPet.get('A')).toEqual([]);
  });
});

describe('regenerateSignal — signalTick on success (B-150 reactive refresh)', () => {
  it('bumps signalTick after a successful regen so the Signal + banner re-read', async () => {
    useSyncStore.setState({ signalTick: 0 });
    mockedInvoke.mockResolvedValue({ error: null });
    const { error } = await regenerateSignal('A');
    expect(error).toBeNull();
    expect(useSyncStore.getState().signalTick).toBe(1);
  });

  it('does NOT bump signalTick when the regen fails (no phantom refresh, no re-read loop)', async () => {
    useSyncStore.setState({ signalTick: 0 });
    mockedInvoke.mockResolvedValue({ error: { message: 'boom' } });
    const { error } = await regenerateSignal('A');
    expect(error).toBe('boom');
    expect(useSyncStore.getState().signalTick).toBe(0);
  });
});

describe('triggerSignalRegenDebounced — acknowledgment flag (SR-3 §5.3)', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    useSyncStore.setState({ signalAcknowledging: {} });
    mockedInvoke.mockResolvedValue({ error: null });
  });
  afterEach(() => {
    jest.clearAllTimers();
    jest.useRealTimers();
  });

  it('raises the ack the moment a log schedules a regen, before the debounce fires', () => {
    triggerSignalRegenDebounced('pet-a', 5000);
    expect(useSyncStore.getState().signalAcknowledging['pet-a']).toBe(true);
    // Per-pet — a background pet is never acked by this pet's log.
    expect(useSyncStore.getState().signalAcknowledging['pet-b']).toBeUndefined();
  });

  // CUL-1947 — the phone's own reads re-run on the write, never on the server's answer.
  it('bumps the record tick the moment a write schedules a regen, whether the regen never runs or fails', async () => {
    useSyncStore.setState({ recordTick: 0, signalTick: 0 });
    mockedInvoke.mockResolvedValue({ error: { message: 'offline' } });
    triggerSignalRegenDebounced('pet-a', 5000);
    // Before the debounce: the regen has not run at all.
    expect(useSyncStore.getState().recordTick).toBe(1);
    await jest.advanceTimersByTimeAsync(5000);
    // The regen ran and failed: no signalTick, and the record tick stands.
    expect(mockedInvoke).toHaveBeenCalled();
    expect(useSyncStore.getState().signalTick).toBe(0);
    expect(useSyncStore.getState().recordTick).toBe(1);
  });

  it('clears the ack when the debounced regen settles (the picture landed)', async () => {
    triggerSignalRegenDebounced('pet-a', 5000);
    expect(useSyncStore.getState().signalAcknowledging['pet-a']).toBe(true);
    await jest.advanceTimersByTimeAsync(5000);
    expect(useSyncStore.getState().signalAcknowledging['pet-a']).toBe(false);
  });

  it('clears the ack even when the regen FAILS (fail-quiet — never stranded up)', async () => {
    mockedInvoke.mockResolvedValue({ error: { message: 'boom' } });
    triggerSignalRegenDebounced('pet-a', 5000);
    expect(useSyncStore.getState().signalAcknowledging['pet-a']).toBe(true);
    await jest.advanceTimersByTimeAsync(5000);
    expect(useSyncStore.getState().signalAcknowledging['pet-a']).toBe(false);
  });

  it('a rapid second log keeps the ack up (debounce resets; only the final regen clears it)', async () => {
    triggerSignalRegenDebounced('pet-a', 5000);
    await jest.advanceTimersByTimeAsync(3000); // partway through the first debounce
    triggerSignalRegenDebounced('pet-a', 5000); // second log resets the timer
    expect(useSyncStore.getState().signalAcknowledging['pet-a']).toBe(true);
    await jest.advanceTimersByTimeAsync(3000); // first timer would have fired here — it was cleared
    expect(useSyncStore.getState().signalAcknowledging['pet-a']).toBe(true);
    await jest.advanceTimersByTimeAsync(2000); // the second debounce fires + settles
    expect(useSyncStore.getState().signalAcknowledging['pet-a']).toBe(false);
  });

  it('a SUPERSEDED overlapping regen does not clear a newer log\'s ack (generation guard)', async () => {
    // The race code-reviewer found: log A's debounce fires (its timer is deleted), then a
    // new log B arrives while A's regen network call is still in flight — clearTimeout
    // can't cancel it, so two regens run. A (the superseded call) settling first must NOT
    // clear the flag that now belongs to B.
    let resolveA!: (v: { error: null }) => void;
    mockedInvoke.mockReturnValueOnce(new Promise((r) => (resolveA = r))); // A's invoke hangs
    mockedInvoke.mockResolvedValue({ error: null }); // B's invoke resolves

    triggerSignalRegenDebounced('pet-a', 5000); // log A → generation 1
    await jest.advanceTimersByTimeAsync(5000); // A's debounce fires; regen A now in flight
    expect(useSyncStore.getState().signalAcknowledging['pet-a']).toBe(true);

    triggerSignalRegenDebounced('pet-a', 5000); // log B → generation 2 (A's timer already gone)

    resolveA({ error: null }); // A settles FIRST
    await jest.advanceTimersByTimeAsync(0); // flush A's .finally — its generation (1) is stale
    expect(useSyncStore.getState().signalAcknowledging['pet-a']).toBe(true); // held for B

    await jest.advanceTimersByTimeAsync(5000); // B's debounce fires + settles → clears
    expect(useSyncStore.getState().signalAcknowledging['pet-a']).toBe(false);
  });

  it('the fail-quiet ceiling clears a hung regen, and each log renews it', async () => {
    mockedInvoke.mockReturnValue(new Promise(() => {})); // every regen hangs (never settles)
    triggerSignalRegenDebounced('pet-a', 5000); // ceiling at 5000 + 10000 = 15000
    await jest.advanceTimersByTimeAsync(5000); // debounce fires; regen hangs
    expect(useSyncStore.getState().signalAcknowledging['pet-a']).toBe(true);

    triggerSignalRegenDebounced('pet-a', 5000); // renews the ceiling (→ ~t=20000)
    await jest.advanceTimersByTimeAsync(11_000); // t=16000, PAST the first ceiling (15000)
    expect(useSyncStore.getState().signalAcknowledging['pet-a']).toBe(true); // renewed, still up

    await jest.advanceTimersByTimeAsync(5000); // t=21000, past the renewed ceiling → fail-quiet
    expect(useSyncStore.getState().signalAcknowledging['pet-a']).toBe(false);
  });
});

// ── CUL-1105: a read that landed after the Signal was built ─────────────────────────────
describe('a read the Signal may not have seen rebuilds it, as a log, under one key (CUL-1105)', () => {
  const BUILT = '2026-11-11T02:00:05.000Z';
  const AFTER: Near = { updatedAt: '2026-11-11T02:00:40+00:00', afterBuild: true };
  // Written while the rebuild ran: before the row's generated_at, inside the margin.
  const RACE: Near = { updatedAt: '2026-11-11T02:00:03+00:00', afterBuild: false };
  const fresh = (generatedAt: string | null = BUILT): SignalCacheRow => ({
    signalText: null,
    isBuilding: false,
    findings: [],
    coverage: [],
    generatedAt,
    expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
  });
  const reasons = () => mockedInvoke.mock.calls.map((c) => (c[1] as { body: { petId: string; reason: string } }).body);
  const rebuild = async (petId: string, row: SignalCacheRow) => {
    const key = await landedReadRebuildKey(petId, row);
    if (key) await regenerateForLandedRead(petId, key);
    return key;
  };

  beforeEach(() => {
    cancelPendingSignalRegens();
    mockOwed.clear(); // CUL-2846: no debt carried in from another describe's triggers
    mockedInvoke.mockReset().mockResolvedValue({ data: {}, error: null });
    mockReadNear.mockReset().mockResolvedValue(null);
    mockVisitMoved.mockReset().mockResolvedValue(null);
  });
  afterEach(() => {
    mockReadNear.mockReset().mockResolvedValue(null);
    mockVisitMoved.mockReset().mockResolvedValue(null);
  });

  // CUL-2842 (adversarial pass 1): the visits drain's rebuild is an in-memory timer, and a push
  // that committed but lost its response never re-arms it. A visit corrected to a call after
  // the build is the backstop's to catch on the next open.
  it('a visit corrected to a call after the build rebuilds once per row, asked with the row’s generated_at', async () => {
    mockVisitMoved.mockResolvedValue(AFTER);
    expect(await rebuild('nyx', fresh())).not.toBeNull();
    expect(mockVisitMoved).toHaveBeenCalledWith('nyx', BUILT, LANDED_READ_RACE_MS);
    expect(reasons()).toEqual([expect.objectContaining({ petId: 'nyx', reason: 'log' })]);
    expect(await landedReadRebuildKey('nyx', fresh())).toBeNull();
  });

  it('a visit moved inside the margin rebuilds once per visit version; none moved, none rebuilds', async () => {
    mockVisitMoved.mockResolvedValue(RACE);
    expect(await rebuild('nyx', fresh())).not.toBeNull();
    expect(await landedReadRebuildKey('nyx', fresh('2026-11-11T02:00:15.000Z'))).toBeNull();
    mockVisitMoved.mockResolvedValue(null);
    expect(await landedReadRebuildKey('milo', fresh())).toBeNull();
  });

  it('pass 2 (B1): a moved visit is asked on an EXPIRED row too, and keys a log rebuild', async () => {
    mockReadNear.mockResolvedValue(AFTER);
    mockVisitMoved.mockResolvedValue(AFTER);
    const expired = { ...fresh(), expiresAt: new Date(Date.now() - 1000).toISOString() };
    expect(await rebuild('nyx', expired)).not.toBeNull();
    expect(mockReadNear).not.toHaveBeenCalled(); // a READ on an expired row stays the expiry's
    expect(reasons()).toEqual([expect.objectContaining({ petId: 'nyx', reason: 'log' })]);
  });

  it('pass 2 (B2): a failing read check falls through to the visit check', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      mockReadNear.mockRejectedValue(new Error('db gone'));
      mockVisitMoved.mockResolvedValue(AFTER);
      expect(await landedReadRebuildKey('nyx', fresh())).not.toBeNull();
    } finally {
      warn.mockRestore();
    }
  });

  it('a failed visit check keeps the cached Signal and does not throw', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      mockVisitMoved.mockRejectedValue(new Error('db gone'));
      await expect(landedReadRebuildKey('nyx', fresh())).resolves.toBeNull();
    } finally {
      warn.mockRestore();
    }
  });

  it('asks the copy with the row’s own generated_at and the race margin', async () => {
    mockReadNear.mockResolvedValue(AFTER);
    expect(await landedReadRebuildKey('nyx', fresh())).not.toBeNull();
    expect(mockReadNear).toHaveBeenCalledWith('nyx', BUILT, LANDED_READ_RACE_MS);
    mockReadNear.mockResolvedValue(null);
    expect(await landedReadRebuildKey('nyx', fresh())).toBeNull();
  });

  it('the margin covers a rebuild’s load-to-insert span (at least a minute)', () => {
    expect(LANDED_READ_RACE_MS).toBeGreaterThanOrEqual(60_000);
  });

  it('an expired or missing row is the expiry’s rebuild, not this one', async () => {
    mockReadNear.mockResolvedValue(AFTER);
    expect(await landedReadRebuildKey('nyx', null)).toBeNull();
    expect(await landedReadRebuildKey('nyx', { ...fresh(), expiresAt: new Date(Date.now() - 1000).toISOString() })).toBeNull();
    expect(await landedReadRebuildKey('nyx', fresh(null))).toBeNull();
    expect(mockReadNear).not.toHaveBeenCalled();
  });

  it('a failed local read keeps the cached Signal and does not throw', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      mockReadNear.mockRejectedValue(new Error('db gone'));
      await expect(landedReadRebuildKey('nyx', fresh())).resolves.toBeNull();
    } finally {
      warn.mockRestore();
    }
  });

  it('the rebuild goes as a log, so the cap never turns it away (CUL-2059)', async () => {
    mockReadNear.mockResolvedValue(AFTER);
    await rebuild('nyx', fresh());
    expect(reasons()).toEqual([expect.objectContaining({ petId: 'nyx', reason: 'log' })]);
  });

  it('after the build: once per row, so the tick its success bumps cannot loop it', async () => {
    mockReadNear.mockResolvedValue(AFTER);
    expect(await rebuild('nyx', fresh())).not.toBeNull();
    expect(await landedReadRebuildKey('nyx', fresh())).toBeNull();
    // Another pet's row at the same instant is its own key.
    expect(await landedReadRebuildKey('milo', fresh())).not.toBeNull();
  });

  it('the race (adversarial pass 2): a read written mid-rebuild, app killed in the debounce, rebuilds on the next open', async () => {
    // On the next launch the copy already holds the read, so the writer arms nothing; the
    // read sorts before the row that missed it.
    mockReadNear.mockResolvedValue(RACE);
    expect(await rebuild('nyx', fresh())).not.toBeNull();
    expect(reasons()).toEqual([expect.objectContaining({ petId: 'nyx', reason: 'log' })]);
  });

  it('the race rebuilds once per READ: the next row, still inside the margin of that read, does not chain', async () => {
    mockReadNear.mockResolvedValue(RACE);
    await rebuild('nyx', fresh());
    // The rebuild's own row, 10s later: the same read is still inside its margin.
    expect(await landedReadRebuildKey('nyx', fresh('2026-11-11T02:00:15.000Z'))).toBeNull();
    expect(await landedReadRebuildKey('nyx', fresh('2026-11-11T02:00:25.000Z'))).toBeNull();
    expect(mockedInvoke).toHaveBeenCalledTimes(1);
    // A newer read is a new key.
    mockReadNear.mockResolvedValue({ updatedAt: '2026-11-11T02:00:20+00:00', afterBuild: false });
    expect(await landedReadRebuildKey('nyx', fresh('2026-11-11T02:00:25.000Z'))).not.toBeNull();
  });

  it('a rebuild that FAILED releases its key, so the next open asks again', async () => {
    mockReadNear.mockResolvedValue(RACE);
    mockedInvoke.mockResolvedValue({ data: null, error: { message: 'offline' } });
    await rebuild('nyx', fresh());
    expect(await landedReadRebuildKey('nyx', fresh())).not.toBeNull();
  });

  it('a sign-out forgets every key (account state)', async () => {
    mockReadNear.mockResolvedValue(AFTER);
    await rebuild('nyx', fresh());
    cancelPendingSignalRegens();
    expect(await landedReadRebuildKey('nyx', fresh())).not.toBeNull();
  });

  it('the cross-pet banner rebuilds a fresh row that missed a read, as a log, and leaves the rest', async () => {
    const at = (iso: string) => ({ data: { ...row(), generated_at: iso } as SignalSelectRow, error: null });
    installCaches({ landed: at(BUILT), quiet: at('2026-11-11T02:00:06.000Z') });
    mockReadNear.mockImplementation(async (petId: string) => (petId === 'landed' ? AFTER : null));
    await readSignalsAndRefresh(['landed', 'quiet']);
    await flush();
    expect(reasons()).toEqual([expect.objectContaining({ petId: 'landed', reason: 'log' })]);
  });

  it('a sign-out while the banner reads arms no rebuild for the outgoing account’s pets (CUL-642’s class)', async () => {
    const at = (iso: string) => ({ data: { ...row(), generated_at: iso } as SignalSelectRow, error: null });
    installCaches({
      landed: at(BUILT),
      expired: { data: row({ expires_at: new Date(Date.now() - 1_000).toISOString() }), error: null },
    });
    mockReadNear.mockImplementation(async () => {
      notifySignedOut(); // the wipe lands while the copy is being read
      return AFTER;
    });
    await readSignalsAndRefresh(['landed', 'expired']);
    await flush();
    expect(mockedInvoke).not.toHaveBeenCalled();
  });
});

// ── CUL-2846: a rebuild owed needs no clock ─────────────────────────────────────────────
// A phone running five minutes slow stamps a visit it corrected to a call BEFORE the Signal's
// server-stamped generated_at less the margin, so `visitMovedNearBuild` finds nothing (stubbed
// to null below, which is what it returns for that row). The rebuild the write armed is an
// in-memory timer; the app is killed inside its debounce. Only the debt on disk is left.
describe('a rebuild the phone still owes is caught on the next open, whatever its clock (CUL-2846)', () => {
  const BUILT = '2026-11-20T17:00:00.000Z';
  const fresh = (): SignalCacheRow => ({
    signalText: null,
    isBuilding: false,
    findings: [],
    coverage: [],
    generatedAt: BUILT,
    expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
  });
  const reasons = () => mockedInvoke.mock.calls.map((c) => (c[1] as { body: { petId: string; reason: string } }).body);
  // The app is swiped away: every timer and every in-memory key is gone, the disk is not.
  const killApp = () => {
    jest.clearAllTimers();
    cancelPendingSignalRegens();
  };

  beforeEach(() => {
    jest.useFakeTimers();
    cancelPendingSignalRegens();
    mockOwed.clear();
    mockPetUnsent.clear();
    mockOwedReadFails = false;
    mockedInvoke.mockReset().mockResolvedValue({ data: {}, error: null });
    mockReadNear.mockReset().mockResolvedValue(null);
    mockVisitMoved.mockReset().mockResolvedValue(null); // the slow clock: no time check fires
  });
  afterEach(() => {
    killApp();
    jest.useRealTimers();
  });

  it('slow clock, app killed before the write’s own rebuild: the next open rebuilds, as a log', async () => {
    triggerSignalRegenDebounced('nyx'); // the visit drain, after the correction landed
    await jest.advanceTimersByTimeAsync(0);
    killApp(); // inside the 5s debounce
    expect(mockedInvoke).not.toHaveBeenCalled();

    const key = await landedReadRebuildKey('nyx', fresh());
    expect(key).toMatch(/^unseen\|nyx\|/);
    await regenerateForLandedRead('nyx', key as string);
    expect(reasons()).toEqual([expect.objectContaining({ petId: 'nyx', reason: 'log' })]);
    // Settled by the rebuild that read it: the next open asks nothing.
    expect(mockOwed.has('nyx')).toBe(false);
    expect(await landedReadRebuildKey('nyx', fresh())).toBeNull();
  });

  it('the same on an EXPIRED row: the key makes it a log, which the cap never turns away', async () => {
    triggerSignalRegenDebounced('nyx');
    await jest.advanceTimersByTimeAsync(0);
    killApp();
    const expired = { ...fresh(), expiresAt: new Date(Date.now() - 1000).toISOString() };
    expect(await landedReadRebuildKey('nyx', expired)).toMatch(/^unseen\|/);
  });

  it('the write’s own rebuild, left to run, settles the debt (the app stayed alive)', async () => {
    triggerSignalRegenDebounced('nyx');
    await jest.advanceTimersByTimeAsync(5000);
    expect(mockedInvoke).toHaveBeenCalledTimes(1);
    expect(mockOwed.has('nyx')).toBe(false);
    expect(await landedReadRebuildKey('nyx', fresh())).toBeNull();
  });

  it('while this process has the rebuild armed, the backstop leaves it to that one', async () => {
    triggerSignalRegenDebounced('nyx');
    await jest.advanceTimersByTimeAsync(0);
    expect(await landedReadRebuildKey('nyx', fresh())).toBeNull();
  });

  it('a write made while the rebuild runs is still owed after it succeeds', async () => {
    triggerSignalRegenDebounced('nyx');
    await jest.advanceTimersByTimeAsync(0);
    killApp();
    let land!: (v: unknown) => void;
    mockedInvoke.mockImplementationOnce(() => new Promise((r) => { land = r; }));
    const key = (await landedReadRebuildKey('nyx', fresh())) as string;
    const done = regenerateForLandedRead('nyx', key);
    await jest.advanceTimersByTimeAsync(0);
    triggerSignalRegenDebounced('nyx'); // a second correction, mid-rebuild
    await jest.advanceTimersByTimeAsync(0);
    land({ data: {}, error: null });
    await done;
    expect(mockOwed.has('nyx')).toBe(true);
  });

  it('a FAILED rebuild keeps the debt and releases its key, so the next open asks again', async () => {
    triggerSignalRegenDebounced('nyx');
    await jest.advanceTimersByTimeAsync(0);
    killApp();
    mockedInvoke.mockResolvedValue({ data: null, error: { message: 'offline' } });
    const key = (await landedReadRebuildKey('nyx', fresh())) as string;
    await regenerateForLandedRead('nyx', key);
    expect(mockOwed.has('nyx')).toBe(true);
    expect(await landedReadRebuildKey('nyx', fresh())).toBe(key);
  });

  it('pass 2: a rebuild that succeeds while a visits push runs settles nothing (it did not flush visits)', async () => {
    triggerSignalRegenDebounced('nyx');
    await jest.advanceTimersByTimeAsync(0);
    killApp();
    mockVisitPushing = true;
    try {
      const key = (await landedReadRebuildKey('nyx', fresh())) as string;
      await regenerateForLandedRead('nyx', key);
      expect(mockedInvoke).toHaveBeenCalledTimes(1);
      expect(mockOwed.has('nyx')).toBe(true);
    } finally {
      mockVisitPushing = false;
    }
  });

  it('a rebuild refused by the cap settles nothing', async () => {
    triggerSignalRegenDebounced('nyx');
    await jest.advanceTimersByTimeAsync(0);
    killApp();
    mockedInvoke.mockResolvedValue({ data: { cap_reached: true }, error: null });
    await regenerateSignal('nyx', 'refresh');
    expect(mockOwed.has('nyx')).toBe(true);
  });

  it('CUL-2845 not made worse: a debt the rebuild cannot settle (a row still unsent) rebuilds once per launch, never in a loop', async () => {
    triggerSignalRegenDebounced('nyx');
    await jest.advanceTimersByTimeAsync(0);
    killApp();
    mockPetUnsent.add('nyx');
    const key = (await landedReadRebuildKey('nyx', fresh())) as string;
    await regenerateForLandedRead('nyx', key);
    // Its success bumped the tick; the re-read it starts finds the same debt and holds.
    expect(await landedReadRebuildKey('nyx', fresh())).toBeNull();
    expect(mockedInvoke).toHaveBeenCalledTimes(1);
  });

  it('a failed read of the debt falls through to the time checks, which still run', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      mockOwedReadFails = true;
      mockVisitMoved.mockResolvedValue({ updatedAt: '2026-11-20T17:00:40+00:00', afterBuild: true });
      expect(await landedReadRebuildKey('nyx', fresh())).toBe(`row|nyx|${BUILT}`);
    } finally {
      warn.mockRestore();
    }
  });

  it('nothing owed and nothing moved: no rebuild', async () => {
    expect(await landedReadRebuildKey('nyx', fresh())).toBeNull();
  });
});
