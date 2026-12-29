// What the profile's weight is, before Record says anything about it (CUL-3353).
//
// `pets.weight_kg` is a copy of the newest weigh-in as often as it is a number an owner typed, and
// it does not say which. "It isn't a weigh-in" is therefore only said once that is known. Said too
// early it takes a weight AFTER a loss for the one the pet started at.
//
// WHY THE SERVER IS ASKED. The number comes fresh from the server at every launch and the entries
// come later, so nothing this phone holds can vouch for it: another phone may have logged the
// weigh-in it copies. Asked after the number is on screen, the server's answer covers it whatever
// order things arrived in. No answer is "not known" (C-12), and the card then claims nothing.

import { COLD_START_HYDRATED_KEY } from './coldStart';
import { getDb, getWatermark } from './db';
import { supabase } from './supabase';

export type ProfileWeightIs =
  /** There is a weigh-in on this phone: the page has not read it yet. */
  | 'weighed'
  /** There may be weigh-ins that have not reached this phone. */
  | 'unread'
  /** A weigh-in's number, and that weigh-in was removed. */
  | 'removed'
  /** No weigh-in holds it: the owner typed it, or there is none. */
  | 'typed';

/** Half the last digit the column keeps (NUMERIC(5,2)). */
const SAME_KG = 0.005;
/** How long the card's place may wait on the server before it says the weigh-ins are not here. */
export const ASK_TIMEOUT_MS = 5_000;

/** Numbers the server has answered for, so a second look costs no request. Still true after: a
 *  weigh-in logged since moves the number, or is on this phone and answers first. */
const known = new Set<string>();
export function forgetProfileWeights(): void {
  known.clear();
}

async function askServer(petId: string, giveUp: AbortSignal): Promise<boolean | null> {
  // With no session the server answers "none" to everyone (RLS), which is not an answer.
  const { data: auth } = await supabase.auth.getSession();
  if (!auth.session) return null;
  const { data, error } = await supabase
    .from('events')
    .select('id')
    .eq('pet_id', petId)
    .eq('event_type', 'weight_check')
    .is('deleted_at', null)
    .limit(1)
    .abortSignal(giveUp);
  return error || !data ? null : data.length > 0;
}

/** Does the server hold a weigh-in for this pet? Null when it could not say in time: the clock
 *  covers the session too, which with no signal can spend long refreshing itself. */
async function serverHasWeighIn(petId: string): Promise<boolean | null> {
  const giveUp = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => {
      giveUp.abort();
      resolve(null);
    }, ASK_TIMEOUT_MS);
  });
  const asked = askServer(petId, giveUp.signal).catch((e: unknown) => {
    console.warn('[record] could not ask the server for weigh-ins:', e);
    return null;
  });
  try {
    return await Promise.race([asked, late]);
  } finally {
    clearTimeout(timer);
  }
}

export async function readProfileWeightIs(petId: string, kg: number | null, userId: string | null): Promise<ProfileWeightIs> {
  // The entries' own watermark, not `hasHydratedRecord`, which visits alone can satisfy. Read
  // before the weigh-ins, so entries that land between the two are found by the second.
  const [marker, events] = await Promise.all([getWatermark(COLD_START_HYDRATED_KEY), getWatermark('events')]);
  // Up to now: one dated ahead is in no view, so waiting for it would never end.
  const live = await getDb().getFirstAsync<{ found: number }>(
    `SELECT 1 AS found FROM events
      WHERE pet_id = ? AND event_type = 'weight_check' AND deleted_at IS NULL AND julianday(occurred_at) <= julianday(?) LIMIT 1`,
    [petId, new Date().toISOString()],
  );
  if (live) return 'weighed';
  if (events === null && (userId === null || marker !== userId)) return 'unread';
  if (kg === null || kg <= 0) return 'typed';
  const copy = await getDb().getFirstAsync<{ found: number }>(
    'SELECT 1 AS found FROM weight_checks WHERE pet_id = ? AND ABS(weight_kg - ?) < ? LIMIT 1',
    [petId, kg, SAME_KG],
  );
  if (copy) return 'removed';
  const key = `${userId}|${petId}|${kg}`;
  if (known.has(key)) return 'typed';
  if ((await serverHasWeighIn(petId)) !== false) return 'unread';
  known.add(key);
  return 'typed';
}
