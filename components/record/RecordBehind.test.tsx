// A warning over a page that holds less than it counts (CUL-3609): the whole page, with the real
// chart, over a real database. The server's warning is in hand throughout.
//
// symptom-list-ok: test data; it decides no membership.

jest.mock('expo-file-system', () => ({ File: class {} }));
let mockSignal: Record<string, unknown> | null = null;
jest.mock('../../lib/supabase', () => {
  const from = (table: string) => {
    const q: Record<string, unknown> = { maybeSingle: async () => ({ data: table === 'ai_signals' ? mockSignal : null, error: null }), abortSignal: async () => ({ data: [], error: null }) };
    for (const k of ['select', 'eq', 'in', 'order', 'limit', 'lte', 'gte', 'is']) q[k] = () => q;
    return q;
  };
  const channel = { on: () => channel, subscribe: () => channel };
  return { supabase: { auth: { getSession: async () => ({ data: { session: null } }) }, from, channel: () => channel, removeChannel: () => {}, functions: { invoke: async () => ({ data: null, error: new Error('offline') }) } } };
});
jest.mock('react-native-safe-area-context', () => ({
  ...jest.requireActual('react-native-safe-area-context'),
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
}));
jest.mock('../../lib/sync', () => ({
  pullToRefresh: jest.fn(async () => true), syncPendingEvents: jest.fn(async () => {}), syncPendingMeals: jest.fn(async () => {}),
  syncPendingFeedingArrangements: jest.fn(), ensureEventAttachmentsSynced: jest.fn(), syncPendingVetVisits: jest.fn(),
}));
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({ __esModule: true, default: () => ({ width: 390, height: 844, scale: 3, fontScale: 1 }) }));
jest.mock('../../hooks/useAppActive', () => ({ useAppActive: () => true }));
jest.mock('../../lib/signalLead', () => ({ loadSignalRowScreen: async () => ({ kind: 'unanswered' }) }));
jest.mock('expo-router', () => {
  const React = require('react');
  return {
    router: { push: jest.fn() },
    useLocalSearchParams: () => ({}),
    useNavigation: () => mockNavigation,
    useFocusEffect: (cb: () => void) => React.useEffect(cb, [cb]),
  };
});
const mockNavigation = { isFocused: () => true, addListener: () => () => {} };

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { DatabaseSync } = require('node:sqlite');
let mockRaw: InstanceType<typeof DatabaseSync>;
jest.mock('expo-sqlite', () => ({
  openDatabaseSync: () => ({
    getAllAsync: async (sql: string, params: unknown[] = []) => mockRaw.prepare(sql).all(...(params as never[])),
    getFirstAsync: async (sql: string, params: unknown[] = []) => mockRaw.prepare(sql).get(...(params as never[])) ?? null,
    getAllSync: () => [],
    runAsync: async (sql: string, params: unknown[] = []) => mockRaw.prepare(sql).run(...(params as never[])),
    execAsync: async (sql: string) => mockRaw.exec(sql),
  }),
}));

import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { TODAY, at } from '../../lib/__fixtures__/recordPage';
import { DIET_TRIAL_SCHEMA_SQL } from '../../lib/dietTrialMirror';
import { shiftDay } from '../../lib/historyDays';
import { BASE_SCHEMA_SQL, applyColumnUpgrades } from '../../lib/localSchema';
import { MEDICATION_SCHEMA_SQL } from '../../lib/medications';
import { cancelPendingSignalRegens } from '../../lib/signal';
import { defaultHistoryScope, useHistoryScopeStore } from '../../store/historyScopeStore';
import { usePetStore, type Pet } from '../../store/petStore';
import { useSyncStore } from '../../store/syncStore';
import { RecordScreen } from './RecordScreen';

