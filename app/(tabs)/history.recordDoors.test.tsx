// Every registered door, tapped with Record open, lands where its row says (CUL-3335;
// docs/nyx-record-requirements.md §9 criterion 11). The closed half is `history.doors.test.tsx`
// for the links into History, and each sender's own suite for what it pushes to Patterns; the
// last test here opens Patterns' address with Record closed.
//
// REAL: the router (its own navigators and focus), the tab, Record, the door hook, the stores
// and the reads over the real schema. The links are the senders' own builders' (C-34), so what
// is asserted is what Record drew for the link a tap sends.
//
// EACH DOOR IS TAPPED FROM A PUSHED SCREEN OVER A RECORD ALREADY OPEN. That is the hard case,
// measured on this router: a push of `/(tabs)/history` from the root stack mounts a SECOND
// tabs navigator, so two Records are alive over one scope and one link. Only the one on
// screen may take it.
jest.mock('expo-file-system', () => ({ File: class {} }));
jest.mock('../../lib/supabase', () => {
  const query: Record<string, unknown> = {};
  for (const k of ['select', 'eq', 'lte', 'limit']) query[k] = () => query;
  query.abortSignal = async () => ({ data: [], error: null });
  return { supabase: { auth: { getSession: async () => ({ data: { session: null } }) }, from: () => query } };
});
jest.mock('../../lib/sync', () => ({
  pullToRefresh: jest.fn(async () => true), syncNow: jest.fn(async () => undefined), syncPendingEvents: jest.fn(),
  syncPendingFeedingArrangements: jest.fn(), ensureEventAttachmentsSynced: jest.fn(), syncPendingVetVisits: jest.fn(),
}));
jest.mock('react-native-safe-area-context', () => jest.requireActual('react-native-safe-area-context/jest/mock').default);
jest.mock('../../hooks/useAppActive', () => ({ useAppActive: () => true }));
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => ({ width: 390, height: 844, scale: 3, fontScale: 1 }),
}));
let mockRecordOn = true;
jest.mock('../../hooks/useAppConfig', () => {
  const actual = jest.requireActual('../../hooks/useAppConfig');
  return { ...actual, useAllowlistFlag: (key: string) => key === 'record' && mockRecordOn };
});
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { DatabaseSync } = require('node:sqlite');
let mockRaw: InstanceType<typeof DatabaseSync>;
jest.mock('expo-sqlite', () => ({
  openDatabaseSync: () => ({
    getAllAsync: async (sql: string, params: unknown[] = []) => mockRaw.prepare(sql).all(...(params as never[])),
    getFirstAsync: async (sql: string, params: unknown[] = []) => mockRaw.prepare(sql).get(...(params as never[])) ?? null,
    runAsync: async (sql: string, params: unknown[] = []) => mockRaw.prepare(sql).run(...(params as never[])),
    execAsync: async (sql: string) => mockRaw.exec(sql),
    getAllSync: (sql: string, params: unknown[] = []) => mockRaw.prepare(sql).all(...(params as never[])),
    getFirstSync: (sql: string, params: unknown[] = []) => mockRaw.prepare(sql).get(...(params as never[])) ?? null,
  }),
}));

