// The phone clip, playing in place (Links PR-14, CUL-3223; spec docs/nyx-links-requirements.md
// §5.2, criterion 1; mock round 5 §02 frame 5).
//
// A tap on a clip this phone holds opens this: full screen, the clip starting at once, with the
// native controls and nothing drawn over them. *Close* sits in its own strip above the video,
// worded as PhotoViewer words it, so it never fights the native controls for a tap. One caption
// under the video names the RECORD's pet (C-9, never the active pet), the log and its time, then
// the clip's display name (C6) and the day it was added, so the room knows what it is watching.
//
// It plays from the file on this phone, so it plays in airplane mode and signed in or not. The
// ring switch does not silence it: expo-video holds the `.playback` audio session on iOS.
//
// One RN `Modal`, presented only by hosts that are not themselves inside one (C-14): the record
// screen's section and the visit page's block. Closing unmounts the player, which stops it.

import { useContext } from 'react';
import { Modal, Pressable, StyleSheet, View } from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';

import { theme } from '../../constants/theme';
import { ThemedText } from '../ui/ThemedText';
import { ClipPlayer } from './ClipPlayer';

export interface ClipPlayerSheetProps {
  /** The clip's file on this phone, or null when nothing is playing (the sheet is closed). */
  uri: string | null;
  /** The display name, spoken for the video (§10). */
  name: string;
  caption: { line1: string; line2: string };
  onClose: () => void;
}

export function ClipPlayerSheet({ uri, name, caption, onClose }: ClipPlayerSheetProps) {
  // The context, not the hook: hosts render under the app's provider, tests may not (as LinkSheets).
  const insets = useContext(SafeAreaInsetsContext) ?? { top: 0, bottom: 0 };
  return (
    <Modal visible={uri !== null} animationType="fade" statusBarTranslucent onRequestClose={onClose}>
      <View style={[styles.viewer, { paddingTop: insets.top, paddingBottom: insets.bottom }]} accessibilityViewIsModal>
        <View style={styles.bar}>
          <Pressable
            style={styles.close}
            onPress={onClose}
            accessibilityRole="button"
            accessibilityLabel="Close"
            testID="clip-player-close"
          >
            <ThemedText style={styles.closeText}>✕  Close</ThemedText>
          </Pressable>
        </View>
        {uri ? (
          <ClipPlayer uri={uri} accessibilityLabel={name} style={styles.video} autoPlay />
        ) : null}
        <View style={styles.caption} accessible testID="clip-player-caption">
          <ThemedText style={styles.captionPrimary}>{caption.line1}</ThemedText>
          <ThemedText style={styles.captionSecondary}>{caption.line2}</ThemedText>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  viewer: {
    flex: 1,
    backgroundColor: theme.colorSurfaceDark,
  },
  bar: {
    flexDirection: 'row',
    minHeight: theme.hitTarget,
    alignItems: 'center',
  },
  close: {
    minHeight: theme.hitTarget,
    justifyContent: 'center',
    paddingHorizontal: theme.space2,
  },
  closeText: {
    fontSize: theme.textMD,
    color: theme.colorTextOnDark,
    fontWeight: theme.weightMedium,
  },
  video: {
    flex: 1,
    width: '100%',
  },
  caption: {
    paddingHorizontal: theme.space3,
    paddingVertical: theme.space2,
    gap: theme.space0_5,
  },
  captionPrimary: {
    fontSize: theme.textSM,
    color: theme.colorTextOnDark,
    fontWeight: theme.weightSemibold,
  },
  captionSecondary: {
    fontSize: theme.textSM,
    color: theme.colorTextOnDarkSubtle,
  },
});
