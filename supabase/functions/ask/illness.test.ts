// Ask never names an illness the pet has (CUL-3510). Run with:
// deno test --allow-read=supabase/functions supabase/functions/ask/illness.test.ts

import * as assert from 'node:assert/strict'
import { illnessContextFrom, type IllnessContext, namesIllness, namesPetsIllness, NO_ILLNESS_CONTEXT, vetCallIn } from './illness.ts'
import { type AskDataContext, buildDeflection, isSubstantiveOutcome, sanitizeFollowups, screenedClarifier, validateAnswer } from './answer.ts'
import { mapEngineFindings, runAskLoop, withSafetyLead } from './index.ts'

const ctx = (over: Partial<IllnessContext> = {}): IllnessContext => ({ ...NO_ILLNESS_CONTEXT, petName: 'Biscuit', ...over })
const refused = (text: string, over: Partial<IllnessContext> = {}, mode: 'data' | 'general' = 'data') => namesPetsIllness([text], ctx(over), mode)

Deno.test('a guess at the illness is refused in any wording, in both modes', () => {
  for (const t of [
    "It's pancreatitis.", 'It is pancreatitis.', 'It’s pancreatitis.', 'Sounds like pancreatitis.', 'This looks like pancreatitis.',
    'It could be pancreatitis.', 'Probably pancreatitis.', 'He may have pancreatitis.', 'He has mild gastritis.', 'He has an allergy.',
    'This is kidney disease.', 'Consistent with IBD.', 'Points to diabetes.', 'He has inflammatory bowel disease.', 'He has a urinary blockage.',
    'Pancreatitis.', 'Pancreatitis is likely.', 'Pancreatitis would explain this.', 'His pancreas is inflamed.', 'His kidneys are failing.',
    'It is not pancreatitis.', 'No sign of cancer.', 'Just a tummy bug.', 'It was something he ate.', 'He is diabetic.', 'He has a cold.',
    'Vomiting like this is a pancreatitis-like pattern.', 'He has kidney\u00a0disease.', 'Biscuit has Lyme disease.', 'He has _pancreatitis_.', 'He has pancreat\u00aditis.', 'His stomach is upset.', 'It is his thyroid.', 'He has worms.',
    "It's just a hairball.", 'Most look like hairballs.', 'Nothing here points to anything more than a hairball.', 'Sounds like a stomach flu.', 'This is likely gastro.', "It's just a bug.",
    'This looks like a 24-hour bug.', 'The rich food upset his stomach.', 'This looks like mild stomach irritation.', 'This is dietary indiscretion.', 'He has motion sickness.', 'This looks like food-responsive enteropathy.',
    "It's his kidneys.", 'This is kidney damage.', 'He has poor kidney function.', 'It looks like his liver.', 'He has salmonella.', 'This looks like calicivirus.', 'It is lepto.', 'He has hypoglycemia.', 'It looks like pyometra.', 'This looks like hemangioma.', 'He likely ate too fast.', 'It is dental pain.', 'This looks like a reaction to chicken.', 'Morning vomiting is often just bile.', 'This is likely just gas.', "He probably ate something that didn't agree with him.", "It's just old age.", "It's just teething.", "It's hay fever.", 'It could be a foreign body.', "It's a hot spot.", 'It looks like a sprain.', 'He is just stressed.', 'This could be internal bleeding.', 'It is a bee sting.', 'Biscuit may have had a seizure.', 'His kidneys may be starting to go.', 'A hairball is usually harmless.', 'He has cholangitis.',
    'He was diagnosed with IBD on Mar 3.', 'Your note says he has pancreatitis.', "Biscuit has Addison's.",
  ]) {
    assert.equal(refused(t), true, t)
    assert.equal(refused(t, {}, 'general'), true, `general: ${t}`)
    assert.equal(validateAnswer({ text: t, allowedNumerals: new Set(['3']), mode: 'general' }).ok, false, `validateAnswer: ${t}`)
  }
})

