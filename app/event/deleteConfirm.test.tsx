// CUL-825 — the record screen's Remove confirm, and whether it names the photo.
//
// Same harness shape as `incidentScreen.test.tsx` / `weightSection.test.tsx`: the screen
// is a 1100-line surface over the picker, the filesystem, storage, sync and two analysis
// pipelines, so the module graph is mocked whole and the test is about one dialog.
//
// What this suite owns is a COMPREHENSION contract, not a mechanical one. CUL-645's rule
// is that a destructive action carries exactly one safety net, and for a photo-bearing
// record the net is the confirm SAYING the photo goes too — a fact the owner has no other
// way to know, since the photo is of the thing itself and cannot be retaken. So the
// assertions read the dialog's BODY text, which is the entire deliverable; asserting only
// that a dialog appeared would pass over the defect unchanged.

jest.mock('expo-image-picker', () => ({ launchCameraAsync: jest.fn(), launchImageLibraryAsync: jest.fn(), requestCameraPermissionsAsync: jest.fn() }));
jest.mock('expo-file-system', () => ({ File: class { exists = true; constructor(_u: string) {} } }));
jest.mock('../../lib/supabase', () => ({ supabase: {} }));
jest.mock('../../lib/storage', () => ({
  uploadPhoto: jest.fn(), getSignedUrl: jest.fn().mockResolvedValue(null), compressForUpload: jest.fn(),
  persistCapture: jest.fn(), MAX_EDGE_PX: 1600,
}));
jest.mock('../../lib/attachments', () => ({ detachEventAttachment: jest.fn(), detachOtherEventAttachments: jest.fn() }));
jest.mock('../../lib/sync', () => ({ syncPendingMeals: jest.fn(), syncPendingMedicationAdministrations: jest.fn() }));
jest.mock('../../lib/undoLog', () => ({ reverseLoggedEvent: jest.fn() }));
jest.mock('../../lib/analysis', () => ({
  triggerVomitAnalysis: jest.fn(), triggerStoolAnalysis: jest.fn(),
  claimAnalysisChain: jest.fn(() => ({ settle: jest.fn() })),
  awaitAnalysisChain: jest.fn(() => Promise.resolve(false)),
}));
jest.mock('../../lib/haptics', () => ({ destructiveConfirm: jest.fn() }));
jest.mock('../../components/event/VomitAnalysisSection', () => ({ VomitAnalysisSection: () => null }));
jest.mock('../../components/event/StoolAnalysisSection', () => ({ StoolAnalysisSection: () => null }));
jest.mock('react-native-safe-area-context', () => {
  const { View } = require('react-native');
  return { SafeAreaView: View, useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) };
});
jest.mock('expo-router', () => {
  const react = require('react');
  return {
    router: { push: jest.fn(), back: jest.fn(), canGoBack: () => true },
    useLocalSearchParams: () => ({ id: 'evt-1' }),
    useFocusEffect: (cb: () => void | (() => void)) => react.useEffect(() => { cb(); }, [cb]),
  };
});

const mockGetEventById = jest.fn();
const mockReadRemovableLinkCounts = jest.fn();
jest.mock('../../lib/removeLinkCounts', () => ({
  readRemovableLinkCounts: (...a: unknown[]) => mockReadRemovableLinkCounts(...a),
}));
const mockGetEventAttachment = jest.fn();
jest.mock('../../lib/db', () => ({
  getDb: () => ({ getAllAsync: jest.fn().mockResolvedValue([]), getFirstAsync: jest.fn().mockResolvedValue(null), runAsync: jest.fn() }),
  getEventById: (...a: unknown[]) => mockGetEventById(...a),
  getEventAttachment: (...a: unknown[]) => mockGetEventAttachment(...a),
  getEventAttachments: jest.fn().mockResolvedValue([]),
  getEventSource: jest.fn().mockResolvedValue('now'),
  getMealForEvent: jest.fn().mockResolvedValue(null),
  getDoseForEvent: jest.fn().mockResolvedValue(null),
  getDoubleDoseFlag: jest.fn().mockResolvedValue(null),
  updateMealIntake: jest.fn(), updateDoseAdherence: jest.fn(), updateDoseHowGiven: jest.fn(),
}));
jest.mock('../../store/eventStore', () => {
  const state = { removeFromToday: jest.fn() };
  return { useEventStore: Object.assign(() => state, { getState: () => state }) };
});
// The RECORD's pet is Biscuit; the ACTIVE pet is Rex. Every name this screen prints must
// come from the first (C-9) — on a multi-pet account the tap-through from a cross-pet
// surface lands here on a pet who is not the active one.
const mockResolveRecordPetName = jest.fn();
jest.mock('../../store/petStore', () => {
  const state = {
    pets: [{ id: 'pet-A', name: 'Biscuit' }, { id: 'pet-B', name: 'Rex' }],
    activePet: { id: 'pet-B', name: 'Rex' },
  };
  return {
    usePetStore: Object.assign(() => state, { getState: () => state }),
    resolveRecordPetName: (...a: unknown[]) => mockResolveRecordPetName(...a),
  };
});

