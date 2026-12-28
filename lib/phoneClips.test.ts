// Links PR-13 (CUL-3222) — phone clips, the plumbing.
//
// Done when: a clip picked from Photos is trimmed to 60 seconds, copied into app storage with a
// thumbnail, never uploaded, and gone after sign-out or account deletion, with the sign-out
// confirm naming how many go (criterion 17). Plus the rulings it builds: C2 (a sign-out the
// owner did not choose holds the clips for the same account; another account purges them),
// C3 (the folder is excluded from the iPhone backup, or nothing is kept), C7 (the holder id is
// once per install and account, from a cryptographic source), and CUL-3231 instance 4 (every
// path that makes an item not live deletes its file and thumbnail).
//
// The phone is a real node:sqlite database built from the production DDL; the writers, the
// pull, the push and the row wipe run unmodified over it. The file system is an in-memory map
// shaped like expo-file-system's File and Directory. (The sign-out confirm's count and copy are
// lib/session.test.ts's.)

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { DatabaseSync } = require('node:sqlite');

type Row = Record<string, unknown>;
type Db = InstanceType<typeof DatabaseSync>;

const mockLocal = { db: null as Db | null };
const mockServer = {
  rows: new Map<string, Map<string, Row>>(),
  payloads: [] as { table: string; rows: Row[] }[],
  /** When true, the next event_links read fails (a pull that could not read). */
  failLinksRead: false,
};
function mockTable(table: string): Map<string, Row> {
  if (!mockServer.rows.has(table)) mockServer.rows.set(table, new Map());
  return mockServer.rows.get(table)!;
}

// ── An in-memory file system shaped like expo-file-system ──────────────────
const mockFs = {
  files: new Map<string, string>(),
  dirs: new Set<string>(),
  free: 10 * 1024 * 1024 * 1024,
  /** A delete of a uri named here throws. */
  stuck: new Set<string>(),
  /** A move whose destination matches throws (a full disk, a sandbox error). */
  failMove: null as RegExp | null,
  /** Runs while a waited-for copy is under way, just before its bytes land (CUL-3372). */
  duringCopy: null as (() => void) | null,
  /** Holds a waited-for copy's answer back once its bytes have landed. */
  afterCopy: null as (() => Promise<void>) | null,
  /** Listing a directory throws (a sandbox error). */
  failList: false,
  /** Modification times (ms) by uri, for files and folders; stamped from `now()` on each change. */
  mtimes: new Map<string, number>(),
  now: () => Date.now(),
  /** Reading a date throws (CUL-3262: a marker whose date cannot be read either). */
  failDates: false,
  /** Reading a file named here throws (a storage fault). */
  unreadable: new Set<string>(),
};
/** A change to a file stamps it and its folder, as a real file system does. */
function mockTouch(uri: string): void {
  const t = mockFs.now();
  mockFs.mtimes.set(uri, t);
  mockFs.mtimes.set(uri.slice(0, uri.lastIndexOf('/')), t);
}

jest.mock('expo-file-system', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { late } = require('./lateFile.testutil') as typeof import('./lateFile.testutil');
  const join = (parts: unknown[]) =>
    parts.map((p) => (typeof p === 'string' ? p : (p as { uri: string }).uri))
      .join('/').replace(/([^:/])\/\/+/g, '$1/');
  class Directory {
    uri: string;
    constructor(...parts: unknown[]) { this.uri = join(parts); }
    get exists() {
      return mockFs.dirs.has(this.uri) || [...mockFs.files.keys()].some((k) => k.startsWith(`${this.uri}/`));
    }
    create() {
      if (!this.exists) mockFs.mtimes.set(this.uri, mockFs.now());
      mockFs.dirs.add(this.uri);
    }
    info() {
      if (mockFs.failDates) throw new Error('no date');
      return { exists: this.exists, uri: this.uri, modificationTime: mockFs.mtimes.get(this.uri) };
    }
    delete() {
      for (const k of [...mockFs.files.keys()]) if (k.startsWith(`${this.uri}/`)) mockFs.files.delete(k);
      for (const d of [...mockFs.dirs]) if (d === this.uri || d.startsWith(`${this.uri}/`)) mockFs.dirs.delete(d);
    }
    list() {
      if (mockFs.failList) throw new Error('cannot list');
      const prefix = `${this.uri}/`;
      return [...mockFs.files.keys()]
        .filter((k) => k.startsWith(prefix) && !k.slice(prefix.length).includes('/'))
        .map((k) => new File(k));
    }
  }
  class File {
    uri: string;
    constructor(...parts: unknown[]) { this.uri = join(parts); }
    get name() { return this.uri.slice(this.uri.lastIndexOf('/') + 1); }
    get exists() { return mockFs.files.has(this.uri); }
    get size() { return mockFs.files.get(this.uri)?.length ?? 0; }
    get lastModified() {
      if (mockFs.failDates) throw new Error('no date');
      return mockFs.files.has(this.uri) ? mockFs.mtimes.get(this.uri) ?? null : null;
    }
    copySync(dest: File) {
      if (!mockFs.files.has(this.uri)) throw new Error('no source');
      mockFs.files.set(dest.uri, mockFs.files.get(this.uri)!);
      mockFs.unreadable.delete(dest.uri); // a file written over reads again
      mockTouch(dest.uri);
    }
    moveSync(dest: File) {
      if (mockFs.failMove?.test(dest.uri)) throw new Error('move refused');
      this.copySync(dest);
      mockFs.files.delete(this.uri);
      mockTouch(this.uri);
      this.uri = dest.uri;
    }
    writeSync(content: string) { mockFs.files.set(this.uri, content); mockFs.unreadable.delete(this.uri); mockTouch(this.uri); }
    copy(dest: File) { return late(() => { mockFs.duringCopy?.(); this.copySync(dest); }).then(() => mockFs.afterCopy?.()); }
    move(dest: File) { return late(() => this.moveSync(dest)); }
    write(content: string) { return late(() => this.writeSync(content)); }
    textSync() {
      if (!mockFs.files.has(this.uri)) throw new Error('missing');
      if (mockFs.unreadable.has(this.uri)) throw new Error('I/O error');
      return mockFs.files.get(this.uri)!;
    }
    delete() {
      if (mockFs.stuck.has(this.uri)) throw new Error('busy');
      if (!mockFs.files.has(this.uri)) throw new Error('missing');
      mockFs.files.delete(this.uri);
      mockTouch(this.uri);
    }
  }
  return {
    Paths: {
      document: { uri: 'file:///document' },
      cache: { uri: 'file:///cache' },
      get availableDiskSpace() { return mockFs.free; },
    },
    Directory,
    File,
  };
});

const mockThumbs = { fail: false, n: 0 };
jest.mock('expo-video-thumbnails', () => ({
  getThumbnailAsync: jest.fn(async (uri: string) => {
    if (mockThumbs.fail) throw new Error('no frame');
    if (!mockFs.files.has(uri)) throw new Error('no video');
    mockThumbs.n += 1;
    const out = `file:///cache/VideoThumbnails/t${mockThumbs.n}.jpg`;
    mockFs.files.set(out, 'jpeg');
    return { uri: out, width: 320, height: 180 };
  }),
}));

const mockUuids: string[] = [];
const mockRandomUUID = jest.fn(() => {
  const next = mockUuids.shift();
  if (!next) throw new Error('test ran out of holder ids');
  return next;
});
jest.mock('expo-crypto', () => ({ randomUUID: () => mockRandomUUID() }));

const mockKeychain = new Map<string, string>();
const mockKeychainFails = { read: false };
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async (k: string) => {
    if (mockKeychainFails.read) throw new Error('locked');
    return mockKeychain.get(k) ?? null;
  }),
  setItemAsync: jest.fn(async (k: string, v: string) => { mockKeychain.set(k, v); }),
  deleteItemAsync: jest.fn(async (k: string) => { mockKeychain.delete(k); }),
}));

const mockBackup = { excluded: new Set<string>(), refuse: false, absent: false };
jest.mock('../modules/clip-backup', () => ({
  get ClipBackup() {
    if (mockBackup.absent) return null;
    return {
      excludeFromBackup: (path: string) => {
        if (mockBackup.refuse) return false;
        mockBackup.excluded.add(path);
        return true;
      },
      isExcludedFromBackup: (path: string) => mockBackup.excluded.has(path),
    };
  },
}));

jest.mock('expo-image-picker', () => ({
  launchImageLibraryAsync: jest.fn(),
  VideoExportPreset: { Passthrough: 0, LowQuality: 1, MediumQuality: 2, HighestQuality: 3 },
  UIImagePickerControllerQualityType: { High: 0, Medium: 1, Low: 2 },
}));

