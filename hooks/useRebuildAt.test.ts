// hooks/useRebuildAt.ts — a page left open rebuilds as the clock passes (CUL-2954). The clock
// is pinned (C-29); the boundaries come from the shipped constants.

import { act, renderHook } from '@testing-library/react-native';
import { AppState, type AppStateStatus } from 'react-native';
import { useRebuildAt } from './useRebuildAt';
import { PAST_THE_MARK_MS, VISIT_REBUILD_CEILING_MS } from '../lib/visitClock';

let listeners: ((s: AppStateStatus) => void)[] = [];

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(new Date(2026, 11, 2, 8, 0, 0));
  listeners = [];
  Object.defineProperty(AppState, 'currentState', { value: 'active', configurable: true, writable: true });
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_e, cb) => {
    listeners.push(cb as (s: AppStateStatus) => void);
    return { remove: () => (listeners = listeners.filter((l) => l !== cb)) } as never;
  });
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('useRebuildAt', () => {
  it('fires at the page’s own mark, not before', () => {
    const onDue = jest.fn();
    const mark = Date.now() + 4 * 60_000;
    renderHook(() => useRebuildAt(true, [mark], onDue));
    act(() => jest.advanceTimersByTime(4 * 60_000));
    expect(onDue).not.toHaveBeenCalled();
    act(() => jest.advanceTimersByTime(PAST_THE_MARK_MS));
    expect(onDue).toHaveBeenCalledTimes(1);
  });

  it('with no mark, fires at the ceiling and re-arms after each fire', () => {
    const onDue = jest.fn();
    renderHook(() => useRebuildAt(true, [], onDue));
    act(() => jest.advanceTimersByTime(VISIT_REBUILD_CEILING_MS + PAST_THE_MARK_MS));
    expect(onDue).toHaveBeenCalledTimes(1);
    act(() => jest.advanceTimersByTime(VISIT_REBUILD_CEILING_MS + PAST_THE_MARK_MS));
    expect(onDue).toHaveBeenCalledTimes(2);
  });

  it('arms nothing while the page is not focused', () => {
    const onDue = jest.fn();
    renderHook(() => useRebuildAt(false, [Date.now() + 60_000], onDue));
    act(() => jest.advanceTimersByTime(2 * VISIT_REBUILD_CEILING_MS));
    expect(onDue).not.toHaveBeenCalled();
  });

  it('arms nothing while the app is in the background', () => {
    const onDue = jest.fn();
    renderHook(() => useRebuildAt(true, [], onDue));
    act(() => listeners.forEach((l) => l('background')));
    act(() => jest.advanceTimersByTime(2 * VISIT_REBUILD_CEILING_MS));
    expect(onDue).not.toHaveBeenCalled();
  });
});
