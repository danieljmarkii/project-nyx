// Where a transient surface's action sits, said to a screen reader (CUL-3215, CUL-3277).
// One sentence shared by the Undo toast (`components/ui/Snackbar.tsx`) and the three
// completion cards (meal, medication, named): each is a bottom-anchored overlay whose
// action is the last thing on screen, nowhere near where the owner's focus was, and a
// longer dwell under assistive tech only helps an owner who knows the action is there.
// Spoken only: the words drawn on screen never carry it.
export function actionAtBottomLine(actionLabel: string): string {
  return `${actionLabel} is at the bottom of the screen.`;
}
