import { useEffect, useRef } from 'react';
import { type ViewInstance, Modal, Pressable, StyleSheet, TouchableOpacity, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colorRoles, theme } from '../../constants/theme';
import { useSheetCap } from '../../hooks/useLayoutClass';
import { focusAccessibility } from '../../lib/a11yFocus';
import { TextLink } from '../ui/TextLink';
import { ThemedText } from '../ui/ThemedText';
import { useSheetAnimationType } from '../motion/sheetMotion';

// ⋯ on a booking that is not a visit yet (Correct the visit §4.5, CV-11.0; mock round 2 §C):
// *Change this appointment* and *It didn't happen*, and on the Booked face *Copy as text*
// (CV-12.1). The Visited face's ⋯ is `VisitSheet`'s
// menu, which is drawn over a saved visit; a booking has none, so its menu is its own
// small sheet with the same frame.
//
// IT IS THE PAGE'S ONE MODAL WHILE IT IS UP (CUL-662): the host mounts it only when no other
// sheet is open, and each row closes it before anything else is presented.
//
// *It didn't happen* IS IN NEUTRAL INK AND ASKS NOTHING (CV-07.1, C-21): it acts at once and
// the host offers *Undo*. The booking, its questions and its notes move to *Didn't happen*
// on the vet page, so nothing here is lost.

interface Props {
  /** The RECORD's pet (CUL-574). */
  petName: string;
  onChange: () => void;
  onDidntHappen: () => void;
  /**
   * *Copy as text* (CV-12.1): the Booked face's third row, the rundown and the questions as
   * plain text for whoever is taking the pet in. Absent on the Today face, where no row is
   * drawn (C-7).
   */
  onCopyAsText?: () => void;
  onClose: () => void;
}

export function BookingMenuSheet({ petName, onChange, onDidntHappen, onCopyAsText, onClose }: Props) {
  const sheetAnimation = useSheetAnimationType();
  const insets = useSafeAreaInsets();
  const sheetCap = useSheetCap();
  const titleRef = useRef<ViewInstance>(null);

  // Focus moves to the sheet's title, as the page's other sheets do (CV-02.9).
  useEffect(() => {
    const t = setTimeout(() => focusAccessibility(titleRef.current), 0);
    return () => clearTimeout(t);
  }, []);

  return (
    <Modal visible transparent animationType={sheetAnimation} onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <Pressable style={styles.scrim} onPress={onClose} accessibilityLabel="Close" testID="booking-menu-scrim" />
        <View
          style={[styles.sheet, { paddingBottom: insets.bottom + theme.space2 }, sheetCap]}
          accessibilityViewIsModal
          testID="booking-menu"
        >
          <View style={styles.grabber} />
          <View style={styles.titleRow}>
            <View ref={titleRef} accessible accessibilityRole="header" style={styles.titleBox}>
              <ThemedText style={styles.title}>{petName}’s vet visit</ThemedText>
            </View>
            <TextLink label="Done" onPress={onClose} testID="booking-menu-done" />
          </View>
          <View style={styles.menu}>
            <TouchableOpacity
              style={styles.menuRow}
              onPress={onChange}
              activeOpacity={0.7}
              accessibilityRole="button"
              testID="booking-menu-change"
            >
              <ThemedText style={styles.menuLabel}>Change this appointment</ThemedText>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.menuRow}
              onPress={onDidntHappen}
              activeOpacity={0.7}
              accessibilityRole="button"
              accessibilityHint="Moves it to Didn’t happen on the vet page. You can put it back."
              testID="booking-menu-didnt"
            >
              <ThemedText style={styles.menuNeutral}>It didn’t happen</ThemedText>
            </TouchableOpacity>
            {onCopyAsText ? (
              <TouchableOpacity
                style={[styles.menuRow, styles.menuRowTall]}
                onPress={onCopyAsText}
                activeOpacity={0.7}
                accessibilityRole="button"
                accessibilityLabel={`Copy as text, for whoever’s taking ${petName} in`}
                testID="booking-menu-copy"
              >
                <ThemedText style={styles.menuNeutral}>Copy as text</ThemedText>
                <ThemedText style={styles.menuSub}>for whoever’s taking {petName} in</ThemedText>
              </TouchableOpacity>
            ) : null}
          </View>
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
  title: {
    fontSize: theme.textLG,
    fontWeight: theme.weightSemibold,
    lineHeight: theme.lineHeightLG,
    color: theme.colorTextPrimary,
    letterSpacing: theme.trackingTight,
  },
  menu: { marginTop: theme.space1 },
  // Flush rows, each a full 44pt box with no hitSlop, so neither reaches into the other (C-5).
  menuRow: { minHeight: theme.hitTarget, justifyContent: 'center' },
  // Two lines of text, so the box grows past the floor instead of crowding it.
  menuRowTall: { paddingVertical: theme.space1 },
  menuLabel: {
    fontSize: theme.textMD,
    fontWeight: theme.weightMedium,
    color: colorRoles.action.onLight,
  },
  menuSub: {
    fontSize: theme.textXS,
    lineHeight: theme.lineHeightXS,
    color: theme.colorTextTertiary,
  },
  menuNeutral: {
    fontSize: theme.textMD,
    fontWeight: theme.weightMedium,
    color: theme.colorTextPrimary,
  },
});