function mockAdapter() {
  const db = () => {
    if (!mockLocal.db) throw new Error('no local database');
    return mockLocal.db;
  };
  return {
    runAsync: async (sql: string, params: unknown[] = []) => {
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
    order: () => q, range: () => q, is: () => q, not: () => q, lte: () => q, limit: () => q,
    eq: (col: string, v: unknown) => { filters.push((r) => r[col] === v); return q; },
    maybeSingle: async () => ({ data: null, error: null }),
    single: async () => ({ data: null, error: null }),
  };
  q.then = (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) => {
    if (table === 'event_links' && mockServer.failLinksRead) {
      mockServer.failLinksRead = false;
      return Promise.resolve({ data: null, error: { message: 'offline' } }).then(res, rej);
    }
    const rows = table === 'event_links' || table === 'events'
      ? [...mockTable(table).values()].filter((r) => filters.every((f) => f(r))).map(pick)
      : [];
    return Promise.resolve({ data: rows, error: null }).then(res, rej);
  };
  return q;
}

const mockUser = { id: 'user-a', session: 'live' as 'live' | 'absent' | 'retained' | 'throws' };
/** The clearing push (CUL-3232): what it asked, and whether the server takes it. */
const mockRelease = { calls: [] as { values: Row; col: string; v: unknown }[], fail: false, hang: false };
jest.mock('expo-sqlite', () => ({ openDatabaseSync: () => mockAdapter() }));
jest.mock('./supabase', () => ({
  supabase: {
    auth: {
      getSession: async () => {
        if (mockUser.session === 'throws') throw new Error('storage unreadable');
        if (mockUser.session === 'absent') return { data: { session: null }, error: null };
        if (mockUser.session === 'retained') return { data: { session: null }, error: { message: 'refresh failed' } };
        return { data: { session: { user: { id: mockUser.id } } }, error: null };
      },
    },
    from: (table: string) => ({
      upsert: (payload: Row | Row[]) => ({
        select: async () => {
          const rows = Array.isArray(payload) ? payload : [payload];
          mockServer.payloads.push({ table, rows });
          // 132 stamps created_at with the server's time on insert and keeps it after.
          for (const r of rows) {
            const old = mockTable(table).get(String(r.id));
            mockTable(table).set(String(r.id), { ...r, created_at: old?.created_at ?? '2026-12-16T08:00:01.000Z' });
          }
          return { data: rows.map((r) => ({ id: String(r.id) })), error: null };
        },
      }),
      select: (cols: string) => mockSelect(table, cols),
      update: (values: Row) => ({
        eq: (col: string, v: unknown) => {
          if (table !== 'event_links') return Promise.resolve({ error: null });
          mockRelease.calls.push({ values, col, v });
          if (mockRelease.hang) return new Promise(() => undefined);
          if (mockRelease.fail) return Promise.resolve({ error: { message: 'offline' } });
          // 132's guard: a holder may only stay or go to null; RLS keeps it to the owner's rows.
          for (const r of mockTable(table).values()) {
            if (r[col] === v) Object.assign(r, values, { updated_at: '2026-12-18T09:00:00.000Z' });
          }
          return Promise.resolve({ error: null });
        },
      }),
    }),
    rpc: async () => ({ data: null, error: null }),
    functions: { invoke: async () => ({ data: null, error: { message: 'n/a' } }) },
    storage: { from: () => ({ download: async () => ({ data: null, error: { message: 'n/a' } }) }) },
  },
}));
jest.mock('./storage', () => ({ uploadPhoto: jest.fn(), compressForUpload: jest.fn() }));

import * as ImagePicker from 'expo-image-picker';
import { BASE_SCHEMA_SQL, applyColumnUpgrades } from './localSchema';
import { MEDICATION_SCHEMA_SQL } from './medications';
import { DIET_TRIAL_SCHEMA_SQL } from './dietTrialMirror';
import { NOTIFICATION_SCHEMA_SQL } from './notificationPreferences';
import { clearLocalData, softDeleteEvent } from './db';
import { hydrateFromCloud, syncPendingEvents, syncPendingEventLinks } from './sync';
import { clipPlaceOf, clipFilesHere, readThisHolderId, __resetClipWhereForTests } from './clipWhere';
import { useAuthStore } from '../store/authStore';
import { CLIP_GONE_LINE, OTHER_IPHONE_PROVEN, clipElsewhereLine } from './clipPlace';
import {
  CLIP_HOLD_MAX_MS, CLIP_RELEASE_TIMEOUT_MS, existingHolderIdFor, purgeStaleClipHold,
  releaseClipHolds, releaseClipHoldsBeforeSignOut,
  CLIP_HOLDER_KEY, PhoneClipError, applyClipWipe, clipHolderIdFor, countPhoneClipsKept,
  discardRemovedPhoneClip, pickPhoneClip, purgePhoneClipFiles, removePhoneClip, restoreRemovedPhoneClip,
  savePhoneClip, settlePhoneClips, clipSpaceIsLow, __resetPhoneClipMemoryForTests,
} from './phoneClips';

const PET = 'pet-1';
const LOG = 'log-1';
const T0 = '2026-12-16T08:00:00.000Z';
const CLIPS = 'file:///document/clips';
const PICKED = 'file:///cache/ImagePicker/IMG_4821.MOV';
const HOLDER_A = '3f2b8c1e-9d4a-4c6b-8e2f-1a2b3c4d5e6f';
const HOLDER_B = '7a6b5c4d-3e2f-4a1b-9c8d-0e1f2a3b4c5d';

function newPhone(): Db {
  const db = new DatabaseSync(':memory:');
  for (const sql of [BASE_SCHEMA_SQL, MEDICATION_SCHEMA_SQL, DIET_TRIAL_SCHEMA_SQL, NOTIFICATION_SCHEMA_SQL]) db.exec(sql);
  return db;
}

function insertEvent(id: string, values: Row = {}): void {
  mockLocal.db!.prepare(
    `INSERT INTO events (id, pet_id, event_type, occurred_at, created_at, updated_at, synced, deleted_at)
     VALUES (?, ?, 'vomit', ?, ?, ?, ?, ?)`,
  ).run(id, PET, T0, T0, T0, (values.synced as number) ?? 1, (values.deleted_at as string) ?? null);
}

const row = (id: string) => mockLocal.db!.prepare('SELECT * FROM event_links WHERE id = ?').get(id) as Row | undefined;
const clipFiles = () => [...mockFs.files.keys()].filter((k) => k.startsWith(`${CLIPS}/`)).sort();
const pick = (durationMs: number | null = 42_000) => {
  mockFs.files.set(PICKED, 'video-bytes');
  return { uri: PICKED, durationMs };
};
const save = (userId = 'user-a', eventId = LOG) => savePhoneClip({ eventId, userId, clip: pick(), now: new Date(T0) });

beforeEach(async () => {
  mockLocal.db = newPhone();
  await applyColumnUpgrades(async (sql) => mockLocal.db!.exec(sql));
  mockServer.rows.clear();
  mockServer.payloads = [];
  mockServer.failLinksRead = false;
  mockFs.files.clear();
  mockFs.dirs.clear();
  mockFs.stuck.clear();
  mockFs.failMove = null;
  mockFs.duringCopy = null;
  mockFs.afterCopy = null;
  mockFs.failList = false;
  mockFs.mtimes.clear();
  mockFs.now = () => Date.now();
  mockFs.failDates = false;
  mockFs.unreadable.clear();
  mockFs.free = 10 * 1024 * 1024 * 1024;
  mockThumbs.fail = false;
  mockKeychain.clear();
  mockKeychainFails.read = false;
  mockUuids.length = 0;
  mockUuids.push(HOLDER_A, HOLDER_B);
  mockRandomUUID.mockClear();
  mockBackup.excluded.clear();
  mockBackup.refuse = false;
  mockBackup.absent = false;
  mockUser.id = 'user-a';
  mockUser.session = 'live';
  mockRelease.calls = [];
  mockRelease.fail = false;
  mockRelease.hang = false;
  __resetPhoneClipMemoryForTests();
  insertEvent(LOG);
  mockTable('events').set(LOG, {
    id: LOG, pet_id: PET, event_type: 'vomit', occurred_at: T0, severity: null, notes: null, source: 'app',
    occurred_at_source: 'now', occurred_at_confidence: null, occurred_at_earliest: null, occurred_at_latest: null,
    logged_via: null, created_at: T0, updated_at: T0, deleted_at: null,
  });
});

describe('choosing a clip (spec §3.1)', () => {
  it('opens the Photos picker for videos only, with the trim on, a 60 second cap and the medium preset set in code', async () => {
    (ImagePicker.launchImageLibraryAsync as jest.Mock).mockResolvedValue({
      canceled: false, assets: [{ uri: PICKED, duration: 59_800 }],
    });
    expect(await pickPhoneClip()).toEqual({ uri: PICKED, durationMs: 59_800 });
    expect(ImagePicker.launchImageLibraryAsync).toHaveBeenCalledWith(expect.objectContaining({
      mediaTypes: ['videos'],
      allowsEditing: true,
      videoMaxDuration: 60,
      videoExportPreset: ImagePicker.VideoExportPreset.MediumQuality,
      videoQuality: ImagePicker.UIImagePickerControllerQualityType.Medium,
    }));
  });

  it('a cancelled picker is no clip', async () => {
    (ImagePicker.launchImageLibraryAsync as jest.Mock).mockResolvedValue({ canceled: true, assets: null });
    expect(await pickPhoneClip()).toBeNull();
  });

  it('says space is low below 200 MB (R-g), and not above it', () => {
    mockFs.free = 199 * 1024 * 1024;
    expect(clipSpaceIsLow()).toBe(true);
    mockFs.free = 201 * 1024 * 1024;
    expect(clipSpaceIsLow()).toBe(false);
  });
});

describe('saving a clip: copied in, with a thumbnail, never uploaded', () => {
  it('copies the clip and its thumbnail into clips/, then writes a marker row naming them', async () => {
    const id = await save();
    expect(clipFiles()).toEqual([`${CLIPS}/${id}.jpg`, `${CLIPS}/${id}.json`, `${CLIPS}/${id}.mp4`, `${CLIPS}/owner.json`]);
    expect(mockFs.files.get(`${CLIPS}/${id}.mp4`)).toBe('video-bytes');
    // The thumbnail was MOVED out of the cache, not left there.
    expect([...mockFs.files.keys()].filter((k) => k.includes('VideoThumbnails'))).toEqual([]);
    expect(row(id)).toMatchObject({
      source: 'device', kind: 'video', duration_s: 42, device_kind: 'iPhone', holder_id: HOLDER_A,
      url: null, title: null, site_name: null, label: null, event_id: LOG, pet_id: PET,
      local_uri: `${CLIPS}/${id}.mp4`, thumb_local_uri: `${CLIPS}/${id}.jpg`, synced: 0,
    });
  });

  it('the push carries the marker and never a file path: nothing is uploaded (D-V1)', async () => {
    const id = await save();
    await syncPendingEvents();
    await syncPendingEventLinks();
    const sent = mockServer.payloads.filter((p) => p.table === 'event_links').flatMap((p) => p.rows);
    expect(sent.map((r) => r.id)).toEqual([id]);
    expect(sent[0]).not.toHaveProperty('local_uri');
    expect(sent[0]).not.toHaveProperty('thumb_local_uri');
    expect(JSON.stringify(sent)).not.toContain('file://');
  });

  it('refuses a clip the picker did not trim to 60 seconds, and writes nothing', async () => {
    await expect(savePhoneClip({ eventId: LOG, userId: 'user-a', clip: pick(61_000) }))
      .rejects.toMatchObject({ reason: 'too_long' });
    expect(clipFiles()).toEqual([]);
    expect(mockLocal.db!.prepare('SELECT COUNT(*) AS n FROM event_links').get()).toEqual({ n: 0 });
  });

  it('refuses a clip whose length the picker did not give: the cap cannot be shown to hold', async () => {
    await expect(savePhoneClip({ eventId: LOG, userId: 'user-a', clip: pick(null) }))
      .rejects.toMatchObject({ reason: 'unknown_length' });
    expect(clipFiles()).toEqual([]);
  });

  it('a picker that fails says so as a refusal, never a raw error', async () => {
    (ImagePicker.launchImageLibraryAsync as jest.Mock).mockRejectedValue(new Error('boom /private/path'));
    await expect(pickPhoneClip()).rejects.toMatchObject({ reason: 'picker_failed' });
  });

  it('a trimmed clip a hair over 60 s is kept, and its length never reads past 60', async () => {
    const id = await savePhoneClip({ eventId: LOG, userId: 'user-a', clip: pick(60_400) });
    expect(row(id)?.duration_s).toBe(60);
  });

  it('C3: the folder is excluded from the iPhone backup before a file lands in it', async () => {
    await save();
    expect(mockBackup.excluded.has(CLIPS)).toBe(true);
  });

  it('C3: when the exclusion cannot be confirmed, nothing is kept', async () => {
    mockBackup.refuse = true;
    await expect(save()).rejects.toMatchObject({ reason: 'backup_unconfirmed' });
    mockBackup.refuse = false;
    mockBackup.absent = true; // a binary built before the module
    await expect(save()).rejects.toMatchObject({ reason: 'backup_unconfirmed' });
    expect(clipFiles().filter((f) => /\.(mp4|jpg)/.test(f))).toEqual([]);
    expect(mockLocal.db!.prepare('SELECT COUNT(*) AS n FROM event_links').get()).toEqual({ n: 0 });
  });

  it('a thumbnail that fails leaves no file and no row (the copy settles as not saved)', async () => {
    mockThumbs.fail = true;
    const err = await save().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(PhoneClipError);
    expect((err as PhoneClipError).reason).toBe('copy_failed');
    expect(clipFiles().filter((f) => /\.(mp4|jpg|part)/.test(f))).toEqual([]);
    expect(mockLocal.db!.prepare('SELECT COUNT(*) AS n FROM event_links').get()).toEqual({ n: 0 });
  });

  it('a sign-out while the video copies stops the save before a frame is drawn: nothing of it stays (CUL-3372)', async () => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { notifySignedOut } = require('./signOutEpoch') as { notifySignedOut: () => void };
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const thumbnail = (require('expo-video-thumbnails') as { getThumbnailAsync: jest.Mock }).getThumbnailAsync;
    thumbnail.mockClear();
    // The sign-out and its purge both go by while the copy runs, so the bytes land after them.
    mockFs.duringCopy = () => { notifySignedOut(); void purgePhoneClipFiles(); };
    await expect(save()).rejects.toMatchObject({ reason: 'signed_out' });
    expect(thumbnail).not.toHaveBeenCalled();
    expect(clipFiles()).toEqual([]);
    expect(mockLocal.db!.prepare('SELECT COUNT(*) AS n FROM event_links').get()).toEqual({ n: 0 });
  });

  it('refuses a log this phone does not hold live', async () => {
    await expect(save('user-a', 'no-such-log')).rejects.toMatchObject({ reason: 'no_log' });
  });

  it('a log removed while the clip copies is refused at the write: no row, no file (CUL-3260)', async () => {
    // The log goes at the last moment it could: after the early read and the copy, as the
    // marker's insert is prepared.
    const db = mockLocal.db!;
    const prepare = db.prepare.bind(db);
    const spy = jest.spyOn(db, 'prepare').mockImplementation((...args: unknown[]) => {
      const sql = String(args[0]);
      if (/^\s*INSERT INTO event_links/.test(sql)) {
        prepare('UPDATE events SET deleted_at = ? WHERE id = ?').run(T0, LOG);
      }
      return prepare(sql);
    });
    await expect(save()).rejects.toMatchObject({ reason: 'no_log' });
    spy.mockRestore();
    expect(db.prepare('SELECT COUNT(*) AS n FROM event_links').get()).toEqual({ n: 0 });
    expect(clipFiles().filter((f) => !f.endsWith('owner.json'))).toEqual([]);
    expect([...mockFs.files.keys()].filter((k) => k.includes('VideoThumbnails'))).toEqual([]);
  });

  it('a folder another account left is purged before this account\'s first clip lands', async () => {
    const first = await save('user-a');
    const second = await save('user-b');
    expect(clipFiles()).toEqual([`${CLIPS}/${second}.jpg`, `${CLIPS}/${second}.json`, `${CLIPS}/${second}.mp4`, `${CLIPS}/owner.json`]);
    expect(clipFiles().some((f) => f.includes(first))).toBe(false);
    expect(JSON.parse(mockFs.files.get(`${CLIPS}/owner.json`)!)).toEqual({ userId: 'user-b', held: false });
  });
});

describe('the holder id (C7)', () => {
  it('comes from expo-crypto\'s cryptographic randomUUID, never Math.random', async () => {
    const random = jest.spyOn(Math, 'random');
    const id = await clipHolderIdFor('user-a');
    expect(id).toBe(HOLDER_A);
    expect(mockRandomUUID).toHaveBeenCalledTimes(1);
    expect(random).not.toHaveBeenCalled();
    random.mockRestore();
  });

  it('is once per install AND account: kept for the same account, fresh for another', async () => {
    expect(await clipHolderIdFor('user-a')).toBe(HOLDER_A);
    expect(await clipHolderIdFor('user-a')).toBe(HOLDER_A);
    expect(await clipHolderIdFor('user-b')).toBe(HOLDER_B);
    expect(JSON.parse(mockKeychain.get(CLIP_HOLDER_KEY)!)).toEqual({ userId: 'user-b', holderId: HOLDER_B });
  });
});

describe('the privacy review\'s cases', () => {
  it('a thumbnail frame the save could not move is removed from the thumbnail cache', async () => {
    mockFs.failMove = /\/clips\/[^/]+\.jpg$/;
    await expect(save()).rejects.toMatchObject({ reason: 'copy_failed' });
    expect([...mockFs.files.keys()].filter((k) => k.includes('VideoThumbnails'))).toEqual([]);
    expect(clipFiles().filter((f) => !f.endsWith('owner.json'))).toEqual([]);
  });

  it('the owner marker is written whole: no temporary file is left beside it', async () => {
    await save();
    expect(mockFs.files.has(`${CLIPS}/owner.json.part`)).toBe(false);
    expect(JSON.parse(mockFs.files.get(`${CLIPS}/owner.json`)!)).toEqual({ userId: 'user-a', held: false });
  });

  it('an Undo whose rename fails keeps the only copy: the restored row still names it, and the sweep keeps it', async () => {
    const id = await save();
    const held = await removePhoneClip(id);
    mockFs.failMove = new RegExp(`/clips/(?!${id})[^/]+\\.(mp4|jpg)$`);
    const back = await restoreRemovedPhoneClip(id, held!);
    mockFs.failMove = null;
    expect(row(back)).toMatchObject({ local_uri: `${CLIPS}/${id}.mp4`, thumb_local_uri: `${CLIPS}/${id}.jpg` });
    await settlePhoneClips('user-a', true);
    expect(clipFiles()).toContain(`${CLIPS}/${id}.mp4`);
  });

  it('an Undo that cannot write its row (the log is gone) lets the removal stand, files and all', async () => {
    const id = await save();
    const held = await removePhoneClip(id);
    await softDeleteEvent(LOG);
    await expect(restoreRemovedPhoneClip(id, held!)).rejects.toThrow();
    expect(clipFiles().some((f) => f.includes(id))).toBe(false);
  });

  it('a settle that purges another account\'s folder drops that account\'s holder slot too', async () => {
    await save('user-a');
    mockUser.id = 'user-b';
    await settlePhoneClips('user-b', true);
    expect(clipFiles()).toEqual([]);
    expect(mockKeychain.has(CLIP_HOLDER_KEY)).toBe(false);
  });

  it('a keychain that cannot be read refuses the save rather than overwrite this account\'s holder id', async () => {
    await save();
    mockKeychainFails.read = true;
    await expect(save()).rejects.toMatchObject({ reason: 'copy_failed' });
    mockKeychainFails.read = false;
    expect(JSON.parse(mockKeychain.get(CLIP_HOLDER_KEY)!)).toEqual({ userId: 'user-a', holderId: HOLDER_A });
  });
});

describe('the second privacy pass\'s cases', () => {
  it('B2: after an Undo whose rename failed, the restored clip is still counted', async () => {
    const id = await save();
    const held = await removePhoneClip(id);
    mockFs.failMove = new RegExp(`/clips/(?!${id})[^/]+\\.(mp4|jpg)$`);
    await restoreRemovedPhoneClip(id, held!);
    mockFs.failMove = null;
    expect(await countPhoneClipsKept()).toBe(1);
  });

  it('B3: a folder that cannot be listed counts one, so the warning still fires', async () => {
    await save();
    mockFs.failList = true;
    expect(await countPhoneClipsKept()).toBe(1);
  });

  it('B4: a keychain that cannot be read as a hold ends keeps the hold and every clip', async () => {
    const id = await save();
    await new Promise((r) => setTimeout(r, 0));
    mockTable('event_links').clear(); // the marker never reached the server
    await clearLocalData();
    await applyClipWipe({ kind: 'hold', userId: 'user-a' });
    mockKeychainFails.read = true;
    await hydrateFromCloud();
    expect(clipFiles()).toContain(`${CLIPS}/${id}.mp4`);
    expect(JSON.parse(mockFs.files.get(`${CLIPS}/owner.json`)!).held).toBe(true);
    mockKeychainFails.read = false;
    await hydrateFromCloud(); // the next pull can read it: the marker is rebuilt
    expect(row(id)).toMatchObject({ source: 'device', local_uri: `${CLIPS}/${id}.mp4` });
  });

  it('B5: an owner marker that cannot be read is not purged on: the settle waits', async () => {
    const id = await save();
    mockFs.files.set(`${CLIPS}/owner.json`, '{"userId": "user-a", "hel'); // torn by a disk error
    await settlePhoneClips('user-a', true);
    expect(clipFiles()).toContain(`${CLIPS}/${id}.mp4`);
  });

  it('a rebuilt marker takes the log\'s pet, not the sidecar\'s', async () => {
    const id = await save();
    await new Promise((r) => setTimeout(r, 0));
    mockTable('event_links').clear();
    await clearLocalData();
    await applyClipWipe({ kind: 'hold', userId: 'user-a' });
    mockTable('events').set(LOG, { ...mockTable('events').get(LOG)!, pet_id: 'pet-2', updated_at: '2026-12-16T10:00:00.000Z' });
    await hydrateFromCloud();
    expect(row(id)?.pet_id).toBe('pet-2');
  });
});

