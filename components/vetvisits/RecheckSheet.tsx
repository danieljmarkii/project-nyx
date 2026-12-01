import { useEffect, useRef, useState } from 'react';
import { Alert, Platform, StyleSheet, TouchableOpacity, View } from 'react-native';
import DateTimePicker from '@react-native-community/datetimepicker';
import { colorRoles, theme } from '../../constants/theme';
import { recheckChipDate } from '../../lib/recheckPlan';
import { formatVisitDate, localDateKey, type NamedRecheckBooking } from '../../lib/vetVisits';
import { ChipGroup } from '../ui/ChipGroup';
import { DoorRow } from '../ui/DoorRow';
import { PrimaryButton } from '../ui/PrimaryButton';
import { ThemedText } from '../ui/ThemedText';
import { LinkSheetFrame } from './LinkSheetFrame';

// The recheck, corrected (Correct the visit, CUL-2822; spec §4.5 CV-06.1; mock round 2 §B5).
//
// Once a recheck was *Set*, the row offered *Book it* and nothing else: a date tapped by
// mistake, or one the vet moved, was stuck on the record. This sheet is the two missing
// corrections, change it and clear it, beside the one door that was already there.
//
//   • NOTHING WRITES UNTIL *Set*. A chip or the wheel only moves the candidate (the
//     `RecheckRow` rule, CUL-1150: an iOS wheel reports a value each time it stops).
//   • *Set* writes the date and never a booking. *Book it* is the owner's own step.
//   • *Clear the recheck* is in neutral ink, not destructive red: it removes a date, and
//     *Undo* puts it back (C-21, one net). It never cancels a booking. Where one exists the
//     sheet NAMES it, with a door to the booking's own *Change* and *Remove*, so an owner
//     who clears the date is not left wondering why Home still shows a visit
//     (PM, 2026-12-01).
//
// ONE `Modal` (`LinkSheetFrame`), and nothing here presents another (CUL-662). Android's
// date dialog is the platform's own, opened from the chip as the row's does.

type Choice = '2w' | '6w' | 'pick';

const CHOICES = [
  { value: '2w', label: '2 weeks' },
  { value: '6w', label: '6 weeks' },
  { value: 'pick', label: 'Pick a date' },
];

export interface RecheckSheetProps {
  petName: string;
  /** 'YYYY-MM-DD', or null when the visit names no recheck yet (the sheet then only sets). */
  nextVisitAt: string | null;
  /** The visit's local day: the chips count from it, or from today when that is later. */
  visitDay: string;
  /** A booking already answers the recheck (`recheckBookingFor`), so *Book it* is not offered. */
  booked: boolean;
  /**
   * Live bookings the sheet names (`readRecheckBookingsToName`). A clear leaves them standing.
   * NULL IS A READ THAT DID NOT ANSWER, never "none" (C-12): the sheet then says a booking,
   * if there is one, stays, so the quiet reading is never the default.
   */
  bookings: ReadonlyArray<NamedRecheckBooking> | null;
  /** *Set*: writes the date and nothing else. Rejects when it did not save; the sheet stays. */
  onSet: (day: Date) => Promise<void>;
  /** *Book it*: the host closes the sheet, then opens the booking flow seeded. */
  onBook: () => void;
  /** *Clear the recheck*: writes null and arms the *Undo*. Rejects when it did not save. */
  onClear: () => Promise<void>;
  /** A named booking's door: the host closes the sheet, then opens that booking. */
  onOpenBooking: (appointmentId: string) => void;
  onClose: () => void;
  /** Injected in tests; the chips and the wheel's floor read it. */
  now?: Date;
}

