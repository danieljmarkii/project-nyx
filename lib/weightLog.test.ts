// The one save for a weight, and its Undo, over a REAL database (node:sqlite on the app's own
// schema): weight log spec §7 criteria 7 and 9 (CUL-3352). The claims are about what the
// RECORD and the profile weight hold afterwards, so the reads, the soft delete and the
// reversal are the shipped ones; only the network and the screens' own edges are stubbed.

const { DatabaseSync } = require('node:sqlite');

interface RawDb {
  exec(sql: string): void;
  prepare(sql: string): {
    run(...params: unknown[]): { changes: number };
    all(...params: unknown[]): Record<string, unknown>[];
    get(...params: unknown[]): Record<string, unknown> | undefined;
  };
}
let mockDb: RawDb;
let mockFailInsert = false;
const mockAdapter = {
  runAsync: async (sql: string, params: unknown[] = []) => {
    if (mockFailInsert && /INSERT INTO weight_checks/.test(sql)) throw new Error('disk full');
    return mockDb.prepare(sql).run(...params);
  },
  getAllAsync: async (sql: string, params: unknown[] = []) => mockDb.prepare(sql).all(...params),
  getFirstAsync: async (sql: string, params: unknown[] = []) => mockDb.prepare(sql).get(...params) ?? null,
  withTransactionAsync: async (task: () => Promise<void>) => {
    mockDb.exec('BEGIN');
    try { await task(); mockDb.exec('COMMIT'); } catch (e) { mockDb.exec('ROLLBACK'); throw e; }
  },
};
jest.mock('expo-sqlite', () => ({ openDatabaseSync: () => mockAdapter }));

// `pets` on the server: one row, its writes applied as PostgREST would, filters included.
const mockServer = { weight_kg: null as number | null };
// Holds the NEXT write only: holding every write would let a later one keep its place in line
// by luck, and the order between them is the claim.
let mockHold: Promise<void> | null = null;
const mockTakeHold = () => { const held = mockHold ?? Promise.resolve(); mockHold = null; return held; };
// A phone that cannot reach the server: every write answers with an error and changes nothing.
let mockOffline = false;
let mockSignedIn = true;
jest.mock('./supabase', () => ({
  supabase: {
    auth: { getSession: async () => ({ data: { session: mockSignedIn ? {} : null } }) },
    from: () => ({
      update: (patch: { weight_kg: number | null }) => {
        let gate: (kg: number | null) => boolean = () => true;
        let givenUp: Promise<{ error: { message: string } }> = new Promise(() => {});
        const query = {
          // A request given up never reaches the row.
          abortSignal: (signal: AbortSignal) => {
            givenUp = new Promise((r) => signal.addEventListener('abort', () => {
              gate = () => false;
              r({ error: { message: 'aborted' } });
            }));
            return query;
          },
          eq: () => query,
          in: (_column: string, kgs: number[]) => { gate = (kg) => kg != null && kgs.includes(kg); return query; },
          // `weight_kg.is.null,weight_kg.in.(4.2,3.67)`
          or: (filter: string) => {
            const kgs = /^weight_kg\.is\.null,weight_kg\.in\.\(([\d.,]*)\)$/.exec(filter)![1].split(',').map(Number);
            gate = (kg) => kg == null || kgs.includes(kg);
            return query;
          },
          then: (ok: (r: { error: { message: string } | null }) => unknown, no?: (e: unknown) => unknown) => {
            const offline = mockOffline;
            return Promise.race([givenUp, mockTakeHold().then(() => {
              if (offline) return { error: { message: 'offline' } };
              if (mockSignedIn && gate(mockServer.weight_kg)) mockServer.weight_kg = patch.weight_kg;
              return { error: null };
            })]).then(ok, no);
          },
        };
        return query;
      },
    }),
  },
}));
jest.mock('./sync', () => ({
  syncPendingEvents: jest.fn(async () => {}),
  syncPendingWeightChecks: jest.fn(async () => {}),
  syncPendingAttachments: jest.fn(async () => {}),
}));
jest.mock('./signal', () => ({ triggerSignalRegenDebounced: jest.fn() }));
jest.mock('./attachments', () => ({ queueRemovedLogPhotosForPurge: jest.fn(async () => {}) }));
jest.mock('./haptics', () => ({
  commitRoutine: jest.fn(), commitSymptom: jest.fn(), selectChip: jest.fn(), destructiveConfirm: jest.fn(),
}));
jest.mock('./incidentFloorQueue', () => ({ writeOwingFloorCheck: (_id: string, write: () => Promise<unknown>) => write() }));
jest.mock('./trialContaminant', () => ({ forgetFlagsSpentByEvent: jest.fn(async () => {}), forgetFlaggedFoodInTrial: jest.fn() }));

