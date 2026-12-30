// Record's Weight view before the first weigh-in (CUL-3353; docs/nyx-record-requirements.md §7;
// the drawing is docs/culprit-weight-mockups.html round 1): an invitation, or the profile's weight
// and where it is from. The rows and their differences are `lib/recordWeight.ts`'s.
//
// THE NUMBER IS NEVER EXPLAINED (CUL-3452). It may be the one typed at setup, one changed since, or
// a copy of a weigh-in, and nothing here can tell which. Called the setup weight, a weight after a
// loss passes for the one the pet started at. So the card says whose number it is and no more.
//
// WHAT IT WAITS FOR. Nothing is said until `readWeighInsHere` has answered for the number on screen
// (C-12). A weigh-in the page has not read yet keeps the entries' placeholder, and weigh-ins that
// may still be on their way are never said to be missing when there is no number to show.
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { theme } from '../../constants/theme';
import { setupWeightText } from '../../lib/recordWeight';
import { readWeighInsHere, type WeighInsHere } from '../../lib/recordWeightReads';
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
  /** A live warning counts entries this phone does not hold, so none here is no answer. */
  behind?: boolean;
}

export function WeightView({ petId, petName, setupKg, behind = false }: Props) {
  const userId = useAuthStore((s) => s.user?.id ?? null);
  const hydrationTick = useSyncStore((s) => s.hydrationTick);
  // Held with the number it was asked about: another number is a question not answered yet.
  const [answer, setAnswer] = useState<{ kg: number | null; is: WeighInsHere | 'failed' } | null>(null);
  const [tries, setTries] = useState(0);
  useEffect(() => {
    let live = true;
    readWeighInsHere(petId, setupKg, userId)
      .catch((e): 'failed' => {
        console.warn('[record] weigh-ins read failed:', e);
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
  const unread = answer.is === 'unread' || behind;
  const setup = setupWeightText(setupKg);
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
          {unread ? <ThemedText style={styles.from}>{`From ${petName}’s profile`}</ThemedText> : null}
          <ThemedText style={styles.number}>
            {setup}
            <ThemedText style={styles.unit}>{' lb'}</ThemedText>
          </ThemedText>
          <ThemedText style={styles.body}>
            {unread ? arriving : `From ${petName}’s profile. Log a weigh-in and the line starts here.`}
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
