// Links PR-02 (CUL-3180) — the phone's copy of event_links, push and pull.
//
// Done when (spec docs/nyx-links-requirements.md §8 criteria 5 and 10): a link added offline
// shows on a second phone after sync, a removal syncs with its fields already empty, a phone
// clip syncs as a marker with no file, and the table is pulled and wiped whatever the flag
// says.
//
// Two phones, each a real node:sqlite database built from the production DDL, share one
// emulated server that does what migration 132 does: the guard (the caller's log, frozen
// identity, removed stays removed, a live write onto a removed log lands removed), the scrub
// (a removed row holds no url, title, label, site_name or holder_id), the server's own
// created_at and updated_at, and G4 (removing a log removes its links). The production
// drains, writers and pull run unmodified over them.

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { DatabaseSync } = require('node:sqlite');
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

type Row = Record<string, unknown>;
type ServerError = { code: string; message: string };
type Db = InstanceType<typeof DatabaseSync>;

const mockLocal: { db: Db | null; hangsOn?: string } = { db: null };

const mockServer = {
  rows: new Map<string, Map<string, Row>>(),
  /** Every upsert payload the server received, per table, in order. */
  payloads: [] as { table: string; rows: Row[] }[],
  /** A row id named here is refused with this, whatever it carries. */
  refuse: new Map<string, ServerError>(),
  /** The server's clock: strictly increasing, always later than any phone's fixture time. */
  tick: 0,
};

function mockNow(): string {
  mockServer.tick += 1;
  return new Date(Date.UTC(2026, 11, 16, 12, 0, mockServer.tick)).toISOString();
}

function mockTable(table: string): Map<string, Row> {
  if (!mockServer.rows.has(table)) mockServer.rows.set(table, new Map());
  return mockServer.rows.get(table)!;
}

