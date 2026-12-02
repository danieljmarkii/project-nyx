import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  VISIT_HELD_SWITCH_STORAGE_KEY,
  clearHeldSwitches,
  forgetHeldSwitch,
  heldSwitchAction,
  heldSwitchNotice,
  holdSwitch,
  parseHeldSwitch,
  readHeldSwitch,
} from './visitHeldSwitch';

// CUL-2951, ruling (a): *Switched* held for the visit until a trial starts. What matters is
// that it survives a relaunch, that a damaged entry is dropped, that it leaves with the
// session, and which way the page goes with it.

beforeEach(async () => {
  await clearHeldSwitches();
  await AsyncStorage.clear();
});

describe('the held switch', () => {
  it('reads back what was held, per visit, and null where nothing is', async () => {
    await holdSwitch('v-1', { trialId: 't-1' });
    await holdSwitch('v-2', { trialId: 't-9' });
    expect(await readHeldSwitch('v-1')).toEqual({ trialId: 't-1' });
    expect(await readHeldSwitch('v-2')).toEqual({ trialId: 't-9' });
    expect(await readHeldSwitch('v-3')).toBeNull();
  });

  it('a hold and a forget in a row both land, in order', async () => {
    void holdSwitch('v-1', { trialId: 't-1' });
    void forgetHeldSwitch('v-1');
    void holdSwitch('v-2', { trialId: 't-2' });
    expect(await readHeldSwitch('v-1')).toBeNull();
    expect(await readHeldSwitch('v-2')).toEqual({ trialId: 't-2' });
  });

  it('keeps the 20 most recently touched visits', async () => {
    for (let i = 0; i < 22; i += 1) await holdSwitch(`v-${i}`, { trialId: `t-${i}` });
    expect(await readHeldSwitch('v-0')).toBeNull();
    expect(await readHeldSwitch('v-1')).toBeNull();
    expect(await readHeldSwitch('v-2')).not.toBeNull();
    expect(await readHeldSwitch('v-21')).not.toBeNull();
  });

  it('the sign-out wipe removes the key itself', async () => {
    await holdSwitch('v-1', { trialId: 't-1' });
    expect(await AsyncStorage.getItem(VISIT_HELD_SWITCH_STORAGE_KEY)).not.toBeNull();
    await clearHeldSwitches();
    expect(await AsyncStorage.getItem(VISIT_HELD_SWITCH_STORAGE_KEY)).toBeNull();
  });

  it('a store that is not JSON reads as nothing held, and the next write repairs it', async () => {
    await AsyncStorage.setItem(VISIT_HELD_SWITCH_STORAGE_KEY, '{not json');
    expect(await readHeldSwitch('v-1')).toBeNull();
    await holdSwitch('v-1', { trialId: 't-1' });
    expect(await readHeldSwitch('v-1')).toEqual({ trialId: 't-1' });
  });

  it('a read that throws is not an empty store: the hold does not land and no other visit is erased', async () => {
    await holdSwitch('v-1', { trialId: 't-1' });
    (AsyncStorage.getItem as jest.Mock).mockRejectedValueOnce(new Error('disk'));
    expect(await holdSwitch('v-2', { trialId: 't-2' })).toBe(false);
    expect(await readHeldSwitch('v-1')).toEqual({ trialId: 't-1' });
    expect(await readHeldSwitch('v-2')).toBeNull();
  });

  it('a write that fails says so: the hold resolves false', async () => {
    (AsyncStorage.setItem as jest.Mock).mockRejectedValueOnce(new Error('full'));
    expect(await holdSwitch('v-1', { trialId: 't-1' })).toBe(false);
    expect(await holdSwitch('v-1', { trialId: 't-1' })).toBe(true);
  });

  it('a forget over a read that throws erases nothing', async () => {
    await holdSwitch('v-1', { trialId: 't-1' });
    await holdSwitch('v-2', { trialId: 't-2' });
    (AsyncStorage.getItem as jest.Mock).mockRejectedValueOnce(new Error('disk'));
    await forgetHeldSwitch('v-1');
    expect(await readHeldSwitch('v-2')).toEqual({ trialId: 't-2' });
  });

  it.each([[null], ['t-1'], [{}], [{ trialId: '' }], [{ trialId: 4 }]])('a damaged entry %p is dropped', (value) => {
    expect(parseHeldSwitch(value)).toBeNull();
  });
});

describe('what the visit page does with it', () => {
  it('names it while the old trial runs, or while none does: no new trial has started', () => {
    expect(heldSwitchAction({ trialId: 't-1' }, 't-1')).toBe('name');
    expect(heldSwitchAction({ trialId: 't-1' }, null)).toBe('name');
  });

  it('forgets it once a different trial runs: the switch happened', () => {
    expect(heldSwitchAction({ trialId: 't-1' }, 't-2')).toBe('forget');
  });

  it('the notice names the pet, and says the old trial still runs only when it does', () => {
    expect(heldSwitchNotice('Nyx', true).body).toMatch(/Nyx’s diet.*current one keeps running/);
    expect(heldSwitchNotice('Nyx', false).body).toMatch(/No new trial is running yet/);
    expect(heldSwitchNotice('Nyx', false).body).not.toMatch(/keeps running/);
  });
});
