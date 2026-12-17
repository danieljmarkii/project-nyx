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
 * install other than this one. The data cannot yet prove "live": a sign-out the owner chooses
 * purges this install's files and its holder id, and nothing clears that id on the rows it
 * named, so a one-phone owner who signs back in would be told another iPhone holds clips that
 * are gone (CUL-3232's case). Until a wipe clears it, every marker says the line that claims
 * no particular phone, as the round drew before C1. The logic for the true line is built and
 * tested; switching this on is the PM's, once the clearing lands (PR-14's Parked for you).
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
