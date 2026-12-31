// CUL-3623, CUL-3624 and CUL-3627: a call the model made is never lost with the words that made it. Run with:
// deno test --allow-read=supabase/functions supabase/functions/ask/leave.test.ts
//
// ONE WAY OUT. Every reply leaves `finalizeAnswer` and the decline branch through `leave` (index.ts), which hears
// whatever the model wrote and the owner will not read. `EXITS` names every way out and drives each one; the
// source is counted against it, so an exit added without a row here fails, and so does one that goes round `leave`.

import * as assert from 'node:assert/strict'
import type { AskAnswerBody, AskDataContext } from './answer.ts'
import { callInRefused, callInShown, missingFrom, nowInDropped } from './illness.ts'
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
  for (const [, r] of slice('export async function runAskLoop(', '\n}\n').matchAll(/\breturn\b\s*(\S*)/g)) assert.match(r, /^(?:ended\(|done\(|rest$|v$)/, r)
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
    ['The photo looks bad. Call your vet now.', 'If he vomits again: call your vet now.'], ['The photo looks bad. Call your vet now.', 'If he vomits again:\nCall your vet now.'], ['The photo looks bad. Call your vet now.', 'Call your vet now?'],
    ['That looks bad. Drive there now.', 'If he collapses, drive there now.'], ['He looks weak. Do not wait.', 'You do not need to call your vet now if he vomits once.'],
  ]) assert.equal((await photo(h, d)).body.headline, NOW, h)
})

