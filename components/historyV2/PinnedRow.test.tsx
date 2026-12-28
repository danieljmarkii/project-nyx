// The pinned row, rendered over the REAL scope store and the REAL pet store (HV-9 /
// CUL-1166; spec §7 AC 6, 7, 13, 30 and CUL-488). The record is the one thing stood in
// for: since CUL-1228 the row draws the record the list's load published
// (`useHistoryRecordFacts`, proven in its own suite and the list's), and here a small hook
// reads it for the pet on screen through `mockRead`. What it answers is built by HV-4's
// and HV-3's real builders from population rows, the shape production hands over (C-35). Every rule
// the row draws is `lib/historyControls.ts`'s and is table-tested there; this file proves
// the wiring: that the pills and the sheets show those rules' answers, that a tap writes
// the store, and that a pet switch closes everything and names the new pet.

// The text size the row lays out for (CUL-2264): standard unless a test says otherwise.
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: jest.fn(() => ({ width: 390, height: 844, scale: 3, fontScale: 1 })),
}));
const mockedUseWindowDimensions =
  require('react-native/Libraries/Utilities/useWindowDimensions').default as jest.Mock;
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
jest.mock('expo-router', () => {
  const React = require('react');
  return {
    useFocusEffect: (cb: () => void | (() => void)) => {
      React.useEffect(() => cb(), [cb]);
    },
  };
});
// lib/analytics reaches lib/supabase (an import-time env guard) through
// feedingArrangements and sync; nothing here reads a table.
jest.mock('../../lib/supabase', () => ({ supabase: {} }));
jest.mock('../../lib/sync', () => ({
  syncPendingFeedingArrangements: jest.fn(),
  syncPendingEvents: jest.fn(),
  ensureEventAttachmentsSynced: jest.fn(),
}));
// The list's load, stood in: one read of the record for the pet on screen, drawn only for
// that pet (`useHistoryRecordFacts`' contract), loading until it lands, an error if it fails.
jest.mock('../../hooks/useHistoryRecordFacts', () => {
  const React = require('react');
  const { create } = require('zustand');
  mockLoadTick = create(() => ({ n: 0 }));
  const { usePetStore: petStore } = require('../../store/petStore');
  return {
    useHistoryRecordFacts: () => {
      const activePet = petStore((st: { activePet: Pet | null }) => st.activePet);
      const petId = activePet?.id ?? null;
      const [answer, setAnswer] = React.useState(null as { petId: string; state: unknown } | null);
      // A load of the shared read (the sheets' retry, CUL-1238) reads the record again.
      const reads = mockLoadTick((st: { n: number }) => st.n);
      React.useEffect(() => {
        if (!activePet) return undefined;
        let cancelled = false;
        const { id, name, species, sex } = activePet;
        mockRead({ id, name, species, sex }, false, Date.now()).then(
          (data: PinnedRecordData) => !cancelled && setAnswer({ petId: id, state: { status: 'ready', data } }),
          () => !cancelled && setAnswer({ petId: id, state: { status: 'error' } }),
        );
        return () => {
          cancelled = true;
        };
      }, [petId, reads]);
      return answer !== null && answer.petId === petId ? answer.state : { status: 'loading' };
    },
  };
});

import { Keyboard, StyleSheet } from 'react-native';
import { act, fireEvent, render, within } from '@testing-library/react-native';
import { ChevronDown } from 'lucide-react-native';
import { PinnedRow } from './PinnedRow';
import { SEARCH_WRITE_DELAY_MS } from './SearchField';
import { STACK_FONT_SCALE } from '../ui/IdentityRow';
import { RECORD_RETRY, typeSheetFailedOf, windowSheetFailedOf } from '../../lib/historyControls';
import { SEARCH_COUNTS_NOTHING, buildDayFacts, historyCourseOf, type PopulationRow } from '../../lib/historyDays';
import { windowTrialOf, type WindowFacts } from '../../lib/historyWindows';
import type { PinnedRecordData } from '../../lib/historyWindowFacts';
import type { DietTrialFactsPet } from '../../lib/dietTrialFacts';
import { deriveMedicationCourses, type MedicationHistoryRegimen } from '../../lib/medicationHistory';
import { localDayIndexOf } from '../../lib/utils';
import { latestVisitBefore } from '../../lib/visitWindow';
import type { StoreApi, UseBoundStore } from 'zustand';
import { useAiConsentStore } from '../../store/aiConsentState';
import { useAuthStore } from '../../store/authStore';
import { useHistoryListStore } from '../../store/historyListStore';
import { useHistoryScopeStore } from '../../store/historyScopeStore';
import { usePetStore, type Pet } from '../../store/petStore';

