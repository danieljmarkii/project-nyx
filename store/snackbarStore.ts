import { create } from 'zustand';

// A minimal, general-purpose snackbar: a transient bottom message with an
// optional single action (e.g. Undo). Root-mounted (<Snackbar/> in app/_layout),
// so it survives the dismissal of the modal that triggered it — the food-detail
// "Remove from library" archives, dismisses its modal, then arms this over the
// Foods tab underneath (B-005 PR 2, the Linear/Gmail undo-over-confirm pattern).
//
// Deliberately NOT folded into momentStore: that store carries the *earned
// completion* surfaces (the celebrate/calm beat + meal/med cards) with their own
// payload shapes and warmth. A snackbar is a neutral, reversible-action carrier —
// a different job, so a different store, rather than a fourth momentStore kind.

export interface SnackbarPayload {
  message: string;
  // When both are present, the action button renders. onAction may be async; it
  // runs after the snackbar dismisses (so an action that re-arms the snackbar —
  // e.g. Undo failing and offering to retry — isn't immediately overwritten).
  actionLabel?: string;
  onAction?: () => void | Promise<void>;
}

interface ShowOpts {
  // Delay the reveal so a dismissing modal clears first (matches momentStore's
  // delayMs pattern) — otherwise the root overlay flashes behind the modal on iOS.
  delayMs?: number;
  durationMs?: number;
  // A POLITE line never replaces another (CUL-3257). Show clears the bar's timers, so a
  // line that lands late (a background write settling seconds after its screen closed)
  // would otherwise cancel whatever unrelated line is up or about to reveal. A polite line
  // reveals at once when the bar is free; when a line is showing or waiting, it queues and
  // reveals after that line hides. An ordinary show still replaces, a polite one included.
  polite?: boolean;
  // The epoch the line was raised in (`snackbarEpoch()`). A line raised before the last
  // `hide()` (the sign-out teardown, its one caller) is never revealed: it belongs to the
  // account that left.
  epoch?: number;
  // A polite line never reveals while this answers true (a completion card in its berth): it
  // waits in the queue and is offered again until it answers false, and its caller withdraws it
  // for a card that rises under it (lib/logItNow.ts). A polite line WITHOUT it does not wait
  // for a card, but once up it steps aside for one as an ordinary line does (CUL-3261).
  yieldWhile?: () => boolean;
}

interface SnackbarState {
  visible: boolean;
  payload: SnackbarPayload | null;
  // Counts reveals. A line said again after a card is the same payload (callers match their
  // own line by identity: lib/visitRecheckActions.ts, components/links/LinksSection.tsx), so
  // the bar speaks each reveal by this count, never by the payload object.
  shown: number;
  show: (payload: SnackbarPayload, opts?: ShowOpts) => void;
  hide: () => void;
  // Take down THIS line only, if it is the one up, and hand the bar to the queue. Returns
  // whether it was up. A polite line uses it to step aside for a card raised under it.
  withdraw: (payload: SnackbarPayload) => boolean;
  // Drop THIS line if it is waiting out a card, so it never returns. Returns whether it was
  // held. A host that takes its line down when it leaves calls it beside its own hide.
  forgetHeld: (payload: SnackbarPayload) => boolean;
  // Dismiss, then fire the payload's action. No-op if there's no action.
  runAction: () => void;
}

// Undo window — the Gmail/Linear "Undo send" dwell. Matches the meal card's 5s so
// the two transient bottom surfaces feel consistent.
const DEFAULT_DURATION_MS = 5000;

// A line that offers an action (an Undo, above all), revealed while a screen reader or another
// assistive service is on, stays up at least this long (CUL-3215). Five seconds is gone before
// VoiceOver finishes the sentence, and Undo is the last element of a root overlay. The same
// question, so the same value, as LOOK_DWELL_SCREEN_READER_MS (components/surfaces/home/
// LookHeader.tsx, CUL-1224): time to hear that a write happened, then find and use Undo (WCAG
// 2.2.1). Team call on the issue: a longer dwell, never focus moved to Undo, which would pull
// the owner off wherever they were. A line with no action, or any line with assistive tech
// off, keeps its own duration exactly.
export const SNACKBAR_ASSISTIVE_DWELL_MS = 30_000;

