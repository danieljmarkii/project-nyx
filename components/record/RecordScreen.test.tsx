// Record, whole (CUL-3327; docs/nyx-record-requirements.md §9 criteria 4 and 8, and §2.3).
//
// The real reads over the real schema (`node:sqlite`), the real stores, the real chart and the
// real list, over the fixture record the pure suites agree on. Only the edges are stubbed: the
// router, the sync and the network. jest lays nothing out, so a test that needs the list to
// know where its days are feeds each mounted cell its layout, as the phone would.

jest.mock('expo-file-system', () => ({ File: class {} }));
/** What the server says of this pet's weigh-ins: some, none, or it cannot be reached. */
let mockServerWeighIns: { data: { id: string }[] | null; error: unknown } = { data: [], error: null };
let mockSession: object | null = {};
const mockFilters: unknown[][] = [];
let mockSignal: object | null = null;
/** The server says a watched photo read moved. */
const mockReadMoved = new Set<() => void>();
jest.mock('../../lib/supabase', () => {
  const query: Record<string, unknown> = {};
  for (const k of ['select', 'eq', 'lte', 'limit']) query[k] = (...args: unknown[]) => {
    mockFilters.push([k, ...args]);
    return query;
  };
  query.abortSignal = async () => mockServerWeighIns;
  // The saved Signal's own read, for a test that hands it a row. Any other finds none, as before.
  const saved: Record<string, unknown> = { maybeSingle: async () => ({ data: mockSignal, error: null }) };
  for (const k of ['select', 'eq', 'order', 'limit']) saved[k] = () => saved;
  const channel = () => {
    let moved: () => void = () => {};
    const self = {
      on: (_kind: string, _filter: object, cb: () => void) => {
        moved = cb;
        mockReadMoved.add(moved);
        return self;
      },
      subscribe: () => self,
      stop: () => mockReadMoved.delete(moved),
    };
    return self;
  };
  return {
    supabase: {
      auth: { getSession: async () => ({ data: { session: mockSession } }) },
      from: (table: string) => (table === 'ai_signals' && mockSignal !== null ? saved : query),
      channel,
      removeChannel: (c: { stop: () => void }) => c.stop(),
    },
  };
});
jest.mock('react-native-safe-area-context', () => ({
  ...jest.requireActual('react-native-safe-area-context'),
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('../../lib/sync', () => ({
  pullToRefresh: jest.fn(async () => true),
  syncPendingEvents: jest.fn(),
  syncPendingFeedingArrangements: jest.fn(),
  ensureEventAttachmentsSynced: jest.fn(),
  syncPendingVetVisits: jest.fn(),
}));
jest.mock('../../hooks/useAppActive', () => ({ useAppActive: () => true }));
jest.mock('react-native-safe-area-context', () => ({
  ...jest.requireActual('react-native-safe-area-context'),
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
}));
let mockScale = 1;
let mockWidth = 390;
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => ({ width: mockWidth, height: 844, scale: 3, fontScale: mockScale }),
}));
jest.mock('./RecordChart', () => {
  const actual = jest.requireActual('./RecordChart');
  const React = require('react');
  // The real chart, counting each time it is handed something new to draw.
  const Counted = React.memo((props: object) => {
    mockChartDraws();
    return React.createElement(actual.RecordChart, props);
  });
  return { ...actual, RecordChart: Counted };
});
const mockChartDraws = jest.fn();

const mockNavigation = {
  focused: true,
  listeners: new Set<() => void>(),
  isFocused() {
    return this.focused;
  },
  addListener(_event: 'tabPress', cb: () => void) {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  },
};
const mockFocusCallbacks = new Set<() => void>();
let mockParams: Record<string, string> = {};
jest.mock('expo-router', () => {
  const React = require('react');
  return {
    router: { push: jest.fn() },
    useLocalSearchParams: () => mockParams,
    useNavigation: () => mockNavigation,
    useFocusEffect: (cb: () => void) => {
      React.useEffect(() => {
        mockFocusCallbacks.add(cb);
        // As the router does: a screen mounted out of view has no focus until it is opened.
        if (mockNavigation.focused) cb();
        return () => mockFocusCallbacks.delete(cb);
      }, [cb]);
    },
  };
});

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { DatabaseSync } = require('node:sqlite');
let mockRaw: InstanceType<typeof DatabaseSync>;
let mockFail: ((sql: string) => boolean) | null = null;
let mockGate: Promise<void> | null = null;
let mockHold: { when: (sql: string) => boolean; gate: Promise<void> } | null = null;
let mockSlowVerdicts: Promise<void> | null = null;
/** Every row read's span, so a test can say what was NOT read. */
const mockRead = async (sql: string) => {
  if (mockGate) await mockGate;
  if (mockHold?.when(sql)) await mockHold.gate;
  if (mockFail?.(sql)) throw new Error('disk I/O error');
};
jest.mock('expo-sqlite', () => ({
  openDatabaseSync: () => ({
    getAllAsync: async (sql: string, params: unknown[] = []) => {
      await mockRead(sql);
      const rows = mockRaw.prepare(sql).all(...(params as never[]));
      if (mockSlowVerdicts && sql.includes('FROM event_ai_verdicts')) await mockSlowVerdicts;
      if (sql.includes('has_photo') && sql.includes('look_outcome')) mockRowReads.push(...(rows as { occurred_at: string }[]).map((r) => r.occurred_at));
      return rows;
    },
    getFirstAsync: async (sql: string, params: unknown[] = []) => {
      await mockRead(sql);
      return mockRaw.prepare(sql).get(...(params as never[])) ?? null;
    },
    runAsync: async (sql: string, params: unknown[] = []) => mockRaw.prepare(sql).run(...(params as never[])),
    execAsync: async (sql: string) => mockRaw.exec(sql),
  }),
}));
const mockRowReads: string[] = [];

import { AccessibilityInfo, RefreshControl, SectionList, StyleSheet } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { router } from 'expo-router';
import { CHAPTER_INPUT, LOOK_DAYS, RABBIT, TODAY, at, fixtureEntries, spell } from '../../lib/__fixtures__/recordPage';
import { theme } from '../../constants/theme';
import { shiftDay } from '../../lib/historyDays';
import { weekStartOf } from '../../lib/historyWindows';
import { BASE_SCHEMA_SQL, applyColumnUpgrades } from '../../lib/localSchema';
import { pullToRefresh } from '../../lib/sync';
import { REFRESH_NOT_REACHED } from '../../constants/refreshCopy';
import { MEDICATION_SCHEMA_SQL } from '../../lib/medications';
import { DIET_TRIAL_SCHEMA_SQL } from '../../lib/dietTrialMirror';
import { claimAnalysisChain } from '../../lib/analysisChain';
import { clearSpentTaps } from '../../lib/spentTaps';
import { toLocalDayKey } from '../../lib/utils';
import { useEventStore } from '../../store/eventStore';
import { useHistoryListStore } from '../../store/historyListStore';
import { cancelPendingSignalRegens } from '../../lib/signal';
import { defaultHistoryScope, useHistoryScopeStore } from '../../store/historyScopeStore';
import { useAuthStore } from '../../store/authStore';
import { usePetStore, type Pet } from '../../store/petStore';
import { useReducedMotionStore } from '../../store/reducedMotionStore';
import * as signalWatching from '../../lib/signalWatching';
import { useSyncStore } from '../../store/syncStore';
import { useSnackbarStore } from '../../store/snackbarStore';
import { RecordScreen } from './RecordScreen';
import { WarningStrip } from './WarningStrip';

// The fixture's own today, at local noon. Only Date is faked: the reads and the list's timers
// run (HistoryList.test's reasons).
jest.useFakeTimers({
  doNotFake: [
    'hrtime', 'nextTick', 'performance', 'queueMicrotask', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback',
    'cancelIdleCallback', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout',
  ],
});
jest.setSystemTime(at(TODAY, 12));
afterAll(() => jest.useRealTimers());

const NYX: Pet = {
  id: 'pet-1', name: 'Nyx', species: 'cat', breed: null, date_of_birth: null, date_of_birth_precision: 'exact',
  sex: 'female', weight_kg: null, photo_path: null,
};
const MOCHI: Pet = { ...NYX, id: 'pet-2', name: 'Mochi' };

function run(sql: string, ...params: (string | number | null)[]): void {
  mockRaw.prepare(sql).run(...(params as never[]));
}
function event(id: string, type: string, iso: string, pet = NYX.id): void {
  run(
    `INSERT INTO events (id, pet_id, event_type, occurred_at, occurred_at_confidence, source, created_at, updated_at, synced)
     VALUES (?, ?, ?, ?, 'witnessed', 'manual', ?, ?, 1)`,
    id, pet, type, iso, iso, iso,
  );
}
function meal(id: string, iso: string, rating: string | null = null, food = 'food-meal', pet = NYX.id): void {
  event(id, 'meal', iso, pet);
  run('INSERT INTO meals (id, event_id, pet_id, food_item_id, intake_rating) VALUES (?, ?, ?, ?, ?)', `m-${id}`, id, pet, food, rating);
}

async function seed(): Promise<void> {
  mockRaw = new DatabaseSync(':memory:');
  for (const sql of [BASE_SCHEMA_SQL, MEDICATION_SCHEMA_SQL, DIET_TRIAL_SCHEMA_SQL]) mockRaw.exec(sql);
  await applyColumnUpgrades(async (sql: string) => {
    try {
      mockRaw.exec(sql);
    } catch {
      /* another schema constant's table */
    }
  });
  mockRaw.exec('BEGIN');
  // This phone has read the account's entries.
  run(`INSERT INTO sync_watermarks (table_name, watermark) VALUES ('events', '2027-01-01T00:00:00Z')`);
  for (const type of ['meal', 'treat']) {
    run(`INSERT INTO food_items_cache (id, brand, product_name, format, food_type) VALUES (?, 'Brand', ?, 'dry_kibble', ?)`, `food-${type}`, type, type);
  }
  fixtureEntries().forEach((e, k) => {
    if (e.type === 'meal') meal(e.id, spell(e.at, k), null, `food-${e.foodType}`);
    else event(e.id, e.type, spell(e.at, k));
    if (e.type === 'medication') run('INSERT INTO medication_administrations (id, event_id, pet_id, adherence) VALUES (?, ?, ?, ?)', `d-${e.id}`, e.id, NYX.id, e.dose ?? null);
    if (e.type === 'weight_check') run('INSERT INTO weight_checks (id, event_id, pet_id, weight_kg) VALUES (?, ?, ?, 4)', `w-${e.id}`, e.id, NYX.id);
  });
  LOOK_DAYS.forEach((day) => {
    event(`look-${day}`, 'check_in', at(day, 20).toISOString());
    run(`INSERT INTO looks (id, event_id, pet_id, outcome, words, local_day, created_at) VALUES (?, ?, ?, 'observed', '["hiding"]', ?, ?)`, `l-${day}`, `look-${day}`, NYX.id, day, at(day, 20).toISOString());
  });
  CHAPTER_INPUT.examDays.forEach((day) => run(`INSERT INTO vet_visits (id, pet_id, visited_at, clinic_name, reason, channel) VALUES (?, ?, ?, 'Riverside', 'Recheck', 'in_clinic')`, `visit-${day}`, NYX.id, day));
  run(
    `INSERT INTO diet_trials (id, pet_id, started_at, target_duration_days, status, ended_at, target_protein) VALUES ('t1', ?, ?, ?, 'completed', ?, 'rabbit')`,
    NYX.id, RABBIT.startedAt, RABBIT.targetDurationDays, RABBIT.endedAt,
  );
  mockRaw.exec('COMMIT');
}

interface RenderedNode {
  children: (RenderedNode | string)[];
}
const textOf = (node: RenderedNode | string): string => (typeof node === 'string' ? node : node.children.map(textOf).join(''));
const text = (id: string): string => textOf(screen.getByTestId(id) as unknown as RenderedNode);
const daysShown = (): string[] =>
  screen.queryAllByTestId(/^record-day-\d/).map((n) => (n.props.testID as string).slice('record-day-'.length));

const settle = () =>
  act(async () => {
    for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0));
    await new Promise((r) => setTimeout(r, 55));
  });
async function open(): Promise<void> {
  render(<RecordScreen />);
  await settle();
}

// ── The list's own geometry ──
type AnyNode = { type: unknown; props: Record<string, any>; instance: any; children: (AnyNode | string)[]; findAll: (p: (n: AnyNode) => boolean) => AnyNode[] };
const VirtualizedListClass = jest.requireActual('@react-native/virtualized-lists/Lists/VirtualizedList').default;
const HEAD = 50;
const BODY = 200;
/** Every line is given one height, so a section starts here. */
const topOf = (index: number) => index * (HEAD + BODY);
const listNode = () => (screen as unknown as { UNSAFE_root: AnyNode }).UNSAFE_root.findAll((n) => n.type === VirtualizedListClass && !n.props.horizontal)[0];
const layoutOf = (y: number, height: number) => ({ nativeEvent: { layout: { x: 0, y, width: 390, height } } });
function firstHost(node: AnyNode): AnyNode | null {
  for (const c of node.children) {
    if (typeof c === 'string') continue;
    const host = typeof c.type === 'string' ? c : firstHost(c);
    if (host) return host;
  }
  return null;
}
async function layOut(): Promise<void> {
  for (let pass = 0; pass < 3; pass++) {
    const list = listNode();
    act(() => list.instance._onLayout(layoutOf(0, 500)));
    let end = 0;
    for (const cell of list.findAll((n) => (n.type as { name?: string })?.name === 'CellRenderer' && !n.props.horizontal)) {
      const { index, cellKey } = cell.props as { index: number; cellKey: string };
      const head = index % 3 === 0;
      const top = topOf(Math.floor(index / 3)) + [0, HEAD, HEAD + BODY][index % 3];
      const height = [HEAD, BODY, 0][index % 3];
      end = Math.max(end, top + height);
      // A sticky header is laid out inside its own wrapper, so the phone reports it at 0.
      const host = firstHost(cell);
      if (host?.props.onLayout) act(() => host.props.onLayout(layoutOf(head ? 0 : top, height)));
      void cellKey;
    }
    act(() => list.instance._onContentSizeChange(390, end));
    await settle();
  }
}
/** The list moves: the owner's finger, or VoiceOver (which sends no drag). */
async function scrollTo(y: number, by: 'finger' | 'voiceover' = 'finger'): Promise<void> {
  const list = listNode();
  const e = { nativeEvent: { contentOffset: { x: 0, y }, contentSize: { width: 390, height: 1e5 }, layoutMeasurement: { width: 390, height: 500 }, zoomScale: 1 }, timeStamp: Date.now() };
  act(() => {
    if (by === 'finger') list.instance._onScrollBeginDrag(e);
    list.instance._onScroll(e);
  });
  await settle();
}
const sections = (): { key: string }[] => listNode().props.data as { key: string }[];
const step = (name: 'increment' | 'decrement') => act(() => { fireEvent(screen.getByTestId('record-chart'), 'accessibilityAction', { nativeEvent: { actionName: name } }); });
const pick = async (key: string) => {
  fireEvent.press(screen.getByTestId(`record-view-${key}`));
  await settle();
};

