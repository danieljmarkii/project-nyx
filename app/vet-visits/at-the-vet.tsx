import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, TouchableOpacity, View, type HostInstance,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ChevronRight } from 'lucide-react-native';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { colorRoles, theme } from '../../constants/theme';
import { Header } from '../../components/ui';
import { ThemedText } from '../../components/ui/ThemedText';
import { WhorlSpinner } from '../../components/brand/WhorlSpinner';
import { AtTheVetBody } from '../../components/vetvisits/AtTheVetBody';
import { AddQuestionSheet } from '../../components/vetvisits/AddQuestionSheet';
import { QuestionSheet } from '../../components/vetvisits/QuestionSheet';
import { useVisitQuestionEdits } from '../../hooks/useVisitQuestionEdits';
import { useIsOnline } from '../../hooks/useIsOnline';
import { focusAccessibility } from '../../lib/a11yFocus';
import { resolveRecordPetName, usePetStore } from '../../store/petStore';
import { syncPendingVetAppointments } from '../../lib/sync';
import { captureVisitPaperwork, readPaperworkFor, rememberPaperwork } from '../../lib/visitPaperwork';
import {
  readCareVisitTicks,
  readHomeConcerns,
  setCareVisitTick,
  type HomeConcernRow,
} from '../../lib/careVisitConcerns';
import {
  appointmentDayReached,
  formatAppointmentWhen,
  formatWhereLine,
  parseAppointmentQuestions,
  readAppointmentById,
  NotesDraftRefused,
  saveNotesDraft,
  type AppointmentDetail,
  type AppointmentQuestion,
} from '../../lib/vetVisits';

/**
 * How long the keystroke stream settles before the draft is written.
 *
 * Short enough that AC 6 holds in the shape an owner would test it ("kill the app
 * mid-sentence") and long enough that a sentence is one write rather than forty. The
 * debounce lives HERE rather than in `saveNotesDraft`, because it is a property of
 * this screen's input, not of the write — and a module that owned a timer would make
 * the write untestable without one.
 */
const DRAFT_DEBOUNCE_MS = 600;

