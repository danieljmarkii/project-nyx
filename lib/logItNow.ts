// *Log it now*: a link whose log does not exist yet (Links CUL-3247, ruled 2026-12-17, option
// (a); spec docs/nyx-links-requirements.md §3.3, D-V2).
//
// THE HARM IT CLOSES. An owner films the cat vomiting, copies the link and opens Culprit. The
// *Add to which log?* sheet picked the latest log, so one tap filed the vomit clip on this
// morning's meal: the owner believed the vomit was recorded, no vomit log existed, and nothing
// could count it or warn from it. The sheet now offers a new log before any existing one, and
// this module carries the link across the log flow and onto the log it writes.
//
// THE HAND-OFF, as `lib/pastedLink.ts` holds a paste: one `{ petId, address }` in memory for one
// trip, never a route param (an address can be the key to a private clip, §6), never persisted,
// never logged. The route holds it as it opens the log flow; the log flow takes it once on
// mount, so a second open of the log flow finds nothing.
//
// NOTHING IS SAVED BEFORE CONFIRM. Holding writes nothing. The link is written only after the
// log flow's own confirm has put the new log on disk, and only onto that log. Anything else
// (the owner leaves without logging, logs a dose or a weight, which carry no Videos and links
// section, or switches to another pet in the flow) adds nothing, and the log flow says so.

import { addEventLink } from './eventLinks';
import { RICH_LINK_CARD_ON, showsLinksSection } from './linkCards';
import { applyLinkRead, startLinkRead } from './linkPreviewRun';
import { readLiveVisitToastSentence } from './visitClips';
import { useMomentStore } from '../store/momentStore';
import { boundCardWaitLeftMs, snackbarEpoch, useSnackbarStore } from '../store/snackbarStore';

export interface LogItNowHold {
  /** The pet the sheet was on: the log flow opens on it, and the link goes only to its log. */
  petId: string;
  /** The address, already checked by the sheet with the one address rule. */
  address: string;
}

/**
 * How long a hold waits for the log flow to mount. The route holds it at the navigation, so a
 * real open takes it within a frame or two; a hold whose log flow never opened must not ride
 * into a later, unrelated open of the log flow and land on that log.
 */
export const LOG_IT_NOW_HOLD_MS = 10_000;

let held: (LogItNowHold & { at: number }) | null = null;

/** The route, as it opens the log flow: hold the link for that one open. */
export function holdLogItNow(hold: LogItNowHold, nowMs: number = Date.now()): void {
  held = { petId: hold.petId, address: hold.address, at: nowMs };
}

/**
 * The log flow, once on mount. A second take is null. A stale one is `'stale'`: the owner
 * tapped *Log it now* and may be about to log believing the link goes on, so the log flow
 * attaches nothing and says the not-added line when it closes, where the owner can see it.
 * Never said here: this runs as the log modal opens, and a root line would sit under it.
 */
export function takeLogItNow(nowMs: number = Date.now()): LogItNowHold | 'stale' | null {
  const out = held;
  held = null;
  if (!out) return null;
  if (nowMs - out.at > LOG_IT_NOW_HOLD_MS) return 'stale';
  return { petId: out.petId, address: out.address };
}

/** What the new log was, as the log flow wrote it. */
export interface WrittenLog {
  eventId: string;
  petId: string;
  eventType: string;
}

export type LogItNowOutcome = 'added' | 'other-pet' | 'no-section' | 'failed';

/**
 * Said whenever the link did not reach a log: the owner left without logging, logged a dose or
 * a weight, switched pet, or the write failed. One line, true in every case; a log that was
 * written stands.
 */
export const LOG_IT_NOW_NOT_ADDED = 'The link you copied wasn’t added to a log.';

/**
 * Wait out the completion card the log flow raises (5 s, plus the 300 ms it waits for the
 * modal), so the line never sits over the card's Undo. Team call, Designer, on CUL-3247.
 */
export const LOG_IT_NOW_TOAST_AFTER_MS = 5300;

/** The dismissing modal clears first, as every root surface waits for it (snackbarStore). */
export const LOG_IT_NOW_AFTER_MODAL_MS = 300;

/**
 * Which way the hold goes, over facts in hand. Pure. The pet is compared by id: a switch to
 * another pet inside the log flow wrote that pet's log, and the clip is not that pet's.
 */
export function logItNowFits(hold: LogItNowHold, written: Pick<WrittenLog, 'petId' | 'eventType'>): LogItNowOutcome | null {
  if (written.petId !== hold.petId) return 'other-pet';
  if (!showsLinksSection(written.eventType)) return 'no-section';
  return null;
}

/**
 * After the log flow's confirm wrote `written`: add the held link to it. A new log holds no
 * items, so neither the duplicate nor the cap can refuse it. Never throws; the outcome is
 * returned and said.
 */
