// CUL-3567: a photo, weight or eating card never asks for less over an incomplete read.
// Run with: deno test --allow-read=supabase/functions supabase/functions/generate-signal/heldAsk.test.ts
//
// The words, case by case, through the real pipeline. A photo's "now" is held on this run's card with
// the dates of the read that said it; a weight or eating card gives its place to the earlier one. The
// rule over random records, judged by the phone's own scale, is lib/incompleteAsk.test.ts.

import { assertEquals, assertStrictEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts'
import { CARRY_MAX_DAYS, runSignalPipeline, templatePayload, type SignalRows } from './pipeline.ts'
import { EMPTY_CARE_RECORD } from './careState.ts'

type Row = Record<string, unknown>
type Entry = { rank: number; text: string; finding: Row }
type Saved = { findings: unknown; generatedAt: string }
const DAY = 86_400_000
const NOW = Date.parse('2026-12-30T12:00:00.000Z')
const DEC = (day: number, hour = 9) => `2026-12-${String(day).padStart(2, '0')}T${String(hour).padStart(2, '0')}:00:00.000Z`

/** One photo's row as PostgREST returns it. `call` null is an earlier-rule read. */
const photo = (at: string, call: 'call_now' | 'call_today' | 'logged' | null, seen: { blood?: true; foreign?: true; stool?: true } = {}): Row => ({
  event_id: `e-${at}`, incident_type: seen.stool ? 'diarrhea' : 'vomit', status: 'completed', contents: null, bile_present: null,
  blood_present: seen.blood && !seen.stool ? 'fresh_red' : 'no', stool_blood_present: seen.stool ? (seen.blood ? 'yes' : 'no') : null,
  foreign_material_present: seen.foreign ? 'yes' : 'no', recommendation: call === 'logged' ? 'monitor' : 'worth_a_call', tier: call,
  engine_flags: call === null ? [] : ['engines_v3_en3'], updated_at: at, call_said_at: null, events: { occurred_at: at },
})
const meal = (at: string, rating: string, food = 'usual'): Row => ({
  id: `m-${at}`, occurred_at: at, occurred_at_confidence: null,
  meals: { food_item_id: food, intake_rating: rating, food_items: { primary_protein: 'chicken', proteins: ['chicken'], food_type: 'meal', format: 'wet', brand: 'Acme', product_name: food } },
})
interface Given { photos?: Row[]; meals?: Row[]; weights?: Row[]; species?: string; missed?: string[]; prior?: Saved | null; now?: number }
function run(g: Given): { row: Entry[]; saved: Saved; signalText: string } {
  const nowMs = g.now ?? NOW
  const p = templatePayload(runSignalPipeline({
    rows: { pet: { name: 'Rex', species: g.species ?? 'cat' }, symptoms: [], meals: g.meals ?? [], activeTrials: [], arrangements: [], timezone: 'UTC', regimens: [], doseEvents: [], incidentAnalyses: g.photos ?? [] } as unknown as SignalRows,
    incompletePulls: g.missed ?? [],
    prior: g.prior ? { ...g.prior, engineFlags: { on: [], readOk: true } } : null,
    priorReadFailed: false, nowMs, engineFlags: { on: ['engines_v3_en8'], readOk: true }, careRecord: EMPTY_CARE_RECORD, careContextFacts: null,
    weightFacts: (g.weights ? { readings: g.weights, dateOfBirth: '2020-01-01' } : null) as never,
  }))
  const row = p.findings as unknown as Entry[]
  return { row, saved: { findings: row, generatedAt: new Date(nowMs).toISOString() }, signalText: p.signalText }
}
const THEN = Date.parse(DEC(29))
const PART = ['incidentAnalyses']
const NOTE = 'This is a read of your logs, not a diagnosis.'
const only = (r: { row: Entry[] }) => {
  assertStrictEquals(r.row.length, 1, JSON.stringify(r.row.map((e) => e.text)))
  return r.row[0]
}

// ── The photo card, word for word ────────────────────────────────────────────

const WORDS: { name: string; before: Row[]; after: Row[]; text: string }[] = [
  {
    name: 'an older photo with blood, and the unread one showed blood too',
    before: [photo(DEC(20), null, { blood: true }), photo(DEC(28), 'call_now', { blood: true })],
    after: [photo(DEC(20), null, { blood: true })],
    text: `Photos you logged of Rex's vomiting have shown possible blood, most recently on December 28 — call your vet now. ${NOTE}`,
  },
  {
    name: 'an older photo with blood, and the unread read raised no photo flag',
    before: [photo(DEC(20), null, { blood: true }), photo(DEC(28), 'call_now')],
    after: [photo(DEC(20), null, { blood: true })],
    text: `Photos you logged of Rex's vomiting have shown possible blood, most recently on December 20. A read on December 28 says to call your vet now. ${NOTE}`,
  },
  {
    name: 'an older photo with blood, and the unread one showed something else',
    before: [photo(DEC(28), 'call_now', { foreign: true })],
    after: [photo(DEC(20), null, { blood: true })],
    text: `Photos you logged of Rex's vomiting have shown possible blood and possible foreign material, most recently on December 28 — call your vet now. ${NOTE}`,
  },
  {
    name: 'a later photo that says today, with blood',
    before: [photo(DEC(28), 'call_now')],
    after: [photo(DEC(30), 'call_today', { blood: true })],
    text: `Photos you logged of Rex's vomiting have shown possible blood, most recently on December 30. A read on December 28 says to call your vet now. A later read, on December 30, says to call your vet today. ${NOTE}`,
  },
  {
    name: 'no photo flag, and the read this run reached is older',
    before: [photo(DEC(20), 'call_today'), photo(DEC(28), 'call_now')],
    after: [photo(DEC(20), 'call_today')],
    text: `The read of Rex's vomit on December 28 says to call your vet now. ${NOTE}`,
  },
  {
    name: 'no photo flag, and the read this run reached is later',
    before: [photo(DEC(28), 'call_now')],
    after: [photo(DEC(30), 'call_today')],
    text: `The read of Rex's vomit on December 28 says to call your vet now. A later read, on December 30, says to call your vet today. ${NOTE}`,
  },
]
for (const c of WORDS) {
  Deno.test(`CUL-3567 photo: ${c.name}`, () => {
    const before = run({ photos: c.before, now: THEN })
    assertStrictEquals(only(before).finding.tier, 'call_now')
    const after = run({ photos: c.after, missed: PART, prior: before.saved })
    assertStrictEquals(only(after).text, c.text)
    assertStrictEquals(after.signalText, c.text)
    // The phone dates the call from when it was said, so that comes with it.
    assertStrictEquals(only(after).finding.tierReadIso, only(before).finding.tierReadIso)
    // A read of the whole record decides alone, held call or none.
    const whole = run({ photos: c.after, prior: after.saved })
    assertEquals(whole.row, run({ photos: c.after }).row)
    assertStrictEquals(only(whole).finding.tier === 'call_now', false)
  })
}

Deno.test('CUL-3567 photo: a call today said after the unread "now" keeps the date it was said', () => {
  const before = run({ photos: [photo(DEC(28), 'call_now')], now: THEN })
  const f = only(run({ photos: [photo(DEC(30), 'call_today')], missed: PART, prior: before.saved })).finding
  assertEquals([f.tierIso, f.laterCallTodayIso, f.callTodaySaidIso], [DEC(28), DEC(30), DEC(30)])
})

Deno.test('CUL-3567 photo: an older "now" does not stand in for a fresher one the read missed', () => {
  // The phone says a day-old call with its date, so losing the fresher one would soften the ask.
  const before = run({ photos: [photo(DEC(20), 'call_now'), photo(DEC(29, 8), 'call_now')], now: THEN })
  const f = only(run({ photos: [photo(DEC(20), 'call_now')], missed: PART, prior: before.saved })).finding
  assertEquals([f.tier, f.tierIso, f.tierReadIso], ['call_now', DEC(29, 8), DEC(29, 8)])
})

Deno.test('CUL-3567 photo: a stool call is never held on a vomit card', () => {
  const before = run({ photos: [photo(DEC(28), 'call_now', { stool: true })], now: THEN })
  const after = run({ photos: [photo(DEC(20), null, { blood: true })], missed: PART, prior: before.saved })
  assertEquals(after.row.map((e) => [e.finding.incidentType, e.finding.tier, e.finding.carriedFrom]), [['stool', 'call_now', DEC(29)], ['vomit', undefined, undefined]])
})

// ── What lowers it ───────────────────────────────────────────────────────────

Deno.test('CUL-3567 photo: the owner taking the call back lowers it, once every photo row loaded', () => {
  const older = photo(DEC(20), null, { blood: true })
  const before = run({ photos: [older, photo(DEC(28), 'call_now', { blood: true })], now: THEN })
  const cleared = [older, photo(DEC(28), 'logged')]
  const text = `Photos you logged of Rex's vomiting have shown possible blood, most recently on December 20 — call your vet today. ${NOTE}`
  assertStrictEquals(only(run({ photos: cleared, missed: ['meals'], prior: before.saved })).text, text)
  // With photo rows missing, another "now" may be among them, so it stands. The cleared blood does not come back.
  assertStrictEquals(
    only(run({ photos: cleared, missed: PART, prior: before.saved })).text,
    `Photos you logged of Rex's vomiting have shown possible blood, most recently on December 20. A read on December 28 says to call your vet now. ${NOTE}`,
  )
  // Not read back at all is not an answer, though every photo row loaded.
  assertStrictEquals(only(run({ photos: [older], missed: ['unsent'], prior: before.saved })).finding.tier, 'call_now')
})

Deno.test(`CUL-3567 photo: a held call lasts ${CARRY_MAX_DAYS} days from the read that computed it, however often it is held`, () => {
  const old = (now: number) => photo(new Date(now - 2 * DAY).toISOString(), 'call_today', { blood: true })
  let prior = run({ photos: [photo(DEC(28), 'call_now')], now: THEN }).saved
  for (let day = 1; day <= CARRY_MAX_DAYS + 1; day += 1) {
    const now = THEN + day * DAY
    const r = run({ photos: [old(now)], missed: PART, prior, now })
    const { finding } = only(r)
    assertStrictEquals(finding.tier, day <= CARRY_MAX_DAYS ? 'call_now' : 'call_today', `day ${day}`)
    // Let go, it is the card this read would have written alone.
    if (day > CARRY_MAX_DAYS) assertEquals(finding, only(run({ photos: [old(now)], missed: PART, now })).finding)
    prior = r.saved
  }
})

Deno.test('CUL-3567 photo: a held card that is then carried lets the call go on its day, and stays up on its own', () => {
  const blood = (now: number) => photo(new Date(now - DAY).toISOString(), null, { blood: true })
  const day10 = THEN + 10 * DAY
  const held = run({ photos: [blood(day10)], missed: PART, now: day10, prior: run({ photos: [photo(DEC(28), 'call_now')], now: THEN }).saved })
  const carriedAt = (day: number) => only(run({ missed: PART, now: THEN + day * DAY, prior: held.saved }))
  const said = (what: string, ask: string) => `An earlier read of Rex's record, on January 8, showed ${what} — ${ask}. Part of the record didn't load for this update, so it hasn't been checked again yet.`
  assertStrictEquals(carriedAt(11).text, said('a photo of vomiting showing possible blood and a vomit read that called for your vet', 'call your vet now'))
  assertStrictEquals(carriedAt(15).text, said('a photo of vomiting showing possible blood', 'call your vet today'))
  assertStrictEquals(carriedAt(24).finding.carriedFrom, held.saved.generatedAt)
})

// ── A damaged earlier card holds the same way (CUL-3538) ─────────────────────

Deno.test('CUL-3567 photo: a mended card holds its dated call; one with no readable date is carried instead', () => {
  const older = [photo(DEC(20), null, { blood: true })]
  const before = only(run({ photos: [photo(DEC(28), 'call_now')], now: THEN }))
  const after = (finding: unknown) => run({ photos: older, missed: PART, prior: { findings: [{ rank: 0, text: 'Saved.', finding }], generatedAt: DEC(29) } }).row
  const { flags: _flags, priorityClass: _class, ...damaged } = before.finding
  assertStrictEquals(after(damaged)[0].text, `Photos you logged of Rex's vomiting have shown possible blood, most recently on December 20. A read on December 28 says to call your vet now. ${NOTE}`)
  for (const tierIso of [undefined, null, 'zz', 5]) {
    const [card, ...rest] = after({ ...before.finding, tierIso })
    assertStrictEquals(card.text, "An earlier read of Rex's record, on December 29, showed a vomit read that called for your vet — call your vet now. Part of the record didn't load for this update, so it hasn't been checked again yet.")
    assertStrictEquals(rest.length, 0)
  }
  // A row holding the card twice is still one card.
  const twice = run({ photos: older, missed: PART, prior: { findings: [{ rank: 0, text: '', finding: { ...before.finding, tier: 'call_today' } }, { rank: 1, text: '', finding: before.finding }], generatedAt: DEC(29) } })
  assertStrictEquals(only(twice).finding.tier, 'call_now')
})

Deno.test('CUL-3567 photo: a held mark that cannot be read never drops the call or the card', () => {
  const before = only(run({ photos: [photo(DEC(28), 'call_now')], now: THEN })).finding
  for (const heldCall of [null, 'zz', 7, {}, { from: 'zz', own: {} }, { from: DEC(29), own: null }, { from: DEC(29), own: { flags: 7 } }]) {
    const r = run({ photos: [photo(DEC(20), null, { blood: true })], missed: PART, prior: { findings: [{ rank: 0, text: '', finding: { ...before, heldCall } }], generatedAt: DEC(29) } })
    assertStrictEquals(only(r).finding.tier, 'call_now', JSON.stringify(heldCall))
  }
})

// ── Weight and eating ────────────────────────────────────────────────────────

const carriedLine = (what: string, ask: string) => `An earlier read of Rex's record, on December 29, showed ${what} — ${ask}. Part of the record didn't load for this update, so it hasn't been checked again yet.`

Deno.test('CUL-3567 weight: a softer drop gives its place to the firm one, and a whole read lowers it', () => {
  const w = (kg: number, occurredAt: string) => ({ kg, occurredAt, source: 'clinic' })
  const high = [w(4.4, '2026-06-20T09:00:00Z'), w(4.4, '2026-06-24T09:00:00Z')]
  const soft = [...high, w(4.05, DEC(10)), w(4.05, DEC(12))]
  const before = run({ weights: [...soft, w(3.6, DEC(27)), w(3.6, DEC(28))], now: THEN })
  assertStrictEquals(only(before).finding.tier, 'firm')
  assertStrictEquals(only(run({ weights: soft })).finding.tier, 'soft')
  const after = run({ weights: soft, missed: ['unsent'], prior: before.saved })
  assertStrictEquals(only(after).text, carriedLine('a drop in weight between two weight readings', 'worth booking a vet visit'))
  assertStrictEquals(only(run({ weights: soft, prior: after.saved })).finding.tier, 'soft')
})

Deno.test('CUL-3567 eating: a call today is not taken back by a softer card for the same trigger', () => {
  // Two refusals of her usual food on the 29th, 26 hours after a good meal; then she eats another food.
  const usual = Array.from({ length: 24 }, (_, i) => meal(DEC(17 + Math.floor(i / 2), i % 2 ? 18 : 8), 'all'))
  const refused = [meal(DEC(29, 8), 'refused'), meal(DEC(29, 13), 'refused')]
  const cardOf = (r: { row: Entry[] }) => {
    const cards = r.row.filter((e) => e.finding.trigger === 'refused_normal_food')
    assertStrictEquals(cards.length, 1)
    return cards[0]
  }
  const before = run({ meals: [...usual, ...refused], now: Date.parse(DEC(29, 20)) })
  assertStrictEquals(/call your vet today/.test(cardOf(before).text), true)
  const ate = [...usual, ...refused, meal(DEC(30, 8), 'all', 'other')]
  const after = run({ meals: ate, missed: ['symptoms'], prior: before.saved })
  assertStrictEquals(cardOf(after).text, carriedLine('turning down a food they usually eat', 'call your vet today'))
  assertStrictEquals(cardOf(after).finding.carriedFrom, before.saved.generatedAt)
  // A read of the whole record lowers it.
  assertStrictEquals(/call your vet today/.test(cardOf(run({ meals: ate, prior: after.saved })).text), false)

  // A call the hours alone raised after the card was saved: the meal she then ate well answers it,
  // unless a free-fed bowl may be what was eaten.
  const early = run({ meals: [...usual, meal(DEC(28, 21), 'all', 'other'), ...refused], now: Date.parse(DEC(29, 20)) })
  assertStrictEquals(/call your vet today/.test(cardOf(early).text), false)
  const later = [...usual, meal(DEC(28, 21), 'all', 'other'), ...refused, meal(DEC(30, 8), 'all', 'other')]
  assertStrictEquals(cardOf(run({ meals: later, missed: ['symptoms'], prior: early.saved })).finding.carriedFrom, undefined)
  assertStrictEquals(cardOf(run({ meals: later, missed: ['arrangements'], prior: early.saved })).text, carriedLine('turning down a food they usually eat', 'call your vet today'))
})
