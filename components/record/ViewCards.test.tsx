// The cards on the page (CUL-3330; docs/nyx-record-requirements.md §2.5), over the real reads and
// the real schema: each card's number is the entries it opens, a card with nothing to show is
// absent, and one that could not be read says so.

jest.mock('expo-file-system', () => ({ File: class {} }));
jest.mock('../../lib/supabase', () => ({ supabase: {} }));
jest.mock('../../lib/sync', () => ({}));
let mockScale = 1;
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => ({ width: 390, height: 844, scale: 3, fontScale: mockScale }),
}));
jest.mock('expo-router', () => ({ router: { push: jest.fn() } }));
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { DatabaseSync } = require('node:sqlite');
let mockRaw: InstanceType<typeof DatabaseSync>;
let mockFail: ((sql: string) => boolean) | null = null;
const mockCheck = (sql: string) => {
  if (mockFail?.(sql)) throw new Error('disk I/O error');
};
jest.mock('expo-sqlite', () => ({
  openDatabaseSync: () => ({
    getAllAsync: async (sql: string, params: unknown[] = []) => {
      mockCheck(sql);
      return mockRaw.prepare(sql).all(...(params as never[]));
    },
    getFirstAsync: async (sql: string, params: unknown[] = []) => {
      mockCheck(sql);
      return mockRaw.prepare(sql).get(...(params as never[])) ?? null;
    },
    runAsync: async (sql: string, params: unknown[] = []) => mockRaw.prepare(sql).run(...(params as never[])),
    execAsync: async (sql: string) => mockRaw.exec(sql),
  }),
}));

import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import { router } from 'expo-router';
import { TODAY, at } from '../../lib/__fixtures__/recordPage';
import { shiftDay } from '../../lib/historyDays';
import { BASE_SCHEMA_SQL, applyColumnUpgrades } from '../../lib/localSchema';
import { MEDICATION_SCHEMA_SQL } from '../../lib/medications';
import { DIET_TRIAL_SCHEMA_SQL } from '../../lib/dietTrialMirror';
import { getTimingPanel, timingSampleLine } from '../../lib/patternsTiming';
import { viewTallyOf } from '../../lib/recordCounts';
import { readRecordPage, type RecordPageData } from '../../lib/recordPageReads';
import { usePetStore, type Pet } from '../../store/petStore';
import { ViewCards } from './ViewCards';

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
const run = (sql: string, ...params: (string | number | null)[]) => mockRaw.prepare(sql).run(...(params as never[]));
function event(id: string, type: string, day: string, h: number, m = 0, confidence: string | null = 'witnessed'): void {
  const iso = at(day, h, m).toISOString();
  run(
    `INSERT INTO events (id, pet_id, event_type, occurred_at, occurred_at_confidence, source, created_at, updated_at, synced)
     VALUES (?, 'pet-1', ?, ?, ?, 'manual', ?, ?, 1)`,
    id, type, iso, confidence, iso, iso,
  );
}
function meal(id: string, day: string, h: number, rating: string | null, food = 'f1'): void {
  event(id, 'meal', day, h);
  run(`INSERT INTO meals (id, event_id, pet_id, food_item_id, intake_rating) VALUES (?, ?, 'pet-1', ?, ?)`, `m-${id}`, id, food, rating);
}
const back = (n: number) => shiftDay(TODAY, -n);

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
  mockFail = null;
  mockScale = 1;
  (router.push as jest.Mock).mockClear();
  usePetStore.setState({ activePet: NYX, pets: [NYX] });
  run(`INSERT INTO food_items_cache (id, brand, product_name, format, food_type) VALUES ('f1', 'Royal Canin', 'Rabbit', 'wet_food', 'meal'), ('f2', 'Tiki', 'Tuna', 'treat', 'treat')`);
});
afterEach(() => mockRaw.close());

const settle = () => act(async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0)); });
async function show(key: string): Promise<RecordPageData> {
  const data = await readRecordPage('pet-1', TODAY);
  render(<ViewCards view={data.views.find((v) => v.key === key)!} data={data} />);
  await settle();
  return data;
}
const viewIn = (data: RecordPageData, key: string) => data.views.find((v) => v.key === key)!;
const num = (text: string) => Number(text.replace(/,/g, ''));

