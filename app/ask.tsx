import { useCallback, useEffect, useRef, useState } from 'react';
import {
  type LayoutChangeEvent,
  type ScrollViewInstance,
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  TextInput,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
  Alert,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useFocusEffect } from 'expo-router';
import { ArrowUp, ArrowLeft, Plus } from 'lucide-react-native';
import { colorRoles, theme } from '../constants/theme';
import { usePetStore } from '../store/petStore';
import { useAllowlistFlag } from '../hooks/useAppConfig';
import { patternsHref } from '../lib/historyDoors';
import { useAppActive } from '../hooks/useAppActive';
import { useIsOnline } from '../hooks/useIsOnline';
import { announceCallVerdict } from '../lib/floorSpeech';
import { useAskStore } from '../store/askStore';
import { useUiStore } from '../store/uiStore';
import { useEventStore } from '../store/eventStore';
import { WhorlSpinner } from '../components/brand/WhorlSpinner';
import { Skeleton } from '../components/ui/Skeleton';
import { AskChip } from '../components/ask/AskChip';
import { AskAnswerCard, AskSafetyLead } from '../components/ask/AskAnswerCard';
import {
  askQuestion,
  loadAskSuggestions,
  buildOfflineDeflection,
  isSymptomShapedQuestion,
  isRundownRequest,
  formatResetLabel,
  type AskNav,
  type AskSuggestions,
  type AskVisitQuote,
} from '../lib/ask';
import { askQuoteSourceHref, askVisitPageHref, askVisitSummaryHref } from '../lib/askVisit';
import { askCapCopy } from '../constants/monetizationCopy';
import { useAiConsentDoor, type ConsentDoorOutcome } from '../hooks/useAiConsentDoor';
import { cachedAiConsent } from '../store/aiConsentStore';
import { useAuthStore } from '../store/authStore';
import { consentUnreadableNotice } from '../constants/aiConsentCopy';
import { AiConsentSheet } from '../components/consent/AiConsentSheet';
import { reducedMotionNow } from '../store/reducedMotionStore';

// Ask — the client surface (B-228, PR A5; requirements §3, §4, §9.3). Owner-initiated
// Q&A over THIS pet's own record. States: fresh (chips-first) → thinking (whorl +
// shaped skeleton) → answer (answer-first card) → capped (calm band + navigation) →
// offline (designed, online-only exception) → empty-record (designed, Principle 5).
//
// The conversation lives in useAskStore (D8): it survives every in-app navigation,
// including the provenance tap-through this screen fires — so tapping "Open the event",
// looking, and coming back lands on the SAME conversation, never a fresh one. The store
// ends it only on background / idle / explicit-new (the ＋ in the header).
//
// The model never runs on-device: this screen sends the question + the prior in-memory
// turns to the `ask` Edge Function and renders the typed answer it returns. Every number
// shown was built server-side from a deterministic tool result (§5.4).

// The §6.5 disclosure, as the PM ruled it on 2026-12-29 (CUL-3340, ask 9303 A). Verbatim: do not
// paraphrase. Ask reads notes only on the owner's `record_reading` yes, so the line is worded to be
// true before and after they answer.
const POLICY_LINE =
  "Answers use what you've logged, and photos when your question needs them. Notes you type on entries are read only if you've said yes.";

