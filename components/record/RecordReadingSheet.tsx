// Asking to read the record (CUL-3339; docs/nyx-record-requirements.md §6.4): what it does,
// everything that is sent, and the two answers side by side at one size (the AI permission sheet's
// rule). Leaving it any other way writes nothing. The caller owns the write. It scrolls, so at the
// largest text neither answer is out of reach.
import { ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ALLOW_LABEL, AI_NAMED, DONT_ALLOW_LABEL, WHATS_SENT_DONE, recordReadingCopy } from '../../constants/aiConsentCopy';
import { theme } from '../../constants/theme';
import { RisingSheet } from '../motion/RisingSheet';
import { PrimaryButton } from '../ui/PrimaryButton';
import { ThemedText } from '../ui/ThemedText';

interface Props {
  visible: boolean;
  /** The one pet's name, or null for *your pet's*: the answer covers the account. */
  petName: string | null;
  saving: 'yes' | 'no' | null;
  error: string | null;
  /** False while AI reading itself is off: the words can be read, and a yes would do nothing. */
  canAllow?: boolean;
  onAnswer: (granted: boolean) => void;
  onClose: () => void;
}

export function RecordReadingSheet({ visible, petName, saving, error, canAllow = true, onAnswer, onClose }: Props) {
  const insets = useSafeAreaInsets();
  const copy = recordReadingCopy(petName);
  const leave = saving === null ? onClose : () => {};
  return (
    <RisingSheet
      visible={visible}
      onRequestClose={leave}
      onScrimPress={leave}
      scrimLabel="Close"
      style={[styles.sheet, { paddingBottom: insets.bottom + theme.space2 }]}
      testID="record-reading-sheet"
    >
      <ScrollView bounces={false} showsVerticalScrollIndicator={false}>
        <ThemedText style={styles.title} accessibilityRole="header">{copy.title}</ThemedText>
        <ThemedText style={styles.body}>
          <ThemedText style={styles.strong}>{AI_NAMED}</ThemedText>
          {copy.body}
        </ThemedText>
        <ThemedText style={styles.body}>{copy.isNot}</ThemedText>
        <View style={styles.sent}>
          {copy.sent.map((s) => (
            <View key={s.title} accessible>
              <ThemedText style={styles.sentTitle}>{s.title}</ThemedText>
              <ThemedText style={styles.sentBody}>{s.body}</ThemedText>
            </View>
          ))}
        </View>
        <ThemedText style={styles.small}>{`${copy.without} ${copy.settings}`}</ThemedText>
        {error !== null ? <ThemedText style={styles.error} accessibilityRole="alert">{error}</ThemedText> : null}
        {!canAllow ? (
          <PrimaryButton label={WHATS_SENT_DONE} variant="secondary" onPress={onClose} style={styles.done} testID="record-reading-done" />
        ) : <View style={styles.pair}>
          <PrimaryButton label={DONT_ALLOW_LABEL} variant="secondary" onPress={() => onAnswer(false)} loading={saving === 'no'} disabled={saving === 'yes'} style={styles.pairButton} testID="record-reading-no" />
          <PrimaryButton label={ALLOW_LABEL} onPress={() => onAnswer(true)} loading={saving === 'yes'} disabled={saving === 'no'} style={styles.pairButton} testID="record-reading-yes" />
        </View>}
      </ScrollView>
    </RisingSheet>
  );
}

const styles = StyleSheet.create({
  sheet: {
    maxHeight: '92%',
    backgroundColor: theme.colorSurface,
    borderTopLeftRadius: theme.radiusLarge,
    borderTopRightRadius: theme.radiusLarge,
    paddingHorizontal: theme.space3,
    paddingTop: theme.space3,
  },
  title: { marginBottom: theme.space1_5, fontFamily: theme.fontDisplay, fontSize: theme.textXL, lineHeight: theme.lineHeightXL, color: theme.colorTextPrimary },
  body: { marginBottom: theme.space1_5, fontSize: theme.textMD, lineHeight: theme.lineHeightBody, color: theme.colorTextPrimary },
  strong: { fontSize: theme.textMD, fontWeight: theme.weightSemibold, color: theme.colorTextPrimary },
  sent: { gap: theme.space1_5, marginBottom: theme.space1_5, padding: theme.space1_5, borderRadius: theme.radiusSmall, backgroundColor: theme.colorSurfaceSubtle },
  sentTitle: { fontSize: theme.textSM, fontWeight: theme.weightSemibold, color: theme.colorTextPrimary },
  sentBody: { marginTop: theme.space0_5, fontSize: theme.textSM, lineHeight: theme.lineHeightSMLoose, color: theme.colorTextSecondary },
  small: { fontSize: theme.textSM, lineHeight: theme.lineHeightSMLoose, color: theme.colorTextSecondary },
  error: { marginTop: theme.space1, fontSize: theme.textSM, color: theme.colorDestructive },
  pair: { flexDirection: 'row', gap: theme.space1, marginTop: theme.space2 },
  pairButton: { flex: 1 },
  done: { marginTop: theme.space2 },
});
