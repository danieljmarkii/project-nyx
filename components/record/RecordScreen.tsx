// Record (CUL-3327; docs/nyx-record-requirements.md §1): the pet, the icons, the chart and the
// entries, on one page. The composition root: it holds the two handles that let the chart and
// the list lead each other, and mounts each later row's own file once.
//
// WHAT IS PINNED. The header, the icons and the chart stand still above the list, so the day
// under the marker and the day at the top of the entries are on screen together. AT THE LARGEST
// TEXT they would fill the phone, so there they scroll away with the entries, as one page (§7).
// The warning never does (§4).
//
// THE PAGE IS KEYED BY THE PET. A switch starts it from nothing, on All and on today (§2.1), and
// no read for one pet has another's page to land in.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, TouchableOpacity, View, useWindowDimensions } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect, useNavigation } from 'expo-router';
import { ChevronDown } from 'lucide-react-native';
import { theme } from '../../constants/theme';
import { useHistoryDoor } from '../../hooks/useHistoryDoor';
import { useColumnWidth } from '../../hooks/useLayoutClass';
import { useRecordPage } from '../../hooks/useRecordPage';
import { announceAfterFloor } from '../../lib/floorSpeech';
import { HEADER_CHEVRON_GAP, HEADER_CHEVRON_SIZE, headerSwitcherLabel } from '../../lib/headerName';
import { ALL_TIME, sameWindow } from '../../lib/historyWindows';
import { newestFoundDay, viewFiltersOf, type FindAsk } from '../../lib/recordViews';
import { ALL_TYPES, effectiveSearch, sameFilter, useHistoryScopeStore } from '../../store/historyScopeStore';
import { usePetStore, type Pet } from '../../store/petStore';
import { SpineSettingContext } from '../recap/DaySpine';
import { PetSwitcherSheet } from '../pet/PetSwitcherSheet';
import { STACK_FONT_SCALE } from '../ui/IdentityRow';
import { ThemedText } from '../ui/ThemedText';
import { ChartBlock, type ChartBlockHandle } from './ChartBlock';
import { GoToDateSheet } from './GoToDateSheet';
import { RecordList, type RecordListHandle } from './RecordList';
import { RecordSearch, SearchPills } from './RecordSearch';
import { NothingLogged, OnlyBefore, RecordBehind, RecordFailed, RecordWaiting, StateScroll } from './RecordStates';
import { ViewShelf } from './ViewShelf';
import { PinnedWarning } from './WarningStrip';
import { SummaryKept, WrittenSummary } from './WrittenSummary';

/** The last link a Record took. For the app, not for a screen: a door on a pushed screen (Ask, the
 *  rundown) mounts a second set of tabs over the first, so two Records can be alive over one
 *  scope, and a link is taken once between them (CUL-3335). */
let linkTaken = 0;

/** The header, the icons and the chart, with room for about two entries: what is pinned over the
 *  list, and what it needs, at ordinary text. */
const PINNED_AND_LIST = 470;

export function RecordScreen() {
  // Every link into History lands here (T-2: the route is the same).
  useHistoryDoor();
  const pet = usePetStore((s) => s.activePet);
  // Under several warnings on a short phone the entries would have no room, so the page scrolls as
  // one, as it does at the largest text. Neither height depends on that, so it cannot flip back.
  const [pageHeight, setPageHeight] = useState(0);
  const [warningHeight, setWarningHeight] = useState(0);
  const room = pageHeight - useSafeAreaInsets().top;
  const crowded = pageHeight > 0 && warningHeight > 0 && Math.min(warningHeight, room / 2) > room - PINNED_AND_LIST;
  const onePage = useWindowDimensions().fontScale >= STACK_FONT_SCALE || crowded;
  return (
    <SafeAreaView onLayout={(e) => setPageHeight(e.nativeEvent.layout.height)} style={styles.page} edges={['top', 'left', 'right']} testID="record-screen">
      {pet ? (
        <>
          <PetHeader pet={pet} />
          <PinnedWarning petId={pet.id} onHeight={setWarningHeight} />
          <Page key={pet.id} pet={pet} onePage={onePage} />
        </>
      ) : (
        <StateScroll><NothingLogged petName="your pet" /></StateScroll>
      )}
    </SafeAreaView>
  );
}

