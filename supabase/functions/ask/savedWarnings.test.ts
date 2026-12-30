// CUL-3527 (with CUL-3521 and CUL-3522): Ask reads the saved warnings once and judges them once.
// Run with: deno test --allow-read=supabase/functions supabase/functions/ask/savedWarnings.test.ts
//
// ONE TABLE THROUGH EVERY READER. Each row is a saved `ai_signals.findings` value. It goes through the
// safety line, what the model is handed, the declines that answer before a record read, and the real
// handler over a stubbed network. A rule one reader misses shows up as two readers disagreeing.

import * as assert from 'node:assert/strict'
import { handler, mapEngineFindings, refusedRowsAnswer } from './index.ts'
import { buildDeflection, dispatchTool, GENERIC_SAFETY_LEAD, INSIGHT_TYPES, leadingSafetyText, type AskDataContext } from './answer.ts'
import { FLOOR_ASK } from '../../../lib/incidentAskWords.ts'
import type { Finding } from '../generate-signal/detection.ts'
import { templateStoodDown, type StoodDownMarker } from '../generate-signal/standDown.ts'
import { RECORD_READING_COPY_VERSION } from '../summarize-record/gate.ts'

type Row = Record<string, unknown>
const HOUR = 3_600_000
const START = Date.UTC(2026, 11, 29, 12)
const NAME = 'Luna'
const UID = '11111111-1111-4111-8111-111111111111'
const PET = '33333333-3333-4333-8333-333333333333'
const EVENT = '44444444-4444-4444-8444-444444444444'

const card = (text: unknown, finding: Row) => ({ rank: 1, text, finding })
const safety = (type: string, text: string, over: Row = {}) => card(text, { type, priorityClass: 'safety', ...over })
const without = (c: { text: unknown; finding: Row }, ...keys: string[]) => card(c.text, Object.fromEntries(Object.entries(c.finding).filter(([k]) => !keys.includes(k))))

const SOFT_LOW = `${NAME} has eaten less than usual today — worth keeping an eye on, and a word with your vet if it carries on.`
const FIRMED = `${NAME} has eaten less than usual today, and hasn't eaten most of any meal you rated in the last 24 hours — ${FLOOR_ASK.inline}.`
/** Luna's "eating less" card, her last good meal `hours` before START. */
const unfed = (hours: number, over: Row = {}) => safety('intake_decline', SOFT_LOW, {
  trigger: 'consecutive_low', species: 'cat', daysBelowBaseline: 1, noGoodMeal24h: false, lastGoodMealIso: new Date(START - hours * HOUR).toISOString(), ...over,
})
const NOW_WORDS = `The read of ${NAME}'s stool on December 28 says to call your vet now.`
const TODAY = safety('incident_red_flag', `The read of ${NAME}'s vomit on December 28 says to ${FLOOR_ASK.inline}.`, { tier: 'call_today' })
const NOW_CARD = safety('incident_red_flag', NOW_WORDS, { tier: 'call_now' })
const SOFT = safety('symptom_worsening', `${NAME} has had loose stool on 5 of the last 7 days — worth a word with your vet.`, { tier: 'soft' })
const booked = (on: unknown, over: Row = {}) => safety('symptom_chronicity', `${NAME} has vomited most weeks since August.`, {
  tier: 'standard', careState: { state: 'visit_booked', bookedVisit: { on, appointmentId: 'a', passed: false } }, ...over,
})
const EATS = card(`${NAME} eats salmon most.`, { type: 'reflection', priorityClass: 'insight' })
const DOWN = card(templateStoodDown({ symptomType: 'vomit', tier: 'standard', recencyDays: 14 } as StoodDownMarker, NAME), { type: 'stood_down', priorityClass: 'insight' })
const GENERIC = GENERIC_SAFETY_LEAD.replace('{pet}', NAME)

