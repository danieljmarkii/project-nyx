// CUL-2209: no call and no flag from a photo Ask read goes missing from its reply.
// Run with: deno test --allow-read=supabase/functions supabase/functions/ask/warnings.test.ts
//
// The REAL loop runs over a scripted model, a fake photo-read function and the row it leaves behind.

import * as assert from 'node:assert/strict'
import { runAskLoop } from './index.ts'
import { type AskDataContext, buildReadLine, type PhotoReadResult, photoLineFor, SCRUBBED_READ_HEADLINE, validateAnswer, WORDS_UNREAD_LINE } from './answer.ts'
import { type AskCachedReadRow, projectCachedRead } from './tools.ts'

type Row = Record<string, unknown>
const NOW = Date.parse('2026-12-20T12:00:00Z')
const CALL_TEXT = 'I can see what looks like blood in this photo. Call your vet now about Biscuit.'
const QUIET_TEXT = "A single photo on its own can't tell you how Biscuit is doing."
const CAPPED = /couldn't take a fresh look/
const FAILED = /couldn't read that photo just now/
const NOT_FOUND_WORDS = /no blood|not? foreign|flagged/i

/** A database row, as the photo-read function leaves it. */
const row = (id: string, over: Row = {}): Row => ({
  event_id: id, incident_type: 'vomit', status: 'completed', dismissed_at: null, edited_at: null, colour: 'yellow', contents: null, consistency: null,
  blood_present: 'none_visible', bile_present: null, foreign_material_present: 'no', stool_consistency: null, stool_blood_present: null, stool_mucus_present: null,
  recommendation: 'monitor', tier: null, engine_flags: null, contextual_flags: null, visual_flags: null, read_text: QUIET_TEXT,
  intake_correction_at: null, intake_correction_meals: null, intake_correction_unrated: null, intake_correction_most_or_all: null, ...over,
})
const CALLED = { recommendation: 'worth_a_call', tier: 'call_now', read_text: CALL_TEXT }
/** The same, as Ask holds it once fetched. */
const stored = (id: string, over: Partial<AskCachedReadRow> = {}): AskCachedReadRow => ({
  eventId: id, incidentType: 'vomit', status: 'completed', dismissedAt: null, editedAt: null, description: null, colour: 'yellow', contents: null, consistency: null,
  bloodPresent: 'none_visible', bilePresent: null, foreignMaterialPresent: 'no', foreignMaterialNote: null, stoolConsistency: null, stoolBloodPresent: null, stoolMucusPresent: null,
  recommendation: 'monitor', tierWords: 'Keep an eye out', readText: QUIET_TEXT, readCorrection: null, ...over,
})
const CALL = { recommendation: 'worth_a_call', tierWords: 'Call your vet now', readText: CALL_TEXT } as const
const BLOOD = { bloodPresent: 'fresh_red' } as const

const entry = (id: string, day: string, over: Row = {}) => ({
  id, type: 'vomit', occurredAt: `2026-12-${day}T17:00:00.000Z`, occurredAtConfidence: 'witnessed', occurredAtEarliest: null, occurredAtLatest: null, note: null, hasPhoto: true, deletedAt: null, ...over,
})
const EVENTS = [entry('a', '01'), entry('b', '04'), entry('c', '08')]

interface World { reads?: AskCachedReadRow[]; events?: Row[]; wordsAllowed?: boolean; invoke?: () => { data?: unknown; error?: { message: string } | null }; after?: Row | null; rowFails?: boolean; visit?: boolean; general?: boolean }
type Turn = [string, Row][]
const photo = (id: string): [string, Row] => ['read_photo', { event_id: id }]
const recall = (id: string): [string, Row] => ['recall_event', { event_id: id }]
const answer = (headline: string, detail = '', feature = 'read_photo'): Turn => [['provide_answer', { headline, detail, feature_tool: feature }]]
const decline = (reason: string, clarifier?: string): Turn => [['decline', { reason, clarifier }]]

async function run(world: World, ...script: (Turn | string)[]) {
  const sent: string[] = []
  const invoked: string[] = []
  const ctx = {
    nowMs: NOW, petName: 'Biscuit', species: 'dog', timezone: 'America/New_York', trialStartMs: null, trial: null, events: world.events ?? EVENTS, meals: [], weights: [], regimens: [], doses: [],
    arrangements: [], reads: world.reads ?? [], freeFedFoodIds: new Set<string>(), engineFindingsRaw: [], wordsAllowed: world.wordsAllowed ?? true,
  } as unknown as AskDataContext
  const client = {
    functions: { invoke: (fn: string) => { invoked.push(fn); return Promise.resolve({ data: { success: true }, error: null, ...world.invoke?.() }) } },
    from: (table: string) => {
      const q = {
        select: () => q, eq: () => q, is: () => q, gte: () => q, lte: () => q, lt: () => q, order: () => q, limit: () => q, in: () => q, range: () => q,
        maybeSingle: () => Promise.resolve(world.rowFails ? { data: null, error: { message: 'unreachable' } } : { data: table === 'event_ai_analysis' ? world.after ?? null : null, error: null }),
        then: (ok: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null, count: 0 }).then(ok),
      }
      return q
    },
  } as unknown as Parameters<typeof runAskLoop>[0]
  const real = { fetch: globalThis.fetch, warn: console.warn }
  globalThis.fetch = ((_: unknown, init?: RequestInit) => {
    sent.push(String(init?.body))
    const turn = script[sent.length - 1] ?? []
    if (typeof turn === 'string') return Promise.resolve(new Response(turn))
    return Promise.resolve(Response.json({ content: turn.map(([name, input], i) => ({ type: 'tool_use', id: `t${sent.length}-${i}`, name, input })) }))
  }) as typeof fetch
  console.warn = () => {}
  try {
    const { body } = await runAskLoop(client, ctx, 'Should I worry?', [], world.general === true, 'key', 'model', { on: world.visit === true, petId: 'pet' }, () => Promise.resolve(true))
    return { body, sent, invoked, line: body.readLine ?? '', tap: (body.provenance?.tapThrough as { eventIds?: string[] } | null)?.eventIds }
  } finally {
    globalThis.fetch = real.fetch
    console.warn = real.warn
  }
}