import { BASE_SCHEMA_SQL, applyColumnUpgrades } from './localSchema';
import { supabase } from './supabase';
import { reverseLoggedEvent } from './undoLog';
import {
  computeWeightTrend, freeWeighInInstantForEdit, getLatestWeightKg, getWeightHistory, getWeightReadingCount, getWeightReadings,
  isLatestWeighIn, sendOwedProfileWeights,
  showOwedProfileWeights, SNAPSHOT_WAIT_MS,
  updateWeightCheck, writeTypedProfileWeight,
} from './weight';
import { saveWeight } from './weightLog';
import { useEventStore } from '../store/eventStore';
import { useMomentStore } from '../store/momentStore';
import { usePetStore } from '../store/petStore';
import { useRecordChangeStore } from '../store/recordChangeStore';

const settle = () => new Promise((r) => setTimeout(r, 0));
const profileKg = (id = 'nyx') => usePetStore.getState().pets.find((p) => p.id === id)?.weight_kg;
const readings = () => mockDb.prepare(
  `SELECT wc.weight_kg AS kg, wc.source, wc.source_basis, e.occurred_at, e.occurred_at_source, e.pet_id
     FROM weight_checks wc JOIN events e ON e.id = wc.event_id WHERE e.deleted_at IS NULL ORDER BY e.occurred_at`,
).all();

const NOV_14 = new Date(2026, 10, 14, 19, 30);
const JUN_15 = new Date(2026, 5, 15, 9, 0);
const DEC_1 = new Date(2026, 11, 1, 8, 0);
const save = (weightKg: number, occurredAt: Date, over: Partial<Parameters<typeof saveWeight>[0]> = {}) =>
  saveWeight({ petId: 'nyx', weightKg, occurredAt, occurredAtSource: 'manual', ...over });

function seedProfile(kg: number | null) {
  const pets = [{ id: 'nyx', name: 'Nyx', weight_kg: kg }, { id: 'mochi', name: 'Mochi', weight_kg: 5 }];
  usePetStore.setState({ pets: pets as never, activePet: pets[0] as never });
  mockServer.weight_kg = kg;
}

beforeEach(async () => {
  mockDb = new DatabaseSync(':memory:');
  mockDb.exec(BASE_SCHEMA_SQL);
  await applyColumnUpgrades(async (sql) => mockDb.exec(sql));
  mockFailInsert = false;
  mockHold = null;
  mockOffline = false;
  mockSignedIn = true;
  seedProfile(4.2);
  useMomentStore.setState({ visible: false, payload: null, removed: false });
  jest.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  useMomentStore.getState().hide();
  jest.restoreAllMocks();
});

