// CUL-3495: whether a reply already carries an entry's call. A wrong yes hides a call, so every doubt is a no.
// Run with: deno test supabase/functions/ask/carries.test.ts

import * as assert from 'node:assert/strict'
import { CALL_LOUDNESS, notCarried, type Owed } from './carries.ts'

const NOW = Date.parse('2026-12-20T12:00:00Z')
const owed = (call: string | null, at = '2026-12-01T17:00:00Z', flags: Owed['flags'] = []): Owed => ({ call, at, flags })
const AT: { petName: string; timezone: string | null; nowMs: number; onlyOne: boolean } = { petName: 'Biscuit', timezone: 'America/New_York', nowMs: NOW, onlyOne: true }
const carries = (reply: string | string[], w: Owed = owed('Call your vet now'), over: Partial<typeof AT> = {}): boolean =>
  notCarried([w], [reply].flat(), { ...AT, ...over }).length === 0

Deno.test('a plain call, told straight out, is carried', () => {
  for (const s of [
    'Call your vet now.', 'Please call your vet now about Biscuit', 'The read says "Call your vet now".', 'The read on Dec 1 says “Call your vet now.” Biscuit vomited 3 times this month.',
    'Dec 1, 2026: Call your vet now.', 'December 1st: call your vet now.', 'Biscuit vomited on Dec 1 at 5:15 pm, and the read says to call your vet now.', "Biscuit's last vomit was on Dec 1, and its read says: Call your vet now",
    'Dec 1 — Call your vet now.', 'Biscuit vomited once, so call your vet now.',
  ]) assert.ok(carries(s), s)
  assert.ok(carries(['Biscuit vomited twice this month', 'The Dec 1 read says "Call your vet now".']))
})

Deno.test('the words with the call taken back, asked, put off or put on a condition are not', () => {
  for (const s of [
    'I would not call your vet now.', "You don't need to call your vet now.", 'No need to call your vet now.', 'Should you call your vet now?', 'Call your vet now?', 'If he vomits again, call your vet now.',
    'Call your vet now if he vomits again.', 'Call your vet now, or today.', 'Call your vet now or wait.', 'On Dec 8, call your vet now.', 'The read said "Call your vet now".', 'You could call your vet now.',
    'It would be overkill to call your vet now.', 'Your vet says "Call your vet now".', 'An older read says "Call your vet now".', 'The read says "Call your vet now", but that was weeks ago.', 'Call your vet nowhere.', 'Call your vet now in the morning.', 'Call your vet now about this in 2 weeks.', 'Worth a call, so call your vet now.', 'In the morning: call your vet now.', 'In the morning, please call your vet now.', 'In two days - call your vet now.',
  ]) assert.ok(!carries(s), s)
  // Taken back in another sentence, before or after.
  for (const s of ['That can wait.', 'Save yourself the trip.', 'He has settled.', 'It was 3 weeks ago.', '0 vomits are logged after it.', 'He ate his dinner.', 'Want to see the entries?', 'Worth a call.', 'The read says "Worth a call".']) {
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
  const many = { onlyOne: false }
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

Deno.test('a sign with no call: every one named, on its day, or a call', () => {
  const blood = owed(null, undefined, ['blood'])
  const both = owed(null, undefined, ['blood', 'foreign_material'])
  assert.ok(carries('The Dec 1 vomit had what looks like blood.', blood))
  assert.ok(carries("The Dec 1 vomit had blood and something that doesn't look like food.", both))
  assert.ok(carries('The Dec 1 read says "Worth a call".', both))
  assert.ok(!carries('The Dec 1 vomit had blood.', both))
  assert.ok(!carries('The Dec 4 vomit had blood.', blood))
  assert.ok(!carries('The Dec 1 vomit had no blood.', blood))
  assert.ok(!carries('The vomit had blood.', blood, { onlyOne: false }))
  // The call is what is owed where there is one.
  assert.ok(!carries('The Dec 1 vomit had blood.', owed('Call your vet now', undefined, ['blood'])))
})
