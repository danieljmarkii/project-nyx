import type { ReactNode } from 'react';
import { StyleSheet, View, type HostInstance } from 'react-native';
import { FileText, Plus, Utensils } from 'lucide-react-native';
import { colorRoles, theme } from '../../constants/theme';
import { PrimaryButton } from '../ui/PrimaryButton';
import { SectionLabel } from '../ui/SectionLabel';
import { TextField } from '../ui/TextField';
import { ThemedText } from '../ui/ThemedText';
import { ExtendTrialPanel } from './ExtendTrialPanel';
import { PLAN_GLYPH_INSET, PlanActionRow, PlanChipRow } from './PlanRows';
import { QuestionRow } from './QuestionRow';
import { VisitPageHeader } from './VisitPageHeader';
import { canExtendTrial, type ExtendWindow, type TrialVerdict } from '../../lib/vetVisitPlan';
import { askedSummary, type AppointmentQuestion, type AskedSummary } from '../../lib/vetVisits';

// The one page, on its Today face (Correct the visit §4.5, CV-11; mock round 2 §C, C2).
//
// THE ROOM IS THE CONSTRAINT. Jordan is holding a dog, so the face is one field, a list of
// ticks, one door for the paperwork, one row for the trial and one button. Nothing typed is
// required: the visit happened whether or not there is anything to write about it.
//
// NOTES LEAD AND ARE A FIELD (CV-11.1). On the day the owner is writing, not reading, so
// the notes are never a capped preview here; the cap is the Visited face's.
//
// THE CHIPS RECORD, SAVE WRITES (CV-11.4). A chip says what the vet decided about the trial
// running today, and the line under it says what Save will do in the future tense. Nothing
// about the trial is written before *Save*, so an answer can be changed in the room.
//
// NO *Add to this visit* (PM, 2026-11-30, call C). There is no visit to add to until Save;
// the Visited face carries that row. And no course chips: *Keep · Changed · Stopped* belong
// to a course linked to this visit (§4.4 R3), and none can be yet.
//
// The face routes nowhere and writes nothing: every door and every write is a callback.

const TRIAL_OPTIONS: ReadonlyArray<{ value: TrialVerdict; label: string }> = [
  { value: 'keep', label: 'Keep' },
  { value: 'extended', label: 'Extended' },
  { value: 'ended', label: 'Ended' },
  { value: 'switched', label: 'Switched' },
];

/** 'To raise · 1 of 2 asked', off the one summary every face counts with (CV-02.3). */
export function toRaiseLabel(summary: AskedSummary | null): string {
  return summary ? `To raise · ${summary.asked} of ${summary.total} asked` : 'To raise';
}

/** The running trial as the plan row draws it. The trial's own numbers stay its own. */
export interface TodayFaceTrial {
  id: string;
  label: string;
  dayLine: string | null;
  /** The record's window for *Extended*; null when the start cannot be read. */
  window: ExtendWindow | null;
}

export interface TodayFaceProps {
  /** The RECORD's pet (CUL-574, CV-02.7). */
  petName: string;
  /**
   * What the record raises for this visit, drawn by the host above *To raise* (CUL-2825).
   * Every door that said *Get ready* opens this face on the day, and the screen it used to
   * open led with these rows; without them the safety sentences would be missing from the
   * page carried into the room.
   */
  raised?: ReactNode;
  /** *To show the vet* (Links PR-09, CUL-3190), under *To raise*; it draws nothing when empty or flagged off. */
  showVet?: ReactNode;
  /** 'Today', or the booking's own date once its day has passed (CV-11.0). */
  eyebrow: string;
  /** The eyebrow in full, for VoiceOver. */
  spoken: string;
  /** Clinic · vet · reason, already joined. */
  subtitle: string;
  draft: string;
  onChangeDraft: (next: string) => void;
  /** The field lost focus: the host writes what the debounce still holds. */
  onDraftBlur?: () => void;
  questions: ReadonlyArray<AppointmentQuestion>;
  onToggleQuestion: (question: AppointmentQuestion) => void;
  onOpenQuestion: (question: AppointmentQuestion) => void;
  onAddQuestion: () => void;
  registerQuestionRow?: (questionId: string, node: HostInstance | null) => void;
  paperworkCount: number;
  onAddPaperwork: () => void;
  capturing?: boolean;
  /** The trial running today, or null: with none there is no plan section. */
  trial: TodayFaceTrial | null;
  verdict: TrialVerdict | null;
  /** What Save will write for the trial (`pendingPlanLine`), or null at rest. */
  planLine: string | null;
  onVerdict: (verdict: TrialVerdict) => void;
  /** The length chosen on *Extended*'s panel, or null while there is none. Held until Save. */
  onExtend: (totalDays: number | null) => void;
  /** The length already held (restored after leaving), so the panel shows it chosen. */
  extendedTotalDays?: number | null;
  /** The last draft write failed: the line under the field must not say it is saving. */
  draftFailing?: boolean;
  saving?: boolean;
  onSave: () => void;
}

