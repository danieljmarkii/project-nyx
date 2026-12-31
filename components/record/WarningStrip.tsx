// The Signal's safety findings, above everything (CUL-3333; docs/nyx-record-requirements.md §4;
// the drawing is docs/culprit-record-mockups.html round 3, `.wn`).
//
// Mounted outside the record's own read, so a record that cannot be read never hides it, and
// above the views and the search, so nothing the owner does on the page does either.
//
// ONE ANSWER WITH HOME. `useSignal` is Home's hook and does the reading, but each screen's copy
// of it holds its own state, and tabs stay mounted: Record could hold yesterday's empty Signal
// under a warning Home had just read. So the strip draws from the last row ANY surface read for
// the pet (`lastAnsweredSignal`), the moment it is read. The words are Home's row's (`lib/recordWarning.ts`).
//
// EVERY LIVE WARNING, most urgent first (PM, 2026-12-29, CUL-3473): each is its own box with its own
// door, and Home's gap warnings are last. One hidden behind another was on no part of the page.
//
// WHAT "KNOWN" TAKES. The written summary shows only beside warnings that are known: a Signal
// that was read, is the server's last word (`SignalInHand`, CUL-3528), was built, has not run out (an expired one may be hiding a call that has since
// fallen due), and holds nothing the strip does not say. Home's vomiting-gap warning keeps it away
// though the strip says it: this phone read it, so the server wrote without knowing of it.
// A warning already in hand is drawn whatever its age, as Home draws it.
//
// PART OF THE SIGNAL COULD NOT BE READ (PM, 2026-12-30, CUL-3610): what was lost may be a warning, so
// the strip says so in Home's sentence, last, under every warning that could be read. It is no
// warning of its own: no box, no colour of concern, and it opens nothing. A Signal never read at all
// has no row to be damaged, and says nothing here.
//
// THE PHONE'S OWN VOMITING CHECK DID NOT RUN (CUL-3642): the same line in the same place, on Home's
// rule, so not while a vomiting gap warning is in hand. When both are due both are drawn, in Home's
// order: each names a different thing that was not checked.
//
// No haptic, and no motion: it is there or it is not.
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, View, type ScrollViewInstance } from 'react-native';
import { ChevronDown, ChevronRight } from 'lucide-react-native';
import { colorRoles, theme } from '../../constants/theme';
import { useGapWarning } from '../../hooks/useGapWarning';
import { useMinuteNow } from '../../hooks/useIncidentFloorFacts';
import { useSignal } from '../../hooks/useSignal';
import { gapWarnings, liveWarnings, warningDoor, warningWords, type WarningDoor, type WarningWords } from '../../lib/recordWarning';
import { isSignalCacheStale, lastAnsweredSignal, onSignalAnswered, type SignalFinding } from '../../lib/signal';
import { foldIdentity } from '../../lib/signalFold';
import { rowReadsScreen } from '../../lib/signalHomeLine';
import { loadSignalRowScreen, type SignalRowScreen } from '../../lib/signalLead';
import { gapReadFailedCopy, signalUnreadCopy } from '../../lib/signalUnread';
import { useHistoryScopeStore } from '../../store/historyScopeStore';
import { resolveRecordPetName, usePetStore } from '../../store/petStore';
import { useRecordWarningStore } from '../../store/recordWarningStore';
import { useSyncStore } from '../../store/syncStore';
import { ThemedText } from '../ui/ThemedText';

/**
 * The strip where the page pins it: over everything, always on screen (§4).
 *
 * At the largest text, or with several warnings on a short phone, it can be taller than the page.
 * There it keeps to half the page and scrolls inside that, so its last words, which can be the ask
 * to call, are reached and the page under it still works. Other words, or another pet's, are read
 * from their first (`onWords`), and an arrow stays under the box until its end has been seen: a cut
 * that falls between two lines would otherwise read as everything there is. `onHeight` is told how
 * tall it all is, so the page can give the entries room under it.
 */
