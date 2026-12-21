import { useCallback, useRef, useState, type ReactNode } from 'react';
import { Alert, ScrollView, Share, StyleSheet, TouchableOpacity, View, type HostInstance } from 'react-native';
import { MoreHorizontal } from 'lucide-react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { colorRoles, theme } from '../../constants/theme';
import { Header } from '../../components/ui';
import { ThemedText } from '../../components/ui/ThemedText';
import { WhorlSpinner } from '../../components/brand/WhorlSpinner';
import { AddMedicationModal } from '../../components/profile/AddMedicationModal';
import { StartTrialModal } from '../../components/profile/StartTrialModal';
import { TodayVisit } from '../../components/vetvisits/TodayVisit';
import { VisitDetailBody, visitDocumentLabel } from '../../components/vetvisits/VisitDetailBody';
import { VisitSummarySlot } from '../../components/visitSummary/VisitSummarySlot';
import { linkRowKey, RECHECK_ROW_KEY, VisitPage, type VisitFactField, type VisitLinkedItemRef } from '../../components/vetvisits/VisitPage';
import { VisitReports } from '../../components/vetvisits/VisitReports';
import { VisitSheet, isPanelKind, type VisitSheetKind } from '../../components/vetvisits/VisitSheet';
import { AddQuestionPanel } from '../../components/vetvisits/AddQuestionSheet';
import { AddToVisitSheet } from '../../components/vetvisits/AddToVisitSheet';
import { LinkedItemSheet } from '../../components/vetvisits/LinkedItemSheet';
import { PaperworkSheet } from '../../components/vetvisits/PaperworkSheet';
import { RecheckSheet } from '../../components/vetvisits/RecheckSheet';
import { clearRecheckWithUndo, dismissRecheckUndo, setVisitRecheck } from '../../lib/visitRecheckActions';
import { QuestionPanel, type QuestionPanelHandle } from '../../components/vetvisits/QuestionSheet';
import { useVisitQuestionEdits } from '../../hooks/useVisitQuestionEdits';
import { useIsOnline } from '../../hooks/useIsOnline';
import { focusAccessibility } from '../../lib/a11yFocus';
import { resolveRecordPetName, usePetStore } from '../../store/petStore';
import {
  channelOf,
  clampVisitDate,
  localDateKey,
  moveVisitDateTakingOff,
  readAppointmentForVisit,
  readRecheckBooking,
  readRecheckBookingsToName,
  type NamedRecheckBooking,
  formatVisitDate,
  readVetVisitDetail,
  readVisitConsequence,
  updateVisitDetails,
  visitDateCrossings,
  type AppointmentQuestion,
  type RecheckBooking,
  type VetVisitDetail,
  type VisitDateCrossing,
  type VisitDetailsPatch,
  newRecordNotLinkedCopy,
} from '../../lib/vetVisits';
import { syncPendingDietTrials, syncPendingMedications, syncPendingVetVisits } from '../../lib/sync';
import {
  CareAnswerRefused,
  VisitAnswerNotWritten,
  VISIT_ANSWER_SOURCE,
  pushCareAnswers,
  readVisitCareAnswerRows,
  restoreCareAnswer,
  retractVisitSignAnswers,
  type VisitCareAnswer,
} from '../../lib/careAnswers';
import {
  shownOnHomeAgainMessage,
  TALKED_ABOUT_NOT_WRITTEN,
  talkedAboutMessage,
  visitCareAnswerLine,
  visitConcernLine,
} from '../../lib/visitCareAnswers';
import { answerConcernAtVisit, readConcernsToOffer } from '../../lib/visitConcernAnswer';
import type { CareSign } from '../../lib/careState';
import type { HomeConcernRow } from '../../lib/careVisitConcerns';
import { vetPageHref } from '../../lib/visitPageDoors';
import { VISIT_NO_LONGER_BOOKED } from '../../lib/vetReminders';
import { visitAnchorsAnything } from '../../lib/vetVisitPlan';
import { readTrialScreenTrialId } from '../../lib/dietTrialFacts';
import { useSnackbarStore } from '../../store/snackbarStore';
import { BookVisitSheet, type BookVisitSubmit } from '../../components/vetvisits/BookVisitSheet';
import { visitCourseHref, visitTrialHref } from '../../lib/visitPlanDoors';
import { captureVisitResults, type VisitResultsSource } from '../../lib/visitPaperwork';
import { isDocumentPickerAvailable } from '../../lib/vetDocumentCapture';
import { forgetDayPlan, readDayPlan } from '../../lib/visitDayPlan';
import { forgetHeldSwitch, heldSwitchAction, heldSwitchNotice, readHeldSwitch } from '../../lib/visitHeldSwitch';
import { getActiveTrialForPet } from '../../lib/dietTrialSetup';
import { visitToPlainText } from '../../lib/visitShareText';
import { stashLine, stashSend, takeNotesEdit } from '../../lib/visitSummaryHandoff';
import { isRemoteChannel, recordNoun } from '../../lib/vetContacts';
import { HOME_KEEPS_ASKING, turnVisitIntoContact } from '../../lib/visitChannel';
import {
  VisitDeleteRefused,
  deleteVetVisit,
  readVisitDeleteConsequence,
  visitDeleteConfirm,
  type VisitDeleteConsequence,
} from '../../lib/visitDelete';
import { destructiveConfirm } from '../../lib/haptics';
import { useVetContactsOn } from '../../hooks/useVetContacts';
import type { VisitChannel } from '../../lib/vetVisits';
import { SheetPresence } from '../../components/motion/RisingSheet';

