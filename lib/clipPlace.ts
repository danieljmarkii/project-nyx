// Where a phone clip stands for this phone, in words (Links PR-14, CUL-3223; spec
// docs/nyx-links-requirements.md §5.1, §5.4, T-11, C1). Pure, and outside the links module on
// purpose: the record's card (`lib/linkCards.ts`) and the visit row (`lib/visitClips.ts`, a
// sanctioned reader that may reach nothing of the links module but the predicate) say it the
// same way. Which place a clip is in is `lib/clipWhere.ts`'s.

/**
 * Where a phone clip stands for this phone. `holderOther`: the row names a holder id that is not
 * this install's.
 */
export type ClipPlace = { kind: 'here' } | { kind: 'gone' } | { kind: 'elsewhere'; holderOther: boolean };

/**
 * C1 (ruled 2026-12-16): *On your other iPhone* only when the row's holder id names a LIVE
 * install other than this one. A sign-out the owner chooses now clears this install's id on
 * the rows naming it before its purge (CUL-3232, `releaseClipHolds` in lib/phoneClips.ts). The
 * data still cannot prove "live": every OTHER purge drops this install's id while the server
 * rows keep naming it (the 30-day stale hold, another account signing in on a shared phone, a
 * hold that cannot be marked), and a failed clearing push does too. Until those are settled
 * (the privacy review's B1, a PM ruling on CUL-3232), every marker says the line that claims
 * no particular phone. The logic for the true line is built and tested.
 */
export const OTHER_IPHONE_PROVEN = false;

/** §5.4: the clip's row survived and its file did not. */
export const CLIP_GONE_LINE = 'This video isn’t on this phone any more.';

function deviceWords(kind: 'iPhone' | 'iPad' | 'Android' | null): { a: string; your: string } {
  if (kind === 'iPad') return { a: 'an iPad', your: 'your iPad' };
  if (kind === 'Android') return { a: 'an Android phone', your: 'your Android phone' };
  return { a: 'an iPhone', your: 'your other iPhone' };
}

/** Where a clip another phone holds is, as its card and the visit row say it (§5.1, C1). */
export function clipElsewhereLine(
  deviceKind: 'iPhone' | 'iPad' | 'Android' | null,
  holderOther: boolean,
  proven: boolean = OTHER_IPHONE_PROVEN,
): string {
  const words = deviceWords(deviceKind);
  if (proven && holderOther) return `On ${words.your}`;
  return `Saved on ${words.a}, not this one`;
}
