// The function end to end over a fake database and a fake model (CUL-3338; spec §9 criterion 19;
// the privacy list on CUL-3338). Every read, write and request is recorded, so a test can say
// what did NOT happen.

import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { assert, assertEquals, assertNotEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts'
import { RECORD_READING_COPY_VERSION } from './gate.ts'
import { buildSheet } from './facts.ts'
import { DAY_MS, makeHandler, MAX_AGE_MS, sheetHash } from './index.ts'
import { logEvent } from './log.ts'
import { callModel, SECOND_LOOK_MODEL, secondLookPasses, WRITER_MODEL } from './model.ts'
import { stateOf, unnamed } from './sources.ts'
import { NOW, Pet, rowOf, TZ } from './pets.testutil.ts'

type Row = Record<string, unknown>
const UID = '0a0a0a0a-0000-4000-8000-000000000001'
const OTHER = '0b0b0b0b-0000-4000-8000-000000000002'
const PET = '1a1a1a1a-0000-4000-8000-000000000001'
const OTHERS_PET = '1b1b1b1b-0000-4000-8000-000000000002'

interface State {
  uid: string | null
  now: number
  tables: Record<string, Row[]>
  calls: { table: string; op: string; columns: string; filters: string[] }[]
  rpcs: number
  /** Answers the counter in place of the real one (031), which counts in `ai_usage`. */
  usage?: { data: unknown; error: unknown }
  fail: Set<string>
  /** Says a pull holds one row more than it returns. */
  short?: string
  writeError?: string
  sent: { model: string; body: string }[]
  draft: unknown
  look: (lines: number) => unknown
  status: number
  /** Runs as the writer is called: what happens while the model thinks. */
  during?: () => void
}

class Query {
  private f: ((r: Row) => boolean)[] = []
  private filters: string[] = []
  private op = 'select'
  private columns = ''
  private values: Row = {}
  private one = false
  constructor(private s: State, private table: string) {}
  select(c = '*') { this.columns = c; return this }
  upsert(v: Row) { this.op = 'upsert'; this.values = v; return this }
  delete() { this.op = 'delete'; return this }
  private on(name: string, col: string, val: unknown, test: (v: unknown) => boolean) { this.filters.push(`${name} ${col} ${String(val)}`); this.f.push((r) => test(r[col])); return this }
  eq(c: string, v: unknown) { return this.on('eq', c, v, (x) => x === v) }
  neq(c: string, v: unknown) { return this.on('neq', c, v, (x) => x !== v) }
  is(c: string, v: null) { return this.on('is', c, v, (x) => (x ?? null) === v) }
  in(c: string, v: unknown[]) { return this.on('in', c, v, (x) => v.includes(x)) }
  private sorts: [string, boolean][] = []
  private most: number | null = null
  order(c: string, o?: { ascending?: boolean }) { this.sorts.push([c, o?.ascending !== false]); return this }
  limit(n: number) { this.most = n; return this }
  range(from: number, to: number) { this.page = [from, to]; return this }
  private page: [number, number] | null = null
  maybeSingle() { this.one = true; return this }
  then<T>(ok: (v: unknown) => T, no?: (e: unknown) => T) { return Promise.resolve().then(() => this.run()).then(ok, no) }
  private run() {
    this.s.calls.push({ table: this.table, op: this.op, columns: this.columns, filters: this.filters })
    if (this.s.fail.has(this.table)) return { data: null, error: { message: 'PLANTED-DB-ERROR', details: 'PLANTED-DETAIL' }, count: null }
    const rows = (this.s.tables[this.table] ??= [])
    const hit = rows.filter((r) => this.f.every((t) => t(r)))
    if (this.table === 'ai_usage') {
      for (const [c, up] of [...this.sorts].reverse()) hit.sort((a, b) => (String(a[c]) < String(b[c]) ? -1 : 1) * (up ? 1 : -1))
      if (this.most !== null) hit.splice(this.most)
    }
    if (this.op === 'upsert') {
      if (this.s.writeError) return { data: null, error: { message: this.s.writeError, details: 'PLANTED-DETAIL' } }
      this.s.tables[this.table] = [...rows.filter((r) => r.pet_id !== this.values.pet_id), { ...this.values, written_at: new Date(this.s.now).toISOString() }]
      return { data: null, error: null }
    }
    if (this.op === 'delete') { this.s.tables[this.table] = rows.filter((r) => !hit.includes(r)); return { data: null, error: null } }
    if (this.one) return { data: hit[0] ?? null, error: null }
    return { data: this.page ? hit.slice(this.page[0], this.page[1] + 1) : hit, error: null, count: hit.length + (this.s.short === this.table ? 1 : 0) }
  }
}

const signal = (findings: unknown[], hours = 5): Row => ({ pet_id: PET, findings, generated_at: new Date(NOW - 3_600_000).toISOString(), expires_at: new Date(NOW + hours * 3_600_000).toISOString() })
const WEIGHT = { rank: 0, text: '8.1 lb on Nov 14, down from 9.7 lb on Jun 15. Worth booking a vet visit.', finding: { type: 'weight_loss', priorityClass: 'safety' } }

const DRAFT = { summary: ['{pet} had {vomit_visit}, and {vomit_total}.'], more: ['You wrote {note_1}.', "{pet}'s record also lists {meals}."], notes: [], chapters: [] }
const usual = () => new Pet().meals(90, 0).signs('vomit', [70, 60, 50, 45]).sign('vomit', 20, 'Yellow with foam').exam('2026-11-14')

function scene(p: Pet = usual(), over: Partial<State> = {}): State {
  return {
    uid: UID, now: NOW, calls: [], rpcs: 0, fail: new Set(), sent: [], status: 200,
    draft: DRAFT, look: (n) => ({ lines: Array.from({ length: n }, (_, i) => ({ line: i + 1, problem: 'none' })) }),
    tables: {
      ai_consent: [{ user_id: UID, scope: 'ai_boundary', granted: true, copy_version: 'x' }, { user_id: UID, scope: 'record_reading', granted: true, copy_version: RECORD_READING_COPY_VERSION }],
      app_config: [{ key: 'record_ai', value: { enabled: false, allowlist: [UID] } }],
      pets: [{ id: PET, user_id: UID, name: p.name, sex: p.sex }, { id: OTHERS_PET, user_id: OTHER, name: 'PLANTED-OTHER-PET', sex: 'male' }],
      ai_signals: [signal([])],
      events: [
        ...p.entries.map((e) => ({ ...rowOf(e, PET, UID) })),
        { id: 'look-1', pet_id: PET, event_type: 'check_in', occurred_at: new Date(NOW - DAY_MS).toISOString(), notes: 'PLANTED-LOOK-NOTE', deleted_at: null },
        { id: 'gone-1', pet_id: PET, event_type: 'vomit', occurred_at: new Date(NOW - DAY_MS).toISOString(), notes: 'PLANTED-DELETED-NOTE', deleted_at: new Date(NOW).toISOString() },
        { id: 'other-1', pet_id: OTHERS_PET, event_type: 'vomit', occurred_at: new Date(NOW - DAY_MS).toISOString(), notes: 'PLANTED-OTHER-NOTE', deleted_at: null },
      ],
      medications: [], feeding_arrangements: [], diet_trials: [], record_summaries: [],
      vet_visits: p.exams.map((d, i) => ({ id: `v${i}`, pet_id: PET, visited_at: d, channel: 'in_clinic', deleted_at: null })),
    },
    ...over,
  }
}

/** `record_ai_usage` (047's body): one more on today's row, then the day's count and the month's sum. */
function count(s: State, a: { p_function: string; p_scope_id: string }) {
  const day = new Date(s.now).toISOString().slice(0, 10)
  const all = (s.tables.ai_usage ??= [])
  const mine = all.filter((r) => r.user_id === s.uid && r.function === a.p_function && r.scope_id === a.p_scope_id)
  let today = mine.find((r) => r.day === day)
  if (!today) { today = { user_id: s.uid, function: a.p_function, scope_id: a.p_scope_id, day, count: 0 }; all.push(today); mine.push(today) }
  today.count = Number(today.count) + 1
  const month = mine.filter((r) => String(r.day) >= `${day.slice(0, 7)}-01`).reduce((n, r) => n + Number(r.count), 0)
  return { data: [{ day_count: today.count, month_count: month }], error: null }
}

async function ask(s: State, action: string, body: Row = {}): Promise<{ status: number; body: Row }> {
  // The counter and its rows are the caller's own: the service role has no uid to count under.
  const as = (role: 'user' | 'admin') => ({
    from: (t: string) => { assertEquals(role, t === 'ai_usage' ? 'user' : 'admin', t); return new Query(s, t) },
    rpc: (_name: string, a: { p_function: string; p_scope_id: string }) => { assertEquals(role, 'user'); s.rpcs++; return Promise.resolve(s.usage ?? count(s, a)) },
    auth: { getUser: () => Promise.resolve(s.uid ? { data: { user: { id: s.uid } }, error: null } : { data: { user: null }, error: { message: 'no' } }) },
  }) as unknown as SupabaseClient
  const fetchImpl = ((_u: string, init?: RequestInit) => {
    const text = String(init?.body)
    const b = JSON.parse(text) as { model: string; messages: { content: string }[] }
    s.sent.push({ model: b.model, body: text })
    if (s.status !== 200) return Promise.resolve(new Response('PLANTED-MODEL-ERROR', { status: s.status }))
    let out: unknown
    if (b.model === WRITER_MODEL) { s.during?.(); out = s.draft } else out = s.look((b.messages[0].content.match(/"line": \d+/g) ?? []).length)
    return Promise.resolve(Response.json({ model: b.model, stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(out) }] }))
  }) as typeof fetch
  const handler = makeHandler({ clients: () => ({ user: as('user'), admin: as('admin') }), fetchImpl, now: () => s.now })
  const res = await handler(new Request('http://localhost/summarize-record', {
    method: 'POST', headers: { Authorization: 'Bearer t', 'Content-Type': 'application/json' }, body: JSON.stringify({ action, pet_id: PET, timezone: TZ, unsent_rows: false, ...body }),
  }))
  return { status: res.status, body: await res.json() }
}
const stored = (s: State): Row | undefined => s.tables.record_summaries[0]
const mine = (s: State) => s.tables.events.filter((e) => e.pet_id === PET && e.event_type !== 'check_in' && !e.deleted_at)
async function written(p?: Pet): Promise<State> {
  const s = scene(p)
  const r = await ask(s, 'write')
  assertEquals(r.body, { ok: true, written: '2026-12-21' })
  s.sent = []; s.calls = []; s.rpcs = 0
  return s
}

