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
  /** What each ask for the database's time gets, in order; the last repeats. Default: the true time. */
  starts?: ((n: number) => Response | Promise<Response>)[]
  asks: { auth: string | null; reads: number }[]
  /** The asks the build gave up on. */
  dropped: number
  /** Reads of the record so far. */
  reads: number
  badSignIn?: boolean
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

/** The database's time as PostgREST writes it: microseconds and an offset. */
const pg = (ms: number, micros = '417') => new Date(ms).toISOString().replace('Z', `${micros}+00:00`)

const justAfter = (ms: number) => new Date(ms).toISOString().replace('Z', '001Z')

const server = (over: Partial<Server> = {}): Server => ({
  saves: ['saved'],
  tables: {
    pets: [{ id: PET, name: 'Nyx', species: 'cat', user_id: UID }],
    ai_consent: [{ user_id: UID, scope: 'ai_boundary', granted: true }],
    event_ai_analysis: [redFlag()],
  },
  asks: [], dropped: 0, reads: 0, saved: [], counted: 0, logged: [], model: 0, consentReads: 0, writes: [], ...over,
})

async function call(s: Server, body: Row = {}): Promise<{ status: number; body: Row }> {
  const realFetch = globalThis.fetch
  const realGet = Deno.env.get
  Deno.env.get = (k: string) => (k === 'SUPABASE_URL' ? 'https://fake.test' : `${k}-value`)
  globalThis.fetch = async (input, init) => {
    const req = new Request(input as RequestInfo, init)
    const url = new URL(req.url)
    if (url.host === 'api.anthropic.com') { s.model++; return Response.json({}, { status: 400 }) }
    if (url.pathname === '/auth/v1/user') {
      return s.badSignIn ? Response.json({ message: 'bad token' }, { status: 401 }) : Response.json({ id: UID, aud: 'authenticated' })
    }
    const at = url.pathname.replace('/rest/v1/', '')
    if (at === 'rpc/signal_build_start') {
      s.asks.push({ auth: req.headers.get('authorization'), reads: s.reads })
      const n = s.asks.length
      req.signal.addEventListener('abort', () => { s.dropped++ })
      const answer = s.starts?.[Math.min(n, s.starts.length) - 1]
      return answer ? answer(n) : Response.json(pg(Date.now()))
    }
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
    s.reads++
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
const CALM = { rank: 0, text: 'quiet', finding: { type: 'reflection', symptomType: 'vomit', priorityClass: 'insight' } }
const standing = (findings: unknown[], startMs = Date.now(), lifeMs = 24 * HOUR): Row => ({
  generated_at: new Date(startMs).toISOString(), expires_at: new Date(startMs + lifeMs).toISOString(),
  is_building: false, signal_text: null, findings, coverage: [], summary: null,
})
/** The cards this record builds, and the record, so a row can hold exactly them. */
async function found(flags: Row = {}): Promise<{ cards: Row[]; tables: Record<string, Row[]> }> {
  const s = server()
  await call(s, flags)
  return { cards: s.saved[0].body.p_findings as Row[], tables: s.tables }
}

Deno.test('beaten twice by a row that holds the same warning: a success with that row, so the phone draws it', async () => {
  const { cards, tables } = await found()
  const s = server({ saves: ['newer_kept'], tables: { ...tables, ai_signals: [standing([CALM, ...cards])] } })
  const r = await call(s, { reason: 'log' })
  assertEquals([r.status, r.body.findings], [200, [CALM, ...cards]])
  assertEquals([s.saved.length, s.logged.length, s.counted], [2, 0, 1], 'two builds at most, none logged, one counted')
})

Deno.test('a phone holding rows the server lacks: a day long row does not stand for its hour', async () => {
  for (const flags of [{ unsentRows: true }, { refusedRows: true }]) {
    // Built over the same gap: a card from a short read says so.
    const { cards, tables } = await found(flags)
    for (const [life, status] of [[24 * HOUR, 409], [HOUR, 200]]) {
      const s = server({ saves: ['newer_kept'], tables: { ...tables, ai_signals: [standing(cards, Date.now() + 1000, life)] } })
      assertEquals((await call(s, flags)).status, status)
    }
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
  const { cards, tables } = await found()
  for (const [findings, status] of [[cards, 200], [[CALM], 500]] as const) {
    const s = server({ saves: ['newer_kept'], tables: { ...tables, ai_signals: [standing([...findings])] } })
    s.onSave = (n) => { if (n === 1) s.failReads = 'events' }
    const r = await call(s)
    assertEquals([r.status, s.saved.length], [status, 1])
  }
})

const down = () => Response.json({ code: 'PGRST202', message: 'planted' }, { status: 404 })

Deno.test('on its own clock, the second build is stamped after the row that beat it', async () => {
  const s = server({ saves: ['newer_kept', 'saved'], starts: [down] })
  // Six minutes: this server's clock is slow by more than the save's own five.
  for (const lead of [30_000, 6 * 60_000]) {
    s.saved = []
    const ahead = Date.now() + lead
    s.tables.ai_signals = [standing([CALM], ahead)]
    assertEquals((await call(s)).status, 200)
    const [first, second] = s.saved.map((x) => Date.parse(x.body.p_generated_at as string))
    assert(first < ahead, 'the first build goes by its own clock')
    assertEquals(second, ahead)
    assertEquals(s.saved[1].body.p_generated_at, justAfter(ahead))
  }
  // A row behind the clock moves nothing, and one hours ahead is no clock's.
  for (const lead of [-30_000, 2 * HOUR]) {
    const t = server({ saves: ['newer_kept', 'saved'], starts: [down] })
    t.tables.ai_signals = [standing([CALM], Date.now() + lead)]
    const before = Date.now()
    await call(t)
    const at = Date.parse(t.saved[1].body.p_generated_at as string)
    assert(at >= before && at <= Date.now())
  }
})

Deno.test('a build takes its start from the database, asked for as the owner and before the record is read', async () => {
  // The two clocks an hour and more apart, either way: this server's is never what a build goes by.
  for (const skew of [-90 * 60_000, 90 * 60_000]) {
    const at = pg(Date.now() + skew)
    const s = server({ starts: [() => Response.json(at)] })
    assertEquals((await call(s, { unsentRows: true })).status, 200)
    assertEquals(s.asks, [{ auth: USER_JWT, reads: 0 }])
    const b = s.saved[0].body
    assertEquals(b.p_generated_at, at, 'the database\'s own text, not a rounded one')
    assertEquals(s.logged.map((l) => l.generated_at), [at])
    assertEquals(life(b), HOUR, 'its end is measured from the same clock')
  }
})

Deno.test('what the build counts at is that same instant', async () => {
  const found = async (skew: number) => {
    const s = server({ starts: [() => Response.json(pg(Date.now() + skew))] })
    await call(s)
    return (s.saved[0].body.p_findings as { finding: { type: string } }[]).map((f) => f.finding.type)
  }
  assertEquals(await found(0), ['incident_red_flag'])
  assertEquals(await found(60 * 24 * HOUR), [], 'sixty days on, that photo is no longer a current warning')
})

Deno.test('each build asks for its own start', async () => {
  const [t1, t2] = [pg(Date.now()), pg(Date.now() + 40)]
  const s = server({ saves: ['newer_kept', 'saved'], starts: [() => Response.json(t1), () => Response.json(t2)] })
  s.tables.ai_signals = [standing([CALM], Date.now() + 20)]
  assertEquals((await call(s)).status, 200)
  assertEquals(s.saved.map((x) => x.body.p_generated_at), [t1, t2], 'no stamp is moved past a row the clock is already past')
})

Deno.test('a row dated ahead of the database\'s clock is followed by one microsecond, up to five minutes', async () => {
  for (const [lead, follows] of [[30_000, true], [6 * 60_000, false]] as const) {
    const now = Date.now()
    const s = server({ saves: ['newer_kept', 'saved'], starts: [() => Response.json(pg(now))] })
    s.tables.ai_signals = [standing([CALM], now + lead)]
    await call(s)
    assertEquals(s.saved.map((x) => x.body.p_generated_at), [pg(now), follows ? justAfter(now + lead) : pg(now)])
  }
})

Deno.test('a call for the time that fails, or answers no time, costs no rebuild', async () => {
  const bad: [string, () => Response][] = [
    ['missing', down],
    ['null', () => Response.json(null)],
    ['a year', () => Response.json('5')],
    ['a day', () => Response.json('2026-12-30')],
    ['no offset', () => Response.json('2026-12-30T10:00:00.123456')],
    ['no such day', () => Response.json('2026-13-45T10:00:00+00:00')],
    ['a number', () => Response.json(Date.now())],
    ['a row', () => Response.json([{ signal_build_start: pg(Date.now()) }])],
    ['not JSON', () => new Response('<html>', { status: 502 })],
    ['a dropped connection', () => { throw new TypeError('connection reset') }],
  ]
  for (const [name, answer] of bad) {
    const before = Date.now()
    const s = server({ starts: [answer] })
    assertEquals([(await call(s)).status, s.asks.length, s.saved.length, s.logged.length], [200, 2, 1, 1], name)
    const at = Date.parse(s.saved[0].body.p_generated_at as string)
    assert(at >= before && at <= Date.now(), `${name}: this server's own clock`)
    // The second try is a real one.
    const t = server({ starts: [answer, () => Response.json('2026-12-30T10:00:00.123456+00:00')] })
    await call(t)
    assertEquals(t.saved[0].body.p_generated_at, '2026-12-30T10:00:00.123456+00:00', name)
  }
})

Deno.test('a call for the time that hangs is left after two seconds, twice', async () => {
  const held: ReturnType<typeof setTimeout>[] = []
  const hang = () => new Promise<Response>((r) => { held.push(setTimeout(() => r(Response.json(pg(0))), 60_000)) })
  try {
    const before = Date.now()
    const s = server({ starts: [hang] })
    assertEquals((await call(s)).status, 200)
    const took = Date.now() - before
    assert(took >= 3_900 && took < 8_000, `took ${took} ms`)
    assertEquals([s.asks.length, s.dropped, s.saved.length], [2, 2, 1], 'neither call is left open')
    // Its clock is read after the wait: a change that landed during it is one this build does read.
    assert(Date.parse(s.saved[0].body.p_generated_at as string) >= before + 3_900)
  } finally {
    held.forEach(clearTimeout)
  }
})

Deno.test('a bad sign in answers 401, whatever the call for the time did', async () => {
  for (const starts of [undefined, [down]]) {
    const s = server({ badSignIn: true, starts })
    const r = await call(s)
    assertEquals([r.status, r.body, s.reads, s.saved.length], [401, { error: 'Unauthorized' }, 0, 0])
  }
})

Deno.test('what stands for an unsaved build: the same facts, or nothing', () => {
  const card = (finding: Row) => ({ rank: 0, text: 'x', finding }) as unknown as CachedEntry
  const red: Row = { type: 'incident_red_flag', incidentType: 'vomit', priorityClass: 'safety', tier: 'call_now', flags: ['blood'], tierReadIso: '2026-01-02T00:00:00Z', flaggedIncidentCount: 2 }
  const cat: Row = { type: 'intake_decline', trigger: 'consecutive_low', priorityClass: 'safety', lastGoodMealIso: '2026-01-02T00:00:00Z' }
  const trial = (comparisonDirection: string) => ({ type: 'trial_response', priorityClass: 'insight', comparisonDirection })
  const gap = { type: 'gap_shortening', symptomType: 'vomit', priorityClass: 'insight' }
  const cases: [string, Row[], Row[], boolean][] = [
    ['nothing found, nothing stands', [], [], true],
    ['the same warning, its keys in another order', [Object.fromEntries(Object.entries(red).reverse())], [red], true],
    ['beside another', [cat, red], [red], true],
    ['another warning is not this one', [cat], [red], false],
    ['a softer call', [{ ...red, tier: 'call_today' }], [red], false],
    ['an older call', [{ ...red, tierReadIso: '2026-01-01T00:00:00Z' }], [red], false],
    ['fewer photos', [{ ...red, flaggedIncidentCount: 1 }], [red], false],
    ['a later last good meal', [{ ...cat, lastGoodMealIso: '2026-01-02T09:00:00Z' }], [cat], false],
    ['quieted by a care state', [{ ...red, careState: { state: 'with_vet' } }], [red], false],
    ['a rise ranked as an insight', [], [gap], false],
    ['a trial going up', [trial('fewer_during_trial')], [trial('more_during_trial')], false],
    ['a good line is no warning', [], [{ type: 'reflection', priorityClass: 'insight' }, trial('fewer_during_trial')], true],
  ]
  const row = (f: Row[], startMs = 1000, lifeMs = 24 * HOUR) => ({ findings: f.map(card), generated_at: new Date(startMs).toISOString(), expires_at: new Date(startMs + lifeMs).toISOString() })
  for (const [name, there, here, want] of cases) assertEquals(standsForUnsaved(row(there), { cards: here.map(card), startMs: 0, endMs: null }), want, name)
  // Its end: a row that outlives an early one loses the early re-check (an hour, or a cat's floor).
  const ends = (startMs: number, lifeMs: number) => standsForUnsaved(row([], startMs, lifeMs), { cards: [], startMs: 0, endMs: 3 * HOUR })
  assertEquals([ends(1000, 24 * HOUR), ends(HOUR, 2 * HOUR), ends(HOUR, 3 * HOUR), ends(HOUR, 3 * HOUR + 1)], [false, true, true, false])
  // The owner can write the row.
  for (const bad of [{ ...row([]), findings: null }, { ...row([]), expires_at: 'never' }, { ...row([]), findings: [null] }]) {
    assertEquals(standsForUnsaved(bad as never, { cards: [card(red)], startMs: 0, endMs: HOUR }), false)
  }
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
