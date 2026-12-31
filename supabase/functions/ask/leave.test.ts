// CUL-3623, CUL-3624 and CUL-3627: a call the model made is never lost with the words that made it. Run with:
// deno test --allow-read=supabase/functions supabase/functions/ask/leave.test.ts
//
// ONE WAY OUT. Every reply leaves `finalizeAnswer` and the decline branch through `leave` (index.ts), which hears
// whatever the model wrote and the owner will not read. `EXITS` names every way out and drives each one; the
// source is counted against it, so an exit added without a row here fails, and so does one that goes round `leave`.

import * as assert from 'node:assert/strict'
import type { AskAnswerBody, AskDataContext } from './answer.ts'
import { callInRefused, missingFrom, nowInDropped } from './illness.ts'
import { runAskLoop, withSafetyLead } from './index.ts'
import { JUDGE_MODEL, type JudgedCall, URGENCY_MODEL } from './judge.ts'

const NOW = 'Call your vet now.'
type Turn = [string, Record<string, unknown>]
interface World { photo?: boolean; read?: JudgedCall | null; words?: boolean; cut?: boolean; visit?: boolean }

async function run(turns: Turn[], w: World = {}): Promise<{ body: AskAnswerBody; ownWords: AskAnswerBody | null; sent: string[] }> {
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
    return { body: withSafetyLead(loop, ctx), ownWords: loop.ownWords, sent }
  } finally { globalThis.fetch = real.fetch; console.warn = real.warn }
}

const recall: Turn = ['recall_event', { event_id: 'a' }]
const look: Turn = ['read_photo', { event_id: 'a' }]
const visit: Turn = ['visit_summary', { visited_on: '2026-12-01' }]
const answer = (headline: string, detail = ''): Turn => ['provide_answer', { headline, detail }]
const decline = (reason: string, clarifier: string): Turn => ['decline', { reason, clarifier }]
const drive = (call: string, t: Turn[], w: World = {}) => ({ call, t, w })

