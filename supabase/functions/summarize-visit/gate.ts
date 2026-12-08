// summarize-visit: the gate (CUL-3024; spec §7.1, §7.2 steps 1 and 2, §8, §9).
//
// THE ORDER IS THE CONTRACT (pinned by gate.test.ts and index.test.ts):
//   0. The flag `visit_summary`, resolved against the JWT-verified uid, failing CLOSED on a
//      missing, malformed or unreadable row (an allowlist, the PM's account only until
//      PR-10). Read with the config in one query; it reads nothing of the owner's.
//   1. Ownership: the visit, its pet, the pet's owner = the caller, the visit not deleted.
//      One uniform `not_found` for a missing visit, another account's visit and a deleted
//      one, decided BEFORE permission and the cap (§7.2 step 1). This read selects ids
//      only: no note, question or file is read before permission (§7.1).
//   2. Permission: BOTH `ai_boundary` (the shipped AI permission, the gate, D10) and
//      `visit_summary` (migration 129, asked once at first use) must read
//      `granted === true`, the second under the current copy. A missing row, a no, a
//      failed read, or a yes to older words is a no. Whose answer: the caller's own; a pet
//      has one owner today (115), so the owner's answer and the caller's are the same
//      (CUL-552 binding rule 3 names the household rule for when B-292 lands).
//   3. Entitlement (§8, R9): `app_config.visit_summary_entitled`. Missing = free for
//      everyone (the launch state); a value is an allowlist flag (`false` closes it to
//      all but its list). A failed config read refuses. Distinct reason `not_entitled`.
//   4. The cap, last, because `record_ai_usage` INCREMENTS: a refused caller never spends
//      a count. Through the caller's own client (the RPC derives the uid, B-252), scoped
//      to the pet, and FAILING CLOSED (§7.2 step 2; privacy brief §J.1 row 4): an
//      unknowable count is not a reason to send a clinic's paperwork.
// Every reason is a code; the client draws its state. Nothing here logs a value.

import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { AI_CONSENT_SCOPE } from '../_shared/aiConsent.ts'
import { resolveAllowlistFlag } from '../_shared/flags.ts'

export const VISIT_SUMMARY_FLAG = 'visit_summary'
export const VISIT_SUMMARY_SCOPE = 'visit_summary'
export const VISIT_SUMMARY_ENTITLEMENT = 'visit_summary_entitled'
export const VISIT_SUMMARY_FUNCTION_KEY = 'visit_summary'
// The permission copy a yes must have been given against. PR-06 adds the client constant
// that ships with the ask; the two change in one commit. A yes under other words is not a
// yes to these; a no under any words is still a no.
export const VISIT_SUMMARY_COPY_VERSION = '2026-12-08'

export interface Caps { daily: number; monthly: number }
// Per pet, the same for everyone (R9: free at launch). The PM's go on CUL-3024's plan,
// 2026-12-08. An update counts like a first summary (§4.3). Tunable through
// app_config.ai_caps.visit_summary without a deploy; 0 turns it off for everyone.
export const VISIT_SUMMARY_CAPS: Caps = { daily: 5, monthly: 20 }

export type Refusal =
  | 'flag_off'
  | 'not_found'
  | 'consent_needed'
  | 'not_entitled'
  | 'cap_reached'
  | 'cap_unknown'

export interface Config { flagOn: boolean; entitled: boolean | null; caps: Caps }

/** Step 0 and the inputs to 3 and 4, pure over what the one config read returned. */
export function resolveConfig(result: { data: unknown; error: unknown } | null, uid: string): Config {
  const rows = result && !result.error && Array.isArray(result.data)
    ? (result.data as { key?: unknown; value?: unknown }[])
    : null
  if (!rows) return { flagOn: false, entitled: null, caps: VISIT_SUMMARY_CAPS }
  const byKey = new Map(rows.map((r) => [r?.key, r?.value]))
  const entitledRaw = byKey.get(VISIT_SUMMARY_ENTITLEMENT)
  return {
    flagOn: resolveAllowlistFlag(byKey.get(VISIT_SUMMARY_FLAG), uid, false),
    entitled: entitledRaw === undefined ? true : resolveAllowlistFlag(entitledRaw, uid, false),
    caps: resolveCaps(byKey.get('ai_caps')),
  }
}

