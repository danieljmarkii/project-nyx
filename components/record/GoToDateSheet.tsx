// Go to a date (CUL-3328; docs/nyx-record-requirements.md §2.3): today, the last two visits, the
// trial, then every month, each with this view's own count over its own days. `jumpListOf` cuts
// the rows and words the counts; this file draws them.
//
// Noticed prints no number, here as everywhere.
import { ScrollView, StyleSheet, TouchableOpacity, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { theme } from '../../constants/theme';
import { jumpListOf, type JumpRow } from '../../lib/recordChapters';
import type { RecordPageData } from '../../lib/recordPageReads';
import type { RecordView } from '../../lib/recordViews';
import { RisingSheet } from '../motion/RisingSheet';
import { STACK_FONT_SCALE } from '../ui/IdentityRow';
import { SectionLabel } from '../ui/SectionLabel';
import { ThemedText } from '../ui/ThemedText';

interface Props {
  visible: boolean;
  data: RecordPageData;
  view: RecordView;
  onClose: () => void;
  /** A day the record holds. */
  onPick: (day: string) => void;
}

export function GoToDateSheet({ visible, data, view, onClose, onPick }: Props) {
  return (
    <RisingSheet
      visible={visible}
      onRequestClose={onClose}
      onScrimPress={onClose}
      style={styles.sheet}
      testID="record-dates"
    >
      <View style={styles.grabber} />
      <ThemedText style={styles.title} accessibilityRole="header">Go to</ThemedText>
      <Rows data={data} view={view} onPick={onPick} />
    </RisingSheet>
  );
}

/** Its own component, so the counts are worked out only while the sheet is up. */
function Rows({ data, view, onPick }: Pick<Props, 'data' | 'view' | 'onPick'>) {
  const insets = useSafeAreaInsets();
  const stacked = useWindowDimensions().fontScale >= STACK_FONT_SCALE;
  const rows = jumpListOf(data.facts, data.chapterInput, view, data.views, data.today);
  const months = rows.findIndex((r) => r.kind === 'month');
  const draw = (row: JumpRow) => (
    <TouchableOpacity
      key={`${row.kind}:${row.day}`}
      onPress={() => onPick(row.day)}
      activeOpacity={0.7}
      accessibilityRole="button"
      accessibilityLabel={[row.label, row.detail, row.count].filter((part) => part !== null).join(', ')}
      style={[styles.row, stacked && styles.rowStacked]}
      testID={`record-date-${row.kind}-${row.day}`}
    >
      <View style={stacked ? null : styles.half}>
        <ThemedText style={styles.label}>{row.label}</ThemedText>
        {row.detail !== null ? <ThemedText style={styles.small}>{row.detail}</ThemedText> : null}
      </View>
      {row.count !== null ? <ThemedText style={[styles.small, !stacked && styles.count]}>{row.count}</ThemedText> : null}
    </TouchableOpacity>
  );
  return (
    <ScrollView style={styles.rows} contentContainerStyle={{ paddingBottom: insets.bottom + theme.space1 }} bounces={false}>
      {rows.slice(0, months === -1 ? rows.length : months).map(draw)}
      {months !== -1 ? (
        <>
          <SectionLabel label="Months" header style={styles.months} />
          {rows.slice(months).map(draw)}
        </>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  sheet: {
    maxHeight: '75%',
    paddingTop: theme.space1,
    paddingHorizontal: theme.space3,
    borderTopLeftRadius: theme.radiusLarge,
    borderTopRightRadius: theme.radiusLarge,
    backgroundColor: theme.colorSurface,
  },
  grabber: {
    width: 36,
    height: 4,
    marginBottom: theme.space1_5,
    alignSelf: 'center',
    borderRadius: theme.radiusFull,
    backgroundColor: theme.colorBorderStrong,
  },
  title: { marginBottom: theme.space1, fontSize: theme.textLG, lineHeight: theme.lineHeightLG, fontWeight: theme.weightSemibold, color: theme.colorTextPrimary },
  rows: { flexGrow: 0 },
  months: { marginTop: theme.space2, marginBottom: theme.spaceMicro },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    columnGap: theme.space1_5,
    rowGap: theme.spaceMicro,
    minHeight: theme.space6,
    paddingVertical: theme.space1,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: theme.colorBorder,
  },
  rowStacked: { flexDirection: 'column', alignItems: 'flex-start', justifyContent: 'center' },
  half: { flex: 1 },
  label: { fontSize: theme.textMD, color: theme.colorTextPrimary },
  small: { fontSize: theme.textSM, lineHeight: theme.lineHeightSM, color: theme.colorTextTertiary },
  count: { flex: 1, textAlign: 'right' },
});