export function PinnedWarning({ petId, onHeight }: { petId: string; onHeight?: (height: number) => void }) {
  const box = useRef<ScrollViewInstance>(null);
  const seen = useRef({ y: 0, view: 0, content: 0 });
  const [more, setMore] = useState(false);
  const measure = (now: Partial<{ y: number; view: number; content: number }>) => {
    Object.assign(seen.current, now);
    const { y, view, content } = seen.current;
    setMore(view > 0 && content - view - y > 1);
  };
  const onWords = useCallback(() => {
    seen.current.y = 0;
    box.current?.scrollTo({ y: 0, animated: false });
    box.current?.flashScrollIndicators();
  }, []);
  return (
    <View style={styles.pinned}>
      <ScrollView
        ref={box}
        style={styles.box}
        alwaysBounceVertical={false}
        persistentScrollbar
        scrollEventThrottle={16}
        onLayout={(e) => measure({ view: e.nativeEvent.layout.height })}
        onContentSizeChange={(_w, content) => {
          measure({ content });
          onHeight?.(content);
        }}
        onScroll={(e) => measure({ y: e.nativeEvent.contentOffset.y })}
        testID="record-warning-box"
      >
        <WarningStrip petId={petId} onWords={onWords} />
      </ScrollView>
      {more ? (
        <View style={styles.more} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" testID="record-warning-more">
          <ChevronDown size={24} color={colorRoles.concern.textOnLight} strokeWidth={2} />
        </View>
      ) : null}
    </View>
  );
}

export function WarningStrip({ petId, onWords }: { petId: string; onWords?: () => void }) {
  // This tab's own reads and rebuilds; what they answer lands in the row below, as Home's do.
  useSignal();
  const nowMs = useMinuteNow();
  const inHand = useSyncExternalStore(onSignalAnswered, () => lastAnsweredSignal(petId));
  const row = inHand?.row ?? null;
  const { said, unsaid } = liveWarnings(row?.findings ?? [], nowMs);
  const gap = useGapWarning(true);
  const gapClear = gap.answered && !gap.failed && gap.text === null;
  const known = row !== null && inHand?.lastWord === true && row.generatedAt !== null && !row.findingsUnreadable && !isSignalCacheStale(row, nowMs) && !unsaid && gapClear;

  const setKnown = useRecordWarningStore((s) => s.setKnown);
  useEffect(() => {
    setKnown(petId, known);
    return () => setKnown(petId, false);
  }, [petId, known, setKnown]);

  const gaps = gapWarnings(gap.text, row?.findings ?? []);
  const gapUnread = gap.failed && !gaps.some((g) => g.sign === 'vomit');
  const petName = usePetStore((s) => resolveRecordPetName(s.pets, petId));
  const generatedAt = row?.generatedAt ?? null;
  return (
    <>
      {said.map(({ finding, rank }, i) => {
        const id = foldIdentity(finding);
        // Two findings about one thing would share a key, and one would not be drawn.
        const key = said.findIndex((s) => foldIdentity(s.finding) === id) === i ? id : `${id}#${rank}#${i}`;
        return <Warning key={key} finding={finding} petId={petId} generatedAt={generatedAt} nowMs={nowMs} onWords={onWords} />;
      })}
      {gaps.map(({ sign, words, door }) => (
        <WarningRow key={`gap ${sign}`} words={words} door={door} petId={petId} onWords={onWords} />
      ))}
      {gapUnread ? <UnreadLine text={gapReadFailedCopy(petName)} petId={petId} onWords={onWords} testID="record-gap-unread" /> : null}
      {row?.findingsUnreadable ? <UnreadLine text={signalUnreadCopy(petName)} petId={petId} onWords={onWords} testID="record-signal-unread" /> : null}
    </>
  );
}

