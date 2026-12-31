// The chart with the words above it and the thread below (CUL-3327;
// docs/nyx-record-requirements.md §2.2, §2.3).
//
// THE DAY UNDER THE MARKER LIVES HERE, not on the page: it changes many times a second while
// the list scrolls or a finger drags, and all it redraws is the caption. The chart's own props
// never change with it, so the chart does not draw again; the list never hears of it.
import { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, type Ref, type RefObject } from 'react';
import { Animated, StyleSheet, TouchableOpacity, View } from 'react-native';
import { ChevronDown } from 'lucide-react-native';
import { colorRoles, theme } from '../../constants/theme';
import { useNamedChapters, useWrittenByAi } from '../../hooks/useRecordSummary';
import { weekStartOf } from '../../lib/historyWindows';
import { notesOn } from '../../lib/recordSummary';
import type { RecordPageData } from '../../lib/recordPageReads';
import type { RecordChartInput } from '../../lib/recordChart';
import type { LookPetContext } from '../../lib/lookDisplay';
import { noticedWithheldLine } from '../../lib/lookPatterns';
import { actsAs, type RecordView } from '../../lib/recordViews';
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

const GO_TO_A_DATE = 'Go to a date';

interface Props {
  data: RecordPageData;
  view: RecordView;
  lookPet: LookPetContext;
  petName: string;
  /** The calm looks may be drawn (`readLooksOpen`). */
  looksOpen: boolean;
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

export function ChartBlock({ data, view, lookPet, petName, looksOpen, width, onSettle, held: marker, onDates, threaded, ref }: Props) {
  const { facts, weeks, views, chapterInput, weighIns, looks, medicineNames, today } = data;
  const chapters = useNamedChapters(data.petId, data.chapters);
  const written = useWrittenByAi(data.petId);
  const notes = useMemo(() => notesOn(view, written), [view, written]);
  const [noted, setNoted] = useState<string | null>(null);
  const [initialDay] = useState(() => (marker.current ??= today));
  const [day, setDay] = useState(initialDay);
  const show = useCallback((next: string) => {
    marker.current = next;
    setDay(next);
    setNoted((week) => (week === null || weekStartOf(next) === week ? week : null));
  }, [marker]);
  const chart = useRef<RecordChartHandle>(null);
  const [markerX] = useState(() => new Animated.Value(0));
  const input = useMemo<RecordChartInput>(
    () => ({ facts, weeks, chapters, views, view, visitDays: chapterInput.examDays, weighIns, looks, looksOpen, lookPet, medicineNames, today, pins: notes.map((n) => n.week) }),
    [facts, weeks, chapters, views, view, chapterInput, weighIns, looks, looksOpen, lookPet, medicineNames, today, notes],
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

  // By the week and not by the note, which can come and go with the answer this asks for.
  useEffect(() => {
    if (noted !== null) useRecordSummaryStore.getState().look();
  }, [noted]);

  const note = notes.find((n) => n.week === noted) ?? null;
  const open = note !== null;
  // The summary steps aside for it, as it does for the entries. On a page that scrolls as one
  // nothing is pinned, so nothing has to.
  useEffect(() => {
    if (!open || !threaded) return undefined;
    const { setNoted: say } = useRecordSummaryStore.getState();
    say(true);
    return () => say(false);
  }, [open, threaded]);

  if (weeks.length === 0) return null;
  // Room for it under every chapter once any has it, so a drag never moves the chart.
  const aside = chapters.some((c) => c.aside !== undefined) && view.found === undefined;
  const held = day < first ? first : day > last ? last : day;
  const caption = captionOf({ facts, weeks, chapters, view, views, day: held, today });
  // Said whenever Noticed holds its calm words, whether or not there were any to hold.
  const heldLine = !looksOpen && actsAs(view) === 'noticed' ? noticedWithheldLine(petName, lookPet.sex ?? 'unknown') : null;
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
      {caption?.aside !== undefined ? <ThemedText style={styles.line} testID="record-caption-aside">{caption.aside}</ThemedText> : null}
    </>
  );
  return (
    <View style={note !== null ? styles.over : null}>
      <View style={styles.inset}>
        {onDates === null ? (
          <View style={[styles.caption, aside && styles.captionAside]} testID="record-caption">{words}</View>
        ) : (
          <TouchableOpacity
            onPress={onDates}
            activeOpacity={0.7}
            accessibilityRole="button"
            accessibilityLabel={[caption?.title, caption?.dates, caption?.count, caption?.aside, GO_TO_A_DATE].filter(Boolean).join(', ')}
            style={[styles.caption, aside && styles.captionAside]}
            testID="record-caption"
          >
            {words}
          </TouchableOpacity>
        )}
        <RecordChart ref={chart} initialDay={initialDay} input={input} width={width - theme.space2 * 2} onDay={show} onSettle={settle} markerX={markerX} note={heldLine} />
      </View>
      {threaded ? <ChartThread markerX={markerX} chartX={theme.space2} spineX={RECORD_SPINE_X} /> : null}
      {note !== null && written !== null ? <ChartNote petId={data.petId} note={note} asOfDay={written.asOfDay} today={today} over={threaded} onClose={() => setNoted(null)} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  // Above the entries, which come after it.
  over: { zIndex: 1 },
  inset: { paddingHorizontal: theme.space2 },
  // Two lines kept whatever it says, so a longer week does not move the chart under a finger.
  caption: { minHeight: theme.lineHeightLG + theme.lineHeightSM + theme.space0_5, paddingTop: theme.space0_5 },
  captionAside: { minHeight: theme.lineHeightLG + theme.lineHeightSM * 2 + theme.space0_5 },
  // The chevron rides the first line only: the second needs the whole width at 320.
  title: { flexDirection: 'row', alignItems: 'center', gap: theme.space1 },
  name: { flex: 1, fontFamily: theme.fontDisplay, fontSize: theme.textLG, lineHeight: theme.lineHeightLG, color: theme.colorTextPrimary },
  line: { fontSize: theme.textSM, lineHeight: theme.lineHeightSM, color: theme.colorTextTertiary },
  count: { fontSize: theme.textSM, fontWeight: theme.weightSemibold, color: theme.colorTextPrimary },
});
