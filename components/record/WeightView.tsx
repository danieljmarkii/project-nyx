// Record's Weight view before the first weigh-in (CUL-3353; docs/nyx-record-requirements.md §7;
// the drawing is docs/culprit-weight-mockups.html round 1): an invitation, or the weight typed at
// setup said for what it is. The rows and their differences are `lib/recordWeight.ts`'s.
//
// It stands where the entries would, so it is drawn only once a read has answered with no
// weigh-in (C-12), and goes at the first one.
import { StyleSheet } from 'react-native';
import { theme } from '../../constants/theme';
import { setupWeightText } from '../../lib/recordWeight';
import { useUiStore } from '../../store/uiStore';
import { Card } from '../ui/Card';
import { PrimaryButton } from '../ui/PrimaryButton';
import { ThemedText } from '../ui/ThemedText';

interface Props {
  petName: string;
  /** The profile's weight, which with no weigh-in on record is one the owner typed. */
  setupKg: number | null;
}

export function WeightView({ petName, setupKg }: Props) {
  const openLogSheet = useUiStore((s) => s.openLogSheet);
  const setup = setupWeightText(setupKg);
  return (
    <Card elevated style={styles.card} testID={setup === null ? 'record-no-weigh-ins' : 'record-setup-weight'}>
      {setup === null ? (
        <>
          <ThemedText style={styles.title}>No weigh-ins yet</ThemedText>
          <ThemedText style={styles.body}>{`Log one and ${petName}’s line starts here. The same scale each time works best.`}</ThemedText>
        </>
      ) : (
        <>
          <ThemedText style={styles.from}>{`From ${petName}’s profile`}</ThemedText>
          <ThemedText style={styles.number}>
            {setup}
            <ThemedText style={styles.unit}>{' lb'}</ThemedText>
          </ThemedText>
          <ThemedText style={styles.body}>
            {`Typed when you set ${petName} up. It isn’t a weigh-in, so it stays off the chart. Log one and the line starts here.`}
          </ThemedText>
        </>
      )}
      <PrimaryButton label="Log a weight" onPress={() => openLogSheet('weight_check')} style={styles.button} testID="record-log-weight" />
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { marginHorizontal: theme.space2, marginTop: theme.space1 },
  title: { fontFamily: theme.fontDisplay, fontSize: theme.textXL, lineHeight: theme.lineHeightXL, color: theme.colorTextPrimary },
  from: { fontSize: theme.textSM, lineHeight: theme.lineHeightSM, color: theme.colorTextTertiary },
  number: { fontSize: theme.text2XL, fontWeight: theme.weightMedium, color: theme.colorTextPrimary },
  unit: { fontSize: theme.textLG, fontWeight: theme.weightRegular, color: theme.colorTextTertiary },
  body: { marginTop: theme.space0_75, fontSize: theme.textMD, lineHeight: theme.lineHeightBody, color: theme.colorTextSecondary },
  button: { alignSelf: 'flex-start', marginTop: theme.space2, minHeight: theme.hitTarget, paddingHorizontal: theme.space3, borderRadius: theme.radiusFull },
});
