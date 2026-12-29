// With `record` off the History tab is History, as if Record had never been written (CUL-3327;
// docs/nyx-record-requirements.md §9 criterion 13; C-36).
//
// THE COMPARISON is against the code's absence: the tab with Record's whole module replaced by
// one that throws when it is drawn, over the real History screen and the real database reads.
// Never against the flag on, which would be green over an ungated leak. Patterns' own screens
// are not in this row's reach: nothing under `app/insights` imports Record, asserted below.
//
// THE FLOOR: the tree compared must hold History's own day cards and rows, and the same tab
// with the flag on must not equal it, or two empty screens would pass.

jest.mock('expo-file-system', () => ({ File: class {} }));
jest.mock('../../lib/supabase', () => ({ supabase: {} }));
jest.mock('../../lib/sync', () => ({
  syncNow: jest.fn(async () => undefined), syncPendingEvents: jest.fn(), syncPendingFeedingArrangements: jest.fn(),
  ensureEventAttachmentsSynced: jest.fn(), syncPendingVetVisits: jest.fn(),
}));
jest.mock('react-native-safe-area-context', () => jest.requireActual('react-native-safe-area-context/jest/mock').default);
jest.mock('../../hooks/useAppActive', () => ({ useAppActive: () => true }));
let mockRecordOn: unknown = false;
jest.mock('../../hooks/useAppConfig', () => {
  const actual = jest.requireActual('../../hooks/useAppConfig');
  const { resolveAllowlistFlag } = jest.requireActual('../../lib/appConfig');
  return { ...actual, useAllowlistFlag: (key: string) => (key === 'record' ? resolveAllowlistFlag(mockRecordOn, 'user-1', false) : false) };
});
jest.mock('expo-router', () => {
  const React = require('react');
  const navigation = { isFocused: () => true, addListener: () => () => {} };
  return {
    router: { push: jest.fn() },
    useLocalSearchParams: () => ({}),
    useNavigation: () => navigation,
    useFocusEffect: (cb: () => void) => React.useEffect(cb, [cb]),
  };
});
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { DatabaseSync } = require('node:sqlite');
let mockRaw: InstanceType<typeof DatabaseSync>;
const mockSql: string[] = [];
jest.mock('expo-sqlite', () => ({
  openDatabaseSync: () => ({
    getAllAsync: async (sql: string, params: unknown[] = []) => { mockSql.push(sql); return mockRaw.prepare(sql).all(...(params as never[])); },
    getFirstAsync: async (sql: string, params: unknown[] = []) => { mockSql.push(sql); return mockRaw.prepare(sql).get(...(params as never[])) ?? null; },
    runAsync: async (sql: string, params: unknown[] = []) => mockRaw.prepare(sql).run(...(params as never[])),
  }),
}));
/** Record gone: anything that draws it throws. */
let mockAbsent = false;
jest.mock('../../components/record/RecordScreen', () => {
  const actual = jest.requireActual('../../components/record/RecordScreen');
  return {
    RecordScreen: () => {
      if (mockAbsent) throw new Error('Record was drawn with its flag off');
      return actual.RecordScreen();
    },
  };
});

import * as fs from 'fs';
import * as path from 'path';
import { act, render } from '@testing-library/react-native';
import HistoryTab from './history';
import { TODAY, at } from '../../lib/__fixtures__/recordPage';
import { shiftDay } from '../../lib/historyDays';
import { BASE_SCHEMA_SQL, applyColumnUpgrades } from '../../lib/localSchema';
import { MEDICATION_SCHEMA_SQL } from '../../lib/medications';
import { DIET_TRIAL_SCHEMA_SQL } from '../../lib/dietTrialMirror';
import { useHistoryListStore } from '../../store/historyListStore';
import { defaultHistoryScope, useHistoryScopeStore } from '../../store/historyScopeStore';
import { usePetStore, type Pet } from '../../store/petStore';
import { useReducedMotionStore } from '../../store/reducedMotionStore';

jest.useFakeTimers({
  doNotFake: [
    'hrtime', 'nextTick', 'performance', 'queueMicrotask', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback',
    'cancelIdleCallback', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout',
  ],
});
jest.setSystemTime(at(TODAY, 12));
afterAll(() => jest.useRealTimers());

