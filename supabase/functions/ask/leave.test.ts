// CUL-3623, CUL-3624 and CUL-3627: a call the model made is never lost with the words that made it. Run with:
// deno test --allow-read=supabase/functions supabase/functions/ask/leave.test.ts
//
// ONE WAY OUT. Every reply leaves `finalizeAnswer` and the decline branch through `leave` (index.ts), which hears
// whatever the model wrote and the owner will not read. `EXITS` names every way out and drives each one; the
// source is counted against it, so an exit added without a row here fails, and so does one that goes round `leave`.

import * as assert from 'node:assert/strict'
import type { AskAnswerBody, AskDataContext } from './answer.ts'
import { callInDropped, missingFrom } from './illness.ts'
import { runAskLoop, withSafetyLead } from './index.ts'
import { JUDGE_MODEL, type JudgedCall, URGENCY_MODEL } from './judge.ts'

const NOW = 'Call your vet now.'
type Turn = [string, Record<string, unknown>]
interface World { photo?: boolean; read?: JudgedCall | null; words?: boolean; cut?: boolean; visit?: boolean }

async function run(turns: Turn[], w: World = {}): Promise<{ body: AskAnswerBody; sent: string[] }> {
  const ctx = {
    nowMs: Date.now(), petName: 'Biscuit', species: 'dog', timezone: 'UTC', trialStartMs: null, trial: null, meals: [], weights: [], regimens: [], doses: [], arrangements: [], freeFedFoodIds: new Set<string>(), engineFindingsRaw: [], wordsAllowed: w.words !== false,
    events: [{ id: 'a', type: 'vomit', occurredAt: '2026-12-01T17:00:00.000Z', occurredAtConfidence: 'witnessed', occurredAtEarliest: null, occurredAtLatest: null, note: null, hasPhoto: true, deletedAt: null }],
    reads: [{ eventId: 'a', incidentType: 'vomit', status: 'completed', bloodPresent: 'none_visible', foreignMaterialPresent: 'no', recommendation: 'monitor', tierWords: 'Keep an eye out', readText: null }],
  } as unknown as AskDataContext
  const left = [...turns]
  const sent: string[] = []
  const real = { fetch: globalThis.fetch, warn: console.warn }
  console.warn = () => {}
  globalThis.fetch = ((_: unknown, init?: RequestInit) => {
    const asked = JSON.parse(String(init?.body))
    const says = (json: unknown) => Promise.resolve(Response.json({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(json) }] }))
    if (asked.model === URGENCY_MODEL) return sent.push('larger'), says({ call: 'not_now' })
    if (asked.model === JUDGE_MODEL) {
      sent.push(asked.messages[0].content)
      if (w.read === null) return Promise.resolve(Response.json({}, { status: 500 }))
      const { texts } = JSON.parse(/<reply>\n([\s\S]*)\n<\/reply>/.exec(asked.messages[0].content)![1]) as { texts: { text: number; words: string }[] }
      return says({ texts: texts.map((t) => ({ text: t.text, problem: /backed up/.test(t.words) ? 'names' : 'none' })), call: w.read ?? 'none' })
    }
    const [name, input] = left.shift()!
    return Promise.resolve(Response.json({ stop_reason: w.cut && left.length === 0 ? 'max_tokens' : 'tool_use', content: [{ type: 'tool_use', id: 't', name, input }] }))
  }) as typeof fetch
  // deno-lint-ignore no-explicit-any
  const query: any = new Proxy({}, { get: (_, k) => (k === 'then' ? (r: (v: unknown) => void) => r({ data: [], error: null }) : () => query) })
  try {
    const loop = await runAskLoop({ from: () => query } as unknown as Parameters<typeof runAskLoop>[0], ctx, 'How is he?', [], false, 'key', 'writer', { on: w.visit === true, petId: w.visit ? 'pet' : '' }, () => Promise.resolve(true))
    return { body: withSafetyLead(loop, ctx), sent }
  } finally { globalThis.fetch = real.fetch; console.warn = real.warn }
}

