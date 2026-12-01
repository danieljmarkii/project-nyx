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

import { useSnackbarStore } from '../store/snackbarStore';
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

/** The snackbar this module armed last, so a host that is leaving can take back only its own. */
let armedUndo: object | null = null;

/**
 * Takes the *Undo* down when its host leaves (adversarial pass 1). An *Undo* tapped over
 * another screen would put the date back on the record while that screen, read a moment
 * before, went on showing none. A lapsed *Undo* loses nothing: the date can be set again.
 * Only this module's own snackbar is hidden, never one another surface armed since.
 */
export function dismissRecheckUndo(): void {
  const store = useSnackbarStore.getState();
  if (armedUndo && store.payload === armedUndo) store.hide();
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
  armedUndo = payload;
  show(payload, { delayMs: LINK_SNACKBAR_DELAY_MS });
  return cleared;
}
