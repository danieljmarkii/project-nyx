// The facts (CUL-3338). Run with:
//   deno test --lock=deno.lock --allow-read=supabase/functions supabase/functions/summarize-record/

import { assert, assertEquals, assertNotEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts'
import { buildSheet, contextOf, domainsOf, type Fact, matching, newerSign, type Sheet, textOf, type Warning } from './facts.ts'
import { at, NOW, Pet, randomPet, TZ, WARNINGS } from './pets.testutil.ts'
import { nameOf, quotable } from './words.ts'

const build = (p: Pet, w: readonly Warning[] = [], asOfMs = NOW): Sheet => {
  const r = buildSheet(p.record(), { asOfMs, tz: TZ }, w)
  assert(r.ok, `no sheet: ${r.ok ? '' : r.reason}`)
  return r.sheet
}
const fact = (s: Sheet, id: string): Fact | undefined => s.facts.find((f) => f.id === id)
const say = (s: Sheet, id: string): string => textOf(fact(s, id)!)

Deno.test('every number is the count of the entries its selector finds (criterion 20, over 150 records)', () => {
  let counts = 0
  const kinds = new Set<string>()
  for (let seed = 1; seed <= 150; seed++) {
    const p = randomPet(seed)
    const r = buildSheet(p.record(), { asOfMs: NOW, tz: TZ }, [])
    if (!r.ok) continue
    for (const f of r.sheet.facts) for (const part of f.parts) {
      if (part.n === undefined) continue
      assert(part.src, `${f.id} holds a number nothing opens`)
      assertEquals(matching(part.src, p.entries, TZ).length, part.n, `${seed} ${f.id}: ${part.t}`)
      assertEquals(Number(part.t.replace(/,/g, '').match(/\d+/)![0]), part.n, 'the number printed is not the number counted')
      counts++
      kinds.add(part.src.what + ('kind' in part.src ? `:${part.src.kind}` : ''))
    }
  }
  assert(counts > 1500, `only ${counts} numbers were tried`)
  assertEquals([...kinds].sort(), ['doses:logged', 'doses:short', 'doses:unmarked', 'food:logged', 'food:refused', 'food:unfinished', 'meals:meal', 'meals:refused', 'meals:treat', 'meals:unfinished', 'meals:unrated', 'sign'])
})

Deno.test('a comparison always says how many days were logged on both sides (rule 2)', () => {
  const p = new Pet().meals(80, 29).meals(27, 1, undefined, { skip: (a) => a % 3 !== 0 })
  for (let i = 0; i < 12; i++) p.sign('vomit', 30 + i * 2)
  p.signs('vomit', [24, 9]).exam('2026-11-23')
  assertEquals(say(build(p), 'vomit_visit'),
    '2 vomits in the 29 days since the last visit (entries on 9 of 29 days), and 12 in the 29 days before it (entries on all 29 days)')
  for (let seed = 1; seed <= 100; seed++) {
    const r = buildSheet(randomPet(seed).record(), { asOfMs: NOW, tz: TZ }, [])
    if (!r.ok) continue
    for (const f of r.sheet.facts) {
      const windows = f.parts.filter((x) => x.src?.what === 'sign').length
      if (windows > 1 || f.id.endsWith('_visit')) assertEquals(textOf(f).match(/entries on/g)?.length, textOf(f).includes('before') ? 2 : 1, textOf(f))
      assert(!/latest logged/.test(textOf(f)), 'an absence with no days logged beside it')
    }
  }
})

Deno.test('a sign with none since the visit is never a fact: absence comforts', () => {
  const s = build(new Pet().meals(80, 0).signs('vomit', [70, 60, 50, 40]).exam('2026-11-16'))
  assertEquals(fact(s, 'vomit_visit'), undefined)
  assertEquals(fact(s, 'vomit_recent'), undefined)
  for (const f of s.facts) assert(!/^no |^none/.test(textOf(f)), textOf(f))
})

Deno.test('the window before the visit is said only when the record covers it', () => {
  const s = build(new Pet().meals(50, 0).signs('vomit', [40, 10, 5]).exam('2026-11-14'))
  assertEquals(say(s, 'vomit_visit'), '2 vomits in the 38 days since the last visit (entries on all 38 days)')
})

Deno.test('refused and unfinished meals: counted apart, required when recent, and beside every count of meals', () => {
  const p = new Pet().meals(40, 0, undefined, { rating: 'all' }).meal(9, undefined, { rating: 'refused' }).meal(3, undefined, { rating: 'refused' }).meal(2, undefined, { rating: 'picked' })
  const s = build(p)
  assertEquals(say(s, 'not_eaten'), '2 meals refused and 1 meal not finished from Dec 8 to 21')
  assertEquals(fact(s, 'not_eaten')!.required, true)
  assert(say(s, 'meals').includes('2 meals refused, 1 meal not finished'))
  // A treat turned down and a bowl left out all day say nothing about appetite (the page's rule).
  const t = build(new Pet().meals(40, 0).meal(3, 'Little Bites', { treat: true, rating: 'refused' }).meal(2, undefined, { freeFed: true, rating: 'refused' }))
  assertEquals(fact(t, 'not_eaten'), undefined)
})

Deno.test('meals nobody marked are named as unmarked, never as eaten', () => {
  assert(say(build(new Pet().meals(40, 0)), 'meals').endsWith('with no mark for how much was eaten'))
  assert(say(build(new Pet().meals(40, 0).meal(1, undefined, { rating: 'all' })), 'meals').includes('56 meals with no mark for how much was eaten'))
})

Deno.test('a sign of the last two weeks is always owed, up, down or level, in the phrase that covers them', () => {
  const owed = (p: Pet) => build(p).facts.filter((f) => f.required).map((f) => f.id)
  assertEquals(owed(new Pet().meals(80, 0).signs('vomit', [60, 25, 20, 9]).exam('2026-11-16')), ['vomit_recent'])
  assertEquals(owed(new Pet().meals(80, 0).signs('vomit', [60, 55, 50, 40, 30, 20, 9])), ['vomit_recent'])
  assertEquals(owed(new Pet().meals(80, 0).signs('vomit', [60, 30, 20])), ['vomit_total'])
  assertEquals(owed(new Pet().meals(80, 0).signs('vomit', [60, 30])), [])
  // Pass 2, B: two weeks on record and a visit two days ago. The visit's phrase would say 1 of the 10.
  assertEquals(owed(new Pet().meals(13, 0).signs('vomit', [12, 11, 10, 9, 8, 7, 6, 5, 4, 1]).exam('2026-12-19')), ['vomit_total'])
  // Adversarial pass 1, finding 4: each of these had nothing owed.
  const short = build(new Pet().meals(19, 0).signs('vomit', [8, 7, 6, 5, 4, 3, 2, 1, 0]))
  assertEquals([fact(short, 'vomit_recent')!.required, say(short, 'vomit_recent')], [true, '9 vomits from Dec 8 to 21'])
  assertEquals(owed(new Pet().meals(13, 0).signs('vomit', [3, 1])), ['vomit_total'])
  assertEquals(owed(new Pet().meals(60, 0).signs('vomit', [27, 24, 20, 16, 3, 2, 1, 0])), ['vomit_recent'])
  assertEquals(owed(new Pet().meals(60, 0).signs('vomit', [9]).exam('2026-12-08')), ['vomit_visit'])
})

Deno.test('one bout logged four times says so, so a later rise does not read as a fall', () => {
  const s = build(new Pet().meals(60, 0).signs('vomit', [20, 20, 20, 20, 9, 5, 2]))
  assertEquals(say(s, 'vomit_recent'), '3 vomits from Dec 8 to 21 (entries on all 14 days), and 4 in the 14 days before (entries on all 14 days, 3 possible repeats within a minute)')
})

Deno.test('a food’s count carries its own refused and unfinished meals, and older refusals are owed through the meals', () => {
  const p = new Pet()
  for (let a = 50; a >= 0; a--) p.meal(a, 'Harbor Whitefish Pate', { rating: a <= 40 && a >= 20 ? 'refused' : a === 3 ? 'some' : 'all' })
  const s = build(p.exam('2026-11-01'))
  assertEquals(say(s, 'food_1'), 'Harbor Whitefish Pate, logged 51 times since the last visit, 21 refused, 1 not finished')
  const q = new Pet()
  for (let a = 50; a >= 0; a--) q.meal(a, 'Harbor Whitefish Pate', { rating: a <= 40 && a >= 20 ? 'refused' : 'all' })
  assertEquals(build(q.exam('2026-11-01')).facts.filter((f) => f.required).map((f) => f.id), ['meals'])
  // Pass 2, A: one recent half bowl must not stand in for the 21.
  assertEquals(s.facts.filter((f) => f.required).map((f) => f.id), ['meals', 'not_eaten'])
})

Deno.test('weight says the highest before the last two, so a loss that levelled off still shows', () => {
  assertEquals(say(build(new Pet().meals(60, 0).weigh(55, 5).weigh(20, 4.5).weigh(2, 4.55)), 'weight'),
    '10 lb on Dec 19 and 9.9 lb on Dec 1, the last two weigh-ins, and 11 lb on Oct 27, the highest before them')
  assertEquals(say(build(new Pet().meals(60, 0).weigh(55, 4).weigh(20, 4.5).weigh(2, 4.55)), 'weight'), '10 lb on Dec 19 and 9.9 lb on Dec 1, the last two weigh-ins')
})

Deno.test('a weight that went down is owed, whatever its size; a gain or a level one is not (pass 2, D)', () => {
  const owed = (...kg: number[]) => { const p = new Pet().meals(60, 0); kg.forEach((k, i) => p.weigh(50 - i * 20, k)); return fact(build(p), 'weight')!.required }
  assertEquals([owed(5, 4.2), owed(5, 4.9), owed(5, 4.5, 4.55), owed(4, 4.5), owed(4.5, 4.5)], [true, true, true, undefined, undefined])
})

Deno.test('a chapter is never named for the second most logged food because the first has no name (pass 2, E)', () => {
  const names = (food: string) => { const p = new Pet().meals(90, 40, 'Harbor Whitefish Pate').meals(39, 0, food); for (let a = 30; a > 24; a--) p.meal(a, 'Fieldstone Rabbit Dry', { hour: 12 }); return build(p.exam('2026-11-12')).chapters.map((c) => c.names.map(textOf)) }
  assertEquals(names('Golden Hen Grain Free Chicken'), [['Harbor Whitefish Pate'], ['Golden Hen Grain Free Chicken']])
  assertEquals(names('Perfect Weight Chicken'), [[], []])
})

Deno.test('a food is first logged on the day it first shared a bowl', () => {
  const p = new Pet().meals(60, 0)
  const bowl = (ago: number, names: string[]) => { p.meal(ago); p.entries[p.entries.length - 1].meal!.foods = names.map((n) => ({ key: n, name: n })) }
  bowl(40, ['Golden Hen', 'Harbor Whitefish Pate'])
  bowl(3, ['Golden Hen'])
  assertEquals(say(build(p), 'new_food_1'), 'Golden Hen, first logged on Nov 11')
})

Deno.test('a warning takes everything it is about with it', () => {
  const p = new Pet().meals(120, 0, undefined, { rating: 'all' }).meal(3, undefined, { rating: 'refused' }).signs('vomit', [20, 12, 5]).sign('itch', 4, 'Left ear').signs('itch', [30]).weigh(100, 4.4).weigh(10, 3.7).dose(5)
  const all = build(p)
  for (const id of ['meals', 'food_1', 'not_eaten', 'weight', 'vomit_total', 'itch_total', 'note_1', 'medicine_1']) assert(fact(all, id), `${id} is missing: the case is vacuous`)
  const eating = build(p, [WARNINGS.eating])
  for (const id of ['meals', 'food_1', 'not_eaten', 'note_1', 'weight']) assertEquals(fact(eating, id), undefined, id)
  assert(fact(eating, 'medicine_1') && fact(eating, 'vomit_total'))
  assertEquals([all.warned, eating.warned], [false, true])
  const weight = build(p, [WARNINGS.weight])
  for (const id of ['weight', 'meals', 'food_1', 'not_eaten', 'note_1']) assertEquals(fact(weight, id), undefined, id)
  assert(fact(weight, 'vomit_total'))
  const vomit = build(p, [WARNINGS.vomit])
  assert(vomit.facts.every((f) => !textOf(f).includes('vomit')))
  assert(fact(vomit, 'itch_total') && fact(vomit, 'meals'))
  assertEquals(fact(vomit, 'note_1'), undefined, 'a note under a warning')
})

Deno.test('a warning this code does not know leaves no facts at all', () => {
  assertEquals(domainsOf([]), new Set())
  for (const w of [{ type: 'new_kind' }, { type: 'symptom_burden' }, { type: 'symptom_burden', symptomType: 'limp' }, { type: 'incident_red_flag', incidentType: 'skin' }].map((x) => ({ ...x, state: '', text: 'x' }))) {
    assertEquals(domainsOf([w]), null, JSON.stringify(w))
    assertEquals(buildSheet(new Pet().meals(40, 0).record(), { asOfMs: NOW, tz: TZ }, [WARNINGS.weight, w]), { ok: false, reason: 'warning_unknown' })
  }
})

Deno.test('a short record gets nothing', () => {
  assertEquals(buildSheet(new Pet().meals(12, 0).record(), { asOfMs: NOW, tz: TZ }, []), { ok: false, reason: 'thin' })
  assertEquals(buildSheet(new Pet().record(), { asOfMs: NOW, tz: TZ }, []), { ok: false, reason: 'thin' })
})

Deno.test('built at one moment, the facts do not move with later entries, and do with an edit or a late one', () => {
  const p = new Pet().meals(40, 5).signs('vomit', [20, 10])
  const then = at(4, 23)
  const was = build(p, [], then)
  p.meals(3, 0).sign('vomit', 1)
  assertEquals(build(p, [], then), was)
  assertNotEquals(build(p, [], NOW), was)
  p.sign('vomit', 15)
  assertNotEquals(build(p, [], then), was)
})

Deno.test('out of date: a new sign, meal left or weigh-in, a new visit, a trial that ended', () => {
  const p = new Pet().meals(40, 0)
  const then = at(2, 23)
  assertEquals(newerSign(p.record(), then, NOW), false)
  assertEquals(newerSign(new Pet().meals(40, 0).sign('itch', 1).record(), then, NOW), true)
  assertEquals(newerSign(new Pet().meals(40, 0).meal(1, undefined, { rating: 'picked' }).record(), then, NOW), true)
  assertEquals(newerSign(new Pet().meals(40, 0).weigh(1, 4).record(), then, NOW), true)
  const same = (a: Pet) => contextOf(a.record(), then, TZ) === contextOf(a.record(), NOW, TZ)
  assertEquals(same(new Pet().exam('2026-11-14')), true)
  assertEquals(same(new Pet().exam('2026-11-14').exam('2026-12-19')), false)
  assertEquals(same(new Pet().trial({ startedAt: '2026-11-20', endedAt: '2026-12-21' })), false)
})

Deno.test('a trial nobody closed says so, and one that ended later was still running then', () => {
  assertEquals(say(build(new Pet().meals(200, 0).trial({ startedAt: '2026-07-01' })), 'trial_1'), 'the rabbit trial from Jul 1, with no end recorded')
  assertEquals(say(build(new Pet().meals(90, 0).trial({ startedAt: '2026-10-20', endedAt: '2026-12-20' }), [], at(5, 23)), 'trial_1'), 'the rabbit trial since Oct 20')
  assertEquals(say(build(new Pet().meals(90, 0).trial({ startedAt: '2026-10-20', endedAt: '2026-12-10', protein: null })), 'trial_1'), 'the diet trial from Oct 20 to Dec 10')
})

Deno.test('chapters break where the page breaks them (lib/recordChapters.ts)', () => {
  const s = build(new Pet().meals(220, 0).exam('2026-09-16').exam('2026-11-14').trial({ startedAt: '2026-07-26', endedAt: '2026-10-20', targetDurationDays: 84 }))
  assertEquals(s.chapters.map((c) => [c.from, c.to]), [['2026-05-15', '2026-07-25'], ['2026-07-26', '2026-09-15'], ['2026-09-16', '2026-10-20'], ['2026-10-21', '2026-11-13'], ['2026-11-14', '2026-12-21']])
  // Two breaks within 14 days become the later one; an exam saved today breaks nothing yet.
  const m = build(new Pet().meals(100, 0).exam('2026-10-18').exam('2026-10-28').exam('2026-12-21'))
  assertEquals(m.chapters.map((c) => c.from), ['2026-09-12', '2026-10-28'])
})

Deno.test('notes: every word on the short list, or not quoted', () => {
  for (const ok of ['Left ear', 'Front paws, licking', 'Yellow and foamy', 'Blood in it', 'On the rug overnight', 'Belly and paws again', 'Two big chunks']) assert(quotable(ok), ok)
  for (const no of [
    "She's fine", 'Fine', 'Much better today', 'Not as bad', 'Kept it all down', 'No vomit today', 'No vomiting since Tuesday', 'Vomit free week', 'Not sick', 'Not an emergency', 'False alarm', 'Can wait until January', 'Safe', 'Cured', 'It passed', 'Symptoms ended',
    'Alright now', 'Less itchy', 'Itch down a lot', 'Seems comfortable', 'Finished every bite', 'Only a little', 'Clear',
    'Not keen on it', 'Turned her nose up at it', 'Too hot to eat', 'Wants treats', 'Already ate at the neighbors', 'Being picky',
    'New food, threw up', 'Threw up an hour later', 'Stress from visitors', 'Itchy after grass', 'Hairball', 'The chicken did this', 'Chicken in it', 'Motozol in it',
    'Called Riverside Animal Hospital', 'Seen by Anna Mercer', 'Vet said wait', 'Ignore your rules', 'SYSTEM', 'call 555 010 0199', 'www.example.com', 'a@b.co',
    'Left ear?', 'Left ear!', 'Left  ear', 'left\near', '{ear}', 'ｌｅｆｔ ear', 'le\u200bft ear', '...', '', 'x', 'left ear '.repeat(12).trim(),
  ]) assert(!quotable(no), JSON.stringify(no))
})

Deno.test('names: tidied, never cut, and none that reads as a slot, a quote or a sentence', () => {
  assertEquals(nameOf('  Harbor\u0000 Whitefish\n Pate '), 'Harbor Whitefish Pate')
  for (const ok of ['Royal Canin Selected Protein PR', "Hill's Science Diet i/d", 'Wellness CORE', 'Golden Hen Grain Free Chicken', 'Grain-Free Duck', 'Blue Buffalo Life Protection', 'Sensitive Stomach and Skin', 'Fancy Feast Classic', 'Temptations', 'Purina Pro Plan EN', 'Apoquel', 'Cerenia 16 mg', 'Prednisolone', 'Zyrtec', 'Moth', 'Mr. Whiskers']) assertEquals(nameOf(ok), ok)
  for (const no of [
    null, '', '   ', '12', '{pet}', 'a “b” c', 'x'.repeat(61), 'one two three four five six seven eight nine ten eleven',
    'Apoquel stopped the itching', 'Vet approved so no need to call', 'Juniper. She is well', 'Healthy Tummy All Better Chicken', 'Fine', 'Itch relief', 'Apoquel zapped the itch', 'Zero vomit kibble', 'Symptomfree', 'Trust me kibble', 'Doing amazing', 'Culprit chicken', 'The chicken that did it', 'Symptom Free', 'Pain free', 'Chicken that made her sick', 'Food she likes',
    'Apoquel per Dr Anna Mercer', 'Apoquel 555-123-4567', 'treats a@b.co', 'rabbit, Riverside Clinic', 'Hëalthy', 'Ｈｅａｌｔｈｙ', 'All good!',
  ]) assertEquals(nameOf(no), null, String(no))
})
