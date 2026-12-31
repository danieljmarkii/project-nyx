// What AI wrote, on the whole page (CUL-3339; docs/nyx-record-requirements.md §9 criteria 15, 20
// and 21). The real page, reads, stores, chart and list over a real SQLite record; the server, the
// router and the sync are stubbed.
//
// FLAG OFF IS COMPARED WITH THE CODE'S ABSENCE (C-36): the page with `record_ai` off must equal the
// page with this row's modules stubbed out, over a server that would answer if it were asked.

jest.mock('expo-file-system', () => ({ File: class {} }));
interface Row { granted: boolean; copy_version: string; source: string; decided_at: string }
let mockConsent: Record<string, Row | null | 'fails'>;
let mockSignal: Record<string, unknown> | null;
let mockWriteFails = false;
const mockAsked: string[] = [];
const mockInvoke = jest.fn();
jest.mock('../../lib/supabase', () => ({
  supabase: {
    auth: { getSession: async () => ({ data: { session: {} } }) },
    functions: { invoke: (...a: unknown[]) => mockInvoke(...a) },
    from: (table: string) => {
      let scope = '';
      const q: Record<string, unknown> = {
        abortSignal: async () => ({ data: [], error: null }),
        maybeSingle: async () => {
          if (table === 'ai_signals') return { data: mockSignal, error: null };
          if (table === 'ai_consent') {
            mockAsked.push(scope);
            const row = mockConsent[scope];
            return row === 'fails' ? { data: null, error: { message: 'x' } } : { data: row ?? null, error: null };
          }
          return { data: null, error: null };
        },
        insert: async (row: { document: string }) => {
          mockAsked.push(`insert ${row.document}`);
          return { error: null };
        },
        upsert: (row: Row & { scope: string }) => ({ select: () => ({ single: async () => {
          mockAsked.push(`${row.granted ? 'yes' : 'no'} ${row.scope}`);
          if (mockWriteFails) return { data: null, error: { message: 'offline' } };
          mockConsent[row.scope] = { ...row, decided_at: '2026-12-21T10:00:00Z' };
          return { data: mockConsent[row.scope], error: null };
        } }) }),
      };
      for (const k of ['select', 'lte', 'limit', 'order', 'gte', 'in', 'is', 'neq', 'gt']) q[k] = () => q;
      q.eq = (column: string, value: string) => {
        if (column === 'scope') scope = value;
        return q;
      };
      return q;
    },
  },
}));
jest.mock('react-native-safe-area-context', () => ({
  ...jest.requireActual('react-native-safe-area-context'),
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('../../lib/sync', () => ({
  pullToRefresh: jest.fn(async () => true), syncPendingEvents: jest.fn(async () => {}), syncPendingMeals: jest.fn(async () => {}),
  syncPendingFeedingArrangements: jest.fn(), ensureEventAttachmentsSynced: jest.fn(), syncPendingVetVisits: jest.fn(),
}));
let mockGap: { text: string | null; answered: boolean; failed: boolean };
jest.mock('../../hooks/useGapWarning', () => ({ useGapWarning: () => ({ ...mockGap, retry: () => {}, reading: false }) }));
let mockActive = true;
const mockActiveHeard = new Set<() => void>();
jest.mock('../../hooks/useAppActive', () => ({
  useAppActive: () => require('react').useSyncExternalStore((heard: () => void) => { mockActiveHeard.add(heard); return () => mockActiveHeard.delete(heard); }, () => mockActive),
}));
let mockFlags: Record<string, boolean>;
jest.mock('../../hooks/useAppConfig', () => ({ ...jest.requireActual('../../hooks/useAppConfig'), useAllowlistFlag: (k: string) => mockFlags[k] === true, allowlistFlagNow: (k: string) => mockFlags[k] === true }));
let mockScale = 1;
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({ __esModule: true, default: () => ({ width: 390, height: 844, scale: 3, fontScale: mockScale }) }));
let mockAbsent = false;
jest.mock('./WrittenSummary', () => {
  const actual = jest.requireActual('./WrittenSummary');
  const React = require('react');
  // As elements, so each keeps its own hooks.
  return {
    WrittenSummary: (p: object) => (mockAbsent ? null : React.createElement(actual.WrittenSummary, p)),
    SummaryKept: (p: object) => (mockAbsent ? null : React.createElement(actual.SummaryKept, p)),
    SummaryBelow: (p: object) => (mockAbsent ? null : React.createElement(actual.SummaryBelow, p)),
  };
});
jest.mock('../../hooks/useRecordSummary', () => {
  const actual = jest.requireActual('../../hooks/useRecordSummary');
  return {
    ...actual,
    useWrittenByAi: (id: string) => (mockAbsent ? null : actual.useWrittenByAi(id)),
    useNamedChapters: (id: string, c: unknown) => (mockAbsent ? c : actual.useNamedChapters(id, c)),
  };
});
// The gaps' own statement spans every queue; the entries' one is all these tests move.
jest.mock('../../lib/ask', () => ({ readRecordGaps: async () => ({ unsentRows: mockRaw.prepare('SELECT COUNT(*) AS n FROM events WHERE synced = 0').get().n > 0, refusedRows: false }) }));
let mockFocused = true;
let mockFocus: (() => void) | null = null;
const mockNavigation = { isFocused: () => mockFocused, addListener: () => () => {} };
jest.mock('expo-router', () => {
  const React = require('react');
  return {
    router: { push: jest.fn() }, useLocalSearchParams: () => ({}), useNavigation: () => mockNavigation,
    useFocusEffect: (cb: () => void) => { mockFocus = cb; React.useEffect(cb, [cb]); },
  };
});
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { DatabaseSync } = require('node:sqlite');
let mockRaw: InstanceType<typeof DatabaseSync>;
jest.mock('expo-sqlite', () => ({
  openDatabaseSync: () => ({
    getAllAsync: async (sql: string, p: unknown[] = []) => mockRaw.prepare(sql).all(...(p as never[])),
    getAllSync: (sql: string, p: unknown[] = []) => mockRaw.prepare(sql).all(...(p as never[])),
    getFirstAsync: async (sql: string, p: unknown[] = []) => mockRaw.prepare(sql).get(...(p as never[])) ?? null,
    runAsync: async (sql: string, p: unknown[] = []) => mockRaw.prepare(sql).run(...(p as never[])),
    execAsync: async (sql: string) => mockRaw.exec(sql),
  }),
}));

import { AccessibilityInfo, RefreshControl, StyleSheet } from 'react-native';
import { act, fireEvent, render, renderHook, screen, within } from '@testing-library/react-native';
import { router } from 'expo-router';
import { RECORD_READING_COPY_VERSION } from '../../constants/aiConsentCopy';
import { recheckSummary, useKeepSummary, useWrittenByAi } from '../../hooks/useRecordSummary';
import { TRIAL_OVERRUN_GRACE_DAYS } from '../../lib/dietTrial';
import { applyColumnUpgrades, BASE_SCHEMA_SQL } from '../../lib/localSchema';
import { DIET_TRIAL_SCHEMA_SQL } from '../../lib/dietTrialMirror';
import { MEDICATION_SCHEMA_SQL } from '../../lib/medications';
import { cancelPendingSignalRegens, readSignalCache } from '../../lib/signal';
import { loadAiConsent, useAiConsentStore } from '../../store/aiConsentStore';
import { useAskStore } from '../../store/askStore';
import { useAuthStore } from '../../store/authStore';
import { useEventStore } from '../../store/eventStore';
import { defaultHistoryScope, useHistoryScopeStore } from '../../store/historyScopeStore';
import { usePetStore, type Pet } from '../../store/petStore';
import { useRecordReadingStore } from '../../store/recordReadingStore';
import { usePhotoMarkStore, type PhotoSave } from '../../store/photoMarkStore';
import { useRecordSummaryStore } from '../../store/recordSummaryStore';
import { useRecordWarningStore } from '../../store/recordWarningStore';
import { useReducedMotionStore } from '../../store/reducedMotionStore';
import { useSyncStore } from '../../store/syncStore';
import { RecordScreen } from './RecordScreen';

const NOW = new Date(2026, 11, 21, 12);
jest.useFakeTimers({
  now: NOW,
  doNotFake: ['hrtime', 'nextTick', 'performance', 'queueMicrotask', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback', 'cancelIdleCallback', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'],
});
afterAll(() => jest.useRealTimers());
const TZ = Intl.DateTimeFormat().resolvedOptions().timeZone;
const NYX: Pet = { id: 'pet-1', name: 'Nyx', species: 'cat', breed: null, date_of_birth: null, date_of_birth_precision: 'exact', sex: 'female', weight_kg: null, photo_path: null };
const at = (ago: number, h = 9) => new Date(2026, 11, 21 - ago, h).toISOString();
const key = (ago: number) => { const d = new Date(2026, 11, 21 - ago); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const run = (sql: string, ...p: (string | number | null)[]) => mockRaw.prepare(sql).run(...(p as never[]));
let n = 0;
function event(type: string, iso: string, note: string | null = null, synced = 1): string {
  const id = `${type}-${++n}`;
  run(`INSERT INTO events (id, pet_id, event_type, occurred_at, occurred_at_confidence, source, notes, created_at, updated_at, synced) VALUES (?, ?, ?, ?, 'witnessed', 'manual', ?, ?, ?, ?)`, id, NYX.id, type, iso, note, iso, iso, synced);
  return id;
}
/** Near enough today that its chapter is on the first screen. */
const VISIT = 2;
const VOMITS = [40, 39, 38, 37, 9, 4, 2];

async function seed(): Promise<void> {
  n = 0;
  mockRaw = new DatabaseSync(':memory:');
  for (const sql of [BASE_SCHEMA_SQL, MEDICATION_SCHEMA_SQL, DIET_TRIAL_SCHEMA_SQL]) mockRaw.exec(sql);
  await applyColumnUpgrades(async (sql: string) => {
    try { mockRaw.exec(sql); } catch { /* another schema constant's table */ }
  });
  run(`INSERT INTO food_items_cache (id, brand, product_name, format, food_type) VALUES ('f1', 'Harbor', 'Whitefish', 'dry_kibble', 'meal')`);
  for (let a = 60; a >= 1; a--) {
    const id = event('meal', at(a, 8));
    run(`INSERT INTO meals (id, event_id, pet_id, food_item_id, intake_rating, synced) VALUES (?, ?, ?, 'f1', 'all', 1)`, `m-${id}`, id, NYX.id);
  }
  VOMITS.forEach((a) => event('vomit', at(a), a === 4 ? 'Yellow with foam' : null));
  run(`INSERT INTO vet_visits (id, pet_id, visited_at, clinic_name, reason, channel, synced) VALUES ('v', ?, ?, 'Riverside', 'Recheck', 'in_clinic', 1)`, NYX.id, key(VISIT));
}

const recent = (count = 3) => ({ t: `${count} vomits`, n: count, src: { what: 'sign', type: 'vomit', from: key(13), to: key(0) } });
/** The Sunday of the week 40 days ago (Nov 11). */
const WEEK = '2026-11-08';
const ANSWER = () => ({
  version: 'record-1',
  summary: [[{ t: 'Nyx had ' }, recent(), { t: ', and ' }, { t: '7', n: 7, src: { what: 'sign', type: 'vomit', from: key(60), to: key(0) } }, { t: ' in all.' }]],
  more: [[{ t: 'You wrote ' }, { t: '“Yellow with foam”', src: { what: 'entry', id: 'vomit-66' } }, { t: '.' }]],
  chapters: [{ from: key(60), to: key(VISIT + 1), name: 'On Harbor Whitefish', caveat: 'It doesn’t show the food was the cause.' }],
  notes: [{ week: WEEK, title: 'The most in any week', body: [{ t: 'Nyx had ' }, { t: '4 vomits', n: 4, src: { what: 'sign', type: 'vomit', from: WEEK, to: '2026-11-14' } }, { t: '.' }], caveat: null }],
});
let mockRead: () => Promise<unknown>;
let mockWrite: () => Promise<unknown>;
const served = (answer: object = ANSWER(), asOf = NOW, beside?: string) => async () => ({ data: { ok: true, answer, as_of: asOf.toISOString(), timezone: TZ, signal_at: beside ?? mockSignal?.generated_at }, error: null });
const none = (reason: string) => async () => ({ data: { ok: false, reason }, error: null });
const calls = () => mockInvoke.mock.calls.filter((c) => c[0] === 'summarize-record').map((c) => c[1].body.action);

const YES = (): Row => ({ granted: true, copy_version: RECORD_READING_COPY_VERSION, source: 'backstop', decided_at: '2026-12-20T00:00:00Z' });
const signal = (findings: unknown[] = [], built = NOW) => ({ signal_text: '', is_building: false, findings, coverage: [], generated_at: built.toISOString(), expires_at: new Date(NOW.getTime() + 20 * 3_600_000).toISOString(), engine_flags: null });

const settle = () => act(async () => {
  for (let i = 0; i < 12; i++) await new Promise((r) => setTimeout(r, 0));
  await new Promise((r) => setTimeout(r, 55));
});
async function open() {
  await loadAiConsent('u');
  const view = render(<RecordScreen />);
  await settle();
  await settle();
  return view;
}
type Node = { children: (Node | string)[] } | string;
const textOf = (x: Node): string => (typeof x === 'string' ? x : x.children.map(textOf).join(''));
const shown = (id: string) => textOf(screen.getByTestId(id) as unknown as Node).replace(/\u00A0/g, ' ');
const has = (id: string) => screen.queryAllByTestId(id).length > 0;
type Json = { type: string; props: Record<string, unknown>; children: (Json | string)[] | null };
const flat = (v: unknown): string => {
  if (typeof v === 'function') return 'fn';
  try { return JSON.stringify(v) ?? 'undefined'; } catch { return 'a component'; }
};
const plainly = (x: Json | Json[] | string | null): unknown =>
  x === null || typeof x === 'string' ? x : Array.isArray(x) ? x.map(plainly)
    // Moved on the native side alone: what is in its props is whatever the last render caught.
    : x.props.testID === 'record-thread' ? 'the thread' : [x.type, Object.entries(x.props).map(([k, v]) => [k, flat(v)]), (x.children ?? []).map(plainly)];
/** The whole tree, every prop of it. React numbers its own ids by the mount. */
const tree = () => JSON.stringify(plainly(screen.toJSON() as unknown as Json)).replace(/record-hatch-\w+/g, 'record-hatch');
const anyAi = () => /AI/.test(tree());

beforeEach(async () => {
  await seed();
  mockFlags = { record_ai: true };
  mockScale = 1;
  mockFocused = true;
  mockActive = true;
  mockAbsent = false;
  mockConsent = { ai_boundary: YES(), record_reading: YES() };
  mockSignal = signal();
  mockGap = { text: null, answered: true, failed: false };
  mockWriteFails = false;
  mockAsked.length = 0;
  mockRead = served();
  mockWrite = none('fresh');
  mockInvoke.mockReset();
  mockInvoke.mockImplementation((name: string, { body }: { body: { action: string } }) => (name !== 'summarize-record' ? new Promise(() => {}) /* a rebuild that never lands */ : body.action === 'read' ? mockRead() : mockWrite()));
  (router.push as jest.Mock).mockClear();
  useAuthStore.setState({ user: { id: 'u' } } as never);
  useAiConsentStore.getState().reset();
  useRecordReadingStore.getState().reset();
  usePhotoMarkStore.getState().reset();
  useRecordSummaryStore.getState().reset();
  useRecordWarningStore.setState({ knownFor: null });
  useReducedMotionStore.setState({ reducedMotion: true } as never);
  usePetStore.setState({ activePet: NYX, pets: [NYX] });
  useHistoryScopeStore.setState({ ...defaultHistoryScope(NYX.id), pendingLanding: null });
  useEventStore.setState({ todayEvents: [] } as never);
});
afterEach(() => {
  cancelPendingSignalRegens();
  mockRaw.close();
});

describe('criterion 21: off, there is no trace of it', () => {
  it.each([['as it is', 1], ['at the largest text, as one page', 3]])('the page equals the page without this code, and nothing is asked: %s', async (_name, scale) => {
    mockScale = scale;
    mockFlags = {};
    const off = await open();
    const withIt = tree();
    expect([calls(), mockAsked.filter((s) => s === 'record_reading')]).toEqual([[], []]);
    expect(anyAi()).toBe(false);
    off.unmount();
    mockAbsent = true;
    await open();
    const without = tree();
    expect(withIt === without).toBe(true);
    // Not vacuous: a whole page, and one that differs the moment the flag is on.
    expect(without.length).toBeGreaterThan(5000);
    screen.unmount();
    mockAbsent = false;
    mockFlags = { record_ai: true };
    await open();
    expect(tree()).not.toBe(without);
    expect(anyAi()).toBe(true);
  });
});

describe('criterion 15: beside warnings that are known, or not at all', () => {
  const plain = () => expect([has('record-summary'), has('record-chart-pin'), /On Harbor Whitefish/.test(tree()), anyAi()]).toEqual([false, false, false, false]);
  it.each<[string, () => void]>([
    ['the Signal has no row', () => { mockSignal = null; }],
    ['the Signal has run out', () => { mockSignal = { ...signal(), expires_at: new Date(NOW.getTime() - 1000).toISOString() }; }],
    ['it holds a warning the page has no words for', () => { mockSignal = signal([{ rank: 0, text: 'x', finding: { type: 'something_new', priorityClass: 'safety' } }]); }],
    ['the vomiting-gap warning stands', () => { mockGap = { text: 'A gap', answered: true, failed: false }; }],
    ['the vomiting-gap warning could not be read', () => { mockGap = { text: null, answered: false, failed: true }; }],
  ])('%s', async (_name, break_) => {
    break_();
    await open();
    plain();
    expect(calls()).toEqual([]);
  });

  it('a summary on screen goes the moment another Signal is read, before the server answers', async () => {
    await open();
    expect(has('record-summary')).toBe(true);
    mockRead = () => new Promise(() => {});
    mockSignal = signal([], new Date(NOW.getTime() + 60_000));
    await act(async () => { useSyncStore.getState().bumpSignalTick(); });
    await settle();
    expect(has('record-summary')).toBe(false);
    expect(has('record-chart-pin')).toBe(false);
  });

  it('nor is one read beside a Signal the server no longer has, whoever says the warnings are known (CUL-3528)', async () => {
    const view = await open();
    expect(renderHook(() => useWrittenByAi(NYX.id)).result.current).not.toBeNull();
    view.unmount();
    act(() => useRecordWarningStore.setState({ knownFor: NYX.id }));
    const { result } = renderHook(() => useWrittenByAi(NYX.id));
    expect(result.current).not.toBeNull();
    mockSignal = null;
    await act(async () => { await readSignalCache(NYX.id); });
    expect(result.current).toBeNull();
    mockSignal = signal([], new Date(NOW.getTime() + 60_000));
    await act(async () => { await readSignalCache(NYX.id); });
    expect(result.current).toBeNull();
  });

  it.each<[string, () => void]>([
    ['a warning the page cannot say arrives', () => act(() => useRecordWarningStore.setState({ knownFor: null }))],
    ['the flag goes off', () => { mockFlags = {}; }],
    ['the yes is taken back in Settings', () => act(() => useRecordReadingStore.getState().set('u', { granted: false, copyVersion: RECORD_READING_COPY_VERSION, source: 'settings', decidedAt: '' }))],
  ])('the words, the names and the notes in memory go when %s', async (_name, change) => {
    await open();
    screen.unmount();
    // The one gate all three draw through, over a summary still in memory.
    act(() => useRecordWarningStore.setState({ knownFor: NYX.id }));
    const { result, rerender } = renderHook(() => useWrittenByAi(NYX.id));
    expect(result.current?.notes).toHaveLength(1);
    change();
    rerender({});
    expect(useRecordSummaryStore.getState().slot).not.toBeNull();
    expect(result.current).toBeNull();
  });

  it('an eating warning that rises to "call today" by the clock alone takes it down (pass 4, 4)', async () => {
    const eating = { type: 'intake_decline', priorityClass: 'safety', trigger: 'consecutive_low', species: 'cat', daysBelowBaseline: 3, refusedFoodLabel: null, ratedMealsConsidered: 9, lastGoodMealIso: new Date(NOW.getTime() - 23.9 * 3_600_000).toISOString() };
    mockSignal = signal([{ rank: 0, text: 'x', finding: eating }]);
    await open();
    expect(has('record-summary')).toBe(true);
    screen.unmount();
    act(() => useRecordWarningStore.setState({ knownFor: NYX.id }));
    const held = useRecordSummaryStore.getState().slot;
    expect(renderHook(() => useWrittenByAi(NYX.id)).result.current).not.toBeNull();
    jest.setSystemTime(new Date(NOW.getTime() + 12 * 60_000));
    expect(renderHook(() => useWrittenByAi(NYX.id)).result.current).toBeNull();
    expect(useRecordSummaryStore.getState().slot).toBe(held);
    jest.setSystemTime(NOW);
  });

  it('nor does it come back when this phone’s clock is ahead and the server still answers', async () => {
    const eating = { type: 'intake_decline', priorityClass: 'safety', trigger: 'consecutive_low', species: 'cat', daysBelowBaseline: 3, refusedFoodLabel: null, ratedMealsConsidered: 9, lastGoodMealIso: new Date(NOW.getTime() - 23.9 * 3_600_000).toISOString() };
    mockSignal = signal([{ rank: 0, text: 'x', finding: eating }]);
    await open();
    expect(has('record-summary')).toBe(true);
    screen.unmount();
    // The phone is past the day; the summary was written before it, and the server has not got there.
    jest.setSystemTime(new Date(NOW.getTime() + 12 * 60_000));
    const before = calls().length;
    await open();
    expect(calls().slice(before)[0]).toBe('read');
    expect([has('record-summary'), anyAi()]).toEqual([false, false]);
    jest.setSystemTime(NOW);
  });

  it('an answer judged beside a Signal this phone has not read is not drawn (pass 4, 7)', async () => {
    mockRead = served(ANSWER(), NOW, new Date(NOW.getTime() + 1000).toISOString());
    await open();
    expect([has('record-summary'), anyAi()]).toEqual([false, false]);
  });

  it('nor is it asked for permission there', async () => {
    mockConsent.record_reading = null;
    mockSignal = null;
    await open();
    expect(has('record-reading-card')).toBe(false);
  });
});

describe('the last meal comes to be owed with nothing logged and nothing asked (CUL-3489)', () => {
  // Fed every day to yesterday at 8 am: two calendar days are up as the clock passes this midnight.
  const MIDNIGHT = new Date(2026, 11, 22).getTime();
  const EATING = { type: 'intake_decline', priorityClass: 'safety', trigger: 'consecutive_low', species: 'cat', daysBelowBaseline: 3, refusedFoodLabel: null, ratedMealsConsidered: 9, lastGoodMealIso: new Date(NOW.getTime() - 80 * 3_600_000).toISOString() };
  let minutes: (() => void)[];
  let every: jest.SpyInstance;
  beforeEach(() => {
    minutes = [];
    const real = global.setInterval;
    every = jest.spyOn(global, 'setInterval').mockImplementation(((f: () => void, ms?: number) => {
      if (ms !== 60_000) return real(f, ms);
      minutes.push(f);
      return 0;
    }) as never);
    // It outlives every moment below, so a run out Signal is never why the words went.
    mockSignal = { ...signal(), expires_at: new Date(NOW.getTime() + 90 * 3_600_000).toISOString() };
  });
  afterEach(() => {
    every.mockRestore();
    jest.setSystemTime(NOW);
  });
  const unreached = async () => ({ data: null, error: { name: 'FunctionsFetchError' } });
  const never = () => new Promise<unknown>(() => {});
  const minuteAt = async (ms: number) => {
    jest.setSystemTime(new Date(ms));
    act(() => minutes.forEach((f) => f()));
  };
  const words = () => [has('record-summary'), has('record-chart-pin'), /On Harbor Whitefish/.test(tree()), anyAi()];
  const up = [true, true, true, true];
  const down = [false, false, false, false];
  const known = () => useRecordWarningStore.getState().knownFor === NYX.id;

  it('Record left open past midnight: the words, the names and the notes go within the minute, and it asks again', async () => {
    await open();
    await minuteAt(MIDNIGHT - 60_000);
    expect(words()).toEqual(up);
    const before = calls().length;
    mockRead = never;
    await minuteAt(MIDNIGHT + 1000);
    expect([known(), words()]).toEqual([true, down]);
    await settle();
    expect(useRecordSummaryStore.getState().slot).toBeNull();
    // Once: taking the words down is not a reason to ask over and over.
    expect(calls().slice(before)).toEqual(['read']);
  });

  it('a meal just after midnight: they go at 47 hours, with no new day to say so', async () => {
    const id = event('meal', new Date(2026, 11, 21, 0, 30).toISOString());
    run(`INSERT INTO meals (id, event_id, pet_id, food_item_id, intake_rating, synced) VALUES (?, ?, ?, 'f1', 'all', 1)`, `m-${id}`, id, NYX.id);
    await open();
    mockRead = never;
    await minuteAt(new Date(2026, 11, 22, 23, 29).getTime());
    expect(words()).toEqual(up);
    await minuteAt(new Date(2026, 11, 22, 23, 30).getTime());
    expect([known(), words()]).toEqual([true, down]);
  });

  it('no connection: the check that finds the server gone does not put them back', async () => {
    await open();
    mockRead = unreached;
    await act(async () => { useSyncStore.setState((s) => ({ hydrationTick: s.hydrationTick + 1 })); });
    await settle();
    expect(words()).toEqual(up);
    jest.setSystemTime(new Date(MIDNIGHT + 1000));
    await act(async () => { useSyncStore.setState((s) => ({ hydrationTick: s.hydrationTick + 1 })); });
    await settle();
    expect([known(), words(), useRecordSummaryStore.getState().slot]).toEqual([true, down, null]);
  });

  it('coming back to the app: they are gone before anything is read', async () => {
    await open();
    mockRead = never;
    mockActive = false;
    act(() => mockActiveHeard.forEach((f) => f()));
    jest.setSystemTime(new Date(MIDNIGHT + 8 * 3_600_000));
    mockActive = true;
    act(() => mockActiveHeard.forEach((f) => f()));
    expect([known(), words()]).toEqual([true, down]);
  });

  it('nor do words come back beside an eating warning that rose to "call today" while the app was away', async () => {
    const fresh = { ...EATING, lastGoodMealIso: new Date(NOW.getTime() - 23 * 3_600_000).toISOString() };
    mockSignal = { ...mockSignal, findings: [{ rank: 0, text: 'x', finding: fresh }] };
    await open();
    expect(has('record-summary')).toBe(true);
    mockRead = never;
    mockActive = false;
    act(() => mockActiveHeard.forEach((f) => f()));
    jest.setSystemTime(new Date(NOW.getTime() + 2 * 3_600_000));
    mockActive = true;
    act(() => mockActiveHeard.forEach((f) => f()));
    expect([known(), has('record-summary')]).toEqual([true, false]);
  });

  it('another tab was open at midnight: gone there too, and asked for on the way back', async () => {
    await open();
    mockFocused = false;
    const before = calls().length;
    await minuteAt(MIDNIGHT + 1000);
    await settle();
    expect([words(), calls().length]).toEqual([down, before]);
    mockFocused = true;
    await act(async () => { mockFocus?.(); });
    await settle();
    expect(calls().slice(before)[0]).toBe('read');
  });

  // Each row of an entry is pulled in its own step, and a connection can drop between any two.
  it.each<[string, { meal?: [food: string | null, parts: number | null]; parts?: string[] }, boolean]>([
    ['whole', { meal: ['t1', null] }, false],
    ['without its food', { meal: ['zz', null] }, false],
    ['without its meal', {}, false],
    ['a bowl of two, without its foods', { meal: [null, 2], parts: ['y1', 'y2'] }, false],
    ['a bowl of two, one a treat and one without its food', { meal: [null, 2], parts: ['t1', 'y2'] }, false],
    ['a bowl of two, without either part', { meal: [null, 2] }, false],
    ['a bowl of two, with one part', { meal: [null, 2], parts: ['t1'] }, false],
    ['a real meal, whole', { meal: ['f1', null] }, true],
  ])('another phone’s treat, pulled in part, puts nothing off: %s', async (_name, { meal, parts = [] }, stays) => {
    run(`INSERT INTO food_items_cache (id, brand, product_name, format, food_type) VALUES ('t1', '', 'Bites', 'other', 'treat')`);
    await open();
    mockRead = unreached;
    const id = event('meal', new Date(2026, 11, 21, 11, 30).toISOString());
    if (meal) run(`INSERT INTO meals (id, event_id, pet_id, food_item_id, component_count, synced) VALUES (?, ?, ?, ?, ?, 1)`, `m-${id}`, id, NYX.id, ...meal);
    parts.forEach((food, i) => run(`INSERT INTO meal_components (id, event_id, pet_id, position, food_item_id, food_label, share_source, updated_at) VALUES (?, ?, ?, ?, ?, 'x', 'unknown', ?)`, `${id}-${i}`, id, NYX.id, i, food, NOW.toISOString()));
    await act(async () => { useSyncStore.setState((s) => ({ hydrationTick: s.hydrationTick + 1 })); });
    await settle();
    expect(words()).toEqual(up);
    await minuteAt(MIDNIGHT + 1000);
    expect([known(), words()]).toEqual([true, stays ? up : down]);
  });

  it('under a warning about eating nothing goes: the server owes no such line there', async () => {
    mockSignal = { ...mockSignal, findings: [{ rank: 0, text: 'x', finding: EATING }] };
    await open();
    mockRead = unreached;
    await minuteAt(MIDNIGHT + 1000);
    await settle();
    expect([known(), has('record-summary')]).toEqual([true, true]);
  });

  describe('and the visit or trial it speaks from moves on (CUL-3504)', () => {
    const visit = (id: string, day: string, channel: string) => run(`INSERT INTO vet_visits (id, pet_id, visited_at, channel, synced) VALUES (?, ?, ?, ?, 1)`, id, NYX.id, day, channel);
    const trial = (target: number, ended: string | null = null) => run(`INSERT INTO diet_trials (id, pet_id, started_at, target_duration_days, status, ended_at, synced) VALUES ('t', ?, ?, ?, 'active', ?, 1)`, NYX.id, key(80), target, ended);
    // Believed until this many days past its plan, so this one's last day is today.
    const TODAY_IS_LAST = 81 - TRIAL_OVERRUN_GRACE_DAYS;
    // Fed at noon today, so the last meal is owed by neither midnight below.
    beforeEach(() => {
      const id = event('meal', NOW.toISOString());
      run(`INSERT INTO meals (id, event_id, pet_id, food_item_id, intake_rating, synced) VALUES (?, ?, ?, 'f1', 'all', 1)`, `m-${id}`, id, NYX.id);
    });
    it.each<[string, () => void, boolean]>([
      ['nothing to move', () => {}, true],
      ['a visit today', () => visit('now', key(0), 'in_clinic'), false],
      ['a call today', () => visit('now', key(0), 'phone'), true],
      ['a trial whose planned end passes', () => trial(TODAY_IS_LAST), false],
      ['a trial with a day more', () => trial(TODAY_IS_LAST + 1), true],
      ['a trial that was ended', () => trial(TODAY_IS_LAST, key(5)), true],
    ])('left open past midnight with no connection: %s', async (_name, add, stays) => {
      add();
      await open();
      await minuteAt(MIDNIGHT - 60_000);
      expect(words()).toEqual(up);
      mockRead = unreached;
      await minuteAt(MIDNIGHT + 1000);
      expect([known(), words()]).toEqual([true, stays ? up : down]);
      await settle();
      expect(words()).toEqual(stays ? up : down);
    });

    it('a visit moved and sent, and no connection since: the words go', async () => {
      await open();
      mockRead = unreached;
      run(`UPDATE vet_visits SET visited_at = ? WHERE id = 'v'`, key(12));
      await act(async () => { useSyncStore.getState().bumpHydrationTick(); });
      await settle();
      expect([known(), words()]).toEqual([true, down]);
    });

    // The server still answers in the second: an answer this phone can't check is not drawn.
    it.each<[string, string, () => Promise<void>]>(['vet_visits', 'diet_trials'].flatMap((table): [string, string, () => Promise<void>][] => [
      [table, 'behind a number', () => recheckSummary(NYX.id)],
      [table, 'on the page', async () => { mockRead = served(); useSyncStore.getState().bumpHydrationTick(); }],
    ]))('%s that can’t be read, %s: the words go', async (table, _where, check) => {
      await open();
      expect(words()).toEqual(up);
      const said = jest.spyOn(console, 'error').mockImplementation(() => {});
      mockRead = unreached;
      mockRaw.exec(`ALTER TABLE ${table} RENAME TO away`);
      await act(check);
      await settle();
      expect(useRecordSummaryStore.getState().slot).toBeNull();
      expect(said).toHaveBeenCalled();
      said.mockRestore();
    });
  });

  it('three days old, by the clock alone', async () => {
    mockSignal = { ...mockSignal, findings: [{ rank: 0, text: 'x', finding: EATING }] };
    await open();
    mockRead = never;
    await minuteAt(NOW.getTime() + 72 * 3_600_000);
    expect(has('record-summary')).toBe(true);
    await minuteAt(NOW.getTime() + 72 * 3_600_000 + 1000);
    expect([known(), has('record-summary')]).toEqual([true, false]);
  });
});

describe('criterion 20: a tap shows exactly that many entries', () => {
  it('and Show everything goes back', async () => {
    await open();
    expect(shown('record-summary')).toContain('Nyx had 3 vomits , and 7 in all.'.replace(' ,', ','));
    const [three] = screen.getAllByTestId('ai-number');
    fireEvent.press(three);
    await settle();
    expect(shown('record-source-bar')).toContain('3 vomits, Dec 8 to 21');
    expect(screen.getAllByTestId(/^record-day-\d/).map((d) => d.props.testID)).toEqual([2, 4, 9].map((a) => `record-day-${key(a)}`));
    expect(has('record-summary')).toBe(false);
    expect(has('record-search-input')).toBe(false);
    fireEvent.press(screen.getByTestId('record-source-clear'));
    await settle();
    expect([has('record-source-bar'), has('record-summary')]).toEqual([false, true]);
  });

  it('an entry changed while its bar is up: the bar stops saying the number (pass 4, 5)', async () => {
    await open();
    fireEvent.press(screen.getAllByTestId('ai-number')[0]);
    await settle();
    expect(shown('record-source-bar')).toContain('3 vomits, Dec 8 to 21');
    run('UPDATE events SET event_type = ? WHERE id = ?', 'other', 'vomit-67');
    await act(async () => { useSyncStore.getState().bumpHydrationTick(); });
    await settle();
    await settle();
    expect(shown('record-source-bar')).toContain('The entries behind that number');
    expect(shown('record-source-bar')).not.toMatch(/\d vomit/);
  });

  it('a number this phone counts differently takes all of it down: words, names and notes', async () => {
    const wrong = ANSWER();
    wrong.summary[0][1] = recent(4);
    mockRead = served(wrong);
    await open();
    expect([has('record-summary'), has('record-chart-pin'), anyAi()]).toEqual([false, false, false]);
  });

  it('so does an entry removed while it is up', async () => {
    await open();
    run('UPDATE events SET deleted_at = ? WHERE id = ?', NOW.toISOString(), 'vomit-67');
    mockRead = async () => { throw new Error('offline'); };
    await act(async () => { useSyncStore.getState().bumpHydrationTick(); });
    await settle();
    expect(has('record-summary')).toBe(false);
  });
});

describe('what is on the page', () => {
  it('is headed, dated, and opens the rest; every number is a 44pt button', async () => {
    await open();
    expect(shown('record-summary')).toMatch(/^Written by AI.*Written Dec 21/);
    expect(shown('record-summary')).not.toContain('Yellow');
    fireEvent.press(screen.getByTestId('record-summary-more'));
    expect(shown('record-summary')).toContain('You wrote “Yellow with foam”.');
    expect(screen.getAllByTestId('ai-words')[0].props.accessibilityLabel).toBe('Nyx had 3 vomits, and 7 in all.');
    for (const button of within(screen.getByTestId('record-summary')).getAllByTestId('ai-number')) {
      const { hitSlop, style } = button.props as { hitSlop: { top: number; bottom: number }; style: object | object[] };
      const { minHeight } = Object.assign({}, ...[style].flat()) as { minHeight: number };
      expect(minHeight + hitSlop.top + hitSlop.bottom).toBeGreaterThanOrEqual(44);
    }
  });

  const lay = (id: string, height: number) => act(() => { fireEvent(screen.getByTestId(id), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 390, height } } }); });
  const measured = (height: number) => act(() => { fireEvent(screen.getByTestId('record-summary').parent!, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 390, height } } }); });
  it('where it would leave the entries no room it heads them, whole, and never stands in both places', async () => {
    mockRead = none('no_summary');
    await open();
    lay('record-list', 300);
    mockRead = served();
    await act(async () => { useSyncStore.getState().bumpHydrationTick(); });
    await settle();
    measured(201);
    expect([has('record-summary-tuck'), has('record-summary-below')]).toEqual([false, true]);
    expect(within(screen.getByTestId('record-list')).getAllByTestId('record-summary')).toHaveLength(1);
    expect(screen.getAllByTestId('record-summary')).toHaveLength(1);
    fireEvent.press(screen.getByTestId('record-summary-more'));
    expect(shown('record-summary')).toContain('Yellow with foam');
    fireEvent.press(screen.getByTestId('record-view-vomit'));
    await settle();
    expect(has('record-summary')).toBe(false);
  });

  it('where it fits it stays above the chart, and opening the rest does not move it', async () => {
    mockRead = none('no_summary');
    await open();
    lay('record-list', 300);
    mockRead = served();
    await act(async () => { useSyncStore.getState().bumpHydrationTick(); });
    await settle();
    measured(200);
    fireEvent.press(screen.getByTestId('record-summary-more'));
    measured(360);
    expect([has('record-summary-tuck'), has('record-summary-below')]).toEqual([true, false]);
  });

  it('the rest scrolls with its line on cause still under it', async () => {
    const cause = 'It doesn’t show the food was the cause.';
    mockRead = served({ ...ANSWER(), more: [...ANSWER().more, [{ t: cause }]] });
    await open();
    expect(shown('record-summary')).not.toContain(cause);
    fireEvent.press(screen.getByTestId('record-summary-more'));
    expect(shown('record-summary')).toContain(cause);
    expect(shown('record-summary-rest')).toContain('Yellow with foam');
    expect(shown('record-summary-rest')).not.toContain(cause);
  });

  it.each([[300, 154, 0], [108, 154, 54], [68, 154, 94]])('with %i of entries, a note %i tall rises %i, so its line on cause is on the screen', async (room, tall, rise) => {
    mockRead = served({ ...ANSWER(), notes: [{ ...ANSWER().notes[0], caveat: 'It doesn’t show the food was the cause.' }] });
    await open();
    lay('record-list', room);
    for (let i = 0; i < 9 && !has('record-chart-note'); i++) {
      act(() => { fireEvent(screen.getByTestId('record-chart'), 'accessibilityAction', { nativeEvent: { actionName: 'decrement' } }); });
      await settle();
    }
    // The summary gives it its room, and takes it back when the note is closed.
    expect(useRecordSummaryStore.getState().noted).toBe(true);
    lay('record-chart-note-place', 200);
    lay('record-chart-note', tall);
    const style = StyleSheet.flatten(screen.getByTestId('record-chart-note').props.style);
    // 8pt kept clear under it.
    expect(style).toMatchObject({ maxHeight: room - 8 + 200, transform: [{ translateY: -rise }] });
    // The scroller holds the sentence only.
    const sentence = screen.getByTestId('record-chart-note').children[0] as unknown as Node;
    expect(textOf(sentence)).not.toContain('It doesn’t show');
    expect(shown('record-chart-note')).toContain('It doesn’t show the food was the cause.');
    fireEvent.press(screen.getByTestId('record-chart-note-close'));
    expect(useRecordSummaryStore.getState().noted).toBe(false);
  });

  // Past the size where the whole page scrolls as one, the chart is one of the list's own rows.
  it('at the largest text the summary scrolls with the page, and a note stands under the chart, whole', async () => {
    mockScale = 3;
    mockRead = served({ ...ANSWER(), notes: [{ ...ANSWER().notes[0], caveat: 'It doesn’t show the food was the cause.' }] });
    await open();
    expect(within(screen.getByTestId('record-list')).getAllByTestId('record-summary')).toHaveLength(1);
    lay('record-list', 300);
    measured(600);
    expect([has('record-summary-tuck'), has('record-summary-below')]).toEqual([true, false]);
    fireEvent.scroll(screen.getByTestId('record-list'), { nativeEvent: { contentOffset: { x: 0, y: 200 }, contentSize: { width: 390, height: 3000 }, layoutMeasurement: { width: 390, height: 300 } } });
    expect(useRecordSummaryStore.getState().tucked).toBe(false);
    for (let i = 0; i < 9 && !has('record-chart-note'); i++) {
      act(() => { fireEvent(screen.getByTestId('record-chart'), 'accessibilityAction', { nativeEvent: { actionName: 'decrement' } }); });
      await settle();
    }
    lay('record-chart-note', 400);
    const style = StyleSheet.flatten(screen.getByTestId('record-chart-note').props.style);
    expect([style.position, style.maxHeight, style.transform, style.opacity]).toEqual([undefined, undefined, undefined, undefined]);
    expect(shown('record-chart-note')).toContain('It doesn’t show the food was the cause.');
    expect(useRecordSummaryStore.getState().noted).toBe(false);
  });

  it('a page that starts to scroll as one forgets the room it measured', async () => {
    const view = await open();
    lay('record-list', 100);
    act(() => useRecordSummaryStore.getState().setBelow('x'));
    mockScale = 3;
    view.rerender(<RecordScreen />);
    act(() => { useSyncStore.getState().bumpHydrationTick(); });
    await settle();
    expect([useRecordSummaryStore.getState().room, useRecordSummaryStore.getState().below]).toEqual([null, null]);
  });

  it('steps aside off All, and once the entries are scrolled', async () => {
    await open();
    fireEvent.press(screen.getByTestId('record-view-vomit'));
    await settle();
    expect(has('record-summary')).toBe(false);
    // The chart keeps the note about this symptom.
    expect(has('record-chart-pin')).toBe(true);
    fireEvent.press(screen.getByTestId('record-view-all'));
    await settle();
    act(() => useRecordSummaryStore.getState().setTucked(true));
    expect(screen.getByTestId('record-summary-tuck', { includeHiddenElements: true }).props.pointerEvents).toBe('none');
  });

  it('a chapter wears AI’s name with who named it and what it doesn’t show, in the list', async () => {
    await open();
    const chapter = shown(`record-chapter-${key(VISIT + 1)}`);
    expect(chapter).toContain('On Harbor Whitefish');
    expect(chapter).toContain('Named by AI. It doesn’t show the food was the cause.');
  });

  it('a noted week opens its note at a VoiceOver swipe and says it, and the X closes it', async () => {
    const said = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => {});
    await open();
    const chart = () => screen.getByTestId('record-chart');
    for (let i = 0; i < 9 && !has('record-chart-note'); i++) {
      act(() => { fireEvent(chart(), 'accessibilityAction', { nativeEvent: { actionName: 'decrement' } }); });
      await settle();
    }
    expect(chart().props.accessibilityValue.text).toContain('has a note written by AI');
    expect(shown('record-chart-note')).toContain('The most in any week');
    expect(shown('record-chart-note')).toContain('Nyx had 4 vomits.');
    expect(shown('record-chart-note')).toContain('Written by AI Dec 21');
    expect(said.mock.calls.flat().join()).toContain('The most in any week. Nyx had 4 vomits.');
    // Over the chapter AI named, the caption says so too.
    expect(shown('record-caption')).toContain('Named by AI.');
    // The caption is one button now, so its spoken words are given whole.
    expect(screen.getByTestId('record-caption').props.accessibilityLabel).toContain('It doesn’t show the food was the cause.');
    fireEvent.press(screen.getByTestId('record-chart-note-close'));
    expect(has('record-chart-note')).toBe(false);
    said.mockRestore();
  });
});

