import type { ViewStyle } from 'react-native';
import { theme } from '../constants/theme';

// How far a scroll must move to bring a node fully into its frame (CUL-2088).
//
// The trial heads-up line on a meal's screen spends the once-per-food ledger only once it
// is ON SCREEN, and "rendered" is not that: on a photo meal on a small phone the line
// mounts below the fold (adversarial pass 1). So the screen scrolls it into view first and
// the line measures again before spending. All four values are window coordinates
// (`measureInWindow`). Positive moves the content up (the node was below the frame),
// negative moves it down, zero means it is already wholly in view.
export function scrollDeltaToReveal(
  node: { top: number; bottom: number },
  frame: { top: number; bottom: number },
  margin: number,
): number {
  if (node.top >= frame.top && node.bottom <= frame.bottom) return 0;
  if (node.bottom > frame.bottom) {
    // Below: bring its bottom in, but never past its top (a node taller than the frame
    // shows its start).
    return Math.min(node.bottom - frame.bottom + margin, node.top - frame.top - margin);
  }
  return node.top - frame.top - margin;
}

/** Is the node wholly inside the frame? */
export function isWhollyInView(node: { top: number; bottom: number }, frame: { top: number; bottom: number }): boolean {
  return node.top >= frame.top && node.bottom <= frame.bottom;
}

// ── The Snackbar's band (CUL-3243) ─────────────────────────────────────────────────────────
//
// The record's add and Copy link messages rise in the root Snackbar, which floats at a fixed
// seat over whatever sits at the foot of the window. Spec docs/nyx-links-requirements.md §2.3
// (GAP-3): the message never covers a read, a band or the vet line. So before it rises, the
// record scrolls the card it speaks of (and with it the read and the call line above) clear
// of the band: the frame's foot is trimmed by the band's inset, then `scrollDeltaToReveal`.
//
// Mirrored from `components/ui/Snackbar.tsx`, answering the same question (where its card
// sits and how tall it can grow; C-34). `revealInScroll.test.tsx` renders the real Snackbar
// and pins each mirror to its flattened styles, so a change there reds here.

/** The Snackbar's phone berth over the tab bar's height (its `bottom: TAB_HEIGHT + 64`). */
export const SNACKBAR_BERTH_OVER_TAB = 64;
/** The Snackbar card's vertical padding, each side (its `paddingVertical: 12`). */
export const SNACKBAR_CARD_PAD_Y = 12;
/** The Snackbar's message never runs past two lines (its `numberOfLines={2}`). */
export const SNACKBAR_MESSAGE_LINES = 2;

/**
 * How far up from the window's foot the Snackbar's band reaches, as a ceiling. The message
 * names no line height, so the body leading stands in for it, which is taller than the face's
 * own at the message's size: the band errs tall, and a card cleared of it is clear of the real
 * one (the loud direction). A card with an action is at least the 44pt floor tall.
 *
 * `seat` is `useTransientSeat(false)`: null or side-only keeps the phone berth; a `bottom`
 * (the rail) replaces it. `tabHeight` is `TAB_HEIGHT`, handed in so this module stays pure.
 */
export function snackbarBandInset(args: { seat: ViewStyle | null; tabHeight: number; fontScale: number }): number {
  const { seat, tabHeight, fontScale } = args;
  const berth = typeof seat?.bottom === 'number' ? seat.bottom : tabHeight + SNACKBAR_BERTH_OVER_TAB;
  const scale = Number.isFinite(fontScale) && fontScale > 1 ? fontScale : 1;
  const text = SNACKBAR_MESSAGE_LINES * theme.lineHeightBody * scale;
  const card = Math.max(text, theme.hitTarget) + SNACKBAR_CARD_PAD_Y * 2;
  return berth + card;
}

/** The frame with its foot raised by `inset`: the part of the window nothing floats over. */
export function frameAbove(frame: { top: number; bottom: number }, inset: number): { top: number; bottom: number } {
  return { top: frame.top, bottom: Math.max(frame.top, frame.bottom - Math.max(0, inset)) };
}

/**
 * The frame a node is revealed in and judged against (CUL-3271). Clear of the band when the
 * node fits there with its margin (`scrollDeltaToReveal` seats a node that cannot at the
 * frame's top plus the margin, so that is the room it needs). A node taller than that room
 * can never clear the band: it is judged against the whole frame instead, and the answer says
 * so (`clearOfBand: false`), because a node seen there is seen only while nothing floats over
 * the foot. The caller owns that half.
 */
export function revealFrameFor(
  node: { top: number; bottom: number },
  frame: { top: number; bottom: number },
  inset: number,
  margin: number,
): { frame: { top: number; bottom: number }; clearOfBand: boolean } {
  const above = frameAbove(frame, inset);
  const fits = node.bottom - node.top + margin <= above.bottom - above.top;
  return fits ? { frame: above, clearOfBand: true } : { frame, clearOfBand: false };
}
