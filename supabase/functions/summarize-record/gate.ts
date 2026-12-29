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
//   4. The cap, last, because `record_ai_usage` INCREMENTS: a refused caller spends nothing.
//      It fails closed: a summary is not care, so an unknowable count is no reason to spend.
//
// FREE (Principle 7): one cap for everyone, and no tier, entitlement or Premium input here.

import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { resolveAllowlistFlag } from '../_shared/flags.ts'
import type { Sex } from './words.ts'

export const RECORD_AI_FLAG = 'record_ai'
export const USAGE_KEY = 'record_summary'

// The wording of the ask a yes must have been given to. The same constant is in
// `constants/aiConsentCopy.ts`, beside the words themselves, and `lib/recordReading.test.ts` holds
// the two equal: they change in one commit. Ask reads under the same yes (`ask/index.ts`).
export const RECORD_READING_COPY_VERSION = '2026-12-30'

export interface Caps { daily: number; monthly: number }
// Per pet. A new one is due at most once a day (index.ts), so three leaves room for a draft that
// was refused and for a row an edit removed. `app_config.ai_caps.record_summary` moves it
// without a deploy; 0 turns it off for everyone.
export const CAPS: Caps = { daily: 3, monthly: 40 }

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

export function capDecision(result: { data: unknown; error: unknown } | null, caps: Caps): 'ok' | 'cap_reached' | 'cap_unknown' {
  if (!result || result.error) return 'cap_unknown'
  const row = (Array.isArray(result.data) ? result.data[0] : result.data) as { day_count?: unknown; month_count?: unknown } | null
  if (!row || typeof row.day_count !== 'number' || typeof row.month_count !== 'number') return 'cap_unknown'
  return row.day_count > caps.daily || row.month_count > caps.monthly ? 'cap_reached' : 'ok'
}

/** Through the caller's own client: the RPC reads the uid from the token (B-252). */
export async function recordUsage(user: SupabaseClient, petId: string, caps: Caps): Promise<'ok' | 'cap_reached' | 'cap_unknown'> {
  try {
    return capDecision(await user.rpc('record_ai_usage', { p_function: USAGE_KEY, p_scope_id: petId }), caps)
  } catch {
    return 'cap_unknown'
  }
}
