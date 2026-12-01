import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, AppState, type HostInstance, KeyboardAvoidingView, Platform, ScrollView, type ScrollViewInstance, StyleSheet, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { colorRoles, theme } from '../../constants/theme';
import { Header } from '../../components/ui';
import { ThemedText } from '../../components/ui/ThemedText';
import { WhorlSpinner } from '../../components/brand/WhorlSpinner';
import {
  AfterVisitBody,
  type AfterVisitFields,
  type EndedTrialRow,
  type ExtendedTrialRow,
  type SettledCourse,
  type TrialRow,
} from '../../components/vetvisits/AfterVisitBody';
import { VisitSavedMoment } from '../../components/vetvisits/VisitSavedMoment';
import type { HomeConcernAnswer } from '../../components/vetvisits/AfterVisitBody';
import {
  CareAnswerRefused,
  pushCareAnswers,
  readVisitCareAnswers,
  recordCareAnswer,
  retractVisitCareAnswers,
} from '../../lib/careAnswers';
import {
  clearCareVisitTicksFor,
  readCareVisitTicks,
  readHomeConcerns,
  type HomeConcernRow,
} from '../../lib/careVisitConcerns';
import { AddMedicationModal, type Regimen } from '../../components/profile/AddMedicationModal';
import { StartTrialModal } from '../../components/profile/StartTrialModal';
import { EndTrialReasonSheet, endTrialReasonPrompt } from '../../components/vetvisits/EndTrialReasonSheet';
import { RecheckSheet } from '../../components/vetvisits/RecheckSheet';
import { clearRecheckWithUndo, dismissRecheckUndo, setVisitRecheck } from '../../lib/visitRecheckActions';
import { focusAccessibility } from '../../lib/a11yFocus';
import type { TrialStopReason } from '../../lib/dietTrialCompletion';
import { resolveRecordPetName, usePetStore } from '../../store/petStore';
import { commitVisit, destructiveConfirm } from '../../lib/haptics';
import { syncPendingMedications, syncPendingVetAppointments, syncPendingVetVisits } from '../../lib/sync';
import { linkVetDocumentVisit } from '../../lib/vetDocumentLibrary';
import { endRegimen } from '../../lib/medicationSetup';
import { dayKeyToLocalDate } from '../../lib/utils';
import { reducedMotionNow } from '../../store/reducedMotionStore';
import {
  describeActiveTrial,
  endActiveTrial,
  extendTrial,
  getActiveTrialForPet,
  TrialEndRefused,
  trialEndRefusedNotice,
  TrialWindowRefused,
  type ActiveTrialSummary,
} from '../../lib/dietTrialSetup';
import { getDietTrialProgress } from '../../lib/analytics';
import { trialEndDayKey, trialStartDayKey } from '../../lib/trialWindowDates';
import { windowRefusedLine } from '../../lib/trialWindowSheet';
import {
  captureContactDocuments,
  captureVisitPaperwork,
  forgetPaperwork,
  readPaperworkFor,
  type ContactDocumentSource,
} from '../../lib/visitPaperwork';
import { useVetContactsOn } from '../../hooks/useVetContacts';
import { isRemoteChannel, recordNoun } from '../../lib/vetContacts';
import {
  contactAfterEyebrow,
  contactLeaveNote,
  describeContactSave,
  thisContact,
  VISIT_CHANNEL_CHIPS_ON,
  type ContactSaveSummary,
} from '../../lib/vetContactAfter';
import { contactHasOpenWarning } from '../../lib/vetContactMoment';
import { isDocumentPickerAvailable } from '../../lib/vetDocumentCapture';
import {
  courseVerdictLabel,
  describeVisitSave,
  endTrialCopy,
  linkedLinesAsOf,
  mergePlanCourses,
  settledLinkedLine,
  stopCourseCopy,
  trialMomentTitle,
  trialVerdictLabel,
  visitAnchorsAnything,
  type CourseVerdict,
  type EndConfirmCopy,
  type ExtendWindow,
  type LinkedLine,
  type TrialVerdict,
  type VisitSaveSummary,
} from '../../lib/vetVisitPlan';
import {
  clampVisitDate,
  formatVisitDate,
  formatVisitWeekday,
  linkCourseToVisit,
  linkTrialToVisit,
  localDateKey,
  logVetVisit,
  logVisitFromAppointment,
  readActiveCourses,
  readAppointmentById,
  readAppointmentForVisit,
  readRecheckBooking,
  readRecheckBookingsToName,
  type NamedRecheckBooking,
  readVetVisitDetail,
  readVisitPlanRecord,
  readVisitConsequence,
  readVisitPrefill,
  readTrialVisitLink,
  repairRefusedVisitLinks,
  updateVisitDetails,
  VetVisitLinkRefused,
  visitFieldsPatch,
  visitLoggedFrom,
  type ActiveCourse,
  type AppointmentDetail,
  type LocalVetVisit,
  type RecheckBooking,
  type VetVisitDetail,
  type VisitChannel,
} from '../../lib/vetVisits';

/**
 * How long typing settles before the visit is written (§4.4 R5). The in-room notes'
 * number (`at-the-vet.tsx`), for the same reason: an app kill mid-sentence keeps what
 * was there 600 ms earlier, and a sentence is one write rather than forty.
 */
const FIELDS_DEBOUNCE_MS = 600;

/**
 * Which sheet is up. At most ONE is ever mounted — see the CUL-662 note below.
 *
 * *Changed*'s editor carries `linkedNow`, whether the verdict's own link write landed.
 * `linkCourseToVisit` is first-wins, so a course prescribed at an earlier visit keeps
 * that visit, and the line the saved edit leaves must not claim this one (F5).
 */
type Sheet =
  | { kind: 'med'; editing: null }
  | { kind: 'med'; editing: Regimen; linkedNow: boolean }
  | { kind: 'trial' }
  // CUL-1090: *Ended* asks why — before the target always, past it on request. `endOn`
  // is the day the sheet names and the day the write records — one value, from the tap.
  | { kind: 'end-trial'; endOn: string; copy: EndConfirmCopy; prompt: string }
  // CUL-2822: the recheck's sheet. `bookings` null is a read that did not answer.
  | { kind: 'recheck'; bookings: NamedRecheckBooking[] | null }
  | null;

