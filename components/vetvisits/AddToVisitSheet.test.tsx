import { AccessibilityInfo, Alert, Modal } from 'react-native';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { owningTouchable } from '../../testUtils/tree';
import { withFloorSpies } from '../../testUtils/floorSpeechSpies';
import type { AttachCandidate } from '../../lib/vetVisits';

// CUL-2821 (CV-05.1, CV-05.8): *Add to this visit*. The rule and the writers are proven
// against a real database in `lib/visitLinkWrites.test.ts`; this pins what the sheet does
// with their answers: every item listed with its reason, one control only where the visit
// may claim it, and the three states under "has rows".

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('../../hooks/useLayoutClass', () => ({ useSheetCap: () => null, useSheetMaxHeight: () => null }));
jest.mock('../../lib/a11yFocus', () => { const f = jest.fn(() => true); return { focusAccessibility: f, focusAccessibilityOnTap: f, cancelDeferredFocus: jest.fn() }; });

const mockRead = jest.fn();
const mockAttach = jest.fn();
jest.mock('../../lib/vetVisits', () => {
  class VisitClaimRefused extends Error {}
  return {
    VisitClaimRefused,
    readAttachCandidates: (...a: unknown[]) => mockRead(...a),
    attachToVisit: (...a: unknown[]) => mockAttach(...a),
  };
});
const mockPush = jest.fn();
jest.mock('../../lib/visitLinkActions', () => ({ pushLinkWrite: (...a: unknown[]) => mockPush(...a) }));

import { focusAccessibility } from '../../lib/a11yFocus';
import { VisitClaimRefused } from '../../lib/vetVisits';
import { AddToVisitSheet } from './AddToVisitSheet';

const allowed = (id: string, title: string, line: string, kind: 'course' | 'trial' = 'course'): AttachCandidate => ({
  kind, id, title, line, verdict: { allowed: true, how: 'running_on', startedOn: '2026-08-30' },
});
const refused = (id: string, title: string, line: string): AttachCandidate => ({
  kind: 'course', id, title, line, verdict: { allowed: false, reason: 'on_other_visit', otherDay: '2026-07-16' },
});

const SEP_16: AttachCandidate[] = [
  allowed('m-pred', 'Prednisolone', 'Started Sep 16, the day of this visit'),
  allowed('m-zyrtec', 'Zyrtec', 'Started Aug 30 · running on Sep 16'),
  refused('m-cerenia', 'Cerenia', 'Started Nov 20, after the Nov 14 visit'),
  refused('m-motozol', 'Motozol', 'On the Jul 16 visit'),
];

function ready(candidates: AttachCandidate[]) {
  return { petId: 'pet-nyx', visitDay: '2026-09-16', candidates };
}

function renderSheet(over: Partial<Parameters<typeof AddToVisitSheet>[0]> = {}) {
  const props = { visitId: 'v-sep-16', petName: 'Nyx', onClose: jest.fn(), onChanged: jest.fn(), ...over };
  const view = render(<AddToVisitSheet {...props} />);
  return { props, view };
}

let announce: jest.SpyInstance;
let alert: jest.SpyInstance;

beforeEach(() => {
  mockRead.mockReset();
  mockAttach.mockReset();
  mockPush.mockReset();
  (focusAccessibility as jest.Mock).mockClear();
  announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => undefined);
  alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  // A spy on a React Native module object can outlive `restoreAllMocks`; its calls must not.
  announce.mockClear();
  alert.mockClear();
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => jest.restoreAllMocks());

