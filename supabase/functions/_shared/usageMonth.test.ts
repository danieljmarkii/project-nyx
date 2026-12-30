// The month's half of the AI limits (CUL-3580): every function that has a monthly limit counts only
// the asks its daily one let through, by its own real decision.
//
// Held with a MODEL (usageModel.testutil.ts): random months go through each function's real count and
// real decision, and beside them a plain tally of the asks a daily limit would let through. The tally
// never looks at a row. Record's summary has the same model in summarize-record/gate.test.ts.

import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { assert, assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts'
import { recordUsage as countFood, resolveGateState as decideFood } from '../extract-food-from-photo/index.ts'
import { recordUsage as countMedicine, resolveGateState as decideMedicine } from '../extract-medication-from-photo/index.ts'
import { recordUsage as countVisit, VISIT_SUMMARY_CAPS } from '../summarize-visit/gate.ts'
import { AI_CONSENT_SCOPE } from './aiConsent.ts'
import { recordUsage as countPhoto, resolveGateState as decidePhoto } from './incident-analysis.ts'
import { REPORT_AI_LEAD_FLAG, REPORT_DOCUMENT_FLAG, REPORT_SUMMARY_CAPS, REPORT_SUMMARY_COPY_VERSION, REPORT_SUMMARY_SCOPE, runSummaryGate, summaryGateIO } from './reportSummaryGate.ts'
import { ACCOUNT_SCOPE, countsOf, monthSpent } from './usageMonth.ts'
import { daysIn, pad, PET, random, UID, UsageDb } from './usageModel.testutil.ts'

interface Caps { daily: number; monthly: number }
type Answer = 'ok' | 'daily' | 'monthly' | 'unknown'

/** The report's gate reads consent, the flags and the pet first. All say yes, with `caps` as the setting. */
function allYes(caps: Caps): SupabaseClient {
  const rows: Record<string, unknown> = {
    ai_consent: [{ scope: AI_CONSENT_SCOPE, granted: true, copy_version: 'any' }, { scope: REPORT_SUMMARY_SCOPE, granted: true, copy_version: REPORT_SUMMARY_COPY_VERSION }],
    app_config: [...[REPORT_DOCUMENT_FLAG, REPORT_AI_LEAD_FLAG].map((key) => ({ key, value: { enabled: false, allowlist: [UID] } })), { key: 'ai_caps', value: { report_summary: caps } }],
    pets: { id: PET },
  }
  return { from: (t: string) => {
    assert(t in rows, `the service role read ${t}`)
    const q = { select: () => q, eq: () => q, in: () => q, maybeSingle: () => q, then: (ok: (r: unknown) => unknown) => Promise.resolve({ data: rows[t], error: null }).then(ok) }
    return q
  } } as unknown as SupabaseClient
}

type Gate = { allow: boolean; reason?: string; cap?: 'daily' | 'monthly' }
const answerOf = (g: Gate): Answer => g.allow ? 'ok' : g.reason === 'cap_reached' ? g.cap! : 'unknown'

interface Limit {
  key: string; scope: string; caps: Caps
  /** What an unreadable count has always done here. */
  unreadable: 'ok' | 'unknown'
  /** False where the function names no limit in its answer. */
  names: boolean
  ask(user: SupabaseClient, caps: Caps): Promise<Answer>
}
const photo = (key: string): Limit => ({
  key, scope: ACCOUNT_SCOPE, caps: { daily: 10, monthly: 200 }, unreadable: 'ok', names: true,
  ask: async (u, caps) => answerOf(decidePhoto(true, await countPhoto(u, key, caps), caps)),
})
const LIMITS: Limit[] = [
  photo('analyze_vomit'),
  photo('analyze_stool'),
  { key: 'extract_food', scope: ACCOUNT_SCOPE, caps: { daily: 15, monthly: 60 }, unreadable: 'ok', names: true, ask: async (u, caps) => answerOf(decideFood(true, await countFood(u, caps), caps)) },
  { key: 'extract_medication', scope: ACCOUNT_SCOPE, caps: { daily: 10, monthly: 40 }, unreadable: 'ok', names: true, ask: async (u, caps) => answerOf(decideMedicine(true, await countMedicine(u, caps), caps)) },
  { key: 'visit_summary', scope: PET, caps: VISIT_SUMMARY_CAPS, unreadable: 'unknown', names: false, ask: async (u, caps) => { const v = await countVisit(u, PET, caps); return v === 'ok' ? 'ok' : v === 'cap_unknown' ? 'unknown' : 'daily' } },
  { key: 'report_summary', scope: PET, caps: REPORT_SUMMARY_CAPS, unreadable: 'unknown', names: true, ask: async (u, caps) => answerOf(await runSummaryGate(summaryGateIO(allYes(caps), u, UID, PET), UID)) },
]
const another = (scope: string) => scope === PET ? ACCOUNT_SCOPE : PET

/** The functions say when a count is unreadable; the tests that make one so do not need it printed. */
async function quietly<T>(run: () => Promise<T>): Promise<T> {
  const warn = console.warn
  console.warn = () => {}
  try { return await run() } finally { console.warn = warn }
}

for (const limit of LIMITS) {
  const { key, scope, caps } = limit
  const says = (a: Answer): Answer => !limit.names && a === 'monthly' ? 'daily' : a
  const past = (day: string, count: number) => ({ user_id: UID, function: key, scope_id: scope, day, count })

  Deno.test(`${key} · model: random months, through the real decision and through a plain count of what the day let through`, async () => {
    const seen: Record<Answer, number> = { ok: 0, daily: 0, monthly: 0, unknown: 0 }
    for (let seed = 1; seed <= 120; seed++) {
      const rnd = random(seed)
      // Its own limits for a third of the months, and others for the rest.
      const c: Caps = rnd() < 0.34 ? caps : { daily: Math.floor(rnd() * 8), monthly: Math.floor(rnd() * 80) }
      const db = new UsageDb(key, scope)
      let y = 2026 + Math.floor(rnd() * 3), m = 1 + Math.floor(rnd() * 12)
      // Two months running, so the older one is on file while the newer is counted.
      for (let k = 0; k < 2; k++) {
        let through = 0
        for (let d = 1; d <= daysIn(y, m); d++) {
          db.day = `${y}-${pad(m)}-${pad(d)}`
          const asks = [0, 0, 1, 3, 6, c.daily, c.daily + 5][Math.floor(rnd() * 7)]
          for (let i = 1; i <= asks; i++) {
            if (rnd() < 0.1) { db.bump(UID, key, another(scope)); db.bump(UID, 'generate_signal'); db.bump('another-owner') }
            const dayAllows = i <= c.daily
            if (dayAllows) through++
            const want: Answer = !dayAllows ? 'daily' : through <= c.monthly ? 'ok' : 'monthly'
            assertEquals(await limit.ask(db.client(), c), says(want), `seed ${seed}, ${db.day}, ask ${i}, ${JSON.stringify(c)}`)
            seen[want]++
          }
        }
        if (++m > 12) { m = 1; y++ }
      }
    }
    for (const a of ['ok', 'daily', 'monthly'] as const) assert(seen[a] > 200, `the model hardly met "${a}": ${seen[a]}`)
  })

  Deno.test(`${key} · busy days do not end the month early, and a month really spent still ends`, async () => {
    const db = new UsageDb(key, scope)
    // Twice the daily limit every day: the month ends on the day it would with none refused.
    const days = Math.floor(caps.monthly / caps.daily)
    for (let d = 1; d <= days; d++) {
      db.day = `2026-12-${pad(d)}`
      for (let i = 1; i <= caps.daily * 2; i++) assertEquals(await limit.ask(db.client(), caps), i <= caps.daily ? 'ok' : 'daily', `${db.day}, ask ${i}`)
    }
    db.day = `2026-12-${pad(days + 1)}`
    for (let i = 1; i <= caps.monthly % caps.daily; i++) assertEquals(await limit.ask(db.client(), caps), 'ok')
    assertEquals(await limit.ask(db.client(), caps), says('monthly'))
    db.day = '2027-01-01'
    assertEquals(await limit.ask(db.client(), caps), 'ok')
  })

  Deno.test(`${key} · a month whose rows cannot be read answers as an unreadable count does: ${limit.unreadable}`, () => quietly(async () => {
    const bad: [string, (rows: { day: unknown; count: unknown }[]) => unknown][] = [
      ['an error', () => ({ data: null, error: { message: 'x' } })],
      ['nothing', () => null],
      ['no rows', () => ({ data: [], error: null })],
      ['an earlier day missing', (rows) => ({ data: rows.slice(0, 1), error: null })],
      ['a damaged row', (rows) => ({ data: [...rows, { day: '2026-12-04', count: '3' }], error: null })],
      ['a throw', () => { throw new Error('x') }],
    ]
    for (const [name, answer] of bad) {
      // The month is truly spent, so only the unreadable rows can be what lets an ask through.
      const db = new UsageDb(key, scope)
      db.day = '2026-12-28'
      db.rows = Array.from({ length: 25 }, (_, i) => past(`2026-12-${pad(i + 1)}`, caps.daily))
      assertEquals(await limit.ask(db.client(), caps), says('monthly'), 'read well, the month is spent')
      db.answer = answer
      assertEquals(await limit.ask(db.client(), caps), limit.unreadable, name)
    }
    for (const answer of [{ data: null, error: { message: 'x' } }, { data: [], error: null }, { data: [{}], error: null }]) {
      const db = new UsageDb(key, scope)
      const user = { ...db.client(), rpc: () => Promise.resolve(answer) } as unknown as SupabaseClient
      assertEquals([await limit.ask(user, caps), db.reads], [limit.unreadable, 0], JSON.stringify(answer))
    }
  }))

  Deno.test(`${key} · an ask that lands on the next day before the rows are read costs this one nothing`, async () => {
    for (const left of [1, 0]) {
      const db = new UsageDb(key, scope)
      // All but `left` of the month is spent before this ask, and one busy day was refused `daily` more.
      const before = caps.monthly - left
      const full = Math.floor((before - 1) / caps.daily)
      db.rows = Array.from({ length: full }, (_, i) => past(`2026-12-${pad(i + 1)}`, caps.daily * (i === 0 ? 2 : 1)))
      db.day = '2026-12-27'
      db.rows.push(past(db.day, before - full * caps.daily))
      const today = before - full * caps.daily
      if (today >= caps.daily) { db.rows.push(past('2026-12-26', 1)); db.rows.find((r) => r.day === db.day)!.count-- }
      for (const landed of [[{ day: '2026-12-28', count: 1 }], [{ day: '2026-12-29', count: 2 }, { day: '2026-12-28', count: caps.daily + 3 }]]) {
        const at = structuredClone(db.rows)
        db.answer = (rows) => ({ data: [...landed, ...rows].slice(0, 31), error: null })
        assertEquals(await limit.ask(db.client(), caps), left ? 'ok' : says('monthly'), `${left} left, ${JSON.stringify(landed)}`)
        db.rows = at
      }
    }
  })

  Deno.test(`${key} · several asks at once share out what is left of the month, and no more`, async () => {
    const db = new UsageDb(key, scope)
    const full = Math.floor((caps.monthly - 1) / caps.daily)
    db.rows = Array.from({ length: full }, (_, i) => past(`2026-12-${pad(i + 1)}`, caps.daily * (i === 0 ? 2 : 1)))
    db.day = '2026-12-28'
    const left = caps.monthly - full * caps.daily
    // Every count lands before any row is read. One place is taken from the month first.
    db.rows.push(past('2026-12-27', 1))
    const got = await Promise.all(Array.from({ length: caps.daily }, () => limit.ask(db.client(), caps)))
    assertEquals(got.filter((x) => x === 'ok').length, left - 1, JSON.stringify(got))
  })

  Deno.test(`${key} · no row is read within the month’s raw total, nor past the day’s limit`, async () => {
    const db = new UsageDb(key, scope)
    db.day = '2026-12-05'
    db.answer = () => ({ data: null, error: { message: 'x' } })
    assertEquals([await limit.ask(db.client(), caps), db.reads], ['ok', 0])
    db.rows = [past('2026-12-01', caps.monthly + 1), past(db.day, caps.daily)]
    assertEquals([await limit.ask(db.client(), caps), db.reads], ['daily', 0])
  })
}

Deno.test('the month counts each day at the limit it is asked under, and only its own month', () => {
  const rows = [{ day: '2026-12-02', count: 10 }, { day: '2026-12-01', count: 1 }, { day: '2026-11-30', count: 50 }]
  assertEquals([3, 1, 20, 2.5].map((daily) => monthSpent({ data: rows, error: null }, { dayCount: 10, monthCount: 11 }, daily)), [4, 2, 11, 3])
})

Deno.test('a day that came after this ask is set aside, unless the caller takes the newest as its own', () => {
  // The review's case (CUL-3580): the third ask on the 21st, with one on the 22nd in before the read.
  const rows = [{ day: '2026-12-22', count: 1 }, { day: '2026-12-21', count: 3 }, { day: '2026-12-20', count: 5 }, ...Array.from({ length: 19 }, (_, i) => ({ day: `2026-12-${pad(19 - i)}`, count: i === 0 ? 20 : 10 }))]
  const counted = { dayCount: 3, monthCount: 208 }
  assertEquals(monthSpent({ data: rows, error: null }, counted, 10), 198)
  assertEquals(monthSpent({ data: rows, error: null }, counted, 10, true), 201)
})

Deno.test('a count is a whole number, or it is unreadable', () => {
  assertEquals(countsOf({ data: { day_count: 1, month_count: 2 }, error: null }), { dayCount: 1, monthCount: 2 })
  for (const v of ['1', null, -1, 1.5, NaN]) assertEquals(countsOf({ data: [{ day_count: v, month_count: 2 }], error: null }), null, String(v))
})
