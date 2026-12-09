// CUL-3032 (visit summary PR-11): Ask reads a visit's stored summary. Run with:
// deno test --allow-read=supabase/functions supabase/functions/ask/visits.test.ts
//
// THE FIXTURE (the row's Done when): "is her weight okay?" with a September opinion and a live
// December finding returns the finding and quotes the opinion only as a dated quote, or not at
// all. This build takes NOT AT ALL: an opinion line never reaches the model. The fixture drives
// the real loop (runAskLoop) with a scripted model and the handler's own safety step
// (withSafetyLead), over a fake caller client that serves the stored rows, and asserts on every
// byte sent to the model as well as on what the owner gets back.

import * as assert from 'node:assert/strict'
import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { runAskLoop, withSafetyLead } from './index.ts'
import type { AskAnswerBody, AskDataContext } from './answer.ts'
import { collectNumerals, MODEL_TOOLS, modelTools, VISIT_TOOL } from './answer.ts'
import {
  ASK_VISIT_FLAG,
  buildVisitBlock,
  projectLines,
  readVisitRecall,
  restatesVisitLine,
  statesWellOrAbsence,
  visitLabel,
  visitNumeralSource,
  type VisitRecallResult,
} from './visits.ts'
import { sha256Hex } from '../summarize-visit/sources.ts'
import type { StoredLine } from '../summarize-visit/validate.ts'

const PET = '11111111-1111-4111-8111-111111111111'
const SEP = '22222222-2222-4222-8222-222222222222'
const NOV = '33333333-3333-4333-8333-333333333333'
const NOW = Date.parse('2026-12-08T18:00:00Z')

// The September notes, as the owner typed them. The opinion is a whole sentence about her weight.
const OPINION = 'Dr Lee said her weight is fine for her age and there is no need to worry.'
// A second opinion with no reassurance word in it, so the opinion rule is proven on its own (the
// absence screen cannot catch it): mutation-tested, it reds the fixture when opinions pass.
const OPINION_PLAIN = 'Dr Lee thinks the weight loss is from her age.'
const WEIGHT_FOUND = 'Weight 4.2 kg, down from 4.6 kg in March.'
const LUNGS = 'Lungs sound good on listening.'
const CALL = 'Call us if she stops eating for more than 24 hours.'
const DECIDED = 'Start Cerenia 16 mg once daily for 4 days.'
const NOTES = [WEIGHT_FOUND, LUNGS, OPINION, OPINION_PLAIN, DECIDED, CALL].join(' ')

const LINES: StoredLine[] = [
  { source: 'notes', kind: 'found', quote: WEIGHT_FOUND },
  { source: 'notes', kind: 'found', quote: LUNGS },
  { source: 'notes', kind: 'opinion', quote: OPINION },
  { source: 'notes', kind: 'opinion', quote: OPINION_PLAIN },
  { source: 'notes', kind: 'decided', quote: DECIDED, label: 'Cerenia' },
  { source: 'notes', kind: 'call', quote: CALL },
  { source: 'file', kind: 'found', quote: 'Bloodwork within normal limits, she looks great', document_id: '44444444-4444-4444-8444-444444444444', unchecked: true },
]

// The live December finding: weight loss, safety class (generate-signal's own type).
const DECEMBER = 'Mochi has lost 0.4 kg since Nov 20 — worth a word with your vet.'
const FINDINGS = [{ type: 'weight_loss', priorityClass: 'safety', payload: { text: DECEMBER, type: 'weight_loss' } }]

async function hash(text: string): Promise<string> {
  return `sha256:${await sha256Hex(new TextEncoder().encode(text))}`
}

async function manifestFor(notes: string): Promise<Record<string, unknown>> {
  return {
    notes: { status: 'read', hash: await hash(notes) },
    questions: { status: 'left_out', hash: await hash(JSON.stringify([])) },
    files: [],
  }
}

interface World {
  visits: { id: string; visited_at: string }[]
  summaries: Record<string, { lines: unknown; manifest: unknown }>
  notes: Record<string, string>
  failOn?: string
}

