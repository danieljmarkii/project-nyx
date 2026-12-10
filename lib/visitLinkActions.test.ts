// CUL-3089: the take off offers its Undo only when the phone knows the origin it cleared.
// The writer itself (the compare-and-set, the re-pull read) is driven against a real
// database in lib/visitLinkWrites.test.ts; this suite pins what the owner is offered.

const mockKeep = jest.fn();
const mockUndo = jest.fn();
jest.mock('./vetVisits', () => ({
  takeOffVisitKeepingOrigin: (...a: unknown[]) => mockKeep(...a),
  undoTakeOff: (...a: unknown[]) => mockUndo(...a),
}));
jest.mock('./sync', () => ({
  syncPendingMedications: jest.fn(async () => undefined),
  syncPendingDietTrials: jest.fn(async () => undefined),
  syncPendingVetDocuments: jest.fn(async () => undefined),
}));
jest.mock('./vetDocumentLibrary', () => ({ takeVetDocumentOffVisit: jest.fn(), refileVetDocumentUnderVisit: jest.fn() }));

import { useSnackbarStore } from '../store/snackbarStore';
import { offVisitMessage, offVisitNoUndoMessage, takeItemOffVisit } from './visitLinkActions';

const COURSE = { kind: 'course' as const, id: 'm-pred', title: 'Prednisolone' };
const show = jest.fn();

beforeEach(() => {
  for (const m of [mockKeep, mockUndo, show]) m.mockReset();
  useSnackbarStore.setState({ show });
});

function lastPayload(): { message: string; actionLabel?: string; onAction?: () => Promise<void> } {
  return show.mock.calls[show.mock.calls.length - 1][0];
}

describe('takeItemOffVisit (CUL-3089)', () => {
  it('a known origin offers the Undo, and the Undo puts that origin back', async () => {
    mockKeep.mockResolvedValue({ took: true, origin: 'summary_made', originKnown: true });
    mockUndo.mockResolvedValue(true);
    expect(await takeItemOffVisit(COURSE, 'v-sep', jest.fn())).toBe(true);
    const p = lastPayload();
    expect(p).toMatchObject({ message: offVisitMessage('Prednisolone'), actionLabel: 'Undo' });
    await p.onAction?.();
    expect(mockUndo).toHaveBeenCalledWith('course', 'm-pred', 'v-sep', 'summary_made');
  });

  it('an origin the phone cannot know offers no Undo and says how to come back', async () => {
    mockKeep.mockResolvedValue({ took: true, origin: null, originKnown: false });
    expect(await takeItemOffVisit(COURSE, 'v-sep', jest.fn())).toBe(true);
    const p = lastPayload();
    expect(p).toEqual({ message: offVisitNoUndoMessage('Prednisolone') });
    expect(p.message).toBe('Off this visit · Prednisolone. Add it again from the visit.');
    expect(mockUndo).not.toHaveBeenCalled();
  });

  it('a course that never held the marker keeps its Undo, which restores no origin', async () => {
    mockKeep.mockResolvedValue({ took: true, origin: null, originKnown: true });
    mockUndo.mockResolvedValue(true);
    await takeItemOffVisit(COURSE, 'v-sep', jest.fn());
    await lastPayload().onAction?.();
    expect(mockUndo).toHaveBeenCalledWith('course', 'm-pred', 'v-sep', null);
  });

  it('an item already off says so, with no Undo', async () => {
    mockKeep.mockResolvedValue({ took: false, origin: null, originKnown: true });
    expect(await takeItemOffVisit(COURSE, 'v-sep', jest.fn())).toBe(false);
    expect(lastPayload()).toEqual({ message: 'Prednisolone was already off this visit.' });
  });
});
