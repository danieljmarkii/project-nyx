import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { theme } from '../../constants/theme';
import { ThemedText } from '../ui/ThemedText';

// Where the clock is on the one page (Correct the visit §4.5; mock round 2, A1).
//
// AN INDICATOR, NEVER A CONTROL. The face is picked by the clock (Booked until the day,
// Today on it, Visited once a visit row exists), so there is nothing to choose: plain text
// in eyebrow weight, the current face in primary ink, no track, no pill, no responder. A
// row of three words shaped like a segmented control would promise a switch that the
// record, not the owner, makes.
//
// SKIPPED BY VOICEOVER (frame F8): the header above it already says which face this is, so
// reading three words of which two are not the case is noise. And it leaves at the two
// largest text sizes (frame F6), where the eyebrow says "Visited" and the row would cost a
// line of the first screenful the plan is meant to be in.

export type VisitFace = 'booked' | 'today' | 'visited';

export const VISIT_FACES: ReadonlyArray<{ face: VisitFace; label: string }> = [
  { face: 'booked', label: 'Booked' },
  { face: 'today', label: 'Today' },
  { face: 'visited', label: 'Visited' },
];

/** iOS's AX3 content size as React Native reports it. Above it (AX4, AX5) the line hides. */
export const FACE_LINE_MAX_FONT_SCALE = 2.643;

export function faceLineShows(fontScale: number): boolean {
  return !(fontScale > FACE_LINE_MAX_FONT_SCALE);
}

export function FaceLine({ face }: { face: VisitFace }) {
  const { fontScale } = useWindowDimensions();
  if (!faceLineShows(fontScale)) return null;
  return (
    <View
      style={styles.row}
      testID="face-line"
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {VISIT_FACES.map((f) => (
        <ThemedText key={f.face} style={[styles.word, f.face === face && styles.current]} testID={`face-${f.face}`}>
          {f.label}
        </ThemedText>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    columnGap: theme.space2,
    marginTop: theme.space1_5,
  },
  word: {
    fontSize: theme.textXS,
    fontWeight: theme.weightMedium,
    lineHeight: theme.lineHeightXS,
    letterSpacing: theme.trackingWidest,
    textTransform: 'uppercase',
    color: theme.colorTextTertiary,
  },
  current: {
    color: theme.colorTextPrimary,
  },
});