import { Text } from 'react-native';
import { act, fireEvent, screen } from '@testing-library/react-native';
import { Stack, Tabs, router, type Href } from 'expo-router';
import { renderRouter } from 'expo-router/testing-library';
import HistoryTab from './history';
import { TODAY, at } from '../../lib/__fixtures__/recordPage';
import PatternsRoute from '../insights/index';
import { resolveTapThrough } from '../../lib/ask';
import { historyDayHref } from '../../lib/historyDateFilter';
import {
  HISTORY_DOORS, PATTERNS_DOORS, historyHref, patternsHref, rundownHistoryHref, savedWeightDoor, visitClipsHistoryHref,
  type HistoryDoorId, type PatternsDoorId,
} from '../../lib/historyDoors';
import { countLineDoorHref } from '../../lib/historyScreen';
import { olderLogsHistoryHref } from '../../lib/linkTargets';
import { lookMoreTodayHref } from '../../lib/lookCard';
import { noticedCardHref } from '../../lib/lookPatterns';
import { shiftDay, type HistoryFilter } from '../../lib/historyDays';
import { ALL_TIME, type HistoryWindowKey } from '../../lib/historyWindows';
import { SYMPTOM_TYPES } from '../../constants/eventTypes';
import { BASE_SCHEMA_SQL, applyColumnUpgrades } from '../../lib/localSchema';
import { MEDICATION_SCHEMA_SQL } from '../../lib/medications';
import { DIET_TRIAL_SCHEMA_SQL } from '../../lib/dietTrialMirror';
import { clearSpentTaps } from '../../lib/spentTaps';
import { defaultHistoryScope, useHistoryScopeStore } from '../../store/historyScopeStore';
import { usePetStore, type Pet } from '../../store/petStore';
import { useReducedMotionStore } from '../../store/reducedMotionStore';

/** Only Date is faked. `renderRouter` fakes every timer, so this runs again after it. */
function clock(): void {
  jest.useFakeTimers({
    doNotFake: [
      'hrtime', 'nextTick', 'performance', 'queueMicrotask', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback',
      'cancelIdleCallback', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout',
    ],
  });
  jest.setSystemTime(at(TODAY, 12));
}
afterAll(() => jest.useRealTimers());

const NYX: Pet = {
  id: 'p1', name: 'Nyx', species: 'cat', breed: null, date_of_birth: null, date_of_birth_precision: 'exact', sex: 'female', weight_kg: null, photo_path: null,
};
const MOCHI: Pet = { ...NYX, id: 'p2', name: 'Mochi' };

beforeEach(async () => {
  clock();
  mockRecordOn = true;
  mockRaw = new DatabaseSync(':memory:');
  for (const sql of [BASE_SCHEMA_SQL, MEDICATION_SCHEMA_SQL, DIET_TRIAL_SCHEMA_SQL]) mockRaw.exec(sql);
  await applyColumnUpgrades(async (sql: string) => {
    try { mockRaw.exec(sql); } catch { /* another schema constant's table */ }
  });
  // This phone has read the account's entries.
  mockRaw.exec(`INSERT INTO sync_watermarks (table_name, watermark) VALUES ('events', '2027-01-01T00:00:00Z')`);
  for (const pet of [NYX.id, MOCHI.id]) {
    for (let n = 0; n < 60; n++) {
      for (const [type, h] of [['meal', 8], ['vomit', 9], ['weight_check', 10]] as const) {
        if (type === 'weight_check' && n % 20 !== 0) continue;
        const iso = at(shiftDay(TODAY, -n), h).toISOString();
        mockRaw.prepare(
          `INSERT INTO events (id, pet_id, event_type, occurred_at, occurred_at_confidence, source, created_at, updated_at, synced) VALUES (?, ?, ?, ?, 'witnessed', 'manual', ?, ?, 1)`,
        ).run(`${pet}-${type}-${n}`, pet, type, iso, iso, iso);
        if (type === 'weight_check') mockRaw.prepare('INSERT INTO weight_checks (id, event_id, pet_id, weight_kg) VALUES (?, ?, ?, 4)').run(`w-${pet}-${n}`, `${pet}-${type}-${n}`, pet);
      }
    }
  }
  mockRaw.prepare(`INSERT INTO events (id, pet_id, event_type, occurred_at, occurred_at_confidence, source, created_at, updated_at, synced) VALUES ('look-1', 'p1', 'check_in', ?, 'witnessed', 'manual', ?, ?, 1)`).run(...Array(3).fill(at(TODAY, 7).toISOString()));
  mockRaw.prepare(`INSERT INTO looks (id, event_id, pet_id, outcome, words, local_day, created_at) VALUES ('l-1', 'look-1', 'p1', 'observed', '["hiding"]', ?, ?)`).run(TODAY, at(TODAY, 7).toISOString());
  mockRaw.exec(`INSERT INTO medication_items_cache (id, generic_name, brand_name) VALUES ('zyr', 'cetirizine', 'Zyrtec')`);
  for (const n of [50, 51, 52]) {
    const iso = at(shiftDay(TODAY, -n), 11).toISOString();
    mockRaw.prepare(`INSERT INTO events (id, pet_id, event_type, occurred_at, occurred_at_confidence, source, created_at, updated_at, synced) VALUES (?, 'p1', 'medication', ?, 'witnessed', 'manual', ?, ?, 1)`).run(`dose-${n}`, iso, iso, iso);
    mockRaw.prepare(`INSERT INTO medication_administrations (id, event_id, pet_id, medication_item_id, adherence) VALUES (?, ?, 'p1', 'zyr', 'given')`).run(`a-${n}`, `dose-${n}`);
  }
  mockRaw.prepare(`INSERT INTO vet_visits (id, pet_id, visited_at, clinic_name, reason, channel) VALUES ('v-1', 'p1', ?, 'Riverside', 'Recheck', 'in_clinic')`).run(shiftDay(TODAY, -40));
  clearSpentTaps();
  usePetStore.setState({ activePet: NYX, pets: [NYX, MOCHI] });
  useHistoryScopeStore.setState({ ...defaultHistoryScope(NYX.id), pendingLanding: null });
  useReducedMotionStore.setState({ reducedMotion: true } as never);
});
afterEach(() => mockRaw.close());

