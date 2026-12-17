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
  LOG_IT_NOW,
  WHICH_LOG_SUB,
  WHICH_LOG_SUB_NEW,
  petLastLogWords,
  NOT_A_LINK_HEADING,
  NO_PET_HEADING,
  PETS_NOT_LOADED_HEADING,
  SHARE_DIDNT_ARRIVE_HEADING,
  SIGNED_OUT_HEADING,
  WHOSE_LOG_HEADING,
  WHOSE_LOG_SUB,
  WHOSE_LOG_SUB_SHARED,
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
const OTHER_TODAY: LinkTarget = { id: 'e-other', eventType: 'other', name: 'Other', title: 'Other', when: 'Today, 9:00 AM' };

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

function sheet(pasted: string | null = DRIVE, source?: 'copied' | 'shared') {
  const onClose = jest.fn();
  const onOlderLogs = jest.fn();
  const onLogItNow = jest.fn();
  const v = render(
    <AddToLogSheet pasted={pasted} source={source} onClose={onClose} onOlderLogs={onOlderLogs} onLogItNow={onLogItNow} />,
  );
  return { v, onClose, onOlderLogs, onLogItNow };
}

describe('the latest is picked, and nothing is saved until confirm', () => {
  it('lists the pet’s logs newest first under Log it now, which is picked', async () => {
    const { v } = sheet();
    await waitFor(() => expect(v.getByTestId('add-to-log-row-e-cough')).toBeTruthy());
    expect(v.getByText(whichLogHeading('Nyx'))).toBeTruthy();
    expect(v.getByTestId('add-to-log-new').props.accessibilityState).toEqual({ selected: true });
    expect(v.getByTestId('add-to-log-row-e-cough').props.accessibilityState).toEqual({ selected: false });
    const drawn = JSON.stringify(v.toJSON());
    expect(drawn.indexOf('"add-to-log-row-e-cough"')).toBeLessThan(drawn.indexOf('"add-to-log-row-e-meal"'));
    expect(drawn.indexOf('"add-to-log-row-e-meal"')).toBeLessThan(drawn.indexOf('"add-to-log-row-e-vomit"'));
    fireEvent.press(v.getByTestId('add-to-log-row-e-cough'));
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
    await waitFor(() => expect(v.getByTestId('add-to-log-row-e-cough')).toBeTruthy());
    fireEvent.press(v.getByTestId('add-to-log-row-e-cough'));
    await act(async () => { fireEvent.press(v.getByTestId('add-to-log-confirm')); });
    await act(async () => { fireEvent.press(v.getByTestId('add-to-log-confirm')); });
    await act(async () => { release('x'); });
    expect(mockAdd).toHaveBeenCalledTimes(1);
  });
});