/** What a row must say. `lead` null is a list with no warning in it; `unread` is a list Ask could not read. */
interface Case { name: string; findings: unknown; lead: string | null; types: string[]; unread?: true; error?: true; atHours?: number }
const TABLE: Case[] = [
  // ── good: to the letter, as before ──
  { name: 'nothing saved', findings: [], lead: null, types: [] },
  { name: 'an insight alone', findings: [EATS], lead: null, types: ['reflection'] },
  { name: 'a stood-down line alone', findings: [DOWN], lead: null, types: [] },
  { name: 'a soft warning', findings: [EATS, SOFT], lead: SOFT.text as string, types: ['symptom_worsening', 'reflection'] },
  { name: 'a call today', findings: [TODAY, SOFT], lead: TODAY.text as string, types: ['incident_red_flag', 'symptom_worsening'] },
  { name: 'a call now under a call today', findings: [TODAY, NOW_CARD], lead: NOW_WORDS, types: ['incident_red_flag', 'incident_red_flag'] },
  { name: 'a real booking stays quiet, under a raised card', findings: [booked('2027-01-04'), SOFT], lead: SOFT.text as string, types: ['symptom_worsening', 'symptom_chronicity'] },
  { name: 'a burden card that asks for a visit', findings: [safety('symptom_burden', 'Worth booking a vet visit soon.', { tier: 'soon' })], lead: 'Worth booking a vet visit soon.', types: ['symptom_burden'] },
  // ── the clock ──
  { name: 'a cat at 20 hours', findings: [unfed(20)], lead: SOFT_LOW, types: ['intake_decline'] },
  { name: 'the same cat 4 hours later', findings: [unfed(20)], atHours: 4, lead: FIRMED, types: ['intake_decline'] },
  // ── damaged: CUL-3521's list ──
  { name: 'now said only in the words, after a call today', findings: [TODAY, without(NOW_CARD, 'tier')], lead: NOW_WORDS, types: ['incident_red_flag', 'incident_red_flag'] },
  { name: 'now said in the words over a tier that says today', findings: [safety('incident_red_flag', NOW_WORDS, { tier: 'call_today' }), TODAY], lead: NOW_WORDS, types: ['incident_red_flag', 'incident_red_flag'] },
  { name: 'no type, a wordless card whose tier is now', findings: [SOFT, card('', { priorityClass: 'safety', tier: 'call_now' })], lead: `${GENERIC} Call your vet now.`, types: ['safety_flag', 'symptom_worsening'] },
  { name: 'no type, soft words, a tier that is today', findings: [SOFT, card(`${NAME}: a word with your vet.`, { priorityClass: 'safety', tier: 'today' })], lead: `${NAME}: a word with your vet. ${FLOOR_ASK.imperative}`, types: ['safety_flag', 'symptom_worsening'] },
  ...['0000-01-01', '0099-12-31', '2026-02-30', 7].map((on): Case => ({ name: `a booking on ${on} quiets nothing`, findings: [booked('2027-01-04', { careState: { state: 'with_vet' } }), booked(on)], lead: booked(on).text as string, types: ['symptom_chronicity', 'symptom_chronicity'] })),
  { name: 'neither type nor class, words that call', findings: [SOFT, card(NOW_WORDS, {})], lead: NOW_WORDS, types: ['safety_flag', 'symptom_worsening'] },
  { name: 'neither type nor class, softer words about a vet', findings: [EATS, card(`${NAME}: a word with your vet.`, {})], lead: `${NAME}: a word with your vet.`, types: ['safety_flag', 'reflection'] },
  { name: 'neither type nor class, words that may be no warning', findings: [card(`${NAME} eats salmon most.`, {})], lead: GENERIC, types: ['safety_flag'] },
  { name: 'a safety card with no type', findings: [card(SOFT.text, { priorityClass: 'safety' }), EATS], lead: SOFT.text as string, types: ['safety_flag', 'reflection'] },
  // ── damaged: the same class, one step out ──
  { name: 'an entry with nothing in it', findings: [null, SOFT], lead: SOFT.text as string, types: ['symptom_worsening', 'safety_flag'] },
  { name: 'only an entry with nothing in it', findings: [7], lead: GENERIC, types: ['safety_flag'] },
  { name: 'an intake card with no type, past its 24 hours', findings: [without(unfed(25), 'type')], lead: FIRMED, types: ['intake_decline'] },
  { name: 'an intake card with no type and no class', findings: [without(unfed(25), 'type', 'priorityClass')], lead: FIRMED, types: ['intake_decline'] },
  { name: 'an intake card with no type and no trigger', findings: [without(unfed(25), 'type', 'trigger')], lead: `${SOFT_LOW} ${NAME} hasn't eaten most of any meal you rated in the last 24 hours, so ${FLOOR_ASK.inline}.`, types: ['intake_decline'] },
  { name: 'a photo flag with no type and no tier', findings: [SOFT, card(`${NAME}: worth a look.`, { priorityClass: 'safety', incidentType: 'vomit', flags: ['blood'] })], lead: `${NAME}: worth a look. ${FLOOR_ASK.imperative}`, types: ['incident_red_flag', 'symptom_worsening'] },
  { name: 'a warning saved as an insight', findings: [card(SOFT_LOW, { ...unfed(25).finding, priorityClass: 'insight' })], lead: FIRMED, types: ['intake_decline'] },
  { name: 'an insight whose words call', findings: [card(NOW_WORDS, { type: 'reflection', priorityClass: 'insight' })], lead: NOW_WORDS, types: ['reflection'] },
  { name: 'a stood-down line saved as a warning', findings: [card(DOWN.text, { type: 'stood_down', priorityClass: 'safety' })], lead: GENERIC, types: ['safety_flag'] },
  { name: 'a stood-down line with no class', findings: [card(DOWN.text, { type: 'stood_down' })], lead: GENERIC, types: ['safety_flag'] },
  // Adversarial pass 1.
  { name: 'an intake card under a garbled name, saved as an insight', findings: [card(SOFT_LOW, { ...unfed(30).finding, type: 'intake', priorityClass: 'insight' })], lead: FIRMED, types: ['intake_decline'] },
  { name: 'an unnamed call now beside a cat who has not eaten', findings: [unfed(30), card(NOW_WORDS, { priorityClass: 'safety' })], lead: NOW_WORDS, types: ['safety_flag', 'intake_decline'] },
  { name: 'a last good meal in the future', findings: [unfed(-24 * 365)], lead: FIRMED, types: ['intake_decline'] },
  { name: 'a last good meal a minute ahead, by skew', findings: [unfed(-1 / 60)], lead: SOFT_LOW, types: ['intake_decline'] },
  { name: 'a wordless photo flag whose tier cannot be read', findings: [TODAY, safety('incident_red_flag', '', { tier: 'CALL_NOW' })], lead: `${GENERIC} Call your vet now.`, types: ['incident_red_flag', 'incident_red_flag'] },
  { name: 'a tier that cannot be read over words that say today', findings: [safety('incident_red_flag', TODAY.text as string, { tier: 'x' })], lead: TODAY.text as string, types: ['incident_red_flag'] },
  // Adversarial pass 2.
  { name: 'a real warning renamed as a stood-down line', findings: [card('Worth booking a vet visit.', { type: 'stood_down', priorityClass: 'safety', tier: 'firm' })], lead: 'Worth booking a vet visit.', types: ['safety_flag'] },
  { name: 'a burden card under a garbled name, saved as an insight', findings: [EATS, card('Worth booking a vet visit soon.', { type: 'zzz', priorityClass: 'insight', tier: 'soon' })], lead: 'Worth booking a vet visit soon.', types: ['zzz', 'reflection'] },
  { name: 'a warning with no type, saved as an insight', findings: [card('Worth booking a vet visit soon.', { priorityClass: 'insight' })], lead: 'Worth booking a vet visit soon.', types: ['safety_flag'] },
  { name: 'a wordless warning beside words that may be no warning', findings: [safety('intake_decline', '', { trigger: 'consecutive_low', species: 'dog' }), card('A vet visit is booked for Jan 4.', {})], lead: GENERIC, types: ['intake_decline', 'safety_flag'] },
  { name: 'an insight whose tier is now', findings: [card('Eats salmon most.', { type: 'reflection', priorityClass: 'insight', tier: 'call_now' })], lead: `${GENERIC} Call your vet now.`, types: ['reflection'] },
  { name: 'a stood-down line that also calls', findings: [card(`${DOWN.text} Or ${FLOOR_ASK.inline}.`, { type: 'stood_down', priorityClass: 'safety' })], lead: `${DOWN.text} Or ${FLOOR_ASK.inline}.`, types: ['safety_flag'] },
  { name: 'a burden card with no class keeps its words', findings: [card(`${NAME} has vomited 4 times.`, { type: 'symptom_burden', tier: 'soon' })], lead: `${NAME} has vomited 4 times.`, types: ['symptom_burden'] },
  { name: 'a named warning that mentions an all-clear keeps its words', findings: [safety('symptom_chronicity', "A quiet week isn't an all-clear. Worth booking a vet visit.", { tier: 'firm' })], lead: "A quiet week isn't an all-clear. Worth booking a vet visit.", types: ['symptom_chronicity'] },
  { name: 'two unnamed cards, one of them classed', findings: [card(`${NAME}: ask a vet.`, {}), card(`${NAME}: a word with your vet.`, { priorityClass: 'safety' })], lead: `${NAME}: a word with your vet.`, types: ['safety_flag', 'safety_flag'] },
  { name: 'a burden card with no tier', findings: [SOFT, safety('symptom_burden', `${NAME} has vomited 4 times.`)], lead: `${NAME} has vomited 4 times. ${FLOOR_ASK.imperative}`, types: ['symptom_burden', 'symptom_worsening'] },
  { name: 'a care state over words that call', findings: [SOFT, safety('symptom_chronicity', `${NAME}: ${FLOOR_ASK.inline}.`, { careState: { state: 'with_vet' } })], lead: `${NAME}: ${FLOOR_ASK.inline}.`, types: ['symptom_chronicity', 'symptom_worsening'] },
  // ── not read ──
  { name: 'the read fails', findings: [NOW_CARD], error: true, unread: true, lead: null, types: [] },
  { name: 'the saved value is not a list', findings: 'x', unread: true, lead: null, types: [] },
  { name: 'the saved value is null', findings: null, unread: true, lead: null, types: [] },
]

