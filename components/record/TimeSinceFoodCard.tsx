// How long after eating (CUL-3330; docs/nyx-record-requirements.md §2.5): the shipped timing
// lane, its three counts and its own words, handed the model its screen reads. Nothing here
// works out a time (Signals v2 G9).
//
// A LONG GAP AFTER A REFUSED BOWL SAYS SO, in the trial card's own sentence (CUL-1195). The gap is
// timed from the last meal eaten, so without it a cat who turns dinner down and vomits minutes
// later reads as one with an empty stomach.
import { StyleSheet, View } from 'react-native';
import { router } from 'expo-router';
import { theme } from '../../constants/theme';
import { formatCount } from '../../lib/historyDays';
import { timingBandLabel, timingNoneTimeableLine, timingSampleLine, timingUntimedLine, type TimingPanelModel } from '../../lib/patternsTiming';
import { hereWords, type RecordView } from '../../lib/recordViews';
import { trialPhenotypeRefusalLine } from '../../lib/patternsTrial';
import { TimingDistribution } from '../dashboard/TimingDistribution';
import { ThemedText } from '../ui/ThemedText';
import { CardNote, RecordCard } from './RecordCard';
import { EPISODES_NOTE, TIME_SINCE_FOOD, spoken } from './cardWords';

/** `entries` is how many vomits the view counts: the lane counts episodes, and says so. */
export function TimeSinceFoodCard({ model, view, petName, entries }: { model: TimingPanelModel; view: RecordView; petName: string; entries: number }) {
  const some = model.eligibleCount > 0;
  const bands = some ? model.bandRows.map((b) => ({ band: b.band, name: timingBandLabel(b.band, model.config), count: b.count })) : [];
  const notes = [
    some ? timingSampleLine(model) : timingNoneTimeableLine(petName, model.totalCount),
    trialPhenotypeRefusalLine(model, model.config),
    some ? timingUntimedLine(model) : null,
    entries > model.totalCount ? EPISODES_NOTE : null,
  ].filter((n) => n !== null).map((n) => hereWords(view, n));
  return (
    <RecordCard
      title={TIME_SINCE_FOOD}
      testID="record-card-time-since-food"
      door={{ label: spoken([...bands.map((b) => `${b.name}, ${formatCount(b.count)}`), ...notes]), hint: 'Opens the full timing distribution', onPress: () => router.push('/insights/timing') }}
    >
      {some ? <TimingDistribution model={model} /> : null}
      {bands.map((b) => (
        <View key={b.band} style={styles.band}>
          <ThemedText style={styles.name}>{b.name}</ThemedText>
          <ThemedText style={styles.count} testID={`record-band-${b.band}`}>{formatCount(b.count)}</ThemedText>
        </View>
      ))}
      {notes.map((n) => <CardNote key={n}>{n}</CardNote>)}
    </RecordCard>
  );
}

const styles = StyleSheet.create({
  band: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: theme.space1 },
  name: { flexShrink: 1, fontSize: theme.textSM, lineHeight: theme.lineHeightSM, color: theme.colorTextSecondary },
  count: { fontSize: theme.textSM, lineHeight: theme.lineHeightSM, fontWeight: theme.weightSemibold, color: theme.colorTextPrimary, fontVariant: ['tabular-nums'] },
});