jest.useFakeTimers({ doNotFake: ['hrtime', 'nextTick', 'performance', 'queueMicrotask', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback', 'cancelIdleCallback', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
jest.setSystemTime(at(TODAY, 12));
afterAll(() => jest.useRealTimers());

const NYX: Pet = { id: 'pet-1', name: 'Nyx', species: 'cat', breed: null, date_of_birth: null, date_of_birth_precision: 'exact', sex: 'female', weight_kg: null, photo_path: null };
const run = (sql: string, ...params: (string | number | null)[]) => mockRaw.prepare(sql).run(...(params as never[]));
function event(id: string, type: string, when: Date, deleted: Date | null = null): void {
  const iso = when.toISOString();
  run(`INSERT INTO events (id, pet_id, event_type, occurred_at, occurred_at_confidence, source, created_at, updated_at, deleted_at, synced) VALUES (?, ?, ?, ?, 'witnessed', 'manual', ?, ?, ?, 1)`,
    id, NYX.id, type, iso, iso, (deleted ?? when).toISOString(), deleted?.toISOString() ?? null);
}
const COUGH_DAYS = [1, 2, 3, 4, 5].map((n) => shiftDay(TODAY, -n));
const coughs = (n: number, deleted: Date | null = null) => COUGH_DAYS.slice(0, n).forEach((day) => event(`cough-${day}`, 'cough', at(day, 9), deleted));
/** Three months of vomits and visits, with days nobody logged on. */
function others(): void {
  for (let n = 0; n < 90; n++) if (n % 4 !== 1) event(`v${n}`, n % 8 === 0 ? 'vomit' : 'diarrhea', at(shiftDay(TODAY, -n), 8));
  run(`INSERT INTO vet_visits (id, pet_id, visited_at, clinic_name, reason, channel) VALUES ('visit', ?, ?, 'Riverside', 'Recheck', 'in_clinic')`, NYX.id, shiftDay(TODAY, -20));
}
const COUGHING = { type: 'symptom_worsening', priorityClass: 'safety', symptomType: 'cough', currentCount: 5, priorCount: 0, currentDays: 5, priorDays: 0, trigger: 'more_days', tier: 'firm', windowDays: 7 };
const signalOf = (...findings: object[]) => ({
  signal_text: null, is_building: false, coverage: [], engine_flags: null,
  findings: findings.map((finding, rank) => ({ rank, text: '', finding })),
  generated_at: at(TODAY, 11).toISOString(), expires_at: at(shiftDay(TODAY, 1), 11).toISOString(),
});

type Node = { props: Record<string, unknown>; children: (Node | string)[] | null };
/** Every word on the page, seen or spoken, but the strip's own. */
function said(): string[] {
  const out: string[] = [];
  const walk = (node: Node | string | null): void => {
    if (node === null) return;
    if (typeof node === 'string') return void out.push(node);
    if (node.props.testID === 'record-warning-box') return;
    const value = node.props.accessibilityValue as { text?: string } | undefined;
    for (const s of [node.props.accessibilityLabel, node.props.accessibilityHint, value?.text]) if (typeof s === 'string') out.push(s);
    node.children?.forEach(walk);
  };
  const tree = screen.toJSON() as unknown as Node | Node[];
  (Array.isArray(tree) ? tree : [tree]).forEach(walk);
  return out;
}
const DENIES = /\b(no|none(?! of\b)|nothing)\b[^.,]*\blogged\b|when you log one|every one logged|first log\b|not weighed|starts here/i;
const denials = () => said().filter((s) => DENIES.test(s));

const settle = () => act(async () => {
  for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0));
  await new Promise((r) => setTimeout(r, 60));
});
async function open(): Promise<void> {
  render(<RecordScreen />);
  await settle();
}
const tapWarning = async () => {
  fireEvent.press(screen.getByTestId('record-warning'));
  await settle();
  await settle();
};
const LINE = "The warning above counts coughs that haven't reached this phone yet.";

beforeEach(async () => {
  mockRaw = new DatabaseSync(':memory:');
  for (const sql of [BASE_SCHEMA_SQL, MEDICATION_SCHEMA_SQL, DIET_TRIAL_SCHEMA_SQL]) mockRaw.exec(sql);
  await applyColumnUpgrades(async (sql: string) => {
    try {
      mockRaw.exec(sql);
    } catch {
      /* another schema constant's table */
    }
  });
  run(`INSERT INTO sync_watermarks (table_name, watermark) VALUES ('events', '2027-01-01T00:00:00Z')`);
  cancelPendingSignalRegens();
  mockSignal = signalOf(COUGHING);
  usePetStore.setState({ pets: [NYX], activePet: NYX });
  useHistoryScopeStore.setState({ ...defaultHistoryScope(NYX.id), landTick: 0, doorTick: 0 });
});

it('no entry of the sign here: neither the page nor what the warning opens says it was not logged', async () => {
  others();
  await open();
  expect(screen.getByTestId('record-short')).toHaveTextContent(LINE);
  expect(denials()).toEqual([]);
  await tapWarning();
  expect(screen.getByTestId('record-found-nothing')).toHaveTextContent(/^No cough on this phone yet/);
  expect(screen.getByTestId('record-short')).toHaveTextContent(LINE);
  expect(denials()).toEqual([]);
});

it('some of them here: the line stands over the lower count, in every view', async () => {
  others();
  coughs(2);
  await open();
  await tapWarning();
  expect(screen.getByTestId('record-short')).toHaveTextContent(LINE);
  expect(denials()).toEqual([]);
  for (const view of screen.getAllByTestId(/^record-view-/).map((v) => v.props.testID as string)) {
    fireEvent.press(screen.getByTestId(view));
    await settle();
    expect([view, denials()]).toEqual([view, []]);
    expect(said().join(' ')).not.toContain('since the last visit');
  }
});

it('goes by itself once they arrive, and the page is then the one a phone holding them all shows', async () => {
  others();
  coughs(2);
  await open();
  COUGH_DAYS.slice(2).forEach((day) => event(`cough-${day}`, 'cough', at(day, 9)));
  act(() => useSyncStore.setState((s) => ({ hydrationTick: s.hydrationTick + 1 })));
  await settle();
  expect(screen.queryByTestId('record-short')).toBeNull();
  const after = said();
  screen.unmount();
  mockSignal = signalOf();
  cancelPendingSignalRegens();
  await open();
  expect(screen.queryByTestId('record-warning')).toBeNull();
  expect(after).toEqual(said());
  expect(denials().length).toBeGreaterThan(0);
});

it('stands over a list opened on an older day, and keeps its words while the record is read again', async () => {
  others();
  coughs(2);
  await open();
  act(() => useHistoryScopeStore.getState().applyDoor(NYX.id, { filter: { kind: 'all' }, window: { kind: 'all' }, landOn: shiftDay(TODAY, -60) }));
  await settle();
  await settle();
  expect(screen.queryByTestId(`record-day-${TODAY}`)).toBeNull();
  expect(screen.getByTestId('record-short')).toHaveTextContent(LINE);
  expect(denials()).toEqual([]);
  const seen = new Set<string>();
  act(() => useSyncStore.setState((s) => ({ hydrationTick: s.hydrationTick + 1 })));
  for (let i = 0; i < 60; i++) {
    await act(async () => void (await new Promise((r) => setTimeout(r, 2))));
    seen.add(screen.queryByTestId('record-short') === null ? 'gone' : said().filter((s) => s.startsWith('The warning above')).join());
  }
  expect([...seen]).toEqual([LINE]);
});

it('a weight warning over a profile weight and no weigh-in here', async () => {
  usePetStore.setState({ pets: [{ ...NYX, weight_kg: 4 }], activePet: { ...NYX, weight_kg: 4 } });
  mockSignal = signalOf({ type: 'weight_loss', priorityClass: 'safety', tier: 'firm', latestDay: shiftDay(TODAY, -2), highBeforeDay: shiftDay(TODAY, -60), latest: { kg: 3.6, confirmed: true }, highBefore: { kg: 4.4, confirmed: true } });
  others();
  await open();
  fireEvent.press(screen.getByTestId('record-view-weight'));
  await settle();
  await settle();
  expect(screen.getByTestId('record-weigh-ins-unread')).toHaveTextContent(/once they reach this phone/);
  expect(screen.getByTestId('record-short')).toHaveTextContent("The warning above counts weigh-ins that haven't reached this phone yet.");
  expect(denials()).toEqual([]);
});

it('removed ones are never said to be on their way', async () => {
  others();
  coughs(5, at(TODAY, 11));
  await open();
  await tapWarning();
  expect(screen.getByTestId('record-short')).toHaveTextContent("The warning above counts coughs that were removed or changed, or aren't on this phone.");
  expect(denials()).toEqual([]);
});

it('a phone with nothing on it yet', async () => {
  await open();
  expect(screen.getByTestId('record-empty')).toHaveTextContent(`Nothing on this phone yet${LINE}`);
  expect(denials()).toEqual([]);
});

it('a phone with only a visit on it', async () => {
  run(`INSERT INTO vet_visits (id, pet_id, visited_at, clinic_name, reason, channel) VALUES ('visit', ?, ?, 'Riverside', 'Recheck', 'in_clinic')`, NYX.id, shiftDay(TODAY, -20));
  await open();
  expect(screen.getByTestId('record-only-before')).toHaveTextContent(new RegExp(LINE));
  expect(denials()).toEqual([]);
});
