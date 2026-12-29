// The sentence under the chart (CUL-3328; docs/nyx-record-requirements.md §2.4): how many, over
// how long, and the same length of time either side of the last vet visit.
//
// IT DRAWS `recordCountLineOf` AND ADDS NOTHING. Every number and every word about one is the
// pure module's, so the line cannot disagree with the chart, the caption or the entries. What
// this file adds is not a count: the bowl that is always out, and the door to the foods outside
// a running trial's diet.
//
// QUIET ON PURPOSE. Noticed counts nothing (§2.2). Weight with no weigh-in says so once, in its
// own words further down, so the line stays away there.
import { memo, useMemo } from 'react';
import { StyleSheet, TouchableOpacity, View } from 'react-native';
import { router } from 'expo-router';
import { colorRoles, theme } from '../../constants/theme';
import { historyFactsFor } from '../../lib/historyQueries';
import { BOWL_LINE_LEAD, bowlLineText, countLineDoorHref } from '../../lib/historyScreen';
import { recordCountLineOf } from '../../lib/recordCounts';
import type { RecordPageData } from '../../lib/recordPageReads';
import type { RecordView } from '../../lib/recordViews';
import { spokenLine } from '../../lib/spokenLine';
import { latestVisitBefore } from '../../lib/visitWindow';
import { ThemedText } from '../ui/ThemedText';

export const RecordCountLine = memo(function RecordCountLine({ view, data }: { view: RecordView; data: RecordPageData }) {
  const { facts, chapterInput, arrangements, trialRunning, today } = data;
  // The same-minute sweep is the dearest step of the read, and only this line needs it.
  const whole = useMemo(() => historyFactsFor(facts, facts.range), [facts]);
  const line = useMemo(
    () => recordCountLineOf({ facts: whole, view, lastVisit: latestVisitBefore(chapterInput.examDays, today), today }),
    [whole, view, chapterInput.examDays, today],
  );
  if (line === null || (view.kind === 'weight' && !view.hasEntry)) return null;
  const food = view.kind === 'all' || view.kind === 'eating';
  return (
    <View style={styles.block} testID="record-count-line">
      <ThemedText style={styles.first} testID="record-count-first">
        <ThemedText style={styles.strong}>{line.strong}</ThemedText>
        {line.tail}
      </ThemedText>
      {line.second !== null ? <ThemedText style={styles.quiet} testID="record-count-second">{line.second}</ThemedText> : null}
      {line.note !== null ? <ThemedText style={styles.quiet} testID="record-count-note">{line.note}</ThemedText> : null}
      {food
        ? arrangements.map((bowl) => {
            const text = `${BOWL_LINE_LEAD}: ${bowlLineText(bowl, today)}`;
            return <ThemedText key={bowl.id} style={styles.bowl} accessibilityLabel={spokenLine(text)} testID={`record-bowl-${bowl.id}`}>{text}</ThemedText>;
          })
        : null}
      {trialRunning && (food || view.kind === 'symptom') ? (
        <TouchableOpacity
          onPress={() => router.push(countLineDoorHref('outside-trial-diet', { kind: 'all' }))}
          activeOpacity={0.7}
          accessibilityRole="link"
          accessibilityLabel="Outside the trial diet"
          style={styles.door}
          testID="record-door-outside-trial-diet"
        >
          <ThemedText style={styles.doorText}>Outside the trial diet ›</ThemedText>
        </TouchableOpacity>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  block: { paddingHorizontal: theme.space2, paddingTop: theme.space0_5, paddingBottom: theme.space1_5 },
  first: { fontSize: theme.textSM, lineHeight: theme.lineHeightSMLoose, color: theme.colorTextTertiary },
  strong: { fontWeight: theme.weightSemibold, color: theme.colorTextPrimary },
  quiet: { fontSize: theme.textSM, lineHeight: theme.lineHeightSMLoose, color: theme.colorTextTertiary },
  bowl: { marginTop: theme.space0_5, fontSize: theme.textSM, lineHeight: theme.lineHeightSMLoose, color: theme.colorTextSecondary },
  // Its own 44pt box, left-aligned (the + button floats at the right), never wider than the line.
  door: { alignSelf: 'flex-start', maxWidth: '100%', minHeight: theme.hitTarget, justifyContent: 'center' },
  doorText: { fontSize: theme.textSM, fontWeight: theme.weightMedium, color: colorRoles.action.onLight },
});