// Assistive tech on or off, as the root Snackbar last read it from the OS (components/ui/
// Snackbar.tsx). A device setting, so it survives `hide()` and sign-out.
let assistive = false;

function dwellFor(payload: SnackbarPayload, durationMs: number): number {
  const offersAction = !!payload.actionLabel && !!payload.onAction;
  return assistive && offersAction ? Math.max(durationMs, SNACKBAR_ASSISTIVE_DWELL_MS) : durationMs;
}

/**
 * Whether assistive tech is on, as the root Snackbar last read it. Read-only, for the
 * completion cards' Undo (store/momentStore.ts, CUL-3274): one OS read feeds both
 * bottom surfaces, never a second listener.
 */
export function isSnackbarAssistive(): boolean {
  return assistive;
}

// Set inside the store, called by `setSnackbarAssistive`.
let onAssistiveChange: () => void = () => {};

/**
 * Tell the bar whether a screen reader or another assistive service is on. The root Snackbar
 * calls it with the OS's answer and on every change. Turning it on while an action line is up
 * gives that line the full assistive dwell from now.
 */
export function setSnackbarAssistive(on: boolean): void {
  if (on === assistive) return;
  assistive = on;
  onAssistiveChange();
}

// Module-scoped so a rapid second show cleanly cancels the prior timers rather
// than racing two hides (mirrors momentStore's timer discipline).
let hideTimer: ReturnType<typeof setTimeout> | null = null;
let showTimer: ReturnType<typeof setTimeout> | null = null;

function clearTimers() {
  if (hideTimer) { clearTimeout(hideTimer); hideTimer = null; }
  if (showTimer) { clearTimeout(showTimer); showTimer = null; }
}

// The completion cards share this bar's berth (TAB_HEIGHT + 64) and the bar draws over them
// (CUL-3261). A card can hold a floor call line for 8 s, and that line's one-shot budget is
// spent at reveal, so a line drawn under the bar is a warning spent unseen. The bar therefore
// yields its berth to a card: the same predicate CUL-3257's Log it now lines yield on (a card
// up, or about to be on the picker path's reveal gap).
//
// The card store binds itself here (`bindSnackbarBerth(useMomentStore)` at the foot of
// store/momentStore.ts) rather than this store importing it: the card store pulls in the
// record's whole write path, and every screen that raises a line imports this one.
export interface CardBerth {
  getState: () => { visible: boolean; incoming: unknown; payload: unknown };
  subscribe: (listener: () => void) => () => void;
}
let berth: CardBerth | null = null;
let unbindBerth: (() => void) | null = null;

function cardInBerth(): boolean {
  if (!berth) return false;
  const m = berth.getState();
  return m.visible || m.incoming !== null;
}

// Which card holds the berth: the one about to reveal, else the one up. Keyed by the record it
// confirms and the call it carries: a chip patch is the same card, while a second log's card,
// or a call line that lands late on the same card (lib/incidentFloorArrival.ts), is a new one
// a line must step aside for (adversarial pass 2, B2). A patch only ever raises the tier, so
// the key moves at most twice per card.
function cardInBerthKey(): unknown {
  if (!berth) return null;
  const m = berth.getState();
  const card = m.incoming ?? (m.visible ? m.payload : null);
  if (card === null || card === undefined) return null;
  const { eventId, floorLine } = card as { eventId?: unknown; floorLine?: { tier?: unknown } | null };
  if (typeof eventId !== 'string') return card;
  return `${eventId}:${String(floorLine?.tier ?? '')}`;
}

