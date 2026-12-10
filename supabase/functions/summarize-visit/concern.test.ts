// CUL-3098 (PM ruling A on CUL-3052, round 6's E2): a visit whose notes hold nothing from the
// vet draws the owner's own reasons under "What you went in with", quoted from the notes, from
// a `concern` line. A concern never reads as a finding, a decision, a gap, a tally, a headline,
// a card or a proposal; a file concern is dropped; every other section reads as today.
import { assert, assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts'
import { makeHandler } from './index.ts'
import { DOC, fakeClient, fakeModel, type FakeState, request, scene, VISIT } from './fake.testutil.ts'
import { COPY, drawSummary } from './draw.ts'
import { LINE_KINDS, type StoredLine, validateModelOutput } from './validate.ts'
import { SORT_TOOL } from './model.ts'
import { CODES } from './log.ts'
import { NOV14_NOTES, SEP16_FAITHFUL, SEP16_NOTES } from './visits.testutil.ts'

// deno-lint-ignore no-explicit-any
type Json = any

function draw(notes: string, lines: readonly StoredLine[], notesRead = true) {
  return drawSummary({
    lines, notes, notesRead, questionsRead: false, questions: [],
    filesRead: [], filesLeftOut: [], visitedAt: '2026-11-14', reason: null, petName: 'Nyx',
  })
}

function drawNotes(notes: string, model: unknown, notesRead = true) {
  return draw(notes, validateModelOutput(model, notesRead ? notes : null, []).lines, notesRead)
}

const NOV14_CONCERNS = {
  lines: [
    { kind: 'concern', source: 'notes', quote: 'Vomiting continues on rabbit only.' },
    { kind: 'concern', source: 'notes', quote: 'Congestion, sneezing and coughing, cough is daily.' },
    { kind: 'concern', source: 'notes', quote: 'Pred helped while she was on it', medicine: 'Pred' },
    { kind: 'concern', source: 'notes', quote: 'seem to be helping' },
  ],
  file_text: [],
}

Deno.test('the tool, the validator and the log all know the concern kind', () => {
  assert((LINE_KINDS as readonly string[]).includes('concern'))
  assert((SORT_TOOL.input_schema.properties.lines.items.properties.kind.enum as readonly string[]).includes('concern'))
  assert(CODES.has('concern_from_file'))
})

Deno.test('Nov 14: nothing from the vet, the owner\'s reasons under What you went in with, quoted whole', () => {
  const s = drawNotes(NOV14_NOTES, NOV14_CONCERNS)
  assertEquals(s.empty, COPY.empty)
  assertEquals(s.wentInWith.map((l) => l.text), [
    'Vomiting continues on rabbit only.',
    'Congestion, sneezing and coughing, cough is daily.',
    'Pred helped while she was on it and the cough came back after it ended.',
    // A fragment is widened to its sentence: never "seem to be helping" alone.
    "Zyrtec doesn't seem to be helping.",
  ])
  for (const l of s.wentInWith) {
    assertEquals(l.pointer.source, 'notes')
    assertEquals(l.label, undefined)
    if (l.pointer.source === 'notes') assertEquals(NOV14_NOTES.slice(l.pointer.start, l.pointer.end), l.text)
  }
})

Deno.test('a concern is never a finding, a decision, a call, a tally, a headline, a card, a proposal or a gap', () => {
  const base = drawNotes(NOV14_NOTES, { lines: [] })
  const s = drawNotes(NOV14_NOTES, NOV14_CONCERNS)
  assertEquals([s.found, s.decided, s.calls, s.noted], [[], [], [], []])
  assertEquals(s.tally, base.tally)
  assertEquals(s.headline, base.headline)
  assertEquals(s.card, base.card)
  assertEquals(s.proposals, [])
  // "Pred" was handed as a medicine: no dose or length gap opens for it.
  assertEquals(s.gaps, base.gaps)
  assert(!JSON.stringify(s.gaps).includes('Pred'))
})

Deno.test('a concern stored with a label still opens no gap (the draw holds if the validator is skipped)', () => {
  const quote = 'Pred helped while she was on it and the cough came back after it ended.'
  const start = NOV14_NOTES.indexOf(quote)
  const s = draw(NOV14_NOTES, [{ source: 'notes', kind: 'concern', quote, label: 'Pred', start, end: start + quote.length }])
  assertEquals(s.gaps, draw(NOV14_NOTES, []).gaps)
  assertEquals(s.wentInWith.length, 1)
})

Deno.test('beside anything found or decided, a concern is not drawn at all', () => {
  const s = drawNotes(SEP16_NOTES, {
    lines: [...SEP16_FAITHFUL.lines, { kind: 'concern', source: 'notes', quote: SEP16_NOTES.split('\n')[0] }],
  })
  assert(s.found.length + s.decided.length > 0)
  assertEquals(s.empty, null)
  assertEquals(s.wentInWith, [])
  const without = drawNotes(SEP16_NOTES, SEP16_FAITHFUL)
  assertEquals({ ...s, wentInWith: [] }, { ...without, wentInWith: [] })
})

Deno.test('notes left out: no concern can be kept, nothing is drawn', () => {
  const v = validateModelOutput(NOV14_CONCERNS, null, [])
  assertEquals(v.lines, [])
  assertEquals(v.dropped.notes_not_read, 4)
})

Deno.test('a file concern is dropped and counted; a concern quote not in the notes is dropped', () => {
  const v = validateModelOutput({ lines: [
    { kind: 'concern', source: 'file', file: 1, quote: 'Owner worried about weight loss' },
    { kind: 'concern', source: 'notes', quote: 'She has lost a lot of weight.' },
  ] }, NOV14_NOTES, [{ index: 1, document_id: DOC }])
  assertEquals(v.lines, [])
  assertEquals(v.dropped, { concern_from_file: 1, quote_unfound: 1 })
})

Deno.test('the owner\'s own rates stay theirs: quoted whole, never a tally or a count', () => {
  const s = drawNotes(NOV14_NOTES, { lines: [{ kind: 'concern', source: 'notes', quote: '1.8 a week' }] })
  assertEquals(s.wentInWith.map((l) => l.text), ['My counts: 1.8 a week, then 3.4 on chicken, then 3.1 back on rabbit.'])
  assertEquals(s.tally, drawNotes(NOV14_NOTES, { lines: [] }).tally)
})

Deno.test('a stored summary with no concern line draws an empty section, and every other part as before', () => {
  const s = drawNotes(NOV14_NOTES, { lines: [] })
  assertEquals(s.wentInWith, [])
  assertEquals(s.empty, COPY.empty)
})

async function run(state: FakeState, model: unknown) {
  const { fetchImpl } = fakeModel(model)
  const handler = makeHandler({ clients: () => ({ user: fakeClient(state), admin: fakeClient(state) }), fetchImpl })
  const res = await handler(request({ action: 'summarize', visit_id: VISIT, read: { notes: true, questions: true, document_ids: [] } }))
  return { status: res.status, body: await res.json() as Json, state }
}

Deno.test('end to end · Nov 14: the function returns wentInWith, stores concern lines, and finds nothing', async () => {
  const { status, body, state } = await run(scene({ notes: NOV14_NOTES, visitedAt: '2026-11-14' }), NOV14_CONCERNS)
  assertEquals(status, 200)
  assertEquals(body.summary.empty, COPY.empty)
  assertEquals(body.summary.wentInWith.length, 4)
  assertEquals([body.summary.found, body.summary.decided, body.summary.calls], [[], [], []])
  assertEquals(body.summary.proposals, [])
  const stored = JSON.stringify(state)
  assert(stored.includes('"kind":"concern"'), 'concern lines are stored')
  assert(!/"kind":"concern"[^}]*"label"/.test(stored), 'no concern line is stored with a label')
})