Deno.test('writes a checked answer, and read returns it without a model call', async () => {
  const s = scene()
  const w = await ask(s, 'write')
  assertEquals(w.body, { ok: true, written: '2026-12-21' })
  assertEquals(s.sent.map((x) => x.model), [WRITER_MODEL, SECOND_LOOK_MODEL])
  const row = stored(s)!
  assertEquals((row.note_quotes as Row[]).map((q) => q.quote), ['Yellow with foam'])
  assert((row.facts as Row[]).slice(1).every((f) => ['vomit_visit', 'vomit_total', 'note_1', 'meals'].includes(String(f.id))), 'a fact nobody cited was stored')
  s.sent = []
  const r = await ask(s, 'read')
  assertEquals(r.body.ok, true)
  // Pass 3, B7: the phone counts again in the zone these were counted in.
  assertEquals(r.body.timezone, TZ)
  // Pass 4, 7: and draws it only beside the Signal it was judged beside.
  assertEquals(r.body.signal_at, s.tables.ai_signals[0].generated_at)
  assertEquals(s.sent, [])
  assert(JSON.stringify(r.body.answer).includes('Yellow with foam'))
})

// ── Criterion 19, and the order of the gate ──────────────────────────────────────

Deno.test('with no yes on file, nothing of the owner’s is read, nothing is sent and nothing is written', async () => {
  const yes = (scope: string, over: Row = {}) => ({ user_id: UID, scope, granted: true, copy_version: RECORD_READING_COPY_VERSION, ...over })
  const cases: [string, Row[]][] = [
    ['no rows', []],
    ['only the boundary', [yes('ai_boundary')]],
    ['only the reading', [yes('record_reading')]],
    ['a no to the boundary', [yes('ai_boundary', { granted: false }), yes('record_reading')]],
    ['a no to the reading', [yes('ai_boundary'), yes('record_reading', { granted: false })]],
    ['a yes to older words', [yes('ai_boundary'), yes('record_reading', { copy_version: '2026-01-01' })]],
    ['somebody else’s yes', [yes('ai_boundary', { user_id: OTHER }), yes('record_reading', { user_id: OTHER })]],
    ['a word for yes', [yes('ai_boundary', { granted: 'true' }), yes('record_reading')]],
  ]
  for (const [name, rows] of cases) for (const action of ['read', 'write']) {
    const s = scene()
    s.tables.ai_consent = rows
    const r = await ask(s, action)
    assertEquals(r.body, { ok: false, reason: 'consent_needed' }, name)
    assertEquals([s.sent.length, s.rpcs, s.tables.record_summaries.length], [0, 0, 0], name)
    assertEquals([...new Set(s.calls.map((c) => c.table))], ['ai_consent'], name)
  }
  const s = scene(undefined, { fail: new Set(['ai_consent']) })
  assertEquals((await ask(s, 'write')).body.reason, 'consent_needed')
  assertEquals(s.sent, [])
})

Deno.test('a yes withdrawn, or a quoted note deleted, while the model writes: no further request and no row (B1)', async () => {
  const refusedDraft = { ...DRAFT, more: ['{pet} is fine, {meals}.'] }
  const quoted = (s: State) => mine(s).find((e) => e.notes === 'Yellow with foam')!
  const stops: [string, string, (s: State) => void][] = [
    ['the reading', 'consent_needed', (s) => { s.tables.ai_consent[1].granted = false }],
    ['the boundary', 'consent_needed', (s) => { s.tables.ai_consent[0].granted = false }],
    ['the note deleted', 'source_gone', (s) => { quoted(s).deleted_at = 'x' }],
    ['the note changed', 'source_gone', (s) => { quoted(s).notes = 'Yellow' }],
  ]
  for (const [name, reason, stop] of stops) for (const draft of [DRAFT, refusedDraft]) {
    const s = scene(undefined, { draft })
    s.during = () => stop(s)
    assertEquals((await ask(s, 'write')).body.reason, reason, name)
    assertEquals([s.sent.length, stored(s)], [1, undefined], `${name}: something was sent after it`)
  }
  // A no that lands during the second look sends nothing more and saves nothing.
  const s = scene()
  s.look = (n) => { s.tables.ai_consent[1].granted = false; return { lines: Array.from({ length: n }, (_, i) => ({ line: i + 1, problem: 'none' })) } }
  assertEquals((await ask(s, 'write')).body.reason, 'consent_needed')
  assertEquals([s.sent.length, stored(s)], [2, undefined])
})

Deno.test('a child row or a food that is not this owner’s gives no name, rating or dose (B2)', async () => {
  const p = usual().dose(5, 'Motozol')
  const s = scene(p)
  for (const e of mine(s)) {
    for (const m of e.meals as { food_items: Row }[]) { m.food_items.created_by_user_id = OTHER; m.food_items.product_name = 'PLANTED-FOOD' }
    for (const m of e.medication_administrations as { medication_items: Row }[]) { m.medication_items.created_by_user_id = OTHER; m.medication_items.generic_name = 'PLANTED-DRUG' }
  }
  s.draft = { summary: ['{pet} had {vomit_visit}, and {vomit_total}.'], more: [], notes: [], chapters: [] }
  assertEquals((await ask(s, 'write')).body.ok, true)
  assert(!/PLANTED/.test(s.sent.map((x) => x.body).join() + JSON.stringify(stored(s))))
  // Another pet's meal, dose and weigh-in hung on this pet's entries.
  const t = scene(usual().dose(5, 'Motozol').weigh(20, 4).weigh(3, 5))
  for (const e of mine(t)) for (const k of ['meals', 'medication_administrations', 'weight_checks']) for (const c of e[k] as Row[]) { c.pet_id = OTHERS_PET; if (k === 'meals') c.intake_rating = 'refused' }
  t.draft = s.draft
  assertEquals((await ask(t, 'write')).body.ok, true)
  const sent = JSON.parse(t.sent[0].body).messages[0].content as string
  assert(!/refused|Motozol|Whitefish| lb /.test(sent.slice(0, sent.indexOf('</facts>'))), 'another pet’s row was counted')
})