describe('a sign-out the owner chose, and an account deletion: nothing survives', () => {
  it('the row wipe never deletes a clip by itself; the purge then takes every file and the holder id', async () => {
    const id = await save();
    // An orphan the row wipe could never name: an interrupted copy.
    mockFs.files.set(`${CLIPS}/0b0b0b0b-0b0b-4b0b-8b0b-0b0b0b0b0b0b.mp4.part`, 'x');
    await clearLocalData();
    expect(clipFiles()).toContain(`${CLIPS}/${id}.mp4`); // the row wipe left it for the clip step
    await applyClipWipe({ kind: 'purge' });
    expect(clipFiles()).toEqual([]);
    expect(mockKeychain.has(CLIP_HOLDER_KEY)).toBe(false);
  });

});

describe('a sign-out the owner did not choose (C2): held for the same account', () => {
  async function involuntarySignOut(userId: string | null): Promise<void> {
    await clearLocalData();
    await applyClipWipe({ kind: 'hold', userId });
  }

  it('keeps the files and the holder id, marked held for that account', async () => {
    const id = await save();
    await syncPendingEvents();
    await syncPendingEventLinks();
    await involuntarySignOut('user-a');
    expect(clipFiles()).toEqual([`${CLIPS}/${id}.jpg`, `${CLIPS}/${id}.json`, `${CLIPS}/${id}.mp4`, `${CLIPS}/owner.json`]);
    expect(JSON.parse(mockFs.files.get(`${CLIPS}/owner.json`)!)).toEqual({ userId: 'user-a', held: true, heldAt: expect.any(String) });
    expect(JSON.parse(mockKeychain.get(CLIP_HOLDER_KEY)!)).toEqual({ userId: 'user-a', holderId: HOLDER_A });
  });

  it('the same account signing back in re-attaches its clip after the pull, and the hold ends', async () => {
    const id = await save();
    await syncPendingEvents();
    await syncPendingEventLinks();
    await involuntarySignOut('user-a');
    expect(row(id)).toBeUndefined();
    await hydrateFromCloud();
    expect(row(id)).toMatchObject({
      source: 'device', holder_id: HOLDER_A,
      local_uri: `${CLIPS}/${id}.mp4`, thumb_local_uri: `${CLIPS}/${id}.jpg`, synced: 1,
    });
    expect(JSON.parse(mockFs.files.get(`${CLIPS}/owner.json`)!)).toEqual({ userId: 'user-a', held: false });
    expect(await countPhoneClipsKept()).toBe(1);
  });

  it('a pull that could not read keeps the hold: no held file is swept', async () => {
    const id = await save();
    await syncPendingEvents();
    await syncPendingEventLinks();
    await involuntarySignOut('user-a');
    mockServer.failLinksRead = true;
    await hydrateFromCloud();
    expect(clipFiles()).toContain(`${CLIPS}/${id}.mp4`);
    expect(JSON.parse(mockFs.files.get(`${CLIPS}/owner.json`)!).held).toBe(true);
  });

  it('a held clip is still counted by the next chosen sign-out\'s warning, row or no row', async () => {
    await save();
    await involuntarySignOut('user-a');
    expect(await countPhoneClipsKept()).toBe(1);
  });

  it('another account signing in purges them, and gets a fresh holder id', async () => {
    await save();
    await involuntarySignOut('user-a');
    mockUser.id = 'user-b';
    await hydrateFromCloud();
    expect(clipFiles()).toEqual([]);
    expect(await clipHolderIdFor('user-b')).toBe(HOLDER_B);
  });

  it('a hold that can name no account, over an unmarked folder, purges', async () => {
    await save();
    mockFs.files.delete(`${CLIPS}/owner.json`);
    await involuntarySignOut(null);
    expect(clipFiles()).toEqual([]);
  });

  it('a second wipe that has lost the user id keeps the hold the first one named', async () => {
    const id = await save();
    await clearLocalData();
    await applyClipWipe({ kind: 'hold', userId: 'user-a', now: new Date(T0) });
    // the recovery reconcile's own SIGNED_OUT, store already null, a day later
    await applyClipWipe({ kind: 'hold', userId: null, now: new Date('2026-12-17T08:00:00.000Z') });
    expect(clipFiles()).toContain(`${CLIPS}/${id}.mp4`);
    // The 30 days run from when the account left, not from the second SIGNED_OUT about it.
    expect(JSON.parse(mockFs.files.get(`${CLIPS}/owner.json`)!)).toEqual({ userId: 'user-a', held: true, heldAt: T0 });
  });

  it('a hold naming a different account than the folder\'s purges', async () => {
    await save('user-a');
    await involuntarySignOut('user-b');
    expect(clipFiles()).toEqual([]);
  });

  it('a clip whose marker never reached the server comes back from its sidecar when the hold ends (C2)', async () => {
    const id = await save();
    // The add's own push may already have landed; this clip's row never reached the server.
    await new Promise((r) => setTimeout(r, 0));
    mockTable('event_links').clear();
    await involuntarySignOut('user-a'); // the unsynced row went with the wipe
    await hydrateFromCloud(); // the log is pulled back; the marker is rebuilt and queued
    expect(row(id)).toMatchObject({
      source: 'device', event_id: LOG, pet_id: PET, duration_s: 42, holder_id: HOLDER_A,
      local_uri: `${CLIPS}/${id}.mp4`, thumb_local_uri: `${CLIPS}/${id}.jpg`, deleted_at: null,
    });
    expect(clipFiles()).toContain(`${CLIPS}/${id}.mp4`);
    // Queued and pushed again as the marker it was: the server holds it, with no file path.
    await new Promise((r) => setTimeout(r, 0));
    await syncPendingEventLinks();
    expect(mockTable('event_links').get(id)).toMatchObject({ source: 'device', holder_id: HOLDER_A });
    expect(mockTable('event_links').get(id)).not.toHaveProperty('local_uri');
  });

  it('a held clip with no sidecar and no row is swept once the hold ends', async () => {
    const id = await save();
    await new Promise((r) => setTimeout(r, 0));
    mockTable('event_links').clear();
    mockFs.files.delete(`${CLIPS}/${id}.json`);
    await involuntarySignOut('user-a');
    await hydrateFromCloud();
    expect(clipFiles().some((f) => f.includes(id))).toBe(false);
  });

  it('a rebuilt clip whose log is not here yet is kept, not swept', async () => {
    const id = await save();
    await new Promise((r) => setTimeout(r, 0));
    mockTable('event_links').clear();
    mockTable('events').clear(); // the log never reached the server either
    await involuntarySignOut('user-a');
    await hydrateFromCloud();
    expect(row(id)).toBeUndefined();
    expect(clipFiles()).toContain(`${CLIPS}/${id}.mp4`);
  });
});

describe('every path that makes an item not live deletes its files (CUL-3231 instance 4)', () => {
  it('own Remove keeps the files through the Undo window, then deletes them when it lapses', async () => {
    const id = await save();
    const held = await removePhoneClip(id);
    expect(held).not.toBeNull();
    await settlePhoneClips('user-a', true); // a sync inside the Undo window
    expect(clipFiles()).toContain(`${CLIPS}/${id}.mp4`);
    expect(await countPhoneClipsKept()).toBe(0); // a removed clip is not counted as kept
    discardRemovedPhoneClip(id, held!);
    expect(clipFiles().some((f) => f.includes(id))).toBe(false);
  });

  it('Undo brings the clip back on a new row, its files renamed to the new id', async () => {
    const id = await save();
    const held = await removePhoneClip(id);
    const back = await restoreRemovedPhoneClip(id, held!);
    expect(back).not.toBe(id);
    expect(row(back)).toMatchObject({
      source: 'device', holder_id: HOLDER_A,
      local_uri: `${CLIPS}/${back}.mp4`, thumb_local_uri: `${CLIPS}/${back}.jpg`,
    });
    expect(clipFiles()).toEqual([`${CLIPS}/${back}.jpg`, `${CLIPS}/${back}.json`, `${CLIPS}/${back}.mp4`, `${CLIPS}/owner.json`]);
    await settlePhoneClips('user-a', true);
    expect(clipFiles()).toContain(`${CLIPS}/${back}.mp4`);
  });

  it('a removal whose Undo was never settled (the app was killed) is swept', async () => {
    const id = await save();
    await removePhoneClip(id);
    __resetPhoneClipMemoryForTests(); // a new launch: the in-memory Undo window is gone
    await settlePhoneClips('user-a', true);
    expect(clipFiles().some((f) => f.includes(id))).toBe(false);
  });

  it('a pulled tombstone (removed on another phone) deletes the file on the next sync', async () => {
    const id = await save();
    await syncPendingEvents();
    await syncPendingEventLinks();
    const server = mockTable('event_links').get(id)!;
    mockTable('event_links').set(id, { ...server, deleted_at: '2026-12-16T09:00:00.000Z', holder_id: null, updated_at: '2026-12-16T09:00:00.000Z' });
    await hydrateFromCloud();
    expect(row(id)?.deleted_at).not.toBeNull();
    expect(clipFiles().some((f) => f.includes(id))).toBe(false);
  });

  it('a removed log takes its clip\'s files on the next sync', async () => {
    const id = await save();
    await softDeleteEvent(LOG);
    await settlePhoneClips('user-a', true);
    expect(clipFiles().some((f) => f.includes(id))).toBe(false);
  });

  it('a row naming an older app container is re-pointed at the file as it is now, and the wipe never deletes through it', async () => {
    const id = await save();
    const stale = `file:///var/mobile/Containers/Data/Application/OLD/Documents/clips/${id}.mp4`;
    mockLocal.db!.prepare('UPDATE event_links SET local_uri = ?, thumb_local_uri = NULL WHERE id = ?').run(stale, id);
    await settlePhoneClips('user-a', true);
    expect(row(id)).toMatchObject({ local_uri: `${CLIPS}/${id}.mp4`, thumb_local_uri: `${CLIPS}/${id}.jpg` });
    mockLocal.db!.prepare('UPDATE event_links SET local_uri = ? WHERE id = ?').run(stale, id);
    mockFs.files.set(stale, 'old-container-copy');
    await clearLocalData();
    expect(mockFs.files.has(stale)).toBe(true); // a clip path is never the row wipe's to delete
  });

  it('Remove then lapse deletes the files by id, whatever path the row held', async () => {
    const id = await save();
    mockLocal.db!.prepare('UPDATE event_links SET local_uri = ? WHERE id = ?').run('file:///gone/clips/x.mp4', id);
    const held = await removePhoneClip(id);
    discardRemovedPhoneClip(id, held!);
    expect(clipFiles().some((f) => f.includes(id))).toBe(false);
  });

  it('a marker rebuilt onto a log removed as its insert is prepared is not written, and the next sync takes the files (CUL-3260)', async () => {
    const id = await save();
    const db = mockLocal.db!;
    db.prepare('DELETE FROM event_links WHERE id = ?').run(id); // a wipe took the marker; the sidecar remains
    const prepare = db.prepare.bind(db);
    const spy = jest.spyOn(db, 'prepare').mockImplementation((...args: unknown[]) => {
      const sql = String(args[0]);
      if (/^\s*INSERT OR IGNORE INTO event_links/.test(sql)) {
        prepare('UPDATE events SET deleted_at = ? WHERE id = ?').run(T0, LOG);
      }
      return prepare(sql);
    });
    await settlePhoneClips('user-a', true);
    spy.mockRestore();
    expect(db.prepare('SELECT COUNT(*) AS n FROM event_links').get()).toEqual({ n: 0 });
    await settlePhoneClips('user-a', true);
    expect(clipFiles().some((f) => f.includes(id))).toBe(false);
  });

  it('a clip whose log has not reached this phone is kept: a missing log is not a removal', async () => {
    const id = await save();
    mockLocal.db!.prepare('DELETE FROM events WHERE id = ?').run(LOG);
    await settlePhoneClips('user-a', true);
    expect(clipFiles()).toContain(`${CLIPS}/${id}.mp4`);
  });

  it('an interrupted copy no row names is swept', async () => {
    await save();
    const orphan = `${CLIPS}/0b0b0b0b-0b0b-4b0b-8b0b-0b0b0b0b0b0b.mp4.part`;
    mockFs.files.set(orphan, 'x');
    await settlePhoneClips('user-a', true);
    expect(mockFs.files.has(orphan)).toBe(false);
  });

  it('a sign-out landing mid-settle deletes nothing', async () => {
    const id = await save();
    await clearLocalData(); // the rows are gone, as a wipe overtaking the settle leaves them
    // The wipe lands just after the settle began: its first check passes, every later one fails.
    let checks = 0;
    await settlePhoneClips('user-a', true, () => ++checks > 1);
    expect(clipFiles()).toContain(`${CLIPS}/${id}.mp4`);
  });
});

describe('the count the sign-out confirm names (criterion 17)', () => {
  it('counts each clip kept here, and nothing removed', async () => {
    expect(await countPhoneClipsKept()).toBe(0);
    const a = await save();
    await save();
    expect(await countPhoneClipsKept()).toBe(2);
    const held = await removePhoneClip(a);
    expect(await countPhoneClipsKept()).toBe(1);
    discardRemovedPhoneClip(a, held!);
    expect(await countPhoneClipsKept()).toBe(1);
  });
});

// ── CUL-3232 and CUL-3231 instance 5 ────────────────────────────────────────