Deno.test('CUL-3527 — the insight names are the engine’s own, held by its types', () => {
  // A new insight type in the engine fails the type check here until it is listed.
  const ENGINE: Record<Extract<Finding, { priorityClass: 'insight' }>['type'], true> = {
    food_symptom_correlation: true, reflection: true, weight_recheck: true, postprandial_timing: true, empty_stomach_timing: true,
    timing_story: true, trial_response: true, gap_shortening: true, timeofday_clustering: true,
  }
  assert.deepEqual([...INSIGHT_TYPES].sort(), [...Object.keys(ENGINE), 'stood_down'].sort())
})

Deno.test('CUL-3527 — no field handed to the model is softer than the sentence beside it', () => {
  const first = (...findings: unknown[]) => {
    const raw = mapEngineFindings([{ findings }])
    return (dispatchTool('engine_findings', {}, { engineFindingsRaw: raw, petName: NAME, nowMs: START } as AskDataContext).result as ReturnType<typeof handed>).findings[0].payload
  }
  assert.equal(first(safety('incident_red_flag', NOW_WORDS, { tier: 'call_today' })).tier, 'call_now')
  assert.equal(first(safety('symptom_burden', 'Worth a look.', { tier: 'x' })).tier, 'today')
  assert.equal(first(safety('symptom_worsening', `${NAME}: ${FLOOR_ASK.inline}.`, { tier: 'soft' })).tier, 'call_today')
  assert.equal(first(SOFT).tier, 'soft')
  assert.equal(first(unfed(-9999)).lastGoodMealIso, null)
  // A good card keeps every field as saved, and gains none.
  assert.equal(first(TODAY).tier, 'call_today')
  assert.equal('tier' in first(without(TODAY, 'tier')), false)
  assert.equal('tier' in first(unfed(30)), false)
})