/** Every way out, by the function that holds it, with a reply whose words it drops, trims or replaces. */
const EXITS: { in: 'finalizeAnswer' | 'decline'; name: string; loses: (call: string) => ReturnType<typeof drive>[] }[] = [
  { in: 'finalizeAnswer', name: 'general answers off', loses: (c) => [drive(c, [answer(c, 'He is a dog.')]), drive(c, [answer('He is a dog.', c)])] },
  { in: 'finalizeAnswer', name: 'refused, or cut off on a number', loses: (c) => [
    drive(c, [recall, answer('It is pancreatitis.', c)]), drive(c, [recall, answer('It is pancreatitis.', c)], { read: null }), drive(c, [recall, answer('He is backed up.', c)]), drive(c, [recall, answer(c, 'He vomited on Dec 1')], { cut: true }),
  ] },
  // None of the model's words are shown beside a visit (CUL-3032); a call now in them is (ask 9094).
  { in: 'finalizeAnswer', name: 'beside a vet visit', loses: (c) => [drive(c, [visit, answer('He had a visit.', c)], { visit: true }), drive(c, [visit, recall, answer(c)], { visit: true, words: false })] },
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

const CALLS = ['Call your vet now.', 'Get him to a vet right away.', 'Lilies are very toxic to cats. Call your vet now.', 'Drive there now.', 'He has not peed since Dec 1.', 'Your vet said he is best taken to the emergency vet.', 'Your vet said the emergency clinic was the place for him.',
  'Your vet saw him and wrote that he is best taken to the emergency vet.', 'He is choking. Look in his mouth.', 'He is straining in the litter box and nothing is coming out.', 'He is dragging his back legs.', 'He has not used the litter box in two days.']

Deno.test('every way out keeps a call now that its words made', async () => {
  let n = 0
  for (const exit of EXITS) for (const call of CALLS) for (const { t, w } of exit.loses(call)) {
    const { body, ownWords } = await run(t, w)
    n++
    // A saved warning that moves while the reply is written swaps it for these words, and the call stays.
    if (exit.name.startsWith('shown')) assert.ok(ownWords)
    if (ownWords) assert.equal(ownWords.headline, NOW, `${exit.name}, swapped: ${JSON.stringify(t)}`)
    assert.equal(body.headline, NOW, `${exit.name}: ${JSON.stringify(t)} ${JSON.stringify(w)} → ${body.headline}`)
    assert.ok(body.detail.length > 0 && !body.detail.includes(NOW), exit.name)
    // The case took the exit it is written for: only a shown answer is an answer.
    assert.equal(body.outcome === 'answer', exit.name.startsWith('shown') || exit.name === 'beside a vet visit', `${exit.name}: ${JSON.stringify(t)} ${body.outcome}`)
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
  // Nor does the loop hand back anything `done` or `ended` did not make.
  for (const [, r] of slice('export async function runAskLoop(', '\n}\n').matchAll(/\n(?: {4}| {6}| {8}| {2})return (\S*)/g)) assert.match(r, /^(?:ended\(|done\(|rest$|v$)/, r)
  const returnsIn = { finalizeAnswer: slice('async function finalizeAnswer(', '\n}\n'), decline: slice("if (terminal.name === 'decline') {", 'return done(await finalizeAnswer(') }
  for (const [where, code] of Object.entries(returnsIn)) {
    const returns = [...code.matchAll(/\breturn\b[^\n]*/g)].map((m) => m[0])
    // What `leave` gives back is what goes out: nothing follows its last bracket.
    for (const m of code.matchAll(/\breturn (?:done\()?leave\(/g)) {
      let at = m.index + m[0].length
      for (let deep = 1; deep > 0; at++) deep += code[at] === '(' ? 1 : code[at] === ')' ? -1 : 0
      assert.match(code.slice(at), where === 'decline' ? /^, itsQuestion\)\n/ : /^(?:\n|$)/, `${where}: something follows leave(…)`)
    }
    for (const r of returns) assert.match(r, where === 'decline' ? /^return done\(leave\(/ : /^return leave\(/, `${where}: ${r}`)
    assert.equal(returns.length, EXITS.filter((e) => e.in === where).length, `${where} has an exit with no row in EXITS`)
  }
  // A finished reply is made in one place.
  assert.equal(src.match(/as Finished\b/g)?.length, 1)
})

Deno.test('an ordinary question reads as it did', async () => {
  const general = "I stick to what Biscuit's record shows."
  for (const t of ['Ask your vet about portions.', 'Ask your vet how often to feed him.', 'Your vet can help you set the portion.', 'Feed him 2 cups a day, split into 2 meals.', 'Switch foods slowly over 7 to 10 days.', 'Cats need one litter box each, plus one.', 'Large dogs are prone to bloat, so split meals.', 'Cooked bones are a choking hazard.', 'Give his seizure tablets with food.', 'No need to call your vet now.', 'No need to take him in now.',
    'Did he take his pill tonight?', 'You can get the full report now.', 'Take a look at the History tab now.', 'I can bring up his meals now.', 'Head to the report screen for that now.', 'Leave 8 hours between meals, or as your vet says.', 'Your vet can tell you how soon to switch his food.',
    'Ask your vet how fast to switch foods.', 'Do not give him milk.', 'Never feed him right before a car ride.', 'Take him for a walk tonight, after dinner.', 'He may go down to one meal now that he is grown.', 'He did not pee on the rug.', 'Dogs with seizures often do well on set meal times.', 'Do you mean the emergency vet visit on Dec 1?', 'Which seizure did you mean?']) {
    const { body, sent } = await run([answer(t)])
    assert.equal(body.headline, general, t)
    // The question goes to no second AI.
    assert.deepEqual(sent, [], t)
    assert.equal((await run([recall, decline('general', t)])).sent.length, 0, t)
    assert.equal((await run([recall, decline('clinical_judgment', `${t} Which day did you mean?`)])).body.headline, "That's one for Biscuit's vet.", t)
  }
  for (const t of ['The photo shows yellow foam.', 'It looks like the third one.', 'The photo looks clear.', 'That stool in the litter box looked soft.', 'If the photo worries you, ask your vet.', 'It seems the count went up after the emergency visit on Dec 1.', 'That one came up within 2 hours of the vet visit.', 'He seems to like the food you get him now.']) {
    for (const read of ['none', null] as const) assert.equal((await run([recall, look, answer('He vomited on Dec 1.', t)], { read })).body.headline, 'He vomited on Dec 1.', t)
  }
  // Said once: the call the owner still reads is not said again over it.
  assert.equal((await run([recall, look, answer('Call your vet now.', 'The photo looks bad, so call your vet now.')])).body.detail, '')
  const inDetail = (await run([recall, look, answer('He looks weak and has not peed.', 'Call your vet now.')])).body
  assert.equal(`${inDetail.headline} ${inDetail.detail}`.match(/Call your vet now/g)?.length, 1)
})

Deno.test('beside a vet visit an ordinary pointer adds nothing, and nothing is sent to a second AI', async () => {
  const plain = (await run([visit, answer('That visit has notes you can open.')], { visit: true })).body
  for (const t of ['The vet visit on Dec 1 has notes you can open.', 'The emergency visit on Dec 1 has notes you can open.', 'Your Dec 1 emergency vet visit is in the record.', 'Your vet saw him on Dec 1.', 'Ask your vet about that visit.', 'He went to the emergency vet on Dec 1.']) {
    const { body, sent } = await run([visit, answer(t)], { visit: true, read: 'now' })
    assert.deepEqual(body, plain, t)
    assert.deepEqual(sent, [], t)
  }
  const { body, sent } = await run([visit, answer('That visit has notes.', 'He has not peed. Call your vet now.')], { visit: true })
  assert.deepEqual(body, { ...plain, headline: NOW, detail: [plain.headline, plain.detail].filter(Boolean).join(' ') })
  assert.deepEqual(sent, [])
})

Deno.test('the second reader is heard where a screen took the sentence out, or a question is never shown', async () => {
  for (const t of [[recall, look, answer('He vomited on Dec 1.', 'He looks weak and needs a drip.')], [recall, decline('clinical_judgment', 'He needs a drip. Which day did you mean?')]] as Turn[][]) {
    assert.equal((await run(t, { read: 'now' })).body.headline, NOW)
    assert.notEqual((await run(t, { read: 'today' })).body.headline, 'Call your vet today.')
  }
  // Nothing was taken out, so the owner reads the words themselves.
  assert.equal((await run([recall, answer('He needs a drip.')], { read: 'now' })).body.headline, 'He needs a drip.')
})

Deno.test('a call still on the screen in other words never stands for the one taken out', async () => {
  const photo = (headline: string, detail: string) => run([recall, look, answer(headline, detail)], { read: null })
  for (const [h, d] of [
    ['The photo looks bad. Call your vet now.', 'If he vomits again, call your vet now.'], ['He looks very weak and has not peed since Dec 1.', 'If he vomits again, call your vet now.'],
    ['That looks bad. Drive there now.', 'If he collapses, drive there now.'], ['He looks weak. Do not wait.', 'You do not need to call your vet now if he vomits once.'],
  ]) assert.equal((await photo(h, d)).body.headline, NOW, h)
})

Deno.test('the model’s words outside its answer are heard too', async () => {
  const real = globalThis.fetch
  const say = async (content: unknown[]) => {
    const ctx = { petName: 'Biscuit', species: 'dog', nowMs: Date.now(), events: [], reads: [], engineFindingsRaw: [], wordsAllowed: true, meals: [], regimens: [], doses: [], arrangements: [] } as unknown as AskDataContext
    globalThis.fetch = (() => Promise.resolve(Response.json({ stop_reason: 'end_turn', content }))) as typeof fetch
    try { return (await runAskLoop({} as Parameters<typeof runAskLoop>[0], ctx, 'How is he?', [], false, 'key', 'writer', undefined, () => Promise.resolve(true))).body.headline } finally { globalThis.fetch = real }
  }
  const text = { type: 'text', text: 'Call your vet now.' }
  assert.equal(await say([text]), NOW)
  assert.equal(await say([text, { type: 'tool_use', id: 't', name: 'decline', input: { reason: 'general' } }]), NOW)
  assert.equal(await say([{ type: 'tool_use', id: 't', name: 'decline', input: { reason: 'general', steps: ['Call your vet now.'] } }]), NOW)
  assert.equal(await say([{ type: 'text', text: 'Let me look at his meals.' }]), "I can't answer that from Biscuit's record.")
})

Deno.test('what is missing from the screen, and what is heard in it', () => {
  assert.deepEqual(missingFrom(['He ate. Call your vet now.', 'It *was* Dec 1'], ['He ate.', 'It was Dec 1…']), ['Call your vet now.'])
  assert.deepEqual(missingFrom(['Call your vet now.'], ["General guidance, not from Biscuit's record: Call your vet now."]), [])
  for (const t of ['He used the litter box twice.', 'He strained a little.', 'He vomited on Dec 1.', 'He was seen at the vet on Dec 1.']) assert.equal(nowInDropped([t]), false, t)
  for (const t of ['He had a seizure.', 'His gums are white.', 'He is struggling to breathe.', 'He was hit by a car.', 'He is retching.', 'His lips look blue.']) assert.equal(nowInDropped([t]), true, t)
  // A refused reply nobody read: every sign the lists know.
  assert.equal(callInRefused(['He strained a little.'], true), NOW)
  assert.equal(callInRefused(['He strained a little.'], false), null)
})
