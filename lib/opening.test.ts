import AsyncStorage from '@react-native-async-storage/async-storage';
import { OPENING_KEYS, openingFor, readOpeningMemory, sentByOf, type OpeningFacts } from './opening';

const at = (h: number, m = 0, day = 14) => new Date(2027, 2, day, h, m);
const facts = (over: Partial<OpeningFacts> = {}): OpeningFacts => ({
  enabled: true,
  wanted: true,
  reducedMotion: false,
  sentBy: 'icon',
  resetting: false,
  now: at(9),
  lastLongDay: null,
  ...over,
});

describe('which opening plays', () => {
  it('long on the first open of the day, short on the second, long again tomorrow', () => {
    expect(openingFor(facts({ lastLongDay: null }))).toBe('long');
    expect(openingFor(facts({ lastLongDay: '2027-03-13' }))).toBe('long');
    expect(openingFor(facts({ lastLongDay: '2027-03-14' }))).toBe('short');
    expect(openingFor(facts({ now: at(9, 0, 15), lastLongDay: '2027-03-14' }))).toBe('long');
  });

  it.each([
    [5, 59, 'short'], [6, 0, 'long'], [21, 59, 'long'], [22, 0, 'short'], [0, 0, 'short'],
  ] as const)('at %i:%i, not yet played today, it is %s', (h, m, want) => {
    expect(openingFor(facts({ now: at(h, m) }))).toBe(want);
  });

  it('a clock change: the hour and the day are the phone\'s own, whichever way it moved', () => {
    // A phone set back a day has not played that day's; set back an hour, it has.
    expect(openingFor(facts({ now: at(9, 0, 13), lastLongDay: '2027-03-14' }))).toBe('long');
    expect(openingFor(facts({ now: at(8), lastLongDay: '2027-03-14' }))).toBe('short');
    // The morning the clocks go forward (US 2027-03-14) and back (2027-11-07).
    expect(openingFor(facts({ now: new Date(2027, 2, 14, 6, 0), lastLongDay: '2027-03-13' }))).toBe('long');
    expect(openingFor(facts({ now: new Date(2027, 10, 7, 5, 59), lastLongDay: '2027-11-06' }))).toBe('short');
  });

  it('a late or failed read of the day is the short one', () => {
    expect(openingFor(facts({ lastLongDay: undefined }))).toBe('short');
  });

  it('Reduce Motion is still, at any hour', () => {
    expect(openingFor(facts({ reducedMotion: true }))).toBe('still');
    expect(openingFor(facts({ reducedMotion: true, now: at(23), lastLongDay: undefined }))).toBe('still');
  });

  it.each<[string, Partial<OpeningFacts>]>([
    ['the switch is off', { enabled: false }],
    ['the setting is off', { wanted: false }],
    ['a notification opened the app', { sentBy: 'notification' }],
    ['a widget or a link opened the app', { sentBy: 'link' }],
    ['a password reset is under way', { resetting: true }],
  ])('nothing plays when %s, Reduce Motion or not', (_why, over) => {
    expect(openingFor(facts(over))).toBe('none');
    expect(openingFor(facts({ ...over, reducedMotion: true }))).toBe('none');
  });
});

describe('what opened the app', () => {
  it.each([
    [null, null, 'icon'],
    ['nyx:///history?pet=1', null, 'link'],
    ['nyx:///', null, 'link'],
    ['nyx:///confirm?code=x', null, 'link'],
    [null, { notification: {} }, 'notification'],
    ['exp+project-nyx://expo-development-client/?url=http%3A%2F%2F10.0.0.2%3A8081', null, 'icon'],
  ] as const)('%s, %s: %s', (link, response, want) => {
    expect(sentByOf(link, response)).toBe(want);
  });
});

describe('what the phone remembers', () => {
  beforeEach(() => AsyncStorage.clear());
  afterEach(() => jest.restoreAllMocks());

  it('a phone that has never seen it: the switch off, the setting on, no long one yet', async () => {
    expect(await readOpeningMemory()).toEqual({ enabled: false, wanted: true, lastLongDay: null });
  });

  it('each read fails alone, to the quieter side', async () => {
    await AsyncStorage.multiSet([[OPENING_KEYS.enabled, '1'], [OPENING_KEYS.lastLongDay, '2027-03-14']]);
    const failing = (key: string) =>
      jest.spyOn(AsyncStorage, 'getItem').mockImplementation(async (k: string) => {
        if (k === key) throw new Error('disk');
        return (await AsyncStorage.multiGet([k]))[0][1];
      });
    failing(OPENING_KEYS.lastLongDay);
    expect(await readOpeningMemory()).toEqual({ enabled: true, wanted: true, lastLongDay: undefined });
    failing(OPENING_KEYS.wanted);
    expect((await readOpeningMemory()).wanted).toBe(false);
    failing(OPENING_KEYS.enabled);
    expect((await readOpeningMemory()).enabled).toBe(false);
  });

  it('a day it cannot read as a day is a failed read', async () => {
    await AsyncStorage.setItem(OPENING_KEYS.lastLongDay, 'yesterday');
    expect((await readOpeningMemory()).lastLongDay).toBeUndefined();
  });
});
