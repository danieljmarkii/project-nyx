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

import type { OpenedLine, SendSet } from './visitSummaryModel';

interface SendStash { visitId: string; send: SendSet }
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

export function stashSend(visitId: string, send: SendSet): string {
  const k = key();
  sends.clear();
  sends.set(k, { visitId, send });
  return k;
}

/** The send set the sheet stashed for this visit under this key, once. Anything else is null. */
export function takeSend(k: string | undefined, visitId: string): SendSet | null {
  if (!k) return null;
  const s = sends.get(k);
  sends.delete(k);
  return s && s.visitId === visitId ? s.send : null;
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
