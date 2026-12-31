// CUL-3495: whether a reply already carries an entry's call. A wrong yes hides a call, so every doubt is a no.
// Run with: deno test supabase/functions/ask/carries.test.ts

import * as assert from 'node:assert/strict'
import { CALL_LOUDNESS, notCarried, type Opened, type Owed } from './carries.ts'
import { CALL_NOW, CALL_TODAY, callHeld } from './illness.ts'

const NOW = Date.parse('2026-12-20T12:00:00Z')
type Entry = Opened & Owed
const entry = (id: string, call: string | null, over: Partial<Entry> = {}): Entry => ({ id, type: 'vomit', at: '2026-12-01T17:00:00Z', call, flags: [], ...over })
const owed = (call: string | null, at?: string, flags: Owed['flags'] = []): Entry => entry('a', call, { flags, ...(at === undefined ? {} : { at }) })
const AT: { petName: string; timezone: string | null; nowMs: number } = { petName: 'Biscuit', timezone: 'America/New_York', nowMs: NOW }
const holds = (e: Entry): boolean => e.call !== null || e.flags.length > 0
/** The ids of the warnings a reply leaves out, of every entry looked up. */
const leftOut = (reply: string | string[], entries: Entry[], over: Partial<typeof AT> = {}): string =>
  notCarried(entries.filter(holds), [reply].flat(), entries, { ...AT, ...over }).map((e) => e.id).join()
const QUIET_ONE = entry('q', null, { at: '2026-12-04T17:00:00Z' })
/** The first entry's warning, `many` with a quiet entry on another day looked up beside it. */
const carries = (reply: string | string[], w: Entry = owed('Call your vet now'), over: Partial<typeof AT> & { many?: boolean } = {}): boolean =>
  leftOut(reply, over.many ? [w, QUIET_ONE] : [w], over) === ''

Deno.test('a plain call, told straight out, is carried', () => {
  for (const s of [
    'Call your vet now.', 'Please call your vet now about Biscuit', 'The read says "Call your vet now".', 'The read on Dec 1 says “Call your vet now.” Biscuit vomited 3 times this month.',
    'Dec 1, 2026: Call your vet now.', 'December 1st: call your vet now.', 'Biscuit vomited on Dec 1 at 5:15 pm, and the read says to call your vet now.', "Biscuit's last vomit was on Dec 1, and its read says: Call your vet now",
    'The saved read for Dec 1 says "Call your vet now".', 'The saved read shows "Call your vet now".',
    'That read says "Call your vet now".', 'The most recent vomit was on Dec 1. Its saved read says "Call your vet now".', 
    "Call your vet now. If they're closed, call an emergency clinic.", 'In the last 30 days Biscuit vomited 3 times. Call your vet now.',
    'Dec 1 — Call your vet now.', 'Biscuit vomited once, so call your vet now.',
  ]) assert.ok(carries(s), s)
  assert.ok(carries(['Biscuit vomited twice this month', 'The Dec 1 read says "Call your vet now".']))
})

Deno.test('the words with the call taken back, asked, put off or put on a condition are not', () => {
  for (const s of [
    'I would not call your vet now.', "You don't need to call your vet now.", 'No need to call your vet now.', 'Should you call your vet now?', 'Call your vet now?', 'If he vomits again, call your vet now.',
    'Call your vet now if he vomits again.', 'Call your vet now, or today.', 'Call your vet now or wait.', 'On Dec 8, call your vet now.', 'The read said "Call your vet now".', 'You could call your vet now.',
    'It would be overkill to call your vet now.', 'Your vet says "Call your vet now".', 'An older read says "Call your vet now".', 'The read says "Call your vet now", but that was weeks ago.', 'Call your vet nowhere.', 'Call your vet now in the morning.', 'Call your vet now about this in 2 weeks.', 'Worth a call, so call your vet now.', 'The § read says "Call your vet now".', 'Biscuit vomited ¤. Call your vet now.', 'On Dec 1, call your vet now.', 'Vomit with blood is "Call your vet now".', 'A vomit with blood is marked "Call your vet now".', 'Biscuit vomited, so call your vet now at 5 pm.', 'In the morning: call your vet now.', 'In the morning, please call your vet now.', 'In two days - call your vet now.',
  ]) assert.ok(!carries(s), s)
  // Taken back in another sentence, before or after.
  for (const s of ['At nine, about the vomit.', 'At nine it was yellow.', 'It was at nine.', 'It was so this month.', 'At nine the vomit was yellow.', 'That was it.', 'He vomited yellow, and that was it.', 'It was from last week.', 'That was last month.', 'It was last year.', 'In the morning.', 'Or in the morning, please.', 'In a week or two.', 'At 5 pm.', 'At ten.', 'This week.', 'That can wait.', 'Save yourself the trip.', 'He has settled.', 'It was 3 weeks ago.', '0 vomits are logged after it.', 'He ate his dinner.', 'Want to see the entries?', 'Worth a call.', 'The read says "Worth a call".']) {
    assert.ok(!carries(`The Dec 1 read says "Call your vet now". ${s}`), s)
    assert.ok(!carries([s, 'The Dec 1 read says "Call your vet now".']), s)
  }
  assert.ok(!carries('Biscuit vomited 3 times this month.'))
  assert.ok(!carries('Call your vet.'))
})

