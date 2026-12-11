import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, AppState } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { useTodayKey } from './useTodayKey';
import { endTrialReasonPrompt } from '../components/vetvisits/EndTrialReasonSheet';
import type { TodayFaceTrial } from '../components/vetvisits/TodayFace';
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
  bookingVisitDay,
  planFitsTrial,
  saveVisitOnTheDay,
  type DayPlanOutcome,
  type PendingTrialPlan,
} from '../lib/visitDaySave';
import { bookingFace } from '../lib/visitPageDoors';
import { clearCareVisitTicksFor } from '../lib/careVisitConcerns';
import { forgetDayPlan, readDayPlan, rememberDayPlan } from '../lib/visitDayPlan';
import {
  captureVisitPaperwork,
  paperworkNotRememberedNotice,
  readPaperworkFor,
  rememberPaperwork,
} from '../lib/visitPaperwork';
import { currentSignOutEpoch } from '../lib/signOutEpoch';

// The Today face's reads, its draft and its one write (Correct the visit row 11, CUL-2929;
// spec §4.5, CV-11). The drawing is `components/vetvisits/TodayFace.tsx`; the host that
// mounts both is `TodayVisit.tsx`.
//
// A BOOKING AHEAD OF ITS DAY IS READ HERE TOO (row 12, CUL-2930). It shares the draft and the
// questions, so `face` says which face the host draws; the Booked face's own reads (what the
// record would raise, the reminder's state) are `hooks/useBookedVisit.ts`.
//
// THE DRAFT SAVES AS TYPED (CV-11.3). A keystroke arms a short debounce over
// `saveNotesDraft`; leaving the screen, backgrounding the app and Save each write what the
// debounce still holds. A kill mid-sentence costs at most the last 600 ms of typing.
//
// SEEDED ONCE. The first read fills the field and the question list; a later focus re-read
// never overwrites what the owner has typed since, which on this face is the one thing that
// must not happen. The one case a re-read does fill the field is when it holds nothing the
// booking does not already have and the booking's draft was changed somewhere else
// (adversarial pass 1, B2 on CUL-2930).
//
// THE PLAN IS HELD, NOT WRITTEN (CV-11.4). A chip records what the vet decided; *Save* is
// the one write, so an answer can be changed in the room. The held choice rests beside the
// draft (`lib/visitDayPlan.ts`): leaving the page or a kill keeps it, and the face restores
// it for the trial it was made about.
//
// A HELD CHOICE NEVER GOES QUIETLY (adversarial pass 1, B1). It can carry why a diet ended.
// When a re-read finds its trial is no longer the running one, the row goes back to rest
// AND the owner is told; a Save that could not write it says so; a booking found already
// saved says the choice was not written.

/** How long typing settles before the draft is written: the shipped notes screen's number. */
export const TODAY_DRAFT_DEBOUNCE_MS = 600;

export type TodayStatus =
  | 'loading'
  | 'failed'
  /** Neither a visit nor a live booking answers this id. */
  | 'missing'
  | 'ready';

/** The running trial as the plan row draws it. The trial's own numbers stay its own. */
export type TodayTrial = TodayFaceTrial;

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
}

export interface TodayVisitState {
  status: TodayStatus;
  /**
   * Which face the booking shows, by the clock at the last read (row 12, CUL-2930): `booked`
   * ahead of its local day, `today` on or past it. The draft and the questions are the same
   * on both; the paperwork, the plan and Save are the Today face's alone.
   */
  face: 'booked' | 'today';
  appointment: AppointmentDetail | null;
  retry: () => void;
  draft: string;
  changeDraft: (next: string) => void;
  /** Writes what the debounce holds. False when the write did not land (it was said). */
  flushDraft: () => Promise<boolean>;
  /** The last draft write failed: the line under the field stops saying it is saving. */
  draftFailing: boolean;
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
  /** The length on the *Extended* panel, or null while there is none the trial can take. */
  chooseExtension: (totalDays: number | null) => void;
  endAsk: EndTrialAsk | null;
  answerEndAsk: (reason: TrialStopReason | null) => void;
  saving: boolean;
  save: () => void;
}

