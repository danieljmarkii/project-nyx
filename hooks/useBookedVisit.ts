import { useCallback, useEffect, useRef, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { useAppReturn } from './useAppReturn';
import { useRebuildAt } from './useRebuildAt';
import { readVetReminderStatus, type VetReminderStatus } from './useVetReminders';
import type { WorthRaising } from '../lib/getReady';
import { askSignalAgain, buildForAppointment, signalKey } from '../lib/getReadyBuild';
import { buildRundown, type Rundown } from '../lib/rundown';
import { onSignalAnswered } from '../lib/signal';
import { describeReminderInstant, upcomingReminderInstants } from '../lib/vetReminders';
import { readReminderInputs, type AppointmentDetail } from '../lib/vetVisits';
import { allFromBefore, atTheClock, carryUnanswered } from '../lib/worthRaisingCarry';
import { useSyncStore } from '../store/syncStore';

// The Booked face's own reads (Correct the visit row 12, CUL-2930; spec §4.5, CV-12): what
// the record would raise before this visit, and whether this phone will remind the owner
// about it. The booking, its draft and its questions are `useTodayVisit`'s; the drawing is
// `components/vetvisits/BookedFace.tsx`.
//
// WHAT THE RECORD RAISES IS GET READY'S BUILD, CALLED, NEVER COPIED (CV-12.2). The rows come
// from `lib/getReadyBuild.ts`, the one builder Get ready uses, over the rundown of the
// BOOKING's pet (C-9). It reads the Signal's cache directly and asks no model anything
// (AC 4), and a Signal, an eating check or a trial that did not answer comes back as its own flag,
// which the list names (C-12).
//
// THREE STATES, NEVER TWO (C-12). `loading` while a build is out (the first, a retry, and
// each rebuild on focus or on the way back into the app), `failed` when it threw,
// `ready` with rows. An empty list is drawn only for `ready`: a build that has not answered
// is not a quiet record, and the owner is about to walk into an exam room on what this says.
//
// BACK IN THE APP IS A REBUILD TOO (CUL-2952). Unlocking the phone is not a focus event, and
// the intake sentence moves with the clock: the softer line at 20 hours is the floor ask at
// 24. So the rows and the reminder are read again on the switch to `active`
// (`useAppReturn`), while this page is the focused one.
//
// A REBUILD THAT FAILS WITHDRAWS NOTHING (CUL-2952). The rows already on screen stay, under
// a line saying they are from before and may be out of date: a safety row the owner has
// read is never taken away by a read error. Only rows built for THIS booking and pet are
// kept; a first build that fails has none, and draws none. The same holds for a rebuild
// that ANSWERS with a read missing (the Signal's cache unread on a clinic's Wi-Fi): the rows
// that read gave last time are carried, each marked as read earlier
// (`lib/worthRaisingCarry.ts`).
//
// AND A PAGE LEFT OPEN REBUILDS AS THE CLOCK PASSES (CUL-2954). No focus and no return fires
// while the phone stays on with this page up (a charger, a long wait in hand), so one timer
// (`useRebuildAt`) is armed for the next instant the wording can move: the build's own
// (`changesAtMs`: an intake card reaching the floor, a stood-down line going), each reminder
// time listed (a fired one drops off), local midnight (the Booked face becomes Today's, in
// `useTodayVisit`), and a ceiling for anything unnamed (`lib/visitClock.ts`). The rebuild is
// `loadRecord`, cue, carry and failure rules unchanged.
//
// AND A SIGNAL THAT LANDS WHILE IT IS IN FRONT REBUILDS IT (CUL-3560). Any screen's read can bring a
// warning (`onSignalAnswered`), and a rebuild that finishes on the server is asked for once
// (`signalTick`). The page is built again only when what the phone holds would be said differently
// from what is drawn (`signalKey`): its own reads answer here too, and must not start another build.
//
// THE REMINDER IS THE PLANNER'S ANSWER (CUL-2728 D2). The times come from
// `upcomingReminderInstants` over every OTHER live booking, so the row never promises a
// time the schedule would collapse or skip. `on` is this phone delivering: the account's
// switch and the OS permission both.

/** A build that threw is tried again this soon by the clock's timer (CUL-2954). */
export const RETRY_AFTER_FAILURE_MS = 60_000;

/** The record has nothing to raise and every check answered: the builder's own quiet value. */
const NOTHING_RAISED: WorthRaising = { rows: [], signalUnavailable: false, intakeUnavailable: false, trialUnavailable: false };

export interface BookedReminder {
  /** `loading` until the switch and the permission have both been read on this phone. */
  status: VetReminderStatus;
  /** The reminders this booking will still get, in fire order; empty when none is left. */
  times: string[];
  /** When each of `times` fires, in the same order (CUL-2954: the page rebuilds as one passes). */
  atMs?: number[];
}

export interface BookedVisitState {
  recordState: 'loading' | 'failed' | 'ready';
  /**
   * The rows to draw. Under `failed` these are the last build's for this booking, from
   * before the failure (empty when no build has answered); the list says so.
   */
  worthRaising: WorthRaising;
  /** The rundown the rows were built over, for *Copy as text*. Null until it is built. */
  rundown: Rundown | null;
  retryRecord: () => void;
  reminder: BookedReminder;
}

interface Args {
  /** The booking, once it is known to be ahead of its day. Null reads nothing. */
  appointment: Pick<AppointmentDetail, 'id' | 'pet_id' | 'scheduled_at'> | null;
  /** The RECORD's pet name (C-9). */
  petName: string;
}

export function useBookedVisit({ appointment, petName }: Args): BookedVisitState {
  const [recordState, setRecordState] = useState<BookedVisitState['recordState']>('loading');
  const [worthRaising, setWorthRaising] = useState<WorthRaising>(NOTHING_RAISED);
  const [rundown, setRundown] = useState<Rundown | null>(null);
  const [reminder, setReminder] = useState<BookedReminder>({ status: 'loading', times: [] });
  // Monotonic, shared with the builder, so a slow build never commits over a newer one.
  const loadId = useRef(0);
  const reminderLoadId = useRef(0);
  // Which booking and pet the rows in state were built for; null until a build answers.
  const builtFor = useRef<string | null>(null);
  // The last answer drawn, read at commit time (state in the closure may be a build old).
  const lastRaised = useRef<WorthRaising>(NOTHING_RAISED);
  // Whether this page is the focused one: a return to the app re-reads only then (the
  // focus effect covers the way back to a page that was underneath).
  const focused = useRef(false);
  // The same, as state, for the clock's timer (CUL-2954), which must re-arm when it changes.
  const [isFocused, setIsFocused] = useState(false);
  // After a build that threw, when the clock's timer tries again (CUL-2954); null otherwise.
  const [retryAtMs, setRetryAtMs] = useState<number | null>(null);

  // Whether the newest build is still out, and what the phone held when the one drawn was built.
  const building = useRef(false);
  const drawnKey = useRef<string | null>(null);
  // A Signal rebuilt on the server that this phone could not read while a build was out.
  const unheard = useRef(false);
  const signalTick = useSyncStore((s) => s.signalTick);

  const id = appointment?.id ?? null;
  const petId = appointment?.pet_id ?? null;
  const scheduledAt = appointment?.scheduled_at ?? null;

  const loadRecord = useCallback(async () => {
    if (!id || !petId) return;
    const mine = ++loadId.current;
    building.current = true;
    unheard.current = false;
    // EVERY build says it is running, the first and each one on the way back. The rows on
    // screen stay (they are the last answer), with the reading cue over them: a list drawn
    // as current while a rebuild is out could be missing what was logged a minute ago.
    setRecordState('loading');
    try {
      const built = await buildRundown(petId, petName);
      if (loadId.current !== mine) return;
      const rows = await buildForAppointment(built, petId, mine, loadId, drawnKey);
      if (loadId.current !== mine) return;
      // A read that did not answer this time keeps the rows it gave this booking last time.
      // A carried row is re-timed on this build's clock (CUL-2954): never softer, only firmer.
      const clock = { petName, nowMs: Date.now() };
      const answered = builtFor.current === `${id}|${petId}` ? carryUnanswered(lastRaised.current, rows, clock) : rows;
      // The build read its clock before its awaits, so a mark can pass while it is out: the
      // rows are put to THIS clock as they commit (CUL-2954, adversarial pass 2).
      const raised = atTheClock(answered, clock);
      builtFor.current = `${id}|${petId}`;
      lastRaised.current = raised;
      setRundown(built);
      setWorthRaising(raised);
      setRecordState('ready');
      setRetryAtMs(null);
      building.current = false;
    } catch (err) {
      console.warn('[booked-visit] record read failed:', err);
      if (loadId.current !== mine) return;
      // The rows on screen are from before the failure. Built for this booking and pet,
      // they stay, and `failed` makes the list say they may be out of date: withdrawing a
      // safety row over a read error is the quieter page. Anyone else's rows go. The
      // rundown goes either way: *Copy as text* then builds its own, never shares the one
      // from before whatever was logged since, and its text says the list was not read.
      if (builtFor.current !== `${id}|${petId}`) {
        builtFor.current = null;
        lastRaised.current = NOTHING_RAISED;
      } else {
        lastRaised.current = allFromBefore(lastRaised.current, { petName, nowMs: Date.now() });
      }
      setWorthRaising(lastRaised.current);
      setRundown(null);
      setRecordState('failed');
      // A failed build may have been the one at a mark: the next try comes soon, not at the
      // ceiling (CUL-2954, adversarial pass 1).
      setRetryAtMs(Date.now() + RETRY_AFTER_FAILURE_MS);
      drawnKey.current = signalKey(petId);
      building.current = false;
    }
  }, [id, petId, petName]);

  const loadReminder = useCallback(async () => {
    if (!id || !scheduledAt) return;
    // Back from Settings two reads can overlap; the older one never paints over the newer.
    const mine = ++reminderLoadId.current;
    try {
      const [status, inputs] = await Promise.all([readVetReminderStatus(), readReminderInputs()]);
      const now = new Date();
      // The planner adds this booking itself, so it is left out of the others.
      const others = inputs.appointments.filter((a) => a.id !== id);
      const instants = upcomingReminderInstants(scheduledAt, now, others);
      const times = instants.map((at) => describeReminderInstant(at, now));
      if (reminderLoadId.current !== mine) return;
      setReminder({ status, times, atMs: instants.map((at) => at.getTime()) });
    } catch (err) {
      console.warn('[booked-visit] reminder read failed:', err);
      if (reminderLoadId.current !== mine) return;
      // Unread is not "on": the row keeps saying nothing about the state (C-12).
      setReminder({ status: 'loading', times: [] });
    }
  }, [id, scheduledAt]);

  // A build that is out asks again itself before it answers, so nothing is started over it.
  const rebuildIfMoved = useCallback(() => {
    if (!petId || !focused.current || building.current) return;
    const now = signalKey(petId);
    if (now !== null && now !== drawnKey.current) void loadRecord();
  }, [petId, loadRecord]);

  // And once a build is drawn, for a Signal that moved after it last asked, or could not be read.
  useEffect(() => {
    if (recordState === 'loading') return;
    if (unheard.current && focused.current) void loadRecord();
    else rebuildIfMoved();
  }, [recordState, worthRaising, rebuildIfMoved, loadRecord]);

  // On focus: back from Settings the reminder's state is re-read, and back from the report
  // or a log the record's rows are rebuilt.
  useFocusEffect(
    useCallback(() => {
      focused.current = true;
      setIsFocused(true);
      void loadRecord();
      void loadReminder();
      const unfollow = onSignalAnswered(rebuildIfMoved);
      return () => {
        unfollow();
        focused.current = false;
        setIsFocused(false);
      };
    }, [loadRecord, loadReminder, rebuildIfMoved]),
  );

  // A Signal was rebuilt on the server. Its answer is heard above; one that cannot be read is a gap the
  // page has to say, which its own build does: after the one that is out, never in place of it.
  const heardTick = useRef(signalTick);
  useEffect(() => {
    if (heardTick.current === signalTick) return;
    heardTick.current = signalTick;
    if (!id || !petId || !focused.current) return;
    let over = false;
    void askSignalAgain(petId).then((answered) => {
      if (answered || over || !focused.current) return;
      if (building.current) unheard.current = true;
      else void loadRecord();
    });
    return () => {
      over = true;
    };
  }, [signalTick, id, petId, loadRecord]);

  // Back in the app (CUL-2952): the same two reads. The clock has moved, the Signal may
  // have been regenerated, and the OS permission may have been changed in Settings.
  useAppReturn(() => {
    if (!focused.current) return;
    void loadRecord();
    void loadReminder();
  });

  // Left open (CUL-2954): the same two reads when the clock reaches the next instant the page's
  // wording can move. Armed only while this page is focused and the app is active.
  useRebuildAt(isFocused && id !== null, [worthRaising.changesAtMs, retryAtMs, ...(reminder.atMs ?? [])], () => {
    if (!focused.current) return;
    // The rows on screen are put to the clock first, with nothing re-read: the rebuild below
    // may be slow or never answer, and a mark that has passed must not wait on it (CUL-2954,
    // adversarial pass 2). Only rows built for this booking and pet.
    if (builtFor.current === `${id}|${petId}`) {
      const timed = atTheClock(lastRaised.current, { petName, nowMs: Date.now() });
      if (timed !== lastRaised.current) {
        lastRaised.current = timed;
        setWorthRaising(timed);
      }
    }
    void loadRecord();
    void loadReminder();
  });

  const retryRecord = useCallback(() => {
    void loadRecord();
  }, [loadRecord]);

  return { recordState, worthRaising, rundown, retryRecord, reminder };
}