export default function AskScreen() {
  const activePet = usePetStore((s) => s.activePet);
  const online = useIsOnline();

  const messages = useAskStore((s) => s.messages);
  const thinking = useAskStore((s) => s.thinking);
  const capped = useAskStore((s) => s.capped);
  const disabled = useAskStore((s) => s.disabled);
  const lastQuestion = useAskStore((s) => s.lastQuestion);
  const focusPet = useAskStore((s) => s.focusPet);
  const startNew = useAskStore((s) => s.startNew);
  const pushQuestion = useAskStore((s) => s.pushQuestion);
  const resolveAnswer = useAskStore((s) => s.resolveAnswer);
  const resolveCapped = useAskStore((s) => s.resolveCapped);
  const resolveDisabled = useAskStore((s) => s.resolveDisabled);
  // The empty record's door opens the app's one log sheet (CUL-503), mounted at the root
  // so it presents over this pushed screen.
  const openLogSheet = useUiStore((s) => s.openLogSheet);

  const petId = activePet?.id ?? null;
  const petName = activePet?.name ?? 'your pet';

  const [input, setInput] = useState('');

  // CUL-1834 (mock frame C): Ask's first open asks for AI consent while no answer is
  // on file, and never answers a question before the owner answers this. Ask is only
  // reachable where `ask_enabled` resolves on (HomeHeader), so the door needs no flag
  // check of its own. Don't allow and Not now close Ask ("Without it, Ask stays
  // closed"), and so does a no already on file: Ask stays closed until Settings turns
  // AI reading on. The owner lands back on Home, whose Signal carries the same safety
  // finding Ask's consent-off answer would have led with.
  //
  // A question is sent only on a yes this phone holds (CUL-1933). An answer the open
  // couldn't read leaves Ask open and asks again at the first send; if that read fails
  // too, the question stays in the field and the owner is told to try again.
  const consentDoor = useAiConsentDoor('ask');
  const askConsent = consentDoor.ask;
  const consentAsked = useRef(false);
  const consentRereading = useRef(false);
  const mounted = useRef(true);
  useEffect(() => () => { mounted.current = false; }, []);
  const closeAsk = useCallback(() => {
    // A cold link into Ask has no screen behind it, so back would do nothing and
    // leave the owner on a closed Ask.
    if (router.canGoBack()) router.back();
    else router.replace('/(tabs)');
  }, []);
  const settleConsent = useCallback((outcome: ConsentDoorOutcome): boolean => {
    if (outcome === 'proceed' || outcome === 'allowed') return true;
    if (outcome === 'declined' || outcome === 'not_now') closeAsk();
    return false;
  }, [closeAsk]);
  useEffect(() => {
    if (consentAsked.current) return;
    consentAsked.current = true;
    askConsent().then(settleConsent).catch((e) => console.warn('[Ask] consent door failed:', e));
  }, [askConsent, settleConsent]);
  const [suggestions, setSuggestions] = useState<AskSuggestions>({ total: 0, chips: [], hasLooks: false });
  const scrollRef = useRef<ScrollViewInstance>(null);

  // On focus: re-scope the conversation to the active pet (resets on a pet switch or an
  // idle timeout, D8).
  useFocusEffect(
    useCallback(() => {
      focusPet(petId);
    }, [petId, focusPet]),
  );

  // A warning is spoken once when its reply lands (CUL-3683), on the one path a call-level line uses, so
  // later speech queues behind it. Only while Ask is in front: until then it stays unsaid. Read from the
  // store, not the render, and only for the pet on the screen: after a switch made elsewhere this can run
  // before the focus effect above ends the last pet's conversation.
  const appActive = useAppActive();
  const unsaid = useAskStore((s) => s.unsaid);
  useFocusEffect(
    useCallback(() => {
      const { petId: about, unsaid: waiting, markSaid } = useAskStore.getState();
      if (!appActive || about !== petId || waiting.length === 0) return;
      const said = waiting.join(' ');
      announceCallVerdict(said, `ask:${said}`);
      markSaid();
      // eslint-disable-next-line react-hooks/exhaustive-deps -- `unsaid` is the trigger; its value is read fresh
    }, [appActive, petId, unsaid]),
  );

  // (Re)load the data-aware suggested chips from local SQLite: on focus, and again when
  // the Today store moves while this screen is focused. The empty record's door opens the
  // log sheet over this screen, and a sheet is an overlay, so the screen never lost focus
  // and went on saying the record was empty after the owner had logged. The sheet's save
  // prepends to the Today store and Undo removes from it. Kept apart from `focusPet` on
  // purpose: re-running that can end an idle conversation, and a log is not a visit.
  const todayCount = useEventStore((s) => s.todayEvents.length);
  const todayHeadId = useEventStore((s) => s.todayEvents[0]?.id ?? null);
  useFocusEffect(
    useCallback(() => {
      if (petId) setSuggestions(loadAskSuggestions(petId, petName));
      // eslint-disable-next-line react-hooks/exhaustive-deps -- the Today store is the trigger; the read itself is local SQLite
    }, [petId, petName, todayCount, todayHeadId]),
  );

  // Keep the newest message in view as the conversation grows / a think starts.
  // Under Reduce Motion the view jumps (CUL-1123), read when the scroll fires.
  // An answer is met at its top: its warning is drawn first, and the end of a long one would put that
  // off the screen (CUL-3511). So is a limit note that carries one (CUL-3672). Once an answer, so a later relayout never moves a reader.
  const answerPlaced = useRef<string | null>(null);
  const placeAnswer = useCallback((id: string, y: number) => {
    if (answerPlaced.current === id) return;
    answerPlaced.current = id;
    scrollRef.current?.scrollTo({ y, animated: !reducedMotionNow() });
  }, []);
  const lastMessage = messages[messages.length - 1];
  // A warning is a symptom on the screen, so no Premium line may sit beside one, this reply's or an earlier one's (§16.1 #3).
  const warned = !!capped?.safetyLead || messages.some((m) => m.role === 'warning' || (m.role === 'assistant' && !!m.body.safetyLead));
  const answered = !thinking && (lastMessage?.role === 'assistant' || !!capped?.safetyLead);
  useEffect(() => {
    if (!answered && (messages.length > 0 || thinking)) {
      const t = setTimeout(() => scrollRef.current?.scrollToEnd({ animated: !reducedMotionNow() }), 60);
      return () => clearTimeout(t);
    }
  }, [messages.length, thinking, answered]);

  const send = useCallback(
    async (raw: string, mayQuoteNotes = false) => {
      const question = raw.trim();
      if (!question || thinking || !petId || consentDoor.settling) return;

      // Offline and rundown sends reach no model, so they need no answer read. Every
      // other send checks the cache afresh rather than remembering the open's answer,
      // so a no given in Settings while Ask stays mounted stops the next send.
      const userId = useAuthStore.getState().user?.id ?? null;
      const yesHeld = !!userId && cachedAiConsent(userId)?.granted === true;
      if (online && !isRundownRequest(question) && !yesHeld) {
        // A second tap while this read is out would come back 'not_now' and close Ask.
        // `settling` is state and lags a render behind a fast double tap; the ref doesn't.
        if (consentRereading.current) return;
        consentRereading.current = true;
        let outcome: ConsentDoorOutcome;
        try {
          outcome = await askConsent();
        } finally {
          consentRereading.current = false;
        }
        // The owner left during the read: nothing to close, nothing to send.
        if (!mounted.current) return;
        if (!settleConsent(outcome)) {
          if (outcome === 'unreadable') {
            const notice = consentUnreadableNotice('ask');
            Alert.alert(notice.title, notice.body);
          }
          return;
        }
      }
      setInput('');

      // Rundown-intent (a deflection follow-up or the offline CTA) opens the deterministic
      // rundown directly — no model call, so it works offline and capped (§3.3), and the
      // deflection CTA never dead-ends against a model with no rundown tool (G3). It is a
      // navigation, not a Q&A turn, so no question bubble is pushed.
      if (isRundownRequest(question)) {
        router.push('/rundown');
        return;
      }

      // Snapshot the PRIOR turns before the optimistic push — the server takes the new
      // question separately and `conversation` as prior context only (D8/D9).
      const prior = useAskStore.getState().askTurns();
      pushQuestion(question, mayQuoteNotes);
      const { conversation: asked } = useAskStore.getState();

      // Online-only (§3.2): offline, don't burn a round-trip — answer with the honest,
      // designed llm_unavailable deflection immediately (never an error toast).
      if (!online) {
        resolveAnswer(buildOfflineDeflection(petName));
        return;
      }

      const res = await askQuestion({ petId, question, conversation: prior, mayQuoteNotes });
      // Ended while this was out: by ＋, a pet switch, or a no to AI reading notes, which this may quote.
      if (useAskStore.getState().conversation !== asked) return;
      if (!res.ok) {
        resolveAnswer(buildOfflineDeflection(petName));
        return;
      }
      if ('answer' in res) resolveAnswer(res.answer);
      else if ('capped' in res) resolveCapped(res.capped);
      else resolveDisabled();
    },
    [thinking, petId, online, petName, pushQuestion, resolveAnswer, resolveCapped, resolveDisabled, consentDoor.settling, askConsent, settleConsent],
  );

  const goTapThrough = useCallback((nav: AskNav) => {
    // In-app navigation — the store keeps the conversation alive across it (D8).
    if (nav.pathname === '/insights') router.push('/insights');
    else if (nav.pathname === '/(tabs)/history') {
      // B-378 — a per-tap nonce so History re-applies the filter even when the tab is already
      // mounted (a deep-link tap is not a remount), mirroring the date doorways.
      router.push({ pathname: nav.pathname, params: { ...nav.params, ts: String(Date.now()) } });
    } else router.push({ pathname: nav.pathname, params: nav.params });
  }, []);

  // `disabled` (flag flipped off server-side mid-session) is an EXCLUSIVE state — it must
  // not compose on top of an inviting fresh/chips view (that reads as "ask me… but you
  // can't"). fresh/empty only apply when the feature is on and there's no conversation.
  // A conversation already on the screen stays above its line, warnings included (CUL-3682).
  const fresh = messages.length === 0 && !capped && !disabled;
  const emptyRecord = fresh && suggestions.total === 0;

  return (
    <SafeAreaView style={styles.container} edges={['top', 'left', 'right']}>
      {/* Header — back, the "Ask" title + pet scope, and the explicit new-conversation ＋. */}
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()} hitSlop={10} style={styles.headerBtn} accessibilityRole="button" accessibilityLabel="Back">
          <ArrowLeft size={22} color={theme.colorTextPrimary} strokeWidth={1.75} />
        </TouchableOpacity>
        <View style={styles.headerCenter}>
          <Text style={styles.headerTitle}>Ask</Text>
          <Text style={styles.headerPet} numberOfLines={1}>{petName}</Text>
        </View>
        {messages.length > 0 || capped ? (
          <TouchableOpacity onPress={startNew} hitSlop={10} style={styles.headerBtn} accessibilityRole="button" accessibilityLabel="New conversation">
            <Plus size={22} color={theme.colorTextPrimary} strokeWidth={1.75} />
          </TouchableOpacity>
        ) : (
          <View style={styles.headerBtn} />
        )}
      </View>

      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView
          ref={scrollRef}
          style={styles.flex}
          contentContainerStyle={styles.scroll}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {emptyRecord ? (
            <EmptyRecord petName={petName} hasLooks={suggestions.hasLooks} onLog={() => openLogSheet()} />
          ) : fresh ? (
            <FreshState
              petName={petName}
              chips={suggestions.chips}
              online={online}
              onAsk={send}
              onRundown={() => router.push('/rundown')}
            />
          ) : (
            <Conversation
              petName={petName}
              onAsk={disabled ? undefined : send}
              onTapThrough={goTapThrough}
              thinking={thinking}
              limitLead={capped?.safetyLead ?? null}
              onAnswerLayout={placeAnswer}
            />
          )}

          {capped ? (
            <CapBand
              petName={petName}
              grain={capped.grain}
              cap={capped.cap}
              resetsAt={capped.resets_at}
              safetyLead={capped.safetyLead}
              symptomShaped={warned || isSymptomShapedQuestion(lastQuestion ?? '')}
              onLayout={capped.safetyLead ? (e) => placeAnswer(`limit:${lastMessage?.id ?? ''}`, e.nativeEvent.layout.y) : undefined}
              onNavigate={goTapThrough}
            />
          ) : null}

          {disabled ? <Text style={styles.disabledLine}>Ask isn't available on this account right now.</Text> : null}
        </ScrollView>

        {/* Input — hidden when capped (chips degrade to navigation, §9.3) or the flag is
            off. Offline shows a quiet, honest line and disables sending. */}
        {!capped && !disabled ? (
          <View style={styles.inputZone}>
            {!online ? (
              <Text style={styles.offlineLine}>Ask needs a connection — {petName}'s record is still all here.</Text>
            ) : null}
            <View style={styles.inputRow}>
              <TextInput
                style={styles.input}
                placeholder={`Ask about ${petName}…`}
                placeholderTextColor={theme.colorTextDisabled}
                value={input}
                onChangeText={setInput}
                editable={!thinking}
                onSubmitEditing={() => send(input)}
                returnKeyType="send"
                multiline
                maxLength={1000}
              />
              {/* Offline, send is NOT disabled — it produces the same honest offline
                  deflection a tapped chip does (both explain "Ask needs a connection"),
                  so the two controls never disagree about whether Ask is reachable
                  (pm-review). Only an empty input or an in-flight ask disables it. */}
              <TouchableOpacity
                style={[styles.send, (!input.trim() || thinking) && styles.sendDisabled]}
                onPress={() => send(input)}
                disabled={!input.trim() || thinking}
                accessibilityRole="button"
                accessibilityLabel="Send question"
              >
                <ArrowUp size={18} color={theme.colorTextOnDark} strokeWidth={2.25} />
              </TouchableOpacity>
            </View>
            {fresh ? <Text style={styles.policy}>{POLICY_LINE}</Text> : null}
            {/* The free-tier conversation meter ("N of 3 left this month", §9.3) belongs
                here, under the input. It is deliberately NOT shown in A5: the flag is
                allowlist-gated to the UNCAPPED experiment tier (§9.2), so there is no
                finite count to meter — and the server exposes no running total, only the
                boundary (cap_reached). It lights up when Track-3 wires the free-tier caps
                + surfaces the count; rendering a fabricated "3 of 3" now would be a lie. */}
          </View>
        ) : null}
      </KeyboardAvoidingView>
      <AiConsentSheet {...consentDoor.sheetProps} />
    </SafeAreaView>
  );
}