// "How did it go?" (CUL-902 VV-4; mocks D1 + D2) — the plan becomes records.
//
// A PUSHED ROUTE, NOT A MODAL (§8's ruled default). The medication setup and the
// trial setup are both RN `Modal`s, and a component already inside a Modal cannot
// reliably present another one on iOS (CUL-662 wedged the log sheet for every
// multi-pet account). A pushed route can present one, so this screen is pushed and
// hosts AT MOST ONE Modal at a time — `sheet` is a discriminated union rather than
// two booleans precisely so "both at once" is unrepresentable, and the two sheets
// are mounted conditionally so the closed tree holds none.
//
// THE VISIT ROW IS CREATED ON THE FIRST PLAN ACTION, not at Save. §5.1 is explicit
// that a NEW course or trial carries its visit link in its OWN insert, "never a
// follow-up UPDATE a crash can lose" — so *Add* needs a real visit id at the moment
// `startRegimen` writes. This is not the phantom row §5.1 forbids: that one is a
// visit minted to hold TYPING, with nobody having said the visit happened. Here the
// owner has answered a question about what the vet decided, which is an explicit
// statement that it did — and if the app dies next, the visit is on the record with
// what they had entered rather than lost.
//
// `pet_id` COMES FROM THE APPOINTMENT (AC 11). The retired `app/vet-visit.tsx` read
// `activePet` at save time; a hydration pull can move the active pet under a
// half-filled screen, and the row would be written under a pet nobody chose.
//
// A SAVED VISIT REOPENS HERE (CUL-2754, §4.4 R1): `?visit=<id>` for any saved visit, with
// or without a booking. The id is seeded into `visitIdRef` before the form renders, so
// `ensureVisit` returns it and never creates a second row; the fields, the recheck, the
// paperwork (by visit) and the care answers rebuild from the record; and the plan offers
// only this visit's own items (R3). `&at=plan` lands on The plan (*Add to the plan*).
export default function AfterVisitScreen() {
  const { appointment: appointmentId, visit: reopenId, at, fresh, also } =
    useLocalSearchParams<{ appointment?: string; visit?: string; at?: string; fresh?: string; also?: string }>();
  const reopened = !!reopenId;
  // Vet contacts (CUL-2767): the record's channel, as the RECORD holds it. A visit this screen
  // creates is 'in_clinic' (both create paths write it); a reopen reads it from the row, and a
  // row this phone never learned the channel of stays null. `contactsOn` gates the channel
  // chips only: the words and the care-answer refusal read the record whatever it says.
  const contactsOn = useVetContactsOn();
  const [recordChannel, setRecordChannel] = useState<VisitChannel | null>(reopenId ? null : 'in_clinic');
  // The record decides the words (CUL-2830): a call reopened on a phone whose switch is off
  // still reads as a call. The switch gates only the channel chips below.
  const isContact = isRemoteChannel(recordChannel);
  // `&fresh=1`: the sheet just saved this contact, so *Done* plays the saved moment (C4, C5)
  // rather than returning, as a reopen of an older record does.
  const justSaved = fresh === '1';
  // The reopen's R3 scoping (an old record offers only its own items, so *Keep*'s first-wins
  // link cannot claim another's) is for a record saved EARLIER. A contact the sheet saved a
  // moment ago has nothing linked yet: its plan is a fresh visit's, every running course and
  // the running trial, which is the whole point of *Keep going until* (C2).
  const scopedReopen = !!reopenId && !justSaved;
  const [contactDocs, setContactDocs] = useState<VetVisitDetail['documents']>([]);
  const [channelBusy, setChannelBusy] = useState(false);
  // Courses started on this screen of a contact: they render settled (C1), never as a question.
  const [startedHere, setStartedHere] = useState<ReadonlySet<string>>(new Set());
  const [pdfAvailable] = useState(() => isDocumentPickerAvailable());
  const activePet = usePetStore((s) => s.activePet);
  const pets = usePetStore((s) => s.pets);

  const [appointment, setAppointment] = useState<AppointmentDetail | null>(null);
  // The pet this SCREEN is about. With an appointment it is the appointment's, full
  // stop. Without one (the cold "log a visit" door this screen replaces) it is the
  // active pet captured ONCE on the first non-null value and frozen after — never
  // re-read at save.
  const [screenPetId, setScreenPetId] = useState<string | null>(null);
  if (screenPetId === null && !appointmentId && !reopenId && activePet) setScreenPetId(activePet.id);
  // A reopened visit is about the VISIT's pet, from the row (AC 21), whatever is active.
  const [reopenPetId, setReopenPetId] = useState<string | null>(null);
  const petId = reopenPetId ?? appointment?.pet_id ?? screenPetId;

  const [fields, setFields] = useState<AfterVisitFields>({
    visitedAt: new Date(),
    clinicName: '',
    vetName: '',
    reason: '',
    notes: '',
  });
  const [courses, setCourses] = useState<ActiveCourse[]>([]);
  const [trial, setTrial] = useState<ActiveTrialSummary | null>(null);
  const [courseVerdicts, setCourseVerdicts] = useState<Record<string, CourseVerdict>>({});
  // A reopened visit only (R3): the active courses and the running trial that name it, and
  // whether a trial this visit did not start is running (it gets no chips and no door).
  const [linkedCourseIds, setLinkedCourseIds] = useState<ReadonlySet<string>>(new Set());
  const [trialLinkedHere, setTrialLinkedHere] = useState(false);
  const [trialHeldElsewhere, setTrialHeldElsewhere] = useState(false);
  const [heldTrialLabel, setHeldTrialLabel] = useState<string | null>(null);
  const [trialVerdict, setTrialVerdict] = useState<TrialVerdict | null>(null);
  // CUL-951: what *Stopped* and *Ended* settled, so the row can SAY so rather than
  // vanish. The course re-read filters `status = 'active'` and the trial read returns
  // null once ended, so without these the answered row left the screen — and the
  // trial's left *Start a trial* in its place.
  //
  // The ids are held in a REF as well as state, because `loadPlan` is a stable
  // callback that merges every re-read against them and must see an id the instant it
  // is added, not a render later (C-22's reasoning, as for `visitIdRef`).
  const settledCourseIds = useRef<Set<string>>(new Set());
  const [settledCourses, setSettledCourses] = useState<Record<string, SettledCourse>>({});
  const [endedTrial, setEndedTrial] = useState<EndedTrialRow | null>(null);
  // CUL-2758: what *Extend the trial* wrote, so the row settles to the new end. The trial
  // read still returns the (running) trial, so the chips would otherwise come back over
  // an answer the owner already gave.
  const [extendedTrial, setExtendedTrial] = useState<ExtendedTrialRow | null>(null);
  // A refusal from the write path, phrased; cleared when the panel's choice moves.
  const [extendRefusal, setExtendRefusal] = useState<string | null>(null);
  // The answer *Switched* replaced, put back if the trial sheet closes with no trial
  // started (CUL-1092): the old trial is still running, so nothing was switched.
  const verdictBeforeSwitch = useRef<TrialVerdict | null>(null);
  const [nextVisitAt, setNextVisitAt] = useState<string | null>(null);
  // The booking that answers the recheck (R2), re-asked on every focus: *Book it* leaves
  // for the booking sheet and comes back, and a booking made anywhere else counts too.
  const [recheckBooking, setRecheckBooking] = useState<RecheckBooking | null>(null);
  const [paperwork, setPaperwork] = useState<string[]>([]);
  const [linked, setLinked] = useState<LinkedLine[]>([]);

  const [sheet, setSheet] = useState<Sheet>(null);
  const [busyRow, setBusyRow] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const [summary, setSummary] = useState<VisitSaveSummary | ContactSaveSummary | null>(null);
  // EN-9 (Engines v3 PR-35): what Home was raising, the owner's answer per sign, and the
  // signs ticked in the room (they arrive as *Talked about it*). Empty flag-off.
  const [homeConcerns, setHomeConcerns] = useState<HomeConcernRow[]>([]);
  const [concernAnswers, setConcernAnswers] = useState<Record<string, HomeConcernAnswer>>({});
  const tickedSigns = useRef<Set<string>>(new Set());
  // Signs whose answer this screen already wrote, so a second Save writes nothing twice.
  const answeredSigns = useRef<Set<string>>(new Set());
  // A reopen only: the signs this visit's record already answers, which render settled (an
  // answer is taken back by a retraction, which this screen does not offer).
  const [answeredOnRecord, setAnsweredOnRecord] = useState<ReadonlySet<string>>(new Set());

  // The visit, once it exists. A REF as well as state: `ensureVisit` is awaited from
  // several handlers and each needs the id the instant it is written, not a render
  // later (C-22's reasoning — consumption has to be visible to every closure).
  const visitIdRef = useRef<string | null>(null);
  const [visitId, setVisitId] = useState<string | null>(null);
  // The create, while it is in flight. `visitIdRef` alone makes `ensureVisit`
  // idempotent only AFTER the write resolves, and `busyRow` cannot close the window
  // either — it is STATE, so two presses landing in one tick both read `null` and both
  // proceed. Two `vet_visits` rows for one visit is the worst outcome on this screen:
  // the appointment points at one of them, the plan links split across both, and the
  // report window anchors on whichever sorts first. A promise in a ref is what makes
  // the second caller wait for the first rather than race it.
  const creatingVisit = useRef<Promise<string> | null>(null);
  // Seeded once from the record; a re-focus (returning from /food-capture) must not
  // overwrite what the owner has typed since.
  const seeded = useRef(false);
  // The one-shot request to re-open the trial sheet after /food-capture, held in a
  // ref and consumed on focus — never in state, where an already-scheduled passive
  // effect re-enters with the pre-clear closure and fires twice (C-22, CUL-170).
  const resumeTrialSheet = useRef(false);

  // A reopened visit's fields AS THE RECORD HOLDS THEM, moved forward on every write this
  // screen makes. `visitFieldsPatch` diffs the form against it, so leaving or *Done* with no
  // change writes nothing (AC 16) and a change is written once.
  const recordRef = useRef<LocalVetVisit | null>(null);
  const fieldsRef = useRef<AfterVisitFields | null>(null);
  const flushing = useRef<Promise<void>>(Promise.resolve());
  // The autosave's debounce (R5). Cleared by every flush, which writes the latest form.
  const autosaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const bookingRecheck = useRef(false);
  // `&at=plan`: the one-shot scroll to The plan, consumed in a ref on the first layout (C-22).
  const scrollToPlan = useRef(at === 'plan');
  const scrollRef = useRef<ScrollViewInstance>(null);
  // Whether this visit, at the date in the picker, anchors the report window and Home.
  // `null` until the record answers: an unanswered read makes no claim (C-12).
  const [anchors, setAnchors] = useState<boolean | null>(null);
  // A reopen names the visit it is editing, from the record (mock A3's eyebrow).
  const [visitLabel, setVisitLabel] = useState<string | null>(null);

  /** The pet's active courses as THIS screen may offer them: on a reopen, only the ones
   *  naming this visit (R3, AC 15), so *Keep*'s first-wins link cannot claim another's. */
  const ownCourses = useCallback(
    (active: ActiveCourse[]) =>
      scopedReopen ? active.filter((c) => c.vetVisitId === reopenId) : active,
    [scopedReopen, reopenId],
  );

  const loadPlan = useCallback(async (forPetId: string) => {
    const [nextCourses, activeTrial, record] = await Promise.all([
      readActiveCourses(forPetId),
      getActiveTrialForPet(forPetId),
      scopedReopen && reopenId ? readVisitPlanRecord(reopenId) : Promise.resolve(null),
    ]);
    if (!scopedReopen || !record) {
      setCourses((prev) => mergePlanCourses(prev, nextCourses, settledCourseIds.current));
      setTrial(activeTrial);
      return;
    }
    // Ended courses this visit started rebuild as settled rows from the record (CUL-951
    // class). *Ended*, not *Stopped*: the record says the course is over, not who ended it.
    // A course stopped on this screen keeps its own *Stopped* line.
    const ended = record.courses.filter((c) => c.status !== 'active');
    for (const c of ended) settledCourseIds.current.add(c.id);
    setSettledCourses((prev) => {
      const next = { ...prev };
      for (const c of ended) next[c.id] ??= { verdict: 'ended', endedOn: c.endedAt };
      return next;
    });
    const own = ownCourses(nextCourses);
    setLinkedCourseIds(new Set(own.map((c) => c.id)));
    setCourses((prev) => mergePlanCourses(prev, [...own, ...ended], settledCourseIds.current));

    const linked = activeTrial ? (await readTrialVisitLink(activeTrial.id)) === reopenId : false;
    setTrial(linked ? activeTrial : null);
    setTrialLinkedHere(linked);
    setTrialHeldElsewhere(!!activeTrial && !linked);
    setHeldTrialLabel(activeTrial && !linked ? activeTrial.foodLabel?.trim() || 'Diet trial' : null);
    const endedHere = record.trials.find((t) => t.status !== 'active');
    if (endedHere) setEndedTrial((prev) => prev ?? { label: endedHere.label, endedOn: endedHere.endedAt });
  }, [reopenId, scopedReopen, ownCourses]);

  /**
   * Write what the owner changed since the record last moved, and nothing else (R5).
   * The ONE write path for typing, on a fresh visit and a reopened one alike: the debounce,
   * blur, back, *Done* and the app going to the background all land here. It writes nothing
   * until the visit exists (`recordRef` is set by the reopen's read or by `ensureVisit`'s
   * create), and a call with no change writes nothing (AC 16). Serialised, so two triggers
   * landing together cannot write the same change twice.
   */
  const flushFields = useCallback((): Promise<void> => {
    if (autosaveTimer.current) {
      clearTimeout(autosaveTimer.current);
      autosaveTimer.current = null;
    }
    const run = flushing.current.then(async () => {
      const record = recordRef.current;
      const form = fieldsRef.current;
      const id = visitIdRef.current;
      if (!record || !form || !id) return;
      const patch = visitFieldsPatch(record, form);
      if (Object.keys(patch).length === 0) return;
      await updateVisitDetails(id, patch);
      // Merged onto the record AS IT STANDS NOW, not the one this flush started from: a
      // *Set* that landed during the write moved `next_visit_at`, and must keep it.
      const now = recordRef.current ?? record;
      recordRef.current = {
        ...now,
        visited_at: patch.visitedAt ?? now.visited_at,
        clinic_name: patch.clinicName !== undefined ? patch.clinicName ?? null : now.clinic_name,
        vet_name: patch.vetName !== undefined ? patch.vetName ?? null : now.vet_name,
        reason: patch.reason !== undefined ? patch.reason ?? null : now.reason,
        notes: patch.notes !== undefined ? patch.notes ?? null : now.notes,
      };
      syncPendingVetVisits().catch(console.error);
    });
    // The chain survives a failure; the caller still hears about it.
    flushing.current = run.catch(() => undefined);
    return run;
  }, []);

  /** The reopen's read: the visit, its booking, its plan, its paperwork and its answers. */
  const loadReopen = useCallback(async (id: string): Promise<void> => {
    const [detail, booking] = await Promise.all([
      readVetVisitDetail(id),
      readAppointmentForVisit(id).catch((e) => {
        // The booking only carries the in-room ticks; its failure never blanks the visit.
        console.warn('[after-visit] booking read failed:', e);
        return null;
      }),
    ]);
    if (!detail) {
      setLoaded(true);
      return;
    }
    const forPetId = detail.visit.pet_id;
    visitIdRef.current = id;
    setVisitId(id);
    setReopenPetId(forPetId);
    setAppointment(booking);
    await loadPlan(forPetId);
    // By visit, not by appointment: a document filed under the visit from anywhere counts.
    setPaperwork(detail.documents.map((d) => d.groupId));
    setContactDocs(detail.documents);
    setRecordChannel((detail.visit.channel ?? null) as VisitChannel | null);
    if (!seeded.current) {
      seeded.current = true;
      const seed: AfterVisitFields = {
        // A DATE column, read back through `dayKeyToLocalDate` (B-441), and clamped: the
        // picker never shows a future visit day.
        visitedAt: clampVisitDate(dayKeyToLocalDate(detail.visit.visited_at) ?? new Date()),
        clinicName: detail.visit.clinic_name ?? '',
        vetName: detail.visit.vet_name ?? '',
        reason: detail.visit.reason ?? '',
        notes: detail.visit.notes ?? '',
      };
      // The diff's baseline is the record AS SEEDED, clamp included, so only an owner's edit
      // counts as a change: a future-dated row synced from another phone is not rewritten by
      // a reopen that touched nothing (AC 16).
      recordRef.current = { ...detail.visit, visited_at: localDateKey(seed.visitedAt) };
      // Set in the same block, not on the next render: a blur landing before that render
      // would otherwise diff the blank defaults against the record and clear every field.
      fieldsRef.current = seed;
      setNextVisitAt(detail.visit.next_visit_at);
      setVisitLabel(
        [formatVisitWeekday(detail.visit.visited_at), detail.visit.clinic_name?.trim()].filter(Boolean).join(' · '),
      );
      setFields(seed);
      // Awaited, unlike the fresh screen's: "What Home was raising" sits above The plan, and
      // *Add to the plan*'s scroll measures The plan on its first layout.
      await Promise.all([
        readHomeConcerns(forPetId),
        booking ? readCareVisitTicks(booking.id) : Promise.resolve(new Set<string>()),
        readVisitCareAnswers(id),
      ])
        .then(([rows, ticks, answered]) => {
          tickedSigns.current = ticks;
          // Answered already: a second *Done* never writes it again, and the chip says so.
          answeredSigns.current = new Set(answered);
          setAnsweredOnRecord(answered);
          setHomeConcerns(rows ?? []);
          setConcernAnswers(
            Object.fromEntries(
              (rows ?? [])
                .filter((r) => ticks.has(r.sign) || answered.has(r.sign))
                .map((r) => [r.sign, 'talked' as const]),
            ),
          );
        })
        .catch((e) => console.warn('[after-visit] Home concerns read failed:', e));
    }
    setFailed(false);
    setLoaded(true);
  }, [loadPlan]);

  /** Leaving a visit that exists: the write, and if it fails a sentence that is true once the
   *  form is gone. "Try that again" would point at a screen the owner has already left. */
  const flushOnLeave = useCallback(async (): Promise<void> => {
    try {
      await flushFields();
    } catch (err) {
      console.warn('[after-visit] leave save failed:', err);
      Alert.alert('That didn’t save', 'The changes to this visit weren’t kept. Tap Edit on the visit to add them again.');
    }
  }, [flushFields]);

  /** Whether a booking answers this visit's recheck, asked of the record (R2). */
  const refreshRecheck = useCallback(async (): Promise<RecheckBooking | null> => {
    const id = visitIdRef.current;
    const record = recordRef.current;
    if (!id || !record) return null;
    // No recheck named, nothing to answer: never read a booking in (see RecheckRow).
    if (!record.next_visit_at) {
      setRecheckBooking(null);
      return null;
    }
    try {
      const booking = await readRecheckBooking({ id, pet_id: record.pet_id, visited_at: record.visited_at });
      setRecheckBooking(booking);
      return booking;
    } catch (err) {
      // Unanswered reads as not booked, the louder of the two: the row keeps *Book it*.
      console.warn('[after-visit] recheck booking read failed:', err);
      return null;
    }
  }, []);

  const load = useCallback(async () => {
    try {
      if (reopenId) {
        await loadReopen(reopenId);
        return;
      }
      const appt = appointmentId ? await readAppointmentById(appointmentId) : null;
      // A booking that is ALREADY a visit, opened fresh, goes to that visit (F4). This
      // screen's save would otherwise log it again: a second `vet_visits` row, with the
      // booking re-pointed at it. Reachable from any door still offering the booking
      // after its visit was saved: a list, a strip or a notes screen that has not
      // re-read, here or on another phone.
      //
      // Only on the FIRST load, before the form is seeded, and only while this screen has
      // made no visit of its own. On a re-focus (back from food-capture) the booking is
      // attended BY THIS SCREEN and must stay put, and a seeded form holds what the owner
      // typed, which a redirect would drop. (No visit is made before the form is seeded,
      // so `seeded` is the operative half; `visitIdRef` names the fact being protected.)
      // That re-focus is also why `readAppointmentById` stays lax rather than hiding a
      // logged booking: this screen re-reads its own.
      const loggedAs = appt ? visitLoggedFrom(appt) : null;
      if (loggedAs && !seeded.current && visitIdRef.current === null) {
        router.replace(`/vet-visits/${loggedAs}`);
        return;
      }
      setAppointment(appt);
      const forPetId = appt?.pet_id ?? screenPetId;
      if (!forPetId) {
        setLoaded(true);
        return;
      }
      // CUL-945's recovery, run where the owner already is: a course or trial the
      // server refused on a bad visit link is un-parked here rather than staying
      // quarantined forever. A no-op in every ordinary session.
      repairRefusedVisitLinks(forPetId).catch((e) =>
        console.warn('[after-visit] link repair failed:', e),
      );

      await loadPlan(forPetId);
      if (appt) setPaperwork(await readPaperworkFor(appt.id));

      if (!seeded.current) {
        // Seeded once with the form: a re-focus must not undo an answer the owner changed.
        // Never blocks the screen; an unreadable Signal cache draws no section.
        void Promise.all([
          readHomeConcerns(forPetId),
          appt ? readCareVisitTicks(appt.id) : Promise.resolve(new Set<string>()),
        ])
          .then(([rows, ticks]) => {
            tickedSigns.current = ticks;
            setHomeConcerns(rows ?? []);
            setConcernAnswers(
              Object.fromEntries((rows ?? []).filter((r) => ticks.has(r.sign)).map((r) => [r.sign, 'talked' as const])),
            );
          })
          .catch((e) => console.warn('[after-visit] Home concerns read failed:', e));
        seeded.current = true;
        const prefill = appt ? null : await readVisitPrefill(forPetId);
        setFields({
          // The appointment's own day, read as a LOCAL calendar day — the instant is
          // stored UTC and `toISOString().slice(0, 10)` would log an evening visit in
          // the Americas as tomorrow (CUL-946, the retired `app/vet-visit.tsx`'s bug).
          //
          // CLAMPED, because this screen is reachable from *Next* — an appointment
          // that has NOT happened yet — and the picker's `maximumDate` constrains a
          // pick, never a seed. See `clampVisitDate`.
          visitedAt: appt ? clampVisitDate(new Date(appt.scheduled_at)) : new Date(),
          clinicName: appt?.clinic_name ?? prefill?.clinicName ?? '',
          vetName: appt?.vet_name ?? prefill?.vetName ?? '',
          reason: appt?.reason ?? '',
          notes: appt?.notes_draft ?? '',
        });
      }
      setFailed(false);
      setLoaded(true);
    } catch (err) {
      console.warn('[after-visit] read failed:', err);
      setFailed(true);
      setLoaded(true);
    } finally {
      setLoading(false);
    }
  }, [appointmentId, reopenId, screenPetId, loadPlan, loadReopen]);

  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      load().then(() => {
        if (cancelled) return;
        void refreshRecheck();
        const resume = resumeTrialSheet.current;
        resumeTrialSheet.current = false;
        if (resume) setSheet({ kind: 'trial' });
      });
      return () => {
        cancelled = true;
        // A cleared recheck's *Undo* goes with the screen that can show its result.
        dismissRecheckUndo();
        // Leaving keeps what was typed (R5). A no-op until the visit exists.
        if (visitIdRef.current) void flushOnLeave();
      };
    }, [load, flushOnLeave, refreshRecheck]),
  );

  fieldsRef.current = fields;

  // An app kill is the one exit no focus cleanup sees. iOS and Android both background the
  // app before the switcher can kill it, so the pending debounce is written then (R5).
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'active' && visitIdRef.current) void flushOnLeave();
    });
    return () => {
      sub.remove();
      if (autosaveTimer.current) clearTimeout(autosaveTimer.current);
    };
  }, [flushOnLeave]);

  /** A field changed: into the form, and once the visit exists, into the record after the
   *  debounce (R5). `fieldsRef` moves here too, so a flush landing before the next render
   *  writes this keystroke rather than the one before it. */
  function changeField<K extends keyof AfterVisitFields>(key: K, value: AfterVisitFields[K]) {
    const next = { ...(fieldsRef.current ?? fields), [key]: value };
    fieldsRef.current = next;
    setFields(next);
    if (!visitIdRef.current) return;
    if (autosaveTimer.current) clearTimeout(autosaveTimer.current);
    autosaveTimer.current = setTimeout(() => {
      autosaveTimer.current = null;
      flushFields().catch((err) => {
        // No silent failure on a write path: what was typed is still on screen, and the
        // leave or *Done* will try again.
        console.warn('[after-visit] autosave failed:', err);
        Alert.alert('Your changes aren’t saving', 'What you typed is still on screen. Try Done again in a moment.');
      });
    }, FIELDS_DEBOUNCE_MS);
  }


  // The report-window note (VisitEditBody's, moved here): re-asked whenever the date in the
  // picker moves, because the answer is about the date being saved, and cleared before the
  // ask so an answer about the old date never shows beside the new one (C-12).
  const candidateDay = localDateKey(fields.visitedAt);
  useEffect(() => {
    if (!reopenId || !reopenPetId || !loaded) return;
    let live = true;
    setAnchors(null);
    readVisitConsequence({ id: reopenId, pet_id: reopenPetId, visited_at: candidateDay })
      .then((c) => {
        if (live) setAnchors(visitAnchorsAnything(c));
      })
      .catch((err) => console.warn('[after-visit] consequence read failed:', err));
    return () => {
      live = false;
    };
  }, [reopenId, reopenPetId, loaded, candidateDay]);

  /**
   * The visit row, created the first time something needs it.
   *
   * Idempotent by the ref, which is what makes it safe to call from every handler.
   * With an appointment it goes through `logVisitFromAppointment`, whose transaction
   * also marks the appointment attended — so the appointment leaves Home and *Next*
   * the moment the visit exists, rather than at Save.
   */
  const ensureVisit = useCallback(async (): Promise<string> => {
    if (visitIdRef.current) return visitIdRef.current;
    if (creatingVisit.current) return creatingVisit.current;
    if (!petId) throw new Error('ensureVisit: no pet for this screen');

    const visitedAt = localDateKey(fields.visitedAt);
    const create = appointment
      ? logVisitFromAppointment({
          appointment,
          visitedAt,
          clinicName: fields.clinicName,
          vetName: fields.vetName,
          reason: fields.reason,
          notes: fields.notes,
        })
      : logVetVisit({
          petId,
          visitedAt,
          clinicName: fields.clinicName,
          vetName: fields.vetName,
          reason: fields.reason,
          notes: fields.notes,
        });
    // Parked in the ref SYNCHRONOUSLY, before the first `await` — a second caller
    // arriving one tick later must find it there, not after it resolves.
    creatingVisit.current = create;

    let id: string;
    try {
      id = await create;
    } finally {
      // Cleared on failure too, so a retry is a retry rather than a re-await of a
      // promise that already rejected.
      creatingVisit.current = null;
    }

    // The record as created, so the autosave diffs every later keystroke against what this
    // row holds (R5). A create that began before the owner's last edit did not see it, and
    // the diff is what writes it.
    recordRef.current = {
      id,
      pet_id: petId,
      visited_at: visitedAt,
      clinic_name: fields.clinicName.trim() || null,
      vet_name: fields.vetName.trim() || null,
      reason: fields.reason.trim() || null,
      notes: fields.notes.trim() || null,
      next_visit_at: null,
      deleted_at: null,
    };
    visitIdRef.current = id;
    setVisitId(id);
    // Typing that landed while the create was in flight armed no debounce (no visit yet),
    // so it is written now. A no-op when the form still matches what the create wrote.
    flushFields().catch((err) => console.warn('[after-visit] post-create save failed:', err));

    // The paperwork photographed in the room now has a visit to belong to. Through
    // Vet Files' own `linkVetDocumentVisit` — the ONE function that implements D7 —
    // and best-effort per document: a link that fails must not take the visit with
    // it, and the document is already filed either way.
    if (appointment && paperwork.length > 0) {
      for (const groupId of paperwork) {
        try {
          await linkVetDocumentVisit(groupId, id);
        } catch (e) {
          console.warn('[after-visit] paperwork link failed:', e);
        }
      }
      forgetPaperwork(appointment.id).catch(console.error);
    }

    // The visit first, then the appointment that names it: the server's same-pet guard
    // looks the visit up, so an appointment that lands first is refused with a terminal
    // 23514. The drain also holds it until the visit lands (`visitLandedSql`); this
    // order just saves it a cycle.
    syncPendingVetVisits()
      .then(() => syncPendingVetAppointments())
      .catch(console.error);
    return id;
  }, [appointment, fields, petId, paperwork, flushFields]);

  function note(line: LinkedLine) {
    setLinked((prev) => [...prev.filter((l) => l.key !== line.key), line]);
  }

  /** One place where a write's failure becomes a sentence — never the error's text
   *  (`guards/ownerFacingCopy.test.ts`). */
  function sayFailed(err: unknown, what: string) {
    console.warn(`[after-visit] ${what} failed:`, err);
    if (err instanceof VetVisitLinkRefused) {
      // CUL-945: the record was NOT written, and the reason is the link rather than
      // anything the owner typed. Saying "try again" would be false — the same
      // attempt fails the same way.
      Alert.alert(
        'That didn’t save',
        'This visit belongs to a different pet, so it can’t be linked here. Open the visit from that pet’s profile.',
      );
      return;
    }
    Alert.alert('That didn’t save', 'Try that again in a moment.');
  }

  /**
   * The one safety net on a destructive chip (CUL-951; C-21, confirm XOR reversal).
   *
   * The confirm comes BEFORE anything is written — including the visit row
   * `ensureVisit` would create — so *Keep it* leaves the screen exactly as it was: no
   * chip selected, no visit minted by a tap the owner took back. The rigid haptic is
   * on the confirm, never on the chip that opened it (`lib/haptics`: a buzz on the
   * opener would say something was destroyed while the owner still has a way out).
   */
  function confirmEnd(copy: EndConfirmCopy, onConfirm: () => void) {
    Alert.alert(copy.title, copy.body, [
      { text: copy.keepLabel, style: 'cancel' },
      {
        text: copy.confirmLabel,
        style: 'destructive',
        onPress: () => {
          destructiveConfirm();
          onConfirm();
        },
      },
    ]);
  }

  function handleCourseVerdict(course: ActiveCourse, verdict: CourseVerdict) {
    if (busyRow) return;
    // ONE day value, named in the confirm AND handed to the write, so the date the
    // owner agreed to is the date the record gets — a second `new Date()` at write
    // time could land on the other side of midnight from the one on screen.
    const endOn = localDateKey(new Date());
    if (verdict !== 'stopped') {
      void applyCourseVerdict(course, verdict, endOn);
      return;
    }
    confirmEnd(
      stopCourseCopy({
        drugName: course.drugName,
        // The RECORD's pet, read here rather than from the render's `petName`: this
        // runs from an event, and naming the pet is not worth a closure-order bet.
        petName: resolveRecordPetName(pets, petId),
        endLabel: formatVisitDate(endOn),
      }),
      () => void applyCourseVerdict(course, 'stopped', endOn),
    );
  }

  async function applyCourseVerdict(course: ActiveCourse, verdict: CourseVerdict, endOn: string) {
    if (busyRow) return;
    setBusyRow(course.id);
    let linkedNow = false;
    try {
      const id = await ensureVisit();
      if (verdict === 'stopped') {
        // ENDED BY AN OWNER ACTION, which is what the H1 register requires before a
        // course may read as ended — silence never ends one. The day key comes from
        // the owner's LOCAL calendar (B-441): `endRegimen` writes no date it did not
        // receive. No link: `vet_visit_id` is where a course CAME FROM, and a course
        // stopped here started somewhere else.
        await endRegimen(course.id, endOn);
        syncPendingMedications().catch(console.error);
        // Settled BEFORE the re-read below, which would otherwise drop the row: the
        // read filters `status = 'active'`, and the merge keeps only ids it can see
        // in this set (CUL-951 — the row says what happened instead of vanishing).
        settledCourseIds.current.add(course.id);
        setSettledCourses((prev) => ({ ...prev, [course.id]: { verdict: 'stopped', endedOn: endOn } }));
      } else {
        // The RETURN says whether the link landed: it is first-wins, so a course
        // prescribed at an earlier visit keeps saying so, and the line below must not
        // claim otherwise (CUL-825 — ask, never assert).
        linkedNow = await linkCourseToVisit(course.id, id);
        // The visit before the course that now names it (see `ensureVisit`).
        syncPendingVetVisits()
          .then(() => syncPendingMedications())
          .catch(console.error);
        if (verdict === 'changed') setSheet({ kind: 'med', editing: toRegimen(course), linkedNow });
      }
      setCourseVerdicts((prev) => ({ ...prev, [course.id]: verdict }));
      note(
        verdict === 'stopped'
          ? settledLinkedLine({
              key: `course:${course.id}`,
              title: course.drugName,
              verdict: 'stopped',
              endedOn: endOn,
              today: localDateKey(new Date()),
              endLabel: formatVisitDate(endOn),
            })
          : {
              key: `course:${course.id}`,
              title: `${course.drugName} ${courseVerdictLabel(verdict)}`,
              // A course already naming this visit (a reopen) is linked here, though the
              // first-wins write had nothing to do.
              note: linkedNow || course.vetVisitId === id ? 'linked to this visit' : 'still on it',
            },
      );
      if (petId) await loadPlan(petId);
    } catch (err) {
      sayFailed(err, 'course verdict');
    } finally {
      setBusyRow(null);
    }
  }

  function handleTrialVerdict(verdict: TrialVerdict) {
    if (busyRow || !trial) return;
    if (verdict === 'extended') {
      // Opens the panel and nothing else (§4.4 R6): the write is *Extend the trial*.
      setExtendRefusal(null);
      setTrialVerdict('extended');
      return;
    }
    if (verdict !== 'ended') {
      void applyTrialVerdict(verdict);
      return;
    }
    // ONE day value, named in the confirm AND handed to `endActiveTrial` — the
    // course path's rule, for the same reason: computed twice, the day on screen and
    // the day written can straddle midnight while the dialog is open.
    const endOn = localDateKey(new Date());
    const copy = endTrialCopy({
      foodLabel: trial.foodLabel,
      petName: resolveRecordPetName(pets, petId),
      endLabel: formatVisitDate(endOn),
    });
    const { complete, dayLine } = describeActiveTrial(trial);
    const prompt = endTrialReasonPrompt(dayLine, complete);
    if (complete) {
      // At or past the target *End it* stays ONE tap to `completed` (the only token
      // `endActiveTrial` attaches an outcome to). But reaching the target is not the
      // same as running its course: a pet refusing the diet on day 60 of 56 has to be
      // sayable here, or the report reads "Ran its course" over food it would not eat
      // (CUL-1090's own failure, past the target; PM, 2026-10-19, option a).
      Alert.alert(copy.title, copy.body, [
        { text: copy.keepLabel, style: 'cancel' },
        {
          text: 'Something got in the way',
          onPress: () => setSheet({ kind: 'end-trial', endOn, copy, prompt }),
        },
        {
          text: copy.confirmLabel,
          style: 'destructive',
          onPress: () => {
            destructiveConfirm();
            void applyTrialVerdict('ended', endOn, 'completed');
          },
        },
      ]);
      return;
    }
    // Before the target the REASON is what the vet report prints (CUL-1090, ruled
    // (b)): a fixed `vet_advised` said "stopped on veterinary advice" about a pet that
    // would not eat the food. The sheet stands in for the confirm and writes nothing
    // until its own *End it*.
    setSheet({ kind: 'end-trial', endOn, copy, prompt });
  }

  async function applyTrialVerdict(
    verdict: TrialVerdict,
    endOn: string | null = null,
    /** *Ended* only: `completed` at or past the target, else the owner's answer. */
    stopReason: TrialStopReason | 'completed' | null = null,
  ) {
    if (busyRow || !trial) return;
    // No reason, no ending: a reason the owner did not give is the CUL-1090 bug again,
    // printed on a clinical page. Unreachable from the two callers; checked before
    // anything is written so a future one fails loudly and leaves the record alone.
    if (verdict === 'ended' && !stopReason) {
      sayFailed(new Error('applyTrialVerdict: ended without a reason'), 'trial verdict');
      return;
    }
    setBusyRow('trial');
    try {
      const id = await ensureVisit();
      if (verdict === 'switched') {
        // End AND start in one flow (§8's ruled default), and the trial sheet already
        // owns that flow: its `blocked` step ends the running trial as part of the
        // same action that creates the next one. Opening it is the whole of *Switched*
        // — a second implementation here would be a second ordering to get wrong.
        verdictBeforeSwitch.current = trialVerdict;
        setSheet({ kind: 'trial' });
        setTrialVerdict(verdict);
        return;
      }
      // The link first, then the ending. A trial that ALREADY EXISTS takes the link
      // as an UPDATE (§5.1 — the same-insert rule is about new rows), and doing it
      // before the end means a crash between the two leaves a running trial with its
      // provenance recorded rather than an ended one with none.
      const linkedNow = await linkTrialToVisit(trial.id, id);
      let endedOn = endOn ?? localDateKey(new Date());
      if (verdict === 'ended') {
        try {
          await endActiveTrial({
            trialId: trial.id,
            reason: stopReason as TrialStopReason | 'completed',
            // The day the confirm or the reason sheet showed. Only *Ended* reaches
            // this branch, and only through one of them, so it is always present here.
            endedOn: endOn ?? undefined,
          });
        } catch (e) {
          if (!(e instanceof TrialEndRefused)) throw e;
          // CUL-2012 — the first ending stays the record, but the owner's answer never
          // vanishes without a word: a reason the record does not hold (a refusal the
          // vet report will not show) is said once, before the row settles.
          const notice = trialEndRefusedNotice({
            refusal: e,
            ownerReason: stopReason as TrialStopReason | 'completed',
            petName: resolveRecordPetName(pets, petId),
          });
          if (notice) Alert.alert(notice.title, notice.body);
          // CUL-1329 — the trial was already ended (on another device, or from the
          // Pet tab) after this screen read it. That first ending is the record and
          // is left alone. The owner's answer is still true — the trial IS over — so
          // the row settles as ended, on the day the RECORD holds rather than the day
          // this confirm showed (which would be a date nothing wrote). With no
          // readable stored day, or no row at all, re-read and say nothing: "try
          // again" would be advice to repeat something that cannot succeed.
          if (e.reason !== 'not_running' || !e.endedOn || !/^\d{4}-\d{2}-\d{2}$/.test(e.endedOn)) {
            if (petId) await loadPlan(petId);
            return;
          }
          endedOn = e.endedOn;
        }
        // The row stays, saying the trial ended — and it does NOT turn into *Start a
        // trial*, which is what the null trial read below would otherwise render: the
        // app asking to start a trial a second after the owner said the vet stopped
        // one (CUL-951). *Switched* is this screen's end-and-start path.
        setEndedTrial({
          label: trial.foodLabel?.trim() || 'Diet trial',
          endedOn,
        });
      }
      setTrialVerdict(verdict);
      note(
        verdict === 'ended'
          ? settledLinkedLine({
              key: 'trial',
              title: trialMomentTitle(trial.foodLabel),
              verdict: 'ended',
              endedOn,
              today: localDateKey(new Date()),
              endLabel: formatVisitDate(endedOn),
            })
          : {
              key: 'trial',
              title: `${trialMomentTitle(trial.foodLabel)} ${trialVerdictLabel(verdict)}`,
              note: linkedNow || trialLinkedHere ? 'linked to this visit' : 'still running',
            },
      );
      if (petId) await loadPlan(petId);
    } catch (err) {
      sayFailed(err, 'trial verdict');
    } finally {
      setBusyRow(null);
    }
  }

  /**
   * *Extend the trial* (CUL-2758, §4.4 R6). The link first, then the window, the *Ended*
   * path's order: a crash between the two leaves the trial named at this visit with its
   * old window, never a moved window with no visit behind it. A refused window keeps the
   * link for the same reason *Keep* writes one: the trial was talked about here.
   *
   * `totalDays` is a TOTAL from the trial's start (TE-2), so the day the visit is logged
   * does not move what is recorded. `vetDirected: true` because the panel said *recorded
   * as the vet's call* before the press; the milestone's own extension stays silent.
   *
   * `changeTrialWindow` re-reads the row and is the authority on the floor. Its refusal
   * is said through `windowRefusedLine` from the structured fields, never the message,
   * and the plan re-reads, so a trial ended on another phone settles as it now is.
   */
  async function handleExtendTrial(totalDays: number) {
    if (busyRow || !trial) return;
    setBusyRow('trial');
    try {
      const id = await ensureVisit();
      const linkedNow = await linkTrialToVisit(trial.id, id);
      try {
        await extendTrial({ trialId: trial.id, targetDurationDays: totalDays, vetDirected: true });
      } catch (e) {
        if (!(e instanceof TrialWindowRefused)) throw e;
        const line = windowRefusedLine({
          reason: e.reason,
          requestedDays: e.requestedDays,
          currentTargetDays: e.currentTargetDays,
          dayCounter: e.dayCounter,
          petName: resolveRecordPetName(pets, petId),
        });
        // A window the trial outran stays on the panel, beside the choice to change. An
        // ended or missing trial leaves the screen on the re-read below, panel and all,
        // so its sentence is said once as an alert rather than painted where nobody is.
        // On a contact the refusal has no panel to sit on (Keep going until is a picker, not
        // *Extended*'s panel), so it is said as an alert there: a failed write is always said.
        if (e.reason === 'not_forward' && !isContact) setExtendRefusal(line);
        else Alert.alert('The trial didn’t change', line);
        if (petId) await loadPlan(petId);
        return;
      }
      const linkedHereNow = linkedNow || trialLinkedHere;
      setExtendRefusal(null);
      setExtendedTrial({
        trialId: trial.id,
        label: trial.foodLabel?.trim() || 'Diet trial',
        // The same helper every reader uses for the same total, so the row and the trial
        // screen name one day.
        endDayKey: trialEndDayKey(trialStartDayKey(trial.startedAt), totalDays),
        wasEndDayKey: trialEndDayKey(trialStartDayKey(trial.startedAt), trial.targetDurationDays),
        linkedHere: linkedHereNow,
      });
      note({
        key: 'trial',
        title: `${trialMomentTitle(trial.foodLabel)} ${trialVerdictLabel('extended')}`,
        note: linkedHereNow ? 'linked to this visit' : 'still running',
      });
      if (petId) await loadPlan(petId);
    } catch (err) {
      sayFailed(err, 'extend trial');
    } finally {
      setBusyRow(null);
    }
  }

  async function openMedicationSheet() {
    if (busyRow) return;
    setBusyRow('add-course');
    try {
      await ensureVisit();
      setSheet({ kind: 'med', editing: null });
    } catch (err) {
      sayFailed(err, 'open medication setup');
    } finally {
      setBusyRow(null);
    }
  }

  async function openTrialSheet() {
    if (busyRow) return;
    setBusyRow('trial');
    try {
      await ensureVisit();
      setSheet({ kind: 'trial' });
    } catch (err) {
      sayFailed(err, 'open trial setup');
    } finally {
      setBusyRow(null);
    }
  }

  /**
   * *Set* on the recheck row (§4.4 R2, AC 17; CUL-1150): the date the vet named, on the
   * visit, and nothing else. NEVER a booking: every reader of `vet_appointments` (Home's
   * strip, the reminder, "Did it happen?") takes a row there as an appointment someone
   * made, and nobody has. *Book it* is the owner's own step.
   */
  async function handleSetNextVisit(day: Date) {
    if (busyRow || !petId) return;
    setBusyRow('next-visit');
    try {
      await writeNextVisit(day);
    } catch (err) {
      sayFailed(err, 'next visit');
    } finally {
      setBusyRow(null);
    }
  }

  /** The one *Set* write, for the row and the sheet. Throws when it did not save. */
  async function writeNextVisit(day: Date) {
    const id = await ensureVisit();
    // The form first: the booking read below is against the visit's date, and a date moved
    // inside the debounce is not on the record yet (adversarial pass 2, QUIET).
    await flushFields();
    const dayKey = localDateKey(day);
    // The one *Set* write and its push, shared with the saved visit's page.
    await setVisitRecheck(id, dayKey);
    if (recordRef.current) recordRef.current = { ...recordRef.current, next_visit_at: dayKey };
    setNextVisitAt(dayKey);
    note({ key: 'next-visit', title: `Recheck around ${formatVisitDate(dayKey)}`, note: 'not booked yet' });
    await refreshRecheck();
  }

  // ── The recheck's sheet (CUL-2822, CV-06.1): change the date or clear it ──────────
  const recheckRowRef = useRef<HostInstance | null>(null);

  /** The row opens the sheet over what the RECORD holds, bookings included. */
  async function openRecheckSheet() {
    const id = visitIdRef.current;
    const record = recordRef.current;
    if (busyRow || sheet || !id || !record) return;
    let bookings: NamedRecheckBooking[] | null = null;
    try {
      await flushFields();
      const now = recordRef.current ?? record;
      bookings = await readRecheckBookingsToName({ id, pet_id: now.pet_id, visited_at: now.visited_at });
    } catch (err) {
      // Unanswered is never "none": the sheet says a booking, if any, stays.
      console.warn('[after-visit] recheck bookings read failed:', err);
    }
    setSheet({ kind: 'recheck', bookings });
  }

  function closeRecheckSheet() {
    setSheet(null);
    focusAccessibility(recheckRowRef.current);
  }

  /**
   * What the record says about the recheck now, into every place this screen holds it:
   * the row, the booking read, and the saved moment's line. Run after a clear and after
   * its *Undo*, so a cleared recheck is not carried into "Saved" as a line (CV-06.2).
   * `held` is the value the write just left, when known; `undefined` re-reads the record.
   * A re-read that fails changes nothing here: only a known value is ever applied.
   */
  const syncRecheckFromRecord = useCallback(async (held?: string | null) => {
    const id = visitIdRef.current;
    if (!id) return;
    let dayKey = held;
    if (dayKey === undefined) {
      try {
        const detail = await readVetVisitDetail(id);
        if (!detail) return;
        dayKey = detail.visit.next_visit_at;
      } catch (err) {
        console.warn('[after-visit] recheck re-read failed:', err);
        return;
      }
    }
    const now = dayKey;
    if (recordRef.current) recordRef.current = { ...recordRef.current, next_visit_at: now };
    setNextVisitAt(now);
    // The line says "not booked yet" only when the record's one booked read says so.
    const booking = await refreshRecheck();
    setLinked((prev) => {
      const rest = prev.filter((l) => l.key !== 'next-visit');
      return now
        ? [...rest, { key: 'next-visit', title: `Recheck around ${formatVisitDate(now)}`, note: booking ? 'booked' : 'not booked yet' }]
        : rest;
    });
  }, [refreshRecheck]);

  /** *Clear the recheck*: null, with *Undo*. Never a booking (PM, 2026-12-01). */
  async function clearRecheck() {
    const id = visitIdRef.current;
    if (!id) throw new Error('clearRecheck: no visit');
    await flushFields();
    await clearRecheckWithUndo(id, (held) => void syncRecheckFromRecord(held));
  }

  /** *Book it*: the one booking flow, seeded with the recheck's date. What was typed is
   *  written first, because the visits list re-reads the record. */
  async function handleBookRecheck() {
    // A ref, not state: two taps in one tick would otherwise push two booking screens.
    if (busyRow || !petId || !nextVisitAt || bookingRecheck.current) return;
    bookingRecheck.current = true;
    try {
      await flushOnLeave();
      router.push({
        pathname: '/vet-visits',
        params: { pet: petId, add: 'booked', reason: 'recheck', on: nextVisitAt },
      });
    } finally {
      bookingRecheck.current = false;
    }
  }

  async function handleAddPaperwork() {
    if (busyRow || !petId) return;
    setBusyRow('paperwork');
    try {
      const id = await ensureVisit();
      const { groupId, skipped } = await captureVisitPaperwork(petId);
      if (groupId) {
        await linkVetDocumentVisit(groupId, id);
        setPaperwork((prev) => (prev.includes(groupId) ? prev : [...prev, groupId]));
        note({ key: 'paperwork', title: 'Paperwork', note: 'in Vet Files' });
      }
      if (skipped) Alert.alert('Some files were skipped', skipped);
    } catch (err) {
      sayFailed(err, 'paperwork');
    } finally {
      setBusyRow(null);
    }
  }

  async function handleSave() {
    // `busyRow` AS WELL AS `saving`, and it is not belt-and-braces: every plan handler
    // takes that mutex and `handleSave` did not, so a Save landing while a row's write
    // was still in flight ran concurrently with it. The in-flight promise in
    // `ensureVisit` means they can no longer create two visits — but the moment's
    // `linked` list is built from `note()` calls, and one that had not fired yet would
    // be missing from the list the owner is shown.
    // `channelBusy` too: a Save racing a chip flip could write "Talked about it" between the
    // flip's retraction and its channel write (adversarial pass 1, B1c).
    if (saving || busyRow || channelBusy || !petId) return;
    setSaving(true);
    try {
      // `ensureVisit` writes these same fields when it CREATES the row, so the update
      // is only for a row that already existed when this call started. Writing them
      // twice would move `updated_at` on a row nothing changed, which under LWW lets
      // a no-op win over another device's real edit.
      //
      // The in-flight slot counts as "existed", and that is not belt-and-braces: a
      // create started by a plan action and still resolving did NOT see the fields as
      // they stand now, so skipping the update there would silently drop whatever the
      // owner typed between the two.
      const id = await ensureVisit();
      // Only what changed since the record last moved: a create that began before the last
      // edit is caught up, and a *Done* with no change writes nothing (R5, AC 16).
      await flushFields();
      // EN-9 (PR-35): each *Talked about it* is the owner's answer, dated by this visit and
      // naming it (082 requires a visit source to name its visit). Written before the push
      // so the visit's landing sends them on (`sendWhatWaitedOnVisits`); the queue holds each
      // until the visit has landed. *Not this time* and *Later* write nothing (§3.2).
      const visitedOn = localDateKey(fields.visitedAt);
      // `note` is state, read by the moment below from this render's closure, so the lines
      // written here are also carried into the moment directly.
      const careLines: LinkedLine[] = [];
      // CUL-2829 instance 1 (Vet contacts R5): a call, text or email answers no warning. Not on
      // the flag: a contact's channel is a fact of the record, and `recordCareAnswer` refuses
      // the same write behind this.
      // Only a record that SAYS in_clinic answers (louder than "not remote": a channel this
      // screen has not read yet answers nothing).
      const answerable = recordChannel === 'in_clinic' ? answerableConcerns(homeConcerns, visitedOn) : [];
      for (const c of answerable) {
        if (concernAnswers[c.sign] !== 'talked' || answeredSigns.current.has(c.sign)) continue;
        // Claimed BEFORE the await: a second Save in the same frame passes the `saving` state
        // guard, and must not write the answer twice (code review). Released if the write fails.
        answeredSigns.current.add(c.sign);
        try {
          await recordCareAnswer({
            petId,
            sign: c.sign,
            source: tickedSigns.current.has(c.sign) ? 'at_vet_tick' : 'visit_answer',
            anchorOn: visitedOn,
            vetVisitId: id,
          });
        } catch (e) {
          answeredSigns.current.delete(c.sign);
          // The record became a contact on another phone after this screen read it: nothing is
          // written, and nothing is said as written.
          if (e instanceof CareAnswerRefused) continue;
          throw e;
        }
        const line: LinkedLine = { key: `care:${c.sign}`, title: c.title, note: 'talked about it' };
        careLines.push(line);
        note(line);
      }
      if (appointment && answeredSigns.current.size > 0) void clearCareVisitTicksFor(appointment.id);
      syncPendingVetVisits().catch(console.error);
      if (answeredSigns.current.size > 0) void pushCareAnswers();

      // A contact the sheet just saved: its saved moment (C4, C5). The check is earned only
      // when nothing is open for the pet; an unread Signal counts as open (C-12).
      if (reopenId && justSaved && isContact && isRemoteChannel(recordChannel)) {
        // Every pet the contact was about (*Also about*, B3), each read as open unless a
        // CURRENT cache answered with no safety card (B2). See lib/vetContactMoment.
        const alsoIds = (also ?? '').split(',').filter((id) => id && id !== petId);
        const liveWarning = await contactHasOpenWarning([petId, ...alsoIds]);
        setSummary(
          describeContactSave({
            petName: resolveRecordPetName(pets, petId),
            alsoNames: alsoIds.map((id) => resolveRecordPetName(pets, id)),
            channel: recordChannel,
            liveWarning,
            // Vet instructions R4 wires this when its row lands (whichever merges second).
            watchedSign: false,
            linked: linkedLinesAsOf(linked, localDateKey(new Date()), (day) => formatVisitDate(day)),
          }),
        );
        commitVisit();
        return;
      }

      // A reopen goes back to the visit with no saved moment (R5: the moment plays on the
      // first save only). The date note above the field already said what a moved date does.
      if (reopenId) {
        if (router.canGoBack()) router.back();
        else router.replace(`/vet-visits/${id}`);
        return;
      }

      // The moment's consequence lines are DERIVED from what the record now says,
      // not asserted: a visit logged behind one already on file changes neither the
      // report window nor Home, and the moment says so by saying nothing.
      const consequence = await readVisitConsequence({
        id,
        pet_id: petId,
        visited_at: localDateKey(fields.visitedAt),
      });
      setSummary(
        describeVisitSave({
          petName: resolveRecordPetName(pets, petId),
          consequence,
          // As of the SAVE, so a course stopped before midnight and saved after it
          // names its day rather than saying "today" (CUL-1092).
          linked: linkedLinesAsOf(
            [...linked.filter((l) => !careLines.some((c) => c.key === l.key)), ...careLines],
            localDateKey(new Date()),
            (day) => formatVisitDate(day),
          ),
        }),
      );
      // A soft impact, never a success chime (the issue's ruling). `commitRoutine`
      // — the verb a meal or a dose uses — plays the system SUCCESS notification,
      // which is exactly the beat a vet visit must not have; `commitVisit` is its own
      // verb rather than a second caller of `commitSymptom`, because the vocabulary is
      // one verb per MOMENT. Fire-and-forget, like every verb in lib/haptics.
      commitVisit();
    } catch (err) {
      sayFailed(err, 'save');
    } finally {
      setSaving(false);
    }
  }

  /** *What the vet sent* on a contact (CUL-2767, §4.3 item 1): Vet Files' own pickers, the
   *  rows filed under the contact at insert, then the list re-read from the record. */
  function handleAddContactDocument() {
    if (busyRow || !petId) return;
    const pick = (source: ContactDocumentSource) => void addContactDocument(source);
    Alert.alert('What the vet sent', undefined, [
      { text: 'Screenshots from Photos', onPress: () => pick('photo_library') },
      ...(pdfAvailable ? [{ text: 'A PDF from Files', onPress: () => pick('files') }] : []),
      { text: 'Take a photo', onPress: () => pick('camera') },
      { text: 'Cancel', style: 'cancel' as const },
    ]);
  }

  async function addContactDocument(source: ContactDocumentSource) {
    if (busyRow || !petId) return;
    setBusyRow('paperwork');
    try {
      const id = await ensureVisit();
      const { groupId, skipped } = await captureContactDocuments(petId, id, source);
      if (groupId) {
        setPaperwork((prev) => (prev.includes(groupId) ? prev : [...prev, groupId]));
        note({ key: 'paperwork', title: 'What the vet sent', note: 'in Vet Files' });
        // The rows are filed; a failed re-read only leaves the list a step behind, and must not
        // be said as a failed save. Several PDFs are several groups, so the list is the record's.
        try {
          const detail = await readVetVisitDetail(id);
          if (detail) {
            setContactDocs(detail.documents);
            setPaperwork(detail.documents.map((d) => d.groupId));
          }
        } catch (e) {
          console.warn('[after-visit] contact documents re-read failed:', e);
        }
      }
      if (skipped) Alert.alert('Some files were skipped', skipped);
    } catch (err) {
      sayFailed(err, 'contact document');
    } finally {
      setBusyRow(null);
    }
  }

  /**
   * CUL-2835 (spec AC 19, R12): a saved visit's channel, from How did it go?. Phone, Text or
   * Email turns the record into a contact and every exam reader stops counting it (PR-03). The
   * way back is the contact's own Edit sheet. What was typed is written first.
   *
   * ANY ANSWER THE VISIT GAVE IS TAKEN BACK FIRST (R5, code review). "Talked about it at this
   * visit" is no longer true of a phone call, and a contact never answers a warning, so the
   * concern is raised again. Retractions only ever re-raise; if the channel write then fails the
   * record stays an exam with its answers withdrawn, the louder of the two halves.
   */
  async function handleChannelChange(next: VisitChannel) {
    const id = visitIdRef.current;
    if (!id || channelBusy || busyRow || saving) return;
    setChannelBusy(true);
    try {
      await flushFields();
      if (isRemoteChannel(next)) {
        const retracted = await retractVisitCareAnswers(id);
        if (retracted.length > 0) {
          answeredSigns.current = new Set();
          setAnsweredOnRecord(new Set());
          setConcernAnswers({});
          void pushCareAnswers();
          Alert.alert(
            'Home will keep asking',
            'A call, text or email doesn’t count as talking it over at a visit, so what Home was raising stays raised.',
          );
        }
      }
      await updateVisitDetails(id, { channel: next });
      if (recordRef.current) recordRef.current = { ...recordRef.current, channel: next };
      setRecordChannel(next);
      syncPendingVetVisits().catch(console.error);
    } catch (err) {
      sayFailed(err, 'channel');
      // A retraction that failed part-way withdrew some answers: the screen re-reads what still
      // stands, so it never shows "talked about it" over an answer already taken back.
      readVisitCareAnswers(id)
        .then((standing) => {
          answeredSigns.current = new Set(standing);
          setAnsweredOnRecord(standing);
        })
        .catch((e) => console.warn('[after-visit] care answers re-read failed:', e));
    } finally {
      setChannelBusy(false);
    }
  }

  async function handleRegimenAdded(regimen: Regimen) {
    setSheet(null);
    // ASKED OF THE RECORD, not asserted (CUL-825). `startRegimen` throws when the
    // link is refused, so reaching here should mean the link landed — but "should"
    // is the word this rule exists to delete, and a line claiming provenance the row
    // does not hold would be the moment lying about where a prescription came from.
    //
    // `readActiveCourses` rather than `loadPlan`, because adding a medication cannot
    // have changed the trial — and the list it returns is the one this row is about,
    // so it is used for both the line and the re-render. Guarded on `petId`: an
    // unguarded `: []` would empty a list the owner is looking at.
    if (!petId) return;
    const courses = await readActiveCourses(petId);
    const written = courses.find((c) => c.id === regimen.id);
    setStartedHere((prev) => new Set([...prev, regimen.id]));
    if (scopedReopen) {
      // The new course names this visit, so it joins the reopened plan; nothing else does.
      const own = ownCourses(courses);
      setLinkedCourseIds(new Set(own.map((c) => c.id)));
      setCourses((prev) => mergePlanCourses(prev, own, settledCourseIds.current));
      note({
        key: `course:${regimen.id}`,
        title: `${regimen.drug_name} started`,
        note: written?.vetVisitId ? 'linked to this visit' : 'started',
      });
      return;
    }
    note({
      key: `course:${regimen.id}`,
      title: `${regimen.drug_name} started`,
      note: written?.vetVisitId ? 'linked to this visit' : 'started',
    });
    // Merged, not replaced: a course stopped earlier on this screen is absent from
    // the active read and must keep its settled row (CUL-951).
    setCourses((prev) => mergePlanCourses(prev, courses, settledCourseIds.current));
  }

  async function handleTrialStarted(trialId: string) {
    setSheet(null);
    setTrialVerdict((prev) => prev ?? 'keep');
    // Named from the record rather than from the sheet's form state, so the line says
    // what was written.
    const active = petId ? await getActiveTrialForPet(petId) : null;
    note({
      key: 'trial',
      title: `${trialMomentTitle(active?.foodLabel)} started`,
      // Asked of the RECORD at the moment the line is written (CUL-825): the trial
      // carries the link only if `startDietTrial` accepted it, and a line claiming a
      // link the row does not hold would be the moment lying about provenance.
      note: (await readTrialVisitLink(trialId)) ? 'linked to this visit' : 'started',
    });
    if (petId) await loadPlan(petId);
  }

  const petName = resolveRecordPetName(pets, petId);
  const trialRow: TrialRow | null = trial
    ? {
        id: trial.id,
        label: trial.foodLabel?.trim() || 'Diet trial',
        // Day math through the ONE shared helper (B-421) — never re-derived here.
        dayLine: describeActiveTrial(trial).dayLine,
        linkedHere: trialLinkedHere,
        window: extendWindowOf(trial),
      }
    : null;

  return (
    <SafeAreaView style={styles.container} edges={['top', 'left', 'right']}>
      {summary ? (
        <>
          <Header />
          <VisitSavedMoment
            summary={summary}
            onDone={() => {
              // Onto the visit as written, so the owner lands on the record they just
              // made rather than back on the form that made it.
              if (visitId) router.replace(`/vet-visits/${visitId}`);
              else router.replace('/vet-visits');
            }}
          />
        </>
      ) : (
        <>
          <Header
            leading="back"
            onLeadingPress={async () => {
              // Writes before it leaves, so the visit it returns to reads the new text (the
              // blur's flush then finds nothing left to write). A no-op before the visit exists.
              if (visitIdRef.current) await flushOnLeave();
              if (router.canGoBack()) router.back();
              else router.replace(reopenId ? `/vet-visits/${reopenId}` : '/vet-visits');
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
          ) : petId ? (
            <KeyboardAvoidingView
              style={styles.fill}
              behavior={Platform.OS === 'ios' ? 'padding' : undefined}
            >
              <ScrollView
                ref={scrollRef}
                contentContainerStyle={styles.scroll}
                showsVerticalScrollIndicator={false}
              >
                <AfterVisitBody
                  petName={petName}
                  fields={fields}
                  onChangeField={changeField}
                  courses={courses}
                  courseVerdicts={courseVerdicts}
                  settledCourses={settledCourses}
                  onCourseVerdict={handleCourseVerdict}
                  onAddCourse={openMedicationSheet}
                  trial={trialRow}
                  trialVerdict={trialVerdict}
                  endedTrial={endedTrial}
                  onTrialVerdict={handleTrialVerdict}
                  extendedTrial={extendedTrial}
                  onExtendTrial={handleExtendTrial}
                  extendRefusal={extendRefusal}
                  onExtendChoiceChange={() => setExtendRefusal(null)}
                  onStartTrial={openTrialSheet}
                  // `returnTo=back`: food-capture otherwise ends in `dismissAll()`, which pops
                  // every root-stack screen above the tabs, this one included, and loses the
                  // unsaved form (the trial-foods precedent, B-625).
                  onAddFood={() => router.push('/food-capture?returnTo=back')}
                  nextVisitAt={nextVisitAt}
                  recheckBooking={recheckBooking}
                  onSetNextVisit={handleSetNextVisit}
                  onBookRecheck={handleBookRecheck}
                  onOpenRecheck={() => void openRecheckSheet()}
                  recheckRowRef={(node) => {
                    recheckRowRef.current = node;
                  }}
                  savesAsTyped={visitId !== null}
                  paperworkCount={paperwork.length}
                  onAddPaperwork={handleAddPaperwork}
                  busyRow={busyRow}
                  saving={saving}
                  onSave={handleSave}
                  // A call, text or email answers no warning (R5): nothing to ask about here.
                  homeConcerns={recordChannel === 'in_clinic' ? answerableConcerns(homeConcerns, localDateKey(fields.visitedAt)) : []}
                  concernAnswers={concernAnswers}
                  onConcernAnswer={(c, answer) => setConcernAnswers((prev) => ({ ...prev, [c.sign]: answer }))}
                  answeredOnRecord={answeredOnRecord}
                  reopened={reopened}
                  visitLabel={reopened ? visitLabel : null}
                  linkedCourseIds={reopened ? linkedCourseIds : undefined}
                  trialHeldElsewhere={trialHeldElsewhere}
                  heldTrialLabel={heldTrialLabel}
                  dateNote={
                    reopened && anchors === true
                      ? `Moving this date moves where ${petName}’s vet report starts.`
                      : null
                  }
                  contact={
                    isContact && isRemoteChannel(recordChannel)
                      ? {
                          eyebrow: contactAfterEyebrow(recordChannel, localDateKey(fields.visitedAt), fields.reason),
                          documents: contactDocs,
                          onOpenDocument: (groupId) => router.push(`/vet-document/${groupId}`),
                          onAddDocument: handleAddContactDocument,
                          noun: recordNoun(recordChannel),
                          thisNoun: thisContact(recordChannel),
                          leaveNote: contactLeaveNote(recordChannel),
                          startedHereCourseIds: startedHere,
                        }
                      : null
                  }
                  channelChips={
                    VISIT_CHANNEL_CHIPS_ON && contactsOn && reopened && recordChannel === 'in_clinic' && visitId
                      ? { value: recordChannel, onChange: (c) => void handleChannelChange(c), busy: channelBusy || saving || !!busyRow }
                      : null
                  }
                  onPlanLayout={(y) => {
                    if (!scrollToPlan.current) return;
                    scrollToPlan.current = false;
                    scrollRef.current?.scrollTo({ y: Math.max(0, y - theme.space2), animated: !reducedMotionNow() });
                  }}
                />
              </ScrollView>
            </KeyboardAvoidingView>
          ) : loaded ? (
            <View style={styles.centre}>
              <ThemedText style={styles.missing}>
                {reopened ? 'This visit is no longer on the record.' : 'This appointment is no longer on the record.'}
              </ThemedText>
            </View>
          ) : null}

          {/* AT MOST ONE MODAL IS EVER MOUNTED (AC 7, the CUL-662 pin). Mounted
              conditionally rather than kept resident behind `visible={false}`: a
              resident Modal is still a Modal in the tree, so two of them would be two
              even while both are closed. */}
          {sheet?.kind === 'med' && petId ? (
            <AddMedicationModal
              visible
              petId={petId}
              existingRegimen={sheet.editing ?? undefined}
              vetVisitId={visitId}
              onClose={() => setSheet(null)}
              onAdded={handleRegimenAdded}
              onUpdated={(regimen) => {
                setSheet(null);
                note({
                  key: `course:${regimen.id}`,
                  title: `${regimen.drug_name} changed`,
                  // The verdict's answer, carried rather than re-asserted (F5): the edit
                  // (`updateRegimen`) never writes the link, so whether this visit is the
                  // course's provenance was settled when *Changed* was tapped. This
                  // used to say "linked to this visit" for every course, overwriting the
                  // honest line the verdict had just written.
                  note: sheet.editing !== null && sheet.linkedNow ? 'linked to this visit' : 'still on it',
                });
                if (petId) void loadPlan(petId);
              }}
            />
          ) : null}
          {sheet?.kind === 'end-trial' ? (
            <EndTrialReasonSheet
              petName={petName}
              copy={sheet.copy}
              prompt={sheet.prompt}
              onKeep={() => setSheet(null)}
              onEnd={(reason) => {
                const { endOn } = sheet;
                setSheet(null);
                destructiveConfirm();
                void applyTrialVerdict('ended', endOn, reason);
              }}
            />
          ) : null}
          {sheet?.kind === 'recheck' ? (
            <RecheckSheet
              petName={petName}
              nextVisitAt={nextVisitAt}
              visitDay={localDateKey(fields.visitedAt)}
              booked={recheckBooking !== null}
              bookings={sheet.bookings}
              onSet={writeNextVisit}
              onBook={() => {
                setSheet(null);
                void handleBookRecheck();
              }}
              onClear={clearRecheck}
              onOpenBooking={(appointmentId) => {
                // A door out of a sheet dismisses the sheet first (C-14), then goes.
                setSheet(null);
                void flushOnLeave().then(() =>
                  router.push(`/vet-visits/edit-appointment?appointment=${appointmentId}`),
                );
              }}
              onClose={closeRecheckSheet}
            />
          ) : null}
          {sheet?.kind === 'trial' && petId ? (
            <StartTrialModal
              visible
              petId={petId}
              petName={petName}
              species={pets.find((p) => p.id === petId)?.species ?? null}
              vetVisitId={visitId}
              onClose={() => {
                setSheet(null);
                // Only a trial that STARTS switches anything, and a start never lands
                // here: `handleTrialStarted` closes the sheet itself. Closed without
                // one, *Switched* goes back to the answer it replaced (CUL-1092).
                setTrialVerdict((v) => (v === 'switched' ? verdictBeforeSwitch.current : v));
              }}
              onStarted={handleTrialStarted}
              onAddFood={() => {
                // The pending re-open lives in a REF consumed once on focus, never in
                // state (C-22 / CUL-170), so the owner lands back here WITH the sheet.
                // `returnTo=back` is what brings them back here at all: food-capture
                // otherwise ends in `router.dismissAll()`, which pops this root-stack
                // screen along with it (the trial-foods precedent, B-625).
                resumeTrialSheet.current = true;
                setSheet(null);
                router.push('/food-capture?returnTo=back');
              }}
              onLogFirstMeal={() => {
                setSheet(null);
                // The button says "Log a meal for {pet}", so it lands on the meal
                // logger, as its twin on the Pet tab does (CUL-503, PM-ruled
                // 2026-09-23). It used to push the bare type picker.
                router.push('/log?type=meal');
              }}
            />
          ) : null}
        </>
      )}
    </SafeAreaView>
  );
}