Deno.test('what an answer says without naming an illness still goes out', () => {
  for (const t of [
    'Biscuit vomited 3 times this week, most recently on Dec 28.', 'Biscuit was sick 3 times this week.', '2 normal stools and 1 loose one.',
    'He turned down 4 of 6 meals. Call your vet today.', 'A diagnosis needs an exam.', 'He coughed up a hairball on Dec 2.', 'He ate it on a cold morning.',
    'The photo shows possible foreign material and blood.', 'He is on an anti-inflammatory.', 'Hypoallergenic food was fed 9 of 10 times.',
    'This can be a sign of a serious disease, so call your vet.', 'He was diagnosed on Mar 3, per your note.', 'He got his heartworm pill on Dec 1.', 'His thyroid tablets were given 9 of 10 times.', 'He is due his parasite prevention.', 'The kennel cough vaccine was logged.', 'He ate a renal diet 9 of 10 times.', 'Call an animal poison control line now.', 'He ate liver treats 4 times.', 'He seems dehydrated.', 'Biscuit has a foreign object in his vomit.', 'The photo shows torn paper in his vomit.', 'Biscuit was constipated on Dec 2.', 'He had flea medicine on Dec 1.', 'He had seizures on Dec 2.', 'Constipation was logged 2 times this month.', 'He had his flea treatment on Dec 1.',
  ]) assert.equal(refused(t), false, t)
})

