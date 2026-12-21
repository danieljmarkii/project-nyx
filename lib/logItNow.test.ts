// Log it now (CUL-3247): the hand-off and the attach, over the writers' own seams.

jest.mock('./supabase', () => ({ supabase: {} }));

const mockAdd = jest.fn();
jest.mock('./eventLinks', () => ({ addEventLink: (...a: unknown[]) => mockAdd(...a) }));
const mockApply = jest.fn();
jest.mock('./linkPreviewRun', () => ({
  startLinkRead: (address: string) => ({ address }),
  applyLinkRead: (...a: unknown[]) => mockApply(...a),
}));
const mockToast = jest.fn();
jest.mock('./visitClips', () => ({
  readLiveVisitToastSentence: (...a: unknown[]) => mockToast(...a),
}));

import {
  attachLogItNow,
  attachLogItNowWithin,
  holdLogItNow,
  LOG_IT_NOW_AFTER_MODAL_MS,
  LOG_IT_NOW_CARD_WAIT_CEILING_MS,
  LOG_IT_NOW_HOLD_MS,
  LOG_IT_NOW_NOT_ADDED,
  LOG_IT_NOW_READ_BOUND_MS,
  LOG_IT_NOW_TOAST_AFTER_MS,
  LOG_IT_NOW_WRITE_BOUND_MS,
  LOG_IT_NOW_WRITE_CEILING_MS,
  logItNowFits,
  sayLogItNowNotAdded,
  takeLogItNow,
} from './logItNow';
import { cardHideClock, useMomentStore } from '../store/momentStore';
import {
  bindCardHideClock,
  type CardHideClock,
  resetSnackbarQueue,
  SNACKBAR_CARD_PAUSE_CEILING_MS,
  SNACKBAR_QUEUE_GAP_MS,
  useSnackbarStore,
} from '../store/snackbarStore';

const DRIVE = 'https://drive.google.com/file/d/1AbC/view';
const HOLD = { petId: 'p1', address: DRIVE };

beforeEach(() => {
  jest.clearAllMocks();
  jest.useFakeTimers();
  takeLogItNow();
  resetSnackbarQueue();
  useMomentStore.setState({ visible: false, incoming: null });
  useSnackbarStore.setState({ visible: false, payload: null });
  mockAdd.mockResolvedValue('link-1');
  mockApply.mockResolvedValue(undefined);
  mockToast.mockResolvedValue('Added. At the vet, find it in History under With a video or link.');
});
afterEach(() => {
  jest.clearAllTimers();
  resetSnackbarQueue();
  useSnackbarStore.getState().hide();
  jest.useRealTimers();
});

// Settles the promise chain without the clock: the race, its finally, the write's catch, the
// attach's awaits and the line's read are each a tick or two; 10 clears them with room.
const flush = async (): Promise<void> => { for (let i = 0; i < 10; i++) await Promise.resolve(); };
/** The clock, then whatever the timers it fired started. */
const advance = async (ms: number): Promise<void> => { jest.advanceTimersByTime(ms); await flush(); };
const line = (): string | undefined => useSnackbarStore.getState().payload?.message;

describe('the hand-off', () => {
  it('is taken once', () => {
    holdLogItNow(HOLD, 1000);
    expect(takeLogItNow(1001)).toEqual(HOLD);
    expect(takeLogItNow(1002)).toBeNull();
  });

  it('a hold whose log flow never opened does not ride into a later open: it is stale, said by the flow', () => {
    holdLogItNow(HOLD, 1000);
    expect(takeLogItNow(1000 + LOG_IT_NOW_HOLD_MS + 1)).toBe('stale');
    // Never said from the take: it runs as the log modal opens, and a root line sits under it.
    jest.advanceTimersByTime(LOG_IT_NOW_TOAST_AFTER_MS);
    expect(useSnackbarStore.getState().payload).toBeNull();
    expect(takeLogItNow(1000 + LOG_IT_NOW_HOLD_MS + 2)).toBeNull();
    holdLogItNow(HOLD, 1000);
    expect(takeLogItNow(1000 + LOG_IT_NOW_HOLD_MS)).toEqual(HOLD);
  });
});