const settle = () =>
  act(async () => {
    for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0));
    await new Promise((r) => setTimeout(r, 60));
  });
const go = async (href: Href) => {
  act(() => router.push(href));
  await settle();
  await settle();
};
const ROUTES = {
  _layout: () => (
    <Stack screenOptions={{ headerShown: false }}>
      <Stack.Screen name="(tabs)" />
      <Stack.Screen name="elsewhere" />
      <Stack.Screen name="insights/index" />
      <Stack.Screen name="insights/trial" />
      <Stack.Screen name="insights/[metric]" />
      <Stack.Screen name="trial-exposures" />
    </Stack>
  ),
  '(tabs)/_layout': () => (
    <Tabs screenOptions={{ headerShown: false }}>
      <Tabs.Screen name="index" />
      <Tabs.Screen name="history" />
    </Tabs>
  ),
  '(tabs)/index': () => <Text>home</Text>,
  '(tabs)/history': HistoryTab,
  elsewhere: () => <Text>elsewhere</Text>,
  'insights/index': PatternsRoute,
  // The deep screens Record's count line opens: only where a tap lands is under test.
  'insights/trial': () => <Text>the trial so far</Text>,
  'insights/[metric]': () => <Text>one symptom</Text>,
  'trial-exposures': () => <Text>outside the trial diet</Text>,
};

interface Shown {
  pet: string;
  /** The icon that is on, or null while what was found is shown. */
  view: string | null;
  /** The two pills, while what was found is shown. */
  pills: string[] | null;
  /** The newest day the entries open on. */
  day: string | null;
}
type Host = { type: unknown; props: Record<string, any>; findAll: (p: (n: Host) => boolean) => Host[] };
/** Every Record alive, the one on screen last. */
function records(): Shown[] {
  const root = (screen as unknown as { UNSAFE_root: Host }).UNSAFE_root;
  return root
    .findAll((n) => typeof n.type === 'string' && n.props.testID === 'record-screen')
    .map((page) => {
      const hosts = page.findAll((n) => typeof n.type === 'string');
      const on = hosts.find((n) => /^record-view-/.test(n.props.testID ?? '') && n.props.accessibilityState?.checked);
      const pills = hosts.map((n) => n.props.accessibilityLabel as unknown).filter((l): l is string => typeof l === 'string' && /^(Filter|Date range): /.test(l));
      const day = hosts.find((n) => /^record-day-\d/.test(n.props.testID ?? ''));
      const pet = hosts.find((n) => n.props.testID === 'record-pet');
      return {
        pet: pet ? /^Switch pet — (.*) active$/.exec(pet.props.accessibilityLabel)?.[1] ?? '?' : usePetStore.getState().activePet?.name ?? '?',
        view: on ? on.props.testID.slice('record-view-'.length) : null,
        pills: pills.length ? pills : null,
        day: day ? day.props.testID.slice('record-day-'.length) : null,
      };
    });
}
const shown = (): Shown => records()[records().length - 1];

