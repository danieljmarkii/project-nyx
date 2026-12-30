// One record, three screens (CUL-3608; floor item 12 of docs/nyx-daily-look-requirements.md):
// Home, Patterns and Record either all draw a calm look or none does. The database, the reads,
// the predicate and the three components are real; only the edges are stubbed.

jest.mock('expo-file-system', () => ({ File: class {} }));
jest.mock('./supabase', () => ({ supabase: { from: jest.fn(), auth: { getSession: async () => ({ data: { session: null } }) } } }));
jest.mock('./sync', () => ({
  pullToRefresh: jest.fn(async () => true), syncNow: jest.fn(), syncPendingLooks: jest.fn(async () => {}), syncPendingEvents: jest.fn(),
  syncPendingFeedingArrangements: jest.fn(), ensureEventAttachmentsSynced: jest.fn(), syncPendingVetVisits: jest.fn(),
}));
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => ({ width: 390, height: 844, scale: 3, fontScale: 1 }),
}));
jest.mock('react-native-gifted-charts', () => ({ LineChart: () => null }));
jest.mock('../components/surfaces/patterns/MonthInstrument', () => ({ MonthInstrument: () => null }));
jest.mock('react-native-safe-area-context', () => {
  const { View } = jest.requireActual('react-native');
  return { ...jest.requireActual('react-native-safe-area-context'), SafeAreaView: View, useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }) };
});
jest.mock('expo-router', () => {
  const React = require('react');
  const navigation = { isFocused: () => true, addListener: () => () => {} };
  return {
    Stack: { Screen: () => null },
    router: { push: jest.fn() },
    useLocalSearchParams: () => ({}),
    useNavigation: () => navigation,
    useFocusEffect: (cb: () => void | (() => void)) => { React.useEffect(() => cb(), [cb]); },
  };
});

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { DatabaseSync } = require('node:sqlite');
let mockRaw: InstanceType<typeof DatabaseSync>;
let mockFail: ((sql: string) => boolean) | null = null;
const mockAsk = (sql: string) => {
  if (mockFail?.(sql)) throw new Error('disk I/O error');
  return mockRaw.prepare(sql);
};
jest.mock('expo-sqlite', () => ({
  openDatabaseSync: () => ({
    getAllAsync: async (sql: string, params: unknown[] = []) => mockAsk(sql).all(...(params as never[])),
    getFirstAsync: async (sql: string, params: unknown[] = []) => mockAsk(sql).get(...(params as never[])) ?? null,
    runAsync: async (sql: string, params: unknown[] = []) => mockAsk(sql).run(...(params as never[])),
    execAsync: async (sql: string) => mockRaw.exec(sql),
  }),
}));

import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { View } from 'react-native';
import PatternsScreen from '../app/insights/index';
import { RecordScreen } from '../components/record/RecordScreen';
import { LookHeader } from '../components/surfaces/home/LookHeader';
import { useDietTrial } from '../hooks/useDietTrial';
import { useEventStore, type NyxEvent } from '../store/eventStore';
import { usePetStore, type Pet } from '../store/petStore';
import { TRIAL_FOR_CARD_SQL } from './dietTrialFacts';
import { notEatingFact } from './dietTrialCard';
import { DIET_TRIAL_SCHEMA_SQL } from './dietTrialMirror';
import { BASE_SCHEMA_SQL, applyColumnUpgrades } from './localSchema';
import { MEDICATION_SCHEMA_SQL } from './medications';
import { readTodayEvents } from './todayEventsQuery';
import { getDb } from './db';
import { clearTrialWarnings } from './trialWarningMemory';

jest.useFakeTimers({
  doNotFake: [
    'hrtime', 'nextTick', 'performance', 'queueMicrotask', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback',
    'cancelIdleCallback', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout',
  ],
});
afterAll(() => jest.useRealTimers());

const NYX: Pet = {
  id: 'pet-1', name: 'Nyx', species: 'cat', breed: null, date_of_birth: null, date_of_birth_precision: 'exact',
  sex: 'female', weight_kg: null, photo_path: null,
};
const at = (daysAgo: number, hour: number): Date => new Date(2027, 0, 20 - daysAgo, hour);
const dayOf = (d: Date): string => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const run = (sql: string, ...params: (string | number | null)[]) => mockRaw.prepare(sql).run(...(params as never[]));
function event(id: string, type: string, when: Date): void {
  const iso = when.toISOString();
  run(
    `INSERT INTO events (id, pet_id, event_type, occurred_at, occurred_at_confidence, source, created_at, updated_at, synced)
     VALUES (?, ?, ?, ?, 'witnessed', 'manual', ?, ?, 1)`,
    id, NYX.id, type, iso, iso, iso,
  );
}
function meal(daysAgo: number, hour: number, rating: string): void {
  const id = `m-${daysAgo}-${hour}`;
  event(id, 'meal', at(daysAgo, hour));
  run(`INSERT INTO meals (id, event_id, pet_id, food_item_id, intake_rating) VALUES (?, ?, ?, 'f1', ?)`, `x${id}`, id, NYX.id, rating);
}
/** Twenty days of looks, all calm, today's included. */
function looks(): void {
  for (let n = 0; n < 20; n++) {
    const id = `look-${n}`;
    const words = n % 4 === 1 ? '["played"]' : '[]';
    event(id, 'check_in', at(n, 10));
    run(
      'INSERT INTO looks (id, event_id, pet_id, outcome, words, local_day, vocab_version, created_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?)',
      `l${id}`, id, NYX.id, n % 4 === 1 ? 'observed' : 'nothing_unusual', words, dayOf(at(n, 10)), at(n, 10).toISOString(),
    );
  }
}

