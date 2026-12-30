// Engines v3 PR-19 (EN-8, CUL-1413): the weight lane in detection.
// Run with: deno test --allow-read=supabase/functions supabase/functions/generate-signal/detection.weight.test.ts
//
// The predicate's own cases live in lib/weightStory.test.ts (jest). This file covers what the
// engine adds: the lane is dark until the shell hands it `input.weight` (and absent is
// byte-identical), every species gets the rows (W8), the rank (W7), the template-only sentence
// in pounds with no percentage (WG-4), and MFU-8's registries.

import { strict as assert } from 'node:assert'
import {
  DEFAULT_CONFIG,
  SAFETY_TYPE_ORDER,
  detectSignals,
  detectWeightLoss,
  detectWeightRecheck,
  rankFindings,
  type DetectionInput,
  type Finding,
  type Species,
  type SymptomBurdenFinding,
  type SymptomChronicityFinding,
  type WeightLossFinding,
} from './detection.ts'
import {
  phrasingPayload,
  canRenderCarried,
  templateCarried,
  templateForFinding,
  templateWeightLoss,
  templateWeightRecheck,
  validatePhrasing,
} from './phrasing.ts'
import { curateFindings } from './phrasing.ts'
import type { WeightReading } from '../../../lib/weightStory.ts'

const NOW = '2026-10-03T12:00:00.000Z'
const home = (kg: number, day: string): WeightReading => ({ kg, occurredAt: `${day}T09:00:00Z`, source: 'home_scale' })
const clinic = (kg: number, day: string): WeightReading => ({ kg, occurredAt: `${day}T09:00:00Z`, source: 'clinic' })

// The Nyx record with June re-entered as a home reading (spec §8, row 3).
const NYX = [home(4.4, '2026-06-15'), clinic(3.73, '2026-09-16')]

function input(over: Partial<DetectionInput> = {}, species: Species = 'cat'): DetectionInput {
  return {
    pet: { name: 'Nyx', species, dietTrialActive: false },
    symptomEvents: [],
    mealEvents: [],
    now: NOW,
    ...over,
  }
}

Deno.test('dark: with no `weight` input the lane is silent, and detection is byte-identical', () => {
  assert.deepEqual(detectWeightLoss(input()), [])
  const without = detectSignals(input(), DEFAULT_CONFIG)
  const withUndefined = detectSignals(input({ weight: undefined }), DEFAULT_CONFIG)
  assert.deepEqual(withUndefined, without)
})

Deno.test('the Nyx record raises the firm row, both readings named with their sources', () => {
  const [f, ...rest] = detectWeightLoss(input({ weight: { readings: NYX, dateOfBirth: '2023-09-01' } }))
  assert.equal(rest.length, 0)
  assert.equal(f.type, 'weight_loss')
  assert.equal(f.priorityClass, 'safety')
  assert.equal(f.tier, 'firm')
  assert.deepEqual(f.high, { kg: 4.4, occurredAt: '2026-06-15T09:00:00Z', source: 'home_scale', confirmed: true })
  assert.deepEqual(f.low, { kg: 3.73, occurredAt: '2026-09-16T09:00:00Z', source: 'clinic', confirmed: true })
  // The sentence says June was one home reading (spec §8); W2's 0.67 kg is what confirmed it.
  assert.deepEqual(f.highBefore, { ...f.high, confirmed: false })
  assert.deepEqual(f.latest, f.low)
  assert.equal(f.latestDay, '2026-09-16')
  assert.equal(f.associationalOnly, true)
})

Deno.test("today's Nyx record (one reading) is silent", () => {
  assert.deepEqual(detectWeightLoss(input({ weight: { readings: [NYX[1]], dateOfBirth: '2023-09-01' } })), [])
})

Deno.test('W8: every species gets the rows, species "other" included', () => {
  for (const species of ['cat', 'dog', 'other'] as Species[]) {
    const out = detectWeightLoss(input({ weight: { readings: NYX, dateOfBirth: '2023-09-01' } }, species))
    assert.equal(out.length, 1, species)
  }
})

