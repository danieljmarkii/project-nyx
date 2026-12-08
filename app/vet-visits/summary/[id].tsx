import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react';
import { Alert, ScrollView, StyleSheet, View, type HostInstance } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';
import { theme } from '../../../constants/theme';
import { Header } from '../../../components/ui';
import { PrimaryButton } from '../../../components/ui/PrimaryButton';
import { ThemedText } from '../../../components/ui/ThemedText';
import { Tick } from '../../../components/surfaces/waits/Tick';
import { SummaryView, type OpenedLine } from '../../../components/visitSummary/SummaryView';
import { useAllowlistFlag } from '../../../hooks/useAppConfig';
import { useIsOnline } from '../../../hooks/useIsOnline';
import { useLiveRegionAnnouncement } from '../../../hooks/useLiveRegionAnnouncement';
import { focusAccessibility } from '../../../lib/a11yFocus';
import { destructiveConfirm } from '../../../lib/haptics';
import { formatVisitDate, readVetVisitDetail, type VetVisitDetail } from '../../../lib/vetVisits';
import {
  callSummarizeVisit,
  deleteVisitSummary,
  rowStateForRefusal,
  type DrawnSummary,
  type SendSet,
  type SummaryRefusal,
} from '../../../lib/visitSummary';
import { useAuthStore } from '../../../store/authStore';
import { useVisitSummaryStore } from '../../../store/visitSummaryStore';
import { sourceParams } from '../../../lib/visitSummarySource';
import {
  BACK_TO_VISIT,
  CARD_TRY_AGAIN,
  DELETE_CONFIRM,
  DELETE_CONFIRM_BODY,
  DELETE_CONFIRM_TITLE,
  DELETE_FAILED,
  FAILED_BODY,
  FAILED_FILE,
  FAILED_FOOT,
  FAILED_OFFLINE,
  FAILED_SOURCE_GONE,
  FAILED_TITLE,
  FAILED_TOO_MANY,
  READING,
  READING_FOOT,
  ROW_CAP_DETAIL,
  ROW_CAP_TITLE,
  ROW_NOT_ENTITLED_DETAIL,
  ROW_NOT_ENTITLED_TITLE,
  SUMMARY_DONE,
  SUMMARY_GONE,
  SUMMARY_LOAD_FAILED,
  SUMMARY_OFFLINE,
  summaryEyebrow,
} from '../../../constants/visitSummaryCopy';

// The summary screen (CUL-3026; round 6: C1 to C4, E2, E4, E9; spec §4.1 step 4, §4.2, §4.5).
//
// TWO WAYS IN. `mode=write` carries the send set the owner ticked and writes a summary, once,
// on arrival (C1, then C2 or E4); the request is a one-shot held in a ref (C-22), so a re-render
// never sends it twice. `mode=read` fetches the stored one. Neither keeps anything on the phone
// (§7.4).
//
// THE FLAG IS READ HERE TOO (acceptance 7). A deep link with the flag off renders nothing and
// makes no request.
//
// FAILED IS NEVER HALF WRITTEN (E4). The server writes in one statement or not at all, and a
// failed update leaves the earlier summary in place. Try again re-sends the same send set.
// A refusal about the account (the cap, not entitled) is held for the visit's row (E7, E8).

type ScreenState =
  | { kind: 'reading' }
  | { kind: 'summary'; summary: DrawnSummary }
  | { kind: 'failed'; reason: SummaryRefusal | 'offline' | 'unknown' }
  | { kind: 'gone' };

function parseSend(p: { notes?: string; questions?: string; docs?: string }): SendSet {
  const ids = (p.docs ?? '').split(',').filter((s) => s.length > 0);
  return { notes: p.notes === '1', questions: p.questions === '1', document_ids: ids, fileTitles: [] };
}

export default function VisitSummaryScreen() {
  const flagOn = useAllowlistFlag('visit_summary');
  if (!flagOn) return null;
  return <VisitSummaryScreenOn />;
}

