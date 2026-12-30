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
// ── AT THE LARGEST TEXT ──────────────────────────────────────────────────────────
// The icons and the chart come in as `top` and scroll away with the entries. One list then lives
// as long as the page does: a new one for each jump or view would build the chart again and take
// VoiceOver's place in it. So a jump puts the new days under the same chart, a drag on the chart
// leaves the page where it is, and the list never grows upward, which would push days in between
// the chart and the one it is on. Newer days are the chart's, or *Go to a date*'s. The caption
// up there grows and shrinks as the marker moves, so the place is held there too.
//
// ── A RUN THAT OPENS OUT OF SIGHT moves the list just far enough to show its first meal, by
// the host History uses (`useRunRevealHost`).
import { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, type ReactNode, type Ref } from 'react';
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
import { actsAs, newestFoundDay, type RecordView } from '../../lib/recordViews';
import { withWeighInWords } from '../../lib/recordWeight';
import { useRecordSummaryStore } from '../../store/recordSummaryStore';
import { reducedMotionNow } from '../../store/reducedMotionStore';
import { SpineSettingContext } from '../recap/DaySpine';
import { RunRevealContext, useRunRevealHost } from '../motion/runRevealMotion';
import { Skeleton } from '../ui/Skeleton';
import { RecordCountLine } from './RecordCountLine';
import { BeforeRecord, ChapterRow, DayBody, DayHeader, GapRow, RecordStart } from './RecordDay';
import { BehindLines, EntriesFailed, EntriesWaiting, FailedLine, NewerAbove, NothingInView, StateScroll } from './RecordStates';
import { FoundHead, FoundNothing } from './RecordFound';
import { ViewCards } from './ViewCards';
import { WeightView } from './WeightView';
import { SummaryBelow } from './WrittenSummary';