// Bumped by the stood-in shared load; read by the stood-in hook above (hoisted, so `var`).
// eslint-disable-next-line no-var
var mockLoadTick: UseBoundStore<StoreApi<{ n: number }>>;

const mockRead: jest.Mock<Promise<PinnedRecordData>, [DietTrialFactsPet, boolean, number]> = jest.fn();

// ── The record ───────────────────────────────────────────────────────────────────

const TODAY = '2026-09-25';

function pet(id: string, name: string): Pet {
  return {
    id,
    name,
    species: 'dog',
    breed: null,
    date_of_birth: null,
    date_of_birth_precision: 'exact',
    sex: 'female',
    weight_kg: null,
    photo_path: null,
  };
}
const NYX = pet('p1', 'Nyx');
const REX = pet('p2', 'Rex');

function localIso(day: string, hour: number): string {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y, m - 1, d, hour, 0, 0).toISOString();
}

function row(id: string, day: string, eventType: string, extra: Partial<PopulationRow> = {}): PopulationRow {
  return {
    id,
    eventType,
    occurredAt: localIso(day, 9),
    foodItemId: null,
    foodType: null,
    intakeRating: null,
    isDose: false,
    medicationId: null,
    medicationItemId: null,
    adherence: null,
    hasPhoto: false,
    hasNote: false,
    ...extra,
  };
}

const REGIMENS: MedicationHistoryRegimen[] = [
  {
    id: 'reg-cet',
    medication_item_id: 'item-cet',
    drug_name: 'Cetirizine HCl',
    dose_amount: null,
    route: null,
    doses_per_day: 1,
    schedule_notes: null,
    started_at: '2026-07-01',
    target_duration_days: null,
    target_duration_doses: null,
    status: 'completed',
    ended_at: '2026-09-05',
  },
];

const cet = (id: string, day: string, adherence: string) =>
  row(id, day, 'medication', { isDose: true, medicationId: 'reg-cet', medicationItemId: 'item-cet', adherence });

const ROWS: PopulationRow[] = [
  row('m-0514', '2026-05-14', 'meal', { foodType: 'meal', intakeRating: 'all' }),
  row('v-0601', '2026-06-01', 'vomit', { hasPhoto: true }),
  cet('c-0701', '2026-07-01', 'given'),
  cet('c-0801', '2026-08-01', 'missed'),
  cet('c-0905', '2026-09-05', 'partial'),
  row('v-0918', '2026-09-18', 'vomit', { hasPhoto: true }),
  row('v-0923', '2026-09-23', 'vomit'),
  row('o-0924', '2026-09-24', 'other', { hasNote: true }),
];

function recordFor(forPet: Pet): PinnedRecordData {
  const facts: WindowFacts = {
    petId: forPet.id,
    today: TODAY,
    firstRecordDay: '2026-05-14',
    trial: windowTrialOf(
      { startedAt: '2026-07-26', targetDurationDays: 90, status: 'active', endedAt: null },
      {
        exposureRange: {
          startDayIndex: localDayIndexOf('2026-07-26') as number,
          endDayIndex: localDayIndexOf(TODAY) as number,
        },
      },
      TODAY,
    ),
    sinceVisit: latestVisitBefore(['2026-09-16'], TODAY),
  };
  const range = { fromDay: '2026-05-14', toDay: TODAY };
  const courses = deriveMedicationCourses({
    regimens: REGIMENS,
    doses: ROWS.filter((r) => r.isDose).map((r) => ({
      medication_id: r.medicationId,
      medication_item_id: r.medicationItemId,
      adherence: r.adherence,
      deleted_at: null,
      occurred_at: r.occurredAt,
    })),
  }).map((c) => historyCourseOf(c, c.drugName ?? 'Medication'));
  return {
    petId: forPet.id,
    windowFacts: facts,
    range,
    recordDays: buildDayFacts({ rows: ROWS, lookDays: [], range, freeFedSpans: [], regimens: REGIMENS }),
    courses,
    notReadDays: new Map([['2026-09-18', 1]]),
  };
}

// ── Harness ──────────────────────────────────────────────────────────────────────

async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

/** Render the row over an answered record for Nyx. */
async function renderAnswered() {
  const view = render(<PinnedRow />);
  await settle();
  return view;
}

