// Mixed meals row 3 (CUL-2052): the vet report reads a bowl.
//
// Spec docs/nyx-mixed-meals-requirements.md §7.3 (the report rows) and §10 "Clinical
// readers". A trial fixture in the shape of `trial.test.ts`: a hydrolysed-soy trial
// started 1 June 2026, a meal a day.
import { strict as assert } from 'node:assert'
import {
  assembleReport,
  bowlLabel,
  buildDetectionInput,
  dedupeEvents,
  resolveScope,
  type ReportEventInput,
  type ReportInput,
  type ReportMealComponent,
} from './report.ts'
import { offDietInSpanClause, renderReport } from './render.ts'
import { cooperInput } from './cooperDemo.testutil.ts'
import { buildDocumentV2 } from './documentV2.ts'
import { renderPrintV2 } from './renderPrintV2.ts'
import { offDietUnreadNote } from './sheet1CarryV2.ts'

function plain(html: string): string {
  return html
    .replace(/<[^>]+>/g, '')
    .replace(/&mdash;/g, '—').replace(/&ndash;/g, '–').replace(/&rsquo;/g, '’').replace(/&ldquo;/g, '“').replace(/&rdquo;/g, '”')
    .replace(/&middot;/g, '·').replace(/&times;/g, '×').replace(/&rarr;/g, '→')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ')
}

const NOW = '2026-07-02T12:00:00Z'
const TZ = 'America/New_York'
const at = (date: string, time = '14:00:00') => `${date}T${time}Z`
let seq = 0
const nextId = (p: string) => `${p}-${++seq}`

const HP = { foodItemId: 'f-hp', brand: 'Royal Canin', productName: 'Hydrolyzed HP', proteins: ['soy'] }
const CHICKEN = { foodItemId: 'f-chk', brand: 'Fancy', productName: 'Chicken Pâté', proteins: ['chicken'] }
const RABBIT = { foodItemId: 'f-rab', brand: 'Zignature', productName: 'Rabbit', proteins: ['rabbit'] }

type Food = typeof HP

function plainMeal(date: string, f: Food, time = '13:00:00', rating: 'all' | 'refused' | null = null): ReportEventInput {
  return {
    id: nextId('meal'), type: 'meal', occurredAt: at(date, time), occurredAtConfidence: 'witnessed',
    occurredAtEarliest: null, occurredAtLatest: null, severity: null, notes: null, loggedAt: at(date, time),
    meal: {
      foodItemId: f.foodItemId, intakeRating: rating, quantity: null, foodType: 'meal', format: null,
      primaryProtein: f.proteins[0], proteins: f.proteins, ingredientsNotes: null, extractionConfidence: null,
      brand: f.brand, productName: f.productName,
    },
  }
}

function part(f: Food, share: number): ReportMealComponent {
  return {
    foodItemId: f.foodItemId, snapshotLabel: `${f.brand} ${f.productName}`, foodKey: `id:${f.foodItemId}`,
    foodType: 'meal', format: null, primaryProtein: f.proteins[0], proteins: f.proteins,
    ingredientsNotes: null, extractionConfidence: null, brand: f.brand, productName: f.productName,
    share, normalizedShare: share, shareSource: 'preset', amountValue: null, amountUnit: null,
  }
}

function mixMeal(
  date: string,
  parts: ReportMealComponent[],
  o: { time?: string; writtenAtMs?: number | null; status?: 'mix' | 'incomplete'; rating?: 'all' | 'refused' | null } = {},
): ReportEventInput {
  const time = o.time ?? '13:00:00'
  const keys = parts.map((p) => p.foodKey).sort()
  return {
    id: nextId('mix'), type: 'meal', occurredAt: at(date, time), occurredAtConfidence: 'witnessed',
    occurredAtEarliest: null, occurredAtLatest: null, severity: null, notes: null, loggedAt: at(date, time),
    meal: {
      foodItemId: null, intakeRating: o.rating ?? null, quantity: null, foodType: 'meal', format: null,
      primaryProtein: null, proteins: null, ingredientsNotes: null, extractionConfidence: null,
      brand: null, productName: null,
      bowl: {
        status: o.status ?? 'mix', components: parts, compositionKey: keys.join('+'),
        compositionKeyWithRatio: keys.join('+'), writtenAtMs: o.writtenAtMs ?? Date.parse(at(date, time)),
      },
    },
  }
}

function days(from: string, to: string): string[] {
  const out: string[] = []
  for (let ms = Date.parse(`${from}T00:00:00Z`); ms <= Date.parse(`${to}T00:00:00Z`); ms += 86_400_000) {
    out.push(new Date(ms).toISOString().slice(0, 10))
  }
  return out
}

const TRIAL_FOOD = {
  foodItemId: 'f-hp', foodLabel: 'Royal Canin Hydrolyzed HP', role: 'primary_diet', allowedFrom: '2026-06-01',
  allowedUntil: null, primaryProtein: 'soy', brand: 'Royal Canin', productName: 'Hydrolyzed HP', proteins: ['soy'],
  ingredientsNotes: 'Hydrolysed soy protein, rice',
}

function trialInput(events: ReportEventInput[], allowedFoods: unknown[] = [TRIAL_FOOD]): ReportInput {
  return {
    now: NOW, engineFlags: { on: [], readOk: true }, timezone: TZ,
    pet: { id: 'pet-1', name: 'Cooper', species: 'dog', breed: 'Labrador', sex: 'male', dateOfBirth: '2020-01-01', weightKg: 31 },
    ownerName: 'Jordan', events, aiAnalyses: [], weightChecks: [], doses: [], medications: [], medicationItems: [],
    vetVisits: [], feedingArrangements: [], conditions: [], audience: { kind: 'owner', includeLookNotes: true },
    dietTrials: [{
      id: 'trial-1', foodItemId: 'f-hp', startedAt: '2026-06-01', targetDurationDays: 56, status: 'active',
      completedAt: null, endedAt: null, indication: 'skin', vetName: 'Dr. Chen', foodLabel: 'Royal Canin Hydrolyzed HP',
      primaryProtein: 'soy', proteins: ['soy'], allowedFoods: allowedFoods as never,
    }],
  }
}

const dailyTrial = () => days('2026-06-01', '2026-07-01').map((d) => plainMeal(d, HP))

Deno.test('§10: a trial-food + chicken bowl: one off-diet feeding, appendix C names the chicken, never the dominant food', () => {
  const events = [...dailyTrial(), mixMeal('2026-06-20', [part(HP, 0.75), part(CHICKEN, 0.25)], { time: '18:00:00' })]
  const snap = assembleReport(trialInput(events))
  assert.equal(snap.trial?.exposures.offDiet, 1)
  assert.equal(snap.trial?.exposures.mixedWithTrialDiet, 1)
  assert.ok(snap.trial?.antigenTally.some((a) => a.protein === 'chicken'), 'chicken is in the antigen tally')
  const row = snap.provenance.confounders.find((c) => c.eventId === events[events.length - 1].id)
  assert.ok(row, 'the bowl is in appendix C')
  assert.match(row!.foodLabel ?? '', /^Fancy Chicken Pâté, in a mixed bowl with the trial diet$/)
  const p = plain(renderReport(snap))
  assert.match(p, /After Day 1, 1 off-diet feeding was a mixed bowl that also held the trial diet/)
  assert.match(p, /Fancy Chicken Pâté, in a mixed bowl with the trial diet/)
  // Cold read: an exposure by presence, with the bowl's intake stated beside it.
  assert.match(p, /offered in the bowl; intake recorded for the bowl: not recorded, so how much of this food was eaten is unknown/)
})

Deno.test('cold read: switch bowls and an in-trial bowl of the same foods are two meal-log rows', () => {
  const OLD = { foodItemId: 'f-old', brand: 'Purina', productName: 'Chicken Kibble', proteins: ['chicken'] }
  const events = [
    mixMeal('2026-05-29', [part(OLD, 0.5), part(HP, 0.5)]),
    mixMeal('2026-05-31', [part(OLD, 0.25), part(HP, 0.75)]),
    ...dailyTrial(),
    mixMeal('2026-06-15', [part(HP, 0.75), part(OLD, 0.25)], { time: '18:00:00', rating: 'refused' }),
  ]
  const snap = assembleReport(trialInput(events))
  // The window opens at Day 1 here, so only the in-trial bowl is in the meal log, labelled
  // by its phase; the switch bowls are on page 1's switch row instead.
  const labels = snap.diet.mealItems.filter((i) => i.mix).map((i) => i.foodLabel)
  assert.deepEqual(labels, ['Royal Canin Hydrolyzed HP + Purina Chicken Kibble, mixed, during the trial'])
  assert.equal(snap.trial?.transition?.mixedDaysBeforeDay1, 2)
  const row = snap.provenance.confounders.find((c) => c.eventId === events[events.length - 1].id)
  assert.equal(row?.bowlIntake, 'refused')
})

