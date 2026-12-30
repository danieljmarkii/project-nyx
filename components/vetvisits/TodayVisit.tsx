import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Alert, KeyboardAvoidingView, Linking, Platform, ScrollView, Share, StyleSheet, type HostInstance, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { theme } from '../../constants/theme';
import { useBookedVisit } from '../../hooks/useBookedVisit';
import { useIsOnline } from '../../hooks/useIsOnline';
import { useTodayVisit } from '../../hooks/useTodayVisit';
import { useVisitQuestionEdits } from '../../hooks/useVisitQuestionEdits';
import { focusAccessibility } from '../../lib/a11yFocus';
import { syncPendingVetAppointments } from '../../lib/sync';
import { reportHref } from '../../lib/reportRoute';
import { buildRundown, rundownToPlainText } from '../../lib/rundown';
import {
  buildAppointmentView,
  cancelVetAppointment,
  cancelledSnackCopy,
  formatVisitDate,
  formatVisitWeekday,
  formatWhereLine,
  isPhantomRecheckBooking,
  localDateKey,
  restoreVetAppointment,
} from '../../lib/vetVisits';
import { pendingPlanLine } from '../../lib/visitDaySave';
import { petRundownHref, vetPageHref } from '../../lib/visitPageDoors';
import { visitClipsHistoryHref } from '../../lib/historyDoors';
import { resolveRecordPetName, usePetStore } from '../../store/petStore';
import { useSnackbarStore } from '../../store/snackbarStore';
import { AddQuestionSheet } from './AddQuestionSheet';
import { RecheckQuestions } from '../trialScreen/RecheckQuestions';
import { WorthRaisingList } from './WorthRaisingList';
import { BookedFace } from './BookedFace';
import { BookingMenuSheet } from './BookingMenuSheet';
import { EndTrialReasonSheet } from './EndTrialReasonSheet';
import { QuestionSheet } from './QuestionSheet';
import { TodayFace } from './TodayFace';
import { ToShowTheVetBlock } from './ToShowTheVetBlock';
import { VisitReports } from './VisitReports';
import { SheetPresence, useSheetSlot } from '../motion/RisingSheet';

// The one page over a booking that is not a visit yet (Correct the visit row 11, CUL-2929;
// spec §4.5, CV-11). `app/vet-visits/[id].tsx` mounts this when its id answers as a booking
// rather than a visit; the reads and the one write are `hooks/useTodayVisit.ts`, the
// drawing is `TodayFace`.
//
// TWO FACES, ONE HOST (row 12, CUL-2930; CV-12). Ahead of its local day the booking is drawn
// by `BookedFace`: what to raise, notes, the reminder's state, the rundown link and the
// report. On or past it, by `TodayFace`. The draft, the questions, ⋯ and the sheets are the
// same code on both, so a page left open across midnight turns on its next focus read.
//
// EXACTLY ONE MODAL (CV-11.4, CUL-662). `sheet` is one value, each sheet is mounted only
// while it is that value (and, since CUL-3176, through its way out), and the reason sheet
// (the hook's `endAsk`) is drawn only once the sheets' slot is empty. Anything a sheet row
// leads to closes the sheet first.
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
  /** The booking's pet once it is read, so the host's Back can land on that pet's vet page. */
  onPet?: (petId: string) => void;
  /**
   * Home's *Add a question* (row 13): true opens the add sheet once the booking is up. The
   * host's ref, cleared here BEFORE the sheet opens (C-22): a re-render never re-opens it.
   */
  askOnArrival?: { current: boolean };
  /** No booking answers this id (cancelled, deleted, or never one). The host decides what a
   *  reminder's stale tap does; called again when the pet list answers. */
  onMissing?: () => void;
}

