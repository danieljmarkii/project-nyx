// The chart with the words above it and the thread below (CUL-3327;
// docs/nyx-record-requirements.md §2.2, §2.3).
//
// THE DAY UNDER THE MARKER LIVES HERE, not on the page: it changes many times a second while
// the list scrolls or a finger drags, and all it redraws is the caption. The chart's own props
// never change with it, so the chart does not draw again; the list never hears of it.
import { useCallback, useImperativeHandle, useMemo, useRef, useState, type Ref } from 'react';
import { Animated, StyleSheet, View } from 'react-native';
import { theme } from '../../constants/theme';
import type { RecordPageData } from '../../lib/recordPageReads';
import type { RecordChartInput } from '../../lib/recordChart';
import type { LookPetContext } from '../../lib/lookDisplay';
import type { RecordView } from '../../lib/recordViews';
import { captionOf } from '../../lib/recordWeeks';
import { ThemedText } from '../ui/ThemedText';
import { ChartThread } from './ChartThread';
import { RecordChart, type RecordChartHandle } from './RecordChart';
import { RECORD_SPINE_X } from './RecordDay';

export interface ChartBlockHandle {
  /** The list leads: the marker and the caption go to a day. */
  moveTo: (day: string) => void;
  /** The day under the marker now. */
  day: () => string;
}

interface Props {
  data: RecordPageData;
  view: RecordView;
  lookPet: LookPetContext;
  /** The page's column. */
  width: number;
  /** A drag, a tap or a swipe came to rest on a day. */
  onSettle: (day: string) => void;
  ref?: Ref<ChartBlockHandle>;
}

export function ChartBlock({ data, view, lookPet, width, onSettle, ref }: Props) {
  const { facts, weeks, chapters, views, chapterInput, weighIns, looks, medicineNames, today } = data;
  const [day, setDay] = useState(today);
  const latest = useRef(day);
  const show = useCallback((next: string) => {
    latest.current = next;
    setDay(next);
  }, []);
  const chart = useRef<RecordChartHandle>(null);
  const [markerX] = useState(() => new Animated.Value(0));
  const input = useMemo<RecordChartInput>(
    () => ({ facts, weeks, chapters, views, view, visitDays: chapterInput.examDays, weighIns, looks, lookPet, medicineNames, today }),
    [facts, weeks, chapters, views, view, chapterInput, weighIns, looks, lookPet, medicineNames, today],
  );

  // A date range holds the marker as the record does.
  const first = view.found?.range.fromDay ?? weeks[0]?.range.fromDay ?? today;
  const last = view.found?.range.toDay ?? today;
  useImperativeHandle(ref, () => ({
    moveTo: (to) => {
      // Held inside the record, as the marker is: a visit can be dated before the first entry.
      const held = to < first ? first : to > last ? last : to;
      chart.current?.moveTo(held);
      show(held);
    },
    day: () => latest.current,
  }), [first, last, show]);

  if (weeks.length === 0) return null;
  const held = day < first ? first : day > last ? last : day;
  const caption = captionOf({ facts, weeks, chapters, view, views, day: held, today });
  return (
    <View>
      <View style={styles.inset}>
        <View style={styles.caption} testID="record-caption">
          {caption !== null ? (
            <>
              <ThemedText style={styles.name}>{caption.title}</ThemedText>
              <ThemedText style={styles.line}>
                {caption.count !== null ? <ThemedText style={styles.count}>{`${caption.count}  `}</ThemedText> : null}
                {caption.dates}
              </ThemedText>
            </>
          ) : null}
        </View>
        <RecordChart ref={chart} input={input} width={width - theme.space2 * 2} onDay={show} onSettle={onSettle} markerX={markerX} />
      </View>
      <ChartThread markerX={markerX} chartX={theme.space2} spineX={RECORD_SPINE_X} />
    </View>
  );
}

const styles = StyleSheet.create({
  inset: { paddingHorizontal: theme.space2 },
  // Two lines kept whatever it says, so a longer week does not move the chart under a finger.
  caption: { minHeight: theme.lineHeightLG + theme.lineHeightSM, paddingTop: theme.space0_5 },
  name: { fontFamily: theme.fontDisplay, fontSize: theme.textLG, lineHeight: theme.lineHeightLG, color: theme.colorTextPrimary },
  line: { fontSize: theme.textSM, lineHeight: theme.lineHeightSM, color: theme.colorTextTertiary },
  count: { fontSize: theme.textSM, fontWeight: theme.weightSemibold, color: theme.colorTextPrimary },
});