function VisitSummaryScreenOn() {
  const params = useLocalSearchParams<{ id: string; mode?: string; notes?: string; questions?: string; docs?: string }>();
  const visitId = typeof params.id === 'string' ? params.id : '';
  const writing = params.mode === 'write';
  const online = useIsOnline();
  const userId = useAuthStore((s) => s.user?.id ?? null);
  const [detail, setDetail] = useState<VetVisitDetail | null>(null);
  const [state, setState] = useState<ScreenState>({ kind: 'reading' });
  const [deleting, setDeleting] = useState(false);
  const sendRef = useRef<SendSet | null>(writing ? parseSend(params) : null);
  const startedRef = useRef(false);
  const failedTitleRef = useRef<HostInstance | null>(null);

  useEffect(() => {
    let live = true;
    readVetVisitDetail(visitId)
      .then((d) => { if (live) setDetail(d); })
      .catch(() => { /* the eyebrow falls back to no date; the summary still draws */ });
    return () => { live = false; };
  }, [visitId]);

  const run = useCallback(async () => {
    if (!online) {
      setState({ kind: 'failed', reason: 'offline' });
      return;
    }
    setState({ kind: 'reading' });
    const send = sendRef.current;
    const result = send ? await callSummarizeVisit('summarize', visitId, send) : await callSummarizeVisit('read', visitId);
    if (result.kind === 'summary') {
      // A written summary is now the stored one: Try again from here on reads, never re-writes.
      sendRef.current = null;
      setState({ kind: 'summary', summary: result.summary });
      return;
    }
    if (result.kind === 'none') {
      setState({ kind: 'gone' });
      return;
    }
    if (result.kind === 'refused') {
      const hold = rowStateForRefusal(result.reason);
      if (userId && (hold === 'cap' || hold === 'not_entitled')) {
        useVisitSummaryStore.getState().hold(userId, visitId, hold);
      }
      setState({ kind: 'failed', reason: result.reason });
      return;
    }
    setState({ kind: 'failed', reason: 'unknown' });
  }, [online, visitId, userId]);

  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;
    void run();
  }, [run]);

  const reading = state.kind === 'reading';
  // C1's live region, paired for iOS (build rule 5).
  useLiveRegionAnnouncement(reading ? READING : null);
  useEffect(() => {
    if (state.kind === 'failed') focusAccessibility(failedTitleRef.current);
  }, [state.kind]);

  const back = () => router.back();
  const date = detail ? formatVisitDate(detail.visit.visited_at.slice(0, 10)) : '';
  const vet = detail?.visit.vet_name?.trim() || null;

  function openLine(line: OpenedLine) {
    router.push({ pathname: '/vet-visits/summary/source', params: sourceParams(visitId, line, false) });
  }

  function confirmDelete() {
    if (!detail) return;
    Alert.alert(DELETE_CONFIRM_TITLE, DELETE_CONFIRM_BODY, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: DELETE_CONFIRM,
        style: 'destructive',
        onPress: () => {
          destructiveConfirm();
          void (async () => {
            setDeleting(true);
            const r = await deleteVisitSummary(visitId, detail.visit.pet_id);
            setDeleting(false);
            if (r === 'deleted') router.back();
            else Alert.alert(DELETE_FAILED);
          })();
        },
      },
    ]);
  }

  return (
    <SafeAreaView style={styles.container} edges={['top', 'left', 'right']}>
      <Header
        leading="back"
        onLeadingPress={back}
        right={state.kind === 'summary' ? (
          <PrimaryButton label={SUMMARY_DONE} variant="plain" onPress={back} testID="summary-done" />
        ) : undefined}
      />
      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        {date ? <ThemedText variant="label" style={styles.eyebrow}>{summaryEyebrow(date, vet)}</ThemedText> : null}

        {reading ? (
          <View
            style={styles.reading}
            accessibilityLiveRegion="polite"
            accessible
            accessibilityLabel={READING}
            testID="summary-reading"
          >
            <ThemedText variant="heading" style={styles.title}>{READING}</ThemedText>
            <Tick working={reading} />
            <ThemedText variant="note" style={styles.muted}>{READING_FOOT}</ThemedText>
          </View>
        ) : null}

        {state.kind === 'summary' ? (
          <SummaryView summary={state.summary} onOpenLine={openLine} onDelete={confirmDelete} deleting={deleting} />
        ) : null}

        {state.kind === 'gone' ? (
          <ThemedText variant="body" style={styles.title} testID="summary-gone">{SUMMARY_GONE}</ThemedText>
        ) : null}

        {state.kind === 'failed' ? (
          <FailedState
            reason={state.reason}
            writing={writing}
            titleRef={failedTitleRef}
            onRetry={() => void run()}
            onBack={back}
          />
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

/** E4, and the refusals a tap can meet. Each says what happened and that the notes are untouched. */
export function failedCopy(reason: SummaryRefusal | 'offline' | 'unknown', writing: boolean): {
  title: string; body: string; foot: string | null; retry: boolean;
} {
  if (reason === 'offline') return { title: writing ? FAILED_TITLE : SUMMARY_LOAD_FAILED, body: writing ? FAILED_OFFLINE : SUMMARY_OFFLINE, foot: null, retry: true };
  if (reason === 'cap_reached') return { title: ROW_CAP_TITLE, body: ROW_CAP_DETAIL, foot: null, retry: false };
  if (reason === 'not_entitled') return { title: ROW_NOT_ENTITLED_TITLE, body: ROW_NOT_ENTITLED_DETAIL, foot: null, retry: false };
  if (!writing) return { title: SUMMARY_LOAD_FAILED, body: FAILED_BODY, foot: null, retry: true };
  if (reason === 'source_gone') return { title: FAILED_TITLE, body: FAILED_SOURCE_GONE, foot: FAILED_FOOT, retry: false };
  if (reason === 'file_unsupported' || reason === 'file_unreadable') return { title: FAILED_TITLE, body: FAILED_FILE, foot: FAILED_FOOT, retry: false };
  if (reason === 'file_limit') return { title: FAILED_TITLE, body: FAILED_TOO_MANY, foot: FAILED_FOOT, retry: false };
  return { title: FAILED_TITLE, body: FAILED_BODY, foot: FAILED_FOOT, retry: true };
}

function FailedState({ reason, writing, titleRef, onRetry, onBack }: {
  reason: SummaryRefusal | 'offline' | 'unknown';
  writing: boolean;
  titleRef: MutableRefObject<HostInstance | null>;
  onRetry: () => void;
  onBack: () => void;
}) {
  const copy = failedCopy(reason, writing);
  return (
    <View style={styles.failed} testID={`summary-failed-${reason}`}>
      <View ref={titleRef} accessible accessibilityRole="header">
        <ThemedText variant="heading" style={styles.title}>{copy.title}</ThemedText>
      </View>
      <ThemedText variant="body" style={styles.muted}>{copy.body}</ThemedText>
      {copy.retry ? <PrimaryButton label={CARD_TRY_AGAIN} onPress={onRetry} testID="summary-retry" /> : null}
      <PrimaryButton label={BACK_TO_VISIT} variant="plain" onPress={onBack} testID="summary-back" />
      {copy.foot ? <ThemedText variant="note" style={styles.muted}>{copy.foot}</ThemedText> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: theme.colorNeutralLight,
  },
  scroll: {
    paddingHorizontal: theme.space3,
    paddingBottom: theme.space5,
    gap: theme.space2,
  },
  eyebrow: {
    color: theme.colorTextSecondary,
  },
  reading: {
    gap: theme.space2,
    paddingTop: theme.space3,
  },
  failed: {
    gap: theme.space1_5,
    paddingTop: theme.space3,
  },
  title: {
    color: theme.colorTextPrimary,
  },
  muted: {
    color: theme.colorTextSecondary,
  },
});
