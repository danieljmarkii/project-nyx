import { useCallback, useRef, useState } from 'react';
import { Alert, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { colorRoles, theme } from '../../constants/theme';
import { Header } from '../../components/ui';
import { ThemedText } from '../../components/ui/ThemedText';
import { WhorlSpinner } from '../../components/brand/WhorlSpinner';
import {
  AppointmentEditBody,
  type AppointmentEditFields,
} from '../../components/vetvisits/AppointmentEditBody';
import { MovePetSheet } from '../../components/vetvisits/MovePetSheet';
import { useIsOnline } from '../../hooks/useIsOnline';
import { resolveRecordPetName, usePetStore } from '../../store/petStore';
import { syncPendingVetAppointments } from '../../lib/sync';
import {
  appointmentEditScopeNote,
  appointmentPrepNote,
  cancelledSnackCopy,
  cancelVetAppointment,
  composeScheduledAt,
  decomposeScheduledAt,
  moveAppointmentToPet,
  readEditableAppointment,
  restoreVetAppointment,
  updateAppointmentDetails,
  type AppointmentDetail,
} from '../../lib/vetVisits';
import { useSnackbarStore } from '../../store/snackbarStore';

// Changing a booked appointment (CUL-952; mock E4).
//
// The screen the app has been pointing at nothing for: `GetReadyHeader`'s ⋯ item is
// literally called *Change the appointment* and pushed `/vet-visits`, whose only
// control is *Add* — so following the app's own instruction booked a SECOND
// appointment beside the one the owner meant to move.
//
// A `?appointment=` param rather than a path segment, matching its three siblings
// (`at-the-vet`, `after`, `edit`) and for the same reason `edit.tsx` gives:
// `app/vet-visits/[id].tsx` owns that segment for the visit's own screen, and a
// second dynamic route under it would be two screens with one address.
export default function EditAppointmentScreen() {
  const { appointment: appointmentId } = useLocalSearchParams<{ appointment?: string }>();
  const pets = usePetStore((s) => s.pets);

  const [appointment, setAppointment] = useState<AppointmentDetail | null>(null);
  const [fields, setFields] = useState<AppointmentEditFields | null>(null);
  const [loading, setLoading] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  // Seeded once. A re-focus must never overwrite an edit in progress — the
  // half-changed reschedule is the thing this screen exists to protect (`edit.tsx`).
  const seeded = useRef(false);
  // One cancel per screen: a second tap during the first would arm two Undos.
  const removing = useRef(false);
  const showSnackbar = useSnackbarStore((st) => st.show);
  const online = useIsOnline();
  const [moveOpen, setMoveOpen] = useState(false);

  const load = useCallback(async () => {
    if (!appointmentId) {
      setLoading(false);
      setLoaded(true);
      return;
    }
    try {
      // The EDITABLE read, not `readAppointmentById`: one clause shared with
      // `updateAppointmentDetails`, so "may I edit this" has a single answer rather
      // than a laxer read plus a column check up here. It also keeps this screen from
      // naming a column at all, which `guards/visitReaders.test.ts` enforces.
      const row = await readEditableAppointment(appointmentId);
      setAppointment(row);
      if (row && !seeded.current) {
        const parts = decomposeScheduledAt(row.scheduled_at);
        if (parts) {
          seeded.current = true;
          setFields({
            // `day` and `time` come back through ONE function, and `time` is null
            // for a no-time booking. Seeding `time` from the raw instant instead
            // would hand the picker local midnight as a real value, and saving
            // without touching it would write 00:01 — inventing a clock time on an
            // appointment the owner never gave one for. See `decomposeScheduledAt`.
            day: parts.day,
            time: parts.time,
            clinicName: row.clinic_name ?? '',
            vetName: row.vet_name ?? '',
            reason: row.reason ?? '',
          });
        }
      }
      setFailed(false);
      setLoaded(true);
    } catch (err) {
      console.warn('[vet-appointment-edit] read failed:', err);
      setFailed(true);
      setLoaded(true);
    } finally {
      setLoading(false);
    }
  }, [appointmentId]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  function leave() {
    if (router.canGoBack()) router.back();
    else router.replace('/vet-visits');
  }

  async function handleSave() {
    if (!appointmentId || !fields || saving) return;
    setSaving(true);
    try {
      await updateAppointmentDetails(appointmentId, {
        scheduledAt: composeScheduledAt(fields.day, fields.time),
        clinicName: fields.clinicName,
        vetName: fields.vetName,
        reason: fields.reason,
      });
      syncPendingVetAppointments().catch(console.error);
      leave();
    } catch (err) {
      console.warn('[vet-appointment-edit] save failed:', err);
      // No error string from the exception (the owner-facing copy guard): a plain
      // cause and one action.
      Alert.alert('That didn’t save', 'Try that again in a moment.');
    } finally {
      setSaving(false);
    }
  }

  /**
   * *Remove this appointment* acts at once and offers *Undo* (CUL-2823, D4): one
   * safety net, the way back, and no confirm before it (C-21). The booking moves to
   * *Didn't happen* on the vet page with its questions and notes, so *Undo* lapsing
   * loses nothing: *Put it back* is there for as long as the row is.
   *
   * The Snackbar is root-mounted, so it rides over whichever screen `leave()` lands on.
   */
  async function handleRemove() {
    if (!appointmentId || !appointment || removing.current) return;
    removing.current = true;
    const message = cancelledSnackCopy('removed', appointment.scheduled_at, appointment.reason);
    try {
      await cancelVetAppointment(appointmentId);
    } catch (err) {
      removing.current = false;
      console.warn('[vet-appointment-edit] cancel failed:', err);
      // Never a silent failure: the screen stays put, so the owner can see the
      // appointment is still there and try again (the strip's shape).
      Alert.alert('Couldn’t remove it', 'The appointment is still here — try again.');
      return;
    }
    syncPendingVetAppointments().catch(console.error);
    leave();
    showSnackbar(
      {
        message,
        actionLabel: 'Undo',
        onAction: async () => {
          try {
            await restoreVetAppointment(appointmentId);
            syncPendingVetAppointments().catch(console.error);
          } catch (err) {
            console.warn('[vet-appointment-edit] undo failed:', err);
            // *Put it back* on the vet page may have got there first: a booking that is
            // live again is the outcome asked for, so ask the record before alerting.
            try {
              if (await readEditableAppointment(appointmentId)) return;
            } catch (readErr) {
              console.warn('[vet-appointment-edit] undo re-read failed:', readErr);
            }
            // Said, and pointed at the way back that does not lapse.
            Alert.alert(
              'Couldn’t put it back',
              `It is under Didn’t happen on ${petName}’s vet page.`,
            );
          }
        },
      },
      // Past the pop, so the bar does not flash over the screen that is leaving.
      { delayMs: 350 },
    );
  }

  /**
   * Move the booking to another of the account's pets (CUL-2824; spec §4.5 D5, CV-08).
   *
   * WHAT IS ON SCREEN MOVES. A date the owner changed here and has not saved yet goes
   * onto the new booking inside the move's own transaction, so the booking that arrives
   * under the other pet is the one she was looking at, and a move that fails leaves the
   * old booking exactly as it was last saved.
   *
   * REJECTS on a failed write: the sheet stays open and says the booking is still
   * where it was. `accountPetIds` is the store's `pets`, the non-archived set.
   */
  async function handleMove(targetPetId: string) {
    if (!appointmentId || !fields) throw new Error('no appointment to move');
    try {
      await moveAppointmentToPet({
        appointmentId,
        targetPetId,
        accountPetIds: pets.map((p) => p.id),
        details: {
          scheduledAt: composeScheduledAt(fields.day, fields.time),
          clinicName: fields.clinicName,
          vetName: fields.vetName,
          reason: fields.reason,
        },
      });
    } catch (err) {
      console.warn('[vet-appointment-edit] move failed:', err);
      throw err;
    }
    syncPendingVetAppointments().catch(console.error);
    setMoveOpen(false);
    leave();
    // No *Undo*: the sheet was the one confirm, and a move is not destructive (C-21).
    showSnackbar(
      { message: `Moved to ${resolveRecordPetName(pets, targetPetId)}’s vet page` },
      { delayMs: 350 },
    );
  }

  // The RECORD's pet, never the active one (CUL-574 / AC 11).
  const petName = resolveRecordPetName(pets, appointment?.pet_id);
  // The row's own day, for the picker floor. Derived in the render body from the
  // appointment rather than mirrored into state — and never from `fields.day`, which
  // moves as the owner picks (see `minimumDay` below).
  const rowDay = appointment ? decomposeScheduledAt(appointment.scheduled_at)?.day ?? null : null;

  return (
    <SafeAreaView style={styles.container} edges={['top', 'left', 'right']}>
      <Header
        leading="back"
        onLeadingPress={() => (router.canGoBack() ? router.back() : router.replace('/vet-visits'))}
      />
      {loading ? (
        <View style={styles.centre}>
          <WhorlSpinner size="md" ground="day" />
        </View>
      ) : failed ? (
        <View style={styles.centre}>
          <ThemedText style={styles.missing}>
            This appointment could not be read just now.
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
      ) : fields && appointment ? (
        <KeyboardAvoidingView
          style={styles.fill}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <ScrollView
            contentContainerStyle={styles.scroll}
            showsVerticalScrollIndicator={false}
            // The form is not reachable behind the open sheet (C-14).
            importantForAccessibility={moveOpen ? 'no-hide-descendants' : 'auto'}
            accessibilityElementsHidden={moveOpen}
            testID="appointment-edit-scroll"
          >
            <AppointmentEditBody
              petName={petName}
              fields={fields}
              onChangeField={(key, value) =>
                setFields((prev) => (prev ? { ...prev, [key]: value } : prev))
              }
              // The earlier of today and THE ROW'S OWN day — read from
              // `appointment.scheduled_at`, never from `fields.day`.
              //
              // Derived from `fields.day` this bound RATCHETS: the floor is
              // recomputed on every render from the value the owner just picked, so
              // on a passed booking (09-01, the *Waiting on you* case this bound
              // exists for) picking 09-10 moves the floor to 09-10 and the picker
              // then refuses 09-05 — a legitimate correction, blocked with no
              // explanation, recoverable only by leaving the screen. Found by
              // `code-reviewer`; the comment two lines down had always said "the
              // honest bound depends on the ROW", and the code read state instead.
              minimumDay={earlierOf(startOfToday(), rowDay ?? fields.day)}
              // Read off the ROW, not from state: what the owner prepared is a fact
              // about the record, and it is null for the first-time rescheduler who
              // has never opened Get ready.
              prepNote={appointmentPrepNote(appointment.questions, appointment.notes_draft)}
              scopeNote={appointmentEditScopeNote(petName, pets.length)}
              // Two or more active pets, and nowhere else (CV-08.1). The read behind this
              // screen is the editable one, so a logged booking never reaches the row.
              onChangePet={pets.length >= 2 ? () => setMoveOpen(true) : null}
              saving={saving}
              onSave={handleSave}
              onRemove={handleRemove}
            />
          </ScrollView>
          <MovePetSheet
            visible={moveOpen}
            fromPetName={petName}
            candidates={pets
              .filter((p) => p.id !== appointment.pet_id)
              .map((p) => ({ id: p.id, name: resolveRecordPetName(pets, p.id) }))}
            prep={{ questions: appointment.questions, notesDraft: appointment.notes_draft }}
            online={online}
            onMove={handleMove}
            onClose={() => setMoveOpen(false)}
          />
        </KeyboardAvoidingView>
      ) : loaded ? (
        // G5 — a screen never shows a row that is no longer in the record.
        // `readEditableAppointment` filters deleted, cancelled and logged rows, so this
        // is the state an owner lands in when the booking was cancelled or logged on
        // another device while this door was in reach.
        <View style={styles.centre}>
          <ThemedText style={styles.missing}>
            This appointment is no longer on the record.
          </ThemedText>
        </View>
      ) : null}
    </SafeAreaView>
  );
}

function startOfToday(): Date {
  const out = new Date();
  out.setHours(0, 0, 0, 0);
  return out;
}

function earlierOf(a: Date, b: Date): Date {
  return a.getTime() <= b.getTime() ? a : b;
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
