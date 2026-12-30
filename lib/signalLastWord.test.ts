// CUL-3528: once the server has said "no row", a kept row is not its last
// word. The real `lib/signal.ts` and the real contact check, each read asked and answered by hand.
import { DatabaseSync } from 'node:sqlite';

let mockDb: InstanceType<typeof DatabaseSync>;
type Params = (string | number | null)[];
jest.mock('./db', () => ({
  getDb: () => ({
    getAllAsync: async (sql: string, params: Params = []) => mockDb.prepare(sql).all(...params),
    runAsync: async (sql: string, params: Params = []) => mockDb.prepare(sql).run(...params),
  }),
  countRecordGaps: async () => ({ unsent: 0, refused: 0 }),
}));
jest.mock('./sync', () => ({ syncPendingEvents: jest.fn(), syncPendingMeals: jest.fn() }));
type Reply = { data: unknown; error: unknown };
let mockAsks: ((r: Reply) => void)[] = [];
jest.mock('./supabase', () => {
  const chain: Record<string, unknown> = { maybeSingle: () => new Promise((r) => mockAsks.push(r)) };
  for (const k of ['select', 'eq', 'order', 'limit']) chain[k] = () => chain;
  return { supabase: { from: () => chain } };
});

import { applyColumnUpgrades, BASE_SCHEMA_SQL } from './localSchema';
import { cancelPendingSignalRegens, lastAnsweredSignal, onSignalAnswered, readSignalCacheOrLast, signalThatCounts, type SignalCacheRow } from './signal';
import { buildForAppointment } from './getReadyBuild';
import type { Rundown } from './rundown';
import { petHasOpenWarning } from './vetContactMoment';
import { carryUnanswered } from './worthRaisingCarry';

const HOUR = 3_600_000;
const NOW = Date.now();
const iso = (hours: number) => new Date(NOW + hours * HOUR).toISOString();
const warning = { rank: 0, text: 'w', finding: { type: 'symptom_chronicity', priorityClass: 'safety', symptomType: 'vomit', tier: 'firm' } };
const recheck = { rank: 1, text: 'r', finding: { type: 'weight_recheck', priorityClass: 'insight' } };
const steady = { rank: 2, text: 's', finding: { type: 'reflection', priorityClass: 'insight', symptomType: 'vomit', direction: 'flat' } };
const built = (hoursAgo: number, findings: unknown[] = []): Reply => ({
  data: { signal_text: 'words', is_building: false, findings, coverage: [{ type: 'rate_meals' }], engine_flags: null, generated_at: iso(-hoursAgo), expires_at: iso(12) },
  error: null,
});
const none: Reply = { data: null, error: null };
const down: Reply = { data: null, error: { message: 'offline' } };

/** Asks a read now. What it returns answers it. */
const ask = () => {
  const read = readSignalCacheOrLast('P');
  const reply = mockAsks[mockAsks.length - 1];
  return async (r: Reply) => { reply(r); return read; };
};
const read = (r: Reply) => ask()(r);
const held = () => lastAnsweredSignal('P');
const types = () => held()?.row?.findings.map((f) => f.finding.type);

beforeEach(() => {
  cancelPendingSignalRegens();
  mockAsks = [];
});