Deno.test('§10: a plain rabbit meal and a rabbit-dominant mix within 60 s do NOT collapse', () => {
  const a = plainMeal('2026-06-10', RABBIT, '13:00:00')
  const b = mixMeal('2026-06-10', [part(RABBIT, 0.75), part(CHICKEN, 0.25)], { time: '13:00:30' })
  const { events } = dedupeEvents([a, b], new Set())
  assert.equal(events.length, 2)
  // Two identical mixes a few seconds apart ARE one bowl logged twice.
  const c = mixMeal('2026-06-10', [part(CHICKEN, 0.25), part(RABBIT, 0.75)], { time: '13:00:40' })
  assert.equal(dedupeEvents([b, c], new Set()).events.length, 1)
})

Deno.test('pass 1 (report half): a bowl with one unchecked component never prints the rung-3 all-clear', () => {
  // A second trial-diet row with no designated protein darkens the arm (R7(c)).
  const WET = { ...TRIAL_FOOD, foodItemId: 'f-wet', foodLabel: 'Royal Canin HP Wet', productName: 'HP Wet', primaryProtein: null, proteins: ['soy', 'pork'] }
  const LAMB = { foodItemId: 'f-lamb', brand: 'Acme', productName: 'Lamb Loaf', proteins: ['lamb'] }
  const events = [...dailyTrial(), mixMeal('2026-06-20', [part(HP, 0.5), part(LAMB, 0.5)], { time: '18:00:00' })]
  const snap = assembleReport(trialInput(events, [TRIAL_FOOD, WET]))
  const row = snap.provenance.confounders.find((c) => c.eventId === events[events.length - 1].id)
  assert.ok(row, 'the bowl is listed')
  assert.equal(row!.attributionChecked, false)
  const p = plain(renderReport(snap))
  assert.ok(!/Acme Lamb Loaf, in a mixed bowl with the trial diet[^|]*its label carries nothing the trial diet does not/.test(p))
  assert.ok(!p.includes('its label carries nothing the trial diet does not'))
})

Deno.test('§7.3: a mix is its own meal-log row and names every share, first bowl to last', () => {
  const events = [
    ...dailyTrial(),
    mixMeal('2026-06-10', [part(RABBIT, 0.75), part(CHICKEN, 0.25)], { time: '18:00:00', rating: 'all' }),
    mixMeal('2026-06-12', [part(CHICKEN, 0.5), part(RABBIT, 0.5)], { time: '18:00:00', rating: 'refused' }),
  ]
  const snap = assembleReport(trialInput(events))
  const mixRow = snap.diet.mealItems.find((i) => i.mix)
  assert.ok(mixRow)
  assert.equal(mixRow!.count, 2)
  assert.equal(mixRow!.foodLabel, 'Zignature Rabbit + Fancy Chicken Pâté, mixed, during the trial')
  // The plain trial food's row is untouched by the bowl's ratings (§5.4).
  const hp = snap.diet.mealItems.find((i) => i.foodLabel === 'Royal Canin Hydrolyzed HP')
  assert.ok(hp && !hp.intakeBreakdown.some((b) => b.rating === 'refused'))
  const p = plain(renderReport(snap))
  assert.match(p, /Zignature Rabbit about ¾ → about ½ · Fancy Chicken Pâté about ¼ → about ½ \(owner’s estimate of what went into the bowl, not of what was eaten\)/)
})

Deno.test('§7.3: a bowl edited more than 24h after the meal says so on appendix C', () => {
  const late = Date.parse(at('2026-06-23', '09:00:00'))
  const events = [...dailyTrial(), mixMeal('2026-06-20', [part(HP, 0.75), part(CHICKEN, 0.25)], { time: '18:00:00', writtenAtMs: late })]
  const snap = assembleReport(trialInput(events))
  const row = snap.provenance.confounders.find((c) => c.eventId === events[events.length - 1].id)
  assert.equal(row?.editedOn, '2026-06-23')
  assert.match(plain(renderReport(snap)), /the foods in this bowl were edited on Jun 23/)
})

Deno.test('§6.1: a mixed switch before Day 1 prints first fed, its share and the mixed days; Day 1 stays the owner\'s', () => {
  const OLD = { foodItemId: 'f-old', brand: 'Purina', productName: 'Chicken Kibble', proteins: ['chicken'] }
  const events = [
    mixMeal('2026-05-27', [part(OLD, 0.75), part(HP, 0.25)]),
    mixMeal('2026-05-29', [part(OLD, 0.5), part(HP, 0.5)]),
    mixMeal('2026-05-31', [part(OLD, 0.25), part(HP, 0.75)]),
    ...dailyTrial(),
  ]
  const snap = assembleReport(trialInput(events))
  const p = plain(renderReport(snap))
  assert.match(p, /Day 1 \(Jun 1\) is the date the owner entered\./)
  assert.match(p, /In this record, the trial diet was first fed May 27, mixed with Purina Chicken Kibble, trial diet about ¼ of what went into the bowl \(owner’s estimate, not what was eaten\)\./)
  assert.match(p, /fed on 3 days before Day 1, mixed with Purina Chicken Kibble on 3 of them/)
  // The previous diet counts the old food in each bowl, never the trial diet (CUL-1997).
  assert.deepEqual(snap.diet.previousDiet?.labels, ['Purina Chicken Kibble'])
})

Deno.test('§10: CUL-1997\'s demo story renders "first fed" and the days before Day 1 on page 1', () => {
  const p = plain(renderReport(assembleReport({ ...cooperInput(), audience: { kind: 'owner', includeLookNotes: true } })))
  assert.match(p, /In this record, the trial diet was first fed Sep 25\./)
  assert.match(p, /fed on 3 days before Day 1/)
})

Deno.test('adversarial pass 2, break 1: a trial fed only in mixed bowls still has its allowed list', () => {
  const events = days('2026-06-01', '2026-07-01').map((d) => mixMeal(d, [part(HP, 0.75), part(CHICKEN, 0.25)]))
  const snap = assembleReport(trialInput(events))
  assert.equal(snap.trial?.allowedSetUnavailable, false)
  assert.equal(snap.trial?.exposures.offDiet, 31)
  assert.ok(!plain(renderReport(snap)).includes('No allowed-food list is recorded'))
})

Deno.test('a report with no mixed bowl prints no switch row beyond what the record shows', () => {
  const p = plain(renderReport(assembleReport(trialInput(dailyTrial()))))
  assert.ok(!p.includes('mixed bowl'))
  assert.ok(!p.includes('New foods after the trial'))
})

// CUL-2096: a bowl with no live component names its foods as last recorded, and says the
// record is incomplete; every other bowl's label is as it was.
Deno.test('a last recorded bowl is labelled as such; a mix and an incomplete bowl are unchanged', () => {
  const comp = (productName: string): ReportMealComponent => ({
    foodItemId: productName, snapshotLabel: productName, foodKey: `id:${productName}`, foodType: 'meal', format: null,
    primaryProtein: null, proteins: null, brand: null, productName, share: 0.5, normalizedShare: 0.5,
    shareSource: 'preset', amountValue: null, amountUnit: null,
  } as unknown as ReportMealComponent)
  const base = { components: [comp('Chicken Pâté'), comp('Rabbit Pâté')], compositionKey: 'k', compositionKeyWithRatio: 'k', writtenAtMs: null }
  assert.equal(bowlLabel({ ...base, status: 'incomplete', lastRecorded: true }), 'Chicken Pâté + Rabbit Pâté, mixed (as last recorded; record incomplete)')
  assert.equal(bowlLabel({ ...base, status: 'mix' }), 'Chicken Pâté + Rabbit Pâté, mixed')
  assert.equal(bowlLabel({ ...base, status: 'incomplete' }), 'Chicken Pâté + Rabbit Pâté + another food, mixed (record incomplete)')
})

