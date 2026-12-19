import { useEffect, useRef } from 'react';
import { AccessibilityInfo, View, StyleSheet, TouchableOpacity, Animated, Platform } from 'react-native';
import { colorRoles, shadows, theme } from '../../constants/theme';
import { setSnackbarAssistive, useSnackbarStore } from '../../store/snackbarStore';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { useLiveRegionAnnouncement } from '../../hooks/useLiveRegionAnnouncement';
import { COMPLETION_MOTION, EASE } from '../motion/completionMotion';

// The bar's real height, imported rather than re-derived: this file used to carry
// its own `Platform.OS === 'ios' ? 80 : 60` sourced by comment from
// app/(tabs)/_layout.tsx, which stopped defining it (CUL-599) — and the bar has
// since grown. The card must clear the bar so it is not occluded when the owner
// lands back on a tabs screen after a log.
import { TAB_HEIGHT } from '../nav/NyxTabBar';
import { ThemedText } from './ThemedText';
import { useTransientSeat } from './transientSeat';
import { spokenLine } from '../../lib/spokenLine';
import { actionAtBottomLine } from '../../constants/actionWhereCopy';
import { SwitchControl } from '../../modules/switch-control';

// Root-mounted snackbar overlay (B-005 PR 2). Store-driven (snackbarStore) so it
// survives the dismissal of whatever modal armed it — the food-detail "Remove
// from library" archives, dismisses its own modal, and this appears over the
// Foods tab underneath carrying Undo.
//
// Shares the completion cards' daylight ground (colorSurface lifted by shadows.lg, no
// outline, CUL-1691 PR 1), the same above-the-FAB position and the card's entry and
// exit (CUL-1691 PR 4, spec §2.3), so the two transient bottom surfaces read as one
// family. Entry: opacity 0 → 1 over `groundInMs` while it rises `riseFromPt` on the
// card's `riseSpring`. Exit: opacity 1 → 0 and a drift of `exitDriftPt` over `exitMs`,
// silent. Reduce Motion: an opacity crossfade over `crossfadeMs` in, opacity alone out,
// nothing translates. Every number is `COMPLETION_MOTION`'s, imported, never retyped
// (C-30); the card's arrival hook is not reused because the Snackbar has no mark, no
// words beat and no halo, only the ground's two beats.
//
// The ground is OPAQUE on purpose: iOS traces a layer shadow off the composite alpha,
// so a translucent card would grain its own shadow (#1125). The shadow sits on `card`,
// never on the transparent `wrapper` (Snackbar.test.tsx pins both).
export function Snackbar() {
  const { visible, payload, shown, runAction } = useSnackbarStore();
  const reduced = useReducedMotion();
  // Outside the column, over the flight (app/_layout.tsx), so its seat steps in by the
  // gutter itself: nothing at compact, beside the rail on the unfolded Duo (CUL-2267).
  const seat = useTransientSeat(false);

  // The rise and the drift are two values summed, as on the card: an exit that starts
  // mid-rise stops the rise where it stands and drifts from there, never snapping.
  const rise = useRef(new Animated.Value(COMPLETION_MOTION.riseFromPt)).current;
  const drift = useRef(new Animated.Value(0)).current;
  const opacity = useRef(new Animated.Value(0)).current;
  const translateY = useRef(Animated.add(rise, drift)).current;
  const live = useRef<Animated.CompositeAnimation | null>(null);
  const wasVisible = useRef(false);

  // Edges only: the first render with nothing shown animates nothing, and a second
  // `show()` over a visible Snackbar swaps the words without replaying the entry.
  useEffect(() => {
    if (visible === wasVisible.current) return;
    wasVisible.current = visible;
    live.current?.stop();
    const M = COMPLETION_MOTION;
    let a: Animated.CompositeAnimation;
    if (visible) {
      // An entry over a mid-exit Snackbar starts from its first frame.
      opacity.setValue(0);
      drift.setValue(0);
      if (reduced) {
        rise.setValue(0);
        a = Animated.timing(opacity, { toValue: 1, duration: M.crossfadeMs, useNativeDriver: true });
      } else {
        rise.setValue(M.riseFromPt);
        a = Animated.parallel([
          Animated.timing(opacity, {
            toValue: 1, duration: M.groundInMs, easing: EASE.fade, useNativeDriver: true,
          }),
          Animated.spring(rise, { toValue: 0, useNativeDriver: true, ...M.riseSpring }),
        ]);
      }
    } else {
      const fade = Animated.timing(opacity, {
        toValue: 0, duration: M.exitMs, easing: EASE.exit, useNativeDriver: true,
      });
      a = reduced
        ? fade
        : Animated.parallel([
            fade,
            Animated.timing(drift, {
              toValue: M.exitDriftPt, duration: M.exitMs, easing: EASE.exit, useNativeDriver: true,
            }),
          ]);
    }
    live.current = a;
    a.start();
  }, [visible, reduced, rise, drift, opacity]);

  useEffect(() => () => live.current?.stop(), []);

  useAssistiveTechToBar();

  // Every show is spoken (CUL-1709, C-44). The message carries an Android live region
  // and this is its iOS half, handed the same string. The key is the store's reveal count
  // (`shown`), not the words and not the payload: a second "Removed from your library" over
  // the first is a new confirmation the string alone cannot see, and a line said again after
  // a completion card is the same payload revealed again (CUL-3261). `runAction` and the
  // dwell's hide keep the count, so a dismissal never re-speaks.
  const said = payload ? snackbarSpokenLine(payload.message, payload.actionLabel, !!payload.onAction) : null;
  useLiveRegionAnnouncement(visible ? said : null, String(shown));

  // Keep the last payload mounted through the dismiss fade (the store preserves it
  // on hide). Nothing to render before the first show.
  if (!payload) return null;

  const hasAction = !!payload.actionLabel && !!payload.onAction;

  return (
    <Animated.View
      pointerEvents={visible ? 'box-none' : 'none'}
      // The payload stays mounted through the fade and after it, at opacity 0: hidden from
      // a screen reader too, or VoiceOver could still land on an Undo nobody can see.
      accessibilityElementsHidden={!visible}
      importantForAccessibility={visible ? 'auto' : 'no-hide-descendants'}
      style={[styles.wrapper, seat, { opacity, transform: [{ translateY }] }]}
    >
      {/* Keyed by the show so a repeat of the same words is a new node TalkBack hears. */}
      <View style={styles.card} key={shown}>
        <ThemedText
          style={styles.message}
          numberOfLines={2}
          accessibilityLiveRegion="polite"
          accessibilityLabel={said ?? undefined}
        >
          {payload.message}
        </ThemedText>
        {hasAction && (
          <TouchableOpacity
            onPress={runAction}
            hitSlop={12}
            style={styles.actionBtn}
            accessibilityRole="button"
            accessibilityLabel={payload.actionLabel}
          >
            <ThemedText style={styles.action}>{payload.actionLabel}</ThemedText>
          </TouchableOpacity>
        )}
      </View>
    </Animated.View>
  );
}

