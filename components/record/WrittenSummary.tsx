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
import { Animated, ScrollView, StyleSheet, TouchableOpacity, View, type LayoutChangeEvent, type ScrollViewInstance } from 'react-native';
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
import { useHeldReading, useRecordReading } from '../../hooks/useRecordReading';
import { useKeepSummary, useWrittenByAi } from '../../hooks/useRecordSummary';
import { recordDay } from '../../lib/recordDates';
import { isCauseLine, textOf, type Drawn, type DrawnSeg } from '../../lib/recordSummary';
import type { RecordView } from '../../lib/recordViews';
import { toLocalDayKey } from '../../lib/utils';
import { useAuthStore } from '../../store/authStore';
import { resolveRecordPetName, usePetStore } from '../../store/petStore';
import { saveRecordReading } from '../../store/recordReadingStore';
import { useRecordSummaryStore } from '../../store/recordSummaryStore';
import { useRecordWarningStore } from '../../store/recordWarningStore';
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

/** Nothing drawn, and the words still kept true: for a search, which takes the summary's place while
 *  the chart goes on drawing AI's notes and names (CUL-3586). */
export function SummaryKept({ petId }: { petId: string }) {
  const on = useAllowlistFlag('record_ai');
  if (!on) return null;
  return (
    <BesideWarning petId={petId}>
      <Kept petId={petId} />
    </BesideWarning>
  );
}

function Kept({ petId }: { petId: string }) {
  useKeepSummary(petId, useRecordReading(true).state === 'granted');
  return null;
}

function Summary({ petId, view }: Props) {
  const enough = useKeepSummary(petId, useRecordReading(true).state === 'granted');
  const tucked = useRecordSummaryStore((s) => s.tucked || s.noted);
  const below = useRecordSummaryStore((s) => s.below);
  const piece = usePiece(petId, enough);
  // Back on All, the words are put back on the page.
  const all = view.kind === 'all';
  const wasAll = useRef(all);
  useEffect(() => {
    if (all && !wasAll.current) useRecordSummaryStore.getState().look();
    wasAll.current = all;
  }, [all]);
  if (!all || piece === null || below === piece.name) return null;
  return (
    <Tuck key={piece.name} name={piece.name} away={tucked}>
      {piece.draw('above')}
    </Tuck>
  );
}

/**
 * The same words, at the head of the entries, for a phone with no room above the chart (§1). The
 * first part holds every sign and every meal left, so it is never cut or scrolled inside itself:
 * where it does not fit it moves here whole. `RecordList` mounts this under All, at today.
 */
export function SummaryBelow({ petId }: { petId: string }) {
  const below = useRecordSummaryStore((s) => s.below);
  // What stands here was offered above first, so there was enough on record.
  const piece = usePiece(petId, true);
  return piece !== null && below === piece.name ? <View testID="record-summary-below">{piece.draw('below')}</View> : null;
}

type Place = 'above' | 'below';

/** What there is to draw, by a name that is new for each summary; null for the plain page. */
function usePiece(petId: string, enough: boolean): { name: string; draw: (at: Place) => ReactNode } | null {
  const on = useAllowlistFlag('record_ai');
  const known = useRecordWarningStore((s) => s.knownFor === petId);
  const reading = useHeldReading(on);
  const drawn = useWrittenByAi(petId);
  const waiting = useRecordSummaryStore((s) => s.awaited && s.writing);
  if (!on || !known) return null;
  if (drawn !== null) return { name: `summary ${petId} ${drawn.asOfDay}`, draw: (at) => <Words petId={petId} drawn={drawn} at={at} /> };
  // Said once, after a yes: later ones are written behind the page and never announced.
  if (reading.state === 'granted') {
    return waiting ? { name: 'waiting', draw: () => <ThemedText style={styles.writing} testID="record-summary-writing">{RECORD_READING_WRITING}</ThemedText> } : null;
  }
  // An owner who said no to AI reading has said no to this.
  const asks = reading.state === 'ask' || (reading.state === 'boundary' && !reading.asked);
  return asks && enough ? { name: 'ask', draw: () => <Ask petId={petId} needsBoundary={reading.state === 'boundary'} /> } : null;
}

/** The least of the entries that must stay in sight under it. */
const LEAST_ENTRIES = 100;

