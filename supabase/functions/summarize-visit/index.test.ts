// The gate's order, the refusals that must come before the cap and before anything is
// sent, the one-statement write, and CUL-3043 (a file's bytes replaced under a stored
// summary). Driven through the real handler over the fake client.
import { assert, assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts'
import { makeHandler } from './index.ts'
import {
  DOC,
  docRow,
  fakeClient,
  fakeModel,
  type FakeState,
  jpeg,
  PET,
  pdfBytes,
  request,
  scene,
  UID,
  VISIT,
} from './fake.testutil.ts'
import { SEP16_FAITHFUL, SEP16_NOTES } from './visits.testutil.ts'
import { VISIT_SUMMARY_COPY_VERSION } from './gate.ts'

// deno-lint-ignore no-explicit-any
type Json = any

const KEY = `${PET}/${DOC}.jpg`
const READ_ALL = { notes: true, questions: true, document_ids: [DOC] }

function withPhoto(): FakeState {
  return scene({
    notes: SEP16_NOTES,
    documents: [docRow({ id: DOC })],
    storage: { [KEY]: { raw: jpeg('raw v1'), transformed: jpeg('stripped v1') } },
  })
}

/** The caller's client also reads its own month of `ai_usage`, which ends in a `.limit()`. */
function callerClient(state: FakeState): Json {
  const c = fakeClient(state) as Json
  return { ...c, from: (t: string) => Object.assign(c.from(t), { limit() { return this } }) }
}

async function call(state: FakeState, body: unknown, model: unknown = SEP16_FAITHFUL, status = 200) {
  const m = fakeModel(model, status)
  const handler = makeHandler({ clients: () => ({ user: callerClient(state), admin: fakeClient(state) }), fetchImpl: m.fetchImpl })
  const res = await handler(request(body))
  return { status: res.status, body: await res.json() as Json, sent: m.sent }
}

const notesRead = (s: FakeState) => s.calls.some((c) => c.table === 'vet_visits' && /notes/.test(c.columns ?? ''))

Deno.test('gate · flag off: refused before any read of the owner\'s', async () => {
  const state = withPhoto()
  state.tables.app_config = [{ key: 'visit_summary', value: { enabled: false, allowlist: [] } }]
  const r = await call(state, { action: 'summarize', visit_id: VISIT, read: READ_ALL })
  assertEquals(r.body, { ok: false, reason: 'flag_off' })
  assertEquals(state.calls.map((c) => c.table), ['app_config'])
  assertEquals([state.downloads.length, state.rpcs.length, r.sent.length], [0, 0, 0])
})

Deno.test('gate · an unreadable config fails closed', async () => {
  const state = withPhoto()
  state.failTables = new Set(['app_config'])
  const r = await call(state, { action: 'summarize', visit_id: VISIT, read: READ_ALL })
  assertEquals(r.body.reason, 'flag_off')
})

Deno.test('gate · no permission: no note, question or file is read, no unit is spent', async () => {
  for (const consent of [
    [],
    [{ user_id: UID, scope: 'ai_boundary', granted: true }],
    [{ user_id: UID, scope: 'ai_boundary', granted: true }, { user_id: UID, scope: 'visit_summary', granted: true, copy_version: 'older' }],
    [{ user_id: UID, scope: 'ai_boundary', granted: false }, { user_id: UID, scope: 'visit_summary', granted: true, copy_version: VISIT_SUMMARY_COPY_VERSION }],
    [{ user_id: UID, scope: 'ai_boundary', granted: 'true' }, { user_id: UID, scope: 'visit_summary', granted: true, copy_version: VISIT_SUMMARY_COPY_VERSION }],
  ]) {
    const state = withPhoto()
    state.tables.ai_consent = consent
    const r = await call(state, { action: 'summarize', visit_id: VISIT, read: READ_ALL })
    assertEquals(r.body.reason, 'consent_needed')
    assert(!notesRead(state))
    assert(!state.calls.some((c) => c.table === 'vet_documents'))
    assertEquals([state.downloads.length, state.rpcs.length, r.sent.length], [0, 0, 0])
  }
})

Deno.test('gate · not entitled is its own reason, before the cap', async () => {
  const state = withPhoto()
  state.tables.app_config.push({ key: 'visit_summary_entitled', value: { enabled: false, allowlist: [] } })
  const r = await call(state, { action: 'summarize', visit_id: VISIT, read: READ_ALL })
  assertEquals(r.body.reason, 'not_entitled')
  assertEquals([state.rpcs.length, r.sent.length], [0, 0])
})

Deno.test('gate · the cap fails closed on an RPC error and on a missing count, and refuses past the cap', async () => {
  const used = (day: string, count: number) => ({ user_id: UID, function: 'visit_summary', scope_id: PET, day, count })
  // Four full days and today's: 21 the daily limit let through.
  const spent = [used('2026-12-05', 1), ...['04', '03', '02', '01'].map((d) => used(`2026-12-${d}`, 5))]
  for (const [rpcResult, usage, reason] of [
    [{ data: null, error: { message: 'x' } }, [], 'cap_unknown'],
    [{ data: [{}], error: null }, [], 'cap_unknown'],
    [{ data: [{ day_count: 6, month_count: 6 }], error: null }, [], 'cap_reached'],
    [{ data: [{ day_count: 1, month_count: 21 }], error: null }, spent, 'cap_reached'],
    // The month's rows are not all there: unknown, and refused (CUL-3580).
    [{ data: [{ day_count: 1, month_count: 21 }], error: null }, spent.slice(0, 2), 'cap_unknown'],
  ] as const) {
    const state = withPhoto()
    state.rpcResult = rpcResult
    state.tables.ai_usage = [...usage]
    const r = await call(state, { action: 'summarize', visit_id: VISIT, read: READ_ALL })
    assertEquals(r.body.reason, reason)
    assertEquals(r.sent.length, 0)
    assertEquals(state.tables.vet_visit_summaries.length, 0)
  }
})

Deno.test('gate · one day of twenty asks does not end the pet\'s month (CUL-3580)', async () => {
  const state = withPhoto()
  state.rpcResult = { data: [{ day_count: 1, month_count: 21 }], error: null }
  state.tables.ai_usage = [['2026-12-02', 1], ['2026-12-01', 20]].map(([day, count]) => ({ user_id: UID, function: 'visit_summary', scope_id: PET, day, count }))
  const r = await call(state, { action: 'summarize', visit_id: VISIT, read: READ_ALL })
  assertEquals([r.body.ok, r.sent.length], [true, 1])
})

Deno.test('gate · the cap is the visit_summary row, scoped to the pet, through the caller\'s client', async () => {
  const state = withPhoto()
  await call(state, { action: 'summarize', visit_id: VISIT, read: READ_ALL })
  assertEquals(state.rpcs, [{ name: 'record_ai_usage', args: { p_function: 'visit_summary', p_scope_id: PET } }])
})

Deno.test('files · a HEIC, or a row whose stored type disagrees with its bytes, is refused before the cap', async () => {
  const cases: [Record<string, unknown>, Uint8Array][] = [
    // A JPEG stored as a PDF (the PDF brief's fixture 9; its other half is below).
    [{ mime_type: 'application/pdf', storage_path: `${PET}/${DOC}.pdf` }, jpeg('x')],
    [{ mime_type: 'image/heic' }, jpeg('x')],
    [{ mime_type: 'image/jpeg' }, pdfBytes()],
  ]
  for (const [over, raw] of cases) {
    const state = scene({ notes: SEP16_NOTES, documents: [docRow({ id: DOC, ...over })] })
    state.storage[String(docRow({ id: DOC, ...over }).storage_path)] = { raw, transformed: jpeg('t') }
    const r = await call(state, { action: 'summarize', visit_id: VISIT, read: READ_ALL })
    assertEquals(r.body.reason, 'file_unsupported')
    assertEquals([state.rpcs.length, r.sent.length], [0, 0])
    assert(state.downloads.every((d) => !d.transform), 'nothing was transformed for sending')
  }
})

Deno.test('files · a failed transform refuses; there is no raw fallback', async () => {
  const state = withPhoto()
  state.storage[KEY] = { raw: jpeg('raw'), transformed: new TextEncoder().encode('not an image') }
  const r = await call(state, { action: 'summarize', visit_id: VISIT, read: READ_ALL })
  assertEquals(r.body.reason, 'file_unreadable')
  assertEquals(r.sent.length, 0)
})

Deno.test('files · more than six files is refused before anything is sent', async () => {
  const ids = Array.from({ length: 7 }, (_, i) => `3f3f3f3f-0000-4000-8000-00000000000${i}`)
  const state = scene({ notes: SEP16_NOTES, documents: ids.map((id) => docRow({ id })) })
  for (const id of ids) state.storage[`${PET}/${id}.jpg`] = { raw: jpeg(id), transformed: jpeg(id) }
  const r = await call(state, { action: 'summarize', visit_id: VISIT, read: { notes: true, questions: true, document_ids: ids } })
  assertEquals(r.body.reason, 'file_limit')
  assertEquals([state.downloads.length, state.rpcs.length], [0, 0])
})

Deno.test('files · a multi-page group is read whole when one page is ticked', async () => {
  const page2 = '3a3a3a3a-0000-4000-8000-0000000000f2'
  const state = scene({
    notes: SEP16_NOTES,
    documents: [docRow({ id: DOC, document_group_id: 'g1' }), docRow({ id: page2, document_group_id: 'g1', page_index: 1 })],
  })
  state.storage[KEY] = { raw: jpeg('p1'), transformed: jpeg('p1') }
  state.storage[`${PET}/${page2}.jpg`] = { raw: jpeg('p2'), transformed: jpeg('p2') }
  const r = await call(state, { action: 'summarize', visit_id: VISIT, read: READ_ALL })
  assertEquals(r.body.ok, true)
  assertEquals((state.tables.vet_visit_summaries[0].read_document_ids as string[]).sort(), [DOC, page2].sort())
  assertEquals(r.body.summary.files.length, 1)
})

Deno.test('write · one upsert, the manifest holds ids, hashes and tokens only, the copy version is stored', async () => {
  const state = withPhoto()
  const r = await call(state, { action: 'summarize', visit_id: VISIT, read: READ_ALL })
  assertEquals(r.body.ok, true)
  const writes = state.calls.filter((c) => c.table === 'vet_visit_summaries' && c.op === 'upsert')
  assertEquals(writes.length, 1)
  const row = state.tables.vet_visit_summaries[0] as Json
  assertEquals(row.copy_version, VISIT_SUMMARY_COPY_VERSION)
  assertEquals(row.read_document_ids, [DOC])
  // 129's manifest rule, re-run here: every string is an id, a hash or a closed token.
  const strings: string[] = []
  const walk = (v: unknown) => {
    if (typeof v === 'string') strings.push(v)
    else if (v && typeof v === 'object') Object.values(v).forEach(walk)
  }
  walk(row.manifest)
  for (const s of strings) {
    assert(/^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|(sha256:)?[0-9a-f]{16,128})$/.test(s) ||
      ['read', 'left_out', 'new', 'cut', 'refused', 'notes', 'questions', 'photo', 'pdf'].includes(s), s)
  }
  // 129's line rule: only its closed keys.
  const allowed = new Set(['source', 'kind', 'quote', 'label', 'start', 'end', 'page', 'question_id', 'document_id', 'unchecked'])
  for (const l of row.lines) for (const k of Object.keys(l)) assert(allowed.has(k), k)
})

