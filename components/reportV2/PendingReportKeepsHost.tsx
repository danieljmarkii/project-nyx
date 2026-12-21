import { useLayoutEffect } from 'react';
import { Modal, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { PrimaryButton } from '../ui/PrimaryButton';
import { ThemedText } from '../ui/ThemedText';
import { theme } from '../../constants/theme';
import { useSheetCap } from '../../hooks/useLayoutClass';
import { usePendingReportKeeps, type KeepMissNoticeState } from '../../hooks/usePendingReportKeeps';
import { useKeepMissNoticeStore } from '../../store/keepMissNoticeStore';

// The "report copy wasn't saved" notice (CUL-2522), drawn by the app rather than the system so a
// sign-out can close it (CUL-2576). Mounted once in the root layout, beside the other hosts. The
// shape is the floating confirm card (ArchivePetSheet, multi-pet mock B4) with its one action: the
// notice asks nothing, it says what happened and OK dismisses it.
/** How long the notice still reads as up after it is closed: longer than its Modal's fade-out can
 *  last, so it reads as up until the card has left the screen. Android's fade is 200 ms scaled by
 *  the window animation scale (10x at most, a developer option: 2000 ms) and reports no end; iOS's
 *  cross-dissolve is about 300 ms. The rest covers the UI thread starting the fade late. Too long
 *  costs only a heads-up warned again next time (the loud way; adversarial pass 2). */
export const KEEP_MISS_FADE_OUT_MS = 2500;

export function PendingReportKeepsHost() {
  const { notice, dismiss } = usePendingReportKeeps();
  // Whether it is up, for a screen whose foot it covers (CUL-3281: the trial heads-up is never
  // spent under it). A layout effect, so it is recorded in the commit that shows the Modal. It
  // goes down only once the Modal's fade-out has ended: the card still covers the foot while it
  // fades (adversarial pass 1, the loud way).
  const up = notice !== null;
  useLayoutEffect(() => {
    if (up) {
      useKeepMissNoticeStore.getState().setUp(true);
      return undefined;
    }
    const lowered = setTimeout(() => useKeepMissNoticeStore.getState().setUp(false), KEEP_MISS_FADE_OUT_MS);
    return () => clearTimeout(lowered);
  }, [up]);
  useLayoutEffect(() => () => useKeepMissNoticeStore.getState().setUp(false), []);
  return <KeepMissSheet notice={notice} onDismiss={dismiss} />;
}

export function KeepMissSheet({ notice, onDismiss }: { notice: KeepMissNoticeState | null; onDismiss: () => void }) {
  const sheetCap = useSheetCap(theme.space2);
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={notice !== null} transparent animationType="fade" onRequestClose={onDismiss}>
      <View style={styles.backdrop}>
        {/* No tap-away: the rows go only on OK, so a stray tap never clears an unread notice. */}
        <View style={styles.scrim} />
        <View
          style={[styles.card, { marginBottom: insets.bottom + theme.space2 }, sheetCap]}
          accessibilityViewIsModal
        >
          <ThemedText style={styles.title} accessibilityRole="header">{notice?.title ?? ''}</ThemedText>
          <ThemedText style={styles.body}>{notice?.body ?? ''}</ThemedText>
          <PrimaryButton label="OK" onPress={onDismiss} style={styles.okBtn} />
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  scrim: {
    ...StyleSheet.absoluteFill,
    backgroundColor: theme.colorScrim,
  },
  card: {
    marginHorizontal: theme.space2,
    backgroundColor: theme.colorSurface,
    borderRadius: theme.radiusLarge,
    paddingTop: theme.space3,
    paddingHorizontal: theme.space2,
    paddingBottom: theme.space2,
    alignItems: 'center',
  },
  title: {
    fontSize: theme.textLG,
    fontWeight: theme.weightSemibold,
    color: theme.colorTextPrimary,
    textAlign: 'center',
  },
  body: {
    fontSize: theme.textSM,
    color: theme.colorTextSecondary,
    lineHeight: theme.lineHeightBody,
    textAlign: 'center',
    marginTop: theme.space1,
  },
  okBtn: {
    alignSelf: 'stretch',
    marginTop: theme.space2,
  },
});