import { act, render, waitFor, fireEvent } from '@testing-library/react-native';
import { Alert } from 'react-native';
import EventDetailScreen from './[id]';

const baseRow = {
  id: 'evt-1', pet_id: 'pet-A', event_type: 'vomit',
  occurred_at: new Date(2026, 8, 5, 2, 14).toISOString(),
  occurred_at_confidence: 'witnessed', occurred_at_earliest: null, occurred_at_latest: null,
  severity: null, notes: null, source: 'manual', deleted_at: null, weight_kg: null,
  created_at: '', updated_at: '', food_item_id: null, quantity: null, intake_rating: null,
  food_brand: null, food_product_name: null, food_type: null, food_format: null,
  medication_item_id: null, adherence: null, how_given: null, paired_event_id: null,
  paired_vehicle_intake: null, paired_food_name: null,
  drug_generic_name: null, drug_brand_name: null,
  paired_dose_count: 0, paired_dose_event_id: null, paired_dose_drug_name: null,
    // CUL-869 — the look child; null on every non-check_in row, which is every row here.
    look_outcome: null,
    look_words: null,
    look_note: null,
};

const withPhoto = { id: 'att-1', local_uri: 'file:///tmp/incident.jpg', storage_path: 'pet-A/evt-1.jpg' };

/** The body (second argument) of the most recent Alert.alert. */
function alertBody(): string {
  const calls = (Alert.alert as unknown as jest.Mock).mock.calls;
  return calls[calls.length - 1][1] as string;
}

async function pressRemove() {
  const view = render(<EventDetailScreen />);
  await waitFor(() => expect(view.getByTestId('event-remove')).toBeTruthy());
  fireEvent.press(view.getByTestId('event-remove'));
  // The tap asks the record for its videos and links before the confirm (CUL-3244), so the
  // alert lands a tick after the press; wait for it rather than read the previous call.
  await waitFor(() => expect(Alert.alert).toHaveBeenCalled());
  return view;
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  mockResolveRecordPetName.mockReturnValue('Biscuit');
  mockGetEventById.mockResolvedValue(baseRow);
  mockReadRemovableLinkCounts.mockResolvedValue({ videos: 0, links: 0 });
});

afterEach(() => { (Alert.alert as unknown as jest.Mock).mockRestore?.(); });

describe('the Remove confirm names the photo (CUL-825, CUL-645 parity)', () => {
  it('says the photo goes too when the record carries one', async () => {
    mockGetEventAttachment.mockResolvedValue(withPhoto);
    await pressRemove();
    expect(alertBody()).toContain('The photo you attached goes with it.');
  });

  it('still names what is being removed', async () => {
    mockGetEventAttachment.mockResolvedValue(withPhoto);
    await pressRemove();
    // The photo sentence is ADDED to the existing one, never a replacement for it:
    // the owner needs both what goes and that the photo goes with it.
    expect(alertBody()).toContain('’s vomit from ');
  });

  // The other direction, and the one a copy change is most likely to break: never
  // warn about a photo that is not there. A confirm that mentions a photo on a
  // photoless record is its own defect — it describes a loss that will not happen.
  it('stays silent about a photo on a record with none', async () => {
    mockGetEventAttachment.mockResolvedValue(null);
    await pressRemove();
    expect(alertBody()).toMatch(/^.+’s vomit from .+ leaves the history\.$/);
    expect(alertBody()).not.toContain('photo');
  });
});

