// The lines of Record's list (CUL-3327; docs/nyx-record-requirements.md §3; the drawing is
// docs/culprit-record-mockups.html round 3): a day's header and its rows, a gap, a chapter's
// break and where the record starts. One thread runs through all of them, from the newest day
// to the first, on the page's own ground.
//
// THE ROW IS THE SHARED ONE (`DayNodeRow`), set one step larger by `SpineSettingContext`. What
// is drawn here is what the shared row leaves to its page: a visit, a course, a bowl and a
// look, as History draws them, on the same thread.
//
// AT THE LARGEST TEXT (`stacked`, CUL-3328) there is no time column: the thread runs down the
// page's edge, and every line here moves over with the shared row (`stackedStyles`).
import { memo, useContext } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { router } from 'expo-router';
import { ChevronRight } from 'lucide-react-native';
import { colorRoles, theme } from '../../constants/theme';
import { describeDayEvent } from '../../lib/dayEvents';
import type { DayNode } from '../../lib/dayNodes';
import type { DateOnlyItem, DayFacts, DayHeaderPart } from '../../lib/historyDays';
import type { HistoryRow } from '../../lib/historyQueries';
import { dateOnlyItemText, dayHeaderSpoken, visibleNodesOf } from '../../lib/historyScreen';
import type { RecordChapter } from '../../lib/recordChapters';
import { spanDatesText } from '../../lib/recordCounts';
import { recordDay, recordWeekday } from '../../lib/recordDates';
import { headerPartsOf, shownRowsOf } from '../../lib/recordList';
import { actsAs, hereWords, type RecordView } from '../../lib/recordViews';
import { recordNoun } from '../../lib/vetContacts';
import { DayNodeRow } from '../dayRow/DayNodeRow';
import { OPEN_THREAD, OPEN_TIME_W, RAIL_W, SPINE_THREAD, SpineSettingContext, timeColumnText } from '../recap/DaySpine';
import { NODE_DOT_RING, NODE_DOT_SIZE, NODE_TINT_DAY, nodeDotColors } from '../recap/nodeTints';
import { ThemedText } from '../ui/ThemedText';

/** The rows' inset from the page's left edge: the time column carries the rest. */
const ROW_INSET = theme.space1;
/** Where the thread runs, from the page's left edge. The chart's own thread lands on it. */
export const RECORD_SPINE_X = ROW_INSET + OPEN_THREAD.x;
/** Where the words start, from the page's left edge. */
const TEXT_X = ROW_INSET + OPEN_TIME_W + theme.space1 + RAIL_W + theme.space1;

/** What moves over when the rows stack; null when they do not. */
function useStacked(): typeof stackedStyles | null {
  return useContext(SpineSettingContext) === 'stacked' ? stackedStyles : null;
}

function Thread({ half = false }: { half?: boolean }) {
  const stacked = useStacked();
  return <View style={[styles.thread, stacked?.thread, half && styles.threadHalf]} />;
}

// ── A day ────────────────────────────────────────────────────────────────────────

const inkOf = (part: DayHeaderPart): object | null =>
  part.tone === 'symptom' ? styles.countSymptom : part.tone === 'unfinished' ? styles.countUnfinished : null;

export const DayHeader = memo(function DayHeader({ day, today, facts, view, hasItems }: { day: string; today: string; facts: DayFacts; view: RecordView; hasItems: boolean }) {
  const stacked = useStacked();
  const isToday = day === today;
  // Today with nothing in it says so in its own line, below.
  const parts = isToday && facts.total === 0 ? [] : headerPartsOf(facts, view, { isToday, hasItems });
  const date = isToday ? recordDay(day, today) : recordWeekday(day, today);
  return (
    <View style={styles.header}>
      <Thread />
      <View
        style={[styles.headerRow, stacked?.words]}
        accessible
        accessibilityRole="header"
        accessibilityLabel={dayHeaderSpoken(date ?? day, isToday, parts.map((p) => p.text))}
        testID={`record-day-${day}`}
      >
        <ThemedText style={styles.date}>
          {isToday ? 'Today' : date}
          {isToday ? <ThemedText style={styles.dateQuiet}>{` ${date}`}</ThemedText> : null}
        </ThemedText>
        <ThemedText style={styles.counts} testID={`record-day-counts-${day}`}>
          {parts.map((part, i) => (
            <ThemedText key={i} style={[styles.count, inkOf(part)]}>
              {i > 0 ? ` · ${part.text}` : part.text}
            </ThemedText>
          ))}
        </ThemedText>
      </View>
    </View>
  );
});

type Entry = { kind: 'node'; node: DayNode } | { kind: 'look'; row: HistoryRow };

/** The rows and the looks as one thread, morning to night. A node keeps its own order; a look
 *  goes before the first node later than it. */
