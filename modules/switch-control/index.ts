import { Platform } from 'react-native';
import { requireOptionalNativeModule, type EventSubscription } from 'expo-modules-core';

// CUL-3215: iOS Switch Control with VoiceOver off has no React Native signal, so an Undo toast
// gave that owner 5 s. This reads `UIAccessibility.isSwitchControlRunning` and its change notice.
// iOS only: on Android and the web it is never even looked up (Android's Switch Access already
// shows itself as an accessibility service). Null where the native module is absent (Expo Go, a
// binary built before this module), and the caller reads null as "off", today's toast.
export interface SwitchControlNative {
  isRunning(): Promise<boolean>;
  addListener(eventName: 'onChange', listener: (event: { running: boolean }) => void): EventSubscription;
}

export const SwitchControl: SwitchControlNative | null =
  Platform.OS === 'ios' ? requireOptionalNativeModule<SwitchControlNative>('SwitchControl') : null;
