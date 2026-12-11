// CUL-3027 (spec §4.3, §10 acceptance 5): a stored summary goes out of date, and an update
// replaces it only on success. Also the one edit that is not "out of date": words the
// summary quotes taken out of their source delete the row. Driven through the real handler
// over the fake client, so the read action's own verdict is what is tested, not 129's
// trigger (the PG16 replay in scripts/probes/visit-summaries-129/ proves that half).
import { assert, assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts'
import { makeHandler } from './index.ts'
import { DOC, docRow, fakeClient, fakeModel, type FakeState, jpeg, PET, request, scene, VISIT } from './fake.testutil.ts'
import { SEP16_FAITHFUL, SEP16_NOTES, SEP16_QUESTIONS } from './visits.testutil.ts'

// deno-lint-ignore no-explicit-any
type Json = any

const LAB = '3a3a3a3a-0000-4000-8000-0000000000aa'
const LAB_P2 = '3a3a3a3a-0000-4000-8000-0000000000ab'
const DOC_P2 = '3a3a3a3a-0000-4000-8000-0000000000ac'
const key = (id: string) => `${PET}/${id}.jpg`

async function call(state: FakeState, body: unknown, status = 200) {
  const m = fakeModel(SEP16_FAITHFUL, status)
  const handler = makeHandler({ clients: () => ({ user: fakeClient(state), admin: fakeClient(state) }), fetchImpl: m.fetchImpl })
  const res = await handler(request(body))
  return { body: await res.json() as Json, sent: m.sent }
}

const read = (state: FakeState) => call(state, { action: 'read', visit_id: VISIT })

function withPhoto(): FakeState {
  return scene({
    notes: SEP16_NOTES,
    questions: SEP16_QUESTIONS,
    documents: [docRow({ id: DOC })],
    storage: { [key(DOC)]: { raw: jpeg('raw'), transformed: jpeg('stripped') } },
  })
}

function link(state: FakeState, id: string, over: Record<string, unknown> = {}) {
  state.tables.vet_documents.push(docRow({ id, ...over }))
  state.storage[key(id)] = { raw: jpeg(`raw ${id}`), transformed: jpeg(`stripped ${id}`) }
}

function visit(state: FakeState): Json {
  return state.tables.vet_visits[0]
}

Deno.test('acceptance 5 · a file added marks it out of date; Update reads it; the earlier one survives until the update succeeds', async () => {
  const state = withPhoto()
  const first = await call(state, { action: 'summarize', visit_id: VISIT, read: { notes: true, questions: true, document_ids: [DOC] } })
  assertEquals(first.body.ok, true)
  assertEquals(first.body.summary.stale, undefined)
  assertEquals((await read(state)).body.summary.stale, undefined, 'nothing changed, nothing said')

  link(state, LAB, { title: 'Nyx - Lab results', kind: 'lab_result' })
  const stale = await read(state)
  assertEquals(stale.body.summary.stale, { kind: 'file', title: 'Nyx - Lab results' })
  assertEquals(stale.body.summary.headline.text, first.body.summary.headline.text, 'the earlier summary stays readable')
  assertEquals(stale.body.summary.previous, { notes: 'read', questions: 'read', read: [DOC], left_out: [] })
  const earlier = structuredClone(state.tables.vet_visit_summaries[0])

  // A failed update: the earlier row, byte for byte, and still out of date.
  const failed = await call(state, { action: 'summarize', visit_id: VISIT, read: { notes: true, questions: true, document_ids: [DOC, LAB] } }, 529)
  assertEquals(failed.body, { ok: false, reason: 'model_failed' })
  assertEquals(state.tables.vet_visit_summaries, [earlier])
  assertEquals((await read(state)).body.summary.stale, { kind: 'file', title: 'Nyx - Lab results' })

  // The update reads the new file, and the summary is current again.
  const updated = await call(state, { action: 'summarize', visit_id: VISIT, read: { notes: true, questions: true, document_ids: [DOC, LAB] } })
  assertEquals(updated.body.ok, true)
  assert(updated.sent[0].includes('stripped ' + LAB) || state.downloads.some((d) => d.path === key(LAB) && d.transform), 'the new file was read')
  assertEquals(state.tables.vet_visit_summaries.length, 1)
  assertEquals((state.tables.vet_visit_summaries[0] as Json).read_document_ids, [DOC, LAB])
  const after = await read(state)
  assertEquals(after.body.summary.stale, undefined)
  assertEquals(after.body.summary.previous.read, [DOC, LAB])
  // An update counts against the cap like a first summary (§4.3): three taps, three units.
  assertEquals(state.rpcs.length, 3)
})

Deno.test('Done · an edit that removes a quoted line deletes the row, and the read says there is no summary', async () => {
  const state = withPhoto()
  await call(state, { action: 'summarize', visit_id: VISIT, read: { notes: true, questions: true, document_ids: [DOC] } })
  const row = state.tables.vet_visit_summaries[0] as Json
  const quoted = 'Lungs sound good.'
  assert(row.lines.some((l: Json) => l.source === 'notes' && l.quote.includes(quoted)), 'the fixture quotes the line it removes')

  visit(state).notes = SEP16_NOTES.replace(`${quoted} `, '')
  const r = await read(state)
  assertEquals(r.body, { ok: true, summary: null })
  assertEquals(state.tables.vet_visit_summaries.length, 0)
  const del = state.calls.filter((c) => c.table === 'vet_visit_summaries' && c.op === 'delete')
  assertEquals(del.length, 1)
  assert(del[0].filters.some(([op, col]) => op === 'eq' && col === 'updated_at'), 'the delete names the version it judged')
  assertEquals(r.sent.length, 0)
})

Deno.test('Done · a question whose quoted text is edited away deletes the row; a changed answer only marks it out of date', async () => {
  const removed = withPhoto()
  await call(removed, { action: 'summarize', visit_id: VISIT, read: { notes: true, questions: true, document_ids: [] } })
  visit(removed).questions = [{ ...SEP16_QUESTIONS[0], text: 'Which ear?' }, SEP16_QUESTIONS[1]]
  assertEquals((await read(removed)).body, { ok: true, summary: null })
  assertEquals(removed.tables.vet_visit_summaries.length, 0)

  const answered = withPhoto()
  await call(answered, { action: 'summarize', visit_id: VISIT, read: { notes: true, questions: true, document_ids: [] }, left_out: { document_ids: [DOC] } })
  visit(answered).questions = [{ ...SEP16_QUESTIONS[0], answer: 'Left, both times' }, SEP16_QUESTIONS[1]]
  const r = await read(answered)
  assertEquals(r.body.summary.stale, { kind: 'questions' })
  assertEquals(answered.tables.vet_visit_summaries.length, 1)
})

Deno.test('stale · an edit that keeps every quoted word marks it out of date and keeps the row', async () => {
  const state = withPhoto()
  await call(state, { action: 'summarize', visit_id: VISIT, read: { notes: true, questions: true, document_ids: [DOC] } })
  visit(state).notes = `${SEP16_NOTES}\nPicked up the cleaner on Friday.`
  const r = await read(state)
  assertEquals(r.body.summary.stale, { kind: 'notes' })
  assertEquals(state.tables.vet_visit_summaries.length, 1)
})

Deno.test('stale · notes the owner left out still count: a change to them marks it out of date', async () => {
  const state = withPhoto()
  await call(state, { action: 'summarize', visit_id: VISIT, read: { notes: false, questions: true, document_ids: [DOC] } })
  visit(state).notes = `${SEP16_NOTES}\nOne more line.`
  assertEquals((await read(state)).body.summary.stale, { kind: 'notes' })
})

Deno.test('stale · a booking linked or moved off the visit marks it out of date', async () => {
  const state = withPhoto()
  await call(state, { action: 'summarize', visit_id: VISIT, read: { notes: true, questions: true, document_ids: [DOC] } })
  state.tables.vet_appointments.push({ id: '5a5a5a5a-0000-4000-8000-000000000001', vet_visit_id: VISIT, pet_id: PET, deleted_at: null, questions: [] })
  assertEquals((await read(state)).body.summary.stale, { kind: 'questions' })
})

Deno.test('stale · a file the owner left out never marks it out of date, nor does a page added to it', async () => {
  const state = withPhoto()
  const r = await call(state, { action: 'summarize', visit_id: VISIT, read: { notes: true, questions: true, document_ids: [] }, left_out: { document_ids: [DOC] } })
  assertEquals(r.body.summary.previous, { notes: 'read', questions: 'read', read: [], left_out: [DOC] })
  assertEquals((await read(state)).body.summary.stale, undefined)

  link(state, DOC_P2, { document_group_id: DOC, page_index: 1 })
  assertEquals((await read(state)).body.summary.stale, undefined, 'a page added to a file left out is that file, left out')
})

Deno.test('stale · a page added to a file that was read marks it out of date, by the file\'s title', async () => {
  const state = withPhoto()
  await call(state, { action: 'summarize', visit_id: VISIT, read: { notes: true, questions: true, document_ids: [DOC] } })
  link(state, LAB_P2, { document_group_id: DOC, page_index: 1 })
  assertEquals((await read(state)).body.summary.stale, { kind: 'file', title: 'Invoice' })
})

Deno.test('stale · a new file outranks a notes edit: the card names what was added', async () => {
  const state = withPhoto()
  await call(state, { action: 'summarize', visit_id: VISIT, read: { notes: true, questions: true, document_ids: [DOC] } })
  visit(state).notes = `${SEP16_NOTES}\nOne more line.`
  link(state, LAB, { title: null, kind: 'lab_result' })
  const r = await read(state)
  assertEquals(r.body.summary.stale.kind, 'file')
  assert(typeof r.body.summary.stale.title === 'string' && r.body.summary.stale.title.length > 0)
})

Deno.test('previous · a source empty when it was written is none, never left out: notes added since are new', async () => {
  const state = scene({ notes: null, questions: SEP16_QUESTIONS })
  const r = await call(state, { action: 'summarize', visit_id: VISIT, read: { notes: false, questions: true, document_ids: [] } })
  assertEquals(r.body.summary.previous.notes, 'none')
  visit(state).notes = SEP16_NOTES
  const after = await read(state)
  assertEquals(after.body.summary.stale, { kind: 'notes' })
  assertEquals(after.body.summary.previous.notes, 'none')

  const leftOut = withPhoto()
  const l = await call(leftOut, { action: 'summarize', visit_id: VISIT, read: { notes: false, questions: true, document_ids: [DOC] }, left_out: { notes: true } })
  assertEquals(l.body.summary.previous.notes, 'left_out')

  // Notes the phone never offered (empty there, written on another phone): not the owner's choice.
  const unoffered = withPhoto()
  const u = await call(unoffered, { action: 'summarize', visit_id: VISIT, read: { notes: false, questions: true, document_ids: [DOC] } })
  assertEquals(u.body.summary.previous.notes, 'none')
})

Deno.test('Done · a quote gone, but the delete matched nothing (a newer summary from another phone): failed, never "no summary" over it', async () => {
  const state = withPhoto()
  await call(state, { action: 'summarize', visit_id: VISIT, read: { notes: true, questions: true, document_ids: [DOC] } })
  visit(state).notes = SEP16_NOTES.replace('Lungs sound good. ', '')
  // Between this read's select and its delete, another phone writes a newer version.
  let once = false
  state.beforeSelect = (table) => {
    if (table !== 'vet_visit_summaries' || once) return
    once = true
    // A new row object, as a write is: the read already holds the old version.
    state.tables.vet_visit_summaries[0] = { ...state.tables.vet_visit_summaries[0], updated_at: '2030-01-01T00:00:00.000Z' }
  }
  const r = await read(state)
  assertEquals(r.body, { ok: false, reason: 'failed' })
  assertEquals(state.tables.vet_visit_summaries.length, 1, 'the newer summary stands')
})

Deno.test('Done · a quote gone and the delete fails: failed, never drawn and never "no summary"', async () => {
  const state = withPhoto()
  await call(state, { action: 'summarize', visit_id: VISIT, read: { notes: true, questions: true, document_ids: [DOC] } })
  visit(state).notes = SEP16_NOTES.replace('Lungs sound good. ', '')
  state.failDelete = true
  const r = await read(state)
  assertEquals(r.body, { ok: false, reason: 'failed' })
})

Deno.test('previous · ids echo back only while the page is still linked to this visit', async () => {
  const state = withPhoto()
  link(state, LAB)
  await call(state, { action: 'summarize', visit_id: VISIT, read: { notes: true, questions: true, document_ids: [DOC] }, left_out: { document_ids: [LAB] } })
  assertEquals((await read(state)).body.summary.previous.left_out, [LAB])
  // The left-out file is unlinked: no removal trigger fires for a file never read.
  state.tables.vet_documents = state.tables.vet_documents.filter((d) => d.id !== LAB)
  assertEquals((await read(state)).body.summary.previous.left_out, [])
})

Deno.test('adversarial pass 1 · a file still uploading when it was written is not "left out": it marks the summary out of date and is new on Update', async () => {
  const state = withPhoto()
  link(state, LAB, { title: 'Discharge sheet' })
  // The phone could not offer the discharge sheet (its photo was still uploading), so it sent the
  // invoice only and left nothing out by the owner's hand.
  const r = await call(state, { action: 'summarize', visit_id: VISIT, read: { notes: true, questions: true, document_ids: [DOC] } })
  assertEquals(r.body.summary.previous.left_out, [])
  const after = await read(state)
  assertEquals(after.body.summary.stale, { kind: 'file', title: 'Discharge sheet' })
  assertEquals(after.body.summary.previous.read, [DOC])
  assertEquals(after.body.summary.previous.left_out, [])
  // And the full summary still names it under what was not read.
  assert(JSON.stringify(after.body.summary.gaps ?? {}).includes('Discharge sheet'))
})

Deno.test('request · left_out must be booleans and a list of ids', async () => {
  for (const left_out of [{ notes: 'yes' }, { document_ids: 'x' }, { document_ids: [1] }]) {
    const state = withPhoto()
    const r = await call(state, { action: 'summarize', visit_id: VISIT, read: { notes: true, questions: true, document_ids: [DOC] }, left_out })
    assertEquals(r.body.reason, 'bad_request')
  }
})

Deno.test('adversarial pass 2 · a page an older summary could not read goes out of date once it can be', async () => {
  // Before PR-08b a PDF was stored `refused` with no kind. PDFs are read now, so that summary
  // is out of date (the loud reading). A PDF this function opened and refused itself carries
  // `kind: 'pdf'` and never does: pdf.test.ts pins that half with the real renderer.
  const state = withPhoto()
  state.tables.vet_documents.push(docRow({ id: LAB, title: 'Discharge PDF', mime_type: 'application/pdf', storage_path: `${PET}/${LAB}.pdf` }))
  await call(state, { action: 'summarize', visit_id: VISIT, read: { notes: true, questions: true, document_ids: [DOC] }, left_out: { document_ids: [LAB] } })
  const row = state.tables.vet_visit_summaries[0] as Json
  row.manifest.files = row.manifest.files.map((f: Json) => (f.id === LAB ? { id: LAB, status: 'refused' } : f))
  assertEquals((await read(state)).body.summary.stale, { kind: 'file', title: 'Discharge PDF' })
  // The same entry on a page still of a kind nothing reads (a HEIC) stays unremarkable.
  ;(state.tables.vet_documents.find((d) => d.id === LAB) as Json).mime_type = 'image/heic'
  assertEquals((await read(state)).body.summary.stale, undefined)
})
