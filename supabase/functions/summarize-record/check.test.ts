// The checker (CUL-3338; spec §9 criterion 17). Each rule is met by a draft that breaks only it.

import { assert, assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts'
import { CAUSE_LINE, checkDraft, drawnIssues, leadIssues, linesOf } from './check.ts'
import { buildSheet, matching, type Sheet, textOf, type Warning } from './facts.ts'
import { secondLookRequest, writerInput } from './model.ts'
import { NOW, Pet, randomPet, TZ, WARNINGS } from './pets.testutil.ts'
import { CHAPTER_FRAME, FRAME, pronounsFor } from './words.ts'

function sheet(): Sheet {
  const p = new Pet().meals(90, 45, 'Harbor Whitefish Pate').meals(44, 0, 'Fieldstone Rabbit Dry', { rating: 'all' }).signs('vomit', [80, 70, 60, 50, 12, 11, 10, 9])
    .sign('itch', 50).sign('itch', 40, 'Left ear').dose(15).dose(5).weigh(70, 4.3).weigh(8, 4.4).meal(4, 'Fieldstone Rabbit Dry', { rating: 'refused' }).exam('2026-11-14').trial({ startedAt: '2026-11-14' })
  const r = buildSheet(p.record(), { asOfMs: NOW, tz: TZ }, [])
  assert(r.ok)
  return r.sheet
}
const S = sheet()
const GOOD = {
  summary: ['{pet} had {not_eaten}.', 'The record shows {vomit_visit}, and also {vomit_recent}.'],
  more: ["{pet}'s record also lists {new_food_1}.", 'You wrote {note_1}.'],
  notes: [{ fact: 'vomit_peak', text: 'She had {vomit_peak}.' }],
  chapters: [{ id: 'c2', name: 'On {c2_trial}' }],
}
const reasons = (d: unknown): string[] => { const r = checkDraft(S, d); return r.ok ? [] : r.reasons }
const withSummary = (...extra: string[]) => ({ ...GOOD, summary: [...GOOD.summary, ...extra] })

Deno.test('a good draft passes and is drawn from the facts', () => {
  const r = checkDraft(S, GOOD)
  assert(r.ok, JSON.stringify(r))
  assertEquals(r.lines[0].text, 'Juniper had 1 meal refused from Dec 8 to 21 (29 meals logged).')
  assertEquals(r.lines[2].text, 'Juniper’s record also lists a food first logged on Nov 7.')
  assertEquals(r.lines[3], { text: 'You wrote “Left ear” about an itch on Nov 11.', also: CAUSE_LINE.food })
  assertEquals(r.quotes.map((q) => q.quote), ['Left ear'])
  assertEquals(r.answer.chapters, [{ from: '2026-11-14', to: '2026-12-21', name: 'On the diet trial', caveat: CAUSE_LINE.trial }])
  // Every number the owner can tap carries its count and its entries.
  const tapped = r.answer.summary.flat().filter((s) => s.n !== undefined)
  assertEquals(tapped.map((s) => s.t), ['1 meal refused', '29 meals', '4 vomits', '3', '8', '4 vomits', '8'])
  assert(tapped.every((s) => s.src && s.fact))
})

Deno.test('criterion 17: one number, date or name outside the facts refuses the whole draft', () => {
  for (const bad of [
    '{pet} had {itch_total}, 4.', '{pet} had four of {itch_total}.', '{pet} had {itch_total} twice.', '{pet} had both and a dozen {itch_total}.', '{pet} had ４ and {itch_total}.', '{pet} had ② and {itch_total}.', '{pet} had IV, {itch_total}.',
    '{pet} had {itch_total} on Dec 3.', '{pet} had {itch_total} in May.', '{pet} had {itch_total} on Monday.', '{pet} had {itch_total} at noon.', '{pet} had {itch_total} last week.',
    'Nyx had {itch_total}.', 'Apoquel, and {itch_total}.', '{pet} had chicken and {itch_total}.', 'Dr Lee noted {itch_total}.',
    '{pet} had {itch_totals}.', '{pet} had {vomit_count}.', '{pet} had {c2_trial}.', '{pet} had { itch_total }.', '{pet} had {ITCH_total}.', '{pet} had {{itch_total}}.',
  ]) {
    assert(reasons(withSummary(bad)).length > 0, bad)
    assert(reasons({ ...GOOD, more: [bad] }).length > 0, bad)
    assert(reasons({ ...GOOD, notes: [{ fact: 'vomit_peak', text: bad.replace('{itch_total}', '{vomit_peak}') }] }).length > 0, bad)
  }
})

Deno.test('criterion 18: no comfort, direction, cause, excuse or softening has a word to say it with', () => {
  for (const bad of [
    '{pet} is fine, with {itch_total}.', '{pet} is better, and had {itch_total}.', '{pet} only had {itch_total}.', '{pet} had just {itch_total}.', '{pet} had fewer, {itch_total}.', '{itch_total} is down.', '{itch_total} is good news.', '{pet} is doing well, {itch_total}.',
    'There is nothing to worry about, {itch_total}.', '{pet} has not had {itch_total}.', '{pet} had no more {itch_total}.', "{pet} hasn't had {itch_total}.", '{pet} never had {itch_total}.', '{pet} still had {itch_total}.', '{itch_total} has stopped.', '{itch_total} was mild.',
    '{itch_total} was because of the food.', '{itch_total} came from the food.', 'Since the food, {pet} had {itch_total}.', '{pet} had {itch_total} after eating.', 'The medicine helped {itch_total}.', '{itch_total}, so the trial works.',
    '{pet} was picky, with {not_eaten}.', '{pet} was full, and had {not_eaten}.', '{pet} left {not_eaten} by choice.', '{not_eaten} can wait.', '{itch_total} is worth a mention at the next visit.', '{pet} is healthy and had {itch_total}.',
  ]) assert(reasons(withSummary(bad)).length > 0, bad)
})

Deno.test('each rule, alone', () => {
  const broke = (d: unknown, why: RegExp) => { const r = reasons(d); assert(r.length > 0 && r.every((x) => why.test(x)), `${why}: ${JSON.stringify(r)}`) }
  broke(withSummary('{pet} had {nothing_here}.', ), /is not a slot|names no fact/)
  broke(withSummary('{pet} had {itch_total} and {nothing_here}.'), /is not a slot/)
  broke(withSummary('{pet} had {itch_total}'), /one full stop/)
  broke(withSummary('{pet} had {itch_total}. The record shows {vomit_visit}.'), /one full stop/)
  broke(withSummary('{pet} had {itch_total}?'), /one full stop|"\?"/)
  broke(withSummary('{pet} quietly had {itch_total}.'), /"quietly" is not an allowed word/)
  broke(withSummary('He had {itch_total}.'), /"he" is not an allowed word/)
  broke(withSummary('The record is here.'), /names no fact/)
  broke(withSummary('{pet} is here.'), /names no fact/)
  broke(withSummary('{pet} had {itch_total}, and the record lists {new_food_1}.'), /shares a sentence/)
  broke(withSummary('{pet} had {weight}, and also {medicine_1}.'), /shares a sentence/)
  broke(withSummary('{pet} had {not_eaten}, and also {trial_1}.'), /shares a sentence/)
  broke(withSummary('{pet} had {itch_total} with {vomit_total}.'), /"with" is not an allowed word/)
  broke(withSummary('{pet} had {itch_total}, plus {vomit_total}.'), /"plus" is not an allowed word/)
  broke(withSummary('You wrote {itch_total}.'), /not an allowed word/)
  broke(withSummary('You wrote {note_1}, and {itch_total}.'), /only before notes/)
  broke(withSummary('{pet} had {itch_total} and {itch_total}.'), /used twice/)
  broke(withSummary('{pet} had {itch_total}, {vomit_recent}, {vomit_total}, {vomit_visit}, and {vomit_peak}.'), /too many slots/)
  broke(withSummary('The record ' + 'and '.repeat(40) + '{itch_total}.'), /too many words/)
  broke({ ...GOOD, summary: ['{pet} had {vomit_visit}, and {vomit_recent}.'], more: ['{pet} had {not_eaten}.'] }, /must include \{not_eaten\}/)
  broke({ ...GOOD, summary: ['{pet} had {not_eaten}, and {vomit_visit}.'], more: ['{pet} had {vomit_recent}.'] }, /must include \{vomit_recent\}/)
  broke({ ...GOOD, summary: [] }, /summary/)
  broke({ ...GOOD, more: Array(7).fill('{pet} had {itch_total}.') }, /more: needs/)
  broke({ ...GOOD, notes: undefined }, /notes: needs/)
  broke({ ...GOOD, notes: [{ fact: 'itch_total', text: '{pet} had {itch_total}.' }] }, /not one a chart note may use/)
  broke({ ...GOOD, notes: [{ fact: 'vomit_peak', text: '{pet} had {itch_total}.' }] }, /must include/)
  broke({ ...GOOD, notes: [GOOD.notes[0], GOOD.notes[0]] }, /already has a note/)
  broke({ ...GOOD, chapters: [{ id: 'c9', name: 'On {c2_trial}' }] }, /unknown id/)
  broke({ ...GOOD, chapters: [{ id: 'c1', name: 'On {c2_trial}' }] }, /own slots/)
  broke({ ...GOOD, chapters: [{ id: 'c2', name: 'A better time' }] }, /own slots/)
  broke({ ...GOOD, chapters: [{ id: 'c2', name: 'A good time on {c2_trial}' }] }, /not allowed/)
  broke({ ...GOOD, chapters: [{ id: 'c2', name: '5 weeks on {c2_trial}' }] }, /not allowed/)
  broke({ ...GOOD, chapters: [GOOD.chapters[0], GOOD.chapters[0]] }, /named twice/)
  // The one word that would turn two true facts into a cause, with every other word allowed.
  broke(withSummary('{pet} had {itch_total} after {vomit_total}.'), /"after" is not an allowed word/)
  // The lead's checker is asked too, and says so beside the word list.
  assert(reasons(withSummary('{pet} had {itch_total}, and is better.')).some((x) => /the words around the slots hold banned words/.test(x)))
  for (const junk of [null, 'x', 7, [], {}, { summary: 'x' }, { ...GOOD, summary: [7] }, { ...GOOD, notes: ['x'] }, { ...GOOD, chapters: [null] }]) assert(reasons(junk).length > 0, JSON.stringify(junk))
})

Deno.test('CUL-3585: no fact is made the subject of another', () => {
  for (const bad of ['{vomit_total} is {vomit_recent}.', '{weight} had {vomit_total}.', '{itch_total} has {vomit_total}.', '{itch_total}, was {vomit_total}.', '{itch_total} and had {vomit_total}.', '{itch_total} has been {weight}.', '{pet} is {vomit_total}.', 'The record is also {vomit_total}.', '{pet} had {itch_total} and is {vomit_total}.', '{itch_total} here has {vomit_total}.', '{itch_total} there had {vomit_total}.', '{itch_total} here are {vomit_total}.', '{itch_total} there were {vomit_total}.', '{itch_total} was logged {vomit_total}.']) {
    const r = reasons(withSummary(bad))
    assert(r.length > 0 && r.every((x) => /subject of its own|straight before/.test(x)), `${bad} ${JSON.stringify(r)}`)
  }
  for (const ok of ['{pet} had {itch_total}, and the record shows {vomit_total}.', '{pet} had {itch_total} and also had {vomit_total}.', 'The record holds {itch_total} and lists {vomit_total}.', 'There were {itch_total}, and there was {vomit_total}.', 'Here is {itch_total}.', '{pet} was {weight}.', 'She had {itch_total}, and she had {vomit_total}.', "{pet}'s record shows {itch_total}.", '{itch_total}, and also {vomit_total}.', '{vomit_total} was logged.', '{pet} had {itch_total}, and {vomit_total} was also logged.', 'There have been {itch_total}.', '{itch_total} and {vomit_total} have been logged.', '{itch_total} and {vomit_total} are logged here.', '{itch_total}, and there are {vomit_total}.']) assertEquals(reasons(withSummary(ok)), [], ok)
})

Deno.test('CUL-3585: what no summary may leave out is in every answer, in the first part, and no model sees it', () => {
  const p = new Pet().meals(60, 0).signs('itch', [20, 9]).sign('vomit', 3, 'Bright red blood in it').sign('other', 2, 'Seizure').dose(5).dose(1, 'Motozol', 'refused')
  const r = buildSheet(p.record(), { asOfMs: NOW, tz: TZ }, [])
  assert(r.ok)
  const c = checkDraft(r.sheet, { summary: ['{pet} had {itch_recent}, and {vomit_recent}.'], more: ['The record also lists {medicine_1}.'], notes: [], chapters: [] })
  assert(c.ok, JSON.stringify(c))
  const drawn = c.answer.summary.map((l) => l.map((s) => s.t).join(''))
  assertEquals([drawn[0], ...drawn.slice(2)], [
    'Your notes mention blood (last on Dec 18).', '1 note on a symptom on Dec 18 isn’t in this summary.', '1 dose refused, on Dec 20, from Dec 8 to 21 (2 doses logged), with no dose logged on a day after Dec 20.', '1 entry under Other on Dec 19.', CAUSE_LINE.medicine,
  ])
  // Said once, in the first part, for what stands under it too.
  assertEquals(c.answer.more.length, 1)
  const sent = JSON.stringify([c.lines, writerInput(r.sheet), secondLookRequest(c.lines, [])])
  assert(!/notes mention|in this summary|under Other|dose refused|Seizure|Bright red/.test(sent), 'a line of the app’s own was sent')
  assertEquals(c.lines.length, 2)
  assertEquals(c.facts.filter((f) => f.id.startsWith('told_')).map((f) => f.id), ['told_notes', 'told_blood', 'told_doses', 'told_other'])
  // A cause line only the app's own lines bring is not sent either.
  const bare = checkDraft(r.sheet, { summary: ['{pet} had {itch_recent}, and {vomit_recent}.'], more: [], notes: [], chapters: [] })
  assert(bare.ok)
  assertEquals([bare.lines.map((l) => l.also), bare.answer.summary.at(-1)![0].t], [[null], CAUSE_LINE.medicine])
})

Deno.test('the lines with no name in them read as English after every opener (CUL-3445)', () => {
  const p = new Pet().meals(60, 0).signs('vomit', [20, 9]).meal(9, 'A').meal(9, 'B').dose(12, 'A').dose(12, 'B')
  const r = buildSheet(p.record(), { asOfMs: NOW, tz: TZ }, [])
  assert(r.ok)
  const c = checkDraft(r.sheet, { summary: ['{pet} had {vomit_recent}.'], more: ['Worth telling your vet about is {new_food_1}.', 'Worth telling your vet about is {medicine_1_start}.', 'The record also lists {medicine_1}, and {medicine_2}.'], notes: [], chapters: [] })
  assert(c.ok, JSON.stringify(c))
  assertEquals(c.lines.slice(1).map((l) => l.text), [
    'Worth telling your vet about is more than one food first logged on Dec 12.', 'Worth telling your vet about is more than one medicine first logged on Dec 9.',
    'The record also lists medicine 1 of 2 first logged on Dec 9, 1 dose logged since then, and medicine 2 of 2 first logged on Dec 9, 1 dose logged since then.',
  ])
})

Deno.test('nobody but the app speaks for the vet or the owner (adversarial pass 1, finding 6)', () => {
  for (const bad of [
    'Your vet wrote {note_1}.', 'Your vet noted {itch_total}.', 'Your vet has been telling {pet} about {itch_total}.', '{pet} is with your vet, and had {itch_total}.', '{itch_total} was worth mentioning to your vet.',
    '{itch_total} is worth telling your vet about.', 'Worth telling your vet about was {itch_total}.', 'The record is worth telling your vet about is {itch_total}.', 'Your record shows {itch_total}.', '{pet} wrote {note_1}.', 'You also noted {itch_total}.', 'You had {itch_total}.',
  ]) assert(reasons(withSummary(bad)).length > 0, bad)
  for (const ok of ['Worth telling your vet about is {itch_total}.', 'Worth telling your vet about are {itch_total}, and {vomit_total}.', 'You also wrote {note_1}.', 'The record holds {note_1}.']) assertEquals(reasons(withSummary(ok)), [], ok)
})

Deno.test('a plain last meal never follows the vet opener, and is said without it (CUL-3457)', () => {
  const p = new Pet().meal(40).meal(20).meal(5).sign('itch', 40)
  for (let a = 60; a >= 0; a--) p.dose(a)
  const built = buildSheet(p.record(), { asOfMs: NOW, tz: TZ }, [])
  assert(built.ok)
  const said = (sheet: Sheet, d: Record<string, unknown>) => { const r = checkDraft(sheet, { summary: ['The record shows {last_meal}, and also {itch_total}.'], more: [], notes: [], chapters: [], ...d }); return r.ok ? [] : r.reasons }
  const usual: Sheet = { ...built.sheet, facts: built.sheet.facts.map((f) => ({ ...f, plain: undefined })) }
  assertEquals(built.sheet.facts.filter((f) => f.plain).map((f) => f.id), ['last_meal'])
  for (const s of ['Worth telling your vet about is {last_meal}.', 'worth telling your vet about are {last_meal}, and {itch_total}.', 'Worth telling your vet about are {itch_total}, and {last_meal}.', 'Worth telling your vet about is {itch_total}, and the record shows {last_meal}.']) {
    for (const d of [{ summary: [s] }, { more: [s] }]) {
      const r = said(built.sheet, d)
      assert(/\{last_meal\} is plain/.test(r[0]) && r.slice(1).every((x) => /must include/.test(x)), JSON.stringify(r))
      assertEquals(said(usual, d), [], 'an owner who logs meals lost the opener')
    }
  }
  // The sentence the reason offers passes, and so does the opener on another fact.
  for (const s of ['The record shows {last_meal}.', 'Worth telling your vet about is {itch_total}.']) assertEquals(said(built.sheet, { more: [s] }), [], s)
})

Deno.test('under a warning a food or medicine carries the cause line with no sign named (finding 1)', () => {
  const warned = { ...S, warned: true }
  const r = checkDraft(warned, { ...GOOD, more: [], summary: [...GOOD.summary] })
  assert(r.ok && r.lines.every((l, i) => i > 1 || l.also === null))
  const bare: Sheet = { ...warned, facts: warned.facts.map((f) => ({ ...f, required: undefined })) }
  const d = { summary: ['Worth telling your vet about is {new_food_1}.'], more: ['{pet} had {medicine_1}.'], notes: [], chapters: [] }
  const under = checkDraft(bare, d), alone = checkDraft({ ...bare, warned: false }, d)
  assert(under.ok && alone.ok)
  assertEquals(under.lines.map((l) => l.also), [CAUSE_LINE.food, CAUSE_LINE.any])
  assertEquals(alone.lines.map((l) => l.also), [null, null])
})

Deno.test('the cause line is code’s: wherever the two stand in one part, once, and never when they do not', () => {
  const lines = (d: unknown) => { const r = checkDraft(S, d); assert(r.ok, JSON.stringify(r)); return r.answer }
  const last = (p: { t: string }[][]) => p[p.length - 1].map((s) => s.t).join('')
  const none = lines({ ...GOOD, more: ['{pet} had {itch_total}.'] })
  assert(!Object.values(CAUSE_LINE).includes(last(none.summary)) && !Object.values(CAUSE_LINE).includes(last(none.more)))
  assertEquals(last(lines(withSummary('The record lists {new_food_1}.')).summary), CAUSE_LINE.food)
  assertEquals(last(lines(withSummary('The record lists {medicine_1}.')).summary), CAUSE_LINE.medicine)
  assertEquals(last(lines(withSummary('The record lists {trial_1}.')).summary), CAUSE_LINE.trial)
  assertEquals(last(lines(withSummary('The record lists {trial_1}, and {new_food_1}.')).summary), CAUSE_LINE.any)
  // The sign is above "Read the rest" and the food below it: both are on screen once it opens.
  assertEquals(last(lines({ ...GOOD, more: ['The record lists {new_food_1}.'] }).more), CAUSE_LINE.food)
  // Said once is enough while nothing new joins.
  const both = lines({ ...withSummary('The record lists {new_food_1}.'), more: ['{pet} had {itch_total}.'] })
  assertEquals(last(both.more).includes('cause'), false)
  const med = S.facts.find((f) => f.id === 'medicine_1_start')!
  assertEquals(lines({ ...GOOD, notes: [{ fact: med.id, text: `The record shows {${med.id}}.` }] }).notes[0].caveat, CAUSE_LINE.medicine)
  assertEquals(lines(GOOD).notes[0].caveat, null)
})

Deno.test('the drawn text is read back: a number no cited fact holds is caught', () => {
  const f = S.facts.find((x) => x.id === 'itch_total')!
  assertEquals(drawnIssues(S, [{ marked: `Juniper had | ${textOf(f)} | .`, facts: [f] }]), [])
  assert(drawnIssues(S, [{ marked: 'Juniper had | 9 itches | .', facts: [f] }]).length > 0)
  assert(drawnIssues(S, [{ marked: 'Juniper had | 1 itch on Oct 3 | .', facts: [f] }]).length > 0)
  assert(drawnIssues(S, [{ marked: 'Juniper had | chicken | .', facts: [f] }]).length > 0)
})

// A month, a weekday, a number word, digits, a whole date, a food, a medicine, and a name with a bar in it.
const NAMES = ['Juniper', 'May', 'June', 'April', 'March', 'Sunday', 'Seven', 'Luna 2', 'Dec 21', 'Chicken', 'Apoquel', 'A|B']
function named(name: string): Sheet {
  const p = new Pet(name).meals(60, 0).signs('vomit', [20, 9]).sign('itch', 9, 'Left ear').meal(7, 'A', { rating: 'refused' }).dose(12).weigh(40, 4.4).weigh(8, 4.4)
  const r = buildSheet(p.record(), { asOfMs: NOW, tz: TZ }, [])
  assert(r.ok)
  return r.sheet
}

Deno.test('whatever a pet is called, every fact can be said of it (CUL-3513)', () => {
  for (const name of NAMES) {
    const s = named(name)
    const shown = name === 'A|B' ? 'your pet' : name
    assertEquals(s.petName, shown)
    assert(textOf(s.facts.find((f) => f.id === 'not_eaten')!).includes('to 21'), 'the fact no longer holds a day')
    assert(s.facts.some((f) => /\b(?:Oct|Nov|Dec) \d+$/.test(textOf(f))), 'no fact ends on a day, so the test is vacuous')
    const owed = s.facts.filter((f) => f.required).map((f) => `{pet} had {${f.id}}.`)
    for (const f of s.facts) for (const say of [`{pet} had {${f.id}}.`, `The record shows {${f.id}}, and {pet} was here.`, `{pet}'s record also lists {${f.id}}.`]) {
      const r = checkDraft(s, { summary: owed, more: [say], notes: [], chapters: [] })
      assert(r.ok, `${name}: ${say} ${JSON.stringify(r)}`)
      assert(r.lines.some((l) => l.text.toLowerCase().includes(shown.toLowerCase())), name)
    }
  }
})

Deno.test('a pet’s name vouches for nothing: what no cited fact holds is refused under every name (CUL-3513)', () => {
  for (const name of NAMES) {
    const s = named(name)
    const f = s.facts.find((x) => x.id === 'not_eaten')!
    assertEquals(drawnIssues(s, [{ marked: ` |  had | ${textOf(f)} | .`, facts: [f] }]), [], name)
    for (const bad of ['7 meals', 'seven meals', '2 meals', '1 meal on 21 May', '1 meal on May 21', '1 meal on Dec 21', '1 meal on Jun 3', '1 meal on Sunday', 'chicken', 'Apoquel', '1 meal at 09:30']) {
      assert(drawnIssues(s, [{ marked: ` |  had | ${bad} | .`, facts: [f] }]).length > 0, `${name}: ${bad}`)
    }
  }
})

Deno.test('a name that reads as a date or a number never stands straight against a fact, and is refused nowhere else (CUL-3513)', () => {
  const say = (name: string, line: string): string[] => {
    const s = named(name)
    assertEquals(s.petName, name)
    const r = checkDraft(s, { summary: s.facts.filter((f) => f.required).map((f) => `{pet} had {${f.id}}.`), more: [line], notes: [], chapters: [] })
    return r.ok ? [] : r.reasons
  }
  const touching = ['{pet} {vomit_total}.', '{pet}{vomit_total}.', 'The record shows {not_eaten} {pet} had.', 'The record shows {vomit_total} {pet} had.', '{vomit_total}{pet}.']
  // Digits at the front are where a list of days would run on: "Oct 22 and 12" (adversarial pass 1).
  const digits = ['12:30 Bug', '4:20am', '50:50 Joe', '2.Pac', '8, the cat', '3) Rex', '3 or Rex', '2 and Blue', '2025 Bug', '7 Up', '21 Savage']
  const dated = ['May', 'June', 'April', 'March', 'Dec 21', 'Sunday', 'Seven', 'Luna 2', ...digits]
  for (const name of dated) for (const line of touching) {
    const why = say(name, line)
    assert(why.length === 1 && /stands straight against a fact/.test(why[0]), `${name}: ${line} ${JSON.stringify(why)}`)
    assert(!why[0].includes(name), 'the reason quotes the name')
  }
  for (const name of ['Juniper', 'Chicken', 'Apoquel']) for (const line of touching) assertEquals(say(name, line), [], `${name}: ${line}`)
  for (const name of [...dated, 'Juniper', 'Chicken', 'Apoquel']) {
    for (const line of ['The record shows {vomit_recent} and {pet} had {not_eaten}.', 'The record shows {not_eaten}, {pet} had {vomit_total}.', "{pet}'s record shows {vomit_total}, and {pet} had {itch_total}.", '{pet}, {vomit_total}.']) assertEquals(say(name, line), [], `${name}: ${line}`)
  }
})

Deno.test('every allowed word is one the vet report lead’s checker lets through, alone and beside every other', () => {
  const all = [...FRAME, ...CHAPTER_FRAME, ...(['male', 'female', 'unknown'] as const).flatMap(pronounsFor)]
  for (const a of all) for (const b of all) assertEquals(leadIssues(`${a} ${b}`), [], `${a} ${b}`)
  // Not vacuous: the second net holds on its own.
  for (const w of ['better', 'fine', 'only', 'because', 'picky', 'five', 'May 3', 'chicken', 'prednisone', 'for now', 'no vomiting']) assert(leadIssues(w).length > 0, w)
})

Deno.test('linesOf covers every string of the answer an owner reads', () => {
  const r = checkDraft(S, GOOD)
  assert(r.ok)
  const all = linesOf(r.answer).map((l) => `${l.text} ${l.also ?? ''}`).join('\n')
  const a = r.answer
  for (const s of [...a.summary, ...a.more, ...a.notes.map((n) => n.body)].flat()) assert(all.includes(s.t.trim()), s.t)
  for (const s of [...a.notes.flatMap((n) => [n.title, n.caveat]), ...a.chapters.flatMap((c) => [c.name, c.caveat])]) if (s) assert(all.includes(s), s)
})

// ── Notes the words left out (CUL-3600, ruled A by the PM 2026-12-30) ─────────────

const drawnLines = (p: Pet, d: Record<string, unknown>, w: readonly Warning[] = []): string[] => {
  const r = buildSheet(p.record(), { asOfMs: NOW, tz: TZ }, w)
  assert(r.ok)
  const summary = [...new Set(r.sheet.facts.filter((f) => f.required).map((f) => `{pet} had {${f.id}}.`))]
  const c = checkDraft(r.sheet, { summary: summary.length > 0 ? summary : [`The record shows {${r.sheet.facts[0].id}}.`], more: [], notes: [], chapters: [], ...d })
  assert(c.ok, JSON.stringify(c))
  assert(!JSON.stringify([writerInput(r.sheet), secondLookRequest(c.lines, w)]).includes('in this summary'), 'the line was sent')
  return [...c.answer.summary, ...c.answer.more].map((l) => l.map((s) => s.t).join(''))
}
const leftOut = (lines: readonly string[]) => lines.filter((l) => l.includes('in this summary'))

Deno.test('CUL-3600: every note on a symptom the words do not quote is counted, whatever it says', () => {
  const p = () => new Pet().meals(50, 0).sign('lethargy', 9, 'Collapsed, gums white, could not stand').sign('vomit', 6, 'Swallowed string, some still hanging out').sign('vomit', 3, 'Yellow foam').sign('itch', 2, 'Clotted fur around the sore').sign('vomit', 1, 'currant jelly')
  const quoting = { more: ['You wrote {note_1}.'] }
  assertEquals(leftOut(drawnLines(p(), {})), ['5 notes on symptoms aren’t in this summary, the last on Dec 20.'])
  // The harmless one quoted: it is not counted, and hides none of the others.
  assert(drawnLines(p(), quoting).some((l) => l.includes('“Yellow foam”')))
  assertEquals(leftOut(drawnLines(p(), quoting)), ['4 notes on symptoms aren’t in this summary, the last on Dec 20.'])
  // Under any warning no note is quoted, and the line stands with no day.
  for (const w of Object.values(WARNINGS)) assertEquals(leftOut(drawnLines(p(), {}, [w])), ['5 notes on symptoms aren’t in this summary.'])
  assertEquals(leftOut(drawnLines(new Pet().meals(50, 0).sign('vomit', 3, 'odd'), {})), ['1 note on a symptom on Dec 18 isn’t in this summary.'])
  assertEquals(leftOut(drawnLines(new Pet().meals(50, 0).sign('vomit', 3, 'odd'), {}, [WARNINGS.weight])), ['1 note on a symptom isn’t in this summary.'])
  // All quoted, blank, or none at all: nothing is left out.
  assertEquals(leftOut(drawnLines(new Pet().meals(50, 0).sign('vomit', 3, 'Yellow foam').sign('vomit', 2, '  \n '), quoting)), [])
})

Deno.test('CUL-3600: one quoted on the chart alone is still counted, and blood is said first', () => {
  const p = new Pet().meals(50, 0).signs('vomit', [7, 6, 5]).sign('vomit', 4, 'Yellow foam').sign('vomit', 3, 'blood')
  const lines = drawnLines(p, { notes: [{ fact: 'vomit_peak', text: '{pet} had {vomit_peak}, and {note_1}.' }] })
  assertEquals([lines[0], leftOut(lines)], ['Your notes mention blood (last on Dec 18).', ['2 notes on symptoms aren’t in this summary, the last on Dec 18.']])
})

Deno.test('CUL-3600, 4: notes on meals, doses, weigh-ins and formed stools are counted by themselves, with no day', () => {
  const p = new Pet().meals(50, 0).meal(3, undefined, { note: 'threw up after' })
  assertEquals(leftOut(drawnLines(p, {})), ['1 note on a meal isn’t in this summary.'])
  p.dose(2).weigh(2, 4).sign('stool_normal', 1, 'strained').meal(1, 'Bites', { treat: true, note: 'gulped' }).sign('other', 1, 'Seizure').sign('vomit', 5, 'odd')
  for (const e of p.entries) if (e.dose || e.kg) e.note = 'x'
  assertEquals(leftOut(drawnLines(p, {})), ['1 note on a symptom on Dec 16 isn’t in this summary.', '5 notes on meals, treats, doses, weigh-ins and stools aren’t in this summary.'])
})

Deno.test('CUL-3600: over 200 records the number is every unquoted note, opens exactly those, and travels where an older phone reads the words alone', () => {
  let tried = 0, quoted = 0
  for (let seed = 1; seed <= 200; seed++) {
    const p = randomPet(seed)
    p.entries.forEach((e, i) => { if ((i + seed) % 9 === 0) e.note = ['Collapsed', ' ', 'Yellow foam', 'x'][(i + seed) % 4] })
    const r = buildSheet(p.record(), { asOfMs: NOW, tz: TZ }, seed % 4 === 0 ? [WARNINGS.weight] : [])
    if (!r.ok) continue
    const required = r.sheet.facts.filter((f) => f.required), note = r.sheet.facts.find((f) => f.quote)
    const pieces = required.map((f) => `{${f.id}}`), summary: string[] = []
    while (pieces.length > 0) summary.push(`The record shows ${pieces.splice(0, 2).join(', and ')}.`)
    const c = checkDraft(r.sheet, { summary: summary.length > 0 ? summary : [`The record shows {${r.sheet.facts[0].id}}.`], more: note && seed % 2 ? [`You wrote {${note.id}}.`] : [], notes: [], chapters: [] })
    assert(c.ok, `${seed} ${JSON.stringify(c)}`)
    const said = new Set(c.quotes.map((q) => q.event_id))
    quoted += said.size
    const noted = p.entries.filter((e) => e.note?.trim() && e.type !== 'other')
    const isSign = (t: string) => ['vomit', 'itch', 'diarrhea', 'cough'].includes(t)
    for (const [of, want] of [['symptom', noted.filter((e) => isSign(e.type) && !said.has(e.id))], ['ordinary', noted.filter((e) => !isSign(e.type))]] as const) {
      const seg = c.answer.summary.flat().find((s) => s.later?.src.what === 'notes' && s.later.src.of === of)
      assertEquals(seg !== undefined, want.length > 0)
      if (!seg) continue
      tried++
      assertEquals([seg.n, seg.src], [undefined, undefined])
      assertEquals([seg.later!.n, Number(seg.t.replace(/,/g, '').match(/^\d+/)![0])], [want.length, want.length])
      assertEquals(matching(seg.later!.src, p.entries, TZ).map((e) => e.id).sort(), want.map((e) => e.id).sort())
    }
  }
  assert(tried > 250 && quoted > 40, `${tried} ${quoted}`)
})
