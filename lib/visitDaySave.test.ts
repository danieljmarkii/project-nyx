// Correct the visit row 11 (CUL-2929; spec §4.5, CV-11.2 and CV-11.4): *Save* on the Today
// face, driven against a REAL database built from the app's own schema constants (C-35,
// C-39). Every assertion is about what a ROW holds after Save: one visit, the draft moved,
// the trial as the chip said, and nothing written before Save or by a refused one.

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { DatabaseSync } = require('node:sqlite');

interface RawDb {
  exec(sql: string): void;
  prepare(sql: string): {
    run(...params: unknown[]): { changes: number | bigint };
    all(...params: unknown[]): Record<string, unknown>[];
    get(...params: unknown[]): Record<string, unknown> | undefined;
  };
  close(): void;
}

let mockDb: RawDb;

jest.mock('./db', () => ({
  getDb: () => ({
    runAsync: async (sql: string, params: unknown[] = []) => {
      const r = mockDb.prepare(sql).run(...(params as never[]));
      return { changes: Number(r.changes) };
    },
    getAllAsync: async (sql: string, params: unknown[] = []) => mockDb.prepare(sql).all(...(params as never[])),
    getFirstAsync: async (sql: string, params: unknown[] = []) =>
      mockDb.prepare(sql).get(...(params as never[])) ?? null,
    withTransactionAsync: async (cb: () => Promise<void>) => {
      mockDb.exec('BEGIN');
      try {
        await cb();
        mockDb.exec('COMMIT');
      } catch (e) {
        mockDb.exec('ROLLBACK');
        throw e;
      }
    },
  }),
}));