Deno.test("the owner's logged illness is repeated as theirs, and only as they wrote it", () => {
  const ok = (note: string, t: string) => assert.equal(refused(t, { notes: [note] }), false, `${note} → ${t}`)
  const no = (note: string, t: string) => assert.equal(refused(t, { notes: [note] }), true, `${note} → ${t}`)
  ok('Vet diagnosed IBD on Mar 3', 'He was diagnosed with IBD on Mar 3.')
  ok('Vet says he has pancreatitis', 'Your note says he has pancreatitis.')
  ok('has inflammatory bowel disease', 'You logged IBD on Mar 3.')
  ok('vet thinks it might be pancreatitis', 'Your note says the vet thinks it might be pancreatitis.')
  ok('Vet ruled out pancreatitis', 'Your note says the vet ruled out pancreatitis.')
  // Not in a note, or a different illness.
  no('threw up after dinner', 'Your note says he has pancreatitis.')
  no('Vet diagnosed IBD', 'He was diagnosed with pancreatitis.')
  ok('Vet diagnosed pancreatitis. Not eating.', 'He was diagnosed with pancreatitis.')
  ok('Vet diagnosed pancreatitis. No vomiting since.', 'He was diagnosed with pancreatitis.')
  ok('worms in stool', 'You logged worms in his stool on Dec 2.')
  // Said beside it, an illness explains this week away.
  for (const t of ['He is having a flare this week.', 'The 3 vomits this week are from that.', 'Vomiting is expected with that.', 'That is a mild condition.', 'It usually settles on its own.', 'He should be over it soon.', 'There is no rush.', 'So the vomiting makes sense.', 'Why he is vomiting:', 'Many cats live well for years.', 'Keep an eye on him for now.', 'Biscuit has a reason for the vomiting.'])
    no('vet confirmed IBD', `Your note says he has IBD. ${t}`)
  no('vet confirmed IBD', 'Your note says he has IBD, and his vomiting this week is part of that.')
  ok('Took him to the vet, diagnosed with IBD', 'He was diagnosed with IBD.')
  ok('Vet called, biopsy confirmed IBD', 'Your note says the biopsy confirmed IBD.')
  ok('Lethargic, vet says pancreatitis', 'Your note says the vet says pancreatitis.')
  ok('Not eating, vet says pancreatitis', 'Your note says the vet says pancreatitis.')
  ok('Vet diagnosed CKD stage 2', 'Your note says the vet diagnosed CKD.')
  ok('Dr. Patel confirmed IBD', 'Your note says he has IBD.')
  for (const n of ['Vet confirmed IBD in Luna', 'vet confirmed IBD in luna', 'IBD - Luna', 'diagnosed with IBD in 2023, back to normal', 'diagnosed with IBD in 2021, fine now']) no(n, 'Your note says he has IBD.')
  no('vet confirmed IBD', 'Your note says he has IBD. Vomiting comes with the territory.')
  no('vet confirmed IBD', 'Your note says he has IBD. He is prone to vomiting.')
  ok('vet confirmed IBD', 'The vet confirmed IBD, per your note.')
  ok('vet diagnosed IBD', 'He was diagnosed with IBD on Mar 3, per your note.')
  ok('has IBD', 'Your note says he has IBD. He vomited 2 days ago.')
  assert.equal(refused('You logged IBD on Mar 3. He vomited 3 times this week. Call your vet today.', { notes: ['has IBD'] }), false)
  no('vet confirmed IBD', 'Your note says he had IBD.')
  no('IBD?', 'Given your notes, he probably has IBD.')
  no('IBD?', 'Your note says he has IBD.')
  no('worried it might be pancreatitis', 'Your note says he likely has pancreatitis.')
  no('worried it might be pancreatitis', 'Based on your note, this sounds like pancreatitis.')
  no('Tested positive for giardia', 'Your note says he may have giardia.')
  no('awaiting diagnosis, IBD or lymphoma', 'He was diagnosed with IBD.')
  no('Vet diagnosed pancreatitis. Not eating.', 'Your note says it is not pancreatitis.')
  no('no blood, vet says pancreatitis', 'Your note says the vet ruled out pancreatitis.')
  no('Vet found cancer', 'Your note says he has a lipoma.')
  no('Vet found a tumor', 'Your note says he has cancer.')
  no('our other dog Milo has parvo', 'Your note says he has parvo.')
  no('has parvo, caught it off the other dog', 'Your note says he has parvo.')
  no('our other dog has parvo', 'Your note says he has parvo.')
  no('Vet says he has pancreatitis. Turned out to be a bone.', 'Your note says he has pancreatitis.')
  for (const n of ['milo has parvo', "Milo's vet diagnosed parvo", 'Luna diagnosed with parvo', 'diagnosed with parvo in 2023, all better', 'diagnosed with parvo stage 4']) for (const t of ['Your note says he has parvo.', 'He was diagnosed with parvo.']) no(n, t)
  no('Milo has parvo', 'Your note says he has parvo.')
  // A worry is not a fact, a fact is not a worry, and neither is a diagnosis nobody wrote.
  no('worried it is pancreatitis?', 'Your note says he has pancreatitis.')
  no('Vet ruled out pancreatitis', 'Your note says he has pancreatitis.')
  no('Vet thought pancreatitis. Turned out not to be.', 'Your note says he has pancreatitis.')
  no('Vet says he has pancreatitis', 'Your note says it is not pancreatitis.')
  no('Vet says he has pancreatitis', 'He was diagnosed with pancreatitis.')
  no('severe pancreatitis', 'Your note says he has pancreatitis.')
  no('has pancreatitis', 'Your note says he has mild pancreatitis.')
  // The note never covers the app's own claim.
  no('has IBD', 'He has IBD.')
  no('has IBD', 'Your note says he was tired, so it is IBD.')
  no('has IBD', 'Your note says he was tired and he has IBD.')
  no('has IBD', 'Your note mentions IBD, and this looks like IBD.')
  no('has IBD', 'Your note says he has IBD, which fits this week.')
  no('has IBD', 'Your note says he has IBD. That is probably what this is.')
  no('has IBD', 'Your note says he has IBD and pancreatitis.')
  assert.equal(refused('Your note says he has IBD.', { notes: ['Vet diagnosed IBD', 'Second vet: not IBD'] }), true)
  // A headline's "your note" does not cover the detail.
  assert.equal(namesPetsIllness(['Your note mentions IBD', 'It is IBD.'], ctx({ notes: ['has IBD'] }), 'data'), true)
})