describe('a chosen sign-out lets go of the holder id first (CUL-3232, ruled (A) 2026-12-18)', () => {
  /** Settings' order: the release while signed in, then SIGNED_OUT's row wipe and purge. */
  async function chosenSignOut(): Promise<boolean> {
    const ok = await releaseClipHoldsBeforeSignOut();
    await clearLocalData();
    await applyClipWipe({ kind: 'purge' });
    return ok;
  }

  /**
   * The words this phone's card would say about a clip row, as LinksSection builds them, with
   * the true line switched on (`proven`) or as shipped. `OTHER_IPHONE_PROVEN` stays off until
   * the privacy review's B1 is ruled, so the clearing is proven against the true line here.
   */
  async function lineFor(id: string, proven: boolean): Promise<string> {
    const r = row(id) as { local_uri: string | null; holder_id: string | null; device_kind: 'iPhone' };
    __resetClipWhereForTests();
    useAuthStore.setState({ session: { user: { id: 'user-a' } } as never });
    const mine = await readThisHolderId();
    expect(mine).toBe((await existingHolderIdFor('user-a')).id);
    const place = clipPlaceOf(r, clipFilesHere(id), mine);
    if (place.kind === 'gone') return CLIP_GONE_LINE;
    if (place.kind === 'here') return 'here';
    return proven ? clipElsewhereLine(r.device_kind, place.holderOther, true) : clipElsewhereLine(r.device_kind, place.holderOther);
  }

  it('one phone, signed out and back in: the server row names no holder, so even the true line claims no other iPhone', async () => {
    const id = await save();
    await syncPendingEvents();
    await syncPendingEventLinks();
    expect(mockTable('event_links').get(id)).toMatchObject({ holder_id: HOLDER_A });

    expect(await chosenSignOut()).toBe(true);
    expect(mockRelease.calls).toEqual([{ values: { holder_id: null }, col: 'holder_id', v: HOLDER_A }]);
    expect(mockTable('event_links').get(id)).toMatchObject({ holder_id: null, deleted_at: null });
    expect(clipFiles()).toEqual([]);
    expect(mockKeychain.has(CLIP_HOLDER_KEY)).toBe(false);

    await hydrateFromCloud(); // the same account signs back in on the same phone
    expect(row(id)).toMatchObject({ source: 'device', holder_id: null, local_uri: null });
    expect(await lineFor(id, true)).toBe('Saved on an iPhone, not this one');
  });

  it('without the release (the old order), the true line would have said another iPhone: the test can see the bug', async () => {
    const id = await save();
    await syncPendingEvents();
    await syncPendingEventLinks();
    await clearLocalData();
    await applyClipWipe({ kind: 'purge' });
    await hydrateFromCloud();
    expect(await lineFor(id, true)).toBe('On your other iPhone');
  });

  it('a clearing push that fails leaves the honest line: the row still names a dead holder, so the true line stays off', async () => {
    const id = await save();
    await syncPendingEvents();
    await syncPendingEventLinks();
    mockRelease.fail = true;

    expect(await chosenSignOut()).toBe(false);
    expect(mockTable('event_links').get(id)).toMatchObject({ holder_id: HOLDER_A }); // still named
    expect(clipFiles()).toEqual([]); // the files go all the same (T-12)
    expect(mockKeychain.has(CLIP_HOLDER_KEY)).toBe(false); // and the id with them, as before

    await hydrateFromCloud();
    expect(row(id)).toMatchObject({ holder_id: HOLDER_A, local_uri: null });
    // The shipped line claims no particular phone. This is the case the switch must not be
    // flipped over: the true line would name an install that holds nothing (B1).
    expect(OTHER_IPHONE_PROVEN).toBe(false);
    expect(await lineFor(id, false)).toBe('Saved on an iPhone, not this one');
    expect(await lineFor(id, true)).toBe('On your other iPhone');
  });

  it('a clearing push that never answers counts as failed after the bound, and the sign-out goes on', async () => {
    await save();
    await syncPendingEvents();
    await syncPendingEventLinks();
    mockRelease.hang = true;
    jest.useFakeTimers();
    try {
      const pending = releaseClipHolds('user-a');
      await jest.advanceTimersByTimeAsync(CLIP_RELEASE_TIMEOUT_MS);
      expect(await pending).toBe(false);
    } finally {
      jest.useRealTimers();
    }
  });

  it('a session that cannot be read at sign-out clears nothing, and says so', async () => {
    await save();
    mockUser.session = 'throws';
    expect(await releaseClipHoldsBeforeSignOut()).toBe(false);
    expect(mockRelease.calls).toEqual([]);
  });

  it('an install that never held a clip pushes nothing, and a keychain it cannot read pushes nothing', async () => {
    expect(await releaseClipHolds('user-a')).toBe(true);
    expect(mockRelease.calls).toEqual([]);
    await save();
    mockKeychainFails.read = true;
    expect(await releaseClipHolds('user-a')).toBe(false);
    expect(mockRelease.calls).toEqual([]);
  });

  it('the release only ever writes null: 132\'s guard then keeps a cleared holder cleared', async () => {
    const id = await save();
    await syncPendingEvents();
    await syncPendingEventLinks();
    await releaseClipHolds('user-a');
    expect(mockRelease.calls.every((c) => c.values.holder_id === null)).toBe(true);
    expect(mockTable('event_links').get(id)).toMatchObject({ holder_id: null });
  });
});

describe('a hold older than 30 days purges at a launch with no session (CUL-3231 instance 5)', () => {
  const LEFT = new Date('2026-11-01T08:00:00.000Z');
  async function heldClip(): Promise<string> {
    const id = await save();
    await clearLocalData();
    await applyClipWipe({ kind: 'hold', userId: 'user-a', now: LEFT });
    mockUser.session = 'absent';
    return id;
  }

  it('exactly 30 days keeps the hold', async () => {
    const id = await heldClip();
    expect(await purgeStaleClipHold(new Date(LEFT.getTime() + CLIP_HOLD_MAX_MS))).toBe('kept');
    expect(clipFiles()).toContain(`${CLIPS}/${id}.mp4`);
    expect(mockKeychain.has(CLIP_HOLDER_KEY)).toBe(true);
  });

  it('a millisecond past 30 days purges the files, the folder and the holder id', async () => {
    await heldClip();
    expect(await purgeStaleClipHold(new Date(LEFT.getTime() + CLIP_HOLD_MAX_MS + 1))).toBe('purged');
    expect(clipFiles()).toEqual([]);
    expect(mockKeychain.has(CLIP_HOLDER_KEY)).toBe(false);
  });

  it('a retained session (a refresh that failed offline) never purges, however old the hold', async () => {
    const id = await heldClip();
    mockUser.session = 'retained';
    expect(await purgeStaleClipHold(new Date(LEFT.getTime() + 90 * 24 * 3600 * 1000))).toBe('none');
    expect(clipFiles()).toContain(`${CLIPS}/${id}.mp4`);
  });

  it('a signed-in launch never purges here: the settle step owns that folder', async () => {
    const id = await heldClip();
    mockUser.session = 'live';
    expect(await purgeStaleClipHold(new Date(LEFT.getTime() + 90 * 24 * 3600 * 1000))).toBe('none');
    expect(clipFiles()).toContain(`${CLIPS}/${id}.mp4`);
  });

  it('a folder that is not held is never touched', async () => {
    const id = await save();
    mockUser.session = 'absent';
    expect(await purgeStaleClipHold(new Date('2027-06-01T00:00:00.000Z'))).toBe('none');
    expect(clipFiles()).toContain(`${CLIPS}/${id}.mp4`);
  });

  it('a hold marked before the clock existed starts it at that launch, then purges 30 days on', async () => {
    const id = await heldClip();
    mockFs.files.set(`${CLIPS}/owner.json`, JSON.stringify({ userId: 'user-a', held: true }));
    const first = new Date('2026-12-20T08:00:00.000Z');
    expect(await purgeStaleClipHold(first)).toBe('kept');
    expect(JSON.parse(mockFs.files.get(`${CLIPS}/owner.json`)!)).toEqual({ userId: 'user-a', held: true, heldAt: first.toISOString() });
    expect(clipFiles()).toContain(`${CLIPS}/${id}.mp4`);
    expect(await purgeStaleClipHold(new Date(first.getTime() + CLIP_HOLD_MAX_MS + 1))).toBe('purged');
    expect(clipFiles()).toEqual([]);
  });

  // CUL-3262: a marker that is missing, torn or unreadable no longer stops the 30-day purge.
  // The hold is dated by the folder's or the marker file's modification time instead.
  const MARKER = `${CLIPS}/owner.json`;
  const breakMarker: Record<string, () => void> = {
    torn: () => { mockFs.files.set(MARKER, '{"userId": "user-a", "hel'); mockFs.mtimes.set(MARKER, LEFT.getTime()); },
    missing: () => { mockFs.files.delete(MARKER); mockFs.mtimes.set(CLIPS, LEFT.getTime()); },
    unreadable: () => { mockFs.unreadable.add(MARKER); },
  };
  async function heldAtLeft(): Promise<string> {
    mockFs.now = () => LEFT.getTime(); // every file and the folder dated when the account left
    const id = await heldClip();
    mockFs.now = () => Date.now();
    return id;
  }

  for (const kind of Object.keys(breakMarker)) {
    it(`a ${kind} marker: exactly 30 days by the folder's date keeps the hold`, async () => {
      const id = await heldAtLeft();
      breakMarker[kind]();
      expect(await purgeStaleClipHold(new Date(LEFT.getTime() + CLIP_HOLD_MAX_MS))).toBe('kept');
      expect(clipFiles()).toContain(`${CLIPS}/${id}.mp4`);
      expect(mockKeychain.has(CLIP_HOLDER_KEY)).toBe(true);
    });

    it(`a ${kind} marker: past 30 days by the folder's date purges the files, the folder and the holder id`, async () => {
      await heldAtLeft();
      breakMarker[kind]();
      expect(await purgeStaleClipHold(new Date(LEFT.getTime() + CLIP_HOLD_MAX_MS + 1))).toBe('purged');
      expect(clipFiles()).toEqual([]);
      expect(mockKeychain.has(CLIP_HOLDER_KEY)).toBe(false);
    });
  }

  it('a torn marker newer than its folder is dated by the marker: the later date wins', async () => {
    const id = await heldAtLeft();
    breakMarker.torn();
    const later = LEFT.getTime() + 10 * 24 * 3600 * 1000;
    mockFs.mtimes.set(MARKER, later);
    expect(await purgeStaleClipHold(new Date(LEFT.getTime() + CLIP_HOLD_MAX_MS + 1))).toBe('kept');
    expect(clipFiles()).toContain(`${CLIPS}/${id}.mp4`);
    expect(await purgeStaleClipHold(new Date(later + CLIP_HOLD_MAX_MS + 1))).toBe('purged');
  });

  it('an unreadable marker with no readable date is kept, never purged on a guess', async () => {
    const id = await heldAtLeft();
    breakMarker.unreadable();
    mockFs.failDates = true;
    expect(await purgeStaleClipHold(new Date(LEFT.getTime() + 365 * 24 * 3600 * 1000))).toBe('kept');
    expect(clipFiles()).toContain(`${CLIPS}/${id}.mp4`);
  });

  it('a date the phone reports as 0 (Android, an I/O error) is no date: the folder is kept', async () => {
    const id = await heldAtLeft();
    breakMarker.missing();
    mockFs.mtimes.set(CLIPS, 0);
    expect(await purgeStaleClipHold(new Date(LEFT.getTime() + 90 * 24 * 3600 * 1000))).toBe('kept');
    expect(clipFiles()).toContain(`${CLIPS}/${id}.mp4`);
  });

  it('a missing marker over an empty folder has nothing to purge', async () => {
    mockFs.dirs.add(CLIPS);
    mockFs.mtimes.set(CLIPS, LEFT.getTime());
    expect(await purgeStaleClipHold(new Date(LEFT.getTime() + 90 * 24 * 3600 * 1000))).toBe('none');
  });

  for (const kind of ['torn', 'unreadable'] as const) {
    it(`settle: a ${kind} marker younger than 30 days still waits (B5)`, async () => {
      const id = await save();
      breakMarker[kind]();
      const young = Date.now() - CLIP_HOLD_MAX_MS + 60_000;
      mockFs.mtimes.set(CLIPS, young);
      mockFs.mtimes.set(MARKER, young);
      await settlePhoneClips('user-a', true);
      expect(clipFiles()).toContain(`${CLIPS}/${id}.mp4`);
    });

    it(`settle: a ${kind} marker older than 30 days, every clip this account's, is re-marked: nothing is lost`, async () => {
      const id = await save();
      breakMarker[kind]();
      const old = Date.now() - CLIP_HOLD_MAX_MS - 60_000;
      mockFs.mtimes.set(CLIPS, old);
      mockFs.mtimes.set(MARKER, old);
      await settlePhoneClips('user-a', false); // no pull read yet: the re-marked hold waits for one
      expect(clipFiles()).toContain(`${CLIPS}/${id}.mp4`);
      expect(JSON.parse(mockFs.files.get(MARKER)!)).toEqual({ userId: 'user-a', held: true, heldAt: expect.any(String), heldSignedIn: true });
      await settlePhoneClips('user-a', true); // the pull reads: the hold ends, the clip stays
      expect(clipFiles()).toContain(`${CLIPS}/${id}.mp4`);
      expect(row(id)).toMatchObject({ local_uri: `${CLIPS}/${id}.mp4` });
      expect(JSON.parse(mockFs.files.get(MARKER)!)).toEqual({ userId: 'user-a', held: false });
    });

    it(`settle: a ${kind} marker younger than 30 days, with nothing to prove whose, still waits`, async () => {
      const id = await save();
      breakMarker[kind]();
      mockFs.files.delete(`${CLIPS}/${id}.json`);
      mockLocal.db!.prepare('DELETE FROM event_links').run();
      const young = Date.now() - CLIP_HOLD_MAX_MS + 60_000;
      mockFs.mtimes.set(CLIPS, young);
      mockFs.mtimes.set(MARKER, young);
      await settlePhoneClips('user-a', true);
      expect(clipFiles()).toContain(`${CLIPS}/${id}.mp4`);
    });

    it(`settle: a ${kind} marker older than 30 days, rows wiped, the sidecar alone proves it this account's`, async () => {
      const id = await save();
      breakMarker[kind]();
      mockLocal.db!.prepare('DELETE FROM event_links').run(); // the sign-out wipe took the row
      const old = Date.now() - CLIP_HOLD_MAX_MS - 60_000;
      mockFs.mtimes.set(CLIPS, old);
      mockFs.mtimes.set(MARKER, old);
      await settlePhoneClips('user-a', false);
      expect(clipFiles()).toContain(`${CLIPS}/${id}.mp4`);
      expect(JSON.parse(mockFs.files.get(MARKER)!).held).toBe(true);
    });

    it(`settle: a ${kind} marker older than 30 days, a clip with no sidecar but a live row naming it, is re-marked`, async () => {
      const id = await save();
      breakMarker[kind]();
      mockFs.files.delete(`${CLIPS}/${id}.json`);
      const old = Date.now() - CLIP_HOLD_MAX_MS - 60_000;
      mockFs.mtimes.set(CLIPS, old);
      mockFs.mtimes.set(MARKER, old);
      await settlePhoneClips('user-a', false);
      expect(clipFiles()).toContain(`${CLIPS}/${id}.mp4`);
      expect(JSON.parse(mockFs.files.get(MARKER)!).held).toBe(true);
    });

    it(`settle: a ${kind} marker older than 30 days, with a clip it cannot prove is this account's, purges`, async () => {
      const id = await save();
      breakMarker[kind]();
      mockFs.files.delete(`${CLIPS}/${id}.json`); // no sidecar and no row: no proof whose it is
      mockLocal.db!.prepare('DELETE FROM event_links').run();
      const old = Date.now() - CLIP_HOLD_MAX_MS - 60_000;
      mockFs.mtimes.set(CLIPS, old);
      mockFs.mtimes.set(MARKER, old);
      await settlePhoneClips('user-a', true);
      expect(clipFiles()).toEqual([]);
    });

    it(`settle: a ${kind} marker older than 30 days, another account with its own holder id and our row still here, purges`, async () => {
      await save('user-a');
      breakMarker[kind]();
      mockKeychain.set(CLIP_HOLDER_KEY, JSON.stringify({ userId: 'user-b', holderId: HOLDER_B }));
      const old = Date.now() - CLIP_HOLD_MAX_MS - 60_000;
      mockFs.mtimes.set(CLIPS, old);
      mockFs.mtimes.set(MARKER, old);
      await settlePhoneClips('user-b', false);
      expect(clipFiles()).toEqual([]);
    });

    // CUL-3268 instance 1 changes #1808's mixed-folder test deliberately: one clip the phone
    // cannot prove is this account's no longer takes the proven ones with it. CUL-3287 instance 3
    // changes it again: past the bound a torn marker is settled like the missing one, so the
    // stray (no sidecar, no row) is unproven at once rather than wait for a pull.
    it(`settle: a ${kind} marker older than 30 days over a mixed folder keeps the proven clip; the unproven one goes alone, pull or no pull`, async () => {
      const id = await save();
      const stray = '0f0e0d0c-0b0a-4909-8807-060504030201';
      mockFs.files.set(`${CLIPS}/${stray}.mp4`, 'someone-elses-bytes');
      breakMarker[kind]();
      const old = Date.now() - CLIP_HOLD_MAX_MS - 60_000;
      mockFs.mtimes.set(CLIPS, old);
      mockFs.mtimes.set(MARKER, old);
      await settlePhoneClips('user-a', false);
      expect(clipFiles()).toContain(`${CLIPS}/${id}.mp4`);
      expect(clipFiles()).not.toContain(`${CLIPS}/${stray}.mp4`);
      expect(JSON.parse(mockFs.files.get(MARKER)!)).toMatchObject({ userId: 'user-a', held: true, heldSignedIn: true });
      await settlePhoneClips('user-a', true);
      expect(clipFiles()).not.toContain(`${CLIPS}/${stray}.mp4`);
      expect(clipFiles()).toContain(`${CLIPS}/${id}.mp4`);
      expect(row(id)).toMatchObject({ local_uri: `${CLIPS}/${id}.mp4` });
      expect(JSON.parse(mockFs.files.get(MARKER)!)).toEqual({ userId: 'user-a', held: false });
    });

    it(`settle: a ${kind} marker, a sign-out landing before the re-mark writes nothing`, async () => {
      const id = await save();
      breakMarker[kind]();
      const torn = mockFs.files.get(MARKER);
      const old = Date.now() - CLIP_HOLD_MAX_MS - 60_000;
      mockFs.mtimes.set(CLIPS, old);
      mockFs.mtimes.set(MARKER, old);
      let calls = 0;
      await settlePhoneClips('user-a', false, () => ++calls > 1);
      expect(mockFs.files.get(MARKER)).toBe(torn);
      expect(clipFiles()).toContain(`${CLIPS}/${id}.mp4`);
    });

    it(`settle: a ${kind} marker older than 30 days, another account signed in, purges`, async () => {
      await save('user-a');
      breakMarker[kind]();
      const old = Date.now() - CLIP_HOLD_MAX_MS - 60_000;
      mockFs.mtimes.set(CLIPS, old);
      mockFs.mtimes.set(MARKER, old);
      await settlePhoneClips('user-b', true);
      expect(clipFiles()).toEqual([]);
    });
  }

  it('the hold ending (the same account back) drops the clock with it', async () => {
    await heldClip();
    mockUser.session = 'live';
    await hydrateFromCloud();
    expect(JSON.parse(mockFs.files.get(`${CLIPS}/owner.json`)!)).toEqual({ userId: 'user-a', held: false });
  });
});

