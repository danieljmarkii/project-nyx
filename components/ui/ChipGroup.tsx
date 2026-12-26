import type { ReactNode } from 'react';
import { Animated, View, StyleSheet, StyleProp, ViewStyle } from 'react-native';
import { FilterChip, FILTER_CHIP_HITSLOP, filterChipPaint } from './FilterChip';
import { theme } from '../../constants/theme';
import { useSettleIn } from '../motion/choiceMotion';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { useAppActive } from '../../hooks/useAppActive';

export interface ChipGroupOption {
  value: string;
  label: string;
  /** Spoken in place of `label` when the visible word undersells the option. */
  accessibilityLabel?: string;
}

interface Props {
  options: ChipGroupOption[];
  value: string | null;
  onChange: (next: string | null) => void;
  // A second tap on the active chip clears the selection (value → null). True for
  // optional fields — medication form/route, where "unset" is a legitimate state;
  // false for required fields — food format, where one option is always chosen.
  allowDeselect?: boolean;
  variant?: 'default' | 'filled';
  // Announced as the radio group's label (e.g. "Form", "Route", "Format"); pairs
  // with the on-screen SectionLabel above the group.
  accessibilityLabel?: string;
  // Temporarily inert — no chip fires and the whole group dims. For a group that
  // WRITES on select (the Vet Files kind filter), this is the "busy" window
  // between the tap and the re-render, so a second tap can't queue a duplicate
  // write. Replaces the hand-rolled re-entrancy guard the call site used to need
  // because the primitive offered no busy state (B-555).
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
}

/**
 * Single-select chip group that WRAPS instead of scrolling horizontally. Every
 * option stays on screen — which is the whole point. The hidden-overflow
 * horizontal scroll it replaces silently pushed 5–6 of these option chips past
 * the edge with no scrollbar, arrow, or peek, so owners picked from only the
 * handful they could see — a discoverability AND correctness problem on closed
 * single-select sets like medication Form (10) / Route (8) and food Format (10)
 * (B-146). The regimen modal's own hand-rolled wrap was the last holdout and now
 * routes through here too (B-167), so capture, the detail screens and the regimen
 * form share one chip implementation.
 *
 * Rendered as an accessible radio group so a screen reader announces each option
 * and its selected state — the row of bare TouchableOpacities it replaces
 * announced neither.
 *
 * THE CHOICE SETTLES IN PLACE (CUL-3160). The chips wrap, so a fill travelling from one
 * to the next would cross rows and read as noise: instead the new chip's fill settles in
 * (0.94 → 1, the house settle) while the old one fades. Each chip's ground and fill are
 * layers under a `bare` FilterChip so the fill can move without the label. No haptic
 * here: callers that tick keep their own, and this group renders on safety surfaces.
 */
export function ChipGroup({
  options,
  value,
  onChange,
  allowDeselect = true,
  variant = 'filled',
  accessibilityLabel,
  disabled = false,
  style,
}: Props) {
  return (
    <View
      style={[styles.wrap, style]}
      accessibilityRole="radiogroup"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled }}
    >
      {options.map((o) => (
        <SettlingChip key={o.value} active={value === o.value} variant={variant} disabled={disabled}>
          <FilterChip
            bare
            label={o.label}
            accessibilityLabel={o.accessibilityLabel}
            active={value === o.value}
            variant={variant}
            accessibilityRole="radio"
            disabled={disabled}
            // Each chip is `disabled` too, so the press is blocked at the touchable;
            // this guard is belt-and-suspenders for any programmatic activation.
            onPress={() =>
              disabled ? undefined : onChange(allowDeselect && value === o.value ? null : o.value)
            }
          />
        </SettlingChip>
      ))}
    </View>
  );
}

// One chip's layers: its resting ground, its selected fill (which settles), and the bare
// chip on top carrying the label and the touch. The wrapper owns the disabled dim the
// bare chip no longer draws.
function SettlingChip({ active, variant, disabled, children }: {
  active: boolean; variant: 'default' | 'filled'; disabled: boolean; children: ReactNode;
}) {
  const settle = useSettleIn(active, useReducedMotion(), useAppActive());
  const paint = filterChipPaint(variant);
  // The wrapper carries the chip's own slop: a child's hitSlop never reaches past its
  // parent's bounds (Android rejects the touch at the parent), and this wrapper is sized
  // exactly to the chip, so without it the 44pt floor (C-5) would shrink to the 32pt box.
  return (
    <View style={[styles.chip, disabled && styles.disabled]} hitSlop={FILTER_CHIP_HITSLOP} testID="chip-group-chip">
      <View pointerEvents="none" style={[paint.base, styles.layer]} />
      <Animated.View
        pointerEvents="none"
        testID="chip-group-fill"
        style={[paint.active, styles.layer, { opacity: settle.opacity, transform: settle.transform }]}
      />
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    // columnGap is the visual chip spacing. rowGap is deliberately larger because
    // FilterChip extends its tap zone 6px above/below (hitSlop, to clear the 44pt
    // floor) — at an 8px rowGap the touch areas of vertically adjacent chips would
    // overlap into a shared, ambiguous band. space2 keeps the rows' tap zones apart.
    columnGap: theme.space1,
    rowGap: theme.space2,
  },
  // A long option at the largest text wraps its words inside the group, never past it.
  chip: {
    maxWidth: '100%',
  },
  // Each layer fills the chip's box exactly; `minHeight` from the paint is overridden so
  // a layer never pushes past a chip that is shorter than it.
  layer: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    minHeight: 0,
  },
  disabled: {
    opacity: theme.opacityDisabled,
  },
});
