import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View, type HostInstance } from 'react-native';
import { ChevronRight } from 'lucide-react-native';
import { colorRoles, theme } from '../../constants/theme';
import { Card } from '../ui/Card';
import { Skeleton } from '../ui/Skeleton';
import { ThemedText } from '../ui/ThemedText';
import type { WorthRaising } from '../../lib/getReady';
import type { TrialRecheck } from '../../lib/trialRecheck';
import type { AppointmentQuestion } from '../../lib/vetVisits';

// "Worth raising" / "Your questions" — ONE list (CUL-903 VV-5; mock B1 / B1b).
//
// ── ONE LIST, TWO HEADINGS, AND THAT IS THE MOCK ─────────────────────────────────
// B1 draws a single numbered card holding the record's rows AND the owner's, each
// with its source named underneath ("from the Signal" … "added by you"), headed
// *Worth raising*. B1b — a quiet record — draws the same card with only the add row
// in it, headed *Your questions*. So the heading follows the CONTENT: it names the
// record's voice when the record has one, and the owner's when it does not.
//
// The alternative (two separate cards, always both) was rejected because B1b would
// then render an empty *Worth raising* card, and the one thing this section may
// never do is announce an absence. Silence about the record is a coverage fact, not
// wellness — the rundown's "None logged in 30 days" is the only sentence about it,
// and it carries its own denominator.
//
// ── THE CAP BINDS THE RECORD'S ROWS, NOT THE OWNER'S ─────────────────────────────
// Jordan's four is a cap on what the APP puts in front of her. Applying it to the
// merged list would mean typing a fifth question deletes a Signal finding — the app
// quietly discarding a safety sentence because the owner had a lot to ask. The
// owner's list has its own, much larger bound (`QUESTION_LIST_MAX`), enforced where
// she can see it.

interface Props {
  worthRaising: WorthRaising;
  questions: AppointmentQuestion[];
  /**
   * *Add a question*. Absent, no add row is drawn: the Today face shows the record's rows
   * here and keeps the owner's questions, with their ticks, in its own section (CUL-2825).
   */
  onAdd?: () => void;
  /**
   * A question's row: opens its sheet, where the wording and *Remove* live (row 04,
   * CV-04.1; mock C1). The row carries no × any more: *Remove* acts at once with *Undo*
   * (CV-04.2), from the sheet, so the one-tap target beside a line of the owner's own
   * words is gone and the confirm that guarded it went with it (C-21: one net).
   */
  onOpenQuestion: (question: AppointmentQuestion) => void;
  /** Each question row's node, so the host can return focus to it when its sheet closes. */
  registerQuestionRow?: (questionId: string, node: HostInstance | null) => void;
  petName: string;
  /**
   * Draws a trial row's recheck questions (TS-8). The drawing lives in
   * `components/trialScreen/`, with the screen it quotes. Absent, a row's recheck is never
   * drawn.
   */
  renderRecheck?: (recheck: TrialRecheck) => ReactNode;
  /**
   * A fixed heading. The one page's Booked face calls the section *To raise* on every
   * record (row 12, CV-12.1); absent, the heading follows the content as described above.
   */
  heading?: string;
  /**
   * The record's rows have not answered (C-12): `loading` while the build is in flight,
   * `failed` when it threw. Neither is a quiet record, so the card says which instead of
   * drawing only the owner's questions. Under `failed` any rows handed in are the last
   * build's and are said to be from before (CUL-2952). Absent while the rows are current.
   */
  recordState?: 'loading' | 'failed';
  /** *Try again*, under the failed line. */
  onRetryRecord?: () => void;
}

/** A build that threw with no earlier rows to show: the list is the owner's questions alone. */
export const recordUnreadLine = (petName: string): string =>
  `${petName}’s record couldn’t be read just now, so anything it would raise isn’t in this list.`;
/** A rebuild that threw over rows already on screen (CUL-2952): they stay, and are dated. */
export const recordFromBeforeLine = (petName: string): string =>
  `${petName}’s record couldn’t be read just now. The lines from it below were read earlier, so they may be out of date.`;
/** The Signal did not answer a rebuild, and its rows from the last one were carried (CUL-2952). */
export const signalFromBeforeLine = (petName: string): string =>
  `${petName}’s Signal couldn’t be read just now. The lines from it in this list were read earlier, so they may be out of date. Anything else it has flagged isn’t in this list.`;

/**
 * The diet trial could not be read, in full or at all (CUL-3545). With no line from it in the
 * list this phone cannot say there IS a trial, so the sentence only says "if". Where nothing
 * carried stands in for what is missing, it asks the owner for the fact the page lost.
 */
export const trialUnreadLine = (petName: string, rows: WorthRaising['rows']): string => {
  const trial = rows.filter((r) => r.source === 'trial');
  const earlier = trial.filter((r) => r.fromBefore).length;
  if (earlier > 0) {
    return `${petName}’s diet trial couldn’t be read in full just now. The line${earlier > 1 ? 's' : ''} from it marked “read earlier” may be out of date, and this list may be missing something it has flagged since.`;
  }
  return trial.length > 0
    ? `${petName}’s diet trial couldn’t be read in full on this device, so this list may be missing something it has flagged. Tell your vet if ${petName} has been leaving the trial food.`
    : `This device couldn’t check for a diet trial. If ${petName} is on one, anything it has flagged isn’t in this list, so tell your vet if ${petName} has been leaving the trial food.`;
};