describe('a folder with no readable marker keeps what it can prove is this account\'s (CUL-3268)', () => {
  const MARKER = `${CLIPS}/owner.json`;
  const STRAY = '0f0e0d0c-0b0a-4909-8807-060504030201';
  const old = () => Date.now() - CLIP_HOLD_MAX_MS - 60_000;
  const breakMarker: Record<string, () => void> = {
    // torn and unreadable wait 30 days first (#1808); a missing marker goes to the proof at once
    torn: () => { mockFs.files.set(MARKER, '{"userId": "user-a", "hel'); mockFs.mtimes.set(MARKER, old()); mockFs.mtimes.set(CLIPS, old()); },
    unreadable: () => { mockFs.unreadable.add(MARKER); mockFs.mtimes.set(MARKER, old()); mockFs.mtimes.set(CLIPS, old()); },
    missing: () => { mockFs.files.delete(MARKER); },
  };
  /** Another account's clip, finished on this phone: its sidecar names that account's holder. */
  function otherAccountsClip(): void {
    mockFs.files.set(`${CLIPS}/${STRAY}.mp4`, 'someone-elses-bytes');
    mockFs.files.set(`${CLIPS}/${STRAY}.jpg`, 'someone-elses-frame');
    mockFs.files.set(`${CLIPS}/${STRAY}.json`, JSON.stringify({
      id: STRAY, event_id: 'log-b', pet_id: 'pet-b', duration_s: 9, device_kind: 'iPhone',
      holder_id: HOLDER_B, created_at: T0,
    }));
  }

  for (const kind of Object.keys(breakMarker)) {
    it(`instance 1, ${kind}: another account's clip goes at once, files and sidecar; ours stays and the folder is re-marked held`, async () => {
      const id = await save();
      otherAccountsClip();
      breakMarker[kind]();
      await settlePhoneClips('user-a', false);
      expect(clipFiles().filter((f) => f.includes(STRAY))).toEqual([]);
      expect(clipFiles()).toContain(`${CLIPS}/${id}.mp4`);
      expect(JSON.parse(mockFs.files.get(MARKER)!)).toEqual({ userId: 'user-a', held: true, heldAt: expect.any(String), heldSignedIn: true });
    });

    it(`instance 2, ${kind}: our clip proven only by a row the pull has not brought back waits, then stays once it has`, async () => {
      const id = await save();
      const back = row(id)!;
      mockFs.files.delete(`${CLIPS}/${id}.json`); // a restore whose rename failed: no sidecar here
      mockLocal.db!.prepare('DELETE FROM event_links').run(); // the row is on the server only
      breakMarker[kind]();
      if (kind !== 'missing') {
        // CUL-3287 instance 3: a torn or unreadable marker past the bound is settled like the
        // missing one, so a clip only a row could prove is unproven there, as CUL-3275 accepted.
        // Inside the bound it waits for the pull, unproven or not.
        mockFs.mtimes.set(CLIPS, Date.now());
        mockFs.mtimes.set(MARKER, Date.now());
      }
      const before = mockFs.files.get(MARKER);
      await settlePhoneClips('user-a', false);
      expect(clipFiles()).toContain(`${CLIPS}/${id}.mp4`);
      expect(mockFs.files.get(MARKER)).toBe(before);
      if (kind !== 'missing') return;
      // The pull reads and brings the row back: it proves the clip.
      const cols = Object.keys(back);
      mockLocal.db!.prepare(`INSERT INTO event_links (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`)
        .run(...cols.map((c) => back[c] as never));
      await settlePhoneClips('user-a', true);
      expect(clipFiles()).toContain(`${CLIPS}/${id}.mp4`);
      expect(JSON.parse(mockFs.files.get(MARKER)!)).toEqual({ userId: 'user-a', held: false });
    });

    it(`instance 2, ${kind}: a clip nothing proves goes once the pull has read`, async () => {
      const id = await save();
      mockFs.files.delete(`${CLIPS}/${id}.json`);
      mockLocal.db!.prepare('DELETE FROM event_links').run();
      breakMarker[kind]();
      await settlePhoneClips('user-a', true);
      expect(clipFiles()).toEqual([]);
    });

    it(`${kind}: another account signed in, holding its own holder id, never claims our clip, pull or no pull`, async () => {
      await save('user-a');
      breakMarker[kind]();
      mockKeychain.set(CLIP_HOLDER_KEY, JSON.stringify({ userId: 'user-b', holderId: HOLDER_B }));
      await settlePhoneClips('user-b', false);
      expect(clipFiles()).toEqual([]);
      expect(mockFs.files.has(MARKER) && mockFs.files.get(MARKER)!.includes('user-b')).toBe(false);
    });

    it(`${kind}: another account signed in with no holder id purges`, async () => {
      await save('user-a');
      breakMarker[kind]();
      await settlePhoneClips('user-b', false);
      expect(clipFiles()).toEqual([]);
    });

    it(`${kind}: an unproven clip that will not delete leaves the folder unmarked, never marked ours with it inside`, async () => {
      await save();
      otherAccountsClip();
      mockFs.stuck.add(`${CLIPS}/${STRAY}.mp4`);
      breakMarker[kind]();
      const before = mockFs.files.get(MARKER);
      await settlePhoneClips('user-a', true);
      expect(clipFiles()).toContain(`${CLIPS}/${STRAY}.mp4`);
      expect(mockFs.files.get(MARKER)).toBe(before);
    });
  }

  for (const kind of Object.keys(breakMarker)) {
    it(`${kind}: another account's thumbnail, sidecar and part with no video beside them go before the re-mark`, async () => {
      const id = await save();
      otherAccountsClip();
      mockFs.files.delete(`${CLIPS}/${STRAY}.mp4`);
      mockFs.files.set(`${CLIPS}/${STRAY}.mp4.part`, 'half-copied');
      breakMarker[kind]();
      await settlePhoneClips('user-a', false);
      expect(clipFiles().filter((f) => f.includes(STRAY))).toEqual([]);
      expect(clipFiles()).toContain(`${CLIPS}/${id}.mp4`);
      expect(JSON.parse(mockFs.files.get(MARKER)!).held).toBe(true);
    });

    it(`${kind}: an unknown clip that will not delete once the pull has read leaves the folder unmarked`, async () => {
      const id = await save();
      mockFs.files.set(`${CLIPS}/${STRAY}.mp4`, 'someone-elses-bytes'); // no sidecar: unknown
      mockFs.stuck.add(`${CLIPS}/${STRAY}.mp4`);
      breakMarker[kind]();
      const before = mockFs.files.get(MARKER);
      await settlePhoneClips('user-a', true);
      expect(clipFiles()).toContain(`${CLIPS}/${STRAY}.mp4`);
      expect(clipFiles()).toContain(`${CLIPS}/${id}.mp4`);
      expect(mockFs.files.get(MARKER)).toBe(before);
    });

    it(`${kind}: a sign-out landing between two deletes stops the proof: nothing more goes, nothing is marked`, async () => {
      const id = await save();
      otherAccountsClip(); // three files to delete: .mp4, .jpg, .json
      breakMarker[kind]();
      const before = mockFs.files.get(MARKER);
      let deletes = 0;
      const stale = () => deletes > 0;
      const real = mockFs.files.delete.bind(mockFs.files);
      mockFs.files.delete = (k: string) => { if (k.includes(STRAY)) deletes += 1; return real(k); };
      try {
        await settlePhoneClips('user-a', false, stale);
      } finally {
        mockFs.files.delete = real;
      }
      expect(deletes).toBe(1);
      expect(clipFiles()).toContain(`${CLIPS}/${id}.mp4`);
      expect(mockFs.files.get(MARKER)).toBe(before);
    });
  }

  // The proof's half only: the settle is stopped once the folder is re-marked. The re-point
  // step after it keeps this thumbnail too (CUL-3276, its own describe below).
  it('the proof keeps our thumbnail left under the old id by a restore whose move failed: the live row names it', async () => {
    const id = await save();
    const held = await removePhoneClip(id);
    mockFs.failMove = /\.jpg$/; // the video moves to the new id, the thumbnail does not
    const newId = await restoreRemovedPhoneClip(id, held!);
    mockFs.failMove = null;
    expect(row(newId)).toMatchObject({ thumb_local_uri: `${CLIPS}/${id}.jpg` });
    breakMarker.missing();
    await settlePhoneClips('user-a', true, () => mockFs.files.has(MARKER));
    expect(JSON.parse(mockFs.files.get(MARKER)!).held).toBe(true);
    expect(clipFiles()).toContain(`${CLIPS}/${newId}.mp4`);
    expect(clipFiles()).toContain(`${CLIPS}/${id}.jpg`);
  });

  it('a re-mark the disk takes and loses re-proves once, then stops: no loop', async () => {
    const id = await save();
    breakMarker.missing();
    const realSet = mockFs.files.set.bind(mockFs.files);
    let remarks = 0;
    mockFs.files.set = (k: string, v: string) => {
      if (k !== MARKER) return realSet(k, v);
      remarks += 1; // swallowed: the marker still reads missing
      if (remarks > 5) throw new Error('disk full'); // a loop ends here, failing the count below
      return mockFs.files;
    };
    try {
      await settlePhoneClips('user-a', true);
    } finally {
      mockFs.files.set = realSet;
    }
    expect(remarks).toBe(2);
    expect(clipFiles()).toContain(`${CLIPS}/${id}.mp4`);
    expect(mockFs.files.has(MARKER)).toBe(false);
  });

  it('another account\'s clip goes at once even while an unknown clip waits for the pull', async () => {
    const id = await save();
    otherAccountsClip();
    const unknown = '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d';
    mockFs.files.set(`${CLIPS}/${unknown}.mp4`, 'no-sidecar-bytes');
    breakMarker.missing();
    await settlePhoneClips('user-a', false);
    expect(clipFiles().filter((f) => f.includes(STRAY))).toEqual([]);
    expect(clipFiles()).toContain(`${CLIPS}/${unknown}.mp4`);
    expect(clipFiles()).toContain(`${CLIPS}/${id}.mp4`);
    expect(mockFs.files.has(MARKER)).toBe(false);
  });

  it('a keychain that cannot be read proves nothing either way: nothing goes, nothing is marked', async () => {
    const id = await save();
    otherAccountsClip();
    breakMarker.missing();
    mockKeychainFails.read = true;
    await settlePhoneClips('user-a', true);
    expect(clipFiles()).toContain(`${CLIPS}/${id}.mp4`);
    expect(clipFiles()).toContain(`${CLIPS}/${STRAY}.mp4`);
    expect(mockFs.files.has(MARKER)).toBe(false);
  });

  it('a removed clip inside its Undo window, with no row naming it, is this launch\'s own: kept', async () => {
    const keepId = await save();
    const id = await save();
    await removePhoneClip(id); // inside its Undo window
    mockFs.files.delete(`${CLIPS}/${id}.json`);
    mockLocal.db!.prepare('DELETE FROM event_links WHERE id = ?').run(id);
    breakMarker.missing();
    await settlePhoneClips('user-a', true, () => mockFs.files.has(MARKER));
    expect(clipFiles()).toContain(`${CLIPS}/${id}.mp4`);
    expect(clipFiles()).toContain(`${CLIPS}/${keepId}.mp4`);
    expect(JSON.parse(mockFs.files.get(MARKER)!).held).toBe(true);
  });

  it('instance 3: a missing marker beside our clips is proven at once, not purged: the clips stay and the folder is ours again', async () => {
    const id = await save();
    breakMarker.missing();
    await settlePhoneClips('user-a', true);
    expect(clipFiles()).toContain(`${CLIPS}/${id}.mp4`);
    expect(row(id)).toMatchObject({ local_uri: `${CLIPS}/${id}.mp4` });
    expect(JSON.parse(mockFs.files.get(MARKER)!)).toEqual({ userId: 'user-a', held: false });
  });
});