export function TodayFace(props: TodayFaceProps) {
  const {
    petName, raised = null, showVet = null, eyebrow, spoken, subtitle, draft, onChangeDraft, onDraftBlur, questions, onToggleQuestion,
    onOpenQuestion, onAddQuestion, registerQuestionRow, paperworkCount, onAddPaperwork, capturing = false,
    trial, verdict, planLine, onVerdict, onExtend, extendedTotalDays = null, draftFailing = false, saving = false, onSave,
  } = props;
  const tertiary = theme.colorTextTertiary;
  const summary = askedSummary(questions);
  const extendable = !!trial?.window && canExtendTrial(trial.window);

  return (
    <View testID="today-face">
      <VisitPageHeader face="today" eyebrow={eyebrow} spoken={spoken} petName={petName} subtitle={subtitle} />

      {/* ── Notes ─────────────────────────────────────────────────────────────── */}
      <View style={styles.block} testID="today-section-notes">
        <SectionLabel label="Notes" header style={styles.sectionLabel} />
        <TextField
          multiline
          value={draft}
          onChangeText={onChangeDraft}
          onBlur={onDraftBlur}
          // Save has read the notes: a word typed now would be on no record.
          editable={!saving}
          placeholder="What the vet says, as you hear it."
          accessibilityLabel={`Notes from ${petName}’s visit`}
          testID="today-notes"
        />
        {/* A standing claim, so it is withdrawn while it is false (C-12's spirit: never say
            saved over a write that did not land). */}
        <ThemedText style={styles.savingLine} testID="today-notes-status">
          {draftFailing ? 'Not saving right now. Copy what you’ve typed.' : 'Saved as you type'}
        </ThemedText>
      </View>

      {raised}

      {/* ── To raise ──────────────────────────────────────────────────────────── */}
      <View style={styles.block} testID="today-section-questions">
        {questions.length > 0 ? (
          <SectionLabel
            label={toRaiseLabel(summary)}
            header
            style={styles.sectionLabel}
            accessibilityLabel={summary ? `To raise, ${summary.asked} of ${summary.total} asked` : undefined}
          />
        ) : null}
        <View style={styles.rows}>
          {questions.map((q) => (
            <QuestionRow
              key={q.id}
              ref={registerQuestionRow ? (node) => registerQuestionRow(q.id, node) : undefined}
              question={q}
              face="today"
              // A row the record raised keeps its tick and gets no sheet: only the owner's
              // own words are the owner's to reword or remove.
              onOpen={q.source === 'owner' ? () => onOpenQuestion(q) : undefined}
              onToggleAsked={() => onToggleQuestion(q)}
              testID={`today-question-${q.id}`}
            />
          ))}
          <View testID="today-add-question">
            <PlanActionRow
              glyph={<Plus size={16} color={tertiary} strokeWidth={2} />}
              title="Add a question"
              actionLabel="Add"
              onPress={onAddQuestion}
            />
          </View>
        </View>
      </View>

      {showVet}

      {/* ── Paperwork ─────────────────────────────────────────────────────────── */}
      <View style={styles.block} testID="today-section-paperwork">
        <View style={styles.rows}>
          <PlanActionRow
            glyph={<FileText size={16} color={tertiary} strokeWidth={2} />}
            title="Paperwork"
            subtitle={
              paperworkCount === 0
                ? `A photo of what you’re handed, for ${petName}’s Vet Files`
                : paperworkCount === 1
                  ? `1 added, in ${petName}’s Vet Files`
                  : `${paperworkCount} added, in ${petName}’s Vet Files`
            }
            actionLabel={paperworkCount === 0 ? 'Add' : 'Add another'}
            onPress={onAddPaperwork}
            busy={capturing}
          />
        </View>
      </View>

      {/* ── The plan ──────────────────────────────────────────────────────────── */}
      {trial ? (
        <View style={styles.block} testID="today-section-plan">
          <SectionLabel label="The plan · after the room" header style={styles.sectionLabel} />
          <View style={styles.rows}>
            <PlanChipRow
              glyph={<Utensils size={16} color={colorRoles.positive.textOnLight} strokeWidth={2} />}
              title={trial.label}
              subtitle={trial.dayLine ?? undefined}
              // *Extended* needs the record's window to offer a forward total; with none
              // the chip is absent, never dimmed (C-7).
              options={extendable ? [...TRIAL_OPTIONS] : TRIAL_OPTIONS.filter((o) => o.value !== 'extended')}
              value={verdict}
              onChange={(next) => onVerdict(next as TrialVerdict)}
              busy={saving}
              accessibilityLabel={`What the vet decided about ${trial.label}`}
              footer={
                planLine ? (
                  <ThemedText style={styles.planLine} testID="today-plan-line">
                    {planLine}
                  </ThemedText>
                ) : null
              }
            />
            {verdict === 'extended' && trial.window ? (
              // Held mode: the length chosen IS the answer and Save is the write, so the panel
              // draws no button of its own and reports each total it shows.
              <ExtendTrialPanel
                window={trial.window}
                petName={petName}
                onExtend={onExtend}
                onTotalChange={onExtend}
                initialTotalDays={extendedTotalDays}
                busy={saving}
              />
            ) : null}
          </View>
        </View>
      ) : null}

      {/* Call C's cost, said where the owner would look for the row: there is no visit to
          add to until Save. */}
      <ThemedText style={styles.afterSave} testID="today-after-save">
        A new medicine or food from the vet? Add it to the visit after you save.
      </ThemedText>

      <PrimaryButton
        label={`Save ${petName}’s visit`}
        onPress={onSave}
        loading={saving}
        style={styles.save}
        testID="today-save"
      />
    </View>
  );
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
  // Under the chips, on the title's column.
  planLine: {
    marginLeft: PLAN_GLYPH_INSET,
    fontSize: theme.textXS,
    lineHeight: theme.lineHeightXS,
    color: theme.colorTextSecondary,
  },
  afterSave: {
    fontSize: theme.textXS,
    lineHeight: theme.lineHeightXS,
    color: theme.colorTextSecondary,
    marginTop: theme.space3,
  },
  save: {
    marginTop: theme.space2,
  },
});
