import { requireOptionalNativeModule } from 'expo-modules-core';

// Links spec C3: the clips folder stays out of the iPhone backup. iOS only; null where the
// native module is absent (Android, Expo Go, a binary built before this module), and the
// caller decides what an absent module means (lib/phoneClips.ts refuses the copy).
interface ClipBackupNative {
  excludeFromBackup(path: string): boolean;
  isExcludedFromBackup(path: string): boolean;
}

export const ClipBackup: ClipBackupNative | null =
  requireOptionalNativeModule<ClipBackupNative>('ClipBackup');