describe('the save', () => {
  it('writes one home scale reading as the owner gave it, moves the profile weight, and tells the cards', async () => {
    const before = useRecordChangeStore.getState().version;
    const saved = await save(3.67, NOV_14);
    await settle();
    expect(readings()).toEqual([{
      kg: 3.67, source: 'home_scale', source_basis: 'entry', pet_id: 'nyx',
      occurred_at: NOV_14.toISOString(), occurred_at_source: 'manual',
    }]);
    expect(saved).toMatchObject({ petId: 'nyx', weightKg: 3.67, previousSnapshotKg: 4.2 });
    expect(profileKg()).toBe(3.67);
    expect(mockServer.weight_kg).toBe(3.67);
    expect(useRecordChangeStore.getState().version).toBe(before + 1);
  });

  it('a weight dated back lands on its day and leaves the profile at the newest reading', async () => {
    await save(3.67, NOV_14);
    await save(4.4, JUN_15);
    await settle();
    expect(readings().map((r) => r.kg)).toEqual([4.4, 3.67]);
    expect(profileKg()).toBe(3.67);
    expect(mockServer.weight_kg).toBe(3.67);
  });

  it('writes for the pet it was given, whichever is selected', async () => {
    await save(5.2, NOV_14, { petId: 'mochi' });
    await settle();
    expect(readings()[0].pet_id).toBe('mochi');
    expect(profileKg('mochi')).toBe(5.2);
    expect(profileKg('nyx')).toBe(4.2);
  });

  // Two weights at one *At the vet*: a tie would let the first, wrong one stand.
  it('at an instant already taken, the later entry sorts last and wins', async () => {
    await save(4.4, NOV_14);
    await save(3.72, NOV_14);
    const third = await save(3.73, NOV_14);
    await settle();
    expect(readings().map((r) => r.kg)).toEqual([4.4, 3.72, 3.73]);
    expect(Date.parse(third.occurredAtIso) - NOV_14.getTime()).toBe(2000);
    expect(profileKg()).toBe(3.73);
    // Once synced, the rows come back in PostgREST's spelling, and the report, Ask and the
    // cards sort that text with localeCompare: the corrected weight must still be the latest.
    for (const { occurred_at } of readings()) {
      const synced = String(occurred_at).replace(/\.000Z$/, '+00:00').replace(/Z$/, '+00:00');
      mockDb.prepare('UPDATE events SET occurred_at = ? WHERE occurred_at = ?').run(synced, occurred_at);
    }
    expect(readings().map((r) => String(r.occurred_at)).sort((a, b) => a.localeCompare(b)))
      .toEqual(readings().map((r) => r.occurred_at));
    expect(computeWeightTrend(await getWeightHistory('nyx')).latestLbs).toBe(8.2);
    // Another pet's reading, or an undone one, takes no instant.
    expect((await save(5, NOV_14, { petId: 'mochi' })).occurredAtIso).toBe(NOV_14.toISOString());
  });

  it('a correction lands last in its minute, whatever was removed or logged on the clock there (CUL-3378)', async () => {
    const first = await save(4.5, NOV_14);
    await save(4.4, NOV_14);
    mockDb.prepare('UPDATE events SET deleted_at = ? WHERE id = ?').run('2026-11-15T00:00:00Z', first.eventId);
    await save(3.72, NOV_14); // the first instant is free again
    await settle();
    expect((await getWeightReadings('nyx'))[0].weightKg).toBe(3.72);
    expect(profileKg()).toBe(3.72);
    await save(4.4, new Date(NOV_14.getTime() + 42_000), { occurredAtSource: 'now' });
    await save(3.7, NOV_14);
    expect((await getWeightReadings('nyx'))[0].weightKg).toBe(3.7);
  });

  // CUL-3378: a weigh-in's time edited onto another's.
  describe('an edit onto an instant already taken', () => {
    const at = (id: string, iso: string) => mockDb.prepare('UPDATE events SET occurred_at = ? WHERE id = ?').run(iso, id);
    const made = (id: string, iso: string) => mockDb.prepare('UPDATE events SET created_at = ? WHERE id = ?').run(iso, id);
    const edit = async (id: string, to: Date) => at(id, (await freeWeighInInstantForEdit(id, to)).toISOString());
    const latest = async () => ({
      trend: computeWeightTrend(await getWeightHistory('nyx')).latestLbs,
      list: (await getWeightReadings('nyx'))[0].weightKg,
    });
    let wrong: string;
    let right: string;
    beforeEach(async () => {
      wrong = (await save(4.4, JUN_15)).eventId;
      right = (await save(3.72, NOV_14)).eventId;
      made(wrong, '2026-11-14T20:00:00.000Z');
      made(right, '2026-11-14T20:01:00+00:00');
    });

    it('the newer entry steps a second past the older one', async () => {
      at(wrong, DEC_1.toISOString().replace('.000Z', '+00:00')); // as it reads once synced
      expect((await freeWeighInInstantForEdit(right, DEC_1)).getTime()).toBe(DEC_1.getTime() + 1000);
      await edit(right, DEC_1);
      expect(await latest()).toEqual({ trend: 8.2, list: 3.72 });
    });

    it('the older entry stays on the tie, so its correction is still the latest', async () => {
      await edit(wrong, NOV_14);
      expect(readings().map((r) => r.occurred_at)).toEqual([NOV_14.toISOString(), NOV_14.toISOString()]);
      expect(await latest()).toEqual({ trend: 8.2, list: 3.72 });
    });

    it('between an older and a newer entry it passes neither', async () => {
      const middle = (await save(4, DEC_1)).eventId;
      made(middle, '2026-11-14T20:00:30.000Z');
      at(wrong, NOV_14.toISOString());
      at(right, new Date(NOV_14.getTime() + 1000).toISOString());
      expect(await freeWeighInInstantForEdit(middle, NOV_14)).toEqual(NOV_14);
      await edit(middle, NOV_14);
      expect((await getWeightReadings('nyx')).map((r) => r.weightKg)).toEqual([3.72, 4, 4.4]);
    });

    // Adversarial pass 1: a step that looked only at whole seconds landed the old number after
    // a correction half a second on, and the report lost its weight loss flag.
    it('never passes a newer entry between two seconds', async () => {
      const middle = (await save(4, DEC_1)).eventId;
      made(middle, '2026-11-14T20:00:30.000Z');
      at(wrong, NOV_14.toISOString());
      at(right, new Date(NOV_14.getTime() + 500).toISOString());
      await edit(middle, NOV_14);
      expect((await getWeightReadings('nyx')).map((r) => r.weightKg)).toEqual([3.72, 4, 4.4]);
    });

    it('never steps into the next minute, past a newer entry there', async () => {
      const middle = (await save(4, DEC_1)).eventId;
      made(middle, '2026-11-14T20:00:30.000Z');
      at(wrong, new Date(NOV_14.getTime() + 59_500).toISOString());
      at(right, new Date(NOV_14.getTime() + 60_000).toISOString());
      await edit(middle, NOV_14);
      expect((await getWeightReadings('nyx')).map((r) => r.weightKg)).toEqual([3.72, 4, 4.4]);
    });

    // A minute an earlier build already left out of order: the oldest number must not end up last.
    it('is not pulled back behind an older entry to stay before a newer one', async () => {
      const newest = (await save(3.73, DEC_1)).eventId;
      made(newest, '2026-11-14T20:02:00.000Z');
      at(wrong, new Date(NOV_14.getTime() + 30_000).toISOString());
      at(newest, new Date(NOV_14.getTime() + 10_000).toISOString());
      await edit(right, new Date(NOV_14.getTime() + 42_000));
      expect((await getWeightReadings('nyx'))[0].weightKg).toBe(3.72);
    });

    it('a new entry never steps over a reading in the next minute', async () => {
      at(wrong, new Date(DEC_1.getTime() + 59_500).toISOString());
      at(right, new Date(DEC_1.getTime() + 60_000).toISOString());
      made(wrong, '2026-11-01T00:00:00.000Z');
      await save(4.41, DEC_1);
      expect((await getWeightReadings('nyx')).map((r) => r.weightKg)).toEqual([3.72, 4.41, 4.4]);
    });

    it('the older entry never lands later in the minute than its correction', async () => {
      await edit(wrong, new Date(NOV_14.getTime() + 42_000));
      expect(await latest()).toEqual({ trend: 8.2, list: 3.72 });
      // The next minute is another reading, and stays where it was put.
      const next = new Date(NOV_14.getTime() + 60_000);
      expect(await freeWeighInInstantForEdit(wrong, next)).toEqual(next);
    });

    it('a free instant, its own, another pet\'s and a removed one are not stepped off', async () => {
      const other = (await save(5, DEC_1, { petId: 'mochi' })).eventId;
      expect(await freeWeighInInstantForEdit(right, NOV_14)).toEqual(NOV_14);
      expect(await freeWeighInInstantForEdit(right, DEC_1)).toEqual(DEC_1);
      expect(await freeWeighInInstantForEdit(other, NOV_14)).toEqual(NOV_14);
      mockDb.prepare('UPDATE events SET deleted_at = ? WHERE id = ?').run('2026-11-15T00:00:00Z', wrong);
      expect(await freeWeighInInstantForEdit(right, JUN_15)).toEqual(JUN_15);
    });
  });

  it('is done once it is on the phone, however slow the network is', async () => {
    let answer: () => void = () => {};
    mockHold = new Promise((r) => { answer = r; });
    await expect(save(3.67, NOV_14)).resolves.toMatchObject({ weightKg: 3.67 });
    expect(profileKg()).toBe(3.67);
    expect(mockServer.weight_kg).toBe(4.2);
    answer();
    await settle();
    expect(mockServer.weight_kg).toBe(3.67);
  });

  it('rejects only when nothing was written, and then moves nothing', async () => {
    mockFailInsert = true;
    await expect(save(3.67, NOV_14)).rejects.toThrow('disk full');
    expect(mockDb.prepare('SELECT COUNT(*) AS n FROM events').get()).toEqual({ n: 0 });
    expect(profileKg()).toBe(4.2);
  });

  it('a throw after the write is still a save', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    const prepend = useEventStore.getState().prependEvent;
    useEventStore.setState({ prependEvent: () => { throw new Error('row'); } });
    await expect(save(3.67, NOV_14)).resolves.toMatchObject({ weightKg: 3.67 });
    useEventStore.setState({ prependEvent: prepend });
    expect(readings()).toHaveLength(1);
  });
});

