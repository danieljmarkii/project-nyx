// Move the screen reader's focus to a mounted node (D2-3 · CUL-1065 — the Signal screen
// lands VoiceOver on its title when the model arrives; §06: "a route gives … VoiceOver
// focus for free", and this is the one line that says where).
//
// `findNodeHandle` answers null off-device (the test renderer has no native tags), so the
// helper reports whether it could ask; a caller's suite asserts the CALL (the wiring), and
// the device pass (D2-9) is where the focus itself is verified. Never a throw: a missing
// tag is a no-op, and a screen never fails to render because assistive focus could not
// be placed.
//
// A FOCUS MOVE CUTS SPEECH (CUL-3302). On iOS, moving VoiceOver's focus reads the newly
// focused element, which stops whatever it was saying: a "worth a call" line included. So a
// move the APP makes on its own (a model arriving, a route settling, a removal landing, a
// sheet closing after a write) is SKIPPED while a floor line may still be speaking
// (`lib/floorSpeech.ts`). Outside a window it is today's move, exactly.
//
// SKIPPED, NOT DEFERRED (adversarial passes 1 and 2). A move held to the window's end lands
// on whatever the owner is reading by then: under VoiceOver an owner swipes row by row, which
// fires no scroll event a screen could cancel on, so a deferred landing could pull them off a
// call-level row they chose and cut it. A skipped move cuts nothing. What it costs is the
// refinement: focus stays where the platform (a route push, a sheet's dismissal) or the owner
// put it. So the quiet side, a cut warning, is never the price; the loud side, a focus left
// where it was, is.
//
// `focusAccessibilityOnTap` is today's immediate move, for a caller that moves focus only on
// the owner's own tap, synchronously or after local reads and writes only (milliseconds, never
// the network): the tap itself already interrupted VoiceOver, so there
// is nothing left to cut. Each such caller is listed in `guards/a11yFocus.test.ts`, and
// nothing outside this file may reach `setAccessibilityFocus` or `sendAccessibilityEvent`
// directly. Android is unchanged: no window is ever open there.

import { AccessibilityInfo, findNodeHandle, Platform, type HostInstance } from 'react-native';
import { floorMaySpeak } from './floorSpeech';

type FocusNode = HostInstance | null | undefined;

function moveNow(node: FocusNode): boolean {
  if (!node) return false;
  const tag = findNodeHandle(node);
  if (tag == null) return false;
  AccessibilityInfo.setAccessibilityFocus(tag);
  return true;
}

/**
 * Ask the platform to focus `node` for assistive tech, on the app's own account. True when a
 * native tag existed and the move was made; false when it could not be, or when it was
 * skipped behind a floor line that may still be speaking (iOS).
 */
export function focusAccessibility(node: FocusNode): boolean {
  if (!node) return false;
  if (Platform.OS === 'ios' && floorMaySpeak()) return false;
  return moveNow(node);
}

/** The same move, always at once, for a caller that moves focus only on the owner's own tap. */
export function focusAccessibilityOnTap(node: FocusNode): boolean {
  return moveNow(node);
}