describe('a symptom', () => {
  beforeEach(() => {
    for (let i = 0; i < 6; i++) {
      meal(`m${i}`, back(i), 8, null);
      event(`v${i}`, 'vomit', back(i), 8 + (i % 3), 20);
    }
    event('v-close', 'vomit', back(0), 8, 40); // the same episode as v0
    event('v-found', 'vomit', back(7), 7, 0, 'estimated');
  });

  it('Time of day: the dots and the quarters are the entries with a time, the rest are in words, and they add up to the view', async () => {
    const data = await show('vomit');
    const card = within(screen.getByTestId('record-card-time-of-day'));
    const total = viewTallyOf(data.facts.days, data.facts.range, viewIn(data, 'vomit')).count!;
    const quarters = card.getAllByTestId(/^record-quarter-/).reduce((n, q) => n + num(q.props.children), 0);
    expect(total).toBe(8);
    expect(quarters).toBe(7);
    expect(card.getAllByTestId('record-time-dot', { includeHiddenElements: true })).toHaveLength(7);
    expect(card.getByText(/^7 of 8 vomits since/)).toBeTruthy();
    expect(card.getByText("1 was found later or has no exact time, so it isn't drawn.")).toBeTruthy();
    fireEvent.press(screen.getByTestId('record-card-time-of-day'));
    expect(router.push).toHaveBeenCalledWith({ pathname: '/insights/[metric]', params: { metric: 'vomit' } });
  });

  it('Time since food: its numbers are its screen\'s, and it says why they are not the view\'s', async () => {
    await show('vomit');
    const lane = (await getTimingPanel('pet-1'))!;
    const card = within(screen.getByTestId('record-card-time-since-food'));
    expect(lane.totalCount).toBe(7);
    for (const b of lane.bandRows) expect(num(card.getByTestId(`record-band-${b.band}`).props.children)).toBe(b.count);
    expect(card.getByText(timingSampleLine(lane))).toBeTruthy();
    expect(card.getByText(/^1 episode couldn't be timed/)).toBeTruthy();
    expect(card.getByText(/count as one episode/)).toBeTruthy();
    fireEvent.press(screen.getByTestId('record-card-time-since-food'));
    expect(router.push).toHaveBeenCalledWith('/insights/timing');
  });

  it('a long gap that followed a refused bowl says so, on the card and to VoiceOver', async () => {
    mockRaw.exec('DELETE FROM meals; DELETE FROM events');
    for (let i = 0; i < 5; i++) {
      meal(`ate${i}`, back(i), 6, 'all');
      meal(`no${i}`, back(i), 12, 'refused');
      event(`v${i}`, 'vomit', back(i), 12, 10);
    }
    await show('vomit');
    const card = screen.getByTestId('record-card-time-since-food');
    expect(num(within(card).getByTestId('record-band-long').props.children)).toBe(5);
    expect(within(card).getByText(/^5 of the 5 episodes 6h or more after eating followed a refused meal\. /)).toBeTruthy();
    expect(card.props.accessibilityLabel).toContain('followed a refused meal');
    expect(within(card).queryByText(/count as one episode/)).toBeNull();
  });

  it('a vomit dated tomorrow is not two logged close together', async () => {
    mockRaw.exec("DELETE FROM events WHERE id = 'v-close'");
    event('v-next', 'vomit', shiftDay(TODAY, 1), 9);
    await show('vomit');
    expect(within(screen.getByTestId('record-card-time-since-food')).queryByText(/count as one episode/)).toBeNull();
  });

  it('coughs and sneezes together have no one screen, so their card opens nothing', async () => {
    for (let i = 0; i < 3; i++) {
      event(`c${i}`, 'cough', back(i), 9);
      event(`s${i}`, 'sneeze', back(i), 10);
    }
    await show('cough_sneeze');
    const card = screen.getByTestId('record-card-time-of-day');
    expect(within(card).getByText(/^6 coughs and sneezes since/)).toBeTruthy();
    expect(within(card).queryByRole('button')).toBeNull();
    expect(card.props.accessibilityRole).toBeUndefined();
    expect(screen.queryByTestId('record-card-time-since-food')).toBeNull();
  });
});

describe('Eating', () => {
  it('counts since the last exam, and never an unmarked meal as finished', async () => {
    run(`INSERT INTO vet_visits (id, pet_id, visited_at, clinic_name, reason, channel) VALUES ('x', 'pet-1', ?, 'Riverside', 'Recheck', 'in_clinic')`, back(5));
    meal('old', back(9), 8, 'refused');
    meal('a', back(4), 8, 'refused');
    meal('b', back(3), 8, 'some');
    meal('c', back(2), 8, null);
    meal('d', back(1), 8, null);
    meal('t', back(1), 9, 'refused', 'f2');
    const data = await show('eating');
    const card = within(screen.getByTestId('record-card-not-finished'));
    const tally = viewTallyOf(data.facts.days, { fromDay: back(5), toDay: TODAY }, viewIn(data, 'eating'));
    expect(card.getByText('Not finished since Jan 15')).toBeTruthy();
    expect(card.getByLabelText(`Refused, ${tally.refused}`)).toBeTruthy();
    expect(card.getByLabelText(`Some left, ${tally.notFinished}`)).toBeTruthy();
    expect(card.getByText('Of 4 meals: 2 not finished, 2 with no mark.')).toBeTruthy();
    expect(card.getByText("A meal with no mark isn't counted as finished.")).toBeTruthy();
    expect(card.getByText('Not in these numbers: 1 treat.')).toBeTruthy();
    expect(card.getByText('1 of these was marked refused, picked at or some left.')).toBeTruthy();
    const foods = within(screen.getByTestId('record-card-foods'));
    expect(foods.getByLabelText('Royal Canin · Rabbit, 4')).toBeTruthy();
    expect(foods.getByLabelText('Tiki · Tuna, treat, 1')).toBeTruthy();
  });

  it('a bowl that is always down is out of the meals and said', async () => {
    run(
      `INSERT INTO feeding_arrangements (id, pet_id, food_item_id, method, active_from, created_at, updated_at) VALUES ('b', 'pet-1', 'f1', 'free_choice', ?, ?, ?)`,
      back(8), at(back(8), 1).toISOString(), at(back(8), 1).toISOString(),
    );
    meal('a', back(4), 8, 'refused');
    await show('eating');
    const card = within(screen.getByTestId('record-card-not-finished'));
    expect(card.queryByLabelText(/^Refused/)).toBeNull();
    expect(card.getByText('Counted apart from meals: 1 from an always available bowl.')).toBeTruthy();
  });

  it('nothing marked as left: no card', async () => {
    meal('a', back(1), 8, null);
    await show('eating');
    expect(screen.getByTestId('record-card-foods')).toBeTruthy();
    expect(screen.queryByTestId('record-card-not-finished')).toBeNull();
  });
});

describe('Medicine', () => {
  it('a line opens the dose it dates', async () => {
    run(`INSERT INTO medication_items_cache (id, generic_name) VALUES ('p', 'Prednisolone')`);
    for (const [id, n, adherence] of [['d1', 3, 'given'], ['d2', 1, null]] as const) {
      event(id, 'medication', back(n), 20);
      run(`INSERT INTO medication_administrations (id, event_id, pet_id, medication_item_id, adherence) VALUES (?, ?, 'pet-1', 'p', ?)`, `a-${id}`, id, adherence);
    }
    await show('medicine');
    const line = screen.getByRole('button', { name: 'Prednisolone, last given Jan 17. 1 dose since not confirmed. Opens the dose' });
    fireEvent.press(line);
    expect(router.push).toHaveBeenCalledWith({ pathname: '/event/[id]', params: { id: 'd1', view: 'medicine' } });
  });
});

describe('the trial', () => {
  const trial = (status: string, ended: string | null) =>
    run(`INSERT INTO diet_trials (id, pet_id, started_at, target_duration_days, status, ended_at, target_protein) VALUES ('t', 'pet-1', ?, 56, ?, ?, 'rabbit')`, back(10), status, ended);

  it('is the shipped card, on All, while one runs', async () => {
    trial('active', null);
    for (let i = 0; i < 8; i++) meal(`m${i}`, back(i), 8, null);
    await show('all');
    fireEvent.press(screen.getByRole('button', { name: /trial so far/i }));
    expect(router.push).toHaveBeenCalledWith('/insights/trial');
  });

  it('is gone the day it ends', async () => {
    trial('completed', back(1));
    meal('m', back(1), 8, null);
    await show('all');
    expect(screen.toJSON()).toBeNull();
  });
});

describe('a read that fails', () => {
  it('says so beside the cards that answered, and asks again', async () => {
    meal('a', back(1), 8, 'refused');
    const data = await readRecordPage('pet-1', TODAY);
    const quiet = jest.spyOn(console, 'error').mockImplementation(() => {});
    mockFail = (sql) => sql.includes('feeding_arrangements');
    render(<ViewCards view={viewIn(data, 'eating')} data={data} />);
    expect(screen.getByTestId('record-cards-waiting', { includeHiddenElements: true })).toBeTruthy();
    await settle();
    expect(screen.getByTestId('record-card-foods')).toBeTruthy();
    expect(screen.queryByTestId('record-card-not-finished')).toBeNull();
    mockFail = null;
    fireEvent.press(within(screen.getByTestId('record-cards-failed')).getByRole('button'));
    await settle();
    expect(screen.getByTestId('record-card-not-finished')).toBeTruthy();
    expect(screen.queryByTestId('record-cards-failed')).toBeNull();
    // A later one that fails keeps what the card said, and still says it failed.
    mockFail = (sql) => sql.includes('feeding_arrangements');
    const again = { ...data };
    screen.rerender(<ViewCards view={viewIn(data, 'eating')} data={again} />);
    await settle();
    expect(screen.getByTestId('record-card-not-finished')).toBeTruthy();
    expect(screen.getByTestId('record-cards-failed')).toBeTruthy();
    quiet.mockRestore();
  });
});

it('at the largest text a medicine\'s date goes under its name, never beside it', async () => {
  mockScale = 2;
  event('d1', 'medication', back(1), 20);
  run(`INSERT INTO medication_administrations (id, event_id, pet_id, adherence) VALUES ('a', 'd1', 'pet-1', 'missed')`);
  await show('medicine');
  expect(screen.getByTestId(/^record-last-given-date-/).props.children).toBe('None marked given');
  expect(screen.getAllByText('None marked given')).toHaveLength(1);
});

it('at the largest text the cards stack, across the page', async () => {
  mockScale = 2;
  meal('a', back(1), 8, 'refused');
  await show('eating');
  expect(screen.getByTestId('record-card-not-finished')).toBeTruthy();
  expect(screen.UNSAFE_queryByProps({ horizontal: true })).toBeNull();
});
