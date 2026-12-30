// B-417 PR 7 — the vet report's diet-trial render, end to end.
//
// The report's stated FIRST clinical question is "Is this diet trial working?"
// (`docs/nyx-vet-report-requirements.md:21`) and until this PR it had never been
// exercised with a trial that exists: production held zero `diet_trials` rows, so
// the trial branches of `report.ts` and `render.ts` had never rendered in any
// artifact a cold read has ever seen.
//
// Every test below names the §12 acceptance criterion or the spec rule it pins.
// The oracle in each case is a LITERAL expected string or count — §12's QA finding
// was that not one of v0.9's criteria named a harness or an oracle.
import { strict as assert } from 'node:assert'
import {
  assembleReport, resolveScope, FALLBACK_DAYS, TRIAL_ANCHOR_GRACE_DAYS,
  type ReportInput, type ReportEventInput,
} from './report.ts'
import { renderReport, trialRefusalDocumented } from './render.ts'
import { buildDocumentV2 } from './documentV2.ts'
import { expectedFailure } from './expectedFailure.testutil.ts'
import { buildLeadFacts, documentForLead } from './aiLead/facts.ts'
import { MASK_TAIL_DAYS } from '../../../lib/maskingSpans.ts'
import {
  buildTrialBlock, halfPartition, looksAntibacterial, selectReportTrial, trialAllowedListMissing,
} from './trial.ts'

/** The rendered page as a VET READS IT: tags stripped, entities decoded.
 *
 *  Every number on this report is wrapped in a tabular-figures `<span class="num">`
 *  for alignment, so a raw-HTML regex over "31 of 32 days" silently never matches
 *  and the assertion passes vacuously in the wrong direction. Asserting on the text
 *  is also the honest oracle: the span is cosmetic, the sentence is the datum. */
function plain(html: string): string {
  return html
    .replace(/<[^>]+>/g, '')
    .replace(/&mdash;/g, '—')
    .replace(/&ndash;/g, '–')
    .replace(/&rsquo;/g, '\u2019')
    .replace(/&ldquo;/g, '\u201c')
    .replace(/&rdquo;/g, '\u201d')
    .replace(/&middot;/g, '·')
    .replace(/&times;/g, '×')
    .replace(/&rarr;/g, '→')
    .replace(/&dagger;/g, '†')
    .replace(/&ge;/g, '≥')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
}

const NOW = '2026-07-02T12:00:00Z'
const TZ = 'America/New_York'

function at(date: string, time = '14:00:00'): string {
  return `${date}T${time}Z`
}

let seq = 0
function id(prefix: string): string {
  seq += 1
  return `${prefix}-${String(seq).padStart(4, '0')}`
}

/** One meal event with a food join. Brand+product are what the §5.4 identity key
 *  is built from, so they are never omitted here — a fixture with a null brand
 *  tests the un-hydrated path, not the normal one. */
function meal(o: {
  date: string
  brand: string | null
  product: string | null
  foodItemId?: string | null
  foodType?: 'meal' | 'treat' | 'other' | null
  proteins?: string[] | null
  ingredientsNotes?: string | null
  extractionConfidence?: unknown
  intakeRating?: 'all' | 'most' | 'some' | 'refused' | null
  time?: string
}): ReportEventInput {
  return {
    id: id('meal'),
    type: 'meal',
    occurredAt: at(o.date, o.time ?? '13:00:00'),
    occurredAtConfidence: 'witnessed',
    occurredAtEarliest: null,
    occurredAtLatest: null,
    severity: null,
    notes: null,
    loggedAt: at(o.date, o.time ?? '13:00:00'),
    meal: {
      foodItemId: o.foodItemId === undefined ? 'f-unknown' : o.foodItemId,
      intakeRating: o.intakeRating ?? null,
      quantity: null,
      foodType: o.foodType ?? 'meal',
      format: null,
      primaryProtein: (o.proteins ?? [])[0] ?? null,
      proteins: o.proteins ?? null,
      ingredientsNotes: o.ingredientsNotes ?? null,
      extractionConfidence: o.extractionConfidence ?? null,
      brand: o.brand,
      productName: o.product,
    },
  }
}

function symptom(date: string, type = 'itch'): ReportEventInput {
  return {
    id: id(type),
    type,
    occurredAt: at(date, '19:00:00'),
    occurredAtConfidence: 'witnessed',
    occurredAtEarliest: null,
    occurredAtLatest: null,
    severity: null,
    notes: null,
    loggedAt: at(date, '19:00:00'),
    meal: null,
  }
}

/** Every date from `from` to `to` inclusive. */
function days(from: string, to: string): string[] {
  const out: string[] = []
  const end = Date.parse(`${to}T00:00:00Z`)
  for (let ms = Date.parse(`${from}T00:00:00Z`); ms <= end; ms += 86_400_000) {
    out.push(new Date(ms).toISOString().slice(0, 10))
  }
  return out
}

const TRIAL_FOOD = {
  foodItemId: 'f-hp',
  foodLabel: 'Royal Canin Hydrolyzed HP',
  role: 'primary_diet',
  allowedFrom: '2026-06-01',
  allowedUntil: null,
  primaryProtein: 'soy',
  brand: 'Royal Canin',
  productName: 'Hydrolyzed HP',
  proteins: ['soy'],
  ingredientsNotes: 'Hydrolysed soy protein, rice, animal fats',
  // CUL-2492: a panel captured AND read (the photo extraction's confidence), so the trial diet's
  // identity may say "read from the label" and §7.2 keeps its affirmative tier.
  extractionConfidence: { proteins: 0.92 },
}

const PERMITTED_TREAT = {
  foodItemId: 'f-chew',
  foodLabel: 'Royal Canin Hydrolyzed Treats',
  role: 'permitted_treat',
  allowedFrom: '2026-06-01',
  allowedUntil: null,
  primaryProtein: 'soy',
  brand: 'Royal Canin',
  productName: 'Hydrolyzed Treats',
  proteins: ['soy'],
  ingredientsNotes: 'Hydrolysed soy protein',
}

/** Whole days from one `YYYY-MM-DD` to another; negative if the second is earlier. */
function daysBetween(fromKey: string, toKey: string): number {
  return Math.round((Date.parse(`${toKey}T00:00:00Z`) - Date.parse(`${fromKey}T00:00:00Z`)) / 86_400_000)
}

function dayKeyPlus(key: string, days: number): string {
  return new Date(Date.parse(`${key}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)
}

function baseInput(over: Partial<ReportInput> = {}): ReportInput {
  return {
    now: NOW,
    engineFlags: { on: [], readOk: true },
    timezone: TZ,
    pet: {
      id: 'pet-1',
      name: 'Cooper',
      species: 'dog',
      breed: 'Labrador',
      sex: 'male',
      dateOfBirth: '2020-01-01',
      weightKg: 31,
    },
    ownerName: 'Jordan',
    events: [],
    aiAnalyses: [],
    weightChecks: [],
    doses: [],
    medications: [],
    medicationItems: [],
    dietTrials: [],
    vetVisits: [],
    feedingArrangements: [],
    conditions: [],
    // CUL-875 — REQUIRED on ReportInput with no default (D3/C-10).
    audience: { kind: 'owner', includeLookNotes: true },
    ...over,
  }
}

/** A well-logged 30-day skin trial: one meal of the trial diet a day. */
function wellLoggedTrialInput(over: Partial<ReportInput> = {}): ReportInput {
  const events = days('2026-06-01', '2026-07-02').map((d) =>
    meal({ date: d, brand: 'Royal Canin', product: 'Hydrolyzed HP', foodItemId: 'f-hp', proteins: ['soy'] }),
  )
  return baseInput({
    events,
    dietTrials: [
      {
        id: 'trial-1',
        foodItemId: 'f-hp',
        startedAt: '2026-06-01',
        targetDurationDays: 56,
        status: 'active',
        completedAt: null,
        endedAt: null,
        indication: 'skin',
        vetName: 'Dr. Chen',
        foodLabel: 'Royal Canin Hydrolyzed HP',
        primaryProtein: 'soy',
        proteins: ['soy'],
        allowedFoods: [TRIAL_FOOD],
      },
    ],
    ...over,
  })
}

// ── §7 bullet 1 — the re-base ────────────────────────────────────────────────

Deno.test('§7 — a PERMITTED treat is no longer listed as a contaminant', () => {
  // The shipped heuristic counted every treat, so the one food the vet explicitly
  // allowed was reported to that same vet as an off-diet exposure at every feeding.
  // §2.1 case 2: "an owner warned about a permitted food learns to dismiss all
  // warnings" — and the vet reading it concludes the elimination was dirty.
  const input = wellLoggedTrialInput()
  input.dietTrials[0].allowedFoods = [TRIAL_FOOD, PERMITTED_TREAT]
  for (const d of days('2026-06-01', '2026-06-30')) {
    input.events.push(
      meal({
        date: d,
        brand: 'Royal Canin',
        product: 'Hydrolyzed Treats',
        foodItemId: 'f-chew',
        foodType: 'treat',
        proteins: ['soy'],
        time: '17:00:00',
      }),
    )
  }
  const snap = assembleReport(input)
  assert.equal(snap.trial?.exposures.offDiet, 0, '30 permitted treats are zero exposures')
  assert.equal(snap.provenance.confounders.length, 0, 'and none of them reaches Appendix C')
  // …and the permitted feedings are COUNTED, never silenced (§5.3).
  const chew = snap.trial?.permittedFoods.find((f) => f.label.includes('Treats'))
  assert.equal(chew?.feedings, 30)
})

Deno.test('§7 — a different-brand kibble fed AS A MEAL is an exposure the heuristic could not see', () => {
  // The mirror failure. `foodType === 'treat' || format === 'human_food'` cannot
  // represent "the owner fed the old chicken kibble for three days", which is the
  // single commonest way an elimination trial actually breaks.
  const input = wellLoggedTrialInput()
  for (const d of ['2026-06-10', '2026-06-11', '2026-06-12']) {
    input.events.push(
      meal({
        date: d,
        brand: 'Purina',
        product: 'Pro Plan Chicken',
        foodItemId: 'f-ppc',
        foodType: 'meal',
        proteins: ['chicken', 'rice'],
        ingredientsNotes: 'Chicken, rice, corn gluten meal',
        time: '18:00:00',
      }),
    )
  }
  const snap = assembleReport(input)
  assert.equal(snap.trial?.exposures.offDiet, 3)
  assert.equal(snap.trial?.exposures.byRung.derived_protein, 3, 'rung 2 fired — chicken is not sanctioned')
  assert.equal(snap.provenance.confounders.length, 3, 'and they reach Appendix C')
})

Deno.test('§12 — rung 2 is REACHABLE and FLOORED: a food with no protein data falls to rung 3', () => {
  const input = wellLoggedTrialInput()
  // Rung 2 reachable: an unsanctioned protein in a captured array.
  input.events.push(
    meal({ date: '2026-06-14', brand: 'Zuke', product: 'Mini Naturals', foodItemId: 'f-z', foodType: 'treat', proteins: ['chicken'], ingredientsNotes: 'Chicken, rice' }),
  )
  // Floored: a food whose panel was NEVER read contributes nothing to rung 2. An
  // empty array is SILENCE, never an all-clear (B-351 D10) — it falls to rung 3 and
  // is still recorded, so a dark protein arm costs attribution, not detection.
  input.events.push(
    meal({ date: '2026-06-15', brand: 'Local', product: 'Bakery Biscuit', foodItemId: 'f-b', foodType: 'treat', proteins: null }),
  )
  const snap = assembleReport(input)
  assert.equal(snap.trial?.exposures.byRung.derived_protein, 1)
  assert.equal(snap.trial?.exposures.byRung.unrecognised, 1)
  const html = renderReport(snap)
  assert.ok(
    /Not on the trial\u2019s list; ingredients not read/.test(plain(html)),
    'rung 3 renders as a record statement, never a contaminant assertion',
  )
})

Deno.test('§7 — the heuristic is retained VERBATIM on a no-trial report', () => {
  // Off the back of a trial the heuristic is not a worse definition, it is the only
  // one available. Changing it would re-litigate every monitoring report already
  // cold-read.
  const input = baseInput({
    events: [
      meal({ date: '2026-06-20', brand: 'Zuke', product: 'Mini Naturals', foodType: 'treat', proteins: ['chicken'] }),
      meal({ date: '2026-06-21', brand: 'Purina', product: 'Pro Plan', foodType: 'meal', proteins: ['chicken'] }),
    ],
  })
  const snap = assembleReport(input)
  assert.equal(snap.trial, null)
  assert.equal(snap.provenance.confounders.length, 1, 'the treat only — the meal is not off-diet without a trial')
  assert.ok(plain(renderReport(snap)).includes('Everything fed outside the main diet'))
})

// ── §12 — one definition of off-diet across page 1, the tile and the appendix ─

Deno.test('§12 — page 1, the tile and Appendix C report the SAME off-diet count', () => {
  const input = wellLoggedTrialInput()
  input.dietTrials[0].allowedFoods = [TRIAL_FOOD, PERMITTED_TREAT]
  // 40 permitted treats (invisible to the trial's exposure count, visible to the
  // heuristic) + 2 genuine exposures. Under the old definition this page said 42.
  for (const d of days('2026-06-01', '2026-06-20')) {
    input.events.push(meal({ date: d, brand: 'Royal Canin', product: 'Hydrolyzed Treats', foodItemId: 'f-chew', foodType: 'treat', proteins: ['soy'], time: '17:00:00' }))
    input.events.push(meal({ date: d, brand: 'Royal Canin', product: 'Hydrolyzed Treats', foodItemId: 'f-chew', foodType: 'treat', proteins: ['soy'], time: '21:00:00' }))
  }
  input.events.push(meal({ date: '2026-06-09', brand: 'Pedigree', product: 'Dentastix', foodItemId: 'f-ds', foodType: 'treat', proteins: ['chicken'], ingredientsNotes: 'Cereals, chicken' }))
  input.events.push(meal({ date: '2026-06-19', brand: 'Pedigree', product: 'Dentastix', foodItemId: 'f-ds', foodType: 'treat', proteins: ['chicken'], ingredientsNotes: 'Cereals, chicken' }))

  const snap = assembleReport(input)
  const html = renderReport(snap)
  assert.equal(snap.trial?.exposures.offDiet, 2, 'the block')
  assert.equal(snap.provenance.confounders.length, 2, 'the appendix member set')
  assert.equal(snap.proteinTimeline.totalFeedings, 2, 'the protein-over-time chart bins the same set')
  const text = plain(html)
  assert.ok(/2 off-diet exposures/.test(text), 'the Appendix C caption counts the same set')
  assert.ok(/Feedings not matched to the trial diet/.test(text), 'the At-a-glance tile')
  assert.ok(!/42 off-diet/.test(text), 'nowhere reports the pre-re-base number')
  // The count names the range it was counted over rather than claiming a trial total
  // (B-600): "in total" was true of the trial and read in the frame of the window.
  assert.ok(
    /74 feedings counted over Jun 1 – Jul 2, 2026 — 72 matched, 2 did not/.test(text),
    'and page 1 states the same two, over a named range',
  )
})

// ── §12 — every caption matches the computation beneath it ───────────────────

Deno.test('§12 — the Appendix C caption describes the computation that produced its rows', () => {
  const trial = plain(renderReport(assembleReport(wellLoggedTrialInput())))
  assert.ok(
    /could not match to the trial diet or to a food on the allowed list/.test(trial),
    'trial-derived caption',
  )
  assert.ok(
    !/Everything fed outside the trial diet/.test(trial),
    'the pre-PR-7 caption claimed a computation that did not exist',
  )

  // A trial with NO allowed set falls back to the heuristic, and the caption has to
  // say so rather than claim a check that never ran.
  const noSet = wellLoggedTrialInput()
  noSet.dietTrials[0].allowedFoods = []
  const text = plain(renderReport(assembleReport(noSet)))
  assert.ok(/No allowed-food list is recorded for this trial/.test(text))
  assert.ok(!/could not match to the trial diet/.test(text))
})

// ── §12 — the medication overlap renders INSIDE the trial block ──────────────

Deno.test('§12 — an overlapping anti-pruritic renders inside the trial block, explicitly not judged', () => {
  const input = wellLoggedTrialInput({
    medications: [
      {
        id: 'med-1',
        medicationItemId: 'mi-apo',
        drugName: 'Apoquel',
        doseAmount: '16 mg',
        route: 'oral',
        dosesPerDay: 2,
        scheduleNotes: null,
        indication: 'itch',
        prescribedBy: 'Dr. Chen',
        startedAt: '2026-05-20',
        targetDurationDays: null,
        status: 'active',
        endedAt: null,
        isPrescription: true,
      },
    ],
  })
  const snap = assembleReport(input)
  const overlap = snap.trial?.medicationOverlap ?? []
  assert.equal(overlap.length, 1)
  assert.equal(overlap[0].drugName, 'Apoquel')
  assert.equal(overlap[0].activeAtWindowEnd, true, 'still running at the window end')
  assert.equal(overlap[0].antibacterialInGiTrial, false, 'an antipruritic on a SKIN trial is not the antibacterial note')

  const text = plain(renderReport(snap))
  const blockStart = text.indexOf('Diet trial the record, not a result')
  const blockEnd = text.indexOf('Symptom frequency', blockStart)
  const block = text.slice(blockStart, blockEnd)
  assert.ok(blockStart > -1 && blockEnd > blockStart, 'the trial block renders before the symptom trend')
  assert.ok(/Medication during the trial/.test(block), 'the overlap element is inside the block')
  assert.ok(/Apoquel/.test(block))
  // Without this a derm trial is unreadable — a steroid course and a successful
  // elimination produce the identical improving curve — but flagging it as a
  // compliance violation would scold an owner for following their vet.
  // CUL-2490 (PM ruling (a)): no compliance claim either way, and nothing scolds.
  assert.ok(!/compliance problem/.test(block), 'no claim about compliance')
  assert.ok(/It bears directly on reading the symptom trend/.test(block), '…and the interpretive half is not downplayed')
  // CUL-2478 (PM ruling (a)): no claim about what is routinely prescribed.
  assert.ok(!/[Rr]outinely prescribed/.test(block), block)
})

Deno.test('§7 — an antibacterial course is named on a GI trial specifically', () => {
  const input = wellLoggedTrialInput()
  input.dietTrials[0].indication = 'gi'
  input.medications = [
    {
      id: 'med-2',
      medicationItemId: 'mi-met',
      drugName: 'Metronidazole',
      doseAmount: '250 mg',
      route: 'oral',
      dosesPerDay: 2,
      scheduleNotes: null,
      indication: 'diarrhoea',
      prescribedBy: null,
      startedAt: '2026-06-05',
      targetDurationDays: 7,
      status: 'completed',
      endedAt: '2026-06-12',
      isPrescription: true,
    },
  ]
  const text = plain(renderReport(assembleReport(input)))
  assert.ok(/An antibacterial course overlaps a GI trial/.test(text))
  assert.ok(/effect on the microbiome does not/.test(text))
})

Deno.test('the antibacterial match is presence-only and never claims an absence', () => {
  assert.equal(looksAntibacterial('Metronidazole'), true)
  assert.equal(looksAntibacterial('Clavamox'), true)
  assert.equal(looksAntibacterial('metronidazole 250mg'), true)
  assert.equal(looksAntibacterial('Apoquel'), false)
  assert.equal(looksAntibacterial('Prednisolone'), false)
  // A name list cannot see a compounded or misspelled antibiotic, which is exactly
  // why nothing built on it may render an absence claim.
  assert.equal(looksAntibacterial('Metronidazol'), true)
  assert.equal(looksAntibacterial('the vet powder'), false)
})

// ── §12 — the day-after-completion report, and B-455 ─────────────────────────

Deno.test('§12 — a report generated the day after completion still renders the trial section', () => {
  const input = wellLoggedTrialInput()
  input.dietTrials[0].status = 'completed'
  input.dietTrials[0].completedAt = '2026-07-01'
  input.dietTrials[0].endedAt = '2026-07-01'
  input.dietTrials[0].outcome = 'improved'
  const snap = assembleReport(input)
  assert.ok(snap.trial, 'the trial still describes the report')
  assert.equal(snap.trial?.status, 'completed')
  assert.equal(snap.scope.basis, 'diet_trial', 'and it still anchors the window')

  const html = renderReport(snap)
  const text = plain(html)
  // CUL-2092: this trial was marked complete at day 31 of 56, so the past tense leads
  // "Marked complete early", not "Completed" (a word a vet reads as a full course).
  assert.ok(/Marked complete early: Royal Canin Hydrolyzed HP/.test(text), 'past tense, not "Tracking"')
  // The owner's read is rendered AS the owner's, and the words "confirmed",
  // "diagnosis" and "food allergy" may not appear near it (§7).
  assert.ok(/The owner reported Cooper was better/.test(text))
  assert.ok(/Owner-reported, not a finding/.test(text))
  const around = text.slice(text.indexOf('The owner reported') - 400, text.indexOf('The owner reported') + 400)
  for (const banned of ['confirmed', 'diagnosis', 'food allergy']) {
    assert.ok(!around.toLowerCase().includes(banned), `"${banned}" must not appear near the owner's read`)
  }
})

Deno.test('R4 (B-536) — a typed note reaches the vet even when the outcome radio was skipped', () => {
  // R4 made the outcome question explicitly optional, and the adversarial pass
  // executed the consequence the first cut shipped: an owner who skipped the
  // radio but typed into "Anything you want your vet to know" had the sentence
  // saved and then silently absent from the artifact — the only render site was
  // gated on `t.outcome`. The verdict line is omitted (that IS R4's ruling);
  // the owner's own words to the clinician are not.
  const input = wellLoggedTrialInput()
  input.dietTrials[0].status = 'completed'
  input.dietTrials[0].completedAt = '2026-07-01'
  input.dietTrials[0].endedAt = '2026-07-01'
  input.dietTrials[0].outcome = null
  input.dietTrials[0].outcomeNotes = 'She still scratches at night and vomited twice last week.'
  const text = plain(renderReport(assembleReport(input)))
  assert.ok(/The owner added: “She still scratches at night and vomited twice last week\.”/.test(text))
  assert.ok(/Owner-reported, not a finding/.test(text), 'attribution survives the verdict-less form')
  assert.ok(!/The owner reported/.test(text), 'no verdict sentence is fabricated from a skipped radio')

  // And with neither verdict nor note, the row stays absent entirely — R4's
  // "omits the owner line when unanswered", unchanged.
  const bare = wellLoggedTrialInput()
  bare.dietTrials[0].status = 'completed'
  bare.dietTrials[0].completedAt = '2026-07-01'
  bare.dietTrials[0].endedAt = '2026-07-01'
  bare.dietTrials[0].outcome = null
  bare.dietTrials[0].outcomeNotes = null
  const bareText = plain(renderReport(assembleReport(bare)))
  assert.ok(!/Owner&rsquo;s read|Owner’s read|Owner’s note|The owner added/.test(bareText))
})

Deno.test('B-455 — an ABANDONED trial does not render as an intervention still under way', () => {
  // `completed_at` is NULL on an abandoned trial and `ended_at` was never selected,
  // so `report.ts` read the null end as "open-ended → active through the window end"
  // and the vet's copy said "the trial diet (X) — ongoing since <start>".
  const input = wellLoggedTrialInput({ events: days('2026-06-01', '2026-06-19').map((d) => meal({ date: d, brand: 'Royal Canin', product: 'Hydrolyzed HP', foodItemId: 'f-hp', proteins: ['soy'] })) })
  input.dietTrials[0].status = 'abandoned'
  input.dietTrials[0].completedAt = null
  input.dietTrials[0].endedAt = '2026-06-19'
  input.dietTrials[0].stoppedReason = 'refused'
  input.events.push(symptom('2026-06-14'))
  const snap = assembleReport(input)

  const change = snap.concurrentChanges.find((c) => c.kind === 'diet_trial')
  assert.equal(change?.endInWindow, '2026-06-19', 'the span ends where the trial ended')
  const text = plain(renderReport(snap))
  assert.ok(!/the trial diet \(Royal Canin Hydrolyzed HP\) \(ongoing since/.test(text))
  // Before B-455 this read "ongoing since Jun 1" — an intervention still under way,
  // about a diet the dog came off three weeks earlier.
  assert.ok(/started Jun 1, stopped Jun 19/.test(text), 'the trend note dates the stop')
  assert.ok(/Stopped early: Royal Canin Hydrolyzed HP/.test(text))

  // §4.3: a refusal reason routes to the intake lane and is NEVER rendered as a
  // compliance outcome. A diet that was not eaten cannot be read as one that was
  // followed, so the adherence sentence is structurally unavailable.
  assert.ok(/Stopped because Cooper would not eat it/.test(text))
  assert.ok(/A diet that was not eaten cannot be read as one that was followed/.test(text))
  assert.ok(!/matched the trial diet or a permitted food/.test(text))
})

// ── B-417 PR 6 — every stop reason reaches the vet as a sentence ────────────

Deno.test('PR 6 — the three new stop reasons render as clinical sentences, not tokens', () => {
  // PR 6 added `cost` / `too_hard` / `symptoms_resolved` to the owner-facing reason
  // set and, in its first cut, to NEITHER renderer — so this page read
  // "Stopped: too_hard." The verbatim fallback is a good failure mode for a token
  // nobody has got to yet and a terrible one for a token the same PR introduced.
  const cases: [string, RegExp][] = [
    ['cost', /Stopped on cost grounds\./],
    ['too_hard', /Stopped — exclusive feeding could not be maintained in the household\./],
    ['symptoms_resolved', /Stopped because the owner reported the symptoms had resolved\./],
  ]
  for (const [reason, expected] of cases) {
    const input = wellLoggedTrialInput({ events: days('2026-06-01', '2026-06-19').map((d) => meal({ date: d, brand: 'Royal Canin', product: 'Hydrolyzed HP', foodItemId: 'f-hp', proteins: ['soy'] })) })
    input.dietTrials[0].status = 'abandoned'
    input.dietTrials[0].completedAt = null
    input.dietTrials[0].endedAt = '2026-06-19'
    input.dietTrials[0].stoppedReason = reason
    const text = plain(renderReport(assembleReport(input)))
    assert.ok(expected.test(text), `${reason} renders as a sentence`)
    // No raw token reaches a clinician.
    assert.ok(!new RegExp(`Stopped: ${reason}`).test(text), `${reason} is not a bare token`)
    assert.ok(!/_/.test(text.match(/Stopped[^.]*\./)?.[0] ?? ''), `${reason} carries no snake_case`)
  }
})

Deno.test('PR 6 — no stop-reason line names the owner as the cause (§6.9)', () => {
  // This page is shown to the OWNER in-app under the HTML-first ruling, so §6.9
  // binds here exactly as it does on the card. The first cut read "the owner could
  // not maintain exclusive feeding" — the owner named as cause, stated as an
  // inability — while the card's sibling line was already agentless. The vet needs
  // the fact; the agent is optional.
  for (const reason of ['refused', 'cost', 'too_hard', 'symptoms_resolved', 'other']) {
    const input = wellLoggedTrialInput({ events: days('2026-06-01', '2026-06-19').map((d) => meal({ date: d, brand: 'Royal Canin', product: 'Hydrolyzed HP', foodItemId: 'f-hp', proteins: ['soy'] })) })
    input.dietTrials[0].status = 'abandoned'
    input.dietTrials[0].completedAt = null
    input.dietTrials[0].endedAt = '2026-06-19'
    input.dietTrials[0].stoppedReason = reason
    const line = plain(renderReport(assembleReport(input))).match(/Stopped[^.]*\./)?.[0] ?? ''
    assert.ok(!/the owner could not|the owner failed|the owner did not/i.test(line), `${reason}: ${line}`)
  }
})

Deno.test('PR 6 — `symptoms_resolved` is stated as the owner’s reason, never as a finding', () => {
  // The clinically load-bearing one: an owner who stopped BECAUSE things improved
  // has stopped a diet that may be working, and on a GI indication that is short of
  // the ACVIM continuation window. The vet needs to see it; Culprit must not turn
  // it into a conclusion about the diet.
  const input = wellLoggedTrialInput({ events: days('2026-06-01', '2026-06-19').map((d) => meal({ date: d, brand: 'Royal Canin', product: 'Hydrolyzed HP', foodItemId: 'f-hp', proteins: ['soy'] })) })
  input.dietTrials[0].status = 'abandoned'
  input.dietTrials[0].completedAt = null
  input.dietTrials[0].endedAt = '2026-06-19'
  input.dietTrials[0].stoppedReason = 'symptoms_resolved'
  const text = plain(renderReport(assembleReport(input)))
  assert.ok(/the owner reported the symptoms had resolved/.test(text))
  // Attribution intact: the words §7 bars near an owner's read stay barred.
  const sentence = text.match(/Stopped because the owner[^.]*\./)?.[0] ?? ''
  assert.ok(!/confirmed|diagnos|food allerg|resolved the/i.test(sentence.replace('had resolved', '')))
})

// ── §12 — no `day N of M` where N > M ────────────────────────────────────────

Deno.test('§12 — an overrun trial never renders "day N of M" with N > M', () => {
  const input = wellLoggedTrialInput()
  input.dietTrials[0].targetDurationDays = 14 // started 1 Jun, "now" is 2 Jul → day 32
  const snap = assembleReport(input)
  assert.equal(snap.trial?.dayCounter, 32)
  assert.equal(snap.trial?.daysPastTarget, 18)
  const text = plain(renderReport(snap))
  assert.ok(/day 32 — 18 days past the 14-day window/.test(text))
  assert.ok(!/day 32 of 14/.test(text), 'Dr. Chen: "an app that renders Day 61 of 56 tells me nobody is reading it"')
})

// ── §5.1 — coverage and exposures as separate facts, own denominators ────────

Deno.test('§5.1 — coverage and exposure never share a denominator, and the range is rendered', () => {
  const input = wellLoggedTrialInput()
  // A treat-only day: excluded from the coverage numerator, included in the feeding
  // count. 15.7% of live covered days are treat-only, which is why the welded
  // v0.97 sentence ("84 feedings across 22 of 30 days") was false in a common case.
  input.events = input.events.filter((e) => !e.occurredAt.startsWith('2026-06-15'))
  input.events.push(meal({ date: '2026-06-15', brand: 'Royal Canin', product: 'Hydrolyzed HP', foodItemId: 'f-hp', foodType: 'treat', proteins: ['soy'] }))
  const snap = assembleReport(input)
  const c = snap.trial!.coverage!
  assert.equal(c.daysElapsed, 32, '1 Jun – 2 Jul inclusive')
  assert.equal(c.daysLogged, 31, 'the treat-only day is not a covered day')
  assert.equal(snap.trial!.exposures.totalFeedings, 32, 'but it IS a feeding')

  const text = plain(renderReport(snap))
  assert.ok(/Meals logged on 31 of 32 days/.test(text))
  assert.ok(/Jun 1 – Jul 2, 2026/.test(text), 'the ONE overlap range is rendered explicitly (§5.1)')
})

Deno.test('§5.1 — the range is clipped to the report scope, and both sides move together', () => {
  // v0.9's numerator was window-scoped and its denominator trial-scoped, so a
  // well-logged 8-week trial with a week-4 recheck rendered "27 / 56".
  const input = wellLoggedTrialInput({
    vetVisits: [{ visitedAt: '2026-06-20', clinicName: 'Clinic', vetName: 'Dr. Chen', reason: 'recheck' }],
  })
  const snap = assembleReport(input)
  assert.equal(snap.scope.basis, 'since_visit')
  const c = snap.trial!.coverage!
  assert.equal(c.daysElapsed, 13, '20 Jun – 2 Jul, not the trial length')
  assert.equal(c.daysLogged, 13)
  assert.equal(snap.trial!.rangeStartDate, '2026-06-20')
})

// ── §5.2 / G2 — the negative claim is nowhere on the page ────────────────────

Deno.test('G2 — no surface renders a negative claim about the world, at any coverage', () => {
  // Ruled as a RULE, not a threshold: "no off-diet foods logged" is deleted from the
  // product at every coverage, on every surface. Greppable, per §12.
  const banned = [
    /no off-diet foods?/i,
    /nothing else was fed/i,
    /no contaminants?/i,
    // Deliberately NOT a bare /clean elimination/: the page uses the phrase to
    // REFUSE the claim ("not a clean-elimination count", "too sparse to read that as
    // a clean elimination"), and banning the words rather than the assertion would
    // push the copy toward silence where honesty is what is wanted.
    /\bwas a clean elimination\b/i,
    /\bnothing off-diet\b/i,
  ]
  const cases = [
    wellLoggedTrialInput(), // 100% coverage, zero exposures — the tempting case
    (() => {
      const i = wellLoggedTrialInput()
      i.events = i.events.filter((_, n) => n % 5 === 0) // sparse
      return i
    })(),
  ]
  for (const input of cases) {
    const text = plain(renderReport(assembleReport(input)))
    for (const pattern of banned) {
      assert.ok(!pattern.test(text), `banned negative claim matched ${pattern}`)
    }
  }
})

Deno.test('G2 — the affirmative sentence is WITHHELD when the module computed a reason it is false', () => {
  // `mayClaimAllMatched` is one-directional: it can only ever withhold. Here a
  // free-choice bowl of an off-list food is a CONTINUOUS exposure that emits no meal
  // events at all, so every count above it is blind to it — and the page would
  // otherwise say "all 32 matched".
  const input = wellLoggedTrialInput({
    feedingArrangements: [
      {
        id: 'arr-1',
        foodItemId: 'f-old',
        method: 'free_choice',
        activeFrom: '2026-05-01',
        activeUntil: null,
        isShared: false,
        primaryProtein: 'chicken',
        proteins: ['chicken'],
        foodLabel: 'Pedigree Complete',
      },
    ],
  })
  const snap = assembleReport(input)
  assert.equal(snap.trial?.exposures.offDiet, 0)
  assert.equal(snap.trial?.mayClaimAllMatched, false)
  const text = plain(renderReport(snap))
  assert.ok(!/all 32 matched/.test(text))
  assert.ok(/A free-fed bowl of Pedigree Complete/.test(text))
  assert.ok(/No clean-elimination statement is made/.test(text))
})

Deno.test('G2 — the affirmative form IS allowed when nothing contradicts it, and carries its floor', () => {
  const text = plain(renderReport(assembleReport(wellLoggedTrialInput())))
  assert.ok(/all 32 matched the trial diet or a permitted food/.test(text))
  assert.ok(/a floor rather than a total/.test(text))
  // The blind-spot qualifier is INLINE on the claim, never a page-level legend, and
  // it names flavoured NON-chewables — C3 ruled the chewable lane into v1, so the
  // pre-C3 wording told the clinician to discount a line in his own appendix.
  assert.ok(/flavoured liquids and tablets, other households and foraging aren\u2019t visible here/.test(text))
})

// ── D-B — the antigen tally counts permitted feedings ────────────────────────

Deno.test('D-B — a permitted food keeps its verdict AND contributes its antigen', () => {
  // "Compliance is about the owner and stays clean; antigen exposure is about the
  // animal and stays complete." Without this, six dental chews a day reads as a
  // clean elimination to both owner and vet.
  const input = wellLoggedTrialInput()
  input.dietTrials[0].allowedFoods = [
    TRIAL_FOOD,
    { ...PERMITTED_TREAT, foodItemId: 'f-ds', foodLabel: 'Pedigree Dentastix', brand: 'Pedigree', productName: 'Dentastix', primaryProtein: 'cereal', proteins: ['cereal', 'chicken'], ingredientsNotes: 'Cereals, chicken by-product' },
  ]
  for (const d of days('2026-06-01', '2026-06-30')) {
    input.events.push(meal({ date: d, brand: 'Pedigree', product: 'Dentastix', foodItemId: 'f-ds', foodType: 'treat', proteins: ['cereal', 'chicken'], ingredientsNotes: 'Cereals, chicken by-product', time: '20:00:00' }))
  }
  const snap = assembleReport(input)
  assert.equal(snap.trial?.exposures.offDiet, 0, 'the verdict stays permitted — the vet said yes')
  const chicken = snap.trial?.antigenTally.find((a) => a.protein === 'chicken')
  assert.equal(chicken?.feedings, 30, 'and the antigen is still counted')
  assert.equal(chicken?.fromPermitted, 30)
  const text = plain(renderReport(snap))
  assert.ok(/Chicken ×30 \(all from an approved food\)/.test(text))
  assert.ok(/Permitted extras fed during the trial: Pedigree Dentastix ×30/.test(text), '§7 — with COUNTS')
  assert.ok(!/Permitted extras[^—]*Royal Canin Hydrolyzed HP/.test(text), 'the prescribed diet is not an \u201cextra\u201d')
})

// ── D-A — the standing contamination fact covers permitted extras ────────────

Deno.test('D-A — a permitted extra that also lists another protein is a standing fact, not 30 flags', () => {
  const input = wellLoggedTrialInput()
  input.dietTrials[0].allowedFoods = [
    TRIAL_FOOD,
    { ...PERMITTED_TREAT, foodItemId: 'f-rj', foodLabel: 'Ziwi Rabbit Jerky', brand: 'Ziwi', productName: 'Rabbit Jerky', primaryProtein: 'rabbit', proteins: ['rabbit', 'chicken'], ingredientsNotes: 'Rabbit, chicken fat' },
  ]
  const snap = assembleReport(input)
  assert.equal(snap.trial?.contamination.length, 1)
  // CUL-2513: measured against the (soy) trial, the jerky's own rabbit is named beside the chicken.
  assert.deepEqual(snap.trial?.contamination[0].extraProteins, ['rabbit', 'chicken'])
  const text = plain(renderReport(snap))
  // NAMED. The cold read could not act on an unnamed "a food on the allowed list":
  // the row called it as trial-invalidating as a contaminated primary diet and then
  // withheld which product to stop.
  assert.ok(/Ziwi Rabbit Jerky lists Rabbit and Chicken, which the trial diet does not/.test(text), text)
  assert.ok(/less likely to be noticed/.test(text))
  // And it defeats the §7.2 affirmative, whatever the coverage.
  assert.ok(/cannot establish that the elimination was clean/.test(text))
  assert.ok(!/supports interpreting it/.test(text), 'the clause a busy reader lifts must not open a paragraph that dismantles it')
  // …and it reaches the HEADLINE, which is where a 60-second scan stops.
  // CUL-2513: the headline names every protein the trial diet does not hold, the jerky's own included.
  assert.ok(/The record shows Rabbit and Chicken in Cooper\u2019s diet during the trial/.test(text), (text.match(/The record shows[^.]*/) ?? [''])[0])
})

// ── C3 — the oral route ──────────────────────────────────────────────────────

Deno.test('C3 — a chewable preventive is an exposure, and never reads as "skip the dose"', () => {
  const input = wellLoggedTrialInput({
    medicationItems: [
      { id: 'mi-nex', genericName: 'afoxolaner', brandName: 'NexGard', strength: null, route: 'oral', isPrescription: true, form: 'chewable' },
    ],
    doses: [
      { eventId: 'dose-1', occurredAt: at('2026-06-10', '09:00:00'), medicationId: null, medicationItemId: 'mi-nex', adherence: 'given', doseAmount: null, pairedEventId: null },
      // A missed dose carried no flavouring into the pet.
      { eventId: 'dose-2', occurredAt: at('2026-06-17', '09:00:00'), medicationId: null, medicationItemId: 'mi-nex', adherence: 'missed', doseAmount: null, pairedEventId: null },
    ],
  })
  input.events.push(
    { id: 'dose-1', type: 'medication', occurredAt: at('2026-06-10', '09:00:00'), occurredAtConfidence: 'witnessed', occurredAtEarliest: null, occurredAtLatest: null, severity: null, notes: null, loggedAt: at('2026-06-10', '09:00:00'), meal: null },
    { id: 'dose-2', type: 'medication', occurredAt: at('2026-06-17', '09:00:00'), occurredAtConfidence: 'witnessed', occurredAtEarliest: null, occurredAtLatest: null, severity: null, notes: null, loggedAt: at('2026-06-17', '09:00:00'), meal: null },
  )
  const snap = assembleReport(input)
  assert.equal(snap.trial?.oralRoute.length, 1, 'the given chewable only')
  const text = plain(renderReport(snap))
  assert.ok(/1 dose by mouth/.test(text))
  // CUL-2443: §6.8 is kept by saying nothing about the next dose. The old closing line
  // ("Dosing should continue exactly as prescribed") was a treatment instruction, and is gone.
  assert.ok(!/Dosing should continue|as prescribed/.test(text), 'no treatment instruction')
  assert.ok(!/skip|withhold/i.test(text.slice(text.indexOf('dose by mouth'), text.indexOf('dose by mouth') + 400)), '§6.8 — never a reason to skip a dose')
  assert.ok(/1 dose by mouth was a chewable, which carries a flavour \(NexGard\)/.test(text), 'the trigger is named, never "a chewable, or a dose given inside food"')
  assert.ok(!/stop giving/i.test(text))
  // An oral-route exposure also blocks the affirmative sentence: the blind-spot
  // qualifier tells the reader flavoured products aren't visible, so the one that IS
  // visible must not be the one dropped.
  assert.equal(snap.trial?.mayClaimAllMatched, false)
})

Deno.test('C3 — a pill hidden in the PRESCRIBED diet is not 32 exposures', () => {
  // C2's alarm-fatigue failure applied to rung 4: counting the vehicle produced one
  // exposure per day of the trial, on the one food the owner cannot stop feeding.
  const vehicle = meal({ date: '2026-06-10', brand: 'Royal Canin', product: 'Hydrolyzed HP', foodItemId: 'f-hp', proteins: ['soy'], time: '09:00:00' })
  const input = wellLoggedTrialInput({
    medicationItems: [
      { id: 'mi-pill', genericName: 'ciclosporin', brandName: 'Atopica', strength: null, route: 'oral', isPrescription: true, form: 'capsule' },
    ],
  })
  input.events.push(vehicle)
  input.doses = [
    { eventId: 'dose-x', occurredAt: at('2026-06-10', '09:00:00'), medicationId: null, medicationItemId: 'mi-pill', adherence: 'given', doseAmount: null, pairedEventId: vehicle.id },
  ]
  input.events.push({ id: 'dose-x', type: 'medication', occurredAt: at('2026-06-10', '09:00:00'), occurredAtConfidence: 'witnessed', occurredAtEarliest: null, occurredAtLatest: null, severity: null, notes: null, loggedAt: at('2026-06-10', '09:00:00'), meal: null })
  const snap = assembleReport(input)
  assert.equal(snap.trial?.oralRoute.length, 0, 'the vehicle IS the trial diet')
})

// ── CUL-2525 — doses given in food, on page 1 and in appendix B (Nyx's shape) ──

/** Nyx's record, 2026-11-04, by shape: a completed trial, daily pills hidden in the ALLOWED wet
 *  food, one dose logged "in food" with no meal paired, a direct dose, and an off-list chicken
 *  treat carrying a dose AFTER the trial ended. Page 1 said nothing about doses in food. */
function nyxVehicleShape(): ReportInput {
  const input = wellLoggedTrialInput({
    medicationItems: [
      { id: 'mi-pred', genericName: 'prednisolone', brandName: null, strength: null, route: 'oral', isPrescription: true, form: 'tablet' },
      { id: 'mi-cet', genericName: 'cetirizine', brandName: 'Zyrtec', strength: null, route: 'oral', isPrescription: false, form: 'capsule' },
    ],
  })
  input.dietTrials[0].status = 'completed'
  input.dietTrials[0].endedAt = '2026-06-25'
  const dose = (eventId: string, date: string, item: string, extra: Partial<ReportInput['doses'][number]>) => {
    input.events.push({ id: eventId, type: 'medication', occurredAt: at(date, '09:30:00'), occurredAtConfidence: 'witnessed', occurredAtEarliest: null, occurredAtLatest: null, severity: null, notes: null, loggedAt: at(date, '09:30:00'), meal: null })
    input.doses.push({ eventId, occurredAt: at(date, '09:30:00'), medicationId: null, medicationItemId: item, adherence: 'given', doseAmount: null, pairedEventId: null, ...extra })
  }
  input.doses = []
  // Three pills in the trial diet itself (the vehicle IS on the list).
  for (const d of ['2026-06-08', '2026-06-09', '2026-06-10']) {
    const v = meal({ date: d, brand: 'Royal Canin', product: 'Hydrolyzed HP', foodItemId: 'f-hp', proteins: ['soy'], time: '09:30:00' })
    input.events.push(v)
    dose(id('dose'), d, 'mi-pred', { pairedEventId: v.id, howGiven: 'in_food' })
  }
  // In food, no meal paired: the vehicle is unknown, and the closed-world rule counts it.
  dose('dose-unpaired', '2026-06-12', 'mi-cet', { howGiven: 'in_food', adherence: 'partial' })
  // Given directly: not a dose in food at all.
  dose('dose-direct', '2026-06-13', 'mi-cet', { howGiven: 'direct' })
  // An off-list chicken treat carrying a dose after the trial ended: appendix B's window only.
  const treat = meal({ date: '2026-06-28', brand: 'Blue Buffalo', product: 'Chicken Puree', foodItemId: 'f-bb', foodType: 'treat', proteins: ['chicken'], time: '20:00:00' })
  input.events.push(treat)
  dose('dose-treat', '2026-06-28', 'mi-cet', { pairedEventId: treat.id, howGiven: 'in_food' })
  return input
}

Deno.test('CUL-2525 — an unpaired dose logged in food is an oral-route exposure; a pill in the trial diet is stated, not counted', () => {
  const snap = assembleReport(nyxVehicleShape())
  const t = snap.trial!
  assert.deepEqual(t.oralRoute.map((o) => [o.eventId, o.trigger]), [['dose-unpaired', 'food_vehicle']])
  assert.equal(t.oralRouteOnList?.length, 3, 'the three pills in the allowed food')
  assert.ok(t.oralRouteOnList!.every((o) => o.vehicleLabel === 'Royal Canin Hydrolyzed HP'))
  assert.equal(t.mayClaimAllMatched, false, 'an unknown vehicle defeats the affirmative')
})

Deno.test('CUL-2525 — page 1 names the doses given in food, and appendix B quotes the same two counts', () => {
  const text = plain(renderReport(assembleReport(nyxVehicleShape())))
  // Page 1: both halves of the doses given in food during the trial.
  // Cold read: the record holds no food for it, so the page says no food, and dates it.
  assert.ok(/1 dose by mouth was logged as given in food with no food recorded \(Jun 12\) \(Zyrtec\)/.test(text), 'the unpaired dose')
  assert.doesNotMatch(text, /off the allowed list or not identified/, 'no paired off-list vehicle exists in the trial days')
  assert.ok(
    /3 doses by mouth were logged as given inside a food on the allowed list \(Royal Canin Hydrolyzed HP × 3\), from Jun 8 to Jun 10, 2026 \(prednisolone\)/.test(text),
    (text.match(/\d+ doses? by mouth were logged as given inside a food on the allowed list[^.]*/) ?? ['(absent)'])[0],
  )
  assert.ok(/1 dose by mouth during the trial may carry a protein/.test(text), 'the caveat fires on the unknown vehicle')
  // Appendix B: the row's window-wide feedings, then page 1's split over the trial days.
  const row = text.slice(text.indexOf('Food used to give medication'), text.indexOf('Entered as supplements'))
  // Each vehicle dated, so the chicken treat dosed after the trial is placed against its last day.
  assert.match(row, /Royal Canin Hydrolyzed HP × 3 \(from Jun 8 to Jun 10, 2026\); Blue Buffalo Chicken Puree × 1 \(Jun 28, 2026\) \(4 feedings carried a dose\)/)
  assert.match(row, /This row counts the whole report window, from \w+ \d+ to \w+ \d+, 2026; during the trial \(to Jun 25, 2026\), the clinical summary counts 3 doses given inside a food on the allowed list and 1 dose logged as given in food with no food recorded\./)
})

Deno.test('CUL-2525 pass 1 (QUIET) — a pill in an allowed food whose label lists another protein is never reassured about', () => {
  // ADV-7: the trial diet's own label lists chicken. Being on the list keeps the dose out of the
  // count; it never licenses "carries no protein the trial excludes" beside the contamination fact.
  const input = nyxVehicleShape()
  input.dietTrials[0].allowedFoods = [{ ...TRIAL_FOOD, proteins: ['soy', 'chicken'], ingredientsNotes: 'Hydrolysed soy protein, chicken fat, rice' }]
  const snap = assembleReport(input)
  assert.ok(snap.trial!.contamination.some((c) => c.food.label === 'Royal Canin Hydrolyzed HP'), 'precondition: the vehicle is a contamination fact')
  const text = plain(renderReport(snap))
  assert.doesNotMatch(text, /carries no protein/)
  assert.match(text, /Being on the list, they are not counted as exposures\. Royal Canin Hydrolyzed HP is named above as listing a protein beyond the trial’s, so the doses given in it went in with that protein\./)
})

Deno.test('CUL-2525 pass 1 — a clean allowed vehicle states the rule and nothing about protein', () => {
  const text = plain(renderReport(assembleReport(nyxVehicleShape())))
  assert.match(text, /\(prednisolone\)\. Being on the list, they are not counted as exposures\./)
  assert.doesNotMatch(text, /carries no protein|named above as listing a protein beyond/)
})

Deno.test('CUL-2525 cold read (QUIET) — a pill in an allowed food whose panel was never captured says so beside the count', () => {
  // Nyx: both vehicles were foods with no captured ingredient panel, and "on the list" read as "clean".
  const input = nyxVehicleShape()
  input.dietTrials[0].allowedFoods = [{ ...TRIAL_FOOD, ingredientsNotes: null, extractionConfidence: null }]
  const snap = assembleReport(input)
  assert.equal(snap.trial!.permittedFoods[0].panelComplete, false, 'precondition: the vehicle panel is unread')
  const text = plain(renderReport(snap))
  assert.match(text, /not counted as exposures\. The ingredient panel of Royal Canin Hydrolyzed HP was never captured, so this record cannot say what else the doses given in it went in with\./)
})

Deno.test('CUL-2525 — mutation: a pill in the trial diet with no dose in food leaves both lines silent', () => {
  const input = nyxVehicleShape()
  input.doses = input.doses.filter((d) => d.eventId === 'dose-direct')
  const text = plain(renderReport(assembleReport(input)))
  assert.ok(!/by mouth were logged as given inside a food|page 1 counts/.test(text))
})

// ── §5.4 — identity is brand+product, not the UUID ───────────────────────────

Deno.test('§5.4 — a re-photographed bag of the trial diet does not flag off-diet', () => {
  // Re-photographing mints a NEW food_items row, the picker's MAX(photo_path)
  // tie-break starts projecting it, and under UUID matching every remaining meal of
  // the PRESCRIBED diet flags off-diet on a 100%-compliant owner.
  const input = wellLoggedTrialInput()
  for (const d of ['2026-06-25', '2026-06-26', '2026-06-27']) {
    input.events.push(meal({ date: d, brand: 'royal canin', product: 'hydrolyzed hp', foodItemId: 'f-hp-dup', proteins: ['soy'], time: '19:00:00' }))
  }
  const snap = assembleReport(input)
  assert.equal(snap.trial?.exposures.offDiet, 0)
})

// ── B-423 — the rung-2 floor ─────────────────────────────────────────────────

Deno.test('B-423 — a trial started today does not collapse the report to a one-day window', () => {
  const input = baseInput({
    dietTrials: [
      { id: 't', foodItemId: null, startedAt: '2026-07-02', targetDurationDays: 56, status: 'active', completedAt: null, endedAt: null, vetName: null, foodLabel: 'HP', allowedFoods: [TRIAL_FOOD] },
    ],
  })
  const scope = resolveScope(input)
  assert.equal(scope.basis, 'diet_trial')
  assert.equal(scope.windowDays, 28, 'floored, extending BACKWARDS for baseline')
  assert.equal(scope.trialStartDate, '2026-07-02')
  // The floor never widens what counts AS the trial: §5.1's overlap range still
  // opens at max(scope start, trial start).
  const snap = assembleReport(input)
  assert.equal(snap.trial?.rangeStartDate, '2026-07-02')
})

Deno.test('R5 (B-538) — a trial that ended two months ago STILL anchors the window (the recheck-slip case)', () => {
  // This test used to assert the opposite, under a 14-day grace. R5 overturned
  // it: appointments book three-plus weeks out, and the trial ended 67 days ago
  // is exactly the one the owner is sitting in the recheck to discuss. Within
  // 90 days of the end, the full trial report must still generate.
  const input = baseInput({
    dietTrials: [
      { id: 't', foodItemId: null, startedAt: '2026-03-01', targetDurationDays: 56, status: 'completed', completedAt: '2026-04-26', endedAt: '2026-04-26', vetName: null, foodLabel: 'HP' },
    ],
  })
  assert.equal(resolveScope(input).basis, 'diet_trial')
  assert.equal(selectReportTrial(input.dietTrials, resolveScope(input), TZ)?.id, 't', 'and it describes the report — the pair still agrees')
})

Deno.test('R5 (B-538) — past the 90-day grace an ended trial is history again', () => {
  // Ended 2026-03-20, NOW is 2026-07-02 → 104 days. Beyond the recheck horizon
  // the honest frame is symptom monitoring, and the pair drops it TOGETHER —
  // anchoring on a trial the block refuses to render is the round-1 divergence.
  const input = baseInput({
    dietTrials: [
      { id: 't', foodItemId: null, startedAt: '2026-01-24', targetDurationDays: 56, status: 'completed', completedAt: '2026-03-20', endedAt: '2026-03-20', vetName: null, foodLabel: 'HP' },
    ],
  })
  assert.equal(resolveScope(input).basis, 'fallback_90d')
  assert.equal(selectReportTrial(input.dietTrials, resolveScope(input), TZ), null, 'and it does not describe the report')
})

Deno.test('R5 (B-538) — the report grace is 90, sized to the fallback window', () => {
  // A drift here is a product decision (R5, PM 2026-07-27), not a tidy-up. The
  // card's counterpart (`ENDED_TRIAL_GRACE_DAYS`, lib/dietTrialFacts.ts) is 30
  // and DELIBERATELY different — its own test pins that side of the asymmetry.
  assert.equal(TRIAL_ANCHOR_GRACE_DAYS, 90)
  assert.equal(TRIAL_ANCHOR_GRACE_DAYS, FALLBACK_DAYS)
})

// ── C5 — the symptom trend against logging density ───────────────────────────

Deno.test('C5 — a falling symptom count over falling logging is disclosed, not corrected', () => {
  // A-1 was rejected and its finding was NOT discharged: an owner-logged stream
  // decays with attention, so a symptom drop is biased toward apparent improvement.
  // The remedy is disclosure — rendering the two series together — not an
  // owner-scored severity instrument the app has refused on every event type.
  const input = wellLoggedTrialInput({ events: [] })
  for (const d of days('2026-06-01', '2026-06-16')) input.events.push(meal({ date: d, brand: 'Royal Canin', product: 'Hydrolyzed HP', foodItemId: 'f-hp', proteins: ['soy'] }))
  for (const d of days('2026-06-01', '2026-06-10')) input.events.push(symptom(d))
  // …and then the owner stops logging.
  const snap = assembleReport(input)
  const d = snap.trial!.loggingDensity!
  // Meals held across both halves; the discretionary stream fell away.
  // This fixture is the owner who stopped logging ALTOGETHER — meals 16/16 -> 0/16 and
  // symptoms 10/16 -> 0/16. It is the one case where the deleted "Logging fell" verdict
  // was TRUE, so it is the right place to assert what replaced it: the two series carry
  // the finding on their own, and a vet reading "16 of 16, then 0 of 16" reaches it
  // without the report drawing the inference. Removing the inference is what stops the
  // same sentence firing falsely on a record with meals logged every day of both halves
  // and a real symptom fall.
  assert.equal(d.meals.firstHalf.daysLogged, 16)
  assert.equal(d.meals.lastHalf.daysLogged, 0)
  const text = plain(renderReport(snap))
  // BOTH series render, each labelled for what it counts.
  assert.ok(/Days a meal was logged: 16 of 16 in the first half of .+?, 0 of 16 in the second/.test(text))
  // B-600 — AND THE HALVES ARE THE RANGE'S. This clause said "the trial's first half"
  // over halves split at the RANGE midpoint, which on a since-visit window is a
  // different span entirely (a dog logged twice daily for six weeks read "0 of 15 in
  // the trial's first half"). The dates it names now are the ones it counted over.
  assert.ok(!/in the trial\u2019s first half/.test(text))
  // AND NEITHER VERDICT. This test previously asserted "Logging fell over the trial" —
  // i.e. it encoded the defect cold-read round 4 rejected. On this very fixture that
  // sentence would tell a vet the symptom fall cannot be trusted, when meals were logged
  // every single day of both halves and it is the SYMPTOMS that fell. The report shows
  // the two series and adjudicates neither.
  assert.ok(!/Logging fell over the trial/.test(text))
  assert.ok(!/Logging held up across the trial/.test(text))
  assert.ok(!/is not explained by a change in how often anything was logged/.test(text))
  assert.ok(/does not judge whether a change in one explains a change in the other/.test(text))
})

// ── §7.2 — the interpretability statement ────────────────────────────────────

Deno.test('§7.2 — the statement is about the RECORD, and its three tiers are reachable', () => {
  const supports = assembleReport(wellLoggedTrialInput())
  assert.equal(supports.trial?.interpretability, 'supports')
  assert.ok(
    /This record covers 32 of 32 days of the trial window and supports interpreting it/.test(
      plain(renderReport(supports)),
    ),
  )

  const sparse = wellLoggedTrialInput()
  // Keep the head (so the range is not clipped by the first log) and then thin out.
  sparse.events = sparse.events.filter((_, n) => n === 0 || n % 6 === 0)
  const s = assembleReport(sparse)
  assert.equal(s.trial?.interpretability, 'does_not_support')
  assert.equal(s.trial?.belowCoverageFloor, true)
  const text = plain(renderReport(s))
  assert.ok(/does not support interpreting this trial either way/.test(text))
  // TWO-SIDED (§5.2): below the floor Culprit may neither claim a clean trial NOR
  // raise an absence-based alarm.
  assert.ok(!/all \d+ matched/.test(text))
  assert.ok(!/concern/i.test(text.slice(text.indexOf('Interpreting this record'))))
})

Deno.test('CUL-2809 — end to end: a sparse trial with a logged off-diet feeding never says "either way" in the box', () => {
  const input = wellLoggedTrialInput()
  input.events = input.events.filter((_, n) => n === 0 || n % 6 === 0)
  // On a day already logged, so the coverage is the sparse record's own.
  input.events.push(
    meal({
      date: '2026-06-01',
      brand: 'Purina',
      product: 'Pro Plan Chicken',
      foodItemId: 'f-ppc',
      foodType: 'meal',
      proteins: ['chicken', 'rice'],
      ingredientsNotes: 'Chicken, rice, corn gluten meal',
      time: '18:00:00',
    }),
  )
  const s = assembleReport(input)
  assert.equal(s.trial?.belowCoverageFloor, true)
  assert.equal(s.trial?.exposures.offDiet, 1)
  const text = plain(renderReport(s))
  const box = text.slice(text.indexOf('Interpreting this record'))
  assert.ok(/The trial diet was not fed exclusively: 1 feeding/.test(box), box.slice(0, 900))
  assert.ok(/does not support reading the elimination as clean/.test(box), box.slice(0, 900))
  assert.ok(/Sparse logging leaves the unlogged days unknown; it does not make the logged off-diet feedings uncertain\./.test(box))
  const boxOnly = box.slice(0, box.indexOf('Sparse logging') + 120)
  assert.ok(!/either way|either direction/i.test(boxOnly), boxOnly)
})

Deno.test('§7.2 — under MIN_INTERPRETABLE_DAYS the answer is silence, not an empty card', () => {
  // A ratio over three days is noise in both directions: on day 3 one missed
  // breakfast reads as 33% coverage.
  const input = baseInput({
    events: days('2026-06-30', '2026-07-02').map((d) => meal({ date: d, brand: 'Royal Canin', product: 'Hydrolyzed HP', foodItemId: 'f-hp', proteins: ['soy'] })),
    dietTrials: [
      { id: 't', foodItemId: 'f-hp', startedAt: '2026-06-30', targetDurationDays: 56, status: 'active', completedAt: null, endedAt: null, vetName: null, foodLabel: 'HP', allowedFoods: [{ ...TRIAL_FOOD, allowedFrom: '2026-06-30' }] },
    ],
  })
  const snap = assembleReport(input)
  assert.equal(snap.trial?.interpretability, 'not_yet')
  assert.equal(snap.trial?.interpretabilityStatement, null)
  assert.ok(!/Interpreting this record/.test(plain(renderReport(snap))))
})

// ── isWithinChallengeWindow — timing, never attribution ──────────────────────

Deno.test('the challenge-window marker is forward-only, species-keyed, and never same-day', () => {
  const input = wellLoggedTrialInput()
  input.events.push(meal({ date: '2026-06-10', brand: 'Zuke', product: 'Mini Naturals', foodItemId: 'f-z', foodType: 'treat', proteins: ['chicken'], ingredientsNotes: 'Chicken, rice', time: '08:00:00' }))
  input.events.push(symptom('2026-06-10')) // SAME DAY — deliberately excluded
  let snap = assembleReport(input)
  assert.equal(snap.trial?.exposures.items[0].symptomInChallengeWindow, false, 'same-day admits the nearest-preceding-meal bug through the back door')

  input.events.push(symptom('2026-06-16')) // +6 days — inside the dog's 14
  snap = assembleReport(input)
  assert.equal(snap.trial?.exposures.items[0].symptomInChallengeWindow, true)
  assert.equal(snap.trial?.challengeWindowDays, 14)
  const text = plain(renderReport(snap))
  // CUL-2443: the window was measured on skin signs; the marker counts any symptom.
  assert.ok(/the published time-to-flare window for skin signs in dogs \(Olivry &(amp;)? Mueller\); this marker counts any logged symptom/.test(text))
  assert.ok(/Timing only\./.test(text))
  assert.ok(/not an attribution/.test(text))
  // CUL-1978 cold read 2 — its same-day exclusion is the MARKER's rule, not page 1's test,
  // which now names associations over a 12–24 h window.
  assert.ok(/not the association test in the clinical summary: .*this marker deliberately excludes same-day pairs/.test(text), text.slice(text.indexOf('Timing only'), text.indexOf('Timing only') + 300))
})

Deno.test('the challenge window is 7 days for a cat, 14 for a dog (Olivry & Mueller)', () => {
  const dog = buildTrialBlock({
    trial: { id: 't', startedAt: '2026-06-01', targetDurationDays: 56, status: 'active', completedAt: null, vetName: null, allowedFoods: [TRIAL_FOOD] },
    species: 'dog',
    meals: [{ id: 'm1', occurredAt: at('2026-06-02'), meal: { foodItemId: 'f-hp', intakeRating: null, foodType: 'meal', brand: 'Royal Canin', productName: 'Hydrolyzed HP', proteins: ['soy'] } }],
    eventsById: new Map(),
    doses: [],
    medicationItems: [],
    medications: [],
    arrangements: [],
    mealLoggedDayIndices: [],
    symptomDayIndices: [],
    scope: { startDate: '2026-06-01', endDate: '2026-07-02', endDayNum: 20637 },
    nowMs: Date.parse(NOW),
    timeZone: TZ,
  })
  assert.equal(dog?.challengeWindowDays, 14)
})

// ── The allowed set with provenance + effective dates ────────────────────────

Deno.test('§7 — the allowed set renders with effective dates and a line when it changed mid-trial', () => {
  const input = wellLoggedTrialInput()
  input.dietTrials[0].allowedFoods = [
    TRIAL_FOOD,
    { ...PERMITTED_TREAT, allowedFrom: '2026-06-14' },
  ]
  input.events.push(meal({ date: '2026-06-20', brand: 'Royal Canin', product: 'Hydrolyzed Treats', foodItemId: 'f-chew', foodType: 'treat', proteins: ['soy'], time: '17:00:00' }))
  const snap = assembleReport(input)
  assert.equal(snap.trial?.allowedSetChangedAfterStart, true)
  const text = plain(renderReport(snap))
  assert.ok(/from Jun 14/.test(text))
  assert.ok(/The allowed list changed after the trial started/.test(text))
  assert.ok(/scored against the list in force on the day/.test(text))

  // Membership is DATED: the same treat fed BEFORE it was permitted is an exposure.
  input.events.push(meal({ date: '2026-06-05', brand: 'Royal Canin', product: 'Hydrolyzed Treats', foodItemId: 'f-chew', foodType: 'treat', proteins: ['soy'], time: '17:00:00' }))
  const snap2 = assembleReport(input)
  assert.equal(snap2.trial?.exposures.offDiet, 1, 'permitting a food on day 14 does not rewrite day 5')
})

// ── §10 S3 — the back-dated trial ────────────────────────────────────────────

Deno.test('§10 S3 — days before the first log are UNTRACKED, not scored as failure', () => {
  // The normal vet-directed setup: the owner is handed the diet at the clinic,
  // back-dates the trial to the day the vet started it, and begins logging when they
  // get home. Denominating from `started_at` reads "1 of 15" to the vet.
  const input = wellLoggedTrialInput({
    events: days('2026-06-15', '2026-07-02').map((d) => meal({ date: d, brand: 'Royal Canin', product: 'Hydrolyzed HP', foodItemId: 'f-hp', proteins: ['soy'] })),
  })
  const snap = assembleReport(input)
  assert.equal(snap.trial?.untrackedDaysBeforeFirstLog, 14)
  assert.equal(snap.trial?.coverage?.daysElapsed, 18, 'the denominator opens at the first log')
  assert.equal(snap.trial?.coverage?.daysLogged, 18)
  assert.ok(
    /The first 14 days of the trial predate any logging and are reported as untracked, not as missed/.test(
      plain(renderReport(snap)),
    ),
  )
})

// ── The allowed set never hydrated ───────────────────────────────────────────

Deno.test('no allowed set ⇒ SILENCE about adherence, never "0 matched, 32 did not"', () => {
  // With an empty set every feeding falls to rung 3, so 32 feedings of the
  // PRESCRIBED diet would render as a catastrophic adherence failure off a cold
  // cache. The report is the surface where getting this wrong is most expensive.
  const input = wellLoggedTrialInput()
  input.dietTrials[0].allowedFoods = []
  const snap = assembleReport(input)
  assert.equal(snap.trial?.allowedSetUnavailable, true)
  const text = plain(renderReport(snap))
  assert.ok(/No allowed-food list is recorded for this trial/.test(text))
  assert.ok(!/0 matched/.test(text))
  assert.ok(!/32 did not/.test(text))
  // Coverage survives: it is a statement about the RECORD and needs no allowed set.
  assert.ok(/Meals logged on 32 of 32 days/.test(text))
})

// ── B-422 round 3 — `range` is COVERAGE; evidence bounds read `exposureRange` ──
//
// Round 2 converted the itemisation loop and left five other consumers reading
// `range*` as an evidence bound. Round 3 executed all five. The rule, pinned:
// a field is an EVIDENCE bound if losing a row changes what the report SAYS.

Deno.test('B-422 — the safety band dates the refusals it counted, not the coverage window', () => {
  // Executed round 3: the band said "352 of 352 ... across 176 days. Dates
  // covered: Jan 1 - Apr 8" — 176 days inside a 98-day window — and reported the
  // most recent refusal 79 days early, on the feline hepatic-lipidosis lane, in
  // the one zone the report teaches a vet to scan.
  const input = wellLoggedTrialInput({ events: [] })
  input.dietTrials[0].targetDurationDays = 28
  for (const d of days('2026-06-01', '2026-07-02')) {
    input.events.push(meal({ date: d, brand: 'Royal Canin', product: 'Hydrolyzed HP', foodItemId: 'f-hp', proteins: ['soy'], intakeRating: 'refused' }))
  }
  const snap = assembleReport(input)
  const flag = snap.safetyFlags.find((f) => f.kind === 'trial_diet_refusal')
  assert.ok(flag, 'the refusal band fires')
  // The dates must contain every day the count was taken over.
  assert.ok(flag!.evidenceStartDate <= '2026-06-01', 'band start covers the first refusal')
  assert.ok(flag!.evidenceEndDate >= '2026-07-02', `band end ${flag!.evidenceEndDate} predates the last refusal`)
  assert.equal(flag!.evidenceStartDate, snap.trial!.evidenceStartDate)
  assert.equal(flag!.evidenceEndDate, snap.trial!.evidenceEndDate)
})

Deno.test('B-422 — the evidence span contains the coverage range at both ends', () => {
  // The structural invariant behind all five: coverage is clipped INSIDE evidence,
  // never outside it. A consumer reading the wrong one can then only ever be
  // narrower, which is what made every round-3 break a deletion.
  const input = wellLoggedTrialInput({ events: [] })
  input.dietTrials[0].targetDurationDays = 14
  for (const d of days('2026-06-01', '2026-07-02')) {
    input.events.push(meal({ date: d, brand: 'Royal Canin', product: 'Hydrolyzed HP', foodItemId: 'f-hp', proteins: ['soy'] }))
  }
  const t = assembleReport(input).trial!
  assert.ok(t.evidenceStartDate <= t.rangeStartDate, 'evidence opens no later than coverage')
  assert.ok(t.evidenceEndDate >= t.rangeEndDate, 'evidence closes no earlier than coverage')
})

Deno.test('B-422 — post-target logging is not counted as trial coverage', () => {
  // Round 3, the reassuring direction: a 14-day trial logged on only its first 3
  // days, then daily for weeks. The old `max(targetEnd, lastMealDay)` anchor read
  // one meal as proof the trial ran that long, so the record claim came back.
  const input = wellLoggedTrialInput({ events: [] })
  input.dietTrials[0].targetDurationDays = 14
  input.dietTrials[0].startedAt = '2026-06-01'
  for (const d of days('2026-06-01', '2026-06-03')) {
    input.events.push(meal({ date: d, brand: 'Royal Canin', product: 'Hydrolyzed HP', foodItemId: 'f-hp', proteins: ['soy'] }))
  }
  for (const d of days('2026-06-20', '2026-07-02')) {
    input.events.push(meal({ date: d, brand: 'Royal Canin', product: 'Hydrolyzed HP', foodItemId: 'f-hp', proteins: ['soy'] }))
  }
  const t = assembleReport(input).trial!
  assert.equal(t.coverage!.daysElapsed, 14, 'the denominator is the prescribed window')
  assert.equal(t.coverage!.daysLogged, 3)
  assert.equal(t.interpretability, 'does_not_support')
})

Deno.test('B-422 round 4 — a logging blackout after a complete window is DISCLOSED, not hidden', () => {
  // The round-4 counterexample: 56-day trial, every prescribed day logged and
  // finished, nobody tapped Complete, then 145 days of silence. Two things must
  // BOTH hold, and the tension between them is the design:
  //
  //   • coverage stays 56/56 — denominating over the calendar (main's 56/201,
  //     "too sparse to read as a clean elimination") punishes a perfectly-run
  //     trial for never being closed, which is the original B-422 harm;
  //   • the blackout is VISIBLE — the C5 density line, which spans the EVIDENCE
  //     window, shows logging collapsing to zero, so the vet reading "supports
  //     interpreting it" sees in the same block that nothing has been logged
  //     since the window closed.
  //
  // "Complete over the window" and "silent since the window" are two facts; the
  // report states both rather than letting either erase the other.
  const input = wellLoggedTrialInput({ events: [], now: '2026-11-15T12:00:00Z' })
  for (const d of days('2026-06-01', '2026-07-26')) {
    input.events.push(meal({ date: d, brand: 'Royal Canin', product: 'Hydrolyzed HP', foodItemId: 'f-hp', proteins: ['soy'], intakeRating: 'all' }))
  }
  const snap = assembleReport(input)
  const t = snap.trial!
  assert.equal(t.coverage!.daysLogged, 56)
  assert.equal(t.coverage!.daysElapsed, 56)
  assert.equal(t.interpretability, 'supports')
  // The density halves span the evidence window (Jun 1 – Nov 15), so the back
  // half is (near-)zero — the blackout, on the page, next to the verdict.
  const d = t.loggingDensity!.meals
  assert.ok(d.firstHalf.days + d.lastHalf.days > 150, 'density spans the evidence window, not the clipped one')
  assert.equal(d.lastHalf.daysLogged, 0, 'the blackout is visible in the back half')
  // And the day counter carries the overrun in the same block.
  assert.ok(t.dayCounter > 160)
  assert.ok(t.daysPastTarget > 100)
})

// ── B-422 — the report's trial SELECTION deliberately stays on `status` ──────
//
// A first cut ranked these on `isTrialRunning`, so an un-ended trial aged out at
// its effective end. The adversarial pass showed what that gates: the trial block
// carries `trial_diet_refusal`, so dropping the block drops the SAFETY FLAG — on
// the canonical case, a cat refusing every one of ~336 logged bowls of the
// prescribed diet and still refusing today. Her owner's card fired; the vet's
// report went silent. B-494's ruling forbids exactly that. Gate the ANCHOR, never
// gate the DISCLOSURE.

Deno.test('B-422 — a stale-active trial still describes the report, so its refusal flag survives', () => {
  const scope = { startDayNum: 20620, endDayNum: 20657 }
  // Effective end long past (28d target from 2025-01-01), never ended. It stays
  // the report's subject: an owner still logging refusals daily is the strongest
  // evidence the trial has NOT stopped, and the record outranks the inference.
  const stale = { id: 'stale', startedAt: '2025-01-01', targetDurationDays: 28, status: 'active', completedAt: null, endedAt: null, vetName: null }
  assert.equal(selectReportTrial([stale], scope, TZ)?.id, 'stale')
  // An ACTIVE trial still outranks an ended one, whatever their dates — the pair
  // must rank identically to `resolveScope`, which is the one round-1 finding that
  // survived every revision of this PR.
  const ended = { id: 'ended', startedAt: '2026-06-20', targetDurationDays: 28, status: 'completed', completedAt: '2026-07-17', endedAt: '2026-07-17', vetName: null }
  assert.equal(selectReportTrial([stale, ended], scope, TZ)?.id, 'stale')
})

Deno.test("B-422 — the report's trial block survives ACVIM's 12-week GI course", () => {
  // P-1's dog·gut default is 28 days; ACVIM 2026 says continue >=12 weeks (day 84)
  // before transitioning away. The block must be present throughout, so the
  // report's own FIRST question — "is this diet trial working?" — is answerable
  // mid-intervention, on the exact population the wedge exists for.
  const gi = { id: 'gi', startedAt: '2026-05-01', targetDurationDays: 28, status: 'active', completedAt: null, endedAt: null, vetName: null }
  const windowEndingOn = (dayNum: number) => ({ startDayNum: dayNum - 89, endDayNum: dayNum })
  assert.equal(selectReportTrial([gi], windowEndingOn(20657), TZ)?.id, 'gi', 'day 84 — mid-course')
  assert.equal(selectReportTrial([gi], windowEndingOn(20671), TZ)?.id, 'gi', 'day 98')
})

Deno.test('selectReportTrial prefers the ACTIVE trial over an ended one', () => {
  const scope = { startDayNum: 20600, endDayNum: 20637 }
  const trials = [
    { id: 'ended', startedAt: '2026-06-01', targetDurationDays: 28, status: 'completed', completedAt: '2026-06-28', endedAt: '2026-06-28', vetName: null },
    { id: 'active', startedAt: '2026-06-29', targetDurationDays: 56, status: 'active', completedAt: null, endedAt: null, vetName: null },
  ]
  assert.equal(selectReportTrial(trials, scope, TZ)?.id, 'active')
  assert.equal(selectReportTrial([trials[0]], scope, TZ)?.id, 'ended')
})

// ── §7.2 — coverage ALONE cannot license "supports interpreting it" ──────────

Deno.test('§7.2 — a refused trial does not read as interpretable just because it was well logged', () => {
  // FOUND BY THE COLD-READ ARTIFACT, and it is the sharpest failure in this PR's
  // first draft: a cat whose owner dutifully put the bowl down twice a day for
  // nineteen days and logged every refusal scores 19-of-19 coverage, so a
  // coverage-only §7.2 sentence said "supports interpreting it" over a trial in
  // which no elimination ever happened. A vet skimming that concludes the diet was
  // adequately documented and the result can be read.
  // Refusals run to the WINDOW END, deliberately. PR 5 shipped a 14-day recency
  // bound (`REFUSAL_WINDOW_DAYS`) so a wobble during the transition week cannot latch
  // the fact for the remaining fifty days — measured on a cat that then ate every meal
  // for forty-eight of them. A fixture whose refusals stop a fortnight before "now"
  // therefore correctly reports NO refusal, and is the wrong fixture for this test.
  const input = wellLoggedTrialInput({ events: [] })
  for (const d of days('2026-06-01', '2026-07-02')) {
    input.events.push(meal({ date: d, brand: 'Royal Canin', product: 'Hydrolyzed HP', foodItemId: 'f-hp', proteins: ['soy'], intakeRating: 'refused' }))
    input.events.push(meal({ date: d, time: '18:00:00', brand: 'Royal Canin', product: 'Hydrolyzed HP', foodItemId: 'f-hp', proteins: ['soy'], intakeRating: 'refused' }))
  }
  const snap = assembleReport(input)
  assert.equal(snap.trial?.coverage?.daysLogged, 32, 'coverage is high — the owner kept the record')
  assert.ok(snap.trial?.trialDietRefusal, 'and the diet went uneaten')
  const text = plain(renderReport(snap))
  assert.ok(/documents a refusal rather than an elimination/.test(text))
  assert.ok(/not whether the diet was fed exclusively/.test(text))
})

Deno.test('§7.2 — an off-list free-fed bowl defeats interpretability at ANY coverage', () => {
  // §7.2's inputs are coverage + exposures + any UNCONTROLLED-ACCESS flag. A bowl of
  // something off the list, continuously available, means exclusive feeding never
  // happened — and it emits no meal events, so no count above it can see it.
  const input = wellLoggedTrialInput({
    feedingArrangements: [
      { id: 'a', foodItemId: 'f-old', method: 'free_choice', activeFrom: null, activeUntil: null, isShared: false, primaryProtein: 'chicken', proteins: ['chicken'], foodLabel: 'Purina ONE' },
    ],
  })
  const text = plain(renderReport(assembleReport(input)))
  assert.ok(/exclusive feeding cannot be established from this record at any coverage/.test(text))
})

Deno.test('the exposure tile renders a real em dash, not an HTML entity', () => {
  // `tile()` escapes its value, so an entity passed in as the value renders literally
  // as "&mdash;" on a clinical page. Caught in the cold-read artifact.
  const input = wellLoggedTrialInput()
  input.dietTrials[0].allowedFoods = []
  const html = renderReport(assembleReport(input))
  assert.ok(!html.includes('&amp;mdash;'))
  // B-531 — the trial is still on the page with a dark permit set, so the appendix names
  // what it actually lists; the tile's own "Off-diet exposures / no allowed list recorded"
  // label is unchanged, because THAT one is the honest disclosure of the missing check.
  // Asserted against the tile's own markup rather than against a nearby em dash borrowed
  // from the appendix title, which is what the previous assertion was actually reading.
  assert.ok(html.includes('<div class="v num">—</div>'), 'the tile value is a real em dash')
  assert.ok(plain(html).includes('Off-diet exposuresno allowed list recorded for this trial'))
  assert.ok(plain(html).includes('Appendix C — Treats & table food during the trial'))
})

Deno.test('§12 — the protein-over-time caption matches the set it bins', () => {
  const trial = plain(renderReport(assembleReport((() => {
    const i = wellLoggedTrialInput()
    i.events.push(meal({ date: '2026-06-12', brand: 'Purina', product: 'Pro Plan', foodItemId: 'f-pp', foodType: 'meal', proteins: ['chicken'], ingredientsNotes: 'Chicken, rice' }))
    return i
  })())))
  // The chart bins a set that INCLUDES a rival kibble fed as a meal and EXCLUDES the
  // vet-permitted treat, so "(treats + human food)" named the wrong set both ways.
  assert.ok(/feedings not matched to the trial diet or the allowed list\) over/.test(trial))
  assert.ok(!/\(treats \+ human food\) over/.test(trial))
})

// ── The second cold read's findings ──────────────────────────────────────────

Deno.test('a FALL in symptom counts over a sparsely-logged later window is caveated', () => {
  // R2-6 caveated a RISE over an unlogged EARLY window (artefactual worsening). The
  // mirror is the dangerous one: a FALL over an unlogged LATE window is an artefactual
  // IMPROVEMENT, which is the direction that ends a trial early and sends a sick animal
  // home. The cold-read artifact produced it — a cat's vomiting read "4 → 1" where the
  // last 18 days held 5 logged days, because logging stopped when the trial did.
  const input = wellLoggedTrialInput({ events: [] })
  for (const d of days('2026-06-01', '2026-06-14')) {
    input.events.push(meal({ date: d, brand: 'Royal Canin', product: 'Hydrolyzed HP', foodItemId: 'f-hp', proteins: ['soy'] }))
  }
  for (const d of ['2026-06-03', '2026-06-06', '2026-06-09', '2026-06-12']) input.events.push(symptom(d, 'vomit'))
  input.events.push(symptom('2026-06-15', 'vomit'))
  const text = plain(renderReport(assembleReport(input)))
  assert.ok(/later window sparsely logged/.test(text))
  // HR-7 (CUL-676): the §3.5 trend counts minute-deduped ENTRIES, so its caveat says
  // "entries". "Episodes" is reserved for the 3-hour-chained count the chronicity flag
  // prints one page away — the two never share a bare word.
  assert.ok(/a fall here may be less logging, not fewer entries/.test(text))
})

Deno.test('the challenge-window marker discloses its own base rate', () => {
  // A dagger firing on 3 of 4 rows, in a dog itching on 16 of 46 days, carries no
  // information while LOOKING like an implication with a literature citation behind it.
  // Density disclosed can be discounted; density hidden cannot.
  const input = wellLoggedTrialInput()
  input.events.push(meal({ date: '2026-06-10', brand: 'Zuke', product: 'Mini Naturals', foodItemId: 'f-z', foodType: 'treat', proteins: ['chicken'], ingredientsNotes: 'Chicken, rice' }))
  for (const d of days('2026-06-11', '2026-06-20')) input.events.push(symptom(d))
  const text = plain(renderReport(assembleReport(input)))
  // ROUND 6: the disclosed figure must be the MARKER'S OWN fire rate, not the
  // symptom-day rate. The dagger fires when a symptom falls in the days AFTER a
  // feeding, so what discloses its power is the share of days on which any feeding
  // would have earned it. On the dog artifact those differ by more than half (37% vs
  // 83%), and the smaller number made "3 of 4 rows" read as a selective finding.
  assert.ok(/It marks 1 of 1 row here/.test(text))
  assert.ok(/% of days would have earned it/.test(text))
  assert.ok(!/against symptoms logged on \d+ of \d+ days in the window/.test(text))
  assert.ok(/The denser the symptom record, the less this marker means/.test(text))
})

Deno.test('the legend never certifies the absence of a safety flag or an intake flag', () => {
  // Both claims were lifted by the cold read off a report for a cat refusing nearly
  // every bowl: "None were present in this window" (one sentence that makes the
  // all-clear claim and then denies making it) and "none was raised in this window"
  // (which told the reader the app had examined intake and found nothing).
  // The intake entry only reaches its no-flag branch when rated meals exist, so the
  // fixture rates them — that is the state the cold-read artifact was in.
  const input = wellLoggedTrialInput({ events: [] })
  for (const d of days('2026-06-01', '2026-07-02')) {
    input.events.push(meal({ date: d, brand: 'Royal Canin', product: 'Hydrolyzed HP', foodItemId: 'f-hp', proteins: ['soy'], intakeRating: 'all' }))
  }
  const text = plain(renderReport(assembleReport(input)))
  assert.ok(!/None were present in this window/.test(text))
  assert.ok(!/none was raised in this window/.test(text))
  assert.ok(/it means no detector fired, which is not the same as nothing being wrong/.test(text))
  assert.ok(/its absence means no flag fired, not that intake was normal/.test(text))
})

// ── Round 2 of the cold read ─────────────────────────────────────────────────

Deno.test('a PERMITTED extra\u2019s contamination never renders in the TRIAL FOOD\u2019s voice', () => {
  // THE REGRESSION THE COLD READ RANKED ABOVE EVERY FINDING IT REPLACED. The first fix
  // unioned permitted extras into the trial food's breach set, so page 1 said "The trial
  // food's own label also lists Chicken" about a clean hydrolysed diet while appendix B
  // said "Soy · nothing else on the label" on the same document. That misdirects a
  // CONFIDENT action — discard the prescription diet, blame the manufacturer — where the
  // record says drop the dental chew and continue the diet.
  const input = wellLoggedTrialInput()
  input.dietTrials[0].allowedFoods = [
    TRIAL_FOOD,
    { ...PERMITTED_TREAT, foodItemId: 'f-ds', foodLabel: 'Pedigree Dentastix', brand: 'Pedigree', productName: 'Dentastix', primaryProtein: 'cereal', proteins: ['cereal', 'chicken'], ingredientsNotes: 'Cereals, chicken by-product meal, minerals' },
  ]
  const text = plain(renderReport(assembleReport(input)))
  assert.ok(!/The trial food\u2019s own label also lists Chicken/.test(text), 'the trial diet is clean and must not be accused')
  // CUL-2513: measured against the (soy) trial, in its own voice; the fixture designates cereal as its primary.
  assert.ok(/Pedigree Dentastix, on the allowed list, lists Cereal and Chicken, which the trial diet does not/.test(text), (text.match(/Pedigree Dentastix, on the allowed list[^(]*/) ?? [''])[0])
  // The headline names the PROTEIN and the PET, never the food, so promoting it there
  // cannot mis-attribute the source.
  assert.ok(/The record shows Cereal and Chicken in Cooper\u2019s diet during the trial/.test(text), (text.match(/The record shows[^.]*/) ?? [''])[0])
})

Deno.test('§7.2 carries the medication confound, not only the exposure caveat', () => {
  // §7: "a steroid course and a successful elimination produce the identical improving
  // curve." The overlap renders un-judged above, which is right — but §7.2 is the line a
  // reader lifts, and a drug suppressing the trial's only endpoint belongs in it.
  const input = wellLoggedTrialInput({
    medications: [
      { id: 'm', medicationItemId: null, drugName: 'Apoquel', doseAmount: '16 mg', route: 'oral', dosesPerDay: 1, scheduleNotes: null, indication: 'pruritus', prescribedBy: null, startedAt: '2026-04-30', targetDurationDays: null, status: 'active', endedAt: null, isPrescription: true },
    ],
  })
  const text = plain(renderReport(assembleReport(input)))
  assert.ok(/Apoquel overlapped the trial, so a change in the signs the trial is measuring cannot be attributed to the diet alone/.test(text))
  // …and it defeats the affirmative clause, like every other caveat.
  assert.ok(!/supports interpreting it/.test(text))
})

Deno.test('a refused trial COMPOSES the refusal with the weight change, as % of body weight', () => {
  // The cold read's remaining blocker: the page held 34-of-38 refused, 4.4 → 4.1 kg, the
  // appendix-E ratings and a free-fed bowl — every fact needed, across four sections,
  // never put together, with a legend entry on the last page carrying a page-1 clinical
  // fact. -0.3 kg renders identically for a 32 kg dog and a 4.4 kg cat; on the cat it is
  // ~7% of body mass.
  //
  // B-494 CHANGES WHERE THE COMPOSITION LANDS, AND THIS TEST WITH IT. The original
  // comment closed "this is a restatement of adjacent facts, not a new escalation lane
  // (that is B-474)", and asserted NO safety band above the trial block. The pre-ship
  // ruling reversed that deliberately: the report teaches the reader to scan the flag
  // zone, so leaving the zone silent on the canonical feline-anorexia record reads as a
  // negative result rather than as silence. The composition now leads the band.
  // STOPPED at day 19 — the artifact's own story, and the shape the recency bound
  // wants: `endDayIndex` is the trial's end, so the 14-day refusal window closes
  // there rather than at real-now a fortnight later.
  const input = wellLoggedTrialInput({ events: [] })
  input.dietTrials[0].status = 'abandoned'
  input.dietTrials[0].completedAt = null
  input.dietTrials[0].endedAt = '2026-06-19'
  for (const d of days('2026-06-01', '2026-06-19')) {
    input.events.push(meal({ date: d, brand: 'Royal Canin', product: 'Hydrolyzed HP', foodItemId: 'f-hp', proteins: ['soy'], intakeRating: 'refused' }))
    input.events.push(meal({ date: d, time: '18:00:00', brand: 'Royal Canin', product: 'Hydrolyzed HP', foodItemId: 'f-hp', proteins: ['soy'], intakeRating: 'refused' }))
  }
  input.weightChecks = [
    { eventId: 'w1', weightKg: 4.4, occurredAt: at('2026-06-01', '15:00:00') },
    { eventId: 'w2', weightKg: 4.1, occurredAt: at('2026-06-19', '15:00:00') },
  ]
  const text = plain(renderReport(assembleReport(input)))
  // CUL-2286 — both readings named at the stored 2 dp with lb beside, the story's ends.
  assert.ok(/Weight fell to 4\.10 kg \(9\.0 lb\) on Jun 19, 2026 on a home scale, a single reading, from 4\.40 kg \(9\.7 lb\) on Jun 1, 2026 on a home scale, a single reading/.test(text), text.slice(text.indexOf('Weight fell'), text.indexOf('Weight fell') + 300))
  // "about 7%", not "6.8%". One 0.1 kg tick is a single scale increment, so a decimal
  // percent claims a resolution an owner's home scale does not have (#10b).
  assert.ok(/about 7% of body weight/.test(text))
  assert.ok(!/6\.8% of body weight/.test(text))
  assert.ok(/Refusal of food is a clinical finding in its own right/.test(text))
  // B-494 — the safety band leads the page and carries the composition, ABOVE the trial
  // block. `text.indexOf('Diet trial')` is the same slice the old assertion used; the
  // expectation is inverted, not relaxed.
  const aboveTrialBlock = text.slice(0, text.indexOf('Diet trial'))
  assert.ok(/flags for review/i.test(aboveTrialBlock), 'the flag zone is not silent on a refusing cat')
  assert.ok(/Diet not eaten/.test(aboveTrialBlock), 'and the refusal lane is what fired')
  assert.ok(/about 7% of body weight/.test(aboveTrialBlock), 'composed with the weight, above the fold')
  // NOT TWICE. The same sentence two inches below the band spends attention to say
  // nothing new, so the trial block yields it once the band has carried it. (The Weight
  // block states the window's own change, a different sentence, since CUL-2286.)
  assert.equal(text.match(/Weight fell to/g)?.length, 1)
})

Deno.test('the trial-scoped logging claim states its scope, so it cannot contradict the chart caveats', () => {
  // "Logging held up across the trial" is true of the TRIAL's range; the charts span the
  // REPORT's window, which on an ended trial can extend past it by weeks. The cold read
  // found the assertive form eight lines from "a fall here may be less logging", with
  // neither naming its scope.
  // Ended inside the anchor grace, so it still describes the report — the case §7's
  // day-after-completion AC exists for, and the case where the window over-runs the trial.
  const input = wellLoggedTrialInput({ events: [] })
  for (const d of days('2026-06-01', '2026-06-20')) {
    input.events.push(meal({ date: d, brand: 'Royal Canin', product: 'Hydrolyzed HP', foodItemId: 'f-hp', proteins: ['soy'] }))
  }
  input.dietTrials[0].status = 'completed'
  input.dietTrials[0].completedAt = '2026-06-20'
  input.dietTrials[0].endedAt = '2026-06-20'
  const snap = assembleReport(input)
  assert.equal(snap.scope.basis, 'diet_trial')
  assert.equal(snap.trial?.rangeEndDate, '2026-06-20', 'the trial range stops at the trial')
  const text = plain(renderReport(snap))
  // Round 4 caught this clause saying "3 of them after the trial" on an ONGOING trial
  // ("day 46 of 56") whose extra days were leading UNTRACKED ones \u2014 telling a vet a
  // running trial had finished and putting its first days at the end. Round 4's fix
  // retreated to "wider at one or both ends", and round 5 called that a generated hedge
  // where the fact is available: the two ranges are right there. So it names the side.
  // This fixture's trial STOPPED inside the window, so the extension is after it.
  assert.ok(
    /in the first half of Jun 1 . Jun 20, 2026, .+ Those dates are the logged overlap range; the charts below span the report\u2019s 32-day window, which is wider/.test(
      text,
    ),
  )
})

Deno.test('an ad-hoc course with NO regimen still reaches "Reading the trend" (round 3)', () => {
  // The cold read caught the two sources disagreeing on its own artifact: §7.2 named
  // "Apoquel, afoxolaner (NexGard) overlapped the trial" while "Reading the trend" —
  // eight lines below, attached to the chart the vet is actually looking at — asserted
  // "One change overlaps this window". NexGard had no regimen row, so it never reached
  // `buildConcurrentChanges` at all. The general case inverts into a false clean read on
  // confounding: a patient whose ONLY overlapping intervention is an ad-hoc course gets
  // a trend block saying no change overlaps.
  const input = wellLoggedTrialInput({
    medicationItems: [
      { id: 'mi-nex', genericName: 'afoxolaner', brandName: 'NexGard', strength: null, route: 'oral', isPrescription: true, form: 'chewable' },
    ],
    doses: [
      { eventId: 'dose-1', occurredAt: at('2026-06-14', '09:00:00'), medicationId: null, medicationItemId: 'mi-nex', adherence: 'given', doseAmount: null, pairedEventId: null },
    ],
  })
  input.events.push(symptom('2026-06-20'))
  input.events.push({ id: 'dose-1', type: 'medication', occurredAt: at('2026-06-14', '09:00:00'), occurredAtConfidence: 'witnessed', occurredAtEarliest: null, occurredAtLatest: null, severity: null, notes: null, loggedAt: at('2026-06-14', '09:00:00'), meal: null })

  const snap = assembleReport(input)
  // `buildUnlinkedMedications` names an orphan group generic-then-brand, so the label
  // is what the med row and appendix D already print — one name, three surfaces.
  const change = snap.concurrentChanges.find((c) => c.label.includes('NexGard'))
  assert.ok(change, 'the ad-hoc course is a concurrent change')
  assert.equal(change?.kind, 'medication')
  assert.ok(change?.bucketIndex !== null, 'and a MID-WINDOW start gets a chart marker')

  const text = plain(renderReport(snap))
  // The two sources now agree about what overlapped.
  assert.ok(/NexGard/.test(text.slice(text.indexOf('Reading the trend'), text.indexOf('Reading the trend') + 500)))
  assert.ok(!/One change overlaps this window/.test(text), 'two changes overlap, and both are named')
})

// ── The adversarial pass's ten breaks, each with the input that produced it ───

Deno.test('#1 — the `not_yet` state may not affirm a clean record (the PR\u2019s own fixture)', () => {
  // `belowCoverageFloor` is `interpretability === 'does_not_support'` and nothing else,
  // so `not_yet` sailed through all three renderers: day 3 of 56 rendered "all 3
  // matched the trial diet or a permitted food" while the interpretability callout
  // stayed deliberately silent — and the test that asserted that silence checked only
  // for the callout, while the page spoke two rows above where it looked.
  const input = baseInput({
    events: days('2026-06-30', '2026-07-02').map((d) => meal({ date: d, brand: 'Royal Canin', product: 'Hydrolyzed HP', foodItemId: 'f-hp', proteins: ['soy'] })),
    dietTrials: [
      { id: 't', foodItemId: 'f-hp', startedAt: '2026-06-30', targetDurationDays: 56, status: 'active', completedAt: null, endedAt: null, vetName: null, foodLabel: 'HP', allowedFoods: [{ ...TRIAL_FOOD, allowedFrom: '2026-06-30' }] },
    ],
  })
  const snap = assembleReport(input)
  assert.equal(snap.trial?.interpretability, 'not_yet')
  assert.equal(snap.trial?.mayStateRecordClean, false, 'the one gate all three renderers ask')
  const text = plain(renderReport(snap))
  assert.ok(!/all 3 matched/.test(text))
  assert.ok(!/All matched the trial diet or a permitted food/.test(text))
})

Deno.test('#1b — a recheck-clipped range cannot read as a clean elimination', () => {
  // The clipped case is why this matters beyond a young trial: a week-6 recheck two
  // days before the report clips the range to 3 of 46 days, so the page read "day 46
  // of 56" beside "All matched" while the trial's real exposures sat outside the
  // clipped range and appeared NOWHERE on the document. The recheck is exactly when
  // this report gets sent.
  const input = wellLoggedTrialInput({
    vetVisits: [{ visitedAt: '2026-06-30', clinicName: 'C', vetName: 'Dr. Chen', reason: 'week-6 recheck' }],
  })
  input.events.push(meal({ date: '2026-06-14', time: '19:00:00', brand: 'Home', product: 'Roast chicken', foodItemId: 'f-hf', foodType: 'other', proteins: ['chicken'] }))
  const snap = assembleReport(input)
  assert.equal(snap.trial?.interpretability, 'not_yet', '3 days of range is under MIN_INTERPRETABLE_DAYS')
  const text = plain(renderReport(snap))
  assert.ok(!/All matched/.test(text))
  assert.ok(!/all 9 matched/.test(text))
})

Deno.test('#2 — a refusal that ended before the recency bound still suppresses adherence', () => {
  // PR 5's `REFUSAL_WINDOW_DAYS = 14` is a how-is-the-pet-NOW bound and is right for
  // the card. Consumed by a REPORT it silently changed meaning: a cat that refused
  // every bowl for days 1–21 of a 42-day trial and then ate normally rendered "64
  // matched, 20 did not" + "supports interpreting it", with the word "refused" nowhere
  // in the block. The rule was being enforced for 14 days out of a 56-day document.
  const input = wellLoggedTrialInput({ events: [] })
  input.dietTrials[0].targetDurationDays = 42
  for (const d of days('2026-06-01', '2026-06-21')) {
    input.events.push(meal({ date: d, brand: 'Royal Canin', product: 'Hydrolyzed HP', foodItemId: 'f-hp', proteins: ['soy'], intakeRating: 'refused' }))
    input.events.push(meal({ date: d, time: '18:00:00', brand: 'Royal Canin', product: 'Hydrolyzed HP', foodItemId: 'f-hp', proteins: ['soy'], intakeRating: 'refused' }))
  }
  for (const d of days('2026-06-22', '2026-07-02')) {
    input.events.push(meal({ date: d, brand: 'Royal Canin', product: 'Hydrolyzed HP', foodItemId: 'f-hp', proteins: ['soy'], intakeRating: 'all' }))
  }
  const snap = assembleReport(input)
  assert.equal(snap.trial?.trialDietRefusal, null, 'PR 5\u2019s now-fact is correctly quiet')
  assert.ok(snap.trial?.rangeRefusal, 'the report\u2019s history-fact is not')
  assert.equal(snap.trial?.mayStateRecordClean, false)
  const text = plain(renderReport(snap))
  // B-530 — see the sibling assertion below on the copy widening from "logged as refused".
  assert.ok(/were left unfinished/.test(text))
  assert.ok(/A diet that was not eaten cannot be read as one that was followed/.test(text))
  assert.ok(!/matched, \d+ did not/.test(text), 'an adherence figure of ANY shape is suppressed')
})

Deno.test('#3 — habitual meal logs must not saturate the C5 density denominator', () => {
  // Denominating on ANY event inverted the mechanism: meals logged twice daily every
  // day of a 42-day trial with an itch count collapsing 12 → 1 rendered "Logging held
  // up across the trial, so a change in symptom counts is not explained by a change in
  // how often anything was logged" — the report certifying the artefact C5 exists to
  // disclose, in the direction that ends a trial early.
  const input = wellLoggedTrialInput({ events: [] })
  for (const d of days('2026-06-01', '2026-07-02')) {
    input.events.push(meal({ date: d, brand: 'Royal Canin', product: 'Hydrolyzed HP', foodItemId: 'f-hp', proteins: ['soy'] }))
    input.events.push(meal({ date: d, time: '18:00:00', brand: 'Royal Canin', product: 'Hydrolyzed HP', foodItemId: 'f-hp', proteins: ['soy'] }))
  }
  for (const d of days('2026-06-01', '2026-06-12')) input.events.push(symptom(d))
  input.events.push(symptom('2026-06-30'))
  //
  // ROUND 4 then broke the fix: with non-meal days as the denominator, the series on
  // this very fixture IS the symptom series, so "Logging fell … a fall in symptom counts
  // cannot be separated from the fall in logging" is a tautology revoking the trial's
  // own result. Both series are now rendered and neither is adjudicated — so this test
  // asserts the two halves of the trap are BOTH shut: meals never saturate a verdict,
  // because there is no verdict.
  const snap = assembleReport(input)
  const d = snap.trial!.loggingDensity!
  assert.equal(d.meals.firstHalf.daysLogged, d.meals.firstHalf.days, 'meals logged every day')
  assert.equal(d.meals.lastHalf.daysLogged, d.meals.lastHalf.days)
  const text = plain(renderReport(snap))
  assert.ok(!/is not explained by a change in how often anything was logged/.test(text))
  assert.ok(!/cannot be separated from the fall in logging/.test(text))
  assert.ok(!/Logging (fell|held up)/.test(text))
  // The meal series is still SHOWN — it is the honest habit signal, and 32-of-32 across
  // both halves genuinely does mean the owner never disengaged. What is deleted is the
  // inference drawn from it, not the fact.
  assert.ok(/Days a meal was logged: 16 of 16/.test(text))
})

Deno.test('#4 — a window-scoped human-food count never sits under the trial\u2019s definition', () => {
  // A 91-day window whose four table-chicken feedings all PREDATE the trial rendered
  // "Human food on 4 days — the #1 diet-trial confounder" under a heading that had
  // just declared the trial's allowed list to be the definition, beside a tile reading
  // "All matched", pointing at an empty Appendix C. It fabricated four contaminations
  // and blamed the owner for them (§6.9).
  const input = wellLoggedTrialInput({
    vetVisits: [{ visitedAt: '2026-05-01', clinicName: 'C', vetName: null, reason: 'consult' }],
  })
  for (const d of ['2026-05-10', '2026-05-12', '2026-05-14', '2026-05-16']) {
    input.events.push(meal({ date: d, time: '19:00:00', brand: 'Home', product: 'Roast chicken', foodItemId: 'f-hf', foodType: 'other', proteins: ['chicken'] }))
  }
  const text = plain(renderReport(assembleReport(input)))
  assert.ok(/Defined by this trial\u2019s allowed list/.test(text))
  assert.ok(!/the #1 diet-trial confounder/.test(text))
  assert.ok(!/Human food on 4 days/.test(text))
})

Deno.test('#5 — a free-fed bowl outside the trial is not "available alongside" it', () => {
  // `arrangementExposures` never read `endedAt`, so a bowl removed eight days BEFORE
  // the trial rendered "available alongside the trial — continuously" and drove §7.2's
  // "exclusive feeding cannot be established at any coverage" — while `report.ts`
  // date-filtered the same rows for `DietSummary.freeFed`, so one document said zero
  // free-fed arrangements in the Diet section and a continuous off-list bowl above it.
  const input = wellLoggedTrialInput({
    feedingArrangements: [
      { id: 'a', foodItemId: 'f-old', method: 'free_choice', activeFrom: '2026-04-01', activeUntil: '2026-05-24', isShared: false, primaryProtein: 'chicken', proteins: ['chicken'], foodLabel: 'Purina ONE' },
    ],
  })
  const snap = assembleReport(input)
  assert.equal(snap.trial?.arrangementExposures.length, 0)
  const text = plain(renderReport(snap))
  assert.ok(!/A free-fed bowl of Purina ONE/.test(text))
  assert.ok(!/exclusive feeding cannot be established/.test(text))
})

Deno.test('#6 — rung 3 distinguishes "never read" from "read, nothing unsanctioned"', () => {
  // §5.4's own premise: the owner re-photographs the bag, extraction mints a duplicate
  // row, and Appendix C rendered "Not on the trial's list; ingredients not read | Soy"
  // — the cell saying the ingredients were not read, beside the protein that was read,
  // for feedings of the PRESCRIBED diet. This PR's own new AC, failing inside it.
  const input = wellLoggedTrialInput()
  for (const d of days('2026-06-20', '2026-06-27')) {
    input.events.push(meal({ date: d, time: '19:00:00', brand: 'Royal Canin', product: 'Hydrolyzed Protein HP 2kg', foodItemId: 'f-hp-dup', proteins: ['soy'], ingredientsNotes: 'Hydrolysed soy protein isolate, rice', extractionConfidence: { proteins: 0.9 } }))
  }
  // CUL-2814: "read" means the list was read with confidence (`mayClaimCompleteProteinSet`); a panel
  // captured but not legibly read is not a clean label, and appendix C would say "not confirmed".
  const text = plain(renderReport(assembleReport(input)))
  assert.ok(/its label carries nothing the trial diet does not/.test(text))
  assert.ok(!/ingredients not read/.test(text))
})

Deno.test('#7 — a primary diet that permitted NOTHING reads as an un-hydrated set', () => {
  // `allowedSetUnavailable` tested only "is there a primary_diet row" while its comment
  // claimed to cover the half-hydrated case where 40 feedings of the PRESCRIBED diet
  // render "0 matched, 40 did not". With a thin join the pass got "154 / 154 Feedings
  // not matched to the trial diet" and §7.2 "supports interpreting it".
  const input = wellLoggedTrialInput()
  input.dietTrials[0].allowedFoods = [
    { ...TRIAL_FOOD, foodItemId: 'f-stale', brand: null, productName: null, proteins: null, primaryProtein: null },
  ]
  const snap = assembleReport(input)
  assert.equal(snap.trial?.allowedSetUnavailable, true)
  const text = plain(renderReport(snap))
  assert.ok(/No allowed-food list is recorded for this trial/.test(text))
  assert.ok(!/0 matched/.test(text))
  // the adherence sentence in any shape — not the bare words, which the symptom
  // empty state and the appendix-D provenance note both use legitimately
  assert.ok(!/matched, \d+ did not/.test(text))
  assert.ok(!/not matched to the trial diet/.test(text))
})

Deno.test('#8 — the floored window says so instead of claiming the trial start', () => {
  // "Scoped to since diet-trial start (Jun 5 – Jul 2)" for a trial that started Jun 30.
  // MIN_TRIAL_SCOPE_DAYS was undisclosed and the label false on every trial under 28 days.
  const input = baseInput({
    dietTrials: [
      { id: 't', foodItemId: 'f-hp', startedAt: '2026-06-30', targetDurationDays: 56, status: 'active', completedAt: null, endedAt: null, vetName: null, foodLabel: 'HP', allowedFoods: [{ ...TRIAL_FOOD, allowedFrom: '2026-06-30' }] },
    ],
  })
  const text = plain(renderReport(assembleReport(input)))
  assert.ok(/Diet trial, extended back for pre-trial baseline/.test(text))
  assert.ok(!/Since diet-trial start/.test(text))
})

Deno.test('#9 — window and block agree on WHICH trial, deterministically', () => {
  // The two ranked differently — rung 2 max-start-only, `selectReportTrial`
  // active-first — so an abandoned 20–28 Jun trial anchored the window while the block
  // described an ACTIVE trial back-dated to 1 Jun, and the abandoned trial's feedings
  // were scored against the active trial's allowed list.
  const input = wellLoggedTrialInput()
  input.dietTrials = [
    { id: 'ended', foodItemId: null, startedAt: '2026-06-20', targetDurationDays: 28, status: 'abandoned', completedAt: null, endedAt: '2026-06-28', vetName: null, foodLabel: 'Old' },
    { ...input.dietTrials[0], id: 'active', startedAt: '2026-06-01' },
  ]
  const snap = assembleReport(input)
  assert.equal(snap.scope.trialStartDate, '2026-06-01', 'the window anchors on the ACTIVE trial')
  assert.equal(snap.trial?.id, 'active', 'and the block describes the same one')
  // Deterministic tie-break: same start, resolved on id rather than array order.
  const tie = { startDayNum: 20500, endDayNum: 20637 }
  const a = [{ id: 'aaa', startedAt: '2026-06-01', targetDurationDays: 28, status: 'completed', completedAt: '2026-06-28', endedAt: '2026-06-28', vetName: null },
             { id: 'zzz', startedAt: '2026-06-01', targetDurationDays: 28, status: 'completed', completedAt: '2026-06-28', endedAt: '2026-06-28', vetName: null }]
  assert.equal(selectReportTrial(a, tie, TZ, 999)?.id, selectReportTrial([...a].reverse(), tie, TZ, 999)?.id)
})

Deno.test('#10a — the weight sentence is dropped when its span is not inside the trial', () => {
  // "Weight fell 4.6 → 4.1 kg over May 21 – Jun 19 — 10.9% of body weight" rendered as
  // the refusal's companion fact on a trial that ran 10–19 Jun, with 20 of the 29 days
  // of loss predating it entirely.
  const input = wellLoggedTrialInput({ events: [] })
  input.dietTrials[0].status = 'abandoned'
  input.dietTrials[0].endedAt = '2026-06-19'
  input.dietTrials[0].completedAt = null
  for (const d of days('2026-06-10', '2026-06-19')) {
    input.events.push(meal({ date: d, brand: 'Royal Canin', product: 'Hydrolyzed HP', foodItemId: 'f-hp', proteins: ['soy'], intakeRating: 'refused' }))
    input.events.push(meal({ date: d, time: '18:00:00', brand: 'Royal Canin', product: 'Hydrolyzed HP', foodItemId: 'f-hp', proteins: ['soy'], intakeRating: 'refused' }))
  }
  input.weightChecks = [
    { eventId: 'w1', weightKg: 4.6, occurredAt: at('2026-05-21', '15:00:00') },
    { eventId: 'w2', weightKg: 4.1, occurredAt: at('2026-06-19', '15:00:00') },
  ]
  const text = plain(renderReport(assembleReport(input)))
  // B-530 — "left unfinished", not "logged as refused". The predicate widened to
  // not-finished (`refused` / `picked` / `some`) in PR 5 and this string did not, so the
  // report asserted a rating the record does not contain about every `some` bowl. The
  // card's own headline was corrected for exactly this; the report had the same defect.
  assert.ok(/were left unfinished/.test(text), 'the refusal still leads')
  assert.ok(!/Weight (?:fell|rose)/.test(text), 'but a pre-trial loss is not offered as trial evidence')
})

// ── Cold-read round 4 ────────────────────────────────────────────────────────
//
// Round 3 returned CLINIC-READY; round 4 was re-run cold AFTER the ten adversarial
// fixes landed, because two of the three prior rounds had each caught a defect that a
// FIX introduced. It came back NOT READY, and the most important thing it found was
// that adversarial fix #4 (the C5 denominator) had traded one bad verdict for a worse
// one. These tests pin each finding to the page text.

Deno.test('R4 — C5 renders two series and adjudicates NEITHER', () => {
  // Both single-series verdicts were wrong, in opposite directions, on the two
  // artifacts. Here is the dog case that broke the second one: meals logged every day
  // of both halves, symptoms genuinely falling — and the page said "Logging fell over
  // the trial, so a fall in symptom counts over the same stretch cannot be separated
  // from the fall in logging", because the non-meal series IS the symptom series. That
  // sentence revokes the one result the trial exists to produce.
  const input = wellLoggedTrialInput()
  for (const d of days('2026-06-01', '2026-06-12')) input.events.push(symptom(d))
  input.events.push(symptom('2026-06-30'))
  const text = plain(renderReport(assembleReport(input)))
  assert.ok(/Days a meal was logged: 16 of 16/.test(text), 'the habit series is shown')
  assert.ok(!/Logging fell over the trial/.test(text))
  assert.ok(!/Logging held up across the trial/.test(text))
  assert.ok(!/cannot be separated from the fall in logging/.test(text))
  assert.ok(!/is not explained by a change in how often anything was logged/.test(text))
  // ROUND 5: the second series is GONE, not caveated. Its label ("any other event") was
  // false — treats are meal-typed, doses and weigh-ins are not events — so on both
  // artifacts it was exactly the symptom count while 65 treat feedings, 3 weigh-ins and
  // 2 doses went uncounted. A row that prints the symptom count and then says "read the
  // symptom counts against these" induces the misreading it exists to prevent, and
  // naming the circularity does not repair it.
  assert.ok(!/Days any other event was logged/.test(text))
  assert.ok(!/often consists largely of the symptoms themselves/.test(text))
  assert.ok(/does not judge whether a change in one explains a change in the other/.test(text))
})

Deno.test('R4 — a sparse record never reads as "logging held up"', () => {
  // Mira's numbers: 2 of 9 days in the first half, 3 of 10 in the second. The rate ROSE,
  // so the old comparison emitted the affirmative data-quality all-clear on a 22%/30%
  // record — while the caveat directly under the chart said the opposite.
  const input = wellLoggedTrialInput({ events: [] })
  for (const d of ['2026-06-02', '2026-06-05']) input.events.push(symptom(d, 'vomit'))
  for (const d of ['2026-06-20', '2026-06-24', '2026-06-28']) input.events.push(symptom(d, 'vomit'))
  const text = plain(renderReport(assembleReport(input)))
  assert.ok(!/Logging held up/.test(text))
  assert.ok(!/not explained by a change in how often anything was logged/.test(text))
})

Deno.test('R4 — the medication line states the drug’s own start, not the clipped overlap', () => {
  // "Apoquel · May 21–Jul 2 · 43 d" on page 1 against "since Apr 30" in appendix D and
  // in the concurrent-changes line — where May 21 was merely the first logged day.
  // Clinically decisive: an antipruritic predating the trial by three weeks cannot
  // explain a change at trial start; one beginning three days in can explain all of it.
  const input = wellLoggedTrialInput()
  input.medications = [
    {
      id: 'm-apoquel',
      drugName: 'Apoquel',
      isSupplement: false,
      startedAt: '2026-04-30',
      endedAt: null,
      scheduleType: 'daily',
      timesPerDay: 1,
    } as unknown as ReportInput['medications'][number],
  ]
  const text = plain(renderReport(assembleReport(input)))
  assert.ok(/Apoquel · since Apr 30, overlapping Jun 1–Jul 2/.test(text))
  assert.ok(!/Apoquel · Jun 1–Jul 2/.test(text), 'the clipped span is never rendered as the course')
  // And the span's provenance is named, because a course can read "still running" with
  // zero doses logged against it in a document that closes "Nothing is counted that the
  // owner did not log."
  assert.ok(/Spans are the courses as recorded, not evidence of administration/.test(text))
})

Deno.test('R4 — appendix C never prints a bare zero under a trial', () => {
  // Page 1 renders this case as "—" deliberately; the appendix printed "0 off-diet
  // exposures" three pages later, on the report whose trial block says food outside the
  // allowed list was CONTINUOUSLY AVAILABLE. Every other exposure figure in the document
  // carries "a floor, not a total"; the reassuring one had lost it.
  const input = wellLoggedTrialInput()
  input.feedingArrangements = [
    {
      id: 'fa-1',
      foodItemId: 'f-rival',
      method: 'free_choice',
      label: 'Purina ONE',
      activeFrom: '2026-06-01',
      activeUntil: null,
    } as unknown as ReportInput['feedingArrangements'][number],
  ]
  const text = plain(renderReport(assembleReport(input)))
  assert.ok(!/\b0 off-diet exposures/.test(text), 'a zero is never a number here')
  assert.ok(/No exposure is listed here/.test(text))
  assert.ok(/a floor, not a total/.test(text))
})

Deno.test('R4 — dated membership outranks the rung in the "Why" column', () => {
  // A Jun 2 DentaStix read "Protein not in the trial diet" while page 1 listed the same
  // food as a permitted treat from Jun 8 — and the later feedings of the identical
  // protein set are correctly absent from the table. Unreconcilable on protein grounds,
  // and the protein reason is the misleading half: the row is here because the feeding
  // predates permission.
  const input = wellLoggedTrialInput()
  input.dietTrials[0].allowedFoods = [
    TRIAL_FOOD,
    {
      ...PERMITTED_TREAT,
      foodItemId: 'f-stix',
      foodLabel: 'Pedigree Dentastix',
      brand: 'Pedigree',
      productName: 'Dentastix',
      allowedFrom: '2026-06-08',
      primaryProtein: 'cereal',
      proteins: ['cereal', 'chicken'],
    },
  ]
  // One feeding BEFORE permission, several after.
  input.events.push(
    meal({ date: '2026-06-02', time: '15:00:00', brand: 'Pedigree', product: 'Dentastix', foodItemId: 'f-stix', proteins: ['cereal', 'chicken'], foodType: 'treat' }),
  )
  for (const d of days('2026-06-10', '2026-06-14')) {
    input.events.push(
      meal({ date: d, time: '15:00:00', brand: 'Pedigree', product: 'Dentastix', foodItemId: 'f-stix', proteins: ['cereal', 'chicken'], foodType: 'treat' }),
    )
  }
  const text = plain(renderReport(assembleReport(input)))
  assert.ok(/Fed before it was permitted \(allowed from Jun 8\)/.test(text))
  assert.ok(!/Dentastix.*Protein not in the trial diet/s.test(text.slice(text.indexOf('Appendix C'))))
})

// ── CUL-746 — dated membership outranks the rung ON PAGE 1 TOO ──────────────
//
// Cold read 16, blocking #1. The rule above has been right in appendix C since
// round 4 and absent from `exposureSentences`, which printed the rung breakdown
// and appended the date as a trailing "also" — so the SAME rows were reported
// twice under two reasons and the misleading one led. Round 5's fix to this
// sentence shipped with no test on it at all, which is why it stayed wrong for
// two more rounds while the appendix beside it was right.

Deno.test('CUL-746 — the prescribed diet fed before its allowed-from date is not scored as unrecognised', () => {
  // THE ARTIFACT. A hydrolysed elimination trial started Apr 21 whose
  // `diet_trial_foods` row records the primary diet as allowed from Jun 1, read
  // through a hand-picked window that lands mostly before that date. Page 1 told
  // the vet 7 of 8 feedings missed the trial diet — 88% non-compliance — when all
  // seven WERE the prescribed food, and said so four lines under a line naming
  // that same food as the trial diet. C6 makes this the one thing on the report
  // that judges a person, and it judged the wrong way: those seven feedings are
  // the best evidence on the page that the owner was complying.
  const input = wellLoggedTrialInput({ events: [] })
  input.requestedWindow = { startDate: '2026-05-25', endDate: '2026-06-01' }
  input.dietTrials[0].startedAt = '2026-04-21'
  for (const d of days('2026-05-25', '2026-06-01')) {
    input.events.push(
      meal({ date: d, brand: 'Royal Canin', product: 'Hydrolyzed HP', foodItemId: 'f-hp', proteins: ['soy'], intakeRating: 'all' }),
    )
  }
  const snap = assembleReport(input)
  assert.equal(snap.trial?.exposures.offDiet, 7, 'seven feedings predate the allowed-from date')
  assert.equal(snap.trial?.exposures.byRung.unrecognised, 7, 'and every one of them also carries a rung')
  assert.equal(snap.trial?.exposures.fedBeforePermitted, 7, 'the SAME seven — one population, not two')

  const text = plain(renderReport(snap))
  const page1 = text.slice(0, text.indexOf('Appendix A'))
  // The reason that actually placed them there, naming which food — page 1 has no
  // item column, so without the role it cannot say the thing that matters.
  // The reason that actually placed them there — and NOTHING about which food it was
  // or whether it was a departure. Two rounds tried to add that and three
  // falsification passes broke every version; the record does not hold the fact
  // (CUL-758). This wording is word-for-word appendix C's, so the pages cannot drift.
  assert.ok(
    /Of those 7: 7 were fed before that food was permitted \(allowed from Jun 1\)\. Dates in appendix/.test(page1),
    `page 1 read: ${page1.slice(page1.indexOf('Of those'), page1.indexOf('Of those') + 220)}`,
  )
  // …and NOT the misleading half, in either of its two shapes.
  assert.ok(!/not recognised as trial food/.test(page1), 'the rung must not speak for a dated-membership row')
  assert.ok(!/also fed before/.test(page1), 'and the date is the reason, never a trailing "also"')

  // THE TILE CARRIES ITS SPAN AND NOTHING ELSE. Cold read 17 asked for the reason here
  // too, and it was added; three falsification passes then showed the app cannot
  // establish it. A tile is the worst place for a sentence the record does not support.
  assert.ok(
    /7 \/ 8Feedings not matched to the trial dietMay 25 – Jun 1, 2026 · a floor, not a total/.test(page1),
    `the tile read: ${page1.slice(page1.indexOf('Feedings not matched'), page1.indexOf('Feedings not matched') + 200)}`,
  )
})

Deno.test('CUL-746 — a row is attributed to ONE reason, and the breakdown sums to its own total', () => {
  // The mixed case, which is where an additive framing is arithmetically visible:
  // one treat fed before it was permitted, three feedings of a food that is never
  // on the list. Round 5 caught page 1 crediting all four to the rung ("4 against
  // 3" versus appendix C) and fixed it by ADDING a sentence; the counts still did
  // not partition. Here 1 + 3 must equal the 4 the same sentence names.
  const input = wellLoggedTrialInput()
  input.dietTrials[0].allowedFoods = [
    TRIAL_FOOD,
    { ...PERMITTED_TREAT, foodItemId: 'f-stix', foodLabel: 'Pedigree Dentastix', brand: 'Pedigree', productName: 'Dentastix', allowedFrom: '2026-06-08', primaryProtein: 'cereal', proteins: ['cereal', 'chicken'] },
  ]
  // One feeding of the treat BEFORE it was permitted…
  input.events.push(
    meal({ date: '2026-06-02', time: '15:00:00', brand: 'Pedigree', product: 'Dentastix', foodItemId: 'f-stix', proteins: ['cereal', 'chicken'], foodType: 'treat' }),
  )
  // …and three feedings of a chicken chew that is never on the list at all.
  for (const d of days('2026-06-20', '2026-06-22')) {
    input.events.push(
      meal({ date: d, time: '16:00:00', brand: 'Purina', product: 'Chicken Chew', foodItemId: 'f-chick', proteins: ['chicken'], foodType: 'treat' }),
    )
  }
  const snap = assembleReport(input)
  assert.equal(snap.trial?.exposures.offDiet, 4)
  assert.equal(snap.trial?.exposures.byRung.derived_protein, 4, 'all four carry an unsanctioned protein…')
  assert.equal(snap.trial?.exposures.fedBeforePermitted, 1, '…and one of those four is ALSO dated-membership')

  const text = plain(renderReport(snap))
  const page1 = text.slice(0, text.indexOf('Appendix A'))
  // 1 + 3 = 4. The dated row leaves the rung it was double-counted in.
  assert.ok(
    /Of those 4: 1 was fed before that food was permitted \(allowed from Jun 8\); 3 carried a protein the trial diet does not\./.test(page1),
    `page 1 read: ${page1.slice(page1.indexOf('Of those'), page1.indexOf('Of those') + 240)}`,
  )
  assert.ok(!/4 carried a protein/.test(page1), 'the rung clause must shed the row the date claimed')
  // And the two pages agree on that row's reason — the whole point of one predicate.
  const appendixC = text.slice(text.indexOf('Appendix C'))
  assert.ok(/Dentastix.*Fed before it was permitted \(allowed from Jun 8\)/s.test(appendixC))
})

Deno.test('CUL-746 — the ACCUSING exposure tile names its span, like the reassuring one already does', () => {
  // `mayStateRecordClean` was repaired for exactly this (B-600 pass 3 5): the count
  // is over the trial's evidence range, not the window the grid's own header names.
  // The repair went on the branch that reassures and not on the branch that accuses,
  // so the alarming cell was the undated one — and it is the cell a 60-second scan
  // carries furthest.
  //
  // AND THE FIXTURE MUST SEPARATE THE TWO RANGES, or the assertion is vacuous. Code
  // review mutation-proved the first cut of this test: on an untruncated trial the
  // evidence range and the coverage range coincide, so repointing the tile at
  // `range*` — the exact defect CLAUDE.md's evidence-vs-coverage rule forbids — still
  // passed. The trial here starts before the window, so the two differ by 11 days.
  // The coverage range is HEAD-CLIPPED to the first logged day (§10 S3) while the
  // evidence range opens at the trial's start, so a trial whose first meal lands 12
  // days in separates them — and the single off-diet feeding sits in the gap, where
  // `range*` would print a span opening after the very feeding it counts.
  const input = wellLoggedTrialInput({ events: [] })
  input.dietTrials[0].allowedFoods = [TRIAL_FOOD]
  input.events.push(
    meal({ date: '2026-06-03', time: '16:00:00', brand: 'Purina', product: 'Chicken Chew', foodItemId: 'f-chick', proteins: ['chicken'], foodType: 'treat' }),
  )
  for (const d of days('2026-06-13', '2026-07-02')) {
    input.events.push(meal({ date: d, brand: 'Royal Canin', product: 'Hydrolyzed HP', foodItemId: 'f-hp', proteins: ['soy'] }))
  }
  const snap = assembleReport(input)
  assert.ok((snap.trial?.exposures.offDiet ?? 0) > 0, 'the fixture must reach the offDiet>0 branch')
  assert.notEqual(
    `${snap.trial?.evidenceStartDate}`,
    `${snap.trial?.rangeStartDate}`,
    'the fixture must separate the evidence range from the coverage range, or this asserts nothing',
  )
  const text = plain(renderReport(snap))
  // SLICE THE TILE, never `.*` across the document. The first cut of this assertion
  // used `/Feedings not matched to the trial diet.*Jun 1 – Jul 2, 2026/` and passed with
  // the tile repointed at the coverage range, because `.*` bridged to the PROSE
  // sentence's copy of the evidence range 400 characters later — a guard that was green
  // over its own defect, which is exactly what CUL-613 says to prove by mutation.
  const at = text.indexOf('Feedings not matched')
  const tileText = text.slice(at, text.indexOf('dates in appendix C', at) + 'dates in appendix C'.length)
  assert.ok(
    /^Feedings not matched to the trial dietJun 1 – Jul 2, 2026 · a floor, not a total — dates in appendix C$/.test(tileText),
    `the tile read: ${tileText}`,
  )
  // …and it is the SAME span the prose one line below names, not a second one.
  assert.ok(/feedings counted over Jun 1 – Jul 2, 2026/.test(text))
  // The coverage tile, one cell left, prints the OTHER range — which is the point: the
  // two are different spans and the tile must not borrow the neighbour's.
  assert.ok(/Days a meal was logged · Jun 13 – Jul 2, 2026/.test(text))
  // With no dated-membership row there is nothing to split, so the tile says nothing
  // about one — the line is present-only, like every other disclosure on this page.
  assert.ok(!/of them/.test(text.slice(text.indexOf('Feedings not matched'), text.indexOf('Feedings not matched') + 160)))
})

Deno.test('CUL-746 — a feeding after a permission was WITHDRAWN is not excused as "before it was permitted"', () => {
  // The adversarial pass broke the first cut here. §7's dated membership supports
  // withdrawal as well as addition (migration 040: removal is an UPDATE, a re-add is a
  // new row), so a food can be permitted, taken off the list, and permitted again. The
  // predicate scanned only allowed-from dates AFTER the feeding, so it could not see
  // the earlier row, and a feeding in the withdrawal gap — the owner feeding something
  // the vet had just removed — rendered as the innocent bookkeeping case. Worse, the
  // date OUTRANKS the rung, so the true clause was deleted from beside it and page 1's
  // only statement about that row became an exoneration of a real breach.
  const input = wellLoggedTrialInput()
  input.dietTrials[0].allowedFoods = [
    TRIAL_FOOD,
    // Permitted Jun 1–4…
    { ...PERMITTED_TREAT, foodItemId: 'f-jerky', foodLabel: 'Zukes Chicken Jerky', brand: 'Zukes', productName: 'Chicken Jerky', allowedFrom: '2026-06-01', allowedUntil: '2026-06-04', primaryProtein: 'chicken', proteins: ['chicken'] },
    // …withdrawn, then permitted again from Jun 20.
    { ...PERMITTED_TREAT, foodItemId: 'f-jerky', foodLabel: 'Zukes Chicken Jerky', brand: 'Zukes', productName: 'Chicken Jerky', allowedFrom: '2026-06-20', allowedUntil: null, primaryProtein: 'chicken', proteins: ['chicken'] },
  ]
  // Fed INSIDE the gap.
  input.events.push(
    meal({ date: '2026-06-10', time: '15:00:00', brand: 'Zukes', product: 'Chicken Jerky', foodItemId: 'f-jerky', proteins: ['chicken'], foodType: 'treat' }),
  )
  const snap = assembleReport(input)
  const gapRow = snap.trial?.exposures.items.find((x) => x.label?.includes('Jerky'))
  assert.ok(gapRow, 'the gap feeding is an exposure')
  assert.equal(gapRow!.permittedLaterFrom, null, 'an EARLIER permission disqualifies the dated-membership reason')

  const text = plain(renderReport(snap))
  const page1 = text.slice(0, text.indexOf('Appendix A'))
  assert.ok(!/fed before it was permitted/.test(page1), 'page 1 must not exonerate a feeding made after a withdrawal')
  // …and the true reason is back, rather than having been outranked by a false one.
  assert.ok(/carried a protein the trial diet does not/.test(page1))
  const appendixC = text.slice(text.indexOf('Appendix C'))
  assert.ok(!/Jerky.*Fed before it was permitted/s.test(appendixC))
})

Deno.test('CUL-746 — appendix C never hands one feeding\u2019s excuse to another that straddles the permission', () => {
  // The group key omitted `permittedLaterFrom`, the one remaining reason-bearing field
  // left at first-member-wins. The bias is structural: a row's candidate allowed-from
  // dates are the ones AFTER it, so the earliest member's candidate set is a superset
  // of every later member's, and the exposures are date-sorted before grouping — so the
  // group is always created by the member most likely to be excused, and its excuse was
  // then applied to the rest. It also made page 1 (which partitions on this field) stop
  // reconciling with the appendix, re-opening round 5's "4 against 3" from the far side.
  const input = wellLoggedTrialInput()
  input.dietTrials[0].allowedFoods = [
    TRIAL_FOOD,
    { ...PERMITTED_TREAT, foodItemId: 'f-jerky', foodLabel: 'Zukes Chicken Jerky', brand: 'Zukes', productName: 'Chicken Jerky', allowedFrom: '2026-06-10', allowedUntil: '2026-06-12', primaryProtein: 'chicken', proteins: ['chicken'] },
  ]
  // One BEFORE the permission (genuinely the innocent case) and one eight days AFTER it ended.
  for (const d of ['2026-06-05', '2026-06-20']) {
    input.events.push(
      meal({ date: d, time: '15:00:00', brand: 'Zukes', product: 'Chicken Jerky', foodItemId: 'f-jerky', proteins: ['chicken'], foodType: 'treat' }),
    )
  }
  const text = plain(renderReport(assembleReport(input)))
  const appendixC = text.slice(text.indexOf('Appendix C'))
  // Two rows, not one grouped ×2 under the earlier row's excuse.
  assert.ok(/Zukes Chicken JerkyTreatFed before it was permitted \(allowed from Jun 10\)/.test(appendixC), 'the Jun 5 feeding keeps the dated-membership reason')
  assert.ok(/Zukes Chicken JerkyTreatProtein not in the trial diet/.test(appendixC), 'and the Jun 20 feeding keeps its rung')
  assert.ok(!/Fed before it was permitted \(allowed from Jun 10\)Chicken ×2/.test(appendixC), 'never one grouped row under the excusable member\u2019s reason')
  // Page 1 partitions the same way, so the two pages still reconcile.
  const page1 = text.slice(0, text.indexOf('Appendix A'))
  assert.ok(/Of those 2: 1 was fed before that food was permitted \(allowed from Jun 10\); 1 carried a protein the trial diet does not\./.test(page1),
    `page 1 read: ${page1.slice(page1.indexOf('Of those'), page1.indexOf('Of those') + 240)}`)
})

Deno.test('CUL-746 — a permission date outside the window\u2019s year carries that year, everywhere it renders', () => {
  // CUL-69, verbatim, at a new call site. `fmtDay` prints "Mon D" with no year, which
  // was safe only by a construction this field does not have: `allowed_from` is bounded
  // by the TRIAL, unbounded forward on an un-ended one, while the window can be a
  // hand-picked stretch years earlier. A bare "Mar 15" beside "Nov 1 – Nov 20, 2025"
  // resolves to March 2025 — eight months BEFORE the feedings, contradicting the very
  // clause it sits in.
  const input = wellLoggedTrialInput({ events: [] })
  input.now = '2026-07-02T12:00:00Z'
  input.requestedWindow = { startDate: '2025-11-01', endDate: '2025-11-20' }
  input.dietTrials[0].startedAt = '2025-11-01'
  input.dietTrials[0].allowedFoods = [
    { ...TRIAL_FOOD, allowedFrom: '2025-11-01' },
    { ...PERMITTED_TREAT, foodItemId: 'f-chew', foodLabel: 'Dental Chew', brand: 'Acme', productName: 'Dental Chew', allowedFrom: '2026-03-15', primaryProtein: 'cereal', proteins: ['cereal'] },
  ]
  for (const d of days('2025-11-01', '2025-11-20')) {
    input.events.push(meal({ date: d, brand: 'Royal Canin', product: 'Hydrolyzed HP', foodItemId: 'f-hp', proteins: ['soy'] }))
  }
  for (const d of ['2025-11-08', '2025-11-09', '2025-11-10']) {
    input.events.push(meal({ date: d, time: '16:00:00', brand: 'Acme', product: 'Dental Chew', foodItemId: 'f-chew', proteins: ['cereal'], foodType: 'treat' }))
  }
  const text = plain(renderReport(assembleReport(input)))
  // Parse the date back out of each place it renders and require the year on all of them —
  // asserting one site would let the other keep inheriting the wrong year silently.
  const page1 = text.slice(0, text.indexOf('Appendix A'))
  const appendixC = text.slice(text.indexOf('Appendix C'))
  assert.ok(/fed before that food was permitted \(allowed from Mar 15, 2026\)/.test(page1),
    `page 1 read: ${page1.slice(page1.indexOf('Of those'), page1.indexOf('Of those') + 240)}`)
  assert.ok(/Fed before it was permitted \(allowed from Mar 15, 2026\)/.test(appendixC), 'appendix C too')
  // …and the row's own Dates column, one column over, must not then be read as 2026.
  assert.ok(/Nov 8, 2025 – Nov 10, 2025/.test(appendixC),
    `the row's dates read: ${appendixC.slice(appendixC.indexOf('Dental Chew'), appendixC.indexOf('Dental Chew') + 220)}`)
})

Deno.test('CUL-746 — an ordinary same-year report is byte-identical: no year is stamped', () => {
  // The other half of CUL-69's rule. A conditional year that fires when it should not is
  // its own defect, and a stamped year has to carry signal.
  const input = wellLoggedTrialInput()
  input.dietTrials[0].allowedFoods = [
    TRIAL_FOOD,
    { ...PERMITTED_TREAT, foodItemId: 'f-stix', foodLabel: 'Pedigree Dentastix', brand: 'Pedigree', productName: 'Dentastix', allowedFrom: '2026-06-08', primaryProtein: 'cereal', proteins: ['cereal', 'chicken'] },
  ]
  input.events.push(
    meal({ date: '2026-06-02', time: '15:00:00', brand: 'Pedigree', product: 'Dentastix', foodItemId: 'f-stix', proteins: ['cereal', 'chicken'], foodType: 'treat' }),
  )
  const text = plain(renderReport(assembleReport(input)))
  assert.ok(/fed before that food was permitted \(allowed from Jun 8\)/.test(text), 'no year on page 1')
  assert.ok(/Fed before it was permitted \(allowed from Jun 8\)/.test(text), 'none in appendix C')
  assert.ok(!/allowed from Jun 8, 2026/.test(text))
})

Deno.test('CUL-746 — page 1 never characterises a dated-membership row, on the shape that proved it cannot', () => {
  // THE COUNTEREXAMPLE THAT ENDED TWO ROUNDS OF TRYING, kept as a standing guard.
  //
  // A trial started Apr 21 on a soy hydrolysate (in force Apr 21 – May 31), switched by
  // the vet to a salmon diet from Jun 1, with the owner feeding the salmon early. Every
  // attempt to make page 1 say WHICH food these rows were, or whether they were a
  // departure, is false here: on those days the trial diet was the OTHER food, and the
  // same page tallies this one\u2019s protein as one the trial diet does not contain. An
  // explicitly withdrawn earlier diet breaks it a second way, and a mixed set made page
  // 1 and appendix C disagree about which reading applied.
  //
  // The record does not hold the distinguishing fact \u2014 `allowed_from` says when a row
  // was ENTERED, not whether the vet started late, switched, or withdrew \u2014 so the page
  // states only what is true in every shape. Re-adding a characterisation reds this.
  const input = wellLoggedTrialInput({ events: [] })
  input.dietTrials[0].startedAt = '2026-04-21'
  input.dietTrials[0].allowedFoods = [
    { ...TRIAL_FOOD, allowedFrom: '2026-04-21', allowedUntil: '2026-05-31' },
    { ...TRIAL_FOOD, foodItemId: 'f-ha', foodLabel: 'Purina HA Salmon', brand: 'Purina', productName: 'HA Salmon', allowedFrom: '2026-06-01', allowedUntil: null, primaryProtein: 'salmon', proteins: ['salmon'] },
  ]
  for (const d of days('2026-05-18', '2026-05-24')) {
    input.events.push(meal({ date: d, brand: 'Royal Canin', product: 'Hydrolyzed HP', foodItemId: 'f-hp', proteins: ['soy'] }))
  }
  for (const d of days('2026-05-25', '2026-05-31')) {
    input.events.push(meal({ date: d, brand: 'Purina', product: 'HA Salmon', foodItemId: 'f-ha', proteins: ['salmon'] }))
  }
  const snap = assembleReport(input)
  assert.ok((snap.trial?.exposures.items ?? []).some((x) => x.permittedLaterFrom), 'the fixture must produce dated rows')
  const text = plain(renderReport(snap))
  assert.ok(/fed before that food was permitted/.test(text), 'the reason stands \u2014 it is a fact about the record')
  assert.ok(!/the trial diet itself/.test(text), 'never names these rows as the trial diet')
  assert.ok(!/a gap in the record, not a departure/.test(text), 'never calls them a record gap')
  assert.ok(!/a record gap, not a departure/.test(text), 'on the tile either')
})

Deno.test('CUL-746 — a permission date far past the window carries its year even in the SAME year', () => {
  // The year predicate asked "is the year outside the window's years"; CUL-69 asks "is
  // the DATE outside the window". A chew permitted from Nov 15 on a window running
  // Jan 5 – Feb 20 of the same year printed a bare "allowed from Nov 15", which a
  // reader resolves to the November BEFORE the feedings — reading as though the food
  // had already been permitted, i.e. toward exoneration.
  const input = wellLoggedTrialInput({ events: [] })
  input.now = '2026-03-01T12:00:00Z'
  input.requestedWindow = { startDate: '2026-01-05', endDate: '2026-02-20' }
  input.dietTrials[0].startedAt = '2026-01-05'
  input.dietTrials[0].targetDurationDays = 365
  input.dietTrials[0].allowedFoods = [
    { ...TRIAL_FOOD, allowedFrom: '2026-01-05' },
    { ...PERMITTED_TREAT, foodItemId: 'f-chew', foodLabel: 'Dental Chew', brand: 'Acme', productName: 'Dental Chew', allowedFrom: '2026-11-15', primaryProtein: 'cereal', proteins: ['cereal'] },
  ]
  for (const d of days('2026-01-05', '2026-02-20')) {
    input.events.push(meal({ date: d, brand: 'Royal Canin', product: 'Hydrolyzed HP', foodItemId: 'f-hp', proteins: ['soy'] }))
  }
  for (const d of ['2026-01-10', '2026-01-11', '2026-01-12']) {
    input.events.push(meal({ date: d, time: '16:00:00', brand: 'Acme', product: 'Dental Chew', foodItemId: 'f-chew', proteins: ['cereal'], foodType: 'treat' }))
  }
  const text = plain(renderReport(assembleReport(input)))
  // …AND THE ALLOWED LIST TWELVE WORDS BELOW IT, which is one band and therefore one
  // decision (CUL-69 rule 2). Pass 3 found the same date rendering stamped in the
  // sentence and bare in the list, and the bare copy resolves to the year BEFORE the
  // feedings — the exoneration direction.
  assert.ok(/Dental Chew permitted treat \(from Nov 15, 2026\)/.test(text),
    `the allowed list read: ${text.slice(text.indexOf('Allowed list'), text.indexOf('Allowed list') + 200)}`)
  assert.ok(/fed before that food was permitted \(allowed from Nov 15, 2026\)/.test(text),
    `page 1 read: ${text.slice(text.indexOf('Of those'), text.indexOf('Of those') + 220)}`)
  assert.ok(!/allowed from Nov 15\)/.test(text), 'never the bare date')
})

Deno.test('CUL-746 — a withdrawal gap is caught even when the earlier permission predates the trial', () => {
  // The earlier-scan re-classifies the feeding at each other allowed-from date, and
  // `classifyFeeding` returns `out_of_window` for any date before `started_at` — so a
  // membership row that opened BEFORE the trial was invisible to it and the exoneration
  // came straight back. The probe is now clamped to the trial start.
  //
  // THE FIXTURE HAS TO ISOLATE THE CLAMP. The first cut used the default trial food,
  // whose `allowed_from` equals the trial start and therefore lands INSIDE the jerky's
  // first window — so probing at the trial food's date disqualified the row anyway and
  // the test passed with the clamp deleted. The primary row is dated later here (which
  // is this issue's own data shape), leaving the pre-trial date as the only probe at or
  // before the feeding, so the clamp is the only thing that can catch it.
  const input = wellLoggedTrialInput()
  input.dietTrials[0].allowedFoods = [
    { ...TRIAL_FOOD, allowedFrom: '2026-06-20' },
    // Opened BEFORE the trial started (2026-06-01) and still in force when it did,
    // then withdrawn Jun 5…
    { ...PERMITTED_TREAT, foodItemId: 'f-jerky', foodLabel: 'Zukes Chicken Jerky', brand: 'Zukes', productName: 'Chicken Jerky', allowedFrom: '2026-05-20', allowedUntil: '2026-06-05', primaryProtein: 'chicken', proteins: ['chicken'] },
    // …re-permitted Jun 25.
    { ...PERMITTED_TREAT, foodItemId: 'f-jerky', foodLabel: 'Zukes Chicken Jerky', brand: 'Zukes', productName: 'Chicken Jerky', allowedFrom: '2026-06-25', allowedUntil: null, primaryProtein: 'chicken', proteins: ['chicken'] },
  ]
  // Fed Jun 15 — ten days after the vet pulled it.
  input.events.push(
    meal({ date: '2026-06-15', time: '15:00:00', brand: 'Zukes', product: 'Chicken Jerky', foodItemId: 'f-jerky', proteins: ['chicken'], foodType: 'treat' }),
  )
  const snap = assembleReport(input)
  const row = snap.trial?.exposures.items.find((x) => x.label?.includes('Jerky'))
  assert.ok(row, 'the gap feeding is an exposure')
  assert.equal(row!.permittedLaterFrom, null, 'a pre-trial earlier permission still disqualifies the reason')
  const text = plain(renderReport(snap))
  const page1 = text.slice(0, text.indexOf('Appendix A'))
  assert.ok(!/fed before it was permitted \(allowed from Jun 25\)/.test(page1),
    `page 1 read: ${page1.slice(page1.indexOf('Of those'), page1.indexOf('Of those') + 240)}`)
})

Deno.test('CUL-746 — page 1 and appendix C give a dated row the SAME wording, not two registers', () => {
  // The one-rule-two-consumers claim, now literally checkable. Pass 3 broke the previous
  // attempt precisely here: appendix C had taken a per-row register while page 1 kept an
  // all-or-nothing one, so a MIXED set made them disagree \u2014 this issue\u2019s own defect in
  // reduced form, re-created by the fix meant to close it.
  const input = wellLoggedTrialInput({ events: [] })
  input.requestedWindow = { startDate: '2026-05-20', endDate: '2026-06-10' }
  input.dietTrials[0].startedAt = '2026-04-21'
  input.dietTrials[0].allowedFoods = [
    { ...TRIAL_FOOD, allowedFrom: '2026-06-01' },
    { ...PERMITTED_TREAT, allowedFrom: '2026-06-08' },
  ]
  // Through Jun 10, so the primary row actually permits something — otherwise the #7
  // reconciliation guard reads the set as un-hydrated and no exposure sentence renders.
  for (const d of days('2026-05-20', '2026-06-10')) {
    input.events.push(meal({ date: d, brand: 'Royal Canin', product: 'Hydrolyzed HP', foodItemId: 'f-hp', proteins: ['soy'] }))
  }
  for (const d of ['2026-05-22', '2026-05-25']) {
    input.events.push(meal({ date: d, time: '17:00:00', brand: 'Royal Canin', product: 'Hydrolyzed Treats', foodItemId: 'f-chew', foodType: 'treat', proteins: ['soy'] }))
  }
  const snap = assembleReport(input)
  const text = plain(renderReport(snap))
  const page1 = text.slice(0, text.indexOf('Appendix A'))
  const appendixC = text.slice(text.indexOf('Appendix C'))
  assert.equal(snap.trial?.allowedSetUnavailable, false, 'the fixture must reach the exposure sentence')
  assert.ok(/fed before that food was permitted/.test(page1), `page 1: ${page1.slice(page1.indexOf('Of those'), page1.indexOf('Of those') + 200)}`)
  assert.ok(/Fed before it was permitted/.test(appendixC))
  // Narrow to the register that was withdrawn — "a gap in the record, not a finding
  // about the animal" is the Antigen-check-paused row's own wording and is correct.
  assert.ok(!/a gap in the record, not a departure/.test(page1), 'neither page carries a register the other lacks')
  assert.ok(!/a gap in the record, not a departure/.test(appendixC))
})

Deno.test('CUL-746 — the year decision reads the ALLOWED LIST\u2019s own dates, not only the exposures\u2019', () => {
  // Pass 4's blocking finding. The predicate scanned `exposures.items[].permittedLaterFrom`
  // and the Allowed list renders `permittedFoods[].allowedFrom/allowedUntil` — different
  // populations, coinciding only when a food was fed off-diet before its own permission.
  // So a band-level decision was taken from a fraction of the band, and the row went bare
  // the moment nothing happened to be fed early against that date.
  const input = wellLoggedTrialInput({ events: [] })
  input.now = '2026-03-01T12:00:00Z'
  input.requestedWindow = { startDate: '2026-01-05', endDate: '2026-02-20' }
  input.dietTrials[0].startedAt = '2026-01-05'
  input.dietTrials[0].targetDurationDays = 365
  input.dietTrials[0].allowedFoods = [
    { ...TRIAL_FOOD, allowedFrom: '2026-01-05' },
    // Permitted from November — and DELIBERATELY never fed, so no exposure row carries
    // this date. That is the whole point: the list still prints it.
    { ...PERMITTED_TREAT, foodItemId: 'f-chew', foodLabel: 'Dental Chew', brand: 'Acme', productName: 'Dental Chew', allowedFrom: '2026-11-15', primaryProtein: 'cereal', proteins: ['cereal'] },
  ]
  for (const d of days('2026-01-05', '2026-02-20')) {
    input.events.push(meal({ date: d, brand: 'Royal Canin', product: 'Hydrolyzed HP', foodItemId: 'f-hp', proteins: ['soy'] }))
  }
  const text = plain(renderReport(assembleReport(input)))
  assert.ok(!/\(from Nov 15\)/.test(text), 'a bare Nov 15 resolves to the year BEFORE this window')
  assert.ok(/Dental Chew permitted treat \(from Nov 15, 2026\)/.test(text),
    `the allowed list read: ${text.slice(text.indexOf('Allowed list'), text.indexOf('Allowed list') + 200)}`)
})

Deno.test('CUL-746 — a permit that ENDED before the window opened cannot read as spanning it', () => {
  // The same defect, worse: the report's own next sentence tells the vet these dates are
  // "when each food was permitted, and feedings are scored against the list in force on
  // the day". A bare "(Dec 1–Mar 15)" on a 2026 window reads as Dec 2025 – Mar 2026 —
  // a span CONTAINING the window — when the permit actually ended ten months before it
  // opened. Exoneration direction, on the row the report points the reader at.
  const input = wellLoggedTrialInput({ events: [] })
  input.now = '2026-03-01T12:00:00Z'
  input.requestedWindow = { startDate: '2026-01-05', endDate: '2026-02-20' }
  input.dietTrials[0].startedAt = '2024-11-15'
  input.dietTrials[0].targetDurationDays = 365
  input.dietTrials[0].allowedFoods = [
    { ...TRIAL_FOOD, allowedFrom: '2024-11-15' },
    { ...PERMITTED_TREAT, foodItemId: 'f-jerky', foodLabel: 'Zukes Chicken Jerky', brand: 'Zukes', productName: 'Chicken Jerky', allowedFrom: '2024-12-01', allowedUntil: '2025-03-15', primaryProtein: 'chicken', proteins: ['chicken'] },
  ]
  for (const d of days('2026-01-05', '2026-02-20')) {
    input.events.push(meal({ date: d, brand: 'Royal Canin', product: 'Hydrolyzed HP', foodItemId: 'f-hp', proteins: ['soy'] }))
  }
  const text = plain(renderReport(assembleReport(input)))
  assert.ok(!/\(Dec 1–Mar 15\)/.test(text), 'the bare span reads as containing the window')
  assert.ok(/\(Dec 1, 2024–Mar 15, 2025\)/.test(text),
    `the allowed list read: ${text.slice(text.indexOf('Allowed list'), text.indexOf('Allowed list') + 220)}`)
  // …and the trial's own start, in the same band, is stamped by the same decision — a
  // stale trial rendered "Started Nov 15" for 2024 beside "day 463 as of Feb 20".
  //
  // SCOPED TO PAGE 1. The first cut asserted over the whole document and passed against
  // the unfixed tree, because appendix B renders "Trial diet. Started Nov 15, 2024."
  // with an unconditional `fmtDayYear` — the assertion was matching a different sentence
  // three pages away. Mutation caught it; reading it did not (CUL-613).
  const page1 = text.slice(0, text.indexOf('Appendix A'))
  assert.ok(/Started Nov 15, 2024/.test(page1), `the trial line read: ${page1.slice(page1.indexOf('Started'), page1.indexOf('Started') + 80)}`)
  // …AND THE "AS OF" IN THE SAME PARAGRAPH. Pass 5's finding: the fix repaired
  // "Started Nov 15" and left "day 463 as of Feb 20" bare — the two halves of the very
  // sentence its own comment quoted as the defect, joined by a space into one paragraph.
  const trialRow = page1.slice(page1.indexOf('Elimination diet trial'), page1.indexOf('Indication'))
  assert.ok(!/as of Feb 20 /.test(trialRow), 'a bare as-of inherits the stamped year beside it')
  assert.ok(/as of Feb 20, 2026/.test(trialRow), `the trial row read: ${trialRow}`)
})

Deno.test('CUL-746 — the trial\u2019s own start carries the year when IT is the only out-of-year date', () => {
  // Isolates the `startedAt`/`endedAt` half of the band. In the fixture above the permit
  // dates are out-of-year too, so dropping the trial's dates from the decision changed
  // nothing and the mutation stayed green. Here the only allowed food is permitted from
  // the trial's own start (so the list prints no date at all) and the trial began the
  // year before the window.
  const input = wellLoggedTrialInput({ events: [] })
  input.now = '2026-03-01T12:00:00Z'
  input.requestedWindow = { startDate: '2026-01-05', endDate: '2026-02-20' }
  input.dietTrials[0].startedAt = '2025-11-15'
  input.dietTrials[0].targetDurationDays = 365
  input.dietTrials[0].allowedFoods = [{ ...TRIAL_FOOD, allowedFrom: '2025-11-15' }]
  for (const d of days('2026-01-05', '2026-02-20')) {
    input.events.push(meal({ date: d, brand: 'Royal Canin', product: 'Hydrolyzed HP', foodItemId: 'f-hp', proteins: ['soy'] }))
  }
  const text = plain(renderReport(assembleReport(input)))
  const page1 = text.slice(0, text.indexOf('Appendix A'))
  assert.ok(!/Started Nov 15\./.test(page1), 'a bare Nov 15 resolves to the window\u2019s own year')
  assert.ok(/Started Nov 15, 2025/.test(page1), `the trial line read: ${page1.slice(page1.indexOf('Started'), page1.indexOf('Started') + 80)}`)
})

Deno.test('CUL-746 — the permission date is named ONLY when every dated row shares it', () => {
  // Pass 4's second finding: the rule was load-bearing and unguarded. Mutating
  // `dates.length === 1 && dates[0]` to `dates[0]` left the whole suite green while
  // handing the EARLIEST date's excuse to rows it does not describe — the same
  // first-member-wins shape as the group-key defect this issue is about, one layer up,
  // and biased the same way, because `early` is date-sorted.
  const input = wellLoggedTrialInput({ events: [] })
  input.requestedWindow = { startDate: '2026-05-20', endDate: '2026-06-20' }
  input.dietTrials[0].startedAt = '2026-04-21'
  input.dietTrials[0].allowedFoods = [
    { ...TRIAL_FOOD, allowedFrom: '2026-06-01' },
    { ...PERMITTED_TREAT, allowedFrom: '2026-06-14' },
  ]
  for (const d of days('2026-05-20', '2026-06-20')) {
    input.events.push(meal({ date: d, brand: 'Royal Canin', product: 'Hydrolyzed HP', foodItemId: 'f-hp', proteins: ['soy'] }))
  }
  // Two feedings whose food was permitted Jun 14, fed well before it.
  for (const d of ['2026-05-22', '2026-05-25']) {
    input.events.push(meal({ date: d, time: '17:00:00', brand: 'Royal Canin', product: 'Hydrolyzed Treats', foodItemId: 'f-chew', foodType: 'treat', proteins: ['soy'] }))
  }
  const snap = assembleReport(input)
  const dates = new Set((snap.trial?.exposures.items ?? []).filter((x) => x.permittedLaterFrom).map((x) => x.permittedLaterFrom))
  assert.ok(dates.size > 1, 'the fixture must carry two distinct permission dates, or this asserts nothing')
  const page1 = plain(renderReport(snap))
  const clause = page1.slice(page1.indexOf('Of those'), page1.indexOf('Of those') + 200)
  assert.ok(/were fed before that food was permitted\. /.test(clause),
    `no date may be named when the rows disagree: ${clause}`)
  assert.ok(!/allowed from Jun 1\)/.test(clause), 'and never the earliest, which is the most excusing')
})

Deno.test('CUL-746 — the ordinary mid-trial report stamps no year at all', () => {
  // The other half of CUL-69's rule, on the COMMONEST shape: a trial that started before
  // the window (every `since_visit` report of a running trial). The trial food is allowed
  // from the trial's own start, so the Allowed list prints no date for it — and the year
  // decision must not read a date the page does not show. Widening the mirror to every
  // `allowedFrom` makes containment fire here and stamps a year on almost every report,
  // which is exactly the noise that costs the stamp its signal.
  const input = wellLoggedTrialInput({ events: [] })
  input.requestedWindow = { startDate: '2026-06-01', endDate: '2026-07-02' }
  input.dietTrials[0].startedAt = '2026-04-21'
  input.dietTrials[0].allowedFoods = [{ ...TRIAL_FOOD, allowedFrom: '2026-04-21' }]
  for (const d of days('2026-06-01', '2026-07-02')) {
    input.events.push(meal({ date: d, brand: 'Royal Canin', product: 'Hydrolyzed HP', foodItemId: 'f-hp', proteins: ['soy'] }))
  }
  const text = plain(renderReport(assembleReport(input)))
  const page1 = text.slice(0, text.indexOf('Appendix A'))
  assert.ok(/Started Apr 21\./.test(page1), `the trial line read: ${page1.slice(page1.indexOf('Started'), page1.indexOf('Started') + 60)}`)
  assert.ok(!/Apr 21, 2026/.test(page1), 'no year is stamped on an ordinary same-year report')
})

Deno.test('R4 — a TOTAL refusal is not hedged as "largely not eaten"', () => {
  // The one line a vet reads for the bottom line, hedging the hardest fact on the page:
  // "largely not eaten" over a record of every rated feeding refused. "Largely" reads as
  // partial intake, which is a different consult — push on versus change the diet today.
  const input = wellLoggedTrialInput({ events: [] })
  for (const d of days('2026-06-14', '2026-07-02')) {
    input.events.push(
      meal({ date: d, brand: 'Royal Canin', product: 'Hydrolyzed HP', foodItemId: 'f-hp', proteins: ['soy'], intakeRating: 'refused' }),
    )
  }
  const text = plain(renderReport(assembleReport(input)))
  // B-532 round 7: 'finished', not 'eaten' — the predicate is `feedingWasFinished`, and
  // appendix E lists the partly-taken feedings this sentence used to contradict.
  assert.ok(/Not one rated feeding of the trial diet was finished/.test(text))
  assert.ok(!/largely not eaten/.test(text))
})

Deno.test('CUL-2307 — a PARTIAL refusal states the rated count it rests on, never "largely"', () => {
  // The live record: 2 of 4 rated feedings unfinished among ~167 in the window. The flag
  // fires (3 rated, 0.5 share), and the old fallback said "The trial diet was largely not
  // eaten" — "largely" describing the unrated feedings it knows nothing about.
  const input = wellLoggedTrialInput({ events: [] })
  const ds = days('2026-06-14', '2026-07-02')
  const HP = { brand: 'Royal Canin', product: 'Hydrolyzed HP', foodItemId: 'f-hp', proteins: ['soy'] }
  for (const d of ds) {
    input.events.push(meal({ date: d, ...HP, time: '08:00:00' }))
    input.events.push(meal({ date: d, ...HP, time: '18:00:00' }))
  }
  const rated: Array<'some' | 'most'> = ['some', 'some', 'most', 'most']
  ds.slice(-4).forEach((d, i) => input.events.push(meal({ date: d, ...HP, intakeRating: rated[i] })))
  const text = plain(renderReport(assembleReport(input)))
  assert.ok(
    // CUL-2443: 4 rated feedings cannot document a refusal; they cannot show the diet was eaten either.
    /2 of 4 rated feedings of the trial diet were not finished; only 4 feedings of the trial diet carry a rating, so this record cannot show the diet was eaten as fed/.test(text) &&
      !/documents a refusal/.test(text),
    `the refusal sentence read: ${text.slice(text.indexOf('rated feedings'), text.indexOf('rated feedings') + 160)}`,
  )
  assert.ok(!/largely/.test(text), '"largely" never describes feedings nobody rated')
})

Deno.test('R4 — each allowed food carries its own protein set, since appendix B does not', () => {
  // The second-most-fed item in the record ("Royal Canin Hydrolyzed Treats ×39") had no
  // ingredient data anywhere in the document, behind a page-1 pointer to appendix B —
  // which holds MEAL foods only. On a page that warns a vet-approved extra carrying a
  // second protein is as trial-invalidating as a contaminated primary diet, and less
  // likely to be noticed.
  const input = wellLoggedTrialInput()
  input.dietTrials[0].allowedFoods = [
    TRIAL_FOOD,
    { ...PERMITTED_TREAT, proteins: ['soy', 'chicken'], primaryProtein: 'soy' },
  ]
  const text = plain(renderReport(assembleReport(input)))
  assert.ok(/Royal Canin Hydrolyzed Treats permitted treat Soy and Chicken/.test(text))
  assert.ok(!/Full protein sets in appendix B/.test(text), 'the false pointer is gone under a trial')
  assert.ok(/each allowed food.s set is on the allowed list above/.test(text))
})

Deno.test('R4 — an unread allowed-food label says so and never reads as an all-clear', () => {
  // D10 at the allowed-list layer: an empty protein set is silence about a label nobody
  // captured, never a statement that the food carries nothing.
  const input = wellLoggedTrialInput()
  input.dietTrials[0].allowedFoods = [
    TRIAL_FOOD,
    { ...PERMITTED_TREAT, proteins: null, primaryProtein: null, ingredientsNotes: null },
  ]
  const text = plain(renderReport(assembleReport(input)))
  assert.ok(/Royal Canin Hydrolyzed Treats permitted treat.*label not read/s.test(text))
  assert.ok(!/no animal proteins/i.test(text))
  assert.ok(!/carries nothing/i.test(text))
})

// ── B-600 — the trial seen through a since-visit window ──────────────────────
//
// The SECOND report of a trial, and the modal one for the monitoring wedge: the
// owner sends a summary at or after a recheck, so `resolveScope` rung 1 anchors on
// the recheck and truncates a long trial by construction. Every figure in the
// block is then computed over the overlap while the day counter beside them counts
// the trial — and until this pass nothing in the block knew the two differed.
//
// None of the three checked-in artifacts could produce this shape: all three are
// scoped so the window and the trial roughly coincide, which is exactly the
// configuration in which the bug is invisible. The fourth (`Juno`, in
// `scripts/render-trial-report-sample.deno.ts`) exists for it.

/** A 73-day GI trial with a six-week recheck: window 2 Jun – 2 Jul over a trial
 *  that started 21 Apr. The owner logged to the recheck, went quiet for three
 *  weeks, then resumed for the last eleven days. */
function truncatedTrialInput(): ReportInput {
  const events = [...days('2026-04-21', '2026-06-01'), ...days('2026-06-22', '2026-07-02')].map((d) =>
    meal({ date: d, brand: 'Royal Canin', product: 'Hydrolyzed HP', foodItemId: 'f-hp', proteins: ['soy'] }),
  )
  // GI signs: several before the recheck (outside the window entirely) and one inside
  // it. The pre-window ones are the trial's own history and are exactly what the
  // headline invited a reader to believe they had seen.
  for (const d of ['2026-04-22', '2026-04-27', '2026-05-06', '2026-05-13', '2026-05-24']) {
    events.push(symptom(d, 'vomit'))
  }
  events.push(symptom('2026-06-29', 'vomit'))
  return baseInput({
    events,
    dietTrials: [
      {
        id: 'trial-1',
        foodItemId: 'f-hp',
        startedAt: '2026-04-21',
        targetDurationDays: 84,
        status: 'active',
        completedAt: null,
        endedAt: null,
        indication: 'gi',
        vetName: 'Dr. Chen',
        foodLabel: 'Royal Canin Hydrolyzed HP',
        primaryProtein: 'soy',
        proteins: ['soy'],
        allowedFoods: [TRIAL_FOOD],
      },
    ],
    vetVisits: [
      { visitedAt: '2026-04-21', clinicName: 'Riverside', vetName: 'Dr. Chen', reason: 'start elimination diet' },
      { visitedAt: '2026-06-02', clinicName: 'Riverside', vetName: 'Dr. Chen', reason: 'six-week recheck' },
    ],
  })
}

Deno.test('B-600 — eleven days may not certify eighty-four', () => {
  const snap = assembleReport(truncatedTrialInput())
  assert.equal(snap.scope.basis, 'since_visit')
  assert.equal(snap.scope.startDate, '2026-06-02')
  assert.equal(snap.trial?.dayCounter, 73, 'the day counter counts the TRIAL')
  assert.deepEqual(snap.trial?.trialDaysOutsideRange, { before: 42, after: 0 })

  // THE DEFECT, AT THE LAYER THAT PRODUCED IT. §10 S3's untracked-head allowance
  // was written for the days before the app was on the owner's phone at the START
  // of a trial. Through a since-visit window it swallowed a three-week mid-trial
  // blackout as "the first 20 days of the trial predate any logging" — false twice
  // over — and 11 of 31 became 11 of 11, `does_not_support` became `supports`.
  assert.equal(snap.trial?.untrackedDaysBeforeFirstLog, 0)
  assert.deepEqual(snap.trial?.coverage, { daysLogged: 11, daysElapsed: 31 })

  const text = plain(renderReport(snap))
  assert.ok(!/predate any logging/.test(text))
  // The one sentence a vet reads for the bottom line no longer vouches for a trial
  // it has seen a fifth of.
  assert.ok(!/supports interpreting it/.test(text))
  assert.ok(/covers 11 of the 31 trial days in this window/.test(text))

  // And the block says what slice it is, before any of the numbers it re-scopes.
  assert.ok(/This report shows 31 days of a trial that has run 73/.test(text))
  assert.ok(/42 trial days fall before it, outside this report’s window/.test(text))
  // "N feedings in total" is a claim about the trial; this count is over the range.
  // (Below the coverage floor the sentence is the two-sided "logged over this
  // stretch" form, which was already range-scoped — the noun is asserted on the
  // affirmative branch, in the third test below, where it actually renders.)
  assert.ok(!/feedings in total/.test(text))
  // C5's halves are the RANGE's — round 6 wrote that rule and left this string
  // saying "the trial's first half" over a span that here is three silent weeks in
  // the MIDDLE of a trial the owner logged twice a day for its first six.
  assert.ok(!/in the trial’s first half/.test(text))
  assert.ok(/in the first half of Jun 2 – Jul 2, 2026/.test(text))
})

Deno.test('B-600 — the HEADLINE carries the window, because the count in it does', () => {
  // `vet-report-cold-read`, round 8, and the worst finding across four artifacts.
  // The headline pairs two spans in one bolded sentence — `trialDayPhrase` counts the
  // TRIAL ("day 73 of 84"), `primPhrase` counts the WINDOW ("vomiting (1 logged)") —
  // with no denominator on the count and no dates on either. The reviewer read it as
  // one vomit in seventy-three days on the elimination diet, called the trial a
  // success, and would have rechallenged. The record supports "once in the eleven
  // logged days of a thirty-one day window".
  //
  // The trial block's own slice disclosure could not save it: it sits four paragraphs
  // down and its scoping word was "below", which excludes this line by construction.
  const text = plain(renderReport(assembleReport(truncatedTrialInput())))
  const headline = text.slice(0, text.indexOf('At a glance'))
  assert.ok(/day 73 of 84/.test(headline))
  assert.ok(
    /This report covers Jun 2 – Jul 2, 2026 — 42 of the trial’s 73 days fall outside it/.test(headline),
  )
  assert.ok(/the count above is over that window, not over the trial/.test(headline))
  // And the block's disclaimer no longer claims a scope it does not have.
  assert.ok(!/Every figure below/.test(text))

  // Silent when there is nothing to scope — the headline of an untruncated report is
  // unchanged, and a note that fires on every report is noise on all of them.
  const plainText = plain(renderReport(assembleReport(wellLoggedTrialInput())))
  // Specific, because the LEGEND carries a generic "…events that fall outside it"
  // sentence on every report.
  assert.ok(!/of the trial’s \d+ days fall outside it/.test(plainText))
  assert.ok(!/This report shows \d+ days of a trial that has run/.test(plainText))
})

Deno.test('B-600 — the dagger base rate shares a span with its own numerator', () => {
  // The footnote whose entire purpose is to admit the marker does not discriminate.
  // Its loop ran from `ctx.startDayIndex` — the TRIAL's first day — while
  // `symptomDayIndices` is built from `windowEvents` and can only hold in-window days.
  // Where the scope opens at the trial start the two are identical, which is why all
  // three earlier artifacts agreed and nothing caught it; on a since-visit window it
  // printed 19% (14/73) where the operative rate over the rows the dagger marks is
  // 45% (14/31). A numerator and denominator over different spans is not a rate, and
  // this one understates its own noise by 2.4× on the page where an owner's note
  // already pairs a daggered treat with a symptom.
  const input = truncatedTrialInput()
  // One off-list treat plus a symptom inside every challenge window, so the marker is
  // near-unavoidable — which is exactly the state the footnote exists to disclose.
  input.events.push(
    meal({ date: '2026-06-28', time: '16:10:00', brand: 'Home', product: 'Chicken jerky', foodItemId: 'f-jerky', foodType: 'treat', proteins: ['chicken'] }),
  )
  for (const d of ['2026-06-05', '2026-06-12', '2026-06-19', '2026-06-26', '2026-06-29']) {
    input.events.push(symptom(d))
  }
  const snap = assembleReport(input)
  const t = snap.trial!
  // The evidence span is the window here (31 d), NOT the trial's 73.
  assert.equal(t.dayCounter, 73)
  assert.equal(daysBetween(t.evidenceStartDate, t.evidenceEndDate) + 1, 31)

  // Recompute the rate by hand over the evidence span and require the report to match.
  const symptomDays = ['2026-06-05', '2026-06-12', '2026-06-19', '2026-06-26', '2026-06-29']
  let qualifying = 0
  for (let i = 0; i < 31; i++) {
    const day = dayKeyPlus(t.evidenceStartDate, i)
    if (symptomDays.some((sd) => daysBetween(day, sd) > 0 && daysBetween(day, sd) <= 14)) qualifying++
  }
  assert.equal(t.challengeMarkerBaseRatePct, Math.round((qualifying / 31) * 100))
  // And it is emphatically not the trial-span figure, which is always the smaller one
  // and always in the reassuring direction for this footnote.
  assert.ok(t.challengeMarkerBaseRatePct > Math.round((qualifying / 73) * 100))
})

Deno.test('B-600 — one half-partition: the block and the trend footnote cannot disagree', () => {
  // Two partitions of the same span, printed twenty lines apart, disagreeing:
  // "11 of 16 in the second" in the trial block against "11 of 15 d logged" in the
  // trend footnote, both about Jun 18 – Jul 2. `loggingDensity` gave the odd middle
  // day to the last half; `report.ts`'s trend partition dropped it. Neither number is
  // dangerous — but a clinical page that disagrees with itself about a figure the
  // reader can check costs the credibility of every figure they cannot.
  const snap = assembleReport(truncatedTrialInput())
  const d = snap.trial!.loggingDensity!
  const vomit = snap.symptoms.find((s) => s.type === 'vomit')!
  // Same span here (the trial's evidence range IS the window), so the two must agree
  // day for day, not merely approximately.
  assert.equal(d.meals.firstHalf.days, d.meals.lastHalf.days, 'halves are symmetric')
  assert.equal(d.meals.firstHalf.days, vomit.trendHalves!.days)
  assert.equal(d.meals.lastHalf.days, vomit.trendHalves!.days)
  // …and over the identical calendar days, not merely the same length.
  assert.equal(vomit.trendHalves!.firstStartDate, snap.trial!.evidenceStartDate)
  assert.equal(vomit.trendHalves!.lastEndDate, snap.trial!.evidenceEndDate)
  assert.equal(d.meals.firstHalf.daysLogged, snap.atAGlance.firstHalfLoggedDays)
  assert.equal(d.meals.lastHalf.daysLogged, snap.atAGlance.secondHalfLoggedDays)

  const text = plain(renderReport(snap))
  assert.ok(/Days a meal was logged: 0 of 15 in the first half of Jun 2 – Jul 2, 2026, 11 of 15 in the second/.test(text))
  assert.ok(/trend halves: Jun 2 – Jun 16, 2026 \(0 of 15 d logged\) vs Jun 18 – Jul 2, 2026 \(11 of 15 d logged\)/.test(text))

  // The excluded middle day is dropped from those two DENOMINATORS and nothing else.
  assert.equal(snap.atAGlance.loggedDays, 11)
  assert.deepEqual(snap.trial?.coverage, { daysLogged: 11, daysElapsed: 31 })
})

Deno.test('B-600 — a hand-picked window ending in the past: the identity holds', () => {
  // `adversarial-reviewer`, executed against the first cut and it BROKE it. `dayCounter`
  // is bounded at the EVIDENCE end, so it is not the trial's elapsed length whenever the
  // scope closes early — and the slice sentence, derived from it, subtracted the `after`
  // days a second time. It rendered "This report shows 1 day of a trial that has run 30
  // — 43 trial days fall after it" one clause above "Meals logged on 30 of 30 days".
  // Raw slice −13, printable only because of a `Math.max(1, …)`.
  //
  // This is the CHERRY-PICK basis — `app/report.tsx` ships a Custom range with two date
  // pickers — so the disclosure was at its most wrong exactly where it matters most.
  const input = wellLoggedTrialInput({ events: [] })
  input.dietTrials[0].startedAt = '2026-04-21'
  input.dietTrials[0].targetDurationDays = 84
  for (const d of days('2026-04-21', '2026-07-02')) {
    input.events.push(meal({ date: d, brand: 'Royal Canin', product: 'Hydrolyzed HP', foodItemId: 'f-hp', proteins: ['soy'] }))
  }
  input.requestedWindow = { startDate: '2026-04-21', endDate: '2026-05-20' }
  const snap = assembleReport(input)
  const t = snap.trial!
  assert.equal(snap.scope.basis, 'custom')
  assert.equal(t.trialDaysElapsed, 73, 'the trial has run 73 days, whatever the window shows')
  assert.deepEqual(t.trialDaysOutsideRange, { before: 0, after: 43 })
  // THE IDENTITY, asserted as one: shown + before + after === elapsed.
  const outside = t.trialDaysOutsideRange.before + t.trialDaysOutsideRange.after
  assert.equal(t.trialDaysElapsed - outside, 30)

  const text = plain(renderReport(snap))
  assert.ok(/This report shows 30 days of a trial that has run 73/.test(text))
  assert.ok(/43 trial days fall after it, outside this report’s window/.test(text))
  // The numbers must agree with the coverage sentence one clause later, which is what
  // gave the defect away.
  assert.ok(/Meals logged on 30 of 30 days/.test(text))
  assert.ok(!/a trial that has run 30/.test(text))
  assert.ok(!/This report shows 1 day/.test(text))
})

Deno.test('B-600 — the day counter says AS OF when the window closed in the past', () => {
  // `adversarial-reviewer` pass 2, executed. The fix for pass 1 stopped the slice
  // sentence deriving from `dayCounter` — and then added a clause NOMINATING it:
  // "the day counter above is the only figure here that counts it". `dayCounter` is
  // evidence-bounded, so on a hand-picked window it printed "day 30 of 84" four times
  // beside "a trial that has run 73" once, and the new sentence certified the 30.
  // 1,680 of 2,500 swept truncated configs; worst gap 45 days. Endorsing a stale
  // number by reference having just removed it by arithmetic.
  //
  // 30 is not wrong — it is the trial day AS OF the window end, which is the right
  // position for a report describing a past window. It was unlabelled.
  const input = wellLoggedTrialInput({ events: [] })
  input.dietTrials[0].startedAt = '2026-04-21'
  input.dietTrials[0].targetDurationDays = 84
  for (const d of days('2026-04-21', '2026-07-02')) {
    input.events.push(meal({ date: d, brand: 'Royal Canin', product: 'Hydrolyzed HP', foodItemId: 'f-hp', proteins: ['soy'] }))
  }
  input.requestedWindow = { startDate: '2026-04-21', endDate: '2026-05-20' }
  const snap = assembleReport(input)
  assert.equal(snap.trial!.dayCounter, 30)
  assert.equal(snap.trial!.trialDaysElapsed, 73)

  const text = plain(renderReport(snap))
  // Every rendering of the counter carries the as-of date, so none of them can be
  // read as the trial's length.
  for (const m of text.matchAll(/day 30 of 84(.{0,20})/g)) {
    assert.ok(/ as of May 20/.test(m[1]), `unlabelled counter: "day 30 of 84${m[1]}"`)
  }
  assert.ok(/day 30 of 84 as of May 20/.test(text))
  assert.ok(/a trial that has run 73/.test(text))
  // And the sentence no longer nominates it.
  assert.ok(!/the only figure here that counts it/.test(text))

  // Silent when the window runs to today, which is every `since_visit` report — the
  // shape B-600 is actually about. `dayCounter === trialDaysElapsed` there.
  const since = assembleReport(truncatedTrialInput())
  assert.equal(since.trial!.trialDaysOutsideRange.after, 0)
  assert.equal(since.trial!.dayCounter, since.trial!.trialDaysElapsed)
  assert.ok(!/ as of /.test(plain(renderReport(since)).slice(0, 4000)))
})

Deno.test('B-600 — the feeding count names the range it was counted over', () => {
  // `adversarial-reviewer` pass 2, executed. "N feedings in this report's window" is
  // false whenever the trial ended before the window closed — and that is the shape
  // `selectReportTrial` exists for (the report sent the day after completing a trial).
  // A trial that ended Jun 12 inside a window running to Jul 2 rendered "42 feedings
  // in this report's window — all 42 matched the trial diet or a permitted food"
  // while §4 of the same page listed 82 meals across two foods, 40 of them chicken
  // fed after the trial closed. An affirmative all-clear the document falsifies.
  const input = wellLoggedTrialInput({
    events: [],
    vetVisits: [{ visitedAt: '2026-05-23', clinicName: 'Riverside', vetName: 'Dr. Chen', reason: 'recheck' }],
  })
  input.dietTrials[0].startedAt = '2026-05-03'
  input.dietTrials[0].status = 'completed'
  input.dietTrials[0].completedAt = '2026-06-12'
  input.dietTrials[0].endedAt = '2026-06-12'
  for (const d of days('2026-05-03', '2026-06-12')) {
    input.events.push(meal({ date: d, brand: 'Royal Canin', product: 'Hydrolyzed HP', foodItemId: 'f-hp', proteins: ['soy'] }))
  }
  // Back on ordinary chicken kibble the day the trial ended — twice a day, in window,
  // and deliberately NOT part of the trial's evidence range.
  for (const d of days('2026-06-13', '2026-07-02')) {
    for (const time of ['07:30:00', '18:00:00']) {
      input.events.push(meal({ date: d, time, brand: 'Purina', product: 'Pro Plan Chicken', foodItemId: 'f-pp', proteins: ['chicken'] }))
    }
  }
  const snap = assembleReport(input)
  assert.ok(snap.trial!.trialDaysOutsideRange.before > 0)
  assert.equal(snap.trial!.evidenceEndDate, '2026-06-12', 'the evidence stops with the trial')

  const text = plain(renderReport(snap))
  assert.ok(!/feedings in this report’s window/.test(text))
  assert.ok(!/feedings in total/.test(text))
  // The dates, so the affirmative cannot be carried past them.
  assert.ok(/feedings (?:counted over|are counted over) May 23 – Jun 12, 2026/.test(text))
})

Deno.test('B-600 — the refusal sentence leads the callout on every rung', () => {
  // `adversarial-reviewer`, executed. Round 4's ordering was enforced only by accident:
  // the statement was suppressed on `supports`, and the canonical refusing cat happened
  // to score `supports`. B-600 moves a truncated record DOWN a rung, so the same cat on
  // a since-visit window kept its statement and it LED — "…enough to read alongside the
  // rest of the history" above "Not one rated feeding of the trial diet was finished
  // (58 of 58)". A record-quality sentence outranking a starving cat.
  const input = baseInput({
    pet: { id: 'pet-2', name: 'Mira', species: 'cat', breed: 'DSH', sex: 'female', dateOfBirth: '2018-07-01', weightKg: 4.1 },
    vetVisits: [{ visitedAt: '2026-05-20', clinicName: 'Riverside', vetName: 'Dr. Chen', reason: 'recheck' }],
    dietTrials: [
      {
        id: 'trial-2',
        foodItemId: 'f-hp',
        startedAt: '2026-05-14',
        targetDurationDays: 56,
        status: 'active',
        completedAt: null,
        endedAt: null,
        indication: 'gi',
        vetName: 'Dr. Chen',
        foodLabel: 'Royal Canin Hydrolyzed HP',
        primaryProtein: 'soy',
        proteins: ['soy'],
        allowedFoods: [TRIAL_FOOD],
      },
    ],
  })
  for (const d of days('2026-06-04', '2026-07-02')) {
    for (const time of ['07:30:00', '18:00:00']) {
      input.events.push(
        meal({ date: d, time, brand: 'Royal Canin', product: 'Hydrolyzed HP', foodItemId: 'f-hp', proteins: ['soy'], intakeRating: 'refused' }),
      )
    }
  }
  const snap = assembleReport(input)
  assert.ok(snap.trial!.trialDaysOutsideRange.before > 0, 'the visit post-dates the trial start')
  assert.notEqual(snap.trial!.interpretability, 'supports', 'and the record is no longer on the affirmative rung')

  const text = plain(renderReport(snap))
  const callout = text.slice(text.indexOf('Interpreting this record'))
  const refusal = callout.indexOf('rated feeding')
  const quality = callout.indexOf('This record covers')
  assert.ok(refusal > -1, 'the refusal sentence renders')
  assert.ok(quality === -1 || refusal < quality, 'and nothing about the record outranks it')
})

Deno.test('B-600 — a completed trial is measured against its own length, not the view', () => {
  // `adversarial-reviewer` pass 3, its highest-severity finding, and the same stale
  // counter one more layer out. B-532's "Marked complete at day N — M days short"
  // compared `dayCounter` (evidence-bounded) against the target, so a report windowed
  // to the past accused an owner of stopping early on a trial they had completed:
  // rendered "Marked complete at day 30 — 54 days short of the 84-day window" in bold,
  // three inches from its own identity row saying "Apr 21 – Jun 12 · completed" and
  // from B-600's slice sentence saying "has run 53". B-532 added that sentence because
  // a 60-second scan takes the emphasised line — and it was the emphasised line that
  // was wrong. §6.9 forbids scoring the owner even when the arithmetic is right.
  const input = wellLoggedTrialInput({ events: [] })
  input.dietTrials[0].startedAt = '2026-04-06'
  input.dietTrials[0].targetDurationDays = 56
  input.dietTrials[0].status = 'completed'
  input.dietTrials[0].completedAt = '2026-05-31'
  input.dietTrials[0].endedAt = '2026-05-31'
  input.dietTrials[0].stoppedReason = 'completed'
  input.dietTrials[0].allowedFoods = [{ ...TRIAL_FOOD, allowedFrom: '2026-04-06' }]
  for (const d of days('2026-04-06', '2026-05-31')) {
    input.events.push(meal({ date: d, brand: 'Royal Canin', product: 'Hydrolyzed HP', foodItemId: 'f-hp', proteins: ['soy'] }))
  }
  // The window closes eleven days before the trial did — the owner picked "just May".
  input.requestedWindow = { startDate: '2026-04-20', endDate: '2026-05-20' }
  const snap = assembleReport(input)
  assert.equal(snap.trial!.trialDaysElapsed, 56, 'the trial ran its full 56 days')
  assert.equal(snap.trial!.dayCounter, 45, 'the counter stops at the window')

  const text = plain(renderReport(snap))
  // It ran exactly to target, so the affirmative is the TRUE sentence here.
  assert.ok(/Ran its course — the full window was completed/.test(text))
  assert.ok(!/short of the/.test(text), 'and no shortfall is invented from the clipped counter')

  // The shortfall form still fires where it is true — same window, a trial genuinely cut short.
  const cut = wellLoggedTrialInput({ events: [] })
  cut.dietTrials[0].startedAt = '2026-04-06'
  cut.dietTrials[0].targetDurationDays = 84
  cut.dietTrials[0].status = 'completed'
  cut.dietTrials[0].completedAt = '2026-05-31'
  cut.dietTrials[0].endedAt = '2026-05-31'
  cut.dietTrials[0].stoppedReason = 'completed'
  cut.dietTrials[0].allowedFoods = [{ ...TRIAL_FOOD, allowedFrom: '2026-04-06' }]
  for (const d of days('2026-04-06', '2026-05-31')) {
    cut.events.push(meal({ date: d, brand: 'Royal Canin', product: 'Hydrolyzed HP', foodItemId: 'f-hp', proteins: ['soy'] }))
  }
  cut.requestedWindow = { startDate: '2026-04-20', endDate: '2026-05-20' }
  const cutText = plain(renderReport(assembleReport(cut)))
  assert.ok(/Marked complete at day 56 — 28 days short of the 84-day window/.test(cutText))
})

Deno.test('B-600 — the affirmative in appendix C names the range it was counted over', () => {
  // `adversarial-reviewer` pass 3, finding ②: the exact sentence pass 2 ruled false on
  // page 1, still rendering in the appendix a vet cross-checks page 1 AGAINST. "In this
  // window" is the document's reserved idiom for the REPORT window, and this count is
  // over the trial's evidence range.
  //
  // It is deliberately NOT gated on `trialDaysOutsideRange` — pass 3's finding ③ is
  // that the gate measures how much of the TRIAL the scope cuts, not how much of the
  // SCOPE the trial fails to fill, and this sentence is false on the second, which the
  // gate reads as {0,0}. This fixture is exactly that state.
  const input = wellLoggedTrialInput({
    events: [],
    vetVisits: [{ visitedAt: '2026-04-15', clinicName: 'Riverside', vetName: 'Dr. Chen', reason: 'recheck' }],
  })
  input.dietTrials[0].startedAt = '2026-04-21'
  input.dietTrials[0].status = 'completed'
  input.dietTrials[0].completedAt = '2026-06-12'
  input.dietTrials[0].endedAt = '2026-06-12'
  input.dietTrials[0].allowedFoods = [{ ...TRIAL_FOOD, allowedFrom: '2026-04-21' }]
  for (const d of days('2026-04-21', '2026-06-12')) {
    input.events.push(meal({ date: d, brand: 'Royal Canin', product: 'Hydrolyzed HP', foodItemId: 'f-hp', proteins: ['soy'] }))
  }
  // Back on chicken the day the trial ended — in the report window, outside the trial.
  for (const d of days('2026-06-13', '2026-07-02')) {
    input.events.push(meal({ date: d, brand: 'Purina', product: 'Pro Plan Chicken', foodItemId: 'f-pp', proteins: ['chicken'] }))
  }
  const snap = assembleReport(input)
  // The gate that does NOT protect this sentence.
  assert.deepEqual(snap.trial!.trialDaysOutsideRange, { before: 0, after: 0 })
  assert.equal(snap.trial!.evidenceEndDate, '2026-06-12')

  const text = plain(renderReport(snap))
  assert.ok(!/feedings logged in this window matched/.test(text))
  assert.ok(/feedings logged Apr 21 – Jun 12, 2026 matched the trial diet or a permitted food/.test(text))
  // And the page-1 tile carrying the same count at three times the type size.
  assert.ok(/All matched the trial diet or a permitted food.*Apr 21 – Jun 12, 2026/s.test(text))
})

Deno.test('B-600 — a both-ends crop says which side its excluded events fell', () => {
  // `vet-report-cold-read` round 11, blocking. The cherry-pick guard is advertised by
  // name — "shown so nothing is cropped to a good week" — and B-494's rule binds an
  // advertised guard: a zone the report teaches the reader to scan may not be left
  // under-specified, because an advertised guard reads as a complete one.
  //
  // A one-ended crop is served by a scalar; everything excluded is on the side the
  // reader can infer. A hand-picked window can crop BOTH ends, and there the same
  // sentence hides the difference between events the reader already discounts and
  // events sitting in the days after the window — which, on a completed trial reported
  // through a window closing early, is the part the trial is read on. The artifact:
  // a visible trend ending on a zero week, with the record's most recent symptom eight
  // days past the window edge and three days before the trial ended.
  const input = wellLoggedTrialInput({ events: [] })
  input.dietTrials[0].startedAt = '2026-04-06'
  input.dietTrials[0].allowedFoods = [{ ...TRIAL_FOOD, allowedFrom: '2026-04-06' }]
  for (const d of days('2026-04-06', '2026-05-31')) {
    input.events.push(meal({ date: d, brand: 'Royal Canin', product: 'Hydrolyzed HP', foodItemId: 'f-hp', proteins: ['soy'] }))
  }
  // Two before the window, three after it — including one three days before the trial ended.
  for (const d of ['2026-04-08', '2026-04-14']) input.events.push(symptom(d))
  for (const d of ['2026-05-24', '2026-05-28', '2026-05-30']) input.events.push(symptom(d))
  input.requestedWindow = { startDate: '2026-04-20', endDate: '2026-05-20' }
  const snap = assembleReport(input)
  assert.equal(snap.scope.outOfWindowSymptomCount, 5)
  assert.equal(snap.scope.outOfWindowBefore, 2)
  assert.equal(snap.scope.outOfWindowAfter, 3)

  const text = plain(renderReport(snap))
  assert.ok(/5 symptom events fall outside this window — 2 before it and 3 after it/.test(text))

  // A ONE-ENDED crop stays a scalar. The split would be noise where the reader can
  // already infer the side, and every sentence that fires on every report is one the
  // reader learns to skip.
  const oneSided = wellLoggedTrialInput({ events: [] })
  oneSided.dietTrials[0].startedAt = '2026-04-06'
  oneSided.dietTrials[0].allowedFoods = [{ ...TRIAL_FOOD, allowedFrom: '2026-04-06' }]
  for (const d of days('2026-04-06', '2026-07-02')) {
    oneSided.events.push(meal({ date: d, brand: 'Royal Canin', product: 'Hydrolyzed HP', foodItemId: 'f-hp', proteins: ['soy'] }))
  }
  for (const d of ['2026-04-08', '2026-04-14']) oneSided.events.push(symptom(d))
  oneSided.requestedWindow = { startDate: '2026-04-20', endDate: '2026-07-02' }
  const oneText = plain(renderReport(assembleReport(oneSided)))
  assert.ok(/2 symptom events fall outside this window \(most recent/.test(oneText))
  assert.ok(!/before it and/.test(oneText))
})

Deno.test('B-600 — narrowing a window may not delete the overrun disclosure', () => {
  // `adversarial-reviewer` pass 4 ⑤. `daysPastTarget` is derived from `dayCounter`, so
  // on a window that closed in the past it is 0 whenever the trial had not yet passed
  // its target BY THEN. Executed: an active 56-day trial on day 93 rendered "day 93 —
  // 37 days past the 56-day window" through a window running to today, and "day 50 of
  // 56 as of May 20" through one ending May 20. The same trial — and narrowing the
  // window deleted the report's only staleness disclosure and replaced it with an
  // on-track framing on a trial 37 days over. A floor may only ever move toward
  // disclosing more.
  //
  // Re-basing `daysPastTarget` itself is the wrong repair: "day 50 — 37 days past the
  // 56-day window" is 50 < 56 on its face. The position is as-of and correct; the
  // overrun is a fact about today, so they are two statements with their own times.
  function at(windowEnd: string | null) {
    const input = wellLoggedTrialInput({ events: [] })
    input.dietTrials[0].startedAt = '2026-04-01'
    input.dietTrials[0].targetDurationDays = 56
    input.dietTrials[0].allowedFoods = [{ ...TRIAL_FOOD, allowedFrom: '2026-04-01' }]
    for (const d of days('2026-04-01', '2026-07-02')) {
      input.events.push(meal({ date: d, brand: 'Royal Canin', product: 'Hydrolyzed HP', foodItemId: 'f-hp', proteins: ['soy'] }))
    }
    if (windowEnd) input.requestedWindow = { startDate: '2026-04-01', endDate: windowEnd }
    return assembleReport(input)
  }
  const toToday = at(null)
  assert.equal(toToday.trial!.daysPastTarget, 37)
  assert.ok(/day 93 — 37 days past the 56-day window/.test(plain(renderReport(toToday))))

  const narrowed = at('2026-05-20')
  assert.equal(narrowed.trial!.dayCounter, 50, 'the position is as of the window end')
  assert.equal(narrowed.trial!.daysPastTarget, 0, 'and it was not past target then')
  assert.equal(narrowed.trial!.trialDaysElapsed, 93, 'but the trial is 37 days over today')
  const text = plain(renderReport(narrowed))
  // The position keeps its own time; the overrun keeps its own.
  assert.ok(/day 50 of 56 as of May 20 \(now 37 days past that window\)/.test(text))
})

Deno.test('B-600 — every trial-scoped COUNT takes the scoped phrase; existentials keep theirs', () => {
  // `adversarial-reviewer` pass 4 ③/④, and the rule that stops this recurring: an
  // EXISTENTIAL claim survives a subset ("the record shows chicken in Cooper's diet
  // during the trial" is true however little of the trial the report sees, and only
  // ever escalates); a COUNT does not. Four sentences were found one round at a time
  // before the distinction was named.
  const input = truncatedTrialInput()
  // A vet-approved chew carrying a second protein, fed daily across the whole trial —
  // "what turns an allowed list from a rule into evidence".
  input.dietTrials[0].allowedFoods = [
    TRIAL_FOOD,
    { ...PERMITTED_TREAT, allowedFrom: '2026-04-21', proteins: ['soy', 'chicken'], ingredientsNotes: 'Soy, chicken by-product meal' },
  ]
  for (const d of [...days('2026-04-21', '2026-06-01'), ...days('2026-06-22', '2026-07-02')]) {
    input.events.push(meal({ date: d, time: '17:00:00', brand: 'Royal Canin', product: 'Hydrolyzed Treats', foodItemId: 'f-chew', foodType: 'treat', proteins: ['soy', 'chicken'], ingredientsNotes: 'Soy, chicken by-product meal' }))
  }
  // A feeding that names no food — excluded from both sides of the exposure ratio, so
  // its own count is the only thing standing for it (cold read round 15 asked for this
  // rendered rather than read in code).
  input.events.push(meal({ date: '2026-06-24', time: '12:40:00', brand: '', product: '', foodItemId: '' }))
  const text = plain(renderReport(assembleReport(input)))
  // THE ROW LABEL CARRIES THE SCOPE, and its sentences do not repeat it — a row headed
  // "Also during the trial" over values saying "in the 31 trial days this report
  // covers" is the label/value contradiction round 11 flagged while it was still
  // unexercised, and the in-sentence phrase also split the noun from its verb
  // ("2 logged feedings in the 31 trial days this report covers named no food").
  assert.ok(/Also in the 31 trial days this report covers/.test(text))
  assert.ok(/1 logged feeding named no food, so it is counted on neither side above/.test(text))
  assert.ok(!/Also during the trial/.test(text))
  // Every COUNT names the trial days the report covers…
  assert.ok(!/Permitted extras fed during the trial/.test(text))
  assert.ok(/Permitted extras fed in the 31 trial days this report covers/.test(text))
  assert.ok(!/Proteins fed during the trial/.test(text))
  assert.ok(/Antigen exposures in the 31 trial days this report covers/.test(text))
  assert.ok(!/Off-diet exposures during the trial/.test(text))
  // …and the doubled preposition the heading fix introduced is gone (cold read r12).
  assert.ok(!/ in in /.test(text))
})

Deno.test('B-600 — the delta may not swallow the evidence on the excluded middle day', () => {
  // `vet-report-cold-read` round 13's top finding, and it asked for exactly this
  // artifact: "generate one odd-window artifact with an event on the median day and see
  // what page 1 says. If the halves swallow it, it is blocking." Rendered, it did.
  //
  // 31-day window, halves Jun 2–16 and Jun 18–Jul 2, median Jun 17. With the record's
  // ONLY symptom event on that day the page printed "first 15 d 0 → last 15 d 0" three
  // centimetres under "1 / 31 d". Two zeroes scan as no episodes, and on this record
  // that one day is 100% of the evidence.
  //
  // The exclusion itself is right (B-532: a spare day handed to one side reintroduces
  // the bias equal halves remove). What was missing is that the page let the comparison
  // contradict the total.
  const input = truncatedTrialInput()
  input.events = input.events.filter((e) => e.type !== 'vomit')
  input.events.push(symptom('2026-06-17', 'vomit'))
  const snap = assembleReport(input)
  const v = snap.symptoms.find((s) => s.type === 'vomit')!
  assert.equal(v.count, 1)
  assert.equal(v.trendHalves!.firstCount, 0)
  assert.equal(v.trendHalves!.lastCount, 0, 'the comparison genuinely holds neither')
  assert.equal(v.trendHalves!.middleCount, 1)
  assert.equal(v.trendHalves!.middleDate, '2026-06-17')

  const text = plain(renderReport(snap))
  assert.ok(/first 15 d 0 logged 0 → last 15 d 11 logged 0/.test(text), 'the halves are unchanged')
  assert.ok(
    /1 on Jun 17 — the middle day of an odd window, counted in the total above and in neither half/.test(text),
    'and the day is named beside them',
  )

  // SILENT WHEN IT CARRIES NOTHING. A clause on every odd-window report is one the
  // reader learns to skip, and most windows have no event on the median day.
  const quiet = plain(renderReport(assembleReport(truncatedTrialInput())))
  assert.ok(!/the middle day of an odd window/.test(quiet))
})

Deno.test('B-600 — a NEGATIVE existential does not survive a subset either', () => {
  // `adversarial-reviewer` pass 5, and a hole in the rule as I first wrote it: I had
  // "an existential survives a subset; a count does not" and the missing clause is that
  // a NEGATIVE existential does not survive one either.
  //
  // Executed: a completed 56-day trial (Apr 6 – May 31) with a prednisolone course in
  // its final week, reported through a hand-picked window closing May 20.
  // `medicationOverlap` is bounded at the evidence end, so the course fell out — and
  // the document was BYTE-IDENTICAL to the same report with no medication at all. The
  // word "Prednisolone" appeared nowhere, and because the drug caveat never entered
  // `caveats`, §7.2 kept its affirmative. Reassurance-on-absence, on the confound §7
  // calls decisive: "a steroid course and a successful elimination produce the
  // identical improving curve."
  const input = wellLoggedTrialInput({ events: [] })
  input.dietTrials[0].startedAt = '2026-04-06'
  input.dietTrials[0].status = 'completed'
  input.dietTrials[0].completedAt = '2026-05-31'
  input.dietTrials[0].endedAt = '2026-05-31'
  input.dietTrials[0].allowedFoods = [{ ...TRIAL_FOOD, allowedFrom: '2026-04-06' }]
  for (const d of days('2026-04-06', '2026-05-31')) {
    input.events.push(meal({ date: d, brand: 'Royal Canin', product: 'Hydrolyzed HP', foodItemId: 'f-hp', proteins: ['soy'] }))
  }
  input.medications = [
    {
      id: 'reg-pred',
      medicationItemId: 'mi-pred',
      drugName: 'Prednisolone',
      doseAmount: '5 mg',
      route: 'oral',
      dosesPerDay: 1,
      scheduleNotes: null,
      indication: 'pruritus',
      prescribedBy: 'Dr. Chen',
      startedAt: '2026-05-24',
      targetDurationDays: null,
      status: 'ended',
      endedAt: '2026-05-31',
      isPrescription: true,
      strength: '5 mg',
    },
  ]
  input.medicationItems = [
    { id: 'mi-pred', genericName: 'prednisolone', brandName: null, strength: '5 mg', route: 'oral', isPrescription: true, form: 'tablet' },
  ]
  input.requestedWindow = { startDate: '2026-04-20', endDate: '2026-05-20' }
  const snap = assembleReport(input)
  assert.equal(snap.trial!.medicationOverlap.length, 0, 'the course is outside the examined span')

  const text = plain(renderReport(snap))
  // The absence is asserted over what was EXAMINED, never over the trial.
  assert.ok(!/overlapping the trial window/.test(text))
  assert.ok(/No medication or supplement is recorded as overlapping the 31 trial days this report covers/.test(text))

  // Untruncated, the trial IS the examined span and the original sentence is right.
  const whole = plain(renderReport(assembleReport(wellLoggedTrialInput())))
  assert.ok(/No medication or supplement is recorded as overlapping the trial window/.test(whole))
})

Deno.test('B-600 — "now past that window" is an active-trial claim', () => {
  // `adversarial-reviewer` pass 5, 9 of 351 fuzzed configs. "Now" is a present-tense
  // position and a finished trial has none — `trialDayPhrase`'s own comment says a
  // finished trial is a SPAN, not a position. Rendered: "46 days as of Mar 10 (now 12
  // days past that window), of a 56-day window. Jan 24 – Apr 1 · completed. … Ran its
  // course — the full window was completed." Three mutually contradictory claims in one
  // row, on a page whose credibility rests on not disagreeing with itself.
  const input = wellLoggedTrialInput({ events: [] })
  input.dietTrials[0].startedAt = '2026-04-06'
  input.dietTrials[0].targetDurationDays = 28
  input.dietTrials[0].status = 'completed'
  input.dietTrials[0].completedAt = '2026-05-31'
  input.dietTrials[0].endedAt = '2026-05-31'
  input.dietTrials[0].stoppedReason = 'completed'
  input.dietTrials[0].allowedFoods = [{ ...TRIAL_FOOD, allowedFrom: '2026-04-06' }]
  for (const d of days('2026-04-06', '2026-05-31')) {
    input.events.push(meal({ date: d, brand: 'Royal Canin', product: 'Hydrolyzed HP', foodItemId: 'f-hp', proteins: ['soy'] }))
  }
  input.requestedWindow = { startDate: '2026-04-20', endDate: '2026-05-06' }
  const snap = assembleReport(input)
  assert.equal(snap.trial!.status, 'completed')
  assert.ok(snap.trial!.trialDaysOutsideRange.after > 0, 'the window closed before the trial did')
  assert.ok(snap.trial!.trialDaysElapsed > 28, 'and the trial ran past its target')

  const text = plain(renderReport(snap))
  assert.ok(!/now \d+ days? past that window/.test(text))
  assert.ok(/Ran its course — the full window was completed/.test(text))
})

Deno.test('B-600 — halfPartition is symmetric, in-span, and drops only an odd middle', () => {
  for (let days = 1; days <= 400; days++) {
    const start = 20_000
    const end = start + days - 1
    const { halfDays, firstEndDayIndex, lastStartDayIndex } = halfPartition(start, end)
    assert.equal(halfDays, Math.floor(days / 2))
    assert.equal(firstEndDayIndex - start + 1, halfDays, `first half length @${days}`)
    assert.equal(end - lastStartDayIndex + 1, halfDays, `last half length @${days}`)
    // Never overlapping, always inside the span, and the gap is 1 day iff odd.
    assert.equal(lastStartDayIndex - firstEndDayIndex - 1, days % 2, `gap @${days}`)
    if (halfDays > 0) {
      assert.ok(firstEndDayIndex >= start && lastStartDayIndex <= end, `in span @${days}`)
    }
  }
})

Deno.test('B-600 — the disclosure is silent when the window spans the whole trial', () => {
  // Every first report of a trial, and the shape all three earlier artifacts have.
  // A scoping note that fires when there is nothing to scope is noise, and it would
  // also displace the refusal sentence round 4 fought to have lead the callout.
  const snap = assembleReport(wellLoggedTrialInput())
  assert.deepEqual(snap.trial?.trialDaysOutsideRange, { before: 0, after: 0 })
  const text = plain(renderReport(snap))
  assert.ok(!/of a trial that has run/.test(text))
  assert.ok(!/outside this report’s window/.test(text))
  assert.ok(/of the trial window and supports interpreting it/.test(text))
  // The feeding count names its range on EVERY report, truncated or not — "in total"
  // is gone entirely. `trialDaysOutsideRange` is the wrong predicate for a sentence
  // read in the frame of the window (adversarial pass 4 ①), and a claim that always
  // carries its own dates cannot be carried past them.
  assert.ok(!/feedings in total/.test(text))
  assert.ok(/feedings counted over Jun 1 – Jul 2, 2026/.test(text))
})

Deno.test('B-600 — a truncated report that IS well logged vouches for the window only', () => {
  // The other rung, and the dangerous one: the affirmative is the clause a busy
  // reader lifts. Same window, but the owner logged all 31 days of it — coverage
  // `supports`, and the verdict still may not reach the 42 days it never saw.
  const input = truncatedTrialInput()
  input.events = days('2026-06-02', '2026-07-02').map((d) =>
    meal({ date: d, brand: 'Royal Canin', product: 'Hydrolyzed HP', foodItemId: 'f-hp', proteins: ['soy'] }),
  )
  const snap = assembleReport(input)
  assert.equal(snap.trial?.interpretability, 'supports')
  const text = plain(renderReport(snap))
  assert.ok(/supports interpreting that window — not the trial as a whole/.test(text))
  assert.ok(!/supports interpreting it/.test(text))
  assert.ok(/This report shows 31 days of a trial that has run 73/.test(text))
  // And the feeding denominator names the window rather than claiming a total for
  // a trial it counted a third of.
  // The scope is the EVIDENCE range by name, not "this report's window" — which is
  // false whenever the trial ended before the window closed.
  assert.ok(/feedings counted over Jun 2 – Jul 2, 2026/.test(text))
  assert.ok(!/feedings in total/.test(text))
})

// ── Cold-read round 6 ────────────────────────────────────────────────────────
//
// Round 6 triaged its blockers into TRIAL-BLOCK and REPORT-WIDE at request, and
// returned 5 of each. These pin the five that are this function's to own. The
// report-wide five are filed (B-494/B-497–B-504) and gate the deploy, not the merge.

Deno.test('R6 — the scope clause names the RANGE, never "the trial’s N days"', () => {
  // Fourth attempt at this clause. Every earlier one conflated the logged OVERLAP RANGE
  // with the TRIAL: it read "This covers the trial's 43 days" three inches under a
  // headline saying "day 46 of 56", then "which extends before it" where the window and
  // the trial start on the SAME day and only the first log is later. Both halves were
  // false about the trial while true about the range.
  const input = wellLoggedTrialInput({ events: [] })
  for (const d of days('2026-06-04', '2026-07-02')) {
    input.events.push(meal({ date: d, brand: 'Royal Canin', product: 'Hydrolyzed HP', foodItemId: 'f-hp', proteins: ['soy'] }))
  }
  // Density now spans the EVIDENCE range (round 4), which here IS the report
  // window (trial-anchored scope, Jun 1 – Jul 2) — so the "narrower than the
  // window" clause correctly does NOT render: there is nothing to reconcile when
  // the spans coincide, and a clause naming an identical range would be noise.
  const text = plain(renderReport(assembleReport(input)))
  assert.ok(!/Those dates are the logged overlap range/.test(text), 'no clause when the spans coincide')
  assert.ok(!/covers the trial’s \d+ days/.test(text), 'never restates the trial length here')
  assert.ok(!/extends before it/.test(text), 'never asserts a side against the trial')

  // And when the window IS wider — a vet visit before the trial anchors rung 1 —
  // the clause fires and names the EVIDENCE span, the same days the halves above
  // it were counted over.
  const wider = wellLoggedTrialInput({
    events: [],
    vetVisits: [{ visitedAt: '2026-05-20', clinicName: 'X', vetName: 'Dr Y', reason: 'derm' }],
  })
  for (const d of days('2026-06-04', '2026-07-02')) {
    wider.events.push(meal({ date: d, brand: 'Royal Canin', product: 'Hydrolyzed HP', foodItemId: 'f-hp', proteins: ['soy'] }))
  }
  const widerText = plain(renderReport(assembleReport(wider)))
  // The dates moved INTO the halves sentence (B-600) — same span, named where the
  // numbers it bounds are, so the clause is left with only the fact the reader
  // cannot see: the charts below are drawn wider than these halves.
  assert.ok(/in the first half of Jun 1 – Jul 2, 2026/.test(widerText))
  assert.ok(/Those dates are the logged overlap range; the charts below span/.test(widerText))
  assert.ok(!/covers the trial’s \d+ days/.test(widerText))
})

Deno.test('R6 — the dagger discloses its own fire rate, not the symptom-day rate', () => {
  // A dense symptom record makes the marker near-unavoidable: on the dog artifact every
  // feeding date from May 18 to Jun 24 qualified (83%), while the footnote printed the
  // symptom-day rate (37%) — making "it marks 3 of 4 rows" read as a selective finding
  // inside the footnote that exists to say the opposite.
  const input = wellLoggedTrialInput()
  input.events.push(meal({ date: '2026-06-10', time: '15:00:00', brand: 'Zuke', product: 'Mini Naturals', foodItemId: 'f-z', foodType: 'treat', proteins: ['chicken'] }))
  // Symptoms every third day: no feeding day is more than the window from one.
  for (const d of days('2026-06-01', '2026-07-02').filter((_, i) => i % 3 === 0)) input.events.push(symptom(d))
  const snap = assembleReport(input)
  assert.ok(snap.trial!.challengeMarkerBaseRatePct >= 90, 'a dense record makes the marker near-certain')
  const text = plain(renderReport(snap))
  assert.ok(/% of days would have earned it/.test(text))
  assert.ok(!/against symptoms logged on \d+ of \d+ days in the window/.test(text))
})

Deno.test('R6 — the oral-route line says the flavour is unrecorded AND excluded from the tally', () => {
  // On a report whose whole subject is antigen exposure, "carried a flavour into Cooper
  // (NexGard)" names no protein — there is no source for one — and the antigen tally two
  // rows up silently omits these exposures, so the line flags a hazard the page's own
  // count then contradicts. Neither gap is fixable, so both are disclosed.
  const input = wellLoggedTrialInput()
  input.medicationItems = [{ id: 'mi-1', genericName: 'afoxolaner', brandName: 'NexGard', form: 'chewable' }] as ReportInput['medicationItems']
  input.doses = [
    { eventId: 'd-1', occurredAt: '2026-06-10T09:00:00Z', medicationItemId: 'mi-1', adherence: 'given', pairedEventId: null },
  ] as unknown as ReportInput['doses']
  input.events.push({ id: 'd-1', type: 'medication', occurredAt: '2026-06-10T09:00:00Z', deletedAt: null } as unknown as ReportEventInput)
  const text = plain(renderReport(assembleReport(input)))
  assert.ok(/was a chewable, which carries a flavour/.test(text))
  assert.ok(/protein it carried is not recorded anywhere/.test(text))
  assert.ok(/not in the antigen tally above/.test(text))
})

Deno.test('R6 — the exposure tile never renders a bare dash in a count grid', () => {
  // An em-dash in a count position scans as zero, and this branch is reached exactly
  // when the report has a REASON it may not state a count — a refusal, an uncontrolled
  // bowl, a below-floor record. Those are the cases where "0" is the most dangerous
  // thing the cell could imply.
  const input = wellLoggedTrialInput()
  input.feedingArrangements = [
    { id: 'fa-1', foodItemId: 'f-rival', method: 'free_choice', label: 'Purina ONE', activeFrom: '2026-06-01', activeUntil: null },
  ] as unknown as ReportInput['feedingArrangements']
  const text = plain(renderReport(assembleReport(input)))
  assert.ok(/Not countable/.test(text) || /Not stated/.test(text))
  assert.ok(/off-list food was continuously available/.test(text))
})

Deno.test('R6 — a below-floor record says "Not stated", not a dash', () => {
  const input = wellLoggedTrialInput({ events: [] })
  for (const d of days('2026-06-25', '2026-07-02')) {
    input.events.push(meal({ date: d, brand: 'Royal Canin', product: 'Hydrolyzed HP', foodItemId: 'f-hp', proteins: ['soy'] }))
  }
  const text = plain(renderReport(assembleReport(input)))
  assert.ok(!/^—$/m.test(text))
  assert.ok(/Not stated|Not countable|feedings/.test(text))
})

// ── B-529 / ruling R7 — the hydrolysed diet does not contaminate its own trial ─
//
// THE ARTIFACT THIS COMES FROM. The B-417 pre-ship cold read was handed a real
// hydrolysed-diet report and reached the WRONG CLINICAL CONCLUSION off page 1 —
// re-run the trial, where the record said proceed to rechallenge — because the
// trial food's label yields BOTH `hydrolyzed soy protein` (front of pack →
// primary_protein) and `soy` (the panel term), and a bare set difference read
// that as the prescription diet contaminating the trial it is the basis of.
//
// The fixture is the SAME product the suite already uses, carrying the protein
// pair a real extraction produces from the ingredients text it already has
// ("Hydrolysed soy protein, rice, animal fats"). Note the trial ROW's own
// primaryProtein/proteins must move with the allowed-set row: page 1's breach
// set is built from the trial row, so overriding only `allowedFoods` leaves the
// assertion vacuous — which is how the first cut of these tests passed without
// exercising the defect at all.
const HYDROLYSED_PAIR = {
  primaryProtein: 'hydrolyzed soy protein',
  proteins: ['hydrolyzed soy protein', 'soy'],
}

function hydrolysedTrialInput(over: Partial<ReportInput> = {}): ReportInput {
  const input = wellLoggedTrialInput(over)
  input.dietTrials[0] = {
    ...input.dietTrials[0],
    ...HYDROLYSED_PAIR,
    allowedFoods: [{ ...TRIAL_FOOD, ...HYDROLYSED_PAIR }],
  }
  return input
}

// ── B-530 / B-494 — the refusal lane, and the flag zone it now reaches ────────
//
// Two findings that turn out to be one mechanism, so they are fixtured together.
//
// B-530, executed by the pre-ship adversarial chair: a 21-day all-refused cat behind
// a RE-PHOTOGRAPHED BAG. Re-shooting the bag mints a new `food_items` row with a
// slightly different product name, the picker starts projecting it, and the trial's
// allowed set still points at the old id — so rung 1 misses on every subsequent
// feeding. Both refusal gates key on `role === 'primary_diet'`, which only exists
// when rung 1 matched, so the population does not degrade, it EMPTIES: the refusal
// fact went null and the 42 refused bowls of the PRESCRIBED diet re-rendered as
// owner-blamed off-diet exposures. An app action we actively encourage silenced the
// one lane built for the sickest patient in it.
//
// B-494, from the cold read of the same clinical picture: `snapshot.safetyFlags` was
// EMPTY on a cat refusing every bowl with ~7% body-weight loss, because
// `detectIntakeDecline` is a RELATIVE detector and a diet refused from day 1 never
// falls. The report teaches the reader to scan the flag zone, so silence there reads
// as a negative result.

/**
 * The counterexample as a fixture: the trial's allowed set names `f-hp` /
 * "Hydrolyzed HP" while every logged feeding names `f-hp-2` / "Hydrolyzed HP Feline".
 * A `primary_diet` row exists and matches nothing — the half-hydrated shape, not the
 * empty one.
 */
function rePhotographedBagInput(intakeRating: 'refused' | 'all' | null = 'refused'): ReportInput {
  const input = wellLoggedTrialInput({ events: [] })
  input.pet.name = 'Miso'
  input.pet.species = 'cat'
  input.pet.weightKg = 4.4
  input.dietTrials[0].status = 'abandoned'
  input.dietTrials[0].endedAt = '2026-06-21'
  input.dietTrials[0].completedAt = null
  for (const d of days('2026-06-01', '2026-06-21')) {
    for (const time of ['08:00:00', '18:00:00']) {
      input.events.push(
        meal({ date: d, time, brand: 'Royal Canin', product: 'Hydrolyzed HP Feline', foodItemId: 'f-hp-2', proteins: ['soy'], intakeRating }),
      )
    }
  }
  return input
}

Deno.test('B-529 — a hydrolysed trial food is not reported as contaminating itself', () => {
  const snap = assembleReport(hydrolysedTrialInput())
  // Page 1's shape-① breach set: the two keys name one source, at two stages of
  // processing. Was ['soy'] before the relation existed.
  assert.deepEqual(snap.diet.trial?.proteinSet.offTrial, [])
  assert.equal(snap.trial?.contamination.length, 0)

  const text = plain(renderReport(snap))
  assert.ok(!/trial food.s own label also lists/i.test(text))
  // …and the protein is not promoted into page 1's "in the diet" sentence.
  assert.ok(!/Soy in \w+.s diet during the trial/i.test(text))
  // The set itself is still rendered verbatim, so nothing is hidden from the
  // reader — the report simply stops calling the co-occurrence a contamination.
  assert.ok(/Hydrolyzed soy protein/i.test(text))
})

Deno.test('B-529 — the false self-contamination no longer suppresses §7.2', () => {
  // `render.ts` suppresses the affirmative interpretability statement whenever ANY
  // caveat applies, so a false contamination silently cost a well-logged trial the
  // one sentence it had earned. Both halves of the defect, from one root.
  const text = plain(renderReport(assembleReport(hydrolysedTrialInput())))
  assert.ok(/supports interpreting it/.test(text))
  assert.ok(!/cannot establish that the elimination was clean/.test(text))
})

Deno.test('B-529 — intact protein from ANOTHER food still breaks the same trial', () => {
  // THE SAFE DIRECTION, and the reason kinship is never applied across foods:
  // intact protein is exactly what a hydrolysed elimination trial excludes, so a
  // relation that quietened this would convert a broken trial into a clean one —
  // a worse artifact than the one it replaced. The absorption is scoped to a
  // food's OWN designated primary and cannot travel to a different food.
  const input = hydrolysedTrialInput()
  for (const d of ['2026-06-10', '2026-06-17', '2026-06-24']) {
    input.events.push(
      meal({
        date: d,
        brand: 'Generic',
        product: 'Soy Dental Chew',
        foodItemId: 'f-soy-chew',
        foodType: 'treat',
        proteins: ['soy'],
        time: '19:00:00',
      }),
    )
  }
  const snap = assembleReport(input)
  // Off the allowed list, carrying the INTACT term → rung 2 names the protein.
  const soy = snap.trial?.antigenTally.find((a) => a.protein === 'soy')
  assert.ok(soy, 'intact soy from an off-list food must still tally as an antigen')
  assert.equal(soy!.feedings, 3)
  assert.ok(snap.trial!.exposures.offDiet >= 3)
  // While the trial food itself stays clean on page 1.
  assert.deepEqual(snap.diet.trial?.proteinSet.offTrial, [])
})

// ── B-529 ①/② — the adversarial pass's blocking pair, end to end ─────────────
//
// The first cut of R7(c) silenced the RUNG-1 permitted antigen list on a global
// flag and disclosed the silence only on the owner's card. Executed against it,
// a duck trial with two vet-approved chicken chews a day rendered an EMPTY
// antigen tally under a bold "All N matched the trial diet or a permitted food",
// with nothing on the page saying the check had been switched off. That is
// reassurance on absence, on the artifact a vet acts on.
function pausedArmTrialInput(): ReportInput {
  const input = wellLoggedTrialInput()
  input.dietTrials[0] = {
    ...input.dietTrials[0],
    primaryProtein: 'duck',
    proteins: ['duck'],
    allowedFoods: [
      { ...TRIAL_FOOD, foodItemId: 'f-duck', foodLabel: 'RC Duck kibble', primaryProtein: 'duck', proteins: ['duck'] },
      // The row missing its designation — the whole trigger.
      { ...TRIAL_FOOD, foodItemId: 'f-wet', foodLabel: 'RC Duck wet', primaryProtein: null, proteins: ['duck'] },
      { ...PERMITTED_TREAT, foodItemId: 'f-chew', foodLabel: 'Dental Chew', brand: 'Generic', productName: 'Dental Chew', primaryProtein: 'chicken', proteins: ['chicken'], ingredientsNotes: 'Chicken, glycerin, gelatin, water' },
    ],
  }
  input.events = input.events.map((e) =>
    e.meal ? { ...e, meal: { ...e.meal, foodItemId: 'f-duck', proteins: ['duck'] } } : e,
  )
  for (const d of ['2026-06-05', '2026-06-12', '2026-06-19', '2026-06-26']) {
    input.events.push(
      meal({ date: d, brand: 'Generic', product: 'Dental Chew', foodItemId: 'f-chew', foodType: 'treat', proteins: ['chicken'], time: '20:00:00' }),
    )
  }
  // THE UNDESIGNATED FOOD IS ACTUALLY FED. Without this nothing is ever silenced
  // — every feeding is a rung-1 hit on a designated food — and no disclosure is
  // owed, which is the noise case the fourth pass measured. A fixture that
  // asserted a disclosure here was asserting the over-fire, not the behaviour.
  for (const d of ['2026-06-07', '2026-06-14', '2026-06-21']) {
    input.events.push(
      meal({ date: d, brand: 'Royal Canin', product: 'Duck wet', foodItemId: 'f-wet', proteins: ['duck', 'duck liver'], time: '12:00:00' }),
    )
  }
  return input
}

Deno.test('B-529 ① — a vet-approved chicken chew keeps its antigen row when another trial row is undesignated', () => {
  const snap = assembleReport(pausedArmTrialInput())
  const chicken = snap.trial?.antigenTally.find((a) => a.protein === 'chicken')
  assert.ok(chicken, 'the chew exposures must survive the silence rule')
  assert.equal(chicken!.feedings, 4)
  assert.equal(chicken!.fromPermitted, 4)
  const text = plain(renderReport(snap))
  assert.ok(/Chicken/.test(text))
})

Deno.test('B-529 ② — the report says WHY the antigen check is short, and withholds the clean claim', () => {
  const snap = assembleReport(pausedArmTrialInput())
  assert.deepEqual(snap.trial?.antigenAttributionPaused, ['RC Duck wet'])
  // The affirmative sentence must not compose with a dark arm.
  assert.equal(snap.trial?.mayClaimAllMatched, false)

  const text = plain(renderReport(snap))
  assert.ok(/Antigen check paused/.test(text))
  assert.ok(/RC Duck wet/.test(text))
  assert.ok(/no protein on file that names a source/.test(text))
  // The gap is named as a gap in the RECORD, never as a finding about the pet.
  assert.ok(/not a finding about the animal/.test(text))
  assert.ok(!/All \d+ matched/.test(text))
})

Deno.test('B-529 ③ — the disclosure is RANGE-anchored, so a swapped-out food still explains its gap', () => {
  // Membership is dated: an undesignated trial food withdrawn mid-trial leaves a
  // hole in attribution that a `today`-anchored check cannot see, because the row
  // is no longer in force. Executed on the first cut: day-5 feedings silenced,
  // day-25 attributed, and no pause sentence anywhere.
  const input = pausedArmTrialInput()
  input.dietTrials[0].allowedFoods = input.dietTrials[0].allowedFoods!.map((f) =>
    f.foodItemId === 'f-wet' ? { ...f, allowedUntil: '2026-06-10' } : f,
  )
  // Fed on day 7, inside its membership; withdrawn on day 10. A `today`-anchored
  // check cannot see that row at all by the time the report is generated.
  const snap = assembleReport(input)
  assert.deepEqual(snap.trial?.antigenAttributionPaused, ['RC Duck wet'])
  assert.ok(/Antigen check paused/.test(plain(renderReport(snap))))
})

// ── B-529 — the SECOND adversarial pass's two breaks ─────────────────────────
//
// The first repair wired `mayClaimAllMatched` and anchored the disclosure on the
// clipped range head. Both were incomplete, and both were executed against.

Deno.test('B-529 §7.2 — a dark antigen arm caveats the bottom line, like a known contamination does', () => {
  // The inversion: the record with a KNOWN contamination said "cannot establish
  // that the elimination was clean", while the record with an UNKNOWN one —
  // strictly less known — still said "supports interpreting it". The more
  // ignorant state was getting the more affirmative sentence, on the one line a
  // vet reads for the bottom line.
  const snap = assembleReport(pausedArmTrialInput())
  const text = plain(renderReport(snap))
  assert.ok(!/supports interpreting it/.test(text))
  assert.ok(/no protein on file that names a source/.test(text))
  assert.ok(/cannot be confirmed clean from this record/.test(text))
})

Deno.test('B-529 — the disclosure covers the SAME range the silence does', () => {
  // The silence runs from `exposureStart` (the scope head), the disclosure ran
  // from `startDayIndex` (the first-logged clip). A back-dated trial — the spec's
  // own "normal vet-directed setup" — with the undesignated food on the list only
  // during the untracked head therefore silenced antigens there and explained
  // nothing. Executed: no antigen row AND no pause row on the same page.
  const input = wellLoggedTrialInput()
  input.dietTrials[0] = {
    ...input.dietTrials[0],
    startedAt: '2026-05-20',
    primaryProtein: 'duck',
    proteins: ['duck'],
    allowedFoods: [
      { ...TRIAL_FOOD, foodItemId: 'f-duck', foodLabel: 'RC Duck kibble', allowedFrom: '2026-05-20', primaryProtein: 'duck', proteins: ['duck'] },
      // On the list only inside the untracked head, then withdrawn.
      { ...TRIAL_FOOD, foodItemId: 'f-wet', foodLabel: 'Head-only Wet', allowedFrom: '2026-05-20', allowedUntil: '2026-05-25', primaryProtein: null, proteins: ['duck'] },
    ],
  }
  input.events = input.events.map((e) =>
    e.meal ? { ...e, meal: { ...e.meal, foodItemId: 'f-duck', proteins: ['duck'] } } : e,
  )
  input.events.push(
    meal({ date: '2026-05-22', brand: 'Generic', product: 'Chicken Treat', foodItemId: 'f-ct', foodType: 'treat', proteins: ['chicken'], time: '18:00:00' }),
  )
  const snap = assembleReport(input)
  // Whatever the arm does in the head, the page must not be silent about it.
  const named = (snap.trial?.antigenTally ?? []).some((a) => a.protein === 'chicken')
  const disclosed = (snap.trial?.antigenAttributionPaused ?? []).length > 0
  assert.ok(named || disclosed, 'an antigen is either named or its absence is explained — never neither')
  const text = plain(renderReport(snap))
  assert.ok(/Chicken/.test(text) || /Antigen check paused/.test(text))
})

Deno.test('B-529 — a bare process word is not a designation (CE-9)', () => {
  // `canonicalizeProtein('hydrolyzed') === 'hydrolyzed'`, so a bare-process
  // primary used to pass as characterized — and then SANCTIONED CHICKEN for the
  // whole library off its own panel, so an intact-chicken chew on a hydrolysed
  // trial classified clean with no disclosure. Pre-existing, but it defeated
  // R7(c) on the exact diet class the ruling is about.
  const input = wellLoggedTrialInput()
  input.dietTrials[0] = {
    ...input.dietTrials[0],
    primaryProtein: 'hydrolyzed',
    proteins: ['hydrolyzed', 'chicken', 'soy'],
    allowedFoods: [
      { ...TRIAL_FOOD, foodItemId: 'f-hp', foodLabel: 'Process Diet', primaryProtein: 'hydrolyzed', proteins: ['hydrolyzed', 'chicken', 'soy'] },
    ],
  }
  input.events.push(
    meal({ date: '2026-06-15', brand: 'Generic', product: 'Chicken Chew', foodItemId: 'f-cc', foodType: 'treat', proteins: ['chicken'], time: '18:00:00' }),
  )
  const snap = assembleReport(input)
  assert.deepEqual(snap.trial?.antigenAttributionPaused, ['Process Diet'])
  assert.equal(snap.trial?.mayClaimAllMatched, false)
  const text = plain(renderReport(snap))
  assert.ok(/Antigen check paused/.test(text))
  assert.ok(!/supports interpreting it/.test(text))
})

// ── B-529 — the THIRD adversarial pass's findings ────────────────────────────

Deno.test('B-529 — appendix C never asserts an all-clear on a feeding nothing checked', () => {
  // Executed pre/post on byte-identical input by the third pass: a correct
  // `Chicken ×5 / "Protein not in the trial diet"` became
  // `[] / "its label carries nothing the trial diet does not"`. Three routes
  // reach rung 3, not two, and the third one ("we did not check") had no copy.
  const input = wellLoggedTrialInput()
  input.dietTrials[0] = {
    ...input.dietTrials[0],
    primaryProtein: 'hydrolyzed',
    proteins: ['hydrolyzed'],
    allowedFoods: [
      { ...TRIAL_FOOD, foodItemId: 'f-hp', foodLabel: 'Process Diet', primaryProtein: 'hydrolyzed', proteins: ['hydrolyzed'] },
    ],
  }
  for (const d of ['2026-06-03', '2026-06-10', '2026-06-17']) {
    input.events.push(
      meal({ date: d, brand: 'Generic', product: 'Chicken Chew', foodItemId: 'f-cc', foodType: 'treat', proteins: ['chicken'], time: '18:00:00' }),
    )
  }
  const text = plain(renderReport(assembleReport(input)))
  assert.ok(!/carries nothing the trial diet does not/.test(text))
  assert.ok(/not checked against it/.test(text))
})

Deno.test('B-529 — the paused disclosure and the sanctioned set use ONE predicate', () => {
  // The third pass found the split: isUncharacterizedTrialDiet had moved to
  // proteinSourceBase while sanctionedProteinsOn and trialContamination still
  // used canonicalizeProtein. The page then printed "no main protein on file"
  // and "the trial diet also lists Chicken and Soy" ONE ROW APART — R7's own
  // defect #1, computed from the comparator the row above disclaims.
  const input = wellLoggedTrialInput()
  input.dietTrials[0] = {
    ...input.dietTrials[0],
    primaryProtein: 'hydrolyzed',
    proteins: ['hydrolyzed', 'chicken', 'soy'],
    allowedFoods: [
      { ...TRIAL_FOOD, foodItemId: 'f-hp', foodLabel: 'RC Hydrolyzed HP', primaryProtein: 'hydrolyzed', proteins: ['hydrolyzed', 'chicken', 'soy'] },
    ],
  }
  const snap = assembleReport(input)
  assert.equal(snap.trial?.contamination.length, 0, 'a food we cannot characterize cannot also be accused')
  const text = plain(renderReport(snap))
  assert.ok(!/Label contamination/.test(text))
})

Deno.test('B-529 — a clean trial does NOT lose its read to a row nothing was fed near', () => {
  // The noise the third pass measured: membership overlap alone made a
  // fully-logged, zero-off-diet trial withhold its clean read for its whole life
  // because one allowed row sat on the list for a day with no feeding near it.
  const input = wellLoggedTrialInput()
  input.dietTrials[0] = {
    ...input.dietTrials[0],
    primaryProtein: 'duck',
    proteins: ['duck'],
    allowedFoods: [
      { ...TRIAL_FOOD, foodItemId: 'f-duck', foodLabel: 'RC Duck', primaryProtein: 'duck', proteins: ['duck'] },
      // In force for one day, before any logging, never fed.
      { ...TRIAL_FOOD, foodItemId: 'f-ghost', foodLabel: 'Ghost Row', allowedFrom: '2026-06-01', allowedUntil: '2026-06-01', primaryProtein: null, proteins: [] },
    ],
  }
  input.events = input.events
    .filter((e) => e.occurredAt >= '2026-06-05')
    .map((e) => (e.meal ? { ...e, meal: { ...e.meal, foodItemId: 'f-duck', proteins: ['duck'] } } : e))
  const snap = assembleReport(input)
  assert.deepEqual(snap.trial?.antigenAttributionPaused, [])
  assert.ok(!/Antigen check paused/.test(plain(renderReport(snap))))
})

Deno.test('B-529 — page 1 and appendix C count the same exposures', () => {
  // Third range: the adapter walked from the CLIPPED head while the aggregates
  // counted from the scope head, so page 1 could say "1 did not — dates in
  // appendix C" over an empty appendix C.
  const input = wellLoggedTrialInput()
  input.dietTrials[0] = {
    ...input.dietTrials[0],
    startedAt: '2026-06-01',
    primaryProtein: 'duck',
    proteins: ['duck'],
    allowedFoods: [{ ...TRIAL_FOOD, foodItemId: 'f-duck', foodLabel: 'RC Duck', primaryProtein: 'duck', proteins: ['duck'] }],
  }
  // Logging starts late; one off-diet treat sits in the untracked head.
  input.events = input.events
    .filter((e) => e.occurredAt >= '2026-06-08')
    .map((e) => (e.meal ? { ...e, meal: { ...e.meal, foodItemId: 'f-duck', proteins: ['duck'] } } : e))
  input.events.push(
    meal({ date: '2026-06-03', brand: 'Generic', product: 'Beef Treat', foodItemId: 'f-bt', foodType: 'treat', proteins: ['beef'], time: '18:00:00' }),
  )
  const snap = assembleReport(input)
  const offDiet = snap.trial?.exposures.offDiet ?? 0
  const rows = snap.trial?.exposures.items.length ?? 0
  assert.equal(offDiet, rows, 'the count page 1 states must equal the rows appendix C can show')
})

// ── B-529 — the FOURTH adversarial pass's blocking case ──────────────────────
Deno.test('B-529 — a primary_diet MEMBERSHIP GAP darkens the arm, and the page says so', () => {
  // The arm goes dark TWO ways: an uncharacterized trial food, and an EMPTY
  // sanctioned set — which is what a membership gap produces. The previous cut
  // derived the disclosure from a proxy for the first, so the gap silenced real
  // exposures with no paused row, no caveat, and the affirmative clean sentence
  // still in bold. Migration 040's own rule makes the gap reachable: "removing a
  // food is an UPDATE, re-adding it later is a NEW ROW with a later allowed_from".
  const input = wellLoggedTrialInput()
  input.dietTrials[0] = {
    ...input.dietTrials[0],
    primaryProtein: 'duck',
    proteins: ['duck'],
    allowedFoods: [
      { ...TRIAL_FOOD, foodItemId: 'f-duck', foodLabel: 'RC Duck', allowedFrom: '2026-06-01', allowedUntil: '2026-06-10', primaryProtein: 'duck', proteins: ['duck'] },
      // Re-added after a four-day gap — a NEW ROW, per migration 040.
      { ...TRIAL_FOOD, foodItemId: 'f-duck2', foodLabel: 'RC Duck', allowedFrom: '2026-06-15', primaryProtein: 'duck', proteins: ['duck'] },
    ],
  }
  input.events = input.events.map((e) =>
    e.meal ? { ...e, meal: { ...e.meal, foodItemId: 'f-duck', proteins: ['duck'] } } : e,
  )
  // A permitted-looking chicken chew fed straight through the gap.
  for (const d of ['2026-06-11', '2026-06-12', '2026-06-13', '2026-06-14']) {
    input.events.push(
      meal({ date: d, brand: 'Generic', product: 'Chicken Chew', foodItemId: 'f-cc', foodType: 'treat', proteins: ['chicken'], time: '19:00:00' }),
    )
  }
  const snap = assembleReport(input)

  // The arm WAS dark, and the gate reads the flag rather than the (empty) label list.
  assert.equal(snap.trial?.antigenArmDark, true)
  assert.equal(snap.trial?.mayClaimAllMatched, false)

  const text = plain(renderReport(snap))
  // The unlabelled variant: there is no allowed row to name during a gap.
  assert.ok(/Antigen check paused/.test(text))
  assert.ok(/no trial diet was recorded on the allowed list/.test(text))
  assert.ok(!/supports interpreting it/.test(text))
  // And appendix C's "(see above)" now has an "above" to point at.
  if (/not checked against it/.test(text)) {
    assert.ok(/Antigen check paused/.test(text))
  }
})

Deno.test('B-529 — appendix C is captioned with the range its own rows come from', () => {
  // The range unification fixed "page 1 says 1, appendix shows 0" and introduced
  // the mirror defect: a row dated Jun 3 under a caption reading "Jun 8 – Jul 2".
  // Coverage is clipped to the first logged day; exposures are not. Two questions,
  // two dates.
  const input = wellLoggedTrialInput()
  input.dietTrials[0] = {
    ...input.dietTrials[0],
    startedAt: '2026-06-01',
    primaryProtein: 'duck',
    proteins: ['duck'],
    allowedFoods: [{ ...TRIAL_FOOD, foodItemId: 'f-duck', foodLabel: 'RC Duck', primaryProtein: 'duck', proteins: ['duck'] }],
  }
  input.events = input.events
    .filter((e) => e.occurredAt >= '2026-06-08')
    .map((e) => (e.meal ? { ...e, meal: { ...e.meal, foodItemId: 'f-duck', proteins: ['duck'] } } : e))
  input.events.push(
    meal({ date: '2026-06-03', brand: 'Generic', product: 'Beef Treat', foodItemId: 'f-bt', foodType: 'treat', proteins: ['beef'], time: '18:00:00' }),
  )
  const snap = assembleReport(input)
  // The exposure caption covers the row; the coverage head stays clipped.
  //
  // B-529 introduced `exposureRangeStartDate` for this, clipping the HEAD only.
  // B-422 (#513) then shipped `evidenceStartDate`/`evidenceEndDate`, which clip
  // BOTH ends for the same reason — so the narrower field was dropped at the
  // merge and this assertion moved onto the general one. The invariant being
  // pinned is unchanged: a caption may never exclude a row inside its own table.
  assert.equal(snap.trial?.evidenceStartDate, '2026-06-01')
  assert.equal(snap.trial?.rangeStartDate, '2026-06-08')
})

Deno.test('B-530 — a re-photographed bag no longer silences the refusal lane', () => {
  const snap = assembleReport(rePhotographedBagInput('refused'))
  assert.equal(snap.trial?.allowedSetUnavailable, true, 'the primary row matches nothing across 42 feedings')
  // THE FACT SURVIVES, over the wider population, and says so.
  assert.ok(snap.trial?.rangeRefusal, 'the refusal fact is not null')
  assert.equal(snap.trial?.rangeRefusal?.population, 'meal_record')
  assert.equal(snap.trial?.rangeRefusal?.refusedFeedings, 42)
  assert.equal(snap.trial?.rangeRefusal?.ratedFeedings, 42)
  assert.equal(snap.trial?.rangeRefusal?.days, 21)
  // And the affirmative claim stays withheld, exactly as it was before.
  assert.equal(snap.trial?.mayClaimAllMatched, false)
  assert.equal(snap.trial?.mayStateRecordClean, false)
})

Deno.test('B-530 — the wide population never names a diet the app could not identify', () => {
  const text = plain(renderReport(assembleReport(rePhotographedBagInput('refused'))))
  assert.ok(/42 of 42 rated meals were left unfinished/.test(text))
  // The escalation is identical; the ATTRIBUTION is not available, and the report says so
  // rather than borrowing the narrow sentence. Asserting the absence matters as much as
  // the presence: a fabricated attribution on a vet's artifact is not a copy nit.
  assert.ok(!/rated feedings of the trial diet/.test(text), 'no identity is asserted')
  assert.ok(/could not be matched to the trial|not be matched to the foods on the trial/i.test(text))
  // And the refused bowls are not re-rendered as an owner-blamed adherence failure.
  assert.ok(!/matched, \d+ did not/.test(text))
  assert.ok(!/0 matched/.test(text))
})

Deno.test('B-530 — when identity DOES resolve, the narrow population still speaks', () => {
  // The fallback must be reachable only from the degraded state. A trial whose bag was
  // never re-photographed keeps the named finding, which is the more useful one.
  const input = wellLoggedTrialInput({ events: [] })
  input.pet.species = 'cat'
  for (const d of days('2026-06-01', '2026-06-21')) {
    for (const time of ['08:00:00', '18:00:00']) {
      input.events.push(
        meal({ date: d, time, brand: 'Royal Canin', product: 'Hydrolyzed HP', foodItemId: 'f-hp', proteins: ['soy'], intakeRating: 'refused' }),
      )
    }
  }
  const snap = assembleReport(input)
  assert.equal(snap.trial?.allowedSetUnavailable, false)
  assert.equal(snap.trial?.rangeRefusal?.population, 'trial_diet')
  const text = plain(renderReport(snap))
  assert.ok(/rated feedings of the trial diet were left unfinished/.test(text))
  assert.ok(!/could not be matched/i.test(text))
})

Deno.test('B-530/R1a — an owner who never rates intake is never told her cat is not eating', () => {
  // The fallback widens the POPULATION, never the evidence bar. Absence of ratings must
  // not alarm in either population, and this is the fixture that would break first if the
  // wide counters ever started counting unrated bowls.
  const snap = assembleReport(rePhotographedBagInput(null))
  assert.equal(snap.trial?.rangeRefusal, null)
  assert.equal(snap.trial?.trialDietRefusal, null)
  assert.equal(snap.safetyFlags.filter((f) => f.kind === 'trial_diet_refusal').length, 0)
  const text = plain(renderReport(snap))
  assert.ok(!/left unfinished/.test(text))
})

Deno.test('B-530/R1a — a pet that EATS through a broken identity raises nothing', () => {
  const snap = assembleReport(rePhotographedBagInput('all'))
  assert.equal(snap.trial?.rangeRefusal, null)
  assert.equal(snap.safetyFlags.filter((f) => f.kind === 'trial_diet_refusal').length, 0)
})

Deno.test('B-494 — the refusing cat reaches the safety band', () => {
  const input = rePhotographedBagInput('refused')
  input.weightChecks = [
    { eventId: 'w1', weightKg: 4.4, occurredAt: at('2026-06-01', '15:00:00') },
    { eventId: 'w2', weightKg: 4.1, occurredAt: at('2026-06-21', '15:00:00') },
  ]
  const snap = assembleReport(input)
  const flag = snap.safetyFlags.find((f) => f.kind === 'trial_diet_refusal')
  assert.ok(flag, 'the flag zone is not silent on the canonical feline-anorexia record')
  const text = plain(renderReport(snap))
  const aboveTrialBlock = text.slice(0, text.indexOf('Diet trial'))
  assert.ok(/flags for review/i.test(aboveTrialBlock))
  assert.ok(/Diet not eaten/.test(aboveTrialBlock))
  // The feline clock is the reason this lane exists — `detectIntakeDecline` is blind here.
  assert.ok(/hepatic-lipidosis risk window/.test(aboveTrialBlock))
  assert.ok(/about 7% of body weight/.test(aboveTrialBlock), 'composed with the weight, above the fold')
  // NEVER a preference frame. Decline is frequently a disease signal, and a prescription
  // diet is not a food the animal chose.
  assert.ok(/not a preference/.test(text))
  assert.ok(!/\bpicky|fussy|doesn.t like|to taste\b/i.test(aboveTrialBlock))
  // Presence-only: the legend teaches the zone covers this lane, and still refuses the
  // all-clear reading of an empty zone.
  assert.ok(/a prescribed diet going uneaten/.test(text))
  assert.ok(/never shown as an .all clear/i.test(text))
})

Deno.test('B-494 — the owner-declared refusal fires the lane with no ratings at all', () => {
  // The commonest shape after an owner gives up: she stops rating intake and answers
  // "wouldn't eat it" at completion. That IS logged evidence — her own answer — so it is
  // not the R1a case, and the report already treats it as decisive one section down.
  const input = rePhotographedBagInput(null)
  input.dietTrials[0].stoppedReason = 'refused'
  const snap = assembleReport(input)
  const flag = snap.safetyFlags.find((f) => f.kind === 'trial_diet_refusal')
  assert.ok(flag)
  assert.equal(flag?.kind === 'trial_diet_refusal' ? flag.refusal : undefined, null, 'no counts are invented')
  const text = plain(renderReport(snap))
  assert.ok(/The owner ended this trial because the pet would not eat the diet/.test(text))
})

Deno.test('B-494 — the refusal lane does not suppress, and is not suppressed by, intake decline', () => {
  // Two findings over two populations, and the ruling turned on the zone never going
  // quiet. A pet whose relative decline ALSO fires keeps both rows.
  const input = rePhotographedBagInput('refused')
  const snap = assembleReport(input)
  const kinds = snap.safetyFlags.map((f) => f.kind)
  assert.ok(kinds.includes('trial_diet_refusal'))
  // Ordering: the refusal sits with the intake family, above chronicity/worsening.
  const refusalAt = kinds.indexOf('trial_diet_refusal')
  const chronicAt = kinds.indexOf('chronicity')
  if (chronicAt >= 0) assert.ok(refusalAt < chronicAt, 'the intake family leads')
})

Deno.test('B-530 — the trial-scoped weight fact no longer rides the refusal branch', () => {
  // It used to be pushed from INSIDE `exposureSentences`' refusal branch, so every
  // identity miss that silenced the refusal lane silenced the weight line too and the two
  // failures compounded into the quietest page over the sickest patient. A weight change
  // measured over the trial is worth stating on any branch.
  const input = wellLoggedTrialInput()
  input.weightChecks = [
    { eventId: 'w1', weightKg: 31.0, occurredAt: at('2026-06-02', '15:00:00') },
    { eventId: 'w2', weightKg: 29.5, occurredAt: at('2026-07-01', '15:00:00') },
  ]
  const snap = assembleReport(input)
  assert.equal(snap.trial?.rangeRefusal, null, 'no refusal on this record')
  assert.equal(snap.safetyFlags.filter((f) => f.kind === 'trial_diet_refusal').length, 0)
  const text = plain(renderReport(snap))
  assert.ok(/Weight fell to 29\.50 kg \(65\.0 lb\) on Jul 1, 2026[^.]*, from 31\.00 kg \(68\.3 lb\) on Jun 2, 2026/.test(text), 'the weight fact renders without a refusal')
  assert.ok(/Weight fell to [^—]*— about 5% of body weight/.test(text))
})

// ── B-531 — the G2 leak on `allowedSetUnavailable`, and R2's rename ───────────

Deno.test('B-531 — a trial with a dark permit set never renders the banned negative claim', () => {
  // With a trial in-window and no usable allowed list, all three count branches suppress
  // themselves and the page fell through to "None logged in this window." / "No off-diet
  // exposures logged in this window." / "0 off-diet exposures" — the negative claim §5.2
  // deletes from the product at every coverage, on every surface, asserted about a check
  // that never ran. The code's own unreachability comment omitted this sub-state.
  const input = wellLoggedTrialInput()
  input.dietTrials[0].allowedFoods = []
  const snap = assembleReport(input)
  assert.equal(snap.trial?.allowedSetUnavailable, true)
  assert.equal(snap.diet.treats.count, 0, 'and nothing to push a line for')
  assert.equal(snap.diet.humanFood.count, 0)
  const text = plain(renderReport(snap))
  // Scoped to the Off-diet row: "None logged in this window." is also the honest
  // Medication line on a report with no drugs, and that one is a different claim.
  assert.ok(!/Off-dietNone logged in this window/.test(text))
  assert.ok(!/No off-diet exposures logged/.test(text))
  assert.ok(!/\b0 off-diet exposures?\b/.test(text))
  // What it says instead: the check did not run, and where the record is.
  assert.ok(/No allowed-food list is recorded for this trial, so no feeding in this window has been checked against one/.test(text))
  assert.ok(/This report has no allowed-food list for the trial/.test(text))
})

Deno.test('B-531/R2 — a no-trial report drops off-diet vocabulary for what it lists', () => {
  // R2: G2's jurisdiction is trial reports — and a monitoring report should not use
  // "off-diet" at all, because there is no diet to be off. The section names what it
  // lists, and its empty line is record-scoped under that heading.
  const input = baseInput({
    events: [...days('2026-06-01', '2026-06-20').map((d) => meal({ date: d, brand: 'Acme', product: 'Kibble', foodItemId: 'f-k', proteins: ['chicken'] })), symptom('2026-06-10')],
  })
  const text = plain(renderReport(assembleReport(input)))
  assert.ok(/Treats & table food/.test(text))
  assert.ok(!/Off-diet load/.test(text))
  assert.ok(!/No off-diet exposures logged in this window/.test(text))
  assert.ok(/No treats or table food are recorded in this window/.test(text))
})

// ── Adversarial round 2 — the four breaks the first cut shipped ──────────────
//
// `adversarial-reviewer` returned FAIL on the first cut of this PR. Each test below
// is one of its executed counterexamples, pinned so the repair cannot silently rot.

Deno.test('ADV① KNOWN LIMIT — a PARTIAL identity miss still silences the band (B-579)', () => {
  // ⚠️ THIS TEST PINS A GAP, NOT A FIX, and it is the most important thing in this file
  // to read before widening the fallback. `adversarial-reviewer` round 1 found this
  // record: the seven days the cat ate before the bag was re-shot keep
  // `allowedSetUnavailable` FALSE, so the fallback never engages and the band is empty
  // over ~7% body-weight loss. Round 2 then broke the obvious repair (choosing the
  // population per window, on `narrow.recentRated > 0`) three separate ways — it moved
  // the veto into the 14-day window where a newly-refusing cat actually lives, it turned
  // the selector into a RATING-PRESENCE test that routed the feline lipidosis escalation
  // onto a rival food for an owner who logs the prescription unrated, and it let the two
  // refusal facts come from different populations, which the report then rendered ~9x
  // quieter than the owner's own card.
  //
  // The two directions are not reconcilable without knowing which food was the trial
  // diet: 2 matched feedings beside 24 unmatched refused ones WANTS the fallback, and 64
  // matched unrated ones beside 3 unmatched refused ones does not.
  //
  // ⚠️ OWNER CORRECTED 2026-07-29 (B-529's own PR, #507). This comment said "That is
  // B-529", and it is not: R7 scoped B-529 to PROTEIN identity — the hydrolyzed↔intact
  // derived-from relation, the primary↔set write invariant, the antigen silence rule —
  // and it shipped with none of it touching FOOD identity. What this gap needs is
  // knowing which `food_items` row was the trial diet when the bag was re-shot, which is
  // a different problem in a different column. The two were adjacent in the pre-ship
  // review's §0 verdict ("food-identity resolution feeding the predicate") and got
  // conflated there. **Sole owner is B-579**; this test flips when THAT lands, and B-529
  // closing does not move it.
  const input = wellLoggedTrialInput({ events: [] })
  input.pet.name = 'Miso'
  input.pet.species = 'cat'
  input.pet.weightKg = 4.4
  input.dietTrials[0].status = 'abandoned'
  input.dietTrials[0].endedAt = '2026-06-28'
  input.dietTrials[0].completedAt = null
  // Days 1–7: the original library row, and she eats.
  for (const d of days('2026-06-01', '2026-06-07')) {
    input.events.push(meal({ date: d, brand: 'Royal Canin', product: 'Hydrolyzed HP', foodItemId: 'f-hp', proteins: ['soy'], intakeRating: 'all' }))
  }
  // Days 8–28: the bag is re-photographed, and she refuses every bowl.
  for (const d of days('2026-06-08', '2026-06-28')) {
    for (const time of ['08:00:00', '18:00:00']) {
      input.events.push(meal({ date: d, time, brand: 'Royal Canin', product: 'Hydrolyzed HP Feline', foodItemId: 'f-hp-2', proteins: ['soy'], intakeRating: 'refused' }))
    }
  }
  input.weightChecks = [
    { eventId: 'w1', weightKg: 4.4, occurredAt: at('2026-06-01', '15:00:00') },
    { eventId: 'w2', weightKg: 4.1, occurredAt: at('2026-06-28', '15:00:00') },
  ]
  const snap = assembleReport(input)
  assert.equal(snap.trial?.allowedSetUnavailable, false, 'seven feedings DID match, so the gate stays shut')
  assert.equal(snap.trial?.trialDietRefusal, null, 'KNOWN LIMIT — flip me when B-529 lands')
  assert.equal(snap.trial?.rangeRefusal, null, 'KNOWN LIMIT — flip me when B-529 lands')
  assert.equal(
    snap.safetyFlags.filter((f) => f.kind === 'trial_diet_refusal').length,
    0,
    'KNOWN LIMIT — the band is empty on this patient, which is what B-529 has to fix',
  )
  // What DOES still reach the page, and why this is a gap rather than a regression: the
  // weight fact renders on its own now (it used to ride the refusal branch and vanish
  // with it), so the most action-forcing number is at least present.
  const text = plain(renderReport(snap))
  assert.ok(/about 7% of body weight/.test(text))
})

Deno.test('ADV④ — a single midnight-straddling bout does NOT fire the band', () => {
  // The break: `rangeRefusal` drops the 12h episode guard deliberately (right for a
  // HISTORY), but B-494 promoted it to an above-the-fold escalation without re-deriving
  // that. Three refusals in one 3.5-hour bout across local midnight fired "Diet not
  // eaten … across 2 days" plus the feline lipidosis window, on a record the owner's own
  // card is silent about — and the report could not add the guard, because
  // `rangeRefusalSpansEpisodes` was not on `TrialBlock` at all.
  const input = wellLoggedTrialInput({ events: [] })
  for (const d of days('2026-06-01', '2026-06-20')) {
    input.events.push(meal({ date: d, brand: 'Royal Canin', product: 'Hydrolyzed HP', foodItemId: 'f-hp', proteins: ['soy'] }))
  }
  // ONE bout across LOCAL midnight in the report's zone (America/New_York, UTC−4 in June):
  // 22:00 and 23:30 local on Jun 21, then 00:30 local on Jun 22 — two distinct local days,
  // 2.5 hours of evidence. The fixture helper takes UTC, so these are 02:00/03:30/04:30Z.
  for (const time of ['02:00:00', '03:30:00', '04:30:00']) {
    input.events.push(meal({ date: '2026-06-22', time, brand: 'Royal Canin', product: 'Hydrolyzed HP', foodItemId: 'f-hp', proteins: ['soy'], intakeRating: 'refused' }))
  }
  const snap = assembleReport(input)
  assert.ok(snap.trial?.rangeRefusal, 'the range fact itself still exists — it is a history')
  assert.equal(snap.trial?.rangeRefusalSpansEpisodes, false, 'but it is one bout, not two episodes')
  assert.equal(
    snap.safetyFlags.filter((f) => f.kind === 'trial_diet_refusal').length,
    0,
    'so the ESCALATION does not fire, matching the card',
  )
  const text = plain(renderReport(snap))
  assert.ok(!/Diet not eaten/.test(text))
})

Deno.test('ADV⑤ — a stopped-reason-only flag carries a date anchor', () => {
  // The break: `fmtRange(...)` sat inside `if (f.refusal)`, so the owner-declared path
  // rendered a present-tense feline lipidosis window with no time anchor at all — over an
  // event up to the anchor grace stale. The dates were already on the payload.
  const input = wellLoggedTrialInput({ events: [] })
  input.pet.species = 'cat'
  input.dietTrials[0].status = 'abandoned'
  input.dietTrials[0].endedAt = '2026-06-20'
  input.dietTrials[0].completedAt = null
  input.dietTrials[0].stoppedReason = 'refused'
  for (const d of days('2026-06-01', '2026-06-20')) {
    input.events.push(meal({ date: d, brand: 'Royal Canin', product: 'Hydrolyzed HP', foodItemId: 'f-hp', proteins: ['soy'] }))
  }
  const snap = assembleReport(input)
  const flag = snap.safetyFlags.find((f) => f.kind === 'trial_diet_refusal')
  assert.ok(flag)
  assert.equal(flag?.kind === 'trial_diet_refusal' ? flag.refusal : undefined, null, 'no counts invented')
  const text = plain(renderReport(snap))
  // Labelled for what the value IS — the overlap range, not the trial window. Round 2
  // executed a trial started Apr 1 with logs from Jun 15 where "Trial window: Jun 15 –
  // Jul 2" sat in the same paragraph as "day 93 of 120".
  assert.ok(/Dates covered: Jun 1 – Jun 20, 2026/.test(text), 'the flag can be placed in time')
  // AND IT CLAIMS NOTHING ABOUT WHY THE COUNTS ARE ABSENT. A repair pass added "no intake
  // ratings logged against it" here; `refusal` is null whenever the FLOORS are unmet, not
  // only when ratings are missing, so that sentence rendered on records with twenty of
  // them beside page 1's "15 of 20 rated meals fully eaten".
  assert.ok(!/no intake ratings logged against it/.test(text))
})

Deno.test('ADV⑥ — the wide row does not re-assert the attribution it just disclaimed', () => {
  // The break: the row said "the food is not named — the finding is about the meal
  // record" and then, two clauses later, "Refusal of a PRESCRIBED DIET is a clinical
  // finding". `trialViabilityNote` had been rewritten for exactly this on the card; the
  // report's closing sentence had not.
  const snap = assembleReport(rePhotographedBagInput('refused'))
  const text = plain(renderReport(snap))
  assert.ok(/Food going uneaten is a clinical finding in its own right/.test(text))
  assert.ok(!/Refusal of a prescribed diet is a clinical finding/.test(text))
  // The narrow population keeps the sharper noun.
  const narrow = wellLoggedTrialInput({ events: [] })
  narrow.pet.species = 'cat'
  for (const d of days('2026-06-01', '2026-06-21')) {
    for (const time of ['08:00:00', '18:00:00']) {
      narrow.events.push(meal({ date: d, time, brand: 'Royal Canin', product: 'Hydrolyzed HP', foodItemId: 'f-hp', proteins: ['soy'], intakeRating: 'refused' }))
    }
  }
  const narrowText = plain(renderReport(assembleReport(narrow)))
  assert.ok(/Refusal of a prescribed diet is a clinical finding/.test(narrowText))
})

Deno.test('ADV⑫ — page 1 does not disagree with its own cross-reference', () => {
  // The break: the page-1 row branched on `snap.trial` while appendix C branches on
  // whether the permit set hydrated, so a dark-permit-set report headed the row
  // "Off-diet" and pointed at an appendix titled "Treats & table food during the trial"
  // which states the feedings were never checked.
  const input = wellLoggedTrialInput()
  input.dietTrials[0].allowedFoods = []
  input.events.push(meal({ date: '2026-06-10', brand: 'Acme', product: 'Chew', foodItemId: 'f-chew', foodType: 'treat', proteins: ['chicken'] }))
  const text = plain(renderReport(assembleReport(input)))
  assert.ok(/Treats & table foodPrimarily|Treats & table food/.test(text))
  assert.ok(/Appendix C — Treats & table food during the trial/.test(text))
  assert.ok(!/Off-dietTreats|Off-diet1 treat|Off-diet 1 treat/.test(text), 'the row is not headed with a verdict the appendix denies')
})



// ── B-613 — what the window hides OF THE TRIAL ───────────────────────────────
//
// `truncatedTrialInput` is the canonical shape and already existed for B-600: a
// `since_visit` window opening at the six-week recheck over a trial that started
// 42 days earlier, with five vomits logged in the cropped head and one inside the
// window. B-600 made the block say how many days it cannot see. These say what was
// in them — the half two cold reads (rounds 14 + 15) ranked top of the non-blocking
// list, on a window the APP picked, where no cherry-pick guard fires at all.

Deno.test('B-613 — a preset window that crops a trial says what was logged in the cropped days', () => {
  const snap = assembleReport(truncatedTrialInput())
  // The gate the guard was missing: nothing here is a custom override, so every
  // out-of-window field the §6 cherry-pick guard populates is still zero.
  assert.equal(snap.scope.basis, 'since_visit')
  assert.equal(snap.scope.isCustomOverride, false)
  assert.equal(snap.scope.outOfWindowSymptomCount, 0, 'the cherry-pick guard is still custom-only')

  assert.equal(snap.scope.trialCropSymptoms?.count, 5)
  assert.equal(snap.scope.trialCropSymptoms?.mostRecentType, 'vomit')
  assert.equal(snap.scope.trialCropSymptoms?.mostRecentIso, '2026-05-24T19:00:00Z')

  const text = plain(renderReport(snap))
  // The clause joins the day count, so "those days" sits against its referent.
  assert.match(
    text,
    /42 trial days fall before it, outside this report’s window, and at least 5 symptom events were logged in those days \(5 vomiting; most recent May 24\)\./,
  )
  // And the sentence B-600 shipped still closes the row.
  assert.match(text, /No count below is measured over the trial as a whole\./)
})

Deno.test('B-613 — the count is bounded by the TRIAL, not by all history', () => {
  const input = truncatedTrialInput()
  // Three symptoms BEFORE the trial started (it starts 2026-04-21) — the pet's own
  // history, and nothing to do with the diet this block reports on. Counting them here
  // would put a sign from before the diet into a sentence about the diet.
  input.events.push(symptom('2026-04-02', 'vomit'))
  input.events.push(symptom('2026-04-10', 'diarrhea'))
  input.events.push(symptom('2026-04-20', 'vomit'))
  const snap = assembleReport(input)
  assert.equal(snap.scope.trialCropSymptoms?.count, 5, 'still the five inside the trial')
  assert.equal(
    snap.scope.trialCropSymptoms?.mostRecentType,
    'vomit',
    'the Apr 20 diarrhea is outside the trial and must not become the named sign',
  )
  assert.equal(snap.scope.trialCropSymptoms?.mostRecentIso, '2026-05-24T19:00:00Z')
})

Deno.test('B-613 — the named type and the named date describe the SAME event', () => {
  const input = truncatedTrialInput()
  // A LATER cropped symptom of a different type. If the instant and the type are
  // assigned in two independent branches they drift here: the date moves to Jun 1 and
  // the noun stays "vomiting", printing one incident's date under another's name.
  input.events.push(symptom('2026-06-01', 'diarrhea'))
  const snap = assembleReport(input)
  assert.equal(snap.scope.trialCropSymptoms?.count, 6)
  assert.equal(snap.scope.trialCropSymptoms?.mostRecentType, 'diarrhea')
  assert.equal(snap.scope.trialCropSymptoms?.mostRecentIso, '2026-06-01T19:00:00Z')
  assert.match(plain(renderReport(snap)), /5 vomiting, 1 loose stool; most recent: loose stool, Jun 1\)/)
})

Deno.test('B-613 — a cropped trial with nothing logged in the cropped days says NOTHING', () => {
  const input = truncatedTrialInput()
  // The G2 rule and B-494 in one move. These days are typically days the owner was not
  // yet logging, so "no symptom events were logged in those days" converts "we hold no
  // record" into "nothing happened" on the exact span the report has just admitted it
  // cannot see. The absence sentence is not softened — it does not exist.
  input.events = input.events.filter((e) => e.type !== 'vomit' || e.occurredAt >= '2026-06-02')
  const snap = assembleReport(input)
  assert.equal(snap.scope.trialCropSymptoms?.count, 0)
  const text = plain(renderReport(snap))
  assert.match(text, /42 trial days fall before it, outside this report’s window\./, 'the crop is still disclosed')
  assert.ok(!/symptom events? was logged|symptom events were logged/.test(text))
  assert.ok(!/no symptom/i.test(text), 'the report never reports this absence')
})

Deno.test('B-613 — an untruncated trial carries no clause at all', () => {
  // The first report of any trial, and every client surface: the window covers the whole
  // trial, so there is no crop, nothing to disclose, and the field is null rather than a
  // zero that a renderer might one day decide to phrase.
  const snap = assembleReport(wellLoggedTrialInput())
  assert.deepEqual(snap.trial?.trialDaysOutsideRange, { before: 0, after: 0 })
  assert.equal(snap.scope.trialCropSymptoms, null)
  assert.ok(!/symptom events were logged in those days/.test(plain(renderReport(snap))))
})

Deno.test('B-613 — the count is a FLOOR when the pull did not reach the trial start', () => {
  // `computeLookbackIso` bounds the event pull, and a long trial can outrun it. Printing
  // the short count as a total would be the same failure this disclosure exists to close,
  // one layer further in — so it renders "at least N".
  //
  // `eventsSinceIso` DECLARES how far the pull reached; it does not re-filter `events`
  // (in production the query already did that). So the count is unchanged and only the
  // register moves — which is the whole mechanism: the same number, said with or without
  // a claim to completeness.
  const short = truncatedTrialInput()
  short.eventsSinceIso = '2026-05-01T00:00:00Z' // AFTER the trial's 2026-04-21 start
  const shortSnap = assembleReport(short)
  assert.equal(shortSnap.scope.trialCropSymptoms?.countIsFloor, true)
  assert.match(plain(renderReport(shortSnap)), /and at least 5 symptom events were logged/)

  // Reaching back past the trial's start ⇒ a total, stated as one.
  const full = truncatedTrialInput()
  full.eventsSinceIso = '2026-01-03T00:00:00Z'
  const fullSnap = assembleReport(full)
  assert.equal(fullSnap.scope.trialCropSymptoms?.countIsFloor, false)
  const text = plain(renderReport(fullSnap))
  assert.match(text, /and 5 symptom events were logged in those days/)
  assert.ok(!/at least 5 symptom events/.test(text))
})

Deno.test('B-613 — an UNKNOWN pull extent is treated as a floor, never as a total', () => {
  // CUL-708's shape: `eventsSinceIso` describes something the caller always has, so its
  // absence has no safe reading. Understating a disclosure costs a word; overstating one
  // is a false negative on the axis the guard exists for.
  const input = truncatedTrialInput()
  assert.equal(input.eventsSinceIso, undefined)
  assert.equal(assembleReport(input).scope.trialCropSymptoms?.countIsFloor, true)
})

Deno.test('B-613 — the trial block publishes its own elapsed span as one identity', () => {
  // `elapsedEnd - elapsedStart + 1 === trialDaysElapsed`. Published from where
  // `ctx.startDayIndex` lives rather than reconstructed at the consumer as
  // `scope.startDayNum - before`, which is only valid while `before > 0`.
  for (const input of [truncatedTrialInput(), wellLoggedTrialInput()]) {
    const t = assembleReport(input).trial
    assert.ok(t)
    assert.equal(t.elapsedEndDayIndex - t.elapsedStartDayIndex + 1, t.trialDaysElapsed)
  }
  const t = assembleReport(truncatedTrialInput()).trial
  // The span is the TRIAL's, wider than the report's window on both the block's own
  // range and its evidence range — which is exactly why no count may be bounded by it.
  assert.equal(t?.elapsedStartDayIndex, Math.round(Date.parse('2026-04-21T00:00:00Z') / 86_400_000))
})


Deno.test('B-613 — widening the pull for the trial changes ONLY the out-of-window disclosures', () => {
  // THE RISKIEST PART OF B-613, PINNED RATHER THAN ARGUED. `computeLookbackIso` now
  // reaches back to the report trial's start, so `input.events` can carry months of
  // history it did not before — and every section that reads the fetched set (dedup, the
  // detection reuse, the weight readings, dose adherence, the §6 guard) sees it. The
  // claim this change rests on is that all of them are window- or detector-bounded and
  // only the out-of-window disclosures are pull-bounded. That is a claim about six
  // consumers, so it is asserted over the whole snapshot rather than spot-checked.
  //
  // The fixture is built so the widening is NOT inert: the trial starts 244 days before
  // `now`, past both the 180d base floor and the window-start − 90d buffer, so the old
  // pull genuinely stopped inside the trial.
  const TRIAL_START = '2025-11-01'
  const OLD_FLOOR = '2026-01-03' // min(base 180d, windowStart − 90d) for this window
  const events = [
    ...days('2025-11-01', '2026-07-02').map((d) =>
      meal({ date: d, brand: 'Royal Canin', product: 'Hydrolyzed HP', foodItemId: 'f-hp', proteins: ['soy'] }),
    ),
    // Symptoms on BOTH sides of the old floor, all inside the trial and outside the window.
    symptom('2025-11-20', 'vomit'),
    symptom('2025-12-14', 'diarrhea'),
    symptom('2026-02-02', 'vomit'),
    symptom('2026-06-28', 'vomit'), // inside the window
  ]
  // WEIGHTS AND DOSES SPANNING THE WIDENED REGION. Without them the comparison passes
  // vacuously for those consumers — proved, not assumed: making the weight section
  // pull-sensitive (dropping its `inWindow` filter) left the first cut of this test GREEN,
  // because the fixture carried no weigh-ins. A differential test only covers the
  // consumers its fixture actually populates.
  const weightChecks = [
    { eventId: 'w-1', weightKg: 31.8, occurredAt: at('2025-11-10', '09:00:00') },
    { eventId: 'w-2', weightKg: 31.2, occurredAt: at('2025-12-20', '09:00:00') },
    { eventId: 'w-3', weightKg: 30.6, occurredAt: at('2026-03-15', '09:00:00') },
    { eventId: 'w-4', weightKg: 30.1, occurredAt: at('2026-06-28', '09:00:00') },
  ]
  const medications = [{
    id: 'reg-1', medicationItemId: 'mi-1', drugName: 'Metronidazole', doseAmount: '250 mg',
    route: 'oral', dosesPerDay: 2, scheduleNotes: null, indication: 'diarrhea',
    prescribedBy: 'Dr. Chen', startedAt: '2025-11-05', targetDurationDays: 14,
    status: 'active' as const, endedAt: null,
  }]
  const doses = [
    { eventId: 'd-1', occurredAt: at('2025-11-06', '08:00:00'), medicationId: 'reg-1', medicationItemId: 'mi-1', adherence: 'given', doseAmount: '250 mg', pairedEventId: null },
    { eventId: 'd-2', occurredAt: at('2025-12-02', '08:00:00'), medicationId: 'reg-1', medicationItemId: 'mi-1', adherence: 'given', doseAmount: '250 mg', pairedEventId: null },
    { eventId: 'd-3', occurredAt: at('2026-06-27', '08:00:00'), medicationId: 'reg-1', medicationItemId: 'mi-1', adherence: 'given', doseAmount: '250 mg', pairedEventId: null },
  ]
  const trim = <T extends { occurredAt: string }>(rows: T[], sinceIso: string) =>
    rows.filter((r) => r.occurredAt >= sinceIso)

  const make = (evts: typeof events, sinceIso: string) =>
    baseInput({
      events: evts,
      eventsSinceIso: sinceIso,
      // index.ts trims these by the SAME pull floor (`mapWeightRows`/`mapDoseRows` take
      // `lookbackMs`), so widening the pull widens them too — which is exactly what this
      // test has to reproduce rather than hold constant.
      weightChecks: trim(weightChecks, sinceIso),
      // UNTRIMMED, exactly as index.ts supplies it (`mapWeightRows(weightPull.rows)`, no
      // lookback), for the same reason as `lifetimeDoses` below: CUL-2286's weight change reads
      // `weightStory()` over the lane's 12 months, which the trimmed array cannot see, and
      // production is insulated only because this separate untrimmed array exists.
      weightHistory: weightChecks,
      doses: trim(doses, sinceIso),
      // UNTRIMMED, exactly as index.ts supplies it (`mapDoseRows(doseRows)` with no
      // lookback). This is load-bearing, and the enriched fixture proved why: with
      // `lifetimeDoses` omitted, §4.4's lifetime medication table derives over the TRIMMED
      // `doses` and IS pull-sensitive — the wider pull moved its first-dose day from
      // 2026-06-27 back to 2025-11-06 and `dosesLogged` from 1 to 3. Its own doc says so
      // ("absent ⇒ the table derives over `doses` … lookback-bounded"), and production is
      // insulated only because that separate untrimmed array exists. So the insulation is
      // asserted here rather than assumed.
      lifetimeDoses: doses,
      medications,
      dietTrials: [{
        id: 'trial-1', foodItemId: 'f-hp', startedAt: TRIAL_START, targetDurationDays: 84,
        status: 'active', completedAt: null, endedAt: null, indication: 'gi', vetName: 'Dr. Chen',
        foodLabel: 'Royal Canin Hydrolyzed HP', primaryProtein: 'soy', proteins: ['soy'],
        allowedFoods: [TRIAL_FOOD],
      }],
      vetVisits: [{ visitedAt: '2026-06-25', clinicName: 'Riverside', vetName: 'Dr. Chen', reason: 'recheck' }],
    })

  const narrow = assembleReport(
    make(events.filter((e) => e.occurredAt >= `${OLD_FLOOR}T00:00:00Z`), `${OLD_FLOOR}T00:00:00Z`),
  )
  const wide = assembleReport(make(events, `${TRIAL_START}T00:00:00Z`))

  // The disclosures MOVE, and in the honest direction: the narrow pull could only see one
  // of the three cropped symptoms and had to call it a floor; the wide one counts all
  // three and states them as a total.
  assert.equal(narrow.scope.trialCropSymptoms?.count, 1)
  assert.equal(narrow.scope.trialCropSymptoms?.countIsFloor, true)
  assert.equal(wide.scope.trialCropSymptoms?.count, 3)
  assert.equal(wide.scope.trialCropSymptoms?.countIsFloor, false)

  // NOTHING ELSE MOVES. Blanked rather than deleted so a NEW pull-sensitive field added
  // later fails here instead of quietly riding along.
  const blank = (s: typeof narrow) =>
    JSON.stringify({
      ...s,
      generatedAt: null,
      scope: { ...s.scope, trialCropSymptoms: null, outOfWindowSymptomCount: 0,
        outOfWindowMostRecent: null, outOfWindowMostRecentType: null,
        outOfWindowBefore: 0, outOfWindowAfter: 0 },
      // CUL-2289 — the record's first entry is read across the pull BY DESIGN (a record date, not a
      // windowed count). It is printed only when it falls under 14 days before the report, and every
      // pull reaches at least 90 days before the window, so no pull can move a printed one.
      v2: { ...s.v2, firstEntryDate: null },
    })
  assert.equal(blank(wide), blank(narrow), 'a wider pull must not move any windowed count')
  assert.notEqual(wide.v2.firstEntryDate, narrow.v2.firstEntryDate, 'the blanked field really is pull-sensitive (non-vacuous)')
})


Deno.test('B-613 — the crop boundary is the same day on both sides of the ratio', () => {
  // The numerator (events) and the denominator (days) are derived from two expressions of
  // one idea: the loop asks `!inWindow(occurredAt)`, the day set asks `dn < startDayNum ||
  // dn > endDayNum`. They agree only because `inWindow` is DAY-granular over the same
  // `eventDayNumber`. Nothing in either file says so, so it is pinned here — if `inWindow`
  // ever became instant-granular, a meal on the seam would be counted on one side and not
  // the other and the ratio would silently exceed 1.
  const input = truncatedTrialInput()
  input.eventsSinceIso = '2026-01-03T00:00:00Z'
  // The window opens 2026-06-02. Jun 1 is the last cropped day; Jun 2 is the first
  // in-window day. Both already carry meals in this fixture, at 08:00 local.
  const snap = assembleReport(input)
  const c = snap.scope.trialCropSymptoms!
  assert.equal(c.cropDays, 42, 'Apr 21 → Jun 1 inclusive')
  assert.ok(
    c.mealLoggedDaysInCrop <= c.cropDays,
    'a meal counted as cropped that is not in the cropped day set would break the ratio',
  )
  assert.equal(c.mealLoggedDaysInCrop, 42, 'Jun 2 onward belongs to the window, not the crop')
})

Deno.test('B-613 — the clause names the MIX, not just the most recent sign', () => {
  // Cold read round 16: on a GI-indication trial "5 vomits" and "3 vomits and 2 itch" are
  // different patients, and the loop holds every type already. Naming one and dropping
  // four was the same withholding the disclosure exists to end, one notch smaller.
  const input = truncatedTrialInput()
  // ⚠️ THE DATES MATTER. `dedupedAll` is in occurred_at order, so these land in the tally
  // BEFORE the fixture's five vomits (Apr 22 onward) — insertion order is itch, diarrhea,
  // vomit and the sorted order is the reverse. An earlier cut of this test put them mid-May,
  // where insertion order happened to equal count order, and it passed against a tally
  // sorted by `() => 0`.
  input.events.push(symptom('2026-04-21', 'itch'))
  input.events.push(symptom('2026-04-21', 'diarrhea'))
  input.events.push(symptom('2026-05-03', 'itch'))
  input.eventsSinceIso = '2026-01-03T00:00:00Z'
  const snap = assembleReport(input)
  // Descending by count, then by type name — the same record always renders the same way.
  const counts = (b: NonNullable<ReturnType<typeof assembleReport>['scope']['trialCropSymptoms']>['byType']) =>
    b.map(({ type, count }) => ({ type, count }))
  assert.deepEqual(counts(snap.scope.trialCropSymptoms!.byType), [
    { type: 'vomit', count: 5 },
    { type: 'itch', count: 2 },
    { type: 'diarrhea', count: 1 },
  ])
  // CUL-2510: every one of these sits before the window, and the earliest of each is carried.
  const itch = snap.scope.trialCropSymptoms!.byType.find((b) => b.type === 'itch')!
  assert.equal(itch.beforeWindow, 2)
  assert.ok(itch.earliestBeforeWindowIso!.startsWith('2026-04-21'), itch.earliestBeforeWindowIso!)
  assert.equal(snap.scope.trialCropSymptoms!.byType.find((b) => b.type === 'vomit')!.beforeWindow, 5)
  assert.match(plain(renderReport(snap)), /8 symptom events were logged in those days \(5 vomiting, 2 itching, 1 loose stool; most recent: vomiting, May 24\)/)
  // A tie breaks on type name, so two equal counts cannot swap between renders.
  const tie = truncatedTrialInput()
  tie.eventsSinceIso = '2026-01-03T00:00:00Z'
  tie.events = tie.events.filter((e) => e.type !== 'vomit' || e.occurredAt >= '2026-06-02T00:00:00Z')
  tie.events.push(symptom('2026-05-02', 'vomit'), symptom('2026-05-03', 'itch'))
  assert.deepEqual(counts(assembleReport(tie).scope.trialCropSymptoms!.byType), [
    { type: 'itch', count: 1 },
    { type: 'vomit', count: 1 },
  ])
})

Deno.test('B-613 — a single-type crop does not repeat the sign two words later', () => {
  const input = truncatedTrialInput()
  input.eventsSinceIso = '2026-01-03T00:00:00Z'
  const text = plain(renderReport(assembleReport(input)))
  assert.match(text, /\(5 vomiting; most recent May 24\)/)
  assert.ok(!/most recent: vomiting/.test(text), 'the tally already named it')
})

Deno.test('B-613 — the coverage of the cropped stretch is stated ONLY toward doubt', () => {
  // The cold read asked for a denominator ("5 events in 42 days is a rate if those days
  // were logged and an unknown if they were not"). The first answer was symmetric —
  // "Meals were logged on 42 of those 42 days" — and the adversarial pass broke it on the
  // patient this report exists for: a crop holding 42 REFUSALS of the prescribed diet and
  // 42 off-diet feedings, none of which any count on the page can reach, where a
  // completeness ratio beside a symptoms-only enumeration told the reader the hole was
  // filled. A ratio next to a partial enumeration is a claim about the enumeration.
  //
  // So the fully-logged crop says nothing extra, and only the un-logged days are named.
  const dense = truncatedTrialInput()
  dense.eventsSinceIso = '2026-01-03T00:00:00Z'
  const denseSnap = assembleReport(dense)
  assert.equal(denseSnap.scope.trialCropSymptoms?.cropDays, 42)
  assert.equal(denseSnap.scope.trialCropSymptoms?.mealLoggedDaysInCrop, 42)
  const denseText = plain(renderReport(denseSnap))
  assert.ok(!/42 of those 42 days/.test(denseText), 'no completeness ratio, ever')
  assert.ok(!/holds no meal log/.test(denseText))

  // A crop the owner barely logged says so, in the block's own vocabulary.
  const sparse = truncatedTrialInput()
  sparse.eventsSinceIso = '2026-01-03T00:00:00Z'
  sparse.events = sparse.events.filter(
    (e) => e.type !== 'meal' || e.occurredAt >= '2026-05-25T00:00:00Z',
  )
  const sparseSnap = assembleReport(sparse)
  assert.equal(sparseSnap.scope.trialCropSymptoms?.mealLoggedDaysInCrop, 8)
  assert.match(plain(renderReport(sparseSnap)), /This report holds no meal log for 34 of those 42 days\./)
})

Deno.test('B-613 — a TREAT is not a logged meal day (one predicate with the coverage line)', () => {
  // BLOCKING in both reviews, found independently. `lib/dietTrial.ts`'s coverage predicate
  // excludes treats and states why in place — "on live data 82% of feedings are treats, so
  // a 'days with food logged' count is clearable entirely by treat data". The first cut
  // counted any `type === 'meal'` event, so a cropped head holding one dental chew a day
  // and NOT ONE meal of the prescribed diet rendered as fully tracked, in the same words,
  // twelve words from a coverage line built the other way.
  const input = truncatedTrialInput()
  input.eventsSinceIso = '2026-01-03T00:00:00Z'
  input.events = input.events.map((e) =>
    e.type === 'meal' && e.occurredAt < '2026-06-02T00:00:00Z' && e.meal
      ? { ...e, meal: { ...e.meal, foodType: 'treat' as const } }
      : e,
  )
  const snap = assembleReport(input)
  assert.equal(
    snap.scope.trialCropSymptoms?.mealLoggedDaysInCrop,
    0,
    'a stretch of nothing but treats is a stretch with no meal logged',
  )
  assert.match(plain(renderReport(snap)), /This report holds no meal log for 42 of those 42 days\./)
})

Deno.test('B-613 — the coverage fact survives a crop with NO symptoms and a short pull', () => {
  // Dr. Chen, follow-up read: gating this on the symptom count rendered "42 days nobody
  // logged" and "42 days logged and genuinely quiet" identically — as nothing — and
  // suppressing a coverage fact is the reassuring direction. It is a fact about the
  // RECORD, so it does not depend on the patient having been ill.
  const quiet = truncatedTrialInput()
  quiet.eventsSinceIso = '2026-01-03T00:00:00Z'
  quiet.events = quiet.events.filter(
    (e) => (e.type !== 'vomit' || e.occurredAt >= '2026-06-02T00:00:00Z') &&
      (e.type !== 'meal' || e.occurredAt >= '2026-05-25T00:00:00Z'),
  )
  const quietSnap = assembleReport(quiet)
  assert.equal(quietSnap.scope.trialCropSymptoms?.count, 0)
  const quietText = plain(renderReport(quietSnap))
  assert.match(quietText, /This report holds no meal log for 34 of those 42 days\./)
  // …and still no absence claim about symptoms.
  assert.ok(!/no symptom/i.test(quietText))

  // A short pull can only overstate the un-logged days, which is the safe side, so the
  // sentence stands there too.
  const floored = truncatedTrialInput() // no eventsSinceIso ⇒ floor
  floored.events = floored.events.filter(
    (e) => e.type !== 'meal' || e.occurredAt >= '2026-05-25T00:00:00Z',
  )
  const flooredText = plain(renderReport(assembleReport(floored)))
  assert.match(flooredText, /at least 5 symptom events/)
  assert.match(flooredText, /This report holds no meal log for 34 of those 42 days\./)
})






Deno.test('B-613 — an UNHYDRATED meal row is not a tracked day', () => {
  // The one residual of the re-attack that ran toward reassurance. A `type === 'meal'`
  // row whose joined child did not hydrate arrives with `meal: null` (index.ts:
  // `event_type === 'meal' && meal ? mapMealDetail(meal) : null`), and the optional-chained
  // predicate `e.meal?.foodType !== 'treat'` read `undefined !== 'treat'` — true — so every
  // such day scored as tracked and silenced the un-logged sentence entirely.
  //
  // The window side already drops those rows, so the two predicates disagreed in OPPOSITE
  // directions: the window under-counts TRACKED days (safe), this under-counted UN-LOGGED
  // days, which renders a better-tracked record than the report holds.
  const input = truncatedTrialInput()
  input.eventsSinceIso = '2026-01-03T00:00:00Z'
  input.events = input.events.map((e) =>
    e.type === 'meal' && e.occurredAt < '2026-06-02T00:00:00Z' ? { ...e, meal: null } : e,
  )
  const snap = assembleReport(input)
  assert.equal(snap.scope.trialCropSymptoms?.mealLoggedDaysInCrop, 0)
  assert.match(
    plain(renderReport(snap)),
    /This report holds no meal log for 42 of those 42 days\./,
  )
})

Deno.test('B-613 — a one-day crop takes the pronoun, never "1 of those 1 days"', () => {
  // `trialCropSymptomClause` is handed `outsideDays` precisely so its pronoun agrees; the
  // density sentence re-derives its own noun and did not.
  const input = truncatedTrialInput()
  input.eventsSinceIso = '2026-01-03T00:00:00Z'
  // Open the window one day after the trial starts ⇒ a single cropped day, unlogged.
  input.requestedWindow = { startDate: '2026-04-22', endDate: '2026-07-02' }
  input.events = input.events.filter((e) => e.occurredAt >= '2026-04-22T00:00:00Z')
  const snap = assembleReport(input)
  assert.equal(snap.scope.trialCropSymptoms?.cropDays, 1)
  const text = plain(renderReport(snap))
  assert.ok(!/of those 1 days/.test(text))
  assert.match(text, /This report holds no meal log for that day\./)
})

// ── R-16 (CUL-998 / CUL-861) — the pre-send fact ─────────────────────────────

const R16_NOW_MS = Date.parse('2026-07-02T12:00:00Z')
type R16Trial = NonNullable<Parameters<typeof trialAllowedListMissing>[0]>
const r16Trial = (over: Partial<R16Trial> = {}): R16Trial => ({
  permittedFoods: [],
  startedAt: '2026-06-22',
  targetDurationDays: 56,
  status: 'active',
  endedAt: null,
  ...over,
})

Deno.test('trialAllowedListMissing: a running trial with no primary_diet row → true', () => {
  assert.equal(trialAllowedListMissing(r16Trial(), R16_NOW_MS, 'UTC'), true)
})

Deno.test('trialAllowedListMissing: a permitted extra is not a list — only a primary_diet row is', () => {
  // The sanctioned protein set is built from primary rows alone (trial.ts hasPrimary), so a
  // list holding only a treat has nothing to define the diet with. Still "not set up".
  const t = r16Trial({ permittedFoods: [{ role: 'permitted_treat' }] })
  assert.equal(trialAllowedListMissing(t, R16_NOW_MS, 'UTC'), true)
})

Deno.test('trialAllowedListMissing: a primary_diet row → false, whatever the unhydrated-set heuristic says', () => {
  // `allowedSetUnavailable` also fires when a primary row matched none of ≥10 feedings.
  // That caveat belongs on the report; a pre-send "Set it up" on a list the owner already
  // has is the wrong door, so the fact here is the LIST'S ABSENCE only.
  const t = r16Trial({ permittedFoods: [{ role: 'primary_diet' }] })
  assert.equal(trialAllowedListMissing(t, R16_NOW_MS, 'UTC'), false)
})

Deno.test('trialAllowedListMissing: an ended trial → false (nothing left to set up)', () => {
  // Ended five days ago, inside the report's 90-day grace: the report still anchors on it
  // and still prints the caveat, but the allowed-set screen would say "isn't on a diet
  // trial right now" — the door must not open onto a screen that contradicts the line.
  const t = r16Trial({ status: 'completed', endedAt: '2026-06-27' })
  assert.equal(trialAllowedListMissing(t, R16_NOW_MS, 'UTC'), false)
})

Deno.test('trialAllowedListMissing: an active-status trial past its overrun grace → false (B-422)', () => {
  // `status = 'active'` is the steady state of a stale trial. The shared predicate withdraws
  // belief at target + 56 days, exactly as the allowed-set screen does.
  const t = r16Trial({ startedAt: '2026-01-01', targetDurationDays: 28 })
  assert.equal(trialAllowedListMissing(t, R16_NOW_MS, 'UTC'), false)
})

Deno.test('trialAllowedListMissing: no trial block → false', () => {
  assert.equal(trialAllowedListMissing(null, R16_NOW_MS, 'UTC'), false)
})

// ── CUL-1041 §5.1 — THE WINDOW MOVED, AND WHEN ───────────────────────────────
//
// THE GUARD THAT SHOULD HAVE EXISTED BEFORE ANY OF THIS. The adversarial pass that
// produced the trial-extension spec could not run a live render — `trialDayPhrase`
// and `stoppedReasonLine` were TRANSCRIBED from `render.ts`, not executed — so every
// claim this feature was designed against was a claim about source a human had read.
// These drive raw events → `assembleReport` → `renderReport` across a MUTATED
// `targetDurationDays`, which is the only way the deletion below is observable: the
// two renders differ by one integer on one input row, and the page changes in three
// places.
//
// The numbers are the spec's own worked cases, not invented ones:
//   · §5.4  — a 28-day window, day 50, extended to 64. What the tap deletes.
//   · §5.1  — a 56-day window extended to 84 on day 56. What the report owes.

const W_TZ = 'America/New_York'

/** A trial started `elapsed - 1` days before NOW, fed its own diet every day.
 *
 *  Anchored on NOW rather than on a literal start date so the day counter is a
 *  RESULT of the fixture rather than a constant restated beside it — a fixture that
 *  hardcodes both drifts silently the moment the report's day math changes (C-29's
 *  time-axis half, and C-35: build the shape the caller could actually hand over). */
function windowTrialInput(o: {
  dayOfTrial: number
  targetDurationDays: number
  targetDurationDaysInitial?: number | null
  targetDurationSetAt?: string | null
  targetDurationVetDirected?: boolean | null
  /** Who directed the TRIAL — a different act from who moved its window. */
  vetName?: string | null
  /** Place the move on a TRIAL DAY rather than on an absolute instant.
   *
   *  ⚠️ EVERY FIXTURE IN THE FIRST CUT OF THIS BLOCK STAMPED THE MOVE ON THE REPORT'S
   *  LAST DAY, so `movedOnDay === dayCounter` in all six and no test ever placed a move
   *  in the trial's PAST — which is exactly where the D5-ladder defect below lived
   *  (`adversarial-reviewer`, 2026-09-17). A fixture set that only ever exercises ONE
   *  relationship between two dates has not tested the relationship. */
  movedOnDayOfTrial?: number
  status?: 'active' | 'completed' | 'abandoned'
  stoppedReason?: string | null
}): ReportInput {
  const todayKey = NOW.slice(0, 10)
  const startedAt = dayKeyPlus(todayKey, -(o.dayOfTrial - 1))
  const ended = o.status !== undefined && o.status !== 'active' ? todayKey : null
  const setAt =
    o.movedOnDayOfTrial !== undefined
      ? `${dayKeyPlus(startedAt, o.movedOnDayOfTrial - 1)}T14:00:00Z`
      : (o.targetDurationSetAt ?? null)
  return baseInput({
    events: days(startedAt, todayKey).map((d) =>
      meal({ date: d, brand: 'Royal Canin', product: 'Hydrolyzed HP', foodItemId: 'f-hp', proteins: ['soy'] }),
    ),
    dietTrials: [
      {
        id: 'trial-w',
        foodItemId: 'f-hp',
        startedAt,
        targetDurationDays: o.targetDurationDays,
        status: o.status ?? 'active',
        completedAt: o.status === 'completed' ? ended : null,
        endedAt: ended,
        stoppedReason: o.stoppedReason ?? null,
        indication: 'skin',
        vetName: o.vetName ?? null,
        foodLabel: 'Royal Canin Hydrolyzed HP',
        primaryProtein: 'soy',
        proteins: ['soy'],
        allowedFoods: [{ ...TRIAL_FOOD, allowedFrom: startedAt }],
        targetDurationDaysInitial: o.targetDurationDaysInitial ?? null,
        targetDurationSetAt: setAt,
        targetDurationVetDirected: o.targetDurationVetDirected ?? null,
      },
    ],
  })
}

const windowPage = (o: Parameters<typeof windowTrialInput>[0]): string =>
  plain(renderReport(assembleReport(windowTrialInput(o))))

Deno.test('CUL-1041 §5.4 — the mutated target deletes the overrun line, and the clause puts it back', () => {
  // The trial as designed: 28 days, and it is day 50. The report says so.
  const before = windowPage({ dayOfTrial: 50, targetDurationDays: 28 })
  assert.match(before, /day 50 — 22 days past the 28-day window/)
  assert.ok(!/Window (extended|shortened|changed)/.test(before), 'nothing moved, so nothing is claimed')

  // One extension tap, and ONE integer on ONE row changes: 28 → 64.
  const after = windowPage({
    dayOfTrial: 50,
    targetDurationDays: 64,
    targetDurationDaysInitial: 28,
    // 07:00 local on the report's own last day — day 50, and before `now`.
    targetDurationSetAt: `${NOW.slice(0, 10)}T11:00:00Z`,
  })

  // The three places the page moves. First: the position stops disclosing the overrun,
  // which is the deletion §5.4 executed and this PR is answering.
  assert.match(after, /day 50 of 64/)
  assert.ok(
    !/22 days past the 28-day window/.test(after),
    'the position is now inside the window — the OLD sentence is legitimately gone',
  )

  // Second and third: the original window and the day it moved, and the overrun
  // RESTATED rather than left to be derived from two numbers a page apart.
  assert.match(
    after,
    /Window extended from 28 days; last moved Jul 2 \(day 50\)\. The trial has run 22 days past that original window\./,
  )

  // The regression this test exists for, stated as the property rather than the string:
  // whatever else the tap changes, the report may not stop saying the trial outran the
  // window it was designed against.
  assert.ok(/22 days past/.test(before) && /22 days past/.test(after), 'the disclosure survives the tap')
})

Deno.test('CUL-1041 §5.1 — the spec’s worked case: extended from 56 on day 56, box unchecked', () => {
  const page = windowPage({
    dayOfTrial: 56,
    targetDurationDays: 84,
    targetDurationDaysInitial: 56,
    targetDurationSetAt: `${NOW.slice(0, 10)}T11:00:00Z`,
  })
  assert.match(page, /day 56 of 84/)
  assert.match(page, /Window extended from 56 days; last moved Jul 2 \(day 56\)\./)
  // A move ON the last day of the old window is not an overrun. The clause stops.
  assert.ok(!/past that window/.test(page), 'day 56 of a 56-day window is not past it')
  // THE TWO-SIDED RULE. With the box unchecked there is no attribution sentence at
  // all — not a sentence saying the owner acted alone, and not a hedge about not
  // knowing. Silence is the whole of it.
  assert.match(page, /A trial’s window can be changed by its owner; Culprit cannot say who asked for this one\./)
  assert.ok(!/a vet asked for/.test(page), 'and no vet is credited')
  assert.ok(!/own initiative|on their own|owner decided/i.test(page), 'and no inverse claim either')
})

Deno.test('CUL-1041 §5.1 / D4a — the checked box adds "owner reports", and nothing stronger', () => {
  const page = windowPage({
    dayOfTrial: 56,
    targetDurationDays: 84,
    targetDurationDaysInitial: 56,
    targetDurationSetAt: `${NOW.slice(0, 10)}T11:00:00Z`,
    targetDurationVetDirected: true,
  })
  assert.match(page, /Owner reports a vet asked for that last move; Culprit cannot say which vet, or what the window was just before it(, so the change from \d+ days may not all be a vet’s)?\./)
  // The app cannot verify a vet instruction and must never assert one. The hedge is
  // not decoration: without it the sentence is a clinical claim about a third party.
  assert.ok(
    !/The vet (directed|extended|asked)/.test(page),
    'the report never asserts the vet did anything',
  )
})

Deno.test('CUL-2796 — a vet-attested move credits the vet with the LAST move, never the span', () => {
  // The issue's case: the owner moved 42 → 56 alone, and later recorded that a vet moved
  // it 56 → 84. The record keeps the FIRST window (42) and the LAST change's flag (true),
  // nothing between, so the page cannot know the middle step existed, and the sentence
  // must not hand the vet the whole 42 → 84.
  const page = windowPage({
    dayOfTrial: 70,
    targetDurationDays: 84,
    targetDurationDaysInitial: 42,
    movedOnDayOfTrial: 70,
    targetDurationVetDirected: true,
  })
  // The window line itself never drops: the from-number and the date stay.
  assert.match(page, /Window extended from 42 days; last moved [A-Z][a-z]{2} \d{1,2} \(day 70\)\./)

  const at = page.indexOf('Owner reports a vet asked for')
  assert.ok(at >= 0, 'the attestation is still reported')
  const sentence = page.slice(at, page.indexOf('.', at) + 1)
  // Scoped to the one dated step the fact names, and the earlier steps left unclaimed.
  assert.equal(
    sentence,
    'Owner reports a vet asked for that last move; Culprit cannot say which vet, or what the window was just before it, so the change from 42 days may not all be a vet’s.',
  )
  // And never a phrasing that reads as the whole move: not "the change", not "the
  // extension", not the from-number.
  assert.ok(!/asked for (the|this) (change|extension|move)/.test(page), 'the attribution never covers the span')
  // The original window appears in the attribution only to be denied it.
  assert.match(page, /the change from 42 days may not all be a vet’s/)
  // No end-number either: builds from 2026-07-26 to 2026-09-17 move the target without
  // re-stamping the flag, so the current target need not be where the vet's move ended.
  assert.ok(!/asked for that last move, to \d/.test(page), 'the vet is never given a number the record cannot tie to them')

  // The doubt follows the fact's own from-number: a round trip prints none, so there is
  // no span to doubt; a shortening is doubted the same way as an extension.
  const roundTrip = windowPage({
    dayOfTrial: 60,
    targetDurationDays: 56,
    targetDurationDaysInitial: 56,
    movedOnDayOfTrial: 60,
    targetDurationVetDirected: true,
  })
  assert.match(roundTrip, /Window changed; last moved/)
  // No from-number on the fact, so no span to doubt: the clause stops at the record's limit.
  assert.match(roundTrip, /a vet asked for that last move; Culprit cannot say which vet, or what the window was just before it\./)
  const shortened = windowPage({
    dayOfTrial: 20,
    targetDurationDays: 28,
    targetDurationDaysInitial: 56,
    movedOnDayOfTrial: 20,
    targetDurationVetDirected: true,
  })
  assert.match(shortened, /Window shortened from 56 days;/)
  assert.match(shortened, /a vet asked for that last move; Culprit cannot say which vet, or what the window was just before it, so the change from 56 days may not all be a vet’s\./)
})

Deno.test('CUL-1041 — FALSE reads exactly like NULL (the two-sided rule, both spellings)', () => {
  const shared = {
    dayOfTrial: 56,
    targetDurationDays: 84,
    targetDurationDaysInitial: 56,
    targetDurationSetAt: `${NOW.slice(0, 10)}T11:00:00Z`,
  }
  const asNull = windowPage({ ...shared, targetDurationVetDirected: null })
  const asFalse = windowPage({ ...shared, targetDurationVetDirected: false })
  assert.equal(asFalse, asNull, 'an unchecked box and an unanswered one are one state')
})

Deno.test('CUL-1041 — the predicate is set_at, never initial-vs-current', () => {
  // The backfilled row every live trial now carries: `initial` is populated and equal
  // to the current target, and the window has never moved. Comparing the two would be
  // the obvious predicate and would be right here by accident; it is wrong in the two
  // cases below, which is why migration 068's COMMENT names `set_at` as the one.
  const backfilled = windowPage({ dayOfTrial: 20, targetDurationDays: 56, targetDurationDaysInitial: 56 })
  assert.ok(!/Window (extended|shortened|changed)/.test(backfilled), 'a populated initial is not a move')

  // A move recorded with no prior window — the row a trial created between 068 and
  // the PR 2 write path produces. Initial-vs-current cannot see this at all.
  const noPrior = windowPage({
    dayOfTrial: 20,
    targetDurationDays: 56,
    targetDurationDaysInitial: null,
    targetDurationSetAt: `${NOW.slice(0, 10)}T11:00:00Z`,
  })
  assert.match(noPrior, /Window changed; last moved Jul 2 \(day 20\)\./)
  assert.ok(!/from null|from 0 days|from  days/.test(noPrior), 'an unrecorded window is never a number')

  // THE ARM THAT MAKES `set_at` LOAD-BEARING RATHER THAN A CONVENIENCE, and the one a
  // mutation pass found missing here: a window moved and then moved BACK. 56 → 84 → 56
  // leaves `initial` at 56 (the write path COALESCEs, so it keeps the FIRST window) and
  // `target_duration_days` back at 56, with `set_at` stamped twice. Initial-vs-current
  // reads that as "never moved" and the page goes silent about two changes — §5.2's
  // laundering, one remove further out. Swapping the predicate for the obvious
  // comparison left every other test in this file green; this is the one that reds.
  const movedBack = windowPage({
    dayOfTrial: 20,
    targetDurationDays: 56,
    targetDurationDaysInitial: 56,
    targetDurationSetAt: `${NOW.slice(0, 10)}T11:00:00Z`,
  })
  assert.match(movedBack, /Window changed; last moved Jul 2 \(day 20\)\./)
  // And it is not called an extension: the record cannot say which way it went when
  // the first window and the current one are the same number.
  assert.ok(!/Window (extended|shortened)/.test(movedBack))
})

Deno.test('CUL-1041 §5.2 — a SHORTENED window says shortened, on the page that could launder it', () => {
  // §5.2 executed: a trial shortened to fit the day it stopped renders "Ran its course
  // — the full window was completed." TE-3 closes the mid-trial door on this, but the
  // shipped milestone path and every pre-068 row predate that rule, so the RENDER must
  // still be able to say which direction the window moved. Calling this "extended"
  // would hide precisely the move the laundering needs hidden.
  //
  // ⚠️ AND IT RENDERS A TRIAL THAT IS ACTUALLY COMPLETED. The first cut of this test
  // used `status: 'active'` with no `stoppedReason`, so its page carried no "Ran its
  // course", no "Marked complete" and no stop line at all — the page it named was not
  // the page it rendered (`adversarial-reviewer`, 2026-09-17). A test whose name claims
  // a surface has to render that surface.
  const page = windowPage({
    dayOfTrial: 28,
    targetDurationDays: 28,
    targetDurationDaysInitial: 56,
    movedOnDayOfTrial: 28,
    status: 'completed',
    stoppedReason: 'completed',
  })
  assert.match(page, /Ran its course — the full window was completed\./, 'the laundered sentence')
  assert.match(page, /Window shortened from 56 days; last moved Jul 2 \(day 28\)/)
  assert.ok(!/Window extended/.test(page))
  // D3 rules the false sentence out of reach rather than repairing it, so it survives —
  // but the clinician now meets the contradiction in bold two sentences above it, which
  // is strictly more than the page said before this clause existed.
})

Deno.test('CUL-1041 — an unattributed window move cannot borrow the trial\u2019s own vet', () => {
  // THE COLD READ'S BLOCKING FINDING (2026-09-17). The identity row carries two
  // attributable acts once this feature exists: who started the trial, and who moved
  // its window. With the box unticked the second has no attribution — and a bare
  // "Directed by Dr. A. Chen" two sentences later was read as covering BOTH, so a vet
  // concluded they had authorised a retroactive re-dating they had never seen.
  //
  // The two-sided rule says the absence is silence. It cannot also be expected to
  // survive a neighbour that names a vet and does not say what for.
  const page = windowPage({
    dayOfTrial: 50,
    targetDurationDays: 64,
    targetDurationDaysInitial: 28,
    targetDurationSetAt: `${NOW.slice(0, 10)}T11:00:00Z`,
    targetDurationVetDirected: false,
    vetName: 'Dr. A. Chen',
  })
  assert.match(page, /Window extended from 28 days/)
  assert.match(page, /Trial directed by Dr\. A\. Chen\./, 'the attribution names what it attributes')
  assert.ok(
    !/(?<!Trial )Directed by Dr\. A\. Chen/.test(page),
    'no unscoped attribution is left in a paragraph holding an unattributed change',
  )
  // And the change itself still carries no attribution of any kind, in either direction.
  assert.match(page, /A trial’s window can be changed by its owner; Culprit cannot say who asked for this one\./)
  assert.ok(!/a vet asked for/.test(page))
})

Deno.test('CUL-1041 — "a vet", never "the vet": the change is not bound to a named clinician', () => {
  // `diet_trials.vet_name` is WHOLE-TRIAL; `target_duration_vet_directed` is PER-CHANGE.
  // A definite article in the second sentence has exactly one referent on the page, and
  // the record cannot support the bind: the window may have moved at an ER visit, via a
  // specialist, or at a second practice. Attributing it to the named clinician pins an
  // unverifiable instruction on an identifiable, non-consenting third party who does not
  // use this app and has no way to correct the record.
  const page = windowPage({
    dayOfTrial: 56,
    targetDurationDays: 84,
    targetDurationDaysInitial: 56,
    targetDurationSetAt: `${NOW.slice(0, 10)}T11:00:00Z`,
    targetDurationVetDirected: true,
    vetName: 'Dr. Sarah Kim',
  })
  assert.match(page, /Owner reports a vet asked for that last move; Culprit cannot say which vet, or what the window was just before it(, so the change from \d+ days may not all be a vet’s)?\./)
  assert.ok(!/the vet\u2019s direction/.test(page), 'no definite article to bind')
  // Both facts stay on the page; what is gone is the false link between them.
  assert.match(page, /Trial directed by Dr\. Sarah Kim\./)

  // THE MIRROR CASE, which the definite article got wrong in the other direction: the
  // box is ticked and the record names no vet at all, so "the vet's" spoke about a
  // clinician this record never identifies.
  const unnamed = windowPage({
    dayOfTrial: 56,
    targetDurationDays: 84,
    targetDurationDaysInitial: 56,
    targetDurationSetAt: `${NOW.slice(0, 10)}T11:00:00Z`,
    targetDurationVetDirected: true,
    vetName: null,
  })
  assert.match(unnamed, /Owner reports a vet asked for that last move; Culprit cannot say which vet, or what the window was just before it(, so the change from \d+ days may not all be a vet’s)?\./)
  assert.ok(!/Trial directed by/.test(unnamed), 'and no trial attribution is invented')
})

Deno.test('CUL-1041 §6.9 — the D5 ladder: three on-time taps are never an overrun', () => {
  // THE ADVERSARIAL PASS'S FIRST FINDING, EXECUTED (2026-09-17, verdict FAIL).
  //
  // The spec's own D5 ladder, which §5.5 says is the EXPECTED GI shape rather than an
  // edge case: a trial on the 42-day default whose owner meets `This trial is done` at
  // days 42, 56 and 70 and taps `Keep going` each time. `stateFor` returns `milestone`
  // only at `overrunDays === 0`, so every tap is exactly on time and the trial is never
  // past its window. PR 2's COALESCE keeps `initial = 42`; `set_at` is the day-70 tap.
  //
  // The move-anchored arithmetic printed "— 28 days past that window", accusing the
  // owner of running 28 days past the prescribed window before reacting. It never
  // happened: `initial` is the FIRST window and `set_at` the LAST change, and D2(a)
  // chose three columns over a history table, so the record cannot distinguish this
  // ladder from a single 42→84 move after a real 28-day overrun. §6.9 forbids scoring
  // the owner even where the arithmetic is right; here the arithmetic was about a
  // history that did not occur.
  const page = windowPage({
    dayOfTrial: 75,
    targetDurationDays: 84,
    targetDurationDaysInitial: 42,
    movedOnDayOfTrial: 70,
  })
  assert.match(page, /Window extended from 42 days; last moved [A-Z][a-z]+ \d+ \(day 70\)\./)
  assert.ok(!/28 days past/.test(page), 'no overrun that never happened')

  // What the record DOES support, and what it now says: the trial's own length against
  // the window it was designed for. True under one move and under five, and a statement
  // about the TRIAL rather than about when the owner acted.
  assert.match(page, /The trial has run 33 days past that original window\./)
})

Deno.test('CUL-1041 — the overrun is silent where the day phrase already discloses one', () => {
  // Two "past the window" counts in adjacent sentences left a pronoun whose nearest
  // antecedent was the wrong window (`adversarial-reviewer`): "day 70 — 30 days past the
  // 40-day window" beside "42 days past that original window". The clause exists to fill
  // the hole the extension makes; where the extension made no hole, it says nothing.
  const stillOverrun = windowPage({
    dayOfTrial: 70,
    targetDurationDays: 40,
    targetDurationDaysInitial: 28,
    movedOnDayOfTrial: 50,
  })
  assert.match(stillOverrun, /day 70 — 30 days past the 40-day window/)
  assert.match(stillOverrun, /Window extended from 28 days; last moved [A-Z][a-z]+ \d+ \(day 50\)\./)
  assert.ok(!/past that original window/.test(stillOverrun), 'one overrun sentence, not two')

  // And the pronoun is only ever used where its antecedent is in the same sentence.
  const inWindow = windowPage({
    dayOfTrial: 50,
    targetDurationDays: 64,
    targetDurationDaysInitial: 28,
    movedOnDayOfTrial: 40,
  })
  assert.match(inWindow, /Window extended from 28 days;.*The trial has run 22 days past that original window\./)
})
// ════════════════════════════════════════════════════════════════════════════════
// §5.4 ON THE REPORT PATH — what the vet actually reads across one extension tap
// ════════════════════════════════════════════════════════════════════════════════
//
// CUL-1036 (trial window PR 0) · `docs/nyx-trial-extension-requirements.md` §5.4,
// TE-6, §5.6 · the repair is CUL-1038 (PR 1b), ruled D7(c) — freeze the denominator
// at `target_duration_days_initial` AND disclose the window move. When it lands, the
// expected failure at the foot of this block goes RED; that is the repair signal.
//
// ── WHY THIS BLOCK EXISTS SEPARATELY FROM `guards/trialWindow.test.ts` ──────────
// That guard drives `computeTrialFacts` with no scope — the CLIENT read. The report
// ALWAYS passes `scopeStart` / `scopeEnd` (`trial.ts:802`), so the numbers §5.4
// quotes were never the numbers this page prints. §5.6 records the gap in its own
// words: "no live Deno render — two report strings were TRANSCRIBED, not executed".
//
// This executes them. Raw events → `assembleReport` → `renderReport` → the text a
// clinician reads, twice, with `targetDurationDays` as the only difference between
// the two runs. Not one meal is added, removed or edited.
//
// ── WHAT IT FOUND ──────────────────────────────────────────────────────────────
// The transcription was directionally right and numerically wrong, and the real
// numbers are worse — because the scope a diet-trial owner actually gets is rung 1,
// "since the most recent vet visit", and that is the shortest window on the page:
//
//   DEFAULT SCOPE      10 of 28 days → 32 of 50 days
//   SINCE-VISIT SCOPE   0 of 9 days  → 22 of 31 days
//
// A literal ZERO becomes an affirmative "all 22 matched the trial diet or a
// permitted food", on a tap that carries no information about the record. The owner
// who is most likely to hit this is the one this product is for: sent home from a
// vet visit on an elimination diet, which is exactly the record rung 1 scopes to.
//
// ── AND THE TAP DELETES THE PAGE'S OWN DISCLOSURE ──────────────────────────────
// The day line goes from "day 50 — 22 days past the 28-day window" to "day 50 of
// 64". The one sentence telling the clinician this trial had outrun its window is
// what the tap removes — the same shape the owner's card shows, on the document
// that matters more. §5.4's "nothing says the window moved" understates it: the
// thing that did say so is the casualty.

/** The window this trial was DESIGNED against — the shipped GI default, and the
 *  value migration 068's backfill stamped into `target_duration_days_initial` for
 *  every row live at apply time. It does NOT move when the owner extends. */
const GATE_TARGET_DESIGNED = 28

/** The §5.4 record as the report receives it: a GI trial on the shipped 28-day
 *  default, 10 of days 1–28 logged, then every day to day 50, read on day 50.
 *  Only `targetDurationDays` varies between the two runs.
 *
 *  ⚠ THE ROW SHAPE CHANGED WITH CUL-1038 (PR 1b), and it changed TOWARD
 *  production, not away from it (C-35: a fixture that cannot exist in production
 *  is green over nothing). Round 1 of this fixture carried no
 *  `targetDurationDaysInitial` at all, which was the pre-068 row. Since migration
 *  068 applied, every live trial carries the backfilled column, and the shipped
 *  extension path (`extendTrial`, lib/dietTrialSetup.ts) writes ONLY
 *  `target_duration_days` — so the row a real tap produces is
 *  `{initial: 28, current: 64}`, which is what the two runs below are.
 *
 *  What did NOT change is the requirement: the `expectedFailure` at the foot of
 *  this block is byte-identical to the one PR 0 shipped. The oracle was never the
 *  fixture's row shape; it is that nothing the owner does may move what the page
 *  states. A separate test below drives the un-stamped row, so the fallback this
 *  freeze keeps is pinned rather than assumed. */
function gateInput(targetDurationDays: number, over: Partial<ReportInput> = {}): ReportInput {
  const events = [...days('2026-06-01', '2026-06-10'), ...days('2026-06-29', '2026-07-20')].map((d) =>
    meal({ date: d, brand: 'Royal Canin', product: 'Hydrolyzed HP', foodItemId: 'f-hp', proteins: ['soy'] }),
  )
  return baseInput({
    now: '2026-07-20T18:00:00Z',
    events,
    dietTrials: [
      {
        id: 'trial-gi',
        foodItemId: 'f-hp',
        startedAt: '2026-06-01',
        targetDurationDays,
        targetDurationDaysInitial: GATE_TARGET_DESIGNED,
        status: 'active',
        completedAt: null,
        endedAt: null,
        indication: 'gi',
        vetName: 'Dr. Chen',
        foodLabel: 'Royal Canin Hydrolyzed HP',
        primaryProtein: 'soy',
        proteins: ['soy'],
        allowedFoods: [TRIAL_FOOD],
      },
    ],
    ...over,
  })
}

/** The tap: 28 + `extensionDays('gi')` from day 50, which the shipped arithmetic
 *  resolves to 64. Written as a literal here because this file cannot import the
 *  app's `lib/dietTrialCompletion.ts` without pulling it into the Edge Function's
 *  module graph — `guards/trialWindow.test.ts` derives it from the real function and
 *  asserts it equals 64, so the two cannot drift without that guard reding. */
const GATE_TARGET_AFTER = 64

/** The rung-1 scope every diet-trial owner gets: a vet visit inside the trial. Day
 *  20 of the trial, which is where the owner was told to start the diet's recheck
 *  clock — the ordinary case, not a contrived one. */
const SINCE_VISIT: Partial<ReportInput> = {
  vetVisits: [{ visitedAt: '2026-06-20', clinicName: 'Clinic', vetName: 'Dr. Chen', reason: 'recheck' }],
}

function gatePage(targetDurationDays: number, over: Partial<ReportInput> = {}): string {
  return plain(renderReport(assembleReport(gateInput(targetDurationDays, over))))
}

Deno.test('§5.4 report path — REPAIRED: the default scope does not move on the tap', () => {
  const before = gatePage(28)
  const after = gatePage(GATE_TARGET_AFTER)

  // ⚠ WHAT THIS TEST SAID BEFORE CUL-1038, kept because the executed record is
  // the point of this block: `after` read "Meals logged on 32 of 50 days
  // (Jun 1 – Jul 20, 2026)" and "all 32 matched the trial diet or a permitted
  // food", where `before` read "10 of 28" and "too sparse to read that as a clean
  // elimination". One tap, no new meal.
  //
  // The denominator is now frozen at the DESIGNED window, so both runs read the
  // sentence the record earns.
  assert.match(before, /Meals logged on 10 of 28 days \(Jun 1 – Jun 28, 2026\)\./)
  assert.match(after, /Meals logged on 10 of 28 days \(Jun 1 – Jun 28, 2026\)\./)

  for (const page of [before, after]) {
    assert.match(page, /too sparse to read that as a clean elimination/)
    assert.ok(!/all \d+ matched the trial diet or a permitted food/.test(page))
  }

  // NON-VACUITY: the two pages must not be identical documents, or this is
  // asserting that the tap did nothing at all rather than that it did not move
  // the RECORD's claims. The day line legitimately follows the live window.
  assert.notEqual(before, after)
})

Deno.test('§5.4 report path — REPAIRED: since the vet visit, ZERO stays ZERO', () => {
  // The scope a diet-trial owner actually gets (rung 1), and the worst instance
  // this page ever had: before the freeze, "Meals logged on 0 of 9 days" became
  // "22 of 31" and "all 22 matched the trial diet or a permitted food" on one
  // tap. A literal zero bought an affirmative all-clean claim.
  const before = gatePage(28, SINCE_VISIT)
  const after = gatePage(GATE_TARGET_AFTER, SINCE_VISIT)

  assert.match(before, /Meals logged on 0 of 9 days \(Jun 20 – Jun 28, 2026\)\./)
  assert.match(after, /Meals logged on 0 of 9 days \(Jun 20 – Jun 28, 2026\)\./)

  for (const page of [before, after]) {
    assert.match(page, /too sparse to read that as a clean elimination/)
    assert.ok(!/all \d+ matched the trial diet or a permitted food/.test(page))
    // Both runs really are the narrowed scope — otherwise this test would be the
    // one above wearing a different name.
    assert.ok(!/Jun 1 – /.test(page))
  }
})

Deno.test('§5.4 report path — the overrun disclosure SURVIVES the tap (D7c half 2)', () => {
  // ⚠ THIS TEST INVERTED WITH CUL-1038. It used to assert the defect: the day
  // line went from "day 50 — 22 days past the 28-day window" to "day 50 of 64",
  // deleting the one sentence telling a clinician this trial had outrun the
  // window it was designed against.
  //
  // Half of that is CORRECT and stays: the day line describes the window IN FORCE
  // TODAY, and after a genuine extension that window really is 64 days. An
  // extension is supposed to move belief. What was wrong is that nothing else on
  // the page carried the overrun fact once the day line stopped.
  const before = gatePage(28)
  const after = gatePage(GATE_TARGET_AFTER)

  assert.match(before, /day 50 — 22 days past the 28-day window/)
  assert.match(after, /day 50 of 64/)

  // The coverage disclosure now carries it on BOTH sides — this is the C-38 debt
  // `lib/dietTrial.ts`'s tail clip has owed since B-422, and the reason the
  // freeze is legible rather than merely correct.
  //
  // ⚠ THE COPY CHANGED WITH R2. It read "This trial has run past the window it
  // was designed against", which asserted an overrun the day line denies on an
  // extended trial ("day 50 of 64") — the sentence that would reconcile them
  // names a window MOVE, and that needs `target_duration_set_at` (PR 4). It now
  // describes the MEASURE, which is what the reader needs to read the ratio, and
  // carries the excluded span as a NUMBER (C-3).
  for (const page of [before, after]) {
    assert.match(page, /Coverage above is measured over the trial’s original window\./)
  }

  // ── AND THE EXCLUDED SPAN, ONLY WHERE THERE IS ONE (C-3) ───────────────────
  //
  // Before the tap the designed window IS the window in force, so there is no
  // span to state and the page says one thing. After it the two diverge, and the
  // page states the difference as a NUMBER rather than gesturing at it — which is
  // what the first cut lost when it replaced a quantified denominator (`32 of 50`)
  // with an unquantified clause. This asymmetry is the `gateCoverage` contract
  // rendered: one fact on the ordinary record, two only where the record holds
  // two.
  assert.ok(!/The trial has run \d+ days in all/.test(before))
  assert.match(after, /The trial has run 50 days in all/)
  assert.match(after, /the 22 since that window closed are not in the ratio above/)
  assert.match(after, /the record holds a meal on 22 of them/)

  // It never claims the WINDOW MOVED — that is `target_duration_set_at`, which
  // nothing writes yet, and §5.1's sentence is PR 4's.
  assert.ok(!/window (was )?(extended|changed|moved)/i.test(after))
})

Deno.test('§5.4 report path — an UNSTAMPED row keeps the pre-repair behaviour exactly', () => {
  // THE RESIDUAL, PINNED RATHER THAN ASSUMED. `target_duration_days_initial` is
  // NULL on a trial created between migration 068 and the stamp CUL-1038 adds to
  // `startDietTrial` — and on any row a client wrote in that gap. The module
  // treats NULL as "not recorded", never as a number, and falls back to the live
  // target, which is the pre-repair arithmetic preserved exactly.
  //
  // It is a test rather than a comment because "the fallback is the old
  // behaviour" is a claim about executed code, and because this is the shape
  // where the hazard survives.
  //
  // ⚠ ITS SCOPE IS NOT BOUNDED. This said "bounded by the create-stamp"; that
  // stamp was removed when the code review traced a clobber through the push, so
  // CUL-1038 is reads-only and EVERY trial created until CUL-1051 + PR 2 land
  // carries NULL here. 068's backfill covers the rows that existed when it
  // applied and nothing after.
  const unstamped = (targetDurationDays: number): string => {
    const input = gateInput(targetDurationDays)
    input.dietTrials[0].targetDurationDaysInitial = null
    return plain(renderReport(assembleReport(input)))
  }
  const before = unstamped(28)
  const after = unstamped(GATE_TARGET_AFTER)

  assert.match(before, /Meals logged on 10 of 28 days/)
  assert.match(after, /Meals logged on 32 of 50 days/)
  assert.match(before, /too sparse to read that as a clean elimination/)
  assert.match(after, /all 32 matched the trial diet or a permitted food/)
})

// ── THE REQUIREMENT, PROMOTED (CUL-1038) ────────────────────────────────────
//
// PR 0 shipped this as an `expectedFailure`: it passed while TE-6 was violated
// and failed the moment the requirement held, so a repair could not land without
// coming through this line. The assertion body below is BYTE-IDENTICAL to the one
// PR 0 wrote — only the wrapper is gone. That is the whole value of the marker:
// the oracle was fixed before the fix was, and it is the same oracle.
Deno.test('§5.4 report path — TE-6: one tap may not move what the vet report states [CUL-1038]', () => {
  // The requirement at the layer that matters, over BOTH scopes, because a repair
  // that holds on the full window and not on the since-visit one has not held
  // where the wedge's own owner reads it.
  for (const over of [{}, SINCE_VISIT]) {
    const before = gatePage(28, over)
    const after = gatePage(GATE_TARGET_AFTER, over)
    const sparse = (t: string) => /too sparse to read that as a clean elimination/.test(t)
    const claim = (t: string) => /all \d+ matched the trial diet or a permitted food/.test(t)
    assert.equal(sparse(after), sparse(before))
    assert.equal(claim(after), claim(before))
  }
})


Deno.test('PR 1b × PR 4 — both window sentences on ONE page, saying different things', () => {
  // THE MERGE QUESTION, ASKED OF THE RENDERED PAGE. Until this branch merged main,
  // the two features had never been rendered together: §5.4's fixture carried no
  // provenance and CUL-1041's carried no silent tail. A real extended trial now has
  // both, so the page can carry both sentences — and the risk is that they read as
  // two answers to one question (the C-3 / one-record-two-answers class this repo
  // treats as a defect).
  //
  // They are ADJACENT, not overlapping: CUL-1041 says the window MOVED and when;
  // CUL-1038 says what the coverage ratio is MEASURED OVER. Asserted here rather
  // than argued, because "they do not overlap" is a claim about rendered text.
  const input = gateInput(GATE_TARGET_AFTER)
  input.dietTrials[0].targetDurationSetAt = '2026-07-10T14:00:00Z'
  const page = plain(renderReport(assembleReport(input)))

  // PR 4's sentence: the window moved, and from what.
  assert.match(page, /extended from 28 days/)
  // PR 1b's: what the ratio is measured over, and what it leaves out.
  assert.match(page, /Coverage above is measured over the trial’s original window\./)
  assert.match(page, /are not in the ratio above/)

  // NEITHER STATES THE OTHER'S FACT. PR 1b's sentence never says the window moved
  // (it cannot know — it reads `initial`, not `set_at`), and PR 4's never claims
  // anything about coverage.
  assert.ok(!/Coverage above is measured[^.]*\b(extended|moved|changed)\b/.test(page))

  // And the ratio really is the frozen one, on a page that also says it moved —
  // which is the whole point of the two facts being separable.
  assert.match(page, /Meals logged on 10 of 28 days/)
})

Deno.test('§5.4 report path — the scan-grid tile carries the same disclosure as the sentence', () => {
  // THE TWO SURFACES MUST NOT DISAGREE ABOUT ONE NUMBER — the tile is the
  // scan-grid twin of the coverage sentence, and `render.ts`'s own comment says
  // so. The sentence is covered by the tests above; without this the tile's note
  // could lose its gate, change its wording, or vanish, and nothing would notice.
  // (Gap named by `code-reviewer` on this PR.)
  const overrun = gatePage(28)
  assert.match(overrun, /over the trial’s original window, not the days since/)

  // THE GATE, proven by its OFF state over a record that differs in one way only:
  // read on the last day of the prescribed window, so nothing has overrun. Without
  // this half the assertion above passes over an unconditional string.
  const inWindow = gatePage(28, { now: '2026-06-28T18:00:00Z' })
  assert.ok(!/not the days since/.test(inWindow))
  assert.ok(!/Coverage above is measured over the trial’s original window/.test(inWindow))
  // …and it really is the same page, still printing a coverage tile to hang the
  // note on — otherwise the absence proves nothing (C-41).
  assert.match(inWindow, /record coverage — not intake, not a clean-elimination count/)
  assert.match(overrun, /record coverage — not intake, not a clean-elimination count/)
})

// ── MERGE NOTE (PR 1b × PR 4) ───────────────────────────────────────────────
//
// PR 4 (CUL-1041) landed on main while this branch was open and re-stated the
// §5.4 report-path marker as PR 0 left it — an `expectedFailure`. It is PROMOTED
// here, with the body byte-identical, because this branch is the repair: the
// freeze plus the ratio/verdict split is what makes it hold. PR 4's own tests
// below are kept verbatim; the two features are adjacent on the page and do not
// assert over each other — PR 4 says the window MOVED (and who asked), this says
// what the coverage ratio is MEASURED OVER.


Deno.test('CUL-1041 — the page-1 headline marks a target that is not the original plan', () => {
  // `vet-report-cold-read` returned NOT READY on this: the headline is what a 60-second
  // scan reads first, the trial block sits below the weight and at-a-glance blocks, and
  // "day 50 of 64" unqualified reads as the plan. PM ruled (a) — a short marker here,
  // the detail staying in the block.
  const page = windowPage({
    dayOfTrial: 50,
    targetDurationDays: 64,
    targetDurationDaysInitial: 28,
    movedOnDayOfTrial: 40,
  })
  // The marker rides the headline's own day phrase, ABOVE the block.
  assert.match(page, /as a diet trial — day 50 of 64 \(window extended\)\. (<b>)?No symptom entry was logged/)
  // And the block still carries the whole sentence; the marker replaces nothing.
  assert.match(page, /Window extended from 28 days; last moved [A-Z][a-z]+ \d+ \(day 40\)\./)

  // HEADLINE ONLY. The "Trial diet" row at the foot of page 1 repeats the day phrase and
  // is deliberately unmarked, because it sits BELOW the block — by the time a reader is
  // there, the full clause is behind them. Mark the number where the reader meets it
  // before the explanation, never after.
  assert.equal(page.match(/\(window extended\)/g)?.length, 1, 'exactly one marker on the page')
})

Deno.test('CUL-1041 — an unmoved window adds no headline marker at all', () => {
  const page = windowPage({ dayOfTrial: 50, targetDurationDays: 64 })
  assert.match(page, /as a diet trial — day 50 of 64\. (<b>)?No symptom entry was logged/)
  assert.ok(!/\(window /.test(page), 'no marker, and no empty parenthetical')
})

Deno.test('CUL-1041 — the headline marker takes the arithmetic\u2019s verb, not the feature\u2019s name', () => {
  // A shortened window announced as an extension on the most-scanned line of the page
  // would be §5.2's laundering with a louder voice.
  const page = windowPage({
    dayOfTrial: 30,
    targetDurationDays: 28,
    targetDurationDaysInitial: 56,
    movedOnDayOfTrial: 28,
    status: 'completed',
    stoppedReason: 'completed',
  })
  assert.match(page, /\(window shortened\)/)
  assert.ok(!/\(window extended\)/.test(page))
})

Deno.test('CUL-1041 — a named vet and the window marker never share the headline sentence', () => {
  // `vet-report-cold-read` (focused re-read, 2026-09-17) MADE this binding rather than
  // predicting it: "(window extended)" is an agentless passive, and with a named vet four
  // words earlier in the same sentence it inherits him. The reviewer would have left the
  // consult believing a named colleague set the current endpoint.
  const moved = windowPage({
    dayOfTrial: 50,
    targetDurationDays: 64,
    targetDurationDaysInitial: 28,
    movedOnDayOfTrial: 40,
    vetName: 'Dr. A. Chen',
  })
  const headline = moved.slice(moved.indexOf('Tracking'), moved.indexOf('No symptom entry was logged'))
  assert.match(headline, /day 50 of 64 \(window extended\)/, 'the marker survives')
  assert.ok(!/Dr\. A\. Chen/.test(headline), 'and the name is not in the sentence with it')

  // The name is not LOST — the block restates it, scoped to what it attributes.
  assert.match(moved, /Trial directed by Dr\. A\. Chen\./)
})

Deno.test('CUL-1041 — an unmoved window keeps the headline exactly as it always rendered', () => {
  // The suppression is conditional, and this is the case that must not move: no window
  // has ever moved on the overwhelming majority of reports, and this line is theirs.
  const still = windowPage({ dayOfTrial: 50, targetDurationDays: 64, vetName: 'Dr. A. Chen' })
  assert.match(still, /Tracking .* as a diet trial, directed by Dr\. A\. Chen — day 50 of 64\./)
  assert.ok(!/\(window /.test(still))
})

Deno.test('CUL-1041 — the UNATTESTED extension is the dangerous one, and carries no name anywhere near it', () => {
  // The cold read's sharpest point: with the box unticked there is no corrective
  // sentence downstream, so a name left in the headline stands uncorrected over a record
  // that holds no attestation for the change at all — "the less the record knows, the
  // less the page hedges". Absence rendered as a positive.
  const unattested = windowPage({
    dayOfTrial: 50,
    targetDurationDays: 64,
    targetDurationDaysInitial: 28,
    movedOnDayOfTrial: 40,
    targetDurationVetDirected: false,
    vetName: 'Dr. A. Chen',
  })
  const headline = unattested.slice(
    unattested.indexOf('Tracking'),
    unattested.indexOf('No symptom entry was logged'),
  )
  assert.ok(!/Dr\. A\. Chen/.test(headline))
  // And still no attribution of any kind on the change itself, in either direction.
  assert.match(unattested, /A trial’s window can be changed by its owner; Culprit cannot say who asked for this one\./)
  assert.ok(!/a vet asked for/.test(unattested))
  assert.ok(!/on their own|owner decided/i.test(unattested))
})

Deno.test('CUL-1041 — the attested clause severs the referent and drops the shared verb', () => {
  // A second cold read MEASURED the binding the indefinite article was supposed to stop:
  // "a vet" had exactly one antecedent on the page, twenty words later, and both clauses
  // said *directed*. An indefinite noun phrase with one available antecedent in the same
  // paragraph is an anaphor, not an ambiguity — and indefinite-then-named is the order
  // that closes one. ~80% confidence the reader binds.
  const page = windowPage({
    dayOfTrial: 56,
    targetDurationDays: 84,
    targetDurationDaysInitial: 56,
    movedOnDayOfTrial: 50,
    targetDurationVetDirected: true,
    vetName: 'Dr. Sarah Kim',
  })
  const row = page.slice(page.indexOf('Elimination diet trial'), page.indexOf('Record'))

  // 1. The record's inability to resolve it is STATED, not implied by an article.
  assert.match(row, /Owner reports a vet asked for that last move; Culprit cannot say which vet, or what the window was just before it(, so the change from \d+ days may not all be a vet’s)?\./)

  // 2. The lexical echo is gone: `directed` appears once in the row, on the TRIAL.
  assert.equal(row.match(/directed/g)?.length, 1, 'one "directed" in the row, and it is the trial\u2019s')
  assert.match(row, /Trial directed by Dr\. Sarah Kim\./)

  // 3. And the change is still never asserted as that clinician\u2019s.
  assert.ok(!/Dr\. Sarah Kim (asked|directed|extended)/.test(row))
})

Deno.test('CUL-1041 brief C — the unattested change says the record cannot say, and blames nobody', () => {
  // PM ruled (a), 2026-09-17, a deliberate deviation from §5.1's "the clause is simply
  // absent". Two independent cold reads measured the same thing: silence next to a named
  // vet is read as concurrence (~55–60%), INVISIBLY, because a cold reader cannot see a
  // sentence that is missing. Absence of a disclaimer was being rendered as attribution.
  const page = windowPage({
    dayOfTrial: 50,
    targetDurationDays: 64,
    targetDurationDaysInitial: 28,
    movedOnDayOfTrial: 40,
    targetDurationVetDirected: false,
    vetName: 'Dr. Sarah Kim',
  })
  assert.match(page, /A trial’s window can be changed by its owner; Culprit cannot say who asked for this one\./)

  // §8.8 STILL HOLDS, and this is the whole reason the sentence is allowed: it attributes
  // the change to NOBODY. Not to a vet, and — the rule §5.1 actually exists to enforce —
  // not to the owner either.
  assert.ok(!/a vet asked for/.test(page), 'no vet is credited')
  assert.ok(!/on their own|owner decided|the owner extended/i.test(page), 'and no owner is blamed')
  assert.ok(!/Dr\. Sarah Kim (asked|extended|changed)/.test(page))

  // The named vet is still on the page, still scoped to the trial — what changed is that
  // the reader can no longer reach him from the window change through a gap.
  assert.match(page, /Trial directed by Dr\. Sarah Kim\./)
})

Deno.test('CUL-1041 brief C — the two arms are one sentence shape, differing only in what is unknown', () => {
  // A clinician reading two reports should meet the same construction on both, not a
  // presence on one and an absence on the other that they would have to notice.
  const shared = {
    dayOfTrial: 50,
    targetDurationDays: 64,
    targetDurationDaysInitial: 28,
    movedOnDayOfTrial: 40,
    vetName: 'Dr. Sarah Kim',
  }
  const attested = windowPage({ ...shared, targetDurationVetDirected: true })
  const not = windowPage({ ...shared, targetDurationVetDirected: false })
  assert.match(attested, /Owner reports a vet asked for that last move; Culprit cannot say which vet, or what the window was just before it(, so the change from \d+ days may not all be a vet’s)?\./)
  assert.match(not, /A trial’s window can be changed by its owner; Culprit cannot say who asked for this one\./)
  // Same subject on both arms.
  for (const p of [attested, not]) assert.match(p, /Culprit cannot say/)
})

Deno.test('CUL-1041 brief C — it fires on the window move, not on whether a vet is named', () => {
  // Conditioning it on `vetName` would make a sentence ABOUT THE CHANGE appear and vanish
  // on a field that is not about the change. The reviewer's finding did not need a name:
  // "a vet's default prior is that changes to a vet-directed plan are vet-directed".
  const noVet = windowPage({
    dayOfTrial: 50,
    targetDurationDays: 64,
    targetDurationDaysInitial: 28,
    movedOnDayOfTrial: 40,
    vetName: null,
  })
  assert.match(noVet, /A trial’s window can be changed by its owner; Culprit cannot say who asked for this one\./)

  // And a window that never moved says nothing about attribution at all — there is no
  // change to be unable to attribute.
  const unmoved = windowPage({ dayOfTrial: 50, targetDurationDays: 64, vetName: 'Dr. Sarah Kim' })
  assert.ok(!/Culprit cannot say/.test(unmoved))
})

Deno.test('CUL-1041 — the change and the trial’s named vet are never in one row', () => {
  // The four mechanisms the fourth cold read named are all properties of ONE JOINED
  // PARAGRAPH, not of any sentence in it. This pins the two that a future edit could
  // silently undo by moving the clause back: same-row adjacency, and order.
  const page = windowPage({
    dayOfTrial: 50,
    targetDurationDays: 64,
    targetDurationDaysInitial: 28,
    movedOnDayOfTrial: 40,
    targetDurationVetDirected: true,
    vetName: 'Dr. Sarah Kim',
  })
  const trialRow = page.slice(page.indexOf('Elimination diet trial'), page.indexOf('Window change'))
  // 1. The vet's name is in the TRIAL row, and the change is not.
  assert.match(trialRow, /Trial directed by Dr\. Sarah Kim\./)
  assert.ok(!/Window extended from/.test(trialRow), 'the change has left the identity row')
  assert.ok(!/a vet asked for/.test(trialRow), 'and so has its attribution')

  // 2. ORDER: the name comes first, the record's limit last — so the disclaimer is the
  //    reader's final state on attribution rather than the thing the name back-fills.
  assert.ok(
    page.indexOf('Trial directed by Dr. Sarah Kim') < page.indexOf('Culprit cannot say'),
    'the record’s limit is read after the name, not before it',
  )
})

Deno.test('CUL-1041 — the unattested clause names the CAPABILITY, not just the gap', () => {
  // The fifth cold read's mechanism 4, the "missing negative": a reader cannot tell
  // "Culprit cannot say who asked" apart from "the app has no field for this" — and read
  // as the latter it says nothing about this trial at all. *"Neither page ever says that
  // an owner can move the window. Without that one fact, 'cannot say who' is
  // indistinguishable from 'we forgot to write it down', and I will read it as the latter
  // every time."*
  const page = windowPage({
    dayOfTrial: 50,
    targetDurationDays: 64,
    targetDurationDaysInitial: 28,
    movedOnDayOfTrial: 40,
    targetDurationVetDirected: false,
    vetName: 'Dr. Sarah Kim',
  })
  // The capability is stated, so the silence that follows it is about this record.
  assert.match(page, /A trial\u2019s window can be changed by its owner/)
  assert.match(page, /Culprit cannot say who asked for this one\./)

  // It still blames nobody, which is why \u00a75.1's rule survives it.
  assert.ok(!/the owner (changed|extended|moved) (it|this|the window)/i.test(page))
  assert.ok(!/on their own|owner decided/i.test(page))
  assert.ok(!/Dr\. Sarah Kim (asked|extended|changed)/.test(page))
})

// ── CUL-2094 — a trial's length is counted in the OWNER's days ──────────────
//
// `ended_at` is a DATE the writing device stamps from its own local day; the report's
// "today" is the report zone's. When the owner's end date sat a day past the report's
// today, the trial was cut to the report's today and a full 56-day trial printed
// "Marked complete at day 55 — 1 day short of the 56-day window" in bold. Both report
// zones are fixed-offset (America/Phoenix UTC−7, Pacific/Noumea UTC+11), and each
// meal sits at local midday in its zone, so nothing here rides on DST or the runner.
const ZONE_MINUS_7 = 'America/Phoenix'
const ZONE_PLUS_11 = 'Pacific/Noumea'
const MIDDAY_UTC_IN: Record<string, string> = { [ZONE_MINUS_7]: '19:00:00', [ZONE_PLUS_11]: '01:00:00' }

function endedTrialInput(o: {
  startedAt: string
  endedAt: string
  target: number
  mealsTo: string
  now: string
  timezone: string
}): ReportInput {
  const input = wellLoggedTrialInput({ events: [], now: o.now, timezone: o.timezone })
  const t = input.dietTrials[0]
  t.startedAt = o.startedAt
  t.targetDurationDays = o.target
  t.status = 'completed'
  t.completedAt = o.endedAt
  t.endedAt = o.endedAt
  t.stoppedReason = 'completed'
  t.allowedFoods = [{ ...TRIAL_FOOD, allowedFrom: o.startedAt }]
  for (const d of days(o.startedAt, o.mealsTo)) {
    input.events.push(
      meal({ date: d, time: MIDDAY_UTC_IN[o.timezone], brand: 'Royal Canin', product: 'Hydrolyzed HP', foodItemId: 'f-hp', proteins: ['soy'] }),
    )
  }
  return input
}

for (const [tz, now] of [
  // A Noumea tap at 09:30 Jul 3 (22:30Z Jul 2) read in Phoenix at 16:30 Jul 2.
  [ZONE_MINUS_7, '2026-07-02T23:30:00Z'],
  // A Kiritimati tap at 00:30 Jul 3 (10:30Z Jul 2) read in Noumea at 21:45 Jul 2.
  [ZONE_PLUS_11, '2026-07-02T10:45:00Z'],
] as const) {
  Deno.test(`CUL-2094 — a trial run to day 56 of 56 is never called short when the report runs in ${tz}`, () => {
    const snap = assembleReport(
      endedTrialInput({ startedAt: '2026-05-09', endedAt: '2026-07-03', target: 56, mealsTo: '2026-07-01', now, timezone: tz }),
    )
    assert.equal(snap.trial!.trialDaysElapsed, 56)
    // The record is read to the report's today, where the owner's last day has not
    // begun: the span is "as of" that day, and the length is the owner's 56.
    assert.equal(snap.trial!.dayCounter, 55)
    assert.deepEqual(snap.trial!.trialDaysOutsideRange, { before: 0, after: 1 })
    const text = plain(renderReport(snap))
    assert.ok(/Completed: Royal Canin Hydrolyzed HP/.test(text), 'the headline lead')
    assert.ok(/55 days as of Jul 2, of a 56-day window/.test(text), 'the span, as of the report\u2019s day')
    assert.ok(/a trial that has run 56 — 1 trial day falls after it/.test(text), 'the owner\u2019s last day is named, not counted as a gap')
    assert.ok(/Ran its course — the full window was completed/.test(text), 'the stop row')
    assert.ok(!/short of the/.test(text), 'no shortfall')
    assert.ok(!/Marked complete early/.test(text), 'the headline lead')
    assert.ok(!/The trial ran \d+ of a planned/.test(text), 'the callout length sentence')
  })
}

for (const [tz, now] of [
  // A Pago Pago tap at 22:00 Jul 2 (09:00Z Jul 3) read in Phoenix at 02:05 Jul 3.
  [ZONE_MINUS_7, '2026-07-03T09:05:00Z'],
  // A New York tap at 22:00 Jul 2 (02:00Z Jul 3) read in Noumea at 13:05 Jul 3.
  [ZONE_PLUS_11, '2026-07-03T02:05:00Z'],
] as const) {
  Deno.test(`CUL-2094 — a trial ended at day 27 of 28 is never called complete when the report runs in ${tz}`, () => {
    const snap = assembleReport(
      endedTrialInput({ startedAt: '2026-06-06', endedAt: '2026-07-02', target: 28, mealsTo: '2026-07-02', now, timezone: tz }),
    )
    assert.equal(snap.trial!.trialDaysElapsed, 27)
    const text = plain(renderReport(snap))
    assert.ok(/Marked complete at day 27 — 1 day short of the 28-day window/.test(text), 'the stop row')
    assert.ok(/Marked complete early/.test(text), 'the headline lead')
    assert.ok(!/Ran its course/.test(text), 'no full-window claim')
  })
}

// Before/after: a trial whose end is on or before the report's today, or that has no
// end, renders exactly what it rendered before CUL-2094. Digests were captured from
// `main` at a8efdd9 by running this grid there. Re-captured at CUL-2283, which adds the record's
// last entry to every range box: with that line, its disclosure and the tail floor switched off,
// this grid reproduced the a8efdd9 digests exactly before they were replaced.
// Re-captured at CUL-2385, which drops the stylesheet's one font-variant-numeric rule: with that
// rule restored, this grid reproduced the previous digests exactly before they were replaced.
// Re-captured at CUL-2386, which turns off the sheet font's contextual alternates and resets the
// list marker: with those two rules removed, this grid reproduced the previous digests exactly
// before they were replaced.
// Re-captured at CUL-2443, which names the middle day an odd span leaves in neither half: a text
// diff of all 21 renders against the merge-base differed only in that "Symptoms vs logging" line.
// Re-recorded for CUL-2581: these trial fixtures run on a hydrolysed soy diet, so the trial line
// now reads "Soy (hydrolysed)" (diffed: the only change in the rendered page).
// Re-recorded for CUL-2718: none of these trials has a symptom logged, so the headline and tile 1
// now say so. With HEAD's render.ts this grid reproduced the previous digests; a diff of all 21
// renders differed only in those two lines.
// Re-recorded for CUL-2816: appendix B's protein note now claims only "the proteins shown", never
// "the protein on the front of the pack". A text diff of the renders against main differed only in
// that one note line.
// Re-recorded for CUL-3547: the glossary's Weight line no longer says a flag compares "the latest
// reading" with "the year before it". With only that line put back, all 21 previous digests match.
const CUL_2094_GOLDEN: Record<string, string> = {
  'endedPast/America/Phoenix': '5cab1fe142c1358c',
  'endedPast/window/America/Phoenix': '6dfd91029c951d47',
  'endedToday/America/Phoenix': 'a555c6c44d0e4b60',
  'endedToday/window/America/Phoenix': '78e75eee09030568',
  'endedOnTarget/America/Phoenix': 'e5bf00b898b5e555',
  'endedOnTarget/window/America/Phoenix': '53e6a32d655aeba8',
  'active/America/Phoenix': '5504d4fba50ea9be',
  'endedPast/Pacific/Noumea': '5cab1fe142c1358c',
  'endedPast/window/Pacific/Noumea': '6dfd91029c951d47',
  'endedToday/Pacific/Noumea': 'a555c6c44d0e4b60',
  'endedToday/window/Pacific/Noumea': '78e75eee09030568',
  'endedOnTarget/Pacific/Noumea': 'e5bf00b898b5e555',
  'endedOnTarget/window/Pacific/Noumea': '53e6a32d655aeba8',
  'active/Pacific/Noumea': 'd65bb17e3d39407e',
  'endedPast/UTC': '5cab1fe142c1358c',
  'endedPast/window/UTC': '6dfd91029c951d47',
  'endedToday/UTC': 'a555c6c44d0e4b60',
  'endedToday/window/UTC': '78e75eee09030568',
  'endedOnTarget/UTC': 'e5bf00b898b5e555',
  'endedOnTarget/window/UTC': '53e6a32d655aeba8',
  'active/UTC': '5504d4fba50ea9be',
}

Deno.test('CUL-2094 — every trial the fix does not reach renders byte-identically (before/after)', async () => {
  const cases: Array<[string, ReportInput]> = []
  for (const tz of [ZONE_MINUS_7, ZONE_PLUS_11, 'UTC']) {
    const now = `2026-07-02T${tz === ZONE_PLUS_11 ? '01' : tz === 'UTC' ? '12' : '19'}:30:00Z`
    for (const [name, endedAt, target] of [
      ['endedPast', '2026-06-20', 56],
      ['endedToday', '2026-07-02', 56],
      ['endedOnTarget', '2026-07-02', 55],
    ] as const) {
      const input = endedTrialInput({ startedAt: '2026-05-09', endedAt, target, mealsTo: '2026-07-02', now, timezone: tz })
      cases.push([`${name}/${tz}`, input])
      cases.push([`${name}/window/${tz}`, { ...input, requestedWindow: { startDate: '2026-05-20', endDate: '2026-06-15' } }])
    }
    cases.push([`active/${tz}`, wellLoggedTrialInput({ now, timezone: tz })])
  }
  const digests: Record<string, string> = {}
  for (const [key, input] of cases) {
    seq = 0
    const html = renderReport(assembleReport(input))
    const bytes = new TextEncoder().encode(html)
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
    digests[key] = [...hash.slice(0, 8)].map((b) => b.toString(16).padStart(2, '0')).join('')
  }
  if (Object.keys(CUL_2094_GOLDEN).length === 0) {
    console.log(JSON.stringify(digests, null, 2))
    assert.fail('no golden digests recorded')
  }
  assert.deepEqual(digests, CUL_2094_GOLDEN)
})

// ── CUL-2286 adversarial pass 1 — the noise caveat never rides a bounded subset or a flagged page ──
function refusingCatTrialInput(weights: Array<[number, string]>, engineFlags: ReportInput['engineFlags']): ReportInput {
  const input = wellLoggedTrialInput({ events: [], engineFlags })
  input.dietTrials[0].status = 'abandoned'
  input.dietTrials[0].completedAt = null
  input.dietTrials[0].endedAt = '2026-06-19'
  for (const d of days('2026-06-01', '2026-06-19')) {
    input.events.push(meal({ date: d, brand: 'Royal Canin', product: 'Hydrolyzed HP', foodItemId: 'f-hp', proteins: ['soy'], intakeRating: 'refused' }))
    input.events.push(meal({ date: d, time: '18:00:00', brand: 'Royal Canin', product: 'Hydrolyzed HP', foodItemId: 'f-hp', proteins: ['soy'], intakeRating: 'refused' }))
  }
  input.weightChecks = weights.map(([kg, d], i) => ({ eventId: `rw-${i}`, weightKg: kg, occurredAt: at(d, '15:00:00'), source: 'home_scale' as const }))
  input.weightHistory = input.weightChecks
  return input
}

Deno.test('CUL-2286 — a refusing cat with a firm weight flag never reads "a home scale moves about that much" (adversarial pass 1)', () => {
  // The whole record: 4.80, 4.78 before the trial, then 4.30 and 4.12 inside it. The trial-day
  // subset alone is a single-reading 0.18 kg drop, inside the band; the lane fires firm (14%).
  const input = refusingCatTrialInput([[4.8, '2026-05-01'], [4.78, '2026-05-10'], [4.3, '2026-06-02'], [4.12, '2026-06-18']], { on: ['engines_v3_en8'], readOk: true })
  const snap = assembleReport(input)
  assert.equal(snap.weight.trialChange!.withinNoise, true, 'the counterexample is live: the subset reads within_noise')
  assert.ok(snap.safetyFlags.some((f) => f.kind === 'weight_loss'), 'and the lane raised the weight flag')
  const text = plain(renderReport(snap))
  assert.ok(/Weight fell to 4\.12 kg/.test(text), 'the trial sentence still states the fall')
  assert.ok(!/moves about that much on its own/.test(text), 'and nothing on the page calls it scale noise')
})

Deno.test('CUL-2286 — two single readings on a refusing cat, no weight flag: the band row carries no noise caveat', () => {
  const input = refusingCatTrialInput([[4.4, '2026-06-01'], [4.25, '2026-06-19']], { on: [], readOk: true })
  const snap = assembleReport(input)
  const text = plain(renderReport(snap))
  const band = text.slice(0, text.indexOf('Diet trial'))
  assert.ok(/Weight fell to 4\.25 kg/.test(band), 'the weight fact composes with the refusal, above the fold')
  assert.ok(!/moves about that much on its own/.test(text), 'never a discount beside a live refusal flag')
})

// ── CUL-2509 — medication rows carry where they came from ─────────────────────────────

function cetirizineTrialInput(): ReportInput {
  const input = truncatedTrialInput()
  input.medicationItems = [{ id: 'mi-cet', genericName: 'cetirizine', brandName: 'Zyrtec', strength: null, route: 'oral', isPrescription: false, form: 'tablet' }]
  // Ad-hoc doses: four in the trial days before the window (Apr 25, Apr 26 ×2, May 10), two inside it.
  const dose = (id: string, date: string, over: Partial<ReportInput['doses'][number]> = {}) => ({
    eventId: id, occurredAt: at(date, '09:00:00'), medicationId: null, medicationItemId: 'mi-cet', adherence: 'given', doseAmount: null, pairedEventId: null, ...over,
  })
  const earlier = [dose('c1', '2026-04-25'), dose('c2', '2026-04-26'), { ...dose('c3', '2026-04-26'), occurredAt: at('2026-04-26', '19:00:00') }, dose('c4', '2026-05-10'), dose('c5', '2026-05-12', { adherence: 'missed' })]
  const inWindow = [dose('c6', '2026-06-25'), dose('c7', '2026-06-28', { howGiven: 'in_food' })]
  input.doses = inWindow
  input.lifetimeDoses = [...earlier, ...inWindow]
  for (const d of [...earlier, ...inWindow]) {
    input.events.push({ id: d.eventId, type: 'medication', occurredAt: d.occurredAt, occurredAtConfidence: 'witnessed', occurredAtEarliest: null, occurredAtLatest: null, severity: null, notes: null, loggedAt: d.occurredAt, meal: null })
  }
  return input
}

Deno.test('CUL-2509 — the builder writes each medication row’s provenance', () => {
  const snap = assembleReport(cetirizineTrialInput())
  const row = snap.trial!.medicationOverlap.find((m) => /cetirizine/i.test(m.drugName))!
  assert.equal(row.adHoc, true)
  assert.equal(row.itemId, 'mi-cet')
  const cc = snap.concurrentChanges.find((c) => /cetirizine/i.test(c.label))!
  assert.equal(cc.adHoc, true)
  assert.equal(cc.itemId, 'mi-cet')
})

Deno.test('CUL-2509 instance 3 — an ad-hoc row counts its days dosed in the earlier trial days', () => {
  const snap = assembleReport(cetirizineTrialInput())
  const row = snap.trial!.medicationOverlap.find((m) => /cetirizine/i.test(m.drugName))!
  // Apr 25, Apr 26 (twice), May 10 given; May 12 missed: 3 days.
  assert.equal(row.adHocEarlierTrialDoseDays, 3)
  const text = plain(renderReport(snap))
  assert.match(text, /dosed on 3 of the 42 earlier trial days this report leaves out/)
  // Without the lifetime read the count is unknown, never zero.
  const noLife = cetirizineTrialInput()
  delete noLife.lifetimeDoses
  const unknown = assembleReport(noLife).trial!.medicationOverlap.find((m) => /cetirizine/i.test(m.drugName))!
  assert.equal(unknown.adHocEarlierTrialDoseDays, null)
  // Pass 2 (QUIET): said as uncounted, never left out.
  assert.match(plain(renderReport(assembleReport(noLife))), /its dosing in the 42 earlier trial days this report leaves out could not be counted/)
})

Deno.test('CUL-2509 instance 2 — a dose logged "in food" with no meal paired reaches the diet history', () => {
  const snap = assembleReport(cetirizineTrialInput())
  assert.equal(snap.diet.medicationVehicles?.unresolvedDoses, 1)
  const text = plain(renderReport(snap))
  assert.match(text, /1 dose was logged in this window as given in food or a treat that does not resolve to a meal logged here, so the food is not named\./)
  assert.doesNotMatch(text, /no dose in this window was logged as given in food/)
  // Control: unanswered or "direct" is no vehicle.
  const direct = cetirizineTrialInput()
  direct.doses = direct.doses.map((d) => ({ ...d, howGiven: d.howGiven ? 'direct' : null }))
  assert.equal(assembleReport(direct).diet.medicationVehicles, null)
})

Deno.test('CUL-2509 pass 1 — an ad-hoc row with no item id is unknown, never 0; a short dose pull is a floor', () => {
  const noItem = cetirizineTrialInput()
  noItem.medicationItems = []
  noItem.doses = noItem.doses.map((d) => ({ ...d, medicationItemId: null }))
  noItem.lifetimeDoses = noItem.lifetimeDoses!.map((d) => ({ ...d, medicationItemId: d.eventId === 'c6' || d.eventId === 'c7' ? null : 'mi-cet' }))
  const row = assembleReport(noItem).trial!.medicationOverlap.find((m) => m.adHoc)!
  assert.equal(row.adHocEarlierTrialDoseDays, null)
  const short = cetirizineTrialInput()
  short.incompletePulls = ['medication_administrations']
  const snap = assembleReport(short)
  assert.equal(snap.trial!.medicationOverlap.find((m) => m.adHoc)!.adHocEarlierTrialDoseDaysIsFloor, true)
  assert.match(plain(renderReport(snap)), /dosed on at least 3 of the 42 earlier trial days/)
})

Deno.test('CUL-2509 pass 2 — a count that could not be taken is said, never left out or read as 0', () => {
  // A short pull with nothing read in the earlier days: unknown, never "at least 0".
  const short = cetirizineTrialInput()
  short.incompletePulls = ['medication_administrations']
  short.lifetimeDoses = short.lifetimeDoses!.filter((d) => d.eventId === 'c6' || d.eventId === 'c7')
  const snap = assembleReport(short)
  assert.equal(snap.trial!.medicationOverlap.find((m) => m.adHoc)!.adHocEarlierTrialDoseDays, null)
  const text = plain(renderReport(snap))
  assert.match(text, /its dosing in the 42 earlier trial days this report leaves out could not be counted/)
  assert.doesNotMatch(text, /at least 0 of the/)
})

// ── CUL-1919 — a course that ended before Day 1, inside its masking tail ──────
//
// QA fixture from the build note: oral prednisolone Jul 10–24 and a trial from Jul 26. The
// course overlaps nothing on the calendar, so the trial block said no medication overlapped
// and §7.2 printed "supports interpreting it" two days after a steroid stopped. The tail is
// the Signal's (`lib/maskingSpans.ts` MASK_TAIL_DAYS), so the boundary is derived from it.

const TAIL_NOW = '2026-08-21T12:00:00Z'

function tailCourse(drugName: string, startedAt: string, endedAt: string) {
  return {
    id: `med-${drugName}-${endedAt}`,
    medicationItemId: null,
    drugName,
    doseAmount: '5 mg',
    route: 'oral',
    dosesPerDay: 1,
    scheduleNotes: null,
    indication: 'itch',
    prescribedBy: 'Dr. Chen',
    startedAt,
    targetDurationDays: null,
    status: 'completed',
    endedAt,
    isPrescription: true,
  }
}

function lateTrialInput(medications: ReturnType<typeof tailCourse>[] = []): ReportInput {
  const input = wellLoggedTrialInput({
    now: TAIL_NOW,
    events: days('2026-07-26', '2026-08-21').map((d) =>
      meal({ date: d, brand: 'Royal Canin', product: 'Hydrolyzed HP', foodItemId: 'f-hp', proteins: ['soy'] }),
    ),
    medications,
  })
  input.dietTrials[0].startedAt = '2026-07-26'
  return input
}

Deno.test('CUL-1919 — prednisolone ended 2 days before the trial is named with its real dates and withholds §7.2', () => {
  const clean = plain(renderReport(assembleReport(lateTrialInput())))
  assert.ok(/supports interpreting it/.test(clean), 'the affirmative was there to be suppressed')

  const snap = assembleReport(lateTrialInput([tailCourse('Prednisolone', '2026-07-10', '2026-07-24')]))
  assert.deepEqual(snap.trial?.medicationOverlap, [], 'it does not overlap the trial on the calendar')
  assert.deepEqual(snap.trial?.maskingTailOverlap, [
    {
      drugName: 'Prednisolone',
      isSupplement: false,
      startedAt: '2026-07-10',
      endedOn: '2026-07-24',
      daysBeforeTrial: 2,
      unresolved: false,
    },
  ])

  const text = plain(renderReport(snap))
  const blockStart = text.indexOf('Diet trial the record, not a result')
  const block = text.slice(blockStart, text.indexOf('Symptom frequency', blockStart))
  assert.ok(/Medication during the trial ?Prednisolone · Jul 10–Jul 24 · ended Jul 24, 2 days before the trial;/.test(block), block)
  assert.ok(!/No medication or supplement is recorded as overlapping/.test(block), 'the row no longer reads clean')
  assert.ok(!/supports interpreting it/.test(text), 'the affirmative is withheld beside the steroid')
  assert.ok(
    /Prednisolone ended Jul 24, 2 days before the trial, and this report counts a drug that can hide signs as possibly acting for up to 6 weeks after the last dose, so a change in the signs the trial is measuring cannot be attributed to the diet alone\./.test(
      block,
    ),
    block,
  )
  assert.ok(
    /Medication ended before the trial but may still have been acting: Prednisolone \(ended Jul 24, 2 days before the trial\)/.test(text),
    'sheet 1 names it too',
  )
})

Deno.test('CUL-1919 — the tail boundary is MASK_TAIL_DAYS, the Signal’s own constant', () => {
  const inside = dayKeyPlus('2026-07-26', -MASK_TAIL_DAYS)
  const outside = dayKeyPlus('2026-07-26', -(MASK_TAIL_DAYS + 1))
  const a = assembleReport(lateTrialInput([tailCourse('Prednisolone', '2026-05-01', inside)]))
  assert.equal(a.trial?.maskingTailOverlap?.[0]?.daysBeforeTrial, MASK_TAIL_DAYS)
  const b = assembleReport(lateTrialInput([tailCourse('Prednisolone', '2026-05-01', outside)]))
  assert.deepEqual(b.trial?.maskingTailOverlap, [], 'a course whose tail ends the day before Day 1 is not in it')
})

Deno.test('CUL-1919 — only a drug that can mask carries a tail; an unreadable name counts as one', () => {
  const snap = assembleReport(
    lateTrialInput([
      // Carprofen is in the Signal's table and masks nothing (an NSAID can CAUSE GI signs; it is
      // not a tail). An antibiotic the table does not list reads as unresolved, as on the Signal.
      tailCourse('Carprofen', '2026-07-10', '2026-07-24'),
      tailCourse("Buddy's pills", '2026-07-10', '2026-07-20'),
    ]),
  )
  const tails = snap.trial?.maskingTailOverlap ?? []
  assert.deepEqual(tails.map((t) => [t.drugName, t.unresolved]), [["Buddy's pills", true]])
  const text = plain(renderReport(snap))
  assert.ok(/this report cannot tell what it is, so it counts it as a drug that may hide signs for up to 6 weeks/.test(text), text)
  assert.ok(!/supports interpreting it/.test(text))
})

Deno.test('CUL-1919 — a stored trial block without the field renders as it did before the fix', () => {
  const snap = assembleReport(lateTrialInput())
  delete (snap.trial as { maskingTailOverlap?: unknown }).maskingTailOverlap
  assert.doesNotThrow(() => renderReport(snap))
})

Deno.test('CUL-1919 — the v2 layout’s medication line names the course too', () => {
  const snap = assembleReport(lateTrialInput([tailCourse('Prednisolone', '2026-07-10', '2026-07-24')]))
  const doc = JSON.stringify(buildDocumentV2(snap, { owner: null, shortId: null, questions: [] }))
  assert.ok(/Not a test of the diet alone\. Ended before the trial: Prednisolone, ended Jul 24, 2 days before the trial/.test(doc), doc.slice(0, 400))
  assert.ok(!/No medication or supplement is recorded as overlapping the trial/.test(doc))
})

Deno.test('CUL-1919 adv pass 1 — an AD-HOC prednisolone course before the trial is found from the lifetime record', () => {
  // No regimen: doses Jul 10–24 only. The trial-anchored window opens the day before Day 1, so the
  // builder sees none of them; the lifetime record does, as production hands it over.
  const doses = days('2026-07-10', '2026-07-24').map((d) => ({
    eventId: id('dose'),
    occurredAt: at(d),
    medicationId: null,
    medicationItemId: 'mi-pred',
    adherence: 'given',
    doseAmount: '5 mg',
    pairedEventId: null,
  }))
  const input = lateTrialInput()
  input.doses = doses
  input.lifetimeDoses = doses
  input.medicationItems = [
    { id: 'mi-pred', genericName: 'Prednisolone', brandName: null, strength: '5 mg', route: 'oral', isPrescription: true },
  ] as ReportInput['medicationItems']
  const snap = assembleReport(input)
  assert.ok(
    (snap.medicationHistory?.entries ?? []).some((e) => e.source === 'doses' && e.lastDoseDay === '2026-07-24'),
    'the lifetime table holds the course',
  )
  const text = plain(renderReport(snap))
  const blockStart = text.indexOf('Diet trial the record, not a result')
  const block = text.slice(blockStart, text.indexOf('Symptom frequency', blockStart))
  assert.ok(/Prednisolone · Jul 10–Jul 24 · ended Jul 24, 2 days before the trial/.test(block), block)
  assert.ok(!/No medication or supplement is recorded as overlapping/.test(block))
  assert.ok(!/supports interpreting it/.test(text), 'the affirmative is withheld beside the ad-hoc steroid')
  const doc = JSON.stringify(buildDocumentV2(snap, { owner: null, shortId: null, questions: [] }))
  assert.ok(/Ended before the trial: Prednisolone, ended Jul 24, 2 days before the trial/.test(doc))
})

Deno.test('CUL-1919 adv pass 2 — a short medication pull never reads clean beside the trial', () => {
  const input = lateTrialInput()
  input.incompletePulls = ['medication_administrations']
  const snap = assembleReport(input)
  const text = plain(renderReport(snap))
  const blockStart = text.indexOf('Diet trial the record, not a result')
  const block = text.slice(blockStart, text.indexOf('Symptom frequency', blockStart))
  assert.ok(/Medication during the trial ?The medication record could not be read in full/.test(block), block)
  assert.ok(!/No medication or supplement is recorded as overlapping/.test(block))
  assert.ok(!/supports interpreting it/.test(text), 'the affirmative is withheld beside the gap')
  const doc = JSON.stringify(buildDocumentV2(snap, { owner: null, shortId: null, questions: [] }))
  assert.ok(/The medication record could not be read in full; a course before or during the trial may be missing/.test(doc))
  assert.ok(!/No medication or supplement is recorded as overlapping the trial/.test(doc))
})

// ── CUL-2707 — a refused trial's bottom line never calls it a broken elimination ──────────────
// The CUL-1823 refusal shape: 21 days, every rated feeding "ate some", the owner's stop reason
// "refused", one chicken treat on day 3. The refusal leads the box; the treat is a fact beside it,
// never "an elimination that was broken", and never a ratio that counts the refused bowls as fed.

function cul2707RefusalInput(stoppedReason: 'refused' | null = 'refused'): ReportInput {
  const events = days('2026-06-01', '2026-06-21').map((d) =>
    meal({ date: d, brand: 'Royal Canin', product: 'Hydrolyzed HP', foodItemId: 'f-hp', proteins: ['soy'], intakeRating: 'some' }),
  )
  events.push(meal({ date: '2026-06-03', time: '18:00:00', brand: 'Jerky Co', product: 'Chicken Jerky', foodItemId: 'f-jerky', foodType: 'treat', proteins: ['chicken'], ingredientsNotes: 'Chicken.' }))
  const input = wellLoggedTrialInput({ events })
  input.dietTrials[0].status = 'abandoned'
  input.dietTrials[0].endedAt = '2026-06-21'
  ;(input.dietTrials[0] as { stoppedReason?: string | null }).stoppedReason = stoppedReason
  return input
}

function interpretingBox(html: string): string {
  const m = html.match(/<div class="callout"><span class="k">Interpreting this record<\/span>([\s\S]*?)<\/div>/)
  assert.ok(m, 'the Interpreting this record box rendered')
  return plain(m![1])
}

Deno.test('CUL-2707 — a refused trial with one off-diet treat states the treat as a fact, never a broken elimination', () => {
  const snap = assembleReport(cul2707RefusalInput())
  assert.equal(snap.trial?.exposures.offDiet, 1, 'non-vacuity: the treat is the one off-diet feeding')
  const box = interpretingBox(renderReport(snap))
  assert.ok(/^\s*Not one rated feeding of the trial diet was finished \(0 of 21 finished\); the owner rated every one “ate some”, so this record documents a refusal rather than an elimination/.test(box), `the refusal leads: ${box}`)
  assert.ok(/Also fed off the trial diet: 1 feeding of Jerky Co Chicken Jerky, carrying chicken, on Jun 3, 2026 \(appendix C; a floor, not a total\)\./.test(box), `the treat is a fact: ${box}`)
  assert.ok(!/elimination that was broken/.test(box), `never a broken elimination: ${box}`)
  assert.ok(!/\d+ of \d+ feedings/.test(box), `no ratio counts the refused bowls as feedings: ${box}`)
})

Deno.test('CUL-2809 pass 1 — a sparse refused trial with an off-diet treat: the statement names no elimination and nothing hedges the treat', () => {
  const input = cul2707RefusalInput()
  // Keep the treat's day and every fourth day: 6 of 21 logged, below the floor, refusal intact.
  input.events = input.events.filter((e, n) => e.meal?.foodItemId === 'f-jerky' || n % 4 === 2)
  const snap = assembleReport(input)
  assert.equal(snap.trial?.belowCoverageFloor, true, 'non-vacuity: below the floor')
  assert.equal(snap.trial?.exposures.offDiet, 1, 'non-vacuity: the treat')
  const box = interpretingBox(renderReport(snap))
  assert.ok(/documents a refusal rather than an elimination/.test(box), `non-vacuity: the refusal leads: ${box}`)
  assert.ok(/which does not support reading this record as a trial result — the gaps are larger than the record\./.test(box), box)
  assert.ok(!/reading the elimination|elimination that was broken/.test(box), `no elimination verdict beside the refusal: ${box}`)
  assert.ok(/Also fed off the trial diet: 1 feeding/.test(box), box)
  assert.ok(/it does not make the logged off-diet feedings uncertain\./.test(box), box)
  assert.ok(!/either way|either direction/i.test(box), box)
})

Deno.test('CUL-2809 pass 1 — through the adapter, a record gap keeps the two-sided statement', () => {
  // Every feeding predates the food's allowed-from date: off-diet, and permitted later.
  const later = wellLoggedTrialInput()
  later.events = later.events.filter((_, n) => n === 0 || n % 6 === 0)
  later.dietTrials[0].allowedFoods = [{ ...TRIAL_FOOD, allowedFrom: '2026-07-20' }]
  const s = assembleReport(later)
  assert.equal(s.trial?.belowCoverageFloor, true)
  assert.ok((s.trial?.exposures.offDiet ?? 0) > 0 && s.trial?.exposures.fedBeforePermitted === s.trial?.exposures.offDiet, 'non-vacuity: only permitted-later rows')
  assert.ok(/interpreting this trial either way/.test(s.trial?.interpretabilityStatement ?? ''), s.trial?.interpretabilityStatement ?? 'null')
  assert.ok(/in either direction\./.test(interpretingBox(renderReport(s))))
})

Deno.test('CUL-2707 — without a refusal the same treat still reads as a broken elimination (CUL-2516 holds)', () => {
  const input = cul2707RefusalInput(null)
  for (const e of input.events) if (e.meal?.foodItemId === 'f-hp') e.meal.intakeRating = 'all'
  const box = interpretingBox(renderReport(assembleReport(input)))
  assert.ok(!/documents a refusal/.test(box), `non-vacuity: no refusal sentence: ${box}`)
  assert.ok(/The trial diet was not fed exclusively: 1 of \d+ feedings .*so this record shows an elimination that was broken, not a clean one\./.test(box), box)
})

Deno.test('CUL-2707 — the AI lead still requires a "trial is not clean" clause beside a refused trial (adversarial pass 1)', () => {
  // Only the old off-diet sentence matched the lead's bottom line; with it gone the table fell back
  // to the refusal sentence with nothing it had to say. The refusal's own clause is now the bottom line.
  const input = cul2707RefusalInput()
  // Logged days after the trial on another food, so the record is not thin and the lead is built.
  for (const d of days('2026-06-22', '2026-07-02')) input.events.push(meal({ date: d, brand: 'Purina', product: 'Chicken Kibble', foodItemId: 'f-after', proteins: ['chicken'], intakeRating: 'all' }))
  const snap = assembleReport(input)
  const f = buildLeadFacts(documentForLead(snap), {
    petName: snap.signalment.name, species: snap.signalment.species,
    recordStart: snap.scope.startDate, recordEnd: snap.scope.endDate, includeLookNotes: false,
  })
  if (!f.eligible) throw new Error(`non-vacuity: the record gets a lead, not ${f.reason}`)
  const reading = f.table.facts.filter((r) => r.role === 'trial_reading')
  const bottom = reading.filter((r) => r.required)
  assert.equal(bottom.length, 1, `one required trial reading: ${JSON.stringify(reading)}`)
  assert.match(String(bottom[0].text ?? ''), /documents a refusal rather than an elimination/)
  assert.ok((bottom[0].must_say ?? []).some((g) => g.includes('rather than an elimination')), JSON.stringify(bottom[0].must_say))
})

Deno.test('CUL-2707 — where the ratings do not show the diet refused, the off-diet break stays the verdict (adversarial pass 1)', () => {
  // The owner's stop reason says "refused" but every rated bowl was finished: the bowls are feedings
  // of the diet, so the ratio and "an elimination that was broken" stay.
  const input = cul2707RefusalInput()
  for (const e of input.events) if (e.meal?.foodItemId === 'f-hp') e.meal.intakeRating = 'all'
  const box = interpretingBox(renderReport(assembleReport(input)))
  assert.ok(/recorded as stopped because the diet was refused/.test(box), `non-vacuity: the stop-reason sentence leads: ${box}`)
  assert.ok(/1 of \d+ feedings .*so this record shows an elimination that was broken, not a clean one\./.test(box), box)
})

Deno.test('CUL-2707 — a thin refusal beside off-diet feedings that are the majority keeps the ratio (adversarial pass 2)', () => {
  // Five refused bowls of the trial diet, then two weeks of chicken kibble twice a day.
  const input = cul2707RefusalInput()
  input.events = days('2026-06-01', '2026-06-05').map((d) =>
    meal({ date: d, brand: 'Royal Canin', product: 'Hydrolyzed HP', foodItemId: 'f-hp', proteins: ['soy'], intakeRating: 'refused' }),
  )
  for (const d of days('2026-06-06', '2026-06-21')) {
    for (const time of ['08:00:00', '18:00:00']) input.events.push(meal({ date: d, time, brand: 'Purina', product: 'Chicken Kibble', foodItemId: 'f-kib', proteins: ['chicken'], intakeRating: 'all' }))
  }
  const box = interpretingBox(renderReport(assembleReport(input)))
  assert.ok(/documents a refusal rather than an elimination/.test(box), `non-vacuity: the refusal sentence fires: ${box}`)
  assert.ok(/The trial diet was not fed exclusively: 32 of 37 feedings/.test(box), box)
})

// ── CUL-2714 — page 1's headline and tile beside a refused trial ──────────────────────────────
// The box (CUL-2707) states the treat as a fact; the headline and the at-a-glance tile above it
// printed "1 of 22 … did not match the trial diet" and "1 / 22", counting 21 refused bowls as
// feedings of the diet. Gated on `trialRefusalDocumented`, the predicate the box uses.

function pageOneHeadline(html: string): string {
  const m = html.match(/<div class="headline">([\s\S]*?)<\/div>/)
  assert.ok(m, 'the headline rendered')
  return plain(m![1])
}

function offDietTile(html: string): string {
  const t = html.split('<div class="tile">').find((x) => /<div class="l">(Fed off|Feedings not matched)/.test(x))
  assert.ok(t, 'the off-diet tile rendered')
  const m = t!.match(/^<div class="v num">([\s\S]*?)<\/div><div class="l">([\s\S]*?)<\/div><\/div>/)
  assert.ok(m, t)
  return plain(`${m![1]} · ${m![2].replace(/<br\/>/g, ' ')}`)
}

Deno.test('CUL-2714 — beside a refused trial the headline states the off-diet feeding bare, with its day', () => {
  const snap = assembleReport(cul2707RefusalInput())
  assert.equal(snap.trial?.exposures.offDiet, 1, 'non-vacuity: the treat is the one off-diet feeding')
  assert.ok(snap.trial && trialRefusalDocumented(snap.trial), 'non-vacuity: the gate holds')
  assert.ok(snap.safetyFlags.some((f) => f.kind === 'trial_diet_refusal'), 'non-vacuity: the refusal band leads page 1')
  const line = pageOneHeadline(renderReport(snap))
  assert.ok(/Fed off the trial diet: 1 feeding, carrying Chicken \(1\) on Jun 3, 2026 \(a floor\)\./.test(line), `the bare count: ${line}`)
  assert.ok(!/\d+ of \d+ logged feedings/.test(line), `no ratio counts the refused bowls: ${line}`)
  assert.ok(!/before reading the trial as a result/.test(line), `no compliance framing: ${line}`)
})

Deno.test('CUL-2714 — beside a refused trial the tile prints the count with no denominator, with its day', () => {
  const tileText = offDietTile(renderReport(assembleReport(cul2707RefusalInput())))
  assert.equal(tileText, '1 · Fed off the trial diet on Jun 3, 2026 · a floor, not a total — appendix C')
  assert.ok(!/\//.test(tileText), tileText)
})

Deno.test('CUL-2714 — without a refusal the headline and tile keep the ratio and the framing', () => {
  const input = cul2707RefusalInput(null)
  for (const e of input.events) if (e.meal?.foodItemId === 'f-hp') e.meal.intakeRating = 'all'
  const html = renderReport(assembleReport(input))
  const line = pageOneHeadline(html)
  assert.ok(/1 of \d+ logged feedings did not match the trial diet/.test(line), line)
  assert.ok(/before reading the trial as a result/.test(line), line)
  assert.ok(/^1 \/ \d+ · Feedings not matched to the trial diet/.test(offDietTile(html)), offDietTile(html))
})

Deno.test('CUL-2714 — beside a refused trial a feeding permitted only later keeps its uncertainty and drops the ratio', () => {
  // The treat is on the list, but from Jun 10; fed Jun 3 it is a record gap, not a breach (the box's
  // later-permitted branch), and the denominator would still count the refused bowls as fed.
  const input = cul2707RefusalInput()
  input.events = input.events.filter((e) => e.meal?.foodItemId !== 'f-jerky')
  input.events.push(meal({ date: '2026-06-03', time: '18:00:00', brand: 'Royal Canin', product: 'Hydrolyzed Treats', foodItemId: 'f-chew', foodType: 'treat', proteins: ['soy'] }))
  input.dietTrials[0].allowedFoods = [TRIAL_FOOD, { ...PERMITTED_TREAT, allowedFrom: '2026-06-10' }]
  const snap = assembleReport(input)
  assert.equal(snap.trial?.exposures.fedBeforePermitted, 1, 'non-vacuity: the only off-diet feeding is permitted later')
  const box = interpretingBox(renderReport(snap))
  assert.ok(/documents a refusal rather than an elimination/.test(box), `non-vacuity: the refusal leads: ${box}`)
  assert.ok(/1 feeding .*did not match the trial diet.*cannot establish that the elimination was clean/.test(box), `the uncertainty stays: ${box}`)
  assert.ok(!/\d+ of \d+ feedings/.test(box), `no ratio counts the refused bowls: ${box}`)
})

Deno.test('CUL-2714 — a refusal no band raises above the headline keeps the ratio and the pointer (adversarial pass 1)', () => {
  // Three refused bowls in one bout across midnight among 63 unrated, and six chicken treats: the gate
  // holds, but no refusal band leads page 1, so the bare count would leave the top line with no warning.
  const events = days('2026-06-01', '2026-06-21').flatMap((d) =>
    ['08:00:00', '13:00:00', '18:00:00'].map((time) =>
      meal({ date: d, time, brand: 'Royal Canin', product: 'Hydrolyzed HP', foodItemId: 'f-hp', proteins: ['soy'] }),
    ),
  )
  for (const time of ['03:00:00', '05:00:00', '06:00:00']) {
    events.push(meal({ date: '2026-06-11', time, brand: 'Royal Canin', product: 'Hydrolyzed HP', foodItemId: 'f-hp', proteins: ['soy'], intakeRating: 'refused' }))
  }
  for (const d of ['2026-06-03', '2026-06-05', '2026-06-08', '2026-06-12', '2026-06-15', '2026-06-18']) {
    events.push(meal({ date: d, time: '19:00:00', brand: 'Jerky Co', product: 'Chicken Jerky', foodItemId: 'f-jerky', foodType: 'treat', proteins: ['chicken'], ingredientsNotes: 'Chicken.' }))
  }
  const snap = assembleReport(wellLoggedTrialInput({ events }))
  assert.ok(snap.trial && trialRefusalDocumented(snap.trial), 'non-vacuity: the gate holds')
  assert.ok(!snap.safetyFlags.some((f) => f.kind === 'trial_diet_refusal'), 'non-vacuity: no refusal band above the headline')
  const line = pageOneHeadline(renderReport(snap))
  assert.ok(/6 of \d+ logged feedings did not match the trial diet/.test(line), line)
  assert.ok(/before reading the trial as a result/.test(line), line)
})

Deno.test('CUL-2714 — a refusal band beside off-diet feedings that are the majority keeps the headline ratio', () => {
  // Five refused bowls, then two weeks of chicken kibble: the band leads page 1, but the off-diet
  // feedings are the denominator's bulk, so the gate is off and the ratio is the honest reading.
  const input = cul2707RefusalInput()
  input.events = days('2026-06-01', '2026-06-05').map((d) =>
    meal({ date: d, brand: 'Royal Canin', product: 'Hydrolyzed HP', foodItemId: 'f-hp', proteins: ['soy'], intakeRating: 'refused' }),
  )
  for (const d of days('2026-06-06', '2026-06-21')) {
    for (const time of ['08:00:00', '18:00:00']) input.events.push(meal({ date: d, time, brand: 'Purina', product: 'Chicken Kibble', foodItemId: 'f-kib', proteins: ['chicken'], intakeRating: 'all' }))
  }
  const snap = assembleReport(input)
  assert.ok(snap.safetyFlags.some((f) => f.kind === 'trial_diet_refusal'), 'non-vacuity: the refusal band fires')
  assert.ok(snap.trial && !trialRefusalDocumented(snap.trial), 'non-vacuity: the gate is off')
  const html = renderReport(snap)
  assert.ok(/32 of 37 logged feedings did not match the trial diet/.test(pageOneHeadline(html)), pageOneHeadline(html))
  assert.ok(/^32 \/ 37 · Feedings not matched/.test(offDietTile(html)), offDietTile(html))
})