describe('which logs take it', () => {
  it('this pet’s symptom, Other or meal log', () => {
    expect(logItNowFits(HOLD, { petId: 'p1', eventType: 'vomit' })).toBeNull();
    expect(logItNowFits(HOLD, { petId: 'p1', eventType: 'other' })).toBeNull();
    expect(logItNowFits(HOLD, { petId: 'p1', eventType: 'meal' })).toBeNull();
  });
  it('never another pet’s, nor a dose or a weight', () => {
    expect(logItNowFits(HOLD, { petId: 'p2', eventType: 'vomit' })).toBe('other-pet');
    expect(logItNowFits(HOLD, { petId: 'p1', eventType: 'medication' })).toBe('no-section');
    expect(logItNowFits(HOLD, { petId: 'p1', eventType: 'weight' })).toBe('no-section');
  });
});

describe('the attach', () => {
  it('adds the link to the new log, starts its read and says the add toast after the card', async () => {
    await expect(attachLogItNow(HOLD, { eventId: 'e1', petId: 'p1', eventType: 'vomit' })).resolves.toBe('added');
    expect(mockAdd).toHaveBeenCalledTimes(1);
    expect(mockAdd).toHaveBeenCalledWith({ eventId: 'e1', address: DRIVE });
    expect(mockApply).toHaveBeenCalledWith('link-1', { address: DRIVE }, expect.anything());
    // The sentence is read when it is said, after the card, never at the write.
    expect(mockToast).not.toHaveBeenCalled();
    await advance(LOG_IT_NOW_TOAST_AFTER_MS - 1);
    expect(useSnackbarStore.getState().visible).toBe(false);
    await advance(1);
    expect(mockToast).toHaveBeenCalledWith('link-1');
    expect(line()).toMatch(/^Added\./);
  });

  it('a misfit writes nothing and says so', async () => {
    await expect(attachLogItNow(HOLD, { eventId: 'e1', petId: 'p1', eventType: 'medication' })).resolves.toBe('no-section');
    expect(mockAdd).not.toHaveBeenCalled();
    await advance(LOG_IT_NOW_TOAST_AFTER_MS);
    expect(line()).toBe(LOG_IT_NOW_NOT_ADDED);
  });

  it('a failed write never throws, and says so', async () => {
    mockAdd.mockRejectedValue(new Error('disk'));
    await expect(attachLogItNow(HOLD, { eventId: 'e1', petId: 'p1', eventType: 'cough' })).resolves.toBe('failed');
    expect(mockApply).not.toHaveBeenCalled();
    await advance(LOG_IT_NOW_TOAST_AFTER_MS);
    expect(line()).toBe(LOG_IT_NOW_NOT_ADDED);
  });

  it('a sentence read that throws is the not-added line: it cannot show the row is still there', async () => {
    mockToast.mockRejectedValue(new Error('read'));
    await attachLogItNow(HOLD, { eventId: 'e1', petId: 'p1', eventType: 'cough' });
    await advance(LOG_IT_NOW_TOAST_AFTER_MS);
    expect(line()).toBe(LOG_IT_NOW_NOT_ADDED);
  });
});