// The two card numbers the wait is built from, mirrored from store/momentStore.ts (which
// imports this store, so a value import would cycle; snackbarStore.cardBerth.test.ts pins
// both against it: the dwell through FLOOR_LINE_DWELL_MS, the pause ceiling against its source). FLOOR_LINE_DWELL_MS: a call line's dwell, a card's longest with
// assistive tech off. PAUSE_CEILING_MS: the longest a touch holds a card before its dwell
// resumes. Same question here, so the same values.
const CARD_CALL_LINE_DWELL_MS = 8_000;
export const SNACKBAR_CARD_PAUSE_CEILING_MS = 20_000;
// Room past the card's own window: the picker path's reveal gap, a late timer.
const CARD_WAIT_ROOM_MS = 2_000;

// The longest an ordinary line waits on a card. Same question, so the same value, as
// LOG_IT_NOW_CARD_WAIT_CEILING_MS (lib/logItNow.ts): a card's longest dwell (a call line's
// 8 s) after its longest pause (20 s), with room. A card still up past it is stuck, and the
// owner must still hear the line (an Undo above all).
export const SNACKBAR_CARD_WAIT_CEILING_MS =
  CARD_CALL_LINE_DWELL_MS + SNACKBAR_CARD_PAUSE_CEILING_MS + CARD_WAIT_ROOM_MS;

// The same wait with assistive tech on (CUL-3279). A card's Undo then stays up at least
// SNACKBAR_ASSISTIVE_DWELL_MS, re-armed from each release (CUL-3274), so the window the wait
// covers is that dwell after the same pause ceiling: past today's 30 s a waiting line would
// draw over a card that is still live. Both windows assume the touch comes early; a touch late
// in the card's dwell re-arms it from the release, and the wait re-arms with it (cardWaitLeftMs).
export const SNACKBAR_ASSISTIVE_CARD_WAIT_CEILING_MS =
  SNACKBAR_ASSISTIVE_DWELL_MS + SNACKBAR_CARD_PAUSE_CEILING_MS + CARD_WAIT_ROOM_MS;

// CUL-3286 — the card's own hide clock, published read-only by store/momentStore.ts (bound
// beside the berth, for the same import-cycle reason). `armedAt`: when its hide was last armed;
// `hideAt`: when that hide is due; `paused`: a touch has stopped it.
export interface CardHideClock {
  armedAt: number | null;
  hideAt: number | null;
  paused: boolean;
}
let hideClock: () => CardHideClock = () => ({ armedAt: null, hideAt: null, paused: false });

/** Hand the bar the card store's hide clock. A second bind replaces the first. */
export function bindCardHideClock(read: () => CardHideClock): void {
  hideClock = read;
}

/**
 * How much longer a line should wait on a card whose wait ceiling just ran out (CUL-3286). The
 * ceilings assume the touch comes early; a touch late in the dwell re-arms the card from the
 * release, so the wait follows the card's clock instead: a card still counting (paused, or its
 * hide not yet due) is live, and the wait re-arms to the same ceiling counted from the card's
 * last re-arm. A card whose hide came due and is still up is stuck: 0, the line goes. With no
 * touch a card's hide has always come due before its ceiling, so the wait is exactly the
 * ceiling. Shared with lib/logItNow.ts's card wait: same question, same answer.
 */
export function cardWaitLeftMs(clock: CardHideClock, ceilingMs: number, now: number): number {
  const live = clock.paused || (clock.hideAt !== null && clock.hideAt > now);
  if (!live || clock.armedAt === null) return 0;
  // Never before the card's own hide: a card armed under assistive tech keeps its longer dwell
  // when the service goes off mid-wait, past the shorter ceiling that now applies.
  const due = clock.hideAt !== null ? clock.hideAt - now : 0;
  return Math.max(clock.armedAt + ceilingMs - now, due, 0);
}

/** cardWaitLeftMs over the bound card store's clock. */
export function boundCardWaitLeftMs(ceilingMs: number): number {
  return cardWaitLeftMs(hideClock(), ceilingMs, Date.now());
}

