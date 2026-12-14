import { useEffect, useRef, type ReactNode } from 'react';
import { type ViewInstance, Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { theme } from '../../constants/theme';
import { useSheetCap, useSheetMaxHeight } from '../../hooks/useLayoutClass';
import { focusAccessibility } from '../../lib/a11yFocus';
import { TextLink } from '../ui/TextLink';
import { ThemedText } from '../ui/ThemedText';
import { useSheetAnimationType } from '../motion/sheetMotion';

// The frame the visit page's link sheets share (Correct the visit, CUL-2821; mock round 2
// §B3, §B4, §B6): the scrim, the grabber, a title VoiceOver lands on, and *Done*.
//
// ONE `Modal`, AND NOTHING INSIDE IT PRESENTS ANOTHER (CUL-662). *Move to another visit*
// swaps this frame's content for `VisitPickerPanel`; it never opens a second sheet. The
// page presents one of its sheets at a time and returns focus to the row that opened it.
//
// The way out is a control, never only the scrim (the `VisitSheet` rule): at the largest
// text a long list leaves the scrim a sliver.

interface Props {
  title: string;
  /** One quiet line under the title: what the sheet changes, and what it leaves alone. */
  subtitle?: string;
  /** Re-focuses the title when it changes (the sheet's content swapped in place). */
  focusKey?: string;
  onClose: () => void;
  children: ReactNode;
  testID: string;
}

export function LinkSheetFrame({ title, subtitle, focusKey, onClose, children, testID }: Props) {
  const sheetAnimation = useSheetAnimationType();
  const insets = useSafeAreaInsets();
  const sheetCap = useSheetCap();
  // A short window (the SE, a fold) lets the sheet stand taller; its list gives up the rest.
  const shortMaxHeight = useSheetMaxHeight(insets.top);
  const titleRef = useRef<ViewInstance>(null);

  // Frame F8: focus moves to the sheet's title, and again when the content swaps.
  useEffect(() => {
    const t = setTimeout(() => focusAccessibility(titleRef.current), 0);
    return () => clearTimeout(t);
  }, [focusKey]);

  return (
    <Modal visible transparent animationType={sheetAnimation} onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <Pressable style={styles.scrim} onPress={onClose} accessibilityLabel="Close" testID={`${testID}-scrim`} />
        <View
          style={[
            styles.sheet,
            { paddingBottom: insets.bottom + theme.space2 },
            sheetCap,
            shortMaxHeight !== null && { maxHeight: shortMaxHeight },
          ]}
          accessibilityViewIsModal
          testID={testID}
        >
          <View style={styles.grabber} />
          <View style={styles.titleRow}>
            <View ref={titleRef} accessible accessibilityRole="header" style={styles.titleBox}>
              <ThemedText style={styles.title}>{title}</ThemedText>
            </View>
            <TextLink label="Done" onPress={onClose} style={styles.done} testID={`${testID}-done`} />
          </View>
          {subtitle ? <ThemedText style={styles.subtitle}>{subtitle}</ThemedText> : null}
          <ScrollView style={styles.scroll} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
            {children}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, justifyContent: 'flex-end' },
  scrim: { ...StyleSheet.absoluteFill, backgroundColor: theme.colorScrim },
  sheet: {
    backgroundColor: theme.colorSurface,
    borderTopLeftRadius: theme.radiusLarge,
    borderTopRightRadius: theme.radiusLarge,
    paddingTop: theme.space1_5,
    paddingHorizontal: theme.space3,
    // The sheet never covers the whole window: a strip of scrim stays tappable.
    maxHeight: '80%',
  },
  grabber: {
    width: theme.space4,
    height: theme.space0_5,
    borderRadius: theme.radiusFull,
    backgroundColor: theme.colorBorderStrong,
    alignSelf: 'center',
    marginBottom: theme.space1_5,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    columnGap: theme.space2,
  },
  titleBox: { flex: 1, minWidth: 0 },
  done: { alignSelf: 'center' },
  title: {
    fontSize: theme.textLG,
    fontWeight: theme.weightSemibold,
    lineHeight: theme.lineHeightLG,
    color: theme.colorTextPrimary,
    letterSpacing: theme.trackingTight,
  },
  subtitle: {
    fontSize: theme.textSM,
    lineHeight: theme.lineHeightSM,
    color: theme.colorTextTertiary,
  },
  scroll: { flexGrow: 0, flexShrink: 1 },
  content: { paddingTop: theme.space1_5 },
});
