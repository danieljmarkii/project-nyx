// The recheck's corrections, as the sheet's hosts call them (Correct the visit, CUL-2822;
// spec §4.5 CV-06.1). The writers live in `lib/vetVisits.ts`; this module is what happens
// AROUND a write, shared by After the visit and the saved visit's page so the two cannot
// drift: the push, and the one safety net a clear gets.
//
// ONE NET PER DESTRUCTIVE ACTION (C-21). *Clear the recheck* acts at once and offers
// *Undo*; it never confirms. A lapsed *Undo* loses nothing the owner cannot type again.
//
// NO BOOKING IS EVER WRITTEN OR CANCELLED HERE. *Set* writes the date and creates no
// `vet_appointments` row; a clear leaves any booking standing (PM, 2026-12-01).

import { type SnackbarPayload, useSnackbarStore } from '../store/snackbarStore';
import { syncPendingVetVisits } from './sync';
import { clearVisitRecheck, formatVisitDate, restoreVisitRecheck, updateVisitDetails } from './vetVisits';
import { LINK_SNACKBAR_DELAY_MS } from './visitLinkActions';

function push(): void {
  syncPendingVetVisits().catch((err: unknown) => console.warn('[visit-recheck] push failed:', err));
}

/** *Set*: the date the vet named, on the visit, and nothing else. Throws when it did not save. */
export async function setVisitRecheck(visitId: string, dayKey: string): Promise<void> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dayKey)) throw new Error('setVisitRecheck: not a day key');
  await updateVisitDetails(visitId, { nextVisitAt: dayKey });
  push();
}

/** The *Undo* this module armed last, so a host that is leaving takes back only its own. */
let armedUndo: SnackbarPayload | null = null;
/**
 * The wait before the *Undo* shows (the sheet's dismiss), owned HERE and not handed to the
 * store as `delayMs`. The store cannot say whose show is pending, so a host leaving inside
 * the wait could neither cancel its own *Undo* nor avoid cancelling another surface's
 * (adversarial pass 2). A timer this module holds can only ever be its own.
 */
let pendingReveal: ReturnType<typeof setTimeout> | null = null;

function cancelPendingReveal(): void {
  if (pendingReveal) clearTimeout(pendingReveal);
  pendingReveal = null;
}

/**
 * Takes the *Undo* down when its host leaves (adversarial passes 1 and 2). An *Undo* tapped
 * over another screen would put the date back on the record while that screen, read a
 * moment before, went on showing none. A lapsed *Undo* loses nothing: the date can be set
 * again. Only this module's own *Undo* goes, shown or still waiting to show:
 *   - waiting: its own timer is cancelled, so it never appears;
 *   - shown: it is hidden without touching the store's timers, so a snackbar another
 *     surface has queued behind it (a take off's *Undo*) still arrives.
 */
export function dismissRecheckUndo(): void {
  cancelPendingReveal();
  const store = useSnackbarStore.getState();
  if (armedUndo && store.visible && store.payload === armedUndo) useSnackbarStore.setState({ visible: false });
  // Held for a completion card (CUL-3261): it must not return over the next screen either.
  if (armedUndo) store.forgetHeld(armedUndo);
  armedUndo = null;
}

/**
 * *Clear the recheck*. Writes, pushes and arms the *Undo*. Returns the date it cleared, or
 * null when nothing was cleared: the visit named none, or its date changed under the tap.
 *
 * `onChanged` runs after every write, the *Undo* included, with what the record now holds
 * when this module knows it (null after a clear, the date after an *Undo*), or `undefined`
 * when the host must re-read (a write that was refused).
 */
export async function clearRecheckWithUndo(
  visitId: string,
  onChanged: (held?: string | null) => void,
): Promise<string | null> {
  const show = useSnackbarStore.getState().show;
  const cleared = await clearVisitRecheck(visitId);
  if (!cleared) {
    onChanged(undefined);
    // Nothing was written. Either it was already clear or a newer date arrived; the
    // host's re-read shows which, so the sentence claims neither.
    show({ message: 'The recheck had already changed. Nothing was cleared.' }, { delayMs: LINK_SNACKBAR_DELAY_MS });
    return null;
  }
  onChanged(null);
  push();
  const date = formatVisitDate(cleared);
  const payload = {
    message: `Recheck cleared · ${date}`,
    actionLabel: 'Undo',
    onAction: async () => {
      armedUndo = null;
      try {
        const back = await restoreVisitRecheck(visitId, cleared);
        if (back) {
          push();
          onChanged(cleared);
          return;
        }
        // A newer recheck, or a visit that has gone: either way the older date stays off.
        show({ message: 'That recheck could not go back. Set it again from the visit.' });
      } catch (err) {
        console.warn('[visit-recheck] undo failed:', err);
        show({ message: 'The recheck is still cleared. Set it again from the visit.' });
      }
      onChanged(undefined);
    },
  };
  cancelPendingReveal();
  armedUndo = payload;
  pendingReveal = setTimeout(() => {
    pendingReveal = null;
    show(payload);
  }, LINK_SNACKBAR_DELAY_MS);
  return cleared;
}
