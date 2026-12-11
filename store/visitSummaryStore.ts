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
// summary. Each write holds its own token, so a write settling after the session wipe, or beside
// a later one, clears only itself. A mark expires after WRITE_MARK_MS: a request that never settles
// (a socket lost while the app slept) must not hold the row shut, or hide a summary, until restart.

export type RowHold = 'cap' | 'not_entitled';

interface Held { kind: RowHold; day: string }

interface VisitSummaryState {
  userId: string | null;
  holds: Record<string, Held>;
  /** Writes unsettled on this phone, by token: whose visit, and when it began (ms). */
  writing: Record<string, { key: string; since: number }>;
  hold: (userId: string, visitId: string, kind: RowHold, now?: Date) => void;
  /** Marks a write in flight; hand the token back to `endWrite`. */
  beginWrite: (userId: string, visitId: string, now?: number) => string;
  endWrite: (token: string) => void;
  reset: () => void;
}

export function writeKey(userId: string, visitId: string): string {
  return `${userId}:${visitId}`;
}

/**
 * How long a write may hold the row before the phone stops believing it (CUL-3051). Past the Edge
 * Function's wall clock limit (400 s on a paid plan, 150 s on free), so the server cannot still be
 * writing when the mark lapses: the row a lapse brings back never spends a second summary beside a
 * live one.
 */
export const WRITE_MARK_MS = 7 * 60_000;

let nextToken = 0;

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
  beginWrite: (userId, visitId, now = Date.now()) => {
    nextToken += 1;
    const token = `w${nextToken}`;
    set((s) => ({ writing: { ...s.writing, [token]: { key: writeKey(userId, visitId), since: now } } }));
    return token;
  },
  // A token the wipe already cleared is a no op: it never clears a later write.
  endWrite: (token) =>
    set((s) => {
      if (!(token in s.writing)) return s;
      const writing = { ...s.writing };
      delete writing[token];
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

/**
 * When the newest unlapsed write for this user and visit began (ms), or null when none is in
 * flight (CUL-3051). A caller that draws from it re-checks at `since + WRITE_MARK_MS`.
 */
export function writingSince(
  s: Pick<VisitSummaryState, 'writing'>, userId: string | null, visitId: string, now: number = Date.now(),
): number | null {
  if (!userId) return null;
  const k = writeKey(userId, visitId);
  let newest: number | null = null;
  for (const w of Object.values(s.writing)) {
    if (w.key !== k || now - w.since >= WRITE_MARK_MS) continue;
    if (newest === null || w.since > newest) newest = w.since;
  }
  return newest;
}

export function isWriting(
  s: Pick<VisitSummaryState, 'writing'>, userId: string | null, visitId: string, now: number = Date.now(),
): boolean {
  return writingSince(s, userId, visitId, now) !== null;
}