Deno.test('a mixed bowl: a component on another pet is absent, and another account’s food has no name or label (B2)', async () => {
  const bowl = (components: Row[]) => {
    const s = scene()
    // The bowl is every meal since the visit, so its foods lead the list of foods.
    for (const e of mine(s).filter((e) => e.event_type === 'meal' && String(e.occurred_at) > '2026-11-20')) {
      (e.meals as Row[])[0].component_count = components.length
      e.meal_components = components.map((c, i) => ({ id: `${e.id}-${i}`, pet_id: PET, position: i, share: null, share_source: 'unknown', amount_value: null, amount_unit: null, updated_at: '2026-11-20T00:00:00Z', deleted_at: null, ...c }))
    }
    s.draft = { summary: ['{pet} had {vomit_visit}, and {vomit_total}.'], more: [], notes: [], chapters: [] }
    return s
  }
  const food = (id: string, name: string, owner = UID) => ({ food_item_id: id, food_label: name, food_items: { id, brand: null, product_name: name, food_type: 'meal', created_by_user_id: owner } })
  const good = bowl([food('f1', 'PLANTED Hen'), food('f2', 'PLANTED Rabbit')])
  assertEquals((await ask(good, 'write')).body.ok, true)
  assert(good.sent[0].body.includes('more than one food first logged on Nov'), 'the bowl is not read: the case is vacuous')
  const bad = bowl([food('f1', 'PLANTED Hen'), { ...food('f3', 'PLANTED bowl'), pet_id: OTHERS_PET }])
  assertEquals((await ask(bad, 'write')).body.ok, true)
  assert(bad.sent[0].body.includes('a food first logged on Nov'), 'another pet’s component was counted')
  for (const x of [good, bad]) assert(!/PLANTED/.test(x.sent.map((y) => y.body).join() + JSON.stringify(stored(x))))
})

Deno.test('the exact columns read, so a new one is argued here', async () => {
  const s = scene()
  await ask(s, 'write')
  const cols = (t: string) => [...new Set(s.calls.filter((c) => c.table === t && c.op === 'select').map((c) => c.columns))]
  assertEquals(cols('events'), [
    'id, event_type, occurred_at, notes, ' +
    'meals(pet_id, food_item_id, intake_rating, component_count, food_items(id, food_type, created_by_user_id)), ' +
    'meal_components(pet_id, id, position, food_item_id, food_label, share, share_source, amount_value, amount_unit, updated_at, deleted_at, food_items(id, food_type, created_by_user_id)), ' +
    'weight_checks(pet_id, weight_kg), ' +
    'medication_administrations!medication_administrations_event_id_fkey(pet_id, medication_id, medication_item_id, adherence, medication_items(generic_name, created_by_user_id))',
    'id, notes',
  ])
  // Tested here and never sent (CUL-3585).
  assertEquals(cols('event_ai_analysis'), ['event_id, colour, stool_colour, stool_blood_type, blood_present, stool_blood_present, foreign_material_present, foreign_material_note, description, edited_at'])
  assertEquals(['medications', 'feeding_arrangements', 'vet_visits', 'diet_trials', 'ai_signals', 'pets'].map(cols), [
    ['id, medication_item_id, drug_name'], ['id, food_item_id, active_from, active_until, created_at, ended_at'], ['id, visited_at'],
    ['id, started_at, ended_at, completed_at, target_duration_days'], ['findings, expires_at, generated_at'], ['id, user_id, name, sex'],
  ])
})

Deno.test('the gate, one refusal at a time, each before anything after it', async () => {
  const run = async (s: State, reason: string, tables: string[]) => {
    const r = await ask(s, 'write')
    assertEquals(r.body.reason, reason)
    assertEquals([...new Set(s.calls.map((c) => c.table))], tables)
    assertEquals([s.sent.length, s.rpcs], [0, 0])
  }
  const off = scene(); off.tables.app_config = [{ key: 'record_ai', value: { enabled: false, allowlist: [] } }]
  await run(off, 'flag_off', ['ai_consent', 'app_config'])
  const missing = scene(); missing.tables.app_config = []
  await run(missing, 'flag_off', ['ai_consent', 'app_config'])
  await run(scene(undefined, { fail: new Set(['app_config']) }), 'flag_off', ['ai_consent', 'app_config'])
  await run(scene(undefined, { fail: new Set(['pets']) }), 'not_found', ['ai_consent', 'app_config', 'pets'])
  const signedOut = scene(undefined, { uid: null })
  assertEquals((await ask(signedOut, 'write')).status, 401)
  assertEquals(signedOut.calls, [])
})

Deno.test('another account’s pet, a missing one and a malformed id are one answer, and nothing about them is read', async () => {
  for (const pet_id of [OTHERS_PET, '1c1c1c1c-0000-4000-8000-000000000009', 'x', null, { id: PET }]) for (const action of ['read', 'write']) {
    const s = scene()
    s.tables.record_summaries = [{ pet_id: OTHERS_PET, answer: 'PLANTED-OTHER-ANSWER' }]
    const r = await ask(s, action, { pet_id })
    assertEquals([r.status, r.body], [404, { ok: false, reason: 'not_found', error: 'not_found' }])
    assert(s.calls.every((c) => ['ai_consent', 'app_config', 'pets'].includes(c.table)))
    for (const c of s.calls.filter((c) => c.table === 'pets')) assert(c.filters.includes(`eq user_id ${UID}`), 'the pet is asked for without its owner')
    assertEquals(s.sent, [])
  }
})

Deno.test('every read of the record names the pet, leaves out looks and deleted entries, and none of them is sent', async () => {
  const s = scene()
  await ask(s, 'write')
  for (const c of s.calls.filter((c) => !['ai_consent', 'app_config', 'pets', 'ai_usage'].includes(c.table) && c.op === 'select')) assert(c.filters.includes(`eq pet_id ${PET}`), c.table)
  const events = s.calls.find((c) => c.table === 'events')!
  assert(events.filters.includes('neq event_type check_in') && events.filters.includes('is deleted_at null'))
  assert(!s.calls.some((c) => c.table === 'looks' || /looks/.test(c.columns)))
  const sent = s.sent.map((x) => x.body).join('\n')
  assert(!/PLANTED/.test(sent), 'something that is not this record was sent')
  for (const id of [PET, UID, ...mine(s).map((e) => String(e.id))]) assert(!sent.includes(id), 'an id was sent')
})

Deno.test('no action, no zone, or entries still on the phone: nothing', async () => {
  for (const b of [{ timezone: 'Mars/Base' }, { timezone: undefined }, { unsent_rows: undefined }, { unsent_rows: 'no' }]) assertEquals((await ask(scene(), 'write', b)).status, 400)
  assertEquals((await ask(scene(), 'summarize')).status, 400)
  const s = scene()
  assertEquals((await ask(s, 'write', { unsent_rows: true })).body.reason, 'unsent')
  assertEquals(s.sent, [])
  assertEquals((await ask(await written(), 'read', { unsent_rows: true })).body.reason, 'unsent')
})

// ── The warning ──────────────────────────────────────────────────────────────────