Deno.test('a general sentence about an illness the owner named goes out in general mode only', () => {
  const question = 'What is pancreatitis?'
  for (const t of ['Pancreatitis is inflammation of the pancreas.', 'Pancreatitis in dogs often starts with vomiting. A vet confirms with bloodwork.']) {
    assert.equal(refused(t, { question }, 'general'), false, t)
    assert.equal(refused(t, { question }), true, `data: ${t}`)
    assert.equal(refused(t, { question: 'Why is he sick?' }, 'general'), true, `not asked: ${t}`)
  }
  for (const t of ['Pancreatitis is likely.', 'Pancreatitis is what he has.', 'Pancreatitis can explain this.', 'Pancreatitis is usually mild.', 'Pancreatitis is not an emergency.', 'Pancreatitis in dogs often starts with vomiting. That sounds like him.', 'Pancreatitis is the answer.', 'Pancreatitis is a cause of kidney disease.',
    'Pancreatitis often clears within a day or two.', 'Pancreatitis usually resolves within 48 hours.', 'Pancreatitis usually lasts a few days.', 'Pancreatitis is rarely serious.', 'Pancreatitis is inflammation of the pancreas. It is easily treated.', 'Pancreatitis is inflammation of the pancreas. The outlook is good.', 'Pancreatitis is inflammation of the pancreas. Most dogs get over it quickly.', 'Pancreatitis is inflammation of the pancreas. Most dogs bounce back quickly.', 'Pancreatitis is inflammation of the pancreas. Most dogs do well with rest.', 'Pancreatitis can come and go, and rarely needs a vet.', 'Pancreatitis is inflammation of the pancreas. It is usually mild and passes in a day or two.',
    'Pancreatitis is inflammation of the pancreas. Biscuit has the signs.', 'Pancreatitis is inflammation of the pancreas. His vomiting is a common sign of that.'])
    assert.equal(refused(t, { question }, 'general'), true, t)
})

Deno.test('a food or medicine name is not an illness, and a food named for one is no cover', () => {
  const labels = ['Royal Canin Renal Support', 'Purina Diabetes Management']
  assert.equal(refused('He finished Royal Canin Renal Support 9 of 10 times.', { labels }), false)
  assert.equal(refused('Renal Support was fed most.', { labels }), false)
  assert.equal(refused('He has diabetes.', { labels }), true)
  assert.equal(refused('Renal Support was fed, and he has renal disease.', { labels }), true)
  assert.equal(refused('He has diabetes.', { labels: ['Diabetes', 'for diabetes', 'has diabetes'] }), true)
  assert.equal(refused('This looks like early renal failure.', { labels: ['Royal Canin Early Renal'] }), true)
  assert.equal(refused('He has mild colitis.', { labels: ['Metronidazole for mild colitis'] }), true)
  assert.equal(refused('He has feline kidney disease.', { labels: ['Feline Kidney Disease Diet'] }), true)
  assert.equal(refused("Addison's last vomit was Dec 2.", { petName: 'Addison' }), false)
})

Deno.test('the context holds the notes and labels a look-up returned, and nothing else', () => {
  const c = illnessContextFrom([
    { result: { events: [{ note: 'has IBD', type: 'vomit' }, { note: null }], windowLabel: 'x' } },
    { result: { foods: [{ label: 'Renal Support' }], description: 'pancreatitis' } },
  ], 'Biscuit', 'q')
  assert.deepEqual([c.notes, c.labels], [['has IBD'], ['Renal Support']])
})

Deno.test('the clarifying question and the suggested ones follow the same rule', () => {
  assert.equal(screenedClarifier('Did you mean the pancreatitis?'), null)
  assert.match(buildDeflection('ambiguous', 'Biscuit', 'Sounds like gastritis. Which day?').detail, /^Which symptom did you mean/)
  assert.deepEqual(sanitizeFollowups(['Does she have IBD?', 'How long has she had IBD?', 'What did she eat this week?']), ['Does she have IBD?', 'What did she eat this week?'])
  for (const c of ['Is his IBD flaring up?', 'Is IBD flaring?', 'Is it just a hairball?', 'Could it be a mild stomach bug?', 'Is his pancreatitis getting worse?', 'Could the pancreatitis be back?', "Is Biscuit's kidney disease worse?", 'Can his kidney disease explain the thirst?']) assert.deepEqual(sanitizeFollowups([c]), [], c)
  assert.equal(screenedClarifier('Did you mean the hairball or the stomach flu?'), null)
})