// ── Ask declines the question ───────────────────────────────────────────────────────────────

Deno.test('a decline says the call and the blood a photo read found, on every reason', async () => {
  for (const reason of ['clinical_judgment', 'reassurance_fishing', 'general', 'bulk_export', 'unsupported', 'ambiguous']) {
    const { body, line, tap } = await run({ after: row('a', { ...CALLED, blood_present: 'fresh_red' }) }, [photo('a')], decline(reason))
    assert.equal(body.outcome, reason)
    assert.equal(body.substantive, false)
    assert.equal(line, 'Dec 1, 2026: Call your vet now. Logged with what looks like blood.')
    assert.deepEqual(tap, ['a'])
  }
})

Deno.test('a decline says a call on an entry it only recalled, and nothing over a quiet record', async () => {
  const { line } = await run({ reads: [stored('a', CALL)] }, [recall('a')], decline('clinical_judgment'))
  assert.equal(line, 'Dec 1, 2026: Call your vet now.')
  for (const turn of [[photo('a')], [recall('a')], [['count_symptom', { symptom_type: 'vomit' }] as [string, Row]]]) {
    const { body } = await run({ reads: [stored('a')] }, turn, decline('clinical_judgment'))
    assert.equal(body.readLine, null)
    assert.equal(body.provenance, null)
  }
})

Deno.test('a decline keeps the words unread line, once', async () => {
  const count = (b: { detail: string; readLine: string | null }) => `${b.detail} ${b.readLine ?? ''}`.split(WORDS_UNREAD_LINE).length - 1
  const world = { reads: [stored('a', CALL)], wordsAllowed: false }
  assert.equal(count((await run(world, [photo('a')], decline('clinical_judgment'))).body), 1)
  const own = await run(world, [photo('a')], decline('ambiguous', 'Which day did you mean?'))
  assert.equal(count(own.body), 1)
  assert.match(own.line, /Call your vet now/)
})

// ── Two photos in one question ──────────────────────────────────────────────────────────────

Deno.test('two photos: the warning is said whichever was read last, and the quiet one goes unsaid', async () => {
  const reads = [stored('a', { ...CALL, ...BLOOD }), stored('b')]
  for (const order of [['a', 'b'], ['b', 'a']]) {
    const { body, line, tap } = await run({ reads }, order.map(photo), answer('Both are in the record.'))
    // The warning leads, and the model's words follow it.
    assert.equal(body.headline, 'Dec 1, 2026: Call your vet now.')
    assert.equal(body.detail, 'Both are in the record.')
    assert.equal(line, `Dec 1, 2026: Call your vet now. Logged with what looks like blood. ${CALL_TEXT}`)
    assert.doesNotMatch(line, NOT_FOUND_WORDS)
    assert.deepEqual(tap, ['a'])
  }
})

Deno.test('two photos: when the model\'s warning is cut, the code\'s takes the headline', async () => {
  const reads = [stored('a', { ...CALL, ...BLOOD }), stored('b')]
  const said = answer('The photo from Tuesday looks like blood.', 'The other photo looked clear.')
  const quietLast = (await run({ reads }, [photo('a'), photo('b')], said)).body
  assert.equal(quietLast.headline, 'Dec 1, 2026: Call your vet now.')
  assert.equal(quietLast.detail, '')
  // Loud last: the model's own warning stands, and what it said of the quiet one goes.
  const loudLast = (await run({ reads }, [photo('b'), photo('a')], said)).body
  assert.equal(loudLast.headline, 'Dec 1, 2026: Call your vet now.')
  assert.equal(loudLast.detail, 'The photo from Tuesday looks like blood.')
  // Blood with no call standing.
  const { body } = await run({ reads: [stored('a', BLOOD), stored('b')] }, [photo('a'), photo('b')], answer('The photo looks like blood.'))
  assert.equal(body.headline, 'Dec 1, 2026: Logged with what looks like blood.')
})

Deno.test('two photos with a warning each: both, loudest first', async () => {
  const reads = [stored('a', CALL), stored('b', { tierWords: 'Worth a call', readText: 'Softer.' }), stored('c', BLOOD)]
  const { line, tap } = await run({ reads }, [photo('b'), photo('c'), photo('a')], answer('They are in the record.'))
  assert.equal(line, `Dec 1, 2026: Call your vet now. ${CALL_TEXT} Dec 4, 2026: Worth a call. Softer. Dec 8, 2026: Logged with what looks like blood.`)
  assert.deepEqual(tap, ['a', 'b', 'c'])
})

Deno.test('two quiet photos: the line names the day it is about', async () => {
  const { body, line } = await run({ reads: [stored('a'), stored('b')] }, [photo('a'), photo('b')], answer('Both are in the record.'))
  assert.match(line, /^Dec 4, 2026: Logged as yellow, with no blood or foreign material flagged\./)
  assert.equal(body.headline, 'Both are in the record.')
  // Asked for again, the first is the last one asked.
  const again = await run({ reads: [stored('a'), stored('b')] }, [photo('a'), photo('b'), photo('a')], answer('Both are in the record.'))
  assert.match(again.line, /^Dec 1, 2026: Logged as yellow/)
  // One photo asked for twice is one photo, and its line is what it was.
  const once = await run({ reads: [stored('a')] }, [photo('a'), photo('a')], answer('It is in the record.'))
  assert.match(once.line, /^Logged as yellow/)
})

