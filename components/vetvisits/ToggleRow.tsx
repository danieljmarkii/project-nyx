import { StyleSheet, Switch, View } from 'react-native';
import { colorRoles, theme } from '../../constants/theme';
import { ThemedText } from '../ui/ThemedText';

// A labelled on/off row (Correct the visit §4.5, CV-04.7; mock round 2 §B1, "Asked at the
// visit · On"). One fact with two states, changed in place: the switch is the control and
// the label is its name, so VoiceOver reads "Asked at the visit, switch, on".
//
// The row is the 44pt floor by its own box and the switch carries no hitSlop (C-5).

interface Props {
  label: string;
  value: boolean;
  onValueChange: (next: boolean) => void;
  testID?: string;
}

export function ToggleRow({ label, value, onValueChange, testID }: Props) {
  return (
    <View style={styles.row}>
      <ThemedText style={styles.label} accessible={false} importantForAccessibility="no">
        {label}
      </ThemedText>
      <Switch
        value={value}
        onValueChange={onValueChange}
        trackColor={{ false: theme.colorBorderStrong, true: colorRoles.selected.ink }}
        accessibilityLabel={label}
        accessibilityRole="switch"
        accessibilityState={{ checked: value }}
        testID={testID}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    columnGap: theme.space2,
    minHeight: theme.hitTarget,
  },
  label: {
    flex: 1,
    fontSize: theme.textMD,
    lineHeight: theme.lineHeightBody,
    color: theme.colorTextPrimary,
  },
});