const store = () => useHistoryScopeStore.getState();

beforeEach(() => {
  jest.clearAllMocks();
  mockedUseWindowDimensions.mockReturnValue({ width: 390, height: 844, scale: 3, fontScale: 1 });
  useAuthStore.setState({ user: { id: 'u1' } } as never);
  useAiConsentStore.getState().reset();
  // Through no pet and back, so the scope store's own subscription starts every test
  // from Nyx's defaults (the store is module state and outlives a render).
  act(() => usePetStore.setState({ activePet: null, pets: [] }));
  act(() => usePetStore.setState({ activePet: NYX, pets: [NYX, REX] }));
  mockRead.mockImplementation(async (p) => recordFor(p.id === NYX.id ? NYX : REX));
});

// ── The row ──────────────────────────────────────────────────────────────────────

describe('the pinned row (§3.1)', () => {
  it('names whose record it is, and the default scope: All types, All time, no count', async () => {
    const view = await renderAnswered();
    expect(view.getByLabelText('Switch pet — Nyx active')).toBeTruthy();
    expect(view.getByText('Nyx')).toBeTruthy();
    expect(view.getByLabelText('Filter: All types')).toBeTruthy();
    expect(view.getByLabelText('Date range: All time')).toBeTruthy();
    expect(view.getByLabelText('Search Nyx\'s record').props.accessibilityState).toMatchObject({ expanded: false });
  });

  it('the type pill carries the count line’s number for its filter, once the record has answered', async () => {
    let answer!: (d: PinnedRecordData) => void;
    mockRead.mockImplementationOnce(() => new Promise((r) => (answer = r)));
    act(() => {
      store().setFilter('p1', { kind: 'type', type: 'vomit' });
    });
    const view = render(<PinnedRow />);
    // Not answered: the pill names the filter and claims no number (C-12).
    expect(view.getByLabelText('Filter: Vomit')).toBeTruthy();
    expect(view.queryByText('· 3')).toBeNull();
    await act(async () => answer(recordFor(NYX)));
    expect(view.getByLabelText('Filter: Vomit, 3 logged')).toBeTruthy();
    expect(view.getByText('· 3')).toBeTruthy();
  });

  it('Noticed shows no count on the pill (H-9, AC 6)', async () => {
    act(() => {
      store().setFilter('p1', { kind: 'noticed' });
    });
    const view = await renderAnswered();
    expect(view.getByLabelText('Filter: Noticed')).toBeTruthy();
    expect(view.queryByText(/^· /)).toBeNull();
  });
});

/** The chevrons drawn inside a host node (lucide's icon drops a testID on the way down). */
function chevronsIn(node: ReturnType<ReturnType<typeof render>['getByTestId']>): number {
  return node.findAllByType(ChevronDown).length;
}

describe('the pet name opens "Your pets" (CUL-1532, call 2a)', () => {
  it('opens the shipped switcher, as Home’s name does, with a chevron for a second pet', async () => {
    const view = await renderAnswered();
    expect(chevronsIn(view.getByTestId('history-v2-pet-door'))).toBe(1);
    expect(view.queryByText('Your pets')).toBeNull();
    fireEvent.press(view.getByLabelText('Switch pet — Nyx active'));
    expect(view.getByText('Your pets')).toBeTruthy();
    expect(view.getByText('Rex')).toBeTruthy();
  });

  it('a one-pet household sees no chevron, and the name still opens the sheet (its Add a pet door)', async () => {
    act(() => usePetStore.setState({ pets: [NYX] }));
    const view = await renderAnswered();
    expect(chevronsIn(view.getByTestId('history-v2-pet-door'))).toBe(0);
    fireEvent.press(view.getByLabelText('Nyx — your pets'));
    expect(view.getByText('Your pets')).toBeTruthy();
  });

  it('reaches the 44pt floor by its box, with no slop to reach the type pill (C-5)', async () => {
    const view = await renderAnswered();
    const door = view.getByTestId('history-v2-pet-door');
    expect(StyleSheet.flatten(door.props.style).minHeight).toBeGreaterThanOrEqual(44);
    expect(door.props.hitSlop).toBeUndefined();
  });
});

