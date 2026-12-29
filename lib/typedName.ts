import AsyncStorage from '@react-native-async-storage/async-storage';
import type { OwnerNameMetadata } from './emailConfirm';

// The name as she last typed it at sign up, by email (CUL-3440). Signing up again before
// confirming ("Go back and edit your details") changes nothing on the server: GoTrue keeps the
// first metadata, because it cannot tell who is asking, and inside the resend limit it only
// answers with an error. So sign up holds what she typed BEFORE it asks, and `claimSignUpName`
// (lib/profile.ts) prefers it over the server's copy and drops it.
//
// By email, so one phone can hold two sign ups, and a name is only ever read for its own
// account. Sign out does NOT wipe it: a name still here is one no session has claimed yet, so a
// housemate signing out, or leaving a reset form, would lose it and the first spelling would
// print. It is a person's name at rest, so it lasts `KEEP_MS` at most and no screen shows it.
export const TYPED_NAMES_KEY = 'nyx.signUpTypedNames';

const KEEP_MS = 30 * 24 * 60 * 60 * 1000;

const keyOf = (email: string): string => email.trim().toLowerCase();

type Held = OwnerNameMetadata & { at: number };

function isHeld(v: unknown): v is Held {
  const h = v as Partial<Held> | null;
  return typeof h?.firstName === 'string' && typeof h.lastName === 'string' && typeof h.at === 'number';
}

// Reads what is held, and removes from the phone what has outlived `KEEP_MS`.
async function readAll(): Promise<Record<string, Held>> {
  const raw = await AsyncStorage.getItem(TYPED_NAMES_KEY);
  if (!raw) return {};
  let all: Record<string, unknown> = {};
  try {
    all = Object(JSON.parse(raw)) as Record<string, unknown>;
  } catch {
    // Unreadable: nothing to keep.
  }
  const kept: Record<string, Held> = {};
  for (const [email, held] of Object.entries(all)) {
    if (isHeld(held) && Date.now() - held.at < KEEP_MS) kept[email] = held;
  }
  if (Object.keys(kept).length !== Object.keys(all).length) await writeAll(kept);
  return kept;
}

async function writeAll(all: Record<string, Held>): Promise<void> {
  if (Object.keys(all).length === 0) await AsyncStorage.removeItem(TYPED_NAMES_KEY);
  else await AsyncStorage.setItem(TYPED_NAMES_KEY, JSON.stringify(all));
}

/** Never throws: a name that could not be held must not stop a sign up. */
export async function holdTypedName(email: string, typed: OwnerNameMetadata): Promise<void> {
  try {
    const all = await readAll();
    all[keyOf(email)] = { firstName: typed.firstName.trim(), lastName: typed.lastName.trim(), at: Date.now() };
    await writeAll(all);
  } catch (e) {
    console.warn('[signup] typed name not held:', e);
  }
}

/** What she last typed for this email (both parts blank when she left it out), or null. */
export async function readTypedName(email: string | undefined): Promise<OwnerNameMetadata | null> {
  if (!email) return null;
  const held = (await readAll())[keyOf(email)];
  return held ? { firstName: held.firstName, lastName: held.lastName } : null;
}

export async function dropTypedName(email: string | undefined): Promise<void> {
  if (!email) return;
  const all = await readAll();
  if (!(keyOf(email) in all)) return;
  delete all[keyOf(email)];
  await writeAll(all);
}