describe('when it is read, and when it goes', () => {
  it('no answer is the plain page with no word said, and a new one is asked for once', async () => {
    mockRead = none('no_summary');
    mockWrite = none('rejected');
    await open();
    expect(anyAi()).toBe(false);
    expect(calls()).toEqual(['read', 'write']);
    await act(async () => { useSyncStore.getState().bumpHydrationTick(); });
    await settle();
    expect(calls()).toEqual(['read', 'write', 'read']);
  });

  it('a written one is read, and only then shown', async () => {
    mockRead = none('no_summary');
    mockWrite = async () => { mockRead = served(); return { data: { ok: true, written: '2026-12-21' }, error: null }; };
    await open();
    await settle();
    expect(calls()).toEqual(['read', 'write', 'read']);
    expect(has('record-summary')).toBe(true);
  });

  it.each(['warning_unread', 'consent_needed', 'flag_off'])('after %s nothing is asked to be written', async (reason) => {
    mockRead = none(reason);
    await open();
    expect(calls()).toEqual(['read']);
  });

  // CUL-3529: a build whose words the server no longer counts holds a yes that reads as standing.
  it('a yes the server no longer counts is the plain page, now and after saying yes again: nothing written, no wait, no error', async () => {
    const plain = () => expect([has('record-summary'), has('record-chart-pin'), has('record-summary-writing'), has('record-reading-card'), anyAi()]).toEqual([false, false, false, false, false]);
    mockRead = none('consent_needed');
    await open();
    plain();
    expect(calls()).toEqual(['read']);
    act(() => useRecordSummaryStore.getState().allowed());
    await act(async () => { useSyncStore.getState().bumpHydrationTick(); });
    await settle();
    plain();
    expect(calls()).toEqual(['read', 'read']);
    expect(shown('record-screen')).not.toMatch(/Couldn't|didn't save|Try again/);
  });

  it('with no signal, a meal changed to refused and sent takes it down, however slow this phone’s clock', async () => {
    const meal = mockRaw.prepare("SELECT e.id FROM events e JOIN meals m ON m.event_id = e.id WHERE m.intake_rating = 'all' LIMIT 1").get() as { id: string };
    await open();
    expect(has('record-summary')).toBe(true);
    mockRead = async () => ({ data: null, error: { name: 'FunctionsFetchError' } });
    // By this phone's clock, five minutes before the summary was written.
    run("UPDATE meals SET intake_rating = 'refused', updated_at = ? WHERE event_id = ?", new Date(NOW.getTime() - 300_000).toISOString(), meal.id);
    await act(async () => { useSyncStore.getState().bumpHydrationTick(); });
    await settle();
    expect(has('record-summary')).toBe(false);
  });

  it('with no signal the last one stays, and an entry not sent yet takes it down until the server has answered', async () => {
    await open();
    mockRead = async () => ({ data: null, error: { name: 'FunctionsFetchError' } });
    await act(async () => { useSyncStore.getState().bumpHydrationTick(); });
    await settle();
    expect(has('record-summary')).toBe(true);
    const id = event('meal', at(0, 10), null, 0);
    await act(async () => { useSyncStore.getState().bumpHydrationTick(); });
    await settle();
    expect(has('record-summary')).toBe(false);
    const asked = calls().length;
    // It lands, and this phone still has no answer about the record as it is now.
    run('UPDATE events SET synced = 1 WHERE id = ?', id);
    await act(async () => { useSyncStore.getState().bumpHydrationTick(); });
    await settle();
    expect(has('record-summary')).toBe(false);
    expect(calls()).toHaveLength(asked + 1);
    mockRead = served();
    await act(async () => { useSyncStore.getState().bumpHydrationTick(); });
    await settle();
    expect(has('record-summary')).toBe(true);
  });

  it('AI reading turned off takes the words off the phone, so turning it on shows none the server deleted', async () => {
    await open();
    expect(useRecordSummaryStore.getState().slot).not.toBeNull();
    mockRead = () => new Promise(() => {});
    // Settings stands over Record, so Record is not in view when this is given.
    mockFocused = false;
    act(() => useAiConsentStore.getState().setRow('u', { granted: false, copyVersion: '', source: 'settings', decidedAt: '' }));
    await settle();
    expect(useRecordSummaryStore.getState().slot).toBeNull();
    mockFocused = true;
    act(() => useAiConsentStore.getState().setRow('u', { granted: true, copyVersion: '', source: 'settings', decidedAt: '' }));
    await settle();
    expect(has('record-summary')).toBe(false);
  });

  it('details marked on a photo take the words, the names and the notes down, and an answer asked for before then can’t bring them back (CUL-3630)', async () => {
    await open();
    expect([has('record-summary'), has('record-chart-pin')]).toEqual([true, true]);
    // A read on its way, from before the mark.
    let answer!: (v: unknown) => void;
    mockRead = () => new Promise((r) => { answer = r; });
    await act(async () => { useSyncStore.setState((s) => ({ hydrationTick: s.hydrationTick + 1 })); });
    await settle();
    const before = calls().length;
    let save!: PhotoSave;
    act(() => { save = usePhotoMarkStore.getState().marked('ev-1'); });
    expect([has('record-summary'), has('record-chart-pin'), anyAi()]).toEqual([false, false, false]);
    answer(await served()());
    await settle();
    expect(useRecordSummaryStore.getState().slot).toBeNull();
    // Not saved, so the server's copy is short of it: nothing is asked, whatever else moves.
    mockRead = served();
    await act(async () => { useSyncStore.setState((s) => ({ hydrationTick: s.hydrationTick + 1 })); });
    await settle();
    expect([calls().length, has('record-summary')]).toEqual([before, false]);
    // Saved: asked again at once, and what the server still stands by is drawn.
    await act(async () => { usePhotoMarkStore.getState().saved(save); });
    await settle();
    expect([calls().slice(before)[0], has('record-summary')]).toEqual(['read', true]);
  });

  it('nor can one asked for with the page away, as a read of a photo lands (CUL-3630)', async () => {
    await open();
    let answer!: (v: unknown) => void;
    mockRead = () => new Promise((r) => { answer = r; });
    await act(async () => { useSyncStore.setState((s) => ({ hydrationTick: s.hydrationTick + 1 })); });
    await settle();
    mockFocused = false;
    act(() => usePhotoMarkStore.getState().read());
    answer(await served()());
    await settle();
    expect(useRecordSummaryStore.getState().slot).toBeNull();
    mockFocused = true;
    mockRead = served();
    await act(async () => { mockFocus?.(); });
    await settle();
    expect(has('record-summary')).toBe(true);
  });

  // CUL-3586: a no given on another phone. This one hears of it only by asking, so each time the owner
  // brings more of the words onto the page, or pulls for what is new, it asks.
  describe('a no given on another phone', () => {
    const EATING = { type: 'intake_decline', priorityClass: 'safety', trigger: 'consecutive_low', species: 'cat', daysBelowBaseline: 3, refusedFoodLabel: null, ratedMealsConsidered: 9, lastGoodMealIso: new Date(NOW.getTime() - 20 * 3_600_000).toISOString() };
    const parts = () => [has('record-summary'), has('record-chart-pin'), has('record-chart-note'), anyAi()];
    const toNote = async () => {
      for (let i = 0; i < 9 && !has('record-chart-note'); i++) {
        act(() => { fireEvent(screen.getByTestId('record-chart'), 'accessibilityAction', { nativeEvent: { actionName: 'decrement' } }); });
        await settle();
      }
    };
    /** The page before the no, and the owner's act that comes after it. */
    const search = async () => { act(() => useHistoryScopeStore.getState().openSearch(NYX.id)); await settle(); };
    const pull = async () => { await act(async () => { await screen.UNSAFE_getByType(RefreshControl).props.onRefresh(); }); };
    const MOMENTS: [string, number, () => Promise<void>, () => Promise<void>][] = [
      ['Read the rest', 1, async () => {}, async () => { fireEvent.press(screen.getByTestId('record-summary-more')); }],
      ['a note opened on the chart', 1, async () => {}, toNote],
      ['a note opened at the largest text', 3, async () => {}, toNote],
      ['back to All from another view', 1, async () => { fireEvent.press(screen.getByTestId('record-view-vomit')); await settle(); }, async () => { fireEvent.press(screen.getByTestId('record-view-all')); }],
      ['a pull to refresh', 1, async () => {}, pull],
      ['a note opened with search open', 1, search, toNote],
      ['a pull to refresh with search open', 1, search, pull],
    ];
    // The owner's touch retires the read before it, but never what that read came back with.
    it.each(['consent_needed', 'flag_off'])('%s on its way as the owner touches the page again is still heard, with no signal for the second read', async (reason) => {
      await open();
      let first!: (v: unknown) => void;
      mockRead = () => new Promise((r) => { first = r; });
      fireEvent.press(screen.getByTestId('record-summary-more'));
      await settle();
      mockRead = async () => ({ data: null, error: { name: 'FunctionsFetchError' } });
      fireEvent.press(screen.getByTestId('record-summary-more'));
      fireEvent.press(screen.getByTestId('record-summary-more'));
      await settle();
      expect(has('record-summary')).toBe(true);
      first(await none(reason)());
      await settle();
      expect([useRecordSummaryStore.getState().slot, ...parts()]).toEqual([null, false, false, false, false]);
    });

    it('a yes from before the no, landing after it, puts nothing back', async () => {
      await open();
      let first!: (v: unknown) => void;
      mockRead = () => new Promise((r) => { first = r; });
      fireEvent.press(screen.getByTestId('record-summary-more'));
      await settle();
      mockRead = none('consent_needed');
      await act(async () => { useRecordSummaryStore.getState().look(); });
      await settle();
      first(await served()());
      await settle();
      expect(parts()).toEqual([false, false, false, false]);
    });

    // The server gave this yes before the no, and it is the newest read, so nothing else would drop it.
    it.each<[string, () => void]>([
      ['the same Record', () => { fireEvent.press(screen.getByTestId('record-summary-more')); fireEvent.press(screen.getByTestId('record-summary-more')); }],
      ['a second Record, open over the first', () => { renderHook(() => useKeepSummary(NYX.id, true)); }],
    ])('a yes from before the no, the last to land, puts nothing back: %s', async (_name, secondRead) => {
      const page = await open();
      // `renderHook` takes `screen` over, so the page is asked by name.
      const words = () => ['record-summary', 'record-chart-pin'].map((id) => page.queryAllByTestId(id).length > 0);
      expect(words()).toEqual([true, true]);
      const reads: ((v: unknown) => void)[] = [];
      mockRead = () => new Promise((r) => { reads.push(r); });
      fireEvent.press(screen.getByTestId('record-summary-more'));
      await settle();
      secondRead();
      await settle();
      expect(reads).toHaveLength(2);
      const yes = await served()();
      // Asked again after it, and there is no signal by then.
      mockRead = async () => ({ data: null, error: { name: 'FunctionsFetchError' } });
      const [no, late] = _name === 'the same Record' ? [reads[0], reads[1]] : [reads[1], reads[0]];
      no(await none('consent_needed')());
      await settle();
      expect(words()).toEqual([false, false]);
      const asked = calls().length;
      late(yes);
      await settle();
      expect(calls().slice(asked)).toEqual(['read']);
      expect([useRecordSummaryStore.getState().slot, ...words()]).toEqual([null, false, false]);
      // A yes that stands is still heard.
      mockRead = served();
      await act(async () => { useRecordSummaryStore.getState().look(); });
      await settle();
      expect(words()).toEqual([true, true]);
    });

    // An answer over a day old is still drawn while a new one is asked for, which can take minutes.
    it.each(['consent_needed', 'no_consent', 'flag_off'])('%s in reply to asking for a new one takes the words down, for good', async (reason) => {
      mockRead = served(ANSWER(), new Date(NOW.getTime() - 30 * 3_600_000));
      let reply!: (v: unknown) => void;
      mockWrite = () => new Promise((r) => { reply = r; });
      await open();
      expect([calls(), has('record-summary'), has('record-chart-pin')]).toEqual([['read', 'write'], true, true]);
      mockRead = async () => ({ data: null, error: { name: 'FunctionsFetchError' } });
      reply(await none(reason)());
      await settle();
      expect([useRecordSummaryStore.getState().slot, ...parts()]).toEqual([null, false, false, false, false]);
      await act(async () => { useRecordSummaryStore.getState().look(); });
      await settle();
      expect(parts()).toEqual([false, false, false, false]);
    });

    it('any other reply to it leaves the words as they are', async () => {
      mockRead = served(ANSWER(), new Date(NOW.getTime() - 30 * 3_600_000));
      mockWrite = none('model_failed');
      await open();
      expect([calls(), has('record-summary')]).toEqual([['read', 'write'], true]);
    });

    // CUL-3677: a suggestion tapped in it can quote a note.
    describe('and the Ask conversation open on this one', () => {
      const talk = () => { useAskStore.getState().startNew(); useAskStore.getState().pushQuestion('Was there blood like you noted on Tuesday?', true); };
      const turns = () => useAskStore.getState().askTurns().length;
      const NO = () => ({ ...YES(), granted: false });
      const look = async () => { await act(async () => { useRecordSummaryStore.getState().look(); }); await settle(); };

      it.each(['record_reading', 'ai_boundary'])('a yes to %s taken back ends it, and one begun since stands', async (scope) => {
        await open();
        talk();
        mockConsent[scope] = NO();
        mockRead = none('consent_needed');
        await look();
        expect([turns(), has('record-summary')]).toEqual([0, false]);
        talk();
        await look();
        expect(turns()).toBe(1);
      });

      it.each(['consent_needed', 'no_consent'])('%s in reply to asking for a new summary ends it too', async (reason) => {
        mockRead = served(ANSWER(), new Date(NOW.getTime() - 30 * 3_600_000));
        let reply!: (v: unknown) => void;
        mockWrite = () => new Promise((r) => { reply = r; });
        await open();
        talk();
        mockConsent.record_reading = NO();
        reply(await none(reason)());
        await settle();
        expect(turns()).toBe(0);
      });

      it.each<[string, string, Row | 'fails']>([
        ['the switch going off', 'flag_off', NO()],
        ['a refusal while the yes stands', 'consent_needed', YES()],
        ['a refusal with no connection to ask again', 'consent_needed', 'fails'],
      ])('%s keeps it, and the words still go', async (_name, reason, record) => {
        await open();
        talk();
        mockConsent.record_reading = record;
        mockRead = none(reason);
        await look();
        expect([turns(), has('record-summary')]).toEqual([1, false]);
      });

      it('a no that could not be read again is heard at the next touch', async () => {
        await open();
        talk();
        mockConsent.record_reading = 'fails';
        mockRead = none('consent_needed');
        await look();
        expect(turns()).toBe(1);
        mockConsent.record_reading = NO();
        await look();
        expect(turns()).toBe(0);
      });
    });

    describe.each(MOMENTS)('%s', (_name, scale, before, act_) => {
      beforeEach(async () => {
        mockScale = scale;
        mockSignal = signal([{ rank: 0, text: 'x', finding: EATING }]);
        await open();
        await before();
        expect(useRecordSummaryStore.getState().slot?.drawn).toBeTruthy();
      });

      it.each(['consent_needed', 'flag_off'])('takes every word down on %s, for good, and the warning stays', async (reason) => {
        const warned = shown('record-warning-text');
        mockRead = none(reason);
        await act_();
        await settle();
        expect(parts()).toEqual([false, false, false, false]);
        expect(useRecordSummaryStore.getState().slot).toBeNull();
        // No connection after it: nothing is left on the phone to come back.
        mockRead = async () => ({ data: null, error: { name: 'FunctionsFetchError' } });
        await act(async () => { useSyncStore.getState().bumpHydrationTick(); });
        await settle();
        expect(parts()).toEqual([false, false, false, false]);
        expect(shown('record-warning-text')).toBe(warned);
      });

      it('with no connection the words stay, and so does the warning', async () => {
        const asked = calls().length;
        mockRead = async () => ({ data: null, error: { name: 'FunctionsFetchError' } });
        await act_();
        await settle();
        expect(calls().slice(asked)).toEqual(['read']);
        expect(useRecordSummaryStore.getState().slot?.drawn).toBeTruthy();
        expect([has('record-warning-text'), anyAi()]).toEqual([true, true]);
      });
    });
  });

  it('a removed pet and a sign out leave nothing in memory', async () => {
    await open();
    expect(useRecordSummaryStore.getState().slot).not.toBeNull();
    act(() => usePetStore.setState({ activePet: null, pets: [] }));
    expect(useRecordSummaryStore.getState().slot).toBeNull();
  });
});

