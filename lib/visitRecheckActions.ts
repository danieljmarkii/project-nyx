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

/**
 * *Clear the recheck*. Writes, pushes and arms the *Undo*. Returns the date it cleared, or
 * null when the visit already named none (nothing written, and the snackbar says so).
 * `onChanged` runs after every write, the *Undo* included, so the host re-reads.
 */
export async function clearRecheckWithUndo(visitId: string, onChanged: () => void): Promise<string | null> {
  const show = useSnackbarStore.getState().show;
  const cleared = await clearVisitRecheck(visitId);
  onChanged();
  if (!cleared) {
    show({ message: 'The recheck was already cleared.' }, { delayMs: LINK_SNACKBAR_DELAY_MS });
    return null;
  }
  push();
  const date = formatVisitDate(cleared);
  show(
    {
      message: `Recheck cleared · ${date}`,
      actionLabel: 'Undo',
      onAction: async () => {
        try {
          const back = await restoreVisitRecheck(visitId, cleared);
          if (back) push();
          // A recheck set since the clear is the newer answer; the older date stays off.
          else show({ message: 'A newer recheck is set, so that one stays.' });
        } catch (err) {
          console.warn('[visit-recheck] undo failed:', err);
          show({ message: 'The recheck is still cleared. Set it again from the visit.' });
        }
        onChanged();
      },
    },
    { delayMs: LINK_SNACKBAR_DELAY_MS },
  );
  return cleared;
}