describe('the sheets say what their numbers count (CUL-1532, call 1a)', () => {
  it('the type sheet names the window; the window sheet names the filter', async () => {
    act(() => {
      store().setFilter('p1', { kind: 'type', type: 'vomit' });
    });
    const view = await renderAnswered();
    fireEvent.press(view.getByLabelText('Filter: Vomit, 3 logged'));
    expect(view.getByText('Logged since May 14')).toBeTruthy();
    fireEvent.press(view.getByLabelText('Close'));
    fireEvent.press(view.getByLabelText('Date range: All time'));
    expect(view.getByText('Vomits logged in each window')).toBeTruthy();
    fireEvent.press(view.getByLabelText(/^Since the trial started, Jul 26/));
    fireEvent.press(view.getByLabelText(/^Filter: Vomit/));
    expect(view.getByText('Logged since the trial started, Jul 26')).toBeTruthy();
  });
});

describe('the type sheet (§3.8)', () => {
  it('lists every option with its count, the courses under Medication, and Noticed without one', async () => {
    const view = await renderAnswered();
    fireEvent.press(view.getByLabelText('Filter: All types'));
    expect(view.getByLabelText('All types, 8 logged')).toBeTruthy();
    expect(view.getByLabelText('Loose stool, 0 logged')).toBeTruthy();
    expect(view.getByLabelText('Cetirizine HCl, Jul 1 – Sep 5, 2 not given in full, 3 logged')).toBeTruthy();
    expect(view.getByLabelText('Photographed, 1 not read, 2 logged')).toBeTruthy();
    expect(view.getByLabelText('Noticed').props.accessibilityState).toMatchObject({ selected: false });
    expect(view.getByText('Photos, notes and links')).toBeTruthy();
    expect(view.getByText('The daily look')).toBeTruthy();
  });

  it('with photo reading off (a recorded no), Photographed says so once, in place of the count (AC 23, CUL-1174)', async () => {
    // The real consent store, as the owner's Don't allow leaves it.
    act(() =>
      useAiConsentStore
        .getState()
        .setRow('u1', { granted: false, copyVersion: 'v', source: 'settings', decidedAt: '2026-10-12T00:00:00Z' }),
    );
    const view = await renderAnswered();
    fireEvent.press(view.getByLabelText('Filter: All types'));
    expect(view.getByLabelText('Photographed, photo reading is off, 2 logged')).toBeTruthy();
    expect(view.queryByText('1 not read')).toBeNull();
    // A yes puts the count back: the store kept the true count under the no.
    act(() =>
      useAiConsentStore
        .getState()
        .setRow('u1', { granted: true, copyVersion: 'v', source: 'settings', decidedAt: '2026-10-12T00:00:00Z' }),
    );
    expect(view.getByLabelText('Photographed, 1 not read, 2 logged')).toBeTruthy();
  });

  it('Noticed is not offered for a pet the look has no words for (CUL-864)', async () => {
    const other: Pet = { ...NYX, species: 'other' };
    act(() => usePetStore.setState({ activePet: other, pets: [other, REX] }));
    const view = await renderAnswered();
    fireEvent.press(view.getByLabelText('Filter: All types'));
    expect(view.queryByLabelText('Noticed')).toBeNull();
    expect(view.queryByText('The daily look')).toBeNull();
  });

  it('picking a course filters to that course’s doses (CUL-488): the store holds its key, the pill names it', async () => {
    const view = await renderAnswered();
    fireEvent.press(view.getByLabelText('Filter: All types'));
    fireEvent.press(view.getByLabelText('Cetirizine HCl, Jul 1 – Sep 5, 2 not given in full, 3 logged'));
    expect(store().filter).toEqual({ kind: 'course', courseKey: 'reg-cet' });
    expect(view.getByLabelText('Filter: Cetirizine HCl, 3 logged')).toBeTruthy();
    // Reopened, the course's row is the selected one.
    fireEvent.press(view.getByLabelText('Filter: Cetirizine HCl, 3 logged'));
    expect(view.getByLabelText('Cetirizine HCl, Jul 1 – Sep 5, 2 not given in full, 3 logged').props.accessibilityState).toMatchObject({
      selected: true,
    });
  });
});