Deno.test('the lane reads the shell-supplied record through detectSignals, safety-ranked', () => {
  const out = detectSignals(input({ weight: { readings: NYX, dateOfBirth: '2023-09-01' } }), DEFAULT_CONFIG)
  const w = out.find((r) => r.finding.type === 'weight_loss')
  assert.ok(w)
  assert.equal(w.rank, 0)
})

Deno.test('W7: the weight row sits below the burden card and above chronicity', () => {
  assert.ok(SAFETY_TYPE_ORDER.symptom_burden < SAFETY_TYPE_ORDER.weight_loss)
  assert.ok(SAFETY_TYPE_ORDER.weight_loss < SAFETY_TYPE_ORDER.symptom_chronicity)
  const weight = detectWeightLoss(input({ weight: { readings: NYX, dateOfBirth: '2023-09-01' } }))[0]
  const burden = { type: 'symptom_burden', priorityClass: 'safety', symptomType: 'vomit' } as SymptomBurdenFinding
  const chronic = { type: 'symptom_chronicity', priorityClass: 'safety', symptomType: 'vomit' } as SymptomChronicityFinding
  const ranked = rankFindings([chronic, weight, burden] as Finding[], { name: 'Nyx', species: 'cat', dietTrialActive: false })
  assert.deepEqual(ranked.map((r) => r.finding.type), ['symptom_burden', 'weight_loss', 'symptom_chronicity'])
})

// ── The sentence ────────────────────────────────────────────────────────────

const nyxFinding = (): WeightLossFinding =>
  detectWeightLoss(input({ weight: { readings: NYX, dateOfBirth: '2023-09-01' } }))[0]

Deno.test('the template: pounds, dates and sources; the firm ask; no percentage and no difference (WG-4)', () => {
  const t = templateWeightLoss(nyxFinding(), 'Nyx')
  assert.equal(t, 'Nyx weighed 8.2 lb on September 16, 2026 at the vet, down from 9.7 lb on June 15, 2026 on a home scale, a single reading — worth booking a vet visit.')
  assert.equal(templateForFinding(nyxFinding(), 'Nyx'), t)
  assert.ok(!/%|percent/.test(t))
})

Deno.test('the template: a single-reading high says so, and the soft ask', () => {
  const [f] = detectWeightLoss(
    input({
      weight: {
        readings: [home(4.2, '2026-06-03'), home(3.74, '2026-07-03'), home(3.73, '2026-08-03'), home(3.72, '2026-09-03')],
        dateOfBirth: '2020-01-01',
      },
    }),
  )
  assert.equal(f.basis, 'single_high')
  assert.equal(
    templateWeightLoss(f, 'Miso'),
    'Miso weighed 8.2 lb on September 3, 2026 on a home scale, down from 9.3 lb on June 3, 2026 on a home scale, a single reading — worth raising with your vet.',
  )
})

Deno.test("the template dates a reading on the owner's day, not UTC's, and always with its year", () => {
  // 20:00 PDT on Sep 16 is 03:00 UTC on Sep 17.
  const late = [home(4.4, '2026-06-15'), { kg: 3.73, occurredAt: '2026-09-17T03:00:00Z', source: 'clinic' as const }]
  const [la] = detectWeightLoss(input({ timezone: 'America/Los_Angeles', weight: { readings: late, dateOfBirth: '2023-09-01' } }))
  assert.equal(la.latestDay, '2026-09-16')
  assert.ok(templateWeightLoss(la, 'Nyx').includes('on September 16, 2026 at the vet'))
  const [utc] = detectWeightLoss(input({ weight: { readings: late, dateOfBirth: '2023-09-01' } }))
  assert.equal(utc.latestDay, '2026-09-17')
  // Last October's reading carries its year (the window is twelve months).
  const [old] = detectWeightLoss(input({ weight: { readings: [clinic(5.0, '2025-10-10'), clinic(4.4, '2026-09-16')], dateOfBirth: '2020-01-01' } }))
  assert.ok(templateWeightLoss(old, 'Nyx').includes('11.0 lb on October 10, 2025 at the vet'))
})

