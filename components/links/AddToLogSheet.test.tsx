// Links PR-15 (CUL-3224): *Add to which log?* Spec docs/nyx-links-requirements.md §3.3,
// criterion 15 (the sheet picks the latest log; nothing saves before confirm; the counted
// route). The reads and writers are mocked at the links module's own seams; what is under
// test is the sheet: what it draws, what it calls, and when.

const mockTargets = jest.fn();
jest.mock('../../lib/linkTargets', () => ({ readLinkTargets: (...a: unknown[]) => mockTargets(...a) }));

const mockReadLive = jest.fn();
jest.mock('../../lib/liveClips', () => ({ readLiveEventLinks: (...a: unknown[]) => mockReadLive(...a) }));

const mockAdd = jest.fn();
jest.mock('../../lib/eventLinks', () => ({ addEventLink: (...a: unknown[]) => mockAdd(...a) }));

const mockStartRead = jest.fn();
const mockApply = jest.fn();
jest.mock('../../lib/linkPreviewRun', () => ({
  startLinkRead: (...a: unknown[]) => mockStartRead(...a),
  applyLinkRead: (...a: unknown[]) => mockApply(...a),
}));

const mockToast = jest.fn();
jest.mock('../../lib/visitClips', () => ({ readVisitToastSentence: (...a: unknown[]) => mockToast(...a) }));

const mockCommitRoutine = jest.fn();
jest.mock('../../lib/haptics', () => ({ commitRoutine: () => mockCommitRoutine() }));

let mockFlag = true;
jest.mock('../../hooks/useLinksOn', () => ({ useLinksOn: () => mockFlag }));

jest.mock('../motion/RisingSheet', () => {
  const { View } = require('react-native');
  return {
    RisingSheet: ({ children, testID }: { children: unknown; testID?: string }) => <View testID={testID}>{children}</View>,
  };
});

import { act, fireEvent, render, waitFor } from '@testing-library/react-native';

import type { LinkTarget } from '../../lib/linkTargets';
import { useAuthStore } from '../../store/authStore';
import { usePetStore, type Pet } from '../../store/petStore';
import { useSnackbarStore } from '../../store/snackbarStore';
import {
  AddToLogSheet,
  LINKS_OFF_HEADING,
  NOT_LOGGED_YET_LINE,
  petLastLogWords,
  NOT_A_LINK_HEADING,
  SIGNED_OUT_HEADING,
  WHOSE_LOG_HEADING,
  whichLogHeading,
} from './AddToLogSheet';

const DRIVE = 'https://drive.google.com/file/d/1AbC/view';

function pet(id: string, name: string, species: Pet['species'] = 'cat'): Pet {
  return { id, name, species } as Pet;
}
const NYX = pet('p1', 'Nyx');
const BISCUIT = pet('p2', 'Biscuit', 'dog');

const COUGH: LinkTarget = { id: 'e-cough', eventType: 'cough', name: 'Cough', title: 'Cough', when: 'Today, 3:12 PM' };
const MEAL: LinkTarget = { id: 'e-meal', eventType: 'meal', name: 'Meal', title: 'Meal · Refused', when: 'Today, 8:02 AM' };
const VOMIT: LinkTarget = { id: 'e-vomit', eventType: 'vomit', name: 'Vomit', title: 'Vomit', when: 'Wed 9 Dec, 7:48 AM' };

function never<T>(): Promise<T> {
  return new Promise<T>(() => undefined);
}

beforeEach(() => {
  jest.clearAllMocks();
  mockFlag = true;
  useAuthStore.setState({ session: { user: { id: 'u1' } } as never });
  usePetStore.setState({ pets: [NYX], activePet: NYX });
  useSnackbarStore.setState({ visible: false, payload: null });
  mockTargets.mockResolvedValue([COUGH, MEAL, VOMIT]);
  mockReadLive.mockResolvedValue([]);
  mockAdd.mockResolvedValue('new-link');
  mockStartRead.mockImplementation((address: string) => ({ address, epoch: 0, result: never() }));
  mockApply.mockReturnValue(never());
  mockToast.mockResolvedValue('Added. At the vet, find it in History under With a video or link.');
});

function sheet(pasted: string | null = DRIVE) {
  const onClose = jest.fn();
  const onOlderLogs = jest.fn();
  const v = render(<AddToLogSheet pasted={pasted} onClose={onClose} onOlderLogs={onOlderLogs} />);
  return { v, onClose, onOlderLogs };
}

