import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react';
import { Alert, ScrollView, StyleSheet, View, type HostInstance, type LayoutChangeEvent } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';
import { theme } from '../../../constants/theme';
import { Header } from '../../../components/ui';
import { PrimaryButton } from '../../../components/ui/PrimaryButton';
import { ThemedText } from '../../../components/ui/ThemedText';
import { Tick } from '../../../components/surfaces/waits/Tick';
import { SummaryHero, SummaryView, type OpenedLine } from '../../../components/visitSummary/SummaryView';
import { VisitProposals } from '../../../components/visitSummary/VisitProposals';
import { NightGround } from '../../../components/brand/NightGround';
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
import { requestNotesEdit, requestUpdate, stashLine, takeSend } from '../../../lib/visitSummaryHandoff';
import {
  BACK_TO_VISIT,
  CONSENT_CHANGED_BODY,
  CONSENT_CHANGED_TITLE,
  DELETE_UNAVAILABLE,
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
  FAILED_UPDATE_FOOT,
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
// failed update leaves the earlier summary in place, which its foot says (CUL-3027). Try again
// re-sends the same send set.
//
// UPDATE AT THE FOOT (C4, CUL-3027; §4.3): every summary offers it. It goes back to the visit,
// whose slot opens the Update sheet with the ticks this summary read; nothing is sent from here.
// A refusal about the account (the cap, not entitled) is held for the visit's row (E7, E8).

type ScreenState =
  | { kind: 'reading' }
  | { kind: 'summary'; summary: DrawnSummary }
  | { kind: 'failed'; reason: SummaryRefusal | 'offline' | 'unknown' }
  | { kind: 'gone' };

export default function VisitSummaryScreen() {
  const flagOn = useAllowlistFlag('visit_summary');
  if (!flagOn) return <FlagOffScreen />;
  return <VisitSummaryScreenOn />;
}

/** Flag off: a way back and nothing else, no request (acceptance 7). A link can still land here. */
export function FlagOffScreen() {
  return (
    <SafeAreaView style={styles.container} edges={['top', 'left', 'right']} testID="summary-flag-off">
      <Header leading="back" onLeadingPress={() => router.back()} />
    </SafeAreaView>
  );
}

function VisitSummaryScreenOn() {
  const params = useLocalSearchParams<{ id: string; mode?: string; h?: string }>();
  const visitId = typeof params.id === 'string' ? params.id : '';
  // The send set the sheet stashed, taken once (C-22). A write link with no stash behind it,
  // which is what any link from outside the app carries, sends nothing and reads instead (B1).
  // Taken in a ref on the first render only: a useState initialiser can run twice under
  // StrictMode, and the second take would find the stash already gone (privacy pass 2 residual).
  const sendTaken = useRef(false);
  const initialSendRef = useRef<{ send: SendSet; update: boolean } | null>(null);
  if (!sendTaken.current) {
    sendTaken.current = true;
    initialSendRef.current = params.mode === 'write' ? takeSend(params.h, visitId) : null;
  }
  const initialSend = initialSendRef.current?.send ?? null;
  const writing = initialSend !== null;
  const updating = initialSendRef.current?.update === true;
  const online = useIsOnline();
  const userId = useAuthStore((s) => s.user?.id ?? null);
  const [detail, setDetail] = useState<VetVisitDetail | null>(null);
  const [state, setState] = useState<ScreenState>({ kind: 'reading' });
  const [deleting, setDeleting] = useState(false);
  const sendRef = useRef<SendSet | null>(initialSend);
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
    // A write is marked in flight for the visit page until it settles, even after this screen is
    // left (CUL-3051): the page then reads it as being written and offers no second Summarize. It
    // is cleared after any refusal is held, so the page's re-read finds the hold.
    const token = send !== null && userId !== null ? useVisitSummaryStore.getState().beginWrite(userId, visitId) : null;
    try {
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
    } catch {
      setState({ kind: 'failed', reason: 'unknown' });
    } finally {
      if (token) useVisitSummaryStore.getState().endWrite(token);
    }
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
    // An arrival on this screen: skipped, never deferred, while a floor line may speak (CUL-3302).
    if (state.kind === 'failed') focusAccessibility(failedTitleRef.current, { whileFloorSpeaks: 'skip' });
  }, [state.kind]);

  const [heroBox, setHeroBox] = useState<{ width: number; height: number } | null>(null);
  const onHeroLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    if (!heroBox || heroBox.width !== width || heroBox.height !== height) setHeroBox({ width, height });
  };
  const back = () => router.back();
  const date = detail ? formatVisitDate(detail.visit.visited_at.slice(0, 10)) : '';
  const vet = detail?.visit.vet_name?.trim() || null;

  function openLine(line: OpenedLine) {
    router.push({ pathname: '/vet-visits/summary/source', params: { h: stashLine(visitId, line, false) } });
  }

  function confirmDelete() {
    // The pet the delete is keyed on comes from the phone's visit; without it, say so (never a
    // silent no-op, pm-feature-review residual).
    if (!detail) {
      Alert.alert(DELETE_UNAVAILABLE);
      return;
    }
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

  const eyebrow = date ? summaryEyebrow(date, vet) : null;

  // The night hero (round 6, C1, C2, E4: "VisitSummaryScreen · night hero + sheet") on
  // NightGround's shipped recipe, sized to its own laid out box; the summary's sections sit on
  // the light sheet below it.
  return (
    <SafeAreaView style={[styles.container, styles.night]} edges={['top', 'left', 'right']}>
      <Header
        night
        leading="back"
        onLeadingPress={back}
        right={state.kind === 'summary' ? (
          <PrimaryButton label={SUMMARY_DONE} variant="nightPlain" onPress={back} testID="summary-done" />
        ) : undefined}
      />
      <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
        <View style={styles.hero} onLayout={onHeroLayout}>
          {heroBox ? <NightGround width={heroBox.width} height={heroBox.height} maxStars={8} /> : null}
          {state.kind === 'summary' ? <SummaryHero summary={state.summary} eyebrow={eyebrow} /> : null}
          {state.kind !== 'summary' && eyebrow ? <ThemedText variant="label" style={styles.nightMuted}>{eyebrow}</ThemedText> : null}

          {reading ? (
            <View
              style={styles.reading}
              accessibilityLiveRegion="polite"
              accessible
              accessibilityLabel={READING}
              testID="summary-reading"
            >
              <ThemedText variant="heading" style={styles.nightTitle}>{READING}</ThemedText>
              <Tick working={reading} />
              <ThemedText variant="note" style={styles.nightMuted}>{READING_FOOT}</ThemedText>
            </View>
          ) : null}

          {state.kind === 'gone' ? (
            <ThemedText variant="body" style={styles.nightTitle} testID="summary-gone">{SUMMARY_GONE}</ThemedText>
          ) : null}

          {state.kind === 'failed' ? (
            <FailedState
              reason={state.reason}
              writing={writing}
              updating={updating}
              titleRef={failedTitleRef}
              onRetry={() => void run()}
              onBack={back}
            />
          ) : null}
        </View>

        {state.kind === 'summary' ? (
          <View style={styles.sheet}>
            <SummaryView
              summary={state.summary}
              onOpenLine={openLine}
              onDelete={confirmDelete}
              deleting={deleting}
              onAddNotes={() => {
                requestNotesEdit(visitId);
                back();
              }}
              onUpdate={() => {
                requestUpdate(visitId, state.summary.previous);
                back();
              }}
              proposals={<VisitProposals visitId={visitId} summary={state.summary} />}
            />
          </View>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

/** E4, and the refusals a tap can meet. Each says what happened and that the notes are untouched. */
export function failedCopy(reason: SummaryRefusal | 'offline' | 'unknown', writing: boolean, updating = false): {
  title: string; body: string; foot: string | null; retry: boolean;
} {
  const copy = failedCopyFor(reason, writing);
  // A failed update never touched the stored summary (§4.3): say the earlier one is still here.
  // Not on source_gone: a removed source the earlier summary read took that one with it
  // (rls-privacy-reviewer pass 1, residual 1).
  return updating && writing && copy.foot !== null && reason !== 'source_gone' ? { ...copy, foot: FAILED_UPDATE_FOOT } : copy;
}

function failedCopyFor(reason: SummaryRefusal | 'offline' | 'unknown', writing: boolean): {
  title: string; body: string; foot: string | null; retry: boolean;
} {
  if (reason === 'offline') return { title: writing ? FAILED_TITLE : SUMMARY_LOAD_FAILED, body: writing ? FAILED_OFFLINE : SUMMARY_OFFLINE, foot: null, retry: true };
  if (reason === 'cap_reached') return { title: ROW_CAP_TITLE, body: ROW_CAP_DETAIL, foot: null, retry: false };
  if (reason === 'not_entitled') return { title: ROW_NOT_ENTITLED_TITLE, body: ROW_NOT_ENTITLED_DETAIL, foot: null, retry: false };
  // The AI setting changed since the row checked it: Try again would refuse forever, so the owner
  // goes back to the row, which reads both answers again (pm-feature-review).
  if (reason === 'consent_needed') return { title: CONSENT_CHANGED_TITLE, body: CONSENT_CHANGED_BODY, foot: null, retry: false };
  if (!writing) return { title: SUMMARY_LOAD_FAILED, body: FAILED_BODY, foot: null, retry: true };
  if (reason === 'source_gone') return { title: FAILED_TITLE, body: FAILED_SOURCE_GONE, foot: FAILED_FOOT, retry: false };
  if (reason === 'file_unsupported' || reason === 'file_unreadable') return { title: FAILED_TITLE, body: FAILED_FILE, foot: FAILED_FOOT, retry: false };
  if (reason === 'file_limit') return { title: FAILED_TITLE, body: FAILED_TOO_MANY, foot: FAILED_FOOT, retry: false };
  return { title: FAILED_TITLE, body: FAILED_BODY, foot: FAILED_FOOT, retry: true };
}

function FailedState({ reason, writing, updating, titleRef, onRetry, onBack }: {
  reason: SummaryRefusal | 'offline' | 'unknown';
  writing: boolean;
  updating: boolean;
  titleRef: MutableRefObject<HostInstance | null>;
  onRetry: () => void;
  onBack: () => void;
}) {
  const copy = failedCopy(reason, writing, updating);
  return (
    <View style={styles.failed} testID={`summary-failed-${reason}`}>
      <View ref={titleRef} accessible accessibilityRole="header">
        <ThemedText variant="heading" style={styles.nightTitle}>{copy.title}</ThemedText>
      </View>
      <ThemedText variant="body" style={styles.nightMuted}>{copy.body}</ThemedText>
      {copy.retry ? <PrimaryButton label={CARD_TRY_AGAIN} variant="night" onPress={onRetry} testID="summary-retry" /> : null}
      <PrimaryButton label={BACK_TO_VISIT} variant="nightPlain" onPress={onBack} testID="summary-back" />
      {copy.foot ? <ThemedText variant="note" style={styles.nightMuted}>{copy.foot}</ThemedText> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: theme.colorNeutralLight,
  },
  night: {
    backgroundColor: theme.colorBrandNight,
  },
  scrollContent: {
    flexGrow: 1,
  },
  hero: {
    paddingHorizontal: theme.space3,
    paddingTop: theme.space2,
    paddingBottom: theme.space3,
    gap: theme.space1,
  },
  sheet: {
    flexGrow: 1,
    backgroundColor: theme.colorNeutralLight,
    borderTopLeftRadius: theme.radiusLarge,
    borderTopRightRadius: theme.radiusLarge,
    paddingHorizontal: theme.space3,
    paddingTop: theme.space3,
    paddingBottom: theme.space5,
  },
  nightTitle: {
    color: theme.colorMoonlight,
  },
  nightMuted: {
    color: theme.colorTextOnNightMuted,
  },
  reading: {
    gap: theme.space2,
    paddingTop: theme.space3,
  },
  failed: {
    gap: theme.space1_5,
    paddingTop: theme.space3,
  },
});
