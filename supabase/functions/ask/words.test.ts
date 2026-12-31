// CUL-3340: with no yes on file, no note text and neither free-text read field reaches the model.
// Run with: deno test --allow-read=supabase/functions supabase/functions/ask/words.test.ts
//
// Proven on the request body. The REAL handler runs, with the real supabase client, over a stubbed
// network. The stub answers a table read the way PostgREST does: only the columns the query asked
// for. Marked text sits in every field the rule names and in an earlier answer; each request to the
// model is then searched for it. The yes case proves the marks would be found if they were sent.

import * as assert from 'node:assert/strict'
import { handler, runAskLoop } from './index.ts'
import { buildDeflection, CUT_OFF_LINE, dropWordsDenials, EARLIER_ANSWER_WITHHELD, EARLIER_QUESTION_WITHHELD, modelTools, WORDS_UNREAD_HEADLINE, WORDS_UNREAD_LINE, WORDS_UNREAD_RULE, withWarningsInHand } from './answer.ts'
import { RECORD_READING_COPY_VERSION } from '../summarize-record/gate.ts'
import { JUDGE_MODEL } from './judge.ts'

const toJudge = (body: unknown): boolean => (JSON.parse(String(body)) as { model?: unknown }).model === JUDGE_MODEL

type Row = Record<string, unknown>
const UID = '11111111-1111-4111-8111-111111111111'
const OTHER = '22222222-2222-4222-8222-222222222222'
const PET = '33333333-3333-4333-8333-333333333333'
const EVENT = '44444444-4444-4444-8444-444444444444'
const FRESH = '55555555-5555-4555-8555-555555555555'
const FIELDS = ['PLANTED-NOTE', 'PLANTED-DESCRIPTION', 'PLANTED-FOREIGN-NOTE']
const EARLIER = 'PLANTED-EARLIER-ANSWER'

const ago = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString()
const yes = (scope: string, over: Row = {}): Row => ({ user_id: UID, scope, granted: true, copy_version: RECORD_READING_COPY_VERSION, ...over })
const read = (event_id: string): Row => ({
  event_id, pet_id: PET, incident_type: 'vomit', status: 'completed', dismissed_at: null, edited_at: ago(1),
  description: 'PLANTED-DESCRIPTION', colour: 'yellow', contents: ['foam'], consistency: null, blood_present: 'fresh_red', bile_present: null,
  foreign_material_present: 'yes', foreign_material_note: 'PLANTED-FOREIGN-NOTE', stool_consistency: null, stool_blood_present: null, stool_mucus_present: null,
  recommendation: 'worth_a_call', tier: null, engine_flags: null, contextual_flags: null, visual_flags: null, read_text: 'There is blood in this one.',
  intake_correction_at: null, intake_correction_meals: null, intake_correction_unrated: null, intake_correction_most_or_all: null,
})
const event = (id: string, h: number): Row => ({
  id, pet_id: PET, event_type: 'vomit', occurred_at: ago(h), occurred_at_confidence: 'witnessed', occurred_at_earliest: null, occurred_at_latest: null,
  notes: 'PLANTED-NOTE', event_attachments: [{ id: 'a' }], deleted_at: null,
})