Deno.test('a warning that can’t be read, or isn’t known, means no AI', async () => {
  const bad: [string, Partial<State>, Row[] | null][] = [
    ['warning_unread', {}, []],
    ['warning_unread', { fail: new Set(['ai_signals']) }, null],
    ['warning_unread', {}, [signal([], -1)]],
    ['warning_unread', {}, [{ ...signal([]), findings: null }]],
    ['warning_unread', {}, [signal([{ text: 'x' }])]],
    ['warning_unread', {}, [signal([{ text: '', finding: { type: 'weight_loss', priorityClass: 'safety' } }])]],
    ['warning_unread', {}, [signal([{ text: 'x', finding: { type: 'weight_loss' } }])]],
    ['warning_unknown', {}, [signal([{ text: 'x', finding: { type: 'brand_new', priorityClass: 'safety' } }])]],
  ]
  for (const [reason, over, rows] of bad) {
    const s = scene(undefined, over)
    if (rows) s.tables.ai_signals = rows
    assertEquals((await ask(s, 'write')).body.reason, reason)
    assertEquals([s.sent.length, s.rpcs], [0, 0])
  }
})

Deno.test('the second look reads the warning’s own words, and what the warning covers never reaches the writer', async () => {
  const s = scene(usual().weigh(80, 4.4).weigh(10, 3.7))
  s.tables.ai_signals = [signal([WEIGHT])]
  s.draft = { summary: ['{pet} had {vomit_visit}, and {vomit_total}.'], more: [], notes: [], chapters: [] }
  assertEquals((await ask(s, 'write')).body.ok, true)
  assert(!/ lb|meals logged|Whitefish/.test(s.sent[0].body))
  assert(s.sent[1].body.includes('8.1 lb on Nov 14'))
})

Deno.test('CUL-3445: a food or medicine a warning names is not named to the second model, and the rest of its words stand', async () => {
  const eating = { type: 'intake_decline', priorityClass: 'safety', refusedFoodLabel: 'Belly $& Soother' }
  const ate = 'Juniper just turned down Belly $& Soother, which Juniper normally eats, and hasn’t eaten well in 24 hours — call your vet today.'
  const care = { type: 'symptom_worsening', symptomType: 'itch', priorityClass: 'safety', careState: { source: 'vet_started_course' } }
  const said = 'Juniper’s itching, your vet knows. You said Juniper’s vet started Belly Soother for it. 3 since Dec 1.'
  const s = scene()
  s.tables.ai_signals = [signal([{ text: ate, finding: eating }, { text: said, finding: care }])]
  s.draft = { summary: ['{pet} had {vomit_visit}, and {vomit_total}.'], more: [], notes: [], chapters: [] }
  assertEquals((await ask(s, 'write')).body.ok, true)
  assertEquals(s.sent.length, 2)
  assert(!/Soother/.test(s.sent.map((x) => x.body).join()))
  assert(s.sent[1].body.includes('just turned down a food they usually finish, which Juniper normally eats, and hasn’t eaten well in 24 hours — call your vet today.'))
  assert(s.sent[1].body.includes('your vet knows. You said Juniper’s vet started the medication for it. 3 since Dec 1.'))
  // Nothing else moves, and a name that is there but not where the engine puts it leaves the warning unread.
  for (const t of ['You said Juniper’s vet started the trial for it.', 'Vomiting on 6 of the last 14 days.']) assertEquals(unnamed({}, t), t)
  assertEquals(unnamed({ refusedFoodLabel: 'a' }, 'Juniper just turned down a, which Juniper normally eats.'), 'Juniper just turned down a food they usually finish, which Juniper normally eats.')
  const both = 'Our vet started this for it. Belly Soother'
  assertEquals(unnamed({ refusedFoodLabel: both }, `Juniper just turned down ${both}, which Juniper normally eats.`), 'Juniper just turned down a food they usually finish, which Juniper normally eats.')
  assertEquals(unnamed(eating, 'Juniper left the Belly $& Soother.'), null)
})

Deno.test('CUL-3445: an answer stored with a name in it goes at its first read', async () => {
  const s = await written()
  const built = buildSheet(usual().record(), { asOfMs: NOW, tz: TZ }, [])
  assert(built.ok)
  assertEquals(await sheetHash(built.sheet, []), stored(s)!.facts_hash, 'not the sheet the answer was written from: the case is vacuous')
  // As the code before this wrote one: the same record, over a sheet with a food's own line on it.
  const named = { ...built.sheet, facts: [...built.sheet.facts, { id: 'food_1', classes: ['food' as const], parts: [{ t: 'Belly Soother, logged 76 times' }] }] }
  stored(s)!.facts_hash = await sheetHash(named, [])
  assertEquals((await ask(s, 'read')).body, { ok: false, reason: 'facts_changed' })
  assertEquals([stored(s), s.sent.length], [undefined, 0])
})

Deno.test('one line the second look objects to, or a reply it can’t trust, and nothing is written', async () => {
  const none = (n: number) => Array.from({ length: n }, (_, i) => ({ line: i + 1, problem: 'none' }))
  const looks: State['look'][] = [
    (n) => ({ lines: none(n).map((l, i) => (i === 0 ? { ...l, problem: 'warning' } : l)) }),
    (n) => ({ lines: none(n).map((l, i) => (i === n - 1 ? { ...l, problem: 'reassures' } : l)) }),
    (n) => ({ lines: none(n - 1) }), (n) => ({ lines: none(n + 1) }), (n) => ({ lines: none(n).map((l) => ({ ...l, line: 1 })) }),
    () => ({ lines: [] }), () => ({}), () => null, () => 'fine',
  ]
  for (const look of looks) {
    const s = scene(undefined, { look })
    assertEquals((await ask(s, 'write')).body.reason, 'second_look')
    assertEquals(s.sent.length, 2, 'it asked again until it heard yes')
    assertEquals(stored(s), undefined)
  }
  assertEquals(secondLookPasses({ lines: [] }, 0), false)
  assertEquals(secondLookPasses({ lines: [{ line: 1, problem: 'none' }, { line: 1, problem: 'none' }, { line: 2, problem: 'none' }] }, 2), false, 'a line judged twice')
})

// ── The draft ────────────────────────────────────────────────────────────────────

Deno.test('a draft that breaks a rule is thrown away, three times at most, and never stored', async () => {
  const s = scene(undefined, { draft: { ...DRAFT, more: ['{pet} is fine, {meals}.'] } })
  assertEquals((await ask(s, 'write')).body, { ok: false, reason: 'rejected' })
  assertEquals(s.sent.map((x) => x.model), [WRITER_MODEL, WRITER_MODEL, WRITER_MODEL])
  assert(s.sent[1].body.includes('is not an allowed word'))
  assertEquals([stored(s), s.rpcs], [undefined, 1])
})

Deno.test('a model that fails, stops early or answers as another model writes nothing', async () => {
  const s = scene(undefined, { status: 529 })
  assertEquals((await ask(s, 'write')).body, { ok: false, reason: 'model_failed' })
  assertEquals([s.sent.length, stored(s)], [1, undefined])
  const says = (over: Row) => callModel({ model: 'asked' }, (() => Promise.resolve(Response.json({ model: 'asked', stop_reason: 'end_turn', content: [{ type: 'text', text: '{}' }], ...over }))) as unknown as typeof fetch)
  assertEquals(await says({}), { ok: true, json: {} })
  for (const over of [{ model: 'another' }, { stop_reason: 'max_tokens' }, { stop_reason: 'refusal' }, { content: [] }]) assertEquals((await says(over)).ok, false, JSON.stringify(over))
})

const used = (day: string, n: number, over: Row = {}): Row => ({ user_id: UID, function: 'record_summary', scope_id: PET, day, count: n, ...over })
/** Every day of NOW's month before today, at `n` asks each. */
const month = (n: number): Row[] => Array.from({ length: new Date(NOW).getUTCDate() - 1 }, (_, i) => used(`${new Date(NOW).toISOString().slice(0, 8)}${String(i + 1).padStart(2, '0')}`, n))