export function RecheckSheet({
  petName, nextVisitAt, visitDay, booked, bookings, onSet, onBook, onClear, onOpenBooking, onClose, now,
}: RecheckSheetProps) {
  const [choice, setChoice] = useState<Choice | null>(null);
  const [candidate, setCandidate] = useState<Date | null>(null);
  const [showWheel, setShowWheel] = useState(false);
  const [busy, setBusy] = useState<'set' | 'clear' | null>(null);
  // A ref beside the state: two taps in one tick both read `busy === null`.
  const writing = useRef(false);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);

  const current = nextVisitAt ? formatVisitDate(nextVisitAt, now) : '';
  const candidateKey = candidate ? localDateKey(candidate) : null;
  // The date already on the record is not a change: *Set* stays off until the candidate differs.
  const canSet = candidateKey !== null && candidateKey !== nextVisitAt;

  function choose(next: Choice) {
    setChoice(next);
    if (next === 'pick') {
      // The wheel opens on the candidate already shown, or on the +6 week seed.
      setCandidate((prev) => prev ?? recheckChipDate(6, visitDay, now));
      setShowWheel(true);
      return;
    }
    setShowWheel(false);
    setCandidate(recheckChipDate(next === '2w' ? 2 : 6, visitDay, now));
  }

  async function run(kind: 'set' | 'clear', write: () => Promise<void>) {
    if (writing.current) return;
    writing.current = true;
    setBusy(kind);
    try {
      await write();
      onClose();
    } catch (err) {
      // A failed write keeps the sheet and the candidate, and is said.
      console.warn(`[recheck-sheet] ${kind} failed:`, err);
      Alert.alert('That didn’t save', 'Nothing changed. Try that again in a moment.');
    } finally {
      writing.current = false;
      if (alive.current) setBusy(null);
    }
  }

  return (
    <LinkSheetFrame
      title={current ? `Recheck around ${current}` : 'Next visit'}
      subtitle={
        current
          ? 'Change the date or clear it. Nothing is booked from here.'
          : `When does the vet want to see ${petName}? Nothing is booked from here.`
      }
      onClose={onClose}
      testID="recheck-sheet"
    >
      <ChipGroup
        options={CHOICES}
        value={choice}
        allowDeselect={false}
        onChange={(next) => {
          if (next) choose(next as Choice);
        }}
        disabled={busy !== null}
        accessibilityLabel="When the next visit is"
      />
      {choice === 'pick' && showWheel && candidate ? (
        <DateTimePicker
          testID="recheck-sheet-wheel"
          value={candidate}
          mode="date"
          display={Platform.OS === 'ios' ? 'spinner' : 'default'}
          themeVariant="light"
          accentColor={colorRoles.action.onLight}
          // A recheck is ahead of today: the wheel never offers a day already gone.
          minimumDate={now ?? new Date()}
          onChange={(_, picked) => {
            if (Platform.OS !== 'ios') setShowWheel(false);
            if (picked) setCandidate(picked);
          }}
        />
      ) : null}
      {candidateKey ? (
        <ThemedText variant="note" style={styles.candidate} testID="recheck-sheet-candidate">
          {candidateKey === nextVisitAt
            ? `Around ${formatVisitDate(candidateKey, now)}, the date already set`
            : `Around ${formatVisitDate(candidateKey, now)}`}
        </ThemedText>
      ) : null}
      <PrimaryButton
        label="Set"
        onPress={() => {
          if (candidate && canSet) void run('set', () => onSet(candidate));
        }}
        disabled={!canSet || busy === 'clear'}
        loading={busy === 'set'}
        style={styles.set}
        testID="recheck-sheet-set"
      />
      <View style={styles.rows}>
        {nextVisitAt && !booked ? (
          <DoorRow
            title="Book it"
            detail={`Opens a booking around ${current}`}
            // Inert while a write is in flight: a door taken mid-*Set* would seed the
            // booking with the date being replaced.
            onPress={() => {
              if (!writing.current) onBook();
            }}
            accessibilityLabel={`Book the recheck around ${current}`}
            testID="recheck-sheet-book"
          />
        ) : null}
        {bookings === null && nextVisitAt ? (
          <ThemedText variant="note" style={styles.unread} testID="recheck-sheet-bookings-unread">
            Bookings could not be checked just now. Clearing the recheck leaves any booking in place.
          </ThemedText>
        ) : null}
        {(bookings ?? []).map((b) => (
          <DoorRow
            key={b.id}
            title={`There is a booking on ${b.day}`}
            detail={[b.where, 'Clearing the recheck leaves it. Open it to change or remove it.'].filter(Boolean).join(' · ')}
            onPress={() => {
              if (!writing.current) onOpenBooking(b.id);
            }}
            accessibilityLabel={`There is a booking on ${b.day}${b.where ? `, ${b.where}` : ''}. Clearing the recheck leaves it. Open it to change or remove it.`}
            testID={`recheck-sheet-booking-${b.id}`}
          />
        ))}
        {nextVisitAt ? (
          <TouchableOpacity
            style={styles.clear}
            onPress={() => void run('clear', onClear)}
            disabled={busy !== null}
            activeOpacity={0.7}
            accessibilityRole="button"
            accessibilityLabel={`Clear the recheck around ${current}`}
            accessibilityState={{ disabled: busy !== null, busy: busy === 'clear' }}
            testID="recheck-sheet-clear"
          >
            <ThemedText variant="bodyStrong" style={styles.clearTitle}>Clear the recheck</ThemedText>
          </TouchableOpacity>
        ) : null}
      </View>
    </LinkSheetFrame>
  );
}

const styles = StyleSheet.create({
  candidate: { color: theme.colorTextSecondary, marginTop: theme.space1_5 },
  set: { marginTop: theme.space2 },
  unread: { color: theme.colorTextSecondary, paddingVertical: theme.space1_5 },
  rows: { marginTop: theme.space2 },
  // The shape of `TakeOffRow`, in neutral ink: it acts, opens nothing, draws no chevron.
  clear: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: theme.hitTarget,
    paddingVertical: theme.space1_5,
    borderTopWidth: 1,
    borderTopColor: theme.colorBorder,
  },
  clearTitle: { color: theme.colorTextPrimary },
});
