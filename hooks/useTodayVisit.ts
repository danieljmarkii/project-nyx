import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, AppState } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { endTrialReasonPrompt } from '../components/vetvisits/EndTrialReasonSheet';
import { getDietTrialProgress } from '../lib/analytics';
import type { TrialStopReason } from '../lib/dietTrialCompletion';
import {
  describeActiveTrial,
  getActiveTrialForPet,
  trialEndRefusedNotice,
  type ActiveTrialSummary,
} from '../lib/dietTrialSetup';
import { commitVisit, destructiveConfirm } from '../lib/haptics';
import { syncPendingDietTrials, syncPendingVetAppointments, syncPendingVetVisits } from '../lib/sync';
import { trialEndDayKey, trialStartDayKey } from '../lib/trialWindowDates';
import { windowRefusedLine } from '../lib/trialWindowSheet';
import { endTrialCopy, type EndConfirmCopy, type ExtendWindow, type TrialVerdict } from '../lib/vetVisitPlan';
import {
  NotesDraftRefused,
  formatVisitDate,
  localDateKey,
  parseAppointmentQuestions,
  readAppointmentById,
  saveNotesDraft,
  visitLoggedFrom,
  type AppointmentDetail,
  type AppointmentQuestion,
} from '../lib/vetVisits';
import {
  DaySaveAlreadyLogged,
  saveVisitOnTheDay,
  type DayPlanOutcome,
  type PendingTrialPlan,
} from '../lib/visitDaySave';
import { bookingFace } from '../lib/visitPageDoors';
import { captureVisitPaperwork, readPaperworkFor, rememberPaperwork } from '../lib/visitPaperwork';

// The Today face's reads, its draft and its one write (Correct the visit row 11, CUL-2929;
// spec §4.5, CV-11). The drawing is `components/vetvisits/TodayFace.tsx`; the host that
// mounts both is `TodayVisit.tsx`.
//
// THE DRAFT SAVES AS TYPED (CV-11.3). A keystroke arms a short debounce over
// `saveNotesDraft`; leaving the screen, backgrounding the app and Save each write what the
// debounce still holds. A kill mid-sentence costs at most the last 600 ms of typing.
//
// SEEDED ONCE. The first read fills the field and the question list; a later focus re-read
// never overwrites what the owner has typed since, which on this face is the one thing that
// must not happen.
//
// THE PLAN IS HELD, NOT WRITTEN (CV-11.4). A chip records what the vet decided; *Save* is
// the one write. So an answer can be changed in the room, and a kill before Save leaves the
// trial exactly as it was.

/** How long typing settles before the draft is written: the shipped notes screen's number. */
export const TODAY_DRAFT_DEBOUNCE_MS = 600;

export type TodayStatus =
  | 'loading'
  | 'failed'
  /** Neither a visit nor a live booking answers this id. */
  | 'missing'
  | 'ready';

/** The running trial as the plan row draws it. The trial's own numbers stay its own. */
export interface TodayTrial {
  id: string;
  label: string;
  dayLine: string | null;
  /** The record's window for *Extended*; null when the start cannot be read. */
  window: ExtendWindow | null;
}

/** The reason sheet's content, when *Ended* needs a reason before it can be recorded. */
export interface EndTrialAsk {
  endOn: string;
  copy: EndConfirmCopy;
  prompt: string;
}

interface Args {
  bookingId: string;
  /** The RECORD's pet name, for the sentences this hook says (C-9). */
  petNameOf: (petId: string) => string;
  /** The booking has its visit: the page turns to it. */
  onTurned: (visitId: string, opts: { openTrialSetup: boolean }) => void;
  /** The booking is ahead of its day: the Booked face is not drawn yet (row 12). */
  onBeforeTheDay: (bookingId: string) => void;
}

export interface TodayVisit {
  status: TodayStatus;
  appointment: AppointmentDetail | null;
  retry: () => void;
  draft: string;
  changeDraft: (next: string) => void;
  flushDraft: () => Promise<void>;
  questions: AppointmentQuestion[];
  setQuestions: (next: AppointmentQuestion[]) => void;
  paperworkCount: number;
  capturing: boolean;
  photographPaperwork: () => Promise<void>;
  trial: TodayTrial | null;
  /** The chip that is selected, including *Extended* before a length is chosen. */
  verdict: TrialVerdict | null;
  /** What Save will write for the trial, or null. */
  plan: PendingTrialPlan | null;
  chooseVerdict: (verdict: TrialVerdict) => void;
  chooseExtension: (totalDays: number) => void;
  endAsk: EndTrialAsk | null;
  answerEndAsk: (reason: TrialStopReason | null) => void;
  saving: boolean;
  save: () => void;
}