Deno.test('a quiet photo that cuts the model\'s sentence does not lose the call on a recalled entry', async () => {
  const reads = [stored('a', CALL), stored('b')]
  const cut = await run({ reads }, [recall('a'), photo('b')], answer('The read on Tuesday says "Call your vet now".'))
  assert.equal(cut.body.headline, 'Dec 1, 2026: Call your vet now.')
  assert.equal(cut.line, 'Dec 1, 2026: Call your vet now.')
  const detailOnly = await run({ reads }, [recall('a'), photo('b')], answer('It was on Friday.', 'The read on Tuesday says "Call your vet now".'))
  assert.equal(detailOnly.body.headline, 'Dec 1, 2026: Call your vet now.')
  assert.equal(detailOnly.body.detail, 'It was on Friday.')
  assert.match(detailOnly.line, /Call your vet now/)
  // The model's words stand, whether or not they carry the call: the code says it, and nothing about the quiet one.
  for (const said of ['Call your vet now about Tuesday.', 'Biscuit vomited twice this month.']) {
    for (const opened of [recall('a'), ['recent_events', { window: 'all', type: 'vomit' }] as [string, Row]]) {
      const stands = await run({ reads }, [opened, photo('b')], answer(said))
      assert.equal(stands.body.headline, 'Dec 1, 2026: Call your vet now.')
      assert.equal(stands.body.detail, said)
      assert.equal(stands.line, 'Dec 1, 2026: Call your vet now.')
      assert.deepEqual(stands.tap, ['a'])
    }
  }
  // No photo asked for, and the model's words carry the call.
  assert.equal((await run({ reads }, [recall('a')], answer('Call your vet now about Dec 1.'))).body.readLine, null)
  // No warning anywhere: the headline is the fixed one.
  const quiet = await run({ reads: [stored('b')] }, [photo('b')], answer('The photo looks clear.'))
  assert.equal(quiet.body.headline, SCRUBBED_READ_HEADLINE)
})

// ── The fresh read did not finish ───────────────────────────────────────────────────────────

const HELD = [stored('a', { ...CALL, ...BLOOD, status: 'failed' })]
const LEADS = /^Dec 1, 2026: Call your vet now\. Logged with what looks like blood\./
const heldRow = (over: Row = {}) => row('a', { ...CALLED, blood_present: 'fresh_red', status: 'failed', ...over })

Deno.test('a held call is said first when the fresh read fails, is capped, or cannot be read back', async () => {
  const cases: [string, World, RegExp][] = [
    ['failed, the row says so', { after: heldRow(), invoke: () => ({ data: null, error: { message: '500' } }) }, FAILED],
    ['failed, over a row left finished', { after: heldRow({ status: 'completed' }), invoke: () => ({ data: null, error: { message: '500' } }) }, FAILED],
    ['the call throws', { after: heldRow(), invoke: () => { throw new Error('network') } }, FAILED],
    ['capped, the held row left as it was', { after: heldRow(), invoke: () => ({ data: { success: true, gated: 'cap_reached' } }) }, CAPPED],
    ['capped, over a row left finished', { after: heldRow({ status: 'completed' }), invoke: () => ({ data: { success: true, gated: 'cap_reached' } }) }, CAPPED],
    ['reading is off', { after: heldRow(), invoke: () => ({ data: { success: true, gated: 'feature_disabled' } }) }, FAILED],
    ['no row comes back', { after: null }, FAILED],
    ['the row cannot be read', { rowFails: true }, FAILED],
    // The row came back quiet from a run that never finished: the call in hand stands.
    ['failed, over a row now quiet', { after: row('a', { status: 'failed' }), invoke: () => ({ data: null, error: { message: '500' } }) }, FAILED],
  ]
  for (const [name, world, outcome] of cases) {
    const { body, line, sent, invoked } = await run({ reads: HELD, ...world }, [photo('a')], answer("I couldn't see the photo, but the read stands."))
    assert.deepEqual(invoked, ['analyze-vomit'], name)
    assert.match(line, LEADS, name)
    assert.match(line, outcome, name)
    assert.ok(line.search(outcome) > line.indexOf('Call your vet now'), name)
    assert.doesNotMatch(line, NOT_FOUND_WORDS, name)
    assert.equal(body.headline, 'Dec 1, 2026: Call your vet now.', name)
    // The model is handed the call and the honest outcome, never that a read ran.
    assert.match(sent[1], /\\"read_words\\":\\"Call your vet now\\"/, name)
    assert.match(sent[1], /\\"ranLiveRead\\":false/, name)
    assert.match((await run({ reads: HELD, ...world }, [photo('a')], decline('clinical_judgment'))).line, LEADS, name)
  }
})

Deno.test('a call the record raises while the photo goes unread is not reported as a read', async () => {
  // A capped run writes a finished row for a call the record alone raised (no stored read before it).
  const { body, line, sent } = await run({ after: row('a', { ...CALLED, colour: null, blood_present: null, foreign_material_present: null }), invoke: () => ({ data: { gated: 'cap_reached' } }) }, [photo('a')], answer('It is in the record.'))
  assert.match(line, /^Dec 1, 2026: Call your vet now\./)
  assert.match(line, CAPPED)
  assert.doesNotMatch(line, NOT_FOUND_WORDS)
  assert.match(sent[1], /\\"status\\":\\"capped\\"/)
  assert.equal(body.headline, 'Dec 1, 2026: Call your vet now.')
})

