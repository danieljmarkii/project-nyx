// Links PR-09 (CUL-3190): the one membership function behind the visit page's *To show the
// vet* block and the add toast's visit form (spec docs/nyx-links-requirements.md §2.3 (A),
// criteria 11 and 12).
//
// The reads run unmodified over a real node:sqlite database built from the production DDL,
// so the join, the live predicate and the window are the shipped ones.

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { DatabaseSync } = require('node:sqlite');

type Db = InstanceType<typeof DatabaseSync>;
const mockLocal = { db: null as Db | null, fail: false };

function mockAdapter() {
  const db = () => {
    if (mockLocal.fail) throw new Error('disk I/O error');
    if (!mockLocal.db) throw new Error('no local database');
    return mockLocal.db;
  };
  return {
    runAsync: async (sql: string, params: unknown[] = []) => {
      const r = db().prepare(sql).run(...(params as never[]));
      return { changes: Number(r.changes), lastInsertRowId: Number(r.lastInsertRowid) };
    },
    getAllAsync: async (sql: string, params: unknown[] = []) => db().prepare(sql).all(...(params as never[])),
    getFirstAsync: async (sql: string, params: unknown[] = []) => db().prepare(sql).get(...(params as never[])) ?? null,
    execAsync: async (sql: string) => { db().exec(sql); },
    withTransactionAsync: async (cb: () => Promise<void>) => { await cb(); },
  };
}

jest.mock('expo-sqlite', () => ({ openDatabaseSync: () => mockAdapter() }));
jest.mock('./supabase', () => ({ supabase: {} }));
jest.mock('./storage', () => ({ uploadPhoto: jest.fn(), compressForUpload: jest.fn() }));

import { BASE_SCHEMA_SQL, applyColumnUpgrades } from './localSchema';
import { MEDICATION_SCHEMA_SQL } from './medications';
import { DIET_TRIAL_SCHEMA_SQL } from './dietTrialMirror';
import { NOTIFICATION_SCHEMA_SQL } from './notificationPreferences';
import { INTAKE_OPTIONS } from '../components/log/IntakeChipRow';
import { PICKED_AT_CHIP } from '../components/dayRow/SpineNodeRow';
import { localDayIndexOf, toLocalDayKey } from './utils';
import {
  admitsVisitClip,
  orderVisitClips,
  readVisitClips,
  readLiveVisitToastSentence,
  readVisitToastSentence,
  VISIT_CLIP_INTAKE_WORDS,
  VISIT_CLIPS_FALLBACK_DAYS,
  VISIT_TOAST_HISTORY,
  VISIT_TOAST_HORIZON_DAYS,
  VISIT_TOAST_WEEKDAY_DAYS,
  visitClipAddedLine,
  visitClipLine1,
  visitClipWindowLine,
  visitClipWindowOf,
  visitToastSentence,
  type VisitClipItem,
  type VisitToastFacts,
} from './visitClips';

const PET = 'pet-1';
const OTHER_PET = 'pet-2';
// Local noon on Wed 16 Dec 2026: every fixture below is placed in LOCAL days, so the suite
// means the same in every zone the non-UTC CI job runs it in.
const NOW = new Date(2026, 11, 16, 12, 0, 0);
const localIso = (y: number, m: number, d: number, h = 9, min = 0) => new Date(y, m - 1, d, h, min).toISOString();
const daysAgo = (n: number, h = 9) => new Date(2026, 11, 16 - n, h, 0).toISOString();
const dayKeyAgo = (n: number) => toLocalDayKey(new Date(2026, 11, 16 - n, 12));

async function newPhone(): Promise<Db> {
  const db = new DatabaseSync(':memory:');
  for (const sql of [BASE_SCHEMA_SQL, MEDICATION_SCHEMA_SQL, DIET_TRIAL_SCHEMA_SQL, NOTIFICATION_SCHEMA_SQL]) db.exec(sql);
  await applyColumnUpgrades(async (sql) => db.exec(sql));
  return db;
}

let db: Db;

function event(id: string, values: { pet?: string; type?: string; at: string; notes?: string | null; deleted?: string | null }) {
  db.prepare(
    `INSERT INTO events (id, pet_id, event_type, occurred_at, notes, created_at, updated_at, synced, deleted_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)`,
  ).run(id, values.pet ?? PET, values.type ?? 'vomit', values.at, values.notes ?? null, values.at, values.at, values.deleted ?? null);
}

