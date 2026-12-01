import { useCallback, useRef, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { readVetReminderStatus, type VetReminderStatus } from './useVetReminders';
import type { WorthRaising } from '../lib/getReady';
import { buildForAppointment } from '../lib/getReadyBuild';
import { buildRundown, type Rundown } from '../lib/rundown';
import { describeReminderInstant, upcomingReminderInstants } from '../lib/vetReminders';
import { readReminderInputs, type AppointmentDetail } from '../lib/vetVisits';

// The Booked face's own reads (Correct the visit row 12, CUL-2930; spec §4.5, CV-12): what
// the record would raise before this visit, and whether this phone will remind the owner
// about it. The booking, its draft and its questions are `useTodayVisit`'s; the drawing is
// `components/vetvisits/BookedFace.tsx`.
//
// WHAT THE RECORD RAISES IS GET READY'S BUILD, CALLED, NEVER COPIED (CV-12.2). The rows come
// from `lib/getReadyBuild.ts`, the one builder Get ready uses, over the rundown of the
// BOOKING's pet (C-9). It reads the Signal's cache directly and asks no model anything
// (AC 4), and a Signal or an eating check that did not answer comes back as its own flag,
// which the list names (C-12).
//
// THREE STATES, NEVER TWO (C-12). `loading` while a build is out (the first, a retry, and
// each rebuild on focus), `failed` when it threw,
// `ready` with rows. An empty list is drawn only for `ready`: a build that has not answered
// is not a quiet record, and the owner is about to walk into an exam room on what this says.
//
// THE REMINDER IS THE PLANNER'S ANSWER (CUL-2728 D2). The times come from
// `upcomingReminderInstants` over every OTHER live booking, so the row never promises a
// time the schedule would collapse or skip. `on` is this phone delivering: the account's
// switch and the OS permission both.

/** The record has nothing to raise and every check answered: the builder's own quiet value. */
const NOTHING_RAISED: WorthRaising = { rows: [], signalUnavailable: false, intakeUnavailable: false };

export interface BookedReminder {
  /** `loading` until the switch and the permission have both been read on this phone. */
  status: VetReminderStatus;
  /** The reminders this booking will still get, in fire order; empty when none is left. */
  times: string[];
}

export interface BookedVisitState {
  recordState: 'loading' | 'failed' | 'ready';
  /** The rows to draw. Nothing raised while `recordState` is not `ready`. */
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

  const id = appointment?.id ?? null;
  const petId = appointment?.pet_id ?? null;
  const scheduledAt = appointment?.scheduled_at ?? null;

  const loadRecord = useCallback(async () => {
    if (!id || !petId) return;
    const mine = ++loadId.current;
    // EVERY build says it is running, the first and each one on the way back. The rows on
    // screen stay (they are the last answer), with the reading cue over them: a list drawn
    // as current while a rebuild is out could be missing what was logged a minute ago.
    setRecordState('loading');
    try {
      const built = await buildRundown(petId, petName);
      if (loadId.current !== mine) return;
      const rows = await buildForAppointment(built, petId, mine, loadId);
      if (loadId.current !== mine) return;
      setRundown(built);
      setWorthRaising(rows);
      setRecordState('ready');
    } catch (err) {
      console.warn('[booked-visit] record read failed:', err);
      if (loadId.current !== mine) return;
      // The rows on screen may be from before the failure; they are withdrawn with the
      // claim, so the list is the owner's questions and the line that says why. The rundown
      // goes with them: *Copy as text* then builds its own, never shares the one from
      // before whatever was logged since.
      setWorthRaising(NOTHING_RAISED);
      setRundown(null);
      setRecordState('failed');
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
      const times = upcomingReminderInstants(scheduledAt, now, others).map((at) => describeReminderInstant(at, now));
      if (reminderLoadId.current !== mine) return;
      setReminder({ status, times });
    } catch (err) {
      console.warn('[booked-visit] reminder read failed:', err);
      if (reminderLoadId.current !== mine) return;
      // Unread is not "on": the row keeps saying nothing about the state (C-12).
      setReminder({ status: 'loading', times: [] });
    }
  }, [id, scheduledAt]);

  // On focus: back from Settings the reminder's state is re-read, and back from the report
  // or a log the record's rows are rebuilt.
  useFocusEffect(
    useCallback(() => {
      void loadRecord();
      void loadReminder();
    }, [loadRecord, loadReminder]),
  );

  const retryRecord = useCallback(() => {
    void loadRecord();
  }, [loadRecord]);

  return { recordState, worthRaising, rundown, retryRecord, reminder };
}
