import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  VISIT_DAY_PLAN_STORAGE_KEY,
  clearVisitDayPlans,
  forgetDayPlan,
  parsePendingPlan,
  readDayPlan,
  rememberDayPlan,
} from './visitDayPlan';
import type { PendingTrialPlan } from './visitDaySave';

// Correct the visit row 11 (CUL-2929, CV-11.4; adversarial pass 1, B1): the choice held for
// a booking until Save. It can carry why a diet ended, so what matters is that it survives
// a relaunch intact, that a damaged entry is dropped and never half-restored, and that it
// leaves with the session.

const ENDED: PendingTrialPlan = { verdict: 'ended', trialId: 't-1', endOn: '2026-09-16', reason: 'refused' };

beforeEach(async () => {
  await clearVisitDayPlans();
  await AsyncStorage.clear();
});

describe('the held choice', () => {
  it('reads back exactly what was held, per booking, and null where nothing is', async () => {
    await rememberDayPlan('b-1', ENDED);
    await rememberDayPlan('b-2', { verdict: 'extended', trialId: 't-9', totalDays: 84, endDayKey: '2026-10-26' });
    expect(await readDayPlan('b-1')).toEqual(ENDED);
    expect(await readDayPlan('b-2')).toEqual({ verdict: 'extended', trialId: 't-9', totalDays: 84, endDayKey: '2026-10-26' });
    expect(await readDayPlan('b-3')).toBeNull();
  });

  it('the last choice replaces the one before it', async () => {
    await rememberDayPlan('b-1', ENDED);
    await rememberDayPlan('b-1', { verdict: 'keep', trialId: 't-1' });
    expect(await readDayPlan('b-1')).toEqual({ verdict: 'keep', trialId: 't-1' });
  });

  // CUL-2975: a read that throws is not an empty store. A write built on it would erase
  // every other booking's held choice, and one of those can carry why a diet ended.
  it('a read that throws is not an empty store: the write does not land and no other booking is erased', async () => {
    await rememberDayPlan('b-1', ENDED);
    await rememberDayPlan('b-2', { verdict: 'keep', trialId: 't-2' });
    const before = await AsyncStorage.getItem(VISIT_DAY_PLAN_STORAGE_KEY);
    (AsyncStorage.getItem as jest.Mock).mockRejectedValueOnce(new Error('disk'));
    await rememberDayPlan('b-3', { verdict: 'switched', trialId: 't-3' });
    expect(await AsyncStorage.getItem(VISIT_DAY_PLAN_STORAGE_KEY)).toBe(before);
    expect(await readDayPlan('b-1')).toEqual(ENDED);
    expect(await readDayPlan('b-2')).toEqual({ verdict: 'keep', trialId: 't-2' });
  });

  it('says whether a hold landed: false over a read that throws, true once it lands', async () => {
    (AsyncStorage.getItem as jest.Mock).mockRejectedValueOnce(new Error('disk'));
    expect(await rememberDayPlan('b-1', ENDED)).toBe(false);
    (AsyncStorage.setItem as jest.Mock).mockRejectedValueOnce(new Error('full'));
    expect(await rememberDayPlan('b-1', ENDED)).toBe(false);
    expect(await rememberDayPlan('b-1', ENDED)).toBe(true);
  });

  it('a forget over a read that throws erases nothing, and says it did not land', async () => {
    await rememberDayPlan('b-1', ENDED);
    await rememberDayPlan('b-2', { verdict: 'keep', trialId: 't-2' });
    const before = await AsyncStorage.getItem(VISIT_DAY_PLAN_STORAGE_KEY);
    (AsyncStorage.getItem as jest.Mock).mockRejectedValueOnce(new Error('disk'));
    // A pin on the guard, not a failing-without-it test: a read that throws used to read as
    // `{}`, where the booking is absent, so the forget returned early either way.
    expect(await forgetDayPlan('b-2')).toBe(false);
    expect(await AsyncStorage.getItem(VISIT_DAY_PLAN_STORAGE_KEY)).toBe(before);
    expect(await forgetDayPlan('b-2')).toBe(true);
    expect(await readDayPlan('b-1')).toEqual(ENDED);
    expect(await readDayPlan('b-2')).toBeNull();
  });

  it('two writes in a row both land: one read-modify-write at a time', async () => {
    void rememberDayPlan('b-1', ENDED);
    void rememberDayPlan('b-2', { verdict: 'keep', trialId: 't-2' });
    expect(await readDayPlan('b-1')).toEqual(ENDED);
    expect(await readDayPlan('b-2')).toEqual({ verdict: 'keep', trialId: 't-2' });
  });

  it('forgetting one booking leaves the others', async () => {
    await rememberDayPlan('b-1', ENDED);
    await rememberDayPlan('b-2', { verdict: 'keep', trialId: 't-2' });
    await forgetDayPlan('b-1');
    expect(await readDayPlan('b-1')).toBeNull();
    expect(await readDayPlan('b-2')).not.toBeNull();
  });

  it('keeps the 20 most recently touched bookings', async () => {
    for (let i = 0; i < 22; i += 1) await rememberDayPlan(`b-${i}`, { verdict: 'keep', trialId: `t-${i}` });
    expect(await readDayPlan('b-0')).toBeNull();
    expect(await readDayPlan('b-1')).toBeNull();
    expect(await readDayPlan('b-2')).not.toBeNull();
    expect(await readDayPlan('b-21')).not.toBeNull();
  });

  it('the sign-out wipe removes the key itself', async () => {
    await rememberDayPlan('b-1', ENDED);
    expect(await AsyncStorage.getItem(VISIT_DAY_PLAN_STORAGE_KEY)).not.toBeNull();
    await clearVisitDayPlans();
    expect(await AsyncStorage.getItem(VISIT_DAY_PLAN_STORAGE_KEY)).toBeNull();
    expect(await readDayPlan('b-1')).toBeNull();
  });

  it('a store that is not JSON reads as nothing held, and the next write repairs it', async () => {
    await AsyncStorage.setItem(VISIT_DAY_PLAN_STORAGE_KEY, '{not json');
    expect(await readDayPlan('b-1')).toBeNull();
    await rememberDayPlan('b-1', ENDED);
    expect(await readDayPlan('b-1')).toEqual(ENDED);
  });
});

