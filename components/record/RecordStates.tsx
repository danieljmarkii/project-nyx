// Record with nothing to draw yet (CUL-3327; docs/nyx-record-requirements.md §7): waiting,
// couldn't load, nothing logged, and a view with nothing in it. CUL-3328 fills in the rest of
// §7's states here.
import { ScrollView, StyleSheet, TouchableOpacity, View } from 'react-native';
import { colorRoles, theme } from '../../constants/theme';
import type { PreRecordDay } from '../../lib/historyDays';
import type { RecordView } from '../../lib/recordViews';
import { EmptyState } from '../ui/EmptyState';
import { Skeleton } from '../ui/Skeleton';
import { ThemedText } from '../ui/ThemedText';
import { BeforeRecord, RecordStart } from './RecordDay';

export function RecordFailed({ onRetry }: { onRetry: () => void }) {
  return <EmptyState title="Couldn't load the record" action={{ label: 'Try again', onPress: onRetry }} testID="record-failed" />;
}

/** A line that something could not be read, and the way to ask again. */
export function FailedLine({ text, onRetry, testID }: { text: string; onRetry: () => void; testID: string }) {
  return (
    <View style={styles.failed} testID={testID}>
      <ThemedText style={styles.failedText}>{text}</ThemedText>
      <TouchableOpacity onPress={onRetry} activeOpacity={0.7} accessibilityRole="button" accessibilityLabel="Try again" style={styles.failedDoor}>
        <ThemedText style={styles.failedDoorText}>Try again</ThemedText>
      </TouchableOpacity>
    </View>
  );
}

/** The record is on screen and a later read of it failed: what was just logged may not be here. */
export function RecordBehind({ onRetry }: { onRetry: () => void }) {
  return <FailedLine text="Couldn't refresh the record. The newest entries may be missing." onRetry={onRetry} testID="record-behind" />;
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

/** Nothing logged, and the owner has entered a visit, a course or a bowl: those, never
 *  "Nothing logged yet" over them (CUL-1242). */
export function OnlyBefore({ petName, days, today }: { petName: string; days: readonly PreRecordDay[]; today: string }) {
  return (
    <ScrollView testID="record-only-before">
      <RecordStart text={`${petName}'s record starts with the first log`} />
      {days.map((d) => <BeforeRecord key={d.day} day={d.day} items={d.items} today={today} />)}
    </ScrollView>
  );
}

/** Weight is there before it holds anything (R-8). All can be empty beside a look, which is not
 *  an entry. */
export function NothingInView({ view, petName }: { view: RecordView; petName: string }) {
  if (view.kind !== 'weight') return <NothingLogged petName={petName} />;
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
  failed: { paddingHorizontal: theme.space2, paddingTop: theme.space1 },
  failedText: { fontSize: theme.textSM, lineHeight: theme.lineHeightSM, color: theme.colorTextSecondary },
  failedDoor: { minHeight: theme.hitTarget, justifyContent: 'center', alignSelf: 'flex-start' },
  failedDoorText: { fontSize: theme.textSM, fontWeight: theme.weightMedium, color: colorRoles.action.onLight },
  waiting: { gap: theme.space2, paddingHorizontal: theme.space2, paddingTop: theme.space2 },
});
