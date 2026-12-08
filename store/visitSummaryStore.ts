import { create } from 'zustand';

// A refusal about the ACCOUNT, not one try, met on the summary screen and shown on the visit
// page's row when the owner returns (round 6: E7 the cap, E8 not entitled; CUL-3026). In memory
// only: the server decides every request, so a stale hold costs one refused tap, never a send.
// Keyed by user and visit, and by the LOCAL day it was met: "More tomorrow" is never still shown
// the next day (pm-feature-review residual). `reset()` runs with the session wipe.

export type RowHold = 'cap' | 'not_entitled';

interface Held { kind: RowHold; day: string }

interface VisitSummaryState {
  userId: string | null;
  holds: Record<string, Held>;
  hold: (userId: string, visitId: string, kind: RowHold, now?: Date) => void;
  reset: () => void;
}

/** The local calendar day of `now`, 'YYYY-MM-DD'. */
export function localDay(now: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}

export const useVisitSummaryStore = create<VisitSummaryState>((set) => ({
  userId: null,
  holds: {},
  hold: (userId, visitId, kind, now = new Date()) =>
    set((s) => ({ userId, holds: { ...(s.userId === userId ? s.holds : {}), [visitId]: { kind, day: localDay(now) } } })),
  reset: () => set({ userId: null, holds: {} }),
}));

export function rowHoldFor(userId: string | null, visitId: string, now: Date = new Date()): RowHold | null {
  const s = useVisitSummaryStore.getState();
  if (!userId || s.userId !== userId) return null;
  const h = s.holds[visitId];
  return h && h.day === localDay(now) ? h.kind : null;
}
