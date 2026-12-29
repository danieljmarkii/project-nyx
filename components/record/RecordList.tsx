// Record's entries (CUL-3327; docs/nyx-record-requirements.md §2.3, §3): the stretch of days
// `useRecordPage` holds, under sticky day headers, on one thread.
//
// ── WHO LEADS ────────────────────────────────────────────────────────────────────
// The day at the top of the list moves the chart's marker, unless the app put it there. A jump
// (a drag that settled, a link, the tab) goes quiet until the day it aimed at is at the top,
// or the owner's finger takes the list back. It ends on the arrival, not on a drag alone,
// because a VoiceOver scroll never sends one.
//
// ── A JUMP ───────────────────────────────────────────────────────────────────────
// Inside what the list has measured it scrolls there, in one step. Anywhere else the list
// opens at that day (`open`), so no drag ever waits on the weeks it crossed.
//
// ── GROWING UPWARD ───────────────────────────────────────────────────────────────
// A list opened in the past gains newer days as the owner scrolls up to them. The platform
// holds what is on screen in place while they go in above (`maintainVisibleContentPosition`),
// for as long as that list lives: dropping the prop in the commit that adds the last of them
// would let that one jump. Asked for on a drag, never on mount, so a landing holds still.
//
// ── A RUN THAT OPENS OUT OF SIGHT moves the list just far enough to show its first meal, by
// the host History uses (`useRunRevealHost`).
import { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, type Ref } from 'react';
import {
  Dimensions,
  RefreshControl,
  SectionList,
  StyleSheet,
  View,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type SectionListProps,
} from 'react-native';
import { router } from 'expo-router';
import { theme } from '../../constants/theme';
import type { RecordPage } from '../../hooks/useRecordPage';
import { usePhotoReadingOff } from '../../hooks/usePhotoReadingOff';
import { useNamedChapters } from '../../hooks/useRecordSummary';
import { HISTORY_V2_SCROLL_INSET } from '../../lib/fabFootprint';
import type { DayNode } from '../../lib/dayNodes';
import { dayFactsOn, type DateOnlyItem } from '../../lib/historyDays';
import { LANDING_ITEM_INDEX, historyNodesByDay, scrollAnimates } from '../../lib/historyScreen';
import type { HistoryRow } from '../../lib/historyQueries';
import { carryOpenRuns } from '../../lib/openRunCarry';
import { chapterCountsText } from '../../lib/recordChapters';
import { recordDay } from '../../lib/recordDates';
import { gapTextOf, sectionIndexOn, sectionKeyOf, sectionRangeOf, type RecordSection } from '../../lib/recordList';
import type { RecordPageData } from '../../lib/recordPageReads';
import { actsAs, type RecordView } from '../../lib/recordViews';
import { withWeighInWords } from '../../lib/recordWeight';
import { useRecordSummaryStore } from '../../store/recordSummaryStore';
import { reducedMotionNow } from '../../store/reducedMotionStore';
import { SpineSettingContext } from '../recap/DaySpine';
import { RunRevealContext, useRunRevealHost } from '../motion/runRevealMotion';
import { Skeleton } from '../ui/Skeleton';
import { RecordCountLine } from './RecordCountLine';
import { BeforeRecord, ChapterRow, DayBody, DayHeader, GapRow, RecordStart } from './RecordDay';
import { EntriesWaiting, FailedLine, NothingInView, RecordFailed } from './RecordStates';
import { FoundHead, FoundNothing } from './RecordFound';
import { ViewCards } from './ViewCards';
import { WeightView } from './WeightView';
import { SummaryBelow } from './WrittenSummary';

export interface RecordListHandle {
  /** Put a day at the top of the entries; null is today, from the very top. */
  goTo: (day: string | null) => void;
}

interface Props {
  page: RecordPage;
  data: RecordPageData;
  view: RecordView;
  petName: string;
  /** The profile's weight: what the Weight view shows before the first weigh-in. */
  setupKg: number | null;
  /** The day at the top, as the owner scrolls. */
  onLead: (day: string) => void;
  ref?: Ref<RecordListHandle>;
}