function cardWaitCeilingMs(): number {
  return assistive ? SNACKBAR_ASSISTIVE_CARD_WAIT_CEILING_MS : SNACKBAR_CARD_WAIT_CEILING_MS;
}

// The ordinary line waiting out a card: one slot, because an ordinary show replaces. It
// returns with its full dwell once the berth is clear (CUL-3261 team call: a displaced Undo
// gets its whole window, never the stub left over, and is never simply dropped).
type Held = { payload: SnackbarPayload; durationMs?: number };
let held: Held | null = null;
let heldCeiling: ReturnType<typeof setTimeout> | null = null;
// When the ceiling began counting, so assistive tech coming on mid-wait can stretch it.
let heldCeilingFrom = 0;
// The card the ceiling is counting. The ceiling is a card's, not the line's: a second log's
// card restarts it, so a line never goes over a fresh card's call line (adversarial pass 1, B1).
let heldForCard: unknown = null;
// The held line has waited past the ceiling: the card is stuck, so the line goes anyway.
let heldOverdue = false;
// The line up now, and the card it may sit over. `yields` false: a polite line that brought
// its own `yieldWhile` is its caller's to move (lib/logItNow.ts withdraws it). `overCard` set:
// the line was said past the ceiling over that stuck card, and still yields to any other.
let current: (Held & { yields: boolean; overCard: unknown }) | null = null;

function dropHeld(): void {
  held = null;
  heldOverdue = false;
  heldForCard = null;
  if (heldCeiling) { clearTimeout(heldCeiling); heldCeiling = null; }
}

// Set inside the store, called by the card watcher below.
let onMomentChange: () => void = () => {};

// Polite lines waiting for the bar, oldest first. Their own timers live apart from the two
// above, so an ordinary show's clearTimers never drops one.
type Queued = { payload: SnackbarPayload; durationMs?: number; yieldWhile?: () => boolean };
let politeQueue: Queued[] = [];
let drainTimer: ReturnType<typeof setTimeout> | null = null;

// The gap between one line hiding and a queued one revealing: the hide's fade clears first.
export const SNACKBAR_QUEUE_GAP_MS = 300;

// A polite line's own delay, tracked so the reset can drop it; nothing else cancels one, by
// design: the point of a polite line is that no other line's show takes it away.
const politeDelays = new Set<ReturnType<typeof setTimeout>>();

// Bumped by every `hide()`. Its one caller is the sign-out teardown (lib/session.ts), so a line
// that was waiting for its moment across it carries the previous account's words.
let epoch = 0;

/** The epoch a line raised now belongs to; hand it to `show` as `epoch` when the line is late. */
export function snackbarEpoch(): number {
  return epoch;
}

/** Forget queued polite lines, a line held for a card, and their timers. */
export function resetSnackbarQueue(): void {
  dropHeld();
  politeQueue = [];
  if (drainTimer) { clearTimeout(drainTimer); drainTimer = null; }
  politeDelays.forEach(clearTimeout);
  politeDelays.clear();
}