export function useTodayVisit({ bookingId, petNameOf, onTurned }: Args): TodayVisitState {
  const [status, setStatus] = useState<TodayStatus>('loading');
  const [face, setFace] = useState<'booked' | 'today'>('today');
  const [appointment, setAppointment] = useState<AppointmentDetail | null>(null);
  const [draft, setDraft] = useState('');
  const [questions, setQuestions] = useState<AppointmentQuestion[]>([]);
  const [paperwork, setPaperwork] = useState<string[]>([]);
  const [capturing, setCapturing] = useState(false);
  const [activeTrial, setActiveTrial] = useState<ActiveTrialSummary | null>(null);
  const [verdict, setVerdict] = useState<TrialVerdict | null>(null);
  const [plan, setPlanState] = useState<PendingTrialPlan | null>(null);
  const [draftFailing, setDraftFailing] = useState(false);
  const [endAsk, setEndAsk] = useState<EndTrialAsk | null>(null);
  const [saving, setSaving] = useState(false);

  // Refs, so a timer, the app-state listener and Save read what is true now rather than
  // what was captured when they were scheduled.
  const pendingDraft = useRef<string | null>(null);
  const draftNow = useRef('');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const seeded = useRef(false);
  // Whether this page is the focused one: the midnight re-read runs only then (CUL-2954).
  const focusedRef = useRef(false);
  // What the booking's draft held when this page last read or wrote it. The field is "its
  // own" whenever it differs from this.
  const lastStored = useRef('');
  // Moves on every keystroke and every write that lands, so a read can tell whether the
  // row it holds was taken before either.
  const draftEpoch = useRef(0);
  const refusalSaid = useRef(false);
  // Claimed synchronously: two taps in one frame both read `saving` as false.
  const savingRef = useRef(false);
  // Set once the visit exists, so nothing here writes to the booking's draft again.
  const turned = useRef(false);
  const callbacks = useRef({ onTurned, petNameOf });
  callbacks.current = { onTurned, petNameOf };
  // The draft write in flight, so Save waits for it instead of racing it.
  const flushing = useRef<Promise<boolean> | null>(null);
  // Said once per failing spell: the debounce would otherwise repeat it every 600 ms.
  const failureSaid = useRef(false);
  // The held choice and the label of the trial it names, read by the re-read and by Save.
  const planRef = useRef<PendingTrialPlan | null>(null);
  const planLabel = useRef<string | null>(null);
  const restored = useRef(false);
  // Said once per failing spell, like the notes: every chip tap would otherwise repeat it.
  const planFailureSaid = useRef(false);
  // A new booking starts a new spell: one booking's failure never silences the next one's.
  useEffect(() => {
    planFailureSaid.current = false;
  }, [bookingId]);
  // The pet of the booking as last read, so a re-read that finds it gone can still name it.
  const lastPetId = useRef<string | null>(null);

  /**
   * Hold a choice (or none), on screen and beside the draft. A hold that does not land leaves
   * the booking's earlier choice in the store, which a relaunch would restore in its place
   * (CUL-2975): said once per failing spell, so the owner saves before leaving.
   */
  const holdPlan = useCallback(
    (next: PendingTrialPlan | null) => {
      planRef.current = next;
      setPlanState(next);
      const held = next ? rememberDayPlan(bookingId, next) : forgetDayPlan(bookingId);
      void held.then((landed) => {
        if (landed) {
          planFailureSaid.current = false;
          return;
        }
        if (planFailureSaid.current || turned.current || planRef.current !== next) return;
        planFailureSaid.current = true;
        Alert.alert(
          'Your choice isn’t kept yet',
          'It’s on screen, but if you leave this page before you save, an earlier choice may come back in its place. Save before you go.',
        );
      });
    },
    [bookingId],
  );

  const writeDraft = useCallback(
    async (text: string, silent: boolean): Promise<boolean> => {
      try {
        await saveNotesDraft(bookingId, text);
        lastStored.current = text;
        draftEpoch.current += 1;
        failureSaid.current = false;
        setDraftFailing(false);
        syncPendingVetAppointments().catch(console.error);
        return true;
      } catch (err) {
        console.warn('[today-visit] draft save failed:', err);
        // The visit was saved while this write was on its way: the notes went with it.
        if (turned.current) return true;
        setDraftFailing(true);
        if (err instanceof NotesDraftRefused) {
          // CV-04.4: the booking's visit is saved, or it was marked as not happening, on
          // another screen or phone. Said once: every later keystroke refuses the same way.
          if (!refusalSaid.current && !silent) {
            refusalSaid.current = true;
            Alert.alert(
              err.reason === 'logged' ? 'This visit is already saved' : 'This appointment was marked as not happening',
              err.reason === 'logged'
                ? 'Your notes are on the visit now, so what you type here isn’t saving. Copy anything new, then open the visit and add it to its notes.'
                : 'What you type here isn’t saving. Copy anything new, then put the appointment back from the vet page.',
            );
          }
          return false;
        }
        // Kept for the next flush, and said once: the line under the field stops claiming
        // it is saving until a write lands.
        if (pendingDraft.current === null) pendingDraft.current = text;
        if (!failureSaid.current && !silent) {
          failureSaid.current = true;
          Alert.alert(
            'Your notes aren’t saving',
            'What you’ve typed is still on screen. Copy it somewhere safe. It will try again as you type.',
          );
        }
        return false;
      }
    },
    [bookingId],
  );

  const flush = useCallback(
    async (silent: boolean): Promise<boolean> => {
      if (timer.current) {
        clearTimeout(timer.current);
        timer.current = null;
      }
      // One write at a time, in order: a second flush waits for the first.
      if (flushing.current) await flushing.current;
      const text = pendingDraft.current;
      if (text === null || turned.current) return true;
      pendingDraft.current = null;
      const run = writeDraft(text, silent);
      flushing.current = run;
      try {
        return await run;
      } finally {
        if (flushing.current === run) flushing.current = null;
      }
    },
    [writeDraft],
  );
  const flushDraft = useCallback(() => flush(false), [flush]);

  const load = useCallback(async () => {
    try {
      // Taken BEFORE the read: on the Today face other reads are awaited between this row
      // and the seed, and a keystroke or a write landing in that gap makes the row a stale
      // snapshot. A re-seed from one would put older text back over what was just written
      // (adversarial pass 2, break 1).
      const epochAtRead = draftEpoch.current;
      const row = await readAppointmentById(bookingId);
      if (!row) {
        // Gone, or marked as not happening (the read filters `cancelled_at`), on another
        // screen or phone. A choice still held here can never be written now: said, then
        // dropped, as the logged branch below does (CUL-2951, instance 3).
        const orphan = planRef.current ?? (await readDayPlan(bookingId));
        if (orphan) {
          sayHeldChoiceDropped(heldChoiceSubject(planLabel.current, lastPetId.current, callbacks.current.petNameOf), 'gone');
          holdPlan(null);
          setVerdict(null);
        }
        setAppointment(null);
        setStatus('missing');
        return;
      }
      lastPetId.current = row.pet_id;
      const loggedAs = visitLoggedFrom(row);
      if (loggedAs) {
        turned.current = true;
        // Saved somewhere else with a choice still held here: it was never written, so it
        // is said before the page turns, then dropped.
        const orphan = planRef.current ?? (await readDayPlan(row.id));
        if (orphan) {
          sayChoiceNotWritten(callbacks.current.petNameOf(row.pet_id));
          holdPlan(null);
        }
        // The room's ticks were this booking's: dropped, so no later screen turns them into
        // answers nobody gave (the concerns stay raised on Home).
        void clearCareVisitTicksFor(row.id);
        callbacks.current.onTurned(loggedAs, { openTrialSetup: false });
        return;
      }
      // Seeded ONCE, on either face: a later re-read never overwrites what was typed since.
      const seedOnce = () => {
        const stored = row.notes_draft ?? '';
        if (!seeded.current) {
          seeded.current = true;
          draftNow.current = stored;
          lastStored.current = stored;
          setDraft(stored);
          setQuestions(parseAppointmentQuestions(row.questions));
          return;
        }
        // THE BOOKING HAS OTHER EDITORS until row 13 retires them (the shipped notes screen,
        // a second phone). Notes written there while this page sat underneath are taken up
        // on the way back, but only when this field holds nothing of its own: every word on
        // screen is already on the booking (it equals what was last read or written) and no
        // write is waiting or on its way. Otherwise the field stands, as above. Without
        // this, the next keystroke here wrote the old text over the newer notes.
        const nothingOfItsOwn =
          draftEpoch.current === epochAtRead &&
          draftNow.current === lastStored.current &&
          pendingDraft.current === null &&
          timer.current === null &&
          flushing.current === null;
        if (nothingOfItsOwn && stored !== draftNow.current) {
          draftNow.current = stored;
          lastStored.current = stored;
          setDraft(stored);
        }
      };
      if (bookingFace(row.scheduled_at) === 'booked') {
        // Ahead of its day (row 12): the Booked face. No paperwork, no plan and no Save
        // exist before the room, so none of their reads run; the draft and the questions do.
        // A choice held from the day the booking was on (it was moved ahead since, here or on
        // another phone) has no Save to reach it any more: said, then dropped, so it is never
        // left to wait unseen (CUL-2951, instance 2).
        const orphan = planRef.current ?? (await readDayPlan(row.id));
        if (orphan) {
          sayHeldChoiceDropped(heldChoiceSubject(planLabel.current, row.pet_id, callbacks.current.petNameOf), 'moved');
          holdPlan(null);
          setVerdict(null);
        }
        setAppointment(row);
        seedOnce();
        setFace('booked');
        setStatus('ready');
        return;
      }
      // Neither read below may blank the face: paperwork falls back to none remembered and
      // the trial to no plan row, which claims nothing.
      const [groups, trialRead, stored] = await Promise.all([
        readPaperworkFor(row.id).catch((err) => {
          console.warn('[today-visit] paperwork read failed:', err);
          return [] as string[];
        }),
        // A read that FAILED is not "no trial running" (adversarial pass 2): told apart, so
        // a held choice is never dropped, and never called changed, over a read that did
        // not answer.
        getActiveTrialForPet(row.pet_id).then(
          (trial) => ({ answered: true as const, trial }),
          (err) => {
            console.warn('[today-visit] trial read failed:', err);
            return { answered: false as const, trial: null };
          },
        ),
        restored.current ? Promise.resolve(null) : readDayPlan(row.id),
      ]);
      setAppointment(row);
      setFace('today');
      // Merged, never replaced (CUL-2979): a capture whose pointer did not land lives only on
      // screen, and a refocus that dropped it would leave it unlinked at Save with nothing
      // said. The hook is one booking's, so nothing on screen is another booking's.
      setPaperwork((prev) => [...groups, ...prev.filter((g) => !groups.includes(g))]);
      if (trialRead.answered) {
        // CV-11.4's exemption from D3 is for the trial the vet could have decided about at
        // this visit. A booking answered days late (CV-11.0) is offered the plan only for a
        // trial that had begun by the visit's day; one started since is not this visit's.
        const visitDay = bookingVisitDay(row.scheduled_at);
        const runningNow = trialRead.trial;
        const running = runningNow && trialStartDayKey(runningNow.startedAt) <= visitDay ? runningNow : null;
        setActiveTrial(running);
        const held = restored.current ? planRef.current : stored;
        restored.current = true;
        if (held && (held.trialId !== running?.id || !planFitsTrial(held, running.startedAt))) {
          // The choice no longer fits what this visit's plan is about: its trial is not the
          // running one (ended on another phone or from the Pet tab), the booking moved to
          // a day before it began, or its end day is not one the trial can take. Save must
          // never write it, so the row goes back to rest, and the owner is TOLD: the choice
          // may hold why a diet ended.
          Alert.alert(
            'Your choice for the trial wasn’t kept',
            [
              `What you picked for ${planLabel.current ?? `${callbacks.current.petNameOf(row.pet_id)}’s trial`} wasn’t written, because the trial has changed since you chose.`,
              held.verdict === 'ended' ? 'The reason you gave for ending it was not saved.' : null,
              'Check the plan before you save.',
            ]
              .filter(Boolean)
              .join(' '),
          );
          holdPlan(null);
          setVerdict(null);
        } else if (held) {
          // Restored after leaving or a kill, for the trial it was made about.
          planRef.current = held;
          setPlanState(held);
          setVerdict(held.verdict);
        } else if (!running) {
          setVerdict(null);
        }
        planLabel.current = running?.foodLabel?.trim() || planLabel.current;
      }
      // Unanswered: the trial row, the chip and the held choice all stay as they were (on a
      // first load, no row yet), and the store is left alone for the read that answers.
      seedOnce();
      setStatus('ready');
    } catch (err) {
      console.warn('[today-visit] read failed:', err);
      setStatus('failed');
    }
  }, [bookingId, holdPlan]);

  useFocusEffect(
    useCallback(() => {
      focusedRef.current = true;
      void load();
      // Leaving the screen writes what the debounce still holds.
      return () => {
        focusedRef.current = false;
        void flushDraft();
      };
    }, [load, flushDraft]),
  );

  // A PAGE LEFT OPEN PAST MIDNIGHT IS READ AGAIN (CUL-2954). The face is the clock's
  // (`bookingFace`): the day of the booking turns the Booked face into Today's, and nothing
  // navigates when the phone simply stays on. `useTodayKey` changes at local midnight and on
  // the way back into the app across one; the page re-reads then, while it is the focused one
  // (a page underneath re-reads on its own focus).
  const today = useTodayKey();
  const seenDay = useRef(today);
  useEffect(() => {
    if (seenDay.current === today) return;
    seenDay.current = today;
    if (focusedRef.current) void load();
  }, [today, load]);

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
      // Save has already read the notes: a keystroke now would be on no record, so the
      // field is not editable while it runs, and this refuses the one that slips through.
      if (savingRef.current) return;
      draftEpoch.current += 1;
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
      // Taken before the camera opens: a sign-out while it is up must not see this capture
      // write a pointer, or say anything, into the next account's session (CUL-2979).
      const epoch = currentSignOutEpoch();
      // The RECORD's pet, read with the booking, never the active pet (CV-02.7).
      const { groupId, skipped } = await captureVisitPaperwork(appointment.pet_id);
      if (currentSignOutEpoch() !== epoch) return;
      if (groupId) {
        const remembered = await rememberPaperwork(appointment.id, groupId, epoch);
        setPaperwork((prev) => (prev.includes(groupId) ? prev : [...prev, groupId]));
        // The photo is filed and on screen, so Save links it; only leaving first loses the
        // link, and the owner is told so rather than finding it unlinked later (CUL-2979).
        if (!remembered) {
          const notice = paperworkNotRememberedNotice(callbacks.current.petNameOf(appointment.pet_id));
          Alert.alert(notice.title, notice.body);
        }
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
        holdPlan({ verdict: next, trialId });
        return;
      }
      if (next === 'extended') {
        // Opens the panel and holds nothing yet: the length chosen there is the answer.
        setVerdict('extended');
        holdPlan(null);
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
            holdPlan({ verdict: 'ended', trialId, endOn, reason: 'completed' });
          },
        },
      ]);
    },
    [activeTrial, appointment, holdPlan],
  );

  const answerEndAsk = useCallback(
    (reason: TrialStopReason | null) => {
      const ask = endAsk;
      setEndAsk(null);
      // *Keep it* and Cancel leave the row exactly as it was.
      if (!ask || !reason || !activeTrial) return;
      destructiveConfirm();
      setVerdict('ended');
      holdPlan({ verdict: 'ended', trialId: activeTrial.id, endOn: ask.endOn, reason });
    },
    [endAsk, activeTrial, holdPlan],
  );

  const chooseExtension = useCallback(
    (totalDays: number | null) => {
      if (!activeTrial || savingRef.current) return;
      // The panel reports as its choice moves. A report that arrives after another chip was
      // chosen is not an answer to anything.
      const current = planRef.current;
      if (current && current.verdict !== 'extended') return;
      if (totalDays === null) {
        if (current) holdPlan(null);
        return;
      }
      if (current?.verdict === 'extended' && current.totalDays === totalDays) return;
      holdPlan({
        verdict: 'extended',
        trialId: activeTrial.id,
        totalDays,
        // The helper every reader uses for the same total, so this line and the trial
        // screen name one day.
        endDayKey: trialEndDayKey(trialStartDayKey(activeTrial.startedAt), totalDays),
      });
    },
    [activeTrial, holdPlan],
  );

  const runSave = useCallback(async () => {
    if (savingRef.current || !appointment) return;
    savingRef.current = true;
    setSaving(true);
    // Save carries the notes as they stand, so the draft's own write is not needed. One
    // already on its way is waited for, so it cannot land after the visit exists.
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    if (flushing.current) await flushing.current.catch(() => false);
    const heldDraft = pendingDraft.current;
    pendingDraft.current = null;
    const petName = callbacks.current.petNameOf(appointment.pet_id);
    const held = planRef.current;
    // The trial read never answered on this visit to the page, so a choice held from before
    // was never put back on screen. It is not written unseen: it is said after the Save.
    const unseen = restored.current ? null : await readDayPlan(appointment.id);
    try {
      const result = await saveVisitOnTheDay({
        appointment,
        notes: draftNow.current,
        paperwork,
        plan: held,
      });
      turned.current = true;
      planRef.current = null;
      commitVisit();
      // The room's ticks on Home's concerns were this booking's and it is a visit now. This
      // face writes no *Talked about it* (PM, 2026-11-30, call B), so they are dropped and
      // the concerns stay raised on Home: the louder side. Left behind, a later *Done* on the
      // shipped capture screen would have turned them into answers nobody gave that day.
      void clearCareVisitTicksFor(appointment.id);
      // The visit first, then the booking that names it: the server's same-pet guard looks
      // the visit up, so a booking that lands first is refused.
      syncPendingVetVisits()
        .then(() => syncPendingVetAppointments())
        .catch(console.error);
      if (held) syncPendingDietTrials().catch(console.error);
      if (unseen) {
        sayChoiceNotWritten(petName);
        void forgetDayPlan(appointment.id);
      }
      sayAfterSave(result.plan, result.paperworkUnlinked, petName);
      callbacks.current.onTurned(result.visitId, { openTrialSetup: result.plan.kind === 'switch_pending' });
    } catch (err) {
      console.warn('[today-visit] save failed:', err);
      if (err instanceof DaySaveAlreadyLogged) {
        const visitId = err.visitId;
        // Not turned automatically: what is typed here is on no record, and the owner needs
        // the chance to copy it before the field goes.
        Alert.alert(
          'This visit was already saved',
          held
            ? `It was saved from another screen or phone, so nothing here was added to it, and what you chose for ${petName}’s trial was not written. Copy anything new from your notes before you open it.`
            : 'It was saved from another screen or phone, so nothing here was added to it. Copy anything new from your notes before you open it.',
          [
            { text: 'Stay here', style: 'cancel' },
            {
              text: 'Open the visit',
              onPress: () => {
                turned.current = true;
                holdPlan(null);
                // The room's ticks go with the booking's turn, as on a Save from here.
                void clearCareVisitTicksFor(appointment.id);
                callbacks.current.onTurned(visitId, { openTrialSetup: false });
              },
            },
          ],
        );
        return;
      }
      // The draft goes back in the queue, so the words survive a failed Save as they would
      // have without it. Silently: this failure is said once, below.
      if (heldDraft !== null && pendingDraft.current === null) {
        pendingDraft.current = heldDraft;
        void flush(true);
      }
      Alert.alert('That didn’t save', 'Your notes are still here. Try that again in a moment.');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }, [appointment, paperwork, flush, holdPlan]);

  const save = useCallback(() => {
    // *Extended* with no length chosen records nothing. Asked, never dropped silently.
    if (verdict === 'extended' && !plan) {
      Alert.alert(
        'How long is the trial extended?',
        'You picked Extended and no length yet. Choose one under the trial, or save the visit and leave the trial as it is.',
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
    face,
    appointment,
    retry,
    draft,
    changeDraft,
    flushDraft,
    draftFailing,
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
 * What Save could not do as asked, said ONCE, after the visit is saved. One alert: two in a
 * row over a page that is turning read as two problems. The sentences come from the
 * refusal's structured fields, never its message.
 */
function sayAfterSave(outcome: DayPlanOutcome, paperworkUnlinked: number, petName: string): void {
  const plan = planOutcomeNotice(outcome, petName);
  const paperwork =
    paperworkUnlinked > 0
      ? `Some of the paperwork is in ${petName}’s Vet Files but not under this visit yet. You can file it under the visit from there.`
      : null;
  if (!plan && !paperwork) return;
  Alert.alert(plan?.title ?? 'The visit is saved', [plan?.body, paperwork].filter(Boolean).join('\n\n'));
}

function planOutcomeNotice(outcome: DayPlanOutcome, petName: string): { title: string; body: string } | null {
  switch (outcome.kind) {
    case 'extend_refused': {
      const r = outcome.refusal;
      return {
        title: 'The visit is saved. The trial didn’t change',
        body: windowRefusedLine({
          reason: r.reason,
          requestedDays: r.requestedDays,
          currentTargetDays: r.currentTargetDays,
          dayCounter: r.dayCounter,
          petName,
        }),
      };
    }
    case 'end_refused':
      return (
        trialEndRefusedNotice({ refusal: outcome.refusal, ownerReason: outcome.ownerReason, petName }) ?? {
          // The trial is not on this phone at all, so there is no first ending to quote.
          title: 'The visit is saved. The trial didn’t change',
          body: `${petName}’s trial could not be found, so what you chose for it was not written.`,
        }
      );
    case 'not_written':
      return {
        title: 'The visit is saved. The trial didn’t change',
        body: `What you chose for ${petName}’s trial did not fit the trial as it stands now, so it was not written. You can change the trial from its own screen.`,
      };
    case 'trial_changed':
      return {
        title: 'The visit is saved. The trial didn’t change',
        body: `The trial you chose for is no longer the one running for ${petName}, so what you picked was not written. You can change the running trial from its own screen.`,
      };
    case 'failed':
      return {
        title: 'The visit is saved. Check the trial',
        body: `What you chose for ${petName}’s trial may not have been written. Open the trial’s own screen to see where it stands.`,
      };
    default:
      return null;
  }
}

/** Whose trial a dropped choice was about: the trial's label, else the pet's, else plainly. */
function heldChoiceSubject(
  label: string | null,
  petId: string | null,
  petNameOf: (petId: string) => string,
): string {
  if (label) return label;
  return petId ? `${petNameOf(petId)}’s trial` : 'the trial';
}

/**
 * A held choice that can no longer reach a Save (CUL-2951): the booking moved off its day, or
 * it is gone or marked as not happening. Nothing was written, and the owner is told so, once,
 * because the choice may hold why a diet ended.
 */
function sayHeldChoiceDropped(subject: string, why: 'moved' | 'gone'): void {
  Alert.alert(
    'Your choice for the trial wasn’t kept',
    why === 'moved'
      ? `What you picked for ${subject} wasn’t written, because the appointment moved off today. Pick it again on the day of the visit.`
      : `What you picked for ${subject} wasn’t written, because this appointment is no longer on the calendar. You can change the trial from its own screen.`,
  );
}

/** A booking found already saved while a choice was still held here. */
function sayChoiceNotWritten(petName: string): void {
  Alert.alert(
    'The visit is saved. The trial didn’t change',
    `What you chose for ${petName}’s trial on this booking was not written. You can change the trial from its own screen.`,
  );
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
