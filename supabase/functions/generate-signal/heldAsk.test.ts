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
type Entry = { rank: number; text: string; finding: Row; memory?: Row }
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
interface Given { photos?: Row[]; meals?: Row[]; weights?: Row[]; species?: string; missed?: string[]; timezone?: string; prior?: Saved | null; now?: number }
function run(g: Given): { row: Entry[]; saved: Saved; signalText: string } {
  const nowMs = g.now ?? NOW
  const p = templatePayload(runSignalPipeline({
    rows: { pet: { name: 'Rex', species: g.species ?? 'cat' }, symptoms: [], meals: g.meals ?? [], activeTrials: [], arrangements: [], timezone: g.timezone ?? 'UTC', regimens: [], doseEvents: [], incidentAnalyses: g.photos ?? [] } as unknown as SignalRows,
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
/** A row as it was saved before its photo cards listed their reads: only what the card says is left. */
const unlisted = (r: Saved): Saved => ({ ...r, findings: (r.findings as Entry[]).map(({ memory: _list, ...e }) => e) })
const NOTE = 'This is a read of your logs, not a diagnosis.'
const EARLIER = "An earlier read of Rex's record, on December 29, showed a vomit read that called for your vet — call your vet now. Part of the record didn't load for this update, so it hasn't been checked again yet."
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

Deno.test('CUL-3567 photo: a call today said after the held "now", on an older event, is still said', () => {
  const said = (p: Row, at: string): Row => ({ ...p, updated_at: at, call_said_at: at })
  const now = said(photo(DEC(28), 'call_now'), DEC(28))
  const today = said(photo(DEC(27), 'call_today'), DEC(30, 10))
  const words = `The read of Rex's vomit on December 28 says to call your vet now. A later read, on December 30, says to call your vet today. ${NOTE}`
  assertStrictEquals(only(run({ photos: [now, today] })).text, words)
  const before = run({ photos: [now], now: THEN })
  assertStrictEquals(only(run({ photos: [today], missed: PART, prior: before.saved })).text, words)
})

Deno.test('CUL-3567 photo: a call today the read missed is said under an older "now" it reached', () => {
  // The phone puts a dated "now" under a live red flag, so the old call alone would ask for less.
  const old = photo(DEC(18), 'call_now')
  for (const call of ['call_today', null] as const) {
    const before = run({ photos: [photo(DEC(29, 8), call, { blood: true })], missed: PART, now: THEN })
    assertStrictEquals(
      only(run({ photos: [old], missed: PART, prior: before.saved })).text,
      `Photos you logged of Rex's vomiting have shown possible blood, most recently on December 29. A read on December 18 says to call your vet now. A later read, on December 29, says to call your vet today. ${NOTE}`,
    )
    // Reached and cleared by the owner, it is not said again.
    const cleared = run({ photos: [old, photo(DEC(29, 8), 'logged')], missed: PART, prior: before.saved })
    assertStrictEquals(only(cleared).text, `The read of Rex's vomit on December 18 says to call your vet now. ${NOTE}`)
  }
})

Deno.test('CUL-3567 photo: a damaged "now" does not give way to an older one', () => {
  const before = only(run({ photos: [photo(DEC(29, 8), 'call_now', { blood: true })], now: THEN })).finding
  for (const lost of ['tierIso', 'mostRecentFlaggedIso', 'tierReadIso']) {
    const r = run({ photos: [photo(DEC(18), 'call_now')], missed: PART, prior: { findings: [{ rank: 0, text: '', finding: { ...before, [lost]: undefined } }], generatedAt: DEC(29) } })
    const f = only(r).finding
    // With no said-at the phone never dates it, so it goes on saying "now".
    assertEquals([lost, f.tier, f.tierReadIso], [lost, 'call_now', lost === 'tierReadIso' ? undefined : before.tierReadIso])
  }
})

Deno.test('CUL-3567 photo: blood on a photo the read missed is still named under a newer "now"', () => {
  const before = run({ photos: [photo(DEC(28), 'call_now', { blood: true })], now: THEN })
  assertStrictEquals(
    only(run({ photos: [photo(DEC(30), 'call_now')], missed: PART, prior: before.saved })).text,
    `Photos you logged of Rex's vomiting have shown possible blood, most recently on December 28. A read on December 30 says to call your vet now. ${NOTE}`,
  )
})

Deno.test("CUL-3567 photo: every held day is the owner's own, and the count takes in the photo the read missed", () => {
  // 03:00 UTC is the evening before in New York.
  const timezone = 'America/New_York'
  const said = (p: Row, at: string): Row => ({ ...p, updated_at: at, call_said_at: at })
  const before = run({ photos: [photo(DEC(28, 3), 'call_now', { blood: true })], timezone, now: THEN })
  const flagged = only(run({ photos: [photo(DEC(20, 3), null, { blood: true })], missed: PART, timezone, prior: before.saved }))
  assertStrictEquals(flagged.text, `Photos you logged of Rex's vomiting have shown possible blood, most recently on December 27 — call your vet now. ${NOTE}`)
  assertStrictEquals(flagged.finding.flaggedIncidentCount, 2)
  const calls = run({ photos: [photo(DEC(28, 3), 'call_now')], timezone, now: THEN })
  const called = only(run({ photos: [said(photo(DEC(20, 3), 'call_today'), DEC(30, 3))], missed: PART, timezone, prior: calls.saved }))
  assertStrictEquals(called.text, `The read of Rex's vomit on December 27 says to call your vet now. A later read, on December 29, says to call your vet today. ${NOTE}`)
  assertStrictEquals(called.finding.flaggedIncidentCount, 2)
})

// ── A whole read lists its photos, so each one answers for itself (the second look) ──

Deno.test('CUL-3567 photo: an older "now" still stands after the newest is read again and then taken back', () => {
  const [a, b] = [photo(DEC(29, 6), 'call_now'), photo(DEC(29, 4), 'call_now')]
  const first = run({ photos: [a, b], now: THEN })
  const second = run({ photos: [a], missed: PART, now: THEN + DAY / 6, prior: first.saved })
  const third = [photo(DEC(29, 6), 'logged'), photo(DEC(30, 7), 'call_today', { blood: true })]
  assertStrictEquals(only(run({ photos: third, missed: PART, prior: second.saved })).text, only(run({ photos: [...third, b] })).text.replace('A photo you logged of', 'Photos you logged of').replace('vomiting showed possible blood, on', 'vomiting have shown possible blood, most recently on'))
})

Deno.test('CUL-3567 photo: an older call today still stands after the newest is cleared', () => {
  const d = photo(DEC(28, 22), 'call_today')
  const first = run({ photos: [photo(DEC(29, 6), 'call_today'), d], now: THEN })
  const now = [photo(DEC(29, 6), 'logged'), photo(DEC(18), 'call_now')]
  assertStrictEquals(only(run({ photos: now, missed: PART, prior: first.saved })).text, only(run({ photos: [...now, d] })).text)
})

Deno.test('CUL-3567 photo: another photo at the same instant does not answer for the one the read missed', () => {
  const first = run({ photos: [photo(DEC(29, 6), 'call_today', { blood: true })], now: THEN })
  const twin = { ...photo(DEC(29, 6), 'logged'), event_id: 'twin' }
  const f = only(run({ photos: [twin, photo(DEC(18), 'call_now')], missed: PART, prior: first.saved })).finding
  assertEquals([f.flags, f.mostRecentFlaggedIso, f.laterCallTodayIso], [['blood'], DEC(29, 6), DEC(29, 6)])
})

Deno.test('CUL-3575: what an older photo showed stays named when only the newest is read again', () => {
  const first = run({ photos: [photo(DEC(20), null, { blood: true }), photo(DEC(28), null, { foreign: true })], now: THEN })
  assertEquals(only(run({ photos: [photo(DEC(28), null, { foreign: true })], missed: PART, prior: first.saved })).finding.flags, ['blood', 'foreign_material'])
})

Deno.test('CUL-3567 photo: a deleted photo goes once the photos are settled, and stays while an entry waits on the phone', () => {
  const older = photo(DEC(20), null, { blood: true })
  const first = run({ photos: [older, photo(DEC(28), 'call_now', { blood: true })], now: THEN })
  const after = (missed: string[]) => only(run({ photos: [older], missed, prior: first.saved })).finding.tier
  assertEquals([after(['meals']), after(['unsent']), after(['refused', 'meals']), after(PART)], [undefined, 'call_now', 'call_now', 'call_now'])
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
  for (const missed of [['meals'], PART]) assertStrictEquals(only(run({ photos: cleared, missed, prior: before.saved })).text, text)
  // A row saved with no list names only its latest "now". With photo rows missing, another may be among them,
  // so the ask stands, as an earlier read's: the
  // December 28 read no longer says it, so no sentence here may put it there today.
  const lead = "Photos you logged of Rex's vomiting have shown possible blood, most recently on"
  assertStrictEquals(only(run({ photos: cleared, missed: PART, prior: unlisted(before.saved) })).text, `${lead} December 20. ${EARLIER} ${NOTE}`)
  // This run's own later photo is named, and its call today said.
  assertStrictEquals(
    only(run({ photos: [...cleared, photo(DEC(30), 'call_today', { blood: true })], missed: PART, prior: unlisted(before.saved) })).text,
    `${lead} December 30. ${EARLIER} A later read, on December 30, says to call your vet today. ${NOTE}`,
  )
  // So is one from before the earlier row, which that row's read had not reached.
  const first = run({ photos: [photo(DEC(26), 'call_now')], now: THEN })
  assertStrictEquals(only(run({ photos: [photo(DEC(26), 'logged'), photo(DEC(28), 'call_today')], missed: PART, prior: unlisted(first.saved) })).text, `${EARLIER} A later read, on December 28, says to call your vet today. ${NOTE}`)
  // Not read back at all is not an answer, though every photo row loaded.
  assertStrictEquals(only(run({ photos: [older], missed: ['unsent'], prior: before.saved })).finding.tier, 'call_now')
})

Deno.test('CUL-3567 photo: a later call today dated by when it was said is one photo when it is reached again', () => {
  const said = (p: Row, at: string): Row => ({ ...p, updated_at: at, call_said_at: at })
  const now = said(photo(DEC(27), 'call_now'), DEC(27))
  const today = said(photo(DEC(26), 'call_today'), DEC(28))
  const before = run({ photos: [now, today], now: THEN })
  assertEquals([only(before).finding.laterCallTodayIso, only(before).finding.flaggedIncidentCount], [DEC(28), 2])
  const again = only(run({ photos: [today], missed: PART, prior: before.saved }))
  assertEquals([again.text, again.finding.flaggedIncidentCount], [only(before).text, 2])
  // The list names the photo, so the clause goes with the call. A row saved with no list keeps it, the loud
  // way: clearing a call empties its said-at (migration 099) and moves the row's write, and
  // the saved card names no photo for it, so nothing ties the two and the clause stays for its days.
  const clearedOver = (prior: Saved) => only(run({ photos: [{ ...today, tier: 'logged', recommendation: 'monitor', call_said_at: null, updated_at: DEC(29) }, photo(DEC(20), 'call_now')], missed: PART, prior }))
  assertStrictEquals(clearedOver(before.saved).text, `The read of Rex's vomit on December 27 says to call your vet now. ${NOTE}`)
  assertStrictEquals(clearedOver(unlisted(before.saved)).text, only(before).text)
  // Neither reached: the clause stands, and the count never passes what the record held.
  for (const [prior, count] of [[before.saved, 3], [unlisted(before.saved), 2]] as const) {
    const neither = only(run({ photos: [photo(DEC(20), 'call_now')], missed: PART, prior }))
    assertEquals([neither.text, neither.finding.flaggedIncidentCount], [only(before).text, count])
  }
})

Deno.test("CUL-3567 photo: an earlier read's call keeps a call today said since, is carried as one, and ends with a whole photo read", () => {
  const said = (p: Row, at: string): Row => ({ ...p, updated_at: at, call_said_at: at })
  const before = run({ photos: [photo(DEC(28), 'call_now')], now: THEN })
  const blood = photo(DEC(20), null, { blood: true })
  // Said today, on an older event.
  const held = run({ photos: [photo(DEC(28), 'logged'), blood, said(photo(DEC(27), 'call_today'), DEC(30))], missed: PART, prior: unlisted(before.saved) })
  assertStrictEquals(only(held).text, `Photos you logged of Rex's vomiting have shown possible blood, most recently on December 20. ${EARLIER} A later read, on December 30, says to call your vet today. ${NOTE}`)
  const next = Date.parse(DEC(31))
  assertStrictEquals(/showed a photo of vomiting showing possible blood and a vomit read that called for your vet — call your vet now\./.test(only(run({ missed: PART, now: next, prior: held.saved })).text), true)
  const whole = only(run({ photos: [photo(DEC(28), 'logged'), blood], missed: ['meals'], now: next, prior: held.saved }))
  assertStrictEquals(whole.text, `Photos you logged of Rex's vomiting have shown possible blood, most recently on December 20 — call your vet today. ${NOTE}`)
})

Deno.test(`CUL-3567 photo: a held call lasts ${CARRY_MAX_DAYS} days from the read that computed it, however often it is held`, () => {
  const old = (now: number) => photo(new Date(now - 2 * DAY + 3_600_000).toISOString(), 'call_today', { blood: true })
  let prior = run({ photos: [photo(DEC(28), 'call_now')], now: THEN }).saved
  for (let day = 1; day <= CARRY_MAX_DAYS + 1; day += 1) {
    const now = THEN + day * DAY
    const r = run({ photos: [old(now)], missed: PART, prior, now })
    const { finding } = only(r)
    assertStrictEquals(finding.tier, day <= CARRY_MAX_DAYS ? 'call_now' : 'call_today', `day ${day}`)
    // Let go, it says what this read alone would.
    if (day > CARRY_MAX_DAYS) assertStrictEquals(only(r).text, only(run({ photos: [old(now)], missed: PART, now })).text)
    prior = r.saved
  }
})

Deno.test('CUL-3567 photo: a held card that is then carried lets the call go on its day, and stays up on its own', () => {
  const blood = (now: number) => photo(new Date(now - DAY).toISOString(), null, { blood: true })
  const day10 = THEN + 10 * DAY
  const held = run({ photos: [blood(day10)], missed: PART, now: day10, prior: run({ photos: [photo(DEC(28), 'call_now')], now: THEN }).saved })
  const carriedAt = (day: number) => only(run({ missed: PART, now: THEN + day * DAY, prior: held.saved }))
  const said = (what: string, ask: string) => `An earlier read of Rex's record, on January 8, showed ${what} — ${ask}. Part of the record didn't load for this update, so it hasn't been checked again yet.`
  // The blood photo came after the "now", so it keeps its own dated call.
  assertStrictEquals(carriedAt(11).text, `${said('a photo of vomiting showing possible blood and a vomit read that called for your vet', 'call your vet now')} A later read, on January 7, says to call your vet today.`)
  assertStrictEquals(carriedAt(15).text, said('a photo of vomiting showing possible blood', 'call your vet today'))
  assertStrictEquals(carriedAt(24).finding.carriedFrom, held.saved.generatedAt)
})

// ── A damaged earlier card holds the same way (CUL-3538) ─────────────────────

Deno.test("CUL-3567 photo: a mended card holds its dated call; one with no readable date is said as an earlier read's", () => {
  const older = [photo(DEC(20), null, { blood: true })]
  const before = { finding: only(run({ photos: [photo(DEC(28), 'call_now')], now: THEN })).finding }
  const after = (finding: unknown) => run({ photos: older, missed: PART, prior: { findings: [{ rank: 0, text: 'Saved.', finding }], generatedAt: DEC(29) } }).row
  const { flags: _flags, priorityClass: _class, ...damaged } = before.finding
  assertStrictEquals(after(damaged)[0].text, `Photos you logged of Rex's vomiting have shown possible blood, most recently on December 20. A read on December 28 says to call your vet now. ${NOTE}`)
  for (const tierIso of [undefined, null, 'zz', 5]) {
    const [card, ...rest] = after({ ...before.finding, tierIso })
    assertStrictEquals(card.text, `Photos you logged of Rex's vomiting have shown possible blood, most recently on December 20. ${EARLIER} ${NOTE}`)
    assertStrictEquals(rest.length, 0)
  }
  // A row holding the card twice is still one card.
  const twice = run({ photos: older, missed: PART, prior: { findings: [{ rank: 0, text: '', finding: { ...before.finding, tier: 'call_today' } }, { rank: 1, text: '', finding: before.finding }], generatedAt: DEC(29) } })
  assertStrictEquals(only(twice).finding.tier, 'call_now')
})

Deno.test('CUL-3567 photo: remembered reads that cannot be read never drop the call or the card', () => {
  const before = only(run({ photos: [photo(DEC(28), 'call_now')], now: THEN })).finding
  const read = { id: null, at: DEC(28), call: 'call_now', said: DEC(28), flags: [], from: DEC(29) }
  for (const photoReads of [null, 'zz', 7, {}, [], [null], ['zz'], [{}], [{ ...read, at: 'zz' }], [{ ...read, call: 'zz' }], [{ ...read, from: 'zz' }], [{ ...read, said: 7, flags: 'zz' }]]) {
    for (const earlierCall of [undefined, null, 'zz']) {
      for (const photos of [[photo(DEC(20), null, { blood: true })], []]) {
        const r = run({ photos, missed: PART, prior: { findings: [{ rank: 0, text: '', finding: before, memory: { photoReads, earlierCall } }], generatedAt: DEC(29) } })
        assertStrictEquals(only(r).finding.tier, 'call_now', JSON.stringify([photoReads, earlierCall]))
      }
    }
  }
})

Deno.test('CUL-3567 photo: two missed calls and a call today said after both: every one counts once', () => {
  const said = (p: Row, at: string): Row => ({ ...p, updated_at: at, call_said_at: at })
  const [a, n, c] = [said(photo(DEC(28), 'call_now'), DEC(28)), said(photo(DEC(20), 'call_now'), DEC(20)), said(photo(DEC(27), 'call_today'), DEC(30, 10))]
  const one = run({ photos: [a], missed: PART, now: THEN })
  const two = run({ photos: [n], missed: PART, now: THEN + DAY / 2, prior: one.saved })
  const three = only(run({ photos: [c], missed: PART, prior: two.saved }))
  const whole = only(run({ photos: [a, n, c] }))
  assertStrictEquals(three.text, whole.text)
  assertStrictEquals(three.finding.flaggedIncidentCount, whole.finding.flaggedIncidentCount)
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

Deno.test('CUL-3567: when an earlier card\'s days end, the softer one it stood in for is still said', () => {
  const w = (kg: number, occurredAt: string) => ({ kg, occurredAt, source: 'clinic' })
  const soft = [w(4.4, '2026-06-20T09:00:00Z'), w(4.4, '2026-06-24T09:00:00Z'), w(4.05, DEC(10)), w(4.05, DEC(12))]
  const first = run({ weights: [...soft, w(3.6, DEC(13)), w(3.6, DEC(14))], now: Date.parse(DEC(15)) })
  const second = run({ weights: soft, missed: ['unsent'], now: Date.parse(DEC(27)), prior: first.saved })
  assertStrictEquals(/, on December 15, .* worth booking a vet visit/.test(only(second).text), true)
  // The weight read then fails, twice, past the first card's days.
  let prior = run({ missed: ['weights'], now: Date.parse(DEC(28)), prior: second.saved }).saved
  const third = run({ missed: ['weights'], now: Date.parse(DEC(30)), prior })
  assertStrictEquals(only(third).text, carriedLine('a drop in weight between two weight readings', 'worth raising with your vet').replace('December 29', 'December 27'))
  prior = third.saved
  assertEquals(run({ missed: ['weights'], now: Date.parse(DEC(27)) + (CARRY_MAX_DAYS + 1) * DAY, prior }).row, [])
})

Deno.test('CUL-3567: two builds of one record write the same cards, so a dropped build knows its warning stands', () => {
  const w = (kg: number, occurredAt: string) => ({ kg, occurredAt, source: 'clinic' })
  const soft = [w(4.4, '2026-06-20T09:00:00Z'), w(4.4, '2026-06-24T09:00:00Z'), w(4.05, DEC(10)), w(4.05, DEC(12))]
  const prior = run({ photos: [photo(DEC(28), 'call_now')], weights: [...soft, w(3.6, DEC(27)), w(3.6, DEC(28))], now: THEN }).saved
  const build = (now: number) => run({ photos: [photo(DEC(20), null, { blood: true })], weights: soft, missed: PART, prior, now }).row
  assertStrictEquals(build(NOW).length, 2)
  assertEquals(build(NOW), build(NOW + 1500))
})

Deno.test('CUL-3567: what a card remembers sits beside it, never on the card every reader relays', () => {
  const w = (kg: number, occurredAt: string) => ({ kg, occurredAt, source: 'clinic' })
  const soft = [w(4.4, '2026-06-20T09:00:00Z'), w(4.4, '2026-06-24T09:00:00Z'), w(4.05, DEC(10)), w(4.05, DEC(12))]
  const whole = run({ photos: [photo(DEC(28), 'call_now')], weights: [...soft, w(3.6, DEC(27)), w(3.6, DEC(28))], now: THEN })
  const part = run({ photos: [photo(DEC(20), null, { blood: true }), photo(DEC(28), 'logged')], weights: soft, missed: PART, prior: unlisted(whole.saved) })
  const kept = (row: Entry[]) => row.map((e) => Object.keys(e.memory ?? {}).sort())
  assertEquals([kept(whole.row), kept(part.row)], [[['photoReads'], []], [['earlierCall', 'photoReads'], ['ownCard']]])
  for (const e of [...whole.row, ...part.row]) for (const k of ['photoReads', 'earlierCall', 'ownCard']) assertStrictEquals(k in e.finding, false, k)
  // What somebody wrote on the card itself is not taken for its memory.
  const forged = [{ ...whole.row[0], memory: undefined, finding: { ...whole.row[0].finding, photoReads: [], earlierCall: { from: DEC(29) } } }]
  const next = run({ missed: PART, prior: { findings: forged, generatedAt: DEC(29) } }).row[0]
  assertEquals(['photoReads' in next.finding, 'earlierCall' in next.finding, next.memory], [false, false, undefined])
})

Deno.test('CUL-3567 photo: days spent carried do not restart the days of the reads behind a card', () => {
  const first = run({ photos: [photo(DEC(28), 'call_now')], now: THEN })
  // Two reads with no photos at all, then one that reaches only a later photo.
  let prior = run({ missed: PART, now: THEN + 5 * DAY, prior: first.saved }).saved
  prior = run({ missed: PART, now: THEN + 9 * DAY, prior }).saved
  const fresh = [photo(new Date(THEN + 9.5 * DAY).toISOString(), 'call_today')]
  const at = (day: number) => {
    const r = run({ photos: fresh, missed: PART, now: THEN + day * DAY, prior })
    prior = r.saved
    return only(r).finding.tier
  }
  assertEquals([at(10), at(14), at(14.5)], ['call_now', 'call_now', 'call_today'])
})

Deno.test('CUL-3567 photo: with no stamps, a rewritten "now" does not unsay the later call today', () => {
  const rows = [{ ...photo(DEC(27), 'call_now'), updated_at: DEC(29) }, photo(DEC(28), 'call_today')]
  const first = run({ photos: [...rows, photo(DEC(20), null, { blood: true })], now: THEN })
  assertStrictEquals(only(run({ photos: rows, missed: PART, prior: first.saved })).finding.laterCallTodayIso, DEC(28))
})
