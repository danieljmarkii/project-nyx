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
// THE WINDOW. How long the line takes to say, at 1 word a second, never under 15 s. The
// longest floor line with a short name is about 27 words ("Biscuit's read for the vomit at Oct
// 22, 1:30 AM is now: call your vet today. Worked out on this phone. It's saved when
// Biscuit's record syncs."); a long name takes it past 35 (adversarial pass 1). One word a
// second is half a slow VoiceOver rate (~120 words a minute). It errs long on purpose: a
// queued line still speaks at once when nothing is speaking, so a window too long costs
// nothing, and one too short cuts the safety line.
//
// A SECOND FLOOR LINE inside the window (another pet, another raise) queues too, behind the
// first, and the window then runs to the end of both. Outside any window a floor line keeps
// the plain, interrupting call, so it still cuts a card summary spoken before it (CUL-3288).
//
// iOS only. Android's live regions are polite and already queue; this changes nothing there.

export const FLOOR_SPEAKING_WINDOW_MS = 15_000;

// A MONOTONIC clock, never the wall clock: a wall clock moved forward (by hand, or a network
// time correction) between the stamp and the read would close the window early and let a
// later line cut the floor line. `performance.now()` only moves forward with real time.
// Date.now() only where it is missing.
export function speechClockMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now();
}
export const FLOOR_MS_PER_WORD = 1_000;

let floorSpokenAt: number | null = null;
let floorWindowMs = 0;

/** How long a floor line may take to say. */
export function floorSpeakingMs(message: string): number {
  const words = message.trim().split(/\s+/).filter(Boolean).length;
  return Math.max(FLOOR_SPEAKING_WINDOW_MS, words * FLOOR_MS_PER_WORD);
}

/** May a floor line still be speaking? A reading before the stamp counts as inside the window
 *  (the loud side: a queue, never a cut), should the fallback wall clock step back. */
export function floorMaySpeak(nowMs: number = speechClockMs()): boolean {
  if (floorSpokenAt === null) return false;
  return Math.abs(nowMs - floorSpokenAt) < floorWindowMs;
}

/** The floor line `message` was just posted to VoiceOver. If another may still be speaking,
 *  this one was queued behind it, so the window runs to the end of both. */
export function markFloorSpoken(nowMs: number = speechClockMs(), message = ''): void {
  const ahead = floorMaySpeak(nowMs) && floorSpokenAt !== null ? Math.max(0, floorSpokenAt + floorWindowMs - nowMs) : 0;
  floorSpokenAt = nowMs;
  floorWindowMs = ahead + floorSpeakingMs(message);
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

/** Tests only: forget the last floor line. */
export function resetFloorSpeechForTests(): void {
  floorSpokenAt = null;
  floorWindowMs = 0;
}
