// Every counterexample the two reviewers broke the first build with (CUL-3024, pass 1),
// pinned so each fix stays fixed. Adversarial B1 to B8 and the privacy findings 1 to 3.
import { assert, assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts'
import { makeHandler } from './index.ts'
import { DOC, docRow, fakeClient, fakeModel, type FakeState, jpeg, PET, request, scene, VISIT } from './fake.testutil.ts'
import { COPY, drawSummary, fillsDose, fillsLength, fillsRecheck, GAP_ANY_MEDICINE } from './draw.ts'
import { scanCallConditions } from './scan.ts'
import { widen } from './text.ts'
import { type StoredLine, validateModelOutput } from './validate.ts'
import { carriesMetadata } from './sources.ts'
import { NOV14_NOTES, SEP16_FAITHFUL, SEP16_NOTES } from './visits.testutil.ts'

// deno-lint-ignore no-explicit-any
type Json = any

function drawNotes(notes: string, model: unknown) {
  const v = validateModelOutput(model, notes, [])
  return drawSummary({
    lines: v.lines, notes, notesRead: true, questionsRead: false, questions: [],
    filesRead: [], filesLeftOut: [], visitedAt: '2026-09-16', reason: null, petName: 'Nyx',
  })
}

Deno.test('B2 · a fragment that also appears in the owner\'s own question binds to the vet\'s instruction', () => {
  const notes = "My question: what if she's still vomiting next week?\nVet: if she's still vomiting next week, call us today."
  const s = drawNotes(notes, { lines: [{ kind: 'call', source: 'notes', quote: "if she's still vomiting next week" }] })
  assertEquals(s.headline.text, "Vet: if she's still vomiting next week, call us today.")
})

Deno.test('B3 · "p.m." and "e.r." never cut a call clock', () => {
  const t = "Call before 5 p.m. today if she hasn't peed. Next."
  const w = widen(t, 0, 13, false)
  assertEquals(t.slice(w.start, w.end), "Call before 5 p.m. today if she hasn't peed.")
  const t2 = 'If she collapses go to the e.r. right away. Food as normal.'
  const w2 = widen(t2, 0, 10, false)
  assertEquals(t2.slice(w2.start, w2.end), 'If she collapses go to the e.r. right away.')
})

Deno.test('B4 · a strength, a concentration, a recheck interval, an illness history, a negation or another medicine never fills a gap', () => {
  assertEquals(fillsDose('Pred 5 mg tabs', 'Pred'), false)
  assertEquals(fillsDose('Metacam 1.5mg/ml', 'Metacam'), false)
  assertEquals(fillsDose('Pred 5 mg once daily', 'Pred'), true)
  assertEquals(fillsLength('Clavamox twice a day. Recheck in 2 weeks.', 'Clavamox'), false)
  assertEquals(fillsLength('Vomiting for 3 days so Cerenia once a day.', 'Cerenia'), false)
  assertEquals(fillsLength('No Metacam for 5 days.', 'Metacam'), false)
  assertEquals(fillsLength('Motozol once a day and Pred for 10 days.', 'Motozol'), false)
  assertEquals(fillsLength('Motozol for 14 days.', 'Motozol'), true)
  assertEquals(fillsRecheck('Ran bloods, results back in 2 days.'), false)
  assertEquals(fillsRecheck('Come back in 2 weeks if still itchy'), false)
  assertEquals(fillsRecheck('Recheck in 2 weeks.'), true)
})

Deno.test('B5 · an opinion labelled as a call never leads; a call sentence carrying an opinion leads from its call clause', () => {
  const mis = drawNotes(SEP16_NOTES, { lines: [{ kind: 'call', source: 'notes', quote: "wasn't very concerned about this loss" }] })
  assert(!mis.headline.text.includes('concerned'))
  assert(!JSON.stringify(mis.card).includes('concerned'))
  assert(mis.gaps!.items.includes(COPY.gapCall))

  const notes = "The vet wasn't worried about the murmur, but call if she gets winded."
  const s = drawNotes(notes, { lines: [{ kind: 'call', source: 'notes', quote: 'call if she gets winded' }] })
  assertEquals(s.headline.text, 'but call if she gets winded.')
  assertEquals(notes.slice((s.headline.pointer as Json).start, (s.headline.pointer as Json).end), s.headline.text)
  assert(!JSON.stringify(s.card).includes('worried'))
})

Deno.test('B6 · appetite, urination, breathing and "be seen" call shapes are matched', () => {
  for (const t of [
    "If she hasn't eaten by tomorrow, take her in.",
    "If she doesn't eat for 24 hours we need to see her.",
    'If she refuses food, she needs to be seen today.',
    'If he is straining in the litter box, go straight to the after-hours clinic.',
    'Sooner if she has trouble breathing.',
  ]) assert(scanCallConditions(t).length > 0, t)
})

Deno.test('B6 · a "Call if:" list is one call, bullets and all', () => {
  const notes = 'Plan below.\nCall if:\n- not eating for 24 hrs\n- blood in vomit\nOther stuff.'
  const s = drawNotes(notes, { lines: [{ kind: 'call', source: 'notes', quote: 'Call if:' }] })
  assertEquals(s.headline.text, 'Call if:\n- not eating for 24 hrs\n- blood in vomit')
})

Deno.test('B7 · an opinion keeps a caveat opened by "However"', () => {
  const notes = "She wasn't concerned about the murmur. However, it should be rechecked at the next visit. Food as needed."
  const s = drawNotes(notes, { lines: [{ kind: 'opinion', source: 'notes', quote: "wasn't concerned about the murmur" }] })
  assertEquals(s.noted[0].text, "She wasn't concerned about the murmur. However, it should be rechecked at the next visit.")
})

Deno.test('B8a · visit 2: the owner\'s worries labelled as findings are refused, and the empty line stands', () => {
  const s = drawNotes(NOV14_NOTES, { lines: [
    { kind: 'found', source: 'notes', quote: 'Vomiting continues on rabbit only.' },
    { kind: 'found', source: 'notes', quote: 'Is this much vomiting normal?' },
    { kind: 'decided', source: 'notes', quote: 'Should we run more tests?' },
  ] })
  assertEquals(s.found, [])
  assertEquals(s.decided, [])
  assertEquals(s.empty, COPY.empty)
})

Deno.test('B8b · a dosing line with no medicine label still opens a medicine gap', () => {
  const s = drawNotes(SEP16_NOTES, { lines: [{ kind: 'decided', source: 'notes', quote: 'Pred. 10d full strength dose then taper.' }] })
  assert(s.gaps!.items.includes(GAP_ANY_MEDICINE))
})

Deno.test('B8d · a call widened past the cap keeps the words the model pointed at', () => {
  const notes = 'word '.repeat(500) + 'if she is still coughing give us a call ' + 'word '.repeat(10)
  const s = drawNotes(notes, { lines: [{ kind: 'call', source: 'notes', quote: 'if she is still coughing give us a call' }] })
  assertEquals(s.calls[0].text, 'if she is still coughing give us a call')
})

Deno.test('residual · a file call keeps its threshold and its clock through the screens', () => {
  const v = validateModelOutput({ lines: [
    { kind: 'call', source: 'file', file: 1, quote: 'Call if temp over 103.5 (39.7 C) tonight' },
    { kind: 'call', source: 'file', file: 1, quote: 'If not better in 2 days dr Lee wants a call' },
    { kind: 'call', source: 'file', file: 1, quote: 'Call 555-010-0199 if vomiting continues' },
  ] }, null, [{ index: 1, document_id: 'd' }])
  assertEquals(v.lines.map((l: StoredLine) => l.quote), [
    'Call if temp over 103.5 (39.7 C) tonight',
    'If not better in 2 days dr Lee wants a call',
    'Call [removed] if vomiting continues',
  ])
})

// ── The privacy findings ─────────────────────────────────────────────────────

const KEY = `${PET}/${DOC}.jpg`
const READ_ALL = { notes: true, questions: true, document_ids: [DOC] }
function withPhoto(): FakeState {
  return scene({ notes: SEP16_NOTES, documents: [docRow({ id: DOC })], storage: { [KEY]: { raw: jpeg('raw v1'), transformed: jpeg('stripped v1') } } })
}
async function call(state: FakeState, body: unknown) {
  const m = fakeModel(SEP16_FAITHFUL)
  const res = await makeHandler({ clients: () => ({ user: fakeClient(state), admin: fakeClient(state) }), fetchImpl: m.fetchImpl })(request(body))
  return await res.json() as Json
}

Deno.test('privacy 1 · a Storage blip on read keeps the summary and says the file could not be read', async () => {
  const state = withPhoto()
  await call(state, { action: 'summarize', visit_id: VISIT, read: READ_ALL })
  state.flaky = new Set([KEY])
  assertEquals(await call(state, { action: 'read', visit_id: VISIT }), { ok: false, reason: 'file_unreadable' })
  assertEquals(state.tables.vet_visit_summaries.length, 1)
})

Deno.test('privacy 2 · bytes replaced during the model call leave the earlier summary untouched', async () => {
  const state = withPhoto()
  state.tables.vet_visit_summaries = [{ vet_visit_id: VISIT, pet_id: PET, lines: [], manifest: {}, marker: 'earlier' }]
  // Downloads 1 and 2 are the raw read and the transform; the swap lands before the pre-write check.
  state.afterDownload = (_p, n) => { if (n === 2) state.storage[KEY] = { raw: jpeg('raw v2'), transformed: jpeg('stripped v2') } }
  const r = await call(state, { action: 'summarize', visit_id: VISIT, read: READ_ALL })
  assertEquals(r.reason, 'source_gone')
  assertEquals(state.tables.vet_visit_summaries[0].marker, 'earlier')
  assert(!state.calls.some((c) => c.table === 'vet_visit_summaries' && c.op === 'upsert'))
})

Deno.test('privacy 3 · the post-commit check deletes only the version this request wrote', async () => {
  const s2 = withPhoto()
  // Downloads per request: 1 raw, 2 transform, 3 the pre-write hash, 4 the post-write hash.
  // The bytes change right after 3 (so the write goes ahead), and before the delete another
  // phone writes a newer version of the summary.
  s2.afterDownload = (_p, n) => {
    if (n === 3) s2.storage[KEY] = { raw: jpeg('raw v3'), transformed: jpeg('stripped v3') }
    if (n === 4) {
      const row = s2.tables.vet_visit_summaries[0]
      if (row) row.updated_at = '2099-01-01T00:00:00.000Z'
    }
  }
  const r2 = await call(s2, { action: 'summarize', visit_id: VISIT, read: READ_ALL })
  assertEquals(r2.reason, 'source_gone')
  assertEquals(s2.tables.vet_visit_summaries.length, 1, 'the newer version is kept')
  const del = s2.calls.find((c) => c.table === 'vet_visit_summaries' && c.op === 'delete')!
  assert(del.filters.some(([op, col]) => op === 'eq' && col === 'updated_at'), 'the delete names a version')

  // Without the newer write, the same race deletes this request's own row.
  const s3 = withPhoto()
  s3.afterDownload = (_p, n) => { if (n === 3) s3.storage[KEY] = { raw: jpeg('raw v3'), transformed: jpeg('stripped v3') } }
  assertEquals((await call(s3, { action: 'summarize', visit_id: VISIT, read: READ_ALL })).reason, 'source_gone')
  assertEquals(s3.tables.vet_visit_summaries.length, 0)
})

Deno.test('residual · a transform that hands back metadata is refused, never sent', async () => {
  const exif = new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0x00, 0x10, 0x45, 0x78, 0x69, 0x66, 0x00, 0x00, 1, 2, 3])
  assert(carriesMetadata(exif))
  assert(!carriesMetadata(jpeg('plain pixels')))
  const state = withPhoto()
  state.storage[KEY] = { raw: jpeg('raw'), transformed: exif }
  const r = await call(state, { action: 'summarize', visit_id: VISIT, read: READ_ALL })
  assertEquals(r.reason, 'file_unreadable')
  assertEquals(state.rpcs.length, 0)
})

Deno.test('residual · an unexpected throw is a logged code, never the runtime\'s own error print', async () => {
  const res = await makeHandler({ clients: () => { throw new Error('PLANT-SECRET') } })(request({ action: 'read', visit_id: VISIT }))
  assertEquals(await res.json(), { ok: false, reason: 'failed' })
  assertEquals(res.status, 500)
})
