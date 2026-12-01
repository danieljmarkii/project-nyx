// CUL-2947 — a pull that is still writing when the owner signs out writes nothing more.
//
// `hydrateFromCloud` used to check for a sign-out once before each table's write loop. The
// wipe is asynchronous, so one landing between two rows had the rest of that table inserted
// into the emptied store as `synced = 1` rows of the account that had just left: health data
// at rest on a phone the next person signs into. The fence is per row now, and it sits
// against the write (see the comment in `hydrateFromCloud`).
//
// Two halves. The BEHAVIOUR: for each pull, the production `hydrateFromCloud` runs over a
// recording database, the sign-out lands on a statement inside the loop, and no write may
// follow it. The STRUCTURE: a scan of `lib/sync.ts` that fails on any write loop, in a
// function handed `stale`, that awaits something between its last `stale()` check and its
// write, so a loop added later cannot ship without the fence.

import { readFileSync } from 'fs';
import { join } from 'path';

type Row = Record<string, unknown>;

// `mock`-prefixed so the factories below may read them; they are read at call time.
const mockServer = { rows: new Map<string, Row[]>() };

const mockDb = {
  /** Every write statement, in order. */
  writes: [] as string[],
  /** The statement the sign-out lands on: the first one this matches, read or write. */
  signOutOn: null as RegExp | null,
  signedOutAt: null as number | null,
  signOut: (() => undefined) as () => void,
};

function mockSee(raw: string): void {
  const sql = raw.replace(/\s+/g, ' ').trim();
  if (mockDb.signOutOn && mockDb.signedOutAt === null && mockDb.signOutOn.test(sql)) {
    // The statement itself was issued before the sign-out, so the wipe erases it: it is not
    // a leak. Everything recorded after this index is.
    mockDb.signedOutAt = mockDb.writes.length;
    mockDb.signOut();
  }
}

function mockAdapter() {
  return {
    runAsync: async (sql: string) => {
      mockDb.writes.push(sql.replace(/\s+/g, ' ').trim());
      mockSee(sql);
      return { changes: 1, lastInsertRowId: 0 };
    },
    getAllAsync: async (sql: string) => {
      mockSee(sql);
      // `visitLinkFillGate`: this phone holds the row at the version the server sent, which
      // is the one case its fill runs in.
      if (/^SELECT updated_at FROM (medications|diet_trials) WHERE id = \?/.test(sql.trim())) {
        return [{ updated_at: '2026-11-10T09:00:00.000Z' }];
      }
      return [];
    },
    getFirstAsync: async (sql: string) => {
      mockSee(sql);
      return null;
    },
    execAsync: async () => undefined,
    withTransactionAsync: async (cb: () => Promise<void>) => cb(),
  };
}

/** A read: every chained filter is accepted and ignored; the table's rows come back once. */
function mockServerRead(table: string) {
  const answer = { data: mockServer.rows.get(table) ?? [], error: null, count: 0 };
  const query: Record<string, unknown> = {};
  for (const m of ['order', 'range', 'gte', 'eq', 'is', 'in', 'lte', 'lt', 'gt', 'not', 'limit', 'neq', 'or']) {
    query[m] = () => query;
  }
  query.then = (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) =>
    Promise.resolve(answer).then(resolve, reject);
  return query;
}

jest.mock('expo-sqlite', () => ({ openDatabaseSync: () => mockAdapter() }));
jest.mock('./supabase', () => ({
  supabase: {
    auth: { getSession: async () => ({ data: { session: { user: { id: 'user-1' } } } }) },
    from: (table: string) => ({ select: () => mockServerRead(table) }),
  },
}));
jest.mock('./signal', () => ({ triggerSignalRegenDebounced: jest.fn() }));
jest.mock('./storage', () => ({ uploadPhoto: jest.fn(), compressForUpload: jest.fn() }));
jest.mock('./dailyRecapOffer', () => ({
  surfaceOfferForValueMoment: jest.fn().mockResolvedValue(undefined),
}));

import { hydrateFromCloud, notifySignedOut, refreshFoodCache, refreshMedicationCache } from './sync';

const STAMP = '2026-11-10T09:00:00.000Z';

