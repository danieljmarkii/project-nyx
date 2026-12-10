import { create } from 'zustand';

// A refusal about the ACCOUNT, not one try, met on the summary screen and shown on the visit
// page's row when the owner returns (round 6: E7 the cap, E8 not entitled; CUL-3026). In memory
// only: the server decides every request, so a stale hold costs one refused tap, never a send.
// Keyed by user and visit, and by the LOCAL day it was met: "More tomorrow" is never still shown
// the next day (pm-feature-review residual). `reset()` runs with the session wipe.
//
// A WRITE IN FLIGHT ON THIS PHONE (CUL-3051). The summary screen keeps its request running after
// the owner leaves (C1: "Leaving is fine"), and the visit page re-reads on focus, which can answer
// "no summary" before the write commits. While a write from this phone is unsettled, the page reads
// it as being written and offers no second Summarize or Update: a second tap would spend a second
// summary. A count, not a flag, so two writes never clear each other; keyed by user and visit.

export type RowHold = 'cap' | 'not_entitled';

interface Held { kind: RowHold; day: string }

interface VisitSummaryState {
  userId: string | null;
  holds: Record<string, Held>;
  /** Writes unsettled on this phone, keyed by `writeKey`. */
  writing: Record<string, number>;
  hold: (userId: string, visitId: string, kind: RowHold, now?: Date) => void;
  beginWrite: (userId: string, visitId: string) => void;
  endWrite: (userId: string, visitId: string) => void;
  reset: () => void;
}

export function writeKey(userId: string, visitId: string): string {
  return `${userId}:${visitId}`;
}

/** The local calendar day of `now`, 'YYYY-MM-DD'. */
export function localDay(now: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}

export const useVisitSummaryStore = create<VisitSummaryState>((set) => ({
  userId: null,
  holds: {},
  writing: {},
  hold: (userId, visitId, kind, now = new Date()) =>
    set((s) => ({ userId, holds: { ...(s.userId === userId ? s.holds : {}), [visitId]: { kind, day: localDay(now) } } })),
  beginWrite: (userId, visitId) =>
    set((s) => {
      const k = writeKey(userId, visitId);
      return { writing: { ...s.writing, [k]: (s.writing[k] ?? 0) + 1 } };
    }),
  // A write that settles after a sign out (the wipe already cleared it) never goes below nothing.
  endWrite: (userId, visitId) =>
    set((s) => {
      const k = writeKey(userId, visitId);
      const left = (s.writing[k] ?? 0) - 1;
      const writing = { ...s.writing };
      if (left > 0) writing[k] = left;
      else delete writing[k];
      return { writing };
    }),
  reset: () => set({ userId: null, holds: {}, writing: {} }),
}));

export function rowHoldFor(userId: string | null, visitId: string, now: Date = new Date()): RowHold | null {
  const s = useVisitSummaryStore.getState();
  if (!userId || s.userId !== userId) return null;
  const h = s.holds[visitId];
  return h && h.day === localDay(now) ? h.kind : null;
}

/** Whether a summary write from this phone is unsettled for this user and visit (CUL-3051). */
export function isWriting(s: Pick<VisitSummaryState, 'writing'>, userId: string | null, visitId: string): boolean {
  return !!userId && (s.writing[writeKey(userId, visitId)] ?? 0) > 0;
}
