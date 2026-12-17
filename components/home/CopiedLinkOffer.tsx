// The copied link, offered on Home (Links PR-15, CUL-3224; spec
// docs/nyx-links-requirements.md §3.3, criterion 15, ruling D-V2; mock round 5 §05 frame 1).
//
// THE GATE IS `CopiedLinkOfferSlot`. With the `links` flag off it renders null and mounts
// nothing beneath it, so no clipboard call and no AppState listener runs
// (`components/home/CopiedLinkOffer.test.tsx` proves the zero over a clipboard that would
// answer yes). iOS 16 and later only (`isPasteButtonAvailable`, a constant, not a call).
//
// WHAT IT KNOWS. Only whether the clipboard holds a URL (`hasUrlAsync`, which raises no
// alert). It shows no host and no address and stores nothing about the clipboard. The
// address is read only when the owner taps Apple's own paste button, and goes straight to
// the *Add to which log?* route through an in-memory hand-off (`lib/pastedLink.ts`).
//
// IT WRITES NOTHING. The sheet is its own route (`app/add-link.tsx`), so Home's write bound
// (`guards/homeWrites.test.ts`) is untouched: this card only navigates (Team call, Engineer,
// on CUL-3224).
//
// AWAY. Dismissed, or used, it stays away until the app next goes to the background: the
// same link would otherwise be offered again the moment Home regains focus.

import * as Clipboard from 'expo-clipboard';
import { useFocusEffect, useRouter } from 'expo-router';
import { Link2, X } from 'lucide-react-native';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Platform, Pressable, StyleSheet, View } from 'react-native';

import { colorRoles, textStyles, theme } from '../../constants/theme';
import { useLinksOn } from '../../hooks/useLinksOn';
import { pastedLinkOfferAway, sendPastedLinkOfferAway, watchPastedLinkOfferReturn } from '../../lib/copiedLinkOffer';
import { holdPastedLink } from '../../lib/pastedLink';
import { HomeCard } from '../surfaces/home/HomeCard';
import { ThemedText } from '../ui/ThemedText';

export const OFFER_TITLE = 'Add the link you copied?';
export const OFFER_DETAIL = 'You’ll pick the log next';
export const ADD_LINK_ROUTE = '/add-link';

/** The flag gate. Off, or no paste button on this phone: nothing below it mounts. */
export function CopiedLinkOfferSlot() {
  const on = useLinksOn();
  if (!on || Platform.OS !== 'ios' || !Clipboard.isPasteButtonAvailable) return null;
  return <CopiedLinkOffer />;
}

export function CopiedLinkOffer() {
  const router = useRouter();
  const [shown, setShown] = useState(false);
  const focused = useRef(false);
  const mounted = useRef(true);

  const check = useCallback(() => {
    if (pastedLinkOfferAway()) {
      setShown(false);
      return;
    }
    Clipboard.hasUrlAsync()
      .then((has) => { if (mounted.current && focused.current) setShown(has && !pastedLinkOfferAway()); })
      .catch(() => { if (mounted.current) setShown(false); });
  }, []);

  useEffect(() => {
    mounted.current = true;
    watchPastedLinkOfferReturn();
    return () => { mounted.current = false; };
  }, []);

  // Home gains focus: ask once.
  useFocusEffect(
    useCallback(() => {
      focused.current = true;
      check();
      return () => { focused.current = false; };
    }, [check]),
  );

  // The app comes back while Home is in front: a link copied elsewhere is asked about again.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active' && focused.current) check();
      else if (s === 'background') setShown(false);
    });
    return () => sub.remove();
  }, [check]);

  if (!shown) return null;

  function dismiss() {
    sendPastedLinkOfferAway();
    setShown(false);
  }

  return (
    <HomeCard style={styles.card} testID="copied-link-offer">
      <View style={styles.row}>
        <Link2 size={18} color={theme.colorTextSecondary} strokeWidth={1.75} />
        <View style={styles.text} accessible accessibilityLabel={`${OFFER_TITLE} ${OFFER_DETAIL}.`}>
          <ThemedText style={styles.title}>{OFFER_TITLE}</ThemedText>
          <ThemedText style={styles.detail}>{OFFER_DETAIL}</ThemedText>
        </View>
        <Clipboard.ClipboardPasteButton
          acceptedContentTypes={['url', 'plain-text']}
          displayMode="iconAndLabel"
          cornerStyle="medium"
          backgroundColor={colorRoles.action.fill}
          foregroundColor={colorRoles.action.labelOnFill}
          style={styles.paste}
          testID="copied-link-paste"
          onPress={(data) => {
            if (data.type !== 'text') return;
            holdPastedLink(data.text);
            sendPastedLinkOfferAway();
            setShown(false);
            router.push(ADD_LINK_ROUTE);
          }}
        />
        <Pressable
          onPress={dismiss}
          style={styles.close}
          accessibilityRole="button"
          accessibilityLabel="Dismiss"
          testID="copied-link-dismiss"
        >
          <X size={16} color={theme.colorTextSecondary} strokeWidth={1.75} />
        </Pressable>
      </View>
    </HomeCard>
  );
}

const styles = StyleSheet.create({
  card: {
    marginBottom: theme.space2,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space1,
  },
  text: {
    flex: 1,
  },
  title: {
    ...textStyles.bodyStrong,
    color: theme.colorTextPrimary,
  },
  detail: {
    ...textStyles.caption,
    color: theme.colorTextSecondary,
  },
  paste: {
    height: theme.hitTarget,
    width: theme.space6 + theme.space3,
  },
  close: {
    width: theme.hitTarget,
    height: theme.hitTarget,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
