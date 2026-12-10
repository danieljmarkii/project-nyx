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
import { getIsOnline } from './network';
import { syncNow, syncPendingDietTrials, syncPendingMedications, syncPendingVetDocuments } from './sync';
import { refileVetDocumentUnderVisit, takeVetDocumentOffVisit } from './vetDocumentLibrary';
import { takeOffVisitKeepingOrigin, undoTakeOff } from './vetVisits';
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

/**
 * The take off refused (CUL-3089, PM ruling A2): the phone has not yet pulled whether the
 * course was saved from a visit, and taking it off now could lose that for good.
 */
export const TAKE_OFF_SYNCING_MESSAGE = 'Still syncing this visit. Try again in a moment.';

/**
 * The same refusal offline (CUL-3101): no pull can land until the phone is back online, so
 * "in a moment" would be untrue.
 */
export const TAKE_OFF_OFFLINE_MESSAGE = "This visit hasn't finished syncing. Try again when you're back online.";

/**
 * What a refusal says, and the pull it starts (CUL-3101). Online, it starts a sync cycle
 * (push, then pull: `syncNow` keeps its own one-at-a-time guard), so the re-pull the take off
 * waits on is under way when the owner tries again. Offline there is nothing to start.
 */
async function refusalMessage(): Promise<string> {
  if (!(await getIsOnline())) return TAKE_OFF_OFFLINE_MESSAGE;
  syncNow().catch((err: unknown) => console.warn('[visit-links] sync after a refused take off failed:', err));
  return TAKE_OFF_SYNCING_MESSAGE;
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
  // CUL-3037: the Undo puts back the visit summary origin with the link, or a course saved
  // from a summary would come back as one linked by hand and quiet findings again. CUL-3089:
  // the origin is read and cleared in one compare-and-set, and when the phone cannot know it
  // (the origin re-pull is still pending) nothing is taken off.
  const res = await takeOffVisitKeepingOrigin(item.kind, item.id, visitId);
  onChanged();
  if (res.status === 'syncing') {
    show({ message: await refusalMessage() }, { delayMs: LINK_SNACKBAR_DELAY_MS });
    return false;
  }
  if (res.status === 'gone') {
    show({ message: `${item.title} was already off this visit.` }, { delayMs: LINK_SNACKBAR_DELAY_MS });
    return false;
  }
  const origin = res.origin;
  pushLinkWrite(item.kind);
  show(
    {
      message: offVisitMessage(item.title),
      actionLabel: 'Undo',
      onAction: async () => {
        try {
          const back = await undoTakeOff(item.kind, item.id, visitId, origin);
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
 * (CV-05.4). Deleting a file is Vet Files' action, never this one. Both writes are
 * compare-and-set (`lib/vetDocumentLibrary.ts`): the take off lands only while the
 * document is still filed here, and the *Undo* only while it is still unfiled and the
 * visit still stands. Returns whether it was taken off.
 */
export async function takeDocumentOffVisit(
  document: { groupId: string; title: string },
  visitId: string,
  onChanged: () => void,
): Promise<boolean> {
  const show = useSnackbarStore.getState().show;
  const took = await takeVetDocumentOffVisit(document.groupId, visitId);
  onChanged();
  if (!took) {
    show({ message: `${document.title} was already off this visit.` }, { delayMs: LINK_SNACKBAR_DELAY_MS });
    return false;
  }
  pushLinkWrite('document');
  show(
    {
      message: offVisitMessage(document.title),
      actionLabel: 'Undo',
      onAction: async () => {
        try {
          const back = await refileVetDocumentUnderVisit(document.groupId, visitId);
          if (back) pushLinkWrite('document');
          else show({ message: `${document.title} could not go back on this visit. File it again from Vet Files.` });
        } catch (err) {
          console.warn('[visit-links] document undo failed:', err);
          show({ message: `${document.title} is still off this visit. File it again from Vet Files.` });
        }
        onChanged();
      },
    },
    { delayMs: LINK_SNACKBAR_DELAY_MS },
  );
  return true;
}
