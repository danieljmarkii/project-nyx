// A note AI wrote about one week of the chart (CUL-3339; docs/nyx-record-requirements.md §6; the
// mock's `.nt`): opened by a tap on its mark, over the top of the entries, and closed by the X or
// by going to another week. The chart draws the mark (`RecordChart.tsx`).
import { useEffect } from 'react';
import { StyleSheet, TouchableOpacity, View } from 'react-native';
import { X } from 'lucide-react-native';
import { WRITTEN_BY_AI } from '../../constants/aiConsentCopy';
import { shadows, theme } from '../../constants/theme';
import { announceAfterFloor } from '../../lib/floorSpeech';
import { recordDay } from '../../lib/recordDates';
import { textOf, type Drawn } from '../../lib/recordSummary';
import { ThemedText } from '../ui/ThemedText';
import { SummaryText } from './SummaryText';

interface Props {
  petId: string;
  note: Drawn['notes'][number];
  /** The day it was written. */
  asOfDay: string;
  today: string;
  onClose: () => void;
}

export function ChartNote({ petId, note, asOfDay, today, onClose }: Props) {
  const spoken = [note.title, textOf(note.body), note.caveat].filter(Boolean).join('. ');
  // It opens away from the chart, where VoiceOver's focus stays.
  useEffect(() => announceAfterFloor(spoken), [spoken]);
  return (
    <View style={styles.place} pointerEvents="box-none">
      <View style={styles.card} testID="record-chart-note">
        <ThemedText style={styles.title} accessibilityRole="header">{note.title}</ThemedText>
        <SummaryText petId={petId} line={note.body} size="note" />
        {note.caveat !== null ? <ThemedText style={styles.small}>{note.caveat}</ThemedText> : null}
        <ThemedText style={styles.small}>{`${WRITTEN_BY_AI} ${recordDay(asOfDay, today) ?? asOfDay}`}</ThemedText>
        <TouchableOpacity style={styles.close} onPress={onClose} activeOpacity={0.7} accessibilityRole="button" accessibilityLabel="Close" testID="record-chart-note-close">
          <X size={20} color={theme.colorTextTertiary} strokeWidth={1.75} />
        </TouchableOpacity>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  // No height of its own: it lies over the entries, which do not move.
  place: { position: 'absolute', left: theme.space1_5, right: theme.space1_5, top: '100%', zIndex: 1 },
  card: { ...shadows.lg, paddingTop: theme.space1_5, paddingHorizontal: theme.space2, paddingBottom: theme.space1_5, borderRadius: theme.radiusMedium, backgroundColor: theme.colorSurface },
  title: { marginRight: theme.hitTarget, marginBottom: theme.space0_5, fontFamily: theme.fontDisplay, fontSize: theme.textLG, lineHeight: theme.lineHeightLG, color: theme.colorTextPrimary },
  small: { marginTop: theme.space1, fontSize: theme.textSM, lineHeight: theme.lineHeightSMLoose, color: theme.colorTextTertiary },
  close: { position: 'absolute', right: 0, top: 0, width: theme.hitTarget, height: theme.hitTarget, alignItems: 'center', justifyContent: 'center' },
});