Deno.test('the template never carries a verdict word or a cause', () => {
  const t = templateWeightLoss(nyxFinding(), 'Nyx')
  assert.ok(!/\b(stable|healthy|fine|normal|good|because|due to|cause)\b/i.test(t))
})

// ── MFU-8: the registries ───────────────────────────────────────────────────

Deno.test('template-only: validatePhrasing refuses every model sentence, even one quoting the template', () => {
  const f = nyxFinding()
  assert.equal(validatePhrasing(templateWeightLoss(f, 'Nyx'), f), false)
  assert.equal(validatePhrasing('Nyx has lost a little weight — worth booking a vet visit.', f), false)
})

Deno.test('the template-only list in index.ts names weight_loss (saves the model call)', async () => {
  const src = await Deno.readTextFile(new URL('./index.ts', import.meta.url))
  // Inside the template-only `if (...) { return fallback }`, last or followed by another clause
  // (PR-30s added I5's after it).
  const list = src.slice(src.indexOf("finding.type === 'reflection' ||"))
  const block = list.slice(0, list.indexOf('return fallback'))
  assert.ok(/finding\.type === 'weight_loss'\s*(\|\||\n?\s*\)\s*\{)/.test(block))
})

Deno.test('a carried weight card renders with its tier ask, and only its exact template passes', () => {
  const carriedFrom = '2026-10-01T12:00:00.000Z'
  const f = { ...nyxFinding(), carriedFrom }
  assert.equal(canRenderCarried(f), true)
  assert.equal(canRenderCarried({ type: 'weight_loss', tier: 'loud' }), false)
  const line = templateCarried(f, 'Nyx', carriedFrom)
  assert.ok(line.includes('a drop in weight between two weight readings — worth booking a vet visit.'))
  assert.equal(validatePhrasing(line, f), true)
  assert.equal(validatePhrasing(line.replace('booking a vet visit', 'raising with your vet'), f), false)
  const soft = { ...f, tier: 'soft' as const }
  assert.ok(templateCarried(soft, 'Nyx', carriedFrom).includes('worth raising with your vet.'))
})

Deno.test('the phrasing payload carries pounds and the tier, never kilograms or a percentage', () => {
  const p = phrasingPayload(nyxFinding(), 'Nyx') as Record<string, unknown>
  assert.equal(p.insight_type, 'weight_loss')
  assert.equal(p.latest_lb, 8.2)
  assert.equal(p.earlier_lb, 9.7)
  assert.ok(!JSON.stringify(p).includes('%'))
})

// ── CUL-1414: a weight typed in long after it was taken says so ──

Deno.test('a reading typed in 14 local days or more after it was taken carries the day, and the sentence says it', () => {
  const at = (createdAt: string | undefined) => {
    const readings = [{ ...NYX[0], createdAt }, { ...NYX[1], createdAt: '2026-09-16T09:01:00Z' }]
    const [f] = detectWeightLoss(input({ weight: { readings, dateOfBirth: '2023-09-01' } }))
    return f
  }
  const late = at('2026-10-02T18:00:00Z')
  assert.equal(late.highBeforeEnteredDay, '2026-10-02')
  assert.equal('latestEnteredDay' in late, false)
  assert.match(templateWeightLoss(late, 'Nyx'), /on June 15, 2026 on a home scale, a single reading, typed in on October 2, 2026 — worth booking a vet visit\.$/)
  assert.equal(at('2026-06-29T09:00:00Z').highBeforeEnteredDay, '2026-06-29')
  for (const soon of ['2026-06-15T09:00:00Z', '2026-06-28T23:00:00Z', undefined, 'x']) {
    const f = at(soon)
    assert.equal('highBeforeEnteredDay' in f, false)
    assert.doesNotMatch(templateWeightLoss(f, 'Nyx'), /typed in/)
  }
})