export function useTodayVisit({ bookingId, petNameOf, onTurned, onBeforeTheDay }: Args): TodayVisit {
  const [status, setStatus] = useState<TodayStatus>('loading');
  const [appointment, setAppointment] = useState<AppointmentDetail | null>(null);
  const [draft, setDraft] = useState('');
  const [questions, setQuestions] = useState<AppointmentQuestion[]>([]);
  const [paperwork, setPaperwork] = useState<string[]>([]);
  const [capturing, setCapturing] = useState(false);
  const [activeTrial, setActiveTrial] = useState<ActiveTrialSummary | null>(null);
  const [verdict, setVerdict] = useState<TrialVerdict | null>(null);
  const [plan, setPlan] = useState<PendingTrialPlan | null>(null);
  const [endAsk, setEndAsk] = useState<EndTrialAsk | null>(null);
  const [saving, setSaving] = useState(false);

  // Refs, so a timer, the app-state listener and Save read what is true now rather than
  // what was captured when they were scheduled.
  const pendingDraft = useRef<string | null>(null);
  const draftNow = useRef('');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const seeded = useRef(false);
  const refusalSaid = useRef(false);
  // Claimed synchronously: two taps in one frame both read `saving` as false.
  const savingRef = useRef(false);
  // Set once the visit exists, so nothing here writes to the booking's draft again.
  const turned = useRef(false);
  const callbacks = useRef({ onTurned, onBeforeTheDay, petNameOf });
  callbacks.current = { onTurned, onBeforeTheDay, petNameOf };

  const flushDraft = useCallback(async () => {
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    const text = pendingDraft.current;
    if (text === null || turned.current) return;
    pendingDraft.current = null;
    try {
      await saveNotesDraft(bookingId, text);
      syncPendingVetAppointments().catch(console.error);
    } catch (err) {
      console.warn('[today-visit] draft save failed:', err);
      if (err instanceof NotesDraftRefused) {
        // CV-04.4: the booking's visit is saved, or it was marked as not happening, on
        // another screen or phone. Said once: every later keystroke refuses the same way.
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
      // Kept for the next flush, and said: the line under the field says it is saving.
      if (pendingDraft.current === null) pendingDraft.current = text;
      Alert.alert(
        'Your notes aren’t saving',
        'What you’ve typed is still on screen. Copy it somewhere safe, then leave and come back to try again.',
      );
    }
  }, [bookingId]);

  const load = useCallback(async () => {
    try {
      const row = await readAppointmentById(bookingId);
      if (!row) {
        setAppointment(null);
        setStatus('missing');
        return;
      }
      const loggedAs = visitLoggedFrom(row);
      if (loggedAs) {
        turned.current = true;
        callbacks.current.onTurned(loggedAs, { openTrialSetup: false });
        return;
      }
      if (bookingFace(row.scheduled_at) === 'booked') {
        callbacks.current.onBeforeTheDay(row.id);
        return;
      }
      // Neither read below may blank the face: paperwork falls back to none remembered and
      // the trial to no plan row, which claims nothing.
      const [groups, running] = await Promise.all([
        readPaperworkFor(row.id).catch((err) => {
          console.warn('[today-visit] paperwork read failed:', err);
          return [] as string[];
        }),
        getActiveTrialForPet(row.pet_id).catch((err) => {
          console.warn('[today-visit] trial read failed:', err);
          return null;
        }),
      ]);
      setAppointment(row);
      setPaperwork(groups);
      setActiveTrial(running);
      // A choice about a trial that is no longer the running one is dropped: Save must
      // never end or move a trial the row on screen does not name.
      setPlan((p) => (p && p.trialId !== running?.id ? null : p));
      setVerdict((v) => (running ? v : null));
      if (!seeded.current) {
        seeded.current = true;
        draftNow.current = row.notes_draft ?? '';
        setDraft(draftNow.current);
        setQuestions(parseAppointmentQuestions(row.questions));
      }
      setStatus('ready');
    } catch (err) {
      console.warn('[today-visit] read failed:', err);
      setStatus('failed');
    }
  }, [bookingId]);

  useFocusEffect(
    useCallback(() => {
      void load();
      // Leaving the screen writes what the debounce still holds.
      return () => {
        void flushDraft();
      };
    }, [load, flushDraft]),
  );

  // Backgrounding is the last moment the app is sure to run before a kill.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (next) => {
      if (next !== 'active') void flushDraft();
    });
    return () => {
      sub.remove();
      if (timer.current) clearTimeout(timer.current);
    };
  }, [flushDraft]);

  const changeDraft = useCallback(
    (next: string) => {
      draftNow.current = next;
      setDraft(next);
      pendingDraft.current = next;
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => void flushDraft(), TODAY_DRAFT_DEBOUNCE_MS);
    },
    [flushDraft],
  );

  const photographPaperwork = useCallback(async () => {
    if (!appointment || capturing) return;
    setCapturing(true);
    try {
      // The RECORD's pet, read with the booking, never the active pet (CV-02.7).
      const { groupId, skipped } = await captureVisitPaperwork(appointment.pet_id);
      if (groupId) {
        await rememberPaperwork(appointment.id, groupId);
        setPaperwork((prev) => (prev.includes(groupId) ? prev : [...prev, groupId]));
      }
      if (skipped) Alert.alert('Some files were skipped', skipped);
    } catch (err) {
      console.warn('[today-visit] paperwork capture failed:', err);
      Alert.alert('That didn’t save', 'Something went wrong saving that photo. Give it another try.');
    } finally {
      setCapturing(false);
    }
  }, [appointment, capturing]);

  const trial: TodayTrial | null = activeTrial
    ? {
        id: activeTrial.id,
        label: activeTrial.foodLabel?.trim() || 'Diet trial',
        // Day math through the one shared helper (B-421), never re-derived here.
        dayLine: describeActiveTrial(activeTrial).dayLine,
        window: extendWindowOf(activeTrial),
      }
    : null;

  const chooseVerdict = useCallback(
    (next: TrialVerdict) => {
      if (!activeTrial || !appointment || savingRef.current) return;
      const trialId = activeTrial.id;
      if (next === 'keep' || next === 'switched') {
        setVerdict(next);
        setPlan({ verdict: next, trialId });
        return;
      }
      if (next === 'extended') {
        // Opens the panel and records nothing: the length is the answer.
        setVerdict('extended');
        setPlan(null);
        return;
      }
      // *Ended*. ONE day value, named in the confirm and handed to Save: computed twice,
      // the day on screen and the day written can straddle midnight.
      const endOn = localDateKey(new Date());
      const copy = endTrialCopy({
        foodLabel: activeTrial.foodLabel,
        petName: callbacks.current.petNameOf(appointment.pet_id),
        endLabel: formatVisitDate(endOn),
      });
      const { complete, dayLine } = describeActiveTrial(activeTrial);
      const ask: EndTrialAsk = { endOn, copy, prompt: endTrialReasonPrompt(dayLine, complete) };
      if (!complete) {
        // Before the target the reason is what the vet report prints (CUL-1090), so the
        // sheet stands in for the confirm. Nothing is recorded until it answers.
        setEndAsk(ask);
        return;
      }
      // At or past the target *End it* stays one tap to `completed`, with the door a pet
      // refusing the diet on day 60 of 56 needs (PM, 2026-10-19).
      Alert.alert(copy.title, copy.body, [
        { text: copy.keepLabel, style: 'cancel' },
        { text: 'Something got in the way', onPress: () => setEndAsk(ask) },
        {
          text: copy.confirmLabel,
          style: 'destructive',
          onPress: () => {
            destructiveConfirm();
            setVerdict('ended');
            setPlan({ verdict: 'ended', trialId, endOn, reason: 'completed' });
          },
        },
      ]);
    },
    [activeTrial, appointment],
  );

  const answerEndAsk = useCallback(
    (reason: TrialStopReason | null) => {
      const ask = endAsk;
      setEndAsk(null);
      // *Keep it* and Cancel leave the row exactly as it was.
      if (!ask || !reason || !activeTrial) return;
      destructiveConfirm();
      setVerdict('ended');
      setPlan({ verdict: 'ended', trialId: activeTrial.id, endOn: ask.endOn, reason });
    },
    [endAsk, activeTrial],
  );

  const chooseExtension = useCallback(
    (totalDays: number) => {
      if (!activeTrial) return;
      setVerdict('extended');
      setPlan({
        verdict: 'extended',
        trialId: activeTrial.id,
        totalDays,
        // The helper every reader uses for the same total, so this line and the trial
        // screen name one day.
        endDayKey: trialEndDayKey(trialStartDayKey(activeTrial.startedAt), totalDays),
      });
    },
    [activeTrial],
  );

  const runSave = useCallback(async () => {
    if (savingRef.current || !appointment) return;
    savingRef.current = true;
    setSaving(true);
    // Save carries the notes as they stand, so the draft's own write is not needed and
    // must not land after the visit exists (it would be refused, and say so).
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    const heldDraft = pendingDraft.current;
    pendingDraft.current = null;
    const petName = callbacks.current.petNameOf(appointment.pet_id);
    try {
      const result = await saveVisitOnTheDay({
        appointment,
        notes: draftNow.current,
        paperwork,
        plan,
      });
      turned.current = true;
      commitVisit();
      // The visit first, then the booking that names it: the server's same-pet guard looks
      // the visit up, so a booking that lands first is refused.
      syncPendingVetVisits()
        .then(() => syncPendingVetAppointments())
        .catch(console.error);
      if (plan) syncPendingDietTrials().catch(console.error);
      sayPlanOutcome(result.plan, petName);
      if (result.paperworkUnlinked > 0) {
        Alert.alert(
          'The visit is saved',
          `Some of the paperwork is in ${petName}’s Vet Files but not under this visit yet. You can file it under the visit from there.`,
        );
      }
      callbacks.current.onTurned(result.visitId, { openTrialSetup: result.plan.kind === 'switch_pending' });
    } catch (err) {
      console.warn('[today-visit] save failed:', err);
      if (err instanceof DaySaveAlreadyLogged) {
        const visitId = err.visitId;
        // Not turned automatically: what is typed here is on no record, and the owner needs
        // the chance to copy it before the field goes.
        Alert.alert(
          'This visit was already saved',
          'It was saved from another screen or phone, so nothing here was added to it. Copy anything new from your notes before you open it.',
          [
            { text: 'Stay here', style: 'cancel' },
            {
              text: 'Open the visit',
              onPress: () => {
                turned.current = true;
                callbacks.current.onTurned(visitId, { openTrialSetup: false });
              },
            },
          ],
        );
        return;
      }
      // The draft goes back in the queue, so the words survive a failed Save as they
      // would have without it.
      if (heldDraft !== null && pendingDraft.current === null) {
        pendingDraft.current = heldDraft;
        void flushDraft();
      }
      Alert.alert('That didn’t save', 'Your notes are still here. Try that again in a moment.');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }, [appointment, paperwork, plan, flushDraft]);

  const save = useCallback(() => {
    // *Extended* with no length chosen records nothing. Asked, never dropped silently.
    if (verdict === 'extended' && !plan) {
      Alert.alert(
        'How long is the trial extended?',
        'You picked Extended and no length yet. Choose one, or save the visit and leave the trial as it is.',
        [
          { text: 'Go back', style: 'cancel' },
          { text: 'Save without it', onPress: () => void runSave() },
        ],
      );
      return;
    }
    void runSave();
  }, [verdict, plan, runSave]);

  const retry = useCallback(() => {
    setStatus('loading');
    void load();
  }, [load]);

  return {
    status,
    appointment,
    retry,
    draft,
    changeDraft,
    flushDraft,
    questions,
    setQuestions,
    paperworkCount: paperwork.length,
    capturing,
    photographPaperwork,
    trial,
    verdict,
    plan,
    chooseVerdict,
    chooseExtension,
    endAsk,
    answerEndAsk,
    saving,
    save,
  };
}