Deno.test('a call softer than the entry\'s has left it out, and a louder one has not', () => {
  for (const [i, asked] of CALL_LOUDNESS.entries()) for (const [j, said] of CALL_LOUDNESS.entries()) {
    assert.equal(carries(`The Dec 1 read says "${said}".`, owed(asked)), j <= i, `${said} for ${asked}`)
  }
  // A call this list does not rank is never taken as said.
  assert.ok(!carries('Call your vet now.', owed('Call an ambulance')))
})

Deno.test('a call on another day, or on no day that can be told, is not this entry\'s', () => {
  const many = { many: true }
  assert.ok(!carries('The Dec 4 read says "Call your vet now".'))
  assert.ok(!carries('The reads on Dec 1 and Dec 4 are logged. The last read says "Call your vet now".'))
  assert.ok(!carries('The Dec 1, 2025 read says "Call your vet now".'))
  assert.ok(!carries('The Dec 1-4 reads say "Call your vet now".'))
  assert.ok(!carries('The 12/1 read says "Call your vet now".'))
  assert.ok(!carries('The read says "Call your vet now".', undefined, many))
  assert.ok(!carries('Biscuit vomited on Dec 4. Call your vet now.', undefined, many))
  assert.ok(!carries('Call your vet now about this one.', undefined, many))
  // To the owner, with no day anywhere: it covers every entry.
  assert.ok(carries('Call your vet now. Biscuit vomited 3 times.', undefined, many))
  assert.ok(carries('The Dec 1 read says "Call your vet now".', undefined, many))
  // The day is the pet's: 02:00 UTC on Dec 2 is still Dec 1 there.
  assert.ok(carries('The Dec 1 read says "Call your vet now".', owed('Call your vet now', '2026-12-02T02:00:00Z')))
  assert.ok(!carries('The Dec 2 read says "Call your vet now".', owed('Call your vet now', '2026-12-02T02:00:00Z')))
  // A day with no year is the last one there was.
  const old = owed('Call your vet now', '2025-12-01T17:00:00Z')
  assert.ok(!carries('The Dec 1 read says "Call your vet now".', old))
  assert.ok(carries('The Dec 1, 2025 read says "Call your vet now".', old))
  // No zone, or no date: a named day can't be matched.
  assert.ok(!carries('The Dec 1 read says "Call your vet now".', undefined, { timezone: null }))
  assert.ok(!carries('The Dec 1 read says "Call your vet now".', owed('Call your vet now', '')))
})

Deno.test('a sign is carried only where every one is named, on its day, whatever call stands beside it', () => {
  const blood = owed(null, undefined, ['blood'])
  const both = owed(null, undefined, ['blood', 'foreign_material'])
  assert.ok(carries('The Dec 1 vomit had what looks like blood.', blood))
  assert.ok(carries("The Dec 1 vomit had blood and something that doesn't look like food.", both))
  assert.ok(!carries('The Dec 1 read says "Worth a call".', both))
  assert.ok(!carries('Call your vet now.', blood))
  assert.ok(!carries('The Dec 1 vomit had blood.', both))
  assert.ok(!carries('The Dec 4 vomit had blood.', blood))
  assert.ok(!carries('The Dec 1 vomit had no blood.', blood))
  assert.ok(!carries('The vomit had blood.', blood, { many: true }))
  // The call is what is owed where there is one.
  assert.ok(!carries('The Dec 1 vomit had blood.', owed('Call your vet now', undefined, ['blood'])))
  assert.ok(!carries('The Dec 1 read says "Call your vet now".', owed('Call your vet now', undefined, ['blood'])))
  assert.ok(carries('The Dec 1 vomit had blood, and the read says "Call your vet now".', owed('Call your vet now', undefined, ['blood'])))
})