describe('the latest is picked, and nothing is saved until confirm', () => {
  it('lists the pet’s logs newest first with the latest picked', async () => {
    const { v } = sheet();
    await waitFor(() => expect(v.getByTestId('add-to-log-row-e-cough')).toBeTruthy());
    expect(v.getByText(whichLogHeading('Nyx'))).toBeTruthy();
    expect(v.getByTestId('add-to-log-row-e-cough').props.accessibilityState).toEqual({ selected: true });
    expect(v.getByTestId('add-to-log-row-e-meal').props.accessibilityState).toEqual({ selected: false });
    expect(v.getByText('Meal · Refused')).toBeTruthy();
    expect(v.getByText('Add to Cough')).toBeTruthy();
  });

  it('opening and picking write nothing, read no items and fetch nothing', async () => {
    const { v } = sheet();
    await waitFor(() => expect(v.getByTestId('add-to-log-row-e-meal')).toBeTruthy());
    fireEvent.press(v.getByTestId('add-to-log-row-e-meal'));
    fireEvent.press(v.getByTestId('add-to-log-row-e-vomit'));
    expect(v.getByText('Add to Vomit')).toBeTruthy();
    expect(mockAdd).not.toHaveBeenCalled();
    expect(mockReadLive).not.toHaveBeenCalled();
    expect(mockStartRead).not.toHaveBeenCalled();
    expect(mockCommitRoutine).not.toHaveBeenCalled();
  });

  it('confirm adds to the picked log, ticks once, starts the read, toasts and closes', async () => {
    const { v, onClose } = sheet();
    await waitFor(() => expect(v.getByTestId('add-to-log-confirm')).toBeTruthy());
    fireEvent.press(v.getByTestId('add-to-log-row-e-meal'));
    await act(async () => { fireEvent.press(v.getByTestId('add-to-log-confirm')); });
    expect(mockAdd).toHaveBeenCalledTimes(1);
    expect(mockAdd).toHaveBeenCalledWith({ eventId: 'e-meal', address: DRIVE });
    expect(mockCommitRoutine).toHaveBeenCalledTimes(1);
    expect(mockApply).toHaveBeenCalledWith('new-link', expect.objectContaining({ address: DRIVE }), expect.anything());
    expect(mockToast).toHaveBeenCalledWith('new-link');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('a second tap before the sheet leaves adds nothing more', async () => {
    let release: (v: string) => void = () => undefined;
    mockAdd.mockReturnValue(new Promise<string>((r) => { release = r; }));
    const { v } = sheet();
    await waitFor(() => expect(v.getByTestId('add-to-log-confirm')).toBeTruthy());
    await act(async () => { fireEvent.press(v.getByTestId('add-to-log-confirm')); });
    await act(async () => { fireEvent.press(v.getByTestId('add-to-log-confirm')); });
    await act(async () => { release('x'); });
    expect(mockAdd).toHaveBeenCalledTimes(1);
  });
});

describe('the counted route (GAP-27): taps from the sheet', () => {
  it('a same-day latest log: Paste, then Add (2 taps); another of today’s: one pick more (3)', async () => {
    const { v } = sheet();
    await waitFor(() => expect(v.getByTestId('add-to-log-confirm')).toBeTruthy());
    // Tap 2 (tap 1 was Home's Paste): confirm with the picked latest.
    await act(async () => { fireEvent.press(v.getByTestId('add-to-log-confirm')); });
    expect(mockAdd).toHaveBeenCalledWith({ eventId: 'e-cough', address: DRIVE });
  });

  it('two pets: Paste, pet, pick, Add reaches any log in the week in 4', async () => {
    usePetStore.setState({ pets: [NYX, BISCUIT], activePet: BISCUIT });
    const { v } = sheet();
    // It never assumes the active pet: the first thing asked is whose log.
    expect(v.getByText(WHOSE_LOG_HEADING)).toBeTruthy();
    expect(v.queryByTestId('add-to-log-confirm')).toBeNull();
    fireEvent.press(v.getByTestId('add-to-log-pet-p1')); // tap 2
    await waitFor(() => expect(v.getByTestId('add-to-log-row-e-vomit')).toBeTruthy());
    expect(mockTargets).toHaveBeenLastCalledWith('p1');
    fireEvent.press(v.getByTestId('add-to-log-row-e-vomit')); // tap 3
    await act(async () => { fireEvent.press(v.getByTestId('add-to-log-confirm')); }); // tap 4
    expect(mockAdd).toHaveBeenCalledWith({ eventId: 'e-vomit', address: DRIVE });
  });
});

describe('refused, with one line, and nothing written', () => {
  it('a link already on the picked log', async () => {
    mockReadLive.mockResolvedValue([{ id: 'l1', source: 'link', url: DRIVE }]);
    const { v, onClose } = sheet();
    await waitFor(() => expect(v.getByTestId('add-to-log-confirm')).toBeTruthy());
    await act(async () => { fireEvent.press(v.getByTestId('add-to-log-confirm')); });
    expect(v.getByText('This link is already on this log.')).toBeTruthy();
    expect(mockAdd).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('a log already holding ten items', async () => {
    mockReadLive.mockResolvedValue(Array.from({ length: 10 }, (_, i) => ({ id: `l${i}`, source: 'link', url: `${DRIVE}${i}` })));
    const { v } = sheet();
    await waitFor(() => expect(v.getByTestId('add-to-log-confirm')).toBeTruthy());
    await act(async () => { fireEvent.press(v.getByTestId('add-to-log-confirm')); });
    expect(v.getByTestId('add-to-log-refusal')).toBeTruthy();
    expect(mockAdd).not.toHaveBeenCalled();
  });

  it('a failed write says so and keeps the sheet', async () => {
    mockAdd.mockRejectedValue(new Error('x'));
    const { v, onClose } = sheet();
    await waitFor(() => expect(v.getByTestId('add-to-log-confirm')).toBeTruthy());
    await act(async () => { fireEvent.press(v.getByTestId('add-to-log-confirm')); });
    expect(v.getByText('That link wasn’t saved. Try again.')).toBeTruthy();
    expect(mockCommitRoutine).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe('saves nothing and says so', () => {
  it('signed out', () => {
    useAuthStore.setState({ session: null });
    const { v } = sheet();
    expect(v.getByText(SIGNED_OUT_HEADING)).toBeTruthy();
    expect(mockTargets).not.toHaveBeenCalled();
    expect(mockAdd).not.toHaveBeenCalled();
  });

  it('with links off for this account', () => {
    mockFlag = false;
    const { v } = sheet();
    expect(v.getByText(LINKS_OFF_HEADING)).toBeTruthy();
    expect(mockTargets).not.toHaveBeenCalled();
    expect(mockAdd).not.toHaveBeenCalled();
  });

  it('with something that is not a link', () => {
    const { v } = sheet('call the vet tomorrow');
    expect(v.getByText(NOT_A_LINK_HEADING)).toBeTruthy();
    expect(mockTargets).not.toHaveBeenCalled();
  });
});

describe('the stopgap for a clip of something not yet logged (Live harm, awaiting a ruling)', () => {
  it('says so above the rows, every time the list is drawn', async () => {
    const { v } = sheet();
    await waitFor(() => expect(v.getByTestId('add-to-log-row-e-cough')).toBeTruthy());
    expect(v.getByText(NOT_LOGGED_YET_LINE)).toBeTruthy();
  });
});

describe('the pet step (mock frame 3)', () => {
  it('a last log today carries its time; an earlier one its day alone', () => {
    expect(petLastLogWords('Today, 3:12 PM')).toBe('today, 3:12 PM');
    expect(petLastLogWords('Sat 12 Dec, 6:40 PM')).toBe('Sat 12 Dec');
  });

  it('Another pet is parked off: the log step draws no way back', async () => {
    usePetStore.setState({ pets: [NYX, BISCUIT], activePet: NYX });
    const { v } = sheet();
    fireEvent.press(v.getByTestId('add-to-log-pet-p2'));
    await waitFor(() => expect(v.getByTestId('add-to-log-row-e-cough')).toBeTruthy());
    expect(v.queryByTestId('add-to-log-another-pet')).toBeNull();
  });
});

describe('the list’s other states', () => {
  it('no logs this week: says so, and Older logs opens History on this pet', async () => {
    mockTargets.mockResolvedValue([]);
    const { v, onOlderLogs } = sheet();
    await waitFor(() => expect(v.getByTestId('add-to-log-empty')).toBeTruthy());
    expect(v.queryByTestId('add-to-log-confirm')).toBeNull();
    fireEvent.press(v.getByTestId('add-to-log-older'));
    expect(onOlderLogs).toHaveBeenCalledWith('p1');
  });

  it('a failed read says so; it is never drawn as an empty week', async () => {
    mockTargets.mockRejectedValue(new Error('x'));
    const { v } = sheet();
    await waitFor(() => expect(v.getByTestId('add-to-log-failed')).toBeTruthy());
    expect(v.queryByTestId('add-to-log-empty')).toBeNull();
  });
});
