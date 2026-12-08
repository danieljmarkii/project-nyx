// The row's held refusal (CUL-3026; E7, E8): per user, per visit, per local day.
import { localDay, rowHoldFor, useVisitSummaryStore } from './visitSummaryStore';

beforeEach(() => useVisitSummaryStore.getState().reset());

it('holds a refusal for its user and visit, on the day it was met', () => {
  const today = new Date(2026, 11, 8, 23, 0);
  useVisitSummaryStore.getState().hold('u1', 'v1', 'cap', today);
  expect(rowHoldFor('u1', 'v1', today)).toBe('cap');
  expect(rowHoldFor('u1', 'v2', today)).toBeNull();
  expect(rowHoldFor('u2', 'v1', today)).toBeNull();
});

it('a cap met yesterday no longer says "More tomorrow" today (local midnight)', () => {
  useVisitSummaryStore.getState().hold('u1', 'v1', 'cap', new Date(2026, 11, 8, 23, 59));
  expect(rowHoldFor('u1', 'v1', new Date(2026, 11, 9, 0, 1))).toBeNull();
  expect(localDay(new Date(2026, 0, 5, 12))).toBe('2026-01-05');
});

it('a different account replaces the holds, and reset clears them', () => {
  const now = new Date(2026, 11, 8, 12);
  useVisitSummaryStore.getState().hold('u1', 'v1', 'cap', now);
  useVisitSummaryStore.getState().hold('u2', 'v2', 'not_entitled', now);
  expect(rowHoldFor('u2', 'v1', now)).toBeNull();
  useVisitSummaryStore.getState().reset();
  expect(rowHoldFor('u2', 'v2', now)).toBeNull();
});
