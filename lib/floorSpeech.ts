import { AccessibilityInfo, Platform } from 'react-native';

// Nothing else talks over a "worth a call" line on iOS (CUL-3292).
//
// A plain `announceForAccessibility` interrupts whatever VoiceOver is saying. CUL-3288 stopped
// a completion card cutting off its OWN floor line; any other announcement posted while a
// floor line is still being read could still cut it: the next card (a second save, no floor
// line of its own) and Home's Signal arrival (~5.9 s after a log). So the floor line stamps
// the moment it is posted here, and every later announcement asks this module whether one may
// still be speaking: if so it is posted queued behind it, otherwise exactly as before.
//
// THE WINDOW. How long the line takes to say, at 1.5 s a word, never under 15 s. The
// longest floor line with a short name is about 27 words ("Biscuit's read for the vomit at Oct
// 22, 1:30 AM is now: call your vet today. Worked out on this phone. It's saved when
// Biscuit's record syncs."); a long name takes it past 35 (adversarial pass 1). 1.5 s a word
// is a third of a slow VoiceOver rate (~120 words a minute), and pays for a date or a clock
// time spoken as more words than it has tokens (pass 2). It errs long on purpose: a
// queued line still speaks at once when nothing is speaking, so a window too long costs
// nothing, and one too short cuts the safety line.
//
// A SECOND FLOOR LINE for a DIFFERENT read inside the window (another pet, another vomit)
// queues behind the first, and the window then runs to the end of both. The SAME read said
// again (the phone's call today raised by the server to call now) keeps the plain call: it
// replaces what is speaking, so cutting that loses nothing, and queueing would delay the
// louder line behind the quieter one it replaces (adversarial pass 2). Outside any window a
// floor line keeps the plain, interrupting call, so it still cuts a card summary spoken
// before it (CUL-3288).
//
// NOT COUNTED: a card summary or arrival queued behind the floor line does not extend the
// window. A later post after the window can cut one of those, never the floor line, which
// has finished by then; those lines are not safety lines, so the window stays the floor's.
//
// iOS only. Android's live regions are polite and already queue; this changes nothing there.

export const FLOOR_SPEAKING_WINDOW_MS = 15_000;
export const FLOOR_MS_PER_WORD = 1_500;

// A MONOTONIC clock, never the wall clock: a wall clock moved forward (by hand, or a network
// time correction) between the stamp and the read would close the window early and let a
// later line cut the floor line. `performance.now()` only moves forward with real time.
// Date.now() only where it is missing.
export function speechClockMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now();
}

let floorSpokenAt: number | null = null;
let floorWindowMs = 0;
// Every read whose line is in the window. A read is exempt from its own window only when it
// is the window's ONLY read: with another read's line speaking ahead of it, a raise queues
// (code review: B queued behind A, then B raised, must not cut A).
let floorReads = new Set<string | null>();

/** How long a floor line may take to say. */
export function floorSpeakingMs(message: string): number {
  const words = message.trim().split(/\s+/).filter(Boolean).length;
  return Math.max(FLOOR_SPEAKING_WINDOW_MS, words * FLOOR_MS_PER_WORD);
}

/** May a floor line still be speaking? A reading before the stamp counts as inside the window
 *  (the loud side: a queue, never a cut), should the fallback wall clock step back. With
 *  `exceptRead`, a window opened by that same read does not count: it is being replaced. */
export function floorMaySpeak(nowMs: number = speechClockMs(), exceptRead?: string): boolean {
  if (floorSpokenAt === null) return false;
  if (exceptRead !== undefined && floorReads.size === 1 && floorReads.has(exceptRead)) return false;
  return nowMs < floorSpokenAt || nowMs - floorSpokenAt < floorWindowMs;
}

/** The floor line `message`, for the read `readId`, was just posted to VoiceOver. If another
 *  read's line may still be speaking, this one was queued behind it, so the window runs to
 *  the end of both; the same read said again replaced itself, so its window starts over. */
export function markFloorSpoken(
  nowMs: number = speechClockMs(),
  message = '',
  readId: string | null = null,
  /** The line was posted QUEUED (CUL-3301): it replaced nothing, so it is behind any floor
   *  line still speaking, its own read's included, and the window runs to the end of both. */
  queued = false,
): void {
  const behind = floorSpokenAt !== null && floorMaySpeak(nowMs, queued ? undefined : readId ?? undefined);
  const ahead = behind && floorSpokenAt !== null ? Math.max(0, floorSpokenAt + floorWindowMs - nowMs) : 0;
  floorSpokenAt = nowMs;
  floorWindowMs = ahead + floorSpeakingMs(message);
  floorReads = behind ? new Set([...floorReads, readId]) : new Set([readId]);
}

/**
 * The both-platforms call for a surface with no live region (Home's Signal arrival): queued
 * behind a floor line that may still be speaking on iOS, otherwise today's plain call.
 */
export function announceAfterFloor(message: string): void {
  if (
    Platform.OS === 'ios' &&
    floorMaySpeak() &&
    typeof AccessibilityInfo.announceForAccessibilityWithOptions === 'function'
  ) {
    AccessibilityInfo.announceForAccessibilityWithOptions(message, { queue: true });
    return;
  }
  AccessibilityInfo.announceForAccessibility(message);
}

/** How long until no floor line may still be speaking: 0 outside every window. A reading
 *  before the stamp counts as the whole window ahead (the loud side). */
export function floorWindowRemainingMs(nowMs: number = speechClockMs()): number {
  if (floorSpokenAt === null) return 0;
  if (nowMs < floorSpokenAt) return floorWindowMs;
  return Math.max(0, floorSpokenAt + floorWindowMs - nowMs);
}

/**
 * A call-level verdict spoken anywhere but `FloorRaiseLine` (CUL-3301): the read landing on
 * an open record, Home's safety finding, a day row's landed read. Each is a "worth a call
 * and above" line too, so each holds the floor the same way: it is posted in today's exact
 * shape, then stamps the same word-scaled window, so a later plain call or an app-made
 * focus move waits behind it.
 *
 * `queue: false` (the read landing) is the floor line's own shape: plain, queued only behind
 * ANOTHER read's floor line still speaking, and the same read said again replaces itself.
 * `queue: true` (Home's two, which `announceQueued` always queued) stays queued, so it counts
 * as behind any floor line still speaking. iOS only stamps: Android's live regions are
 * polite, and every reader of the window is iOS-only, so Android is today's plain call.
 */
export function announceCallVerdict(message: string, readId: string, options?: { queue?: boolean }): void {
  const queue = options?.queue === true;
  if (Platform.OS !== 'ios') {
    AccessibilityInfo.announceForAccessibility(message);
    return;
  }
  const now = speechClockMs();
  const queued = (queue || floorMaySpeak(now, readId)) && typeof AccessibilityInfo.announceForAccessibilityWithOptions === 'function';
  if (queued) AccessibilityInfo.announceForAccessibilityWithOptions(message, { queue: true });
  else AccessibilityInfo.announceForAccessibility(message);
  markFloorSpoken(now, message, readId, queued);
}

/** Tests only: forget the last floor line. */
export function resetFloorSpeechForTests(): void {
  floorSpokenAt = null;
  floorWindowMs = 0;
  floorReads = new Set();
}