describe('parsePendingPlan: a damaged entry is dropped, never half-restored', () => {
  it.each([
    ['not an object', 'ended'],
    ['no trial', { verdict: 'keep' }],
    ['an unknown verdict', { verdict: 'paused', trialId: 't' }],
    // An ending is never written without its day and its reason (CUL-1090).
    ['an ending with no reason', { verdict: 'ended', trialId: 't', endOn: '2026-09-16' }],
    ['an ending with no day', { verdict: 'ended', trialId: 't', reason: 'refused' }],
    ['an ending on a malformed day', { verdict: 'ended', trialId: 't', endOn: 'Sep 16', reason: 'refused' }],
    // The column is free text a vet reads and the report routes on: only the known tokens (pass 2).
    ['an ending with a near-miss reason', { verdict: 'ended', trialId: 't', endOn: '2026-09-16', reason: 'Refused ' }],
    ['an ending with a made-up reason', { verdict: 'ended', trialId: 't', endOn: '2026-09-16', reason: 'bored' }],
    ['an ending whose reason is an inherited key', { verdict: 'ended', trialId: 't', endOn: '2026-09-16', reason: 'toString' }],
    ['an extension with no total', { verdict: 'extended', trialId: 't' }],
    ['an extension of zero days', { verdict: 'extended', trialId: 't', totalDays: 0 }],
    ['an extension of half a day', { verdict: 'extended', trialId: 't', totalDays: 83.5 }],
  ])('%s is null', (_name, value) => {
    expect(parsePendingPlan(value)).toBeNull();
  });

  it('keeps only the fields a plan has, and drops an unreadable end day to null', () => {
    expect(parsePendingPlan({ verdict: 'keep', trialId: 't', extra: 1 })).toEqual({ verdict: 'keep', trialId: 't' });
    expect(parsePendingPlan({ verdict: 'extended', trialId: 't', totalDays: 84, endDayKey: 'soon' })).toEqual({
      verdict: 'extended', trialId: 't', totalDays: 84, endDayKey: null,
    });
    expect(parsePendingPlan(ENDED)).toEqual(ENDED);
    for (const reason of ['refused', 'cost', 'too_hard', 'vet_advised', 'symptoms_resolved', 'other', 'completed']) {
      expect(parsePendingPlan({ ...ENDED, reason })).toEqual({ ...ENDED, reason });
    }
  });
});