// The visit's notes (CUL-902 VV-4; mock C1), open from booking (CUL-966).
//
// WHAT CUL-966 CHANGED HERE IS ONE CONTROL, NOT THE SCREEN. The doors into this
// route lost their day gate, so the first reader of this screen is now an owner
// whose visit is six weeks away. Everything the screen DOES is fine at that
// distance — the draft, the ticks and the paperwork all write to an appointment
// that already exists — with one exception: the finish row routes to "How did it go?",
// whose save marks the booking attended and moves the vet report's window, with no
// way back before VV-6's delete. That is the same hazard `AppointmentActions` gates,
// arriving by a second path, so it takes the same answer: the control is ABSENT
// until the appointment's day is reached, never rendered `disabled` (C-7 — a
// disabled control claims one exists and is unavailable, and before the visit none
// does). The back chevron flushes the draft, so leaving early loses nothing.
//
// THE APPOINTMENT IS A PARAM, NOT A PATH SEGMENT. `app/vet-visits/[id].tsx` already
// owns that segment for a VISIT id, and this screen is about an APPOINTMENT — two
// different entities under one dynamic name is a route that reads wrong from the
// URL up. The spec's §4.1 names the screen, not its file path.
//
// The screen holds the reads and the writes; the DRAWING is in
// components/vetvisits/ (the split the beta's flag-off guard enforced; a convention
// since GA, CUL-905).
export default function AtTheVetScreen() {
  const { appointment: appointmentId } = useLocalSearchParams<{ appointment?: string }>();
  const pets = usePetStore((s) => s.pets);

  const [appointment, setAppointment] = useState<AppointmentDetail | null>(null);
  const [questions, setQuestions] = useState<AppointmentQuestion[]>([]);
  const [draft, setDraft] = useState('');
  const [paperwork, setPaperwork] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const [capturing, setCapturing] = useState(false);
  // EN-9 (PR-35): Home's concerns and the room's ticks on them. Empty flag-off.
  const [concerns, setConcerns] = useState<HomeConcernRow[]>([]);
  const [ticked, setTicked] = useState<Set<string>>(new Set());

  // The draft the owner is typing, held in a ref so the debounce timer reads the
  // LATEST text rather than the value captured when it was scheduled.
  const pendingDraft = useRef<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Seeded once from the row. Without this the first focus re-read would overwrite
  // whatever the owner has typed since, which on this screen is the one thing that
  // must never happen.
  const seeded = useRef(false);
  // Said once: a refusal repeats on every keystroke's flush, and the owner needs it once.
  const refusalSaid = useRef(false);

  // The questions (row 04, CUL-2818; CV-04). The tick is one tap; the row opens the
  // question's sheet; *Add a question* is here too. Every write is keyed on the BOOKING.
  const online = useIsOnline();
  const [openQuestionId, setOpenQuestionId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const questionRows = useRef(new Map<string, HostInstance>());
  const questionEdits = useVisitQuestionEdits({
    owner: appointmentId ? { appointmentId } : null,
    questions,
    onChanged: setQuestions,
  });
  const openQuestion = questions.find((q) => q.id === openQuestionId) ?? null;

  const flushDraft = useCallback(async () => {
    const text = pendingDraft.current;
    if (text === null || !appointmentId) return;
    pendingDraft.current = null;
    try {
      await saveNotesDraft(appointmentId, text);
      syncPendingVetAppointments().catch(console.error);
    } catch (err) {
      console.warn('[at-the-vet] draft save failed:', err);
      if (err instanceof NotesDraftRefused) {
        // CV-04.4: this booking's visit is saved, or it was marked as not happening, on
        // another screen or another phone. The draft has nowhere to live now, and the
        // standing line under the field says it is saving, so the owner is told where the
        // words belong instead. Once: every later keystroke would refuse the same way.
        if (refusalSaid.current) return;
        refusalSaid.current = true;
        Alert.alert(
          err.reason === 'logged' ? 'This visit is already saved' : 'This appointment was marked as not happening',
          err.reason === 'logged'
            ? 'Your notes are on the visit now, so what you type here isn’t saving. Copy anything new, then open the visit and add it to its notes.'
            : 'What you type here isn’t saving. Copy anything new, then put the appointment back from the vet page.',
        );
        return;
      }
      // No silent failures on a write path. The owner is told once, plainly, because
      // a note they believe is saving and is not is the worst thing this screen can
      // produce — and the standing line under the field says it is saving.
      Alert.alert(
        'Your notes aren’t saving',
        'What you’ve typed is still on screen. Copy it somewhere safe, then leave and come back to try again.',
      );
    }
  }, [appointmentId]);

  const load = useCallback(async () => {
    if (!appointmentId) {
      setLoading(false);
      setLoaded(true);
      return;
    }
    try {
      const [row, groups] = await Promise.all([
        readAppointmentById(appointmentId),
        readPaperworkFor(appointmentId),
      ]);
      setAppointment(row);
      setPaperwork(groups);
      if (row) {
        // Never blocks the screen: an unreadable Signal cache simply draws no section.
        void Promise.all([readHomeConcerns(row.pet_id), readCareVisitTicks(row.id)]).then(([rows, ticks]) => {
          setConcerns(rows ?? []);
          setTicked(ticks);
        });
      }
      if (row && !seeded.current) {
        seeded.current = true;
        setDraft(row.notes_draft ?? '');
        setQuestions(parseAppointmentQuestions(row.questions));
      }
      setFailed(false);
      setLoaded(true);
    } catch (err) {
      console.warn('[at-the-vet] read failed:', err);
      setFailed(true);
      setLoaded(true);
    } finally {
      setLoading(false);
    }
  }, [appointmentId]);

  useFocusEffect(
    useCallback(() => {
      load();
      // Leaving the screen flushes whatever the debounce is still holding, so
      // backing out mid-sentence costs nothing.
      return () => {
        if (timer.current) clearTimeout(timer.current);
        void flushDraft();
      };
    }, [load, flushDraft]),
  );

  // The same flush on unmount, for the paths that do not run the focus cleanup.
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  function handleChangeDraft(next: string) {
    setDraft(next);
    pendingDraft.current = next;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      void flushDraft();
    }, DRAFT_DEBOUNCE_MS);
  }

  // VoiceOver's focus returns to the row the sheet was opened from (CV-04.7).
  function closeQuestion() {
    const row = openQuestionId ? questionRows.current.get(openQuestionId) : null;
    setOpenQuestionId(null);
    if (row) setTimeout(() => focusAccessibility(row), 0);
  }

  async function handlePhotographPaperwork() {
    if (!appointment || capturing) return;
    setCapturing(true);
    try {
      // The RECORD's pet — the appointment's, captured with the row, never the
      // store's active pet (AC 11).
      const { groupId, skipped } = await captureVisitPaperwork(appointment.pet_id);
      if (groupId) {
        await rememberPaperwork(appointment.id, groupId);
        setPaperwork((prev) => (prev.includes(groupId) ? prev : [...prev, groupId]));
      }
      if (skipped) Alert.alert('Some files were skipped', skipped);
    } catch (err) {
      console.warn('[at-the-vet] paperwork capture failed:', err);
      Alert.alert('That didn’t save', 'Something went wrong saving that photo. Give it another try.');
    } finally {
      setCapturing(false);
    }
  }

  const petName = resolveRecordPetName(pets, appointment?.pet_id);

  return (
    <SafeAreaView style={styles.container} edges={['top', 'left', 'right']}>
      <Header
        leading="back"
        onLeadingPress={() => {
          void flushDraft();
          if (router.canGoBack()) router.back();
          else router.replace('/vet-visits');
        }}
      />

      {loading ? (
        <View style={styles.centre}>
          <WhorlSpinner size="md" ground="day" />
        </View>
      ) : failed ? (
        <View style={styles.centre}>
          <ThemedText style={styles.missing}>This visit could not be opened just now.</ThemedText>
          <TouchableOpacity
            onPress={() => {
              setLoading(true);
              load();
            }}
            style={styles.retry}
            accessibilityRole="button"
            accessibilityLabel="Try again"
          >
            <ThemedText style={styles.retryText}>Try again</ThemedText>
          </TouchableOpacity>
        </View>
      ) : appointment ? (
        <KeyboardAvoidingView
          style={styles.fill}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
            <AtTheVetBody
              petName={petName}
              when={formatAppointmentWhen(appointment.scheduled_at)}
              where={formatWhereLine({
                clinicName: appointment.clinic_name,
                vetName: appointment.vet_name,
              })}
              draft={draft}
              onChangeDraft={handleChangeDraft}
              questions={questions}
              onToggleQuestion={questionEdits.toggleAsked}
              onOpenQuestion={(q: AppointmentQuestion) => setOpenQuestionId(q.id)}
              onAddQuestion={() => setAdding(true)}
              registerQuestionRow={(questionId, node) => {
                if (node) questionRows.current.set(questionId, node);
                else questionRows.current.delete(questionId);
              }}
              paperworkCount={paperwork.length}
              onPhotographPaperwork={handlePhotographPaperwork}
              capturing={capturing}
              concerns={concerns}
              tickedConcerns={ticked}
              onToggleConcern={(c) => {
                if (!appointmentId) return;
                const next = !ticked.has(c.sign);
                setTicked((prev) => {
                  const s2 = new Set(prev);
                  if (next) s2.add(c.sign);
                  else s2.delete(c.sign);
                  return s2;
                });
                void setCareVisitTick(appointmentId, c.sign, next);
              }}
            />
            {/* THE FINISH IS A LABELLED ROW, NOT A HEADER WORD (R8·7, CUL-2760). *Done*
                in the header read as "close this screen" and was found by nobody in the
                car park; the step the whole room leads to now says what it does, under
                the last thing the owner did here. Same gate as before (the top of this
                file): ABSENT until the visit's day, never `disabled` (C-7). The draft
                is written first, so the capture is seeded with every word typed. */}
            {appointmentDayReached(appointment.scheduled_at) ? (
              <TouchableOpacity
                style={styles.finish}
                onPress={async () => {
                  // AWAITED, unlike the back chevron: the capture seeds from the row, so
                  // routing before the write lands would open it without the last words
                  // typed. `flushDraft` says its own failure and never throws.
                  if (timer.current) clearTimeout(timer.current);
                  await flushDraft();
                  router.replace(`/vet-visits/after?appointment=${appointment.id}`);
                }}
                activeOpacity={0.7}
                accessibilityRole="button"
                accessibilityHint="Opens How did it go?"
              >
                <ThemedText style={styles.finishLabel}>{`Finish ${petName}’s visit`}</ThemedText>
                <ChevronRight size={18} color={theme.colorTextTertiary} strokeWidth={2} />
              </TouchableOpacity>
            ) : null}
          </ScrollView>
        </KeyboardAvoidingView>
      ) : loaded ? (
        // The read answered and the appointment is not there — cancelled or logged on
        // another device. A different sentence from the failure above, because they
        // are different facts and only one is worth retrying.
        <View style={styles.centre}>
          <ThemedText style={styles.missing}>
            This appointment is no longer on the record.
          </ThemedText>
        </View>
      ) : null}

      {/* Two sheets, never both: each is this screen's only `Modal` while it is up (C-14). */}
      {appointment && openQuestion ? (
        <QuestionSheet
          visible
          question={openQuestion}
          face="today"
          online={online}
          onReword={(text) => questionEdits.reword(openQuestion.id, text)}
          onAnswer={(text) => questionEdits.answer(openQuestion.id, text)}
          onSetAsked={(asked) => questionEdits.setAsked(openQuestion.id, asked)}
          onRemove={() => {
            setOpenQuestionId(null);
            void questionEdits.remove(openQuestion);
          }}
          onClose={closeQuestion}
        />
      ) : null}
      {appointment ? (
        <AddQuestionSheet
          visible={adding}
          face="today"
          petName={petName}
          existingCount={questions.length}
          onClose={() => setAdding(false)}
          onSubmit={questionEdits.add}
        />
      ) : null}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: theme.colorNeutralLight,
  },
  fill: {
    flex: 1,
  },
  centre: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: theme.space3,
    gap: theme.space2,
  },
  scroll: {
    paddingHorizontal: theme.space3,
    paddingBottom: theme.space5,
  },
  finish: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.space2,
    marginTop: theme.space3,
    paddingHorizontal: theme.space2,
    // The row is the target, pinned at the floor rather than left to its line box (C-5).
    minHeight: theme.hitTarget,
    paddingVertical: theme.space1,
    borderRadius: theme.radiusMedium,
    borderWidth: 1,
    borderColor: theme.colorBorder,
    backgroundColor: theme.colorSurface,
  },
  finishLabel: {
    flexShrink: 1,
    fontSize: theme.textMD,
    fontWeight: theme.weightSemibold,
    color: colorRoles.action.onLight,
  },
  retry: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: theme.space2,
  },
  retryText: {
    fontSize: theme.textMD,
    fontWeight: theme.weightMedium,
    color: colorRoles.action.onLight,
  },
  missing: {
    fontSize: theme.textSM,
    lineHeight: theme.lineHeightSM,
    color: theme.colorTextSecondary,
    textAlign: 'center',
  },
});