// ── Fresh state (mock §2) ──────────────────────────────────────────────────────────
function FreshState({
  petName,
  chips,
  online,
  onAsk,
  onRundown,
}: {
  petName: string;
  chips: string[];
  online: boolean;
  onAsk: (q: string) => void;
  onRundown: () => void;
}) {
  return (
    <View style={styles.freshWrap}>
      <Text style={styles.promise}>
        Anything in {petName}'s record — counts, trends, foods, meds. I'll show my sources.
      </Text>
      {!online ? (
        <Text style={styles.offlineNote}>Ask needs a connection to answer — {petName}'s record is still all here to look through.</Text>
      ) : null}
      <View style={styles.chipStack}>
        {chips.map((c, i) => (
          <AskChip key={`${c}-${i}`} label={c} block onPress={() => onAsk(c)} />
        ))}
      </View>
      {/* The vet-visit rundown (A6) — a deterministic preset, not a question, so
          it works offline and capped (it never calls the model). Accent-marked as
          the featured action, set apart from the question chips above. */}
      <AskChip
        label="Heading to the vet? Build the visit rundown"
        variant="accent"
        block
        onPress={onRundown}
      />
    </View>
  );
}

// ── Empty-record state (designed, Principle 5) ──────────────────────────────────────
// Two forms. A record holding only daily looks is still empty to Ask (its tools are
// blind to looks, daily-look spec §9), but "once a few days are logged" over twenty
// answered days is false (T-9), so that form names what the owner did, says plainly
// that Ask cannot read it, and keeps the same door (CUL-1475; copy PM-approved).
function EmptyRecord({ petName, hasLooks, onLog }: { petName: string; hasLooks: boolean; onLog: () => void }) {
  return (
    <View style={styles.emptyWrap}>
      {hasLooks ? (
        <>
          <Text style={styles.emptyHeadline}>What you've noticed is on {petName}'s record. Nothing else is logged yet.</Text>
          <Text style={styles.emptyDetail}>
            Ask reads counts, trends, foods and meds, not the looks themselves. Log a meal or a symptom and I'll have something honest to say.
          </Text>
        </>
      ) : (
        <>
          <Text style={styles.emptyHeadline}>Once a few days are logged, I'll have things to answer.</Text>
          <Text style={styles.emptyDetail}>
            Ask reads from {petName}'s own record — counts, trends, foods, meds. Log a meal or a symptom and I'll have something honest to say.
          </Text>
        </>
      )}
      <AskChip label={`Log something for ${petName}`} variant="accent" onPress={onLog} />
    </View>
  );
}

