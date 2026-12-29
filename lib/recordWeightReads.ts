// What the profile's weight is, before Record says anything about it (CUL-3353).
//
// `pets.weight_kg` is a copy of the newest weigh-in as often as it is a number an owner typed, and
// it does not say which. "It isn't a weigh-in" is therefore only said once the phone has been
// asked. Said too early it takes a weight AFTER a loss for the one the pet started at: on a new
// phone whose weigh-ins are still to arrive, and for the moment between a save and the re-read.

import { COLD_START_HYDRATED_KEY } from './coldStart';
import { getDb, getWatermark } from './db';

export type ProfileWeightIs =
  /** There is a weigh-in on this phone: the page has not read it yet. */
  | 'weighed'
  /** This phone has never finished reading the account's entries: nothing is known (C-12). */
  | 'unread'
  /** A weigh-in's number, and that weigh-in was removed. */
  | 'removed'
  /** No weigh-in holds it: the owner typed it, or there is none. */
  | 'typed';

/** Half the last digit the column keeps (NUMERIC(5,2)). */
const SAME_KG = 0.005;

export async function readProfileWeightIs(petId: string, kg: number | null, userId: string | null): Promise<ProfileWeightIs> {
  // Up to now: one dated ahead is in no view, so waiting for it would never end.
  const live = await getDb().getFirstAsync<{ found: number }>(
    `SELECT 1 AS found FROM events
      WHERE pet_id = ? AND event_type = 'weight_check' AND deleted_at IS NULL AND julianday(occurred_at) <= julianday(?) LIMIT 1`,
    [petId, new Date().toISOString()],
  );
  if (live) return 'weighed';
  // The entries' own watermark, not `hasHydratedRecord`, which visits alone can satisfy.
  const [marker, events] = await Promise.all([getWatermark(COLD_START_HYDRATED_KEY), getWatermark('events')]);
  if (events === null && (userId === null || marker !== userId)) return 'unread';
  if (kg === null) return 'typed';
  const copy = await getDb().getFirstAsync<{ found: number }>(
    'SELECT 1 AS found FROM weight_checks WHERE pet_id = ? AND ABS(weight_kg - ?) < ? LIMIT 1',
    [petId, kg, SAME_KG],
  );
  return copy ? 'removed' : 'typed';
}
