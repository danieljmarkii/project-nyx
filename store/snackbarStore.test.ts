import { resetSnackbarQueue, SNACKBAR_QUEUE_GAP_MS, snackbarEpoch, useSnackbarStore } from './snackbarStore';

// The store owns real timer logic (delayed reveal, auto-hide, runAction
// sequencing), so it gets a fake-timer test rather than a `tests: N/A` exemption.

function reset() {
  resetSnackbarQueue();
  useSnackbarStore.getState().hide();
  useSnackbarStore.setState({ visible: false, payload: null });
}

describe('snackbarStore', () => {
  beforeEach(() => { jest.useFakeTimers(); reset(); });
  afterEach(() => { jest.clearAllTimers(); jest.useRealTimers(); });

  it('reveals immediately (no delay) and auto-hides after the duration, preserving the payload through the fade', () => {
    useSnackbarStore.getState().show({ message: 'Removed X from your library' }, { durationMs: 5000 });
    expect(useSnackbarStore.getState().visible).toBe(true);
    expect(useSnackbarStore.getState().payload?.message).toBe('Removed X from your library');

    jest.advanceTimersByTime(4999);
    expect(useSnackbarStore.getState().visible).toBe(true);
    jest.advanceTimersByTime(1);
    expect(useSnackbarStore.getState().visible).toBe(false);
    // Payload stays mounted through the dismiss fade (component keeps rendering it).
    expect(useSnackbarStore.getState().payload?.message).toBe('Removed X from your library');
  });

  it('honors delayMs — stays hidden until the delay elapses, then reveals', () => {
    useSnackbarStore.getState().show({ message: 'later' }, { delayMs: 300 });
    expect(useSnackbarStore.getState().visible).toBe(false);
    jest.advanceTimersByTime(299);
    expect(useSnackbarStore.getState().visible).toBe(false);
    jest.advanceTimersByTime(1);
    expect(useSnackbarStore.getState().visible).toBe(true);
  });

  it('runAction dismisses first, then fires the action (so an action that re-arms the snackbar wins)', () => {
    const onAction = jest.fn();
    useSnackbarStore.getState().show({ message: 'Undo me', actionLabel: 'Undo', onAction });
    useSnackbarStore.getState().runAction();
    expect(useSnackbarStore.getState().visible).toBe(false);
    expect(onAction).toHaveBeenCalledTimes(1);
  });

  it('runAction is a no-op with no action set', () => {
    useSnackbarStore.getState().show({ message: 'no action' });
    expect(() => useSnackbarStore.getState().runAction()).not.toThrow();
    expect(useSnackbarStore.getState().visible).toBe(false);
  });

  it('a rapid second show cancels the prior auto-hide timer (no cross-race dismiss)', () => {
    useSnackbarStore.getState().show({ message: 'first' }, { durationMs: 5000 });
    jest.advanceTimersByTime(4000);
    useSnackbarStore.getState().show({ message: 'second' }, { durationMs: 5000 });
    // The first timer would have fired at +1000 from here; it must not.
    jest.advanceTimersByTime(1001);
    expect(useSnackbarStore.getState().visible).toBe(true);
    expect(useSnackbarStore.getState().payload?.message).toBe('second');
    // The second's own timer still fires.
    jest.advanceTimersByTime(4000);
    expect(useSnackbarStore.getState().visible).toBe(false);
  });

  // CUL-3257: a line that lands late must never cancel an unrelated line.
  describe('a polite line', () => {
    const msg = () => useSnackbarStore.getState().payload?.message;

    it('reveals at once on a free bar', () => {
      useSnackbarStore.getState().show({ message: 'late' }, { polite: true });
      expect(useSnackbarStore.getState().visible).toBe(true);
      expect(msg()).toBe('late');
    });

    it('never replaces a line that is showing: it waits for it to hide, then reveals', () => {
      useSnackbarStore.getState().show({ message: 'reminders failed' }, { durationMs: 5000 });
      jest.advanceTimersByTime(1000);
      useSnackbarStore.getState().show({ message: 'late' }, { polite: true });
      expect(msg()).toBe('reminders failed');
      // The first line keeps its whole dwell.
      jest.advanceTimersByTime(3999);
      expect(useSnackbarStore.getState().visible).toBe(true);
      expect(msg()).toBe('reminders failed');
      jest.advanceTimersByTime(1);
      expect(useSnackbarStore.getState().visible).toBe(false);
      jest.advanceTimersByTime(SNACKBAR_QUEUE_GAP_MS);
      expect(useSnackbarStore.getState().visible).toBe(true);
      expect(msg()).toBe('late');
    });

    it('never cancels a line still waiting to reveal', () => {
      useSnackbarStore.getState().show({ message: 'reminders failed' }, { delayMs: 300 });
      useSnackbarStore.getState().show({ message: 'late' }, { polite: true });
      expect(useSnackbarStore.getState().visible).toBe(false);
      jest.advanceTimersByTime(300);
      expect(msg()).toBe('reminders failed');
      jest.advanceTimersByTime(5000 + SNACKBAR_QUEUE_GAP_MS);
      expect(msg()).toBe('late');
    });

    it('a polite delay waits, then yields to whatever is up by then', () => {
      useSnackbarStore.getState().show({ message: 'late' }, { polite: true, delayMs: 1000 });
      jest.advanceTimersByTime(500);
      useSnackbarStore.getState().show({ message: 'other' });
      jest.advanceTimersByTime(500);
      expect(msg()).toBe('other');
      jest.advanceTimersByTime(4500 + SNACKBAR_QUEUE_GAP_MS);
      expect(msg()).toBe('late');
    });

    it('a hide empties the queue: nothing that waited follows it (the sign-out teardown)', () => {
      useSnackbarStore.getState().show({ message: 'first' });
      useSnackbarStore.getState().show({ message: 'late' }, { polite: true });
      useSnackbarStore.getState().hide();
      jest.advanceTimersByTime(SNACKBAR_QUEUE_GAP_MS * 3);
      expect(useSnackbarStore.getState().visible).toBe(false);
    });

    it('a line raised before a hide is dropped when it comes due; one raised after shows', () => {
      const before = snackbarEpoch();
      useSnackbarStore.getState().hide();
      useSnackbarStore.getState().show({ message: 'old account' }, { polite: true, epoch: before });
      expect(useSnackbarStore.getState().visible).toBe(false);
      useSnackbarStore.getState().show({ message: 'now' }, { polite: true, epoch: snackbarEpoch() });
      expect(msg()).toBe('now');
    });

    it('a dismissed line (its Undo run) hands the bar to the queue', () => {
      useSnackbarStore.getState().show({ message: 'first', actionLabel: 'Undo', onAction: () => undefined });
      useSnackbarStore.getState().show({ message: 'late' }, { polite: true });
      useSnackbarStore.getState().runAction();
      jest.advanceTimersByTime(SNACKBAR_QUEUE_GAP_MS);
      expect(msg()).toBe('late');
    });

    it('the same words already up or queued are not said twice', () => {
      useSnackbarStore.getState().show({ message: 'first' });
      useSnackbarStore.getState().show({ message: 'late' }, { polite: true });
      useSnackbarStore.getState().show({ message: 'late' }, { polite: true });
      jest.advanceTimersByTime(5000 + SNACKBAR_QUEUE_GAP_MS);
      expect(msg()).toBe('late');
      useSnackbarStore.getState().show({ message: 'late' }, { polite: true });
      jest.advanceTimersByTime(5000);
      expect(useSnackbarStore.getState().visible).toBe(false);
      jest.advanceTimersByTime(SNACKBAR_QUEUE_GAP_MS * 3);
      expect(useSnackbarStore.getState().visible).toBe(false);
    });

    it('the reset drops a polite line still in its delay', () => {
      useSnackbarStore.getState().show({ message: 'late' }, { polite: true, delayMs: 1000 });
      resetSnackbarQueue();
      jest.advanceTimersByTime(2000);
      expect(useSnackbarStore.getState().visible).toBe(false);
    });

    it('a line that yields waits in the queue while its predicate holds, then reveals', () => {
      let card = true;
      useSnackbarStore.getState().show({ message: 'late' }, { polite: true, yieldWhile: () => card });
      jest.advanceTimersByTime(SNACKBAR_QUEUE_GAP_MS * 5);
      expect(useSnackbarStore.getState().visible).toBe(false);
      card = false;
      jest.advanceTimersByTime(SNACKBAR_QUEUE_GAP_MS);
      expect(msg()).toBe('late');
    });

    it('withdraw takes down only the line it names', () => {
      const mine = { message: 'mine' };
      useSnackbarStore.getState().show({ message: 'other' });
      expect(useSnackbarStore.getState().withdraw(mine)).toBe(false);
      expect(msg()).toBe('other');
      useSnackbarStore.getState().hide();
      useSnackbarStore.getState().show(mine, { polite: true });
      expect(useSnackbarStore.getState().withdraw(mine)).toBe(true);
      expect(useSnackbarStore.getState().visible).toBe(false);
    });

    it('an ordinary show still replaces as before', () => {
      useSnackbarStore.getState().show({ message: 'late' }, { polite: true });
      useSnackbarStore.getState().show({ message: 'other' });
      expect(msg()).toBe('other');
    });
  });
});
