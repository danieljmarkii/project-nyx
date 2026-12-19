// Where a transient surface's Undo sits, said to a screen reader (CUL-3215, CUL-3277).
// One sentence shared by the Undo toast (`components/ui/Snackbar.tsx`) and the three
// completion cards (meal, medication, named): each is an overlay seated at the bottom of
// the screen, nowhere near where the owner's focus was, and a longer dwell under assistive
// tech only helps an owner who knows there is an Undo to reach. Spoken only: the words
// drawn on screen never carry it.
//
// Inside the card the action sits in two places: last on the toast and the named card's
// action row, but in the HEADER row of the meal and medication cards, above their
// follow-ups (chips, heads-ups). On a tall card that is mid-screen.
export function actionAtBottomLine(actionLabel: string): string {
  return `${actionLabel} is at the bottom of the screen.`;
}

// Parked for the PM (CUL-3277, `pm-feature-review`): the meal and medication cards could
// say where their header Undo really is. Off ships the issue's ruling, the toast's words on
// every card; on, those two cards say the line below instead. Flip only on the PM's word.
export const CARD_UNDO_SAID_IN_PLACE: boolean = false;

export function headerUndoLine(actionLabel: string): string {
  return `${actionLabel} is next, at the top of the card.`;
}