describe('the ask', () => {
  beforeEach(() => { mockConsent.record_reading = null; mockRead = none('no_summary'); });
  const press = async (id: string) => { fireEvent.press(screen.getByTestId(id)); await settle(); };

  it('nothing is read of the summary before the answer; Not now is a no that is kept', async () => {
    await open();
    expect(shown('record-reading-card')).toContain("Written by AI from Nyx's record.");
    expect(calls()).toEqual([]);
    await press('record-reading-not-now');
    expect(mockAsked).toContain('no record_reading');
    expect(has('record-reading-card')).toBe(false);
    screen.unmount();
    useRecordReadingStore.getState().reset();
    await open();
    expect(has('record-reading-card')).toBe(false);
  });

  it('the whole ask is read first; closing it writes nothing, and a yes is on record before it counts', async () => {
    await open();
    await press('record-reading-open');
    const sheet = tree();
    expect(sheet).toContain('Claude, an AI made by Anthropic');
    expect(mockAsked.filter((a) => /^(yes|no|insert)/.test(a))).toEqual([]);
    let done: (v: unknown) => void = () => {};
    mockWrite = () => new Promise((r) => { done = r; });
    await press('record-reading-yes');
    expect(mockAsked.filter((a) => /^(yes|no|insert)/.test(a))).toEqual(['insert record_reading_consent', 'yes record_reading']);
    expect(shown('record-summary-writing')).toBe('Writing the first summary. It can take a minute or two.');
    mockRead = served();
    await act(async () => done({ data: { ok: true }, error: null }));
    await settle();
    expect([has('record-summary-writing'), has('record-summary')]).toEqual([false, true]);
  });

  it('a no that did not land keeps the card and says so', async () => {
    mockWriteFails = true;
    await open();
    await press('record-reading-not-now');
    expect(shown('record-reading-card')).toContain("That didn't save.");
  });

  it('an owner who said no to AI reading is not asked; one never asked is sent to where both are', async () => {
    mockConsent.ai_boundary = { ...YES(), granted: false };
    await open();
    expect(has('record-reading-card')).toBe(false);
    screen.unmount();
    // Another owner: an answer once given is never deleted.
    useAiConsentStore.getState().reset();
    mockConsent.ai_boundary = null;
    await open();
    await press('record-reading-open');
    expect(router.push).toHaveBeenCalledWith('/settings/ai-reading');
    // Her no is kept though AI reading itself was never answered.
    await press('record-reading-not-now');
    expect(has('record-reading-card')).toBe(false);
    screen.unmount();
    useRecordReadingStore.getState().reset();
    await open();
    expect(has('record-reading-card')).toBe(false);
  });

  it('nobody is asked with too little on record, nor when the answer could not be read', async () => {
    mockConsent.record_reading = 'fails';
    await open();
    expect(has('record-reading-card')).toBe(false);
    screen.unmount();
    mockConsent.record_reading = null;
    useRecordReadingStore.getState().reset();
    run(`UPDATE events SET deleted_at = 'x' WHERE occurred_at < ?`, at(5, 0));
    await open();
    expect(has('record-reading-card')).toBe(false);
  });
});
