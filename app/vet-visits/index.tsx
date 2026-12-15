import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, ScrollView, StyleSheet, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { colorRoles, theme } from '../../constants/theme';
import { Header, SectionLabel } from '../../components/ui';
import { DoorRow } from '../../components/ui/DoorRow';
import { ThemedText } from '../../components/ui/ThemedText';
import { WhorlSpinner } from '../../components/brand/WhorlSpinner';
import { AppointmentBlock } from '../../components/vetvisits/AppointmentBlock';
import { AppointmentActions } from '../../components/vetvisits/AppointmentActions';
import { CancelledRow } from '../../components/vetvisits/CancelledRow';
import { VetAddSheet, type VetAddChoice } from '../../components/vetvisits/VetAddSheet';
import { VisitRow } from '../../components/vetvisits/VisitRow';
import { useEn14 } from '../../hooks/useFollowUps';
import { useVetContactsOn } from '../../hooks/useVetContacts';
import { isRemoteChannel, showsChannel } from '../../lib/vetContacts';
import { callListRowOf, readCallsForPet, type CallView } from '../../lib/vetCallReads';
import { petPronouns } from '../../lib/utils';
import { VetVisitsEmptyState } from '../../components/vetvisits/VetVisitsEmptyState';
import { BookVisitSheet, type BookVisitSubmit, type VisitMode } from '../../components/vetvisits/BookVisitSheet';
import { NotificationPrimer } from '../../components/notifications/NotificationPrimer';
import { readVetReminderStatus, useRemindMeAfterSave, type VetReminderStatus } from '../../hooks/useVetReminders';
import { VET_VISIT_PRIMER } from '../../lib/vetReminderNotifications';
import type { ReminderAppointment } from '../../lib/vetReminders';
import { readReminderInputs } from '../../lib/vetVisits';
import { howDidItGoHref, takeNotesHref, visitPageHref } from '../../lib/visitPageDoors';
import { useAppActive } from '../../hooks/useAppActive';
import { useHasSavedReports } from '../../hooks/useHasSavedReports';
import { readVetLibrary, type VetLibraryRow } from '../../lib/vetDocumentLibrary';
import { groupFilesForVetPage } from '../../lib/vetPageFiles';
import { resolveRecordPetName, usePetStore } from '../../store/petStore';
import { syncPendingVetAppointments, syncPendingVetVisits } from '../../lib/sync';
import { useSnackbarStore } from '../../store/snackbarStore';
import {
  bookVetAppointment,
  cancelVetAppointment,
  EMPTY_VET_VISITS_HOME,
  logVetVisit,
  cancelledSnackCopy,
  onAppointmentsChanged,
  readCancelledAppointments,
  readVetVisitsHome,
  readVisitPrefill,
  restoreVetAppointment,
  type AppointmentView,
  type CancelledAppointment,
  type VetVisitsHome,
  type VisitPrefill,
} from '../../lib/vetVisits';
import { SheetPresence, useSheetSlot } from '../../components/motion/RisingSheet';

const NO_PREFILL: VisitPrefill = { clinicName: null, vetName: null, suggestedDate: null };

/** 'Juniper', 'Juniper and Moss', 'Juniper, Moss and Pip'. */
function listNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