// What a screen reader hears for a line (CUL-3215). A line with an action says where the
// action is: a longer dwell only helps an owner who knows there is an Undo to reach, and it is
// the last element of a root overlay, nowhere near where their focus was. The words on screen
// are unchanged; this is the spoken label of the message node and the iOS announcement, so a
// sighted owner without a screen reader sees and hears exactly what they did.
// A drawn " · " is said as a pause through the house helper (lib/spokenLine.ts, HV-10), never
// read aloud as "middle dot".
export function snackbarSpokenLine(message: string, actionLabel: string | undefined, hasAction: boolean): string {
  const said = spokenLine(message).trim();
  if (!actionLabel || !hasAction) return said;
  const sentence = /[.?]$/.test(said) ? said : `${said}.`;
  return `${sentence} ${actionAtBottomLine(actionLabel)}`;
}

// Hand the bar the OS's answer to "is assistive tech on", so an action line under it dwells
// long enough to be heard and reached (CUL-3215, store/snackbarStore.ts). A screen reader on
// either platform (VoiceOver, TalkBack); on Android any accessibility service, which is how
// Switch Access shows itself; on iOS, Switch Control, which React Native cannot see, read from
// the local module (modules/switch-control). Root-mounted once, so one read and one listener
// per source for the app's life. A failed read, or a binary without the module, leaves that
// source off (today's toast), never throws.
function useAssistiveTechToBar(): void {
  useEffect(() => {
    let reader = false;
    let service = false;
    let switchControl = false;
    // A change event is newer than the first read, so a read that answers after one is dropped.
    let readerHeard = false;
    let serviceHeard = false;
    let switchHeard = false;
    let alive = true;
    const push = () => { if (alive) setSnackbarAssistive(reader || service || switchControl); };
    AccessibilityInfo.isScreenReaderEnabled()
      .then((on) => { if (!readerHeard) { reader = on === true; push(); } })
      .catch(() => {});
    const subs = [
      AccessibilityInfo.addEventListener('screenReaderChanged', (on: boolean) => { readerHeard = true; reader = on; push(); }),
    ];
    if (Platform.OS === 'android') {
      AccessibilityInfo.isAccessibilityServiceEnabled()
        .then((on) => { if (!serviceHeard) { service = on === true; push(); } })
        .catch(() => {});
      subs.push(
        AccessibilityInfo.addEventListener('accessibilityServiceChanged', (on: boolean) => { serviceHeard = true; service = on; push(); }),
      );
    }
    // The module is null off iOS, so Android and the web never reach it.
    const sc = Platform.OS === 'ios' ? SwitchControl : null;
    if (sc) {
      try {
        subs.push(sc.addListener('onChange', (e) => { switchHeard = true; switchControl = e?.running === true; push(); }));
        sc.isRunning()
          .then((on) => { if (!switchHeard) { switchControl = on === true; push(); } })
          .catch(() => {});
      } catch {
        // A module that throws on subscribe is a module that cannot answer: off, as today.
      }
    }
    return () => {
      alive = false;
      subs.forEach((sub) => sub?.remove());
    };
  }, []);
}

const styles = StyleSheet.create({
  // On a phone, above the FAB (bottom-right), matching the meal card's clearance so the
  // Undo action never sits under the floating button. At regular, `useTransientSeat`.
  wrapper: {
    position: 'absolute',
    bottom: TAB_HEIGHT + 64,
    left: theme.space2,
    right: theme.space2,
    zIndex: 50,
    elevation: 12,
  },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space2,
    // Opaque, under the shadow (see the header).
    backgroundColor: theme.colorSurface,
    paddingHorizontal: theme.space2,
    paddingVertical: 12,
    borderRadius: theme.radiusLarge,
    ...shadows.lg,
  },
  message: {
    flexGrow: 1,
    flexShrink: 1,
    fontSize: theme.textMD,
    color: theme.colorTextPrimary,
    fontWeight: theme.weightRegular,
  },
  // 44pt min touch target (the 3am-test floor) — the label alone is ~15pt.
  actionBtn: {
    minHeight: 44,
    justifyContent: 'center',
  },
  action: {
    fontSize: theme.textMD,
    // The action on the white ground: 9.42:1 (the teal ink was 5.17:1; CUL-2161).
    color: colorRoles.action.onLight,
    fontWeight: theme.weightMedium,
  },
});
