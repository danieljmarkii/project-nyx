// What AI wrote, with `record_ai` on (CUL-3339; docs/nyx-record-requirements.md §6): a short
// summary in serif, headed and dated, or the one quiet card that asks for permission.
//
// NOTHING IS MOUNTED WITH THE FLAG OFF: no read, no request, no word (§9 criterion 21). With it on
// it mounts only beside warnings that are known (§4, criterion 15). What it may say is decided in
// `hooks/useRecordSummary.ts`, which the chapters' names and the chart's notes ask too.
//
// A FAILURE HAS NO WORDS (§6.1 rule 8): no summary is the plain page, never an error or an apology.
//
// No haptic: a refused meal and a rising count are said here.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Animated, ScrollView, StyleSheet, TouchableOpacity, View } from 'react-native';
import { router } from 'expo-router';
import {
  CONSENT_WRITE_FAILED,
  RECORD_READING_CARD_NO,
  RECORD_READING_CARD_OPEN,
  RECORD_READING_CARD_TITLE,
  RECORD_READING_WRITING,
  WRITTEN_BY_AI,
  consentPetName,
  recordReadingCardBody,
} from '../../constants/aiConsentCopy';
import { colorRoles, theme } from '../../constants/theme';
import { useAllowlistFlag } from '../../hooks/useAppConfig';
import { useWindowFrame } from '../../hooks/useLayoutClass';
import { useRecordReading } from '../../hooks/useRecordReading';
import { useKeepSummary, useWrittenByAi } from '../../hooks/useRecordSummary';
import { recordDay } from '../../lib/recordDates';
import type { Drawn, DrawnSeg } from '../../lib/recordSummary';
import type { RecordView } from '../../lib/recordViews';
import { toLocalDayKey } from '../../lib/utils';
import { useAuthStore } from '../../store/authStore';
import { resolveRecordPetName, usePetStore } from '../../store/petStore';
import { saveRecordReading } from '../../store/recordReadingStore';
import { useRecordSummaryStore } from '../../store/recordSummaryStore';
import { reducedMotionNow } from '../../store/reducedMotionStore';
import { Card } from '../ui/Card';
import { ThemedText } from '../ui/ThemedText';
import { RecordReadingSheet } from './RecordReadingSheet';
import { SummaryText } from './SummaryText';
import { BesideWarning } from './WarningStrip';

interface Props {
  petId: string;
  view: RecordView;
}

export function WrittenSummary(props: Props) {
  const on = useAllowlistFlag('record_ai');
  if (!on) return null;
  return (
    <BesideWarning petId={props.petId}>
      <Summary {...props} />
    </BesideWarning>
  );
}

function Summary({ petId, view }: Props) {
  const reading = useRecordReading(true);
  const { enough, writing } = useKeepSummary(petId, reading.state === 'granted');
  // Said once, after the yes: later ones are written behind the page and never announced.
  const [allowed, setAllowed] = useState(false);
  const drawn = useWrittenByAi(petId);
  const tucked = useRecordSummaryStore((s) => s.tucked);
  if (view.kind !== 'all') return null;
  if (drawn !== null) {
    return (
      <Tuck away={tucked}>
        <Words key={drawn.asOfDay} petId={petId} drawn={drawn} />
      </Tuck>
    );
  }
  if (allowed && writing) return <ThemedText style={styles.writing} testID="record-summary-writing">{RECORD_READING_WRITING}</ThemedText>;
  // An owner who said no to AI reading has said no to this.
  const asks = reading.state === 'ask' || (reading.state === 'boundary' && !reading.asked);
  return asks && enough ? (
    <Tuck away={tucked}>
      <Ask petId={petId} needsBoundary={reading.state === 'boundary'} onAllowed={() => setAllowed(true)} />
    </Tuck>
  ) : null;
}

/** Out of the way once the entries are scrolled (§1), and back at the top. */
function Tuck({ away, children }: { away: boolean; children: ReactNode }) {
  const [height, setHeight] = useState<number | null>(null);
  const [open] = useState(() => new Animated.Value(away ? 0 : 1));
  const first = useRef(true);
  useEffect(() => {
    const instant = first.current || reducedMotionNow();
    first.current = false;
    // A height, so not on the native side.
    const run = Animated.timing(open, { toValue: away ? 0 : 1, duration: instant ? 0 : theme.durationMedium, useNativeDriver: false });
    run.start();
    return () => run.stop();
  }, [away, open]);
  return (
    <Animated.View
      style={[styles.tuck, height === null ? (away ? styles.gone : null) : { height: Animated.multiply(open, height), opacity: open }]}
      pointerEvents={away ? 'none' : 'auto'}
      accessibilityElementsHidden={away}
      importantForAccessibility={away ? 'no-hide-descendants' : 'auto'}
      testID="record-summary-tuck"
    >
      <View style={height === null && !away ? null : styles.inTuck} onLayout={(e) => setHeight(e.nativeEvent.layout.height)}>
        {children}
      </View>
    </Animated.View>
  );
}

/** The most of the screen the words may take before they scroll: the chart stays in sight. */
const MOST_OF_SCREEN = 0.4;

const joined = (lines: readonly DrawnSeg[][]): DrawnSeg[] => lines.flatMap((line, i) => (i === 0 ? line : [{ t: ' ' }, ...line]));

