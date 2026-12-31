// CUL-3653 — Home and Record each run the phone's vomiting check. A warning either has found
// shows on both, over the other's own failed check, and it ends with what it was built from.
//
// The REAL hook mounted twice, the REAL detector and the REAL memory; only SQLite and focus are
// stubbed. `focus` opens one tab and leaves the other mounted and blurred, as the app does.

import { act, renderHook } from '@testing-library/react-native';

const mockFocus = new Map<string, boolean>();
const mockHeard = new Set<() => void>();
let mockMounting = '';
jest.mock('expo-router', () => {
  const React = require('react');
  return {
    useFocusEffect: (cb: () => void | (() => void)) => {
      const [tab] = React.useState(mockMounting);
      const focused = React.useSyncExternalStore(
        (l: () => void) => {
          mockHeard.add(l);
          return () => mockHeard.delete(l);
        },
        () => mockFocus.get(tab) === true,
      );
      React.useEffect(() => (focused ? cb() : undefined), [cb, focused]);
    },
  };
});
let mockRecordOn = true;
jest.mock('./useAppConfig', () => ({ useAllowlistFlag: (k: string) => k === 'record' && mockRecordOn }));

type Row = { id: string; pet_id: string; occurred_at: string; occurred_at_confidence: null };
let mockRows: Row[] = [];
let mockRead: (rows: () => Row[]) => Promise<Row[]> = async (rows) => rows();
jest.mock('../lib/db', () => ({
  getDb: () => ({ getAllAsync: (_sql: string, [petId]: string[]) => mockRead(() => mockRows.filter((r) => r.pet_id === petId)) }),
}));

import { GAP_READ_TIMEOUT_MS, useGapWarning } from './useGapWarning';
import { clearGapWarnings, noteGapEntry } from '../lib/gapWarningMemory';
import { notifySignedOut } from '../lib/signOutEpoch';
import { usePetStore } from '../store/petStore';
import { useSyncStore } from '../store/syncStore';

const HOUR = 3_600_000;
const NYX = { id: 'pet-a', name: 'Nyx' } as any;
const MOCHI = { id: 'pet-b', name: 'Mochi' } as any;
const L = Date.UTC(2026, 9, 10, 12);
const vomits = (...hoursBefore: number[]): Row[] =>
  hoursBefore.map((h) => ({ id: `v${h}`, pet_id: 'pet-a', occurred_at: new Date(L - h * HOUR).toISOString(), occurred_at_confidence: null }));
// 12 days, then 7, then 3.
const SHORTENING = [22 * 24, 10 * 24, 3 * 24, 0];
const SAYS = /12 days, then 7, then 3/;

const flush = () => act(async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); });
const advance = (ms: number) => act(async () => { jest.advanceTimersByTime(ms); for (let i = 0; i < 12; i++) await Promise.resolve(); });
const fails = () => { mockRead = async () => { throw new Error('database is locked'); }; };
const hangs = () => { mockRead = () => new Promise(() => {}); };
const answers = () => { mockRead = async (rows) => rows(); };

function mount(tab: string) {
  mockMounting = tab;
  return renderHook(() => useGapWarning(true)).result;
}
async function open(tab: string) {
  act(() => {
    mockFocus.forEach((_v, t) => mockFocus.set(t, false));
    mockFocus.set(tab, true);
    mockHeard.forEach((l) => l());
  });
  await flush();
}
/** One tab finds the warning; the other is then opened with its own check in the state given. */
async function foundOn(first: string, second: string, then: () => void) {
  mockFocus.set(first, true);
  const finder = mount(first);
  await flush();
  expect(finder.current.text).toMatch(SAYS);
  then();
  const other = mount(second);
  await open(second);
  return { finder, other };
}

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(L + HOUR);
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  clearGapWarnings();
  mockFocus.clear();
  mockRecordOn = true;
  mockRows = vomits(...SHORTENING);
  answers();
  usePetStore.setState({ pets: [NYX, MOCHI], activePet: NYX } as any);
  useSyncStore.setState({ signalTick: 0, recordTick: 0, hydrationTick: 0 });
});
afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