describe('a restored clip keeps its preview frame when the thumbnail move failed (CUL-3276)', () => {
  // The video moves to the new id, the thumbnail does not: the restored row names `{oldId}.jpg`.
  const restoreWithStuckThumb = async () => {
    const id = await save();
    const held = await removePhoneClip(id);
    mockFs.failMove = /\.jpg$/;
    const newId = await restoreRemovedPhoneClip(id, held!);
    mockFs.failMove = null;
    // The rename is all or nothing for the row: it still names both old files, and the video is
    // already under the new id.
    expect(row(newId)).toMatchObject({ local_uri: `${CLIPS}/${id}.mp4`, thumb_local_uri: `${CLIPS}/${id}.jpg` });
    expect(clipFiles()).toContain(`${CLIPS}/${newId}.mp4`);
    return { id, newId };
  };

  it('a readable marker and the pull read: the old-id frame survives, and the row still names it', async () => {
    const { id, newId } = await restoreWithStuckThumb();
    expect(JSON.parse(mockFs.files.get(`${CLIPS}/owner.json`)!)).toEqual({ userId: 'user-a', held: false });
    await settlePhoneClips('user-a', true);
    await settlePhoneClips('user-a', true); // and the next settle after it
    expect(row(newId)).toMatchObject({ local_uri: `${CLIPS}/${newId}.mp4`, thumb_local_uri: `${CLIPS}/${id}.jpg` });
    // CUL-3282: the new-id sidecar survives too, so a later marker loss can still prove the clip.
    expect(clipFiles()).toEqual([`${CLIPS}/${id}.jpg`, `${CLIPS}/${newId}.json`, `${CLIPS}/${newId}.mp4`, `${CLIPS}/owner.json`].sort());
  });

  it('a healthy restore behaves exactly as before: the row names the new-id files, and nothing else is kept', async () => {
    const id = await save();
    const held = await removePhoneClip(id);
    const back = await restoreRemovedPhoneClip(id, held!);
    await settlePhoneClips('user-a', true);
    expect(row(back)).toMatchObject({ local_uri: `${CLIPS}/${back}.mp4`, thumb_local_uri: `${CLIPS}/${back}.jpg` });
    expect(clipFiles()).toEqual([`${CLIPS}/${back}.jpg`, `${CLIPS}/${back}.json`, `${CLIPS}/${back}.mp4`, `${CLIPS}/owner.json`]);
  });

  it('a restored clip removed again: the old-id frame goes with it', async () => {
    const { id, newId } = await restoreWithStuckThumb();
    await removePhoneClip(newId);
    __resetPhoneClipMemoryForTests(); // the Undo window lapsed with the app killed
    await settlePhoneClips('user-a', true);
    expect(row(newId)?.deleted_at).not.toBeNull();
    expect(clipFiles().filter((f) => f.includes(id) || f.includes(newId))).toEqual([]);
  });

  it('the new-id frame wins when both are here: the row names it, and the old-id frame is swept', async () => {
    const { id, newId } = await restoreWithStuckThumb();
    mockFs.files.set(`${CLIPS}/${newId}.jpg`, 'jpeg');
    await settlePhoneClips('user-a', true);
    expect(row(newId)).toMatchObject({ thumb_local_uri: `${CLIPS}/${newId}.jpg` });
    expect(clipFiles()).not.toContain(`${CLIPS}/${id}.jpg`);
  });

  it('a stored name whose file is gone is not kept: the row names no thumbnail, as before', async () => {
    const { id, newId } = await restoreWithStuckThumb();
    mockFs.files.delete(`${CLIPS}/${id}.jpg`);
    await settlePhoneClips('user-a', true);
    expect(row(newId)).toMatchObject({ local_uri: `${CLIPS}/${newId}.mp4`, thumb_local_uri: null });
  });

  it('a stored name of another kind (the sidecar) is not kept as the thumbnail', async () => {
    const { id, newId } = await restoreWithStuckThumb();
    mockFs.files.set(`${CLIPS}/${id}.json`, '{}');
    mockLocal.db!.prepare('UPDATE event_links SET thumb_local_uri = ? WHERE id = ?').run(`${CLIPS}/${id}.json`, newId);
    await settlePhoneClips('user-a', true);
    expect(row(newId)?.thumb_local_uri).toBeNull();
  });

  it('a kept name follows the app container as it is now (iOS moved it)', async () => {
    const { id, newId } = await restoreWithStuckThumb();
    mockLocal.db!.prepare('UPDATE event_links SET thumb_local_uri = ? WHERE id = ?')
      .run(`file:///old-container/document/clips/${id}.jpg`, newId);
    await settlePhoneClips('user-a', true);
    expect(row(newId)).toMatchObject({ thumb_local_uri: `${CLIPS}/${id}.jpg` });
    expect(clipFiles()).toContain(`${CLIPS}/${id}.jpg`);
  });

  it('a row whose log was removed keeps no old name either', async () => {
    const { newId } = await restoreWithStuckThumb();
    mockLocal.db!.prepare('UPDATE events SET deleted_at = ? WHERE id = ?').run('2026-12-16T09:00:00.000Z', LOG);
    await settlePhoneClips('user-a', true);
    expect(row(newId)?.thumb_local_uri).toBeNull();
  });

  it('a stored name that is not a whole thumbnail of this folder is not kept', async () => {
    const { id, newId } = await restoreWithStuckThumb();
    mockFs.files.set(`${CLIPS}/${id}.jpg.part`, 'partial');
    mockLocal.db!.prepare('UPDATE event_links SET thumb_local_uri = ? WHERE id = ?').run(`${CLIPS}/${id}.jpg.part`, newId);
    await settlePhoneClips('user-a', true);
    expect(row(newId)?.thumb_local_uri).toBeNull();
  });
});

describe('a save never deletes, and an unplaceable clip waits at most 30 days (CUL-3273, CUL-3275)', () => {
  const MARKER = `${CLIPS}/owner.json`;
  const STRAY = '0f0e0d0c-0b0a-4909-8807-060504030201';
  const UNKNOWN = '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d';
  const marker = () => JSON.parse(mockFs.files.get(MARKER)!) as Row;
  /** Another account's clip: its sidecar names that account's holder. */
  function otherAccountsClip(): void {
    mockFs.files.set(`${CLIPS}/${STRAY}.mp4`, 'someone-elses-bytes');
    mockFs.files.set(`${CLIPS}/${STRAY}.json`, JSON.stringify({
      id: STRAY, event_id: 'log-b', pet_id: 'pet-b', duration_s: 9, device_kind: 'iPhone',
      holder_id: HOLDER_B, created_at: T0,
    }));
  }
  /** A clip nothing here names: no sidecar, no row. */
  const unknownClip = () => mockFs.files.set(`${CLIPS}/${UNKNOWN}.mp4`, 'whose-bytes');
  /** Our clip proven only by a row the pull has not brought back (a restore whose rename failed). */
  function provenOnlyByServerRow(id: string): () => void {
    const back = row(id)!;
    mockFs.files.delete(`${CLIPS}/${id}.json`);
    mockLocal.db!.prepare('DELETE FROM event_links WHERE id = ?').run(id);
    return () => {
      const cols = Object.keys(back);
      mockLocal.db!.prepare(`INSERT INTO event_links (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`)
        .run(...cols.map((c) => back[c] as never));
    };
  }
  const dated = (ms: number) => { mockFs.mtimes.set(CLIPS, ms); };
  const under = () => Date.now() - CLIP_HOLD_MAX_MS + 60_000;
  const over = () => Date.now() - CLIP_HOLD_MAX_MS - 60_000;
  /**
   * Runs a case on a clock an hour past T0 (CUL-3304). Its saves stamp `heldAt: T0`, and a
   * held wait is bounded by 30 days on the real clock (CUL-3287), so without the pin these
   * cases go red by themselves once the calendar passes T0 + 30 days.
   */
  async function nearT0(body: () => Promise<void>): Promise<void> {
    jest.useFakeTimers({ now: Date.parse(T0) + 3_600_000, doNotFake: ['nextTick', 'setImmediate', 'setTimeout',
      'setInterval', 'clearTimeout', 'clearInterval', 'clearImmediate', 'queueMicrotask', 'hrtime', 'performance'] });
    try {
      await body();
    } finally {
      jest.useRealTimers();
    }
  }

  describe('CUL-3273: a save beside a marker it cannot read deletes nothing and marks the folder held', () => {
    it('missing: a proven clip, another account\'s and an unknown one all survive the save; the marker is ours, held', async () => {
      const id = await save();
      otherAccountsClip();
      unknownClip();
      mockFs.files.delete(MARKER);
      const second = await save();
      for (const f of [`${id}.mp4`, `${id}.json`, `${STRAY}.mp4`, `${UNKNOWN}.mp4`, `${second}.mp4`]) {
        expect(clipFiles()).toContain(`${CLIPS}/${f}`);
      }
      expect(marker()).toEqual({ userId: 'user-a', held: true, heldAt: T0, heldSignedIn: true });
    });

    it('missing: the proven clip is kept through the next settle, and the pull that reads keeps it while the unproven go', () => nearT0(async () => {
      const id = await save();
      otherAccountsClip();
      unknownClip();
      mockFs.files.delete(MARKER);
      const second = await save();
      await settlePhoneClips('user-a', false);
      expect(clipFiles()).toContain(`${CLIPS}/${id}.mp4`);
      expect(clipFiles()).toContain(`${CLIPS}/${UNKNOWN}.mp4`); // held: nothing unproven goes before a pull
      expect(marker().held).toBe(true);
      await settlePhoneClips('user-a', true);
      expect(clipFiles()).toContain(`${CLIPS}/${id}.mp4`);
      expect(clipFiles()).toContain(`${CLIPS}/${second}.mp4`);
      expect(clipFiles().filter((f) => f.includes(STRAY) || f.includes(UNKNOWN))).toEqual([]);
      expect(row(id)).toMatchObject({ local_uri: `${CLIPS}/${id}.mp4`, deleted_at: null });
      expect(marker()).toEqual({ userId: 'user-a', held: false });
    }));

    it('unreadable: the save writes the marker held, and the sweep waits for the pull to prove a row-only clip', () => nearT0(async () => {
      const id = await save();
      const pullBringsRow = provenOnlyByServerRow(id);
      mockFs.unreadable.add(MARKER);
      const second = await save();
      expect(marker()).toEqual({ userId: 'user-a', held: true, heldAt: T0, heldSignedIn: true });
      await settlePhoneClips('user-a', false);
      expect(clipFiles()).toContain(`${CLIPS}/${id}.mp4`);
      expect(marker().held).toBe(true);
      pullBringsRow();
      await settlePhoneClips('user-a', true);
      expect(clipFiles()).toContain(`${CLIPS}/${id}.mp4`);
      expect(clipFiles()).toContain(`${CLIPS}/${second}.mp4`);
      expect(marker()).toEqual({ userId: 'user-a', held: false });
    }));

    it('a folder that cannot be listed beside a missing marker is marked held too', async () => {
      await save();
      mockFs.files.delete(MARKER);
      const realList = mockFs.failList;
      // Listing fails at the save's check only; the copy itself does not list.
      mockFs.failList = true;
      try {
        await save();
      } finally {
        mockFs.failList = realList;
      }
      expect(marker()).toMatchObject({ userId: 'user-a', held: true });
    });

    it('a readable marker is today\'s: ours settled stays settled, nothing is deleted', async () => {
      const id = await save();
      unknownClip();
      const second = await save();
      expect(marker()).toEqual({ userId: 'user-a', held: false });
      expect(clipFiles()).toContain(`${CLIPS}/${id}.mp4`);
      expect(clipFiles()).toContain(`${CLIPS}/${UNKNOWN}.mp4`);
      expect(clipFiles()).toContain(`${CLIPS}/${second}.mp4`);
    });

    it('a readable marker is today\'s: ours held is left exactly as it was', async () => {
      await save();
      mockFs.files.set(MARKER, JSON.stringify({ userId: 'user-a', held: true, heldAt: '2026-12-01T00:00:00.000Z' }));
      await save();
      expect(marker()).toEqual({ userId: 'user-a', held: true, heldAt: '2026-12-01T00:00:00.000Z' });
    });

    it('an unreadable marker over an empty folder is today\'s: marked ours, settled', async () => {
      mockFs.dirs.add(CLIPS);
      mockFs.files.set(MARKER, 'x');
      mockFs.unreadable.add(MARKER);
      await save();
      expect(marker()).toEqual({ userId: 'user-a', held: false });
    });

    it('a missing marker over an empty folder is today\'s: marked ours, settled', async () => {
      mockFs.dirs.add(CLIPS);
      await save();
      expect(marker()).toEqual({ userId: 'user-a', held: false });
    });

    it('another account saving beside our markerless folder never claims our clip: held, counted, then swept at its pull', async () => {
      const ours = await save('user-a');
      mockLocal.db!.prepare('DELETE FROM event_links').run(); // a sign-out wipe took our rows
      mockFs.files.delete(MARKER);
      const theirs = await save('user-b');
      expect(marker()).toMatchObject({ userId: 'user-b', held: true });
      expect(clipFiles()).toContain(`${CLIPS}/${ours}.mp4`); // the save deleted nothing
      // Errs loud until the pull: the sign-out warning counts every file it cannot rule out.
      expect(await countPhoneClipsKept()).toBe(2);
      await settlePhoneClips('user-b', false);
      expect(row(ours)).toBeUndefined();
      await settlePhoneClips('user-b', true);
      expect(clipFiles().filter((f) => f.includes(ours))).toEqual([]);
      expect(row(ours)).toBeUndefined();
      expect(clipFiles()).toContain(`${CLIPS}/${theirs}.mp4`);
    });
  });

  describe('CUL-3275: on the missing-marker path an unknown clip waits at most 30 days', () => {
    it('under 30 days by the folder\'s date, an unknown clip waits for the pull: nothing goes, nothing is marked', async () => {
      const id = await save();
      unknownClip();
      mockFs.files.delete(MARKER);
      dated(under());
      await settlePhoneClips('user-a', false);
      expect(clipFiles()).toContain(`${CLIPS}/${UNKNOWN}.mp4`);
      expect(clipFiles()).toContain(`${CLIPS}/${id}.mp4`);
      expect(mockFs.files.has(MARKER)).toBe(false);
    });

    it('past 30 days, the unknown clip is unproven: it goes, our proven clip stays, and the folder is ours, held', async () => {
      const id = await save();
      unknownClip();
      mockFs.files.delete(MARKER);
      dated(over());
      await settlePhoneClips('user-a', false);
      expect(clipFiles().filter((f) => f.includes(UNKNOWN))).toEqual([]);
      expect(clipFiles()).toContain(`${CLIPS}/${id}.mp4`);
      expect(marker()).toMatchObject({ userId: 'user-a', held: true });
    });

    it('past 30 days with nothing proven, the folder is purged', async () => {
      await save();
      mockFs.files.delete(MARKER);
      for (const f of clipFiles()) mockFs.files.delete(f);
      unknownClip();
      dated(over());
      await settlePhoneClips('user-a', false);
      expect(clipFiles()).toEqual([]);
    });

    it('a folder with no readable date has no age: the unknown clip keeps waiting', async () => {
      await save();
      unknownClip();
      mockFs.files.delete(MARKER);
      dated(over());
      mockFs.failDates = true;
      await settlePhoneClips('user-a', false);
      expect(clipFiles()).toContain(`${CLIPS}/${UNKNOWN}.mp4`);
      expect(mockFs.files.has(MARKER)).toBe(false);
    });

    it('past 30 days, a keychain that cannot be read still waits: nothing goes', async () => {
      const id = await save();
      unknownClip();
      mockFs.files.delete(MARKER);
      dated(over());
      mockKeychainFails.read = true;
      await settlePhoneClips('user-a', false);
      expect(clipFiles()).toContain(`${CLIPS}/${UNKNOWN}.mp4`);
      expect(clipFiles()).toContain(`${CLIPS}/${id}.mp4`);
      expect(mockFs.files.has(MARKER)).toBe(false);
    });

    it('the bound is the shipped constant: exactly 30 days from the first-seen time waits, a millisecond past purges', async () => {
      const now = Date.parse('2026-12-19T12:00:00.000Z');
      await save();
      for (const f of clipFiles()) mockFs.files.delete(f);
      unknownClip();
      jest.useFakeTimers({ now, doNotFake: ['nextTick', 'setImmediate', 'setTimeout', 'setInterval', 'clearTimeout',
        'clearInterval', 'clearImmediate', 'queueMicrotask', 'hrtime', 'performance'] });
      try {
        dated(now - CLIP_HOLD_MAX_MS);
        await settlePhoneClips('user-a', false); // first seen: seeded from the folder's date
        expect(clipFiles()).toContain(`${CLIPS}/${UNKNOWN}.mp4`);
        jest.setSystemTime(now + 1);
        await settlePhoneClips('user-a', false);
        expect(clipFiles()).toEqual([]);
      } finally {
        jest.useRealTimers();
      }
    });

    it('CUL-3287 instance 3: a torn marker past 30 days is settled like the missing one: the unknown clip goes', async () => {
      const id = await save();
      unknownClip();
      mockFs.files.set(MARKER, '{"userId": "user-a", "hel');
      dated(over());
      mockFs.mtimes.set(MARKER, over());
      await settlePhoneClips('user-a', false);
      expect(clipFiles().filter((f) => f.includes(UNKNOWN))).toEqual([]);
      expect(clipFiles()).toContain(`${CLIPS}/${id}.mp4`);
      expect(marker()).toMatchObject({ userId: 'user-a', held: true, heldSignedIn: true });
    });
  });
});

