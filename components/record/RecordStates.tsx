// Record with little or nothing to draw (CUL-3327, CUL-3328; docs/nyx-record-requirements.md §7):
// waiting, couldn't load, nothing logged, and a view with nothing in it.
//
// NO CONNECTION HAS NO STATE OF ITS OWN: the record is on the phone, so the page is the page.
//
// EVERY STATE CAN SCROLL (`StateScroll`, or the list it stands in). Under the icons and the chart
// a small phone has little room left, and at the largest text none.
import type { ReactNode } from 'react';
import { RefreshControl, ScrollView, StyleSheet, TouchableOpacity, View } from 'react-native';
import { colorRoles, theme } from '../../constants/theme';
import { useBehindWarnings, type BehindWarnings } from '../../hooks/useBehindWarnings';
import { useLiveRegionAnnouncement } from '../../hooks/useLiveRegionAnnouncement';
import type { PreRecordDay } from '../../lib/historyDays';
import { HISTORY_V2_SCROLL_INSET } from '../../lib/fabFootprint';
import type { Held } from '../../lib/recordBehind';
import type { RecordView } from '../../lib/recordViews';
import { usePetStore } from '../../store/petStore';
import { EmptyState } from '../ui/EmptyState';
import { Skeleton } from '../ui/Skeleton';
import { ThemedText } from '../ui/ThemedText';
import { BeforeRecord, RecordStart } from './RecordDay';

/** A state's own scroll. `refresh` lets a pull ask again: another phone may just have logged this
 *  pet's first entry (CUL-3443). */
export function StateScroll({ refresh, children }: { refresh?: { refreshing: boolean; onRefresh: () => void }; children: ReactNode }) {
  return (
    <ScrollView
      style={styles.scroll}
      contentContainerStyle={styles.scrollContent}
      alwaysBounceVertical={refresh !== undefined}
      refreshControl={refresh ? <RefreshControl {...refresh} tintColor={theme.colorTextSecondary} /> : undefined}
      testID="record-state-scroll"
    >
      {children}
    </ScrollView>
  );
}

/** The entries alone did not load: the chart over them did. */
export function EntriesFailed({ onRetry }: { onRetry: () => void }) {
  const title = "Couldn't load these entries";
  useLiveRegionAnnouncement(title);
  return (
    <View accessibilityLiveRegion="polite">
      <EmptyState title={title} action={{ label: 'Try again', onPress: onRetry }} testID="record-failed" />
    </View>
  );
}

export function RecordFailed({ petName, onRetry }: { petName: string; onRetry: () => void }) {
  return (
    <EmptyState
      title="Couldn't load the record"
      body={`Something went wrong loading ${petName}'s record.`}
      action={{ label: 'Try again', onPress: onRetry }}
      testID="record-failed"
    />
  );
}

/** A page that scrolls as one opened on a day in the past: nothing above its entries would say
 *  that newer ones exist. */
export function NewerAbove({ day, label, onPress }: { day: string; label: string; onPress: () => void }) {
  return (
    <View style={styles.failed} testID="record-newer-above">
      <ThemedText style={styles.failedText}>{`Showing ${day} and earlier.`}</ThemedText>
      <TouchableOpacity onPress={onPress} activeOpacity={0.7} accessibilityRole="button" accessibilityLabel={label} style={styles.failedDoor}>
        <ThemedText style={styles.failedDoorText}>{label}</ThemedText>
      </TouchableOpacity>
    </View>
  );
}

/** A line that something could not be read, and the way to ask again. It arrives on a page
 *  already being read, so it is spoken. */
export function FailedLine({ text, onRetry, testID }: { text: string; onRetry: () => void; testID: string }) {
  useLiveRegionAnnouncement(text);
  return (
    <View style={styles.failed} testID={testID}>
      <ThemedText style={styles.failedText} accessibilityLiveRegion="polite">{text}</ThemedText>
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

/** What a warning counts that this phone does not hold (CUL-3609). Quiet: the warning above is the
 *  loud part, and this says why the entries under it do not add up to it. */
export function BehindLines({ lines }: { lines: readonly string[] }) {
  useLiveRegionAnnouncement(lines.length === 0 ? null : lines.join(' '), null, { queue: true });
  if (lines.length === 0) return null;
  return (
    <View style={styles.failed} accessibilityLiveRegion="polite" testID="record-short">
      {lines.map((line) => <ThemedText key={line} style={styles.failedText}>{line}</ThemedText>)}
    </View>
  );
}

const NO_ENTRIES: Held = { population: [] };

/** The same for a page with no entry on it at all, which is given no record to read it from. */
function useNothingHere(): BehindWarnings {
  return useBehindWarnings(usePetStore((s) => s.activePet?.id ?? null), NO_ENTRIES);
}

export function NothingLogged({ petName }: { petName: string }) {
  const { behind, lines } = useNothingHere();
  const title = 'Nothing on this phone yet';
  useLiveRegionAnnouncement(behind && lines.length > 0 ? [title, ...lines].join('. ') : null, null, { queue: true });
  if (behind) {
    return (
      <View accessibilityLiveRegion="polite">
        <EmptyState title={title} body={lines.join(' ')} testID="record-empty" />
      </View>
    );
  }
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
  const { behind, lines } = useNothingHere();
  return (
    <View testID="record-only-before">
      <BehindLines lines={lines} />
      {behind ? null : <RecordStart text={`${petName}'s record starts with the first log`} />}
      {days.map((d) => <BeforeRecord key={d.day} day={d.day} items={d.items} today={today} />)}
    </View>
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
  scroll: { flex: 1 },
  scrollContent: { paddingBottom: HISTORY_V2_SCROLL_INSET },
  failed: { paddingHorizontal: theme.space2, paddingTop: theme.space1 },
  failedText: { fontSize: theme.textSM, lineHeight: theme.lineHeightSM, color: theme.colorTextSecondary },
  failedDoor: { minHeight: theme.hitTarget, justifyContent: 'center', alignSelf: 'flex-start' },
  failedDoorText: { fontSize: theme.textSM, fontWeight: theme.weightMedium, color: colorRoles.action.onLight },
  waiting: { gap: theme.space2, paddingHorizontal: theme.space2, paddingTop: theme.space2 },
});