// ── Conversation (user bubbles + answer cards + thinking) ───────────────────────────
function Conversation({
  petName,
  onAsk,
  onTapThrough,
  thinking,
  limitLead,
  onAnswerLayout,
}: {
  petName: string;
  /** Absent once Ask is switched off: nothing on the screen may send. */
  onAsk?: (q: string, mayQuoteNotes: boolean) => void;
  onTapThrough: (nav: AskNav) => void;
  thinking: boolean;
  /** The warning the limit note draws itself, so it is not drawn twice. */
  limitLead: string | null;
  /** Where the newest message landed, when it is an answer. */
  onAnswerLayout: (id: string, y: number) => void;
}) {
  const messages = useAskStore((s) => s.messages);
  const last = messages[messages.length - 1];
  return (
    <View style={styles.convo}>
      {messages.map((m) =>
        m.role === 'user' ? (
          <View key={m.id} style={styles.qPill}>
            <Text style={styles.qText}>{m.text}</Text>
          </View>
        ) : m.role === 'warning' ? (
          m.text === limitLead ? null : <AskSafetyLead key={m.id} text={m.text} />
        ) : (
          <AskAnswerCard key={m.id} body={m.body} petName={petName} onAsk={onAsk} onTapThrough={onTapThrough} onOpenVisitQuote={openVisitQuote} onOpenVisitSummary={openVisitSummary} onOpenVisitPage={openVisitPage} onLayout={m === last ? (e) => onAnswerLayout(m.id, e.nativeEvent.layout.y) : undefined} />
        ),
      )}
      {thinking ? <Thinking petName={petName} /> : null}
    </View>
  );
}

