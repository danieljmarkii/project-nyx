// Search, at the right of the header, and History's two sheets under it (CUL-3331;
// docs/nyx-record-requirements.md §3).
//
// IT WRITES THE STORE AND NOTHING ELSE: the words, the filter and the date range are
// `historyScopeStore`'s, which every link into History writes too, and the page reads them from
// there. So a link that names a date range opens this, with the range on its pill.
//
// The field covers the header, as drawn. Typing rests for a moment before the page hears it, and
// the keyboard comes up only when the owner opened it: a link's visit is not a wish to type.
// *Cancel* ends all three.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Keyboard, StyleSheet, TextInput, TouchableOpacity, View, useWindowDimensions, type ViewInstance } from 'react-native';
import { Search } from 'lucide-react-native';
import { colorRoles, theme } from '../../constants/theme';
import { focusAccessibilityOnTap } from '../../lib/a11yFocus';
import { usePhotoReadingOff } from '../../hooks/usePhotoReadingOff';
import {
  RECORD_RETRY,
  SEARCH_CANCEL_LABEL,
  pinnedRowViewOf,
  searchLabelOf,
  searchPlaceholderOf,
  typeSheetFailedOf,
  windowSheetFailedOf,
} from '../../lib/historyControls';
import { SEARCH_READS_NOTES } from '../../lib/historyQueries';
import type { PinnedRecordData } from '../../lib/historyWindowFacts';
import { ALL_TIME } from '../../lib/historyWindows';
import { lookCardLive } from '../../lib/lookCard';
import { findFactsOf } from '../../lib/recordFound';
import type { RecordPageData } from '../../lib/recordPageReads';
import { ALL_TYPES, effectiveSearch, useHistoryScopeStore, type HistoryFilter } from '../../store/historyScopeStore';
import type { Pet } from '../../store/petStore';
import { SEARCH_WRITE_DELAY_MS } from '../historyV2/SearchField';
import { TypeSheet } from '../historyV2/TypeSheet';
import { WindowSheet } from '../historyV2/WindowSheet';
import { STACK_FONT_SCALE } from '../ui/IdentityRow';
import { SCOPE_PILL_HIT_SLOP } from '../ui/ScopeMenu';
import { ThemedText } from '../ui/ThemedText';
import { SourceBar } from './SourceBar';

/** The header's right side, or the whole header while a search is open. Keyed by the pet. */
export function RecordSearch({ petId, petName }: { petId: string; petName: string }) {
  const open = useHistoryScopeStore((s) => s.searchOpen);
  // Over the entries behind a number the way out is on their own bar (`SourceBar`), and there is
  // nothing to type.
  const overEntries = useHistoryScopeStore((s) => s.filter.kind === 'entries');
  const byHand = useRef(false);
  // *Cancel* takes the field away under VoiceOver, so it goes to the button that opened it.
  const cancelled = useRef(false);
  const button = useRef<ViewInstance>(null);
  useEffect(() => {
    if (open || !cancelled.current) return;
    cancelled.current = false;
    focusAccessibilityOnTap(button.current);
  }, [open]);
  if (open && overEntries) return <ThemedText numberOfLines={1} style={styles.whose} testID="record-source-pet">{petName}</ThemedText>;
  if (open) return <Field petId={petId} petName={petName} typing={byHand.current} onCancel={() => { cancelled.current = true; }} />;
  byHand.current = false;
  return (
    <TouchableOpacity
      ref={button}
      style={styles.button}
      onPress={() => {
        byHand.current = true;
        useHistoryScopeStore.getState().openSearch(petId);
      }}
      activeOpacity={0.7}
      accessibilityRole="button"
      accessibilityLabel={searchLabelOf(petName)}
      testID="record-search"
    >
      <Search size={22} color={theme.colorTextSecondary} strokeWidth={1.75} />
    </TouchableOpacity>
  );
}

function Field({ petId, petName, typing, onCancel }: { petId: string; petName: string; typing: boolean; onCancel: () => void }) {
  const [text, setText] = useState(() => useHistoryScopeStore.getState().searchText);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stop = useCallback(() => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
  }, []);
  useEffect(() => stop, [stop]);
  const say = useCallback(
    (words: string) => {
      stop();
      useHistoryScopeStore.getState().setSearchText(petId, words);
    },
    [petId, stop],
  );
  // A link that arrives over an open search clears its words from the store.
  useEffect(
    () =>
      useHistoryScopeStore.subscribe((now, was) => {
        if (now.doorTick === was.doorTick) return;
        stop();
        setText('');
      }),
    [stop],
  );
  return (
    <View style={styles.field} testID="record-search-field">
      <TextInput
        style={styles.input}
        value={text}
        onChangeText={(words) => {
          setText(words);
          stop();
          timer.current = setTimeout(() => say(words), SEARCH_WRITE_DELAY_MS);
        }}
        onSubmitEditing={() => say(text)}
        // The field stands where the pet's name was: a link's visit still says whose record it is.
        placeholder={typing ? searchPlaceholderOf(SEARCH_READS_NOTES) : searchLabelOf(petName)}
        placeholderTextColor={theme.colorTextTertiary}
        accessibilityLabel={searchLabelOf(petName)}
        autoFocus={typing}
        autoCorrect={false}
        autoCapitalize="none"
        returnKeyType="search"
        clearButtonMode="while-editing"
        testID="record-search-input"
      />
      <TouchableOpacity
        style={styles.cancel}
        onPress={() => {
          stop();
          onCancel();
          Keyboard.dismiss();
          const scope = useHistoryScopeStore.getState();
          scope.setFilter(petId, ALL_TYPES);
          scope.setWindow(petId, ALL_TIME);
          scope.closeSearch(petId);
        }}
        activeOpacity={0.7}
        accessibilityRole="button"
        accessibilityHint="Clears the search, the filter and the date range"
        testID="record-search-cancel"
      >
        <ThemedText style={styles.cancelText}>{SEARCH_CANCEL_LABEL}</ThemedText>
      </TouchableOpacity>
    </View>
  );
}

