import type { ReactNode } from 'react';
import { StyleSheet, TouchableOpacity, View, type HostInstance } from 'react-native';
import { ChevronRight } from 'lucide-react-native';
import { colorRoles, theme } from '../../constants/theme';
import { ChipGroup, type ChipGroupOption } from '../ui/ChipGroup';
import { ThemedText } from '../ui/ThemedText';

// The after-visit screen's plan rows (mock D1).
//
// TWO SHAPES, and the split is the answer to the PM's question — "if we have a
// medication logged, how do we start that med?" — which R-D1 answers by not asking:
//
//   • `PlanChipRow`   — the record HOLDS this thing, so the row is a CONFIRMATION.
//                       Its chips are what the vet just decided about a course or a
//                       trial that already exists.
//   • `PlanActionRow` — the record does NOT hold it, so the row is a DOOR. One
//                       action, and it opens the real setup rather than a shadow of
//                       it, with this visit as its origin.
//
// Neither shape has a *Later* control, and that is the design rather than an
// omission (Designer, Principle 1): *Later* is a row's RESTING STATE — no chip
// selected, no action taken, the visit saves with the row exactly as it is. A button
// for "do nothing" would add a decision to a screen whose whole argument is that it
// does not ask for any.

interface ChipRowProps {
  glyph: ReactNode;
  title: string;
  /** What the record holds — never a number the row computed (CUL-746). */
  subtitle?: string;
  options: ChipGroupOption[];
  /** The verdict already given, or null — the resting state. */
  value: string | null;
  onChange: (next: string) => void;
  /** Inert while the write this row started is in flight (ChipGroup's busy state). */
  busy?: boolean;
  /** The chips' group label, when "What happened with {title}" is not the question. */
  accessibilityLabel?: string;
  /** Drawn under the chips, inside the row (the trial's *Keep going until*, CUL-2767). */
  footer?: ReactNode;
}

export function PlanChipRow({ glyph, title, subtitle, options, value, onChange, busy, accessibilityLabel, footer }: ChipRowProps) {
  return (
    <View style={styles.row}>
      <View style={styles.head}>
        <View style={styles.glyph}>{glyph}</View>
        <View style={styles.headMain}>
          <ThemedText style={styles.title}>{title}</ThemedText>
          {subtitle ? <ThemedText style={styles.subtitle}>{subtitle}</ThemedText> : null}
        </View>
      </View>
      <ChipGroup
        options={options}
        value={value}
        // A verdict cannot be un-given: *Stopped* ends a course and *Ended* ends a
        // trial, and neither has an inverse in this app. Deselect would offer one.
        allowDeselect={false}
        onChange={(next) => {
          if (next) onChange(next);
        }}
        disabled={busy}
        accessibilityLabel={accessibilityLabel ?? `What happened with ${title}`}
        style={styles.chips}
      />
      {footer ?? null}
    </View>
  );
}

interface ActionRowProps {
  glyph: ReactNode;
  title: string;
  subtitle?: string;
  actionLabel: string;
  onPress: () => void;
  busy?: boolean;
  /** A second, quieter door beside the first (Sam's "add the food to the library"). */
  secondaryLabel?: string;
  onSecondaryPress?: () => void;
  /**
   * The row's HEAD opens something of its own, beside the action (the recheck: the head
   * opens the sheet that changes or clears the date, *Book it* stays one tap; CUL-2822,
   * mock round 2 §B5). Drawn with the shipped chevron so it reads as a door.
   */
  onOpen?: () => void;
  /** What the head's tap does, for VoiceOver: the title alone says only what the row is. */
  openAccessibilityLabel?: string;
  /** The head's own node, so a host that opens a sheet from it can return focus to it. */
  openRef?: (node: HostInstance | null) => void;
  openTestID?: string;
}

export function PlanActionRow({
  glyph, title, subtitle, actionLabel, onPress, busy, secondaryLabel, onSecondaryPress,
  onOpen, openAccessibilityLabel, openRef, openTestID,
}: ActionRowProps) {
  const head = (
    <>
      <View style={styles.glyph}>{glyph}</View>
      <View style={styles.headMain}>
        <ThemedText style={styles.title}>{title}</ThemedText>
        {subtitle ? <ThemedText style={styles.subtitle}>{subtitle}</ThemedText> : null}
      </View>
    </>
  );
  return (
    <View style={styles.row}>
      {onOpen ? (
        // No hitSlop: the head is a real box at the 44pt floor, and the row's `gap`
        // separates it from the action box below, which is also at the floor (C-5).
        <TouchableOpacity
          ref={openRef}
          testID={openTestID}
          style={[styles.head, styles.headDoor]}
          onPress={onOpen}
          activeOpacity={0.7}
          accessibilityRole="button"
          accessibilityLabel={openAccessibilityLabel ?? (subtitle ? `${title}, ${subtitle}` : title)}
        >
          {head}
          <ChevronRight size={18} color={theme.colorTextTertiary} strokeWidth={2} />
        </TouchableOpacity>
      ) : (
        <View style={styles.head}>{head}</View>
      )}
      <View style={styles.actions}>
        <TouchableOpacity
          style={styles.action}
          onPress={onPress}
          activeOpacity={0.7}
          disabled={busy}
          accessibilityRole="button"
          // A TRUE `disabled` claim (the control exists; its write is in flight), so
          // the label says why rather than leaving a screen reader with "dimmed" and
          // no reason (C-7).
          accessibilityLabel={busy ? `Saving — ${title}` : `${actionLabel} — ${title}`}
          accessibilityState={{ disabled: !!busy }}
        >
          <ThemedText style={styles.actionLabel}>{actionLabel}</ThemedText>
        </TouchableOpacity>
        {secondaryLabel && onSecondaryPress ? (
          <TouchableOpacity
            style={styles.action}
            onPress={onSecondaryPress}
            activeOpacity={0.7}
            disabled={busy}
            accessibilityRole="button"
            accessibilityLabel={busy ? `Saving — ${title}` : `${secondaryLabel} — ${title}`}
            accessibilityState={{ disabled: !!busy }}
          >
            <ThemedText style={styles.secondaryLabel}>{secondaryLabel}</ThemedText>
          </TouchableOpacity>
        ) : null}
      </View>
    </View>
  );
}