const search = async (words: string) => {
  fireEvent.press(screen.getByTestId('record-search'));
  await settle();
  fireEvent.changeText(screen.getByTestId('record-search-input'), words);
  fireEvent(screen.getByTestId('record-search-input'), 'submitEditing');
  await settle();
};

/** A finger on the chart (RecordChart.test's own responder events). */
function touchChart(from: number, to: number): () => void {
  let last = from;
  const ev = (x: number, t: number) => {
    const bank = { touchActive: true, startPageX: from, startPageY: 50, startTimeStamp: 1, currentPageX: x, currentPageY: 50, currentTimeStamp: t, previousPageX: last, previousPageY: 50, previousTimeStamp: t - 1 };
    last = x;
    return {
      nativeEvent: { locationX: x, locationY: 50, pageX: x, pageY: 50, touches: [], changedTouches: [], timestamp: t },
      touchHistory: { touchBank: [bank], numberActiveTouches: 1, indexOfSingleActiveTouch: 0, mostRecentTimeStamp: t },
    };
  };
  const chart = screen.getByTestId('record-chart');
  act(() => {
    fireEvent(chart, 'startShouldSetResponder', ev(from, 1));
    fireEvent(chart, 'responderGrant', ev(from, 1));
  });
  for (let i = 1; i <= 10; i++) act(() => { fireEvent(chart, 'responderMove', ev(from + ((to - from) * i) / 10, 1 + i * 10)); });
  return () => act(() => { fireEvent(chart, 'responderRelease', ev(to, 200)); });
}

beforeEach(async () => {
  await seed();
  mockServerWeighIns = { data: [], error: null };
  mockSession = {};
  mockFilters.length = 0;
  mockFail = null;
  mockGate = null;
  mockSlowVerdicts = null;
  mockHold = null;
  mockScale = 1;
  mockWidth = 390;
  mockParams = {};
  mockRowReads.length = 0;
  mockChartDraws.mockClear();
  (router.push as jest.Mock).mockClear();
  mockFocusCallbacks.clear();
  mockNavigation.focused = true;
  clearSpentTaps();
  useReducedMotionStore.setState({ reducedMotion: true } as never);
  usePetStore.setState({ activePet: NYX, pets: [NYX] });
  useHistoryScopeStore.setState({ ...defaultHistoryScope(NYX.id), pendingLanding: null });
  useHistoryListStore.getState().reset();
  useEventStore.setState({ todayEvents: [] } as never);
});
afterEach(() => mockRaw.close());

describe('the page', () => {
  it('opens on All and today: the icons, the caption, the newest day, its chapters under it', async () => {
    await open();
    expect(screen.getAllByRole('radio').map((n) => n.props.accessibilityLabel)).toEqual(['All', 'Vomiting', 'Loose stools', 'Coughs and sneezes', 'Lethargy', 'Noticed', 'Weight', 'Eating', 'Medicine']);
    expect(text('record-caption')).toMatch(/^Since the last visit.*Jan 17 to 20$/);
    expect(daysShown()[0]).toBe(TODAY);
    expect(text(`record-day-${TODAY}`)).toMatch(/^Today Jan 20/);
    // The first paint reads the newest days and nothing of last spring.
    expect(mockRowReads.length).toBeGreaterThan(0);
    expect(mockRowReads.every((iso) => iso > '2026-12')).toBe(true);
  });

  it('a view filters the chart, the caption and the entries together, and never shows one under another', async () => {
    await open();
    let release: () => void = () => {};
    mockGate = new Promise((r) => { release = r; });
    fireEvent.press(screen.getByTestId('record-view-vomit'));
    expect(screen.getByTestId('record-view-vomit').props.accessibilityState).toEqual({ checked: true });
    expect(screen.getByTestId('record-entries-waiting', { includeHiddenElements: true })).toBeTruthy();
    expect(daysShown()).toEqual([]);
    release();
    mockGate = null;
    await settle();
    expect(screen.getByTestId('record-chart').props.accessibilityLabel).toBe('Vomiting, week by week');
    expect(screen.queryAllByTestId(/^spine-node-meal/)).toEqual([]);
    expect(screen.queryAllByTestId(/^spine-node-vomit/).length).toBeGreaterThan(1);
    // Today has none yet, and nothing is said about a day that is not over.
    expect(daysShown()[0]).toBe('2027-01-19');
    expect(text('record-gap-2027-01-18')).toBe('Jan 15 to 18, no vomit logged');
  });

  it('opens an entry on its own screen, along the view it was opened from', async () => {
    await open();
    await pick('vomit');
    fireEvent.press(screen.getAllByTestId(/^spine-node-vomit/)[0]);
    expect(router.push).toHaveBeenCalledWith({ pathname: '/event/[id]', params: { id: expect.stringMatching(/^vomit/), view: 'vomit' } });
  });

  it('Weight: each weigh-in is a dot on the chart and a row that says it, with no chapter between them', async () => {
    await open();
    await pick('weight');
    expect(screen.getAllByTestId('record-chart-weight-dots', { includeHiddenElements: true })).toHaveLength(1);
    expect(screen.queryByTestId('record-chart-weight-ring', { includeHiddenElements: true })).toBeNull();
    const rows = screen.getAllByTestId(/^spine-node-weight_check/).map((n) => textOf(n as unknown as RenderedNode));
    expect(rows.length).toBeGreaterThan(0);
    rows.forEach((r) => expect(r).toContain('8.8 lb'));
    expect(screen.queryAllByTestId(/^record-chapter-/)).toEqual([]);
  });

  it('a refused, picked at or part eaten meal is always its own row (criterion 8)', async () => {
    for (const [i, rating] of ['all', 'refused', 'all', 'picked', 'some', 'all', 'all'].entries()) meal(`today-${i}-${rating}`, at(TODAY, 1 + i).toISOString(), rating);
    await open();
    for (const id of ['today-1-refused', 'today-3-picked', 'today-4-some']) expect(screen.getByTestId(`spine-node-${id}`)).toBeTruthy();
    await pick('eating');
    for (const id of ['today-1-refused', 'today-3-picked', 'today-4-some']) expect(screen.getByTestId(`spine-node-${id}`)).toBeTruthy();
    // Not vacuous: meals that were eaten do fold.
    expect(screen.queryByTestId('spine-node-today-6-all')).toBeNull();
  });

  it('sets the rows at 15 and 13, a step above every other surface', async () => {
    await open();
    const row = screen.getAllByTestId(/^spine-node-meal/)[0];
    const sizes = (row as unknown as AnyNode).findAll((n) => n.type === 'Text').map((n) => StyleSheet.flatten(n.props.style as object) as { fontSize?: number }).map((s) => s.fontSize);
    expect(sizes).toContain(15);
    expect(sizes).toContain(13);
    expect(Math.min(...sizes.filter((n): n is number => n !== undefined))).toBeGreaterThanOrEqual(11);
  });
});

describe('the chart moves the list (criterion 4)', () => {
  it('a drag shows its caption on the way, moves the entries once, on the day it settled, and reads only there', async () => {
    await open();
    await layOut();
    mockRowReads.length = 0;
    const before = daysShown();
    const up = touchChart(350, 60);
    const caption = text('record-caption');
    expect(caption).not.toMatch(/Jan/);
    await settle();
    expect(daysShown()).toEqual(before);
    expect(mockRowReads).toEqual([]);
    up();
    await settle();
    const day = daysShown()[0];
    expect(day < '2026-08-01').toBe(true);
    expect(text('record-caption')).toBe(caption);
    // The day at the top is the marker's day: its week is the caption's.
    const spoken = screen.getByTestId('record-chart').props.accessibilityValue.text as string;
    expect(caption.replace(/\s+/g, ' ')).toContain(spoken.split(', ').pop()!.trim());
    const read = mockRowReads.map((iso) => toLocalDayKey(new Date(iso)));
    // The query's own day of slack, and nothing else of the months between.
    expect(read.every((d) => d <= shiftDay(day, 1))).toBe(true);
    expect(read.every((d) => d >= shiftDay(day, -40))).toBe(true);
  });

  it('a jump inside the days already drawn scrolls to them; the marker stays where it was put', async () => {
    await open();
    await layOut();
    const offsets = jest.spyOn(VirtualizedListClass.prototype, 'scrollToOffset');
    step('decrement');
    await settle();
    const caption = text('record-caption');
    expect(caption).toMatch(/Jan 10 to 16/);
    expect(offsets).toHaveBeenCalledTimes(1);
    const { offset, animated } = offsets.mock.calls[0][0] as { offset: number; animated: boolean };
    const at16 = sections().findIndex((s) => s.key === 'day:2027-01-16');
    expect({ offset, animated }).toEqual({ offset: topOf(at16), animated: false });
    offsets.mockRestore();
    // The list arriving there is the app's own move: it takes nothing from the marker.
    await scrollTo(offset, 'voiceover');
    expect(text('record-caption')).toBe(caption);
  });

  it('a day this view has nothing on lands on the line that says so', async () => {
    await open();
    await pick('lethargy');
    step('decrement');
    step('decrement');
    step('decrement');
    await settle();
    // Its one entry is Jan 10: the marker is weeks before it, so the entries stand at the oldest.
    expect(screen.getByTestId('record-day-2027-01-10')).toBeTruthy();
  });
});

describe('the list moves the chart (criterion 4)', () => {
  it.each(['finger', 'voiceover'] as const)('by %s: the marker follows the day at the top, and the chart draws nothing', async (by) => {
    await open();
    await layOut();
    const at10 = sections().findIndex((s) => s.key === 'day:2027-01-14');
    mockChartDraws.mockClear();
    await scrollTo(topOf(at10) + HEAD + 10, by);
    expect(text('record-caption')).toMatch(/Jan 10 to 16/);
    const line = screen.UNSAFE_getAllByProps({ testID: 'record-chart-line' })[0];
    const x = (StyleSheet.flatten(line.props.style as object) as { transform: { translateX: { __getValue: () => number } }[] }).transform[0].translateX;
    expect(x.__getValue()).toBeLessThan(350);
    expect(mockChartDraws).not.toHaveBeenCalled();
    await scrollTo(0, by);
    expect(text('record-caption')).toMatch(/Jan 17 to 20/);
    // Not vacuous: the same counter sees a new view.
    await pick('vomit');
    expect(mockChartDraws).toHaveBeenCalled();
  });

  it('older days are read as the end comes near, and newer ones above a list that opened in the past', async () => {
    await open();
    for (let i = 0; i < 14; i++) step('decrement');
    await settle();
    await layOut();
    const first = daysShown()[0];
    const n = sections().length;
    expect(listNode().props.maintainVisibleContentPosition).toEqual({ minIndexForVisible: 0 });
    // The landing itself asks for nothing newer.
    expect(sections()[0].key).toBe(`day:${first}`);
    await scrollTo(10);
    expect(sections().length).toBeGreaterThan(n);
    expect(sections()[0].key > `day:${first}`).toBe(true);
    expect(sections().some((s) => s.key === `day:${first}`)).toBe(true);
    const grown = sections().length;
    act(() => listNode().props.onEndReached());
    await settle();
    expect(sections().length).toBeGreaterThan(grown);
  });
});

const comeBack = async () => {
  await act(async () => mockFocusCallbacks.forEach((cb) => cb()));
  await settle();
};

describe('the place is kept (criterion 4)', () => {
  it('back from an entry: the same view, the same day, the same days in the same list', async () => {
    await open();
    await pick('vomit');
    for (let i = 0; i < 14; i++) step('decrement');
    await settle();
    const was = { caption: text('record-caption'), days: sections().map((s) => s.key) };
    const list = listNode().instance as object;
    await comeBack();
    expect({ caption: text('record-caption'), days: sections().map((s) => s.key) }).toEqual(was);
    // The same mounted list, so its scroll is where it was.
    expect(listNode().instance === list).toBe(true);
    expect(screen.getByTestId('record-view-vomit').props.accessibilityState).toEqual({ checked: true });
  });

  it('and an entry removed there is gone from the row, its day and the caption', async () => {
    event('extra', 'vomit', at(TODAY, 9).toISOString());
    await open();
    expect(text('record-caption')).toMatch(/2 vomits|1 vomit/);
    const said = text('record-caption');
    expect(screen.getByTestId('spine-node-extra')).toBeTruthy();
    run('UPDATE events SET deleted_at = ? WHERE id = ?', new Date().toISOString(), 'extra');
    await comeBack();
    expect(screen.queryByTestId('spine-node-extra')).toBeNull();
    expect(text('record-caption')).not.toBe(said);
  });

  it('another view keeps the place in time', async () => {
    await open();
    for (let i = 0; i < 14; i++) step('decrement');
    await settle();
    const dates = text('record-caption').match(/[A-Z][a-z]{2} \d+ to .*$/)![0];
    await pick('vomit');
    expect(text('record-caption')).toContain(dates);
    expect(daysShown()[0] < '2026-11').toBe(true);
  });

  it('a re-read that a tap overtakes is still made', async () => {
    await open();
    event('late', 'vomit', at(TODAY, 9).toISOString());
    let release: () => void = () => {};
    mockGate = new Promise((r) => { release = r; });
    act(() => mockFocusCallbacks.forEach((cb) => cb()));
    fireEvent.press(screen.getByTestId('record-view-vomit'));
    release();
    mockGate = null;
    await settle();
    await settle();
    expect(screen.getByTestId('spine-node-late')).toBeTruthy();
  });

  it('past midnight, a marker on today is on the new today', async () => {
    await open();
    jest.setSystemTime(at(shiftDay(TODAY, 4), 0, 5));
    await comeBack();
    jest.setSystemTime(at(TODAY, 12));
    expect(text('record-caption')).toMatch(/Jan 24/);
    expect(daysShown()[0]).toBe(shiftDay(TODAY, 4));
  });

  it('a second tap on the tab goes to today, in the same view', async () => {
    await open();
    await pick('vomit');
    for (let i = 0; i < 14; i++) step('decrement');
    await settle();
    act(() => mockNavigation.listeners.forEach((cb) => cb()));
    await settle();
    expect(text('record-caption')).toMatch(/Jan 17 to 20/);
    expect(daysShown()[0]).toBe('2027-01-19');
    expect(screen.getByTestId('record-view-vomit').props.accessibilityState).toEqual({ checked: true });
  });

  it('another pet starts from nothing, on All', async () => {
    meal('mochi-1', at(TODAY, 8).toISOString(), null, 'food-meal', MOCHI.id);
    await open();
    await pick('vomit');
    act(() => usePetStore.setState({ activePet: MOCHI, pets: [NYX, MOCHI] }));
    expect(daysShown()).toEqual([]);
    await settle();
    expect(screen.getByTestId('record-view-all').props.accessibilityState).toEqual({ checked: true });
    expect(screen.getByTestId('spine-node-mochi-1')).toBeTruthy();
    expect(screen.getAllByRole('radio').map((n) => n.props.accessibilityLabel)).toEqual(['All', 'Weight', 'Eating']);
  });
});