interface ListSection {
  key: string;
  model: RecordSection;
  data: readonly RecordSection[];
}

type OnViewable = NonNullable<SectionListProps<RecordSection, ListSection>['onViewableItemsChanged']>;

const NO_NODES: readonly DayNode[] = [];
const NO_ROWS: readonly HistoryRow[] = [];
const NO_ITEMS: readonly DateOnlyItem[] = [];
const NO_RUNS: ReadonlySet<string> = new Set();
/** Any part of a day on screen counts: the top one is the day the thread is tied to. */
const VIEWABLE = { itemVisiblePercentThreshold: 0, minimumViewTime: 0 };
/** How near the top, in points, newer days are read. */
const NEAR_TOP = 600;
const HOLD_PLACE = { minIndexForVisible: 0 };
/** A phone's worth of days on the first paint (a day is three cells). */
const INITIAL_CELLS = 5 * 3;
/** How long a jump inside the list may take to show its day at the top. */
const LANDED_MS = theme.durationSlow;
const MORE_ROW = theme.hitTarget;
/** Scrolled this far, the written summary is out of the way. It comes back at the very top. */
const TUCK_AT = 30;

export function RecordList({ page, data, view, petName, setupKg, onLead, ref }: Props) {
  const { list, open, older, newer, retry, refresh, refreshing, working, listFailed, growFailed } = page;
  const { today, facts, items, weighIns, weighInsUnread } = data;
  // A date range on its own shows everything logged in it, as All does.
  const kind = actsAs(view);
  const listRef = useRef<SectionList<RecordSection, ListSection>>(null);
  const scrollY = useRef(0);
  const chapters = useNamedChapters(data.petId, data.chapters);
  // Anywhere but the top of today's list, the summary has moved aside (§1).
  const setTucked = useRecordSummaryStore((s) => s.setTucked);
  const atNewest = list?.atNewest ?? true;
  // What the summary has to fit beside.
  const onRoom = useCallback((height: number) => useRecordSummaryStore.getState().roomFor(height), []);
  useEffect(() => setTucked(!atNewest || scrollY.current > TUCK_AT), [atNewest, list?.gen, setTucked]);

  const sections = useMemo<ListSection[]>(
    () => (list?.sections ?? []).map((model) => ({ key: sectionKeyOf(model), model, data: [model] })),
    [list?.sections],
  );

  // ── The rows ──
  const readingOff = usePhotoReadingOff();
  const rows = list?.rows ?? null;
  const nodesByDay = useMemo(() => {
    if (!rows || kind === 'noticed') return new Map<string, DayNode[]>();
    // This stretch's days only: a jump leaves days read earlier in hand, far from these.
    const days = new Map<string, readonly HistoryRow[]>();
    for (const s of sections) if (s.model.kind === 'day') days.set(s.model.day, rows.days.get(s.model.day) ?? NO_ROWS);
    const nodes = historyNodesByDay({
      days,
      reads: { analysis: rows.analysis, answered: rows.answered, working, readingOff },
      timing: rows.timing,
      looks: kind === 'all' ? rows.looks : undefined,
    });
    return withWeighInWords({ nodes, rows: days, weighIns, unread: weighInsUnread, differences: kind === 'weight', today });
  }, [rows, sections, kind, working, readingOff, weighIns, weighInsUnread, today]);

  const [openRuns, setOpenRuns] = useState<ReadonlySet<string>>(NO_RUNS);
  const toggleRun = useCallback((id: string) => {
    setOpenRuns((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }, []);
  // A run re-keyed by an earlier meal stays open, in the render that brings it (CUL-1757).
  const [carriedFrom, setCarriedFrom] = useState(nodesByDay);
  if (carriedFrom !== nodesByDay) {
    setCarriedFrom(nodesByDay);
    const carried = carryOpenRuns(openRuns, [...carriedFrom.values()].flat(), [...nodesByDay.values()].flat());
    if (carried !== openRuns) setOpenRuns(carried);
  }

  // The view rides on the route: Earlier and Later walk the view the entry was opened from.
  // What a search or a filter found is not a view: an entry opened from it walks its own type.
  const walk = view.found === undefined ? view.key : null;
  const openEntry = useCallback(
    (id: string) => router.push({ pathname: '/event/[id]', params: walk === null ? { id } : { id, view: walk } }),
    [walk],
  );

  // ── Who leads ──
  /** The section a jump aimed at, while the app is still putting it at the top. */
  const quiet = useRef<string | null>(null);
  const atTop = useRef<string | null>(null);
  const lead = useRef(onLead);
  lead.current = onLead;
  const [onViewable] = useState((): OnViewable => ({ viewableItems }) => {
    const top = viewableItems.find((t) => t.isViewable && t.section)?.section as ListSection | undefined;
    if (!top || top.key === atTop.current) return;
    atTop.current = top.key;
    if (quiet.current !== null) {
      if (quiet.current === top.key) quiet.current = null;
      return;
    }
    lead.current(sectionRangeOf(top.model).toDay);
  });

  // ── A jump ──
  const viewport = useRef(0);
  const missed = useRef(false);
  const landed = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toTop = useCallback(() => {
    listRef.current?.getScrollResponder()?.scrollTo({
      y: 0,
      animated: scrollAnimates({ reducedMotion: reducedMotionNow(), distance: scrollY.current, viewport: viewport.current }),
    });
  }, []);
  const endLanding = useCallback(() => {
    if (landed.current !== null) clearTimeout(landed.current);
    landed.current = null;
  }, []);
  const goTo = useCallback(
    (day: string | null) => {
      endLanding();
      const shown = list?.sections ?? [];
      const target = day === null || day >= today ? null : day;
      if (list === null || shown.length === 0) {
        open(target);
        return;
      }
      const oldest = sectionRangeOf(shown[shown.length - 1]).fromDay;
      const newest = sectionRangeOf(shown[0]).toDay;
      const within = target === null ? list.atNewest : target <= newest && (target >= oldest || list.atOldest);
      if (!within) {
        quiet.current = null;
        open(target);
        return;
      }
      const at = target === null ? 0 : sectionIndexOn(shown, target);
      const key = sectionKeyOf(shown[at]);
      quiet.current = key === atTop.current ? null : key;
      if (at === 0) {
        toTop();
        return;
      }
      // Near the end of the list the day cannot reach the top, and a VoiceOver scroll sends no
      // drag to end this: it ends on its own once the scroll has had time to land.
      landed.current = setTimeout(() => {
        quiet.current = null;
      }, LANDED_MS);
      missed.current = false;
      listRef.current?.scrollToLocation({ sectionIndex: at, itemIndex: LANDING_ITEM_INDEX, viewOffset: 0, animated: false });
      // Not drawn yet, so its place is not known: open the list there instead.
      if (missed.current) open(target);
    },
    [list, today, open, toTop, endLanding],
  );
  useEffect(() => endLanding, [endLanding]);
  useImperativeHandle(ref, () => ({ goTo }), [goTo]);

  // A list that opens somewhere else starts at its own top: quiet until that day is seen.
  const openedGen = useRef<number | null>(null);
  if (list !== null && openedGen.current !== list.gen) {
    openedGen.current = list.gen;
    endLanding();
    atTop.current = null;
    quiet.current = sections.length > 0 ? sections[0].key : null;
    scrollY.current = 0;
  }

  // ── Scrolling ──
  const mayGrowUp = list !== null && list.anchored && !list.atNewest;
  const nearTop = useCallback(() => {
    if (mayGrowUp && scrollY.current < NEAR_TOP) newer();
  }, [mayGrowUp, newer]);
  const stickyH = useRef(0);
  const reveal = useRunRevealHost({
    topInset: () => stickyH.current,
    measureViewport: (done) => listRef.current?.getScrollResponder()?.getNativeScrollRef()?.measureInWindow((_x, y, _w, h) => done(y, y + h)),
    scrollBy: (dy) => listRef.current?.getScrollResponder()?.scrollTo({ y: scrollY.current + dy, animated: !reducedMotionNow() }),
    windowHeight: () => Dimensions.get('window').height,
  });
  const cancelReveal = reveal.cancel;
  const onDragBegin = useCallback(() => {
    cancelReveal();
    quiet.current = null;
    nearTop();
  }, [cancelReveal, nearTop]);
  const onScroll = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      scrollY.current = e.nativeEvent.contentOffset.y;
      if (scrollY.current > TUCK_AT) setTucked(true);
      else if (scrollY.current <= 0 && atNewest) setTucked(false);
      if (quiet.current === null) nearTop();
    },
    [nearTop, setTucked, atNewest],
  );
  // A pull that fails is said where any failed re-read is (`RecordBehind`).
  const onRefresh = useCallback(() => void refresh(), [refresh]);

  // ── The foot ──
  // The oldest day has to be able to reach the top, or a drag to it stops on a newer one and a
  // scroll never brings the marker to it. So the foot is whatever the last line leaves of the
  // screen, measured, and never less than the + button needs.
  const [screenH, setScreenH] = useState(0);
  const [tail, setTail] = useState({ key: '', header: 0, body: 0, footer: 0 });
  const last = sections.length > 0 ? sections[sections.length - 1].key : null;
  // Of this list: another view's can end on the same day, with something else under it.
  const lastKey = `${list?.gen ?? 0}:${last ?? ''}`;
  const measureTail = useCallback(
    (part: 'header' | 'body' | 'footer', key: string) => (e: LayoutChangeEvent) => {
      const { height } = e.nativeEvent.layout;
      setTail((was) => {
        const base = was.key === key ? was : { key, header: 0, body: 0, footer: 0 };
        return base === was && was[part] === height ? was : { ...base, [part]: height };
      });
    },
    [],
  );
  const foot =
    list?.atOldest && tail.key === lastKey && tail.body > 0
      ? Math.max(HISTORY_V2_SCROLL_INSET, screenH - tail.header - tail.body - tail.footer)
      : HISTORY_V2_SCROLL_INSET;

  // ── Drawing ──
  const renderHeader = useCallback(
    ({ section: { model } }: { section: ListSection }) =>
      model.kind === 'day' || model.kind === 'today-open' ? (
        <View
          onLayout={(e: LayoutChangeEvent) => {
            stickyH.current = e.nativeEvent.layout.height;
            if (sectionKeyOf(model) === last) measureTail('header', lastKey)(e);
          }}
        >
          <DayHeader day={model.day} today={today} facts={dayFactsOn(facts.days, model.day)} view={view} hasItems={kind === 'all' && items.has(model.day)} />
        </View>
      ) : null,
    [today, facts, view, kind, items, last, lastKey, measureTail],
  );
  const renderLine = useCallback(
    ({ item: model }: { item: RecordSection }) => {
      switch (model.kind) {
        case 'day':
        case 'today-open':
          return (
            <DayBody
              view={view}
              items={kind === 'all' ? (items.get(model.day) ?? NO_ITEMS) : NO_ITEMS}
              nodes={nodesByDay.get(model.day) ?? NO_NODES}
              rows={rows?.days.get(model.day) ?? NO_ROWS}
              looks={rows?.looks.get(model.day) ?? NO_ROWS}
              open={kind === 'all' && model.day === today && dayFactsOn(facts.days, today).total === 0}
              openRuns={openRuns}
              onToggleRun={toggleRun}
              onOpenEntry={openEntry}
            />
          );
        case 'chapter':
          return (
            <ChapterRow
              chapter={chapters.find((c) => c.range.fromDay === model.chapter.range.fromDay) ?? model.chapter}
              counts={chapterCountsText(facts, model.chapter, view, data.views, today)}
              today={today}
            />
          );
        default:
          return <GapRow text={gapTextOf(model, view, today)} testID={`record-gap-${model.toDay}`} />;
      }
    },
    [view, kind, items, nodesByDay, rows, facts, openRuns, toggleRun, openEntry, data.views, chapters, today],
  );

  const renderItem = useCallback(
    ({ item }: { item: RecordSection }) => (
      <View onLayout={sectionKeyOf(item) === last ? measureTail('body', lastKey) : undefined}>{renderLine({ item })}</View>
    ),
    [renderLine, last, lastKey, measureTail],
  );

  // A list that is waiting, or failed, keeps its place on the page: only the entries wait.
  if (list === null) {
    return <View style={styles.list}>{listFailed ? <RecordFailed onRetry={retry} /> : <EntriesWaiting />}</View>;
  }
  const start = facts.firsts.record;
  return (
    <SpineSettingContext.Provider value="open">
      <RunRevealContext.Provider value={reveal.request}>
        <SectionList<RecordSection, ListSection>
          key={list.gen}
          ref={listRef}
          style={styles.list}
          contentContainerStyle={{ paddingBottom: foot }}
          sections={sections}
          keyExtractor={(m) => `body:${sectionKeyOf(m)}`}
          renderSectionHeader={renderHeader}
          renderItem={renderItem}
          stickySectionHeadersEnabled
          initialNumToRender={INITIAL_CELLS}
          keyboardDismissMode="on-drag"
          maintainVisibleContentPosition={list.anchored ? HOLD_PLACE : undefined}
          onViewableItemsChanged={onViewable}
          viewabilityConfig={VIEWABLE}
          onScrollBeginDrag={onDragBegin}
          onScroll={onScroll}
          scrollEventThrottle={16}
          onLayout={(e) => {
            viewport.current = e.nativeEvent.layout.height;
            setScreenH(e.nativeEvent.layout.height);
            onRoom(e.nativeEvent.layout.height);
          }}
          onContentSizeChange={reveal.onContentSizeChange}
          onScrollToIndexFailed={() => {
            missed.current = true;
          }}
          onEndReached={list.atOldest || growFailed === 'older' ? undefined : older}
          onEndReachedThreshold={1}
          refreshControl={
            // Pulling a list whose newer days are still to come asks for those days.
            mayGrowUp ? undefined : <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={theme.colorTextSecondary} />
          }
          ListHeaderComponent={
            list.atNewest && view.found !== undefined ? (
              <FoundHead data={data} found={view.found} />
            ) : list.atNewest ? (
              <>
                {view.kind === 'all' ? <SummaryBelow petId={data.petId} /> : null}
                <RecordCountLine data={data} view={view} />
                <ViewCards data={data} view={view} />
              </>
            ) : growFailed === 'newer' ? (
              <MoreFailed onRetry={newer} />
            ) : undefined
          }
          ListEmptyComponent={
            view.found !== undefined ? (
              <FoundNothing data={data} found={view.found} />
            ) : view.kind === 'weight' ? (
              <WeightView petId={data.petId} petName={petName} setupKg={setupKg} />
            ) : (
              <NothingInView view={view} petName={petName} />
            )
          }
          ListFooterComponent={
            sections.length === 0 ? undefined : !list.atOldest ? (
              growFailed === 'older' ? (
                <MoreFailed onRetry={older} />
              ) : (
                <View style={styles.more} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" testID="record-more">
                  <Skeleton height={MORE_ROW} radius={theme.radiusSmall} />
                </View>
              )
            ) : view.kind === 'all' && start !== null ? (
              <View onLayout={measureTail('footer', lastKey)}>
                <RecordStart text={`${petName}'s record starts here, ${recordDay(start, today) ?? start}`} />
                {data.preRecord.map((d) => <BeforeRecord key={d.day} day={d.day} items={d.items} today={today} />)}
              </View>
            ) : undefined
          }
          testID="record-list"
        />
      </RunRevealContext.Provider>
    </SpineSettingContext.Provider>
  );
}

function MoreFailed({ onRetry }: { onRetry: () => void }) {
  return <FailedLine text="Couldn't load more of the record." onRetry={onRetry} testID="record-more-failed" />;
}

const styles = StyleSheet.create({
  list: { flex: 1, backgroundColor: theme.colorNeutralLight },
  more: { paddingHorizontal: theme.space2, paddingTop: theme.space1 },
});