function Words({ petId, drawn }: { petId: string; drawn: Drawn }) {
  const [open, setOpen] = useState(false);
  const { height } = useWindowFrame();
  const date = recordDay(drawn.asOfDay, toLocalDayKey(new Date())) ?? drawn.asOfDay;
  return (
    <View style={styles.words} testID="record-summary">
      <ThemedText style={styles.head} accessibilityRole="header">{WRITTEN_BY_AI}</ThemedText>
      <ScrollView style={{ maxHeight: height * MOST_OF_SCREEN }} bounces={false} nestedScrollEnabled>
        <SummaryText petId={petId} line={joined(drawn.summary)} size="summary" />
        {open ? drawn.more.map((line, i) => (
          <View key={i} style={styles.more}>
            <SummaryText petId={petId} line={line} size="note" />
          </View>
        )) : null}
      </ScrollView>
      <View style={styles.foot}>
        <ThemedText style={styles.stamp}>{`Written ${date}`}</ThemedText>
        {drawn.more.length > 0 ? (
          <TouchableOpacity
            onPress={() => setOpen((was) => !was)}
            style={styles.door}
            activeOpacity={0.7}
            accessibilityRole="button"
            accessibilityState={{ expanded: open }}
            testID="record-summary-more"
          >
            <ThemedText style={styles.doorText}>{open ? 'Show less' : 'Read the rest'}</ThemedText>
          </TouchableOpacity>
        ) : null}
      </View>
    </View>
  );
}

/** One quiet card. *Not now* is a no that is kept: Settings brings it back. */
function Ask({ petId, needsBoundary, onAllowed }: { petId: string; needsBoundary: boolean; onAllowed: () => void }) {
  const userId = useAuthStore((s) => s.user?.id ?? null);
  const pets = usePetStore((s) => s.pets);
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState<'yes' | 'no' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const answer = async (granted: boolean) => {
    if (userId === null || saving !== null) return;
    setSaving(granted ? 'yes' : 'no');
    setError(null);
    // On a yes or a no the card is gone with the store's change; only a failure is left to say.
    const saved = await saveRecordReading(userId, granted, 'backstop');
    setSaving(null);
    if (!saved) setError(CONSENT_WRITE_FAILED);
    else if (granted) onAllowed();
  };
  return (
    <Card style={styles.ask} testID="record-reading-card">
      <ThemedText style={styles.askTitle} accessibilityRole="header">{RECORD_READING_CARD_TITLE}</ThemedText>
      <ThemedText style={styles.askBody}>{recordReadingCardBody(resolveRecordPetName(pets, petId))}</ThemedText>
      {error !== null && !open ? <ThemedText style={styles.error} accessibilityRole="alert">{error}</ThemedText> : null}
      <View style={styles.askPair}>
        <TouchableOpacity
          // AI reading itself has never been asked: Settings asks for both, in order.
          onPress={() => (needsBoundary ? router.push('/settings/ai-reading') : setOpen(true))}
          style={styles.door}
          activeOpacity={0.7}
          accessibilityRole="button"
          testID="record-reading-open"
        >
          <ThemedText style={styles.doorText}>{RECORD_READING_CARD_OPEN}</ThemedText>
        </TouchableOpacity>
        <TouchableOpacity onPress={() => void answer(false)} style={styles.door} activeOpacity={0.7} accessibilityRole="button" testID="record-reading-not-now">
          <ThemedText style={[styles.doorText, styles.quiet]}>{RECORD_READING_CARD_NO}</ThemedText>
        </TouchableOpacity>
      </View>
      <RecordReadingSheet visible={open} petName={consentPetName(pets.map((p) => p.name))} saving={saving} error={error} onAnswer={(granted) => void answer(granted)} onClose={() => setOpen(false)} />
    </Card>
  );
}

const styles = StyleSheet.create({
  tuck: { overflow: 'hidden' },
  gone: { height: 0 },
  inTuck: { position: 'absolute', left: 0, right: 0, top: 0 },
  writing: { paddingHorizontal: theme.space2, paddingBottom: theme.space1, fontSize: theme.textSM, lineHeight: theme.lineHeightSM, color: theme.colorTextSecondary },
  words: { paddingHorizontal: theme.space2 },
  head: { fontSize: theme.textSM, lineHeight: theme.lineHeightSM, fontWeight: theme.weightSemibold, color: theme.colorTextSecondary },
  more: { marginTop: theme.space1 },
  foot: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: theme.space1, minHeight: theme.hitTarget },
  stamp: { flexShrink: 1, fontSize: theme.textSM, lineHeight: theme.lineHeightSM, color: theme.colorTextTertiary },
  door: { minHeight: theme.hitTarget, justifyContent: 'center' },
  doorText: { fontSize: theme.textMD, fontWeight: theme.weightMedium, color: colorRoles.action.onLight },
  quiet: { color: theme.colorTextSecondary },
  ask: { marginHorizontal: theme.space2, marginBottom: theme.space1, paddingHorizontal: theme.space2, paddingTop: theme.space2, paddingBottom: theme.space0_5 },
  askTitle: { fontSize: theme.textLG, lineHeight: theme.lineHeightLG, color: theme.colorTextPrimary },
  askBody: { marginTop: theme.space0_5, fontSize: theme.textMD, lineHeight: theme.lineHeightBody, color: theme.colorTextSecondary },
  askPair: { flexDirection: 'row', flexWrap: 'wrap', columnGap: theme.space3 },
  error: { marginTop: theme.space1, fontSize: theme.textSM, color: theme.colorDestructive },
});
