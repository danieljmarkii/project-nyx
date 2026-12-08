// What a visit summary screen is handed, kept in memory and out of the URL (CUL-3026;
// rls-privacy-reviewer B1 and its residual on the source screen).
//
// WHY NOT ROUTE PARAMS. The app has a URL scheme, and Expo Router routes every path, so anything a
// screen reads from its params can be typed by a link from outside the app. A send set in the URL
// let `nyx:///vet-visits/summary/<id>?mode=write&docs=…` send an owner's notes and paperwork to the
// AI with no sheet and no tick; a line's words in the URL let a link draw "The summary says …"
// over a real visit's notes in words the summary never held.
//
// So the sheet stashes what the owner ticked here and passes only an opaque key; the screen takes
// it once (C-22: consumed, so a re-render or a second mount never sends it again). A key with no
// stash behind it, which is what any outside link carries, sends nothing: the screen reads instead.
// The source screen's line is stashed the same way and peeked (it re-renders), never consumed.
// Nothing here is persisted; a killed app forgets it, which costs one tap.

import type { OpenedLine, SendSet, SummaryPrevious } from './visitSummaryModel';

interface SendStash { visitId: string; send: SendSet; update: boolean }
interface LineStash { visitId: string; line: OpenedLine; earlier: boolean }

const sends = new Map<string, SendStash>();
const lines = new Map<string, LineStash>();
/** A source screen can be stacked a few deep; older lines are dropped, never grown without bound. */
const MAX_LINES = 20;
let seq = 0;

function key(): string {
  seq += 1;
  return `${Date.now().toString(36)}-${seq.toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function stashSend(visitId: string, send: SendSet, update = false): string {
  const k = key();
  sends.clear();
  sends.set(k, { visitId, send, update });
  return k;
}

/** The send set the sheet stashed for this visit under this key, once, and whether it updates a
 *  stored summary (its failed state then says the earlier one is still here). Anything else is null. */
export function takeSend(k: string | undefined, visitId: string): { send: SendSet; update: boolean } | null {
  if (!k) return null;
  const s = sends.get(k);
  sends.delete(k);
  return s && s.visitId === visitId ? { send: s.send, update: s.update } : null;
}

export function stashLine(visitId: string, line: OpenedLine, earlier: boolean): string {
  const k = key();
  lines.set(k, { visitId, line, earlier });
  while (lines.size > MAX_LINES) {
    const oldest = lines.keys().next().value;
    if (oldest === undefined) break;
    lines.delete(oldest);
  }
  return k;
}

export function peekLine(k: string | undefined): LineStash | null {
  return k ? lines.get(k) ?? null : null;
}

/** The sign-out wipe: a stashed line holds the previous account's words. */
export function clearVisitSummaryHandoffs(): void {
  sends.clear();
  lines.clear();
  notesRequest = null;
  updateRequest = null;
}

// E2's *Add what the vet said*: the summary screen goes back to the visit and asks it to open its
// Notes sheet once. A one-shot request taken on the visit page's next focus (C-22).
let notesRequest: string | null = null;

export function requestNotesEdit(visitId: string): void {
  notesRequest = visitId;
}

export function takeNotesEdit(visitId: string): boolean {
  if (notesRequest !== visitId) return false;
  notesRequest = null;
  return true;
}

// C4's *Update the summary* at the foot of the summary (CUL-3027): the screen goes back to the
// visit and asks its summary slot to open the Update sheet once, with the ticks the summary it was
// showing read. Taken on the slot's next focus (C-22). Ids only, never words.
let updateRequest: { visitId: string; previous: SummaryPrevious | undefined } | null = null;

export function requestUpdate(visitId: string, previous: SummaryPrevious | undefined): void {
  updateRequest = { visitId, previous };
}

/** The request for this visit, once; null when there is none. */
export function takeUpdate(visitId: string): { previous: SummaryPrevious | undefined } | null {
  if (!updateRequest || updateRequest.visitId !== visitId) return null;
  const { previous } = updateRequest;
  updateRequest = null;
  return { previous };
}
