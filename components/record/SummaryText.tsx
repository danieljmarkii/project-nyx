// Words AI wrote, with every number a button (CUL-3339; docs/nyx-record-requirements.md §6.3).
//
// LAID OUT AS WORDS, not as one Text: a run inside a Text can hold no target of its own, and each
// number owes 44pt (§7). A line and the gap under it leave a target's reach inside its neighbours'
// leading, so where two numbers stand one above the other neither covers the other's letters.
//
// VOICEOVER hears the words whole first, then each number as a button (the mock's order), so the
// single words are hidden from it.
import { Pressable, StyleSheet, View } from 'react-native';
import { colorRoles, theme } from '../../constants/theme';
import { ALL_TIME } from '../../lib/historyWindows';
import { cellsOf, textOf, type DrawnSeg } from '../../lib/recordSummary';
import { verticalSlopTo } from '../../lib/tapTarget';
import { useHistoryScopeStore } from '../../store/historyScopeStore';
import { ThemedText } from '../ui/ThemedText';

/** Show exactly the entries behind a number, in the page's own list and chart. */
function openEntries(petId: string, { ids, label }: NonNullable<DrawnSeg['opens']>): void {
  useHistoryScopeStore.getState().applyDoor(petId, { filter: { kind: 'entries', ids, label }, window: ALL_TIME });
}

interface Props {
  petId: string;
  line: readonly DrawnSeg[];
  /** The summary's own size, or the smaller one of a note on the chart. */
  size: 'summary' | 'note';
}

const NBSP = '\u00A0';

export function SummaryText({ petId, line, size }: Props) {
  const type = size === 'summary' ? styles.summary : styles.note;
  return (
    <View>
      <View style={StyleSheet.absoluteFill} pointerEvents="none" accessible accessibilityRole="text" accessibilityLabel={textOf(line)} testID="ai-words" />
      <View style={styles.words}>
        {cellsOf(line).map((cell) => (
          <View key={cell.key} style={styles.cell}>
            {cell.pieces.map((piece, i) => {
              const { opens } = piece;
              return opens === undefined ? (
                <ThemedText key={i} accessible={false} importantForAccessibility="no" style={type}>{piece.t}</ThemedText>
              ) : (
                <Pressable
                  key={i}
                  onPress={() => openEntries(petId, opens)}
                  hitSlop={NUMBER_SLOP}
                  style={styles.number}
                  accessibilityRole="button"
                  accessibilityLabel={piece.t}
                  accessibilityHint="Shows the entries behind it"
                  testID="ai-number"
                >
                  <ThemedText style={[type, styles.numberText]}>{piece.t}</ThemedText>
                </Pressable>
              );
            })}
            <ThemedText accessible={false} importantForAccessibility="no" style={type}>{NBSP}</ThemedText>
          </View>
        ))}
      </View>
    </View>
  );
}

/** Both sizes sit on the one line height, so one reach serves both. */
const NUMBER_SLOP = verticalSlopTo(theme.hitTarget, theme.lineHeightXL);

const styles = StyleSheet.create({
  words: { flexDirection: 'row', flexWrap: 'wrap', rowGap: theme.space0_5 },
  cell: { flexDirection: 'row', maxWidth: '100%' },
  number: { flexShrink: 1, minHeight: theme.lineHeightXL },
  summary: { fontFamily: theme.fontDisplay, fontSize: theme.textXL, lineHeight: theme.lineHeightXL, color: theme.colorTextPrimary },
  note: { fontFamily: theme.fontDisplay, fontSize: theme.textLG, lineHeight: theme.lineHeightXL, color: theme.colorTextSecondary },
  numberText: { color: colorRoles.action.onLight, textDecorationLine: 'underline' },
});
