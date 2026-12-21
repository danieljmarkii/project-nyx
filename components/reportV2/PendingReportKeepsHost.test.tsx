// CUL-3281: the keep-miss notice's host records when the notice is up, so the meal record's trial
// heads-up reveal can count it as covering the line's foot. Up while a notice shows, down when it
// is dismissed and when the host leaves.

let mockNotice: { title: string; body: string; misses: readonly never[] } | null = null;
jest.mock('../../hooks/usePendingReportKeeps', () => ({
  usePendingReportKeeps: () => ({ notice: mockNotice, dismiss: jest.fn() }),
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

import { act, render } from '@testing-library/react-native';
import { KEEP_MISS_FADE_OUT_MS, PendingReportKeepsHost } from './PendingReportKeepsHost';
import { useKeepMissNoticeStore } from '../../store/keepMissNoticeStore';

const NOTICE = { title: 'A report copy wasn’t saved', body: 'Body.', misses: [] as const };

beforeEach(() => {
  mockNotice = null;
  useKeepMissNoticeStore.setState({ up: false });
});

it('no notice: the store reads down', () => {
  render(<PendingReportKeepsHost />);
  expect(useKeepMissNoticeStore.getState().up).toBe(false);
});

it('a notice up: the store reads up; dismissed: up through the fade-out, then down', () => {
  jest.useFakeTimers();
  try {
    const v = render(<PendingReportKeepsHost />);
    mockNotice = NOTICE;
    v.rerender(<PendingReportKeepsHost />);
    expect(useKeepMissNoticeStore.getState().up).toBe(true);
    mockNotice = null;
    v.rerender(<PendingReportKeepsHost />);
    // The card is still fading over the foot.
    act(() => { jest.advanceTimersByTime(KEEP_MISS_FADE_OUT_MS - 1); });
    expect(useKeepMissNoticeStore.getState().up).toBe(true);
    act(() => { jest.advanceTimersByTime(1); });
    expect(useKeepMissNoticeStore.getState().up).toBe(false);
  } finally {
    jest.useRealTimers();
  }
});

it('a notice back inside the fade-out stays up without a gap', () => {
  jest.useFakeTimers();
  try {
    mockNotice = NOTICE;
    const v = render(<PendingReportKeepsHost />);
    mockNotice = null;
    v.rerender(<PendingReportKeepsHost />);
    mockNotice = NOTICE;
    v.rerender(<PendingReportKeepsHost />);
    act(() => { jest.advanceTimersByTime(KEEP_MISS_FADE_OUT_MS * 2); });
    expect(useKeepMissNoticeStore.getState().up).toBe(true);
  } finally {
    jest.useRealTimers();
  }
});

it('the host leaving with a notice up clears it', () => {
  mockNotice = NOTICE;
  const v = render(<PendingReportKeepsHost />);
  expect(useKeepMissNoticeStore.getState().up).toBe(true);
  v.unmount();
  expect(useKeepMissNoticeStore.getState().up).toBe(false);
});