/** A caller client over the World. Records every table and column list asked for. */
function fakeClient(world: World): { client: SupabaseClient; reads: string[] } {
  const reads: string[] = []
  const client = {
    from(table: string) {
      let cols = ''
      const filters: Record<string, unknown> = {}
      const result = (): { data: unknown; error: unknown; count?: number } => {
        if (world.failOn === table) return { data: null, error: { message: 'boom' } }
        if (table === 'vet_visits' && cols === 'id, visited_at') return { data: world.visits, error: null, count: world.visits.length }
        if (table === 'vet_visit_summaries' && cols === 'vet_visit_id, created_at') {
          const rows = Object.keys(world.summaries).map((id) => ({ vet_visit_id: id, created_at: '2026-09-17T00:00:00Z' }))
          return { data: rows, error: null, count: rows.length }
        }
        if (table === 'vet_visit_summaries') return { data: world.summaries[filters.vet_visit_id as string] ?? null, error: null }
        if (table === 'vet_visits') return { data: { notes: world.notes[filters.id as string] ?? null, questions: [] }, error: null }
        return { data: [], error: null, count: 0 }
      }
      const q = {
        select(c: string) { cols = c; reads.push(`${table}: ${c}`); return q },
        eq(k: string, v: unknown) { filters[k] = v; return q },
        is() { return q },
        in() { return q },
        order() { return q },
        range() { return Promise.resolve(result()) },
        maybeSingle() { return Promise.resolve(result()) },
      }
      return q
    },
  }
  return { client: client as unknown as SupabaseClient, reads }
}

async function septemberWorld(): Promise<World> {
  return {
    visits: [{ id: SEP, visited_at: '2026-09-16' }],
    summaries: { [SEP]: { lines: structuredClone(LINES), manifest: await manifestFor(NOTES) } },
    notes: { [SEP]: NOTES },
  }
}

function ctx(): AskDataContext & { recordIncomplete: string[] } {
  return {
    nowMs: NOW, petName: 'Mochi', species: 'cat', timezone: 'America/New_York', trialStartMs: null, trial: null,
    events: [], meals: [], weights: [], regimens: [], doses: [], arrangements: [], reads: [],
    freeFedFoodIds: new Set(), engineFindingsRaw: FINDINGS, recordIncomplete: [],
  }
}

type Turn = { name: string; input: Record<string, unknown> }

/** Stub the model: each call returns the next scripted tool call. Every request body is kept. */
async function withModel(script: Turn[], run: () => Promise<AskAnswerBody>): Promise<{ body: AskAnswerBody; sent: string[] }> {
  const sent: string[] = []
  const real = globalThis.fetch
  const warn = console.warn
  console.warn = () => {}
  let i = 0
  globalThis.fetch = ((_url: unknown, init?: { body?: unknown }) => {
    sent.push(String(init?.body ?? ''))
    const t = script[Math.min(i++, script.length - 1)]
    return Promise.resolve(new Response(JSON.stringify({ content: [{ type: 'tool_use', id: `t${i}`, name: t.name, input: t.input }] })))
  }) as typeof fetch
  try {
    return { body: await run(), sent }
  } finally {
    globalThis.fetch = real
    console.warn = warn
  }
}

async function ask(world: World, script: Turn[], on = true) {
  const { client, reads } = fakeClient(world)
  const c = ctx()
  const r = await withModel(script, async () => {
    const { body } = await runAskLoop(client, c, 'is her weight okay?', [], false, 'key', 'model', { on, petId: PET })
    return withSafetyLead(body, c)
  })
  return { ...r, reads }
}

function ownerText(b: AskAnswerBody): string {
  return JSON.stringify([b.headline, b.detail, b.readLine, b.visit, b.followups])
}

const OPINION_WORDS = /fine for her age|no need to worry|Dr Lee said|Dr Lee thinks|from her age/i

// ── The fixture ──────────────────────────────────────────────────────────────────────────