describe('the window sheet (§3.9)', () => {
  it('Jordan reaches Since the trial started in two taps, and the pill keeps its date', async () => {
    const view = await renderAnswered();
    fireEvent.press(view.getByLabelText('Date range: All time')); // tap 1
    fireEvent.press(view.getByLabelText('Since the trial started, Jul 26, 5 logged')); // tap 2
    expect(store().window).toEqual({ kind: 'trial' });
    // The pill shows the short name; VoiceOver reads the long one and its date (C-8).
    expect(view.getByText('Since Jul 26')).toBeTruthy();
    expect(view.getByLabelText('Date range: Since the trial started, Jul 26')).toBeTruthy();
  });

  it('counts the filter on screen in each window, and lists the months under their year', async () => {
    act(() => {
      store().setFilter('p1', { kind: 'type', type: 'vomit' });
    });
    const view = await renderAnswered();
    fireEvent.press(view.getByLabelText('Date range: All time'));
    // A window's row names the window, so VoiceOver says what its number counts.
    expect(view.getByLabelText('All time, since May 14, 3 vomits')).toBeTruthy();
    expect(view.getByLabelText('Last 7 days, 1 vomit')).toBeTruthy();
    expect(view.getByLabelText('Since the last vet visit, Sep 16, 2 vomits')).toBeTruthy();
    expect(view.getByText('2026')).toBeTruthy();
    expect(view.getByLabelText('May, from May 14, 0 vomits')).toBeTruthy();
  });

  it('under Noticed no window carries a count (H-9)', async () => {
    act(() => {
      store().setFilter('p1', { kind: 'noticed' });
    });
    const view = await renderAnswered();
    fireEvent.press(view.getByLabelText('Date range: All time'));
    expect(view.getByLabelText('All time, since May 14')).toBeTruthy();
    expect(view.queryByText('8')).toBeNull();
  });
});

describe('search (§3.7, AC 7)', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('opens a field under the row that hands its words to the store, and every count goes quiet', async () => {
    act(() => {
      store().setFilter('p1', { kind: 'type', type: 'vomit' });
    });
    const view = render(<PinnedRow />);
    await act(async () => {});
    expect(view.getByText('· 3')).toBeTruthy();

    fireEvent.press(view.getByLabelText('Search Nyx\'s record'));
    expect(store().searchOpen).toBe(true);
    const field = view.getByPlaceholderText('Foods, medicines, your notes');
    fireEvent.changeText(field, 'rabbit');
    // Typing rests before the store hears it.
    expect(store().searchText).toBe('');
    act(() => {
      jest.advanceTimersByTime(SEARCH_WRITE_DELAY_MS);
    });
    expect(store().searchText).toBe('rabbit');
    // Search finds; it never counts (C-3): the pill drops its number.
    expect(view.queryByText('· 3')).toBeNull();
    expect(view.getByLabelText('Filter: Vomit')).toBeTruthy();
    // Both sheets say why there is no number, in the count line's own words (CUL-1532).
    fireEvent.press(view.getByLabelText('Filter: Vomit'));
    expect(view.getByText(SEARCH_COUNTS_NOTHING)).toBeTruthy();
    fireEvent.press(view.getByLabelText('Close'));
    fireEvent.press(view.getByLabelText('Date range: All time'));
    expect(view.getByText(SEARCH_COUNTS_NOTHING)).toBeTruthy();
    fireEvent.press(view.getByLabelText('Close'));

    fireEvent.press(view.getByText('Cancel'));
    expect(store()).toMatchObject({ searchOpen: false, searchText: '' });
    expect(view.queryByPlaceholderText('Foods, medicines, your notes')).toBeNull();
  });

  it('the search key hands the words over at once', async () => {
    const view = render(<PinnedRow />);
    await act(async () => {});
    fireEvent.press(view.getByLabelText('Search Nyx\'s record'));
    const field = view.getByPlaceholderText('Foods, medicines, your notes');
    fireEvent.changeText(field, 'motozol');
    fireEvent(field, 'submitEditing');
    expect(store().searchText).toBe('motozol');
  });

  it('words typed for one pet never reach the next: a pause that outlives a switch is refused', async () => {
    const view = render(<PinnedRow />);
    await act(async () => {});
    fireEvent.press(view.getByLabelText('Search Nyx\'s record'));
    fireEvent.changeText(view.getByPlaceholderText('Foods, medicines, your notes'), 'rabbit');
    act(() => usePetStore.setState({ activePet: REX }));
    await act(async () => {
      jest.advanceTimersByTime(SEARCH_WRITE_DELAY_MS * 2);
    });
    expect(store()).toMatchObject({ petId: 'p2', searchOpen: false, searchText: '' });
    expect(view.queryByPlaceholderText('Foods, medicines, your notes')).toBeNull();
  });
});

