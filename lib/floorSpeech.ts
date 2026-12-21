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
// THE WINDOW. The longest floor line is about 27 words ("Biscuit's read for the vomit at Oct
// 22, 1:30 AM is now: call your vet today. Worked out on this phone. It's saved when
// Biscuit's record syncs."). At a slow VoiceOver rate (~120 words a minute, 2 a second) that
// is ~14 s, so 15 s. It errs long on purpose: a queued line still speaks at once when nothing
// is speaking, so a window too long costs nothing, and one too short cuts the safety line.
//
// iOS only. Android's live regions are polite and already queue; this changes nothing there.

export const FLOOR_SPEAKING_WINDOW_MS = 15_000;

let floorSpokenAt: number | null = null;

/** The floor line was just posted to VoiceOver. */
export function markFloorSpoken(nowMs: number = Date.now()): void {
  floorSpokenAt = nowMs;
}

/** May a floor line still be speaking? A clock that stepped back counts as inside the window
 *  (the loud side: a queue, never a cut). */
export function floorMaySpeak(nowMs: number = Date.now()): boolean {
  if (floorSpokenAt === null) return false;
  return Math.abs(nowMs - floorSpokenAt) < FLOOR_SPEAKING_WINDOW_MS;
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
}