describe.each([['home', 'record'], ['record', 'home']])('%s has found the warning', (first, second) => {
  it(`and ${second}'s first check throws: it shows there too`, async () => {
    const { other } = await foundOn(first, second, fails);
    expect(other.current).toMatchObject({ failed: true, text: expect.stringMatching(SAYS) });
  });

  it(`and ${second}'s first check never answers: it shows there too`, async () => {
    const { other } = await foundOn(first, second, hangs);
    await advance(GAP_READ_TIMEOUT_MS);
    expect(other.current).toMatchObject({ failed: true, text: expect.stringMatching(SAYS) });
  });

  it(`and ${second}'s check then answers with none: it goes from both`, async () => {
    const { finder, other } = await foundOn(first, second, () => { mockRows = []; });
    expect(other.current).toMatchObject({ failed: false, text: null });
    expect(finder.current.text).toBeNull();
  });
});

it('a warning found by a tab the owner has just left still counts', async () => {
  let land: () => void = () => {};
  mockRead = (rows) => new Promise((r) => { const at = rows(); const before = land; land = () => { before(); r(at); }; });
  mockFocus.set('home', true);
  mount('home');
  await flush();
  const homeLands = land;
  fails();
  const record = mount('record');
  await open('record');
  expect(record.current).toMatchObject({ failed: true, text: null });
  answers();
  await act(async () => { homeLands(); for (let i = 0; i < 12; i++) await Promise.resolve(); });
  expect(record.current.text).toMatch(SAYS);
});

describe('a clean answer is never kept as good news', () => {
  it('one screen found none, the other could not check: it says so', async () => {
    mockRows = [];
    mockFocus.set('home', true);
    const home = mount('home');
    await flush();
    expect(home.current).toMatchObject({ failed: false, text: null });
    fails();
    const record = mount('record');
    await open('record');
    expect(record.current).toMatchObject({ failed: true, text: null });
  });

  it('the other screen’s clean answer takes the warning down, and this one’s own check still reads as failed', async () => {
    const { finder } = await foundOn('home', 'record', () => {});
    fails();
    await open('home');
    expect(finder.current).toMatchObject({ failed: true, text: expect.stringMatching(SAYS) });
    answers();
    mockRows = [];
    await open('record');
    expect(finder.current).toMatchObject({ failed: true, text: null });
  });
});

