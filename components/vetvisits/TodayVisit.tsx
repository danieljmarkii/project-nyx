import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Alert, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, type HostInstance } from 'react-native';
import { router } from 'expo-router';
import { theme } from '../../constants/theme';
import { useIsOnline } from '../../hooks/useIsOnline';
import { useTodayVisit } from '../../hooks/useTodayVisit';
import { useVisitQuestionEdits } from '../../hooks/useVisitQuestionEdits';
import { focusAccessibility } from '../../lib/a11yFocus';
import { syncPendingVetAppointments } from '../../lib/sync';
import {
  cancelVetAppointment,
  cancelledSnackCopy,
  formatVisitDate,
  formatVisitWeekday,
  formatWhereLine,
  localDateKey,
  restoreVetAppointment,
} from '../../lib/vetVisits';
import { pendingPlanLine } from '../../lib/visitDaySave';
import { bookedNotesHref } from '../../lib/visitPageDoors';
import { resolveRecordPetName, usePetStore } from '../../store/petStore';
import { useSnackbarStore } from '../../store/snackbarStore';
import { AddQuestionSheet } from './AddQuestionSheet';
import { BookingMenuSheet } from './BookingMenuSheet';
import { EndTrialReasonSheet } from './EndTrialReasonSheet';
import { QuestionSheet } from './QuestionSheet';
import { TodayFace } from './TodayFace';

// The one page over a booking that is not a visit yet (Correct the visit row 11, CUL-2929;
// spec §4.5, CV-11). `app/vet-visits/[id].tsx` mounts this when its id answers as a booking
// rather than a visit; the reads and the one write are `hooks/useTodayVisit.ts`, the
// drawing is `TodayFace`.
//
// EXACTLY ONE MODAL (CV-11.4, CUL-662). `sheet` is one value, each sheet is mounted only
// while it is that value, and the reason sheet (the hook's `endAsk`) is drawn only when
// `sheet` is null. Anything a sheet row leads to closes the sheet first.
//
// EVERY WRITE IS KEYED ON THE BOOKING and names the booking's pet, never the active pet
// (CV-02.7): open this, switch pets, and it still says and writes Nyx.

type Sheet = { kind: 'question'; id: string } | { kind: 'add' } | { kind: 'menu' } | null;

export interface TodayVisitProps {
  bookingId: string;
  /** The booking has its visit now: the page turns to it, on the same screen. */
  onTurned: (visitId: string, opts: { openTrialSetup: boolean }) => void;
  /** The page's own loading, failed and missing states, so every face shares them (CV-02.8). */
  renderState: (state: 'loading' | 'failed' | 'missing', retry: () => void) => ReactNode;
  /** Hands the header its ⋯ once there is a booking to act on, and takes it back after. */
  onMenuChange: (open: (() => void) | null) => void;
}