Deno.test('write · 129 refusing with source_gone maps to source_gone, and an earlier summary is left as it was', async () => {
  const state = withPhoto()
  state.tables.vet_visit_summaries = [{ vet_visit_id: VISIT, pet_id: PET, lines: [], manifest: {}, marker: 'earlier' }]
  state.upsertGuard = () => 'vet_visit_summaries: source_gone'
  const r = await call(state, { action: 'summarize', visit_id: VISIT, read: READ_ALL })
  assertEquals(r.body.reason, 'source_gone')
  assertEquals(state.tables.vet_visit_summaries[0].marker, 'earlier')
})

Deno.test('write · a failed model call leaves the earlier summary in place', async () => {
  const state = withPhoto()
  state.tables.vet_visit_summaries = [{ vet_visit_id: VISIT, pet_id: PET, lines: [], manifest: {}, marker: 'earlier' }]
  const r = await call(state, { action: 'summarize', visit_id: VISIT, read: READ_ALL }, {}, 529)
  assertEquals(r.body, { ok: false, reason: 'model_failed' })
  assertEquals(state.tables.vet_visit_summaries[0].marker, 'earlier')
})

Deno.test('CUL-3043 · bytes replaced between the read and the commit: the row is deleted, source_gone', async () => {
  const state = withPhoto()
  // Downloads 1 and 2 are the raw read and the transform; the swap lands before the re-check.
  state.afterDownload = (_p, n) => { if (n === 2) state.storage[KEY] = { raw: jpeg('raw v2'), transformed: jpeg('stripped v2') } }
  const r = await call(state, { action: 'summarize', visit_id: VISIT, read: READ_ALL })
  assertEquals(r.body.reason, 'source_gone')
  assertEquals(state.tables.vet_visit_summaries.length, 0)
})