describe('a pet switch (AC 13)', () => {
  it('closes an open type sheet and names the new pet over the default scope', async () => {
    act(() => {
      store().setFilter('p1', { kind: 'type', type: 'vomit' });
    });
    const view = await renderAnswered();
    fireEvent.press(view.getByLabelText('Filter: Vomit, 3 logged'));
    expect(view.getByText('Show only')).toBeTruthy();

    act(() => usePetStore.setState({ activePet: REX }));
    expect(view.queryByText('Show only')).toBeNull();
    expect(view.getByLabelText('Switch pet — Rex active')).toBeTruthy();
    expect(view.getByLabelText('Filter: All types')).toBeTruthy();
    await settle();
    expect(mockRead).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'p2' }), false, expect.any(Number));
  });

  it('closes an open window sheet, and no trial date carries to the new pet', async () => {
    const view = await renderAnswered();
    fireEvent.press(view.getByLabelText('Date range: All time'));
    fireEvent.press(view.getByLabelText('Since the trial started, Jul 26, 5 logged'));
    fireEvent.press(view.getByLabelText('Date range: Since the trial started, Jul 26'));
    expect(view.getByText('Date range')).toBeTruthy();

    act(() => usePetStore.setState({ activePet: REX }));
    expect(view.queryByText('Date range')).toBeNull();
    expect(store().window).toEqual({ kind: 'all' });
    expect(view.getByLabelText('Date range: All time')).toBeTruthy();
    // Rex's own record answers, and his pill still reads All time: nothing carried over.
    await settle();
    expect(view.getByLabelText('Date range: All time')).toBeTruthy();
  });

  it('never draws the last pet’s count under the new pet’s name', async () => {
    act(() => {
      store().setFilter('p1', { kind: 'type', type: 'vomit' });
    });
    const view = await renderAnswered();
    expect(view.getByText('· 3')).toBeTruthy();
    // Rex's read never answers; his filter is reset and nothing of Nyx's is on screen.
    mockRead.mockImplementation(() => new Promise(() => {}));
    act(() => usePetStore.setState({ activePet: REX }));
    act(() => {
      store().setFilter('p2', { kind: 'type', type: 'vomit' });
    });
    expect(view.getByLabelText('Filter: Vomit')).toBeTruthy();
    expect(view.queryByText('· 3')).toBeNull();
  });
});

describe('no number it cannot stand behind (C-12)', () => {
  it('a failed read draws no number on the pill or in either sheet, and never a zero', async () => {
    const errors = jest.spyOn(console, 'error').mockImplementation(() => {});
    mockRead.mockRejectedValue(new Error('database is locked'));
    act(() => {
      store().setFilter('p1', { kind: 'type', type: 'vomit' });
    });
    const view = await renderAnswered();
    expect(view.getByLabelText('Filter: Vomit')).toBeTruthy();
    expect(view.queryByText(/^· /)).toBeNull();
    fireEvent.press(view.getByLabelText('Filter: Vomit'));
    // Every row speaks its name alone: no count, and no *N not read*.
    expect(view.getByLabelText('All types')).toBeTruthy();
    expect(view.getByLabelText('Photographed')).toBeTruthy();
    expect(view.queryByText(/^\d/)).toBeNull();
    // No numbers, so no caption scoping them (CUL-1532).
    expect(view.queryByText(/^Logged /)).toBeNull();
    fireEvent.press(view.getByLabelText('Close'));
    fireEvent.press(view.getByLabelText('Date range: All time'));
    expect(view.getByLabelText('Last 7 days')).toBeTruthy();
    expect(view.queryByText(/^\d/)).toBeNull();
    // The trial and visit rows need the record, so they are off, and the sheet says why
    // rather than shrinking in silence (CUL-1238, the next block).
    expect(view.queryByLabelText(/^Since the trial started/)).toBeNull();
    errors.mockRestore();
  });

  it('a record with nothing in it yet shows no count anywhere: a column of zeros is not an empty state', async () => {
    mockRead.mockImplementation(async (p) => ({
      petId: p.id,
      windowFacts: { petId: p.id, today: TODAY, firstRecordDay: null, trial: null, sinceVisit: null },
      range: { fromDay: TODAY, toDay: TODAY },
      recordDays: new Map(),
      courses: [],
      notReadDays: new Map(),
    }));
    act(() => {
      store().setFilter('p1', { kind: 'type', type: 'vomit' });
    });
    const view = await renderAnswered();
    expect(view.getByLabelText('Filter: Vomit')).toBeTruthy();
    expect(view.queryByText('· 0')).toBeNull();
    fireEvent.press(view.getByLabelText('Filter: Vomit'));
    expect(view.getByLabelText('Loose stool')).toBeTruthy();
    expect(view.queryByText('0')).toBeNull();
  });
});

