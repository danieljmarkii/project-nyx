// A note AI wrote about one week of the chart (CUL-3339; docs/nyx-record-requirements.md §6; the
// mock's `.nt`): opened by a tap on its mark, over the top of the entries, and closed by the X or
// by going to another week. The chart draws the mark (`RecordChart.tsx`).
//
// ALL OF IT IS ALWAYS IN REACH, the line about cause above all: where the entries are shorter than
// the note it rises over the chart, and past that its sentence scrolls with that line still under it.
import { useEffect, useRef, useState } from 'react';
import { ScrollView, StyleSheet, TouchableOpacity, View, type ScrollViewInstance } from 'react-native';
import { X } from 'lucide-react-native';
import { WRITTEN_BY_AI } from '../../constants/aiConsentCopy';
import { shadows, theme } from '../../constants/theme';
import { announceAfterFloor } from '../../lib/floorSpeech';
import { recordDay } from '../../lib/recordDates';
import { textOf, type Drawn } from '../../lib/recordSummary';
import { useRecordSummaryStore } from '../../store/recordSummaryStore';
import { ThemedText } from '../ui/ThemedText';
import { SummaryText } from './SummaryText';

interface Props {
  petId: string;
  note: Drawn['notes'][number];
  /** The day it was written. */
  asOfDay: string;
  today: string;
  /** Laid over the entries under a pinned chart. False on a page that scrolls as one: there it
   *  stands under the chart, since the list's own rows would be drawn over it. */
  over: boolean;
  onClose: () => void;
}

export function ChartNote({ petId, note, asOfDay, today, over, onClose }: Props) {
  const spoken = [note.title, textOf(note.body), note.caveat].filter(Boolean).join('. ');
  // It opens away from the chart, where VoiceOver's focus stays.
  useEffect(() => announceAfterFloor(spoken), [spoken]);
  const room = useRecordSummaryStore((s) => (s.room === null || !over ? null : s.room - FOOT));
  const sentence = useRef<ScrollViewInstance>(null);
  const [chart, setChart] = useState<number | null>(null);
  const [tall, setTall] = useState<number | null>(null);
  const rise = room === null || tall === null ? 0 : Math.max(0, tall - room);
  const most = room === null || chart === null ? undefined : room + chart;
  return (
    <View style={over ? styles.place : styles.under} pointerEvents="box-none" onLayout={(e) => setChart(e.nativeEvent.layout.height)} testID="record-chart-note-place">
      <View
        style={over ? [styles.card, styles.hung, { maxHeight: most, transform: [{ translateY: -rise }] }, tall === null && styles.unmeasured] : styles.card}
        onLayout={(e) => setTall(e.nativeEvent.layout.height)}
        testID="record-chart-note"
      >
        <ScrollView ref={sentence} style={styles.sentence} onLayout={() => sentence.current?.flashScrollIndicators()} bounces={false} persistentScrollbar>
          <ThemedText style={styles.title} accessibilityRole="header">{note.title}</ThemedText>
          <SummaryText petId={petId} line={note.body} size="note" />
        </ScrollView>
        {note.caveat !== null ? <ThemedText style={styles.small}>{note.caveat}</ThemedText> : null}
        <ThemedText style={styles.small}>{`${WRITTEN_BY_AI} ${recordDay(asOfDay, today) ?? asOfDay}`}</ThemedText>
        <TouchableOpacity style={styles.close} onPress={onClose} activeOpacity={0.7} accessibilityRole="button" accessibilityLabel="Close" testID="record-chart-note-close">
          <X size={20} color={theme.colorTextTertiary} strokeWidth={1.75} />
        </TouchableOpacity>
      </View>
    </View>
  );
}

/** Kept clear under it. */
const FOOT = theme.space1;

const styles = StyleSheet.create({
  // Over the chart, so its height is the most the note can rise.
  place: { position: 'absolute', left: theme.space1_5, right: theme.space1_5, top: 0, bottom: 0, zIndex: 1 },
  // It lies over the entries, which do not move.
  hung: { position: 'absolute', left: 0, right: 0, top: '100%' },
  under: { marginHorizontal: theme.space1_5, marginBottom: theme.space1 },
  card: { ...shadows.lg, paddingTop: theme.space1_5, paddingHorizontal: theme.space2, paddingBottom: theme.space1_5, borderRadius: theme.radiusMedium, backgroundColor: theme.colorSurface },
  unmeasured: { opacity: 0 },
  sentence: { flexGrow: 0, flexShrink: 1 },
  title: { marginRight: theme.hitTarget, marginBottom: theme.space0_5, fontFamily: theme.fontDisplay, fontSize: theme.textLG, lineHeight: theme.lineHeightLG, color: theme.colorTextPrimary },
  small: { marginTop: theme.space1, fontSize: theme.textSM, lineHeight: theme.lineHeightSMLoose, color: theme.colorTextTertiary },
  close: { position: 'absolute', right: 0, top: 0, width: theme.hitTarget, height: theme.hitTarget, alignItems: 'center', justifyContent: 'center' },
});