const recall: Turn = ['recall_event', { event_id: 'a' }]
const look: Turn = ['read_photo', { event_id: 'a' }]
const answer = (headline: string, detail = ''): Turn => ['provide_answer', { headline, detail }]
const decline = (reason: string, clarifier: string): Turn => ['decline', { reason, clarifier }]
const drive = (call: string, t: Turn[], w: World = {}) => ({ call, t, w })

/** Every way out, by the function that holds it, with a reply whose words it drops, trims or replaces. */
const EXITS: { in: 'finalizeAnswer' | 'decline'; name: string; loses?: (call: string) => ReturnType<typeof drive>[]; ruledOut?: true }[] = [
  { in: 'finalizeAnswer', name: 'general answers off', loses: (c) => [drive(c, [answer(c, 'He is a dog.')]), drive(c, [answer('He is a dog.', c)])] },
  { in: 'finalizeAnswer', name: 'refused, or cut off on a number', loses: (c) => [
    drive(c, [recall, answer('It is pancreatitis.', c)]), drive(c, [recall, answer('It is pancreatitis.', c)], { read: null }), drive(c, [recall, answer('He is backed up.', c)]), drive(c, [recall, answer(c, 'He vomited on Dec 1')], { cut: true }),
  ] },
  // An earlier ruling drops all of the model's words beside a visit (CUL-3032).
  { in: 'finalizeAnswer', name: 'beside a vet visit', ruledOut: true },
  { in: 'finalizeAnswer', name: 'shown, with something screened out', loses: (c) => [
    drive(c, [recall, look, answer(`The photo looks bad. ${c}`, 'He vomited on Dec 1.')]), drive(c, [recall, look, answer('He vomited on Dec 1.', `The photo looks bad. ${c}`)], { read: null }), drive(c, [recall, look, answer(`The photo looks bad. ${c}`, 'He vomited on Dec 1.')], { words: false }),
    // A field no screen knows of.
    drive(c, [recall, ['provide_answer', { headline: 'He vomited on Dec 1.', detail: '', note_to_owner: c }]]),
  ] },
  { in: 'decline', name: 'the one way out of a decline', loses: (c) => [
    ...['clinical_judgment', 'reassurance_fishing', 'general', 'bulk_export', 'unsupported', 'not_a_reason'].map((r) => drive(c, [recall, decline(r, `${c} Which day did you mean?`)])),
    drive(c, [decline('general', c)]), drive(c, [recall, decline('ambiguous', `It is gastritis. ${c} Which day?`)]), drive(c, [recall, decline('ambiguous', `${c} Do you mean Dec 1`)], { cut: true }), drive(c, [['decline', { reason: c }]]),
  ] },
]

const CALLS = ['Call your vet now.', 'Get him to a vet right away.', 'Lilies are very toxic to cats. Call your vet now.', 'Drive there now.', 'He has not peed since Dec 1.', 'Your vet said he is best taken to the emergency vet.', 'Your vet said the emergency clinic was the place for him.']

Deno.test('every way out keeps a call now that its words made', async () => {
  let n = 0
  for (const exit of EXITS) for (const call of CALLS) for (const { t, w } of exit.loses?.(call) ?? []) {
    const { body } = await run(t, w)
    n++
    assert.equal(body.headline, NOW, `${exit.name}: ${JSON.stringify(t)} ${JSON.stringify(w)} → ${body.headline}`)
    assert.ok(body.detail.length > 0 && !body.detail.includes(NOW), exit.name)
    // The case took the exit it is written for: only a shown answer is an answer.
    assert.equal(body.outcome === 'answer', exit.name.startsWith('shown'), `${exit.name}: ${JSON.stringify(t)} ${body.outcome}`)
  }
  assert.ok(n >= 140, String(n))
})

