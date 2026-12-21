// Where a transient surface's Undo sits, said to a screen reader (CUL-3215, CUL-3277).
// Each surface is an overlay seated at the bottom of the screen, nowhere near where the
// owner's focus was, and a longer dwell under assistive tech only helps an owner who knows
// there is an Undo to reach. Spoken only: the words drawn on screen never carry them.
//
// Two lines, by where Undo sits (PM ruling 2026-12-21, CUL-3277):
// - last, at the foot: the Undo toast (`components/ui/Snackbar.tsx`) and the named card's
//   action row say `actionAtBottomLine`;
// - in the HEADER row, above the follow-ups (chips, heads-ups), so mid-screen on a tall
//   card: the meal and medication cards say `headerUndoLine`. Undo is the next swipe stop
//   after their header. Their tests pin Undo to that row, so a move reds the words.
export function actionAtBottomLine(actionLabel: string): string {
  return `${actionLabel} is at the bottom of the screen.`;
}

export function headerUndoLine(actionLabel: string): string {
  return `${actionLabel} is next, at the top of the card.`;
}