export interface RecordListHandle {
  /** Put a day at the top of the entries; null is today, from the very top. `by` the chart, a
   *  page that scrolls as one stays where it is: the finger is on the chart. */
  goTo: (day: string | null, by?: 'chart') => void;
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
  /** A search, a filter or a date range is on, whether or not it has been read: the whole
   *  record's count never stands under its pills. */
  asking: boolean;
  /** What stands above the entries on a page that scrolls as one; null when it is pinned. */
  top: ReactNode;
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
/** No section's key: a jump has been asked for and its days are not in yet. */
const OPENING = 'opening';
const MORE_ROW = theme.hitTarget;
/** Scrolled this far, the written summary is out of the way. It comes back at the very top. */
const TUCK_AT = 30;

export function RecordList({ page, data, view, petName, setupKg, onLead, asking, top, ref }: Props) {
  const { list, open, older, newer, retry, refresh, refreshing, working, listFailed, growFailed } = page;
  const { today, facts, items, weighIns, weighInsUnread } = data;
  const onePage = top !== null;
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
  useEffect(() => setTucked(!onePage && (!atNewest || scrollY.current > TUCK_AT)), [atNewest, list?.gen, setTucked, onePage]);
  // A page that scrolls as one has no room to keep: a height measured before a change of text size
  // would still move the summary below the chart.
  useEffect(() => {
    if (onePage) useRecordSummaryStore.setState({ room: null, below: null });
  }, [onePage]);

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
  /** A jump has been asked for and its days are not in. A tap meanwhile asks again, even for a
   *  day already here, or the older jump would land after it. */
  const opening = useRef(false);
  const openOn = useCallback(
    (day: string | null) => {
      opening.current = true;
      open(day);
    },
    [open],
  );
  const endLanding = useCallback(() => {
    if (landed.current !== null) clearTimeout(landed.current);
    landed.current = null;
  }, []);
  const goTo = useCallback(
    (day: string | null, by?: 'chart') => {
      endLanding();
      const shown = list?.sections ?? [];
      const target = day === null || day >= today ? null : day;
      if (onePage) {
        const here = target === null && list !== null && list.atNewest && !opening.current;
        if (here) {
          const first = shown.length > 0 ? sectionKeyOf(shown[0]) : null;
          quiet.current = first === atTop.current ? null : first;
          if (by !== 'chart') toTop();
          return;
        }
        // Nothing leads until the days asked for are in.
        quiet.current = OPENING;
        if (by !== 'chart') listRef.current?.getScrollResponder()?.scrollTo({ y: 0, animated: false });
        openOn(target);
        return;
      }
      if (list === null || shown.length === 0) {
        openOn(target);
        return;
      }
      const oldest = sectionRangeOf(shown[shown.length - 1]).fromDay;
      const newest = sectionRangeOf(shown[0]).toDay;
      const within = !opening.current && (target === null ? list.atNewest : target <= newest && (target >= oldest || list.atOldest));
      if (!within) {
        quiet.current = null;
        openOn(target);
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
      if (missed.current) openOn(target);
    },
    [list, today, openOn, toTop, endLanding, onePage],
  );
  useEffect(() => endLanding, [endLanding]);
  useImperativeHandle(ref, () => ({ goTo }), [goTo]);
  // Of what was found, the newest is its own newest day: on today the caption would say
  // "nothing found" over it.
  const found = view.found;
  const toNewest = useCallback(() => {
    lead.current(found === undefined ? today : newestFoundDay(found));
    goTo(null);
  }, [found, today, goTo]);

  // Another view, or another search, is read from its top, as a new list is.
  const shownAs = useRef({ key: view.key, ask: view.found?.ask });
  useEffect(() => {
    const was = shownAs.current;
    shownAs.current = { key: view.key, ask: view.found?.ask };
    if (!onePage || (was.key === view.key && was.ask === view.found?.ask)) return;
    listRef.current?.getScrollResponder()?.scrollTo({ y: 0, animated: false });
  }, [onePage, view.key, view.found?.ask]);

  // A list that opens somewhere else starts at its own top: quiet until that day is seen.
  const openedGen = useRef<number | null>(null);
  if (list === null) opening.current = false;
  if (list !== null && openedGen.current !== list.gen) {
    openedGen.current = list.gen;
    opening.current = false;
    endLanding();
    const first = sections.length > 0 ? sections[0].key : null;
    if (onePage) {
      // The same list, holding other days: its first may be under the chart, out of sight, and
      // is where the marker already is.
      atTop.current = first;
      quiet.current = null;
    } else {
      atTop.current = null;
      quiet.current = first;
      scrollY.current = 0;
    }
  }

  // ── Scrolling ──
  const mayGrowUp = !onePage && list !== null && list.anchored && !list.atNewest;
  const nearTop = useCallback(() => {
    if (mayGrowUp && scrollY.current < NEAR_TOP) newer();
  }, [mayGrowUp, newer]);
  const stickyH = useRef(0);
  const reveal = useRunRevealHost({
    topInset: () => (onePage ? 0 : stickyH.current),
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
      // On one page the summary scrolls away by itself; folding it would move the page.
      if (scrollY.current > TUCK_AT && !onePage) setTucked(true);
      else if (scrollY.current <= 0 && atNewest) setTucked(false);
      if (quiet.current === null) nearTop();
    },
    [nearTop, setTucked, atNewest, onePage],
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
  // A list that lives on measures a line again only when its height changes, so there the line
  // is its own key.
  const lastKey = `${onePage ? '' : (list?.gen ?? 0)}:${last ?? ''}`;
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
      ? Math.max(HISTORY_V2_SCROLL_INSET, screenH - tail.header - tail.body - (view.kind === 'all' ? tail.footer : 0))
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
  const waiting = listFailed ? <EntriesFailed onRetry={retry} /> : <EntriesWaiting />;
  if (list === null && !onePage) {
    return (
      <>
        <BehindLines lines={page.short} />
        {listFailed ? <StateScroll>{waiting}</StateScroll> : <View style={styles.list}>{waiting}</View>}
      </>
    );
  }
  const start = facts.firsts.record;
  return (
    <>
    {/* Over the entries and not among them: a list opened on an older day has no head to say it in. */}
    {onePage ? null : <BehindLines lines={page.short} />}
    <SpineSettingContext.Provider value={onePage ? 'stacked' : 'open'}>
      <RunRevealContext.Provider value={reveal.request}>
        <SectionList<RecordSection, ListSection>
          key={onePage || list === null ? 'one-page' : list.gen}
          ref={listRef}
          style={styles.list}
          contentContainerStyle={{ paddingBottom: foot }}
          sections={sections}
          keyExtractor={(m) => `body:${sectionKeyOf(m)}`}
          renderSectionHeader={renderHeader}
          renderItem={renderItem}
          stickySectionHeadersEnabled={!onePage}
          initialNumToRender={INITIAL_CELLS}
          keyboardDismissMode="on-drag"
          maintainVisibleContentPosition={onePage || list?.anchored ? HOLD_PLACE : undefined}
          onViewableItemsChanged={onViewable}
          viewabilityConfig={VIEWABLE}
          onScrollBeginDrag={onDragBegin}
          onScroll={onScroll}
          scrollEventThrottle={16}
          onLayout={(e) => {
            viewport.current = e.nativeEvent.layout.height;
            setScreenH(e.nativeEvent.layout.height);
            if (!onePage) onRoom(e.nativeEvent.layout.height);
          }}
          onContentSizeChange={reveal.onContentSizeChange}
          onScrollToIndexFailed={() => {
            missed.current = true;
          }}
          onEndReached={list === null || list.atOldest || growFailed === 'older' ? undefined : older}
          onEndReachedThreshold={1}
          refreshControl={
            // Pulling a list whose newer days are still to come asks for those days.
            mayGrowUp ? undefined : <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={theme.colorTextSecondary} />
          }
          ListHeaderComponent={
            onePage || list?.atNewest ? (
              <>
                {top}
                {onePage ? <BehindLines lines={page.short} /> : null}
                {asking && view.found === undefined ? null : view.found === undefined ? (
                  <>
                    {view.kind === 'all' && !onePage ? <SummaryBelow petId={data.petId} /> : null}
                    <RecordCountLine data={data} view={view} />
                    <ViewCards data={data} view={view} />
                  </>
                ) : list !== null ? (
                  // Until the next ask is read, what the last one found is never said.
                  <FoundHead data={data} view={view} found={view.found} />
                ) : null}
                {onePage && list !== null && !list.atNewest && sections.length > 0 ? (
                  <NewerAbove day={recordDay(sectionRangeOf(sections[0].model).toDay, today) ?? ''} label={view.found === undefined ? 'Go to today' : 'Go to the newest entry'} onPress={toNewest} />
                ) : null}
              </>
            ) : growFailed === 'newer' ? (
              <MoreFailed onRetry={newer} />
            ) : undefined
          }
          ListEmptyComponent={
            list === null ? (
              waiting
            ) : view.found !== undefined ? (
              <FoundNothing data={data} view={view} found={view.found} />
            ) : view.kind === 'weight' ? (
              <WeightView petId={data.petId} petName={petName} setupKg={setupKg} behind={view.behind === true} />
            ) : (
              <NothingInView view={view} petName={petName} />
            )
          }
          ListFooterComponent={
            list === null || sections.length === 0 ? undefined : !list.atOldest ? (
              growFailed === 'older' ? (
                <MoreFailed onRetry={older} />
              ) : (
                <View style={styles.more} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" testID="record-more">
                  <Skeleton height={MORE_ROW} radius={theme.radiusSmall} />
                </View>
              )
            ) : view.kind === 'all' && start !== null ? (
              <View onLayout={measureTail('footer', lastKey)}>
                {/* What has not come may be older than all of this. */}
                {view.behind ? null : <RecordStart text={`${petName}'s record starts here, ${recordDay(start, today) ?? start}`} />}
                {data.preRecord.map((d) => <BeforeRecord key={d.day} day={d.day} items={d.items} today={today} />)}
              </View>
            ) : undefined
          }
          testID="record-list"
        />
      </RunRevealContext.Provider>
    </SpineSettingContext.Provider>
    </>
  );
}

function MoreFailed({ onRetry }: { onRetry: () => void }) {
  return <FailedLine text="Couldn't load more of the record." onRetry={onRetry} testID="record-more-failed" />;
}

const styles = StyleSheet.create({
  list: { flex: 1, backgroundColor: theme.colorNeutralLight },
  more: { paddingHorizontal: theme.space2, paddingTop: theme.space1 },
});