Deno.test('CUL-3043 · read: the same bytes draw the summary; replaced bytes delete the row', async () => {
  const state = withPhoto()
  const first = await call(state, { action: 'summarize', visit_id: VISIT, read: READ_ALL })
  assertEquals(first.body.ok, true)

  const same = await call(state, { action: 'read', visit_id: VISIT })
  assertEquals(same.body.ok, true)
  assertEquals(same.body.summary.headline.text, first.body.summary.headline.text)
  assertEquals(same.sent.length, 0, 'a read never calls the model')

  state.storage[KEY] = { raw: jpeg('raw replaced'), transformed: jpeg('stripped replaced') }
  const after = await call(state, { action: 'read', visit_id: VISIT })
  assertEquals(after.body, { ok: false, reason: 'source_gone' })
  assertEquals(state.tables.vet_visit_summaries.length, 0)
})

Deno.test('CUL-3043 · read: a file that can no longer be read, or is gone, deletes the row too', async () => {
  for (const breakIt of [
    (s: FakeState) => { delete s.storage[KEY] },
    (s: FakeState) => { s.tables.vet_documents = [] },
  ]) {
    const state = withPhoto()
    await call(state, { action: 'summarize', visit_id: VISIT, read: READ_ALL })
    breakIt(state)
    const r = await call(state, { action: 'read', visit_id: VISIT })
    assertEquals(r.body.reason, 'source_gone')
    assertEquals(state.tables.vet_visit_summaries.length, 0)
  }
})