export function TodayVisit({ bookingId, onTurned, renderState, onMenuChange, onPet, askOnArrival, onMissing }: TodayVisitProps) {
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
  });
  const { appointment, status } = today;
  const isBooked = status === 'ready' && appointment !== null && today.face === 'booked';
  // What the record raises, and the Booked face's reminder state. Read on BOTH faces of a
  // booking (CUL-2825): on the day, *Get ready* lands on the Today face, and the rows the
  // retired Get ready screen led with (a Signal sentence, an appetite check, the trial's
  // line) have to be on the page that goes into the room.
  const booked = useBookedVisit({
    appointment: status === 'ready' ? appointment : null,
    petName: resolveRecordPetName(pets, appointment?.pet_id),
  });
  // Bumped on focus, so *Reports for this visit* re-reads on the way back from the report.
  const [focusTick, setFocusTick] = useState(0);
  useFocusEffect(
    useCallback(() => {
      setFocusTick((n) => n + 1);
    }, []),
  );
  // One share at a time: the row can be pressed twice before the system sheet is up.
  const sharing = useRef(false);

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

  const arrival = useRef({ onPet, onMissing });
  arrival.current = { onPet, onMissing };
  const bookingPetId = appointment?.pet_id ?? null;
  useEffect(() => {
    if (bookingPetId) arrival.current.onPet?.(bookingPetId);
  }, [bookingPetId]);
  const petsLoaded = usePetStore((s) => s.petsLoaded);
  useEffect(() => {
    if (status === 'missing') arrival.current.onMissing?.();
  }, [status, petsLoaded]);
  useEffect(() => {
    if (!ready || !askOnArrival?.current) return;
    askOnArrival.current = false;
    setSheet({ kind: 'add' });
    // The param is spent: a re-focus reads a clean route.
    router.setParams({ ask: undefined });
  }, [ready, askOnArrival]);

  // The open question's id, in a ref so the close handler reads it without an impure updater.
  const openQuestionId = useRef<string | null>(null);
  openQuestionId.current = sheet?.kind === 'question' ? sheet.id : null;
  const closeQuestion = useCallback(() => {
    const row = openQuestionId.current ? questionRows.current.get(openQuestionId.current) : null;
    setSheet(null);
    // VoiceOver's focus returns to the row the sheet was opened from (CV-04.7).
    // The app's own move (CUL-3302, adversarial pass 2): the close can follow the sheet's
    // awaited flush of pending words, so it is skipped while a floor line may speak.
    if (row) setTimeout(() => focusAccessibility(row), 0);
  }, []);

  // The rising sheets' one slot (CUL-3176): held while a sheet is up or on its way out, so
  // the reason sheet, a page sheet outside it, never presents over one (C-14). Asked exactly
  // when the slot below draws something: a question that has gone draws nothing.
  const slot = useSheetSlot(
    sheet?.kind === 'add' ||
      sheet?.kind === 'menu' ||
      (sheet?.kind === 'question' && today.questions.some((q) => q.id === sheet.id)),
  );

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
    // The booking's pet's vet page, never the active pet's (CUL-2825; C-9).
    else router.replace(vetPageHref(appointment!.pet_id));
  }

  function changeAppointment() {
    setSheet(null);
    void today.flushDraft();
    router.push(`/vet-visits/edit-appointment?appointment=${encodeURIComponent(appointment!.id)}` as never);
  }

  // *Copy as text* (CV-12.1, CV-04.6): the rundown of the BOOKING's pet with the owner's
  // questions, through the system share sheet. Shared from over the open menu, which closes
  // once the system sheet has: a share presented while a Modal is dismissing can fail on iOS.
  async function copyAsText() {
    if (sharing.current) return;
    sharing.current = true;
    try {
      // The tiles are built fresh unless the page's own build has answered: one from before
      // a rebuild predates whatever was just logged.
      const rundown =
        (booked.recordState === 'ready' ? booked.rundown : null) ?? (await buildRundown(appointment!.pet_id, petName));
      // With what the page raised, word for word. Rows that have not answered (a build still
      // out, or one that threw) are said to be missing, never left out in silence.
      const raised = { ...booked.worthRaising, unread: booked.recordState !== 'ready' };
      await Share.share({ message: rundownToPlainText(rundown, today.questions, raised) });
    } catch (err) {
      console.warn('[booked-visit] copy as text failed:', err);
      Alert.alert('Couldn’t open sharing', 'Give it another try in a moment.');
    } finally {
      sharing.current = false;
      setSheet(null);
    }
  }

  // The strip's own `when` and `where`, through the same builder, so the page and the row
  // that opened it never disagree about when the visit is (and a recheck the owner has not
  // booked reads as one: CUL-2793's stopgap lives there).
  const view = isBooked ? buildAppointmentView(appointment) : null;
  // A recheck nobody may have booked (CUL-2793): its header says *Not booked yet*, so this
  // face never says *Booked* over it, on screen or to VoiceOver.
  const unbooked = isBooked && isPhantomRecheckBooking(appointment);

  // *To show the vet* (Links PR-09): the BOOKING's pet's clips, on both faces.
  const showVet = ready ? (
    <ToShowTheVetBlock
      petId={appointment.pet_id}
      onOpenLog={(eventId) => router.push(`/event/${eventId}`)}
      // *All N* opens History's With a video or link, on the booking's pet (Links PR-10).
      // Only for a pet History can switch to: `pets` holds no archived pet, and History
      // ignores one it cannot select, so it would land on the ACTIVE pet's clips under this
      // pet's count. Without a live pet, *All N* keeps the block's own in-place list.
      onOpenAll={
        pets.some((p) => p.id === appointment.pet_id)
          ? () => router.push(visitClipsHistoryHref(appointment.pet_id))
          : undefined
      }
      refreshKey={focusTick}
    />
  ) : null;

  const openQuestion = sheet?.kind === 'question' ? today.questions.find((q) => q.id === sheet.id) ?? null : null;

  return (
    <>
      <KeyboardAvoidingView style={styles.fill} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView
          contentContainerStyle={styles.scroll}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
        >
          {view ? (
            <BookedFace
              petName={petName}
              eyebrow={view.when}
              spoken={`${unbooked ? '' : 'Booked, '}${view.when.split(' · ').join(', ')}`}
              unbooked={unbooked}
              subtitle={view.where}
              worthRaising={booked.worthRaising}
              recordState={booked.recordState}
              onRetryRecord={booked.retryRecord}
              questions={today.questions}
              onAddQuestion={() => setSheet({ kind: 'add' })}
              onOpenQuestion={(q) => setSheet({ kind: 'question', id: q.id })}
              registerQuestionRow={(questionId, node) => {
                if (node) questionRows.current.set(questionId, node);
                else questionRows.current.delete(questionId);
              }}
              renderRecheck={(recheck) => (
                <RecheckQuestions
                  recheck={recheck}
                  // The capped dose rows' door, to the BOOKING's pet's list (C-9).
                  onOpenDoses={() => router.push({ pathname: '/trial-exposures', params: { pet: appointment.pet_id } })}
                />
              )}
              draft={today.draft}
              onChangeDraft={today.changeDraft}
              onDraftBlur={() => void today.flushDraft()}
              draftFailing={today.draftFailing}
              reminderStatus={booked.reminder.status}
              reminderTimes={booked.reminder.times}
              onOpenReminderSettings={() => router.push('/settings/notifications')}
              onOpenSystemSettings={() => {
                Linking.openSettings().catch((e) => console.warn('[booked-visit] open settings failed:', e));
              }}
              onOpenRundown={() => router.push(petRundownHref(appointment.pet_id))}
              reports={
                // A report sent for this booking (CV-12.3). The Visited face reads the same
                // booking id, so the row stays once the visit is logged.
                <VisitReports
                  petId={appointment.pet_id}
                  visitId={null}
                  appointmentId={appointment.id}
                  refreshKey={focusTick}
                  onOpenReport={(r) => router.push({ pathname: '/reports/[id]', params: { id: r.id, pet: r.petId } })}
                />
              }
              showVet={showVet}
              // The report of the BOOKING's pet, whichever pet is selected (CUL-1334).
              onSendReport={() => router.push(reportHref(appointment.pet_id))}
            />
          ) : (
            <TodayFace
              petName={petName}
              raised={
                // Nothing to raise and every read answered: no card, so the face is as it
                // was. A read still out, one that failed, or a gap in what could be read
                // each draws, because none of them is a quiet record (C-12).
                booked.worthRaising.rows.length > 0 ||
                booked.worthRaising.signalUnavailable ||
                booked.worthRaising.intakeUnavailable ||
                booked.worthRaising.trialUnavailable ||
                booked.recordState !== 'ready' ? (
                  <View testID="today-section-raised">
                    <WorthRaisingList
                      heading="Worth raising"
                      worthRaising={booked.worthRaising}
                      recordState={booked.recordState === 'ready' ? undefined : booked.recordState}
                      onRetryRecord={booked.retryRecord}
                      questions={[]}
                      onOpenQuestion={() => undefined}
                      petName={petName}
                      renderRecheck={(recheck) => (
                        <RecheckQuestions
                          recheck={recheck}
                          onOpenDoses={() => router.push({ pathname: '/trial-exposures', params: { pet: appointment.pet_id } })}
                        />
                      )}
                    />
                  </View>
                ) : null
              }
              showVet={showVet}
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
          )}
        </ScrollView>
      </KeyboardAvoidingView>

      {/* One sheet at a time, each mounted only while it is up (CV-11.4). The rising sheets
          share one slot (CUL-3176): each is held through its way out, and one asked for
          while another leaves waits for it. The end-of-trial ask is a page sheet, outside. */}
      <SheetPresence onExited={slot.onExited}>
      {openQuestion ? (
        <QuestionSheet
          visible
          question={openQuestion}
          face={today.face}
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
          face={today.face}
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
          onCopyAsText={isBooked ? () => void copyAsText() : undefined}
          onClose={() => setSheet(null)}
        />
      ) : null}
      </SheetPresence>
      {!slot.held && today.endAsk ? (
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
