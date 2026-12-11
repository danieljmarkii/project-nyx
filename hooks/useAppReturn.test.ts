// CUL-2952: the switch back to `active` is what a page re-reads on. Staged with the same
// AppState stand-in as `useAppActive.test.ts`.
import { renderHook, act } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { useAppReturn } from './useAppReturn';

type Listener = (next: string) => void;

function stageAppState(initial: string) {
  const listeners = new Set<Listener>();
  const state = AppState as unknown as { currentState: string };
  state.currentState = initial;
  jest.spyOn(AppState, 'addEventListener').mockImplementation(((_type: string, cb: Listener) => {
    listeners.add(cb);
    return { remove: () => listeners.delete(cb) };
  }) as never);
  return {
    emit(next: string) {
      state.currentState = next;
      listeners.forEach((l) => l(next));
    },
  };
}

afterEach(() => {
  jest.restoreAllMocks();
  (AppState as unknown as { currentState: string }).currentState = 'active';
});

describe('useAppReturn', () => {
  it('does not fire on mount: the first read is the page’s own', () => {
    stageAppState('active');
    const onReturn = jest.fn();
    renderHook(() => useAppReturn(onReturn));
    expect(onReturn).not.toHaveBeenCalled();
  });

  it('fires once on each return from the background, and never on the way out', () => {
    const stage = stageAppState('active');
    const onReturn = jest.fn();
    renderHook(() => useAppReturn(onReturn));
    act(() => stage.emit('inactive'));
    act(() => stage.emit('background'));
    expect(onReturn).not.toHaveBeenCalled();
    act(() => stage.emit('active'));
    expect(onReturn).toHaveBeenCalledTimes(1);
    act(() => stage.emit('background'));
    act(() => stage.emit('active'));
    expect(onReturn).toHaveBeenCalledTimes(2);
  });

  it('out and straight back inside one render batch is still a return', () => {
    const stage = stageAppState('active');
    const onReturn = jest.fn();
    renderHook(() => useAppReturn(onReturn));
    act(() => {
      stage.emit('inactive');
      stage.emit('active');
    });
    expect(onReturn).toHaveBeenCalledTimes(1);
  });

  it('a cold launch through inactive counts once, when the OS reaches active', () => {
    const stage = stageAppState('inactive');
    const onReturn = jest.fn();
    renderHook(() => useAppReturn(onReturn));
    act(() => stage.emit('active'));
    expect(onReturn).toHaveBeenCalledTimes(1);
  });

  it('unsubscribes on unmount', () => {
    const stage = stageAppState('active');
    const onReturn = jest.fn();
    const { unmount } = renderHook(() => useAppReturn(onReturn));
    unmount();
    act(() => stage.emit('background'));
    act(() => stage.emit('active'));
    expect(onReturn).not.toHaveBeenCalled();
  });

  it('runs the callback of the latest render', () => {
    const stage = stageAppState('active');
    const first = jest.fn();
    const second = jest.fn();
    const { rerender } = renderHook(({ cb }: { cb: () => void }) => useAppReturn(cb), { initialProps: { cb: first } });
    rerender({ cb: second });
    act(() => stage.emit('background'));
    act(() => stage.emit('active'));
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });
});
