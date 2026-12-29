import AsyncStorage from '@react-native-async-storage/async-storage';
import type { OwnerNameMetadata } from './emailConfirm';

// A name corrected at sign up (CUL-3440). Signing up again before confirming ("Go back and
// edit your details") changes nothing on the server: GoTrue keeps the first metadata, because
// it cannot tell who is asking. So the corrected name waits on this phone, keyed to the user id
// GoTrue answered with, until `claimSignUpName` (lib/profile.ts) prefers it over the first one.
// It is a person's name at rest, so sign out wipes it (lib/session.ts).
export const TYPED_NAME_KEY = 'nyx.signUpTypedName';

export async function clearTypedName(): Promise<void> {
  await AsyncStorage.removeItem(TYPED_NAME_KEY);
}

/** Call after every sign up that must be confirmed. `kept` is the name the server answered with. */
export async function holdTypedName(
  userId: string,
  typed: OwnerNameMetadata,
  kept: OwnerNameMetadata | null,
): Promise<void> {
  const firstName = typed.firstName.trim();
  const lastName = typed.lastName.trim();
  try {
    if (firstName === (kept?.firstName ?? '') && lastName === (kept?.lastName ?? '')) {
      await clearTypedName();
    } else {
      await AsyncStorage.setItem(TYPED_NAME_KEY, JSON.stringify({ userId, firstName, lastName }));
    }
  } catch (e) {
    console.warn('[signup] corrected name not held:', e);
  }
}

/** The corrected name for this account (both parts blank when she removed it), or null. */
export async function readTypedName(userId: string): Promise<OwnerNameMetadata | null> {
  const raw = await AsyncStorage.getItem(TYPED_NAME_KEY);
  if (!raw) return null;
  try {
    const held = JSON.parse(raw) as Record<string, unknown>;
    if (held.userId !== userId || typeof held.firstName !== 'string' || typeof held.lastName !== 'string') return null;
    return { firstName: held.firstName, lastName: held.lastName };
  } catch {
    return null;
  }
}
