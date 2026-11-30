import { StyleSheet, TouchableOpacity } from 'react-native';
import { colorRoles, theme } from '../../constants/theme';
import { ThemedText } from '../ui/ThemedText';

export interface PetRowProps {
  /** The pet this row names: the RECORD's on Change, a candidate in the move sheet. */
  petName: string;
  /** The word for what the tap does, when the row is not the whole choice ("Change"). */
  actionLabel?: string;
  onPress: () => void;
  /** One stop for the whole row (C-8): whose, and what the tap does. */
  accessibilityLabel: string;
  testID?: string;
}

// One pet on one row (CUL-2824; spec §4.5 CV-08.4, mock D3's `new: PetRow`).
//
// Two homes, one shape: the *Who* row on Change (the booking's pet, with *Change*), and
// each pet the move sheet offers in an account of three or more. The whole row is the
// target, at the 44pt floor by its own box, so the action word needs no slop of its own
// and can never share reach with a neighbour (C-5).
export function PetRow({ petName, actionLabel, onPress, accessibilityLabel, testID }: PetRowProps) {
  return (
    <TouchableOpacity
      style={styles.row}
      onPress={onPress}
      activeOpacity={0.7}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      testID={testID}
    >
      <ThemedText style={styles.name}>{petName}</ThemedText>
      {actionLabel ? <ThemedText style={styles.action}>{actionLabel}</ThemedText> : null}
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.space1_5,
    minHeight: theme.hitTarget,
    paddingVertical: theme.space1_5,
    paddingHorizontal: theme.space2,
    borderWidth: 1,
    borderColor: theme.colorBorder,
    borderRadius: theme.radiusSmall,
    backgroundColor: theme.colorSurface,
  },
  name: {
    flex: 1,
    minWidth: 0,
    fontSize: theme.textMD,
    fontWeight: theme.weightMedium,
    color: theme.colorTextPrimary,
  },
  action: {
    // The half stated once on the row keeps its width when a long name must yield (C-8).
    flexShrink: 0,
    fontSize: theme.textSM,
    fontWeight: theme.weightMedium,
    color: colorRoles.action.onLight,
  },
});
