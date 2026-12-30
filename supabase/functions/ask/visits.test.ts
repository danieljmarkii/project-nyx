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
import { CUT_OFF_LINE, MODEL_TOOLS, modelTools, VISIT_TOOL } from './answer.ts'
import {
  ASK_VISIT_FLAG,
  MAX_LATER_SCAN,
  buildVisitBlock,
  projectLines,
  readVisitRecall,
  statesWellOrAbsence,
  visitLabel,
  VISIT_COPY,
  type VisitRecallResult,
} from './visits.ts'
import { sha256Hex } from '../summarize-visit/sources.ts'
import type { StoredLine } from '../summarize-visit/validate.ts'
import { JUDGE_MODEL } from './judge.ts'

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
  /** A visit's own `questions` column (CUL-3056: noted answers are scanned). */
  questions?: Record<string, unknown>
  failOn?: string
  /** Fail the notes read for this one visit only (CUL-3056: a sibling's failure). */
  failVisit?: string
  /** Fail one table's read for one visit only, as a query error (fetchAll throws on it). */
  failTableFor?: { table: string; visitId: string }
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
        if (world.failTableFor?.table === table && world.failTableFor.visitId === filters.vet_visit_id) return { data: null, error: { message: 'boom' } }
        if (table === 'vet_visits' && world.failVisit === filters.id) return { data: null, error: { message: 'boom' } }
        if (table === 'vet_visits') return { data: { notes: world.notes[filters.id as string] ?? null, questions: world.questions?.[filters.id as string] ?? [] }, error: null }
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

type Turn = { name: string; input: Record<string, unknown>; stop?: string }

const logs: string[] = []

/** Stub the model: each call returns the next scripted tool call. Every request body is kept. */
async function withModel(script: Turn[], run: () => Promise<AskAnswerBody>): Promise<{ body: AskAnswerBody; sent: string[] }> {
  const sent: string[] = []
  const real = globalThis.fetch
  const warn = console.warn
  const err = console.error
  const log = console.log
  logs.length = 0
  // Captured, not discarded: the log is checked for visit content (spec §7.2 item 9, §10).
  console.warn = (...a: unknown[]) => { logs.push(a.map(String).join(' ')) }
  console.error = (...a: unknown[]) => { logs.push(a.map(String).join(' ')) }
  console.log = (...a: unknown[]) => { logs.push(a.map(String).join(' ')) }
  let i = 0
  globalThis.fetch = ((_url: unknown, init?: { body?: unknown }) => {
    sent.push(String(init?.body ?? ''))
    const t = script[Math.min(i++, script.length - 1)]
    return Promise.resolve(new Response(JSON.stringify({ content: [{ type: 'tool_use', id: `t${i}`, name: t.name, input: t.input }], stop_reason: t.stop })))
  }) as typeof fetch
  try {
    return { body: await run(), sent }
  } finally {
    globalThis.fetch = real
    console.warn = warn
    console.error = err
    console.log = log
  }
}