describe('AddToVisitSheet', () => {
  it('is exactly one Modal, declares itself modal, and moves focus to its title', async () => {
    jest.useFakeTimers();
    mockRead.mockResolvedValue(ready(SEP_16));
    const { view } = renderSheet();
    await act(async () => {
      jest.runOnlyPendingTimers();
    });
    expect(view.UNSAFE_queryAllByType(Modal)).toHaveLength(1);
    expect(screen.getByTestId('add-to-visit-sheet').props.accessibilityViewIsModal).toBe(true);
    expect(focusAccessibility).toHaveBeenCalled();
    jest.useRealTimers();
  });

  it('lists every item with its reason: Attach only where the visit may claim it', async () => {
    mockRead.mockResolvedValue(ready(SEP_16));
    renderSheet();
    await waitFor(() => expect(screen.getByText('Prednisolone')).toBeTruthy());
    expect(mockRead).toHaveBeenCalledWith('v-sep-16');
    expect(screen.getByText('Already on Nyx’s record')).toBeTruthy();
    expect(screen.getByTestId('attach-row-m-pred-attach')).toBeTruthy();
    expect(screen.getByTestId('attach-row-m-zyrtec-attach')).toBeTruthy();
    // Listed, with the reason, and no control.
    expect(screen.getByText('Started Nov 20, after the Nov 14 visit')).toBeTruthy();
    expect(screen.getByText('On the Jul 16 visit')).toBeTruthy();
    expect(screen.queryByTestId('attach-row-m-cerenia-attach')).toBeNull();
    expect(owningTouchable(screen.getByText('Cerenia'))).toBeNull();
    expect(owningTouchable(screen.getByText('Motozol'))).toBeNull();
    expect(screen.queryByTestId('add-to-visit-empty')).toBeNull();
  });

  it('Attach writes the link, pushes it, tells the page, and re-reads the list', async () => {
    mockRead.mockResolvedValueOnce(ready(SEP_16)).mockResolvedValue(ready(SEP_16.filter((c) => c.id !== 'm-zyrtec')));
    mockAttach.mockResolvedValue(undefined);
    const { props } = renderSheet();
    await waitFor(() => expect(screen.getByTestId('attach-row-m-zyrtec-attach')).toBeTruthy());

    fireEvent.press(screen.getByTestId('attach-row-m-zyrtec-attach'));

    await waitFor(() => expect(screen.queryByText('Zyrtec')).toBeNull());
    expect(mockAttach).toHaveBeenCalledTimes(1);
    expect(mockAttach).toHaveBeenCalledWith('course', 'm-zyrtec', 'v-sep-16');
    expect(mockPush).toHaveBeenCalledWith('course');
    expect(props.onChanged).toHaveBeenCalledTimes(1);
    expect(announce).toHaveBeenCalledWith('Zyrtec added to this visit');
    expect(announce).toHaveBeenCalledTimes(1);
    // The sheet stays open: a visit often has more than one thing to add.
    expect(props.onClose).not.toHaveBeenCalled();
  });

  it('a second press while the first is being written writes nothing more', async () => {
    let release: () => void = () => undefined;
    mockRead.mockResolvedValue(ready(SEP_16));
    mockAttach.mockImplementation(() => new Promise<void>((res) => { release = res; }));
    renderSheet();
    await waitFor(() => expect(screen.getByTestId('attach-row-m-zyrtec-attach')).toBeTruthy());
    fireEvent.press(screen.getByTestId('attach-row-m-zyrtec-attach'));
    fireEvent.press(screen.getByTestId('attach-row-m-pred-attach'));
    fireEvent.press(screen.getByTestId('attach-row-m-zyrtec-attach'));
    await act(async () => {
      release();
    });
    // Let the one write finish inside this test, so nothing of it lands in the next.
    await waitFor(() => expect(announce).toHaveBeenCalledTimes(1));
    expect(mockAttach).toHaveBeenCalledTimes(1);
  });

  it('a REFUSED attach writes nothing, pushes nothing, and says the record changed', async () => {
    mockRead.mockResolvedValue(ready(SEP_16));
    mockAttach.mockRejectedValue(new VisitClaimRefused('on_other_visit'));
    const { props } = renderSheet();
    await waitFor(() => expect(screen.getByTestId('attach-row-m-zyrtec-attach')).toBeTruthy());
    fireEvent.press(screen.getByTestId('attach-row-m-zyrtec-attach'));
    await waitFor(() => expect(screen.getByTestId('add-to-visit-changed')).toBeTruthy());
    expect(mockPush).not.toHaveBeenCalled();
    expect(props.onChanged).not.toHaveBeenCalled();
    expect(announce).not.toHaveBeenCalled();
    expect(alert).not.toHaveBeenCalled();
    expect(mockRead).toHaveBeenCalledTimes(2);
  });

  it('a failed write is said, and nothing is claimed', async () => {
    mockRead.mockResolvedValue(ready(SEP_16));
    mockAttach.mockRejectedValue(new Error('disk'));
    const { props } = renderSheet();
    await waitFor(() => expect(screen.getByTestId('attach-row-m-zyrtec-attach')).toBeTruthy());
    fireEvent.press(screen.getByTestId('attach-row-m-zyrtec-attach'));
    await waitFor(() => expect(alert).toHaveBeenCalledWith('That didn’t save', 'Nothing changed. Try that again in a moment.'));
    expect(props.onChanged).not.toHaveBeenCalled();
    expect(mockPush).not.toHaveBeenCalled();
  });

  it('while the read is in flight it shows a skeleton and never the empty line', () => {
    mockRead.mockImplementation(() => new Promise(() => undefined));
    renderSheet();
    // The skeleton is hidden from assistive tech by design, so the query has to ask for it.
    expect(screen.getByTestId('add-to-visit-loading', { includeHiddenElements: true })).toBeTruthy();
    expect(screen.queryByTestId('add-to-visit-empty')).toBeNull();
  });

  it('a failed read says so, offers Try again, and never says "nothing can be added"', async () => {
    mockRead.mockRejectedValueOnce(new Error('disk')).mockResolvedValue(ready(SEP_16));
    renderSheet();
    await waitFor(() => expect(screen.getByTestId('add-to-visit-failed')).toBeTruthy());
    expect(screen.getByText('Nyx’s record could not be read just now.')).toBeTruthy();
    expect(screen.queryByTestId('add-to-visit-empty')).toBeNull();
    fireEvent.press(screen.getByTestId('add-to-visit-retry'));
    await waitFor(() => expect(screen.getByText('Prednisolone')).toBeTruthy());
  });

  it('with nothing on the record it says the empty line (CV-05.8)', async () => {
    mockRead.mockResolvedValue(ready([]));
    renderSheet();
    await waitFor(() => expect(screen.getByText('Nothing on Nyx’s record can be added to this visit.')).toBeTruthy());
  });

  it('with only refused items it says the empty line AND still lists them with their reasons', async () => {
    mockRead.mockResolvedValue(ready(SEP_16.filter((c) => !c.verdict.allowed)));
    renderSheet();
    await waitFor(() => expect(screen.getByTestId('add-to-visit-empty')).toBeTruthy());
    expect(screen.getByText('On the Jul 16 visit')).toBeTruthy();
  });

  it('names the RECORD’s pet in every string it writes', async () => {
    mockRead.mockResolvedValue(ready([]));
    renderSheet({ petName: 'Biscuit', onNewMedication: jest.fn() });
    await waitFor(() => expect(screen.getByText('Nothing on Biscuit’s record can be added to this visit.')).toBeTruthy());
    expect(screen.getByTestId('add-to-visit-new-medication').props.accessibilityLabel).toBe(
      'Start a new medication for Biscuit from this visit',
    );
  });

  it('Something new shows only the doors the page hands it', async () => {
    mockRead.mockResolvedValue(ready(SEP_16));
    const onNewMedication = jest.fn();
    renderSheet({ onNewMedication });
    await waitFor(() => expect(screen.getByText('Something new')).toBeTruthy());
    fireEvent.press(screen.getByTestId('add-to-visit-new-medication'));
    expect(onNewMedication).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('add-to-visit-new-trial')).toBeNull();
  });

  it('with no door handed in, Something new does not render', async () => {
    mockRead.mockResolvedValue(ready(SEP_16));
    renderSheet();
    await waitFor(() => expect(screen.getByText('Prednisolone')).toBeTruthy());
    expect(screen.queryByText('Something new')).toBeNull();
  });

  it('Done and the scrim both close', async () => {
    mockRead.mockResolvedValue(ready(SEP_16));
    const { props } = renderSheet();
    await waitFor(() => expect(screen.getByText('Prednisolone')).toBeTruthy());
    fireEvent.press(screen.getByTestId('add-to-visit-sheet-done'));
    // The scrim sits beside a view that declares itself modal, which hides it from the default query.
    fireEvent.press(screen.getByTestId('add-to-visit-sheet-scrim', { includeHiddenElements: true }));
    expect(props.onClose).toHaveBeenCalledTimes(2);
  });
});

