import { useEffect, useRef } from 'react';
import { useAppActive } from './useAppActive';

// "The owner is back in the app" (CUL-2952). Returning from the background or unlocking the
// phone is NOT a navigation focus event, so a page that re-reads only on focus keeps drawing
// what it built before the phone was locked. On a page whose wording moves with the clock
// (the intake sentence becomes the floor ask at 24 hours) the stale line is the softer one.
//
// Fires on the switch from not active to `active`, never on mount: a page's first read is
// its own. iOS also reports `inactive` under Control Centre and a system alert, so those
// count as a return; a spare re-read is the cheap side of that trade.
export function useAppReturn(onReturn: () => void): void {
  const active = useAppActive();
  const wasActive = useRef(active);
  // The latest callback, so a caller need not memoise it and a return never runs a stale one.
  const latest = useRef(onReturn);
  latest.current = onReturn;

  useEffect(() => {
    const returned = active && !wasActive.current;
    wasActive.current = active;
    if (returned) latest.current();
  }, [active]);
}
