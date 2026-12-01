import { useEffect, useRef } from 'react';
import { AppState, type AppStateStatus } from 'react-native';

// "The owner is back in the app" (CUL-2952). Returning from the background or unlocking the
// phone is NOT a navigation focus event, so a page that re-reads only on focus keeps drawing
// what it built before the phone was locked. On a page whose wording moves with the clock
// (the intake sentence becomes the floor ask at 24 hours) the stale line is the softer one.
//
// Fires on each switch to `active` from any other state. It listens to `AppState` itself and
// keeps the last state in a ref, never in React state: two changes inside one render batch
// (out and straight back) net to "no change" in state, and the return would be missed.
//
// A page's first read is its own, so nothing fires for a mount while active. A mount during
// a cold launch's `inactive` frames does fire once when the OS reaches `active`, and iOS
// reports `inactive` under Control Centre and a system alert, so those count as a return
// too. A spare re-read is the cheap side of that trade.
export function useAppReturn(onReturn: () => void): void {
  // The latest callback, so a caller need not memoise it and a return never runs a stale one.
  const latest = useRef(onReturn);
  latest.current = onReturn;

  useEffect(() => {
    let last: string | null | undefined = AppState.currentState;
    const sub = AppState.addEventListener('change', (next: AppStateStatus) => {
      const returned = next === 'active' && last !== 'active';
      last = next;
      if (returned) latest.current();
    });
    return () => sub.remove();
  }, []);
}