// The vet page (Correct the visit row 09, CV-09; round 6 §B2), grown from the Vet visits
// list (CUL-900 VV-2; mocks E1, E2, E3).
//
// ONE PAGE FOR EVERYTHING VET-SHAPED, in the order CV-09.2 rules: what is next, the report
// row, *Waiting on you*, the visits, the files grouped by the visit they came from and
// then the ones from no visit, *Didn't happen*. Nothing is stored twice: the files are
// Vet Files' own rows, grouped here and opened there.
//
// The screen holds the reads and the writes; the DRAWING lives in
// components/vetvisits/. During the beta a flag-off guard enforced that split by
// stubbing the namespace; since GA (CUL-905) it is a convention, kept because it
// keeps this file about state rather than pixels.
export default function VetVisitsScreen() {
  const activePet = usePetStore((s) => s.activePet);
  const pets = usePetStore((s) => s.pets);

  // The pet this SCREEN is about, captured once and never re-read from the store
  // (CUL-574 / AC 11).
  //
  // The retired `app/vet-visit.tsx` did the opposite — it read `activePet` at
  // SAVE time — and the spec names that as the shape this track must not
  // inherit. It is not hypothetical here: `setPets` resolves the active selection
  // during hydration, so a pull landing while this screen is open can move
  // `activePet` under a half-filled booking sheet, and the row would be written
  // under a pet the owner never chose.
  //
  // Captured on the first non-null active pet (the store is empty for a frame on a
  // cold start) and frozen after. Everything on this screen — the read, the
  // prefill, the writes, and which pets "Also for" may offer — is scoped to it.
  // A door that names its pet (the Signal screen's "Book a visit", Engines v3 PR-35) is
  // about THAT pet, the finding's, never the store's current one (C-9). Only a pet this
  // account holds is taken; anything else falls back to the active pet.
  const { pet: petParam, reason: reasonParam, on: onParam } =
    useLocalSearchParams<{ pet?: string; reason?: string; on?: string }>();
  const [screenPetId, setScreenPetId] = useState<string | null>(null);
  if (screenPetId === null && petParam && pets.some((p) => p.id === petParam)) setScreenPetId(petParam);
  else if (screenPetId === null && activePet) setScreenPetId(activePet.id);
  // The reason the door carried, held once like `pendingAdd` below and cleared with it.
  const [carriedReason] = useState<string | null>(() =>
    typeof reasonParam === 'string' && reasonParam.trim().length > 0 ? reasonParam.trim().slice(0, 200) : null,
  );
  // The day a door carried (the after-visit recheck's *Book it*, §4.4 R2): it seeds the
  // booking sheet's date in place of the last visit's, because the recheck being booked may
  // be an older visit's. Held once and cleared with the other params; a malformed value is
  // dropped rather than parsed loosely.
  const [carriedDay] = useState<string | null>(() =>
    typeof onParam === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(onParam) ? onParam : null,
  );
  const petId = screenPetId;
  // Named from the id, never from `activePet` — there is no `?? activePet?.name`
  // rung, because `resolveRecordPetName` already falls back to an anonymous label
  // and correct-but-anonymous beats confidently wrong.
  const petName = resolveRecordPetName(pets, petId);

  const [home, setHome] = useState<VetVisitsHome>(EMPTY_VET_VISITS_HOME);
  const en14 = useEn14();
  const contactsOn = useVetContactsOn();
  const [calls, setCalls] = useState<CallView[]>([]);
  // *Didn't happen* (CUL-2823): the pet's cancelled bookings, each with its way back.
  const [cancelled, setCancelled] = useState<CancelledAppointment[]>([]);
  // The pet's documents, for the Files section (CV-09.2). Read for the SCREEN's pet.
  const [documents, setDocuments] = useState<VetLibraryRow[]>([]);
  const hasSavedReports = useHasSavedReports(petId);
  // The one add's question (CV-09.4), up before the booking sheet and never with it.
  const [choosing, setChoosing] = useState(false);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const cancelling = useRef(new Set<string>());
  const showSnackbar = useSnackbarStore((st) => st.show);
  const pronoun = petPronouns(pets.find((p) => p.id === petId)?.sex ?? 'unknown').object;
  const [prefill, setPrefill] = useState<VisitPrefill>(NO_PREFILL);
  // `loading` alone cannot carry the three states: the first frame is
  // `visits=[] && !loading`, which would flash the designed empty state at an
  // owner who has twelve visits (C-12). `loaded` is what separates "the read
  // answered with nothing" from "the read has not answered".
  const [loading, setLoading] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const [sheetMode, setSheetMode] = useState<VisitMode | null>(null);
  const bookSlot = useSheetSlot(sheetMode !== null);
  const [saving, setSaving] = useState(false);
  // CUL-2728: the reminders' switch on this phone, read each time the sheet opens, and
  // Remind me applied after Save has closed it (the sheet is a modal; the primer is one).
  // Re-read on return to the app too: an owner who allowed notifications in Settings
  // from the sheet's denied row comes back to a live one (code-reviewer).
  const [reminderStatus, setReminderStatus] = useState<VetReminderStatus>('loading');
  const [liveBookings, setLiveBookings] = useState<ReminderAppointment[]>([]);
  const remindMe = useRemindMeAfterSave();
  const appActive = useAppActive();
  useEffect(() => {
    if (sheetMode !== 'booked' || !appActive) return;
    let cancelled = false;
    readVetReminderStatus()
      .then((st) => {
        if (!cancelled) setReminderStatus(st);
      })
      .catch((e) => {
        // Unreadable reads as off: the row stays a choice, and applying it re-reads.
        console.warn('[vet-visits] reminder status read failed:', e);
        if (!cancelled) setReminderStatus('off');
      });
    readReminderInputs()
      .then(({ appointments }) => {
        if (!cancelled) setLiveBookings(appointments);
      })
      .catch((e) => console.warn('[vet-visits] live bookings read failed:', e));
    return () => {
      cancelled = true;
    };
  }, [sheetMode, appActive]);

  // E2's two doors on the Pet-tab card route here with an intent. Held in a REF
  // and cleared BEFORE the effect it triggers: in state, an already-scheduled
  // passive effect re-enters with the pre-clear closure and opens the sheet twice
  // (C-22).
  //
  // Armed from the ref's INITIALISER, which React evaluates on the first render
  // only. The first version armed it in the render body — `if (add === …)
  // pendingAdd.current = add` — which is not a one-shot at all: the param stays in
  // the URL for the life of the screen, so the very next render (the one
  // `setSheetMode` itself causes) re-armed the ref the focus effect had just
  // cleared. Push a visit, come back, and the booking sheet opened again
  // unrequested. The ref was doing its job; the SOURCE was re-supplying the
  // request. The param is also stripped below once consumed, so a re-focus reads
  // a clean URL rather than relying on this initialiser alone.
  const { add } = useLocalSearchParams<{ add?: string }>();
  const pendingAdd = useRef<VisitMode | null>(
    add === 'booked' || add === 'happened' ? add : null,
  );

  const load = useCallback(async () => {
    if (!petId) {
      setLoading(false);
      setLoaded(true);
      return;
    }
    try {
      // Engines v3 PR-36: the pet's calls, read only while EN-14 is on (flag-off reads nothing).
      const [next, pre, gone, docs, callViews] = await Promise.all([
        readVetVisitsHome(petId),
        readVisitPrefill(petId),
        readCancelledAppointments(petId),
        readVetLibrary(petId),
        en14 ? readCallsForPet(petId) : Promise.resolve([] as CallView[]),
      ]);
      setHome(next);
      setPrefill(pre);
      setCancelled(gone);
      setDocuments(docs);
      setCalls(callViews);
      setFailed(false);
      setLoaded(true);
    } catch (err) {
      console.warn('[vet-visits] read failed:', err);
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }, [petId, en14]);

  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      load().then(() => {
        if (cancelled) return;
        const intent = pendingAdd.current;
        pendingAdd.current = null;
        if (intent) {
          setSheetMode(intent);
          // Clear the request at its source too. Without this the URL still reads
          // `?add=booked` on every later focus of this screen, which is a standing
          // instruction nobody issued.
          router.setParams({ add: undefined, reason: undefined, on: undefined });
        }
      });
      return () => {
        cancelled = true;
      };
    }, [load]),
  );

  async function handleSubmit(input: BookVisitSubmit) {
    // The screen's pet, not the store's current one — see `screenPetId` above.
    if (!petId) return;
    // One write per Save: a second tap during the first would log the contact twice, once
    // per pet under Also about (adversarial pass, PR-04).
    if (saving) return;
    setSaving(true);
    try {
      if (input.mode === 'booked' && input.scheduledAt) {
        const shared = {
          scheduledAt: input.scheduledAt,
          clinicName: input.clinicName,
          vetName: input.vetName,
          reason: input.reason,
        };
        // THIS pet's row first, and on its own. If it throws, nothing was written
        // and the sheet stays open with the owner's input — a retry is safe.
        await bookVetAppointment({ petId, ...shared });

        // Then a row EACH for the other pets (the Vet Files D13 duplicate-on-add
        // shape), so each pet's Home shows its own and cancelling one later leaves
        // the others standing.
        //
        // Deliberately NOT inside the try above. The first draft let a failure on
        // the second pet fall into the shared catch, which showed "That didn’t save"
        // over a save that had already committed for the first — and left the sheet
        // open, so the obvious retry wrote the first pet's appointment a second
        // time. A partial result is reported as a partial result.
        const failedFor: string[] = [];
        for (const otherId of input.alsoForPetIds) {
          try {
            await bookVetAppointment({ petId: otherId, ...shared });
          } catch (err) {
            console.warn('[vet-visits] also-for save failed:', err);
            failedFor.push(resolveRecordPetName(pets, otherId));
          }
        }
        syncPendingVetAppointments().catch(console.error);
        setSheetMode(null);
        await load();
        // Remind me runs once the sheet is gone (CUL-2728 T3). Where an Alert follows,
        // it runs from the Alert's OK, so the primer never rises under a dialog.
        // Remind me's primer is a Modal: it waits for the booking sheet to have left
        // (CUL-3176), never presenting over a sheet still on its way out (C-14).
        const afterSave = () => {
          if (input.remindMe) bookSlot.afterDown(() => void remindMe.apply());
        };
        const ok = [{ text: 'OK', onPress: afterSave }];
        if (failedFor.length > 0) {
          // Names who did NOT get one, and says plainly that the rest did — the
          // owner needs to know exactly what to redo.
          Alert.alert(
            'Saved, apart from one',
            `${listNames(failedFor)} did not get an appointment. Add it again from their profile.`,
            ok,
          );
        } else if (input.alsoForPetIds.length > 0) {
          // The success half, and it needs saying out loud for a reason particular
          // to this control: the sheet closes onto a list scoped to the OTHER pet,
          // where a second pet's new appointment is invisible by definition. The
          // owner flipped a switch promising a booking and was shown nothing that
          // it happened — with only the FAILURE path naming anyone, the quiet
          // outcome was the one that looked like nothing occurred (CUL-953 item 4).
          //
          // Named, not counted, for the reason the failure path is: in a two-cat
          // household the name is the only cue that says which booking this was.
          const alsoNames = input.alsoForPetIds.map((id) => resolveRecordPetName(pets, id));
          Alert.alert(
            'Saved',
            alsoNames.length === 1
              ? `${alsoNames[0]} has one too — it shows on their own visits.`
              : `${listNames(alsoNames)} have one too — each shows on their own visits.`,
            ok,
          );
        } else {
          afterSave();
        }
        return;
      }

      const savedId = await logVetVisit({
        petId,
        visitedAt: input.day,
        clinicName: input.clinicName,
        vetName: input.vetName,
        reason: input.reason,
        // Vet contacts (CUL-2766): the past contact's channel, optional time and *Also about*.
        // The flag-off sheet sends 'in_clinic', null and no other pet: the shipped write.
        channel: input.channel,
        contactedAt: input.contactedAt,
        alsoForPetIds: input.alsoForPetIds,
      });
      syncPendingVetVisits().catch(console.error);
      setSheetMode(null);
      // Vet contacts (CUL-2767, spec §4.3): a call, text or email goes straight on to *What did
      // the vet say?* for the record's own pet, where what the vet sent and started is added and
      // the saved moment plays. A visit closes onto the list as shipped, and flag-off never
      // reaches here with another channel.
      // Pushed AFTER the list re-reads, so the sheet's Modal has finished leaving before a new
      // screen arrives over it (C-14: a push during a Modal's dismissal can be dropped on iOS).
      await load();
      if (contactsOn && isRemoteChannel(input.channel)) {
        // The other pets it was about ride along, so the saved moment reads every one (B3).
        const also = input.alsoForPetIds.length > 0 ? `&also=${input.alsoForPetIds.map(encodeURIComponent).join(',')}` : '';
        router.push(`/vet-visits/after?visit=${encodeURIComponent(savedId)}&fresh=1${also}`);
      }
    } catch (err) {
      console.warn('[vet-visits] save failed:', err);
      // Plain cause, one action, no error string from the exception (the
      // owner-facing copy guard).
      Alert.alert('That didn’t save', 'Try that again in a moment.');
    } finally {
      setSaving(false);
    }
  }

  // A cancel or a restore made from another screen re-reads this one (CUL-2823): the
  // *Undo* armed by Change's *Remove* fires while this page is the one underneath, and
  // focus does not change when it does.
  useEffect(() => onAppointmentsChanged(() => void load()), [load]);

  /**
   * Put a cancelled booking back: the snackbar's *Undo* and the list's *Put it back*.
   * Said when it fails, and the failure names where the booking still is.
   */
  async function putBack(appointmentId: string) {
    try {
      await restoreVetAppointment(appointmentId);
      syncPendingVetAppointments().catch(console.error);
    } catch (err) {
      console.warn('[vet-visits] restore failed:', err);
      // The bar's *Undo* and the row's *Put it back* can both reach one booking. The
      // second finds it already back, which is the outcome asked for, not a failure:
      // ask the record whether it is still cancelled before saying anything.
      let stillCancelled = true;
      try {
        stillCancelled = petId ? (await readCancelledAppointments(petId)).some((r) => r.id === appointmentId) : true;
      } catch (readErr) {
        console.warn('[vet-visits] cancelled re-read failed:', readErr);
      }
      await load();
      if (!stillCancelled) return;
      Alert.alert('Couldn\u2019t put it back', `Try again from Didn\u2019t happen on ${petName}\u2019s vet page.`);
    }
  }

  /**
   * The second answer (CUL-952), with its way back (CUL-2823, D4). *It didn't happen*
   * acts at once and offers *Undo*: one safety net, and no confirm before it (C-21).
   * The booking moves to *Didn't happen* below with its questions and notes, so a
   * lapsed *Undo* loses nothing.
   */
  async function didntHappen(appt: AppointmentView) {
    // One cancel per tap: with no confirm between, a double tap would write twice.
    if (cancelling.current.has(appt.id)) return;
    cancelling.current.add(appt.id);
    try {
      await cancelVetAppointment(appt.id);
    } catch (err) {
      cancelling.current.delete(appt.id);
      console.warn('[vet-visits] cancel failed:', err);
      // Never silent: the row stays put, so the owner can see it is still there
      // and try again (the Home strip's shape).
      Alert.alert('Couldn\u2019t remove it', 'The appointment is still here \u2014 try again.');
      return;
    }
    // Released once the write has landed: the row has left the list by then, and a
    // booking put back and cancelled again is a new answer.
    cancelling.current.delete(appt.id);
    syncPendingVetAppointments().catch(console.error);
    showSnackbar({
      message: cancelledSnackCopy('didnt', appt.scheduledAt, appt.reason ?? null),
      actionLabel: 'Undo',
      onAction: () => putBack(appt.id),
    });
  }

  async function onPutBack(row: CancelledAppointment) {
    if (restoringId) return;
    setRestoringId(row.id);
    try {
      await putBack(row.id);
    } finally {
      setRestoringId(null);
    }
  }

  /** Get ready for this booking — the block's door (CUL-987 D1). The one page, which
   *  draws a booking ahead of its day at its Booked face (row 12, CUL-2930). The booking's
   *  own id rides the route, so the page scopes itself to ITS pet (AC 11). */
  function openGetReady(appointmentId: string) {
    router.push(visitPageHref(appointmentId) as never);
  }

  // Empty means the RECORD is empty — no history, nothing booked, and nothing
  // waiting on an answer. `awaiting` counts: a booking whose day has passed is
  // still something the owner put here, and the designed empty state would bury
  // the only surface that shows it.
  const isEmpty =
    loaded && home.visits.length === 0 && home.next === null && home.awaiting.length === 0 && calls.length === 0 &&
    // A cancelled booking is still something the owner put here, with a way back.
    cancelled.length === 0 &&
    // So is a saved document: this page is the door to it (CV-09.2).
    documents.length === 0;
  const fileGroups = groupFilesForVetPage(documents, home.visits);
  // Vet Files reads the app's ACTIVE pet, not a pet a route names. This page is about its
  // own captured pet (AC 11), so its doors into the library are offered only while the two
  // are the same pet: a door that opened another pet's files under this pet's name would
  // be the CUL-574 class. A visit's group opens the visit, which is scoped by its own id.
  const libraryIsThisPet = activePet?.id === petId;

  function openLibrary() {
    // Asked again at the tap: the store may have moved since this render.
    if (usePetStore.getState().activePet?.id !== petId) return;
    router.push('/vet-files');
  }

  function onChooseAdd(choice: VetAddChoice) {
    setChoosing(false);
    if (choice === 'document') openLibrary();
    else setSheetMode(choice);
  }
  const otherPets = pets
    .filter((p) => p.id !== petId)
    .map((p) => ({ id: p.id, name: p.name }));

  return (
    <SafeAreaView style={styles.container} edges={['top', 'left', 'right']}>
      {/* While the add's question is up, the page behind it leaves the accessibility tree.
          `accessibilityViewIsModal` on the layer does that on iOS only; this is Android's
          half (C-14). */}
      <View
        style={styles.page}
        importantForAccessibility={choosing && !sheetMode ? 'no-hide-descendants' : 'auto'}
        testID="vet-page-body"
      >
      <Header
        leading="back"
        // canGoBack-guarded: this route is reachable by direct link, and a cold
        // deep link has nothing to pop (the Vet Files precedent).
        onLeadingPress={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)/profile'))}
        title={isEmpty ? 'Vet' : undefined}
        right={
          // Hidden on the empty state, where the two doors already own the action.
          isEmpty || !loaded ? undefined : (
            <TouchableOpacity
              onPress={() => setChoosing(true)}
              activeOpacity={0.7}
              hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
              accessibilityRole="button"
              accessibilityLabel={`Add to ${petName}\u2019s vet record`}
            >
              <ThemedText style={styles.addLabel}>Add</ThemedText>
            </TouchableOpacity>
          )
        }
      />

      {loading ? (
        <View style={styles.centre}>
          <WhorlSpinner size="md" ground="day" />
        </View>
      ) : failed ? (
        <View style={styles.centre}>
          <ThemedText style={styles.failedText}>
            {petName}’s vet record could not be read just now.
          </ThemedText>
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
      ) : isEmpty ? (
        <>
          <VetVisitsEmptyState
            petName={petName}
            onBook={() => setSheetMode('booked')}
            onLogPast={() => setSheetMode('happened')}
          />
          {/* The report needs no visit to exist, so its door is on the empty page too. */}
          <View style={styles.emptyReport}>
            <DoorRow
              testID="vet-page-report-row"
              title="Vet report"
              detail={`A clinical summary of ${petName}\u2019s record, to view and send`}
              onPress={() => petId && router.push({ pathname: '/report', params: { pet: petId } })}
              accessibilityLabel={`Vet report. A clinical summary of ${petName}\u2019s record, to view and send.`}
            />
          </View>
        </>
      ) : (
        <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
          <View style={styles.titleBlock}>
            <ThemedText style={styles.pageTitle}>Vet</ThemedText>
            <ThemedText style={styles.pageSub}>{petName}</ThemedText>
          </View>

          {home.next ? (
            <View style={styles.section}>
              <SectionLabel label="Next" header />
              <AppointmentBlock
                appointment={home.next}
                style={styles.nextBlock}
                // CUL-987 D1: the block opens Get ready wherever it renders.
                onPress={() => openGetReady(home.next!.id)}
              />
              {/* THE GATE SPLITS (CUL-966). It used to withhold BOTH doors until the
                  appointment's own day, for a reason that only ever described one of
                  them: *How did it go?* on a recheck booked six weeks out is a
                  mis-tap that consumes the booking (the save marks it attended, and
                  there is no way back before VV-6's delete). *Take notes* writes a
                  draft on a row that already exists and is harmless at any distance
                  — and withholding it was the defect the PM hit on device: the app
                  opened the notes field on the morning of a visit people prepare for
                  over weeks. So notes are always here and the finish door keeps the
                  gate that was always its own.

                  The appointment's OWN id and pet ride the route (AC 11) — the
                  screens it opens never ask the store which pet this is. */}
              <AppointmentActions
                petName={petName}
                when={home.next.when}
                hasNotes={home.next.hasNotes}
                onAtTheVet={() => home.next && router.push(takeNotesHref(home.next.id) as never)}
                onHowDidItGo={
                  home.next.isToday
                    ? () => home.next && router.push(howDidItGoHref(home.next.id) as never)
                    : undefined
                }
                // Round 2 of the mock drew this door and the build shipped it with
                // nowhere to go (CUL-952). No *It didn't happen* here: on a booking
                // still ahead the app has not asked anything yet, so there is no
                // question to answer — moving it is what a future booking wants.
                onChange={() =>
                  router.push(`/vet-visits/edit-appointment?appointment=${home.next?.id}`)
                }
              />
              {/* EVERY OTHER UPCOMING BOOKING (CUL-970). This section used to hold
                  one row because the read kept one, so a second booking — a recheck
                  in three weeks and the annual in six months — was on no screen at
                  all. The lead keeps its card; the rest are plain rows under it, each
                  with its own doors, because each is a booking the owner may want to
                  take notes on or move. Same gates as the lead: *How did it go?* only
                  on the day. */}
              {home.later.map((appt) => (
                <View key={appt.id} style={styles.laterRow}>
                  <AppointmentBlock
                    appointment={appt}
                    style={styles.laterBlock}
                    onPress={() => openGetReady(appt.id)}
                  />
                  <AppointmentActions
                    petName={petName}
                    when={appt.when}
                    hasNotes={appt.hasNotes}
                    onAtTheVet={() => router.push(takeNotesHref(appt.id) as never)}
                    onHowDidItGo={
                      appt.isToday
                        ? () => router.push(howDidItGoHref(appt.id) as never)
                        : undefined
                    }
                    onChange={() =>
                      router.push(`/vet-visits/edit-appointment?appointment=${appt.id}`)
                    }
                  />
                </View>
              ))}
            </View>
          ) : null}

          {/* The report row (CV-09.2; frame B2): one row, under what is next and above
              everything already on the record. It names this page's pet on the route, so
              the report is this pet's whatever the store holds. */}
          <View style={styles.section} testID="vet-page-report">
            <DoorRow
              testID="vet-page-report-row"
              title="Vet report"
              detail={`A clinical summary of ${petName}\u2019s record, to view and send`}
              onPress={() => petId && router.push({ pathname: '/report', params: { pet: petId } })}
              accessibilityLabel={`Vet report. A clinical summary of ${petName}\u2019s record, to view and send.`}
            />
            {hasSavedReports ? (
              <DoorRow
                testID="vet-page-all-reports"
                title="All reports"
                onPress={() => petId && router.push({ pathname: '/reports', params: { pet: petId } })}
                accessibilityLabel={`All reports. Every report you sent about ${petName}, each as it was sent.`}
              />
            ) : null}
          </View>

          {home.awaiting.length > 0 ? (
            <View style={styles.section}>
              {/* A booking whose day has passed with no visit logged against it.
                  It is not "Next" and it is not "Past" — it is the record waiting
                  on an answer, and VV-5's Home ask (mock A2b) is what will resolve
                  it. Until then it renders here rather than disappearing, because
                  the owner made it and nothing else in the app can show it. */}
              <SectionLabel label="Waiting on you" header />
              {home.awaiting.map((appt) => (
                <View key={appt.id}>
                  <AppointmentBlock
                    appointment={appt}
                    style={styles.nextBlock}
                    // A passed day too (the PM's "all faces"): Get ready's ⋯ holds
                    // *Change*, beside the one on this row.
                    onPress={() => openGetReady(appt.id)}
                  />
                  {/* Notes are here too (CUL-966: no gate means no gate). The first
                      draft withheld them on the reasoning that the day has passed and
                      this would offer "a room they have left" — but the owner reading
                      this row has not logged the visit yet, and what they remember of
                      it is exactly what this field is for. It is also lossless either
                      way: the draft seeds the notes on the screen beside it. */}
                  <AppointmentActions
                    petName={petName}
                    when={appt.when}
                    hasNotes={appt.hasNotes}
                    onAtTheVet={() => router.push(takeNotesHref(appt.id) as never)}
                    onHowDidItGo={() => router.push(howDidItGoHref(appt.id) as never)}
                    onDidntHappen={() => void didntHappen(appt)}
                    // *Change* is here too, not only under *Next*, because the
                    // commonest reason a booking lands in this bucket is that the
                    // visit MOVED and nobody told the app. Without it the only
                    // recovery is remove-and-rebook, which discards the questions
                    // the owner prepared on Get ready — the thing that screen
                    // exists for.
                    onChange={() =>
                      router.push(`/vet-visits/edit-appointment?appointment=${appt.id}`)
                    }
                  />
                </View>
              ))}
              <ThemedText style={styles.awaitingNote}>
                This day has passed. Log the visit to move it into {petName}’s history, or
                say it didn’t happen.
              </ThemedText>
            </View>
          ) : null}

          {home.visits.length > 0 ? (
            <View style={styles.section}>
              <SectionLabel label="Past" header />
              <View style={styles.list}>
                {home.visits.map((row) => (
                  <VisitRow
                    key={row.id}
                    row={row}
                    // Vet contacts (CUL-2749 PR-06, mock D1): a call, text or email is a visit
                    // record, so it sits here in Past with its tag and "No exam". The Calls
                    // section below is a different record (the "I've called" answer) and is
                    // untouched.
                    // The record decides (CUL-2830): a call keeps its tag on a phone whose
                    // switch is off; a clinic visit keeps the shipped row there.
                    showChannel={showsChannel(contactsOn, row.channel)}
                    onPress={() => router.push(`/vet-visits/${row.id}`)}
                  />
                ))}
              </View>
            </View>
          ) : null}

          {/* Engines v3 PR-36 (CUL-1419; spec §6.4, mock 4d): the pet's calls, each a door to
              its own record and question. Their own section, below the visits: a call is not
              a visit, and never anchors anything a visit does (082's header). */}
          {calls.length > 0 ? (
            <View style={styles.section} testID="vet-visits-calls">
              <SectionLabel label="Calls" header />
              <View style={styles.list}>
                {calls.map((v) => (
                  <VisitRow
                    key={v.call.id}
                    row={callListRowOf(v, pronoun)}
                    onPress={() => router.push({ pathname: '/vet-call/[id]', params: { id: v.call.id } })}
                  />
                ))}
              </View>
            </View>
          ) : null}

          {/* Files (CV-09.2; frame B2): the pet's documents under the visit they came from,
              then the ones from no visit. A visit's group opens that visit, whose Paperwork
              section lists them; the unfiled group opens the library. The line under them
              is Vet Files' D14 honesty line, kept because the report row now sits on the
              same page: a saved document does not go with the report. */}
          {fileGroups.length > 0 ? (
            <View style={styles.section} testID="vet-page-files">
              <SectionLabel label={`Files \u00b7 ${documents.length}`} header />
              <View style={styles.list}>
                {fileGroups.map((group) =>
                  group.visitId ? (
                    <DoorRow
                      key={group.visitId}
                      testID={`vet-page-files-${group.visitId}`}
                      title={group.title}
                      detail={group.detail}
                      onPress={() => router.push(`/vet-visits/${group.visitId}`)}
                      accessibilityLabel={`${group.title}. ${group.detail}. Opens the visit.`}
                    />
                  ) : libraryIsThisPet ? (
                    <DoorRow
                      key="unfiled"
                      testID="vet-page-files-unfiled"
                      title={group.title}
                      detail={group.detail}
                      onPress={openLibrary}
                      accessibilityLabel={`${group.title}. ${group.detail}. Opens ${petName}\u2019s files.`}
                    />
                  ) : (
                    // No door exists in this state, so no control is drawn (C-7).
                    <View key="unfiled" style={styles.inertRow} accessible testID="vet-page-files-unfiled-inert">
                      <ThemedText style={styles.inertTitle}>{group.title}</ThemedText>
                      <ThemedText style={styles.inertDetail}>{group.detail}</ThemedText>
                    </View>
                  ),
                )}
              </View>
              {libraryIsThisPet ? (
                <DoorRow
                  testID="vet-page-files-all"
                  title="All files"
                  onPress={openLibrary}
                  accessibilityLabel={`All of ${petName}\u2019s files`}
                />
              ) : null}
              <ThemedText style={styles.awaitingNote}>
                Shared one at a time. Not sent with the vet report.
              </ThemedText>
            </View>
          ) : null}

          {/* Didn't happen (CUL-2823; spec §4.5 D4, mock D1). Rendered only when it has a
              row. Removed and didn't happen share it, since both are the same fact on the
              record; each row keeps its questions and notes and offers the way back. */}
          {cancelled.length > 0 ? (
            <View style={styles.section} testID="vet-visits-didnt-happen">
              <SectionLabel label={`Didn\u2019t happen \u00b7 ${cancelled.length}`} header />
              <View style={styles.list}>
                {cancelled.map((row) => (
                  <CancelledRow
                    key={row.id}
                    row={row}
                    busy={restoringId === row.id}
                    onPutBack={() => void onPutBack(row)}
                  />
                ))}
              </View>
            </View>
          ) : null}
        </ScrollView>
      )}
      </View>

      {/* The one add's question (CV-09.4). A layer, not a Modal, and never up with the
          booking sheet: see `VetAddSheet`. */}
      {choosing && !sheetMode ? (
        <VetAddSheet
          petName={petName}
          happenedLabel={
            contactsOn ? 'A visit, call, text or email that already happened' : 'A visit that already happened'
          }
          showDocument={libraryIsThisPet}
          onChoose={onChooseAdd}
          onClose={() => setChoosing(false)}
        />
      ) : null}

      {/* Held through its way out (CUL-3176). */}
      <SheetPresence onExited={bookSlot.onExited}>
      {sheetMode ? (
        <BookVisitSheet
          visible
          initialMode={sheetMode}
          petName={petName}
          otherPets={otherPets}
          prefill={sheetMode === 'booked' && carriedDay ? { ...prefill, suggestedDate: carriedDay } : prefill}
          initialReason={sheetMode === 'booked' ? carriedReason : null}
          busy={saving}
          reminderStatus={reminderStatus}
          liveBookings={liveBookings}
          onClose={() => setSheetMode(null)}
          onSubmit={handleSubmit}
        />
      ) : null}
      </SheetPresence>

      {/* CUL-2728: Remind me's primer, never asked on this phone. Rendered by the screen,
          after the sheet has closed, never by the sheet (C-14). */}
      <NotificationPrimer
        visible={remindMe.primer.visible}
        descriptor={VET_VISIT_PRIMER}
        petName={pets.length === 1 ? pets[0].name : null}
        onConfirm={remindMe.primer.onConfirm}
        onDismiss={remindMe.primer.onDismiss}
        requesting={remindMe.primer.requesting}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: theme.colorNeutralLight,
  },
  page: {
    flex: 1,
  },
  emptyReport: {
    paddingHorizontal: theme.space3,
    paddingBottom: theme.space4,
  },
  centre: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: theme.space3,
    gap: theme.space2,
  },
  failedText: {
    fontSize: theme.textSM,
    lineHeight: theme.lineHeightSM,
    color: theme.colorTextSecondary,
    textAlign: 'center',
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
  addLabel: {
    fontSize: theme.textMD,
    fontWeight: theme.weightMedium,
    color: colorRoles.action.onLight,
  },
  scroll: {
    paddingHorizontal: theme.space3,
    paddingBottom: theme.space4,
  },
  titleBlock: {
    marginBottom: theme.space2,
  },
  pageTitle: {
    fontSize: theme.textPageTitle,
    fontWeight: theme.weightSemibold,
    color: theme.colorTextPrimary,
    letterSpacing: theme.trackingTight,
  },
  pageSub: {
    fontSize: theme.textSM,
    color: theme.colorTextSecondary,
    marginTop: 2,
  },
  section: {
    marginTop: theme.space2,
  },
  nextBlock: {
    marginTop: theme.space1,
    padding: 12,
    borderRadius: theme.radiusMedium,
    backgroundColor: theme.colorSurface,
    borderWidth: 1,
    borderColor: theme.colorBorder,
  },
  laterRow: {
    // A plain row: no card ground, a rule above it. The doors sit on the section's
    // edge exactly as the lead's do.
    marginTop: theme.space2,
    paddingTop: theme.space2,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: theme.colorBorder,
  },
  laterBlock: {
    // The lead block's inner padding, without its ground, so the date stamps of every
    // booking under *Next* sit in one column.
    paddingHorizontal: 12,
  },
  list: {
    marginTop: 4,
  },
  inertRow: {
    minHeight: theme.hitTarget,
    justifyContent: 'center',
    paddingVertical: theme.space1_5,
    borderTopWidth: 1,
    borderTopColor: theme.colorBorder,
    gap: theme.spaceMicro,
  },
  inertTitle: {
    fontSize: theme.textMD,
    fontWeight: theme.weightMedium,
    color: theme.colorTextPrimary,
  },
  inertDetail: {
    fontSize: theme.textSM,
    lineHeight: theme.lineHeightSM,
    color: theme.colorTextSecondary,
  },
  awaitingNote: {
    fontSize: theme.textXS,
    lineHeight: theme.lineHeightXS,
    color: theme.colorTextTertiary,
    marginTop: 6,
  },
});