const LINK_ADDRESS_RE = /^[Hh][Tt][Tt][Pp]([Ss])?:\/\/[^ \t\r\n/?#@:\\]+(:[0-9]{1,5})?([/?#][^ \t\r\n]*)?$/;
const GUARD_MESSAGE = 'event_links: pet_id must be the caller\'s pet and event_id that pet\'s log';

/** Migration 132, one row: the guard, then the scrub, then the server's time. */
function mockWriteLink(proposed: Row): ServerError | null {
  if (mockServer.refuse.has(String(proposed.id))) return mockServer.refuse.get(String(proposed.id))!;
  if ('created_at' in proposed || 'local_uri' in proposed || 'thumb_local_uri' in proposed) {
    return { code: '42703', message: 'column not granted' };
  }
  const links = mockTable('event_links');
  const old = links.get(String(proposed.id));
  const log = mockTable('events').get(String(proposed.event_id));
  const next: Row = { ...proposed };
  if (old) {
    for (const k of ['event_id', 'pet_id', 'source']) {
      if (old[k] !== next[k]) return { code: '23514', message: GUARD_MESSAGE };
    }
    if (old.deleted_at != null && next.deleted_at == null) next.deleted_at = old.deleted_at;
    next.created_at = old.created_at;
  } else {
    if (!log || log.pet_id !== next.pet_id) return { code: '23514', message: GUARD_MESSAGE };
    next.created_at = mockNow();
  }
  if (next.deleted_at == null && log?.deleted_at != null) next.deleted_at = mockNow();
  if (next.deleted_at != null) {
    next.url = null; next.title = null; next.label = null; next.site_name = null; next.holder_id = null;
  }
  // The CHECKs.
  if (next.source === 'link' && ((next.url != null) !== (next.deleted_at == null))) {
    return { code: '23514', message: 'el_link_address' };
  }
  if (next.source === 'link' && next.url != null && !LINK_ADDRESS_RE.test(String(next.url))) {
    return { code: '23514', message: 'el_link_address' };
  }
  if (next.source === 'device' && (next.url != null || next.title != null || next.site_name != null || next.preview_status != null)) {
    return { code: '23514', message: 'el_device_has_no_address' };
  }
  next.updated_at = mockNow();
  links.set(String(next.id), next);
  return null;
}

/** events, with 132's G4 sweep on the removal of a log. */
function mockWriteEvent(proposed: Row): void {
  const events = mockTable('events');
  const old = events.get(String(proposed.id));
  events.set(String(proposed.id), { ...proposed, updated_at: mockNow() });
  if ((old?.deleted_at ?? null) === null && proposed.deleted_at != null) {
    for (const link of mockTable('event_links').values()) {
      if (link.event_id === proposed.id && link.deleted_at == null) {
        Object.assign(link, {
          deleted_at: proposed.deleted_at, url: null, title: null, label: null, site_name: null,
          holder_id: null, updated_at: mockNow(),
        });
      }
    }
  }
}

function mockUpsert(table: string, payload: Row[]): { data: { id: string }[] | null; error: ServerError | null } {
  mockServer.payloads.push({ table, rows: payload.map((r) => ({ ...r })) });
  if (table === 'event_links') {
    // One statement: every row lands or none does.
    const before = new Map(mockTable('event_links'));
    for (const row of payload) {
      const error = mockWriteLink(row);
      if (error) {
        mockServer.rows.set('event_links', before);
        return { data: null, error };
      }
    }
  } else if (table === 'events') {
    for (const row of payload) mockWriteEvent(row);
  } else {
    for (const row of payload) mockTable(table).set(String(row.id), { ...row });
  }
  return { data: payload.map((r) => ({ id: String(r.id) })), error: null };
}

/** A read: select(cols) then any of in / gte / order / range, awaited. */
function mockSelect(table: string, cols: string) {
  const filters: ((r: Row) => boolean)[] = [];
  const pick = (r: Row): Row => {
    if (cols === '*' || table !== 'event_links') return { ...r };
    const out: Row = {};
    for (const c of cols.split(',').map((x) => x.trim())) out[c] = r[c] ?? null;
    return out;
  };
  const q: Record<string, unknown> = {
    in: (col: string, vals: unknown[]) => { filters.push((r) => vals.includes(r[col])); return q; },
    gte: (col: string, v: string) => { filters.push((r) => String(r[col]) >= v); return q; },
    order: () => q,
    range: () => q,
    eq: (col: string, v: unknown) => { filters.push((r) => r[col] === v); return q; },
    is: () => q,
    not: () => q,
    lte: () => q,
    limit: () => q,
    maybeSingle: async () => ({ data: null, error: null }),
    single: async () => ({ data: null, error: null }),
  };
  q.then = (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) => {
    const rows = table === 'event_links' || table === 'events'
      ? [...mockTable(table).values()].filter((r) => filters.every((f) => f(r))).map(pick)
      : [];
    return Promise.resolve({ data: rows, error: null }).then(res, rej);
  };
  return q;
}

function mockAdapter() {
  const db = () => {
    if (!mockLocal.db) throw new Error('no local database');
    return mockLocal.db;
  };
  return {
    runAsync: async (sql: string, params: unknown[] = []) => {
      if (mockLocal.hangsOn !== undefined && params[0] === mockLocal.hangsOn) await new Promise(() => {});
      const r = db().prepare(sql).run(...(params as never[]));
      return { changes: Number(r.changes), lastInsertRowId: Number(r.lastInsertRowid) };
    },
    getAllAsync: async (sql: string, params: unknown[] = []) => db().prepare(sql).all(...(params as never[])),
    getFirstAsync: async (sql: string, params: unknown[] = []) =>
      db().prepare(sql).get(...(params as never[])) ?? null,
    execAsync: async (sql: string) => { db().exec(sql); },
    withTransactionAsync: async (cb: () => Promise<void>) => { await cb(); },
  };
}

jest.mock('expo-sqlite', () => ({ openDatabaseSync: () => mockAdapter() }));
jest.mock('./supabase', () => ({
  supabase: {
    auth: { getSession: async () => ({ data: { session: { user: { id: 'user-1' } } } }) },
    from: (table: string) => ({
      upsert: (payload: Row | Row[]) => ({
        select: async () => mockUpsert(table, Array.isArray(payload) ? payload : [payload]),
      }),
      select: (cols: string) => mockSelect(table, cols),
      update: () => ({ eq: async () => ({ error: null }) }),
    }),
    rpc: async () => ({ data: null, error: null }),
    functions: { invoke: async () => ({ data: null, error: { message: 'n/a' } }) },
    storage: { from: () => ({ download: async () => ({ data: null, error: { message: 'n/a' } }) }) },
  },
}));
jest.mock('./storage', () => ({ uploadPhoto: jest.fn(), compressForUpload: jest.fn() }));

import { BASE_SCHEMA_SQL, applyColumnUpgrades } from './localSchema';
import { MEDICATION_SCHEMA_SQL } from './medications';
import { DIET_TRIAL_SCHEMA_SQL } from './dietTrialMirror';
import { NOTIFICATION_SCHEMA_SQL } from './notificationPreferences';
import { LOCAL_WIPE_TABLES } from './hydration';
import { softDeleteEvent, updateEvent } from './db';
import { beginGapRead, clearGapWarnings, keepGapAnswer, keptGapAnswer, noteGapEntry } from './gapWarningMemory';
import {
  syncPendingEvents, syncPendingEventLinks, hydrateFromCloud, eventLinkRowToRemote,
  __resetChildRearmStateForTests,
} from './sync';
import { addEventLink, removeEventLink, undoRemoveEventLink, updateEventLink } from './eventLinks';
import { readLiveEventLinks, isLiveEventLink } from './liveClips';

const PET = 'pet-1';
const T0 = '2026-12-16T08:00:00.000Z';
const ADDRESS = 'https://drive.google.com/file/d/abc/view';

async function newPhone(): Promise<Db> {
  const db = new DatabaseSync(':memory:');
  for (const sql of [BASE_SCHEMA_SQL, MEDICATION_SCHEMA_SQL, DIET_TRIAL_SCHEMA_SQL, NOTIFICATION_SCHEMA_SQL]) db.exec(sql);
  await applyColumnUpgrades(async (sql) => db.exec(sql));
  return db;
}

let phoneA: Db;
let phoneB: Db;
/** Every call below runs on the phone this names. */
const on = (phone: Db) => { mockLocal.db = phone; };

function insertEvent(phone: Db, id: string, values: Row = {}): void {
  phone.prepare(
    `INSERT INTO events (id, pet_id, event_type, occurred_at, created_at, updated_at, synced, deleted_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(id, PET, 'vomit', T0, T0, T0, (values.synced as number) ?? 0, (values.deleted_at as string) ?? null);
}

const linkRow = (phone: Db, id: string) => phone.prepare('SELECT * FROM event_links WHERE id = ?').get(id) as Row;
const serverLink = (id: string) => mockTable('event_links').get(id);
const linkPayloads = () => mockServer.payloads.filter((p) => p.table === 'event_links').flatMap((p) => p.rows);

/** One sync cycle on a phone: the queues it pushes here, then the pull. */
async function sync(phone: Db): Promise<void> {
  on(phone);
  await syncPendingEvents();
  await syncPendingEventLinks();
  await hydrateFromCloud();
}

beforeEach(async () => {
  phoneA = await newPhone();
  phoneB = await newPhone();
  on(phoneA);
  mockServer.rows.clear();
  mockServer.payloads.length = 0;
  mockServer.refuse.clear();
  mockServer.tick = 0;
  __resetChildRearmStateForTests();
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
});

afterEach(() => {
  jest.restoreAllMocks();
  phoneA.close();
  phoneB.close();
  mockLocal.db = null;
});

describe('a link added offline shows on a second phone after sync (criterion 5)', () => {
  it('waits for its log, lands, and is read live on the other phone', async () => {
    insertEvent(phoneA, 'log-1'); // saved offline: not on the server yet
    const id = await addEventLink({ eventId: 'log-1', address: 'drive.google.com/file/d/abc/view', label: 'Before the walk' });

    // Held behind its log: no request at all, rather than 132's terminal 23514.
    await syncPendingEventLinks();
    expect(linkPayloads()).toEqual([]);
    expect(linkRow(phoneA, id)).toMatchObject({ synced: 0, sync_error: null, sync_attempts: 0 });

    await sync(phoneA);
    expect(linkRow(phoneA, id)).toMatchObject({ synced: 1, sync_error: null });
    expect(serverLink(id)).toMatchObject({ url: ADDRESS, label: 'Before the walk', source: 'link', preview_status: 'pending' });

    await sync(phoneB);
    on(phoneB);
    const live = await readLiveEventLinks('log-1');
    expect(live).toHaveLength(1);
    expect(live[0]).toMatchObject({ id, url: ADDRESS, label: 'Before the walk', source: 'link', pet_id: PET });
  });

  it('carries a title that arrives after the add, and a later name', async () => {
    insertEvent(phoneA, 'log-1');
    const id = await addEventLink({ eventId: 'log-1', address: ADDRESS });
    await sync(phoneA);
    await sync(phoneB);
    on(phoneA);
    await updateEventLink(id, { title: 'Walk video', site_name: 'Google Drive', preview_status: 'ok', kind: 'video' });
    await updateEventLink(id, { label: 'Second walk' });
    await sync(phoneA);
    await sync(phoneB);
    expect(linkRow(phoneB, id)).toMatchObject({
      title: 'Walk video', site_name: 'Google Drive', preview_status: 'ok', kind: 'video', label: 'Second walk',
    });
  });

  it('two writes in one millisecond are two versions, so the second is never marked as sent (C-23)', async () => {
    insertEvent(phoneA, 'log-1');
    const id = await addEventLink({ eventId: 'log-1', address: ADDRESS });
    await sync(phoneA);
    on(phoneA);
    const same = new Date('2026-12-16T09:00:00.000Z');
    await updateEventLink(id, { title: 'Walk video' }, same);
    const first = String(linkRow(phoneA, id).updated_at);
    await updateEventLink(id, { label: 'Named' }, same);
    expect(String(linkRow(phoneA, id).updated_at)).not.toBe(first);
  });

  it('sorts a push by log (PR-01: 132 locks each log, and two orders can deadlock)', async () => {
    for (const log of ['log-c', 'log-a', 'log-b']) {
      insertEvent(phoneA, log);
      await addEventLink({ eventId: log, address: `${ADDRESS}?${log}` });
    }
    await sync(phoneA);
    const sent = linkPayloads().map((r) => r.event_id);
    expect(sent).toEqual(['log-a', 'log-b', 'log-c']);
  });
});

describe('adding a link checks its log in the same statement as the write (CUL-3258)', () => {
  const links = (phone: Db) => phone.prepare('SELECT * FROM event_links').all() as Row[];

  it('a live log takes the link, under the log\'s own pet', async () => {
    insertEvent(phoneA, 'log-1');
    const id = await addEventLink({ eventId: 'log-1', address: ADDRESS, label: 'Her cough' });
    expect(linkRow(phoneA, id)).toMatchObject({
      event_id: 'log-1', pet_id: PET, source: 'link', url: ADDRESS, label: 'Her cough',
      preview_status: 'pending', synced: 0, deleted_at: null,
    });
  });

  it('a removed log is refused with the not-added error, and no row is written', async () => {
    insertEvent(phoneA, 'log-1', { deleted_at: T0 });
    await expect(addEventLink({ eventId: 'log-1', address: ADDRESS })).rejects.toThrow('The log to add to was not found');
    expect(links(phoneA)).toEqual([]);
  });

  it('a log this phone does not hold is refused the same way', async () => {
    await expect(addEventLink({ eventId: 'log-missing', address: ADDRESS })).rejects.toThrow('The log to add to was not found');
    expect(links(phoneA)).toEqual([]);
  });

  it('a log removed after the address check, just before the write, is refused: no orphan', async () => {
    insertEvent(phoneA, 'log-1');
    // The Undo lands at the last moment it could: after every read, as the insert is prepared.
    const prepare = phoneA.prepare.bind(phoneA);
    jest.spyOn(phoneA, 'prepare').mockImplementation((...args: unknown[]) => {
      const sql = String(args[0]);
      if (/^\s*INSERT INTO event_links/.test(sql)) {
        prepare("UPDATE events SET deleted_at = ? WHERE id = 'log-1'").run(T0);
      }
      return prepare(sql);
    });
    await expect(addEventLink({ eventId: 'log-1', address: ADDRESS })).rejects.toThrow('The log to add to was not found');
    expect(links(phoneA)).toEqual([]);
  });
});

describe('a removal syncs with its fields already empty (criteria 5 and 10, T-13)', () => {
  it('empties the row at the tap, sends it empty, and the other phone reads nothing', async () => {
    insertEvent(phoneA, 'log-1');
    const id = await addEventLink({ eventId: 'log-1', address: ADDRESS, label: 'Her cough' });
    await updateEventLink(id, { title: 'cough.mov', site_name: 'Google Drive' });
    await sync(phoneA);
    await sync(phoneB);

    on(phoneA);
    mockServer.payloads.length = 0;
    const held = await removeEventLink(id);
    // On the phone, before any push: empty, queued.
    expect(linkRow(phoneA, id)).toMatchObject({
      url: null, title: null, label: null, site_name: null, holder_id: null, synced: 0,
    });
    expect(linkRow(phoneA, id).deleted_at).not.toBeNull();
    // The Undo's values live only in memory.
    expect(held).toMatchObject({ url: ADDRESS, label: 'Her cough', title: 'cough.mov' });

    await sync(phoneA);
    const sent = linkPayloads().filter((r) => r.id === id);
    expect(sent.length).toBeGreaterThan(0);
    for (const r of sent) expect(r).toMatchObject({ url: null, title: null, label: null, site_name: null, holder_id: null });
    expect(serverLink(id)).toMatchObject({ url: null, title: null, label: null, site_name: null });
    expect(serverLink(id)!.deleted_at).not.toBeNull();

    await sync(phoneB);
    expect(linkRow(phoneB, id)).toMatchObject({ url: null, title: null, label: null, site_name: null });
    on(phoneB);
    expect(await readLiveEventLinks('log-1')).toEqual([]);
  });

  it('reaches a phone whose clock runs ahead of the server (code review, CUL-3180)', async () => {
    insertEvent(phoneA, 'log-1');
    // Phone A's clock is a day fast: its own stamp sits above every server time below.
    const id = await addEventLink({ eventId: 'log-1', address: ADDRESS, now: new Date('2026-12-17T12:00:00.000Z') });
    await sync(phoneA);
    await sync(phoneB);
    on(phoneB);
    await removeEventLink(id);
    await sync(phoneB);
    await sync(phoneA);
    expect(linkRow(phoneA, id)).toMatchObject({ url: null, label: null });
    expect(linkRow(phoneA, id).deleted_at).not.toBeNull();
    on(phoneA);
    expect(await readLiveEventLinks('log-1')).toEqual([]);
  });

  it('a pull that read the row before this phone\'s Remove landed never puts the address back', async () => {
    insertEvent(phoneA, 'log-1');
    const id = await addEventLink({ eventId: 'log-1', address: ADDRESS, label: 'x' });
    await sync(phoneA);
    const stale = { ...serverLink(id)! };
    on(phoneA);
    await removeEventLink(id);
    await syncPendingEventLinks();
    expect(linkRow(phoneA, id)).toMatchObject({ synced: 1, url: null });
    // The pull's read was taken before the removal landed: it hands back the live row.
    mockTable('event_links').set(id, { ...stale, updated_at: mockNow() });
    await hydrateFromCloud();
    expect(linkRow(phoneA, id)).toMatchObject({ url: null, label: null });
    expect(linkRow(phoneA, id).deleted_at).not.toBeNull();
  });

  it('refuses a kind or preview status outside 132\'s sets, before it is queued', async () => {
    insertEvent(phoneA, 'log-1');
    const id = await addEventLink({ eventId: 'log-1', address: ADDRESS });
    await expect(updateEventLink(id, { kind: 'clip' as never })).rejects.toThrow();
    await expect(updateEventLink(id, { preview_status: 'broken' as never })).rejects.toThrow();
  });

  it('keeps the order the owner added items in, on the phone that added them', async () => {
    insertEvent(phoneA, 'log-1');
    const ids: string[] = [];
    for (const [i, at] of ['08:00:01', '08:00:02', '08:00:03'].entries()) {
      ids.push(await addEventLink({ eventId: 'log-1', address: `${ADDRESS}?${i}`, now: new Date(`2026-12-16T${at}.000Z`) }));
    }
    await sync(phoneA);
    on(phoneA);
    expect((await readLiveEventLinks('log-1')).map((l) => l.id)).toEqual(ids);
  });

  it('Undo writes a new row; the removed one stays removed', async () => {
    insertEvent(phoneA, 'log-1');
    const id = await addEventLink({ eventId: 'log-1', address: ADDRESS, label: 'Her cough' });
    const held = (await removeEventLink(id))!;
    const back = await undoRemoveEventLink(held);
    expect(back).not.toBe(id);
    await sync(phoneA);
    expect(serverLink(id)!.deleted_at).not.toBeNull();
    expect(serverLink(back)).toMatchObject({ url: ADDRESS, label: 'Her cough', deleted_at: null });
    await sync(phoneB);
    on(phoneB);
    expect((await readLiveEventLinks('log-1')).map((l) => l.id)).toEqual([back]);
  });

  it('an Undo onto a log removed as the insert is prepared is refused: no link comes back (CUL-3260)', async () => {
    insertEvent(phoneA, 'log-1');
    const id = await addEventLink({ eventId: 'log-1', address: ADDRESS, label: 'Her cough' });
    const held = (await removeEventLink(id))!;
    // The log goes at the last moment it could: after every read, as the Undo's insert is prepared.
    const prepare = phoneA.prepare.bind(phoneA);
    const spy = jest.spyOn(phoneA, 'prepare').mockImplementation((...args: unknown[]) => {
      const sql = String(args[0]);
      if (/^\s*INSERT INTO event_links/.test(sql)) {
        prepare("UPDATE events SET deleted_at = ? WHERE id = 'log-1'").run(T0);
      }
      return prepare(sql);
    });
    await expect(undoRemoveEventLink(held)).rejects.toThrow('The log to add to was not found');
    spy.mockRestore();
    // Only the removed row, empty: the address is nowhere live on the phone.
    expect(phoneA.prepare('SELECT id, url, label, deleted_at FROM event_links').all()).toEqual([
      expect.objectContaining({ id, url: null, label: null }),
    ]);
    expect(phoneA.prepare('SELECT COUNT(*) AS n FROM event_links WHERE deleted_at IS NULL').get()).toEqual({ n: 0 });
  });

  it('an Undo onto a log already removed is refused the same way', async () => {
    insertEvent(phoneA, 'log-1');
    const id = await addEventLink({ eventId: 'log-1', address: ADDRESS });
    const held = (await removeEventLink(id))!;
    phoneA.prepare("UPDATE events SET deleted_at = ? WHERE id = 'log-1'").run(T0);
    await expect(undoRemoveEventLink(held)).rejects.toThrow('The log to add to was not found');
    expect(phoneA.prepare('SELECT COUNT(*) AS n FROM event_links WHERE deleted_at IS NULL').get()).toEqual({ n: 0 });
  });

  it('a stale phone pushing a removed row live gets it back removed and empty', async () => {
    insertEvent(phoneA, 'log-1');
    const id = await addEventLink({ eventId: 'log-1', address: ADDRESS });
    await sync(phoneA);
    await sync(phoneB);
    on(phoneA);
    await removeEventLink(id);
    await sync(phoneA);
    // Phone B renames before it hears of the removal: its push brings nothing back.
    on(phoneB);
    phoneB.prepare(`UPDATE event_links SET label = 'Stale', updated_at = ?, synced = 0 WHERE id = ?`).run(T0, id);
    await sync(phoneB);
    expect(serverLink(id)).toMatchObject({ url: null, label: null });
    expect(serverLink(id)!.deleted_at).not.toBeNull();
  });
});

describe('a phone clip syncs as a marker with no file (T-11, D-V1)', () => {
  it('never sends its file paths, and the other phone holds the marker alone', async () => {
    insertEvent(phoneA, 'log-1', { synced: 0 });
    phoneA.prepare(
      `INSERT INTO event_links (id, event_id, pet_id, source, kind, duration_s, device_kind, holder_id,
                                local_uri, thumb_local_uri, created_at, updated_at, synced)
       VALUES ('clip-1', 'log-1', ?, 'device', 'video', 14, 'iPhone', '1b4e28ba-2fa1-41d2-883f-0016d3cca427',
               'file:///clips/clip-1.mov', 'file:///clips/clip-1.jpg', ?, ?, 0)`,
    ).run(PET, T0, T0);
    await sync(phoneA);
    const sent = linkPayloads().filter((r) => r.id === 'clip-1');
    expect(sent.length).toBeGreaterThan(0);
    for (const r of sent) {
      expect(Object.keys(r)).not.toEqual(expect.arrayContaining(['local_uri']));
      expect(r).not.toHaveProperty('local_uri');
      expect(r).not.toHaveProperty('thumb_local_uri');
      expect(r).not.toHaveProperty('created_at');
      expect(JSON.stringify(r)).not.toContain('file://');
      expect(r).toMatchObject({ url: null, title: null, site_name: null, preview_status: null });
    }
    expect(linkRow(phoneA, 'clip-1')).toMatchObject({ synced: 1, local_uri: 'file:///clips/clip-1.mov' });

    await sync(phoneB);
    expect(linkRow(phoneB, 'clip-1')).toMatchObject({
      source: 'device', device_kind: 'iPhone', duration_s: 14, url: null,
      holder_id: '1b4e28ba-2fa1-41d2-883f-0016d3cca427', local_uri: null, thumb_local_uri: null,
    });
    on(phoneB);
    expect((await readLiveEventLinks('log-1')).map((l) => l.id)).toEqual(['clip-1']);
  });

  it('the payload never carries an address on a clip, whatever the row holds', () => {
    const r = eventLinkRowToRemote({
      id: 'c', event_id: 'e', pet_id: 'p', source: 'device', url: 'https://x.example/v', title: 'IMG_0001.MOV',
      label: null, site_name: 's', kind: 'video', preview_status: 'ok', duration_s: 3, device_kind: 'iPad',
      holder_id: null, updated_at: T0, deleted_at: null,
    });
    expect(r).toMatchObject({ url: null, title: null, site_name: null, preview_status: null, duration_s: 3 });
  });
});

describe('removing a log (G4, §7.3)', () => {
  it('on this phone: its items are removed in the same reversal, already empty', async () => {
    insertEvent(phoneA, 'log-1', { synced: 1 });
    mockWriteEvent({ id: 'log-1', pet_id: PET, event_type: 'vomit', deleted_at: null });
    const id = await addEventLink({ eventId: 'log-1', address: ADDRESS, label: 'x' });
    await sync(phoneA);
    on(phoneA);
    await softDeleteEvent('log-1');
    expect(linkRow(phoneA, id)).toMatchObject({ url: null, label: null, synced: 0 });
    expect(linkRow(phoneA, id).deleted_at).not.toBeNull();
    await sync(phoneA);
    expect(serverLink(id)).toMatchObject({ url: null, label: null });
    expect(linkRow(phoneA, id)).toMatchObject({ synced: 1 });
  });

  it('on the other phone: a pulled removal scrubs an item it added and never synced', async () => {
    insertEvent(phoneA, 'log-1', { synced: 1 });
    insertEvent(phoneB, 'log-1', { synced: 1 });
    mockWriteEvent({ id: 'log-1', pet_id: PET, event_type: 'vomit', occurred_at: T0, deleted_at: null, created_at: T0 });
    // Phone B adds a link offline; phone A removes the log and syncs first.
    on(phoneB);
    const id = await addEventLink({ eventId: 'log-1', address: ADDRESS, label: 'Offline' });
    on(phoneA);
    await softDeleteEvent('log-1');
    await sync(phoneA);
    // Phone B comes back: its push lands removed (132), and its own copy is emptied.
    await sync(phoneB);
    expect(serverLink(id)).toMatchObject({ url: null, label: null });
    expect(serverLink(id)!.deleted_at).not.toBeNull();
    expect(linkRow(phoneB, id)).toMatchObject({ url: null, title: null, label: null, site_name: null });
    expect(linkRow(phoneB, id).deleted_at).not.toBeNull();
  });

  it('the scrub reaches an unsynced item even when the push cannot go (no session for links)', async () => {
    insertEvent(phoneB, 'log-1', { synced: 1, deleted_at: T0 });
    phoneB.prepare(
      `INSERT INTO event_links (id, event_id, pet_id, source, url, label, created_at, updated_at, synced)
       VALUES ('l-1', 'log-1', ?, 'link', ?, 'kept?', ?, ?, 0)`,
    ).run(PET, ADDRESS, T0, T0);
    on(phoneB);
    await hydrateFromCloud();
    expect(linkRow(phoneB, 'l-1')).toMatchObject({ url: null, label: null, deleted_at: T0 });
  });
});

describe('a refused push is settled by adopting the server\'s row (§7.2)', () => {
  it('takes the server\'s version and stops counting the row as stuck', async () => {
    insertEvent(phoneA, 'log-1');
    const id = await addEventLink({ eventId: 'log-1', address: ADDRESS, label: 'Server name' });
    await sync(phoneA);
    on(phoneA);
    await updateEventLink(id, { label: 'Refused edit' });
    mockServer.refuse.set(id, { code: '23514', message: GUARD_MESSAGE });
    await syncPendingEventLinks();
    expect(linkRow(phoneA, id)).toMatchObject({ label: 'Server name', synced: 1, sync_error: null, sync_attempts: 0 });
  });

  it('never adopts the server\'s live copy over a removal on this phone', async () => {
    insertEvent(phoneA, 'log-1');
    const id = await addEventLink({ eventId: 'log-1', address: ADDRESS, label: 'Gone' });
    await sync(phoneA);
    on(phoneA);
    await removeEventLink(id);
    mockServer.refuse.set(id, { code: '23514', message: GUARD_MESSAGE });
    await syncPendingEventLinks();
    const row = linkRow(phoneA, id);
    expect(row).toMatchObject({ url: null, label: null, synced: 0 });
    expect(row.deleted_at).not.toBeNull();
    expect(String(row.sync_error)).toMatch(/^23514/);
  });

  it('never adopts over a row parked for running out of attempts', async () => {
    insertEvent(phoneA, 'log-1');
    const id = await addEventLink({ eventId: 'log-1', address: ADDRESS, label: 'Server name' });
    await sync(phoneA);
    on(phoneA);
    await updateEventLink(id, { label: 'Mine' });
    phoneA.prepare('UPDATE event_links SET sync_attempts = 24 WHERE id = ?').run(id);
    mockServer.refuse.set(id, { code: '42501', message: 'new row violates row-level security policy' });
    await syncPendingEventLinks();
    const row = linkRow(phoneA, id);
    expect(row).toMatchObject({ label: 'Mine', synced: 0 });
    expect(String(row.sync_error)).toMatch(/unsent after/);
  });

  it('keeps the ordinary quarantine when the server holds nothing for the row', async () => {
    insertEvent(phoneA, 'log-1', { synced: 1 });
    mockWriteEvent({ id: 'log-1', pet_id: 'another-pet', event_type: 'vomit', deleted_at: null });
    const id = await addEventLink({ eventId: 'log-1', address: ADDRESS, label: 'Mine' });
    await syncPendingEventLinks();
    const row = linkRow(phoneA, id);
    expect(row).toMatchObject({ synced: 0, label: 'Mine', url: ADDRESS });
    expect(String(row.sync_error)).toMatch(/^23514/);
  });

  it('never overwrites an edit typed while the refused push was in the air', async () => {
    insertEvent(phoneA, 'log-1');
    const id = await addEventLink({ eventId: 'log-1', address: ADDRESS, label: 'Server name' });
    await sync(phoneA);
    on(phoneA);
    await updateEventLink(id, { label: 'Refused edit' }, new Date('2026-12-16T09:00:00.000Z'));
    mockServer.refuse.set(id, { code: '23514', message: GUARD_MESSAGE });
    // The owner types again after the push read the row (the version moves).
    const origSelect = phoneA.prepare.bind(phoneA);
    let typed = false;
    jest.spyOn(phoneA, 'prepare').mockImplementation((...args: unknown[]) => {
      const sql = String(args[0]);
      if (!typed && /SELECT id FROM event_links\s+WHERE synced = 0 AND deleted_at IS NULL/.test(sql)) {
        typed = true;
        origSelect(`UPDATE event_links SET label = 'Newer', updated_at = '2026-12-16T09:30:00.000Z' WHERE id = '${id}'`).run();
      }
      return origSelect(sql);
    });
    await syncPendingEventLinks();
    expect(linkRow(phoneA, id)).toMatchObject({ label: 'Newer' });
  });
});

describe('the flag gates doors, never the data (GAP-16, criterion 8)', () => {
  it('the table is wiped at sign-out, before its logs', () => {
    expect(LOCAL_WIPE_TABLES).toContain('event_links');
    expect(LOCAL_WIPE_TABLES.indexOf('event_links')).toBeLessThan(LOCAL_WIPE_TABLES.indexOf('events'));
  });

  it('no push, pull, wipe, writer or reader of event_links reads the links flag', () => {
    const FLAG_READERS = /appConfig|useAppConfig|betaFeatures|ruleSeam|app_config/;
    const files = ['lib/sync.ts', 'lib/eventLinks.ts', 'lib/liveClips.ts', 'lib/db.ts', 'lib/hydration.ts'];
    // Non-vacuity: each file names the table, so the scan reads the code it means to.
    for (const f of files) {
      const src = readFileSync(join(__dirname, '..', f), 'utf8');
      expect(src).toMatch(/event_links|eventLinks|liveClips/);
      expect(src).not.toMatch(FLAG_READERS);
    }
  });
});

describe('the one live predicate (lib/liveClips.ts, GAP-18)', () => {
  it('live means the item and its log are both undeleted', () => {
    expect(isLiveEventLink({ deleted_at: null }, { deleted_at: null })).toBe(true);
    expect(isLiveEventLink({ deleted_at: T0 }, { deleted_at: null })).toBe(false);
    expect(isLiveEventLink({ deleted_at: null }, { deleted_at: T0 })).toBe(false);
    expect(isLiveEventLink({ deleted_at: null }, null)).toBe(false);
  });

  it('the reader drops an item whose log is removed, even before any scrub', async () => {
    insertEvent(phoneA, 'log-1', { deleted_at: T0 });
    phoneA.prepare(
      `INSERT INTO event_links (id, event_id, pet_id, source, url, created_at, updated_at, synced)
       VALUES ('l-1', 'log-1', ?, 'link', ?, ?, ?, 1)`,
    ).run(PET, ADDRESS, T0, T0);
    expect(await readLiveEventLinks('log-1')).toEqual([]);
  });
});

// CUL-3653, in this file for its two phones: a vomiting warning kept in memory on one follows what
// the other does to the vomits it was built from.
describe('a vomit deleted or moved on another phone reaches a kept warning', () => {
  const kept = () => keptGapAnswer(PET)?.rows?.vomits.map((v) => [v.id, v.ms]);
  beforeEach(async () => {
    clearGapWarnings();
    insertEvent(phoneA, 'v1');
    insertEvent(phoneA, 'v2');
    insertEvent(phoneA, 'meal');
    phoneA.prepare("UPDATE events SET event_type = 'meal' WHERE id = 'meal'").run();
    await sync(phoneA);
    await sync(phoneB);
    on(phoneB);
    const ms = Date.parse(T0);
    keepGapAnswer(PET, { vomits: ['v1', 'v2'].map((id) => ({ id, ms, confidence: null })), logs: ['v1', 'v2', 'meal'].map((id) => ({ id, ms })) }, beginGapRead());
  });
  afterEach(() => clearGapWarnings());

  it('deleted: it goes', async () => {
    on(phoneA);
    await softDeleteEvent('v1');
    await syncPendingEvents();
    expect(kept()).toHaveLength(2);
    await sync(phoneB);
    expect(kept()).toEqual([['v2', Date.parse(T0)]]);
  });

  it('a meal deleted there is no longer a cut here', async () => {
    on(phoneA);
    await softDeleteEvent('meal');
    await syncPendingEvents();
    await sync(phoneB);
    expect(keptGapAnswer(PET)?.rows?.logs.map((l) => l.id)).toEqual(['v1', 'v2']);
  });

  it('logged there: it joins (CUL-3665)', async () => {
    on(phoneA);
    insertEvent(phoneA, 'v3');
    await syncPendingEvents();
    await sync(phoneB);
    expect(kept()?.map(([id]) => id)).toEqual(['v1', 'v2', 'v3']);
    expect(keptGapAnswer(PET)?.rows.logs.map((l) => l.id)).toEqual(['v1', 'v2', 'meal', 'v3']);
  });

  it('logged there, and the sync that brings it breaks part way: what landed still joins (CUL-3665)', async () => {
    on(phoneA);
    insertEvent(phoneA, 'v3');
    insertEvent(phoneA, 'v4');
    await syncPendingEvents();
    phoneB.exec("CREATE TRIGGER full BEFORE INSERT ON events WHEN NEW.id = 'v4' BEGIN SELECT RAISE(ABORT, 'disk full'); END");
    await sync(phoneB).catch(() => {});
    expect(phoneB.prepare("SELECT id FROM events WHERE id IN ('v3', 'v4')").all()).toEqual([{ id: 'v3' }]);
    expect(kept()?.map(([id]) => id)).toEqual(['v1', 'v2', 'v3']);
  });

  // An owner's own write between two rows of one sync is newer than the row already written.
  it.each([['edits', '2026-12-16T05:00:00.000Z'], ['deletes', null]])('the owner %s one while the rest are landing: that stands (CUL-3665)', async (_what, at) => {
    on(phoneA);
    for (const id of ['v1', 'v2']) await updateEvent(id, { occurred_at: '2026-12-16T01:00:00.000Z', occurred_at_source: 'manual' });
    await syncPendingEvents();
    on(phoneB);
    const run = phoneB.prepare.bind(phoneB);
    let rows = 0;
    const spy = jest.spyOn(phoneB, 'prepare').mockImplementation((sql: unknown) => {
      if (/INSERT INTO events\b/.test(String(sql)) && ++rows === 2) noteGapEntry('v1', at);
      return run(sql);
    });
    await hydrateFromCloud();
    spy.mockRestore();
    expect(rows).toBeGreaterThanOrEqual(2);
    expect(kept()?.find(([id]) => id === 'v1')?.[1]).toBe(at === null ? undefined : Date.parse(at));
    expect(kept()?.find(([id]) => id === 'v2')?.[1]).toBe(Date.parse('2026-12-16T01:00:00.000Z'));
  });

  it('logged there, and the next write of that sync never answers: it joins all the same (CUL-3665)', async () => {
    on(phoneA);
    insertEvent(phoneA, 'v3');
    insertEvent(phoneA, 'v4');
    await syncPendingEvents();
    on(phoneB);
    mockLocal.hangsOn = 'v4';
    void hydrateFromCloud();
    await new Promise((r) => setTimeout(r, 400));
    mockLocal.hangsOn = undefined;
    expect(kept()?.map(([id]) => id)).toEqual(['v1', 'v2', 'v3']);
  });

  it('moved: it moves', async () => {
    const later = '2026-12-16T10:00:00.000Z';
    on(phoneA);
    await updateEvent('v1', { occurred_at: later, occurred_at_source: 'manual' });
    await syncPendingEvents();
    await sync(phoneB);
    expect(kept()).toEqual([['v1', Date.parse(later)], ['v2', Date.parse(T0)]]);
  });
});
