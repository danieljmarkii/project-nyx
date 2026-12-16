import type { ReactNode } from 'react';
import { StyleSheet, TouchableOpacity, View, type HostInstance } from 'react-native';
import { ChevronRight } from 'lucide-react-native';
import { theme } from '../../constants/theme';
import { PrimaryButton } from '../ui/PrimaryButton';
import { SectionLabel } from '../ui/SectionLabel';
import { TextField } from '../ui/TextField';
import { ThemedText } from '../ui/ThemedText';
import { onLine, REMIND_ME_LABEL, RemindMeRow } from './RemindMeRow';
import { VisitPageHeader } from './VisitPageHeader';
import { WorthRaisingList } from './WorthRaisingList';
import type { VetReminderStatus } from '../../hooks/useVetReminders';
import type { WorthRaising } from '../../lib/getReady';
import type { TrialRecheck } from '../../lib/trialRecheck';
import type { AppointmentQuestion } from '../../lib/vetVisits';

// The one page, on its Booked face (Correct the visit §4.5, CV-12; mock round 2 §C, C1):
// from the day a visit is booked until the day it happens. Get ready's content, on the page
// every door will land on (row 13 moves the doors).
//
// TO RAISE IS GET READY'S LIST, NOT A SECOND ONE (CV-12.2, AC 5). `WorthRaisingList` draws
// the rows `lib/getReadyBuild.ts` built: each quoted from its one source, never recounted,
// the record's rows capped at four with a safety finding above the cap, and a Signal or an
// eating check that did not answer named in the card. THE RECORD'S ROWS LEAD (PM,
// 2026-12-01, call A): frame C1 draws the owner's questions first, and the shipped order
// stands, so a safety sentence never sits under six typed questions.
//
// NO TICKS (PM, 2026-12-01, call B). Nothing has been raised before the day, so a question
// has no *asked* state and Home's concerns have no "I raised this": this face draws and
// writes neither, and builds no path that can quiet a concern.
//
// NOTES ARE A FIELD, NEVER A PREVIEW (frame C1). What the owner wants to say is typed ahead
// of the room and saves as typed to the booking.
//
// THE REMINDER'S STATE AND ITS DOOR (CV-12.1; the audit's fix). The row says what this
// phone will do about this booking and opens the place the switch lives. It asks for no
// permission and flips nothing itself. Denied is the shipped inert line with the one door
// out, never a control marked disabled (C-7).
//
// THE RUNDOWN IS A LINK (frame C1). The 30-day tiles are the shipped screen, opened for the
// booking's pet, so the fold of this page stays the questions.
//
// ONE PRIMARY: *Send the vet report*. The face routes nowhere and writes nothing: every
// door and every write is a callback.

export const REMINDERS_OFF_LINE = 'Off. You can turn on vet visit reminders in Settings.';

/** What the reminder row says under its title, or null while the state has not been read. */
export function reminderStateLine(status: VetReminderStatus, times: readonly string[]): string | null {
  if (status === 'on') return onLine(times);
  if (status === 'off') return REMINDERS_OFF_LINE;
  return null;
}

export interface BookedFaceProps {
  /** The RECORD's pet (CUL-574, CV-02.7). */
  petName: string;
  /** The booking's own `when`, as the strip and the vet page say it. */
  eyebrow: string;
  /** The eyebrow in full, for VoiceOver. */
  spoken: string;
  /** Clinic · vet · reason, already joined. */
  subtitle: string;
  /** A recheck that may not be booked (CUL-2793): the face line is not drawn over it. */
  unbooked?: boolean;
  worthRaising: WorthRaising;
  /** The record's rows have not answered: named in the list, never drawn as a quiet record. */
  recordState: 'loading' | 'failed' | 'ready';
  onRetryRecord: () => void;
  questions: AppointmentQuestion[];
  onAddQuestion: () => void;
  onOpenQuestion: (question: AppointmentQuestion) => void;
  registerQuestionRow?: (questionId: string, node: HostInstance | null) => void;
  renderRecheck?: (recheck: TrialRecheck) => ReactNode;
  draft: string;
  onChangeDraft: (next: string) => void;
  onDraftBlur?: () => void;
  /** The last draft write failed: the line under the field must not say it is saving. */
  draftFailing?: boolean;
  reminderStatus: VetReminderStatus;
  reminderTimes: readonly string[];
  /** Settings › Notifications, where the switch lives. */
  onOpenReminderSettings: () => void;
  /** The system's Settings, the one door out of a denied permission. */
  onOpenSystemSettings: () => void;
  onOpenRundown: () => void;
  /** *To show the vet* (Links PR-09, CUL-3190), under *To raise*; it draws nothing when empty or flagged off. */
  showVet?: ReactNode;
  /** *Reports for this visit*, drawn by the host's reader; absent when nothing is filed. */
  reports?: ReactNode;
  onSendReport: () => void;
}