function Warning({ finding, petId, generatedAt, nowMs, onWords }: { finding: SignalFinding; petId: string; generatedAt: string | null; nowMs: number; onWords?: () => void }) {
  // The finding's own screen, on Home's row's terms: re-read on a log, a sync or a rebuild, and
  // keyed to the finding it answers, so one finding's count is never said of another.
  const [answer, setAnswer] = useState<{ key: string; screen: SignalRowScreen } | null>(null);
  const reads = rowReadsScreen(finding);
  const key = `${petId}|${foldIdentity(finding)}|${generatedAt ?? ''}`;
  const hydrationTick = useSyncStore((s) => s.hydrationTick);
  const signalTick = useSyncStore((s) => s.signalTick);
  useEffect(() => {
    if (!reads) return;
    let cancelled = false;
    // Never rejects: a failed read answers `unanswered`, and is logged there.
    void loadSignalRowScreen(petId, finding).then((screen) => {
      if (!cancelled) setAnswer({ key, screen });
    });
    return () => {
      cancelled = true;
    };
    // `key` names the finding; its object is new on every read of the same one.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reads, key, hydrationTick, signalTick]);

  const words = warningWords(finding, answer?.key === key ? answer.screen : null, nowMs);
  if (words === null) return null;
  return <WarningRow words={words} door={warningDoor(finding)} petId={petId} onWords={onWords} />;
}

function WarningRow({ words, door, petId, onWords }: { words: WarningWords; door: WarningDoor; petId: string; onWords?: () => void }) {
  const { spoken } = words;
  useEffect(() => {
    onWords?.();
  }, [petId, spoken, onWords]);
  return (
    <Pressable
      onPress={() => useHistoryScopeStore.getState().applyDoor(petId, door.request)}
      style={styles.strip}
      accessibilityRole="button"
      accessibilityLabel={words.spoken}
      accessibilityHint={door.hint}
      testID="record-warning"
    >
      <View style={styles.rail} />
      <View style={styles.words}>
        {words.above.map((line) => <ThemedText key={line} style={styles.small}>{line}</ThemedText>)}
        <ThemedText style={styles.text} testID="record-warning-text">
          <ThemedText style={styles.claim}>{words.rest.length > 0 ? `${words.headline}.` : words.headline}</ThemedText>
          {words.rest.map((s) => ` ${s}`).join('')}
        </ThemedText>
        {words.below.map((line) => <ThemedText key={line} style={styles.small}>{line}</ThemedText>)}
      </View>
      <ChevronRight size={18} color={colorRoles.concern.textOnLight} strokeWidth={2} />
    </Pressable>
  );
}

function UnreadLine({ text, petId, onWords, testID }: { text: string; petId: string; onWords?: () => void; testID: 'record-gap-unread' | 'record-signal-unread' }) {
  useEffect(() => {
    onWords?.();
  }, [petId, text, onWords]);
  return (
    <View style={styles.unread} testID={testID}>
      <View style={[styles.rail, styles.railNeutral]} />
      <ThemedText style={styles.unreadText} accessibilityRole="text">{text}</ThemedText>
    </View>
  );
}

/** Draws its children only while this pet's warnings are known (§4, criterion 15). */
export function BesideWarning({ petId, children }: { petId: string; children: ReactNode }) {
  return useRecordWarningStore((s) => s.knownFor === petId) ? <>{children}</> : null;
}

const styles = StyleSheet.create({
  pinned: { flexShrink: 0, maxHeight: '50%' },
  box: { flexGrow: 0, flexShrink: 1 },
  more: { alignItems: 'center', flexShrink: 0 },
  strip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space1_5,
    minHeight: theme.hitTarget,
    marginHorizontal: theme.space2,
    marginBottom: theme.space1,
    paddingVertical: theme.space1_5,
    paddingLeft: theme.space1,
    paddingRight: theme.space1_5,
    borderRadius: theme.radiusSmall,
    backgroundColor: colorRoles.concern.wash,
  },
  rail: { alignSelf: 'stretch', width: theme.railWidth, borderRadius: theme.radiusFull, backgroundColor: colorRoles.concern.glyphOnLight },
  railNeutral: { backgroundColor: theme.colorBorder },
  // The strip's own insets without its box, so the line's words stand under a warning's.
  unread: {
    flexDirection: 'row',
    gap: theme.space1_5,
    marginHorizontal: theme.space2,
    marginBottom: theme.space1,
    paddingLeft: theme.space1,
    paddingRight: theme.space1_5,
  },
  unreadText: { flex: 1, minWidth: 0, fontSize: theme.textSM, lineHeight: theme.lineHeightSM, color: theme.colorTextSecondary },
  words: { flex: 1, minWidth: 0 },
  text: { fontSize: theme.textMD, lineHeight: theme.lineHeightBody, color: colorRoles.concern.textOnLight },
  claim: { fontWeight: theme.weightSemibold },
  small: { fontSize: theme.textSM, lineHeight: theme.lineHeightSM, color: colorRoles.concern.textOnLight },
});