describe('what a kept warning was built from', () => {
  it('a vomit behind it is deleted: it does not outlive it', async () => {
    const { other } = await foundOn('home', 'record', fails);
    act(() => noteGapEntry('v0', null));
    expect(other.current).toMatchObject({ failed: true, text: null });
  });

  it('a vomit behind it is moved: it says the new gaps, and goes when they no longer shorten', async () => {
    const { other } = await foundOn('home', 'record', fails);
    act(() => noteGapEntry('v0', new Date(L - 24 * HOUR).toISOString()));
    expect(other.current.text).toMatch(/12 days, then 7, then 2/);
    act(() => noteGapEntry('v72', new Date(L - 9 * 24 * HOUR).toISOString()));
    expect(other.current.text).toBeNull();
  });

  it('a vomit moved to after the check was asked still counts, whenever the check lands', async () => {
    const { other } = await foundOn('home', 'record', fails);
    const later = L + 2 * HOUR;
    jest.setSystemTime(L + 3 * HOUR);
    act(() => noteGapEntry('v0', new Date(later).toISOString()));
    expect(other.current.text).toMatch(SAYS);
    act(() => other.current.retry());
    await flush();
    expect(other.current).toMatchObject({ failed: true, text: expect.stringMatching(SAYS) });
  });

  it('the screen that found it itself keeps it over its own failed check, as it always has', async () => {
    const { finder } = await foundOn('home', 'record', () => {});
    fails();
    act(() => noteGapEntry('v0', null));
    await open('home');
    expect(finder.current).toMatchObject({ failed: true, text: expect.stringMatching(SAYS) });
  });

  it('and in its own words, a vomit moved under it included', async () => {
    mockFocus.set('home', true);
    const home = mount('home');
    await flush();
    fails();
    act(() => noteGapEntry('v0', new Date(L - 24 * HOUR).toISOString()));
    act(() => home.current.retry());
    await flush();
    expect(home.current).toMatchObject({ failed: true, text: expect.stringMatching(SAYS) });
  });

  it('but not once the other screen has found none since, whatever it found after', async () => {
    const { finder } = await foundOn('home', 'record', () => { mockRows = []; });
    mockRows = vomits(...SHORTENING);
    act(() => useSyncStore.getState().bumpHydrationTick());
    await flush();
    expect(finder.current.text).toMatch(SAYS);
    act(() => noteGapEntry('v0', null));
    expect(finder.current.text).toBeNull();
  });

  it('any other entry, or the same time written again, changes nothing', async () => {
    const { other } = await foundOn('home', 'record', fails);
    act(() => { noteGapEntry('meal-1', null); noteGapEntry('v0', new Date(L).toISOString().replace('.000Z', '+00:00')); });
    expect(other.current.text).toMatch(SAYS);
  });

  it('its days go by with every check failing: it goes at the detector’s own instant, on the clock alone', async () => {
    // Gaps of 100, 60, 30 and 10 hours: twice the last is 20 hours of logged time.
    mockRows = vomits(200, 100, 40, 10, 0);
    mockFocus.set('home', true);
    mount('home');
    await flush();
    fails();
    const record = mount('record');
    await open('record');
    expect(record.current.text).toMatch(/getting shorter/);
    await advance(L + 20 * HOUR - Date.now());
    expect(record.current.text).toMatch(/getting shorter/);
    await advance(1);
    expect(record.current).toMatchObject({ failed: true, text: null });
  });

  it('and where the warning arrived after this screen’s own check had failed', async () => {
    // Off the hour, so none of Record's own hourly looks lands on the instant.
    jest.setSystemTime(L + 1.5 * HOUR);
    fails();
    mockFocus.set('record', true);
    const record = mount('record');
    await flush();
    expect(record.current).toMatchObject({ failed: true, text: null });
    mockRows = vomits(200, 100, 40, 10, 0);
    answers();
    mockFocus.set('home', true);
    mount('home');
    await flush();
    fails();
    expect(record.current.text).toMatch(/getting shorter/);
    act(() => { mockFocus.set('home', false); mockHeard.forEach((l) => l()); });
    while (Date.now() < L + 20 * HOUR) await advance(0.25 * HOUR);
    expect(record.current.text).toMatch(/getting shorter/);
    await advance(1);
    expect(record.current.text).toBeNull();
  });

  it('and it does not come back when the quiet since would have brought it back', async () => {
    mockRows = vomits(200, 100, 40, 10, 0);
    mockFocus.set('home', true);
    mount('home');
    await flush();
    fails();
    const record = mount('record');
    await open('record');
    jest.setSystemTime(L + 60 * HOUR);
    act(() => record.current.retry());
    await flush();
    expect(record.current).toMatchObject({ failed: true, text: null });
  });

  it('and with a check that never answers, which is left to answer', async () => {
    mockRows = vomits(200, 100, 40, 10, 0);
    mockFocus.set('home', true);
    mount('home');
    await flush();
    const asked = jest.fn(() => new Promise<Row[]>(() => {}));
    mockRead = asked;
    const record = mount('record');
    await open('record');
    await advance(GAP_READ_TIMEOUT_MS);
    expect(record.current.text).toMatch(/getting shorter/);
    await advance(L + 20 * HOUR + 1 - Date.now());
    expect(record.current).toMatchObject({ failed: true, text: null });
    expect(asked).toHaveBeenCalledTimes(1);
  });
});

it('never another pet’s, and still this one’s on the way back', async () => {
  const { other } = await foundOn('home', 'record', fails);
  act(() => usePetStore.setState({ activePet: MOCHI } as any));
  expect(other.current.text).toBeNull();
  await flush();
  expect(other.current).toMatchObject({ failed: true, text: null });
  act(() => usePetStore.setState({ activePet: NYX } as any));
  await flush();
  expect(other.current.text).toMatch(SAYS);
});

it('sign-out wipes it from both, and a read that began before keeps nothing', async () => {
  const { finder, other } = await foundOn('home', 'record', () => {});
  // As `wipeLocalSession` does it: the kept rows, then the pets.
  act(() => { clearGapWarnings(); usePetStore.getState().reset(); });
  expect(finder.current.text).toBeNull();
  expect(other.current.text).toBeNull();
  act(() => usePetStore.setState({ pets: [NYX], activePet: NYX } as any));
  await flush();
  let land: () => void = () => {};
  mockRead = (rows) => new Promise((r) => { const at = rows(); land = () => r(at); });
  act(() => other.current.retry());
  act(() => { notifySignedOut(); clearGapWarnings(); usePetStore.getState().reset(); });
  await act(async () => { mockRead = async (rows) => rows(); land(); for (let i = 0; i < 12; i++) await Promise.resolve(); });
  fails();
  act(() => usePetStore.setState({ pets: [NYX], activePet: NYX } as any));
  await open('home');
  expect(finder.current.text).toBeNull();
});