export function BookedFace(props: BookedFaceProps) {
  const {
    petName, eyebrow, spoken, subtitle, unbooked = false, worthRaising, recordState, onRetryRecord, questions, onAddQuestion,
    onOpenQuestion, registerQuestionRow, renderRecheck, draft, onChangeDraft, onDraftBlur, draftFailing = false,
    reminderStatus, reminderTimes, onOpenReminderSettings, onOpenSystemSettings, onOpenRundown, showVet = null, reports, onSendReport,
  } = props;
  const reminderLine = reminderStateLine(reminderStatus, reminderTimes);

  return (
    <View testID="booked-face">
      <VisitPageHeader face="booked" eyebrow={eyebrow} spoken={spoken} petName={petName} subtitle={subtitle} faceLine={!unbooked} />

      {/* ── To raise ──────────────────────────────────────────────────────────── */}
      <View style={styles.block} testID="booked-section-raise">
        <WorthRaisingList
          heading="To raise"
          worthRaising={worthRaising}
          recordState={recordState === 'ready' ? undefined : recordState}
          onRetryRecord={onRetryRecord}
          questions={questions}
          petName={petName}
          onAdd={onAddQuestion}
          onOpenQuestion={onOpenQuestion}
          registerQuestionRow={registerQuestionRow}
          renderRecheck={renderRecheck}
        />
      </View>

      {showVet}

      {/* ── Notes ─────────────────────────────────────────────────────────────── */}
      <View style={styles.block} testID="booked-section-notes">
        <SectionLabel label="Notes" header style={styles.sectionLabel} />
        <TextField
          multiline
          value={draft}
          onChangeText={onChangeDraft}
          onBlur={onDraftBlur}
          placeholder={`What you want to tell the vet about ${petName}.`}
          accessibilityLabel={`Notes for ${petName}’s visit`}
          testID="booked-notes"
        />
        {/* A standing claim, so it is withdrawn while it is false. */}
        <ThemedText style={styles.savingLine} testID="booked-notes-status">
          {draftFailing ? 'Not saving right now. Copy what you’ve typed.' : 'Saved as you type · kept with this visit'}
        </ThemedText>
      </View>

      {/* ── The reminder and the rundown ──────────────────────────────────────── */}
      <View style={styles.block} testID="booked-section-doors">
        {reminderStatus === 'denied' ? (
          // The shipped inert line and its one door; it carries its own box.
          <View testID="booked-reminder-denied">
            <RemindMeRow
              status="denied"
              picked={false}
              onToggle={noop}
              onOpenSettings={onOpenSystemSettings}
              times={reminderTimes}
            />
          </View>
        ) : null}
        <View style={[styles.rows, reminderStatus === 'denied' && styles.rowsAfterBox]}>
          {reminderStatus !== 'denied' ? (
            <TouchableOpacity
              style={[styles.door, styles.doorDivided]}
              onPress={onOpenReminderSettings}
              activeOpacity={0.7}
              accessibilityRole="button"
              // Each part ends its own sentence, so a line that already stops is not stopped twice.
              accessibilityLabel={[REMIND_ME_LABEL, reminderLine, 'Opens notification settings']
                .filter((part): part is string => !!part)
                .map((part) => part.replace(/\.$/, ''))
                .join('. ')}
              testID="booked-reminder"
            >
              <View style={styles.doorMain}>
                <ThemedText style={styles.doorTitle}>{REMIND_ME_LABEL}</ThemedText>
                {reminderLine ? (
                  <ThemedText style={styles.doorSub} testID="booked-reminder-state">
                    {reminderLine}
                  </ThemedText>
                ) : null}
              </View>
              <ChevronRight size={18} color={theme.colorTextTertiary} strokeWidth={2} />
            </TouchableOpacity>
          ) : null}
          <TouchableOpacity
            style={styles.door}
            onPress={onOpenRundown}
            activeOpacity={0.7}
            accessibilityRole="button"
            accessibilityLabel={`See ${petName}’s 30-day rundown`}
            testID="booked-rundown"
          >
            <View style={styles.doorMain}>
              <ThemedText style={styles.doorTitle}>See the 30-day rundown</ThemedText>
            </View>
            <ChevronRight size={18} color={theme.colorTextTertiary} strokeWidth={2} />
          </TouchableOpacity>
        </View>
      </View>

      {reports ?? null}

      <PrimaryButton label="Send the vet report" onPress={onSendReport} style={styles.primary} testID="booked-send-report" />
    </View>
  );
}

function noop(): void {
  // The denied row draws no checkbox, so nothing can call this (C-7).
}

const styles = StyleSheet.create({
  block: {
    marginTop: theme.space3,
  },
  sectionLabel: {
    marginBottom: theme.space1,
  },
  savingLine: {
    fontSize: theme.textXS,
    lineHeight: theme.lineHeightXS,
    color: theme.colorTextTertiary,
    marginTop: theme.space1,
  },
  rows: {
    borderRadius: theme.radiusMedium,
    borderWidth: 1,
    borderColor: theme.colorBorder,
    overflow: 'hidden',
  },
  rowsAfterBox: {
    marginTop: theme.space1,
  },
  // Each door is the whole row: flush boxes at the 44pt floor with no hitSlop, so neither
  // reaches into the other (C-5).
  door: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space2,
    paddingVertical: theme.space1_5,
    paddingHorizontal: theme.space2,
    minHeight: theme.hitTarget,
  },
  doorDivided: {
    borderBottomWidth: 1,
    borderBottomColor: theme.colorBorder,
  },
  doorMain: {
    flex: 1,
    minWidth: 0,
  },
  doorTitle: {
    fontSize: theme.textMD,
    fontWeight: theme.weightMedium,
    color: theme.colorTextPrimary,
  },
  doorSub: {
    fontSize: theme.textSM,
    lineHeight: theme.lineHeightSM,
    color: theme.colorTextSecondary,
  },
  primary: {
    marginTop: theme.space3,
  },
});
