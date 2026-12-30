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
//      (`monthSpent`, CUL-3564). Every ask the day allowed counts, a refused draft included.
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

type Result = { data: unknown; error: unknown } | null
type Verdict = 'ok' | 'cap_reached' | 'cap_unknown'

const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0
const DAY = /^\d{4}-\d{2}-\d{2}$/
/** The most rows one pet can have in one month: one per UTC day (031's primary key). */
const MONTH_ROWS = 31

/** The day's and the month's raw counts, as the increment answered them. */
function countsOf(result: Result): { day: number; month: number } | null {
  if (!result || result.error) return null
  const row = (Array.isArray(result.data) ? result.data[0] : result.data) as { day_count?: unknown; month_count?: unknown } | null
  return row && isCount(row.day_count) && isCount(row.month_count) ? { day: row.day_count, month: row.month_count } : null
}

/**
 * The month's asks that the daily limit let through: each day counts for no more than the limit.
 *
 * THE MONTH IS THE NEWEST ROW'S. The increment has just written that row, so its day is the one the
 * database counted on; this function's clock can name another month around midnight UTC.
 *
 * TODAY COUNTS AT `counted.day`, this ask's own place in the day, not at its row: asks that landed
 * since are in the row, and each of several at once would otherwise lose the month's last slot.
 *
 * `counted.month` IS THE COMPLETENESS CHECK: rows that add up to less than the counter's own total are
 * not the whole month, and a short month would read as room to spend. An ask landing in the next
 * month between the two reads falls short the same way, and refuses this one once.
 */
export function monthSpent(result: Result, counted: { day: number; month: number }, daily: number): number | null {
  if (!result || result.error || !Array.isArray(result.data) || result.data.length === 0) return null
  const rows = result.data as ({ day?: unknown; count?: unknown } | null)[]
  const days: { day: string; count: number }[] = []
  for (const r of rows) {
    if (!r || typeof r.day !== 'string' || !DAY.test(r.day) || !isCount(r.count)) return null
    days.push({ day: r.day, count: r.count })
  }
  const today = days.reduce((a, d) => (d.day > a ? d.day : a), '')
  const inMonth = days.filter((d) => d.day.slice(0, 7) === today.slice(0, 7))
  if (inMonth.reduce((n, d) => n + d.count, 0) < counted.month) return null
  // A limit of 2.5 lets two through.
  return inMonth.reduce((n, d) => n + Math.min(d.day === today ? counted.day : d.count, Math.floor(daily)), 0)
}

/**
 * Through the caller's own client, never the service role: the RPC reads the uid from the token
 * (B-252), and `ai_usage_read_own` (031) gives the read that uid's rows alone. The rows are read
 * AFTER the increment, so today's ask is in the sum.
 */
export async function recordUsage(user: SupabaseClient, petId: string, caps: Caps): Promise<Verdict> {
  try {
    const counts = countsOf(await user.rpc('record_ai_usage', { p_function: USAGE_KEY, p_scope_id: petId }))
    if (!counts) return 'cap_unknown'
    if (counts.day > caps.daily) return 'cap_reached'
    // The days can only take from the raw total, so within the limit it already answers, and a
    // read that fails cannot refuse an ask it had no say in.
    if (counts.month <= caps.monthly) return 'ok'
    const rows = await user.from('ai_usage').select('day, count')
      .eq('function', USAGE_KEY).eq('scope_id', petId)
      .order('day', { ascending: false }).limit(MONTH_ROWS)
    const spent = monthSpent(rows, counts, caps.daily)
    if (spent === null) return 'cap_unknown'
    return spent > caps.monthly ? 'cap_reached' : 'ok'
  } catch {
    return 'cap_unknown'
  }
}
