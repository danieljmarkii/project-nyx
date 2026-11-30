// The visit page's link corrections, as the sheets call them (Correct the visit, CUL-2821;
// spec §4.5, CV-05.2 to CV-05.4).
//
// The writers and the rule live in `lib/vetVisits.ts` and `lib/visitClaim.ts`. This module
// is what happens AROUND a write, shared by the three sheets so they cannot drift: the
// push that carries the link to the server (the vet report reads it there), and the one
// safety net a take off gets.
//
// ONE NET PER DESTRUCTIVE ACTION (C-21). *Take off this visit* acts at once and offers
// *Undo*; it never confirms. That is earned by O1: an item taken off can always be
// attached again, so nothing is lost if the snackbar lapses. A move is not destructive
// and carries neither.

import { useSnackbarStore } from '../store/snackbarStore';
import { syncPendingDietTrials, syncPendingMedications, syncPendingVetDocuments } from './sync';
import { linkVetDocumentVisit } from './vetDocumentLibrary';
import { takeOffVisit, undoTakeOff } from './vetVisits';
import type { ClaimItemKind } from './visitClaim';

/** A sheet dismisses before its snackbar shows, or the root overlay flashes behind it on iOS. */
export const LINK_SNACKBAR_DELAY_MS = 350;

/** Carry a link write to the server. Fire and forget: the row is queued either way. */
export function pushLinkWrite(kind: ClaimItemKind | 'document'): void {
  const push =
    kind === 'course' ? syncPendingMedications : kind === 'trial' ? syncPendingDietTrials : syncPendingVetDocuments;
  push().catch((err: unknown) => console.warn('[visit-links] push failed:', err));
}

export function offVisitMessage(title: string): string {
  return `Off this visit · ${title}`;
}

interface TakeOffItem {
  kind: ClaimItemKind;
  id: string;
  title: string;
}

/**
 * *Take off this visit* for a medication or trial. Writes, pushes, and arms the *Undo*.
 * Returns whether the link was taken off; `false` means the item no longer named this
 * visit, which the snackbar says instead of offering an *Undo* that would attach it.
 * `onChanged` runs after every write, the *Undo* included, so the page re-reads.
 */
export async function takeItemOffVisit(item: TakeOffItem, visitId: string, onChanged: () => void): Promise<boolean> {
  const show = useSnackbarStore.getState().show;
  const took = await takeOffVisit(item.kind, item.id, visitId);
  onChanged();
  if (!took) {
    show({ message: `${item.title} was already off this visit.` }, { delayMs: LINK_SNACKBAR_DELAY_MS });
    return false;
  }
  pushLinkWrite(item.kind);
  show(
    {
      message: offVisitMessage(item.title),
      actionLabel: 'Undo',
      onAction: async () => {
        try {
          const back = await undoTakeOff(item.kind, item.id, visitId);
          if (back) pushLinkWrite(item.kind);
          else show({ message: `${item.title} could not go back on this visit. Add it again from the visit.` });
        } catch (err) {
          console.warn('[visit-links] undo failed:', err);
          show({ message: `${item.title} is still off this visit. Add it again from the visit.` });
        }
        onChanged();
      },
    },
    { delayMs: LINK_SNACKBAR_DELAY_MS },
  );
  return true;
}

/**
 * *Take off this visit* for a document: the file stays in Vet Files with no visit
 * (CV-05.4). Deleting a file is Vet Files' action, never this one. The link goes through
 * `linkVetDocumentVisit`, the one writer of that column.
 */
export async function takeDocumentOffVisit(
  document: { groupId: string; title: string },
  visitId: string,
  onChanged: () => void,
): Promise<void> {
  const show = useSnackbarStore.getState().show;
  await linkVetDocumentVisit(document.groupId, null);
  pushLinkWrite('document');
  onChanged();
  show(
    {
      message: offVisitMessage(document.title),
      actionLabel: 'Undo',
      onAction: async () => {
        try {
          await linkVetDocumentVisit(document.groupId, visitId);
          pushLinkWrite('document');
        } catch (err) {
          console.warn('[visit-links] document undo failed:', err);
          show({ message: `${document.title} is still off this visit. File it again from Vet Files.` });
        }
        onChanged();
      },
    },
    { delayMs: LINK_SNACKBAR_DELAY_MS },
  );
}