export const useSnackbarStore = create<SnackbarState>((set, get) => {
  const busy = (): boolean => get().visible || showTimer !== null || held !== null;

  const reveal = (
    payload: SnackbarPayload,
    durationMs: number = DEFAULT_DURATION_MS,
    yields: boolean = false,
    overCard: unknown = null,
  ) => {
    showTimer = null;
    current = { payload, durationMs, yields, overCard };
    set({ visible: true, payload, shown: get().shown + 1 });
    armHide(dwellFor(payload, durationMs));
  };

  const armHide = (ms: number) => {
    if (hideTimer) clearTimeout(hideTimer);
    hideTimer = setTimeout(() => {
      set({ visible: false });
      hideTimer = null;
      drainSoon();
    }, ms);
  };

  // Assistive tech came on under a line already up: an action line's dwell starts again at the
  // assistive length. Going off shortens nothing, and the reveal count is untouched, so the line
  // is never said twice.
  onAssistiveChange = () => {
    // A line waiting on a card waits to the assistive ceiling, counted from when it began.
    // Going off shortens nothing, as with the dwell. A ceiling that already fired stays fired:
    // the line is in its drain gap, committed.
    // heldCeilingFrom is the hold, not the card's last re-arm, so this can fire at once; the
    // fire-time check (cardWaitLeftMs) is the authority, and re-waits on a live card.
    if (assistive && heldCeiling) {
      armCeilingFor(SNACKBAR_ASSISTIVE_CARD_WAIT_CEILING_MS - (Date.now() - heldCeilingFrom));
    }
    const { visible, payload } = get();
    if (!assistive || !visible || !payload || hideTimer === null) return;
    const ms = dwellFor(payload, 0);
    if (ms > 0) armHide(ms);
  };

  // Wait out the card. Bounded: past the ceiling the line is said over a stuck card.
  const armCeilingFor = (ms: number) => {
    if (heldCeiling) clearTimeout(heldCeiling);
    heldCeiling = setTimeout(() => {
      heldCeiling = null;
      // The card is still counting down (a touch late in its dwell re-armed it): wait on, counted
      // from its last re-arm. Only a card whose hide came due and is still up is stuck.
      const left = boundCardWaitLeftMs(cardWaitCeilingMs());
      if (left > 0 && cardInBerth()) { armCeilingFor(left); return; }
      heldOverdue = true;
      drainSoon();
    }, Math.max(ms, 0));
  };

  const armCeiling = () => {
    heldOverdue = false;
    heldForCard = cardInBerthKey();
    heldCeilingFrom = Date.now();
    armCeilingFor(cardWaitCeilingMs());
  };

  const hold = (payload: SnackbarPayload, durationMs?: number) => {
    dropHeld();
    held = { payload, durationMs };
    armCeiling();
  };

  // An ordinary line never reveals into a card's berth: it waits the card out.
  const showOrdinary = (payload: SnackbarPayload, durationMs?: number) => {
    showTimer = null;
    if (cardInBerth()) {
      // It still replaces: whatever was up goes (its timers were cleared by the show).
      if (get().visible) set({ visible: false });
      current = null;
      hold(payload, durationMs);
      return;
    }
    dropHeld();
    reveal(payload, durationMs, true);
  };

  // A queued polite line reveals once the bar is free; a line shown meanwhile goes first, and
  // its own hide drains again. A held ordinary line goes before every polite one.
  function drainSoon(): void {
    if ((politeQueue.length === 0 && held === null) || drainTimer) return;
    drainTimer = setTimeout(() => {
      drainTimer = null;
      if (get().visible || showTimer !== null) return;
      if (held) {
        // Still in the berth: the card's leaving drains again, and the ceiling bounds the wait.
        if (cardInBerth() && !heldOverdue) return;
        const { payload, durationMs } = held;
        // Past the ceiling, the line goes over the stuck card, and only that card.
        const overCard = heldOverdue && cardInBerth() ? cardInBerthKey() : null;
        dropHeld();
        // The same payload, so a caller can still find its own line; it is spoken again
        // because the bar speaks by `shown`.
        reveal(payload, durationMs, true, overCard);
        return;
      }
      const next = politeQueue[0];
      // The head yields (a card is up): look again after a gap, in order, never skipping it.
      if (next.yieldWhile?.()) { drainSoon(); return; }
      politeQueue.shift();
      revealPolite(next.payload, next.durationMs, next.yieldWhile);
    }, SNACKBAR_QUEUE_GAP_MS);
  }

  // A polite line with its own `yieldWhile` is its caller's to move. One without it (Log it now
  // past its card ceiling, lib/logItNow.ts) has no watcher of its own, so the bar moves it as
  // it moves an ordinary line: said over the stuck card, it still steps aside for any other
  // (adversarial pass 2, B1).
  function revealPolite(payload: SnackbarPayload, durationMs: number | undefined, yieldWhile?: () => boolean): void {
    if (yieldWhile) reveal(payload, durationMs);
    else reveal(payload, durationMs, true, cardInBerth() ? cardInBerthKey() : null);
  }

  onMomentChange = () => {
    if (!cardInBerth()) {
      // The berth is clear: no card is stuck any more, and the next card, even the same record
      // shown again (app/mix.tsx's back-out), starts a fresh wait (adversarial pass 2, B3).
      heldForCard = null;
      if (current) current.overCard = null;
      if (held) drainSoon();
      return;
    }
    // A second card took the berth while a line waits: the wait starts again for it.
    if (held && cardInBerthKey() !== heldForCard) armCeiling();
    // An ordinary show still in its delay has already replaced the line up: that line goes and
    // stays gone, and the pending show holds itself for the card when its delay ends (B2).
    if (showTimer !== null) {
      if (get().visible) set({ visible: false });
      current = null;
      return;
    }
    // A card rose under an ordinary line: it steps aside and is held for the card's leaving.
    // A line said over a stuck card stays over that card, and steps aside for any other.
    const line = current;
    if (!get().visible || !line?.yields || get().payload !== line.payload) return;
    if (line.overCard !== null && line.overCard === cardInBerthKey()) return;
    clearTimers();
    current = null;
    set({ visible: false });
    hold(line.payload, line.durationMs);
  };

  const offerPolitely = (payload: SnackbarPayload, durationMs?: number, yieldWhile?: () => boolean) => {
    // The same words already up or queued are not said twice.
    const same = (p: SnackbarPayload | null): boolean => p !== null && p.message === payload.message && !p.actionLabel;
    if ((get().visible && same(get().payload)) || (held !== null && same(held.payload)) || politeQueue.some((q) => same(q.payload))) return;
    if (busy() || politeQueue.length > 0 || yieldWhile?.()) {
      politeQueue.push({ payload, durationMs, yieldWhile });
      drainSoon();
      return;
    }
    revealPolite(payload, durationMs, yieldWhile);
  };

  return {
    visible: false,
    payload: null,
    shown: 0,
    show: (payload, opts) => {
      if (opts?.epoch !== undefined && opts.epoch !== epoch) return;
      const delay = opts?.delayMs ?? 0;
      if (opts?.polite) {
        if (delay > 0) {
          const t = setTimeout(() => { politeDelays.delete(t); offerPolitely(payload, opts.durationMs, opts.yieldWhile); }, delay);
          politeDelays.add(t);
        }
        else offerPolitely(payload, opts.durationMs, opts.yieldWhile);
        return;
      }
      clearTimers();
      if (delay > 0) showTimer = setTimeout(() => showOrdinary(payload, opts?.durationMs), delay);
      else showOrdinary(payload, opts?.durationMs);
    },
    // Takes the bar down and empties what waited for it: nothing queued follows a hide.
    hide: () => {
      clearTimers();
      resetSnackbarQueue();
      current = null;
      epoch += 1;
      set({ visible: false });
    },
    withdraw: (payload) => {
      if (!get().visible || get().payload !== payload) return false;
      clearTimers();
      set({ visible: false });
      drainSoon();
      return true;
    },
    forgetHeld: (payload) => {
      if (held?.payload !== payload) return false;
      dropHeld();
      drainSoon();
      return true;
    },
    runAction: () => {
      const { payload } = get();
      clearTimers();
      // Dismiss first, then fire — the action owns what happens next (including
      // possibly re-arming the snackbar), and payload is preserved through the fade
      // by the component keeping the last payload mounted.
      set({ visible: false });
      payload?.onAction?.();
      drainSoon();
    },
  };
});

/**
 * Hand the bar the card store whose berth it shares. Every card change is offered to the bar:
 * a card rising takes the berth, a card leaving hands it back to a held line. A second bind
 * replaces the first.
 */
export function bindSnackbarBerth(cards: CardBerth): void {
  unbindBerth?.();
  berth = cards;
  unbindBerth = cards.subscribe(() => onMomentChange());
}