// Criterion 9, from each register's own Undo: the sheet's beat, and the full screen's card.
describe.each(['sheet', 'full screen'] as const)('Undo from the %s', (surface) => {
  async function saveAndUndo(kg: number, at: Date, whileSaved?: () => Promise<void>) {
    const saved = await save(kg, at);
    await whileSaved?.();
    const common = {
      tone: 'calm' as const, eventId: saved.eventId, occurredAt: saved.occurredAtIso,
      previousSnapshotKg: saved.previousSnapshotKg, snapshotWrittenKg: saved.snapshotWrittenKg,
    };
    if (surface === 'sheet') useMomentStore.getState().showSheetBeat({ ...common, hasDoor: true });
    else useMomentStore.getState().showNamed({ ...common, petId: saved.petId, record: { kind: 'weight', weightKg: kg } });
    expect(await useMomentStore.getState().undo(saved.eventId)).toBe('removed');
  }

  it.each([[4.2], [null]])('a first weigh-in gives back the profile weight it replaced: %p', async (before) => {
    seedProfile(before);
    await saveAndUndo(36.7, NOV_14, async () => {
      await settle();
      expect(profileKg()).toBe(36.7);
      expect(mockServer.weight_kg).toBe(36.7);
    });
    await settle();
    expect(readings()).toHaveLength(0);
    expect(profileKg()).toBe(before);
    expect(mockServer.weight_kg).toBe(before);
  });

  it('a later one goes back to the reading before it; one dated back moves nothing', async () => {
    await save(3.67, NOV_14);
    await saveAndUndo(37, DEC_1);
    await settle();
    expect(profileKg()).toBe(3.67);
    expect(mockServer.weight_kg).toBe(3.67);
    await saveAndUndo(4.4, JUN_15);
    await settle();
    expect(readings().map((r) => r.kg)).toEqual([3.67]);
    expect(profileKg()).toBe(3.67);
    expect(mockServer.weight_kg).toBe(3.67);
  });

  it.each([
    ['newer', 36.7, DEC_1], ['dated back', 36.7, JUN_15],
    ['newer, the same number', 4, DEC_1], ['dated back, the same number', 4, JUN_15],
  ])('a weight typed in Edit profile since the last weigh-in comes back too: %s', async (_name, kg, at) => {
    await save(3.67, NOV_14);
    await settle();
    usePetStore.getState().patchPetById('nyx', { weight_kg: 4 });
    mockServer.weight_kg = 4;
    await saveAndUndo(kg, at);
    await settle();
    expect(profileKg()).toBe(4);
    expect(mockServer.weight_kg).toBe(4);
  });

  it('a stale copy of an older reading does not: the latest reading answers', async () => {
    await save(4.4, JUN_15);
    await save(3.67, NOV_14);
    await settle();
    usePetStore.getState().patchPetById('nyx', { weight_kg: 4.4 });
    await saveAndUndo(36.7, DEC_1);
    await settle();
    expect(profileKg()).toBe(3.67);
    expect(mockServer.weight_kg).toBe(3.67);
  });

  it('beats its own save to the network: the undone number never lands last', async () => {
    let release: () => void = () => {};
    mockHold = new Promise((r) => { release = r; });
    await saveAndUndo(36.7, NOV_14);
    expect(profileKg()).toBe(4.2);
    release();
    await settle();
    expect(mockServer.weight_kg).toBe(4.2);
  });
});