describe('the oldest days', () => {
  const footOf = () => (StyleSheet.flatten(listNode().props.contentContainerStyle as object) as { paddingBottom: number }).paddingBottom;

  it('the last line can always reach the top, so a drag to it lands on it and a scroll brings the marker to it', async () => {
    await open();
    await pick('vomit');
    for (let i = 0; i < 40; i++) step('decrement');
    await settle();
    expect(listNode().props.contentContainerStyle).toBeTruthy();
    await layOut();
    // Every line is 250 tall here and the screen 500: the foot is the screen less the last line.
    const inner = (screen.UNSAFE_getAllByProps({ testID: 'record-list' })[0] as unknown as AnyNode)
      .findAll((n) => n.type === 'View' && typeof n.props.onLayout === 'function' && n.props.style === undefined);
    act(() => inner[inner.length - 1].props.onLayout(layoutOf(0, 200)));
    expect(footOf()).toBe(300);
    // Not at the record's end, the foot is only what the + button needs.
    await pick('all');
    expect(footOf()).toBe(96);
  });
});

describe('two reads at once', () => {
  /** Hold every read that matches until let go. */
  const hold = (): (() => void) => {
    let release: () => void = () => {};
    mockGate = new Promise((r) => { release = r; });
    return () => {
      release();
      mockGate = null;
    };
  };

  it('an entry logged after a pet switch on another tab is there when Record opens', async () => {
    await open();
    mockNavigation.focused = false;
    act(() => usePetStore.setState({ activePet: MOCHI, pets: [NYX, MOCHI] }));
    await settle();
    event('mv', 'vomit', at(TODAY, 9).toISOString(), MOCHI.id);
    act(() => useEventStore.setState({ todayEvents: [{ id: 'mv' }] } as never));
    await settle();
    mockNavigation.focused = true;
    await comeBack();
    expect(screen.getByTestId('spine-node-mv')).toBeTruthy();
  });

  it('older days read while the record is read again: nothing deleted comes back, and no day is lost', async () => {
    event('gone', 'vomit', at(TODAY, 9).toISOString());
    await open();
    expect(screen.getByTestId('spine-node-gone')).toBeTruthy();
    const before = sections().length;
    run('UPDATE events SET deleted_at = ? WHERE id = ?', new Date().toISOString(), 'gone');
    event('new', 'vomit', at(TODAY, 10).toISOString());
    const letGo = hold();
    act(() => mockFocusCallbacks.forEach((cb) => cb()));
    act(() => listNode().props.onEndReached());
    letGo();
    await settle();
    await settle();
    expect(screen.queryByTestId('spine-node-gone')).toBeNull();
    expect(screen.getByTestId('spine-node-new')).toBeTruthy();
    expect(sections().length).toBeGreaterThan(before);
  });

  it('and the other way round: days added while the re-read was out are still there after it', async () => {
    await open();
    const before = sections().length;
    act(() => listNode().props.onEndReached());
    act(() => mockFocusCallbacks.forEach((cb) => cb()));
    await settle();
    await settle();
    expect(sections().length).toBeGreaterThan(before);
  });

  it('a view whose read a failed re-read overtook says so, and never waits for ever', async () => {
    await open();
    const letGo = hold();
    fireEvent.press(screen.getByTestId('record-view-vomit'));
    act(() => mockFocusCallbacks.forEach((cb) => cb()));
    mockFail = () => true;
    letGo();
    await settle();
    expect(screen.queryByTestId('record-entries-waiting', { includeHiddenElements: true })).toBeNull();
    mockFail = null;
    fireEvent.press(screen.getByText('Try again'));
    await settle();
    expect(screen.queryAllByTestId(/^spine-node-vomit/).length).toBeGreaterThan(0);
  });

  describe('a photo\'s call', () => {
    const photo = (id: string, h: number, day = TODAY) => {
      event(id, 'vomit', at(day, h).toISOString());
      run(`INSERT INTO event_attachments (id, event_id, pet_id, local_uri, storage_path, mime_type, created_at) VALUES (?, ?, ?, '', 'x', 'image/jpeg', ?)`, `a-${id}`, id, NYX.id, at(TODAY, 8).toISOString());
      return claimAnalysisChain(id)!;
    };
    const verdict = (id: string) =>
      run(`INSERT INTO event_ai_verdicts (event_id, status, recommendation, updated_at) VALUES (?, 'completed', 'worth_a_call', ?)`, id, new Date().toISOString());
    const aMoment = () => act(async () => { for (let k = 0; k < 30; k++) await Promise.resolve(); });
    const holdVerdicts = (): (() => void) => {
      let release: () => void = () => {};
      mockSlowVerdicts = new Promise((r) => { release = r; });
      return release;
    };

    it('two that land together: both are on their rows', async () => {
      const chains = [photo('p1', 8), photo('p2', 10)];
      await open();
      expect(screen.getAllByText('Reading the photo…')).toHaveLength(2);
      const handOver = holdVerdicts();
      for (const [i, id] of ['p1', 'p2'].entries()) {
        verdict(id);
        chains[i].settle(true);
        await aMoment();
      }
      handOver();
      mockSlowVerdicts = null;
      await settle();
      expect(screen.getByTestId('spine-verdict-p1')).toBeTruthy();
      expect(screen.getByTestId('spine-verdict-p2')).toBeTruthy();
    });

    it.each(['during the re-read', 'after it'])('an older look that comes back %s takes nothing down', async (when) => {
      const [one, two] = [photo('p1', 8), photo('p2', 10)];
      two.settle(false);
      await open();
      const handOver = holdVerdicts();
      verdict('p1');
      one.settle(true);
      await aMoment(); // it has its answer: nothing yet for p2
      mockSlowVerdicts = null;
      verdict('p2'); // by sync
      if (when === 'after it') {
        await comeBack();
        handOver();
      } else {
        const letGo = hold();
        act(() => mockFocusCallbacks.forEach((cb) => cb()));
        await aMoment();
        handOver();
        await aMoment();
        letGo();
      }
      await settle();
      await settle();
      expect(screen.getByTestId('spine-verdict-p1')).toBeTruthy();
      expect(screen.getByTestId('spine-verdict-p2')).toBeTruthy();
    });

    it.each(['a re-read', 'older days', 'a jump'])('one that lands while %s is out stays, though that read cannot look at the photos itself', async (what) => {
      const chain = photo('p1', 8, '2027-01-16');
      await open();
      let letGo: () => void = () => {};
      mockHold = { when: (sql) => sql.includes('look_outcome'), gate: new Promise((r) => { letGo = r; }) };
      const was = listNode().instance as object;
      if (what === 'a re-read') act(() => mockFocusCallbacks.forEach((cb) => cb()));
      else if (what === 'older days') act(() => listNode().props.onEndReached());
      else step('decrement');
      await settle();
      verdict('p1');
      chain.settle(true);
      await settle();
      expect(screen.getByTestId('spine-verdict-p1')).toBeTruthy();
      mockFail = (sql) => sql.includes('event_ai_verdicts');
      mockHold = null;
      letGo();
      await settle();
      await settle();
      // The read did land: a jump is a new list, opened a week back.
      expect(listNode().instance === was).toBe(what !== 'a jump');
      if (what === 'a jump') expect(daysShown()[0]).toBe('2027-01-16');
      expect(screen.getByTestId('spine-verdict-p1')).toBeTruthy();
    });

    it('one that lands after the opening view has looked, and before it draws, is not missed', async () => {
      const chain = photo('p1', 8);
      await open();
      const handOver = holdVerdicts();
      fireEvent.press(screen.getByTestId('record-view-vomit'));
      await aMoment();
      await act(async () => { await new Promise((r) => setTimeout(r, 5)); }); // it has looked: nothing yet
      verdict('p1');
      chain.settle(true);
      await aMoment();
      handOver();
      mockSlowVerdicts = null;
      await settle();
      await settle();
      expect(screen.getByTestId('spine-verdict-p1')).toBeTruthy();
    });

    describe('when the phone cannot look its photos up (CUL-3439)', () => {
      const lookupFails = (sql: string) => sql.includes('event_ai_verdicts');
      /** The next `times` looks fail, and the ones after them answer. */
      const failNext = (times: number) => {
        let left = times;
        mockFail = (sql) => lookupFails(sql) && left-- > 0;
      };
      const called = async (id: string) => {
        photo(id, 8).settle(true);
        verdict(id);
        await open();
        expect(screen.getByTestId(`spine-verdict-${id}`)).toBeTruthy();
      };

      it('a call already seen is still there after two fast view taps', async () => {
        await called('p1');
        mockFail = lookupFails;
        fireEvent.press(screen.getByTestId('record-view-eating'));
        fireEvent.press(screen.getByTestId('record-view-vomit'));
        await settle();
        await settle();
        expect(screen.getByTestId('spine-node-p1')).toBeTruthy();
        expect(screen.getByTestId('spine-verdict-p1')).toBeTruthy();
      });

      it('and after the record is read again before the view tapped has drawn', async () => {
        await called('p1');
        mockFail = lookupFails;
        const letGo = hold();
        fireEvent.press(screen.getByTestId('record-view-vomit'));
        act(() => mockFocusCallbacks.forEach((cb) => cb()));
        letGo();
        await settle();
        await settle();
        expect(screen.getByTestId('spine-verdict-p1')).toBeTruthy();
      });

      it('and after a re-read on Noticed, which holds no entries', async () => {
        await called('p1');
        await pick('noticed');
        await comeBack();
        expect(screen.queryByTestId('spine-node-p1')).toBeNull();
        mockFail = lookupFails;
        await pick('all');
        await settle();
        expect(screen.getByTestId('spine-verdict-p1')).toBeTruthy();
      });

      it('a call that arrives is drawn though the first look for it failed', async () => {
        const chain = photo('p1', 8);
        await open();
        expect(screen.getByText('Reading the photo…')).toBeTruthy();
        verdict('p1');
        failNext(1);
        chain.settle(true);
        await settle();
        expect(screen.getByTestId('spine-verdict-p1')).toBeTruthy();
        expect(screen.queryByText('Reading the photo…')).toBeNull();
      });

      it('a call that was corrected stays corrected', async () => {
        await called('p1');
        run(`UPDATE event_ai_verdicts SET recommendation = 'monitor' WHERE event_id = 'p1'`);
        await comeBack();
        expect(screen.queryByTestId('spine-verdict-p1')).toBeNull();
        mockFail = lookupFails;
        await comeBack();
        await pick('vomit');
        await settle();
        expect(screen.getByTestId('spine-node-p1')).toBeTruthy();
        expect(screen.queryByTestId('spine-verdict-p1')).toBeNull();
      });

      it('one the server was still reading is asked for until a look answers', async () => {
        photo('p1', 8).settle(true);
        run(`INSERT INTO event_ai_verdicts (event_id, status, updated_at) VALUES ('p1', 'pending', ?)`, new Date().toISOString());
        await open();
        expect(mockReadMoved.size).toBe(1);
        run(`UPDATE event_ai_verdicts SET status = 'completed', recommendation = 'worth_a_call' WHERE event_id = 'p1'`);
        // The watch sees it land, and then the page cannot look.
        let asked = 0;
        mockFail = (sql) => lookupFails(sql) && asked++ > 0;
        act(() => mockReadMoved.forEach((tell) => tell()));
        await settle();
        expect(screen.queryByTestId('spine-verdict-p1')).toBeNull();
        expect(mockReadMoved.size).toBe(1);
        mockFail = null;
        act(() => mockReadMoved.forEach((tell) => tell()));
        await settle();
        expect(screen.getByTestId('spine-verdict-p1')).toBeTruthy();
        expect(mockReadMoved.size).toBe(0);
      });
    });

    it('one that lands while another view, or another day, is opening is on its row there', async () => {
      const chain = photo('p1', 8);
      await open();
      const letGo = hold();
      fireEvent.press(screen.getByTestId('record-view-vomit'));
      verdict('p1');
      chain.settle(true);
      await aMoment();
      letGo();
      await settle();
      await settle();
      expect(screen.getByTestId('spine-verdict-p1')).toBeTruthy();
    });
  });

  it('a jump a failed re-read overtook lands when it was asked for, never the next time something is read', async () => {
    await open();
    const letGo = hold();
    touchChart(350, 60)();
    act(() => mockFocusCallbacks.forEach((cb) => cb()));
    // The record's own read fails; the entries can be read.
    mockFail = (sql) => sql.includes('julianday');
    letGo();
    await settle();
    await settle();
    const landed = daysShown()[0];
    expect(landed < '2026-08-01').toBe(true);
    expect(screen.getByTestId('record-behind')).toBeTruthy();
    mockFail = null;
    await comeBack();
    expect(daysShown()[0]).toBe(landed);
    expect(screen.queryByTestId('record-behind')).toBeNull();
  });
});

