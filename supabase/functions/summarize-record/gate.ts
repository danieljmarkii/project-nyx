// summarize-record: the gate (CUL-3338; spec §6.2, §6.4; §9 criterion 19).
//
// THE ORDER IS THE CONTRACT (pinned by index.test.ts and _shared/aiConsent.guard.test.ts):
//   1. Permission: `readRecordReadingConsent` (_shared/aiConsent.ts), both yeses, the second
//      under today's wording, for the uid `auth.getUser()` verified. Nothing of the owner's is
//      read before it.
//   2. The flag `record_ai`, for the same uid, failing CLOSED on a missing or malformed row.
//   3. Ownership: the pet is this caller's. Every later read runs through the service role, so
//      this is the one check that keeps one account out of another's record (137's header names
//      it as the function's job). A missing pet and another account's are the same answer.
//   4. The cap, last, because `record_ai_usage` INCREMENTS: a caller refused by 1 to 3 spends
//      nothing. An ask the DAILY limit refuses is counted on its day and not in the month
//      (`_shared/usageMonth.ts`, CUL-3564). Every ask the day allowed counts, a refused draft included.
//      It fails closed: a summary is not care, so an unknowable count is no reason to spend.
//
// FREE (Principle 7): one cap for everyone, and no tier, entitlement or Premium input here.

import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { resolveAllowlistFlag } from '../_shared/flags.ts'
import { countsOf, withMonthSpent } from '../_shared/usageMonth.ts'
import type { Sex } from './words.ts'

export const RECORD_AI_FLAG = 'record_ai'
export const USAGE_KEY = 'record_summary'

// The wording of the ask a yes must have been given to. The same constant is in
// `constants/aiConsentCopy.ts`, beside the words themselves, and `lib/recordReading.test.ts` holds
// the two equal: they change in one commit. Ask reads under the same yes (`ask/index.ts`).
export const RECORD_READING_COPY_VERSION = '2026-12-30.2'

export interface Caps { daily: number; monthly: number }
// Per pet. A new one is due at most once a day (index.ts), so three leaves room for a draft that
// was refused and for a row an edit removed. 93 a month is three a day for 31 days (PM,
// 2026-12-30), so with the month counted as below it never refuses an ask the day allowed.
// `app_config.ai_caps.record_summary` moves either without a deploy; a daily 0 turns it off for
// everyone. Raise the monthly with the daily, to 31 times it: a past day counts at the limit in
// force now, so a daily raised alone charges the month for asks the old limit refused.
export const CAPS: Caps = { daily: 3, monthly: 93 }

export interface Config { flagOn: boolean; caps: Caps }

export function resolveConfig(result: { data: unknown; error: unknown } | null, uid: string): Config {
  const rows = result && !result.error && Array.isArray(result.data) ? (result.data as { key?: unknown; value?: unknown }[]) : null
  if (!rows) return { flagOn: false, caps: CAPS }
  const byKey = new Map(rows.map((r) => [r?.key, r?.value]))
  const all = byKey.get('ai_caps')
  const mine = all && typeof all === 'object' ? (all as Record<string, unknown>)[USAGE_KEY] : undefined
  const e = mine && typeof mine === 'object' ? (mine as Record<string, unknown>) : {}
  const pick = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : d)
  return { flagOn: resolveAllowlistFlag(byKey.get(RECORD_AI_FLAG), uid, false), caps: { daily: pick(e.daily, CAPS.daily), monthly: pick(e.monthly, CAPS.monthly) } }
}

export async function readConfig(admin: SupabaseClient, uid: string): Promise<Config> {
  try {
    return resolveConfig(await admin.from('app_config').select('key, value').in('key', [RECORD_AI_FLAG, 'ai_caps']), uid)
  } catch {
    return resolveConfig(null, uid)
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export interface Owned { petId: string; uid: string; petName: string | null; sex: Sex }

export async function readOwnership(admin: SupabaseClient, uid: string, petId: unknown): Promise<Owned | 'not_found'> {
  if (typeof petId !== 'string' || !UUID.test(petId)) return 'not_found'
  try {
    const { data, error } = await admin.from('pets').select('id, user_id, name, sex').eq('id', petId).eq('user_id', uid).maybeSingle()
    const p = data as { id?: unknown; user_id?: unknown; name?: unknown; sex?: unknown } | null
    if (error || !p || p.user_id !== uid || typeof p.id !== 'string') return 'not_found'
    return { petId: p.id, uid, petName: typeof p.name === 'string' ? p.name : null, sex: p.sex === 'male' || p.sex === 'female' ? p.sex : 'unknown' }
  } catch {
    return 'not_found'
  }
}

type Verdict = 'ok' | 'cap_reached' | 'cap_unknown'

/**
 * Through the caller's own client, never the service role: the RPC reads the uid from the token
 * (B-252), and `ai_usage_read_own` (031) gives the read that uid's rows alone.
 */
export async function recordUsage(user: SupabaseClient, petId: string, caps: Caps): Promise<Verdict> {
  try {
    const raw = countsOf(await user.rpc('record_ai_usage', { p_function: USAGE_KEY, p_scope_id: petId }))
    // `true` keeps the reading this cap shipped with (CUL-3564): an ask landing just after midnight
    // UTC can cost this one its place. CUL-3580 fixed that for the other limits and left this as it was.
    const counts = raw && await withMonthSpent(user, USAGE_KEY, petId, raw, caps, true)
    if (!counts) return 'cap_unknown'
    return counts.dayCount > caps.daily || counts.monthCount > caps.monthly ? 'cap_reached' : 'ok'
  } catch {
    return 'cap_unknown'
  }
}