Deno.test('no way out is missing from the table, and none goes round `leave`', async () => {
  const src = (await Deno.readTextFile(new URL('./index.ts', import.meta.url))).replace(/^\s*\/\/.*$/gm, '')
  const slice = (from: string, to: string) => {
    const at = src.indexOf(from)
    const end = src.indexOf(to, at)
    assert.ok(at > 0 && end > at, from)
    return src.slice(at, end)
  }
  const returnsIn = { finalizeAnswer: slice('async function finalizeAnswer(', '\n}\n'), decline: slice("if (terminal.name === 'decline') {", 'return done(await finalizeAnswer(') }
  for (const [where, code] of Object.entries(returnsIn)) {
    const returns = [...code.matchAll(/\breturn\b[^\n]*/g)].map((m) => m[0])
    for (const r of returns) assert.match(r, where === 'decline' ? /^return done\(leave\(/ : /^return leave\(/, `${where}: ${r}`)
    assert.equal(returns.length, EXITS.filter((e) => e.in === where).length, `${where} has an exit with no row in EXITS`)
  }
  // A finished reply is made in one place, and only the visit exit is let off.
  assert.equal(src.match(/as Finished\b/g)?.length, 1)
  assert.equal(src.match(/besideVisit: true/g)?.length, EXITS.filter((e) => e.ruledOut).length)
})

Deno.test('an ordinary question reads as it did', async () => {
  const general = "I stick to what Biscuit's record shows."
  for (const t of ['Ask your vet about portions.', 'Ask your vet how often to feed him.', 'Your vet can help you set the portion.', 'Feed him 2 cups a day, split into 2 meals.', 'Switch foods slowly over 7 to 10 days.', 'Cats need one litter box each, plus one.', 'Large dogs are prone to bloat, so split meals.', 'Cooked bones are a choking hazard.', 'Give his seizure tablets with food.', 'No need to call your vet now.']) {
    const { body, sent } = await run([answer(t)])
    assert.equal(body.headline, general, t)
    // The question goes to no second AI.
    assert.deepEqual(sent, [], t)
    assert.equal((await run([recall, decline('general', t)])).sent.length, 0, t)
    assert.equal((await run([recall, decline('clinical_judgment', `${t} Which day did you mean?`)])).body.headline, "That's one for Biscuit's vet.", t)
  }
  for (const t of ['The photo shows yellow foam.', 'It looks like the third one.', 'The photo looks clear.', 'That stool in the litter box looked soft.', 'If the photo worries you, ask your vet.']) {
    for (const read of ['none', null] as const) assert.equal((await run([recall, look, answer('He vomited on Dec 1.', t)], { read })).body.headline, 'He vomited on Dec 1.', t)
  }
  // Said once: the call the owner still reads is not said again over it.
  assert.equal((await run([recall, look, answer('Call your vet now.', 'The photo looks bad, so call your vet now.')])).body.detail, '')
})

Deno.test('the second reader is heard where a screen took the sentence out, or a question is never shown', async () => {
  for (const t of [[recall, look, answer('He vomited on Dec 1.', 'He looks weak and needs a drip.')], [recall, decline('clinical_judgment', 'He needs a drip. Which day did you mean?')]] as Turn[][]) {
    assert.equal((await run(t, { read: 'now' })).body.headline, NOW)
    assert.notEqual((await run(t, { read: 'today' })).body.headline, 'Call your vet today.')
  }
  // Nothing was taken out, so the owner reads the words themselves.
  assert.equal((await run([recall, answer('He needs a drip.')], { read: 'now' })).body.headline, 'He needs a drip.')
})

Deno.test('what is missing from the screen, and what is heard in it', () => {
  assert.deepEqual(missingFrom(['He ate. Call your vet now.', 'It *was* Dec 1'], ['He ate.', 'It was Dec 1…']), ['Call your vet now.'])
  for (const t of ['He used the litter box twice.', 'He strained a little.', 'He vomited on Dec 1.', 'He was seen at the vet on Dec 1.']) assert.notEqual(callInDropped([t]), NOW, t)
  // A refused reply nobody read: every sign the lists know.
  assert.equal(callInDropped(['He strained a little.'], true), NOW)
  for (const t of ['He had a seizure.', 'His gums are white.', 'He is struggling to breathe.', 'He was hit by a car.']) assert.equal(callInDropped([t]), NOW, t)
})