describe('a failed read is said on the sheets (CUL-1238)', () => {
  const realLoad = useHistoryListStore.getState().load;
  const load = jest.fn(async () => {
    mockLoadTick.setState((st) => ({ n: st.n + 1 }));
    return 'drawn' as const;
  });
  beforeEach(() => useHistoryListStore.setState({ load }));
  afterAll(() => useHistoryListStore.setState({ load: realLoad }));

  it('each sheet says the record could not be loaded and offers Try again; never a claim that a trial exists', async () => {
    const errors = jest.spyOn(console, 'error').mockImplementation(() => {});
    mockRead.mockRejectedValue(new Error('database is locked'));
    const view = await renderAnswered();
    fireEvent.press(view.getByLabelText('Date range: All time'));
    expect(view.getByText(windowSheetFailedOf('Nyx'))).toBeTruthy();
    expect(view.getByText(RECORD_RETRY)).toBeTruthy();
    expect(view.queryByLabelText(/^Since the trial started/)).toBeNull();
    fireEvent.press(view.getByLabelText('Close'));
    fireEvent.press(view.getByLabelText('Filter: All types'));
    expect(view.getByText(typeSheetFailedOf('Nyx'))).toBeTruthy();
    expect(view.getByText(RECORD_RETRY)).toBeTruthy();
    errors.mockRestore();
  });

  it('a read in flight says nothing: a wait is not a failure', async () => {
    mockRead.mockImplementation(() => new Promise<PinnedRecordData>(() => {}));
    const view = await renderAnswered();
    fireEvent.press(view.getByLabelText('Date range: All time'));
    expect(view.queryByText(windowSheetFailedOf('Nyx'))).toBeNull();
    expect(view.queryByText(RECORD_RETRY)).toBeNull();
  });

  it('Try again re-reads the one shared read for the pet, scope and day on screen; the sheet stays open and fills in', async () => {
    const errors = jest.spyOn(console, 'error').mockImplementation(() => {});
    mockRead.mockRejectedValueOnce(new Error('database is locked'));
    act(() => {
      store().setFilter('p1', { kind: 'type', type: 'vomit' });
    });
    const view = await renderAnswered();
    fireEvent.press(view.getByLabelText('Date range: All time'));
    await act(async () => {
      fireEvent.press(view.getByText(RECORD_RETRY));
    });
    await settle();
    expect(load).toHaveBeenCalledTimes(1);
    const [request] = load.mock.calls[0] as unknown as [{ pet: Pet; scope: { petId: string; filter: unknown }; today: string; reuseRecord?: boolean }];
    expect(request.pet.id).toBe('p1');
    expect(request.scope.petId).toBe('p1');
    expect(request.scope.filter).toEqual({ kind: 'type', type: 'vomit' });
    expect(typeof request.today).toBe('string');
    // A fresh read of the record, never the failed one reused.
    expect(request.reuseRecord).toBeUndefined();
    // Still open, the notice gone, and the trial window back with its count.
    expect(view.getByText('Date range')).toBeTruthy();
    expect(view.queryByText(windowSheetFailedOf('Nyx'))).toBeNull();
    expect(view.getByLabelText(/^Since the trial started/)).toBeTruthy();
    errors.mockRestore();
  });
});

describe('a narrow phone and the keyboard', () => {
  it('the window pill never shrinks, so its date is never cut; the type pill gives way', async () => {
    const view = await renderAnswered();
    const flex = (id: string) => StyleSheet.flatten(view.getByTestId(id).props.style) as { flexShrink?: number; minWidth?: number };
    expect(flex('history-v2-window-pill').flexShrink).toBe(0);
    expect(flex('history-v2-type-pill')).toMatchObject({ flexShrink: 1, minWidth: 0 });
  });

  it('a touch on either pill puts the keyboard away, so its sheet never opens under it', async () => {
    const dismiss = jest.spyOn(Keyboard, 'dismiss').mockImplementation(() => {});
    const view = await renderAnswered();
    fireEvent.press(view.getByLabelText('Search Nyx\'s record'));
    fireEvent(view.getByTestId('history-v2-type-pill'), 'touchStart');
    expect(dismiss).toHaveBeenCalledTimes(1);
    fireEvent(view.getByTestId('history-v2-window-pill'), 'touchStart');
    expect(dismiss).toHaveBeenCalledTimes(2);
    dismiss.mockRestore();
  });
});

