// CUL-3538: a damaged saved warning is a possible warning to a rebuild too.
// Run with: deno test --allow-read=supabase/functions supabase/functions/generate-signal/savedRow.test.ts
//
// Over an incomplete read the previous row sets a floor under this run's safety cards. Its owner can
// write that row, so each entry is judged by its type and said again in the engine's own words; one
// that cannot be named leaves an entry the phone reads as unread. Every case below left NOTHING on the
// row before this issue, except the ones marked `softer`, which came back asking for less than the
// phone did. The phone and Ask are held to the same table in lib/savedEntryReaders.test.ts.

import { assertEquals, assertStrictEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts'
import { CARRY_MAX_DAYS, readPriorSafetyEntries, runSignalPipeline, templatePayload, type SignalRows } from './pipeline.ts'
import { CORRELATION_SYMPTOM_TYPES, SAFETY_TYPE_ORDER } from './detection.ts'
import { EMPTY_CARE_RECORD } from './careState.ts'
import { templateStoodDown, type StoodDownMarker } from './standDown.ts'

type Row = Record<string, unknown>
const DAY = 86_400_000
const NOW_MS = Date.parse('2026-12-30T12:00:00.000Z')
const GEN = '2026-12-29T12:00:00.000Z'
const NOW_ISO = new Date(NOW_MS).toISOString()

const chronic: Row = { type: 'symptom_chronicity', priorityClass: 'safety', symptomType: 'vomit', tier: 'firm' }
const worse: Row = { type: 'symptom_worsening', priorityClass: 'safety', symptomType: 'vomit', tier: 'soft' }
const burden: Row = { type: 'symptom_burden', priorityClass: 'safety', symptomType: 'vomit', tier: 'soon' }
const weight: Row = { type: 'weight_loss', priorityClass: 'safety', tier: 'soft' }
const intake: Row = { type: 'intake_decline', priorityClass: 'safety', trigger: 'refused_normal_food', species: 'dog' }
const flag: Row = { type: 'incident_red_flag', priorityClass: 'safety', incidentType: 'vomit', flags: ['blood'] }
const without = (f: Row, key: string): Row => Object.fromEntries(Object.entries(f).filter(([k]) => k !== key))

const rows = (over: Partial<SignalRows> = {}): SignalRows => ({
  pet: { name: 'Rex', species: 'dog' }, symptoms: [], meals: [], activeTrials: [], arrangements: [], timezone: 'UTC',
  regimens: [], doseEvents: [], incidentAnalyses: [], ...over,
})
const runOver = (findings: unknown, generatedAt: unknown = GEN, o: { complete?: true; nowMs?: number; rows?: SignalRows } = {}) =>
  templatePayload(runSignalPipeline({
    rows: o.rows ?? rows(),
    incompletePulls: o.complete ? [] : ['symptoms'],
    prior: { findings, generatedAt: generatedAt as string, engineFlags: { on: [], readOk: true } },
    priorReadFailed: false,
    nowMs: o.nowMs ?? NOW_MS,
    engineFlags: { on: [], readOk: true },
    careRecord: EMPTY_CARE_RECORD,
    careContextFacts: null,
    weightFacts: null,
  }))
const SAVED = 'Saved words that must never be sent on.'
const saved = (finding: unknown) => [{ rank: 0, text: SAVED, finding }]
const unread = (from = GEN) => ({ rank: 0, text: '', finding: { priorityClass: 'safety', carriedFrom: from } })
const line = (what: string, ask: string, on = 'December 29') =>
  `An earlier read of Rex's record, on ${on}, showed ${what} — ${ask}. Part of the record didn't load for this update, so it hasn't been checked again yet.`

/** What a warning nobody can name leaves (CUL-3651): the engine's own line, and the tier it asks at. */
const general = (tier: string, from = GEN) => ({
  rank: 0,
  text: line('a pattern', { call_now: 'call your vet now', call_today: 'call your vet today', firm: 'worth booking a vet visit', standard: 'worth a word with your vet' }[tier]!, from === GEN ? 'December 29' : 'December 30'),
  finding: { priorityClass: 'safety', tier, carriedFrom: from },
})

const CHRONIC = line('vomiting recurring over several weeks', 'worth booking a vet visit')
const BLOOD = line('a photo of vomiting showing possible blood', 'call your vet today')
const CALLED = line('a vomit read that called for your vet', 'call your vet today')
const NOT_EATING = line('eating less than usual', 'call your vet today')

/** `alsoAsks`: a general line beside the card, for an ask the card itself cannot make (CUL-3664).
 *  `text` null: nothing can be said, so the row carries the unread entry alone. `asks`: a warning nobody
 *  can name, said in the general line at that tier (CUL-3651). */
const CASES: { name: string; findings: unknown; text: string | null; asks?: string; alsoUnread?: true; alsoAsks?: string }[] = [
  // Nothing in it can be named.
  { name: 'the list is null', findings: null, text: null },
  { name: 'the list is an object', findings: { 0: saved(chronic)[0] }, text: null },
  { name: 'the list is text', findings: 'zz', text: null },
  { name: 'the entry is null', findings: [null], text: null },
  { name: 'the entry is text', findings: ['zz'], text: null },
  { name: 'the finding is null', findings: saved(null), text: null },
  { name: 'no type', findings: saved(without(chronic, 'type')), text: null, asks: 'firm' },
  { name: 'an unknown type', findings: saved({ ...chronic, type: 'zz' }), text: null, asks: 'firm' },
  { name: 'a type named like an object method', findings: saved({ ...chronic, type: 'toString' }), text: null, asks: 'firm' },
  { name: 'an unknown type stored as an insight', findings: saved({ ...chronic, type: 'zz', priorityClass: 'insight' }), text: null },
  { name: 'an insight type stored as a warning', findings: saved({ type: 'reflection', priorityClass: 'safety' }), text: null, asks: 'standard' },
  { name: 'an insight type with no class', findings: saved({ type: 'reflection' }), text: null },
  { name: 'no sign', findings: saved(without(chronic, 'symptomType')), text: null, asks: 'firm' },
  { name: 'an unknown sign', findings: saved({ ...burden, symptomType: 'zz' }), text: null, asks: 'firm' },
  { name: 'an unknown photo kind', findings: saved({ ...flag, incidentType: 'zz' }), text: null, asks: 'call_today' },
  { name: 'an insight with a call tier', findings: saved({ type: 'reflection', priorityClass: 'insight', tier: 'call_now' }), text: null, asks: 'call_now' },
  { name: 'an insight with a not-eating field', findings: saved({ type: 'timing_story', priorityClass: 'insight', noGoodMeal24h: false }), text: null },
  { name: 'an insight with an intake trigger', findings: saved({ type: 'timing_story', priorityClass: 'insight', trigger: 'sustained_refusal' }), text: null },
  { name: 'an insight whose saved words are a call', findings: [{ rank: 0, text: 'Rex has refused every meal: call your vet today.', finding: { type: 'reflection', priorityClass: 'insight' } }], text: null, asks: 'call_today' },
  { name: 'a week whose count cannot be read', findings: saved({ type: 'reflection', priorityClass: 'insight', currentCount: '1', priorCount: 2 }), text: null },
  { name: 'a stand-down with no sentence', findings: [{ rank: 0, text: '', finding: { type: 'stood_down', priorityClass: 'insight' } }], text: null },
  // CUL-3651: a warning nobody can name keeps the call its tier states, and one that states none asks for today.
  { name: 'several days, no sign, today', findings: saved({ ...without(burden, 'symptomType'), tier: 'today' }), text: null, asks: 'call_today' },
  { name: 'getting worse, no sign', findings: saved(without(worse, 'symptomType')), text: null, asks: 'standard' },
  { name: 'a photo with no kind, a call now', findings: saved({ ...without(flag, 'incidentType'), tier: 'call_now' }), text: null, asks: 'call_now' },
  { name: 'an unknown type, an odd tier', findings: saved({ ...chronic, type: 'zz', tier: 'zz' }), text: null, asks: 'call_today' },
  { name: 'an unknown type, no tier', findings: saved({ ...without(chronic, 'tier'), type: 'zz' }), text: null, asks: 'call_today' },
  { name: 'a class and nothing else', findings: saved({ priorityClass: 'safety' }), text: null },
  // Under an insight's name too, once a warning's own field is on it.
  { name: 'a photo under an insight name, its kind and its tier lost', findings: saved({ ...without(flag, 'incidentType'), type: 'reflection' }), text: null, asks: 'call_today' },
  { name: 'a cat’s eating card under an insight name, its trigger lost', findings: saved({ type: 'reflection', priorityClass: 'safety', species: 'cat', daysBelowBaseline: 3, allRefused: true }), text: null, asks: 'call_today' },
  { name: 'several days under an insight name, no tier', findings: saved({ ...without(burden, 'tier'), type: 'reflection', count: 5 }), text: null, asks: 'call_today' },
  // With no class either, a warning's own field says it is one.
  { name: 'a photo with no name and no class', findings: saved({ incidentType: 'vomit', flags: ['blood'] }), text: BLOOD, alsoUnread: true },
  { name: 'several days with no name and no class', findings: saved({ symptomType: 'vomit', tier: 'today', count: 5 }), text: null, asks: 'call_today' },
  { name: 'a photo under an insight name, its class lost', findings: saved({ ...without(flag, 'priorityClass'), type: 'reflection' }), text: BLOOD, alsoUnread: true },
  { name: 'an insight with no class and nothing of a warning’s', findings: saved({ type: 'reflection', symptomType: 'vomit' }), text: null },
  // An eating card's stray field never softens a photo's call.
  ...[{ lastGoodMealIso: null }, { noGoodMeal24h: false }, { trigger: 'refused_normal_food', species: 'dog' }].map((over) => ({ name: `a photo's call now under a name nobody knows, with ${JSON.stringify(over)}`, findings: saved({ ...flag, ...over, type: 'zz', tier: 'call_now' }), text: line('a photo of vomiting showing possible blood', 'call your vet now'), alsoUnread: true as const })),
  // One whose own fields say what it is, is carried as that, and said to be unread.
  { name: 'an eating card under a name nobody knows', findings: saved({ ...intake, species: 'cat', noGoodMeal24h: true, type: 'zz' }), text: line('turning down a food they usually eat', 'call your vet today'), alsoUnread: true },
  { name: 'a photo under no name, a call now', findings: saved({ ...without(flag, 'type'), tier: 'call_now' }), text: line('a photo of vomiting showing possible blood', 'call your vet now'), alsoUnread: true },
  // The type settles the class.
  { name: 'no class', findings: saved(without(chronic, 'priorityClass')), text: CHRONIC },
  { name: 'an odd class', findings: saved({ ...chronic, priorityClass: 7 }), text: CHRONIC },
  { name: 'stored as an insight', findings: saved({ ...chronic, priorityClass: 'insight' }), text: CHRONIC },
  // A lost tier asks at its loudest.
  { name: 'ongoing, no tier (softer)', findings: saved(without(chronic, 'tier')), text: CHRONIC },
  { name: 'ongoing, a tier it never has (softer)', findings: saved({ ...chronic, tier: 'soft' }), text: CHRONIC },
  { name: 'getting worse, an odd tier', findings: saved({ ...worse, tier: 'constructor' }), text: line('vomiting coming more often', 'worth booking a vet visit') },
  { name: 'several days, no tier', findings: saved(without(burden, 'tier')), text: line('vomiting on several days close together', 'worth a call to your vet today') },
  { name: 'weight, an odd tier', findings: saved({ ...weight, tier: 'loud' }), text: line('a drop in weight between two weight readings', 'worth booking a vet visit') },
  // An intake card whose trigger is lost calls today, for a dog too.
  { name: 'intake, no trigger (softer)', findings: saved(without(intake, 'trigger')), text: NOT_EATING },
  { name: 'intake, an unknown trigger (softer)', findings: saved({ ...intake, trigger: 'zz' }), text: NOT_EATING },
  { name: 'intake, a trigger that is not text', findings: saved({ ...intake, trigger: 3 }), text: NOT_EATING },
  // A photo read keeps what can be read of it, and its call.
  { name: 'photo, one odd flag', findings: saved({ ...flag, flags: ['blood', 'zz'] }), text: BLOOD, alsoUnread: true },
  { name: 'photo, no flags', findings: saved(without(flag, 'flags')), text: CALLED, alsoUnread: true },
  { name: 'photo, an empty flag list', findings: saved({ ...flag, flags: [] }), text: CALLED },
  { name: 'photo, no flags, a call now', findings: saved({ ...flag, flags: null, tier: 'call_now' }), text: line('a vomit read that called for your vet', 'call your vet now'), alsoUnread: true },
  { name: 'photo, a null tier', findings: saved({ ...flag, tier: null }), text: BLOOD },
  { name: 'photo, an odd tier: it may have said now', findings: saved({ ...flag, tier: 'zz' }), text: BLOOD, alsoAsks: 'call_now' },
  { name: 'photo, an odd tier, no kind', findings: saved({ ...without(flag, 'incidentType'), tier: 'zz' }), text: null, asks: 'call_now' },
  { name: 'a record call, no tier', findings: saved({ ...flag, flags: [], callOnly: true }), text: CALLED },
  // The date.
  { name: 'carried from a date that cannot be read', findings: saved({ ...chronic, carriedFrom: 'zz' }), text: CHRONIC },
  { name: 'carried from a number written as text', findings: saved({ ...chronic, carriedFrom: '5' }), text: CHRONIC },
  { name: 'carried from after its own row', findings: saved({ ...chronic, carriedFrom: '2027-05-01T00:00:00.000Z' }), text: CHRONIC },
  { name: 'carried from further back than any row carries', findings: saved({ ...chronic, carriedFrom: '2001-01-01T00:00:00.000Z' }), text: CHRONIC },
]

for (const c of CASES) {
  Deno.test(`CUL-3538: ${c.name}`, () => {
    const p = runOver(c.findings)
    if (c.text === null) return assertEquals(p.findings as unknown[], [c.asks ? general(c.asks) : unread()])
    assertStrictEquals(p.findings.length, c.alsoUnread || c.alsoAsks ? 2 : 1)
    assertStrictEquals(p.findings[0].text, c.text)
    assertStrictEquals((p.findings[0].finding as unknown as Row).priorityClass, 'safety')
    assertStrictEquals(p.signalText, c.text)
    if (c.alsoAsks) assertEquals(p.findings[1] as unknown, { ...general(c.alsoAsks), rank: 1 })
    if (c.alsoUnread) assertEquals(p.findings[1] as unknown, { ...unread(), rank: 1 })
  })
}

Deno.test('CUL-3538: a healthy row leaves no unread entry, and its insights are passed over', () => {
  // A stand-down is known by its own words (CUL-3597), so it carries the engine's.
  const marker = { type: 'stood_down', priorityClass: 'insight', symptomType: 'vomit', tier: 'firm', recencyDays: 14 } as unknown as StoodDownMarker
  for (const f of [chronic, worse, burden, weight, intake, flag, { ...flag, tier: 'call_now' }, { ...flag, flags: [], callOnly: true, tier: 'call_today' }]) {
    const p = runOver([...saved(f), { rank: 1, text: 'x', finding: { type: 'reflection', priorityClass: 'insight' } }, { rank: 2, text: templateStoodDown(marker, 'Rex'), finding: marker as unknown as Row }])
    assertEquals(p.findings.map((e) => e.finding.type), [f.type])
    const { priorityClass: _p, ...fields } = f
    for (const [k, v] of Object.entries(fields)) assertEquals((p.findings[0].finding as unknown as Row)[k], v)
  }
  assertEquals(runOver([]).findings, [])
})

Deno.test('CUL-3538: a complete read decides alone, whatever the saved row holds', () => {
  for (const c of CASES) assertEquals(runOver(c.findings, GEN, { complete: true }).findings, [], c.name)
})

Deno.test('CUL-3538: one damaged entry never costs the ones beside it', () => {
  const p = runOver([null, ...saved(flag), ...saved({ ...chronic, symptomType: 'zz' }), ...saved(without(weight, 'priorityClass'))])
  assertEquals(p.findings.map((e) => (e.finding as unknown as Row).type), ['incident_red_flag', 'weight_loss', undefined])
  assertEquals(p.findings.map((e) => e.rank), [0, 1, 2])
  assertStrictEquals(p.findings[2].text, CHRONIC.replace('vomiting recurring over several weeks', 'a pattern'))
})

Deno.test('CUL-3651: each general warning keeps its own day, the most urgent first, and one a tier', () => {
  const on = (day: number) => `2026-12-${day}T09:00:00.000Z`
  const lost = (tier: string, day: number) => saved({ ...chronic, type: 'zz', tier, carriedFrom: on(day) })
  const from = (raw: unknown) => runOver(raw).findings.map((e) => { const f = e.finding as unknown as Row; return [f.tier, f.carriedFrom, e.rank] })
  assertEquals(from([...lost('firm', 28), ...lost('call_now', 20), ...lost('firm', 22), ...lost('soft', 25)]), [['call_now', on(20), 0], ['firm', on(28), 1], ['standard', on(25), 2]])
  // Something with no words of its own, lost later than any of them, keeps the mark up for its own days.
  assertEquals(from([...lost('firm', 28), null]), [['firm', on(28), 0], [undefined, GEN, 1]])
  // One past its days says nothing more.
  assertEquals(from(saved({ ...chronic, type: 'zz', carriedFrom: '2026-12-15T13:00:00.000Z' })), [])
})

Deno.test('CUL-3651: a tier beside an eating card nobody named keeps its own ask', () => {
  const p = runOver(saved({ ...chronic, type: 'zz', trigger: 'refused_normal_food', species: 'dog' }))
  assertEquals(p.findings.map((e) => e.text), [line('turning down a food they usually eat', 'worth a word with your vet'), general('firm').text])
})

Deno.test('CUL-3651: past its days, a weight card under a name nobody knows gives way to the one it stood in for', () => {
  const from = '2026-12-28T09:00:00.000Z'
  for (const type of ['weight_loss', 'zz']) {
    const p = runOver([{ rank: 0, text: SAVED, finding: { ...weight, type, tier: 'firm', carriedFrom: '2026-12-16T00:00:00.000Z' }, memory: { ownCard: { finding: weight, from } } }], GEN)
    assertEquals(p.findings.map((e) => { const f = e.finding as unknown as Row; return [f.type, f.carriedFrom] }), [['weight_loss', from]])
  }
})

Deno.test('CUL-3651: and the one it stood in for is still there when its days end, however many rebuilds come between', () => {
  const [own, ran] = ['2026-12-28T09:00:00.000Z', '2026-12-18T09:00:00.000Z']
  for (const type of ['weight_loss', 'zz', undefined, 'reflection', 'symptom_chronicity', 'symptom_worsening', 'symptom_burden', 'incident_red_flag', 'intake_decline']) {
    let row = runOver([{ rank: 0, text: SAVED, finding: { ...weight, type, tier: 'firm', carriedFrom: ran }, memory: { ownCard: { finding: weight, from: own } } }], GEN)
    // Until then the louder one is the only one said: Ask leads with a named card over a line that asks for more.
    assertEquals([row.findings.length, row.findings[0].text.includes('raising')], [1, false])
    for (const d of [1, 2, 3]) row = runOver(row.findings, new Date(NOW_MS + (d - 1) * DAY).toISOString(), { nowMs: NOW_MS + d * DAY })
    assertEquals(row.findings.map((e) => { const f = e.finding as unknown as Row; return [f.type, f.tier, f.carriedFrom] }), [['weight_loss', 'soft', own]], String(type))
  }
})

Deno.test('CUL-3651: a warning that holds another keeps its own line, whatever its tier, and never takes a plain one with it', () => {
  const [ran, later, own] = ['2026-12-18T09:00:00.000Z', '2026-12-27T09:00:00.000Z', '2026-12-28T09:00:00.000Z']
  const holds = (tier: unknown) => ({ rank: 0, text: SAVED, finding: { ...weight, type: 'zz', tier, carriedFrom: ran }, memory: { ownCard: { finding: weight, from: own } } })
  const tiers = (row: { findings: unknown[] }) => (row.findings as { finding: Row }[]).map((e) => [e.finding.type, e.finding.tier, e.finding.carriedFrom])
  let row = runOver([holds('firm'), { rank: 1, text: SAVED, finding: { ...chronic, type: 'zz', carriedFrom: later } }])
  assertEquals(tiers(row), [[undefined, 'firm', ran], [undefined, 'firm', later]])
  for (const d of [1, 2, 3]) row = runOver(row.findings, new Date(NOW_MS + (d - 1) * DAY).toISOString(), { nowMs: NOW_MS + d * DAY })
  assertEquals(tiers(row), [['weight_loss', 'soft', own], [undefined, 'firm', later]])
  // With nothing else to say it was one, what it holds does.
  const calm = { ...holds(undefined), finding: { type: 'timing_story', priorityClass: 'insight', carriedFrom: ran } }
  assertEquals(tiers(runOver([calm])), [[undefined, 'call_today', ran]])
})

Deno.test('CUL-3664: a call the card cannot make is said beside it, and a healthy card has none', () => {
  const NOW_WORDS = 'The read of the stool says to call your vet now.'
  const lines = (finding: Row, text = SAVED) => runOver([{ rank: 0, text, finding }]).findings.map((e) => e.text)
  for (const [f, says] of [[chronic, CHRONIC], [weight, line('a drop in weight between two weight readings', 'worth booking a vet visit')]] as const) {
    for (const tier of ['today', 'call_today']) assertEquals(lines({ ...f, tier }), [says, general('call_today').text])
    assertEquals(lines({ ...f, tier: 'call_now' }), [says, general('call_now').text])
  }
  assertEquals(lines({ ...burden, tier: 'call_today' }).length, 1)
  assertEquals(lines({ ...intake, tier: 'call_today' }), [line('turning down a food they usually eat', 'worth a word with your vet'), general('call_today').text])
  // A photo's "now" under an eating card's name is the photo's, and with its tier lost the general line keeps it.
  assertEquals(lines({ ...flag, tier: 'call_now', type: 'intake_decline' }, NOW_WORDS), [line('a photo of vomiting showing possible blood', 'call your vet now')])
  assertEquals(lines({ ...flag, type: 'intake_decline' }, NOW_WORDS), [general('call_today').text, general('call_now').text])
  for (const f of [chronic, worse, burden, { ...burden, tier: 'today' }, weight, intake, flag, { ...flag, tier: 'call_today' }]) assertEquals(lines(f).length, 1)
  assertEquals(lines({ ...flag, tier: 'call_now' }, NOW_WORDS).length, 1)
})

Deno.test('CUL-3664: a call only the words make is kept, on a card with another tier or no name', () => {
  const lines = (finding: Row, text: string) => runOver([{ rank: 0, text, finding }]).findings.map((e) => e.text)
  const [today, now] = ['Worth a call to your vet today.', 'Call your vet now.']
  assertEquals(lines(burden, today), [line('vomiting on several days close together', 'worth booking a vet visit'), general('call_today').text])
  assertEquals(lines({ ...chronic, type: 'zz' }, now), [general('call_now').text])
  assertEquals(lines({ ...chronic, type: 'zz' }, today), [general('call_today').text])
  assertEquals(lines({ ...burden, tier: 'today' }, today).length, 1)
  assertEquals(lines({ ...intake, trigger: 'sustained_refusal' }, today).length, 1)
  // A cat's card whose species was changed.
  assertEquals(lines(intake, today), [line('turning down a food they usually eat', 'worth a word with your vet'), general('call_today').text])
  assertEquals(lines({ ...intake, species: 'cat', noGoodMeal24h: true }, today).length, 1)
})

Deno.test('CUL-3664: a calm-named photo keeps its "now" when this run reads the photo again, or its reads run out', () => {
  const at = '2026-12-28T09:00:00.000Z'
  const photo: Row = { ...flag, type: 'reflection', priorityClass: 'insight', mostRecentFlaggedIso: at, flaggedIncidentCount: 1, tier: 'call_now', tierIso: at, tierReadIso: at }
  const old = { id: null, at: '2026-12-15T09:00:00.000Z', call: 'call_now', said: '2026-12-15T09:00:00.000Z', flags: [], from: '2026-12-16T01:00:00.000Z' }
  const all = (row: ReturnType<typeof runOver>) => row.findings.map((e) => e.text)
  assertEquals(all(runOver([{ rank: 0, text: SAVED, finding: photo, memory: { photoReads: [old] } }])).at(-1), general('call_now').text)
  // One marked today, or with no tier, keeps today when its reads run out.
  for (const tier of ['today', 'call_today', undefined]) assertEquals(all(runOver([{ rank: 0, text: SAVED, finding: { ...photo, tier }, memory: { photoReads: [{ ...old, call: 'call_today', flags: ['blood'] }] } }])).at(-1), general('call_today').text)
  assertEquals(all(runOver(saved(photo))), [line('a photo of vomiting showing possible blood', 'call your vet now'), general('call_now').text])
})

Deno.test('CUL-3664: a soft eating card under a calm name leaves the general line, so it never leads over a firmer one', () => {
  const dog = { ...intake, type: 'gap_shortening', priorityClass: 'insight', daysBelowBaseline: 1, ratedMealsConsidered: 9, lastGoodMealIso: GEN, noGoodMeal24h: false }
  assertEquals(runOver([...saved(dog), ...saved(chronic)]).findings.map((e) => e.text), [CHRONIC, general('standard').text])
})

Deno.test('CUL-3675: an eating card whose own words called is not given up for this run’s softer one', () => {
  // A cat who turned down salmon an hour ago, after eating it well at breakfast and for days before.
  const at = (hours: number) => new Date(NOW_MS - hours * 3_600_000).toISOString()
  const meal = (hours: number, intake_rating: string) => ({ id: `m-${hours}`, occurred_at: at(hours), meals: { intake_rating, food_item_id: 'f', food_items: { id: 'f', format: 'wet_canned', brand: 'Acme', product_name: 'Salmon', primary_protein: 'salmon', food_type: 'meal' } } })
  const cat = rows({ pet: { name: 'Rex', species: 'cat' } as SignalRows['pet'], meals: [220, 190, 160, 130, 100, 70, 44, 20, 9, 7, 5, 3].map((h) => meal(h, 'all')).concat([meal(1, 'refused')]) as unknown as SignalRows['meals'] })
  const own = (over: Row = {}): Row => ({ type: 'intake_decline', priorityClass: 'safety', trigger: 'refused_normal_food', species: 'cat', daysBelowBaseline: 1, refusedFoodLabel: null, ratedMealsConsidered: 4, allRefused: true, lastGoodMealIso: at(40), noGoodMeal24h: false, ...over })
  const cards = (finding: Row, text: unknown) => runOver([{ rank: 0, text, finding }], GEN, { rows: cat }).findings
  const soft = cards(own({ lastGoodMealIso: at(20), allRefused: undefined }), SAVED)
  assertEquals(soft.map((e) => [(e.finding as unknown as Row).trigger, e.text.includes('call your vet')]), [['refused_normal_food', false]])
  // The clock alone does not hold it; the card's own words do, and this run's card waits under it.
  assertEquals(cards(own({ allRefused: undefined }), SAVED), soft)
  const held = cards(own(), 'Rex refused every meal you rated today — call your vet today.')
  assertEquals(held.map((e) => e.text), [line('refusing every meal you rated', 'call your vet today')])
  // It states no 24 hours: this run read a good meal in them.
  assertEquals([(held[0].finding as unknown as Row).noGoodMeal24h, (held[0].finding as unknown as Row).trigger, 'memory' in held[0]], [false, undefined, true])
  // It holds on the next partial read too, and so does one that lost its words as well.
  assertEquals(runOver(held, NOW_ISO, { rows: cat, nowMs: NOW_MS + 60_000 }).findings.some((e) => e.text === held[0].text), true)
  assertEquals(cards(own(), null).map((e) => e.text), held.map((e) => e.text))
  // So does one whose last good meal was hours ago: refusing everything called whatever the clock said, and so did the words.
  for (const [over, text] of [[{}, null], [{}, 'Call your vet today.'], [{ allRefused: undefined }, 'Call your vet today.'], [{ allRefused: undefined, species: 'dog' }, 'Call your vet today.']] as const) {
    const recent = cards(own({ lastGoodMealIso: at(20), ...over }), text)
    assertEquals([recent[0].text.includes('call your vet today'), recent.some((e) => e.text === soft[0].text)], [true, false])
  }
  // A sound dog's card that calls for its own reason still gives way to this run's own.
  const dog = rows({ meals: [90, 80, 70, 60, 48, 40, 30, 20, 10, 2].map((h) => meal(h, 'refused')) as unknown as SignalRows['meals'] })
  const today = runOver([], GEN, { rows: dog }).findings
  assertStrictEquals((today[0].finding as unknown as Row).trigger, 'sustained_refusal')
  assertEquals(runOver(today, GEN, { rows: dog }).findings, today)
})

Deno.test('CUL-3675: a calm-named warning with one more core field lost leaves its ask in the general line', () => {
  const calm = { type: 'reflection', priorityClass: 'insight' }
  const photo: Row = { ...flag, ...calm, mostRecentFlaggedIso: GEN, flaggedIncidentCount: 1 }
  const eating: Row = { ...intake, ...calm, species: 'cat', daysBelowBaseline: 1, ratedMealsConsidered: 9, lastGoodMealIso: NOW_ISO, noGoodMeal24h: false }
  const only = (f: Row, tier: string) => assertEquals(runOver(saved(f)).findings as unknown[], [general(tier)])
  for (const key of ['incidentType', 'flags', 'mostRecentFlaggedIso', 'flaggedIncidentCount']) for (const lost of [without(photo, key), { ...photo, [key]: 'zz' }]) {
    only(lost, 'call_today')
    only({ ...lost, tier: 'call_today' }, 'call_today')
    for (const tier of ['call_now', 'zz']) only({ ...lost, tier }, 'call_now')
  }
  for (const key of ['trigger', 'species', 'daysBelowBaseline', 'ratedMealsConsidered']) for (const lost of [without(eating, key), { ...eating, [key]: {} }]) only(lost, 'call_today')
  // A dog's that did not call asks for a word, and one whose trigger is lost for today.
  only(without({ ...eating, species: 'dog' }, 'daysBelowBaseline'), 'standard')
  only(without({ ...eating, species: 'dog' }, 'trigger'), 'call_today')
  only({ ...eating, species: 'dog', incidentType: 'vomit', flags: null }, 'call_today')
})

Deno.test('CUL-3675: an eating card under a name that calls is said as one that calls', () => {
  for (const trigger of ['consecutive_low', 'refused_normal_food', 'refused_then_vomited']) for (const species of ['dog', 'cat']) for (const type of ['incident_red_flag', 'symptom_burden']) {
    const f = { ...intake, type, trigger, species, daysBelowBaseline: 2, lastGoodMealIso: NOW_ISO, noGoodMeal24h: false }
    const first = runOver(saved(f))
    assertEquals(first.findings.map((e) => e.text), [NOT_EATING, ''])
    assertEquals(runOver(first.findings).findings.map((e) => e.text), first.findings.map((e) => e.text))
  }
  // It is still about what its own facts say, on every later partial read too.
  const facts = { episodeCount: 2, dayCount: 2, windowMinutes: 30, firstLocalDay: '2026-12-20' }
  for (const [over, what] of [[{ trigger: 'refused_then_vomited', refusedThenVomited: facts }, 'vomiting soon after turning down a meal'], [{ refusedFoodLabel: 'Salmon' }, 'turning down a food they usually eat']] as const) {
    let row: unknown = saved({ ...intake, type: 'incident_red_flag', ...over })
    for (let i = 0; i < 3; i++) {
      row = runOver(row).findings
      assertStrictEquals((row as { text: string }[])[0].text, line(what, 'call your vet today'))
    }
  }
  // A tier that cannot be read may have been "now", as Ask says of that name.
  assertStrictEquals(runOver(saved({ ...intake, type: 'incident_red_flag', tier: 'zz' })).findings.at(-1)!.text, general('call_now').text)
  // Under a name that does not call it asks what it asked.
  assertStrictEquals(runOver(saved({ ...intake, type: 'weight_loss', tier: undefined, trigger: 'consecutive_low' })).findings[0].text.includes('call your vet today'), false)
})

Deno.test('CUL-3651: nothing the owner can write on a lost warning is sent on', () => {
  const p = runOver(saved({ ...chronic, type: 'Call 555', symptomType: 'EVIL', trial: 'EVIL', note: 'EVIL' }))
  assertEquals(p.findings as unknown[], [general('firm')])
  // A pet's name is said as typed.
  const named = runOver(saved({ ...chronic, type: 'zz', tier: 'call_now' }), GEN, { rows: rows({ pet: { name: '$& — worth a word with your vet', species: 'dog' } as SignalRows['pet'] }) })
  assertStrictEquals(named.findings[0].text, general('call_now').text.replace('Rex', () => '$& — worth a word with your vet'))
})

Deno.test('CUL-3538: the row over a loss is never a clean one: unread, disclosed, still building', () => {
  const p = runOver(null)
  assertStrictEquals(p.isBuilding, true)
  assertStrictEquals(p.summary?.hasSafety, true)
  assertStrictEquals(p.signalText, p.summary?.text)
})

Deno.test('CUL-3538: a row whose date is unreadable, or ahead of the clock, is carried from now', () => {
  for (const g of ['infinity', null, 'zz', new Date(NOW_MS + 2_000).toISOString(), '2099-01-01T00:00:00.000Z']) {
    const p = runOver(saved(chronic), g)
    assertStrictEquals(p.findings[0]?.text, CHRONIC.replace('December 29', 'December 30'), String(g))
    assertStrictEquals((p.findings[0].finding as unknown as Row).carriedFrom, NOW_ISO)
    assertEquals(runOver(null, g).findings as unknown[], [unread(NOW_ISO)])
    // The card's own date, when it can be read, is still the one it says.
    const own = '2026-12-20T09:00:00.000Z'
    assertStrictEquals((runOver(saved({ ...chronic, carriedFrom: own }), g).findings[0].finding as unknown as Row).carriedFrom, own)
  }
})

Deno.test('CUL-3538: a chain of incomplete reads ends a mended card and an unread entry on the same day, and never sooner', () => {
  for (const first of [saved(without(chronic, 'priorityClass')), [null], saved({ ...flag, tier: 'zz' }), ...['call_now', 'today', 'firm', 'soft', 'zz'].map((tier) => saved({ ...chronic, type: 'zz', tier }))]) {
    const words = runOver(first).findings.map((e) => e.text)
    let row = runOver(first)
    const count = row.findings.length
    const start = Date.parse(GEN)
    for (let d = 2; d <= CARRY_MAX_DAYS; d++) {
      row = runOver(row.findings, new Date(start + (d - 1) * DAY).toISOString(), { nowMs: start + d * DAY })
      assertStrictEquals(row.findings.length, count, `day ${d}`)
      assertEquals(row.findings.map((e) => e.text), words)
      for (const e of row.findings) assertStrictEquals((e.finding as unknown as Row).carriedFrom, GEN)
    }
    const after = start + (CARRY_MAX_DAYS + 1) * DAY
    assertEquals(runOver(row.findings, new Date(after - DAY).toISOString(), { nowMs: after }).findings, [])
  }
})

Deno.test('CUL-3538: a lost tier holds this run\'s own card at its loudest, wherever in the row it sits', () => {
  const symptoms = [6, 5, 3, 1].map((d, i) => ({ id: `v-${i}`, event_type: 'vomit', occurred_at: new Date(NOW_MS - d * DAY).toISOString(), occurred_at_confidence: null, severity: null })) as unknown as SignalRows['symptoms']
  const tierOver = (prior: unknown) => {
    const cards = runOver(prior, GEN, { rows: rows({ symptoms }) }).findings.filter((e) => e.finding.type === 'symptom_burden')
    assertStrictEquals(cards.length, 1)
    return (cards[0].finding as unknown as Row).tier
  }
  assertStrictEquals(tierOver([]), 'soon')
  assertStrictEquals(tierOver(saved(burden)), 'soon')
  assertStrictEquals(tierOver(saved(without(burden, 'tier'))), 'today')
  assertStrictEquals(tierOver(saved({ ...without(burden, 'priorityClass'), tier: 'today' })), 'today')
  assertStrictEquals(tierOver([...saved(burden), { rank: 1, text: 'x', finding: { ...burden, tier: 'zz' } }]), 'today')
})

Deno.test('CUL-3538: every safety type the engine has is carried when its class is lost', () => {
  const each: Record<keyof typeof SAFETY_TYPE_ORDER, Row> = {
    symptom_chronicity: chronic, symptom_worsening: worse, symptom_burden: burden, weight_loss: weight, intake_decline: intake, incident_red_flag: flag,
  }
  for (const [type, f] of Object.entries(each)) {
    assertEquals(readPriorSafetyEntries(saved(without(f, 'priorityClass')), GEN, NOW_MS).entries.map((e) => e.finding.type), [type])
  }
  // And every sign the engine reads can be named.
  for (const symptomType of CORRELATION_SYMPTOM_TYPES) assertStrictEquals(readPriorSafetyEntries(saved({ ...chronic, symptomType }), GEN, NOW_MS).lostFromIso, null, symptomType)
})