// Adversarial pass 1: each of these dropped a warning main kept.
describe('what may not take a warning down', () => {
  /** The next read waits, and answers with the rows as they are when it is let go. */
  const holdNext = () => {
    const held: (() => void)[] = [];
    mockRead = (rows) => new Promise((res) => { held.push(() => res(rows())); });
    return async () => {
      // Its second query answers too, whatever the reads after it do.
      const after = mockRead;
      answers();
      await act(async () => { held.splice(0).forEach((l) => l()); for (let i = 0; i < 12; i++) await Promise.resolve(); });
      mockRead = after;
    };
  };

  it.each(['replaced by a newer read', 'left with its screen'])('a clean read %s, landing late', async (how) => {
    mockFocus.set('home', true);
    const home = mount('home');
    await flush();
    const land = holdNext();
    act(() => home.current.retry());
    fails();
    if (how.startsWith('left')) act(() => { mockFocus.set('home', false); mockHeard.forEach((l) => l()); });
    else act(() => useSyncStore.getState().bumpRecordTick());
    await flush();
    const was = mockRows;
    mockRows = [];
    await land();
    mockRows = was;
    await open('home');
    expect(home.current.text).toMatch(SAYS);
  });

  it('the flag turned off with the warning up, its next check failing', async () => {
    mockFocus.set('home', true);
    mockMounting = 'home';
    const { result, rerender } = renderHook(() => useGapWarning(true));
    await flush();
    fails();
    mockRecordOn = false;
    rerender({});
    expect(result.current.text).toMatch(SAYS);
    act(() => result.current.retry());
    await flush();
    expect(result.current).toMatchObject({ failed: true, text: expect.stringMatching(SAYS) });
  });

  // Adversarial pass 2: the flag turns on as the app opens, over the first check still running.
  it.each([[false, true], [true, false]])('the flag going from %s to %s while a check runs, every later one failing', async (from, to) => {
    mockRecordOn = from;
    mockFocus.set('home', true);
    mockMounting = 'home';
    const land = holdNext();
    const { result, rerender } = renderHook(() => useGapWarning(true));
    fails();
    mockRecordOn = to;
    rerender({});
    await flush();
    await land();
    expect(result.current).toMatchObject({ failed: false, text: expect.stringMatching(SAYS) });
  });
});

it('a flag off and on again does not bring back a warning a later check here found gone', async () => {
  mockFocus.set('home', true);
  mockMounting = 'home';
  const { result, rerender } = renderHook(() => useGapWarning(true));
  await flush();
  expect(result.current.text).toMatch(SAYS);
  mockRecordOn = false;
  mockRows = [];
  rerender({});
  act(() => result.current.retry());
  await flush();
  expect(result.current.text).toBeNull();
  fails();
  mockRecordOn = true;
  rerender({});
  act(() => result.current.retry());
  await flush();
  expect(result.current).toMatchObject({ failed: true, text: null });
  const record = mount('record');
  await open('record');
  expect(record.current).toMatchObject({ failed: true, text: null });
});

describe('Record off: Home is what it was', () => {
  it('nor is what was kept before the flag turned off drawn', async () => {
    await foundOn('home', 'record', fails);
    mockRecordOn = false;
    const home = mount('later');
    await open('later');
    expect(home.current).toMatchObject({ failed: true, text: null });
  });

  it('nothing kept is drawn: a pet switched away and back over a failed check shows none', async () => {
    mockRecordOn = false;
    mockFocus.set('home', true);
    const home = mount('home');
    await flush();
    expect(home.current.text).toMatch(SAYS);
    fails();
    act(() => home.current.retry());
    await flush();
    expect(home.current).toMatchObject({ failed: true, text: expect.stringMatching(SAYS) });
    act(() => usePetStore.setState({ activePet: MOCHI } as any));
    await flush();
    act(() => usePetStore.setState({ activePet: NYX } as any));
    await flush();
    expect(home.current).toMatchObject({ failed: true, text: null });
  });
});