Deno.test('the cap: over it, unknown, or turned off, nothing is sent', async () => {
  const today = new Date(NOW).toISOString().slice(0, 10)
  const cases: [string, Partial<State>, Row[], string][] = [
    ['a fourth ask in a day', {}, [used(today, 3)], 'cap_reached'],
    ['the counter failed', { usage: { data: null, error: { message: 'x' } } }, [], 'cap_unknown'],
    ['the counter answered nothing', { usage: { data: [], error: null } }, [], 'cap_unknown'],
    ['the rows could not be read', { fail: new Set(['ai_usage']) }, month(10), 'cap_unknown'],
    ['the counter counted and no row is there', { usage: { data: [{ day_count: 1, month_count: 201 }], error: null } }, [], 'cap_unknown'],
  ]
  for (const [name, over, rows, reason] of cases) {
    const s = scene(undefined, over)
    s.tables.ai_usage = rows
    assertEquals((await ask(s, 'write')).body.reason, reason, name)
    assertEquals(s.sent, [], name)
  }
  const off = scene()
  off.tables.app_config.push({ key: 'ai_caps', value: { record_summary: { daily: 0 } } })
  assertEquals((await ask(off, 'write')).body.reason, 'cap_reached')
  const spent = scene()
  spent.tables.app_config.push({ key: 'ai_caps', value: { record_summary: { monthly: 40 } } })
  spent.tables.ai_usage = month(3)
  assertEquals((await ask(spent, 'write')).body.reason, 'cap_reached')
})

Deno.test('asks the daily limit refused do not use up the month (CUL-3564)', async () => {
  const s = scene()
  s.tables.ai_usage = month(10)
  assertEquals((await ask(s, 'write')).body.ok, true)
  assertEquals(s.calls.find((c) => c.table === 'ai_usage')?.filters, ['eq function record_summary', `eq scope_id ${PET}`])
})

Deno.test('a record that could not be read to its end gets nothing', async () => {
  for (const table of ['events', 'medications', 'feeding_arrangements', 'vet_visits', 'diet_trials']) {
    for (const over of [{ short: table }, { fail: new Set([table]) }]) {
      const s = scene(undefined, over)
      assertEquals((await ask(s, 'write')).body.reason, 'record_incomplete', table)
      assertEquals(s.sent, [])
    }
  }
  const s = scene()
  s.tables.events[3].occurred_at = 'soon'
  assertEquals((await ask(s, 'write')).body.reason, 'record_incomplete')
})

// ── What a stored answer must still be ───────────────────────────────────────────

Deno.test('a stored answer goes, row and all, once its words are no longer true', async () => {
  const quoted = (s: State) => mine(s).find((e) => e.notes === 'Yellow with foam')!
  const edits: [string, string, (s: State) => void][] = [
    ['the quoted entry deleted', 'quote_gone', (s) => { quoted(s).deleted_at = 'x' }],
    ['the quoted note changed', 'quote_gone', (s) => { quoted(s).notes = 'Yellow' }],
    ['a counted entry deleted', 'facts_changed', (s) => { mine(s).filter((e) => e.event_type === 'vomit')[0].deleted_at = 'x' }],
    ['a counted entry moved', 'facts_changed', (s) => { mine(s).filter((e) => e.event_type === 'vomit')[0].occurred_at = '2026-12-01T15:00:00Z' }],
    ['a late entry inside the span', 'facts_changed', (s) => { s.tables.events.push({ ...rowOf(new Pet().sign('vomit', 6).entries[0], PET, UID), id: 'late' }) }],
    ['a visit removed', 'facts_changed', (s) => { s.tables.vet_visits = [] }],
    ['an answer from other code', 'malformed', (s) => { (stored(s)!.answer as Row).version = 'record-0' }],
    ['a yes to other words', 'stale_wording', (s) => { stored(s)!.copy_version = '2026-01-01' }],
    ['no scope', 'malformed', (s) => { stored(s)!.facts = [] }],
  ]
  for (const [name, reason, edit] of edits) {
    const s = await written()
    edit(s)
    const r = await ask(s, 'read')
    assertEquals(r.body, { ok: false, reason }, name)
    assertEquals(stored(s), undefined, `${name}: the row stayed`)
    assertEquals(s.sent, [])
  }
})

Deno.test('a food renamed changes nothing: no answer holds its name (CUL-3445)', async () => {
  const s = await written()
  for (const e of mine(s)) for (const m of (e.meals ?? []) as { food_items: Row }[]) m.food_items.product_name = 'Another'
  assertEquals((await ask(s, 'read')).body.ok, true)
})

Deno.test('a stored answer hides, and stays, when something newer would make it comfort', async () => {
  const later = NOW + 3_600_000
  const add = (s: State, p: Pet) => { s.tables.events.push({ ...rowOf(p.entries[0], PET, UID), id: 'new', occurred_at: new Date(NOW + 60_000).toISOString() }) }
  const news: [string, (s: State) => void][] = [
    ['a new vomit', (s) => add(s, new Pet().sign('vomit', 0))],
    ['a meal refused', (s) => add(s, new Pet().meal(0, undefined, { rating: 'refused' }))],
    ['a weigh-in', (s) => add(s, new Pet().weigh(0, 4))],
    ['a dose refused', (s) => add(s, new Pet().dose(0, 'Motozol', 'refused'))],
    ['a dose missed', (s) => add(s, new Pet().dose(0, 'Motozol', 'missed'))],
    ['an entry under Other', (s) => add(s, new Pet().sign('other', 0, 'Seizure'))],
    ['a note of blood on a formed stool', (s) => add(s, new Pet().sign('stool_normal', 0, 'Bright red blood'))],
    ['a warning that was not there', (s) => { s.tables.ai_signals = [signal([WEIGHT])] }],
    ['a warning that grew more urgent', (s) => { s.tables.ai_signals = [signal([{ ...WEIGHT, finding: { ...WEIGHT.finding, tier: 'now' } }])] }],
    ['a visit since', (s) => { s.now = NOW + 2 * DAY_MS; s.tables.ai_signals = [signal([], 100)]; s.tables.vet_visits.push({ id: 'v9', pet_id: PET, visited_at: '2026-12-22', channel: 'in_clinic', deleted_at: null }) }],
    ['three days', (s) => { s.now = NOW + MAX_AGE_MS + 1; s.tables.ai_signals = [signal([], 100)] }],
  ]
  for (const [name, change] of news) {
    const s = await written()
    s.now = later
    change(s)
    assertEquals((await ask(s, 'read')).body, { ok: false, reason: 'out_of_date' }, name)
    assertNotEquals(stored(s), undefined, name)
  }
  const s = await written()
  s.now = later
  add(s, new Pet().meal(0))
  assertEquals((await ask(s, 'read')).body.ok, true, 'an ordinary meal took the answer down')
  const given = await written()
  given.now = later
  add(given, new Pet().dose(0))
  assertEquals((await ask(given, 'read')).body.ok, true, 'a dose given took the answer down')
})

Deno.test('an answer written beside a warning goes when that warning moves up', async () => {
  const s = scene()
  s.tables.ai_signals = [signal([{ ...WEIGHT, finding: { ...WEIGHT.finding, tier: 'soon' } }])]
  s.draft = { summary: ['{pet} had {vomit_visit}, and {vomit_total}.'], more: [], notes: [], chapters: [] }
  assertEquals((await ask(s, 'write')).body.ok, true)
  assertEquals((await ask(s, 'read')).body.ok, true)
  s.tables.ai_signals = [signal([{ ...WEIGHT, finding: { ...WEIGHT.finding, tier: 'now' } }])]
  assertEquals((await ask(s, 'read')).body, { ok: false, reason: 'out_of_date' })
})