describe('a save in flight is never caught by a settle\'s purge, and a sign-out\'s hold counts from the sign-out (CUL-3285, CUL-3290)', () => {
  const MARKER = `${CLIPS}/owner.json`;
  const UNKNOWN = '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d';
  const marker = () => JSON.parse(mockFs.files.get(MARKER)!) as Row;
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const keychainRead = (require('expo-secure-store') as { getItemAsync: jest.Mock }).getItemAsync;
  const realRead = async (k: string) => mockKeychain.get(k) ?? null;

  /**
   * The reviewer's RT attack, at a chosen moment: a settle as user-b over a folder with no
   * marker starts, and stops at its keychain read (user-b has no holder id, so its proof will
   * say purge). `during` runs while it is stopped; the settle then finishes.
   */
  async function settleStoppedAtItsKeychainRead(during: (release: () => void, settled: Promise<void>) => Promise<unknown>): Promise<void> {
    mockFs.files.set(`${CLIPS}/${UNKNOWN}.mp4`, 'whose-bytes');
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    keychainRead.mockImplementationOnce(async (k: string) => { await gate; return realRead(k); });
    const settled = settlePhoneClips('user-b', true);
    await during(release, settled);
    release();
    await settled;
  }

  describe('CUL-3285: the settle\'s fall-through purge', () => {
    it('the RT attack: a save landing between the proof and the purge keeps its clip, its thumbnail and its row', async () => {
      let id!: string;
      await settleStoppedAtItsKeychainRead(async (release, settled) => {
        // The save's own keychain read lets the settle go on and waits for it to finish: the
        // purge lands after the thumbnail move and before the row is written.
        keychainRead.mockImplementationOnce(async (k: string) => { release(); await settled; return realRead(k); });
        id = await save('user-b');
      });
      expect(clipFiles()).toEqual(expect.arrayContaining([`${CLIPS}/${id}.mp4`, `${CLIPS}/${id}.jpg`]));
      expect(row(id)).toMatchObject({ local_uri: `${CLIPS}/${id}.mp4`, thumb_local_uri: `${CLIPS}/${id}.jpg` });
    });

    it('a marker that now names this account is not purged on: a save that finished during the proof keeps everything', async () => {
      let id!: string;
      await settleStoppedAtItsKeychainRead(async () => { id = await save('user-b'); });
      expect(clipFiles()).toEqual(expect.arrayContaining([`${CLIPS}/${id}.mp4`, `${CLIPS}/${id}.jpg`, MARKER]));
      expect(marker()).toMatchObject({ userId: 'user-b', held: true });
      expect(row(id)).toMatchObject({ local_uri: `${CLIPS}/${id}.mp4` });
    });

    it('a save in flight is exempt even when the marker cannot be read again: only what it is not copying goes', async () => {
      let id!: string;
      await settleStoppedAtItsKeychainRead(async (release, settled) => {
        keychainRead.mockImplementationOnce(async (k: string) => {
          mockFs.unreadable.add(MARKER); // a storage fault between the save's marker and the purge
          release();
          await settled;
          return realRead(k);
        });
        id = await save('user-b');
      });
      expect(clipFiles()).toEqual(expect.arrayContaining([`${CLIPS}/${id}.mp4`, `${CLIPS}/${id}.jpg`]));
      expect(clipFiles()).not.toContain(`${CLIPS}/${UNKNOWN}.mp4`);
      expect(row(id)).toMatchObject({ local_uri: `${CLIPS}/${id}.mp4` });
    });

    it('the leaving account\'s paused save is not exempt: another account\'s settle purges its files, and nothing of it lands under the new marker', async () => {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const { notifySignedOut } = require('./signOutEpoch') as { notifySignedOut: () => void };
      let release!: () => void;
      const gate = new Promise<void>((r) => { release = r; });
      let reached!: () => void;
      const atKeychain = new Promise<void>((r) => { reached = r; });
      // user-a's save stops at its holder-id read, after the thumbnail: its id is being copied.
      keychainRead.mockImplementationOnce(async (k: string) => { reached(); await gate; return realRead(k); });
      const saveA = save('user-a').then(() => 'saved', (e: unknown) => (e as PhoneClipError).reason);
      await atKeychain;
      const aFiles = clipFiles().filter((f) => !f.endsWith('owner.json'));
      expect(aFiles.length).toBeGreaterThan(0);
      notifySignedOut();
      await clearLocalData();
      await applyClipWipe({ kind: 'hold', userId: 'user-a' });
      await settlePhoneClips('user-b', false);
      expect(clipFiles()).toEqual([]);
      insertEvent(LOG);
      await save('user-b');
      for (const f of aFiles) expect(clipFiles()).not.toContain(f);
      expect(await countPhoneClipsKept()).toBe(1);
      release();
      expect(await saveA).toBe('signed_out');
      for (const f of aFiles) expect(clipFiles()).not.toContain(f);
    });

    it('a save is tagged with the epoch it began in: a sign-out before its copy starts still leaves it unexempt', async () => {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const { notifySignedOut } = require('./signOutEpoch') as { notifySignedOut: () => void };
      let release!: () => void;
      const gate = new Promise<void>((r) => { release = r; });
      let reached!: () => void;
      const atCopy = new Promise<void>((r) => { reached = r; });
      // The save stops at its copy, the video's bytes in the folder and its id being copied.
      mockFs.afterCopy = () => { reached(); return gate; };
      const saveA = save('user-a').then(() => 'saved', (e: unknown) => (e as PhoneClipError).reason);
      notifySignedOut(); // lands while the save reads its log, before the copy is tagged
      await atCopy;
      expect(clipFiles().some((f) => f.endsWith('.mp4.part'))).toBe(true);
      await clearLocalData();
      await applyClipWipe({ kind: 'hold', userId: 'user-a' });
      await settlePhoneClips('user-b', false);
      expect(clipFiles()).toEqual([]);
      release();
      expect(await saveA).toBe('signed_out');
    });

    it('no save in flight is today\'s: the folder, its marker and the holder slot of another account all go', async () => {
      await save('user-a');
      await settlePhoneClips('user-b', true);
      expect(clipFiles()).toEqual([]);
      expect(mockKeychain.has(CLIP_HOLDER_KEY)).toBe(false);
    });

    it('no save in flight over a missing marker the proof cannot keep is today\'s: everything goes', async () => {
      mockFs.files.set(`${CLIPS}/${UNKNOWN}.mp4`, 'whose-bytes');
      await settlePhoneClips('user-b', true);
      expect(clipFiles()).toEqual([]);
    });
  });

  describe('CUL-3290: a hold marked while signed in restarts at the sign-out', () => {
    const SIGNED_OUT = new Date('2026-12-20T08:00:00.000Z');
    /** A save beside a missing marker over files: the folder is marked held at T0, signed in. */
    async function signedInHold(): Promise<string> {
      const id = await save();
      mockFs.files.delete(MARKER);
      await save();
      expect(marker()).toEqual({ userId: 'user-a', held: true, heldAt: T0, heldSignedIn: true });
      return id;
    }

    it('an involuntary sign-out restarts the clock: the hold is now the sign-out\'s', async () => {
      await signedInHold();
      await clearLocalData();
      await applyClipWipe({ kind: 'hold', userId: 'user-a', now: SIGNED_OUT });
      expect(marker()).toEqual({ userId: 'user-a', held: true, heldAt: SIGNED_OUT.toISOString() });
    });

    it('the 30 days count from the sign-out: kept 30 days after the save\'s hold, purged just past 30 after the sign-out', async () => {
      const id = await signedInHold();
      await clearLocalData();
      await applyClipWipe({ kind: 'hold', userId: 'user-a', now: SIGNED_OUT });
      mockUser.session = 'absent';
      expect(await purgeStaleClipHold(new Date(new Date(T0).getTime() + CLIP_HOLD_MAX_MS + 1))).toBe('kept');
      expect(await purgeStaleClipHold(new Date(SIGNED_OUT.getTime() + CLIP_HOLD_MAX_MS))).toBe('kept');
      expect(clipFiles()).toContain(`${CLIPS}/${id}.mp4`);
      expect(await purgeStaleClipHold(new Date(SIGNED_OUT.getTime() + CLIP_HOLD_MAX_MS + 1))).toBe('purged');
      expect(clipFiles()).toEqual([]);
    });

    it('the proof\'s re-mark is a signed-in hold too, and a sign-out restarts it', async () => {
      await save();
      mockFs.files.delete(MARKER);
      await settlePhoneClips('user-a', false);
      expect(marker()).toMatchObject({ userId: 'user-a', held: true, heldSignedIn: true });
      await clearLocalData();
      await applyClipWipe({ kind: 'hold', userId: 'user-a', now: SIGNED_OUT });
      expect(marker()).toEqual({ userId: 'user-a', held: true, heldAt: SIGNED_OUT.toISOString() });
    });

    it('a launch with no session over a signed-in hold no wipe reached starts the 30 days then, never from the save', async () => {
      const id = await signedInHold();
      mockUser.session = 'absent';
      const firstLaunch = new Date(new Date(T0).getTime() + CLIP_HOLD_MAX_MS + 1);
      expect(await purgeStaleClipHold(firstLaunch)).toBe('kept');
      expect(marker()).toEqual({ userId: 'user-a', held: true, heldAt: firstLaunch.toISOString() });
      expect(await purgeStaleClipHold(new Date(firstLaunch.getTime() + CLIP_HOLD_MAX_MS))).toBe('kept');
      expect(clipFiles()).toContain(`${CLIPS}/${id}.mp4`);
      expect(await purgeStaleClipHold(new Date(firstLaunch.getTime() + CLIP_HOLD_MAX_MS + 1))).toBe('purged');
    });

    it('a second wipe without the user id still keeps the sign-out\'s start', async () => {
      await signedInHold();
      await clearLocalData();
      await applyClipWipe({ kind: 'hold', userId: 'user-a', now: SIGNED_OUT });
      await applyClipWipe({ kind: 'hold', userId: null, now: new Date('2026-12-21T08:00:00.000Z') });
      expect(marker()).toEqual({ userId: 'user-a', held: true, heldAt: SIGNED_OUT.toISOString() });
    });

    it('a marker naming the signed-in flag as anything but true is unreadable, as any malformed marker is: the settle waits', async () => {
      const id = await save();
      const torn = JSON.stringify({ userId: 'user-a', held: true, heldAt: T0, heldSignedIn: 'yes' });
      mockFs.files.set(MARKER, torn);
      // Read as a hold, a pull that read would end it; read as unreadable, a young folder waits.
      await settlePhoneClips('user-a', true);
      expect(mockFs.files.get(MARKER)).toBe(torn);
      expect(clipFiles()).toContain(`${CLIPS}/${id}.mp4`);
    });
  });
});

