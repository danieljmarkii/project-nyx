// The hand-off of a pasted link from Home's offer to the *Add to which log?* route (Links
// PR-15, CUL-3224; spec docs/nyx-links-requirements.md §3.3).
//
// WHY NOT A ROUTE PARAM. A param lives in the navigation state, which a deep link can
// serialise and a crash report can carry, and an address can be the key to a private clip
// (§6). This holds the one string in memory, for one hand-off: the route takes it once on
// mount and it is gone. Never persisted, never logged, never read by anything but the route.
//
// WHY NOT ON SIGN-OUT. It lives for the moment between a tap on Paste and the route's mount;
// `take` empties it, and a string left by a route that never mounted is overwritten by the
// next paste or dropped by the next launch. The route itself refuses to save when signed out.

let held: string | null = null;

/** Home's offer: hold what Apple's paste button handed over. */
export function holdPastedLink(text: string): void {
  held = text;
}

/** The route: take it once. A second take is null. */
export function takePastedLink(): string | null {
  const out = held;
  held = null;
  return out;
}
