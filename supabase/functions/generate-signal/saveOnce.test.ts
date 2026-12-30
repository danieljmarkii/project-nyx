// CUL-3500: the handler itself, end to end over a fake server (Auth, the reads, the save, the model).
// What it proves: a dropped build writes and logs nothing, builds once more and only once, never
// counts or phrases that second build, and answers a success only over a row that holds what it found.
// The save's own ordering is Postgres's: scripts/probes/ai-signals-one-row-138/overlap.sh runs
// this same handler against the real function.

import { assert, assertEquals, assertNotEquals, assertRejects } from 'https://deno.land/std@0.224.0/assert/mod.ts'
import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { handler, saveSignal, type SignalRow, standsForUnsaved } from './index.ts'
import type { CachedEntry } from './standDown.ts'

const PET = '1a1a1a1a-0000-4000-8000-000000000001'
const UID = '0a0a0a0a-0000-4000-8000-000000000001'
const USER_JWT = 'Bearer the-owners-token'

type Row = Record<string, unknown>
interface Server {
  /** The save's answers, in order; the last repeats. */
  saves: unknown[]
  saveError?: boolean
  /** A table whose reads fail from here on. */
  failReads?: string
  tables: Record<string, Row[]>
  /** Runs as each save arrives, before its answer: what lands while the build was out. */
  onSave?: (n: number) => void
  saved: { body: Row; auth: string | null }[]
  counted: number
  logged: Row[]
  model: number
  consentReads: number
  writes: string[]
}

const redFlag = (): Row => ({
  event_id: 'e1', incident_type: 'vomit', status: 'completed', blood_present: 'fresh_red', stool_blood_present: null,
  foreign_material_present: null, contents: null, bile_present: null, recommendation: null, tier: null, engine_flags: null,
  updated_at: new Date().toISOString(), call_said_at: null, events: { occurred_at: new Date(Date.now() - 3_600_000).toISOString() },
})

const server = (over: Partial<Server> = {}): Server => ({
  saves: ['saved'],
  tables: {
    pets: [{ id: PET, name: 'Nyx', species: 'cat', user_id: UID }],
    ai_consent: [{ user_id: UID, scope: 'ai_boundary', granted: true }],
    event_ai_analysis: [redFlag()],
  },
  saved: [], counted: 0, logged: [], model: 0, consentReads: 0, writes: [], ...over,
})

async function call(s: Server, body: Row = {}): Promise<{ status: number; body: Row }> {
  const realFetch = globalThis.fetch
  const realGet = Deno.env.get
  Deno.env.get = (k: string) => (k === 'SUPABASE_URL' ? 'https://fake.test' : `${k}-value`)
  globalThis.fetch = async (input, init) => {
    const req = new Request(input as RequestInfo, init)
    const url = new URL(req.url)
    if (url.host === 'api.anthropic.com') { s.model++; return Response.json({}, { status: 400 }) }
    if (url.pathname === '/auth/v1/user') return Response.json({ id: UID, aud: 'authenticated' })
    const at = url.pathname.replace('/rest/v1/', '')
    if (at === 'rpc/record_ai_usage') { s.counted++; return Response.json([{ day_count: 1, month_count: 1 }]) }
    if (at === 'rpc/save_ai_signal') {
      s.saved.push({ body: await req.json(), auth: req.headers.get('authorization') })
      const n = s.saved.length
      s.onSave?.(n)
      if (s.saveError) return Response.json({ code: '42501', message: 'save_ai_signal: no such pet' }, { status: 403 })
      return Response.json(s.saves[Math.min(n, s.saves.length) - 1])
    }
    if (req.method !== 'GET') {
      s.writes.push(`${req.method} ${at}`)
      if (at === 'signal_shown_log') s.logged.push(...(await req.json()))
      return new Response(null, { status: 201 })
    }
    if (at === 'ai_consent') s.consentReads++
    if (at === s.failReads) return Response.json({ message: 'planted' }, { status: 400 })
    const rows = s.tables[at] ?? []
    return Response.json(rows, { headers: { 'content-range': rows.length ? `0-${rows.length - 1}/${rows.length}` : '*/0' } })
  }
  try {
    const res = await handler(new Request('https://fn.test', { method: 'POST', headers: { Authorization: USER_JWT }, body: JSON.stringify({ petId: PET, ...body }) }))
    return { status: res.status, body: await res.json() }
  } finally {
    globalThis.fetch = realFetch
    Deno.env.get = realGet
  }
}