function entriesOf(nodes: readonly DayNode[], looks: readonly HistoryRow[]): Entry[] {
  const at = (row: HistoryRow): number => Date.parse(row.occurred_at) || 0;
  const waiting = [...looks].sort((a, b) => at(a) - at(b));
  const out: Entry[] = [];
  for (const node of nodes) {
    while (waiting.length > 0 && at(waiting[0]) < node.timeMs) out.push({ kind: 'look', row: waiting.shift()! });
    out.push({ kind: 'node', node });
  }
  return [...out, ...waiting.map((row): Entry => ({ kind: 'look', row }))];
}

export interface DayBodyProps {
  view: RecordView;
  items: readonly DateOnlyItem[];
  /** The whole day's nodes: a view only hides. */
  nodes: readonly DayNode[];
  rows: readonly HistoryRow[];
  looks: readonly HistoryRow[];
  /** Today, with nothing logged in it yet. */
  open: boolean;
  openRuns: ReadonlySet<string>;
  onToggleRun: (id: string) => void;
  onOpenEntry: (id: string) => void;
}

export const DayBody = memo(function DayBody({ view, items, nodes, rows, looks, open, openRuns, onToggleRun, onOpenEntry }: DayBodyProps) {
  const stacked = useStacked();
  const kind = actsAs(view);
  const visible = kind === 'noticed' ? [] : visibleNodesOf(nodes, new Set(shownRowsOf(rows, view).map((r) => r.id)));
  const entries = entriesOf(visible, kind === 'all' ? looks : kind !== 'noticed' ? [] : view.found ? shownRowsOf(looks, view) : looks);
  return (
    <View style={styles.body}>
      <Thread />
      {items.map((item) => <ItemLine key={`${item.kind}:${item.kind === 'course-start' ? item.courseKey : item.id}`} item={item} />)}
      {entries.map((entry) =>
        entry.kind === 'node' ? (
          <DayNodeRow
            key={entry.node.id}
            node={entry.node}
            isFirst={false}
            isLast={false}
            expanded={openRuns.has(entry.node.id)}
            onToggle={onToggleRun}
            onOpen={onOpenEntry}
            openInPlace
          />
        ) : (
          <LookLine key={entry.row.id} row={entry.row} onOpen={onOpenEntry} />
        ),
      )}
      {open ? <ThemedText style={[styles.openLine, stacked?.inset]}>{hereWords(view, 'Nothing logged yet today.')}</ThemedText> : null}
    </View>
  );
});

/** The mark a row that opens carries, the shared row's own. */
function Opens() {
  return <ChevronRight size={15} color={theme.colorTextDisabled} strokeWidth={2} />;
}

/** A look: the hollow bead it wears on every spine, and its own words. */
function LookLine({ row, onOpen }: { row: HistoryRow; onOpen: (id: string) => void }) {
  const stacked = useStacked();
  const d = describeDayEvent(row);
  return (
    <Pressable
      onPress={() => onOpen(row.id)}
      accessibilityRole="button"
      accessibilityLabel={`${d.title}${d.detail ? `, ${d.detail}` : ''}, ${d.time}. Opens details`}
      style={({ pressed }) => [styles.line, pressed && styles.pressed]}
      testID={`record-look-${row.id}`}
    >
      {stacked ? null : <ThemedText style={styles.time}>{timeColumnText(d.time)}</ThemedText>}
      <View style={styles.rail}>
        <View style={styles.bead} />
      </View>
      <ThemedText style={styles.title}>
        {stacked ? <ThemedText style={styles.timeOver}>{`${d.time}\n`}</ThemedText> : null}
        {d.title}
        {d.detail ? <ThemedText style={styles.detail}>{` · ${d.detail}`}</ThemedText> : null}
      </ThemedText>
      <Opens />
    </Pressable>
  );
}

/** A visit, a call, a course's start or a bowl's change: on its day, never counted. */
function ItemLine({ item }: { item: DateOnlyItem }) {
  const stacked = useStacked();
  const { title, detail } = dateOnlyItemText(item);
  const label = detail ? `${title}, ${detail}` : title;
  const door =
    item.kind === 'visit'
      ? { to: () => router.push({ pathname: '/vet-visits/[id]', params: { id: item.id } }), noun: recordNoun(item.channel) }
      : item.kind === 'call'
        ? { to: () => router.push({ pathname: '/vet-call/[id]', params: { id: item.id } }), noun: 'call' }
        : null;
  const body = (
    <>
      {stacked ? null : <View style={styles.timeSpace} />}
      <View style={styles.rail}>
        <View style={[styles.mark, door ? styles.markSquare : item.kind === 'bowl' ? styles.markBowl : styles.markCourse]} />
      </View>
      <ThemedText style={styles.title}>
        {title}
        {detail ? <ThemedText style={styles.detail}>{` · ${detail}`}</ThemedText> : null}
      </ThemedText>
      {door ? <Opens /> : null}
    </>
  );
  const testID = `record-item-${item.kind}-${item.kind === 'course-start' ? item.courseKey : item.id}`;
  return door ? (
    <Pressable
      onPress={door.to}
      accessibilityRole="button"
      accessibilityLabel={`${label}. Opens the ${door.noun}`}
      style={({ pressed }) => [styles.line, pressed && styles.pressed]}
      testID={testID}
    >
      {body}
    </Pressable>
  ) : (
    <View style={styles.line} accessible accessibilityLabel={label} testID={testID}>
      {body}
    </View>
  );
}