export function resolveCaps(aiCaps: unknown): Caps {
  const entry = aiCaps && typeof aiCaps === 'object'
    ? (aiCaps as Record<string, unknown>)[VISIT_SUMMARY_FUNCTION_KEY]
    : undefined
  const e = entry && typeof entry === 'object' ? (entry as Record<string, unknown>) : {}
  const pick = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : d)
  return { daily: pick(e.daily, VISIT_SUMMARY_CAPS.daily), monthly: pick(e.monthly, VISIT_SUMMARY_CAPS.monthly) }
}

/** Step 2, pure. `granted === true` and nothing looser; one row per scope or it is unknown. */
export function consentGranted(result: { data: unknown; error: unknown } | null): boolean {
  if (!result || result.error || !Array.isArray(result.data)) return false
  const rows = result.data as { scope?: unknown; granted?: unknown; copy_version?: unknown }[]
  const yes = (scope: string, copy: string | null) => {
    const m = rows.filter((r) => r && r.scope === scope)
    if (m.length !== 1 || m[0].granted !== true) return false
    return copy === null || m[0].copy_version === copy
  }
  return yes(AI_CONSENT_SCOPE, null) && yes(VISIT_SUMMARY_SCOPE, VISIT_SUMMARY_COPY_VERSION)
}

/** Step 4, pure over the RPC's POST-increment counters. Null counts are unknown: refused. */
export function capDecision(
  result: { data: unknown; error: unknown } | null,
  caps: Caps,
): 'ok' | 'cap_reached' | 'cap_unknown' {
  if (!result || result.error) return 'cap_unknown'
  const row = (Array.isArray(result.data) ? result.data[0] : result.data) as { day_count?: unknown; month_count?: unknown } | null
  if (!row || typeof row.day_count !== 'number' || typeof row.month_count !== 'number') return 'cap_unknown'
  // record_ai_usage increments, then returns: the cap-th call is allowed, the next is not.
  if (row.day_count > caps.daily || row.month_count > caps.monthly) return 'cap_reached'
  return 'ok'
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export interface Owned { visitId: string; petId: string; petName: string }

/**
 * Step 1. Two id-only reads through the service role: the visit (id, pet, deleted) and
 * its pet (id, owner, name). Never throws; every miss is the same `not_found`.
 */
export async function readOwnership(
  admin: SupabaseClient,
  uid: string,
  visitId: unknown,
): Promise<Owned | 'not_found'> {
  if (typeof visitId !== 'string' || !UUID.test(visitId)) return 'not_found'
  try {
    // visit-read: anyContact — the one visit the owner tapped, by id, whatever its channel: a call's notes are summarized too
    const v = await admin.from('vet_visits').select('id, pet_id, deleted_at').eq('id', visitId).is('deleted_at', null).maybeSingle()
    const visit = v.data as { id?: string; pet_id?: string; deleted_at?: string | null } | null
    if (v.error || !visit || visit.deleted_at !== null || typeof visit.pet_id !== 'string') return 'not_found'
    const p = await admin.from('pets').select('id, user_id, name').eq('id', visit.pet_id).eq('user_id', uid).maybeSingle()
    const pet = p.data as { id?: string; user_id?: string; name?: string } | null
    if (p.error || !pet || pet.user_id !== uid || pet.id !== visit.pet_id) return 'not_found'
    return { visitId, petId: visit.pet_id, petName: typeof pet.name === 'string' ? pet.name : 'your pet' }
  } catch {
    return 'not_found'
  }
}

export async function readConfig(admin: SupabaseClient, uid: string): Promise<Config> {
  try {
    const r = await admin.from('app_config').select('key, value')
      .in('key', [VISIT_SUMMARY_FLAG, VISIT_SUMMARY_ENTITLEMENT, 'ai_caps'])
    return resolveConfig(r, uid)
  } catch {
    return resolveConfig(null, uid)
  }
}

export async function readConsent(admin: SupabaseClient, uid: string): Promise<boolean> {
  try {
    const r = await admin.from('ai_consent').select('scope, granted, copy_version')
      .eq('user_id', uid).in('scope', [AI_CONSENT_SCOPE, VISIT_SUMMARY_SCOPE])
    return consentGranted(r)
  } catch {
    return false
  }
}

export async function recordUsage(user: SupabaseClient, petId: string, caps: Caps): Promise<'ok' | 'cap_reached' | 'cap_unknown'> {
  try {
    const r = await user.rpc('record_ai_usage', { p_function: VISIT_SUMMARY_FUNCTION_KEY, p_scope_id: petId })
    return capDecision(r, caps)
  } catch {
    return 'cap_unknown'
  }
}