function meal(eventId: string, intake: string | null) {
  db.prepare(
    `INSERT INTO meals (id, event_id, pet_id, quantity, intake_rating, synced) VALUES (?, ?, ?, 'unknown', ?, 1)`,
  ).run(`meal-${eventId}`, eventId, PET, intake);
}

function link(id: string, eventId: string, values: { added: string; pet?: string; deleted?: string | null; url?: string | null; source?: string; label?: string | null }) {
  const source = values.source ?? 'link';
  const deleted = values.deleted ?? null;
  const url = source === 'link' && deleted === null ? values.url ?? 'https://drive.google.com/file/d/abc/view' : null;
  db.prepare(
    `INSERT INTO event_links (id, event_id, pet_id, source, url, label, kind, preview_status, created_at, updated_at, deleted_at, synced)
     VALUES (?, ?, ?, ?, ?, ?, 'unknown', 'private', ?, ?, ?, 1)`,
  ).run(id, eventId, values.pet ?? PET, source, url, values.label ?? null, values.added, values.added, deleted);
}

function visit(id: string, day: string, channel: string | null = 'in_clinic', pet = PET) {
  db.prepare(
    `INSERT INTO vet_visits (id, pet_id, visited_at, channel, created_at, updated_at, synced) VALUES (?, ?, ?, ?, ?, ?, 1)`,
  ).run(id, pet, day, channel, NOW.toISOString(), NOW.toISOString());
}

function booking(id: string, at: string, values: { cancelled?: boolean; pet?: string } = {}) {
  db.prepare(
    `INSERT INTO vet_appointments (id, pet_id, scheduled_at, cancelled_at, created_at, updated_at, synced) VALUES (?, ?, ?, ?, ?, ?, 1)`,
  ).run(id, values.pet ?? PET, at, values.cancelled ? NOW.toISOString() : null, NOW.toISOString(), NOW.toISOString());
}

beforeEach(async () => {
  db = await newPhone();
  mockLocal.db = db;
  mockLocal.fail = false;
});

const ids = async () => {
  const read = await readVisitClips(PET, NOW);
  if (read.state !== 'ready') throw new Error(`read ${read.state}`);
  return read.items.map((i) => i.id);
};

describe('the window', () => {
  test('the last in-clinic visit day, its own day included', async () => {
    visit('v1', dayKeyAgo(10));
    event('on-visit-day', { at: daysAgo(10, 7) });
    event('day-before', { at: daysAgo(11, 23) });
    link('a', 'on-visit-day', { added: daysAgo(10, 7) });
    link('b', 'day-before', { added: daysAgo(11, 23) });
    expect(await ids()).toEqual(['a']);
  });

  test('a call, text or email never anchors the window; with no exam it is the last 90 days', async () => {
    visit('call', dayKeyAgo(3), 'phone');
    event('e', { at: daysAgo(20) });
    link('a', 'e', { added: daysAgo(20) });
    const read = await readVisitClips(PET, NOW);
    expect(read).toMatchObject({ state: 'ready', window: { kind: 'fallback' } });
    expect(await ids()).toEqual(['a']);
  });

  test('a visit saved today anchors nothing until tomorrow (the one visit bound)', async () => {
    visit('older', dayKeyAgo(30));
    visit('today', dayKeyAgo(0));
    event('e', { at: daysAgo(5) });
    link('a', 'e', { added: daysAgo(5) });
    const read = await readVisitClips(PET, NOW);
    expect(read).toMatchObject({ state: 'ready', window: { kind: 'since_visit', firstDay: dayKeyAgo(30) } });
  });

  test(`the fallback is ${VISIT_CLIPS_FALLBACK_DAYS} days, its first day included`, async () => {
    event('in', { at: daysAgo(VISIT_CLIPS_FALLBACK_DAYS, 0) });
    event('out', { at: daysAgo(VISIT_CLIPS_FALLBACK_DAYS + 1, 23) });
    link('a', 'in', { added: daysAgo(VISIT_CLIPS_FALLBACK_DAYS, 0) });
    link('b', 'out', { added: daysAgo(VISIT_CLIPS_FALLBACK_DAYS + 1, 23) });
    expect(await ids()).toEqual(['a']);
    expect(visitClipWindowOf(null, toLocalDayKey(NOW)).firstDay).toBe(dayKeyAgo(VISIT_CLIPS_FALLBACK_DAYS));
  });

  test('a clip added after the visit to a log from before it is in (the item half)', async () => {
    visit('v1', dayKeyAgo(10));
    event('old', { at: daysAgo(40) });
    link('late', 'old', { added: daysAgo(2) });
    link('early', 'old', { added: daysAgo(39) });
    expect(await ids()).toEqual(['late']);
  });

  test('each half admits alone at the boundary: the log on the window\'s first day, or the item added on it', () => {
    const window = visitClipWindowOf(dayKeyAgo(10), toLocalDayKey(NOW));
    // A log whose time was moved later than the moment its clip was added.
    expect(admitsVisitClip(window, { occurred_at: daysAgo(10, 0) }, { created_at: daysAgo(11, 23) })).toBe(true);
    expect(admitsVisitClip(window, { occurred_at: daysAgo(11, 23) }, { created_at: daysAgo(10, 0) })).toBe(true);
    expect(admitsVisitClip(window, { occurred_at: daysAgo(11, 23) }, { created_at: daysAgo(11, 23) })).toBe(false);
    expect(admitsVisitClip(window, { occurred_at: 'not a time' }, { created_at: 'nor this' })).toBe(false);
  });

  test('the two ISO spellings of the boundary instant are the same day (C-40)', () => {
    const window = visitClipWindowOf(dayKeyAgo(10), toLocalDayKey(NOW));
    const midnight = new Date(2026, 11, 6, 0, 0, 0);
    const z = midnight.toISOString();
    const plus = z.replace('.000Z', '+00:00');
    expect(plus).not.toBe(z);
    expect(localDayIndexOf(plus)).toBe(localDayIndexOf(z));
    expect(admitsVisitClip(window, { occurred_at: plus }, { created_at: plus })).toBe(true);
    expect(admitsVisitClip(window, { occurred_at: z }, { created_at: z })).toBe(true);
  });

  test('a failed read is failed, never the 90-day fallback', async () => {
    visit('v1', dayKeyAgo(10));
    event('e', { at: daysAgo(30) });
    link('a', 'e', { added: daysAgo(30) });
    mockLocal.fail = true;
    expect(await readVisitClips(PET, NOW)).toEqual({ state: 'failed' });
  });
});