/** Two rows of the previous account, as the server hands them over. */
function two(extra: Row = {}): Row[] {
  return ['row-1', 'row-2'].map((id) => ({
    id, pet_id: 'pet-1', created_at: STAMP, updated_at: STAMP, deleted_at: null, ...extra,
  }));
}

type Case = {
  /** What the loop is, in the test's name. */
  loop: string;
  table: string;
  rows: Row[];
  /** The loop's write statement: it must run for BOTH rows when nobody signs out. */
  write: RegExp;
  /** The statement the sign-out lands on; the loop's write unless a read comes first. */
  on?: RegExp;
  /** The pull that owns the loop; `hydrateFromCloud` unless named. */
  run?: () => Promise<void>;
};

const CASES: Case[] = [
  // The two catalog caches run after `hydrateFromCloud` in the same cycle and had no fence
  // of any kind (rls-privacy-reviewer on this PR). Neither cache has an owner column, so a
  // row written after the wipe is the previous account's food or drug in the next picker.
  {
    loop: 'the food catalog cache', table: 'food_items', rows: two({ brand: 'Acme', product_name: 'Hydrolysed' }),
    write: /^INSERT INTO food_items_cache\b/, run: () => refreshFoodCache(),
  },
  {
    loop: 'the medication catalog cache', table: 'medication_items', rows: two({ generic_name: 'Metronidazole' }),
    write: /^INSERT INTO medication_items_cache\b/, run: () => refreshMedicationCache(),
  },
  { loop: 'events', table: 'events', rows: two({ event_type: 'vomit', occurred_at: STAMP }), write: /^INSERT INTO events\b/ },
  { loop: 'meals', table: 'meals', rows: two({ event_id: 'e' }), write: /^INSERT INTO meals\b/ },
  { loop: 'meal components', table: 'meal_components', rows: two({ meal_id: 'm' }), write: /^INSERT INTO meal_components\b/ },
  { loop: 'weight checks', table: 'weight_checks', rows: two({ event_id: 'e', weight_kg: 4 }), write: /^INSERT INTO weight_checks\b/ },
  {
    loop: 'weight checks, the source fill', table: 'weight_checks',
    rows: two({ event_id: 'e', weight_kg: 4, source: 'home', source_basis: 'scale' }),
    write: /^UPDATE weight_checks SET source\b/,
  },
  { loop: 'looks', table: 'looks', rows: two({ event_id: 'e' }), write: /^INSERT INTO looks\b/ },
  { loop: 'intake checks', table: 'intake_checks', rows: two({ event_id: 'e' }), write: /^INSERT INTO intake_checks\b/ },
  { loop: 'event attachments', table: 'event_attachments', rows: two({ event_id: 'e' }), write: /^INSERT INTO event_attachments\b/ },
  { loop: 'vet visits', table: 'vet_visits', rows: two({ visited_at: STAMP }), write: /^INSERT INTO vet_visits\b/ },
  {
    loop: 'vet visits, the channel fill', table: 'vet_visits',
    rows: two({ visited_at: STAMP, channel: 'phone' }), write: /^UPDATE vet_visits SET channel\b/,
  },
  {
    loop: 'vet visits, the questions fill', table: 'vet_visits',
    rows: two({ visited_at: STAMP, questions: ['Is the dose right?'] }), write: /^UPDATE vet_visits SET questions\b/,
  },
  { loop: 'vet visit attachments', table: 'vet_visit_attachments', rows: two({ vet_visit_id: 'v' }), write: /^INSERT INTO vet_visit_attachments\b/ },
  { loop: 'vet documents', table: 'vet_documents', rows: two(), write: /^INSERT INTO vet_documents\b/ },
  {
    loop: 'vet appointments, last write wins', table: 'vet_appointments',
    rows: two({ scheduled_at: STAMP }), write: /^INSERT INTO vet_appointments\b/,
  },
  { loop: 'feeding arrangements', table: 'feeding_arrangements', rows: two(), write: /^INSERT INTO feeding_arrangements\b/ },
  {
    loop: 'feeding arrangements, the ended_at fill', table: 'feeding_arrangements',
    rows: two({ ended_at: STAMP }), write: /^UPDATE feeding_arrangements SET ended_at\b/,
  },
  { loop: 'medications', table: 'medications', rows: two({ name: 'Metronidazole' }), write: /^INSERT INTO medications\b/ },
  {
    loop: 'medications, the visit link fill', table: 'medications',
    rows: two({ name: 'Metronidazole', vet_visit_id: 'v' }), write: /^UPDATE medications SET vet_visit_id\b/,
  },
  {
    loop: 'medications, the visit link fill, signed out during its read', table: 'medications',
    rows: two({ name: 'Metronidazole', vet_visit_id: 'v' }), write: /^UPDATE medications SET vet_visit_id\b/,
    on: /^SELECT updated_at FROM medications WHERE id/,
  },
  {
    loop: 'medication administrations', table: 'medication_administrations',
    rows: two({ medication_id: 'm', event_id: 'e' }), write: /^INSERT INTO medication_administrations\b/,
  },
  { loop: 'diet trials', table: 'diet_trials', rows: two({ started_at: STAMP }), write: /^INSERT INTO diet_trials\b/ },
  {
    loop: 'diet trials, the provenance fill', table: 'diet_trials',
    rows: two({ started_at: STAMP, vet_visit_id: 'v' }), write: /^UPDATE diet_trials SET target_duration_days_initial\b/,
  },
  {
    loop: 'diet trials, the provenance fill, signed out during its read', table: 'diet_trials',
    rows: two({ started_at: STAMP, vet_visit_id: 'v' }), write: /^UPDATE diet_trials SET target_duration_days_initial\b/,
    on: /^SELECT updated_at FROM diet_trials WHERE id/,
  },
  {
    loop: 'diet trial foods', table: 'diet_trial_foods',
    rows: two({ diet_trial_id: 't', food_item_id: 'f', food_label: 'Hydrolysed', allowed_from: STAMP }),
    write: /^INSERT INTO diet_trial_foods\b/,
  },
  {
    loop: 'diet trial foods, signed out on the collision statement before the insert', table: 'diet_trial_foods',
    rows: two({ diet_trial_id: 't', food_item_id: 'f', food_label: 'Hydrolysed', allowed_from: STAMP }),
    write: /^INSERT INTO diet_trial_foods\b/,
    on: /^(?!INSERT INTO diet_trial_foods\b)(UPDATE|DELETE)\b.*\bdiet_trial_foods\b/,
  },
  {
    loop: 'notification preferences', table: 'notification_preferences',
    rows: two({ category: 'day_summary', enabled: true }), write: /^INSERT INTO notification_preferences\b/,
  },
];

