import { useEffect, useRef, useState } from 'react';
import { useAppActive } from './useAppActive';
import { nextRebuildAtMs } from '../lib/visitClock';

// A page left open rebuilds itself as the clock passes (CUL-2954). One timer, armed only while
// the page is the focused one and the app is active (a backgrounded timer may never fire on
// iOS, and the return to the app is `useAppReturn`'s rebuild), for the earliest of the page's
// own `marks`, local midnight and the ceiling (`lib/visitClock.ts`). It re-arms after each
// fire, so a rebuild whose marks come back the same (a failed read) still has a next one.
//
// `marks` are compared by value, so a caller may build the array each render.
export function useRebuildAt(enabled: boolean, marks: readonly (number | null | undefined)[], onDue: () => void): void {
  const active = useAppActive();
  // The latest callback, so a fire never runs a stale one and the caller need not memoise it.
  const latest = useRef(onDue);
  latest.current = onDue;
  const [fired, setFired] = useState(0);
  const marksKey = marks.map((m) => (typeof m === 'number' && Number.isFinite(m) ? String(m) : '-')).join(',');

  useEffect(() => {
    if (!enabled || !active) return;
    const now = Date.now();
    const parsed = marksKey.split(',').map((s) => (s === '-' || s === '' ? null : Number(s)));
    const at = nextRebuildAtMs(now, parsed);
    const timer = setTimeout(() => {
      latest.current();
      setFired((n) => n + 1);
    }, Math.max(0, at - now));
    return () => clearTimeout(timer);
  }, [enabled, active, marksKey, fired]);
}