describe('membership', () => {
  test('a removed item, a removed log and another pet are never listed', async () => {
    event('live', { at: daysAgo(1) });
    event('gone', { at: daysAgo(1), deleted: daysAgo(0) });
    event('theirs', { at: daysAgo(1), pet: OTHER_PET });
    link('a', 'live', { added: daysAgo(1) });
    link('removed', 'live', { added: daysAgo(1), deleted: daysAgo(0) });
    link('on-gone', 'gone', { added: daysAgo(1) });
    link('other', 'theirs', { added: daysAgo(1), pet: OTHER_PET });
    expect(await ids()).toEqual(['a']);
  });

  test('scoped by the LOG\'s pet, never the row\'s frozen pet_id (BKL-3)', async () => {
    event('moved', { at: daysAgo(1) });
    link('a', 'moved', { added: daysAgo(1), pet: OTHER_PET });
    expect(await ids()).toEqual(['a']);
  });

  test('newest log first; a log\'s items in the order added, numbered', async () => {
    event('older', { at: daysAgo(5) });
    event('newer', { at: daysAgo(2) });
    link('o1', 'older', { added: daysAgo(5) });
    link('n2', 'newer', { added: daysAgo(1) });
    link('n1', 'newer', { added: daysAgo(2) });
    const read = await readVisitClips(PET, NOW);
    if (read.state !== 'ready') throw new Error('read');
    expect(read.items.map((i) => [i.id, i.position, i.of])).toEqual([['n1', 1, 2], ['n2', 2, 2], ['o1', 1, 1]]);
  });

  test('the block and the toast admit by the same function: an item the block leaves out never gets the visit form', async () => {
    visit('v1', dayKeyAgo(10));
    booking('b1', localIso(2026, 12, 17, 10, 30));
    event('before', { at: daysAgo(20), type: 'cough' });
    link('out', 'before', { added: daysAgo(20) });
    event('after', { at: daysAgo(2), type: 'cough' });
    link('in', 'after', { added: daysAgo(2) });
    expect(await ids()).toEqual(['in']);
    expect(await readVisitToastSentence('in', NOW)).toBe('Added. It’ll be on Thursday’s visit, for you to show the vet.');
    expect(await readVisitToastSentence('out', NOW)).toBe(VISIT_TOAST_HISTORY);
  });
});