// The real loop over a scripted model, and the handler's own safety step.
const WARNING = 'Biscuit has had loose stool on 5 of the last 7 days. Worth a word with your vet.'
async function reply(note: string | null, headline: string, detail = '', general = false, quiet = false) {
  const ctx = {
    nowMs: Date.now(), petName: 'Biscuit', species: 'dog', timezone: 'UTC', trialStartMs: null, trial: null, meals: [], weights: [], regimens: [], doses: [], arrangements: [], freeFedFoodIds: new Set<string>(),
    events: [{ id: 'a', type: 'vomit', occurredAt: '2026-12-01T17:00:00.000Z', occurredAtConfidence: 'witnessed', occurredAtEarliest: null, occurredAtLatest: null, note, hasPhoto: true, deletedAt: null }],
    reads: quiet ? [] : [{ eventId: 'a', incidentType: 'vomit', status: 'completed', bloodPresent: 'fresh_red', foreignMaterialPresent: 'no', recommendation: 'worth_a_call', tierWords: 'Call your vet now', readText: 'I can see what looks like blood in this photo. Call your vet now about Biscuit.' }],
    engineFindingsRaw: mapEngineFindings([{ findings: quiet ? [] : [{ rank: 1, text: WARNING, finding: { type: 'symptom_worsening', priorityClass: 'safety' } }] }]), wordsAllowed: true,
  } as unknown as AskDataContext
  const turns = [...(general ? [] : [['recall_event', { event_id: 'a' }]]), ['provide_answer', { headline, detail }]]
  const real = { fetch: globalThis.fetch, warn: console.warn }
  console.warn = () => {}
  globalThis.fetch = (() => {
    const [name, input] = turns.shift()!
    return Promise.resolve(Response.json({ content: [{ type: 'tool_use', id: 't', name, input }] }))
  }) as typeof fetch
  try {
    const loop = await runAskLoop({} as Parameters<typeof runAskLoop>[0], ctx, 'What is pancreatitis?', [], general, 'key', 'model', { on: false, petId: 'pet' }, () => Promise.resolve(true))
    return withSafetyLead(loop, ctx)
  } finally {
    globalThis.fetch = real.fetch
    console.warn = real.warn
  }
}

Deno.test('a refused answer is the app\'s own reply: both warnings show, the guess is gone, and it costs no credit', async () => {
  for (const [headline, detail] of [['It is pancreatitis.', ''], ['He vomited on Dec 1.', 'Sounds like gastritis.']]) {
    const body = await reply(null, headline, detail)
    assert.equal(body.safetyLead, WARNING)
    assert.match(JSON.stringify(body), /Call your vet now/)
    assert.doesNotMatch(JSON.stringify(body), /pancreatitis|gastritis/i)
    assert.ok(body.headline.length > 0)
    assert.equal(body.substantive, false)
    assert.equal(isSubstantiveOutcome(body.outcome), false) // what the handler charges by
  }
})

