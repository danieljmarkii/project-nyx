import { StyleSheet, TouchableOpacity, View } from 'react-native';
import { colorRoles, theme } from '../../constants/theme';
import { ThemedText } from '../ui/ThemedText';

// One *Talked about it* answer on the visit it was given at (Correct the visit, CV-02.4;
// mock round 2, A2).
//
// WHAT THE ROW MAY SAY IS WHAT THE ANSWER ROW HOLDS: the sign and the day. The mock's
// "3 times this week" is an example of Home's card at the time, which the answer never
// stored, and a count read from today's Signal would date a present number to a past visit
// (C-3). So the title is the sign's own name and the line is the day.
//
// THE DEFAULT ACTION ONLY EVER MAKES HOME LOUDER. *Show on Home again* takes the answer back,
// and the concern is raised again on the server's next run. The way back from a mistaken tap
// is the snackbar's *Undo*, offered by the host (one safety net, C-21).
//
// THE SAME ROW ASKS THE QUESTION (row 13, CUL-2825; CUL-2941 option 1). For a concern Home is
// still raising, the host passes `actionLabel={TALKED_ABOUT_IT}`: the title is the same sign
// name and the press gives the answer. That is the quieter direction, so the host's writer
// re-reads the record at the press (`lib/visitConcernAnswer.ts`); once given, the answer is
// this row with its default action, which is its one way back.

interface Props {
  /** The sign in the app's own words ("Vomit"). */
  title: string;
  /** The day the answer is dated and what it does (`visitCareAnswerLine`). */
  detail: string;
  onShowAgain: () => void;
  /** The write this row started is in flight. */
  busy?: boolean;
  /** The action's words; the default takes an answer back. */
  actionLabel?: string;
  testID?: string;
}

export const SHOW_ON_HOME_AGAIN = 'Show on Home again';
export const TALKED_ABOUT_IT = 'Talked about it';

export function CareAnswerRow({ title, detail, onShowAgain, busy = false, actionLabel = SHOW_ON_HOME_AGAIN, testID }: Props) {
  return (
    <View style={styles.row} testID={testID}>
      <View style={styles.text} accessible accessibilityLabel={`${title}, ${detail}`}>
        <ThemedText style={styles.title}>{title}</ThemedText>
        <ThemedText style={styles.detail}>{detail}</ThemedText>
      </View>
      <TouchableOpacity
        style={styles.action}
        onPress={onShowAgain}
        activeOpacity={0.7}
        disabled={busy}
        accessibilityRole="button"
        // A true `disabled` claim (the control exists, its write is in flight), so the label
        // says why (C-7).
        accessibilityLabel={busy ? `Saving, ${title}` : `${actionLabel}, ${title}`}
        accessibilityState={{ disabled: busy }}
        testID={testID ? `${testID}-action` : undefined}
      >
        <ThemedText style={styles.actionLabel}>{actionLabel}</ThemedText>
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  // The action sits under the words rather than beside them: at 320pt and at large text the
  // four-word label beside a title would squeeze both, and nothing here may truncate.
  row: {
    paddingVertical: theme.space1_5,
    paddingHorizontal: theme.space1_5,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: theme.colorBorder,
    gap: theme.space1,
  },
  text: {
    minWidth: 0,
  },
  title: {
    fontSize: theme.textMD,
    fontWeight: theme.weightMedium,
    lineHeight: theme.lineHeightBody,
    color: theme.colorTextPrimary,
  },
  detail: {
    fontSize: theme.textXS,
    lineHeight: theme.lineHeightXS,
    color: theme.colorTextSecondary,
    marginTop: theme.spaceMicro,
  },
  action: {
    alignSelf: 'flex-start',
    minHeight: theme.hitTarget,
    justifyContent: 'center',
    paddingHorizontal: theme.space2,
    borderRadius: theme.radiusSmall,
    borderWidth: 1,
    borderColor: theme.colorBorder,
  },
  actionLabel: {
    fontSize: theme.textSM,
    fontWeight: theme.weightMedium,
    color: colorRoles.action.onLight,
  },
});
