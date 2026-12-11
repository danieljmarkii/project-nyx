// CUL-3089: the take off goes through only when the phone knows the origin it clears (PM ruling A2).
// The writer itself (the compare-and-set, the re-pull read) is driven against a real
// database in lib/visitLinkWrites.test.ts; this suite pins what the owner is offered.

const mockKeep = jest.fn();
const mockUndo = jest.fn();
jest.mock('./vetVisits', () => ({
  takeOffVisitKeepingOrigin: (...a: unknown[]) => mockKeep(...a),
  undoTakeOff: (...a: unknown[]) => mockUndo(...a),
}));
const mockOnline = jest.fn(async () => true);
jest.mock('./network', () => ({ getIsOnline: () => mockOnline() }));
jest.mock('./sync', () => ({
  syncNow: jest.fn(async () => undefined),
  syncPendingMedications: jest.fn(async () => undefined),
  syncPendingDietTrials: jest.fn(async () => undefined),
  syncPendingVetDocuments: jest.fn(async () => undefined),
}));
jest.mock('./vetDocumentLibrary', () => ({ takeVetDocumentOffVisit: jest.fn(), refileVetDocumentUnderVisit: jest.fn() }));

import { useSnackbarStore } from '../store/snackbarStore';
import {
  offVisitMessage,
  TAKE_OFF_OFFLINE_MESSAGE,
  TAKE_OFF_SYNCING_MESSAGE,
  takeItemOffVisit,
} from './visitLinkActions';

const COURSE = { kind: 'course' as const, id: 'm-pred', title: 'Prednisolone' };
const show = jest.fn();

beforeEach(() => {
  for (const m of [mockKeep, mockUndo, show]) m.mockReset();
  jest.requireMock('./sync').syncPendingMedications.mockClear();
  jest.requireMock('./sync').syncNow.mockClear();
  mockOnline.mockReset();
  mockOnline.mockResolvedValue(true);
  useSnackbarStore.setState({ show });
});

function lastPayload(): { message: string; actionLabel?: string; onAction?: () => Promise<void> } {
  return show.mock.calls[show.mock.calls.length - 1][0];
}

describe('takeItemOffVisit (CUL-3089)', () => {
  it('a known origin offers the Undo, and the Undo puts that origin back', async () => {
    mockKeep.mockResolvedValue({ status: 'took', origin: 'summary_made' });
    mockUndo.mockResolvedValue(true);
    expect(await takeItemOffVisit(COURSE, 'v-sep', jest.fn())).toBe(true);
    const p = lastPayload();
    expect(p).toMatchObject({ message: offVisitMessage('Prednisolone'), actionLabel: 'Undo' });
    await p.onAction?.();
    expect(mockUndo).toHaveBeenCalledWith('course', 'm-pred', 'v-sep', 'summary_made');
  });

  it('an origin the phone cannot know takes nothing off, pushes nothing and says to try again', async () => {
    mockKeep.mockResolvedValue({ status: 'syncing' });
    expect(await takeItemOffVisit(COURSE, 'v-sep', jest.fn())).toBe(false);
    expect(lastPayload()).toEqual({ message: TAKE_OFF_SYNCING_MESSAGE });
    expect(TAKE_OFF_SYNCING_MESSAGE).toBe('Still syncing this visit. Try again in a moment.');
    expect(jest.requireMock('./sync').syncPendingMedications).not.toHaveBeenCalled();
    expect(mockUndo).not.toHaveBeenCalled();
  });

  it('CUL-3101: a refusal online starts the pull it waits on', async () => {
    mockKeep.mockResolvedValue({ status: 'syncing' });
    await takeItemOffVisit(COURSE, 'v-sep', jest.fn());
    expect(jest.requireMock('./sync').syncNow).toHaveBeenCalledTimes(1);
    expect(lastPayload()).toEqual({ message: TAKE_OFF_SYNCING_MESSAGE });
  });

  it('CUL-3101: offline, the refusal says so and starts nothing, so "in a moment" is never said there', async () => {
    mockOnline.mockResolvedValue(false);
    mockKeep.mockResolvedValue({ status: 'syncing' });
    expect(await takeItemOffVisit(COURSE, 'v-sep', jest.fn())).toBe(false);
    expect(lastPayload()).toEqual({ message: TAKE_OFF_OFFLINE_MESSAGE });
    expect(TAKE_OFF_OFFLINE_MESSAGE).toBe("This visit hasn't finished syncing. Try again when you're back online.");
    expect(jest.requireMock('./sync').syncNow).not.toHaveBeenCalled();
    expect(mockUndo).not.toHaveBeenCalled();
  });

  it('a sync that fails after a refusal is caught, never thrown at the owner', async () => {
    jest.requireMock('./sync').syncNow.mockRejectedValueOnce(new Error('boom'));
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    mockKeep.mockResolvedValue({ status: 'syncing' });
    await expect(takeItemOffVisit(COURSE, 'v-sep', jest.fn())).resolves.toBe(false);
    await new Promise((r) => setImmediate(r));
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('a took or gone answer starts no extra sync', async () => {
    mockKeep.mockResolvedValue({ status: 'gone' });
    await takeItemOffVisit(COURSE, 'v-sep', jest.fn());
    expect(jest.requireMock('./sync').syncNow).not.toHaveBeenCalled();
  });

  it('a course that never held the marker keeps its Undo, which restores no origin', async () => {
    mockKeep.mockResolvedValue({ status: 'took', origin: null });
    mockUndo.mockResolvedValue(true);
    await takeItemOffVisit(COURSE, 'v-sep', jest.fn());
    await lastPayload().onAction?.();
    expect(mockUndo).toHaveBeenCalledWith('course', 'm-pred', 'v-sep', null);
  });

  it('an item already off says so, with no Undo', async () => {
    mockKeep.mockResolvedValue({ status: 'gone' });
    expect(await takeItemOffVisit(COURSE, 'v-sep', jest.fn())).toBe(false);
    expect(lastPayload()).toEqual({ message: 'Prednisolone was already off this visit.' });
  });
});
