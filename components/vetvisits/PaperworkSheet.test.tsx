import { Alert, Modal } from 'react-native';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { useSnackbarStore } from '../../store/snackbarStore';

// CUL-2821 (CV-05.4): a document filed under this visit. Taking it off never deletes it;
// both writes go through Vet Files' one link writer.

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('../../hooks/useLayoutClass', () => ({ useSheetCap: () => null, useSheetMaxHeight: () => null }));
jest.mock('../../lib/a11yFocus', () => { const f = jest.fn(() => true); return { focusAccessibility: f, focusAccessibilityOnTap: f, cancelDeferredFocus: jest.fn() }; });

const mockLink = jest.fn();
const mockTakeOff = jest.fn();
const mockRefile = jest.fn();
const mockSoftDelete = jest.fn();
jest.mock('../../lib/vetDocumentLibrary', () => ({
  linkVetDocumentVisit: (...a: unknown[]) => mockLink(...a),
  takeVetDocumentOffVisit: (...a: unknown[]) => mockTakeOff(...a),
  refileVetDocumentUnderVisit: (...a: unknown[]) => mockRefile(...a),
  softDeleteVetDocument: (...a: unknown[]) => mockSoftDelete(...a),
}));
const mockOptions = jest.fn();
jest.mock('../../lib/vetDocumentDetail', () => ({ readVetVisitOptions: (...a: unknown[]) => mockOptions(...a) }));
const mockPushDocs = jest.fn(async () => undefined);
jest.mock('../../lib/sync', () => ({
  syncPendingMedications: jest.fn(async () => undefined),
  syncPendingDietTrials: jest.fn(async () => undefined),
  syncPendingVetDocuments: () => mockPushDocs(),
}));
jest.mock('../../lib/vetVisits', () => ({ takeOffVisitKeepingOrigin: jest.fn(), undoTakeOff: jest.fn() }));

import { PaperworkSheet } from './PaperworkSheet';

const INVOICE = { groupId: 'g-invoice', title: 'Nyx - Invoice' };
const OPTIONS = [
  { id: 'v-nov-14', label: 'Nov 14 — Riverside Animal Hospital' },
  { id: 'v-sep-16', label: 'Sep 16 — Riverside Animal Hospital' },
  { id: 'v-jul-16', label: 'Jul 16 — Riverside Animal Hospital' },
];

function renderSheet(over: Partial<Parameters<typeof PaperworkSheet>[0]> = {}) {
  const props = {
    document: INVOICE, visitId: 'v-sep-16', petId: 'pet-nyx',
    onClose: jest.fn(), onChanged: jest.fn(), onOpenDocument: jest.fn(), ...over,
  };
  const view = render(<PaperworkSheet {...props} />);
  return { props, view };
}

const snack = () => useSnackbarStore.getState();
let alert: jest.SpyInstance;

beforeEach(() => {
  jest.useFakeTimers();
  for (const m of [mockLink, mockTakeOff, mockRefile, mockSoftDelete, mockOptions, mockPushDocs]) m.mockReset();
  mockPushDocs.mockResolvedValue(undefined);
  snack().hide();
  useSnackbarStore.setState({ payload: null });
  alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  alert.mockClear();
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  jest.runOnlyPendingTimers();
  jest.useRealTimers();
});

async function afterDismiss() {
  await waitFor(() => {
    jest.advanceTimersByTime(400);
    expect(snack().visible).toBe(true);
  });
}

