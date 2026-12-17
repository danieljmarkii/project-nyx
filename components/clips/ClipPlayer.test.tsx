// Links PR-13: the player is handed the clip's local file, never a remote address, and keeps
// the native controls (spec §5.2). The playback itself is the dev build's check.
import React from 'react';
import { render } from '@testing-library/react-native';

const mockUseVideoPlayer = jest.fn((_source: string, setup?: (p: { loop: boolean }) => void) => {
  const player = { loop: true };
  setup?.(player);
  return player;
});
jest.mock('expo-video', () => {
  const { View } = jest.requireActual<typeof import('react-native')>('react-native');
  return {
    useVideoPlayer: (source: string, setup?: (p: { loop: boolean }) => void) => mockUseVideoPlayer(source, setup),
    VideoView: (props: Record<string, unknown>) => <View testID="video" {...props} />,
  };
});

import { ClipPlayer } from './ClipPlayer';

it('plays the local file with native controls, full screen allowed, no loop', () => {
  const uri = 'file:///document/clips/8ba2548d-25b7-4761-9f93-1720ca5a73ad.mp4';
  const { getByTestId } = render(<ClipPlayer uri={uri} accessibilityLabel="Video" />);
  expect(mockUseVideoPlayer).toHaveBeenCalledWith(uri, expect.any(Function));
  expect(mockUseVideoPlayer.mock.results[0].value).toEqual({ loop: false });
  const view = getByTestId('video');
  expect(view.props.nativeControls).toBe(true);
  expect(view.props.fullscreenOptions).toEqual({ enable: true });
  expect(view.props.accessibilityLabel).toBe('Video');
});