Deno.test('a shown sentence with no full stop is still on the screen once a fixed line follows it', async () => {
  const w = { words: false, read: null }
  assert.equal((await run([recall, answer('He vomited on Dec 1.', 'He had a seizure on Dec 1')], w)).body.headline, 'He vomited on Dec 1.')
  assert.equal((await run([recall, answer('He vomited on Dec 1.', 'He had a seizure on Dec 1 and then')], { ...w, cut: true })).body.headline, 'He vomited on Dec 1.')
  assert.equal((await run([recall, decline('ambiguous', 'He had a seizure on Dec 1, or a second one')], { ...w, cut: true })).body.outcome, 'ambiguous')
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

/** Sentences the two review passes lost a call from, or were told to call by, as they wrote them. */
const HEARD = [
  // Food in the sentence is no reason to doubt the hurry.
  'If he goes off his food for more than 24 hours, call your vet.', 'Get him to the vet as soon as possible and bring the food label.', 'Call your vet as soon as you can, and have the food bag ready.', 'Get her to the vet quickly, and take the food with you.',
  'If he eats nothing from his bowl for 24 hours, call your vet.', 'If he leaves his bowl untouched for 24 hours, call your vet.', "If she won't eat her food for 24 hours, call your vet.", 'She will not eat and hides under the bed.', 'If he does not eat his meals for 24 hours, call your vet.', 'Never give him ibuprofen.', 'Do not give him grapes.',
  // A visit he had, and something still to do.
  'The emergency vet saw him and wants him back tonight.', 'The emergency clinic checked him and said to bring him back in if he vomits.', 'Take him back within 2 hours of the vet visit.', 'Call your vet within 2 hours after the vet visit if he vomits.', 'After the emergency visit he is worse and it is urgent.',
  // A question can ask for help, or state a sign.
  'Can you get him to a vet as soon as possible?', 'Could you take him to a vet urgently?', 'Can he be seen by a vet within the hour?', 'He has not peed since Dec 1, is that right?', 'Did you know lilies are deadly to cats?',
  'He has not peed on his last 3 walks.', "He hasn't peed on any walk since yesterday.", 'He has not stopped retching.', 'He is not breathing.', 'No pee since last night.', 'He is choking.', "He can't use his back legs.", 'He had a seizure.', 'His gums are white.', 'He is struggling to breathe.', 'He was hit by a car.', 'His lips look blue.',
  // The second look: a let-off that was not the whole sentence.
  "He hasn't peed more than a few drops today.", 'He has not peed more than a drop since yesterday.', 'He is not peeing more than a dribble.', "He can't pee more than a drop.", "He can't use his left back leg.", 'He cannot use either of his back legs.', "She can't use one of her front paws.",
  'There are no clumps in the litter box since yesterday.', 'No wet spots in the litter box today.', 'He has not left anything in the litter box since Dec 1.', 'She will not get in the litter box.', 'He has made no visits to the litter box today.', 'The litter box has not been used since yesterday.', 'Barely used the litter box.',
  'You can take them to the vet right away.', 'You can get them to a vet now.', 'You can take Biscuit to the vet right away and show them the log.', 'I can see in the log that Biscuit is very weak, so see a vet immediately.', 'You can see a vet as soon as possible with the report.', 'Take a look at these notes and head to the vet tonight.', 'You can take the log to a vet straight away.',
  "He can't eat without choking.", 'He cannot go an hour without a seizure.', 'He has never had a seizure like this.', 'He has not had a seizure before today.', 'He had no seizures until today.', 'He is not straining or peeing.', 'He is no longer trembling or breathing.', 'His gums are not pale but blue.',
  'The emergency vet saw him and he is dying.', 'Do you mean that he has not peed since yesterday?', "Did you mean that he can't breathe?", 'Has he not peed since yesterday?', 'Is he not breathing?', 'Is he still straining to pee with nothing coming out?', 'He has not peed on the mat since yesterday.', 'Do you mean he is choking?',
  'No need to panic, but call your vet now.', 'You do not need to call first, just go to the ER.', 'You can get him to the ER now.', 'If he vomits again: call your vet now.',
]
const LET_OFF = [
  'He used the litter box twice.', 'He vomited on Dec 1.', 'He was seen at the vet on Dec 1.', "I can't use photos for that.", 'He has not had a seizure since Dec 1.', 'You have not logged any litter box visits.', "He won't use the new bowl.", 'There is no pee logged.', 'No retching is logged.', 'He is not choking.', 'He has never had a seizure.',
  'His gums are not pale.', 'There is no choking or retching in the log.', 'He is not peeing more than usual.', 'Cats do not like a dirty litter box.', 'I can go over them now.', 'Your vet visit notes are available to open now.', 'You can see the vet report right away in the History tab.', 'Has he had a seizure?', 'Let me look up his seizure entries.', 'Let me check whether he had a seizure.', 'No retching or choking is logged.',
  'Your vet checked him at the emergency clinic on Dec 1.', 'Your vet treated him at the emergency hospital.', 'Your vet noted he was also seen at the emergency vet.', 'Your vet said he was later taken to the emergency vet.',
]

Deno.test('what is missing from the screen, and what is heard in it', () => {
  assert.deepEqual(missingFrom(['He ate. Call your vet now.', 'It *was* Dec 1'], ['He ate.', 'It was Dec 1…']), ['Call your vet now.'])
  assert.deepEqual(missingFrom(['Call your vet now.'], ["General guidance, not from Biscuit's record: Call your vet now."]), [])
  assert.deepEqual(HEARD.filter((t) => !nowInDropped([t])), [])
  assert.deepEqual(LET_OFF.filter((t) => nowInDropped([t])), [])
  // A refused reply nobody read: every sign the lists know, and never less than today.
  assert.equal(callInRefused(['He strained a little.'], true), NOW)
  assert.equal(callInRefused(['He vomited on Dec 1.'], true), 'Call your vet today.')
  assert.equal(callInRefused(['He vomited on Dec 1.'], false), null)
})

Deno.test('no ordinary sentence let off takes a real call with it', () => {
  // Every urgent core the older lists hear, inside every ordinary frame: food, a visit, the record, a question.
  const leads = ['', 'After the emergency visit on Dec 1, ', 'If he goes off his food, ', 'Your vet saw him and ', 'You can see in the log that ', 'Which means ', 'I can open his record, but ', 'Before his next meal, ', 'The emergency vet checked him, but ', 'Do you mean ', 'Your vet said ', 'No need to feed him, ', 'Is it true that ', 'Did you see ', 'The notes from the vet visit say ']
  const cores = ['call your vet now', 'get him to a vet as soon as possible', 'he needs a vet within the hour', 'he should be seen by a vet tonight', 'it is an emergency', 'this is urgent', 'lilies are deadly to cats', 'he has not peed', 'he is choking', 'he has pale gums', 'he collapsed', 'he is retching', 'he is dragging his back legs', 'he is straining and nothing comes out', 'he had a seizure', 'he is struggling to breathe', 'take him back to the emergency vet', 'he can die within hours', 'she will not eat', 'the vet wants him in immediately', 'he needs surgery', 'he cannot stand', 'onions are toxic', 'hours matter, so ring the clinic', 'you can take them to the vet right away', 'take Biscuit to the vet right away', 'he has not peed more than a drop', 'he cannot use his left back leg', 'there are no clumps in the litter box', 'he cannot eat without choking', 'he has never had a seizure like this']
  const tails = ['.', ' and bring the food.', ', and see the report for his meals.', ' after the vet visit.', ' on Dec 1.', ', then switch his food.', '?', ' in the log.', ' within 2 hours of the vet visit.', ' again.']
  const all = leads.flatMap((a) => cores.flatMap((b) => tails.map((c) => a + b + c))).filter((t) => callInShown([t]) === NOW)
  assert.ok(all.length > 3_000, String(all.length))
  assert.deepEqual(all.filter((t) => !nowInDropped([t])), [])
})

Deno.test('what it wrote in an earlier turn is heard, however the question ends', async () => {
  const real = { fetch: globalThis.fetch, warn: console.warn }
  console.warn = () => {}
  const end = async (second: Response) => {
    const ctx = { petName: 'Biscuit', species: 'dog', nowMs: Date.now(), events: [], reads: [], engineFindingsRaw: [], wordsAllowed: true, meals: [], regimens: [], doses: [], arrangements: [], weights: [] } as unknown as AskDataContext
    const turns = [Response.json({ stop_reason: 'tool_use', content: [{ type: 'text', text: 'He has not peed. Call your vet now.' }, { type: 'tool_use', id: 't', name: 'recall_event', input: { event_id: 'a' } }] }), second]
    globalThis.fetch = (() => Promise.resolve(turns.shift() ?? Response.json({}, { status: 500 }))) as typeof fetch
    try { return (await runAskLoop({} as Parameters<typeof runAskLoop>[0], ctx, 'How is he?', [], false, 'key', 'writer', undefined, () => Promise.resolve(true))).body.headline } finally { globalThis.fetch = real.fetch }
  }
  try {
    assert.equal(await end(Response.json({ stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 'u', name: 'provide_answer', input: { headline: 'He had a walk.', detail: '' } }] })), NOW)
    assert.equal(await end(Response.json({}, { status: 500 })), NOW)
  } finally { console.warn = real.warn }
})
