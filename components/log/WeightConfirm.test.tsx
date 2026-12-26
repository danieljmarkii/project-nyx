// The weight stage of the log sheet: weight log spec §2, §7 criteria 6, 8, 10 and 11
// (CUL-3352). The save and the readers are stubbed at their edges; what they write and read
// is lib/weightLog.test.ts's and lib/vetVisitsStrip.test.ts's.

jest.mock('../../lib/supabase', () => ({ supabase: {} }));
jest.mock('../../lib/sync', () => ({ syncPendingEvents: jest.fn(), syncPendingWeightChecks: jest.fn() }));
jest.mock('../../hooks/useReducedMotion', () => ({ useReducedMotion: () => true }));
let mockAppActive = true;
jest.mock('../../hooks/useAppActive', () => ({ useAppActive: () => mockAppActive }));
const mockSave = jest.fn();
jest.mock('../../lib/weightLog', () => ({ saveWeight: (...a: unknown[]) => mockSave(...a) }));
const mockLast = jest.fn();
jest.mock('../../lib/weight', () => ({
  ...jest.requireActual('../../lib/weight'),
  getLatestWeighing: (...a: unknown[]) => mockLast(...a),
}));
const mockVisit = jest.fn();
jest.mock('../../lib/vetVisits', () => ({
  ...jest.requireActual('../../lib/vetVisits'),
  readTodayVisitTime: (...a: unknown[]) => mockVisit(...a),
}));
jest.mock('@react-native-community/datetimepicker', () => {
  const { View } = require('react-native');
  return { __esModule: true, default: (props: Record<string, unknown>) => <View {...props} testID="wheel" /> };
});

import { act, fireEvent, render, within } from '@testing-library/react-native';
import { AccessibilityInfo, Alert, Modal, StyleSheet, Text } from 'react-native';
import { WeightConfirm } from './WeightConfirm';
import { WEIGHT_SETTLE_MS } from '../../hooks/useWeightHint';
import { usePetStore } from '../../store/petStore';
import { FILTER_CHIP_HITSLOP, FILTER_CHIP_MIN_HEIGHT } from '../ui/FilterChip';

const NOW = new Date(2026, 10, 14, 21, 41);
const VISIT = new Date(2026, 10, 14, 10, 30);
const NOV_1 = new Date(2026, 10, 1, 9, 0);
const hidden = { includeHiddenElements: true };

const onSaved = jest.fn();
const onClose = jest.fn();
const onDraftChange = jest.fn();

type View = ReturnType<typeof render>;
const ui = (beat?: React.ReactNode) => (
  <WeightConfirm petId="nyx" petName="Nyx" onClose={onClose} onSaved={onSaved} onDraftChange={onDraftChange} beat={beat} />
);
async function open(): Promise<View> {
  const view = render(ui());
  await act(async () => {});
  return view;
}
const field = (v: View) => v.getByLabelText('Weight in pounds');
const type = (v: View, text: string) => fireEvent.changeText(field(v), text);
const bar = (v: View) => v.getByTestId('confirm-log-it', hidden);
const barText = (v: View) => within(bar(v)).getAllByText(/./, hidden)[0].props.children as string;
const when = (v: View) => v.getByTestId('weight-when-text').props.children as string;
const logIt = async (v: View) => { await act(async () => { fireEvent.press(bar(v)); }); };