Deno.test('read · works with AI permission withdrawn (§7.4), and runs I4 on the notes as they are now', async () => {
  const state = withPhoto()
  await call(state, { action: 'summarize', visit_id: VISIT, read: READ_ALL })
  state.tables.ai_consent = []
  ;(state.tables.vet_visits[0] as Json).notes = SEP16_NOTES + '\nIf she stops eating, call the clinic.'
  const r = await call(state, { action: 'read', visit_id: VISIT })
  assertEquals(r.body.ok, true)
  assert(r.body.summary.scan.some((s: Json) => /call|stops eating/.test(s.text)))
  assertEquals(state.rpcs.length, 1, 'only the first summarize spent a unit')
})

Deno.test('read · no summary yet is an empty answer, not an error', async () => {
  const r = await call(withPhoto(), { action: 'read', visit_id: VISIT })
  assertEquals(r.body, { ok: true, summary: null })
})

Deno.test('response · never a path, a signed URL or a byte', async () => {
  const state = withPhoto()
  const r = await call(state, { action: 'summarize', visit_id: VISIT, read: READ_ALL })
  const out = JSON.stringify(r.body)
  assert(!out.includes(KEY))
  assert(!/storage_path|signed|base64|sha256/i.test(out))
})

Deno.test('request · a bad body is refused before any read', async () => {
  for (const body of [{}, { action: 'summarize', visit_id: VISIT }, { action: 'summarize', visit_id: VISIT, read: { notes: 'yes', questions: true, document_ids: [] } }]) {
    const state = withPhoto()
    const r = await call(state, body)
    assert(r.status === 400 || r.body.reason === 'bad_request')
    assert(!notesRead(state))
  }
})