const DAY = shiftDay(TODAY, -30);
/** A course that ended before any date range a link could leave open. */
const COURSE = 'item:zyr';
const COURSE_LAST = shiftDay(TODAY, -50);
const ofRoute = (route: string): Href => route as Href;
/** What `app/ask.tsx` pushes for an answer's link: the target with a nonce added at the tap. */
function askHref(symptomType: string | undefined, window: string | undefined): Href {
  const nav = resolveTapThrough({ kind: 'filter', symptomType, window }, { trialWindowOffered: false, recordOpen: true });
  if (nav?.pathname !== '/(tabs)/history') throw new Error(`Ask's ${symptomType} ${window} does not reach Record`);
  return { pathname: nav.pathname, params: { ...nav.params, ts: '7' } };
}

type DoorCase = [door: HistoryDoorId | PatternsDoorId, name: string, href: () => Href, lands: Shown];
const found = (filter: string, range: string, day: string | null, pet = 'Nyx'): Shown => ({ pet, view: null, pills: [`Filter: ${filter}`, `Date range: ${range}`], day });
const at0 = (view: string, day: string, pet = 'Nyx'): Shown => ({ pet, view, pills: null, day });

const CASES: DoorCase[] = [
  ['widget-day', 'the frozen link, on its day and its pet', () => ofRoute(`/history?date=${DAY}&ts=7&pet=p2&src=widget`), at0('all', DAY, 'Mochi')],
  ['month-day', 'the month\'s day', () => historyDayHref(DAY, 7) as Href, at0('all', DAY)],
  ['food-mixed-bowls', 'the newest bowl\'s day', () => historyDayHref(DAY, 8) as Href, at0('all', DAY)],
  ['look-more-today', 'Noticed, today', () => ofRoute(lookMoreTodayHref(7)), found('Noticed', 'Today', TODAY)],
  ['noticed-card', 'Noticed', () => ofRoute(noticedCardHref(7)), at0('noticed', TODAY)],
  ['ask-provenance', 'a symptom over 30 days', () => askHref('vomit', '30d'), found('Vomit, 30 logged', 'Last 30 days', TODAY)],
  ['ask-provenance', 'a symptom over all time', () => askHref('vomit', 'all'), at0('vomit', TODAY)],
  ['ask-chip', 'today', () => ({ pathname: '/(tabs)/history', params: { date: 'today', ts: '7' } }) as Href, found('All types', 'Today', TODAY)],
  ['medication-course', 'that course', () => historyHref({ type: 'medication', course: COURSE }, 7) as Href, found('Zyrtec, 3 logged', 'All time', COURSE_LAST)],
  ['rundown', 'since the last visit', () => rundownHistoryHref({ scope: 'since-visit' }, true, 7) as Href, found('All types', 'Since the last vet visit, Dec 11, 2026', TODAY)],
  ['rundown', 'no symptoms in 30 days', () => rundownHistoryHref({ scope: 'symptoms-30d' }, true, 7) as Href, found('All symptoms, 30 logged', 'Last 30 days', TODAY)],
  ['rundown', 'a past course', () => rundownHistoryHref({ scope: 'course', courseKey: COURSE }, true, 7) as Href, found('Zyrtec, 3 logged', 'All time', COURSE_LAST)],
  ['rundown', 'every weigh-in', () => rundownHistoryHref({ scope: 'weight' }, true, 7) as Href, at0('weight', TODAY)],
  ['visit-clips', 'videos and links, on the booking\'s pet', () => visitClipsHistoryHref(MOCHI.id, 7) as Href, found('With a video or link, 0 logged', 'All time', null, 'Mochi')],
  ['add-link-older', 'the pet alone', () => olderLogsHistoryHref(MOCHI.id, 7) as Href, at0('all', TODAY, 'Mochi')],
  ['weight-saved', 'Weight, on the pet it was saved for', () => savedWeightDoor(MOCHI.id, true, 7).href as Href, at0('weight', TODAY, 'Mochi')],
  ['home-signal-foot', 'everything', () => patternsHref(true, 'all', 7) as Href, at0('all', TODAY)],
  ['home-coverage', 'everything', () => patternsHref(true, 'all', 8) as Href, at0('all', TODAY)],
  ['rundown-appetite', 'Eating', () => patternsHref(true, 'meal', 7) as Href, at0('eating', TODAY)],
  ['rundown-appetite', 'another pet\'s rundown', () => patternsHref(true, 'all', 9) as Href, at0('all', TODAY)],
  ['ask-answer', 'meals finished', () => askHref(undefined, '7d'), at0('eating', TODAY)],
  ['ask-answer', 'a kind this build does not know', () => askHref('a_later_kind', '7d'), at0('all', TODAY)],
  ['ask-patterns-chip', 'everything', () => patternsHref(true, 'all', 10) as Href, at0('all', TODAY)],
  ['history-count-line', 'Patterns\' address', () => countLineDoorHref('noticed-patterns', { kind: 'noticed' }) as Href, at0('all', TODAY)],
  ['patterns-address', 'itself', () => ofRoute('/insights'), at0('all', TODAY)],
];