beforeEach(() => {
  jest.useFakeTimers({ now: NOW });
  jest.clearAllMocks();
  mockAppActive = true;
  mockLast.mockReset().mockResolvedValue({ weightKg: 3.67, occurredAt: NOV_1.toISOString() });
  mockVisit.mockReset().mockResolvedValue(null);
  mockSave.mockReset().mockImplementation(async (input: { petId: string; weightKg: number; occurredAt: Date }) => ({
    eventId: 'w1', petId: input.petId, weightKg: input.weightKg, occurredAtIso: input.occurredAt.toISOString(), previousSnapshotKg: 3.67,
  }));
  usePetStore.setState({ pets: [{ id: 'nyx', name: 'Nyx', weight_kg: 3.67 }] as never, activePet: null });
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('what it opens on', () => {
  it('names the pet, starts empty with the pad up and the last weight under it, and can’t save', async () => {
    const v = await open();
    expect(v.getByText('Nyx’s weight')).toBeTruthy();
    expect(field(v).props.value).toBe('');
    expect(field(v).props.autoFocus).toBe(true);
    expect(v.getByText('Last: 8.1 lb on Nov 1')).toBeTruthy();
    expect(when(v)).toMatch(/^Now, 0?9:41/);
    // Off, and the label is the reason (C-7).
    expect(v.getByLabelText('Type the number').props.accessibilityState).toMatchObject({ disabled: true });
    await logIt(v);
    expect(mockSave).not.toHaveBeenCalled();
    expect(v.queryByPlaceholderText(/note/i)).toBeNull();
  });

  it('says nothing about a first weigh-in while the read has not answered', async () => {
    mockLast.mockReturnValue(new Promise(() => {}));
    const v = await open();
    expect(v.queryByText(/first weigh-in|Last:|profile/)).toBeNull();
  });

  it('the bar says the number that will be stored and its day, and asks about one it can’t store', async () => {
    const v = await open();
    type(v, '8');
    expect(barText(v)).toMatch(/^8\.0 lb · today, 0?9:41/);
    for (const starting of ['0', '0.', '']) { type(v, starting); expect(barText(v)).toBe('Type the number'); }
    for (const refused of ['801', '8,125']) {
      type(v, refused);
      expect(barText(v)).toBe('Check the number');
      expect(bar(v).props.accessibilityState).toMatchObject({ disabled: true });
    }
  });
});

describe('the far off line (criterion 8)', () => {
  it('shows at 81 and 0.8 against 8.1, is said once, and Log it stays on', async () => {
    const say = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => {});
    const v = await open();
    type(v, '81');
    expect(v.getByText(/^That’s a long way from 8\.1 lb on Nov 1\./)).toBeTruthy();
    type(v, '81.5');
    expect(say).toHaveBeenCalledTimes(1);
    expect(bar(v).props.accessibilityState?.disabled).toBeFalsy();
    type(v, '0.8');
    expect(v.getByText(/^That’s a long way/)).toBeTruthy();
    await logIt(v);
    expect(mockSave).toHaveBeenCalledTimes(1);
  });

  it('not at the 8 on the way to 80.5, unless the typing rests there', async () => {
    mockLast.mockResolvedValue({ weightKg: 36.51, occurredAt: NOV_1.toISOString() });
    const v = await open();
    for (const step of ['8', '80', '80.', '80.5']) {
      type(v, step);
      act(() => { jest.advanceTimersByTime(WEIGHT_SETTLE_MS - 100); });
      expect(v.queryByText(/long way/)).toBeNull();
    }
    type(v, '8');
    act(() => { jest.advanceTimersByTime(WEIGHT_SETTLE_MS); });
    expect(v.getByText(/long way from 80\.5 lb/)).toBeTruthy();
    type(v, '80');
    expect(v.queryByText(/long way/)).toBeNull();
  });
});

describe('when', () => {
  it('Change swaps the pad for the wheel in this sheet, never a second modal, and back', async () => {
    const v = await open();
    expect(v.queryByTestId('wheel')).toBeNull();
    fireEvent.press(v.getByText('Change'));
    expect(v.getByTestId('wheel').props.maximumDate.getTime()).toBe(NOW.getTime());
    expect(v.UNSAFE_queryAllByType(Modal)).toHaveLength(0);
    fireEvent.press(v.getByText('Done'));
    expect(v.queryByTestId('wheel')).toBeNull();
    fireEvent.press(v.getByText('Change'));
    fireEvent(field(v), 'focus');
    expect(v.queryByTestId('wheel')).toBeNull();
  });

  it('a chosen day is the owner’s, never later than now; a peek changes nothing', async () => {
    const v = await open();
    type(v, '9.7');
    fireEvent.press(v.getByText('Change'));
    fireEvent(v.getByTestId('wheel'), 'change', {}, new Date(NOW));
    expect(when(v)).toMatch(/^Now, /);
    fireEvent(v.getByTestId('wheel'), 'change', {}, new Date(2026, 5, 15, 9, 0));
    expect(when(v)).toMatch(/^Jun 15, 0?9:00/);
    fireEvent(v.getByTestId('wheel'), 'change', {}, new Date(2026, 11, 25));
    expect(when(v)).toMatch(/^Today, 0?9:41/);
    await logIt(v);
    expect(mockSave.mock.calls[0][0].occurredAt.getTime()).toBe(NOW.getTime());
    expect(mockSave.mock.calls[0][0].occurredAtSource).toBe('manual');
  });

  it('left open and come back to, the app’s own guess moves on; a chosen time stays', async () => {
    const v = await open();
    const away = async (minutes: number) => {
      mockAppActive = false;
      v.rerender(ui());
      jest.setSystemTime(new Date(Date.now() + minutes * 60_000));
      mockAppActive = true;
      await act(async () => { v.rerender(ui()); });
    };
    await away(20);
    expect(when(v)).toMatch(/^Now, 10:01/);
    fireEvent.press(v.getByText('Change'));
    fireEvent(v.getByTestId('wheel'), 'change', {}, VISIT);
    await away(20);
    expect(when(v)).toMatch(/^Today, 10:30/);
  });
});

describe('At the vet (criterion 6)', () => {
  it('absent with no booking to offer', async () => {
    const v = await open();
    expect(mockVisit).toHaveBeenCalledWith('nyx');
    expect(v.queryByText(/^At the vet/)).toBeNull();
    expect(v.queryByText('Now')).toBeNull();
  });

  it('sets the booking’s time and nothing else, and Now takes it back', async () => {
    mockVisit.mockResolvedValue(VISIT);
    const v = await open();
    type(v, '8.1');
    fireEvent.press(v.getByText(/^At the vet, 10:30/));
    expect(when(v)).toMatch(/^Today, 10:30/);
    fireEvent.press(v.getByText('Now'));
    expect(when(v)).toMatch(/^Now, 0?9:41/);
    fireEvent.press(v.getByText(/^At the vet, 10:30/));
    await logIt(v);
    expect(mockSave).toHaveBeenCalledWith({ petId: 'nyx', weightKg: 3.67, occurredAt: VISIT, occurredAtSource: 'manual' });
  });

  it('goes when the owner picks another day', async () => {
    mockVisit.mockResolvedValue(VISIT);
    const v = await open();
    fireEvent.press(v.getByText('Change'));
    fireEvent(v.getByTestId('wheel'), 'change', {}, new Date(2026, 10, 12, 9, 0));
    expect(v.queryByText(/^At the vet/)).toBeNull();
  });
});

describe('the save', () => {
  it('a double tap writes one reading (criterion 10)', async () => {
    const v = await open();
    type(v, '8.1');
    await act(async () => { fireEvent.press(bar(v)); fireEvent.press(bar(v)); });
    await logIt(v);
    expect(mockSave).toHaveBeenCalledTimes(1);
    expect(onSaved).toHaveBeenCalledTimes(1);
  });

  it('saved: the check, the sentence held still, the time row gone, the beat under it', async () => {
    const v = await open();
    type(v, '8.1');
    const said = barText(v);
    await logIt(v);
    jest.setSystemTime(new Date(2026, 10, 15, 0, 1));
    v.rerender(ui(<Text>beat</Text>));
    expect(v.getByTestId('log-it-check', hidden)).toBeTruthy();
    expect(barText(v)).toBe(said);
    expect(v.queryByTestId('weight-when')).toBeNull();
    expect(field(v).props.editable).toBe(false);
    expect(v.getByText('beat')).toBeTruthy();
    // No gold for a weight, whatever it is.
    expect(v.queryByTestId('log-it-glow', hidden)).toBeNull();
  });

  it('a failed save keeps the number and the time, says so, and the next tap works', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
    mockSave.mockRejectedValueOnce(new Error('disk full'));
    const v = await open();
    type(v, '8.1');
    fireEvent.press(v.getByText('Change'));
    fireEvent(v.getByTestId('wheel'), 'change', {}, VISIT);
    await logIt(v);
    expect(alert).toHaveBeenCalledWith("Couldn't save that", expect.any(String));
    expect(field(v).props.value).toBe('8.1');
    expect(when(v)).toMatch(/^Today, 10:30/);
    expect(v.queryByTestId('log-it-check', hidden)).toBeNull();
    await logIt(v);
    expect(onSaved).toHaveBeenCalledTimes(1);
  });

  it('says it is saving while the write is in flight, so the sheet offers no discard', async () => {
    mockSave.mockReturnValue(new Promise(() => {}));
    const v = await open();
    type(v, '8.1');
    await logIt(v);
    expect(onDraftChange).toHaveBeenLastCalledWith(expect.objectContaining({ saving: true }));
  });

  it('reports the number and the time to the discard guard', async () => {
    const v = await open();
    expect(onDraftChange).toHaveBeenLastCalledWith({ hasPhoto: false, hasNote: false, timeTouched: false, hasNumber: false, saving: false });
    type(v, '8');
    expect(onDraftChange).toHaveBeenLastCalledWith(expect.objectContaining({ hasNumber: true, timeTouched: false }));
    type(v, '');
    expect(onDraftChange).toHaveBeenLastCalledWith(expect.objectContaining({ hasNumber: false }));
  });
});