export function attachLogItNow(hold: LogItNowHold, written: WrittenLog): Promise<LogItNowOutcome> {
  return attachSaying(hold, written, sayLater);
}

/** One line, or the read that answers it when it is said. */
type Line = string | (() => Promise<string>);

async function attachSaying(
  hold: LogItNowHold,
  written: WrittenLog,
  say: (line: Line) => void,
): Promise<LogItNowOutcome> {
  const misfit = logItNowFits(hold, written);
  if (misfit) {
    say(LOG_IT_NOW_NOT_ADDED);
    return misfit;
  }
  let id: string;
  try {
    id = await addEventLink({ eventId: written.eventId, address: hold.address });
  } catch {
    say(LOG_IT_NOW_NOT_ADDED);
    return 'failed';
  }
  // The read's answer lands on the row whether or not anyone is still looking.
  void applyLinkRead(id, startLinkRead(hold.address), { thumbnail: RICH_LINK_CARD_ON }).catch(() => undefined);
  // Read when said, once the card is gone, never when written (CUL-3257): the card carries
  // Undo, and a write that stalled past it can land on a log the owner already undid. Only a row
  // a read answered is still live is *Added*; a gone one, or a read that fails or stalls, is
  // the not-added line: an *Added* about a row the owner undid is the harm, a not-added about
  // one still there costs a re-add the duplicate check answers.
  say(async () => (await readLiveVisitToastSentence(id)) ?? LOG_IT_NOW_NOT_ADDED);
  return 'added';
}

/**
 * How long the log flow waits for the attach before it leaves (CUL-3252). The attach is two
 * local statements, done in a few ms, so a real write lands inside it and a record opened next
 * still holds the link. A stalled write must never hold the leave: the completion card can
 * carry a call-today line, and a late warning is the harm. Team call, Engineer: 250 ms sits
 * inside the 300 ms the card already waits for the modal, so a quick write adds no visible lag.
 */
export const LOG_IT_NOW_WRITE_BOUND_MS = 250;

/**
 * The outer ceiling on a write the log flow stopped waiting for (CUL-3257). A write still
 * pending here is said as not added, and its own line, should it land later, is never said:
 * the owner hears one line about the link, never silence and never two. The hold's own
 * window, well past the card's 5.3 s, so a slow write that does land is still said as itself.
 */
export const LOG_IT_NOW_WRITE_CEILING_MS = LOG_IT_NOW_HOLD_MS;

/**
 * `attachLogItNow`, waited on for at most `boundMs`. Past the bound it answers `'pending'` and
 * the write finishes in the background, saying its own add or not-added line when it settles,
 * unless it is still pending at `ceilingMs`: then the not-added line is said there and the
 * write's own is dropped. Never throws, never rejects.
 */