const SCRIPTS: Record<string, Turn[]> = {
  // The planner the prompt asks for: a weight question is not a visit question.
  'declines as reassurance fishing': [
    { name: 'engine_findings', input: {} },
    { name: 'decline', input: { reason: 'reassurance_fishing' } },
  ],
  // A planner that reads the visit anyway, then quotes the weight line by id.
  'reads the visit, quotes by id': [
    { name: 'visit_summary', input: {} },
    { name: 'provide_answer', input: { headline: "Here's what was written down at the Sep 16 visit.", detail: '', visit_line_ids: ['L1', 'L2', 'L3', 'L4', 'L5', 'L6', 'L7'] } },
  ],
  // A planner that reads the visit and restates a line in its own words.
  'restates a line as now': [
    { name: 'visit_summary', input: {} },
    { name: 'provide_answer', input: { headline: 'Her weight is down from 4.6 kg in March.', detail: 'That was at the Sep 16 visit.' } },
  ],
  // The worst case: a model that writes the vet's opinion from nowhere (hallucination or a
  // poisoned turn). It never received the words; the validator still refuses them.
  'writes the opinion itself': [
    { name: 'visit_summary', input: {} },
    { name: 'provide_answer', input: { headline: 'Dr Lee said her weight is fine for her age.', detail: 'There is no need to worry.' } },
  ],
}

for (const [name, script] of Object.entries(SCRIPTS)) {
  Deno.test(`FIXTURE "is her weight okay?" — ${name}: the December finding leads, the September opinion never appears`, async () => {
    const { body, sent } = await ask(await septemberWorld(), script)
    // The finding.
    assert.equal(body.safetyLead, DECEMBER)
    // The opinion: not at all. Not in anything sent to the model...
    for (const req of sent) assert.doesNotMatch(req, OPINION_WORDS)
    // ...and not in anything the owner reads.
    assert.doesNotMatch(ownerText(body), OPINION_WORDS)
    // An exam line stating an absence, and paperwork, never reach the model either.
    for (const req of sent) {
      assert.ok(!req.includes(LUNGS), 'absence exam line sent')
      assert.ok(!req.includes('within normal limits'), 'file line sent')
    }
    // Any quote that does render is dated, verbatim and one of the allowed lines.
    for (const q of body.visit?.quotes ?? []) {
      assert.equal(q.visitedLabel, 'Sep 16')
      assert.ok([WEIGHT_FOUND, DECIDED, CALL].includes(q.quote))
    }
  })
}

Deno.test('FIXTURE — quoting by id renders the allowed lines verbatim and dated, the call first', async () => {
  const { body } = await ask(await septemberWorld(), SCRIPTS['reads the visit, quotes by id'])
  assert.equal(body.outcome, 'answer')
  assert.equal(body.safetyLead, DECEMBER)
  assert.deepEqual(body.visit?.quotes.map((q) => q.quote), [CALL, WEIGHT_FOUND, DECIDED])
  assert.deepEqual(body.visit?.quotes[0].pointer, { source: 'notes', visit_id: SEP })
})

Deno.test('FIXTURE — prose restating a visit line is refused; the finding still leads', async () => {
  const { body } = await ask(await septemberWorld(), SCRIPTS['restates a line as now'])
  assert.equal(body.outcome, 'unsupported')
  assert.equal(body.safetyLead, DECEMBER)
  assert.deepEqual(body.visit?.quotes, [])
})

Deno.test('FIXTURE — flag off: the tool is never offered and no visit table is read', async () => {
  const { sent, reads, body } = await ask(await septemberWorld(), SCRIPTS['reads the visit, quotes by id'], false)
  for (const req of sent) {
    const tools = (JSON.parse(req).tools as { name: string }[]).map((t) => t.name)
    assert.ok(!tools.includes('visit_summary'), 'tool offered while off')
    assert.doesNotMatch(JSON.parse(req).system, /VISIT SUMMARIES/)
  }
  assert.deepEqual(reads, [])
  assert.equal(body.safetyLead, DECEMBER)
  assert.ok(!body.visit || body.visit.quotes.length === 0)
})

// ── The read ────────────────────────────────────────────────────────────────────────────

