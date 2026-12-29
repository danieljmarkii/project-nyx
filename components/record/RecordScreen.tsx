// Record (CUL-3327; docs/nyx-record-requirements.md §1): the pet, the icons, the chart and the
// entries, on one page. The composition root: it holds the two handles that let the chart and
// the list lead each other, and mounts each later row's own file once.
//
// WHAT IS PINNED. The header, the icons and the chart stand still above the list, so the day
// under the marker and the day at the top of the entries are on screen together. AT THE LARGEST
// TEXT they would fill the phone, so there they scroll away with the entries, as one page (§7).
//
// THE PAGE IS KEYED BY THE PET. A switch starts it from nothing, on All and on today (§2.1), and
// no read for one pet has another's page to land in.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, TouchableOpacity, View, useWindowDimensions } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation } from 'expo-router';
import { ChevronDown } from 'lucide-react-native';
import { theme } from '../../constants/theme';
import { useHistoryDoor } from '../../hooks/useHistoryDoor';
import { useColumnWidth } from '../../hooks/useLayoutClass';
import { useRecordPage } from '../../hooks/useRecordPage';
import { HEADER_CHEVRON_GAP, HEADER_CHEVRON_SIZE, headerSwitcherLabel } from '../../lib/headerName';
import { ALL_TIME, sameWindow } from '../../lib/historyWindows';
import { viewFiltersOf } from '../../lib/recordViews';
import { ALL_TYPES, sameFilter, useHistoryScopeStore } from '../../store/historyScopeStore';
import { usePetStore, type Pet } from '../../store/petStore';
import { SpineSettingContext } from '../recap/DaySpine';
import { PetSwitcherSheet } from '../pet/PetSwitcherSheet';
import { STACK_FONT_SCALE } from '../ui/IdentityRow';
import { ThemedText } from '../ui/ThemedText';
import { ChartBlock, type ChartBlockHandle } from './ChartBlock';
import { GoToDateSheet } from './GoToDateSheet';
import { RecordList, type RecordListHandle } from './RecordList';
import { RecordSearch } from './RecordSearch';
import { NothingLogged, OnlyBefore, RecordBehind, RecordFailed, RecordWaiting, StateScroll } from './RecordStates';
import { ViewShelf } from './ViewShelf';
import { WarningStrip } from './WarningStrip';
import { WrittenSummary } from './WrittenSummary';

export function RecordScreen() {
  // Every link into History lands here (T-2: the route is the same).
  useHistoryDoor();
  const pet = usePetStore((s) => s.activePet);
  return (
    <SafeAreaView style={styles.page} edges={['top', 'left', 'right']} testID="record-screen">
      {pet ? (
        <>
          <PetHeader pet={pet} />
          <WarningStrip petId={pet.id} />
          <Page key={pet.id} pet={pet} />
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
  const [switching, setSwitching] = useState(false);
  const large = useWindowDimensions().fontScale >= STACK_FONT_SCALE;
  return (
    <View style={styles.header}>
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
      <RecordSearch petId={pet.id} />
      <PetSwitcherSheet visible={switching} onClose={() => setSwitching(false)} />
    </View>
  );
}

function Page({ pet }: { pet: Pet }) {
  const page = useRecordPage(pet.id);
  const { data, view, pickView } = page;
  const width = useColumnWidth();
  const petName = pet.name.trim() || 'your pet';
  const lookPet = useMemo(() => ({ species: pet.species, sex: pet.sex }), [pet.species, pet.sex]);
  const chart = useRef<ChartBlockHandle>(null);
  const list = useRef<RecordListHandle>(null);
  const markerDay = useRef<string | null>(null);

  const onePage = useWindowDimensions().fontScale >= STACK_FONT_SCALE;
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
        chart.current?.moveTo(today);
        list.current?.goTo(null);
      }),
    [navigation, today],
  );

  // ── A link ──
  // The door writes History's scope; the page takes the day it names and the kind it names, and
  // hands both back, so the same link works twice. A link that names no day is about now: the
  // marker and the entries both go to today, wherever they were. A kind with no icon opens All.
  // A link's window opens All or its kind at today, and its span waits for CUL-3331.
  const landTick = useHistoryScopeStore((s) => s.landTick);
  const filter = useHistoryScopeStore((s) => s.filter);
  const windowKey = useHistoryScopeStore((s) => s.window);
  const ready = data !== null;
  const latest = useRef({ data, view });
  latest.current = { data, view };
  useEffect(() => {
    const { data: at, view: on } = latest.current;
    const scope = useHistoryScopeStore.getState();
    if (!ready || at === null || on === null || scope.petId !== pet.id) return;
    const day = scope.takeLanding();
    if (day === null && sameFilter(scope.filter, ALL_TYPES) && sameWindow(scope.window, ALL_TIME)) return;
    // A day is landed on under everything logged that day.
    const key = (day === null && at.views.find((v) => viewFiltersOf(v).some((f) => sameFilter(f, scope.filter)))?.key) || 'all';
    scope.setFilter(pet.id, ALL_TYPES);
    scope.setWindow(pet.id, ALL_TIME);
    scope.clearLanded(pet.id);
    if (on.key !== key) pickView(key, day);
    else list.current?.goTo(day);
    chart.current?.moveTo(day ?? at.today);
  }, [landTick, filter, windowKey, ready, pet.id, pickView]);

  if (data === null || view === null) {
    return page.status === 'failed' ? <StateScroll><RecordFailed petName={petName} onRetry={page.retry} /></StateScroll> : <RecordWaiting />;
  }
  // No entry yet, whatever has been looked at: a visit already entered is shown (CUL-1242).
  const nothing = data.facts.firsts.record === null;
  const behind = page.behind && !page.listFailed ? <RecordBehind onRetry={page.retry} /> : null;
  const top = (
    <>
      {onePage ? behind : null}
      <WrittenSummary petId={pet.id} view={view} />
      <ViewShelf data={data} view={view} width={width} onPick={onPick} />
      <ChartBlock ref={chart} data={data} view={view} lookPet={lookPet} width={width} onSettle={onSettle} held={markerDay} onDates={openDates} threaded={!onePage} />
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
        <RecordList ref={list} page={page} data={data} view={view} petName={petName} onLead={onLead} top={onePage ? top : null} />
      )}
      <GoToDateSheet visible={dates} data={data} view={view} onClose={closeDates} onPick={onDate} />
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