// CUL-3379. A number the owner typed in Edit profile stays until a newer weigh-in replaces it,
// whichever write is late, fails or is retried.
describe('a typed profile weight', () => {
  /** Edit profile's Save, as `EditPetModal` makes it. */
  const typeInProfile = async (kg: number | null) => {
    const { error, newerWeighIn } = await writeTypedProfileWeight('nyx', () => supabase.from('pets').update({ weight_kg: kg }).eq('id', 'nyx'));
    if (!error && !newerWeighIn) usePetStore.getState().patchPetById('nyx', { weight_kg: kg });
  };
  /** The app closed and opened: the phone's pets come from the server again. */
  const restart = async () => {
    usePetStore.getState().patchPetById('nyx', { weight_kg: mockServer.weight_kg });
    await showOwedProfileWeights(); // As `usePet` does once the pets load.
  };
  const owed = () => mockDb.prepare("SELECT * FROM sync_watermarks").all().length;
  const undo = (s: Awaited<ReturnType<typeof save>>) => reverseLoggedEvent(s.eventId, {
    restoreWeightSnapshotToKg: s.previousSnapshotKg,
    ...(s.snapshotWrittenKg !== undefined ? { weightSnapshotWrittenKg: s.snapshotWrittenKg } : {}),
  });
  /** An edit as the screen makes it: the time first, then the number and the profile. */
  async function edit(eventId: string, kg: number, from: Date, to: Date = from) {
    mockDb.prepare('UPDATE events SET occurred_at = ? WHERE id = ?').run(to.toISOString(), eventId);
    const res = await updateWeightCheck(eventId, kg, from.toISOString());
    if (res?.snapshotKg != null) usePetStore.getState().patchPetById('nyx', { weight_kg: res.snapshotKg });
  }
  const expectProfile = async (kg: number | null) => {
    await settle();
    expect([profileKg(), mockServer.weight_kg]).toEqual([kg, kg]);
  };

  it('stays when an older weigh-in is logged, and when that is undone', async () => {
    await save(3.67, NOV_14);
    await typeInProfile(4);
    const older = await save(4.4, JUN_15);
    await expectProfile(4);
    await undo(older);
    await expectProfile(4);
  });

  it('is replaced by a newer weigh-in', async () => {
    await save(3.67, NOV_14);
    await typeInProfile(4);
    await save(3.5, DEC_1);
    await expectProfile(3.5);
  });

  it('cleared on purpose, stays clear when an older weigh-in is logged', async () => {
    await save(3.67, NOV_14);
    await typeInProfile(null);
    await save(4.4, JUN_15);
    await expectProfile(null);
  });

  it('stays when a weigh-in is corrected; a copy of that weigh-in follows it', async () => {
    const reading = await save(3.67, NOV_14);
    await edit(reading.eventId, 3.6, NOV_14);
    await expectProfile(3.6);
    await typeInProfile(4);
    await edit(reading.eventId, 3.5, NOV_14);
    await expectProfile(4);
  });

  // CUL-3380: stored before weigh-ins were placed in their minute, so an older entry sits later in it.
  it('stays when the entry that counts in its minute is corrected', async () => {
    const wrong = await save(4.4, NOV_14);
    const right = await save(3.72, NOV_14);
    mockDb.prepare('UPDATE events SET occurred_at = ?, created_at = ? WHERE id = ?')
      .run(new Date(NOV_14.getTime() + 42_000).toISOString(), '2026-11-14T00:00:00.000Z', wrong.eventId);
    mockDb.prepare('UPDATE events SET occurred_at = ?, created_at = ? WHERE id = ?')
      .run(NOV_14.toISOString(), '2026-11-14T00:01:00.000Z', right.eventId);
    expect(await getLatestWeightKg('nyx')).toBe(3.72);
    expect(await isLatestWeighIn('nyx', right.eventId)).toBe(true);
    // The trend drops the replaced one, oldest first; the history list and its count keep it.
    await save(3.9, JUN_15);
    expect((await getWeightHistory('nyx')).map((r) => r.weightKg)).toEqual([3.9, 3.72]);
    expect(await getWeightReadings('nyx')).toHaveLength(3);
    expect(await getWeightReadingCount('nyx')).toBe(3);

    await typeInProfile(4);
    await edit(right.eventId, 3.7, NOV_14); // a number corrected, not a newer weigh-in
    await expectProfile(4);
    // The replaced one was not the newest, so moving it on past the other makes it a newer one.
    await edit(wrong.eventId, 3.6, new Date(NOV_14.getTime() + 42_000), DEC_1);
    await expectProfile(3.6);
  });

  it('stays when a number is corrected before a later weigh-in\'s value has reached this phone', async () => {
    const first = await save(4.4, JUN_15);
    const later = await save(3.72, NOV_14);
    mockDb.prepare('DELETE FROM weight_checks WHERE event_id = ?').run(later.eventId);
    await typeInProfile(4);
    await edit(first.eventId, 4.3, JUN_15);
    await expectProfile(4);
    await edit(first.eventId, 4.3, JUN_15, new Date(JUN_15.getTime() + 1000));
    await expectProfile(4);
  });

  it('is replaced by a weigh-in whose date is put right to the newest', async () => {
    await save(3.67, NOV_14);
    await typeInProfile(4);
    const misdated = await save(3.5, JUN_15);
    await expectProfile(4);
    await edit(misdated.eventId, 3.5, JUN_15, DEC_1);
    await expectProfile(3.5);
  });

  it('typed after a weigh-in the server never heard about, it is not written over by the retry', async () => {
    mockOffline = true;
    await save(3.67, NOV_14);
    await settle();
    mockOffline = false;
    await typeInProfile(4);
    await sendOwedProfileWeights();
    await expectProfile(4);
    expect(owed()).toBe(0);
  });

  it('takes its turn behind a weigh-in still being sent', async () => {
    let release: () => void = () => {};
    mockHold = new Promise((r) => { release = r; });
    await save(3.67, NOV_14);
    await settle();
    const typed = typeInProfile(4);
    await settle();
    expect(mockServer.weight_kg).toBe(4.2);
    release();
    await typed;
    await expectProfile(4);
  });

  it('a newer weigh-in logged while the typed number is being sent replaces it', async () => {
    mockOffline = true;
    await save(3.67, NOV_14);
    await settle();
    mockOffline = false;
    let release: () => void = () => {};
    mockHold = new Promise((r) => { release = r; });
    const typed = typeInProfile(4);
    await settle();
    await save(3.5, DEC_1);
    release();
    await typed;
    await expectProfile(3.5);
  });

  it('a newer weigh-in logged while the typed number waits its turn replaces it', async () => {
    let release: () => void = () => {};
    mockHold = new Promise((r) => { release = r; });
    await save(3.67, NOV_14);
    await settle();
    const typed = typeInProfile(4);
    await save(3.5, DEC_1);
    release();
    await typed;
    await expectProfile(3.5);
  });

  it('a stalled weigh-in is given up, never landed over the number typed after it', async () => {
    jest.useFakeTimers();
    try {
      let release: () => void = () => {};
      mockHold = new Promise((r) => { release = r; });
      await save(3.67, NOV_14);
      await jest.advanceTimersByTimeAsync(0);
      const typed = typeInProfile(4);
      await jest.advanceTimersByTimeAsync(SNAPSHOT_WAIT_MS - 1);
      expect(mockServer.weight_kg).toBe(4.2);
      await jest.advanceTimersByTimeAsync(1);
      await typed;
      release();
      await jest.advanceTimersByTimeAsync(0);
      await sendOwedProfileWeights();
      expect([profileKg(), mockServer.weight_kg]).toEqual([4, 4]);
    } finally {
      jest.useRealTimers();
    }
  });

  it('a failed Edit profile save cancels nothing', async () => {
    mockOffline = true;
    await save(3.67, NOV_14);
    await typeInProfile(4);
    mockOffline = false;
    await sendOwedProfileWeights();
    await expectProfile(3.67);
  });

  describe('and the writes a phone with no signal still owes', () => {
    it('a weigh-in reaches the profile at the next sync, a restart between or not', async () => {
      mockOffline = true;
      await save(3.67, NOV_14);
      await settle();
      await restart();
      expect([profileKg(), mockServer.weight_kg]).toEqual([3.67, 4.2]);
      mockOffline = false;
      await sendOwedProfileWeights();
      await expectProfile(3.67);
      expect(owed()).toBe(0);
    });

    it.each([[4.2], [null]])('an undone first weigh-in gives back %p, never a blank it was not', async (before) => {
      seedProfile(before);
      const first = await save(36.7, NOV_14);
      await settle();
      expect(mockServer.weight_kg).toBe(36.7);
      mockOffline = true;
      await undo(first);
      await settle();
      mockOffline = false;
      await sendOwedProfileWeights();
      await expectProfile(before);
      expect(owed()).toBe(0);
    });

    it.each([[4.2], [null]])('over %p, two weigh-ins and the second undone: the first stands', async (before) => {
      seedProfile(before);
      mockOffline = true;
      await save(3.67, NOV_14);
      const wrong = await save(37, DEC_1);
      await undo(wrong);
      await settle();
      mockOffline = false;
      await sendOwedProfileWeights();
      await expectProfile(3.67);
    });

    it('a weigh-in, then its correction: the correction lands', async () => {
      mockOffline = true;
      const reading = await save(3.67, NOV_14);
      await edit(reading.eventId, 3.6, NOV_14);
      await settle();
      mockOffline = false;
      await sendOwedProfileWeights();
      await expectProfile(3.6);
    });

    it('a weigh-in removed later never clears the number the server still holds', async () => {
      mockOffline = true;
      const only = await save(3.67, NOV_14);
      await settle();
      await reverseLoggedEvent(only.eventId);
      await settle();
      mockOffline = false;
      await sendOwedProfileWeights();
      expect(mockServer.weight_kg).toBe(4.2);
    });

    it.each([[true], [false]])('every weigh-in removed later leaves no removed number (both landed: %p)', async (landed) => {
      await save(3.67, JUN_15).then(async (june) => {
        if (!landed) { await settle(); mockOffline = true; }
        const nov = await save(56.25, NOV_14);
        await settle();
        mockOffline = true;
        await reverseLoggedEvent(nov.eventId);
        await reverseLoggedEvent(june.eventId);
      });
      await settle();
      mockOffline = false;
      await sendOwedProfileWeights();
      await expectProfile(null);
    });

    it('a mistyped weigh-in corrected, then removed: the typo does not come back', async () => {
      seedProfile(null);
      const typo = await save(36.7, NOV_14);
      await settle();
      mockOffline = true;
      await edit(typo.eventId, 3.67, NOV_14);
      await reverseLoggedEvent(typo.eventId);
      await settle();
      mockOffline = false;
      await sendOwedProfileWeights();
      await expectProfile(null);
    });

    it('nor when another weigh-in was logged between the correction and the removals', async () => {
      seedProfile(null);
      const typo = await save(36.7, NOV_14);
      await settle();
      mockOffline = true;
      await edit(typo.eventId, 3.67, NOV_14);
      const later = await save(3.5, DEC_1);
      await reverseLoggedEvent(later.eventId);
      await reverseLoggedEvent(typo.eventId);
      await settle();
      mockOffline = false;
      await sendOwedProfileWeights();
      await expectProfile(null);
    });

    it('a weigh-in equal to the number the server still holds replaces an older one still owed', async () => {
      mockOffline = true;
      await save(5, NOV_14);
      await settle();
      mockOffline = false;
      // The pets loaded and nothing has been shown or sent yet.
      usePetStore.getState().patchPetById('nyx', { weight_kg: 4.2 });
      await save(4.2, DEC_1);
      await settle();
      await sendOwedProfileWeights();
      await expectProfile(4.2);
    });

    it('after a restart, an undo goes back to the weigh-in still owed', async () => {
      mockOffline = true;
      await save(3.67, NOV_14);
      await settle();
      await restart();
      await undo(await save(36, DEC_1));
      await settle();
      mockOffline = false;
      await sendOwedProfileWeights();
      await expectProfile(3.67);
    });

    it('a typed number an undo gave back outlasts a correction and a removal', async () => {
      const older = await save(3.67, JUN_15);
      const other = await save(3.9, NOV_14);
      await typeInProfile(6);
      const wrong = await save(37, DEC_1);
      await settle();
      mockOffline = true;
      await undo(wrong);
      await edit(older.eventId, 3.6, JUN_15);
      await reverseLoggedEvent(other.eventId);
      await settle();
      mockOffline = false;
      await sendOwedProfileWeights();
      await expectProfile(6);
    });

    it('a correction to an unsent weigh-in still replaces a number this phone never saw', async () => {
      mockOffline = true;
      const reading = await save(3.67, NOV_14);
      await edit(reading.eventId, 3.6, NOV_14);
      await settle();
      mockOffline = false;
      mockServer.weight_kg = 9;
      await sendOwedProfileWeights();
      await expectProfile(3.6);
    });

    it('undone while its retry is being sent, the number does not come back', async () => {
      mockOffline = true;
      const wrong = await save(36.7, NOV_14);
      await settle();
      mockOffline = false;
      let release: () => void = () => {};
      mockHold = new Promise((r) => { release = r; });
      const retry = sendOwedProfileWeights();
      await settle();
      await undo(wrong);
      release();
      await retry;
      await expectProfile(4.2);
    });

    it('stays owed while signed out', async () => {
      mockSignedIn = false;
      await save(3.67, NOV_14);
      await settle();
      expect(owed()).toBe(1);
      mockSignedIn = true;
      await sendOwedProfileWeights();
      await expectProfile(3.67);
    });
  });
});