interface Run { sent: string[]; body: Row; rpcs: string[]; selects: string[] }
type Said = { name: string; input: Row }
const ANSWER: Said = { name: 'provide_answer', input: { headline: `${NAME} had an entry logged.`, detail: 'PLANTED-MODEL-WORDS', followups: ['PLANTED-CHIP about it?'] } }

/** The real handler over a stubbed network. The clock is START, moved on by `writesFor` hours once the
 *  model's last request is in: the time it spends writing. */
async function ask(row: Pick<Case, 'findings' | 'error'>, opts: { writesFor?: number; open?: Said[]; say?: Said; asked?: Row; bloody?: boolean; breaks?: 'trial' | 'key' } = {}): Promise<Run> {
  const run: Run = { sent: [], body: {}, rpcs: [], selects: [] }
  const script = [opts.open ?? [{ name: 'engine_findings', input: {} }], [opts.say ?? ANSWER]]
  let clock = START
  const yes = (scope: string) => ({ user_id: UID, scope, granted: true, copy_version: RECORD_READING_COPY_VERSION })
  const tables: Record<string, Row[]> = {
    pets: [{ name: NAME, species: 'cat' }],
    ai_consent: [yes('ai_boundary'), yes('record_reading')],
    app_config: [{ key: 'ask_enabled', value: { enabled: false, allowlist: [UID] } }],
    ai_signals: [{ findings: row.findings }],
    events: [{ id: EVENT, event_type: 'vomit', occurred_at: new Date(START - 5 * HOUR).toISOString(), occurred_at_confidence: 'witnessed', event_attachments: [{ id: 'a' }] }],
    event_ai_analysis: opts.bloody ? [{ event_id: EVENT, incident_type: 'vomit', status: 'completed', blood_present: 'fresh_red', recommendation: 'worth_a_call' }] : [],
  }
  const real = { fetch: globalThis.fetch, env: Deno.env.get, warn: console.warn, error: console.error, now: Date.now }
  const env: Record<string, string> = { SUPABASE_URL: 'http://db.test', SUPABASE_ANON_KEY: 'anon', SUPABASE_SERVICE_ROLE_KEY: 'service', ANTHROPIC_API_KEY: opts.breaks === 'key' ? '' : 'key' }
  Deno.env.get = (k: string) => env[k]
  Date.now = () => clock
  console.warn = console.error = () => {}
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(input instanceof Request ? input.url : String(input))
    if (url.hostname === 'api.anthropic.com') {
      const n = run.sent.push(String(init?.body))
      if (n === script.length) clock += (opts.writesFor ?? 0) * HOUR
      return Response.json({ content: script[n - 1].map((t, i) => ({ type: 'tool_use', id: `t${n}${i}`, ...t })), stop_reason: 'tool_use' })
    }
    if (url.pathname.startsWith('/auth/')) return Response.json({ id: UID, aud: 'authenticated', role: 'authenticated' })
    if (url.pathname.includes('/rpc/')) { run.rpcs.push(String(init?.body)); return Response.json([{ day_count: 1, month_count: 1 }]) }
    const table = url.pathname.split('/').pop()!
    run.selects.push(table)
    if (table === 'diet_trials' && opts.breaks === 'trial') return Response.json({ message: 'unreachable' }, { status: 500 })
    if (table === 'ai_signals' && row.error) return Response.json({ message: 'unreachable' }, { status: 500 })
    let rows = tables[table] ?? []
    const type = url.searchParams.get('event_type')
    if (type) rows = rows.filter((r) => `eq.${r.event_type}` === type)
    const scope = url.searchParams.get('scope')
    if (scope?.startsWith('eq.')) rows = rows.filter((r) => r.scope === scope.slice(3))
    if ((new Headers(init?.headers).get('Accept') ?? '').includes('vnd.pgrst.object')) {
      return rows.length ? Response.json(rows[0]) : Response.json({ code: 'PGRST116', details: 'The result contains 0 rows', message: 'none' }, { status: 406 })
    }
    return Response.json(rows, { headers: { 'content-range': rows.length ? `0-${rows.length - 1}/${rows.length}` : '*/0' } })
  }) as typeof fetch
  try {
    const res = await handler(new Request('http://localhost/ask', {
      method: 'POST', headers: { Authorization: 'Bearer t', 'Content-Type': 'application/json' },
      body: JSON.stringify({ pet_id: PET, question: 'How is she?', timezone: 'UTC', ...opts.asked }),
    }))
    run.body = await res.json()
    return run
  } finally {
    Object.assign(globalThis, { fetch: real.fetch })
    Deno.env.get = real.env
    Date.now = real.now
    console.warn = real.warn
    console.error = real.error
  }
}
const noTimers = { sanitizeOps: false, sanitizeResources: false } // the supabase client keeps a timer
const credits = (r: Run) => r.rpcs.filter((b) => b.includes('ask_conversation')).length
/** The findings the model was handed, read off the request that carried them. */
const handed = (r: Run) => {
  const { messages } = JSON.parse(r.sent[1]) as { messages: { content: { content: string }[] }[] }
  return JSON.parse(messages.at(-1)!.content[0].content) as { hasFindings: boolean; findings: { type: string; priorityClass: string; payload: Row }[] }
}