/** A visit quote opens the words it came from (CUL-3033): PR-06's source screen, the line in
 *  memory and only its key in the URL. The conversation stays in the store, so back returns here. */
function openVisitQuote(q: AskVisitQuote) {
  const href = askQuoteSourceHref(q);
  if (href) router.push(href);
}

/** A call pointer opens its visit's summary (CUL-3064). */
function openVisitSummary(visitId: string) {
  router.push(askVisitSummaryHref(visitId));
}

/** A call line from a visit with no summary opens the visit's page (CUL-3082). */
function openVisitPage(visitId: string) {
  router.push(askVisitPageHref(visitId));
}

// ── Thinking (mock §2) — whorl + honest narration + card-shaped skeleton ────────────
function Thinking({ petName }: { petName: string }) {
  return (
    <View style={styles.thinkingCard}>
      <View style={styles.thinkingHead}>
        <WhorlSpinner size="sm" ground="day" />
        {/* Honest for every question type — a recall/weight question isn't "counting"
            (Principle 5: narration names the real step, and we don't know the plan yet). */}
        <Text style={styles.thinkingText}>Reading {petName}'s record…</Text>
      </View>
      <View style={styles.skelStack}>
        <Skeleton width="85%" height={14} />
        <Skeleton width="60%" height={14} />
        <Skeleton width="100%" height={56} radius={theme.radiusSmall} />
      </View>
    </View>
  );
}