describe('is this row the server’s last word?', () => {
  it('a row it answered with is; after "no row" the same row is kept and is not', async () => {
    expect(await read(built(1, [steady]))).toMatchObject({ lastWord: true, fromLast: false });
    expect(await read(none)).toMatchObject({ row: { generatedAt: iso(-1) }, lastWord: false, serverEmpty: true });
    expect(held()?.lastWord).toBe(false);
  });

  // The spec's "no connection" (docs/nyx-record-requirements.md): the shared row stands, and only the
  // read that failed is told it was not answered.
  it('a read that failed is not answered with it, and leaves the shared row as it was', async () => {
    await read(built(1, [steady]));
    expect(await read(down)).toMatchObject({ lastWord: false, fromLast: true });
    expect(held()?.lastWord).toBe(true);
    await read(none);
    await read(down);
    expect(held()?.lastWord).toBe(false);
  });

  it.each([['the build it deleted', 3], ['a newer build, deleted too', 2]])('a slow read asked before "no row", bringing %s, is not', async (_what, age) => {
    await read(built(3));
    const slow = ask();
    await read(none);
    await slow(built(age));
    expect(held()?.lastWord).toBe(false);
  });

  it('nor is the build it deleted when a later read brings that back; the next build is', async () => {
    await read(built(3));
    await read(none);
    await read(built(3));
    expect(held()?.lastWord).toBe(false);
    await read(built(0));
    expect(held()?.lastWord).toBe(true);
  });

  it('a "no row" asked before the kept build landed never marks that build gone: the next read of it settles it', async () => {
    const slow = ask();
    await read(built(1, [steady]));
    await slow(none);
    expect(held()?.lastWord).toBe(false);
    await read(built(1, [steady]));
    expect(held()?.lastWord).toBe(true);
  });

  it('a slow row after a first "no row", with nothing kept, is not', async () => {
    const slow = ask();
    await read(none);
    await slow(built(3));
    expect(held()).toMatchObject({ row: { generatedAt: iso(-3) }, lastWord: false });
  });

  // Instance 6: the build that wrote last can be stamped earlier than the one the server deleted.
  it('a rebuilt calm row stamped before the deleted one takes its place', async () => {
    await read(built(1, [steady]));
    await read(none);
    const answered = await read(built(2, [recheck]));
    expect(answered.row?.generatedAt).toBe(iso(-2));
    expect(held()?.lastWord).toBe(true);
  });

  it('and so it does over a slow row, deleted too, that landed meanwhile', async () => {
    const slow = ask();
    await read(none);
    const since = ask();
    await slow(built(1, [steady]));
    expect((await since(built(2))).row?.generatedAt).toBe(iso(-2));
    expect(held()?.lastWord).toBe(true);
  });

  it('every change of the answer is told, and no repeat is', async () => {
    const heard = jest.fn();
    const stop = onSignalAnswered(heard);
    await read(built(1));
    await read(none);
    await read(none);
    await read(down);
    stop();
    expect(heard).toHaveBeenCalledTimes(2);
  });
});

describe('a warning never comes down on "no row"', () => {
  it.each([
    ['"no row"', [none]],
    ['a failed read', [down]],
    ['"no row", and then a calm build stamped earlier', [none, built(2)]],
  ])('%s', async (_what, replies) => {
    await read(built(1, [warning]));
    for (const r of replies) await read(r);
    expect(types()).toEqual(['symptom_chronicity']);
  });

  it('a calm build stamped later, asked for after it, does take it down', async () => {
    await read(built(1, [warning]));
    await read(none);
    await read(built(0));
    expect(types()).toEqual([]);
  });

  it('a slow warning the server has since deleted is still kept', async () => {
    const slow = ask();
    await read(built(1));
    await read(none);
    await slow(built(2, [warning]));
    expect(types()).toEqual(['symptom_chronicity']);
  });
});

describe('what a screen may take from it', () => {
  const row = (findings: unknown[], generatedAt: string | null = iso(-1)): SignalCacheRow =>
    ({ signalText: 'words', isBuilding: false, findings, coverage: [{ type: 'rate_meals' }], generatedAt, expiresAt: iso(12) }) as unknown as SignalCacheRow;

  it('all of the server’s last word, and only the asks of any other', () => {
    const all = row([warning, recheck, steady]);
    expect(signalThatCounts({ row: all, lastWord: true })).toBe(all);
    expect(signalThatCounts({ row: all, lastWord: false })).toMatchObject({ findings: [warning, recheck], coverage: [], signalText: null, generatedAt: iso(-1) });
    expect(signalThatCounts({ row: null, lastWord: false })).toBeNull();
  });

  it('its calm lines stay only where that same build is on the screen', () => {
    const all = row([steady]);
    expect(signalThatCounts({ row: all, lastWord: false }, row([steady]))).toBe(all);
    expect(signalThatCounts({ row: all, lastWord: false }, row([steady], iso(-2)))?.findings).toEqual([]);
    expect(signalThatCounts({ row: all, lastWord: false }, row([warning]))?.findings).toEqual([]);
    expect(signalThatCounts({ row: row([steady], null), lastWord: false }, row([steady], null))?.findings).toEqual([]);
  });

  it('a row cut to its asks never grows its calm half back', () => {
    const asks = row([warning]);
    const cut = signalThatCounts({ row: asks, lastWord: false });
    expect(signalThatCounts({ row: asks, lastWord: false }, cut)).toMatchObject({ coverage: [], signalText: null });
  });

  it('a row that could not be read whole still says so', () => {
    expect(signalThatCounts({ row: { ...row([steady]), findingsUnreadable: true }, lastWord: false })).toMatchObject({ findings: [], findingsUnreadable: true });
  });
});