for (const row of TABLE) {
  Deno.test(`CUL-3527 — ${row.name}: every reader says the same`, noTimers, async () => {
    const at = START + (row.atHours ?? 0) * HOUR
    const raw = mapEngineFindings(row.error ? null : [{ findings: row.findings }])
    assert.equal(raw === null, row.unread === true)
    // 1. The safety line.
    assert.equal(leadingSafetyText(raw, NAME, at), row.lead)
    // 2. What the model is handed.
    const call = dispatchTool('engine_findings', {}, { engineFindingsRaw: raw, petName: NAME, nowMs: at } as AskDataContext)
    assert.equal(call.ok, !row.unread)
    if (!row.unread) {
      const { findings, hasFindings } = call.result as ReturnType<typeof handed>
      assert.deepEqual(findings.map((f) => f.type), row.types)
      assert.equal(hasFindings, row.types.length > 0)
      if (row.lead !== null) {
        assert.equal(findings[0].priorityClass, 'safety')
        assert.equal(findings[0].payload.text, row.lead)
      }
      for (const f of findings.filter((x) => x.priorityClass === 'safety')) if ('priorityClass' in f.payload) assert.equal(f.payload.priorityClass, 'safety')
    }
    if (row.atHours) return // the handler's clock is driven below
    // 3. A decline sent before the record is read, and 4. the whole question.
    const declined = await ask(row, { asked: { refused_rows: true } })
    assert.equal(declined.body.safetyLead, row.lead)
    assert.equal(declined.body.headline, buildDeflection('refused_rows', NAME).headline)
    const whole = await ask(row)
    assert.equal(whole.body.safetyLead, row.lead)
    assert.equal(whole.selects.filter((t) => t === 'ai_signals').length, 1)
    if (row.unread) {
      assert.deepEqual(whole.sent, [])
      assert.equal(whole.body.headline, buildDeflection('llm_unavailable', NAME).headline)
      assert.equal(whole.body.substantive, false)
      assert.equal(credits(whole), 0)
    } else {
      assert.deepEqual(handed(whole).findings.map((f) => f.type), row.types)
      assert.equal(whole.body.detail, 'PLANTED-MODEL-WORDS')
      assert.equal(credits(whole), 1)
    }
  })
}