async function openApp(url = '/'): Promise<void> {
  renderRouter(ROUTES, { initialUrl: url });
  clock();
  await settle();
}

it('every registered door has a case here', () => {
  expect([...new Set(CASES.map(([door]) => door))].sort()).toEqual([...HISTORY_DOORS, ...PATTERNS_DOORS].map((d) => d.id).sort());
});

describe.each(CASES)('%s: %s', (_door, _name, href, lands) => {
  it('from a pushed screen, over a Record left on another view', async () => {
    await openApp();
    await go(historyHref({ type: 'weight_check' }, 1) as Href);
    expect(shown()).toMatchObject({ view: 'weight' });
    await go(ofRoute('/elsewhere'));
    await go(href());
    expect(records()).toHaveLength(2);
    expect(shown()).toEqual(lands);
  });

  // The one Record there is, asked to move: a link that carried nothing would leave it on Weight.
  it('from Home, over a Record left on another view', async () => {
    await openApp();
    await go(historyHref({ type: 'weight_check' }, 1) as Href);
    await go('/(tabs)');
    const link = href();
    await go(link);
    // Patterns' address is a pushed screen, so what takes its place is a second set of tabs.
    expect(records()).toHaveLength(link === '/insights' ? 2 : 1);
    expect(shown()).toEqual(lands);
  });

  it('from Home, with Record not opened yet', async () => {
    await openApp();
    await go(href());
    expect(records()).toHaveLength(1);
    expect(shown()).toEqual(lands);
  });
});

it('the widget\'s link opens the app on its day, on its pet', async () => {
  await openApp(`/history?date=${DAY}&ts=7&pet=p2&src=widget`);
  await settle();
  expect(records()).toHaveLength(1);
  expect(shown()).toEqual(at0('all', DAY, 'Mochi'));
});