const HOUR = 3_600_000
const life = (b: Row) => Date.parse(b.p_expires_at as string) - Date.parse(b.p_generated_at as string)

Deno.test('a saved build: one save by the owner\'s client, its own values, then its log', async () => {
  const before = Date.now()
  const s = server()
  const r = await call(s)
  assertEquals(r.status, 200)
  assertEquals(s.saved.length, 1)
  assertEquals(s.saved[0].auth, USER_JWT, 'the save runs as the owner, never the service role')
  const b = s.saved[0].body
  assertEquals(b.p_pet_id, PET)
  assert(Date.parse(b.p_generated_at as string) >= before)
  assertEquals([b.p_signal_text, b.p_is_building, b.p_findings, b.p_coverage, b.p_summary], [r.body.signal_text, r.body.is_building, r.body.findings, r.body.coverage, r.body.summary])
  assertEquals(b.p_engine_flags, [])
  assertEquals((b.p_engine_fingerprint as string).length, 64)
  assertEquals(b.p_expires_at, null, 'nothing shortens it: the column\'s 24 hours')
  // Non-vacuity: the fixture holds a warning, and the log says what was shown.
  assertEquals((b.p_findings as { finding: { type: string } }[])[0].finding.type, 'incident_red_flag')
  assertEquals(s.logged.map((l) => [l.finding_type, l.generated_at]), [['incident_red_flag', b.p_generated_at]])
  assertEquals(s.writes, ['POST signal_shown_log'], 'no direct write to ai_signals is left')
  assertEquals(s.counted, 1)
})

Deno.test('an incomplete read still saves the one hour expiry', async () => {
  const s = server()
  await call(s, { unsentRows: true })
  assertEquals(life(s.saved[0].body), HOUR)
})

Deno.test('a dropped build writes nothing and builds once more, over everything that landed since', async () => {
  const s = server({ saves: ['newer_kept', 'saved'] })
  s.tables.event_ai_analysis = []
  s.onSave = (n) => { if (n === 1) s.tables.event_ai_analysis = [redFlag()] }
  const r = await call(s, { unsentRows: true })
  assertEquals(r.status, 200)
  assertEquals(s.saved.length, 2)
  const [dropped, kept] = s.saved.map((x) => x.body)
  assertEquals(dropped.p_findings, [])
  assertEquals((kept.p_findings as unknown[]).length, 1, 'the second build read the record again')
  assert(Date.parse(kept.p_generated_at as string) >= Date.parse(dropped.p_generated_at as string))
  assertEquals(life(kept), HOUR, 'what the phone said it had not sent holds for the second build too')
  assertEquals(r.body.findings, kept.p_findings, 'the answer is the saved build')
  assertEquals(s.logged.map((l) => l.generated_at), [kept.p_generated_at], 'only the saved build is logged')
})

Deno.test('the second build is not counted, and its phrasing gate is shut', async () => {
  // Every finding type is worded from its template today, so no model request can show the gate.
  // The yes is read again only when the gate is open (CUL-2900), so the reads of it can.
  const reads = async (saves: unknown[]) => {
    const s = server({ saves })
    await call(s)
    return { counted: s.counted, consent: s.consentReads, model: s.model }
  }
  assertEquals(await reads(['saved']), { counted: 1, consent: 2, model: 0 })
  assertEquals(await reads(['newer_kept', 'saved']), { counted: 1, consent: 3, model: 0 })
})