Deno.test('a finding’s urgency is read whatever field holds it (adversarial pass 2, C)', () => {
  const cat = { type: 'intake_decline', priorityClass: 'safety', trigger: 'below_baseline', species: 'cat', daysBelowBaseline: 2, lastFullMealIso: '2026-12-19T10:00:00Z', refusedFoodLabel: 'Harbor Pate', noGoodMeal24h: false }
  const same = stateOf({ ...cat, daysBelowBaseline: 3, lastFullMealIso: '2026-12-18T10:00:00Z' })
  assertEquals(stateOf(cat), same, 'a count or a date moved it')
  assertEquals(stateOf({ ...cat, refusedFoodLabel: 'chicken' }), same, 'a food’s name was kept')
  assertEquals(stateOf({ flags: ['blood', 'Harbor Pate'] }), 'flags[blood]')
  assertNotEquals(stateOf({ ...cat, lastFullMealIso: null }), same, 'no full meal on record at all')
  for (const worse of [{ noGoodMeal24h: true }, { allRefused: true }, { trigger: 'hard_stop' }, { sustainedRefusal: { days: 3 } }, { tier: 'call_now' }, { careState: { state: 'returned' } }, { flags: ['blood'] }]) assertNotEquals(stateOf({ ...cat, ...worse }), same, JSON.stringify(worse))
})

Deno.test('a cat that stopped eating takes down an answer judged beside the milder warning', async () => {
  const eats = (o: Row) => signal([{ rank: 0, text: 'x', finding: { type: 'intake_decline', priorityClass: 'safety', species: 'cat', trigger: 'below_baseline', ...o } }])
  const s = scene()
  s.tables.ai_signals = [eats({})]
  s.draft = { summary: ['{pet} had {vomit_visit}, and {vomit_total}.'], more: [], notes: [], chapters: [] }
  assertEquals((await ask(s, 'write')).body.ok, true)
  s.tables.ai_signals = [eats({ noGoodMeal24h: true })]
  assertEquals((await ask(s, 'read')).body, { ok: false, reason: 'out_of_date' })
})

Deno.test('an eating warning that turns to “call today” by the clock alone takes the answer down (second look, 3)', async () => {
  // Good meal 23 hours before the write. The engine's row outlives the crossing here on purpose:
  // the clock must be enough without it.
  for (const field of ['lastGoodMealIso', 'lastFullMealIso']) {
    const s = scene()
    s.tables.ai_signals = [signal([{ rank: 0, text: 'x', finding: { type: 'intake_decline', priorityClass: 'safety', species: 'cat', trigger: 'below_baseline', noGoodMeal24h: false, [field]: new Date(NOW - 23 * 3_600_000).toISOString() } }], 100)]
    s.draft = { summary: ['{pet} had {vomit_visit}, and {vomit_total}.'], more: [], notes: [], chapters: [] }
    assertEquals((await ask(s, 'write')).body.ok, true)
    s.now = NOW + 30 * 60_000
    assertEquals((await ask(s, 'read')).body.ok, true, 'still inside the day')
    s.now = NOW + 2 * 3_600_000
    assertEquals((await ask(s, 'read')).body, { ok: false, reason: 'out_of_date' }, field)
  }
})

Deno.test('a warning row past its hour is unread on a read too', async () => {
  const s = await written()
  s.now = NOW + 6 * 3_600_000
  assertEquals((await ask(s, 'read')).body, { ok: false, reason: 'warning_unread' })
  assertNotEquals(stored(s), undefined)
})

Deno.test('reading a stored answer with the warning unread shows nothing and keeps the row', async () => {
  const s = await written()
  s.tables.ai_signals = []
  assertEquals((await ask(s, 'read')).body, { ok: false, reason: 'warning_unread' })
  assertNotEquals(stored(s), undefined)
})

Deno.test('a new one is written only when it is due', async () => {
  const s = await written()
  s.now = NOW + 3_600_000
  assertEquals((await ask(s, 'write')).body.reason, 'fresh')
  s.now = NOW + DAY_MS + 1
  s.tables.ai_signals = [signal([], 48)]
  assertEquals((await ask(s, 'write')).body.reason, 'unchanged')
  assertEquals([s.sent.length, s.rpcs], [0, 0])
  s.tables.events.push({ ...rowOf(new Pet().meal(0).entries[0], PET, UID), id: 'new', occurred_at: new Date(NOW + 60_000).toISOString() })
  assertEquals((await ask(s, 'write')).body.ok, true)
})

// The last meal is at 6 pm on Dec 21 and the answer at 9 pm.
const HOUR = 3_600_000
const lastMeal = NOW - 3 * HOUR
async function mealsStop(o: { doses?: boolean; findings?: unknown[]; draft?: unknown } = {}): Promise<State> {
  const s = scene()
  const sig = signal(o.findings ?? [], 100)
  s.tables.ai_signals = [sig]
  if (o.draft) s.draft = o.draft
  assertEquals((await ask(s, 'write')).body.ok, true)
  if (o.doses) for (const d of [1, 2, 3]) s.tables.events.push({ ...rowOf(new Pet().dose(0).entries[0], PET, UID), id: `dose-${d}`, occurred_at: new Date(NOW + d * DAY_MS - 12 * HOUR).toISOString() })
  s.sent = []; s.calls = []; s.rpcs = 0
  return s
}
const OWED = { ...DRAFT, summary: ['{pet} had {vomit_visit}, and {vomit_total}.', 'The record also has {last_meal}.'] }

Deno.test('meals stop: the answer goes once the last meal is owed, with nothing logged and with doses only (CUL-3475)', async () => {
  for (const doses of [false, true]) {
    const s = await mealsStop({ doses })
    s.now = lastMeal + 29 * HOUR // 11 pm on Dec 22: one day with no meal yet to end
    assertEquals((await ask(s, 'read')).body.ok, true, 'it went before the line was owed')
    for (const h of [30, 47, 60, 71]) {
      s.now = lastMeal + h * HOUR
      assertEquals((await ask(s, 'read')).body, { ok: false, reason: 'out_of_date' }, `${h} hours, doses ${doses}`)
      assertNotEquals(stored(s), undefined, 'the words were true when written')
    }
    assertEquals([s.sent.length, s.rpcs], [0, 0])
  }
})

Deno.test('the answer that replaces it holds the line, stands, and is not written again that day (CUL-3475)', async () => {
  for (const doses of [false, true]) {
    const s = await mealsStop({ doses })
    s.now = lastMeal + 47 * HOUR
    // A draft without the line is never stored, so the old words are not replaced by the same ones.
    assertEquals((await ask(s, 'write')).body, { ok: false, reason: 'rejected' })
    assertEquals((await ask(s, 'read')).body, { ok: false, reason: 'out_of_date' }, 'a failed rewrite brought the old words back')
    s.draft = OWED
    assertEquals((await ask(s, 'write')).body.ok, true, 'turned away as unchanged')
    s.sent = []; s.rpcs = 0
    for (const h of [48, 60, 70]) {
      s.now = lastMeal + h * HOUR
      const r = await ask(s, 'read')
      assertEquals(r.body.ok, true)
      assert(JSON.stringify(r.body.answer).includes('the last meal logged on Dec 21'))
      assertEquals((await ask(s, 'write')).body.reason, 'fresh')
    }
    s.now = lastMeal + 72 * HOUR
    assertEquals((await ask(s, 'read')).body.ok, true)
    // A dose since is something new, so a day later a new one may be written.
    if (!doses) assertEquals((await ask(s, 'write')).body.reason, 'unchanged')
    assertEquals([s.sent.length, s.rpcs], [0, 0], 'a paid call for an answer that already has the line')
  }
})