// One visit: the one page's Visited face (Correct the visit row 02, CUL-2817; spec §4.5).
//
// A CLINIC VISIT is `VisitPage`: no *Edit* (D2), ⋯ holds *Share*, and each fact corrects in
// the page's one sheet. A CALL, TEXT OR EMAIL keeps its shipped page and its own *Edit* sheet
// (Vet contacts R12): the Visited face is drawn for an exam.
//
// EVERY DOOR LANDS HERE, AND NONE LEAVES FOR A RETIRED SCREEN (row 13, CUL-2825; CV-13).
// *Something new* on a visit starts the medication or the trial in this page's one Modal,
// with the visit as its origin. The one door left to `app/vet-visits/after.tsx` is a
// contact's *Add to the plan*: that file is the contact screen now and nothing else
// (`guards/visitDoors.test.ts`).
//
// *TALKED ABOUT IT* IS GIVEN HERE (CV-13.4; the PM's ruling on CUL-2941). The concerns Home
// is still raising that this visit can answer are read with the visit, and a press goes
// through `lib/visitConcernAnswer.ts`, which asks the record again before it writes.
//
// THE HOST OWNS EVERY READ AND WRITE. The visit, its booking, the booking that answers its
// recheck, the answers given at it and which trial the trial screen would show are each read
// here; a read that only widens an optional section never blanks the visit when it fails.
// Every write is keyed on the visit's own id and pet, never the active pet (CV-02.7).
//
// THE ID IS A VISIT OR A BOOKING (row 11, CUL-2929; CV-11.0). Every door lands here. The id
// is read as a visit first; when no visit answers, `TodayVisit` reads it as a booking and
// draws the Today face, with this screen's own loading, failed and missing states. *Save*
// there turns the page: the same screen re-reads under the new visit's id, no navigation.
// *Switched* on the day opens the trial setup here, over the Visited face, once the visit
// it belongs to exists (PM, 2026-11-30, call A), as this screen's one Modal.
//
// *Delete* is still VV-6's, gated on CUL-19 deploying the reader that honours
// `deleted_at` — a control that soft-deletes a visit the live report still counts
// would move nothing an owner can see.
export default function VetVisitScreen() {
  const { id: routeId, ask, pet: reminderPet } = useLocalSearchParams<{ id: string; ask?: string; pet?: string }>();
  // Home's *Add a question* arrives with `ask=1`: the booking's add sheet opens once. Held in
  // a ref armed from its initialiser, never re-read from the route (C-22).
  const askOnArrival = useRef(ask === '1');
  // A reminder's tap names its pet (CUL-2729). If its booking is gone (cancelled since), the
  // owner is sent to THAT pet's vet page and told why, once.
  const staleTapPet = useRef(typeof reminderPet === 'string' && reminderPet.length > 0 ? reminderPet : null);
  // What the door said before any read answered: Back during the first read still lands on
  // that pet's page. An id the account does not hold falls back to the active pet there.
  const arrivalPet = typeof reminderPet === 'string' && reminderPet.length > 0 ? reminderPet : null;
  // The pet of the booking on screen, for Back on a cold start.
  const [bookingPetId, setBookingPetId] = useState<string | null>(null);
  // The visit a booking on this route became (row 11): set by *Save* on the Today face, or
  // by opening a booking that is already logged. It wins over the route's id from then on.
  const [turnedVisitId, setTurnedVisitId] = useState<string | null>(null);
  const id = turnedVisitId ?? routeId;
  // The Today face's ⋯, handed up while a booking is on screen; null on every other state.
  const [bookingMenu, setBookingMenu] = useState<(() => void) | null>(null);
  // *Switched* was chosen on the day: the trial setup opens once the visit is on screen.
  const [trialSetup, setTrialSetup] = useState(false);
  // True while the setup is open or about to open (a turn that asked for it, the way back
  // from `/food-capture`): a held switch is not named over the setup that is finishing it.
  const setupWanted = useRef(false);
  // Mirrors `trialSetup`, so a focus can put `setupWanted` back to the truth: a way out that
  // never came back through the focus (a door elsewhere) must not leave the notice silenced.
  const setupOpen = useRef(false);
  const openTrialSetup = useCallback((open: boolean) => {
    setupWanted.current = open;
    setupOpen.current = open;
    setTrialSetup(open);
  }, []);
  // The visit a held switch was named for on this focus: one notice per open, never one per
  // re-read (a note saved, a document filed and the midnight rebuild each read again).
  const namedFor = useRef<string | null>(null);
  // *Something new* → a medication: its setup, opened once the sheet that offered it is down.
  const [medicationSetup, setMedicationSetup] = useState(false);
  // The setup was left for `/food-capture`; consumed once on the way back (C-22).
  const resumeTrialSetup = useRef(false);
  const pets = usePetStore((s) => s.pets);
  // Read by the load's one sentence, without making the read depend on the list's identity.
  const petsRef = useRef(pets);
  petsRef.current = pets;
  // Read only to decide whether a course's door may open the Pet tab, which draws the active
  // pet (`lib/visitPlanDoors.ts`); the page itself names the RECORD's pet.
  const activePetId = usePetStore((s) => s.activePet?.id ?? null);
  const [resultsBusy, setResultsBusy] = useState(false);
  // Vet contacts R12 (CUL-2766): *Edit* on a saved call, text or email opens the logging
  // sheet on it, all four chips, so a wrong channel can be put right. A clinic visit's *Edit*
  // is How did it go?, as shipped. Flag off, *Edit* is what it was for every row.
  const [editing, setEditing] = useState(false);
  const [editSaving, setEditSaving] = useState(false);
  // CUL-2835, carried over from the retired How did it go? screen: with the vet contacts
  // switch on, the ⋯ menu can say a saved visit was a call, text or email. PARKED FOR THE PM
  // (CUL-2825's brief): where this correction lives on the page is a design call, so it sits
  // behind the same per-account switch it always had and draws nothing without it.
  const contactsOn = useVetContactsOn();
  const [channelBusy, setChannelBusy] = useState(false);
  // Probed once per mount, as Vet Files does (B-548): an older binary has no Files picker.
  const [pdfAvailable] = useState(() => isDocumentPickerAvailable());

  const [detail, setDetail] = useState<VetVisitDetail | null>(null);
  // The booking this visit was logged from: a report filed under it before the day is this
  // visit's report too (PR-22, CUL-2302).
  const [bookingId, setBookingId] = useState<string | null>(null);
  // Bumped on every focus read, so the reports section re-reads too: a report filed under this
  // visit, or taken off it, from the report screen shows on the way back.
  const [readTick, setReadTick] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);

  // The Visited face's own reads (CUL-2817). Each is optional to the page: null or empty
  // draws the quieter-claiming state (no "Booked", no door), never a guess.
  const [recheckBooking, setRecheckBooking] = useState<RecheckBooking | null>(null);
  const [careAnswers, setCareAnswers] = useState<VisitCareAnswer[]>([]);
  // False when the answers could not be read: the page then cannot say there are none (C-12).
  const [careAnswersKnown, setCareAnswersKnown] = useState(true);
  // One alert per open sheet for a write that keeps failing while the owner types.
  const fieldFailureSaid = useRef(false);
  const [screenTrialId, setScreenTrialId] = useState<string | null>(null);
  const [anchorsReport, setAnchorsReport] = useState(false);
  const [careBusyId, setCareBusyId] = useState<string | null>(null);
  // The concerns Home is still raising that this visit can answer (CV-13.4). Empty when
  // there are none AND when they could not be read: the page says nothing either way.
  const [concerns, setConcerns] = useState<HomeConcernRow[]>([]);
  const [concernBusySign, setConcernBusySign] = useState<string | null>(null);
  const [sheet, setSheet] = useState<VisitSheetKind | null>(null);
  const [crossing, setCrossing] = useState<{ newDay: string; items: VisitDateCrossing[] } | null>(null);
  const [dateBusy, setDateBusy] = useState(false);
  // Claimed synchronously, before any await: two taps in one frame both read the state
  // above as idle, and a second retraction of one answer is a second row (append-only).
  //
  // ONE LOCK FOR EVERY WRITE THAT MOVES WHAT AN ANSWER MEANS (adversarial pass, CUL-2825 B1):
  // an answer given or taken back, the visit's date, and the visit turned into a call. Each
  // had its own lock, so a *Talked about it* press could run beside a date move whose
  // "take back the misdated answers" read had already passed, leaving an answer dated a day
  // the visit no longer has. Held from the tap to the end of the WRITE and released before
  // the page re-reads, so a take-back tapped while the page is reading is not dropped. A tap
  // that finds it held does nothing, as a second tap on the same control always did. The
  // lock is this page's; the writers close their own gaps for any other caller
  // (`answerVisitConcern`, `moveVisitDateTakingOff`, `lib/visitChannel.ts`).
  const recordWriting = useRef(false);
  const showSnackbar = useSnackbarStore((s) => s.show);

  // ── The visit's questions (row 04, CUL-2818; CV-04) ──────────────────────────────
  // Corrected where they sit: the tick is one tap, the row opens the question's panel in the
  // page's one sheet. Every write is keyed on the VISIT's id; `lib/visitQuestionWrites.ts`
  // resolves whether the list lives on its booking or on the visit itself.
  const online = useIsOnline();
  const [openQuestionId, setOpenQuestionId] = useState<string | null>(null);
  const questionPanel = useRef<QuestionPanelHandle>(null);
  // Counts the lists painted from a write. A focus re-read that began before a write landed
  // holds the list from before it, so it keeps the questions on screen instead of its own.
  const questionPaints = useRef(0);
  // Each question row's node, so focus goes back to the row its sheet was opened from.
  const questionRows = useRef(new Map<string, HostInstance>());
  // The plan's and the paperwork's sheets (row 05, CV-05). A SEPARATE piece of state from
  // `sheet`, and the two are never set together: opening one closes the other, so the page
  // still presents exactly one `Modal` (CUL-662). `key` is the row to return focus to.
  const [linkSheet, setLinkSheet] = useState<
    | { kind: 'add' }
    | { kind: 'item'; item: VisitLinkedItemRef }
    | { kind: 'document'; document: { groupId: string; title: string } }
    // Row 06 (CV-06.1): the recheck's sheet. `bookings` null is a read that did not answer.
    | { kind: 'recheck'; bookings: NamedRecheckBooking[] | null }
    | null
  >(null);
  const linkRows = useRef(new Map<string, HostInstance>());
  const questionEdits = useVisitQuestionEdits({
    owner: detail ? { visitId: detail.visit.id } : null,
    questions: detail?.questions ?? [],
    // Painted from the write's own return, into the visit this page is still showing.
    onChanged: (next) => {
      questionPaints.current += 1;
      setDetail((d) => (d ? { ...d, questions: next } : d));
    },
  });

  // *SWITCHED* IS HELD UNTIL A TRIAL STARTS (CUL-2951; PM ruling (a), 2026-12-02). Save holds
  // it for this visit (`lib/visitHeldSwitch.ts`); the setup's start drops it. Until then it is
  // named on every open of this page and whenever the setup closes without a start, because the
  // old trial still runs and the vet report would read it as *Keep* with no stop reason. A new
  // trial running (from here or the Pet tab) means the switch is done: dropped without a word.
  // A trial read that does not answer leaves the switch held and says nothing (C-12).
  const nameHeldSwitch = useCallback(async (visitId: string, petId: string, contact: boolean, again = false) => {
    if (setupWanted.current) return;
    // Claimed before any await, so two reads in flight name it once. *again* is the setup
    // closing early: the owner has just left it, so it is said whatever this focus said.
    if (!again && namedFor.current === visitId) return;
    namedFor.current = visitId;
    if (!(await readHeldSwitch(visitId))) return;
    let runningId: string | null;
    try {
      runningId = (await getActiveTrialForPet(petId))?.id ?? null;
    } catch (err) {
      console.warn('[vet-visit] trial read for a held switch failed:', err);
      // Unanswered, so not settled: a later read on this open may still name it.
      namedFor.current = null;
      return;
    }
    // Read again after the trial read, behind any forget queued meanwhile: a start landing
    // in that gap has dropped it, and a notice now would contradict the trial just begun.
    const held = await readHeldSwitch(visitId);
    if (!held) return;
    if (heldSwitchAction(held, runningId) === 'forget') {
      await forgetHeldSwitch(visitId);
      return;
    }
    // Asked again after the awaits: the setup may have opened meanwhile.
    if (setupWanted.current) return;
    const notice = heldSwitchNotice(resolveRecordPetName(petsRef.current, petId), runningId === held.trialId);
    Alert.alert(notice.title, notice.body, [
      { text: 'Later', style: 'cancel' },
      { text: 'It wasn’t switched', onPress: () => void forgetHeldSwitch(visitId) },
      {
        text: 'Set it up',
        // A call, text or email draws no setup here: its plan is the contact screen's (line
        // above, *Add to the plan*), and the setup there holds and drops the switch too.
        onPress: () =>
          contact ? router.push(`/vet-visits/after?visit=${visitId}&at=plan`) : openTrialSetup(true),
      },
    ]);
  }, [openTrialSetup]);

  const load = useCallback(async () => {
    if (!id) {
      setLoading(false);
      setLoaded(true);
      return;
    }
    const paintsAtStart = questionPaints.current;
    try {
      // The booking only widens the optional reports section, so its failure never blanks the visit.
      const [read, booking] = await Promise.all([
        readVetVisitDetail(id),
        readAppointmentForVisit(id).catch((err) => {
          console.warn('[vet-visit] booking read failed:', err);
          return null;
        }),
      ]);
      // What the Visited face adds, read off the row just read. Each failure is logged and
      // leaves its section as the record-less state; none of them blanks the visit.
      const quiet = <T,>(label: string, fallback: T) => (err: unknown): T => {
        console.warn(`[vet-visit] ${label} read failed:`, err);
        return fallback;
      };
      const [recheck, answers, shownTrial, consequence, offer] = read
        ? await Promise.all([
            read.visit.next_visit_at
              ? readRecheckBooking(read.visit).catch(quiet('recheck booking', null))
              : Promise.resolve(null),
            readVisitCareAnswerRows(read.visit.id).catch(quiet('care answers', null)),
            read.trials.some((t) => t.status !== 'active')
              ? readTrialScreenTrialId(read.visit.pet_id).catch(quiet('trial screen', null))
              : Promise.resolve(null),
            readVisitConsequence(read.visit).catch(quiet('consequence', null)),
            readConcernsToOffer(read.visit.id).catch(quiet('concerns to offer', null)),
          ])
        : [null, [] as VisitCareAnswer[], null, null, null];
      setDetail((shown) =>
        read && shown && shown.visit.id === read.visit.id && questionPaints.current !== paintsAtStart
          ? { ...read, questions: shown.questions }
          : read,
      );
      setBookingId(booking?.id ?? null);
      // A choice for the trial still held for this visit's booking was never written: Save
      // drops it once it is applied, so one found here means the app died between the visit
      // and the trial (CUL-2942). Said once, on the visit it belonged to, then dropped.
      if (read && booking) {
        const unwritten = await readDayPlan(booking.id).catch(() => null);
        if (unwritten) {
          await forgetDayPlan(booking.id);
          Alert.alert(
            'The trial didn’t change',
            `What you chose for ${resolveRecordPetName(petsRef.current, read.visit.pet_id)}’s trial when you saved this visit was not written. You can change the trial from its own screen.`,
          );
        }
      }
      if (read) {
        const contact = isRemoteChannel(channelOf(read.visit.channel));
        await nameHeldSwitch(read.visit.id, read.visit.pet_id, contact).catch(console.error);
      }
      setRecheckBooking(recheck);
      setCareAnswers(answers ?? []);
      setCareAnswersKnown(answers !== null);
      // Offered only over answers that were read: with those unknown, a sign already
      // answered here could be offered a second time.
      setConcerns(answers !== null ? offer ?? [] : []);
      setScreenTrialId(shownTrial);
      setAnchorsReport(consequence ? visitAnchorsAnything(consequence) : false);
      setReadTick((n) => n + 1);
      setFailed(false);
      setLoaded(true);
    } catch (err) {
      console.warn('[vet-visit] read failed:', err);
      // A failed read is its OWN state, and it is not "this visit is gone" — the
      // first draft set `loaded` only inside the try, so a read error fell through
      // every branch to `: null` and the owner got a blank screen under a back
      // chevron. The list screen beside this one had it right; this is the C-12
      // three-states rule met on one screen and missed on its sibling.
      setFailed(true);
      setLoaded(true);
    } finally {
      setLoading(false);
    }
  }, [id, nameHeldSwitch]);

  const turnedTo = useRef<string | null>(null);

  useFocusEffect(
    useCallback(() => {
      // The way back from `/food-capture` reopens the setup: claimed before the read, so the
      // read does not name the switch the setup is about to finish.
      const resume = resumeTrialSetup.current;
      resumeTrialSetup.current = false;
      if (resume) openTrialSetup(true);
      else setupWanted.current = setupOpen.current;
      // A new open: a switch still held is named once more.
      namedFor.current = null;
      load();
      // E2's *Add what the vet said* on the visit summary (CUL-3026): its Notes sheet, once.
      if (takeNotesEdit(id)) openSheet('notes');
      // A cleared recheck's *Undo* goes with the page that can show its result (row 06).
      return () => dismissRecheckUndo();
    }, [load, openTrialSetup]),
  );

  // The booking has its visit: turn the page to it, on this screen (CV-11.2).
  const handleTurned = useCallback((visitId: string, opts: { openTrialSetup: boolean }) => {
    // The same visit again (a re-read found it logged as Save was turning the page): the
    // first call already turned the page, and a second spinner would have nothing to end it.
    if (turnedTo.current === visitId) return;
    turnedTo.current = visitId;
    setBookingMenu(null);
    setLoading(true);
    setLoaded(false);
    openTrialSetup(opts.openTrialSetup);
    setTurnedVisitId(visitId);
  }, [openTrialSetup]);
  // No visit and no booking answer this id. From a reminder's tap that means its booking was
  // cancelled since: that pet's vet page, with the line that says why (CUL-2729). Once, and
  // only for a pet the account holds; before the pet list has answered the ref stays armed.
  const handleBookingMissing = useCallback(() => {
    const petId = staleTapPet.current;
    if (!petId) return;
    const { pets: held, petsLoaded } = usePetStore.getState();
    if (!petsLoaded) return;
    staleTapPet.current = null;
    if (!held.some((p) => p.id === petId)) return;
    useSnackbarStore.getState().show({ message: VISIT_NO_LONGER_BOOKED }, { delayMs: 300 });
    router.replace(vetPageHref(petId));
  }, []);
  const handleBookingMenu = useCallback((open: (() => void) | null) => {
    // A function in state needs the updater form, or React calls it.
    setBookingMenu(() => open);
  }, []);

  // The RECORD's pet, never the active one (CUL-574 / AC 11): open a visit, switch
  // the store's active pet, and this screen still names the pet whose visit it is.
  // There is no `?? activePet?.name` rung — `resolveRecordPetName` already falls
  // back to an anonymous label, and correct-but-anonymous beats confidently wrong.
  const petName = resolveRecordPetName(pets, detail?.visit.pet_id);
  // Vet contacts (CUL-2749 PR-06): what the record is, in one word, for the header's labels.
  // "visit" for a clinic visit and an unknown channel. The RECORD decides (CUL-2830): a call
  // says "call" whatever this phone's switch says, so no surface here reads the switch.
  const noun = recordNoun(channelOf(detail?.visit.channel));

  // *Results arrived?* (CUL-2759): the paperwork capture, filed under this visit and typed as
  // results at insert. A refusal or a failure is said, never swallowed; a save re-reads the
  // visit so the new document is in its paperwork on the way back from the camera.
  async function handleResultsArrived(source: VisitResultsSource) {
    if (!detail || resultsBusy) return;
    setResultsBusy(true);
    try {
      const { groupId, skipped } = await captureVisitResults(detail.visit.pet_id, detail.visit.id, source);
      if (groupId) await load();
      if (skipped) Alert.alert('Some files were skipped', skipped);
    } catch (err) {
      console.warn('[vet-visit] results capture failed:', err);
      Alert.alert('That didn’t save', 'Something went wrong saving the results. Give it another try.');
    } finally {
      setResultsBusy(false);
    }
  }

  // *Share* (R8·6): the visit as plain text through the system share sheet, addressed to
  // no one. Built from the RECORD the screen just read, never from what is on screen, and
  // under the record's pet. A dismissed sheet is not an error; a sheet that cannot open is
  // said, never swallowed.
  // A failed local write keeps the sheet open with every field (mock B4), and is said.
  async function handleEditSubmit(input: BookVisitSubmit) {
    if (!detail || editSaving) return;
    setEditSaving(true);
    try {
      await updateVisitDetails(detail.visit.id, {
        visitedAt: input.day,
        clinicName: input.clinicName,
        vetName: input.vetName,
        reason: input.reason,
        channel: input.channel,
        contactedAt: input.contactedAt,
      });
      syncPendingVetVisits().catch(console.error);
      setEditing(false);
      await load();
    } catch (err) {
      console.warn('[vet-visit] contact edit failed:', err);
      // A row removed meanwhile (another device) can never take the edit, so "try again"
      // would be a promise the retry cannot keep: close and say what happened. A failed or
      // unreadable re-read keeps the sheet open, as any other failed write does.
      const still = await readVetVisitDetail(detail.visit.id).catch(() => undefined);
      if (still === null) {
        setEditing(false);
        await load();
        Alert.alert('That didn’t save', 'This one is no longer on the record.');
      } else {
        Alert.alert('That didn’t save', 'Try that again in a moment.');
      }
    } finally {
      setEditSaving(false);
    }
  }

  // ⋯ → *Delete this visit* (CUL-2826, mock §E1). One confirm and no Undo (C-21): notes cannot
  // be recreated. The confirm is read from the record at the tap, never from the screen, so it
  // names the photos, the booking and the report line as they stand. Under the page's one lock:
  // a delete is the last write that moves what an answer means.
  async function handleDelete() {
    if (!detail || recordWriting.current) return;
    const visitId = detail.visit.id;
    const petId = detail.visit.pet_id;
    let consequence: VisitDeleteConsequence | null;
    try {
      consequence = await readVisitDeleteConsequence(visitId);
    } catch (err) {
      console.warn('[vet-visit] delete consequence unread:', err);
      Alert.alert('That didn’t work', 'Try that again in a moment.');
      return;
    }
    setSheet(null);
    if (!consequence) {
      await load();
      return;
    }
    const confirm = visitDeleteConfirm(consequence, petName);
    Alert.alert(confirm.title, confirm.sentences.join(' '), [
      { text: 'Keep it', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => {
          destructiveConfirm();
          void runDelete(visitId, petId);
        },
      },
    ]);
  }

  async function runDelete(visitId: string, petId: string) {
    if (recordWriting.current) return;
    recordWriting.current = true;
    try {
      await deleteVetVisit(visitId);
      // A switch held for a visit that is gone has no page left to name it.
      void forgetHeldSwitch(visitId);
      // The tombstone goes first; the booking's release waits on it (visitReleasedSql), and the
      // visits drain sends what waited once it lands.
      syncPendingVetVisits().catch(console.error);
      recordWriting.current = false;
      router.replace(vetPageHref(petId));
    } catch (err) {
      recordWriting.current = false;
      if (err instanceof VisitDeleteRefused) {
        // Deleted on another phone meanwhile: what the owner asked for is already true.
        router.replace(vetPageHref(petId));
        return;
      }
      console.warn('[vet-visit] delete failed:', err);
      Alert.alert('That didn’t delete', 'The visit is still here. Try that again in a moment.');
      await load();
    }
  }

  // ⋯ → Phone, Text or Email: this visit was a contact. Answers given at it are taken back
  // first (`turnVisitIntoContact`), the louder order; the page then re-reads as the contact's.
  async function handleWasContact(next: VisitChannel) {
    if (!detail || recordWriting.current) return;
    recordWriting.current = true;
    setChannelBusy(true);
    try {
      const retracted = await turnVisitIntoContact(detail.visit.id, next);
      syncPendingVetVisits().catch(console.error);
      setSheet(null);
      if (retracted.length > 0) Alert.alert(HOME_KEEPS_ASKING.title, HOME_KEEPS_ASKING.body);
    } catch (err) {
      console.warn('[vet-visit] channel change failed:', err);
      Alert.alert('That didn’t save', 'Try that again in a moment.');
    } finally {
      recordWriting.current = false;
      setChannelBusy(false);
      // Whatever happened, what stands is read again: a retraction that landed before a
      // failed channel write must not leave an answer on screen that was taken back.
      await load();
    }
  }

  // ── The Visited face's writes (CUL-2817) ─────────────────────────────────────────

  // A fact typed in the sheet (§4.4 R5, saves as typed). Rejects so the sheet stays open over
  // the words; what failed is said here, once.
  async function handleSaveFields(patch: VisitDetailsPatch): Promise<void> {
    // No record to write to (the row went while the sheet was open) is a failed save, never
    // a quiet success: the sheet keeps the words.
    if (!detail) throw new Error('visit is no longer loaded');
    try {
      await updateVisitDetails(detail.visit.id, patch);
      fieldFailureSaid.current = false;
      syncPendingVetVisits().catch(console.error);
      const read = await readVetVisitDetail(detail.visit.id).catch(() => null);
      if (read) setDetail(read);
    } catch (err) {
      console.warn('[vet-visit] field save failed:', err);
      if (!fieldFailureSaid.current) {
        fieldFailureSaid.current = true;
        Alert.alert('That didn’t save', 'What you typed is still here. Try that again in a moment.');
      }
      throw err;
    }
  }

  async function writeDate(newDay: string, takeOff: VisitDateCrossing[]) {
    if (!detail || recordWriting.current) return;
    recordWriting.current = true;
    setDateBusy(true);
    try {
      // The move takes back, in its own transaction, every answer it leaves misdated
      // (`moveVisitDateTakingOff`): the concerns show on Home again, the louder side.
      const takenBack = await moveVisitDateTakingOff(detail.visit.id, newDay, takeOff);
      syncPendingVetVisits().catch(console.error);
      if (takenBack.length > 0) {
        void pushCareAnswers();
        showSnackbar({ message: `Home can raise what you talked about at this visit for ${petName} again.` });
      }
      if (takeOff.some((i) => i.kind === 'course')) syncPendingMedications().catch(console.error);
      if (takeOff.some((i) => i.kind === 'trial')) syncPendingDietTrials().catch(console.error);
      setCrossing(null);
      setSheet(null);
      // The write is over: the lock goes before the re-read, so a tap made while the page
      // reads is never dropped (adversarial pass 2).
      recordWriting.current = false;
      await load();
    } catch (err) {
      console.warn('[vet-visit] date save failed:', err);
      Alert.alert('That didn’t save', 'The date is as it was. Try that again in a moment.');
    } finally {
      recordWriting.current = false;
      setDateBusy(false);
    }
  }

  // A day tapped on the calendar. A date that would fall after the start of something this
  // visit is said to have started asks first (CV-02.6); nothing is written until answered.
  function handlePickDate(picked: Date) {
    if (!detail) return;
    const newDay = localDateKey(clampVisitDate(picked));
    if (newDay === detail.visit.visited_at) return;
    const items = visitDateCrossings(detail, newDay);
    if (items.length > 0) {
      setCrossing({ newDay, items });
      return;
    }
    void writeDate(newDay, []);
  }

  // *Show on Home again* (CV-02.4): the answer is taken back, so the concern is raised again
  // on the server's next run. Louder by construction. The one way back is the snackbar's
  // *Undo* (C-21), which writes the same answer again and nothing else.
  async function handleShowOnHomeAgain(answerId: string) {
    const answer = careAnswers.find((a) => a.id === answerId);
    if (!detail || !answer || recordWriting.current) return;
    recordWriting.current = true;
    setCareBusyId(answerId);
    try {
      try {
        // Every standing answer for this sign on this visit, not only the listed row.
        await retractVisitSignAnswers(detail.visit.id, answer.sign);
      } catch (err) {
        console.warn('[vet-visit] care retraction failed:', err);
        Alert.alert('That didn’t save', 'Nothing changed. Try that again in a moment.');
        return;
      }
      // The answer is taken back from here on, whatever the re-read does: the row leaves
      // the list and the way back is offered.
      void pushCareAnswers();
      setCareAnswers((rows) => rows.filter((a) => a.sign !== answer.sign));
      showSnackbar({
        message: shownOnHomeAgainMessage(answer, petName),
        actionLabel: 'Undo',
        onAction: () => handleRestoreAnswer(answer),
      });
      recordWriting.current = false;
      await rereadCare(detail.visit.id);
    } finally {
      recordWriting.current = false;
      setCareBusyId(null);
    }
  }

  /** The answers and the offer, read again together after either moved. */
  async function rereadCare(visitId: string) {
    try {
      const rows = await readVisitCareAnswerRows(visitId);
      setCareAnswers(rows);
      setCareAnswersKnown(true);
      setConcerns((await readConcernsToOffer(visitId).catch(() => null)) ?? []);
    } catch (err) {
      console.warn('[vet-visit] care answers read failed:', err);
      // Unknown answers offer nothing (see the load). The answers on screen stay: they are
      // what this page last read or just wrote.
      setConcerns([]);
    }
  }

  // *Talked about it* (CV-13.4): the owner's answer for one concern, dated by this visit.
  // THE QUIETER DIRECTION, so nothing here decides whether it may be given: the press hands
  // the visit and the sign to `answerConcernAtVisit`, which reads the visit, Home's concerns
  // and the standing answers again and refuses if any moved. Given, the row becomes an
  // answer above with *Show on Home again*, its one way back (C-21).
  async function handleTalkedAbout(sign: string) {
    if (!detail || recordWriting.current) return;
    if (!concerns.some((c) => c.sign === sign)) return;
    recordWriting.current = true;
    setConcernBusySign(sign);
    const visitId = detail.visit.id;
    try {
      try {
        const answerId = await answerConcernAtVisit(visitId, sign as CareSign);
        // On the page at once, from what was just written: if the read below fails, the
        // answer and its way back are still here (adversarial pass, residual 1).
        setConcerns((rows) => rows.filter((c) => c.sign !== sign));
        setCareAnswers((rows) => [
          ...rows,
          { id: answerId, petId: detail.visit.pet_id, sign, source: VISIT_ANSWER_SOURCE, anchorOn: detail.visit.visited_at, vetVisitId: visitId },
        ]);
      } catch (err) {
        console.warn('[vet-visit] talked about it not written:', err);
        if (err instanceof VisitAnswerNotWritten || err instanceof CareAnswerRefused) {
          Alert.alert(TALKED_ABOUT_NOT_WRITTEN.title, TALKED_ABOUT_NOT_WRITTEN.body);
          recordWriting.current = false;
          await load();
        } else {
          Alert.alert('That didn’t save', 'Nothing changed. Try that again in a moment.');
        }
        return;
      }
      void pushCareAnswers();
      showSnackbar({ message: talkedAboutMessage(sign) });
      recordWriting.current = false;
      await rereadCare(visitId);
    } finally {
      recordWriting.current = false;
      setConcernBusySign(null);
    }
  }

  async function handleRestoreAnswer(answer: VisitCareAnswer) {
    // One restore at a time: the snackbar's button can be pressed twice before it leaves.
    if (recordWriting.current) return;
    recordWriting.current = true;
    try {
      await restoreOnce(answer);
    } finally {
      recordWriting.current = false;
    }
  }

  async function restoreOnce(answer: VisitCareAnswer) {
    try {
      await restoreCareAnswer(answer);
      void pushCareAnswers();
    } catch (err) {
      console.warn('[vet-visit] care restore failed:', err);
      // A refusal leaves the concern showing on Home, which is the louder state and the one
      // the owner is told about.
      Alert.alert(
        'That didn’t undo',
        err instanceof CareAnswerRefused
          ? 'This is saved as a call, text or email now, so it stays on Home.'
          : 'It stays on Home for now. You can answer it there.',
      );
    }
    await rereadCare(answer.vetVisitId);
  }

  function openSheet(kind: VisitSheetKind) {
    setCrossing(null);
    fieldFailureSaid.current = false;
    setLinkSheet(null);
    setSheet(kind);
  }

  function openQuestion(question: AppointmentQuestion) {
    setOpenQuestionId(question.id);
    openSheet('question');
  }
  // The sheet is closed and VoiceOver's focus returns to the row that opened it (CV-04.7).
  function closeQuestion() {
    const row = openQuestionId ? questionRows.current.get(openQuestionId) : null;
    setSheet(null);
    setOpenQuestionId(null);
    // The app's own move (CUL-3302, adversarial pass 2): the close can follow the sheet's
    // awaited flush of pending words, so a floor line can have started meanwhile.
    if (row) setTimeout(() => focusAccessibility(row), 0);
  }
  const openQuestionRow =
    sheet === 'question' && detail ? detail.questions.find((q) => q.id === openQuestionId) ?? null : null;
  const sheetPanel =
    sheet === 'question' && openQuestionRow
      ? {
          onRequestClose: () => questionPanel.current?.requestClose(),
          node: (
            <QuestionPanel
              ref={questionPanel}
              question={openQuestionRow}
              face="visited"
              online={online}
              onReword={(text) => questionEdits.reword(openQuestionRow.id, text)}
              onAnswer={(text) => questionEdits.answer(openQuestionRow.id, text)}
              onSetAsked={(asked) => questionEdits.setAsked(openQuestionRow.id, asked)}
              onRemove={() => {
                // The sheet leaves with the question; a removal that failed was said, and
                // the row is still there to open again.
                setSheet(null);
                setOpenQuestionId(null);
                void questionEdits.remove(openQuestionRow);
              }}
              onClose={closeQuestion}
            />
          ),
        }
      : sheet === 'addQuestion' && detail
        ? {
            onRequestClose: () => setSheet(null),
            node: (
              <AddQuestionPanel
                face="visited"
                existingCount={detail.questions.length}
                onClose={() => setSheet(null)}
                onSubmit={questionEdits.add}
              />
            ),
          }
        : null;
  const openFact = (field: VisitFactField) => openSheet(field);
  // A question's sheet whose question has gone (removed on another phone while it was open)
  // has nothing to show, so it is not opened.
  const visitSheetKind = isPanelKind(sheet) && !sheetPanel ? null : sheet;

  function openLinkSheet(next: NonNullable<typeof linkSheet>) {
    setCrossing(null);
    setSheet(null);
    setLinkSheet(next);
  }
  // Closed, and VoiceOver's focus returns to the row that opened it, when it is still there
  // (a row taken off the visit is gone, and focus is then the platform's to place).
  function closeLinkSheet() {
    const key =
      linkSheet?.kind === 'item' ? linkSheet.item.key
        : linkSheet?.kind === 'document' ? linkRowKey('document', linkSheet.document.groupId)
          : linkSheet?.kind === 'recheck' ? RECHECK_ROW_KEY
            : null;
    setLinkSheet(null);
    // Looked up when the focus is placed, never before: the write that closed the sheet may
    // have taken the row away (a cleared recheck's row is a different row), and a node that
    // has left cannot take focus.
    // The app's own move (CUL-3302, adversarial pass 1, B2): a link sheet closes after an awaited
    // write as often as on a tap, so a floor line can have started meanwhile; skipped then.
    if (key) setTimeout(() => focusAccessibility(linkRows.current.get(key)), 0);
  }
  // A door out of a sheet dismisses the sheet first (C-14), then goes: once the sheet's way
  // out has ended and its window is down (CUL-3176), never in the commit that closed it, so a
  // setup's Modal or a modal route never presents over a sheet still on screen.
  const linkLeave = useRef<(() => void) | null>(null);
  function leaveLinkSheet(go: () => void) {
    linkLeave.current = go;
    setLinkSheet(null);
  }
  // Whether the slot still holds a sheet, the one leaving included: the setups below are
  // Modals too, and present only once it is empty.
  const [slotHeld, setSlotHeld] = useState(false);
  const slotAsked = useRef(false);
  const runLinkLeave = useCallback(() => {
    setSlotHeld(slotAsked.current);
    const go = linkLeave.current;
    linkLeave.current = null;
    go?.();
  }, []);

  // A CONTACT's *Add to the plan*: *What did the vet say?*, the one screen a call, text or
  // email still has (Vet contacts §4.3). Never taken for a visit: that file sends an exam
  // straight back here.
  const openContactPlan = () => {
    if (detail && editsAsContact) router.push(`/vet-visits/after?visit=${detail.visit.id}&at=plan`);
  };

  // ── The recheck's sheet (row 06, CV-06.1) ─────────────────────────────────────────
  // Opened over what the RECORD holds, bookings included: a clear never cancels one, so
  // the sheet names any that stands (PM, 2026-12-01).
  const openingRecheck = useRef(false);
  async function openRecheckSheet() {
    if (!detail || openingRecheck.current) return;
    openingRecheck.current = true;
    const { visit } = detail;
    let bookings: NamedRecheckBooking[] | null = null;
    try {
      bookings = await readRecheckBookingsToName(visit);
    } catch (err) {
      // Unanswered is never "none": the sheet says a booking, if any, stays.
      console.warn('[vet-visit] recheck bookings read failed:', err);
    } finally {
      openingRecheck.current = false;
    }
    openLinkSheet({ kind: 'recheck', bookings });
  }
  /** *Book it*: the one booking flow, for the record's pet, seeded with the recheck's date. */
  function bookRecheck() {
    if (!detail?.visit.next_visit_at) return;
    router.push({
      pathname: '/vet-visits',
      params: { pet: detail.visit.pet_id, add: 'booked', reason: 'recheck', on: detail.visit.next_visit_at },
    });
  }

  // An unknown channel (a row this phone never learned) keeps the shipped *Edit*.
  // A call edits as a call on every phone (CUL-2830): the visit's after screen would offer an
  // exam's plan over a phone consult.
  const editsAsContact = detail !== null && isRemoteChannel(channelOf(detail.visit.channel));
  slotAsked.current = detail !== null && !editsAsContact && (linkSheet !== null || visitSheetKind !== null);
  if (slotAsked.current && !slotHeld) setSlotHeld(true);

  // The visit summary (CUL-3026): one slot under the header, above Notes. It reads its own flag
  // and draws nothing, and requests nothing, with it off (acceptance 7).
  const summaryNode = detail ? (
    <VisitSummarySlot
      visitId={detail.visit.id}
      petId={detail.visit.pet_id}
      petName={petName}
      notes={detail.visit.notes}
      questions={{ total: detail.questions.length, asked: detail.questions.filter((q) => !!q.asked_at).length }}
      dateShort={formatVisitDate(detail.visit.visited_at)}
      titleOfDocument={visitDocumentLabel}
      onOpenSummary={(open) => {
        const id = detail.visit.id;
        // The send set stays in memory (rls-privacy-reviewer B1): the route carries an opaque key.
        if (open.mode === 'read') router.push({ pathname: '/vet-visits/summary/[id]', params: { id, mode: 'read' } });
        else router.push({ pathname: '/vet-visits/summary/[id]', params: { id, mode: 'write', h: stashSend(id, open.send, open.update === true) } });
      }}
      onOpenQuote={(line) => router.push({ pathname: '/vet-visits/summary/source', params: { h: stashLine(detail.visit.id, line, false) } })}
      onOpenSettings={() => router.push('/settings/ai-reading')}
    />
  ) : null;

  async function handleShare(read: VetVisitDetail) {
    try {
      const channel = channelOf(read.visit.channel);
      await Share.share({ message: visitToPlainText(read, petName, new Date(), isRemoteChannel(channel) ? channel : null) });
    } catch (err) {
      console.warn('[vet-visit] share failed:', err);
      Alert.alert('Couldn’t open sharing', 'Give it another try in a moment.');
    }
  }

  const courseDoor = (med: VetVisitDetail['medications'][number]) => {
    if (!detail) return null;
    const href = visitCourseHref({
      course: med,
      visitPetId: detail.visit.pet_id,
      activePetId,
      nowMs: Date.now(),
    });
    return href ? () => router.push(href) : null;
  };
  // An ended trial opens the trial screen only when that screen would show this very trial
  // (PM ruling 2026-11-29, fork 1); otherwise the row stays text.
  const trialDoor = (trial: VetVisitDetail['trials'][number]) => {
    if (!detail) return null;
    const petId = detail.visit.pet_id;
    const href = visitTrialHref({ trial, visitPetId: petId, screenTrialId });
    if (!href) return null;
    if (trial.status === 'active') return () => router.push(href);
    // Asked again at the tap: a trial started since this page read (another phone), or the
    // grace running out at midnight, would land the door on a different trial or on none.
    return () => {
      readTrialScreenTrialId(petId)
        .then((shown) => {
          if (shown === trial.id) router.push(href);
          else void load();
        })
        .catch((err) => console.warn('[vet-visit] trial screen read failed:', err));
    };
  };
  const reportsNode = detail ? (
    <VisitReports
      channel={channelOf(detail.visit.channel)}
      petId={detail.visit.pet_id}
      visitId={detail.visit.id}
      appointmentId={bookingId}
      refreshKey={readTick}
      onOpenReport={(r) => router.push({ pathname: '/reports/[id]', params: { id: r.id, pet: r.petId } })}
    />
  ) : null;

  // The page's three non-record states, shared by both readers of the id (CV-02.8).
  const stateNode = (state: 'loading' | 'failed' | 'missing', retry: () => void): ReactNode =>
    state === 'loading' ? (
      <View style={styles.centre}>
        <WhorlSpinner size="md" ground="day" />
      </View>
    ) : state === 'failed' ? (
      <View style={styles.centre}>
        <ThemedText style={styles.missing}>This visit could not be opened just now.</ThemedText>
        <TouchableOpacity
          onPress={retry}
          style={styles.retry}
          accessibilityRole="button"
          accessibilityLabel="Try again"
        >
          <ThemedText style={styles.retryText}>Try again</ThemedText>
        </TouchableOpacity>
      </View>
    ) : (
      // The read answered and the row is not there — deleted on another device,
      // or a stale link. A DIFFERENT sentence from the failure above, because
      // they are different facts and only one of them is worth retrying.
      <View style={styles.centre}>
        <ThemedText style={styles.missing}>This visit is no longer on the record.</ThemedText>
      </View>
    );

  return (
    <SafeAreaView style={styles.container} edges={['top', 'left', 'right']}>
      <Header
        leading="back"
        // With nothing to go back to (a cold start from a reminder or a link), the vet page
        // of the RECORD's pet, never the active one (CUL-2825; C-9).
        onLeadingPress={() =>
          router.canGoBack() ? router.back() : router.replace(vetPageHref(detail?.visit.pet_id ?? bookingPetId ?? arrivalPet))
        }
        right={
          // Absent, never `disabled`, while the read is in flight or the row is gone:
          // `disabled` is an accessibility CLAIM that a control exists and is unavailable,
          // and here no control exists at all (C-7).
          !detail ? (
            bookingMenu ? (
              // ⋯ on a booking (CV-11.0): *Change this appointment* and *It didn't happen*.
              <TouchableOpacity
                onPress={bookingMenu}
                activeOpacity={0.7}
                hitSlop={HEADER_HIT}
                accessibilityRole="button"
                accessibilityLabel="More options"
                testID="booking-more"
              >
                <MoreHorizontal size={22} color={theme.colorTextSecondary} strokeWidth={2} />
              </TouchableOpacity>
            ) : undefined
          ) : editsAsContact ? (
            // A call, text or email keeps its shipped pair (Vet contacts R12).
            <View style={styles.headerActions}>
              <TouchableOpacity
                onPress={() => void handleShare(detail)}
                activeOpacity={0.7}
                hitSlop={HEADER_HIT}
                accessibilityRole="button"
                accessibilityLabel={`Share ${petName}’s ${noun}`}
              >
                <ThemedText style={styles.editLabel}>Share</ThemedText>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => setEditing(true)}
                activeOpacity={0.7}
                hitSlop={HEADER_HIT}
                accessibilityRole="button"
                accessibilityLabel={`Edit ${petName}’s ${noun}`}
              >
                <ThemedText style={styles.editLabel}>Edit</ThemedText>
              </TouchableOpacity>
            </View>
          ) : (
            // ⋯ on a saved visit (mock A3): *Share* and *Delete this visit* (row 10).
            // No *Edit* (D2) and no pet change (D5).
            <TouchableOpacity
              onPress={() => openSheet('menu')}
              activeOpacity={0.7}
              hitSlop={HEADER_HIT}
              accessibilityRole="button"
              accessibilityLabel="More options"
              testID="visit-more"
            >
              <MoreHorizontal size={22} color={theme.colorTextSecondary} strokeWidth={2} />
            </TouchableOpacity>
          )
        }
      />
      {loading ? (
        <View style={styles.centre}>
          <WhorlSpinner size="md" ground="day" />
        </View>
      ) : detail ? (
        <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
          {editsAsContact ? (
            <>
              {summaryNode}
              <VisitDetailBody
                detail={detail}
                petName={petName}
                onOpenDocument={(groupId) => router.push(`/vet-document/${groupId}`)}
                onAddToPlan={openContactPlan}
                courseDoor={courseDoor}
                trialDoor={trialDoor}
                onResultsArrived={(source) => void handleResultsArrived(source)}
                pdfAvailable={pdfAvailable}
                resultsBusy={resultsBusy}
              />
              {reportsNode}
            </>
          ) : (
            <VisitPage
              face="visited"
              detail={detail}
              petName={petName}
              recheckBooking={recheckBooking}
              careAnswers={careAnswers
                // One row per sign: *Show on Home again* takes back every answer for it.
                .filter((a, i, all) => all.findIndex((b) => b.sign === a.sign) === i)
                .map((a) => visitCareAnswerLine(a))}
              careBusyId={careBusyId}
              onShowOnHomeAgain={(answerId) => void handleShowOnHomeAgain(answerId)}
              concernsToAnswer={concerns.map((c) => visitConcernLine(c.sign))}
              concernBusySign={concernBusySign}
              onTalkedAbout={(sign) => void handleTalkedAbout(sign)}
              onEditNotes={() => openSheet('notes')}
              onEditFact={openFact}
              courseDoor={courseDoor}
              trialDoor={trialDoor}
              onOpenDocument={(groupId) => router.push(`/vet-document/${groupId}`)}
              onResultsArrived={(source) => void handleResultsArrived(source)}
              pdfAvailable={pdfAvailable}
              resultsBusy={resultsBusy}
              onAddQuestion={() => openSheet('addQuestion')}
              onToggleQuestion={questionEdits.toggleAsked}
              onOpenQuestion={openQuestion}
              registerQuestionRow={(questionId, node) => {
                if (node) questionRows.current.set(questionId, node);
                else questionRows.current.delete(questionId);
              }}
              reports={reportsNode}
              summary={summaryNode}
              onAddToVisit={() => openLinkSheet({ kind: 'add' })}
              onOpenLinkedItem={(item) => openLinkSheet({ kind: 'item', item })}
              onOpenPaperwork={(document) => openLinkSheet({ kind: 'document', document })}
              onOpenRecheck={() => void openRecheckSheet()}
              onBookRecheck={bookRecheck}
              registerLinkRow={(key, node) => {
                if (node) linkRows.current.set(key, node);
                else linkRows.current.delete(key);
              }}
            />
          )}
        </ScrollView>
      ) : failed ? (
        stateNode('failed', () => {
          setLoading(true);
          load();
        })
      ) : loaded && id ? (
        // No visit answers this id. It may be a booking: the Today face reads it, and says
        // the page's own missing line when it is neither (CV-11.0).
        <TodayVisit
          key={id}
          bookingId={id}
          onTurned={handleTurned}
          renderState={stateNode}
          onMenuChange={handleBookingMenu}
          onPet={setBookingPetId}
          askOnArrival={askOnArrival}
          onMissing={handleBookingMissing}
        />
      ) : loaded ? (
        stateNode('missing', () => undefined)
      ) : null}

      {/* The page's sheets share one slot (CUL-3176): the link sheets and the fact sheet. A
          sheet asked for while another leaves waits for it, a door out runs once the sheet
          is down, and the setups below wait for the slot to empty (CUL-662). */}
      <SheetPresence onExited={runLinkLeave}>
        {detail && !editsAsContact && linkSheet?.kind === 'add' ? (
          <AddToVisitSheet
            visitId={detail.visit.id}
            petName={petName}
            onClose={closeLinkSheet}
            onChanged={() => void load()}
            // *Something new* is the real setup, with this visit as its origin, in this page's
            // one Modal: the sheet comes down first, then the setup goes up (C-14).
            onNewMedication={() =>
              leaveLinkSheet(() => {
                openTrialSetup(false);
                setMedicationSetup(true);
              })
            }
            onNewTrial={() =>
              leaveLinkSheet(() => {
                setMedicationSetup(false);
                openTrialSetup(true);
              })
            }
          />
        ) : detail && !editsAsContact && linkSheet?.kind === 'recheck' ? (
          <RecheckSheet
            petName={petName}
            nextVisitAt={detail.visit.next_visit_at}
            visitDay={detail.visit.visited_at}
            booked={recheckBooking !== null}
            bookings={linkSheet.bookings}
            onSet={async (day) => {
              await setVisitRecheck(detail.visit.id, localDateKey(day));
              await load();
            }}
            onClear={async () => {
              await clearRecheckWithUndo(detail.visit.id, () => void load());
            }}
            onBook={() => leaveLinkSheet(bookRecheck)}
            onOpenBooking={(appointmentId) =>
              leaveLinkSheet(() => router.push(`/vet-visits/edit-appointment?appointment=${appointmentId}`))
            }
            onClose={closeLinkSheet}
          />
        ) : detail && !editsAsContact && linkSheet?.kind === 'item' ? (
          <LinkedItemSheet
            item={linkSheet.item}
            visitId={detail.visit.id}
            onClose={closeLinkSheet}
            onChanged={() => void load()}
            onOpenItem={(() => {
              const { item } = linkSheet;
              const row = item.kind === 'course'
                ? detail.medications.find((m) => m.id === item.id)
                : detail.trials.find((t) => t.id === item.id);
              if (!row) return null;
              const door = item.kind === 'course'
                ? courseDoor(row as VetVisitDetail['medications'][number])
                : trialDoor(row as VetVisitDetail['trials'][number]);
              return door ? () => leaveLinkSheet(door) : null;
            })()}
          />
        ) : detail && !editsAsContact && linkSheet?.kind === 'document' ? (
          <PaperworkSheet
            document={linkSheet.document}
            visitId={detail.visit.id}
            petId={detail.visit.pet_id}
            onClose={closeLinkSheet}
            onChanged={() => void load()}
            onOpenDocument={() => {
              const { groupId } = linkSheet.document;
              leaveLinkSheet(() => router.push(`/vet-document/${groupId}`));
            }}
          />
        ) : detail && !editsAsContact && visitSheetKind !== null ? (
        <VisitSheet
          kind={visitSheetKind}
          panel={sheetPanel}
          visit={detail.visit}
          petName={petName}
          onClose={() => {
            setCrossing(null);
            setSheet(null);
          }}
          // Shared from over the open sheet, which closes once the system sheet has: a share
          // presented while a Modal is still dismissing can fail to appear on iOS.
          onShare={() => {
            void handleShare(detail).finally(() => setSheet(null));
          }}
          onSave={handleSaveFields}
          onWasContact={contactsOn ? (channel) => void handleWasContact(channel) : undefined}
          onDelete={() => void handleDelete()}
          channelBusy={channelBusy}
          onPickDate={handlePickDate}
          crossing={crossing}
          onKeepDate={() => setCrossing(null)}
          onTakeOff={() => {
            if (crossing) void writeDate(crossing.newDay, crossing.items);
          }}
          dateBusy={dateBusy}
          dateNote={
            [
              anchorsReport ? `Moving this date moves where ${petName}’s vet report starts.` : null,
              careAnswers.length > 0 || !careAnswersKnown
                ? `Moving this date puts what you talked about at this visit back on ${petName}’s Home.`
                : null,
            ]
              .filter((line): line is string => line !== null)
              .join(' ') || null
          }
        />
      ) : null}
      </SheetPresence>

      {/* *Switched*, chosen on the day (row 11, call A). Mounted only while neither sheet host
          (the fact sheet, row 05's link sheets) has one up, so the page still presents one
          Modal (CUL-662). Its `blocked` step ends the running
          trial as part of starting the next; closing it leaves the trial running and linked. */}
      {medicationSetup && detail && !editsAsContact && sheet === null && linkSheet === null && !slotHeld ? (
        // A course the vet started at this visit (row 13): the Pet tab's own setup, with the
        // visit riding its INSERT as provenance (§5.1) and the RECORD's pet, never the active one.
        <AddMedicationModal
          visible
          petId={detail.visit.pet_id}
          vetVisitId={detail.visit.id}
          onClose={() => setMedicationSetup(false)}
          onAdded={(_regimen, visitLink) => {
            setMedicationSetup(false);
            // CUL-3053: a start day this visit may not claim saves the course on its own.
            const notLinked = newRecordNotLinkedCopy(visitLink);
            if (notLinked) Alert.alert(notLinked.title, notLinked.body);
            syncPendingMedications().catch(console.error);
            void load();
          }}
        />
      ) : null}

      {trialSetup && detail && !editsAsContact && !medicationSetup && sheet === null && linkSheet === null && !slotHeld ? (
        <StartTrialModal
          visible
          petId={detail.visit.pet_id}
          petName={petName}
          species={pets.find((p) => p.id === detail.visit.pet_id)?.species ?? null}
          vetVisitId={detail.visit.id}
          onClose={() => {
            openTrialSetup(false);
            // Closed early, the switch is still held: named now, not only on the next open.
            // After a start it is already dropped, so this says nothing.
            void nameHeldSwitch(detail.visit.id, detail.visit.pet_id, false, true).catch(console.error);
          }}
          onStarted={(_trialId, visitLink) => {
            // A trial started: the switch is on the record, so it is held no longer. Queued
            // ahead of the re-read, which then finds nothing held.
            void forgetHeldSwitch(detail.visit.id);
            openTrialSetup(false);
            // CUL-3053: a start day this visit may not claim saves the trial on its own.
            const notLinked = newRecordNotLinkedCopy(visitLink);
            if (notLinked) Alert.alert(notLinked.title, notLinked.body);
            void load();
          }}
          onAddFood={() => {
            // `returnTo=back` brings the owner back here; the ref re-opens the setup on focus.
            resumeTrialSetup.current = true;
            setupWanted.current = true;
            setupOpen.current = false;
            setTrialSetup(false);
            router.push('/food-capture?returnTo=back');
          }}
          onLogFirstMeal={() => {
            openTrialSetup(false);
            router.push('/log?type=meal');
          }}
        />
      ) : null}

      {/* Held through its way out (CUL-3176). */}
      <SheetPresence>
      {editing && detail && editsAsContact ? (
        <BookVisitSheet
          visible
          initialMode="happened"
          petName={petName}
          otherPets={[]}
          prefill={{ clinicName: null, vetName: null, suggestedDate: null }}
          edit={{
            channel: channelOf(detail.visit.channel) ?? 'in_clinic',
            day: detail.visit.visited_at,
            contactedAt: detail.visit.contacted_at ?? null,
            clinicName: detail.visit.clinic_name,
            vetName: detail.visit.vet_name,
            reason: detail.visit.reason,
          }}
          busy={editSaving}
          onClose={() => setEditing(false)}
          onSubmit={(input) => void handleEditSubmit(input)}
        />
      ) : null}
      </SheetPresence>
    </SafeAreaView>
  );
}

/**
 * Two touchable siblings in the header: the gap is the facing reach of both slops (C-5),
 * computed from the one constant rather than typed.
 */
const HEADER_HIT = { top: 12, bottom: 12, left: 12, right: 12 };

const styles = StyleSheet.create({
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    columnGap: HEADER_HIT.right + HEADER_HIT.left,
  },
  editLabel: {
    fontSize: theme.textMD,
    fontWeight: theme.weightMedium,
    color: colorRoles.action.onLight,
  },
  container: {
    flex: 1,
    backgroundColor: theme.colorNeutralLight,
  },
  centre: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: theme.space3,
    gap: theme.space2,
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
  scroll: {
    paddingHorizontal: theme.space3,
    paddingBottom: theme.space4,
  },
});