// CUL-2096, adversarial pass 2 Q1: the report's detection input gives a last recorded bowl
// no protein, as the signal pipeline does, so the stale set never widens the vet report's
// candidate family. A live bowl still hands over its proteins.
Deno.test("the report's detection input gives a last recorded bowl no protein", () => {
  const input = { ...cooperInput(), audience: { kind: 'owner' as const, includeLookNotes: true } }
  const live = mixMeal('2026-06-20', [part(HP, 0.5), part(CHICKEN, 0.5)])
  const stale = mixMeal('2026-06-21', [part(HP, 0.5), part(CHICKEN, 0.5)], { status: 'incomplete' })
  stale.meal!.bowl!.lastRecorded = true
  const det = buildDetectionInput(input, resolveScope(input), [live, stale].map((e) => ({ ...e, dupCount: 0 })), new Set())
  const byId = new Map(det.mealEvents.map((m) => [m.id, m]))
  assert.deepEqual(byId.get(stale.id)?.proteins, [])
  assert.equal(byId.get(stale.id)?.bowl?.status, 'incomplete')
  assert.ok((byId.get(live.id)?.proteins ?? []).length > 0)
})

// ── CUL-2813: a named protein never hides the bowl's unread food ─────────────

const MYSTERY = { foodItemId: 'f-mys', brand: 'Acme', productName: 'Mystery Stew', proteins: [] as string[] }
const mysteryPart = (share: number): ReportMealComponent => ({ ...part(MYSTERY as Food, share), primaryProtein: null })

function headlineOf(html: string): string {
  const at = html.indexOf('<div class="headline">')
  assert.ok(at > 0, 'the report prints a headline')
  return plain(html.slice(at, html.indexOf('</div>', at)))
}