it('a link is taken once: back to the Record underneath, it is where the owner left it', async () => {
  await openApp();
  await go(historyHref({ type: 'weight_check' }, 1) as Href);
  await go(ofRoute('/elsewhere'));
  await go(askHref('vomit', 'all'));
  expect(shown()).toMatchObject({ view: 'vomit' });
  // The router's back leaves the second set of tabs by its own Home first.
  for (let i = 0; i < 3; i++) {
    act(() => router.back());
    await settle();
  }
  expect(screen.queryByText('elsewhere')).toBeNull();
  expect(records()).toHaveLength(1);
  expect(shown()).toMatchObject({ view: 'weight' });
});

it('a link left before the page had read it lands when the owner comes back to it', async () => {
  await openApp();
  act(() => router.push(askHref('vomit', 'all')));
  act(() => router.push(ofRoute('/elsewhere')));
  await settle();
  expect(records()).toHaveLength(1);
  expect(shown()).toMatchObject({ view: 'all' });
  act(() => router.back());
  await settle();
  expect(shown()).toEqual(at0('vomit', TODAY));
});

it('the rundown\'s appetite with no meal logged: there is no Eating icon, so the Meal filter says there are none', async () => {
  mockRaw.exec("DELETE FROM events WHERE event_type = 'meal'");
  await openApp();
  await go(patternsHref(true, 'meal', 7) as Href);
  expect(shown()).toEqual(found('Meal, 0 logged', 'All time', null));
});

it('Patterns\' address: Record takes its place and Patterns is not left underneath', async () => {
  await openApp();
  await go(ofRoute('/elsewhere'));
  await go(ofRoute('/insights'));
  expect(shown()).toEqual(at0('all', TODAY));
  const under = (screen as unknown as { getRouterState: () => { routes: { state: { routes: { name: string }[] } }[] } }).getRouterState();
  expect(under.routes[0].state.routes.map((r) => r.name)).toEqual(['(tabs)', 'elsewhere', '(tabs)']);
});

it('Patterns\' address with Record closed is Patterns, and nothing sends it on', async () => {
  mockRecordOn = false;
  await openApp();
  await go(ofRoute('/insights'));
  expect((screen as unknown as { getPathname: () => string }).getPathname()).toBe('/insights');
  expect(screen.getByText(/Weight/)).toBeTruthy();
  expect(records()).toHaveLength(0);
});

