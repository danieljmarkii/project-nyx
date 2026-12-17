import React from 'react';
import type { StyleProp, ViewStyle } from 'react-native';
import { useVideoPlayer, VideoView } from 'expo-video';

// Links PR-13 (CUL-3222, spec §5.2): the one player for a phone clip, a file on this phone
// (`event_links.local_uri`), never a remote address: a clip plays in the exam room with no
// signal and no sign-in. Native controls and full screen, nothing drawn by us; the caption,
// Close and the ring-switch sound rule are PR-14's, which places it. No screen uses it yet.
export interface ClipPlayerProps {
  /** A `file://` path inside the clips folder. */
  uri: string;
  /** Spoken name: the clip's display name (lib/clipName.ts), from the caller. */
  accessibilityLabel: string;
  style?: StyleProp<ViewStyle>;
}

export function ClipPlayer({ uri, accessibilityLabel, style }: ClipPlayerProps): React.JSX.Element {
  const player = useVideoPlayer(uri, (p) => {
    p.loop = false;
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