/** Whose record it is, and the door to another's: Home's own name and sheet. */
function PetHeader({ pet }: { pet: Pet }) {
  const several = usePetStore((s) => s.pets.length > 1);
  const searching = useHistoryScopeStore((s) => s.searchOpen);
  const [switching, setSwitching] = useState(false);
  const large = useWindowDimensions().fontScale >= STACK_FONT_SCALE;
  return (
    <View style={styles.header}>
      {searching ? null : (
        <TouchableOpacity
          style={styles.petDoor}
          onPress={() => setSwitching(true)}
          activeOpacity={0.7}
          accessibilityRole="button"
          accessibilityLabel={headerSwitcherLabel(pet.name, several)}
          testID="record-pet"
        >
          <ThemedText numberOfLines={large ? undefined : 1} style={[styles.petName, large && styles.petNameLarge]}>{pet.name}</ThemedText>
          {several ? <ChevronDown size={HEADER_CHEVRON_SIZE} color={theme.colorTextSecondary} strokeWidth={1.75} style={styles.chevron} /> : null}
        </TouchableOpacity>
      )}
      <RecordSearch key={pet.id} petId={pet.id} petName={pet.name.trim() || 'your pet'} />
      <PetSwitcherSheet visible={switching} onClose={() => setSwitching(false)} />
    </View>
  );
}