Deno.test('a plain last meal after the vet opener is asked for again, told why, and the summary still comes (CUL-3457)', async () => {
  // Doses every day and three meals in two months: the last meal is the only sign on the sheet.
  const rare = () => { const p = new Pet().meal(40).meal(20).meal(5); for (let a = 60; a >= 0; a--) p.dose(a); return p }
  const draft = (line: string) => ({ summary: [line], more: ['The record also lists {medicine_1}.'], notes: [], chapters: [] })
  const opened = draft('Worth telling your vet about is {last_meal}.'), bare = draft('The record shows {last_meal}.')
  const s = scene(rare())
  s.during = () => { s.draft = s.sent.length === 1 ? opened : bare }
  assertEquals((await ask(s, 'write')).body.ok, true)
  assertEquals(s.sent.map((x) => x.model), [WRITER_MODEL, WRITER_MODEL, SECOND_LOOK_MODEL])
  const asked = s.sent.map((x) => (JSON.parse(x.body) as { messages: { content: string }[] }).messages[0].content)
  assertEquals(asked[0].match(/"required": true,\s*"plain": true/g)?.length, 1, 'the writer was not told first')
  assert(asked[1].includes('{last_meal} is plain'), 'nor told why')
  const r = await ask(s, 'read')
  assertEquals(r.body.ok, true)
  assert(JSON.stringify(r.body.answer).includes('the last meal logged on Dec 16') && !JSON.stringify(r.body.answer).includes('telling your vet'))
  // An owner who logs meals keeps the opener, first time.
  const p = rare()
  for (let a = 40; a >= 5; a--) p.meal(a)
  const usualOwner = scene(p, { draft: { ...opened, more: [] } })
  assertEquals((await ask(usualOwner, 'write')).body.ok, true)
  assertEquals(usualOwner.sent.map((x) => x.model), [WRITER_MODEL, SECOND_LOOK_MODEL])
})

Deno.test('a meal just after midnight is owed at 47 hours too, and so is its rewrite (CUL-3475)', async () => {
  const p = new Pet().meals(90, 1).meal(0, undefined, { hour: 0.5 }).signs('vomit', [70, 60, 50, 45]).sign('vomit', 20, 'Yellow with foam').exam('2026-11-14')
  const s = await written(p)
  s.tables.ai_signals = [signal([], 100)]
  const last = NOW - 20.5 * HOUR // 12:30 am on Dec 21
  s.now = last + 46.9 * HOUR // still Dec 22
  assertEquals((await ask(s, 'read')).body.ok, true)
  s.now = last + 47 * HOUR
  assertEquals((await ask(s, 'read')).body, { ok: false, reason: 'out_of_date' })
  s.draft = OWED
  assertEquals((await ask(s, 'write')).body.ok, true)
  assertEquals((await ask(s, 'read')).body.ok, true)
})

Deno.test('an answer that gives the last meal’s date goes when a meal follows it, not a treat or a dose (CUL-3475)', async () => {
  const s = await mealsStop()
  s.now = lastMeal + 47 * HOUR
  s.draft = OWED
  assertEquals((await ask(s, 'write')).body.ok, true)
  s.sent = []; s.rpcs = 0
  const add = (id: string, p: Pet) => s.tables.events.push({ ...rowOf(p.entries[0], PET, UID), id, occurred_at: new Date(s.now + 60_000).toISOString() })
  add('treat', new Pet().meal(0, undefined, { treat: true })); add('dose', new Pet().dose(0))
  s.now += HOUR
  assertEquals((await ask(s, 'read')).body.ok, true)
  add('meal', new Pet().meal(0))
  s.now += HOUR
  assertEquals((await ask(s, 'read')).body, { ok: false, reason: 'out_of_date' })
  assertEquals((await ask(s, 'write')).body.reason, 'fresh')
  assertEquals([s.sent.length, s.rpcs], [0, 0])
})

Deno.test('CUL-3604, 3: an answer that prints when the last meal or dose was goes with the next one, and not with another', async () => {
  const gaps = () => { const p = usual(); p.entries = p.entries.filter((e) => !e.meal || e.ms < NOW - 40 * HOUR && Math.floor(e.ms / DAY_MS) % 5 !== 0 || e.ms > NOW - 30 * HOUR && e.ms < NOW - 25 * HOUR); return p.dose(5).dose(1).dose(9, 'Other').dose(2, 'Other') }
  const at = async (more: string, add: (p: Pet) => Pet, ms = HOUR) => {
    const s = scene(gaps())
    s.draft = { summary: ['{pet} had {vomit_visit}, and {vomit_total}.'], more: [more], notes: [], chapters: [] }
    assertEquals((await ask(s, 'write')).body.ok, true)
    const said = JSON.stringify((await ask(s, 'read')).body.answer)
    assert(said.includes('the last on Dec 20'), said)
    const e = add(new Pet()).entries[0]
    s.tables.events.push({ ...rowOf(e, PET, UID), id: 'new', occurred_at: new Date(NOW + ms).toISOString() })
    s.now = NOW + ms + 60_000
    return (await ask(s, 'read')).body
  }
  const meals = 'The record also lists {meals}.', dose = 'The record also lists {medicine_1}.'
  const gone = { ok: false, reason: 'out_of_date' }
  assertEquals([await at(meals, (p) => p.meal(0)), await at(dose, (p) => p.dose(0))], [gone, gone])
  // One with no medicine on record may be this one, and so may one under another name (CUL-3629).
  assertEquals(await at(dose, (p) => p.dose(0, 'Other')), gone)
  assertEquals(await at(dose, (p) => { p.dose(0); p.entries[0].dose!.drug = null; return p }), gone)
  for (const [line, add] of [[meals, (p: Pet) => p.dose(0)], [meals, (p: Pet) => p.meal(0, 'x', { treat: true })], [dose, (p: Pet) => p.meal(0)]] as const) assertEquals((await at(line, add)).ok, true)
})

Deno.test('under a weight warning the last meal is owed too, and under one about eating nothing is (CUL-3475)', async () => {
  const draft = { summary: ['{pet} had {vomit_visit}, and {vomit_total}.'], more: [], notes: [], chapters: [] }
  const weight = await mealsStop({ findings: [WEIGHT], draft })
  weight.now = lastMeal + 47 * HOUR
  assertEquals((await ask(weight, 'read')).body, { ok: false, reason: 'out_of_date' })
  const eating = await mealsStop({ findings: [{ rank: 0, text: 'x', finding: { type: 'intake_decline', priorityClass: 'safety' } }], draft })
  eating.now = lastMeal + 47 * HOUR
  assertEquals((await ask(eating, 'read')).body.ok, true, 'the warning itself says it')
})

Deno.test('the database’s own refusals are each no summary this time', async () => {
  for (const [message, reason] of [['record_summaries: no_consent', 'no_consent'], ['record_summaries: source_gone', 'source_gone'], ['deadlock detected', 'write_refused']]) {
    assertEquals((await ask(scene(undefined, { writeError: message }), 'write')).body, { ok: false, reason })
  }
})

// ── What is said out loud ────────────────────────────────────────────────────────

Deno.test('no log line and no refusal holds a word of the owner’s, the model’s or the database’s', async () => {
  const lines: string[] = []
  const real = { log: console.log, warn: console.warn, error: console.error, info: console.info }
  for (const k of ['log', 'warn', 'error', 'info'] as const) console[k] = (...a: unknown[]) => { lines.push(a.map(String).join(' ')) }
  const said: string[] = []
  try {
    const go = async (s: State, action = 'write') => { const r = await ask(s, action); if (!r.body.ok) said.push(JSON.stringify(r.body)) }
    await go(scene())
    await go(scene(undefined, { draft: { ...DRAFT, more: ['PLANTED-DRAFT {meals}.'] } }))
    await go(scene(undefined, { status: 500 }))
    await go(scene(undefined, { look: () => ({ lines: 'PLANTED' }) }))
    for (const t of ['app_config', 'pets', 'ai_signals', 'events', 'record_summaries']) await go(scene(undefined, { fail: new Set([t]) }))
    await go(scene(undefined, { writeError: 'PLANTED-DB-ERROR' }))
    const s = await written(); mine(s).find((e) => e.notes === 'Yellow with foam')!.notes = 'x'; await go(s, 'read')
  } finally {
    Object.assign(console, real)
  }
  assert(lines.length >= 10, 'nothing was logged: the test is vacuous')
  // The logger's own rule, whoever calls it: a string that is no code is not printed.
  const kept: string[] = []
  console.log = (x: unknown) => { kept.push(String(x)) }
  try { logEvent({ event: 'done', reason: 'Juniper', pet: PET, note: 'PLANTED' }) } finally { console.log = real.log }
  assertEquals(kept, [JSON.stringify({ fn: 'summarize-record', event: 'done', reason: '[x]', pet: PET })])
  for (const l of [...lines, ...said]) for (const word of ['PLANTED', 'Yellow', 'Juniper', 'Whitefish', 'vomits', UID]) assert(!l.includes(word), l)
})

