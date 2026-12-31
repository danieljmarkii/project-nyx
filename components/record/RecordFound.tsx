// Over and in place of the entries while a search, a filter or a date range is on
// (CUL-3331; docs/nyx-record-requirements.md §3): what was asked for, and what it says when it
// found nothing. Every word is History's (`countLineOf`, `searchInFilterMissOf`,
// `filterQuietStateOf`), so the two pages cannot describe one filter differently.
import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { colorRoles, theme } from '../../constants/theme';
import { SEARCH_ALL_TYPES_LABEL, filterLabelOf, searchInFilterMissOf } from '../../lib/historyControls';
import { countLineOf, firstDayFor, type HistoryCourse } from '../../lib/historyDays';
import { historyFactsFor } from '../../lib/historyQueries';
import { BOWL_LINE_LEAD, bowlLineText, countLineWindowOf, filterQuietStateOf, historyDatesFor, showsBowlLine, trialRangeOf } from '../../lib/historyScreen';
import { ALL_TIME } from '../../lib/historyWindows';
import type { RecordPageData } from '../../lib/recordPageReads';
import { hereWords, type FoundEntries, type RecordView } from '../../lib/recordViews';
import { useHistoryScopeStore } from '../../store/historyScopeStore';
import { CountLine } from '../historyV2/CountLine';
import { HISTORY_SEARCH_LOOKS, historyNoSearchMatchTitle } from '../historyV2/HistoryList';
import { EmptyState } from '../ui/EmptyState';
import { ThemedText } from '../ui/ThemedText';

function courseOf(data: RecordPageData, found: FoundEntries): HistoryCourse | null {
  const { filter } = found;
  return filter.kind === 'course' ? (data.courses.find((c) => c.key === filter.courseKey) ?? null) : null;
}

/** History's count line and its bowl line, over the date range. */
export function FoundHead({ data, view, found }: { data: RecordPageData; view: RecordView; found: FoundEntries }) {
  const { filter, search, resolved, windowFacts, range } = found;
  // What they are is on the bar above the chart (`SourceBar`).
  const named = filter.kind === 'entries';
  const line = useMemo(() => {
    const course = courseOf(data, found);
    const said = countLineOf({
      filter,
      filterLabel: filterLabelOf(filter, data.courses),
      search,
      window: countLineWindowOf(resolved, windowFacts),
      facts: historyFactsFor(data.facts, range),
      course: course ? { name: course.name, days: course.days } : null,
      trialRange: trialRangeOf(windowFacts),
      today: data.today,
      dates: historyDatesFor(data.today),
    });
    if (said.kind !== 'count') return said;
    const { line1, line2 } = said;
    // Under All symptoms that door is Patterns' own page, which is this one: a tap would come back
    // to the top of it without the search (CUL-3611). One symptom's opens a screen of its own.
    const doors = filter.kind === 'symptoms' ? said.doors.filter((d) => d.key !== 'symptom-compare') : said.doors;
    return { ...said, doors, line1: { ...line1, strong: hereWords(view, line1.strong) }, line2: line2 === null ? null : hereWords(view, line2) };
  }, [view, data, found, filter, search, resolved, windowFacts, range]);
  return (
    <View style={styles.head} testID="record-found-head">
      {/* *Noticed* is a view here, so History's link out to Patterns is not drawn (§0.2). */}
      {named || line.kind === 'noticed' ? null : <CountLine line={line} filter={filter} />}
      {showsBowlLine(filter, search)
        ? data.arrangements.map((bowl) => (
            <View key={bowl.id} style={styles.bowl} testID={`record-found-bowl-${bowl.id}`}>
              <View style={styles.bowlBar} />
              <ThemedText style={styles.bowlText}>
                <ThemedText style={styles.bowlLead}>{BOWL_LINE_LEAD}</ThemedText>
                {` · ${bowlLineText(bowl, data.today)}`}
              </ThemedText>
            </View>
          ))
        : null}
    </View>
  );
}

/** Nothing matched, said about what was looked at and never about the whole record. */
export function FoundNothing({ data, view, found }: { data: RecordPageData; view: RecordView; found: FoundEntries }) {
  const { filter, search, range, resolved } = found;
  const store = useHistoryScopeStore.getState;
  if (filter.kind === 'entries') return <EmptyState title="These entries aren't here now" body="They were removed or changed since the summary was written." testID="record-found-nothing" />;
  if (search !== null) {
    const miss = searchInFilterMissOf(filter, search, data.courses);
    // A date range is on: the words may well be outside it, so it is said, and it goes first.
    if (resolved.key.kind !== 'all') {
      return (
        <EmptyState
          title={`${miss?.title ?? historyNoSearchMatchTitle(search)} in this date range`}
          body={miss === null ? HISTORY_SEARCH_LOOKS : `The ${filterLabelOf(filter, data.courses)} filter and a date range are on, so this search looked only there.`}
          action={{ label: 'Search all time', onPress: () => void store().setWindow(data.petId, ALL_TIME) }}
          testID="record-found-nothing"
        />
      );
    }
    if (miss !== null) {
      return (
        <EmptyState
          title={miss.title}
          body={miss.body}
          action={{ label: SEARCH_ALL_TYPES_LABEL, onPress: () => void store().setFilter(data.petId, { kind: 'all' }) }}
          testID="record-found-nothing"
        />
      );
    }
    return <EmptyState title={historyNoSearchMatchTitle(search)} body={HISTORY_SEARCH_LOOKS} testID="record-found-nothing" />;
  }
  const course = courseOf(data, found);
  const everLogged =
    filter.kind === 'course' ? (course === null ? null : course.firstDoseDay !== null) : firstDayFor(data.facts.firsts, filter, null) !== null;
  const quiet = filterQuietStateOf({
    filter,
    everLogged,
    todayOnly: range.fromDay === data.today && range.toDay === data.today,
    courseName: course?.name ?? null,
    courseEnded: course !== null && !course.isActive,
  });
  // "When you log one" and "every one logged" both say what this phone lacks was never logged.
  const said = view.behind ? { title: hereWords(view, quiet.title), body: 'Anything logged that reaches this phone shows up here.' } : quiet;
  return <EmptyState {...said} testID="record-found-nothing" />;
}

const BAR_W = 3;
const BAR_H = 14;

const styles = StyleSheet.create({
  head: { paddingTop: theme.space1 },
  bowl: { flexDirection: 'row', alignItems: 'center', gap: theme.space1, paddingHorizontal: theme.space2, paddingBottom: theme.space1 },
  bowlBar: { width: BAR_W, height: BAR_H, borderRadius: theme.radiusFull, backgroundColor: colorRoles.positive.fillOnLight },
  bowlText: { flex: 1, fontSize: theme.textSM, lineHeight: theme.lineHeightSM, color: theme.colorTextSecondary },
  bowlLead: { fontWeight: theme.weightSemibold, color: theme.colorTextPrimary },
});
