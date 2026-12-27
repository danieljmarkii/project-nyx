import AsyncStorage from '@react-native-async-storage/async-storage';
import { toLocalDayKey } from './utils';

// The opening's rules (CUL-3360): which version a launch plays, and the three things the
// phone remembers for it. The pictures are `components/motion/openingMotion.ts`; where the
// launch stands is `store/openingStore.ts`.

/** `long` the first fresh start of the day, `short` the others, `still` under Reduce Motion.
 *  `none`: the launch picture gives way to the screen, with no film. */
export type Opening = 'long' | 'short' | 'still' | 'none';

/** The long one plays from 6am up to, and not at, 10pm, by the phone's own clock. */
export const LONG_FROM_HOUR = 6;
export const LONG_UNTIL_HOUR = 22;
/** How long the finished logo may wait for Home before the night folds onto whatever is there. */
export const HOLD_CEILING_MS = 4000;
/** How long the photo may keep the logo up once the Signal has answered. Short, because Home
 *  has warnings the opening cannot hear of (a "worth a call" row in Today, a day that would
 *  not load), and none of them may wait for a picture (CUL-3389). */
export const PHOTO_WAIT_MS = 400;
/** How long the launch picture waits for the session decision, so the first picture already
 *  knows where it is going. The picture does not change while it waits. */
export const DECIDE_WITHIN_MS = 300;
/** How long the welcome screen has to say where its logo is, before the fade stands in. Long
 *  on purpose: it answers as soon as it is laid out, and a busy launch can hold that answer
 *  back past a third of a second while the picture, which does not move, is all there is. */
export const MEASURE_WITHIN_MS = 1000;
/** How long past its length a stretch of film may run before the film stops waiting to hear
 *  that it ended, and goes on without. */
export const STALL_MS = 1000;
/** The launch picture stands this long once the film is under it. */
export const FIRST_PICTURE_MS = 48;
/** The launch picture's own fade, when no film plays. */
export const PICTURE_FADE_MS = 240;
/** How long the root waits for what the phone remembers, before it opens without it. */
export const OPENING_READ_MS = 400;

export interface OpeningFacts {
  /** The switch, as this phone last knew it. */
  enabled: boolean;
  /** The owner's setting. */
  wanted: boolean;
  reducedMotion: boolean;
  /** The app was opened by a notification, a widget or a link of any kind. */
  sentBy: 'icon' | 'link' | 'notification';
  /** A password reset is under way. */
  resetting: boolean;
  now: Date;
  /** The local day the long one last played; null for never, undefined when the read is
   *  late or failed. */
  lastLongDay: string | null | undefined;
}

export function openingFor(facts: OpeningFacts): Opening {
  if (!facts.enabled || !facts.wanted || facts.resetting || facts.sentBy !== 'icon') return 'none';
  if (facts.reducedMotion) return 'still';
  const hour = facts.now.getHours();
  const daytime = hour >= LONG_FROM_HOUR && hour < LONG_UNTIL_HOUR;
  if (!daytime || facts.lastLongDay === undefined) return 'short';
  return facts.lastLongDay === toLocalDayKey(facts.now) ? 'short' : 'long';
}

/** The development launcher opens every development build with a link of its own; that link
 *  is the build being loaded, not somebody sending the owner anywhere. */
const DEV_LAUNCHER = 'expo-development-client';

export function sentByOf(link: string | null, notification: unknown): OpeningFacts['sentBy'] {
  if (notification) return 'notification';
  return link && !link.includes(DEV_LAUNCHER) ? 'link' : 'icon';
}

// ─── What the phone remembers ───────────────────────────────────────────────────────────
//
// THE SWITCH IS REMEMBERED because the account's own answer (`opening_film`, an `app_config`
// allowlist key) comes back after the first frame has gone. A change reaches the next launch.
//
// NOT WIPED AT SIGN OUT, unlike the beta opt-ins: none of the three names a pet or an
// account, the setting is about this phone, and a signed out launch has only this to read.
// The next account to sign in writes its own answer over the switch.

export const OPENING_KEYS = {
  enabled: 'culprit.opening.enabled.v1',
  wanted: 'culprit.opening.wanted.v1',
  lastLongDay: 'culprit.opening.lastLongDay.v1',
} as const;

export interface OpeningMemory {
  enabled: boolean;
  wanted: boolean;
  lastLongDay: string | null | undefined;
}

const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/;

/** Every failure is the quieter one: no switch or no setting read is no film, and no day
 *  read is the short one. */
export async function readOpeningMemory(): Promise<OpeningMemory> {
  const [enabled, wanted, day] = await Promise.allSettled([
    AsyncStorage.getItem(OPENING_KEYS.enabled),
    AsyncStorage.getItem(OPENING_KEYS.wanted),
    AsyncStorage.getItem(OPENING_KEYS.lastLongDay),
  ]);
  const lastLongDay = day.status === 'rejected' ? undefined : day.value;
  return {
    enabled: enabled.status === 'fulfilled' && enabled.value === '1',
    wanted: wanted.status === 'fulfilled' && wanted.value !== '0',
    lastLongDay: typeof lastLongDay === 'string' && !DAY_KEY.test(lastLongDay) ? undefined : lastLongDay,
  };
}

/** Best effort: a write that fails costs one launch its right version, nothing else. */
export async function writeOpeningMemory(key: keyof typeof OPENING_KEYS, value: string): Promise<void> {
  try {
    await AsyncStorage.setItem(OPENING_KEYS[key], value);
  } catch (e) {
    console.warn(`[opening] could not remember ${key}:`, e);
  }
}
