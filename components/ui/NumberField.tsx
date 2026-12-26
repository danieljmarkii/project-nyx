import { useRef, type RefObject } from 'react';
import {
  Pressable, StyleSheet, TextInput, View, type StyleProp, type TextInputInstance, type ViewStyle,
} from 'react-native';
import { theme } from '../../constants/theme';
import { ThemedText } from './ThemedText';
import { useLiveRegionAnnouncement } from '../../hooks/useLiveRegionAnnouncement';

// One number entered as the screen's whole answer, with its unit beside it (CUL-1908,
// the log form round F2: the weight step's value, and the event editor's after it).
// The value is the hero number of the type scale, centred, with a quiet unit; nothing
// in the kit held this shape, so the weight step hand rolled it.
//
// The value keeps a floor wide enough for "100.0" at text2XL, so an empty or one digit
// value does not collapse the row and jump the unit left as the owner types.
const VALUE_MIN_WIDTH = theme.space6 * 2 - theme.space1;

// `large` starts at nearly twice the size, so it stops growing sooner: at the largest text
// "100.5" and its unit still fit across a 320pt phone (CUL-3352).
const LARGE_VALUE_MAX_SCALE = 1.4;

interface Props {
  value: string;
  onChangeText: (text: string) => void;
  unit: string;
  // Announced as the field's name ("Weight in pounds"); the unit alone is not a name.
  accessibilityLabel: string;
  placeholder?: string;
  autoFocus?: boolean;
  // A line under the value: where the last number came from, or a request to check this
  // one. Also the field's hint, because a screen reader lands on the field and the line
  // below it can arrive a moment later (CUL-3351's parked find).
  caption?: string | null;
  // The caption is something the owner should hear now, not on their way past it: it is
  // announced as it appears, and set in the page's own ink. Never a warning colour.
  captionAlert?: boolean;
  // The number alone on a short sheet (CUL-3352): the largest step of the scale.
  large?: boolean;
  editable?: boolean;
  onFocus?: () => void;
  // For a host that swaps the number pad for something else and back.
  inputRef?: RefObject<TextInputInstance | null>;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

export function NumberField({
  value, onChangeText, unit, accessibilityLabel, placeholder, autoFocus = false, caption, captionAlert = false,
  large = false, editable = true, onFocus, inputRef, style, testID,
}: Props) {
  const ownRef = useRef<TextInputInstance | null>(null);
  const ref = inputRef ?? ownRef;
  // The iOS half of the caption's live region below (C-44).
  useLiveRegionAnnouncement(captionAlert && caption ? caption : null);
  return (
    <View style={[styles.block, style]}>
      {/* The whole row takes the tap: with the pad down, an empty field is a sliver beside
          its unit. Not a control of its own to a screen reader, which has the field. */}
      <Pressable
        style={styles.row}
        onPress={() => ref.current?.focus()}
        disabled={!editable}
        accessible={false}
        testID="number-field-row"
      >
        <TextInput
          ref={ref}
          style={[styles.value, large && styles.valueLarge]}
          maxFontSizeMultiplier={large ? LARGE_VALUE_MAX_SCALE : undefined}
          value={value}
          onChangeText={onChangeText}
          placeholder={placeholder}
          placeholderTextColor={theme.colorTextTertiary}
          keyboardType="decimal-pad"
          returnKeyType="done"
          autoFocus={autoFocus}
          editable={editable}
          onFocus={onFocus}
          accessibilityLabel={accessibilityLabel}
          accessibilityHint={caption ?? undefined}
          testID={testID}
        />
        <ThemedText style={styles.unit}>{unit}</ThemedText>
      </Pressable>
      {caption ? (
        <ThemedText
          style={[styles.caption, captionAlert && styles.captionAlert]}
          accessibilityLiveRegion={captionAlert ? 'polite' : 'none'}
        >
          {caption}
        </ThemedText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  // Stretched, never centred as a column: the row then takes the container's width and
  // centres its value inside it, where a centred column sized the row to the input's own
  // intrinsic width, which can be wider than the screen and pushed the unit off it.
  block: {
    gap: theme.space1,
    paddingVertical: theme.space3,
  },
  row: {
    flexDirection: 'row',
    // The value may shrink to fit beside its unit, never push the unit off the row.
    maxWidth: '100%',
    minHeight: theme.hitTarget,
    alignItems: 'baseline',
    justifyContent: 'center',
    gap: theme.space1,
  },
  value: {
    fontSize: theme.text2XL,
    // A TextInput is outside ThemedText's reach, so the field names its face directly.
    fontFamily: theme.fontBodyMedium,
    color: theme.colorNeutralDark,
    minWidth: VALUE_MIN_WIDTH,
    flexShrink: 1,
    textAlign: 'right',
    padding: 0,
  },
  valueLarge: {
    fontSize: theme.textEntryNumber,
  },
  unit: {
    fontSize: theme.textLG,
    color: theme.colorTextSecondary,
  },
  caption: {
    fontSize: theme.textSM,
    lineHeight: theme.lineHeightSM,
    color: theme.colorTextSecondary,
    textAlign: 'center',
  },
  captionAlert: {
    fontWeight: theme.weightMedium,
    color: theme.colorTextPrimary,
  },
});