const NYX: Pet = {
  id: 'p1', name: 'Nyx', species: 'cat', breed: null, date_of_birth: null, date_of_birth_precision: 'exact', sex: 'female', weight_kg: null, photo_path: null,
};

beforeEach(async () => {
  mockRaw = new DatabaseSync(':memory:');
  for (const sql of [BASE_SCHEMA_SQL, MEDICATION_SCHEMA_SQL, DIET_TRIAL_SCHEMA_SQL]) mockRaw.exec(sql);
  await applyColumnUpgrades(async (sql: string) => {
    try { mockRaw.exec(sql); } catch { /* another schema constant's table */ }
  });
  for (let n = 0; n < 5; n++) {
    for (const [type, h] of [['meal', 8], ['vomit', 9], ['meal', 18]] as const) {
      const iso = at(shiftDay(TODAY, -n), n === 0 ? h - 8 : h).toISOString();
      if (n === 0 && type === 'meal' && h === 18) continue;
      mockRaw.prepare(
        `INSERT INTO events (id, pet_id, event_type, occurred_at, occurred_at_confidence, source, created_at, updated_at, synced) VALUES (?, 'p1', ?, ?, 'witnessed', 'manual', ?, ?, 1)`,
      ).run(`${type}-${n}-${h}`, type, iso, iso, iso);
    }
  }
  usePetStore.setState({ activePet: NYX, pets: [NYX] });
  useReducedMotionStore.setState({ reducedMotion: true } as never);
});
afterEach(() => mockRaw.close());

/** What the tab draws and what it read, from a cold start. */
async function drawn(opts: { flag: unknown; absent: boolean }): Promise<{ tree: string; sql: string[] }> {
  mockRecordOn = opts.flag;
  mockAbsent = opts.absent;
  mockSql.length = 0;
  useHistoryListStore.getState().reset();
  useHistoryScopeStore.setState({ ...defaultHistoryScope('p1'), pendingLanding: null });
  const view = render(<HistoryTab />);
  await act(async () => {
    for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0));
    await new Promise((r) => setTimeout(r, 60));
  });
  // A prop can hold an element, which closes a circle: what is drawn is what is compared.
  const seen = new WeakSet<object>();
  const tree = JSON.stringify(view.toJSON(), (key, value: unknown) => {
    if (typeof value !== 'object' || value === null) return value;
    if (key === '_owner' || key === 'refreshControl' || seen.has(value)) return undefined;
    seen.add(value);
    return value;
  });
  view.unmount();
  return { tree, sql: [...mockSql] };
}

// Off in every way a switch can be off: never set, false, malformed, open to someone else.
it.each([undefined, false, 'yes', { enabled: false, allowlist: ['someone-else'] }, { enabled: 'true' }])('off (%j): the tab is what it is without Record, tree and reads', async (flag) => {
  const without = await drawn({ flag: false, absent: true });
  const off = await drawn({ flag, absent: false });
  expect(off.tree).toBe(without.tree);
  expect(off.sql).toEqual(without.sql);
  // The floor.
  expect(off.tree).toContain(`history-day-header-${TODAY}`);
  expect(off.tree).toContain('spine-node-vomit-1-9');
  expect(off.sql.length).toBeGreaterThan(5);
});

it('on, the same tab is Record: the comparison above could have seen it', async () => {
  const off = await drawn({ flag: false, absent: false });
  const on = await drawn({ flag: { enabled: false, allowlist: ['user-1'] }, absent: false });
  expect(on.tree).not.toBe(off.tree);
  expect(on.tree).toContain('record-screen');
  expect(on.tree).not.toContain('history-v2-screen');
});

it('nothing outside the tab and the entry screen draws Record, Patterns included', () => {
  const root = path.resolve(__dirname, '../..');
  const users: string[] = [];
  const walk = (dir: string): void => {
    for (const e of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
      const rel = `${dir}/${e.name}`;
      if (e.isDirectory()) walk(rel);
      else if (/\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) && /from '[^']*components\/record\//.test(fs.readFileSync(path.join(root, rel), 'utf8'))) users.push(rel);
    }
  };
  ['app', 'components', 'hooks', 'lib', 'store', 'widgets'].forEach(walk);
  expect(users.filter((f) => f !== 'app/event/[id].tsx')).toEqual(['app/(tabs)/history.tsx']);
});
