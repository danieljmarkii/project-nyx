import { StyleSheet, TouchableOpacity, View } from 'react-native';
import { ChevronRight } from 'lucide-react-native';
import { theme } from '../../constants/theme';
import { ThemedText } from '../ui/ThemedText';

// One quoted line that opens the words it came from (R4, I3): the summary's lines (SummaryView)
// and a visit quote in an Ask answer (CUL-3033) draw the same row. Lifted on its second use.
//
// The quote, an optional label above it, a muted "where from" line under it, a chevron. One
// button; its spoken label says all three.

export interface QuoteLineProps {
  text: string;
  label?: string;
  note: string;
  spoken: string;
  onPress: () => void;
  testID: string;
}

export function QuoteLine({ text, label, note, spoken, onPress, testID }: QuoteLineProps) {
  return (
    <TouchableOpacity
      onPress={onPress}
      style={styles.line}
      accessibilityRole="button"
      accessibilityLabel={spoken}
      testID={testID}
    >
      <View style={styles.lineText}>
        {label ? <ThemedText variant="bodyStrong" style={styles.lineLabel}>{label}</ThemedText> : null}
        <ThemedText variant="body" style={styles.lineWords}>{text}</ThemedText>
        <ThemedText variant="note" style={styles.muted}>{note}</ThemedText>
      </View>
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <ChevronRight size={CHEVRON_SIZE} color={theme.colorTextTertiary} strokeWidth={2} />
      </View>
    </TouchableOpacity>
  );
}

/** The row chevron's size, as the visit page's own rows draw it. */
const CHEVRON_SIZE = 18;

const styles = StyleSheet.create({
  line: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space1,
    minHeight: theme.hitTarget,
    paddingVertical: theme.space1,
    borderTopWidth: 1,
    borderTopColor: theme.colorBorder,
  },
  lineText: {
    flex: 1,
    minWidth: 0,
    gap: theme.spaceMicro,
  },
  lineLabel: {
    color: theme.colorTextPrimary,
  },
  lineWords: {
    color: theme.colorTextPrimary,
  },
  muted: {
    color: theme.colorTextSecondary,
  },
});
