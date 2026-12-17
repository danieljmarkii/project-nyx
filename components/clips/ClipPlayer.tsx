import React from 'react';
import type { StyleProp, ViewStyle } from 'react-native';
import { useVideoPlayer, VideoView } from 'expo-video';

// Links PR-13 (CUL-3222, spec §5.2): the one player for a phone clip, a file on this phone
// (`event_links.local_uri`), never a remote address: a clip plays in the exam room with no
// signal and no sign-in. Native controls and full screen, nothing drawn by us. PR-14 places it
// in `ClipPlayerSheet` (the caption and Close) and starts it on open (`autoPlay`). The sound
// plays with the ring switch on silent because expo-video holds the `.playback` audio session
// on iOS whenever a player is outputting sound; the device check confirms it (criterion 1).
export interface ClipPlayerProps {
  /** A `file://` path inside the clips folder. */
  uri: string;
  /** Spoken name: the clip's display name (lib/clipName.ts), from the caller. */
  accessibilityLabel: string;
  style?: StyleProp<ViewStyle>;
  /** Start playing as soon as the file loads (PR-14: a tap on the card plays it). */
  autoPlay?: boolean;
}

export function ClipPlayer({ uri, accessibilityLabel, style, autoPlay = false }: ClipPlayerProps): React.JSX.Element {
  const player = useVideoPlayer(uri, (p) => {
    p.loop = false;
    if (autoPlay) p.play();
  });
  return (
    <VideoView
      player={player}
      nativeControls
      fullscreenOptions={{ enable: true }}
      contentFit="contain"
      accessibilityLabel={accessibilityLabel}
      style={style}
    />
  );
}