// ── Between days ─────────────────────────────────────────────────────────────────

/** Days with nothing of this view. The thread goes to dots across them. */
export function GapRow({ text, testID }: { text: string; testID: string }) {
  const stacked = useStacked();
  return (
    <View style={[styles.gapRow, stacked?.words]} testID={testID}>
      <View style={[styles.gapThread, stacked?.thread]} />
      <ThemedText style={styles.gapText}>{text}</ThemedText>
    </View>
  );
}

/** Where an older chapter starts, reading down. */
export function ChapterRow({ chapter, counts, today }: { chapter: RecordChapter; counts: string | null; today: string }) {
  const stacked = useStacked();
  const dates = spanDatesText(chapter.range, today);
  return (
    <View style={[styles.chapter, stacked?.words]}>
      <Thread />
      <View
        accessible
        accessibilityRole="header"
        accessibilityLabel={[chapter.name, dates, counts, chapter.aside].filter(Boolean).join(', ')}
        testID={`record-chapter-${chapter.range.toDay}`}
      >
        <ThemedText style={styles.small}>{dates}</ThemedText>
        <View>
          <View style={styles.chapterRing} />
          <ThemedText style={styles.chapterName}>{chapter.name}</ThemedText>
        </View>
        {counts !== null ? <ThemedText style={styles.chapterCounts}>{counts}</ThemedText> : null}
        {chapter.aside !== undefined ? <ThemedText style={[styles.small, styles.chapterAside]}>{chapter.aside}</ThemedText> : null}
      </View>
    </View>
  );
}

/** The end of the thread. `text` is null for a view whose first entry is not the record's. */
export function RecordStart({ text }: { text: string }) {
  const stacked = useStacked();
  return (
    <View style={[styles.gapRow, stacked?.words]} testID="record-start">
      <Thread half />
      <ThemedText style={styles.gapText}>{text}</ThemedText>
    </View>
  );
}

/** A visit, a course or a bowl dated before the first entry: under the record's start, and
 *  counted nowhere (CUL-1242). */
export function BeforeRecord({ day, items, today }: { day: string; items: readonly DateOnlyItem[]; today: string }) {
  const stacked = useStacked();
  return (
    <View style={styles.before}>
      <ThemedText style={[styles.small, styles.beforeDate, stacked?.inset]}>{recordDay(day, today) ?? day}</ThemedText>
      {items.map((item) => <ItemLine key={`${item.kind}:${item.kind === 'course-start' ? item.courseKey : item.id}`} item={item} />)}
    </View>
  );
}

const BEAD = nodeDotColors('look', NODE_TINT_DAY, theme.colorNeutralLight);
/** Where a row's bead is centred from its top: the shared frame's own height. */
const MARK_Y = SPINE_THREAD.dotCenterY;
const MARK = 10;
const BAR_H = 4;
const RING = 13;
const LINE_W = OPEN_THREAD.lineW;
const BEAD_TOP = MARK_Y - NODE_DOT_SIZE / 2;
const MARK_TOP = MARK_Y - MARK / 2;
const BAR_TOP = MARK_Y - BAR_H / 2;

