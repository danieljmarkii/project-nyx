import { StyleSheet, View } from 'react-native';
import { theme } from '../../constants/theme';
import { ThemedText } from '../ui/ThemedText';
import { FaceLine, type VisitFace } from './FaceLine';

// The one page's header, the same on every face (Correct the visit §4.5; mock round 2, A1
// and C2): the eyebrow says where the clock is, the title says whose visit, the sub-line
// says where and why, and the face line sits under it.
//
// ONE ELEMENT FOR VOICEOVER (frame F8): "Visited, Wednesday Sep 16. Nyx's vet visit. …".
// The face line is skipped by a screen reader, so `spoken` carries the face in words.

export interface VisitPageHeaderProps {
  face: VisitFace;
  /** The line over the title, as drawn: 'Visited · Wed, Sep 16', 'Today · 3:00 pm'. */
  eyebrow: string;
  /** The same in full for VoiceOver: 'Visited, Wednesday, Sep 16'. */
  spoken: string;
  /** The RECORD's pet (CUL-574, CV-02.7). */
  petName: string;
  /** Clinic · vet · reason, already joined; '' draws nothing. */
  subtitle: string;
  /**
   * False draws no face line: a recheck the owner may not have booked (CUL-2793) reads
   * *Not booked yet* in this header, and a line marking *Booked* under it would say both.
   */
  faceLine?: boolean;
}

export function VisitPageHeader({ face, eyebrow, spoken, petName, subtitle, faceLine = true }: VisitPageHeaderProps) {
  return (
    <>
      <View
        accessible
        accessibilityRole="header"
        accessibilityLabel={[spoken, `${petName}’s vet visit`, subtitle.split(' · ').join(', ')]
          .filter((s) => s.length > 0)
          .join('. ')}
        testID="visit-header"
      >
        <ThemedText style={styles.eyebrow}>{eyebrow}</ThemedText>
        {/* The record says whose it is, never the active pet (CUL-660). */}
        <ThemedText style={styles.pageTitle}>{petName}’s vet visit</ThemedText>
        {subtitle ? <ThemedText style={styles.pageSub}>{subtitle}</ThemedText> : null}
      </View>
      {faceLine ? <FaceLine face={face} /> : null}
    </>
  );
}

const styles = StyleSheet.create({
  eyebrow: {
    fontSize: theme.textXS,
    fontWeight: theme.weightMedium,
    lineHeight: theme.lineHeightXS,
    textTransform: 'uppercase',
    letterSpacing: theme.trackingWidest,
    color: theme.colorTextTertiary,
  },
  pageTitle: {
    fontSize: theme.textXL,
    fontWeight: theme.weightSemibold,
    lineHeight: theme.lineHeightXL,
    color: theme.colorTextPrimary,
    letterSpacing: theme.trackingTight,
    marginTop: theme.space0_5,
  },
  pageSub: {
    fontSize: theme.textSM,
    lineHeight: theme.lineHeightSM,
    color: theme.colorTextSecondary,
    marginTop: theme.spaceMicro,
  },
});