describe('a link', () => {
  it('the widget\'s day: under everything, with the marker on it', async () => {
    mockParams = { date: '2026-09-16', src: 'widget', pet: NYX.id, ts: '1' };
    await open();
    await settle();
    expect(daysShown()[0]).toBe('2026-09-16');
    expect(text('record-caption')).toMatch(/Sep 13 to 19/);
    expect(screen.getByTestId('record-item-visit-visit-2026-09-16')).toBeTruthy();
  });

  it('naming a kind, from last summer in another view: the kind, with the marker and the entries both on today', async () => {
    await open();
    await pick('eating');
    for (let i = 0; i < 20; i++) step('decrement');
    await settle();
    expect(text('record-caption')).not.toMatch(/Jan 17 to 20/);
    act(() => { useHistoryScopeStore.getState().applyDoor(NYX.id, { filter: { kind: 'type', type: 'vomit' } }); });
    await settle();
    expect(screen.getByTestId('record-view-vomit').props.accessibilityState).toEqual({ checked: true });
    expect(text('record-caption')).toMatch(/Jan 17 to 20/);
    expect(daysShown()[0]).toBe('2027-01-19');
    // The same link again, from the past in that very view.
    for (let i = 0; i < 20; i++) step('decrement');
    await settle();
    act(() => { useHistoryScopeStore.getState().applyDoor(NYX.id, { filter: { kind: 'type', type: 'vomit' } }); });
    await settle();
    expect(text('record-caption')).toMatch(/Jan 17 to 20/);
    expect(daysShown()[0]).toBe('2027-01-19');
  });

  it.each([
    [{ filter: { kind: 'symptoms' } }, /Filter: All symptoms/, /Date range: All time/, '2027-01-19'],
    [{ filter: { kind: 'all' }, window: { kind: 'last', days: 7 } }, /Filter: All types/, /Date range: Last 7 days/, TODAY],
    [{ filter: { kind: 'type', type: 'vomit' }, window: { kind: 'last', days: 30 } }, /Filter: Vomit/, /Date range: Last 30 days/, '2027-01-19'],
  ] as const)('%j, which no icon names: that filter and those days, said on the pills, and Cancel goes back', async (link, type, range, first) => {
    await open();
    await pick('weight');
    act(() => { useHistoryScopeStore.getState().applyDoor(NYX.id, link); });
    await settle();
    expect(screen.getByLabelText(type)).toBeTruthy();
    expect(screen.getByLabelText(range)).toBeTruthy();
    expect(screen.queryByTestId('record-shelf')).toBeNull();
    expect(daysShown()[0]).toBe(first);
    fireEvent.press(screen.getByTestId('record-search-cancel'));
    await settle();
    expect(screen.getByTestId('record-view-weight').props.accessibilityState).toEqual({ checked: true });
  });

  it('over an open search: the words go, and a kind with an icon opens its own view', async () => {
    await open();
    await search('treat');
    act(() => { useHistoryScopeStore.getState().applyDoor(NYX.id, { filter: { kind: 'type', type: 'vomit' } }); });
    await settle();
    expect(screen.queryByTestId('record-search-field')).toBeNull();
    expect(screen.getByTestId('record-view-vomit').props.accessibilityState).toEqual({ checked: true });
    expect(daysShown()[0]).toBe('2027-01-19');
    await search('treat');
    act(() => { useHistoryScopeStore.getState().applyDoor(NYX.id, { filter: { kind: 'type', type: 'vomit' }, window: { kind: 'last', days: 30 } }); });
    await settle();
    expect(screen.getByTestId('record-search-input').props.value).toBe('');
    expect(daysShown()[0]).toBe('2027-01-19');
    act(() => { useHistoryScopeStore.getState().applyDoor(NYX.id, { landOn: '2026-09-16' }); });
    await settle();
    expect(screen.queryByTestId('record-search-field')).toBeNull();
    expect(daysShown()[0]).toBe('2026-09-16');
  });

  it('a symptom: its own view, coughs in the one they share', async () => {
    mockParams = { type: 'cough', ts: '2' };
    await open();
    await settle();
    expect(screen.getByTestId('record-view-cough_sneeze').props.accessibilityState).toEqual({ checked: true });
  });
});

describe('search, filters and date ranges (CUL-3331)', () => {
  const counts = () => screen.queryAllByTestId(/^record-day-counts-/).map((n) => textOf(n as unknown as RenderedNode));
  const bars = () => screen.queryAllByTestId('record-chart-match').length;

  it('what was typed is on the chart and in the entries, counts nothing, and Cancel gives back the view and the day', async () => {
    await open();
    await pick('eating');
    for (let i = 0; i < 9; i++) step('decrement');
    await settle();
    const caption = text('record-caption');
    const day = daysShown()[0];
    await search('cough');
    const coughs = new Set(fixtureEntries().filter((e) => e.type === 'cough').map((e) => toLocalDayKey(e.at)));
    // The first screens of them: the rest are read as the end comes near.
    const shown = sections().map((s) => s.key);
    expect(shown.length).toBeGreaterThan(15);
    expect(shown).toEqual([...coughs].sort().reverse().slice(0, shown.length).map((d) => `day:${d}`));
    expect(bars()).toBe(new Set([...coughs].map((d) => weekStartOf(d))).size);
    expect(text('record-caption')).toMatch(/^In your searchfound here/);
    expect(counts().join('')).toBe('');
    expect(screen.queryByTestId('record-shelf')).toBeNull();
    fireEvent.press(screen.getByTestId('record-search-cancel'));
    await settle();
    expect(screen.getByTestId('record-view-eating').props.accessibilityState).toEqual({ checked: true });
    expect(text('record-caption')).toBe(caption);
    expect(daysShown()[0]).toBe(day);
    expect(bars()).toBe(0);
  });

  it('open with nothing typed is everything, and so is a search whose words were cleared', async () => {
    await open();
    await pick('vomit');
    await search('');
    expect(daysShown()[0]).toBe(TODAY);
    expect(bars()).toBe(0);
    fireEvent.changeText(screen.getByTestId('record-search-input'), 'cough');
    fireEvent(screen.getByTestId('record-search-input'), 'submitEditing');
    await settle();
    expect(bars()).toBeGreaterThan(5);
    fireEvent.changeText(screen.getByTestId('record-search-input'), '');
    fireEvent(screen.getByTestId('record-search-input'), 'submitEditing');
    await settle();
    expect(bars()).toBe(0);
    expect(daysShown()[0]).toBe(TODAY);
  });

  it('typing rests before it is read, and a Cancel in the pause drops it', async () => {
    await open();
    await search('');
    fireEvent.changeText(screen.getByTestId('record-search-input'), 'cough');
    expect(useHistoryScopeStore.getState().searchText).toBe('');
    fireEvent.press(screen.getByTestId('record-search-cancel'));
    await act(async () => { await new Promise((r) => setTimeout(r, 300)); });
    expect(useHistoryScopeStore.getState()).toMatchObject({ searchOpen: false, searchText: '' });
    expect(daysShown()[0]).toBe(TODAY);
  });

  it('a Cancel before the search has answered leaves the view that was there, never a list that waits', async () => {
    await open();
    let go = () => {};
    mockHold = { when: (sql) => sql.includes('LIKE'), gate: new Promise<void>((r) => { go = r; }) };
    await search('cough');
    expect(screen.getByTestId('record-entries-waiting', { includeHiddenElements: true })).toBeTruthy();
    fireEvent.press(screen.getByTestId('record-search-cancel'));
    await settle();
    expect(daysShown()[0]).toBe(TODAY);
    go();
    await settle();
    expect(bars()).toBe(0);
    expect(daysShown()[0]).toBe(TODAY);
  });

  it('a filter from the sheet, and a date range inside it, and words inside both', async () => {
    await open();
    await search('');
    fireEvent.press(screen.getByLabelText('Filter: All types'));
    fireEvent.press(screen.getByLabelText(/^Vomit, \d+ logged$/));
    await settle();
    expect(daysShown()[0]).toBe('2027-01-19');
    expect(text('history-count-line-1')).toMatch(/vomits on \d+ days/);
    fireEvent.press(screen.getByLabelText('Date range: All time'));
    fireEvent.press(screen.getByLabelText(/^September, \d+ vomits?$/));
    await settle();
    expect(sections().every((s) => /2026-09-/.test(s.key))).toBe(true);
    expect(text('record-caption')).toMatch(/Sep/);
    // The marker stays in the range, however far it is moved.
    for (let i = 0; i < 9; i++) step('decrement');
    expect(text('record-caption')).toMatch(/Sep 1 to 5/);
    fireEvent.changeText(screen.getByTestId('record-search-input'), 'salmon');
    fireEvent(screen.getByTestId('record-search-input'), 'submitEditing');
    await settle();
    // What was not looked at is said, the date range first.
    expect(text('record-found-nothing')).toMatch(/No vomits mention “salmon” in this date range.*filter and a date range are on.*Search all time/);
    fireEvent.press(screen.getByLabelText('Search all time'));
    await settle();
    expect(text('record-found-nothing')).toMatch(/No vomits mention “salmon”The Vomit filter is on.*Search all types/);
    fireEvent.press(screen.getByLabelText('Search all types'));
    await settle();
    expect(text('record-found-nothing')).toMatch(/^Nothing matches “salmon”Search looks/);
  });

  it('a drag over what was found moves the entries, and a scroll moves the marker', async () => {
    await open();
    await search('cough');
    await layOut();
    for (let i = 0; i < 12; i++) step('decrement');
    await settle();
    const dates = text('record-caption');
    expect(daysShown().length).toBeGreaterThan(0);
    await scrollTo(topOf(3) + 10);
    expect(text('record-caption')).not.toBe(dates);
  });

  it('an entry opened from a search walks its own type', async () => {
    await open();
    await search('cough');
    const id = [...fixtureEntries()].reverse().find((e) => e.type === 'cough')!.id;
    fireEvent.press(screen.getByTestId(`record-day-${daysShown()[0]}`).parent!);
    const row = screen.getAllByRole('button').find((n) => /^Cough/.test(n.props.accessibilityLabel ?? ''))!;
    fireEvent.press(row);
    expect(router.push).toHaveBeenCalledWith({ pathname: '/event/[id]', params: { id } });
  });

  it('what is logged while a search is open joins it, and a removal leaves', async () => {
    await open();
    await search('cough');
    const before = bars();
    const first = sections()[0].key;
    event('new-cough', 'cough', at(TODAY, 8).toISOString());
    act(() => { useEventStore.setState({ todayEvents: [{}] } as never); });
    await settle();
    expect(sections()[0].key).toBe(`day:${TODAY}`);
    run(`UPDATE events SET deleted_at = '2027-01-20T12:00:00.000Z' WHERE id = 'new-cough'`);
    act(() => { useEventStore.setState({ todayEvents: [] } as never); });
    await settle();
    expect(sections()[0].key).toBe(first);
    expect(bars()).toBe(before);
  });

  it('a search that could not be read says so, and is asked again', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    await open();
    mockFail = (sql) => sql.includes('LIKE');
    await search('cough');
    expect(screen.getByTestId('record-failed')).toBeTruthy();
    expect(screen.queryByTestId('record-found-nothing')).toBeNull();
    mockFail = null;
    fireEvent.press(screen.getByLabelText('Try again'));
    await settle();
    expect(bars()).toBeGreaterThan(5);
  });

  it('the sheets say when a trial or a visit could not be read, and never offer a wrong one', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    await open();
    mockFail = (sql) => sql.includes('diet_trials');
    await search('');
    fireEvent.press(screen.getByLabelText('Date range: All time'));
    expect(screen.getByText(/Couldn't load Nyx's record/)).toBeTruthy();
    mockFail = null;
    fireEvent.press(screen.getByText('Try again'));
    await settle();
    expect(screen.queryByText(/Couldn't load Nyx's record/)).toBeNull();
    expect(screen.getByLabelText(/^Since the last vet visit/)).toBeTruthy();
  });

  it('a later search that fails takes the last one\'s answer off the chart too', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    await open();
    await search('zzz');
    expect(text('record-caption')).toMatch(/nothing found|nothing logged/);
    let go = () => {};
    mockHold = { when: (sql) => sql.includes('LIKE'), gate: new Promise<void>((r) => { go = r; }) };
    fireEvent.changeText(screen.getByTestId('record-search-input'), 'cough');
    fireEvent(screen.getByTestId('record-search-input'), 'submitEditing');
    await settle();
    expect(text('record-caption')).toBe('');
    mockFail = (sql) => sql.includes('LIKE');
    go();
    await settle();
    expect(screen.getByTestId('record-failed')).toBeTruthy();
    expect(text('record-caption')).not.toMatch(/search|found/);
    // A link out of a search that failed, and nothing brings the search back.
    mockFail = null;
    act(() => { useHistoryScopeStore.getState().applyDoor(NYX.id, { landOn: '2026-09-16' }); });
    await settle();
    expect(daysShown()[0]).toBe('2026-09-16');
    act(() => { useEventStore.setState({ todayEvents: [{}] } as never); });
    await settle();
    expect(bars()).toBe(0);
    expect(text('record-caption')).toMatch(/Sep 13 to 19/);
  });

  it('a link to a day over entries that failed opens that day when they are asked for again', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    await open();
    await pick('vomit');
    mockFail = (sql) => sql.includes('look_outcome');
    await pick('all');
    expect(screen.getByTestId('record-failed')).toBeTruthy();
    act(() => { useHistoryScopeStore.getState().applyDoor(NYX.id, { landOn: '2026-09-16' }); });
    await settle();
    mockFail = null;
    fireEvent.press(screen.getByLabelText('Try again'));
    await settle();
    expect(daysShown()[0]).toBe('2026-09-16');
    expect(text('record-caption')).toMatch(/Sep 13 to 19/);
  });

  it('out of a date range, the marker and the entries go to one place', async () => {
    await open();
    await pick('eating');
    act(() => { useHistoryScopeStore.getState().applyDoor(NYX.id, { window: { kind: 'month', month: '2026-09' } }); });
    await settle();
    expect(text('record-caption')).toMatch(/Sep 27 to 30/);
    fireEvent.press(screen.getByTestId('record-search-cancel'));
    await settle();
    expect(text('record-caption')).toMatch(/Jan 17 to 20/);
    expect(daysShown()[0]).toBe(TODAY);
    act(() => { useHistoryScopeStore.getState().applyDoor(NYX.id, { window: { kind: 'last', days: 7 } }); });
    await settle();
    act(() => { useHistoryScopeStore.getState().applyDoor(NYX.id, { window: { kind: 'all' }, landOn: '2026-09-16' }); });
    await settle();
    expect(text('record-caption')).toMatch(/Sep 13 to 19/);
    expect(daysShown()[0]).toBe('2026-09-16');
  });

  it('words cleared, then Cancel: both back where the owner was, each time', async () => {
    await open();
    act(() => { useHistoryScopeStore.getState().landOn(NYX.id, '2026-09-16'); });
    await settle();
    await search('cough');
    fireEvent.changeText(screen.getByTestId('record-search-input'), '');
    fireEvent(screen.getByTestId('record-search-input'), 'submitEditing');
    await settle();
    expect([daysShown()[0], /Sep 13 to 19/.test(text('record-caption'))]).toEqual(['2026-09-16', true]);
    fireEvent.press(screen.getByTestId('record-search-cancel'));
    await settle();
    expect([daysShown()[0], /Sep 13 to 19/.test(text('record-caption'))]).toEqual(['2026-09-16', true]);
  });

  it('Cancel back to a view whose last entry was removed meanwhile is everything', async () => {
    await open();
    await pick('medicine');
    await search('cough');
    run(`UPDATE events SET deleted_at = '2027-01-20T12:00:00.000Z' WHERE event_type = 'medication'`);
    act(() => { useEventStore.setState({ todayEvents: [{}] } as never); });
    await settle();
    fireEvent.press(screen.getByTestId('record-search-cancel'));
    await settle();
    expect(screen.getByTestId('record-view-all').props.accessibilityState).toEqual({ checked: true });
    expect(bars()).toBe(0);
    expect(screen.queryByTestId('record-found-head')).toBeNull();
  });

  it('another pet: no search, no filter, no date range', async () => {
    await open();
    await search('cough');
    act(() => { usePetStore.setState({ activePet: MOCHI, pets: [NYX, MOCHI] }); });
    await settle();
    expect(screen.queryByTestId('record-search-field')).toBeNull();
    expect(screen.getByTestId('record-pet')).toBeTruthy();
    expect(screen.getByTestId('record-empty')).toBeTruthy();
  });

  it('the keyboard comes up for a tap and never for a link', async () => {
    await open();
    await search('');
    expect(screen.getByTestId('record-search-input').props.autoFocus).toBe(true);
    fireEvent.press(screen.getByTestId('record-search-cancel'));
    await settle();
    act(() => { useHistoryScopeStore.getState().applyDoor(NYX.id, { filter: { kind: 'photographed' } }); });
    await settle();
    expect(screen.getByTestId('record-search-input').props.autoFocus).toBe(false);
    expect(text('record-found-nothing')).toMatch(/^No photo logged yet/);
  });
});