// ── Cap band (mock §6, §16.1 rules) ─────────────────────────────────────────────────
function CapBand({
  petName,
  grain,
  cap,
  resetsAt,
  safetyLead,
  symptomShaped,
  onLayout,
  onNavigate,
}: {
  petName: string;
  grain: 'conversation' | 'message';
  cap: 'daily' | 'monthly';
  resetsAt: string;
  safetyLead: string | null;
  symptomShaped: boolean;
  /** Where the band landed, when it carries a warning. */
  onLayout?: (e: LayoutChangeEvent) => void;
  onNavigate: (nav: AskNav) => void;
}) {
  const recordOpen = useAllowlistFlag('record');
  const copy = askCapCopy({ grain, cap, resetLabel: formatResetLabel(cap, resetsAt), petName, symptomShaped });
  return (
    <View style={styles.capWrap} onLayout={onLayout}>
      {safetyLead ? <AskSafetyLead text={safetyLead} /> : null}
      <View style={styles.capBand}>
        <Text style={styles.capPrimary}>{copy.primary}</Text>
        {copy.care ? <Text style={styles.capCare}>{copy.care}</Text> : null}
      </View>
      <Text style={styles.capNavLabel}>These still open directly:</Text>
      {/* The rundown leads — it's the capped-safe core (§3.3/§9.3: the cap gates only the
          model call; the deterministic rundown always works). Accent-marked as the featured
          action, mirroring the fresh state, so a capped owner heading to the vet isn't
          stranded. */}
      <AskChip label="Heading to the vet? Build the visit rundown" variant="accent" block onPress={() => router.push('/rundown')} />
      <View style={styles.capNav}>
        {recordOpen ? (
          // Patterns and History are one page then, so one chip, in the tab's own name (CUL-3611).
          <AskChip label="Record" onPress={() => router.push(patternsHref(true))} />
        ) : (
          <>
            <AskChip label="Patterns" onPress={() => onNavigate({ pathname: '/insights' })} />
            <AskChip label="History" onPress={() => router.push({ pathname: '/(tabs)/history', params: { date: 'today', ts: String(Date.now()) } })} />
          </>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.colorNeutralLight },
  flex: { flex: 1 },

  // ── Header ──
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: theme.space2,
    paddingVertical: theme.space1,
    backgroundColor: theme.colorSurface,
    borderBottomWidth: 1,
    borderBottomColor: theme.colorBorder,
  },
  headerBtn: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  headerCenter: { flex: 1, alignItems: 'center' },
  headerTitle: {
    fontFamily: theme.fontDisplay,
    fontSize: theme.textLG,
    color: theme.colorTextPrimary,
  },
  headerPet: {
    fontFamily: theme.fontBody,
    fontSize: theme.textXS,
    color: theme.colorTextTertiary,
    marginTop: 1,
  },

  scroll: { padding: theme.space3, gap: theme.space2, paddingBottom: theme.space3, flexGrow: 1 },

  // ── Fresh ──
  freshWrap: { gap: theme.space2 },
  promise: {
    fontFamily: theme.fontBody,
    fontSize: theme.textMD,
    lineHeight: theme.lineHeightBody,
    color: theme.colorTextSecondary,
  },
  chipStack: { gap: theme.space1, marginTop: theme.space1 },
  offlineNote: {
    fontFamily: theme.fontBody,
    fontSize: theme.textSM,
    lineHeight: theme.lineHeightSM,
    color: theme.colorTextTertiary,
  },

  // ── Empty record ──
  emptyWrap: { gap: theme.space2, paddingTop: theme.space4 },
  emptyHeadline: {
    fontFamily: theme.fontDisplay,
    fontSize: theme.textXL,
    lineHeight: 28,
    letterSpacing: theme.trackingTight,
    color: theme.colorTextPrimary,
  },
  emptyDetail: {
    fontFamily: theme.fontBody,
    fontSize: theme.textSM,
    lineHeight: theme.lineHeightBody,
    color: theme.colorTextSecondary,
  },

  // ── Conversation ──
  convo: { gap: theme.space3 },
  qPill: {
    alignSelf: 'flex-end',
    maxWidth: '85%',
    backgroundColor: theme.colorSurfaceSubtle,
    borderWidth: 1,
    borderColor: theme.colorBorder,
    borderRadius: theme.radiusMedium,
    borderBottomRightRadius: theme.radiusXS,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  qText: {
    fontFamily: theme.fontBody,
    fontSize: theme.textSM,
    color: theme.colorTextPrimary,
  },

  // ── Thinking ──
  thinkingCard: {
    backgroundColor: theme.colorSurface,
    borderWidth: 1,
    borderColor: theme.colorBorder,
    borderRadius: theme.radiusMedium,
    padding: theme.space3,
  },
  thinkingHead: { flexDirection: 'row', alignItems: 'center', gap: theme.space1 },
  thinkingText: {
    fontFamily: theme.fontBody,
    fontSize: theme.textSM,
    color: theme.colorTextSecondary,
  },
  skelStack: { gap: theme.space1, marginTop: theme.space2 },

  // ── Cap band ──
  capWrap: { gap: theme.space1, marginTop: theme.space1 },
  capBand: {
    backgroundColor: theme.colorAccentLight,
    borderWidth: 1,
    borderColor: theme.colorAccentSoft,
    borderRadius: theme.radiusMedium,
    padding: theme.space2,
  },
  capPrimary: {
    fontFamily: theme.fontBody,
    fontSize: theme.textMD,
    lineHeight: theme.lineHeightBody,
    color: theme.colorTextPrimary,
  },
  capCare: {
    fontFamily: theme.fontBody,
    fontSize: theme.textSM,
    lineHeight: theme.lineHeightSM,
    color: theme.colorTextSecondary,
    marginTop: theme.space1,
  },
  capNavLabel: {
    fontFamily: theme.fontBody,
    fontSize: theme.textXS,
    color: theme.colorTextTertiary,
    marginTop: theme.space1,
  },
  capNav: { flexDirection: 'row', flexWrap: 'wrap', gap: theme.space1 },

  disabledLine: {
    fontFamily: theme.fontBody,
    fontSize: theme.textMD,
    color: theme.colorTextSecondary,
    lineHeight: theme.lineHeightBody,
    paddingTop: theme.space3,
  },

  // ── Input ──
  inputZone: {
    paddingHorizontal: theme.space3,
    paddingTop: theme.space1,
    paddingBottom: theme.space2,
    gap: theme.space1,
    backgroundColor: theme.colorNeutralLight,
  },
  inputRow: { flexDirection: 'row', alignItems: 'flex-end', gap: theme.space1 },
  input: {
    flex: 1,
    minHeight: 44,
    maxHeight: 120,
    borderWidth: 1,
    borderColor: theme.colorBorderStrong,
    borderRadius: theme.radiusLarge,
    backgroundColor: theme.colorSurface,
    paddingHorizontal: theme.space2,
    paddingTop: 11,
    paddingBottom: 11,
    fontFamily: theme.fontBody,
    fontSize: theme.textMD,
    color: theme.colorTextPrimary,
  },
  send: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colorRoles.action.fill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sendDisabled: { backgroundColor: theme.colorBorderStrong },
  offlineLine: {
    fontFamily: theme.fontBody,
    fontSize: theme.textXS,
    color: theme.colorTextTertiary,
    textAlign: 'center',
  },
  policy: {
    fontFamily: theme.fontBody,
    fontSize: theme.textXS,
    lineHeight: theme.lineHeightSM,
    color: theme.colorTextTertiary,
    textAlign: 'center',
  },
});