const styles = StyleSheet.create({
  thread: { position: 'absolute', left: RECORD_SPINE_X - LINE_W / 2, top: 0, bottom: 0, width: LINE_W, backgroundColor: OPEN_THREAD.dayColor },
  threadHalf: { bottom: '50%' },

  // Opaque: a stuck header covers the rows going under it.
  header: { backgroundColor: theme.colorNeutralLight },
  headerRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    columnGap: theme.space1,
    paddingLeft: TEXT_X,
    paddingRight: theme.space2,
    paddingTop: theme.space1_5,
    paddingBottom: theme.space1,
  },
  date: { fontSize: theme.textLG, lineHeight: theme.lineHeightLG, fontWeight: theme.weightSemibold, color: theme.colorTextPrimary },
  dateQuiet: { fontSize: theme.textMD, fontWeight: theme.weightRegular, color: theme.colorTextTertiary },
  counts: { flexShrink: 1, fontSize: theme.textSM, lineHeight: theme.lineHeightSM, color: theme.colorTextTertiary },
  count: { fontSize: theme.textSM, fontWeight: theme.weightRegular, color: theme.colorTextTertiary },
  countSymptom: { fontWeight: theme.weightSemibold, color: theme.colorEventSymptomInk },
  countUnfinished: { color: theme.colorTextSecondary },

  body: { paddingLeft: ROW_INSET, paddingRight: theme.space2, paddingBottom: theme.space1 },
  line: { flexDirection: 'row', alignItems: 'flex-start', gap: theme.space1, minHeight: theme.hitTarget },
  pressed: { backgroundColor: theme.colorSurfaceSubtle, borderRadius: theme.radiusSmall },
  timeSpace: { width: OPEN_TIME_W },
  time: {
    width: OPEN_TIME_W,
    paddingTop: theme.spaceMicro,
    textAlign: 'right',
    fontSize: theme.textSM,
    fontVariant: ['tabular-nums'],
    color: theme.colorTextTertiary,
  },
  timeOver: { fontSize: theme.textSM, fontWeight: theme.weightRegular, color: theme.colorTextTertiary },
  rail: { width: RAIL_W, alignItems: 'center' },
  bead: {
    marginTop: BEAD_TOP,
    width: NODE_DOT_SIZE,
    height: NODE_DOT_SIZE,
    borderRadius: theme.radiusFull,
    borderWidth: NODE_DOT_RING,
    backgroundColor: BEAD.fill,
    borderColor: BEAD.ring,
  },
  mark: { width: MARK },
  markSquare: { marginTop: MARK_TOP, height: MARK, borderRadius: theme.radiusXS, backgroundColor: theme.colorTextPrimary },
  markCourse: { marginTop: BAR_TOP, height: BAR_H, borderRadius: theme.radiusFull, backgroundColor: theme.colorEventMedication },
  markBowl: { marginTop: BAR_TOP, height: BAR_H, borderRadius: theme.radiusFull, backgroundColor: colorRoles.positive.fillOnLight },
  title: { flex: 1, fontSize: theme.textMD, fontWeight: theme.weightMedium, color: theme.colorTextPrimary },
  detail: { fontWeight: theme.weightRegular, color: theme.colorTextSecondary },
  openLine: { paddingLeft: TEXT_X - ROW_INSET, fontSize: theme.textMD, lineHeight: theme.lineHeightBody, color: theme.colorTextSecondary },

  gapRow: { paddingLeft: TEXT_X, paddingRight: theme.space2, paddingVertical: theme.space1_5 },
  gapThread: {
    position: 'absolute',
    left: RECORD_SPINE_X - LINE_W / 2,
    top: 0,
    bottom: 0,
    borderLeftWidth: LINE_W,
    borderStyle: 'dotted',
    borderColor: theme.colorTickIdle,
  },
  gapText: { fontSize: theme.textSM, lineHeight: theme.lineHeightSM, color: theme.colorTextTertiary },

  chapter: { paddingLeft: TEXT_X, paddingRight: theme.space2, paddingVertical: theme.space3 },
  small: { fontSize: theme.textSM, lineHeight: theme.lineHeightSM, color: theme.colorTextTertiary },
  chapterRing: {
    position: 'absolute',
    left: RECORD_SPINE_X - TEXT_X - RING / 2,
    top: (theme.lineHeightXL - RING) / 2,
    width: RING,
    height: RING,
    borderRadius: theme.radiusFull,
    borderWidth: LINE_W,
    borderColor: theme.colorTextPrimary,
    backgroundColor: theme.colorNeutralLight,
  },
  chapterName: { fontFamily: theme.fontDisplay, fontSize: theme.textXL, lineHeight: theme.lineHeightXL, color: theme.colorTextPrimary },
  chapterCounts: { marginTop: theme.space0_5, fontSize: theme.textMD, lineHeight: theme.lineHeightBody, color: theme.colorTextSecondary },

  chapterAside: { marginTop: theme.space0_5 },

  before: { paddingLeft: ROW_INSET, paddingRight: theme.space2, paddingTop: theme.space1 },
  beforeDate: { paddingLeft: TEXT_X - ROW_INSET, paddingBottom: theme.space0_5 },
});

// The chapter's ring hangs off its words by the same distance either way, so it needs nothing.
const stackedStyles = StyleSheet.create({
  thread: { left: ROW_INSET + OPEN_THREAD.stackedX - LINE_W / 2 },
  words: { paddingLeft: ROW_INSET + RAIL_W + theme.space1 },
  inset: { paddingLeft: RAIL_W + theme.space1 },
});
