import { useEffect } from 'react';
import { AccessibilityInfo, Platform } from 'react-native';
import { floorMaySpeak, markFloorSpoken, speechClockMs } from '../lib/floorSpeech';

// The iOS half of an `accessibilityLiveRegion` (CUL-1275).
//
// `accessibilityLiveRegion` is ANDROID-ONLY. On iOS the prop does nothing, so a node that
// relies on it alone is silent to VoiceOver — and Nyx ships iOS-first. That is how every
// completion surface in the app shipped: the save was confirmed on screen, confirmed to
// TalkBack, and never spoken on an iPhone. `TextField` and `SignalZone`'s ack line found
// the same gap first and closed it inline; this is that fix, lifted, so a new live region
// has one thing to reach for (and `guards/liveRegion.test.ts` fails the build on a live
// region with no iOS half).
//
// iOS ONLY, deliberately. Every caller pairs this with a node carrying the live region,
// which already speaks on Android — announcing there too would double-speak. A surface
// with NO live region (SignalZone's arrival is the precedent) is not a caller of this
// hook: it announces on both platforms itself.
//
// WHEN IT SPEAKS. Each time `message` changes to a new non-null value, or `key` changes
// while a message is up. `null` is silence and re-arms: a card that hides and comes back
// with the same sentence speaks again. `key` exists for the case the message alone cannot
// see — a second save that produces a byte-identical sentence while the first card is
// still on screen (the same vomit type, the same minute) is a new confirmation, and the
// payload's id says so when the string cannot.
//
// WHAT THIS CANNOT PROMISE. Whether the utterance lands is a DEVICE question: an
// announcement posted in the same instant as a screen change (a sheet dismissing, a route
// popping) can be cut off by VoiceOver reading the newly focused element.
//
// QUEUE (CUL-3288), opt-in, default off. A plain announcement interrupts speech already in
// progress on iOS. A completion card that arrives carrying its "worth a call" floor line
// speaks twice in one commit: the line first (a child's effect runs before its parent's),
// then the card's summary, which would cut the safety line off. `queue: true` posts the
// summary behind whatever is speaking instead. It is read from the render that speaks and
// is deliberately NOT a dependency: a floor line patched in later changes `queue` and must
// not re-speak a summary already said. Off is today's exact call for every other caller.
//
// FLOOR (CUL-3292). `floor: <the raised read's id>` marks the caller as the "worth a call"
// line itself (`FloorRaiseLine`): it keeps the plain, interrupting call (queued only behind
// ANOTHER read's floor line still speaking) and stamps the moment it posts (`lib/floorSpeech.ts`). Every OTHER caller then queues while that line may still be
// speaking, whether or not it set `queue`: a second card with no floor line of its own no
// longer cuts the first card's line short. Outside the window every call is today's.
export function useLiveRegionAnnouncement(
  message: string | null,
  key?: string | null,
  options?: { queue?: boolean; floor?: string },
): void {
  const queue = options?.queue === true;
  const floor = options?.floor;
  useEffect(() => {
    if (message && Platform.OS === 'ios') {
      if (floor !== undefined) {
        // Plain, unless ANOTHER read's floor line may still be speaking: then behind it. The
        // same read said again (a tier raised) replaces itself, so it keeps the plain call.
        const now = speechClockMs();
        if (floorMaySpeak(now, floor)) {
          AccessibilityInfo.announceForAccessibilityWithOptions(message, { queue: true });
        } else {
          AccessibilityInfo.announceForAccessibility(message);
        }
        markFloorSpoken(now, message, floor);
      } else if (queue || floorMaySpeak()) {
        AccessibilityInfo.announceForAccessibilityWithOptions(message, { queue: true });
      } else {
        AccessibilityInfo.announceForAccessibility(message);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [message, key]);
}
