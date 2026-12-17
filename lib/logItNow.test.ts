// Log it now (CUL-3247): the hand-off and the attach, over the writers' own seams.

const mockAdd = jest.fn();
jest.mock('./eventLinks', () => ({ addEventLink: (...a: unknown[]) => mockAdd(...a) }));
const mockApply = jest.fn();
jest.mock('./linkPreviewRun', () => ({
  startLinkRead: (address: string) => ({ address }),
  applyLinkRead: (...a: unknown[]) => mockApply(...a),
}));
const mockToast = jest.fn();
jest.mock('./visitClips', () => ({ readVisitToastSentence: (...a: unknown[]) => mockToast(...a) }));

import {
  attachLogItNow,
  attachLogItNowWithin,
  holdLogItNow,
  LOG_IT_NOW_AFTER_MODAL_MS,
  LOG_IT_NOW_HOLD_MS,
  LOG_IT_NOW_NOT_ADDED,
  LOG_IT_NOW_TOAST_AFTER_MS,
  LOG_IT_NOW_WRITE_BOUND_MS,
  logItNowFits,
  sayLogItNowNotAdded,
  takeLogItNow,
} from './logItNow';
import { useSnackbarStore } from '../store/snackbarStore';

const DRIVE = 'https://drive.google.com/file/d/1AbC/view';
const HOLD = { petId: 'p1', address: DRIVE };

beforeEach(() => {
  jest.clearAllMocks();
  jest.useFakeTimers();
  takeLogItNow();
  useSnackbarStore.setState({ visible: false, payload: null });
  mockAdd.mockResolvedValue('link-1');
  mockApply.mockResolvedValue(undefined);
  mockToast.mockResolvedValue('Added. At the vet, find it in History under With a video or link.');
});
afterEach(() => {
  useSnackbarStore.getState().hide();
  jest.useRealTimers();
});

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
    await Promise.resolve();
    jest.advanceTimersByTime(LOG_IT_NOW_TOAST_AFTER_MS - 1);
    expect(useSnackbarStore.getState().visible).toBe(false);
    jest.advanceTimersByTime(1);
    expect(useSnackbarStore.getState().payload?.message).toMatch(/^Added\./);
  });

  it('a misfit writes nothing and says so', async () => {
    await expect(attachLogItNow(HOLD, { eventId: 'e1', petId: 'p1', eventType: 'medication' })).resolves.toBe('no-section');
    expect(mockAdd).not.toHaveBeenCalled();
    jest.advanceTimersByTime(LOG_IT_NOW_TOAST_AFTER_MS);
    expect(useSnackbarStore.getState().payload?.message).toBe(LOG_IT_NOW_NOT_ADDED);
  });

  it('a failed write never throws, and says so', async () => {
    mockAdd.mockRejectedValue(new Error('disk'));
    await expect(attachLogItNow(HOLD, { eventId: 'e1', petId: 'p1', eventType: 'cough' })).resolves.toBe('failed');
    expect(mockApply).not.toHaveBeenCalled();
    jest.advanceTimersByTime(LOG_IT_NOW_TOAST_AFTER_MS);
    expect(useSnackbarStore.getState().payload?.message).toBe(LOG_IT_NOW_NOT_ADDED);
  });
});

// CUL-3252 — the log flow waits on the attach for a short bound only: a stalled local write
// must never hold the leave or the completion card, which can carry a call-today line.
describe('the bounded attach', () => {
  // Settles the promise chain without the clock: the race, its finally, the write's catch and
  // the attach's own awaits are each a tick or two; 10 clears them with room.
  const flush = async (): Promise<void> => { for (let i = 0; i < 10; i++) await Promise.resolve(); };
  const WRITTEN = { eventId: 'e1', petId: 'p1', eventType: 'vomit' };

  it('a quick write answers inside the bound, as the attach would', async () => {
    await expect(attachLogItNowWithin(HOLD, WRITTEN)).resolves.toBe('added');
    expect(mockAdd).toHaveBeenCalledTimes(1);
  });

  it('a stalled write answers pending at the bound, finishes past it and still says the add line', async () => {
    let finish: (id: string) => void = () => undefined;
    mockAdd.mockImplementation(() => new Promise<string>((resolve) => { finish = resolve; }));
    let answer: string | null = null;
    void attachLogItNowWithin(HOLD, WRITTEN).then((a) => { answer = a; });
    await flush();
    jest.advanceTimersByTime(LOG_IT_NOW_WRITE_BOUND_MS - 1);
    await flush();
    expect(answer).toBeNull();
    jest.advanceTimersByTime(1);
    await flush();
    expect(answer).toBe('pending');
    // The write was never abandoned: it lands, starts its read and is said, after the card.
    finish('link-1');
    await flush();
    expect(mockApply).toHaveBeenCalledWith('link-1', { address: DRIVE }, expect.anything());
    await flush();
    jest.advanceTimersByTime(LOG_IT_NOW_TOAST_AFTER_MS);
    expect(useSnackbarStore.getState().payload?.message).toMatch(/^Added\./);
  });

  it('a stalled write that fails past the bound still says the not-added line', async () => {
    let fail: (e: Error) => void = () => undefined;
    mockAdd.mockImplementation(() => new Promise<string>((_r, reject) => { fail = reject; }));
    const answer = attachLogItNowWithin(HOLD, WRITTEN);
    jest.advanceTimersByTime(LOG_IT_NOW_WRITE_BOUND_MS);
    await expect(answer).resolves.toBe('pending');
    fail(new Error('disk'));
    await flush();
    jest.advanceTimersByTime(LOG_IT_NOW_TOAST_AFTER_MS);
    expect(useSnackbarStore.getState().payload?.message).toBe(LOG_IT_NOW_NOT_ADDED);
  });

  it('the bound sits inside the wait the card already takes for the modal', () => {
    expect(LOG_IT_NOW_WRITE_BOUND_MS).toBeLessThan(LOG_IT_NOW_AFTER_MODAL_MS);
  });
});

describe('the leave without a log', () => {
  it('waits only for the modal when no card was raised, and out the card when one was', () => {
    sayLogItNowNotAdded(false);
    jest.advanceTimersByTime(LOG_IT_NOW_AFTER_MODAL_MS);
    expect(useSnackbarStore.getState().payload?.message).toBe(LOG_IT_NOW_NOT_ADDED);
    useSnackbarStore.getState().hide();
    useSnackbarStore.setState({ payload: null });
    sayLogItNowNotAdded(true);
    jest.advanceTimersByTime(LOG_IT_NOW_TOAST_AFTER_MS - 1);
    expect(useSnackbarStore.getState().visible).toBe(false);
    jest.advanceTimersByTime(1);
    expect(useSnackbarStore.getState().payload?.message).toBe(LOG_IT_NOW_NOT_ADDED);
  });
});
