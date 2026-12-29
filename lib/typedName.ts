import AsyncStorage from '@react-native-async-storage/async-storage';
import type { OwnerNameMetadata } from './emailConfirm';

// The name as she last typed it at sign up, by email (CUL-3440). Signing up again before
// confirming ("Go back and edit your details") changes nothing on the server: GoTrue keeps the
// first metadata, because it cannot tell who is asking, and inside the resend limit it only
// answers with an error. So sign up holds what she typed BEFORE it asks, and `claimSignUpName`
// (lib/profile.ts) prefers it over the server's copy and drops it.
//
// By email, so one phone can hold two sign ups, and a name is only ever read for its own
// account. It is a person's name at rest: signing out wipes it (lib/session.ts).
export const TYPED_NAMES_KEY = 'nyx.signUpTypedNames';

const keyOf = (email: string): string => email.trim().toLowerCase();

async function readAll(): Promise<Record<string, unknown>> {
  const raw = await AsyncStorage.getItem(TYPED_NAMES_KEY);
  if (!raw) return {};
  try {
    const all: unknown = JSON.parse(raw);
    return all && typeof all === 'object' ? (all as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export async function clearTypedNames(): Promise<void> {
  await AsyncStorage.removeItem(TYPED_NAMES_KEY);
}

/** Never throws: a name that could not be held must not stop a sign up. */
export async function holdTypedName(email: string, typed: OwnerNameMetadata): Promise<void> {
  try {
    const all = await readAll();
    all[keyOf(email)] = { firstName: typed.firstName.trim(), lastName: typed.lastName.trim() };
    await AsyncStorage.setItem(TYPED_NAMES_KEY, JSON.stringify(all));
  } catch (e) {
    console.warn('[signup] typed name not held:', e);
  }
}

/** What she last typed for this email (both parts blank when she left it out), or null. */
export async function readTypedName(email: string | undefined): Promise<OwnerNameMetadata | null> {
  if (!email) return null;
  const held = (await readAll())[keyOf(email)] as Record<string, unknown> | undefined;
  if (typeof held?.firstName !== 'string' || typeof held.lastName !== 'string') return null;
  return { firstName: held.firstName, lastName: held.lastName };
}

export async function dropTypedName(email: string | undefined): Promise<void> {
  if (!email) return;
  const all = await readAll();
  if (!(keyOf(email) in all)) return;
  delete all[keyOf(email)];
  await AsyncStorage.setItem(TYPED_NAMES_KEY, JSON.stringify(all));
}
