// The cap (CUL-3564): the month counts what the daily limit let through, and nothing else.
//
// Held with a MODEL: a small copy of `ai_usage` and of `record_ai_usage` (047's body) under the real
// `recordUsage`, beside a plain tally of the asks a daily limit would let through. The tally never
// looks at a row, so the two agree only if the rows are read right.

import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { assert, assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts'
import { CAPS, type Caps, monthSpent, recordUsage, resolveConfig } from './gate.ts'

const UID = '0a0a0a0a-0000-4000-8000-000000000001'
const PET = '1a1a1a1a-0000-4000-8000-000000000001'
type Usage = { user_id: string; function: string; scope_id: string; day: string; count: number }

class Db {
  rows: Usage[] = []
  day = '2026-12-01'
  /** Changes what the row read answers: a failure, a damaged row, a write that lands in between. */
  answer: (rows: { day: unknown; count: unknown }[]) => unknown = (data) => ({ data, error: null })
  reads = 0

  bump(uid = UID, fn = 'record_summary', pet = PET): { day_count: number; month_count: number } {
    const mine = () => this.rows.filter((r) => r.user_id === uid && r.function === fn && r.scope_id === pet)
    let row = mine().find((r) => r.day === this.day)
    if (!row) { row = { user_id: uid, function: fn, scope_id: pet, day: this.day, count: 0 }; this.rows.push(row) }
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
    const rpc = (_: string, a: { p_function: string; p_scope_id: string }) => Promise.resolve({ data: [this.bump(UID, a.p_function, a.p_scope_id)], error: null })
    return { from, rpc } as unknown as SupabaseClient
  }
  ask(caps: Caps = CAPS) { return recordUsage(this.client(), PET, caps) }
}

const pad = (n: number) => String(n).padStart(2, '0')
const daysIn = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate()
/** Seeded, so a failure is the same failure twice. */
function random(seed: number): () => number {
  let a = seed
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

Deno.test('the code’s own limits are the ruled ones: three a day, 93 a month', () => {
  assertEquals(CAPS, { daily: 3, monthly: 93 })
})

Deno.test('a month of ten asks a day never runs out, and each day’s fourth is still refused', async () => {
  for (const [y, m] of [[2026, 12], [2026, 2], [2028, 2], [2026, 4]]) {
    const db = new Db()
    for (let d = 1; d <= daysIn(y, m); d++) {
      db.day = `${y}-${pad(m)}-${pad(d)}`
      const got: string[] = []
      for (let i = 0; i < 10; i++) got.push(await db.ask())
      assertEquals(got, [...Array(3).fill('ok'), ...Array(7).fill('cap_reached')], db.day)
    }
  }
})

Deno.test('model: random months, through the real decision and through a plain count of what the day let through', async () => {
  const seen: Record<string, number> = { ok: 0, day: 0, month: 0 }
  for (let seed = 1; seed <= 300; seed++) {
    const rnd = random(seed)
    const caps: Caps = { daily: Math.floor(rnd() * 6), monthly: rnd() < 0.3 ? 93 : Math.floor(rnd() * 60) }
    const db = new Db()
    let y = 2026 + Math.floor(rnd() * 3), m = 1 + Math.floor(rnd() * 12)
    // Two months running, so the older one is on file while the newer is counted.
    for (let k = 0; k < 2; k++) {
      let through = 0
      for (let d = 1; d <= daysIn(y, m); d++) {
        db.day = `${y}-${pad(m)}-${pad(d)}`
        const asks = [0, 0, 1, 2, 3, 4, 10][Math.floor(rnd() * 7)]
        for (let i = 1; i <= asks; i++) {
          if (rnd() < 0.1) { db.bump(UID, 'record_summary', 'another-pet'); db.bump(UID, 'generate_signal'); db.bump('another-owner') }
          const dayAllows = i <= caps.daily
          if (dayAllows) through++
          const want = dayAllows && through <= caps.monthly ? 'ok' : 'cap_reached'
          assertEquals(await db.ask(caps), want, `seed ${seed}, ${db.day}, ask ${i}, ${JSON.stringify(caps)}`)
          seen[want === 'ok' ? 'ok' : dayAllows ? 'month' : 'day']++
        }
      }
      if (++m > 12) { m = 1; y++ }
    }
  }
  for (const [k, n] of Object.entries(seen)) assert(n > 200, `the model hardly met "${k}": ${n}`)
})

Deno.test('a month’s end: the month is the one the database counted on, whatever the clock here says', async () => {
  const caps: Caps = { daily: 3, monthly: 5 }
  for (const [last, next] of [['2026-12-31', '2027-01-01'], ['2027-02-28', '2027-03-01'], ['2026-04-30', '2026-05-01']]) {
    const db = new Db()
    db.rows = ['20', '21'].map((d) => ({ user_id: UID, function: 'record_summary', scope_id: PET, day: `${last.slice(0, 8)}${d}`, count: 3 }))
    // Six are spent, so the month is over on its last day and new on the next. The real clock is in
    // neither month for most of these, so a decision that asked it would answer wrong.
    db.day = last
    assertEquals(await db.ask(caps), 'cap_reached', last)
    db.day = next
    assertEquals(await db.ask(caps), 'ok', next)
  }
})

Deno.test('an ask that lands in the next month between the count and the read refuses this one', async () => {
  const db = new Db()
  db.day = '2026-12-31'
  db.rows = [{ user_id: UID, function: 'record_summary', scope_id: PET, day: '2026-12-30', count: 3 }]
  db.answer = (rows) => ({ data: [{ day: '2027-01-01', count: 1 }, ...rows], error: null })
  assertEquals(await db.ask({ daily: 3, monthly: 3 }), 'cap_unknown')
})

Deno.test('rows that cannot be read refuse, and are never taken as none', async () => {
  const bad: [string, (rows: { day: unknown; count: unknown }[]) => unknown][] = [
    ['an error', () => ({ data: null, error: { message: 'x' } })],
    ['an error beside rows', (data) => ({ data, error: { message: 'x' } })],
    ['nothing', () => null],
    ['no data', () => ({ data: null, error: null })],
    ['no rows', () => ({ data: [], error: null })],
    ['not a list', () => ({ data: { day: '2026-12-05', count: 1 }, error: null })],
    ['today’s row missing', (rows) => ({ data: rows.slice(1), error: null })],
    ['an earlier day missing', (rows) => ({ data: rows.slice(0, 1), error: null })],
    ...[null, {}, { day: '2026-12-04' }, { count: 1 }, { day: '2026-12-04', count: '3' }, { day: '2026-12-04', count: null }, { day: '2026-12-04', count: -3 },
      { day: '2026-12-04', count: 1.5 }, { day: '2026-12-04', count: NaN }, { day: 'soon', count: 3 }, { day: '2026-12-04T00:00:00Z', count: 3 }, { day: 5, count: 3 }]
      .map((row): [string, (rows: { day: unknown; count: unknown }[]) => unknown] => [`a row of ${JSON.stringify(row)}`, (rows) => ({ data: [...rows, row], error: null })]),
    ['a throw', () => { throw new Error('x') }],
  ]
  // Ten asks on the 3rd put the raw total over the limit, so only the rows can say there is room.
  const caps: Caps = { daily: 3, monthly: 5 }
  for (const [name, answer] of bad) {
    const db = new Db()
    db.rows = [{ user_id: UID, function: 'record_summary', scope_id: PET, day: '2026-12-03', count: 10 }]
    db.day = '2026-12-05'
    assertEquals(await db.ask(caps), 'ok', 'the same month, read well')
    db.answer = answer
    assertEquals(await db.ask(caps), 'cap_unknown', name)
  }
})

Deno.test('within the limit on the raw total, no row is read, so none can refuse the ask', async () => {
  const db = new Db()
  db.answer = () => ({ data: null, error: { message: 'x' } })
  assertEquals([await db.ask(), await db.ask(), await db.ask(), db.reads], ['ok', 'ok', 'ok', 0])
})

Deno.test('several asks at once share out what is left of the month, and no more', async () => {
  // Every count lands before any row is read. Eight are spent, or eight under a raw total of 26.
  for (const before of [[3, 3, 2], [10, 14, 2]]) {
    const db = new Db()
    db.rows = before.map((count, i) => ({ user_id: UID, function: 'record_summary', scope_id: PET, day: `2026-12-0${i + 1}`, count }))
    db.day = '2026-12-05'
    const got = await Promise.all(Array.from({ length: 5 }, () => db.ask({ daily: 3, monthly: 9 })))
    assertEquals(got.filter((x) => x === 'ok').length, 1, JSON.stringify(got))
  }
})

Deno.test('a counter that cannot be read refuses before any row is read', async () => {
  for (const data of [null, [], [{}], [{ day_count: 1 }], [{ day_count: '1', month_count: 1 }], [{ day_count: 1, month_count: null }], [{ day_count: -1, month_count: 1 }]]) {
    const db = new Db()
    const client = { ...db.client(), rpc: () => Promise.resolve({ data, error: null }) } as unknown as SupabaseClient
    assertEquals([await recordUsage(client, PET, CAPS), db.reads], ['cap_unknown', 0], JSON.stringify(data))
  }
})

Deno.test('the limits are the setting’s: raised, lowered, off, and as production has it', async () => {
  const capsOf = (v: unknown) => resolveConfig({ data: [{ key: 'ai_caps', value: { record_summary: v } }], error: null }, UID).caps
  assertEquals(capsOf({ monthly: 93 }), { daily: 3, monthly: 93 })
  const day = async (v: unknown, asks: number) => {
    const db = new Db()
    const got: string[] = []
    for (let i = 0; i < asks; i++) got.push(await db.ask(capsOf(v)))
    return got.filter((x) => x === 'ok').length
  }
  assertEquals([await day({ daily: 5 }, 9), await day({ daily: 1 }, 9), await day({ daily: 0 }, 9), await day({ daily: 2.5 }, 9), await day({ monthly: 2 }, 9), await day({ monthly: 0 }, 9)], [5, 1, 0, 2, 2, 0])
})

Deno.test('the month counts each day at the limit it is asked under, and only its own month', () => {
  const rows = [{ day: '2026-12-02', count: 10 }, { day: '2026-12-01', count: 1 }, { day: '2026-11-30', count: 50 }]
  assertEquals([3, 1, 20, 2.5].map((daily) => monthSpent({ data: rows, error: null }, { day: 10, month: 11 }, daily)), [4, 2, 11, 3])
})
