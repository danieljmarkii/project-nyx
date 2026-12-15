// The bottom sheet's Modal, on the app's rise (CUL-3176). `sheetMotion.ts` holds the physics;
// this file holds the one Modal shape every bottom sheet presents with, so a sheet names its
// panel and its scrim and never restates the wiring.
//
// WHY A COMPONENT. Four sheets took `useSheetMotion` by hand (the log sheet, Send, the date
// range, the mix) and each wrote the same eight lines: `animationType="none"`, `onShow`, the
// backdrop that stops taking touches while the sheet leaves, an animated scrim around the
// pressable, an animated panel. Eighteen more would have made twenty-two copies of the order
// those lines must run in (C-30: a second caller lifts the module).
//
// THE PANEL IS HELD TO THE COLUMN HERE (CUL-2243): `useSheetCap()` is applied once, on the
// panel, so no caller can forget it and `guards/sheetCap.test.ts` sees it beside the Modal.
//
// `onDismiss` STILL MEANS DISMISSED. Three sheets present a sibling Modal from it (C-14). It is
// passed to the Modal untouched, and the Modal's `visible` now goes false at the END of the
// exit, so it fires after the sheet has left and the platform has taken the window down: the
// same moment as before, later by the exit.
//
// SheetPresence. About half the sheets are closed by their parent unmounting them, and a
// sheet that is gone cannot play its way out. The parent wraps the conditional instead:
//
//   <SheetPresence>{open ? <ExposureReasonSheet … /> : null}</SheetPresence>
//
// It keeps the last element mounted, its props frozen at their last live render, with the
// sheet asked down, until `onExited`. A DIFFERENT sheet asked for in that window (another
// type or key) waits for the exit, so one Modal is dismissed before the next is presented
// and never in the same commit (C-14; the CUL-1472 re-key race). The same sheet asked back
// mid-exit rises again from where it is. No timer: the exit's own end is the signal.
//
// WHAT `onExited` PROMISES, exactly: it runs in the commit AFTER the one that set the Modal's
// `visible` false. With `animationType="none"` iOS takes the window down without animating,
// so the next presentation never meets a sheet on screen or mid-slide, which the same-commit
// swap and the platform's slide both did. It is not iOS's `onDismiss` (the native callback,
// a beat later): the three hand-offs that already waited on that keep it.

import { createContext, useCallback, useContext, useRef, useState, type ReactElement, type ReactNode } from 'react';
import {
  Animated, KeyboardAvoidingView, Modal, Platform, Pressable, StyleSheet, View,
  useWindowDimensions, type StyleProp, type ViewStyle,
} from 'react-native';
import { theme } from '../../constants/theme';
import { useAppActive } from '../../hooks/useAppActive';
import { useSheetCap } from '../../hooks/useLayoutClass';
import { useSheetMotion } from './sheetMotion';

interface Presence {
  visible: boolean;
  onExited: () => void;
}

const PresenceContext = createContext<Presence | null>(null);

interface RisingSheetProps {
  /** The FACT (C-30). Omitted: up. Inside a `SheetPresence` the sheet is up only while
   *  both say so, so a caller that passes `visible` still leaves when the presence does. */
  visible?: boolean;
  /** Android back. */
  onRequestClose?: () => void;
  /** A tap on the scrim. Omitted: the scrim takes the tap and does nothing with it. */
  onScrimPress?: () => void;
  scrimLabel?: string;
  scrimTestID?: string;
  /** The scrim's own colour, where a sheet's differs from the house scrim. */
  scrimStyle?: StyleProp<ViewStyle>;
  /** iOS: the Modal has finished dismissing, so a sibling may present (C-14). */
  onDismiss?: () => void;
  /** A commit after the Modal is down at the end of an exit. */
  onExited?: () => void;
  /** The keyboard lifts the sheet (iOS padding), for a sheet with a field low in it. */
  keyboardAvoiding?: boolean;
  /** The panel's own look: surface, radius, padding. Position and motion are this file's. */
  style?: StyleProp<ViewStyle>;
  testID?: string;
  /** The panel declares itself modal (C-14). On by default. */
  accessibilityViewIsModal?: boolean;
  statusBarTranslucent?: boolean;
  children: ReactNode;
}