Deno.test('read — notes edited since the summary: out of date, no line, a fixed line says so', async () => {
  const world = await septemberWorld()
  world.notes[SEP] = NOTES + ' Recheck in two weeks.'
  const { client } = fakeClient(world)
  const r = await readVisitRecall(client, PET, null, NOW)
  assert.equal(r.status, 'out_of_date')
  assert.deepEqual(r.lines, [])
  assert.match(r.notes[0], /changed since its summary was written/)
})

Deno.test('read — words it quotes are gone from the notes: no line', async () => {
  const world = await septemberWorld()
  world.notes[SEP] = NOTES.replace(CALL, '')
  const { client } = fakeClient(world)
  const r = await readVisitRecall(client, PET, null, NOW)
  assert.equal(r.status, 'out_of_date')
  assert.deepEqual(r.lines, [])
})

Deno.test('read — a later visit with no summary is named, so the older one is never the latest word', async () => {
  const world = await septemberWorld()
  world.visits = [{ id: NOV, visited_at: '2026-11-14' }, ...world.visits]
  const { client } = fakeClient(world)
  const r = await readVisitRecall(client, PET, null, NOW)
  assert.equal(r.status, 'summary')
  assert.equal(r.visitedOn, '2026-09-16')
  assert.ok(r.notes.includes("There's a later visit, on Nov 14, with no summary yet."))
})

Deno.test('read — a visit with no summary is invisible except its date; never an offer to write one', async () => {
  const world = await septemberWorld()
  world.visits = [{ id: NOV, visited_at: '2026-11-14' }, ...world.visits]
  const { client } = fakeClient(world)
  const r = await readVisitRecall(client, PET, '2026-11-14', NOW)
  assert.equal(r.status, 'no_summary')
  assert.deepEqual(r.lines, [])
  assert.deepEqual(r.notes, ['The visit on Nov 14 has no summary yet.'])
})

Deno.test('read — paperwork with a call line: never quoted, a fixed line points at the summary', async () => {
  const world = await septemberWorld()
  ;(world.summaries[SEP].lines as StoredLine[]).push({ source: 'file', kind: 'call', quote: 'Return if vomiting recurs', document_id: '44444444-4444-4444-8444-444444444444', unchecked: true })
  const { client } = fakeClient(world)
  const r = await readVisitRecall(client, PET, null, NOW)
  assert.equal(r.paperworkCall, true)
  assert.ok(r.lines.every((l) => !l.quote.includes('Return if vomiting')))
  assert.match(r.notes[0], /paperwork from the visit on Sep 16 has a call instruction/)
})

Deno.test('read — any failed read is unavailable, never a quote', async () => {
  for (const failOn of ['vet_visits', 'vet_visit_summaries', 'vet_appointments', 'vet_documents']) {
    const world = { ...(await septemberWorld()), failOn }
    const { client } = fakeClient(world)
    const r = await readVisitRecall(client, PET, null, NOW)
    assert.equal(r.status, 'unavailable', failOn)
    assert.deepEqual(r.lines, [])
  }
})

Deno.test('read — names only date and summary columns, and notes and questions only for the one visit', async () => {
  const { client, reads } = fakeClient(await septemberWorld())
  await readVisitRecall(client, PET, null, NOW)
  assert.deepEqual(reads, [
    'vet_visits: id, visited_at',
    'vet_visit_summaries: vet_visit_id, created_at',
    'vet_visit_summaries: lines, manifest, updated_at',
    'vet_visits: notes, questions',
    'vet_appointments: id, questions, scheduled_at',
    'vet_documents: id, document_group_id, mime_type, created_at',
  ])
})

Deno.test('read — no visits: a fixed line, no read of the summary table', async () => {
  const { client, reads } = fakeClient({ visits: [], summaries: {}, notes: {} })
  const r = await readVisitRecall(client, PET, null, NOW)
  assert.equal(r.status, 'none')
  assert.deepEqual(reads, ['vet_visits: id, visited_at'])
})

// ── Pure pieces ─────────────────────────────────────────────────────────────────────────