describe('a read that fails, and a record with nothing in it', () => {
  it('never draws a record it could not read as an empty one, and offers it again', async () => {
    mockFail = () => true;
    await open();
    expect(screen.getByTestId('record-failed')).toBeTruthy();
    expect(screen.queryByTestId('record-empty')).toBeNull();
    mockFail = null;
    fireEvent.press(screen.getByText('Try again'));
    await settle();
    expect(daysShown()[0]).toBe(TODAY);
  });

  it('keeps the chart when only the entries fail, and opens them where they were asked for', async () => {
    await open();
    mockFail = (sql) => sql.includes('look_outcome');
    await pick('vomit');
    expect(screen.getByTestId('record-failed')).toBeTruthy();
    expect(screen.getByTestId('record-chart')).toBeTruthy();
    mockFail = null;
    fireEvent.press(screen.getByText('Try again'));
    await settle();
    expect(screen.queryAllByTestId(/^spine-node-vomit/).length).toBeGreaterThan(0);
  });

  it('a re-read that fails keeps the page and says it may be behind, until one lands', async () => {
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
    await open();
    expect(screen.queryByTestId('record-behind')).toBeNull();
    event('unseen', 'vomit', at(TODAY, 9).toISOString());
    mockFail = () => true;
    await comeBack();
    expect(text('record-behind')).toContain('The newest entries may be missing.');
    expect(announce).toHaveBeenCalledWith("Couldn't refresh the record. The newest entries may be missing.");
    expect(daysShown()[0]).toBe(TODAY);
    mockFail = null;
    fireEvent.press(screen.getByText('Try again'));
    await settle();
    expect(screen.queryByTestId('record-behind')).toBeNull();
    expect(screen.getByTestId('spine-node-unseen')).toBeTruthy();
  });

  // CUL-3437: a pull with no signal answers false (it does not throw), and the phone re-reads fine.
  it.each<[string, () => Promise<boolean>, string | null]>([
    ['read everything', async () => true, null],
    ['could not read the server', async () => false, REFRESH_NOT_REACHED],
    ['threw', async () => { throw new Error('Network request failed'); }, REFRESH_NOT_REACHED],
  ])('a pull whose sync %s', async (_name, sync, said) => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    act(() => useSnackbarStore.getState().hide());
    try {
      await open();
      jest.mocked(pullToRefresh).mockImplementationOnce(sync);
      await act(async () => {
        await screen.UNSAFE_getByType(RefreshControl).props.onRefresh();
      });
      await settle();
      const bar = useSnackbarStore.getState();
      expect(bar.visible ? bar.payload?.message : null).toBe(said);
      expect(screen.queryByTestId('record-behind')).toBeNull();
    } finally {
      act(() => useSnackbarStore.getState().hide());
      warn.mockRestore();
    }
  });

  it('a jump that cannot be read takes down the days it left, and opens where it was asked to', async () => {
    await open();
    mockFail = (sql) => sql.includes('look_outcome');
    for (let i = 0; i < 14; i++) step('decrement');
    await settle();
    expect(daysShown()).toEqual([]);
    expect(screen.getByTestId('record-failed')).toBeTruthy();
    mockFail = null;
    fireEvent.press(screen.getByText('Try again'));
    await settle();
    expect(daysShown()[0] < '2026-11').toBe(true);
  });

  it('a visit and nothing else: the visit, never "Nothing logged yet" over it', async () => {
    run(`INSERT INTO vet_visits (id, pet_id, visited_at, clinic_name, reason, channel) VALUES ('mv', ?, '2027-01-05', 'Riverside', 'First check', 'in_clinic')`, MOCHI.id);
    usePetStore.setState({ activePet: MOCHI, pets: [NYX, MOCHI] });
    await open();
    expect(screen.queryByTestId('record-empty')).toBeNull();
    expect(text('record-only-before')).toMatch(/Mochi's record starts with the first log.*Vet visit/);
  });

  // CUL-3608: Record never draws a run of calm looks for a pet that is not eating.
  describe('a pet that is not eating', () => {
    const calmLook = (n: number, pet: string) => {
      const day = shiftDay(TODAY, -n);
      event(`calm-${pet}-${n}`, 'check_in', at(day, 9).toISOString(), pet);
      run(`INSERT INTO looks (id, event_id, pet_id, outcome, words, local_day, created_at) VALUES (?, ?, ?, 'nothing_unusual', '[]', ?, ?)`, `cl-${pet}-${n}`, `calm-${pet}-${n}`, pet, day, at(day, 9).toISOString());
    };
    const refuse = (n: number, pet: string) => meal(`no-${pet}-${n}`, at(shiftDay(TODAY, -n), 7).toISOString(), 'refused', 'food-meal', pet);
    const spoken = () => screen.getByTestId('record-chart').props.accessibilityValue.text as string;
    beforeEach(() => {
      for (let n = 0; n < 6; n++) [NYX.id, MOCHI.id].forEach((pet) => calmLook(n, pet));
      meal('mochi-ate', at(shiftDay(TODAY, -8), 7).toISOString(), 'all', 'food-meal', MOCHI.id);
    });

    it('Noticed holds the calm row, says why under Noticed alone, and keeps the worries and each dated look', async () => {
      [0, 1, 2].forEach((n) => refuse(n, NYX.id));
      await open();
      expect(screen.queryByTestId('record-chart-held')).toBeNull();
      await pick('noticed');
      expect(text('record-chart-held')).toMatch(/^While Nyx’s eating needs attention, her quiet-day counts aren’t shown/);
      expect(screen.queryByTestId('record-chart-words-hollow')).toBeNull();
      expect(spoken()).not.toMatch(/unusual/i);
      expect(text('record-chart')).toMatch(/Hiding/);
      expect(screen.getByTestId(`record-look-calm-${NYX.id}-0`)).toBeTruthy();
    });

    it('a refusal logged while the page is open takes the row down, and a pet that eats never sees the sentence', async () => {
      await open();
      await pick('noticed');
      expect(screen.getAllByTestId('record-chart-words-hollow').length).toBeGreaterThan(0);
      expect(spoken()).toMatch(/Nothing unusual/);
      expect(screen.queryByTestId('record-chart-held')).toBeNull();
      [0, 1, 2].forEach((n) => refuse(n, NYX.id));
      act(() => useEventStore.setState({ todayEvents: [] }));
      await settle();
      expect(screen.queryByTestId('record-chart-words-hollow')).toBeNull();
      expect(screen.getByTestId('record-chart-held')).toBeTruthy();
    });

    // The answer is its own read: an older "eating" never outlives a refusal because something
    // else could not be read, or because a tap overtook the re-read.
    it.each([
      ['the weigh-ins fail', 'weight_checks', false],
      ['the medicines fail', 'medication_items_cache', false],
      ['the entries fail', 'look_outcome', false],
      ['the entries fail under a tap', 'look_outcome', true],
      ['the bowls fail, so nobody can say it eats', 'intake_rating', false],
    ])('the row comes down though %s', async (_what, table, tap) => {
      jest.spyOn(console, 'error').mockImplementation(() => {});
      jest.spyOn(console, 'warn').mockImplementation(() => {});
      await open();
      if (!tap) {
        await pick('noticed');
        expect(spoken()).toMatch(/Nothing unusual/);
      }
      [0, 1, 2].forEach((n) => refuse(n, NYX.id));
      mockFail = (sql) => sql.includes(table);
      act(() => useEventStore.setState({ todayEvents: [] }));
      if (tap) fireEvent.press(screen.getByTestId('record-view-noticed'));
      await settle();
      expect(screen.getByTestId('record-chart-held')).toBeTruthy();
      expect(screen.queryByTestId('record-chart-words-hollow')).toBeNull();
      expect(spoken()).not.toMatch(/unusual/i);
      jest.restoreAllMocks();
    });

    /** The eating check's own read of the bowls, and nothing the record reads. */
    const isEatingRead = (sql: string) => sql.includes('m.event_id, m.food_item_id, m.intake_rating');
    const holdEating = (): (() => void) => {
      let letGo = (): void => {};
      mockHold = { when: isEatingRead, gate: new Promise((r) => { letGo = r; }) };
      return letGo;
    };

    it('nothing is drawn until the first answer, so a pet that eats never sees its looks held', async () => {
      const letGo = holdEating();
      await open();
      expect(screen.queryByTestId('record-chart')).toBeNull();
      await act(async () => letGo());
      await settle();
      await pick('noticed');
      expect(screen.queryByTestId('record-chart-held')).toBeNull();
      expect(spoken()).toMatch(/Nothing unusual/);
    });

    it('an older answer that comes back last never puts the row up again', async () => {
      await open();
      await pick('noticed');
      const letGo = holdEating();
      act(() => useEventStore.setState({ todayEvents: [] }));
      await settle();
      mockHold = null;
      [0, 1, 2].forEach((n) => refuse(n, NYX.id));
      act(() => useEventStore.setState({ todayEvents: [] }));
      await settle();
      expect(screen.getByTestId('record-chart-held')).toBeTruthy();
      // What the older ask reads when it is let go says the pet eats.
      run("DELETE FROM meals WHERE intake_rating = 'refused'");
      await act(async () => letGo());
      await settle();
      expect(screen.getByTestId('record-chart-held')).toBeTruthy();
    });

    it('one pet’s answer is never the other’s, either way round', async () => {
      [0, 1, 2].forEach((n) => refuse(n, MOCHI.id));
      usePetStore.setState({ activePet: NYX, pets: [NYX, MOCHI] });
      await open();
      await pick('noticed');
      expect(screen.queryByTestId('record-chart-held')).toBeNull();
      act(() => usePetStore.setState({ activePet: MOCHI }));
      await settle();
      await pick('noticed');
      expect(text('record-chart-held')).toMatch(/^While Mochi’s eating/);
      expect(spoken()).not.toMatch(/unusual/i);
      act(() => usePetStore.setState({ activePet: NYX }));
      await settle();
      await pick('noticed');
      expect(screen.queryByTestId('record-chart-held')).toBeNull();
      expect(spoken()).toMatch(/Nothing unusual/);
    });
  });

  it('a look and nothing else: All says so, and Noticed holds it', async () => {
    event('ml', 'check_in', at('2027-01-05', 20).toISOString(), MOCHI.id);
    run(`INSERT INTO looks (id, event_id, pet_id, outcome, words, local_day, created_at) VALUES ('mll', 'ml', ?, 'observed', '["hiding"]', '2027-01-05', '2027-01-05T20:00:00Z')`, MOCHI.id);
    usePetStore.setState({ activePet: MOCHI, pets: [NYX, MOCHI] });
    await open();
    expect(screen.getByTestId('record-empty')).toBeTruthy();
    await pick('noticed');
    expect(screen.getByTestId('record-look-ml')).toBeTruthy();
  });

  it.each([1, 3.571])('a visit and a look, and no entry: the visit still shows (CUL-1242), at text size %s', async (scale) => {
    mockScale = scale;
    run(`INSERT INTO vet_visits (id, pet_id, visited_at, clinic_name, reason, channel) VALUES ('mv', ?, '2027-01-05', 'Riverside', 'First check', 'in_clinic')`, MOCHI.id);
    event('ml', 'check_in', at('2027-01-06', 20).toISOString(), MOCHI.id);
    run(`INSERT INTO looks (id, event_id, pet_id, outcome, words, local_day, created_at) VALUES ('mll', 'ml', ?, 'observed', '["hiding"]', '2027-01-06', '2027-01-06T20:00:00Z')`, MOCHI.id);
    usePetStore.setState({ activePet: MOCHI, pets: [NYX, MOCHI] });
    await open();
    expect(screen.queryByTestId('record-empty')).toBeNull();
    expect(text('record-only-before')).toContain('Vet visit');
  });

  it('nothing logged: the two icons, the first log line, and no chart', async () => {
    usePetStore.setState({ activePet: MOCHI, pets: [NYX, MOCHI] });
    await open();
    expect(screen.getAllByRole('radio').map((n) => n.props.accessibilityLabel)).toEqual(['All', 'Weight']);
    expect(screen.getByTestId('record-empty')).toBeTruthy();
    expect(screen.queryByTestId('record-chart')).toBeNull();
    await pick('weight');
    expect(screen.getByTestId('record-no-weigh-ins')).toBeTruthy();
  });
});