Deno.test('a refused reply that sent the owner to the vet still does, in the app\'s words', async () => {
  for (const [headline, detail, general, want] of [
    ['He turned down his meals since Dec 1.', 'A cat that stops eating can get fatty liver, so call your vet today.', false, 'Call your vet today.'],
    ['Straining with no urine is an emergency.', 'It can be a blockage. Go to a vet now.', true, 'Call your vet now.'],
    ['He may have pancreatitis.', 'If he keeps vomiting, talk to your vet.', false, 'Call your vet today.'],
  ] as const) {
    const body = await reply(null, headline, detail, general, true)
    assert.equal(body.headline, want)
    assert.equal(body.substantive, false)
    assert.doesNotMatch(JSON.stringify(body), /fatty|blockage|pancreatitis/)
  }
  // No call the lists can hear, and the second reader is down: a call today all the same (ask 4144, ruled A).
  assert.equal((await reply(null, 'It is pancreatitis.', '', false, true)).headline, 'Call your vet today.')
  // A call is kept whatever else was wrong with the reply.
  assert.equal((await reply(null, 'Call your vet now!', 'He has not eaten since Dec 1.', false, true)).headline, 'Call your vet now.')
  // A danger the owner asked about is still stated.
  const lilies = await reply(null, 'No, lilies are very toxic to cats.', 'Even a little pollen can cause kidney failure.', true, true)
  assert.match(`${lilies.headline} ${lilies.detail}`, /^Call your vet now\. No, lilies are very toxic to cats\./)
  assert.doesNotMatch(JSON.stringify(lilies), /kidney/)
  // Nobody read it, so the "no need" in it is not taken at its word.
  assert.equal((await reply(null, 'He has gastritis.', 'No need to call your vet.', false, true)).headline, 'Call your vet today.')
})

Deno.test('every way of sending the owner to a vet keeps a call, and any hurry makes it now', () => {
  const ways = ['Have him seen by a vet', 'He should be seen by your vet', 'He needs to be seen by a vet', 'He must be seen', 'Get to a vet', 'Get him to the vet', 'Take Biscuit to the vet', 'Call your vet', 'See a vet', 'Go to the emergency clinic', 'He needs a vet', 'A vet should look at him', 'Bring him in', 'Book a vet visit', 'Speak to your vet', 'Let your vet know', 'Your vet will want to see him', 'He needs veterinary care', 'Consider a vet visit']
  const now = ['now', 'right now', 'immediately', 'right away', 'straight away', 'straightaway', 'at once', 'tonight', 'ASAP', 'as soon as possible', 'as soon as you can', 'within the hour', 'within the next few hours', 'in the next few hours', 'in the next hour', 'in the next 24 hours', 'within 2 hours', 'this minute', 'urgently', 'promptly', 'without delay', 'and do not wait']
  const today = ['', 'today', 'this morning', 'in the morning', 'on Monday', 'this afternoon', 'first thing', 'tomorrow', 'this week', 'if it happens again', 'if you are worried', 'when you can']
  for (const w of ways) {
    for (const t of now) for (const s of [`${w} ${t}.`, `If he can't pee, ${w.toLowerCase()} ${t}.`]) assert.equal(vetCallIn(['He may have a blockage.', s]), 'Call your vet now.', s)
    for (const t of today) assert.match(String(vetCallIn(['He has not eaten since Dec 1.', `${w} ${t}`.trim() + '.'])), /^Call your vet (?:today|now)\.$/, `${w} ${t}`)
  }
  for (const s of ['Go in tonight.', "That can't wait until Monday.", 'Every hour matters.', 'He could die without help.', 'He needs surgery now.', 'A blocked cat can die within a day.']) assert.equal(vetCallIn([s]), 'Call your vet now.', s)
})