describe('PaperworkSheet', () => {
  it('is one Modal offering exactly Open it, File under another visit and Take off this visit', () => {
    const { view } = renderSheet();
    expect(view.UNSAFE_queryAllByType(Modal)).toHaveLength(1);
    expect(screen.getByTestId('paperwork-sheet').props.accessibilityViewIsModal).toBe(true);
    expect(screen.getByText('In Vet Files, filed under this visit.')).toBeTruthy();
    expect(screen.getByText('Open it')).toBeTruthy();
    expect(screen.getByText('File under another visit')).toBeTruthy();
    expect(screen.getByText('Take off this visit')).toBeTruthy();
    expect(screen.getByText('It stays in Vet Files')).toBeTruthy();
    // Deleting a file is Vet Files' action, never this sheet's.
    expect(screen.queryByText(/delete/i)).toBeNull();
  });

  it('Open it opens the document', () => {
    const { props } = renderSheet();
    fireEvent.press(screen.getByTestId('paperwork-open'));
    expect(props.onOpenDocument).toHaveBeenCalledTimes(1);
  });

  it('Take off un-files it from THIS visit and nothing else, with Undo and no confirm', async () => {
    mockTakeOff.mockResolvedValue(true);
    const { props } = renderSheet();

    fireEvent.press(screen.getByTestId('paperwork-take-off'));

    await waitFor(() => expect(props.onClose).toHaveBeenCalledTimes(1));
    expect(mockTakeOff).toHaveBeenCalledTimes(1);
    expect(mockTakeOff).toHaveBeenCalledWith('g-invoice', 'v-sep-16');
    expect(mockLink).not.toHaveBeenCalled();
    expect(mockSoftDelete).not.toHaveBeenCalled();
    expect(alert).not.toHaveBeenCalled();
    expect(mockPushDocs).toHaveBeenCalledTimes(1);
    expect(props.onChanged).toHaveBeenCalledTimes(1);
    await afterDismiss();
    expect(snack().payload).toMatchObject({ message: 'Off this visit · Nyx - Invoice', actionLabel: 'Undo' });
  });

  it('Undo files it back under this visit', async () => {
    mockTakeOff.mockResolvedValue(true);
    mockRefile.mockResolvedValue(true);
    const { props } = renderSheet();
    fireEvent.press(screen.getByTestId('paperwork-take-off'));
    await afterDismiss();
    snack().runAction();
    await waitFor(() => expect(props.onChanged).toHaveBeenCalledTimes(2));
    expect(mockRefile).toHaveBeenCalledWith('g-invoice', 'v-sep-16');
    expect(mockPushDocs).toHaveBeenCalledTimes(2);
  });

  it('an Undo that could not file it back says so and pushes nothing for it', async () => {
    mockTakeOff.mockResolvedValue(true);
    mockRefile.mockResolvedValue(false);
    renderSheet();
    fireEvent.press(screen.getByTestId('paperwork-take-off'));
    await afterDismiss();
    snack().runAction();
    await waitFor(() =>
      expect(snack().payload?.message).toBe('Nyx - Invoice could not go back on this visit. File it again from Vet Files.'));
    expect(mockPushDocs).toHaveBeenCalledTimes(1);
  });

  it('a document already off this visit gets no Undo', async () => {
    mockTakeOff.mockResolvedValue(false);
    renderSheet();
    fireEvent.press(screen.getByTestId('paperwork-take-off'));
    await afterDismiss();
    expect(snack().payload).toEqual({ message: 'Nyx - Invoice was already off this visit.' });
    expect(mockPushDocs).not.toHaveBeenCalled();
  });

  it('a failed take off is said, the sheet stays and no Undo is offered', async () => {
    mockTakeOff.mockRejectedValue(new Error('disk'));
    const { props } = renderSheet();
    fireEvent.press(screen.getByTestId('paperwork-take-off'));
    await waitFor(() => expect(alert).toHaveBeenCalledWith('That didn’t save', 'Nothing changed. Try that again in a moment.'));
    expect(props.onClose).not.toHaveBeenCalled();
    expect(props.onChanged).not.toHaveBeenCalled();
    expect(snack().visible).toBe(false);
  });

  it('File under another visit lists the pet’s OTHER visits, in the same Modal', async () => {
    mockOptions.mockResolvedValue(OPTIONS);
    const { view } = renderSheet();
    fireEvent.press(screen.getByTestId('paperwork-move'));
    await waitFor(() => expect(screen.getByTestId('visit-picker-option-v-nov-14')).toBeTruthy());
    expect(mockOptions).toHaveBeenCalledWith('pet-nyx');
    expect(screen.getByTestId('visit-picker-option-v-jul-16')).toBeTruthy();
    expect(screen.queryByTestId('visit-picker-option-v-sep-16')).toBeNull();
    expect(view.UNSAFE_queryAllByType(Modal)).toHaveLength(1);
  });

  it('a pick files it under that visit, pushes, closes and says where it went', async () => {
    mockOptions.mockResolvedValue(OPTIONS);
    mockLink.mockResolvedValue(undefined);
    const { props } = renderSheet();
    fireEvent.press(screen.getByTestId('paperwork-move'));
    await waitFor(() => expect(screen.getByTestId('visit-picker-option-v-nov-14')).toBeTruthy());
    fireEvent.press(screen.getByTestId('visit-picker-option-v-nov-14'));
    await waitFor(() => expect(props.onClose).toHaveBeenCalledTimes(1));
    expect(mockLink).toHaveBeenCalledTimes(1);
    expect(mockLink).toHaveBeenCalledWith('g-invoice', 'v-nov-14');
    expect(mockPushDocs).toHaveBeenCalledTimes(1);
    await afterDismiss();
    expect(snack().payload).toEqual({ message: 'Filed under Nov 14 · Nyx - Invoice' });
  });

  it('with no other visit it says so; a failed read says so and can be retried', async () => {
    mockOptions.mockResolvedValueOnce([OPTIONS[1]]);
    renderSheet();
    fireEvent.press(screen.getByTestId('paperwork-move'));
    await waitFor(() => expect(screen.getByText('There is no other visit to file it under.')).toBeTruthy());
    screen.unmount();

    mockOptions.mockRejectedValueOnce(new Error('disk')).mockResolvedValue(OPTIONS);
    renderSheet();
    fireEvent.press(screen.getByTestId('paperwork-move'));
    await waitFor(() => expect(screen.getByTestId('visit-picker-failed')).toBeTruthy());
    fireEvent.press(screen.getByTestId('visit-picker-retry'));
    await waitFor(() => expect(screen.getByTestId('visit-picker-option-v-nov-14')).toBeTruthy());
  });
});
