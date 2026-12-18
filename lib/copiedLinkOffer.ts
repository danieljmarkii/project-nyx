// When Home's copied-link offer stays away (Links PR-15, CUL-3224; spec
// docs/nyx-links-requirements.md §3.3): dismissed or used, until the app next goes to the
// background. Held here, not in the card, because Home unmounts its card when another tab
// is in front and the owner's ✕ must outlive that.
//
// The background watch starts the first time the offer mounts, which is only ever on a phone
// with Apple's paste button (`CopiedLinkOfferSlot`): without it no listener exists.

import { AppState } from 'react-native';

let away = false;
let watching = false;

export function pastedLinkOfferAway(): boolean {
  return away;
}

export function sendPastedLinkOfferAway(): void {
  away = true;
}

/** Idempotent. The app going to the background brings the offer back on the next return. */
export function watchPastedLinkOfferReturn(): void {
  if (watching) return;
  watching = true;
  AppState.addEventListener('change', (s) => {
    if (s === 'background') away = false;
  });
}

/** Tests only. */
export function __resetPastedLinkOfferForTest(): void {
  away = false;
  watching = false;
}
