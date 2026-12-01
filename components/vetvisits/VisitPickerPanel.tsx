import { StyleSheet, TouchableOpacity, View } from 'react-native';
import { ChevronLeft } from 'lucide-react-native';
import { colorRoles, theme } from '../../constants/theme';
import { SkeletonRows } from '../ui/Skeleton';
import { TextLink } from '../ui/TextLink';
import { ThemedText } from '../ui/ThemedText';

// The visit picker INSIDE a link sheet (CUL-2821, CV-05.3 and CV-05.4; mock round 2 §B4,
// §B6): *Move to another visit* and *File under another visit* swap the sheet's content
// for this panel. A panel, never a second `Modal` (CUL-662).
//
// IT LISTS ONLY WHAT THE CALLER HANDS IT. For a medication or trial that is the visits D3
// allows (`readMoveTargets`), so a visit the rule refuses is not offered and then refused.
// A read that has not answered is a skeleton, a failed one says so, and "none" is said
// only once a read answered with nothing (C-12).

export interface VisitPickerOption {
  id: string;
  label: string;
}

export type VisitPickerState =
  | { status: 'loading' }
  | { status: 'failed' }
  | { status: 'ready'; options: VisitPickerOption[] };

interface Props {
  state: VisitPickerState;
  /** Said when the read answered with no visit to offer. */
  emptyLine: string;
  onPick: (visitId: string) => void;
  onBack: () => void;
  onRetry: () => void;
  /** The visit being written to, while the write is in flight. */
  busyId?: string | null;
}

export function VisitPickerPanel({ state, emptyLine, onPick, onBack, onRetry, busyId = null }: Props) {
  return (
    <View testID="visit-picker-panel">
      <TouchableOpacity
        style={styles.back}
        onPress={onBack}
        activeOpacity={0.7}
        accessibilityRole="button"
        accessibilityLabel="Back"
        testID="visit-picker-back"
      >
        <ChevronLeft size={18} color={colorRoles.action.onLight} strokeWidth={2} />
        <ThemedText style={styles.backLabel}>Back</ThemedText>
      </TouchableOpacity>

      {state.status === 'loading' ? <SkeletonRows count={2} /> : null}

      {state.status === 'failed' ? (
        <View testID="visit-picker-failed">
          <ThemedText style={styles.note}>The visits could not be read just now.</ThemedText>
          <TextLink label="Try again" onPress={onRetry} testID="visit-picker-retry" />
        </View>
      ) : null}

      {state.status === 'ready' && state.options.length === 0 ? (
        <ThemedText style={styles.note} testID="visit-picker-empty">{emptyLine}</ThemedText>
      ) : null}

      {state.status === 'ready' && state.options.length > 0 ? (
        <View style={styles.list}>
          {state.options.map((o) => {
            const busy = busyId === o.id;
            const inert = busyId !== null;
            return (
              <TouchableOpacity
                key={o.id}
                style={styles.row}
                onPress={() => onPick(o.id)}
                disabled={inert}
                activeOpacity={0.7}
                accessibilityRole="button"
                accessibilityLabel={busy ? `Saving, ${o.label}` : o.label}
                accessibilityState={{ disabled: inert, busy }}
                testID={`visit-picker-option-${o.id}`}
              >
                <ThemedText style={styles.rowLabel}>{o.label}</ThemedText>
              </TouchableOpacity>
            );
          })}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  back: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    columnGap: theme.space0_5,
    minHeight: theme.hitTarget,
    paddingRight: theme.space2,
  },
  backLabel: {
    fontSize: theme.textSM,
    fontWeight: theme.weightSemibold,
    color: colorRoles.action.onLight,
  },
  note: {
    fontSize: theme.textSM,
    lineHeight: theme.lineHeightSM,
    color: theme.colorTextSecondary,
    paddingVertical: theme.space1,
  },
  list: {
    borderRadius: theme.radiusMedium,
    borderWidth: 1,
    borderColor: theme.colorBorder,
    overflow: 'hidden',
  },
  row: {
    minHeight: theme.hitTarget,
    justifyContent: 'center',
    paddingVertical: theme.space1_5,
    paddingHorizontal: theme.space1_5,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: theme.colorBorder,
  },
  rowLabel: {
    fontSize: theme.textMD,
    fontWeight: theme.weightMedium,
    lineHeight: theme.lineHeightBody,
    color: theme.colorTextPrimary,
  },
});