// ── The count line Record draws over what was found (CUL-3611) ──
// It is History's own line, so its doors are History's. One under All symptoms goes to Patterns,
// which with Record open is Record again: a tap took the owner to the top of the page and dropped
// the search. Every filter and date range Record can be asked for is walked here, and every door
// drawn is tapped.
describe('the doors under what was found', () => {
  const symptomTypes = [...SYMPTOM_TYPES];
  const FILTERS: HistoryFilter[] = [
    { kind: 'all' }, { kind: 'symptoms' }, { kind: 'noticed' }, { kind: 'photographed' }, { kind: 'noted' }, { kind: 'linked' },
    ...['meal', 'medication', 'weight_check', 'stool_normal', ...symptomTypes].map((type) => ({ kind: 'type', type }) as HistoryFilter),
  ];
  const WINDOWS: HistoryWindowKey[] = [ALL_TIME, { kind: 'last', days: 30 }, { kind: 'trial' }];
  const pathname = () => (screen as unknown as { getPathname: () => string }).getPathname();
  const asked = () => {
    const { filter, window, searchOpen, searchText } = useHistoryScopeStore.getState();
    return { filter, window, searchOpen, searchText };
  };
  async function openSearch(filter: HistoryFilter, window: HistoryWindowKey): Promise<void> {
    act(() => {
      const scope = useHistoryScopeStore.getState();
      scope.openSearch(NYX.id);
      scope.setFilter(NYX.id, filter);
      scope.setWindow(NYX.id, window);
    });
    await settle();
    await settle();
  }
  beforeEach(() => {
    mockRaw.prepare(`INSERT INTO diet_trials (id, pet_id, started_at, target_duration_days, status, target_protein) VALUES ('t1', 'p1', ?, 56, 'active', 'rabbit')`).run(shiftDay(TODAY, -20));
  });

  it('none opens Patterns or names it, each comes back to the same search, and the door list agrees', async () => {
    await openApp();
    await go(ofRoute('/(tabs)/history'));
    const push = jest.spyOn(router, 'push');
    const landed = new Set<string>();
    let toPatterns = 0;
    for (const filter of FILTERS) {
      for (const window of WINDOWS) {
        await openSearch(filter, window);
        const before = asked();
        const page = shown();
        const doors = screen.queryAllByTestId(/^history-door-/).map((n) => ({ id: n.props.testID as string, label: n.props.accessibilityLabel as string }));
        for (const { id, label } of doors) {
          push.mockClear();
          fireEvent.press(screen.getByTestId(id));
          await settle();
          expect(push).toHaveBeenCalledTimes(1);
          if (push.mock.calls[0][0] === '/insights') toPatterns += 1;
          expect({ filter, window, label, pathname: pathname() }).not.toMatchObject({ pathname: '/history' });
          expect(label).not.toMatch(/Patterns/);
          landed.add(pathname());
          act(() => router.back());
          await settle();
          expect({ door: label, ...asked() }).toEqual({ door: label, ...before });
          expect(shown()).toEqual(page);
        }
      }
    }
    push.mockRestore();
    // Not vacuous: one symptom's screen for each symptom, and both of the trial's.
    expect([...landed].sort()).toEqual(['/insights/trial', '/trial-exposures', ...symptomTypes.map((t) => `/insights/${t}`)].sort());
    const row = PATTERNS_DOORS.find((d) => d.id === 'history-count-line');
    expect({ drawnWithRecordOpen: toPatterns > 0 }).toEqual({ drawnWithRecordOpen: row?.closedOnly !== true });
  }, 120000);

  // Record's own line under the chart sends from the same row of the door list.
  it('with no search open, the line under the chart opens none of Patterns either', async () => {
    await openApp();
    await go(ofRoute('/(tabs)/history'));
    const push = jest.spyOn(router, 'push');
    for (const view of ['all', 'eating', 'vomit']) {
      fireEvent.press(screen.getByTestId(`record-view-${view}`));
      await settle();
      const doors = screen.queryAllByTestId(/^record-door-/).map((n) => ({ id: n.props.testID as string, label: n.props.accessibilityLabel as string }));
      expect(doors.map((d) => d.label)).toEqual(['Outside the trial diet']);
      for (const { id } of doors) {
        push.mockClear();
        fireEvent.press(screen.getByTestId(id));
        await settle();
        expect(push.mock.calls).toEqual([['/trial-exposures']]);
        act(() => router.back());
        await settle();
        expect(shown()).toMatchObject({ view });
      }
    }
    push.mockRestore();
  });

  it('with words typed the line draws no door, and the words stay', async () => {
    await openApp();
    await go(ofRoute('/(tabs)/history'));
    for (const filter of [{ kind: 'all' }, { kind: 'symptoms' }, { kind: 'type', type: 'vomit' }] as HistoryFilter[]) {
      act(() => useHistoryScopeStore.getState().setSearchText(NYX.id, 'rabbit'));
      await openSearch(filter, ALL_TIME);
      expect(screen.getByText(/Searching for/)).toBeTruthy();
      expect(screen.queryAllByTestId(/^history-door-/)).toHaveLength(0);
      expect(asked()).toMatchObject({ filter, searchOpen: true, searchText: 'rabbit' });
    }
  });

  it('All symptoms keeps its count, with no door under it outside a trial', async () => {
    mockRaw.exec('DELETE FROM diet_trials');
    await openApp();
    await go(ofRoute('/(tabs)/history'));
    await openSearch({ kind: 'symptoms' }, ALL_TIME);
    expect(screen.getByText(/60 symptoms on 60 days/)).toBeTruthy();
    expect(screen.queryAllByTestId(/^history-door-/)).toHaveLength(0);
    expect(screen.queryByTestId('history-count-doors')).toBeNull();
  });
});