Deno.test('CUL-3521 — a care state that did not hold is never told to the model, and one that held is', () => {
  const state = (c: { text: unknown; finding: Row }) => {
    const raw = mapEngineFindings([{ findings: [c] }])
    const r = dispatchTool('engine_findings', {}, { engineFindingsRaw: raw, petName: NAME, nowMs: START } as AskDataContext).result as ReturnType<typeof handed>
    return r.findings[0].payload.careState
  }
  const visit = { state: 'visit_booked', bookedVisit: { on: '2027-01-04', appointmentId: 'a', passed: false } }
  for (const s of ['raised', 'raised_again', 'with_vet', 'recheck_booked']) assert.deepEqual(state(booked('x', { careState: { state: s } })), { state: s })
  assert.deepEqual(state(booked('2027-01-04')), { state: 'visit_booked' })
  // The weight card says a booking and keeps its ask, as the engine writes it.
  assert.deepEqual(state(safety('weight_loss', 'Worth raising with your vet.', { careState: visit })), { state: 'visit_booked' })
  assert.equal(state(safety('weight_loss', 'Worth raising with your vet.', { careState: { state: 'visit_booked' } })), null)
  assert.equal(state(booked('0099-01-04')), null)
  assert.equal(state(booked('2027-01-04', { careState: { state: 'fine' } })), null)
  assert.equal(state(unfed(1, { careState: { state: 'with_vet' } })), null)
  assert.equal(state(safety('symptom_worsening', 'Coming more often.', { careState: visit })), null)
  assert.equal(state(safety('symptom_chronicity', `${NAME}: ${FLOOR_ASK.inline}.`, { careState: visit })), null)
})

Deno.test('CUL-3527 — a warning that changes while the model writes: its words go, and the credit is not spent', noTimers, async () => {
  const before = await ask({ findings: [unfed(20)] }, { writesFor: 3.9 })
  assert.equal(before.body.safetyLead, SOFT_LOW)
  assert.equal(before.body.detail, 'PLANTED-MODEL-WORDS')
  assert.equal(credits(before), 1)

  const over = await ask({ findings: [unfed(20)] }, { writesFor: 4 })
  assert.equal(handed(over).findings[0].payload.text, SOFT_LOW) // what it wrote under
  assert.equal(over.body.safetyLead, FIRMED)
  assert.doesNotMatch(JSON.stringify(over.body), /PLANTED/)
  assert.equal(over.body.headline, buildDeflection('llm_unavailable', NAME).headline)
  assert.equal(over.body.substantive, false)
  assert.equal(over.body.conversationCredited, false)
  assert.equal(credits(over), 0)

  // The line can stand still while a warning under it does not.
  const under = await ask({ findings: [NOW_CARD, unfed(20)] }, { writesFor: 4 })
  assert.equal(under.body.safetyLead, NOW_WORDS)
  assert.doesNotMatch(JSON.stringify(under.body), /PLANTED/)
  // A dog's card has no 24 hours to run out.
  assert.equal((await ask({ findings: [unfed(20, { species: 'dog' })] }, { writesFor: 40 })).body.detail, 'PLANTED-MODEL-WORDS')
})