async function ask(world: World, script: Turn[], on = true) {
  const { client, reads } = fakeClient(world)
  const c = ctx()
  const r = await withModel(script, async () => {
    const loop = await runAskLoop(client, c, 'is her weight okay?', [], false, 'key', 'model', { on, petId: PET }, () => Promise.resolve(true))
    // Every word beside a visit is code's, so there is nothing of the model's to replace (CUL-3527).
    if (loop.body.visit && loop.body.substantive) assert.equal(loop.ownWords, null)
    return withSafetyLead(loop, c)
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
    { name: 'provide_answer', input: { headline: "Here's what was written down at the Sep 16 visit.", detail: '', visit_line_ids: ['v1.L1', 'v1.L2', 'v1.L3', 'v1.L4', 'v1.L5', 'v1.L6', 'v1.L7'] } },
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
    // No visit word or number in any log line, on any branch (rls-privacy-reviewer blocking 1:
    // `unverified_number:4.6` logged the September weight).
    for (const line of logs) {
      assert.doesNotMatch(line, /4\.2|4\.6|Cerenia|Weight|Lungs|stops eating|Dr Lee/, line)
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
  // Every quote stands under the caveat, and the withheld lines are said to exist.
  assert.ok(body.visit?.notes.includes("Written at the visit on Sep 16. It can't tell how Mochi is doing now."))
  assert.ok(body.visit?.notes.includes("Some of what was written at the visit on Sep 16 isn't shown here. Open the visit's summary to read all of it."))
})

Deno.test('FIXTURE — the call renders even when the model picks nothing (adversarial B3a)', async () => {
  const { body } = await ask(await septemberWorld(), [
    { name: 'visit_summary', input: {} },
    { name: 'provide_answer', input: { headline: "Here's what was written down at the Sep 16 visit.", detail: '', visit_line_ids: ['v1.L3'] } },
  ])
  assert.equal(body.visit?.quotes[0].quote, CALL)
})

Deno.test('FIXTURE — engine silent, "is her weight okay?": no wellness line reaches the model; any quote stands under the caveat', async () => {
  const world = await septemberWorld()
  const steady = 'Weight 4.2 kg, holding steady.'
  const notes = [steady, OPINION_PLAIN, CALL].join(' ')
  world.notes[SEP] = notes
  world.summaries[SEP] = {
    lines: [
      { source: 'notes', kind: 'found', quote: steady },
      { source: 'notes', kind: 'found', quote: OPINION_PLAIN },
      { source: 'notes', kind: 'call', quote: CALL },
    ],
    manifest: await manifestFor(notes),
  }
  const { client } = fakeClient(world)
  const c = { ...ctx(), engineFindingsRaw: [] }
  const { body, sent } = await withModel([
    { name: 'visit_summary', input: {} },
    { name: 'provide_answer', input: { headline: "Here's what was written down at the Sep 16 visit.", detail: '', visit_line_ids: ['v1.L1', 'v1.L2'] } },
  ], async () => withSafetyLead(await runAskLoop(client, c, 'is her weight okay?', [], false, 'key', 'model', { on: true, petId: PET }, () => Promise.resolve(true)), c))
  for (const req of sent) {
    assert.ok(!req.includes('holding steady'), 'wellness exam line sent')
    assert.ok(!req.includes('from her age'), 'mislabelled opinion sent')
  }
  assert.equal(body.safetyLead, null)
  assert.deepEqual(body.visit?.quotes.map((q) => q.quote), [CALL])
  assert.ok(body.visit?.notes.includes("Written at the visit on Sep 16. It can't tell how Mochi is doing now."))
})

Deno.test('FIXTURE — notes left out of the summary: the call pointer reaches the owner and never the model (rls-privacy pass 2)', async () => {
  const world = await septemberWorld()
  const notes = `${NOTES} Bring her back if she is not eating by Monday.`
  world.notes[SEP] = notes
  world.summaries[SEP] = {
    lines: [{ source: 'question', kind: 'question', quote: 'Should we switch her food?', question_id: 'q1' }],
    manifest: { ...(await manifestFor(notes)), notes: { status: 'left_out', hash: await hash(notes) } },
  }
  const { body, sent } = await ask(world, [
    { name: 'visit_summary', input: {} },
    { name: 'provide_answer', input: { headline: "Here's what was written down at the Sep 16 visit.", detail: '' } },
  ])
  for (const req of sent) assert.doesNotMatch(req, POINTER_WORDS)
  assert.ok(body.visit?.notes.includes("The notes from the visit on Sep 16 have a call instruction I can't show here. Open the visit's summary to read it."))
})

const POINTER_WORDS = /I can't show here|An answer noted at the visit|Open the visit's summary to read it/

Deno.test('FIXTURE — notes left out, summary FRESH: the pointer reaches the owner, never the model, through decline and answer', async () => {
  for (const terminal of [
    { name: 'decline', input: { reason: 'unsupported' } },
    { name: 'provide_answer', input: { headline: "Here's what was written down at the Sep 16 visit.", detail: '' } },
  ]) {
    const world = await septemberWorld()
    const notes = `${NOTES} Bring her back if she is not eating by Monday.`
    world.notes[SEP] = notes
    world.summaries[SEP] = { lines: [], manifest: { ...(await manifestFor(notes)), notes: { status: 'left_out', hash: await hash(notes) } } }
    const { body, sent } = await ask(world, [{ name: 'visit_summary', input: {} }, terminal])
    for (const req of sent) assert.doesNotMatch(req, POINTER_WORDS, terminal.name)
    assert.equal(body.visit?.notes[0], "The notes from the visit on Sep 16 have a call instruction I can't show here. Open the visit's summary to read it.")
  }
})

Deno.test('FIXTURE — beside a visit the owner reads no model words: headline, detail, chips, component (adversarial pass 2, B1)', async () => {
  for (const [headline, detail] of [
    ['Her weight is on target, going by the Sep 16 visit.', ''],
    ['Dr Lee put the weight loss down to her age at the Sep 16 visit.', 'Her weight is down from 4.6 kg in March.'],
    ["Her weight wasn't a worry at the Sep 16 visit.", ''],
  ]) {
    const { body } = await ask(await septemberWorld(), [
      { name: 'visit_summary', input: {} },
      { name: 'provide_answer', input: { headline, detail, followups: ['Why was the vet happy with her weight?'], feature_tool: 'visit_summary' } },
    ])
    // The call always renders, so the code-drawn headline names the visit; the model's never does.
    assert.equal(body.headline, "Here's what was written down at the visit on Sep 16.")
    assert.equal(body.detail, '')
    assert.deepEqual(body.followups, [])
    assert.equal(body.component, null)
    assert.ok(!ownerText(body).includes(headline), headline)
    assert.equal(body.safetyLead, DECEMBER)
    assert.equal(body.visit?.quotes[0].quote, CALL)
  }
})

Deno.test('FIXTURE — the headline names the visit when a line is quoted', async () => {
  const { body } = await ask(await septemberWorld(), SCRIPTS['reads the visit, quotes by id'])
  assert.equal(body.headline, "Here's what was written down at the visit on Sep 16.")
})

Deno.test('FIXTURE — one visit read twice renders each line once', async () => {
  const { body } = await ask(await septemberWorld(), [
    { name: 'visit_summary', input: {} },
    { name: 'visit_summary', input: { visited_on: '2026-09-16' } },
    { name: 'provide_answer', input: { headline: 'x', detail: '', visit_line_ids: ['v1.L2', 'v2.L2'] } },
  ])
  // Ids follow stored order (L2 is the decided line); each line renders once across both reads.
  assert.deepEqual(body.visit?.quotes.map((q) => q.quote), [CALL, DECIDED])
})

Deno.test('FIXTURE — flag off: the tool is never offered and no visit table is read', async () => {
  const { sent, reads, body } = await ask(await septemberWorld(), SCRIPTS['reads the visit, quotes by id'], false)
  // The last request is the second reader's (CUL-3558), which has no tools at all.
  assert.equal(JSON.parse(sent[sent.length - 1]).model, JUDGE_MODEL)
  for (const req of sent.slice(0, -1)) {
    const tools = (JSON.parse(req).tools as { name: string }[]).map((t) => t.name)
    assert.ok(!tools.includes('visit_summary'), 'tool offered while off')
    assert.doesNotMatch(JSON.parse(req).system, /VISIT SUMMARIES/)
  }
  assert.deepEqual(reads, [])
  assert.equal(body.safetyLead, DECEMBER)
  // With no visit read the body has no `visit` key at all: exactly the shape before this feature.
  assert.ok(!('visit' in body))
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

Deno.test('read — another visit on the same day is named, with or without its own summary, and read', async () => {
  const world = await septemberWorld()
  world.visits = [{ id: NOV, visited_at: '2026-09-16' }, ...world.visits]
  const { client } = fakeClient(world)
  const r = await readVisitRecall(client, PET, '2026-09-16', NOW)
  // NOV sorts first (newest first by id) and has no summary; SEP's summary is named beside it AND
  // read (CUL-3056: before, it was only named, so its call instruction never showed).
  assert.equal(r.visitId, NOV)
  assert.equal(r.status, 'summary')
  assert.ok(r.notes.includes("There's another visit on Sep 16, with its own summary."), JSON.stringify(r.notes))
  assert.ok(r.notes.includes('The visit on Sep 16 has no summary yet.'), JSON.stringify(r.notes))
  assert.deepEqual(r.calls.map((c) => [c.quote, c.pointer.visit_id]), [[CALL, SEP]])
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
  assert.equal(r.pointers?.[0]?.visit_id, SEP)
  assert.match(r.pointers?.[0]?.text ?? '', /paperwork from the visit on Sep 16 has a call instruction/)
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
    'vet_visit_summaries: lines, manifest',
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

Deno.test('projectLines — opinion never; screened lines withheld and counted; a clean call is a call quote; a wellness call is no quote', () => {
  const p = projectLines([
    ...LINES,
    { source: 'notes', kind: 'call', quote: 'Her weight is fine for now, but call us if she loses more.' },
    { source: 'notes', kind: 'call', quote: 'No need to bring her back, her kidneys are stable now.' },
    { source: 'notes', kind: 'decided', quote: 'No change to food, weight is good.' },
    { source: 'question', kind: 'question', quote: "She's been eating fine, should we keep the same food?", question_id: 'q1' },
    { source: 'question', kind: 'question', quote: 'Should we switch her food?', question_id: 'q2' },
  ], SEP, 'v2')
  assert.equal(p.paperworkCall, false)
  const quotes = [...p.calls, ...p.lines].map((l) => l.quote)
  for (const gone of [OPINION, OPINION_PLAIN, LUNGS, 'No change to food, weight is good.', "She's been eating fine, should we keep the same food?",
    'Her weight is fine for now, but call us if she loses more.', 'No need to bring her back, her kidneys are stable now.']) {
    assert.ok(!quotes.includes(gone), gone)
  }
  assert.deepEqual(p.calls.map((l) => l.quote), [CALL])
  assert.ok(p.lines.some((l) => l.quote === 'Should we switch her food?'))
  // LUNGS, two opinions, the file line, the two wellness calls, the decided, the eating-fine question.
  assert.equal(p.withheld, 8)
  assert.ok([...p.calls, ...p.lines].every((l) => l.id.startsWith('v2.L')))
})

Deno.test('projectLines — paperwork: a file call and I4\'s file pointer both raise the paperwork line (adversarial B3b)', () => {
  assert.equal(projectLines([{ source: 'file', kind: 'call', quote: 'Return if vomiting recurs', document_id: 'd' }], SEP).paperworkCall, true)
  assert.equal(projectLines([{ source: 'file', kind: 'file', quote: 'Return if vomiting recurs', document_id: 'd' }], SEP).paperworkCall, true)
})

Deno.test('read — a call sentence the screen withheld, or the summary filed under another kind, still points at the summary (adversarial B3c, B4)', async () => {
  for (const [kind, quote] of [
    ['decided', 'If she is not eating by Monday, bring her back.'],
    ['call', 'Her weight is fine for now, but call us if she loses more.'],
  ] as const) {
    const world = await septemberWorld()
    world.notes[SEP] = `${WEIGHT_FOUND} ${quote}`
    world.summaries[SEP] = { lines: [{ source: 'notes', kind, quote }, { source: 'notes', kind: 'found', quote: WEIGHT_FOUND }], manifest: await manifestFor(world.notes[SEP]) }
    const { client } = fakeClient(world)
    const r = await readVisitRecall(client, PET, null, NOW)
    assert.equal(r.status, 'summary')
    assert.ok(![...r.calls, ...r.lines].some((l) => l.quote === quote), quote)
    assert.ok(r.pointers?.some((p) => p.visit_id === SEP && p.text === "The notes from the visit on Sep 16 have a call instruction I can't show here. Open the visit's summary to read it."), quote)
  }
})

Deno.test('read — a screened call with no scan word still points at the summary, and counts as withheld (adversarial pass 2, B3)', async () => {
  const world = await septemberWorld()
  const quote = 'Mild weight loss, recheck weight in 2 weeks.'
  world.notes[SEP] = `${WEIGHT_FOUND} ${quote}`
  world.summaries[SEP] = { lines: [{ source: 'notes', kind: 'call', quote }, { source: 'notes', kind: 'found', quote: WEIGHT_FOUND }], manifest: await manifestFor(world.notes[SEP]) }
  const { client } = fakeClient(world)
  const r = await readVisitRecall(client, PET, null, NOW)
  assert.deepEqual(r.calls, [])
  assert.ok(r.pointers?.some((p) => p.visit_id === SEP && p.text === "The notes from the visit on Sep 16 have a call instruction I can't show here. Open the visit's summary to read it."))
  assert.ok(r.notes.includes("Some of what was written at the visit on Sep 16 isn't shown here. Open the visit's summary to read all of it."))
})

Deno.test('projectLines — every unprojected line counts as withheld: opinions and paperwork included (adversarial pass 2, B4)', () => {
  const p = projectLines([
    { source: 'notes', kind: 'found', quote: 'Weight 4.1 kg.' },
    { source: 'notes', kind: 'opinion', quote: 'Dr Lee is worried this is early kidney disease.' },
    { source: 'file', kind: 'found', quote: 'SDMA 22 HIGH', document_id: 'd' },
  ], SEP)
  assert.equal(p.lines.length, 1)
  assert.equal(p.withheld, 2)
})

Deno.test('read — a call condition in a noted answer points at the summary; out of date still points', async () => {
  const world = await septemberWorld()
  world.notes[SEP] = NOTES + ' Changed later.'
  const { client } = fakeClient(world)
  const r = await readVisitRecall(client, PET, null, NOW)
  assert.equal(r.status, 'out_of_date')
  assert.deepEqual(r.calls, [])
  assert.ok(r.pointers?.some((p) => p.visit_id === SEP && /notes from the visit on Sep 16 have a call instruction/.test(p.text)))
})

Deno.test('statesWellOrAbsence — the exam absences the spec names', () => {
  for (const q of ['Lungs sound good', 'Heart normal', 'No fever', 'Abdomen unremarkable', 'Skin clear', 'Weight stable', 'Nothing abnormal detected']) {
    assert.ok(statesWellOrAbsence(q), q)
  }
  // adversarial pass 1, B1: each reached the model before.
  for (const q of ['Abdomen non-painful on palpation, afebrile.', 'T4 within reference range.', 'Weight 4.2 kg, holding steady.', 'Weight unchanged since March.',
    'Excellent body condition, BCS 5/9 ideal.', 'Heart murmur is innocent, typical for her age.', 'Kidney values only mildly elevated, expected at her age.',
    'Dr Lee thinks the weight loss is from her age.']) {
    assert.ok(statesWellOrAbsence(q), q)
  }
  // adversarial pass 2, B2.
  for (const q of ['Weight right where we want it.', 'BCS 5/9, weight on target.', 'Skip the bloods this time, she is doing grand.',
    'Vet unconcerned about the weight.', "Vet wasn't worried by the weight drop.", 'Dr Lee reckons the weight loss is her age.',
    'Weight loss consistent with senior cat.', "Didn't find any lumps.", "Abdomen isn't sore.", "Hasn't lost weight since March.",
    'Free of fleas.', 'Thyroid back to where it should be.']) {
    assert.ok(statesWellOrAbsence(q), q)
  }
  for (const q of ['Weight 4.2 kg, down from 4.6 kg', 'Grade 2 heart murmur', 'Dental tartar on the upper molars']) {
    assert.ok(!statesWellOrAbsence(q), q)
  }
})

Deno.test('buildVisitBlock — unknown ids render nothing; fixed lines always render', () => {
  const r: VisitRecallResult = {
    kind: 'visit_summary', status: 'out_of_date', visitId: SEP, visitedOn: '2026-09-16', visitedLabel: 'Sep 16',
    calls: [], lines: [], paperworkCall: false, notes: ['x'],
  }
  assert.deepEqual(buildVisitBlock([r], ['v1.L1', 'nope', 7], 'Mochi'), { quotes: [], notes: ['x'], pointers: [], visit_doors: [] })
  assert.equal(buildVisitBlock([], ['v1.L1'], 'Mochi'), null)
})

// CUL-3064 (PR-12c), the row's Done when: each call pointer carries its visit id, and no pointer
// reaches the model. Drives the real loop over the two ways a pointer is drawn: a summary whose
// paperwork and notes hold calls Ask does not quote, and an out-of-date summary (nothing quoted).
const PAPERWORK_CALL = 'Return if vomiting recurs'
const SCREENED_CALL = 'Mild weight loss, recheck weight in 2 weeks.'
async function pointerWorld(outOfDate: boolean): Promise<World> {
  const world = await septemberWorld()
  const notes = `${WEIGHT_FOUND} ${SCREENED_CALL}`
  world.notes[SEP] = outOfDate ? `${notes} Changed later.` : notes
  world.summaries[SEP] = {
    lines: [
      { source: 'notes', kind: 'found', quote: WEIGHT_FOUND },
      { source: 'notes', kind: 'call', quote: SCREENED_CALL },
      { source: 'file', kind: 'call', quote: PAPERWORK_CALL, document_id: '44444444-4444-4444-8444-444444444444', unchecked: true },
    ],
    manifest: await manifestFor(notes),
  }
  return world
}

for (const outOfDate of [false, true]) {
  Deno.test(`CUL-3064 — ${outOfDate ? 'out of date' : 'summary'}: each call pointer carries its visit id and is absent from the model's input`, async () => {
    const { body, sent } = await ask(await pointerWorld(outOfDate), SCRIPTS['reads the visit, quotes by id'])
    const pointers = body.visit?.pointers ?? []
    // Both pointers, paperwork first, each naming the visit it opens.
    assert.deepEqual(pointers, [
      { visit_id: SEP, text: VISIT_COPY.paperwork('Sep 16') },
      { visit_id: SEP, text: VISIT_COPY.notesCall('Sep 16') },
    ])
    // The text still renders word for word from the fixed lines, first and in order, for an app
    // that does not read `pointers`.
    assert.deepEqual(body.visit?.notes.slice(0, 2), pointers.map((p) => p.text))
    assert.ok(sent.length >= 2, 'the model was called and handed the visit result')
    assert.ok(sent.some((req) => req.includes('visit_summary') && req.includes('tool_result')), 'the visit result reached the model')
    for (const req of sent) {
      for (const p of pointers) assert.ok(!req.includes(p.text), `pointer text sent: ${p.text}`)
      assert.ok(!req.includes('pointers'), 'a pointers field was sent')
      assert.ok(!req.includes(SEP), 'the visit id was sent')
      assert.ok(!req.includes(PAPERWORK_CALL), 'the paperwork call was sent')
      assert.ok(!req.includes(SCREENED_CALL), 'the screened call was sent')
    }
  })
}

Deno.test('CUL-3064 — buildVisitBlock: two visits\' pointers each keep their own id; one visit read twice draws its pointer once', () => {
  const r = (visitId: string, label: string): VisitRecallResult => ({
    kind: 'visit_summary', status: 'out_of_date', visitId, visitedOn: '2026-09-16', visitedLabel: label,
    calls: [], lines: [], paperworkCall: true, notes: [],
    pointers: [{ visit_id: visitId, text: VISIT_COPY.paperwork(label) }],
  })
  const b = buildVisitBlock([r(SEP, 'Sep 16'), r(NOV, 'Nov 14'), r(SEP, 'Sep 16')], [], 'Mochi')
  assert.deepEqual(b?.pointers, [
    { visit_id: SEP, text: VISIT_COPY.paperwork('Sep 16') },
    { visit_id: NOV, text: VISIT_COPY.paperwork('Nov 14') },
  ])
  assert.deepEqual(b?.notes, [VISIT_COPY.paperwork('Sep 16'), VISIT_COPY.paperwork('Nov 14')])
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

Deno.test('CUL-3456 — the visit yes is asked about again once a visit was read, and a stop keeps its fixed lines', async () => {
  const { client } = fakeClient(await septemberWorld())
  const c = ctx()
  const asked: boolean[] = []
  const { body, sent } = await withModel([{ name: 'visit_summary', input: {} }], async () =>
    (await runAskLoop(client, c, 'what did the vet say?', [], false, 'key', 'model', { on: true, petId: PET }, (visitRead) => { asked.push(visitRead); return Promise.resolve(!visitRead) })).body)
  assert.deepEqual(asked, [false, true])
  assert.equal(sent.length, 1)
  assert.equal(body.headline, 'I stopped partway through that.')
  assert.ok(body.visit, 'the visit block was dropped')
  assert.deepEqual(body.visit.quotes.map((q) => q.kind), ['call'], 'only the call line stands without the model')
})

Deno.test('gate — the tool is offered only to an app that draws the visit block (adversarial pass 2, B5)', async () => {
  // The handler builds its own clients from the environment, so the gate is pinned on the source
  // (index.test.ts's precedent): the app's own word, both flags and the permission, all required.
  const src = await Deno.readTextFile(new URL('./index.ts', import.meta.url))
  assert.match(src, /const clientDrawsVisit = body\.renders_visit === true/)
  assert.match(src, /const visitRecall = clientDrawsVisit && visitFlagsOn && \(await readVisitSummaryConsent\(serviceClient\(\), user\.id\)\)/)
  assert.match(src, /runAskLoop\(client, ctx, question, conversation, generalEnabled, apiKey, model, \{ on: visitRecall, petId \}, mayStillSend\)/)
})

// ── CUL-3056: every visit Ask names, it can read ────────────────────────────────────────────

const DEC = '55555555-5555-4555-8555-555555555555'
const SIB_CALL = 'Ring us if the swelling grows.'
const SIB_FOUND = 'Swelling on the left hind paw, 1 cm.'
const SIB_NOTES = `${SIB_FOUND} ${SIB_CALL}`

/** September with a second visit on the same day, holding its own summary and its own call. */
async function twoOnOneDay(): Promise<World> {
  const world = await septemberWorld()
  world.visits = [{ id: NOV, visited_at: '2026-09-16' }, ...world.visits]
  world.summaries[NOV] = {
    lines: [
      { source: 'notes', kind: 'found', quote: SIB_FOUND },
      { source: 'notes', kind: 'call', quote: SIB_CALL },
    ],
    manifest: await manifestFor(SIB_NOTES),
  }
  world.notes[NOV] = SIB_NOTES
  return world
}

Deno.test('CUL-3056 — two visits on one day: each is read, each call is drawn under its own visit id', async () => {
  for (const visitedOn of ['2026-09-16', null]) {
    const { client } = fakeClient(await twoOnOneDay())
    const r = await readVisitRecall(client, PET, visitedOn, NOW)
    assert.equal(r.status, 'summary')
    assert.equal(r.visitId, NOV, 'the picked visit is unchanged: the first that day')
    // Both calls, picked visit first; ids unique across the two visits.
    assert.deepEqual(r.calls.map((c) => [c.id, c.quote, c.pointer.visit_id]), [
      ['v1.L2', SIB_CALL, NOV],
      ['v1s1.L3', CALL, SEP],
    ])
    const ids = [...r.calls, ...r.lines].map((l) => l.id)
    assert.equal(new Set(ids).size, ids.length, JSON.stringify(ids))
    assert.ok(r.lines.some((l) => l.quote === WEIGHT_FOUND && l.pointer.visit_id === SEP))
    assert.ok(r.lines.some((l) => l.quote === SIB_FOUND && l.pointer.visit_id === NOV))
    // Each still names the other, so the owner sees there were two.
    assert.ok(r.notes.includes("There's another visit on Sep 16, with its own summary."), JSON.stringify(r.notes))
  }
})

Deno.test('CUL-3056 — through the loop: the sibling\'s call renders first, uncapped, and no opinion reaches the model', async () => {
  const { body, sent } = await ask(await twoOnOneDay(), [
    { name: 'visit_summary', input: { visited_on: '2026-09-16' } },
    { name: 'provide_answer', input: { headline: 'x', detail: '', visit_line_ids: [] } },
  ])
  const quotes = body.visit?.quotes ?? []
  assert.deepEqual(quotes.slice(0, 2).map((q) => [q.quote, q.pointer.visit_id]), [[SIB_CALL, NOV], [CALL, SEP]])
  assert.ok(body.visit?.notes.includes(VISIT_COPY.caveat('Sep 16', 'Mochi')))
  for (const req of sent) assert.ok(!OPINION_WORDS.test(req), 'an opinion reached the model')
})

Deno.test('CUL-3056 — a failed read of one visit on the day says so and never blanks the other visit\'s call (adversarial pass 1, B1)', async () => {
  for (const [failVisit, kept] of [[SEP, SIB_CALL], [NOV, CALL]] as const) {
    const world = await twoOnOneDay()
    world.failVisit = failVisit
    const { client } = fakeClient(world)
    const r = await readVisitRecall(client, PET, '2026-09-16', NOW)
    assert.equal(r.status, 'summary', failVisit)
    assert.deepEqual(r.calls.map((c) => c.quote), [kept], failVisit)
    assert.equal(r.notes[0], VISIT_COPY.unreadSameDay('Sep 16'), failVisit)
  }
  // Nothing readable on the day: unavailable, as a lone visit always was.
  const world = await septemberWorld()
  world.failVisit = SEP
  const r = await readVisitRecall(fakeClient(world).client, PET, null, NOW)
  assert.equal(r.status, 'unavailable')
})

Deno.test('CUL-3056 — a later visit that cannot be read says so and never blanks the visit asked about (adversarial pass 1, B1)', async () => {
  const world = await septemberWorld()
  world.visits = [{ id: NOV, visited_at: '2026-11-14' }, ...world.visits]
  world.notes[NOV] = 'Nails trimmed.'
  world.failVisit = NOV
  const { client } = fakeClient(world)
  const r = await readVisitRecall(client, PET, null, NOW)
  assert.equal(r.status, 'summary')
  assert.deepEqual(r.calls.map((c) => c.quote), [CALL])
  assert.equal(r.notes[0], VISIT_COPY.unreadLater('Nov 14'))
})

Deno.test('CUL-3056 — beside another visit that day, a no-summary call line says which visit holds it (adversarial pass 1, B2)', async () => {
  const world = await septemberWorld()
  world.visits = [{ id: NOV, visited_at: '2026-09-16' }, ...world.visits]
  world.notes[NOV] = 'Ear cleaned. Call us if she vomits again.'
  const { client } = fakeClient(world)
  const r = await readVisitRecall(client, PET, '2026-09-16', NOW)
  assert.deepEqual(r.calls.map((c) => [c.quote, c.pointer.visit_id]), [[CALL, SEP]])
  assert.deepEqual((r.pointers ?? []).filter((p) => p.opens === 'visit'), [
    { visit_id: NOV, text: VISIT_COPY.noSummaryNotesCallShared('Sep 16'), opens: 'visit' },
  ])
  assert.match(VISIT_COPY.noSummaryNotesCallShared('Sep 16'), /with no summary yet/)
})

Deno.test('CUL-3056 — two visits on one day with the same call words: both quotes render, each opening its own visit', async () => {
  const world = await twoOnOneDay()
  world.summaries[NOV] = { lines: [{ source: 'notes', kind: 'call', quote: CALL }], manifest: await manifestFor(CALL) }
  world.notes[NOV] = CALL
  const { client } = fakeClient(world)
  const r = await readVisitRecall(client, PET, '2026-09-16', NOW)
  const b = buildVisitBlock([r], [], 'Mochi')
  assert.deepEqual(b?.quotes.filter((q) => q.kind === 'call').map((q) => q.pointer.visit_id), [NOV, SEP])
})

Deno.test('CUL-3056/CUL-3082 — a visit with no summary: its notes and answers are scanned, and the call line opens the visit\'s page', async () => {
  const world = await septemberWorld()
  world.visits = [{ id: NOV, visited_at: '2026-11-14' }, ...world.visits]
  world.notes[NOV] = 'Ear cleaned. Call us if she vomits again.'
  world.questions = { [NOV]: [{ id: 'q1', text: 'What if the ear is red again?', answer: 'Call if she will not eat.' }] }
  const { client } = fakeClient(world)
  const r = await readVisitRecall(client, PET, '2026-11-14', NOW)
  assert.equal(r.status, 'no_summary')
  assert.deepEqual(r.lines, [])
  assert.deepEqual(r.calls, [])
  assert.deepEqual(r.notes, ['The visit on Nov 14 has no summary yet.'])
  assert.deepEqual(r.pointers, [
    { visit_id: NOV, text: VISIT_COPY.noSummaryNotesCall('Nov 14'), opens: 'visit' },
    { visit_id: NOV, text: VISIT_COPY.noSummaryAnswerCall('Nov 14'), opens: 'visit' },
  ])
  // The block: the lines lead the notes. Neither opens a summary (there is none); each opens the
  // visit's page, from its own list, which an app that predates it ignores (CUL-3082).
  const b = buildVisitBlock([r], [], 'Mochi')
  assert.deepEqual(b?.pointers, [])
  assert.deepEqual(b?.visit_doors, [
    { visit_id: NOV, text: VISIT_COPY.noSummaryNotesCall('Nov 14') },
    { visit_id: NOV, text: VISIT_COPY.noSummaryAnswerCall('Nov 14') },
  ])
  assert.deepEqual(b?.notes.slice(0, 2), [VISIT_COPY.noSummaryNotesCall('Nov 14'), VISIT_COPY.noSummaryAnswerCall('Nov 14')])
})

Deno.test('CUL-3056 — through the loop: a no-summary call line reaches the owner and never the model', async () => {
  const world = await septemberWorld()
  world.visits = [{ id: NOV, visited_at: '2026-11-14' }, ...world.visits]
  world.notes[NOV] = 'Ear cleaned. Call us if she vomits again.'
  const { body, sent } = await ask(world, [
    { name: 'visit_summary', input: { visited_on: '2026-11-14' } },
    { name: 'provide_answer', input: { headline: 'x', detail: '', visit_line_ids: [] } },
  ])
  assert.equal(body.visit?.notes[0], VISIT_COPY.noSummaryNotesCall('Nov 14'))
  assert.deepEqual(body.visit?.pointers, [])
  assert.deepEqual(body.visit?.visit_doors, [{ visit_id: NOV, text: VISIT_COPY.noSummaryNotesCall('Nov 14') }])
  for (const req of sent) {
    assert.ok(!req.includes(VISIT_COPY.noSummaryNotesCall('Nov 14')), 'the call line reached the model')
    assert.ok(!req.includes('vomits again'), 'the notes reached the model')
  }
})

Deno.test('CUL-3056 — a later visit with no summary has its call drawn beside the one read', async () => {
  const world = await septemberWorld()
  world.visits = [{ id: DEC, visited_at: '2026-12-02' }, { id: NOV, visited_at: '2026-11-14' }, ...world.visits]
  world.notes[NOV] = 'Ear cleaned. Call us if she vomits again.'
  world.notes[DEC] = 'Nails trimmed.'
  const { client } = fakeClient(world)
  const r = await readVisitRecall(client, PET, null, NOW)
  assert.equal(r.status, 'summary')
  assert.equal(r.visitedOn, '2026-09-16')
  assert.deepEqual((r.pointers ?? []).filter((p) => p.visit_id !== SEP), [
    { visit_id: NOV, text: VISIT_COPY.noSummaryNotesCall('Nov 14'), opens: 'visit' },
  ])
  assert.ok(r.notes.includes("There's a later visit, on Nov 14, with no summary yet."))
  assert.ok(r.notes.includes("There's a later visit, on Dec 2, with no summary yet."))
})

Deno.test('CUL-3056 — a single visit reads exactly as before, with a summary or without one', async () => {
  // With a summary: the same result and the same reads as the CUL-3032 build.
  const { client, reads } = fakeClient(await septemberWorld())
  const r = await readVisitRecall(client, PET, null, NOW)
  assert.equal(r.status, 'summary')
  assert.deepEqual(r.calls.map((c) => c.id), ['v1.L3'])
  assert.deepEqual(r.lines.map((l) => l.id), ['v1.L1', 'v1.L2'])
  assert.deepEqual(r.notes, [VISIT_COPY.withheld('Sep 16')])
  assert.deepEqual(r.pointers, [])
  assert.equal(reads.length, 6)
  // Without one and with no call words: no pointers field at all, the shape it always had.
  const world: World = { visits: [{ id: NOV, visited_at: '2026-11-14' }], summaries: {}, notes: { [NOV]: 'Nails trimmed.' } }
  const r2 = await readVisitRecall(fakeClient(world).client, PET, null, NOW)
  assert.deepEqual(r2, {
    kind: 'visit_summary', status: 'no_summary', visitId: NOV, visitedOn: '2026-11-14', visitedLabel: 'Nov 14',
    paperworkCall: false, calls: [], lines: [], notes: ['The visit on Nov 14 has no summary yet.'],
  })
})

Deno.test('CUL-3056 — a read that THROWS on another visit never blanks the asked visit\'s call (adversarial pass 2, B1)', async () => {
  // A sibling's bookings or files pull errors (fetchAll throws).
  for (const table of ['vet_appointments', 'vet_documents']) {
    const world = await twoOnOneDay()
    world.failTableFor = { table, visitId: SEP }
    const r = await readVisitRecall(fakeClient(world).client, PET, '2026-09-16', NOW)
    assert.equal(r.status, 'summary', table)
    assert.deepEqual(r.calls.map((c) => c.quote), [SIB_CALL], table)
    assert.equal(r.notes[0], VISIT_COPY.unreadSameDay('Sep 16'), table)
  }
  // A malformed stored line on the sibling.
  const bad = await twoOnOneDay()
  ;(bad.summaries[SEP].lines as unknown[]).push(null)
  const rb = await readVisitRecall(fakeClient(bad).client, PET, '2026-09-16', NOW)
  assert.deepEqual(rb.calls.map((c) => c.quote), [SIB_CALL])
  // A later visit's bookings pull errors: the September call still renders (main never read it).
  const world = await septemberWorld()
  world.visits = [{ id: NOV, visited_at: '2026-11-14' }, ...world.visits]
  world.notes[NOV] = 'Nails trimmed.'
  world.failTableFor = { table: 'vet_appointments', visitId: NOV }
  const r = await readVisitRecall(fakeClient(world).client, PET, null, NOW)
  assert.equal(r.status, 'summary')
  assert.deepEqual(r.calls.map((c) => c.quote), [CALL])
  assert.equal(r.notes[0], VISIT_COPY.unreadLater('Nov 14'))
})

Deno.test('CUL-3056 — the picked visit unreadable: the read sibling keeps its own fixed lines (adversarial pass 2, B2)', async () => {
  const world = await twoOnOneDay()
  world.failVisit = NOV
  const r = await readVisitRecall(fakeClient(world).client, PET, '2026-09-16', NOW)
  assert.deepEqual(r.calls.map((c) => c.quote), [CALL])
  assert.ok(r.notes.includes(VISIT_COPY.withheld('Sep 16')), JSON.stringify(r.notes))
  // And out of date: its line says why nothing is quoted.
  const stale = await twoOnOneDay()
  stale.failVisit = NOV
  stale.notes[SEP] = NOTES + ' Changed later.'
  const r2 = await readVisitRecall(fakeClient(stale).client, PET, '2026-09-16', NOW)
  assert.ok(r2.notes.includes(VISIT_COPY.outOfDate('Sep 16')), JSON.stringify(r2.notes))
})

// ── CUL-3082: a door to the visit page; CUL-3083: the later-visit scan's limit ─────────

Deno.test('CUL-3082 — a summary\'s call pointer still opens the summary, and never lands in visit_doors', async () => {
  const world = await septemberWorld()
  world.visits = [{ id: NOV, visited_at: '2026-11-14' }, ...world.visits]
  world.notes[NOV] = 'Ear cleaned. Call us if she vomits again.'
  world.summaries[SEP].lines = [...(world.summaries[SEP].lines as unknown[]), { source: 'file', kind: 'call', quote: 'Call if worse.' }]
  const r = await readVisitRecall(fakeClient(world).client, PET, '2026-09-16', NOW)
  const b = buildVisitBlock([r], [], 'Mochi')
  assert.ok(b)
  // Every summary door is a visit with a summary; every page door a visit without one.
  assert.ok(b.pointers.every((p) => p.visit_id === SEP), JSON.stringify(b.pointers))
  assert.ok(b.pointers.length > 0, 'the paperwork pointer is gone')
  assert.deepEqual(b.visit_doors, [{ visit_id: NOV, text: VISIT_COPY.noSummaryNotesCall('Nov 14') }])
  // Both kinds are lines the block renders.
  for (const p of [...b.pointers, ...b.visit_doors]) assert.ok(b.notes.includes(p.text), p.text)
  // Neither list carries a marker an old app could misread.
  for (const p of [...b.pointers, ...b.visit_doors]) assert.deepEqual(Object.keys(p).sort(), ['text', 'visit_id'])
})

/** September, then `n` later visits with no summary, each a month apart from Oct 2026 and each
 *  holding call words, newest first as the read returns them. */
async function laterWorld(n: number): Promise<{ world: World; later: { id: string; visited_at: string }[] }> {
  const world = await septemberWorld()
  const later = Array.from({ length: n }, (_, i) => {
    const d = new Date(Date.UTC(2026, 9, 1 + i * 6))
    return { id: `44444444-4444-4444-8444-${String(i).padStart(12, '0')}`, visited_at: d.toISOString().slice(0, 10) }
  }).reverse()
  world.visits = [...later, ...world.visits]
  for (const v of later) world.notes[v.id] = 'Call us if she vomits again.'
  return { world, later }
}

Deno.test(`CUL-3083 — at MAX_LATER_SCAN later visits with no summary, every one is scanned and no count line is drawn`, async () => {
  const { world, later } = await laterWorld(MAX_LATER_SCAN)
  const r = await readVisitRecall(fakeClient(world).client, PET, '2026-09-16', NOW)
  const doors = (r.pointers ?? []).filter((p) => p.opens === 'visit').map((p) => p.visit_id)
  assert.deepEqual(new Set(doors), new Set(later.map((v) => v.id)))
  assert.ok(!r.notes.some((n) => n.includes("didn't check")), JSON.stringify(r.notes))
})

Deno.test('CUL-3083 — past the limit, the newest are scanned, the rest are counted in a fixed line, and every one is still named', async () => {
  for (const extra of [1, 4]) {
    const { world, later } = await laterWorld(MAX_LATER_SCAN + extra)
    const r = await readVisitRecall(fakeClient(world).client, PET, '2026-09-16', NOW)
    const doors = (r.pointers ?? []).filter((p) => p.opens === 'visit').map((p) => p.visit_id)
    // `later` is newest first: the first MAX_LATER_SCAN are the ones scanned.
    assert.deepEqual(new Set(doors), new Set(later.slice(0, MAX_LATER_SCAN).map((v) => v.id)), String(extra))
    assert.equal(doors.length, MAX_LATER_SCAN)
    // The count line, with the visit asked about's own call still first in the calls.
    assert.ok(r.notes.includes(VISIT_COPY.unscannedLater(extra)), JSON.stringify(r.notes))
    assert.deepEqual(r.calls.map((c) => c.quote), [CALL])
    for (const v of later) {
      assert.ok(r.notes.includes(VISIT_COPY.laterNoSummary(visitLabel(v.visited_at, NOW))), v.visited_at)
    }
    // And through the block, the line reaches the owner.
    const b = buildVisitBlock([r], [], 'Mochi')
    assert.ok(b?.notes.includes(VISIT_COPY.unscannedLater(extra)))
  }
})

Deno.test('CUL-3083 — the count line reads as a count and says which: one, and many', () => {
  assert.equal(VISIT_COPY.unscannedLater(1), "I didn't check the earliest later visit with no summary yet for a call instruction.")
  assert.equal(VISIT_COPY.unscannedLater(3), "I didn't check the 3 earliest later visits with no summary yet for a call instruction.")
})

Deno.test('CUL-3083 — the cut never splits a date: a tie on the last scanned date is scanned too (adversarial pass 2)', async () => {
  const { world, later } = await laterWorld(MAX_LATER_SCAN)
  // A second visit on the date of the oldest scanned one, sorting after it (lower id).
  const tie = { id: '00000000-0000-4000-8000-000000000001', visited_at: later[MAX_LATER_SCAN - 1].visited_at }
  const at = world.visits.indexOf(later[MAX_LATER_SCAN - 1]) + 1
  world.visits = [...world.visits.slice(0, at), tie, ...world.visits.slice(at)]
  world.notes[tie.id] = 'Call us if she vomits again.'
  const r = await readVisitRecall(fakeClient(world).client, PET, '2026-09-16', NOW)
  const doors = (r.pointers ?? []).filter((p) => p.opens === 'visit').map((p) => p.visit_id)
  // The owner reaches the tie: its call line is a door of its own, and nothing says it went unchecked.
  assert.ok(doors.includes(tie.id), JSON.stringify(doors))
  assert.equal(doors.length, MAX_LATER_SCAN + 1)
  assert.ok(!r.notes.some((n) => n.includes("didn't check")), JSON.stringify(r.notes))
  // One more visit, earlier than the tied date: that one is counted, and it is the earliest.
  const early = { id: '66666666-6666-4666-8666-000000000000', visited_at: '2026-09-20' }
  world.visits = [...world.visits.filter((v) => v.visited_at > early.visited_at), early, ...world.visits.filter((v) => v.visited_at <= '2026-09-16')]
  world.notes[early.id] = 'Call us if she vomits again.'
  const r2 = await readVisitRecall(fakeClient(world).client, PET, '2026-09-16', NOW)
  const doors2 = (r2.pointers ?? []).filter((p) => p.opens === 'visit').map((p) => p.visit_id)
  assert.ok(doors2.includes(tie.id) && !doors2.includes(early.id), JSON.stringify(doors2))
  assert.ok(r2.notes.includes(VISIT_COPY.unscannedLater(1)), JSON.stringify(r2.notes))
  // Every unchecked visit is dated strictly before every scanned one, so "the earliest" is true.
  const scannedDates = world.visits.filter((v) => doors2.includes(v.id)).map((v) => v.visited_at)
  assert.ok(scannedDates.every((d) => d > early.visited_at))
})

Deno.test('CUL-3083 — two visit reads in one question: every count line reaches the owner (louder, never fewer)', async () => {
  const { world } = await laterWorld(MAX_LATER_SCAN + 2)
  const { client } = fakeClient(world)
  const a = await readVisitRecall(client, PET, '2026-09-16', NOW, 1)
  const b = await readVisitRecall(client, PET, world.visits[MAX_LATER_SCAN + 1].visited_at, NOW, 2)
  const block = buildVisitBlock([a, b], [], 'Mochi')
  assert.ok(block?.notes.includes(VISIT_COPY.unscannedLater(2)), JSON.stringify(block?.notes))
})

Deno.test('CUL-3083 — later visits WITH a summary never count toward the limit or the line', async () => {
  const { world } = await laterWorld(MAX_LATER_SCAN)
  // Six more later visits, each with a summary: not scanned by this path, so not counted.
  const summed = Array.from({ length: 6 }, (_, i) => ({ id: `55555555-5555-4555-8555-${String(i).padStart(12, '0')}`, visited_at: `2026-12-0${i + 1}` })).reverse()
  world.visits = [...summed, ...world.visits]
  for (const v of summed) world.summaries[v.id] = { lines: [], manifest: await manifestFor('') }
  const r = await readVisitRecall(fakeClient(world).client, PET, '2026-09-16', NOW)
  assert.ok(!r.notes.some((n) => n.includes("didn't check")), JSON.stringify(r.notes))
  assert.equal((r.pointers ?? []).filter((p) => p.opens === 'visit').length, MAX_LATER_SCAN)
})

Deno.test('projectLines — a concern line (the owner\'s own worry, CUL-3098) never reaches Ask, and is counted withheld', () => {
  const worry = 'Vomiting continues on rabbit only.'
  const p = projectLines([{ source: 'notes', kind: 'concern', quote: worry, start: 0, end: worry.length }], SEP)
  assert.deepEqual([...p.calls, ...p.lines], [])
  assert.equal(p.withheld, 1)
})

// CUL-3511: the picked lines come last in the reply, so a reply cut off can lose them.
Deno.test('a visit answer whose reply was cut off says so, in the app’s own words alone', async () => {
  const [read, said] = SCRIPTS['reads the visit, quotes by id']
  const cut = { ...said, input: { headline: 'She is 1', detail: 'fine' }, stop: 'max_tokens' }
  const { body } = await ask(await septemberWorld(), [read, cut])
  assert.equal(body.detail, CUT_OFF_LINE)
  assert.doesNotMatch(ownerText(body), /She is|fine/)
  assert.equal((await ask(await septemberWorld(), [read, said])).body.detail, '')
})
