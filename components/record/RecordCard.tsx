// One card's frame on Record (CUL-3330; docs/nyx-record-requirements.md §2.5), and the counted
// line two of them draw. A card with a screen behind it is one button that says all of it; a card
// without one is plain, so nothing looks tappable that is not.
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { ChevronRight } from 'lucide-react-native';
import { shadows, theme } from '../../constants/theme';
import { formatCount } from '../../lib/historyDays';
import { ThemedText } from '../ui/ThemedText';

/** What the frame takes from a card's width: a drawing inside it is this much narrower. */
export const CARD_INSET = theme.space2 * 2;

interface Door {
  onPress: () => void;
  /** Everything the card says, as one sentence after another. */
  label: string;
  hint: string;
}

export function RecordCard({ title, door, testID, children }: { title: string; door?: Door; testID: string; children: ReactNode }) {
  const head = (
    <View style={styles.head}>
      <ThemedText style={styles.title} accessibilityRole={door ? undefined : 'header'}>{title}</ThemedText>
      {door ? <ChevronRight size={16} color={theme.colorTextDisabled} strokeWidth={2} /> : null}
    </View>
  );
  if (!door) {
    return <View style={styles.card} testID={testID}>{head}{children}</View>;
  }
  return (
    <Pressable
      onPress={door.onPress}
      accessibilityRole="button"
      accessibilityLabel={`${title}. ${door.label}`}
      accessibilityHint={door.hint}
      style={({ pressed }) => [styles.card, pressed && styles.pressed]}
      testID={testID}
    >
      {head}
      {children}
    </Pressable>
  );
}

export function CardNote({ children }: { children: string }) {
  return <ThemedText style={styles.note}>{children}</ThemedText>;
}

/** A name, a bar as long as its share of the longest, and its count. */
export function CountedLine({ label, tag, count, most, color }: { label: string; tag?: string; count: number; most: number; color: string }) {
  return (
    <View style={styles.line} accessible accessibilityLabel={`${label}${tag ? `, ${tag}` : ''}, ${formatCount(count)}`}>
      <ThemedText style={styles.lineLabel}>
        {label}
        {tag ? <ThemedText style={styles.lineTag}>{` · ${tag}`}</ThemedText> : null}
      </ThemedText>
      <View style={styles.track}>
        <View style={[styles.bar, { width: Math.max(BAR_MIN, (count / Math.max(1, most)) * BAR_W), backgroundColor: color }]} />
      </View>
      <ThemedText style={styles.count}>{formatCount(count)}</ThemedText>
    </View>
  );
}

const BAR_W = 70;
const BAR_MIN = 3;
const BAR_H = 10;

const styles = StyleSheet.create({
  card: { ...shadows.card, flexGrow: 1, minHeight: theme.hitTarget, padding: theme.space2, gap: theme.space0_75, borderRadius: theme.radiusMedium, backgroundColor: theme.colorSurface },
  pressed: { backgroundColor: theme.colorSurfaceSubtle },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: theme.space1 },
  title: { flexShrink: 1, fontSize: theme.textSM, lineHeight: theme.lineHeightSM, fontWeight: theme.weightMedium, color: theme.colorTextTertiary },
  note: { fontSize: theme.textSM, lineHeight: theme.lineHeightSM, color: theme.colorTextSecondary },
  line: { flexDirection: 'row', alignItems: 'center', gap: theme.space1, minHeight: theme.space4 },
  lineLabel: { flex: 1, fontSize: theme.textSM, lineHeight: theme.lineHeightSM, color: theme.colorTextSecondary },
  lineTag: { fontWeight: theme.weightRegular, color: theme.colorTextTertiary },
  track: { width: BAR_W },
  bar: { height: BAR_H, borderRadius: BAR_MIN },
  count: { minWidth: theme.space3, textAlign: 'right', fontSize: theme.textSM, lineHeight: theme.lineHeightSM, fontWeight: theme.weightSemibold, color: theme.colorTextPrimary, fontVariant: ['tabular-nums'] },
});