Deno.test('CUL-3527 — the swap covers a clarifying question, and leaves a decline in the app’s own words alone', noTimers, async () => {
  const asks: Said = { name: 'decline', input: { reason: 'ambiguous', clarifier: 'Did you mean PLANTED, or her meals?' } }
  assert.match(String((await ask({ findings: [unfed(20)] }, { say: asks })).body.detail), /PLANTED/)
  const over = await ask({ findings: [unfed(20)] }, { say: asks, writesFor: 4 })
  assert.doesNotMatch(JSON.stringify(over.body), /PLANTED/)
  assert.equal(over.body.safetyLead, FIRMED)
  // The app's own question is not the model's, so it stands.
  const ours = await ask({ findings: [unfed(20)] }, { say: { name: 'decline', input: { reason: 'ambiguous' } }, writesFor: 4 })
  assert.equal(ours.body.detail, buildDeflection('ambiguous', NAME).detail)
  assert.equal(ours.body.safetyLead, FIRMED)
  const own = await ask({ findings: [unfed(20)] }, { say: { name: 'decline', input: { reason: 'clinical_judgment' } }, writesFor: 4 })
  assert.equal(own.body.headline, buildDeflection('clinical_judgment', NAME).headline)
  assert.equal(own.body.safetyLead, FIRMED)
})

Deno.test('CUL-3527 — the swap keeps every photo warning the question had in hand', noTimers, async () => {
  for (const open of [{ name: 'read_photo', input: { event_id: EVENT } }, { name: 'recall_event', input: { event_id: EVENT } }]) {
    const over = await ask({ findings: [unfed(20)] }, { open: [open], writesFor: 4, bloody: true })
    assert.equal(over.body.safetyLead, FIRMED)
    assert.doesNotMatch(JSON.stringify(over.body), /PLANTED/)
    assert.match(String(over.body.readLine), /what looks like blood/, open.name)
    assert.deepEqual((over.body.provenance as Row).tapThrough, { kind: 'events', eventIds: [EVENT] })
  }
})

Deno.test('CUL-3527 — a reply sent because something else failed still leads with the live warning', noTimers, async () => {
  for (const breaks of ['trial', 'key'] as const) {
    const { body, sent } = await ask({ findings: [NOW_CARD] }, { breaks })
    assert.deepEqual(sent, [])
    assert.equal(body.outcome, 'llm_unavailable')
    assert.equal(body.safetyLead, NOW_WORDS, breaks)
  }
})

Deno.test('CUL-3522 — a read that throws is a read that failed, on the paths that answer before the record', async () => {
  const warn = console.warn
  console.warn = () => {}
  try {
    const client = { from: () => { throw new Error('network') } } as unknown as Parameters<typeof refusedRowsAnswer>[0]
    const body = await refusedRowsAnswer(client, PET, NAME, false)
    assert.equal(body.safetyLead, null)
    // Nothing in the reply can stand in for a look at the warnings.
    assert.doesNotMatch(`${body.headline} ${body.detail}`, /flag|warning|\bno\b|\d/i)
  } finally { console.warn = warn }
})

Deno.test('CUL-3527 wiring — one select of the saved warnings, and one judge of them', async () => {
  const { blankComments } = await import('../_shared/sourceScan.testutil.ts')
  const src = async (f: string) => blankComments(await Deno.readTextFile(new URL(`./${f}`, import.meta.url)))
  const [index, answer, tools] = [await src('index.ts'), await src('answer.ts'), await src('tools.ts')]
  assert.equal([index, answer, tools].join('\n').split("from('ai_signals')").length - 1, 1)
  assert.equal(answer.split('safetyCardsAt(').length - 1, 3) // its definition and its two readers
  assert.doesNotMatch(tools, /with_vet|visit_booked|recheck_booked/)
})
