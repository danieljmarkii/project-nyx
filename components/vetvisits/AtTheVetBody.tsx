import { StyleSheet, TextInput, TouchableOpacity, View, type HostInstance } from 'react-native';
import { Camera, Plus } from 'lucide-react-native';
import { colorRoles, theme } from '../../constants/theme';
import { SectionLabel } from '../ui/SectionLabel';
import { ThemedText } from '../ui/ThemedText';
import { PlanActionRow } from './PlanRows';
import { QuestionRow, TickMark } from './QuestionRow';
import type { AppointmentQuestion } from '../../lib/vetVisits';
import type { HomeConcernRow } from '../../lib/careVisitConcerns';

interface Props {
  /** The RECORD's pet, via `resolveRecordPetName(pets, appointment.pet_id)` — CUL-574. */
  petName: string;
  /** 'Tuesday · Riverside · with Dr. Chen' — the appointment, as the owner sees it. */
  when: string;
  where: string;
  draft: string;
  onChangeDraft: (next: string) => void;
  questions: ReadonlyArray<AppointmentQuestion>;
  onToggleQuestion: (question: AppointmentQuestion) => void;
  /** A question's row: opens its sheet (row 04, CV-04.1). */
  onOpenQuestion: (question: AppointmentQuestion) => void;
  /** *Add a question* (CV-04.3, the audit's B6). */
  onAddQuestion: () => void;
  /** Each question row's node, so the host can return focus to it when its sheet closes. */
  registerQuestionRow?: (questionId: string, node: HostInstance | null) => void;
  /** Documents already photographed against this appointment, for the row's count. */
  paperworkCount: number;
  onPhotographPaperwork: () => void;
  capturing: boolean;
  /** EN-9 (Engines v3 PR-35): the concerns Home is raising, ticked as raised in the room.
   *  Empty with the Engines v3 flag off (no care state is written), and then no section
   *  renders: the screen is exactly what it was. */
  concerns?: ReadonlyArray<HomeConcernRow>;
  tickedConcerns?: ReadonlySet<string>;
  onToggleConcern?: (row: HomeConcernRow) => void;
}