/** The course as the medication editor seeds from. A structural build rather than a
 *  second read: every field came from the same local row. */
function toRegimen(course: ActiveCourse): Regimen {
  return {
    id: course.id,
    pet_id: course.petId,
    medication_item_id: course.medicationItemId,
    drug_name: course.drugName,
    dose_amount: course.doseAmount,
    route: course.route,
    doses_per_day: course.dosesPerDay,
    schedule_notes: course.scheduleNotes,
    indication: course.indication,
    prescribed_by: course.prescribedBy,
    started_at: course.startedAt,
    target_duration_days: course.targetDurationDays,
    target_duration_doses: course.targetDurationDoses,
    status: 'active',
    ended_at: null,
  };
}

/** The concerns a visit on `visitedOn` can be asked about: none whose answer could not be
 *  true for that day (a visit before the concern began, or before it came back). Re-derived
 *  from the date field, so moving the visit date moves the list with it. */
function answerableConcerns(rows: readonly HomeConcernRow[], visitedOn: string): HomeConcernRow[] {
  return rows.filter((r) => r.answerableFrom === null || visitedOn >= r.answerableFrom);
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

/** The record's window for *Extended*'s panel, off the ONE shared day counter (B-421).
 *  Null when `started_at` is unreadable: no counter, no floor, nothing honest to offer. */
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
