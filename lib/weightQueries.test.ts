// Runs the shared weight SQL against an in-memory SQLite (the medicationQueries.test.ts
// harness), so the order and the soft-delete filter are exercised rather than mocked.
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { DatabaseSync } = require('node:sqlite');
import { LATEST_WEIGHING_QUERY, LATEST_WEIGHT_KG_QUERY } from './weightQueries';

// [event id, pet id, kg (null: the value has not reached this phone), occurred_at, deleted_at, created_at]
type Reading = [string, string, number | null, string, string | null, string?];

function latest(readings: Reading[], petId = 'p1', otherEvents: [string, string, string, string][] = [], query = LATEST_WEIGHING_QUERY) {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE events (id TEXT PRIMARY KEY, pet_id TEXT, event_type TEXT, occurred_at TEXT, deleted_at TEXT, created_at TEXT);`);
  db.exec(`CREATE TABLE weight_checks (id TEXT PRIMARY KEY, event_id TEXT, pet_id TEXT, weight_kg REAL);`);
  const ie = db.prepare(`INSERT INTO events (id, pet_id, event_type, occurred_at, deleted_at, created_at) VALUES (?, ?, 'weight_check', ?, ?, ?)`);
  const iw = db.prepare(`INSERT INTO weight_checks (id, event_id, pet_id, weight_kg) VALUES (?, ?, ?, ?)`);
  for (const [id, pet, kg, at, del, made] of readings) {
    ie.run(id, pet, at, del, made ?? null);
    if (kg != null) iw.run(`wc-${id}`, id, pet, kg);
  }
  // [event id, pet id, type, occurred_at]: events that are not weigh-ins.
  const io = db.prepare(`INSERT INTO events (id, pet_id, event_type, occurred_at) VALUES (?, ?, ?, ?)`);
  for (const e of otherEvents) io.run(...e);
  const row = db.prepare(query).get(petId);
  db.close();
  return row;
}

describe('LATEST_WEIGHING_QUERY (CUL-1908 P9)', () => {
  it('returns the newest reading by when it was taken, with its date', () => {
    expect(latest([
      ['e1', 'p1', 19.3, '2026-10-02T13:00:00.000Z', null],
      // typed later, taken earlier: sorts to where it happened
      ['e2', 'p1', 18.9, '2026-09-20T13:00:00.000Z', null],
    ])).toEqual({ weight_kg: 19.3, occurred_at: '2026-10-02T13:00:00.000Z' });
  });

  it('skips a deleted reading and another pet\'s', () => {
    expect(latest([
      ['e1', 'p1', 19.3, '2026-10-02T13:00:00.000Z', '2026-10-03T00:00:00.000Z'],
      ['e2', 'p2', 4.1, '2026-10-05T13:00:00.000Z', null],
      ['e3', 'p1', 18.9, '2026-09-20T13:00:00.000Z', null],
    ])).toEqual({ weight_kg: 18.9, occurred_at: '2026-09-20T13:00:00.000Z' });
  });

  it('a weigh-in whose value is not on this phone yet is a row with no weight, never no row', () => {
    expect(latest([['e1', 'p1', null, '2026-10-02T13:00:00.000Z', null]]))
      .toEqual({ weight_kg: null, occurred_at: '2026-10-02T13:00:00.000Z' });
    // Nor is an older one passed off as the last.
    expect(latest([
      ['e1', 'p1', null, '2026-10-02T13:00:00.000Z', null],
      ['e2', 'p1', 18.9, '2026-09-20T13:00:00.000Z', null],
    ])).toEqual({ weight_kg: null, occurred_at: '2026-10-02T13:00:00.000Z' });
  });

  it('a newer event of another type is not the last weigh-in, nor an unread one', () => {
    const meal: [string, string, string, string] = ['m1', 'p1', 'meal', '2026-10-05T13:00:00.000Z'];
    expect(latest([['e1', 'p1', 19.3, '2026-10-02T13:00:00.000Z', null]], 'p1', [meal]))
      .toEqual({ weight_kg: 19.3, occurred_at: '2026-10-02T13:00:00.000Z' });
    expect(latest([], 'p1', [meal])).toBeUndefined();
  });

  it('answers nothing for a pet never weighed', () => {
    expect(latest([])).toBeUndefined();
  });
});

describe.each([
  ['LATEST_WEIGHING_QUERY', LATEST_WEIGHING_QUERY],
  ['LATEST_WEIGHT_KG_QUERY', LATEST_WEIGHT_KG_QUERY],
])('%s at one instant (CUL-3378)', (_name, query) => {
  const LOCAL = '2026-10-02T13:00:00.000Z';
  const SYNCED = '2026-10-02T13:00:00+00:00';
  // The pair in both insert orders and in every mix of the two spellings, so neither the row
  // order nor the text can be what answers.
  it.each([[LOCAL, LOCAL], [SYNCED, SYNCED], [LOCAL, SYNCED], [SYNCED, LOCAL]])('the entry made last is the latest (%s, %s)', (firstAt, secondAt) => {
    const wrong: Reading = ['z-first', 'p1', 4.4, firstAt, null, '2026-10-02T13:01:00.000Z'];
    const right: Reading = ['a-second', 'p1', 3.72, secondAt, null, '2026-10-02T13:02:00+00:00'];
    expect(latest([wrong, right], 'p1', [], query)).toMatchObject({ weight_kg: 3.72 });
    expect(latest([right, wrong], 'p1', [], query)).toMatchObject({ weight_kg: 3.72 });
  });

  it('when it was taken still comes first, to the millisecond', () => {
    expect(latest([
      ['e1', 'p1', 4.4, '2026-10-02T13:00:00.001+00:00', null, '2026-10-02T13:01:00.000Z'],
      ['e2', 'p1', 3.72, SYNCED, null, '2026-10-02T13:02:00.000Z'],
    ], 'p1', [], query)).toMatchObject({ weight_kg: 4.4 });
  });
});
