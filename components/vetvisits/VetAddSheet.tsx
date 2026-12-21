import { useEffect, useRef } from 'react';
import { type ViewInstance, BackHandler, Pressable, StyleSheet, TouchableOpacity, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { theme } from '../../constants/theme';
import { useSheetCap } from '../../hooks/useLayoutClass';
import { focusAccessibilityOnTap } from '../../lib/a11yFocus';
import { TextLink } from '../ui/TextLink';
import { ThemedText } from '../ui/ThemedText';

export type VetAddChoice = 'booked' | 'happened' | 'document';

interface Props {
  /** The RECORD's pet (CUL-574). */
  petName: string;
  /** The second row's title: the logging door's own words, which name every channel while
   *  Vet contacts is on. */
  happenedLabel: string;
  /** Absent where a document cannot be added from here; the row is then not drawn (C-7). */
  showDocument: boolean;
  onChoose: (choice: VetAddChoice) => void;
  onClose: () => void;
}

// The vet page's one add (Correct the visit row 09, CV-09.4; round 6 §B3): one question,
// asked first, with the answers the page can take. Booked or happened opens the booking
// sheet in that mode; a document opens Vet Files' own add.
//
// IT IS NOT AN RN `Modal`, ON PURPOSE (CUL-662). Its first two answers present the booking
// sheet, which is one. A Modal presented while another is still leaving is the wedge C-14
// records, and the fix there is to never have two. So this is a layer inside the screen:
// it declares `accessibilityViewIsModal`, takes focus to its title, and closes on the
// scrim, on *Done* and on Android's back.
export function VetAddSheet({ petName, happenedLabel, showDocument, onChoose, onClose }: Props) {
  const insets = useSafeAreaInsets();
  const sheetCap = useSheetCap();
  const titleRef = useRef<ViewInstance>(null);

  useEffect(() => {
    const t = setTimeout(() => focusAccessibilityOnTap(titleRef.current), 0);
    return () => clearTimeout(t);
  }, []);

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onClose();
      return true;
    });
    return () => sub.remove();
  }, [onClose]);

  const rows: { choice: VetAddChoice; title: string; sub: string }[] = [
    { choice: 'booked', title: 'The next visit', sub: 'a date, the clinic, what it’s for' },
    { choice: 'happened', title: happenedLabel, sub: 'what the vet said, the plan' },
    ...(showDocument
      ? [{ choice: 'document' as const, title: 'A document', sub: 'a photo, a PDF, the clinic’s email' }]
      : []),
  ];

  return (
    <View style={styles.backdrop} testID="vet-add-layer">
      <Pressable style={styles.scrim} onPress={onClose} accessibilityLabel="Close" testID="vet-add-scrim" />
      <View
        style={[styles.sheet, { paddingBottom: insets.bottom + theme.space2 }, sheetCap]}
        accessibilityViewIsModal
        testID="vet-add-sheet"
      >
        <View style={styles.grabber} />
        <View style={styles.titleRow}>
          <View ref={titleRef} accessible accessibilityRole="header" style={styles.titleBox}>
            <ThemedText style={styles.title}>Add to {petName}’s vet record</ThemedText>
          </View>
          <TextLink label="Done" onPress={onClose} testID="vet-add-done" />
        </View>
        <View style={styles.menu}>
          {rows.map((row) => (
            <TouchableOpacity
              key={row.choice}
              style={styles.menuRow}
              onPress={() => onChoose(row.choice)}
              activeOpacity={0.7}
              accessibilityRole="button"
              accessibilityLabel={`${row.title}, ${row.sub}`}
              testID={`vet-add-${row.choice}`}
            >
              <ThemedText style={styles.menuLabel}>{row.title}</ThemedText>
              <ThemedText style={styles.menuSub}>{row.sub}</ThemedText>
            </TouchableOpacity>
          ))}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  backdrop: { ...StyleSheet.absoluteFill, justifyContent: 'flex-end' },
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
  // Flush rows, each a box past the 44pt floor with no hitSlop, so none reaches into the
  // next (C-5).
  menuRow: { minHeight: theme.hitTarget, justifyContent: 'center', paddingVertical: theme.space1 },
  menuLabel: {
    fontSize: theme.textMD,
    fontWeight: theme.weightMedium,
    color: theme.colorTextPrimary,
  },
  menuSub: {
    fontSize: theme.textSM,
    lineHeight: theme.lineHeightSM,
    color: theme.colorTextSecondary,
  },
});