// What stands when a request is beaten, as Home reads it.
const red = (over: Row = {}) => ({ rank: 0, text: 'call your vet today', finding: { type: 'incident_red_flag', incidentType: 'vomit', priorityClass: 'safety', flags: ['blood'], mostRecentFlaggedIso: new Date().toISOString(), ...over } })
const RED = red()
const CALM = { rank: 0, text: 'quiet', finding: { type: 'reflection', symptomType: 'vomit', priorityClass: 'insight' } }
const standing = (findings: unknown[], startMs = Date.now()): Row => ({ generated_at: new Date(startMs).toISOString(), is_building: false, signal_text: null, findings, coverage: [], summary: null })

Deno.test('beaten twice by a row that holds the warning: a success with that row, so the phone draws it', async () => {
  for (const flags of [{}, { unsentRows: true }, { refusedRows: true }]) {
    const s = server({ saves: ['newer_kept'] })
    s.tables.ai_signals = [standing([CALM, RED])]
    const r = await call(s, { reason: 'log', ...flags })
    assertEquals([r.status, r.body.findings], [200, [CALM, RED]])
    assertEquals([s.saved.length, s.logged.length, s.counted], [2, 0, 1], 'two builds at most, none logged, one counted')
  }
})

Deno.test('beaten twice by a row that lacks it, or by nothing readable: no success', async () => {
  for (const row of [standing([CALM]), standing([]), undefined]) {
    for (const reason of ['log', 'refresh']) {
      const s = server({ saves: ['newer_kept'] })
      s.tables.ai_signals = row ? [row] : []
      const r = await call(s, { reason })
      assertEquals([r.status, Object.keys(r.body)], [409, ['error']], 'no findings, no is_building, no cap_reached')
      assertEquals([s.saved.length, s.logged.length, s.counted], [2, 0, 1])
    }
  }
})

Deno.test('beaten once, then the second build fails: the same rule, over what the first build found', async () => {
  for (const [findings, status] of [[[RED], 200], [[CALM], 500]] as const) {
    const s = server({ saves: ['newer_kept'] })
    s.tables.ai_signals = [standing([...findings])]
    s.onSave = (n) => { if (n === 1) s.failReads = 'events' }
    const r = await call(s)
    assertEquals([r.status, s.saved.length], [status, 1])
  }
})

Deno.test('the second build is stamped after the row that beat it, whatever the clocks say', async () => {
  const s = server({ saves: ['newer_kept', 'saved'] })
  // Six minutes: this server's clock is slow by more than the save's own five.
  for (const lead of [30_000, 6 * 60_000]) {
    s.saved = []
    const ahead = Date.now() + lead
    s.tables.ai_signals = [standing([CALM], ahead)]
    assertEquals((await call(s)).status, 200)
    const [first, second] = s.saved.map((x) => Date.parse(x.body.p_generated_at as string))
    assert(first < ahead, 'the first build goes by its own clock')
    assertEquals(second, ahead + 1)
  }
  // A row behind the clock moves nothing, and one hours ahead is no clock's.
  for (const lead of [-30_000, 2 * HOUR]) {
    const t = server({ saves: ['newer_kept', 'saved'] })
    t.tables.ai_signals = [standing([CALM], Date.now() + lead)]
    const before = Date.now()
    await call(t)
    const at = Date.parse(t.saved[1].body.p_generated_at as string)
    assert(at >= before && at <= Date.now())
  }
})