Deno.test('the latest reading typed in late says so too, on the owner’s own day', () => {
  const readings = [{ ...NYX[0], createdAt: NYX[0].occurredAt }, { ...NYX[1], createdAt: '2026-10-02T03:00:00Z' }]
  const [f] = detectWeightLoss(input({ timezone: 'America/New_York', weight: { readings, dateOfBirth: '2023-09-01' } }))
  assert.equal(f.latestEnteredDay, '2026-10-01')
  assert.match(templateWeightLoss(f, 'Nyx'), /typed in on October 1, 2026, down from/)
})

Deno.test('the same weight on two days is not called a single reading, and one weight alone still is', () => {
  const find = (readings: WeightReading[]) => detectWeightLoss(input({ weight: { readings, dateOfBirth: '2020-01-01' } }))[0]
  const twice = find([home(5, '2026-03-01'), home(4.2, '2026-05-01'), home(4.2, '2026-05-08')])
  assert.equal(twice.tier, 'firm')
  assert.equal(twice.latest.confirmed, true)
  assert.equal(twice.highBefore.confirmed, false)
  assert.equal(find([home(5, '2026-03-01'), home(4.2, '2026-05-08')]).latest.confirmed, false)
})

Deno.test('a weight typed on its day and copied months later is not called typed in late', () => {
  const readings = [{ ...NYX[0], createdAt: NYX[0].occurredAt }, { ...NYX[0], createdAt: '2026-10-02T09:00:00Z' }, NYX[1]]
  const [f] = detectWeightLoss(input({ weight: { readings, dateOfBirth: '2023-09-01' } }))
  assert.equal('highBeforeEnteredDay' in f, false)
})

Deno.test('an equal weight that is not the weigh-in beside it confirms nothing', () => {
  const find = (readings: WeightReading[], standDowns: string[] = []) =>
    detectWeightLoss(input({ weight: { readings, dateOfBirth: '2020-01-01', standDowns } }))[0]
  // Gained, then fell back: January's 4.2 says nothing about May's.
  assert.equal(find([home(4.2, '2026-01-01'), home(5, '2026-03-01'), home(4.2, '2026-05-08')]).latest.confirmed, false)
  // Older than the window, and past the 60 days two readings may support each other over.
  assert.equal(find([home(4.2, '2023-05-01'), home(5, '2026-03-01'), home(4.2, '2026-05-08')]).latest.confirmed, false)
  assert.equal(find([home(5, '2026-01-01'), home(4.2, '2026-03-01'), home(4.2, '2026-05-08')]).latest.confirmed, false)
  // From the other kind of scale, and an estimate between two real ones is not a neighbour.
  assert.equal(find([home(5, '2026-03-01'), { ...home(4.2, '2026-05-01'), source: 'estimate' }, home(4.2, '2026-05-08')]).latest.confirmed, false)
  assert.equal(find([home(5, '2026-03-01'), home(4.2, '2026-05-01'), { ...home(4.4, '2026-05-04'), source: 'estimate' }, home(4.2, '2026-05-08')]).latest.confirmed, true)
  // Taken before the owner stood the last finding down.
  const stood = find([home(4.2, '2026-04-20'), home(5, '2026-04-28'), home(4.2, '2026-05-08')], ['2026-04-24T00:00:00Z'])
  assert.equal(stood === undefined || stood.latest.confirmed === false, true)
})

// ── CUL-3463 (W5): one weigh-in past the line asks for a second ──

const ONCE = [home(4.0, '2026-08-01'), home(3.98, '2026-08-20'), home(3.75, '2026-09-20')]
const weightIn = (readings: WeightReading[]) => input({ weight: { readings, dateOfBirth: '2020-01-01' } })

