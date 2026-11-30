import { forwardRef } from 'react';
import { StyleSheet, TouchableOpacity, View, type HostInstance } from 'react-native';
import { Check, ChevronRight } from 'lucide-react-native';
import { colorRoles, theme } from '../../constants/theme';
import { ThemedText } from '../ui/ThemedText';
import type { AppointmentQuestion } from '../../lib/vetVisits';
import type { VisitFace } from './FaceLine';

// One of the owner's questions, on any face of the one page (Correct the visit §4.5,
// CV-04.1; mock round 2 §B1, §C1, §C2).
//
// TWO CONTROLS, SIDE BY SIDE, AND THEY DO DIFFERENT THINGS. The tick says *asked* and is one
// tap, because in the room the owner is holding an animal. The rest of the row opens the
// question's sheet, where the wording, the answer and *Remove* live, so the list never turns
// into a form. They are separate responders with flush boxes and no hitSlop: a press on the
// words cannot reach the tick, and each box is at the 44pt floor by itself (C-5).
//
// THE BOOKED FACE HAS NO TICK. Nothing has been asked before the day, so there is no state
// for a tick to hold; the row is then one control. Absent, never `disabled` (C-7).
//
// THE ANSWER SHOWS UNDER THE WORDING (CV-02.3: "answers render from row 04"). An unasked
// question on a face that has ticks says so by name.

/** The tick's box. One drawing for a question and for the concern rows beside it. */
export function TickMark({ on }: { on: boolean }) {
  return (
    <View style={[styles.tick, on && styles.tickOn]}>
      {on ? <Check size={14} color={theme.colorSurface} strokeWidth={3} /> : null}
    </View>
  );
}

interface Props {
  question: AppointmentQuestion;
  face: VisitFace;
  /**
   * Opens the question's sheet. The row's ref is where focus returns when it closes. Absent
   * for a row the record raised rather than the owner: its words are not the owner's to
   * reword, so it has a tick and no door (C-7: an inert `View`, never a dimmed button).
   */
  onOpen?: () => void;
  /** The one-tap toggle. Absent on the Booked face, where no tick is drawn. */
  onToggleAsked?: () => void;
  testID?: string;
}

export const QuestionRow = forwardRef<HostInstance, Props>(function QuestionRow(
  { question, face, onOpen, onToggleAsked, testID = `question-row-${question.id}` },
  ref,
) {
  const asked = !!question.asked_at;
  const text = question.text.trim();
  const answer = question.answer?.trim() ?? '';
  const ticks = face !== 'booked' && !!onToggleAsked;
  // Whether it was asked is a fact of the day and after, said with or without a tick to change it.
  const sub = answer || (face !== 'booked' && !asked ? 'Not asked' : '');

  const main = (
    <View style={styles.main}>
      <ThemedText style={styles.text}>{text}</ThemedText>
      {sub ? (
        <ThemedText style={styles.sub} testID={`${testID}-sub`}>
          {sub}
        </ThemedText>
      ) : null}
    </View>
  );

  return (
    <View style={styles.row} testID={testID}>
      {ticks ? (
        <TouchableOpacity
          style={styles.tickBox}
          onPress={onToggleAsked}
          activeOpacity={0.7}
          accessibilityRole="checkbox"
          accessibilityState={{ checked: asked }}
          accessibilityLabel={`Asked: ${text}`}
          testID={`${testID}-tick`}
        >
          <TickMark on={asked} />
        </TouchableOpacity>
      ) : null}
      {onOpen ? (
        <TouchableOpacity
          ref={ref as never}
          style={[styles.body, !ticks && styles.bodyAlone]}
          onPress={onOpen}
          activeOpacity={0.7}
          accessibilityRole="button"
          // The label says what the words do not: what the tap is for, and the answer as an
          // answer rather than as a second sentence of the question.
          accessibilityLabel={[text, answer ? `The vet said: ${answer}` : null, 'Change this question']
            .filter(Boolean)
            .join('. ')}
          testID={`${testID}-open`}
        >
          {main}
          <ChevronRight size={18} color={theme.colorTextTertiary} strokeWidth={2} />
        </TouchableOpacity>
      ) : (
        <View
          style={[styles.body, !ticks && styles.bodyAlone]}
          accessible
          accessibilityLabel={[text, sub || null].filter(Boolean).join('. ')}
        >
          {main}
        </View>
      )}
    </View>
  );
});

const ROW_MIN_HEIGHT = theme.hitTarget + theme.space1_5;

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'stretch',
    minHeight: ROW_MIN_HEIGHT,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: theme.colorBorder,
  },
  // The tick's own target: the floor wide, the row tall. Flush against the body, no slop.
  tickBox: {
    width: theme.hitTarget + theme.space0_5,
    minHeight: ROW_MIN_HEIGHT,
    alignItems: 'center',
    justifyContent: 'center',
  },
  body: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space2,
    minHeight: ROW_MIN_HEIGHT,
    paddingVertical: theme.space1_5,
    paddingRight: theme.space1_5,
  },
  bodyAlone: {
    paddingLeft: theme.space1_5,
  },
  main: {
    flex: 1,
    minWidth: 0,
  },
  text: {
    fontSize: theme.textMD,
    lineHeight: theme.lineHeightBody,
    color: theme.colorTextPrimary,
  },
  sub: {
    fontSize: theme.textSM,
    lineHeight: theme.lineHeightSM,
    color: theme.colorTextSecondary,
    marginTop: theme.spaceMicro,
  },
  tick: {
    width: 22,
    height: 22,
    borderRadius: 6,
    borderWidth: 1.5,
    borderColor: theme.colorBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tickOn: {
    backgroundColor: colorRoles.selected.ink,
    borderColor: colorRoles.selected.edge,
  },
});
