// Which weigh-ins this phone knows of, before Record says there are none (CUL-3353, CUL-3452).
//
// WHY THE SERVER IS ASKED. Another phone may have logged a weigh-in this one has not pulled, so with
// no weight on the profile "No weigh-ins yet" is only said once the server has said so too. It is
// asked each time and its answer is never kept. With no answer the weigh-ins may be on their way,
// and the card says that: a phone behind another must not call a weighed pet one never weighed.
//
// With a weight on the profile it is not asked: the card then says where the number is from and
// never that there are no weigh-ins (ruled A on CUL-3452).

import { COLD_START_HYDRATED_KEY } from './coldStart';
import { getDb, getWatermark } from './db';
import { supabase } from './supabase';

export type WeighInsHere =
  /** There is a weigh-in on this phone: the page has not read it yet. */
  | 'weighed'
  /** There may be weigh-ins that have not reached this phone. */
  | 'unread'
  /** None up to now on this phone. With no weight on the profile, none on the server either. */
  | 'none';

/** How long the card's place may wait on the server before it says the weigh-ins are not here. */
export const ASK_TIMEOUT_MS = 5_000;

/** Enough to see past any the owner has removed on this phone. */
const ASK_ROWS = 50;

async function askServer(petId: string, now: string, giveUp: AbortSignal): Promise<boolean | null> {
  // With no session the server answers "none" to everyone (RLS), which is not an answer.
  const { data: auth } = await supabase.auth.getSession();
  if (!auth.session) return null;
  // Removed ones too: which of them this phone knows were removed is sorted out below.
  const { data, error } = await supabase
    .from('events')
    .select('id')
    .eq('pet_id', petId)
    .eq('event_type', 'weight_check')
    .lte('occurred_at', now)
    .limit(ASK_ROWS)
    .abortSignal(giveUp);
  if (error || !data) {
    console.warn('[record] could not ask the server for weigh-ins:', error);
    return null;
  }
  // The caller found none live here, so one this phone holds is one it knows was removed.
  for (const { id } of data) {
    const here = await getDb().getFirstAsync<{ found: number }>('SELECT 1 AS found FROM events WHERE id = ? AND deleted_at IS NOT NULL', [id]);
    if (!here) return true;
  }
  return false;
}

/** Does the server hold a weigh-in this phone does not? Null when it could not say in time: the clock
 *  covers the session too, which with no signal can spend long refreshing itself. */
async function serverHasMore(petId: string, now: string): Promise<boolean | null> {
  const giveUp = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => {
      console.warn('[record] the server did not say in time whether there are weigh-ins');
      giveUp.abort();
      resolve(null);
    }, ASK_TIMEOUT_MS);
  });
  const asked = askServer(petId, now, giveUp.signal).catch((e: unknown) => {
    console.warn('[record] could not ask the server for weigh-ins:', e);
    return null;
  });
  try {
    return await Promise.race([asked, late]);
  } finally {
    clearTimeout(timer);
  }
}

export async function readWeighInsHere(petId: string, profileKg: number | null, userId: string | null): Promise<WeighInsHere> {
  // The entries' own watermark, not `hasHydratedRecord`, which visits alone can satisfy. Read
  // before the weigh-ins, so entries that land between the two are found by the second.
  const [marker, events] = await Promise.all([getWatermark(COLD_START_HYDRATED_KEY), getWatermark('events')]);
  // Up to now: one dated ahead is in no view, so waiting for it would never end.
  const now = new Date().toISOString();
  const live = await getDb().getFirstAsync<{ found: number }>(
    `SELECT 1 AS found FROM events
      WHERE pet_id = ? AND event_type = 'weight_check' AND deleted_at IS NULL AND julianday(occurred_at) <= julianday(?) LIMIT 1`,
    [petId, now],
  );
  if (live) return 'weighed';
  if (events === null && (userId === null || marker !== userId)) return 'unread';
  if (profileKg !== null && profileKg > 0) return 'none';
  return (await serverHasMore(petId, now)) === false ? 'none' : 'unread';
}
