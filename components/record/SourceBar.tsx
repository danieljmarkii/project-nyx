// Over the entries behind one number in the written summary (CUL-3339; the mock's `.sbar`): what
// they are, and the way back to everything. It stands where a search's pills do.
import { useEffect } from 'react';
import { StyleSheet, TouchableOpacity, View } from 'react-native';
import { colorRoles, theme } from '../../constants/theme';
import { recheckSummary, useWrittenByAi } from '../../hooks/useRecordSummary';
import { ALL_TIME } from '../../lib/historyWindows';
import type { RecordPageData } from '../../lib/recordPageReads';
import { ALL_TYPES, useHistoryScopeStore, type HistoryFilter } from '../../store/historyScopeStore';
import { ThemedText } from '../ui/ThemedText';

export function SourceBar({ filter, data }: { filter: Extract<HistoryFilter, { kind: 'entries' }>; data: RecordPageData }) {
  // An entry can change while its bar is up (a meal not finished, now marked refused), and then the
  // label is no longer what is below. It is said only while the number it names still stands.
  useEffect(() => void recheckSummary(data.petId), [data]);
  const drawn = useWrittenByAi(data.petId);
  const stands = drawn !== null && [...drawn.summary, ...drawn.more, ...drawn.notes.map((n) => n.body)].flat().some((s) => s.opens?.label === filter.label && s.opens.ids.join() === filter.ids.join());
  const label = stands ? filter.label : 'The entries behind that number';
  return (
    <View style={styles.bar} testID="record-source-bar">
      <ThemedText style={styles.label} accessibilityRole="header">{label}</ThemedText>
      <TouchableOpacity
        style={styles.clear}
        onPress={() => {
          const scope = useHistoryScopeStore.getState();
          scope.setFilter(data.petId, ALL_TYPES);
          scope.setWindow(data.petId, ALL_TIME);
          scope.closeSearch(data.petId);
        }}
        activeOpacity={0.7}
        accessibilityRole="button"
        testID="record-source-clear"
      >
        <ThemedText style={styles.clearText}>Show everything</ThemedText>
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.space1,
    minHeight: theme.hitTarget,
    marginHorizontal: theme.space2,
    marginBottom: theme.space1,
    paddingLeft: theme.space1_5,
    borderRadius: theme.radiusSmall,
    backgroundColor: theme.colorSurfaceSubtle,
  },
  label: { flex: 1, minWidth: 0, paddingVertical: theme.space1, fontSize: theme.textSM, lineHeight: theme.lineHeightSM, color: theme.colorTextPrimary },
  clear: { minHeight: theme.hitTarget, justifyContent: 'center', paddingHorizontal: theme.space1_5 },
  clearText: { fontSize: theme.textSM, fontWeight: theme.weightSemibold, color: colorRoles.action.onLight },
});
