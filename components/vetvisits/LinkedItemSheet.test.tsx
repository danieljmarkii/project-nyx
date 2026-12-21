import { Alert, Modal } from 'react-native';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { useSnackbarStore } from '../../store/snackbarStore';

// CUL-2821 (CV-05.2, CV-05.3): a medication or trial tied to this visit. The writers are
// real-database tested in `lib/visitLinkWrites.test.ts`; here, the REAL action module
// (`lib/visitLinkActions`) runs over mocked writers, so the snackbar copy, the one safety
// net and the pushes are the shipped ones.

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('../../hooks/useLayoutClass', () => ({ useSheetCap: () => null, useSheetMaxHeight: () => null }));
jest.mock('../../lib/a11yFocus', () => { const f = jest.fn(() => true); return { focusAccessibility: f, focusAccessibilityOnTap: f, cancelDeferredFocus: jest.fn() }; });

const mockTargets = jest.fn();
const mockMove = jest.fn();
const mockTakeOff = jest.fn();
const mockUndo = jest.fn();
jest.mock('../../lib/vetVisits', () => {
  class VisitClaimRefused extends Error {}
  return {
    VisitClaimRefused,
    readMoveTargets: (...a: unknown[]) => mockTargets(...a),
    moveToVisit: (...a: unknown[]) => mockMove(...a),
    undoTakeOff: (...a: unknown[]) => mockUndo(...a),
    // CUL-3089: the take off and its origin read are one compare-and-set; these suites drive
    // only whether it took (the origin cases are lib/visitLinkActions.test.ts).
    takeOffVisitKeepingOrigin: async (...a: unknown[]) => ((await mockTakeOff(...a)) ? { status: 'took', origin: null } : { status: 'gone' }),
  };
});
const mockPushMeds = jest.fn(async () => undefined);
const mockPushTrials = jest.fn(async () => undefined);
jest.mock('../../lib/sync', () => ({
  syncPendingMedications: () => mockPushMeds(),
  syncPendingDietTrials: () => mockPushTrials(),
  syncPendingVetDocuments: jest.fn(async () => undefined),
}));
jest.mock('../../lib/vetDocumentLibrary', () => ({ takeVetDocumentOffVisit: jest.fn(), refileVetDocumentUnderVisit: jest.fn() }));

import { focusAccessibility } from '../../lib/a11yFocus';
import { VisitClaimRefused } from '../../lib/vetVisits';
import { LinkedItemSheet, type LinkedItem } from './LinkedItemSheet';

const TRIAL: LinkedItem = { kind: 'trial', id: 't-rc', title: 'Royal Canin Selected Protein PR, Dry' };
const ZYRTEC: LinkedItem = { kind: 'course', id: 'm-zyrtec', title: 'Zyrtec' };
const TARGETS = [
  { visitId: 'v-nov-14', day: '2026-11-14', label: 'Nov 14 · Riverside Animal Hospital' },
  { visitId: 'v-jul-16', day: '2026-07-16', label: 'Jul 16 · Riverside Animal Hospital' },
];

function renderSheet(item: LinkedItem = ZYRTEC, over: Partial<Parameters<typeof LinkedItemSheet>[0]> = {}) {
  const props = { item, visitId: 'v-sep-16', onClose: jest.fn(), onChanged: jest.fn(), onOpenItem: jest.fn(), ...over };
  const view = render(<LinkedItemSheet {...props} />);
  return { props, view };
}

const snack = () => useSnackbarStore.getState();
let alert: jest.SpyInstance;