describe('the row', () => {
  const item = (over: Partial<VisitClipItem>): VisitClipItem => ({
    id: 'i', event_id: 'e', source: 'link', url: null, title: null, label: null, kind: null, device_kind: null,
    local_uri: null, holder_id: null, created_at: localIso(2026, 12, 14, 6, 20), event_type: 'vomit', occurred_at: localIso(2026, 12, 14, 6, 20),
    notes: null, intake_rating: null, food_type: null, position: 1, of: 1, ...over,
  });

  test('line 1: History\'s name, the day and time, n of N', () => {
    expect(visitClipLine1(item({ position: 1, of: 2 }), NOW)).toBe('Vomit · Mon 14 Dec, 6:20 AM · 1 of 2');
  });

  test('a meal carries its intake word as History\'s chip says it, a treat its own name', () => {
    expect(visitClipLine1(item({ event_type: 'meal', intake_rating: 'refused', occurred_at: localIso(2026, 12, 11, 18, 40) }), NOW))
      .toBe('Meal · Fri 11 Dec, 6:40 PM · Refused');
    expect(visitClipLine1(item({ event_type: 'meal', intake_rating: 'picked', food_type: 'treat' }), NOW))
      .toBe('Treat · Mon 14 Dec, 6:20 AM · Picked at');
  });

  test('the intake words mirror the row chip (C-34)', () => {
    const chip = Object.fromEntries(INTAKE_OPTIONS.map((o) => [o.value, o.value === 'picked' ? PICKED_AT_CHIP : o.label]));
    expect(VISIT_CLIP_INTAKE_WORDS).toEqual(chip);
  });

  test('a past year is stamped; Added shows only when it differs from the log\'s day', () => {
    expect(visitClipLine1(item({ occurred_at: localIso(2025, 12, 30, 8, 5) }), NOW)).toBe('Vomit · Tue 30 Dec 2025, 8:05 AM');
    expect(visitClipAddedLine(item({}), NOW)).toBeNull();
    expect(visitClipAddedLine(item({ created_at: localIso(2026, 12, 15, 9) }), NOW)).toBe('Added Tue 15 Dec');
  });

  test('the window line', () => {
    expect(visitClipWindowLine({ kind: 'since_visit', firstDay: '2026-11-03' }, NOW)).toBe('Since the last visit, Tue 3 Nov');
    expect(visitClipWindowLine({ kind: 'fallback', firstDay: '2026-09-17' }, NOW)).toBe('The last 90 days');
  });

  test('ordering is stable over a tie', () => {
    const rows = [item({ id: 'b', event_id: 'x' }), item({ id: 'a', event_id: 'x' })];
    expect(orderVisitClips(rows).map((r) => r.id)).toEqual(['a', 'b']);
  });
});

