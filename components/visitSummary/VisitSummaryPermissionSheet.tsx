import { Modal, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { theme } from '../../constants/theme';
import { PrimaryButton } from '../ui/PrimaryButton';
import { ThemedText } from '../ui/ThemedText';
import { useSheetCap } from '../../hooks/useLayoutClass';
import { VISIT_SUMMARY_PERMISSION as COPY } from '../../constants/visitSummaryCopy';
import { useSheetAnimationType } from '../motion/sheetMotion';

// The first use permission (round 6: B1; spec §7.1). Asked once, after the shipped AI permission,
// which still gates it. The parent owns the write (lib/visitSummaryConsent.ts): this surface only
// reports which button was pressed. Not now writes nothing. A failed write keeps the sheet up and
// says so. Scrolls, so at the largest text sizes Not now is never pushed out of reach.

export interface VisitSummaryPermissionSheetProps {
  visible: boolean;
  saving: boolean;
  error: string | null;
  onAllow: () => void;
  onNotNow: () => void;
  /** iOS: the sheet finished sliding away, so the next one may present (C-14). */
  onDismissed?: () => void;
}

export function VisitSummaryPermissionSheet({ visible, saving, error, onAllow, onNotNow, onDismissed }: VisitSummaryPermissionSheetProps) {
  const sheetAnimation = useSheetAnimationType();
  const sheetCap = useSheetCap();
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} transparent animationType={sheetAnimation} onRequestClose={saving ? () => {} : onNotNow} onDismiss={onDismissed}>
      <View style={styles.backdrop}>
        <View style={[styles.sheet, { paddingBottom: insets.bottom + theme.space2 }, sheetCap]} accessibilityViewIsModal testID="visit-summary-permission">
          <ScrollView bounces={false} showsVerticalScrollIndicator={false}>
            <ThemedText variant="heading" style={styles.title} accessibilityRole="header">{COPY.title}</ThemedText>
            <ThemedText variant="body" style={styles.body}>{COPY.body}</ThemedText>
            <ThemedText variant="body" style={styles.body}>{COPY.people}</ThemedText>
            <ThemedText variant="note" style={styles.note}>{COPY.settings}</ThemedText>
            {error ? <ThemedText variant="note" style={styles.error} accessibilityRole="alert">{error}</ThemedText> : null}
            <View style={styles.buttons}>
              <PrimaryButton label={COPY.allow} onPress={onAllow} loading={saving} testID="visit-summary-allow" />
              <PrimaryButton label={COPY.notNow} variant="plain" onPress={onNotNow} disabled={saving} testID="visit-summary-not-now" />
            </View>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: theme.colorScrim,
  },
  sheet: {
    maxHeight: '92%',
    backgroundColor: theme.colorSurface,
    borderTopLeftRadius: theme.radiusLarge,
    borderTopRightRadius: theme.radiusLarge,
    paddingHorizontal: theme.space3,
    paddingTop: theme.space3,
  },
  title: {
    color: theme.colorTextPrimary,
    paddingBottom: theme.space1_5,
  },
  body: {
    color: theme.colorTextPrimary,
    paddingBottom: theme.space1_5,
  },
  note: {
    color: theme.colorTextSecondary,
  },
  error: {
    color: theme.colorDestructive,
    paddingTop: theme.space1_5,
  },
  buttons: {
    paddingTop: theme.space3,
    gap: theme.space1,
  },
});