describe('the counted route (GAP-27): taps from the sheet', () => {
  it('any same-day log, one pet: Paste, pick, Add (3 taps)', async () => {
    const { v } = sheet();
    await waitFor(() => expect(v.getByTestId('add-to-log-row-e-meal')).toBeTruthy());
    // Tap 1 was Home's Paste. Log it now is pre-picked, so the log is one pick away (tap 2).
    fireEvent.press(v.getByTestId('add-to-log-row-e-meal'));
    await act(async () => { fireEvent.press(v.getByTestId('add-to-log-confirm')); }); // tap 3
    expect(mockAdd).toHaveBeenCalledWith({ eventId: 'e-meal', address: DRIVE });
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
    await waitFor(() => expect(v.getByTestId('add-to-log-row-e-cough')).toBeTruthy());
    fireEvent.press(v.getByTestId('add-to-log-row-e-cough'));
    await act(async () => { fireEvent.press(v.getByTestId('add-to-log-confirm')); });
    expect(v.getByText('This link is already on this log.')).toBeTruthy();
    expect(mockAdd).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('a log already holding ten items', async () => {
    mockReadLive.mockResolvedValue(Array.from({ length: 10 }, (_, i) => ({ id: `l${i}`, source: 'link', url: `${DRIVE}${i}` })));
    const { v } = sheet();
    await waitFor(() => expect(v.getByTestId('add-to-log-row-e-cough')).toBeTruthy());
    fireEvent.press(v.getByTestId('add-to-log-row-e-cough'));
    await act(async () => { fireEvent.press(v.getByTestId('add-to-log-confirm')); });
    expect(v.getByTestId('add-to-log-refusal')).toBeTruthy();
    expect(mockAdd).not.toHaveBeenCalled();
  });

  it('a failed write says so and keeps the sheet', async () => {
    mockAdd.mockRejectedValue(new Error('x'));
    const { v, onClose } = sheet();
    await waitFor(() => expect(v.getByTestId('add-to-log-row-e-cough')).toBeTruthy());
    fireEvent.press(v.getByTestId('add-to-log-row-e-cough'));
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
    const { v, onLogItNow } = sheet();
    expect(v.getByText(LINKS_OFF_HEADING)).toBeTruthy();
    expect(mockTargets).not.toHaveBeenCalled();
    expect(mockAdd).not.toHaveBeenCalled();
    // The flag-off differential (CUL-3247): no Log it now row, so no door to the log flow and
    // no hand-off; the notice is the whole sheet, as before the row existed.
    expect(v.queryByTestId('add-to-log-new')).toBeNull();
    expect(v.queryByText(LOG_IT_NOW)).toBeNull();
    expect(onLogItNow).not.toHaveBeenCalled();
  });

  it('with something that is not a link', () => {
    const { v } = sheet('call the vet tomorrow');
    expect(v.getByText(NOT_A_LINK_HEADING)).toBeTruthy();
    expect(mockTargets).not.toHaveBeenCalled();
  });
});

describe('Log it now (CUL-3247, ruled option (a))', () => {
  function nothingSaved() {
    expect(mockAdd).not.toHaveBeenCalled();
    expect(mockReadLive).not.toHaveBeenCalled();
    expect(mockStartRead).not.toHaveBeenCalled();
    expect(mockCommitRoutine).not.toHaveBeenCalled();
  }

  it('sits at the top, above every existing log', async () => {
    const { v } = sheet();
    await waitFor(() => expect(v.getByTestId('add-to-log-row-e-cough')).toBeTruthy());
    const drawn = JSON.stringify(v.toJSON());
    expect(drawn.indexOf('"add-to-log-new"')).toBeGreaterThan(-1);
    expect(drawn.indexOf('"add-to-log-new"')).toBeLessThan(drawn.indexOf('"add-to-log-row-e-cough"'));
  });

  it('a same-day symptom log: Log it now is still pre-picked (CUL-3250 (b))', async () => {
    // The adversarial counterexample: a cough this morning, a meal after it, a vomit filmed
    // now. The new log is picked, never the meal, and the meal is one pick away.
    const COUGH_8: LinkTarget = { ...COUGH, id: 'e-cough-8', when: 'Today, 8:00 AM' };
    const MEAL_9: LinkTarget = { ...MEAL, id: 'e-meal-9', when: 'Today, 9:00 AM' };
    mockTargets.mockResolvedValue([MEAL_9, COUGH_8]);
    const { v, onLogItNow } = sheet();
    await waitFor(() => expect(v.getByTestId('add-to-log-row-e-meal-9')).toBeTruthy());
    expect(v.getByTestId('add-to-log-new').props.accessibilityState).toEqual({ selected: true });
    expect(v.getByTestId('add-to-log-row-e-meal-9').props.accessibilityState).toEqual({ selected: false });
    await act(async () => { fireEvent.press(v.getByTestId('add-to-log-confirm')); });
    expect(onLogItNow).toHaveBeenCalledTimes(1);
    expect(mockAdd).not.toHaveBeenCalled();
  });

  it('a pick made while the list loads is never written over when it lands', async () => {
    let land: (logs: LinkTarget[]) => void = () => undefined;
    mockTargets.mockReturnValue(new Promise<LinkTarget[]>((r) => { land = r; }));
    const { v } = sheet();
    fireEvent.press(v.getByTestId('add-to-log-new'));
    await act(async () => { land([COUGH, MEAL]); });
    expect(v.getByTestId('add-to-log-new').props.accessibilityState).toEqual({ selected: true });
    expect(v.getByTestId('add-to-log-row-e-cough').props.accessibilityState).toEqual({ selected: false });
  });

  it('the sub follows the pick', async () => {
    const { v } = sheet();
    await waitFor(() => expect(v.getByTestId('add-to-log-row-e-cough')).toBeTruthy());
    expect(v.getByText(WHICH_LOG_SUB_NEW)).toBeTruthy();
    fireEvent.press(v.getByTestId('add-to-log-row-e-cough'));
    expect(v.getByText(WHICH_LOG_SUB)).toBeTruthy();
  });

  it('no same-day symptom log (a meal and an Other today, a vomit days ago): Log it now is pre-picked', async () => {
    mockTargets.mockResolvedValue([MEAL, OTHER_TODAY, VOMIT]);
    const { v, onLogItNow } = sheet();
    await waitFor(() => expect(v.getByTestId('add-to-log-row-e-meal')).toBeTruthy());
    expect(v.getByTestId('add-to-log-new').props.accessibilityState).toEqual({ selected: true });
    expect(v.getByTestId('add-to-log-row-e-meal').props.accessibilityState).toEqual({ selected: false });
    expect(v.getByText(WHICH_LOG_SUB_NEW)).toBeTruthy();
    expect(v.queryByText(WHICH_LOG_SUB)).toBeNull();
    expect(v.getAllByText(LOG_IT_NOW).length).toBeGreaterThan(1); // the row and the confirm
    await act(async () => { fireEvent.press(v.getByTestId('add-to-log-confirm')); });
    expect(onLogItNow).toHaveBeenCalledTimes(1);
    expect(onLogItNow).toHaveBeenCalledWith('p1', DRIVE);
    nothingSaved();
  });

  it('no logs this week, or a list that never answered: Log it now is pre-picked', async () => {
    mockTargets.mockResolvedValue([]);
    const a = sheet();
    await waitFor(() => expect(a.v.getByTestId('add-to-log-empty')).toBeTruthy());
    expect(a.v.getByTestId('add-to-log-new').props.accessibilityState).toEqual({ selected: true });
    a.v.unmount();
    mockTargets.mockRejectedValue(new Error('x'));
    const b = sheet();
    await waitFor(() => expect(b.v.getByTestId('add-to-log-failed')).toBeTruthy());
    expect(b.v.getByTestId('add-to-log-new').props.accessibilityState).toEqual({ selected: true });
  });

  it('picked by hand over a same-day log, it opens the log flow and saves nothing', async () => {
    const { v, onLogItNow, onClose } = sheet();
    await waitFor(() => expect(v.getByTestId('add-to-log-row-e-cough')).toBeTruthy());
    fireEvent.press(v.getByTestId('add-to-log-new'));
    expect(v.getByTestId('add-to-log-new').props.accessibilityState).toEqual({ selected: true });
    await act(async () => { fireEvent.press(v.getByTestId('add-to-log-confirm')); });
    expect(onLogItNow).toHaveBeenCalledWith('p1', DRIVE);
    expect(onClose).not.toHaveBeenCalled();
    nothingSaved();
  });

  it('a second pet: the row hands over the picked pet, never the active one', async () => {
    usePetStore.setState({ pets: [NYX, BISCUIT], activePet: NYX });
    mockTargets.mockResolvedValue([VOMIT]);
    const { v, onLogItNow } = sheet();
    fireEvent.press(v.getByTestId('add-to-log-pet-p2'));
    await waitFor(() => expect(v.getByTestId('add-to-log-row-e-vomit')).toBeTruthy());
    await act(async () => { fireEvent.press(v.getByTestId('add-to-log-confirm')); });
    expect(onLogItNow).toHaveBeenCalledWith('p2', DRIVE);
  });

  it('the stopgap line has left the sheet', async () => {
    const { v } = sheet();
    await waitFor(() => expect(v.getByTestId('add-to-log-row-e-cough')).toBeTruthy());
    expect(v.queryByTestId('add-to-log-not-logged')).toBeNull();
    expect(v.queryByText(/haven’t logged yet/)).toBeNull();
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
    // The only confirm is Log it now's; no existing log can be added to.
    expect(v.getAllByText(LOG_IT_NOW).length).toBe(2);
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

// Links PR-11 (CUL-3195, criterion 16): Share to Culprit opens this same sheet. The source
// changes the words only; the save is the same confirm, and nothing before it writes.
describe('Share to Culprit (PR-11): the same sheet', () => {
  it('a shared link lands on the confirmed log, and nothing is written before confirm', async () => {
    const { v, onClose } = sheet(DRIVE, 'shared');
    await waitFor(() => expect(v.getByTestId('add-to-log-row-e-meal')).toBeTruthy());
    fireEvent.press(v.getByTestId('add-to-log-row-e-meal'));
    expect(mockAdd).not.toHaveBeenCalled();
    expect(mockStartRead).not.toHaveBeenCalled();
    await act(async () => { fireEvent.press(v.getByTestId('add-to-log-confirm')); });
    expect(mockAdd).toHaveBeenCalledTimes(1);
    expect(mockAdd).toHaveBeenCalledWith({ eventId: 'e-meal', address: DRIVE });
    expect(onClose).toHaveBeenCalled();
  });

  it('a multi-pet home picks the pet first, and the step says the link was shared', () => {
    usePetStore.setState({ pets: [NYX, BISCUIT], activePet: BISCUIT });
    const { v } = sheet(DRIVE, 'shared');
    expect(v.getByText(WHOSE_LOG_HEADING)).toBeTruthy();
    expect(v.getByText(WHOSE_LOG_SUB_SHARED)).toBeTruthy();
    expect(v.queryByText(WHOSE_LOG_SUB)).toBeNull();
  });

  it('a paste still says it was copied', () => {
    usePetStore.setState({ pets: [NYX, BISCUIT], activePet: BISCUIT });
    const { v } = sheet(DRIVE);
    expect(v.getByText(WHOSE_LOG_SUB)).toBeTruthy();
  });

  it('a share that did not arrive says so, and saves nothing', () => {
    const { v } = sheet(null, 'shared');
    expect(v.getByText(SHARE_DIDNT_ARRIVE_HEADING)).toBeTruthy();
    expect(v.queryByText(NOT_A_LINK_HEADING)).toBeNull();
    expect(mockTargets).not.toHaveBeenCalled();
    expect(mockAdd).not.toHaveBeenCalled();
  });

  it('signed out, or with links off, the shared sheet saves nothing and says so', () => {
    useAuthStore.setState({ session: null });
    const out = sheet(DRIVE, 'shared');
    expect(out.v.getByText(SIGNED_OUT_HEADING)).toBeTruthy();
    out.v.unmount();
    useAuthStore.setState({ session: { user: { id: 'u1' } } as never });
    mockFlag = false;
    const off = sheet(DRIVE, 'shared');
    expect(off.v.getByText(LINKS_OFF_HEADING)).toBeTruthy();
    expect(mockTargets).not.toHaveBeenCalled();
    expect(mockAdd).not.toHaveBeenCalled();
  });
});

describe('Share to Culprit (PR-11): a second share and a late pet list', () => {
  const DROPBOX = 'https://www.dropbox.com/s/clip-b';

  it('a second share while the sheet is up asks afresh, with Log it now pre-picked again', async () => {
    usePetStore.setState({ pets: [NYX, BISCUIT], activePet: BISCUIT });
    const onClose = jest.fn();
    const props = { source: 'shared' as const, onClose, onOlderLogs: jest.fn(), onLogItNow: jest.fn() };
    const v = render(<AddToLogSheet pasted={DRIVE} {...props} />);
    fireEvent.press(v.getByTestId('add-to-log-pet-p1'));
    await waitFor(() => expect(v.getByTestId('add-to-log-row-e-meal')).toBeTruthy());
    fireEvent.press(v.getByTestId('add-to-log-row-e-meal'));
    v.rerender(<AddToLogSheet pasted={DROPBOX} {...props} />);
    // The pet is asked again: the pick was for the first clip.
    expect(v.getByText(WHOSE_LOG_HEADING)).toBeTruthy();
    fireEvent.press(v.getByTestId('add-to-log-pet-p1'));
    await waitFor(() => expect(v.getByTestId('add-to-log-row-e-meal')).toBeTruthy());
    expect(v.getByText(WHICH_LOG_SUB_NEW)).toBeTruthy();
    expect(mockAdd).not.toHaveBeenCalled();
  });

  it('a pet list that has not answered is never read as no pets', () => {
    usePetStore.setState({ pets: [], activePet: null, petsLoaded: false });
    const { v } = sheet(DRIVE, 'shared');
    expect(v.getByText(PETS_NOT_LOADED_HEADING)).toBeTruthy();
    expect(v.queryByText(NO_PET_HEADING)).toBeNull();
    expect(mockAdd).not.toHaveBeenCalled();
  });

  it('a one-pet list that answers after the sheet opened lands on the log step', async () => {
    usePetStore.setState({ pets: [], activePet: null, petsLoaded: false });
    const { v } = sheet(DRIVE, 'shared');
    act(() => { usePetStore.setState({ pets: [NYX], activePet: NYX, petsLoaded: true }); });
    await waitFor(() => expect(v.getByTestId('add-to-log-row-e-meal')).toBeTruthy());
    expect(v.queryByText(WHOSE_LOG_HEADING)).toBeNull();
  });
});