/**
 * A plan write that did not land as chosen is said, once, after the visit is saved. The
 * sentences come from the refusal's structured fields, never its message.
 */
function sayPlanOutcome(outcome: DayPlanOutcome, petName: string): void {
  switch (outcome.kind) {
    case 'extend_refused': {
      const r = outcome.refusal;
      Alert.alert(
        'The visit is saved. The trial didn’t change',
        windowRefusedLine({
          reason: r.reason,
          requestedDays: r.requestedDays,
          currentTargetDays: r.currentTargetDays,
          dayCounter: r.dayCounter,
          petName,
        }),
      );
      return;
    }
    case 'end_refused': {
      const notice = trialEndRefusedNotice({ refusal: outcome.refusal, ownerReason: outcome.ownerReason, petName });
      if (notice) Alert.alert(notice.title, notice.body);
      return;
    }
    case 'failed':
      Alert.alert(
        'The visit is saved. The trial didn’t change',
        `What you chose for ${petName}’s trial was not written. The trial is as it was, and you can change it from the trial’s own screen.`,
      );
      return;
    default:
      return;
  }
}

/** The record's window for *Extended*'s panel, off the one shared day counter (B-421). */
function extendWindowOf(trial: ActiveTrialSummary): ExtendWindow | null {
  const progress = getDietTrialProgress(
    { startedAt: trial.startedAt, targetDurationDays: trial.targetDurationDays },
    Date.now(),
  );
  if (!progress) return null;
  return {
    startDayKey: trialStartDayKey(trial.startedAt),
    currentTargetDays: trial.targetDurationDays,
    dayCounter: progress.dayCounter,
  };
}