// Criterion 11 as far as jest reaches it: what lets the layout hold. The measured half, at
// 320pt and the largest text, is in the PR.
describe('reachable at any size (criterion 11)', () => {
  const flat = (node: { props: { style?: unknown } }) => StyleSheet.flatten(node.props.style as never) as Record<string, unknown>;

  it('every target is 44pt, and the chips’ reach stays inside the gap above them', async () => {
    mockVisit.mockResolvedValue(VISIT);
    const v = await open();
    for (const label of ['Close', 'Change the time']) {
      expect(flat(v.getByLabelText(label)).minHeight ?? flat(v.getByLabelText(label)).height).toBeGreaterThanOrEqual(44);
    }
    expect(flat(bar(v)).minHeight).toBeGreaterThanOrEqual(44);
    expect(flat(v.getByTestId('number-field-row')).minHeight).toBeGreaterThanOrEqual(44);
    expect(FILTER_CHIP_MIN_HEIGHT + FILTER_CHIP_HITSLOP.top + FILTER_CHIP_HITSLOP.bottom).toBeGreaterThanOrEqual(44);
    expect(flat(v.getByTestId('weight-when')).gap as number).toBeGreaterThanOrEqual(FILTER_CHIP_HITSLOP.top);
  });

  it('gives height up to the keyboard at both levels, with the number, the time and the save all in the scroll', async () => {
    const v = await open();
    expect(flat(v.getByTestId('weight-confirm')).flexShrink).toBe(1);
    const scroll = v.getByTestId('weight-scroll');
    expect(flat(scroll).flexShrink).toBe(1);
    expect(within(scroll).getByLabelText('Weight in pounds')).toBeTruthy();
    expect(within(scroll).getByTestId('weight-when')).toBeTruthy();
    expect(within(scroll).getByTestId('confirm-log-it')).toBeTruthy();
  });
});