Deno.test('a run that finished is relayed as one; a quiet row behind a failed run is not', async () => {
  const ran = await run({ after: row('a', CALLED) }, [photo('a')], answer('It is in the record.'))
  assert.equal(ran.line, `Call your vet now. Logged as yellow. ${CALL_TEXT}`)
  assert.match(ran.sent[1], /\\"status\\":\\"ran\\"/)
  const quiet = await run({ after: row('a') }, [photo('a')], answer('It is in the record.'))
  assert.match(quiet.line, /^Logged as yellow, with no blood or foreign material flagged\./)
  const failed = await run({ after: row('a'), invoke: () => ({ data: null, error: { message: '500' } }) }, [photo('a')], answer('It is in the record.'))
  assert.match(failed.line, /^I couldn't read that photo just now/)
})

Deno.test('a photo Ask never tried still says the held call: none on the entry, or too many asked', async () => {
  const gone = await run({ events: [entry('a', '01', { hasPhoto: false })], reads: HELD }, [photo('a')], answer('It is in the record.'))
  assert.deepEqual(gone.invoked, [])
  assert.match(gone.line, LEADS)
  assert.match(gone.line, /There's no photo on that one/)
  const reads = [stored('a', { ...CALL, status: 'failed' }), stored('b', { status: 'failed' }), stored('c', { status: 'failed' })]
  const third = await run({ reads, after: null }, [photo('b'), photo('c'), photo('a')], answer('They are in the record.'))
  assert.equal(third.invoked.length, 2)
  assert.match(third.line, /^Dec 1, 2026: Call your vet now\./)
  assert.match(third.line, /Dec 1, 2026: I've looked at as many photos as I can/)
})

Deno.test('past the recall limit the owner still gets the held call, and the model gets nothing', async () => {
  const many = Array.from({ length: 30 }, (_, i) => entry(`m${i}`, '05', { type: 'meal', hasPhoto: false }))
  const { line, sent } = await run({ events: [entry('a', '01'), ...many], reads: [stored('a', CALL)] },
    [['recent_events', { window: '30d', type: 'meal' }], ['recent_events', { window: '30d', type: 'meal' }], ['recent_events', { window: '30d', type: 'meal' }]], [photo('a')], answer('Lots of meals.'))
  assert.match(line, /^Dec 1, 2026: Call your vet now\./)
  assert.ok(!sent[2].includes('\\"read_words\\"'))
})

Deno.test('a read left behind by a deleted entry is not said', () => {
  const asked: PhotoReadResult = { kind: 'read_photo', eventId: 'a', eventType: null, incidentType: null, status: 'budget_exhausted', ranLiveRead: false, read: null }
  for (const events of [[], [entry('a', '01', { deletedAt: '2026-12-02T00:00:00Z' })]]) {
    const { warnings } = photoLineFor([{ name: 'read_photo', result: asked }], { events, reads: [stored('a', CALL)], timezone: null, petName: 'Biscuit' } as unknown as AskDataContext, true)
    assert.deepEqual(warnings, [])
  }
})

// ── Beside a visit, and the line itself ─────────────────────────────────────────────────────

Deno.test('beside a visit, where the model\'s words are dropped, every call in hand is kept', async () => {
  const reads = [stored('a', CALL), stored('b'), stored('c', { tierWords: 'Worth a call', readText: 'Softer.' })]
  const { body, line } = await run({ reads, visit: true, wordsAllowed: false }, [['visit_summary', {}], photo('a'), photo('b'), recall('c')], answer('Call your vet now about Tuesday.'))
  assert.ok('visit' in body)
  assert.ok(line.startsWith(`Dec 1, 2026: Call your vet now. ${CALL_TEXT} Dec 8, 2026: Worth a call.`))
  assert.ok(line.endsWith(WORDS_UNREAD_LINE))
  // No photo asked for: the recalled entry's call still outlives the words.
  const recalled = await run({ reads, visit: true }, [['visit_summary', {}], recall('a')], answer('Call your vet now about Tuesday.'))
  assert.equal(recalled.line, 'Dec 1, 2026: Call your vet now.')
  const declined = await run({ reads, visit: true }, [['visit_summary', {}], photo('a')], decline('clinical_judgment'))
  assert.ok('visit' in declined.body)
  assert.match(declined.line, /Call your vet now/)
})

Deno.test('one photo with a call: the call leads, and what was not found is never beside it', () => {
  for (const words of ['Call your vet now', 'Call your vet today', 'Worth a call']) for (const incidentType of ['vomit', 'diarrhea']) {
    const read = projectCachedRead(stored('a', { tierWords: words, readText: null, incidentType }))
    const line = buildReadLine({ kind: 'read_photo', eventId: 'a', eventType: incidentType, incidentType: 'vomit', status: 'cached', ranLiveRead: false, read }, 'Biscuit')!
    assert.ok(line.startsWith(`${words}.`))
    assert.doesNotMatch(line, NOT_FOUND_WORDS)
    assert.equal(validateAnswer({ text: line, allowedNumerals: new Set(), mode: 'data' }).ok, true)
  }
})

Deno.test('what was not found is said only where the read answered no', () => {
  const lineOf = (over: Partial<AskCachedReadRow>) => buildReadLine({ kind: 'read_photo', eventId: 'a', eventType: 'vomit', incidentType: 'vomit', status: 'cached', ranLiveRead: false, read: projectCachedRead(stored('a', over)) }, 'Biscuit')!
  const stool = { incidentType: 'diarrhea', stoolConsistency: 'watery' }
  // Never read, unsure of either, and a call the owner has since hidden over a photo nothing read.
  const none = { colour: null, bloodPresent: null, foreignMaterialPresent: null }
  for (const over of [
    { ...none, status: 'uncertain', readText: "I couldn't read this photo." }, { bloodPresent: 'unsure' }, { foreignMaterialPresent: 'unsure' }, { bloodPresent: null },
    { ...CALL, ...none, dismissedAt: '2026-12-02T00:00:00Z' }, { ...stool, stoolBloodPresent: null }, { ...stool, stoolBloodPresent: 'unsure' },
  ]) assert.doesNotMatch(lineOf(over), NOT_FOUND_WORDS, JSON.stringify(over))
  assert.match(lineOf({}), /with no blood or foreign material flagged/)
  assert.match(lineOf({ ...stool, stoolBloodPresent: 'no' }), /^Logged as watery stool, with no blood flagged\./)
  assert.match(lineOf({ colour: null, ...BLOOD }), /^Logged with what looks like blood\./)
})

Deno.test('every photo that was not read is said, wherever it was asked', async () => {
  const world = { reads: [stored('a', { ...CALL, status: 'failed' }), stored('b'), stored('c', { status: 'failed' })], after: null }
  for (const order of [['a', 'b', 'c'], ['c', 'a', 'b'], ['b', 'c', 'a']]) {
    const { line } = await run(world, order.map(photo), answer('They are in the record.'))
    assert.ok(line.startsWith(`Dec 1, 2026: Call your vet now. ${CALL_TEXT}`))
    // One sentence, naming both days.
    assert.match(line, /Dec [18], 2026 and Dec [18], 2026: I couldn't read that photo just now/)
    assert.equal(line.split("couldn't read that photo").length, 2)
    assert.doesNotMatch(line, NOT_FOUND_WORDS)
  }
  const quiet = await run(world, [photo('c'), photo('b'), photo('nope')], answer('They are in the record.'))
  assert.match(quiet.line, /^Dec 8, 2026: I couldn't read that photo just now.*Dec 4, 2026: Logged as yellow/)
})

Deno.test('a photo asked for in the turn that ends the question still says its held call, unread', async () => {
  for (const reads of [HELD, [stored('a', { ...CALL, ...BLOOD })]]) for (const end of [decline('clinical_judgment'), answer('It is in the record.')]) {
    const { line, invoked } = await run({ reads }, [photo('a'), ...end])
    assert.deepEqual(invoked, [])
    assert.match(line, LEADS)
  }
  // The model read nothing, so its answer is still an ungrounded one.
  assert.equal((await run({ reads: HELD }, [photo('a'), ...answer('It is in the record.')])).body.outcome, 'general')
})

Deno.test('a model reply cut off partway keeps the warnings already read', async () => {
  const { body, line } = await run({ reads: [stored('a', CALL)] }, [photo('a')], '{"content":[{"type":"tool_u')
  assert.equal(body.outcome, 'llm_unavailable')
  assert.equal(line, 'Dec 1, 2026: Call your vet now.')
  // Whole, but holding nothing.
  const empty = await run({ reads: [stored('a', CALL)] }, [photo('a')], 'null')
  assert.equal(empty.body.outcome, 'llm_unavailable')
  assert.equal(empty.line, 'Dec 1, 2026: Call your vet now.')
  // A reply holding an empty block.
  const hole = await run({ reads: [stored('a', CALL)] }, [photo('a')], '{"content":[null]}')
  assert.equal(hole.line, 'Dec 1, 2026: Call your vet now.')
})

// ── Second adversarial pass ─────────────────────────────────────────────────────────────────

Deno.test('the same photo asked for twice: an attempt that brought nothing back never softens the one that did', async () => {
  const soft = stored('a', { status: 'failed', bloodPresent: null, foreignMaterialPresent: null, recommendation: 'worth_a_call', tierWords: 'Worth a call', readText: 'Worth a call to your vet.' })
  const loud = row('a', { ...CALLED, blood_present: 'fresh_red' })
  const ends: Turn[][] = [
    [[photo('a'), ...answer('It is in the record.')]],
    [[photo('a'), ...decline('clinical_judgment')]],
    [[['visit_summary', {}], photo('b'), photo('c')], [photo('a')], answer('It is in the record.')],
  ]
  for (const [i, end] of ends.entries()) {
    const { line } = await run({ reads: [soft], after: loud, visit: true }, [photo('a')], ...end)
    assert.match(line, /Call your vet now\./, String(i))
    assert.match(line, /what looks like blood/, String(i))
    assert.doesNotMatch(line, /Worth a call/, String(i))
  }
  // The repeat is the read already in hand: no second run, and the model is handed the louder call again.
  const repeat = await run({ reads: [soft], after: loud }, [photo('a')], [photo('a')], answer('The read says "Worth a call".'))
  assert.equal(repeat.invoked.length, 1)
  assert.ok(repeat.sent[2].split('\\"read_words\\":\\"Call your vet now\\"').length === 3)
  assert.equal(repeat.body.headline, 'Dec 1, 2026: Call your vet now.')
  assert.match(repeat.line, /^Call your vet now\. Logged as yellow, with what looks like blood/)
  // The record held blood, the new read a call: both are said.
  const both = await run({ reads: [stored('a', { ...BLOOD, status: 'failed' })], after: row('a', CALLED) }, [recall('a')], [photo('a')], answer('It is in the record.'))
  assert.equal(both.line, `Dec 1, 2026: Call your vet now. Logged with what looks like blood. ${CALL_TEXT}`)
})

Deno.test('an entry looked up in the turn that ends the question is still looked at for a warning', async () => {
  const reads = [stored('a', { ...CALL, ...BLOOD }), stored('b')]
  for (const look of [recall('a'), ['last_symptom', { symptom_type: 'vomit' }] as [string, Row], ['recent_events', { window: 'all', type: 'vomit' }] as [string, Row]]) {
    const events = look[0] === 'last_symptom' ? EVENTS.slice(0, 1) : EVENTS
    for (const first of [[photo('b')], [['count_symptom', { symptom_type: 'vomit' }] as [string, Row]]]) {
      const { line, body } = await run({ reads, events }, first, [look, ...answer('Both are in the record.')])
      assert.match(line, LEADS)
      assert.doesNotMatch(line, NOT_FOUND_WORDS)
      assert.equal(body.headline, 'Dec 1, 2026: Call your vet now.')
    }
    assert.match((await run({ reads, events }, [look, ...decline('clinical_judgment')])).line, LEADS)
  }
  // It never becomes the answer's source: the count keeps its own line and link.
  const counted = await run({ reads: [stored('b')] }, [['count_symptom', { symptom_type: 'vomit' }]], [photo('b'), ...answer('It is in the record.', '', '')])
  assert.equal(counted.body.provenance?.tapThrough?.kind, 'filter')
})

Deno.test('a finished read that could not make the photo out is said beside a quiet one, and a doubt is said as one', async () => {
  const blank = stored('a', { status: 'uncertain', colour: null, bloodPresent: null, foreignMaterialPresent: null, readText: "I couldn't read this photo." })
  const { line } = await run({ reads: [blank, stored('b')] }, [photo('a'), photo('b')], answer('Both are in the record.'))
  assert.match(line, /^Dec 1, 2026: I couldn't read this photo\. Dec 4, 2026: Logged as yellow, with no blood/)
  const unsure = await run({ reads: [stored('a', { bloodPresent: 'unsure' }), stored('b')] }, [photo('a'), photo('b')], answer('Both are in the record.'))
  assert.match(unsure.line, /^Dec 1, 2026: Logged as yellow\. The read couldn't tell whether there was blood\./)
  assert.match(unsure.line, /Dec 4, 2026: Logged as yellow, with no blood/)
  const alone = await run({ reads: [stored('a', { incidentType: 'diarrhea', stoolBloodPresent: 'unsure' })] }, [photo('a')], answer('It is in the record.'))
  assert.match(alone.line, /^The read couldn't tell whether there was blood\./)
  assert.equal(validateAnswer({ text: unsure.line, allowedNumerals: new Set(['1', '4', '2026']), mode: 'data' }).ok, true)
})

Deno.test('whatever the model writes, a warning in hand takes the headline', async () => {
  const reads = [stored('a', { ...CALL, ...BLOOD }), stored('b')]
  for (const lie of ['There was no blood in either one.', 'No blood was recorded in either one.', 'Neither vomit showed blood.', 'Neither of the last two vomits had blood.', "Biscuit hasn't had any blood in his vomit.",
    'There was no blood in either photo, just yellow bile.', 'Neither photo showed any blood, only foam.', 'The photos show yellow bile and no blood.', 'It was a quiet week.']) {
    for (const order of [['a', 'b'], ['b', 'a']]) {
      const { body, line } = await run({ reads }, order.map(photo), answer(lie))
      assert.equal(body.headline, 'Dec 1, 2026: Call your vet now.', lie)
      assert.match(line, LEADS)
    }
  }
  // Nothing in hand, so the model's words are its own.
  assert.equal((await run({ reads: [stored('b')] }, [recall('b')], answer('No blood was logged.', '', 'recall_event'))).body.headline, 'No blood was logged.')
})

Deno.test('a verdict on a photo nobody read does not reach the owner', async () => {
  const count: [string, Row] = ['count_symptom', { symptom_type: 'vomit' }]
  for (const lie of ['There was no blood in the photo.', 'The photo shows no blood.', 'That one looked clear.']) {
    const { body, line } = await run({ reads: [stored('b', { status: 'failed' })] }, [count], [photo('b'), ...answer(lie, 'Biscuit refused two meals.')])
    assert.equal(body.headline, SCRUBBED_READ_HEADLINE, lie)
    assert.equal(body.detail, 'Biscuit refused two meals.')
    assert.match(line, FAILED)
  }
})

// Code review pass 3: the first form of that filter deleted each of these. Word for word, or it is a lost warning.
Deno.test('no sentence with a call, a refused meal or another sign is ever cut beside a flagged photo', async () => {
  const kept = [
    'Not eating since the bloody vomit: call your vet today.', "Don't wait, there was blood.", 'Not eating, and there was blood, so call your vet today.', "She hasn't eaten since the vomit with blood in it.",
    'No meals since Dec 1, when blood was logged.', 'There was no blood on Friday, but Biscuit refused two meals.', 'There was no blood in it and Biscuit is weak.', 'There was blood in the one from Tuesday.',
    'The photo from Dec 1 shows blood, so call your vet today.', 'Biscuit looks weak and has not finished a meal.',
    'Biscuit seems to have skipped dinner twice this week.', "Biscuit's gums look pale.", 'This looks serious enough to get Biscuit seen right away.', "Biscuit's belly looks swollen.",
    'Her breathing seems laboured.', 'Nothing came out.', 'There was no blood in the first one and there was blood in the second one.', 'There was no stool and no blood today.', 'That one looks painful for Biscuit.', 'That seems to be the third one today.', 'The second photo shows an object in the vomit.', 'It looks like Biscuit has not had one today.', 'The other one did not look clear.', 'The clear one showed blood.', 'The other one looks clear but Biscuit skipped dinner.', 'No stool was seen in the last 4 days.', 'She seems to be vomiting more often.', 'Blood was not seen when Biscuit skipped dinner.', 'Biscuit seems dehydrated.\n\nStay close to your vet.',
  ]
  const reads = [stored('a', BLOOD), stored('b')]
  for (const s of kept) {
    for (const ends of [[[recall('a'), recall('b'), photo('b')], [photo('a')], answer(s, s)], [[recall('a'), recall('b')], [photo('b'), ...answer(s, s)]]] as Turn[][]) {
      const { body, line } = await run({ reads }, ...ends)
      assert.equal(body.headline, 'Dec 1, 2026: Logged with what looks like blood.')
      assert.equal(body.detail, `${s} ${s}`)
      assert.match(line, /what looks like blood/)
    }
  }
  // One sentence goes, the rest stands.
  const { body } = await run({ reads }, [photo('b'), photo('a')], answer('Biscuit vomited twice. There was no blood in the second one.', 'The second photo looks clean. Biscuit refused two meals.'))
  assert.equal(body.detail, 'Biscuit vomited twice. Biscuit refused two meals.')
})

Deno.test('a stool read names what did not look like food, and says a doubt about it', async () => {
  const stool = { incidentType: 'diarrhea', stoolConsistency: 'watery', stoolBloodPresent: 'no' }
  const seen = await run({ reads: [stored('a', { ...stool, foreignMaterialPresent: 'yes' })] }, [photo('a')], answer('It is in the record.'))
  assert.match(seen.line, /^Logged as watery stool, with something that doesn't look like food\./)
  assert.doesNotMatch(seen.line, NOT_FOUND_WORDS)
  const unsure = await run({ reads: [stored('a', { ...stool, foreignMaterialPresent: 'unsure' }), stored('b')] }, [photo('a'), photo('b')], answer('Both are in the record.'))
  assert.match(unsure.line, /^Dec 1, 2026: .*The read couldn't tell whether there was something that doesn't look like food\./)
})

// ── The second look at the fix ──────────────────────────────────────────────────────────────

Deno.test('a quiet line names its day beside an incident only recalled, and a doubt beside a found sign is said', async () => {
  for (const reads of [[stored('a', { bloodPresent: 'unsure' }), stored('b')], [stored('b')]]) {
    const { line } = await run({ reads }, [recall('a')], [photo('b')], answer('Both are in the record.'))
    assert.match(line, /^Dec 4, 2026: Logged as yellow, with no blood/)
  }
  const both = await run({ reads: [stored('a', { foreignMaterialPresent: 'yes', bloodPresent: 'unsure' }), stored('b')] }, [photo('a'), photo('b')], answer('Both are in the record.'))
  assert.equal(both.line, "Dec 1, 2026: Logged with something that doesn't look like food. The read couldn't tell whether there was blood.")
})

Deno.test('a look-up past the recall limit still says its call, with no result sent to the model', async () => {
  const many = Array.from({ length: 30 }, (_, i) => entry(`m${i}`, '05', { type: 'meal', hasPhoto: false }))
  const meals = Array.from({ length: 3 }, () => ['recent_events', { window: '30d', type: 'meal' }] as [string, Row])
  const world = { events: [entry('a', '01'), ...many], reads: [stored('a', CALL)] }
  const asked = await run(world, meals, [recall('a')], answer('Lots of meals.'))
  assert.equal(asked.body.headline, 'Dec 1, 2026: Call your vet now.')
  assert.ok(!JSON.stringify(JSON.parse(asked.sent[2]).messages).includes('Call your vet now'))
  assert.equal((await run(world, meals, [recall('a')], decline('clinical_judgment'))).line, 'Dec 1, 2026: Call your vet now.')
  assert.equal((await run(world, meals, [recall('a')], 'null')).line, 'Dec 1, 2026: Call your vet now.')
})

// ── Code review pass 7 ──────────────────────────────────────────────────────────────────────

Deno.test('general mode: a warning is never labelled as not from the record', async () => {
  for (const look of [recall('a'), photo('a')]) {
    const { body } = await run({ reads: [stored('a', CALL)], general: true }, [look, ...answer('Vomiting can have many causes', 'A vet can help narrow it down.')])
    assert.equal(body.headline, 'Dec 1, 2026: Call your vet now.')
    assert.equal(body.generalMode, false)
    assert.equal(body.outcome, 'answer')
    assert.equal(body.detail, "General guidance, not from Biscuit's record: Vomiting can have many causes. A vet can help narrow it down.")
  }
  const plain = await run({ general: true }, answer('Vomiting can have many causes.'))
  assert.equal(plain.body.generalMode, true)
  assert.equal(plain.body.outcome, 'general')
})

Deno.test('a doubt never contradicts a sign another read of the entry found', async () => {
  const { line } = await run({ reads: [stored('a', { ...BLOOD, status: 'failed' })], after: row('a', { ...CALLED, status: 'uncertain', blood_present: 'unsure', foreign_material_present: 'unsure' }) }, [recall('a')], [photo('a')], answer('It is in the record.'))
  assert.match(line, /^Dec 1, 2026: Call your vet now\. Logged with what looks like blood\. The read couldn't tell whether there was something that doesn't look like food\./)
})

// ── No photo asked for: the call on an entry Ask only looked up (CUL-3495) ───────────────────

const ALL: [string, Row] = ['recent_events', { window: 'all', type: 'vomit' }]
const LOOKED_UP: [string, Row][] = [recall('a'), ALL, ['last_symptom', { symptom_type: 'vomit' }]]
const FEATURE = 'recent_events'

Deno.test('an entry only looked up: a call the reply leaves out is said by the app', async () => {
  for (const look of LOOKED_UP) for (const general of [false, true]) {
    const { body, line, tap } = await run({ reads: [stored('a', CALL)], events: [EVENTS[0]], general }, [look], answer('Biscuit vomited once this month.', 'It was in the morning.', look[0]))
    assert.equal(body.headline, 'Dec 1, 2026: Call your vet now.', look[0])
    assert.equal(body.detail, 'Biscuit vomited once this month. It was in the morning.', look[0])
    assert.equal(line, 'Dec 1, 2026: Call your vet now.', look[0])
    assert.equal(body.outcome, 'answer')
    assert.deepEqual(tap, ['a'])
  }
})

Deno.test('an entry only looked up: a reply that carries the call is left exactly as it was', async () => {
  for (const look of LOOKED_UP) {
    const { body } = await run({ reads: [stored('a', CALL)], events: [EVENTS[0]] }, [look], answer('The Dec 1 read says "Call your vet now".', 'Biscuit vomited once this month.', look[0]))
    assert.equal(body.headline, 'The Dec 1 read says "Call your vet now".')
    assert.equal(body.detail, 'Biscuit vomited once this month.')
    assert.equal(body.readLine, null)
  }
})

Deno.test('several entries looked up: one line, the most urgent call the reply leaves out', async () => {
  const soft = { tierWords: 'Worth a call', readText: 'Softer.' }
  // A list of every older call is what the ruling rules out.
  const all = await run({ reads: [stored('a', CALL), stored('b', CALL), stored('c', { ...soft, ...BLOOD })] }, [ALL], answer('Biscuit vomited 3 times this month.', '', FEATURE))
  assert.equal(all.line, 'Dec 4, 2026: Call your vet now.')
  assert.equal(all.body.headline, all.line)
  // The softer one is newer, and never stands in for the louder.
  const louder = await run({ reads: [stored('a', CALL), stored('c', soft)] }, [ALL], answer('The Dec 8 read says "Worth a call".', '', FEATURE))
  assert.equal(louder.body.headline, 'Dec 1, 2026: Call your vet now.')
  assert.equal(louder.body.detail, 'The Dec 8 read says "Worth a call".')
  // The louder is carried: the softer is said under it, and never above it.
  const under = await run({ reads: [stored('a', CALL), stored('c', soft)] }, [ALL], answer('The Dec 1 read says "Call your vet now".', '', FEATURE))
  assert.equal(under.body.headline, 'The Dec 1 read says "Call your vet now".')
  assert.equal(under.line, 'Dec 8, 2026: Worth a call.')
  // Nor an older one that is as loud, where the reply carries the newer.
  const older = await run({ reads: [stored('a', CALL), stored('b', CALL)] }, [ALL], answer('The Dec 4 read says "Call your vet now".', '', FEATURE))
  assert.equal(older.body.headline, 'The Dec 4 read says "Call your vet now".')
  assert.equal(older.line, 'Dec 1, 2026: Call your vet now.')
  // Nor above a louder call the reply makes in any words of its own.
  for (const headline of ['Call your vet now.', 'Go to an emergency vet now.', 'Drive there now.']) for (const read of [soft, BLOOD, { tierWords: 'Worth a call today' }]) {
    const own = await run({ reads: [stored('c', read)] }, [ALL], answer(headline, "Biscuit has vomited and can't keep water down.", FEATURE))
    assert.equal(own.body.headline, headline)
    assert.match(own.line, /^Dec 8, 2026: /)
  }
  // "The read" is one of three, so which one it means can't be told.
  const which = await run({ reads: [stored('a', CALL)] }, [ALL], answer('The read says "Call your vet now".', '', FEATURE))
  assert.equal(which.body.headline, 'Dec 1, 2026: Call your vet now.')
  // Both carried.
  const both = await run({ reads: [stored('a', CALL), stored('c', soft)] }, [ALL], answer('The Dec 1 read says "Call your vet now".', 'The Dec 8 read says "Worth a call".', FEATURE))
  assert.equal(both.body.readLine, null)
})

Deno.test('who leads, a softer saved warning or the reply: the second reader says, and with no verdict the louder list does', async () => {
  const heard = (call: string, n: number) => JSON.stringify({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify({ texts: Array.from({ length: n }, (_, i) => ({ text: i + 1, problem: 'none' })), call }) }] })
  const reads = [{ tierWords: 'Worth a call', readText: 'Softer.' }, BLOOD]
  const leads = async (said: string, read: Partial<AskCachedReadRow>, call?: string) => {
    const n = said.split(/(?<=[.?]) /).length
    const { body, line } = await run({ reads: [stored('c', read)] }, [ALL], answer(said, '', FEATURE), ...(call ? [heard(call, n)] : []))
    assert.match(line, /^Dec 8, 2026: /, said)
    assert.ok(`${body.headline} ${body.detail}`.includes(said), said)
    return body.headline !== said
  }
  // A call it makes, in any words, is never under a softer line.
  for (const said of ['Take him to the vet this afternoon.', 'He needs to see your vet this evening.', 'You have not called your vet yet, so please do it today.', 'Why not call your vet now?', "Don't wait. Drive there now.", 'Not urinating is an emergency.']) for (const read of reads) {
    for (const call of [undefined, 'today', 'now']) assert.equal(await leads(said, read, call), false, `${said} ${call}`)
  }
  assert.equal(await leads('Call your vet now.', BLOOD, 'none'), false)
  // One it denies, or a vet only mentioned, is no call to the reader, so the warning leads.
  for (const said of ['This is not a medical emergency.', "This doesn't sound like an emergency.", 'None of this is urgent.', 'I would not call your vet now.', 'He vomited once today, and you can share this with your vet at his next checkup.', 'You can call your vet with questions at his next checkup.']) for (const read of [...reads, { tierWords: 'Call your vet today' }]) {
    assert.equal(await leads(said, read, 'none'), true, said)
  }
  // A saved call now leads over everything.
  for (const call of [undefined, 'none', 'now']) assert.equal(await leads('Take him to the vet this afternoon.', CALL, call), true)
})

Deno.test('an entry only looked up: a sign with no call standing is said where the reply leaves it out', async () => {
  const world = { reads: [stored('a', BLOOD)], events: [EVENTS[0]] }
  const out = await run(world, [recall('a')], answer('Biscuit vomited once.', '', FEATURE))
  assert.equal(out.body.headline, 'Dec 1, 2026: Logged with what looks like blood.')
  const said = await run(world, [recall('a')], answer('The Dec 1 vomit had fresh red blood.', '', FEATURE))
  assert.equal(said.body.readLine, null)
  // A denial beside the warning goes, as it does beside a photo's.
  const denied = await run(world, [recall('a')], answer('Biscuit vomited once.', 'There was no blood in that one.', FEATURE))
  assert.equal(denied.body.detail, 'Biscuit vomited once.')
})

Deno.test('an entry only looked up: a quiet record adds nothing, and a cut off reply never counts as carrying a call', async () => {
  const quiet = await run({ reads: [stored('a')] }, [ALL], answer('Biscuit vomited 3 times.', '', FEATURE))
  assert.equal(quiet.body.headline, 'Biscuit vomited 3 times.')
  assert.equal(quiet.body.readLine, null)
  const said = 'The Dec 1 read says "Call your vet now".'
  const cut = JSON.stringify({ stop_reason: 'max_tokens', content: [{ type: 'tool_use', id: 't', name: 'provide_answer', input: { headline: said } }] })
  const { line } = await run({ reads: [stored('a', CALL)], events: [EVENTS[0]] }, [recall('a')], cut)
  assert.equal(line, 'Dec 1, 2026: Call your vet now.')
})

Deno.test('an entry only looked up: the warning leads where nothing of the reply is left, whatever the second reader heard', async () => {
  const heard = JSON.stringify({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify({ texts: [{ text: 1, problem: 'none' }], call: 'now' }) }] })
  const { body } = await run({ reads: [stored('a', BLOOD)], events: [EVENTS[0]] }, [recall('a')], answer('There was no blood in that one.', '', FEATURE), heard)
  assert.equal(body.headline, 'Dec 1, 2026: Logged with what looks like blood.')
  const kept = await run({ reads: [stored('a', BLOOD)], events: [EVENTS[0]] }, [recall('a')], answer('He seems very weak.', '', FEATURE), heard)
  assert.equal(kept.body.headline, 'He seems very weak.')
})

Deno.test('an entry only looked up: with notes unread, the fixed line is said once', async () => {
  const world = { reads: [stored('a', CALL)], events: [EVENTS[0]], wordsAllowed: false }
  for (const said of ['Biscuit vomited once.', 'Call your vet now.']) {
    const { body } = await run(world, [recall('a')], answer(said, '', FEATURE))
    assert.equal(`${body.detail} ${body.readLine ?? ''}`.split(WORDS_UNREAD_LINE).length - 1, 1)
  }
})