// CUL-3049: the deploy check (scripts/edge-deploy/verify.ts judgeAnon) reads a 4xx as the
// function talking only when its JSON body has a string `error` and no `code`. Every 4xx
// this function sends must pass that read, or each deploy run ends red at verify.
Deno.test('response · every 4xx carries a string error and no code, beside ok and reason', async () => {
  const handlerFor = (state: FakeState, getUserThrows = false) => makeHandler({
    clients: () => {
      const user = fakeClient(state)
      if (getUserThrows) (user.auth as Json).getUser = () => Promise.reject(new Error('down'))
      return { user, admin: fakeClient(state) }
    },
  })
  const raw = (body: string, init: RequestInit = {}) => new Request('http://localhost/summarize-visit', {
    method: 'POST',
    headers: { Authorization: 'Bearer test', 'Content-Type': 'application/json' },
    body,
    ...init,
  })
  const goneAppointments = () => {
    const s = withPhoto()
    s.failTables = new Set(['vet_appointments'])
    return s
  }
  const noUser = () => {
    const s = withPhoto()
    s.uid = null
    return s
  }
  const cases: { name: string; state: () => FakeState; req: () => Request; status: number; reason: string; throws?: boolean }[] = [
    { name: 'GET', state: withPhoto, req: () => new Request('http://localhost/summarize-visit', { method: 'GET', headers: { Authorization: 'Bearer test' } }), status: 405, reason: 'bad_request' },
    { name: 'no Authorization', state: withPhoto, req: () => raw('{}', { headers: { 'Content-Type': 'application/json' } }), status: 401, reason: 'unauthorized' },
    { name: 'not JSON', state: withPhoto, req: () => raw('not json'), status: 400, reason: 'bad_request' },
    { name: 'no action (the deploy check\'s own call)', state: withPhoto, req: () => request({}), status: 400, reason: 'bad_request' },
    { name: 'no user', state: noUser, req: () => request({ action: 'read', visit_id: VISIT }), status: 401, reason: 'unauthorized' },
    { name: 'auth throws', state: withPhoto, req: () => request({ action: 'read', visit_id: VISIT }), status: 401, reason: 'unauthorized', throws: true },
    { name: 'not the caller\'s visit', state: withPhoto, req: () => request({ action: 'read', visit_id: 'nope' }), status: 404, reason: 'not_found' },
    { name: 'a bad read', state: withPhoto, req: () => request({ action: 'summarize', visit_id: VISIT, read: { notes: 'yes', questions: true, document_ids: [] } }), status: 400, reason: 'bad_request' },
    { name: 'visit text gone', state: goneAppointments, req: () => request({ action: 'summarize', visit_id: VISIT, read: READ_ALL }), status: 404, reason: 'not_found' },
  ]
  for (const c of cases) {
    const res = await handlerFor(c.state(), c.throws)(c.req())
    const body = await res.json() as Json
    assertEquals(res.status, c.status, c.name)
    assertEquals(body, { ok: false, reason: c.reason, error: c.reason }, c.name)
    assert(typeof body.error === 'string' && !('code' in body), c.name)
  }
})

Deno.test('response · a 200 refusal keeps its shape (no error field)', async () => {
  const state = withPhoto()
  state.tables.app_config = [{ key: 'visit_summary', value: { enabled: false, allowlist: [] } }]
  const r = await call(state, { action: 'summarize', visit_id: VISIT, read: READ_ALL })
  assertEquals([r.status, r.body], [200, { ok: false, reason: 'flag_off' }])
})