async function pull(c: Case, signOutOn: RegExp | null): Promise<void> {
  mockServer.rows.clear();
  mockServer.rows.set(c.table, c.rows);
  mockDb.writes = [];
  mockDb.signOutOn = signOutOn;
  mockDb.signedOutAt = null;
  await (c.run ?? hydrateFromCloud)();
}

beforeEach(() => {
  mockDb.signOut = notifySignedOut;
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('a sign-out landing inside a pull\'s write loop (CUL-2947)', () => {
  it.each(CASES)('$loop: nothing is written after it', async (c) => {
    // The control: with nobody signing out, the loop writes for both rows. Without it a
    // fixture the loop skips would pass the real assertion over nothing.
    await pull(c, null);
    expect(mockDb.writes.filter((sql) => c.write.test(sql))).toHaveLength(2);

    await pull(c, c.on ?? c.write);
    expect(mockDb.signedOutAt).not.toBeNull();
    expect(mockDb.writes.slice(mockDb.signedOutAt!)).toEqual([]);
  });
});

describe('every write loop in a pull is fenced per row (CUL-2947)', () => {
  const source = readFileSync(join(__dirname, 'sync.ts'), 'utf8').split('\n');

  /**
   * Each `for` loop that writes locally inside a function handed `stale`, plus any loop in
   * the file that INSERTS, whoever owns it: a pull is the only thing that inserts per row,
   * and the two catalog caches were pulls in functions that never took `stale`. The push
   * drains' loops only UPDATE rows that exist, which an emptied table does not have.
   */
  function writeLoops(): { line: number; fn: string; body: string[] }[] {
    const loops: { line: number; fn: string; body: string[] }[] = [];
    let fn: string | null = null;
    let handedStale = false;
    for (let i = 0; i < source.length; i += 1) {
      const header = /^(?:export )?(?:async )?function (\w+)/.exec(source[i]);
      if (header) {
        // The signature may wrap; `stale` is always in its first three lines.
        fn = header[1];
        handedStale = /stale: \(\) => boolean/.test(source.slice(i, i + 3).join(' '));
      }
      const loop = /^(\s*)for \(.*\{\s*$/.exec(source[i]);
      if (!fn || !loop) continue;
      let end = i + 1;
      while (end < source.length && !source[end].startsWith(`${loop[1]}}`)) end += 1;
      const body = source.slice(i + 1, end);
      if (!body.some((l) => l.includes('db.runAsync('))) continue;
      if (handedStale || body.some((l) => /\bINSERT (OR \w+ )?INTO\b/.test(l))) loops.push({ line: i + 1, fn, body });
    }
    return loops;
  }

  /**
   * The lines of a loop body where a write is issued with an await since the last
   * `stale()` check: the window a wipe can land in.
   */
  function unfencedWrites(body: string[]): string[] {
    const open: string[] = [];
    let fenced = false;
    for (const raw of body) {
      const l = raw.trim();
      if (l.startsWith('//')) continue;
      if (/\bstale\(\)/.test(l)) {
        fenced = true;
      } else if (l.includes('db.runAsync(')) {
        if (!fenced) open.push(l);
        fenced = false; // the write's own await ends the fence
      } else if (/\bawait\b/.test(l)) {
        fenced = false;
      }
    }
    return open;
  }

  it('finds the loops it is meant to guard', () => {
    // A floor, so a refactor that hides the loops from the scan reds here, not nowhere.
    expect(writeLoops().length).toBeGreaterThanOrEqual(29);
  });

  it('no loop issues a write with an await since its last stale() check', () => {
    const open = writeLoops()
      .map((loop) => ({ where: `${loop.fn} (sync.ts:${loop.line})`, writes: unfencedWrites(loop.body) }))
      .filter((loop) => loop.writes.length > 0);
    expect(open).toEqual([]);
  });

  it('covers the two catalog caches, which take no stale parameter', () => {
    const owners = new Set(writeLoops().map((loop) => loop.fn));
    expect(owners).toContain('refreshFoodCache');
    expect(owners).toContain('refreshMedicationCache');
  });

  // The fence is only as early as its starting point. An epoch read after the first await
  // takes a sign-out that landed during that await as "now", and the whole pull then writes
  // with a fence that never trips (rls-privacy-reviewer, pass 2).
  it.each(['hydrateFromCloud', 'refreshFoodCache', 'refreshMedicationCache'])(
    '%s reads the sign-out epoch before its first await',
    (name) => {
      const start = source.findIndex((l) => l.startsWith(`export async function ${name}(`));
      expect(start).toBeGreaterThanOrEqual(0);
      const end = source.findIndex((l, i) => i > start && l === '}');
      const code = source.slice(start + 1, end).filter((l) => !l.trim().startsWith('//'));
      const epochAt = code.findIndex((l) => l.includes('const epoch = currentSignOutEpoch();'));
      const firstAwait = code.findIndex((l) => /\bawait\b/.test(l));
      expect(epochAt).toBeGreaterThanOrEqual(0);
      expect(firstAwait).toBeGreaterThan(epochAt);
    },
  );

  it('the scan sees an unfenced loop, and one fenced only before a read', () => {
    expect(unfencedWrites(['await db.runAsync(`INSERT`, []);'])).toHaveLength(1);
    expect(unfencedWrites([
      'if (stale()) break;',
      'const local = await db.getFirstAsync(`SELECT`);',
      'await db.runAsync(`INSERT`, []);',
    ])).toHaveLength(1);
    expect(unfencedWrites([
      'if (stale()) break;',
      'await db.runAsync(`UPDATE`, []);',
      'await db.runAsync(`INSERT`, []);',
    ])).toHaveLength(1);
    expect(unfencedWrites(['if (stale()) break;', 'await db.runAsync(`INSERT`, []);'])).toEqual([]);
  });
});
