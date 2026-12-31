// The cards at the head of a view (CUL-3330; docs/nyx-record-requirements.md §2.5): one across
// the page, or a row that scrolls sideways. At the largest text sizes they stack, so no words
// are cut to a card's width.
//
// A CARD WITH NOTHING TO SHOW IS ABSENT, and a card that could not be read is not one of those:
// it is said, with a way to ask again, and what it last said stays up meanwhile (C-12).
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import { router } from 'expo-router';
import { theme } from '../../constants/theme';
import { useColumnWidth } from '../../hooks/useLayoutClass';
import { cardsFor, readCards, type CardKey, type CardModels } from '../../lib/recordCards';
import type { RecordPageData } from '../../lib/recordPageReads';
import { viewTallyOf } from '../../lib/recordCounts';
import type { RecordView } from '../../lib/recordViews';
import { resolveRecordPetName, usePetStore } from '../../store/petStore';
import { TrialSoFarCard } from '../dashboard/TrialSoFarCard';
import { STACK_FONT_SCALE } from '../ui/IdentityRow';
import { Skeleton } from '../ui/Skeleton';
import { LastGivenCard } from './LastGivenCard';
import { NotFinishedCard } from './NotFinishedCard';
import { CARD_INSET } from './RecordCard';
import { FailedLine } from './RecordStates';
import { TimeOfDayCard } from './TimeOfDayCard';
import { TimeSinceFoodCard } from './TimeSinceFoodCard';
import { TopFoodsCard } from './TopFoodsCard';

const CARD_W = 282;
/** How much of the next card shows at the narrowest width, so the scroll is plain. */
const PEEK = theme.space4;
const WAITING_H = 150;

interface Answer {
  view: string;
  models: CardModels;
  failed: readonly CardKey[];
}

function useCards(view: RecordView, data: RecordPageData) {
  const keys = useMemo(() => cardsFor(view, data), [view, data]);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const asked = useRef(0);
  const read = useCallback(async () => {
    const id = ++asked.current;
    const { models, failed } = await readCards(keys, view, data);
    if (asked.current !== id) return;
    // What a card said before a failed re-read is kept; a key that has left the view is not.
    setAnswer((was) => {
      const kept: CardModels = was?.view === view.key ? Object.fromEntries(failed.map((k) => [k, was.models[k]])) : {};
      return { view: view.key, models: { ...kept, ...models }, failed };
    });
  }, [keys, view, data]);
  useEffect(() => {
    void read();
    return () => {
      asked.current += 1;
    };
  }, [read]);
  return { keys, answer: answer?.view === view.key ? answer : null, retry: read };
}

export function ViewCards({ view, data }: { view: RecordView; data: RecordPageData }) {
  const { keys, answer, retry } = useCards(view, data);
  const column = useColumnWidth();
  const { fontScale } = useWindowDimensions();
  const pets = usePetStore((s) => s.pets);
  if (keys.length === 0) return null;
  const across = column - theme.space2 * 2;
  if (answer === null) {
    return (
      <View style={styles.stack} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" testID="record-cards-waiting">
        <Skeleton height={WAITING_H} radius={theme.radiusMedium} />
      </View>
    );
  }
  const { models, failed } = answer;
  const { today, facts } = data;
  const has = (key: CardKey) => keys.includes(key) && models[key] != null;
  const shown = keys.filter(has);
  const stacked = shown.length < 2 || fontScale >= STACK_FONT_SCALE;
  const width = stacked ? across : Math.min(CARD_W, across - PEEK);
  const draw: Record<CardKey, () => ReactNode> = {
    timeOfDay: () => <TimeOfDayCard model={models.timeOfDay!} view={view} start={facts.firsts.record ?? facts.range.fromDay} today={today} width={width - CARD_INSET} />,
    timing: () => <TimeSinceFoodCard model={models.timing!} view={view} petName={resolveRecordPetName(pets, data.petId)} entries={viewTallyOf(facts.days, facts.range, view).count ?? 0} />,
    foods: () => <TopFoodsCard model={models.foods!} today={today} />,
    notFinished: () => <NotFinishedCard model={models.notFinished!} today={today} />,
    lastGiven: () => <LastGivenCard medicines={models.lastGiven!} view={view} today={today} />,
    trial: () => <TrialSoFarCard model={models.trial!} onPress={() => router.push('/insights/trial')} />,
  };
  const cards = shown.map((key) => <View key={key} style={stacked ? undefined : { width }}>{draw[key]()}</View>);
  return (
    <View testID="record-cards">
      {cards.length === 0 ? null : stacked ? (
        <View style={styles.stack}>{cards}</View>
      ) : (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row}>{cards}</ScrollView>
      )}
      {failed.length > 0 ? <FailedLine text="Couldn't load everything here. The newest entries may be missing." onRetry={() => void retry()} testID="record-cards-failed" /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  // The gap clears the trial card's own hit area (C-5).
  stack: { gap: theme.space1_5, paddingHorizontal: theme.space2, paddingVertical: theme.space1 },
  row: { gap: theme.space1_5, paddingHorizontal: theme.space2, paddingVertical: theme.space1 },
});
