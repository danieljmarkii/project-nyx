// A small copy of `ai_usage` and of `record_ai_usage` (047's body), for the tests that hold an AI
// limit's decision against a plain count of what the day let through (CUL-3564, CUL-3580).

import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts'

/** 031's scope for an ask counted per account. Its own literal, not the module's constant, so a
 *  wrong one there is a row not found here. */
const NO_SCOPE = '00000000-0000-0000-0000-000000000000'
export const UID = '0a0a0a0a-0000-4000-8000-000000000001'
export const PET = '1a1a1a1a-0000-4000-8000-000000000001'
export type Usage = { user_id: string; function: string; scope_id: string; day: string; count: number }

export class UsageDb {
  rows: Usage[] = []
  day = '2026-12-01'
  /** Changes what the row read answers: a failure, a damaged row, a write that lands in between. */
  answer: (rows: { day: unknown; count: unknown }[]) => unknown = (data) => ({ data, error: null })
  reads = 0
  /** The key and scope the ask under test is counted by. */
  constructor(readonly fn: string, readonly scope: string) {}

  bump(uid = UID, fn = this.fn, scope = this.scope): { day_count: number; month_count: number } {
    const mine = () => this.rows.filter((r) => r.user_id === uid && r.function === fn && r.scope_id === scope)
    let row = mine().find((r) => r.day === this.day)
    if (!row) { row = { user_id: uid, function: fn, scope_id: scope, day: this.day, count: 0 }; this.rows.push(row) }
    row.count++
    return { day_count: row.count, month_count: mine().filter((r) => r.day >= `${this.day.slice(0, 7)}-01`).reduce((n, r) => n + r.count, 0) }
  }

  /** The caller's own client: `ai_usage_read_own` (031) shows it UID's rows and nobody else's. */
  client(): SupabaseClient {
    const from = (table: string) => {
      assertEquals(table, 'ai_usage')
      const want: [string, unknown][] = []
      let newestFirst = false
      const q = {
        select: () => q,
        eq: (c: string, v: unknown) => { want.push([c, v]); return q },
        order: (c: string, o?: { ascending?: boolean }) => { newestFirst = c === 'day' && o?.ascending === false; return q },
        limit: (n: number) => {
          this.reads++
          const hit = this.rows.filter((r) => r.user_id === UID && want.every(([c, v]) => (r as Record<string, unknown>)[c] === v)).sort((a, b) => (a.day < b.day ? -1 : 1))
          if (newestFirst) hit.reverse()
          return Promise.resolve(this.answer(hit.slice(0, n).map((r) => ({ day: r.day, count: r.count }))))
        },
      }
      return q
    }
    const rpc = (_: string, a: { p_function: string; p_scope_id: string | null }) => Promise.resolve({ data: [this.bump(UID, a.p_function, a.p_scope_id ?? NO_SCOPE)], error: null })
    return { from, rpc } as unknown as SupabaseClient
  }
}

export const pad = (n: number) => String(n).padStart(2, '0')
export const daysIn = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate()
/** Seeded, so a failure is the same failure twice. */
export function random(seed: number): () => number {
  let a = seed
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