// CUL-3300: the line is spoken after an awaited write, not inside the owner’s press. On iOS, inside a "worth a call" line's window, it queues behind the
// line; past the window, and on Android always, it is today's plain call, word for word.
describe('the added line and a floor line (CUL-3300)', () => {
  const SPOKEN = 'Zyrtec added to this visit';
  it.each([
    ['on iOS, inside a floor line’s window, it queues behind the line', 'ios', 'inside', true],
    ['on iOS, past the window, it is the plain call', 'ios', 'past', false],
    ['on Android, even inside the window, it is the plain call', 'android', 'inside', false],
  ] as const)('%s', async (_name, os, stamp, queues) => {
    await withFloorSpies(os, stamp, async ({ plain, queued }) => {
      mockRead.mockResolvedValueOnce(ready(SEP_16)).mockResolvedValue(ready(SEP_16.filter((c) => c.id !== 'm-zyrtec')));
      mockAttach.mockResolvedValue(undefined);
      renderSheet();
      await waitFor(() => expect(screen.getByTestId('attach-row-m-zyrtec-attach')).toBeTruthy());
      fireEvent.press(screen.getByTestId('attach-row-m-zyrtec-attach'));
      await waitFor(() => expect(screen.queryByText('Zyrtec')).toBeNull());
      expect(queued.mock.calls).toEqual(queues ? [[SPOKEN, { queue: true }]] : []);
      expect(plain.mock.calls).toEqual(queues ? [] : [[SPOKEN]]);
    });
  });
});
