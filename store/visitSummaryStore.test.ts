// The row's held refusal (CUL-3026; E7, E8): per user, per visit, per local day.
import { isWriting, localDay, WRITE_MARK_MS, writingSince, rowHoldFor, useVisitSummaryStore } from './visitSummaryStore';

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

describe('a write in flight on this phone (CUL-3051)', () => {
  const st = () => useVisitSummaryStore.getState();

  it('is set by begin and cleared by its own token, for that user and visit only', () => {
    const t = st().beginWrite('u1', 'v1');
    expect(isWriting(st(), 'u1', 'v1')).toBe(true);
    expect(isWriting(st(), 'u1', 'v2')).toBe(false);
    expect(isWriting(st(), 'u2', 'v1')).toBe(false);
    expect(isWriting(st(), null, 'v1')).toBe(false);
    st().endWrite(t);
    expect(isWriting(st(), 'u1', 'v1')).toBe(false);
  });

  it('one of two writes settling leaves the other in flight', () => {
    const a = st().beginWrite('u1', 'v1');
    const b = st().beginWrite('u1', 'v1');
    st().endWrite(a);
    expect(isWriting(st(), 'u1', 'v1')).toBe(true);
    st().endWrite(b);
    expect(isWriting(st(), 'u1', 'v1')).toBe(false);
  });

  it('the session wipe clears it, and a write settling after it never clears a later one', () => {
    const old = st().beginWrite('u1', 'v1');
    st().reset();
    expect(isWriting(st(), 'u1', 'v1')).toBe(false);
    st().beginWrite('u1', 'v1');
    st().endWrite(old);
    expect(isWriting(st(), 'u1', 'v1')).toBe(true);
  });

  it('a write that never settles lapses at WRITE_MARK_MS, never before', () => {
    const t0 = 1_000_000;
    st().beginWrite('u1', 'v1', t0);
    expect(writingSince(st(), 'u1', 'v1', t0 + WRITE_MARK_MS - 1)).toBe(t0);
    expect(isWriting(st(), 'u1', 'v1', t0 + WRITE_MARK_MS)).toBe(false);
  });
});