beforeEach(() => {
  jest.useFakeTimers();
  for (const m of [mockTargets, mockMove, mockTakeOff, mockUndo, mockPushMeds, mockPushTrials]) m.mockReset();
  mockPushMeds.mockResolvedValue(undefined);
  mockPushTrials.mockResolvedValue(undefined);
  (focusAccessibility as jest.Mock).mockClear();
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

/** The snackbar waits for the sheet to dismiss before it shows. */
async function afterDismiss() {
  await waitFor(() => {
    jest.advanceTimersByTime(400);
    expect(snack().visible).toBe(true);
  });
}

describe('LinkedItemSheet', () => {
  it('is one Modal that declares itself modal and says the item itself is left as it is', () => {
    const { view } = renderSheet(TRIAL);
    expect(view.UNSAFE_queryAllByType(Modal)).toHaveLength(1);
    expect(screen.getByTestId('linked-item-sheet').props.accessibilityViewIsModal).toBe(true);
    expect(screen.getByText('Tied to this visit. Changing that leaves the trial itself as it is.')).toBeTruthy();
    expect(screen.getByText('Open the trial')).toBeTruthy();
  });

  it('Open the medication goes to the course; with no page to open the row is absent', () => {
    const { props } = renderSheet(ZYRTEC);
    fireEvent.press(screen.getByTestId('linked-item-open'));
    expect(props.onOpenItem).toHaveBeenCalledTimes(1);
    screen.unmount();
    renderSheet(ZYRTEC, { onOpenItem: null });
    expect(screen.queryByTestId('linked-item-open')).toBeNull();
  });

  describe('Take off this visit (CV-05.2)', () => {
    it('acts at once with no confirm, closes, and offers Undo under "Off this visit · {item}"', async () => {
      mockTakeOff.mockResolvedValue(true);
      const { props } = renderSheet(TRIAL);

      fireEvent.press(screen.getByTestId('linked-item-take-off'));

      await waitFor(() => expect(props.onClose).toHaveBeenCalledTimes(1));
      expect(mockTakeOff).toHaveBeenCalledTimes(1);
      expect(mockTakeOff).toHaveBeenCalledWith('trial', 't-rc', 'v-sep-16');
      expect(alert).not.toHaveBeenCalled();
      expect(mockPushTrials).toHaveBeenCalledTimes(1);
      expect(props.onChanged).toHaveBeenCalledTimes(1);
      await afterDismiss();
      expect(snack().payload).toMatchObject({
        message: 'Off this visit · Royal Canin Selected Protein PR, Dry', actionLabel: 'Undo',
      });
    });

    it('Undo puts the same link back, pushes it, and the page re-reads', async () => {
      mockTakeOff.mockResolvedValue(true);
      mockUndo.mockResolvedValue(true);
      const { props } = renderSheet(ZYRTEC);
      fireEvent.press(screen.getByTestId('linked-item-take-off'));
      await afterDismiss();

      snack().runAction();

      await waitFor(() => expect(props.onChanged).toHaveBeenCalledTimes(2));
      expect(mockUndo).toHaveBeenCalledTimes(1);
      expect(mockUndo).toHaveBeenCalledWith('course', 'm-zyrtec', 'v-sep-16', null);
      expect(mockPushMeds).toHaveBeenCalledTimes(2);
    });

    it('an Undo that could not put it back says so, and pushes nothing for it', async () => {
      mockTakeOff.mockResolvedValue(true);
      mockUndo.mockResolvedValue(false);
      renderSheet(ZYRTEC);
      fireEvent.press(screen.getByTestId('linked-item-take-off'));
      await afterDismiss();
      snack().runAction();
      await waitFor(() =>
        expect(snack().payload?.message).toBe('Zyrtec could not go back on this visit. Add it again from the visit.'));
      expect(mockPushMeds).toHaveBeenCalledTimes(1);
    });

    it('an item already off this visit gets no Undo: there is nothing to put back', async () => {
      mockTakeOff.mockResolvedValue(false);
      const { props } = renderSheet(ZYRTEC);
      fireEvent.press(screen.getByTestId('linked-item-take-off'));
      await afterDismiss();
      expect(snack().payload).toEqual({ message: 'Zyrtec was already off this visit.' });
      expect(mockPushMeds).not.toHaveBeenCalled();
      expect(props.onChanged).toHaveBeenCalledTimes(1);
    });

    it('a failed write is said, the sheet stays, and no Undo is offered', async () => {
      mockTakeOff.mockRejectedValue(new Error('disk'));
      const { props } = renderSheet(ZYRTEC);
      fireEvent.press(screen.getByTestId('linked-item-take-off'));
      await waitFor(() => expect(alert).toHaveBeenCalledWith('That didn’t save', 'Nothing changed. Try that again in a moment.'));
      expect(props.onClose).not.toHaveBeenCalled();
      expect(snack().visible).toBe(false);
    });

    it('a double press takes it off once', async () => {
      mockTakeOff.mockResolvedValue(true);
      const { props } = renderSheet(ZYRTEC);
      fireEvent.press(screen.getByTestId('linked-item-take-off'));
      fireEvent.press(screen.getByTestId('linked-item-take-off'));
      await waitFor(() => expect(props.onClose).toHaveBeenCalled());
      expect(mockTakeOff).toHaveBeenCalledTimes(1);
    });

    it('says for VoiceOver what the take off leaves alone', () => {
      renderSheet(TRIAL);
      expect(screen.getByTestId('linked-item-take-off').props.accessibilityLabel).toBe(
        'Take Royal Canin Selected Protein PR, Dry off this visit. The trial stays on the record as it is.',
      );
    });
  });

  describe('Move to another visit (CV-05.3)', () => {
    it('swaps the picker in INSIDE the same Modal and lists only the visits it was given', async () => {
      mockTargets.mockResolvedValue(TARGETS);
      const { view } = renderSheet(ZYRTEC);
      act(() => {
        jest.runOnlyPendingTimers();
      });
      expect(focusAccessibility).toHaveBeenCalledTimes(1);
      fireEvent.press(screen.getByTestId('linked-item-move'));
      await waitFor(() => expect(screen.getByTestId('visit-picker-option-v-nov-14')).toBeTruthy());
      expect(view.UNSAFE_queryAllByType(Modal)).toHaveLength(1);
      expect(mockTargets).toHaveBeenCalledWith('course', 'm-zyrtec', 'v-sep-16');
      expect(screen.getByText('Move Zyrtec')).toBeTruthy();
      expect(screen.queryByTestId('linked-item-take-off')).toBeNull();
      // Focus goes to the title again when the content swaps.
      act(() => {
        jest.runOnlyPendingTimers();
      });
      expect(focusAccessibility).toHaveBeenCalledTimes(2);
    });

    it('a pick writes one move, pushes, closes, and says where it went with no Undo', async () => {
      mockTargets.mockResolvedValue(TARGETS);
      mockMove.mockResolvedValue(undefined);
      const { props } = renderSheet(ZYRTEC);
      fireEvent.press(screen.getByTestId('linked-item-move'));
      await waitFor(() => expect(screen.getByTestId('visit-picker-option-v-nov-14')).toBeTruthy());

      fireEvent.press(screen.getByTestId('visit-picker-option-v-nov-14'));

      await waitFor(() => expect(props.onClose).toHaveBeenCalledTimes(1));
      expect(mockMove).toHaveBeenCalledTimes(1);
      expect(mockMove).toHaveBeenCalledWith('course', 'm-zyrtec', 'v-sep-16', 'v-nov-14');
      expect(mockPushMeds).toHaveBeenCalledTimes(1);
      expect(props.onChanged).toHaveBeenCalledTimes(1);
      await afterDismiss();
      expect(snack().payload).toEqual({ message: 'Moved to Nov 14 · Zyrtec' });
    });

    it('a REFUSED move writes nothing, stays open and re-reads the visits', async () => {
      mockTargets.mockResolvedValueOnce(TARGETS).mockResolvedValue([TARGETS[1]]);
      mockMove.mockRejectedValue(new VisitClaimRefused('stale'));
      const { props } = renderSheet(ZYRTEC);
      fireEvent.press(screen.getByTestId('linked-item-move'));
      await waitFor(() => expect(screen.getByTestId('visit-picker-option-v-nov-14')).toBeTruthy());
      fireEvent.press(screen.getByTestId('visit-picker-option-v-nov-14'));
      await waitFor(() => expect(screen.queryByTestId('visit-picker-option-v-nov-14')).toBeNull());
      expect(screen.getByTestId('visit-picker-option-v-jul-16')).toBeTruthy();
      expect(props.onClose).not.toHaveBeenCalled();
      expect(mockPushMeds).not.toHaveBeenCalled();
      expect(alert).not.toHaveBeenCalled();
    });

    it('with no visit the rule allows, it says so', async () => {
      mockTargets.mockResolvedValue([]);
      renderSheet(TRIAL);
      fireEvent.press(screen.getByTestId('linked-item-move'));
      await waitFor(() => expect(screen.getByText('No other visit fits when this trial began.')).toBeTruthy());
    });

    it('a failed read of the visits says so and can be retried', async () => {
      mockTargets.mockRejectedValueOnce(new Error('disk')).mockResolvedValue(TARGETS);
      renderSheet(ZYRTEC);
      fireEvent.press(screen.getByTestId('linked-item-move'));
      await waitFor(() => expect(screen.getByTestId('visit-picker-failed')).toBeTruthy());
      fireEvent.press(screen.getByTestId('visit-picker-retry'));
      await waitFor(() => expect(screen.getByTestId('visit-picker-option-v-nov-14')).toBeTruthy());
    });

    it('Back returns to the menu without writing', async () => {
      mockTargets.mockResolvedValue(TARGETS);
      renderSheet(ZYRTEC);
      fireEvent.press(screen.getByTestId('linked-item-move'));
      await waitFor(() => expect(screen.getByTestId('visit-picker-back')).toBeTruthy());
      fireEvent.press(screen.getByTestId('visit-picker-back'));
      expect(screen.getByTestId('linked-item-take-off')).toBeTruthy();
      expect(mockMove).not.toHaveBeenCalled();
    });
  });
});
