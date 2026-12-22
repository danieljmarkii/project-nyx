// The sustained-refusal floor on the vet report (the stopgap for a record with no good meals).
// adversarial-reviewer pass 2 on VR2-13 (P2b): a cat with 60 rated meals over 30 days, every one
// picked at or refused, reached `assembleReport` with an EMPTY intake lane, so page one carried no
// flag and the intake sheet was not promoted. The engine's floor now raises `intake_decline`
// (`sustained_refusal`); these tests prove it lands in the safety band, promotes the intake sheet's
// sign, and that the band row states counts, never a baseline the record does not have.
import assert from 'node:assert/strict'
import { assembleReport } from './report.ts'
import { safetyFlagRow } from './render.ts'
import { flagSign } from './v2Predicates.ts'
import { baseInput, meal } from './v2Fixtures.testutil.ts'
import type { ReportEventInput } from './report.ts'

function rated(daysAgo: number, rating: 'picked' | 'refused', hour: number): ReportEventInput {
  const e = meal(daysAgo, 'refused', hour)
  return { ...e, meal: { ...e.meal!, intakeRating: rating as never } }
}

/** The P2b cat: two rated meals a day for 30 days, none eaten well, no trial. */
function p2bCat() {
  const events: ReportEventInput[] = []
  for (let d = 29; d >= 0; d--) events.push(rated(d, d % 2 === 0 ? 'picked' : 'refused', 8), rated(d, 'refused', 18))
  return baseInput({
    pet: { id: 'pet-p2b', name: 'Miso', species: 'cat', breed: null, sex: 'female', dateOfBirth: '2017-03-01', weightKg: 4 } as never,
    events,
  })
}

Deno.test('the P2b cat: an intake flag in the band, on the floor, with its counts', () => {
  const s = assembleReport(p2bCat())
  const intake = s.safetyFlags.filter((f) => f.kind === 'intake_decline')
  assert.equal(intake.length, 1, 'the band carries the intake flag')
  const f = intake[0]
  assert.equal(f.kind, 'intake_decline')
  if (f.kind !== 'intake_decline') return
  assert.equal(f.trigger, 'sustained_refusal')
  assert.equal(f.species, 'cat')
  assert.ok(f.sustainedRefusal, 'the counts ride to the render')
  assert.equal(f.sustainedRefusal!.refused + f.sustainedRefusal!.picked, f.sustainedRefusal!.meals)
  assert.equal(f.lastFullMealIso, null)
  assert.equal(flagSign(f), 'intake', 'the intake sign leads, so the intake sheet is promoted')
})

Deno.test('the band row states the counts and why no baseline is compared; never "below baseline" or "picky" as a verdict', () => {
  const s = assembleReport(p2bCat())
  const f = s.safetyFlags.find((x) => x.kind === 'intake_decline')!
  const html = safetyFlagRow(f, s).replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ')
  assert.match(html, /No watched meal rated in the 72\s?h to [A-Z][a-z]{2} \d+ was eaten well/)
  assert.match(html, /no recent baseline to compare against/)
  assert.match(html, /hepatic-lipidosis/, 'the feline window is named')
  assert.match(html, /No fully-eaten meal is recorded in this window/)
  assert.doesNotMatch(html, /below this pet&#39;s baseline|below this pet's baseline/)
  assert.doesNotMatch(html, /Baseline read over/)
  assert.doesNotMatch(html, /declined:/, 'a flat run is not called a decline')
  assert.match(html, /\d+ meals \(\d+ refused, \d+ picked at\) on \d+ days/)
})

Deno.test('CUL-2394: the once-a-day cat, one refusal a day after a full meal: the row names the hours and claims no missing baseline', () => {
  // Eaten fully every day to yesterday, refused today; the fixture's now is hours after both.
  const events: ReportEventInput[] = []
  for (let d = 20; d >= 1; d--) events.push(meal(d, 'all', 8))
  events.push(rated(0, 'refused', 8))
  const base = p2bCat()
  const s = assembleReport({ ...base, events })
  const f = s.safetyFlags.find((x) => x.kind === 'intake_decline')
  if (f?.kind !== 'intake_decline') return assert.fail('the band carries the intake flag')
  assert.equal(f.trigger, 'sustained_refusal')
  const hours = Math.floor((Date.parse(base.now) - Date.parse(events[events.length - 2].occurredAt)) / 3_600_000)
  assert.equal(f.sustainedRefusal!.windowHours, hours)
  const html = safetyFlagRow(f, s).replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ')
  // Her every meal since was refused, so the row says refused, never "reduced intake" (CUL-2589),
  // and keeps the food she normally eats, which the floor would otherwise hide.
  assert.match(html, /^Intake\s*Refused every rated meal\./)
  assert.match(html, new RegExp(`Every watched meal rated in the ${hours} h to [A-Z][a-z]{2} \\d+ was refused: 1 meal \\(1 refused\\) on 1 day\\.`))
  assert.match(html, /This pet also refused a food it normally eats \([^)]+\), baseline read over \d+ recent rated meals\./)
  assert.doesNotMatch(html, /Reduced intake/)
  assert.match(html, /None was rated &ldquo;ate most&rdquo; or better; the flag is raised on these ratings alone/)
  assert.doesNotMatch(html, /no recent baseline/)
})

Deno.test('CUL-2394: one meal picked at among the refusals is not "every rated meal"', () => {
  const s = assembleReport(p2bCat())
  const f = s.safetyFlags.find((x) => x.kind === 'intake_decline')!
  assert.equal(f.kind === 'intake_decline' && f.allRefused, false)
  // A run of one never leads: it made the sickest record sound the mildest (the third cold read).
  assert.match(safetyFlagRow(f, s).replace(/<[^>]+>/g, ''), /No rated meal eaten well; 4 of 6 refused\./)
  assert.match(safetyFlagRow({ ...f, sustainedRefusal: { ...(f as { sustainedRefusal: object }).sustainedRefusal, refused: 0, picked: 6 } } as typeof f, s), /Reduced intake\./)
})

Deno.test('CUL-2394: past 72 hours the row never says there is no baseline beside the one it cites', () => {
  const events: ReportEventInput[] = []
  for (let d = 20; d >= 5; d--) events.push(meal(d, 'all', 8), meal(d, 'all', 18))
  for (let d = 4; d >= 0; d--) events.push(rated(d, 'refused', 8))
  const s = assembleReport({ ...p2bCat(), events })
  const html = safetyFlagRow(s.safetyFlags.find((x) => x.kind === 'intake_decline')!, s).replace(/<[^>]+>/g, '')
  assert.match(html, /baseline read over \d+ recent rated meals/)
  assert.doesNotMatch(html, /no recent baseline/)
})

Deno.test('CUL-2403: a one-day custom range still sees the 72 hours behind its end', () => {
  const base = p2bCat()
  const oneDay = { ...base, requestedWindow: { startDate: base.requestedWindow!.endDate, endDate: base.requestedWindow!.endDate } }
  const s = assembleReport(oneDay as typeof base)
  const f = s.safetyFlags.find((x) => x.kind === 'intake_decline')
  assert.ok(f, 'the floor reads the lookback, not the one-day window')
  if (f?.kind !== 'intake_decline') return
  assert.equal(f.trigger, 'sustained_refusal')
  assert.ok((f.sustainedRefusal?.days ?? 0) >= 2)
})
