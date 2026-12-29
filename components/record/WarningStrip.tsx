// The Signal's safety finding, above everything (CUL-3333; docs/nyx-record-requirements.md §4;
// the drawing is docs/culprit-record-mockups.html round 3, `.wn`).
//
// Mounted outside the record's own read, so a record that cannot be read never hides it, and
// above the views and the search, so nothing the owner does on the page does either.
//
// ONE ANSWER WITH HOME. `useSignal` is Home's hook and does the reading, but each screen's copy
// of it holds its own state, and tabs stay mounted: Record could hold yesterday's empty Signal
// under a warning Home had just read. So the strip draws from the last row ANY surface read for
// the pet (`lastAnsweredSignal`), looked up again each time the tab is opened. The words are
// Home's row's (`lib/recordWarning.ts`).
//
// WHAT "KNOWN" TAKES. The written summary shows only beside warnings that are known: a Signal
// that was read, was built, has not run out (an expired one may be hiding a call that has since
// fallen due), and holds nothing the strip does not say, Home's vomiting-gap warning included.
// A warning already in hand is drawn whatever its age, as Home draws it.
//
// No haptic, and no motion: it is there or it is not.
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { ChevronRight } from 'lucide-react-native';
import { colorRoles, theme } from '../../constants/theme';
import { useGapWarning } from '../../hooks/useGapWarning';
import { useMinuteNow } from '../../hooks/useIncidentFloorFacts';
import { useSignal } from '../../hooks/useSignal';
import { leadingWarning, warningDoor, warningWords } from '../../lib/recordWarning';
import { isSignalCacheStale, lastAnsweredSignal, type SignalFinding } from '../../lib/signal';
import { foldIdentity } from '../../lib/signalFold';
import { rowReadsScreen } from '../../lib/signalHomeLine';
import { loadSignalRowScreen, type SignalRowScreen } from '../../lib/signalLead';
import { useHistoryScopeStore } from '../../store/historyScopeStore';
import { useRecordWarningStore } from '../../store/recordWarningStore';
import { useSyncStore } from '../../store/syncStore';
import { ThemedText } from '../ui/ThemedText';

export function WarningStrip({ petId }: { petId: string }) {
  // Its reads land in `lastAnsweredSignal`, and each re-renders this.
  useSignal();
  const [, setOpened] = useState(0);
  useFocusEffect(useCallback(() => setOpened((n) => n + 1), []));
  const nowMs = useMinuteNow();
  const row = lastAnsweredSignal(petId) ?? null;
  const { lead, unsaid } = leadingWarning(row?.findings ?? [], nowMs);
  const gap = useGapWarning(true);
  const gapClear = gap.answered && !gap.failed && gap.text === null;
  const known = row !== null && row.generatedAt !== null && !row.findingsUnreadable && !isSignalCacheStale(row, nowMs) && !unsaid && gapClear;

  const setKnown = useRecordWarningStore((s) => s.setKnown);
  useEffect(() => {
    setKnown(petId, known);
    return () => setKnown(petId, false);
  }, [petId, known, setKnown]);

  if (lead === null) return null;
  return <Warning finding={lead.finding} petId={petId} generatedAt={row?.generatedAt ?? null} nowMs={nowMs} />;
}

function Warning({ finding, petId, generatedAt, nowMs }: { finding: SignalFinding; petId: string; generatedAt: string | null; nowMs: number }) {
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
  const door = warningDoor(finding);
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

/** Draws its children only while this pet's warnings are known (§4, criterion 15). */
export function BesideWarning({ petId, children }: { petId: string; children: ReactNode }) {
  return useRecordWarningStore((s) => s.knownFor === petId) ? <>{children}</> : null;
}

const styles = StyleSheet.create({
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
  words: { flex: 1, minWidth: 0 },
  text: { fontSize: theme.textMD, lineHeight: theme.lineHeightBody, color: colorRoles.concern.textOnLight },
  claim: { fontWeight: theme.weightSemibold },
  small: { fontSize: theme.textSM, lineHeight: theme.lineHeightSM, color: colorRoles.concern.textOnLight },
});
