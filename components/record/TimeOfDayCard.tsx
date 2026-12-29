// When in the day it happens (CUL-3330; docs/nyx-record-requirements.md §2.5): a dot per entry
// with an exact time, over its local hour, and the count of each quarter of the day under it.
// An entry found later is in no hour anybody saw, so it is counted in words and never drawn.
import { StyleSheet, View } from 'react-native';
import { router } from 'expo-router';
import Svg, { Circle, Line } from 'react-native-svg';
import { theme } from '../../constants/theme';
import { formatCount } from '../../lib/historyDays';
import type { TimeOfDayModel } from '../../lib/recordCards';
import type { RecordView } from '../../lib/recordViews';
import { ThemedText } from '../ui/ThemedText';
import { CardNote, RecordCard, useLargeText } from './RecordCard';
import { QUARTERS, TIME_OF_DAY, spoken, timeOfDayLine, untimedLine } from './cardWords';

const PLOT_H = 66;
/** The most room one dot takes; a fuller hour draws smaller ones, never fewer. */
const DOT_PITCH = 9;
const DOT_SHARE = 0.42;
const FEWEST_TALL = 5;

interface Props {
  model: TimeOfDayModel;
  view: RecordView;
  /** The record's first day. */
  start: string;
  today: string;
  /** Room for the drawing. */
  width: number;
}

export function TimeOfDayCard({ model, view, start, today, width }: Props) {
  const line = timeOfDayLine(model, view, start, today);
  const left = untimedLine(model);
  const large = useLargeText();
  const quarters = QUARTERS.map((name, i) => ({ name, count: model.quarters[i] }));
  // Two kinds share this view and no one screen, so there is nothing to open.
  const metric = view.types.length === 1 ? view.types[0] : null;
  const label = spoken([line, model.timed > 0 ? quarters.map((q) => `${q.name}, ${formatCount(q.count)}`).join('; ') : null, left]);
  return (
    <RecordCard
      title={TIME_OF_DAY}
      testID="record-card-time-of-day"
      door={metric === null ? undefined : { label, hint: 'Opens this symptom by week and month', onPress: () => router.push({ pathname: '/insights/[metric]', params: { metric } }) }}
    >
      {model.timed > 0 ? (
        <>
          <Dots hours={model.hours} width={width} />
          <View style={large ? undefined : styles.quarters}>
            {quarters.map((q) => (
              <View key={q.name} style={large ? styles.quarterLine : styles.quarter} accessible accessibilityLabel={`${q.name}, ${formatCount(q.count)}`}>
                <ThemedText style={styles.quarterCount} testID={`record-quarter-${q.name}`}>{formatCount(q.count)}</ThemedText>
                <ThemedText style={styles.quarterName}>{q.name}</ThemedText>
              </View>
            ))}
          </View>
        </>
      ) : null}
      <CardNote>{line}</CardNote>
      {left !== null ? <CardNote>{left}</CardNote> : null}
    </RecordCard>
  );
}

function Dots({ hours, width }: { hours: readonly number[]; width: number }) {
  const column = width / hours.length;
  const pitch = Math.min(DOT_PITCH, column, (PLOT_H - 2) / Math.max(FEWEST_TALL, ...hours));
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Svg width={width} height={PLOT_H}>
        {[6, 12, 18].map((h) => <Line key={h} x1={h * column} x2={h * column} y1={0} y2={PLOT_H} stroke={theme.colorBorder} strokeWidth={StyleSheet.hairlineWidth} />)}
        {hours.flatMap((n, h) =>
          Array.from({ length: n }, (_, i) => (
            <Circle key={`${h}-${i}`} cx={(h + 0.5) * column} cy={PLOT_H - 2 - (i + 0.5) * pitch} r={pitch * DOT_SHARE} fill={theme.colorEventSymptom} testID="record-time-dot" />
          )),
        )}
        <Line x1={0} x2={width} y1={PLOT_H - 1} y2={PLOT_H - 1} stroke={theme.colorBorderStrong} strokeWidth={1} />
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({
  quarters: { flexDirection: 'row' },
  quarter: { flex: 1, alignItems: 'center' },
  // At the largest text four words no longer fit across, so each quarter is a line of its own.
  quarterLine: { flexDirection: 'row-reverse', alignItems: 'center', justifyContent: 'space-between', gap: theme.space1 },
  quarterCount: { fontSize: theme.textSM, lineHeight: theme.lineHeightSM, fontWeight: theme.weightSemibold, color: theme.colorTextPrimary, fontVariant: ['tabular-nums'] },
  quarterName: { fontSize: theme.textXS, lineHeight: theme.lineHeightXS, color: theme.colorTextTertiary, textAlign: 'center' },
});