describe('one start time bounds every wait on a clip the phone cannot place (CUL-3287, CUL-3282, CUL-3293)', () => {
  const MARKER = `${CLIPS}/owner.json`;
  const FIRST_SEEN = `${CLIPS}/first-seen.json`;
  const STRAY = '0f0e0d0c-0b0a-4909-8807-060504030201';
  const UNKNOWN = '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d';
  const DAY = 24 * 60 * 60 * 1000;
  const START = Date.parse('2026-12-21T12:00:00.000Z');
  const marker = () => JSON.parse(mockFs.files.get(MARKER)!) as Row;
  const unknownClip = () => mockFs.files.set(`${CLIPS}/${UNKNOWN}.mp4`, 'whose-bytes');
  function otherAccountsClip(): void {
    mockFs.files.set(`${CLIPS}/${STRAY}.mp4`, 'someone-elses-bytes');
    mockFs.files.set(`${CLIPS}/${STRAY}.json`, JSON.stringify({
      id: STRAY, event_id: 'log-b', pet_id: 'pet-b', duration_s: 9, device_kind: 'iPhone',
      holder_id: HOLDER_B, created_at: T0,
    }));
  }
  const at = (ms: number) => jest.setSystemTime(ms);
  const saveAt = (ms: number, userId = 'user-a') =>
    savePhoneClip({ eventId: LOG, userId, clip: pick(), now: new Date(ms) });

  beforeEach(() => {
    jest.useFakeTimers({ now: START, doNotFake: ['nextTick', 'setImmediate', 'setTimeout', 'setInterval', 'clearTimeout',
      'clearInterval', 'clearImmediate', 'queueMicrotask', 'hrtime', 'performance'] });
  });
  afterEach(() => jest.useRealTimers());

  describe('instance 2: a delete or move in a markerless folder does not move its bound', () => {
    it('an Undo discard 29 days in leaves the unknown clip due at 30 days from first sight', async () => {
      const id = await saveAt(START);
      unknownClip();
      mockFs.files.delete(MARKER);
      await settlePhoneClips('user-a', false); // first seen now: the unknown clip waits
      expect(mockFs.files.has(FIRST_SEEN)).toBe(true);
      // A later delete in the folder (an Undo lapsing) dates the folder 29 days in.
      at(START + 29 * DAY);
      mockFs.files.set(`${CLIPS}/${STRAY}.jpg`, 'frame');
      discardRemovedPhoneClip(STRAY);
      await settlePhoneClips('user-a', false);
      expect(clipFiles()).toContain(`${CLIPS}/${UNKNOWN}.mp4`);
      at(START + 30 * DAY + 1);
      await settlePhoneClips('user-a', false);
      expect(clipFiles().filter((f) => f.includes(UNKNOWN))).toEqual([]);
      expect(clipFiles()).toContain(`${CLIPS}/${id}.mp4`);
    });

    it('a launch with no session counts from first sight too, not from the folder\'s last change', async () => {
      await saveAt(START);
      unknownClip();
      mockFs.files.delete(MARKER);
      await settlePhoneClips('user-a', false);
      at(START + 20 * DAY);
      mockFs.mtimes.set(CLIPS, START + 20 * DAY); // a move in the folder
      mockUser.session = 'absent';
      expect(await purgeStaleClipHold(new Date(START + 30 * DAY))).toBe('kept');
      expect(await purgeStaleClipHold(new Date(START + 30 * DAY + 1))).toBe('purged');
      expect(clipFiles()).toEqual([]);
    });
  });

  describe('instance 1: a save beside a lost marker never restarts the bound, and the bound holds signed in', () => {
    it('the proof\'s re-mark dates the hold from first sight, not from the settle', async () => {
      await saveAt(START);
      mockFs.files.delete(MARKER);
      mockFs.mtimes.set(CLIPS, START - 10 * DAY); // the folder last changed 10 days ago
      await settlePhoneClips('user-a', false);
      expect(marker()).toEqual({
        userId: 'user-a', held: true, heldAt: new Date(START - 10 * DAY).toISOString(), heldSignedIn: true,
      });
    });


    it('a save 20 days into a markerless wait marks the hold from first sight, not from the save', async () => {
      await saveAt(START);
      unknownClip();
      mockFs.files.delete(MARKER);
      await settlePhoneClips('user-a', false);
      await saveAt(START + 20 * DAY);
      expect(marker()).toEqual({ userId: 'user-a', held: true, heldAt: new Date(START).toISOString(), heldSignedIn: true });
      // A later save in the held folder writes nothing to the marker either.
      await saveAt(START + 25 * DAY);
      expect(marker().heldAt).toBe(new Date(START).toISOString());
    });

    it('signed in with every pull failing, the held wait ends 30 days from first sight: unknown and disproven clips go, ours stay', async () => {
      const ours = await saveAt(START);
      unknownClip();
      otherAccountsClip();
      mockFs.files.delete(MARKER);
      const second = await saveAt(START); // the save marks the folder held, first seen now
      at(START + 30 * DAY);
      await settlePhoneClips('user-a', false);
      expect(clipFiles()).toContain(`${CLIPS}/${UNKNOWN}.mp4`);
      expect(clipFiles()).toContain(`${CLIPS}/${STRAY}.mp4`);
      at(START + 30 * DAY + 1);
      await settlePhoneClips('user-a', false);
      expect(clipFiles().filter((f) => f.includes(UNKNOWN) || f.includes(STRAY))).toEqual([]);
      for (const id of [ours, second]) {
        expect(clipFiles()).toContain(`${CLIPS}/${id}.mp4`);
        expect(row(id)).toMatchObject({ local_uri: `${CLIPS}/${id}.mp4`, deleted_at: null });
      }
      expect(marker().held).toBe(true); // the hold still ends only at a pull that reads
    });

    it('the pull that reads ends the hold and its first-seen time', async () => {
      await saveAt(START);
      mockFs.files.delete(MARKER);
      await saveAt(START);
      expect(mockFs.files.has(FIRST_SEEN)).toBe(true);
      await settlePhoneClips('user-a', true);
      expect(marker()).toEqual({ userId: 'user-a', held: false });
      expect(mockFs.files.has(FIRST_SEEN)).toBe(false);
    });

    it('a fault folder keeps its first-seen time through a sign-out: signed back in, the bound does not restart (team call)', async () => {
      const ours = await saveAt(START);
      unknownClip();
      mockFs.files.delete(MARKER);
      await saveAt(START); // held over clips it cannot place, first seen now
      const out = START + 10 * DAY;
      await applyClipWipe({ kind: 'hold', userId: 'user-a', now: new Date(out) });
      expect(marker()).toEqual({ userId: 'user-a', held: true, heldAt: new Date(out).toISOString() });
      at(START + 30 * DAY + 1);
      await settlePhoneClips('user-a', false); // signed back in, the pull fails
      expect(clipFiles().filter((f) => f.includes(UNKNOWN))).toEqual([]);
      expect(clipFiles()).toContain(`${CLIPS}/${ours}.mp4`);
    });

    it('a plain sign-out hold (C2) has no first-seen time: signed back in, it waits for its pull past 30 days, as today', async () => {
      const id = await saveAt(START);
      unknownClip();
      await clearLocalData();
      await applyClipWipe({ kind: 'hold', userId: 'user-a', now: new Date(START) });
      at(START + 40 * DAY);
      await settlePhoneClips('user-a', false);
      expect(clipFiles()).toContain(`${CLIPS}/${UNKNOWN}.mp4`);
      expect(clipFiles()).toContain(`${CLIPS}/${id}.mp4`);
      expect(mockFs.files.has(FIRST_SEEN)).toBe(false);
    });
  });

  describe('a first-seen time that cannot be right', () => {
    it('one ahead of now reads as now and is never rewritten: a clock behind for one settle cannot end the bound early', async () => {
      await saveAt(START);
      unknownClip();
      mockFs.files.delete(MARKER);
      await settlePhoneClips('user-a', false); // first seen at START
      const recorded = mockFs.files.get(FIRST_SEEN);
      at(START - 365 * DAY); // the clock goes back for one settle
      await settlePhoneClips('user-a', false);
      expect(mockFs.files.get(FIRST_SEEN)).toBe(recorded);
      at(START + DAY); // and recovers
      await settlePhoneClips('user-a', false);
      expect(clipFiles()).toContain(`${CLIPS}/${UNKNOWN}.mp4`);
      at(START + 30 * DAY + 1);
      await settlePhoneClips('user-a', false);
      expect(clipFiles().filter((f) => f.includes(UNKNOWN))).toEqual([]);
    });

    it('one a failed clear left beside a settled folder never bounds a plain sign-out hold', async () => {
      const id = await saveAt(START);
      unknownClip();
      mockFs.files.set(FIRST_SEEN, JSON.stringify({ at: new Date(START - 100 * DAY).toISOString() }));
      await clearLocalData();
      await applyClipWipe({ kind: 'hold', userId: 'user-a', now: new Date(START) });
      expect(mockFs.files.has(FIRST_SEEN)).toBe(false);
      at(START + DAY);
      await settlePhoneClips('user-a', false);
      expect(clipFiles()).toEqual(expect.arrayContaining([`${CLIPS}/${id}.mp4`, `${CLIPS}/${UNKNOWN}.mp4`]));
    });
  });

  describe('no fault and no hold is today\'s', () => {
    it('saves, a settle and a restore write no first-seen time', async () => {
      const id = await saveAt(START);
      await saveAt(START);
      await settlePhoneClips('user-a', true);
      const held = await removePhoneClip(id);
      await restoreRemovedPhoneClip(id, held!);
      await settlePhoneClips('user-a', false);
      expect(mockFs.files.has(FIRST_SEEN)).toBe(false);
      expect(marker()).toEqual({ userId: 'user-a', held: false });
    });

    it('every purge takes the first-seen time with the folder', async () => {
      await saveAt(START);
      mockFs.files.delete(MARKER);
      await saveAt(START);
      await applyClipWipe({ kind: 'purge' });
      expect(clipFiles()).toEqual([]);
    });
  });

  describe('CUL-3282: a restore whose move failed keeps its proof note under the new id', () => {
    /** Save, remove, then an Undo whose video move fails: the video stays under the old id. */
    async function restoreWithStuckVideo(): Promise<{ id: string; newId: string }> {
      const id = await saveAt(START);
      const held = await removePhoneClip(id);
      mockFs.failMove = /\.mp4$/;
      const newId = await restoreRemovedPhoneClip(id, held!);
      mockFs.failMove = null;
      return { id, newId };
    }

    it('the video move fails: `{newId}.json` survives the settle and names where the video is; the old note is gone', async () => {
      const { id, newId } = await restoreWithStuckVideo();
      await settlePhoneClips('user-a', true);
      expect(clipFiles()).toContain(`${CLIPS}/${newId}.json`);
      expect(JSON.parse(mockFs.files.get(`${CLIPS}/${newId}.json`)!))
        .toMatchObject({ id: newId, holder_id: HOLDER_A, video_file: `${id}.mp4` });
      expect(clipFiles()).toContain(`${CLIPS}/${id}.mp4`);
      expect(clipFiles()).not.toContain(`${CLIPS}/${id}.json`); // no note can rebuild the removed row
    });

    it('the video move fails, then a wipe takes the unpushed row: the next settle rebuilds it and the clip survives', async () => {
      const { id, newId } = await restoreWithStuckVideo();
      await settlePhoneClips('user-a', true);
      mockLocal.db!.prepare('DELETE FROM event_links').run();
      await settlePhoneClips('user-a', true);
      expect(row(newId)).toMatchObject({ local_uri: `${CLIPS}/${id}.mp4`, deleted_at: null });
      expect(row(id)).toBeUndefined();
      expect(clipFiles()).toEqual(expect.arrayContaining([`${CLIPS}/${id}.mp4`, `${CLIPS}/${id}.jpg`, `${CLIPS}/${newId}.json`]));
      await settlePhoneClips('user-a', true); // and it stays, named by its rebuilt row
      expect(clipFiles()).toContain(`${CLIPS}/${id}.mp4`);
    });

    it('the video move fails, then the marker and the row are both lost: the proof keeps the clip and its note', async () => {
      const { id, newId } = await restoreWithStuckVideo();
      await settlePhoneClips('user-a', true);
      mockLocal.db!.prepare('DELETE FROM event_links').run();
      mockFs.files.delete(MARKER);
      await settlePhoneClips('user-a', false);
      expect(clipFiles()).toEqual(expect.arrayContaining([`${CLIPS}/${id}.mp4`, `${CLIPS}/${newId}.json`]));
      expect(marker()).toMatchObject({ userId: 'user-a', held: true });
      await settlePhoneClips('user-a', true);
      expect(row(newId)).toMatchObject({ local_uri: `${CLIPS}/${id}.mp4` });
    });

    it('the video move fails, then a wipe before the removal was pushed: the pull\'s live old row keeps the video, and no second row is made', async () => {
      const { id, newId } = await restoreWithStuckVideo();
      const oldRow = row(newId)!;
      mockLocal.db!.prepare('DELETE FROM event_links').run();
      // The server never heard of the removal: the pull brings the old id back live, naming the video.
      const cols = Object.keys(oldRow);
      mockLocal.db!.prepare(`INSERT INTO event_links (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`)
        .run(...cols.map((c) => (c === 'id' ? id : c === 'local_uri' ? `${CLIPS}/${id}.mp4` : oldRow[c]) as never));
      await settlePhoneClips('user-a', true);
      const live = mockLocal.db!.prepare('SELECT id FROM event_links WHERE deleted_at IS NULL').all() as Row[];
      expect(live.map((r) => r.id)).toEqual([id]);
      expect(clipFiles()).toContain(`${CLIPS}/${id}.mp4`);
    });

    it('the video move fails and its log is then removed: the clip goes wherever its files sit', async () => {
      const { id } = await restoreWithStuckVideo();
      await settlePhoneClips('user-a', true);
      mockLocal.db!.prepare('DELETE FROM event_links').run();
      mockLocal.db!.prepare('UPDATE events SET deleted_at = ? WHERE id = ?').run(new Date(START).toISOString(), LOG);
      await settlePhoneClips('user-a', true);
      expect(clipFiles().filter((f) => !f.endsWith('owner.json'))).toEqual([]);
      expect(row(id)).toBeUndefined();
    });

    it('another holder\'s note naming our file never keeps it', async () => {
      await saveAt(START);
      mockFs.files.set(`${CLIPS}/${UNKNOWN}.mp4`, 'whose-bytes');
      mockFs.files.set(`${CLIPS}/${STRAY}.json`, JSON.stringify({
        id: STRAY, event_id: LOG, pet_id: PET, duration_s: 9, device_kind: 'iPhone',
        holder_id: HOLDER_B, created_at: T0, video_file: `${UNKNOWN}.mp4`,
      }));
      await settlePhoneClips('user-a', true);
      expect(clipFiles().filter((f) => f.includes(UNKNOWN) || f.includes(STRAY))).toEqual([]);
    });

    it('the CUL-3276 fixture (thumbnail move fails): after a settle and a marker-wipe, the row is rebuilt from the sidecar', async () => {
      const id = await saveAt(START);
      const held = await removePhoneClip(id);
      mockFs.failMove = /\.jpg$/;
      const newId = await restoreRemovedPhoneClip(id, held!);
      mockFs.failMove = null;
      await settlePhoneClips('user-a', true);
      expect(clipFiles()).toContain(`${CLIPS}/${newId}.json`);
      // The involuntary sign-out's wipe takes the row before it was pushed; the same account
      // signs back in and the pull reads nothing of it.
      mockLocal.db!.prepare('DELETE FROM event_links WHERE id = ?').run(newId);
      await settlePhoneClips('user-a', true);
      expect(row(newId)).toMatchObject({ local_uri: `${CLIPS}/${newId}.mp4`, deleted_at: null });
    });
  });

  describe('CUL-3293: a hold carried through a sign-in restarts at the second sign-out', () => {
    it('sign-out, sign-in with every pull failing, second sign-out: the purge comes 30 days after the second', async () => {
      const id = await saveAt(START);
      const s1 = START + DAY;
      await clearLocalData();
      await applyClipWipe({ kind: 'hold', userId: 'user-a', now: new Date(s1) });
      expect(marker()).toEqual({ userId: 'user-a', held: true, heldAt: new Date(s1).toISOString() });
      at(START + 10 * DAY);
      insertEvent(LOG);
      await settlePhoneClips('user-a', false); // signed in again, the pull fails
      expect(marker()).toEqual({ userId: 'user-a', held: true, heldAt: new Date(s1).toISOString(), heldSignedIn: true });
      const s2 = START + 20 * DAY;
      await clearLocalData();
      await applyClipWipe({ kind: 'hold', userId: 'user-a', now: new Date(s2) });
      mockUser.session = 'absent';
      expect(await purgeStaleClipHold(new Date(s1 + CLIP_HOLD_MAX_MS + 1))).toBe('kept');
      expect(await purgeStaleClipHold(new Date(s2 + CLIP_HOLD_MAX_MS))).toBe('kept');
      expect(clipFiles()).toContain(`${CLIPS}/${id}.mp4`);
      expect(await purgeStaleClipHold(new Date(s2 + CLIP_HOLD_MAX_MS + 1))).toBe('purged');
    });

    it('a pull that reads ends the hold as today: nothing is marked', async () => {
      await saveAt(START);
      await clearLocalData();
      await applyClipWipe({ kind: 'hold', userId: 'user-a', now: new Date(START) });
      insertEvent(LOG);
      await settlePhoneClips('user-a', true);
      expect(marker()).toEqual({ userId: 'user-a', held: false });
    });
  });
});
