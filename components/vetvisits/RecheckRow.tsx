import { useState } from 'react';
import { Platform, type HostInstance } from 'react-native';
import DateTimePicker from '@react-native-community/datetimepicker';
import { CalendarPlus } from 'lucide-react-native';
import { colorRoles, theme } from '../../constants/theme';
import { PlanActionRow, PlanChipRow, PlanDoorRow, PlanSettledRow } from './PlanRows';
import { recheckChipDate } from '../../lib/recheckPlan';
import { NOT_BOOKED_YET, formatVisitDate, localDateKey, type RecheckBooking } from '../../lib/vetVisits';

type Choice = '2w' | '6w' | 'pick';

const CHOICES = [
  { value: '2w', label: '2 weeks' },
  { value: '6w', label: '6 weeks' },
  { value: 'pick', label: 'Pick a date' },
];

export interface RecheckRowProps {
  petName: string;
  /** 'YYYY-MM-DD' once *Set*: the date the vet said to come back around. */
  nextVisitAt: string | null;
  /** The booking that answers it (`recheckBookingFor`), or null. Wins over the date. */
  booking: RecheckBooking | null;
  busy: boolean;
  /** *Set*: writes the date and nothing else. */
  onSet: (day: Date) => void;
  /** *Book it*: opens the booking sheet seeded with the date. */
  onBook: () => void;
  /**
   * Once a date exists, the row opens `RecheckSheet`: change the date or clear it
   * (CUL-2822, CV-06.1). Without it the row is the shipped one, *Book it* only.
   */
  onOpen?: () => void;
  /** The row's own node, so the host returns focus to it when the sheet closes. */
  openRef?: (node: HostInstance | null) => void;
  /** The visit's local day: the chips count from it, or from today when that is later. */
  visitDay?: string | null;
}

// The Next visit row (§4.4 R2; mock §B, B1 and B2).
//
// A RECHECK IS A DATE UNTIL THE OWNER BOOKS IT. The old row booked a `vet_appointments`
// row on the wheel's first settle (CUL-1150): on iOS a spinner reports a value each time
// a wheel stops, so rolling the month booked a recheck on the seed's day a month on, and
// the row went to "booked" with no way back. Every reader of appointments then believed
// it: the Home strip, the reminder and "Did it happen?" all asked about a visit nobody
// had made. So here:
//
//   • choosing writes nothing — a chip or the wheel only moves the CANDIDATE;
//   • *Set* is the one commit, and it commits the candidate as shown, the seed included
//     (CUL-984's half: a seed the owner keeps is a value, not "no answer");
//   • *Set* writes `next_visit_at` only (the route's job), never a booking;
//   • a booking, once one exists, is what the row reads, in the booking's own words.
//
// A SET DATE CAN BE CORRECTED (CUL-2822). The row's head opens the sheet that changes or
// clears it; *Book it* stays one tap. A booked recheck opens the same sheet, because the
// vet's "around" can be wrong whether or not something is booked.
export function RecheckRow({
  petName, nextVisitAt, booking, busy, onSet, onBook, onOpen, openRef, visitDay = null,
}: RecheckRowProps) {
  const [choice, setChoice] = useState<Choice | null>(null);
  const [candidate, setCandidate] = useState<Date | null>(null);
  const [showWheel, setShowWheel] = useState(false);
  const glyph = <CalendarPlus size={16} color={theme.colorTextTertiary} strokeWidth={2} />;

  // Only a recheck the visit names can be answered by a booking (R2: "an appointment for
  // that recheck"). With no date set, a later booking for the pet answers nothing, and the
  // chips stay so the vet's recheck can still be recorded (adversarial pass, QUIET).
  if (nextVisitAt && booking) {
    // The booking's date and place, never the recheck's: the booking that answers it may
    // be on another day than the vet's "around", and the record cannot say it is a recheck.
    const subtitle = [booking.when, 'Booked', booking.where].filter(Boolean).join(' · ');
    if (onOpen) {
      return (
        <PlanDoorRow
          glyph={glyph}
          title="Next visit"
          subtitle={subtitle}
          onPress={onOpen}
          touchableRef={openRef}
          testID="recheck-row-open"
        />
      );
    }
    return <PlanSettledRow glyph={glyph} title="Next visit" subtitle={subtitle} />;
  }

  if (nextVisitAt) {
    const title = `Recheck around ${formatVisitDate(nextVisitAt)}`;
    return (
      <PlanActionRow
        glyph={glyph}
        title={title}
        subtitle={NOT_BOOKED_YET}
        actionLabel="Book it"
        onPress={onBook}
        busy={busy}
        onOpen={onOpen}
        openAccessibilityLabel={`${title}, ${NOT_BOOKED_YET}. Change or clear it`}
        openRef={openRef}
        openTestID="recheck-row-open"
      />
    );
  }

  function choose(next: Choice) {
    setChoice(next);
    if (next === 'pick') {
      // The wheel opens on the candidate already shown, or on the +6 week seed.
      setCandidate((prev) => prev ?? recheckChipDate(6, visitDay));
      setShowWheel(true);
      return;
    }
    setShowWheel(false);
    setCandidate(recheckChipDate(next === '2w' ? 2 : 6, visitDay));
  }

  return (
    <>
      <PlanChipRow
        glyph={glyph}
        title="Next visit"
        subtitle={`When does the vet want to see ${petName}?`}
        options={CHOICES}
        value={choice}
        onChange={(next) => choose(next as Choice)}
        busy={busy}
        accessibilityLabel="When the next visit is"
      />
      {choice === 'pick' && showWheel && candidate ? (
        <DateTimePicker
          testID="recheck-wheel"
          value={candidate}
          mode="date"
          display={Platform.OS === 'ios' ? 'spinner' : 'default'}
          themeVariant="light"
          accentColor={colorRoles.action.onLight}
          minimumDate={new Date()}
          onChange={(_, picked) => {
            // Android's dialog closes itself; iOS's wheel stays until *Set*. Either way a
            // pick only moves the candidate: nothing here writes.
            if (Platform.OS !== 'ios') setShowWheel(false);
            if (picked) setCandidate(picked);
          }}
        />
      ) : null}
      {candidate ? (
        <PlanActionRow
          glyph={null}
          title={`Around ${formatVisitDate(localDateKey(candidate))}`}
          actionLabel="Set"
          onPress={() => onSet(candidate)}
          busy={busy}
        />
      ) : null}
    </>
  );
}
