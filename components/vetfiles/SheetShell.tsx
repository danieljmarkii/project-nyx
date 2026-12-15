import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { theme } from '../../constants/theme';
import { ThemedText } from '../ui/ThemedText';
import { RisingSheet } from '../motion/RisingSheet';

interface Props {
  visible: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: React.ReactNode;
}

// Bottom-sheet chrome shared by every Vet Files sheet (Name, Add type, Add
// documents), and matching ScopeMenu / PetSwitcherSheet so all of the app's sheets
// dim, grab and round identically.
//
// Extracted from VetDocumentMetaSheets in VF-3 when the add sheet became its third
// caller — a third hand-rolled copy is where the scrim opacity and the grabber
// width start drifting apart between sheets of the same feature.
export function SheetShell({ visible, onClose, title, subtitle, children }: Props) {
  const insets = useSafeAreaInsets();
  // Rises on the app's motion (CUL-3176); the scrim and the cap are RisingSheet's.
  return (
    <RisingSheet
      visible={visible}
      onRequestClose={onClose}
      onScrimPress={onClose}
      keyboardAvoiding
      accessibilityViewIsModal={false}
      style={[styles.sheet, { paddingBottom: insets.bottom + theme.space2 }]}
    >
      <View style={styles.grabber} />
      <ThemedText style={styles.title}>{title}</ThemedText>
      {subtitle ? <ThemedText style={styles.subtitle}>{subtitle}</ThemedText> : null}
      {children}
    </RisingSheet>
  );
}

const styles = StyleSheet.create({
  sheet: {
    backgroundColor: theme.colorSurface,
    borderTopLeftRadius: theme.radiusLarge,
    borderTopRightRadius: theme.radiusLarge,
    paddingTop: 10,
    paddingHorizontal: theme.space3,
    maxHeight: '80%',
  },
  grabber: {
    width: 36,
    height: 4,
    borderRadius: theme.radiusFull,
    backgroundColor: theme.colorBorderStrong,
    alignSelf: 'center',
    marginBottom: 14,
  },
  title: {
    fontSize: theme.textLG,
    fontWeight: theme.weightSemibold,
    color: theme.colorTextPrimary,
    letterSpacing: theme.trackingTight,
  },
  subtitle: {
    fontSize: theme.textSM,
    lineHeight: theme.lineHeightSM,
    color: theme.colorTextTertiary,
    marginTop: 4,
  },
});