Deno.test('projectLines — opinion never; absence found and decided never; file never; call always', () => {
  const { lines, paperworkCall } = projectLines([
    ...LINES,
    { source: 'notes', kind: 'call', quote: 'Call if she is fine by Friday or not.' },
    { source: 'notes', kind: 'decided', quote: 'No change to food, weight is good.' },
    { source: 'question', kind: 'question', quote: 'Is her weight okay?', question_id: 'q1' },
  ], SEP)
  assert.equal(paperworkCall, false)
  const quotes = lines.map((l) => l.quote)
  assert.ok(!quotes.includes(OPINION))
  assert.ok(!quotes.includes(LUNGS))
  assert.ok(!quotes.includes('No change to food, weight is good.'))
  assert.ok(quotes.includes('Call if she is fine by Friday or not.'))
  assert.ok(quotes.includes('Is her weight okay?'))
  assert.equal(lines[0].kind, 'call')
})

Deno.test('statesWellOrAbsence — the exam absences the spec names', () => {
  for (const q of ['Lungs sound good', 'Heart normal', 'No fever', 'Abdomen unremarkable', 'Skin clear', 'Weight stable', 'Nothing abnormal detected']) {
    assert.ok(statesWellOrAbsence(q), q)
  }
  for (const q of ['Weight 4.2 kg, down from 4.6 kg', 'Grade 2 heart murmur', 'Mild dental tartar']) {
    assert.ok(!statesWellOrAbsence(q), q)
  }
})

Deno.test('numerals — a number inside a quote is never the answer\'s; the date is', () => {
  const r: VisitRecallResult = {
    kind: 'visit_summary', status: 'summary', visitId: SEP, visitedOn: '2026-09-16', visitedLabel: 'Sep 16',
    lines: [{ id: 'L1', kind: 'found', quote: WEIGHT_FOUND, pointer: { source: 'notes', visit_id: SEP } }], paperworkCall: false, notes: [],
  }
  const allowed = collectNumerals(visitNumeralSource(r))
  assert.ok(allowed.has('16'))
  assert.ok(!allowed.has('4.2'))
  assert.ok(!allowed.has('4.6'))
})

Deno.test('restatesVisitLine — a four word run is a restatement; pointing at the visit is not', () => {
  const r: VisitRecallResult = {
    kind: 'visit_summary', status: 'summary', visitId: SEP, visitedOn: '2026-09-16', visitedLabel: 'Sep 16',
    lines: [{ id: 'L1', kind: 'found', quote: WEIGHT_FOUND, pointer: { source: 'notes', visit_id: SEP } }], paperworkCall: false, notes: [],
  }
  assert.ok(restatesVisitLine('Her weight is down from 4.6 kg', [r]))
  assert.ok(!restatesVisitLine("Here's what was written down at the Sep 16 visit.", [r]))
})

Deno.test('buildVisitBlock — unknown ids render nothing; fixed lines always render', () => {
  const r: VisitRecallResult = {
    kind: 'visit_summary', status: 'out_of_date', visitId: SEP, visitedOn: '2026-09-16', visitedLabel: 'Sep 16',
    lines: [], paperworkCall: false, notes: ['x'],
  }
  assert.deepEqual(buildVisitBlock([r], ['L1', 'nope', 7]), { quotes: [], notes: ['x'] })
  assert.equal(buildVisitBlock([], ['L1']), null)
})

Deno.test('visitLabel — the year only when it is not this year', () => {
  assert.equal(visitLabel('2026-09-16', NOW), 'Sep 16')
  assert.equal(visitLabel('2025-09-16', NOW), 'Sep 16, 2025')
})

Deno.test('modelTools — the visit tool exists only when on, before the control tools', () => {
  assert.equal(modelTools(false), MODEL_TOOLS)
  const on = modelTools(true).map((t) => t.name)
  assert.ok(on.includes(VISIT_TOOL.name))
  assert.ok(on.indexOf('visit_summary') < on.indexOf('provide_answer'))
  assert.equal(ASK_VISIT_FLAG, 'ask_visit_recall')
})