describe('geometry: no two controls share hit area (C-5)', () => {
  it('the search button reaches the 44pt floor by its box, with no slop to reach a pill', async () => {
    const view = await renderAnswered();
    const button = view.getByTestId('history-v2-search-button');
    const style = StyleSheet.flatten(button.props.style);
    expect(style.width).toBeGreaterThanOrEqual(44);
    expect(style.height).toBeGreaterThanOrEqual(44);
    expect(button.props.hitSlop).toBeUndefined();
  });

  it('the search field starts below the furthest a pill’s slop can reach past the row', async () => {
    const view = await renderAnswered();
    fireEvent.press(view.getByLabelText('Search Nyx\'s record'));
    const pill = view.getByLabelText('Filter: All types');
    const slop = (pill.props.hitSlop as { bottom?: number } | undefined)?.bottom ?? 0;
    expect(slop).toBeGreaterThan(0);
    const field = view.getByTestId('history-v2-search-field');
    expect(StyleSheet.flatten(field.props.style).marginTop).toBeGreaterThanOrEqual(slop);
  });
});

describe('the largest text sizes (CUL-2264)', () => {
  type Flex = { flexDirection?: string; flexWrap?: string; marginLeft?: unknown; rowGap?: number; maxWidth?: unknown; flexShrink?: number };
  const flat = (view: Awaited<ReturnType<typeof renderAnswered>>, id: string) =>
    StyleSheet.flatten(view.getByTestId(id).props.style) as Flex;
  const rowOf = (view: Awaited<ReturnType<typeof renderAnswered>>) =>
    flat(view, 'history-v2-pinned-line');
  const controlsOf = (view: Awaited<ReturnType<typeof renderAnswered>>) =>
    flat(view, 'history-v2-controls');
  const atScale = (fontScale: number) =>
    mockedUseWindowDimensions.mockReturnValue({ width: 390, height: 844, scale: 3, fontScale });

  it('below the accessibility sizes the row is the one line it always was', async () => {
    atScale(1.353);
    const view = await renderAnswered();
    expect(rowOf(view).flexDirection).toBe('row');
    expect(controlsOf(view).flexWrap).toBeUndefined();
    expect(controlsOf(view).marginLeft).toBe('auto');
    expect(flat(view, 'history-v2-window-pill').maxWidth).toBeUndefined();
  });

  it('at AX5 the name takes its own line and the pills wrap beneath it, so the type pill is never under the window pill', async () => {
    atScale(3.571);
    const view = await renderAnswered();
    expect(rowOf(view).flexDirection).toBe('column');
    expect(controlsOf(view)).toMatchObject({ flexWrap: 'wrap', marginLeft: 0 });
    // A pill wider than its line cuts rather than running off the phone.
    expect(flat(view, 'history-v2-window-pill').maxWidth).toBe('100%');
  });

  it('a pill wider than its line wraps its words at AX5, so a window’s date is never cut; one line below it', async () => {
    const lines = (view: Awaited<ReturnType<typeof renderAnswered>>) => [
      within(view.getByTestId('history-v2-type-pill')).getByText('All types').props.numberOfLines,
      within(view.getByTestId('history-v2-window-pill')).getByText('All time').props.numberOfLines,
    ];
    atScale(1.353);
    expect(lines(await renderAnswered())).toEqual([1, 1]);
    atScale(3.571);
    expect(lines(await renderAnswered())).toEqual([undefined, undefined]);
  });

  it('stacks from the threshold the other headers stack at', async () => {
    atScale(STACK_FONT_SCALE);
    const view = await renderAnswered();
    expect(rowOf(view).flexDirection).toBe('column');
  });

  it('no two stacked controls share hit area: the gaps are derived from the pill’s rendered slop (C-5)', async () => {
    atScale(3.571);
    const view = await renderAnswered();
    const slop = view.getByLabelText('Filter: All types').props.hitSlop as { top: number; bottom: number };
    expect(slop.top).toBeGreaterThan(0);
    // The name carries no slop, so a pill under it owes the gap its own reach up.
    expect(view.getByTestId('history-v2-pet-door').props.hitSlop).toBeUndefined();
    expect(rowOf(view).rowGap).toBeGreaterThanOrEqual(slop.top);
    // Two lines of pills face each other with both reaches.
    expect(controlsOf(view).rowGap).toBeGreaterThanOrEqual(slop.top + slop.bottom);
  });
});