jest.mock('./sync', () => ({
  syncPendingDietTrials: jest.fn().mockResolvedValue(undefined),
  syncPendingDietTrialFoods: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('./dailyRecapOffer', () => ({
  surfaceOfferForValueMoment: jest.fn().mockResolvedValue(undefined),
}));
const mockLinkDoc = jest.fn();
jest.mock('./vetDocumentLibrary', () => ({
  linkVetDocumentVisit: (...args: unknown[]) => mockLinkDoc(...args),
}));
const mockForget = jest.fn();
jest.mock('./visitPaperwork', () => ({
  forgetPaperwork: (...args: unknown[]) => mockForget(...args),
}));
const mockForgetPlan = jest.fn();
jest.mock('./visitDayPlan', () => ({
  forgetDayPlan: (...args: unknown[]) => mockForgetPlan(...args),
}));
// The order is the claim (CUL-2951): the switch is held for the visit BEFORE the booking's
// choice is dropped, so a kill between the two leaves one of them held, never neither.
const mockOrder: string[] = [];
const mockHoldSwitch = jest.fn(async (visitId: string, _held: { trialId: string }): Promise<boolean> => {
  mockOrder.push(`hold:${visitId}`);
  return true;
});
jest.mock('./visitHeldSwitch', () => ({
  holdSwitch: (visitId: string, held: { trialId: string }) => mockHoldSwitch(visitId, held),
}));

import { BASE_SCHEMA_SQL } from './localSchema';
import { MEDICATION_SCHEMA_SQL } from './medications';
import { DIET_TRIAL_SCHEMA_SQL } from './dietTrialMirror';
import { readAppointmentById, type AppointmentDetail } from './vetVisits';
import {
  DaySaveAlreadyLogged,
  bookingVisitDay,
  WRITTEN_AT_SAVE,
  pendingPlanLine,
  planFitsTrial,
  saveVisitOnTheDay,
  type PendingTrialPlan,
} from './visitDaySave';

const PET = 'pet-nyx';
const SEEDED_AT = '2026-09-01T00:00:00.000Z';
// Local noon on the visit's day, so the day key holds in every CI timezone (C-29).
const SCHEDULED = new Date(2026, 8, 16, 12, 0, 0).toISOString();
const NOW = new Date(2026, 8, 16, 15, 4, 0);
const NOTES = '8.22 lbs. Dr Miller isn’t concerned about the weight.';

function insert(table: string, row: Record<string, unknown>): void {
  const cols = Object.keys(row);
  mockDb.prepare(`INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`)
    .run(...cols.map((c) => row[c]));
}

function seedBooking(over: Record<string, unknown> = {}): void {
  insert('vet_appointments', {
    id: 'b-1', pet_id: PET, scheduled_at: SCHEDULED, clinic_name: 'Completely Cat Clinic',
    vet_name: 'Dr Miller', reason: 'recheck', questions: null, notes_draft: 'typed in the room',
    vet_visit_id: null, cancelled_at: null, deleted_at: null, created_at: SEEDED_AT, updated_at: SEEDED_AT,
    synced: 1, ...over,
  });
}

function seedTrial(over: Record<string, unknown> = {}): void {
  insert('diet_trials', {
    id: 't-1', pet_id: PET, started_at: '2026-08-04', target_duration_days: 56, status: 'active',
    created_at: SEEDED_AT, updated_at: SEEDED_AT, synced: 1, ...over,
  });
}

const all = (table: string) => mockDb.prepare(`SELECT * FROM ${table}`).all();
const trial = () => mockDb.prepare('SELECT * FROM diet_trials WHERE id = ?').get('t-1')!;
const booking = () => mockDb.prepare('SELECT * FROM vet_appointments WHERE id = ?').get('b-1')!;

async function appointment(): Promise<AppointmentDetail> {
  const row = await readAppointmentById('b-1');
  if (!row) throw new Error('fixture booking missing');
  return row;
}

async function save(plan: PendingTrialPlan | null, paperwork: string[] = []) {
  return saveVisitOnTheDay({
    appointment: await appointment(), notes: NOTES, paperwork, plan, now: NOW, newId: () => 'v-new',
  });
}

beforeEach(() => {
  // The trial's day counter reads the clock: held on the visit's day, so the fixture is the
  // spec's (day 44 of 56) on whatever day the suite runs. Only `Date` is faked.
  jest.useFakeTimers({
    now: NOW,
    doNotFake: ['setTimeout', 'clearTimeout', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'nextTick', 'queueMicrotask'],
  });
  mockLinkDoc.mockReset().mockResolvedValue(undefined);
  mockForget.mockReset().mockResolvedValue(undefined);
  mockForgetPlan.mockReset().mockResolvedValue(undefined);
  mockHoldSwitch.mockClear();
  mockDb = new DatabaseSync(':memory:') as RawDb;
  mockDb.exec(BASE_SCHEMA_SQL);
  mockDb.exec(MEDICATION_SCHEMA_SQL);
  mockDb.exec(DIET_TRIAL_SCHEMA_SQL);
});
afterEach(() => {
  jest.useRealTimers();
  mockDb.close();
});

describe('saveVisitOnTheDay: the visit (CV-11.2)', () => {
  it('writes one visit under the booking’s pet and day, and moves the draft', async () => {
    seedBooking();
    const res = await save(null);

    expect(res).toEqual({ visitId: 'v-new', plan: { kind: 'none' }, paperworkUnlinked: 0 });
    const visits = all('vet_visits');
    expect(visits).toHaveLength(1);
    expect(visits[0]).toMatchObject({
      id: 'v-new', pet_id: PET, visited_at: '2026-09-16', clinic_name: 'Completely Cat Clinic',
      // What is on screen, not the stored draft: a keystroke the debounce held is saved.
      notes: NOTES, synced: 0,
    });
    expect(booking()).toMatchObject({ vet_visit_id: 'v-new', notes_draft: null, synced: 0 });
  });

  it('a second Save writes no second visit and says where the first is', async () => {
    seedBooking();
    const stale = await appointment();
    await save(null);

    await expect(
      saveVisitOnTheDay({ appointment: stale, notes: 'again', paperwork: [], plan: null, newId: () => 'v-two' }),
    ).rejects.toMatchObject({ name: 'DaySaveAlreadyLogged', visitId: 'v-new' });
    expect(all('vet_visits')).toHaveLength(1);
    expect(all('vet_visits')[0].notes).toBe(NOTES);
  });

  it('a Save refused as already logged writes none of the plan', async () => {
    seedBooking();
    seedTrial();
    const stale = await appointment();
    await save(null);
    const before = trial();

    await expect(
      saveVisitOnTheDay({
        appointment: stale, notes: '', paperwork: ['g-1'],
        plan: { verdict: 'ended', trialId: 't-1', endOn: '2026-09-16', reason: 'refused' },
      }),
    ).rejects.toBeInstanceOf(DaySaveAlreadyLogged);
    expect(trial()).toEqual(before);
    expect(mockLinkDoc).not.toHaveBeenCalled();
  });

  it('a booking that is gone fails the save and leaves no visit behind', async () => {
    seedBooking();
    const stale = await appointment();
    mockDb.prepare('UPDATE vet_appointments SET deleted_at = ? WHERE id = ?').run(SEEDED_AT, 'b-1');
    // The writer matches on id alone, so take the row away entirely.
    mockDb.prepare('DELETE FROM vet_appointments WHERE id = ?').run('b-1');

    const err = await saveVisitOnTheDay({ appointment: stale, notes: '', paperwork: [], plan: null }).catch((e) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err).not.toBeInstanceOf(DaySaveAlreadyLogged);
    expect(all('vet_visits')).toHaveLength(0);
  });

  it('a booking answered late keeps its own day', () => {
    const late = new Date(2026, 8, 19, 9, 0, 0);
    expect(bookingVisitDay(SCHEDULED, late)).toBe('2026-09-16');
    expect(bookingVisitDay('not a date', late)).toBe('2026-09-19');
  });
});

describe('saveVisitOnTheDay: paperwork', () => {
  it('files each group under the visit and forgets the list', async () => {
    seedBooking();
    const res = await save(null, ['g-1', 'g-2']);
    expect(mockLinkDoc.mock.calls).toEqual([['g-1', 'v-new'], ['g-2', 'v-new']]);
    expect(mockForget).toHaveBeenCalledWith('b-1');
    expect(res.paperworkUnlinked).toBe(0);
  });

  it('a link that fails is counted and never takes the visit with it', async () => {
    seedBooking();
    mockLinkDoc.mockRejectedValueOnce(new Error('disk'));
    const res = await save(null, ['g-1', 'g-2']);
    expect(res.visitId).toBe('v-new');
    expect(res.paperworkUnlinked).toBe(1);
    expect(all('vet_visits')).toHaveLength(1);
  });
});

describe('saveVisitOnTheDay: the plan writes at Save, link first (CV-11.4)', () => {
  it('Keep links the running trial and changes nothing else', async () => {
    seedBooking();
    seedTrial();
    const res = await save({ verdict: 'keep', trialId: 't-1' });
    expect(res.plan).toEqual({ kind: 'kept' });
    expect(trial()).toMatchObject({ vet_visit_id: 'v-new', status: 'active', target_duration_days: 56, ended_at: null });
  });

  it('Extended links, then moves the window as the vet’s call', async () => {
    seedBooking();
    seedTrial();
    const res = await save({ verdict: 'extended', trialId: 't-1', totalDays: 84, endDayKey: '2026-10-26' });
    expect(res.plan).toEqual({ kind: 'extended' });
    expect(trial()).toMatchObject({ vet_visit_id: 'v-new', status: 'active', target_duration_days: 84 });
  });

  it('Extended to a total the trial already holds keeps the link and reports the refusal', async () => {
    seedBooking();
    seedTrial();
    const res = await save({ verdict: 'extended', trialId: 't-1', totalDays: 56, endDayKey: null });
    expect(res.plan.kind).toBe('extend_refused');
    expect(trial()).toMatchObject({ vet_visit_id: 'v-new', target_duration_days: 56 });
  });

  it('Ended links, then ends on the day and with the reason the owner gave', async () => {
    seedBooking();
    seedTrial();
    const res = await save({ verdict: 'ended', trialId: 't-1', endOn: '2026-09-16', reason: 'refused' });
    expect(res.plan).toEqual({ kind: 'ended' });
    expect(trial()).toMatchObject({
      vet_visit_id: 'v-new', status: 'abandoned', ended_at: '2026-09-16', stopped_reason: 'refused',
    });
  });

  it('Ended over a trial already ended elsewhere leaves the first ending, reports it, and links nothing', async () => {
    seedBooking();
    seedTrial({ status: 'completed', ended_at: '2026-09-10', completed_at: '2026-09-10' });
    const before = trial();
    const res = await save({ verdict: 'ended', trialId: 't-1', endOn: '2026-09-16', reason: 'refused' });
    // The refusal carries the first ending, so the host can say the owner's reason was not saved.
    expect(res.plan).toMatchObject({ kind: 'end_refused', ownerReason: 'refused' });
    // Byte for byte: no second ending, and no link to a visit that never discussed it.
    expect(trial()).toEqual(before);
    // The visit is still the save.
    expect(all('vet_visits')).toHaveLength(1);
  });

  it('Switched links the trial and ends nothing: the setup that follows owns the ending', async () => {
    seedBooking();
    seedTrial();
    const res = await save({ verdict: 'switched', trialId: 't-1' });
    expect(res.plan).toEqual({ kind: 'switch_pending' });
    expect(trial()).toMatchObject({ vet_visit_id: 'v-new', status: 'active', ended_at: null });
  });

  it('Switched is held for the VISIT before the booking’s choice is dropped (CUL-2951)', async () => {
    seedBooking();
    seedTrial();
    mockOrder.length = 0;
    mockForgetPlan.mockImplementation(async (bookingId: string) => {
      mockOrder.push(`forget:${bookingId}`);
    });
    await save({ verdict: 'switched', trialId: 't-1' });
    expect(mockHoldSwitch).toHaveBeenCalledWith('v-new', { trialId: 't-1' });
    expect(mockOrder).toEqual(['hold:v-new', `forget:${all('vet_appointments')[0].id}`]);
  });

  it('a hold that did not land keeps the booking’s choice, so the visit page names it (adversarial pass)', async () => {
    seedBooking();
    seedTrial();
    mockHoldSwitch.mockResolvedValueOnce(false);
    const res = await save({ verdict: 'switched', trialId: 't-1' });
    expect(res.plan).toEqual({ kind: 'switch_pending' });
    expect(mockForgetPlan).not.toHaveBeenCalled();
  });

  it.each([
    ['keep', { verdict: 'keep', trialId: 't-1' }],
    ['extended', { verdict: 'extended', trialId: 't-1', totalDays: 84, endDayKey: '2026-10-26' }],
  ] as Array<[string, PendingTrialPlan]>)('%s holds no switch: Save wrote it whole', async (_name, plan) => {
    seedBooking();
    seedTrial();
    await save(plan);
    expect(mockHoldSwitch).not.toHaveBeenCalled();
  });

  it('a Switched that did not reach its trial (trial changed) holds no switch', async () => {
    seedBooking();
    seedTrial({ status: 'abandoned', ended_at: '2026-09-10' });
    const res = await save({ verdict: 'switched', trialId: 't-1' });
    expect(res.plan).toEqual({ kind: 'trial_changed' });
    expect(mockHoldSwitch).not.toHaveBeenCalled();
  });

  it('the link is first wins: a trial another visit already holds keeps that visit', async () => {
    seedBooking();
    insert('vet_visits', {
      id: 'v-old', pet_id: PET, visited_at: '2026-08-04', channel: 'in_clinic', created_at: SEEDED_AT,
      updated_at: SEEDED_AT, synced: 1,
    });
    seedTrial({ vet_visit_id: 'v-old' });
    const res = await save({ verdict: 'keep', trialId: 't-1' });
    expect(res.plan).toEqual({ kind: 'kept' });
    expect(trial().vet_visit_id).toBe('v-old');
  });

  it.each([
    ['keep', { verdict: 'keep', trialId: 't-1' }],
    ['extended', { verdict: 'extended', trialId: 't-1', totalDays: 84, endDayKey: '2026-10-26' }],
    ['switched', { verdict: 'switched', trialId: 't-1' }],
  ] as Array<[string, PendingTrialPlan]>)(
    '%s over a trial that is no longer the running one writes NOTHING and says so (adversarial pass 1)',
    async (_name, plan) => {
      seedBooking();
      // t-1 was ended on another phone and t-2 started: the chip was about t-1.
      seedTrial({ status: 'abandoned', ended_at: '2026-09-15', stopped_reason: 'vet_advised' });
      insert('diet_trials', {
        id: 't-2', pet_id: PET, started_at: '2026-09-15', target_duration_days: 56, status: 'active',
        created_at: SEEDED_AT, updated_at: SEEDED_AT, synced: 1,
      });
      const before = all('diet_trials');
      const res = await save(plan);
      expect(res.plan).toEqual({ kind: 'trial_changed' });
      // Neither the ended trial nor the new one is linked, moved or ended.
      expect(all('diet_trials')).toEqual(before);
      expect(all('vet_visits')).toHaveLength(1);
    },
  );

  it('a chip about another pet’s trial is not the running trial for this booking’s pet', async () => {
    seedBooking();
    seedTrial({ pet_id: 'pet-miso' });
    const before = trial();
    const res = await save({ verdict: 'keep', trialId: 't-1' });
    expect(res.plan).toEqual({ kind: 'trial_changed' });
    expect(trial()).toEqual(before);
  });

  it('the plan is applied before the paperwork, and the held choice is dropped once it is', async () => {
    seedBooking();
    seedTrial();
    let trialAtFirstLink: Record<string, unknown> | null = null;
    mockLinkDoc.mockImplementation(async () => {
      trialAtFirstLink ??= trial();
    });
    await save({ verdict: 'ended', trialId: 't-1', endOn: '2026-09-16', reason: 'refused' }, ['g-1']);
    expect(trialAtFirstLink).toMatchObject({ status: 'abandoned', stopped_reason: 'refused' });
    expect(mockForgetPlan).toHaveBeenCalledWith('b-1');
  });

  it('an end day outside the trial is never written, link included (adversarial pass 2)', async () => {
    seedBooking();
    seedTrial();
    const before = trial();
    // The day before the trial began (Aug 4).
    const res = await save({ verdict: 'ended', trialId: 't-1', endOn: '2026-08-03', reason: 'refused' });
    expect(res.plan).toEqual({ kind: 'not_written' });
    expect(trial()).toEqual(before);
    expect(all('vet_visits')).toHaveLength(1);
    expect(planFitsTrial({ verdict: 'ended', trialId: 't', endOn: '2026-08-04', reason: 'refused' }, '2026-08-04', NOW)).toBe(true);
    expect(planFitsTrial({ verdict: 'ended', trialId: 't', endOn: '2026-09-16', reason: 'refused' }, '2026-08-04', NOW)).toBe(true);
    expect(planFitsTrial({ verdict: 'ended', trialId: 't', endOn: '2026-08-03', reason: 'refused' }, '2026-08-04', NOW)).toBe(false);
    expect(planFitsTrial({ verdict: 'ended', trialId: 't', endOn: '2026-09-17', reason: 'refused' }, '2026-08-04', NOW)).toBe(false);
    expect(planFitsTrial({ verdict: 'keep', trialId: 't' }, '2026-08-04', NOW)).toBe(true);
  });

  it('with no chip chosen, Save leaves the trial byte for byte alone', async () => {
    seedBooking();
    seedTrial();
    const before = trial();
    await save(null);
    expect(trial()).toEqual(before);
  });
});

describe('pendingPlanLine: what Save will write, never what was written', () => {
  it('is null at rest and future tense for every verdict', () => {
    expect(pendingPlanLine(null, NOW)).toBeNull();
    expect(pendingPlanLine({ verdict: 'keep', trialId: 't' }, NOW)).toBe('Keeps going. Written when you save the visit.');
    expect(pendingPlanLine({ verdict: 'ended', trialId: 't', endOn: '2026-09-16', reason: 'refused' }, NOW))
      .toBe('Ends today. Written when you save the visit.');
    expect(pendingPlanLine({ verdict: 'ended', trialId: 't', endOn: '2026-09-15', reason: 'refused' }, NOW))
      .toBe('Ends Sep 15. Written when you save the visit.');
    expect(pendingPlanLine({ verdict: 'extended', trialId: 't', totalDays: 84, endDayKey: '2026-10-26' }, NOW))
      .toBe('Extended · ends Oct 26. Written when you save the visit.');
    expect(pendingPlanLine({ verdict: 'switched', trialId: 't' }, NOW))
      .toBe('You’ll set up the new trial right after you save the visit.');
    // No line reads as already done: the notes beside it say "Saved as you type".
    for (const plan of [{ verdict: 'keep', trialId: 't' }, { verdict: 'switched', trialId: 't' }] as PendingTrialPlan[]) {
      expect(pendingPlanLine(plan, NOW)).not.toMatch(/\bSaved\b/);
    }
    expect(WRITTEN_AT_SAVE).toMatch(/when you save/);
  });
});