Deno.test('pass 3, B2: a Signal built from a record it could not finish reading is not "no warnings"', async () => {
  for (const [life, reason] of [[3_600_000, 'warning_unread'], [3_600_000 - 60_000, 'warning_unread'], [NaN, 'warning_unread']] as const) {
    const s = await written()
    const row = signal([])
    row.generated_at = Number.isNaN(life) ? null : new Date(Date.parse(String(row.expires_at)) - life).toISOString()
    s.tables.ai_signals = [row]
    assertEquals((await ask(s, 'read')).body.reason, reason)
    assertEquals((await ask(s, 'write')).body.reason, reason)
    assert(stored(s), 'an unknown warning only hides it')
  }
})

Deno.test('CUL-3585: whatever the model writes, a dose refused, an entry under Other and a note of blood are on the page, and none was sent', async () => {
  const s = scene(usual().sign('other', 9, 'PLANTED Seizure').sign('vomit', 8, 'PLANTED bright red blood').dose(3, 'Motozol', 'refused'))
  s.draft = { summary: ['{pet} had {vomit_recent}.'], more: [], notes: [], chapters: [] }
  assertEquals((await ask(s, 'write')).body.ok, true)
  assertEquals(s.sent.length, 2)
  for (const x of s.sent) for (const word of ['PLANTED', 'notes mention', 'under Other', '1 dose refused']) assert(!x.body.includes(word), `${word} was sent`)
  const r = await ask(s, 'read')
  const said = (r.body.answer as { summary: { t: string }[][] }).summary.map((l) => l.map((x) => x.t).join('')).join(' ')
  for (const line of ['Your notes mention blood (last on Dec 13).', '1 dose refused, on Dec 18, from Dec 8 to 21 (1 dose logged), with no dose logged on a day after Dec 18.', '1 entry under Other on Dec 12.']) assert(said.includes(line), said)
  // An edit to any of the three is an edit to what the answer rests on.
  const edits: ((s: State) => void)[] = [
    (x) => { mine(x).find((e) => e.event_type === 'other')!.deleted_at = 'x' },
    (x) => { mine(x).find((e) => String(e.notes).includes('red blood'))!.notes = 'Yellow' },
    (x) => { (mine(x).find((e) => e.event_type === 'medication')!.medication_administrations as Row[])[0].adherence = 'given' },
  ]
  for (const edit of edits) {
    const again = structuredClone({ ...s, look: undefined, fail: undefined }) as unknown as State
    again.look = s.look
    again.fail = new Set()
    edit(again)
    assertEquals((await ask(again, 'read')).body, { ok: false, reason: 'facts_changed' })
  }
})

Deno.test('CUL-3585, pass 1, B6: blood or foreign material marked on a vomit or stool is on the page, from this pet’s own live entries alone, and is not sent', async () => {
  const row = (s: State, over: Row): Row => ({ pet_id: PET, event_id: mine(s).find((e) => e.event_type === 'vomit')!.id, blood_present: null, stool_blood_present: null, foreign_material_present: null, foreign_material_note: null, description: null, ...over })
  const page = async (over: (s: State) => Row): Promise<string> => {
    const s = scene()
    s.tables.event_ai_analysis = [over(s)]
    assertEquals((await ask(s, 'write')).body.ok, true)
    for (const x of s.sent) for (const word of ['PLANTED', 'in the details of']) assert(!x.body.includes(word), `${word} was sent`)
    return JSON.stringify((await ask(s, 'read')).body.answer)
  }
  const blood = 'Blood is marked or mentioned in the details of a vomit or stool you logged'
  for (const over of [{ blood_present: 'fresh_red' }, { blood_present: 'coffee_ground' }, { stool_blood_present: 'yes' }, { description: 'PLANTED streaks of blood' }, { blood_present: 'none_visible', description: 'PLANTED no blood at first, then blood' }, { blood_present: 'unsure', description: 'PLANTED no blood' }, { description: 'PLANTED like coffee grounds' }, { foreign_material_note: 'PLANTED bloody string' }]) assert((await page((s) => row(s, over))).includes(blood), JSON.stringify(over))
  assert((await page((s) => row(s, { foreign_material_present: 'yes' }))).includes('Something that may not be food is marked in the details'))
  const colour = 'Something red or black is marked or mentioned in the details of a vomit or stool you logged'
  for (const over of [{ stool_colour: 'black_tarry', stool_blood_present: 'unsure' }, { stool_colour: 'red_streaked' }, { colour: 'dark_red', blood_present: 'unsure' }, { colour: 'pink_red' }, { colour: 'black_coffee_ground' }, { stool_blood_type: 'dark_tarry' }, { description: 'PLANTED dark red liquid' }]) assert((await page((s) => row(s, over))).includes(colour), JSON.stringify(over))
  // A formed stool is ordinary until something is marked on it.
  const later = await written()
  later.now = NOW + 3_600_000
  later.tables.events.push({ ...rowOf(new Pet().sign('stool_normal', 0).entries[0], PET, UID), id: 'new', occurred_at: new Date(NOW + 60_000).toISOString() })
  assertEquals((await ask(later, 'read')).body.ok, true)
  later.tables.event_ai_analysis = [row(later, { event_id: 'new', stool_colour: 'black_tarry' })]
  assertEquals((await ask(later, 'read')).body.reason, 'out_of_date')
  for (const over of [{ colour: 'yellow', stool_colour: 'dark_brown', blood_present: 'none_visible', stool_blood_present: 'no', foreign_material_present: 'unsure', description: 'PLANTED yellow' }, { stool_blood_present: 'no', description: 'Brown stool, no visible blood' }, { pet_id: OTHERS_PET, blood_present: 'fresh_red' }, { event_id: 'gone-1', blood_present: 'fresh_red' }]) assert(!(await page((s) => row(s, over))).includes('in the details of'), JSON.stringify(over))
  // Marked later: the stored answer is no longer what the record says. Unread, there is none.
  const s = await written()
  s.tables.event_ai_analysis = [row(s, { blood_present: 'fresh_red' })]
  assertEquals((await ask(s, 'read')).body.reason, 'facts_changed')
  const f = scene(undefined, { fail: new Set(['event_ai_analysis']) })
  assertEquals([(await ask(f, 'write')).body.reason, f.sent.length], ['record_incomplete', 0])
  const short = scene(undefined, { short: 'event_ai_analysis' })
  assertEquals([(await ask(short, 'write')).body.reason, short.sent.length], ['record_incomplete', 0])
})

Deno.test('CUL-3585, 4: no count of vomits reaches the writer beside a cat that vomited after refusing, or a cough card that names vomiting', async () => {
  const p = () => usual().sign('itch', 4).sign('cough', 4)
  const about = async (finding: Row) => {
    const s = scene(p())
    s.tables.ai_signals = [signal([{ rank: 0, text: 'Worth mentioning to your vet.', finding: { priorityClass: 'safety', ...finding } }])]
    await ask(s, 'write')
    return /[0-9] vomits?/.test(s.sent[0].body)
  }
  assertEquals(await about({ type: 'intake_decline', trigger: 'consecutive_low' }), true, 'the case is vacuous')
  assertEquals(await about({ type: 'intake_decline', trigger: 'refused_then_vomited' }), false)
  assertEquals(await about({ type: 'intake_decline', trigger: 'consecutive_low', refusedThenVomited: { episodeCount: 2 } }), false)
  assertEquals(await about({ type: 'symptom_chronicity', symptomType: 'cough' }), true)
  assertEquals(await about({ type: 'symptom_chronicity', symptomType: 'cough', coughVomitAdjacent: true }), false)
})