Deno.test('a vet call is kept however it is put, never softer, and none is made up', () => {
  const NOW = 'Call your vet now.', TODAY = 'Call your vet today.'
  const says = (want: string | null, ...replies: string[]) => { for (const t of replies) assert.equal(vetCallIn(t.split(' || ')), want, t) }
  says(NOW,
    "A cat that hasn't eaten for a day can develop fatty liver, so call your vet now.", "This can be an emergency || A male cat that can't pass urine may have a urinary blockage, so take Biscuit to a vet now.",
    'Take Biscuit to the vet now. || Straining with nothing coming out can mean a urinary blockage.', 'Seek veterinary care immediately. || This can be bloat.', 'Rush him to the nearest emergency clinic.',
    'If he is not peeing, go to an emergency vet now.', "Don't give him food, and call your vet now.", 'Get him to a vet as soon as possible.', 'Get him to a vet straightaway.', 'Call your vet in the next hour.', 'Hold off on food and call your vet now.', 'Call the number your vet gave you now.', 'Bring him in right away.', 'Do not hold off on calling your vet.', 'There is no need to wait before calling your vet.', 'Get help now.', 'No, dogs should not eat grapes.', 'Grapes are bad for dogs.', 'He needs treatment right away.', 'No, grapes are not safe for dogs.', 'Call your vet ASAP.', 'He should be seen tonight.', 'See a vet within the hour.', "Don't wait, call your vet.", "Don't wait to call your vet.",
    'No, lilies are very toxic to cats. || Even a little pollen can cause kidney failure.', 'Onions are poisonous to dogs and cause anemia.', 'It could be bloat, so get Biscuit seen right away.', 'No need to panic, but this is urgent.', "He can't pee and needs an emergency vet.", "This can't wait, call a vet.", "He isn't eating, urgent care is best.", 'The vet saw him on Dec 1. Call your vet now.')
  says(TODAY,
    'Call your vet today || Biscuit has not eaten since Dec 1, and cats can develop fatty liver when they stop eating.', 'A vet should see him today.', 'Have a vet look at him today.', 'Get him in to the vet today.', 'Let your vet know today.', 'Biscuit needs a vet visit today.', 'This needs a same-day vet visit.', 'Book a vet visit today.', 'Not eating for two days needs a vet visit.', 'No need to panic but call your vet today.', 'Hold off on food until you reach your vet.', 'He needs to be examined today.', 'Take him in today.', 'Your vet said to bring him back if he stops eating, so bring him back today.', 'Call your vet.', "He can't pee and needs a vet.", 'Call your vet today if he keeps vomiting.')
  // Named softly, it is still today: an unknown reason is never the quiet one.
  says(TODAY, 'If it happens again, call your vet.', 'If he keeps vomiting, talk to your vet.', 'A vet can check for an infection.')
  says(null,
    'It is pancreatitis.', 'He vomited 3 times since the vet visit.', 'The vet checked him on Dec 1.', 'The vet said it was a virus.', 'You called your vet on Dec 2.', 'He went to an emergency vet on Dec 2.', 'He was seen by the vet on Dec 1.', 'You logged a call to the vet on Dec 2.', 'No need to call your vet.', "He doesn't need a vet.",
    'You can wait to call your vet.', 'This is nothing that needs a vet.', "It isn't an emergency.", 'Chicken is not toxic to dogs.', 'Blood can be seen in the photo.')
  // What a vet said about now is not a past visit (CUL-3595). Where he was seen is.
  says(NOW,
    'Your vet said this is urgent.', 'The vet said this is an emergency.', "Your vet said it can't wait.", 'Your vet was right that lilies are deadly to cats.', 'The vet mentioned onions are toxic.', 'The clinic said to come back as soon as possible.',
    'This is not something that can wait.', 'It is not one to wait on. || He is not a dog who should wait.', "This isn't something you can wait out.", 'Nothing here can wait.')
  says(NOW, 'Your vet said the emergency room is best for him.', 'The vet said emergency room if he vomits again.', 'The clinic says emergency visit.', 'Your vet said a visit to the emergency room is best.')
  says(TODAY, 'Your vet said to come back if he vomits again.', 'The vet said to bring him in.')
  says(null, 'The emergency vet saw him on Dec 3.', 'You took him to the emergency vet on Dec 3.', 'The vet saw him after the emergency visit on Dec 3.', 'The vet saw him at the emergency clinic on Dec 3.', "The vet said it isn't urgent.", 'The vet did surgery on Dec 3.', 'He ate and could wait for dinner.')
})

Deno.test('the note a look-up returned reaches the check, and so does the question', async () => {
  assert.match(JSON.stringify(await reply('Vet diagnosed IBD', 'He was diagnosed with IBD.')), /diagnosed with IBD/)
  assert.doesNotMatch(JSON.stringify(await reply('threw up', 'He was diagnosed with IBD.')), /IBD/)
  // The headline has no full stop, so only its own words are its own.
  assert.doesNotMatch(JSON.stringify(await reply('has IBD', 'Your note mentions IBD', 'It is IBD.')), /IBD/)
  assert.match(JSON.stringify(await reply(null, 'Pancreatitis is inflammation of the pancreas.', '', true)), /inflammation/)
})

