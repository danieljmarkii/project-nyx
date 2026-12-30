// The month's half of an AI limit: only an ask the DAY's limit let through counts (CUL-3564 for
// Record's summary, CUL-3580 for the rest; one copy since).
//
// WHY. `record_ai_usage` (031) adds one before any limit is compared, so an ask past the daily
// limit is refused and still raises the month's total. A few busy days could then end a month
// that was never spent, and for a vomit or stool photo that means blood nobody reads.
//
// HOW. A function counts as it always did, hands the counts here, and compares what comes back:
//     record_ai_usage → `withMonthSpent` → the function's own decision
// The day's number never changes, nor does the order of any gate.
//
// WHEN THE ROWS CANNOT BE READ this answers null, the value each caller already uses for a count
// it could not read. So each keeps its own answer: the photo reads and the label reads let the ask
// through (an unknowable count is no reason to withhold care), and the summaries refuse.
//
// Raise a monthly limit with its daily one: a past day counts at the limit in force NOW, so a
// daily raised alone charges the month for asks the old limit refused. A daily lowered in the middle
// of a month does the reverse, and that month lets through more than its number.

import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2'

/** The increment's answer: this ask's place in its UTC day, and the month's total. */
export interface UsageCounts { dayCount: number; monthCount: number }
type Result = { data: unknown; error: unknown } | null

/** Where `record_ai_usage` files an ask made with no scope: a limit counted per account (031). */
export const ACCOUNT_SCOPE = '00000000-0000-0000-0000-000000000000'

const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0
const DAY = /^\d{4}-\d{2}-\d{2}$/
/** The most rows one scope can have in one month: one per UTC day (031's primary key). */
const MONTH_ROWS = 31

/** The day's and the month's raw counts, as the increment answered them. Null is unreadable. */
export function countsOf(result: Result): UsageCounts | null {
  if (!result || result.error) return null
  const row = (Array.isArray(result.data) ? result.data[0] : result.data) as { day_count?: unknown; month_count?: unknown } | null
  return row && isCount(row.day_count) && isCount(row.month_count) ? { dayCount: row.day_count, monthCount: row.month_count } : null
}

/**
 * The month's asks that the daily limit let through: each day counts for no more than the limit.
 *
 * THE DAY AND THE MONTH ARE THE ROWS', never this function's clock, which can name another around
 * midnight UTC. The increment has just written its row, so that is the newest, unless another ask
 * landed on the next day before the rows were read. The rows say when: the month's total counts
 * this ask's day, so days before the newest that reach that total by themselves hold this ask, and
 * the newest came after it. `newestIsToday` skips that check (summarize-record/gate.ts says why).
 *
 * TODAY COUNTS AT `counted.dayCount`, this ask's own place in the day, not at its row: asks that
 * landed since are in the row, and each of several at once would otherwise lose the month's last slot.
 *
 * `counted.monthCount` IS THE COMPLETENESS CHECK: rows that add up to less than the counter's own
 * total are not the whole month, and a short month would read as room to spend. An ask landing in the
 * next month between the two reads falls short the same way, and is unreadable once.
 */
export function monthSpent(result: Result, counted: UsageCounts, daily: number, newestIsToday = false): number | null {
  if (!result || result.error || !Array.isArray(result.data) || result.data.length === 0) return null
  const rows = result.data as ({ day?: unknown; count?: unknown } | null)[]
  const days: { day: string; count: number }[] = []
  for (const r of rows) {
    if (!r || typeof r.day !== 'string' || !DAY.test(r.day) || !isCount(r.count)) return null
    days.push({ day: r.day, count: r.count })
  }
  days.sort((a, b) => (a.day < b.day ? 1 : -1))
  const sum = (ds: { count: number }[]) => ds.reduce((n, d) => n + d.count, 0)
  const monthOf = (day: string) => days.filter((d) => d.day.slice(0, 7) === day.slice(0, 7))
  while (!newestIsToday && days.length > 1 && sum(monthOf(days[0].day).slice(1)) >= counted.monthCount) days.shift()
  const today = days[0].day
  const inMonth = monthOf(today)
  if (sum(inMonth) < counted.monthCount) return null
  // A limit of 2.5 lets two through.
  return inMonth.reduce((n, d) => n + Math.min(d.day === today ? counted.dayCount : d.count, Math.floor(daily)), 0)
}

/**
 * The same counts, with the month's total replaced by what the day's limit let through.
 *
 * `user` is the CALLER'S OWN client, never the service role: `ai_usage_read_own` (031) then gives
 * that uid's rows alone, the ones the RPC counted for the uid in the same token (B-252). `scopeId` is
 * the one the ask was counted under: the pet, or `ACCOUNT_SCOPE` where the RPC was given none.
 *
 * Call it AFTER the increment, so this ask is in the sum. The days can only take from the raw
 * total, so within the limit it already answers, and over the day's limit the month has no say:
 * neither reads a row, and a failed read cannot decide an ask it had no part in.
 */
export async function withMonthSpent(
  user: SupabaseClient,
  functionKey: string,
  scopeId: string,
  counts: UsageCounts,
  caps: { daily: number; monthly: number },
  newestIsToday = false,
): Promise<UsageCounts | null> {
  if (counts.dayCount > caps.daily || counts.monthCount <= caps.monthly) return counts
  try {
    const rows = await user.from('ai_usage').select('day, count')
      .eq('function', functionKey).eq('scope_id', scopeId)
      .order('day', { ascending: false }).limit(MONTH_ROWS)
    const spent = monthSpent(rows, counts, caps.daily, newestIsToday)
    return spent === null ? null : { dayCount: counts.dayCount, monthCount: spent }
  } catch {
    return null
  }
}
