import { useCallback, useEffect, useRef, useState } from 'react';
import { useAllowlistFlag } from './useAppConfig';
import { useIsOnline } from './useIsOnline';
import { callSummarizeVisit, type DrawnSummary } from '../lib/visitSummary';

// The stored summary for one visit, fetched when the visit opens (CUL-3026; spec §7.4: never
// mirrored to the phone). Every state a reader can be in, never collapsed:
//
//   'off'      the flag is off for this caller: nothing is read and nothing renders
//              (acceptance 7). The hook makes no request in this state.
//   'offline'  no connection: nothing is read; the row says when the summary shows (E5).
//   'loading'  a read is in flight (E3's skeleton holds the card's height).
//   'none'     the server answered: this visit has no summary.
//   'summary'  the server answered with one.
//   'failed'   the read failed or answered something the decoder does not recognise. Never
//              drawn as 'none' (build rule 8): a stored summary may exist, so the card keeps
//              its place with Try again rather than offering a second, counted summary.
//
// A read that resolves after the visit changed (or after a newer read started) is dropped, so a
// slow answer for one visit never paints another.

export type VisitSummaryRead =
  | { status: 'off' }
  | { status: 'offline' }
  | { status: 'loading' }
  | { status: 'none' }
  | { status: 'summary'; summary: DrawnSummary }
  | { status: 'failed' };

export function useVisitSummary(visitId: string | null): {
  read: VisitSummaryRead;
  reload: () => void;
  /** Put a summary the screen already holds (a fresh write, or a delete) without a round trip. */
  settle: (next: DrawnSummary | null) => void;
} {
  const flagOn = useAllowlistFlag('visit_summary');
  const online = useIsOnline();
  const [read, setRead] = useState<VisitSummaryRead>({ status: 'loading' });
  const seqRef = useRef(0);

  const load = useCallback(async () => {
    if (!visitId) return;
    const seq = ++seqRef.current;
    setRead({ status: 'loading' });
    const result = await callSummarizeVisit('read', visitId);
    if (seq !== seqRef.current) return;
    if (result.kind === 'summary') setRead({ status: 'summary', summary: result.summary });
    else if (result.kind === 'none') setRead({ status: 'none' });
    // The server says the flag is off for this caller: the phone's copy was stale. Draw nothing.
    else if (result.kind === 'refused' && result.reason === 'flag_off') setRead({ status: 'off' });
    else setRead({ status: 'failed' });
  }, [visitId]);

  useEffect(() => {
    if (!flagOn || !visitId) {
      seqRef.current += 1;
      setRead({ status: 'off' });
      return;
    }
    if (!online) {
      seqRef.current += 1;
      setRead({ status: 'offline' });
      return;
    }
    void load();
  }, [flagOn, online, visitId, load]);

  const reload = useCallback(() => {
    if (flagOn && online) void load();
  }, [flagOn, online, load]);

  const settle = useCallback((next: DrawnSummary | null) => {
    seqRef.current += 1;
    setRead(next ? { status: 'summary', summary: next } : { status: 'none' });
  }, []);

  return { read: flagOn ? read : { status: 'off' }, reload, settle };
}