// The visit's notes (mock C1) — open from the moment the visit is booked.
//
// THE DESIGN CONSTRAINT IS THE ROOM, not the screen. Jordan is holding a dog and Sam
// has two carriers, so v1 is one plain-text field, a list of ticks, and one door for
// the paperwork. No toolbar, no rich text (G4: "bolding is probably not happening if
// we're jotting notes in the room"), no mic (G5 — the microphone is not in the
// submission binary at all).
//
// EVERY STRING HERE IS DATED, AND THAT USED TO BE FINE. This shipped as "At the vet",
// reachable only on the appointment's own day, so it could say *What the vet said*
// and *finish the visit when you're out* and be true. CUL-966 opened it at booking
// (PM: "I have wanted to start jotting down notes days in advance"), which makes an
// owner six weeks out the first reader of every one of those lines. So the copy is
// now anchored to the VISIT, which exists the whole time, rather than to the room,
// which is one afternoon of it — the field is still the same field, and the
// placeholder is what tells the owner it serves both moments.
//
// Nothing here confirms a save, and that is deliberate: the standing line under the
// field says the field is saving, so a per-keystroke "Saved" would be chrome flashing
// at someone who is listening to a vet.
export function AtTheVetBody({
  petName, when, where, draft, onChangeDraft,
  questions, onToggleQuestion, onOpenQuestion, onAddQuestion, registerQuestionRow,
  paperworkCount, onPhotographPaperwork, capturing,
  concerns = [], tickedConcerns, onToggleConcern,
}: Props) {
  return (
    <View>
      {/* The pet is NAMED in the title, so the sub-line carries only the appointment
          (the `GetReadyTitle` shape). A record screen says whose record it is
          (CUL-660) and says it once. */}
      <ThemedText style={styles.pageTitle}>Notes for {petName}’s visit</ThemedText>
      <ThemedText style={styles.pageSub}>
        {[when, where].filter(Boolean).join(' · ')}
      </ThemedText>

      <View style={styles.block}>
        <SectionLabel label="Notes" header style={styles.sectionLabel} />
        <TextInput
          style={styles.notes}
          value={draft}
          onChangeText={onChangeDraft}
          multiline
          textAlignVertical="top"
          // The placeholder does the work the section label used to: it names BOTH
          // moments this field serves, which is the whole of what changed when the
          // screen stopped being the day's.
          placeholder="Start now, add to it at the vet."
          placeholderTextColor={theme.colorTextTertiary}
          accessibilityLabel={`Notes for ${petName}’s visit`}
        />
        {/* Says what happens to the words, not when the owner is done with them:
            "finish the visit when you're out" was a true instruction on the day and
            a confusing one six weeks before it. */}
        <ThemedText style={styles.savingLine}>
          Saved as you type · kept with this visit
        </ThemedText>
      </View>

      {/* What Home is raising (EN-9, mock round 2 §08 frame 3): the concerns, tickable like
          the questions. A tick is the owner's note that she raised it; it pre-selects
          "Talked about it" when she finishes the visit, and writes nothing until then. */}
      {concerns.length > 0 && onToggleConcern ? (
        <View style={styles.block} testID="at-the-vet-concerns">
          <SectionLabel label="What Home is raising" header style={styles.sectionLabel} />
          <View style={styles.rows}>
            {concerns.map((c) => {
              const ticked = tickedConcerns?.has(c.sign) ?? false;
              return (
                <TouchableOpacity
                  key={c.sign}
                  style={styles.questionRow}
                  onPress={() => onToggleConcern(c)}
                  activeOpacity={0.7}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: ticked }}
                  accessibilityLabel={c.title}
                  testID={`at-the-vet-concern-${c.sign}`}
                >
                  <TickMark on={ticked} />
                  <ThemedText style={[styles.questionText, ticked && styles.questionAsked]}>
                    {c.title}
                  </ThemedText>
                </TouchableOpacity>
              );
            })}
          </View>
        </View>
      ) : null}

      {/* THE TICK SAYS *ASKED*; THE ROW OPENS THE QUESTION (row 04, CV-04.1; mock C2). The
          wording, what the vet said and *Remove* live in the row's sheet, so the list never
          turns into a form in a room where the owner is holding an animal. *Add a question*
          is always here (the audit's B6): the one that occurs to her in the waiting room
          had no door. With none prepared the section is that one row and no heading, never
          a line saying she prepared nothing. */}
      <View style={styles.block} testID="at-the-vet-questions">
        {questions.length > 0 ? (
          <SectionLabel label="Your questions" header style={styles.sectionLabel} />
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
              testID={`at-the-vet-question-${q.id}`}
            />
          ))}
          <View testID="at-the-vet-add-question">
            <PlanActionRow
              glyph={<Plus size={16} color={theme.colorTextTertiary} strokeWidth={2} />}
              title="Add a question"
              actionLabel="Add"
              onPress={onAddQuestion}
            />
          </View>
        </View>
      </View>

      <View style={styles.block}>
        <TouchableOpacity
          style={styles.paperwork}
          onPress={onPhotographPaperwork}
          activeOpacity={0.7}
          disabled={capturing}
          accessibilityRole="button"
          // `disabled` here is a TRUE claim — the control exists and is busy — so it
          // is paired with a label that says why (C-7). An unexplained "dimmed" is
          // what makes a screen reader report a dead end.
          accessibilityLabel={
            capturing ? 'Saving the photo' : `Photograph the paperwork for ${petName}`
          }
          accessibilityState={{ disabled: capturing }}
        >
          <Camera size={18} color={colorRoles.action.onLight} strokeWidth={2} />
          <View style={styles.paperworkMain}>
            <ThemedText style={styles.paperworkTitle}>Photograph the paperwork</ThemedText>
            <ThemedText style={styles.paperworkSub}>
              {paperworkCount === 0
                ? `Goes to ${petName}’s Vet Files`
                : paperworkCount === 1
                  ? `1 photo in ${petName}’s Vet Files`
                  : `${paperworkCount} photos in ${petName}’s Vet Files`}
            </ThemedText>
          </View>
        </TouchableOpacity>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  pageTitle: {
    fontSize: theme.textXL,
    fontWeight: theme.weightSemibold,
    color: theme.colorTextPrimary,
    letterSpacing: theme.trackingTight,
  },
  pageSub: {
    fontSize: theme.textSM,
    color: theme.colorTextSecondary,
    marginTop: 2,
  },
  block: {
    marginTop: theme.space3,
  },
  sectionLabel: {
    marginBottom: theme.space1,
  },
  notes: {
    // A TextInput is outside ThemedText's reach (the wrapper wraps Text), so the
    // field names its face directly — the C-2 carve-out.
    fontFamily: theme.fontBody,
    fontSize: theme.textMD,
    lineHeight: 22,
    color: theme.colorTextPrimary,
    borderWidth: 1,
    borderColor: theme.colorBorder,
    borderRadius: theme.radiusMedium,
    backgroundColor: theme.colorSurface,
    paddingHorizontal: theme.space2,
    paddingTop: theme.space2,
    paddingBottom: theme.space2,
    minHeight: 160,
  },
  savingLine: {
    fontSize: theme.textXS,
    color: theme.colorTextTertiary,
    marginTop: theme.space1,
  },
  rows: {
    borderRadius: theme.radiusMedium,
    borderWidth: 1,
    borderColor: theme.colorBorder,
    overflow: 'hidden',
  },
  questionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space2,
    paddingVertical: 11,
    paddingHorizontal: 12,
    // The row IS the target, so the floor is pinned on the box rather than left to
    // hitSlop arithmetic on the tick (C-5).
    minHeight: 48,
  },
  questionText: {
    flex: 1,
    fontSize: theme.textMD,
    color: theme.colorTextPrimary,
  },
  questionAsked: {
    color: theme.colorTextTertiary,
    textDecorationLine: 'line-through',
  },
  paperwork: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space2,
    borderRadius: theme.radiusMedium,
    borderWidth: 1,
    borderColor: theme.colorBorder,
    paddingHorizontal: 12,
    paddingVertical: 11,
    minHeight: 56,
  },
  paperworkMain: {
    flex: 1,
    minWidth: 0,
  },
  paperworkTitle: {
    fontSize: theme.textMD,
    fontWeight: theme.weightMedium,
    color: theme.colorTextPrimary,
  },
  paperworkSub: {
    fontSize: theme.textXS,
    color: theme.colorTextSecondary,
    marginTop: 2,
  },
});
