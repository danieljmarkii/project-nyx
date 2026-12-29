// Over the entries behind one number in the written summary (CUL-3339; the mock's `.sbar`): what
// they are, and the way back to everything. It stands where a search's pills do.
import { StyleSheet, TouchableOpacity, View } from 'react-native';
import { colorRoles, theme } from '../../constants/theme';
import { ALL_TIME } from '../../lib/historyWindows';
import type { RecordPageData } from '../../lib/recordPageReads';
import { ALL_TYPES, useHistoryScopeStore, type HistoryFilter } from '../../store/historyScopeStore';
import { ThemedText } from '../ui/ThemedText';

export function SourceBar({ filter, data }: { filter: Extract<HistoryFilter, { kind: 'entries' }>; data: RecordPageData }) {
  // One was removed since the tap: the count in the label is no longer what is below it.
  const here = new Set(data.facts.population.map((r) => r.id));
  const label = filter.ids.every((id) => here.has(id)) ? filter.label : 'The entries behind it';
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