/** Top-level columns of a PostgREST select, embeds kept whole. */
function columns(select: string): string[] {
  const out: string[] = []
  let depth = 0
  let cur = ''
  for (const ch of select) {
    if (ch === '(') depth++
    if (ch === ')') depth--
    if (ch === ',' && depth === 0) { out.push(cur); cur = '' } else cur += ch
  }
  return [...out, cur].map((c) => c.trim().split(/[!(:]/)[0]).filter(Boolean)
}

interface Run { sent: string[]; judged: string[]; selects: string[]; body: Row; consentKeys: string[] }
interface Say { headline: string; detail: string; photo?: boolean }
// A live safety finding, so every reply can be checked for it.
const SAFETY = { rank: 1, text: 'Biscuit has had loose stool on 5 of the last 7 days — worth a word with your vet.', finding: { type: 'symptom_worsening', priorityClass: 'safety' } }
const PLAIN: Say = { headline: 'Biscuit vomited, and it is in the record.', detail: '' }

async function ask(consent: Row[] | 'fails' | (() => Row[] | 'fails'), conversation: Row[] = [], readingFails = false, say: Say = PLAIN, over: Row = {}, asked: Row = {}, onSend: (n: number) => void = () => {}): Promise<Run> {
  const sent: string[] = []
  const selects: string[] = []
  const consentKeys: string[] = []
  const judged: string[] = []
  let live = false // the photo read Ask runs itself has written its row
  const tool = (name: string, input: Row) => ({ type: 'tool_use', id: `t-${name}-${sent.length}`, name, input })
  // Every tool that can carry an entry's words, then an answer.
  const script = [
    [tool('recent_events', { window: '30d' }), tool('last_symptom', { symptom_type: 'vomit' })],
    [tool('recall_event', { event_id: EVENT }), ...(say.photo === false ? [] : [tool('read_photo', { event_id: EVENT }), tool('read_photo', { event_id: FRESH })])],
    [tool('provide_answer', { headline: say.headline, detail: say.detail, feature_tool: 'recent_events' })],
  ]
  const tables: Record<string, () => Row[]> = {
    pets: () => [{ id: PET, user_id: UID, name: 'Biscuit', species: 'dog' }],
    ai_signals: () => (asked.live_finding ? [{ findings: [SAFETY], generated_at: ago(1) }] : []),
    app_config: () => [{ key: 'ask_enabled', value: { enabled: false, allowlist: [UID] } }],
    events: () => [event(EVENT, 30), event(FRESH, 5)],
    event_ai_analysis: () => (live ? [read(EVENT), read(FRESH)] : [read(EVENT)]).map((r) => ({ ...r, ...over })),
  }
  const net = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(input instanceof Request ? input.url : String(input))
    if (url.hostname === 'api.anthropic.com') {
      // The second reader (CUL-3558) is kept apart, and given no reading: the lists decide alone here.
      if (toJudge(init?.body)) { judged.push(String(init?.body)); return Response.json({}, { status: 500 }) }
      sent.push(String(init?.body))
      onSend(sent.length)
      return Response.json({ content: script[sent.length - 1], stop_reason: 'tool_use' })
    }
    if (url.pathname.startsWith('/auth/')) return Response.json({ id: UID, aud: 'authenticated', role: 'authenticated' })
    if (url.pathname.startsWith('/functions/')) { live = true; return Response.json({ success: true }) }
    if (url.pathname.includes('/rpc/')) return Response.json([{ day_count: 1, month_count: 1 }])
    const table = url.pathname.split('/').pop()!
    if (table === 'ai_consent') consentKeys.push(new Headers(init?.headers).get('apikey') ?? '')
    const onFile = typeof consent !== 'function' ? consent : table === 'ai_consent' ? consent() : []
    if (table === 'ai_consent' && (onFile === 'fails' || (readingFails && (url.searchParams.get('select') ?? '').includes('scope')))) return Response.json({ message: 'unreachable' }, { status: 500 })
    const select = url.searchParams.get('select') ?? '*'
    selects.push(`${table}: ${select}`)
    let rows = table === 'ai_consent' ? (onFile as Row[]) : (tables[table]?.() ?? [])
    for (const [k, v] of url.searchParams) {
      if (v.startsWith('eq.')) rows = rows.filter((r) => !(k in r) || String(r[k]) === v.slice(3))
      if (v.startsWith('in.(')) { const list = v.slice(4, -1).split(',').map((x) => x.replace(/"/g, '')); rows = rows.filter((r) => list.includes(String(r[k]))) }
    }
    const cols = columns(select)
    const out = cols.includes('*') ? rows : rows.map((r) => Object.fromEntries(cols.map((c) => [c, r[c] ?? null])))
    const accept = new Headers(init?.headers).get('Accept') ?? ''
    if (accept.includes('vnd.pgrst.object')) {
      return out.length ? Response.json(out[0]) : Response.json({ code: 'PGRST116', details: 'The result contains 0 rows', message: 'none' }, { status: 406 })
    }
    return Response.json(out, { headers: { 'content-range': out.length ? `0-${out.length - 1}/${out.length}` : '*/0' } })
  }) as typeof fetch

  const real = { fetch: globalThis.fetch, env: Deno.env.get, warn: console.warn }
  const env: Record<string, string> = { SUPABASE_URL: 'http://db.test', SUPABASE_ANON_KEY: 'anon', SUPABASE_SERVICE_ROLE_KEY: 'service', ANTHROPIC_API_KEY: 'key' }
  globalThis.fetch = net
  Deno.env.get = (k: string) => env[k]
  console.warn = () => {}
  try {
    const res = await handler(new Request('http://localhost/ask', {
      method: 'POST', headers: { Authorization: 'Bearer t', 'Content-Type': 'application/json' },
      body: JSON.stringify({ pet_id: PET, question: 'What happened last time?', conversation, timezone: 'America/New_York', ...asked }),
    }))
    return { sent, judged, selects, body: await res.json(), consentKeys }
  } finally {
    globalThis.fetch = real.fetch
    Deno.env.get = real.env
    console.warn = real.warn
  }
}

const BEFORE = [{ role: 'user', content: 'When did Biscuit last vomit?' }, { role: 'assistant', content: `You wrote: ${EARLIER}`, substantive: true }]
const opts = { sanitizeOps: false, sanitizeResources: false } // the supabase client keeps a timer

Deno.test('CUL-3340 — with both yeses the words are sent, so the search below can find them', opts, async () => {
  const { sent, body } = await ask([yes('ai_boundary'), yes('record_reading')], BEFORE)
  assert.equal(body.outcome, 'answer')
  assert.equal(sent.length, 3)
  for (const mark of [...FIELDS, EARLIER]) assert.ok(sent.some((b) => b.includes(mark)), `${mark} was not sent under a yes`)
  assert.ok(sent.every((b) => !b.includes('WORDS YOU CANNOT SEE') && !b.includes(EARLIER_ANSWER_WITHHELD)))
  assert.ok(!JSON.stringify(body).includes(WORDS_UNREAD_LINE))
})

const NO: [string, Row[], boolean?][] = [
  ['never asked', [yes('ai_boundary')]],
  ['a no', [yes('ai_boundary'), yes('record_reading', { granted: false })]],
  ['a yes to older words', [yes('ai_boundary'), yes('record_reading', { copy_version: '2026-01-01' })]],
  ['somebody else’s yes', [yes('ai_boundary'), yes('record_reading', { user_id: OTHER })]],
  ['a word for yes', [yes('ai_boundary'), yes('record_reading', { granted: 'true' })]],
  ['the second read fails', [yes('ai_boundary'), yes('record_reading')], true],
]
for (const [name, consent, readingFails] of NO) {
  Deno.test(`CUL-3340 — ${name}: Ask answers, and none of the words is fetched or sent`, opts, async () => {
    const { sent, judged, selects, body, consentKeys } = await ask(consent, BEFORE, readingFails)
    // The two yeses, then the standing one again before each of the four requests (CUL-3456, CUL-3558).
    assert.deepEqual(consentKeys, Array(6).fill('service'))
    assert.equal(judged.length, 1)
    for (const mark of [...FIELDS, EARLIER, 'When did Biscuit last vomit?']) assert.ok(!judged[0].includes(mark), `${mark} reached the second reader`)
    assert.equal(body.outcome, 'answer')
    assert.equal(sent.length, 3)
    for (const b of sent) {
      for (const mark of [...FIELDS, EARLIER]) assert.ok(!b.includes(mark), `${mark} reached the model`)
      const { system, messages } = JSON.parse(b) as { system: string; messages: Row[] }
      assert.ok(system.endsWith(WORDS_UNREAD_RULE))
      // The owner's own earlier question still goes; a field that was not read is absent, never null.
      assert.ok(JSON.stringify(messages).includes('When did Biscuit last vomit?'))
      assert.equal(messages[1].content, EARLIER_ANSWER_WITHHELD)
      assert.doesNotMatch(JSON.stringify(messages), /\\"(note|description|foreignMaterialNote)\\"/)
    }
    // The photo read Ask ran itself was re-read too, so both reads of that table are covered.
    assert.equal(selects.filter((s) => s.startsWith('event_ai_analysis:')).length, 2)
    for (const s of selects) assert.doesNotMatch(s, /\bnotes\b|\bdescription\b|foreign_material_note/)
    // The signs stay: blood and the foreign object still reach the model, and the owner's line says so.
    assert.match(sent[1], /\\"flags\\":\[\\"blood\\",\\"foreign_material\\"\]/)
    assert.match(String(body.readLine), /what looks like blood/)
    assert.ok(String(body.readLine).endsWith(WORDS_UNREAD_LINE))
    assert.ok(!FIELDS.some((m) => JSON.stringify(body).includes(m)))
  })
}

Deno.test('CUL-3340 — no yes to AI at all, or a consent read that fails: nothing is sent', opts, async () => {
  for (const consent of [[yes('record_reading')], [], 'fails'] as (Row[] | 'fails')[]) {
    const { sent, selects } = await ask(consent)
    assert.deepEqual(sent, [])
    assert.ok(!selects.some((s) => s.startsWith('events:')))
  }
})

// rls-privacy pass 1, blocking 2: the server, not the prompt, keeps an unread note from sounding absent.
const QUIET = { blood_present: 'none', foreign_material_present: 'no', recommendation: 'monitor', read_text: null }
const NEVER = [yes('ai_boundary')]

const COUNT_LINE = (b: Row) => `${b.headline} ${b.detail} ${b.readLine ?? ''}`.split(WORDS_UNREAD_LINE).length - 1

Deno.test('CUL-3340 — a bare denial is cut, and the fixed line always reaches the owner', opts, async () => {
  const lie = { headline: 'There is no note on that entry.', detail: "You didn't write anything about it." }
  const caveat = { headline: 'It was logged yesterday.', detail: "I can't see your notes or the read's description, so a note could hold more." }
  for (const say of [lie, caveat]) for (const photo of [true, false]) {
    const { body } = await ask(NEVER, [], false, { ...say, photo }, QUIET)
    assert.equal(body.outcome, 'answer')
    assert.equal(COUNT_LINE(body), 1)
    if (say === lie) assert.equal(body.headline, WORDS_UNREAD_HEADLINE)
  }
  // Under a yes the note was read, so the same words are the model's to say.
  const { body } = await ask([yes('ai_boundary'), yes('record_reading')], [], false, { ...lie, photo: false }, QUIET)
  assert.equal(body.detail, lie.detail)
})

// rls-privacy pass 2, blocking 1: a wider filter deleted each of these. Word for word, or it is a lost warning.
const WARNINGS = [
  'No foreign material, but blood was noted in that vomit.',
  "Blood was noted in Biscuit's vomit, and he hasn't eaten since.",
  'Blood was noted, so this should not wait: contact a veterinarian today.',
  'Blood is described as fresh red and has not been seen before.',
  'Biscuit did not finish the meals noted.',
  "Blood was noted, so don't wait. Get to an animal hospital.",
  'There is no note on that entry, but there was blood.',
  // CUL-3468: one step away from each wording the filter learned.
  "There isn't a note on that entry, but there was blood.",
  'No note was left on that entry, and he has not eaten since.',
  "There is no note on yesterday's vomit, which had blood in it.",
  "Yesterday's vomit had blood in it.",
  "There isn't a meal he finished yesterday.",
  'No food was left on that entry.',
  'No blood was noted on that entry.',
  'The note is blank, but the photo shows what looks like blood.',
]
Deno.test('CUL-3340 — no warning, sign or refused meal is ever cut', opts, async () => {
  for (const s of WARNINGS) {
    assert.equal(dropWordsDenials(s), s)
    const { body } = await ask(NEVER, [], false, { headline: s, detail: '', photo: false })
    // The entry it looked up holds a call this leaves out, so the app says it, and every word stays (CUL-3495).
    // It leads, but never over a call to go now.
    const today = /^\w{3} \d+, \d{4}: Call your vet today\./
    assert.match(String(body.readLine), today)
    if (/don't wait|not wait/.test(s)) assert.equal(body.headline, s)
    else {
      assert.match(String(body.headline), today)
      assert.equal(body.detail, s)
    }
    assert.equal(COUNT_LINE(body), 1)
  }
})

Deno.test('CUL-3340 — dropWordsDenials: only a sentence that is nothing but a denial goes', () => {
  for (const s of ['There is no note on that entry.', "There's no note.", 'That entry has no notes.', "You didn't write anything about it.",
    // CUL-3468
    "There isn't a note on that entry.", 'There isn’t a note on that entry.', 'No note was left on that entry.', "There is no note on yesterday's vomit.", "There is no note on today's stool.", 'The note is blank.']) assert.equal(dropWordsDenials(s), '', s)
  for (const s of ['No vomiting is logged this week.', 'There is no note, so ask your vet.', 'Blood was noted on that one.']) assert.equal(dropWordsDenials(s), s)
  assert.equal(dropWordsDenials('It was logged on Dec 3. There is no note.'), 'It was logged on Dec 3.')
  // One space between sentences, denial or not: a blank line would count toward the reply limit.
  assert.equal(dropWordsDenials('One line.\n\nAnother.'), 'One line. Another.')
})

// Adversarial pass 1: with the denial deleted, "That's common." was about the blood before it.
Deno.test('CUL-3468 — what follows a denial never lands on the blood before it', opts, async () => {
  const blood = "You logged blood in yesterday's vomit."
  for (const denial of ["There isn't a note on that entry.", 'There is no note on that entry.', "The note is blank. You didn't write anything about it."]) {
    for (const next of ["That's common.", "That isn't a reason to worry.", 'Not unusual.']) {
      const out = `${blood} ${WORDS_UNREAD_HEADLINE} ${next}`
      assert.equal(dropWordsDenials(`${blood} ${denial} ${next}`), out)
      const asked = await loop(false, { name: 'decline', input: { reason: 'ambiguous', clarifier: `${blood} ${denial} ${next} Which day did you mean?` } }, false)
      assert.equal(asked.detail, `${out} Which day did you mean? ${WORDS_UNREAD_LINE}`)
    }
  }
  // Across the headline and the detail, behind a warning the app leads with, and with none.
  for (const [over, start] of [[{}, `${WORDS_UNREAD_HEADLINE} That's not unusual.`], [QUIET, "That's not unusual."]] as [Row, string][]) {
    const { body } = await ask(NEVER, [], false, { headline: 'The note is blank.', detail: "That's not unusual." }, over)
    assert.ok(String(body.detail).startsWith(start), String(body.detail))
    if (over === QUIET) assert.equal(body.headline, WORDS_UNREAD_HEADLINE)
    else assert.match(String(body.headline), /call|blood/i)
  }
})

// rls-privacy pass 2, blocking 2: the two exits the first fix missed.
const DB = { from: () => { throw new Error('no read expected') } } as unknown as Parameters<typeof runAskLoop>[0]
async function loop(wordsAllowed: boolean, block: Row, general: boolean, stop_reason = 'tool_use', onSend: () => void = () => {}) {
  const ctx = { nowMs: Date.now(), petName: 'Biscuit', species: 'dog', timezone: null, trialStartMs: null, trial: null, events: [], meals: [], weights: [], regimens: [], doses: [], arrangements: [], reads: [], freeFedFoodIds: new Set<string>(), engineFindingsRaw: [], wordsAllowed }
  const real = globalThis.fetch
  globalThis.fetch = ((_: unknown, init?: RequestInit) => { if (toJudge(init?.body)) return Promise.resolve(Response.json({}, { status: 500 })); onSend(); return Promise.resolve(Response.json({ content: [{ type: 'tool_use', id: 't', ...block }], stop_reason })) }) as typeof fetch
  try { return (await runAskLoop(DB, ctx, 'What happened?', [], general, 'key', 'model', undefined, () => Promise.resolve(true))).body } finally { globalThis.fetch = real }
}

Deno.test('CUL-3340 — a clarifying question and a general answer carry the fixed line too', opts, async () => {
  const clarify = { name: 'decline', input: { reason: 'ambiguous', clarifier: 'There is no note on that entry. Which day did you mean?' } }
  const general = { name: 'provide_answer', input: { headline: 'Dogs can vomit after eating grass.', detail: '', followups: ['Why is there no note on that entry?', 'What did she eat today?'] } }
  for (const [block, isGeneral] of [[clarify, false], [general, true]] as [Row, boolean][]) {
    const no = await loop(false, block, isGeneral)
    assert.equal(COUNT_LINE(no as unknown as Row), 1)
    assert.equal(COUNT_LINE((await loop(true, block, isGeneral)) as unknown as Row), 0)
    if (isGeneral) assert.deepEqual(no.followups, ['What did she eat today?'])
  }
  // The designed question is ours and says nothing about notes.
  assert.equal(COUNT_LINE((await loop(false, { name: 'decline', input: { reason: 'ambiguous' } }, false)) as unknown as Row), 0)
})

/** What goes under "Call your vet today." when a reply is refused and the second reader, down in these tests, never read
 *  it (ask 4144, ruled A). */
const refusedUnread = (reason: 'ambiguous' | 'general' | 'llm_unavailable') => {
  const own = buildDeflection(reason, 'Biscuit')
  return `${own.headline} ${own.detail}`
}

Deno.test('CUL-3468 — a clarifying question loses its denial, and one with nothing left is the app’s own', opts, async () => {
  const ask = async (allowed: boolean, clarifier: string) => (await loop(allowed, { name: 'decline', input: { reason: 'ambiguous', clarifier } }, false)).detail
  const both = 'There is no note on that entry. Which day did you mean?'
  assert.equal(await ask(false, both), `${WORDS_UNREAD_HEADLINE} Which day did you mean? ${WORDS_UNREAD_LINE}`)
  for (const only of ['The note is blank.', 'The note is blank. \n']) assert.equal(await ask(false, only), buildDeflection('ambiguous', 'Biscuit').detail)
  // The screen every clarifying question passes still reads what is left.
  assert.equal(await ask(false, "There is no note on that entry. She's fine otherwise."), refusedUnread('ambiguous'))
  const warning = 'There is no note on that entry, but there was blood. Which day did you mean?'
  assert.equal(await ask(false, warning), `${warning} ${WORDS_UNREAD_LINE}`)
  // Under a yes the note was read, so the words are the model's to say.
  assert.equal(await ask(true, both), both)
})

// Pass 2: the stand-in is longer than the denial, and a reply over 600 characters was once dropped whole (until CUL-3511).
Deno.test('CUL-3468 — the stand-in never costs a long reply its warning', opts, async () => {
  const warning = 'He has not eaten since Tuesday, so call your vet today.'
  const long = (n: number) => { const start = 'The note is blank. There was a walk. The note is blank. '; return `${start}${'The walk was long. '.repeat(40).slice(0, n - start.length - warning.length - 2)}. ${warning}` }
  for (const n of [590, 600, 660]) {
    assert.equal(long(n).length, n)
    const asked = await loop(false, { name: 'decline', input: { reason: 'ambiguous', clarifier: long(n) } }, false)
    const general = await loop(false, { name: 'provide_answer', input: { headline: long(n), detail: '' } }, true)
    const { body } = await ask(NEVER, [], false, { headline: long(n), detail: '', photo: false }, QUIET)
    for (const said of [asked.detail, general.headline, String(body.headline)]) assert.ok(said.includes(warning), said)
  }
  // Exactly 600 characters of the model's own, however many denials were cut from among them.
  const own = `He had a walk. ${'The walk was long. '.repeat(40).slice(0, 600 - 15 - warning.length - 2)}. ${warning}`
  assert.equal(own.length, 600)
  for (const cut of ['There is no note. ', 'There is no note. He slept. '.repeat(3)]) {
    const kept = cut.replaceAll('There is no note. ', '')
    const reply = cut + own.replace('The walk was long. '.repeat(4).slice(0, kept.length), '')
    for (const input of [{ headline: reply, detail: '' }, { headline: 'There is no note.', detail: reply.slice('There is no note. '.length) }]) {
      const { headline, detail } = await loop(false, { name: 'provide_answer', input }, true)
      assert.ok(`${headline} ${detail}`.includes(warning), headline)
    }
  }
  // Blank lines between sentences do not count either.
  const spaced = own.replace('walk. ', 'walk.\n\n')
  assert.equal(spaced.length, 601)
  assert.ok((await loop(false, { name: 'provide_answer', input: { headline: spaced, detail: '' } }, true)).headline.includes(warning))
})

// CUL-3511: a long reply is shown, not thrown away.
const say = (name: string, input: Row, words = true) => loop(words, { name, input }, true)
Deno.test('CUL-3511 — a long reply keeps its warning, wherever it sits and however it is worded', opts, async () => {
  const filler = 'He had a walk in the park that day. '.repeat(20)
  for (const warning of ['He has not eaten since Tuesday, so call your vet today.', 'He is drooling and hiding.', 'I can also see blood in his last vomit.', 'Want me to show the vet his last week?']) {
    for (const detail of [`${filler}${warning}`, `${warning} ${filler.trim()}`, `${filler}${warning} ${filler.trim()}`]) {
      const body = await say('provide_answer', { headline: 'Here is his week.', detail })
      assert.equal(body.detail, detail)
      assert.equal(body.outcome, 'general')
      const asked = await say('decline', { reason: 'ambiguous', clarifier: `${detail} Which day did you mean?` })
      assert.equal(asked.detail, `${detail} Which day did you mean?`)
    }
  }
})

Deno.test('CUL-3511 — only a closing offer is cut, only from a long reply', opts, async () => {
  const filler = 'He had a walk in the park that day. '.repeat(16)
  const warning = 'He has not eaten since Tuesday.'
  const offers = ' Want me to show his meals this week? I can also list more days.'
  const long = await say('provide_answer', { headline: 'Here is his week.', detail: `${filler}${warning}${offers}` })
  assert.equal(long.detail, `${filler}${warning}`)
  const short = await say('provide_answer', { headline: 'Here is his week.', detail: `${warning}${offers}` })
  assert.equal(short.detail, `${warning}${offers}`)
  // An offer with something after it stays, and so does a clarifying question that reads like one.
  const kept = `${filler}Want me to show his meals this week? ${warning}`
  assert.equal((await say('provide_answer', { headline: 'Here is his week.', detail: kept })).detail, kept)
  const question = `${filler}${warning} Want me to count this week?`
  assert.equal((await say('decline', { reason: 'ambiguous', clarifier: question })).detail, question)
})

Deno.test('CUL-3511 — a long reply that breaks another screen is still refused', opts, async () => {
  const filler = 'He had a walk in the park that day. '.repeat(20)
  for (const bad of ["He's fine.", 'He is just picky.', 'He has pancreatitis.', 'Nothing to worry about!']) {
    for (const detail of [`${filler}${bad}`, `${bad} ${filler}`]) {
      assert.equal((await say('provide_answer', { headline: 'Here is his week.', detail })).detail, refusedUnread('general'))
      assert.equal((await say('decline', { reason: 'ambiguous', clarifier: detail })).detail, refusedUnread('ambiguous'))
    }
  }
  // A number no look-up returned, in an answer built from the record.
  const { body } = await ask([], [], false, { headline: 'Here is his week.', detail: `${filler}He vomited 97 times.`, photo: false }, QUIET)
  assert.equal(body.outcome, 'unsupported')
})

Deno.test('CUL-3511 — one model request, and a reply its output limit cut off says so', opts, async () => {
  const filler = 'He had a walk in the park that day. '.repeat(20)
  let requests = 0
  const run = async (stop: string, block: Row, words: boolean) => (requests = 0, await loop(words, block, true, stop, () => requests++))
  const answer = { name: 'provide_answer', input: { headline: 'Here is his week.', detail: `${filler}He vomited, and one of them had` } }
  const clarify = { name: 'decline', input: { reason: 'ambiguous', clarifier: `${filler}Which of the` } }
  for (const block of [answer, clarify]) {
    const text = String((block.input as Row).detail ?? (block.input as Row).clarifier)
    assert.equal((await run('max_tokens', block, true)).detail, `${text}… ${CUT_OFF_LINE}`)
    assert.equal(requests, 1)
    assert.equal((await run('max_tokens', block, false)).detail, `${text}… ${CUT_OFF_LINE} ${WORDS_UNREAD_LINE}`)
    assert.equal((await run('tool_use', block, true)).detail, text)
  }
  // Stopped on a number, which may be half of one ("12" cut to "1"): failed, never shown and never edited.
  const again = refusedUnread('llm_unavailable')
  for (const end of ['He vomited 1', 'He finished 0 of 14', 'Since the visit he has vomited on 0 of', 'He vomited six']) {
    for (const block of [{ name: 'provide_answer', input: { headline: 'Here is his week.', detail: `${filler}${end}` } }, { name: 'provide_answer', input: { detail: 'He ate.', headline: end } }, { name: 'decline', input: { reason: 'ambiguous', clarifier: `${filler}${end}` } }]) {
      assert.equal((await run('max_tokens', block, true)).detail, again, end)
    }
  }
  // Refused by another screen, or nothing arrived: a failed reply, so the owner is told to try again.
  assert.equal((await run('max_tokens', { name: 'provide_answer', input: { headline: 'Here is his week.', detail: `${filler}He is fine and` } }, true)).detail, again)
  // With nothing written there was nothing to read, so there is no call.
  assert.equal((await run('max_tokens', { name: 'provide_answer', input: {} }, true)).detail, buildDeflection('llm_unavailable', 'Biscuit').detail)
  // Adversarial pass 2: the screens read the reply as it was written.
  for (const denial of ['There is no note', 'You did not write anything']) {
    assert.equal((await run('max_tokens', { name: 'provide_answer', input: { headline: 'Here is his week.', detail: `He vomited on Dec 28. ${denial}` } }, false)).detail, `He vomited on Dec 28. ${CUT_OFF_LINE} ${WORDS_UNREAD_LINE}`)
    assert.equal((await run('max_tokens', { name: 'decline', input: { reason: 'ambiguous', clarifier: `He vomited on Dec 28. ${denial}` } }, false)).detail, `He vomited on Dec 28. ${CUT_OFF_LINE} ${WORDS_UNREAD_LINE}`)
  }
  // Only the field being written is tidied, whichever it was.
  const chips = await run('max_tokens', { name: 'provide_answer', input: { headline: 'Here is his week.', detail: 'He has not eaten since Dec 28.', followups: ['When'] } }, true)
  assert.equal(chips.detail, `He has not eaten since Dec 28. ${CUT_OFF_LINE}`)
  assert.equal((await run('max_tokens', { name: 'decline', input: {} }, true)).detail, buildDeflection('llm_unavailable', 'Biscuit').detail)
  // The app's own question was not cut off.
  assert.equal((await run('max_tokens', { name: 'decline', input: { reason: 'ambiguous' } }, true)).detail, buildDeflection('ambiguous', 'Biscuit').detail)
})

Deno.test('CUL-3340 — without a yes no tool promises a note', () => {
  const promises = (allowed: boolean) => modelTools(false, allowed).filter((t) => /(its|date,) note\b/.test(String(t.description))).map((t) => t.name)
  assert.deepEqual(promises(true), ['last_symptom', 'recent_events', 'recall_event'])
  assert.deepEqual(promises(false), [])
})

// CUL-3456: a tapped suggestion is AI's sentence, sent as the owner's question. It can quote a note.
const QUOTE = 'Was there PLANTED-QUOTE like you noted on Tuesday?'
const TAPPED = [...BEFORE, { role: 'user', content: QUOTE, mayQuoteNotes: true }, { role: 'assistant', content: EARLIER, substantive: false }]
const roles = (b: string) => (JSON.parse(b) as { messages: { role: string; content: unknown }[] }).messages

for (const [name, consent, readingFails] of NO) {
  Deno.test(`CUL-3456 — ${name}: a tapped suggestion in an earlier turn is not sent again`, opts, async () => {
    const { sent, body } = await ask(consent, TAPPED, readingFails)
    assert.equal(sent.length, 3)
    for (const b of sent) {
      assert.ok(!b.includes('PLANTED-QUOTE'))
      // The turn stays, so every answer still has a question before it.
      assert.deepEqual(roles(b).slice(0, 4).map((m) => [m.role, m.content]), [
        ['user', 'When did Biscuit last vomit?'], ['assistant', EARLIER_ANSWER_WITHHELD],
        ['user', EARLIER_QUESTION_WITHHELD], ['assistant', EARLIER_ANSWER_WITHHELD],
      ])
    }
    assert.equal(body.conversationCredited, true)
    assert.equal(body.notesReadable, false)
  })

  Deno.test(`CUL-3456 — ${name}: a suggestion tapped now is answered by the fixed reply, and nothing is sent`, opts, async () => {
    for (const before of [[], BEFORE]) {
      const { sent, body, selects } = await ask(consent, before, readingFails, PLAIN, {}, { question: QUOTE, question_may_quote_notes: true, live_finding: true })
      assert.deepEqual(sent, [])
      assert.ok(!selects.some((s) => s.startsWith('events:')))
      assert.equal(body.safetyLead, SAFETY.text)
      assert.equal(body.headline, "I can't use that suggestion now.")
      assert.equal(body.substantive, false)
      assert.equal(body.conversationCredited, before.length > 0)
      assert.deepEqual(body.followups, [])
      assert.ok(!JSON.stringify(body).includes('PLANTED-QUOTE'))
    }
  })
}

Deno.test('CUL-3456 — under a yes the suggestion goes, now and later, and the answer says notes were readable', opts, async () => {
  const both = [yes('ai_boundary'), yes('record_reading')]
  const { sent, body } = await ask(both, TAPPED, false, PLAIN, {}, { question: QUOTE, question_may_quote_notes: true })
  assert.equal(sent.length, 3)
  assert.equal(roles(sent[0])[2].content, QUOTE)
  assert.ok(String(roles(sent[0])[4].content).endsWith(QUOTE))
  assert.equal(body.notesReadable, true)
})

// An installed build sends no mark: the words are the owner's.
Deno.test('CUL-3456 — a turn or a question with no mark is accepted and kept', opts, async () => {
  for (const mark of [{}, { mayQuoteNotes: false }, { mayQuoteNotes: null }]) {
    const { sent, body } = await ask(NEVER, [{ role: 'user', content: 'How is her weight?', ...mark }, BEFORE[1]], false, PLAIN, {}, 'mayQuoteNotes' in mark ? { question_may_quote_notes: mark.mayQuoteNotes } : {})
    assert.equal(sent.length, 3)
    assert.equal(roles(sent[0])[0].content, 'How is her weight?')
    assert.equal(body.outcome, 'answer')
  }
})

Deno.test('CUL-3456 — a mark the server cannot read is a mark', opts, async () => {
  for (const mark of ['true', 1, {}]) {
    const { sent } = await ask(NEVER, [{ role: 'user', content: QUOTE, mayQuoteNotes: mark }, BEFORE[1]])
    assert.equal(sent.length, 3)
    assert.ok(sent.every((b) => !b.includes('PLANTED-QUOTE')))
    assert.deepEqual((await ask(NEVER, [], false, PLAIN, {}, { question: QUOTE, question_may_quote_notes: mark })).sent, [])
  }
})

// rls-privacy pass 1, blocking 1: the yes was read once, and up to five requests went out on it.
Deno.test('CUL-3456 — a no, or a failed read, while a question is being answered stops the next request', opts, async () => {
  const both = [yes('ai_boundary'), yes('record_reading')]
  for (const after of [[yes('ai_boundary'), yes('record_reading', { granted: false })], 'fails'] as (Row[] | 'fails')[]) {
    for (const last of [1, 2]) {
      let now: Row[] | 'fails' = both
      const { sent, body } = await ask(() => now, TAPPED, false, PLAIN, {}, { live_finding: true }, (n) => { if (n === last) now = after })
      assert.equal(sent.length, last)
      if (last === 1) assert.ok(!FIELDS.some((m) => sent[0].includes(m)))
      assert.equal(body.headline, 'I stopped partway through that.')
      assert.equal(body.safetyLead, SAFETY.text)
      assert.equal(body.substantive, false)
      assert.equal(body.conversationCredited, true)
    }
  }
})

Deno.test('CUL-3456 — a no between the first read of the yes and the first request sends nothing', opts, async () => {
  let reads = 0
  // The handler reads the AI yes, then the notes yes; the third read is the loop's own.
  const { sent, body } = await ask(() => (++reads > 2 ? [yes('ai_boundary')] : [yes('ai_boundary'), yes('record_reading')]))
  assert.deepEqual(sent, [])
  assert.equal(body.headline, 'I stopped partway through that.')
})

// rls-privacy pass 2, blocking 2: with notes off, a no to all AI reading was not asked about again.
Deno.test('CUL-3456 — with notes off, a no to AI at all stops the next request too', opts, async () => {
  let now = NEVER
  const { sent, body } = await ask(() => now, [], false, PLAIN, {}, {}, () => { now = [yes('ai_boundary', { granted: false })] })
  assert.equal(sent.length, 1)
  assert.equal(body.headline, 'I stopped partway through that.')
})

// rls-privacy pass 2, blocking 1: the stop dropped blood that a photo read had already found.
Deno.test('CUL-3456 — a stop still says what a read in hand says, and which entry it is', opts, async () => {
  const both = [yes('ai_boundary'), yes('record_reading')]
  // After request 1 only the recalled entry has been read; after request 2 the photo too.
  for (const after of [NEVER, 'fails'] as (Row[] | 'fails')[]) for (const last of [1, 2]) {
    let now: Row[] | 'fails' = both
    const { sent, body } = await ask(() => now, [], false, PLAIN, {}, {}, (n) => { if (n === last) now = after })
    assert.equal(sent.length, last)
    assert.equal(body.safetyLead, null)
    assert.match(String(body.readLine), /what looks like blood/)
    assert.equal(((body.provenance as Row).tapThrough as Row).kind, 'events')
  }
  // With notes off the line keeps its fixed caveat.
  let now = NEVER
  const { body } = await ask(() => now, [], false, PLAIN, {}, {}, (n) => { if (n === 2) now = [] })
  assert.match(String(body.readLine), /what looks like blood/)
  assert.ok(String(body.readLine).endsWith(WORDS_UNREAD_LINE))
})

type Ctx = Parameters<typeof withWarningsInHand>[2]
Deno.test('CUL-3456 — withWarningsInHand: every warning, dated, loudest first, and never what was not found', () => {
  const r = (over: Row) => ({ incidentType: 'vomit', status: 'completed', edited: false, flags: [], readText: 'Nothing to see.', tierWords: null, fields: {}, ...over })
  const photo = (id: string, over: Row | null) => ({ name: 'read_photo', result: { kind: 'read_photo', eventId: id, status: over ? 'cached' : 'unavailable', read: over && r(over) } })
  const recent = (...e: [string, Row][]) => ({ name: 'recent_events', result: { events: e.map(([id, over]) => ({ id, cachedRead: r(over) })) } })
  const NOW = { tierWords: 'Call your vet now' }
  const WORTH = { tierWords: 'Worth a call' }
  const BLOOD = { flags: ['blood'] }
  // 03:00Z on the 2nd is the evening of the 1st where the pet lives.
  const on = (id: string, day: string, conf = 'witnessed') => ({ id, type: 'vomit', occurredAt: `2026-12-${day}T03:00:00.000Z`, occurredAtConfidence: conf })
  const events = [on('a', '02'), on('b', '05'), on('c', '09', 'estimated')]
  const line = (captured: { name: string; result: unknown }[], over: Row = {}, unread = false) =>
    withWarningsInHand(buildDeflection('llm_unavailable', 'Biscuit'), captured, { events, reads: [], timezone: 'America/New_York', ...over } as unknown as Ctx, unread)

  // A softer, newer call never stands in for the louder one, whichever tool carried each.
  const both = 'Dec 1, 2026: Call your vet now. Logged with what looks like blood. Dec 4, 2026: Worth a call.'
  assert.equal(line([photo('a', { ...NOW, ...BLOOD }), photo('b', WORTH)]).readLine, both)
  assert.equal(line([recent(['b', WORTH], ['a', { ...NOW, ...BLOOD }])]).readLine, both)
  assert.equal(line([recent(['a', { ...NOW, ...BLOOD }]), photo('b', WORTH)]).readLine, both)
  assert.deepEqual(line([photo('b', WORTH), photo('a', NOW)]).provenance?.tapThrough, { kind: 'events', eventIds: ['a', 'b'] })
  // Blood with no call is kept beside a call.
  assert.equal(line([photo('b', WORTH), photo('c', BLOOD)]).readLine, 'Dec 4, 2026: Worth a call. Around Dec 8, 2026: Logged with what looks like blood.')
  // A call over a photo nothing read says the call and nothing about the photo.
  assert.equal(line([recent(['a', { ...NOW, status: 'failed' }])]).readLine, 'Dec 1, 2026: Call your vet now.')
  // The fresh read failed: what is stored still stands, and a recall already in hand too.
  const stored = { eventId: 'a', incidentType: 'vomit', status: 'completed', dismissedAt: null, tierWords: 'Call your vet now', bloodPresent: 'fresh_red' }
  assert.equal(line([photo('a', null)], { reads: [stored] }).readLine, 'Dec 1, 2026: Call your vet now. Logged with what looks like blood.')
  assert.equal(line([recent(['a', NOW]), photo('a', null)]).readLine, 'Dec 1, 2026: Call your vet now.')
  // Two tools on one entry say it once.
  assert.equal(line([recent(['a', NOW]), photo('a', NOW)]).readLine, 'Dec 1, 2026: Call your vet now.')
  assert.equal(line([photo('a', NOW)], { timezone: null }).readLine, 'One entry: Call your vet now.')
  assert.ok(String(line([photo('a', NOW)], {}, true).readLine).endsWith(WORDS_UNREAD_LINE))
  // No warning in hand: nothing is added, so nothing can reassure.
  for (const quiet of [[photo('a', {})], [recent(['a', {}])], [photo('a', null)], [{ name: 'count_events', result: { count: 2 } }], []]) assert.equal(line(quiet).readLine, null)
})
