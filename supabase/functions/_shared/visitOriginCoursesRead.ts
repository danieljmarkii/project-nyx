// Supabase Edge Functions shared module: the dose read behind the S4 split (Visit summary
// PR-15, CUL-3036). The rule and its reasons are visitOriginCourses.ts (pure); this file is the
// one query, kept apart so that file imports nothing remote.

import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { fetchAll } from './pull.ts'
import { doseCreditOf } from './visitOriginCourses.ts'

interface DoseCreditRow {
  id: string
  medication_id: string | null
  adherence: string | null
}

/**
 * The ids of `courseIds` with a dose logged (see the header), or null when the read did not
 * answer in full. No ids, no read. Called only while the key is on, so a flag-off run makes
 * no extra query. The caller's client: RLS on medication_administrations scopes it to the
 * owner, as every other read in the engine.
 */
export async function readCourseDoseCredit(
  client: SupabaseClient,
  petId: string,
  courseIds: readonly string[],
): Promise<Set<string> | null> {
  if (courseIds.length === 0) return new Set()
  try {
    const pull = await fetchAll<DoseCreditRow>('medication_administrations', (r) => r.id, (from, to) =>
      client
        .from('medication_administrations')
        // The embed names its FK (CUL-1099): two FKs reach events from this table.
        .select('id, medication_id, adherence, events!medication_administrations_event_id_fkey!inner(deleted_at)', { count: 'exact' })
        .eq('pet_id', petId)
        .in('medication_id', [...courseIds])
        .is('events.deleted_at', null)
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .range(from, to))
    if (!pull.complete) return null
    return doseCreditOf(pull.rows)
  } catch {
    return null
  }
}
