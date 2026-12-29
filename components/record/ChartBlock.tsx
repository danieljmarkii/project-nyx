// The chart with the words above it and the thread below (CUL-3327;
// docs/nyx-record-requirements.md §2.2, §2.3).
//
// THE DAY UNDER THE MARKER LIVES HERE, not on the page: it changes many times a second while
// the list scrolls or a finger drags, and all it redraws is the caption. The chart's own props
// never change with it, so the chart does not draw again; the list never hears of it.
import { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, type Ref } from 'react';
import { Animated, StyleSheet, View } from 'react-native';
import { theme } from '../../constants/theme';
import { useNamedChapters, useWrittenByAi } from '../../hooks/useRecordSummary';
import { weekStartOf } from '../../lib/historyWindows';
import { notesOn } from '../../lib/recordSummary';
import type { RecordPageData } from '../../lib/recordPageReads';
import type { RecordChartInput } from '../../lib/recordChart';
import type { LookPetContext } from '../../lib/lookDisplay';
import type { RecordView } from '../../lib/recordViews';
import { captionOf } from '../../lib/recordWeeks';
import { useRecordSummaryStore } from '../../store/recordSummaryStore';
import { ThemedText } from '../ui/ThemedText';
import { ChartNote } from './ChartNote';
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
  const { facts, weeks, views, chapterInput, weighIns, looks, medicineNames, today } = data;
  const chapters = useNamedChapters(data.petId, data.chapters);
  const written = useWrittenByAi(data.petId);
  const notes = useMemo(() => notesOn(view, written), [view, written]);
  const [noted, setNoted] = useState<string | null>(null);
  const [day, setDay] = useState(today);
  const latest = useRef(day);
  const show = useCallback((next: string) => {
    latest.current = next;
    setDay(next);
    setNoted((week) => (week === null || weekStartOf(next) === week ? week : null));
  }, []);
  const chart = useRef<RecordChartHandle>(null);
  const [markerX] = useState(() => new Animated.Value(0));
  const input = useMemo<RecordChartInput>(
    () => ({ facts, weeks, chapters, views, view, visitDays: chapterInput.examDays, weighIns, looks, lookPet, medicineNames, today, pins: notes.map((n) => n.week) }),
    [facts, weeks, chapters, views, view, chapterInput, weighIns, looks, lookPet, medicineNames, today, notes],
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

  // Coming to rest on a noted week opens its note, however it got there: a small mark says little
  // by itself. A drag passes over the ones between.
  const settle = useCallback(
    (to: string) => {
      const week = weekStartOf(to);
      setNoted(notes.some((n) => n.week === week) ? week : null);
      onSettle(to);
    },
    [notes, onSettle],
  );

  const note = notes.find((n) => n.week === noted) ?? null;
  const open = note !== null;
  // The summary steps aside for it, as it does for the entries.
  useEffect(() => {
    if (!open) return undefined;
    const { setNoted: say } = useRecordSummaryStore.getState();
    say(true);
    return () => say(false);
  }, [open]);

  if (weeks.length === 0) return null;
  // Room for it under every chapter once any has it, so a drag never moves the chart.
  const aside = chapters.some((c) => c.aside !== undefined) && view.found === undefined;
  const held = day < first ? first : day > last ? last : day;
  const caption = captionOf({ facts, weeks, chapters, view, views, day: held, today });
  return (
    <View style={note !== null ? styles.over : null}>
      <View style={styles.inset}>
        <View style={[styles.caption, aside && styles.captionAside]} testID="record-caption">
          {caption !== null ? (
            <>
              <ThemedText style={styles.name}>{caption.title}</ThemedText>
              <ThemedText style={styles.line}>
                {caption.count !== null ? <ThemedText style={styles.count}>{`${caption.count}  `}</ThemedText> : null}
                {caption.dates}
              </ThemedText>
              {caption.aside !== undefined ? <ThemedText style={styles.line} testID="record-caption-aside">{caption.aside}</ThemedText> : null}
            </>
          ) : null}
        </View>
        <RecordChart ref={chart} input={input} width={width - theme.space2 * 2} onDay={show} onSettle={settle} markerX={markerX} />
      </View>
      <ChartThread markerX={markerX} chartX={theme.space2} spineX={RECORD_SPINE_X} />
      {note !== null && written !== null ? <ChartNote petId={data.petId} note={note} asOfDay={written.asOfDay} today={today} onClose={() => setNoted(null)} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  // Above the entries, which come after it.
  over: { zIndex: 1 },
  inset: { paddingHorizontal: theme.space2 },
  // Two lines kept whatever it says, so a longer week does not move the chart under a finger.
  caption: { minHeight: theme.lineHeightLG + theme.lineHeightSM, paddingTop: theme.space0_5 },
  captionAside: { minHeight: theme.lineHeightLG + theme.lineHeightSM * 2 },
  name: { fontFamily: theme.fontDisplay, fontSize: theme.textLG, lineHeight: theme.lineHeightLG, color: theme.colorTextPrimary },
  line: { fontSize: theme.textSM, lineHeight: theme.lineHeightSM, color: theme.colorTextTertiary },
  count: { fontSize: theme.textSM, fontWeight: theme.weightSemibold, color: theme.colorTextPrimary },
});