// CUL-3252 — the log flow waits on the attach for a short bound only: a stalled local write
// must never hold the leave or the completion card, which can carry a call-today line.
describe('the bounded attach', () => {
  const WRITTEN = { eventId: 'e1', petId: 'p1', eventType: 'vomit' };

  /** An addEventLink that stalls until the test settles it. */
  function stallWrite(): { land: (id: string) => void; fail: (e: Error) => void } {
    const out = { land: (_id: string): void => undefined, fail: (_e: Error): void => undefined };
    mockAdd.mockImplementation(() => new Promise<string>((resolve, reject) => { out.land = resolve; out.fail = reject; }));
    return out;
  }

  it('a quick write answers inside the bound, as the attach would', async () => {
    await expect(attachLogItNowWithin(HOLD, WRITTEN)).resolves.toBe('added');
    expect(mockAdd).toHaveBeenCalledTimes(1);
  });

  it('a stalled write answers pending at the bound, finishes past it and still says the add line', async () => {
    const write = stallWrite();
    let answer: string | null = null;
    void attachLogItNowWithin(HOLD, WRITTEN).then((a) => { answer = a; });
    await flush();
    await advance(LOG_IT_NOW_WRITE_BOUND_MS - 1);
    expect(answer).toBeNull();
    await advance(1);
    expect(answer).toBe('pending');
    // The write was never abandoned: it lands, starts its read and is said, after the card.
    write.land('link-1');
    await flush();
    expect(mockApply).toHaveBeenCalledWith('link-1', { address: DRIVE }, expect.anything());
    await advance(LOG_IT_NOW_TOAST_AFTER_MS);
    expect(line()).toMatch(/^Added\./);
    // The ceiling, long passed by now, says nothing more.
    await advance(LOG_IT_NOW_WRITE_CEILING_MS);
    expect(useSnackbarStore.getState().visible).toBe(false);
    expect(line()).toMatch(/^Added\./);
  });

  it('a stalled write that fails past the bound still says the not-added line', async () => {
    const write = stallWrite();
    const answer = attachLogItNowWithin(HOLD, WRITTEN);
    jest.advanceTimersByTime(LOG_IT_NOW_WRITE_BOUND_MS);
    await expect(answer).resolves.toBe('pending');
    write.fail(new Error('disk'));
    await flush();
    await advance(LOG_IT_NOW_TOAST_AFTER_MS);
    expect(line()).toBe(LOG_IT_NOW_NOT_ADDED);
  });

  it('the bound sits inside the wait the card already takes for the modal', () => {
    expect(LOG_IT_NOW_WRITE_BOUND_MS).toBeLessThan(LOG_IT_NOW_AFTER_MODAL_MS);
  });

  // CUL-3257 instance 1: the INSERT stalls, the owner taps Undo on the card, the INSERT lands,
  // the Undo sweep tombstones the link. The line reads a live row first, so it never says Added.
  it('a write that lands after an Undo says the not-added line, never Added', async () => {
    const write = stallWrite();
    void attachLogItNowWithin(HOLD, WRITTEN);
    await advance(LOG_IT_NOW_WRITE_BOUND_MS);
    write.land('link-1');
    await flush();
    // The Undo's sweep: the row is no longer live when the line is read.
    mockToast.mockResolvedValue(null);
    await advance(LOG_IT_NOW_TOAST_AFTER_MS);
    expect(mockToast).toHaveBeenCalledWith('link-1');
    expect(line()).toBe(LOG_IT_NOW_NOT_ADDED);
  });

  it('an Undo inside the card’s window is seen even when the write landed before it', async () => {
    void attachLogItNowWithin(HOLD, WRITTEN);
    await flush();
    // Written at once; the owner undoes two seconds later, while the card is still up.
    await advance(2000);
    mockToast.mockResolvedValue(null);
    await advance(LOG_IT_NOW_TOAST_AFTER_MS - 2000);
    expect(line()).toBe(LOG_IT_NOW_NOT_ADDED);
  });

  // Instance 2: a line that settles late never cancels an unrelated line that is pending.
  it('a late line waits behind an unrelated root line rather than replacing it', async () => {
    const write = stallWrite();
    void attachLogItNowWithin(HOLD, WRITTEN);
    await advance(LOG_IT_NOW_WRITE_BOUND_MS);
    write.land('link-1');
    await flush();
    await advance(LOG_IT_NOW_TOAST_AFTER_MS - 1000);
    // An unrelated root line (the reminders failure, say) is waiting to reveal.
    useSnackbarStore.getState().show({ message: 'reminders failed' }, { delayMs: 2000 });
    await advance(1000);
    // The link line's moment came while that one waits: it queues, cancelling nothing.
    expect(useSnackbarStore.getState().visible).toBe(false);
    await advance(1000);
    expect(line()).toBe('reminders failed');
    await advance(5000);
    expect(useSnackbarStore.getState().visible).toBe(false);
    await advance(SNACKBAR_QUEUE_GAP_MS);
    expect(line()).toMatch(/^Added\./);
  });

  // Instance 3: a write that never settles is said as not added at the ceiling, and its own
  // line is dropped if it lands later.
  it('a write still pending at the ceiling says the not-added line there', async () => {
    stallWrite();
    void attachLogItNowWithin(HOLD, WRITTEN);
    await advance(LOG_IT_NOW_WRITE_CEILING_MS - 1);
    expect(line()).toBeUndefined();
    await advance(1);
    expect(line()).toBe(LOG_IT_NOW_NOT_ADDED);
  });

  it('a write that lands past the ceiling never says its own line', async () => {
    const write = stallWrite();
    void attachLogItNowWithin(HOLD, WRITTEN);
    await advance(LOG_IT_NOW_WRITE_CEILING_MS);
    expect(line()).toBe(LOG_IT_NOW_NOT_ADDED);
    await advance(5000); // the ceiling line's own dwell, so the bar is free
    write.land('link-1');
    await flush();
    await advance(LOG_IT_NOW_TOAST_AFTER_MS + SNACKBAR_QUEUE_GAP_MS);
    expect(mockToast).not.toHaveBeenCalled();
    expect(useSnackbarStore.getState().visible).toBe(false);
    expect(line()).toBe(LOG_IT_NOW_NOT_ADDED);
  });

  it('a write that fails past the ceiling never says a second line', async () => {
    const write = stallWrite();
    // Count reveals off the store itself (a spy on `show` would outlive the test in the state).
    let reveals = 0;
    const stop = useSnackbarStore.subscribe((now, before) => { if (now.visible && !before.visible) reveals += 1; });
    void attachLogItNowWithin(HOLD, WRITTEN);
    await advance(LOG_IT_NOW_WRITE_CEILING_MS);
    await advance(5000);
    write.fail(new Error('disk'));
    await flush();
    await advance(LOG_IT_NOW_TOAST_AFTER_MS + SNACKBAR_QUEUE_GAP_MS);
    stop();
    expect(reveals).toBe(1);
  });

  // The adversarial pass on CUL-3257: the Snackbar draws over the completion card's berth, and a
  // card carrying a call line holds 8 s or more. A link line never covers it, whatever its timer.
  it('a line whose moment comes while a card is up waits for the card, never covering it', async () => {
    void attachLogItNowWithin(HOLD, WRITTEN);
    await flush();
    // A card holding a call line, still up past the 5.3 s the line would have taken.
    useMomentStore.setState({ visible: true });
    await advance(LOG_IT_NOW_TOAST_AFTER_MS + 3000);
    expect(mockToast).not.toHaveBeenCalled();
    expect(useSnackbarStore.getState().visible).toBe(false);
    useMomentStore.setState({ visible: false });
    await flush();
    expect(line()).toMatch(/^Added\./);
  });

  it('an Undo on a card that outlives the 5.3 s is still seen: the row is read after the card', async () => {
    void attachLogItNowWithin(HOLD, WRITTEN);
    await flush();
    useMomentStore.setState({ visible: true });
    await advance(LOG_IT_NOW_TOAST_AFTER_MS + 2000);
    // Undo at 7.3 s: the sweep tombstones the link, then the card leaves.
    mockToast.mockResolvedValue(null);
    useMomentStore.setState({ visible: false });
    await flush();
    expect(line()).toBe(LOG_IT_NOW_NOT_ADDED);
  });

  it('the ceiling line waits out a card too', async () => {
    stallWrite();
    useMomentStore.setState({ visible: true });
    void attachLogItNowWithin(HOLD, WRITTEN);
    await advance(LOG_IT_NOW_WRITE_CEILING_MS + 1000);
    expect(useSnackbarStore.getState().visible).toBe(false);
    useMomentStore.setState({ visible: false });
    await flush();
    expect(line()).toBe(LOG_IT_NOW_NOT_ADDED);
  });

  // Adversarial pass 2 (B1): a line that queued behind another must not drain over a card
  // raised while it waited.
  it('a queued line never drains over a card raised while it waited', async () => {
    void attachLogItNowWithin(HOLD, WRITTEN);
    await flush();
    // An ordinary line is up when the link line's moment comes, so the link line queues.
    useSnackbarStore.getState().show({ message: 'other' }, { durationMs: 8000 });
    await advance(LOG_IT_NOW_TOAST_AFTER_MS);
    expect(line()).toBe('other');
    // A second log's card, carrying a call line, rises.
    useMomentStore.setState({ visible: true });
    // CUL-3261: the ordinary line steps aside for the card too, so nothing is over it.
    expect(useSnackbarStore.getState().visible).toBe(false);
    await advance(8000 + SNACKBAR_QUEUE_GAP_MS * 4);
    expect(useSnackbarStore.getState().visible).toBe(false);
    useMomentStore.setState({ visible: false });
    // The displaced line returns first, with its own dwell; the link line follows it.
    await advance(SNACKBAR_QUEUE_GAP_MS);
    expect(line()).toBe('other');
    await advance(8000 + SNACKBAR_QUEUE_GAP_MS);
    expect(line()).toMatch(/^Added\./);
    expect(useSnackbarStore.getState().visible).toBe(true);
  });

  // B2: a card raised under a line that is already up takes the berth back.
  it('a card raised while the line is up takes the berth; the line is said again after it', async () => {
    void attachLogItNowWithin(HOLD, WRITTEN);
    await flush();
    await advance(LOG_IT_NOW_TOAST_AFTER_MS);
    expect(line()).toMatch(/^Added\./);
    await advance(1000);
    useMomentStore.setState({ visible: true });
    expect(useSnackbarStore.getState().visible).toBe(false);
    await advance(8000);
    expect(useSnackbarStore.getState().visible).toBe(false);
    useMomentStore.setState({ visible: false });
    await flush();
    expect(useSnackbarStore.getState().visible).toBe(true);
    expect(line()).toMatch(/^Added\./);
  });

  it('a card about to reveal (the picker gap) is waited on as one that is up', async () => {
    void attachLogItNowWithin(HOLD, WRITTEN);
    await flush();
    useMomentStore.setState({ incoming: { kind: 'look' } as never });
    await advance(LOG_IT_NOW_TOAST_AFTER_MS + 500);
    expect(useSnackbarStore.getState().visible).toBe(false);
    useMomentStore.setState({ incoming: null });
    await flush();
    expect(line()).toMatch(/^Added\./);
  });

  // B3: a card that never leaves (an Undo whose reversal stalled) never silences the line.
  it('a card stuck up is waited on only to the ceiling, then the line is said', async () => {
    stallWrite();
    useMomentStore.setState({ visible: true });
    void attachLogItNowWithin(HOLD, WRITTEN);
    await advance(LOG_IT_NOW_WRITE_CEILING_MS + LOG_IT_NOW_CARD_WAIT_CEILING_MS - 1);
    expect(useSnackbarStore.getState().visible).toBe(false);
    await advance(1);
    expect(line()).toBe(LOG_IT_NOW_NOT_ADDED);
  });

  // CUL-3286: the wait follows the card's own clock, set here by hand on a stand-in card.
  describe('the card’s own clock', () => {
    let clock: CardHideClock = { armedAt: null, hideAt: null, paused: false };
    beforeEach(() => {
      clock = { armedAt: null, hideAt: null, paused: false };
      bindCardHideClock(() => clock);
    });
    afterEach(() => bindCardHideClock(cardHideClock));

    /** The card up from the line's wait, touched at the end of its 8 s dwell and held 20 s. */
    async function touchLate(): Promise<number> {
      stallWrite();
      useMomentStore.setState({ visible: true });
      clock = { armedAt: Date.now(), hideAt: Date.now() + 8_000, paused: false };
      void attachLogItNowWithin(HOLD, WRITTEN);
      await advance(LOG_IT_NOW_WRITE_CEILING_MS);
      // The wait has begun; the card's clock was armed at its start.
      clock = { armedAt: Date.now(), hideAt: Date.now() + 8_000, paused: false };
      await advance(7_900);
      clock = { ...clock, hideAt: null, paused: true };
      await advance(SNACKBAR_CARD_PAUSE_CEILING_MS);
      clock = { armedAt: Date.now(), hideAt: Date.now() + 8_000, paused: false };
      return Date.now();
    }

    it('a touch at the end of the card’s dwell keeps the line waiting until the card leaves', async () => {
      const rearmedAt = await touchLate();
      // The card is up until rearmedAt + 8 s, past the 30 s ceiling counted from the wait.
      for (let t = 0; t < 8_000; t += 500) {
        await advance(500);
        expect(useSnackbarStore.getState().visible).toBe(false);
      }
      expect(Date.now()).toBe(rearmedAt + 8_000);
      useMomentStore.setState({ visible: false });
      await flush();
      expect(line()).toBe(LOG_IT_NOW_NOT_ADDED);
    });

    it('a card stuck after a late touch is waited on only to the ceiling from its last re-arm', async () => {
      const rearmedAt = await touchLate();
      await advance(rearmedAt + LOG_IT_NOW_CARD_WAIT_CEILING_MS - Date.now() - 1);
      expect(useSnackbarStore.getState().visible).toBe(false);
      await advance(1);
      expect(line()).toBe(LOG_IT_NOW_NOT_ADDED);
    });
  });

  it('a sentence read that stalls is the not-added line at its bound, never silence and never Added', async () => {
    mockToast.mockImplementation(() => new Promise<string>(() => undefined));
    void attachLogItNowWithin(HOLD, WRITTEN);
    await flush();
    await advance(LOG_IT_NOW_TOAST_AFTER_MS);
    expect(useSnackbarStore.getState().visible).toBe(false);
    await advance(LOG_IT_NOW_READ_BOUND_MS);
    expect(line()).toBe(LOG_IT_NOW_NOT_ADDED);
  });

  it('a line still waiting when the owner signs out is never said to the next account', async () => {
    void attachLogItNowWithin(HOLD, WRITTEN);
    await flush();
    await advance(2000);
    // The sign-out teardown's one snackbar call.
    useSnackbarStore.getState().hide();
    await advance(LOG_IT_NOW_TOAST_AFTER_MS);
    expect(useSnackbarStore.getState().visible).toBe(false);
  });

  it('the ceiling sits past the card, so a slow write that lands is still said as itself', () => {
    expect(LOG_IT_NOW_WRITE_CEILING_MS).toBeGreaterThan(LOG_IT_NOW_TOAST_AFTER_MS);
  });
});

describe('the leave without a log', () => {
  it('waits only for the modal when no card was raised, and out the card when one was', async () => {
    sayLogItNowNotAdded(false);
    await advance(LOG_IT_NOW_AFTER_MODAL_MS);
    expect(line()).toBe(LOG_IT_NOW_NOT_ADDED);
    useSnackbarStore.getState().hide();
    useSnackbarStore.setState({ payload: null });
    sayLogItNowNotAdded(true);
    await advance(LOG_IT_NOW_TOAST_AFTER_MS - 1);
    expect(useSnackbarStore.getState().visible).toBe(false);
    await advance(1);
    expect(line()).toBe(LOG_IT_NOW_NOT_ADDED);
  });
});
