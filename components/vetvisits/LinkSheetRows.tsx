import { StyleSheet, TouchableOpacity, View } from 'react-native';
import { theme } from '../../constants/theme';
import { ThemedText } from '../ui/ThemedText';

// *Take off this visit*, the one row both link sheets end on (CUL-2821; mock round 2 §B4,
// §B6). Destructive ink, no chevron: it opens nothing, it acts. It acts at once and the
// snackbar offers *Undo* (C-21), so it draws no confirm.

interface Props {
  /** What stays true afterwards ("It stays in Vet Files"). */
  detail?: string;
  onPress: () => void;
  busy?: boolean;
  /** The whole sentence for VoiceOver: what is taken off, and what that leaves. */
  accessibilityLabel: string;
  testID?: string;
}

export function TakeOffRow({ detail, onPress, busy = false, accessibilityLabel, testID }: Props) {
  return (
    <TouchableOpacity
      style={styles.row}
      onPress={onPress}
      disabled={busy}
      activeOpacity={0.7}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled: busy, busy }}
      testID={testID}
    >
      <View style={styles.text}>
        <ThemedText variant="bodyStrong" style={styles.title}>Take off this visit</ThemedText>
        {detail ? <ThemedText variant="note" style={styles.detail}>{detail}</ThemedText> : null}
      </View>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: theme.hitTarget,
    paddingVertical: theme.space1_5,
    borderTopWidth: 1,
    borderTopColor: theme.colorBorder,
  },
  text: { flex: 1, minWidth: 0, gap: theme.spaceMicro },
  title: { color: theme.colorDestructiveInk },
  detail: { color: theme.colorTextSecondary },
});
