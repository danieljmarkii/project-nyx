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
// move the APP makes on its own (a model arriving, a route settling, a removal landing) is
// DEFERRED while a floor line may still be speaking (`lib/floorSpeech.ts`), to the end of its
// window, and re-checked then (a window extended meanwhile waits again). Deferred by
// default: a VoiceOver owner needs the landing to find the new content.
//
// SKIP, FOR AN ARRIVAL (adversarial pass 1, B1). A move that only places VoiceOver on a
// screen it has just opened (a title on a model's arrival) passes `whileFloorSpeaks: 'skip'`:
// the route push already gave focus to the new screen, so skipping costs only the refinement,
// while a move landing up to the window's end could pull an owner back out of a line they
// were by then reading. Every other move defers, and a caller whose owner can take the screen
// back (a scroll, an unmount) cancels its own pending move with `cancelDeferredFocus`.
//
// ONE PENDING MOVE, LATEST WINS. Two moves inside one window (a title, then a gallery
// header) end where the later one points, which is where today's back-to-back moves end. A
// move on the owner's own tap (`focusAccessibilityOnTap`) cancels a pending one for the same
// reason: today the earlier move happened and was then replaced. So where focus finally
// lands is unchanged; only when it moves is.
//
// `focusAccessibilityOnTap` is today's immediate move, for a caller that moves focus only on
// the owner's own tap: the tap itself already interrupted VoiceOver, so there is nothing left
// to cut. Each such caller is listed in `guards/a11yFocus.test.ts`, and nothing outside this
// file may reach `setAccessibilityFocus` directly. Android is unchanged: TalkBack's live
// regions are polite, and no window is ever open there.

import { AccessibilityInfo, findNodeHandle, Platform, type HostInstance } from 'react-native';
import { floorMaySpeak, floorWindowRemainingMs } from './floorSpeech';

type FocusNode = HostInstance | null | undefined;

let pending: { node: HostInstance; timer: ReturnType<typeof setTimeout> } | null = null;

function cancelPending(): void {
  if (pending) clearTimeout(pending.timer);
  pending = null;
}

function moveNow(node: FocusNode): boolean {
  if (!node) return false;
  const tag = findNodeHandle(node);
  if (tag == null) return false;
  AccessibilityInfo.setAccessibilityFocus(tag);
  return true;
}

/** A move that happens replaces a pending one; a move that cannot happen (no node, no tag)
 *  leaves it, as today's earlier move would still have landed. */
function moveReplacing(node: FocusNode): boolean {
  if (!node || findNodeHandle(node) == null) return false;
  cancelPending();
  return moveNow(node);
}

function schedule(node: HostInstance): void {
  // At least 1 ms past the window's end, so the re-check reads it closed.
  const timer = setTimeout(() => {
    pending = null;
    if (floorMaySpeak()) schedule(node);
    else moveNow(node);
  }, floorWindowRemainingMs() + 1);
  pending = { node, timer };
}

/**
 * Ask the platform to focus `node` for assistive tech, on the app's own account. True when a
 * native tag existed, or when the move is deferred behind a floor line still speaking (iOS).
 */
export function focusAccessibility(node: FocusNode, options?: { whileFloorSpeaks?: 'defer' | 'skip' }): boolean {
  if (!node) return false;
  if (Platform.OS === 'ios' && floorMaySpeak()) {
    if (options?.whileFloorSpeaks === 'skip') return false;
    // The tag is read when the move happens, never now: a node that leaves meanwhile cannot
    // take focus, and the platform places it as it does today.
    if (findNodeHandle(node) == null) return false;
    cancelPending();
    schedule(node);
    return true;
  }
  return moveReplacing(node);
}

/** The same move, at once, for a caller that moves focus only on the owner's own tap. */
export function focusAccessibilityOnTap(node: FocusNode): boolean {
  return moveReplacing(node);
}

/** The owner took the screen back (a scroll, a close, the screen leaving): a move still waiting
 *  behind a floor line never lands. With `node`, only a move to that node is dropped. */
export function cancelDeferredFocus(node?: FocusNode): void {
  if (pending && (node === undefined || pending.node === node)) cancelPending();
}

/** Tests only: drop a deferred move. */
export function resetA11yFocusForTests(): void {
  cancelPending();
}