// The hydration window (found by `code-reviewer` on this change, session
// 2026-09-07). `loadAll` sets `event` and only THEN awaits `getEventAttachment`,
// while the screen's full-render gate is `loading && !event` — so the footer,
// Remove included, is interactive for as long as that read takes. Reading
// `attachment` there would answer null on a genuinely photographed record and
// print the confirm with no photo sentence: silent destruction of exactly the
// unrecreatable photo this dialog exists to warn about.
//
// The tests above cannot see it — their mocks resolve inside the same `waitFor`
// poll, so the intermediate state never renders. This one holds the attachment
// read open across the tap, which is the only way to observe the window.
describe('the confirm survives the attachment-read window (C-12)', () => {
  it('still names the photo when Remove is tapped before the read has answered', async () => {
    let release!: (v: unknown) => void;
    mockGetEventAttachment.mockReturnValueOnce(new Promise((r) => { release = r; }));

    const view = render(<EventDetailScreen />);
    // The footer is reachable while the attachment read is still in flight — that
    // it renders at all here IS the window under test.
    await waitFor(() => expect(view.getByTestId('event-remove')).toBeTruthy());

    // The record does have a photo; the screen just has not been told yet. The
    // re-check inside handleDelete is what has to find it.
    mockGetEventAttachment.mockResolvedValue(withPhoto);
    fireEvent.press(view.getByTestId('event-remove'));

    await waitFor(() => expect(Alert.alert).toHaveBeenCalled());
    expect(alertBody()).toContain('The photo you attached goes with it.');

    release(null);
  });

  // The other direction: a re-check that throws must not invent a photo. The
  // owner is told no less than they were before CUL-825, and never something false.
  it('makes no photo claim when the re-check fails', async () => {
    mockGetEventAttachment.mockResolvedValueOnce(null);
    const view = render(<EventDetailScreen />);
    await waitFor(() => expect(view.getByTestId('event-remove')).toBeTruthy());

    mockGetEventAttachment.mockRejectedValue(new Error('database is locked'));
    fireEvent.press(view.getByTestId('event-remove'));

    await waitFor(() => expect(Alert.alert).toHaveBeenCalled());
    expect(alertBody()).toMatch(/^.+’s vomit from .+ leaves the history\.$/);
  });
});

// CUL-1125 — the NOTE. The confirm used to name only a look's note, so an owner removing
// a meal or a vomit whose note they had typed was told nothing about it, while the
// completion card's Undo, one surface over, already named it. Both columns a note can
// live in arrive on the event row, so no read stands between the tap and the answer.
describe('the Remove confirm names an event\'s note (CUL-1125)', () => {
  it('names a note the owner typed on the event', async () => {
    mockGetEventAttachment.mockResolvedValue(null);
    mockGetEventById.mockResolvedValue({ ...baseRow, notes: 'Grass first, then this' });
    await pressRemove();
    await waitFor(() => expect(Alert.alert).toHaveBeenCalled());
    expect(alertBody()).toMatch(/’s vomit from .+ leaves the history\. The note you wrote goes with it\.$/);
  });

  it('names the photo AND the note, as one sentence, when the record carries both', async () => {
    mockGetEventAttachment.mockResolvedValue(withPhoto);
    mockGetEventById.mockResolvedValue({ ...baseRow, notes: 'Grass first, then this' });
    await pressRemove();
    await waitFor(() => expect(Alert.alert).toHaveBeenCalled());
    expect(alertBody()).toMatch(/’s vomit from .+ leaves the history\. The photo you attached and the note you wrote go with it\.$/);
  });

  it('stays silent about a note that is only whitespace', async () => {
    mockGetEventAttachment.mockResolvedValue(null);
    mockGetEventById.mockResolvedValue({ ...baseRow, notes: '  \n ' });
    await pressRemove();
    await waitFor(() => expect(Alert.alert).toHaveBeenCalled());
    expect(alertBody()).toMatch(/^.+’s vomit from .+ leaves the history\.$/);
  });
});

