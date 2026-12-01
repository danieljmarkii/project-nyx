import { StyleSheet, TouchableOpacity, View, type ViewStyle } from 'react-native';
import { theme } from '../../constants/theme';
import { Card } from '../ui/Card';
import { DoorRow } from '../ui/DoorRow';
import { PrimaryButton } from '../ui/PrimaryButton';
import { ThemedText } from '../ui/ThemedText';
import { DoorMark } from '../surfaces/home/DoorMark';
import { AppointmentBlock } from './AppointmentBlock';
import type { VetVisitsCardModel } from '../../lib/vetVisits';
import { LOG_CONTACT_LABEL } from '../../lib/vetContactSheet';
import { useVetContactsOn } from '../../hooks/useVetContacts';

interface Props {
  /**
   * The card's record, or null while it is unread (a read in flight, or one that failed).
   * Null never renders the add doors: those say nothing is on file (C-12). It still
   * renders the report and files doors, which need no read to be true.
   */
  model: VetVisitsCardModel | null;
  /** The RECORD's pet, resolved by the caller (never `activePet`) — CUL-574. */
  petName: string;
  /** Opens the vet page. */
  onOpen: () => void;
  /** Opens the one page for `model.next` (the booking's own id rides the route). */
  onOpenVisit: (appointmentId: string) => void;
  onOpenReport: () => void;
  onOpenFiles: () => void;
  /** The add doors, rendered in the empty card only. */
  onBook: () => void;
  /** The logging door. Flag on (Vet contacts R7, R10): renamed, and also on a card that
   *  has a record. */
  onLogPast: () => void;
  onAddDocument: () => void;
  style?: ViewStyle;
}

// The Pet tab's one Vet card (Correct the visit row 09, CV-09.1; round 6 §B1).
//
// Report, visits and files were three cards. The PM ruled them one place (2026-09-17:
// "splitting files and visits as two separate workflows is not cohesive"), so this card is
// the one door: its head opens the vet page, the next booking leads because that is what
// is next, and the report and the files are two quiet rows inside it.
//
// THE REPORT ROW RENDERS IN EVERY STATE, the unread and the empty ones included. The
// Vet report card it replaces never waited on a read, and the report is care, not
// convenience (Pets > $): a failed visits read must never cost the owner the door to it.
//
// THE HEAD IS THE DOOR TO THE PAGE. Frame B1 draws no page door of its own, and CV-09.1
// needs one; the head carries the kit's one › and the row's whole width is the target.
//
// At nothing on file it renders the add doors in place of the appointment (Principle 5:
// an empty state is a feature). A booking with no history is NOT that state, and since
// CV-09.3 neither is a booking whose day has passed, nor a pet with only a document.
//
// *Take notes* left the card with the screens it opened: the one page's Booked face holds
// the notes (row 12), and *Open {pet}'s visit* is the door to it at any distance.
export function VetVisitsCard({
  model, petName, onOpen, onOpenVisit, onOpenReport, onOpenFiles, onBook, onLogPast, onAddDocument, style,
}: Props) {
  // Vet contacts (CUL-2766): the one door to a call, text or email, behind the allowlist
  // and the opt-in.
  const contactsOn = useVetContactsOn();
  const next = model?.next ?? null;

  const head = (
    <TouchableOpacity
      style={styles.head}
      onPress={onOpen}
      activeOpacity={0.7}
      accessibilityRole="button"
      accessibilityLabel={
        model?.countLabel
          ? `${petName}’s vet page, ${model.countLabel}`
          : `${petName}’s vet page`
      }
      testID="vet-card-open"
    >
      <ThemedText style={styles.title}>Vet</ThemedText>
      {model?.countLabel ? <ThemedText style={styles.count}>{model.countLabel}</ThemedText> : null}
      <DoorMark />
    </TouchableOpacity>
  );

  const reportRow = (
    <DoorRow
      testID="vet-card-report"
      title="Vet report"
      detail={`A clinical summary of ${petName}’s record, to view and send`}
      onPress={onOpenReport}
      accessibilityLabel={`Vet report. A clinical summary of ${petName}’s record, to view and send.`}
    />
  );

  if (model?.isEmpty) {
    return (
      <Card style={style}>
        {head}
        <ThemedText style={styles.blurb}>
          {petName}’s next appointment, what each visit changed, and the paperwork that came home.
        </ThemedText>
        <PrimaryButton label="Add the next visit" onPress={onBook} variant="secondary" style={styles.button} />
        <PrimaryButton
          label={contactsOn ? LOG_CONTACT_LABEL : 'Log a visit that already happened'}
          onPress={onLogPast}
          variant="secondary"
          style={styles.buttonStacked}
        />
        <PrimaryButton
          label="Add a document"
          onPress={onAddDocument}
          variant="secondary"
          style={styles.buttonStacked}
        />
        <View style={styles.rows}>{reportRow}</View>
      </Card>
    );
  }

  // The D14 line rides the Files row: the report and the files now sit in one card, and
  // silence between them reads as "a saved document goes with the report". It does not.
  const filesDetail = !model
    ? 'Records, results and clinic emails'
    : model.documentCount > 0
      ? `${model.documentCount} ${model.documentCount === 1 ? 'document' : 'documents'}, shared one at a time. Not sent with the report.`
      : 'Records, results and clinic emails. Nothing saved yet.';

  return (
    <Card style={style}>
      {head}

      {next ? (
        <>
          <AppointmentBlock
            appointment={next}
            variant="inset"
            style={styles.appointment}
            // The block opens the one page here, not Get ready, so the hint says so.
            hint="Opens this visit"
            onPress={() => onOpenVisit(next.id)}
          />
          <PrimaryButton
            label={`Open ${petName}’s visit`}
            onPress={() => onOpenVisit(next.id)}
            variant="secondary"
            style={styles.button}
          />
        </>
      ) : null}

      {model?.awaitingLine ? (
        <ThemedText style={styles.blurb} testID="vet-card-awaiting">{model.awaitingLine}</ThemedText>
      ) : null}

      {model?.lastVisitLine ? (
        <ThemedText style={styles.blurb} numberOfLines={2}>
          {model.lastVisitLine}
        </ThemedText>
      ) : null}

      {/* R10 (Vet contacts, mock A3, A4): a pet that already has a record keeps its door to
          logging a call, with or without a booking. */}
      {model && contactsOn ? (
        <PrimaryButton
          label={LOG_CONTACT_LABEL}
          onPress={onLogPast}
          variant="secondary"
          style={styles.button}
        />
      ) : null}

      <View style={styles.rows}>
        {reportRow}
        <DoorRow
          testID="vet-card-files"
          title="Files"
          detail={filesDetail}
          onPress={onOpenFiles}
          accessibilityLabel={`Files. ${filesDetail}`}
        />
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  // A real box at the 44pt floor with no hitSlop, so it reaches into nothing below it (C-5).
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space1,
    minHeight: theme.hitTarget,
  },
  title: {
    flex: 1,
    fontSize: theme.textMD,
    fontWeight: theme.weightMedium,
    color: theme.colorNeutralDark,
  },
  count: {
    fontSize: theme.textSM,
    color: theme.colorTextTertiary,
  },
  blurb: {
    fontSize: theme.textSM,
    lineHeight: theme.lineHeightSM,
    color: theme.colorTextSecondary,
    marginTop: theme.space1,
  },
  appointment: {
    marginTop: theme.space1,
  },
  button: {
    marginTop: theme.space1_5,
  },
  buttonStacked: {
    marginTop: theme.space1,
  },
  rows: {
    marginTop: theme.space1_5,
  },
});
