// The cap (CUL-3564): the month counts what the daily limit let through, and nothing else.
//
// Held with a MODEL (`_shared/usageModel.testutil.ts`) under the real `recordUsage`, beside a plain
// tally of the asks a daily limit would let through. The tally never looks at a row, so the two agree
// only if the rows are read right. The other limits are held in `_shared/usageMonth.test.ts`.

import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { assert, assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts'
import { daysIn, pad, PET, random, UID, UsageDb } from '../_shared/usageModel.testutil.ts'
import { CAPS, type Caps, recordUsage, resolveConfig } from './gate.ts'

const KEY = 'record_summary'
class Db extends UsageDb {
  constructor() { super(KEY, PET) }
  ask(caps: Caps = CAPS) { return recordUsage(this.client(), PET, caps) }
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

Deno.test('an ask in just after midnight UTC still costs this one its place here, as it did before CUL-3580', async () => {
  const db = new Db()
  db.rows = [['01', 3], ['02', 6], ['05', 1]].map(([d, count]) => ({ user_id: UID, function: KEY, scope_id: PET, day: `2026-12-${d}`, count: count as number }))
  db.day = '2026-12-05'
  // This is the month's eighth ask of nine. Read with the 6th's row in, the 5th counts twice.
  db.answer = (rows) => ({ data: [{ day: '2026-12-06', count: 1 }, ...rows], error: null })
  assertEquals(await db.ask({ daily: 3, monthly: 9 }), 'cap_reached')
})