Deno.test('one low weigh-in is a request, never a weight_loss, and it goes when a second decides it', () => {
  assert.deepEqual(detectWeightLoss(weightIn(ONCE)), [])
  const [f] = detectWeightRecheck(weightIn(ONCE))
  assert.equal(f.type, 'weight_recheck')
  assert.equal(f.priorityClass, 'insight')
  assert.equal('tier' in f, false)
  assert.equal(templateForFinding(f, 'Miso'), 'Miso weighed 8.3 lb on September 20, 2026 on a home scale, down from 8.8 lb on August 1, 2026 on a home scale. One reading so far. Weigh again this week to check.')
  assert.doesNotMatch(templateWeightRecheck({ ...f, loneLow: false }, 'Miso'), /so far/)
  assert.doesNotMatch(templateWeightRecheck(f, 'Miso'), /vet\b|%|fine|normal/i)
  assert.equal(validatePhrasing(templateWeightRecheck(f, 'Miso'), f), false)
  const [kitten] = detectWeightRecheck(weightIn([home(0.36, '2026-08-01'), home(0.36, '2026-08-20'), home(0.341, '2026-09-20')]))
  assert.equal(templateWeightRecheck(kitten, 'Miso'), 'Miso weighed less on September 20, 2026 than on August 1, 2026. Weigh again this week to check.')
  // The exact same number again is the second weigh-in it asked for.
  const again = weightIn([...ONCE, home(3.75, '2026-09-27')])
  assert.deepEqual(detectWeightRecheck(again), [])
  assert.equal(detectWeightLoss(again)[0].tier, 'soft')
  assert.deepEqual(detectWeightRecheck(input()), [])
})

Deno.test('the request sits under every warning, over the rest, and the layout cap never drops it', () => {
  const [f] = detectWeightRecheck(weightIn(ONCE))
  const chronic = { type: 'symptom_chronicity', priorityClass: 'safety', symptomType: 'vomit' } as SymptomChronicityFinding
  const rest = ['trial_response', 'food_symptom_correlation', 'postprandial_timing', 'gap_shortening']
    .map((type) => ({ type, priorityClass: 'insight', symptomType: 'vomit' }) as unknown as Finding)
  const ranked = curateFindings(rankFindings([...rest, f, chronic], { name: 'Miso', species: 'cat', dietTrialActive: true }))
  assert.deepEqual(ranked.slice(0, 2).map((r) => r.finding.type), ['symptom_chronicity', 'weight_recheck'])
  assert.equal(ranked.length, 6)
  assert.equal(ranked[5].finding.type, 'gap_shortening')
})

Deno.test('index.ts never sends the request to the model', async () => {
  const src = await Deno.readTextFile(new URL('./index.ts', import.meta.url))
  const list = src.slice(src.indexOf("finding.type === 'reflection' ||"))
  assert.ok(list.slice(0, list.indexOf('return fallback')).includes("finding.type === 'weight_recheck'"))
})

// ── CUL-3478: a loss the app raised outlives the 12-month window ───────────────
Deno.test('a raised loss whose high is past a year old is still raised, dated with its year and the days it read', () => {
  const readings = [home(4.4, '2025-06-01'), home(4.4, '2025-06-15'), home(4.1, '2025-10-01'), home(4.1, '2025-10-15'), home(3.85, '2026-09-20')]
  const [f] = detectWeightLoss(input({ weight: { readings, dateOfBirth: '2020-01-01' } }))
  assert.equal(f.highBeforeDay, '2025-06-01')
  assert.equal(f.windowDays, 490)
  assert.match(templateWeightLoss(f, 'Nyx'), /8\.5 lb on September 20, 2026 .*down from 9\.7 lb on June 1, 2025 on a home scale/)
  assert.deepEqual(detectWeightRecheck(input({ weight: { readings, dateOfBirth: '2020-01-01' } })), [])
  // Confirmed, it is the firm row: 12.5%, not the 6% the window alone would leave.
  const [firm] = detectWeightLoss(input({ weight: { readings: [...readings, home(3.85, '2026-09-27')], dateOfBirth: '2020-01-01' } }))
  assert.equal(firm.tier, 'firm')
  assert.equal(firm.high.kg, 4.4)
})
