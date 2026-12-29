// The chart with the words above it and the thread below (CUL-3327;
// docs/nyx-record-requirements.md §2.2, §2.3).
//
// THE DAY UNDER THE MARKER LIVES HERE, not on the page: it changes many times a second while
// the list scrolls or a finger drags, and all it redraws is the caption. The chart's own props
// never change with it, so the chart does not draw again; the list never hears of it.
import { useCallback, useImperativeHandle, useMemo, useRef, useState, type Ref, type RefObject } from 'react';
import { Animated, StyleSheet, TouchableOpacity, View } from 'react-native';
import { ChevronDown } from 'lucide-react-native';
import { colorRoles, theme } from '../../constants/theme';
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

const GO_TO_A_DATE = 'Go to a date';

interface Props {
  data: RecordPageData;
  view: RecordView;
  lookPet: LookPetContext;
  /** The page's column. */
  width: number;
  /** A drag, a tap or a swipe came to rest on a day. */
  onSettle: (day: string) => void;
  /** The day under the marker, kept by the page: a change of text size builds the chart again,
   *  and it starts where it was. Null before it has moved. */
  held: RefObject<string | null>;
  /** The caption is the door to *Go to a date* (§2.3). Null while a search, a filter or a date
   *  range is on: the pills hold the dates there, and a month's count would not be of what was
   *  found. */
  onDates: (() => void) | null;
  /** The entries start right under the chart, so the thread ties the two. */
  threaded: boolean;
  ref?: Ref<ChartBlockHandle>;
}

export function ChartBlock({ data, view, lookPet, width, onSettle, held: marker, onDates, threaded, ref }: Props) {
  const { facts, weeks, chapters, views, chapterInput, weighIns, looks, medicineNames, today } = data;
  const [initialDay] = useState(() => (marker.current ??= today));
  const [day, setDay] = useState(initialDay);
  const show = useCallback((next: string) => {
    marker.current = next;
    setDay(next);
  }, [marker]);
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
    day: () => marker.current ?? today,
  }), [first, last, today, show, marker]);

  if (weeks.length === 0) return null;
  const held = day < first ? first : day > last ? last : day;
  const caption = captionOf({ facts, weeks, chapters, view, views, day: held, today });
  const title = caption?.title ?? (onDates === null ? null : GO_TO_A_DATE);
  const words = (
    <>
      <View style={styles.title}>
        {title !== null ? <ThemedText style={styles.name}>{title}</ThemedText> : null}
        {onDates !== null ? <ChevronDown size={18} color={colorRoles.action.onLight} strokeWidth={1.75} /> : null}
      </View>
      {caption !== null ? (
        <ThemedText style={styles.line}>
          {caption.count !== null ? <ThemedText style={styles.count}>{`${caption.count}  `}</ThemedText> : null}
          {caption.dates}
        </ThemedText>
      ) : null}
    </>
  );
  return (
    <View>
      <View style={styles.inset}>
        {onDates === null ? (
          <View style={styles.caption} testID="record-caption">{words}</View>
        ) : (
          <TouchableOpacity
            onPress={onDates}
            activeOpacity={0.7}
            accessibilityRole="button"
            accessibilityLabel={[caption?.title, caption?.dates, caption?.count, GO_TO_A_DATE].filter(Boolean).join(', ')}
            style={styles.caption}
            testID="record-caption"
          >
            {words}
          </TouchableOpacity>
        )}
        <RecordChart ref={chart} initialDay={initialDay} input={input} width={width - theme.space2 * 2} onDay={show} onSettle={onSettle} markerX={markerX} />
      </View>
      {threaded ? <ChartThread markerX={markerX} chartX={theme.space2} spineX={RECORD_SPINE_X} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  inset: { paddingHorizontal: theme.space2 },
  // Two lines kept whatever it says, so a longer week does not move the chart under a finger.
  caption: { minHeight: theme.lineHeightLG + theme.lineHeightSM + theme.space0_5, paddingTop: theme.space0_5 },
  // The chevron rides the first line only: the second needs the whole width at 320.
  title: { flexDirection: 'row', alignItems: 'center', gap: theme.space1 },
  name: { flex: 1, fontFamily: theme.fontDisplay, fontSize: theme.textLG, lineHeight: theme.lineHeightLG, color: theme.colorTextPrimary },
  line: { fontSize: theme.textSM, lineHeight: theme.lineHeightSM, color: theme.colorTextTertiary },
  count: { fontSize: theme.textSM, fontWeight: theme.weightSemibold, color: theme.colorTextPrimary },
});
