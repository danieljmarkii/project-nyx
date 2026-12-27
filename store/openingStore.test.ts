import AsyncStorage from '@react-native-async-storage/async-storage';
import { OPENING_KEYS, OPENING_READ_MS } from '../lib/opening';
import { useCrashStore } from './crashStore';
import {
  __resetOpeningForTest, endOpening, noteLongPlayed, notePhotoSettled, noteSessionRetained, noteSignalAnswered,
  rememberSwitch, setOpeningWanted, startOpeningRead, useOpeningStore,
} from './openingStore';

const settle = async () => { for (let i = 0; i < 10; i += 1) await Promise.resolve(); };
/** A new process: the store as it starts, the phone's storage as it was left. */
async function relaunch(): Promise<ReturnType<typeof useOpeningStore.getState>> {
  __resetOpeningForTest();
  startOpeningRead();
  await settle();
  return useOpeningStore.getState();
}

beforeEach(async () => {
  await AsyncStorage.clear();
  __resetOpeningForTest();
});
afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

it('off until the account has said so, and then it covers the next launch, not this one', async () => {
  expect((await relaunch()).stage).toBe('over');
  rememberSwitch(true);
  expect(useOpeningStore.getState().stage).toBe('over');
  expect(await relaunch()).toMatchObject({ enabled: true, stage: 'covering', read: true });
  rememberSwitch(false);
  expect(await relaunch()).toMatchObject({ enabled: false, stage: 'over' });
});

it('the setting and the last long day survive a relaunch', async () => {
  rememberSwitch(true);
  setOpeningWanted(false);
  noteLongPlayed('2027-03-14');
  expect(await relaunch()).toMatchObject({ wanted: false, lastLongDay: '2027-03-14' });
  setOpeningWanted(true);
  expect((await relaunch()).wanted).toBe(true);
});

it('a read that is late opens the app without it, and never covers it afterwards', async () => {
  jest.useFakeTimers();
  await AsyncStorage.setItem(OPENING_KEYS.enabled, '1');
  let answer: () => void = () => {};
  const waiting = new Promise<void>((r) => { answer = r; });
  jest.spyOn(AsyncStorage, 'getItem').mockImplementation(async () => {
    await waiting;
    return '1';
  });
  startOpeningRead();
  jest.advanceTimersByTime(OPENING_READ_MS - 1);
  expect(useOpeningStore.getState().read).toBe(false);
  jest.advanceTimersByTime(1);
  expect(useOpeningStore.getState()).toMatchObject({ read: true, stage: 'over' });
  answer();
  await settle();
  expect(useOpeningStore.getState()).toMatchObject({ enabled: true, stage: 'over' });
});

it('holds a pet id only while the cover is up', () => {
  __resetOpeningForTest({ stage: 'covering' });
  notePhotoSettled('p1');
  noteSignalAnswered('p1');
  expect(useOpeningStore.getState()).toMatchObject({ photoFor: 'p1', signalFor: 'p1' });
  endOpening();
  notePhotoSettled('p1');
  expect(useOpeningStore.getState()).toMatchObject({ photoFor: null, signalFor: null });
});

it('the write that fails is said, and the choice still holds for now', async () => {
  const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  jest.spyOn(AsyncStorage, 'setItem').mockRejectedValue(new Error('full'));
  setOpeningWanted(false);
  await settle();
  expect(useOpeningStore.getState().wanted).toBe(false);
  expect(warn).toHaveBeenCalledTimes(1);
});

it('a crash ends it, even one before the cover was drawn', () => {
  __resetOpeningForTest({ read: true, enabled: true, stage: 'covering' });
  useCrashStore.setState({ crashed: true });
  expect(useOpeningStore.getState().stage).toBe('over');
  useCrashStore.setState({ crashed: false });
});

it('an offline session noted before the phone\'s memory answers is not forgotten', async () => {
  await AsyncStorage.multiSet([[OPENING_KEYS.enabled, '1']]);
  __resetOpeningForTest();
  startOpeningRead();
  noteSessionRetained();
  await settle();
  expect(useOpeningStore.getState()).toMatchObject({ stage: 'covering', retained: true });
});
