// The press settle (CUL-3159, Delight PR-01; design authority: demo 4 on the Delight
// plan page). A commit control sinks a little under the finger and springs back on
// release. The FAB's disc and pills were the first to do it (CUL-1645); this module is
// where their numbers live now, so the FAB and `components/ui/PressSettle` read one
// definition (C-30, C-34: a second caller lifts the module, never restates it).
//
// D1 (PM, 2026-12-11): the settle belongs to COMMIT controls only, never list rows,
// never every touchable. Principle 9 holds because the settle answers the finger and
// never plays on its own.

/** A pill's or a commit button's depth: 0.97, a press at a 300pt control's weight. The
 *  disc's 0.9 would make a wide control travel too far and read as a jump. */
export const PILL_PRESS_SCALE = 0.97;

/** Touch-down: stiff and near critically damped, so the press lands at once. */
export const PRESS_IN_SPRING = { tension: 300, friction: 20 } as const;

/** Release: looser, so the control springs back past rest and settles: the one beat of
 *  weight the press is allowed. */
export const PRESS_OUT_SPRING = { tension: 200, friction: 10 } as const;