function Page({ pet, onePage }: { pet: Pet; onePage: boolean }) {
  const page = useRecordPage(pet);
  const { data, view, pickView, find } = page;
  const width = useColumnWidth();
  const petName = pet.name.trim() || 'your pet';
  const lookPet = useMemo(() => ({ species: pet.species, sex: pet.sex }), [pet.species, pet.sex]);
  const chart = useRef<ChartBlockHandle>(null);
  const list = useRef<RecordListHandle>(null);
  const markerDay = useRef<string | null>(null);

  const [dates, setDates] = useState(false);
  const openDates = useCallback(() => setDates(true), []);
  const closeDates = useCallback(() => setDates(false), []);

  const onSettle = useCallback((day: string) => list.current?.goTo(day, 'chart'), []);
  const onLead = useCallback((day: string) => chart.current?.moveTo(day), []);
  const onDate = useCallback((day: string) => {
    setDates(false);
    chart.current?.moveTo(day);
    list.current?.goTo(day);
  }, []);
  // Another view of the same place in time: the marker stays, and the entries open there.
  const today = data?.today ?? null;
  const onPick = useCallback(
    (key: string) => {
      const day = chart.current?.day() ?? null;
      pickView(key, day === today ? null : day);
    },
    [pickView, today],
  );

  // Past midnight a marker left on today is on today still.
  const lastToday = useRef(today);
  useEffect(() => {
    const was = lastToday.current;
    lastToday.current = today;
    if (today !== null && was !== null && was !== today && chart.current?.day() === was) chart.current.moveTo(today);
  }, [today]);

  // A second tap on the tab: today, in the view the owner is in.
  const navigation = useNavigation() as unknown as { isFocused: () => boolean; addListener: (event: 'tabPress', fn: () => void) => () => void };
  useEffect(
    () =>
      navigation.addListener('tabPress', () => {
        if (!navigation.isFocused() || today === null) return;
        chart.current?.moveTo(newest.current ?? today);
        list.current?.goTo(null);
      }),
    [navigation, today],
  );

  const searching = useHistoryScopeStore((s) => s.searchOpen);
  // What was found opens at its newest entry, and the marker goes there with it.
  const found = view?.found;
  const answered = found?.ask ?? null;
  const newest = useRef<string | null>(null);
  newest.current = found ? newestFoundDay(found) : null;
  // Once per ask: a retry after a jump that failed opens at the jump's day, not the newest.
  const placed = useRef<FindAsk | null>(null);
  useEffect(() => {
    if (answered === null || placed.current === answered) return;
    placed.current = answered;
    if (newest.current !== null) chart.current?.moveTo(newest.current);
  }, [answered]);
  // The entries change away from the field and the pills, so what came of it is said.
  const outcome = !searching || page.listFailed || !found || found.pending ? null : page.list?.sections.length ? `Showing ${view.label}` : `Nothing found${found.resolved.key.kind === 'all' ? '' : ' in this date range'}${sameFilter(found.filter, ALL_TYPES) || found.search === null ? '' : ', with a filter on'}`;
  useEffect(() => {
    if (outcome !== null) announceAfterFloor(outcome);
  }, [outcome, answered]);

  // ── A link, a search, a filter and a date range ──
  // All four are History's scope. A link that names a day goes to it, under everything logged
  // that day. One that names a kind with an icon opens that view at today. Both are handed back,
  // so the same link works twice. Anything else a link names (a date range, a filter with no
  // icon) stays in the scope with search open over it, so the pills say what is on and *Cancel*
  // ends it. A link never lands inside words typed before it.
  const landTick = useHistoryScopeStore((s) => s.landTick);
  const doorTick = useHistoryScopeStore((s) => s.doorTick);
  const filter = useHistoryScopeStore((s) => s.filter);
  const windowKey = useHistoryScopeStore((s) => s.window);
  const search = useHistoryScopeStore(effectiveSearch);
  const ready = data !== null;
  const latest = useRef({ data, view, list: page.list });
  latest.current = { data, view, list: page.list };
  /** Where the marker goes once the view that holds that day is drawn: until then it is held
   *  inside the date range being left. */
  const arriving = useRef<string | null>(null);
  /** The one way out of a search, and every link's: the view, the entries and the marker go to
   *  one place together. A view whose icon has gone is everything. */
  const show = useCallback(
    (want: string, day: string | null) => {
      const { data: at, view: on, list: entries } = latest.current;
      if (at === null || on === null) return;
      const key = at.views.some((v) => v.key === want) ? want : 'all';
      if (on.key === key && entries !== null) list.current?.goTo(day);
      else pickView(key, day);
      chart.current?.moveTo(day ?? at.today);
      arriving.current = on.found === undefined ? null : (day ?? at.today);
    },
    [pickView],
  );
  useEffect(() => {
    if (arriving.current === null || view?.found !== undefined) return;
    chart.current?.moveTo(arriving.current);
    arriving.current = null;
  }, [view]);
  /** The view and the day a search was opened over: where *Cancel* goes back to. */
  const before = useRef<{ key: string; day: string | null } | null>(null);
  // Only the Record on screen takes a link: one kept alive under a pushed screen would take it
  // where nobody can see. One that came while this was out of view is looked for on the way back.
  const [returned, setReturned] = useState(0);
  useFocusEffect(
    useCallback(() => {
      if (useHistoryScopeStore.getState().doorTick !== linkTaken) setReturned((n) => n + 1);
    }, []),
  );
  useEffect(() => {
    const { data: at, view: on } = latest.current;
    const scope = useHistoryScopeStore.getState();
    if (!ready || at === null || on === null || scope.petId !== pet.id || !navigation.isFocused()) return;
    const linked = linkTaken !== scope.doorTick;
    linkTaken = scope.doorTick;
    if (linked) scope.closeSearch(pet.id);
    const day = scope.takeLanding();
    const all = sameFilter(scope.filter, ALL_TYPES);
    const allTime = sameWindow(scope.window, ALL_TIME);
    // The owner's own pick on a pill, or nothing asked for.
    if (day === null && !linked && (scope.searchOpen || (all && allTime))) return;
    const icon = allTime && !all ? at.views.find((v) => viewFiltersOf(v).some((f) => sameFilter(f, scope.filter))) : undefined;
    if (day === null && icon === undefined && !(all && allTime)) {
      scope.openSearch(pet.id);
      // The same link again, over what it left: back to its newest entry.
      if (on.found !== undefined) {
        list.current?.goTo(null);
        if (newest.current !== null) chart.current?.moveTo(newest.current);
      }
      return;
    }
    scope.setFilter(pet.id, ALL_TYPES);
    scope.setWindow(pet.id, ALL_TIME);
    scope.clearLanded(pet.id);
    before.current = null;
    show(day === null && icon !== undefined ? icon.key : 'all', day);
  }, [landTick, doorTick, filter, windowKey, ready, pet.id, show, navigation, returned]);

  const ask = useMemo<FindAsk | null>(
    () => (search === null && sameFilter(filter, ALL_TYPES) && sameWindow(windowKey, ALL_TIME) ? null : { filter, window: windowKey, search }),
    [filter, windowKey, search],
  );
  useEffect(() => {
    const { data: at, view: on } = latest.current;
    if (!ready || at === null || on === null) return;
    // A link the effect above just took has moved the scope on: the next pass has it.
    const now = useHistoryScopeStore.getState();
    if (now.searchOpen !== searching || now.filter !== filter || now.window !== windowKey || effectiveSearch(now) !== search) return;
    if (!searching) {
      const back = before.current;
      before.current = null;
      if (back !== null) show(back.key, back.day);
      return;
    }
    const opening = before.current === null;
    if (before.current === null) {
      const day = chart.current?.day() ?? null;
      before.current = { key: on.found === undefined ? on.key : 'all', day: day === at.today ? null : day };
    }
    if (ask !== null) find(ask);
    // Open and nothing asked for: everything, which is what the pills say, where the owner was.
    else if (!opening || on.key !== 'all') show('all', before.current.day);
  }, [searching, filter, windowKey, search, ask, ready, show, find]);

  const asking = searching && ask !== null;

  if (data === null || view === null) {
    return page.status === 'failed' ? <StateScroll><RecordFailed petName={petName} onRetry={page.retry} /></StateScroll> : <RecordWaiting />;
  }
  // No entry yet, whatever has been looked at: a visit already entered is shown (CUL-1242).
  const nothing = data.facts.firsts.record === null;
  const behind = page.behind && !page.listFailed ? <RecordBehind onRetry={page.retry} /> : null;
  const top = (
    <>
      {onePage ? behind : null}
      {searching ? (
        <>
          <SummaryKept petId={pet.id} />
          <SearchPills pet={pet} data={data} />
        </>
      ) : (
        <>
          <WrittenSummary petId={pet.id} view={view} />
          <ViewShelf data={data} view={view} width={width} onPick={onPick} />
        </>
      )}
      <ChartBlock ref={chart} data={data} view={view} lookPet={lookPet} petName={petName} looksOpen={page.looksOpen} width={width} onSettle={onSettle} held={markerDay} onDates={found || asking ? null : openDates} threaded={!onePage} />
      {onePage ? null : behind}
    </>
  );
  return (
    <>
      {onePage ? null : top}
      {nothing && view.kind === 'all' ? (
        <StateScroll refresh={{ refreshing: page.refreshing, onRefresh: () => void page.refresh() }}>
          {onePage ? top : null}
          {data.preRecord.length > 0 ? <SpineSettingContext.Provider value={onePage ? 'stacked' : 'open'}><OnlyBefore petName={petName} days={data.preRecord} today={data.today} /></SpineSettingContext.Provider> : <NothingLogged petName={petName} />}
        </StateScroll>
      ) : (
        <RecordList ref={list} page={page} data={data} view={view} petName={petName} setupKg={pet.weight_kg} onLead={onLead} asking={asking} top={onePage ? top : null} />
      )}
      <GoToDateSheet visible={dates && found === undefined && !asking} data={data} view={view} onClose={closeDates} onPick={onDate} />
    </>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: theme.colorNeutralLight },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: theme.hitTarget, paddingHorizontal: theme.space2 },
  petDoor: { flexDirection: 'row', alignItems: 'center', minHeight: theme.hitTarget, flexShrink: 1, minWidth: 0 },
  petName: { flexShrink: 1, minWidth: 0, fontSize: theme.textXL, fontWeight: theme.weightMedium, color: theme.colorTextPrimary },
  // A size down where it grows most, so a name is not broken inside a word.
  petNameLarge: { fontSize: theme.textLG },
  chevron: { marginLeft: HEADER_CHEVRON_GAP, flexShrink: 0 },
});
