// Record's Weight view before the first weigh-in (CUL-3353; docs/nyx-record-requirements.md §7;
// the drawing is docs/culprit-weight-mockups.html round 1): an invitation, or the weight typed at
// setup said for what it is. The rows and their differences are `lib/recordWeight.ts`'s.
//
// WHAT IT WAITS FOR. The profile's weight can be a weigh-in's own number, so nothing is said about
// it until `readProfileWeightIs` has answered for the number on screen (C-12). A weigh-in the page
// has not read yet keeps the entries' placeholder; entries this phone never finished reading are
// never said to be missing: the number is then shown as the profile's and nothing more.
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { theme } from '../../constants/theme';
import { setupWeightText } from '../../lib/recordWeight';
import { readProfileWeightIs, type ProfileWeightIs } from '../../lib/recordWeightReads';
import { useAuthStore } from '../../store/authStore';
import { useSyncStore } from '../../store/syncStore';
import { useUiStore } from '../../store/uiStore';
import { Card } from '../ui/Card';
import { PrimaryButton } from '../ui/PrimaryButton';
import { ThemedText } from '../ui/ThemedText';
import { EntriesWaiting, RecordFailed } from './RecordStates';

interface Props {
  petId: string;
  petName: string;
  /** The profile's weight. */
  setupKg: number | null;
}

export function WeightView({ petId, petName, setupKg }: Props) {
  const userId = useAuthStore((s) => s.user?.id ?? null);
  const hydrationTick = useSyncStore((s) => s.hydrationTick);
  // Held with the number it was asked about: another number is a question not answered yet.
  const [answer, setAnswer] = useState<{ kg: number | null; is: ProfileWeightIs | 'failed' } | null>(null);
  const [tries, setTries] = useState(0);
  useEffect(() => {
    let live = true;
    readProfileWeightIs(petId, setupKg, userId)
      .catch((e): 'failed' => {
        console.warn('[record] profile weight read failed:', e);
        return 'failed';
      })
      .then((is) => {
        if (live) setAnswer({ kg: setupKg, is });
      });
    return () => {
      live = false;
    };
  }, [petId, setupKg, userId, hydrationTick, tries]);
  const openLogSheet = useUiStore((s) => s.openLogSheet);
  if (answer === null || answer.kg !== setupKg || answer.is === 'weighed') return <EntriesWaiting />;
  const log = <PrimaryButton label="Log a weight" onPress={() => openLogSheet('weight_check')} style={styles.button} testID="record-log-weight" />;
  if (answer.is === 'failed') {
    return (
      <View style={styles.failed}>
        <RecordFailed petName={petName} onRetry={() => setTries((n) => n + 1)} />
        {log}
      </View>
    );
  }
  const unread = answer.is === 'unread';
  // Not known to be typed, it is still the profile's number, and says no more than that.
  const setup = answer.is === 'removed' ? null : setupWeightText(setupKg);
  const arriving = `Any weigh-ins already logged for ${petName} will show here once they reach this phone. You can still log one now.`;
  return (
    <Card elevated style={styles.card} testID={unread ? 'record-weigh-ins-unread' : setup === null ? 'record-no-weigh-ins' : 'record-setup-weight'}>
      {unread && setup === null ? (
        <>
          <ThemedText style={styles.title}>Weigh-ins haven’t loaded yet</ThemedText>
          <ThemedText style={styles.body}>{arriving}</ThemedText>
        </>
      ) : setup === null ? (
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
            {unread ? arriving : `Typed when you set ${petName} up. It isn’t a weigh-in, so it stays off the chart. Log one and the line starts here.`}
          </ThemedText>
        </>
      )}
      {log}
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { marginHorizontal: theme.space2, marginTop: theme.space1 },
  failed: { alignItems: 'center' },
  title: { fontFamily: theme.fontDisplay, fontSize: theme.textXL, lineHeight: theme.lineHeightXL, color: theme.colorTextPrimary },
  from: { fontSize: theme.textSM, lineHeight: theme.lineHeightSM, color: theme.colorTextTertiary },
  number: { fontSize: theme.text2XL, fontWeight: theme.weightMedium, color: theme.colorTextPrimary },
  unit: { fontSize: theme.textLG, fontWeight: theme.weightRegular, color: theme.colorTextTertiary },
  body: { marginTop: theme.space0_75, fontSize: theme.textMD, lineHeight: theme.lineHeightBody, color: theme.colorTextSecondary },
  button: { alignSelf: 'flex-start', marginTop: theme.space2, minHeight: theme.hitTarget, paddingHorizontal: theme.space3, borderRadius: theme.radiusFull },
});