// ── CUL-3328: the count line, the date sheet and the states ──────────────────────
const press = async (id: string) => {
  fireEvent.press(screen.getByTestId(id));
  await settle();
};
const flat = (node: { props: Record<string, any> }) => StyleSheet.flatten(node.props.style) as Record<string, unknown>;
const refresher = (id: string) => screen.getByTestId(id).props.refreshControl.props as { refreshing: boolean; onRefresh: () => void };
const trial = (status: string, startedAt: string, days = 56) =>
  run(`INSERT INTO diet_trials (id, pet_id, started_at, target_duration_days, status, target_protein) VALUES ('t2', ?, ?, ?, ?, 'duck')`, NYX.id, startedAt, days, status);

describe('the count line', () => {
  it('stands under the chart at the top of the entries, says the two equal windows, and goes when the list is in the past', async () => {
    await open();
    expect(text('record-count-first')).toMatch(/^[\d,]+ logged since May 14, 2026$/);
    expect(text('record-count-second')).toBe('21 days with nothing logged, 1 possible repeat within a minute');
    await pick('vomit');
    expect(text('record-count-first')).toMatch(/^\d+ vomits on \d+ days since May 14, 2026$/);
    const windows = text('record-count-second').match(/^(?:\d+|none) logged in the (\d+) days since the last visit \(entries on \d+ days\), (?:\d+|none) in the (\d+) before/)!;
    expect(windows[1]).toBe(windows[2]);
    for (let i = 0; i < 14; i++) step('decrement');
    await settle();
    expect(screen.queryByTestId('record-count-line')).toBeNull();
  });

  it('Noticed has none, and no number anywhere on the page or in the sheet (criterion 6)', async () => {
    await open();
    await pick('noticed');
    expect(screen.queryByTestId('record-count-line')).toBeNull();
    await press('record-caption');
    const labels = screen.getAllByTestId(/^record-date-/).map((n) => n.props.accessibilityLabel as string);
    expect(labels.length).toBeGreaterThan(9);
    expect(labels.filter((l) => /logged|\d+ (day|look|time)|missed/.test(l))).toEqual([]);
  });

  it('Weight with no weigh-in says so once', async () => {
    mockRaw.exec("DELETE FROM weight_checks; DELETE FROM events WHERE event_type = 'weight_check'");
    await open();
    await pick('weight');
    expect(screen.getByTestId('record-no-weigh-ins')).toBeTruthy();
    expect(screen.queryByTestId('record-count-line')).toBeNull();
  });

  it('a running trial opens the door to the foods outside it, and only while it runs', async () => {
    trial('active', '2027-01-02');
    await open();
    await press('record-door-outside-trial-diet');
    expect(router.push).toHaveBeenCalledWith('/trial-exposures');
    await pick('vomit');
    expect(screen.getByTestId('record-door-outside-trial-diet')).toBeTruthy();
    await pick('weight');
    expect(screen.queryByTestId('record-door-outside-trial-diet')).toBeNull();
  });

  it.each([
    ['ended early, with no end day on file', 'abandoned', '2027-01-02'],
    ['long past its planned end', 'active', '2026-06-01'],
    ['not started yet', 'active', '2027-02-01'],
  ])('a trial %s has no door', async (_name, status, startedAt) => {
    trial(status, startedAt);
    await open();
    expect(screen.getByTestId('record-count-line')).toBeTruthy();
    expect(screen.queryByTestId('record-door-outside-trial-diet')).toBeNull();
  });
});

describe('the lines under the count', () => {
  it('a bowl always out is named once, under All and Eating only', async () => {
    run(`INSERT INTO feeding_arrangements (id, pet_id, food_item_id, active_from) VALUES ('bowl', ?, 'food-meal', '2026-12-01')`, NYX.id);
    await open();
    expect(text('record-bowl-bowl')).toBe('Always available: Brand · meal, Dry · since Dec 1, 2026');
    await pick('eating');
    expect(screen.getAllByTestId('record-bowl-bowl')).toHaveLength(1);
    await pick('vomit');
    expect(screen.queryByTestId('record-bowl-bowl')).toBeNull();
  });

  it('one weigh-in is a number', async () => {
    mockRaw.exec("DELETE FROM weight_checks WHERE event_id LIKE '%2026-06-15%'; DELETE FROM events WHERE id LIKE 'weight_check-2026-06-15%'");
    await open();
    await pick('weight');
    expect(text('record-count-note')).toBe('One weigh-in is a number. The next one draws a line.');
  });
});

describe('a jump still loading', () => {
  it.each([1, 3.571])('settling back on today wins over it, at text size %s', async (scale) => {
    mockScale = scale;
    await open();
    let release: () => void = () => {};
    mockHold = { when: (sql) => sql.includes('look_outcome'), gate: new Promise((r) => { release = r; }) };
    for (let i = 0; i < 14; i++) step('decrement');
    for (let i = 0; i < 14; i++) step('increment');
    release();
    mockHold = null;
    await settle();
    expect(text('record-caption')).toContain('Jan 17 to 20');
    expect(daysShown()[0]).toBe(TODAY);
  });
});

describe('go to a date', () => {
  it('the caption opens it; a visit moves the marker and the entries there', async () => {
    await open();
    expect(screen.queryByTestId('record-dates')).toBeNull();
    expect(screen.getByTestId('record-caption').props.accessibilityLabel).toMatch(/^Since the last visit, Jan 17 to 20, .*Go to a date$/);
    await press('record-caption');
    expect(screen.getAllByTestId(/^record-date-/).slice(0, 5).map((n) => n.props.testID)).toEqual([
      `record-date-today-${TODAY}`, 'record-date-visit-2026-11-14', 'record-date-visit-2026-09-16', 'record-date-trial-2026-07-26', `record-date-month-${TODAY}`,
    ]);
    await press('record-date-visit-2026-09-16');
    expect(daysShown()[0]).toBe('2026-09-16');
    expect(text('record-caption')).toContain('Sep 13 to 19');
    await press('record-caption');
    await press(`record-date-today-${TODAY}`);
    expect(daysShown()[0]).toBe(TODAY);
    expect(text('record-caption')).toContain('Jan 17 to 20');
  });
});

describe('an empty record can be pulled (CUL-3443)', () => {
  it.each([['nothing logged', false], ['a visit and nothing else', true]])('%s: the pull brings what another phone logged', async (_name, visit) => {
    if (visit) run(`INSERT INTO vet_visits (id, pet_id, visited_at, clinic_name, reason, channel) VALUES ('mv', ?, '2027-01-05', 'Riverside', 'First check', 'in_clinic')`, MOCHI.id);
    usePetStore.setState({ activePet: MOCHI, pets: [NYX, MOCHI] });
    await open();
    const { onRefresh } = refresher('record-state-scroll');
    event('first', 'vomit', at(TODAY, 9).toISOString(), MOCHI.id);
    act(() => onRefresh());
    await settle();
    expect(screen.queryByTestId('record-state-scroll')).toBeNull();
    expect(screen.getByTestId('spine-node-first')).toBeTruthy();
  });

  it('a pull that fails says so', async () => {
    usePetStore.setState({ activePet: MOCHI, pets: [NYX, MOCHI] });
    await open();
    mockFail = () => true;
    act(() => refresher('record-state-scroll').onRefresh());
    await settle();
    expect(screen.getByTestId('record-behind')).toBeTruthy();
  });
});

describe('no connection', () => {
  it('the page is the page: a pull that cannot sync still reads the phone', async () => {
    jest.mocked(pullToRefresh).mockRejectedValueOnce(new Error('Network request failed'));
    await open();
    event('offline', 'vomit', at(TODAY, 9).toISOString());
    act(() => refresher('record-list').onRefresh());
    await settle();
    expect(screen.getByTestId('spine-node-offline')).toBeTruthy();
    expect(screen.queryByTestId('record-behind')).toBeNull();
  });
});

