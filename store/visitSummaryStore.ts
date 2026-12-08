import { create } from 'zustand';

// A refusal about the ACCOUNT, not one try, met on the summary screen and shown on the visit
// page's row when the owner returns (round 6: E7 the cap, E8 not entitled; CUL-3026). In memory
// only: the server decides every request, so a stale hold costs one refused tap, never a send.
// Keyed by user and visit; `reset()` runs with the session wipe.

export type RowHold = 'cap' | 'not_entitled';

interface VisitSummaryState {
  userId: string | null;
  holds: Record<string, RowHold>;
  hold: (userId: string, visitId: string, kind: RowHold) => void;
  reset: () => void;
}

export const useVisitSummaryStore = create<VisitSummaryState>((set) => ({
  userId: null,
  holds: {},
  hold: (userId, visitId, kind) =>
    set((s) => ({ userId, holds: { ...(s.userId === userId ? s.holds : {}), [visitId]: kind } })),
  reset: () => set({ userId: null, holds: {} }),
}));

export function rowHoldFor(userId: string | null, visitId: string): RowHold | null {
  const s = useVisitSummaryStore.getState();
  return userId && s.userId === userId ? s.holds[visitId] ?? null : null;
}