const settle = () =>
  act(async () => {
    for (let i = 0; i < 12; i++) await new Promise((r) => setTimeout(r, 0));
    await new Promise((r) => setTimeout(r, 60));
  });

/** The look on Home, handed the trial's register as Home hands it. */
function Home() {
  const { input, inputIsForPet } = useDietTrial(NYX.id);
  return <LookHeader trialNotEating={inputIsForPet && input ? notEatingFact(input) : null} />;
}

/** Whether each screen draws a calm look for this record. */
async function calmOn(): Promise<{ home: boolean; patterns: boolean; record: boolean }> {
  const today = await readTodayEvents<NyxEvent>(getDb(), NYX.id, at(0, 0));
  useEventStore.setState({ todayEvents: today });
  // One tree with a host at its root, a screen at a time.
  render(<View><Home /></View>);
  await settle();
  const home = screen.queryByText(/^Nothing unusual/) !== null;
  // Not merely blank: with every read answered, Home says it is holding the look.
  if (!home && mockFail === null) expect(screen.getByTestId('look-header-withheld')).toBeTruthy();
  screen.rerender(<View><PatternsScreen /></View>);
  await settle();
  expect(screen.getByTestId('what-you-noticed-card')).toBeTruthy();
  const patterns = screen.queryByText(/^Nothing unusual/) !== null;
  screen.rerender(<View><RecordScreen /></View>);
  await settle();
  fireEvent.press(screen.getByTestId('record-view-noticed'));
  await settle();
  const calm = /nothing unusual|played/i;
  const drawn = screen.queryByTestId('record-chart-words-hollow') !== null;
  expect(calm.test(screen.getByTestId('record-chart').props.accessibilityValue.text)).toBe(drawn);
  expect(screen.queryByTestId('record-chart-held') === null).toBe(drawn);
  return { home, patterns, record: drawn };
}

beforeEach(async () => {
  jest.setSystemTime(at(0, 12));
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
  mockFail = null;
  clearTrialWarnings();
  mockRaw = new DatabaseSync(':memory:');
  for (const sql of [BASE_SCHEMA_SQL, MEDICATION_SCHEMA_SQL, DIET_TRIAL_SCHEMA_SQL]) mockRaw.exec(sql);
  await applyColumnUpgrades(async (sql: string) => {
    try {
      mockRaw.exec(sql);
    } catch {
      /* another schema constant's table */
    }
  });
  run(`INSERT INTO food_items_cache (id, brand, product_name, format, food_type) VALUES ('f1', 'Brand', 'Rabbit', 'wet_food', 'meal')`);
  run(`INSERT INTO sync_watermarks (table_name, watermark) VALUES ('events', '2027-01-01T00:00:00Z')`);
  looks();
  usePetStore.setState({ activePet: NYX, pets: [NYX], isOnboarded: true });
});
afterEach(() => {
  jest.restoreAllMocks();
  mockRaw.close();
});

const eats = () => { for (let n = 0; n < 14; n++) [8, 11].forEach((h) => meal(n, h, 'all')); };
const trial = () => {
  run(`INSERT INTO diet_trials (id, pet_id, food_item_id, started_at, target_duration_days, status) VALUES ('t1', ?, 'f1', ?, 56, 'active')`, NYX.id, dayOf(at(15, 9)));
  run(`INSERT INTO diet_trial_foods (id, diet_trial_id, pet_id, food_item_id, role, food_label, allowed_from) VALUES ('tf', 't1', ?, 'f1', 'primary_diet', 'Rabbit', ?)`, NYX.id, dayOf(at(15, 9)));
};

const NONE = { home: false, patterns: false, record: false };
const EVERY = { home: true, patterns: true, record: true };

it.each<[string, () => void, typeof NONE]>([
  ['eats every bowl', eats, EVERY],
  ['is never rated', () => event('m0', 'meal', at(1, 8)), EVERY],
  ['ate, then refused three bowls', () => { for (let n = 3; n < 14; n++) meal(n, 8, 'all'); [0, 1, 2].forEach((n) => meal(n, 8, 'refused')); }, NONE],
  ['has refused the only bowls it was offered', () => [0, 1, 2].forEach((n) => meal(n, 8, 'refused')), NONE],
  ['is on a trial and eating it', () => { eats(); trial(); }, EVERY],
  // Too old for the pet's own arms: only the trial's register still says so.
  ['stopped eating its trial food and has not been rated since', () => { trial(); for (let n = 5; n < 14; n++) [8, 18].forEach((h) => meal(n, h, 'refused')); }, NONE],
  ['is on a trial that cannot be read', () => { eats(); trial(); mockFail = (sql) => sql === TRIAL_FOR_CARD_SQL; }, NONE],
])('a pet that %s: the three screens agree', async (_, seed, expected) => {
  seed();
  expect(await calmOn()).toEqual(expected);
});
