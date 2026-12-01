import type { ReactNode } from 'react';
import { StyleSheet, TouchableOpacity, View } from 'react-native';
import { colorRoles, theme } from '../../constants/theme';
import { ThemedText } from '../ui/ThemedText';

// One row of *Add to this visit* (CUL-2821, CV-05.1; mock round 2 §B3).
//
// AN ITEM THE VISIT MAY NOT CLAIM IS LISTED WITH ITS REASON, NEVER HIDDEN, and it draws no
// control at all. There is no *Attach* for that row, so nothing is `disabled` (C-7:
// `disabled` says a control exists and is unavailable): the row is one plain sentence,
// title then reason, which is what VoiceOver reads.

interface Props {
  glyph: ReactNode;
  title: string;
  /** Why it can be attached, or why not (`claimLine`). */
  line: string;
  /** Present only when the visit may claim the item. */
  onAttach?: () => void;
  /** This row's attach is being written. */
  busy?: boolean;
  /** Another row's write is in flight: this one waits. */
  waiting?: boolean;
  testID?: string;
}

export function AttachRow({ glyph, title, line, onAttach, busy = false, waiting = false, testID }: Props) {
  const text = (
    <View style={styles.text}>
      <ThemedText style={[styles.title, onAttach ? null : styles.titleQuiet]}>{title}</ThemedText>
      <ThemedText style={styles.line}>{line}</ThemedText>
    </View>
  );

  if (!onAttach) {
    return (
      <View style={styles.row} accessible accessibilityLabel={`${title}, ${line}`} testID={testID}>
        <View style={styles.glyph}>{glyph}</View>
        {text}
      </View>
    );
  }

  const inert = busy || waiting;
  return (
    <View style={styles.row} testID={testID}>
      <View style={styles.glyph}>{glyph}</View>
      {text}
      <TouchableOpacity
        style={styles.action}
        onPress={onAttach}
        disabled={inert}
        activeOpacity={0.7}
        accessibilityRole="button"
        accessibilityLabel={busy ? `Saving, ${title}` : `Attach ${title}, ${line}`}
        accessibilityState={{ disabled: inert, busy }}
        testID={testID ? `${testID}-attach` : undefined}
      >
        <ThemedText style={[styles.actionLabel, inert ? styles.actionLabelInert : null]}>Attach</ThemedText>
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    columnGap: theme.space1_5,
    minHeight: theme.hitTarget,
    paddingVertical: theme.space1_5,
    paddingHorizontal: theme.space1_5,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: theme.colorBorder,
  },
  glyph: { width: theme.space3, alignItems: 'center' },
  text: { flex: 1, minWidth: 0, rowGap: theme.spaceMicro },
  title: {
    fontSize: theme.textMD,
    fontWeight: theme.weightMedium,
    lineHeight: theme.lineHeightBody,
    color: theme.colorTextPrimary,
  },
  titleQuiet: { color: theme.colorTextSecondary },
  line: {
    fontSize: theme.textXS,
    lineHeight: theme.lineHeightXS,
    color: theme.colorTextSecondary,
  },
  action: {
    minHeight: theme.hitTarget,
    minWidth: theme.hitTarget,
    paddingHorizontal: theme.space1_5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionLabel: {
    fontSize: theme.textSM,
    fontWeight: theme.weightSemibold,
    color: colorRoles.action.onLight,
  },
  actionLabelInert: { color: theme.colorTextTertiary },
});