describe('the largest text: the page scrolls as one', () => {
  beforeEach(() => {
    mockScale = 3.571;
    mockWidth = 320;
  });
  const inList = (id: string) => listNode().findAll((n) => typeof n.type === 'string' && n.props.testID === id).length > 0;

  it('the views, the chart and the caption go up with the entries; nothing sticks', async () => {
    await open();
    for (const id of ['record-shelf-menu', 'record-caption', 'record-chart', 'record-count-line']) expect(inList(id)).toBe(true);
    expect(screen.queryByTestId('record-thread', { includeHiddenElements: true })).toBeNull();
    expect(listNode().props.stickyHeaderIndices ?? []).toEqual([]);
    expect(daysShown()[0]).toBe(TODAY);
  });

  it('a swipe on the chart puts its day under it, in the same list, without building the chart again', async () => {
    await open();
    const list = listNode().instance;
    const chart = screen.getByTestId('record-chart');
    for (let i = 0; i < 14; i++) step('decrement');
    await settle();
    expect(daysShown()[0] < '2026-11').toBe(true);
    expect(listNode().instance === list).toBe(true);
    expect(screen.getByTestId('record-chart') === chart).toBe(true);
    expect(text('record-caption')).toContain('Oct 11 to 17');
    // The count line is the whole record's, so it stays with the chart, and the entries say that
    // they start in the past, with the way back.
    expect(screen.getByTestId('record-count-line')).toBeTruthy();
    expect(text('record-newer-above')).toMatch(/^Showing Oct 1\d, 2026 and earlier\.Go to today$/);
    fireEvent.press(screen.getByText('Go to today'));
    await settle();
    expect(daysShown()[0]).toBe(TODAY);
    expect(text('record-caption')).toContain('Jan 17 to 20');
    expect(screen.queryByTestId('record-newer-above')).toBeNull();
  });

  it('a date from the sheet, and another view of it: the same list, on that day', async () => {
    await open();
    const list = listNode().instance;
    await press('record-caption');
    await press('record-date-visit-2026-09-16');
    expect(daysShown()[0]).toBe('2026-09-16');
    const { onChange } = (screen as unknown as { UNSAFE_root: AnyNode }).UNSAFE_root.findAll((n) => n.props.sheetLabel === 'What the chart and entries show')[0].props;
    act(() => onChange('vomit'));
    await settle();
    expect(listNode().instance === list).toBe(true);
    expect(text('record-caption')).toContain('Sep 13 to 19');
  });

  /** What the app itself scrolled to. */
  const scrolled = () => {
    const scrollTo = jest.fn();
    jest.spyOn(SectionList.prototype, 'getScrollResponder').mockReturnValue({ scrollTo } as never);
    return scrollTo;
  };
  afterEach(() => jest.restoreAllMocks());

  it('a drag on the chart leaves the page where it is; a date from the sheet goes to its top', async () => {
    await open();
    const moves = scrolled();
    for (let i = 0; i < 14; i++) step('decrement');
    await settle();
    expect(moves).not.toHaveBeenCalled();
    await press('record-caption');
    await press('record-date-visit-2026-09-16');
    expect(moves).toHaveBeenCalledWith({ y: 0, animated: false });
    moves.mockClear();
    await press('record-caption');
    await press(`record-date-today-${TODAY}`);
    expect(moves).toHaveBeenCalledWith({ y: 0, animated: false });
    moves.mockClear();
    act(() => mockNavigation.listeners.forEach((fn) => fn()));
    expect(moves).toHaveBeenCalledWith(expect.objectContaining({ y: 0 }));
  });

  it('never grows upward under a finger, and holds the place while the caption changes height', async () => {
    await open();
    expect(listNode().props.maintainVisibleContentPosition).toEqual({ minIndexForVisible: 0 });
    for (let i = 0; i < 14; i++) step('decrement');
    await settle();
    const first = daysShown()[0];
    await scrollTo(10);
    expect(daysShown()[0]).toBe(first);
    expect(listNode().props.maintainVisibleContentPosition).toEqual({ minIndexForVisible: 0 });
    expect(refresher('record-list')).toBeTruthy();
  });

  it('scrolling the entries moves the marker, and the day a jump opened on does not move it', async () => {
    await open();
    for (let i = 0; i < 14; i++) step('decrement');
    await settle();
    const landed = text('record-caption');
    await layOut();
    await scrollTo(10);
    expect(text('record-caption')).toBe(landed);
    await scrollTo(topOf(9) + HEAD + 10);
    expect(text('record-caption')).not.toBe(landed);
  });

  it('a jump into days with nothing of this view leaves the marker on its own day', async () => {
    await open();
    act(() => (screen as unknown as { UNSAFE_root: AnyNode }).UNSAFE_root.findAll((n) => n.props.sheetLabel === 'What the chart and entries show')[0].props.onChange('diarrhea'));
    await settle();
    for (let i = 0; i < 11; i++) step('decrement');
    await settle();
    const landed = text('record-caption');
    // The line those days share ends in a later week than the marker's.
    const line = screen.getAllByTestId(/^record-gap-\d/)[0].props.testID.slice('record-gap-'.length) as string;
    expect(line > '2026-11-07').toBe(true);
    expect(landed).toContain('Nov 1 to 7');
    await layOut();
    await scrollTo(10);
    expect(text('record-caption')).toBe(landed);
  });

  it('a change of text size keeps the marker and the entries on the same day', async () => {
    await open();
    await press('record-caption');
    await press('record-date-visit-2026-09-16');
    mockScale = 1;
    screen.rerender(<RecordScreen />);
    act(() => usePetStore.setState({ activePet: { ...NYX } }));
    await settle();
    expect(inList('record-chart')).toBe(false);
    expect(daysShown()[0]).toBe('2026-09-16');
    expect(text('record-caption')).toContain('Sep 13 to 19');
  });

  /** What the page's one warning strip stands in. */
  const strip = (): string => {
    const all = (screen as unknown as { UNSAFE_root: AnyNode }).UNSAFE_root.findAll((n) => n.type === WarningStrip);
    if (all.length !== 1) return `${all.length} strips`;
    let up = (all[0] as unknown as { parent: AnyNode | null }).parent;
    while (up && !['record-state-scroll', 'record-list', 'record-warning-box'].includes(up.props.testID)) up = (up as unknown as { parent: AnyNode | null }).parent;
    return up ? (up.props.testID as string) : 'the page';
  };
  it('the warning never goes up with the page: it keeps to half of it, and scrolls inside that', async () => {
    let release: () => void = () => {};
    mockGate = new Promise((r) => { release = r; });
    await open();
    expect(strip()).toBe('record-warning-box');
    release();
    mockGate = null;
    await settle();
    expect(strip()).toBe('record-warning-box');
    expect(inList('record-warning-box')).toBe(false);
  });
  it('nor when the record cannot be read', async () => {
    mockFail = () => true;
    await open();
    expect(screen.getByTestId('record-failed')).toBeTruthy();
    expect(strip()).toBe('record-warning-box');
  });
  it.each([['the largest text', 3.571, 522], ['ordinary text', 1, 44]])('part of the Signal unread, at 320pt and %s: the line is in the strip, in every view, and a short phone scrolls as one (CUL-3610)', async (_name, scale, height) => {
    mockScale = scale;
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    mockSignal = { signal_text: null, is_building: false, findings: [null], coverage: [], engine_flags: null, generated_at: new Date().toISOString(), expires_at: new Date(Date.now() + 3_600_000).toISOString() };
    try {
      await open();
      const inStrip = () => screen.UNSAFE_getAllByType(WarningStrip).flatMap((n) => n.findAll((c: { type: unknown; props: { testID?: string } }) => typeof c.type === 'string' && c.props.testID === 'record-signal-unread')).length;
      expect(inStrip()).toBe(1);
      expect(strip()).toBe('record-warning-box');
      // The shortest phone's page, and the line's own height at 320pt, measured in Geist.
      fireEvent(screen.getByTestId('record-screen'), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 320, height: 498 } } });
      fireEvent(screen.getByTestId('record-warning-box'), 'contentSizeChange', 320, height);
      await settle();
      expect(inList('record-chart')).toBe(true);
      expect(inStrip()).toBe(1);
      act(() => useHistoryScopeStore.getState().openSearch(NYX.id));
      await settle();
      expect(inStrip()).toBe(1);
    } finally {
      mockSignal = null;
      act(() => cancelPendingSignalRegens());
    }
  });
  // The check itself runs here (`useGapWarning`); only what it reads is given.
  it('the phone’s vomiting check fails: the strip says so in every view, not of another pet, and it goes when the check runs (CUL-3642)', async () => {
    mockScale = 1;
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    const failing = new Set([NYX.id]);
    const read = jest.spyOn(signalWatching, 'getGapWarningRead').mockImplementation(async (petId) => {
      if (failing.has(petId)) throw new Error('database is locked');
      return { text: null, nextChangeMs: null, rows: { vomits: [], loggedMs: [] } };
    });
    const lines = () => screen.queryAllByTestId('record-gap-unread').length;
    try {
      await open();
      expect(lines()).toBe(1);
      expect(text('record-gap-unread')).toBe(`Couldn't check ${NYX.name}'s vomiting pattern just now, so this isn't an all-clear.`);
      expect(strip()).toBe('record-warning-box');
      expect(inList('record-gap-unread')).toBe(false);
      act(() => useHistoryScopeStore.getState().openSearch(NYX.id));
      await settle();
      expect(lines()).toBe(1);
      const other: typeof NYX = { ...NYX, id: 'pet-other', name: 'Mochi' };
      act(() => usePetStore.setState({ pets: [NYX, other], activePet: other }));
      expect(lines()).toBe(0);
      await settle();
      expect(lines()).toBe(0);
      act(() => usePetStore.setState({ activePet: NYX }));
      await settle();
      expect(lines()).toBe(1);
      failing.clear();
      act(() => useSyncStore.getState().bumpHydrationTick());
      await settle();
      expect(lines()).toBe(0);
    } finally {
      read.mockRestore();
    }
  });
  it('where the warnings would leave the entries no room, the page scrolls as one; one warning does not (CUL-3473)', async () => {
    mockScale = 1;
    await open();
    const tall = (page: number, warnings: number) => {
      fireEvent(screen.getByTestId('record-screen'), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 390, height: page } } });
      fireEvent(screen.getByTestId('record-warning-box'), 'contentSizeChange', 390, warnings);
    };
    tall(618, 90);
    await settle();
    expect(inList('record-chart')).toBe(false);
    await press('record-caption');
    await press('record-date-visit-2026-09-16');
    tall(618, 190);
    await settle();
    expect(inList('record-chart')).toBe(true);
    // The owner's place is kept when a warning arrives.
    expect(text('record-caption')).toContain('Sep 13 to 19');
    expect(daysShown()[0]).toBe('2026-09-16');
    expect(strip()).toBe('record-warning-box');
    expect(inList('record-warning-box')).toBe(false);
    tall(760, 190);
    await settle();
    expect(inList('record-chart')).toBe(false);
    tall(618, 0);
    await settle();
    expect(inList('record-chart')).toBe(false);
  });
  it('at ordinary text too: several warnings can be tall on a short phone (CUL-3473)', async () => {
    mockScale = 1;
    await open();
    expect(strip()).toBe('record-warning-box');
    expect(inList('record-warning-box')).toBe(false);
  });

  it('a search is one page too: its pills and its words go up with it, from the top, and no date sheet counts it', async () => {
    await open();
    for (let i = 0; i < 14; i++) step('decrement');
    await settle();
    const moves = scrolled();
    await search('cough');
    expect(moves).toHaveBeenCalledWith({ y: 0, animated: false });
    for (const id of ['record-search-pills', 'record-chart', 'record-found-head']) expect(inList(id)).toBe(true);
    expect(screen.queryByTestId('record-count-line')).toBeNull();
    expect(screen.getByTestId('record-caption').props.accessibilityRole).toBeUndefined();
    expect(text('record-caption')).not.toContain('Go to a date');
    for (let i = 0; i < 14; i++) step('decrement');
    await settle();
    expect(screen.queryByText('Go to today')).toBeNull();
    fireEvent.press(screen.getByText('Go to the newest entry'));
    await settle();
    expect(text('record-caption')).toMatch(/^In your searchfound here/);
    // And so does a second tap on the tab.
    for (let i = 0; i < 14; i++) step('decrement');
    await settle();
    act(() => mockNavigation.listeners.forEach((fn) => fn()));
    await settle();
    expect(text('record-caption')).toMatch(/^In your searchfound here/);
  });

  it('a search that cannot be read never stands over the whole record\'s count', async () => {
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
    await open();
    announce.mockClear();
    mockFail = (sql) => sql.includes('LIKE');
    await search('cough');
    expect(inList('record-failed')).toBe(true);
    expect(screen.queryByTestId('record-count-line')).toBeNull();
    expect(screen.getByTestId('record-caption').props.accessibilityRole).toBeUndefined();
    expect(announce.mock.calls.filter(([said]) => said === "Couldn't load these entries")).toHaveLength(1);
  });

  it('each entry stacks: its time over its words, and no line of it cut', async () => {
    event('noted', 'vomit', at(TODAY, 9).toISOString());
    run("UPDATE events SET notes = 'There was blood in it and he would not get up' WHERE id = 'noted'");
    await open();
    const root = (screen as unknown as { UNSAFE_root: AnyNode }).UNSAFE_root;
    const rows = root.findAll((n) => typeof n.type === 'string' && /^spine-node-/.test(n.props.testID ?? ''));
    expect(rows.length).toBeGreaterThan(3);
    expect(text('spine-note-noted')).toBe('“There was blood in it and he would not get up”');
    for (const row of rows) {
      expect(textOf(row as unknown as RenderedNode)).toMatch(/^\d{1,2}:\d{2}/);
      expect(row.findAll((n) => n.type === 'Text' && n.props.numberOfLines !== undefined).map((n) => textOf(n as unknown as RenderedNode))).toEqual([]);
    }
  });

  it('a re-read that fails is said above everything it may have missed', async () => {
    await open();
    mockFail = () => true;
    await comeBack();
    const page = textOf(screen.getByTestId('record-list') as unknown as RenderedNode);
    expect(page.indexOf("Couldn't refresh the record")).toBe(0);
  });

  it('entries that fail to load say so under the chart', async () => {
    await open();
    mockFail = (sql) => sql.includes('look_outcome');
    for (let i = 0; i < 14; i++) step('decrement');
    await settle();
    expect(inList('record-failed')).toBe(true);
    expect(inList('record-chart')).toBe(true);
  });

  it('nothing logged: the views and the words in one scroll', async () => {
    usePetStore.setState({ activePet: MOCHI, pets: [NYX, MOCHI] });
    await open();
    expect(textOf(screen.getByTestId('record-state-scroll') as unknown as RenderedNode)).toMatch(/All.*Nothing logged yet/);
  });
});

// ── Criterion 12: every state, at 320 and at the largest text ──
// jest lays nothing out, so what is held is what cuts words or shrinks a target: a line limit, a
// fixed height round text, and a control's pinned box. The pixels are `scripts/web-capture`'s.
describe.each([['320pt', 320, 1], ['320pt at the largest text', 320, 3.571], ['390pt at the largest text', 390, 3.571]])('every state at %s', (_name, width, scale) => {
  beforeEach(() => {
    mockWidth = width;
    mockScale = scale;
  });
  /** What a state needs once the page is open. */
  let after: (() => Promise<void>) | null = null;
  beforeEach(() => { after = null; });
  const pickAny = (key: string) =>
    scale > 1
      ? (screen as unknown as { UNSAFE_root: AnyNode }).UNSAFE_root.findAll((n) => n.props.sheetLabel === 'What the chart and entries show')[0].props.onChange(key)
      : fireEvent.press(screen.getByTestId(`record-view-${key}`));
  const NEW = () => usePetStore.setState({ activePet: MOCHI, pets: [NYX, MOCHI] });
  const STATES: [string, string, () => Promise<void> | void][] = [
    ['nothing logged', 'record-empty', NEW],
    ['a visit and nothing else', 'record-only-before', () => {
      run(`INSERT INTO vet_visits (id, pet_id, visited_at, clinic_name, reason, channel) VALUES ('mv', ?, '2027-01-05', 'Riverside', 'First check', 'in_clinic')`, MOCHI.id);
      NEW();
    }],
    ['day five', 'record-chart', () => {
      for (const d of ['16', '17', '18', '19', '20']) event(`d${d}`, 'vomit', at(`2027-01-${d}`, 7).toISOString(), MOCHI.id);
      NEW();
    }],
    ["couldn't load", 'record-failed', () => { mockFail = () => true; }],
    ['entries that fail', 'record-failed', () => { mockFail = null; after = async () => { mockFail = (sql) => sql.includes('look_outcome'); for (let i = 0; i < 14; i++) step('decrement'); await settle(); }; }],
    ['a trial running, a bowl always out', 'record-door-outside-trial-diet', () => trial('active', '2027-01-02')],
    ['no weigh-ins', 'record-no-weigh-ins', () => { NEW(); after = async () => { act(() => pickAny('weight')); await settle(); }; }],
    ["couldn't refresh", 'record-behind', () => { after = async () => { mockFail = () => true; await comeBack(); }; }],
    ['no connection', 'record-list', () => { after = async () => {
      jest.mocked(pullToRefresh).mockRejectedValueOnce(new Error('Network request failed'));
      act(() => refresher('record-list').onRefresh());
      await settle();
    }; }],
    ['no symptoms', 'record-count-line', () => { meal('mm', at(TODAY, 8).toISOString(), null, 'food-meal', MOCHI.id); NEW(); }],
    ['two pets, a long record', 'record-list', () => usePetStore.setState({ pets: [NYX, MOCHI] })],
  ];

  /** The control a node is part of has a box of 44 or its own hit slop to it. */
  const small = () =>
    (screen as unknown as { UNSAFE_root: AnyNode }).UNSAFE_root
      .findAll((n) => typeof n.type === 'string' && ['button', 'link', 'radio'].includes(n.props.accessibilityRole) && /^record-|^$/.test(n.props.testID ?? ''))
      .filter((n) => {
        const s = StyleSheet.flatten(n.props.style) ?? {};
        const slop = n.props.hitSlop ?? {};
        // The menu's pill is as tall as its line and its padding.
        const own = Number(s.minHeight ?? s.height ?? (s.paddingVertical !== undefined ? 2 * s.paddingVertical + theme.textSM * 1.3 * Math.max(1, scale) : 0));
        return own + (slop.top ?? 0) + (slop.bottom ?? 0) < 44;
      })
      .map((n) => n.props.testID ?? n.props.accessibilityLabel);
  // At ordinary text an entry is the shared day row, whose limits are Home's and History's own.
  // The chart's names are fixed to the drawing at every text size, in a box they never fill.
  const inRow = (n: AnyNode | null): boolean => n !== null && (/^spine-/.test(n.props.testID ?? '') || inRow((n as unknown as { parent: AnyNode | null }).parent));
  const cut = () =>
    (screen as unknown as { UNSAFE_root: AnyNode }).UNSAFE_root
      .findAll((n) => n.type === 'Text' && n.props.numberOfLines !== undefined && n.props.maxFontSizeMultiplier !== 1 && !(scale === 1 && inRow(n)))
      .map((n) => textOf(n as unknown as RenderedNode));

  it.each(STATES)('%s', async (_state, id, arrange) => {
    await arrange();
    await open();
    await after?.();
    expect(screen.getByTestId(id)).toBeTruthy();
    expect(small()).toEqual([]);
    // A state with words of its own can always scroll.
    if (/^record-(failed|empty|only-before)$/.test(id)) {
      let up = screen.getByTestId(id) as unknown as { parent: any; props: Record<string, any> } | null;
      while (up && !['record-state-scroll', 'record-list'].includes(up.props.testID)) up = up.parent;
      expect(up !== null).toBe(true);
    }
    // The pet's name and the icons' one-word labels keep to a line, at ordinary text only.
    const limited = cut().filter((t) => !['Nyx', 'Mochi', 'All', 'Vomiting', 'Loose stools', 'Coughs and sneezes', 'Lethargy', 'Noticed', 'Weight', 'Eating', 'Medicine'].includes(t));
    expect(limited).toEqual([]);
    if (scale > 1) expect(cut()).toEqual([]);
  });

  it('waiting: the page\'s shape, silent, and never "nothing logged"', async () => {
    let release: () => void = () => {};
    mockGate = new Promise((r) => { release = r; });
    await open();
    expect(screen.queryByTestId('record-waiting')).toBeNull();
    expect(screen.getByTestId('record-waiting', { includeHiddenElements: true })).toBeTruthy();
    expect(screen.queryByText(/othing logged/)).toBeNull();
    release();
    mockGate = null;
    await settle();
  });

  it('go to a date: every row whole, and 44 tall', async () => {
    await open();
    await press('record-caption');
    for (const row of screen.getAllByTestId(/^record-date-/)) {
      expect(Number(flat(row).minHeight)).toBeGreaterThanOrEqual(44);
      expect(flat(row).flexDirection).toBe(scale > 1 ? 'column' : 'row');
    }
    if (scale > 1) expect(cut()).toEqual([]);
  });
});