/** The type and date range pills, where the icons stand when no search is open. They count the
 *  record on screen, by History's own rules (`pinnedRowViewOf`). */
export function SearchPills({ pet, data }: { pet: Pet; data: RecordPageData }) {
  const filter = useHistoryScopeStore((s) => s.filter);
  return filter.kind === 'entries' ? <SourceBar filter={filter} data={data} /> : <Pills pet={pet} data={data} filter={filter} />;
}

function Pills({ pet, data, filter }: { pet: Pet; data: RecordPageData; filter: HistoryFilter }) {
  const windowKey = useHistoryScopeStore((s) => s.window);
  const search = useHistoryScopeStore(effectiveSearch);
  const readingOff = usePhotoReadingOff();
  const stacked = useWindowDimensions().fontScale >= STACK_FONT_SCALE;

  const [record, setRecord] = useState<PinnedRecordData | null>(null);
  const [failed, setFailed] = useState(false);
  const [asked, setAsked] = useState(0);
  useEffect(() => {
    let live = true;
    findFactsOf(pet, data).then(
      (answer) => {
        if (!live) return;
        setRecord(answer);
        setFailed(false);
      },
      (e: unknown) => {
        console.error('[record] the sheets’ read failed:', e);
        if (!live) return;
        setRecord(null);
        setFailed(true);
      },
    );
    return () => {
      live = false;
    };
  }, [pet, data, asked]);

  const { species } = pet;
  const row = useMemo(
    () => pinnedRowViewOf({ record, filter, window: windowKey, search, lookLive: lookCardLive({ species }), readingOff, today: data.today }),
    [record, filter, windowKey, search, species, readingOff, data.today],
  );
  const notice = (text: string) => (failed ? { text, actionLabel: RECORD_RETRY, onAction: () => setAsked((n) => n + 1) } : null);
  const petName = pet.name.trim() || 'your pet';
  // The keyboard goes before a sheet opens under it.
  return (
    <View style={[styles.pills, stacked && styles.pillsStacked]} testID="record-search-pills">
      <View style={styles.typePill} onTouchStart={Keyboard.dismiss}>
        <TypeSheet petId={pet.id} filter={filter} rows={row.typeRows} pill={row.typePill} caption={row.typeCaption} notice={notice(typeSheetFailedOf(petName))} pillWraps={stacked} />
      </View>
      <View style={stacked ? styles.windowPillStacked : styles.windowPill} onTouchStart={Keyboard.dismiss}>
        <WindowSheet petId={pet.id} current={row.currentWindow} rows={row.windowRows} pill={row.windowPill} caption={row.windowCaption} notice={notice(windowSheetFailedOf(petName))} pillWraps={stacked} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  button: { width: theme.hitTarget, height: theme.hitTarget, alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  // As the pet's own name is set, which this stands in for.
  whose: { flex: 1, minWidth: 0, fontSize: theme.textXL, fontWeight: theme.weightMedium, color: theme.colorTextPrimary },
  field: { flex: 1, flexDirection: 'row', alignItems: 'center' },
  input: {
    flex: 1,
    minWidth: 0,
    minHeight: theme.hitTarget,
    paddingHorizontal: theme.space1_5,
    borderRadius: theme.radiusSmall,
    backgroundColor: theme.colorSurfaceSubtle,
    fontFamily: theme.fontBody,
    fontSize: theme.textMD,
    color: theme.colorTextPrimary,
  },
  // At the floor by its box, with no slop, so it shares none with the field (C-5).
  cancel: { minHeight: theme.hitTarget, minWidth: theme.hitTarget, justifyContent: 'center', alignItems: 'center', paddingLeft: theme.space1_5 },
  cancelText: { fontSize: theme.textMD, fontWeight: theme.weightMedium, color: colorRoles.action.onLight },
  // The pills reach past themselves above and below: the header and the chart stand clear of it.
  pills: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space0_5,
    minHeight: theme.hitTarget,
    paddingHorizontal: theme.space2,
    paddingTop: SCOPE_PILL_HIT_SLOP.top,
    paddingBottom: SCOPE_PILL_HIT_SLOP.bottom,
  },
  pillsStacked: { flexWrap: 'wrap', rowGap: SCOPE_PILL_HIT_SLOP.top + SCOPE_PILL_HIT_SLOP.bottom },
  // The type gives way on a narrow phone. The date never does: cut, it reads as another date.
  typePill: { flexShrink: 1, minWidth: 0 },
  windowPill: { flexShrink: 0 },
  windowPillStacked: { maxWidth: '100%' },
});