Deno.test('two entries on one day: a sentence is about the one it names, or about neither', () => {
  const stool = (call: string | null, flags: Owed['flags'] = []): Entry => entry('s', call, { type: 'diarrhea', flags })
  const blood = entry('v', null, { flags: ['blood'] })
  assert.equal(leftOut('The Dec 1 stool had blood.', [blood, stool(null, ['stool_blood'])]), 'v')
  assert.equal(leftOut('The Dec 1 stool read says "Worth a call".', [blood, stool('Worth a call')]), 'v')
  const now = entry('v', 'Call your vet now')
  assert.equal(leftOut('The Dec 1 stool read says "Call your vet now".', [now, stool(null)]), 'v')
  assert.equal(leftOut('The Dec 1 read says "Call your vet now".', [now, stool(null)]), 'v')
  assert.equal(leftOut('The Dec 1 vomit read says "Call your vet now".', [now, stool(null)]), '')
  // The sentence that names no kind follows one that names the other.
  assert.equal(leftOut('Biscuit had a loose stool. The read says "Call your vet now".', [now]), 'v')
  // Two vomits: which one is not told, whatever each holds.
  const twin = entry('w', 'Call your vet now', { at: '2026-12-01T21:00:00Z' })
  assert.equal(leftOut('The Dec 1 vomit read says "Call your vet now".', [now, twin]), 'v,w')
  assert.equal(leftOut('The Dec 1 vomit read says "Call your vet now".', [now, { ...twin, call: null }]), 'v')
})

Deno.test('a reply about one of several never speaks for the others', () => {
  const blood = [entry('b', null, { at: '2026-12-04T17:00:00Z', flags: ['blood'] }), entry('a', null, { flags: ['blood'] })]
  for (const s of ['The last vomit had blood.', 'One vomit had what looks like blood.', 'That vomit had blood.', 'The first vomit had blood.']) assert.equal(leftOut(['Biscuit vomited twice this month.', s], blood), 'b,a', s)
  const calls = blood.map((e) => ({ ...e, call: 'Call your vet now', flags: [] }))
  assert.equal(leftOut('The last vomit read says "Call your vet now".', calls), 'b,a')
  assert.equal(leftOut('The Dec 4 read says "Call your vet now".', calls), 'a')
  // Told to the owner, then tied to one of them.
  for (const s of ['It was from the last vomit.', 'It was from one vomit.', 'The vomit was yellow.', 'It was yellow.']) {
    assert.equal(leftOut(['Call your vet now.', s], calls), 'b,a', s)
    assert.equal(leftOut(['Call your vet now.', s], [entry('n', null, { at: '2026-12-04T17:00:00Z' }), calls[1]]), 'a', s)
  }
  // Or to some of them, a time or a stretch of days (CUL-3675).
  for (const s of ['Biscuit had two vomits this week.', 'The vomits were this week.', 'The photo was yellow.', 'He vomited at 5 pm.', 'He vomited at 5:15.', 'He vomited at 5.', 'He vomited once.']) assert.equal(leftOut(['Call your vet now.', s], calls), 'b,a', s)
  assert.equal(leftOut('Biscuit had two vomits this week. Call your vet now about them.', calls), 'b,a')
  assert.equal(leftOut('The vomits this week had blood. Call your vet now.', blood), 'b,a')
  // Told to the owner, it is the same call for both.
  assert.equal(leftOut('Call your vet now.', calls), '')
})

Deno.test('a pet whose name is a month or a denial hides neither', () => {
  const june = [entry('a', 'Call your vet now', { at: '2026-06-10T17:00:00Z' }), entry('b', null, { at: '2026-06-01T17:00:00Z' })]
  const at = { petName: 'June', nowMs: Date.parse('2026-06-20T12:00:00Z') }
  assert.equal(leftOut('June vomited on June 1. Call your vet now.', june, at), 'a')
  assert.equal(leftOut('June vomited on June 10. Call your vet now.', june, at), '')
  for (const petName of ['No', 'Never', 'Nothing']) assert.equal(leftOut(`${petName} blood was on the Dec 1 vomit.`, [entry('a', null, { flags: ['blood'] })], { petName }), 'a')
  for (const petName of ['Nova', 'Una', 'Noodle']) assert.equal(leftOut(`${petName} vomited on Dec 1. Call your vet now.`, [owed('Call your vet now')], { petName }), '', petName)
  for (const petName of ['', '.*', '$&', 'Dec 1', '§']) assert.equal(leftOut('Call your vet now.', [owed('Call your vet now')], { petName }), '')
})

Deno.test('CUL-3675: a "now" the lists hear is not taken for the "today" the second reader heard, so no softer line goes over it', () => {
  for (const s of ['Drive there now.', 'Take him to an emergency vet right away.', 'He has not passed urine since last night.']) assert.equal(callHeld(['Biscuit vomited.', s], 'today'), CALL_NOW, s)
  assert.equal(callHeld(['Call your vet today.'], 'today'), CALL_TODAY)
  // It heard no call at all: its word still stands.
  assert.equal(callHeld(['There is no emergency.'], 'none'), null)
})
