// CUL-3098 (PM ruling A on CUL-3052, round 6's E2): a visit whose notes hold nothing from the
// vet draws the owner's own reasons under "What you went in with", quoted from the notes, from
// a `concern` line. A concern never reads as a finding, a decision, a gap, a tally, a headline,
// a card or a proposal; a file concern is dropped; every other section reads as today.
import { assert, assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts'
import { makeHandler } from './index.ts'
import { DOC, fakeClient, fakeModel, type FakeState, request, scene, VISIT } from './fake.testutil.ts'
import { COPY, drawSummary } from './draw.ts'
import { LINE_KINDS, MAX_CONCERNS, type StoredLine, validateModelOutput } from './validate.ts'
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


// Adversarial pass 1 on CUL-3098: each counterexample that broke the first build.
Deno.test('adv A, H · a concern whose sentence reports the vet\'s words or reassurance is dropped, never drawn as the owner\'s', () => {
  for (const [notes, quote] of [
    ["Worried about her weight, but the vet said she's fine and not to worry.\nNotes from the visit itself.", 'Worried about her weight'],
    ['worried about vomiting vet said its hairballs nothing to worry about', 'worried about vomiting'],
    ['Dr C thinks it is allergies. Still coughing at night.', 'Dr C thinks it is allergies.'],
  ]) {
    const v = validateModelOutput({ lines: [{ kind: 'concern', source: 'notes', quote }] }, notes, [])
    assertEquals(v.lines, [], notes)
    assertEquals(v.dropped, { concern_attributed: 1 })
    assertEquals(draw(notes, v.lines).wentInWith, [])
  }
})

Deno.test('adv B · a "concern" below a notes from the visit heading is the visit, and is dropped', () => {
  const notes = 'Vomiting continues on rabbit only.\nNotes from the visit:\nKidney values high, likely CKD.'
  const v = validateModelOutput({ lines: [
    { kind: 'concern', source: 'notes', quote: 'Vomiting continues on rabbit only.' },
    { kind: 'concern', source: 'notes', quote: 'Kidney values high' },
  ] }, notes, [])
  assertEquals(v.lines.map((l) => l.quote), ['Vomiting continues on rabbit only.'])
  assertEquals(v.dropped, { concern_attributed: 1 })
})

Deno.test('adv D · the line cap never pushes a call out: 81 concerns ahead of a call keep the call', () => {
  const worries = Array.from({ length: 81 }, (_, i) => `Worry number ${i} about her.`)
  const call = 'Recheck kidney values in 2 weeks.'
  const notes = [...worries, call].join('\n')
  const v = validateModelOutput({ lines: [
    ...worries.map((quote) => ({ kind: 'concern', source: 'notes', quote })),
    { kind: 'call', source: 'notes', quote: call },
  ] }, notes, [])
  assert(v.lines.some((l) => l.kind === 'call' && l.quote === call))
  assertEquals(v.lines.filter((l) => l.kind !== 'call').length, MAX_CONCERNS)
  assertEquals(v.dropped.over_limit, 81 - MAX_CONCERNS)
})

// Adversarial pass 2 on CUL-3098: each counterexample that broke 9d85c9f.
Deno.test('adv2 · a concern carrying a reassurance, a result or a settled worry is dropped, with or without a name', () => {
  for (const notes of [
    "Worried about her weight, she's fine now.",
    'Worried about her weight but it turned out to be nothing.',
    'She stopped eating 2 days ago, X-ray was clear so not worried anymore.',
    "Vomiting, she mentioned it's just hairballs.",
    "Vomiting — explained it's hairballs, nothing to worry about.",
    'Vomiting (veterinary team: benign)',
    'Not eating for 2 days. Bloodwork normal, all good.',
  ]) {
    const v = validateModelOutput({ lines: [{ kind: 'concern', source: 'notes', quote: notes }] }, notes, [])
    assertEquals(v.lines, [], notes)
    assertEquals(draw(notes, v.lines).wentInWith, [], notes)
  }
})

Deno.test('adv2 · a concern widened across a line break (a heading\'s colon list) is dropped', () => {
  const notes = 'Reasons for going:\n- not eating since Sunday\n- labs came back normal, nothing to worry about'
  const v = validateModelOutput({ lines: [{ kind: 'concern', source: 'notes', quote: 'Reasons for going:' }] }, notes, [])
  assertEquals(v.lines, [])
})

Deno.test('adv2 · the owner\'s plain intake worry is still kept: a decline is never screened as settled', () => {
  const notes = "She hasn't eaten in two days."
  const v = validateModelOutput({ lines: [{ kind: 'concern', source: 'notes', quote: notes }] }, notes, [])
  assertEquals(v.lines.map((l) => l.quote), [notes])
})

Deno.test('adv2 · 80 concerns listed ahead of a finding and a plan never push them out', () => {
  const days = Array.from({ length: 80 }, (_, i) => `Day ${i}: she ate less than half her bowl.`)
  const found = 'Kidney values up, creatinine 3.1.'
  const decided = 'Recheck bloods in 2 weeks.'
  const notes = [...days, found, decided].join('\n')
  const v = validateModelOutput({ lines: [
    ...days.map((quote) => ({ kind: 'concern', source: 'notes', quote })),
    { kind: 'found', source: 'notes', quote: found },
    { kind: 'decided', source: 'notes', quote: decided },
  ] }, notes, [])
  assert(v.lines.some((l) => l.kind === 'found' && l.quote === found))
  assert(v.lines.some((l) => l.kind === 'decided' && l.quote === decided))
  assertEquals(v.lines.filter((l) => l.kind === 'concern').length, MAX_CONCERNS)
  const s = draw(notes, v.lines)
  assertEquals(s.empty, null)
  assertEquals(s.wentInWith, [])
})

Deno.test('adv2 · a malformed item past the cap is counted malformed, never over_limit', () => {
  const v = validateModelOutput({ lines: [
    ...Array.from({ length: 80 }, (_, i) => ({ kind: 'found', source: 'notes', quote: `Finding number ${i} here.` })),
    { kind: 'nonsense', source: 'notes', quote: 'whatever words' },
  ] }, Array.from({ length: 80 }, (_, i) => `Finding number ${i} here.`).join('\n'), [])
  assertEquals(v.dropped.malformed, 1)
})