Deno.test('CUL-2813 — a bowl naming chicken beside a food nobody read: the headline and appendix C both say the unread part', () => {
  const events = [...dailyTrial(), mixMeal('2026-06-20', [part(CHICKEN, 0.5), mysteryPart(0.5)], { time: '18:00:00' })]
  const snap = assembleReport(trialInput(events))
  assert.equal(snap.trial?.exposures.offDiet, 1)
  const x = snap.trial!.exposures.items.find((i) => i.eventId === events[events.length - 1].id)
  assert.deepEqual(x?.classification.antigens, ['chicken'])
  assert.equal(x?.panelWasRead, false, 'the pipeline itself marks the bowl not wholly read')
  const html = renderReport(snap)
  const head = headlineOf(html)
  // One feeding in the bold lead, under its protein AND under the unread clause.
  assert.match(
    head,
    /1 of 32 logged feedings did not match the trial diet, carrying Chicken \(1\) on Jun 20, 2026; a second food in the same bowl has no protein on file \(1\) on Jun 20, 2026 \(/,
    head,
  )
  const p = plain(html)
  assert.match(p, /in a mixed bowl[^|]*?Protein not in the trial diet; a second food in the same bowl has no protein on file/, 'appendix C says it in the same words')
})

Deno.test('CUL-2813 — a bowl whose every off-diet food was read prints no unread clause', () => {
  const events = [...dailyTrial(), mixMeal('2026-06-20', [part(CHICKEN, 0.5), part(RABBIT, 0.5)], { time: '18:00:00' })]
  const html = renderReport(assembleReport(trialInput(events)))
  assert.match(headlineOf(html), /carrying Chicken \(1\) on Jun 20, 2026; Rabbit \(1\) on Jun 20, 2026 \(/)
  assert.ok(!plain(html).includes('in the same bowl has no protein on file'), 'no row or clause claims an unread food in the bowl')
})

// ── CUL-2814: appendix C's clean-label sentence needs a COMPLETE protein set ──────────────
// `panelWasRead` is "some protein is on file": a protein taken from a product's name satisfies it.
// The sentence "its label carries nothing the trial diet does not" is a claim that a list was read,
// so it prints only when every off-diet food's set is complete (a captured list read with
// confidence) and the bowl's record holds all its foods; otherwise the headline's words (CUL-2810).

const CLEAN = 'its label carries nothing the trial diet does not'
const UNCONFIRMED = 'Not on the trial’s list; protein content not confirmed'
const READ = { ingredientsNotes: 'Hydrolysed soy protein isolate, rice starch, soybean oil', extractionConfidence: { proteins: 0.9 } }
// Off the list, carrying only the trial diet's own protein: rung 3 with nothing flagged.
const SOY_CHEW = { foodItemId: 'f-soychew', brand: 'Acme', productName: 'Soy Chew', proteins: ['soy'] }

function readMeal(date: string, f: Food, read: boolean): ReportEventInput {
  const e = plainMeal(date, f, '18:00:00')
  return read ? { ...e, meal: { ...e.meal!, ...READ } } : e
}
const readPart = (f: Food, share: number, read: boolean): ReportMealComponent => ({ ...part(f, share), ...(read ? READ : {}) })

Deno.test('CUL-2814 — a name-only protein on the trial protein never prints the clean-label sentence', () => {
  const events = [...dailyTrial(), readMeal('2026-06-20', SOY_CHEW, false)]
  const snap = assembleReport(trialInput(events))
  const row = snap.provenance.confounders.find((c) => c.eventId === events[events.length - 1].id)
  assert.equal(row?.panelWasRead, true, 'some protein is on file')
  assert.equal(row?.labelComplete, false, 'but no list was read')
  const p = plain(renderReport(snap))
  assert.ok(!p.includes(CLEAN), 'no clearance over an unread label')
  assert.ok(p.includes(UNCONFIRMED), 'the headline’s words instead')
})

Deno.test('CUL-2814 — the same food with its list read still prints the clean-label sentence', () => {
  const events = [...dailyTrial(), readMeal('2026-06-20', SOY_CHEW, true)]
  const snap = assembleReport(trialInput(events))
  assert.equal(snap.provenance.confounders.find((c) => c.eventId === events[events.length - 1].id)?.labelComplete, true)
  const p = plain(renderReport(snap))
  assert.ok(p.includes(CLEAN))
  assert.ok(!p.includes(UNCONFIRMED))
})

Deno.test('CUL-2814 — two feedings of one food, one read and one not, never share the clean sentence', () => {
  const events = [...dailyTrial(), readMeal('2026-06-20', SOY_CHEW, true), readMeal('2026-06-22', SOY_CHEW, false)]
  const p = plain(renderReport(assembleReport(trialInput(events))))
  assert.ok(p.includes(UNCONFIRMED), 'the unread feeding says so')
  assert.ok(p.includes(CLEAN), 'the read feeding keeps its own row')
})

Deno.test('CUL-2814 — an incomplete bowl never prints the clean-label sentence, even when every food it holds was read', () => {
  const events = [
    ...dailyTrial(),
    mixMeal('2026-06-20', [readPart(HP, 0.5, true), readPart(SOY_CHEW, 0.5, true)], { time: '18:00:00', status: 'incomplete' }),
  ]
  const snap = assembleReport(trialInput(events))
  const row = snap.provenance.confounders.find((c) => c.eventId === events[events.length - 1].id)
  assert.ok(row, 'the bowl is in appendix C')
  assert.equal(row!.labelComplete, false, 'a food is missing from the record')
  const p = plain(renderReport(snap))
  assert.ok(!p.includes(CLEAN))
  assert.ok(p.includes(UNCONFIRMED))
})

Deno.test('CUL-2814 — a whole bowl whose off-diet food was read keeps the clean-label sentence; unread, it does not', () => {
  const read = [...dailyTrial(), mixMeal('2026-06-20', [readPart(HP, 0.5, true), readPart(SOY_CHEW, 0.5, true)], { time: '18:00:00' })]
  const pr = plain(renderReport(assembleReport(trialInput(read))))
  assert.ok(pr.includes(CLEAN), pr.slice(pr.indexOf('Soy Chew')))
  const unread = [...dailyTrial(), mixMeal('2026-06-20', [readPart(HP, 0.5, true), readPart(SOY_CHEW, 0.5, false)], { time: '18:00:00' })]
  const pu = plain(renderReport(assembleReport(trialInput(unread))))
  assert.ok(!pu.includes(CLEAN))
  assert.ok(pu.includes(UNCONFIRMED))
})

Deno.test('CUL-2814 — a whole bowl and an incomplete bowl of the same foods never share one row’s sentence', () => {
  // Same named foods, same protein sets, same label: only the record's wholeness differs, so the
  // row's reason must split on it rather than take the first member's.
  const events = [
    ...dailyTrial(),
    mixMeal('2026-06-20', [readPart(HP, 0.5, true), readPart(SOY_CHEW, 0.5, true)], { time: '18:00:00' }),
    mixMeal('2026-06-22', [readPart(HP, 0.5, true), readPart(SOY_CHEW, 0.5, true)], { time: '18:00:00', status: 'incomplete' }),
  ]
  const p = plain(renderReport(assembleReport(trialInput(events))))
  assert.ok(p.includes(CLEAN), 'the whole bowl keeps its sentence')
  assert.ok(p.includes(UNCONFIRMED), 'the incomplete bowl says its protein content is not confirmed')
})

// ── CUL-3108 / CUL-2816: a bowl's unknown food is never described by its known part ─────────
// A bowl whose record lacks one of its foods: appendix C's Protein cell, its label, the "never
// captured" floor, the Why column and the headline each say the record is incomplete. And a food
// with no protein on file is never "one protein known".
const MISSING_MARK = 'another food missing from the record'
const missingBowl = (o: { status?: 'mix' | 'incomplete' } = {}) =>
  mixMeal('2026-06-20', [readPart(CHICKEN, 0.5, true)], { time: '18:00:00', status: o.status ?? 'incomplete' })

/** Appendix C's rows whose Item cell starts with `label`: each row's cells, as plain text. */
function rowsOf(html: string, label: string): Array<{ item: string; why: string; protein: string; feedings: string }> {
  const at = html.indexOf('Appendix C —')
  const end = html.indexOf('Appendix ', at + 12)
  const out: Array<{ item: string; why: string; protein: string; feedings: string }> = []
  for (const m of html.slice(at, end < 0 ? undefined : end).matchAll(/<tr>(.*?)<\/tr>/gs)) {
    const cells = [...m[1].matchAll(/<td[^>]*>(.*?)<\/td>/gs)].map((c) => plain(c[1]).trim())
    if (cells.length >= 6 && cells[0].startsWith(label)) {
      out.push({ item: cells[0], why: cells[2], protein: cells[3], feedings: cells[4] })
    }
  }
  return out
}

function appendixC(html: string): string {
  const p = plain(html)
  const at = p.indexOf('Appendix C —')
  assert.ok(at >= 0, 'the report prints appendix C')
  // Appendix C only: appendix E's meal log carries its own view of the same bowl.
  const next = p.indexOf('Appendix ', at + 12)
  return p.slice(at, next < 0 ? undefined : next)
}

Deno.test('CUL-3108 — a two-food bowl with one food missing: protein set, label and floor all say incomplete', () => {
  const events = [...dailyTrial(), missingBowl()]
  const snap = assembleReport(trialInput(events))
  const row = snap.provenance.confounders.find((c) => c.eventId === events[events.length - 1].id)
  assert.ok(row, 'the bowl is in appendix C')
  // The named food's list was read: the ONLY reason the set is incomplete is the missing food.
  assert.equal(row!.proteinSet.complete, false, 'a bowl missing a food never carries a complete protein set')
  assert.deepEqual(row!.proteinGaps, ['missing_food'])
  assert.equal(row!.foodLabel, 'Fancy Chicken Pâté, in a mixed bowl with another food (record incomplete)')
  const pt = snap.proteinTimeline
  assert.equal(pt.missingFoodFeedings, 1, 'the floor counts the bowl')
  assert.equal(pt.incompleteFeedings, 1)
  assert.equal(pt.packagedUnread, 0, 'its named list WAS read, so it is not "never captured"')
  const html = renderReport(snap)
  const c = appendixC(html)
  assert.match(c, /Chicken\*? · another food missing from the record/, 'the Protein cell says a food is missing')
  assert.ok(!c.includes('Chicken* · list not read') && !c.includes('Chicken · list not read'), 'never "list not read" for a read list')
  assert.match(
    c,
    /1 off-diet feeding was a mixed bowl with a food missing from the record \(marked “another food missing from the record” below\); that food’s proteins are unknown and do not appear in this tally\./,
  )
  // CUL-2816 instance 2: the Why column, in the headline's words.
  assert.match(c, /Protein not in the trial diet; another food in the same bowl is missing from the record/)
  // CUL-2816 instance 1: the headline, tied to the chicken by the bowl's date, with no "(n)" that
  // would sum beside the bold lead as a further feeding (cold read).
  assert.match(headlineOf(html), /carrying Chicken \(1\) on Jun 20, 2026; the bowl on Jun 20, 2026 also held a food missing from the record/)
  assert.match(plain(html), /or a mixed bowl with a food missing from the record, so these bands are a floor/, 'page 1 caption')
})

Deno.test('CUL-3108 — the same bowl with its record whole says none of it', () => {
  const events = [...dailyTrial(), missingBowl({ status: 'mix' })]
  const snap = assembleReport(trialInput(events))
  const row = snap.provenance.confounders.find((c) => c.eventId === events[events.length - 1].id)
  assert.equal(row!.proteinSet.complete, true)
  assert.deepEqual(row!.proteinGaps, [])
  assert.equal(row!.foodLabel, 'Fancy Chicken Pâté, in a mixed bowl')
  assert.equal(snap.proteinTimeline.missingFoodFeedings, 0)
  const html = renderReport(snap)
  assert.ok(!plain(html).includes(MISSING_MARK))
  assert.ok(!plain(html).includes('missing from the record'))
})

Deno.test('CUL-3108 — a bowl missing a food whose named food carries no protein still discloses the missing food', () => {
  const events = [...dailyTrial(), mixMeal('2026-06-20', [mysteryPart(1)], { time: '18:00:00', status: 'incomplete' })]
  const snap = assembleReport(trialInput(events))
  const row = snap.provenance.confounders.find((c) => c.eventId === events[events.length - 1].id)
  assert.deepEqual([...row!.proteinGaps!].sort(), ['missing_food', 'no_protein'])
  assert.equal(snap.proteinTimeline.missingFoodFeedings, 1, 'counted ahead of the no-protein skip')
  const rows = rowsOf(renderReport(snap), 'Acme Mystery Stew, in a mixed bowl with another food (record incomplete)')
  assert.equal(rows.length, 1)
  // The Protein cell itself, not the floor sentence that points at it (adversarial pass 1).
  assert.equal(rows[0].protein, MISSING_MARK, 'the Protein cell is never empty of the missing food')
})

Deno.test('CUL-3108 — a last recorded bowl says so in appendix C', () => {
  const e = missingBowl()
  e.meal!.bowl!.lastRecorded = true
  const events = [...dailyTrial(), e]
  const row = assembleReport(trialInput(events)).provenance.confounders.find((c) => c.eventId === e.id)
  assert.equal(row!.foodLabel, 'Fancy Chicken Pâté, in a mixed bowl (as last recorded; record incomplete)')
})

Deno.test('CUL-2816 — a counted food with no protein on file is never "one protein known"', () => {
  // Two foods on the same rung, so the row names both: a soy chew nobody read (soy is the trial's
  // own protein) and a food with nothing on file. The bowl's set is [soy], incomplete.
  const events = [...dailyTrial(), mixMeal('2026-06-20', [part(SOY_CHEW, 0.5), mysteryPart(0.5)], { time: '18:00:00' })]
  const snap = assembleReport(trialInput(events))
  assert.equal(snap.proteinTimeline.packagedUnread, 1)
  assert.equal(snap.proteinTimeline.packagedNoProtein, 1)
  const html = renderReport(snap)
  const c = appendixC(html)
  assert.ok(!c.includes('beyond the one on the front of the pack'), 'that phrase claims one protein is known')
  // The row itself names the food with nothing on file (cold read), in CUL-2813's words.
  assert.match(c, /Soy · list not read; a second food in the same bowl has no protein on file/)
  // Appendix B never claims a front-of-pack protein for it.
  assert.ok(!plain(html).includes('only the protein on the front of the pack is known'))
  // …and still says the unread set is a floor (adversarial pass 2, M12: deleting it passed).
  assert.match(plain(html), /only the proteins shown are known — those foods may contain proteins not listed here/)
  assert.match(
    c,
    /1 of 1 off-diet feeding involved a food whose ingredient panel was never captured \(marked “list not read” below\), so proteins beyond those named would not appear in this tally, and that feeding included a food with no protein on file at all, so nothing is known of what it contained\./,
  )
})

Deno.test('CUL-2816 — an unread food with a protein keeps the front-of-pack wording', () => {
  const events = [...dailyTrial(), mixMeal('2026-06-20', [part(CHICKEN, 0.5), part(RABBIT, 0.5)], { time: '18:00:00' })]
  const snap = assembleReport(trialInput(events))
  assert.equal(snap.proteinTimeline.packagedNoProtein, 0)
  assert.ok(appendixC(renderReport(snap)).includes('so proteins beyond the one on the front of the pack would not appear in this tally.'))
})

Deno.test('CUL-2816 — appendix B never says one protein is known of a food with none on file', () => {
  const events = [...dailyTrial(), plainMeal('2026-06-20', MYSTERY as Food, '18:00:00')]
  const p = plain(renderReport(assembleReport(trialInput(events))))
  const b = p.slice(p.indexOf('Appendix B —'))
  assert.match(b, /Where no protein is recorded, nothing is known of what the food contains\./)
})

Deno.test('CUL-3108 — an unread food in a bowl missing a food carries BOTH markers', () => {
  const events = [...dailyTrial(), mixMeal('2026-06-20', [part(CHICKEN, 1)], { time: '18:00:00', status: 'incomplete' })]
  const rows = rowsOf(renderReport(assembleReport(trialInput(events))), 'Fancy Chicken Pâté, in a mixed bowl with another food')
  assert.equal(rows.length, 1)
  assert.equal(rows[0].protein, 'Chicken* · list not read; another food missing from the record')
})

Deno.test('CUL-3108 — the same incomplete bowl read and unread are two rows, never one with the first member\'s cell', () => {
  // Same label, proteins, completeness and clean-label flag: the gaps are the only difference.
  const events = [
    ...dailyTrial(),
    mixMeal('2026-06-20', [readPart(CHICKEN, 1, true)], { time: '18:00:00', status: 'incomplete' }),
    mixMeal('2026-06-22', [part(CHICKEN, 1)], { time: '18:00:00', status: 'incomplete' }),
  ]
  const rows = rowsOf(renderReport(assembleReport(trialInput(events))), 'Fancy Chicken Pâté, in a mixed bowl with another food')
  assert.deepEqual(rows.map((r) => r.protein).sort(), [
    'Chicken* · another food missing from the record',
    'Chicken* · list not read; another food missing from the record',
  ])
})

// ── CUL-3120: a food "also off the list" counts toward its row's completeness and the floor ──
// A bowl of read chicken (rung: protein not in the trial diet) beside a food with no protein on file
// (rung: not on the list): two off-diet foods on two verdicts. The row names the second as "also off
// the list"; its protein set must not read complete, and both floors must say so.
const CHICKEN_LIST = { ingredientsNotes: 'Chicken, chicken broth, rice', extractionConfidence: { proteins: 0.9 } }
const alsoOffBowl = (mystery: ReportMealComponent) =>
  mixMeal('2026-06-20', [{ ...part(CHICKEN, 0.5), ...CHICKEN_LIST }, mystery], { time: '18:00:00' })

Deno.test('CUL-3120 — read chicken beside an also-off-list food with no protein: incomplete set, gap and both floors', () => {
  const events = [...dailyTrial(), alsoOffBowl(mysteryPart(0.5))]
  const snap = assembleReport(trialInput(events))
  const row = snap.provenance.confounders.find((c) => c.eventId === events[events.length - 1].id)
  assert.ok(row, 'the bowl is in appendix C')
  assert.equal(row!.foodLabel, 'Fancy Chicken Pâté; also off the list: Acme Mystery Stew, in a mixed bowl', 'the second food sits on another verdict')
  assert.equal(row!.proteinSet.complete, false, 'the also-off-list food is unread, so the bowl’s set is not complete')
  assert.deepEqual(row!.proteinGaps, ['no_protein'])
  // The list and the tally stay on the named food until the tally question is ruled.
  assert.deepEqual(row!.proteinSet.proteins, ['chicken'])
  assert.equal(snap.proteinTimeline.packagedUnread, 1)
  assert.equal(snap.proteinTimeline.packagedNoProtein, 1)
  const html = renderReport(snap)
  const rows = rowsOf(html, 'Fancy Chicken Pâté; also off the list')
  assert.equal(rows.length, 1)
  assert.equal(rows[0].protein, 'Chicken* · a second food in the same bowl has no protein on file', 'never a bare, complete Chicken*')
  assert.match(
    appendixC(html),
    /1 of 1 off-diet feeding involved a food whose ingredient panel was never captured .*that feeding included a food with no protein on file at all/,
    'appendix C’s floor sentence',
  )
  assert.match(plain(html), /these bands are a floor/, 'page 1’s floor clause')
})

Deno.test('CUL-3120 — the same bowl with the also-off-list food read stays complete and prints no floor', () => {
  // A soy food read with confidence: on the not-on-the-list rung beside the chicken, its list complete.
  const SOY_OTHER = { foodItemId: 'f-soy2', brand: 'Acme', productName: 'Soy Bites', proteins: ['soy'] }
  const events = [...dailyTrial(), alsoOffBowl({ ...part(SOY_OTHER, 0.5), ...READ })]
  const snap = assembleReport(trialInput(events))
  const row = snap.provenance.confounders.find((c) => c.eventId === events[events.length - 1].id)
  assert.equal(row!.foodLabel, 'Fancy Chicken Pâté; also off the list: Acme Soy Bites, in a mixed bowl')
  assert.equal(row!.proteinSet.complete, true)
  assert.deepEqual(row!.proteinGaps, [])
  assert.equal(snap.proteinTimeline.packagedUnread, 0)
  const html = renderReport(snap)
  assert.ok(!appendixC(html).includes('off-diet feeding involved a food whose ingredient panel was never captured'), 'no floor sentence')
  assert.ok(!plain(html).includes('these bands are a floor'))
})

// ── CUL-3119: a bowl missing a food whose visible foods do not qualify ───────
// An elimination trial is judged by everything the pet was exposed to, and a missing food is
// unknown whatever sits beside it. It is an UNKNOWN EXPOSURE on appendix C, the floor sentences
// and page 1's headline, counted off-diet nowhere (the record shows no break, only that it
// cannot say), and never described as a feeding that "named no food".

const trialDietOnlyBowl = () => mixMeal('2026-06-20', [part(HP, 1)], { time: '18:00:00', status: 'incomplete' })

Deno.test('CUL-3119 — trial: a bowl of the trial diet plus a missing food reaches appendix C, the floor and the headline', () => {
  const bowl = trialDietOnlyBowl()
  const snap = assembleReport(trialInput([...dailyTrial(), bowl]))
  const t = snap.trial!
  // The counts are untouched: no off-diet feeding, and the bowl inside `unclassifiable`.
  assert.equal(t.exposures.offDiet, 0)
  assert.equal(t.exposures.unclassifiable, 1)
  assert.equal(t.mayStateRecordClean, false)
  assert.deepEqual(
    (t.exposures.unknownBowls ?? []).map((b) => [b.eventId, b.withTrialDiet]),
    [[bowl.id, true]],
  )
  assert.ok(!snap.provenance.confounders.some((c) => c.eventId === bowl.id), 'never an off-diet row or a tally entry')
  assert.deepEqual(snap.provenance.unknownExposureBowls?.map((b) => b.eventId), [bowl.id])
  const html = renderReport(snap)
  const p = plain(html)
  assert.match(
    appendixC(html),
    /Unknown exposure: 1 mixed bowl held a food missing from the record, so what it carried is unknown and is not counted as off-diet below: Jun 20, 2026, Royal Canin Hydrolyzed HP \+ another food, mixed \(record incomplete\)\./,
  )
  assert.match(headlineOf(html), /1 mixed bowl on Jun 20, 2026 held a food missing from the record, so what it carried is unknown \(appendix C\)\./)
  assert.match(
    p,
    /1 mixed bowl during the trial, on Jun 20, 2026, held a food missing from the record, so what it carried could not be checked against the trial \(appendix C\)\./,
    'the bottom line names the bowl',
  )
  // The scan grid names it, and appendix C's caption never contradicts its own unknown line.
  assert.match(p, /1 unknown\s*Off-diet exposures\s*mixed bowl with a food missing from the record on Jun 20, 2026 — appendix C/)
  assert.match(appendixC(html), /No confirmed off-diet feeding is listed here \(1 unknown exposure above\)/)
  assert.ok(!appendixC(html).includes('No exposure is listed here'))
  assert.match(appendixC(html), /No confirmed off-diet feeding is listed here; the unknown exposure above is not counted as one\./)
  assert.match(p, /1 mixed bowl held a food missing from the record, so what it carried is unknown; counted on neither side above/)
  // The floor over a span: the last week, which holds Jun 20.
  assert.match(
    plain(offDietInSpanClause(snap, '2026-06-18', '2026-06-24')),
    /^ 1 mixed bowl in those days held a food missing from the record, an unknown exposure \(dated in appendix C\)\.$/,
  )
  assert.equal(offDietInSpanClause(snap, '2026-06-01', '2026-06-07'), '', 'a span without the bowl says nothing')
  // It named a food: never the nameless sentence.
  assert.ok(!/named? no food/.test(p), 'an incomplete bowl is never "no food"')
})

Deno.test('CUL-3119 — trial: a nameless feeding and an incomplete bowl partition `unclassifiable`', () => {
  const nameless: ReportEventInput = {
    ...plainMeal('2026-06-10', HP, '18:00:00'),
    id: nextId('meal'),
  }
  nameless.meal = { ...nameless.meal!, foodItemId: null, brand: null, productName: null, primaryProtein: null, proteins: null, foodType: null }
  const snap = assembleReport(trialInput([...dailyTrial(), nameless, trialDietOnlyBowl()]))
  assert.equal(snap.trial!.exposures.unclassifiable, 2)
  const p = plain(renderReport(snap))
  assert.match(p, /1 logged feeding [^.]*names no food, so it could not be checked against the trial\./)
  assert.match(p, /1 mixed bowl [^.]*, on Jun 20, 2026, held a food missing from the record/)
  assert.match(p, /1 logged feeding named no food, so it is counted on neither side above\./)
})

Deno.test('CUL-3119 — no trial: an incomplete bowl of meal foods reaches appendix C as an unknown exposure', () => {
  const bowl = mixMeal('2026-06-20', [part(RABBIT, 1)], { time: '18:00:00', status: 'incomplete' })
  const whole = mixMeal('2026-06-21', [part(RABBIT, 1)], { time: '18:00:00' })
  const input = { ...trialInput([...dailyTrial(), bowl, whole]), dietTrials: [] }
  const snap = assembleReport(input)
  assert.equal(snap.trial, null)
  assert.ok(!snap.provenance.confounders.some((c) => c.eventId === bowl.id), 'not a treat or table-food row')
  assert.deepEqual(snap.provenance.unknownExposureBowls?.map((b) => b.eventId), [bowl.id], 'a whole meal bowl is not listed')
  const html = renderReport(snap)
  assert.match(
    appendixC(html),
    /Unknown exposure: 1 mixed bowl held a food missing from the record, so what it carried is unknown and is not counted in the rows below: Jun 20, 2026, Zignature Rabbit \+ another food, mixed \(record incomplete\)\./,
  )
  assert.match(headlineOf(html), /1 mixed bowl on Jun 20, 2026 held a food missing from the record, so what it carried is unknown \(appendix C\)\./)
  assert.match(plain(html), /1 unknown\s*Treats & table food\s*none recorded in this window · mixed bowl with a food missing from the record on Jun 20, 2026/)
  // Cold read 2: appendix C's caption and empty row point at it, and so does page 1's diet line.
  assert.match(appendixC(html), /0 treat or table-food feedings \(1 unknown exposure above\)/)
  assert.match(appendixC(html), /No treats or table food are recorded in this window; the unknown exposure above is not counted as one\./)
  assert.match(plain(html), /No treats or table food are recorded in this window\. 1 mixed bowl on Jun 20, 2026 held a food missing from the record, so what it carried is unknown \(appendix C\)\./)
})

Deno.test('CUL-3119 — no trial, no incomplete bowl: nothing new prints', () => {
  const input = { ...trialInput([...dailyTrial(), mixMeal('2026-06-21', [part(RABBIT, 1)])]), dietTrials: [] }
  const snap = assembleReport(input)
  assert.equal(snap.provenance.unknownExposureBowls, undefined)
  assert.ok(!plain(renderReport(snap)).includes('Unknown exposure'))
})

Deno.test('CUL-3119 — an incomplete bowl already off-diet is a row, never also an unknown exposure', () => {
  const events = [...dailyTrial(), missingBowl()]
  const snap = assembleReport(trialInput(events))
  assert.equal(snap.trial!.exposures.offDiet, 1)
  assert.equal(snap.trial!.exposures.unknownBowls, undefined)
  assert.equal(snap.provenance.unknownExposureBowls, undefined)
  assert.ok(!plain(renderReport(snap)).includes('Unknown exposure'))
})

Deno.test('CUL-3119 instance 3 — an incomplete bowl whose visible off-diet food has no protein on file keeps the missing-food clause', () => {
  const events = [...dailyTrial(), mixMeal('2026-06-20', [mysteryPart(1)], { time: '18:00:00', status: 'incomplete' })]
  const snap = assembleReport(trialInput(events))
  assert.equal(snap.trial!.exposures.offDiet, 1)
  assert.match(
    headlineOf(renderReport(snap)),
    /ingredients not read for 1 on Jun 20, 2026; the bowl on Jun 20, 2026 also held a food missing from the record/,
  )
})

Deno.test('CUL-3119 — no trial: an incomplete bowl the heuristic already lists is a row, never also an unknown exposure', () => {
  const CHEW = { foodItemId: 'f-chew', brand: 'Acme', productName: 'Beef Chew', proteins: ['beef'] }
  const bowl = mixMeal('2026-06-20', [{ ...part(RABBIT, 0.5) }, { ...part(CHEW, 0.5), foodType: 'treat' }], { time: '18:00:00', status: 'incomplete' })
  const input = { ...trialInput([...dailyTrial(), bowl]), dietTrials: [] }
  const snap = assembleReport(input)
  assert.ok(snap.provenance.confounders.some((c) => c.eventId === bowl.id), 'the treat lists the bowl')
  assert.equal(snap.provenance.unknownExposureBowls, undefined)
  assert.ok(!plain(renderReport(snap)).includes('Unknown exposure'))
})

Deno.test('CUL-3119 adversarial pass 1 (QUIET) — a short events pull makes every bowl count a floor, beside an off-diet count too', () => {
  const events = [...dailyTrial(), plainMeal('2026-06-19', CHICKEN, '18:00:00'), trialDietOnlyBowl()]
  const snap = { ...assembleReport(trialInput(events)), incompletePulls: ['events'] }
  const span = plain(offDietInSpanClause(snap, '2026-06-18', '2026-06-24'))
  assert.match(span, /At least 1 feeding in those days was off the trial diet/)
  assert.match(span, /At least 1 mixed bowl in those days held a food missing from the record/)
  const html = renderReport(snap)
  assert.match(headlineOf(html), /At least 1 mixed bowl on Jun 20, 2026 held a food missing from the record/)
  assert.match(plain(html), /At least 1 mixed bowl during the trial, on Jun 20, 2026, held a food missing from the record/, 'bottom line')
  assert.match(plain(html), /At least 1 mixed bowl held a food missing from the record, so what it carried is unknown/, 'also during the trial')
  // Adversarial pass 2: appendix C, too.
  assert.match(appendixC(html), /Unknown exposure: at least 1 mixed bowl held a food missing from the record/)
})

Deno.test('CUL-3119 adversarial pass 2 (QUIET) — trial, a short events pull: the unknown tile is a floor', () => {
  const snap = { ...assembleReport(trialInput([...dailyTrial(), trialDietOnlyBowl()])), incompletePulls: ['events'] }
  assert.match(plain(renderReport(snap)), /≥1 unknown\s*Off-diet exposures/)
  // Cold read 2: the caption under it says at least too.
  assert.match(appendixC(renderReport(snap)), /No confirmed off-diet feeding is listed here \(at least 1 unknown exposure above\)/)
  const whole = assembleReport(trialInput([...dailyTrial(), trialDietOnlyBowl()]))
  assert.match(plain(renderReport(whole)), /[^≥]1 unknown\s*Off-diet exposures/, 'a whole pull stays exact')
})

Deno.test('CUL-3119 adversarial pass 2 (QUIET) — no trial, a short events pull: the tile and appendix C say at least', () => {
  const bowl = mixMeal('2026-06-20', [part(RABBIT, 1)], { time: '18:00:00', status: 'incomplete' })
  const snap = { ...assembleReport({ ...trialInput([...dailyTrial(), bowl]), dietTrials: [] }), incompletePulls: ['events'] }
  const html = renderReport(snap)
  assert.match(plain(html), /≥1 unknown\s*Treats & table food\s*none read from this record, which was not read in full · mixed bowl with a food missing from the record/)
  assert.match(appendixC(html), /No treat or table-food feeding is listed here \(at least 1 unknown exposure above\) · [^·]+ · a floor, not a total/)
  assert.match(appendixC(html), /No treats or table food were read from this record, which was not read in full\. That is not evidence none was fed; the unknown exposure above is not counted as one\./)
  assert.ok(!plain(html).includes('0 treat or table-food feedings'))
  assert.ok(!plain(html).includes('No treats or table food are recorded'))
  assert.match(plain(html), /At least 1 mixed bowl on Jun 20, 2026 held a food missing from the record, so what it carried is unknown \(appendix C\)\./)
  assert.match(appendixC(html), /Unknown exposure: at least 1 mixed bowl held a food missing from the record/)
  assert.match(headlineOf(html), /At least 1 mixed bowl on Jun 20, 2026/)
})

// ── CUL-3172: off a trial, a record read in part makes every treat and table-food count a floor ──

const CHEW_TREAT: Food = { foodItemId: 'f-chew-treat', brand: 'Acme', productName: 'Beef Chew', proteins: ['beef'] }
const TABLE_HAM: Food = { foodItemId: 'f-ham', brand: null, productName: 'Ham', proteins: ['pork'] } as unknown as Food
function treat(date: string): ReportEventInput {
  const e = plainMeal(date, CHEW_TREAT, '18:00:00')
  return { ...e, meal: { ...e.meal!, foodType: 'treat', format: 'treat' } }
}
function tableFood(date: string): ReportEventInput {
  const e = plainMeal(date, TABLE_HAM, '19:00:00')
  return { ...e, meal: { ...e.meal!, format: 'human_food' } }
}
/** The same record, no trial, read whole and read in part. */
function bothPulls(extra: ReportEventInput[]): { whole: string; short: string } {
  const snap = assembleReport({ ...trialInput([...dailyTrial(), ...extra]), dietTrials: [] })
  assert.equal(snap.trial, null)
  return { whole: renderReport(snap), short: renderReport({ ...snap, incompletePulls: ['events'] }) }
}
/** One `<th>` row of appendix D's diet history, plain. */
function dietHistoryRow(html: string, head: string): string {
  const at = html.indexOf(`<tr><th>${head}</th>`)
  assert.ok(at > 0, `appendix D has a ${head} row`)
  return plain(html.slice(at, html.indexOf('</tr>', at)))
}

Deno.test('CUL-3172 (QUIET) — no trial, nothing fed off the main diet: a short pull prints no zero as an absence', () => {
  const { whole, short } = bothPulls([])
  const p = plain(short)
  assert.match(p, /—\s*Treats & table food\s*none read from this record, which was not read in full/, 'tile')
  assert.match(p, /Treats & table food\s*No treats or table food were read from this record, which was not read in full\. That is not evidence none was fed\./, 'diet line')
  const c = appendixC(short)
  assert.match(c, /No treat or table-food feeding is listed here · [^·]+ · a floor, not a total/, 'caption')
  assert.match(c, /No treats or table food were read from this record, which was not read in full\. That is not evidence none was fed\./, 'empty row')
  for (const head of ['Treats', 'Human food']) {
    assert.match(dietHistoryRow(short, head), /None read from this record, which was not read in full\. That is not evidence none was fed\.$/)
    assert.match(dietHistoryRow(whole, head), /None recorded — nothing of this kind was logged in this window, which is not evidence none was fed\.$/)
  }
  assert.ok(!/0 treat or table-food feedings/.test(p))
  assert.ok(!/No treats or table food are recorded|none recorded in this window/.test(p))
  // The whole pull keeps every word it had.
  const w = plain(whole)
  assert.match(w, /—\s*Treats & table food\s*none recorded in this window/)
  assert.equal(w.split('No treats or table food are recorded in this window.').length - 1, 2, 'diet line and empty row')
  assert.match(appendixC(whole), /0 treat or table-food feedings · /)
  assert.ok(!/a floor, not a total/.test(appendixC(whole)))
  assert.ok(!/not read in full/.test(w))
})

Deno.test('CUL-3172 (QUIET) — no trial, treats and table food: under a short pull every count says at least', () => {
  const { whole, short } = bothPulls([treat('2026-06-10'), treat('2026-06-11'), tableFood('2026-06-12')])
  const p = plain(short)
  assert.match(p, /≥2 treats\s*Treats & table food\s*at least 1 distinct · table food at least 1 d/, 'tile')
  assert.match(p, /Human food on at least 1 day \(at least 1 feeding: /, 'diet line, table food')
  assert.match(p, /At least 2 treats \(at least 1 distinct\)\. Dates in appendix C\./, 'diet line, treats')
  const c = appendixC(short)
  assert.match(c, /At least 3 treat or table-food feedings \(at least 2 treats \+ at least 1 human-food feeding\) · [^·]+ · a floor, not a total/)
  assert.match(c, /A floor, not a total:[^<]*Part of the event record could not be read, so every count here is a minimum\./)
  assert.match(dietHistoryRow(short, 'Treats'), /At least 2 this window \(at least 1 distinct\)/)
  assert.match(dietHistoryRow(short, 'Human food'), /At least 1 day \(/)
  const w = plain(whole)
  assert.match(w, /[^≥]2 treats\s*Treats & table food\s*1 distinct · table food 1 d/)
  assert.match(w, /Human food on 1 day \(1 feeding: /)
  assert.match(w, /[^t] 2 treats \(1 distinct\)\. Dates in appendix C\./)
  assert.match(appendixC(whole), /[^t] 3 treat or table-food feedings \(2 treats \+ 1 human-food feeding\) · /)
  assert.ok(!/every count here is a minimum/.test(w))
  assert.match(dietHistoryRow(whole, 'Treats'), /Treats2 this window \(1 distinct\)/)
  assert.match(dietHistoryRow(whole, 'Human food'), /Human food1 day \(/)
})

Deno.test('CUL-3172 (QUIET) — no trial, table food only: the tile is a floor on its count and its days', () => {
  const { whole, short } = bothPulls([tableFood('2026-06-12'), tableFood('2026-06-13')])
  assert.match(plain(short), /≥2 feedings\s*Table food\s*on at least 2 days/)
  assert.match(plain(whole), /[^≥]2 feedings\s*Table food\s*on 2 days/)
})

Deno.test('CUL-3172 — a trial with no allowed-food list prints these counts too, so they take the floor; a pull short on another table does not', () => {
  const events = [...dailyTrial(), treat('2026-06-10')]
  const snap = assembleReport(trialInput(events, []))
  const short = renderReport({ ...snap, incompletePulls: ['events'] })
  assert.equal(snap.trial!.allowedSetUnavailable, true, 'the allowed list is dark')
  assert.match(plain(short), /At least 1 treat \(at least 1 distinct\)/)
  assert.match(appendixC(short), /At least 1 treat or table-food feeding · [^·]+ · a floor, not a total/)
  assert.match(appendixC(short), /Feedings read from this record outside the main diet in this window\. No allowed-food list is recorded/)
  const other = plain(renderReport({ ...snap, incompletePulls: ['weight_checks'] }))
  assert.ok(!/At least 1 treat/.test(other), 'weigh-ins say nothing about feedings')
})

Deno.test('CUL-3172 (QUIET) — a new treat beside a sign: "Reading the trend" counts its days at least', () => {
  const vomit = (d: string) => ({ ...plainMeal(d, HP, '20:00:00'), id: nextId('sym'), type: 'vomit', meal: null }) as unknown as ReportEventInput
  const signs = ['2026-06-08', '2026-06-15', '2026-06-22'].map(vomit)
  const { whole, short } = bothPulls([...signs, treat('2026-06-10'), treat('2026-06-11'), tableFood('2026-06-12')])
  assert.match(plain(short), /Acme Beef Chew [^;]*; logged as fed on at least 2 days in this window/)
  assert.match(plain(short), /Ham [^;]*; logged as fed on at least 1 day in this window/)
  assert.ok(!/logged as fed on \d/.test(plain(short)))
  assert.match(plain(whole), /logged as fed on 2 days in this window/)
  // Appendix C's own words over the same rows.
  assert.match(appendixC(short), /Feedings read from this record outside the main diet — /)
  assert.match(appendixC(short), /total more than the feedings below/)
  assert.match(appendixC(short), /Feedings \(at least\)Dates/)
  assert.match(appendixC(whole), /Everything fed outside the main diet — /)
  assert.match(appendixC(whole), /FeedingsDates/)
})

Deno.test('CUL-3172 (QUIET) — v2 sheet 1 says what the v1 chart says: no week is free of off-diet food', () => {
  const snap = assembleReport({ ...trialInput([...dailyTrial(), treat('2026-06-10')]), dietTrials: [] })
  const short = { ...snap, incompletePulls: ['events'] }
  assert.match(plain(offDietUnreadNote(short)), /^Part of the event record could not be read, so no week is read as free of off-diet food\.$/)
  assert.ok(!/could not be read/.test(offDietUnreadNote(snap)))
  assert.match(plain(renderPrintV2(buildDocumentV2(short, { owner: null, shortId: null, questions: [] }))), /so no week is read as free of off-diet food/)
})

/** The off-diet protein chart's section, up to the next one. */
function proteinChart(html: string): string {
  const at = html.indexOf('<h2>Off-diet protein exposure over time</h2>')
  assert.ok(at > 0, 'the report draws the protein chart')
  return html.slice(at, html.indexOf('<h2>', at + 4))
}

Deno.test('CUL-3172 (QUIET) — no trial: under a short pull the protein chart counts at least and draws no measured zero', () => {
  const { whole, short } = bothPulls([treat('2026-06-10'), tableFood('2026-06-12')])
  const s = plain(proteinChart(short))
  const w = plain(proteinChart(whole))
  assert.match(s, /At least 2 off-diet feedings \(treats \+ human food\) over/)
  assert.match(s, /Part of the event record could not be read, so every count here is a minimum\./)
  assert.match(s, /a week with no off-diet feeding read\. Part of the event record could not be read, so no week here is drawn as a zero\./)
  assert.ok(!/this trial/.test(s), 'no trial to speak of')
  // The axis keeps its own 0; a measured week is the only other one, and only a whole pull draws it.
  const zeros = (html: string) => (proteinChart(html).match(/>0<\/text>/g) ?? []).length
  assert.ok(zeros(whole) > 1, 'the whole record has a measured clean week')
  assert.equal(zeros(short), 1)
  assert.match(w, /[^t] 2 off-diet feedings \(treats \+ human food\) over/)
  assert.ok(!/event record could not be read/.test(w))
})

Deno.test('CUL-3172 — a trial with an allowed-food list keeps its own caption under a short pull', () => {
  const snap = assembleReport(trialInput([...dailyTrial(), plainMeal('2026-06-19', CHICKEN, '18:00:00')]))
  assert.equal(snap.trial!.allowedSetUnavailable, false)
  const html = renderReport({ ...snap, incompletePulls: ['events'] })
  // The chart's trial half is its own issue: pinned here so it moves on purpose, with v2's note.
  assert.ok(!/At least|could not be read/.test(plain(proteinChart(html))))
  const c = appendixC(html)
  assert.match(c, /[^t] 1 off-diet exposure · [^·]+ · a floor, not a total/)
  assert.ok(!/every count here is a minimum/.test(c))
})

// ── CUL-3169: appendices B and E never describe a bowl missing a food by its visible foods ───
// The bowl's other food is unrecorded, so its share of the bowl and its proteins are unknown: E
// prints no normalised share and counts the bowl, B names the missing food with its protein
// unknown. One completeness source, `bowl.status` (#1745's).

/** Appendix E's meal-log row for a mix whose Food cell starts with `label`: its cells, plain. */
function mealRowOf(html: string, label: string): { food: string; protein: string } | null {
  const at = html.indexOf('Appendix E — Meals')
  assert.ok(at >= 0, 'the report prints appendix E')
  for (const m of html.slice(at).matchAll(/<tr>(.*?)<\/tr>/gs)) {
    const cells = [...m[1].matchAll(/<td[^>]*>(.*?)<\/td>/gs)].map((c) => plain(c[1]).trim())
    if (cells.length >= 5 && cells[0].startsWith(label)) return { food: cells[0], protein: cells[1] }
  }
  return null
}

/** Appendix B's "Proteins in the diet" row whose food starts with `label`, plain. */
function dietProteinRowOf(html: string, label: string): string | null {
  for (const m of html.matchAll(/<div class="ptrow">(.*?)<\/div>/gs)) {
    const row = plain(m[1]).trim()
    if (row.startsWith(label)) return row
  }
  return null
}

const HP_BOWL = 'Royal Canin Hydrolyzed HP + another food, mixed (record incomplete)'

Deno.test('CUL-3169 — trial diet plus a missing food: appendix E prints no share and counts 1 bowl; B names the unknown', () => {
  const snap = assembleReport(trialInput([...dailyTrial(), trialDietOnlyBowl()]))
  const html = renderReport(snap)
  const row = mealRowOf(html, HP_BOWL)
  assert.ok(row, 'appendix E lists the bowl')
  assert.ok(!/~100%|on its own/.test(row!.food), `no normalised share: ${row!.food}`)
  assert.match(row!.food, /Royal Canin Hydrolyzed HP share not known/)
  assert.match(row!.food, /· 1 bowl held a food missing from the record, so what it carried is unknown$/)
  assert.ok(!row!.food.includes('some bowls'), 'never "some bowls" over one bowl')
  assert.match(row!.protein, /^Soy · .*another food missing from the record, its protein unknown$/)
  const b = dietProteinRowOf(html, HP_BOWL)
  assert.ok(b, 'appendix B lists the bowl')
  assert.match(b!, /Soy .*· .*another food missing from the record, its protein unknown$/)
})

Deno.test('CUL-3169 — read foods in a bowl missing a food are never "list not captured"; two bowls count 2', () => {
  const read = (date: string) =>
    mixMeal(date, [{ ...part(CHICKEN, 0.5), ...READ }], { time: '18:00:00', status: 'incomplete' })
  const html = renderReport(assembleReport(trialInput([...dailyTrial(), read('2026-06-20'), read('2026-06-22')])))
  const label = 'Fancy Chicken Pâté + another food, mixed (record incomplete)'
  const row = mealRowOf(html, label)
  assert.ok(row, 'appendix E lists the bowl')
  assert.match(row!.food, /· 2 bowls held a food missing from the record, so what they carried is unknown$/)
  assert.match(row!.protein, /^Chicken\*? · another food missing from the record, its protein unknown$/)
  const b = dietProteinRowOf(html, label)
  assert.ok(b && !b.includes('not captured'), `a read food is never "not captured": ${b}`)
  assert.match(b!, /Chicken.* · another food missing from the record, its protein unknown$/)
})

Deno.test('CUL-3169 — the same foods with the record whole: a share, no missing-food words', () => {
  const html = renderReport(assembleReport(trialInput([
    ...dailyTrial(),
    mixMeal('2026-06-20', [part(HP, 0.75), part(CHICKEN, 0.25)], { time: '18:00:00' }),
  ])))
  const row = mealRowOf(html, 'Royal Canin Hydrolyzed HP + Fancy Chicken Pâté, mixed')
  assert.ok(row)
  assert.match(row!.food, /Royal Canin Hydrolyzed HP about ¾ · Fancy Chicken Pâté about ¼/)
  assert.ok(!/missing from the record|share not known/.test(row!.food + row!.protein))
})

Deno.test('CUL-3169 — a whole bowl and the same foods with one missing are two rows, each with its own shares', () => {
  const whole = mixMeal('2026-06-20', [part(HP, 0.75), part(CHICKEN, 0.25)], { time: '18:00:00' })
  // The owner later lost a third food from the record: the visible shares renormalise.
  const missing = mixMeal('2026-06-22', [part(HP, 0.75), part(CHICKEN, 0.25)], { time: '18:00:00', status: 'incomplete' })
  const html = renderReport(assembleReport(trialInput([...dailyTrial(), whole, missing])))
  const w = mealRowOf(html, 'Royal Canin Hydrolyzed HP + Fancy Chicken Pâté, mixed')
  const m = mealRowOf(html, 'Royal Canin Hydrolyzed HP + Fancy Chicken Pâté + another food')
  assert.ok(w && m, 'two rows')
  assert.match(w!.food, /about ¾/)
  assert.ok(!m!.food.includes('about'), `the incomplete row prints no share: ${m!.food}`)
  assert.match(m!.food, /· 1 bowl held a food missing/)
})

Deno.test('CUL-3169 (along the way) — a measured amount prints as text, never as escaped markup', () => {
  const amt = (f: Food, g: number): ReportMealComponent => ({ ...part(f, 0.5), shareSource: 'amounts', amountValue: g, amountUnit: 'g' })
  const html = renderReport(assembleReport(trialInput([
    ...dailyTrial(),
    mixMeal('2026-06-20', [amt(HP, 50), amt(CHICKEN, 50)], { time: '18:00:00', status: 'incomplete' }),
  ])))
  const row = mealRowOf(html, 'Royal Canin Hydrolyzed HP + Fancy Chicken Pâté + another food')
  assert.ok(row)
  assert.match(row!.food, /Royal Canin Hydrolyzed HP 50 g · Fancy Chicken Pâté 50 g/, 'an amount is true on its own')
  assert.ok(!row!.food.includes('span'), `no escaped markup: ${row!.food}`)
})

Deno.test('CUL-3169 — a bowl as last recorded says its record is incomplete, never that it is missing a food', () => {
  const e = mixMeal('2026-06-20', [part(HP, 0.75), part(CHICKEN, 0.25)], { time: '18:00:00', status: 'incomplete' })
  const last = { ...e, meal: { ...e.meal!, bowl: { ...e.meal!.bowl!, lastRecorded: true } } }
  const html = renderReport(assembleReport(trialInput([...dailyTrial(), last])))
  const row = mealRowOf(html, 'Royal Canin Hydrolyzed HP + Fancy Chicken Pâté, mixed (as last recorded; record incomplete)')
  assert.ok(row)
  assert.match(row!.food, /· the record of this bowl is incomplete$/)
  assert.ok(!(row!.food + row!.protein).includes('missing from the record'), 'a last recorded bowl is not "missing a food"')
})