export function RisingSheet({
  visible, onRequestClose, onScrimPress, scrimLabel = 'Close', scrimTestID, scrimStyle,
  onDismiss, onExited, keyboardAvoiding = false, style, testID,
  accessibilityViewIsModal = true, statusBarTranslucent, children,
}: RisingSheetProps) {
  const presence = useContext(PresenceContext);
  const { height: windowHeight } = useWindowDimensions(); // window-width-ok: the sheet's travel is the window HEIGHT, never a width
  const appActive = useAppActive();
  const sheetCap = useSheetCap();
  const asked = (visible ?? true) && (presence?.visible ?? true);
  const presenceExited = presence?.onExited;
  const exited = useCallback(() => {
    onExited?.();
    presenceExited?.();
  }, [onExited, presenceExited]);
  const motion = useSheetMotion({
    visible: asked, veil: 'own', travelPt: windowHeight, appActive, onExited: exited,
  });
  const Backdrop = keyboardAvoiding ? KeyboardAvoidingView : View;
  const backdropProps = keyboardAvoiding && Platform.OS === 'ios' ? { behavior: 'padding' as const } : {};

  return (
    <Modal
      visible={motion.modalVisible}
      transparent
      animationType="none"
      onShow={motion.onShow}
      // Android back while the sheet is leaving is not a second close.
      onRequestClose={motion.phase === 'exiting' ? undefined : onRequestClose}
      onDismiss={onDismiss}
      statusBarTranslucent={statusBarTranslucent}
    >
      <Backdrop
        style={styles.backdrop}
        {...backdropProps}
        pointerEvents={motion.phase === 'exiting' ? 'none' : 'auto'}
      >
        <Animated.View style={[StyleSheet.absoluteFill, styles.scrim, scrimStyle, motion.scrimStyle]}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={onScrimPress}
            accessibilityLabel={onScrimPress ? scrimLabel : undefined}
            accessibilityRole={onScrimPress ? 'button' : undefined}
            accessible={onScrimPress !== undefined}
            testID={scrimTestID}
          />
        </Animated.View>
        <Animated.View
          style={[style, sheetCap, motion.sheetStyle]}
          accessibilityViewIsModal={accessibilityViewIsModal}
          testID={testID}
        >
          {children}
        </Animated.View>
      </Backdrop>
    </Modal>
  );
}

function sameSheet(a: ReactElement, b: ReactElement): boolean {
  return a.type === b.type && a.key === b.key;
}

/**
 * Holds a parent-unmounted sheet through its exit; see the header. THE CHILD MUST PRESENT
 * THROUGH `RisingSheet`: a child that never reads the presence never reports its exit, and
 * would be held on screen. A page sheet or a full-screen Modal stays outside it.
 *
 * `onExited` is the host's door out: a door that presents another Modal or a modal route
 * waits for it, so the sheet's window is down before the next one goes up (C-14).
 */
export function SheetPresence({ children, onExited: onHostExited }: {
  children: ReactElement | null;
  onExited?: () => void;
}) {
  const [held, setHeld] = useState<ReactElement | null>(children);
  // The last element rendered live: what stays on screen, frozen, while it leaves.
  const lastLive = useRef<ReactElement | null>(children);
  const asked = useRef(children);
  asked.current = children;
  const hostExited = useRef(onHostExited);
  hostExited.current = onHostExited;

  let current = held;
  if (current === null && children !== null) {
    // Nothing on screen: the asked sheet presents now (a render-phase update of own state).
    current = children;
    setHeld(children);
  }
  const live = current !== null && children !== null && sameSheet(current, children);
  if (live) lastLive.current = children;

  const onExited = useCallback(() => {
    // The next sheet, if one was asked for while this one left; else nothing.
    lastLive.current = asked.current;
    setHeld(asked.current);
    hostExited.current?.();
  }, []);

  if (current === null) return null;
  const element = live ? children : lastLive.current;
  return (
    <PresenceContext.Provider value={{ visible: live, onExited }}>
      {element}
    </PresenceContext.Provider>
  );
}

/**
 * A host's view of one `SheetPresence` slot: whether it still holds a sheet (the one leaving
 * included), the `onExited` to hand the presence, and `afterDown(fn)`, which runs `fn` now
 * when the slot is empty and otherwise once the sheet has left. A door out of a sheet that
 * presents anything (a Modal, a modal route, a page whose mount opens one) goes through
 * `afterDown`, and a sibling Modal the host renders waits on `!held` (C-14).
 */
export function useSheetSlot(asked: boolean) {
  const [held, setHeld] = useState(asked);
  if (asked && !held) setHeld(true);
  const askedRef = useRef(asked);
  askedRef.current = asked;
  const heldRef = useRef(held || asked);
  heldRef.current = held || asked;
  const queue = useRef<(() => void)[]>([]);
  const onExited = useCallback(() => {
    setHeld(askedRef.current);
    if (askedRef.current) return;
    heldRef.current = false;
    const due = queue.current;
    queue.current = [];
    for (const fn of due) fn();
  }, []);
  const afterDown = useCallback((fn: () => void) => {
    if (heldRef.current) queue.current.push(fn);
    else fn();
  }, []);
  return { held: held || asked, onExited, afterDown };
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, justifyContent: 'flex-end' },
  scrim: { backgroundColor: theme.colorScrim },
});