// docs/nyx-weight-log-requirements.md §7 criteria 12, 13, 14 and 16.
describe('the Weight view', () => {
  // Days in a row: a gap between them is a line of its own, and jest mounts only the first few.
  const lbs = (n: number) => Math.round((n / 2.20462) * 100) / 100;
  const weigh = (id: string, day: string, n: number, h = 12) => {
    event(id, 'weight_check', at(day, h).toISOString(), MOCHI.id);
    run('INSERT INTO weight_checks (id, event_id, pet_id, weight_kg) VALUES (?, ?, ?, ?)', `w-${id}`, id, MOCHI.id, lbs(n));
  };
  const openWeight = async (weight_kg: number | null = null) => {
    const pet = { ...MOCHI, weight_kg };
    usePetStore.setState({ activePet: pet, pets: [NYX, pet] });
    await open();
    await pick('weight');
  };
  const mark = (id: string) => screen.queryByTestId(`record-chart-weight-${id}`, { includeHiddenElements: true });
  /** A dot is one subpath, so its moves count the dots. */
  const dots = () => (String(mark('dots')?.props.d ?? '').match(/M/g) ?? []).length;
  const row = (id: string) => textOf(screen.getByTestId(`spine-node-${id}`) as unknown as RenderedNode);

  it('no weigh-ins: the words and Log a weight, beside entries of other kinds too', async () => {
    meal('mm', at('2027-01-05', 9).toISOString(), null, 'food-meal', MOCHI.id);
    await openWeight();
    expect(text('record-no-weigh-ins')).toContain('No weigh-ins yet');
    expect(screen.getByRole('button', { name: 'Log a weight' })).toBeTruthy();
    expect([dots(), mark('line')]).toEqual([0, null]);
  });

  it('a profile weight only: the number and where it is from, no dot, no row', async () => {
    meal('mm', at('2027-01-05', 9).toISOString(), null, 'food-meal', MOCHI.id);
    await openWeight(lbs(12.5));
    expect(text('record-setup-weight')).toMatch(/^12\.5 lbFrom Mochi’s profile\. Log a weigh-in and the line starts here\./);
    expect([dots(), mark('line')]).toEqual([0, null]);
    expect(screen.queryAllByTestId(/^spine-node-/)).toEqual([]);
  });

  it('a phone that has not read the entries yet claims nothing about the profile\'s number, until it has', async () => {
    run('DELETE FROM sync_watermarks');
    await openWeight(lbs(8.1));
    expect(text('record-weigh-ins-unread')).toMatch(/^From Mochi’s profile8\.1 lbAny weigh-ins already logged/);
    expect(text('record-weigh-ins-unread')).not.toMatch(/Typed|isn’t a weigh-in|No weigh-ins/);
    weigh('w1', '2026-12-19', 9.7);
    weigh('w2', '2026-12-20', 8.1);
    run(`INSERT INTO sync_watermarks (table_name, watermark) VALUES ('events', '2027-01-01T00:00:00Z')`);
    act(() => useSyncStore.getState().bumpHydrationTick());
    await settle();
    expect(row('w2')).toContain('1.6 lb less than on Dec 19, 2026');
  });

  // CUL-3452: whatever the server holds, and whether or not it can be reached, one sentence is true.
  it.each([
    ['the server holds a weigh-in this phone has not pulled', () => { mockServerWeighIns = { data: [{ id: 'x' }], error: null }; }],
    ['the server cannot be reached', () => { mockServerWeighIns = { data: null, error: new Error('offline') }; }],
    ['nobody is signed in', () => { mockSession = null; }],
  ])('a phone that has synced before: %s, and the number is the profile\'s, never "No weigh-ins yet"', async (_why, given) => {
    given();
    await openWeight(lbs(8.1));
    expect(text('record-setup-weight')).toMatch(/^8\.1 lbFrom Mochi’s profile\./);
    expect(text('record-setup-weight')).not.toMatch(/Typed|set Mochi up|isn’t a weigh-in|No weigh-ins/);
    expect(mockFilters.filter(([, column]) => column === 'event_type')).toEqual([]);
  });

  it('a new owner, whose read of the server found nothing: the marker for this account is enough, another\'s is not', async () => {
    run('DELETE FROM sync_watermarks');
    run(`INSERT INTO sync_watermarks (table_name, watermark) VALUES ('cold_start:record_read', 'someone-else')`);
    act(() => useAuthStore.setState({ user: { id: 'me' } } as never));
    await openWeight(lbs(12.5));
    expect(screen.getByTestId('record-weigh-ins-unread')).toBeTruthy();
    run(`UPDATE sync_watermarks SET watermark = 'me'`);
    act(() => useSyncStore.getState().bumpHydrationTick());
    await settle();
    expect(screen.getByTestId('record-setup-weight')).toBeTruthy();
    act(() => useAuthStore.setState({ user: null }));
  });

  // A stored 0 is no number (CUL-765).
  it.each([null, 0])('with no number on the profile (%s) the server is asked each time, up to now, and only its "none" is "No weigh-ins yet"', async (kg) => {
    await openWeight(kg);
    expect(screen.getByTestId('record-no-weigh-ins')).toBeTruthy();
    expect(mockFilters).toEqual(expect.arrayContaining([['eq', 'pet_id', MOCHI.id], ['eq', 'event_type', 'weight_check'], ['lte', 'occurred_at', expect.any(String)]]));
    const answers: [typeof mockServerWeighIns, object | null][] = [
      [{ data: [{ id: 'x' }], error: null }, {}],
      [{ data: null, error: new Error('offline') }, {}],
      [{ data: [], error: null }, null],
    ];
    for (const [weighIns, session] of answers) {
      mockServerWeighIns = weighIns;
      mockSession = session;
      await pick('all');
      await pick('weight');
      expect(text('record-weigh-ins-unread')).toContain('Weigh-ins haven’t loaded yet');
      expect(screen.getByRole('button', { name: 'Log a weight' })).toBeTruthy();
    }
  });

  it('a weigh-in dated ahead is in no view, so nothing waits for it', async () => {
    weigh('ahead', '2099-01-01', 8.1);
    await openWeight(lbs(8.1));
    expect(text('record-setup-weight')).toMatch(/^8\.1 lbFrom Mochi’s profile\./);
  });

  it('one removed here, and others logged on another phone since: never "No weigh-ins yet", with a number or without', async () => {
    weigh('w1', '2026-12-20', 8.1);
    run(`UPDATE events SET deleted_at = '2026-12-21T00:00:00Z' WHERE id = 'w1'`);
    mockServerWeighIns = { data: [{ id: 'w1' }, { id: 'x' }], error: null };
    await openWeight();
    expect(screen.getByTestId('record-weigh-ins-unread')).toBeTruthy();
    const pet = { ...MOCHI, weight_kg: lbs(8.1) };
    act(() => usePetStore.setState({ activePet: pet, pets: [NYX, pet] }));
    await settle();
    expect(screen.queryByTestId('record-no-weigh-ins')).toBeNull();
    expect(text('record-setup-weight')).toMatch(/^8\.1 lbFrom Mochi’s profile\./);
  });

  it('the first weigh-in, saved from here: nothing asks for a first one while the page re-reads', async () => {
    await openWeight();
    expect(screen.getByTestId('record-no-weigh-ins')).toBeTruthy();
    weigh('w1', '2027-01-20', 8.8, 9);
    const pet = { ...MOCHI, weight_kg: lbs(8.8) };
    act(() => usePetStore.setState({ activePet: pet, pets: [NYX, pet] }));
    // The page has not been told to read again.
    for (let i = 0; i < 2; i++) {
      expect(screen.queryByTestId('record-setup-weight')).toBeNull();
      expect(screen.queryByTestId('record-no-weigh-ins')).toBeNull();
      expect(screen.getByTestId('record-entries-waiting', { includeHiddenElements: true })).toBeTruthy();
      await settle();
    }
  });

  it('a removed weigh-in\'s number left on the profile is shown as the profile\'s', async () => {
    weigh('w1', '2026-12-20', 8.1);
    run(`UPDATE events SET deleted_at = '2026-12-21T00:00:00Z' WHERE id = 'w1'`);
    await openWeight(lbs(8.1));
    expect(text('record-setup-weight')).toMatch(/^8\.1 lbFrom Mochi’s profile\./);
  });

  it('a first weigh-in undone, its removal not sent yet: the setup weight is back', async () => {
    weigh('w1', '2027-01-20', 8.8, 9);
    run(`UPDATE events SET deleted_at = '2027-01-20T12:00:00Z' WHERE id = 'w1'`);
    mockServerWeighIns = { data: [{ id: 'w1' }], error: null };
    await openWeight(lbs(12.5));
    expect(screen.getByTestId('record-setup-weight')).toBeTruthy();
    // With no number to go back to, one this phone knows was removed is not one on its way.
    act(() => usePetStore.setState({ activePet: MOCHI, pets: [NYX, MOCHI] }));
    await settle();
    expect(screen.getByTestId('record-no-weigh-ins')).toBeTruthy();
  });

  it('one weigh-in: one dot, no line, no difference, and the setup weight and the button are gone', async () => {
    weigh('w1', '2026-12-20', 8.1);
    await openWeight(lbs(12.5));
    expect([dots(), mark('line')]).toEqual([1, null]);
    expect(row('w1')).toContain('8.1 lb');
    expect(row('w1')).not.toMatch(/than|Same/);
    for (const gone of ['record-setup-weight', 'record-no-weigh-ins', 'record-log-weight']) expect(screen.queryByTestId(gone)).toBeNull();
  });

  it('each row says how far it is from the one before, as part of the one button; under All it does not', async () => {
    weigh('w1', '2026-12-18', 9.7);
    weigh('w2', '2026-12-19', 8.2);
    weigh('w3', '2026-12-20', 8.1);
    await openWeight();
    expect([dots(), mark('line') !== null]).toEqual([3, true]);
    expect(row('w1')).not.toMatch(/than/);
    expect(row('w2')).toContain('1.5 lb less than on Dec 18, 2026');
    expect(row('w3')).toContain('0.1 lb less than on Dec 19, 2026');
    expect(screen.getByTestId('spine-node-w3').props.accessibilityLabel).toMatch(/^Weight, 8\.1 lb, 0\.1 lb less than on Dec 19, 2026, /);
    await pick('all');
    expect(row('w3')).toContain('8.1 lb');
    expect(row('w3')).not.toMatch(/lbs|than/);
  });

  it('a Weight filter over a month follows this view: its first weigh-in is measured from the one before the month, by date', async () => {
    // Corrected a second later, with both numbers on this phone and neither day in the month.
    const at0 = at('2026-12-31', 12);
    weigh('wrong', '2026-12-31', 97);
    run('UPDATE events SET occurred_at = ?, created_at = ? WHERE id = ?', new Date(at0.getTime() - 1000).toISOString(), new Date(at0.getTime() - 1000).toISOString(), 'wrong');
    weigh('w1', '2026-12-31', 9.7);
    weigh('w2', '2027-01-01', 8.2);
    await openWeight();
    act(() => {
      useHistoryScopeStore.getState().setFilter(MOCHI.id, { kind: 'type', type: 'weight_check' });
      useHistoryScopeStore.getState().setWindow(MOCHI.id, { kind: 'month', month: '2027-01' });
      useHistoryScopeStore.setState({ searchOpen: true });
    });
    await settle();
    expect(screen.queryByTestId('spine-node-w1')).toBeNull();
    expect(row('w2')).toContain('1.5 lb less than on Dec 31, 2026');
  });

  it('a correction whose number has not arrived, before the month: nothing is measured from what it may replace', async () => {
    weigh('w1', '2026-12-31', 8.2);
    event('late', 'weight_check', new Date(at('2026-12-31', 12).getTime() + 1000).toISOString(), MOCHI.id);
    weigh('w2', '2027-01-01', 8.2);
    await openWeight();
    act(() => {
      useHistoryScopeStore.getState().setFilter(MOCHI.id, { kind: 'type', type: 'weight_check' });
      useHistoryScopeStore.getState().setWindow(MOCHI.id, { kind: 'month', month: '2027-01' });
      useHistoryScopeStore.setState({ searchOpen: true });
    });
    await settle();
    expect(row('w2')).toContain('8.2 lb');
    expect(row('w2')).not.toMatch(/Same|than/);
  });

  it('a big loss, a big gain and no change wear one style', async () => {
    weigh('w1', '2026-12-17', 20);
    weigh('w2', '2026-12-18', 10);
    weigh('w3', '2026-12-19', 30);
    weigh('w4', '2026-12-20', 30);
    await openWeight();
    const styles = ['w2', 'w3', 'w4'].map((id) => StyleSheet.flatten(screen.getByTestId(`spine-carries-${id}`).props.style));
    expect(['w2', 'w3', 'w4'].map((id) => text(`spine-carries-${id}`))).toEqual([
      '10.0 lb less than on Dec 17, 2026', '20.0 lb more than on Dec 18, 2026', 'Same as on Dec 19, 2026',
    ]);
    expect(styles[1]).toEqual(styles[0]);
    expect(styles[2]).toEqual(styles[0]);
  });
});