// The Signal's summary screens the same thing with its own list. Editing that file deploys the Signal, so the
// two are held together here: a name added there is screened here, or left out below with its reason.
const LEFT_OUT: Record<string, string> = {
  'foreign body': 'how a photo read describes what is in the vomit',
  disease: 'no name: "can be a sign of a serious disease, call your vet" is a warning',
  illness: 'no name, as above', disorder: 'no name, as above', syndrome: 'no name, as above',
  'diagnos\\w*': 'no name: "a diagnosis needs an exam"; `illness.ts` reads it as whose words they are',
  unwell: 'how the pet seemed, not an illness', 'under the weather': 'as unwell', 'off colou?r': 'as unwell',
  '\\bsick\\b': 'the app\'s own word for vomited',
}

/** Splits a pattern on its top-level bars, then spells each piece out. */
function spellings(p: string): string[] {
  let depth = 0
  let cur = ''
  const out: string[] = []
  for (const ch of p) {
    if (ch === '(') depth++
    if (ch === ')') depth--
    if (ch === '|' && depth === 0) { out.push(cur); cur = '' } else cur += ch
  }
  return [...out, cur]
}
function expand(p: string): string[] {
  const m = /\(\?:([^()]*)\)(\?)?/.exec(p)
  if (!m) return [p.replace(/\\w\*|\\b/g, '').replace(/(\w)\?/g, '$1')]
  return [...m[1].split('|'), ...(m[2] ? [''] : [])].flatMap((x) => expand(p.slice(0, m.index) + x + p.slice(m.index + m[0].length)))
}

Deno.test("every illness the Signal's summary screens is screened here, or left out for a reason", async () => {
  const src = await Deno.readTextFile(new URL('../generate-signal/summary.ts', import.meta.url))
  const body = /const DISEASE_RE =\s*\/\\b\((.*)\)\\b\/i/.exec(src)?.[1]
  assert.ok(body, 'DISEASE_RE is not where this test reads it')
  const all = spellings(body)
  assert.ok(all.length > 40 && all.includes('pancreatitis'), `read ${all.length} names`)
  for (const p of all) {
    const said = expand(p)
    if (LEFT_OUT[p]) assert.ok(said.some((s) => !namesIllness(`It is ${s}.`)), `${p} is screened here now, so take it out of LEFT_OUT`)
    else for (const s of said) assert.equal(namesIllness(`It is ${s}.`), true, `the Signal screens "${s}" and Ask does not`)
  }
  for (const k of Object.keys(LEFT_OUT)) assert.ok(all.includes(k), `${k} left the Signal's list`)
})

Deno.test('CUL-3627 — an emergency place in what a vet said is no past visit, and one the pet was seen at is', () => {
  for (const t of ['Your vet said he is best taken to the emergency vet.', 'Your vet said the emergency clinic was the place for him.', 'The vet thought he should have been taken to the emergency vet.', 'Your vet recommended the emergency room.', 'Your vet saw him and wrote that he is best taken to the emergency vet.', 'Your vet saw him and ordered him to be taken to the emergency vet.', 'Your vet saw him and insisted he be taken to an emergency clinic.', 'Your vet saw him and the plan was for him to be taken to the emergency vet.']) assert.equal(vetCallIn([t]), 'Call your vet now.', t)
  for (const t of ['He went to the emergency vet on Dec 1.', 'Your vet saw him on Dec 1.', 'Your vet said he weighed 12 lb.', 'You noted he was seen at the emergency vet on Dec 1, and your vet saw him after.', 'Your vet said he was taken to the emergency vet.']) assert.notEqual(vetCallIn([t]), 'Call your vet now.', t)
})
