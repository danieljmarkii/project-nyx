// Record with nothing to draw yet (CUL-3327; docs/nyx-record-requirements.md §7): waiting,
// couldn't load, nothing logged, and a view with nothing in it. CUL-3328 fills in the rest of
// §7's states here.
import { StyleSheet, View } from 'react-native';
import { theme } from '../../constants/theme';
import type { RecordView } from '../../lib/recordViews';
import { EmptyState } from '../ui/EmptyState';
import { Skeleton } from '../ui/Skeleton';

export function RecordFailed({ onRetry }: { onRetry: () => void }) {
  return <EmptyState title="Couldn't load the record" action={{ label: 'Try again', onPress: onRetry }} testID="record-failed" />;
}

export function NothingLogged({ petName }: { petName: string }) {
  return (
    <EmptyState
      title="Nothing logged yet"
      body={`Tap + anywhere to log ${petName}'s first food or symptom. Everything you log builds up here.`}
      testID="record-empty"
    />
  );
}

/** Weight is the one view that is there before it holds anything (R-8). */
export function NothingInView({ view, petName }: { view: RecordView; petName: string }) {
  if (view.kind !== 'weight') return null;
  return (
    <EmptyState
      title="No weigh-ins yet"
      body={`Log one and ${petName}'s line starts here. The same scale each time works best.`}
      testID="record-no-weigh-ins"
    />
  );
}

const HIDDEN = { accessibilityElementsHidden: true, importantForAccessibility: 'no-hide-descendants' } as const;
const CHART_H = 150;
const ROWS = [0, 1, 2, 3, 4];

/** The entries' own shape while their read is out. */
export function EntriesWaiting() {
  return (
    <View style={styles.waiting} {...HIDDEN} testID="record-entries-waiting">
      <Skeleton width="40%" height={theme.textLG} />
      {ROWS.map((i) => <Skeleton key={i} width={i % 2 === 0 ? '88%' : '72%'} height={theme.textMD} />)}
    </View>
  );
}

/** The whole page's, until the record has answered. */
export function RecordWaiting() {
  return (
    <View {...HIDDEN} testID="record-waiting">
      <View style={styles.waiting}>
        <Skeleton width="60%" height={theme.space5} radius={theme.radiusSmall} />
        <Skeleton height={CHART_H} radius={theme.radiusSmall} />
      </View>
      <EntriesWaiting />
    </View>
  );
}

const styles = StyleSheet.create({
  waiting: { gap: theme.space2, paddingHorizontal: theme.space2, paddingTop: theme.space2 },
});