/** A row whose action is DONE — what the record now says, with no control. */
export function PlanSettledRow({ glyph, title, subtitle }: { glyph: ReactNode; title: string; subtitle?: string }) {
  // A plain View with `accessible`, NOT a `disabled` touchable: no control exists in
  // this state, and `disabled` is an accessibility CLAIM that one does (C-7).
  return (
    <View style={styles.row} accessible accessibilityLabel={subtitle ? `${title}, ${subtitle}` : title}>
      <View style={styles.head}>
        <View style={styles.glyph}>{glyph}</View>
        <View style={styles.headMain}>
          <ThemedText style={styles.title}>{title}</ThemedText>
          {subtitle ? <ThemedText style={styles.subtitle}>{subtitle}</ThemedText> : null}
        </View>
      </View>
    </View>
  );
}

/**
 * A row that OPENS something the record already holds: a document the vet sent (CUL-2767,
 * mock C1, "Texts · Nov 9 ›"). The whole row is the button, with the shipped chevron; it
 * draws no action box because it starts nothing. One sentence for VoiceOver: title, then date.
 */
export function PlanDoorRow({ glyph, title, subtitle, onPress, touchableRef, testID }: {
  glyph: ReactNode;
  title: string;
  subtitle?: string;
  onPress: () => void;
  /** The row's own node, so a host that opens a sheet from it can return focus to it. */
  touchableRef?: (node: HostInstance | null) => void;
  testID?: string;
}) {
  return (
    <TouchableOpacity
      ref={touchableRef}
      testID={testID}
      style={[styles.row, styles.doorRow]}
      onPress={onPress}
      activeOpacity={0.7}
      accessibilityRole="button"
      accessibilityLabel={subtitle ? `${title}, ${subtitle}` : title}
    >
      <View style={styles.head}>
        <View style={styles.glyph}>{glyph}</View>
        <View style={styles.headMain}>
          <ThemedText style={styles.title}>{title}</ThemedText>
          {subtitle ? <ThemedText style={styles.subtitle}>{subtitle}</ThemedText> : null}
        </View>
        <ChevronRight size={18} color={theme.colorTextTertiary} strokeWidth={2} />
      </View>
    </TouchableOpacity>
  );
}

// Two touchable siblings in `actions` need `gap >= facing hitSlop(a) + facing
// hitSlop(b)` (C-5). Neither carries any hitSlop — each is a real box at the 44pt
// floor — so the gap only has to separate two boxes that already meet the target.
const ACTION_GAP = theme.space2;

/** The glyph column's width plus its gap: where a row's content under the title starts. */
export const PLAN_GLYPH_INSET = 22 + theme.space2;

const styles = StyleSheet.create({
  row: {
    paddingVertical: 12,
    paddingHorizontal: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: theme.colorBorder,
    gap: theme.space2,
  },
  doorRow: {
    // The shipped row's padding already clears 44pt with one line; pinned so a short title
    // never shrinks the target (C-5).
    minHeight: theme.hitTarget,
  },
  head: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: theme.space2,
  },
  // A head that is a door is pinned to the floor so a one-line title never shrinks it (C-5).
  headDoor: { minHeight: theme.hitTarget },
  glyph: {
    width: 22,
    alignItems: 'center',
    // Nudged onto the title's cap height rather than its line box.
    paddingTop: 2,
  },
  headMain: {
    flex: 1,
    minWidth: 0,
  },
  title: {
    fontSize: theme.textMD,
    fontWeight: theme.weightMedium,
    color: theme.colorTextPrimary,
  },
  subtitle: {
    fontSize: theme.textXS,
    color: theme.colorTextSecondary,
    marginTop: 2,
  },
  chips: {
    // Clears the glyph column so the chips line up under the title, not the icon.
    marginLeft: PLAN_GLYPH_INSET,
  },
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    marginLeft: PLAN_GLYPH_INSET,
    columnGap: ACTION_GAP,
    rowGap: theme.space1,
    flexWrap: 'wrap',
  },
  action: {
    minHeight: 44,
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
  secondaryLabel: {
    fontSize: theme.textSM,
    color: theme.colorTextSecondary,
  },
});