// The page before a visit took its own read's reply, so a slow calm one hid a warning in hand.
describe('Get ready', () => {
  const page = () => buildForAppointment({ petName: '', tiles: [], pastMedications: [], facts: { courses: [], medItemNames: new Map(), lastVisitAt: null, weighIns: [] } } as unknown as Rundown, 'P', 1, { current: 1 });
  const says = async (built: ReturnType<typeof page>) => {
    const out = await built;
    return { warnings: out.rows.filter((r) => r.source === 'signal' && r.isSafety).length, unread: out.signalUnavailable };
  };
  const answer = (i: number, r: Reply) => mockAsks[i](r);

  it('states the warning another read brought, though its own slow reply is an older calm build', async () => {
    const building = page();
    await read(built(1, [warning]));
    answer(0, built(3, [steady]));
    expect(await says(building)).toEqual({ warnings: 1, unread: false });
  });

  it.each([['"no row"', none], ['no connection', down]])('states the kept warning over %s, and that the Signal was not read', async (_what, reply) => {
    await read(built(1, [warning, steady]));
    const building = page();
    answer(1, reply);
    expect(await says(building)).toEqual({ warnings: 1, unread: true });
  });

  it.each([['"no row"', none], ['no connection', down]])('an old calm row over %s is never a quiet record', async (_what, reply) => {
    await read(built(1));
    const building = page();
    answer(1, reply);
    expect(await says(building)).toEqual({ warnings: 0, unread: true });
  });

  it('a read that never comes back: the kept warning, after one wait and not two', async () => {
    await read(built(1, [warning]));
    jest.useFakeTimers();
    try {
      const building = page();
      await jest.advanceTimersByTimeAsync(4_000);
      expect(mockAsks).toHaveLength(2);
      expect(await says(building)).toEqual({ warnings: 1, unread: true });
    } finally {
      jest.useRealTimers();
    }
  });

  // The carry matches on words alone, on purpose: a rebuild that lost the device's eating check has
  // the same finding without its "Call your vet today", and dropping the earlier row dropped the call.
  it('a rebuild never takes a call it said before off the page: the earlier row stays, marked, though it repeats', async () => {
    await read(built(1, [warning]));
    const building = page();
    answer(1, none);
    const next = await building;
    const [row] = next.rows;
    const said = { ...next, rows: [{ ...row, text: `${row.text} Call your vet today.` }] };
    const rows = carryUnanswered(said, next).rows;
    expect(rows.map((r) => [r.text.includes('Call your vet today'), r.fromBefore === true])).toEqual(expect.arrayContaining([[true, true], [false, false]]));
  });

  it('control: the server’s own empty row is, and no row ever read is not', async () => {
    let building = page();
    answer(0, none);
    expect(await says(building)).toEqual({ warnings: 0, unread: true });
    building = page();
    answer(1, built(0));
    expect(await says(building)).toEqual({ warnings: 0, unread: false });
  });
});

// Instance 1.
describe('a contact’s saved check', () => {
  beforeEach(async () => {
    mockDb = new DatabaseSync(':memory:');
    mockDb.exec(BASE_SCHEMA_SQL);
    await applyColumnUpgrades(async (sql: string) => { mockDb.exec(sql); });
  });
  const open = async (r: Reply) => {
    const answer = petHasOpenWarning('P');
    mockAsks[mockAsks.length - 1](r);
    return answer;
  };

  it('control: the server’s own calm row is the sure no', async () => {
    await read(built(1, [steady]));
    expect(await open(built(1, [steady]))).toBe(false);
  });

  it('never shows from a calm row the server no longer has', async () => {
    await read(built(1, [steady]));
    expect(await open(none)).toBe(true);
  });
});