export function WorthRaisingList({
  worthRaising,
  questions,
  onAdd,
  onOpenQuestion,
  registerQuestionRow,
  petName,
  renderRecheck,
  heading: fixedHeading,
  recordState,
  onRetryRecord,
}: Props) {
  const { rows, signalUnavailable, intakeUnavailable, trialUnavailable } = worthRaising;
  const heading = fixedHeading ?? (rows.length > 0 ? 'Worth raising' : 'Your questions');

  return (
    <View style={styles.section}>
      <ThemedText style={styles.label}>{heading}</ThemedText>
      <Card noPadding>
        {recordState === 'loading' ? (
          <View style={styles.gap} testID="worth-raising-loading" accessible accessibilityLabel={`Reading ${petName}’s record`}>
            <Skeleton width="72%" height={13} />
            <Skeleton width="40%" height={11} style={styles.skeletonSecond} />
          </View>
        ) : null}
        {/* The build threw, and saying nothing would let the list pass for a record with
            nothing standing (C-12). With no rows it is the owner's questions alone. With
            rows, they are the last build's (CUL-2952): kept, because a safety row is never
            withdrawn over a read error, and said to be from before. */}
        {recordState === 'failed' ? (
          <View style={styles.gap} testID="worth-raising-failed">
            <ThemedText style={styles.gapText} testID={rows.length > 0 ? 'worth-raising-from-before' : undefined}>
              {rows.length > 0 ? recordFromBeforeLine(petName) : recordUnreadLine(petName)}
            </ThemedText>
            {onRetryRecord ? (
              <Pressable
                onPress={onRetryRecord}
                accessibilityRole="button"
                accessibilityLabel="Try again"
                style={styles.retry}
                testID="worth-raising-retry"
              >
                <ThemedText style={styles.retryText}>Try again</ThemedText>
              </Pressable>
            ) : null}
          </View>
        ) : null}
        {rows.map((row, i) => (
          <Row
            key={row.id}
            n={i + 1}
            text={row.text}
            detail={row.detail}
            source={row.sourceLabel}
            extra={row.recheck && renderRecheck ? renderRecheck(row.recheck) : null}
          />
        ))}
        {questions.map((q, i) => (
          <Row
            key={q.id}
            n={rows.length + i + 1}
            text={q.text}
            detail={null}
            source="added by you"
            onOpen={() => onOpenQuestion(q)}
            openRef={registerQuestionRow ? (node) => registerQuestionRow(q.id, node) : undefined}
          />
        ))}

        {/* The gap named, never swallowed (C-12). The Signal's findings live in a cache
            this device reads over the network — the same read Home makes — so they can
            be missing for two reasons: the read failed (offline), or the engine has
            never run for this pet. Both mean the list may be incomplete, and the copy
            says only that, without claiming which. An owner who cannot tell "nothing
            standing" from "we could not look" reads the first and walks into the room
            reassured, which is the one direction this page may not fail in.
            Everything else here came from local SQLite, where a failed eating check
            or trial read has its own line below. */}
        {signalUnavailable ? (
          <View style={styles.gap}>
            <ThemedText style={styles.gapText}>
              {/* "and is complete" only while the eating check and the trial answered: beside a
                  read that did not, a completeness claim is the calm this page may not lend. */}
              {/* With its rows carried from the last build, "isn't in this list" would be
                  false: the line says they are here, and from when (CUL-2952). */}
              {rows.some((r) => r.source === 'signal') && rows.every((r) => r.source !== 'signal' || r.fromBefore)
                ? signalFromBeforeLine(petName)
                : rows.some((r) => r.source === 'signal')
                  ? `${petName}’s Signal couldn’t be read in full on this device, so this list may be missing something it has flagged.`
                  : `${petName}’s Signal couldn’t be read on this device, so anything it has flagged isn’t in this list.`}{' '}
              The rundown below is from this device
              {intakeUnavailable || trialUnavailable ? '.' : ' and is complete.'}
            </ThemedText>
          </View>
        ) : null}

        {/* The device's own eating check did not answer (CUL-1972). Its own line, never
            folded into the Signal's: the two fail for different reasons, and this one
            fails on a page whose Signal may have answered empty — exactly where the
            list would otherwise read as a quiet record before the vet. Worded to stay
            true beside a decline row the page DID find (the trial's read, or the
            Signal's): "may not show everything", never "isn't in this list". It points
            the owner at the one witness the page has left: what they saw at the bowl. */}
        {intakeUnavailable ? (
          <View style={styles.gap}>
            <ThemedText style={styles.gapText}>
              This device couldn’t check how {petName} has been eating, so this list may not
              show everything about {petName}’s appetite. Tell your vet what you’ve seen at
              the bowl.
            </ThemedText>
          </View>
        ) : null}

        {/* Its own line, like the two above: it can be the only read that failed. */}
        {trialUnavailable ? (
          <View style={styles.gap}>
            <ThemedText style={styles.gapText}>{trialUnreadLine(petName, rows)}</ThemedText>
          </View>
        ) : null}

        {onAdd ? (
          <Pressable
            onPress={onAdd}
            accessibilityRole="button"
            accessibilityLabel="Add a question for the vet"
            style={styles.addRow}
          >
            {/* geist-ok: a glyph standing in for a plus icon, not copy. */}
            <ThemedText style={styles.addGlyph}>+</ThemedText>
            <ThemedText style={styles.addText}>Add a question</ThemedText>
          </Pressable>
        ) : null}
      </Card>
    </View>
  );
}