/** Out of the way once the entries are scrolled (§1), and back at the top. */
function Tuck({ name, away, children }: { name: string; away: boolean; children: ReactNode }) {
  const [height, setHeight] = useState<number | null>(null);
  const fitted = useRef(false);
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
  const measure = (e: LayoutChangeEvent) => {
    const tall = e.nativeEvent.layout.height;
    const { room, setBelow } = useRecordSummaryStore.getState();
    // Once, as it first stands: opening the rest is the owner's own, and never moves it.
    if (!fitted.current && room !== null && tall > room - LEAST_ENTRIES) {
      setBelow(name);
      return;
    }
    fitted.current = true;
    setHeight(tall);
  };
  // The entries' room is counted with what this takes of it.
  useEffect(() => {
    useRecordSummaryStore.getState().setAbove(away ? 0 : (height ?? 0));
    return () => useRecordSummaryStore.getState().setAbove(0);
  }, [away, height]);
  return (
    <Animated.View
      style={[styles.tuck, height === null ? styles.unmeasured : { height: Animated.multiply(open, height), opacity: open }]}
      pointerEvents={away ? 'none' : 'auto'}
      accessibilityElementsHidden={away}
      importantForAccessibility={away ? 'no-hide-descendants' : 'auto'}
      testID="record-summary-tuck"
    >
      <View style={styles.inTuck} onLayout={measure}>{children}</View>
    </Animated.View>
  );
}

/** The most of the rest shown at once above the chart, before it scrolls. */
const REST_MOST = 160;
/** A first part longer than this is set one size down. */
const LONG = 120;

const joined = (lines: readonly DrawnSeg[][]): DrawnSeg[] => lines.flatMap((line, i) => (i === 0 ? line : [{ t: ' ' }, ...line]));

function Words({ petId, drawn, at }: { petId: string; drawn: Drawn; at: Place }) {
  const [open, setOpen] = useState(false);
  const rest = useRef<ScrollViewInstance>(null);
  const line = joined(drawn.summary);
  const date = recordDay(drawn.asOfDay, toLocalDayKey(new Date())) ?? drawn.asOfDay;
  const part = (l: readonly DrawnSeg[], i: number) => (
    <View key={i} style={styles.more}>
      <SummaryText petId={petId} line={l} size="note" />
    </View>
  );
  // Kept out of the scroller: a food can't be read there with what it doesn't show out of sight.
  const last = drawn.more.length - 1;
  const cause = last >= 0 && isCauseLine(drawn.more[last]);
  const more = (cause ? drawn.more.slice(0, last) : drawn.more).map(part);
  return (
    <View style={styles.words} testID="record-summary">
      <ThemedText style={styles.head} accessibilityRole="header">{WRITTEN_BY_AI}</ThemedText>
      <SummaryText petId={petId} line={line} size={textOf(line).length > LONG ? 'note' : 'summary'} />
      {!open ? null : at === 'below' ? more : (
        <ScrollView ref={rest} style={styles.rest} onLayout={() => rest.current?.flashScrollIndicators()} nestedScrollEnabled persistentScrollbar testID="record-summary-rest">
          {more}
        </ScrollView>
      )}
      {open && cause ? part(drawn.more[last], last) : null}
      <View style={styles.foot}>
        <ThemedText style={styles.stamp}>{`Written ${date}`}</ThemedText>
        {drawn.more.length > 0 ? (
          <TouchableOpacity
            onPress={() => {
              if (!open) useRecordSummaryStore.getState().look();
              setOpen(!open);
            }}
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
function Ask({ petId, needsBoundary }: { petId: string; needsBoundary: boolean }) {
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
  // Not seen until it is known to fit.
  unmeasured: { height: 0, opacity: 0 },
  inTuck: { position: 'absolute', left: 0, right: 0, top: 0 },
  writing: { paddingHorizontal: theme.space2, paddingBottom: theme.space1, fontSize: theme.textSM, lineHeight: theme.lineHeightSM, color: theme.colorTextSecondary },
  words: { paddingHorizontal: theme.space2 },
  head: { fontSize: theme.textSM, lineHeight: theme.lineHeightSM, fontWeight: theme.weightSemibold, color: theme.colorTextSecondary },
  more: { marginTop: theme.space1 },
  rest: { maxHeight: REST_MOST },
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