// The CUL-1125 review: Remove waits on a read before its confirm is up, so a second tap
// can land in that gap. Two confirms, both accepted, would reverse the record twice and
// pop the stack twice, landing the owner a screen further back than where they came from.
describe('one Remove, one confirm', () => {
  it('a second tap while the photo re-check is out raises one confirm, not two', async () => {
    mockGetEventAttachment.mockResolvedValueOnce(null); // the screen's own load: no photo yet
    const view = render(<EventDetailScreen />);
    await waitFor(() => expect(view.getByTestId('event-remove')).toBeTruthy());

    let release!: (v: unknown) => void;
    mockGetEventAttachment.mockReturnValue(new Promise((r) => { release = r; }));
    fireEvent.press(view.getByTestId('event-remove'));
    fireEvent.press(view.getByTestId('event-remove'));
    await act(async () => { release(null); });

    await waitFor(() => expect(Alert.alert).toHaveBeenCalled());
    expect(Alert.alert).toHaveBeenCalledTimes(1);
  });

  it('the guard lets go: after a failed re-check, the next Remove still raises its confirm', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    mockGetEventAttachment.mockResolvedValueOnce(null);
    const view = render(<EventDetailScreen />);
    await waitFor(() => expect(view.getByTestId('event-remove')).toBeTruthy());

    mockGetEventAttachment.mockRejectedValueOnce(new Error('database is locked'));
    fireEvent.press(view.getByTestId('event-remove'));
    await waitFor(() => expect(Alert.alert).toHaveBeenCalledTimes(1));
    mockGetEventAttachment.mockResolvedValue(null);
    fireEvent.press(view.getByTestId('event-remove'));
    await waitFor(() => expect(Alert.alert).toHaveBeenCalledTimes(2));
    warn.mockRestore();
  });
});

// HV-10 (CUL-1167; History v2 §4 "Open a record"): VoiceOver focus lands on the record's
// Back button. The push itself moves it: a new screen's first element takes focus, so the
// contract this screen owns is that Back COMES first. Walked over the rendered tree in
// document order, every node a screen reader stops on (an explicit `accessible`, a role, or
// a label) counted; the first must be Back.
describe('the record opens with VoiceOver on Back (HV-10)', () => {
  type Node = { props: Record<string, unknown>; children: (Node | string)[] | null };
  function firstStop(node: Node | string | null): Node | null {
    if (node === null || typeof node === 'string') return null;
    const p = node.props;
    if (p.accessible === true || p.accessibilityRole != null || p.accessibilityLabel != null) return node;
    for (const c of node.children ?? []) {
      const hit = firstStop(c);
      if (hit) return hit;
    }
    return null;
  }

  it('the first thing a screen reader reaches on the record is the Back button', async () => {
    const view = render(<EventDetailScreen />);
    await waitFor(() => expect(view.getByTestId('event-remove')).toBeTruthy());
    const first = firstStop(view.toJSON() as unknown as Node);
    expect(first?.props.accessibilityLabel).toBe('Back');
    expect(first?.props.accessibilityRole).toBe('button');
  });
});

// CUL-3244 (spec §5.2): the confirm counts the videos and links that go with the log, asked of
// the record at the tap, and hedges when the count could not be read (C-12).
describe('the Remove confirm counts the videos and links (CUL-3244)', () => {
  it('names them, counted, beside the photo', async () => {
    mockGetEventAttachment.mockResolvedValue(withPhoto);
    mockReadRemovableLinkCounts.mockResolvedValue({ videos: 1, links: 1 });
    await pressRemove();
    expect(mockReadRemovableLinkCounts).toHaveBeenCalledWith('evt-1');
    expect(alertBody()).toContain('The photo you attached and its 2 videos and links go with it.');
  });

  it('a failed count is said, hedged, never silent', async () => {
    mockGetEventAttachment.mockResolvedValue(null);
    mockReadRemovableLinkCounts.mockRejectedValue(new Error('disk'));
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    await pressRemove();
    expect(alertBody()).toContain('Any videos or links on it go with it.');
  });
});