function Row({
  n,
  text,
  detail,
  source,
  onOpen,
  openRef,
  extra,
}: {
  n: number;
  text: string;
  detail: string | null;
  source: string;
  onOpen?: () => void;
  openRef?: (node: HostInstance | null) => void;
  /** Drawn under the detail, before the source (the trial row's recheck questions). */
  extra?: ReactNode;
}) {
  const body = (
    <>
      <ThemedText style={styles.rowText}>{text}</ThemedText>
      {detail ? <ThemedText style={styles.rowDetail}>{detail}</ThemedText> : null}
      {extra ?? null}
      <ThemedText style={styles.rowSource}>{source}</ThemedText>
    </>
  );

  // SPLIT BY HOST (C-7): an owner's row is ONE button, the whole row, that opens the
  // question's sheet. A record-derived row has no control at all, so it is an inert `View`
  // marked `accessible` — one sentence to a screen reader — rather than a touchable claiming
  // a control that does not exist.
  if (onOpen) {
    return (
      <Pressable
        ref={openRef as never}
        style={styles.row}
        onPress={onOpen}
        accessibilityRole="button"
        accessibilityLabel={`${text}. ${source}. Change this question`}
      >
        <ThemedText style={styles.rowNumber}>{n}</ThemedText>
        <View style={styles.rowBody}>{body}</View>
        <ChevronRight size={18} color={theme.colorTextTertiary} strokeWidth={2} />
      </Pressable>
    );
  }
  return (
    // A row carrying `extra` (the recheck questions) is NOT collapsed into one sentence:
    // its label would be the title alone and the questions would be unreachable to a
    // screen reader. The questions group themselves, one element each.
    <View
      style={styles.row}
      accessible={!extra}
      accessibilityLabel={!extra ? `${text}. ${source}` : undefined}
    >
      <ThemedText style={styles.rowNumber}>{n}</ThemedText>
      <View style={styles.rowBody}>{body}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: theme.space1 },
  label: {
    fontSize: theme.textSM,
    fontWeight: theme.weightSemibold,
    color: theme.colorTextSecondary,
    paddingHorizontal: theme.space1,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    // An owner's row is one touchable, the whole row, with no hitSlop: its neighbours are
    // the rows above and below, flush box to box (C-5). The horizontal gap is layout.
    gap: 10,
    paddingVertical: 12,
    paddingHorizontal: 15,
    borderBottomWidth: 1,
    borderBottomColor: theme.colorBorder,
  },
  rowNumber: {
    fontSize: theme.textSM,
    fontWeight: theme.weightSemibold,
    color: theme.colorTextTertiary,
    minWidth: 14,
    // Optical alignment with the first line of the row text, which is a notch larger.
    marginTop: 1,
  },
  rowBody: { flex: 1, minWidth: 0, gap: 2 },
  rowText: {
    fontSize: theme.textMD,
    lineHeight: theme.lineHeightBody,
    color: theme.colorTextPrimary,
  },
  rowDetail: {
    fontSize: theme.textXS,
    lineHeight: theme.lineHeightXS,
    color: theme.colorTextSecondary,
  },
  rowSource: {
    fontSize: theme.textXS,
    color: theme.colorTextTertiary,
  },
  gap: {
    paddingVertical: 12,
    paddingHorizontal: 15,
    borderBottomWidth: 1,
    borderBottomColor: theme.colorBorder,
  },
  gapText: {
    fontSize: theme.textXS,
    lineHeight: theme.lineHeightXS,
    color: theme.colorTextSecondary,
  },
  skeletonSecond: { marginTop: theme.space1 },
  // A full 44pt box under the line, flush with it and with no hitSlop (C-5).
  retry: { minHeight: theme.hitTarget, justifyContent: 'center', alignSelf: 'flex-start' },
  retryText: {
    fontSize: theme.textSM,
    fontWeight: theme.weightMedium,
    color: colorRoles.action.onLight,
  },
  addRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 12,
    paddingHorizontal: 15,
    minHeight: 44,
  },
  addGlyph: {
    fontSize: theme.textMD,
    fontWeight: theme.weightSemibold,
    color: colorRoles.action.onLight,
    minWidth: 14,
  },
  addText: {
    fontSize: theme.textMD,
    fontWeight: theme.weightMedium,
    color: colorRoles.action.onLight,
  },
});