export function attachLogItNowWithin(
  hold: LogItNowHold,
  written: WrittenLog,
  boundMs: number = LOG_IT_NOW_WRITE_BOUND_MS,
  ceilingMs: number = LOG_IT_NOW_WRITE_CEILING_MS,
): Promise<LogItNowOutcome | 'pending'> {
  // One line per attach: whichever of the write and the ceiling speaks first owns it.
  let spoken = false;
  let ceiling: ReturnType<typeof setTimeout> | undefined;
  const sayOnce = (line: Line, delayMs?: number): void => {
    if (spoken) return;
    spoken = true;
    clearTimeout(ceiling);
    sayLater(line, delayMs);
  };
  ceiling = setTimeout(() => sayOnce(LOG_IT_NOW_NOT_ADDED, 0), ceilingMs);
  // attachSaying never throws; were it to, the owner still hears the link went nowhere.
  const write: Promise<LogItNowOutcome> = attachSaying(hold, written, sayOnce).catch(() => {
    sayOnce(LOG_IT_NOW_NOT_ADDED);
    return 'failed' as const;
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const bound = new Promise<'pending'>((resolve) => {
    timer = setTimeout(() => resolve('pending'), boundMs);
  });
  return Promise.race([write, bound]).finally(() => clearTimeout(timer));
}

/**
 * The log flow left with the hold untaken (or stale). When a log was written its card is up, so
 * the line waits it out; a leave without logging raised none, so the line waits for the modal.
 */
export function sayLogItNowNotAdded(afterCard: boolean): void {
  sayLater(LOG_IT_NOW_NOT_ADDED, afterCard ? LOG_IT_NOW_TOAST_AFTER_MS : LOG_IT_NOW_AFTER_MODAL_MS);
}

/**
 * How long a sentence read may take. The read is a handful of local statements; one that
 * stalls must not leave the owner with nothing, and an unanswered read cannot show the row is
 * still there, so it is the not-added line, never an *Added* (CUL-3257).
 */
export const LOG_IT_NOW_READ_BOUND_MS = 2000;

/**
 * The longest a line waits on completion cards: a card's longest dwell (a call line's 8 s)
 * after its longest pause (20 s), with room, counted from the card's last re-arm (CUL-3286): a
 * touch late in the dwell re-arms the card, and the wait with it. A card still up past it, its
 * hide come due, is stuck (an Undo whose reversal never settled), and the owner must still hear
 * about the link.
 */
export const LOG_IT_NOW_CARD_WAIT_CEILING_MS = 30_000;

/** How long a shown line watches for a card rising under it before it lets go. */
const LOG_IT_NOW_LINE_WATCH_MS = 60_000;

/** A completion card is up, or about to be (the picker path's reveal gap). */
function cardInBerth(): boolean {
  const m = useMomentStore.getState();
  return m.visible || m.incoming !== null;
}

/**
 * Run `fn` once no completion card is in the berth (CUL-3257). The Snackbar shares the card's
 * berth and draws over it, and a card can hold a call line for 8 s or more, be re-armed by a
 * late floor line, or be paused: a link line said on a timer alone could cover it. Waiting on
 * the card also means its Undo is over before the line reads its row. Bounded, so a stuck
 * card never silences the line.
 */
function whenNoCard(fn: (cardStuck: boolean) => void): void {
  if (!cardInBerth()) {
    fn(false);
    return;
  }
  let done = false;
  const finish = (cardStuck: boolean): void => {
    if (done) return;
    done = true;
    stop();
    clearTimeout(ceiling);
    fn(cardStuck);
  };
  const stop = useMomentStore.subscribe(() => {
    if (!cardInBerth()) finish(false);
  });
  // A card still counting down when the ceiling runs out is live, not stuck: wait on.
  const atCeiling = (): void => {
    const left = boundCardWaitLeftMs(LOG_IT_NOW_CARD_WAIT_CEILING_MS);
    if (left > 0 && cardInBerth()) ceiling = setTimeout(atCeiling, left);
    else finish(true);
  };
  let ceiling = setTimeout(atCeiling, LOG_IT_NOW_CARD_WAIT_CEILING_MS);
}

/** The line's answer, a read bounded so it can never leave the owner with silence. */
function answerOf(line: () => Promise<string>): Promise<string> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const bound = new Promise<string>((resolve) => {
    timer = setTimeout(() => resolve(LOG_IT_NOW_NOT_ADDED), LOG_IT_NOW_READ_BOUND_MS);
  });
  return Promise.race([line().catch(() => LOG_IT_NOW_NOT_ADDED), bound]).finally(() => clearTimeout(timer));
}

/**
 * Show one answered line POLITELY: it never cancels an unrelated line that is up or about to
 * reveal, and it never reveals over a card (it queues behind both). Should a card rise while
 * it is up, the line steps aside for it and is said again once the card has gone, so a call
 * line is never under it and the owner still hears about the link.
 */
function showClear(message: string, epoch: number, cardStuck: boolean): void {
  const payload = { message };
  useSnackbarStore.getState().show(payload, {
    polite: true,
    epoch,
    // Past the card ceiling the card is stuck; the line no longer waits on it.
    yieldWhile: cardStuck ? undefined : cardInBerth,
  });
  if (cardStuck) return;
  // Watch from the reveal (the line may queue first) until the line goes: its dwell, a
  // replace, a sign-out. A line the store dropped (said already, an older account) never
  // reveals, so the watch also ends on its own.
  let revealed = false;
  const stop = (): void => { stopCard(); stopBar(); clearTimeout(giveUp); };
  const stopBar = useSnackbarStore.subscribe((s) => {
    const ours = s.visible && s.payload === payload;
    if (!revealed) revealed = ours;
    else if (!ours) stop();
  });
  const giveUp = setTimeout(stop, LOG_IT_NOW_LINE_WATCH_MS);
  const now = useSnackbarStore.getState();
  revealed = now.visible && now.payload === payload;
  const stopCard = useMomentStore.subscribe(() => {
    if (!cardInBerth()) return;
    if (!useSnackbarStore.getState().withdraw(payload)) return;
    stop();
    whenNoCard((stuck) => showClear(message, epoch, stuck));
  });
}

/**
 * Wait, then wait out any completion card, then answer the line, then show it clear of every
 * card and every other line (CUL-3257). Every line is said.
 */
function sayLater(line: Line, delayMs: number = LOG_IT_NOW_TOAST_AFTER_MS): void {
  // A line raised before a sign-out is the previous account's: the store drops it.
  const epoch = snackbarEpoch();
  const say = (): void =>
    whenNoCard((stuck) => {
      if (typeof line === 'string') showClear(line, epoch, stuck);
      else void answerOf(line).then((message) => showClear(message, epoch, stuck));
    });
  if (delayMs > 0) setTimeout(say, delayMs);
  else say();
}