describe('the toast (criterion 11, G9)', () => {
  const window = visitClipWindowOf(dayKeyAgo(10), toLocalDayKey(NOW));
  const facts = (over: Partial<VisitToastFacts>): VisitToastFacts => ({
    window,
    log: { occurred_at: daysAgo(0), event_type: 'cough', intake_rating: null },
    item: { created_at: daysAgo(0) },
    readState: 'none',
    floorPending: false,
    bookingAt: localIso(2026, 12, 17, 10, 30),
    ...over,
  });

  test('today, a weekday within six days, the date beyond, nothing past fourteen', () => {
    expect(visitToastSentence(facts({ bookingAt: localIso(2026, 12, 16, 15) }), NOW)).toBe('Added. It’ll be on today’s visit, for you to show the vet.');
    expect(visitToastSentence(facts({ bookingAt: localIso(2026, 12, 16 + VISIT_TOAST_WEEKDAY_DAYS, 9) }), NOW))
      .toBe('Added. It’ll be on Tuesday’s visit, for you to show the vet.');
    expect(visitToastSentence(facts({ bookingAt: localIso(2026, 12, 16 + VISIT_TOAST_WEEKDAY_DAYS + 1, 9) }), NOW))
      .toBe('Added. It’ll be on the visit on Wed 23 Dec, for you to show the vet.');
    expect(visitToastSentence(facts({ bookingAt: localIso(2026, 12, 16 + VISIT_TOAST_HORIZON_DAYS, 9) }), NOW)).not.toBe(VISIT_TOAST_HISTORY);
    expect(visitToastSentence(facts({ bookingAt: localIso(2026, 12, 16 + VISIT_TOAST_HORIZON_DAYS + 1, 9) }), NOW)).toBe(VISIT_TOAST_HISTORY);
    expect(visitToastSentence(facts({ bookingAt: null }), NOW)).toBe(VISIT_TOAST_HISTORY);
    // Today's booking already over (NOW is local noon); one with no time stays today's.
    expect(visitToastSentence(facts({ bookingAt: localIso(2026, 12, 16, 9) }), NOW)).toBe(VISIT_TOAST_HISTORY);
    expect(visitToastSentence(facts({ bookingAt: localIso(2026, 12, 16, 0, 0) }), NOW))
      .toBe('Added. It’ll be on today’s visit, for you to show the vet.');
  });

  test('a refused or picked-at meal never names a visit; a finished one may', () => {
    for (const intake of ['refused', 'picked', 'a_rating_from_a_later_build']) {
      expect(visitToastSentence(facts({ log: { occurred_at: daysAgo(0), event_type: 'meal', intake_rating: intake } }), NOW)).toBe(VISIT_TOAST_HISTORY);
    }
    for (const intake of ['all', 'most', 'some', null]) {
      expect(visitToastSentence(facts({ log: { occurred_at: daysAgo(0), event_type: 'meal', intake_rating: intake } }), NOW)).not.toBe(VISIT_TOAST_HISTORY);
    }
  });

  test('a worth-a-call read, or one still owed, never names a visit; calm or none may', () => {
    for (const readState of ['worth_a_call', 'pending', 'unread', 'off'] as const) {
      expect(visitToastSentence(facts({ readState }), NOW)).toBe(VISIT_TOAST_HISTORY);
    }
    for (const readState of ['calm', 'none'] as const) {
      expect(visitToastSentence(facts({ readState }), NOW)).not.toBe(VISIT_TOAST_HISTORY);
    }
  });

  test('a log a read or floor check is owed on never takes the visit form, even over a calm read (a neighbour can re-floor it)', () => {
    const vomit = (over: Partial<VisitToastFacts>) =>
      facts({ log: { occurred_at: daysAgo(0), event_type: 'vomit', intake_rating: null }, ...over });
    // A photoless vomit: `none` here is a floor read still to come, never "no read expected".
    expect(visitToastSentence(vomit({ readState: 'none' }), NOW)).toBe(VISIT_TOAST_HISTORY);
    expect(visitToastSentence(facts({ log: { occurred_at: daysAgo(0), event_type: 'lethargy', intake_rating: null } }), NOW))
      .toBe(VISIT_TOAST_HISTORY);
    expect(visitToastSentence(vomit({ readState: 'calm' }), NOW)).toBe(VISIT_TOAST_HISTORY);
    for (const event_type of ['stool_normal', 'diarrhea']) {
      expect(visitToastSentence(facts({ log: { occurred_at: daysAgo(0), event_type, intake_rating: null }, readState: 'calm' }), NOW))
        .toBe(VISIT_TOAST_HISTORY);
    }
    // A floor re-check this phone has not sent: its verdict is still to come.
    expect(visitToastSentence(vomit({ readState: 'calm', floorPending: true }), NOW)).toBe(VISIT_TOAST_HISTORY);
    expect(visitToastSentence(facts({ floorPending: true }), NOW)).toBe(VISIT_TOAST_HISTORY);
  });

  test('read off the phone: a calm vomit takes the History form; a meal whose own floor check is unsent does too', async () => {
    booking('b1', localIso(2026, 12, 18, 9));
    event('v', { at: daysAgo(0) });
    link('a', 'v', { added: daysAgo(0) });
    db.prepare(`INSERT INTO event_ai_verdicts (event_id, status, recommendation, updated_at) VALUES ('v', 'completed', 'monitor', ?)`)
      .run(daysAgo(0));
    expect(await readVisitToastSentence('a', NOW)).toBe(VISIT_TOAST_HISTORY);

    event('m', { at: daysAgo(0), type: 'meal' });
    meal('m', 'all');
    link('b', 'm', { added: daysAgo(0) });
    expect(await readVisitToastSentence('b', NOW)).toBe('Added. It’ll be on Friday’s visit, for you to show the vet.');
    db.prepare(`INSERT INTO incident_floor_queue (id, pet_id, event_id, synced) VALUES ('f', ?, 'm', 0)`).run(PET);
    expect(await readVisitToastSentence('b', NOW)).toBe(VISIT_TOAST_HISTORY);
  });

  // CUL-3257: a caller that can race an Undo must be able to tell "gone" from "History form".
  test('an item that is no longer live reads null for the live reader, and the History form for the sheet', async () => {
    booking('b1', localIso(2026, 12, 18, 9));
    event('c', { at: daysAgo(0), type: 'cough' });
    link('gone', 'c', { added: daysAgo(0), deleted: daysAgo(0) });
    event('undone', { at: daysAgo(0), type: 'cough', deleted: daysAgo(0) });
    link('onUndone', 'undone', { added: daysAgo(0) });
    link('live', 'c', { added: daysAgo(0) });
    expect(await readLiveVisitToastSentence('gone', NOW)).toBeNull();
    expect(await readLiveVisitToastSentence('onUndone', NOW)).toBeNull();
    expect(await readLiveVisitToastSentence('missing', NOW)).toBeNull();
    expect(await readVisitToastSentence('gone', NOW)).toBe(VISIT_TOAST_HISTORY);
    expect(await readLiveVisitToastSentence('live', NOW)).toBe('Added. It’ll be on Friday’s visit, for you to show the vet.');
  });

  test('read off the phone: a worth-a-call vomit takes the History form', async () => {
    booking('b1', localIso(2026, 12, 18, 9));
    event('v', { at: daysAgo(0) });
    db.prepare(`INSERT INTO event_attachments (id, event_id, pet_id, storage_path, local_uri, created_at, synced) VALUES ('p', 'v', ?, 'x', 'file://x', ?, 1)`)
      .run(PET, daysAgo(0));
    link('a', 'v', { added: daysAgo(0) });
    db.prepare(`INSERT INTO event_ai_verdicts (event_id, status, recommendation, updated_at) VALUES ('v', 'completed', 'worth_a_call', ?)`)
      .run(daysAgo(0));
    expect(await readVisitToastSentence('a', NOW)).toBe(VISIT_TOAST_HISTORY);
  });

  test('read off the phone: a photographed vomit with no read yet takes the History form', async () => {
    booking('b1', localIso(2026, 12, 18, 9));
    event('v', { at: daysAgo(0) });
    db.prepare(`INSERT INTO event_attachments (id, event_id, pet_id, storage_path, local_uri, created_at, synced) VALUES ('p', 'v', ?, 'x', 'file://x', ?, 1)`)
      .run(PET, daysAgo(0));
    link('a', 'v', { added: daysAgo(0) });
    expect(await readVisitToastSentence('a', NOW)).toBe(VISIT_TOAST_HISTORY);
  });

  test('read off the phone: a refused meal takes the History form; a cancelled booking names nothing', async () => {
    booking('b1', localIso(2026, 12, 18, 9));
    event('m', { at: daysAgo(0), type: 'meal' });
    meal('m', 'refused');
    link('a', 'm', { added: daysAgo(0) });
    expect(await readVisitToastSentence('a', NOW)).toBe(VISIT_TOAST_HISTORY);

    db.exec('DELETE FROM vet_appointments');
    booking('b2', localIso(2026, 12, 18, 9), { cancelled: true });
    event('c', { at: daysAgo(0), type: 'cough' });
    link('b', 'c', { added: daysAgo(0) });
    expect(await readVisitToastSentence('b', NOW)).toBe(VISIT_TOAST_HISTORY);
  });

  test('another pet\'s booking never names a visit for this pet\'s clip', async () => {
    booking('theirs', localIso(2026, 12, 18, 9), { pet: OTHER_PET });
    event('c', { at: daysAgo(0), type: 'cough' });
    link('a', 'c', { added: daysAgo(0) });
    expect(await readVisitToastSentence('a', NOW)).toBe(VISIT_TOAST_HISTORY);
  });

  test('a failed read and a removed item take the History form', async () => {
    booking('b1', localIso(2026, 12, 18, 9));
    event('c', { at: daysAgo(0), type: 'cough' });
    link('gone', 'c', { added: daysAgo(0), deleted: daysAgo(0) });
    expect(await readVisitToastSentence('gone', NOW)).toBe(VISIT_TOAST_HISTORY);
    link('a', 'c', { added: daysAgo(0) });
    mockLocal.fail = true;
    expect(await readVisitToastSentence('a', NOW)).toBe(VISIT_TOAST_HISTORY);
  });
});