Deno.test('what stands for an unsaved build', () => {
  const as = (...e: unknown[]) => e as CachedEntry[]
  const worse = (careState?: unknown) => ({ rank: 0, text: 'x', finding: { type: 'symptom_worsening', symptomType: 'vomit', priorityClass: 'safety', ...(careState ? { careState } : {}) } })
  const tiered = (tier: string) => ({ rank: 0, text: 'x', finding: { type: 'symptom_worsening', symptomType: 'vomit', priorityClass: 'safety', tier } })
  const intake = (over: Row = {}) => ({ rank: 0, text: 'x', finding: { type: 'intake_decline', trigger: 'consecutive_low', priorityClass: 'safety', species: 'cat', ...over } })
  const watched = worse({ state: 'with_vet' })
  const gap = { rank: 0, text: 'x', finding: { type: 'gap_shortening', symptomType: 'vomit', priorityClass: 'insight' } }
  const trial = (comparisonDirection: string) => ({ rank: 0, text: 'x', finding: { type: 'trial_response', priorityClass: 'insight', comparisonDirection } })
  const cases: [string, unknown[], unknown[], boolean, boolean][] = [
    ['nothing found, nothing stands', [], [], false, true],
    ['the same warning', [worse()], [worse()], false, true],
    ['another warning is not this one', [RED], [worse()], false, false],
    ['the warning, quieted there', [watched], [worse()], false, false],
    ['quieted here, asking there', [worse()], [watched], false, true],
    ['quieted in both', [watched], [watched], false, true],
    ['call today, over a found call now', [red({ tier: 'call_today' })], [red({ tier: 'call_now' })], false, false],
    ['call now, over a found call today', [red({ tier: 'call_now' })], [red({ tier: 'call_today' })], false, true],
    ['an older photo than the one found', [red({ mostRecentFlaggedIso: '2026-01-01T00:00:00Z' })], [red()], false, false],
    ['a flag it does not name', [red()], [red({ flags: ['blood', 'foreign_material'] })], false, false],
    ['a softer tier', [tiered('soft')], [tiered('firm')], false, false],
    ['a firmer tier', [tiered('firm')], [tiered('standard')], false, true],
    ['a cat past 24 hours, unsaid there', [intake()], [intake({ noGoodMeal24h: true })], false, false],
    ['a cat past 24 hours, said there', [intake({ noGoodMeal24h: true })], [intake()], false, true],
    ['refused then vomited, unsaid there', [intake()], [intake({ refusedThenVomited: {} })], false, false],
    ['a row that cannot be read', [{ finding: { ...RED.finding, flags: null } }], [red()], false, false],
    ['a rise ranked as an insight', [], [gap], false, false],
    ['a trial going up', [trial('fewer_during_trial')], [trial('more_during_trial')], false, false],
    ['a good line is no warning', [], [CALM, trial('fewer_during_trial')], false, true],
    ['a phone holding rows, a calm row', [CALM], [], true, false],
    ['a phone holding rows, a row that warns', [RED], [], true, true],
  ]
  for (const [name, there, here, holds, want] of cases) assertEquals(standsForUnsaved(as(...there), as(...here), holds), want, name)
})

Deno.test('a refused save is a failure, on the first build and never retried', async () => {
  const s = server({ saveError: true })
  const r = await call(s)
  assertEquals([r.status, s.saved.length, s.logged.length], [500, 1, 0])
  assertEquals(r.body.detail, 'ai_signals write failed: save_ai_signal: no such pet', 'the refusal itself is what is reported')
})

Deno.test('an answer the save does not know is thrown, never taken for saved', async () => {
  const row = { pet_id: PET, stamps: { engine_flags: [], engine_fingerprint: 'f' }, expiry: {} } as unknown as SignalRow
  for (const data of [null, '', 'SAVED', true, ['saved']]) {
    const client = { rpc: () => Promise.resolve({ data, error: null }) } as unknown as SupabaseClient
    await assertRejects(() => saveSignal(client, row), Error, 'unknown answer')
  }
  assertNotEquals(await saveSignal({ rpc: () => Promise.resolve({ data: 'newer_kept', error: null }) } as unknown as SupabaseClient, row), 'saved')
})