export function TodayVisit({ bookingId, onTurned, renderState, onMenuChange }: TodayVisitProps) {
  const pets = usePetStore((s) => s.pets);
  const showSnackbar = useSnackbarStore((s) => s.show);
  const online = useIsOnline();
  const [sheet, setSheet] = useState<Sheet>(null);
  const questionRows = useRef(new Map<string, HostInstance>());
  // One cancel per tap: with no confirm between, a double tap would write twice.
  const cancelling = useRef(false);

  const today = useTodayVisit({
    bookingId,
    petNameOf: (petId) => resolveRecordPetName(pets, petId),
    onTurned,
    // The Booked face is row 12's; until it lands a booking ahead of its day keeps the
    // shipped notes screen.
    onBeforeTheDay: (id) => router.replace(bookedNotesHref(id) as never),
  });
  const { appointment, status } = today;

  const questionEdits = useVisitQuestionEdits({
    owner: appointment ? { appointmentId: appointment.id } : null,
    questions: today.questions,
    onChanged: today.setQuestions,
  });

  const ready = status === 'ready' && appointment !== null;
  const onMenuChangeRef = useRef(onMenuChange);
  onMenuChangeRef.current = onMenuChange;
  useEffect(() => {
    onMenuChangeRef.current(ready ? () => setSheet({ kind: 'menu' }) : null);
    return () => onMenuChangeRef.current(null);
  }, [ready]);

  // The open question's id, in a ref so the close handler reads it without an impure updater.
  const openQuestionId = useRef<string | null>(null);
  openQuestionId.current = sheet?.kind === 'question' ? sheet.id : null;
  const closeQuestion = useCallback(() => {
    const row = openQuestionId.current ? questionRows.current.get(openQuestionId.current) : null;
    setSheet(null);
    // VoiceOver's focus returns to the row the sheet was opened from (CV-04.7).
    if (row) setTimeout(() => focusAccessibility(row), 0);
  }, []);

  if (status === 'loading') return <>{renderState('loading', today.retry)}</>;
  if (status === 'failed') return <>{renderState('failed', today.retry)}</>;
  if (!appointment) return <>{renderState('missing', today.retry)}</>;

  const petName = resolveRecordPetName(pets, appointment.pet_id);
  const when = new Date(appointment.scheduled_at);
  const dayKey = localDateKey(when);
  const isToday = dayKey === localDateKey(new Date());
  // CV-11.0: a booking whose day has passed opens this face with its own date on it.
  const weekday = formatVisitWeekday(dayKey);
  const dated = formatVisitDate(dayKey);
  // The eyebrow says what VoiceOver hears: the date, and that this visit is not saved yet.
  const eyebrow = isToday ? 'Today' : weekday && dated ? `${weekday.slice(0, 3)}, ${dated} · not saved yet` : 'Not saved yet';
  const spoken = isToday
    ? 'Today'
    : weekday && dated
      ? `${weekday.slice(0, weekday.indexOf(','))}, ${dated}, not saved yet`
      : 'Not saved yet';
  const subtitle = [
    formatWhereLine({ clinicName: appointment.clinic_name, vetName: appointment.vet_name }),
    appointment.reason?.trim() ?? '',
  ]
    .filter((s) => s.length > 0)
    .join(' · ');

  async function putBack() {
    try {
      await restoreVetAppointment(appointment!.id);
      syncPendingVetAppointments().catch(console.error);
    } catch (err) {
      console.warn('[today-visit] restore failed:', err);
      Alert.alert('That didn’t undo', `It is still under Didn’t happen on ${petName}’s vet page. You can put it back from there.`);
    }
  }

  async function didntHappen() {
    if (cancelling.current) return;
    cancelling.current = true;
    setSheet(null);
    try {
      // The notes typed so far go with the booking: a cancelled booking refuses a draft. A
      // draft that did not land (it was said) stops here, with the words still on screen.
      if (!(await today.flushDraft())) {
        cancelling.current = false;
        return;
      }
      await cancelVetAppointment(appointment!.id);
    } catch (err) {
      cancelling.current = false;
      console.warn('[today-visit] cancel failed:', err);
      Alert.alert('Couldn’t remove it', 'The appointment is still here. Try that again in a moment.');
      return;
    }
    syncPendingVetAppointments().catch(console.error);
    showSnackbar({
      message: cancelledSnackCopy('didnt', appointment!.scheduled_at, appointment!.reason ?? null),
      actionLabel: 'Undo',
      onAction: () => void putBack(),
    });
    // The page has nothing left to show: back to where the owner came from.
    if (router.canGoBack()) router.back();
    else router.replace('/vet-visits');
  }

  function changeAppointment() {
    setSheet(null);
    void today.flushDraft();
    router.push(`/vet-visits/edit-appointment?appointment=${encodeURIComponent(appointment!.id)}` as never);
  }

  const openQuestion = sheet?.kind === 'question' ? today.questions.find((q) => q.id === sheet.id) ?? null : null;

  return (
    <>
      <KeyboardAvoidingView style={styles.fill} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView
          contentContainerStyle={styles.scroll}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
        >
          <TodayFace
            petName={petName}
            eyebrow={eyebrow}
            spoken={spoken}
            subtitle={subtitle}
            draft={today.draft}
            onChangeDraft={today.changeDraft}
            onDraftBlur={() => void today.flushDraft()}
            questions={today.questions}
            onToggleQuestion={questionEdits.toggleAsked}
            onOpenQuestion={(q) => setSheet({ kind: 'question', id: q.id })}
            onAddQuestion={() => setSheet({ kind: 'add' })}
            registerQuestionRow={(questionId, node) => {
              if (node) questionRows.current.set(questionId, node);
              else questionRows.current.delete(questionId);
            }}
            paperworkCount={today.paperworkCount}
            onAddPaperwork={() => void today.photographPaperwork()}
            capturing={today.capturing}
            trial={today.trial}
            verdict={today.verdict}
            planLine={pendingPlanLine(today.plan)}
            onVerdict={today.chooseVerdict}
            onExtend={today.chooseExtension}
            extendedTotalDays={today.plan?.verdict === 'extended' ? today.plan.totalDays : null}
            draftFailing={today.draftFailing}
            saving={today.saving}
            onSave={today.save}
          />
        </ScrollView>
      </KeyboardAvoidingView>

      {/* One sheet at a time, each mounted only while it is up (CV-11.4). */}
      {openQuestion ? (
        <QuestionSheet
          visible
          question={openQuestion}
          face="today"
          online={online}
          onReword={(text) => questionEdits.reword(openQuestion.id, text)}
          onAnswer={(text) => questionEdits.answer(openQuestion.id, text)}
          onSetAsked={(asked) => questionEdits.setAsked(openQuestion.id, asked)}
          onRemove={() => {
            setSheet(null);
            void questionEdits.remove(openQuestion);
          }}
          onClose={closeQuestion}
        />
      ) : sheet?.kind === 'add' ? (
        <AddQuestionSheet
          visible
          face="today"
          petName={petName}
          existingCount={today.questions.length}
          onClose={() => setSheet(null)}
          onSubmit={questionEdits.add}
        />
      ) : sheet?.kind === 'menu' ? (
        <BookingMenuSheet
          petName={petName}
          onChange={changeAppointment}
          onDidntHappen={() => void didntHappen()}
          onClose={() => setSheet(null)}
        />
      ) : today.endAsk ? (
        <EndTrialReasonSheet
          petName={petName}
          copy={today.endAsk.copy}
          prompt={today.endAsk.prompt}
          onKeep={() => today.answerEndAsk(null)}
          onEnd={(reason) => today.answerEndAsk(reason)}
        />
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  fill: {
    flex: 1,
  },
  scroll: {
    paddingHorizontal: theme.space3,
    paddingBottom: theme.space5,
  },
});
